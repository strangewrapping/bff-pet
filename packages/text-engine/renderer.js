/** [FROZEN] CORE-TEXT-05 (v1.0) — Read-only; CR required before modification.
 * @bff-pet/text-engine 4-pass anti-backdrop handwritten text renderer.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Owns a single smoke instance, rises overflowing lines one full line before
 * halo-free offscreen smoke capture, and renders smooth rounded handwritten strokes.
 */

import { MAX_DT_MS, createSmokeSystem } from "./smoke.js";
import {
  BASE_RENDERER_CONFIG,
  DEFAULT_HALO_ALPHA,
  DEFAULT_LINE_SHIFT_MS,
  HALO_ALPHA_MAX,
  HALO_ALPHA_MIN,
  appendGlyphToLines,
  assertFinite,
  clamp,
  computeLinePoses,
  getLineOriginX,
  isPlainObject,
  resolveRendererConfig
} from "./layout.js";

export * from "./layout.js";

const EXIT_FADE_START = 0.65;
const EXIT_FADE_END_ALPHA = 0.8;

function drawRotatedGlyph(ctx, p, mode, ox, oy, canTransform) {
  if (p.rot !== 0 && canTransform) {
    // Symmetric translate/rotate avoids per-glyph save/restore overhead while preserving parent transforms.
    ctx.translate(p.cx + ox, p.cy + oy);
    ctx.rotate(p.rot);
    const lx = -p.w * 0.5;
    const ly = -p.h * 0.5;
    if (mode === "stroke") ctx.strokeText(p.char, lx, ly);
    else ctx.fillText(p.char, lx, ly);
    ctx.rotate(-p.rot);
    ctx.translate(-(p.cx + ox), -(p.cy + oy));
    return;
  }
  const dx = Math.round(p.x + ox);
  const dy = Math.round(p.y + oy);
  if (mode === "stroke") ctx.strokeText(p.char, dx, dy);
  else ctx.fillText(p.char, dx, dy);
}

function runGlyphPass(ctx, n, scratch, mode, ox, oy) {
  const canTransform = typeof ctx.translate === "function" && typeof ctx.rotate === "function";
  let lastFont = "";
  for (let i = 0; i < n; i++) {
    const p = scratch[i];
    if (p.font !== lastFont) { ctx.font = p.font; lastFont = p.font; }
    ctx.globalAlpha = p.alpha;
    if (mode === "color") ctx.fillStyle = p.color;
    drawRotatedGlyph(ctx, p, mode, ox, oy, canTransform);
  }
}

function drawCorePasses(ctx, n, cfg, scratch) {
  // 2x stroke width yields exact cfg.outlineWidth (1-2px) outer border after Pass 4 foreground fill.
  ctx.strokeStyle = cfg.outlineColor;
  ctx.lineWidth = cfg.outlineWidth * 2;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  runGlyphPass(ctx, n, scratch, "stroke", 0, 0);
  runGlyphPass(ctx, n, scratch, "color", 0, 0);
}

function renderLineFourPass(ctx, line, baseX, baseY, state, alphaScale = 1) {
  const { cfg, haloAlpha, elapsedMs, poseScratch } = state;
  const n = computeLinePoses(line, baseX, baseY, cfg, elapsedMs, poseScratch, alphaScale);
  const haloStyle = `rgba(12, 15, 28, ${haloAlpha.toFixed(3)})`;
  ctx.shadowBlur = cfg.haloBlurPx;
  ctx.shadowColor = haloStyle;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = haloStyle;
  runGlyphPass(ctx, n, poseScratch, "fill", 0, 0);
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
  ctx.fillStyle = cfg.outlineColor;
  runGlyphPass(ctx, n, poseScratch, "fill", cfg.shadowOffsetPx, cfg.shadowOffsetPx);
  drawCorePasses(ctx, n, cfg, poseScratch);
}

function emitLineToSmoke(state, line, lineOriginX, lineOriginY) {
  if (line.glyphs.length === 0) return;
  const { cfg, smoke } = state;
  const pad = Math.ceil(cfg.outlineWidth + cfg.handJitterY + 6);
  const w = Math.max(1, Math.ceil(line.width + pad * 2));
  const h = Math.max(1, Math.ceil(line.height + pad * 2));
  const offscreen = cfg.createOffscreenCanvas
    ? cfg.createOffscreenCanvas(w, h)
    : (typeof globalThis.OffscreenCanvas === "function" ? new globalThis.OffscreenCanvas(w, h) : null);
  const octx = offscreen && typeof offscreen.getContext === "function" ? offscreen.getContext("2d") : null;
  if (octx && typeof octx.getImageData === "function") {
    // Skip Pass 1 halo and shadow so white-backdrop halo alpha (~115 > 96) never pollutes smoke puffs.
    octx.save();
    octx.shadowBlur = 0; octx.shadowColor = "transparent"; octx.shadowOffsetX = 0; octx.shadowOffsetY = 0;
    octx.textBaseline = "top"; octx.textAlign = "left";
    const n = computeLinePoses(line, pad, pad, cfg, state.elapsedMs, state.poseScratch, 1);
    drawCorePasses(octx, n, cfg, state.poseScratch);
    octx.restore();
    smoke.spawnFromImageData(octx.getImageData(0, 0, w, h), lineOriginX - pad, lineOriginY - pad, { lineWidth: Math.max(1, line.width) });
    return;
  }
  const pts = [];
  for (let i = 0; i < line.glyphs.length; i++) {
    const g = line.glyphs[i];
    if (g.token.char.trim().length === 0) continue;
    for (let y = 2; y < g.fontSize; y += 5) {
      for (let x = 2; x < g.width; x += 5) pts.push({ localX: Math.round(g.x + x), localY: Math.round(y) });
    }
  }
  if (pts.length > 0) smoke.spawnFromPoints(pts, lineOriginX, lineOriginY, Math.max(1, line.width));
}

function flushExitingLinesToSmoke(state) {
  for (let i = 0; i < state.exitingLines.length; i++) {
    const ex = state.exitingLines[i];
    emitLineToSmoke(state, ex.line, getLineOriginX(ex.line, state.cfg), Math.min(ex.currentY, ex.targetY));
  }
  state.exitingLines.length = 0;
}

function enforceMaxLines(state) {
  while (state.lines.length > state.cfg.maxLines) {
    // Convert any still-rising exiting line immediately so rapid bursts never stack lines.
    if (state.exitingLines.length > 0) flushExitingLinesToSmoke(state);
    const removed = state.lines.shift();
    const startY = state.cfg.originY + removed.shiftOffsetY;
    state.exitingLines.push({
      line: removed,
      startY,
      targetY: state.cfg.originY - removed.height,
      currentY: startY,
      elapsedMs: 0,
      alpha: 1
    });
    for (let i = 0; i < state.lines.length; i++) {
      const ln = state.lines[i];
      ln.shiftStartY = ln.shiftOffsetY + removed.height;
      ln.shiftOffsetY = ln.shiftStartY;
      ln.shiftElapsedMs = 0;
    }
  }
}

function updateRendererState(state, dtMs) {
  assertFinite(dtMs, "dtMs");
  if (dtMs <= 0) return;
  const dt = dtMs > MAX_DT_MS ? MAX_DT_MS : dtMs;
  state.elapsedMs += dt;
  for (let i = 0; i < state.lines.length; i++) {
    const ln = state.lines[i];
    if (ln.shiftOffsetY === 0) continue;
    ln.shiftElapsedMs += dt;
    const t = ln.shiftElapsedMs >= DEFAULT_LINE_SHIFT_MS ? 1 : ln.shiftElapsedMs / DEFAULT_LINE_SHIFT_MS;
    ln.shiftOffsetY = t >= 1 ? 0 : ln.shiftStartY * Math.pow(1 - t, 3);
  }
  let writeIdx = 0;
  for (let i = 0; i < state.exitingLines.length; i++) {
    const ex = state.exitingLines[i];
    ex.elapsedMs += dt;
    const t = ex.elapsedMs >= DEFAULT_LINE_SHIFT_MS ? 1 : ex.elapsedMs / DEFAULT_LINE_SHIFT_MS;
    ex.currentY = ex.startY + (ex.targetY - ex.startY) * (1 - Math.pow(1 - t, 3));
    ex.alpha = t > EXIT_FADE_START ? 1 - ((t - EXIT_FADE_START) / (1 - EXIT_FADE_START)) * (1 - EXIT_FADE_END_ALPHA) : 1;
    if (t >= 1) {
      emitLineToSmoke(state, ex.line, getLineOriginX(ex.line, state.cfg), ex.targetY);
    } else {
      state.exitingLines[writeIdx++] = ex;
    }
  }
  state.exitingLines.length = writeIdx;
  state.smoke.update(dt);
}

function renderRendererState(state, ctx) {
  if (!ctx || typeof ctx !== "object" || typeof ctx.save !== "function" || typeof ctx.restore !== "function" ||
      typeof ctx.fillText !== "function" || typeof ctx.strokeText !== "function" ||
      typeof ctx.measureText !== "function" || typeof ctx.fillRect !== "function") {
    throw new TypeError("ctx must implement save, restore, fillText, strokeText, measureText, and fillRect");
  }
  if (state.exitingLines.length > 0 || state.lines.length > 0) {
    ctx.save();
    try {
      // Preserve smooth anti-aliasing for rotated handwritten strokes; smoke keeps crisp pixels in smoke.render().
      ctx.imageSmoothingEnabled = true;
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      for (let i = 0; i < state.exitingLines.length; i++) {
        const ex = state.exitingLines[i];
        renderLineFourPass(ctx, ex.line, getLineOriginX(ex.line, state.cfg), ex.currentY, state, ex.alpha);
      }
      let y = state.cfg.originY;
      for (let i = 0; i < state.lines.length; i++) {
        const ln = state.lines[i];
        renderLineFourPass(ctx, ln, getLineOriginX(ln, state.cfg), y + ln.shiftOffsetY, state, 1);
        y += ln.height;
      }
    } finally { ctx.restore(); }
  }
  state.smoke.render(ctx);
}

function buildRendererSnapshot(state) {
  return Object.freeze({
    lineCount: state.lines.length,
    exitingCount: state.exitingLines.length,
    lines: Object.freeze(state.lines.map((ln) => Object.freeze({
      text: ln.glyphs.map((g) => g.token.char).join(""),
      width: ln.width, height: ln.height, maxScale: ln.maxScale, shiftOffsetY: ln.shiftOffsetY
    }))),
    exitingLines: Object.freeze(state.exitingLines.map((ex) => Object.freeze({
      text: ex.line.glyphs.map((g) => g.token.char).join(""),
      currentY: ex.currentY, targetY: ex.targetY, alpha: ex.alpha
    }))),
    haloAlpha: state.haloAlpha, backdropLuminance: state.backdropLuminance,
    elapsedMs: state.elapsedMs, options: Object.freeze({ ...state.cfg })
  });
}

/** Create a 4-pass anti-backdrop handwritten text renderer owning a single smoke instance. */
export function createTextRenderer(options) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be an object");
  const raw = options || {};
  const state = {
    cfg: resolveRendererConfig(raw, BASE_RENDERER_CONFIG),
    smoke: raw.smokeSystem || createSmokeSystem(raw.smokeOptions),
    lines: [], exitingLines: [], haloAlpha: DEFAULT_HALO_ALPHA,
    backdropLuminance: (DEFAULT_HALO_ALPHA - HALO_ALPHA_MIN) / (HALO_ALPHA_MAX - HALO_ALPHA_MIN),
    elapsedMs: 0, nextCharIndex: 0, poseScratch: []
  };
  return Object.freeze({
    appendTokens(tokens) {
      if (!Array.isArray(tokens)) throw new TypeError("tokens must be an array");
      for (let i = 0; i < tokens.length; i++) appendGlyphToLines(state.lines, tokens[i], state.nextCharIndex++, state.cfg);
      enforceMaxLines(state);
      return state.lines.length;
    },
    flushAllToSmoke() {
      flushExitingLinesToSmoke(state);
      let y = state.cfg.originY;
      for (let i = 0; i < state.lines.length; i++) {
        emitLineToSmoke(state, state.lines[i], getLineOriginX(state.lines[i], state.cfg), y + state.lines[i].shiftOffsetY);
        y += state.lines[i].height;
      }
      state.lines.length = 0;
    },
    clear() { state.lines.length = 0; state.exitingLines.length = 0; state.nextCharIndex = 0; state.smoke.clear(); },
    setBackdropLuminance(lum) {
      assertFinite(lum, "luminance");
      state.backdropLuminance = clamp(lum, 0, 1);
      state.haloAlpha = HALO_ALPHA_MIN + state.backdropLuminance * (HALO_ALPHA_MAX - HALO_ALPHA_MIN);
      return state.haloAlpha;
    },
    setOptions(partial) { state.cfg = resolveRendererConfig(partial, state.cfg); enforceMaxLines(state); },
    update: (dtMs) => updateRendererState(state, dtMs),
    render: (ctx) => renderRendererState(state, ctx),
    getState: () => buildRendererSnapshot(state),
    getSmokeStats: () => state.smoke.getStats()
  });
}
