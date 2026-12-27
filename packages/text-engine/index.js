/** [FROZEN] CORE-TEXT-06 (v1.0) — Read-only; CR required before modification.
 * @bff-pet/text-engine unified SDK facade and priority preemption orchestrator.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Re-exports parser, presets, smoke, and renderer APIs; drives typewriter pacing
 * and delegates update()/render() to a single owned renderer (and its smoke pool).
 */

import { createStreamParser, parseStyledText } from "./parser.js";
import { createPresetStore } from "./presets.js";
import { MAX_DT_MS } from "./smoke.js";
import { createTextRenderer } from "./renderer.js";

export * from "./parser.js";
export * from "./presets.js";
export * from "./smoke.js";
export * from "./renderer.js";

export const DEFAULT_MAX_QUEUE_SIZE = 16;
const VALID_INTERRUPTS = new Set(["flush_to_smoke", "queue", "ignore_if_busy"]);

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);

function assertFinite(v, name, ErrCtor = TypeError) {
  if (!isFiniteNum(v)) throw new ErrCtor(`${name} must be finite`);
  return v;
}

function resolvePresetStore(presets) {
  if (presets === undefined) return createPresetStore();
  if (presets && typeof presets.render === "function" && typeof presets.get === "function") return presets;
  return createPresetStore(presets);
}

function resolveInterrupt(val) {
  const mode = val === undefined ? "flush_to_smoke" : val;
  if (typeof mode !== "string" || !VALID_INTERRUPTS.has(mode)) {
    throw new RangeError(`Unsupported interrupt policy: ${String(mode)}`);
  }
  return mode;
}

const resolvePriority = (val) => (val === undefined ? 0 : assertFinite(val, "priority"));
const isOverlayBusy = (st) => st.pendingHead < st.pendingTokens.length || st.streamActive;

function resetActiveInput(st) {
  st.pendingTokens.length = 0;
  st.pendingHead = 0;
  st.charCooldownMs = 0;
  st.streamActive = false;
  st.streamId = null;
  st.streamParser.reset();
}

function pushPending(st, tokens) {
  if (st.pendingHead > 0 && st.pendingHead === st.pendingTokens.length) {
    st.pendingTokens.length = 0;
    st.pendingHead = 0;
  }
  for (let i = 0; i < tokens.length; i++) st.pendingTokens.push(tokens[i]);
}

function startJob(st, job) {
  const rState = st.renderer.getState();
  const needBreak = !job.preempted && rState.lineCount > 0 && rState.lines[rState.lineCount - 1].text.length > 0;
  resetActiveInput(st);
  st.activePriority = job.priority;
  if (needBreak) {
    pushPending(st, [{ char: "\n", color: "#f8fbff", scale: 1, anim: "none", amp: 0, delayMs: 0 }]);
  }
  if (job.kind === "stream") {
    st.streamActive = true;
    st.streamId = job.id ?? null;
    if (job.initialText) pushPending(st, st.streamParser.push(job.initialText));
    if (job.done) {
      pushPending(st, st.streamParser.flush());
      st.streamActive = false;
    }
  } else {
    pushPending(st, job.tokens);
  }
  if (!isOverlayBusy(st)) st.activePriority = -Infinity;
}

function drainQueueIfIdle(st) {
  while (!isOverlayBusy(st) && st.queue.length > 0) startJob(st, st.queue.shift());
  if (!isOverlayBusy(st)) st.activePriority = -Infinity;
}

function buildJobFromEvent(st, event, priority) {
  const payload = event.payload;
  if (!isPlainObject(payload)) throw new TypeError("event.payload must be a plain object");
  if (event.type === "say.once") {
    if (typeof payload.text !== "string") throw new TypeError("say.once payload.text must be a string");
    return { kind: "tokens", priority, tokens: parseStyledText(payload.text, { palette: st.palette }) };
  }
  if (event.type === "say.preset") {
    const escapeVars = payload.escapeVars === undefined ? true : Boolean(payload.escapeVars);
    return {
      kind: "tokens", priority,
      tokens: st.presets.render(payload.presetKey, payload.vars, { palette: st.palette, escapeVars })
    };
  }
  if (payload.text !== undefined && typeof payload.text !== "string") {
    throw new TypeError("say.stream payload.text must be a string");
  }
  return { kind: "stream", id: event.id ?? null, priority, initialText: payload.text || "", done: payload.done === true };
}

function scheduleJob(st, job, interrupt) {
  if (!isOverlayBusy(st)) { startJob(st, job); return { accepted: true, action: "started" }; }
  if (interrupt === "ignore_if_busy") return { accepted: false, reason: "busy" };
  if (interrupt === "queue") {
    if (st.queue.length >= st.maxQueueSize) return { accepted: false, reason: "queue_full" };
    st.queue.push(job);
    return { accepted: true, action: "queued" };
  }
  // flush_to_smoke: lower priority must never preempt higher priority.
  if (job.priority < st.activePriority) return { accepted: false, reason: "lower_priority" };
  st.renderer.flushAllToSmoke();
  job.preempted = true;
  startJob(st, job);
  return { accepted: true, action: "preempted" };
}

function handleClearEvent(st, event) {
  const hasPriority = event.priority !== undefined;
  const priority = hasPriority ? assertFinite(event.priority, "priority") : Infinity;
  if (hasPriority && isOverlayBusy(st) && priority < st.activePriority) {
    return { accepted: false, reason: "lower_priority" };
  }
  if (event.interrupt === "clear") st.renderer.clear();
  else st.renderer.flushAllToSmoke();
  resetActiveInput(st);
  st.activePriority = -Infinity;
  st.queue = hasPriority ? st.queue.filter((item) => item.priority > priority) : [];
  drainQueueIfIdle(st);
  return { accepted: true, action: "cleared" };
}

function dispatchEvent(st, event) {
  if (!isPlainObject(event)) throw new TypeError("event must be a plain object");
  const { type } = event;
  if (type === "say.clear") return handleClearEvent(st, event);
  if (type !== "say.once" && type !== "say.stream" && type !== "say.preset") {
    return { accepted: false, reason: "unsupported_type" };
  }
  // Same-id active stream continuation must never self-preempt or trigger ignore_if_busy.
  if (type === "say.stream" && st.streamActive && event.id !== undefined && event.id !== null && event.id === st.streamId) {
    const payload = event.payload;
    if (!isPlainObject(payload)) throw new TypeError("event.payload must be a plain object");
    if (payload.text !== undefined && typeof payload.text !== "string") {
      throw new TypeError("say.stream payload.text must be a string");
    }
    if (payload.text) pushPending(st, st.streamParser.push(payload.text));
    if (payload.done === true) {
      pushPending(st, st.streamParser.flush());
      st.streamActive = false;
      drainQueueIfIdle(st);
    }
    return { accepted: true, action: "stream_append" };
  }
  const priority = resolvePriority(event.priority);
  const interrupt = resolveInterrupt(event.interrupt);
  return scheduleJob(st, buildJobFromEvent(st, event, priority), interrupt);
}

function pushStreamChunk(st, chunk) {
  if (chunk !== null && chunk !== undefined && typeof chunk !== "string") {
    throw new TypeError("chunk must be a string");
  }
  if (!st.streamActive) {
    st.streamActive = true;
    st.streamId = st.streamId ?? "default-stream";
    if (!Number.isFinite(st.activePriority)) st.activePriority = 0;
  }
  const tokens = st.streamParser.push(chunk || "");
  if (tokens.length > 0) pushPending(st, tokens);
  return tokens.length;
}

function endActiveStream(st) {
  if (!st.streamActive) return 0;
  const tail = st.streamParser.flush();
  if (tail.length > 0) pushPending(st, tail);
  st.streamActive = false;
  drainQueueIfIdle(st);
  return tail.length;
}

function stepOverlayUpdate(st, dtMs) {
  assertFinite(dtMs, "dtMs");
  if (dtMs <= 0) return;
  const dt = dtMs > MAX_DT_MS ? MAX_DT_MS : dtMs;
  let remaining = dt;
  while (st.pendingHead < st.pendingTokens.length) {
    if (st.charCooldownMs > 0) {
      if (remaining < st.charCooldownMs) { st.charCooldownMs -= remaining; remaining = 0; break; }
      remaining -= st.charCooldownMs;
      st.charCooldownMs = 0;
    }
    const tok = st.pendingTokens[st.pendingHead++];
    st.renderer.appendTokens([tok]);
    st.charCooldownMs = tok.delayMs > 0 ? tok.delayMs : 0;
  }
  if (st.pendingHead === st.pendingTokens.length && st.pendingHead > 0) {
    st.pendingTokens.length = 0;
    st.pendingHead = 0;
  }
  drainQueueIfIdle(st);
  st.renderer.update(dt);
}

function assertOptsObj(opts) {
  if (opts !== undefined && !isPlainObject(opts)) throw new TypeError("opts must be an object");
  return opts || {};
}

/** Create the unified @bff-pet/text-engine overlay SDK. */
export function createTextOverlay(options) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be an object");
  const raw = options || {};
  const maxQueueSize = raw.maxQueueSize === undefined
    ? DEFAULT_MAX_QUEUE_SIZE : Math.floor(assertFinite(raw.maxQueueSize, "maxQueueSize", RangeError));
  if (maxQueueSize < 1) throw new RangeError("maxQueueSize must be >= 1");
  const st = {
    palette: raw.palette, presets: resolvePresetStore(raw.presets),
    renderer: raw.renderer || createTextRenderer(raw),
    streamParser: createStreamParser({ palette: raw.palette }), maxQueueSize,
    pendingTokens: [], pendingHead: 0, charCooldownMs: 0,
    streamActive: false, streamId: null, activePriority: -Infinity, queue: []
  };
  return Object.freeze({
    say: (text, opts) => { const o = assertOptsObj(opts); return dispatchEvent(st, { type: "say.once", priority: o.priority, interrupt: o.interrupt, payload: { text } }); },
    startStream: (opts) => { const o = assertOptsObj(opts); return dispatchEvent(st, { type: "say.stream", id: o.id ?? `stream-${Date.now()}`, priority: o.priority, interrupt: o.interrupt, payload: { text: "", done: false } }); },
    pushChunk: (chunk) => pushStreamChunk(st, chunk),
    endStream: () => endActiveStream(st),
    sayPreset: (key, vars, opts) => { const o = assertOptsObj(opts); return dispatchEvent(st, { type: "say.preset", priority: o.priority, interrupt: o.interrupt, payload: { presetKey: key, vars, escapeVars: o.escapeVars } }); },
    dispatch: (event) => dispatchEvent(st, event),
    flushToSmoke() { st.renderer.flushAllToSmoke(); resetActiveInput(st); st.activePriority = -Infinity; drainQueueIfIdle(st); },
    clear() { st.renderer.clear(); resetActiveInput(st); st.queue.length = 0; st.activePriority = -Infinity; },
    setBackdropLuminance: (lum) => st.renderer.setBackdropLuminance(lum),
    setOptions: (partial) => st.renderer.setOptions(partial),
    update: (dtMs) => stepOverlayUpdate(st, dtMs),
    render: (ctx) => st.renderer.render(ctx),
    getState: () => Object.freeze({
      busy: isOverlayBusy(st), activePriority: Number.isFinite(st.activePriority) ? st.activePriority : null,
      streamActive: st.streamActive, streamId: st.streamId,
      pendingCount: st.pendingTokens.length - st.pendingHead, queueLength: st.queue.length,
      renderer: st.renderer.getState()
    }),
    getStats: () => Object.freeze({
      busy: isOverlayBusy(st), pendingCount: st.pendingTokens.length - st.pendingHead,
      queueLength: st.queue.length, lineCount: st.renderer.getState().lineCount,
      smoke: st.renderer.getSmokeStats()
    })
  });
}
