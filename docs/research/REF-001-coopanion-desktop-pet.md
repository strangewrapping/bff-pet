---
tier: L3
status: active
max_lines: 150
max_bytes: 6144
last_verified: 2026-12-27
research_id: REF-001
---

# REF-001：Coopanion 开源桌宠项目参考档案

* **参考项目**：`Pal-AI-Lab/Coopanion`
* **仓库地址**：`https://github.com/Pal-AI-Lab/Coopanion`
* **官网地址**：`https://coo.palailab.org`
* **核验日期**：2026-12-27（核验版本 `v0.2.31`，约 4.3k Stars）
* **开源协议**：`AGPL-3.0-or-later`（另附 CLA，Steam 版为单独商用授权）
* **合规结论**：**仅限学习产品思路与架构模式，严禁复制源码、构建脚本或美术精灵资源**（遵守 `docs/specs/DEV_RULES.md §3`）。

## 1. 项目定位与架构概览
* **定位**：基于 Electron + Cortico 微内核的跨平台 AI 桌面陪伴体（支持 Windows 10/11、macOS 13+、Linux X11），内置 Coo、DeepSeek Chan（大肥鱼鲸鱼娘）、Gemini Chan 等形象。
* **核心分层**：`core`（Cortico 协调器与扩展生命周期）+ `packages` / `worlds`（含桌面桌宠 World、闹钟、QQ 机器人、画室、小游戏等）+ `app`（Electron 透明置顶宿主）+ `console`（设置控制台）。
* **与 BFF-Pet 差异**：Coopanion 偏向重型 AI Agent 平台（含 CUA 电脑操作与独立管理台）；BFF-Pet 坚持**零依赖纯 Canvas 2D 可移植微内核**（无框抗背景字幕 + 行内样式码 + MC 像素烟雾 + Option D 原精度物理互动 + 客户端可嵌入）。因此**不作为宿主依赖或插件基座**，仅作第三部分与第四层规划参考。

## 2. 按 BFF-Pet 层级整理的可借鉴点
| BFF-Pet 目标层级 | Coopanion 成熟做法 | 拟借鉴落地方向（独立重写） |
| :--- | :--- | :--- |
| **Layer 1 · 桌面宿主**<br>（第三部分 `hosts/*`） | 1. 透明置顶窗 + OBS 透明浏览器源导出；<br>2. Windows 便携版将程序与 `data/` 统一收口，规避 `Program Files` 写权限并支持多开；<br>3. 前台遇系统支付/敏感窗自动降层级避免遮挡 | 1. `client-embed-sdk/` 与桌面宿主共享内核，天然支持 OBS Browser Source 嵌入；<br>2. 便携数据目录结构与当前 `data/` 隔离理念一致；<br>3. 隐私守卫除 `cover_eyes` 蒙眼外，可补充 UAC/系统弹窗主动降层逻辑 |
| **Layer 2 · 表现与手感**<br>（二/三阶段打磨） | 1. 动森式短音节说话声替代生硬打字机音效；<br>2. 头顶状态小图标（思考/读文件/搜索/写文件）；<br>3. 桌宠、气泡、字号三项独立缩放与四档动效强度；<br>4. 开放 Figure Pack 形象包契约支持换装与多配色 | 1. 动森式短音节与 `packages/text-engine/` 流式吐字及情绪样式码契合；<br>2. 轻量状态图标可直接挂接现有 `headTopY` 锚点；<br>3. 后续可将 `option-d-v2` 抽象为可插拔形象包清单，不改内核 |
| **Layer 4 · 插件与记忆**<br>（`plugins/*`） | 1. 纯文本 `PARTNER.md` + 按主题/日期分文件 + Git 自动留痕记忆；<br>2. 本地优先语音识别（按住说话）+ 人类动键鼠立即中断 AI；<br>3. 闹钟/提醒与桌宠本体高频联动 | 1. 轻量纯文本可回滚记忆比早期引入重型向量库更契合本项目；<br>2. 人类输入抢占规则纳入 `packages/protocol/` 优先级设计；<br>3. 高频提醒走 `plugin-notifier` |
| **工程与冷启动** | 打包期预编译核心模块、启动时工作区快照非阻塞 | 第三部分构建 `hosts/desktop-electron/` 时保证首帧渲染不被磁盘扫描阻塞 |

## 3. 明确不采用项与后续用法
* **不直接写其插件作为主线**：其 Figure Pack 沙箱仅画角色本体，无法接管外层气泡（会丧失无框字幕、样式码与 MC 烟雾）且难以支持自定义物理与分部位热区；深度魔改其桌宠 World 又会触发 AGPL-3.0 传染与高频破坏性升级风险。
* **后续用法**：启动第三部分（透明点击穿透桌面宿主与字幕跟随）立项前，与至少 1~2 个 MIT/Apache-2.0 透明桌宠项目一并汇总写入正式 `RES-003` 调研报告，按需转入 `docs/tasks/BACKLOG.md`。
