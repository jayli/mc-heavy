// tools/palace-fingerprint.mjs — 宫殿烘焙的映射表、产物指标与输入指纹（唯一权威）
//
// 唯一权威（红线 1）：烘焙脚本 `bake-palace.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `end-city-fingerprint.mjs` / `corner-guard-fingerprint.mjs`
// 同一手法。
//
// 素材入库（`assets/palace/src/palace.schem`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ `src/**` 与浏览器单测绝不能 import 本文件 —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏。
// 运行期需要的纯数据在 `src/gen/structures/palace-data.js` 侧。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
// 梯子 facing→meta 的唯一权威在角楼那侧。
import { CORNER_GUARD_LADDER_FACING_TO_META } from './corner-guard-fingerprint.mjs';
// 连接位 → meta 移位量（与 mesher 的 FENCE_CONN 同口径）。
import { CORNER_GUARD_CONN_SHIFT } from './corner-guard-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const PALACE_SOURCE_DIR = path.join(ROOT, 'assets', 'palace', 'src');

/** 上游原件文件名（入库原件） */
export const PALACE_SOURCE_FILE = 'palace.schem';

/** 烘焙产物 */
export const PALACE_JSON = path.join(ROOT, 'assets', 'structures', 'palace.json');
export const PALACE_META = path.join(ROOT, 'assets', 'structures', 'palace.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const PALACE_VARIANTS = Object.freeze(['palace']);

/**
 * 本地坐标原点平移。
 *
 * 源内容 bbox（y≥2 非空气）x∈[0,49]（50 格）、z∈[0,69]（70 格）。
 * 取 x−24 → [−24,25]、z−34 → [−34,35]：以 bbox 中心为锚点（x 偶数不对称，照末地城口径）。
 */
export const PALACE_ORIGIN_X = 24;
export const PALACE_ORIGIN_Z = 34;

/** 本地坐标范围（产物内实际坐标；锚点 = 世界坐标加本地偏移） */
export const PALACE_LOCAL_MIN_X = -24;
export const PALACE_LOCAL_MAX_X = 25;
export const PALACE_LOCAL_MIN_Z = -34;
export const PALACE_LOCAL_MAX_Z = 35;

/** 占地半宽（两轴不同；与上面区间同源） */
export const PALACE_HALF_X = 25;
export const PALACE_HALF_Z = 35;

/**
 * 地板层：源取 y≥2（y=0~1 是泥土/草方块地台模板与少量地下机关，不引入）。
 * 归一化 `ny = 源y − 1` ⇒ 最低内容层 = 1。
 */
export const PALACE_FLOOR_ROW = 1;

/** 产物总高（归一化 y∈[1,17]） */
export const PALACE_HEIGHT = 17;

/**
 * 丢弃的源方块（方案 2，用户 2026-12-16 裁定）：红石机关 / 告示牌 / 旗帜 / 头颅 /
 * 蛋糕 / 蛋 / 竹子 / 蜡烛 / 隐形 light / 栅栏门。
 */
export const PALACE_DROP = Object.freeze([
  'redstone_wire', 'repeater', 'tripwire_hook', 'redstone_torch', 'redstone_block',
  'heavy_weighted_pressure_plate', 'birch_pressure_plate', 'bamboo_pressure_plate',
  'birch_button', 'bamboo_button', 'crimson_button', 'warped_button',
  'birch_wall_sign', 'birch_sign', 'mangrove_sign',
  'white_wall_banner', 'white_banner', 'black_banner', 'black_wall_banner',
  'red_wall_banner', 'brown_wall_banner', 'light_gray_wall_banner',
  'wither_skeleton_skull', 'cake', 'bamboo', 'turtle_egg', 'light',
  'white_candle', 'brown_candle', 'piston_head', 'birch_fence_gate', 'cherry_fence_gate',
]);

/**
 * 源方块 → 目标方块（单名直通 + 映射到既有方块；**不含**半砖/台阶/门/活板门/墙/栅栏/玻璃板，
 * 那几类读 Properties 算目标或 meta，在各自的 helper 里处理）。
 */
export const PALACE_BLOCK_MAP = Object.freeze({
  // ---- 既有方块直通 ----
  stone: 'stone', dirt: 'dirt', cobblestone: 'cobblestone', obsidian: 'obsidian',
  water: 'water', lava: 'lava', short_grass: 'short_grass', vine: 'vine', piston: 'piston',
  chest: 'chest', end_rod: 'end_rod', purple_stained_glass_pane: 'purple_stained_glass_pane',
  pink_wool: 'pink_wool', glowstone: 'glowstone', white_terracotta: 'white_terracotta',
  yellow_terracotta: 'yellow_terracotta', sea_lantern: 'sea_lantern',
  ochre_froglight: 'ochre_froglight', quartz_bricks: 'quartz_bricks', gold_block: 'gold_block',
  quartz_block: 'block_of_quartz',
  // ---- 映射到既有方块 ----
  grass_block: 'grass', iron_block: 'iron', diamond_block: 'diamond', emerald_block: 'emerald',
  glass: 'glass_block', cherry_leaves: 'giant_cherry_leaves',
  flowering_azalea_leaves: 'azalea_flowers', spruce_planks: 'native_planks_spruce',
  stripped_spruce_wood: 'native_log_spruce', stripped_birch_wood: 'birch_log',
  snow: 'native_snow_layer', diorite: 'stone_diorite', andesite: 'stone', granite: 'stone_diorite',
  barrel: 'native_planks_spruce', loom: 'planks', smoker: 'stone', blast_furnace: 'stone',
  furnace: 'stone', crafting_table: 'planks', cartography_table: 'planks',
  smithing_table: 'planks', fletching_table: 'planks', stonecutter: 'stone_diorite',
  grindstone: 'stone_diorite', anvil: 'iron', enchanting_table: 'obsidian',
  brewing_stand: 'iron', water_cauldron: 'iron', campfire: 'planks', soul_campfire: 'planks',
  note_block: 'planks', daylight_detector: 'block_of_quartz', redstone_lamp: 'glowstone',
  chiseled_bookshelf: 'bookshelf', netherite_block: 'obsidian',
  oxidized_copper_grate: 'oxidized_cut_copper', waxed_chiseled_copper: 'oxidized_cut_copper',
  lightning_rod: 'iron', pink_shulker_box: 'pink_wool', beacon: 'glowstone',
  ender_chest: 'chest', white_bed: 'white_wool', brown_bed: 'brown_wool',
  sticky_piston: 'piston', hopper: 'iron',
  dead_horn_coral: 'dead_brain_coral_fan', dead_bubble_coral: 'dead_brain_coral_fan',
  oak_trapdoor: 'spruce_trapdoor', bamboo_trapdoor: 'cherry_trapdoor',
  potted_torchflower: 'potted_red_tulip', potted_lily_of_the_valley: 'potted_azure_bluet',
  potted_orange_tulip: 'potted_red_tulip', potted_wither_rose: 'potted_red_tulip',
  potted_pink_tulip: 'potted_red_tulip', potted_allium: 'potted_blue_orchid',
  potted_cornflower: 'potted_blue_orchid', potted_oxeye_daisy: 'potted_azure_bluet',
  // ---- 宫殿新增方块（原样直通，83 个中的非状态类）----
  smooth_quartz: 'smooth_quartz', chiseled_quartz_block: 'chiseled_quartz_block',
  quartz_pillar: 'quartz_pillar', white_concrete: 'white_concrete', pink_concrete: 'pink_concrete',
  black_concrete: 'black_concrete', white_wool: 'white_wool', brown_wool: 'brown_wool',
  black_wool: 'black_wool', lime_wool: 'lime_wool', cherry_planks: 'cherry_planks',
  stripped_cherry_log: 'stripped_cherry_log', bookshelf: 'bookshelf',
  pearlescent_froglight: 'pearlescent_froglight', verdant_froglight: 'verdant_froglight',
  light_gray_stained_glass: 'light_gray_stained_glass', pink_stained_glass: 'pink_stained_glass',
  tinted_glass: 'tinted_glass', pink_stained_glass_pane: 'pink_stained_glass_pane',
  black_stained_glass_pane: 'black_stained_glass_pane', white_stained_glass_pane: 'white_stained_glass_pane',
  amethyst_cluster: 'amethyst_cluster', budding_amethyst: 'budding_amethyst',
  white_carpet: 'white_carpet', brown_carpet: 'brown_carpet', red_carpet: 'red_carpet',
  lime_carpet: 'lime_carpet', pink_carpet: 'pink_carpet',
  brain_coral_fan: 'brain_coral_fan', bubble_coral_fan: 'bubble_coral_fan',
  fire_coral_fan: 'fire_coral_fan', horn_coral_fan: 'horn_coral_fan',
  dead_brain_coral_fan: 'dead_brain_coral_fan', tube_coral: 'tube_coral',
  kelp: 'kelp', kelp_plant: 'kelp_plant', seagrass: 'seagrass', sea_pickle: 'sea_pickle',
  peony: 'peony', lilac: 'lilac', rose_bush: 'rose_bush',
  potted_flowering_azalea_bush: 'potted_flowering_azalea_bush',
  potted_blue_orchid: 'potted_blue_orchid', potted_azure_bluet: 'potted_azure_bluet',
  potted_red_tulip: 'potted_red_tulip', potted_cherry_sapling: 'potted_cherry_sapling',
  potted_bamboo: 'potted_bamboo', flower_pot: 'flower_pot',
  cherry_trapdoor: 'cherry_trapdoor', birch_trapdoor: 'birch_trapdoor',
  jungle_trapdoor: 'jungle_trapdoor', spruce_trapdoor: 'spruce_trapdoor',
  acacia_trapdoor: 'acacia_trapdoor', iron_trapdoor: 'iron_trapdoor',
  dark_oak_door: 'dark_oak_door',
  ladder: 'native_ladder',
});

/** 半砖族名 → { bottom, top, double } 目标 */
export const PALACE_SLAB_TARGETS = Object.freeze({
  smooth_quartz: { bottom: 'smooth_quartz_slab', top: 'smooth_quartz_slab_updown', double: 'smooth_quartz' },
  quartz: { bottom: 'quartz_slab', top: 'quartz_slab_updown', double: 'block_of_quartz' },
  cherry: { bottom: 'cherry_slab', top: null, double: 'cherry_planks' },
  birch: { bottom: 'birch_slab', top: 'birch_slab_updown', double: 'planks' },
  // 小木种半砖 → 桦木族（方案 2 口径）
  spruce: { bottom: 'birch_slab', top: 'birch_slab_updown', double: 'planks' },
  jungle: { bottom: 'birch_slab', top: 'birch_slab_updown', double: 'planks' },
  mangrove: { bottom: 'birch_slab', top: 'birch_slab_updown', double: 'planks' },
});

/** 台阶族名 → { bottom, top } 目标方块（half=bottom/top） */
export const PALACE_STAIR_TARGETS = Object.freeze({
  smooth_quartz: { bottom: 'smooth_quartz_step', top: 'smooth_quartz_step_updown' },
  quartz: { bottom: 'quartz_step', top: 'quartz_step_updown' },
  cherry: { bottom: 'cherry_step', top: 'cherry_step_updown' },
  birch: { bottom: 'birch_step', top: 'birch_step_updown' },
  spruce: { bottom: 'spruce_step', top: 'spruce_step_updown' },
  // 小木种台阶 → 樱桃木族（方案 2 口径）
  acacia: { bottom: 'cherry_step', top: 'cherry_step_updown' },
  jungle: { bottom: 'cherry_step', top: 'cherry_step_updown' },
  mangrove: { bottom: 'cherry_step', top: 'cherry_step_updown' },
  // 闪长岩台阶 → 既有 stone_diorite_step（不知上下，统一用 bottom 档）
  diorite: { bottom: 'stone_diorite_step', top: 'stone_diorite_step' },
});

/** 门族名 → 目标方块（源上下两半都映成同一个单方块整门） */
export const PALACE_DOOR_TARGETS = Object.freeze({
  spruce: 'spruce_door', acacia: 'acacia_door', birch: 'birch_door',
  iron: 'iron_door', oak: 'oak_door', jungle: 'jungle_door', dark_oak: 'dark_oak_door',
});

/** 墙族名 → 目标方块 */
export const PALACE_WALL_TARGETS = Object.freeze({
  brick: 'brick_wall', diorite: 'diorite_wall',
});

/** 栅栏族名 → 目标方块 */
export const PALACE_FENCE_TARGETS = Object.freeze({
  birch: 'birch_fence', cherry: 'cherry_fence',
});

/** 玻璃板源名 → 目标方块（含既有 purple） */
export const PALACE_PANE_TARGETS = Object.freeze({
  glass_pane: 'glass_pane',
  white_stained_glass_pane: 'white_stained_glass_pane',
  pink_stained_glass_pane: 'pink_stained_glass_pane',
  black_stained_glass_pane: 'black_stained_glass_pane',
  purple_stained_glass_pane: 'purple_stained_glass_pane',
});

/**
 * 箱子 facing → orient（chest 正面贴图在 face 4 (+Z = south)；meta 0 = south）。
 * 与台阶的 FACING_TO_ORIENT 不同（那是高侧方向表），单独一张表。
 */
export const PALACE_CHEST_FACING_TO_ORIENT = Object.freeze({
  south: 0, east: 1, north: 2, west: 3,
});

/** 门 facing → orient（与角楼 `doorMetaOf` 同表） */
export const PALACE_DOOR_FACING_TO_ORIENT = Object.freeze({
  west: 0, north: 1, east: 2, south: 3,
});

/** 连接掩码移位量（north=1<<2, east=1<<3, south=1<<4, west=1<<5） */
export const PALACE_CONN_SHIFT = CORNER_GUARD_CONN_SHIFT;

/**
 * 从 Properties 算连接掩码（墙的 low/tall / 栅栏与玻璃板的 true 都算连接）。
 * @param {Object|null} props
 * @returns {number} bit2~5
 */
export function connMaskOf(props) {
  if (!props) return 0;
  let m = 0;
  for (const [dir, shift] of Object.entries(PALACE_CONN_SHIFT)) {
    const v = props[dir];
    if (v === 'true' || v === 'low' || v === 'tall') m |= (1 << shift);
  }
  return m;
}

/**
 * 台阶元（half=top → 倒置方块，orient+(2) mod4；bottom → 正置方块，orient）。
 * @returns {{block:string, meta:number}}
 */
export function stairTargetOf(family, props) {
  const pair = PALACE_STAIR_TARGETS[family];
  if (!pair) throw new Error(`[宫殿] 台阶族未知：${family}`);
  const facing = props && props.facing;
  const orient = FACING_TO_ORIENT[facing];
  if (!Number.isInteger(orient)) throw new Error(`[宫殿] 台阶 facing 未知：「${facing ?? '(缺失)'}」`);
  const half = (props && props.half) || 'bottom';
  if (half === 'top') return { block: pair.top, meta: (orient + 2) % 4 };
  if (half === 'bottom') return { block: pair.bottom, meta: orient };
  throw new Error(`[宫殿] 台阶 half 未知：${half}`);
}

/**
 * 半砖元（type=bottom/top/double）。double → 整块；top → 倒置半砖（orient 0）。
 * @returns {{block:string, meta:number}}
 */
export function slabTargetOf(family, props) {
  const t = PALACE_SLAB_TARGETS[family];
  if (!t) throw new Error(`[宫殿] 半砖族未知：${family}`);
  const type = (props && props.type) || 'bottom';
  if (type === 'double') return { block: t.double, meta: 0 };
  if (type === 'bottom') return { block: t.bottom, meta: 0 };
  if (type === 'top') {
    if (!t.top) throw new Error(`[宫殿] 无 ${family} 倒置半砖目标（源里应无 top）`);
    return { block: t.top, meta: 0 };
  }
  throw new Error(`[宫殿] 半砖 type 未知：${type}`);
}

/**
 * 门元：facing → orient；上下两半都映成同一个整门方块。
 * @returns {{block:string, meta:number}}
 */
export function doorTargetOf(family, props) {
  const target = PALACE_DOOR_TARGETS[family];
  if (!target) throw new Error(`[宫殿] 门族未知：${family}`);
  const orient = PALACE_DOOR_FACING_TO_ORIENT[props && props.facing];
  if (!Number.isInteger(orient)) throw new Error(`[宫殿] 门 facing 未知：${(props && props.facing) ?? '(缺失)'}`);
  return { block: target, meta: orient };
}

/**
 * 活板门元：bit0~1 = orient（FACING_TO_ORIENT），bit2 = open，bit3 = half=top。
 * @returns {{block:string, meta:number}}
 */
export function trapdoorTargetOf(family, props) {
  const block = PALACE_BLOCK_MAP[`${family}_trapdoor`];
  if (!block) throw new Error(`[宫殿] 活板门族未知：${family}`);
  const facing = props && props.facing;
  const orient = FACING_TO_ORIENT[facing];
  if (!Number.isInteger(orient)) throw new Error(`[宫殿] 活板门 facing 未知：「${facing ?? '(缺失)'}」`);
  let meta = orient;
  if (props && props.open === 'true') meta |= 4;
  if (props && props.half === 'top') meta |= 8;
  return { block, meta };
}

/** 灯笼元：hanging=true → meta 1（挂顶），否则 meta 0（立地） */
export function lanternMetaOf(props) {
  return props && props.hanging === 'true' ? 1 : 0;
}

/** 锁链元：axis=y → 0；axis=x → 1（无 z 轴来源，遇到就 throw） */
export function chainMetaOf(props) {
  const axis = (props && props.axis) || 'y';
  if (axis === 'y') return 0;
  if (axis === 'x') return 1;
  throw new Error(`[宫殿] chain axis=${axis} 未处理（源应只有 x/y）`);
}

/** 梯子 facing → meta（唯一权威在角楼） */
export function ladderMetaOf(props) {
  const f = props && props.facing;
  const m = CORNER_GUARD_LADDER_FACING_TO_META[f];
  if (!Number.isInteger(m)) throw new Error(`[宫殿] 梯子 facing 未知：「${f ?? '(缺失)'}」`);
  return m;
}

/** 箱子 facing → orient */
export function chestMetaOf(props) {
  const f = props && props.facing;
  const o = PALACE_CHEST_FACING_TO_ORIENT[f];
  if (!Number.isInteger(o)) throw new Error(`[宫殿] 箱子 facing 未知：「${f ?? '(缺失)'}」`);
  return o;
}

/** 源方块名（去属性）集：用于判「是否全部已映射或丢弃」 */
export function classifySourceBlock(name, props) {
  if (PALACE_DROP.includes(name)) return null; // dropped
  if (name === 'lantern') return { block: 'lantern', meta: lanternMetaOf(props) };
  if (name === 'chain') return { block: 'chain', meta: chainMetaOf(props) };
  if (name === 'chest') return { block: 'chest', meta: chestMetaOf(props) };
  if (name === 'ladder') return { block: 'native_ladder', meta: ladderMetaOf(props) };
  if (/_slab$/.test(name)) return slabTargetOf(name.slice(0, -5), props);
  if (/_stairs$/.test(name)) return stairTargetOf(name.slice(0, -7), props);
  if (/_door$/.test(name)) return doorTargetOf(name.slice(0, -5), props);
  if (/_trapdoor$/.test(name)) return trapdoorTargetOf(name.slice(0, -9), props);
  if (/_wall$/.test(name)) {
    const t = PALACE_WALL_TARGETS[name.slice(0, -5)];
    if (!t) throw new Error(`[宫殿] 墙族未知：${name}`);
    return { block: t, meta: connMaskOf(props) };
  }
  if (/_fence$/.test(name)) {
    const t = PALACE_FENCE_TARGETS[name.slice(0, -6)];
    if (!t) throw new Error(`[宫殿] 栅栏族未知：${name}`);
    return { block: t, meta: connMaskOf(props) };
  }
  if (/_pane$/.test(name)) {
    const t = PALACE_PANE_TARGETS[name];
    if (!t) throw new Error(`[宫殿] 玻璃板未映射：${name}`);
    return { block: t, meta: connMaskOf(props) };
  }
  const t = PALACE_BLOCK_MAP[name];
  if (!t) throw new Error(`[宫殿] 未映射的源方块：${name}`);
  return { block: t, meta: 0 };
}

/** 冻结产物指标（**全部实测**，来自 `node tools/bake-palace.mjs --census`） */
export const PALACE_METRICS = Object.freeze({
  palace: Object.freeze({
    containerSize: Object.freeze([53, 31, 78]),
    width: 50, height: 17, depth: 70,
    contentCells: 20417,
    columns: 2704,
    paletteSize: 121,
    droppedCells: 217,
    floorRow: 1,
    targetCounts: Object.freeze({ "short_grass": 16, "grass": 47, "dirt": 2, "smooth_quartz": 5650, "quartz_pillar": 310, "brick_wall": 1747, "white_concrete": 3231, "white_carpet": 402, "ochre_froglight": 50, "pearlescent_froglight": 30, "brown_wool": 8, "block_of_quartz": 250, "yellow_terracotta": 305, "sea_lantern": 216, "smooth_quartz_step": 94, "smooth_quartz_slab": 1999, "piston": 11, "quartz_slab": 14, "birch_fence": 163, "stripped_cherry_log": 50, "cherry_planks": 137, "native_snow_layer": 4, "budding_amethyst": 10, "cherry_slab": 22, "iron_door": 4, "birch_trapdoor": 59, "verdant_froglight": 25, "bookshelf": 147, "brown_carpet": 602, "dark_oak_door": 6, "obsidian": 11, "birch_slab_updown": 101, "cherry_step": 16, "spruce_door": 16, "spruce_trapdoor": 45, "planks": 24, "native_planks_spruce": 15, "quartz_slab_updown": 2, "birch_door": 4, "end_rod": 62, "quartz_bricks": 206, "jungle_door": 2, "native_log_spruce": 2, "smooth_quartz_step_updown": 103, "cherry_fence": 35, "cherry_step_updown": 4, "white_stained_glass_pane": 58, "pink_carpet": 8, "pink_concrete": 18, "amethyst_cluster": 33, "iron": 102, "sea_pickle": 8, "potted_cherry_sapling": 3, "smooth_quartz_slab_updown": 1532, "red_carpet": 44, "jungle_trapdoor": 56, "glass_block": 82, "brain_coral_fan": 6, "seagrass": 6, "kelp_plant": 30, "bubble_coral_fan": 4, "horn_coral_fan": 3, "tube_coral": 5, "fire_coral_fan": 5, "chest": 89, "potted_red_tulip": 9, "stone": 12, "birch_log": 3, "stone_diorite": 8, "tinted_glass": 17, "acacia_trapdoor": 11, "oxidized_cut_copper": 8, "black_wool": 15, "lime_wool": 7, "acacia_door": 6, "spruce_step": 4, "glass_pane": 115, "lantern": 71, "spruce_step_updown": 7, "black_stained_glass_pane": 2, "potted_flowering_azalea_bush": 9, "potted_blue_orchid": 9, "iron_trapdoor": 12, "chain": 27, "purple_stained_glass_pane": 14, "pink_stained_glass_pane": 10, "giant_cherry_leaves": 18, "diorite_wall": 8, "black_concrete": 8, "water": 92, "diamond": 17, "quartz_step_updown": 41, "kelp": 11, "potted_azure_bluet": 8, "gold_block": 14, "lime_carpet": 15, "dead_brain_coral_fan": 13, "chiseled_quartz_block": 491, "birch_slab": 80, "flower_pot": 2, "potted_bamboo": 1, "cherry_trapdoor": 62, "glowstone": 14, "quartz_step": 73, "pink_stained_glass": 48, "native_ladder": 2, "cobblestone": 21, "lava": 3, "white_wool": 15, "birch_step": 19, "vine": 51, "peony": 6, "lilac": 6, "rose_bush": 8, "emerald": 30, "white_terracotta": 346, "oak_door": 4, "stone_diorite_step": 2, "azalea_flowers": 78, "pink_wool": 1, "light_gray_stained_glass": 82 }),
    stairOrientCounts: Object.freeze({ "0": 61, "1": 56, "2": 53, "3": 38 }),
    stairUpdownOrientCounts: Object.freeze({ "0": 44, "1": 41, "2": 36, "3": 34 }),
    paneMaskCounts: Object.freeze({ "0": 14, "1": 2, "2": 3, "4": 3, "5": 96, "8": 3, "10": 75, "13": 2, "14": 1 }),
    wallMaskCounts: Object.freeze({ "0": 6, "2": 2, "6": 1, "7": 1, "11": 4, "13": 6, "14": 2, "15": 1733 }),
    fenceMaskCounts: Object.freeze({ "0": 35, "1": 6, "2": 8, "3": 3, "4": 5, "5": 55, "6": 5, "8": 2, "9": 3, "10": 67, "11": 2, "12": 3, "14": 2, "15": 2 }),
    trapdoorMetaCounts: Object.freeze({ "0": 13, "1": 12, "2": 2, "3": 49, "4": 30, "5": 20, "6": 21, "7": 19, "8": 23, "9": 8, "10": 5, "11": 20, "12": 6, "13": 4, "14": 7, "15": 6 }),
    lanternMetaCounts: Object.freeze({ "0": 22, "1": 49 }),
    chainMetaCounts: Object.freeze({ "0": 25, "1": 2 }),
    chestOrientCounts: Object.freeze({ "0": 19, "1": 9, "2": 56, "3": 5 }),
    doorOrientCounts: Object.freeze({ "0": 20, "2": 14, "3": 8 }),
    colMinNyHist: Object.freeze({ "1": 2600, "2": 11, "3": 1, "4": 15, "5": 64, "6": 3, "10": 2, "11": 8 }),
    stairSamples: Object.freeze([
      Object.freeze({ x: -5, y: 1, z: -24, block: 'smooth_quartz_step', meta: 2 }),
      Object.freeze({ x: -2, y: 1, z: -15, block: 'smooth_quartz_step', meta: 3 }),
      Object.freeze({ x: -2, y: 1, z: -14, block: 'smooth_quartz_step', meta: 0 }),
      Object.freeze({ x: -2, y: 1, z: -13, block: 'smooth_quartz_step', meta: 1 }),
      Object.freeze({ x: 3, y: 2, z: -28, block: 'cherry_step', meta: 2 }),
      Object.freeze({ x: 18, y: 2, z: -23, block: 'cherry_step', meta: 3 }),
      Object.freeze({ x: 18, y: 2, z: -20, block: 'cherry_step', meta: 1 }),
      Object.freeze({ x: -4, y: 2, z: -18, block: 'smooth_quartz_step_updown', meta: 0 }),
    ]),
    trapdoorSamples: Object.freeze([
      Object.freeze({ x: 24, y: 1, z: 0, block: 'birch_trapdoor', meta: 9 }),
      Object.freeze({ x: 24, y: 1, z: 1, block: 'birch_trapdoor', meta: 11 }),
      Object.freeze({ x: 18, y: 2, z: -28, block: 'spruce_trapdoor', meta: 4 }),
      Object.freeze({ x: -2, y: 2, z: -3, block: 'jungle_trapdoor', meta: 15 }),
      Object.freeze({ x: -3, y: 2, z: -2, block: 'jungle_trapdoor', meta: 12 }),
      Object.freeze({ x: 0, y: 2, z: -2, block: 'jungle_trapdoor', meta: 14 }),
      Object.freeze({ x: -2, y: 2, z: 2, block: 'jungle_trapdoor', meta: 13 }),
      Object.freeze({ x: 2, y: 2, z: 10, block: 'birch_trapdoor', meta: 5 }),
    ]),
  }),
});

/**
 * 输入指纹：原件 sha256 + 参数 sha256。
 */
export function palaceInputFingerprint() {
  const src = path.join(PALACE_SOURCE_DIR, PALACE_SOURCE_FILE);
  if (!fs.existsSync(src)) {
    throw new Error(`[宫殿] 烘焙输入缺失：${path.relative(ROOT, src)}（入库原件缺失 = 仓库损坏）`);
  }
  const sourceSha256 = createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      PALACE_SOURCE_FILE,
      PALACE_ORIGIN_X, PALACE_ORIGIN_Z,
      PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X, PALACE_LOCAL_MIN_Z, PALACE_LOCAL_MAX_Z,
      PALACE_HALF_X, PALACE_HALF_Z,
      PALACE_FLOOR_ROW, PALACE_HEIGHT,
      PALACE_DROP, PALACE_BLOCK_MAP, PALACE_SLAB_TARGETS, PALACE_STAIR_TARGETS,
      PALACE_DOOR_TARGETS, PALACE_WALL_TARGETS, PALACE_FENCE_TARGETS, PALACE_PANE_TARGETS,
      PALACE_CHEST_FACING_TO_ORIENT, PALACE_DOOR_FACING_TO_ORIENT, PALACE_CONN_SHIFT,
      PALACE_METRICS,
      FACING_TO_ORIENT, CORNER_GUARD_LADDER_FACING_TO_META,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: '用户提供：宫殿.schem（Sponge Schematic v3 / MC 1.21.1 DataVersion 3955）',
  };
}
