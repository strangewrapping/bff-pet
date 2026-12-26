---
tier: L3
status: active
max_lines: 150
max_bytes: 6144
last_verified: 2026-12-26
research_id: RES-001
---

# RES-001：Canvas 富文本流式解析、逐字动效与像素烟雾消散开源方案调研

* **关联任务**：`TASK-001`、`TASK-002`、`TASK-003`（第一部分 `packages/text-engine/`）
* **核验日期**：2026-12-26
* **调研目标**：在零框架依赖前提下，参考成熟开源项目的富文本标记解析、流式打字机游标、逐字帧动效、像素字体选型与离屏 `getImageData` 像素粒子消散机制，避免闭门造车与 License 隐患。

## 1. 成熟开源案例对比（已核验 License）
| 项目 / 库 | 仓库 URL | License | 合规结论 | 核心实现机制 |
| :--- | :--- | :---: | :---: | :--- |
| **phaser3-rex-notes** (`TagText` / `TextTyping` / `TextPage`) | `https://github.com/rexrainbow/phaser3-rex-notes` | MIT | 可参考适配 | 将标记解析、打字机显隐游标与按行分页彻底拆层；显隐游标仅推进可见字符索引，避免中途暴露源码标签 |
| **Godot Engine** (`RichTextLabel` + `RichTextEffect`) | `https://github.com/godotengine/godot` | MIT | 可参考适配 | 标记一次编译为扁平字形/样式队列，渲染帧仅对可见字符执行轻量 `CharFXTransform(offset, color, t, index)`，零重排开销 |
| **Disintegrate** (Canvas 粒子拆解库) | `https://github.com/ZachSaucier/Disintegrate` | MIT | 可参考适配 | 目标区域先绘入离屏 Canvas，通过 `getImageData()` 按步长与 Alpha 阈值采样生成轻量粒子，并按坐标波浪延迟分批激活 |
| **Fusion Pixel Font / Ark Pixel Font** | `https://github.com/TakWolf/fusion-pixel-font`<br>`https://github.com/TakWolf/ark-pixel-font` | SIL OFL-1.1 | 可随软件打包（须保留版权与 OFL 声明） | 12px 真点阵泛中日韩像素字体；Fusion Pixel 汉字覆盖完整适合作首选，Ark Pixel 尚在补字适合作为备选 |

## 2. 关键实现细节与开源暴露的踩坑点
* **解析与渲染解耦（借鉴 Godot + Rex）**：
  * 将三模语法（`字#CSAVDD`、`@#CSAVDD...@#0`、`{c:,s:,a:,v:,d:}...{/}`）统一编译为不可变字素节点 `GlyphToken { char, color, scale, anim, amp, delayMs }`。
  * 帧渲染只读取节点表计算三角/抖动位移，**绝不在 `requestAnimationFrame` 里重复跑正则解析**。
* **流式切片边界坑**：
  * 传统游戏引擎的 `TextTyping` 多面向静态全文；接入 LLM 流式推流（`pushChunk`）时，切片可能正好断在 `#12` 或 `{c:#ff` 中间。
  * 对策：解析器维护有界挂起缓冲（`pendingBuffer`），仅在字符构成合法前缀时暂挂；一旦字符违规、超过最大前缀长度或收到 `endStream()`，立刻安全降级为普通纯文本吐出，杜绝永久卡死与源码裸露。
* **离屏像素采样性能坑（借鉴 Disintegrate）**：
  * 逐像素（步长 1）采样整行高清文字会瞬间生成 2000+ 粒子导致 GC 抖动与帧率暴跌；且大画布 `getImageData()` 回读较慢。
  * 对策：仅在**行溢出起烟瞬间**对“单行紧凑包围盒”执行 1 次离屏渲染，使用 `2x2`/`3x3` 步长 + 50%~65% 稀疏抽样，配合**定长对象池 / 环形覆盖（硬上限 400 颗）**消除高频对象分配。
* **像素字体与生僻字坑**：
  * 优先使用 **Fusion Pixel 12px** 保证纯正像素锐度与中文完备度；字库外生僻字/Emoji 依赖浏览器 CSS font-family 回退链自动兜底。

## 3. 本项目取舍与落地策略
* **采用策略**：融合上述 4 个 MIT/OFL 方案的核心思想，用零外部依赖纯 ES Modules 拆分为 3 个原子任务推进：
  1. `TASK-001`：`parser.js`（三模流式状态机解析器）+ `presets.js`（可配预设模板与色板）+ 完整边界单测；
  2. `TASK-002`：`smoke.js`（紧凑离屏采样 + 400 上限 MC 火把方块烟雾粒子系统 + 压测门禁）；
  3. `TASK-003`：`renderer.js`（动态行高折行 + 四层抗背景管线）+ `index.js`（统一 SDK）+ `hosts/sandbox-demo/`（四背景调试台）。
* **明确舍弃**：不引入 Phaser / PixiJS / html2canvas 等重型框架，保证 `packages/text-engine/` 体积轻量、可无缝移植到独立 Electron/Tauri 壳或第三方客户端。
