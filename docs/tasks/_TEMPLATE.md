---
tier: L2
status: draft
max_lines: 220
max_bytes: 9216
last_verified: YYYY-MM-DD
task_id: TASK-xxx
---

# TASK-xxx：<简洁明确的原子子功能标题>

## 1. 背景、目标与环境快照（供新接手 AI 零门槛开工）
* **所属阶段**：第一部分 / 第二部分 / 第三部分
* **核心目标**：2~3 句话说明交付能力与解决的具体问题。
* **前置依赖**：列出依赖的已完成模块、协议或数据路径。
* **本机环境快照**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`；PowerShell 7（`pwsh` 7.7.1，支持 `&&` 与默认 UTF-8）。

## 2. 开发前开源调研结论（必填；豁免须说明理由）
* **调研报告路径**：`docs/research/RES-xxx-<topic>.md`（若属 ≤ 5 行显性 Bug/纯文案豁免，注明原因）
* **最终方案与 License 合规**：简述借鉴的开源方案、License 类型及本地轻量化取舍。

## 3. 输入输出契约与非目标（Non-Goals）
* **公开 API / 输入输出**：函数签名、事件字段或数据格式。
* **边界与兜底清单**：列出 ≥ 3 个异常/极端输入及预期行为。
* **明确非目标（Non-Goals）**：即使在白名单文件内，也**禁止顺手实现**的功能与重构。

## 4. 改动边界与回滚方案（严禁越界）
* **Allowed Write（仅允许新建/修改，严禁与另一并行任务重叠）**：
  * `packages/...`
  * `tests/...`
* **Read-Only Context（只读参考）**：`docs/specs/...`
* **Forbidden（绝对禁动）**：`FROZEN_REGISTRY.md` 中全部 `FROZEN` 文件及所有未列白名单路径。
* **回滚方案（Rollback）**：明确门禁失败时如何撤回改动（如删除新建文件或 `git checkout -- <path>`）。

## 5. 验收门禁与实测要求（必须用数据说话）
* **测试夹具**：`tests/fixtures/...`
* **必跑命令（PowerShell 7，给用户跑时首行按 `AGENTS.local.md` 替换为本机 `cd` 路径）**：
  ```powershell
  cd "<REPO_ROOT>"
  node --check <changed_file> && node tests/unit/<test>.mjs && node tests/smoke/check_repo_rules.mjs
  ```
* **量化通过标准**：单测通过率 `100%`（注明用例总数）、性能 SLA（如 P95 耗时 / 粒子峰值）、ExitCode `= 0`。
* **视觉/交互人工签收（如适用）**：说明固定背景快照路径及待用户确认项。

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`YYYY-MM-DD HH:mm` | `Node v...`
* **量化实测输出**（贴真实统计、对比基线与 ExitCode）：
* **证据目录**：`docs/evidence/TASK-xxx/`
* **补丁与文档核查**：`无 [TEMP-PATCH]` / `PATCH-xxx`；已同步 `AGENTS.md` 与 `runtime/scratch/` 清理。

## 7. 中断交接点（Handoff Checkpoint，仅未完结时填写）
* **已完成步骤**：
* **未验证改动与待跑命令**：
