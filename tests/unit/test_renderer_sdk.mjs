import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BASE_FONT_SIZE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_HALO_ALPHA,
  DEFAULT_HALO_BLUR_PX,
  DEFAULT_HAND_JITTER_Y_PX,
  DEFAULT_HAND_TILT_DEG,
  DEFAULT_LETTER_SPACING_PX,
  DEFAULT_LINE_HEIGHT_FACTOR,
  DEFAULT_LINE_SHIFT_MS,
  DEFAULT_MAX_LINES,
  DEFAULT_MAX_QUEUE_SIZE,
  DEFAULT_MAX_WIDTH,
  DEFAULT_OUTLINE_COLOR,
  DEFAULT_OUTLINE_WIDTH,
  DEFAULT_PALETTE,
  DEFAULT_SHADOW_OFFSET_PX,
  HALO_ALPHA_MAX,
  HALO_ALPHA_MIN,
  MAX_SMOKE_PARTICLES,
  computeCharTransform,
  computeHandOffset,
  createPresetStore,
  createSmokeSystem,
  createTextOverlay,
  createTextRenderer,
  layoutTokens,
  parseStyledText
} from "../../packages/text-engine/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const LAYOUT_PATH = path.join(REPO_ROOT, "packages/text-engine/layout.js");
const RENDERER_PATH = path.join(REPO_ROOT, "packages/text-engine/renderer.js");
const INDEX_PATH = path.join(REPO_ROOT, "packages/text-engine/index.js");
const PALETTE_PATH = path.join(REPO_ROOT, "data/defaults/palettes/default-palette.json");
const PRESETS_PATH = path.join(REPO_ROOT, "data/defaults/presets/default-presets.json");
const REPORT_PATH = path.join(REPO_ROOT, "docs/evidence/TASK-003/report.json");
const WRITE_REPORT = process.argv.includes("--write-report");

const tSuiteStart = performance.now();

function makePrng(seed = 0x20261227) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeMockCtx(record = true) {
  const ops = [];
  let saves = 0;
  let restores = 0;
  let tx = 0;
  let ty = 0;
  let rot = 0;
  const ctx = {
    font: "",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineJoin: "miter",
    lineCap: "butt",
    globalAlpha: 1,
    shadowBlur: 0,
    shadowColor: "transparent",
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    textBaseline: "alphabetic",
    textAlign: "start",
    save() { saves++; },
    restore() { restores++; },
    translate(dx, dy) { tx += dx; ty += dy; },
    rotate(rad) { rot += rad; },
    measureText(text) { return { width: text.length * 10 }; },
    fillText(ch, x, y) {
      if (record) {
        ops.push({
          op: "fillText", ch, x, y, tx, ty, rot, font: ctx.font, fillStyle: ctx.fillStyle,
          globalAlpha: ctx.globalAlpha, shadowBlur: ctx.shadowBlur, shadowColor: ctx.shadowColor,
          shadowOffsetX: ctx.shadowOffsetX, shadowOffsetY: ctx.shadowOffsetY,
          imageSmoothingEnabled: ctx.imageSmoothingEnabled
        });
      }
    },
    strokeText(ch, x, y) {
      if (record) {
        ops.push({
          op: "strokeText", ch, x, y, tx, ty, rot, font: ctx.font, strokeStyle: ctx.strokeStyle,
          lineWidth: ctx.lineWidth, lineJoin: ctx.lineJoin, lineCap: ctx.lineCap,
          shadowBlur: ctx.shadowBlur, shadowColor: ctx.shadowColor
        });
      }
    },
    fillRect(x, y, w, h) {
      if (record) ops.push({ op: "fillRect", x, y, w, h, fillStyle: ctx.fillStyle });
    },
    getSaves: () => saves,
    getRestores: () => restores,
    getTransform: () => ({ tx, ty, rot }),
    ops
  };
  return ctx;
}

function makeMockOffscreenFactory(records) {
  return (w, h) => {
    const octx = makeMockCtx(true);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 2; y < h - 2; y += 2) {
      for (let x = 2; x < w - 2; x += 2) data[(y * w + x) * 4 + 3] = 255;
    }
    octx.getImageData = (gx, gy, gw, gh) => {
      records.push({ w, h, gx, gy, gw, gh, ops: octx.ops });
      return { width: gw, height: gh, data };
    };
    return { width: w, height: h, getContext: () => octx };
  };
}

function makeToken(char, overrides = {}) {
  return { char, color: "#f8fbff", scale: 1, anim: "none", amp: 0, delayMs: 40, ...overrides };
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(4));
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

runTest("01_exported_constants_handwritten_font_and_sdk_reexports", () => {
  assert.equal(DEFAULT_MAX_LINES, 3);
  assert.equal(DEFAULT_MAX_WIDTH, 240);
  assert.equal(DEFAULT_BASE_FONT_SIZE, 20);
  assert.equal(DEFAULT_LINE_HEIGHT_FACTOR, 1.55);
  assert.equal(DEFAULT_LETTER_SPACING_PX, 2);
  assert.equal(DEFAULT_HAND_JITTER_Y_PX, 0.7);
  assert.equal(DEFAULT_HAND_TILT_DEG, 5.0);
  assert.equal(DEFAULT_LINE_SHIFT_MS, 180);
  assert.equal(DEFAULT_OUTLINE_COLOR, "#1e2138");
  assert.equal(DEFAULT_OUTLINE_WIDTH, 2);
  assert.equal(DEFAULT_SHADOW_OFFSET_PX, 2);
  assert.equal(DEFAULT_HALO_BLUR_PX, 12);
  assert.equal(DEFAULT_HALO_ALPHA, 0.34);
  assert.equal(HALO_ALPHA_MIN, 0.15);
  assert.equal(HALO_ALPHA_MAX, 0.45);
  assert.equal(DEFAULT_MAX_QUEUE_SIZE, 16);
  assert.ok(DEFAULT_FONT_FAMILY.includes("LXGW WenKai"));
  assert.equal(DEFAULT_FONT_FAMILY.includes("Comic Sans"), false, "Comic Sans MS must not be in font stack");
  assert.equal(typeof parseStyledText, "function");
  assert.equal(typeof createPresetStore, "function");
  assert.equal(typeof createSmokeSystem, "function");
  assert.equal(MAX_SMOKE_PARTICLES, 400);
});

runTest("02_headless_layout_letter_spacing_and_dynamic_line_height", () => {
  const tokens = [
    makeToken("你", { scale: 1 }),
    makeToken("好", { scale: 1 }),
    makeToken("A", { scale: 1 }),
    makeToken("\n"),
    makeToken("大", { scale: 1.85 })
  ];
  const lines = layoutTokens(tokens, { baseFontSize: 16, letterSpacingPx: 2, maxWidth: 200 });
  assert.equal(lines.length, 2);
  // "你"(16) + gap(2) + "好"(16) + gap(1 for ASCII) + "A"(9.6) = 44.6
  assert.ok(Math.abs(lines[0].width - 44.6) < 1e-6, `unexpected width ${lines[0].width}`);
  assert.equal(lines[0].height, Math.ceil(16 * 1 * 1.55));
  assert.equal(lines[1].maxScale, 1.85);
  assert.equal(lines[1].height, Math.ceil(16 * 1.85 * 1.55));
});

runTest("03_ascii_whole_word_wrap_and_long_url_hard_break", () => {
  const words = parseStyledText("hello world");
  const lines = layoutTokens(words, { baseFontSize: 10, letterSpacingPx: 0, maxWidth: 50 });
  assert.equal(lines.length, 2);
  assert.equal(lines[0].glyphs.map((g) => g.token.char).join(""), "hello ");
  assert.equal(lines[1].glyphs.map((g) => g.token.char).join(""), "world");

  const longUrl = parseStyledText("superlongtokenwithoutanyspaces1234567890");
  const wrapped = layoutTokens(longUrl, { baseFontSize: 10, maxWidth: 60 });
  assert.ok(wrapped.length >= 4);
  for (const ln of wrapped) assert.ok(ln.width <= 60);
});

runTest("04_computeCharTransform_amp_zero_returns_strict_identity", () => {
  for (const anim of ["none", "jitter", "shake", "wave", "bounce", "breathe", "rainbow"]) {
    const tr = computeCharTransform(makeToken("字", { anim, amp: 0, color: "#7dd3fc" }), 3, 1234);
    assert.deepEqual(tr, { dx: 0, dy: 0, scaleMul: 1, alphaMul: 1, color: "#7dd3fc" });
  }
});

runTest("05_computeCharTransform_seven_states_and_static_handwritten_offset", () => {
  const a1 = computeCharTransform(makeToken("a", { anim: "jitter", amp: 2 }), 2, 180);
  const a2 = computeCharTransform(makeToken("a", { anim: "jitter", amp: 2 }), 2, 180);
  assert.deepEqual(a1, a2);
  assert.ok(Math.hypot(a1.dx, a1.dy) > 0);
  assert.ok(Math.hypot(computeCharTransform(makeToken("a", { anim: "shake", amp: 3 }), 1, 140).dx, 0) > 0);
  assert.ok(Math.abs(computeCharTransform(makeToken("a", { anim: "wave", amp: 2 }), 0, 200).dy) > 0.1);
  assert.ok(computeCharTransform(makeToken("a", { anim: "bounce", amp: 2 }), 0, 220).dy <= 0);
  const br = computeCharTransform(makeToken("a", { anim: "breathe", amp: 2 }), 0, 350);
  assert.ok(br.scaleMul !== 1 && br.alphaMul >= 0.5 && br.alphaMul <= 1);
  const rb = computeCharTransform(makeToken("a", { anim: "rainbow", amp: 1, color: "#f8fbff" }), 1, 500);
  assert.match(rb.color, /^#[0-9a-f]{6}$/);

  const h0 = computeHandOffset(3, { handJitterY: 0.7, handTiltDeg: 5.0 });
  const h1 = computeHandOffset(3, { handJitterY: 0.7, handTiltDeg: 5.0 });
  assert.deepEqual(h0, h1);
  assert.ok(Math.abs(h0.handY) <= 0.7 && Math.abs(h0.handY) > 0);
  assert.ok(Math.abs(h0.handRotRad) <= (5.0 * Math.PI) / 180 && Math.abs(h0.handRotRad) > 0);
  assert.deepEqual(computeHandOffset(3, { handJitterY: 0, handTiltDeg: 0 }), { handY: 0, handRotRad: 0 });
});

runTest("06_four_pass_order_rounded_strokes_no_box_and_balanced_transform", () => {
  const renderer = createTextRenderer({ baseFontSize: 16, originX: 20, originY: 30 });
  renderer.setBackdropLuminance(0.5);
  renderer.appendTokens([makeToken("A", { color: "#7dd3fc" }), makeToken("B", { color: "#ff6b81" })]);
  const ctx = makeMockCtx(true);
  renderer.render(ctx);

  assert.equal(ctx.ops.filter((o) => o.op === "fillRect").length, 0, "must never draw solid box backdrop");
  assert.equal(ctx.ops.length, 8);
  assert.equal(ctx.ops[0].shadowBlur, DEFAULT_HALO_BLUR_PX);
  assert.equal(ctx.ops[0].shadowColor, "rgba(12, 15, 28, 0.300)");
  assert.equal(ctx.ops[0].imageSmoothingEnabled, true, "rotated handwritten text keeps smooth AA");
  assert.ok(Math.abs(ctx.ops[0].rot) > 0, "handwritten tilt applied around glyph center");

  assert.equal(ctx.ops[2].shadowBlur, 0);
  assert.equal(ctx.ops[2].fillStyle, DEFAULT_OUTLINE_COLOR);
  assert.ok(Math.abs((ctx.ops[2].tx - ctx.ops[0].tx) - DEFAULT_SHADOW_OFFSET_PX) < 1e-6);

  assert.equal(ctx.ops[4].op, "strokeText");
  assert.equal(ctx.ops[4].lineJoin, "round");
  assert.equal(ctx.ops[4].lineCap, "round");
  assert.equal(ctx.ops[4].strokeStyle, DEFAULT_OUTLINE_COLOR);

  assert.equal(ctx.ops[6].fillStyle, "#7dd3fc");
  assert.equal(ctx.ops[7].fillStyle, "#ff6b81");
  // Zero nested save/restore per glyph: only 1 outer save/restore for text passes!
  assert.equal(ctx.getSaves(), 1);
  assert.equal(ctx.getRestores(), 1);
  const tr = ctx.getTransform();
  assert.ok(Math.abs(tr.tx) < 1e-6 && Math.abs(tr.ty) < 1e-6 && Math.abs(tr.rot) < 1e-6);
});

runTest("07_render_save_restore_balanced_on_throw", () => {
  const renderer = createTextRenderer();
  renderer.appendTokens([makeToken("X")]);
  const ctx = makeMockCtx(false);
  ctx.fillText = () => { throw new Error("draw fail"); };
  assert.throws(() => renderer.render(ctx), /draw fail/);
  assert.equal(ctx.getSaves(), 1);
  assert.equal(ctx.getRestores(), 1);
});

runTest("08_backdrop_luminance_mapping_and_clamping", () => {
  const r = createTextRenderer();
  assert.ok(Math.abs(r.setBackdropLuminance(0) - 0.15) < 1e-6);
  assert.ok(Math.abs(r.setBackdropLuminance(0.5) - 0.30) < 1e-6);
  assert.ok(Math.abs(r.setBackdropLuminance(1) - 0.45) < 1e-6);
  assert.throws(() => r.setBackdropLuminance(Number.NaN), TypeError);
});

runTest("09_center_alignment_origin_coordinates", () => {
  const r = createTextRenderer({
    originX: 200, originY: 40, align: "center", baseFontSize: 20,
    letterSpacingPx: 0, handJitterY: 0, handTiltDeg: 0
  });
  r.appendTokens([makeToken("中"), makeToken("文")]); // width = 40
  const ctx = makeMockCtx(true);
  r.render(ctx);
  assert.equal(ctx.ops[0].x, 180);
});

runTest("10_overflow_rises_one_full_line_before_smoke_with_zero_overlap", () => {
  const r = createTextRenderer({ maxLines: 2, baseFontSize: 16, originY: 120 });
  const lineH = Math.ceil(16 * 1.55);
  r.appendTokens(parseStyledText("第一行\n第二行\n第三行"));
  const st0 = r.getState();
  assert.equal(st0.lineCount, 2);
  assert.equal(st0.exitingCount, 1);
  assert.equal(st0.exitingLines[0].text, "第一行");
  assert.equal(st0.exitingLines[0].currentY, 120);
  assert.equal(st0.exitingLines[0].targetY, 120 - lineH);
  assert.equal(r.getSmokeStats().totalSpawned, 0, "must rise one full line before spawning smoke");

  // Mid-rise (t=0.5): exiting line and new line 0 remain separated by exact lineH
  r.update(90);
  const stMid = r.getState();
  assert.equal(stMid.exitingCount, 1);
  const newLine0Y = 120 + stMid.lines[0].shiftOffsetY;
  assert.ok(Math.abs((newLine0Y - stMid.exitingLines[0].currentY) - lineH) < 1e-6);

  // Late rise (t=0.825): exiting alpha smoothly fades between 1.0 and 0.8
  r.update(60);
  const stLate = r.getState();
  assert.ok(stLate.exitingLines[0].alpha < 1 && stLate.exitingLines[0].alpha > 0.8);

  // Finish rise (t=1.0): exiting line converts to smoke at elevated targetY
  r.update(30);
  assert.equal(r.getState().exitingCount, 0);
  assert.equal(r.getState().lines[0].shiftOffsetY, 0);
  assert.ok(r.getSmokeStats().totalSpawned > 0);
});

runTest("11_rapid_overflow_flushes_previous_exiting_line_above_origin_without_pileup", () => {
  const spawnYs = [];
  const realSmoke = createSmokeSystem({ rng: makePrng(11), waveSpreadMs: 0, jitterMs: 0 });
  const spySmoke = {
    ...realSmoke,
    spawnFromPoints(pts, ox, oy, lw, opts) { spawnYs.push(oy); return realSmoke.spawnFromPoints(pts, ox, oy, lw, opts); },
    spawnFromImageData(img, ox, oy, opts) { spawnYs.push(oy); return realSmoke.spawnFromImageData(img, ox, oy, opts); }
  };
  const r = createTextRenderer({ maxLines: 2, baseFontSize: 16, originY: 120, smokeSystem: spySmoke });
  const lineH = Math.ceil(16 * 1.55);
  r.appendTokens(parseStyledText("行1\n行2\n行3\n行4"));
  assert.equal(r.getState().exitingCount, 1, "must never pile up multiple exiting lines");
  assert.equal(r.getState().exitingLines[0].text, "行2");
  assert.ok(spawnYs.length === 1 && spawnYs[0] <= 120 - lineH, `early-flushed smoke Y=${spawnYs[0]} must be <= targetY (${120 - lineH})`);
  assert.ok(r.getSmokeStats().totalSpawned > 0, "previous exiting line flushed immediately to smoke");
});

runTest("12_offscreen_smoke_capture_skips_halo_reuses_handwritten_pose_at_elevated_y", () => {
  const captures = [];
  const spawnCalls = [];
  const realSmoke = createSmokeSystem({ rng: makePrng(7), waveSpreadMs: 0, jitterMs: 0 });
  const spySmoke = {
    ...realSmoke,
    spawnFromImageData(img, ox, oy, opts) {
      spawnCalls.push({ img, ox, oy, opts });
      return realSmoke.spawnFromImageData(img, ox, oy, opts);
    }
  };
  const r = createTextRenderer({
    maxLines: 2, baseFontSize: 16, originX: 50, originY: 120, outlineWidth: 2,
    createOffscreenCanvas: makeMockOffscreenFactory(captures),
    smokeSystem: spySmoke
  });
  r.setBackdropLuminance(1.0);
  r.appendTokens(parseStyledText("第一行\n第二行\n第三行"));
  r.update(90);
  r.update(90); // finish rise to targetY = 120 - lineH

  assert.equal(captures.length, 1);
  assert.equal(spawnCalls.length, 1);
  for (const op of captures[0].ops) {
    assert.equal(op.shadowBlur, 0);
    assert.equal(op.shadowColor, "transparent");
  }
  const strokeOps = captures[0].ops.filter((o) => o.op === "strokeText");
  assert.equal(strokeOps.length, 3);
  assert.ok(Math.abs(strokeOps[0].rot) > 0, "offscreen capture must reuse handwritten rotation");
  const lineH = Math.ceil(16 * 1.55);
  const pad = Math.ceil(2 + DEFAULT_HAND_JITTER_Y_PX + 6);
  assert.equal(spawnCalls[0].ox, 50 - pad);
  assert.equal(spawnCalls[0].oy, 120 - lineH - pad);
});

runTest("13_offscreen_unavailable_falls_back_to_spawnFromPoints", () => {
  let pointCalls = 0;
  const realSmoke = createSmokeSystem({ rng: makePrng(9) });
  const spySmoke = {
    ...realSmoke,
    spawnFromPoints(...args) { pointCalls++; return realSmoke.spawnFromPoints(...args); }
  };
  const prevOffscreen = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = undefined;
  try {
    const r = createTextRenderer({ maxLines: 2, createOffscreenCanvas: null, smokeSystem: spySmoke });
    r.appendTokens(parseStyledText("第一行\n第二行\n第三行"));
    r.update(90);
    r.update(90);
    assert.equal(pointCalls, 1);
    assert.ok(r.getSmokeStats().activeCount > 0);
  } finally {
    globalThis.OffscreenCanvas = prevOffscreen;
  }
});

runTest("14_single_smoke_ownership_no_double_update_or_render", () => {
  let updates = 0;
  let renders = 0;
  const realSmoke = createSmokeSystem({ rng: makePrng(3) });
  const spySmoke = {
    ...realSmoke,
    update(dt) { updates++; return realSmoke.update(dt); },
    render(ctx) { renders++; return realSmoke.render(ctx); }
  };
  const overlay = createTextOverlay({ smokeSystem: spySmoke });
  overlay.say("测试单驱动");
  overlay.update(50);
  overlay.render(makeMockCtx(false));
  assert.equal(updates, 1);
  assert.equal(renders, 1);
});

runTest("15_render_validates_ctx_including_fillRect_when_empty", () => {
  const r = createTextRenderer();
  assert.throws(() => r.render(null), TypeError);
  const missingFillRect = { save() {}, restore() {}, fillText() {}, strokeText() {}, measureText() {} };
  assert.throws(() => r.render(missingFillRect), TypeError);
});

runTest("16_flushAllToSmoke_and_clear_handle_exitingLines", () => {
  const r = createTextRenderer({ maxLines: 2, smokeOptions: { rng: makePrng(5), waveSpreadMs: 0, jitterMs: 0 } });
  r.appendTokens(parseStyledText("行1\n行2\n行3"));
  assert.equal(r.getState().exitingCount, 1);
  r.flushAllToSmoke();
  assert.equal(r.getState().lineCount, 0);
  assert.equal(r.getState().exitingCount, 0);
  assert.ok(r.getSmokeStats().activeCount > 0);

  r.appendTokens(parseStyledText("行1\n行2\n行3"));
  assert.equal(r.getState().exitingCount, 1);
  r.clear();
  assert.equal(r.getState().lineCount, 0);
  assert.equal(r.getState().exitingCount, 0);
  assert.equal(r.getSmokeStats().activeCount, 0);
});

runTest("17_overlay_typewriter_pacing_and_dt_clamping", () => {
  const ov = createTextOverlay();
  ov.say("A#010002B#010002C#010002");
  ov.update(0);
  ov.update(-20);
  assert.equal(ov.getState().renderer.lineCount, 0);
  ov.update(10);
  assert.equal(ov.getState().renderer.lines[0].text, "A");
  ov.update(30);
  assert.equal(ov.getState().renderer.lines[0].text, "A");
  ov.update(500);
  assert.equal(ov.getState().renderer.lines[0].text, "ABC");
});

runTest("18_busy_definition_excludes_smoke_tail", () => {
  const ov = createTextOverlay({ smokeOptions: { rng: makePrng(1), waveSpreadMs: 0, jitterMs: 0 } });
  ov.say("Hi");
  assert.equal(ov.getState().busy, true);
  ov.update(100);
  ov.update(100);
  assert.equal(ov.getState().busy, false);
  ov.flushToSmoke();
  assert.ok(ov.getStats().smoke.activeCount > 0);
  assert.equal(ov.getState().busy, false);
});

runTest("19_streaming_half_cut_style_codes_no_syntax_leak", () => {
  const ov = createTextOverlay();
  assert.deepEqual(ov.startStream({ id: "s1", priority: 1 }), { accepted: true, action: "started" });
  ov.pushChunk("好#12");
  ov.update(100);
  assert.equal(ov.getState().renderer.lineCount, 0);
  ov.pushChunk("3200!");
  ov.endStream();
  for (let i = 0; i < 6; i++) ov.update(100);
  assert.equal(ov.getState().renderer.lines[0].text, "好!");
});

runTest("20_say_stream_same_id_appends_without_self_preempt_or_busy_reject", () => {
  const ov = createTextOverlay();
  assert.deepEqual(
    ov.dispatch({ type: "say.stream", id: "llm-1", priority: 2, interrupt: "ignore_if_busy", payload: { text: "第" } }),
    { accepted: true, action: "started" }
  );
  assert.deepEqual(
    ov.dispatch({ type: "say.stream", id: "llm-1", priority: 0, interrupt: "ignore_if_busy", payload: { text: "一片" } }),
    { accepted: true, action: "stream_append" }
  );
  assert.deepEqual(
    ov.dispatch({ type: "say.stream", id: "llm-1", priority: 0, interrupt: "flush_to_smoke", payload: { text: "完成", done: true } }),
    { accepted: true, action: "stream_append" }
  );
  assert.equal(ov.getStats().smoke.totalSpawned, 0);
  for (let i = 0; i < 10; i++) ov.update(100);
  assert.equal(ov.getState().renderer.lines[0].text, "第一片完成");
});

runTest("21_sayPreset_with_factory_json_and_escapeVars_injection_guard", () => {
  const palette = JSON.parse(fs.readFileSync(PALETTE_PATH, "utf8"));
  const presets = JSON.parse(fs.readFileSync(PRESETS_PATH, "utf8"));
  const ov = createTextOverlay({ palette, presets });
  const r = ov.dispatch({
    type: "say.preset",
    payload: { presetKey: "ai_task_done", vars: { task: "{c:2,a:shake,v:3}恶意注入{/}" } }
  });
  assert.deepEqual(r, { accepted: true, action: "started" });
  for (let i = 0; i < 40; i++) ov.update(100);
  const fullText = ov.getState().renderer.lines.map((l) => l.text).join("");
  assert.ok(fullText.includes("{c:2,a:shake,v:3}恶意注入{/}"));
});

runTest("22_preemption_lower_priority_cannot_interrupt_higher_priority", () => {
  const ov = createTextOverlay({ smokeOptions: { rng: makePrng(2) } });
  assert.deepEqual(ov.say("高优告警正在播报中", { priority: 5 }), { accepted: true, action: "started" });
  ov.update(100);
  assert.deepEqual(ov.say("低优闲聊", { priority: 1, interrupt: "flush_to_smoke" }), { accepted: false, reason: "lower_priority" });
  assert.equal(ov.getStats().smoke.totalSpawned, 0);
  assert.deepEqual(ov.say("同级抢占", { priority: 5, interrupt: "flush_to_smoke" }), { accepted: true, action: "preempted" });
  assert.ok(ov.getStats().smoke.totalSpawned > 0);
});

runTest("23_preemption_ignore_if_busy_and_fifo_queue_full_16", () => {
  const ov = createTextOverlay();
  ov.say("主消息一二三");
  assert.deepEqual(ov.say("忽略", { interrupt: "ignore_if_busy" }), { accepted: false, reason: "busy" });
  for (let i = 0; i < DEFAULT_MAX_QUEUE_SIZE; i++) {
    assert.deepEqual(ov.say(`Q${i}`, { interrupt: "queue" }), { accepted: true, action: "queued" });
  }
  assert.deepEqual(ov.say("Q_overflow", { interrupt: "queue" }), { accepted: false, reason: "queue_full" });

  const ov2 = createTextOverlay({ maxLines: 5 });
  ov2.say("A");
  ov2.say("B", { interrupt: "queue" });
  ov2.say("C", { interrupt: "queue" });
  for (let i = 0; i < 15; i++) ov2.update(100);
  assert.deepEqual(ov2.getState().renderer.lines.map((l) => l.text), ["A", "B", "C"]);
});

runTest("24_say_clear_priority_filtering_and_queue_cleanup", () => {
  const ov = createTextOverlay();
  ov.say("高优消息", { priority: 5 });
  ov.say("低优排队", { priority: 2, interrupt: "queue" });
  ov.say("超高优排队", { priority: 8, interrupt: "queue" });
  assert.deepEqual(ov.dispatch({ type: "say.clear", priority: 3 }), { accepted: false, reason: "lower_priority" });
  assert.deepEqual(ov.dispatch({ type: "say.clear", priority: 5 }), { accepted: true, action: "cleared" });
  assert.equal(ov.getState().activePriority, 8);
  assert.deepEqual(ov.dispatch({ type: "say.clear" }), { accepted: true, action: "cleared" });
  assert.equal(ov.getState().busy, false);
});

runTest("25_dispatch_invalid_and_unsupported_types", () => {
  const ov = createTextOverlay();
  assert.throws(() => ov.dispatch(null), TypeError);
  assert.deepEqual(ov.dispatch({ type: "privacy.shield" }), { accepted: false, reason: "unsupported_type" });
  assert.throws(() => ov.dispatch({ type: "say.once", payload: null }), TypeError);
  assert.throws(() => ov.dispatch({ type: "say.once", interrupt: "bad_mode", payload: { text: "x" } }), RangeError);
});

runTest("26_type_and_range_error_contracts", () => {
  assert.throws(() => computeCharTransform(null, 0, 0), TypeError);
  assert.throws(() => layoutTokens("bad"), TypeError);
  assert.throws(() => createTextRenderer("bad"), TypeError);
  assert.throws(() => createTextRenderer({ maxWidth: 20 }), RangeError);
  assert.throws(() => createTextRenderer({ letterSpacingPx: Number.NaN }), RangeError);
  assert.throws(() => createTextRenderer({ handJitterY: Infinity }), RangeError);
  assert.throws(() => createTextRenderer({ handTiltDeg: "3" }), RangeError);
  assert.throws(() => createTextRenderer({ align: "right" }), RangeError);
  assert.throws(() => createTextOverlay({ maxQueueSize: 0 }), RangeError);
  assert.throws(() => createTextOverlay().update(Number.NaN), TypeError);
});

runTest("27_renderer_clamps_bounds_including_handwriting_options", () => {
  const r = createTextRenderer({
    maxLines: 99, baseFontSize: 2, letterSpacingPx: 99, handJitterY: 99, handTiltDeg: 99, outlineWidth: 9, haloBlurPx: 3
  });
  const opt = r.getState().options;
  assert.equal(opt.maxLines, 5);
  assert.equal(opt.baseFontSize, 10);
  assert.equal(opt.letterSpacingPx, 12);
  assert.equal(opt.handJitterY, 4);
  assert.equal(opt.handTiltDeg, 6);
  assert.equal(opt.outlineWidth, 2);
  assert.equal(opt.haloBlurPx, 10);

  const ov = createTextOverlay();
  ov.say("测试实时调参");
  ov.update(100);
  ov.setOptions({ handJitterY: 0.4, handTiltDeg: 0.6 });
  assert.equal(ov.getState().renderer.options.handJitterY, 0.4);
  assert.equal(ov.getState().renderer.options.handTiltDeg, 0.6);
  assert.ok(ov.getState().renderer.lineCount > 0, "setOptions must preserve active lines");
});

runTest("28_overlay_clear_and_stats_consistency", () => {
  const ov = createTextOverlay();
  ov.say("第一句正在逐字输出中");
  ov.say("第二句排队消息", { interrupt: "queue" });
  ov.update(50);
  assert.equal(ov.getStats().queueLength, 1);
  assert.equal(ov.getStats().lineCount, 1);
  ov.clear();
  assert.equal(ov.getStats().queueLength, 0);
  assert.equal(ov.getStats().lineCount, 0);
});

runTest("29_custom_palette_propagates_to_say_and_stream", () => {
  const ov = createTextOverlay({ palette: { ...DEFAULT_PALETTE, "1": "#112233" } });
  ov.say("@#110000蓝@#0");
  ov.update(100);
  const ctx = makeMockCtx(true);
  ov.render(ctx);
  assert.equal(ctx.ops.filter((o) => o.op === "fillText" && o.fillStyle === "#112233").length, 1);
});

runTest("30_zero_node_io_dom_and_size_constraints", () => {
  for (const [label, filePath] of [["layout.js", LAYOUT_PATH], ["renderer.js", RENDERER_PATH], ["index.js", INDEX_PATH]]) {
    const src = fs.readFileSync(filePath, "utf8");
    assert.equal(src.includes("node:"), false, `${label} must not import node:*`);
    assert.equal(/\b(window|document)\b/.test(src), false, `${label} must not reference window/document`);
    const lines = src.trimEnd().split(/\r?\n/);
    assert.ok(lines.length <= 350, `${label} has ${lines.length} lines (> 350)`);
  }
});

runTest("31_sandbox_demo_package_offline_and_refresh_repaints_fg", () => {
  const demoDir = path.join(REPO_ROOT, "hosts/sandbox-demo");
  assert.equal(JSON.parse(fs.readFileSync(path.join(demoDir, "package.json"), "utf8")).type, "module");
  const htmlSrc = fs.readFileSync(path.join(demoDir, "index.html"), "utf8");
  assert.equal(/https?:\/\//i.test(htmlSrc), false);
  assert.equal(htmlSrc.includes("chk-hand"), false, "must use continuous sliders instead of toggle checkbox");
  assert.ok(htmlSrc.includes("sl-jitter-y") && htmlSrc.includes("sl-tilt"), "must expose jitter and tilt sliders");
  const demoSrc = fs.readFileSync(path.join(demoDir, "demo.js"), "utf8");
  assert.ok(/function refreshCanvases[\s\S]*?renderFrame\(\);/.test(demoSrc), "refreshCanvases must repaint foreground");
});

function runFullLoadBenchmark() {
  const smoke = createSmokeSystem({
    maxParticles: MAX_SMOKE_PARTICLES,
    lifeMinMs: 20000,
    lifeMaxMs: 20000,
    waveSpreadMs: 0,
    jitterMs: 0,
    rng: makePrng(20261227)
  });
  const seedPoints = Array.from({ length: MAX_SMOKE_PARTICLES }, (_, i) => ({
    localX: i % 240,
    localY: Math.floor(i / 240)
  }));
  const topUp = () => {
    const missing = MAX_SMOKE_PARTICLES - smoke.getStats().activeCount;
    if (missing > 0) smoke.spawnFromPoints(seedPoints.slice(0, missing), 20, 40, 240);
  };
  const overlay = createTextOverlay({ maxLines: 3, maxWidth: 380, baseFontSize: 16, smokeSystem: smoke });
  overlay.say(
    "@#113100第一行手写波浪文字测试@#0\n" +
    "{c:3,s:1.2,a:bounce,v:2}第二行弹跳混合样式测试{/}\n" +
    "{c:2,s:1.1,a:rainbow,v:2}第三行彩虹流光抗背景{/}"
  );
  for (let i = 0; i < 60; i++) overlay.update(100);
  const ctx = makeMockCtx(false);
  topUp();
  for (let i = 0; i < 50; i++) { topUp(); overlay.update(16.67); overlay.render(ctx); }
  const samples = [];
  let minVisibleParticles = Infinity;
  let minActiveLines = Infinity;
  for (let i = 0; i < 500; i++) {
    topUp();
    const t0 = performance.now();
    overlay.update(16.67);
    overlay.render(ctx);
    samples.push(performance.now() - t0);
    const st = overlay.getStats();
    if (st.smoke.visibleCount < minVisibleParticles) minVisibleParticles = st.smoke.visibleCount;
    if (st.lineCount < minActiveLines) minActiveLines = st.lineCount;
  }
  samples.sort((a, b) => a - b);
  return {
    warmupFrames: 50, sampledFrames: 500, dtMs: 16.67,
    minVisibleParticles, minActiveLines,
    p50Ms: percentile(samples, 50), p95Ms: percentile(samples, 95),
    maxMs: Number(samples[samples.length - 1].toFixed(4)), slaBudgetP95Ms: 4.0
  };
}

const benchFullLoad = runFullLoadBenchmark();

runTest("32_letter_spacing_ascii_half_vs_cjk_full", () => {
  const cjk = layoutTokens([makeToken("鲸"), makeToken("鱼")], { baseFontSize: 16, letterSpacingPx: 4 });
  const asc = layoutTokens([makeToken("a"), makeToken("b")], { baseFontSize: 16, letterSpacingPx: 4 });
  assert.ok(Math.abs(cjk[0].glyphs[1].x - (16 + 4)) < 1e-6);
  assert.ok(Math.abs(asc[0].glyphs[1].x - (16 * 0.6 + 2)) < 1e-6);
});

runTest("33_demo_quad_originY_headroom_and_font_alignment", () => {
  const demoSrc = fs.readFileSync(path.join(REPO_ROOT, "hosts/sandbox-demo/demo.js"), "utf8");
  const m = demoSrc.match(/quadCells[\s\S]*?originY:[ \t]*(\d+)/);
  assert.ok(m && Number(m[1]) >= 96, `quad originY must be >= 96, got ${m?.[1]}`);
  assert.equal(demoSrc.includes("Comic Sans"), false);
});

runTest("34_full_load_3_lines_400_particles_benchmark_sla", () => {
  assert.equal(benchFullLoad.minVisibleParticles, 400);
  assert.equal(benchFullLoad.minActiveLines, 3);
  assert.ok(benchFullLoad.p95Ms < 4.0, `full-load P95 ${benchFullLoad.p95Ms}ms >= 4.0ms`);
});

const failures = results.filter((r) => !r.passed).map((r) => ({ name: r.name, error: r.error }));
const passed = results.length - failures.length;
const failed = failures.length;
const exitCode = failed === 0 ? 0 : 1;
const durationMs = Number((performance.now() - tSuiteStart).toFixed(2));

const report = {
  taskId: "TASK-003",
  timestamp: new Date().toISOString(),
  nodeVersion: process.version,
  durationMs,
  tests: { total: results.length, passed, failed, failures },
  benchmarks: { fullLoadUpdateAndRender: benchFullLoad },
  exitCode
};

console.log("=== TASK-003 Renderer, SDK & Sandbox Unit Gate ===");
console.log(`Node: ${report.nodeVersion} | Tests: ${passed}/${results.length} passed | Failed: ${failed}`);
for (const f of failures) console.error(`  [FAIL] ${f.name}: ${f.error}`);
console.log(
  `Bench 3-lines+400-smoke update()+render(): P50=${benchFullLoad.p50Ms}ms P95=${benchFullLoad.p95Ms}ms ` +
  `Max=${benchFullLoad.maxMs}ms (minVisibleParticles=${benchFullLoad.minVisibleParticles}, minActiveLines=${benchFullLoad.minActiveLines})`
);

if (WRITE_REPORT) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log("Report written: docs/evidence/TASK-003/report.json");
}

process.exit(exitCode);
