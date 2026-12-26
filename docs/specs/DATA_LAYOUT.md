---
tier: L1
status: active
max_lines: 180
max_bytes: 7168
last_verified: 2026-12-26
ssot_scope: 目录与数据分类、默认与本地覆盖隔离、命名规范、证据瘦身与术语表
---

# 目录分类、数据管理与核心术语表

## 1. 顶层目录职责（严禁混堆）
| 目录 | 性质 | 存放内容与隔离边界 |
| :--- | :---: | :--- |
| `docs/specs/` | 入库 | L1 权威规范（单文件 ≤ 180 行 / 7 KB） |
| `docs/tasks/` | 入库 | `_TEMPLATE.md`、`BACKLOG.md`、`PATCH_LEDGER.md`、`active/`、`archive/` |
| `docs/research/` | 入库 | 开发前开源调研结论（`RES-xxx-<topic>.md`，≤ 150 行） |
| `docs/evidence/` | 入库 | 按 `TASK-xxx/` 隔离的验收摘要与基准图（禁塞冗长原始日志） |
| `docs/archive/` | 入库 | 极少数里程碑旧稿快照（淘汰草稿直接删除，由 Git 留痕） |
| `packages/` | 入库 | 零框架核心可移植源码（`protocol/`、`text-engine/`、`pet-renderer/`） |
| `hosts/` | 入库 | 宿主壳（`sandbox-demo/`、`desktop-electron/`、`client-embed-sdk/`） |
| `plugins/` | 入库 | 按需选装插件（`plugin-notifier/`、`plugin-llm-chat/`、`plugin-input-sense/`、`plugin-voice/`） |
| `assets/` | 入库 | 只读静态美术与字体（`sprites/`、`fonts/`、`previews/`） |
| `data/` | 入库 | 结构化业务数据，按类型与环境隔离（见第 2 节） |
| `tests/` | 入库 | `unit/`（单测）、`smoke/`（冒烟与门禁脚本）、`fixtures/`（静态测试样本） |
| `runtime/` | **忽略** | 运行产物：`cache/`、`logs/`、`scratch/`、`user-data/`（全进 `.gitignore`） |
| `legacy/` | 入库 | 历史旧版原型隔离区（如 `legacy/v1-tkinter/`） |

## 2. 数据文件分类与“出厂默认 vs 本地覆盖”
* `data/schemas/`：协议与配置的 JSON Schema 校验定义。
* `data/defaults/`：随项目分发的出厂默认数据，按域建子目录：
  * `data/defaults/presets/`（预设文本模板与变量池）
  * `data/defaults/palettes/`（样式码颜色槽位、Option D 锁定色板）
  * `data/defaults/privacy-rules/`（敏感进程、窗口标题与密钥前缀规则）
* **本地覆盖规则**：用户自定义覆盖写入 `runtime/user-data/` 或同目录 `*.local.json`（均在 `.gitignore` 中），升级项目绝不覆盖用户私有配置。
* **草稿禁区**：调试脚本与临时输出严禁丢在根目录，统一放入 `runtime/scratch/` 并在任务闭环时清空。

## 3. 证据防膨胀与统一文件命名
* **证据瘦身**：`docs/evidence/TASK-xxx/` 仅保留验收摘要（Markdown/JSON）与最新 ≤ 3 张关键背景对比图，单目录原则上 ≤ 2 MB；过程原始日志一律放 `runtime/logs/`。
* **文件命名规范**：
  * 规范文档：`UPPER_SNAKE_CASE.md`（如 `DEV_RULES.md`）；调研：`RES-001-<kebab-topic>.md`；任务书：`TASK-001-<kebab-slug>.md`。
  * 精灵帧：`<role>_<pose>_<frame>.png`（如 `whale_walk_01.png`）。
  * **严禁命名**：禁止出现 `new`、`final`、`final2`、`copy`、`temp`、`test123` 等临时词后缀。

## 4. 核心术语表（Glossary）
| 术语 | 项目唯一含义 |
| :--- | :--- |
| **兜底（流式/排版/字形）** | 三层明确语义：① 半截样式码先缓冲防裸露、超时/非法降级为纯文本；② 超长无空格英文/URL 按像素宽度硬断行；③ 像素字体缺字时回退系统字体 |
| **隐私守卫（Privacy Shield）** | 检测到密码框/敏感窗口/明文密钥前缀时，采集源头断流、清空内存缓冲并广播 `privacy.shield` |
| **蒙眼回避（`cover_eyes`）** | 收到 `privacy.shield` (`active: true`) 后最高优先级触发的双手捂眼姿态 |
| **归档冻结（`FROZEN`）** | 通过全量门禁且无补丁的核心文件，写入 `FROZEN_REGISTRY.md` 及 SHA-256 哈希后只读锁定 |
| **门禁（Gate）** | `tests/smoke/` 下的自动化校验脚本，任一断言失败即返回非零退出码阻断交付 |
