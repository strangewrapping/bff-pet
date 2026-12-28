/**
 * @bff-pet/pet-renderer unified facade combining atlas, state machine, renderer, physics, and interaction.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Preserves createPetRenderer compatibility and adds createInteractivePet full controller.
 */

import {
  MAX_SCALE,
  MIN_SCALE,
  assertFinite,
  assertPositiveInt,
  computeDrawGeometry,
  isPlainObject,
  parseSpriteManifest,
  scanSpriteSheetMetrics
} from "./atlas.js";
import { createPetStateMachine } from "./state-machine.js";
import { createSpriteRenderer } from "./renderer.js";
import { createPetPhysics } from "./physics.js";
import { computeHitZones, createPetInteraction } from "./interaction.js";

export * from "./atlas.js";
export * from "./state-machine.js";
export * from "./renderer.js";
export * from "./physics.js";
export * from "./interaction.js";

const TAP_JUMP_VY_PER_SCALE = -68;
const TAP_DASH_VX_PER_SCALE = 54;
const DRAG_SWING_FACING_THRESHOLD = 0.35;
const GROUND_PASSIVE_STATES = new Set([
  "idle", "walk", "floor_loaf", "drag", "wall_cling", "wall_enter", "wall_peek",
  "fall", "fall_low", "fall_mid", "fall_high"
]);

function computeCurrentGeo(st) {
  const sm = st.stateMachine.getState();
  return computeDrawGeometry(st.atlas, sm.frameIndex, {
    x: st.posX, y: st.posY, scale: st.scale, facing: sm.facing
  });
}

function buildAtlasSummary(atlas) {
  return Object.freeze({
    name: atlas.name, version: atlas.version, frameCount: atlas.frames.length,
    frameWidth: atlas.frameWidth, frameHeight: atlas.frameHeight,
    anchorX: atlas.anchorX, anchorY: atlas.anchorY
  });
}

function buildFacadeState(st) {
  const sm = st.stateMachine.getState();
  const geo = computeCurrentGeo(st);
  return Object.freeze({
    ...sm, x: st.posX, y: st.posY, scale: st.scale,
    headAnchor: geo.headAnchor, atlasSummary: buildAtlasSummary(st.atlas)
  });
}

function derivePhysicsMetrics(atlas, scale) {
  const wallIdx = atlas.poseToIndex.wall_cling_0 ?? atlas.poseToIndex.wall_cling;
  let wallMaxX = atlas.frameWidth - 1;
  if (wallIdx !== undefined && atlas.frameMetrics[wallIdx]?.contentBounds) {
    wallMaxX = atlas.frameMetrics[wallIdx].contentBounds.maxX;
  } else {
    let best = -1;
    for (let i = 0; i < atlas.frames.length; i++) {
      const b = atlas.frameMetrics[atlas.frames[i].index]?.contentBounds;
      if (b && b.maxX > best) best = b.maxX;
    }
    if (best >= 0) wallMaxX = best;
  }
  const idleIdx = atlas.poseToIndex.idle ?? atlas.frames[0].index;
  const idleHeadTopY = atlas.frameMetrics[idleIdx]?.headTopY ?? 0;
  return {
    wallEdgeOffsetPx: Math.max(0, (wallMaxX + 1 - atlas.anchorX) * scale),
    headClearancePx: Math.max(0, (atlas.anchorY - idleHeadTopY) * scale),
    scale
  };
}

/**
 * Create the unified @bff-pet/pet-renderer facade (TASK-004 compatible).
 * @param {object} options
 * @returns {Readonly<object>}
 */
export function createPetRenderer(options) {
  if (!isPlainObject(options)) throw new TypeError("options must be a plain object");
  let atlas = parseSpriteManifest(options.manifest);
  if (options.imageData !== undefined && options.imageData !== null) {
    atlas = scanSpriteSheetMetrics(options.imageData, atlas, { alphaThreshold: options.alphaThreshold });
  }
  const st = {
    atlas,
    stateMachine: createPetStateMachine(atlas, {
      initialState: options.initialState, facing: options.facing,
      rng: options.rng, privacyDebounceMs: options.privacyDebounceMs
    }),
    spriteRenderer: createSpriteRenderer(),
    posX: options.x === undefined ? 0 : assertFinite(options.x, "x"),
    posY: options.y === undefined ? 0 : assertFinite(options.y, "y"),
    scale: options.scale === undefined
      ? atlas.recommendedScale
      : assertPositiveInt(options.scale, "scale", MIN_SCALE, MAX_SCALE)
  };
  return Object.freeze({
    update: (dtMs) => st.stateMachine.update(dtMs),
    render(ctx, sourceImage) {
      const sm = st.stateMachine.getState();
      return st.spriteRenderer.render(ctx, sourceImage, st.atlas, sm.frameIndex, {
        x: st.posX, y: st.posY, scale: st.scale, facing: sm.facing
      });
    },
    dispatch: (event) => st.stateMachine.dispatch(event),
    setState: (state, opts) => st.stateMachine.setState(state, opts),
    setFacing: (dir) => st.stateMachine.setFacing(dir),
    setPosition(x, y) {
      st.posX = assertFinite(x, "x"); st.posY = assertFinite(y, "y");
      return Object.freeze({ x: st.posX, y: st.posY });
    },
    setScale(nextScale) { st.scale = assertPositiveInt(nextScale, "scale", MIN_SCALE, MAX_SCALE); return st.scale; },
    syncMetricsFromImageData(imageData, opts) { st.atlas = scanSpriteSheetMetrics(imageData, st.atlas, opts); return st.atlas; },
    getHeadAnchor: () => computeCurrentGeo(st).headAnchor,
    getState: () => buildFacadeState(st)
  });
}

function syncPhysicsToMachine(st, phy) {
  const sm = st.stateMachine.getState();
  if (sm.privacyShield.active) return;
  if (phy.mode === "wall_cling" || (phy.mode === "ground" && phy.suggestedState === "walk")) {
    st.stateMachine.setFacing(phy.facing);
  }
  if (phy.mode === "drag" || phy.mode === "wall_cling" || phy.mode === "air") {
    if (sm.state !== phy.suggestedState) st.stateMachine.setState(phy.suggestedState, { force: true });
    return;
  }
  if (phy.justLanded) { st.stateMachine.setState("land", { force: true }); return; }
  if (GROUND_PASSIVE_STATES.has(sm.state) && sm.state !== phy.suggestedState) {
    st.stateMachine.setState(phy.suggestedState, { force: true });
  }
}

function buildInteractiveSnapshot(st) {
  const phy = st.physics.getState();
  st.posX = phy.x; st.posY = phy.y;
  const sm = st.stateMachine.getState();
  const geo = computeCurrentGeo(st);
  return Object.freeze({
    ...sm, x: st.posX, y: st.posY, scale: st.scale,
    headAnchor: geo.headAnchor, physics: phy,
    interaction: st.interaction.getState(), atlasSummary: buildAtlasSummary(st.atlas)
  });
}

function initInteractiveState(options) {
  if (!isPlainObject(options)) throw new TypeError("options must be a plain object");
  let atlas = parseSpriteManifest(options.manifest);
  if (options.imageData !== undefined && options.imageData !== null) {
    atlas = scanSpriteSheetMetrics(options.imageData, atlas, { alphaThreshold: options.alphaThreshold });
  }
  const scale = options.scale === undefined
    ? atlas.recommendedScale
    : assertPositiveInt(options.scale, "scale", MIN_SCALE, MAX_SCALE);
  const physicsOpts = isPlainObject(options.physics) ? options.physics : {};
  const physics = createPetPhysics({
    ...physicsOpts, bounds: options.bounds, metrics: derivePhysicsMetrics(atlas, scale),
    x: options.x, y: options.y, facing: options.facing,
    autoWander: options.autoWander ?? physicsOpts.autoWander, rng: options.rng
  });
  const phy = physics.getState();
  return {
    atlas, scale, posX: phy.x, posY: phy.y, physics,
    interaction: createPetInteraction(options.interaction),
    spriteRenderer: createSpriteRenderer(),
    stateMachine: createPetStateMachine(atlas, {
      initialState: options.initialState, facing: options.facing,
      rng: options.rng, privacyDebounceMs: options.privacyDebounceMs
    })
  };
}

function handleInteractiveMove(st, x, y, dtMs) {
  const ev = st.interaction.pointerMove(x, y);
  if (ev.type === "drag_start") {
    st.physics.beginDrag(x, y);
    st.stateMachine.setState("drag", { force: true });
  } else if (ev.type === "drag_move") {
    const phy = st.physics.moveDrag(x, y, dtMs);
    if (Math.abs(phy.dragSwing) >= DRAG_SWING_FACING_THRESHOLD) {
      st.stateMachine.setFacing(phy.dragSwing > 0 ? "right" : "left");
    }
  }
  return ev;
}

function handleInteractiveUp(st, x, y) {
  const ev = st.interaction.pointerUp(x, y);
  if (ev.type === "drag_end") {
    st.physics.endDrag();
  } else if (ev.type === "tap" && ev.reaction) {
    if (ev.reaction === "jump") st.physics.applyImpulse(0, TAP_JUMP_VY_PER_SCALE * st.scale);
    if (ev.reaction === "dash") {
      const dir = st.stateMachine.getState().facing === "left" ? -1 : 1;
      st.physics.applyImpulse(dir * TAP_DASH_VX_PER_SCALE * st.scale, 0);
    }
    st.stateMachine.setState(ev.reaction, { force: true });
  }
  return ev;
}

function handleInteractiveDispatch(st, event) {
  if (isPlainObject(event) && event.type === "privacy.shield") {
    const p = isPlainObject(event.payload) ? event.payload : null;
    const active = p && p.active !== undefined ? p.active : event.active;
    if (active === true) {
      // Silently cancel drag with zero velocity so privacy never flings the pet.
      st.interaction.setPrivacyLocked(true);
      st.interaction.cancel();
      st.physics.cancelDrag();
    }
  }
  const res = st.stateMachine.dispatch(event);
  st.interaction.setPrivacyLocked(st.stateMachine.getState().privacyShield.active);
  return res;
}

function getInteractiveZones(st) {
  const sm = st.stateMachine.getState();
  const phy = st.physics.getState();
  return computeHitZones(st.atlas, sm.frameIndex, { x: phy.x, y: phy.y, scale: st.scale, facing: sm.facing });
}

function updateInteractive(st, dtMs, opts) {
  const before = st.stateMachine.getState();
  st.interaction.setPrivacyLocked(before.privacyShield.active);
  if (!opts?.skipPhysics) {
    const phy = st.physics.step(dtMs, { suppressWander: before.privacyShield.active });
    syncPhysicsToMachine(st, phy);
  }
  const after = st.stateMachine.update(dtMs);
  st.interaction.setPrivacyLocked(after.privacyShield.active);
  return buildInteractiveSnapshot(st);
}

/**
 * Create a full interactive pet controller combining rendering, state machine, physics, and hit zones.
 * @param {object} options
 * @returns {Readonly<object>}
 */
export function createInteractivePet(options) {
  const st = initInteractiveState(options);
  return Object.freeze({
    update: (dtMs, opts) => updateInteractive(st, dtMs, opts),
    render(ctx, sourceImage) {
      const sm = st.stateMachine.getState();
      const phy = st.physics.getState();
      st.posX = phy.x; st.posY = phy.y;
      return st.spriteRenderer.render(ctx, sourceImage, st.atlas, sm.frameIndex, {
        x: phy.x, y: phy.y, scale: st.scale, facing: sm.facing
      });
    },
    pointerDown: (x, y) => st.interaction.pointerDown(x, y, getInteractiveZones(st)),
    pointerMove: (x, y, dtMs) => handleInteractiveMove(st, x, y, dtMs),
    pointerUp: (x, y) => handleInteractiveUp(st, x, y),
    cancelPointer() { st.physics.cancelDrag(); return st.interaction.cancel(); },
    dispatch: (event) => handleInteractiveDispatch(st, event),
    setState: (state, opts) => st.stateMachine.setState(state, opts),
    setFacing: (dir) => st.stateMachine.setFacing(dir),
    setPosition(x, y) {
      const phy = st.physics.setPosition(x, y);
      st.posX = phy.x; st.posY = phy.y;
      return Object.freeze({ x: phy.x, y: phy.y });
    },
    setScale(nextScale) {
      st.scale = assertPositiveInt(nextScale, "scale", MIN_SCALE, MAX_SCALE);
      const phy = st.physics.setMetrics(derivePhysicsMetrics(st.atlas, st.scale));
      st.posX = phy.x; st.posY = phy.y;
      return st.scale;
    },
    setBounds: (bounds) => st.physics.setBounds(bounds),
    setAutoWander: (enabled) => st.physics.setAutoWander(enabled),
    applyImpulse(vx, vy) {
      if (st.stateMachine.getState().privacyShield.active) return st.physics.getState();
      return st.physics.applyImpulse(vx, vy);
    },
    getHitZones: () => getInteractiveZones(st),
    getHeadAnchor: () => computeCurrentGeo(st).headAnchor,
    getState: () => buildInteractiveSnapshot(st)
  });
}
