/**
 * @bff-pet/pet-renderer deterministic animation state machine with privacy cover_eyes priority.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Table-driven 17-state registry supporting wall_enter/wall_peek and safe 15-frame fallback chains.
 */

import { DEFAULT_FRAME_DURATION_MS, assertFinite, isPlainObject } from "./atlas.js";

export const MAX_DT_MS = 100;
export const PRIVACY_EXIT_DEBOUNCE_MS = 300;

const BLINK_MIN_INTERVAL_MS = 2400;
const BLINK_MAX_INTERVAL_MS = 5200;
const BLINK_DURATION_MS = 140;

const STATE_DEFS = Object.freeze({
  idle:       Object.freeze({ key: "IDLE",       priority: 10,  loop: true,  durationMs: 520, next: "idle",       fb: Object.freeze(["idle"]) }),
  walk:       Object.freeze({ key: "WALK",       priority: 20,  loop: true,  durationMs: 140, next: "walk",       fb: Object.freeze(["walk", "idle"]) }),
  jump:       Object.freeze({ key: "JUMP",       priority: 60,  loop: false, durationMs: 240, next: "idle",       fb: Object.freeze(["jump", "idle"]) }),
  fall:       Object.freeze({ key: "FALL",       priority: 60,  loop: true,  durationMs: 180, next: "fall",       fb: Object.freeze(["fall", "fall_mid", "idle"]) }),
  fall_low:   Object.freeze({ key: "FALL_LOW",   priority: 60,  loop: true,  durationMs: 180, next: "fall_low",   fb: Object.freeze(["fall_low", "fall", "idle"]) }),
  fall_mid:   Object.freeze({ key: "FALL_MID",   priority: 60,  loop: true,  durationMs: 180, next: "fall_mid",   fb: Object.freeze(["fall_mid", "fall", "idle"]) }),
  fall_high:  Object.freeze({ key: "FALL_HIGH",  priority: 62,  loop: true,  durationMs: 140, next: "fall_high",  fb: Object.freeze(["fall_high", "fall", "idle"]) }),
  land:       Object.freeze({ key: "LAND",       priority: 50,  loop: false, durationMs: 140, next: "idle",       fb: Object.freeze(["land", "land_squash", "idle"]) }),
  dash:       Object.freeze({ key: "DASH",       priority: 60,  loop: false, durationMs: 180, next: "idle",       fb: Object.freeze(["dash", "idle"]) }),
  sleep:      Object.freeze({ key: "SLEEP",      priority: 15,  loop: true,  durationMs: 680, next: "sleep",      fb: Object.freeze(["sleep", "idle"]) }),
  floor_loaf: Object.freeze({ key: "FLOOR_LOAF", priority: 15,  loop: true,  durationMs: 620, next: "floor_loaf", fb: Object.freeze(["floor_loaf", "sleep_0", "sleep", "idle"]) }),
  drag:       Object.freeze({ key: "DRAG",       priority: 80,  loop: true,  durationMs: 160, next: "drag",       fb: Object.freeze(["drag", "idle"]) }),
  wall_cling: Object.freeze({ key: "WALL_CLING", priority: 70,  loop: true,  durationMs: 420, next: "wall_cling", fb: Object.freeze(["wall_cling", "idle"]) }),
  wall_enter: Object.freeze({ key: "WALL_ENTER", priority: 70,  loop: false, durationMs: 240, next: "wall_peek",  fb: Object.freeze(["wall_enter", "wall_cling_0", "wall_cling", "idle"]) }),
  wall_peek:  Object.freeze({ key: "WALL_PEEK",  priority: 70,  loop: true,  durationMs: 520, next: "wall_peek",  fb: Object.freeze(["wall_peek", "wall_cling_0", "wall_cling", "idle"]) }),
  happy:      Object.freeze({ key: "HAPPY",      priority: 40,  loop: false, durationMs: 650, next: "idle",       fb: Object.freeze(["happy", "idle"]) }),
  cover_eyes: Object.freeze({ key: "COVER_EYES", priority: 100, loop: true,  durationMs: 400, next: "cover_eyes", fb: Object.freeze(["cover_eyes", "sleep_0", "sleep", "idle"]) })
});

export const PET_STATES = Object.freeze(
  Object.fromEntries(Object.entries(STATE_DEFS).map(([state, def]) => [def.key, state]))
);

export const STATE_PRIORITIES = Object.freeze(
  Object.fromEntries(Object.entries(STATE_DEFS).map(([state, def]) => [state, def.priority]))
);

const PERSISTENT_STATES = new Set(["idle", "walk", "sleep", "floor_loaf"]);

function collectNumberedPoses(atlas, prefix) {
  const re = new RegExp(`^${prefix}_(\\d+)$`);
  const matches = [];
  for (let i = 0; i < atlas.frames.length; i++) {
    const pose = atlas.frames[i].pose;
    const m = pose.match(re);
    if (m) matches.push({ num: Number(m[1]), pose });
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
  const def = STATE_DEFS[state];
  const baseDur = override?.durationMs ?? def.durationMs ?? DEFAULT_FRAME_DURATION_MS;
  const loop = override?.loop !== null && override?.loop !== undefined ? override.loop : def.loop;
  const frames = poses.map((pose) => {
    const index = atlas.poseToIndex[pose];
    const frameObj = atlas.indexToFrame[index];
    return Object.freeze({ pose, index, durationMs: frameObj.durationMs ?? baseDur });
  });
  return Object.freeze({ state, frames: Object.freeze(frames), loop, nextState: def.next, fallbackUsed });
}

function resolveFallbackPose(atlas, state) {
  const chain = STATE_DEFS[state].fb;
  for (let i = 0; i < chain.length; i++) {
    if (atlas.poseToIndex[chain[i]] !== undefined) return chain[i];
  }
  return atlas.frames[0].pose;
}

function buildClipMap(atlas) {
  const map = {};
  for (const state of Object.keys(STATE_DEFS)) {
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
  if (STATE_DEFS[state] === undefined) throw new RangeError(`unsupported pet state: ${state}`);
}

function assertValidFacing(facing) {
  if (typeof facing !== "string") throw new TypeError("facing must be a string");
  if (facing !== "right" && facing !== "left") throw new RangeError("facing must be 'right' or 'left'");
}

const nextBlinkDelay = (st) => st.blinkMinMs + st.rng() * (st.blinkMaxMs - st.blinkMinMs);
const isPrivacyLocked = (st) => st.privacyActive || st.privacyExitingMs > 0;

function enterState(st, nextState, requestedState = nextState) {
  st.currentState = nextState;
  st.requestedState = requestedState;
  st.clipFrameIndex = 0;
  st.frameElapsedMs = 0;
  st.blinkRemainingMs = 0;
  if (nextState === "idle") st.blinkCountdownMs = nextBlinkDelay(st);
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
 * Create a deterministic pet animation state machine with 15 states, cover_eyes priority, and fallback.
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
