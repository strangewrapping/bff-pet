---
tier: L1
status: active
max_lines: 180
max_bytes: 7168
last_verified: 2026-12-26
ssot_scope: 文档治理、开发流程、开源调研、验收门禁、冻结与补丁铁律
---

# 工程开发与治理铁律

## 1. 文档分级、体积红线与防腐（Doc GC）
* **四级上限**：`L0`（`AGENTS.md`）≤ 90 行 / 3.5 KB；`L1`（`docs/specs/*.md`）≤ 180 行 / 7 KB；`L2`（`docs/tasks/*.md`）≤ 220 行 / 9 KB；`L3`（调研 ≤ 150 行，证据按任务隔离）。
* **单一真相源（SSOT）**：每条规则只在一处权威文档定义，其余文件仅写路径指针，严禁复制全文或在末尾叠“v2/v3 补丁段”。
* **强制头部**：所有 L0/L1/L2 文档必须包含 `tier`、`status`、`max_lines`、`max_bytes`、`last_verified`。
* **定期清理**：每次任务闭环更新 `AGENTS.md` 进度并清理 `runtime/scratch/`；每完成 1 阶段或累计 4 张任务书执行一次 Doc GC（跑自检、清死链、淘汰草稿交由 Git 留痕，`docs/archive/` 仅留极少数里程碑快照）。

## 2. 功能拆分、任务书与改动边界
* **原子拆分**：阶段开工前先拆为可独立验收的子功能（单任务建议产出 ≤ 3 核心文件）。
* **本地先立项**：写代码前按 `docs/tasks/_TEMPLATE.md` 在 `docs/tasks/active/TASK-xxx.md` 生成任务书并获确认。
* **零上下文门槛**：新 AI 仅读 `AGENTS.md` + 当前任务书即可完整开发，任务书须自包含环境、契约、非目标（Non-Goals）、回滚方案与中断交接点。
* **严禁越界**：只改 `Allowed Write` 白名单文件，且禁止在白名单文件内顺手实现 `Non-Goals` 逻辑；范围外问题一律登记到 `docs/tasks/BACKLOG.md`。
* **并发写锁**：`docs/tasks/active/` 同时 ≤ 2 张任务书，且两张任务书的 `Allowed Write` 严禁交集。

## 3. 开发前开源调研门禁与依赖准入
* **先查成熟案例**：非纯业务新功能开工前须调研 ≥ 2 个成熟开源项目/算法，结论落盘 `docs/research/RES-xxx-<topic>.md`（模板见 `docs/research/_TEMPLATE.md`）。
* **合规与核验**：调研必须记录仓库 URL、核验日期、**License 类型**与借鉴细节（MIT/Apache-2.0/BSD 可参考适配；GPL/AGPL 仅学思路严禁抄码）。
* **轻改动豁免**：仅改文案、调配色数值或修复 ≤ 5 行显性 Bug 可豁免调研，须在任务书注明原因。
* **零依赖准入**：`packages/*` 核心包默认零第三方运行时依赖，新增任何外部依赖须单独审批。

## 4. 冒烟、门禁与实测数据验收
* **测试分层**：核心算法配单元测试（`tests/unit/`），关键链路配一键冒烟/门禁脚本（`tests/smoke/`），每次收口必跑 `node tests/smoke/check_repo_rules.mjs`。
* **禁止口头验收**：汇报完成必须给出：① 实际执行命令与运行时版本（提供给用户本地复跑的命令首行必带 `cd "<REPO_ROOT>"`，具体本机路径见 `AGENTS.local.md`）；② 量化结果（`Pass/Fail`、P95 耗时、粒子峰值、ExitCode）及基线对比；③ 测试夹具路径与证据目录 `docs/evidence/TASK-xxx/`。
* **视觉类双轨验收**：文字抗背景、描边、烟雾手感采用“客观自动化指标 + 固定背景快照 + 人工签收”双轨标准。
* **隐私专项门禁**：涉及 `plugin-input-sense` 的改动必测密码框断流、密钥前缀熔断与内存清零，且 `runtime/logs/` 严禁打印用户键入原文。

## 5. 核心代码归档冻结与变更审批
* **状态机**：`PENDING` → `FROZEN` → `CR_APPROVED` → `RE_FROZEN`。
* **机械锁校验**：核心模块通过全量门禁且无未清补丁，经用户确认后登记 `docs/specs/FROZEN_REGISTRY.md` 并写入 **SHA-256 哈希**，由自检脚本自动比对防误改。
* **逻辑与数据分离**：冻结核心执行代码（如 `parser.js`），不冻结可配置数据（如 `data/defaults/palettes/`），兼顾稳定与扩展。
* **变更申请（CR）**：非改不可时先在 `FROZEN_REGISTRY.md` 提交 CR，获用户明确批准后方可解冻修改，改完必重跑历史全部门禁并刷新哈希。

## 6. 临时补丁（Patch）治理与清零
* **打标入账**：仅限临时止血；代码须标 `[TEMP-PATCH][PATCH-xxx] 原因 | 场景 | 整改任务` 并同步登记 `docs/tasks/PATCH_LEDGER.md`，同时配最小复现用例。
* **硬红线**：① 含 `OPEN` 补丁的模块**禁止冻结**；② 同一文件/函数**严禁叠 2 个补丁**（直接转重构）；③ 单补丁最大存活期 **≤ 2 张任务书**，全局 `OPEN` 上限 **≤ 3 个**，超限立刻暂停新功能强制清债。

## 7. Git 版本、回滚与密钥防泄露
* 任务开工前确认工作区干净；核心模块冻结或阶段里程碑必须打 Git Tag（如 `milestone-p1-v1.0`）便于秒级回滚。
* 真实 API Key、个人邮箱、本机绝对路径与敏感抓屏只放 `.env` / `AGENTS.local.md` / `*.local.json`（不入库），严禁出现在源码、文档或 `docs/evidence/` 中；本仓库 Git 提交邮箱须使用 GitHub `users.noreply.github.com` 隐私地址，并启用 `.git/hooks/pre-commit` 自动拦截。
