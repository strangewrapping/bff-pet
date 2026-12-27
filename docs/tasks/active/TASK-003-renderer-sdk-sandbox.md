---
tier: L2
status: active
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-003
---

# TASK-003：四层抗背景渲染器、统一 SDK 与四背景调试台

## 1. 背景、目标与环境快照
* **目标**：第一部分(3/3)，交付纯 ESM 抗背景渲染器 `renderer.js`、统一 SDK `index.js` 与离线四背景调试台 `hosts/sandbox-demo/`，打通“解析 → 显字 → 7 态动效 → 离屏化烟 → 抢占”全链路。
* **依赖**：`docs/specs/{TEXT_ENGINE_SPEC.md,ARCHITECTURE.md,CODE_STYLE.md}`、`docs/research/RES-001-canvas-rich-text-smoke.md`、`packages/text-engine/{package.json,parser.js,presets.js,smoke.js}`、`data/defaults/`。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell 7.7.1（`pwsh`，支持 `&&`/UTF-8；首行加 `cd`）。

## 2. 开发前开源调研结论
* **调研**：沿用 `docs/research/RES-001-canvas-rich-text-smoke.md`（`phaser3-rex-notes`/`godot`/`Disintegrate`，MIT；`Fusion Pixel`/`Ark Pixel`，SIL OFL-1.1）；渲染帧只读 `GlyphToken`，四层分 Pass，溢出行紧凑离屏采样，零运行时依赖。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 `packages/text-engine/renderer.js`
* **约束**：`≤ 350` 行、单函数 `≤ 50` 行；零 `node:*`/DOM 硬绑定（支持 `options.createOffscreenCanvas`，默认探测 `globalThis.OffscreenCanvas`）。
* **导出常量**：`DEFAULT_MAX_LINES=3`(`2..5`)、`DEFAULT_MAX_WIDTH=320`(`>=48`)、`DEFAULT_BASE_FONT_SIZE=16`(`10..48`)、`DEFAULT_LINE_HEIGHT_FACTOR=1.35`、`DEFAULT_LINE_SHIFT_MS=180`、`DEFAULT_OUTLINE_COLOR="#1e2138"`、`DEFAULT_OUTLINE_WIDTH=2`(`1..2`)、`DEFAULT_SHADOW_OFFSET_PX=2`、`DEFAULT_HALO_BLUR_PX=12`(`10..14`)、`DEFAULT_HALO_ALPHA=0.34`、`HALO_ALPHA_MIN=0.15`、`HALO_ALPHA_MAX=0.45`、`DEFAULT_FONT_FAMILY`（`Fusion Pixel 12px`/`Ark Pixel` + 系统回退）。
* **折行与 4 Pass 抗背景**：
  * **无 `ctx` 折行兜底**：支持 `options.measureGlyph(char, fontSizePx)`；缺省用确定性宽估算（非 ASCII `fontSizePx`，ASCII `0.6*fontSizePx`），首次 `render(ctx)` 前即可折行。`\n` 强换行；ASCII 词/URL 整词优先，超 `maxWidth` 硬断行；行高 `Math.ceil(baseFontSize * maxScale * lineHeightFactor)`。
  * **坐标与 4 Pass**：基准 `originX`/`originY`(默认 `0,0`)、`align:"left"|"center"`(默认 `"left"`) 自上而下排布，禁画实体底框。每行 4 Pass：① 逐字暗晕(`shadowBlur:10~14, rgba(12,15,28,haloAlpha)`) → ② `(2,2)` `#1e2138` 硬投影 → ③ `1~2px` `#1e2138` 硬轮廓(`lineJoin="round"` 防尖刺) → ④ 彩色正文；`imageSmoothingEnabled=false`，`save/restore` 配平。
  * **7 态动效**：`computeCharTransform(token, charIndex, elapsedMs) => { dx, dy, scaleMul, alphaMul, color }`；对齐 `V=0`：**`anim === "none" || amp === 0` 恒返恒等变换** `{ dx:0, dy:0, scaleMul:1, alphaMul:1, color: token.color }`。
  * **smoke 归属与无暗晕离屏起烟**：`renderer` 持有唯一 `smoke` 实例（内建或 `options.smokeSystem` 注入）统一驱动 `update/render`（`index.js` 禁二次驱动）。溢出行离屏绘制**跳过 Pass ① 暗晕与阴影，仅绘硬轮廓+正文**（防白底 `haloAlpha=0.45` Alpha≈115>96 污染烟团），按 `(lineOriginX, lineOriginY)` 与 `lineWidth` 调 `spawnFromImageData`（无离屏降级 `spawnFromPoints`）；余行 `shiftOffsetY` 经 `180ms` `easeOutCubic` 归零。
* **API**：`computeCharTransform`、`layoutTokens(tokens, options)`、`createTextRenderer(options?) => { appendTokens, flushAllToSmoke, clear, setBackdropLuminance, setOptions, update, render, getState, getSmokeStats }`。`setBackdropLuminance(lum)` 非有限抛 `TypeError`，钳 `[0,1]` 映 `0.15+lum*0.30`；`render(ctx)` 先验 `save/restore/fillText/strokeText/measureText/fillRect`（`TypeError`）。

### 3.2 `packages/text-engine/index.js`
* **约束**：`≤ 350` 行、单函数 `≤ 50` 行；零 `node:*`/DOM；重导出 `parser`/`presets`/`smoke`/`renderer` 公开符号。
* **API**：`createTextOverlay(options?)`（支持 `presets` 字典或 `PresetStore`、`palette`、`maxQueueSize=16`）返 `{ say, startStream, pushChunk, endStream, sayPreset, dispatch, flushToSmoke, clear, setBackdropLuminance, update, render, getState, getStats }`。
  * **节拍与 `busy`**：按 `token.delayMs` 逐字释放；`update(dtMs)` 非有限抛 `TypeError`、`<=0` 静态、`>100` 钳 `100ms`；`busy` = 待吐队列非空或流未结束（不含烟雾尾迹）。
  * **事件与抢占**（`ARCHITECTURE.md` §3）：支持 `say.once`/`say.stream`/`say.preset`(`payload.presetKey`/`vars`)/`say.clear`，默认 `priority=0`、`interrupt="flush_to_smoke"`；`dispatch()` 全路径返 `{ accepted, action?, reason? }`：
    * `say.stream` 同活跃 `id`：直接续推（禁自抢占/拒收），`payload.done===true` 结束流，返 `{ accepted:true, action:"stream_append" }`。
    * `say.clear`：未设 `priority` 或 `>= activePriority` 清场并清不高于其优排队项，返 `action:"cleared"`；否则 `reason:"lower_priority"`。
    * 其余空闲返 `action:"started"`；忙时：`ignore_if_busy`→`reason:"busy"`；`queue` 未满→`"queued"`、满 `16`→`reason:"queue_full"`；`flush_to_smoke` **仅 `incoming.priority >= activePriority`** 化烟接管→`"preempted"`，低优不打断高优→`reason:"lower_priority"`。
* **Non-Goals**：禁改 `parser.js`/`presets.js`/`smoke.js`；禁引框架/构建器；禁写二/三阶段步态、跟随、碰撞、隐私或桌面壳。

### 3.3 `hosts/sandbox-demo/`
* 离线零构建原生 ESM（`package.json` 含 `{"private":true,"type":"module"}`、`index.html`、`demo.js`、`styles.css`），零 CDN，字体走系统回退；直引 `../../packages/text-engine/index.js` 与 `../../data/defaults/`；含白/黑/代码/壁纸切换、三模编辑、流式、预设、抢占、滑条与 HUD。

## 4. 改动边界与回滚方案
* **Allowed Write**：`packages/text-engine/{renderer.js,index.js}`、`hosts/sandbox-demo/{package.json,index.html,demo.js,styles.css}`、`tests/unit/test_renderer_sdk.mjs`、`docs/evidence/TASK-003/{report.json,*.png}`（≤ 3 张、≤ 2 MB）、`docs/tasks/active/TASK-003-renderer-sdk-sandbox.md`（闭环移入 `archive/`）、`AGENTS.md`（闭环状态）。
* **Forbidden**：`FROZEN_REGISTRY.md` 冻结文件、`parser.js`、`presets.js`、`smoke.js`、`legacy/`、`docs/specs/*` 及白名单外路径。
* **回滚**：批准后先 commit 本任务书作基线；失败回退并删白名单新建文件。

## 5. 验收门禁与实测要求
* **必测（≥ 30 条）**：动态行高、无 `ctx` 折行、整词/URL 硬断行、7 态动效与 `amp===0` 恒等、4 Pass/`lineJoin="round"`/无底框、亮度 `0/0.5/1`→`0.15/0.30/0.45`、180ms 顶行与**跳过暗晕**离屏起烟/降级、smoke 单驱动、`ctx.fillRect` 校验、打字机、`say.stream` 同 `id` 续推、预设防注入、抢占表（低优不打断/`queue_full`/`busy`）、全量 `TypeError`/`RangeError`、零 `node:*`/DOM；压测 `50` warmup+`500` 帧(`dtMs=16.67`) 全程 `minVisibleParticles===400` 且 `minActiveLines===3`，`P95 < 4.0 ms`。
* **必跑命令（PowerShell 7）**：
  ```powershell
  cd "<REPO_ROOT>"
  node --check packages/text-engine/renderer.js && node --check packages/text-engine/index.js &&
    node --check hosts/sandbox-demo/demo.js && node tests/unit/test_renderer_sdk.mjs &&
    node tests/unit/test_parser_presets.mjs && node tests/unit/test_smoke_engine.mjs &&
    node tests/smoke/check_repo_rules.mjs
  ```
* **预览与双轨视觉签收**：默认不写盘，`--write-report` 输出与 `TASK-001/002` 同构的 `docs/evidence/TASK-003/report.json`（含 `minVisibleParticles`/`minActiveLines`）。从 `<REPO_ROOT>` 启服（`cd "<REPO_ROOT>"; python -m http.server 8765 --bind 127.0.0.1`）访问 `127.0.0.1:8765/hosts/sandbox-demo/`，捕 **2 张 PNG**（1 张 `2×2` 四背景合图 + 1 张满行起烟图，≤ 3 张 / ≤ 2 MB）存 `docs/evidence/TASK-003/`，人工签收后归档。

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：*(待执行)*
* **量化实测输出**：*(待回填)*
* **视觉签收与补丁核查**：*(待核查)*

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`active` — 已获用户审阅批准并提交开工基线，按白名单推进 `renderer.js`、`index.js`、`hosts/sandbox-demo/` 编码与双轨验收。
