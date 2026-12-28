/**
 * Offline interactive sandbox for @bff-pet/pet-renderer (TASK-006).
 * Zero CDN native ESM harness supporting 30-frame Option D v2 and 15-frame frozen fallback,
 * scale-aware drag/throw, wall cling -> wall_enter -> wall_peek, slow-mo, and manual preview.
 */

import { MAX_THROW_SPEED, PET_STATES, createInteractivePet } from "../../packages/pet-renderer/index.js";

const ATLAS_CONFIGS = {
  v2: {
    label: "Option D v2 · 30 帧",
    manifestUrl: "../../assets/sprites/option-d-v2/manifest.json",
    sheetUrl: "../../assets/sprites/option-d-v2/whale_maid_v2_sheet.png"
  },
  v1: {
    label: "Option D 冻结原版 · 15 帧（回退）",
    manifestUrl: "../../assets/sprites/option-d/manifest.json",
    sheetUrl: "../../assets/sprites/option-d/whale_maid_sheet.png"
  }
};

const BG_MODES = [
  { cls: "bg-dark", label: "背景：深空暗板" },
  { cls: "bg-light", label: "背景：浅色纸面" },
  { cls: "bg-checker", label: "背景：透明棋盘" }
];

const STAGE_PAD_X = 24;
const STAGE_PAD_TOP = 38;
const STAGE_PAD_BOTTOM = 24;

const el = {
  stageWrap: document.getElementById("stage-wrap"),
  canvas: document.getElementById("pet-stage"),
  atlasBadge: document.getElementById("atlas-badge"),
  btnV2: document.getElementById("btn-atlas-v2"),
  btnV1: document.getElementById("btn-atlas-v1"),
  btnBg: document.getElementById("btn-bg-cycle"),
  chkPrivacy: document.getElementById("chk-privacy"),
  chkWander: document.getElementById("chk-wander"),
  chkDebug: document.getElementById("chk-debug"),
  chkSlowmo: document.getElementById("chk-slowmo"),
  rangeScale: document.getElementById("range-scale"),
  scaleVal: document.getElementById("scale-val"),
  btnThrowRight: document.getElementById("btn-throw-right"),
  btnThrowLeft: document.getElementById("btn-throw-left"),
  btnDropHigh: document.getElementById("btn-drop-high"),
  btnResetPos: document.getElementById("btn-reset-pos"),
  stateButtons: document.getElementById("state-buttons"),
  hudState: document.getElementById("hud-state"),
  hudPose: document.getElementById("hud-pose"),
  hudMode: document.getElementById("hud-mode"),
  hudPos: document.getElementById("hud-pos"),
  hudVel: document.getElementById("hud-vel"),
  hudSwing: document.getElementById("hud-swing"),
  hudEvent: document.getElementById("hud-event"),
  hudFps: document.getElementById("hud-fps")
};

const ctx = el.canvas.getContext("2d");
const app = {
  atlasKey: "v2",
  bgIndex: 0,
  pet: null,
  sheetImage: null,
  width: 760,
  height: 500,
  lastTs: 0,
  lastPointerTs: 0,
  fpsAccMs: 0,
  fpsFrames: 0,
  fpsDisplay: 60,
  lastEventText: "none",
  manualPreviewState: null,
  stateBtnMap: new Map()
};

function computeStageBounds() {
  return {
    left: STAGE_PAD_X,
    top: STAGE_PAD_TOP,
    right: Math.max(STAGE_PAD_X + 120, app.width - STAGE_PAD_X),
    bottom: Math.max(STAGE_PAD_TOP + 120, app.height - STAGE_PAD_BOTTOM)
  };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function extractImageData(img) {
  const off = document.createElement("canvas");
  off.width = img.naturalWidth || img.width;
  off.height = img.naturalHeight || img.height;
  const octx = off.getContext("2d");
  octx.drawImage(img, 0, 0);
  return octx.getImageData(0, 0, off.width, off.height);
}

function drawArenaFrame(bounds) {
  const isLight = BG_MODES[app.bgIndex].cls === "bg-light";
  ctx.save();
  ctx.strokeStyle = isLight ? "rgba(38, 62, 102, 0.35)" : "rgba(130, 175, 255, 0.28)";
  ctx.lineWidth = 2;
  ctx.strokeRect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
  ctx.fillStyle = isLight ? "rgba(38, 62, 102, 0.08)" : "rgba(92, 184, 255, 0.07)";
  ctx.fillRect(bounds.left, bounds.bottom, bounds.right - bounds.left, 6);
  ctx.restore();
}

function drawDebugOverlay(pet) {
  const zones = pet.getHitZones();
  const state = pet.getState();
  const head = state.headAnchor;
  const styles = [
    { key: "head", fill: "rgba(92, 184, 255, 0.22)", stroke: "rgba(92, 184, 255, 0.9)" },
    { key: "body", fill: "rgba(114, 232, 152, 0.22)", stroke: "rgba(114, 232, 152, 0.9)" },
    { key: "tail", fill: "rgba(255, 168, 92, 0.22)", stroke: "rgba(255, 168, 92, 0.9)" }
  ];
  ctx.save();
  for (const item of styles) {
    const r = zones[item.key];
    ctx.fillStyle = item.fill;
    ctx.strokeStyle = item.stroke;
    ctx.lineWidth = 1.5;
    ctx.fillRect(r.x, r.y, r.width, r.height);
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(0, r.width - 1), Math.max(0, r.height - 1));
    ctx.fillStyle = item.stroke;
    ctx.font = "11px Consolas, monospace";
    ctx.fillText(item.key, r.x + 4, r.y + 12);
  }
  const ax = Math.round(state.x);
  const ay = Math.round(state.y);
  ctx.strokeStyle = "#ff5f87";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ax - 7, ay); ctx.lineTo(ax + 7, ay);
  ctx.moveTo(ax, ay - 7); ctx.lineTo(ax, ay + 7);
  ctx.stroke();
  ctx.strokeStyle = "#ffe066";
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(zones.bounds.x - 10, head.y);
  ctx.lineTo(zones.bounds.right + 10, head.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#ffe066";
  ctx.font = "11px Consolas, monospace";
  ctx.fillText(`headTopY=${head.headTopY}`, zones.bounds.right + 14, head.y + 4);
  ctx.restore();
}

function renderFrame() {
  ctx.clearRect(0, 0, app.width, app.height);
  const bounds = computeStageBounds();
  drawArenaFrame(bounds);
  if (!app.pet || !app.sheetImage) return;
  app.pet.render(ctx, app.sheetImage);
  if (el.chkDebug.checked) drawDebugOverlay(app.pet);
  updateHud(app.pet.getState());
}

function updateHud(s) {
  const fb = s.fallbackUsed ? " [fallback]" : "";
  const lockTag = app.manualPreviewState ? " [预览]" : "";
  el.hudState.textContent = `${s.state}${fb}${lockTag} (${s.facing})`;
  el.hudPose.textContent = `${s.pose} #${s.frameIndex}`;
  const wallInfo = s.physics.wallSide ? `:${s.physics.wallSide}/${s.physics.wallStage || "cling"}` : "";
  el.hudMode.textContent = `${s.physics.mode}${wallInfo}`;
  el.hudPos.textContent = `${Math.round(s.x)},${Math.round(s.y)}`;
  el.hudVel.textContent = `${Math.round(s.physics.vx)},${Math.round(s.physics.vy)}`;
  el.hudSwing.textContent = s.physics.dragSwing.toFixed(2);
  el.hudEvent.textContent = app.lastEventText;
  el.hudFps.textContent = String(app.fpsDisplay);
  el.canvas.classList.toggle("dragging", s.interaction.dragging);
  for (const [name, btn] of app.stateBtnMap.entries()) {
    btn.classList.toggle("btn-active", name === s.state);
  }
}

function resizeCanvasAndRedraw() {
  const rect = el.stageWrap.getBoundingClientRect();
  app.width = Math.max(320, Math.floor(rect.width));
  app.height = Math.max(320, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.canvas.width = Math.floor(app.width * dpr);
  el.canvas.height = Math.floor(app.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (app.pet) app.pet.setBounds(computeStageBounds());
  renderFrame();
}

async function loadAtlas(key) {
  app.atlasKey = key;
  app.manualPreviewState = null;
  const cfg = ATLAS_CONFIGS[key];
  el.btnV2.classList.toggle("btn-accent", key === "v2");
  el.btnV1.classList.toggle("btn-accent", key === "v1");
  el.atlasBadge.textContent = `${cfg.label} 加载中...`;
  const [manifest, img] = await Promise.all([
    fetch(cfg.manifestUrl).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }),
    loadImage(cfg.sheetUrl)
  ]);
  const imageData = extractImageData(img);
  const bounds = computeStageBounds();
  const scale = Number(el.rangeScale.value) || 6;
  app.sheetImage = img;
  app.pet = createInteractivePet({
    manifest,
    imageData,
    bounds,
    x: (bounds.left + bounds.right) / 2,
    y: bounds.bottom,
    scale,
    autoWander: el.chkWander.checked
  });
  if (el.chkPrivacy.checked) {
    app.pet.dispatch({ type: "privacy.shield", active: true, reason: "sandbox_toggle" });
  }
  el.atlasBadge.textContent = `${cfg.label} · ${manifest.frames.length}f`;
  el.btnV2.textContent = `${ATLAS_CONFIGS.v2.label}`;
  app.lastEventText = `loaded:${key}`;
  renderFrame();
}

function launchWallThrow(dir) {
  if (!app.pet) return;
  app.manualPreviewState = null;
  const b = computeStageBounds();
  const s = app.pet.getState();
  const m = s.physics.metrics;
  const g = s.physics.effectiveGravity || 960;
  // Launch from mid-upper stage with flight velocity solved from arena width and gravity so it always reaches the wall.
  const startX = (b.left + b.right) * 0.5;
  const startY = Math.max(b.top + m.headClearancePx + 30, b.top + (b.bottom - b.top) * 0.42);
  const targetX = dir > 0 ? b.right - m.wallEdgeOffsetPx : b.left + m.wallEdgeOffsetPx;
  const distX = Math.max(80, Math.abs(targetX - startX));
  const flightSec = 0.55;
  const vx = Math.min(MAX_THROW_SPEED, Math.max(260, (distX / flightSec) * 1.18)) * dir;
  const vy = -Math.min(MAX_THROW_SPEED * 0.7, 0.5 * g * flightSec);
  app.pet.setPosition(startX, startY);
  app.pet.applyImpulse(vx, vy);
  app.lastEventText = dir > 0 ? "throw:right->wall" : "throw:left->wall";
}

function getCanvasPoint(ev) {
  const rect = el.canvas.getBoundingClientRect();
  return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
}

function buildStateButtons() {
  el.stateButtons.innerHTML = "";
  app.stateBtnMap.clear();
  for (const state of Object.values(PET_STATES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = state;
    btn.addEventListener("click", () => {
      if (!app.pet) return;
      if (state === "cover_eyes") {
        app.manualPreviewState = null;
        el.chkPrivacy.checked = true;
        app.pet.dispatch({ type: "privacy.shield", active: true, reason: "state_button" });
      } else {
        if (el.chkPrivacy.checked) {
          el.chkPrivacy.checked = false;
          app.pet.dispatch({ type: "privacy.shield", active: false, reason: "state_button" });
        }
        const b = computeStageBounds();
        const m = app.pet.getState().physics.metrics;
        if (state === "wall_cling" || state === "wall_enter" || state === "wall_peek") {
          app.pet.setFacing("right");
          app.pet.setPosition(b.right - m.wallEdgeOffsetPx, b.top + (b.bottom - b.top) * 0.5);
        }
        app.manualPreviewState = state;
        app.pet.setState(state, { force: true });
      }
      app.lastEventText = `preview:${state}`;
      renderFrame();
    });
    el.stateButtons.appendChild(btn);
    app.stateBtnMap.set(state, btn);
  }
}

function bindEvents() {
  el.btnV2.addEventListener("click", () => loadAtlas("v2"));
  el.btnV1.addEventListener("click", () => loadAtlas("v1"));
  el.btnBg.addEventListener("click", () => {
    el.stageWrap.classList.remove(BG_MODES[app.bgIndex].cls);
    app.bgIndex = (app.bgIndex + 1) % BG_MODES.length;
    el.stageWrap.classList.add(BG_MODES[app.bgIndex].cls);
    el.btnBg.textContent = BG_MODES[app.bgIndex].label;
    renderFrame();
  });
  el.chkPrivacy.addEventListener("change", () => {
    if (!app.pet) return;
    app.manualPreviewState = null;
    app.pet.dispatch({ type: "privacy.shield", active: el.chkPrivacy.checked, reason: "sandbox_toggle" });
    app.lastEventText = el.chkPrivacy.checked ? "privacy:ON" : "privacy:OFF(300ms)";
    renderFrame();
  });
  el.chkWander.addEventListener("change", () => {
    if (!app.pet) return;
    app.manualPreviewState = null;
    app.pet.setAutoWander(el.chkWander.checked);
    app.lastEventText = `wander:${el.chkWander.checked}`;
  });
  el.chkDebug.addEventListener("change", () => renderFrame());
  el.rangeScale.addEventListener("input", () => {
    const val = Number(el.rangeScale.value);
    el.scaleVal.textContent = `${val}x`;
    if (app.pet) app.pet.setScale(val);
    renderFrame();
  });
  el.btnThrowRight.addEventListener("click", () => launchWallThrow(1));
  el.btnThrowLeft.addEventListener("click", () => launchWallThrow(-1));
  el.btnDropHigh.addEventListener("click", () => {
    if (!app.pet) return;
    app.manualPreviewState = null;
    const b = computeStageBounds();
    const m = app.pet.getState().physics.metrics;
    app.pet.setPosition((b.left + b.right) * 0.5, b.top + m.headClearancePx);
    app.pet.setState("fall_low", { force: true });
    app.lastEventText = "drop:top";
    renderFrame();
  });
  el.btnResetPos.addEventListener("click", () => {
    if (!app.pet) return;
    app.manualPreviewState = null;
    const b = computeStageBounds();
    app.pet.setPosition((b.left + b.right) * 0.5, b.bottom);
    app.pet.setState("idle", { force: true });
    app.lastEventText = "reset:center";
    renderFrame();
  });

  el.canvas.addEventListener("pointerdown", (ev) => {
    if (!app.pet) return;
    app.manualPreviewState = null;
    const p = getCanvasPoint(ev);
    app.lastPointerTs = ev.timeStamp;
    const res = app.pet.pointerDown(p.x, p.y);
    if (res.zone) {
      el.canvas.setPointerCapture(ev.pointerId);
      app.lastEventText = `down:${res.zone}`;
    } else if (res.type === "blocked_privacy") {
      app.lastEventText = "blocked_privacy";
    }
    renderFrame();
  });
  el.canvas.addEventListener("pointermove", (ev) => {
    if (!app.pet) return;
    const p = getCanvasPoint(ev);
    const dt = Math.max(1, ev.timeStamp - app.lastPointerTs || 16);
    app.lastPointerTs = ev.timeStamp;
    const res = app.pet.pointerMove(p.x, p.y, dt);
    if (res.type === "drag_start") app.lastEventText = `drag_start:${res.zone}`;
    else if (res.type === "blocked_privacy") app.lastEventText = "blocked_privacy";
  });
  el.canvas.addEventListener("pointerup", (ev) => {
    if (!app.pet) return;
    const p = getCanvasPoint(ev);
    const res = app.pet.pointerUp(p.x, p.y);
    if (res.type === "tap") app.lastEventText = `tap:${res.zone}->${res.reaction}`;
    else if (res.type === "drag_end") app.lastEventText = `drag_end:${res.zone}`;
    else if (res.type === "blocked_privacy") app.lastEventText = "blocked_privacy";
    renderFrame();
  });
  el.canvas.addEventListener("pointercancel", () => {
    if (!app.pet) return;
    app.pet.cancelPointer();
    app.lastEventText = "cancelled";
    renderFrame();
  });
  window.addEventListener("resize", resizeCanvasAndRedraw);
}

function tick(ts) {
  if (!app.lastTs) app.lastTs = ts;
  const rawDt = Math.min(100, Math.max(0, ts - app.lastTs));
  app.lastTs = ts;
  app.fpsAccMs += rawDt;
  app.fpsFrames += 1;
  if (app.fpsAccMs >= 400) {
    app.fpsDisplay = Math.round((app.fpsFrames * 1000) / app.fpsAccMs);
    app.fpsAccMs = 0;
    app.fpsFrames = 0;
  }
  if (app.pet) {
    const dt = el.chkSlowmo && el.chkSlowmo.checked ? rawDt * 0.5 : rawDt;
    if (app.manualPreviewState) {
      app.pet.update(dt, { skipPhysics: true });
      if (app.pet.getState().state !== app.manualPreviewState &&
          !(app.manualPreviewState === "wall_enter" && app.pet.getState().state === "wall_peek")) {
        app.pet.setState(app.manualPreviewState, { force: true });
      }
      renderFrame();
    } else {
      app.pet.update(dt);
      renderFrame();
    }
  }
  window.requestAnimationFrame(tick);
}

window.__BFF_PET_SANDBOX__ = {
  getPet: () => app.pet,
  loadAtlas,
  renderFrame,
  setDebugOverlay(v) { el.chkDebug.checked = Boolean(v); renderFrame(); }
};

buildStateButtons();
bindEvents();
resizeCanvasAndRedraw();
loadAtlas("v2").catch((err) => {
  el.atlasBadge.textContent = `加载失败: ${err.message}`;
});
window.requestAnimationFrame(tick);
