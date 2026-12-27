/**
 * @bff-pet/pet-renderer unified facade combining atlas, state machine, and sprite renderer.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Owns a single atlas, state machine, and renderer to expose clean pet lifecycle and headAnchor APIs.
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

export * from "./atlas.js";
export * from "./state-machine.js";
export * from "./renderer.js";

function computeCurrentGeo(st) {
  const sm = st.stateMachine.getState();
  return computeDrawGeometry(st.atlas, sm.frameIndex, {
    x: st.posX, y: st.posY, scale: st.scale, facing: sm.facing
  });
}

function buildFacadeState(st) {
  const sm = st.stateMachine.getState();
  const geo = computeDrawGeometry(st.atlas, sm.frameIndex, {
    x: st.posX, y: st.posY, scale: st.scale, facing: sm.facing
  });
  return Object.freeze({
    ...sm,
    x: st.posX,
    y: st.posY,
    scale: st.scale,
    headAnchor: geo.headAnchor,
    atlasSummary: Object.freeze({
      name: st.atlas.name,
      version: st.atlas.version,
      frameCount: st.atlas.frames.length,
      frameWidth: st.atlas.frameWidth,
      frameHeight: st.atlas.frameHeight,
      anchorX: st.atlas.anchorX,
      anchorY: st.atlas.anchorY
    })
  });
}

/**
 * Create the unified @bff-pet/pet-renderer facade.
 * @param {{ manifest: object, imageData?: object, alphaThreshold?: number, x?: number, y?: number, scale?: number, facing?: "right"|"left", initialState?: string, rng?: Function, privacyDebounceMs?: number }} options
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
      initialState: options.initialState,
      facing: options.facing,
      rng: options.rng,
      privacyDebounceMs: options.privacyDebounceMs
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
      st.posX = assertFinite(x, "x");
      st.posY = assertFinite(y, "y");
      return Object.freeze({ x: st.posX, y: st.posY });
    },
    setScale(nextScale) { st.scale = assertPositiveInt(nextScale, "scale", MIN_SCALE, MAX_SCALE); return st.scale; },
    syncMetricsFromImageData(imageData, opts) { st.atlas = scanSpriteSheetMetrics(imageData, st.atlas, opts); return st.atlas; },
    getHeadAnchor: () => computeCurrentGeo(st).headAnchor,
    getState: () => buildFacadeState(st)
  });
}
