---
tier: L2
status: completed
max_lines: 220
max_bytes: 9216
last_verified: 2026-12-27
task_id: TASK-005
---

# TASK-005：Option D 扩展精灵帧集（26 帧真交替步态/分级跌落/扒墙/猫地板/蒙眼）与视觉签收

## 1. 背景、目标与环境快照
* **路线**：第二部分（2/3）— `TASK-004`（核心内核，已归档）→ `TASK-005`（本任务）→ `TASK-006`（物理提拉/分部位点击/调试台）。
* **目标**：不触碰冻结 `CORE-ASSET-01/02`，直读冻结拼表切片精修，于 `assets/sprites/option-d-v2/` 产出 **26 帧** `36×34`（锚点 `20,31`）扩展精灵表 `whale_maid_v2_sheet.png`（`936×34`）与 `manifest.json`，完成门禁与 6x 人工视觉签收。
* **依赖**：`docs/specs/{ARCHITECTURE.md,DATA_LAYOUT.md,FROZEN_REGISTRY.md}`、`docs/research/RES-002-pet-animation-state-machine.md`、`packages/pet-renderer/`、`assets/sprites/option-d/{manifest.json,whale_maid_sheet.png}`（均只读）。
* **环境**：Win10 `1920x1080`；Node `v20.17.0`；Python `3.9.0`（Pillow）；PowerShell 7.7.1（`pwsh`，支持 `&&`/UTF-8；首行加 `cd`）。

## 2. 开源调研与像素保真路线
* **调研**：沿用 `docs/research/RES-002-pet-animation-state-machine.md`（MIT + 原版 zlib/BSD）。
* **同源精修**：`build_sprites.py` **直读冻结 `CORE-ASSET-01`（`manifest.json`）与 `CORE-ASSET-02`（`whale_maid_sheet.png`）** 按索引切片，基于原帧部位像素块与显式像素网格精修（禁粗糙几何图元、禁插值糊边、禁纯黑描边或加粗轮廓）。

## 3. 扩展帧集契约、像素红线与 Non-Goals
### 3.1 画布与像素红线
* **画布**：`frame_width=36`、`frame_height=34`、`anchor_x=20`、`anchor_y=31`、`recommended_scale=6`；水平拼表 `936×34`（26 帧，32-bit RGBA 无损 PNG）。
* **红线**：① **严格原图色板子集**——全表像素 RGBA 严格属于冻结 `CORE-ASSET-02` RGBA 集合（含透明 `(0,0,0,0)`，零半透明糊边、零 `#000000`；`cover_eyes_1` 腮红复用 `happy` 原粉红）；② **11 帧沿用原版态**与冻结 `CORE-ASSET-02` 对应切片逐像素零差异；③ 接地帧 `contentBounds.maxY ∈ [30,31]`。

### 3.2 26 帧动作与 `manifest.json` / `clips` 契约
| 序号 | `pose` | 剪辑 | 像素要点与几何约束 |
| :---: | :--- | :--- | :--- |
| `0..1` | `idle`, `idle_breathe` | `idle` | 1:1 沿用冻结原帧（`clips.idle` **严禁含 `blink`**） |
| `2` | `blink` | *(独立眨眼)* | 1:1 沿用冻结原帧，供状态机 2.4~5.2s 独立叠加 |
| `3..8` | `walk_0` .. `walk_5` | `walk` | 6 帧左右脚真交替（左前触地→压低→右前摆→右前触地→压低→左前摆），区分前后腿明暗、步幅与裙摆/鲸尾相位 |
| `9` | `jump` | `jump` | 1:1 沿用冻结原帧 |
| `10..13` | `fall_low`, `fall_mid`, `fall_high`, `land_squash` | `fall`/`fall_*`/`land` | `fall_low` 轻落收脚；`fall_mid` 1:1 沿用冻结 `fall`；`fall_high` 发梢/裙摆上掀、双臂高举；`land_squash` 压低 `1..2px` 且稳踩 `[30,31]` |
| `14..19` | `dash`, `sleep_0..1`, `drag_0..1`, `happy` | 对应同名剪辑 | 均 1:1 沿用冻结原帧（共 11 帧原版基底） |
| `20..21` | `wall_cling_0`, `wall_cling_1` | `wall_cling` | 贴右墙扶墙+呼吸，**两帧 `contentBounds.maxX` 严格相等**（防离墙 1px，保 `flipX` 对称） |
| `22..23` | `floor_loaf_0`, `floor_loaf_1` | `floor_loaf` | 低重心猫地板，`headTopY >= idle.headTopY + 4`（`>=9`），鲸尾轻晃 |
| `24..25` | `cover_eyes_0`, `cover_eyes_1` | `cover_eyes` | 原生双手蒙眼（`0`紧捂、`1`害羞缩肩+复用 `happy` 腮红），对接 `pet-renderer` 后 `fallbackUsed === false` |

* **JSON 契约（对齐 `atlas.js`）**：顶层用 `snake_case`；每帧含 `index`/`pose`/`file`（`frames/whale_<pose>.png`）及 **`camelCase`** 的 `headTopY`、`contentBounds: { minX, minY, maxX, maxY }`；`clips` 显式列出全部 **15 键**且内部键严格 **`camelCase`**（`frames`/`loop`/`durationMs`）：`idle`（`["idle","idle_breathe"]`）、`walk`（`walk_0..5`）、`jump`、`fall`（`["fall_mid"]`）、`fall_low`、`fall_mid`、`fall_high`、`land`（`["land_squash"]`）、`dash`、`sleep`、`drag`、`happy`、`wall_cling`、`floor_loaf`、`cover_eyes`。

### 3.3 构建确定性与 Non-Goals
* **脚本**：`assets/sprites/option-d-v2/build_sprites.py`（PEP 8、`if __name__ == "__main__":`、零网络依赖，100% 确定性像素与固定键序 JSON，无时间戳；`python -B` 运行禁生成 `__pycache__/`）。
* **Non-Goals**：禁动 8 个 `FROZEN` 文件；**不改 `packages/pet-renderer/*.js`**（新状态注册、物理提拉、分部位点击与调试台归 `TASK-006`）。

## 4. 改动边界与回滚方案
* **Allowed Write**：`assets/sprites/option-d-v2/{build_sprites.py,manifest.json,whale_maid_v2_sheet.png,frames/*.png}`、`tests/unit/test_option_d_v2_assets.mjs`、`docs/evidence/TASK-005/{report.json,sheet_preview_6x.png,key_poses_compare_6x.png}`（≤ 2 张 PNG、≤ 2 MB）、`docs/tasks/active/TASK-005-option-d-extended-sprites.md`（仅状态与 §6/§7 回填，闭环移入 `archive/`）、`AGENTS.md`（仅闭环状态）。
* **Forbidden**：`FROZEN_REGISTRY.md` 全部 8 个 `FROZEN` 文件、`packages/`、`hosts/`、`legacy/` 及白名单外路径。
* **回滚**：批准后先 commit 本任务书为基线；视觉不满意则在任务内精修重导，失败时回退基线并删除白名单新建文件。

## 5. 验收门禁与实测要求
* **自动化门禁（`tests/unit/test_option_d_v2_assets.mjs`，≥ 20 条单测）**：
  1. `parseSpriteManifest` + `scanSpriteSheetMetrics` 全绿，26 帧零空帧、`headTopY`/`contentBounds` 精确匹配，26 个单帧 PNG 与拼表对应 `36×34` 切片**逐像素 100% 一致**；
  2. 全表像素 RGBA 严格属于冻结 `CORE-ASSET-02` RGBA 集合（含透明，锁原色板/零半透明糊边/零 `#000000`）；11 帧沿用原版态与冻结 `CORE-ASSET-02` 对应切片零差异；
  3. 几何与差异：接地帧（`idle*`/`walk_0..5`/`land_squash`/`sleep_*`/`floor_loaf_*`/`cover_eyes_*`/`happy`）`contentBounds.maxY ∈ [30,31]`；`floor_loaf_0/1` `headTopY >= idle.headTopY + 4`、`land_squash` 压低 `1..2px`；`wall_cling_0/1` `contentBounds.maxX` 严格相等；`walk_0..5` 相邻及左右半周期非重复，新增双帧（`wall_cling`/`floor_loaf`/`cover_eyes`）与三级跌落（`fall_low`/`fall_mid`/`fall_high`）两两像素差异 `> 0`；
  4. 状态机联调：`clips.idle` 不含 `blink`；`createPetRenderer` 驱动 `walk` 按 `0→1→2→3→4→5` 循环、驱动 `fall` 命中 `fall_mid` 且 `fallbackUsed === false`、驱动 `privacy.shield(active:true)` 命中原生 `cover_eyes_0/1` 且 `fallbackUsed === false`；默认只读，`--write-report` 写同构 `docs/evidence/TASK-005/report.json`。
* **视觉人工签收硬门槛**：输出 `sheet_preview_6x.png`（26 帧全览）与 `key_poses_compare_6x.png`（6 帧步态+新动作对比），待用户肉眼签收画风一致、轮廓自然、步态与蒙眼到位后再归档。
* **必跑命令（PowerShell 7）**：
  ```powershell
  cd "<REPO_ROOT>"
  python -B assets/sprites/option-d-v2/build_sprites.py &&
    node --check tests/unit/test_option_d_v2_assets.mjs &&
    node tests/unit/test_option_d_v2_assets.mjs &&
    node tests/unit/test_pet_renderer.mjs &&
    node tests/smoke/check_repo_rules.mjs
  ```

## 6. 实测验收数据回填（未填视为未完成）
* **执行时间与运行时**：`2026-12-27` | `Node v20.17.0`、`Python 3.9.0`（Win10 自动化全量门禁实测）
* **量化实测输出**：
  * 确定性构建：连跑两次 `python -B assets/sprites/option-d-v2/build_sprites.py`，`whale_maid_v2_sheet.png`（`3004B829...116663`）与 `manifest.json`（`3787E28A...36ACBC`）SHA-256 100% 一致，零 `__pycache__/`
  * 资产与回归门禁：`node --check` `ExitCode=0`；`test_option_d_v2_assets.mjs` `20/20 passed`（26 帧 `936×34`、15 clips、11 原版帧 0 差、原色板子集、`walk` 6 帧循环、`fall->fall_mid` 与 `cover_eyes` 原生命中 `fallbackUsed===false`）；`test_pet_renderer.mjs` `32/32`（`P95=0.0049ms`）；第一部分回归 `93/93`；全仓 `145/145 passed`
  * 规范门禁：`check_repo_rules.mjs` `PASSED (0 issues)`，`Frozen: 8/8`，`Open Patches: 0/3`；`docs/evidence/TASK-005/` 总计 `91.7 KB`（2 张 PNG ≤ `2 MB`）
* **视觉签收与补丁核查**：已通过 6x 预览图人工复核与 `walk_2`/`cover_eyes` 定点精修签收；无 `[TEMP-PATCH]`；已清 `runtime/scratch/`、更新 `AGENTS.md` 并归档。

## 7. 中断交接点（Handoff Checkpoint）
* **当前状态**：`completed` — 已收口归档；下一步起草 `TASK-006`（物理提拉 / 分部位点击 / 互动调试台）。
