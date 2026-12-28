---
tier: L1
status: active
max_lines: 140
max_bytes: 7168
last_verified: 2026-12-28
ssot_scope: 核心归档模块锁定状态、SHA-256 基线与变更审批（CR）
---

# 核心功能归档冻结清单

> **铁律**：状态为 `FROZEN` 的文件仅限只读，任何任务严禁擅自改动。门禁脚本 `tests/smoke/check_repo_rules.mjs` 会自动比对下表 `SHA-256`，不匹配即直接报错阻断。

## 1. 冻结状态机与边界约定
* **状态流转**：`PENDING`（待迁移/待验收）→ `FROZEN`（已锁死）→ `CR_APPROVED`（获批临时解冻修改）→ `RE_FROZEN`（重跑门禁并更新哈希后重新锁死）。
* **核心逻辑 vs 开放数据**：冻结锁定的是**核心执行代码与无损基准素材**（如 `packages/text-engine/parser.js`）；外置可配置数据（如 `data/defaults/palettes/`、`data/defaults/presets/`）保持开放扩展，不需走 CR 审批。

## 2. 核心模块冻结表
| 模块 ID | 相对路径 | 版本 | 状态 | SHA-256（前 16 位或完整 64 位） | 关联门禁与说明 |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `CORE-ASSET-01` | `assets/sprites/option-d/manifest.json` | v2.0 | `FROZEN` | `6411b60322e90074c901d86e568212d572bb9d416d2055fbd4ec4cd0a5ce202c` | Option D 1:1 精修 15 帧清单（36x34, anchor 20,31） |
| `CORE-ASSET-02` | `assets/sprites/option-d/whale_maid_sheet.png` | v2.0 | `FROZEN` | `b2daabb279bcaffc8206da9c7ed48b30fb69525457b0e03f19fbdc0d2ea5ae85` | Option D 1:1 无损横向精灵表（15 帧，严禁加粗黑边） |
| `CORE-TEXT-01` | `packages/text-engine/parser.js` | v1.0 | `FROZEN` | `ea9c7ae75b43029883ec7a35f2dff299adac645a9beba45e4ff3356e50c70939` | 三模样式流式解析器（`test_parser_presets.mjs` 30/30） |
| `CORE-TEXT-02` | `packages/text-engine/presets.js` | v1.0 | `FROZEN` | `a6f94c29e28185d724fb4ad64574d148e432dc1a498d559ff1dea996512da09d` | 预设模板与防注入转义库（`test_parser_presets.mjs` 30/30） |
| `CORE-TEXT-03` | `packages/text-engine/smoke.js` | v1.0 | `FROZEN` | `0a6e270099f3a2e8e7b97143285411adb714560caf21354f1351581784317d1d` | 稀疏大颗粒 MC 方块烟雾池（`test_smoke_engine.mjs` 29/29） |
| `CORE-TEXT-04` | `packages/text-engine/layout.js` | v1.0 | `FROZEN` | `4a76154afa92691480a81f78d8f872eb5ea6b533e380efc07fb0eff0eed88526` | 手写笔记感排版与静态错落位姿（`test_renderer_sdk.mjs` 34/34） |
| `CORE-TEXT-05` | `packages/text-engine/renderer.js` | v1.0 | `FROZEN` | `23304aeb182bf300a6425f6f22ecd86a459989eae0fa0dc68035d2715aae83b9` | 4 Pass 无框渲染与先上移再起烟（`test_renderer_sdk.mjs` 34/34） |
| `CORE-TEXT-06` | `packages/text-engine/index.js` | v1.0 | `FROZEN` | `e2cbaf5dc4207e26d6cc7bf8aba0a5d269e08433c76c4d0fdfed479d22f1f5cb` | 统一 SDK 门面与优先级抢占总线（`test_renderer_sdk.mjs` 34/34） |
| `CORE-ASSET-03` | `assets/sprites/option-d-v2/manifest.json` | v2.3 | `FROZEN` | `92c8355c8779adf0c881b6b4f051d2f2ca9609b184d969aec3b97c36af0568f9` | Option D v2 30 帧 17 clips 清单（`test_option_d_v2_assets.mjs` 20/20） |
| `CORE-ASSET-04` | `assets/sprites/option-d-v2/whale_maid_v2_sheet.png` | v2.3 | `FROZEN` | `bf267d6c1d54c12a034e30a95f31db5eeee0e1909280b3d77da8216f1d2dae3e` | Option D v2 无损拼表 1080x34（冻结色板子集，30 帧含钻墙探头） |
| `CORE-PET-01` | `packages/pet-renderer/atlas.js` | v1.0 | `FROZEN` | `3de933d3be792cdb294af375dfabd74fd6816bf1eb22b372bfe2fac9bb715ba7` | 图集解析、`headTopY` 扫描与对称锚点几何（`test_pet_renderer.mjs` 32/32） |
| `CORE-PET-02` | `packages/pet-renderer/state-machine.js` | v1.1 | `FROZEN` | `b1265f30213523c946174f87e66e1b902e60beebaecfe7dc96077288a69a1075` | 表驱动 17 态状态机、隐私蒙眼与 15 帧回退（`test_pet_interaction.mjs` 39/39） |
| `CORE-PET-03` | `packages/pet-renderer/renderer.js` | v1.0 | `FROZEN` | `2a683468e4fcf994f4288af5adcc7b66211131a5c408791ff6b4e7f34380ba62` | 整数倍近邻像素绘制与无旋转锚点镜像（`test_pet_renderer.mjs` 32/32） |
| `CORE-PET-04` | `packages/pet-renderer/physics.js` | v1.0 | `FROZEN` | `493eeaac3c057de05bd08a93c247b1bdca46ffb8dff7a3c11879ee53d38e2420` | 体型自适应 2D 物理、四段跌落与扒墙钻墙（`test_pet_interaction.mjs` 39/39） |
| `CORE-PET-05` | `packages/pet-renderer/interaction.js` | v1.0 | `FROZEN` | `bad8a6448911df0437318a52f469d8d8afcc280f3f28a02796858f8cc43555eb` | 三部位互斥镜像热区与点击/拖拽阈值分类（`test_pet_interaction.mjs` 39/39） |
| `CORE-PET-06` | `packages/pet-renderer/index.js` | v1.1 | `FROZEN` | `3f4a072ace2cec10cea033102c93adce0d8f79c3d4d65f96247646651a4079ee` | `createPetRenderer` 兼容与 `createInteractivePet` 17 方法门面（39/39） |

*(说明：新增 `FROZEN` 条目时，使用 `node -e "const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync(process.argv[1])).digest('hex'))\" <path>` 生成精确 64 位 SHA-256 填入上表。)*

## 3. 冻结模块变更申请单（CR 模板）
如需修改任一 `FROZEN` 文件，必须先在此节下方追加申请并获用户明确批准，再将上表状态改为 `CR_APPROVED`：

```markdown
### CR-xxx：申请修改 `<模块 ID / 相对路径>`
* **触发任务**：TASK-xxx
* **变更必要性**：为何无法通过外层插件、适配层或配置文件扩展解决？
* **精确改动范围**：涉及的函数名与逻辑范围
* **回归验证计划**：将重跑哪些历史门禁脚本与用例
* **审批状态**：`待审批` / `已批准（YYYY-MM-DD）` / `已驳回`
```
