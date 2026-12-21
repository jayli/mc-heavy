// tools/xiuxian-fingerprint.mjs — 修仙山庄烘焙的映射表、产物指标与输入指纹（唯一权威）
//
// 唯一权威（红线 1）：烘焙脚本 `bake-xiuxian.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `palace-fingerprint.mjs` / `end-city-fingerprint.mjs`
// 同一手法。
//
// 素材入库（`assets/xiuxian/src/xiuxian.schem`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ `src/**` 与浏览器单测绝不能 import 本文件 —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏。
// 运行期需要的纯数据在 `src/gen/structures/xiuxian-data.js` 侧。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
// 连接位 → meta 移位量（与 mesher 的 FENCE_CONN 同口径）。
import { CORNER_GUARD_CONN_SHIFT } from './corner-guard-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const XIUXIAN_SOURCE_DIR = path.join(ROOT, 'assets', 'xiuxian', 'src');

/** 上游原件文件名（入库原件） */
export const XIUXIAN_SOURCE_FILE = 'xiuxian.schem';

/**
 * 用户修复叠加层（入库，与 .schem 同地位；同末地城 `user-fix.json` / 中世纪船 `user-fix-o0.json` 先例）。
 *
 * 2026-12-21 用户进度包 `mc-heavy-progress-9364676-2026-12-21T02-31-50.json`（seed 9364676）
 * 重装了天桥附近的两格宽门（本地 x=-1/0、y=53/54、z=-21，共 4 格：原 dark_oak_door meta 3
 * → spruce_door）。坐标空间 = 烘焙产物 xiuxian.json 的归一化本地坐标（y 最低层 = 1）。
 */
export const XIUXIAN_USER_FIX_FILE = 'user-fix.json';
export const XIUXIAN_USER_FIX_PATH = path.join(XIUXIAN_SOURCE_DIR, XIUXIAN_USER_FIX_FILE);

/** 读取用户修复叠加层（缺失/形状错直接 throw，不静默烘出未修复的山庄） */
export function readXiuxianUserFix() {
  if (!fs.existsSync(XIUXIAN_USER_FIX_PATH)) {
    throw new Error(`[修仙山庄] 用户修复叠加层缺失：${path.relative(ROOT, XIUXIAN_USER_FIX_PATH)}（入库，缺失 = 烘出未修复的山庄）`);
  }
  const data = JSON.parse(fs.readFileSync(XIUXIAN_USER_FIX_PATH, 'utf8'));
  if (!Array.isArray(data.set) || !Array.isArray(data.remove)) {
    throw new Error('[修仙山庄] 用户修复叠加层形状错（需 set / remove 两个数组）');
  }
  return { set: data.set, remove: data.remove };
}

/** 烘焙产物 */
export const XIUXIAN_JSON = path.join(ROOT, 'assets', 'structures', 'xiuxian.json');
export const XIUXIAN_META = path.join(ROOT, 'assets', 'structures', 'xiuxian.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const XIUXIAN_VARIANTS = Object.freeze(['xiuxian']);

/**
 * 本地坐标原点平移。
 *
 * 源内容 bbox（y≥2 非空气）x∈[1,183]（183 格，奇数）、z∈[1,187]（187 格，奇数）。
 * 取 x−92 → [−91,91]、z−94 → [−93,93]：以 bbox 中心为锚点（奇数宽对称，照树篱迷宫口径）。
 */
export const XIUXIAN_ORIGIN_X = 92;
export const XIUXIAN_ORIGIN_Z = 94;

/** 本地坐标范围（产物内实际坐标；锚点 = 世界坐标加本地偏移） */
export const XIUXIAN_LOCAL_MIN_X = -91;
export const XIUXIAN_LOCAL_MAX_X = 91;
export const XIUXIAN_LOCAL_MIN_Z = -93;
export const XIUXIAN_LOCAL_MAX_Z = 93;

/** 占地半宽（两轴不同；与上面区间同源） */
export const XIUXIAN_HALF_X = 91;
export const XIUXIAN_HALF_Z = 93;

/**
 * 地板层：源取 y≥2（y=0~1 是 195×193 水平模板地台 + 草/土，不是建筑本体，不引入）。
 * 归一化 `ny = 源y − 1` ⇒ 最低内容层 = 1。
 */
export const XIUXIAN_FLOOR_ROW = 1;

/** 产物总高（归一化 y∈[1,153]） */
export const XIUXIAN_HEIGHT = 153;

/**
 * 丢弃的源方块（修仙山庄方案：丢弃清单为空 —— 74 个源名全部按方案写入/映射）。
 * 保留空数组以便与宫殿口径一致（`classifySourceBlock` 有 DROP 分支）。
 */
export const XIUXIAN_DROP = Object.freeze([]);

/**
 * 源方块名 → 目标方块名（plain box 类，无朝向）。
 * 既有可复用 19 / 映射 10 / 新增 ~36 均在 §2.2 表内。
 */
export const XIUXIAN_BLOCK_MAP = Object.freeze({
  // ---- 新增（末尾追加，2026-12-21）----
  andesite: 'andesite',
  tuff: 'tuff',
  polished_andesite: 'polished_andesite',
  deepslate_tiles: 'deepslate_tiles',
  polished_blackstone: 'polished_blackstone',
  moss_block: 'moss_block',
  deepslate_bricks: 'deepslate_bricks',
  chiseled_polished_blackstone: 'chiseled_polished_blackstone',
  chiseled_deepslate: 'chiseled_deepslate',
  light_blue_stained_glass: 'light_blue_stained_glass',
  gray_stained_glass: 'gray_stained_glass',
  white_stained_glass: 'white_stained_glass',
  stripped_dark_oak_log: 'stripped_dark_oak_log',
  spruce_wood: 'spruce_wood',
  mossy_cobblestone: 'mossy_cobblestone',
  bamboo: 'bamboo',
  barrel: 'barrel',
  smoker: 'smoker',
  brewing_stand: 'brewing_stand',
  lectern: 'lectern',
  cartography_table: 'cartography_table',
  target: 'target',
  decorated_pot: 'decorated_pot',
  water_cauldron: 'water_cauldron',
  fern: 'fern',
  azalea: 'azalea',
  flowering_azalea: 'flowering_azalea',
  blue_orchid: 'blue_orchid',
  potted_fern: 'potted_fern',
  // ---- 复用既有 ----
  stone: 'stone',
  stone_bricks: 'stone_bricks',
  smooth_stone: 'smooth_stone',
  white_concrete: 'white_concrete',
  cobblestone: 'cobblestone',
  chiseled_stone_bricks: 'chiseled_stone_bricks',
  smooth_quartz: 'smooth_quartz',
  chiseled_quartz_block: 'chiseled_quartz_block',
  bookshelf: 'bookshelf',
  chest: 'chest',
  end_rod: 'end_rod',
  oxeye_daisy: 'oxeye_daisy',
  azure_bluet: 'azure_bluet',
  clay: 'clay',
  iron_bars: 'iron_bars',
  water: 'water',
  // ---- 映射到既有 ----
  dark_oak_planks: 'dark_planks',
  spruce_planks: 'native_planks_spruce',
  spruce_log: 'native_log_spruce',
  spruce_leaves: 'native_leaves_spruce_warm',
  oak_leaves: 'leaves',
  oak_log: 'native_log_spruce',
  grass_block: 'grass',
  quartz_block: 'block_of_quartz',
  lily_pad: 'lilypad',
  // ---- 地毯（新增）----
  gray_carpet: 'gray_carpet',
  light_gray_carpet: 'light_gray_carpet',
});

/** 半砖族名 → { bottom, top, double } 目标 */
export const XIUXIAN_SLAB_TARGETS = Object.freeze({
  deepslate_brick: { bottom: 'deepslate_brick_slab', top: 'deepslate_brick_slab_updown', double: 'deepslate_bricks' },
  deepslate_tile: { bottom: 'deepslate_tile_slab', top: null, double: 'deepslate_tiles' },
  // 源里 spruce_slab 14 格全是 top ⇒ 只需 updown（无 bottom 档）
  spruce: { bottom: null, top: 'spruce_slab_updown', double: 'native_planks_spruce' },
});

/** 台阶族名 → { bottom, top } 目标方块（half=bottom/top） */
export const XIUXIAN_STAIR_TARGETS = Object.freeze({
  stone_brick: { bottom: 'stone_brick_step', top: 'stone_brick_step_updown' },
  deepslate_tile: { bottom: 'deepslate_tile_step', top: 'deepslate_tile_step_updown' },
  polished_blackstone: { bottom: 'polished_blackstone_step', top: 'polished_blackstone_step_updown' },
  dark_oak: { bottom: 'dark_oak_step', top: 'dark_oak_step_updown' },
  spruce: { bottom: 'spruce_step', top: 'spruce_step_updown' },
});

/** 门族名 → 目标方块（源上下两半都映成同一个单方块整门） */
export const XIUXIAN_DOOR_TARGETS = Object.freeze({
  dark_oak: 'dark_oak_door',
});

/** 墙族名 → 目标方块 */
export const XIUXIAN_WALL_TARGETS = Object.freeze({
  stone_brick: 'stone_brick_wall',
  deepslate_brick: 'deepslate_brick_wall',
  deepslate_tile: 'deepslate_tile_wall',
});

/** 栅栏族名 → 目标方块 */
export const XIUXIAN_FENCE_TARGETS = Object.freeze({
  dark_oak: 'dark_oak_fence',
});

/** 玻璃板源名 → 目标方块（含既有 iron_bars） */
export const XIUXIAN_PANE_TARGETS = Object.freeze({
  light_gray_stained_glass_pane: 'light_gray_stained_glass_pane',
  iron_bars: 'iron_bars',
});

/** 床族名 → { head, foot }（head/foot 各映成 bed_head / bed_tail，meta 0） */
export const XIUXIAN_BED_TARGETS = Object.freeze({
  light_gray: { head: 'bed_head', foot: 'bed_tail' },
  gray: { head: 'bed_head', foot: 'bed_tail' },
});

/** 连接掩码移位量（north=1<<2, east=1<<3, south=1<<4, west=1<<5） */
export const XIUXIAN_CONN_SHIFT = CORNER_GUARD_CONN_SHIFT;

/**
 * 从 Properties 算连接掩码（墙的 low/tall / 栅栏与玻璃板的 true 都算连接）。
 * @param {Object|null} props
 * @returns {number} bit2~5
 */
export function connMaskOf(props) {
  if (!props) return 0;
  let m = 0;
  for (const [dir, shift] of Object.entries(XIUXIAN_CONN_SHIFT)) {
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
  const pair = XIUXIAN_STAIR_TARGETS[family];
  if (!pair) throw new Error(`[修仙山庄] 台阶族未知：${family}`);
  const facing = props && props.facing;
  const orient = FACING_TO_ORIENT[facing];
  if (!Number.isInteger(orient)) throw new Error(`[修仙山庄] 台阶 facing 未知：「${facing ?? '(缺失)'}」`);
  const half = (props && props.half) || 'bottom';
  if (half === 'top') return { block: pair.top, meta: (orient + 2) % 4 };
  if (half === 'bottom') return { block: pair.bottom, meta: orient };
  throw new Error(`[修仙山庄] 台阶 half 未知：${half}`);
}

/**
 * 半砖元（type=bottom/top/double）。double → 整块；top → 倒置半砖（orient 0）。
 * @returns {{block:string, meta:number}}
 */
export function slabTargetOf(family, props) {
  const t = XIUXIAN_SLAB_TARGETS[family];
  if (!t) throw new Error(`[修仙山庄] 半砖族未知：${family}`);
  const type = (props && props.type) || 'bottom';
  if (type === 'double') return { block: t.double, meta: 0 };
  if (type === 'bottom') {
    if (!t.bottom) throw new Error(`[修仙山庄] 无 ${family} 正置半砖目标（源里应无 bottom）`);
    return { block: t.bottom, meta: 0 };
  }
  if (type === 'top') {
    if (!t.top) throw new Error(`[修仙山庄] 无 ${family} 倒置半砖目标（源里应无 top）`);
    return { block: t.top, meta: 0 };
  }
  throw new Error(`[修仙山庄] 半砖 type 未知：${type}`);
}

/**
 * 门元：facing → orient；上下两半都映成同一个整门方块。
 * @returns {{block:string, meta:number}}
 */
export function doorTargetOf(family, props) {
  const target = XIUXIAN_DOOR_TARGETS[family];
  if (!target) throw new Error(`[修仙山庄] 门族未知：${family}`);
  const orient = XIUXIAN_DOOR_FACING_TO_ORIENT[props && props.facing];
  if (!Number.isInteger(orient)) throw new Error(`[修仙山庄] 门 facing 未知：${(props && props.facing) ?? '(缺失)'}`);
  return { block: target, meta: orient };
}

/** 门 facing → orient（与角楼 `doorMetaOf` 同表） */
export const XIUXIAN_DOOR_FACING_TO_ORIENT = Object.freeze({
  west: 0, north: 1, east: 2, south: 3,
});

/** 灯笼元：hanging=true → meta 1（挂顶），否则 meta 0（立地） */
export function lanternMetaOf(props) {
  return props && props.hanging === 'true' ? 1 : 0;
}

/**
 * 锁链元：axis=y → 0（竖向链）；axis=x → 1（chain_x）；axis=z → 2（chain_z，2026-12-21 天桥修）。
 * 源里 chain 是 axis=x(114) 与 axis=z(28)，没有 axis=y。
 */
export function chainMetaOf(props) {
  const axis = (props && props.axis) || 'y';
  if (axis === 'y') return 0;
  if (axis === 'x') return 1;   // TEMPLATES.chain_x（沿 X 横穿）
  if (axis === 'z') return 2;   // TEMPLATES.chain_z（沿 Z 横穿，2026-12-21 修仙天桥修）
  throw new Error(`[修仙山庄] chain axis=${axis} 未处理`);
}

/** 床元：head → bed_head，foot → bed_tail（meta 0） */
export function bedTargetOf(family, props) {
  const t = XIUXIAN_BED_TARGETS[family];
  if (!t) throw new Error(`[修仙山庄] 床族未知：${family}`);
  const part = props && props.part;
  if (part === 'head') return { block: t.head, meta: 0 };
  if (part === 'foot') return { block: t.foot, meta: 0 };
  throw new Error(`[修仙山庄] 床 part 未知：${part ?? '(缺失)'}`);
}

/** 源方块名（去属性）集：用于判「是否全部已映射或丢弃」 */
export function classifySourceBlock(name, props) {
  if (XIUXIAN_DROP.includes(name)) return null;
  if (name === 'lantern') return { block: 'lantern', meta: lanternMetaOf(props) };
  if (name === 'chain') return { block: 'chain', meta: chainMetaOf(props) };
  if (name === 'ladder') return { block: 'native_ladder', meta: 0 };
  if (/_bed$/.test(name)) return bedTargetOf(name.slice(0, -4), props);
  if (/_slab$/.test(name)) return slabTargetOf(name.slice(0, -5), props);
  if (/_stairs$/.test(name)) return stairTargetOf(name.slice(0, -7), props);
  if (/_door$/.test(name)) return doorTargetOf(name.slice(0, -5), props);
  if (/_wall$/.test(name)) {
    const t = XIUXIAN_WALL_TARGETS[name.slice(0, -5)];
    if (!t) throw new Error(`[修仙山庄] 墙族未知：${name}`);
    return { block: t, meta: connMaskOf(props) };
  }
  if (/_fence$/.test(name)) {
    const t = XIUXIAN_FENCE_TARGETS[name.slice(0, -6)];
    if (!t) throw new Error(`[修仙山庄] 栅栏族未知：${name}`);
    return { block: t, meta: connMaskOf(props) };
  }
  if (/_pane$/.test(name) || name === 'iron_bars') {
    const t = XIUXIAN_PANE_TARGETS[name];
    if (!t) throw new Error(`[修仙山庄] 玻璃板未映射：${name}`);
    return { block: t, meta: connMaskOf(props) };
  }
  const t = XIUXIAN_BLOCK_MAP[name];
  if (!t) throw new Error(`[修仙山庄] 未映射的源方块：${name}`);
  return { block: t, meta: 0 };
}

/**
 * 冻结产物指标（**全部实测**，来自 `node tools/bake-xiuxian.mjs --census`）。
 * 首次烘焙时留空对象 —— `--census` 打印实测值后填入（同 palace 流程）。
 */
export const XIUXIAN_METRICS = Object.freeze({
  xiuxian: Object.freeze({"containerSize":[195,160,193],"width":183,"height":153,"depth":187,"contentCells":1326425,"columns":30040,"paletteSize":76,"droppedCells":0,"floorRow":1,"targetCounts":{"grass":2863,"stone":729444,"andesite":363746,"tuff":148302,"cobblestone":2506,"moss_block":3353,"mossy_cobblestone":6431,"polished_andesite":9540,"water":91,"leaves":792,"spruce_wood":44,"native_log_spruce":263,"native_leaves_spruce_warm":7137,"stone_brick_step":954,"chiseled_stone_bricks":323,"gray_stained_glass":143,"light_blue_stained_glass":211,"lilypad":5,"stone_brick_wall":740,"lantern":244,"white_stained_glass":21,"stone_bricks":8030,"clay":133,"stripped_dark_oak_log":112,"smooth_stone":4816,"native_planks_spruce":6736,"dark_planks":333,"dark_oak_door":36,"gray_carpet":107,"azalea":24,"spruce_step":31,"spruce_slab_updown":14,"fern":28,"bed_head":12,"bed_tail":12,"barrel":18,"lectern":3,"iron_bars":113,"chest":3,"bamboo":96,"oxeye_daisy":16,"blue_orchid":12,"white_concrete":4298,"azure_bluet":12,"decorated_pot":8,"flowering_azalea":4,"polished_blackstone_step":8,"polished_blackstone":3430,"potted_fern":2,"deepslate_brick_wall":202,"chain":142,"light_gray_stained_glass_pane":494,"dark_oak_fence":498,"chiseled_polished_blackstone":174,"deepslate_brick_slab":1565,"polished_blackstone_step_updown":123,"deepslate_bricks":2601,"deepslate_tiles":11932,"deepslate_brick_slab_updown":679,"deepslate_tile_slab":1369,"deepslate_tile_step":264,"chiseled_deepslate":56,"deepslate_tile_wall":73,"smooth_quartz":354,"bookshelf":128,"cartography_table":1,"water_cauldron":4,"smoker":4,"brewing_stand":4,"target":8,"dark_oak_step":56,"light_gray_carpet":36,"block_of_quartz":48,"chiseled_quartz_block":4,"end_rod":2,"spruce_door":4},"stairOrientCounts":{"0":200,"1":75,"2":196,"3":842},"stairUpdownOrientCounts":{"1":61,"3":62},"paneMaskCounts":{"0":5,"1":34,"2":153,"3":24,"4":35,"6":19,"7":12,"8":156,"9":21,"11":2,"12":19,"13":12,"14":2},"wallMaskCounts":{"0":1015},"fenceMaskCounts":{"0":209,"1":21,"2":1,"3":1,"4":10,"5":45,"8":1,"10":154,"11":22,"14":20,"15":14},"lanternMetaCounts":{"0":198,"1":46},"chainMetaCounts":{"1":114,"2":28},"doorOrientCounts":{"1":6,"3":32,"4":2},"colMinNyHist":{"1":29844,"2":51,"3":42,"4":26,"5":12,"6":13,"7":14,"8":6,"9":2,"10":2,"12":2,"13":13,"14":12,"48":1},"stairSamples":[{"x":-4,"y":1,"z":88,"block":"stone_brick_step","meta":3},{"x":-61,"y":18,"z":58,"block":"spruce_step","meta":0},{"x":-59,"y":18,"z":58,"block":"spruce_step","meta":2},{"x":-65,"y":18,"z":78,"block":"polished_blackstone_step","meta":3},{"x":-14,"y":21,"z":70,"block":"polished_blackstone_step_updown","meta":3},{"x":-64,"y":23,"z":53,"block":"polished_blackstone_step_updown","meta":1},{"x":-16,"y":26,"z":66,"block":"deepslate_tile_step","meta":2},{"x":17,"y":26,"z":66,"block":"deepslate_tile_step","meta":0}],"userFixSetCells":4,"userFixRemoveCells":0}),
});

/**
 * 输入指纹：原件 sha256 + 参数 sha256。
 */
export function xiuxianInputFingerprint() {
  const src = path.join(XIUXIAN_SOURCE_DIR, XIUXIAN_SOURCE_FILE);
  if (!fs.existsSync(src)) {
    throw new Error(`[修仙山庄] 烘焙输入缺失：${path.relative(ROOT, src)}（入库原件缺失 = 仓库损坏）`);
  }
  const sourceSha256 = createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const overlay = readXiuxianUserFix();
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      XIUXIAN_SOURCE_FILE,
      XIUXIAN_ORIGIN_X, XIUXIAN_ORIGIN_Z,
      XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
      XIUXIAN_HALF_X, XIUXIAN_HALF_Z,
      XIUXIAN_FLOOR_ROW, XIUXIAN_HEIGHT,
      XIUXIAN_DROP, XIUXIAN_BLOCK_MAP, XIUXIAN_SLAB_TARGETS, XIUXIAN_STAIR_TARGETS,
      XIUXIAN_DOOR_TARGETS, XIUXIAN_WALL_TARGETS, XIUXIAN_FENCE_TARGETS, XIUXIAN_PANE_TARGETS,
      XIUXIAN_BED_TARGETS, XIUXIAN_DOOR_FACING_TO_ORIENT, XIUXIAN_CONN_SHIFT,
      XIUXIAN_METRICS,
      FACING_TO_ORIENT,
      userFix: overlay,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: '用户提供：修仙山庄.schem（Sponge Schematic v3 / MC 1.20.2 DataVersion 3465）',
  };
}
