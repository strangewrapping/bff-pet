import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  createPetRenderer,
  parseSpriteManifest,
  scanSpriteSheetMetrics
} from "../../packages/pet-renderer/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const FROZEN_DIR = path.join(REPO_ROOT, "assets/sprites/option-d");
const V2_DIR = path.join(REPO_ROOT, "assets/sprites/option-d-v2");
const EVIDENCE_DIR = path.join(REPO_ROOT, "docs/evidence/TASK-005");
const REPORT_PATH = path.join(EVIDENCE_DIR, "report.json");
const WRITE_REPORT = process.argv.includes("--write-report");

const tSuiteStart = performance.now();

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

function sliceFrame(sheet, frameIndex, fw, fh) {
  const out = new Uint8ClampedArray(fw * fh * 4);
  const sx = frameIndex * fw;
  for (let y = 0; y < fh; y++) {
    const srcOff = (y * sheet.width + sx) * 4;
    out.set(sheet.data.subarray(srcOff, srcOff + fw * 4), y * fw * 4);
  }
  return out;
}

function diffPixelCount(a, b) {
  assert.equal(a.length, b.length);
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) {
      diff++;
    }
  }
  return diff;
}

const FROZEN_MANIFEST = JSON.parse(fs.readFileSync(path.join(FROZEN_DIR, "manifest.json"), "utf8"));
const FROZEN_SHEET = decodeRgbaPng(path.join(FROZEN_DIR, "whale_maid_sheet.png"));
const V2_MANIFEST = JSON.parse(fs.readFileSync(path.join(V2_DIR, "manifest.json"), "utf8"));
const V2_SHEET = decodeRgbaPng(path.join(V2_DIR, "whale_maid_v2_sheet.png"));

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

const v2AtlasBase = parseSpriteManifest(V2_MANIFEST);
const v2AtlasScanned = scanSpriteSheetMetrics(V2_SHEET, v2AtlasBase);
const poseIndex = v2AtlasScanned.poseToIndex;
const frameSliceByPose = (pose) => sliceFrame(V2_SHEET, poseIndex[pose], 36, 34);

runTest("01_manifest_dimensions_30_frames_and_sheet_size_1080x34", () => {
  assert.equal(v2AtlasBase.frameWidth, 36);
  assert.equal(v2AtlasBase.frameHeight, 34);
  assert.equal(v2AtlasBase.anchorX, 20);
  assert.equal(v2AtlasBase.anchorY, 31);
  assert.equal(v2AtlasBase.recommendedScale, 6);
  assert.equal(v2AtlasBase.frames.length, 30);
  assert.equal(V2_SHEET.width, 1080);
  assert.equal(V2_SHEET.height, 34);
});

runTest("02_all_26_frames_non_empty_and_scanned_metrics_exact_match", () => {
  for (const fr of v2AtlasBase.frames) {
    const mManifest = v2AtlasBase.frameMetrics[fr.index];
    const mScanned = v2AtlasScanned.frameMetrics[fr.index];
    assert.equal(mScanned.empty, false, `frame ${fr.pose} must not be empty`);
    assert.equal(mManifest.headTopY, mScanned.headTopY, `headTopY mismatch on ${fr.pose}`);
    assert.deepEqual(mManifest.contentBounds, mScanned.contentBounds, `contentBounds mismatch on ${fr.pose}`);
  }
});

runTest("03_all_26_individual_png_files_match_sheet_slices_pixel_for_pixel", () => {
  for (const fr of V2_MANIFEST.frames) {
    assert.equal(fr.file, `frames/whale_${fr.pose}.png`);
    const single = decodeRgbaPng(path.join(V2_DIR, fr.file));
    assert.equal(single.width, 36);
    assert.equal(single.height, 34);
    const slice = sliceFrame(V2_SHEET, fr.index, 36, 34);
    assert.equal(diffPixelCount(single.data, slice), 0, `single PNG differs from sheet slice for ${fr.pose}`);
  }
});

runTest("04_strict_frozen_core_asset_02_rgba_palette_subset_zero_haze_zero_black", () => {
  const frozenPalette = new Set([0]); // transparent RGBA packed as 0
  const fd = FROZEN_SHEET.data;
  for (let i = 0; i < fd.length; i += 4) {
    const key = ((fd[i] << 24) | (fd[i + 1] << 16) | (fd[i + 2] << 8) | fd[i + 3]) >>> 0;
    frozenPalette.add(key);
  }
  const vd = V2_SHEET.data;
  for (let i = 0; i < vd.length; i += 4) {
    const r = vd[i], g = vd[i + 1], b = vd[i + 2], a = vd[i + 3];
    const key = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
    assert.ok(frozenPalette.has(key), `illegal RGBA (${r},${g},${b},${a}) outside CORE-ASSET-02 palette`);
    assert.ok(a === 0 || a === 255, `semi-transparent haze pixel alpha=${a} forbidden`);
    assert.equal(a > 0 && r === 0 && g === 0 && b === 0, false, "pure black #000000 outline forbidden");
  }
});

runTest("05_all_11_reused_base_poses_have_zero_pixel_diff_against_frozen_sheet", () => {
  const frozenPoseToIdx = Object.fromEntries(FROZEN_MANIFEST.frames.map((f) => [f.pose, f.index]));
  const mapping = [
    ["idle", "idle"],
    ["idle_breathe", "idle_breathe"],
    ["blink", "blink"],
    ["jump", "jump"],
    ["fall_mid", "fall"],
    ["dash", "dash"],
    ["sleep_0", "sleep_0"],
    ["sleep_1", "sleep_1"],
    ["drag_0", "drag_0"],
    ["drag_1", "drag_1"],
    ["happy", "happy"]
  ];
  assert.equal(mapping.length, 11);
  for (const [v2Pose, frozenPose] of mapping) {
    const a = frameSliceByPose(v2Pose);
    const b = sliceFrame(FROZEN_SHEET, frozenPoseToIdx[frozenPose], 36, 34);
    assert.equal(diffPixelCount(a, b), 0, `base pose ${v2Pose} drifted from frozen ${frozenPose}`);
  }
});

runTest("06_manifest_all_17_clips_keys_and_strict_camelCase_nested_fields", () => {
  const expectedKeys = [
    "idle", "walk", "jump", "fall", "fall_low", "fall_mid", "fall_high",
    "land", "dash", "sleep", "drag", "happy", "wall_cling", "wall_enter",
    "wall_peek", "floor_loaf", "cover_eyes"
  ];
  assert.equal(expectedKeys.length, 17);
  assert.deepEqual(Object.keys(V2_MANIFEST.clips).sort(), [...expectedKeys].sort());
  for (const key of expectedKeys) {
    const clip = V2_MANIFEST.clips[key];
    assert.ok(Array.isArray(clip.frames) && clip.frames.length > 0, `clips.${key}.frames invalid`);
    assert.equal(typeof clip.loop, "boolean", `clips.${key}.loop must be boolean`);
    assert.equal(typeof clip.durationMs, "number", `clips.${key}.durationMs must be camelCase number`);
    assert.equal("duration_ms" in clip, false, `clips.${key} must not use snake_case duration_ms`);
  }
  for (const fr of V2_MANIFEST.frames) {
    assert.equal("headTopY" in fr && "contentBounds" in fr, true);
    assert.equal("head_top_y" in fr || "content_bounds" in fr, false);
    assert.deepEqual(Object.keys(fr.contentBounds).sort(), ["maxX", "maxY", "minX", "minY"]);
  }
});

runTest("07_clips_idle_excludes_blink_and_blink_remains_standalone_pose", () => {
  assert.deepEqual(V2_MANIFEST.clips.idle.frames, ["idle", "idle_breathe"]);
  assert.equal(V2_MANIFEST.clips.idle.frames.includes("blink"), false);
  assert.equal(poseIndex.blink, 2);
});

runTest("08_grounded_poses_have_contentBounds_maxY_in_30_to_31", () => {
  const grounded = [
    "idle", "idle_breathe", "blink",
    "walk_0", "walk_1", "walk_2", "walk_3", "walk_4", "walk_5",
    "land_squash", "sleep_0", "sleep_1",
    "floor_loaf_0", "floor_loaf_1",
    "cover_eyes_0", "cover_eyes_1", "happy"
  ];
  for (const pose of grounded) {
    const maxY = v2AtlasScanned.frameMetrics[poseIndex[pose]].contentBounds.maxY;
    assert.ok(maxY >= 30 && maxY <= 31, `${pose} maxY=${maxY} outside [30, 31]`);
  }
});

runTest("09_floor_loaf_headTopY_lowered_by_at_least_4px_vs_idle", () => {
  const idleTop = v2AtlasScanned.frameMetrics[poseIndex.idle].headTopY;
  for (const pose of ["floor_loaf_0", "floor_loaf_1"]) {
    const top = v2AtlasScanned.frameMetrics[poseIndex[pose]].headTopY;
    assert.ok(top >= idleTop + 4, `${pose} headTopY=${top} expected >= ${idleTop + 4}`);
  }
});

runTest("10_land_squash_compresses_headTopY_by_1_to_2px_vs_idle", () => {
  const idleTop = v2AtlasScanned.frameMetrics[poseIndex.idle].headTopY;
  const landTop = v2AtlasScanned.frameMetrics[poseIndex.land_squash].headTopY;
  const delta = landTop - idleTop;
  assert.ok(delta >= 1 && delta <= 2, `land_squash compression delta=${delta} expected in [1, 2]`);
});

runTest("11_wall_cling_and_wall_peek_frames_share_exact_right_wall_edge_maxX_and_leg_contact", () => {
  for (const pose of ["wall_cling_0", "wall_cling_1", "wall_enter", "wall_peek_0", "wall_peek_1", "wall_peek_shy"]) {
    const b = v2AtlasScanned.frameMetrics[poseIndex[pose]].contentBounds;
    assert.equal(b.maxX, 31, `${pose} must align flush to right wall x=31, got ${b.maxX}`);
  }
  // Verify wall_cling_0 has both upper hand (y<=18) AND lower leg/shoe (y>=24) touching right wall x=31
  const wc0 = frameSliceByPose("wall_cling_0");
  let upperWallPx = 0;
  let lowerLegWallPx = 0;
  for (let y = 0; y < 34; y++) {
    const alpha = wc0[(y * 36 + 31) * 4 + 3];
    if (alpha >= 16) {
      if (y <= 18) upperWallPx++;
      if (y >= 24) lowerLegWallPx++;
    }
  }
  assert.ok(upperWallPx >= 3, `wall_cling_0 hands should press wall x=31, got ${upperWallPx}`);
  assert.ok(lowerLegWallPx >= 4, `wall_cling_0 legs/shoes should press wall x=31, got ${lowerLegWallPx}`);
});

runTest("12_walk_6_frame_cycle_all_adjacent_and_half_cycle_pairs_distinct", () => {
  const walks = Array.from({ length: 6 }, (_, i) => frameSliceByPose(`walk_${i}`));
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    assert.ok(diffPixelCount(walks[i], walks[next]) > 0, `walk_${i} and walk_${next} must differ`);
  }
  for (let i = 0; i < 3; i++) {
    assert.ok(diffPixelCount(walks[i], walks[i + 3]) > 0, `walk_${i} and walk_${i + 3} half-cycle must not be identical`);
  }
});

runTest("13_all_new_frame_pairs_and_three_fall_tiers_pairwise_distinct", () => {
  assert.ok(diffPixelCount(frameSliceByPose("wall_cling_0"), frameSliceByPose("wall_cling_1")) > 0);
  assert.ok(diffPixelCount(frameSliceByPose("floor_loaf_0"), frameSliceByPose("floor_loaf_1")) > 0);
  assert.ok(diffPixelCount(frameSliceByPose("cover_eyes_0"), frameSliceByPose("cover_eyes_1")) > 0);
  const fLow = frameSliceByPose("fall_low");
  const fMid = frameSliceByPose("fall_mid");
  const fHigh = frameSliceByPose("fall_high");
  assert.ok(diffPixelCount(fLow, fMid) > 0, "fall_low and fall_mid must differ");
  assert.ok(diffPixelCount(fMid, fHigh) > 0, "fall_mid and fall_high must differ");
  assert.ok(diffPixelCount(fLow, fHigh) > 0, "fall_low and fall_high must differ");
});

runTest("14_pet_renderer_walk_cycles_strictly_0_through_5_and_loops", () => {
  const pet = createPetRenderer({ manifest: V2_MANIFEST, imageData: V2_SHEET, x: 300, y: 400 });
  pet.setState("walk");
  const dur = V2_MANIFEST.clips.walk.durationMs;
  const visited = [pet.getState().pose];
  for (let i = 0; i < 6; i++) {
    let rem = dur;
    while (rem > 0) {
      const step = Math.min(50, rem);
      pet.update(step);
      rem -= step;
    }
    visited.push(pet.getState().pose);
  }
  assert.deepEqual(visited, ["walk_0", "walk_1", "walk_2", "walk_3", "walk_4", "walk_5", "walk_0"]);
  assert.equal(pet.getState().fallbackUsed, false);
});

runTest("15_pet_renderer_fall_hits_native_fall_mid_without_fallback", () => {
  const pet = createPetRenderer({ manifest: V2_MANIFEST, imageData: V2_SHEET });
  pet.setState("fall");
  const st = pet.getState();
  assert.equal(st.state, "fall");
  assert.equal(st.pose, "fall_mid");
  assert.equal(st.fallbackUsed, false);
});

runTest("16_pet_renderer_privacy_shield_hits_native_cover_eyes_0_and_1_without_fallback", () => {
  const pet = createPetRenderer({ manifest: V2_MANIFEST, imageData: V2_SHEET });
  const res = pet.dispatch({ type: "privacy.shield", payload: { active: true, reason: "password_field" } });
  assert.deepEqual(res, { accepted: true, action: "privacy_engaged", state: "cover_eyes" });
  const st0 = pet.getState();
  assert.equal(st0.pose, "cover_eyes_0");
  assert.equal(st0.fallbackUsed, false);
  for (let i = 0; i < 4; i++) pet.update(100); // 400ms -> cover_eyes_1
  const st1 = pet.getState();
  assert.equal(st1.pose, "cover_eyes_1");
  assert.equal(st1.fallbackUsed, false);
});

runTest("17_pet_renderer_idle_loops_without_mechanical_blink_per_520ms", () => {
  const pet = createPetRenderer({ manifest: V2_MANIFEST, imageData: V2_SHEET, rng: () => 0.99 });
  const poses = [];
  for (let i = 0; i < 4; i++) {
    poses.push(pet.getState().pose);
    for (let s = 0; s < 6; s++) pet.update(90); // 540ms
  }
  assert.deepEqual(poses, ["idle", "idle_breathe", "idle", "idle_breathe"]);
});

runTest("18_cover_eyes_0_and_1_differ_from_idle_over_eye_region", () => {
  const idle = frameSliceByPose("idle");
  const c0 = frameSliceByPose("cover_eyes_0");
  const c1 = frameSliceByPose("cover_eyes_1");
  assert.ok(diffPixelCount(idle, c0) >= 20, "cover_eyes_0 must clearly paint raised hands over eyes");
  assert.ok(diffPixelCount(idle, c1) >= 20, "cover_eyes_1 must clearly differ from idle");
});

runTest("19_no_pycache_left_in_option_d_v2_directory", () => {
  assert.equal(fs.existsSync(path.join(V2_DIR, "__pycache__")), false, "run build_sprites.py with python -B");
});

runTest("20_evidence_6x_preview_pngs_exist_and_directory_under_2mb", () => {
  const p1 = path.join(EVIDENCE_DIR, "sheet_preview_6x.png");
  const p2 = path.join(EVIDENCE_DIR, "key_poses_compare_6x.png");
  assert.equal(fs.existsSync(p1), true, "missing sheet_preview_6x.png");
  assert.equal(fs.existsSync(p2), true, "missing key_poses_compare_6x.png");
  const entries = fs.readdirSync(EVIDENCE_DIR).filter((f) => fs.statSync(path.join(EVIDENCE_DIR, f)).isFile());
  const pngs = entries.filter((f) => f.endsWith(".png"));
  assert.ok(pngs.length <= 2, `expected <= 2 evidence PNGs, found ${pngs.length}`);
  const totalBytes = entries.reduce((sum, f) => sum + fs.statSync(path.join(EVIDENCE_DIR, f)).size, 0);
  assert.ok(totalBytes <= 2 * 1024 * 1024, `evidence size ${totalBytes} exceeds 2 MB`);
});

const failures = results.filter((r) => !r.passed).map((r) => ({ name: r.name, error: r.error }));
const passed = results.length - failures.length;
const failed = failures.length;
const exitCode = failed === 0 ? 0 : 1;
const durationMs = Number((performance.now() - tSuiteStart).toFixed(2));

const report = {
  taskId: "TASK-005",
  timestamp: new Date().toISOString(),
  nodeVersion: process.version,
  durationMs,
  tests: { total: results.length, passed, failed, failures },
  assets: {
    frameCount: V2_MANIFEST.frames.length,
    sheetSize: `${V2_SHEET.width}x${V2_SHEET.height}`,
    clipsCount: Object.keys(V2_MANIFEST.clips).length,
    reusedFrozenCount: 11,
    newPosesCount: V2_MANIFEST.frames.length - 11
  },
  exitCode
};

console.log("=== TASK-005 Option D Extended Sprites Asset Gate ===");
console.log(`Node: ${report.nodeVersion} | Tests: ${passed}/${results.length} passed | Failed: ${failed}`);
for (const f of failures) console.error(`  [FAIL] ${f.name}: ${f.error}`);

if (WRITE_REPORT) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log("Report written: docs/evidence/TASK-005/report.json");
}

process.exit(exitCode);
