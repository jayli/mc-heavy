# 宫殿（Palace）移植设计

> **日期**：2026-12-16
> **上游**：用户提供 `/Users/bachi/Downloads/宫殿.schem`（Sponge Schematic v3，MC 1.21.1 DataVersion 3955，AI generated）
> **贴图来源**：`~/jaylli/mc/minecraft-assets-1/data/1.21.1/blocks/`（PrismarineJS/minecraft-assets，用户指定）
> **性质**：实施后的设计记录；全部数字为实测
> **方案**：用户 2026-12-16 选定 **方案 2**（主体材质 + 常见装饰真烘，冷门机关丢弃/映射）

## 0. 一句话结论

**主世界城北第一块沙漠带（与树篱迷宫、恶地高山同一带）里生成一座 50×70×17 的宫殿
（20,417 格保留 / 原 20,634 格；217 格冷门装饰丢弃），新增 83 个方块、6 样新几何、
64 张原版贴图（复用 5 张既有 tile + 2 张既有大小写 tile）；设置面板第二行「末城」右侧新增「宫殿」瞬移按钮。**

## 1. 用户裁定（2026-12-16）

1. 引入 `/Users/bachi/Downloads/宫殿.schem`，放在 **City 北方第一个沙漠地带**（迷宫也在这里），
   和金字塔、迷宫等沙漠地带已有的实体建筑错开，在空地生成 **至少一个**。
2. 缺失方块贴图从 `~/jaylli/mc/minecraft-assets-1` 补充。
3. 方块策略选定 **方案 2**：主体材质 + 常见装饰真烘，冷门机关（红石/告示牌/旗帜/头颅/蛋糕/
   蛋/竹子/蜡烛/隐形 light）丢弃或映射现有方块。

## 2. 上游普查（实测）

- 容器 **53×31×78**（W×H×L），Data 长度 132,887 字节 = **varint 编码**的调色板索引流，
  解码后恰好 128,154 = 53×31×78；palette 479 项（去属性 197 种方块名，含 air）。
- **y=0~1 是泥土/草方块地台模板 + 少量地下机关**（红石线/中继器/活塞/梯子/白混凝土/浅灰混凝土）
  —— 不引入（不是建筑本体，且宫殿外墙自带底座）。**只取 y≥2**。
- 建筑本体（y=2..18，归一化 `ny = 源y − 1` ∈ [1, 17]）：**20,634 格 / 194 种方块名**，
  bbox x∈[0,49]（50 格）× z∈[0,69]（70 格），2,705 列；**2,610 列在 ny=1 有方块**
  （95 列悬空/挑檐，最低 ny≥2），无显式空气格（Data 中 air 只是一项调色板，非写入）。
- 楼层构成：y=2 一层地台 + 城墙基座；y=3~13 主体（庭院 + 主殿 + 东西厢 + 角楼）；
  y=14 屋顶平台（smooth_quartz_slab 1550）；y=15~18 塔顶（quartz_bricks/铁块/信标）。
- 方块构成（源 y≥2，前 12）：
  `smooth_quartz` 5447 / `smooth_quartz_slab` 3734 / `white_concrete` 3231 / `brick_wall` 1747 /
  `brown_carpet` 602 / `chiseled_quartz_block` 491 / `white_carpet` 402 / `white_terracotta` 346 /
  `quartz_pillar` 310 / `yellow_terracotta` 305 / `quartz_block` 240 / `sea_lantern` 216。
- 源状态分布（决定新方块与 meta）：
  - 台阶（6 种 351 格）：`smooth_quartz_stairs` 197（bottom 94 / top 103）、`quartz_stairs` 114（73/41）、
    `cherry_stairs` 10（8/2）、`spruce_stairs` 11（4/7）、`birch_stairs` 19（19/0）—— 全部带 `half`；
    含 `shape=inner_left/outer_left/...` 转角 94 格 → **按直台阶近似**（同树篱迷宫 N1 口径）。
  - 半砖：`smooth_quartz_slab` 3734（bottom 1999 / top 1532 / double 203）、`birch_slab` 165（78/84/3）、
    `quartz_slab` 24（14/2/8）、`cherry_slab` 22（22/0/0）—— 必须正/倒置两档 + double 归整块。
  - 活板门 8 种 245 格：`open` 141 / `closed` 104，`half=top` 64 / `bottom` 181 —— 本仓活板门几何
    只做贴底/贴顶两态（`open` 忽略，见 §3.4）。
  - 门 7 种 42 格：全部 `half=lower/upper`（上下两格）—— 本仓门是**单方块整门**（同角楼口径）。
  - 玻璃板 7 种（`glass_pane` 115 / `white_stained_glass_pane` 58 / `pink` 10 / `black` 2 +
    既有 `purple_stained_glass_pane` 14）—— 逐格连接掩码；`glass_pane` 掩码只有 5 与 10 两种
    （直连），白玻璃板 7 种掩码。
  - 墙 2 种：`brick_wall` 1747（掩码 6/7/11/13/14/15，其中 1733 格是四面全连 15）、`diorite_wall` 8。
  - 灯笼 71（hanging 49 / standing 22）、锁链 27（y 轴 25 / x 轴 2）。
  - 铁块 91、绿宝石块 30、钻石块 17、金块 14、下界合金块 9、书架 141、箱子 89（facing n56/e9/s18/w5）。
  - 水 92 格（y=3..9，室内水池）、熔岩 3 格（y=8，壁炉）、草方块 47（庭院草坪）。

## 3. 方块与几何

### 3.1 保留格与丢弃（方案 2 口径）

| 类别 | 方块名种数 | 格数 | 处理 |
|---|---|---|---|
| 保留（新方块 + 既有映射） | 83 新 + 38 既有 = 121 | **20,417** | 见 §3.2 |
| 丢弃 | 27 种源名 | **217**（1.05%） | 见 §3.3 |
| 合计 | 194 源名 | 20,634 | |

### 3.2 保留：83 个新方块 + 38 个既有/映射方块（18,183 + 2,234 格）

**新增 83 个方块（全部末尾追加，id 不前移；写进 `blocks-data.js` 末尾）**：

| 几何 | 数量 | 方块（括号 = 格数） |
|---|---|---|
| `box` | 19 | `smooth_quartz`(5650)、`white_concrete`(3231)、`chiseled_quartz_block`(491)、`quartz_pillar`(310)、`bookshelf`(147)、`cherry_planks`(137)、`light_gray_stained_glass`(82)、`stripped_cherry_log`(50)、`pink_stained_glass`(48)、`pearlescent_froglight`(30)、`verdant_froglight`(25)、`pink_concrete`(18)、`tinted_glass`(17)、`black_wool`(15)、`white_wool`(15)、`budding_amethyst`(10)、`black_concrete`(8)、`brown_wool`(8)、`lime_wool`(7) |
| `half_block` | 4 | `smooth_quartz_slab`(1999)、`birch_slab`(80)、`cherry_slab`(22)、`quartz_slab`(14) |
| `half_block_updown` | 3 | `smooth_quartz_slab_updown`(1532)、`birch_slab_updown`(101)、`quartz_slab_updown`(2) |
| `cobblestone_step` | 5 | `smooth_quartz_step`(94)、`quartz_step`(73)、`birch_step`(19)、`cherry_step`(16)、`spruce_step`(4) |
| `cobblestone_step_updown` | 4 | `smooth_quartz_step_updown`(103)、`quartz_step_updown`(41)、`spruce_step_updown`(7)、`cherry_step_updown`(4) |
| `carpet`（新几何） | 5 | `brown_carpet`(602)、`white_carpet`(402)、`red_carpet`(44)、`lime_carpet`(15)、`pink_carpet`(8) |
| `wall`（复用） | 2 | `brick_wall`(1747)、`diorite_wall`(8) |
| `fence`（复用） | 2 | `birch_fence`(163)、`cherry_fence`(35) |
| `door`（复用） | 6 | `spruce_door`(16)、`acacia_door`(6)、`birch_door`(4)、`iron_door`(4)、`oak_door`(4)、`jungle_door`(2) |
| `trapdoor`（新几何） | 6 | `cherry_trapdoor`(62)、`birch_trapdoor`(59)、`jungle_trapdoor`(56)、`spruce_trapdoor`(45)、`iron_trapdoor`(12)、`acacia_trapdoor`(11) |
| `pane`（复用） | 4 | `glass_pane`(115)、`white_stained_glass_pane`(58)、`pink_stained_glass_pane`(10)、`black_stained_glass_pane`(2) |
| `lantern`（新几何） | 1 | `lantern`(71；meta 区分挂/立两档) |
| `chain`（新几何） | 1 | `chain`(27；meta 区分 y/x 轴) |
| `flower_pot` + `potted`（新几何） | 1+6 | `flower_pot`(2)、`potted_flowering_azalea_bush`(9)、`potted_blue_orchid`(9)、`potted_red_tulip`(9 含 5 合并小盆)、`potted_azure_bluet`(8)、`potted_cherry_sapling`(3)、`potted_bamboo`(1 合并) |
| `flower`（复用） | 8 | `amethyst_cluster`(33)、`dead_brain_coral_fan`(13)、`sea_pickle`(8)、`brain_coral_fan`(6)、`fire_coral_fan`(5)、`tube_coral`(5)、`bubble_coral_fan`(4)、`horn_coral_fan`(3) |
| `vine`（复用） | 3 | `kelp_plant`(30)、`kelp`(11)、`seagrass`(6) |
| `bush_grass`（复用） | 3 | `rose_bush`(8)、`peony`(6)、`lilac`(6) |

> `quartz_block` 240 格（含 8 格 double 石英半砖）→ 映射既有 `block_of_quartz`（方案 2 口径：
> 既有 `Block_of_Quartz` 与实测源 `quartz_block_side` 均值差 <1/255，观感一致，不另烘）。
> `pink_wool` 是既有方块（末地城）复用 → 保持既有 `pink_wool`，只新增 4 色羊毛（白/棕/黑/青柠）。

**复用既有方块（不新增，38 个目标方块，2,234 格）**：
`white_terracotta`(346)、`yellow_terracotta`(305)、`block_of_quartz`(250)、`sea_lantern`(216)、
`quartz_bricks`(206)、`iron`(102)、`water`(92)、`chest`(89)、`glass_block`(82)、`azalea_flowers`(78)、
`end_rod`(62)、`vine`(51)、`ochre_froglight`(50)、`grass`(47)、`emerald`(30)、`planks`(24)、
`cobblestone`(21)、`giant_cherry_leaves`(18)、`diamond`(17)、`short_grass`(16)、`native_planks_spruce`(15)、
`purple_stained_glass_pane`(14)、`gold_block`(14)、`glowstone`(14)、`stone`(12)、`piston`(11)、
`obsidian`(11)、`stone_diorite`(8)、`oxidized_cut_copper`(8)、`dark_oak_door`(6)、`native_snow_layer`(4)、
`birch_log`(3)、`lava`(3)、`dirt`(2)、`native_log_spruce`(2)、`native_ladder`(2)、`stone_diorite_step`(2)、
`pink_wool`(1)。

**映射到既有方块的小家具/机关**（烘焙映射表里显式登记，无新贴图）：
`barrel→native_planks_spruce`、`loom/crafting_table/cartography_table/smithing_table/fletching_table/
note_block/campfire/soul_campfire→planks`、`smoker/blast_furnace/furnace→stone`、`stonecutter/
grindstone→stone_diorite`、`anvil/brewing_stand/water_cauldron/lightning_rod/hopper→iron`、
`enchanting_table/netherite_block→obsidian`、`daylight_detector→block_of_quartz`、`redstone_lamp/beacon→glowstone`、
`chiseled_bookshelf→bookshelf`、`pink_shulker_box→pink_wool`、`ender_chest→chest`、`white_bed/brown_bed→white_wool/brown_wool`、
`diorite/granite→stone_diorite`、`andesite→stone`、`spruce_planks→native_planks_spruce`、
`stripped_spruce_wood→native_log_spruce`、`stripped_birch_wood→birch_log`、`snow→native_snow_layer`、
`oak_trapdoor→spruce_trapdoor`、`bamboo_trapdoor→cherry_trapdoor`、`ladder→native_ladder`、
`dead_horn_coral/dead_bubble_coral→dead_brain_coral_fan`、小盆栽 8 种→同类已有盆栽、
小台阶 `acacia/jungle/mangrove_stairs→cherry_step`、`spruce_slab/jungle_slab/mangrove_slab→birch_slab(_updown)`。

### 3.3 丢弃（27 种源名，217 格 / 1.05%）

`birch_wall_sign` 84、`white_wall_banner` 21、`light` 12、`piston_head` 11、
`heavy_weighted_pressure_plate` 10、`birch_sign` 10、`redstone_wire` 9、`turtle_egg` 8、
`tripwire_hook` 6、`brown_wall_banner` 4、`bamboo` 3、`black_banner` 3、`birch_button` 3、
`red_wall_banner` 3、`black_wall_banner` 3、`wither_skeleton_skull` 3、`white_banner` 2、
`bamboo_pressure_plate` 2、`bamboo_button` 2、`redstone_torch` 2、`birch_pressure_plate` 2、
`mangrove_sign` 2、`white_candle` 2、`light_gray_wall_banner` 2、`birch_fence_gate` 1、
`repeater` 1、`cherry_fence_gate` 1、`brown_candle` 1、`crimson_button` 1、`warped_button` 1、
`cake` 1、`redstone_block` 1（共 32 行，去重后 27 种源方块名）。

裁定理由：
- 告示牌/旗帜/头颅/蛋糕/蛋/竹子/蜡烛：纯装饰小件（<1.2%），本仓无对应几何与方块状态概念；
  告示牌文本为空（`BlockEntities` 全是 `""`）。
- 红石线/中继器/红石火把/红石块/活塞头/踩板/按钮/绊线钩/隐形 `light`：红石装置与照明标记，
  本仓无红石玩法，且多数嵌在地板下方/内部（肉眼不可见）。
- `birch_fence_gate` / `cherry_fence_gate`：各 1 格，栅栏门需新几何（省掉）。

### 3.4 新几何（6 个模板，加在 `src/mesh/mesher.js`）

| 几何名 | 用途 | 形状（照原版 `blocks_models.json` 实测尺寸） | 碰撞盒 |
|---|---|---|---|
| `carpet` | 5 色地毯 | 1×**1/16**×1 薄毯（`from [0,0,0] to [16,1,16]`） | 薄层盒 `[0,0,0,1,1/16,1]` |
| `trapdoor` | 6 种活板门 | **1×3/16×1 薄板**，meta 低 2 位 orient；`half=top` 时 meta bit2=1（贴块顶，否则贴底）；`open` 忽略（本仓无开合状态机，按原版 `trapdoor_bottom/top` 近似） | 薄板盒 |
| `lantern` | 灯笼 | 底座 `[5,0,5]→[11,7,11]` + 中环 `[6,7,6]→[10,9,10]` + 顶环/吊钩；meta 0=立地（`hanging=false`）、meta 1=挂顶（`hanging=true`，`TEMPLATES.lantern_hanging` 是 `lantern` 的 y 翻转版） | 中盒 |
| `chain` | 锁链 | 2 片对角交叉 3/16 宽细柱（原版 `chain` 模型两片 45° 薄片）；meta 0=y 轴、meta 1=x 轴 | 中心细柱 |
| `flower_pot` | 空花盆 | 4 片 1/16 厚围 `[5,0,5]→[11,6,11]` 的槽 + 底 | 整盒 `[5/16,0,5/16,11/16,6/16,11/16]` |
| `potted` | 6 种盆栽 | 花盆（同 `flower_pot`）+ 上方 0.5 高 cross 植物；**两块 tile**（盆体 + 植物） | 整盒同盆底 |

- **`potted` 双 tile 机制**：`potted_*` 方块需要在「盆体」和「植物」上采样两张不同贴图。
  在 `mesher.js` 模板分支里支持逐 quad `q.tile` 覆盖（当前 `uvRegion` 只做子区；`q.tile` 是
  同族扩展，约 3 行），`FACES_DATA[potted_*]` 指向盆体贴图，`TEMPLATES.potted` 的植物 quad 带
  `q.tile = <植物贴图>`。花盆本体 quad 走 `FACES_DATA` 的 `flower_pot`。
- **`lantern` 两档**：`mesher.js` 的模板分支按完整 `rawMeta` 选档（照 `torch` 的 `rawMeta !== 0`
  分支先例）：`meta 0 → TEMPLATES.lantern`、`meta 1 → TEMPLATES.lantern_hanging`（y 翻转）。
- **`trapdoor` meta**：`orientationModes:4`（低 2 位 orient = 面板朝向）；顶/底走 bit2
  （`rawMeta & 4`）。`mesher.js` 的模板分支按 `rawMeta` 选 `TEMPLATES.trapdoor`（贴底）
  或 `TEMPLATES.trapdoor_top`（贴顶）—— 另加 `TEMPLATES.trapdoor_top` 一个模板（共 7 个模板条目）。
- **`chain` meta**：`orientationModes:4`，meta 0 = y 轴竖链、meta 1 = x 轴横链（rot 90°）；
  照 `ATTACH_ORIENT` 或直接 `rawOrient` 旋转。

### 3.5 贴图（64 张新烘 + 复用 5 张既有 tile）

- 新烘 **64 张**：从 `~/jaylli/mc/minecraft-assets-1/data/1.21.1/blocks/` 逐字节复制（或裁首帧）；
  其中 4 张非 16×16 动画条取第 0 帧：`lantern` 16×48、`kelp`/`kelp_plant` 16×320、
  `seagrass` 16×288 —— 照 `sea_lantern`（原版 16×80 取首帧）先例。
  ⚠️ **macOS 大小写不敏感**：`pink_wool` 与既有 `Pink_Wool`、`azure_bluet` 与既有 `Azure_Bluet`
  冲突 ⇒ 这两项不烘（faces-data 直接复用既有 `Pink_Wool` / `Azure_Bluet` tile）。
- 复用 5 张既有 tile：`Bricks`（砖墙）、`planks_birch`（桦木系）、`Oak_Planks`（书架侧面）、
  `Glass`（玻璃板）、`native_planks_spruce`（云杉系）。
- 新增贴图清单（64 张，实测）：
  `quartz_block_bottom`、`quartz_pillar`、`quartz_pillar_top`、`chiseled_quartz_block`、
  `chiseled_quartz_block_top`、`quartz_block_side`（仅用于 `quartz_slab`）、
  `white_concrete`、`pink_concrete`、`black_concrete`、
  `white_wool`、`brown_wool`、`black_wool`、`lime_wool`、`red_wool`、`pink_wool`、
  `cherry_planks`、`stripped_cherry_log`、`stripped_cherry_log_top`、
  `light_gray_stained_glass`、`pink_stained_glass`、`white_stained_glass`、
  `tinted_glass`、`lantern`、`chain`、
  `pearlescent_froglight_side`、`pearlescent_froglight_top`、
  `verdant_froglight_side`、`verdant_froglight_top`、
  `amethyst_cluster`、`budding_amethyst`、
  `brain_coral_fan`、`bubble_coral_fan`、`fire_coral_fan`、`horn_coral_fan`、
  `dead_brain_coral_fan`、`tube_coral`、`kelp`、`kelp_plant`、`seagrass`、`sea_pickle`、
  `peony_top`、`lilac_top`、`rose_bush_top`、`flower_pot`、
  `potted_flowering_azalea_bush_side`、`blue_orchid`、`azure_bluet`、`red_tulip`、
  `cherry_sapling`、`bamboo_stalk`、`bookshelf`、
  `cherry_trapdoor`、`birch_trapdoor`、`jungle_trapdoor`、`spruce_trapdoor`、`acacia_trapdoor`、
  `iron_trapdoor`、`spruce_door_bottom`、`birch_door_bottom`、`acacia_door_bottom`、
  `iron_door_bottom`、`jungle_door_bottom`、`oak_door_bottom`、`diorite`。
- 之后必须 `npm run atlas` + `npm run icons`（atlas 248→312 tiles，图标 204→287 项）。
- 烘焙脚本 `bake-palace-textures.mjs` + 指纹 `palace-textures-fingerprint.mjs`（照 `end-city-textures.mjs`）。

### 3.6 朝向 / meta 规则（烘焙侧，全部实测表）

- **台阶**：沿用 `FACING_TO_ORIENT`（巨型金字塔权威）；`half=top` → `*_step_updown`，meta = `(orient + 2) % 4`
  （倒置几何口径同角楼/末地城）。转角 `shape=inner/outer` → 直台阶近似（同树篱迷宫 N1）。
- **半砖**：`type=bottom → *_slab`、`top → *_slab_updown`、`double → 整块`（`smooth_quartz`/
  `block_of_quartz`/`cherry_planks`/`planks`）。orient 恒 0（半砖几何对称）。
- **门**：`facing` → orient（`doorMetaOf` 表 `west:0,north:1,east:2,south:3`，同角楼）；
  源上下两半**都**烘成同一个单方块整门（每格一个整门，2 格高 × 1 格宽，同角楼口径）。
- **活板门**：`half=bottom → meta bit2=0`，`top → bit2=1`；`facing` → orient（同台阶表
  `west:0,south:1,east:2,north:3`；**以真实 mesher 实测为准**，烘焙前用探针核一次）。`open` 忽略。
- **玻璃板**：逐格连接掩码（bit2~5，`FENCE_CONN` 同源）。
- **墙**：`brick_wall`/`diorite_wall` 逐格连接掩码（`low`/`tall` 都算连接，同角楼 `connMaskOf`）；
  `up` 忽略（既有口径）。
- **栅栏**：`birch_fence`/`cherry_fence` 逐格连接掩码。
- **灯笼**：`hanging=true → meta 1`（挂顶），`false → meta 0`（立地）。
- **锁链**：`axis=y → meta 0`，`axis=x → meta 1`。
- **箱子**：`facing` → orient（4 朝向；照既有 chest orient 表）。
- **珊瑚扇/花/盆栽/水下植物**：orient=0（来源无 facing）。
- **水**：9 种 `water[level=N]` 水方块 → 既有 `water`（meta 0）。
- **熔岩**：3 格 `lava` → 既有 `lava`。

## 4. 选址（`src/gen/structures/palace.js`）

- **口径**：City **北方第一块沙漠带**（与树篱迷宫 `hedge-maze.js`、恶地高山 `desert-mesa.js` 同带口径），
  **至少一个 / 全世界唯一一处**（同迷宫/末地城）。
- **搜索**：复刻树篱迷宫的 8 格粗筛（`DESERT ∧ generateHeight > SEA_Y` 4-邻连通分量，
  ≥100 粗筛格）→ 按 z 区间重叠合并成「沙漠带」→ 取**从南数第一带**（`bands[0]`，
  即「北方第一块沙漠」）。
- **占地**：50×70（`PALACE_LOCAL_MIN_X=-24..25`、`PALACE_LOCAL_MIN_Z=-34..35`，以 bbox 中心归一化，
  偶数宽 x 不对称同末地城/角楼口径；y 归一化 `ny = 源y − 1`，`FLOOR_ROW=1`，`HEIGHT=17`）。
- **候选**：斑块内按 9 点估平（3×3 角+边+心，`nativeHeightOf`）升序排序 → 精检预算 40 次 →
  逐格全检（`DESERT` + `generateHeight > SEA_Y` + `nativeHeightOf > SEA_Y`），取 span 最小者，
  `span ≤ 6` 即停。
- **避让**（全套既有地标，AABB/圆）：City（净距 `CITY_TRANSITION_SIZE=32` 严格 >）、树篱迷宫、
  恶地高山（`MESA_REACH` 圆）、末地城、巨型金字塔（`PYRAMID_HALF`）、金字塔地标
  （`LANDMARK_CLEARANCE.pyramid`）、浅水高台、围场（arena）、大竞技场、废弃堡垒、丛林要塞、
  妖巢、神秘祭坛、高台地带（tarn）、山地飞地（enclave）、雪原/冰封山/平地/海岛、石砖角楼（山顶，
  在地形整形区，天然不重叠）。
- **实测**：14 个 seed（12345/1/31337/6409090/5/88888/123/99999/2026/777/42/31415/271828/161803）
  **全部有解**（14/14），都在第一沙漠带、span 3~6、floorY 3~9。耗时 14 seed 约 5.2s（单 seed ~370ms，
  需在 `world-worker.js` 的 `layout` 入口预热 —— 同末地城锚点预热先例）。
- **floorY**：`maxH + 1`（占地内 `nativeHeightOf` 最高 + 1）—— 地台（ny=1）坐在自然地表之上。
  `topY = floorY + 16`（塔顶 ny=17）。
- **空岛**：宫殿最高 `floorY+16 ≤ 25`（远低于空岛底 y≥40）→ **不需要**空岛剔除判据。
  云层 y=35/55 也高于塔顶 → 不需要云让路（无 `skipAt` 改动）。

## 5. 层序与地形

- `apply.js` **阶段 2.991**（末地城 2.99 之后、空中结构 2.5 之前）：
  ① `rasterizeStructure('palace', wx, floorY - (FLOOR_ROW-1), wz, …)` → 地台在 floorY 上。
  ② **沙墩**：`fillPalacePiers` 逐列补 `sand` 到自然地表（同树篱迷宫/末地城石墩口径：
  从 `baseWy = floorY + (minNy - FLOOR_ROW)` 向下到 `nativeHeightOf`，逐格守 `blocks[idx]===0`）。
  ③ **不做裙边**：实测 14 seed floorY 3~9、最大高差 3~6 格，石墩已足够。
- **植被管理区**：占地 + 8（`PALACE_VEG_BAND = 8`，同迷宫/末地城口径）—— `pointContext` 返回
  `kind:'none'`；`giantAllowedAtFor` 与阶段 3 植被让路。
- **撒布剔除**：占地内中心或真实足迹相交一律不落地。
- **layout**：`computeRegionLayout` 新增 `palace` 字段（`computePalaceAnchor(seed)` 纯函数自带
  floorY，不依赖产物几何 → 与末地城同构、锚点可缓存）；`palaceOverlapsRegion` 让所有相交 region 携带。
- **world-worker 预热**：`layout` 入口调 `computePalaceAnchor(p.seed)`（避免首次 GEN 撞 genP95 门）。

## 6. 瞬移与 UI

- `palaceTeleportPoint(seed)`：占地**南缘**外 `PALACE_TELEPORT_GAP = 6` 格（靠城一侧，玩家面朝北看宫殿），
  x 沿中线向东西扫描 `±96` 步长 4 找第一个「DESERT ∧ generateHeight > SEA_Y」点；
  y = `nativeHeightOf(x, z, seed) + 1`（地表权威 + 1）。
- 设置面板 **第二行**「末城」右侧新增按钮：id `btn-teleport-palace`，文案「宫殿」（2 字，同第二行口径）。
- `Game.teleportToPalace()` 消费 `palaceTeleportPoint`，toast 文案 `已瞬移到宫殿：x, y, z`，
  失败 `no-palace: 这个世界里没有生成宫殿`。
- 第二行按钮数 6 → 7：需同步改 `tests/end-city.spec.mjs`、`tests/hedge-maze.spec.mjs`、
  `tests/mystical-site.spec.mjs`、`tests/wilden-den.spec.mjs` 的 `secondRowCount`（6 → 7）与行内文案断言。

## 7. 测试与门禁

- 新单测（注册进 `src/tests/index.html` 与 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`）：
  - `test-palace-blocks.js`：83 个新方块声明（末尾追加、几何、opaque:false、orientationModes）+
    FACES_DATA + 7 个新几何模板条目 + 贴图 tile 存在。
  - `test-palace-contract.js`：产物契约（格数 20,417 / 列 2,705 / palette 121 / 逐目标格数 /
    台阶 orient / 玻璃板掩码 / 墙掩码 / 栅栏掩码 / 活板门 meta / 灯笼 meta / 链 meta）。
  - `test-palace-gen.js`：锚点（确定性/14 seed 有解/第一沙漠带/避让 City/迷宫/恶地/末地城…）、
    瞬移点（南缘外、y=地表+1）、`rasterize + piers` 逐格保真、植被区/撒布区、region 携带。
- `check:data` 新增 `[宫殿]` 契约：指纹（schem sha + 参数 sha）、产物、palette、逐目标格数、
  83 新方块注册 + faces + 新几何 + 64 张贴图指纹/冻结均值。
- E2E：`tests/palace.spec.mjs`（真实 Worker GEN + 按钮位置（第二行第 7 个、紧跟末城）+ 瞬移落点 +
  地台/新方块在世界里）。
- 冻结断言更新：`test-inventory.js`（all 215→298、物品 204→287）、`test-orientation.js`（215→298、
  enabled/disabled 计数）、`test-stone-bricks.js`/`test-bush-grass.js`（BLOCKS.length → 298）、
  `test-wet-surface.js`（opaque+cutout 项数 → 新数，并按材质类补齐 83 个新方块的湿表面分类）。
- `test-end-city-gen.js` 的 12 seed 选址断言不受影响（恶地/迷宫/末地城锚点未改；宫殿避让它们，
  反向不避让宫殿 → 既有锚点确定性不变）。

## 8. 主要文件清单

- 新增：`assets/palace/src/palace.schem`（入库原件）+ `assets/palace/src/README.md`
- 新增：`tools/palace-fingerprint.mjs`、`tools/bake-palace.mjs`、`tools/palace-textures-fingerprint.mjs`、
  `tools/bake-palace-textures.mjs`（npm scripts `palace` / `palacetextures`）
- 新增：`src/gen/structures/palace-data.js`、`palace.js`、`palace-terrain.js`
- 新增：`src/tests/test-palace-blocks.js`、`test-palace-contract.js`、`test-palace-gen.js`、
  `tests/palace.spec.mjs`
- 修改：`src/voxel/blocks-data.js`、`faces-data.js`、`wet-material-data.js`；`src/mesh/mesher.js`
  （新几何 + 逐 quad `q.tile` 支持）；`src/gen/structures/structure-json.js`、`structure-layout.js`、
  `apply.js`；`src/workers/world-worker.js`；`src/core/game.js`；`src/ui/settings-panel.js`；
  `src/tests/index.html`；`tools/test-tiers.mjs`；`tools/check-data.mjs`；4 个 e2e 的 `secondRowCount`。
