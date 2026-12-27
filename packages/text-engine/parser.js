/** [FROZEN] CORE-TEXT-01 (v1.0) — Read-only; CR required before modification.
 * 三模样式码流式解析器（零运行时依赖、零 node:* IO，纯 ES Module）
 * 职责：将单字精准码(字#CSAVDD)、区间继承码(@#CSAVDD...@#0)与语义标签({c,s,a,v,d}...{/})
 *       统一编译为逐字状态队列 GlyphToken[]，支持批量与任意 UTF-16 分片流式解析。
 * 依赖：无外部依赖（可在浏览器与 Node.js >= 20 直接运行）。
 */

export const DEFAULT_CHAR_DELAY_MS = 42;
const DELAY_STEP_MS = 30;
const PAUSE_COMMA_MS = 120;
const PAUSE_SENTENCE_MS = 240;
const PAUSE_ELLIPSIS_MS = 160;
const SCALE_MIN = 0.5;
const SCALE_MAX = 2.5;
const DELAY_MAX_MS = 3000;
const MAX_TAG_PREFIX_LEN = 96;

export const DEFAULT_PALETTE = Object.freeze({
  "0": "#f8fbff",
  "1": "#7dd3fc",
  "2": "#ff6b81",
  "3": "#fde047",
  "4": "#fda4af",
  "5": "#6ee7b7",
  "6": "#cbd5e1",
  "7": "#c4b5fd",
  "8": "#fdba74",
  "9": "#38bdf8",
  A: "#93c5fd",
  B: "#f9a8d4",
  C: "#a7f3d0",
  D: "#fef08a",
  E: "#fca5a5",
  F: "#e2e8f0"
});

export const SCALE_TABLE = Object.freeze({
  0: 0.75,
  1: 1.0,
  2: 1.25,
  3: 1.5,
  4: 1.85
});

export const ANIM_TABLE = Object.freeze({
  0: "none",
  1: "jitter",
  2: "shake",
  3: "wave",
  4: "bounce",
  5: "breathe",
  6: "rainbow"
});

export const AMP_TABLE = Object.freeze({
  0: 0,
  1: 1,
  2: 2,
  3: 3.5
});

const ANIM_NAMES = Object.freeze(Object.values(ANIM_TABLE));
const ANIM_NAME_SET = new Set(ANIM_NAMES);
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const HEX_CHAR_RE = /^[0-9A-Fa-f]$/;
const SCALE_PREFIX_RE = /^[+-]?(?:\d+\.?\d*|\.\d*)?$/;
const SCALE_COMPLETE_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const DELAY_PREFIX_RE = /^\d{0,4}$/;
const CODE_CHAR_VALIDATORS = [
  HEX_CHAR_RE,
  /^[0-4]$/,
  /^[0-6]$/,
  /^[0-3]$/,
  /^[0-9]$/,
  /^[0-9]$/
];
const COMMA_PUNCT_SET = new Set(["，", "、", ","]);
const SENTENCE_PUNCT_SET = new Set(["。", "！", "？", "!", "?"]);

function resolvePalette(customPalette) {
  const merged = { ...DEFAULT_PALETTE };
  if (!customPalette || typeof customPalette !== "object") {
    return merged;
  }
  for (const [rawKey, rawColor] of Object.entries(customPalette)) {
    const key = rawKey.toUpperCase();
    if (HEX_CHAR_RE.test(key) && typeof rawColor === "string" && HEX_COLOR_RE.test(rawColor)) {
      merged[key] = rawColor.toLowerCase();
    }
  }
  return merged;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function computeImplicitDelay(ch) {
  if (COMMA_PUNCT_SET.has(ch)) return DEFAULT_CHAR_DELAY_MS + PAUSE_COMMA_MS;
  if (SENTENCE_PUNCT_SET.has(ch)) return DEFAULT_CHAR_DELAY_MS + PAUSE_SENTENCE_MS;
  if (ch === "…") return DEFAULT_CHAR_DELAY_MS + PAUSE_ELLIPSIS_MS;
  return DEFAULT_CHAR_DELAY_MS;
}

function decodeSixCode(code, palette) {
  const colorKey = code[0].toUpperCase();
  const dd = Number(code.slice(4, 6));
  return {
    color: palette[colorKey] ?? palette["0"],
    scale: SCALE_TABLE[Number(code[1])],
    anim: ANIM_TABLE[Number(code[2])],
    amp: AMP_TABLE[Number(code[3])],
    delayMs: dd === 0 ? null : dd * DELAY_STEP_MS
  };
}

function parseTagField(key, val, palette) {
  if (key === "c") {
    if (HEX_COLOR_RE.test(val)) return { color: val.toLowerCase() };
    if (HEX_CHAR_RE.test(val)) return { color: palette[val.toUpperCase()] ?? palette["0"] };
    return null;
  }
  if (key === "s") {
    if (!SCALE_COMPLETE_RE.test(val)) return null;
    const num = Number(val);
    return Number.isFinite(num) ? { scale: clamp(num, SCALE_MIN, SCALE_MAX) } : null;
  }
  if (key === "a") {
    if (/^[0-6]$/.test(val)) return { anim: ANIM_TABLE[Number(val)] };
    return ANIM_NAME_SET.has(val) ? { anim: val } : null;
  }
  if (key === "v") {
    return /^[0-3]$/.test(val) ? { amp: AMP_TABLE[Number(val)] } : null;
  }
  if (key === "d") {
    if (!/^\d{1,4}$/.test(val)) return null;
    const num = Number(val);
    return num >= 0 && num <= DELAY_MAX_MS ? { delayMs: num } : null;
  }
  return null;
}

function isValidFieldPrefix(key, val) {
  if (key === "c") {
    return val === "" || HEX_CHAR_RE.test(val) || /^#[0-9A-Fa-f]{0,6}$/.test(val);
  }
  if (key === "s") return SCALE_PREFIX_RE.test(val);
  if (key === "a") {
    return val === "" || /^[0-6]$/.test(val) || ANIM_NAMES.some((name) => name.startsWith(val));
  }
  if (key === "v") return val === "" || /^[0-3]$/.test(val);
  if (key === "d") {
    if (!DELAY_PREFIX_RE.test(val)) return false;
    return val.length < 4 || Number(val) <= DELAY_MAX_MS;
  }
  return false;
}

/** 校验不含 '}' 的标签前缀是否仍有可能闭合为合法标签，用于普通花括号即时释放。 */
function isValidTagPrefix(buf, palette) {
  if (buf.length <= 1) return buf === "{";
  if (buf[1] === "/") return buf === "{/";
  const segments = buf.slice(1).split(",");
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = i === 0 ? segments[i] : segments[i].replace(/^ /, "");
    if (seg.length < 3 || seg[1] !== ":") return false;
    if (!parseTagField(seg[0], seg.slice(2), palette)) return false;
  }
  const lastRaw = segments[segments.length - 1];
  const last = segments.length === 1 ? lastRaw : lastRaw.replace(/^ /, "");
  if (last.length === 0) return segments.length > 1;
  if (!"csavd".includes(last[0])) return false;
  if (last.length === 1) return true;
  if (last[1] !== ":") return false;
  return isValidFieldPrefix(last[0], last.slice(2));
}

function parseCompleteTag(raw, palette) {
  const body = raw.slice(1, -1);
  if (body.length === 0) return null;
  const segments = body.split(",");
  const patch = {};
  for (let i = 0; i < segments.length; i += 1) {
    const seg = i === 0 ? segments[i] : segments[i].replace(/^ /, "");
    if (seg.length < 3 || seg[1] !== ":") return null;
    const field = parseTagField(seg[0], seg.slice(2), palette);
    if (!field) return null;
    Object.assign(patch, field);
  }
  return patch;
}

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * 创建流式三模样式码解析器。
 * 因单字精准码(字#CSAVDD)位于字符之后，push() 会保留最多 1 个前瞻字符直至下个字符到来或 flush()。
 * @param {{ palette?: Record<string, string> }} [options] 可选自定义色板覆盖
 * @returns {{ push: (chunk: string) => Array<object>, pushLiteral: (text: string) => Array<object>, flush: () => Array<object>, reset: () => void }}
 */
export function createStreamParser(options = {}) {
  const palette = resolvePalette(options?.palette);
  const baseStyle = {
    color: palette["0"],
    scale: SCALE_TABLE[1],
    anim: ANIM_TABLE[0],
    amp: AMP_TABLE[0],
    delayMs: null
  };

  let rangeStyle = null;
  let tagStack = [];
  let pendingHighSurrogate = "";
  let skipNextLF = false;
  let pendingChar = null;
  let mode = "IDLE";
  let buf = "";

  function currentAmbient() {
    const style = rangeStyle ? { ...baseStyle, ...rangeStyle } : { ...baseStyle };
    for (const layer of tagStack) {
      Object.assign(style, layer);
    }
    return style;
  }

  function emitToken(ch, style, out) {
    if (ch === "\n") {
      out.push({ char: "\n", color: style.color, scale: style.scale, anim: "none", amp: 0, delayMs: 0 });
      return;
    }
    const delayMs = style.delayMs === null ? computeImplicitDelay(ch) : style.delayMs;
    out.push({ char: ch, color: style.color, scale: style.scale, anim: style.anim, amp: style.amp, delayMs });
  }

  function emitLiteralString(str, out) {
    const style = currentAmbient();
    for (const cp of str) {
      emitToken(cp, style, out);
    }
  }

  function flushPendingChar(out) {
    if (pendingChar === null) return;
    const ch = pendingChar;
    pendingChar = null;
    emitToken(ch, currentAmbient(), out);
  }

  function processQueue(initialChars, out) {
    const queue = [...initialChars];
    for (let idx = 0; idx < queue.length; idx += 1) {
      const reinject = stepCodepoint(queue[idx], out);
      if (reinject && reinject.length > 0) {
        // 必须在当前队列剩余字符之前重新消费回退字符，保证严格保序
        queue.splice(idx + 1, 0, ...reinject);
      }
    }
  }

  function stepIdle(cp, out) {
    if (cp === "\n") {
      flushPendingChar(out);
      emitToken("\n", currentAmbient(), out);
      return null;
    }
    if (cp === "#") {
      mode = "HASH";
      buf = "#";
      return null;
    }
    if (cp === "@" || cp === "{") {
      flushPendingChar(out);
      mode = cp === "@" ? "AT" : "TAG";
      buf = cp;
      return null;
    }
    flushPendingChar(out);
    pendingChar = cp;
    return null;
  }

  function stepHash(cp, out) {
    if (buf === "#" && cp === "#") {
      flushPendingChar(out);
      mode = "IDLE";
      buf = "";
      pendingChar = "#";
      return null;
    }
    if (pendingChar === null) {
      emitToken("#", currentAmbient(), out);
      mode = "IDLE";
      buf = "";
      return [cp];
    }
    const pos = buf.length - 1;
    if (CODE_CHAR_VALIDATORS[pos].test(cp)) {
      buf += cp;
      if (buf.length === 7) {
        const ch = pendingChar;
        pendingChar = null;
        const code = buf.slice(1);
        mode = "IDLE";
        buf = "";
        emitToken(ch, decodeSixCode(code, palette), out);
      }
      return null;
    }
    flushPendingChar(out);
    emitToken("#", currentAmbient(), out);
    const rest = [...buf.slice(1), cp];
    mode = "IDLE";
    buf = "";
    return rest;
  }

  function stepAt(cp, out) {
    if (buf === "@") {
      if (cp === "#") {
        buf = "@#";
        return null;
      }
      emitToken("@", currentAmbient(), out);
      mode = "IDLE";
      buf = "";
      return [cp];
    }
    const pos = buf.length - 2;
    if (CODE_CHAR_VALIDATORS[pos].test(cp)) {
      buf += cp;
      if (buf.length === 8) {
        rangeStyle = decodeSixCode(buf.slice(2), palette);
        mode = "IDLE";
        buf = "";
      }
      return null;
    }
    // 6 位区间码匹配失败时，若以 @#0 开头则按区间重置处理，避免吞掉紧随文本或数字
    if (buf.startsWith("@#0")) {
      rangeStyle = null;
      const rest = [...buf.slice(3), cp];
      mode = "IDLE";
      buf = "";
      return rest;
    }
    emitToken("@", currentAmbient(), out);
    const rest = [...buf.slice(1), cp];
    mode = "IDLE";
    buf = "";
    return rest;
  }

  function stepTag(cp, out) {
    if (cp === "}") {
      const raw = `${buf}}`;
      mode = "IDLE";
      buf = "";
      if (raw === "{/}") {
        if (tagStack.length > 0) tagStack.pop();
        else emitLiteralString(raw, out);
        return null;
      }
      const patch = parseCompleteTag(raw, palette);
      if (patch) tagStack.push(patch);
      else emitLiteralString(raw, out);
      return null;
    }
    const nextBuf = buf + cp;
    if (nextBuf.length < MAX_TAG_PREFIX_LEN && isValidTagPrefix(nextBuf, palette)) {
      buf = nextBuf;
      return null;
    }
    emitLiteralString(buf, out);
    mode = "IDLE";
    buf = "";
    return [cp];
  }

  function stepCodepoint(cp, out) {
    if (mode === "IDLE") return stepIdle(cp, out);
    if (mode === "HASH") return stepHash(cp, out);
    if (mode === "AT") return stepAt(cp, out);
    return stepTag(cp, out);
  }

  function feedNormalized(cp, out) {
    if (cp === "\r") {
      skipNextLF = true;
      processQueue(["\n"], out);
      return;
    }
    if (cp === "\n" && skipNextLF) {
      skipNextLF = false;
      return;
    }
    skipNextLF = false;
    processQueue([cp], out);
  }

  function flushSyntaxState(out) {
    while (mode !== "IDLE" || pendingChar !== null) {
      if (mode === "IDLE") {
        flushPendingChar(out);
      } else if (mode === "HASH") {
        flushPendingChar(out);
        emitToken("#", currentAmbient(), out);
        const rest = [...buf.slice(1)];
        mode = "IDLE";
        buf = "";
        processQueue(rest, out);
      } else if (mode === "AT") {
        if (buf.startsWith("@#0")) {
          rangeStyle = null;
          const rest = [...buf.slice(3)];
          mode = "IDLE";
          buf = "";
          processQueue(rest, out);
        } else {
          emitToken("@", currentAmbient(), out);
          const rest = [...buf.slice(1)];
          mode = "IDLE";
          buf = "";
          processQueue(rest, out);
        }
      } else {
        emitLiteralString(buf, out);
        mode = "IDLE";
        buf = "";
      }
    }
  }

  function push(chunk) {
    if (chunk === null || chunk === undefined || chunk === "") return [];
    const text = String(chunk);
    const out = [];
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      const cu = text[i];
      if (pendingHighSurrogate !== "") {
        if (isLowSurrogate(code)) {
          const pair = pendingHighSurrogate + cu;
          pendingHighSurrogate = "";
          feedNormalized(pair, out);
          continue;
        }
        const lone = pendingHighSurrogate;
        pendingHighSurrogate = "";
        feedNormalized(lone, out);
      }
      if (isHighSurrogate(code)) {
        pendingHighSurrogate = cu;
      } else {
        feedNormalized(cu, out);
      }
    }
    return out;
  }

  function pushLiteral(text) {
    if (text === null || text === undefined || text === "") return [];
    const out = [];
    if (pendingHighSurrogate !== "") {
      const lone = pendingHighSurrogate;
      pendingHighSurrogate = "";
      feedNormalized(lone, out);
    }
    flushSyntaxState(out);
    const normalized = String(text).replace(/\r\n?/g, "\n");
    emitLiteralString(normalized, out);
    return out;
  }

  function flush() {
    const out = [];
    if (pendingHighSurrogate !== "") {
      const lone = pendingHighSurrogate;
      pendingHighSurrogate = "";
      feedNormalized(lone, out);
    }
    flushSyntaxState(out);
    skipNextLF = false;
    return out;
  }

  function reset() {
    rangeStyle = null;
    tagStack = [];
    pendingHighSurrogate = "";
    skipNextLF = false;
    pendingChar = null;
    mode = "IDLE";
    buf = "";
  }

  return { push, pushLiteral, flush, reset };
}

/**
 * 一次性编译三模样式文本为逐字 GlyphToken 数组。
 * @param {string | null | undefined} input 原始样式文本
 * @param {{ palette?: Record<string, string> }} [options] 可选色板覆盖
 * @returns {Array<{ char: string, color: string, scale: number, anim: string, amp: number, delayMs: number }>}
 */
export function parseStyledText(input, options = {}) {
  if (input === null || input === undefined || input === "") return [];
  const parser = createStreamParser(options);
  const tokens = parser.push(String(input));
  const tail = parser.flush();
  return tail.length > 0 ? tokens.concat(tail) : tokens;
}
