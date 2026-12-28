---
tier: L0
status: active
max_lines: 90
max_bytes: 3584
last_verified: 2026-12-28
---

# BFF-Pet 项目总索引（AI 入口必读）

## 1. 定位、进度与环境快照
* **定位**：`<REPO_ROOT>`（本机实际路径见不入库的 `AGENTS.local.md`），《Celeste》像素风鲸鱼娘动态桌宠（微内核，支持独立桌面与客户端嵌入，插件按需部署）。
* **推进顺序**：① `packages/text-engine/`（已冻结 `milestone-p1-v1.0`）→ ② 动作与多帧步态（`TASK-004`/`005`/`006`）→ ③ 跟随、碰撞与双宿主。
* **当前状态**：第一部分已冻结（`CORE-ASSET-01/02`、`CORE-TEXT-01..06`，`milestone-p1-v1.0`，`93/93`）；第二部分已完成归档（`RES-002`、`TASK-004` `32/32`、`TASK-005` `20/20`、`TASK-006` `39/39`，30 帧 `option-d-v2` 与 `hosts/pet-sandbox/`，全仓 **`184/184`**；参考档案 `REF-001`）；待确认是否冻结第二部分（`milestone-p2-v1.0`）并启动第三部分调研 `RES-003` 与 `TASK-007`。
* **运行环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`（缺 `PyQt6` QtCore DLL）；Git `2.56.0`；**PowerShell 7.7.1（`pwsh`，支持 `&&` 与默认 UTF-8；给用户跑的命令首行必加 `cd "<本地仓库路径>"`，见 `AGENTS.local.md`）**。

## 2. 六条绝对红线
1. **先立任务书**：无 `docs/tasks/active/TASK-xxx.md` 及写边界，禁写业务代码。
2. **先开源调研**：新功能开工前须在 `docs/research/` 留存合规参考结论。
3. **禁越界与擅改冻结区**：严守任务书白名单；`FROZEN` 文件未经 CR 审批禁动。
4. **用测试数据说话**：禁止口头“已通过”，必须给命令、实测数据与自检结果。
5. **补丁禁直接归档**：临时补丁须标 `[TEMP-PATCH]` 并入台账，禁叠补丁，清零前禁冻结。
6. **视觉与隐私底线**：严守 Option D 原图比例、禁加粗黑边；密钥/个人邮箱/本机绝对路径/明文输入严禁入库或打日志。

## 3. 冲突裁决优先级（SSOT）
`实测门禁与 FROZEN 契约` > `已审批当前 TASK-xxx` > `L1 docs/specs/` > `L3 research/archive`

## 4. 文档按需路由（严禁一次性全读）
| 当前需求 | 仅读取对应路径 |
| :--- | :--- |
| 架构、事件协议、隐私蒙眼机制 | `docs/specs/ARCHITECTURE.md` |
| 第一部分：样式码、抗背景、MC 烟雾 | `docs/specs/TEXT_ENGINE_SPEC.md` |
| 开发流程、调研、门禁、冻结与补丁 | `docs/specs/DEV_RULES.md` |
| 代码格式、命名、注释与工具约束 | `docs/specs/CODE_STYLE.md` |
| 目录分类、数据隔离与术语表 | `docs/specs/DATA_LAYOUT.md` |
| 冻结文件清单与变更申请（CR） | `docs/specs/FROZEN_REGISTRY.md` |
| 当前任务 / 补丁台账 / 待办池 | `docs/tasks/active/`、`docs/tasks/PATCH_LEDGER.md`、`docs/tasks/BACKLOG.md` |
| 规范机械化自检门禁 | `node tests/smoke/check_repo_rules.mjs` |
