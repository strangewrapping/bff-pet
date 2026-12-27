---
tier: L1
status: active
max_lines: 180
max_bytes: 7168
last_verified: 2026-12-27
ssot_scope: 多语言代码格式、跨语言协议命名、注释与工具检查规范
---

# 代码格式、命名与注释规范

## 1. 通用可读性原则
* **编码与换行**：全仓统一 `UTF-8`（无 BOM）、`LF` 换行符（`.bat` 批处理除外）。
* **规模与复杂度红线**：
  * 单函数建议 **≤ 50 行**，最大嵌套 **≤ 3 层**（优先用早返回 Guard Clause 拍平）。
  * 单源码文件建议 **≤ 350 行**；超过时按职责拆分，避免“上帝文件”。
* **零魔法数字**：阈值、颜色、停顿系数、上限一律抽为文件顶部具名常量并带单位后缀（如 `DEFAULT_CHAR_DELAY_MS = 42`、`MAX_SMOKE_PARTICLES = 400`）。
* **显式错误与兜底**：外部输入、流式切片、配置读取必须做边界校验与安全降级；**严禁空 `catch {}`** 静默吞异常。

## 2. 多语言格式约定
| 维度 | JS / TS（核心与宿主） | Python（素材/辅助脚本） | JSON / YAML / CSS / MD |
| :--- | :--- | :--- | :--- |
| **缩进** | 2 空格 | 4 空格（PEP 8） | 2 空格 |
| **引号/分号** | 双引号、显式分号 | 双引号 | JSON 严格双引号、无尾逗号 |
| **变量/函数** | `camelCase` | `snake_case` | CSS 类名 `kebab-case` |
| **类/类型** | `PascalCase` | `PascalCase` | MD 标题按层级递增 |
| **常量** | `UPPER_SNAKE_CASE` | `UPPER_SNAKE_CASE` | — |
| **模块与入口** | ES Modules（`.js`/`.mjs`），禁全局污染 | 显式 `if __name__ == "__main__":` | UTF-8 无 BOM |

## 3. 跨语言协议统一命名（防混用）
为保证 JS/TS、Python、Go、Java 插件对接零歧义，所有跨进程 JSON 消息严格统一：
* **JSON 字段键名**：统一 `camelCase`（如 `presetKey`、`charDelayMs`、`headTopY`）。
* **事件类型 `type`**：统一 `dot.case`（如 `say.stream`、`say.preset`、`privacy.shield`）。
* **枚举值 / 状态码**：统一 `snake_case`（如 `flush_to_smoke`、`password_field`、`cover_eyes`）。

## 4. 注释规范（重“Why”轻“What”）
* **文件头注释（强制，3～5 行）**：写清模块职责、对外边界、依赖项；已冻结文件首行加 `[FROZEN]`。
* **公开 API 注释（强制）**：JS/TS 用 JSDoc 标明 `@param`、`@returns` 及异常/兜底行为；Python 用简明 Docstring。
* **行内注释**：
  * **必须写**：解释“为何这样设计”、非直观算法、兼容踩坑（如死区滤波阈值、Alpha 合成顺序、半截流式码缓冲策略）。
  * **禁止写**：复述代码字面意思的废话注释（如 `count += 1 // 计数加 1`）。
* **合法标记**：仅允许 `TODO(TASK-xxx):`、`FIXME(TASK-xxx):`、`[TEMP-PATCH][PATCH-xxx]`，严禁遗留无主 `TODO`。

## 5. 静态检查与本机脚本约束
* JS/ESM 文件提交前必跑语法检查：`node --check <file>`；后续引入打包工具时配 ESLint / Prettier（Python 配 Ruff）。
* 本机用户终端已升级至 **PowerShell 7（`pwsh` 7.7.1）**，支持 `&&` 链式短路与默认 UTF-8；若在兼容脚本或调用旧版 `powershell.exe` 5.1 的工具中串联命令，仍用 `;` 并检查 `$LASTEXITCODE`；含空格路径始终双引号包裹。
* **用户可执行命令首行必带 `cd`**：凡提供给用户手动粘贴运行的冒烟、门禁或调试 PowerShell 命令，**第一行必须写入** `cd "<REPO_ROOT>"`（AI 输出时按不入库的 `AGENTS.local.md` 替换为本机实际路径），避免手动查找目录。
