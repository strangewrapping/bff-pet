---
tier: L2
status: completed
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-001
---

# TASK-001：样式码三模流式解析器与预设模板管理

## 1. 背景、目标与环境快照
* **阶段与目标**：第一部分（`@bff-pet/text-engine` · 1/3），实现零外部依赖、零 `node:*` IO 的纯 ESM 三模流式解析器（`parser.js`）与纯内存预设管理器（`presets.js`），编译为统一 `GlyphToken[]`。
* **前置依赖**：`docs/specs/TEXT_ENGINE_SPEC.md`、`docs/specs/CODE_STYLE.md`、`docs/research/RES-001-canvas-rich-text-smoke.md`。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell 5.1（禁 `&&`，用 `;`；用户命令首行按 `AGENTS.local.md` 加 `cd`）。

## 2. 开发前开源调研结论
* **调研**：`docs/research/RES-001-canvas-rich-text-smoke.md`（`phaser3-rex-notes` / `godotengine/godot`，均为 MIT）。采用“编译为扁平字形表、解耦帧渲染”思路，并针对 LLM 推流补有界前缀缓冲状态机；零运行时依赖。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 `GlyphToken` 与常量契约（全字段锁定）
| 字段 | 类型 | 精确取值域与默认值 |
| :--- | :--- | :--- |
| `char` | `string` | 单个 Unicode 码点或归一化 `\n` |
| `color` | `string` | 小写 `#rrggbb`（默认槽 `0`：`#f8fbff`）；缺失槽回退槽 `0` |
| `scale` | `number` | 倍率；`SCALE_TABLE`：`0:0.75, 1:1.0, 2:1.25, 3:1.5, 4:1.85`；标签 `s` 钳位 `[0.5, 2.5]` |
| `anim` | `string` | `snake_case`；`ANIM_TABLE`：`0:"none", 1:"jitter", 2:"shake", 3:"wave", 4:"bounce", 5:"breathe", 6:"rainbow"` |
| `amp` | `number` | **像素振幅（px）**；`AMP_TABLE`：`0:0, 1:1, 2:2, 3:3.5` |
| `delayMs` | `number` | 字后停顿整数 ms（`>= 0`）；`DEFAULT_CHAR_DELAY_MS = 42` |

### 3.2 三模语法、优先级与流式状态机
* **公开 API（`parser.js`）**：导出 `DEFAULT_PALETTE`（`0-9` 规格色 + `A-F` 扩展默认色）、`SCALE_TABLE`、`ANIM_TABLE`、`AMP_TABLE`、`DEFAULT_CHAR_DELAY_MS`、`parseStyledText(input, options?) => GlyphToken[]`、`createStreamParser(options?) => { push(chunk), pushLiteral(text), flush(), reset() }`。
* **三模优先级**：`单字码 字#CSAVDD > 内层 {...} 栈顶 > 外层 @#CSAVDD 区间 > 默认样式`。单字码仅覆写该单字不改外层态；`@#CSAVDD` 覆盖式区间（`@#0` 重置，**不吞紧随空格**）；`{...}` 栈式嵌套（`{/}` 弹栈，多余 `{/}` 降级纯文本）。
* **语义标签 `{c:,s:,a:,v:,d:}...{/}`**：仅键非空、全属 `{c,s,a,v,d}` 且值均合法时生效，否则**整标签降级纯文本**。`c`=`#rrggbb` 或槽 `0-9/A-F`（忽略大小写）；`s`=有限数钳位 `[0.5,2.5]`；`a`=7 态枚举或 `0..6`；`v`=整数 `0..3`（映射 px）；`d`=整数 `[0,3000]` 作用于区间内每个非换行字符。
* **1 字符前瞻与代理对**：因 `字#CSAVDD` 后置，流式 `push("好")` 必须挂起 1 字符等下字符（非 `#` 即吐）或 `flush()`；按 **UTF-16 码元 / 码点**切片时，跨 chunk 拆裂的高代理（`0xD800..0xDBFF`）暂挂与下片低代理拼接，不劈裂 Emoji。
* **防误伤与快释放**：`##` 转 `#`；非法 `#`/`@#` 降级纯文本。普通花括号（`{"a":1}`、`{foo}`）逐字校验前缀，**首字符或键名违规即刻释放**；合法前缀超 `96` 字符（含 `{}`）未闭即释放；`flush()` 保留未闭标签已输出样式，仅释放残余前缀。
* **换行与标点**：`\r\n`/`\r` 归一 `\n`（`delayMs: 0, anim: "none", amp: 0`）。无显式 `DD`/`d` 时：基准 `42ms`，`，、,` `+120ms`，`。！？!?` `+240ms`，`…` 逐字 `+160ms`（ASCII 单 `.` 不停顿防误伤 URL/版本号）；`DD=01..99` 为 `DD * 30ms`。

### 3.3 `presets.js` 与跨环境边界
* **零 `node:*` IO**：`packages/text-engine/*.js` 严禁引入 `node:fs` 或直读外部 JSON；`parser.js` 内置 `DEFAULT_PALETTE`，`presets.js` 纯内存接收注入对象；测试层读取 `data/defaults/*.json` 注入并断言与内置色板一致。
* **出厂 JSON**：`default-palette.json` 为 `0-9/A-F -> #rrggbb`；`default-presets.json` 每条统一 `{ template: string, defaults?: Record<string,string>, description?: string }`。
* **唯一契约（`presets.js`）**：`createPresetStore(initialPresets?) => { get, list, register, remove, render }`：
  * `register(key, entry)`：非空 `key` + 含字符串 `template` 对象，否则抛 `TypeError`，同名覆盖。
  * `get(key)` 返回浅拷贝或 `null`；`remove(key)` 返回 `boolean`。
  * `render(key, vars = {}, options = {}) => GlyphToken[]`：未知 `key` 抛 `RangeError`；`{{var}}` 取 `vars[k] ?? entry.defaults?.[k] ?? ""`；默认 `escapeVars: true` 经 `pushLiteral()` 注入（继承当前样式、防样式码注入），`false` 允许受控注入。
* **Non-Goals**：严禁编写 Canvas/DOM 渲染、粒子烟雾、调试台或二/三阶段逻辑。

## 4. 改动边界与回滚方案
* **Allowed Write（严格白名单）**：
  * `packages/text-engine/package.json`（`{"name":"@bff-pet/text-engine","version":"0.1.0","type":"module","private":true}`）
  * `packages/text-engine/parser.js`、`packages/text-engine/presets.js`
  * `data/defaults/palettes/default-palette.json`、`data/defaults/presets/default-presets.json`
  * `tests/fixtures/text_engine_cases.json`、`tests/unit/test_parser_presets.mjs`
  * `docs/evidence/TASK-001/report.json`（仅 `--write-report` 生成）
  * `docs/tasks/active/TASK-001-style-parser-presets.md`（仅状态与 §6/§7 回填）、`AGENTS.md`（仅闭环状态）
* **Forbidden**：`FROZEN_REGISTRY.md` 冻结文件、`legacy/`、`docs/specs/*` 及所有白名单外路径。
* **回滚**：任务书获批后先 commit `RES-001` 与 `TASK-001` 作为开工前基线；失败时回退至该提交并删白名单新建文件。

## 5. 验收门禁与实测要求
* **夹具与黄金不变量**：`tests/fixtures/text_engine_cases.json` 覆盖全部边界（含 JSON 花括号快释放、跨 chunk 代理对、`reset()` 挂起清零、`96/97` 标签长度、变量防注入、出厂色板一致）；全量混合用例下 `parseStyledText(text)` 与 `createStreamParser()` 按 `1/2/3/固定种子随机` UTF-16 切片（`push+flush`）结果 `100% deepStrictEqual`。
* **必跑命令（PowerShell 5.1 安全子作用域，失败不关终端）**：
  ```powershell
  cd "<REPO_ROOT>"
  & {
    node --check packages/text-engine/parser.js; if ($LASTEXITCODE -ne 0) { return }
    node --check packages/text-engine/presets.js; if ($LASTEXITCODE -ne 0) { return }
    node tests/unit/test_parser_presets.mjs; if ($LASTEXITCODE -ne 0) { return }
    node tests/smoke/check_repo_rules.mjs
  }
  ```
* **证据与性能**：默认运行不写文件；传 `--write-report` 生成 `docs/evidence/TASK-001/report.json`（`taskId, timestamp, nodeVersion, tests, benchmarks, exitCode`）。10k 字符三模混合文本 5 次 warmup / 20 次采样：批量 P95 `< 30 ms`，chunk=3 流式 P95 `< 45 ms`；单测 ≥ 28 条 `100%` 通过，`check_repo_rules.mjs` `0 issues`。

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`2026-12-27` | `Node v20.17.0`（Windows 10 PowerShell 5.1 人工复跑 + 自动化门禁双验证）
* **量化实测输出**：
  * 语法检查（`parser.js` / `presets.js` / `test_parser_presets.mjs`）：`ExitCode = 0`
  * 单元测试：`30/30 passed (0 failed)`（自动化耗时 `394.9 ms`，用户本机复跑 `323.9 ms`；黄金不变量 `1/2/3/随机` UTF-16 切片 100% 等价）
  * 10,000 字符三模混合压测（5 warmup / 20 采样，产出 `2824` tokens）：证据基线 `batch P95 = 7.616 ms`（< 30 ms）、`stream(chunk=3) P95 = 7.972 ms`（< 45 ms）；用户本机复跑 `batch P95 = 7.096 ms`、`stream(chunk=3) P95 = 7.454 ms`
  * 规范与防泄露门禁（`check_repo_rules.mjs`）：`PASSED (0 issues, ExitCode=0)`，`Git Privacy: OK (noreply)`，`Frozen: 2/2 Locked`，`Open Patches: 0/3`，`Privacy-Scanned: 24`
* **证据与补丁核查**：`docs/evidence/TASK-001/report.json`；`无 [TEMP-PATCH]`；`runtime/scratch/` 无残留；已同步 `AGENTS.md` 并归档至 `docs/tasks/archive/`。

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`completed` — 全部门禁通过并获用户本地复跑确认，已收口归档。
