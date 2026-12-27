/** [FROZEN] CORE-TEXT-04 (v1.0) — Read-only; CR required before modification.
 * @bff-pet/text-engine handwritten layout, spacing, and per-character pose engine.
 * Pure ESM, zero external dependencies, zero Node IO, zero DOM hard bindings.
 * Handles dynamic-height wrapping, relaxed handwritten spacing, deterministic
 * baseline/tilt organic offsets, and 7-state char FX transforms.
 */

export const DEFAULT_MAX_LINES = 3;
export const DEFAULT_MAX_WIDTH = 240;
export const DEFAULT_BASE_FONT_SIZE = 20;
export const DEFAULT_LINE_HEIGHT_FACTOR = 1.55;
export const DEFAULT_LETTER_SPACING_PX = 2;
export const DEFAULT_HAND_JITTER_Y_PX = 0.7;
export const DEFAULT_HAND_TILT_DEG = 5.0;
export const DEFAULT_LINE_SHIFT_MS = 180;
export const DEFAULT_OUTLINE_COLOR = "#1e2138";
export const DEFAULT_OUTLINE_WIDTH = 2;
export const DEFAULT_SHADOW_OFFSET_PX = 2;
export const DEFAULT_HALO_BLUR_PX = 12;
export const DEFAULT_HALO_ALPHA = 0.34;
export const HALO_ALPHA_MIN = 0.15;
export const HALO_ALPHA_MAX = 0.45;
export const DEFAULT_FONT_FAMILY =
  "\"LXGW WenKai\", \"LXGW WenKai Mono\", \"YouYuan\", \"Segoe Print\", \"KaiTi\", \"STKaiti\", \"PingFang SC\", cursive, sans-serif";

const DEFAULT_TEXT_COLOR = "#f8fbff";
const ASCII_WORD_RE = /^[\x21-\x7e]$/;
const DEG_TO_RAD = Math.PI / 180;

export const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
export const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);
const isAsciiChar = (ch) => ch.charCodeAt(0) <= 0x7f;
const defaultMeasureGlyph = (ch, fs) => (isAsciiChar(ch) ? fs * 0.6 : fs);

export const BASE_RENDERER_CONFIG = Object.freeze({
  maxLines: DEFAULT_MAX_LINES, maxWidth: DEFAULT_MAX_WIDTH, baseFontSize: DEFAULT_BASE_FONT_SIZE,
  lineHeightFactor: DEFAULT_LINE_HEIGHT_FACTOR, letterSpacingPx: DEFAULT_LETTER_SPACING_PX,
  handJitterY: DEFAULT_HAND_JITTER_Y_PX, handTiltDeg: DEFAULT_HAND_TILT_DEG,
  outlineWidth: DEFAULT_OUTLINE_WIDTH, haloBlurPx: DEFAULT_HALO_BLUR_PX,
  originX: 0, originY: 0, align: "left", measureGlyph: defaultMeasureGlyph,
  fontFamily: DEFAULT_FONT_FAMILY, outlineColor: DEFAULT_OUTLINE_COLOR,
  shadowOffsetPx: DEFAULT_SHADOW_OFFSET_PX, createOffscreenCanvas: null
});

export function assertFinite(v, name, ErrCtor = TypeError) {
  if (!isFiniteNum(v)) throw new ErrCtor(`${name} must be finite`);
  return v;
}

function hslToHex(hueDeg, sat, light) {
  const h = ((hueDeg % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c * 0.5;
  const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${rgb.map((n) => Math.round((n + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** Deterministic 7-state FX transform; V=0 (anim==="none" || amp<=0) returns identity. */
export function computeCharTransform(token, charIndex, elapsedMs) {
  if (!token || typeof token !== "object") throw new TypeError("token must be an object");
  assertFinite(charIndex, "charIndex");
  assertFinite(elapsedMs, "elapsedMs");
  const color = typeof token.color === "string" ? token.color : DEFAULT_TEXT_COLOR;
  const anim = token.anim || "none";
  const amp = isFiniteNum(token.amp) ? token.amp : 0;
  if (anim === "none" || amp <= 0) return { dx: 0, dy: 0, scaleMul: 1, alphaMul: 1, color };
  const t = elapsedMs * 0.001;
  if (anim === "jitter" || anim === "shake") {
    const sh = anim === "shake";
    const step = Math.floor(elapsedMs / (sh ? 28 : 45));
    const mul = amp * (sh ? 1.15 : 0.65);
    return {
      dx: Math.sin(step * (sh ? 27.17 : 12.9898) + charIndex * (sh ? 53.1 : 78.233)) * mul,
      dy: Math.cos(step * (sh ? 43.73 : 39.346) + charIndex * (sh ? 19.7 : 11.135)) * mul,
      scaleMul: 1, alphaMul: 1, color
    };
  }
  if (anim === "wave") return { dx: 0, dy: Math.sin(t * 8 - charIndex * 0.65) * amp * 1.4, scaleMul: 1, alphaMul: 1, color };
  if (anim === "bounce") return { dx: 0, dy: -Math.abs(Math.sin(t * 7 - charIndex * 0.5)) * amp * 1.8, scaleMul: 1, alphaMul: 1, color };
  if (anim === "breathe") {
    const w = Math.sin(t * 4 + charIndex * 0.25);
    return { dx: 0, dy: 0, scaleMul: 1 + w * 0.04 * amp, alphaMul: clamp(0.84 + w * 0.16, 0.5, 1), color };
  }
  if (anim === "rainbow") return { dx: 0, dy: 0, scaleMul: 1, alphaMul: 1, color: hslToHex(elapsedMs * 0.18 + charIndex * 28, 0.88, 0.72) };
  return { dx: 0, dy: 0, scaleMul: 1, alphaMul: 1, color };
}

/** Deterministic static handwritten baseline/tilt offset per charIndex (never jitters over time). */
export function computeHandOffset(charIndex, cfg) {
  const jy = cfg.handJitterY;
  const td = cfg.handTiltDeg;
  const handY = jy > 0 ? Math.sin(charIndex * 1.73 + 0.4) * jy : 0;
  const handRotRad = td > 0 ? Math.cos(charIndex * 2.19 + 1.1) * td * DEG_TO_RAD : 0;
  return { handY, handRotRad };
}

export function resolveRendererConfig(options, base) {
  if (options !== undefined && !isPlainObject(options)) throw new TypeError("options must be an object");
  const s = options || {};
  const pick = (k) => (s[k] !== undefined ? s[k] : base[k]);
  const cNum = (k, lo, hi, fl) => clamp(fl ? Math.floor(assertFinite(pick(k), k, RangeError)) : assertFinite(pick(k), k, RangeError), lo, hi);
  const maxWidth = assertFinite(pick("maxWidth"), "maxWidth", RangeError);
  if (maxWidth < 48) throw new RangeError("maxWidth must be >= 48");
  const lineHeightFactor = assertFinite(pick("lineHeightFactor"), "lineHeightFactor", RangeError);
  if (lineHeightFactor <= 0) throw new RangeError("lineHeightFactor must be > 0");
  const align = pick("align");
  if (align !== "left" && align !== "center") throw new RangeError("align must be 'left' or 'center'");
  const measureGlyph = pick("measureGlyph");
  if (typeof measureGlyph !== "function") throw new TypeError("measureGlyph must be a function");
  const fontFamily = pick("fontFamily");
  if (typeof fontFamily !== "string" || fontFamily.length === 0) throw new TypeError("fontFamily must be non-empty");
  const createOffscreenCanvas = pick("createOffscreenCanvas");
  if (createOffscreenCanvas !== null && typeof createOffscreenCanvas !== "function") {
    throw new TypeError("createOffscreenCanvas must be function or null");
  }
  return {
    maxLines: cNum("maxLines", 2, 5, true), maxWidth, baseFontSize: cNum("baseFontSize", 10, 48, false),
    lineHeightFactor, letterSpacingPx: cNum("letterSpacingPx", 0, 12, false),
    handJitterY: cNum("handJitterY", 0, 4, false), handTiltDeg: cNum("handTiltDeg", 0, 6, false),
    outlineWidth: cNum("outlineWidth", 1, 2, false), haloBlurPx: cNum("haloBlurPx", 10, 14, false),
    originX: assertFinite(pick("originX"), "originX"), originY: assertFinite(pick("originY"), "originY"),
    align, measureGlyph, fontFamily, outlineColor: pick("outlineColor"),
    shadowOffsetPx: assertFinite(pick("shadowOffsetPx"), "shadowOffsetPx", RangeError), createOffscreenCanvas
  };
}

export const makeEmptyLine = (cfg) => ({
  glyphs: [], width: 0, maxScale: 1, height: Math.ceil(cfg.baseFontSize * cfg.lineHeightFactor),
  shiftOffsetY: 0, shiftStartY: 0, shiftElapsedMs: DEFAULT_LINE_SHIFT_MS
});

function spacingForChar(ch, cfg) {
  return isAsciiChar(ch) ? cfg.letterSpacingPx * 0.5 : cfg.letterSpacingPx;
}

function recomputeLineMetrics(line, cfg) {
  let x = 0, maxScale = 1;
  for (let i = 0; i < line.glyphs.length; i++) {
    const g = line.glyphs[i];
    if (i > 0) x += g.gapBefore;
    g.x = x;
    x += g.width;
    if (g.scale > maxScale) maxScale = g.scale;
  }
  line.width = x; line.maxScale = maxScale;
  line.height = Math.ceil(cfg.baseFontSize * maxScale * cfg.lineHeightFactor);
}

function wrapTrailingWord(lines, line, width, gap, cfg) {
  let splitAt = line.glyphs.length;
  while (splitAt > 0 && ASCII_WORD_RE.test(line.glyphs[splitAt - 1].token.char)) splitAt--;
  const nextLine = makeEmptyLine(cfg);
  if (splitAt > 0) {
    nextLine.glyphs.push(...line.glyphs.splice(splitAt));
    recomputeLineMetrics(line, cfg);
    recomputeLineMetrics(nextLine, cfg);
    lines.push(nextLine);
    if (nextLine.width + gap + width > cfg.maxWidth && nextLine.glyphs.length > 0) {
      const hardLine = makeEmptyLine(cfg);
      lines.push(hardLine);
      return hardLine;
    }
    return nextLine;
  }
  lines.push(nextLine);
  return nextLine;
}

export function appendGlyphToLines(lines, token, charIndex, cfg) {
  if (!token || typeof token !== "object" || typeof token.char !== "string") {
    throw new TypeError("token.char must be a string");
  }
  if (lines.length === 0) lines.push(makeEmptyLine(cfg));
  if (token.char === "\n") { lines.push(makeEmptyLine(cfg)); return; }
  const scale = isFiniteNum(token.scale) && token.scale > 0 ? token.scale : 1;
  const fontSize = cfg.baseFontSize * scale;
  const width = Math.max(1, cfg.measureGlyph(token.char, fontSize));
  const gapBefore = spacingForChar(token.char, cfg);
  let line = lines[lines.length - 1];
  const added = line.glyphs.length > 0 ? gapBefore + width : width;
  if (line.glyphs.length > 0 && line.width + added > cfg.maxWidth) {
    line = ASCII_WORD_RE.test(token.char)
      ? wrapTrailingWord(lines, line, width, gapBefore, cfg)
      : (lines.push(makeEmptyLine(cfg)), lines[lines.length - 1]);
  }
  const x = line.glyphs.length > 0 ? line.width + gapBefore : 0;
  line.glyphs.push({ token, charIndex, scale, fontSize, width, gapBefore, x });
  line.width = x + width;
  if (scale > line.maxScale) {
    line.maxScale = scale;
    line.height = Math.ceil(cfg.baseFontSize * scale * cfg.lineHeightFactor);
  }
}

/** Lay out GlyphToken[] into wrapped dynamic-height lines without requiring a Canvas context. */
export function layoutTokens(tokens, options) {
  if (!Array.isArray(tokens)) throw new TypeError("tokens must be an array");
  const cfg = resolveRendererConfig(options, BASE_RENDERER_CONFIG);
  const lines = [];
  for (let i = 0; i < tokens.length; i++) appendGlyphToLines(lines, tokens[i], i, cfg);
  return lines;
}

export const getLineOriginX = (line, cfg) => (
  cfg.align === "center" ? Math.round(cfg.originX - line.width * 0.5) : cfg.originX
);

/** Compute per-glyph center-pivoted handwritten poses into a reusable scratch array. */
export function computeLinePoses(line, baseX, baseY, cfg, elapsedMs, scratch, alphaScale = 1) {
  const n = line.glyphs.length;
  for (let i = 0; i < n; i++) {
    const g = line.glyphs[i];
    const tr = computeCharTransform(g.token, g.charIndex, elapsedMs);
    const hand = computeHandOffset(g.charIndex, cfg);
    const fs = Math.max(6, Math.round(g.fontSize * tr.scaleMul));
    const slot = scratch[i] || (scratch[i] = { char: "", x: 0, y: 0, cx: 0, cy: 0, w: 0, h: 0, rot: 0, font: "", color: "", alpha: 1 });
    slot.char = g.token.char;
    slot.w = g.width;
    slot.h = fs;
    slot.x = baseX + g.x + tr.dx;
    slot.y = baseY + (line.height - fs) * 0.5 + hand.handY + tr.dy;
    slot.cx = slot.x + g.width * 0.5;
    slot.cy = slot.y + fs * 0.5;
    slot.rot = hand.handRotRad;
    slot.font = `${fs}px ${cfg.fontFamily}`;
    slot.color = tr.color;
    slot.alpha = tr.alphaMul * alphaScale;
  }
  return n;
}
