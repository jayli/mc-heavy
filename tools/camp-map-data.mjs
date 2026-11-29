// tools/camp-map-data.mjs — 沙漠兵营蓝图的映射表与占位块替换表（零 node: 依赖）
//
// **唯一权威**（红线 1）：`camp-classify.mjs`（纯函数，浏览器可 import）与
// `camp-fingerprint.mjs`（node 侧，把本表进指纹）都从这里读，不得各写一份。
//
// 覆盖范围：8 件蓝图实测普查出 **60 种源方块**（`--census` 可复现），逐项有落点。
// 映射目标全部是 P1 已声明的 212 项方块之一。
//
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)。

/**
 * 源方块名（**剥净 `minecraft:` 前缀**）→ 本仓方块名。
 *
 * ⚠️ **台阶 / 半砖 / 门 / 床 / 栏杆不走这张表**：它们的形状与朝向在 `Properties` 里，
 * 由 `classify` 的专门分支处理。
 * ⚠️ 未知名字**一律 throw**（在 classify 末尾），不许静默丢弃 ——
 * `makeColumnSetter` 对未注册名静默 return，那格变 air，**方块层面完全看不出是映射错了**。
 */
export const CAMP_BLOCK_MAP = Object.freeze({
  // ---- 同名直用（本仓已有）----
  cobblestone: 'cobblestone',
  stone: 'stone',
  stone_bricks: 'stone_bricks',
  oak_planks: 'oak_planks',
  torch: 'torch',
  wall_torch: 'wall_torch',
  ladder: 'ladder',
  coarse_dirt: 'coarse_dirt',
  iron_bars: 'iron_bars',
  barrel: 'barrel',
  chest: 'chest',
  oak_button: 'oak_button',
  oak_trapdoor: 'oak_trapdoor',
  pumpkin: 'pumpkin',
  crafting_table: 'crafting_table',
  polished_andesite: 'polished_andesite',
  target: 'target',
  dirt_path: 'dirt_path',
  campfire: 'campfire',
  furnace: 'furnace',
  oak_wall_sign: 'oak_wall_sign',
  oak_fence_gate: 'oak_fence_gate',
  dark_oak_fence_gate: 'dark_oak_fence_gate',
  // 城墙（实测 171 格）。⚠️ **本仓 `wall` 几何四向对称**（0.5×0.5 柱 + 压顶，
  // 四个 orient 的 x/z 跳度都是 0.5，用真实 mesher 量的）⇒ orient 对它零判别力，
  // 恒 0 即可，不进栏杆的邻居派生分支。但**映射本身必须有** ——
  // 漏了会让 171 格城墙全变空气（真实蓝图跑一次才抳到，单测的合成图拓不到）。
  stone_brick_wall: 'stone_brick_wall',
  cobblestone_wall: 'cobblestone_wall',
  // ---- 语义近邻（survey 的 RENAME 已有口径，不是新裁定）----
  diorite: 'stone_diorite',
  dark_oak_planks: 'dark_planks',
  oak_log: 'wood',
  dark_oak_log: 'dark_oak',
  hay_block: 'hay_bale',
});

/**
 * 台阶：源名 → `[正置目标, 倒置目标]`。
 *
 * ⚠️ **倒置目标一律用 `*_updown` 且不得是 `cobblestone_step_updown`**：
 * 后者是「上下颠倒 **+ 水平镜像**」（下半在 +X），与正置共用 facing→orient 表时
 * 会差一个镜像 ⇒ 朝向全错。`planks_step_updown` 只做上下颠倒（mesher.js STEP_BOXES 注释）。
 *
 * `oak_stairs` / `cobblestone_stairs` 本仓无同名方块，用既有通用木/石台阶承载
 * （P1 没为它们新建声明 —— 它们与 planks_step / cobblestone_step 几何贴图完全相同）。
 *
 * `domum_ornamentum:vanilla_stairs_compat` 是「原版台阶的替身」但**不带材质信息**
 * （实测 props 只有 half/facing/shape）⇒ 按宿主建筑主材还原：8 格全在灯塔里，
 * 灯塔已知材质是 stone_bricks 42 + cobblestone 120 ⇒ 取石砖台阶。
 */
export const CAMP_STAIR_MAP = Object.freeze({
  oak_stairs: Object.freeze(['planks_step', 'planks_step_updown']),
  cobblestone_stairs: Object.freeze(['cobblestone_step', 'planks_step_updown']),
  stone_brick_stairs: Object.freeze(['stone_brick_stairs', 'stone_brick_stairs_updown']),
  diorite_stairs: Object.freeze(['diorite_stairs', 'diorite_stairs_updown']),
  dark_oak_stairs: Object.freeze(['dark_oak_stairs', 'dark_oak_stairs_updown']),
  vanilla_stairs_compat: Object.freeze(['stone_brick_stairs', 'stone_brick_stairs_updown']),
});

/** 半砖：源名 → `[正置, 倒置]`（P1 已声明这三种） */
export const CAMP_SLAB_MAP = Object.freeze({
  oak_slab: Object.freeze(['oak_slab', 'oak_slab_updown']),
  stone_brick_slab: Object.freeze(['stone_brick_slab', 'stone_brick_slab_updown']),
  dark_oak_slab: Object.freeze(['dark_oak_slab', 'dark_oak_slab_updown']),
});

/** `type=double` 的半砖 → 整块（按材质就近，照 bake-medieval-ship 的 DOUBLE_SLAB_FULL） */
export const CAMP_DOUBLE_SLAB_FULL = Object.freeze({
  oak_slab: 'oak_planks',
  stone_brick_slab: 'stone_bricks',
  dark_oak_slab: 'dark_planks',
});

/**
 * `domum_ornamentum:*` → 本仓方块（**几何近似**，设计稿 §4.6 有意偏离）。
 *
 * 实测本期只 4 种、共 58 格（占非空气 0.5%）：
 *   · `panel` 48 格 —— **全在 cavern 三大件里（各 16 格）**，cavern 是石构风格
 *     ⇒ 用石砖半砖，不是 town 那份的 oak_slab。props 有 half ⇒ 按 half 分流。
 *   · `blockbarreldeco_onside` 1 格（灯塔）⇒ barrel
 *   · `double_crossed` 1 格（兵营）⇒ flower（交叉植被）
 *   · `vanilla_stairs_compat` 8 格走台阶分支（见 CAMP_STAIR_MAP）
 */
export const CAMP_DOMUM_MAP = Object.freeze({
  panel: Object.freeze(['stone_brick_slab', 'stone_brick_slab_updown']),
  blockbarreldeco_onside: 'barrel',
  double_crossed: 'flower',
});

/** 整批丢弃的命名空间：殖民地逻辑方块（hut 建造点 / 货架），本仓无对应概念 */
export const CAMP_DROP_NAMESPACES = Object.freeze(['minecolonies', 'multipiston']);

/** 整批丢弃的原版名字（结构工具方块，不是建筑内容） */
export const CAMP_DROP_NAMES = Object.freeze(['jigsaw', 'redstone_wire', 'structure_void', 'barrier']);

/**
 * 占位块替换表 —— **设计选择，不是上游事实**（设计稿 §4.4）。
 *
 * 上游 `blocksubstitution` 的最终材料由运行期建筑配置决定，**风格调色板不在仓库里**。
 * 分角色的判据来自实测暴露面数：
 *   · `blocksubstitution` 平均 0.75~1.26 个空气邻居 ⇒ **墙体 / 外壳**
 *   · `blocksolidsubstitution` 平均 0.12~0.46 ⇒ **地基 / 填充**（被埋在地下）
 *
 * ⚠️ **用户裁定「沙岩不要改色」** ⇒ 墙体保留灰石（stone_bricks），
 * 只有地基（solid）用新增 sandstone。营地与沙漠的边界靠台地铺地的雕花图案 + 高差。
 * ⚠️ **fluid 必须映 water 而不是丢弃**：灯塔基座 y0~y4 有 398 格 fluid（四角水池），
 * 丢掉会让基座变成一圈空洞。
 */
export const CAMP_SUBSTITUTION = Object.freeze({
  /** y ≤ CAMP_FLOOR_MAX_Y：地基 / 地板 */
  floor: 'cobblestone',
  /** 水平 ≥2 个非空气邻居：墙体 */
  wall: 'stone_bricks',
  /** 上方是 air：屋顶 / 顶沿 */
  roof: 'cobblestone',
  /** 兜底（同墙体） */
  fallback: 'stone_bricks',
  /** blocksolidsubstitution：沙漠地基用新增砂岩 */
  solid: 'sandstone',
  /** blockfluidsubstitution：流体占位 → 水 */
  fluid: 'water',
});

/** 地基判据的 y 上界（源蓝图坐标，含） */
export const CAMP_FLOOR_MAX_Y = 2;

/**
 * 需要按邻居连接派生 orient 的源方块后缀（栏杆 / 铁栏杆）。
 *
 * ⚠️ **`_wall` 不在此列**：实测本仓 `wall` 几何是四向对称（0.5×0.5 柱 + 压顶，
 * 四个 orient 的 x/z 跨度都是 0.5）⇒ orient 对它零判别力，恒 0 即可。
 * 而 `fence` / `bars` 是「沿 X 的一排」：orient 0/2 的 x 跨度 = 1，orient 1/3 的 z 跨度 = 1。
 */
export const CAMP_RAIL_SUFFIXES = Object.freeze(['_fence', '_fence_gate']);
/** 铁栏杆是单名不带后缀，单列 */
export const CAMP_RAIL_NAMES = Object.freeze(['iron_bars']);