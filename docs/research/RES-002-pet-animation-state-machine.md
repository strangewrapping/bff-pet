---
tier: L3
status: active
max_lines: 150
max_bytes: 6144
last_verified: 2026-12-27
research_id: RES-002
---

# RES-002：像素桌宠动画状态机、精灵表元数据与像素锐利渲染开源调研

* **关联任务**：`TASK-004`、`TASK-005`、`TASK-006`（第二部分 `packages/pet-renderer/` 与扩展像素步态）
* **核验日期**：2026-12-27
* **调研目标**：在零框架依赖、严守 Option D 原图比例与像素锐度的前提下，调研成熟开源桌宠状态机、精灵表元数据格式与 Canvas 2D 锚点翻转渲染机制，规避 License 风险与动画抖动/黑屏坑。

## 1. 成熟开源案例对比（均已核验 GitHub License）
| 项目 / 库 | 仓库 URL | License | 合规结论 | 核心实现机制 |
| :--- | :--- | :---: | :---: | :--- |
| **vscode-pets** | `https://github.com/tonybaloney/vscode-pets` | MIT | 可参考适配 | TypeScript 有限状态机（`Idle`/`Walk`/`Run`/`Jump`/`Fall`/`WallClimb`/`Sit`/`Swipe`），按帧步进、状态完成回调与方向翻转 |
| **Phaser** (`Animation` / `CanvasRenderer`) | `https://github.com/phaserjs/phaser` | MIT | 可参考适配 | 精灵表帧切片播放（逐帧时长、`repeat`/`yoyo`）、独立时间累加器与 `imageSmoothingEnabled = false` 像素近邻绘制 |
| **Godot Engine** (`AnimatedSprite2D` + `StateMachine`) | `https://github.com/godotengine/godot` | MIT | 可参考适配 | 帧资源清单与播放状态机解耦、以脚底/重心锚点（Pivot）为轴的对称水平镜像（`flip_h`）及高优状态抢占 |
| **@kayahr/aseprite** (JSON Schema) | `https://github.com/kayahr/aseprite` | MIT | 可参考适配 | Aseprite 标准 JSON 精灵表元数据约定：`frame` 切片矩形、逐帧 `duration`、`frameTags` 动画段与 `slices` 热区/锚点标定 |
| **Shimeji-ee**（原版 / 社区分支） | `https://github.com/dinosu/shimeji-ee` | zlib/libpng & New BSD (3-Clause) | 原版可参考思路；注意第三方魔改仓（如 `a1098832322/shimeji`）为 **GPL-3.0**，仅学行为编排严禁抄码 | 经典桌宠行为权重调度（待机/散步/坐下/打盹/拖拽/分级坠落/扒墙）与脚底锚点（Foot Anchor）对齐桌面的坐标约定 |

## 2. 关键实现细节与开源暴露的踩坑点
* **锚点水平翻转偏移坑（借鉴 Godot `flip_h` + Shimeji 脚底锚点）**：
  * 实测冻结资产 `assets/sprites/option-d/whale_maid_sheet.png` 为 `540×34`（15 帧 × `36×34`），脚底锚点 `(20, 31)` 并不在画幅水平正中（`36 / 2 = 18`）。
  * 若直接围绕帧矩形中心做 `scale(-1, 1)` 翻转，角色转向瞬间脚底会水平跳变 `(20 - 18) * 2 * scale = 24px`（6 倍缩放时极明显）。
  * 对策：渲染与翻转必须**严格围绕 `(anchorX, anchorY)`** 执行对称 `translate(worldX, worldY) -> scale(-1, 1) -> drawImage(..., -anchorX*s, -anchorY*s, w*s, h*s)`，保证转向瞬间脚底纹丝不动且整数像素对齐。
* **逐帧头顶高度波动与字幕跟随坑（实测 Option D 帧集）**：
  * 实测冻结 15 帧在 `alpha >= 16` 下的 `headTopY` 跨度极大：`happy` 为 `0`、`walk_1/2` 与 `jump` 为 `4`、`idle` 为 `5`、`fall` 为 `8`、`sleep_0` 为 `9`（6 倍缩放时上下落差达 `54px`）。
  * 对策：在 `atlas.js` 内提供纯函数 `scanSpriteSheetMetrics(imageData, atlas)` 自动扫描每帧 `headTopY` 与可见包围盒（并支持 manifest 显式覆盖与无像素回退），为第三部分字幕跟随（`headTopY` + `±2px` 死区滤波）提供精确基线。
* **缺帧崩溃与隐私态 `cover_eyes` 抢占坑**：
  * 扩展精灵帧（`TASK-005`）尚未产出前，若系统提前广播 `privacy.shield` 切入 `cover_eyes` 或扩展动作，直接按名查帧会导致空引用/黑屏。
  * 对策：状态机内置确定性降级映射链（`cover_eyes` 缺帧时安全回退至 `sleep_0`/`idle` 并在状态快照显式标记 `fallbackUsed: true`），同时锁定 `cover_eyes` 最高优先级与 `300ms` 退出防抖（对齐 `ARCHITECTURE.md` §4）。
* **像素糊边与帧率飘移坑（借鉴 Phaser）**：
  * `dtMs` 须钳位上限（`MAX_DT_MS = 100`）防止切后台回来连跳多帧；Canvas 2D 绘制前必须置 `ctx.imageSmoothingEnabled = false` 且强制整数倍缩放与 `Math.round` 坐标，杜绝亚像素模糊与轮廓变粗。

## 3. 本项目取舍与落地策略
* **零依赖微内核路线**：不引入 Phaser / PixiJS / 外部状态机库，用纯 ES Modules 在 `packages/pet-renderer/` 实现数据驱动、零 `node:*`/DOM 耦合的渲染内核，按 3 张原子任务书推进：
  1. **`TASK-004`（核心引擎）**：`atlas.js`（清单解析 + 自动 `headTopY` 扫描 + 兼容 `TASK-005` 扩展字段）、`state-machine.js`（确定性状态机 + `cover_eyes` 最高优/300ms 防抖/缺帧回退）、`renderer.js`（整数倍像素锐利绘制 + 锚点翻转）、`index.js`（统一组合门面）。
  2. **`TASK-005`（美术帧集）**：在不动冻结 `CORE-ASSET-01/02` 的前提下，按 Option D 比例扩展 6~8 帧真交替步态、分级跌落、扒墙、猫地板与 `cover_eyes` 双手蒙眼帧并人工视觉签收。
  3. **`TASK-006`（物理互动与调试台）**：重力/抛投/物理提拉手感、分部位点击热区（摸头/戳裙摆/拖拽）与离线动作互动调试台验收。
