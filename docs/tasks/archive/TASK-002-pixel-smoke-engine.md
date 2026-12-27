---
tier: L2
status: completed
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-002
---

# TASK-002：离屏像素采样与 MC 火把方块烟雾引擎

## 1. 背景、目标与环境快照
* **目标**：第一部分（`@bff-pet/text-engine` · 2/3），实现零外部依赖、零 `node:*` IO、零 DOM 硬绑定的纯 ESM 烟雾引擎 `smoke.js`（稀疏像素采样、波浪起烟、三阶段方块缩阶、`400` 定长池）。
* **前置依赖**：`docs/specs/TEXT_ENGINE_SPEC.md`、`docs/specs/CODE_STYLE.md`、`docs/research/RES-001-canvas-rich-text-smoke.md`、`packages/text-engine/package.json`。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；PowerShell 5.1（禁 `&&`，用 `;`；用户命令首行加 `cd`）。

## 2. 开发前开源调研结论
* **调研**：`docs/research/RES-001-canvas-rich-text-smoke.md`（`ZachSaucier/Disintegrate`，MIT）。借鉴离屏 `getImageData()` 步长抽样与水平波浪延迟，改用预分配定长池（`400` 上限）及热路径零分配规避 GC 抖动。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 具名常量与视觉生命周期（全字段锁定）
* **导出常量**：`MAX_SMOKE_PARTICLES = 400`、`DEFAULT_SAMPLE_STEP = 2`（`2`/`3`）、`DEFAULT_SMOKE_DENSITY = 0.58`（规格 `0.50..0.65`）、`DEFAULT_ALPHA_THRESHOLD = 96`、`DEFAULT_WAVE_SPREAD_MS = 180`、`DEFAULT_JITTER_MS = 80`、`DEFAULT_LIFE_MIN_MS = 560`、`DEFAULT_LIFE_MAX_MS = 820`、`MAX_DT_MS = 100`、`SMOKE_COLORS = Object.freeze({ bright: "#e2e8f0", mid: "#94a3b8", dark: "#525c70" })`。
* **波浪与运动基准**：`delayMs = clamp(localX / Math.max(1, lineWidth), 0, 1) * waveSpreadMs + rng() * jitterMs`，初始 `ageMs = -delayMs`（`<0` 等待态不移动不绘制；`>=0` 激活；`>=lifeMs` 消亡）。画布 `y` 递减为上飘，初速 `vy` 约 `-18~-36 px/s`（阻尼减速），轻微横漂 + 阶段 2 起正弦摇曳（`1~3 px`）；缩阶按**粒子中心对齐**（`Math.round(x - size / 2), Math.round(y - size / 2)`）。
* **三阶段演变**（`p = ageMs / lifeMs`，`0 <= p < 1`）：
  | 进度 | 颜色 | 边长(px) | Alpha | 运动 |
  | :--- | :--- | :---: | :---: | :--- |
  | `0.00<=p<0.25` | `#e2e8f0` | `4` | `0.95` | 初速上浮 + 轻微横漂 |
  | `0.25<=p<0.65` | `#94a3b8` | `p<0.48?3:2` | `0.95->0.55` | 持续上浮 + 正弦摇曳 |
  | `0.65<=p<1.00` | `#525c70` | `p<0.82?2:1` | `0.55->0.00` | 阻尼减速 + 线性淡出 |

### 3.2 公开 API 与唯一错误契约（`packages/text-engine/smoke.js`）
* **约束**：单文件 `≤ 340` 行、单函数 `≤ 50` 行；禁 `node:*` 及硬访问 `window`/`document`；`update()`/`render()` 热路径**零对象分配**（复用定长池）。
* **`sampleImageDataToPixels(imageData, options?) => Array<{ localX, localY }>`**：
  * `imageData` 须含非负整数 `width`/`height` 与足长 `data`（`>= width*height*4`），非法 `imageData` 或非函数 `rng` 抛 `TypeError`；零尺寸返 `[]`。
  * **块内过阈采样**（防 12px 字 1px 细笔画漏采）：`step×step` 块内行优先取首个 `alpha > 0 && alpha >= alphaThreshold` 像素为代表点，再按 `rng() < density` 保留。
  * `step` 非整数 `2`/`3`、`alphaThreshold` 越 `[0,255]`、`density` 越 `[0,1]`（含非有限数）抛 `RangeError`。
* **`createSmokeSystem(options?)`**（`maxParticles` 有限数钳位 `[1,400]` 默认 `400`，非有限抛 `RangeError`；非函数 `rng` 抛 `TypeError`；`lifeMinMs<=0 || lifeMaxMs<=0 || lifeMinMs>lifeMaxMs`、`waveSpreadMs<0`、`jitterMs<0` 或非有限采样/寿命参数抛 `RangeError`）：
  * `spawnFromImageData(imageData, originX, originY, options?) => number`：校验 `imageData` 及有限 `originX`/`originY`（`TypeError`），默认 `lineWidth = imageData.width`，返本次写入数（淘汰亦计 `totalSpawned`）。
  * `spawnFromPoints(points, originX, originY, lineWidth, options?) => number`：非法抛 `TypeError`，返写入数。
  * `update(dtMs) => number`：非有限抛 `TypeError`；`<=0` 不变更返 `activeCount`；`>100` 钳位 `100ms`。回收 `ageMs>=lifeMs` 并累加 `totalExpired`，返 `activeCount`。
  * `render(ctx) => number`：**先校验** `ctx` 含 `save/restore/fillRect`（否则 `TypeError`，空池亦然），再对 `visibleCount===0` 早返 `0`。`save/restore` 内重置 `ctx.shadowBlur = 0`（隔离字体暗晕），中心对齐 `Math.round` `fillRect` 画直角方块，返绘制数。
  * `clear() => void`：仅清活跃粒子（`activeCount = waitingCount = visibleCount = 0`），保留 `capacity` 与累计统计。
  * `getStats() => { activeCount, waitingCount, visibleCount, capacity, peakActive, totalSpawned, totalEvicted, totalExpired }`：未 `clear()` 前守恒 `totalSpawned - totalEvicted - totalExpired === activeCount`。
  * `getActiveSnapshot() => Array<{ x, y, ageMs, lifeMs, size, color, alpha }>`：返回只读快照。
* **满池淘汰**：空槽优先；满池优先淘汰已显影最老粒子（`ageMs>=0` 取 `max(ageMs)`，同龄取 `min(seq)`）；若全为等待态，按 `min(seq)`（FIFO）淘汰，累加 `totalEvicted`。
* **Non-Goals**：禁写折行排版、四层抗背景渲染、调试台 HTML 或改 `parser.js` / `presets.js`。

## 4. 改动边界与回滚方案
* **Allowed Write**：`packages/text-engine/smoke.js`、`tests/unit/test_smoke_engine.mjs`、`docs/evidence/TASK-002/report.json`（仅 `--write-report`）、`docs/tasks/active/TASK-002-pixel-smoke-engine.md`（状态与 §6/§7，闭环移入 `archive/`）、`AGENTS.md`（仅闭环状态）。
* **Forbidden**：`FROZEN_REGISTRY.md` 冻结文件、`parser.js`、`presets.js`、`legacy/`、`docs/specs/*` 及白名单外路径。
* **回滚**：批准后先 commit 本任务书作开工基线；失败时回退该提交并删白名单新建文件。

## 5. 验收门禁与实测要求
* **必测（≥ 25 条）**：空/全透明图、`alphaThreshold`（含 `0` 跳全透明）、1px 细笔画块内不漏采、`step=2/3` 与 50%~65% 稀疏率、波浪单调性与 `localX` 钳位、等待态不动不绘、三阶段/中心缩阶/`y` 上飘、`render(null)` 空池先抛 `TypeError`、`shadowBlur=0` 与 `save/restore` 配平、5000 洪峰 `<=400` 且已显影优先/等待态 FIFO 淘汰序、记账守恒、`dtMs` 钳位、`clear()` 保统计与复用、PRNG 可复现、全量 `TypeError`/`RangeError`、零 `node:*`/DOM 校验。
* **必跑命令（PowerShell 5.1 安全子作用域，失败不关终端）**：
  ```powershell
  cd "<REPO_ROOT>"
  & {
    node --check packages/text-engine/smoke.js; if ($LASTEXITCODE -ne 0) { return }
    node tests/unit/test_smoke_engine.mjs; if ($LASTEXITCODE -ne 0) { return }
    node tests/smoke/check_repo_rules.mjs
  }
  ```
* **证据与满载压测 SLA**：默认不写文件；`--write-report` 生成与 `TASK-001` 同构的 `docs/evidence/TASK-002/report.json`（顶层 `taskId, timestamp, nodeVersion, durationMs, tests, benchmarks, exitCode`）。压测 `50` warmup + `1000` 采样（`dtMs=16.67`），用 `lifeMinMs=lifeMaxMs=20000, waveSpreadMs=0, jitterMs=0`（横跨三阶段不早亡）且帧计时外兜底补满，全程 `activeCount===visibleCount===400`，`benchmarks` 记 `minActiveCount`/`minVisibleCount`（须 `===400`）；`update()` 与 `update()+mock render()` P95 均 `< 4.0 ms`；单测 `100%`，`check_repo_rules.mjs` `0 issues`。

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`2026-12-27` | `Node v20.17.0`（Windows 10 PowerShell 5.1 自动化门禁全套实测）
* **量化实测输出**：
  * 语法与结构检查：`smoke.js`（`328` 行 ≤ 340，最长函数 `34` 行 ≤ 50，无 BOM UTF-8 + LF）与 `test_smoke_engine.mjs` 均 `node --check` `ExitCode=0`
  * 单元测试：`29/29 passed (0 failed)`（总耗时 `145.02 ms`；默认只读不落盘已校验；`TASK-001` 回归 `30/30 passed`）
  * 满载 400 粒子压测（50 warmup + 1000 帧，`dtMs=16.67`，全程 `minActiveCount=400, minVisibleCount=400`）：
    * `update()`：`P50 = 0.0405 ms`，`P95 = 0.0573 ms`（< 4.0 ms），`Max = 0.3261 ms`
    * `update() + mock render()`：`P50 = 0.0492 ms`，`P95 = 0.0562 ms`（< 4.0 ms），`Max = 0.3978 ms`
  * 规范与防泄露门禁（`check_repo_rules.mjs`）：`PASSED (0 issues, ExitCode=0)`，`Git Privacy: OK (noreply)`，`Frozen: 2/2 Locked`，`Open Patches: 0/3`
* **证据与补丁核查**：`docs/evidence/TASK-002/report.json`；无 `[TEMP-PATCH]`；无 `runtime/` 临时残留；已更新 `AGENTS.md` 并归档至 `docs/tasks/archive/`。

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`completed` — 全部门禁通过并生成证据报告，已收口归档；下一步起草并推进 `TASK-003`（`renderer.js`、`index.js`、`hosts/sandbox-demo/` 四背景调试台）及第一部分整包签收冻结。
