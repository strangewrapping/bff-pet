/** [FROZEN] CORE-TEXT-02 (v1.0) — Read-only; CR required before modification.
 * 纯内存预设模板管理器（零运行时依赖、零 node:* IO，纯 ES Module）
 * 职责：管理可自定义桌宠话术模板、{{var}} 变量替换与防样式码注入渲染，联动 parser.js 输出 GlyphToken[]。
 * 依赖：./parser.js（可在浏览器与 Node.js >= 20 直接运行）。
 */

import { createStreamParser, parseStyledText } from "./parser.js";

const PLACEHOLDER_RE = /\{\{([A-Za-z0-9_.-]+)\}\}/g;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validatePresetEntry(key, entry) {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new TypeError("Preset key must be a non-empty string");
  }
  if (!isPlainObject(entry) || typeof entry.template !== "string") {
    throw new TypeError(`Preset "${key}" must be an object with a string template`);
  }
  const cleanDefaults = {};
  if (entry.defaults !== undefined) {
    if (!isPlainObject(entry.defaults)) {
      throw new TypeError(`Preset "${key}".defaults must be a plain object`);
    }
    for (const [varName, varVal] of Object.entries(entry.defaults)) {
      if (typeof varVal !== "string") {
        throw new TypeError(`Preset "${key}".defaults.${varName} must be a string`);
      }
      cleanDefaults[varName] = varVal;
    }
  }
  if (entry.description !== undefined && typeof entry.description !== "string") {
    throw new TypeError(`Preset "${key}".description must be a string`);
  }
  return {
    template: entry.template,
    defaults: cleanDefaults,
    ...(entry.description !== undefined ? { description: entry.description } : {})
  };
}

function resolveVarValue(varName, vars, defaults) {
  if (Object.prototype.hasOwnProperty.call(vars, varName) && vars[varName] !== undefined && vars[varName] !== null) {
    return String(vars[varName]);
  }
  if (Object.prototype.hasOwnProperty.call(defaults, varName)) {
    return defaults[varName];
  }
  return "";
}

/**
 * 创建纯内存预设模板仓库。
 * @param {Record<string, { template: string, defaults?: Record<string, string>, description?: string }>} [initialPresets]
 * @returns {{ get: Function, list: Function, register: Function, remove: Function, render: Function }}
 */
export function createPresetStore(initialPresets = {}) {
  if (initialPresets !== undefined && !isPlainObject(initialPresets)) {
    throw new TypeError("initialPresets must be a plain object");
  }
  const store = new Map();

  function register(key, entry) {
    const clean = validatePresetEntry(key, entry);
    store.set(key, clean);
  }

  function get(key) {
    if (typeof key !== "string" || !store.has(key)) return null;
    const item = store.get(key);
    return {
      template: item.template,
      defaults: { ...item.defaults },
      ...(item.description !== undefined ? { description: item.description } : {})
    };
  }

  function list() {
    return Array.from(store.keys());
  }

  function remove(key) {
    if (typeof key !== "string") return false;
    return store.delete(key);
  }

  /**
   * 渲染指定预设为 GlyphToken 队列；默认 escapeVars=true 以字面注入变量，免疫样式码注入。
   * @param {string} key 预设键名
   * @param {Record<string, string | number | boolean>} [vars] 模板变量值
   * @param {{ escapeVars?: boolean, palette?: Record<string, string> }} [options] 渲染选项
   * @returns {Array<{ char: string, color: string, scale: number, anim: string, amp: number, delayMs: number }>}
   */
  function render(key, vars = {}, options = {}) {
    if (typeof key !== "string" || !store.has(key)) {
      throw new RangeError(`Unknown preset key: ${String(key)}`);
    }
    if (vars !== undefined && !isPlainObject(vars)) {
      throw new TypeError("Preset render vars must be a plain object");
    }
    const entry = store.get(key);
    const safeVars = vars ?? {};
    const { escapeVars = true, ...parserOptions } = options ?? {};

    if (!escapeVars) {
      const expanded = entry.template.replace(PLACEHOLDER_RE, (_, varName) =>
        resolveVarValue(varName, safeVars, entry.defaults)
      );
      return parseStyledText(expanded, parserOptions);
    }

    // escapeVars=true：通过 pushLiteral() 注入变量值，继承模板当前样式且不触发样式码解析
    const parser = createStreamParser(parserOptions);
    const tokens = [];
    let lastIndex = 0;
    PLACEHOLDER_RE.lastIndex = 0;

    let match = PLACEHOLDER_RE.exec(entry.template);
    while (match !== null) {
      if (match.index > lastIndex) {
        tokens.push(...parser.push(entry.template.slice(lastIndex, match.index)));
      }
      const val = resolveVarValue(match[1], safeVars, entry.defaults);
      if (val.length > 0) {
        tokens.push(...parser.pushLiteral(val));
      }
      lastIndex = match.index + match[0].length;
      match = PLACEHOLDER_RE.exec(entry.template);
    }

    if (lastIndex < entry.template.length) {
      tokens.push(...parser.push(entry.template.slice(lastIndex)));
    }
    tokens.push(...parser.flush());
    return tokens;
  }

  for (const [key, entry] of Object.entries(initialPresets)) {
    register(key, entry);
  }

  return { get, list, register, remove, render };
}
