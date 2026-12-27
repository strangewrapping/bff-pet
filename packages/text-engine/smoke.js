/** [FROZEN] CORE-TEXT-03 (v1.0) — Read-only; CR required before modification.
 * @bff-pet/text-engine pixel smoke engine (MC torch square-smoke dissipation).
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Uses a preallocated TypedArray pool so update() and render() allocate zero objects.
 */

export const MAX_SMOKE_PARTICLES = 400;
export const DEFAULT_SAMPLE_STEP = 5;
export const DEFAULT_SMOKE_DENSITY = 0.2;
export const DEFAULT_SMOKE_SIZE_SCALE = 1.2;
export const DEFAULT_ALPHA_THRESHOLD = 96;
export const DEFAULT_WAVE_SPREAD_MS = 320;
export const DEFAULT_JITTER_MS = 140;
export const DEFAULT_LIFE_MIN_MS = 1800;
export const DEFAULT_LIFE_MAX_MS = 2600;
export const MAX_DT_MS = 100;
export const SMOKE_COLORS = Object.freeze({ bright: "#e2e8f0", mid: "#94a3b8", dark: "#525c70" });

const MIN_STEP = 2;
const MAX_STEP = 8;
const MIN_SIZE_SCALE = 0.5;
const MAX_SIZE_SCALE = 2.0;
const VY_MIN_PX_SEC = 26;
const VY_RANGE_PX_SEC = 12;
const COLOR_LIST = [SMOKE_COLORS.bright, SMOKE_COLORS.mid, SMOKE_COLORS.dark];
const TWO_PI = Math.PI * 2;
const DEFAULT_SAMPLE = Object.freeze({
  step: DEFAULT_SAMPLE_STEP, alphaThreshold: DEFAULT_ALPHA_THRESHOLD,
  density: DEFAULT_SMOKE_DENSITY, rng: Math.random
});
const DEFAULT_TIMING = Object.freeze({
  waveSpreadMs: DEFAULT_WAVE_SPREAD_MS, jitterMs: DEFAULT_JITTER_MS,
  lifeMinMs: DEFAULT_LIFE_MIN_MS, lifeMaxMs: DEFAULT_LIFE_MAX_MS,
  sizeScale: DEFAULT_SMOKE_SIZE_SCALE
});

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const pick = (v, fallback) => (v === undefined ? fallback : v);

function assertFinite(v, name, ErrCtor = TypeError) {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ErrCtor(`${name} must be finite`);
  return v;
}

function assertRng(rng) {
  const fn = pick(rng, Math.random);
  if (typeof fn !== "function") throw new TypeError("rng must be a function");
  return fn;
}

function assertImageData(imageData) {
  if (!imageData || typeof imageData !== "object") throw new TypeError("imageData must be an object");
  const { width, height, data } = imageData;
  if (!Number.isInteger(width) || width < 0 || !Number.isInteger(height) || height < 0) {
    throw new TypeError("imageData width/height must be non-negative integers");
  }
  if (!data || typeof data.length !== "number" || !Number.isInteger(data.length) || data.length < width * height * 4) {
    throw new TypeError("imageData.data must have length >= width * height * 4");
  }
}

function parseSampleOptions(options, base) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be an object");
  const src = options || {};
  const step = pick(src.step, base.step);
  if (!Number.isInteger(step) || step < MIN_STEP || step > MAX_STEP) {
    throw new RangeError("step must be an integer in [2, 8]");
  }
  const alphaThreshold = assertFinite(pick(src.alphaThreshold, base.alphaThreshold), "alphaThreshold", RangeError);
  if (alphaThreshold < 0 || alphaThreshold > 255) throw new RangeError("alphaThreshold out of [0, 255]");
  const density = assertFinite(pick(src.density, base.density), "density", RangeError);
  if (density < 0 || density > 1) throw new RangeError("density out of [0, 1]");
  return { step, alphaThreshold, density, rng: assertRng(pick(src.rng, base.rng)) };
}

function parseTimingOptions(options, base) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be an object");
  const src = options || {};
  const waveSpreadMs = assertFinite(pick(src.waveSpreadMs, base.waveSpreadMs), "waveSpreadMs", RangeError);
  const jitterMs = assertFinite(pick(src.jitterMs, base.jitterMs), "jitterMs", RangeError);
  const lifeMinMs = assertFinite(pick(src.lifeMinMs, base.lifeMinMs), "lifeMinMs", RangeError);
  const lifeMaxMs = assertFinite(pick(src.lifeMaxMs, base.lifeMaxMs), "lifeMaxMs", RangeError);
  const rawScale = assertFinite(pick(src.sizeScale, base.sizeScale), "sizeScale", RangeError);
  if (waveSpreadMs < 0 || jitterMs < 0) throw new RangeError("waveSpreadMs/jitterMs must be >= 0");
  if (lifeMinMs <= 0 || lifeMaxMs <= 0 || lifeMinMs > lifeMaxMs) {
    throw new RangeError("lifeMinMs/lifeMaxMs must be > 0 and lifeMinMs <= lifeMaxMs");
  }
  return { waveSpreadMs, jitterMs, lifeMinMs, lifeMaxMs, sizeScale: clamp(rawScale, MIN_SIZE_SCALE, MAX_SIZE_SCALE) };
}

function computeVisual(p, pool, idx) {
  const scale = pool.sizeScale[idx];
  let baseSize;
  if (p < 0.25) {
    baseSize = 6; pool.colorIdx[idx] = 0; pool.alpha[idx] = 0.95;
  } else if (p < 0.65) {
    baseSize = p < 0.48 ? 5 : 3;
    pool.colorIdx[idx] = 1;
    pool.alpha[idx] = 0.95 - ((p - 0.25) / 0.4) * 0.4;
  } else {
    baseSize = p < 0.82 ? 3 : 2;
    pool.colorIdx[idx] = 2;
    pool.alpha[idx] = Math.max(0, 0.55 * (1 - (p - 0.65) / 0.35));
  }
  pool.size[idx] = Math.max(1, Math.round(baseSize * scale));
}

/**
 * Sample opaque pixels from an offscreen ImageData via row-major block thresholding
 * using configurable step (2..8, default 5) and sparse density (default 0.30).
 */
export function sampleImageDataToPixels(imageData, options) {
  assertImageData(imageData);
  const { step, alphaThreshold, density, rng } = parseSampleOptions(options, DEFAULT_SAMPLE);
  const { width, height, data } = imageData;
  if (width === 0 || height === 0) return [];
  const points = [];
  for (let by = 0; by < height; by += step) {
    const yEnd = by + step < height ? by + step : height;
    for (let bx = 0; bx < width; bx += step) {
      const xEnd = bx + step < width ? bx + step : width;
      let hitX = -1, hitY = -1;
      for (let y = by; y < yEnd && hitX < 0; y++) {
        const row = y * width;
        for (let x = bx; x < xEnd; x++) {
          const a = data[(row + x) * 4 + 3];
          if (a > 0 && a >= alphaThreshold) { hitX = x; hitY = y; break; }
        }
      }
      if (hitX >= 0 && rng() < density) points.push({ localX: hitX, localY: hitY });
    }
  }
  return points;
}

function allocatePool(n) {
  return {
    active: new Uint8Array(n), seq: new Float64Array(n),
    x: new Float64Array(n), px: new Float64Array(n), y: new Float64Array(n),
    vx: new Float64Array(n), vy: new Float64Array(n),
    swayAmp: new Float64Array(n), swayFreq: new Float64Array(n), swayPhase: new Float64Array(n),
    ageMs: new Float64Array(n), lifeMs: new Float64Array(n), sizeScale: new Float32Array(n),
    size: new Uint8Array(n), colorIdx: new Uint8Array(n), alpha: new Float64Array(n)
  };
}

function findSlotIndex(pool, capacity, activeCount) {
  if (activeCount < capacity) {
    for (let i = 0; i < capacity; i++) if (pool.active[i] === 0) return i;
  }
  let visIdx = -1, visAge = -Infinity, visSeq = Infinity;
  let waitIdx = -1, waitSeq = Infinity;
  for (let i = 0; i < capacity; i++) {
    const age = pool.ageMs[i], s = pool.seq[i];
    if (age >= 0) {
      if (age > visAge || (age === visAge && s < visSeq)) { visIdx = i; visAge = age; visSeq = s; }
    } else if (s < waitSeq) {
      waitIdx = i; waitSeq = s;
    }
  }
  return visIdx >= 0 ? visIdx : waitIdx;
}

function writeParticle(state, localX, localY, originX, originY, safeWidth, timing, rng) {
  const { pool, capacity } = state;
  const idx = findSlotIndex(pool, capacity, state.activeCount);
  if (pool.active[idx] === 1) {
    if (pool.ageMs[idx] >= 0) state.visibleCount--; else state.waitingCount--;
    state.totalEvicted++;
  } else {
    state.activeCount++;
    if (state.activeCount > state.peakActive) state.peakActive = state.activeCount;
  }
  const delayMs = clamp(localX / safeWidth, 0, 1) * timing.waveSpreadMs + rng() * timing.jitterMs;
  const x0 = originX + localX, y0 = originY + localY;
  pool.active[idx] = 1;
  pool.seq[idx] = state.nextSeq++;
  pool.x[idx] = x0; pool.px[idx] = x0; pool.y[idx] = y0;
  pool.vx[idx] = (rng() - 0.5) * 9;
  pool.vy[idx] = -(VY_MIN_PX_SEC + rng() * VY_RANGE_PX_SEC);
  pool.swayAmp[idx] = 1.6 + rng() * 2.4;
  pool.swayFreq[idx] = 2.2 + rng() * 1.6;
  pool.swayPhase[idx] = rng() * TWO_PI;
  pool.ageMs[idx] = delayMs === 0 ? 0 : -delayMs;
  pool.lifeMs[idx] = timing.lifeMinMs + rng() * (timing.lifeMaxMs - timing.lifeMinMs);
  pool.sizeScale[idx] = timing.sizeScale;
  computeVisual(0, pool, idx);
  if (pool.ageMs[idx] >= 0) state.visibleCount++; else state.waitingCount++;
  state.totalSpawned++;
}

function spawnPoints(state, points, originX, originY, lineWidth, spawnOptions) {
  if (!Array.isArray(points)) throw new TypeError("points must be an array");
  assertFinite(originX, "originX", TypeError);
  assertFinite(originY, "originY", TypeError);
  assertFinite(lineWidth, "lineWidth", TypeError);
  const timing = parseTimingOptions(spawnOptions, state.timingBase);
  const rng = assertRng(pick(spawnOptions?.rng, state.sampleBase.rng));
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") throw new TypeError("point must be an object");
    assertFinite(pt.localX, "point.localX", TypeError);
    assertFinite(pt.localY, "point.localY", TypeError);
  }
  const safeWidth = Math.max(1, lineWidth);
  for (let i = 0; i < points.length; i++) {
    writeParticle(state, points[i].localX, points[i].localY, originX, originY, safeWidth, timing, rng);
  }
  return points.length;
}

function spawnImageData(state, imageData, originX, originY, spawnOptions) {
  assertImageData(imageData);
  assertFinite(originX, "originX", TypeError);
  assertFinite(originY, "originY", TypeError);
  const sampleCfg = parseSampleOptions(spawnOptions, state.sampleBase);
  const timing = parseTimingOptions(spawnOptions, state.timingBase);
  const lw = pick(spawnOptions?.lineWidth, imageData.width);
  assertFinite(lw, "lineWidth", TypeError);
  const pts = sampleImageDataToPixels(imageData, sampleCfg);
  return spawnPoints(state, pts, originX, originY, lw, { ...timing, rng: sampleCfg.rng });
}

function updatePool(state, dtMs) {
  assertFinite(dtMs, "dtMs", TypeError);
  if (dtMs <= 0 || state.activeCount === 0) return state.activeCount;
  const dt = dtMs > MAX_DT_MS ? MAX_DT_MS : dtMs;
  const { pool, capacity } = state;
  let nextWait = 0, nextVis = 0;
  for (let i = 0; i < capacity; i++) {
    if (pool.active[i] === 0) continue;
    const prevAge = pool.ageMs[i];
    const nextAge = prevAge + dt;
    const life = pool.lifeMs[i];
    if (nextAge >= life) { pool.active[i] = 0; state.totalExpired++; continue; }
    pool.ageMs[i] = nextAge;
    if (nextAge < 0) { nextWait++; continue; }
    const activeDtSec = (prevAge < 0 ? nextAge : dt) * 0.001;
    const p = nextAge / life;
    const damp = p < 0.65 ? Math.pow(0.94, activeDtSec) : Math.pow(0.78, activeDtSec);
    pool.vy[i] *= damp; pool.vx[i] *= damp;
    pool.y[i] += pool.vy[i] * activeDtSec;
    pool.px[i] += pool.vx[i] * activeDtSec;
    const swayBlend = p >= 0.25 ? Math.min(1, (p - 0.25) / 0.1) : 0;
    const sway = swayBlend > 0
      ? Math.sin(nextAge * 0.001 * pool.swayFreq[i] + pool.swayPhase[i]) * pool.swayAmp[i] * swayBlend : 0;
    pool.x[i] = pool.px[i] + sway;
    computeVisual(p, pool, i);
    nextVis++;
  }
  state.waitingCount = nextWait; state.visibleCount = nextVis; state.activeCount = nextWait + nextVis;
  return state.activeCount;
}

function renderPool(state, ctx) {
  if (!ctx || typeof ctx !== "object" || typeof ctx.save !== "function" ||
      typeof ctx.restore !== "function" || typeof ctx.fillRect !== "function") {
    throw new TypeError("ctx must implement save, restore, and fillRect");
  }
  if (state.visibleCount === 0) return 0;
  const { pool, capacity } = state;
  let drawn = 0;
  ctx.save();
  try {
    // Keep square smoke particles crisp and isolated from upstream text shadows.
    ctx.imageSmoothingEnabled = false;
    ctx.shadowBlur = 0; ctx.shadowColor = "transparent"; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
    let lastColorIdx = -1;
    for (let i = 0; i < capacity; i++) {
      if (pool.active[i] === 0 || pool.ageMs[i] < 0) continue;
      const cIdx = pool.colorIdx[i];
      if (cIdx !== lastColorIdx) { ctx.fillStyle = COLOR_LIST[cIdx]; lastColorIdx = cIdx; }
      const sz = pool.size[i];
      ctx.globalAlpha = pool.alpha[i];
      ctx.fillRect(Math.round(pool.x[i] - sz * 0.5), Math.round(pool.y[i] - sz * 0.5), sz, sz);
      drawn++;
    }
  } finally { ctx.restore(); }
  return drawn;
}

function buildSnapshot(state) {
  const { pool, capacity } = state;
  const list = [];
  for (let i = 0; i < capacity; i++) {
    if (pool.active[i] === 0) continue;
    const visible = pool.ageMs[i] >= 0;
    list.push(Object.freeze({
      x: pool.x[i], y: pool.y[i], ageMs: pool.ageMs[i], lifeMs: pool.lifeMs[i],
      size: visible ? pool.size[i] : 0,
      color: visible ? COLOR_LIST[pool.colorIdx[i]] : SMOKE_COLORS.bright,
      alpha: visible ? pool.alpha[i] : 0
    }));
  }
  return Object.freeze(list);
}

/** Create a fixed-capacity MC torch pixel smoke particle engine (max 400 particles). */
export function createSmokeSystem(options) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be an object");
  const src = options || {};
  const rawMax = pick(src.maxParticles, MAX_SMOKE_PARTICLES);
  assertFinite(rawMax, "maxParticles", RangeError);
  const capacity = clamp(Math.floor(rawMax), 1, MAX_SMOKE_PARTICLES);
  const state = {
    capacity,
    sampleBase: parseSampleOptions(src, DEFAULT_SAMPLE),
    timingBase: parseTimingOptions(src, DEFAULT_TIMING),
    pool: allocatePool(capacity),
    activeCount: 0, waitingCount: 0, visibleCount: 0,
    peakActive: 0, totalSpawned: 0, totalEvicted: 0, totalExpired: 0, nextSeq: 1
  };
  return Object.freeze({
    spawnFromImageData: (img, ox, oy, opts) => spawnImageData(state, img, ox, oy, opts),
    spawnFromPoints: (pts, ox, oy, lw, opts) => spawnPoints(state, pts, ox, oy, lw, opts),
    update: (dtMs) => updatePool(state, dtMs),
    render: (ctx) => renderPool(state, ctx),
    clear() { state.pool.active.fill(0); state.activeCount = state.waitingCount = state.visibleCount = 0; },
    getStats: () => ({
      activeCount: state.activeCount, waitingCount: state.waitingCount, visibleCount: state.visibleCount,
      capacity: state.capacity, peakActive: state.peakActive,
      totalSpawned: state.totalSpawned, totalEvicted: state.totalEvicted, totalExpired: state.totalExpired
    }),
    getActiveSnapshot: () => buildSnapshot(state)
  });
}
