# 修仙山庄（Villa）移植设计

> **日期**：2026-12-21
> **上游**：用户提供 `/Users/bachi/Downloads/修仙山庄.schem`（Sponge Schematic v3，MC 1.20.2 DataVersion 3465，`青岫玄门 · 太极凌霄`）
> **贴图来源**：`~/jaylli/mc/minecraft-assets-1/data/1.21.1/blocks/`（PrismarineJS/minecraft-assets，用户指定）
> **性质**：实施后的设计记录；全部数字为实测
> **方案**：用户 2026-12-21 裁定 **1:1 原尺寸复刻**（追加「我要求一比一复刻」）

## 0. 一句话结论

**城北「恶地所在的沙漠带」→ 逐带向北顺延，生成一座 183×187 占地 / 153 层的修仙山庄（1,326,425 格全量，
含整座山体；新增 44 个方块；0 新几何；45 张原版贴图入库）；与恶地/迷宫/宫殿/末地城等 14 类唯一结构零重叠；
循环地标（区域金字塔/冰封山/雪原/平地/海岛/巨型金字塔/空岛）按 burning-arena 先例压制；撒布结构避让（含 fp.real 足迹）；
世界高度 WORLD_MAX_Y 96 → 192（14 sections）；面板第二行第 8 个「山庄」按钮。**

## 1. 用户裁定（2026-12-21）

1. 引入 `/Users/bachi/Downloads/修仙山庄.schem`，**1:1 原尺寸复刻，不降采样**。
2. 放在**恶地所在的沙漠地界**（City 北方第一沙漠带，迷宫/恶地/宫殿同带），**不要和恶地、迷宫、宫殿重叠**。
3. 沙漠里的一些常规性建筑要**避让**山庄（金字塔、沙漠神殿、沙漠村庄等）。
4. 面积不够就**换一块沙漠** ——「换到迷宫所在的沙漠更靠北的一块沙漠」（沿北向沙漠带逐带顺延）。

## 2. 上游实测

- 容器 **195×160×193**（W×H×L），Data 长度 6,021,645 = varint 调色板索引流（解码 6,021,600 = 195×160×193）。
- palette 132 项，去属性后 **74 种源方块名**（y≥2）。
- **只取 y≥2**：y=0~1 是 195×193 矩形模板地台 + 草/土（不是建筑本体，同宫殿口径）。
- y≥2 保留 **1,326,425 格** / 30,040 列 / bbox **183×153×187**（x∈[1,183] z∈[1,187] y∈[2,154]）。
- 75 种目标方块（2 种床各映 bed_head+bed_tail）；**0 丢弃**；用户修门叠加层（2026-12-21）新增 `spruce_door` → **76 种**。
- 天然岩体占大头：`stone` 729,444 / `andesite` 363,746 / `tuff` 148,302 / `grass` 2,863 / `moss_block` 3,353 / `mossy_cobblestone` 6,431 / `clay` 133。
- 建筑本体：`deepslate_tiles` 11,932 / `polished_andesite` 9,540 / `stone_bricks` 8,030 / `native_leaves_spruce_warm` 7,137 / `native_planks_spruce` 6,736 / `smooth_stone` 4,816 / `white_concrete` 4,298 / `polished_blackstone` 3,430 / `deepslate_bricks` 2,601 / `deepslate_brick_slab` 1,565(+679 updown) / `deepslate_tile_slab` 1,369 / `stone_brick_step` 954 / `stone_brick_wall` 740 / `dark_oak_fence` 498 / `light_gray_stained_glass_pane` 494 / `deepslate_tile_step` 264 / `lantern` 244 / `chain` 142（meta1 沿 X 114 / meta2 沿 Z 28）/ `iron_bars` 113 / `polished_blackstone_step_updown` 123 / `dark_oak_step` 56 / `dark_oak_door` 36 + `spruce_door` 4（用户修门叠加层，2026-12-21）/ `bamboo` 96 / `bookshelf` 128 等。

## 3. 世界高度（必改，全局）

模型本体（y≥2）高 **153 层** ⇒ 顶层 `floorY + 152`（floorY=10 → 162），当前 `WORLD_MAX_Y=96` 放不下 ⇒ **`WORLD_MAX_Y = 192`**（`WORLD_HEIGHT=224`、`SECTIONS_PER_COLUMN=14`、`BLOCKS_PER_COLUMN=57344`）。
- `src/voxel/world-data.js:111` 写死的 `sy < 7` → `SECTIONS_PER_COLUMN - 1`。
- `END_CITY_MAX_FLOOR_Y` **冻结为独立常量 18**（原派生自 WORLD_MAX_Y：96→192 会让它 18→114 ⇒ 末地城 12 seed 落点全漂）。
- 内存：4B/格（Uint16 blocks + Uint8 meta + Uint8 light）⇒ 131KB/列 → **229KB/列**；vd8 的 289 列 = **66MB**。
- 连带（+75% 扫描）：`computeSkylightColumn`/`computeBlocklightRegion`/`_enqueueLightIfOverhang`/`scanNonEmptySections`/GEN 回包 transfer；4 处 `y<WORLD_MAX_Y` 清空循环（mesa/tarn/shallowWater/enclave）。
- 测试字面量收口：`test-chunk-column` `sectionOf(WORLD_MAX_Y-1)===SECTIONS_PER_COLUMN-1`；`test-nonempty-sections`（7 处 32768 → BLOCKS_PER_COLUMN + maskOf 派生）；`test-light-writeback`（3 处）；`test-scheduler-dispatch`（8 → SECTIONS_PER_COLUMN）；`test-worker-gen.html`（4 处 32768/8 → 57344/14）；`tests/light-mesh-sync.spec.mjs`（sy<8→14）；`test-desert-mesa`/`test-burning-arena-gen`/`test-azalea-trees(-gen)`/`test-end-city-gen` 的 `y<96` → WORLD_MAX_Y；`test-world-editor` `y:96` → WORLD_MAX_Y；`test-scatter` 两处 `y>=-32||y>=96` → 派生；`test-block-registry` 185/302 → 346。

## 4. 方块（44 新增 + 复用 19 + 映射 10）

### 4.1 新增 44（全部末尾追加，id 不前移；BLOCKS 302 → 346）

- `box` 24：`andesite`、`tuff`、`polished_andesite`、`deepslate_tiles`、`polished_blackstone`、`moss_block`、`deepslate_bricks`、`chiseled_polished_blackstone`、`chiseled_deepslate`、`stripped_dark_oak_log`、`spruce_wood`、`mossy_cobblestone`、`barrel`、`smoker`(orient4)、`brewing_stand`、`lectern`(orient4)、`cartography_table`(orient4)、`target`、`decorated_pot`、`water_cauldron`、`bamboo`(vertical_pillar)
- 透明/玻璃：`light_blue_stained_glass`、`gray_stained_glass`、`white_stained_glass`、`light_gray_stained_glass_pane`(pane)
- 花/草（flower，solid:false，orientationModes 4）：`fern`、`azalea`、`flowering_azalea`、`blue_orchid`
- 盆栽：`potted_fern`(potted)
- 台阶：`deepslate_tile_step(_updown)`、`polished_blackstone_step(_updown)`、`dark_oak_step(_updown)`（`cobblestone_step` 几何）
- 半砖：`deepslate_brick_slab(_updown)`、`deepslate_tile_slab`、`spruce_slab_updown`（`half_block(_updown)`）
- 地毯：`gray_carpet`、`light_gray_carpet`
- 墙：`deepslate_brick_wall`、`deepslate_tile_wall`

### 4.2 复用 19 / 映射 10

复用：`stone`、`stone_bricks`、`smooth_stone`、`white_concrete`、`cobblestone`、`chiseled_stone_bricks`、`smooth_quartz`、`chiseled_quartz_block`、`lantern`、`chain`、`bookshelf`、`dark_oak_door`、`iron_bars`、`chest`、`end_rod`、`oxeye_daisy`、`azure_bluet`、`clay`、`flower_pot`、`stone_brick_step(_updown)`、`spruce_step(_updown)`。
映射：`dark_oak_planks`→`dark_planks`、`spruce_planks`→`native_planks_spruce`、`spruce_log`→`native_log_spruce`、`spruce_leaves`→`native_leaves_spruce_warm`、`oak_leaves`→`leaves`、`oak_log`→`native_log_spruce`、`grass_block`→`grass`、`quartz_block`→`block_of_quartz`、`lily_pad`→`lilypad`、`light_gray_bed`/`gray_bed`→`bed_head`/`bed_tail`。

### 4.3 贴图

45 张从 `minecraft-assets 1.21.1/data/1.21.1/blocks/` 逐字节入库；然后 `npm run atlas`（358 tiles）+ `npm run icons`。
`fern`/`potted_fern` 在 faces-data 用 `procedural/native_fern`；`azalea`/`flowering_azalea` 用 `azalea_leaves`/`flowering_azalea_leaves`。

## 5. 选址（`xiuxian.js`）

- **公共扫描** `src/gen/structures/desert-bands.js`（参数化抽出，palace/end-city/xiuxian 共用；落点逐位不变）。
- **常量**：`MAX_GAP=5600`（**不是 palace 的 2400**）、`SEARCH_HALF_X=2400`、`MIN_PATCH_CELLS=100`、`EXACT_BUDGET=16`、`FLAT_TARGET=10`。
- **窗扫描用 S=4 积分图**（8 格粗筛对 183×187 窗实测只有 4/14 有解）。
- **逐带顺延**：band 0（最靠 City / 恶地所在带）→ 带 1 → …；带内按 (wz 降序, |wx−cityCx| 升序, wx 升序)；`span ≤ 10`（合法窗 span 恒 10 ⇒ 首个合法候选胜）。
- **避让 14 类唯一结构**：City、树篱迷宫、恶地高山（MESA_REACH 圆）、宫殿、末地城、浅水高台、围场、大竞技场、废弃堡垒、丛林要塞、妖巢、神秘祭坛、高台地带、山地飞地。
- **循环地标压制** `xiuxianSuppressedLandmarks`（照 burning-arena 同构，**含廉价距离门** `MAX_REACH=max(LANDMARK_CLEARANCE)+PYRAMID_HALF`）：区域金字塔、冰封山、雪原、平地、海岛、巨型金字塔、空岛（`filterSkyIslandsForXiuxian` 逐岛）。
- **雪原单独压制** `snowLandSuppressedByXiuxian`（`structure-layout` 的 `snowSuppressedHere` 第六条路径 + `minimap-regions.js` / `boss-map.js` 各自过滤）。
- **14/14 seed 有解**（seed 12345 → wx=−614, wz=−2607, band 3, floorY 10, topY 162）。
- **瞬移** `xiuxianTeleportPoint`：占地南缘外 6 格、`y=nativeHeightOf+1`。

## 6. 装载与层序

- **`structure-json.js` 按 column 分桶**（`colBuckets: Map<"bx,bz", Int32Array 索引>`；`rasterizeStructure` 只遍历本 column 桶 ⇒ 单列 3.4ms → ~0.02ms；`groundSupport` 全量路径保留）。
- `src/gen/structures/xiuxian-terrain.js`：`xiuxianGeometry` 按 column 分桶 `byCol`（不构建全量 colMinNy ⇒ 免 4.68ms/列 + 85ms 建表）；`fillXiuxianPiers` 只读本列桶；`inXiuxianFootprint` / `inXiuxianVegZone`。
- `apply.js` **阶段 2.992**（宫殿 2.991 之后、空中 2.5 之前）：光栅化 + `fillXiuxianPiers`。
- 让路：`pointContext → kind:'none'`；撒布 `inXiuxianFootprint` + **`fp.real` 足迹探入**；`giantAllowedAtFor` 单独加 `inXiuxianVegZone`；阶段 3 植被 `inXiuxianVegZone`；云 `skipAt` 条件 + 函数体；`structure-layout` 五个 `suppress*` 并集 + `snowLandSuppressedByXiuxian` + `filterSkyIslandsForXiuxian`。
- `world-worker.js` layout 入口预热 `computeXiuxianAnchor`（实测 0.4~4.6s/seed）。

## 7. 瞬移与 UI

- 设置面板第二行第 8 个 `btn-teleport-xiuxian`，文案「山庄」，紧跟「宫殿」之后。
- `Game.teleportToXiuxian()`；toast `已瞬移到山庄：x, y, z`；失败 `no-xiuxian`。
- `secondRowCount` 7 → 8（5 个既有 spec 的断言 + 消息文本）。

## 8. 测试与门禁

- 单测：`test-xiuxian-blocks.js`（44 方块声明）、`test-xiuxian-contract.js`（产物契约）、`test-xiuxian-gen.js`（14 seed 锚点/避让/压制/瞬移）、`test-xiuxian-terrain.js`（分桶/石墩/giantAllowedAtFor/fp.real）。
- E2E：`tests/xiuxian.spec.mjs`（按钮位置 + 瞬移落点 + 地台方块逐格匹配产物）。
- `check:data`：`[修仙山庄]` 契约（指纹、格数、逐目标格数、逐掩码、逐 orient、44 新方块）。
- 负向验证：去掉 `giantAllowedAtFor` 的山庄判据 ⇒ 真红（Expected false, got true，`cp` 副本还原）。
