// src/voxel/faces-data.js — 方块→纹理面映射（从 mc-lite MaterialManager.js 逐条转换）
// 面索引：0:+X(东), 1:-X(西), 2:+Y(top), 3:-Y(bottom), 4:+Z(南), 5:-Z(北)
// 格式：blockName → [face0tile, ..., face5tile]；单 tile 方块用字符串（所有面相同）。
// tile 名 = atlas.json 键（纹理文件名去 .png，子目录保留：'procedural/vine'、'bed/Bed_(...)'）。
// mc-lite 程序化材质（mkMat/mkDetailMat 等无 PNG 文件的）由 tools/bake-procedural-textures.mjs
// 离线烘焙到 assets/textures/procedural/，逐行复刻其 canvas 绘制参数。
// null = 该面不渲染（mc-lite 中 transparent opacity 0 的面，如床的连接面/底面）。

export const FACES_DATA = {
  // ---- 地形基础 ----
  grass: ['grass_side_carried', 'grass_side_carried', 'grass_carried', 'procedural/grass_bottom', 'grass_side_carried', 'grass_side_carried'],
  // 浅水高台（v2.11）：深/浅草方块 **六面同一张贴图**（用户 2026-11-01：「六个面贴图用 …」）。
  // 写成单字符串形式（与 `snow: 'Snow_top'` 同手法）而不是 6 项数组 ——
  // 数组会让人以为六面可以各不相同，而这里的语义是「就是同一个 tile」。
  // tile 由 `npm run grasstextures` 烘焙（源图 736×736 → 46×46 盒式平均 → 16×16）。
  dark_grass: 'procedural/dark_grass',
  light_grass: 'procedural/light_grass',
  dirt: ['dirt', 'dirt', 'dirt_podzol_top', 'dirt_podzol_top', 'dirt', 'dirt'],
  stone: ['stone', 'stone', 'stone_andesite', 'stone_andesite', 'stone', 'stone'],
  stone_diorite: 'stone_diorite',
  sand: ['sand_side', 'sand_side', 'sand', 'sand', 'sand_side', 'sand_side'],
  // 巨型金字塔（Giant Pyramid Epic）：台阶与半砖**复用既有 sand tile，零新增贴图**。
  // 面序 0:+X 1:-X 2:+Y 3:-Y 4:+Z 5:-Z；顶/底用 `sand`（正面纹理），四侧用 `sand_side`——
  // 与上面的 sand 方块同口径（否则台阶侧面的砂粒方向与主体不一致，贴面时会看出接缝）。
  sand_step: ['sand_side', 'sand_side', 'sand', 'sand', 'sand_side', 'sand_side'],
  sand_slab: ['sand_side', 'sand_side', 'sand', 'sand', 'sand_side', 'sand_side'],
  moss: ['dirt_podzol_side', 'dirt_podzol_side', 'moss_block', 'moss_block', 'dirt_podzol_side', 'dirt_podzol_side'],
  swamp_grass: ['Mossy_Cobblestone_side', 'Mossy_Cobblestone_side', 'procedural/swamp_grass_top', 'procedural/swamp_grass_top', 'Mossy_Cobblestone_side', 'Mossy_Cobblestone_side'],
  snow: 'Snow_top',
  snow_grass: ['Snowy_Grass_Block_side', 'Snowy_Grass_Block_side', 'Snow_top', 'dirt', 'Snowy_Grass_Block_side', 'Snowy_Grass_Block_side'],
  ice: 'ice',
  marble: 'procedural/marble',
  clay: 'Clay',
  bedrock: 'Bedrock',
  end_stone: 'End_Stone',
  // ---- 水/天空 ----
  // 水方块贴图走烘焙产物（`npm run water`）：源图是高饱和紫蓝 `47/102/211`，与海面平面
  // （`ocean.js`，浅海蓝）差 85 → 海岸线上表现为「亮紫蓝水带浮在浅蓝水面上」。
  // 烘焙只做通道平移（保留 24 种色阶），把均值拉到 `95/140/168`，差距降到 17。
  // ⚠️ 改 `ocean.js` 的水面配色后必须重算 `WATER_TARGET_MEAN` 并重跑 `npm run water` + `npm run atlas`。
  water: 'procedural/water',
  swamp_water: 'procedural/swamp_water',
  cloud: 'procedural/cloud',
  sky_wood: 'procedural/sky_wood',
  sky_leaves: 'procedural/sky_leaves',
  sky_stone: 'procedural/sky_stone',
  sky_grass: 'procedural/sky_grass',
  // ---- 玻璃 ----
  glass_block: 'Glass',
  glass_blink: 'glass_blink',
  // ---- 树叶族（mc-lite 全 FrontSide + alphaTest，realistic_oak 例外 DoubleSide）----
  // ⚠️ 2026-10-23（用户裁定）：本仓全部树叶 **cutout 通道 + opaqueTable=1**，且贴图孔洞率统一压到
  // 14.8%（与巨树叶一致，让叶面更密）。5 张源图的孔洞率原本是 23%~**77.6%**，压完后叶面覆盖
  // 统一到 85%。**孔洞压缩产物在 procedural/leaf_*，源图不动**（`npm run leaftextures` 烘焙）。
  // ⚠️ `procedural/sky_leaves` 例外：它走 opaque 通道（材质本就无 alphaTest）→ 不压缩、不在此列。
  leaves: 'procedural/leaf_leaves',
  azalea_leaves: 'procedural/leaf_azalea_leaves',
  azalea_flowers: 'procedural/leaf_azalea_flowers',
  yellow_leaves: 'procedural/leaf_leaves_yellow',
  realistic_yellow_leaves: 'procedural/leaf_leaves_yellow',
  swamp_leaves: 'procedural/leaf_leaves', // mc-lite 未注册材质（死方块）；按 leaves 渲染兜底
  snow_leaves: ['procedural/leaf_leaves_with_snow', 'procedural/leaf_leaves_with_snow', 'Snow_top', 'procedural/leaf_leaves', 'procedural/leaf_leaves_with_snow', 'procedural/leaf_leaves_with_snow'],
  // ---- 原木/木板 ----
  wood: ['log_big_oak', 'log_big_oak', 'log_big_oak_top', 'log_big_oak_top', 'log_big_oak', 'log_big_oak'],
  dark_oak: 'Stripped_Dark_Oak_Log_(texture)_JE1',
  birch_log: ['Birch_Log_side', 'Birch_Log_side', 'Birch_Log_top', 'Birch_Log_top', 'Birch_Log_side', 'Birch_Log_side'],
  azalea_log: 'procedural/azalea_log',
  planks: 'planks_birch',
  oak_planks: 'Oak_Planks',
  oak_planks_1: 'Oak_Planks_1',
  white_planks: 'White_Wood_Planks',
  dark_planks: 'dark_planks',
  blue_planks: 'Blue_Wood_Planks',
  green_planks: 'Green_Wood_Planks',
  acacia_planks: 'Acacia_Planks',
  hay_bale: ['Hay_Bale', 'Hay_Bale', 'Hay_Bale_top', 'Hay_Bale_top', 'Hay_Bale', 'Hay_Bale'],
  // ---- 石质建材 ----
  cobblestone: 'Cobblestone',
  mossy_stone: 'Mossy_Cobblestone',
  bricks: 'Bricks',
  stone_bricks: 'Stone_Bricks',
  smooth_stone: 'Smooth_Stone',
  smooth_stone_1: 'Smooth_Stone_1',
  polished_diorite: 'Polished_Diorite',
  polished_granite: 'Polished_Granite',
  deepslate: 'Deepslate',
  deepslate_diamond_ore: 'Deepslate_Diamond_Ore',
  polished_deepslate: 'Polished_Deepslate',
  tuff_bricks: 'Tuff_Bricks',
  mud_bricks: 'Mud_Bricks',
  end_stone_bricks: 'End_Stone_Bricks',
  nether_bricks: 'Nether_Bricks',
  nether_bricks_1: 'Nether_Bricks_1',
  polished_blackstone_bricks: 'Polished_Blackstone_Bricks',
  block_of_quartz: 'Block_of_Quartz',
  quartz_bricks: 'Quartz_Bricks',
  // ---- 矿石/金属 ----
  gold_ore: 'Deepslate_Gold',
  iron_ore: 'Iron_Ore',
  nether_gold_ore: 'Nether_Gold_Ore',
  iron: 'iron',
  gold_block: 'gold_block',
  diamond: 'diamond',
  emerald: 'emerald',
  amethyst: 'amethyst',
  debris: ['Ancient_Debris_side', 'Ancient_Debris_side', 'Ancient_Debris_top', 'Ancient_Debris_top', 'Ancient_Debris_side', 'Ancient_Debris_side'],
  obsidian: 'Obsidian',
  netherrack: 'Netherrack',
  // ---- 功能方块 ----
  tnt: ['tnt_side', 'tnt_side', 'tnt_top', 'tnt_top', 'tnt_side', 'tnt_side'],
  chest: ['box_side', 'box_side', 'box_top', 'box_side', 'box_face', 'box_side'],
  bookbox: ['Bone_Block_side_texture_JE2_BE2', 'Bone_Block_side_texture_JE2_BE2', 'Bone_Block_top_texture_JE2_BE2', 'Bone_Block_top_texture_JE2_BE2', 'Bookshelf_texture_JE2_BE2', 'Bone_Block_side_texture_JE2_BE2'],
  glowstone: 'Glowstone',
  ochre_froglight: 'Ochre_Froglight',
  lava: 'Lava',
  oxidized_cut_copper: 'Oxidized_Cut_Copper',
  weathered_cut_copper: 'Weathered_Cut_Copper',
  brain_coral_block: 'Brain_Coral_Block',
  block_of_amber: 'Block_of_Amber',
  floatato: 'Floatato',
  light_gray_cloth: 'Light_Gray_Cloth',
  pink_wool: 'Pink_Wool',
  snow_block: 'Snow',
  piston: 'Piston',
  piston_head: 'Piston_Head',
  orange_shulker_box: 'Orange_Shulker_Box',
  zombie_nest_alias_block: 'zombie_nest_alias_block',
  // M8 实玩反馈修正：**直接复用 mc-lite 的手工炮塔图标** `turret.png`（字节完全一致，
  // 已在 atlas 内）—— 不再用程序化生成的 `procedural/turret_alias_block`。
  // mc-lite 同口径：`ItemIconUtils.getCustomIconPath()` 把 `turret_alias_block` 映射到
  // `src/assets/textures/turret.png`（`:23`），与 `zombie_nest_alias_block` 同一手法。
  turret_alias_block: 'turret',
  playground_block: 'procedural/playground_block',
  playground_center_block: 'procedural/playground_center_block',
  // ---- 轨道 ----
  sand_train_track: ['sand', 'sand', 'sand_train_track', 'sand', 'sand', 'sand'],
  sand_train_track_corner: ['sand', 'sand', 'sand_train_track_conner', 'sand', 'sand', 'sand'],
  // ---- 植被（cross/水平 quad 模板，tile 取 face4 条目）----
  flower: 'procedural/flower',
  short_grass: 'double_plant_grass_carried',
  // 矮草丛（v3.12）：vanilla `short_grass` 灰度图 × GRASS_TINT 的烘焙产物
  // （`npm run grasstextures`）—— 与新草方块顶面同色调。
  bush_grass: 'procedural/bush_grass',
  allium: 'flower_Allium',
  azure_bluet: 'Azure_Bluet',
  dead_bush: 'Dead_Bush',
  oxeye_daisy: 'Oxeye_Daisy',
  red_mushroom: 'Red_Mushroom',
  vine: 'procedural/vine',
  lilypad: 'procedural/lilypad',
  cactus: 'procedural/cactus',
  // ---- 特殊几何（mc-lite 程序化材质，烘焙入图）----
  chimney: 'procedural/chimney',
  handrail: 'procedural/handrail',
  handrailA: 'procedural/handrailA',
  handrailB: 'procedural/handrailB',
  vertical_pillar: 'procedural/pillar',
  horizontal_pillar: 'procedural/pillar_horizontal',
  hanging_lamp: 'procedural/hanging_lamp',
  // ---- 台阶（模板几何，单 tile）----
  planks_step: 'planks_birch',
  planks_step_updown: 'planks_birch',
  // 倒置半砖（中世纪船 Epic）：顶贴块顶的 1×0.5×1，几何 half_block_updown 在 mesher.js。
  half_block_updown: 'planks_birch',
  cobblestone_step: 'Cobblestone',
  cobblestone_step_updown: 'Cobblestone',
  stone_diorite_step: 'stone_diorite',
  // ---- 床（half_block 模板；UV 变换见 mesher BED_UV；null 面不渲染）----
  bed_head: ['bed/Bed_(top_side_texture)_JE2_BE2', 'bed/Bed_(top_side_texture)_JE2_BE2', 'bed/Bed_(top_texture)_JE1_BE1', null, 'bed/Bed_(back_texture)_JE2_BE2', null],
  bed_tail: ['bed/Bed_(bottom_side_texture)_JE2_BE2', 'bed/Bed_(bottom_side_texture)_JE2_BE2', 'bed/Bed_(bottom_texture)_JE1_BE1', null, null, 'bed/Bed_(front_texture)_JE2_BE2'],
  // ---- 巨树景观（Giant Trees Epic）----
  // giant_oak_log 复用既有 tile（log_big_oak）；其余 7 张由 tools/bake-giant-textures.mjs
  // 烘焙到 assets/textures/procedural/。
  // ⚠️ giant_oak_leaves **不再复用** 普通树叶的 `leaves` tile（2026-10-23 改）：两者必须分开，
  //    否则无法给巨树单独做「更密的孔洞图案」（用户需求：巨树冠更茂盛）。共用一张图时
  //    改它会把普通树叶一起改掉。
  giant_oak_log: ['log_big_oak', 'log_big_oak', 'log_big_oak_top', 'log_big_oak_top', 'log_big_oak', 'log_big_oak'],
  giant_mangrove_log: 'procedural/giant_mangrove_log',
  giant_oak_leaves: 'procedural/giant_oak_leaves',
  giant_birch_leaves: 'procedural/giant_birch_leaves',
  giant_spruce_leaves: 'procedural/giant_spruce_leaves',
  giant_cherry_leaves: 'procedural/giant_cherry_leaves',
  giant_palm_leaves: 'procedural/giant_palm_leaves',
  giant_banyan_leaves: 'procedural/giant_banyan_leaves',
  // ---- 废弃堡垒（Ruined Citadel Epic，2026-11-10）----
  // tile 名 = assets/textures/ 下的文件名去 .png（mod 自带贴图，逐字节复制入库）。
  // ⚠️ end_stone_pillar 是 cube_column（顶/底用 _top、四侧用 side，与原木同语义），
  //    故用六面数组而不是单 tile 字符串（面序 0:+X 1:-X 2:+Y 3:-Y 4:+Z 5:-Z）。
  //    axis 实测 1024/1029 是 axis=y ⇒ 只需 y 轴一种形态（orientationModes:0）。
  // ⚠️ end_stone_brick 族**复用本仓已有 `End_Stone_Bricks` tile**（零新增贴图）。
  obsidian_bricks: 'obsidian_bricks',
  end_stone_pillar: ['end_stone_pillar', 'end_stone_pillar', 'end_stone_pillar_top', 'end_stone_pillar_top', 'end_stone_pillar', 'end_stone_pillar'],
  chiseled_end_stone_bricks: 'chiseled_end_stone_bricks',
  polished_end_stone: 'polished_end_stone',
  chiseled_purpur_block: 'chiseled_purpur_block',
  chorus_planks: 'chorus_planks',
  chiseled_obsidian_bricks: 'chiseled_obsidian_bricks',
  void_stone: 'void_stone',
  void_infused_end_stone_bricks: 'void_infused_end_stone_bricks',
  obsidian_brick_step: 'obsidian_bricks',
  obsidian_brick_step_updown: 'obsidian_bricks',
  end_stone_brick_step: 'End_Stone_Bricks',
  end_stone_brick_step_updown: 'End_Stone_Bricks',
  obsidian_brick_slab: 'obsidian_bricks',
  end_stone_brick_slab: 'End_Stone_Bricks',
  // ---- 原版石砖三变体 + 紫珀方块（v3.19，2026-11-19）----
  // tile 名 = assets/textures/ 下的文件名去 .png（`npm run stonebricks` 烘焙）。
  // 四项都是**单 tile 字符串 = 六面同一张图**：
  //   · 三张石砖在 vanilla 里本就是 cube_all（六面同图）；
  //   · purpur_block 是用户明确要求「六个面都用这个图」。
  // ⚠️ purpur_block 的配色来自**用户提供的 512×512 图**（比 vanilla 暗一档），
  //    不是 blockrender 的 vanilla 版 —— 不得“顺手换成原版配色”。
  mossy_stone_bricks: 'mossy_stone_bricks',
  cracked_stone_bricks: 'cracked_stone_bricks',
  chiseled_stone_bricks: 'chiseled_stone_bricks',
  purpur_block: 'purpur_block',

  // ---- native_ 原版方块 20 项（批次一，2026-11-29）----
  // tile 由 `npm run nativeblocks` 烘出（上游 MineJS 的程序化绘制语义，MIT）。
  // 面索引：0:+X 1:-X 2:+Y(top) 3:-Y(bottom) 4:+Z 5:-Z
  native_torch: 'native_torch',
  native_ladder: 'native_ladder',
  native_furnace: ['native_furnace_side', 'native_furnace_side', 'native_furnace_top', 'native_furnace_top', 'native_furnace_front', 'native_furnace_side'],
  native_furnace_lit: ['native_furnace_side', 'native_furnace_side', 'native_furnace_top', 'native_furnace_top', 'native_furnace_lit', 'native_furnace_side'],
  native_crafting_table: ['native_table_side', 'native_table_side', 'native_table_top', 'native_planks_oak_base', 'native_table_front', 'native_table_side'],
  native_farmland: ['native_dirt_base', 'native_dirt_base', 'native_farmland', 'native_dirt_base', 'native_dirt_base', 'native_dirt_base'],
  // 小麦：本轮只做本体（不生长）⇒ 固定用成熟档 wheat_7（用户裁定：只做方块本体）。
  // 8 阶段贴图已全部烘出，将来接随机 tick 时按 meta 选图即可。
  native_wheat: 'native_wheat_7',
  native_sapling_oak: 'native_sapling_oak',
  native_sapling_birch: 'native_sapling_birch',
  native_sapling_spruce: 'native_sapling_spruce',
  native_gravel: 'native_gravel',
  native_sandstone: ['native_sandstone', 'native_sandstone', 'native_sandstone_top', 'native_sandstone_bottom', 'native_sandstone', 'native_sandstone'],
  native_pumpkin: ['native_pumpkin_side', 'native_pumpkin_side', 'native_pumpkin_top', 'native_pumpkin_top', 'native_pumpkin_face', 'native_pumpkin_side'],
  native_jack_o_lantern: ['native_pumpkin_side', 'native_pumpkin_side', 'native_pumpkin_top', 'native_pumpkin_top', 'native_pumpkin_lit', 'native_pumpkin_side'],
  native_coal_ore: 'native_coal_ore',
  native_snow_layer: 'native_snow',
  native_brown_mushroom: 'native_brown_mushroom',
  native_log_spruce: ['native_log_spruce', 'native_log_spruce', 'native_log_spruce_top', 'native_log_spruce_top', 'native_log_spruce', 'native_log_spruce'],
  native_planks_spruce: 'native_planks_spruce',
  native_planks_birch: 'native_planks_birch',
  // 针叶云杉变体叶色（3 档，2026-11-29）—— 产物在 procedural/，由 `npm run gianttextures` 烘。
  // 与既有巨树叶同口径：指向重着色 + 孔洞压缩后的图，**不指源图**
  // （源图孔洞率 31%，直用会让叶面稀疏度与既有云杉叶不一致）。
  native_leaves_spruce_deep: 'procedural/native_leaves_spruce_deep',
  native_leaves_spruce_warm: 'procedural/native_leaves_spruce_warm',
  native_leaves_spruce_pale: 'procedural/native_leaves_spruce_pale',
  // 飞地植被三件套（2026-12-02）—— fern 是灰度源图故指**着色产物**（procedural/），
  // poppy/dandelion 本身彩色，copy 产物落在 assets/textures/ 根下（照 sand_side 口径）。
  native_fern: 'procedural/native_fern',
  native_poppy: 'native_poppy',
  native_dandelion: 'native_dandelion',
  // Wilden Den 塔身三材（2026-12-02）—— 四张源图均 16×16 彩色、零半透明，
  // 不需 GRASS_TINT（实测纯灰像素 0/256）⇒ 直接指根目录 copy 产物。
  mud: 'mud',
  coarse_dirt: 'coarse_dirt',
  // 原木：顶/底用端面图，四侧用侧面主图（同 birch_log / native_log_spruce 口径）。
  // 端面源图是 Ars 的 stripped_archwood_log_top（jar 里无 green 专属端面）。
  stripped_green_archwood_log: ['stripped_green_archwood_log', 'stripped_green_archwood_log', 'stripped_green_archwood_log_top', 'stripped_green_archwood_log_top', 'stripped_green_archwood_log', 'stripped_green_archwood_log'],
  // 栅栏（神秘祭坛，2026-12-02）：**复用既有 dark_planks tile**。
  // MC 原版栅栏就是采样对应木板贴图（fence_side/fence_post 模型均引 planks），
  // 且实测本仓 dark_planks.png 与上游 dark_oak_planks.png 逐字节相同 ⇒ 零新美术。
  dark_oak_fence: 'dark_planks',
  // 树篱迷宫（MineColonies hedgemaze，2026-12-03）—— spec §3.5 / §3.8。
  // ☠️ **零新美术**：两张 tile 都已在图集（实测顶面均色 Stone_Bricks [122,122,122] /
  //   Acacia_Planks [169,92,51]）。MC 原版 stone_brick_stairs 采样 stone_bricks 贴图，
  //   acacia_fence 采样 acacia_planks（fence_post/fence_side 模型均引 planks）。
  stone_brick_step: 'Stone_Bricks',
  acacia_fence: 'Acacia_Planks',
  // 烟花方块（2026-12-06 用户）：四周用 16×16 侧面源图，顶/底用从 300×300 等距图
  // **逆投影**提取的顶面（`tools/bake-firework-textures.mjs`）。
  // 面序 0:+X 1:-X 2:+Y 3:-Y 4:+Z 5:-Z。
  firework_block: ['firework_block_side', 'firework_block_side', 'firework_block_top',
    'firework_block_top', 'firework_block_side', 'firework_block_side'],
  // ---- 石砖角楼（MineColonies cornerguard，2026-12-07）----
  // 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)；
  //       贴图取 PrismarineJS/minecraft-assets 1.20.2（`npm run cornertextures`）。
  // ☠️ **零新美术的两项**：石砖墙/倒置台阶复用 `Stone_Bricks`
  //   （原版 `stone_brick_wall_post/_side` 的 `textures.wall = minecraft:block/stone_bricks`），
  //   且本仓 `stone_brick_step` 已是同一 tile。
  stone_brick_step_updown: 'Stone_Bricks',
  stone_brick_wall: 'Stone_Bricks',
  // 铁栏杆：独立贴图（4 根竖条 + 3 道横档）。
  iron_bars: 'iron_bars',
  // 深色橡树叶：走 cutout（与既有 14 个树叶族同口径）。
  dark_oak_leaves: 'dark_oak_leaves',
  // 海晶灯：动画条取第 0 帧。
  sea_lantern: 'sea_lantern',
  // 深色橡木门：几何 `door` 是 3/16 厚板贴 -X 侧 ⇒ **只有 ±X 两个大面是门面**，
  // 其余四面（薄边）配母材质 `dark_planks`（看不出门框图案，与深色橡木同色）。
  // ☠️ 上下两半各一张贴图，但本仓是单方块整门（不分上下半）⇒ 两个大面**都**用 `_bottom`
  //   （`dark_oak_door_top` 同样入库，烘焙时上下两格分别指派，见 bake-corner-guard.mjs）。
  dark_oak_door: ['dark_oak_door_bottom', 'dark_oak_door_bottom', 'dark_planks',
    'dark_planks', 'dark_planks', 'dark_planks'],
  // ---- 恶地陶土 7 色（Badlands clay bands，2026-12-08）----
  // 原版 7 张陶土都是**六面同一张**满块贴图（无顶/侧差异）⇒ 单字符串形式。
  // 贴图由 `npm run badlandsterracotta` 逐字节复制原版 16×16 源图入库。
  terracotta: 'terracotta',
  orange_terracotta: 'orange_terracotta',
  yellow_terracotta: 'yellow_terracotta',
  brown_terracotta: 'brown_terracotta',
  red_terracotta: 'red_terracotta',
  white_terracotta: 'white_terracotta',
  light_gray_terracotta: 'light_gray_terracotta',
  // ---- 末地城（End City，2026-12-16）----
  // purpur_pillar 是原版 cube_column：顶/底用 _top、四侧用 side（与 end_stone_pillar 同口径）。
  purpur_pillar: ['purpur_pillar', 'purpur_pillar', 'purpur_pillar_top', 'purpur_pillar_top', 'purpur_pillar', 'purpur_pillar'],
  // 台阶 / 半砖复用既有 `purpur_block` tile（源 6,601 格紫珀方块也是这个 tile）。
  purpur_step: 'purpur_block',
  purpur_step_updown: 'purpur_block',
  purpur_slab: 'purpur_block',
  purple_stained_glass_pane: 'purple_stained_glass',
  magenta_stained_glass: 'magenta_stained_glass',
  magenta_wool: 'magenta_wool',
  end_rod: 'end_rod',
  chorus_plant: 'chorus_plant',
  chorus_flower: 'chorus_flower',
  // ---- 宫殿（Palace，2026-12-16）----
  acacia_door: ['acacia_door_bottom', 'acacia_door_bottom', 'planks_birch', 'planks_birch', 'planks_birch', 'planks_birch'],
  acacia_trapdoor: 'acacia_trapdoor',
  amethyst_cluster: 'amethyst_cluster',
  birch_door: ['birch_door_bottom', 'birch_door_bottom', 'planks_birch', 'planks_birch', 'planks_birch', 'planks_birch'],
  birch_fence: 'planks_birch',
  birch_slab: 'planks_birch',
  birch_slab_updown: 'planks_birch',
  birch_step: 'planks_birch',
  birch_trapdoor: 'birch_trapdoor',
  black_concrete: 'black_concrete',
  black_stained_glass_pane: 'black_stained_glass',
  black_wool: 'black_wool',
  bookshelf: ['bookshelf', 'bookshelf', 'Oak_Planks', 'Oak_Planks', 'bookshelf', 'bookshelf'],
  brain_coral_fan: 'brain_coral_fan',
  brick_wall: 'Bricks',
  brown_carpet: 'brown_wool',
  brown_wool: 'brown_wool',
  bubble_coral_fan: 'bubble_coral_fan',
  budding_amethyst: 'budding_amethyst',
  chain: 'chain',
  cherry_fence: 'cherry_planks',
  cherry_planks: 'cherry_planks',
  cherry_slab: 'cherry_planks',
  cherry_step: 'cherry_planks',
  cherry_step_updown: 'cherry_planks',
  cherry_trapdoor: 'cherry_trapdoor',
  chiseled_quartz_block: ['chiseled_quartz_block', 'chiseled_quartz_block', 'chiseled_quartz_block_top', 'chiseled_quartz_block_top', 'chiseled_quartz_block', 'chiseled_quartz_block'],
  dead_brain_coral_fan: 'dead_brain_coral_fan',
  diorite_wall: 'diorite',
  fire_coral_fan: 'fire_coral_fan',
  flower_pot: 'flower_pot',
  glass_pane: 'Glass',
  horn_coral_fan: 'horn_coral_fan',
  iron_door: ['iron_door_bottom', 'iron_door_bottom', 'iron', 'iron', 'iron', 'iron'],
  iron_trapdoor: 'iron_trapdoor',
  jungle_door: ['jungle_door_bottom', 'jungle_door_bottom', 'planks_birch', 'planks_birch', 'planks_birch', 'planks_birch'],
  jungle_trapdoor: 'jungle_trapdoor',
  kelp: 'kelp',
  kelp_plant: 'kelp_plant',
  lantern: 'lantern',
  light_gray_stained_glass: 'light_gray_stained_glass',
  lilac: 'lilac_top',
  lime_carpet: 'lime_wool',
  lime_wool: 'lime_wool',
  oak_door: ['oak_door_bottom', 'oak_door_bottom', 'planks_birch', 'planks_birch', 'planks_birch', 'planks_birch'],
  pearlescent_froglight: ['pearlescent_froglight_side', 'pearlescent_froglight_side', 'pearlescent_froglight_top', 'pearlescent_froglight_top', 'pearlescent_froglight_side', 'pearlescent_froglight_side'],
  peony: 'peony_top',
  pink_carpet: 'Pink_Wool',
  pink_concrete: 'pink_concrete',
  pink_stained_glass: 'pink_stained_glass',
  pink_stained_glass_pane: 'pink_stained_glass',
  potted_azure_bluet: 'Azure_Bluet',
  potted_bamboo: 'bamboo_stalk',
  potted_blue_orchid: 'blue_orchid',
  potted_cherry_sapling: 'cherry_sapling',
  potted_flowering_azalea_bush: 'potted_flowering_azalea_bush_side',
  potted_red_tulip: 'red_tulip',
  quartz_pillar: ['quartz_pillar', 'quartz_pillar', 'quartz_pillar_top', 'quartz_pillar_top', 'quartz_pillar', 'quartz_pillar'],
  quartz_slab: ['quartz_block_side', 'quartz_block_side', 'quartz_block_top', 'quartz_block_top', 'quartz_block_side', 'quartz_block_side'],
  quartz_slab_updown: ['quartz_block_side', 'quartz_block_side', 'quartz_block_top', 'quartz_block_top', 'quartz_block_side', 'quartz_block_side'],
  quartz_step: ['quartz_block_side', 'quartz_block_side', 'quartz_block_top', 'quartz_block_top', 'quartz_block_side', 'quartz_block_side'],
  quartz_step_updown: ['quartz_block_side', 'quartz_block_side', 'quartz_block_top', 'quartz_block_top', 'quartz_block_side', 'quartz_block_side'],
  red_carpet: 'red_wool',
  rose_bush: 'rose_bush_top',
  sea_pickle: 'sea_pickle',
  seagrass: 'seagrass',
  smooth_quartz: 'quartz_block_bottom',
  smooth_quartz_slab: 'quartz_block_bottom',
  smooth_quartz_slab_updown: 'quartz_block_bottom',
  smooth_quartz_step: 'quartz_block_bottom',
  smooth_quartz_step_updown: 'quartz_block_bottom',
  spruce_door: ['spruce_door_bottom', 'spruce_door_bottom', 'native_planks_spruce', 'native_planks_spruce', 'native_planks_spruce', 'native_planks_spruce'],
  spruce_step: 'native_planks_spruce',
  spruce_step_updown: 'native_planks_spruce',
  spruce_trapdoor: 'spruce_trapdoor',
  stripped_cherry_log: ['stripped_cherry_log', 'stripped_cherry_log', 'stripped_cherry_log_top', 'stripped_cherry_log_top', 'stripped_cherry_log', 'stripped_cherry_log'],
  tinted_glass: 'tinted_glass',
  tube_coral: 'tube_coral',
  verdant_froglight: ['verdant_froglight_side', 'verdant_froglight_side', 'verdant_froglight_top', 'verdant_froglight_top', 'verdant_froglight_side', 'verdant_froglight_side'],
  white_carpet: 'white_wool',
  white_concrete: 'white_concrete',
  white_stained_glass_pane: 'white_stained_glass',
  white_wool: 'white_wool',

  // ---- 开关与引线（2026-12-16）----
  // 引线：单 tile 六面同名（模板 quad 用显式 `q.uv` 直接采合并图的中心线列）。
  // 开关（2026-12-16 用户第二轮修订：立体凸出的扳手把手，非贴图）：
  //   几何模板 `power_switch_off` / `power_switch_on` = 圆石立方体 + 斜置立体扳手
  //   （把手 quad 自带 `q.tile` 部件级贴图覆盖）。底座用 `Cobblestone`，六面同一张。
  power_wire: 'power_wire_off',
  power_wire_on: 'power_wire_on',
  power_switch: 'Cobblestone',
  power_switch_on: 'Cobblestone',
  // ---- 修仙山庄（Villa，2026-12-21）----
  andesite: 'andesite',
  tuff: 'tuff',
  polished_andesite: 'polished_andesite',
  deepslate_tiles: 'deepslate_tiles',
  polished_blackstone: 'polished_blackstone',
  moss_block: 'moss_block',
  deepslate_bricks: 'deepslate_bricks',
  chiseled_polished_blackstone: 'chiseled_polished_blackstone',
  chiseled_deepslate: 'chiseled_deepslate',
  stripped_dark_oak_log: ['stripped_dark_oak_log', 'stripped_dark_oak_log', 'stripped_dark_oak_log_top', 'stripped_dark_oak_log_top', 'stripped_dark_oak_log', 'stripped_dark_oak_log'],
  spruce_wood: ['spruce_log', 'spruce_log', 'spruce_log_top', 'spruce_log_top', 'spruce_log', 'spruce_log'],
  mossy_cobblestone: 'Mossy_Cobblestone',
  light_blue_stained_glass: 'light_blue_stained_glass',
  gray_stained_glass: 'gray_stained_glass',
  white_stained_glass: 'white_stained_glass',
  barrel: ['barrel_side', 'barrel_side', 'barrel_top', 'barrel_bottom', 'barrel_side', 'barrel_side'],
  smoker: ['smoker_side', 'smoker_side', 'smoker_top', 'smoker_bottom', 'smoker_front', 'smoker_side'],
  brewing_stand: 'brewing_stand',
  lectern: ['lectern_sides', 'lectern_sides', 'lectern_top', 'lectern_sides', 'lectern_front', 'lectern_base'],
  cartography_table: ['cartography_table_side2', 'cartography_table_side1', 'cartography_table_top', 'lectern_base', 'cartography_table_side3', 'cartography_table_side1'],
  target: ['target_side', 'target_side', 'target_top', 'target_side', 'target_side', 'target_side'],
  decorated_pot: 'flower_pot',
  water_cauldron: ['cauldron_side', 'cauldron_side', 'cauldron_top', 'cauldron_bottom', 'cauldron_side', 'cauldron_side'],
  bamboo: 'bamboo_stalk',
  fern: 'procedural/native_fern',
  azalea: 'azalea_leaves',
  flowering_azalea: 'flowering_azalea_leaves',
  blue_orchid: 'blue_orchid',
  potted_fern: 'procedural/native_fern',
  light_gray_stained_glass_pane: 'light_gray_stained_glass',
  deepslate_tile_step: 'deepslate_tiles',
  deepslate_tile_step_updown: 'deepslate_tiles',
  polished_blackstone_step: 'polished_blackstone',
  polished_blackstone_step_updown: 'polished_blackstone',
  dark_oak_step: 'dark_planks',
  dark_oak_step_updown: 'dark_planks',
  deepslate_brick_slab: 'deepslate_bricks',
  deepslate_brick_slab_updown: 'deepslate_bricks',
  deepslate_tile_slab: 'deepslate_tiles',
  spruce_slab_updown: 'native_planks_spruce',
  gray_carpet: 'gray_wool',
  light_gray_carpet: 'light_gray_wool',
  deepslate_brick_wall: 'deepslate_bricks',
  deepslate_tile_wall: 'deepslate_tiles',
  // 核弹（2026-12-22）：**只有 +Y（index 2）是 `nuke_top`**（钢灰法兰 + 红色引信盖），
  // 其余五面（四侧 + 底）都是 `nuke_side`（钢壳 + 黄黑警示带 + 辐射三叶标志）。
  // 贴图由 `npm run nuketextures` 程序化绘制；写入 atlas 靠 `npm run atlas`。
  nuke: ['nuke_side', 'nuke_side', 'nuke_top', 'nuke_side', 'nuke_side', 'nuke_side'],
};

/**
 * 获取方块某面的 tile 名。
 * @returns {string|null} tile 名；数组条目可为 null（该面不渲染）；未知方块返回 'stone' 兜底。
 */
export function getFaceTile(blockName, faceIdx) {
  const entry = FACES_DATA[blockName];
  if (!entry) return 'stone';
  if (typeof entry === 'string') return entry;
  return entry[faceIdx] ?? null;
}
