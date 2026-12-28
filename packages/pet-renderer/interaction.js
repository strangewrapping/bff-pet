/**
 * @bff-pet/pet-renderer mirrored body-part hit zones and pointer interaction router.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Partitions visible sprite bounds into 3 mutually exclusive regions mirrored around anchorX.
 */

import { assertFinite, computeDrawGeometry, isPlainObject } from "./atlas.js";

export const HIT_ZONES = Object.freeze({ HEAD: "head", BODY: "body", TAIL: "tail" });
export const DRAG_THRESHOLD_PX = 6;
export const DEFAULT_ZONE_REACTIONS = Object.freeze({ head: "happy", body: "jump", tail: "dash" });

const HEAD_SPLIT_RATIO = 0.48;
const TAIL_SPLIT_RATIO = 0.36;

function makeWorldRect(localRect, atlas, geo) {
  const s = geo.scale;
  const wx0 = geo.flipX
    ? geo.anchorWorldX + (atlas.anchorX - localRect.x1) * s
    : geo.anchorWorldX + (localRect.x0 - atlas.anchorX) * s;
  const wx1 = geo.flipX
    ? geo.anchorWorldX + (atlas.anchorX - localRect.x0) * s
    : geo.anchorWorldX + (localRect.x1 - atlas.anchorX) * s;
  const wy0 = geo.anchorWorldY + (localRect.y0 - atlas.anchorY) * s;
  const wy1 = geo.anchorWorldY + (localRect.y1 - atlas.anchorY) * s;
  return Object.freeze({ x: wx0, y: wy0, width: wx1 - wx0, height: wy1 - wy0, right: wx1, bottom: wy1 });
}

const pointInRect = (px, py, r) => px >= r.x && px < r.right && py >= r.y && py < r.bottom;

function assertValidRect(rect, name) {
  if (!isPlainObject(rect)) throw new TypeError(`${name} must be a plain object`);
  assertFinite(rect.x, `${name}.x`); assertFinite(rect.y, `${name}.y`);
  assertFinite(rect.right, `${name}.right`); assertFinite(rect.bottom, `${name}.bottom`);
}

function assertValidZones(zones) {
  if (!isPlainObject(zones)) throw new TypeError("zones must be a plain object");
  assertValidRect(zones.head, "zones.head");
  assertValidRect(zones.body, "zones.body");
  assertValidRect(zones.tail, "zones.tail");
}

/**
 * Compute 3 strictly disjoint world-space hit zones (head, body, tail) mirrored around anchorX.
 * @param {Readonly<object>} atlas
 * @param {number} frameIndex
 * @param {{ x?: number, y?: number, scale?: number, facing?: "right"|"left" }} [drawParams]
 * @returns {Readonly<object>}
 */
export function computeHitZones(atlas, frameIndex, drawParams) {
  const geo = computeDrawGeometry(atlas, frameIndex, drawParams);
  const metrics = atlas.frameMetrics[frameIndex];
  const b = metrics?.contentBounds;
  const lx0 = b ? b.minX : 0;
  const lx1 = b ? b.maxX + 1 : atlas.frameWidth;
  const ly0 = b ? b.minY : (metrics ? metrics.headTopY : 0);
  const ly1 = b ? b.maxY + 1 : atlas.frameHeight;

  const splitY = ly0 + (ly1 - ly0) * HEAD_SPLIT_RATIO;
  const splitX = lx0 + (lx1 - lx0) * TAIL_SPLIT_RATIO;
  // Disjoint local partition: top = head, bottom rear = tail, bottom front = body.
  const head = makeWorldRect({ x0: lx0, y0: ly0, x1: lx1, y1: splitY }, atlas, geo);
  const tail = makeWorldRect({ x0: lx0, y0: splitY, x1: splitX, y1: ly1 }, atlas, geo);
  const body = makeWorldRect({ x0: splitX, y0: splitY, x1: lx1, y1: ly1 }, atlas, geo);
  const bounds = makeWorldRect({ x0: lx0, y0: ly0, x1: lx1, y1: ly1 }, atlas, geo);
  return Object.freeze({ head, body, tail, bounds, flipX: geo.flipX });
}

/**
 * Hit-test a world coordinate against computed disjoint hit zones.
 * @param {{ x: number, y: number }} point
 * @param {Readonly<object>} zones
 * @returns {"head"|"body"|"tail"|null}
 */
export function hitTestPet(point, zones) {
  if (!isPlainObject(point)) throw new TypeError("point must be a plain object");
  const px = assertFinite(point.x, "point.x");
  const py = assertFinite(point.y, "point.y");
  assertValidZones(zones);
  if (pointInRect(px, py, zones.head)) return HIT_ZONES.HEAD;
  if (pointInRect(px, py, zones.tail)) return HIT_ZONES.TAIL;
  if (pointInRect(px, py, zones.body)) return HIT_ZONES.BODY;
  return null;
}

function buildReactionMap(raw) {
  if (raw === undefined) return DEFAULT_ZONE_REACTIONS;
  if (!isPlainObject(raw)) throw new TypeError("zoneReactions must be a plain object");
  const out = { ...DEFAULT_ZONE_REACTIONS };
  for (const key of ["head", "body", "tail"]) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== "string" || !raw[key].trim()) {
        throw new TypeError(`zoneReactions.${key} must be a non-empty string`);
      }
      out[key] = raw[key].trim();
    }
  }
  return Object.freeze(out);
}

function resetPointer(st) {
  st.active = false; st.dragging = false; st.zone = null;
}

function handlePointerDown(st, x, y, zones) {
  const px = assertFinite(x, "x"); const py = assertFinite(y, "y");
  assertValidZones(zones);
  st.lastX = px; st.lastY = py;
  if (st.privacyLocked) { resetPointer(st); return Object.freeze({ type: "blocked_privacy", zone: null, x: px, y: py }); }
  const hit = hitTestPet({ x: px, y: py }, zones);
  if (!hit) { resetPointer(st); return Object.freeze({ type: "none", zone: null, x: px, y: py }); }
  st.active = true; st.dragging = false; st.zone = hit; st.downX = px; st.downY = py;
  return Object.freeze({ type: "none", zone: hit, x: px, y: py });
}

function handlePointerMove(st, x, y) {
  const px = assertFinite(x, "x"); const py = assertFinite(y, "y");
  st.lastX = px; st.lastY = py;
  if (st.privacyLocked) { resetPointer(st); return Object.freeze({ type: "blocked_privacy", zone: null, x: px, y: py }); }
  if (!st.active) return Object.freeze({ type: "none", zone: null, x: px, y: py });
  if (!st.dragging) {
    if (Math.hypot(px - st.downX, py - st.downY) >= st.dragThresholdPx) {
      st.dragging = true;
      return Object.freeze({ type: "drag_start", zone: st.zone, x: px, y: py });
    }
    return Object.freeze({ type: "none", zone: st.zone, x: px, y: py });
  }
  return Object.freeze({ type: "drag_move", zone: st.zone, x: px, y: py });
}

function handlePointerUp(st, x, y) {
  const px = assertFinite(x, "x"); const py = assertFinite(y, "y");
  st.lastX = px; st.lastY = py;
  if (st.privacyLocked) { resetPointer(st); return Object.freeze({ type: "blocked_privacy", zone: null, x: px, y: py }); }
  if (!st.active) return Object.freeze({ type: "none", zone: null, x: px, y: py });
  const wasDragging = st.dragging; const zone = st.zone;
  resetPointer(st);
  if (wasDragging) return Object.freeze({ type: "drag_end", zone, x: px, y: py });
  return Object.freeze({ type: "tap", zone, reaction: st.reactions[zone], x: px, y: py });
}

/**
 * Create a pointer interaction classifier separating short taps from thresholded drags.
 * @param {{ dragThresholdPx?: number, zoneReactions?: object, privacyLocked?: boolean }} [options]
 * @returns {Readonly<object>}
 */
export function createPetInteraction(options) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be a plain object");
  const opt = options || {};
  const dragThresholdPx = opt.dragThresholdPx === undefined
    ? DRAG_THRESHOLD_PX
    : assertFinite(opt.dragThresholdPx, "dragThresholdPx");
  if (dragThresholdPx < 0) throw new RangeError("dragThresholdPx must be >= 0");
  if (opt.privacyLocked !== undefined && typeof opt.privacyLocked !== "boolean") {
    throw new TypeError("privacyLocked must be a boolean");
  }
  const st = {
    dragThresholdPx,
    reactions: buildReactionMap(opt.zoneReactions),
    privacyLocked: Boolean(opt.privacyLocked),
    active: false, dragging: false, zone: null,
    downX: 0, downY: 0, lastX: 0, lastY: 0
  };
  return Object.freeze({
    pointerDown: (x, y, zones) => handlePointerDown(st, x, y, zones),
    pointerMove: (x, y) => handlePointerMove(st, x, y),
    pointerUp: (x, y) => handlePointerUp(st, x, y),
    cancel() {
      const hadActive = st.active;
      resetPointer(st);
      return Object.freeze({ type: hadActive ? "cancelled" : "none", zone: null, x: st.lastX, y: st.lastY });
    },
    setPrivacyLocked(locked) {
      if (typeof locked !== "boolean") throw new TypeError("locked must be a boolean");
      const cancelled = locked && st.active;
      st.privacyLocked = locked;
      if (cancelled) resetPointer(st);
      return Object.freeze({ privacyLocked: st.privacyLocked, cancelled });
    },
    getState: () => Object.freeze({
      active: st.active, dragging: st.dragging, zone: st.zone,
      privacyLocked: st.privacyLocked, dragThresholdPx: st.dragThresholdPx
    })
  });
}
