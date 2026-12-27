import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  DEFAULT_ALPHA_THRESHOLD,
  DEFAULT_FRAME_DURATION_MS,
  DEFAULT_SCALE,
  MAX_DT_MS,
  MAX_SCALE,
  MIN_SCALE,
  PET_STATES,
  PRIVACY_EXIT_DEBOUNCE_MS,
  STATE_PRIORITIES,
  computeDrawGeometry,
  createPetRenderer,
  createPetStateMachine,
  createSpriteRenderer,
  parseSpriteManifest,
  scanSpriteSheetMetrics
} from "../../packages/pet-renderer/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const PKG_DIR = path.join(REPO_ROOT, "packages/pet-renderer");
const MANIFEST_PATH = path.join(REPO_ROOT, "assets/sprites/option-d/manifest.json");
const SHEET_PATH = path.join(REPO_ROOT, "assets/sprites/option-d/whale_maid_sheet.png");
const REPORT_PATH = path.join(REPO_ROOT, "docs/evidence/TASK-004/report.json");
const WRITE_REPORT = process.argv.includes("--write-report");

const tSuiteStart = performance.now();
const REAL_MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodeRgbaPng(filePath) {
  const buf = fs.readFileSync(filePath);
  let offset = 8;
  let width = 0;
  let height = 0;
  const idatChunks = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    if (type === "IHDR") {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      assert.equal(buf[dataStart + 8], 8, "expected 8-bit PNG");
      assert.equal(buf[dataStart + 9], 6, "expected RGBA PNG");
    } else if (type === "IDAT") {
      idatChunks.push(buf.subarray(dataStart, dataStart + len));
    } else if (type === "IEND") {
      break;
    }
    offset = dataStart + len + 4;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[srcRow + i];
      const a = i >= 4 ? out[dstRow + i - 4] : 0;
      const b = y > 0 ? out[dstRow - stride + i] : 0;
      const c = y > 0 && i >= 4 ? out[dstRow - stride + i - 4] : 0;
      if (filter === 0) out[dstRow + i] = x;
      else if (filter === 1) out[dstRow + i] = (x + a) & 255;
      else if (filter === 2) out[dstRow + i] = (x + b) & 255;
      else if (filter === 3) out[dstRow + i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) out[dstRow + i] = (x + paeth(a, b, c)) & 255;
      else throw new Error(`Unsupported PNG filter ${filter}`);
    }
  }
  return { width, height, data: out };
}

const REAL_SHEET_IMAGE_DATA = decodeRgbaPng(SHEET_PATH);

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
  const ctx = {
    imageSmoothingEnabled: true,
    save() { saves++; if (record) ops.push({ op: "save" }); },
    restore() { restores++; if (record) ops.push({ op: "restore" }); },
    translate(x, y) { if (record) ops.push({ op: "translate", x, y }); },
    scale(sx, sy) { if (record) ops.push({ op: "scale", sx, sy }); },
    drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh) {
      if (record) {
        ops.push({
          op: "drawImage", img, sx, sy, sw, sh, dx, dy, dw, dh,
          imageSmoothingEnabled: ctx.imageSmoothingEnabled
        });
      }
    },
    getSaves: () => saves,
    getRestores: () => restores,
    ops
  };
  return ctx;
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
      name, passed: false,
      durationMs: Number((performance.now() - t0).toFixed(3)),
      error: err?.message || String(err)
    });
  }
}

runTest("01_exported_constants_and_frozen_tables", () => {
  assert.equal(DEFAULT_ALPHA_THRESHOLD, 16);
  assert.equal(DEFAULT_FRAME_DURATION_MS, 180);
  assert.equal(DEFAULT_SCALE, 6);
  assert.equal(MIN_SCALE, 1);
  assert.equal(MAX_SCALE, 12);
  assert.equal(MAX_DT_MS, 100);
  assert.equal(PRIVACY_EXIT_DEBOUNCE_MS, 300);
  assert.equal(Object.isFrozen(PET_STATES), true);
  assert.equal(Object.isFrozen(STATE_PRIORITIES), true);
  assert.ok(STATE_PRIORITIES.cover_eyes > STATE_PRIORITIES.drag);
  assert.ok(STATE_PRIORITIES.drag > STATE_PRIORITIES.fall);
  assert.ok(STATE_PRIORITIES.happy > STATE_PRIORITIES.walk);
  assert.ok(STATE_PRIORITIES.walk > STATE_PRIORITIES.sleep);
  assert.ok(STATE_PRIORITIES.sleep > STATE_PRIORITIES.idle);
});

runTest("02_parse_frozen_option_d_manifest_snake_case", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  assert.equal(atlas.name, "whale_maid_celeste_option_d");
  assert.equal(atlas.frameWidth, 36);
  assert.equal(atlas.frameHeight, 34);
  assert.equal(atlas.anchorX, 20);
  assert.equal(atlas.anchorY, 31);
  assert.equal(atlas.recommendedScale, 6);
  assert.equal(atlas.frames.length, 15);
  assert.equal(atlas.poseToIndex.idle, 0);
  assert.equal(atlas.poseToIndex.sleep_0, 10);
  assert.equal(atlas.poseToIndex.happy, 14);
  assert.equal(Object.isFrozen(atlas), true);
  assert.equal(Object.isFrozen(atlas.frames), true);
  assert.equal(Object.isFrozen(atlas.poseToIndex), true);
});

runTest("03_parse_camelCase_and_forward_compatible_task005_fields", () => {
  const atlas = parseSpriteManifest({
    name: "extended_pet",
    frameWidth: 36,
    frameHeight: 34,
    anchorX: 20,
    anchorY: 31,
    recommendedScale: 4,
    clips: {
      walk: { frames: ["walk_0", "walk_1"], loop: true, durationMs: 110 },
      cover_eyes: ["cover_eyes_0", "cover_eyes_1"]
    },
    frames: [
      { index: 0, pose: "idle", headTopY: 5, durationMs: 400 },
      { index: 1, pose: "walk_0", headTopY: 4, contentBounds: { minX: 4, minY: 4, maxX: 26, maxY: 31 } },
      { index: 2, pose: "walk_1", headTopY: 3 },
      { index: 3, pose: "cover_eyes_0", headTopY: 6 },
      { index: 4, pose: "cover_eyes_1", headTopY: 6 }
    ]
  });
  assert.equal(atlas.recommendedScale, 4);
  assert.equal(atlas.frameMetrics[0].headTopY, 5);
  assert.deepEqual(atlas.frameMetrics[1].contentBounds, { minX: 4, minY: 4, maxX: 26, maxY: 31 });
  assert.deepEqual(atlas.clips.walk.frames, ["walk_0", "walk_1"]);
  assert.equal(atlas.clips.walk.durationMs, 110);
});

runTest("04_scan_real_frozen_option_d_sheet_exact_headTopY_and_immutability", () => {
  const baseAtlas = parseSpriteManifest(REAL_MANIFEST);
  const scanned = scanSpriteSheetMetrics(REAL_SHEET_IMAGE_DATA, baseAtlas);
  assert.notEqual(scanned, baseAtlas);
  assert.equal(baseAtlas.frameMetrics[0].headTopY, 0, "original atlas must not be mutated");
  assert.equal(scanned.frameMetrics[0].headTopY, 5);  // idle
  assert.equal(scanned.frameMetrics[1].headTopY, 6);  // idle_breathe
  assert.equal(scanned.frameMetrics[4].headTopY, 4);  // walk_1
  assert.equal(scanned.frameMetrics[8].headTopY, 8);  // fall
  assert.equal(scanned.frameMetrics[10].headTopY, 9); // sleep_0
  assert.equal(scanned.frameMetrics[14].headTopY, 0); // happy
  assert.equal(scanned.frameMetrics[0].empty, false);
  assert.deepEqual(scanned.frameMetrics[0].contentBounds, { minX: 6, minY: 5, maxX: 26, maxY: 31 });
});

runTest("05_scan_full_transparent_frame_fallback_and_alpha_threshold", () => {
  const atlas = parseSpriteManifest({
    frameWidth: 4, frameHeight: 4, anchorX: 2, anchorY: 3,
    frames: [{ index: 0, pose: "idle" }, { index: 1, pose: "happy" }]
  });
  const data = new Uint8ClampedArray(8 * 4 * 4);
  // Frame 0: one pixel at (1, 2) with alpha = 15 (below default 16) and one at (2, 3) with alpha = 30
  data[(2 * 8 + 1) * 4 + 3] = 15;
  data[(3 * 8 + 2) * 4 + 3] = 30;
  // Frame 1: completely transparent
  const sDefault = scanSpriteSheetMetrics({ width: 8, height: 4, data }, atlas);
  assert.equal(sDefault.frameMetrics[0].headTopY, 3);
  assert.equal(sDefault.frameMetrics[1].headTopY, 0);
  assert.equal(sDefault.frameMetrics[1].empty, true);
  assert.equal(sDefault.frameMetrics[1].contentBounds, null);

  const sLow = scanSpriteSheetMetrics({ width: 8, height: 4, data }, atlas, { alphaThreshold: 10 });
  assert.equal(sLow.frameMetrics[0].headTopY, 2);
});

runTest("06_anchor_pivoted_flip_zero_foot_jump_and_headAnchor_alignment", () => {
  const atlas = scanSpriteSheetMetrics(REAL_SHEET_IMAGE_DATA, parseSpriteManifest(REAL_MANIFEST));
  const geoR = computeDrawGeometry(atlas, 0, { x: 400, y: 500, scale: 6, facing: "right" });
  const geoL = computeDrawGeometry(atlas, 0, { x: 400, y: 500, scale: 6, facing: "left" });
  assert.equal(geoR.anchorWorldX, 400);
  assert.equal(geoL.anchorWorldX, 400);
  assert.equal(geoR.anchorWorldY, 500);
  assert.equal(geoL.anchorWorldY, 500);
  assert.equal(geoR.headAnchor.x, 400);
  assert.equal(geoL.headAnchor.x, 400);
  assert.equal(geoR.headAnchor.y, 500 - (31 - 5) * 6);
  assert.equal(geoL.headAnchor.y, geoR.headAnchor.y);
  // Off-center anchor (20 of 36): right drawX = 400 - 20*6 = 280; left drawX = 400 - 16*6 = 304
  assert.equal(geoR.drawX, 280);
  assert.equal(geoL.drawX, 304);
  assert.equal(geoL.localDrawX, -120);
  assert.equal(geoL.localDrawY, -186);
});

runTest("07_headAnchor_tracks_frame_headTopY_variation", () => {
  const atlas = scanSpriteSheetMetrics(REAL_SHEET_IMAGE_DATA, parseSpriteManifest(REAL_MANIFEST));
  const yHappy = computeDrawGeometry(atlas, 14, { x: 300, y: 400, scale: 6 }).headAnchor.y;
  const yIdle = computeDrawGeometry(atlas, 0, { x: 300, y: 400, scale: 6 }).headAnchor.y;
  const ySleep = computeDrawGeometry(atlas, 10, { x: 300, y: 400, scale: 6 }).headAnchor.y;
  assert.equal(yHappy, 400 - 31 * 6);
  assert.equal(yIdle, 400 - 26 * 6);
  assert.equal(ySleep, 400 - 22 * 6);
  assert.ok(yHappy < yIdle && yIdle < ySleep);
});

runTest("08_natural_numeric_sort_for_extended_walk_0_to_10", () => {
  const frames = [{ index: 0, pose: "idle" }];
  // Intentionally scrambled numbering including 10 vs 2
  for (const n of [10, 2, 0, 7, 1, 5, 3, 6, 4, 8, 9]) {
    frames.push({ index: frames.length, pose: `walk_${n}` });
  }
  const atlas = parseSpriteManifest({ frameWidth: 36, frameHeight: 34, anchorX: 20, anchorY: 31, frames });
  const sm = createPetStateMachine(atlas);
  sm.setState("walk");
  const seen = [sm.getState().pose];
  for (let i = 0; i < 10; i++) {
    sm.update(100);
    sm.update(40);
    seen.push(sm.getState().pose);
  }
  assert.deepEqual(seen, Array.from({ length: 11 }, (_, i) => `walk_${i}`));
});

runTest("09_manifest_clips_override_auto_grouping", () => {
  const atlas = parseSpriteManifest({
    frameWidth: 36, frameHeight: 34, anchorX: 20, anchorY: 31,
    clips: { walk: { frames: ["walk_2", "walk_0"], durationMs: 90, loop: true } },
    frames: [
      { index: 0, pose: "idle" },
      { index: 1, pose: "walk_0" },
      { index: 2, pose: "walk_1" },
      { index: 3, pose: "walk_2" }
    ]
  });
  const sm = createPetStateMachine(atlas);
  sm.setState("walk");
  assert.equal(sm.getState().pose, "walk_2");
  sm.update(90);
  assert.equal(sm.getState().pose, "walk_0");
  sm.update(90);
  assert.equal(sm.getState().pose, "walk_2");
});

runTest("10_idle_loop_and_deterministic_blink_overlay", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  const sm = createPetStateMachine(atlas, { rng: () => 0 }); // blinkCountdown = 2400ms
  assert.equal(sm.getState().pose, "idle");
  for (let i = 0; i < 6; i++) sm.update(90); // 540ms -> idle_breathe
  assert.equal(sm.getState().pose, "idle_breathe");
  // Advance to trigger blink at ~2400ms
  let sawBlink = false;
  for (let i = 0; i < 30; i++) {
    const st = sm.update(80);
    if (st.blinking && st.pose === "blink" && st.frameIndex === 2) { sawBlink = true; break; }
  }
  assert.equal(sawBlink, true, "idle state should trigger blink overlay");
  // Blink lasts 140ms then returns cleanly to idle clip
  sm.update(100);
  sm.update(60);
  assert.equal(sm.getState().blinking, false);
  assert.equal(sm.getState().state, "idle");
});

runTest("11_non_looping_clips_return_to_idle_when_finished", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  const sm = createPetStateMachine(atlas);
  assert.deepEqual(sm.setState("happy"), { accepted: true, action: "transitioned", state: "happy" });
  assert.equal(sm.getState().pose, "happy");
  for (let i = 0; i < 7; i++) sm.update(100); // 700ms > 650ms
  assert.equal(sm.getState().state, "idle");

  sm.setState("dash");
  sm.update(100);
  sm.update(100);
  assert.equal(sm.getState().state, "idle");
});

runTest("12_cover_eyes_missing_frame_fallback_on_frozen_option_d", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  const sm = createPetStateMachine(atlas);
  const res = sm.setPrivacyShield(true, "password_field");
  assert.deepEqual(res, { accepted: true, action: "privacy_engaged", state: "cover_eyes" });
  const st = sm.getState();
  assert.equal(st.state, "cover_eyes");
  assert.equal(st.requestedState, "cover_eyes");
  assert.equal(st.pose, "sleep_0");
  assert.equal(st.frameIndex, 10);
  assert.equal(st.fallbackUsed, true);
  assert.equal(st.privacyShield.active, true);
  assert.equal(st.privacyShield.reason, "password_field");
});

runTest("13_cover_eyes_native_frames_when_provided_in_extended_manifest", () => {
  const ext = {
    ...REAL_MANIFEST,
    frames: [
      ...REAL_MANIFEST.frames,
      { index: 15, pose: "cover_eyes_0" },
      { index: 16, pose: "cover_eyes_1" }
    ]
  };
  const sm = createPetStateMachine(parseSpriteManifest(ext));
  sm.setPrivacyShield(true, "ssh_prompt");
  const st = sm.getState();
  assert.equal(st.state, "cover_eyes");
  assert.equal(st.pose, "cover_eyes_0");
  assert.equal(st.frameIndex, 15);
  assert.equal(st.fallbackUsed, false);
  for (let i = 0; i < 4; i++) sm.update(100);
  assert.equal(sm.getState().pose, "cover_eyes_1");
});

runTest("14_missing_arbitrary_state_fallback_never_throws", () => {
  const tinyAtlas = parseSpriteManifest({
    frameWidth: 16, frameHeight: 16, anchorX: 8, anchorY: 15,
    frames: [{ index: 0, pose: "only_pose" }]
  });
  const sm = createPetStateMachine(tinyAtlas);
  sm.setState("walk");
  assert.equal(sm.getState().pose, "only_pose");
  assert.equal(sm.getState().fallbackUsed, true);
  sm.setPrivacyShield(true);
  assert.equal(sm.getState().pose, "only_pose");
  assert.equal(sm.getState().fallbackUsed, true);
});

runTest("15_privacy_shield_blocks_lower_priority_states_even_with_force", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  sm.setState("walk");
  sm.dispatch({ type: "privacy.shield", payload: { active: true, reason: "password_field" } });
  assert.deepEqual(sm.setState("drag"), { accepted: false, reason: "privacy_shield_active" });
  assert.deepEqual(sm.setState("happy", { force: true }), { accepted: false, reason: "privacy_shield_active" });
  assert.deepEqual(sm.dispatch({ type: "pet.state", payload: { state: "idle" } }), { accepted: false, reason: "privacy_shield_active" });
  assert.equal(sm.getState().state, "cover_eyes");
});

runTest("16_privacy_exit_300ms_debounce_and_persistent_resume", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  sm.setState("walk");
  sm.dispatch({ type: "privacy.shield", active: true, reason: "uia_password" });
  assert.equal(sm.getState().state, "cover_eyes");
  const rel = sm.dispatch({ type: "privacy.shield", active: false });
  assert.equal(rel.action, "privacy_exiting");

  sm.update(100);
  assert.equal(sm.getState().state, "cover_eyes");
  assert.equal(sm.getState().privacyShield.exitingMs, 200);
  sm.update(100);
  assert.equal(sm.getState().state, "cover_eyes");
  assert.equal(sm.getState().privacyShield.exitingMs, 100);
  sm.update(99);
  assert.equal(sm.getState().state, "cover_eyes");
  assert.equal(sm.getState().privacyShield.exitingMs, 1);
  sm.update(1);
  assert.equal(sm.getState().state, "walk");
  assert.equal(sm.getState().privacyShield.active, false);
  assert.equal(sm.getState().privacyShield.exitingMs, 0);
});

runTest("17_privacy_debounce_reentry_cancels_exit", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  sm.setState("sleep");
  sm.setPrivacyShield(true, "vault");
  sm.setPrivacyShield(false);
  sm.update(100);
  sm.update(80);
  assert.equal(sm.getState().privacyShield.exitingMs, 120);
  // Re-engage before 300ms completes
  sm.setPrivacyShield(true, "vault_again");
  assert.equal(sm.getState().privacyShield.exitingMs, 0);
  assert.equal(sm.getState().privacyShield.engaged, true);
  sm.update(100);
  sm.update(100);
  assert.equal(sm.getState().state, "cover_eyes");
});

runTest("18_privacy_exit_from_transient_state_falls_back_to_idle", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  sm.setState("drag");
  sm.setPrivacyShield(true, "manual");
  sm.setPrivacyShield(false);
  for (let i = 0; i < 3; i++) sm.update(100);
  assert.equal(sm.getState().state, "idle");
});

runTest("19_respectPriority_and_explicit_transitions", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  sm.setState("drag");
  assert.deepEqual(sm.setState("walk", { respectPriority: true }), { accepted: false, reason: "lower_priority" });
  assert.deepEqual(sm.setState("walk", { respectPriority: true, force: true }), { accepted: true, action: "transitioned", state: "walk" });
  assert.deepEqual(sm.setState("idle"), { accepted: true, action: "transitioned", state: "idle" });
});

runTest("20_dispatch_events_and_unsupported_type", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  assert.deepEqual(sm.dispatch({ type: "pet.state", payload: { state: "walk" } }), { accepted: true, action: "transitioned", state: "walk" });
  assert.deepEqual(sm.dispatch({ type: "pet.facing", payload: { facing: "left" } }), { accepted: true, action: "facing_updated", facing: "left" });
  assert.deepEqual(sm.dispatch({ type: "say.once", payload: { text: "hi" } }), { accepted: false, reason: "unsupported_type" });
  assert.throws(() => sm.dispatch(null), TypeError);
});

runTest("21_update_dt_clamping_and_non_positive_noop", () => {
  const sm = createPetStateMachine(parseSpriteManifest(REAL_MANIFEST));
  const before = sm.getState();
  assert.equal(sm.update(0).elapsedMs, before.elapsedMs);
  assert.equal(sm.update(-50).elapsedMs, before.elapsedMs);
  assert.equal(sm.update(9999).elapsedMs, MAX_DT_MS);
});

runTest("22_sprite_renderer_crisp_nearest_neighbor_right_facing", () => {
  const atlas = scanSpriteSheetMetrics(REAL_SHEET_IMAGE_DATA, parseSpriteManifest(REAL_MANIFEST));
  const renderer = createSpriteRenderer();
  const ctx = makeMockCtx(true);
  const img = { width: 540, height: 34 };
  const geo = renderer.render(ctx, img, atlas, 3, { x: 200.4, y: 300.6, scale: 6, facing: "right" });
  assert.equal(ctx.getSaves(), 1);
  assert.equal(ctx.getRestores(), 1);
  const draw = ctx.ops.find((o) => o.op === "drawImage");
  assert.equal(draw.imageSmoothingEnabled, false);
  assert.equal(draw.sx, 3 * 36);
  assert.equal(draw.sy, 0);
  assert.equal(draw.sw, 36);
  assert.equal(draw.sh, 34);
  assert.equal(draw.dx, 200 - 20 * 6);
  assert.equal(draw.dy, 301 - 31 * 6);
  assert.equal(draw.dw, 36 * 6);
  assert.equal(draw.dh, 34 * 6);
  assert.equal(geo.flipX, false);
});

runTest("23_sprite_renderer_anchor_pivoted_left_flip", () => {
  const atlas = scanSpriteSheetMetrics(REAL_SHEET_IMAGE_DATA, parseSpriteManifest(REAL_MANIFEST));
  const renderer = createSpriteRenderer();
  const ctx = makeMockCtx(true);
  const img = { width: 540, height: 34 };
  renderer.render(ctx, img, atlas, 0, { x: 250, y: 360, scale: 6, facing: "left" });
  assert.deepEqual(ctx.ops.map((o) => o.op), ["save", "translate", "scale", "drawImage", "restore"]);
  assert.deepEqual(ctx.ops[1], { op: "translate", x: 250, y: 360 });
  assert.deepEqual(ctx.ops[2], { op: "scale", sx: -1, sy: 1 });
  assert.equal(ctx.ops[3].dx, -120);
  assert.equal(ctx.ops[3].dy, -186);
  assert.equal(ctx.ops[3].imageSmoothingEnabled, false);
});

runTest("24_sprite_renderer_balances_save_restore_on_throw", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  const renderer = createSpriteRenderer();
  const ctx = makeMockCtx(false);
  ctx.drawImage = () => { throw new Error("gpu lost"); };
  assert.throws(() => renderer.render(ctx, {}, atlas, 0), /gpu lost/);
  assert.equal(ctx.getSaves(), 1);
  assert.equal(ctx.getRestores(), 1);
});

runTest("25_sprite_renderer_validates_ctx_and_sourceImage", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  const renderer = createSpriteRenderer();
  assert.throws(() => renderer.render(null, {}, atlas, 0), TypeError);
  assert.throws(() => renderer.render({ save() {}, restore() {}, drawImage() {} }, {}, atlas, 0), TypeError);
  assert.throws(() => renderer.render(makeMockCtx(false), null, atlas, 0), TypeError);
});

runTest("26_unified_facade_lifecycle_syncMetrics_and_headAnchor", () => {
  const pet = createPetRenderer({
    manifest: REAL_MANIFEST,
    x: 500,
    y: 600,
    scale: 6,
    facing: "right",
    rng: makePrng(42)
  });
  // Before imageData scan, headTopY defaults to 0
  assert.equal(pet.getHeadAnchor().headTopY, 0);
  pet.syncMetricsFromImageData(REAL_SHEET_IMAGE_DATA);
  assert.equal(pet.getHeadAnchor().headTopY, 5);
  assert.equal(pet.getHeadAnchor().y, 600 - (31 - 5) * 6);

  pet.setPosition(520, 610);
  pet.setScale(5);
  pet.setFacing("left");
  pet.setState("happy");
  const st = pet.getState();
  assert.equal(st.x, 520);
  assert.equal(st.y, 610);
  assert.equal(st.scale, 5);
  assert.equal(st.facing, "left");
  assert.equal(st.headAnchor.headTopY, 0);
  assert.equal(st.headAnchor.y, 610 - 31 * 5);

  const ctx = makeMockCtx(true);
  pet.render(ctx, { width: 540, height: 34 });
  assert.equal(ctx.ops.find((o) => o.op === "drawImage").sx, 14 * 36);
});

runTest("27_type_error_contracts", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  assert.throws(() => parseSpriteManifest(null), TypeError);
  assert.throws(() => parseSpriteManifest({ ...REAL_MANIFEST, frames: "bad" }), TypeError);
  assert.throws(() => parseSpriteManifest({ ...REAL_MANIFEST, frame_width: "36" }), TypeError);
  assert.throws(() => scanSpriteSheetMetrics(null, atlas), TypeError);
  assert.throws(() => scanSpriteSheetMetrics(REAL_SHEET_IMAGE_DATA, null), TypeError);
  assert.throws(() => computeDrawGeometry(atlas, "0"), TypeError);
  assert.throws(() => computeDrawGeometry(atlas, 0, "bad"), TypeError);
  assert.throws(() => createPetStateMachine(null), TypeError);
  assert.throws(() => createPetStateMachine(atlas, { rng: 123 }), TypeError);
  assert.throws(() => createPetStateMachine(atlas).setPrivacyShield("yes"), TypeError);
  assert.throws(() => createPetStateMachine(atlas).update("16"), TypeError);
  assert.throws(() => createPetRenderer(null), TypeError);
});

runTest("28_range_error_contracts", () => {
  const atlas = parseSpriteManifest(REAL_MANIFEST);
  assert.throws(() => parseSpriteManifest({ ...REAL_MANIFEST, frames: [] }), RangeError);
  assert.throws(() => parseSpriteManifest({ ...REAL_MANIFEST, frame_width: 0 }), RangeError);
  assert.throws(() => parseSpriteManifest({
    frameWidth: 10, frameHeight: 10, anchorX: 5, anchorY: 5,
    frames: [{ index: 0, pose: "a" }, { index: 0, pose: "b" }]
  }), RangeError);
  assert.throws(() => scanSpriteSheetMetrics({ width: 100, height: 34, data: new Uint8ClampedArray(100 * 34 * 4) }, atlas), RangeError);
  assert.throws(() => computeDrawGeometry(atlas, 99), RangeError);
  assert.throws(() => computeDrawGeometry(atlas, 0, { scale: 0 }), RangeError);
  assert.throws(() => computeDrawGeometry(atlas, 0, { scale: 2.5 }), RangeError);
  assert.throws(() => computeDrawGeometry(atlas, 0, { scale: 13 }), RangeError);
  assert.throws(() => computeDrawGeometry(atlas, 0, { facing: "up" }), RangeError);
  assert.throws(() => createPetStateMachine(atlas, { initialState: "fly" }), RangeError);
  assert.throws(() => createPetStateMachine(atlas, { privacyDebounceMs: -1 }), RangeError);
  assert.throws(() => createPetStateMachine(atlas).update(Number.NaN), RangeError);
});

runTest("29_zero_node_io_dom_and_size_constraints", () => {
  for (const name of ["atlas.js", "state-machine.js", "renderer.js", "index.js"]) {
    const src = fs.readFileSync(path.join(PKG_DIR, name), "utf8");
    assert.equal(src.includes("node:"), false, `${name} must not reference node:*`);
    assert.equal(/\b(window|document)\b/.test(src), false, `${name} must not reference window/document`);
    const lines = src.trimEnd().split(/\r?\n/);
    assert.ok(lines.length <= 350, `${name} has ${lines.length} lines (> 350)`);
  }
});

runTest("30_deterministic_prng_reproducibility", () => {
  const a = createPetRenderer({ manifest: REAL_MANIFEST, imageData: REAL_SHEET_IMAGE_DATA, x: 100, y: 200, rng: makePrng(777) });
  const b = createPetRenderer({ manifest: REAL_MANIFEST, imageData: REAL_SHEET_IMAGE_DATA, x: 100, y: 200, rng: makePrng(777) });
  for (let i = 0; i < 80; i++) {
    a.update(45);
    b.update(45);
  }
  assert.deepEqual(a.getState(), b.getState());
});

runTest("31_package_json_esm_and_exports_contract", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, "package.json"), "utf8"));
  assert.equal(pkg.name, "@bff-pet/pet-renderer");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.exports["."], "./index.js");
  assert.equal(pkg.exports["./atlas"], "./atlas.js");
  assert.equal(pkg.exports["./state-machine"], "./state-machine.js");
  assert.equal(pkg.exports["./renderer"], "./renderer.js");
});

function runBenchmark() {
  const pet = createPetRenderer({
    manifest: REAL_MANIFEST,
    imageData: REAL_SHEET_IMAGE_DATA,
    x: 420,
    y: 560,
    scale: 6,
    rng: makePrng(20261227)
  });
  pet.setState("walk");
  const ctx = makeMockCtx(false);
  const img = { width: 540, height: 34 };
  for (let i = 0; i < 50; i++) {
    pet.update(16.67);
    pet.render(ctx, img);
  }
  const samples = [];
  for (let i = 0; i < 1000; i++) {
    if (i % 120 === 0) pet.setFacing(i % 240 === 0 ? "left" : "right");
    const t0 = performance.now();
    pet.update(16.67);
    pet.render(ctx, img);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return {
    warmupFrames: 50,
    sampledFrames: 1000,
    dtMs: 16.67,
    p50Ms: percentile(samples, 50),
    p95Ms: percentile(samples, 95),
    maxMs: Number(samples[samples.length - 1].toFixed(4)),
    slaBudgetP95Ms: 1.0
  };
}

const bench = runBenchmark();

runTest("32_benchmark_1000_frames_update_and_render_sla", () => {
  assert.ok(bench.p95Ms < 1.0, `P95 ${bench.p95Ms}ms >= 1.0ms`);
});

const failures = results.filter((r) => !r.passed).map((r) => ({ name: r.name, error: r.error }));
const passed = results.length - failures.length;
const failed = failures.length;
const exitCode = failed === 0 ? 0 : 1;
const durationMs = Number((performance.now() - tSuiteStart).toFixed(2));

const report = {
  taskId: "TASK-004",
  timestamp: new Date().toISOString(),
  nodeVersion: process.version,
  durationMs,
  tests: { total: results.length, passed, failed, failures },
  benchmarks: { updateAndRender1000Frames: bench },
  exitCode
};

console.log("=== TASK-004 Pet Renderer & State Machine Unit Gate ===");
console.log(`Node: ${report.nodeVersion} | Tests: ${passed}/${results.length} passed | Failed: ${failed}`);
for (const f of failures) console.error(`  [FAIL] ${f.name}: ${f.error}`);
console.log(
  `Bench 1000-frames update()+render(): P50=${bench.p50Ms}ms P95=${bench.p95Ms}ms Max=${bench.maxMs}ms (< ${bench.slaBudgetP95Ms}ms)`
);

if (WRITE_REPORT) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log("Report written: docs/evidence/TASK-004/report.json");
}

process.exit(exitCode);
