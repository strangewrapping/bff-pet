---
tier: L2
status: active
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-006
---

# TASK-006：物理提拉/分级跌落/扒墙、分部位点击与互动调试台

## 1. 背景、目标与环境快照
* **路线**：第二部分(3/3) — `TASK-004`→`TASK-005`(归档)→`TASK-006`。
* **目标**：零框架/零 `node:*`/DOM 扩展 `packages/pet-renderer/`，注册 6 新态并交付 `physics.js`、`interaction.js`、`createInteractivePet` 与 `hosts/pet-sandbox/`。
* **依赖**：`docs/specs/{ARCHITECTURE.md,CODE_STYLE.md,FROZEN_REGISTRY.md}`、`docs/research/RES-002-pet-animation-state-machine.md`、`packages/pet-renderer/`、`assets/sprites/option-d-v2/`(26 帧)与冻结 `option-d/`(15 帧只读)。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell `7.7.1`（`pwsh`，首行加 `cd`）。

## 2. 开源调研
* 沿用 `docs/research/RES-002-pet-animation-state-machine.md`（MIT + 原版 `Shimeji-ee` zlib/BSD，禁抄 GPL），纯 ESM 零依赖。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 模块规范与包导出
* `packages/pet-renderer/` 单文件 `≤350` 行、单函数 `≤50` 行、UTF-8 无 BOM + LF、零 `node:*`/DOM；`package.json` 增导 `"./physics":"./physics.js"`、`"./interaction":"./interaction.js"`。

### 3.2 `state-machine.js`（表驱动 ≤350 行 + 15 帧回退）
* 新增 6 态：`fall_low`/`fall_mid`/`fall_high`/`land`(播完回 `idle`)/`wall_cling`/`floor_loaf`；**表驱动重构**合并优先级/剪辑/回退链为紧凑表（目标 ~290 行，稳守 `≤350` 行）。
* 优先级：`cover_eyes(100)>drag(80)>wall_cling(70)>fall_high(62)>fall/fall_mid/fall_low/jump/dash(60)>land(50)>happy(40)>walk(20)>sleep/floor_loaf(15)>idle(10)`；`PERSISTENT_STATES` 含 `idle/walk/sleep/floor_loaf`。
* 15 帧降级：`fall_*→fall→idle`、`land→land_squash→idle`、`wall_cling→idle`、`floor_loaf→sleep_0→sleep→idle`（`fallbackUsed:true`），`TASK-004` 32 单测零破坏。

### 3.3 `packages/pet-renderer/physics.js`
* **复导与常量**：`export { MAX_DT_MS } from "./state-machine.js"`（同源复导免 `index.js` 冲突，独立导入可用）；`DEFAULT_GRAVITY=1800`、`MAX_FALL_SPEED=1400`、`MAX_THROW_SPEED=1200`、`FALL_MID_SPEED=260`、`FALL_HIGH_SPEED=640`、`FALL_HIGH_HEIGHT_PX=260`、`WALL_ATTACH_MIN_VX=120`、`WALL_SLIDE_SPEED=55`、`WALL_CLING_MAX_MS=3500`、`WALL_REATTACH_COOLDOWN_MS=280`、`FLOOR_LOAF_IDLE_MS=12000`、`AUTO_WALK_SPEED=72`。
* **`createPetPhysics(options)`** => `{ step(dtMs), beginDrag(x,y), moveDrag(x,y,dtMs?), endDrag(), cancelDrag(), applyImpulse(vx,vy), setBounds(bounds), setMetrics(metrics), setPosition(x,y), setAutoWander(enabled), getState() }`：
  * **夹持与 `scale` 联动**：`wallEdgeOffsetPx=(maxX+1-anchorX)*scale`（`option-d-v2` 6x 为 `(31+1-20)*6=72px`，左右对称），`headClearancePx=(anchorY-headTopY)*scale`；夹持 `x∈[left+wallEdgeOffsetPx,right-wallEdgeOffsetPx]`、`y∈[top+headClearancePx,bottom]`；`setScale()` 同步调 `setMetrics`。
  * **提拉与分级跌落**：拖拽 EMA 估速（钳位 `±MAX_THROW_SPEED`），输出 `dragSwing∈[-1,1]`（仅朝向/HUD 反馈，**禁旋转精灵**）；`cancelDrag()` 清速解除。空中 `vy<0` 出 `jump`；`vy>=0` 按 `vy>=640||dropHeight>=260?"fall_high":vy>=260?"fall_mid":"fall_low"`；下落触 `bounds.bottom` 切 `land` 并归零 `vy`。
  * **扒墙与漫步**：空中 `|vx|>=WALL_ATTACH_MIN_VX` 撞墙进 `wall_cling`（清 `vx`、锁 `facing` 朝墙、按 `WALL_SLIDE_SPEED` 下滑）；满 `WALL_CLING_MAX_MS` 脱离施加离墙微推并启 `WALL_REATTACH_COOLDOWN_MS` 防重粘。静置满 `FLOOR_LOAF_IDLE_MS` 切 `floor_loaf`；`autoWander` 借 `rng` 散步遇墙折返。
  * **兜底**：非法 `bounds`（`left>=right` 或 `top>=bottom`）抛 `RangeError`；非有限数抛 `TypeError`/`RangeError`；`dtMs<=0` 零变更、`>100` 钳位。

### 3.4 `packages/pet-renderer/interaction.js`
* **常量**：`HIT_ZONES=Object.freeze({ HEAD:"head", BODY:"body", TAIL:"tail" })`、`DRAG_THRESHOLD_PX=6`、`DEFAULT_ZONE_REACTIONS=Object.freeze({ head:"happy", body:"jump", tail:"dash" })`。
* **`computeHitZones(atlas, frameIndex, drawParams)`**：将帧 `contentBounds` 切为 3 个**严格互斥**局部矩形（上 `head`，下前后拆 `tail`/`body`，绕 `anchorX` 做 `flipX` 镜像），兼容低矮 `floor_loaf` 与高顶 `happy`。
* **`hitTestPet(point, zones)`** 返 `"head"|"body"|"tail"|null`；**`createPetInteraction(options)`** => `{ pointerDown(x,y,zones), pointerMove(x,y), pointerUp(x,y), cancel(), setPrivacyLocked(locked), getState() }`，统一返 `{ type, zone?, x, y }`（`type`=`"none"|"tap"|"drag_start"|"drag_move"|"drag_end"|"cancelled"|"blocked_privacy"`），`privacyLocked` 为真阻断互动。

### 3.5 `index.js` 与 `hosts/pet-sandbox/`
* `index.js` 兼容 `createPetRenderer`，新增 `createInteractivePet({ manifest, imageData?, bounds, x?, y?, scale?, facing?, rng?, autoWander?, physics?, interaction? })` => `{ update, render, pointerDown, pointerMove, pointerUp, cancelPointer, dispatch, setState, setFacing, setPosition, setScale, setBounds, setAutoWander, applyImpulse, getHitZones, getHeadAnchor, getState }`。
* **隐私打断拖拽**：收 `privacy.shield(active:true)` 立刻调 `interaction.cancel()`+`physics.cancelDrag()`（零初速取消，不甩飞/不卡死）并锁 `cover_eyes`。
* `hosts/pet-sandbox/`（零 CDN，`package.json` 含 `{"private":true,"type":"module"}`）：默认 26 帧、一键切 15 帧验回退；支持提拉抛投/扒墙/分部位点击/15 态/`privacy.shield`/`autoWander`/缩放/热区与 `headTopY` 叠加，resize 重绘前景。
* **Non-Goals**：禁动 8 `FROZEN`、`renderer.js`、`packages/text-engine/`、`assets/`、`hosts/sandbox-demo/`、`legacy/`；不做字幕联动/穿透/UIA；不旋转精灵、不加帧。

## 4. 改动边界与回滚方案
* **Allowed Write**：`packages/pet-renderer/{package.json,state-machine.js,physics.js,interaction.js,index.js}`、`hosts/pet-sandbox/{package.json,index.html,demo.js,styles.css}`、`tests/unit/test_pet_interaction.mjs`、`docs/evidence/TASK-006/{report.json,*.png}`（≤2 PNG、≤2MB）、`docs/tasks/active/TASK-006-pet-physics-interaction-sandbox.md`（仅状态与 §6/§7 回填，闭环移入 `archive/`）、`AGENTS.md`（仅闭环）。
* **Forbidden**：8 个 `FROZEN`、`packages/pet-renderer/renderer.js`、`packages/text-engine/`、`assets/`、`hosts/sandbox-demo/`、`legacy/` 及白名单外路径。
* **回滚**：批准后先 commit 本任务书基线；失败回退基线并删新建文件。

## 5. 验收门禁与实测要求
* **单测（`tests/unit/test_pet_interaction.mjs`，≥32 条）**：15 态与 15 帧回退、`MAX_DT_MS` 无歧义复导、提拉/上抛 `jump`/分级跌落→`land`、左右墙公式与冷却防重粘、`setScale` 联动、`floor_loaf`/`autoWander`、互斥镜像热区、`privacy.shield` 打断拖拽零甩飞、参数异常、零 `node:*`/DOM、单文件 `≤350` 行、1000 帧物理+状态机+渲染 `P95<1.0ms`；默认只读，`--write-report` 写同构 `docs/evidence/TASK-006/report.json`。
* **视觉手感签收**：从 `<REPO_ROOT>` 启静态服访 `127.0.0.1:8765/hosts/pet-sandbox/`，程序化校验 ≤2 PNG 前景非空白后交用户签收。
* **必跑命令（PowerShell 7）**：
  ```powershell
  cd "<REPO_ROOT>"
  node --check packages/pet-renderer/state-machine.js && node --check packages/pet-renderer/physics.js &&
    node --check packages/pet-renderer/interaction.js && node --check packages/pet-renderer/index.js &&
    node --check hosts/pet-sandbox/demo.js && node --check tests/unit/test_pet_interaction.mjs &&
    node tests/unit/test_pet_interaction.mjs && node tests/unit/test_pet_renderer.mjs &&
    node tests/unit/test_option_d_v2_assets.mjs && node tests/smoke/check_repo_rules.mjs
  ```

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：*(待执行)*
* **量化实测输出**：*(待回填)*
* **视觉手感签收与补丁核查**：*(待核查)*

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`active` — 已获评审批准，先提交任务书基线，随即编码实现 `TASK-006` 核心模块、单测门禁与调试台。
