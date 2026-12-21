# 修仙山庄（`/Users/bachi/Downloads/修仙山庄.schem`）1:1 移植实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `/Users/bachi/Downloads/修仙山庄.schem`（195×160×193，Sponge v3，DataVersion 3465 = MC 1.20.2，`青岫玄门 · 太极凌霄`）**1:1 原尺寸**移植进主世界：在「恶地所在的沙漠带（树篱迷宫同带）」里放一个 183×187 占地的修仙山庄，与恶地/迷宫/宫殿/末地城等**唯一结构**零重叠；**循环地标（区域金字塔/冰封山/雪原/平地/海岛/巨型金字塔/空岛）按 `burning-arena.js` 先例压制**；**撒布结构**（沙漠神殿 `desertPyramid`、沙漠村庄 `desertVillage`、`uglyHouse` 等）逐格避让；不够大就沿北向沙漠带**逐带顺延**（用户：「换到迷宫所在的沙漠更靠北的一块沙漠」）；配设置面板第二行「山庄」瞬移按钮。

**Architecture:** 照宫殿（`palace.js`/`palace-terrain.js`/`palace-data.js`）三层分工 + 照 `burning-arena.js` 的「唯一结构避让 / 循环地标压制」裁定：
1. 离线烘焙 `tools/bake-xiuxian.mjs` 把 `.schem`（**只取 y≥2**，同宫殿口径，y=0~1 是作者留下的 195×193 矩形模板地台，不是建筑）**不做降采样**烘成 `assets/structures/xiuxian.json`（stride 5：`x,y,z,paletteIdx,meta`）。
2. `src/gen/structures/desert-bands.js`（新公共纯函数）：把「北方沙漠斑块 → 沙漠带」的粗筛扫描参数化抽出，**palace / endCity / xiuxian 三家共用**（红线 1：不复制 `palace.js` 的模块私有 `scanDesertBands`）。`palace.js` / `end-city.js` 改为委托调用，落点逐位不变。
3. `src/gen/structures/xiuxian.js`：锚点纯函数 —— **S=4 积分图**扫 183×187 全沙漠窗（8 格粗筛**放不下**这么大的窗，实测 0 命中，见 §2.3）；唯一结构 AABB/圆避让 + 循环地标压制（`xiuxianSuppressedLandmarks`，同 `burningArenaSuppressedLandmarks` 同构）；`bandIndex` 逐带顺延。
4. `src/gen/structures/xiuxian-terrain.js`：石墩托底 + 占地/植被管理区判据（同 `palace-terrain.js`）。
5. `apply.js` **阶段 2.992**（宫殿 2.991 之后、空中结构 2.5 之前）：光栅化 → `fillXiuxianPiers`；`pointContext` → `kind:'none'`；撒布剔除 `inXiuxianFootprint`（**含 `fp.real` 足迹探入**）；`giantAllowedAtFor` 单独加 `inXiuxianVegZone`；云 `skipAt` 的**启用条件与函数体都改**。
6. **`structure-json.js` 按 column 分桶**（阻断级必改，见 §3.2）：`rasterizeStructure` 对每个相交 column 全量遍历 133 万格 = 3.4ms/列，169 列 = 0.57s，genP95 直接撞破 10ms 门。
7. **世界高度**：`WORLD_MAX_Y` 96 → **192**（128 层 → 224 层；`SECTIONS_PER_COLUMN` 8 → 14）；`world-data.js:111` 的 `sy < 7` 改 `sy < SECTIONS_PER_COLUMN - 1`；`END_CITY_MAX_FLOOR_Y` 冻结为独立常量 18。
8. 设置面板第二行「山庄」按钮（紧跟「宫殿」之后）+ `Game.teleportToXiuxian()`。

**Tech Stack:** Node v26（烘焙 + 指纹 + 单测）、原生 ES module（无构建）、three r185.1 WebGPU（不改渲染管线）、Playwright（E2E）、pngjs（像素）。

**Spec:** 本文档即设计记录。完成后回写 `docs/superpowers/specs/2026-12-21-xiuxian-villa-port-design.md` 与 `docs/roadmap.md` v3.102。

---

## 0. 用户裁定（2026-12-21）

1. 引入 `/Users/bachi/Downloads/修仙山庄.schem`，**1:1 原尺寸复刻，不降采样**（用户：「我要求一比一复刻」）。
2. 放在**恶地所在的沙漠地界**（City 北方第一沙漠带，迷宫/恶地/宫殿同带），**不要和恶地、迷宫、宫殿重叠**。
3. 沙漠里的一些常规性建筑要**避让**山庄（金字塔、沙漠神殿、沙漠村庄等）。
4. 面积不够就**换一块沙漠** ——「换到迷宫所在的沙漠更靠北的一块沙漠」（沿北向沙漠带逐带顺延）。

## 0.1 审核结论与本轮修订（2026-12-21）

计划 v1 送 connect 对端（session `01a2944e`）审核，结论 **「不可执行」**：3 处阻断级 + 14 条必改。本轮全部修订，并追加自查新发现 2 条：

| # | 审核发现 | 修订 |
|---|---|---|
| B1 | `PALACE_MAX_GAP=2400` 够不到 z≈−5107（计划自称复用它的常量） | `XIUXIAN_MAX_GAP = 5600`、`XIUXIAN_SEARCH_HALF_X = 2400`（§2.3） |
| B2 | `rasterizeStructure` 每列全量遍历 133 万格 = 3.4ms/列，genP95 撞 10ms 门 | `loadStructure` 按 column 分桶缓存（§3.2） |
| B3 | `xiuxian → giant-pyramid → landmark-circles → xiuxian` 循环 import | **不碰 `giant-pyramid`**：循环地标改**压制**（照 `burningArenaSuppressedLandmarks`），无环（§2.4） |
| 1 | `END_CITY_MAX_FLOOR_Y` 冻结只保末地城自己；漏 10+ 个 `WORLD_MAX_Y` 消费方 | Task 1 全清单 + 出口判据（§3.4） |
| 2 | 硬编码清单漏 `test-scheduler-dispatch.js`(3) / `tests/light-mesh-sync.spec.mjs`(2)；nonempty 是 7 处不是 5，worker-gen 是 4 处不是 3 | Task 1 清单修正 |
| 3 | RLE 是错的药；真杀手是逐列全量遍历；`loadStructure('xiuxian')` 在 GEN 计时路径内 | 删除 RLE 备选；改分桶 + module 级预热（§3.2 / Task 4） |
| 4 | `scanDesertBands` 是 palace 私有未 export | 抽 `desert-bands.js` 公共参数化模块（§3.1） |
| 5 | `FLAT_TARGET=10` 退化；`EXACT_BUDGET` 成本未重标 | 描述改「首个合法候选胜」；`EXACT_BUDGET = 16`（§2.3） |
| 6 | 漏 `giantAllowedAtFor` / 撒布 `fp.real` 足迹 / 云 `skipAt` 启用条件 | Task 5 全部写入 |
| 7 | 计划里 `WORLD_MAX_Y` 同时写 176 与 192；内存按 3.75B 算错；DataVersion 写 1.23；§1.1 残留思考文本 | 统一 192；4B/格重算；1.20.2；已删 |
| 8 | 几何名写错 4 个（`slab`/`slab_updown`/`bed_head`/`bed_tail` 不存在） | 改 `half_block` / `half_block_updown` / `cobblestone_step`（§2.2） |
| 9 | Task 3 Files 缺 `package.json`；Task 7 缺 `check:arch` 的 `FORBIDDEN_NAMES` | 已补 |
| 10 | `CAPACITY` 是固定常量；山庄外表面可能撞预算走三级兜底，计划没提 | Task 8 bench `unusedVertexCount` |
| **自查 1** | **8 格粗筛找不到 183×187 的窗**（步长对齐后窗口落不进网格）：实测 14 seed 仅 4/14 有解 | 窗扫描改 **S=4 积分图全量枚举**（§2.3） |
| **自查 2** | 逐带避让「循环地标」时 2 个 seed 无解（6409090 / 42） | 循环地标改**压制**后 **14/14**（§2.3 实测） |

**审核 v2 复核（2026-12-21，结论：改完这 4 条可执行）追加**：

| # | 审核 v2 发现 | 修订 |
|---|---|---|
| B2-b | 分桶漏了 `fillXiuxianPiers`（`colMinNy` 遍历 4.68ms/列 × 34,221 列，比未分桶 rasterize 还贵） | `xiuxianGeometry` 的 `colMinNy` 也按 column 分桶（§3.2 / Task 5） |
| B2-c | 分桶漏了 `groundSupport` 路径（16 个撒布类型依赖）与 `noteXiuxianData`（85ms，在 GEN 路径内） | `groundSupport` 全量路径保留不动；`noteXiuxianData` 不再全量遍历（§3.2） |
| B3-b | 压制清单漏 `snowLand`（它在 `structure-layout.js` 是第六条独立路径；`minimap-regions.js`/`boss-map.js` 不读 layout） | 新增 `snowLandSuppressedByXiuxian` 并进 `snowSuppressedHere`；两处地图/Boss 定位照 `snowLandSuppressedByDesertMesa` 先例各加一条（§2.4 / Task 4） |
| 4 | `xiuxianSuppressedLandmarks` 没有廉价距离门（烧 layout 性能） | 照 `burning-arena.js:440-456` 加 `MAX_REACH` 门 + Task 4 实测 per-region 增量（§2.4） |
| 提醒 | `EXACT_BUDGET=16` 最坏 86ms/seed（单次 5.4ms） | 实测贴进 §2.3；实际因 `blockersAt` 先过滤远小于此 |

## 1. 上游实测（全部数字为实测）

### 1.1 容器与内容

| 项 | 值 |
|---|---|
| 容器 | `195×160×193`（W×H×L），Sponge Schematic v3，DataVersion 3465（MC 1.20.2），`Blocks.Data` 6,021,645 字节 = varint 调色板索引流，解码 6,021,600 = 195×160×193 ✓ |
| palette | 132 项（含 `air`）；y≥2 去属性后 **74 种方块名** |
| 非空气格（y≥2） | **1,326,425 格** / 30,040 列（y=0 另 37,635 格：195×193 全实心模板地台 + y=1 草/土/石） |
| y≥2 bbox | x∈[1,183]（183 格）、z∈[1,187]（187 格）、y∈[2,154]（**153 层**） |
| 建筑本体（非天然岩体） | ~7 万格（`deepslate_tiles`/`polished_andesite`/`stone_bricks`/`spruce_planks`/`white_concrete`/`polished_blackstone`/`deepslate_bricks`/slab/stairs/wall/fence/pane/lantern/chain…） |
| 天然岩体（底座山体） | `stone` 72.9 万 / `andesite` 36.4 万 / `tuff` 14.8 万 / `mossy_cobblestone` 6,431 / `moss_block` 3,353 / `grass_block` 2,863 / `clay` 133 |

**1:1 = 不裁切、不降采样、不换比例**：y≥2 的 153 层、183×187 占地**含整座山体全量引入**（只取建筑本体会丢失「山庄坐落在山上」的立体形态；用户「换到更北的沙漠」也印证要整块地块）。y=0~1 的水平模板地台不引入（同宫殿 `MIN_SOURCE_Y=2` 口径）。

### 1.2 源方块状态分布（决定新方块与 meta 映射）

- **台阶**：`stone_brick_stairs` 954（全 `half=bottom` + `shape=straight`，n838/s39/w39/e38）；`deepslate_tile_stairs` 264（east/west 各 132）；`polished_blackstone_stairs` 131（**top 123 + bottom 8**）；`dark_oak_stairs` 56；`spruce_stairs` 31。**全部 `shape=straight`**（无转角）。
- **半砖**：`deepslate_brick_slab` 2,244（bottom 1,565 / **top 679**）；`deepslate_tile_slab` 1,369（全 bottom）；`spruce_slab` 14（**全 top**）。
- **墙**：`stone_brick_wall` 740、`deepslate_brick_wall` 202、`deepslate_tile_wall` 73 —— **全部四向 none（孤柱）**。
- **栅栏**：`dark_oak_fence` 498（12 种掩码）；**玻璃板** `light_gray_stained_glass_pane` 494（14 种）；**铁栏杆** 113（6 种）。
- **原木/柱**：`spruce_log` 241（y110/x83/z48）、`oak_log` 22、`stripped_dark_oak_log` 112（z92/x20）、`spruce_wood` 44 —— **记忆校准**：原木三向 axis 靠 faces-data 贴图，非几何旋转 ⇒ 全部 `box` + `orientationModes:0`。
- **门**：`dark_oak_door` 40（lower/upper 各 20，south 36 / north 4）→ 单方块整门（同宫殿）。
- **灯笼** 244（立地 198 / 挂顶 46）；**锁链** 142（x 114 / z 28）；**床** `light_gray_bed`/`gray_bed` 各 12；**地毯** `gray_carpet` 107 / `light_gray_carpet` 36；**水** 91；**竹子** 96；`water_cauldron` 4；`potted_fern` 2。
- 单格装饰：`bookshelf` 128、`barrel` 18、`target` 8、`decorated_pot` 8、`smoker` 4、`brewing_stand` 4、`lectern` 3、`chest` 3、`cartography_table` 1、`end_rod` 2、`lily_pad` 5、`fern` 28、`azalea` 24、`flowering_azalea` 4、`oxeye_daisy` 16、`blue_orchid` 12、`azure_bluet` 12。

### 1.3 硬约束

1. **世界高度不够**：模型本体高 153 层 ⇒ 顶层 `floorY+152`；自然地表最高 ≈9、`floorY=10` ⇒ 顶层 **162** > 当前 `WORLD_MAX_Y=96`。**必须抬到 192**（§3.4）。
2. **占地 183×187**：全沙漠窗在 14 seed 里都能找到，但多数不在最南带 ⇒ 需逐带顺延（最远 z≈−5500）。
3. **21 类避让 + 压制**（§2.4）。

## 2. 方案对比（已选定）

### 2.1 方块策略（选定方案 C = 方案 2 口径，同宫殿）

| 方案 | 代价 | 结论 |
|---|---|---|
| A：74 个源方块全新增 | ~74 新 id + ~60 贴图 + atlas/icons 全重排 | 过重（19 个本仓已有可复用） |
| B：全映射到既有（0 新方块） | 丢掉深板岩/黑石/云杉/玻璃/灯笼等山庄主体材质 | 违背 1:1 |
| **C：新增 ~40 个 + 复用 19 + 映射 10** | 40 个末尾追加、~35 张新贴图、atlas/icons 重烘 | **选定** |

### 2.2 方块清单（全部实测；新增一律末尾追加）

**已有可复用（19，审核已逐一核对存在）**：`stone`、`stone_bricks`、`smooth_stone`、`white_concrete`、`cobblestone`、`chiseled_stone_bricks`、`smooth_quartz`、`chiseled_quartz_block`、`lantern`、`chain`、`bookshelf`、`dark_oak_door`、`iron_bars`、`chest`、`end_rod`、`oxeye_daisy`、`azure_bluet`、`clay`、`flower_pot`。

**映射到既有（10）**：`dark_oak_planks`→`dark_planks`、`spruce_planks`→`native_planks_spruce`、`spruce_log`→`native_log_spruce`、`spruce_leaves`→`native_leaves_spruce_warm`、`oak_leaves`→`leaves`、`oak_log`→`native_log_spruce`、`grass_block`→`grass`、`lily_pad`→`lilypad`、`quartz_block`→`block_of_quartz`、`light_gray_bed`/`gray_bed`→既有 `bed_head`/`bed_tail`（本仓床有已登记的渲染缺陷，源里仅 12 格共 24 格次，接受既有观感，不新增床）。

**新增 ~40（几何名以 `src/mesh/mesher.js` 的 `TEMPLATES` 为准，审核已纠正）**：
- `box`（~24）：`andesite`、`tuff`、`polished_andesite`、`deepslate_tiles`、`polished_blackstone`、`moss_block`、`deepslate_bricks`、`chiseled_polished_blackstone`、`chiseled_deepslate`、`light_blue_stained_glass`、`gray_stained_glass`、`white_stained_glass`、`stripped_dark_oak_log`、`spruce_wood`、`mossy_cobblestone`、`barrel`、`smoker`(orient 4)、`brewing_stand`、`lectern`(orient 4)、`cartography_table`、`target`、`decorated_pot`、`water_cauldron`、`potted_fern`（`potted` 几何 + 双 tile 机制）。
- `flower`（4）：`fern`、`azalea`、`flowering_azalea`、`blue_orchid`。
- `vertical_pillar`（1）：`bamboo`。
- `lilypad`（复用既有几何）：`lily_pad` 映射已有 `lilypad`，不新增。
- `pane`（1）：`light_gray_stained_glass_pane`（复用 `CONN_QUADS.pane`）。
- `cobblestone_step` / `cobblestone_step_updown`（**几何名不是 `step`**）：`deepslate_tile_step` + `_updown`、`polished_blackstone_step` + `_updown`、`dark_oak_step` + `_updown`（`stone_brick_step`/`spruce_step` 已存在，复用）。
- `half_block` / `half_block_updown`（**几何名不是 `slab`**）：`deepslate_brick_slab` + `_updown`、`deepslate_tile_slab`、`spruce_slab_updown`（源 `spruce_slab` 14 格**全是 top** ⇒ 只需 `_updown`，不需要 bottom 版）。
- `carpet`：`gray_carpet`、`light_gray_carpet`。
- `wall`：`deepslate_brick_wall`、`deepslate_tile_wall`（mask 恒 0 孤柱）。

**零新几何**：所需的 `carpet` / `trapdoor` / `lantern` / `chain` / `potted` / `pane` / `wall` / `fence` / `bars` / `half_block(_updown)` / `cobblestone_step(_updown)` / `flower_pot` / `flower` / `lilypad` / `vertical_pillar` 本仓全部已有。

**贴图 ~35 张**：从 `~/jaylli/mc/minecraft-assets-1/data/1.21.1/blocks/` 逐字节入库。来源目录**没有同名 PNG** 的 19 项按基底材质映射（先例：`smooth_quartz_step`→`quartz_block_bottom`、`cobblestone_step`→`Cobblestone`）：台阶/半砖/墙用其基材贴图；`gray_carpet`/`light_gray_carpet` 用 `gray_wool`/`light_gray_wool`；`spruce_wood` 用 `spruce_log`；`water_cauldron` 用 `cauldron_side`；`decorated_pot` 用 `flower_pot` 类；`potted_fern` 用 `fern`+`flower_pot`。之后 `npm run atlas` + `npm run icons`。

### 2.3 选址算法（逐带顺延；**S=4 积分图扫窗**）

**为什么不能用 8 格粗筛找窗**（自查新发现）：183×187 的窗要 23×24 个粗筛格**全为沙漠**，而 8 格网格的对齐让窗口只能落在采样点上 —— 实测 14 seed 仅 **4/14** 有解。改为**S=4 积分图全量枚举**（`O(nx·nz)` 一次前缀和 + O(1) 查每窗）后 **14/14**。

**算法**（照 `palace.js` 骨架，但窗扫描换 S=4 积分图）：
1. 粗筛（`COARSE_STEP=8`）网格 → 4-邻连通分量 → 斑块（≥`MIN_PATCH_CELLS=100`）→ 按 z 区间重叠合并「沙漠带」→ 带按最南缘降序。
2. **逐带顺延**（带 0 = 最靠 City / 恶地所在带）：带内用 **S=4 积分图**枚举全部 183×187 全沙漠窗（`ceil(183/4)=46 × ceil(187/4)=47` 格块），按 `(wz 降序, |wx-cityCx| 升序, wx 升序)` 排序。
3. 对每个窗：`blockersAt`（§2.4 唯一结构 14 类 + 地形整形类）→ 通过则 `exactFootprint`（逐格 DESERT + 干燥 + `maxH`）→ 取 span 最小者，`span ≤ FLAT_TARGET=10` 即停。
4. **`FLAT_TARGET=10` 实测退化为「首个合法候选胜」**（合法窗 span 恒 10，因为 `DESERT_FACTOR=0.5` 把沙漠压平）—— 计划按「首个合法候选胜」写，不做无意义的 span 排序优化。
5. **`EXACT_BUDGET = 16`**：单次 `exactFootprint` 34,221 格 × 3 噪声函数；实测 window 合法率高（每 seed 5~20 次精检即命中），16 足够且把最坏成本压住。
6. **常量**：`XIUXIAN_MAX_GAP = 5600`、`XIUXIAN_SEARCH_HALF_X = 2400`（**不是 palace 的 2400/900** —— 2400 够不到 z≈−5100）。实测 14 seed 耗时 **0.46~4.6s**（seed 2026 最坏 4.6s、12345 2.8s、其余 <2.2s）**必须预热**（layout 入口，同 `palaceAnchor`/`ecAnchor` 手法）。
7. **floorY** = `maxH + 1`（= 10）；`topY = floorY + 152` = **162**。
8. **14/14 有解**（见下表）。

| seed | band | wx | wz | span |
|---|---|---|---|---|
| 12345 | 0 | −614 | −2607 | 10 |
| 1 | 0 | 2306 | −2201 | 10 |
| 31337 | 0 | 2386 | −2121 | 10 |
| 6409090 | 0 | 809 | −554 | 10 |
| 5 | 0 | 1046 | −3461 | 10 |
| 88888 | 0 | −1759 | −3123 | 10 |
| 123 | 0 | −958 | −1695 | 10 |
| 99999 | 0 | −932 | −410 | 10 |
| 2026 | 0 | 1538 | −4854 | 10 |
| 777 | 0 | −1612 | −2349 | 10 |
| 42 | 0 | 1637 | −4755 | 10 |
| 31415 | 0 | −834 | −1571 | 10 |
| 271828 | 0 | −1858 | −709 | 10 |
| 161803 | 0 | 1354 | −639 | 10 |

> ⚠️ 上表为**压制循环地标**（§2.4）口径下的实测（`/tmp/verify-xiuxian3.mjs`，S=4 积分图 + 14 类唯一结构避让）。若坚持「循环地标也避让」，实测是 12/14（6409090 / 42 无解）⇒ **必须压制**，同 `burning-arena.js` 的裁定（「避让版要 2000ms 且部分 seed 无解；压制版 100ms 且 8/8 有解」）。

### 2.4 避让 vs 压制（照 burningArena 先例）

**避让（唯一结构，AABB/圆，14 类）**：City（净距 > 32 严格）、树篱迷宫、恶地高山（`MESA_REACH` 圆）、宫殿、末地城、浅水高台、围场（arena）、大竞技场、废弃堡垒、丛林要塞、妖巢、神秘祭坛、高台地带（tarn）、山地飞地（enclave）。

**压制（循环内容，零内容损失，照 `burningArenaSuppressedLandmarks` 同构）**：区域金字塔（`LANDMARK_CLEARANCE.pyramid`）、冰封山、雪原、平地、海岛、巨型金字塔、空岛（`filterSkyIslandsForXiuxian`）、撒布（`inXiuxianFootprint` 逐格剔除）、巨树/杜鹃（`inXiuxianVegZone`）。

**为什么压制而不是避让**：① 实测避让时 14 seed 只有 12/14 有解（6409090 / 42 被区域金字塔/冰封山挡死）；② 循环内容压制一次零内容损失（再走远还会出现）—— 这是 `tarn-zone` / `burning-arena` / `ruined-citadel` 的既有裁定；③ **消掉循环 import**：`xiuxian.js` 不再需要 `computeGiantPyramidAnchor`，不必改 `giant-pyramid.js` / `landmark-circles.js`（计划 v1 那条会造成 `xiuxian → giant-pyramid → landmark-circles → xiuxian` 环）。

**压制接线**：`structure-layout.js` 里照 `baSuppress` 同一写法：
`const xiSuppress = xiuxianAll ? xiuxianSuppressedLandmarks(xiuxianAll, regionX, regionZ, seed) : null;`
并入 `suppressPyramid` / `suppressFrozenMountain` / `suppressPlainLand` / `suppressIsland` / `suppressGiantPyramid` 的**并集**（与 ba/rc/jf 三家写在一起），`skyIslands` 走 `filterSkyIslandsForXiuxian` 逐岛剔除（山庄顶 162 > 空岛底 40 ⇒ 必然相撞）。

**审核 v2 追加（必改）**：
- **`snowLand` 是第六条独立路径，不在上面五个并集里**（`structure-layout.js:277-284` 的 `snowSuppressedHere` 是 4 个 `snowLandSuppressedByXxx` 或运算；ba/rc/jf 都自写函数、不走 `SuppressedLandmarks.snowLand` 字段）。山庄要压雪原必须新增 **`snowLandSuppressedByXiuxian(regionX, regionZ, seed)`** 并或进 `snowSuppressedHere`。
- **`minimap-regions.js` / `boss-map.js` 不读 layout**（各自调 `snowLandSuppressedByXxx` 过滤）⇒ 照 `snowLandSuppressedByDesertMesa` 先例各加一条。实测证据：`src/ui/minimap-regions.js:216-217` 直接 `if (snowLandSuppressedByTarn(...)) continue; if (snowLandSuppressedByDesertMesa(...)) continue;`；`src/entities/bosses/boss-map.js` 同样 import `snowLandSuppressedByTarn`。
- **`xiuxianSuppressedLandmarks` 必须带廉价距离门**（照 `burning-arena.js:440-456` 的 `MAX_REACH = Math.max(...Object.values(LANDMARK_CLEARANCE)) + PYRAMID_HALF`；距离门不写会让 `computeRegionLayout` 从 7.81→8.57ms/region、layout 被 9 邻域各调一次）；`MAX_REACH` 对山庄用 `HALF_X=91/HALF_Z=93` 的占地，`computeRegionLayout` 的 per-region 增量实测进 Task 4 出口判据。

## 3. 落点 / 层序 / 接线

### 3.1 文件与职责

- `src/gen/structures/desert-bands.js`（**新公共纯函数**）：`scanDesertBands(seed, opts)` —— 参数 `{halfZ, maxGap, searchHalfX, minPatchCells, coarseStep}`；7 行常量内联，**复用 `palace.js` 的算法逐行**但参数化。`palace.js` / `end-city.js` 改为调用它（传自己的常量），落点必须逐位不变（Task 4 断言 `test-palace-gen` / `test-end-city-gen` 全绿）。
- `src/gen/structures/xiuxian-data.js`：`XIUXIAN_VARIANTS=['xiuxian']`、`LOCAL_MIN_X=-91`、`LOCAL_MAX_X=91`、`LOCAL_MIN_Z=-93`、`LOCAL_MAX_Z=93`、`HALF_X=91`、`HALF_Z=93`、`FLOOR_ROW=1`、`HEIGHT=153`、`TOP_DY=152`、`VEG_BAND=8`、`MAX_GAP=5600`、`SEARCH_HALF_X=2400`、`EXACT_BUDGET=16`、`FLAT_TARGET=10`、`MIN_PATCH_CELLS=100`。
- `src/gen/structures/xiuxian.js`：`computeXiuxianAnchor(seed)`、`xiuxianOverlapsRegion`、`xiuxianTeleportPoint(seed)`、`xiuxianSuppressedLandmarks(anchor, rx, rz, seed)`、`filterSkyIslandsForXiuxian(islands, anchor)`、`clearXiuxianCache`。
- `src/gen/structures/xiuxian-terrain.js`：`xiuxianGeometry`、`noteXiuxianData`、`fillXiuxianPiers`、`inXiuxianFootprint`、`inXiuxianVegZone`、`xiuxianSurfaceYAt`。
- `apply.js` 阶段 **2.992**（宫殿 2.991 之后、2.5 之前）；`pointContext` 加 `inXiuxianFootprint → kind:'none'`；阶段 2.7 撒布剔除加 `inXiuxianFootprint` **+ `fp.real` 足迹探入**（同 hedgeMaze/endCity 写法）；阶段 3 植被加 `inXiuxianVegZone`；**`giantAllowedAtFor`（apply.js:651）单独加一条 `inXiuxianVegZone`**（巨树在阶段 2.8 自己写方块，阶段 3 守不住）；阶段 2.5 云 `skipAt` 的**启用条件**（`|| xiAnchors.some(Boolean)`）与**函数体**（`|| inXiuxianFootprint(wx, wz, xiAnchors)`）都改（实心山体 1440 个 section 按矩形剔可接受，不用逐格 `blocksAt`）。
- `structure-layout.js`：`computeXiuxianAnchor(seed)` 无条件调用；`xiuxianOverlapsRegion` 裁剪携带；`xiSuppress` 并入五个 `suppress*` 并集 + `filterSkyIslandsForXiuxian`。
- `structure-json.js`：`XIUXIAN_VARIANTS` 派生 `STRUCTURE_FILES.xiuxian='xiuxian.json'`；**column 分桶缓存**（§3.2）。
- `world-worker.js`：layout 入口 `computeXiuxianAnchor(p.seed)` 预热（同 `palaceAnchor`/`ecAnchor`）；**module 级 `xiuxianPreloadPromise = loadStructure('xiuxian')`（不 await，layout handler await 同一个）**，照 `scatterPreloadPromise` 手法。
- `src/ui/settings-panel.js`：`TELEPORT_XIUXIAN_LABEL='山庄'`，`_rowTeleport2()` 末尾「宫殿」之后加 `btn-teleport-xiuxian`。
- `src/core/game.js`：`teleportToXiuxian()`（同 `teleportToPalace`）。

### 3.2 产物与装载（**分桶是阻断级**；审核 v2 四条之一）

实测（Node 忠实复刻）：`JSON.parse` 19.3MB stride-5 **27ms**；展开 133 万个对象 **60ms**；驻留 **187MB/worker**；`rasterizeStructure` 对单个相交 column 全量遍历 **3.4ms**（169 列 = 0.57s，genP95 直接撞 10ms 门）。**审核 v2 新测**：`fillPalacePiers` 式的 `colMinNy` 遍历是 **4.68ms/列**（山庄 34,221 列，比未分桶的 rasterizeStructure 还贵）≈ 比 `rasterizeStructure` 未分桶更严重；`noteXiuxianData` 建 `colMinNy` 全量遍历 **85ms**（在 GEN 路径内）。

**必须做（不是可选优化）**：
1. `loadStructure` 在展开后**按 column 分桶**：`colBuckets: Map<"cx,cz", Int32Array(4·n)>`（存 `lx, y, lz, packed(typeId+meta)`）⇒ `rasterizeStructure` 只遍历 `colBuckets.get("cx,cz")`（本列 ~7,850 格）⇒ **单 column ≈ 0.02ms**。
   - **保留 `groundSupport` 分支的全量路径不动**（16 个 `GROUND_SUPPORT_TYPES` 撒布结构依赖；山庄传 `false` 不走）。
2. **`xiuxianGeometry` 的 `colMinNy` 也按 column 分桶**：`Map<"cx,cz", Map<"lx,lz", minNy>>`；`fillXiuxianPiers` 只取本列那 ~256 条 ⇒ 4.68ms → 0.02ms。`noteXiuxianData` 不再全量遍历 133 万格建 Map —— **唯一可行做法**：从分桶派生 lazy 视图（审核 v3 实测：产物只在 GEN Worker 里 `loadStructure`，layout RPC 拿不到 data，所以「layout 预热」不可行 —— palace 的 `notePalaceData` 正是因此在 `apply.js:1687` 的 GEN 路径内调）。
3. **删除 RLE 备选**（审核实测：RLE 只降 fetch/parse，187MB 驻留与 2.24 亿次遍历都发生在展开之后，一行不省）。
4. 187MB/worker × 11 worker ≈ 2GB（module 级 `cache` 永不淘汰）⇒ 靠 `if (layouts.some(l => l.xiuxian)) needTypes.add('xiuxian')` 的惰性预载把山庄产物限制在「山庄相交 region 的 worker」。

### 3.3 落位与地形（照宫殿）

- `floorY = maxH + 1`；`fillXiuxianPiers`（逐列从最低产物实心 −1 向下写 **`sand`** 到自然地表，逐格守 `blocks[idx]===0`，**必须先光栅化**）；不补 `groundSupport`（第 9 参 false）。
- 占地跨 region ⇒ `xiuxianOverlapsRegion`； `structure-layout` 按 region 携带（**扫占地触及的全部 region**，同 `palace`/`endCity`）。
- 植被管理区 `VEG_BAND=8`；cloud `skipAt`；空岛 `filterSkyIslandsForXiuxian`。

### 3.4 世界高度（必改，**统一为 192**）

`WORLD_MAX_Y = 192`（`WORLD_MIN_Y=-32` 不动）⇒ `WORLD_HEIGHT=224`、`SECTIONS_PER_COLUMN=14`、`BLOCKS_PER_COLUMN=57344`。
**内存重算（4B/格：Uint16 blocks + Uint8 meta + Uint8 light）**：单列 32768×4 = **131KB** → 57344×4 = **229KB**；vd=8 的 289 列 = **66MB**（原 38MB）。

**必须改 / 必须核的清单**：
- `src/voxel/constants.js`：`WORLD_MAX_Y=192`（其余派生自动跟随）。
- `src/voxel/world-data.js:111`：`sy < 7` → `sy < SECTIONS_PER_COLUMN - 1`（`src/` 下唯一写死 7 的地方，审核已 grep 确认）。
- `src/gen/structures/end-city.js:90`：**冻结 `END_CITY_MAX_FLOOR_Y = 18` 为独立常量**（否则 96→192 让它从 18 变 114，12 seed 落点全漂、旧存档位置漂移）；注释写明派生自哪里。
- **`WORLD_MAX_Y` 的其他消费方（审核清单，Task 1 逐个实测）**：
  - 4 处 `for (y = targetY+1; y < WORLD_MAX_Y; y++)` 清空循环（`desert-mesa.js:970` / `tarn-terrain.js:705` / `shallow-water-terrain.js:337` / `enclave-terrain.js:212`）：迭代次数 ×2.9 ⇒ **genP95 路径上的成本，不是「无副作用」**，必须用 `structure-gen` fixture 实测。
  - GEN 回包 transfer（`world-worker.js`）：每列 65+33+33KB → 114+57+57KB，**+75%**。
  - `computeSkylightColumn` / `computeBlocklightRegion` / `_enqueueLightIfOverhang` / `scanNonEmptySections`：按 `blocks.length` 扫，**+75%**。
  - `findSpawnY`（`terrain.js:114`）从 `WORLD_MAX_Y-1` 向下扫：**必须在 spawn 列 `[spawnX, spawnZ]` 实测返回 y**（若 y=35/55 有云/空岛，出生点会跳上云）。
  - `playground-config.js:29` `maxSearchY: WORLD_MAX_Y`：创造台搜索上界翻倍，行为变了（核 `playground-service.js:106/243`）。
  - `firework-system.js:216` `Math.min(targetY, WORLD_MAX_Y-1)`：烟花可爆到 191；`firework-state.js:60` 注释过期。
  - `physics.resolveStuck(maxRaise = WORLD_HEIGHT)`：最坏 224 次（原 128），注释「≈0.1ms」过期。
  - 测试字面量 `y < 96`：`test-desert-mesa.js:722/895/952`、`test-end-city-gen.js:383`、`test-burning-arena-gen.js:649`、`test-azalea-trees-gen.js:261`、`test-azalea-trees.js:162`。
- **硬编码测试清单（审核补全）**：
  - `src/tests/test-chunk-column.js:21`：`sectionOf(WORLD_MAX_Y-1)` 改 `SECTIONS_PER_COLUMN-1`。
  - `src/tests/test-nonempty-sections.js`：**7 处** `new Uint16Array(32768)` → `BLOCKS_PER_COLUMN`（`sy*4096` 是 `BLOCKS_PER_SECTION`，不变）。
  - `src/tests/test-light-writeback.js`：3 处 `32768`。
  - `src/tests/test-scheduler-dispatch.js:43/44/59`：**漏掉的**（`new Uint8Array(8)`、`for (sy=0; sy<8)`、`scanOf` 的 8）→ `SECTIONS_PER_COLUMN`。
  - `src/tests/test-worker-gen.html:32/35/36/147`：**4 处** `32768` + `length === 8` + 注释 `[65536,32768,32768,8]`。
  - `tests/light-mesh-sync.spec.mjs:57/69`：**漏掉的**（`for (sy=0; sy<8; sy++)`）。
- **存档兼容**：`edits[].index = lx + lz*16 + (y-MIN_Y)*256` 只依赖 MIN_Y ⇒ 旧档逐位兼容；`progress-codec.decodeProgress` 的 y 校验走 `WORLD_MAX_Y` 派生 ⇒ 自动跟随。`meta.blockFp` 走 `fingerprintOfPrefix(count)` ⇒ 末尾追加不影响旧档（同 v3.82 口径）。

### 3.5 容量（审核新增）

`render-world.js:132` 的 `maxInstances` 乘 1.75 只是 BatchedMesh 实例槽位（不占顶点内存）；**`CAPACITY`（`render-world.js:51-54`）是固定常量**，不随 `SECTIONS_PER_COLUMN` 变。山庄是 1.33M 格实心岩体 ⇒ 1440 个 section 的外表面会产大量面。**Task 8 必须 bench 实测山庄落位后三通道 `unusedVertexCount`**：撞预算会走三级兜底（`unusedVertexCount` → `optimize()` → `setGeometrySize()`），计划 v1 完全没提这条路径。

## 4. 实施任务

> 提交必须等用户明确指令（AGENTS.md Git 红线）⇒ 每个 Task 的「Commit」步一律写成「**停下报告，等提交指令**」。

### Task 1：世界高度 + 硬编码收口（阻断级）

**Files:** `src/voxel/constants.js`、`src/voxel/world-data.js:111`、`src/gen/structures/end-city.js:90`、`src/tests/test-chunk-column.js`、`test-nonempty-sections.js`、`test-light-writeback.js`、`test-scheduler-dispatch.js`、`test-worker-gen.html`、`tests/light-mesh-sync.spec.mjs`、`test-desert-mesa.js`、`test-end-city-gen.js`、`test-burning-arena-gen.js`、`test-azalea-trees*.js`。
- **出口判据**：① `test-end-city-gen` 12 seed 落点逐位不变；② `structure-gen` fixture 实测 genP95 仍 < 10ms（4 处清空循环 + light/scan/transfer 的 +75%）；③ `findSpawnY` 在 spawn 列实测返回 y；④ `test-chunk-column` / `test-lighting` / `test-nonempty-sections` / `test-scheduler-dispatch` 全绿。
- `END_CITY_MAX_FLOOR_Y=18` 独立常量 + 注释。

### Task 2：方块声明（~40）+ 贴图 / atlas / icons

**Files:** `src/voxel/blocks-data.js`（末尾追加）、`faces-data.js`、`wet-material-data.js`、`assets/textures/*.png`、`atlas.{png,json}`、`icons{,-atlas}.png`/`icons.json`、`src/tests/test-xiuxian-blocks.js`、`src/tests/index.html`、`tools/test-tiers.mjs`。
- 顺序按 §2.2；`fingerprintOfPrefix(302)` 必须不变。
- 冻结断言同步（审核核对过数字）：`test-inventory.js` 302→342、`test-orientation.js` 302→342 + enabled/disabled 计数、`test-stone-bricks.js` 342、`test-bush-grass.js` 342、`test-wet-surface.js`、`test-inventory-ui.js`（浏览器档）。
- ☠️ `check:data` 是关系型断言抓不到总数（v3.82 实测 198→205 后 `npm run check` 仍 exit 0、`test:unit` 5 例红）⇒ 必须逐条改。

### Task 3：烘焙脚本 + 指纹 + 产物

**Files:** `assets/xiuxian/src/xiuxian.schem`（入库原件）+ `README.md`、`tools/bake-xiuxian.mjs`、`tools/xiuxian-fingerprint.mjs`、`package.json`（**补**：`"xiuxian": "node tools/bake-xiuxian.mjs"`）、`assets/structures/xiuxian.json` + `.meta.json`、`src/tests/test-xiuxian-contract.js`。
- 解码复用 `bake-palace.mjs` 的 `decodeVarints`；只取 y≥2；`--census` 对照冻结指标。
- 状态→meta：台阶 `half=top` → `_updown` + `(orient+2)%4`；半砖 top → `_updown`；墙/栅栏/玻璃板/铁栏杆逐格掩码；门 facing→orient（`doorMetaOf`，同角楼）；灯笼 hanging→meta1；链 axis→meta0/1；原木 axis→0（box）。
- 产出为 stride-5（15.7MB 级）—— 分桶在 `loadStructure` 侧做（§3.2）。

### Task 4：`desert-bands.js` 抽取 + 锚点 + 瞬移 + 预热

**Files:** `src/gen/structures/desert-bands.js`、`xiuxian.js`、`xiuxian-data.js`、`palace.js`（委托）、`end-city.js`（委托）、`world-worker.js`（预热 + `xiuxianPreloadPromise`）、`src/ui/minimap-regions.js` + `src/entities/bosses/boss-map.js`（`snowLandSuppressedByXiuxian` 过滤，见 §2.4）、`src/tests/test-xiuxian-gen.js`。
- 14 seed 断言（§2.3 表）；`blockersAt` 14 类逐类断言；`xiuxianSuppressedLandmarks`（**含廉价距离门**）/ `snowLandSuppressedByXiuxian` / `filterSkyIslandsForXiuxian`；`xiuxianOverlapsRegion`；`xiuxianTeleportPoint`（南缘外 6 格、`y = nativeHeightOf + 1`）。
- **`test-palace-gen` / `test-end-city-gen` 落点逐位不变**（证实 `desert-bands.js` 抽取无回归）。
- 性能：14 seed 最坏 4.6s 一次性 ⇒ layout 入口预热；**`computeRegionLayout` 的 per-region 增量实测**（廉价门是否生效）；`EXACT_BUDGET=16` 实测最坏 86ms/seed（单次 5.4ms × 16）—— 把实测贴进 §2.3；实际因 `blockersAt` 在 `exactFootprint` 前先过滤，远小于此。

### Task 5：apply 接线

**Files:** `apply.js`、`structure-layout.js`、`structure-json.js`（**column 分桶** + `STRUCTURE_FILES.xiuxian`）、`xiuxian-terrain.js`（**`colMinNy` 也分桶**）、`src/tests/test-xiuxian-terrain.js`。
- 阶段 2.992 光栅化 + `fillXiuxianPiers`（**分桶只取本列**）；`pointContext`；撒布 `inXiuxianFootprint` + `fp.real`；`giantAllowedAtFor`；阶段 3 植被；云 `skipAt` 条件+函数；`structure-layout` 五个 `suppress*` 并集 + `snowLandSuppressedByXiuxian` + 空岛逐岛剔除。
- **负向验证**（`cp` 副本还原，禁 `git checkout`）：去掉撒布 `fp.real` 剔除 ⇒ 撒布探进山庄（真红）；去掉 `giantAllowedAtFor` ⇒ 榕树打穿（真红）。

### Task 6：瞬移按钮 + Game + E2E

**Files:** `src/ui/settings-panel.js`、`src/core/game.js`、`tests/xiuxian.spec.mjs`、`tests/{end-city,hedge-maze,mystical-site,wilden-den,palace}.spec.mjs`（`secondRowCount` 7→8 **且改断言消息文本**）。
- `TELEPORT_XIUXIAN_LABEL='山庄'`；`_rowTeleport2` 末尾紧跟「宫殿」；`Game.teleportToXiuxian()`。

### Task 7：文档 / 门禁

**Files:** `docs/superpowers/specs/2026-12-21-xiuxian-villa-port-design.md`、`docs/roadmap.md`（v3.102）、`tools/check-data.mjs`（`[修仙山庄]`）、`tools/test-tiers.mjs`、`src/tests/index.html`。
- 任务检查 `check:arch` 的 `FORBIDDEN_NAMES`（新文件不得用 mc-lite 补丁类名）。
- `MAX_BLOCKS = 512`，302→342 安全 ✓。

### Task 8：bench / 容量

- `npm run bench -- --check`（改 `constants.js`/`world-data.js`/`render-world` 容量 ⇒ 必跑）；**不得提交 `docs/m3-baseline.*`**。
- 山庄落位后实测三通道 `unusedVertexCount` 与 `genP95`（见 §3.5）。

## 5. Review Focus（最可能咬人的五类）

1. **抬世界高度把末地城落点冲了**：`END_CITY_MAX_FLOOR_Y` 必须冻结成独立常量 18（Task 1）。
2. **`world-data.js:111` 的 `sy < 7`**：不改 ⇒ 顶层 section 脏标记漏（画面不报错、边缘不更新）。
3. **`rasterizeStructure` 逐列全量遍历**：不分桶 ⇒ 单列 3.4ms、genP95 撞 10ms 门（Task 5）。
4. **14 seed 有解性依赖「压制循环地标」**：若改回避让 ⇒ 12/14（6409090 / 42 无解）。改回时必须同步重标 seed 表。
5. **旧存档 / `findSpawnY`**：`edits[].index` 只依赖 MIN_Y ⇒ 兼容；但 spawn 列若 y=35/55 有云/空岛，`findSpawnY` 会把出生点跳上云（Task 1 实测）。

## 6. 验证清单（最小充分集；不跑 `npm test` 全套，除非经用户确认）

- `npm run check`（每次）。
- `node tools/run-unit-node.mjs --only=test-xiuxian-blocks.js,test-xiuxian-contract.js,test-xiuxian-gen.js,test-xiuxian-terrain.js,test-chunk-column.js,test-nonempty-sections.js,test-scheduler-dispatch.js,test-light-writeback.js,test-end-city-gen.js,test-palace-gen.js,test-inventory.js,test-orientation.js,test-stone-bricks.js,test-bush-grass.js,test-wet-surface.js`
- `npx playwright test tests/xiuxian.spec.mjs tests/palace.spec.mjs tests/end-city.spec.mjs tests/hedge-maze.spec.mjs`（第二行计数 + 瞬移落点）。
- `npm run bench -- --check`（Task 8）。
- 改 `constants.js` 属全局基础设施 ⇒ 允许跑 `npm test` 全套（AGENTS.md 三种允许情形之一，报告写明理由）。
