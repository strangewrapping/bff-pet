/**
 * Offline 4-backdrop local sandbox controller for @bff-pet/text-engine.
 * Zero bundler, zero external CDN; imports pure ESM directly from packages/text-engine/.
 */

import {
  DEFAULT_BASE_FONT_SIZE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_HAND_JITTER_Y_PX,
  DEFAULT_HAND_TILT_DEG,
  DEFAULT_LETTER_SPACING_PX,
  DEFAULT_MAX_LINES,
  DEFAULT_MAX_WIDTH,
  DEFAULT_PALETTE,
  DEFAULT_SAMPLE_STEP,
  DEFAULT_SMOKE_DENSITY,
  DEFAULT_SMOKE_SIZE_SCALE,
  createTextOverlay,
  createTextRenderer,
  parseStyledText
} from "../../packages/text-engine/index.js";

const BACKDROP_LUM = Object.freeze({ white: 1.0, black: 0.0, code: 0.22, wallpaper: 0.68 });
const QUAD_SAMPLE_TEXT =
  "@#113100你好呀！@#0{c:3,s:1.15,a:bounce,v:1}手写笔记风{/}字幕~ 🐳#124200\n" +
  "{c:2,s:1.05,a:shake,v:1}告警红{/} / {c:5,a:wave,v:1}薄荷绿{/} / {c:#f8fbff,a:rainbow,v:2}彩虹流光{/}\n" +
  "长词断行: bff-pet.local/text-engine/handwritten-smoke";

const CODE_LINES = [
  "import { createTextOverlay, parseStyledText } from \"../../packages/text-engine/index.js\";",
  "const palette = { \"0\": \"#f8fbff\", \"1\": \"#7dd3fc\", \"2\": \"#ff6b81\", \"5\": \"#6ee7b7\" };",
  "export function updatePool(state, dtMs) { // zero-allocation TypedArray hot path",
  "  for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) { pool.y[i] += pool.vy[i] * dtSec; }",
  "  ctx.shadowBlur = 0; ctx.shadowColor = \"transparent\"; ctx.fillRect(rx, ry, sz, sz);",
  "  if (incoming.priority < activePriority) return { accepted: false, reason: \"lower_priority\" };",
  "}"
];

const measureCanvas = document.createElement("canvas");
const measureCtx = measureCanvas.getContext("2d");

function measureGlyph(ch, fontSizePx) {
  measureCtx.font = `${Math.round(fontSizePx)}px ${DEFAULT_FONT_FAMILY}`;
  return Math.max(1, Math.ceil(measureCtx.measureText(ch).width));
}

function createOffscreenCanvas(w, h) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function drawBackdrop(canvas, mode) {
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  if (mode === "white") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#e2e8f0";
    for (let y = 36; y < h; y += 26) ctx.fillRect(24, y, w - 48, 1);
    ctx.fillStyle = "#1e293b";
    ctx.font = "bold 15px \"Microsoft YaHei\", sans-serif";
    ctx.fillText("BFF-Pet 文档背景对比测试 · 纯白高亮度底纹", 28, 30);
    ctx.fillStyle = "#475569";
    ctx.font = "13px \"Microsoft YaHei\", sans-serif";
    for (let i = 0; i < 16; i++) {
      ctx.fillText("正文排版段落模拟：验证手写笔记体 + 圆角描边 + 羽化暗晕在纯白文档上的清晰度与无框感。", 28, 60 + i * 26);
    }
    return;
  }
  if (mode === "black") {
    ctx.fillStyle = "#06080e";
    ctx.fillRect(0, 0, w, h);
    ctx.font = "13px Consolas, monospace";
    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = i % 3 === 0 ? "#22c55e" : "#475569";
      ctx.fillText(`PS ~/bff-pet> node tests/unit/test_renderer_sdk.mjs  # frame=${1000 + i} exit=0`, 20, 28 + i * 24);
    }
    return;
  }
  if (mode === "code") {
    ctx.fillStyle = "#1b1f32";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#131726";
    ctx.fillRect(0, 0, 44, h);
    ctx.font = "13px Consolas, monospace";
    const colors = ["#93c5fd", "#f9a8d4", "#a7f3d0", "#fde047", "#cbd5e1", "#fca5a5"];
    for (let row = 0; row < 24; row++) {
      const y = 24 + row * 22;
      ctx.fillStyle = "#64748b";
      ctx.fillText(String(row + 1).padStart(2, " "), 12, y);
      ctx.fillStyle = colors[row % colors.length];
      ctx.fillText(CODE_LINES[row % CODE_LINES.length], 54, y);
    }
    return;
  }
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#ff4d94");
  grad.addColorStop(0.35, "#facc15");
  grad.addColorStop(0.7, "#22d3ee");
  grad.addColorStop(1, "#a855f7");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  for (let i = -h; i < w + h; i += 36) {
    ctx.fillStyle = i % 72 === 0 ? "rgba(255,255,255,0.28)" : "rgba(15,23,42,0.22)";
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 18, 0);
    ctx.lineTo(i - h + 18, h);
    ctx.lineTo(i - h, h);
    ctx.closePath();
    ctx.fill();
  }
  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.55)" : "rgba(255,59,107,0.45)";
    ctx.fillRect((i * 73) % w, (i * 47) % h, 14 + (i % 4) * 6, 14 + (i % 3) * 6);
  }
}

async function loadJson(relPath, fallback) {
  try {
    const res = await fetch(relPath);
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

function sizeCanvasToBox(canvas) {
  const rect = canvas.parentElement.getBoundingClientRect();
  const w = Math.max(300, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    return true;
  }
  return false;
}

async function init() {
  const palette = await loadJson("../../data/defaults/palettes/default-palette.json", DEFAULT_PALETTE);
  const presets = await loadJson("../../data/defaults/presets/default-presets.json", {});

  const els = {
    input: document.getElementById("styled-input"),
    bgButtons: document.getElementById("backdrop-buttons"),
    presetButtons: document.getElementById("preset-buttons"),
    stageSingle: document.getElementById("stage-single"),
    stageQuad: document.getElementById("stage-quad"),
    bgSingle: document.getElementById("bg-single"),
    fgSingle: document.getElementById("fg-single"),
    slLum: document.getElementById("sl-lum"),
    slLines: document.getElementById("sl-lines"),
    slSize: document.getElementById("sl-size"),
    slSpacing: document.getElementById("sl-spacing"),
    slWidth: document.getElementById("sl-width"),
    slStep: document.getElementById("sl-step"),
    slDensity: document.getElementById("sl-density"),
    slScale: document.getElementById("sl-scale"),
    slJitterY: document.getElementById("sl-jitter-y"),
    slTilt: document.getElementById("sl-tilt"),
    valLum: document.getElementById("val-lum"),
    valLines: document.getElementById("val-lines"),
    valSize: document.getElementById("val-size"),
    valSpacing: document.getElementById("val-spacing"),
    valWidth: document.getElementById("val-width"),
    valStep: document.getElementById("val-step"),
    valDensity: document.getElementById("val-density"),
    valScale: document.getElementById("val-scale"),
    valJitterY: document.getElementById("val-jitter-y"),
    valTilt: document.getElementById("val-tilt"),
    hudFps: document.getElementById("hud-fps"),
    hudLines: document.getElementById("hud-lines"),
    hudActive: document.getElementById("hud-active"),
    hudVisible: document.getElementById("hud-visible"),
    hudPeak: document.getElementById("hud-peak"),
    hudHalo: document.getElementById("hud-halo"),
    hudBusy: document.getElementById("hud-busy")
  };

  els.slLines.value = String(DEFAULT_MAX_LINES);
  els.valLines.textContent = String(DEFAULT_MAX_LINES);
  els.slSize.value = String(DEFAULT_BASE_FONT_SIZE);
  els.valSize.textContent = `${DEFAULT_BASE_FONT_SIZE}px`;
  els.slSpacing.value = String(DEFAULT_LETTER_SPACING_PX);
  els.valSpacing.textContent = `${DEFAULT_LETTER_SPACING_PX}px`;
  els.slWidth.value = String(DEFAULT_MAX_WIDTH);
  els.valWidth.textContent = `${DEFAULT_MAX_WIDTH}px`;
  els.slStep.value = String(DEFAULT_SAMPLE_STEP);
  els.valStep.textContent = `${DEFAULT_SAMPLE_STEP}px`;
  els.slDensity.value = DEFAULT_SMOKE_DENSITY.toFixed(2);
  els.valDensity.textContent = DEFAULT_SMOKE_DENSITY.toFixed(2);
  els.slScale.value = DEFAULT_SMOKE_SIZE_SCALE.toFixed(1);
  els.valScale.textContent = `${DEFAULT_SMOKE_SIZE_SCALE.toFixed(1)}x`;
  els.slJitterY.value = String(DEFAULT_HAND_JITTER_Y_PX);
  els.valJitterY.textContent = `${DEFAULT_HAND_JITTER_Y_PX.toFixed(1)}px`;
  els.slTilt.value = String(DEFAULT_HAND_TILT_DEG);
  els.valTilt.textContent = `${DEFAULT_HAND_TILT_DEG.toFixed(1)}°`;

  let currentBg = "code";
  let streamTimer = null;

  function buildOverlay() {
    sizeCanvasToBox(els.bgSingle);
    sizeCanvasToBox(els.fgSingle);
    const maxWidth = Number(els.slWidth.value);
    const originX = Math.max(28, Math.round((els.fgSingle.width - maxWidth) * 0.5));
    const originY = Math.max(150, Math.round(els.fgSingle.height * 0.44));
    const ov = createTextOverlay({
      palette,
      presets,
      maxLines: Number(els.slLines.value),
      maxWidth,
      baseFontSize: Number(els.slSize.value),
      letterSpacingPx: Number(els.slSpacing.value),
      handJitterY: Number(els.slJitterY.value),
      handTiltDeg: Number(els.slTilt.value),
      originX,
      originY,
      measureGlyph,
      createOffscreenCanvas,
      smokeOptions: {
        step: Number(els.slStep.value),
        density: Number(els.slDensity.value),
        sizeScale: Number(els.slScale.value)
      }
    });
    ov.setBackdropLuminance(Number(els.slLum.value));
    return ov;
  }

  let overlay = buildOverlay();

  // Quad cells use originY >= 104px so rising lines and upward smoke never hit the top badge.
  const quadCells = Array.from(els.stageQuad.querySelectorAll(".quad-cell")).map((cell) => {
    const mode = cell.dataset.quad;
    const bgCanvas = cell.querySelector(".backdrop-canvas");
    const fgCanvas = cell.querySelector(".overlay-canvas");
    const renderer = createTextRenderer({
      maxLines: 3,
      maxWidth: 420,
      baseFontSize: 17,
      originX: 28,
      originY: 108,
      measureGlyph,
      createOffscreenCanvas
    });
    renderer.setBackdropLuminance(BACKDROP_LUM[mode]);
    renderer.appendTokens(parseStyledText(QUAD_SAMPLE_TEXT, { palette }));
    return { mode, bgCanvas, fgCanvas, renderer };
  });

  function renderFrame() {
    if (currentBg === "quad") {
      for (const cell of quadCells) {
        const ctx = cell.fgCanvas.getContext("2d");
        ctx.clearRect(0, 0, cell.fgCanvas.width, cell.fgCanvas.height);
        cell.renderer.render(ctx);
      }
    } else {
      const ctx = els.fgSingle.getContext("2d");
      ctx.clearRect(0, 0, els.fgSingle.width, els.fgSingle.height);
      overlay.render(ctx);
    }
    const st = overlay.getState();
    const sm = overlay.getStats().smoke;
    els.hudLines.textContent = String(st.renderer.lineCount);
    els.hudActive.textContent = String(sm.activeCount);
    els.hudVisible.textContent = String(sm.visibleCount);
    els.hudPeak.textContent = String(sm.peakActive);
    els.hudHalo.textContent = st.renderer.haloAlpha.toFixed(3);
    els.hudBusy.textContent = st.busy ? `busy(q=${st.queueLength})` : "idle";
  }

  function refreshCanvases() {
    if (currentBg === "quad") {
      for (const cell of quadCells) {
        sizeCanvasToBox(cell.bgCanvas);
        sizeCanvasToBox(cell.fgCanvas);
        drawBackdrop(cell.bgCanvas, cell.mode);
      }
    } else {
      sizeCanvasToBox(els.bgSingle);
      sizeCanvasToBox(els.fgSingle);
      drawBackdrop(els.bgSingle, currentBg);
    }
    // Always re-render foreground after canvas resize so .overlay-canvas is never left blank.
    renderFrame();
  }

  function setBackdrop(mode) {
    currentBg = mode;
    for (const btn of els.bgButtons.querySelectorAll("button")) {
      btn.classList.toggle("active", btn.dataset.bg === mode);
    }
    const isQuad = mode === "quad";
    els.stageSingle.classList.toggle("hidden", isQuad);
    els.stageQuad.classList.toggle("hidden", !isQuad);
    if (!isQuad && BACKDROP_LUM[mode] !== undefined) {
      els.slLum.value = String(BACKDROP_LUM[mode]);
      els.valLum.textContent = BACKDROP_LUM[mode].toFixed(2);
      overlay.setBackdropLuminance(BACKDROP_LUM[mode]);
    }
    refreshCanvases();
  }

  function stopStreamTimer() {
    if (streamTimer !== null) { clearInterval(streamTimer); streamTimer = null; }
  }

  function triggerSmokeBurst() {
    stopStreamTimer();
    overlay.clear();
    const lines = [
      "@#113100第一行先上移整整一行，再化作宽松方块烟雾！@#0",
      "{c:3,s:1.15,a:bounce,v:1}第二行平顺上移，完全不会被烟雾遮挡~{/}",
      "{c:5,s:1.05,a:wave,v:1}第三行继续流畅输出手写笔记字幕！{/}"
    ];
    for (const ln of lines) overlay.say(ln, { priority: 2, interrupt: "queue" });
    while (overlay.getState().busy) overlay.update(60);
    overlay.say("{c:2,s:1.12,a:shake,v:1}第四行溢出：上方空域起烟，正文清晰可读！{/}", { priority: 2, interrupt: "queue" });
    // Advance 180ms (full upward line exit) + 720ms (slow wave bloom rising tall above top line).
    for (let i = 0; i < 36; i++) overlay.update(25);
    renderFrame();
  }

  function startStreamDemo() {
    stopStreamTimer();
    const text = els.input.value;
    const id = `demo-stream-${Date.now()}`;
    overlay.dispatch({ type: "say.stream", id, priority: 1, interrupt: "flush_to_smoke", payload: { text: "", done: false } });
    let pos = 0;
    streamTimer = setInterval(() => {
      if (pos >= text.length) {
        overlay.dispatch({ type: "say.stream", id, payload: { text: "", done: true } });
        stopStreamTimer();
        return;
      }
      const chunk = text.slice(pos, pos + 3);
      pos += 3;
      overlay.dispatch({ type: "say.stream", id, payload: { text: chunk, done: false } });
    }, 55);
  }

  els.bgButtons.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bg]");
    if (btn) setBackdrop(btn.dataset.bg);
  });

  document.getElementById("btn-say").addEventListener("click", () => {
    stopStreamTimer();
    overlay.say(els.input.value, { priority: 1, interrupt: "flush_to_smoke" });
  });
  document.getElementById("btn-stream").addEventListener("click", startStreamDemo);
  document.getElementById("btn-smoke-burst").addEventListener("click", triggerSmokeBurst);
  document.getElementById("btn-preempt").addEventListener("click", () => {
    stopStreamTimer();
    overlay.sayPreset("warn_high_cpu", { process: "GPU_Worker", percent: "96" }, { priority: 5, interrupt: "flush_to_smoke" });
  });
  document.getElementById("btn-flush").addEventListener("click", () => { stopStreamTimer(); overlay.flushToSmoke(); });
  document.getElementById("btn-clear").addEventListener("click", () => { stopStreamTimer(); overlay.clear(); });

  for (const key of Object.keys(presets)) {
    const btn = document.createElement("button");
    btn.textContent = key;
    btn.addEventListener("click", () => {
      stopStreamTimer();
      overlay.sayPreset(key, { user: "舰长", task: "TASK-003 渲染门禁", process: "Node", percent: "92" }, { priority: 2 });
    });
    els.presetButtons.appendChild(btn);
  }

  els.slLum.addEventListener("input", () => {
    const v = Number(els.slLum.value);
    els.valLum.textContent = v.toFixed(2);
    overlay.setBackdropLuminance(v);
    renderFrame();
  });

  const applyHandwritingParams = () => {
    const handJitterY = Number(els.slJitterY.value);
    const handTiltDeg = Number(els.slTilt.value);
    els.valJitterY.textContent = `${handJitterY.toFixed(1)}px`;
    els.valTilt.textContent = `${handTiltDeg.toFixed(1)}°`;
    overlay.setOptions({ handJitterY, handTiltDeg });
    for (const cell of quadCells) cell.renderer.setOptions({ handJitterY, handTiltDeg });
    renderFrame();
  };
  els.slJitterY.addEventListener("input", applyHandwritingParams);
  els.slTilt.addEventListener("input", applyHandwritingParams);

  const rebuildOnParam = () => {
    els.valLines.textContent = els.slLines.value;
    els.valSize.textContent = `${els.slSize.value}px`;
    els.valSpacing.textContent = `${els.slSpacing.value}px`;
    els.valWidth.textContent = `${els.slWidth.value}px`;
    els.valStep.textContent = `${els.slStep.value}px`;
    els.valDensity.textContent = Number(els.slDensity.value).toFixed(2);
    els.valScale.textContent = `${Number(els.slScale.value).toFixed(1)}x`;
    overlay = buildOverlay();
    overlay.say(els.input.value, { priority: 1 });
    renderFrame();
  };
  for (const ctrl of [els.slLines, els.slSize, els.slSpacing, els.slWidth, els.slStep, els.slDensity, els.slScale]) {
    ctrl.addEventListener("change", rebuildOnParam);
  }

  window.addEventListener("resize", refreshCanvases);
  refreshCanvases();

  const params = new URLSearchParams(window.location.search);
  const initMode = params.get("mode");
  const freeze = params.get("freeze") === "1";
  if (params.get("clean") === "1") {
    document.querySelector(".controls").classList.add("hidden");
    document.body.style.gridTemplateColumns = "1fr";
    refreshCanvases();
  }
  if (initMode === "quad") {
    setBackdrop("quad");
    for (const cell of quadCells) cell.renderer.update(280);
    renderFrame();
  } else if (initMode === "smoke") {
    const bg = params.get("bg") || "code";
    setBackdrop(bg);
    overlay = buildOverlay();
    overlay.setBackdropLuminance(BACKDROP_LUM[bg] ?? 0.22);
    triggerSmokeBurst();
  } else {
    setBackdrop("code");
    overlay.say(els.input.value, { priority: 1 });
    renderFrame();
  }

  window.__SANDBOX_DEBUG__ = {
    setBackdrop,
    triggerSmokeBurst,
    stepFrames(count, dtMs = 16.67) {
      for (let i = 0; i < count; i++) {
        overlay.update(dtMs);
        for (const cell of quadCells) cell.renderer.update(dtMs);
      }
      renderFrame();
    },
    getStats: () => overlay.getStats()
  };

  if (freeze) {
    // Repaint once after font/layout settle so headless screenshots never capture a post-resize blank frame.
    requestAnimationFrame(() => refreshCanvases());
    return;
  }

  let lastTs = performance.now();
  let fpsAcc = 0;
  let fpsFrames = 0;
  function tick(ts) {
    const dt = Math.min(100, Math.max(0, ts - lastTs));
    lastTs = ts;
    fpsAcc += dt;
    fpsFrames += 1;
    if (fpsAcc >= 400) {
      els.hudFps.textContent = String(Math.round((fpsFrames * 1000) / fpsAcc));
      fpsAcc = 0;
      fpsFrames = 0;
    }
    if (currentBg === "quad") {
      for (const cell of quadCells) cell.renderer.update(dt);
    } else {
      overlay.update(dt);
    }
    renderFrame();
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

init();
