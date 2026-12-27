---
tier: L2
status: completed
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-004
---

# TASK-004：像素桌宠核心渲染器、状态机、自动 headTopY 与 cover_eyes 回退

## 1. 背景、目标与环境快照
* **阶段路线**：第二部分（1/3）— `TASK-004`（核心内核）→ `TASK-005`（Option D 扩展精灵帧集与像素签收）→ `TASK-006`（物理提拉/分部位点击/互动调试台）。
* **核心目标**：交付零依赖、零 `node:*` IO、零 DOM 硬绑定的纯 ESM 渲染内核 `packages/pet-renderer/`，打通“清单解析 → 自动 `headTopY`/包围盒扫描 → 状态机（含最高优 `cover_eyes` 与缺帧回退）→ 锚点对称翻转像素锐利渲染”全链路。
* **前置依赖**：`docs/specs/{ARCHITECTURE.md,CODE_STYLE.md,FROZEN_REGISTRY.md}`、`docs/research/RES-002-pet-animation-state-machine.md`、只读参考冻结资产 `CORE-ASSET-01/02`。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell 7.7.1（`pwsh`，支持 `&&`/UTF-8；首行加 `cd`）。

## 2. 开发前开源调研结论
* **调研**：`docs/research/RES-002-pet-animation-state-machine.md`。综合 `vscode-pets`(MIT)、`Phaser`(MIT)、`Godot`(MIT)、`@kayahr/aseprite`(MIT) 与原版 `Shimeji-ee`(zlib/BSD，禁抄 GPL-3.0 衍生仓) 思路；零框架纯 ESM 实现，规避非居中脚底锚点翻转跳变、帧间 `headTopY` 落差（实测 `0..9px`）与 `cover_eyes` 缺帧黑屏。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 模块布局与代码红线（单文件 `≤ 350` 行、单函数 `≤ 50` 行、零 `node:*`/DOM）
* `packages/pet-renderer/package.json`：`{"name":"@bff-pet/pet-renderer","version":"1.0.0","private":true,"type":"module","exports":{".":"./index.js","./atlas":"./atlas.js","./state-machine":"./state-machine.js","./renderer":"./renderer.js"}}`。

### 3.2 `packages/pet-renderer/atlas.js`（清单解析、自动 `headTopY` 与几何）
* **常量**：`DEFAULT_ALPHA_THRESHOLD=16`、`DEFAULT_FRAME_DURATION_MS=180`、`DEFAULT_SCALE=6`、`MIN_SCALE=1`、`MAX_SCALE=12`。
* **`parseSpriteManifest(rawManifest)`**：兼容冻结清单 `snake_case`（`frame_width`/`frame_height`/`anchor_x`/`anchor_y`/`recommended_scale`）与 `camelCase` 别名，向前兼容 `TASK-005` 可选 `durationMs`/`headTopY`/`contentBounds`/`clips`；校验正整数帧尺寸、有限锚点、非空唯一非负整数帧索引（非法抛 `TypeError`/`RangeError`），返回深度冻结 `SpriteAtlas`。
* **`scanSpriteSheetMetrics(imageData, atlas, options?)`**：校验 `imageData`（`width>=maxEndX`、`height>=frameHeight`、`data.length>=w*h*4`，否则 `TypeError`/`RangeError`），`alphaThreshold` 钳位 `[1,255]` 默认 `16`；逐帧行优先扫出 `headTopY` 与 `contentBounds { minX, minY, maxX, maxY }`（全透明帧兜底 `{ headTopY: 0, empty: true, contentBounds: null }`），返回新不可变 `SpriteAtlas`（不改入参）。
* **`computeDrawGeometry(atlas, frameIndex, params)`**：输入 `{ x, y, scale, facing }`（`scale` 须 `[1,12]` 正整数；`facing` 限 `"right"|"left"`）。围绕脚底锚点 `(anchorX, anchorY)` 返回 `{ srcX, srcY, srcW, srcH, anchorWorldX, anchorWorldY, drawX, drawY, drawW, drawH, flipX, headAnchor: { x, y } }`，其中 `headAnchor.y = Math.round(y - (anchorY - headTopY) * scale)`，翻转时脚底与 `headAnchor.x` 零跳变。

### 3.3 `packages/pet-renderer/state-machine.js`（状态机、`cover_eyes` 与回退）
* **常量**：`MAX_DT_MS=100`、`PRIVACY_EXIT_DEBOUNCE_MS=300`、`PET_STATES`（冻结：`idle`/`walk`/`jump`/`fall`/`dash`/`sleep`/`drag`/`happy`/`cover_eyes`）、`STATE_PRIORITIES`（`cover_eyes:100 > drag:80 > fall/jump/dash:60 > happy:40 > walk:20 > sleep:15 > idle:10`）。
* **剪辑归组与缺帧安全回退**：优先读 manifest `clips`，否则自动归组（`walk_*` 按数字自然排序无缝兼容 4~8 帧、`idle`→`["idle","idle_breathe"]`、`sleep_*`、`drag_*`、`cover_eyes*`）。**`cover_eyes` 缺帧时**按 `["cover_eyes","sleep_0","sleep","idle"]` 降级取首个存在帧，并在快照显式标记 `fallbackUsed: true`、`requestedState: "cover_eyes"`；其余缺失态按 `[state,"idle",第0帧]` 回退，绝不抛错/黑屏。
* **`createPetStateMachine(atlas, options?)`** => `{ update(dtMs), setState(state, opts?), setFacing(dir), setPrivacyShield(active, reason?), dispatch(event), getState() }`：
  * `dispatch(event)`：非对象抛 `TypeError`；支持 `privacy.shield`（兼容 `payload.active` 与顶层 `active`）、`pet.state`、`pet.facing`；未知 `type` 返回 `{ accepted: false, reason: "unsupported_type" }`。
  * **隐私最高优 + 300ms 防抖**：`active: true` 无条件抢占进入 `cover_eyes` 并记 `resumeState`，屏蔽期低优状态请求拒收 `{ accepted: false, reason: "privacy_shield_active" }`；`active: false` 启动 `300ms` 退出防抖（期间再收 `active: true` 取消退出维持锁定），满 `300ms` 恢复 `resumeState`（瞬态回落 `idle`）。
  * **确定性步进**：`update(dtMs)` 非有限抛 `TypeError`，`<=0` 零变更，`>100` 钳位 `100`；`idle` 态用可注入 `rng` 叠加轻量 `blink` 瞬时帧；非循环态（如 `happy`）播完自动回 `idle`。

### 3.4 `packages/pet-renderer/renderer.js` 与 `index.js`
* **`renderer.js`**：`createSpriteRenderer()` => `{ render(ctx, sourceImage, atlas, frameIndex, params) }`。先验 `ctx` 含 `save/restore/drawImage/translate/scale` 与合法 `sourceImage`（`TypeError`）；`try/finally` 内置 `ctx.imageSmoothingEnabled=false`，围绕脚底锚点对称翻转并整数像素绘制，**严禁加粗黑边或模糊滤镜**。
* **`index.js`**：重导出全量符号并提供 `createPetRenderer({ manifest, imageData?, x?, y?, scale?, facing?, rng?, privacyDebounceMs? })`（单一持有 `atlas`/`stateMachine`/`spriteRenderer`，暴露 `update`, `render`, `dispatch`, `setState`, `setFacing`, `setPosition`, `setScale`, `syncMetricsFromImageData`, `getHeadAnchor`, `getState`）。
* **Non-Goals**：禁动任何 `FROZEN` 文件（`CORE-ASSET-01/02`、`CORE-TEXT-01..06`）；禁画扩展像素帧（`TASK-005`）；禁写物理提拉/分部位热区/互动调试台（`TASK-006`）；禁写字幕联动与 UIA 宿主（第三部分）。

## 4. 改动边界与回滚方案
* **Allowed Write**：`packages/pet-renderer/{package.json,atlas.js,state-machine.js,renderer.js,index.js}`、`tests/unit/test_pet_renderer.mjs`、`docs/evidence/TASK-004/report.json`（仅 `--write-report`）、`docs/tasks/active/TASK-004-pet-renderer-state-machine.md`、`AGENTS.md`（仅闭环状态）。
* **Forbidden**：`FROZEN_REGISTRY.md` 全部 8 个 `FROZEN` 文件、`packages/text-engine/`、`hosts/`、`assets/`、`legacy/` 及白名单外路径。
* **回滚**：批准后先单独提交本任务书为基线；失败时回退基线并删除白名单新建文件。

## 5. 验收门禁与实测要求
* **必测（`≥ 30` 条单测 + 压测）**：真实只读 Option D 15 帧清单解析与 `headTopY` 扫描（`happy=0`/`idle=5`/`sleep_0=9`/全透明兜底）、扩展 `walk_0..7` 自然排序、锚点翻转零脚底跳变、`imageSmoothingEnabled=false` 与 `save/restore` 异常配平、`cover_eyes` 最高优/拒收低优/`300ms` 防抖与重入/缺帧与有帧双路径、全量 `TypeError`/`RangeError`、零 `node:*`/DOM、单文件 `≤ 350` 行、1000 帧 `update()+mock render()` `P95 < 1.0 ms`；默认只读，`--write-report` 写同构 `docs/evidence/TASK-004/report.json`。
* **必跑命令（PowerShell 7）**：
  ```powershell
  cd "<REPO_ROOT>"
  node --check packages/pet-renderer/atlas.js && node --check packages/pet-renderer/state-machine.js &&
    node --check packages/pet-renderer/renderer.js && node --check packages/pet-renderer/index.js &&
    node tests/unit/test_pet_renderer.mjs && node tests/smoke/check_repo_rules.mjs
  ```

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`2026-12-27` | `Node v20.17.0`（Win10 自动化全量门禁实测）
* **量化实测输出**：
  * 规模与语法：`atlas.js`(260行/fn≤47)、`state-machine.js`(326行/fn≤49)、`renderer.js`(68行/fn≤41)、`index.js`(101行/fn≤43) 均无 BOM UTF-8+LF、零 `node:*`/DOM、`node --check` `ExitCode=0`
  * 单测与压测：`test_pet_renderer.mjs` `32/32 passed`（实测扫描冻结 Option D 精灵表 `headTopY`）；1000 帧 `update()+render()` `P50=0.003ms` / `P95=0.0048ms`（`< 1ms`）/ `Max=0.3174ms`；第一部分回归 `93/93 passed`
  * 门禁：`check_repo_rules.mjs` `PASSED (0 issues)`，`Frozen: 8/8`，`Open Patches: 0/3`
* **证据与补丁核查**：`docs/evidence/TASK-004/report.json`；无 `[TEMP-PATCH]`；已更新 `AGENTS.md` 并归档。

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`completed` — 已收口归档；下一步起草 `TASK-005`（Option D 扩展精灵帧集与像素视觉签收）。
