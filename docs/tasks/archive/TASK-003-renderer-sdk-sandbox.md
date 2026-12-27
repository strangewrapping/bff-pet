---
tier: L2
status: completed
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-003
---

# TASK-003：四层抗背景手写排版渲染器、统一 SDK 与四背景调试台

## 1. 背景、目标与环境快照
* **目标**：第一部分(3/3)，交付纯 ESM 排版位姿模块 `layout.js`、四层抗背景渲染器 `renderer.js`、统一 SDK `index.js`、按视觉反馈调优的稀疏大颗粒 `smoke.js` 及离线四背景调试台 `hosts/sandbox-demo/`，打通“解析 → 显字 → 手写排版/7 态动效 → 先上移一行再离屏化烟 → 抢占”全链路。
* **依赖**：`docs/specs/{TEXT_ENGINE_SPEC.md,ARCHITECTURE.md,CODE_STYLE.md}`、`docs/research/RES-001-canvas-rich-text-smoke.md`、`packages/text-engine/{package.json,parser.js,presets.js}`、`data/defaults/`。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell 7.7.1（`pwsh`，支持 `&&`/UTF-8；首行加 `cd`）。

## 2. 开发前开源调研结论
* **调研**：沿用 `docs/research/RES-001-canvas-rich-text-smoke.md`（MIT）与本机已装 SIL OFL-1.1 `LXGW WenKai`（霞鹜文楷）手写风格字体；渲染帧只读 `GlyphToken`，四层分 Pass，溢出行先上移再做无暗晕紧凑离屏采样，零运行时依赖。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 `packages/text-engine/layout.js` 与 `renderer.js`（均 `≤ 350` 行、单函数 `≤ 50` 行、零 `node:*`/DOM）
* **导出常量**：`DEFAULT_MAX_LINES=3`(`2..5`)、`DEFAULT_MAX_WIDTH=240`(`>=48`)、`DEFAULT_BASE_FONT_SIZE=20`(`10..48`)、`DEFAULT_LINE_HEIGHT_FACTOR=1.55`、`DEFAULT_LETTER_SPACING_PX=2`(`0..12`，ASCII 窄字符取 `0.5×`)、`DEFAULT_HAND_JITTER_Y_PX=0.7`(`0..4`)、`DEFAULT_HAND_TILT_DEG=5.0`(`0..6`)、`DEFAULT_LINE_SHIFT_MS=180`、`DEFAULT_OUTLINE_COLOR="#1e2138"`、`DEFAULT_OUTLINE_WIDTH=2`(`1..2`)、`DEFAULT_SHADOW_OFFSET_PX=2`、`DEFAULT_HALO_BLUR_PX=12`(`10..14`)、`DEFAULT_HALO_ALPHA=0.34`、`HALO_ALPHA_MIN=0.15`、`HALO_ALPHA_MAX=0.45`、`DEFAULT_FONT_FAMILY`（`LXGW WenKai`/`LXGW WenKai Mono`/`YouYuan`/`Segoe Print`/`KaiTi`+系统回退，**禁 `Comic Sans MS`**）。
* **手写排版、位姿与 4 Pass**：
  * **无 `ctx` 折行兜底**：支持 `options.measureGlyph(char, fontSizePx)`，缺省估算非 ASCII `fontSizePx`、ASCII `0.6*fontSizePx`，并叠加 `letterSpacingPx`（ASCII 半距）；`\n` 强换行，ASCII 词整词优先、超 `maxWidth` 硬断行；行高 `Math.ceil(baseFontSize * maxScale * lineHeightFactor)`。
  * **手写微错落与 7 态动效**：`computeCharTransform(token, charIndex, elapsedMs)` 对 `anim==="none" || amp<=0` 恒返恒等变换；排版位姿叠加确定性静态基线起伏 `handY(默认 ±0.7px, 0..4)` 与绕字心倾角 `handRotRad(默认 ±5.0°, 0..6)`（静止不抖，连续数值可实时调节），4 Pass 旋转用对称 `translate/rotate` 避免每字嵌套 `save/restore`；离屏起烟复用同一位姿。
  * **坐标与 4 Pass**：`originX`/`originY`(默认 `0,0`)、`align:"left"|"center"` 自上而下排布，禁实底框。每行 4 Pass：① 逐字暗晕(`shadowBlur:10~14`) → ② `(2,2)` 硬投影 → ③ `1~2px` 圆角硬轮廓(`lineJoin="round"`, `lineCap="round"`) → ④ 彩色正文；手写文字保留抗锯齿平滑，烟雾方块整像素锐利。
  * **先上移一行再化烟（`exitingLines`）与单 smoke 持有**：`renderer` 持有唯一 `smoke` 实例统一驱动。超 `maxLines` 时第 0 行转入 `exitingLines`，与余行同步在 `180ms` 内按 `easeOutCubic` 上移整整一行至 `originY - line0.height`（`t=0.65..1.0` 透明度淡至 `0.8` 衔接），到位后跳过 Pass ① 暗晕与阴影离屏采烟（无离屏降级 `spawnFromPoints`）；快速连续溢出时旧退出行提前在当前高位化烟；`flushAllToSmoke()`/`clear()` 同步处理 `exitingLines`。
* **API**：`computeCharTransform`、`layoutTokens`、`createTextRenderer => { appendTokens, flushAllToSmoke, clear, setBackdropLuminance, setOptions, update, render, getState, getSmokeStats }`；`render(ctx)` 先验 `save/restore/fillText/strokeText/measureText/fillRect`。

### 3.2 `packages/text-engine/smoke.js`（宽松大颗粒调优，≤ 340 行）
* `step` 扩展为整数 `[2,8]` 默认 **`5`**；`DEFAULT_SMOKE_DENSITY = 0.20`；`DEFAULT_SMOKE_SIZE_SCALE = 1.2`（钳位 `[0.5,2.0]`）；颗粒基准 **`6→5→3→2px`**（默认 `1.2x` 呈 `7→6→4→2px`）；慢速长距离上浮（`waveSpreadMs=320`、`jitterMs=140`、`life=1800~2600ms`、`vy=-26~-38 px/s`、温和阻尼 `0.94/0.78`，平均上飘 `~68px`）；绘制保持整像素锐利（`imageSmoothingEnabled = false`）；`MAX_SMOKE_PARTICLES = 400`、满池淘汰与记账守恒契约不变。

### 3.3 `packages/text-engine/index.js` 与 `hosts/sandbox-demo/`
* `index.js`（`≤ 350` 行）：重导出 `parser`/`presets`/`smoke`/`layout`/`renderer`，`createTextOverlay` 保持既有打字机、`busy`（不含烟雾）、`say.stream` 同 `id` 续推、低优不打断高优抢占表、FIFO 队列(`16`/`queue_full`) 与 `dispatch()` 统一返回。
* `hosts/sandbox-demo/`：离线原生 ESM（`package.json` 声明 `type:module`，零 CDN）；修 `refreshCanvases()` 漏重绘前景 Bug，2×2 宫格 `originY >= 96` 防烟雾撞标签；新增颗粒倍率 `sizeScale`、步长 `2..8`、密度、字距、基线起伏 `0..4px` 与字形倾角 `0..6°` 连续滑条（通过 `overlay.setOptions` 实时微调，不做开关），`measureGlyph` 对齐新字体栈。
* **Non-Goals**：禁改 `parser.js`/`presets.js` 与冻结资产；禁引打包器/框架；禁写二/三阶段逻辑。

## 4. 改动边界与回滚方案
* **Allowed Write**：`docs/specs/TEXT_ENGINE_SPEC.md`、`docs/tasks/BACKLOG.md`、`packages/text-engine/{layout.js,renderer.js,index.js,smoke.js}`、`hosts/sandbox-demo/{package.json,index.html,demo.js,styles.css}`、`tests/unit/{test_renderer_sdk.mjs,test_smoke_engine.mjs}`、`docs/evidence/TASK-003/{report.json,*.png}`（≤ 3 张、≤ 2 MB）、`docs/evidence/TASK-002/report.json`（随 `smoke.js` 更新复跑）、`docs/tasks/active/TASK-003-renderer-sdk-sandbox.md`、`AGENTS.md`。
* **Forbidden**：`FROZEN_REGISTRY.md` 冻结文件、`parser.js`、`presets.js`、`legacy/` 及白名单外路径。
* **回滚**：失败时回退至基线提交 `a2541dd` 并删新建白名单文件。

## 5. 验收门禁与实测要求
* **必测**：`test_smoke_engine.mjs`（≥ 29 条，含 `step=2..8`、`sizeScale`、`6->5->3->2`）+ `test_renderer_sdk.mjs`（≥ 34 条，增测手写字距/起伏/倾角、`exitingLines` 先上移再起烟零遮挡与快速溢出防堆积）；满载 3 行 + 400 粒子 500 帧 `P95 < 4.0 ms`。
* **必跑命令（PowerShell 7）**：
  ```powershell
  cd "<REPO_ROOT>"
  node --check packages/text-engine/smoke.js && node --check packages/text-engine/layout.js &&
    node --check packages/text-engine/renderer.js && node --check packages/text-engine/index.js &&
    node --check hosts/sandbox-demo/demo.js && node tests/unit/test_renderer_sdk.mjs &&
    node tests/unit/test_parser_presets.mjs && node tests/unit/test_smoke_engine.mjs &&
    node tests/smoke/check_repo_rules.mjs
  ```
* **视觉快照实测**：本地启服捕获 2 张 PNG（`four_backdrops_2x2.png` + `smoke_burst_moment.png`），**程序化校验前景像素非空白**后再交用户人工视觉签收归档。

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`2026-12-27` | `Node v20.17.0`（Win10 自动化门禁 + 用户实机四背景/手写参数/LXGW WenKai 视觉签收）
* **量化实测输出**：
  * 规模与语法：`smoke.js`(327行)、`layout.js`(233行)、`renderer.js`(264行)、`index.js`(258行)、`demo.js` 均 `node --check` `ExitCode=0`
  * 单测全绿：`TASK-003` `34/34`、`TASK-002` `29/29`、`TASK-001` `30/30`（0 failed）
  * 满载压测（3 行+400 粒子 500 帧，`minVisibleParticles=400, minActiveLines=3`）：`P50=0.0881ms` / `P95=0.2965ms`（< 4ms）/ `Max=1.1985ms`；`smoke` 400 满载 `P95=0.0794ms`
  * 门禁：`check_repo_rules.mjs` `PASSED (0 issues)`，`Privacy-Scanned: 38`，`Open Patches: 0/3`
* **视觉签收与补丁核查**：冻结前修正连续多行溢出提前化烟坐标为 `Math.min(ex.currentY, ex.targetY)`，重捕 `docs/evidence/TASK-003/{four_backdrops_2x2.png,smoke_burst_moment.png}`（总计 524KB ≤ 2MB）并更新 `report.json`；核心 6 模块首行加 `[FROZEN]` 并以 64 位 SHA-256 入 `FROZEN_REGISTRY.md`，打 `milestone-p1-v1.0` Tag；无 `[TEMP-PATCH]`。

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`completed` — 第一部分已整包冻结（`CORE-TEXT-01..06`，`milestone-p1-v1.0`），阶段 Doc GC 完成；第二部分按 `TASK-004` → `TASK-005` → `TASK-006` 推进。
