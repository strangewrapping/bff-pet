---
tier: L1
status: active
max_lines: 140
max_bytes: 7168
last_verified: 2026-12-26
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
