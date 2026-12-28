/**
 * @bff-pet/pet-renderer deterministic 2D physics for drag/throw, scale-aware fall, wall cling/peek, and loaf.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Re-exports MAX_DT_MS from state-machine.js to keep barrel exports unambiguous.
 */

import { assertFinite, isPlainObject } from "./atlas.js";
import { MAX_DT_MS } from "./state-machine.js";

export { MAX_DT_MS };

export const DEFAULT_GRAVITY = 1800;
export const MAX_FALL_SPEED = 1400;
export const MAX_THROW_SPEED = 1600;
export const FALL_MID_SPEED = 260;
export const FALL_HIGH_SPEED = 640;
export const FALL_HIGH_HEIGHT_PX = 260;
export const WALL_ATTACH_MIN_VX = 120;
export const WALL_SLIDE_SPEED = 55;
export const WALL_CLING_TO_PEEK_MS = 1400;
export const WALL_ENTER_MS = 240;
export const WALL_CLING_MAX_MS = 5500;
export const WALL_REATTACH_COOLDOWN_MS = 280;
export const FLOOR_LOAF_IDLE_MS = 12000;
export const AUTO_WALK_SPEED = 72;

const GRAVITY_PER_SCALE = 160;
const WALK_PX_PER_SCALE = 24;
const WALL_SLIDE_PER_SCALE = 6;
const DEFAULT_DRAG_DT_MS = 16;
const DRAG_EMA_ALPHA = 0.45;
const DRAG_HOLD_DECAY_MS = 30;
const DRAG_HOLD_DECAY_RATE = 18;
const DRAG_SWING_NORM_VX = 600;
const WALL_DETACH_PUSH_VX = 90;
const WALL_DETACH_NUDGE_PX = 2;
const WALL_BOUNCE_FACTOR = 0.25;
const GROUND_SLIDE_DECEL = 900;
const WANDER_IDLE_MIN_MS = 900; const WANDER_IDLE_SPAN_MS = 1600;
const WANDER_WALK_MIN_MS = 1200; const WANDER_WALK_SPAN_MS = 2200;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function validateBounds(b) {
  if (!isPlainObject(b)) throw new TypeError("bounds must be a plain object");
  const left = assertFinite(b.left, "bounds.left"); const top = assertFinite(b.top, "bounds.top");
  const right = assertFinite(b.right, "bounds.right"); const bottom = assertFinite(b.bottom, "bounds.bottom");
  if (left >= right || top >= bottom) throw new RangeError("bounds must satisfy left < right and top < bottom");
  return Object.freeze({ left, top, right, bottom });
}

function validateMetrics(m) {
  if (m === undefined || m === null) return Object.freeze({ wallEdgeOffsetPx: 0, headClearancePx: 0, scale: null });
  if (!isPlainObject(m)) throw new TypeError("metrics must be a plain object");
  const wall = m.wallEdgeOffsetPx === undefined ? 0 : assertFinite(m.wallEdgeOffsetPx, "wallEdgeOffsetPx");
  const head = m.headClearancePx === undefined ? 0 : assertFinite(m.headClearancePx, "headClearancePx");
  const sc = m.scale === undefined || m.scale === null ? null : assertFinite(m.scale, "metrics.scale");
  if (wall < 0 || head < 0) throw new RangeError("metrics offsets must be >= 0");
  if (sc !== null && sc <= 0) throw new RangeError("metrics.scale must be > 0");
  return Object.freeze({ wallEdgeOffsetPx: wall, headClearancePx: head, scale: sc });
}

function getEffectiveParams(st) {
  const sc = st.metrics.scale;
  if (sc === null) {
    return {
      gravity: st.explicitGravity ?? DEFAULT_GRAVITY, walkSpeed: AUTO_WALK_SPEED,
      wallSlide: WALL_SLIDE_SPEED, maxFall: MAX_FALL_SPEED,
      midVy: FALL_MID_SPEED, highVy: FALL_HIGH_SPEED, midH: Infinity, highH: FALL_HIGH_HEIGHT_PX
    };
  }
  const gravity = st.explicitGravity ?? GRAVITY_PER_SCALE * sc;
  const availDrop = Math.max(120, st.bounds.bottom - (st.bounds.top + st.metrics.headClearancePx));
  const midH = Math.min(22 * sc, availDrop * 0.18);
  const highH = Math.min(52 * sc, availDrop * 0.45);
  return {
    gravity, walkSpeed: WALK_PX_PER_SCALE * sc, wallSlide: WALL_SLIDE_PER_SCALE * sc,
    maxFall: Math.max(480, Math.min(MAX_FALL_SPEED, 220 * sc)),
    midVy: Math.min(34 * sc, Math.sqrt(2 * gravity * midH)),
    highVy: Math.min(78 * sc, Math.sqrt(2 * gravity * highH)),
    midH, highH
  };
}

function clampToBounds(x, y, bounds, metrics) {
  const minX = bounds.left + metrics.wallEdgeOffsetPx;
  const maxX = bounds.right - metrics.wallEdgeOffsetPx;
  const minY = bounds.top + metrics.headClearancePx;
  const maxY = bounds.bottom;
  const narrowX = minX > maxX;
  const narrowY = minY > maxY;
  return {
    x: narrowX ? (bounds.left + bounds.right) / 2 : clamp(x, minX, maxX),
    y: narrowY ? (bounds.top + bounds.bottom) / 2 : clamp(y, minY, maxY),
    minX, maxX, minY, maxY, narrowX, narrowY,
    hitLeft: !narrowX && x <= minX, hitRight: !narrowX && x >= maxX,
    hitTop: !narrowY && y <= minY, hitBottom: !narrowY && y >= maxY
  };
}

function classifyFallState(vy, dropHeight, p) {
  if (vy < 0) return "jump";
  if (vy >= p.highVy || dropHeight >= p.highH) return "fall_high";
  return vy >= p.midVy || dropHeight >= p.midH ? "fall_mid" : "fall_low";
}

function enterGround(st, landed) {
  st.mode = "ground"; st.vx = 0; st.vy = 0;
  st.wallSide = null; st.wallStage = null; st.wallClingMs = 0;
  st.dropHeight = 0; st.idleMs = 0; st.justLanded = landed;
  st.suggestedState = landed ? "land" : "idle";
}

function buildSnapshot(st) {
  const p = getEffectiveParams(st);
  return Object.freeze({
    x: st.x, y: st.y, vx: st.vx, vy: st.vy, mode: st.mode, facing: st.facing,
    suggestedState: st.suggestedState, dragSwing: st.dragSwing,
    wallSide: st.wallSide, wallStage: st.wallStage, wallClingMs: st.wallClingMs,
    wallCooldownMs: st.wallCooldownMs, dropHeight: st.dropHeight, idleMs: st.idleMs,
    justLanded: st.justLanded, autoWander: st.autoWander,
    effectiveGravity: p.gravity, effectiveWalkSpeed: p.walkSpeed,
    bounds: st.bounds, metrics: st.metrics
  });
}

function stepAir(st, dtSec) {
  const p = getEffectiveParams(st);
  st.vy = Math.min(p.maxFall, st.vy + p.gravity * dtSec);
  if (st.vy < 0 && st.y < st.fallStartY) st.fallStartY = st.y;
  const c = clampToBounds(st.x + st.vx * dtSec, st.y + st.vy * dtSec, st.bounds, st.metrics);
  st.x = c.x; st.y = c.y;
  if (c.hitTop && st.vy < 0) { st.vy = 0; st.fallStartY = st.y; }
  const hitWall = !c.hitBottom && (c.hitLeft || c.hitRight);
  if (hitWall && st.wallCooldownMs === 0 && Math.abs(st.vx) >= WALL_ATTACH_MIN_VX) {
    st.mode = "wall_cling"; st.wallSide = c.hitRight ? "right" : "left";
    st.wallStage = "cling"; st.facing = st.wallSide; st.vx = 0;
    st.vy = Math.min(Math.max(st.vy, 0), p.wallSlide);
    st.wallClingMs = 0; st.dropHeight = 0; st.suggestedState = "wall_cling";
    return;
  }
  if ((c.hitLeft && st.vx < 0) || (c.hitRight && st.vx > 0)) st.vx = -st.vx * WALL_BOUNCE_FACTOR;
  if (c.hitBottom && st.vy >= 0) { enterGround(st, true); return; }
  st.dropHeight = st.vy >= 0 ? Math.max(0, st.y - st.fallStartY) : 0;
  st.suggestedState = classifyFallState(st.vy, st.dropHeight, p);
}

function stepWallCling(st, dt, dtSec) {
  const p = getEffectiveParams(st);
  st.wallClingMs += dt;
  const inPeekPhase = st.wallClingMs >= WALL_CLING_TO_PEEK_MS;
  st.vy = inPeekPhase ? 0 : p.wallSlide;
  const c = clampToBounds(st.x, st.y + st.vy * dtSec, st.bounds, st.metrics);
  st.x = !c.narrowX ? (st.wallSide === "right" ? c.maxX : c.minX) : c.x;
  st.y = c.y;
  if (c.hitBottom && !inPeekPhase) { enterGround(st, true); return; }
  if (st.wallClingMs >= WALL_CLING_MAX_MS) {
    const dirAway = st.wallSide === "right" ? -1 : 1;
    st.x = clampToBounds(st.x + dirAway * WALL_DETACH_NUDGE_PX, st.y, st.bounds, st.metrics).x;
    st.vx = dirAway * WALL_DETACH_PUSH_VX; st.facing = dirAway > 0 ? "right" : "left";
    st.wallSide = null; st.wallStage = null; st.wallClingMs = 0;
    st.wallCooldownMs = WALL_REATTACH_COOLDOWN_MS;
    st.mode = "air"; st.fallStartY = st.y; st.dropHeight = 0; st.suggestedState = "fall_low";
    return;
  }
  if (st.wallClingMs >= WALL_CLING_TO_PEEK_MS + WALL_ENTER_MS) { st.wallStage = "peek"; st.suggestedState = "wall_peek"; }
  else if (inPeekPhase) { st.wallStage = "enter"; st.suggestedState = "wall_enter"; }
  else { st.wallStage = "cling"; st.suggestedState = "wall_cling"; }
}

function stepGround(st, dt, dtSec, suppressWander) {
  const p = getEffectiveParams(st);
  if (Math.abs(st.vx) > 0 && !st.wanderWalking) {
    const c = clampToBounds(st.x + st.vx * dtSec, st.y, st.bounds, st.metrics);
    st.x = c.x;
    if ((c.hitLeft && st.vx < 0) || (c.hitRight && st.vx > 0)) st.vx = -st.vx * WALL_BOUNCE_FACTOR;
    const dv = GROUND_SLIDE_DECEL * dtSec;
    st.vx = Math.abs(st.vx) <= dv ? 0 : st.vx - Math.sign(st.vx) * dv;
    st.idleMs = 0; st.suggestedState = "idle";
    return;
  }
  if (st.autoWander && !suppressWander) {
    st.wanderTimerMs -= dt;
    if (st.wanderTimerMs <= 0) {
      st.wanderWalking = !st.wanderWalking;
      if (st.wanderWalking) {
        st.wanderDir = st.rng() < 0.5 ? -1 : 1; st.facing = st.wanderDir > 0 ? "right" : "left";
        st.wanderTimerMs = WANDER_WALK_MIN_MS + st.rng() * WANDER_WALK_SPAN_MS;
      } else { st.wanderTimerMs = WANDER_IDLE_MIN_MS + st.rng() * WANDER_IDLE_SPAN_MS; }
    }
    if (st.wanderWalking) {
      const c = clampToBounds(st.x + st.wanderDir * p.walkSpeed * dtSec, st.y, st.bounds, st.metrics);
      st.x = c.x;
      if (c.hitLeft && st.wanderDir < 0) { st.wanderDir = 1; st.facing = "right"; }
      if (c.hitRight && st.wanderDir > 0) { st.wanderDir = -1; st.facing = "left"; }
      st.vx = st.wanderDir * p.walkSpeed; st.idleMs = 0; st.suggestedState = "walk";
      return;
    }
    st.vx = 0;
  } else { st.wanderWalking = false; }
  st.idleMs += dt;
  st.suggestedState = st.idleMs >= FLOOR_LOAF_IDLE_MS ? "floor_loaf" : "idle";
}

function startDrag(st, x, y) {
  assertFinite(x, "x"); assertFinite(y, "y");
  st.mode = "drag"; st.vx = 0; st.vy = 0; st.dragSwing = 0; st.dragIdleMs = 0;
  st.wallSide = null; st.wallStage = null; st.wallClingMs = 0; st.idleMs = 0;
  st.justLanded = false; st.wanderWalking = false;
  st.dragOffsetX = st.x - x; st.dragOffsetY = st.y - y; st.suggestedState = "drag";
  return buildSnapshot(st);
}

function updateDragMove(st, x, y, dtMs) {
  assertFinite(x, "x"); assertFinite(y, "y");
  const rawDt = assertFinite(dtMs, "dtMs");
  if (rawDt <= 0) throw new RangeError("dtMs must be > 0");
  if (st.mode !== "drag") return buildSnapshot(st);
  const dtSec = clamp(rawDt, 1, MAX_DT_MS) / 1000;
  const prevX = st.x; const prevY = st.y;
  const c = clampToBounds(x + st.dragOffsetX, y + st.dragOffsetY, st.bounds, st.metrics);
  st.x = c.x; st.y = c.y; st.dragIdleMs = 0;
  const instVx = clamp((st.x - prevX) / dtSec, -MAX_THROW_SPEED, MAX_THROW_SPEED);
  const instVy = clamp((st.y - prevY) / dtSec, -MAX_THROW_SPEED, MAX_THROW_SPEED);
  st.vx = clamp(st.vx * (1 - DRAG_EMA_ALPHA) + instVx * DRAG_EMA_ALPHA, -MAX_THROW_SPEED, MAX_THROW_SPEED);
  st.vy = clamp(st.vy * (1 - DRAG_EMA_ALPHA) + instVy * DRAG_EMA_ALPHA, -MAX_THROW_SPEED, MAX_THROW_SPEED);
  st.dragSwing = clamp(st.vx / DRAG_SWING_NORM_VX, -1, 1); st.suggestedState = "drag";
  return buildSnapshot(st);
}

function releaseDrag(st, zeroVelocity) {
  if (st.mode !== "drag") return buildSnapshot(st);
  if (zeroVelocity) { st.vx = 0; st.vy = 0; }
  st.dragSwing = 0; st.dragIdleMs = 0;
  const c = clampToBounds(st.x, st.y, st.bounds, st.metrics);
  st.x = c.x; st.y = c.y;
  if ((!c.narrowY && st.y < c.maxY) || st.vy < 0) {
    st.mode = "air"; st.fallStartY = st.y; st.dropHeight = 0;
    st.suggestedState = zeroVelocity ? "fall_low" : classifyFallState(st.vy, 0, getEffectiveParams(st));
  } else { enterGround(st, false); }
  return buildSnapshot(st);
}

function syncClamp(st) {
  const c = clampToBounds(st.x, st.y, st.bounds, st.metrics);
  st.x = c.x; st.y = c.y;
  if (st.mode === "ground" && !c.narrowY && st.y < c.maxY) { st.mode = "air"; st.fallStartY = st.y; }
  else if (st.mode === "air" && c.hitBottom) { enterGround(st, false); }
}

function stepPhysics(st, dtMs, stepOpts) {
  assertFinite(dtMs, "dtMs");
  st.justLanded = false;
  if (dtMs <= 0) return buildSnapshot(st);
  const dt = dtMs > MAX_DT_MS ? MAX_DT_MS : dtMs;
  const dtSec = dt / 1000;
  if (st.wallCooldownMs > 0) st.wallCooldownMs = Math.max(0, st.wallCooldownMs - dt);
  if (st.mode === "drag") {
    st.dragIdleMs += dt;
    st.dragSwing *= Math.pow(0.2, dtSec);
    if (Math.abs(st.dragSwing) < 0.01) st.dragSwing = 0;
    if (st.dragIdleMs >= DRAG_HOLD_DECAY_MS) {
      const decay = Math.exp(-DRAG_HOLD_DECAY_RATE * dtSec);
      st.vx = Math.abs(st.vx * decay) < 12 ? 0 : st.vx * decay;
      st.vy = Math.abs(st.vy * decay) < 12 ? 0 : st.vy * decay;
    }
    st.suggestedState = "drag";
  } else if (st.mode === "wall_cling") stepWallCling(st, dt, dtSec);
  else if (st.mode === "air") stepAir(st, dtSec);
  else stepGround(st, dt, dtSec, Boolean(stepOpts?.suppressWander));
  return buildSnapshot(st);
}

function applyPetImpulse(st, vx, vy) {
  const ivx = assertFinite(vx, "vx"); const ivy = assertFinite(vy, "vy");
  if (st.mode === "drag") return buildSnapshot(st);
  const p = getEffectiveParams(st);
  st.vx = clamp(st.vx + ivx, -MAX_THROW_SPEED, MAX_THROW_SPEED);
  st.vy = clamp(st.vy + ivy, -MAX_THROW_SPEED, p.maxFall);
  st.idleMs = 0; st.wanderWalking = false; st.wallSide = null; st.wallStage = null; st.wallClingMs = 0;
  if (st.vx !== 0) st.facing = st.vx > 0 ? "right" : "left";
  const c = clampToBounds(st.x, st.y, st.bounds, st.metrics);
  if (st.vy < 0 || (!c.narrowY && st.y < c.maxY)) {
    st.mode = "air"; st.fallStartY = st.y; st.dropHeight = 0;
    st.suggestedState = classifyFallState(st.vy, 0, p);
  }
  return buildSnapshot(st);
}

function setPetPosition(st, x, y) {
  const c = clampToBounds(assertFinite(x, "x"), assertFinite(y, "y"), st.bounds, st.metrics);
  st.x = c.x; st.y = c.y; st.vx = 0; st.vy = 0;
  st.wallSide = null; st.wallStage = null; st.wallClingMs = 0; st.idleMs = 0; st.justLanded = false;
  st.mode = !c.narrowY && st.y < c.maxY ? "air" : "ground";
  st.fallStartY = st.y; st.dropHeight = 0;
  st.suggestedState = st.mode === "air" ? "fall_low" : "idle";
  return buildSnapshot(st);
}

function createInitialPhysicsState(options) {
  if (!isPlainObject(options)) throw new TypeError("options must be a plain object");
  const bounds = validateBounds(options.bounds); const metrics = validateMetrics(options.metrics);
  const explicitGravity = options.gravity === undefined ? null : assertFinite(options.gravity, "gravity");
  if (explicitGravity !== null && explicitGravity <= 0) throw new RangeError("gravity must be > 0");
  const facing = options.facing === undefined ? "right" : options.facing;
  if (facing !== "right" && facing !== "left") throw new RangeError("facing must be 'right' or 'left'");
  const rng = options.rng === undefined ? Math.random : options.rng;
  if (typeof rng !== "function") throw new TypeError("rng must be a function");
  const initX = options.x === undefined ? (bounds.left + bounds.right) / 2 : assertFinite(options.x, "x");
  const initY = options.y === undefined ? bounds.bottom : assertFinite(options.y, "y");
  const c = clampToBounds(initX, initY, bounds, metrics);
  const airborne = !c.narrowY && c.y < c.maxY;
  return {
    bounds, metrics, explicitGravity, rng, x: c.x, y: c.y, vx: 0, vy: 0, facing,
    mode: airborne ? "air" : "ground", suggestedState: airborne ? "fall_low" : "idle",
    dragSwing: 0, dragIdleMs: 0, dragOffsetX: 0, dragOffsetY: 0,
    wallSide: null, wallStage: null, wallClingMs: 0, wallCooldownMs: 0,
    fallStartY: c.y, dropHeight: 0, idleMs: 0, justLanded: false,
    autoWander: Boolean(options.autoWander), wanderWalking: false,
    wanderDir: facing === "left" ? -1 : 1, wanderTimerMs: WANDER_IDLE_MIN_MS
  };
}

/**
 * Create a deterministic 2D pet physics controller with scale-aware fall/walk and wall-peek phases.
 * @param {object} options
 * @returns {Readonly<object>}
 */
export function createPetPhysics(options) {
  const st = createInitialPhysicsState(options);
  return Object.freeze({
    step: (dtMs, stepOpts) => stepPhysics(st, dtMs, stepOpts),
    beginDrag: (x, y) => startDrag(st, x, y),
    moveDrag: (x, y, dtMs = DEFAULT_DRAG_DT_MS) => updateDragMove(st, x, y, dtMs),
    endDrag: () => releaseDrag(st, false),
    cancelDrag: () => releaseDrag(st, true),
    applyImpulse: (vx, vy) => applyPetImpulse(st, vx, vy),
    setBounds(b) { st.bounds = validateBounds(b); syncClamp(st); return buildSnapshot(st); },
    setMetrics(m) { st.metrics = validateMetrics(m); syncClamp(st); return buildSnapshot(st); },
    setPosition: (x, y) => setPetPosition(st, x, y),
    setAutoWander(enabled) {
      st.autoWander = Boolean(enabled);
      if (!st.autoWander) { st.wanderWalking = false; if (st.mode === "ground") st.vx = 0; }
      else st.wanderTimerMs = Math.min(st.wanderTimerMs, WANDER_IDLE_MIN_MS);
      return st.autoWander;
    },
    getState: () => buildSnapshot(st)
  });
}
