/**
 * @bff-pet/pet-renderer deterministic animation state machine with privacy cover_eyes priority.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Handles natural-sorted multi-frame clips, safe missing-frame fallbacks, and 300ms exit debounce.
 */

import { DEFAULT_FRAME_DURATION_MS, assertFinite, isPlainObject } from "./atlas.js";

export const MAX_DT_MS = 100;
export const PRIVACY_EXIT_DEBOUNCE_MS = 300;

export const PET_STATES = Object.freeze({
  IDLE: "idle",
  WALK: "walk",
  JUMP: "jump",
  FALL: "fall",
  DASH: "dash",
  SLEEP: "sleep",
  DRAG: "drag",
  HAPPY: "happy",
  COVER_EYES: "cover_eyes"
});

export const STATE_PRIORITIES = Object.freeze({
  cover_eyes: 100,
  drag: 80,
  fall: 60,
  jump: 60,
  dash: 60,
  happy: 40,
  walk: 20,
  sleep: 15,
  idle: 10
});

const DEFAULT_CLIP_META = Object.freeze({
  idle: Object.freeze({ loop: true, durationMs: 520, nextState: "idle" }),
  walk: Object.freeze({ loop: true, durationMs: 140, nextState: "walk" }),
  jump: Object.freeze({ loop: false, durationMs: 240, nextState: "idle" }),
  fall: Object.freeze({ loop: true, durationMs: 180, nextState: "fall" }),
  dash: Object.freeze({ loop: false, durationMs: 180, nextState: "idle" }),
  sleep: Object.freeze({ loop: true, durationMs: 680, nextState: "sleep" }),
  drag: Object.freeze({ loop: true, durationMs: 160, nextState: "drag" }),
  happy: Object.freeze({ loop: false, durationMs: 650, nextState: "idle" }),
  cover_eyes: Object.freeze({ loop: true, durationMs: 400, nextState: "cover_eyes" })
});

const PERSISTENT_STATES = new Set(["idle", "walk", "sleep"]);
const BLINK_MIN_INTERVAL_MS = 2400;
const BLINK_MAX_INTERVAL_MS = 5200;
const BLINK_DURATION_MS = 140;

function collectNumberedPoses(atlas, prefix) {
  const re = new RegExp(`^${prefix}_(\\d+)$`);
  const matches = [];
  for (let i = 0; i < atlas.frames.length; i++) {
    const pose = atlas.frames[i].pose;
    const m = pose.match(re);
    if (m) matches.push({ num: Number(m[1]), pose, index: atlas.frames[i].index });
  }
  matches.sort((a, b) => a.num - b.num);
  return matches.map((item) => item.pose);
}

function autoPoseListForState(atlas, state) {
  if (state === "idle") {
    return ["idle", "idle_breathe"].filter((p) => atlas.poseToIndex[p] !== undefined);
  }
  const numbered = collectNumberedPoses(atlas, state);
  if (numbered.length > 0) return numbered;
  if (atlas.poseToIndex[state] !== undefined) return [state];
  return [];
}

function buildClipFromPoses(atlas, state, poses, fallbackUsed, override) {
  const meta = DEFAULT_CLIP_META[state];
  const baseDur = override?.durationMs ?? meta.durationMs ?? DEFAULT_FRAME_DURATION_MS;
  const loop = override?.loop !== null && override?.loop !== undefined ? override.loop : meta.loop;
  const frames = poses.map((pose) => {
    const index = atlas.poseToIndex[pose];
    const frameObj = atlas.indexToFrame[index];
    return Object.freeze({ pose, index, durationMs: frameObj.durationMs ?? baseDur });
  });
  return Object.freeze({ state, frames: Object.freeze(frames), loop, nextState: meta.nextState, fallbackUsed });
}

function resolveFallbackPose(atlas, state) {
  const chain = state === "cover_eyes" ? ["cover_eyes", "sleep_0", "sleep", "idle"] : [state, "idle"];
  for (let i = 0; i < chain.length; i++) {
    if (atlas.poseToIndex[chain[i]] !== undefined) return chain[i];
  }
  return atlas.frames[0].pose;
}

function buildClipMap(atlas) {
  const map = {};
  for (const state of Object.keys(STATE_PRIORITIES)) {
    const custom = atlas.clips?.[state];
    const customPoses = custom ? custom.frames.filter((p) => atlas.poseToIndex[p] !== undefined) : [];
    if (customPoses.length > 0) {
      map[state] = buildClipFromPoses(atlas, state, customPoses, false, custom);
      continue;
    }
    const autoPoses = autoPoseListForState(atlas, state);
    if (autoPoses.length > 0) {
      map[state] = buildClipFromPoses(atlas, state, autoPoses, false, null);
      continue;
    }
    map[state] = buildClipFromPoses(atlas, state, [resolveFallbackPose(atlas, state)], true, null);
  }
  return Object.freeze(map);
}

function assertValidState(state) {
  if (typeof state !== "string") throw new TypeError("state must be a string");
  if (STATE_PRIORITIES[state] === undefined) throw new RangeError(`unsupported pet state: ${state}`);
}

function assertValidFacing(facing) {
  if (typeof facing !== "string") throw new TypeError("facing must be a string");
  if (facing !== "right" && facing !== "left") throw new RangeError("facing must be 'right' or 'left'");
}

function nextBlinkDelay(st) {
  return st.blinkMinMs + st.rng() * (st.blinkMaxMs - st.blinkMinMs);
}

function enterState(st, nextState, requestedState = nextState) {
  st.currentState = nextState;
  st.requestedState = requestedState;
  st.clipFrameIndex = 0;
  st.frameElapsedMs = 0;
  st.blinkRemainingMs = 0;
  if (nextState === "idle") st.blinkCountdownMs = nextBlinkDelay(st);
}

function isPrivacyLocked(st) {
  return st.privacyActive || st.privacyExitingMs > 0;
}

function applyPrivacyShield(st, active, reason) {
  if (typeof active !== "boolean") throw new TypeError("privacy.shield active must be a boolean");
  if (active) {
    if (!isPrivacyLocked(st)) {
      st.resumeState = PERSISTENT_STATES.has(st.currentState) ? st.currentState : "idle";
      enterState(st, "cover_eyes", "cover_eyes");
    }
    st.privacyActive = true;
    st.privacyExitingMs = 0;
    st.privacyReason = typeof reason === "string" && reason.trim() ? reason.trim() : "manual";
    return { accepted: true, action: "privacy_engaged", state: "cover_eyes" };
  }
  if (!isPrivacyLocked(st)) {
    return { accepted: true, action: "privacy_already_inactive", state: st.currentState };
  }
  st.privacyActive = false;
  if (st.privacyDebounceMs === 0) {
    const target = st.resumeState;
    st.privacyExitingMs = 0;
    st.privacyReason = null;
    enterState(st, target, target);
    return { accepted: true, action: "privacy_released", state: st.currentState };
  }
  if (st.privacyExitingMs === 0) st.privacyExitingMs = st.privacyDebounceMs;
  return { accepted: true, action: "privacy_exiting", state: st.currentState };
}

function requestStateChange(st, nextState, opts) {
  assertValidState(nextState);
  if (opts !== undefined && !isPlainObject(opts)) throw new TypeError("opts must be a plain object");
  if (isPrivacyLocked(st)) {
    if (nextState === "cover_eyes") return { accepted: true, action: "unchanged", state: "cover_eyes" };
    return { accepted: false, reason: "privacy_shield_active" };
  }
  if (opts?.respectPriority === true && !opts?.force) {
    if (STATE_PRIORITIES[nextState] < STATE_PRIORITIES[st.currentState]) {
      return { accepted: false, reason: "lower_priority" };
    }
  }
  const changed = st.currentState !== nextState;
  enterState(st, nextState, nextState);
  return { accepted: true, action: changed ? "transitioned" : "restarted", state: st.currentState };
}

function stepStateMachine(st, dtMs) {
  assertFinite(dtMs, "dtMs");
  if (dtMs <= 0) return buildSnapshot(st);
  const dt = dtMs > MAX_DT_MS ? MAX_DT_MS : dtMs;
  st.elapsedMs += dt;
  if (!st.privacyActive && st.privacyExitingMs > 0) {
    st.privacyExitingMs = st.privacyExitingMs > dt ? st.privacyExitingMs - dt : 0;
    if (st.privacyExitingMs === 0) {
      const target = st.resumeState;
      st.privacyReason = null;
      enterState(st, target, target);
    }
  }
  const clip = st.clips[st.currentState];
  st.frameElapsedMs += dt;
  while (st.frameElapsedMs >= clip.frames[st.clipFrameIndex].durationMs) {
    st.frameElapsedMs -= clip.frames[st.clipFrameIndex].durationMs;
    if (st.clipFrameIndex + 1 < clip.frames.length) {
      st.clipFrameIndex += 1;
    } else if (clip.loop) {
      st.clipFrameIndex = 0;
    } else {
      enterState(st, clip.nextState, clip.nextState);
      break;
    }
  }
  if (st.currentState === "idle" && !isPrivacyLocked(st) && st.blinkIndex !== null) {
    if (st.blinkRemainingMs > 0) {
      st.blinkRemainingMs = st.blinkRemainingMs > dt ? st.blinkRemainingMs - dt : 0;
      if (st.blinkRemainingMs === 0) st.blinkCountdownMs = nextBlinkDelay(st);
    } else {
      st.blinkCountdownMs -= dt;
      if (st.blinkCountdownMs <= 0) st.blinkRemainingMs = st.blinkDurationMs;
    }
  }
  return buildSnapshot(st);
}

function buildSnapshot(st) {
  const clip = st.clips[st.currentState];
  const frame = clip.frames[st.clipFrameIndex];
  const blinking = st.currentState === "idle" && st.blinkRemainingMs > 0 && st.blinkIndex !== null;
  return Object.freeze({
    state: st.currentState,
    requestedState: st.requestedState,
    priority: STATE_PRIORITIES[st.currentState],
    pose: blinking ? "blink" : frame.pose,
    frameIndex: blinking ? st.blinkIndex : frame.index,
    clipFrameIndex: st.clipFrameIndex,
    facing: st.facing,
    fallbackUsed: clip.fallbackUsed,
    blinking,
    elapsedMs: st.elapsedMs,
    privacyShield: Object.freeze({
      active: isPrivacyLocked(st),
      engaged: st.privacyActive,
      reason: st.privacyReason,
      exitingMs: st.privacyExitingMs,
      resumeState: st.resumeState
    })
  });
}

function dispatchMachineEvent(st, event) {
  if (!isPlainObject(event)) throw new TypeError("event must be a plain object");
  if (event.type === "privacy.shield") {
    const p = isPlainObject(event.payload) ? event.payload : null;
    const active = p && p.active !== undefined ? p.active : event.active;
    const reason = p && p.reason !== undefined ? p.reason : event.reason;
    return applyPrivacyShield(st, active, reason);
  }
  if (event.type === "pet.state") {
    if (!isPlainObject(event.payload)) throw new TypeError("pet.state payload must be a plain object");
    return requestStateChange(st, event.payload.state, {
      force: event.payload.force,
      respectPriority: event.payload.respectPriority
    });
  }
  if (event.type === "pet.facing") {
    if (!isPlainObject(event.payload)) throw new TypeError("pet.facing payload must be a plain object");
    assertValidFacing(event.payload.facing);
    st.facing = event.payload.facing;
    return { accepted: true, action: "facing_updated", facing: st.facing };
  }
  return { accepted: false, reason: "unsupported_type" };
}

/**
 * Create a deterministic pet animation state machine with cover_eyes priority and fallback.
 * @param {Readonly<object>} atlas Parsed SpriteAtlas
 * @param {object} [options]
 * @returns {Readonly<object>}
 */
export function createPetStateMachine(atlas, options) {
  if (!isPlainObject(atlas) || !Array.isArray(atlas.frames) || !isPlainObject(atlas.poseToIndex)) {
    throw new TypeError("atlas must be a valid SpriteAtlas");
  }
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be a plain object");
  const opt = options || {};
  const initialState = opt.initialState === undefined ? "idle" : opt.initialState;
  assertValidState(initialState);
  const facing = opt.facing === undefined ? "right" : opt.facing;
  assertValidFacing(facing);
  const rng = opt.rng === undefined ? Math.random : opt.rng;
  if (typeof rng !== "function") throw new TypeError("rng must be a function");
  const privacyDebounceMs = opt.privacyDebounceMs === undefined
    ? PRIVACY_EXIT_DEBOUNCE_MS
    : assertFinite(opt.privacyDebounceMs, "privacyDebounceMs");
  if (privacyDebounceMs < 0) throw new RangeError("privacyDebounceMs must be >= 0");

  const st = {
    clips: buildClipMap(atlas),
    blinkIndex: atlas.poseToIndex.blink !== undefined ? atlas.poseToIndex.blink : null,
    blinkMinMs: BLINK_MIN_INTERVAL_MS,
    blinkMaxMs: BLINK_MAX_INTERVAL_MS,
    blinkDurationMs: BLINK_DURATION_MS,
    rng,
    privacyDebounceMs,
    currentState: initialState,
    requestedState: initialState,
    clipFrameIndex: 0,
    frameElapsedMs: 0,
    facing,
    elapsedMs: 0,
    blinkCountdownMs: 0,
    blinkRemainingMs: 0,
    privacyActive: false,
    privacyExitingMs: 0,
    privacyReason: null,
    resumeState: "idle"
  };
  st.blinkCountdownMs = nextBlinkDelay(st);

  return Object.freeze({
    update: (dtMs) => stepStateMachine(st, dtMs),
    setState: (state, opts) => requestStateChange(st, state, opts),
    setFacing(dir) { assertValidFacing(dir); st.facing = dir; return st.facing; },
    setPrivacyShield: (active, reason) => applyPrivacyShield(st, active, reason),
    dispatch: (event) => dispatchMachineEvent(st, event),
    getState: () => buildSnapshot(st)
  });
}
