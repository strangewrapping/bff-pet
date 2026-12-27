/**
 * @bff-pet/pet-renderer sprite manifest parser, pixel headTopY scanner, and anchor geometry.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Supports frozen Option D snake_case manifests and forward-compatible TASK-005 clip fields.
 */

export const DEFAULT_ALPHA_THRESHOLD = 16;
export const DEFAULT_FRAME_DURATION_MS = 180;
export const DEFAULT_SCALE = 6;
export const MIN_SCALE = 1;
export const MAX_SCALE = 12;

export const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const pick = (a, b) => (a !== undefined ? a : b);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function assertFinite(value, name) {
  if (typeof value !== "number") throw new TypeError(`${name} must be a number`);
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  return value;
}

export function assertPositiveInt(value, name, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== "number") throw new TypeError(`${name} must be a number`);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

function assertBounds(rawBounds) {
  if (rawBounds === undefined || rawBounds === null) return null;
  if (!isPlainObject(rawBounds)) throw new TypeError("contentBounds must be an object or null");
  const minX = assertFinite(rawBounds.minX, "contentBounds.minX");
  const minY = assertFinite(rawBounds.minY, "contentBounds.minY");
  const maxX = assertFinite(rawBounds.maxX, "contentBounds.maxX");
  const maxY = assertFinite(rawBounds.maxY, "contentBounds.maxY");
  if (minX > maxX || minY > maxY) throw new RangeError("contentBounds min must be <= max");
  return Object.freeze({ minX, minY, maxX, maxY });
}

function parseFrameEntry(raw, frameHeight, seenIndices) {
  if (!isPlainObject(raw)) throw new TypeError("frame entry must be a plain object");
  const index = assertPositiveInt(raw.index, "frame.index", 0);
  if (seenIndices.has(index)) throw new RangeError(`duplicate frame.index: ${index}`);
  seenIndices.add(index);
  if (typeof raw.pose !== "string" || raw.pose.trim().length === 0) {
    throw new TypeError("frame.pose must be a non-empty string");
  }
  const durationRaw = pick(raw.durationMs, raw.duration_ms);
  const durationMs = durationRaw === undefined ? null : assertFinite(durationRaw, "frame.durationMs");
  if (durationMs !== null && durationMs <= 0) throw new RangeError("frame.durationMs must be > 0");
  const headRaw = pick(raw.headTopY, raw.head_top_y);
  const headTopY = headRaw === undefined ? null : assertFinite(headRaw, "frame.headTopY");
  if (headTopY !== null && (headTopY < 0 || headTopY > frameHeight)) {
    throw new RangeError(`frame.headTopY must be within [0, ${frameHeight}]`);
  }
  const contentBounds = assertBounds(pick(raw.contentBounds, raw.content_bounds));
  const file = typeof raw.file === "string" ? raw.file : "";
  return Object.freeze({ index, pose: raw.pose.trim(), file, durationMs, headTopY, contentBounds });
}

function parseClipsConfig(rawClips) {
  if (rawClips === undefined || rawClips === null) return Object.freeze({});
  if (!isPlainObject(rawClips)) throw new TypeError("manifest.clips must be a plain object");
  const out = {};
  for (const [key, val] of Object.entries(rawClips)) {
    if (Array.isArray(val)) {
      if (val.some((p) => typeof p !== "string" || p.trim().length === 0)) {
        throw new TypeError(`clips.${key} entries must be non-empty strings`);
      }
      out[key] = Object.freeze({ frames: Object.freeze(val.map((p) => p.trim())), loop: null, durationMs: null });
    } else if (isPlainObject(val)) {
      if (!Array.isArray(val.frames) || val.frames.some((p) => typeof p !== "string" || p.trim().length === 0)) {
        throw new TypeError(`clips.${key}.frames must be an array of non-empty strings`);
      }
      const durationMs = val.durationMs === undefined ? null : assertFinite(val.durationMs, `clips.${key}.durationMs`);
      if (durationMs !== null && durationMs <= 0) throw new RangeError(`clips.${key}.durationMs must be > 0`);
      const loop = val.loop === undefined ? null : Boolean(val.loop);
      out[key] = Object.freeze({ frames: Object.freeze(val.frames.map((p) => p.trim())), loop, durationMs });
    } else {
      throw new TypeError(`clips.${key} must be an array or object`);
    }
  }
  return Object.freeze(out);
}

/**
 * Parse and freeze a sprite sheet manifest (supports snake_case and camelCase fields).
 * @param {object} rawManifest
 * @returns {Readonly<object>} Immutable SpriteAtlas
 */
export function parseSpriteManifest(rawManifest) {
  if (!isPlainObject(rawManifest)) throw new TypeError("manifest must be a plain object");
  const frameWidth = assertPositiveInt(pick(rawManifest.frameWidth, rawManifest.frame_width), "frameWidth", 1);
  const frameHeight = assertPositiveInt(pick(rawManifest.frameHeight, rawManifest.frame_height), "frameHeight", 1);
  const anchorX = assertFinite(pick(rawManifest.anchorX, rawManifest.anchor_x), "anchorX");
  const anchorY = assertFinite(pick(rawManifest.anchorY, rawManifest.anchor_y), "anchorY");
  const recRaw = pick(rawManifest.recommendedScale, rawManifest.recommended_scale);
  const recommendedScale = recRaw === undefined ? DEFAULT_SCALE : assertPositiveInt(recRaw, "recommendedScale", MIN_SCALE, MAX_SCALE);
  if (!Array.isArray(rawManifest.frames)) throw new TypeError("manifest.frames must be an array");
  if (rawManifest.frames.length === 0) throw new RangeError("manifest.frames must not be empty");

  const seenIndices = new Set();
  const frames = rawManifest.frames.map((entry) => parseFrameEntry(entry, frameHeight, seenIndices));
  frames.sort((a, b) => a.index - b.index);
  const poseToIndex = {};
  const indexToFrame = {};
  const frameMetrics = {};
  let maxFrameIndex = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.index > maxFrameIndex) maxFrameIndex = f.index;
    if (poseToIndex[f.pose] === undefined) poseToIndex[f.pose] = f.index;
    indexToFrame[f.index] = f;
    frameMetrics[f.index] = Object.freeze({
      headTopY: f.headTopY !== null ? f.headTopY : 0,
      empty: false,
      contentBounds: f.contentBounds
    });
  }
  const clips = parseClipsConfig(rawManifest.clips);
  return Object.freeze({
    name: typeof rawManifest.name === "string" && rawManifest.name.trim() ? rawManifest.name.trim() : "unnamed_sprite",
    version: typeof rawManifest.version === "string" ? rawManifest.version : "1.0",
    frameWidth,
    frameHeight,
    anchorX,
    anchorY,
    recommendedScale,
    maxFrameIndex,
    frames: Object.freeze(frames),
    poseToIndex: Object.freeze(poseToIndex),
    indexToFrame: Object.freeze(indexToFrame),
    frameMetrics: Object.freeze(frameMetrics),
    clips
  });
}

function assertValidAtlas(atlas) {
  if (!isPlainObject(atlas) || !Array.isArray(atlas.frames) || !isPlainObject(atlas.indexToFrame)) {
    throw new TypeError("atlas must be a valid SpriteAtlas from parseSpriteManifest");
  }
}

function scanSingleFrame(data, sheetWidth, srcX, fw, fh, threshold) {
  let minX = fw;
  let minY = fh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < fh; y++) {
    const rowOffset = y * sheetWidth + srcX;
    for (let x = 0; x < fw; x++) {
      if (data[(rowOffset + x) * 4 + 3] >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return Object.freeze({ headTopY: 0, empty: true, contentBounds: null });
  return Object.freeze({
    headTopY: minY,
    empty: false,
    contentBounds: Object.freeze({ minX, minY, maxX, maxY })
  });
}

/**
 * Scan horizontal sprite sheet ImageData to compute per-frame headTopY and visible bounds.
 * Returns a new immutable SpriteAtlas without mutating the input atlas.
 * @param {{ width: number, height: number, data: Uint8ClampedArray|Uint8Array|number[] }} imageData
 * @param {Readonly<object>} atlas
 * @param {{ alphaThreshold?: number }} [options]
 * @returns {Readonly<object>}
 */
export function scanSpriteSheetMetrics(imageData, atlas, options) {
  assertValidAtlas(atlas);
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be a plain object");
  if (!imageData || typeof imageData !== "object") throw new TypeError("imageData must be an object");
  const { width, height, data } = imageData;
  if (!Number.isInteger(width) || width < 0 || !Number.isInteger(height) || height < 0) {
    throw new TypeError("imageData width/height must be non-negative integers");
  }
  if (!data || typeof data.length !== "number" || !Number.isInteger(data.length) || data.length < width * height * 4) {
    throw new TypeError("imageData.data must have length >= width * height * 4");
  }
  const minSheetWidth = (atlas.maxFrameIndex + 1) * atlas.frameWidth;
  if (width < minSheetWidth || height < atlas.frameHeight) {
    throw new RangeError(`imageData (${width}x${height}) is smaller than required sheet (${minSheetWidth}x${atlas.frameHeight})`);
  }
  const rawThresh = options?.alphaThreshold;
  const alphaThreshold = rawThresh === undefined
    ? DEFAULT_ALPHA_THRESHOLD
    : Math.round(clamp(assertFinite(rawThresh, "alphaThreshold"), 1, 255));

  const nextMetrics = {};
  for (let i = 0; i < atlas.frames.length; i++) {
    const f = atlas.frames[i];
    nextMetrics[f.index] = scanSingleFrame(data, width, f.index * atlas.frameWidth, atlas.frameWidth, atlas.frameHeight, alphaThreshold);
  }
  return Object.freeze({ ...atlas, frameMetrics: Object.freeze(nextMetrics) });
}

/**
 * Compute pixel-crisp draw rectangle, anchor-pivoted horizontal flip geometry, and head anchor.
 * Flipping around (anchorX, anchorY) guarantees zero foot jump even when anchorX is off-center.
 * @param {Readonly<object>} atlas
 * @param {number} frameIndex
 * @param {{ x?: number, y?: number, scale?: number, facing?: "right"|"left" }} [params]
 * @returns {Readonly<object>}
 */
export function computeDrawGeometry(atlas, frameIndex, params) {
  assertValidAtlas(atlas);
  const idx = assertPositiveInt(frameIndex, "frameIndex", 0);
  if (!atlas.indexToFrame[idx]) throw new RangeError(`frameIndex ${idx} not found in atlas`);
  if (params !== undefined && !isPlainObject(params)) throw new TypeError("params must be a plain object");
  const p = params || {};
  const x = p.x === undefined ? 0 : assertFinite(p.x, "x");
  const y = p.y === undefined ? 0 : assertFinite(p.y, "y");
  const scale = p.scale === undefined ? atlas.recommendedScale : assertPositiveInt(p.scale, "scale", MIN_SCALE, MAX_SCALE);
  const facing = p.facing === undefined ? "right" : p.facing;
  if (typeof facing !== "string") throw new TypeError("facing must be a string");
  if (facing !== "right" && facing !== "left") throw new RangeError("facing must be 'right' or 'left'");

  const flipX = facing === "left";
  const anchorWorldX = Math.round(x);
  const anchorWorldY = Math.round(y);
  const drawW = atlas.frameWidth * scale;
  const drawH = atlas.frameHeight * scale;
  const localDrawX = -Math.round(atlas.anchorX * scale);
  const localDrawY = -Math.round(atlas.anchorY * scale);
  const drawX = flipX ? anchorWorldX - Math.round((atlas.frameWidth - atlas.anchorX) * scale) : anchorWorldX + localDrawX;
  const drawY = anchorWorldY + localDrawY;
  const metrics = atlas.frameMetrics[idx];
  const headTopY = metrics ? metrics.headTopY : 0;
  const headAnchor = Object.freeze({
    x: anchorWorldX,
    y: Math.round(anchorWorldY - (atlas.anchorY - headTopY) * scale),
    headTopY
  });
  return Object.freeze({
    srcX: idx * atlas.frameWidth,
    srcY: 0,
    srcW: atlas.frameWidth,
    srcH: atlas.frameHeight,
    anchorWorldX,
    anchorWorldY,
    localDrawX,
    localDrawY,
    drawX,
    drawY,
    drawW,
    drawH,
    scale,
    flipX,
    headAnchor
  });
}
