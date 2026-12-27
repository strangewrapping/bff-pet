/**
 * TASK-001 单元测试与性能门禁脚本（零外部依赖，Node.js >= 20 ESM）
 * 职责：验证 packages/text-engine/parser.js 与 presets.js 全部功能契约、流式切片黄金不变量与 10k 字符 P95 性能。
 * 用法：node tests/unit/test_parser_presets.mjs [--write-report]
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  ANIM_TABLE,
  AMP_TABLE,
  DEFAULT_CHAR_DELAY_MS,
  DEFAULT_PALETTE,
  SCALE_TABLE,
  createStreamParser,
  parseStyledText
} from "../../packages/text-engine/parser.js";
import { createPresetStore } from "../../packages/text-engine/presets.js";

const REPO_ROOT = process.cwd();
const WRITE_REPORT = process.argv.includes("--write-report");
const BATCH_P95_BUDGET_MS = 30;
const STREAM_P95_BUDGET_MS = 45;
const BENCH_WARMUP_RUNS = 5;
const BENCH_SAMPLE_RUNS = 20;
const BENCH_TARGET_CHARS = 10000;

const fixtures = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "tests/fixtures/text_engine_cases.json"), "utf8")
);
const defaultPaletteJson = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "data/defaults/palettes/default-palette.json"), "utf8")
);
const defaultPresetsJson = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "data/defaults/presets/default-presets.json"), "utf8")
);

function streamFixedSlices(text, chunkSize, options = {}) {
  const parser = createStreamParser(options);
  const tokens = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    tokens.push(...parser.push(text.slice(i, i + chunkSize)));
  }
  tokens.push(...parser.flush());
  return tokens;
}

function streamSeededRandomSlices(text, seed = 20261227, options = {}) {
  let state = seed >>> 0;
  const nextInt = (max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state % max) + 1;
  };
  const parser = createStreamParser(options);
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const step = nextInt(5);
    tokens.push(...parser.push(text.slice(i, i + step)));
    i += step;
  }
  tokens.push(...parser.flush());
  return tokens;
}

function textOf(tokens) {
  return tokens.map((t) => t.char).join("");
}

function percentile95(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return Number(sorted[idx].toFixed(3));
}

function build10kMixedInput() {
  const unit = "@#113100你好世界，{c:#ff6b81,s:1.4,a:shake,v:2,d:60}冲呀!{/}🐳#234205 普通文本v1.2.3…@#0\n";
  return unit.repeat(Math.ceil(BENCH_TARGET_CHARS / unit.length)).slice(0, BENCH_TARGET_CHARS);
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("01. 空输入/null/undefined 返回空数组", () => {
  assert.deepEqual(parseStyledText(""), []);
  assert.deepEqual(parseStyledText(null), []);
  assert.deepEqual(parseStyledText(undefined), []);
});

test("02. 纯文本默认样式与常量表契约", () => {
  assert.equal(DEFAULT_CHAR_DELAY_MS, 42);
  assert.equal(SCALE_TABLE[4], 1.85);
  assert.equal(ANIM_TABLE[6], "rainbow");
  assert.equal(AMP_TABLE[3], 3.5);
  const tokens = parseStyledText("Ab");
  assert.deepEqual(tokens, [
    { char: "A", color: "#f8fbff", scale: 1.0, anim: "none", amp: 0, delayMs: 42 },
    { char: "b", color: "#f8fbff", scale: 1.0, anim: "none", amp: 0, delayMs: 42 }
  ]);
});

test("03. 单字精准码 字#CSAVDD 完整解析", () => {
  const [tok] = parseStyledText("好#123206");
  assert.deepEqual(tok, {
    char: "好",
    color: "#7dd3fc",
    scale: 1.25,
    anim: "wave",
    amp: 2,
    delayMs: 180
  });
});

test("04. 单字精准码 DD=00 保留隐式标点停顿与扩展槽 A-F", () => {
  const tokens = parseStyledText("！#a46300赞#F01100");
  assert.equal(tokens.length, 2);
  assert.deepEqual(tokens[0], {
    char: "！",
    color: DEFAULT_PALETTE.A,
    scale: 1.85,
    anim: "rainbow",
    amp: 3.5,
    delayMs: 282
  });
  assert.deepEqual(tokens[1], {
    char: "赞",
    color: DEFAULT_PALETTE.F,
    scale: 0.75,
    anim: "jitter",
    amp: 1,
    delayMs: 42
  });
});

test("05. 区间继承码 @#CSAVDD...@#0 且不吞紧随空格", () => {
  const tokens = parseStyledText("@#221104 警报 @#0正常");
  assert.equal(textOf(tokens), " 警报 正常");
  assert.equal(tokens[0].char, " ");
  assert.equal(tokens[0].color, "#ff6b81");
  assert.equal(tokens[0].delayMs, 120);
  assert.equal(tokens[3].char, " ");
  assert.equal(tokens[3].color, "#ff6b81");
  assert.equal(tokens[4].char, "正");
  assert.equal(tokens[4].color, "#f8fbff");
  assert.equal(tokens[4].delayMs, 42);
});

test("06. 连续 @#CSAVDD 覆盖而非栈式嵌套", () => {
  const tokens = parseStyledText("@#110000A@#222200B@#0C");
  assert.equal(textOf(tokens), "ABC");
  assert.equal(tokens[0].color, "#7dd3fc");
  assert.equal(tokens[1].color, "#ff6b81");
  assert.equal(tokens[1].anim, "shake");
  assert.equal(tokens[2].color, "#f8fbff");
  assert.equal(tokens[2].anim, "none");
});

test("07. @#012300（合法 6 位码）与 @#0100元（重置后跟数字）消歧", () => {
  const tokens = parseStyledText("@#012300测@#0100元");
  assert.equal(textOf(tokens), "测100元");
  assert.equal(tokens[0].color, "#f8fbff");
  assert.equal(tokens[0].anim, "shake");
  assert.equal(tokens[0].amp, 3.5);
  assert.equal(tokens[1].char, "1");
  assert.equal(tokens[1].anim, "none");
  assert.equal(tokens[1].amp, 0);
});

test("08. 语义标签 {c,s,a,v,d}...{/} 全字段、色值小写与 clamp", () => {
  const t1 = parseStyledText("{c:#FF6B81,s:1.4,a:shake,v:2,d:180}冲!{/}");
  assert.equal(textOf(t1), "冲!");
  assert.deepEqual(t1[0], { char: "冲", color: "#ff6b81", scale: 1.4, anim: "shake", amp: 2, delayMs: 180 });
  assert.equal(t1[1].delayMs, 180);

  const t2 = parseStyledText("{c:3,s:9.9,a:4,v:3,d:0}A{/}{s:-2}B{/}");
  assert.equal(t2[0].color, "#fde047");
  assert.equal(t2[0].scale, 2.5);
  assert.equal(t2[0].anim, "bounce");
  assert.equal(t2[0].amp, 3.5);
  assert.equal(t2[0].delayMs, 0);
  assert.equal(t2[1].scale, 0.5);
});

test("09. 全部 7 态 anim 枚举与 4 档 amp 像素振幅覆盖", () => {
  const names = ["none", "jitter", "shake", "wave", "bounce", "breathe", "rainbow"];
  names.forEach((name, idx) => {
    const [tok] = parseStyledText(`{a:${name},v:${idx % 4}}X{/}`);
    assert.equal(tok.anim, name);
    assert.equal(tok.amp, AMP_TABLE[idx % 4]);
  });
});

test("10. 语义标签栈式嵌套与多余 {/} 降级纯文本", () => {
  const tokens = parseStyledText("{c:1,s:1.25}A{a:wave,v:2}B{/}C{/}D{/}");
  assert.equal(textOf(tokens), "ABCD{/}");
  assert.equal(tokens[0].color, "#7dd3fc");
  assert.equal(tokens[0].anim, "none");
  assert.equal(tokens[1].color, "#7dd3fc");
  assert.equal(tokens[1].anim, "wave");
  assert.equal(tokens[2].color, "#7dd3fc");
  assert.equal(tokens[2].anim, "none");
  assert.equal(tokens[3].color, "#f8fbff");
});

test("11. 三模优先级：单字码 > 内层标签 > 外层区间 > 默认，且单字码不污染外层", () => {
  const tokens = parseStyledText("@#110000A{s:1.5,a:wave,v:1}B好#246310C{/}D@#0E");
  assert.equal(textOf(tokens), "AB好CDE");
  assert.equal(tokens[0].color, "#7dd3fc");
  assert.equal(tokens[1].color, "#7dd3fc");
  assert.equal(tokens[1].scale, 1.5);
  assert.equal(tokens[1].anim, "wave");
  assert.deepEqual(tokens[2], {
    char: "好",
    color: "#ff6b81",
    scale: 1.85,
    anim: "rainbow",
    amp: 3.5,
    delayMs: 300
  });
  assert.equal(tokens[3].color, "#7dd3fc");
  assert.equal(tokens[3].scale, 1.5);
  assert.equal(tokens[3].anim, "wave");
  assert.equal(tokens[4].color, "#7dd3fc");
  assert.equal(tokens[4].scale, 1.0);
  assert.equal(tokens[5].color, "#f8fbff");
});

test("12. 字面转义 ## 与连续井号行为", () => {
  assert.equal(textOf(parseStyledText("##hello")), "#hello");
  assert.equal(textOf(parseStyledText("好##")), "好#");
  assert.equal(textOf(parseStyledText("####")), "##");
  const styledHash = parseStyledText("###210000");
  assert.equal(styledHash.length, 1);
  assert.equal(styledHash[0].char, "#");
  assert.equal(styledHash[0].color, "#ff6b81");
});

test("13. 非法 # 与 @# 序列安全回退为普通字符", () => {
  assert.equal(textOf(parseStyledText("C# 很好")), "C# 很好");
  assert.equal(textOf(parseStyledText("#123200")), "#123200");
  assert.equal(textOf(parseStyledText("好#123456")), "好#123456");
  assert.equal(textOf(parseStyledText("好#12")), "好#12");
  assert.equal(textOf(parseStyledText("@user @#Z @#12abc")), "@user @#Z @#12abc");
  assert.equal(textOf(parseStyledText("@##test")), "@#test");
});

test("14. 非法语义标签整标签降级纯文本且不误触内部 # 码", () => {
  const cases = ["{}", "{c:1,}", "{c:#ff}", "{a:wa}", "{d:3001}", "{s:1.}", "{c:#123200,bad:1}"];
  for (const raw of cases) {
    const tokens = parseStyledText(raw);
    assert.equal(textOf(tokens), raw, `Failed degrade for ${raw}`);
    assert.ok(tokens.every((t) => t.color === "#f8fbff" && t.anim === "none"));
  }
});

test("15. 普通花括号（JSON/代码）流式首字符违规即刻释放，不等 96 字符", () => {
  const p = createStreamParser();
  assert.deepEqual(p.push("{"), []);
  const outJson = p.push("\"");
  assert.equal(textOf(outJson), "{");
  const outNext = p.push("a");
  assert.equal(textOf(outNext), "\"");
  assert.equal(textOf(p.flush()), "a");

  const p2 = createStreamParser();
  assert.deepEqual(p2.push("{"), []);
  assert.equal(textOf(p2.push("f")), "{");
  assert.equal(textOf(p2.flush()), "f");
});

test("16. 标签长度 96/97 精确边界与流式超限即刻释放", () => {
  // 构造严格 96 字符合法标签：'{'(1) + 'c:1,'*22(88) + 's:1.25'(6) + '}'(1) = 96
  const exact96 = `{${"c:1,".repeat(22)}s:1.25}`;
  // 构造严格 97 字符标签：多 1 位小数 's:1.250'(7) => 97
  const exact97Valid = `{${"c:1,".repeat(22)}s:1.250}`;
  assert.equal(exact96.length, 96);
  assert.equal(exact97Valid.length, 97);

  const r96 = parseStyledText(`${exact96}K{/}`);
  assert.equal(textOf(r96), "K");
  assert.equal(r96[0].scale, 1.25);

  const p97 = createStreamParser();
  const prefix95 = exact97Valid.slice(0, 95);
  assert.deepEqual(p97.push(prefix95), []);
  // 第 96 字符不是 '}'，立即触发降级释放而非继续挂起
  const releasedAt96 = p97.push(exact97Valid[95]);
  assert.equal(releasedAt96.length, 95);
  const rest = p97.push(exact97Valid.slice(96)).concat(p97.flush());
  assert.equal(textOf(releasedAt96.concat(rest)), exact97Valid);
});

test("17. 流式 1 字符前瞻挂起与半截码零裸露", () => {
  const p = createStreamParser();
  assert.deepEqual(p.push("好"), []);
  assert.deepEqual(p.push("#12"), []);
  const out = p.push("3206");
  assert.equal(out.length, 1);
  assert.equal(out[0].char, "好");
  assert.equal(out[0].color, "#7dd3fc");
  assert.equal(out[0].delayMs, 180);

  assert.deepEqual(p.push("{c:#ff"), []);
  const out2 = p.push("6b81}hi{/}");
  assert.equal(textOf(out2), "hi");
  assert.equal(out2[0].color, "#ff6b81");
  assert.deepEqual(p.flush(), []);
});

test("18. 未闭合语义标签 flush() 保留已应用样式，残余前缀降级纯文本", () => {
  const tokens = parseStyledText("{c:5,s:1.5}留住样式{c:#ff");
  assert.equal(textOf(tokens), "留住样式{c:#ff");
  assert.equal(tokens[0].color, "#6ee7b7");
  assert.equal(tokens[0].scale, 1.5);
  assert.equal(tokens[4].char, "{");
  assert.equal(tokens[4].color, "#6ee7b7");
});

test("19. 跨 chunk 劈裂 UTF-16 代理对 Emoji（🐳#124200）无乱码", () => {
  const whale = "🐳";
  assert.equal(whale.length, 2);
  const p = createStreamParser();
  assert.deepEqual(p.push(whale[0]), []);
  assert.deepEqual(p.push(whale[1]), []);
  const out = p.push("#124200");
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], {
    char: "🐳",
    color: "#7dd3fc",
    scale: 1.25,
    anim: "bounce",
    amp: 2,
    delayMs: 42
  });
  assert.deepEqual(p.flush(), []);
});

test("20. 换行归一（\\r\\n / \\r / 跨 chunk \\r+\\n）且 delayMs=0", () => {
  const p = createStreamParser();
  const out = [
    ...p.push("{c:2,a:shake,v:3,d:200}A\r"),
    ...p.push("\nB\rC\nD{/}"),
    ...p.flush()
  ];
  assert.equal(textOf(out), "A\nB\nC\nD");
  const newlines = out.filter((t) => t.char === "\n");
  assert.equal(newlines.length, 3);
  for (const nl of newlines) {
    assert.equal(nl.delayMs, 0);
    assert.equal(nl.anim, "none");
    assert.equal(nl.amp, 0);
    assert.equal(nl.color, "#ff6b81");
  }
});

test("21. 隐式标点停顿与 ASCII 单句点防误伤（URL/版本号）", () => {
  const tokens = parseStyledText("a，b、c,d。e！f？g!h?i…v1.2.3");
  const delayByChar = (target) => tokens.find((t) => t.char === target).delayMs;
  assert.equal(delayByChar("a"), 42);
  assert.equal(delayByChar("，"), 162);
  assert.equal(delayByChar("、"), 162);
  assert.equal(delayByChar(","), 162);
  assert.equal(delayByChar("。"), 282);
  assert.equal(delayByChar("！"), 282);
  assert.equal(delayByChar("？"), 282);
  assert.equal(delayByChar("!"), 282);
  assert.equal(delayByChar("?"), 282);
  assert.equal(delayByChar("…"), 202);
  assert.equal(delayByChar("."), 42);
});

test("22. reset() 在各类挂起态下彻底清空状态无泄漏", () => {
  const p = createStreamParser();
  p.push("@#222200{c:3,s:1.5}好#12");
  p.reset();
  const clean1 = [...p.push("OK"), ...p.flush()];
  assert.deepEqual(clean1, [
    { char: "O", color: "#f8fbff", scale: 1.0, anim: "none", amp: 0, delayMs: 42 },
    { char: "K", color: "#f8fbff", scale: 1.0, anim: "none", amp: 0, delayMs: 42 }
  ]);

  p.push("{c:#ff");
  p.reset();
  p.push("🐳"[0]);
  p.reset();
  const clean2 = [...p.push("X"), ...p.flush()];
  assert.equal(clean2.length, 1);
  assert.equal(clean2[0].char, "X");
});

test("23. 黄金不变量：全量混合夹具批量解析与 1/2/3/固定种子随机 UTF-16 切片 100% 等价", () => {
  for (const sample of fixtures.goldenInvariantSamples) {
    const expected = parseStyledText(sample);
    assert.deepEqual(streamFixedSlices(sample, 1), expected, `chunk=1 mismatch: ${sample}`);
    assert.deepEqual(streamFixedSlices(sample, 2), expected, `chunk=2 mismatch: ${sample}`);
    assert.deepEqual(streamFixedSlices(sample, 3), expected, `chunk=3 mismatch: ${sample}`);
    assert.deepEqual(streamSeededRandomSlices(sample, 20261227), expected, `rand mismatch: ${sample}`);
  }
});

test("24. 自定义色板覆盖与缺省槽回退槽 0", () => {
  const custom = { "0": "#112233", "2": "#AABBCC", Z: "#ffffff", "3": "invalid" };
  const tokens = parseStyledText("A#010000B#210000C#310000", { palette: custom });
  assert.equal(tokens[0].color, "#112233");
  assert.equal(tokens[1].color, "#aabbcc");
  assert.equal(tokens[2].color, DEFAULT_PALETTE["3"]);
});

test("25. 出厂 default-palette.json 与内置 DEFAULT_PALETTE 100% 一致", () => {
  assert.deepEqual(defaultPaletteJson, DEFAULT_PALETTE);
});

test("26. presets CRUD、浅拷贝隔离与同名覆盖", () => {
  const store = createPresetStore(defaultPresetsJson);
  assert.ok(store.list().includes("greeting"));
  assert.equal(store.get("nonexistent"), null);

  const got = store.get("greeting");
  got.template = "MUTATED";
  got.defaults.user = "HACKED";
  assert.notEqual(store.get("greeting").template, "MUTATED");
  assert.equal(store.get("greeting").defaults.user, "小伙伴");

  store.register("custom", { template: "Hi {{name}}", defaults: { name: "鲸鱼" }, description: "测试" });
  assert.equal(textOf(store.render("custom")), "Hi 鲸鱼");
  store.register("custom", { template: "Yo {{name}}" });
  assert.equal(textOf(store.render("custom")), "Yo ");
  assert.equal(store.remove("custom"), true);
  assert.equal(store.remove("custom"), false);
});

test("27. presets 参数校验与唯一错误契约（TypeError / RangeError）", () => {
  assert.throws(() => createPresetStore(null), TypeError);
  assert.throws(() => createPresetStore([]), TypeError);
  const store = createPresetStore();
  assert.throws(() => store.register("", { template: "x" }), TypeError);
  assert.throws(() => store.register("k", "not-object"), TypeError);
  assert.throws(() => store.register("k", { template: 123 }), TypeError);
  assert.throws(() => store.register("k", { template: "x", defaults: { a: 1 } }), TypeError);
  assert.throws(() => store.register("k", { template: "x", description: 42 }), TypeError);
  assert.throws(() => store.render("missing"), RangeError);
  store.register("ok", { template: "{{v}}" });
  assert.throws(() => store.render("ok", []), TypeError);
});

test("28. presets 变量优先级（vars > defaults > ''）与出厂预设全量可渲染", () => {
  const store = createPresetStore(defaultPresetsJson);
  for (const key of store.list()) {
    const tokens = store.render(key);
    assert.ok(tokens.length > 0, `Preset ${key} rendered empty`);
  }
  const overridden = store.render("ai_task_done", { task: "编译" });
  assert.ok(textOf(overridden).startsWith("编译 已经跑完啦！"));
  assert.equal(overridden[0].color, "#6ee7b7");

  store.register("no_default", { template: "[{{missing}}]" });
  assert.equal(textOf(store.render("no_default")), "[]");
});

test("29. presets 变量防样式码注入（escapeVars=true 默认 vs escapeVars=false 受控）", () => {
  const store = createPresetStore(defaultPresetsJson);
  const payload = fixtures.injectionVarsSample.task;

  const safeTokens = store.render("ai_task_done", { task: payload });
  const safeText = textOf(safeTokens);
  assert.ok(safeText.startsWith(`${payload} 已经跑完啦！`));
  // 注入文本整体必须继承 @#514100 的薄荷绿样式，且不被内部的 @#242300 或 {c:2} 劫持
  const payloadLen = [...payload].length;
  for (let i = 0; i < payloadLen; i += 1) {
    assert.equal(safeTokens[i].color, "#6ee7b7", `Token ${i} color hijacked`);
  }

  const rawTokens = store.render("ai_task_done", { task: "{c:2}红字{/}" }, { escapeVars: false });
  assert.ok(textOf(rawTokens).startsWith("红字 已经跑完啦！"));
  assert.equal(rawTokens[0].color, "#ff6b81");
});

test("30. 核心包零 node:* IO 静态边界校验（可移植浏览器/桌面壳）", () => {
  for (const rel of ["packages/text-engine/parser.js", "packages/text-engine/presets.js"]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.ok(!/\bfrom\s+["']node:/.test(src), `${rel} must not import node:*`);
    assert.ok(!/\brequire\s*\(/.test(src), `${rel} must not use require()`);
  }
});

function runBenchmarks() {
  const input10k = build10kMixedInput();
  for (let i = 0; i < BENCH_WARMUP_RUNS; i += 1) {
    parseStyledText(input10k);
    streamFixedSlices(input10k, 3);
  }
  const batchSamples = [];
  const streamSamples = [];
  let tokenCount = 0;
  for (let i = 0; i < BENCH_SAMPLE_RUNS; i += 1) {
    const t0 = performance.now();
    const batchOut = parseStyledText(input10k);
    batchSamples.push(performance.now() - t0);
    tokenCount = batchOut.length;

    const t1 = performance.now();
    const streamOut = streamFixedSlices(input10k, 3);
    streamSamples.push(performance.now() - t1);
    if (i === 0) {
      assert.deepEqual(streamOut, batchOut, "10k benchmark batch vs stream(3) mismatch");
    }
  }
  return {
    inputChars: input10k.length,
    outputTokens: tokenCount,
    warmupRuns: BENCH_WARMUP_RUNS,
    sampleRuns: BENCH_SAMPLE_RUNS,
    batchP95Ms: percentile95(batchSamples),
    streamChunk3P95Ms: percentile95(streamSamples),
    budgets: { batchP95Ms: BATCH_P95_BUDGET_MS, streamChunk3P95Ms: STREAM_P95_BUDGET_MS }
  };
}

function main() {
  const startMs = performance.now();
  let passed = 0;
  const failures = [];

  for (const tc of tests) {
    try {
      tc.fn();
      passed += 1;
    } catch (err) {
      failures.push({ name: tc.name, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const benchmarks = runBenchmarks();
  if (benchmarks.batchP95Ms >= BATCH_P95_BUDGET_MS) {
    failures.push({
      name: "BENCH. batch 10k P95 budget",
      error: `batchP95Ms=${benchmarks.batchP95Ms} >= ${BATCH_P95_BUDGET_MS}`
    });
  }
  if (benchmarks.streamChunk3P95Ms >= STREAM_P95_BUDGET_MS) {
    failures.push({
      name: "BENCH. stream(chunk=3) 10k P95 budget",
      error: `streamChunk3P95Ms=${benchmarks.streamChunk3P95Ms} >= ${STREAM_P95_BUDGET_MS}`
    });
  }

  const totalDurationMs = Number((performance.now() - startMs).toFixed(1));
  const exitCode = failures.length === 0 ? 0 : 1;
  const report = {
    taskId: "TASK-001",
    timestamp: new Date().toISOString(),
    nodeVersion: process.version,
    durationMs: totalDurationMs,
    tests: { total: tests.length, passed, failed: failures.length, failures },
    benchmarks,
    exitCode
  };

  console.log("=== TASK-001 Parser & Presets Unit Gate ===");
  console.log(`Runtime: Node ${process.version} | Duration: ${totalDurationMs} ms`);
  console.log(`Unit Tests: ${passed}/${tests.length} passed (${failures.length} failed)`);
  console.log(
    `10k Mixed Bench (5 warmup, 20 runs, ${benchmarks.outputTokens} tokens): ` +
      `batch P95 = ${benchmarks.batchP95Ms} ms (< ${BATCH_P95_BUDGET_MS} ms) | ` +
      `stream(chunk=3) P95 = ${benchmarks.streamChunk3P95Ms} ms (< ${STREAM_P95_BUDGET_MS} ms)`
  );

  if (WRITE_REPORT) {
    const outDir = path.join(REPO_ROOT, "docs/evidence/TASK-001");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log("Evidence written: docs/evidence/TASK-001/report.json");
  }

  if (failures.length > 0) {
    console.error("\nFAILED:");
    for (const f of failures) console.error(`  - ${f.name}: ${f.error}`);
    process.exit(1);
  }
  console.log("\nPASSED (ExitCode=0)");
}

main();
