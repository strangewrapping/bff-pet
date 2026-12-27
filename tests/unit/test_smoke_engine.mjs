import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import {
  MAX_SMOKE_PARTICLES,
  DEFAULT_SAMPLE_STEP,
  DEFAULT_SMOKE_DENSITY,
  DEFAULT_ALPHA_THRESHOLD,
  DEFAULT_WAVE_SPREAD_MS,
  DEFAULT_JITTER_MS,
  DEFAULT_LIFE_MIN_MS,
  DEFAULT_LIFE_MAX_MS,
  MAX_DT_MS,
  SMOKE_COLORS,
  sampleImageDataToPixels,
  createSmokeSystem
} from "../../packages/text-engine/smoke.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const SMOKE_PATH = path.join(REPO_ROOT, "packages/text-engine/smoke.js");
const REPORT_PATH = path.join(REPO_ROOT, "docs/evidence/TASK-002/report.json");
const WRITE_REPORT = process.argv.includes("--write-report");

const tSuiteStart = performance.now();

function makePrng(seed = 0x12345678) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeImage(width, height, fillAlpha = 0) {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fillAlpha > 0) {
    for (let i = 3; i < data.length; i += 4) data[i] = fillAlpha;
  }
  return { width, height, data };
}

function setPixelAlpha(img, x, y, alpha) {
  img.data[(y * img.width + x) * 4 + 3] = alpha;
}

function makeMockCtx(record = true) {
  const calls = [];
  let saves = 0;
  let restores = 0;
  const ctx = {
    fillStyle: "#000000",
    globalAlpha: 1,
    shadowBlur: 12,
    shadowColor: "#112233",
    shadowOffsetX: 3,
    shadowOffsetY: 4,
    save() { saves++; },
    restore() { restores++; },
    fillRect(x, y, w, h) {
      if (record) {
        calls.push({
          x, y, w, h,
          fillStyle: ctx.fillStyle,
          globalAlpha: ctx.globalAlpha,
          shadowBlur: ctx.shadowBlur,
          shadowColor: ctx.shadowColor,
          shadowOffsetX: ctx.shadowOffsetX,
          shadowOffsetY: ctx.shadowOffsetY
        });
      }
    },
    getSaves: () => saves,
    getRestores: () => restores,
    calls
  };
  return ctx;
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(4));
}

function assertConservation(sys) {
  const s = sys.getStats();
  assert.equal(s.waitingCount + s.visibleCount, s.activeCount);
  assert.equal(s.totalSpawned - s.totalEvicted - s.totalExpired, s.activeCount);
}

const results = [];
function runTest(name, fn) {
  const t0 = performance.now();
  try {
    fn();
    results.push({ name, passed: true, durationMs: Number((performance.now() - t0).toFixed(3)) });
  } catch (err) {
    results.push({
      name,
      passed: false,
      durationMs: Number((performance.now() - t0).toFixed(3)),
      error: err?.message || String(err)
    });
  }
}

runTest("01_exported_constants_and_frozen_colors", () => {
  assert.equal(MAX_SMOKE_PARTICLES, 400);
  assert.equal(DEFAULT_SAMPLE_STEP, 2);
  assert.equal(DEFAULT_SMOKE_DENSITY, 0.58);
  assert.equal(DEFAULT_ALPHA_THRESHOLD, 96);
  assert.equal(DEFAULT_WAVE_SPREAD_MS, 180);
  assert.equal(DEFAULT_JITTER_MS, 80);
  assert.equal(DEFAULT_LIFE_MIN_MS, 560);
  assert.equal(DEFAULT_LIFE_MAX_MS, 820);
  assert.equal(MAX_DT_MS, 100);
  assert.deepEqual(SMOKE_COLORS, { bright: "#e2e8f0", mid: "#94a3b8", dark: "#525c70" });
  assert.equal(Object.isFrozen(SMOKE_COLORS), true);
});

runTest("02_empty_and_transparent_image_sampling", () => {
  assert.deepEqual(sampleImageDataToPixels(makeImage(0, 0)), []);
  assert.deepEqual(sampleImageDataToPixels(makeImage(0, 10)), []);
  assert.deepEqual(sampleImageDataToPixels(makeImage(10, 0)), []);
  assert.deepEqual(sampleImageDataToPixels(makeImage(12, 12, 0), { density: 1 }), []);
});

runTest("03_alpha_threshold_and_zero_skips_transparent", () => {
  const img = makeImage(4, 2, 0);
  setPixelAlpha(img, 0, 0, 0);
  setPixelAlpha(img, 2, 0, 1);
  const p0 = sampleImageDataToPixels(img, { step: 2, alphaThreshold: 0, density: 1 });
  assert.deepEqual(p0, [{ localX: 2, localY: 0 }]);

  setPixelAlpha(img, 0, 0, 95);
  setPixelAlpha(img, 2, 0, 96);
  const p96 = sampleImageDataToPixels(img, { step: 2, alphaThreshold: 96, density: 1 });
  assert.deepEqual(p96, [{ localX: 2, localY: 0 }]);
});

runTest("04_in_block_1px_thin_stroke_not_missed_and_row_major", () => {
  const img2 = makeImage(2, 2, 0);
  setPixelAlpha(img2, 1, 1, 200);
  assert.deepEqual(sampleImageDataToPixels(img2, { step: 2, density: 1 }), [{ localX: 1, localY: 1 }]);

  const img3 = makeImage(3, 3, 0);
  setPixelAlpha(img3, 2, 2, 255);
  assert.deepEqual(sampleImageDataToPixels(img3, { step: 3, density: 1 }), [{ localX: 2, localY: 2 }]);

  setPixelAlpha(img3, 2, 0, 255);
  setPixelAlpha(img3, 0, 1, 255);
  assert.deepEqual(sampleImageDataToPixels(img3, { step: 3, density: 1 }), [{ localX: 2, localY: 0 }]);
});

runTest("05_step_2_and_3_and_sparse_density_50_to_65_percent", () => {
  const img = makeImage(60, 60, 255);
  const full2 = sampleImageDataToPixels(img, { step: 2, density: 1 });
  const full3 = sampleImageDataToPixels(img, { step: 3, density: 1 });
  assert.equal(full2.length, 900);
  assert.equal(full3.length, 400);

  const sparse2 = sampleImageDataToPixels(img, { step: 2, rng: makePrng(42) });
  const ratio2 = sparse2.length / full2.length;
  assert.ok(ratio2 >= 0.5 && ratio2 <= 0.65, `step=2 ratio ${ratio2} out of [0.50, 0.65]`);

  const sparse3 = sampleImageDataToPixels(img, { step: 3, rng: makePrng(99) });
  const ratio3 = sparse3.length / full3.length;
  assert.ok(ratio3 >= 0.5 && ratio3 <= 0.65, `step=3 ratio ${ratio3} out of [0.50, 0.65]`);
});

runTest("06_wave_monotonicity_and_localX_clamping", () => {
  const sys = createSmokeSystem({ waveSpreadMs: 200, jitterMs: 0, rng: () => 0.5 });
  const pts = [
    { localX: -20, localY: 0 },
    { localX: 0, localY: 0 },
    { localX: 50, localY: 0 },
    { localX: 100, localY: 0 },
    { localX: 250, localY: 0 }
  ];
  sys.spawnFromPoints(pts, 10, 20, 100);
  const snap = sys.getActiveSnapshot();
  assert.equal(snap.length, 5);
  assert.equal(snap[0].ageMs, 0);
  assert.equal(snap[1].ageMs, 0);
  assert.equal(snap[2].ageMs, -100);
  assert.equal(snap[3].ageMs, -200);
  assert.equal(snap[4].ageMs, -200);
  assert.ok(snap[1].ageMs > snap[2].ageMs && snap[2].ageMs > snap[3].ageMs);
});

runTest("07_waiting_particles_do_not_move_or_render", () => {
  const sys = createSmokeSystem({ waveSpreadMs: 200, jitterMs: 0, rng: () => 0.5 });
  sys.spawnFromPoints([{ localX: 100, localY: 10 }], 50, 80, 100);
  const ctx = makeMockCtx();
  assert.equal(sys.render(ctx), 0);
  assert.equal(ctx.getSaves(), 0);
  assert.equal(ctx.getRestores(), 0);
  sys.update(100);
  const [p] = sys.getActiveSnapshot();
  assert.equal(p.ageMs, -100);
  assert.equal(p.x, 150);
  assert.equal(p.y, 90);
  assert.equal(p.size, 0);
  assert.equal(p.alpha, 0);
  assert.equal(sys.getStats().waitingCount, 1);
  assert.equal(sys.getStats().visibleCount, 0);
  assert.equal(sys.render(ctx), 0);
});

runTest("08_three_stage_visual_evolution_color_size_alpha", () => {
  const sys = createSmokeSystem({
    waveSpreadMs: 0, jitterMs: 0, lifeMinMs: 1000, lifeMaxMs: 1000, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 100, 100, 10);

  let [p] = sys.getActiveSnapshot();
  assert.equal(p.color, "#e2e8f0");
  assert.equal(p.size, 4);
  assert.ok(Math.abs(p.alpha - 0.95) < 1e-6);

  for (let i = 0; i < 3; i++) sys.update(100); // p = 0.30
  [p] = sys.getActiveSnapshot();
  assert.equal(p.color, "#94a3b8");
  assert.equal(p.size, 3);
  assert.ok(Math.abs(p.alpha - 0.9) < 1e-6);

  for (let i = 0; i < 2; i++) sys.update(100); // p = 0.50
  [p] = sys.getActiveSnapshot();
  assert.equal(p.color, "#94a3b8");
  assert.equal(p.size, 2);
  assert.ok(Math.abs(p.alpha - 0.7) < 1e-6);

  for (let i = 0; i < 2; i++) sys.update(100); // p = 0.70
  [p] = sys.getActiveSnapshot();
  assert.equal(p.color, "#525c70");
  assert.equal(p.size, 2);
  assert.ok(p.alpha < 0.55 && p.alpha > 0.4);

  for (let i = 0; i < 2; i++) sys.update(100); // p = 0.90
  [p] = sys.getActiveSnapshot();
  assert.equal(p.color, "#525c70");
  assert.equal(p.size, 1);
  assert.ok(p.alpha > 0 && p.alpha < 0.25);

  sys.update(100); // p = 1.00 -> expired
  assert.equal(sys.getStats().activeCount, 0);
  assert.equal(sys.getStats().totalExpired, 1);
});

runTest("09_upward_y_velocity_magnitude_and_damping", () => {
  const sys = createSmokeSystem({
    waveSpreadMs: 0, jitterMs: 0, lifeMinMs: 1000, lifeMaxMs: 1000, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 50, 200, 10);
  sys.update(100);
  const y1 = sys.getActiveSnapshot()[0].y;
  const dy1 = 200 - y1;
  assert.ok(dy1 >= 1.5 && dy1 <= 3.7, `initial upward delta ${dy1} outside expected vy range`);

  for (let i = 0; i < 7; i++) sys.update(100);
  const yBefore = sys.getActiveSnapshot()[0].y;
  sys.update(100);
  const dyLate = yBefore - sys.getActiveSnapshot()[0].y;
  assert.ok(dyLate > 0 && dyLate < dy1, `expected damped upward step: early=${dy1}, late=${dyLate}`);
});

runTest("10_center_aligned_fillRect_across_all_sizes", () => {
  const sys = createSmokeSystem({
    waveSpreadMs: 0, jitterMs: 0, lifeMinMs: 1000, lifeMaxMs: 1000, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 100, 100, 10);
  const checks = [0, 300, 500, 900];
  let elapsed = 0;
  for (const target of checks) {
    while (elapsed < target) { sys.update(100); elapsed += 100; }
    const [p] = sys.getActiveSnapshot();
    const ctx = makeMockCtx();
    assert.equal(sys.render(ctx), 1);
    assert.equal(ctx.calls.length, 1);
    const c = ctx.calls[0];
    assert.equal(c.w, p.size);
    assert.equal(c.h, p.size);
    assert.equal(c.x, Math.round(p.x - p.size / 2));
    assert.equal(c.y, Math.round(p.y - p.size / 2));
  }
});

runTest("11_render_validates_ctx_before_empty_pool_short_circuit", () => {
  const sys = createSmokeSystem();
  assert.throws(() => sys.render(null), TypeError);
  assert.throws(() => sys.render(undefined), TypeError);
  assert.throws(() => sys.render({}), TypeError);
  assert.throws(() => sys.render({ save() {}, restore() {} }), TypeError);
});

runTest("12_render_resets_shadow_and_balances_save_restore", () => {
  const sys = createSmokeSystem({ waveSpreadMs: 0, jitterMs: 0, rng: () => 0.5 });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 20, 30, 10);
  const ctx = makeMockCtx();
  assert.equal(sys.render(ctx), 1);
  assert.equal(ctx.getSaves(), 1);
  assert.equal(ctx.getRestores(), 1);
  assert.equal(ctx.calls[0].shadowBlur, 0);
  assert.equal(ctx.calls[0].shadowColor, "transparent");
  assert.equal(ctx.calls[0].shadowOffsetX, 0);
  assert.equal(ctx.calls[0].shadowOffsetY, 0);

  const throwingCtx = {
    saves: 0, restores: 0,
    save() { this.saves++; },
    restore() { this.restores++; },
    fillRect() { throw new Error("boom"); }
  };
  assert.throws(() => sys.render(throwingCtx), /boom/);
  assert.equal(throwingCtx.saves, 1);
  assert.equal(throwingCtx.restores, 1);
});

runTest("13_flood_5000_particles_capped_at_400_with_conservation", () => {
  const sys = createSmokeSystem({ rng: makePrng(7) });
  const pts = Array.from({ length: 5000 }, (_, i) => ({ localX: i % 200, localY: Math.floor(i / 200) }));
  const written = sys.spawnFromPoints(pts, 0, 0, 200);
  assert.equal(written, 5000);
  const stats = sys.getStats();
  assert.equal(stats.capacity, 400);
  assert.equal(stats.activeCount, 400);
  assert.equal(stats.peakActive, 400);
  assert.equal(stats.totalSpawned, 5000);
  assert.equal(stats.totalEvicted, 4600);
  assert.equal(stats.totalExpired, 0);
  assertConservation(sys);
});

runTest("14_eviction_prefers_oldest_visible_then_min_seq", () => {
  const sys = createSmokeSystem({
    maxParticles: 3, waveSpreadMs: 200, jitterMs: 0, lifeMinMs: 1000, lifeMaxMs: 1000, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 0, 0, 100);
  sys.update(50);
  sys.spawnFromPoints([{ localX: 0, localY: 1 }], 0, 0, 100);
  sys.spawnFromPoints([{ localX: 100, localY: 2 }], 0, 0, 100);

  sys.spawnFromPoints([{ localX: 50, localY: 3 }], 0, 0, 100);
  const ages1 = sys.getActiveSnapshot().map((p) => p.ageMs).sort((a, b) => a - b);
  assert.deepEqual(ages1, [-200, -100, 0]);
  assert.equal(sys.getStats().totalEvicted, 1);

  const sys2 = createSmokeSystem({ maxParticles: 2, waveSpreadMs: 0, jitterMs: 0, rng: () => 0.5 });
  sys2.spawnFromPoints([{ localX: 10, localY: 0 }, { localX: 20, localY: 0 }], 0, 0, 100);
  sys2.spawnFromPoints([{ localX: 30, localY: 0 }], 0, 0, 100);
  const xs = sys2.getActiveSnapshot().map((p) => p.x).sort((a, b) => a - b);
  assert.deepEqual(xs, [20, 30]);
});

runTest("15_eviction_all_waiting_uses_fifo_min_seq", () => {
  const sys = createSmokeSystem({
    maxParticles: 2, waveSpreadMs: 200, jitterMs: 0, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 100, localY: 0 }], 0, 0, 100);
  sys.spawnFromPoints([{ localX: 50, localY: 0 }], 0, 0, 100);
  sys.spawnFromPoints([{ localX: 75, localY: 0 }], 0, 0, 100);
  const ages = sys.getActiveSnapshot().map((p) => p.ageMs).sort((a, b) => a - b);
  assert.deepEqual(ages, [-150, -100]);
  assertConservation(sys);
});

runTest("16_accounting_conservation_across_spawn_evict_expire", () => {
  const sys = createSmokeSystem({ maxParticles: 20, lifeMinMs: 200, lifeMaxMs: 300, rng: makePrng(11) });
  const batch = Array.from({ length: 35 }, (_, i) => ({ localX: i, localY: 0 }));
  sys.spawnFromPoints(batch, 0, 0, 35);
  assertConservation(sys);
  for (let i = 0; i < 8; i++) {
    sys.update(80);
    assertConservation(sys);
  }
  assert.equal(sys.getStats().activeCount, 0);
  assertConservation(sys);
});

runTest("17_update_dt_non_positive_and_clamp_100ms", () => {
  const sys = createSmokeSystem({
    waveSpreadMs: 0, jitterMs: 0, lifeMinMs: 500, lifeMaxMs: 500, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 10, 10, 10);
  assert.equal(sys.update(0), 1);
  assert.equal(sys.update(-50), 1);
  assert.equal(sys.getActiveSnapshot()[0].ageMs, 0);

  sys.update(9999);
  assert.equal(sys.getActiveSnapshot()[0].ageMs, MAX_DT_MS);
});

runTest("18_clear_preserves_cumulative_stats_and_allows_reuse", () => {
  const sys = createSmokeSystem({ maxParticles: 5, waveSpreadMs: 0, jitterMs: 0, rng: () => 0.5 });
  const pts = Array.from({ length: 8 }, (_, i) => ({ localX: i, localY: 0 }));
  sys.spawnFromPoints(pts, 0, 0, 10);
  const before = sys.getStats();
  sys.clear();
  const after = sys.getStats();
  assert.equal(after.activeCount, 0);
  assert.equal(after.waitingCount, 0);
  assert.equal(after.visibleCount, 0);
  assert.equal(after.capacity, before.capacity);
  assert.equal(after.peakActive, before.peakActive);
  assert.equal(after.totalSpawned, before.totalSpawned);
  assert.equal(after.totalEvicted, before.totalEvicted);
  assert.equal(after.totalExpired, before.totalExpired);

  sys.spawnFromPoints([{ localX: 1, localY: 1 }], 0, 0, 10);
  assert.equal(sys.getStats().activeCount, 1);
  assert.equal(sys.getStats().totalSpawned, before.totalSpawned + 1);
});

runTest("19_maxParticles_clamping_and_non_finite_error", () => {
  assert.equal(createSmokeSystem({ maxParticles: 0 }).getStats().capacity, 1);
  assert.equal(createSmokeSystem({ maxParticles: -50 }).getStats().capacity, 1);
  assert.equal(createSmokeSystem({ maxParticles: 999 }).getStats().capacity, 400);
  assert.equal(createSmokeSystem({ maxParticles: 12.9 }).getStats().capacity, 12);
  assert.throws(() => createSmokeSystem({ maxParticles: Number.NaN }), RangeError);
  assert.throws(() => createSmokeSystem({ maxParticles: Infinity }), RangeError);
  assert.throws(() => createSmokeSystem({ maxParticles: "10" }), RangeError);
});

runTest("20_deterministic_prng_reproducibility", () => {
  const img = makeImage(24, 12, 255);
  const a = createSmokeSystem({ rng: makePrng(2026) });
  const b = createSmokeSystem({ rng: makePrng(2026) });
  a.spawnFromImageData(img, 10, 20);
  b.spawnFromImageData(img, 10, 20);
  for (let i = 0; i < 6; i++) { a.update(50); b.update(50); }
  assert.deepEqual(a.getStats(), b.getStats());
  assert.deepEqual(a.getActiveSnapshot(), b.getActiveSnapshot());
});

runTest("21_active_snapshot_is_readonly_and_isolated", () => {
  const sys = createSmokeSystem({ waveSpreadMs: 0, jitterMs: 0, rng: () => 0.5 });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 5, 5, 10);
  const snap = sys.getActiveSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap[0]), true);
  assert.throws(() => { snap[0].x = 999; }, TypeError);
});

runTest("22_spawnFromImageData_default_and_override_lineWidth", () => {
  const img = makeImage(10, 2, 0);
  setPixelAlpha(img, 8, 0, 255);
  const sys1 = createSmokeSystem({ waveSpreadMs: 100, jitterMs: 0, density: 1, rng: () => 0.5 });
  sys1.spawnFromImageData(img, 0, 0);
  assert.ok(Math.abs(sys1.getActiveSnapshot()[0].ageMs - -80) < 1e-6);

  const sys2 = createSmokeSystem({ waveSpreadMs: 100, jitterMs: 0, density: 1, rng: () => 0.5 });
  sys2.spawnFromImageData(img, 0, 0, { lineWidth: 20 });
  assert.ok(Math.abs(sys2.getActiveSnapshot()[0].ageMs - -40) < 1e-6);
});

runTest("23_type_error_contracts", () => {
  assert.throws(() => sampleImageDataToPixels(null), TypeError);
  assert.throws(() => sampleImageDataToPixels({ width: -1, height: 1, data: new Uint8ClampedArray(4) }), TypeError);
  assert.throws(() => sampleImageDataToPixels({ width: 2, height: 2, data: new Uint8ClampedArray(4) }), TypeError);
  assert.throws(() => sampleImageDataToPixels(makeImage(2, 2), { rng: 123 }), TypeError);
  assert.throws(() => sampleImageDataToPixels(makeImage(2, 2), "bad"), TypeError);
  assert.throws(() => createSmokeSystem("bad"), TypeError);
  assert.throws(() => createSmokeSystem({ rng: null }), TypeError);

  const sys = createSmokeSystem();
  assert.throws(() => sys.spawnFromImageData(null, 0, 0), TypeError);
  assert.throws(() => sys.spawnFromImageData(makeImage(2, 2), Number.NaN, 0), TypeError);
  assert.throws(() => sys.spawnFromImageData(makeImage(2, 2), 0, Infinity), TypeError);
  assert.throws(() => sys.spawnFromPoints("bad", 0, 0, 10), TypeError);
  assert.throws(() => sys.spawnFromPoints([{ localX: Number.NaN, localY: 0 }], 0, 0, 10), TypeError);
  assert.throws(() => sys.spawnFromPoints([], 0, 0, Number.NaN), TypeError);
  assert.throws(() => sys.update(Number.NaN), TypeError);
  assert.throws(() => sys.update(Infinity), TypeError);
  assert.throws(() => sys.update("16"), TypeError);
});

runTest("24_range_error_contracts", () => {
  const img = makeImage(4, 4, 255);
  for (const step of [1, 4, 2.5, Number.NaN, Infinity, "2"]) {
    assert.throws(() => sampleImageDataToPixels(img, { step }), RangeError);
  }
  for (const alphaThreshold of [-1, 256, Number.NaN, Infinity, null]) {
    assert.throws(() => sampleImageDataToPixels(img, { alphaThreshold }), RangeError);
  }
  for (const density of [-0.01, 1.01, Number.NaN, Infinity, null]) {
    assert.throws(() => sampleImageDataToPixels(img, { density }), RangeError);
  }
  assert.throws(() => createSmokeSystem({ lifeMinMs: 0 }), RangeError);
  assert.throws(() => createSmokeSystem({ lifeMaxMs: -1 }), RangeError);
  assert.throws(() => createSmokeSystem({ lifeMinMs: 900, lifeMaxMs: 800 }), RangeError);
  assert.throws(() => createSmokeSystem({ waveSpreadMs: -1 }), RangeError);
  assert.throws(() => createSmokeSystem({ jitterMs: -1 }), RangeError);
  assert.throws(() => createSmokeSystem({ waveSpreadMs: Number.NaN }), RangeError);
});

runTest("25_zero_node_io_dom_and_size_constraints", () => {
  const src = fs.readFileSync(SMOKE_PATH, "utf8");
  assert.equal(src.includes("node:"), false, "smoke.js must not import node:*");
  assert.equal(/\b(window|document)\b/.test(src), false, "smoke.js must not reference window/document");
  const lines = src.trimEnd().split(/\r?\n/);
  assert.ok(lines.length <= 340, `smoke.js has ${lines.length} lines (> 340)`);
});

runTest("26_empty_points_and_waiting_only_render_noop", () => {
  const sys = createSmokeSystem({ waveSpreadMs: 100, jitterMs: 0, rng: () => 0.5 });
  assert.equal(sys.spawnFromPoints([], 0, 0, 100), 0);
  assert.equal(sys.getStats().totalSpawned, 0);
  sys.spawnFromPoints([{ localX: 100, localY: 0 }], 0, 0, 100);
  const ctx = makeMockCtx();
  assert.equal(sys.render(ctx), 0);
  assert.equal(ctx.getSaves(), 0);
});

runTest("27_stage2_sinusoidal_sway_and_horizontal_motion", () => {
  const sys = createSmokeSystem({
    waveSpreadMs: 0, jitterMs: 0, lifeMinMs: 1000, lifeMaxMs: 1000, rng: () => 0.5
  });
  sys.spawnFromPoints([{ localX: 0, localY: 0 }], 100, 100, 10);
  sys.update(100);
  assert.equal(sys.getActiveSnapshot()[0].x, 100);
  const xs = [];
  for (let i = 0; i < 5; i++) {
    sys.update(80);
    xs.push(sys.getActiveSnapshot()[0].x);
  }
  const maxOffset = Math.max(...xs.map((x) => Math.abs(x - 100)));
  assert.ok(maxOffset > 0.1 && maxOffset <= 3.01, `expected stage-2 sway in (0.1, 3], got ${maxOffset}`);
});

runTest("28_spawn_atomic_validation_no_partial_mutation", () => {
  const sys = createSmokeSystem({ maxParticles: 10 });
  assert.throws(
    () => sys.spawnFromPoints([{ localX: 1, localY: 1 }, { localX: Number.NaN, localY: 2 }], 0, 0, 10),
    TypeError
  );
  assert.equal(sys.getStats().activeCount, 0);
  assert.equal(sys.getStats().totalSpawned, 0);
});

function runFullLoadBenchmark(withRender) {
  const sys = createSmokeSystem({
    maxParticles: MAX_SMOKE_PARTICLES,
    lifeMinMs: 20000,
    lifeMaxMs: 20000,
    waveSpreadMs: 0,
    jitterMs: 0,
    rng: makePrng(20261227)
  });
  const seedPoints = Array.from({ length: MAX_SMOKE_PARTICLES }, (_, i) => ({
    localX: i % 200,
    localY: Math.floor(i / 200)
  }));
  const topUp = () => {
    const missing = MAX_SMOKE_PARTICLES - sys.getStats().activeCount;
    if (missing > 0) sys.spawnFromPoints(seedPoints.slice(0, missing), 0, 0, 200);
  };
  const ctx = makeMockCtx(false);
  topUp();
  for (let i = 0; i < 50; i++) {
    topUp();
    sys.update(16.67);
    if (withRender) sys.render(ctx);
  }
  const samples = [];
  let minActiveCount = Infinity;
  let minVisibleCount = Infinity;
  for (let i = 0; i < 1000; i++) {
    topUp();
    const t0 = performance.now();
    sys.update(16.67);
    if (withRender) sys.render(ctx);
    samples.push(performance.now() - t0);
    const st = sys.getStats();
    if (st.activeCount < minActiveCount) minActiveCount = st.activeCount;
    if (st.visibleCount < minVisibleCount) minVisibleCount = st.visibleCount;
  }
  samples.sort((a, b) => a - b);
  return {
    warmupFrames: 50,
    sampledFrames: 1000,
    dtMs: 16.67,
    minActiveCount,
    minVisibleCount,
    p50Ms: percentile(samples, 50),
    p95Ms: percentile(samples, 95),
    maxMs: Number(samples[samples.length - 1].toFixed(4)),
    slaBudgetP95Ms: 4.0
  };
}

const benchUpdate = runFullLoadBenchmark(false);
const benchUpdateRender = runFullLoadBenchmark(true);

runTest("29_benchmark_sla_and_400_full_load_invariant", () => {
  assert.equal(benchUpdate.minActiveCount, 400);
  assert.equal(benchUpdate.minVisibleCount, 400);
  assert.equal(benchUpdateRender.minActiveCount, 400);
  assert.equal(benchUpdateRender.minVisibleCount, 400);
  assert.ok(benchUpdate.p95Ms < 4.0, `update P95 ${benchUpdate.p95Ms}ms >= 4.0ms`);
  assert.ok(benchUpdateRender.p95Ms < 4.0, `update+render P95 ${benchUpdateRender.p95Ms}ms >= 4.0ms`);
});

const failures = results.filter((r) => !r.passed).map((r) => ({ name: r.name, error: r.error }));
const passed = results.length - failures.length;
const failed = failures.length;
const exitCode = failed === 0 ? 0 : 1;
const durationMs = Number((performance.now() - tSuiteStart).toFixed(2));

const report = {
  taskId: "TASK-002",
  timestamp: new Date().toISOString(),
  nodeVersion: process.version,
  durationMs,
  tests: {
    total: results.length,
    passed,
    failed,
    failures
  },
  benchmarks: {
    updateOnly: benchUpdate,
    updateAndRender: benchUpdateRender
  },
  exitCode
};

console.log("=== TASK-002 Smoke Engine Unit & Full-Load Benchmark ===");
console.log(`Node: ${report.nodeVersion} | Tests: ${passed}/${results.length} passed | Failed: ${failed}`);
for (const f of failures) {
  console.error(`  [FAIL] ${f.name}: ${f.error}`);
}
console.log(
  `Bench update()         : P50=${benchUpdate.p50Ms}ms P95=${benchUpdate.p95Ms}ms Max=${benchUpdate.maxMs}ms ` +
  `(minActive=${benchUpdate.minActiveCount}, minVisible=${benchUpdate.minVisibleCount})`
);
console.log(
  `Bench update()+render(): P50=${benchUpdateRender.p50Ms}ms P95=${benchUpdateRender.p95Ms}ms Max=${benchUpdateRender.maxMs}ms ` +
  `(minActive=${benchUpdateRender.minActiveCount}, minVisible=${benchUpdateRender.minVisibleCount})`
);

if (WRITE_REPORT) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log("Report written: docs/evidence/TASK-002/report.json");
}

process.exit(exitCode);
