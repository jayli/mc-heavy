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
  // ---- 沙漠兵营地带（Desert Camp，2026-11-29）----
  // 台阶/半砖/墙/栅栏在 MC 里**复用主材贴图**（实测 blocks_models.json）：
  //   stone_brick_wall_post → stone_bricks、oak_fence_post → oak_planks。
  // 所以本批 9 项**零新 PNG**，全用既有贴图。
  // 火把/栅栏复用 procedural/handrail 的木杆贴图（都是木色）。
  oak_fence: 'Oak_Planks',
  dark_oak_fence: 'dark_planks',
  stone_brick_wall: 'Stone_Bricks',
  cobblestone_wall: 'Cobblestone',
  iron_bars: 'iron',
  torch: 'procedural/handrail',
  wall_torch: 'procedural/handrail',
  oak_fence_gate: 'Oak_Planks',
  dark_oak_fence_gate: 'dark_planks',
  // ---- P1 Task 2：用 P0 烘焙的新贴图 ----
  // 门取下半图（单方块整门，不分上下半 ⇒ 只用一张，§4.6 有意偏离）。
  // 按钮/挂牌复用木板图（MC button 的 texture 键就是 oak_planks）。
  ladder: 'ladder',
  oak_door: 'oak_door_bottom',
  spruce_door: 'spruce_door_bottom',
  oak_trapdoor: 'oak_trapdoor',
  oak_button: 'Oak_Planks',
  campfire: 'campfire_log',
  oak_wall_sign: 'Oak_Planks',
  // ---- P1 Task 3：砂岩系与台阶半砖（27 项）----
  // 六面顺序 [+X,-X,+Y,-Y,+Z,-Z]，MC 模型实测：
  //   sandstone = cube_bottom_top（顶 top / 底 bottom / 侧 sandstone）
  //   cut/chiseled = cube_column（顶底 sandstone_top / 侧面各自图）
  //   smooth_sandstone = cube_all(sandstone_top)（**无独立 PNG**，MC 里它就是 top）
  sandstone: ['sandstone', 'sandstone', 'sandstone_top', 'sandstone_bottom', 'sandstone', 'sandstone'],
  cut_sandstone: ['cut_sandstone', 'cut_sandstone', 'sandstone_top', 'sandstone_top', 'cut_sandstone', 'cut_sandstone'],
  chiseled_sandstone: ['chiseled_sandstone', 'chiseled_sandstone', 'sandstone_top', 'sandstone_top', 'chiseled_sandstone', 'chiseled_sandstone'],
  smooth_sandstone: 'sandstone_top',
  // 台阶/半砖：六面同一张（照既有 cobblestone_step / end_stone_brick_slab 的写法）。
  // ⚠️ MC 的 sandstone_stairs 是 bottom=bottom/side=sandstone/top=top 三面异图，
  //    本仓台阶几何统一单图（既有口径，不为 5 种台阶破例）—— 有意偏离。
  sandstone_stairs: 'sandstone',
  sandstone_stairs_updown: 'sandstone',
  smooth_sandstone_stairs: 'sandstone_top',
  smooth_sandstone_stairs_updown: 'sandstone_top',
  stone_brick_stairs: 'Stone_Bricks',
  stone_brick_stairs_updown: 'Stone_Bricks',
  diorite_stairs: 'stone_diorite',
  diorite_stairs_updown: 'stone_diorite',
  dark_oak_stairs: 'dark_planks',
  dark_oak_stairs_updown: 'dark_planks',
  sandstone_slab: 'sandstone',
  sandstone_slab_updown: 'sandstone',
  cut_sandstone_slab: 'cut_sandstone',
  cut_sandstone_slab_updown: 'cut_sandstone',
  smooth_sandstone_slab: 'sandstone_top',
  smooth_sandstone_slab_updown: 'sandstone_top',
  stone_brick_slab: 'Stone_Bricks',
  stone_brick_slab_updown: 'Stone_Bricks',
  oak_slab: 'Oak_Planks',
  oak_slab_updown: 'Oak_Planks',
  dark_oak_slab: 'dark_planks',
  dark_oak_slab_updown: 'dark_planks',
  // MC template_wall_post 的 wall 键 = block/sandstone（**侧面**，不是 top）
  sandstone_wall: 'sandstone',
  // ---- P1 Task 4：整块杂项（10 项）----
  // 六面顺序 [+X,-X,+Y,-Y,+Z,-Z]，MC 模型实测：
  //   barrel = cube_bottom_top（顶 barrel_top / 底 barrel_bottom / 侧 barrel_side）
  //   furnace = orientable（正面 furnace_front 在 +Z）
  //   crafting_table = cube（顶 top / 底 oak_planks / 正面 front）
  //   pumpkin/target = cube_column（顶底同图）
  barrel: ['barrel_side', 'barrel_side', 'barrel_top', 'barrel_bottom', 'barrel_side', 'barrel_side'],
  furnace: ['furnace_side', 'furnace_side', 'furnace_top', 'furnace_top', 'furnace_front', 'furnace_side'],
  crafting_table: ['crafting_table_side', 'crafting_table_side', 'crafting_table_top', 'Oak_Planks', 'crafting_table_front', 'crafting_table_side'],
  target: ['target_side', 'target_side', 'target_top', 'target_top', 'target_side', 'target_side'],
  pumpkin: ['pumpkin_side', 'pumpkin_side', 'pumpkin_top', 'pumpkin_top', 'pumpkin_side', 'pumpkin_side'],
  coarse_dirt: 'coarse_dirt',
  // ⚠️ 近似映射：本仓 stone_andesite 是磨制安山岩的语义近邻（§7 未核边界）
  polished_andesite: 'stone_andesite',
  dirt_path: ['dirt_path_side', 'dirt_path_side', 'dirt_path_top', 'dirt', 'dirt_path_side', 'dirt_path_side'],
  gravel: 'gravel',
  // ⚠️ 近似映射：本仓无云杉木图，复用深色木板
  spruce_planks: 'dark_planks',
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
