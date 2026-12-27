---
tier: L2
status: active
max_lines: 140
max_bytes: 6144
last_verified: 2026-12-27
---

# 越界发现与待立项池（Backlog）

> **用途**：开发任务过程中在 `Allowed Write` 白名单外发现的旧代码缺陷、技术债或优化点，**严禁顺手越界修改**，统一先登记于此，待后续单独拆任务书处理。

| 编号 | 发现日期 | 涉及路径 | 问题描述 / 建议事项 | 优先级 | 来源任务 | 状态 |
| :--- | :---: | :--- | :--- | :---: | :---: | :---: |
| `BL-001` | 2026-12-26 | `legacy/v1-tkinter/`, `assets/sprites/option-d/` | 旧版 tkinter 原型已归位至 `legacy/v1-tkinter/`，已重跑精修导出并归位锁定 `CORE-ASSET-01/02` | P1 | 规范建制 | `DONE` |
| `BL-002` | 2026-12-26 | `docs/archive/DESIGN_PLAN_v2.1_legacy.md` | 旧版整包设计稿已脱敏路径并归档至 `docs/archive/` | P2 | 规范建制 | `DONE` |
| `BL-003` | 2026-12-26 | `.git`, `.git/hooks/pre-commit` | 已初始化 Git 仓库、配置仓库级 GitHub 隐私邮箱、安装提交前防泄露钩子并完成首版基线提交 | P1 | 规范建制 | `DONE` |
| `BL-004` | 2026-12-27 | `assets/fonts/` | 后续跨机分发时按 SIL OFL-1.1 子集化打包 `LXGW WenKai` `.woff2` 字体（保留版权与 OFL 声明），确保未装该字体机器视觉一致 | P2 | TASK-003 | `OPEN` |
