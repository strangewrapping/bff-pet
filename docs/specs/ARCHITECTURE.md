---
tier: L1
status: active
max_lines: 180
max_bytes: 7168
last_verified: 2026-12-26
ssot_scope: 四层微内核架构、按需插件体系、统一事件协议与隐私守卫机制
---

# 系统架构、协议与隐私守卫规范

## 1. 四层微内核架构（独立部署 + 插件嵌入双形态）
| 层级 | 目录 | 职责与技术选型 |
| :--- | :--- | :--- |
| **Layer 4 · 可选插件层** | `plugins/*` | 按需安装，彼此独立进程或独立包，经 JSON-over-WS/HTTP 接入，支持任意语言二开 |
| **Layer 3 · 核心协调器** | `packages/protocol/` | 统一协议 Schema、预设模板路由、消息优先级抢占与动作联动总线（延迟 `< 10ms`） |
| **Layer 2 · 可移植渲染内核** | `packages/text-engine/`<br>`packages/pet-renderer/` | **零框架 HTML5 Canvas 2D**：第一部分透明字幕与 MC 烟雾；第二/三部分动作、跟随与碰撞 |
| **Layer 1 · 运行宿主层** | `hosts/*` | 形态 A：`desktop-electron/`（可零改换壳 Tauri 2，全透明点击穿透）；形态 B：`client-embed-sdk/`（`<bff-pet-overlay>` / `mountPet()`） |

> **放弃 `tkinter` 原因**：Windows 下 `tkinter` 仅支持 1-bit 色键透明，无法承载 MC 烟雾半透明淡出与抗背景暗晕，且无法嵌入第三方客户端。

## 2. 按需选装的四大能力插件（默认不强绑核心）
* **`plugin-notifier`**：本地预设模板（支持 `{{time}}`/`{{balance}}`/`{{task}}` 热重载）、整点报时、余额轮询、AI 任务完成 Hook（延迟 `< 10ms`）。
* **`plugin-llm-chat`**：统一兼容 OpenAI 协议，一键切换云端 API 与本地模型（Ollama / LM Studio / llama.cpp），流式吐字并引导原生输出情绪样式码。
* **`plugin-input-sense`**：独立可选守护进程/事件适配器，输出 `typing_chunk` / `key_burst` / `idle_timeout`；支持 AI 消费或本地纯规则回调；强制内置隐私守卫。
* **`plugin-voice`**：双引擎统一抽象——既可直连端到端实时语音多模态 API（AI 原生），也可插拔本地 ASR（Whisper / SenseVoice）+ 本地 TTS。

## 3. 统一消息协议（遵循 `camelCase` 键 / `dot.case` 事件 / `snake_case` 枚举）
```json
{
  "type": "say.stream",
  "id": "msg-20261226-01",
  "source": "notifier",
  "priority": 3,
  "interrupt": "flush_to_smoke",
  "payload": {
    "text": "任务跑完啦！@#123204快来看看~@#0",
    "presetKey": "ai_task_done",
    "vars": { "task": "编译测试", "cost": "3.2s" },
    "mood": "happy"
  }
}
```
* **事件类型**：`say.stream` / `say.once` / `say.preset` / `say.clear` / `privacy.shield`。
* **抢占策略**：`flush_to_smoke`（高优先级告警瞬间将闲聊化烟抢占）/ `queue` / `ignore_if_busy`。

## 4. 隐私守卫与“蒙眼回避”硬性机制（Privacy Shield）
1. **Windows 四重敏感检测**：
   * 主通道：UI Automation（UIA）实时读取焦点控件 `IsPassword` 属性（原生覆盖浏览器与桌面密码框）；
   * 兜底规则：终端 `ssh`/`sudo`/`gpg` 提示、密码管理器、UAC、网银/无痕窗口（规则表见 `data/defaults/privacy-rules/`）；
   * 明文密钥熔断：命中 `sk-`、`ghp_`、`-----BEGIN` 等特征立刻丢弃未提交缓冲；
   * 手动开关：全局快捷键或右键菜单一键进入隐私态。
2. **源头断流 + 内存清零**：命中瞬间在采集源头暂停键鼠与剪贴板捕获，清空未发缓冲，**零落盘、不上总线、不传 AI、严禁打日志**。
3. **动作联动**：广播 `{ "type": "privacy.shield", "active": true, "reason": "password_field" }` → 渲染层以最高优先级切入 `cover_eyes`（双手蒙眼回避），离开敏感框经 `300ms` 防抖确认后解除并恢复采集。

## 5. 二/三阶段路线指针（暂不实施）
* **第二部分**：保持 Option D `21x27` 精度与 1px 原图轮廓，扩充 6~8 帧左右脚真交替步态、高/中/低分级跌落、扒墙、猫地板、分部位点击互动、物理提拉与 `cover_eyes`。
* **第三部分**：单层全透明点击穿透画布、读取帧 `headTopY` + `±2px` 死区滤波与阻尼弹簧跟随、左右/顶部边界滑移避让与多屏适配。
