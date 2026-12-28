---
tier: L2
status: completed
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-28
task_id: TASK-006
---

# TASK-006：物理提拉/分级跌落/扒墙钻墙、分部位点击与互动调试台

## 1. 背景、目标与环境快照
* **路线**：第二部分(3/3) — `TASK-004`→`TASK-005`(归档)→`TASK-006`。
* **目标**：零框架/零 `node:*`/DOM 扩展 `packages/pet-renderer/` 与 `option-d-v2` 资产：精修 `wall_cling` 手脚齐贴墙并补齐钻墙探头帧（30 帧/17 态），交付体型自适应 2D 物理（`physics.js`）、互斥镜像热区（`interaction.js`）、`createInteractivePet` 与 `hosts/pet-sandbox/`。
* **依赖**：`docs/specs/{ARCHITECTURE.md,CODE_STYLE.md,FROZEN_REGISTRY.md}`、`docs/research/RES-002-pet-animation-state-machine.md`、`packages/pet-renderer/`、`assets/sprites/option-d-v2/` 与冻结 `option-d/`(只读)。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell `7.7.1`（`pwsh`，首行加 `cd`）。

## 2. 开源调研
* 沿用 `docs/research/RES-002-pet-animation-state-machine.md`（MIT + 原版 `Shimeji-ee` zlib/BSD，禁抄 GPL），纯 ESM 零依赖。

## 3. 输入输出契约与非目标（Non-Goals）
### 3.1 模块规范与资产修订（不触碰 8 个 `FROZEN` 文件）
* `packages/pet-renderer/` 单文件 `≤350` 行、单函数 `≤50` 行、UTF-8 无 BOM + LF、零 `node:*`/DOM；`package.json` 增导 `"./physics"`、`"./interaction"`。
* **`option-d-v2` 精修扩充（30 帧 `1080×34` / 17 clips，100% 冻结原色板子集）**：① 修 `wall_cling_0/1` 使曲膝与踩墙脚尖对齐右墙 `x=31`（手脚实贴墙）；② 新增 4 帧钻墙探头 `wall_enter`、`wall_peek_0`、`wall_peek_1`、`wall_peek_shy`（右缘统一 `maxX=31`），配 `clips.wall_enter`（非循环）与 `clips.wall_peek`（循环探头）；③ `clips.walk.durationMs` 调优为 `155`（匹配步幅防碎步狂闪）。

### 3.2 `state-machine.js`（表驱动 ≤350 行 + 15 帧回退）
* 支持 17 态（在 `TASK-004` 9 态上增 `fall_low`/`fall_mid`/`fall_high`/`land`(回 `idle`)/`wall_cling`/`wall_enter`(播完转 `wall_peek`)/`wall_peek`/`floor_loaf`）；紧凑定义表稳守 `≤350` 行。
* 优先级：`cover_eyes(100)>drag(80)>wall_cling/wall_enter/wall_peek(70)>fall_high(62)>fall*/jump/dash(60)>land(50)>happy(40)>walk(20)>sleep/floor_loaf(15)>idle(10)`；15 帧清单缺帧按链安全降级并标 `fallbackUsed:true`，`TASK-004` 32 单测零破坏。

### 3.3 `packages/pet-renderer/physics.js`（体型 `scale` 自适应物理）
* **复导与常量**：`export { MAX_DT_MS } from "./state-machine.js"`；具名常量含 `DEFAULT_GRAVITY=1800`、`MAX_FALL_SPEED=1400`、`MAX_THROW_SPEED=1200`、`FALL_MID_SPEED=260`、`FALL_HIGH_SPEED=640`、`FALL_HIGH_HEIGHT_PX=260`、`WALL_ATTACH_MIN_VX=120`、`WALL_SLIDE_SPEED=55`、`WALL_CLING_TO_PEEK_MS=1600`、`WALL_ENTER_MS=240`、`WALL_CLING_MAX_MS=3500`、`WALL_REATTACH_COOLDOWN_MS=280`、`FLOOR_LOAF_IDLE_MS=12000`、`AUTO_WALK_SPEED=72`。
* **`createPetPhysics(options)`** => `{ step(dtMs), beginDrag(x,y), moveDrag(x,y,dtMs?), endDrag(), cancelDrag(), applyImpulse(vx,vy), setBounds(bounds), setMetrics(metrics), setPosition(x,y), setAutoWander(enabled), getState() }`：
  * **`scale` 自适应**：当 `metrics.scale` 传入（由 `createInteractivePet` 随 `setScale()` 同步）时，步速 `24*scale`、重力 `160*scale`、滑墙速 `7*scale` 与三级跌落速度/落差阈值按体型与可用高度自适应缩放，确保 `2x..10x` 任意体型步速自然且高处落体必依次展现 `fall_low→fall_mid→fall_high→land`；未传 `scale` 保持绝对常量向后兼容。
  * **边界与提拉**：`wallEdgeOffsetPx=(maxX+1-anchorX)*scale`（6x 为 `72px`）、`headClearancePx=(anchorY-headTopY)*scale`，窄视口中点兜底。拖拽 EMA 估速（钳位 `±MAX_THROW_SPEED`）、`dragSwing∈[-1,1]`（禁旋转精灵）；**悬停拖拽时自动衰减滞留 `vx/vy`**，松手干净落体不反冲；`cancelDrag()` 零速解除。
  * **扒墙→钻墙探头**：空中 `|vx|>=WALL_ATTACH_MIN_VX` 撞墙进 `wall_cling`；未触底且持续满 `WALL_CLING_TO_PEEK_MS` 切 `wall_enter`（零滑落）→ 满 `WALL_ENTER_MS` 切 `wall_peek`（贴墙探头）；持续满 `WALL_CLING_MAX_MS` 施加离墙微推 + `WALL_REATTACH_COOLDOWN_MS` 冷却防重粘。

### 3.4 `packages/pet-renderer/interaction.js`
* `HIT_ZONES={HEAD,BODY,TAIL}`、`DRAG_THRESHOLD_PX=6`、`DEFAULT_ZONE_REACTIONS={head:"happy",body:"jump",tail:"dash"}`。
* `computeHitZones` 切 3 个严格互斥局部矩形绕 `anchorX` 做 `flipX` 镜像；`hitTestPet` 命中检测；`createPetInteraction` 返回统一 `{ type, zone?, x, y }`，`setPrivacyLocked` 阻断低优互动。

### 3.5 `index.js` 与 `hosts/pet-sandbox/`
* `index.js` 兼容 `createPetRenderer`，新增 `createInteractivePet` 全部 17 公开方法；`privacy.shield(active:true)` 静默 `cancel()`+`cancelDrag()` 零甩飞；点身/尾脉冲按 `scale` 缩放。
* `hosts/pet-sandbox/`（零 CDN，`{"private":true,"type":"module"}`）：默认 30 帧、一键切 15 帧；左右抛投按当前舞台宽度与重力实时反算初速（100% 稳抛上墙触发扒墙→钻墙探头）；高空坠落从真顶释放；含 `0.5x` 慢动作开关与手动状态按钮保持预览（点击画布或恢复物理退出）。
* **Non-Goals**：禁动 8 `FROZEN`、`renderer.js`、`packages/text-engine/`、`hosts/sandbox-demo/`、`legacy/`；不做第三部分字幕跟随/穿透/UIA；不旋转精灵。

## 4. 改动边界与回滚方案
* **Allowed Write**：`packages/pet-renderer/{package.json,state-machine.js,physics.js,interaction.js,index.js}`、`assets/sprites/option-d-v2/{build_sprites.py,manifest.json,whale_maid_v2_sheet.png,frames/*.png}`、`hosts/pet-sandbox/{package.json,index.html,demo.js,styles.css}`、`tests/unit/{test_pet_interaction.mjs,test_option_d_v2_assets.mjs}`、`docs/evidence/{TASK-005,TASK-006}/*`（各 ≤2 PNG/≤2MB）、`docs/tasks/active/TASK-006-pet-physics-interaction-sandbox.md`（仅状态与 §6/§7 回填，闭环移入 `archive/`）、`AGENTS.md`（闭环）。
* **Forbidden**：8 个 `FROZEN`、`packages/pet-renderer/renderer.js`、`packages/text-engine/`、`hosts/sandbox-demo/`、`legacy/` 及白名单外路径。
* **回滚**：失败时回退基线 `419c4fe` 并删白名单新建文件。

## 5. 验收门禁与实测要求
* **单测**：`tests/unit/test_pet_interaction.mjs`（≥38 条，增测 `wall_cling→wall_enter→wall_peek`、`scale=2/6/10` 自适应步速与四段跌落、拖拽悬停速度衰减）+ `test_option_d_v2_assets.mjs`（30 帧/17 clips/腿贴墙 `x=31`）+ 全仓回归 + 1000 帧 `P95<1.0ms`。
* **实机视觉与手感签收**：访 `127.0.0.1:8765/hosts/pet-sandbox/` 程序化校验 ≤2 PNG 非空白与零报错后交用户试玩签收。
* **必跑命令（PowerShell 7）**：
  ```powershell
  cd "<REPO_ROOT>"
  python -B assets/sprites/option-d-v2/build_sprites.py && node --check packages/pet-renderer/state-machine.js &&
    node --check packages/pet-renderer/physics.js && node --check packages/pet-renderer/interaction.js &&
    node --check packages/pet-renderer/index.js && node --check hosts/pet-sandbox/demo.js &&
    node --check tests/unit/test_pet_interaction.mjs && node tests/unit/test_option_d_v2_assets.mjs &&
    node tests/unit/test_pet_interaction.mjs && node tests/unit/test_pet_renderer.mjs &&
    node tests/smoke/check_repo_rules.mjs
  ```

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`2026-12-28`（测试报告 `2026-12-27T12:34:28Z`）| Win10 · Node `v20.17.0` · Python `3.9.0`
* **量化实测输出**：
  * 资产与语法：`python -B build_sprites.py` `30f (1080×34)/17 clips` 冻结色板子集、`ExitCode=0`；7 个改动/测试 `.js`/`.mjs` `node --check` `ExitCode=0`
  * 单测与压测：`test_option_d_v2_assets` `20/20`；`test_pet_interaction` `39/39`（1000 帧 `P50=0.0096ms`/`P95=0.0209ms` `<1ms`，6 模块 `≤350` 行、`≤50` 行/函数、零 `node:*`/DOM）；回归 `TASK-001..004` `125/125`（全仓 **`184/184 passed`**）
  * 参数实调：`MAX_THROW_SPEED=1600`、`WALL_CLING_TO_PEEK_MS=1400`、`WALL_CLING_MAX_MS=5500`、滑墙 `6*scale`、拖拽悬停衰减 `30ms`/`18/s`
  * E2E（Edge CDP）：控制台 `0` 报错；`1920×1080` 左右抛投稳贴墙（右 `x=1470` / 左 `x=96`）并完走 `wall_cling→wall_enter→wall_peek`；`2x/6x/10x` 跌落全命中四段（`1808/909/614ms`）；15f 回退 `cover_eyes/sleep_0/fallbackUsed=true`；证据 `docs/evidence/TASK-006/` 共 2 PNG（`639.1 KB`）
  * 规范门禁：`check_repo_rules.mjs` `0 issues`（`Frozen: 8/8`、`Open Patches: 0/3`）、`secret_scan` `0 findings`
* **视觉手感签收与补丁核查**：2026-12-28 用户签收；无 `[TEMP-PATCH]`；`runtime/scratch/` 已空；移入 `archive/`。

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`completed` — 第二部分(3/3)已签收归档；待确认冻结第二部分（`milestone-p2-v1.0`）并启动第三部分 `RES-003` 与 `TASK-007`。
