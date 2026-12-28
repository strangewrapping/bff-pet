import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import * as Barrel from "../../packages/pet-renderer/index.js";
import * as PhysicsMod from "../../packages/pet-renderer/physics.js";
import * as StateMachineMod from "../../packages/pet-renderer/state-machine.js";
import * as InteractionMod from "../../packages/pet-renderer/interaction.js";

const {
  AUTO_WALK_SPEED,
  DEFAULT_GRAVITY,
  DEFAULT_ZONE_REACTIONS,
  DRAG_THRESHOLD_PX,
  FALL_HIGH_HEIGHT_PX,
  FALL_HIGH_SPEED,
  FALL_MID_SPEED,
  FLOOR_LOAF_IDLE_MS,
  HIT_ZONES,
  MAX_DT_MS,
  MAX_THROW_SPEED,
  PET_STATES,
  STATE_PRIORITIES,
  WALL_ATTACH_MIN_VX,
  WALL_CLING_MAX_MS,
  WALL_CLING_TO_PEEK_MS,
  WALL_ENTER_MS,
  WALL_REATTACH_COOLDOWN_MS,
  WALL_SLIDE_SPEED,
  computeHitZones,
  createInteractivePet,
  createPetInteraction,
  createPetPhysics,
  createPetRenderer,
  createPetStateMachine,
  hitTestPet,
  parseSpriteManifest
} = Barrel;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const PKG_DIR = path.join(REPO_ROOT, "packages/pet-renderer");
const V2_MANIFEST_PATH = path.join(REPO_ROOT, "assets/sprites/option-d-v2/manifest.json");
const V1_MANIFEST_PATH = path.join(REPO_ROOT, "assets/sprites/option-d/manifest.json");
const SANDBOX_PKG_PATH = path.join(REPO_ROOT, "hosts/pet-sandbox/package.json");
const REPORT_PATH = path.join(REPO_ROOT, "docs/evidence/TASK-006/report.json");
const WRITE_REPORT = process.argv.includes("--write-report");

const tSuiteStart = performance.now();
const V2_MANIFEST = JSON.parse(fs.readFileSync(V2_MANIFEST_PATH, "utf8"));
const V1_MANIFEST = JSON.parse(fs.readFileSync(V1_MANIFEST_PATH, "utf8"));
const V2_ATLAS = parseSpriteManifest(V2_MANIFEST);
const V1_ATLAS = parseSpriteManifest(V1_MANIFEST);
const DEFAULT_BOUNDS = { left: 0, top: 0, right: 800, bottom: 600 };

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeMockCtx() {
  const calls = [];
  let rotated = false;
  return {
    imageSmoothingEnabled: true,
    calls,
    get rotated() { return rotated; },
    save() { calls.push("save"); },
    restore() { calls.push("restore"); },
    translate(x, y) { calls.push(["translate", x, y]); },
    scale(x, y) { calls.push(["scale", x, y]); },
    rotate() { rotated = true; calls.push("rotate"); },
    drawImage(...args) { calls.push(["drawImage", ...args.slice(1)]); }
  };
}

function rectCenter(r) {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

function rectsOverlap(a, b) {
  return a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(4));
}

function measureMaxFunctionLines(src) {
  const lines = src.split(/\r?\n/);
  let maxLen = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:export\s+)?function\s+\w+\s*\(/.test(lines[i].trim())) {
      let depth = 0;
      let started = false;
      for (let j = i; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === "{") { depth += 1; started = true; }
          else if (ch === "}") { depth -= 1; }
        }
        if (started && depth === 0) {
          maxLen = Math.max(maxLen, j - i + 1);
          break;
        }
      }
    }
  }
  return maxLen;
}

const results = [];
function runTest(name, fn) {
  try {
    fn();
    results.push({ name, passed: true, error: null });
  } catch (err) {
    results.push({ name, passed: false, error: err && err.stack ? err.stack : String(err) });
  }
}

runTest("01_unambiguous_max_dt_ms_reexport_and_constants", () => {
  assert.equal(MAX_DT_MS, 100);
  assert.equal(PhysicsMod.MAX_DT_MS, StateMachineMod.MAX_DT_MS);
  assert.equal(Barrel.MAX_DT_MS, PhysicsMod.MAX_DT_MS);
  assert.equal(DEFAULT_GRAVITY, 1800);
  assert.equal(WALL_REATTACH_COOLDOWN_MS, 280);
  assert.equal(FLOOR_LOAF_IDLE_MS, 12000);
  assert.equal(DRAG_THRESHOLD_PX, 6);
  assert.equal(Object.isFrozen(HIT_ZONES), true);
  assert.equal(Object.isFrozen(DEFAULT_ZONE_REACTIONS), true);
  assert.equal(InteractionMod.HIT_ZONES, HIT_ZONES);
});

runTest("02_all_17_states_registered_and_priority_order", () => {
  const keys = Object.values(PET_STATES);
  assert.equal(keys.length, 17);
  for (const s of ["fall_low", "fall_mid", "fall_high", "land", "wall_cling", "wall_enter", "wall_peek", "floor_loaf"]) {
    assert.ok(keys.includes(s), `missing state ${s}`);
  }
  assert.ok(STATE_PRIORITIES.cover_eyes > STATE_PRIORITIES.drag);
  assert.ok(STATE_PRIORITIES.drag > STATE_PRIORITIES.wall_cling);
  assert.equal(STATE_PRIORITIES.wall_cling, STATE_PRIORITIES.wall_enter);
  assert.equal(STATE_PRIORITIES.wall_cling, STATE_PRIORITIES.wall_peek);
  assert.ok(STATE_PRIORITIES.wall_cling > STATE_PRIORITIES.fall_high);
  assert.ok(STATE_PRIORITIES.fall_high > STATE_PRIORITIES.fall_mid);
  assert.equal(STATE_PRIORITIES.fall_mid, STATE_PRIORITIES.fall_low);
  assert.ok(STATE_PRIORITIES.fall_low > STATE_PRIORITIES.land);
  assert.ok(STATE_PRIORITIES.land > STATE_PRIORITIES.happy);
  assert.ok(STATE_PRIORITIES.happy > STATE_PRIORITIES.walk);
  assert.ok(STATE_PRIORITIES.walk > STATE_PRIORITIES.floor_loaf);
  assert.equal(STATE_PRIORITIES.floor_loaf, STATE_PRIORITIES.sleep);
  assert.ok(STATE_PRIORITIES.floor_loaf > STATE_PRIORITIES.idle);
});

runTest("03_v2_30_frame_native_new_states_and_auto_transitions", () => {
  const sm = createPetStateMachine(V2_ATLAS, { rng: makePrng(1) });
  for (const st of ["fall_low", "fall_mid", "fall_high", "wall_cling", "wall_peek", "floor_loaf", "cover_eyes"]) {
    sm.setState(st, { force: true });
    const snap = sm.getState();
    assert.equal(snap.state, st);
    assert.equal(snap.fallbackUsed, false, `${st} should not use fallback on v2`);
  }
  sm.setState("wall_enter", { force: true });
  assert.equal(sm.getState().pose, "wall_enter");
  assert.equal(sm.getState().fallbackUsed, false);
  for (let i = 0; i < 3; i++) sm.update(90);
  assert.equal(sm.getState().state, "wall_peek", "wall_enter must auto-transition to wall_peek");
  sm.setState("land", { force: true });
  assert.equal(sm.getState().pose, "land_squash");
  assert.equal(sm.getState().fallbackUsed, false);
  sm.update(80);
  sm.update(80);
  assert.equal(sm.getState().state, "idle", "land must auto-return to idle after clip ends");
});

runTest("04_v1_15_frame_frozen_fallback_chains_safe", () => {
  const sm = createPetStateMachine(V1_ATLAS, { rng: makePrng(2) });
  const expected = [
    ["fall_low", "fall"],
    ["fall_mid", "fall"],
    ["fall_high", "fall"],
    ["land", "idle"],
    ["wall_cling", "idle"],
    ["wall_enter", "idle"],
    ["wall_peek", "idle"],
    ["floor_loaf", "sleep_0"],
    ["cover_eyes", "sleep_0"]
  ];
  for (const [state, pose] of expected) {
    sm.setState(state, { force: true });
    const snap = sm.getState();
    assert.equal(snap.state, state);
    assert.equal(snap.pose, pose, `${state} fallback pose mismatch`);
    assert.equal(snap.fallbackUsed, true, `${state} must flag fallbackUsed on v1`);
  }
});

runTest("05_floor_loaf_is_persistent_across_privacy_shield", () => {
  const sm = createPetStateMachine(V2_ATLAS, { rng: makePrng(3), privacyDebounceMs: 300 });
  sm.setState("floor_loaf");
  sm.dispatch({ type: "privacy.shield", active: true, reason: "password_field" });
  assert.equal(sm.getState().state, "cover_eyes");
  assert.equal(sm.getState().privacyShield.resumeState, "floor_loaf");
  sm.dispatch({ type: "privacy.shield", active: false });
  sm.update(100);
  sm.update(100);
  sm.update(100);
  assert.equal(sm.getState().state, "floor_loaf");
});

runTest("06_physics_wall_offset_formula_and_scale_sync", () => {
  const pet = createInteractivePet({
    manifest: V2_MANIFEST,
    bounds: { left: 0, top: 0, right: 800, bottom: 600 },
    x: 9999,
    y: 600,
    scale: 6
  });
  // wall_cling maxX = 31, anchorX = 20 => (31 + 1 - 20) * 6 = 72
  assert.equal(pet.getState().physics.metrics.wallEdgeOffsetPx, 72);
  assert.equal(pet.getState().x, 800 - 72);
  pet.setPosition(-500, 600);
  assert.equal(pet.getState().x, 72);
  pet.setScale(10);
  assert.equal(pet.getState().physics.metrics.wallEdgeOffsetPx, 120);
  assert.equal(pet.getState().x, 120, "setScale must sync wall offset and re-clamp x");
});

runTest("07_physics_narrow_bounds_and_large_scale_midpoint_fallback", () => {
  const phy = createPetPhysics({
    bounds: { left: 100, top: 50, right: 200, bottom: 120 },
    metrics: { wallEdgeOffsetPx: 144, headClearancePx: 200 },
    x: 10,
    y: 10
  });
  assert.equal(phy.getState().x, 150);
  assert.equal(phy.getState().y, 85);
  phy.step(50);
  assert.equal(Number.isFinite(phy.getState().x), true);
  assert.equal(Number.isFinite(phy.getState().y), true);
});

runTest("08_physics_drag_ema_velocity_clamp_and_drag_swing", () => {
  const phy = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 200, y: 500 });
  phy.beginDrag(200, 500);
  assert.equal(phy.getState().mode, "drag");
  const s1 = phy.moveDrag(240, 480, 16);
  assert.ok(s1.vx > 0 && s1.vx <= MAX_THROW_SPEED);
  assert.ok(s1.vy < 0 && s1.vy >= -MAX_THROW_SPEED);
  assert.ok(s1.dragSwing >= -1 && s1.dragSwing <= 1 && s1.dragSwing > 0);
  // Extreme flick clamps within MAX_THROW_SPEED and dragSwing <= 1
  const s2 = phy.moveDrag(790, 50, 1);
  assert.ok(Math.abs(s2.vx) <= MAX_THROW_SPEED);
  assert.ok(Math.abs(s2.vy) <= MAX_THROW_SPEED);
  assert.ok(s2.dragSwing >= -1 && s2.dragSwing <= 1);
  // Holding still decays dragSwing smoothly
  const before = s2.dragSwing;
  phy.step(100);
  assert.ok(Math.abs(phy.getState().dragSwing) < Math.abs(before));
});

runTest("09_physics_cancel_drag_zeroes_velocity_without_fling", () => {
  const phy = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 400, y: 300 });
  phy.beginDrag(400, 300);
  phy.moveDrag(520, 220, 16);
  assert.ok(Math.abs(phy.getState().vx) > 100);
  const cancelled = phy.cancelDrag();
  assert.equal(cancelled.vx, 0);
  assert.equal(cancelled.vy, 0);
  assert.equal(cancelled.dragSwing, 0);
  assert.equal(cancelled.mode, "air");
  assert.equal(cancelled.suggestedState, "fall_low");
});

runTest("10_physics_upward_throw_jump_then_graded_fall_then_land", () => {
  const phy = createPetPhysics({ bounds: { left: 0, top: 0, right: 800, bottom: 700 }, x: 400, y: 650 });
  phy.applyImpulse(0, -1000);
  assert.equal(phy.getState().suggestedState, "jump");
  const seen = new Set([phy.getState().suggestedState]);
  let landed = false;
  for (let i = 0; i < 120; i++) {
    const s = phy.step(20);
    seen.add(s.suggestedState);
    if (s.justLanded) {
      landed = true;
      assert.equal(s.suggestedState, "land");
      assert.equal(s.vy, 0);
      assert.equal(s.y, 700);
      break;
    }
  }
  assert.equal(landed, true);
  assert.equal(seen.has("jump"), true);
  assert.equal(seen.has("fall_low"), true);
  assert.equal(seen.has("fall_mid"), true);
  assert.equal(seen.has("fall_high"), true);
});

runTest("11_physics_fall_high_triggered_by_drop_height_or_speed", () => {
  const phy = createPetPhysics({
    bounds: { left: 0, top: 0, right: 800, bottom: 900 },
    x: 400,
    y: 50,
    gravity: 600
  });
  let hitHigh = false;
  for (let i = 0; i < 80; i++) {
    const s = phy.step(25);
    if (s.dropHeight >= FALL_HIGH_HEIGHT_PX && s.vy < FALL_HIGH_SPEED) {
      assert.equal(s.suggestedState, "fall_high");
      hitHigh = true;
      break;
    }
  }
  assert.equal(hitHigh, true);
  assert.ok(FALL_MID_SPEED < FALL_HIGH_SPEED);
});

runTest("12_physics_right_wall_cling_and_slide", () => {
  const phy = createPetPhysics({
    bounds: { left: 0, top: 0, right: 800, bottom: 700 },
    metrics: { wallEdgeOffsetPx: 72, headClearancePx: 156 },
    x: 680,
    y: 250
  });
  phy.applyImpulse(WALL_ATTACH_MIN_VX + 200, -40);
  let attached = null;
  for (let i = 0; i < 30; i++) {
    const s = phy.step(20);
    if (s.mode === "wall_cling") { attached = s; break; }
  }
  assert.ok(attached, "must attach to right wall");
  assert.equal(attached.wallSide, "right");
  assert.equal(attached.facing, "right");
  assert.equal(attached.x, 800 - 72);
  assert.equal(attached.vx, 0);
  const y0 = attached.y;
  const afterSlide = phy.step(100);
  assert.equal(afterSlide.mode, "wall_cling");
  assert.ok(Math.abs((afterSlide.y - y0) - WALL_SLIDE_SPEED * 0.1) < 0.01);
});

runTest("13_physics_left_wall_cling_symmetric", () => {
  const phy = createPetPhysics({
    bounds: { left: 0, top: 0, right: 800, bottom: 700 },
    metrics: { wallEdgeOffsetPx: 72, headClearancePx: 156 },
    x: 120,
    y: 250
  });
  phy.applyImpulse(-(WALL_ATTACH_MIN_VX + 200), -40);
  let attached = null;
  for (let i = 0; i < 30; i++) {
    const s = phy.step(20);
    if (s.mode === "wall_cling") { attached = s; break; }
  }
  assert.ok(attached, "must attach to left wall");
  assert.equal(attached.wallSide, "left");
  assert.equal(attached.facing, "left");
  assert.equal(attached.x, 72);
});

runTest("14_physics_wall_cling_detach_cooldown_prevents_reattach_loop", () => {
  const phy = createPetPhysics({
    bounds: { left: 0, top: 0, right: 800, bottom: 2000 },
    metrics: { wallEdgeOffsetPx: 72, headClearancePx: 156 },
    x: 700,
    y: 200
  });
  phy.applyImpulse(400, 0);
  for (let i = 0; i < 15 && phy.getState().mode !== "wall_cling"; i++) phy.step(20);
  assert.equal(phy.getState().mode, "wall_cling");
  const steps = Math.ceil(WALL_CLING_MAX_MS / 100);
  for (let i = 0; i < steps; i++) phy.step(100);
  const detached = phy.getState();
  assert.equal(detached.mode, "air");
  assert.equal(detached.wallSide, null);
  assert.ok(detached.wallCooldownMs > 0);
  assert.ok(detached.vx < 0, "detaching from right wall pushes left");
  // Even if pushed back toward right wall during cooldown, cannot immediately re-stick.
  phy.applyImpulse(500, 0);
  const next = phy.step(20);
  assert.notEqual(next.mode, "wall_cling");
});

runTest("15_physics_wall_cling_slides_into_ground_land", () => {
  const phy = createPetPhysics({
    bounds: { left: 0, top: 0, right: 800, bottom: 300 },
    metrics: { wallEdgeOffsetPx: 72, headClearancePx: 100 },
    x: 700,
    y: 280
  });
  phy.applyImpulse(400, 0);
  for (let i = 0; i < 10 && phy.getState().mode !== "wall_cling"; i++) phy.step(10);
  assert.equal(phy.getState().mode, "wall_cling");
  let landed = false;
  for (let i = 0; i < 20; i++) {
    const s = phy.step(50);
    if (s.justLanded) { landed = true; break; }
  }
  assert.equal(landed, true);
  assert.equal(phy.getState().mode, "ground");
});

runTest("16_physics_idle_floor_loaf_and_auto_wander_wall_bounce", () => {
  const phy = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 400, y: 600, autoWander: false });
  for (let i = 0; i < Math.ceil(FLOOR_LOAF_IDLE_MS / 100); i++) phy.step(100);
  assert.equal(phy.getState().suggestedState, "floor_loaf");

  const wander = createPetPhysics({
    bounds: { left: 0, top: 0, right: 260, bottom: 600 },
    metrics: { wallEdgeOffsetPx: 72, headClearancePx: 100 },
    x: 130,
    y: 600,
    autoWander: true,
    rng: makePrng(42)
  });
  const facings = new Set();
  let walked = false;
  for (let i = 0; i < 120; i++) {
    const s = wander.step(100);
    if (s.suggestedState === "walk") {
      walked = true;
      assert.equal(Math.abs(s.vx), AUTO_WALK_SPEED);
      facings.add(s.facing);
    }
  }
  assert.equal(walked, true);
  assert.equal(facings.size, 2, "autoWander should reverse direction at walls");
});

runTest("17_physics_dt_clamping_and_zero_dt_noop", () => {
  const phy = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 400, y: 200 });
  const before = phy.getState();
  assert.deepEqual(phy.step(0), before);
  assert.deepEqual(phy.step(-15), before);
  const a = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 400, y: 200 });
  const b = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 400, y: 200 });
  assert.deepEqual(a.step(9999), b.step(MAX_DT_MS));
});

runTest("18_hit_zones_strictly_disjoint_on_idle_floor_loaf_and_happy", () => {
  for (const pose of ["idle", "floor_loaf_0", "happy"]) {
    const idx = V2_ATLAS.poseToIndex[pose];
    for (const facing of ["right", "left"]) {
      const z = computeHitZones(V2_ATLAS, idx, { x: 400, y: 500, scale: 6, facing });
      assert.ok(z.head.width > 0 && z.head.height > 0);
      assert.ok(z.body.width > 0 && z.body.height > 0);
      assert.ok(z.tail.width > 0 && z.tail.height > 0);
      assert.equal(rectsOverlap(z.head, z.body), false, `${pose} ${facing} head/body overlap`);
      assert.equal(rectsOverlap(z.head, z.tail), false, `${pose} ${facing} head/tail overlap`);
      assert.equal(rectsOverlap(z.body, z.tail), false, `${pose} ${facing} body/tail overlap`);
    }
  }
});

runTest("19_hit_zones_exact_mirroring_around_anchor_x", () => {
  const idx = V2_ATLAS.poseToIndex.idle;
  const ax = 400;
  const zr = computeHitZones(V2_ATLAS, idx, { x: ax, y: 500, scale: 6, facing: "right" });
  const zl = computeHitZones(V2_ATLAS, idx, { x: ax, y: 500, scale: 6, facing: "left" });
  // When facing right, tail is left of body; when facing left, tail is right of body.
  assert.ok(zr.tail.right <= zr.body.x);
  assert.ok(zl.body.right <= zl.tail.x);
  // Mirror symmetry around anchorX: leftRect.x + rightRect.right === 2 * ax
  assert.equal(zr.tail.x + zl.tail.right, ax * 2);
  assert.equal(zr.body.x + zl.body.right, ax * 2);
  assert.equal(zr.head.x + zl.head.right, ax * 2);
  assert.equal(zr.head.y, zl.head.y);
});

runTest("20_hit_test_pet_accuracy_and_outside_null", () => {
  const idx = V2_ATLAS.poseToIndex.idle;
  const z = computeHitZones(V2_ATLAS, idx, { x: 300, y: 400, scale: 6, facing: "right" });
  assert.equal(hitTestPet(rectCenter(z.head), z), "head");
  assert.equal(hitTestPet(rectCenter(z.body), z), "body");
  assert.equal(hitTestPet(rectCenter(z.tail), z), "tail");
  assert.equal(hitTestPet({ x: z.bounds.x - 5, y: z.bounds.y - 5 }, z), null);
  assert.equal(hitTestPet({ x: z.bounds.right + 1, y: z.bounds.bottom + 1 }, z), null);
});

runTest("21_interaction_tap_vs_drag_threshold_classifier", () => {
  const idx = V2_ATLAS.poseToIndex.idle;
  const z = computeHitZones(V2_ATLAS, idx, { x: 300, y: 400, scale: 6, facing: "right" });
  const inter = createPetInteraction();
  const cHead = rectCenter(z.head);
  assert.equal(inter.pointerDown(cHead.x, cHead.y, z).zone, "head");
  assert.equal(inter.pointerMove(cHead.x + 3, cHead.y + 2).type, "none");
  const tap = inter.pointerUp(cHead.x + 3, cHead.y + 2);
  assert.equal(tap.type, "tap");
  assert.equal(tap.zone, "head");
  assert.equal(tap.reaction, "happy");

  const cBody = rectCenter(z.body);
  inter.pointerDown(cBody.x, cBody.y, z);
  const ds = inter.pointerMove(cBody.x + DRAG_THRESHOLD_PX, cBody.y);
  assert.equal(ds.type, "drag_start");
  assert.equal(inter.pointerMove(cBody.x + 20, cBody.y - 10).type, "drag_move");
  assert.equal(inter.pointerUp(cBody.x + 20, cBody.y - 10).type, "drag_end");
});

runTest("22_interaction_privacy_lock_blocks_and_cancels", () => {
  const idx = V2_ATLAS.poseToIndex.idle;
  const z = computeHitZones(V2_ATLAS, idx, { x: 300, y: 400, scale: 6, facing: "right" });
  const inter = createPetInteraction();
  const c = rectCenter(z.head);
  inter.pointerDown(c.x, c.y, z);
  const lockRes = inter.setPrivacyLocked(true);
  assert.equal(lockRes.privacyLocked, true);
  assert.equal(lockRes.cancelled, true);
  assert.equal(inter.getState().active, false);
  assert.equal(inter.pointerDown(c.x, c.y, z).type, "blocked_privacy");
  assert.equal(inter.pointerMove(c.x + 10, c.y).type, "blocked_privacy");
  assert.equal(inter.pointerUp(c.x + 10, c.y).type, "blocked_privacy");
});

runTest("23_interactive_pet_tap_head_body_tail_reactions", () => {
  const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 400, y: 600, rng: makePrng(9) });
  // Head -> happy
  let z = pet.getHitZones();
  let p = rectCenter(z.head);
  pet.pointerDown(p.x, p.y);
  let ev = pet.pointerUp(p.x, p.y);
  assert.equal(ev.type, "tap");
  assert.equal(pet.getState().state, "happy");

  // Body -> jump + upward vy
  pet.setPosition(400, 600);
  pet.setState("idle");
  z = pet.getHitZones();
  p = rectCenter(z.body);
  pet.pointerDown(p.x, p.y);
  ev = pet.pointerUp(p.x, p.y);
  assert.equal(ev.reaction, "jump");
  assert.equal(pet.getState().state, "jump");
  assert.ok(pet.getState().physics.vy < 0);

  // Tail -> dash + horizontal vx
  pet.setPosition(400, 600);
  pet.setState("idle");
  z = pet.getHitZones();
  p = rectCenter(z.tail);
  pet.pointerDown(p.x, p.y);
  ev = pet.pointerUp(p.x, p.y);
  assert.equal(ev.reaction, "dash");
  assert.equal(pet.getState().state, "dash");
  assert.ok(pet.getState().physics.vx !== 0);
});

runTest("24_interactive_pet_drag_throw_into_wall_cling", () => {
  const pet = createInteractivePet({
    manifest: V2_MANIFEST,
    bounds: { left: 0, top: 0, right: 800, bottom: 700 },
    x: 500,
    y: 500,
    scale: 6,
    rng: makePrng(11)
  });
  const z = pet.getHitZones();
  const c = rectCenter(z.body);
  pet.pointerDown(c.x, c.y);
  assert.equal(pet.pointerMove(c.x + 12, c.y - 20, 16).type, "drag_start");
  assert.equal(pet.getState().state, "drag");
  pet.pointerMove(c.x + 60, c.y - 60, 16);
  pet.pointerMove(c.x + 130, c.y - 100, 16);
  assert.equal(pet.pointerUp(c.x + 130, c.y - 100).type, "drag_end");
  let sawWallCling = false;
  for (let i = 0; i < 60; i++) {
    const s = pet.update(20);
    if (s.state === "wall_cling") {
      sawWallCling = true;
      assert.equal(s.facing, "right");
      assert.equal(s.x, 800 - 72);
      break;
    }
  }
  assert.equal(sawWallCling, true);
});

runTest("25_privacy_shield_interrupts_active_drag_zero_fling", () => {
  const pet = createInteractivePet({
    manifest: V2_MANIFEST,
    bounds: DEFAULT_BOUNDS,
    x: 400,
    y: 450,
    scale: 6,
    rng: makePrng(12)
  });
  const c = rectCenter(pet.getHitZones().body);
  pet.pointerDown(c.x, c.y);
  pet.pointerMove(c.x + 20, c.y - 30, 16);
  pet.pointerMove(c.x + 90, c.y - 80, 16);
  assert.equal(pet.getState().state, "drag");
  assert.ok(Math.abs(pet.getState().physics.vx) > 100);

  const res = pet.dispatch({ type: "privacy.shield", active: true, reason: "password_field" });
  assert.equal(res.accepted, true);
  const after = pet.getState();
  assert.equal(after.state, "cover_eyes");
  assert.equal(after.fallbackUsed, false);
  assert.equal(after.interaction.dragging, false);
  assert.equal(after.interaction.privacyLocked, true);
  assert.equal(after.physics.vx, 0, "privacy interrupt must not fling horizontally");
  assert.equal(after.physics.vy, 0, "privacy interrupt must not fling vertically");
  assert.notEqual(after.physics.mode, "drag");

  // Further pointer and impulse calls are blocked while privacy shield is active.
  assert.equal(pet.pointerMove(c.x + 150, c.y - 120, 16).type, "blocked_privacy");
  pet.applyImpulse(800, -800);
  assert.equal(pet.getState().physics.vx, 0);
  assert.equal(pet.getState().state, "cover_eyes");
});

runTest("26_privacy_shield_suppresses_auto_wander_and_recovers_after_300ms", () => {
  const pet = createInteractivePet({
    manifest: V2_MANIFEST,
    bounds: DEFAULT_BOUNDS,
    x: 400,
    y: 600,
    autoWander: true,
    rng: makePrng(13)
  });
  pet.dispatch({ type: "privacy.shield", active: true, reason: "manual" });
  const x0 = pet.getState().x;
  for (let i = 0; i < 20; i++) {
    const s = pet.update(100);
    assert.equal(s.state, "cover_eyes");
    assert.equal(s.x, x0, "autoWander must stay suppressed under privacy shield");
  }
  pet.dispatch({ type: "privacy.shield", active: false });
  pet.update(100);
  pet.update(100);
  assert.equal(pet.getState().state, "cover_eyes", "still locked during 300ms debounce");
  pet.update(100);
  assert.equal(pet.getState().state, "idle");
  assert.equal(pet.getState().interaction.privacyLocked, false);
});

runTest("27_interactive_pet_public_api_17_methods_and_legacy_compat", () => {
  const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS });
  const expectedMethods = [
    "update", "render", "pointerDown", "pointerMove", "pointerUp", "cancelPointer",
    "dispatch", "setState", "setFacing", "setPosition", "setScale", "setBounds",
    "setAutoWander", "applyImpulse", "getHitZones", "getHeadAnchor", "getState"
  ];
  assert.equal(Object.isFrozen(pet), true);
  for (const m of expectedMethods) {
    assert.equal(typeof pet[m], "function", `missing method ${m}`);
  }
  const legacy = createPetRenderer({ manifest: V1_MANIFEST, x: 100, y: 200 });
  assert.equal(legacy.getState().state, "idle");
});

runTest("28_render_pixel_crisp_zero_rotation_during_drag", () => {
  const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 350, y: 400 });
  const c = rectCenter(pet.getHitZones().body);
  pet.pointerDown(c.x, c.y);
  pet.pointerMove(c.x + 40, c.y - 10, 16);
  const ctx = makeMockCtx();
  pet.render(ctx, { width: 936, height: 34 });
  assert.equal(ctx.imageSmoothingEnabled, false);
  assert.equal(ctx.rotated, false, "Option D sprites must never be rotated");
  assert.ok(ctx.calls.some((item) => Array.isArray(item) && item[0] === "drawImage"));
});

runTest("29_invalid_arguments_throw_type_and_range_errors", () => {
  assert.throws(() => createPetPhysics(null), TypeError);
  assert.throws(() => createPetPhysics({ bounds: null }), TypeError);
  assert.throws(() => createPetPhysics({ bounds: { left: 100, top: 0, right: 100, bottom: 200 } }), RangeError);
  assert.throws(() => createPetPhysics({ bounds: { left: 0, top: 200, right: 100, bottom: 100 } }), RangeError);
  assert.throws(() => createPetPhysics({ bounds: DEFAULT_BOUNDS, gravity: 0 }), RangeError);
  assert.throws(() => createPetPhysics({ bounds: DEFAULT_BOUNDS, facing: "up" }), RangeError);
  assert.throws(() => createPetPhysics({ bounds: DEFAULT_BOUNDS, metrics: { wallEdgeOffsetPx: -1 } }), RangeError);
  const phy = createPetPhysics({ bounds: DEFAULT_BOUNDS });
  assert.throws(() => phy.step(Number.NaN), RangeError);
  assert.throws(() => phy.moveDrag(10, 10, 0), RangeError);
  assert.throws(() => phy.applyImpulse("fast", 0), TypeError);

  assert.throws(() => createPetInteraction({ dragThresholdPx: -2 }), RangeError);
  assert.throws(() => createPetInteraction({ privacyLocked: "yes" }), TypeError);
  assert.throws(() => createPetInteraction().setPrivacyLocked(1), TypeError);
  assert.throws(() => hitTestPet(null, {}), TypeError);
  assert.throws(() => createInteractivePet(null), TypeError);
});

runTest("30_package_exports_and_sandbox_package_json_contracts", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, "package.json"), "utf8"));
  assert.equal(pkg.exports["."], "./index.js");
  assert.equal(pkg.exports["./atlas"], "./atlas.js");
  assert.equal(pkg.exports["./state-machine"], "./state-machine.js");
  assert.equal(pkg.exports["./renderer"], "./renderer.js");
  assert.equal(pkg.exports["./physics"], "./physics.js");
  assert.equal(pkg.exports["./interaction"], "./interaction.js");

  const sbPkg = JSON.parse(fs.readFileSync(SANDBOX_PKG_PATH, "utf8"));
  assert.equal(sbPkg.private, true);
  assert.equal(sbPkg.type, "module");
});

runTest("31_zero_node_io_dom_line_and_function_size_redlines", () => {
  const files = ["atlas.js", "state-machine.js", "renderer.js", "physics.js", "interaction.js", "index.js"];
  for (const name of files) {
    const src = fs.readFileSync(path.join(PKG_DIR, name), "utf8");
    assert.equal(src.includes("node:"), false, `${name} must not reference node:*`);
    assert.equal(/\b(window|document)\b/.test(src), false, `${name} must not reference window/document`);
    assert.equal(src.charCodeAt(0) === 0xfeff, false, `${name} must not have UTF-8 BOM`);
    assert.equal(src.includes("\r\n"), false, `${name} must use LF line endings`);
    const lines = src.trimEnd().split("\n");
    assert.ok(lines.length <= 350, `${name} has ${lines.length} lines (> 350)`);
    const maxFn = measureMaxFunctionLines(src);
    assert.ok(maxFn <= 50, `${name} max function is ${maxFn} lines (> 50)`);
  }
});

runTest("32_deterministic_reproducibility_interactive_pet", () => {
  const a = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 320, y: 600, autoWander: true, rng: makePrng(2026) });
  const b = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 320, y: 600, autoWander: true, rng: makePrng(2026) });
  a.applyImpulse(350, -500);
  b.applyImpulse(350, -500);
  for (let i = 0; i < 120; i++) {
    a.update(20);
    b.update(20);
  }
  assert.deepEqual(a.getState(), b.getState());
});

runTest("33_cancel_pointer_clears_drag_and_interaction_state", () => {
  const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 400, y: 400 });
  const c = rectCenter(pet.getHitZones().body);
  pet.pointerDown(c.x, c.y);
  pet.pointerMove(c.x + 15, c.y - 15, 16);
  assert.equal(pet.getState().interaction.dragging, true);
  const res = pet.cancelPointer();
  assert.equal(res.type, "cancelled");
  assert.equal(pet.getState().interaction.dragging, false);
  assert.equal(pet.getState().physics.vx, 0);
  assert.equal(pet.getState().physics.vy, 0);
});

runTest("34_idle_to_floor_loaf_full_interactive_flow", () => {
  const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 400, y: 600, autoWander: false, rng: makePrng(99) });
  for (let i = 0; i < Math.ceil(FLOOR_LOAF_IDLE_MS / 100); i++) pet.update(100);
  const s = pet.getState();
  assert.equal(s.state, "floor_loaf");
  assert.equal(s.fallbackUsed, false);
  assert.ok(s.pose.startsWith("floor_loaf_"));
});

runTest("35_wall_cling_progresses_into_wall_enter_then_wall_peek", () => {
  const pet = createInteractivePet({
    manifest: V2_MANIFEST,
    bounds: { left: 0, top: 0, right: 1200, bottom: 900 },
    x: 900,
    y: 350,
    scale: 6,
    rng: makePrng(77)
  });
  pet.applyImpulse(900, -180);
  const seen = new Set();
  for (let i = 0; i < 220; i++) {
    const s = pet.update(20);
    seen.add(s.state);
    if (s.state === "wall_peek") {
      assert.equal(s.fallbackUsed, false);
      assert.equal(s.physics.vy, 0, "wall_peek must hold steady on wall without sliding");
      assert.equal(s.x, 1200 - 72);
    }
  }
  assert.equal(seen.has("wall_cling"), true);
  assert.equal(seen.has("wall_enter"), true);
  assert.equal(seen.has("wall_peek"), true);
  assert.ok(WALL_CLING_TO_PEEK_MS > 0 && WALL_ENTER_MS > 0);
});

runTest("36_scale_adaptive_walk_speed_and_full_4_tier_fall_at_2x_6x_10x", () => {
  const bounds = { left: 24, top: 38, right: 1500, bottom: 760 };
  const speeds = [];
  for (const scale of [2, 6, 10]) {
    const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds, scale, rng: makePrng(55) });
    const m = pet.getState().physics.metrics;
    speeds.push(pet.getState().physics.effectiveWalkSpeed);
    pet.setPosition(700, bounds.top + m.headClearancePx);
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const s = pet.update(16.67);
      seen.add(s.state);
      if (s.physics.justLanded) break;
    }
    assert.equal(seen.has("fall_low"), true, `scale=${scale} missing fall_low`);
    assert.equal(seen.has("fall_mid"), true, `scale=${scale} missing fall_mid`);
    assert.equal(seen.has("fall_high"), true, `scale=${scale} missing fall_high`);
    assert.equal(seen.has("land"), true, `scale=${scale} missing land`);
  }
  assert.ok(speeds[0] < speeds[1] && speeds[1] < speeds[2], `walk speed must scale with size: ${speeds}`);
});

runTest("37_drag_hold_decays_velocity_for_clean_vertical_drop", () => {
  const phy = createPetPhysics({ bounds: DEFAULT_BOUNDS, x: 400, y: 500, metrics: { wallEdgeOffsetPx: 72, headClearancePx: 156, scale: 6 } });
  phy.beginDrag(400, 500);
  phy.moveDrag(400, 220, 16);
  assert.ok(phy.getState().vy < -200);
  // Pause holding at top for 300ms before releasing
  for (let i = 0; i < 6; i++) phy.step(50);
  assert.ok(Math.abs(phy.getState().vy) < 40, `held drag vy should decay, got ${phy.getState().vy}`);
  const released = phy.endDrag();
  assert.equal(released.suggestedState, "fall_low", "clean drop from hold should enter fall_low not upward jump");
});

runTest("38_skip_physics_manual_preview_advances_animation_without_overwrite", () => {
  const pet = createInteractivePet({ manifest: V2_MANIFEST, bounds: DEFAULT_BOUNDS, x: 400, y: 600 });
  pet.setState("wall_peek", { force: true });
  const p0 = pet.getState().pose;
  for (let i = 0; i < 6; i++) pet.update(100, { skipPhysics: true });
  const after = pet.getState();
  assert.equal(after.state, "wall_peek");
  assert.notEqual(after.pose, p0, "skipPhysics must still advance clip frames");
});

function runBenchmark() {
  const pet = createInteractivePet({
    manifest: V2_MANIFEST,
    bounds: DEFAULT_BOUNDS,
    x: 400,
    y: 600,
    scale: 6,
    autoWander: true,
    rng: makePrng(20261227)
  });
  const ctx = makeMockCtx();
  const img = { width: 1080, height: 34 };
  for (let i = 0; i < 50; i++) {
    pet.update(16.67);
    pet.render(ctx, img);
  }
  const samples = [];
  for (let i = 0; i < 1000; i++) {
    if (i % 200 === 0) pet.applyImpulse(i % 400 === 0 ? 420 : -420, -480);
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

runTest("39_benchmark_1000_frames_physics_state_render_sla", () => {
  assert.ok(bench.p95Ms < 1.0, `P95 ${bench.p95Ms}ms >= 1.0ms`);
});

const failures = results.filter((r) => !r.passed).map((r) => ({ name: r.name, error: r.error }));
const passed = results.length - failures.length;
const failed = failures.length;
const exitCode = failed === 0 ? 0 : 1;
const durationMs = Number((performance.now() - tSuiteStart).toFixed(2));

const report = {
  taskId: "TASK-006",
  timestamp: new Date().toISOString(),
  nodeVersion: process.version,
  durationMs,
  tests: { total: results.length, passed, failed, failures },
  benchmarks: { updateAndRender1000Frames: bench },
  exitCode
};

if (WRITE_REPORT) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

console.log("=== TASK-006 Pet Physics, Interaction & Sandbox Unit Gate ===");
console.log(`Node: ${process.version} | Tests: ${passed}/${results.length} passed | Failed: ${failed}`);
console.log(`Bench 1000-frames physics+state+render: P50=${bench.p50Ms}ms P95=${bench.p95Ms}ms Max=${bench.maxMs}ms (< 1ms)`);
if (WRITE_REPORT) console.log(`Report written: ${path.relative(REPO_ROOT, REPORT_PATH).replace(/\\/g, "/")}`);
if (failed > 0) {
  for (const f of failures) console.error(`FAIL ${f.name}: ${f.error}`);
}
process.exit(exitCode);
