// tools/end-city-fingerprint.mjs — 末地城烘焙的映射表、产物指标与输入指纹（唯一权威）
//
// 唯一权威（红线 1）：烘焙脚本 `bake-end-city.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `corner-guard-fingerprint.mjs` 同一手法。
//
// 素材入库（`assets/end-city/src/`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ `src/**` 与浏览器单测绝不能 import 本文件 —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏。
// 运行期需要的纯数据在 `src/gen/structures/end-city-data.js` 侧。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
// 梯子 facing→meta 的唯一权威在角楼那侧（真实 mesher 反解 + 蓝图地面真值对账）。
import { CORNER_GUARD_LADDER_FACING_TO_META } from './corner-guard-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const END_CITY_SOURCE_DIR = path.join(ROOT, 'assets', 'end-city', 'src');

/** 上游原件文件名（入库原件） */
export const END_CITY_SOURCE_FILE = 'end_city.schem';

/**
 * 用户修复叠加层（入库，与 .schem 同地位；同中世纪船 `user-fix-o0.json` 先例）。
 *
 * 2026-12-16 用户进度包 `mc-heavy-progress-6409090-2026-12-15T17-58-29.json`
 * （seed 6409090）在末城基础上建了**塔楼顶层 ↔ 浮空船之间的通道**（75 格：
 * 紫珀平台 + 白色陶土台阶，宽 3 格），要求「把这个通道也放到地形原始数据里」。
 * 坐标空间 = 烘焙产物 end_city.json 的归一化本地坐标（y 最低层 = 1）。
 */
export const END_CITY_USER_FIX_FILE = 'user-fix.json';
export const END_CITY_USER_FIX_PATH = path.join(END_CITY_SOURCE_DIR, END_CITY_USER_FIX_FILE);

/** 读取用户修复叠加层（缺失/形状错直接 throw，不静默烘出无通道的末城） */
export function readEndCityUserFix() {
  if (!fs.existsSync(END_CITY_USER_FIX_PATH)) {
    throw new Error(`[末地城] 用户修复叠加层缺失：${path.relative(ROOT, END_CITY_USER_FIX_PATH)}（入库，缺失 = 烘出无通道的末城）`);
  }
  const data = JSON.parse(fs.readFileSync(END_CITY_USER_FIX_PATH, 'utf8'));
  if (!Array.isArray(data.set) || !Array.isArray(data.remove)) {
    throw new Error('[末地城] 用户修复叠加层形状错（需 set / remove 两个数组）');
  }
  return { set: data.set, remove: data.remove };
}

/** 烘焙产物 */
export const END_CITY_JSON = path.join(ROOT, 'assets', 'structures', 'end_city.json');
export const END_CITY_META = path.join(ROOT, 'assets', 'structures', 'end_city.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const END_CITY_VARIANTS = Object.freeze(['endCity']);

/**
 * 本地坐标原点平移。
 *
 * 源内容 bbox（非空气、丢弃龙头后）x ∈ [3,136]、z ∈ [11,97]（x 宽 134、z 深 87）。
 * 取 x−70 → [−67,66]、z−54 → [−43,43]：以 bbox 中心为锚点（x 偶数不对称，照角楼口径）。
 */
export const END_CITY_ORIGIN_X = 70;
export const END_CITY_ORIGIN_Z = 54;

/** 本地坐标范围（产物内实际坐标；锚点 = 世界坐标加本地偏移） */
export const END_CITY_LOCAL_MIN_X = -67;
export const END_CITY_LOCAL_MAX_X = 66;
export const END_CITY_LOCAL_MIN_Z = -43;
export const END_CITY_LOCAL_MAX_Z = 43;

/** 占地半宽（两轴不同；与上面区间同源） */
export const END_CITY_HALF_X = 67;
export const END_CITY_HALF_Z = 43;

/**
 * 平台顶面在**归一化坐标**里的 y（= 产物 JSON 的 `floorRow`）。
 *
 * 源平台顶面 y = 17；非空气最低 y = 4（岛底）⇒ 归一化 ny = 17 − 4 + 1 = 14。
 * 落位时使平台层坐在 floorY 上：`rasterizeStructure('endCity', wx, floorY − (FLOOR_ROW − 1), wz, …)`。
 */
export const END_CITY_FLOOR_ROW = 14;

/** 产物总高（归一化 y ∈ [1,91]） */
export const END_CITY_HEIGHT = 91;

/**
 * 源方块 → 本仓方块名（**唯一权威**）。
 *
 * ☠️ 台阶/半砖/玻璃板/梯子不在此表（要读 Properties 算 meta，写死名字/朝向会全错）。
 * ☠️ `dragon_head` 不在表内，且在 `END_CITY_DROP` 里（用户 2026-12-16 裁定丢弃）。
 */
export const END_CITY_BLOCK_MAP = Object.freeze({
  'minecraft:end_stone': 'end_stone',
  'minecraft:end_stone_bricks': 'end_stone_bricks',
  'minecraft:purpur_block': 'purpur_block',
  'minecraft:purpur_pillar': 'purpur_pillar',
  'minecraft:chorus_plant': 'chorus_plant',
  'minecraft:chorus_flower': 'chorus_flower',
  'minecraft:magenta_stained_glass': 'magenta_stained_glass',
  'minecraft:magenta_wool': 'magenta_wool',
  'minecraft:end_rod': 'end_rod',
  'minecraft:ladder': 'native_ladder',
});

/** 台阶目标（`half` → 方块名） */
export const END_CITY_STAIR_TARGETS = Object.freeze({
  bottom: 'purpur_step',
  top: 'purpur_step_updown',
});

/** 半砖目标（bottom = 半砖；double = 整块；top 源里不存在，遇到就 throw） */
export const END_CITY_SLAB_TARGET = 'purpur_slab';
export const END_CITY_SLAB_DOUBLE_TARGET = 'purpur_block';

/** 玻璃板方块（连接掩码族） */
export const END_CITY_PANE_BLOCK = 'purple_stained_glass_pane';

/**
 * 连接位 → meta 移位量（与 `src/mesh/mesher.js` 的 FENCE_CONN 必须一致）。
 * ☠️ 必须避开低 2 位（既有 orient 语义）。
 */
export const END_CITY_CONN_SHIFT = Object.freeze({
  north: 2,   // −z
  east: 3,    // +x
  south: 4,   // +z
  west: 5,    // −x
});

/** 玻璃板连接掩码（源 Properties → meta bit2~5） */
export function paneMaskOf(props) {
  if (!props) return 0;
  let m = 0;
  for (const [dir, shift] of Object.entries(END_CITY_CONN_SHIFT)) {
    if (props[dir] === 'true') m |= (1 << shift);
  }
  return m;
}

/** 丢弃项（用户 2026-12-16：龙头丢弃；该方块在 1.20.2 blocks/ 下亦无方块贴图） */
export const END_CITY_DROP = Object.freeze(['minecraft:dragon_head']);

/** 台阶 meta：bottom → orient；top → (orient + 2) % 4（倒置几何口径） */
export function stairMetaOf(props, half) {
  const facing = props && props.facing;
  const orient = FACING_TO_ORIENT[facing];
  if (!Number.isInteger(orient)) {
    throw new Error(`[末地城] 台阶 facing 未知：「${facing ?? '(缺失)'}」—— 补 FACING_TO_ORIENT`);
  }
  if (half === 'top') return (orient + 2) % 4;
  return orient;
}

/** 梯子 facing → meta */
export function ladderMetaOf(props) {
  const facing = props && props.facing;
  const m = CORNER_GUARD_LADDER_FACING_TO_META[facing];
  if (!Number.isInteger(m)) {
    throw new Error(`[末地城] 梯子 facing 未知：「${facing ?? '(缺失)'}」`);
  }
  return m;
}

/**
 * 冻结产物指标（**全部本轮实测**，不是估的）。
 *
 * ☠️ `paneMaskCounts` / `stairOrientCounts` / `ladderMetaCounts` 是核心判据：
 *   只数总数是恒真判据（写死 meta=0 / orient=0 时格数不变）。
 */
export const END_CITY_METRICS = Object.freeze({
  endCity: Object.freeze({
    /** 容器尺寸（Sponge v3 Width × Height × Length） */
    containerSize: Object.freeze([153, 105, 109]),
    /** 内容 bbox 尺寸（丢弃龙头后真实占地） */
    width: 134, height: 91, depth: 87,
    /** 非空气格 69,956 − 丢弃龙头 1 + 用户通道叠加层 75 = 70,030 */
    contentCells: 70030,
    columns: 8610,
    /** 有支撑/需托底判断的主岛列数（colMinNy ≤ FLOOR_ROW） */
    mainColumns: 8037,
    paletteSize: 15,
    airCells: 0,
    /** 用户修复叠加层（`user-fix.json`）：75 格通道（紫珀 42 + 白色陶土 33），无删除 */
    userFixSetCells: 75,
    userFixRemoveCells: 0,
    targetCounts: Object.freeze({
      end_stone: 52512,
      purpur_block: 6643,
      end_stone_bricks: 5741,
      purpur_pillar: 1792,
      white_terracotta: 33,
      purple_stained_glass_pane: 1282,
      purpur_step_updown: 1142,
      purpur_slab: 409,
      native_ladder: 215,
      end_rod: 151,
      chorus_plant: 48,
      chorus_flower: 24,
      magenta_wool: 16,
      magenta_stained_glass: 12,
      purpur_step: 10,
    }),
    paneMaskCounts: Object.freeze({
      1: 12, 2: 6, 3: 22, 4: 12, 5: 571, 8: 3, 9: 22, 10: 612, 12: 22,
    }),
    /** 正置台阶逐 orient 格数 */
    stairOrientCounts: Object.freeze({ 3: 10 }),
    /** 倒置台阶逐 orient 格数（已含 +2 偏移） */
    stairUpdownOrientCounts: Object.freeze({ 0: 279, 1: 292, 2: 279, 3: 292 }),
    /**
     * 台阶朝向样本（逐朝向冻结，抓「half=top 忘了 +2」：四向分布对称，只看直方图抓不到）。
     * 坐标 = 归一化本地坐标（y 已归一化）；由 `--census` 实测。
     */
    stairSamples: Object.freeze([
      Object.freeze({ x: -13, y: 15, z: 16, block: 'purpur_step', meta: 3 }),        // north/bottom
      Object.freeze({ x: -47, y: 30, z: -4, block: 'purpur_step_updown', meta: 3 }), // south/top
      Object.freeze({ x: -49, y: 30, z: -2, block: 'purpur_step_updown', meta: 0 }), // east/top
      Object.freeze({ x: -35, y: 30, z: -2, block: 'purpur_step_updown', meta: 2 }), // west/top
      Object.freeze({ x: -47, y: 30, z: 10, block: 'purpur_step_updown', meta: 1 }), // north/top
    ]),
    /** 梯子逐 meta 格数（源全 facing=west ⇒ 0） */
    ladderMetaCounts: Object.freeze({ 0: 215 }),
    /** colMinNy 分布（含浮空船列 >14） */
    colMinNyHist: Object.freeze({
      1: 179, 2: 455, 3: 451, 4: 487, 5: 546, 6: 574, 7: 608, 8: 630,
      9: 626, 10: 662, 11: 685, 12: 713, 13: 709, 14: 712,
      57: 173, 59: 82, 60: 89, 61: 96, 62: 104, 63: 14, 65: 1, 66: 2, 67: 2, 68: 10,
    }),
    droppedCells: 1,
    /** 浮空船列的最小 ny 阈值（> FLOOR_ROW ⇒ 不补石墩） */
    shipMinNy: 57,
  }),
});

/**
 * 输入指纹：原件 sha256 + 参数 sha256。
 *
 * 用户修复叠加层（`user-fix.json`）**内容**也进参数指纹（与中世纪船同口径）——
 * 漏了的话只换叠加层文件不会变指纹 ⇒ 门禁全绿而产物是旧造型（无通道）。
 *
 * ⚠️ 已知盲区：只改烘焙算法而不动参数时指纹不变 ⇒ 靠产物契约测试兜住。
 */
export function endCityInputFingerprint() {
  const src = path.join(END_CITY_SOURCE_DIR, END_CITY_SOURCE_FILE);
  if (!fs.existsSync(src)) {
    throw new Error(`[末地城] 烘焙输入缺失：${path.relative(ROOT, src)}（入库原件缺失 = 仓库损坏）`);
  }
  const sourceSha256 = createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const overlay = readEndCityUserFix();
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      END_CITY_SOURCE_FILE,
      END_CITY_ORIGIN_X, END_CITY_ORIGIN_Z,
      END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X,
      END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z,
      END_CITY_BLOCK_MAP,
      END_CITY_STAIR_TARGETS,
      END_CITY_SLAB_TARGET,
      END_CITY_SLAB_DOUBLE_TARGET,
      END_CITY_PANE_BLOCK,
      END_CITY_CONN_SHIFT,
      END_CITY_DROP,
      END_CITY_FLOOR_ROW,
      END_CITY_HEIGHT,
      END_CITY_METRICS,
      FACING_TO_ORIENT,
      CORNER_GUARD_LADDER_FACING_TO_META,
      userFix: overlay,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: '用户提供：末地城.schem（Sponge Schematic v3 / MC 1.20.1）',
  };
}
