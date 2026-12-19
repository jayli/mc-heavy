// src/gen/structures/desert-mesa.js — 沙漠恶地高山（Badlands Mesas）
//
// 权威：docs/superpowers/specs/2026-11-17-desert-badlands-mesa-design.md §5.1 / §5.2 / §5.4 / §5.6 / §5.7
//       docs/superpowers/plans/2026-11-17-desert-badlands-mesa.md Task 1 ~ Task 5
// 来源：Tectonic (ModdingLegacy/Tectonic, MIT @ 34241bd) —— **只取语义，不复制代码或数据**。
//       上游是 MC 1.18+ 的 3D 密度场数据包（`region/club.json` 的 badlands 分支），
//       本模块取它的「平顶 + 陡崖 + 缓坡」三段观感语义，形状用整数常量重新定义
//       （上游连续样条的固有斜率 10.5 值/coord 是上一次迁移失败的根因 B，
//        见 `docs/superpowers/specs/2026-11-16-mesa-block-terrain-postmortem.md`）。
//
// ## 落点口径（用户 2026-12-06 裁定，取代 spec §5.2 的 region 级撒布）
// 用户原话：「原来是随机生成，改为**只生成一处**，生成在 **City 北方第一块沙漠地块**上，
//            和迷宫的地形错开即可。就生成这一处」
// ⇒ `computeDesertMesaAnchor(seed)` 是 **seed 级**纯函数，全世界恰好一处（或 null）。
// ⇒ 搜索窗 / 斑块连通分量 / 排序与 `hedge-maze.js` **完全同口径**（它也是 City 北方第一块沙漠），
//    只是占地大得多（REACH=82 vs 迷宫半宽 26），且要求与迷宫净距 > REACH + 迷宫半宽 + MESA_MAZE_GAP。
//
// ## 为什么空岛 / 雪原 / 冰封山是「压制」而其余是「避让」
// 实测（16 seed × 全部斑块，`/tmp/mesa-probe/options2.mjs`）：
//   · 全套避让（含空岛）⇒ 严格第一块斑块只有 **12/16** 有解；
//   · **空岛改压制** ⇒ **16/16** 全部落在第一块斑块（用户口径要求）。
// 空岛压制有仓库既有先例：`structure-layout.js` 的 `suppressSkyIslands`（大竞技场 / 废弃堡垒 /
// 丛林要塞同手法，用户 2026-11-09 裁定「空岛给大竞技场让路」）。
// 山在 apply 阶段 **2.3** 先写、空岛在阶段 **2.5** 后写 ⇒ 不压制会**打穿崖壁**
// （顶面绝对 y 实测 40~45，空岛底 y ≥ 40）。
// 其余（巨型金字塔 / 高台地带 / 浅水高台 / 大竞技场 / 废弃堡垒 / 围场 / 丛林要塞 / 妖巢 /
// 祭坛 / 地标）**仍全部避让** —— 压制它们会让既有地标「召不出来」（spec §2 的反目标）。
//
// ### 雪原 / 冰封山：2026-12-17 由「避让」改「压制」
// 用户原话：「恶地的生成不要跟雪山重叠」。
// ☠️ **旧判据本身是坏的**：`blockersAt` 只用「候选中心 + 4 个 ±REACH 角点」**5 个点**去问
// `get*Info`。地标是**方块区域**（冰封山 ±48、雪原 ±28）、恶地是半径 82 的**圆** —— 方块角部
// 擦进圆里时那 5 个点一个都不在地标内。实测（16 seed 逐格）：5 点探针命中 **0** 格，
// 而真实重叠是 seed 42 的 fm 442 格 + 雪原 3048 格（其中雪原**核心区 1675 格**直接压在山顶）。
// 换成精确的「圆 × 真实 zone」逐格判据后零重叠，但**纯避让会把产率从 15/16 打到 9/16**
// （7 个 seed 的恶地直接消失，违反「必须存在」口径）。
// ⇒ 用户 2026-12-17 裁定：**恶地优先、雪地让路**（循环地标压一座零内容损失，恶地只有一处）。
// 压制判据的唯一权威 = 本文件的 `frozenMountainSuppressedByDesertMesa` /
// `snowLandSuppressedByDesertMesa`（三个消费方见那两个函数的注释）。
// ⚠️ **平地 / 海岛仍走旧的 5 点避让**（用户 2026-12-17 裁定「只修雪地两类」；
//    实测平地压进恶地 2 个 seed / 208~719 格，**已知残留**）。
//
// ## 为什么不动 `generateHeight`
// 本仓既有的山（冰封山峰 / 巨型金字塔）从来不改高度场 —— 实测 seed 12345 冰封山窗口 121×121 里
// 14.8% 的格实际地表 ≠ `generateHeight`、最大差 24 格。走同一手法（`apply.js` 体素覆写）
// ⇒ 不动 `generateHeight` / TSL 水面遮罩 / 40 个高度消费方 / 任何既有冻结断言。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。

import { getBiome, seededRandom } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import { blobNoise } from './tarn-terrain.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { REGION_SIZE, LANDMARK_OFFSET } from './region-config.js';
import { LANDMARK_CLEARANCE } from './landmark-circles.js';
import { computeHedgeMazeAnchor } from './hedge-maze.js';
import { HEDGE_MAZE_LOCAL_MAX } from './hedge-maze-data.js';
import { computeGiantPyramidAnchor, PYRAMID_HALF } from './giant-pyramid.js';
import { computeBurningArenaAnchor, BURNING_ARENA_HALF } from './burning-arena.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from './ruined-citadel.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from './arena.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from './jungle-fortress.js';
import { computeWildenDenAnchor, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z } from './wilden-den.js';
import { computeMysticalSiteAnchor, MYSTICAL_SITE_LOCAL_MAX } from './mystical-site.js';
import { computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS } from './shallow-water-tarns.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from './tarn-zone.js';
import { isEnclaveZone, computeEnclaveZone } from './enclave-zone.js';
import { getRegionSeededCenter } from './region-center.js';
import {
  getSnowLandInfo, getFrozenMountainInfo, getFrozenMountainCenterInRegion,
  getPlainLandInfo, getPlainLandCenterInRegion, isPlainLandValid,
  getIslandInfo, getIslandCenterInRegion, isIslandValid,
} from './landmarks.js';

// ════════════════════════════════════════════════════════════════════════
// 定稿常量（spec §5.1，全部实测标定）
// ════════════════════════════════════════════════════════════════════════

/** 顶面基准半径（格）。 */
export const MESA_RTOP = 26;
/** 台阶级数（含末级台面）。 */
export const MESA_LEVELS = 12;
/**
 * 每级高（格）。
 *
 * ⚠️ **用户 2026-11-17 裁定 `riser = 3` 是真陡崖，明知爬不上去**（`MAX_STEP = 1.0` 可达顶面 0%）。
 * 这是预期行为，测试里写成**正向断言**，不是当缺陷修。改动需重新裁定。
 */
export const MESA_RISER = 3;
/** 每级踏面宽（格）。 */
export const MESA_TREAD = 2;
/** 外围缓坡宽（格）。 */
export const MESA_SLOPE = 16;
/** 轮廓抖动幅度（格）。 */
export const MESA_WOBBLE = 6;

/** 顶面相对自然地表的高度 = `LEVELS × RISER` = 36（派生，不写字面量）。 */
export const MESA_HEIGHT = MESA_LEVELS * MESA_RISER;
/**
 * 降幅次数 = `LEVELS − 1` = 11。
 *
 * ☠️ **不是 12**：写成 `LEVELS × TREAD` 会让末级 `lift = H − 12×riser = 0`，
 * 缓坡权重段恒乘 0 ⇒ **缓坡是死代码**（spec §10 B5 实测：带/不带缓坡 11 seed 逐格 0 差异），
 * 山脚因此是 3 格直落。
 */
export const MESA_STAIR_STEPS = MESA_LEVELS - 1;
/** 阶梯带总降幅 = `STAIR_STEPS × RISER` = 33（派生）。 */
export const MESA_STAIR_DROP = MESA_STAIR_STEPS * MESA_RISER;
/** 末级台面高 = `H − STAIR_DROP` = 3（= riser，与缓坡起点同值 ⇒ 连续）。 */
export const MESA_TAIL = MESA_HEIGHT - MESA_STAIR_DROP;
/** 阶梯带宽 = `STAIR_STEPS × TREAD` = 22（派生）。 */
export const MESA_STAIR_W = MESA_STAIR_STEPS * MESA_TREAD;
/** 顶半径上界 = `RTOP + WOBBLE × 3` = 44（派生；实测 rt 最大 37.37 < 它）。 */
export const MESA_RTOP_MAX = MESA_RTOP + MESA_WOBBLE * 3;
/** 阶梯带外缘上界 = `RTOP_MAX + STAIR_W` = 66（派生）。 */
export const MESA_RIM = MESA_RTOP_MAX + MESA_STAIR_W;
/**
 * 含缓坡的占地半径上界 = `RIM + SLOPE` = 82（派生）。
 *
 * ⚠️ **不要为了「贴近真实占地」而调小**：实测逐格外缘 75.29，它同时是落点排除半径，
 * 调小会把产率拉高（spec §5.1 实测 `REACH` 84→62 时单 seed 座数 34→72）。
 * 82 > 75.29 且远小于 region 半宽 200 ⇒ 不越界。
 */
export const MESA_REACH = MESA_RIM + MESA_SLOPE;

/**
 * `blobNoise` 的采样尺度。
 *
 * ⚠️ **不要再调大**（spec §5.7 实测）：0.13 时对角 `maxΔlift` 从 3 涨到 5.5（轮廓变陡）；
 * 0.06 时顶面边界直段反而变长。取 0.09 时顶面边界最长轴向直线段实测 21 格（用户已接受）。
 */
export const MESA_BLOB_SCALE = 0.09;

/**
 * 噪声 salt 基址。
 *
 * ⚠️ **程序化扫描确认 1048+ 空闲**（本轮重扫：现占用到 1047）。取 1050；`+3` 给轮廓噪声。
 */
export const MESA_SALT = 1050;

/** 崖壁**旧**三色层理（岩石族，贴图均值实测 stone 126 / cobblestone 125 / stone_diorite 189）。
 *
 * ⚠️ **自 2026-12-08 起不再是崖壁配色**（用户：「恶地高台本体大部分都是灰色的岩石方块」）
 * —— 改由下面的陶土条带（`MESA_CLAY_PALETTE` / `mesaBandBlockAt`）接管。
 * 保留导出是因为既有落点 / 形状单测与设计稿引用它；**不要再拿它当配色权威**。
 */
export const MESA_ROCK_BANDS = Object.freeze(['stone', 'cobblestone', 'stone_diorite']);

// ════════════════════════════════════════════════════════════════════
// 崖壁陶土条带（原版 `clay_bands` 的语义等价物，2026-12-08）
// ════════════════════════════════════════════════════════════════════
//
// 原版权威：`SurfaceBuilder` 构造时预生成一条 **192 项** 的 `terracottaBands` 数组：
//   ① 全表初始化为 `terracotta`，然后每 `nextInt(5)+1` 格插一格 `orange_terracotta`（橙底色最多）；
//   ② `addTerracottaBand` 叠加四条带：`yellow`×1 / `brown`×2 / `red`×1（每次 6~15 条，每条宽 minSize+0..2）；
//   ③ 9~15 条 `white_terracotta`，相邻格按 50% 概率变 `light_gray_terracotta`。
//   取色：`terracottaBands[((y + round(clay_bands_offset*4)) % 192 + 192) % 192]`
//   —— **表按 y 索引、每列带 ±4 的纵向偏移**（偏移是 2D 噪声，同列恒定）。
//
// ☠️ **本仓旧实现是「按半径环取三色」，那是错的手法**：它让每一级崖壁在**同一圈**上
//   全身同一个颜色，既不是 y 索引也不是逐列错开，所以观感永远是「三色同心环」而不是条带。
// ☠️ **不得用 `Math.random()`**：色表必须由 seed 确定性生成（Worker/主线程同构，红线 2/8）。

/** 条带色表长度（原版 `clay_bands` 表长）。 */
export const MESA_BAND_TABLE_LEN = 192;

/**
 * 条带调色板 = 原版 `clay_bands` 用到的**全部 7 色**。
 *
 * ⚠️ **这 7 项即原版色表的取值范围**（5 个 `addTerracottaBand` 入参 + 底色 + 浅灰邻格）：
 *    少一项就是「条带缺一档色」，多一项则是原版恶地不会出现的颜色。
 *    对应方块由 `npm run badlandsterracotta` 入库（全部 box + `cullMode:'opaque'`）。
 */
export const MESA_CLAY_PALETTE = Object.freeze([
  'terracotta',
  'orange_terracotta',
  'yellow_terracotta',
  'brown_terracotta',
  'red_terracotta',
  'white_terracotta',
  'light_gray_terracotta',
]);

/**
 * 每列纵向偏移的**幅度上限**（格）—— 原版 `clay_bands_offset * 4.0` 取整后的值域 `[−4, 4]`。
 *
 * ⚠️ **不要调大**：偏移超过条带宽（1~3 格）的两倍会让相邻列的条带完全对不上，
 * 观感从「风化层理」退化成「噪点」。
 */
export const MESA_BAND_OFFSET = 4;

/** 偏移噪声的采样尺度（与 `MESA_BLOB_SCALE` 同量级 ⇒ 相邻列几乎同档 ⇒ 条带连续）。 */
export const MESA_BAND_OFFSET_SCALE = 0.09;

/** 偏移噪声的 salt（1056；1051~1054 实测空闲，取远离 `MESA_SALT` 的一档）。 */
export const MESA_BAND_SALT = 1056;

/**
 * 色表随机流的 salt（`seededRandom(x, z, seed)` 的第三个参）。
 *
 * ⚠️ 与 `MESA_BAND_SALT` 分开：色表是 **seed 级**（全图共用 192 项），
 *    偏移是 **逐列**；两者若同盐会让色表项与偏移相关，出现可见的斜纹。
 */
const MESA_BAND_STREAM_SALT = 424242;

/**
 * 崖壁**体层**厚度：地表以下多少格仍写条带（再往下是 `stone`）。
 *
 * 原版整片崖壁都是 terracotta（不是贴皮）⇒ 侧面剖开 / 玩家挖进去都应该是条带。
 * 取 4：高于 `riser=3`（一级崖壁的垂直跳跃）+ 1，保证靠近崖面的可见体层恒为陶土。
 */
export const MESA_BAND_DEPTH = 4;

/**
 * 条带色表缓存（按 seed；色表 192 项，热路径每格都要查）。
 * @type {Map<number, readonly string[]>}
 */
const bandTableMemo = new Map();
const BAND_TABLE_MEMO_MAX = 64;

/** 清空条带色表缓存（单测隔离用；生产代码不需要调用）。 */
export function clearMesaBandCache() {
  bandTableMemo.clear();
}

/**
 * 按 seed 确定性生成 192 项陶土色表（原版 `SurfaceBuilder` 构造函数的语义复刻）。
 *
 * 三步与原版逐条对应：
 *   ① 全表 `terracotta`，每 `1+nextInt(5)` 格插 `orange_terracotta`；
 *   ② `addBand` 三次：`yellow`×1 / `brown`×2 / `red`×1；
 *   ③ 9~15 条白带，相邻格按 50% 变 `light_gray_terracotta`。
 *
 * ⚠️ 用 `seededRandom(序号, seed, 盐)` 派生流而不是 `Math.random()`：
 *    Worker 与主线程必须拿到**同一张表**（红线 2），且同 seed 跨机可复现。
 *
 * @param {number} seed
 * @returns {readonly string[]} 长度恒 `MESA_BAND_TABLE_LEN`
 */
export function mesaClayBands(seed) {
  const hit = bandTableMemo.get(seed);
  if (hit) return hit;

  const bands = new Array(MESA_BAND_TABLE_LEN).fill('terracotta');
  let n = 0;
  const rand = () => seededRandom(n++, seed, MESA_BAND_STREAM_SALT);
  const nextInt = (bound) => Math.min(bound - 1, Math.floor(rand() * bound));

  // ① 橙底色：每 1~5 格插一格
  for (let i = 0; i < MESA_BAND_TABLE_LEN; i += nextInt(5) + 1) {
    bands[i] = 'orange_terracotta';
  }
  // ② 叠加带（原版 `addTerracottaBand`：6~15 条，每条宽 minSize + 0..2，起点随机）
  const addBand = (count, minSize, block) => {
    for (let k = 0; k < count; k++) {
      const width = minSize + nextInt(3);
      const start = nextInt(MESA_BAND_TABLE_LEN);
      for (let m = 0; m < width && start + m < MESA_BAND_TABLE_LEN; m++) {
        bands[start + m] = block;
      }
    }
  };
  addBand(6 + nextInt(10), 1, 'yellow_terracotta');
  addBand(6 + nextInt(10), 2, 'brown_terracotta');
  addBand(6 + nextInt(10), 1, 'red_terracotta');
  // ③ 白带 + 浅灰邻格（原版：起点步长 4~19，两侧各 50% 概率变浅灰）
  const whiteCount = 9 + nextInt(7);
  for (let k = 0, j = 0; j < whiteCount && k < MESA_BAND_TABLE_LEN; k += nextInt(16) + 4) {
    bands[k] = 'white_terracotta';
    if (k - 1 > 0 && rand() < 0.5) bands[k - 1] = 'light_gray_terracotta';
    if (k + 1 < MESA_BAND_TABLE_LEN && rand() < 0.5) bands[k + 1] = 'light_gray_terracotta';
    j++;
  }

  // ☠️ **不要「抹掉相邻同色」**：原版叠加是后写胜，相邻同色（尤其素色 `terracotta` 的长段）
  //    正是恶地的观感特征。加去重后处理会把底色段切成红/棕交替的斑马纹 —— 那不是原版。
  //    防「条带退化」靠的是「色表必须出现 ≥N 次切换」这条判据（见 test-desert-mesa.js）。

  Object.freeze(bands);
  if (bandTableMemo.size >= BAND_TABLE_MEMO_MAX) {
    bandTableMemo.delete(bandTableMemo.keys().next().value);
  }
  bandTableMemo.set(seed, bands);
  return bands;
}

/**
 * 该列的纵向条带偏移（`∈ [−MESA_BAND_OFFSET, MESA_BAND_OFFSET]`，整数）。
 *
 * 原版取 `round(clay_bands_offset(x,z) * 4)`：2D 噪声、**同列恒定**（所有 y 共享）。
 * 这里复用 `blobNoise`（不可分离 ⇒ 等值线不是十字，与 `mesaTopRadiusAt` 同一理由）。
 *
 * @param {number} seed @param {number} wx @param {number} wz
 * @returns {number} 正整数 / 负整数
 */
export function mesaBandOffset(seed, wx, wz) {
  const v = blobNoise(wx, wz, seed + MESA_BAND_SALT, MESA_BAND_OFFSET_SCALE);
  // blobNoise 值域 [-4, 4]，映射到 [-MESA_BAND_OFFSET, +MESA_BAND_OFFSET]
  return Math.round((v / 4) * MESA_BAND_OFFSET);
}

/**
 * 某格崖壁的**条带方块名**（配色唯一权威，2026-12-08）。
 *
 * ☠️ **负 y 必须回绕**：JS 的 `%` 对负数返回负值 ⇒ `bands[-3]` 是 `undefined`
 * ⇒ `registry.idOf(undefined)` 返回 `undefined` ⇒ 写进 `Uint8Array` 变 **0（空气）**
 * ⇒ 崖壁底部出现空气洞，而纯函数层「色表非空 / 含 7 色」全绿。
 *
 * @param {number} seed @param {number} wx @param {number} wz @param {number} y
 * @returns {string} `MESA_CLAY_PALETTE` 里的一项
 */
export function mesaBandBlockAt(seed, wx, wz, y) {
  const bands = mesaClayBands(seed);
  const off = mesaBandOffset(seed, wx, wz);
  const len = MESA_BAND_TABLE_LEN;
  const idx = ((y + off) % len + len) % len;
  return bands[idx];
}

/** 粗筛网格步长（格）—— 与 `hedge-maze.js` 同口径。 */
export const MESA_SCAN_STEP = 8;

/** 向北搜索的最远距离（格）。超过它就不生成（返回 null，不阻断 GEN）。 */
export const MESA_MAX_GAP = 2400;

/** 经度搜索半宽（相对 **City 中心 x**，与 `hedge-maze.js` 同口径）。 */
export const MESA_SEARCH_HALF_X = 900;

/**
 * 「真实沙漠斑块」的最小粗筛格数。
 *
 * ☠️ **必须设阈值**：原始 4-邻连通分量里有大量 1~2 格碎片（8×8~16×16 沙地），
 * 占地直径 164 的山放不进去。与 `hedge-maze.js` 同值 100。
 */
export const MESA_MIN_PATCH_CELLS = 100;

/** `RIM` 圆盘的 DESERT 占比下限（spec §5.2 定稿）。 */
export const MESA_PURITY = 0.85;
/** 纯度采样方位数（spec §5.2：12 方位 × 5 环 = 60 采样）。 */
export const MESA_PURITY_DIRS = 12;
/** 纯度采样环数。 */
export const MESA_PURITY_RINGS = 5;
/** 干燥采样步长（`RIM` 圆盘内，spec §5.2）。 */
export const MESA_DRY_STEP = 8;

/**
 * 与树篱迷宫的**额外**净距（格）。
 *
 * 净距判据 = 切比雪夫距离 `> MESA_REACH + HEDGE_MAZE_LOCAL_MAX + MESA_MAZE_GAP`。
 * 取 8：占地外再留一圈余量，避免缓坡与迷宫的 sand 墩接在一起。
 */
export const MESA_MAZE_GAP = 8;

/** 瞬移落点与占地**南缘**的水平净距（格）—— 与迷宫 / 妖巢 / 祭坛同口径。 */
export const MESA_TELEPORT_GAP = 6;

// ════════════════════════════════════════════════════════════════════════
// Task 1：几何权威与形状纯函数
// ════════════════════════════════════════════════════════════════════════

/**
 * 顶面半径 `rt(θ)`。
 *
 * ☠️ **采样点只依赖方位角 θ（单位方向 × `RTOP`），绝不依赖 `(lx, lz)`**（spec §5.1 约束 1）。
 * 原公式写 `blobNoise(lx, lz, …)`，于是同一条射线上 `rt` 也在变
 * ⇒ `⌊(d−rt)/tread⌋` 会**跳 2 级**。实测原公式：轴向 `maxΔlift = 6`、**39 处违例**；
 * 改成 θ 采样后：`maxΔlift = 3.000`、**违例 0**（16 seed × 全窗逐格）。
 *
 * @param {number} seed @param {number} theta 方位角（`atan2(lz, lx)`）
 * @returns {number} 该方位的顶面半径（实测全局 14.77 ~ 37.37，理论上界 < `MESA_RTOP_MAX`）
 */
export function mesaTopRadiusAt(seed, theta) {
  const px = Math.cos(theta) * MESA_RTOP;
  const pz = Math.sin(theta) * MESA_RTOP;
  return MESA_RTOP
    + MESA_WOBBLE * blobNoise(px, pz, seed + MESA_SALT + 3, MESA_BLOB_SCALE) * 0.5
    + Math.sin(3 * theta + seed * 0.01) * MESA_WOBBLE * 0.3;
}

/**
 * 相对自然地表的抬升（0..`MESA_HEIGHT`）。
 *
 * ```
 * d ≥ REACH                  → 0            保守常量圆早退（剪枝，不是缓坡终点）
 * d ≤ rt(θ)                  → H            顶面（平）
 * rt < d < rt + STAIR_W      → H − (⌊(d−rt)/tread⌋ + 1)·riser   阶梯带
 * rt + STAIR_W ≤ d < …+SLOPE → TAIL·(1 − (d−outer)/SLOPE)       缓坡
 * d ≥ rt + STAIR_W + SLOPE   → 0
 * ```
 *
 * ☠️ **缓坡的早退门必须用真实 `outer`（`rt + STAIR_W`），不能用常量 `REACH`**
 * （spec §5.1 约束 3）：两者混用会算出**负 lift**（实测 `d=96.75` 处 lift = −3.121），
 * 表现为山外一圈凹坑。函数入口的 `d >= REACH` 只是保守剪枝。
 *
 * @param {number} cx @param {number} cz 锚点世界坐标
 * @param {number} seed
 * @param {number} lx @param {number} lz 相对锚点的偏移
 * @returns {number} 抬升量（恒 `>= 0`）
 */
export function mesaLiftAt(cx, cz, seed, lx, lz) {
  const d = Math.hypot(lx, lz);
  if (d >= MESA_REACH) return 0;
  const rt = mesaTopRadiusAt(seed, Math.atan2(lz, lx));
  if (d <= rt) return MESA_HEIGHT;
  const outer = rt + MESA_STAIR_W;
  if (d < outer) {
    const lvl = Math.floor((d - rt) / MESA_TREAD);
    return MESA_HEIGHT - (lvl + 1) * MESA_RISER;
  }
  if (d < outer + MESA_SLOPE) {
    return MESA_TAIL * (1 - (d - outer) / MESA_SLOPE);
  }
  return 0;
}

/**
 * 最终地表 y（自然高度 + 取整后的抬升）。
 *
 * ☠️ **底数必须用 `nativeHeightOf`（与 `fillColumn` / apply 阶段 1 同源）**：
 * `fillColumn` 的真实地表是 `nativeHeightOf`，而 `generateHeight` 在 native_ biome 斑块里
 * 会不同 —— 实测占地内 **14 / 337616 格** 差 1，用错会让那几格比真实地表高一格
 * （表现为山顶零星 1 格凹坑，方块层面看不出因果）。
 *
 * ⚠️ **落点判据（干燥 / purity）读的仍是 `generateHeight`**：实测 RIM 圆盘内
 * 「`generateHeight > SEA_Y`」与「`nativeHeightOf > SEA_Y`」的翻转采样点数 = **0**
 * ⇒ 两个口径在落点层等价，而 `generateHeight` 是 40 个消费方的既有权威（不动它）。
 *
 * @param {number} cx @param {number} cz @param {number} seed
 * @param {number} wx @param {number} wz 世界坐标
 * @returns {number} 该列地表的 y（方块所在的那一格）
 */
export function mesaSurfaceY(cx, cz, seed, wx, wz) {
  return nativeHeightOf(wx, wz, seed) + Math.round(mesaLiftAt(cx, cz, seed, wx - cx, wz - cz));
}

/**
 * 该点落在阶梯带的第几级（`0` = 最高那级崖壁）；不在阶梯带返回 `-1`。
 *
 * ☠️ **不得用 `Math.floor((d − RTOP)/TREAD)` 这种常量 `RTOP` 写法**：
 * `rt` 随方位角变化，用常量会让级序与真实 `lift` 漂移（配色层理与崖壁台阶错位）。
 */
export function mesaLevelAt(cx, cz, seed, lx, lz) {
  const d = Math.hypot(lx, lz);
  if (d >= MESA_REACH) return -1;
  const rt = mesaTopRadiusAt(seed, Math.atan2(lz, lx));
  if (d <= rt) return -1;
  if (d >= rt + MESA_STAIR_W) return -1;
  return Math.floor((d - rt) / MESA_TREAD);
}

/**
 * 该点的**地表方块名**（配色唯一权威）。
 *
 * 分层规则（2026-12-08 重写）：
 *   · 顶面 / 末级台面 / 缓坡 ⇒ `sand`（用户 2026-12-08 裁定「顶面保留黄沙」）；
 *   · 崖壁阶梯带 ⇒ 转调 `mesaBandBlockAt`（原版 `clay_bands` 的 **y 索引 + 逐列偏移** 条带）。
 *
 * ⚠️ **不得再用「按级序取三色」**（旧实现 `MESA_ROCK_BANDS[lvl % 3]`）：
 *    它让同一圈崖壁全身同色，观感是「三色同心环」而不是条带，且贴图全中性灰
 *    （用户 2026-12-08 报的就是这个： 「大部分都是灰色的岩石方块」）。
 *
 * ☠️ **崖壁的 y 必须用真实世界 y**（`mesaSurfaceY`），不能用 `lift`：
 *    条带是**绝对高度**索引的，用相对 lift 会让整座山的条带随山脚高低漂移。
 *
 * @param {number} cx @param {number} cz 锚点世界坐标
 * @param {number} seed
 * @param {number} lx @param {number} lz 相对锚点的偏移
 * @returns {string} 方块名
 */
export function mesaSurfaceBlock(cx, cz, seed, lx, lz) {
  const lvl = mesaLevelAt(cx, cz, seed, lx, lz);
  if (lvl < 0) return 'sand';
  // 地表那一格的**绝对 y**：`mesaSurfaceY` 与 `fillDesertMesa` 的 `targetY` 同一口径
  // （nativeHeightOf 为底 + 取整后的 lift）→ 条带位置与填充路径逐格一致。
  const y = mesaSurfaceY(cx, cz, seed, cx + lx, cz + lz);
  return mesaBandBlockAt(seed, cx + lx, cz + lz, y);
}

/**
 * 点是否落在任一恶地高山的占地内（**含缓坡**）。
 *
 * 唯一权威（红线 1）：`apply.js` 的撒布剔除、`pointContext` 植被让路、云让路都用这一份，
 * 不得各自重写几何。
 *
 * ⚠️ **用真实 `rt + STAIR_W + SLOPE`，不是 `REACH` 常量圆** —— 与 `mesaSurfaceY` 同源。
 * 写成常量圆会让「缓坡外那几格」被误判为占地内（撒布 / 植被被白白压掉）。
 *
 * @param {number} wx @param {number} wz
 * @param {Array<{cx:number, cz:number}|null>|null} anchors 邻域 layouts 的 `desertMesa`
 * @returns {boolean}
 */
export function inMesaFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const lx = wx - a.cx, lz = wz - a.cz;
    const d = Math.hypot(lx, lz);
    if (d >= MESA_REACH) continue;
    const rt = mesaTopRadiusAt(a.seed ?? 0, Math.atan2(lz, lx));
    if (d < rt + MESA_STAIR_W + MESA_SLOPE) return true;
  }
  return false;
}

// ════════════════════════════════════════════════════════════════════════
// Task 2：落点搜索（全局唯一一处）
// ════════════════════════════════════════════════════════════════════════

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用）。 */
export function clearDesertMesaCache() {
  anchorMemo.clear();
}

/**
 * 顶面绝对 y 的**上界** = 顶半径上界圆盘内 `max(自然高度) + MESA_HEIGHT`。
 *
 * ⚠️ **算法是载荷性的**（spec §5.6）：
 *   · 用「圆心自然高 + H + 8」这种拍出来的上界 ⇒ **过保守**，会白白拒掉合法落点；
 *   · 用圆心单点 ⇒ **漏判空岛**。
 * 用圆盘内最大值 ⇒ 精确且便宜（只扫自然高，不算 `blobNoise`）。
 * 步长 3 扫圆盘（与 `giant-pyramid` 的 `FOOTPRINT_STEP` 同手法）。
 *
 * ☠️ **自然高度必须取 `generateHeight` 与 `nativeHeightOf` 的较大者**：
 * `mesaSurfaceY` 的基准是 `nativeHeightOf`（与 `fillColumn` 同源），而 native_ biome
 * 斑块里它可能**高于** `generateHeight` ⇒ 只扫 `generateHeight` 会得上界偏小、
 * **漏判空岛**。实测当前 16 seed 上界失效 **0** 次（两口径在占地区内一致或 native 更高），
 * 取 max 是把「上界性质」变成构造性的。
 */
export function mesaTopYBound(cx, cz, seed) {
  let mx = -Infinity;
  for (let dz = -MESA_RTOP_MAX; dz <= MESA_RTOP_MAX; dz += 3) {
    for (let dx = -MESA_RTOP_MAX; dx <= MESA_RTOP_MAX; dx += 3) {
      if (dx * dx + dz * dz > MESA_RTOP_MAX * MESA_RTOP_MAX) continue;
      const x = cx + dx, z = cz + dz;
      const h = Math.max(generateHeight(x, z, seed), nativeHeightOf(x, z, seed));
      if (h > mx) mx = h;
    }
  }
  return mx + MESA_HEIGHT;
}

/** 占地圆是否与 City AABB 相交（spec §5.2：不套迷宫的 32 格过渡带）。 */
function hitsCity(wx, wz, city) {
  const dx = Math.max(city.minX - wx, 0, wx - city.maxX);
  const dz = Math.max(city.minZ - wz, 0, wz - city.maxZ);
  return Math.hypot(dx, dz) <= MESA_REACH;
}

/**
 * 一个候选点被哪些既有内容挡掉（返回**全部**原因，供单测逐类断言）。
 *
 * ☠️ **空岛刻意不在这里** —— 它走「压制」（见文件头）：实测全避让时严格第一块斑块只有
 * 12/16 有解，压制空岛后 16/16。压制由 `structure-layout.js` 的 `suppressSkyIslands` 同手法实现。
 *
 * ☠️ **雪原 / 冰封山也不在这里**（2026-12-17 由避让改压制，用户「恶地的生成不要跟雪山重叠」）：
 * 旧的 5 点采样判据本身是坏的（方块 zone 的角部擦入圆时 5 点全部漏判，实测命中 0 格），
 * 而改成精确判据后**纯避让会把产率从 15/16 打到 9/16**。故改为恶地优先、雪地让路，
 * 压制判据的唯一权威 = `frozenMountainSuppressedByDesertMesa` / `snowLandSuppressedByDesertMesa`。
 * 下面那段循环**只留平地 / 海岛**（用户裁定「只修雪地两类」，平地的漏判是已知残留）。
 *
 * @returns {Set<string>} 原因集合；空集 = 合法
 */
function blockersAt(wx, wz, seed, ctx) {
  const out = new Set();
  const { city, hm } = ctx;
  if (hitsCity(wx, wz, city)) out.add('city');
  // ☠️ **方向是城北**：迷宫在 City 北侧，山也在城北 ⇒ 用切比雪夫距离判「错开」。
  //   抄成别的方向会让**每个**候选都被拒 ⇒ 所有 seed 返回 null（结构永不生成，且无报错）。
  if (hm && Math.max(Math.abs(wx - hm.wx), Math.abs(wz - hm.wz))
      <= MESA_REACH + HEDGE_MAZE_LOCAL_MAX + MESA_MAZE_GAP) out.add('hedgeMaze');
  const { shallow, arena, burning, citadel, jungle, wd, ms } = ctx;
  if (shallow && Math.hypot(shallow.wx - wx, shallow.wz - wz)
      <= SHALLOW_TARN_OUTER_RADIUS + MESA_REACH) out.add('shallowTarn');
  if (arena && Math.abs(arena.wx - wx) <= ARENA_HALF_X + MESA_REACH
      && Math.abs(arena.wz - wz) <= ARENA_HALF_Z + MESA_REACH) out.add('arena');
  if (burning && Math.abs(burning.wx - wx) <= BURNING_ARENA_HALF + MESA_REACH
      && Math.abs(burning.wz - wz) <= BURNING_ARENA_HALF + MESA_REACH) out.add('burningArena');
  if (citadel && Math.abs(citadel.wx - wx) <= RUINED_CITADEL_HALF_X + MESA_REACH
      && Math.abs(citadel.wz - wz) <= RUINED_CITADEL_HALF_Z + MESA_REACH) out.add('ruinedCitadel');
  if (jungle && Math.abs(jungle.wx - wx) <= JUNGLE_FORTRESS_HALF_X + MESA_REACH
      && Math.abs(jungle.wz - wz) <= JUNGLE_FORTRESS_HALF_Z + MESA_REACH) out.add('jungleFortress');
  if (wd && Math.abs(wd.wx - wx) <= WILDEN_DEN_HALF_X + MESA_REACH
      && Math.abs(wd.wz - wz) <= WILDEN_DEN_HALF_Z + MESA_REACH) out.add('wildenDen');
  if (ms && Math.abs(ms.wx - wx) <= MYSTICAL_SITE_LOCAL_MAX + MESA_REACH
      && Math.abs(ms.wz - wz) <= MYSTICAL_SITE_LOCAL_MAX + MESA_REACH) out.add('mysticalSite');

  // region 级内容：扫占地触及的全部 region（最多 2×2）
  const rx0 = Math.floor((wx - MESA_REACH) / REGION_SIZE), rx1 = Math.floor((wx + MESA_REACH) / REGION_SIZE);
  const rz0 = Math.floor((wz - MESA_REACH) / REGION_SIZE), rz1 = Math.floor((wz + MESA_REACH) / REGION_SIZE);
  for (let rx = rx0; rx <= rx1; rx++) {
    for (let rz = rz0; rz <= rz1; rz++) {
      const gp = computeGiantPyramidAnchor(rx, rz, seed);
      if (gp && Math.max(Math.abs(gp.wx - wx), Math.abs(gp.wz - wz)) <= PYRAMID_HALF + MESA_REACH) {
        out.add('giantPyramid');
      }
      if (isTarnZone(rx, rz, seed)) {
        const t = computeTarnZone(rx, rz, seed);
        if (t && Math.abs(t.cx - wx) <= TARN_ZONE_RADIUS + MESA_REACH
            && Math.abs(t.cz - wz) <= TARN_ZONE_RADIUS + MESA_REACH) out.add('tarn');
      }
      if (isEnclaveZone(rx, rz, seed)) {
        const z = computeEnclaveZone(seed);
        if (z && Math.hypot(z.cx - wx, z.cz - wz) <= z.radius + MESA_REACH) out.add('enclave');
      }
      // 阶段 1 地形整形类地标 —— **只剩平地 / 海岛**（雪原 / 冰封山已改压制，见本函数注释）。
      // ☠️ **不能 import `structure-layout.js`**（它 import 本文件 ⇒ 循环依赖）。
      //    改用与它同源的纯几何重建（`getRegionSeededCenter` + `LANDMARK_OFFSET`），
      //    再交给 `landmarks.js` 的真实 `get*Info` 判 zone（红线 1：不自写 zone 判据）。
      //    与 `hedge-maze.js` 的 `terraformBlockerAt` 同一手法。
      // ⚠️ **这里的 5 点采样对平地 / 海岛同样会漏判**（实测平地压进恶地 2 个 seed / 208~719 格）。
      //    用户 2026-12-17 裁定「只修雪地两类」⇒ 已知残留，不得顺手改（会改落点）。
      const pl = getPlainLandCenterInRegion(rx, rz, seed);
      const plainLand = isPlainLandValid(pl.cx, pl.cz, seed) ? pl : null;
      const ic = getIslandCenterInRegion(rx, rz, seed);
      const island = isIslandValid(ic.islandCx, ic.islandCz, seed)
        ? { cx: ic.islandCx, cz: ic.islandCz } : null;
      for (const [dx, dz] of [[0, 0],
        [-MESA_REACH, -MESA_REACH], [MESA_REACH, -MESA_REACH],
        [-MESA_REACH, MESA_REACH], [MESA_REACH, MESA_REACH]]) {
        const px = wx + dx, pz = wz + dz;
        if (plainLand && getPlainLandInfo(px, pz, plainLand)) out.add('plainLand');
        if (island && getIslandInfo(px, pz, island, seed)) out.add('island');
      }
    }
  }
  return out;
}

/**
 * 沙漠纯度 + 干燥判据（spec §5.2 原样）。
 *
 * ☠️ **不能用「整个 `REACH` 圆盘逐格全 DESERT」**：实测那会单项挡掉 2668 个候选，
 * 把严格第一块斑块的有解率打到 5/16。purity 0.85 + `RIM` 圆盘干燥是标定口径。
 */
function purityAndDryOk(wx, wz, seed) {
  let n = 0, ok = 0;
  for (let ring = 1; ring <= MESA_PURITY_RINGS; ring++) {
    const r = (MESA_RIM * ring) / MESA_PURITY_RINGS;
    for (let d = 0; d < MESA_PURITY_DIRS; d++) {
      const ang = (d / MESA_PURITY_DIRS) * Math.PI * 2;
      n++;
      if (getBiome(Math.round(wx + Math.cos(ang) * r), Math.round(wz + Math.sin(ang) * r), seed) === 'DESERT') ok++;
    }
  }
  if (ok / n < MESA_PURITY) return false;
  for (let dz = -MESA_RIM; dz <= MESA_RIM; dz += MESA_DRY_STEP) {
    for (let dx = -MESA_RIM; dx <= MESA_RIM; dx += MESA_DRY_STEP) {
      if (dx * dx + dz * dz > MESA_RIM * MESA_RIM) continue;
      if (generateHeight(wx + dx, wz + dz, seed) <= SEA_Y) return false;
    }
  }
  return true;
}

/**
 * 沙漠恶地高山的落点（**每个 seed 恰好一处**，或 null）。
 *
 * ## 判据
 *   ① 搜索窗与 `hedge-maze.js` 完全同口径（City 北界起向北 `MESA_MAX_GAP`，经度 `cityCx ± 900`）；
 *   ② 粗筛（步长 8）取 DESERT ∧ 干燥格，做 4-邻连通分量，只留 **≥ 100 粗筛格** 的真实斑块；
 *   ③ 斑块排序：**最南缘降序（最靠城）→ `|x − cityCx|` 升序 → x 升序** ⇒ 「北方第一块沙漠」；
 *   ④ **只试第一块斑块**（用户 2026-12-06：「就生成这一处」）；
 *   ⑤ 斑块内候选按「最南优先 → x 升序」，逐个过：全套避让（`blockersAt`）→ purity 0.85 + 干燥；
 *   ⑥ 命中即停。
 *
 * ⚠️ **确定性**：tie 用坐标字典序 ⇒ 跨机 / 跨 Worker 结果恒一致（红线 2）。
 * ⚠️ **不叠概率抽签**：产率由「全世界唯一一处」达成 —— 常量注释必须写清，
 *    否则将来有人「补上抽签」会让山几乎消失。
 *
 * @param {number} seed
 * @returns {{cx:number, cz:number, topY:number, seed:number}|null}
 */
export function computeDesertMesaAnchor(seed) {
  if (anchorMemo.has(seed)) return anchorMemo.get(seed);
  const stash = (v) => {
    if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
    anchorMemo.set(seed, v);
    return v;
  };

  const city = getCityBoundsForSeed(seed);
  const cityCx = Math.round((city.minX + city.maxX) / 2);
  const hm = computeHedgeMazeAnchor(seed);
  const ctx = {
    city, hm,
    shallow: computeShallowTarnAnchor(seed), arena: computeArenaAnchor(seed),
    burning: computeBurningArenaAnchor(seed), citadel: computeRuinedCitadelAnchor(seed),
    jungle: computeJungleFortressAnchor(seed), wd: computeWildenDenAnchor(seed),
    ms: computeMysticalSiteAnchor(seed),
  };

  // 搜索窗：z 上界 = 城北界 − 迷宫南伸 − 净空 − 1（与 hedge-maze 同口径）。
  // ☠️ **−1 是载荷性的**：既有净距判据是严格不等式（`>=` 即拒），含等号会放进边界点。
  const zHi = city.minZ - HEDGE_MAZE_LOCAL_MAX - 32 - 1;
  const zLo = zHi - MESA_MAX_GAP;
  const xLo = cityCx - MESA_SEARCH_HALF_X;
  const xHi = cityCx + MESA_SEARCH_HALF_X;
  const nx = Math.ceil((xHi - xLo) / MESA_SCAN_STEP) + 1;
  const nz = Math.ceil((zHi - zLo) / MESA_SCAN_STEP) + 1;
  const grid = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const wx = xLo + i * MESA_SCAN_STEP, wz = zLo + j * MESA_SCAN_STEP;
      grid[i + j * nx] =
        (getBiome(wx, wz, seed) === 'DESERT' && generateHeight(wx, wz, seed) > SEA_Y) ? 1 : 0;
    }
  }

  // 4-邻连通分量：只保留 ≥ MESA_MIN_PATCH_CELLS 的「真实斑块」
  const label = new Int32Array(nx * nz).fill(-1);
  const patches = [];
  for (let s = 0; s < nx * nz; s++) {
    if (!grid[s] || label[s] >= 0) continue;
    const id = patches.length;
    const stack = [s];
    label[s] = id;
    let n = 0, sumX = 0, south = -Infinity;
    const cells = [];
    while (stack.length) {
      const k = stack.pop();
      const i = k % nx, j = (k - i) / nx;
      const wx = xLo + i * MESA_SCAN_STEP, wz = zLo + j * MESA_SCAN_STEP;
      n++; sumX += wx; cells.push([wx, wz]);
      if (wz > south) south = wz;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || ii >= nx || jj < 0 || jj >= nz) continue;
        const kk = ii + jj * nx;
        if (grid[kk] && label[kk] < 0) { label[kk] = id; stack.push(kk); }
      }
    }
    if (n >= MESA_MIN_PATCH_CELLS) patches.push({ cells, cx: Math.round(sumX / n), south });
  }
  if (patches.length === 0) return stash(null);

  // 「北方第一块」：最南缘降序（最靠城）→ |x − cityCx| 升序 → x 升序
  patches.sort((a, b) =>
    (b.south - a.south) ||
    (Math.abs(a.cx - cityCx) - Math.abs(b.cx - cityCx)) ||
    (a.cx - b.cx));

  // ☠️ **只试第一块斑块**（用户裁定「就生成这一处」）。实测这一块在 16/16 seed 里都有解
  // （空岛改压制后）；若将来改回「试前 N 块」，落点可能漂到第二/三块沙漠，违反用户口径。
  const p = patches[0];
  const cands = p.cells.slice().sort((a, b) => (b[1] - a[1]) || (a[0] - b[0]));
  for (const [wx, wz] of cands) {
    if (blockersAt(wx, wz, seed, ctx).size > 0) continue;
    if (!purityAndDryOk(wx, wz, seed)) continue;
    return stash(Object.freeze({
      cx: wx, cz: wz, seed, topY: mesaTopYBound(wx, wz, seed),
    }));
  }
  return stash(null);
}

/**
 * 某个地标 zone（方块包围盒）与恶地占地圆是否相交 —— **逐格精确判定**。
 *
 * ☠️ **不能用「候选中心 + 4 个 ±REACH 角点」5 点采样**（旧实现的真缺陷，2026-12-17 定位）：
 * 地标是**方块区域**（冰封山 ±48、雪原 ±28）、恶地是半径 82 的**圆** —— 方块角部擦进圆里时
 * 那 5 个点一个都不在地标内。实测 16 seed 逐格：5 点探针命中 **0** 格，
 * 而真实重叠是 seed 42 的 fm 442 格 + 雪原 3048 格（雪原核心区 1675 格直接压在山顶）。
 *
 * 判据：先过「圆 ↔ 包围盒」的廉价门（不相交直接返回 false，零分配），
 * 通过后在**两者的交集矩形内逐格**调真实的 `get*Info`（红线 1：不自写 zone 判据）。
 * 交集矩形最大 96×96 = 9216 格，仅在真的可能相交时才付这笔钱。
 *
 * @param {{cx:number, cz:number}|null} box 地标中心
 * @param {number} half 包围盒半宽（`LANDMARK_CLEARANCE` 的对应项）
 * @param {(x:number, z:number, box:object, seed:number) => unknown} infoFn `get*Info`
 * @param {number} wx @param {number} wz 恶地锚点
 * @param {number} seed
 * @returns {boolean} 两者有任一公共格 ⇒ true
 */
function zoneHitsMesa(box, half, infoFn, wx, wz, seed) {
  if (!box) return false;
  const gx = Math.max(0, Math.abs(wx - box.cx) - half);
  const gz = Math.max(0, Math.abs(wz - box.cz) - half);
  if (gx * gx + gz * gz > MESA_REACH * MESA_REACH) return false;   // 廉价门
  const ix0 = Math.max(wx - MESA_REACH, box.cx - half), ix1 = Math.min(wx + MESA_REACH, box.cx + half);
  const iz0 = Math.max(wz - MESA_REACH, box.cz - half), iz1 = Math.min(wz + MESA_REACH, box.cz + half);
  for (let px = ix0; px <= ix1; px++) {
    for (let pz = iz0; pz <= iz1; pz++) {
      if ((px - wx) * (px - wx) + (pz - wz) * (pz - wz) > MESA_REACH * MESA_REACH) continue;
      if (infoFn(px, pz, box, seed)) return true;
    }
  }
  return false;
}

/**
 * 本 region 的**冰封山**是否被恶地高山让路（2026-12-17，用户「恶地的生成不要跟雪山重叠」）。
 *
 * ## 为什么是压制而不是避让
 * 实测 16 seed：把雪地当**避让**项（精确判据）会把恶地产率从 15/16 打到 **9/16**
 * —— 7 个 seed 的恶地直接消失，违反用户「就生成这一处、必须存在」的口径。
 * 而**压制**（恶地优先、雪地让路）⇒ **16/16 有解、零重叠**。
 * 循环地标压一座零内容损失（冰封山每 region 一座、无限重复），恶地全世界只有一处。
 * 仓库既有先例：大竞技场 / 废弃堡垒 / 丛林要塞 / 山地飞地对雪原与地标都是同一手法。
 *
 * ## 三个消费方（单一权威，红线 1）
 *   ① `structure-layout.js` 把 `layout.frozenMountain` 置 null（世界生成 / 植被 / 地图都不再看到它）；
 *   ② `apply.js` 阶段 1 的 `getFrozenMountainInfo(null)` 自带 null 守卫 ⇒ 整座不生成；
 *   ③ 单测直接驱动。
 *
 * ⚠️ **判据是「冰封山 zone 与占地圆有公共格」而不是「中心在圆内」** ——
 * 同 `snowLandSuppressedByTarn` 的实测教训：中心判据会漏掉角部擦入。
 *
 * @param {number} regionX @param {number} regionZ @param {number} seed
 * @returns {boolean} true = 本 region 的冰封山要整座让路
 */
export function frozenMountainSuppressedByDesertMesa(regionX, regionZ, seed) {
  const a = computeDesertMesaAnchor(seed);
  if (!a) return false;
  const fm = getFrozenMountainCenterInRegion(regionX, regionZ, seed);
  return zoneHitsMesa(fm, LANDMARK_CLEARANCE.frozenMountain, getFrozenMountainInfo, a.cx, a.cz, seed);
}

/**
 * 本 region 的**雪原**是否被恶地高山让路（2026-12-17，与冰封山同一裁定）。
 *
 * ## 三个消费方（单一权威，红线 1）
 *   ① `structure-layout.js` 把 `layout.snowLand` 置 null（与 `snowLandSuppressedByBurningArena`
 *      同一处置 —— 消费者语义是「这座雪原不存在」，地图与 Boss 定位都要一起消失）；
 *   ② `apply.js` 阶段 1 的 `snowBlocked` 门 + `pointContext` 的 `getSnowLandInfo(null)`；
 *   ③ `minimap-regions.js` / `boss-map.js` 各自调本函数过滤（那两个消费者不读 layout，
 *      不判会把「世界里根本没有的雪原」画在地图上 —— 与 `snowLandSuppressedByTarn` 同一条教训）。
 *
 * ⚠️ **雪原中心未钳制、可跨 region 溢出**（`getRegionSeededCenter + LANDMARK_OFFSET`）⇒
 * 本函数按**本 region 的雪原盒**判，而不是「锚点所在 region 的雪原」。
 * 旧 `blockersAt` 只扫「占地外接方形碰到的 region」⇒ 实测 seed 5 的重叠雪原来自**扫描范围外**的 region。
 *
 * @param {number} regionX @param {number} regionZ @param {number} seed
 * @returns {boolean} true = 本 region 的雪原要整座让路
 */
export function snowLandSuppressedByDesertMesa(regionX, regionZ, seed) {
  const a = computeDesertMesaAnchor(seed);
  if (!a) return false;
  const raw = getRegionSeededCenter(regionX, regionZ, seed);
  const snow = {
    cx: raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X,
    cz: raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z,
  };
  return zoneHitsMesa(snow, LANDMARK_CLEARANCE.snowLand, getSnowLandInfo, a.cx, a.cz, seed);
}

/**
 * 占地 AABB 是否与本 region 相交（layout 层裁剪用）。
 *
 * ⚠️ **不能写成「只在锚点所在 region 携带」**：占地直径 164 可跨 2×2 个 region，
 * 只让一个 region 携带会让邻区负责的那部分**缺半边**。
 */
export function desertMesaOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.cx - MESA_REACH, maxX = anchor.cx + MESA_REACH;
  const minZ = anchor.cz - MESA_REACH, maxZ = anchor.cz + MESA_REACH;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 从 region 的空岛候选里**逐岛**剔除会与山相撞的那些（空岛压制的唯一权威）。
 *
 * ☠️ **必须是逐岛过滤，不是「整个 region 清空」**（本轮自审抓到的真缺陷）：
 * `structure-layout.js` 既有的 `suppressSkyIslands` 是 region 粒度（`new Int32Array(0)`），
 * 直接沿用会**把整个 400×400 region 的空岛全删掉**，而山占地只有直径 164 ——
 * 实测 seed 12345 的 region(-1,-2) 因此从 285 个空岛候选变成 0 个
 * （`test-tarn-zone.js` 的零回归断言直接红）。
 *
 * 判据（两条同时成立才剔）：
 *   ① 水平相交：`max(|ox − cx|, |oz − cz|) <= radius + MESA_REACH`
 *   ② 竖直相交：`bottomY <= anchor.topY`（`mesaTopYBound`，顶面上界）
 *
 * ⚠️ **为什么必须压制而不是避让**（实测，16 seed × 全部斑块）：把空岛当避让项时
 * 「City 北方第一块沙漠斑块」只有 **12/16** seed 有解；压制后 **16/16**
 * （用户 2026-12-06 口径「就生成这一处」）。山在阶段 **2.3** 先写、空岛在 **2.5** 后写
 * ⇒ 不剔除会打穿崖壁（顶面绝对 y 实测 40~45，空岛底 y ≥ 40）。
 *
 * @param {Int32Array} islands stride 5: [originCx, originCz, bottomY, radius, height]
 * @param {{cx:number, cz:number, topY:number}|null} anchor
 * @returns {Int32Array} 剔除相撞岛后的新数组（无相撞时返回**原数组**，零分配）
 */
export function filterSkyIslandsForMesa(islands, anchor) {
  if (!anchor || !islands || islands.length === 0) return islands;
  const keep = [];
  let removed = 0;
  for (let i = 0; i < islands.length; i += 5) {
    const ox = islands[i] * 16 + 8, oz = islands[i + 1] * 16 + 8;
    const bottomY = islands[i + 2], radius = islands[i + 3];
    const hit = Math.abs(ox - anchor.cx) <= radius + MESA_REACH
      && Math.abs(oz - anchor.cz) <= radius + MESA_REACH
      && bottomY <= anchor.topY;
    if (hit) { removed++; continue; }
    for (let k = 0; k < 5; k++) keep.push(islands[i + k]);
  }
  if (removed === 0) return islands;
  return Int32Array.from(keep);
}

// ════════════════════════════════════════════════════════════════════════
// Task 3：体素填充
// ════════════════════════════════════════════════════════════════════════

/**
 * 把一个 column 的恶地高山写到方块上（生成路径：不记 edits、不 bump version，
 * 与 `fillTarnPlateau` / `generateFrozenMountain` 同口径）。
 *
 * 逐列三步（照 `generateFrozenMountain` 的写法）：
 *   ① `targetY = mesaSurfaceY(...)`；`targetY` 以上一律清空（含原山体 / 云 / 空岛）；
 *   ② `targetY` 那一格写 `mesaSurfaceBlock(...)`（崖壁三色 / 顶面与缓坡 sand）；
 *   ③ `targetY` 下方到基岩之上补实（防玩家掉进原地下水 / 洞穴腔）。
 *
 * ☠️ **基准必须是 `nativeHeightOf`（与 `fillColumn` / apply 阶段 1 同源）**：
 * 实测占地内 **14 / 337616 格** 的 `generateHeight ≠ nativeHeightOf`（差 1）——
 * 用 `generateHeight` 会让那几格的 `targetY` 比 `fillColumn` 真实地表**高一格**，
 * 表现是山顶/崖面上零星的 1 格凹坑（方块层面看不出因果）。
 * `mesaSurfaceY`（纯函数）已改用同一个 `nativeHeightOf`，两条路径不会漂移。
 *
 * ⚠️ **只扫「本 column 与占地外接方形的交集」** —— 圆外一格都不碰（性能 + 零影响）。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{cx:number, cz:number}} anchor
 * @param {number} seed
 * @param {import('../../voxel/block-registry.js').BlockRegistry} registry
 */
export function fillDesertMesa(column, anchor, seed, registry) {
  if (!anchor) return;
  const { cx, cz } = anchor;
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const x0 = Math.max(colMinX, Math.ceil(cx - MESA_REACH));
  const x1 = Math.min(colMinX + 15, Math.floor(cx + MESA_REACH));
  const z0 = Math.max(colMinZ, Math.ceil(cz - MESA_REACH));
  const z1 = Math.min(colMinZ + 15, Math.floor(cz + MESA_REACH));
  if (x0 > x1 || z0 > z1) return;

  const stoneId = registry.idOf('stone');
  const waterId = registry.idOf('water');
  const swampWaterId = registry.idOf('swamp_water');
  const idCache = new Map();
  const idOfName = (name) => {
    if (idCache.has(name)) return idCache.get(name);
    const id = registry.idOf(name);
    idCache.set(name, id);
    return id;
  };

  const reach2 = MESA_REACH * MESA_REACH;
  for (let wx = x0; wx <= x1; wx++) {
    const lx = wx - colMinX;
    const dx = wx - cx;
    for (let wz = z0; wz <= z1; wz++) {
      const lz = wz - colMinZ;
      const dz = wz - cz;
      if (dx * dx + dz * dz >= reach2) continue;      // 圆外：不动
      const lift = mesaLiftAt(cx, cz, seed, dx, dz);
      if (lift <= 0) continue;                        // 缓坡外圈：round(lift)=0 ⇒ 不碰

      const targetY = nativeHeightOf(wx, wz, seed) + Math.round(lift);
      // ① 削平：targetY 以上一律清空（含原山体 / 云 / 空岛）
      for (let y = targetY + 1; y < WORLD_MAX_Y; y++) {
        const idx = blockIndex(lx, y, lz);
        if (column.blocks[idx] !== 0) column.blocks[idx] = 0;
      }
      // ② 地表：配色（崖壁 = 陶土条带；顶面 / 缓坡 = sand）
      column.blocks[blockIndex(lx, targetY, lz)] = idOfName(mesaSurfaceBlock(cx, cz, seed, dx, dz));
      // ②b 崖壁**体层**也是条带（原版整片崖壁都是 terracotta，不是贴皮）
      //
      // ☠️ **只对阶梯带（`mesaLevelAt >= 0`）写**：顶面 / 缓坡下方仍是 `stone`
      //   —— 用户 2026-12-08 裁定「顶面保留黄沙」，默认那里向下就是沙子/土/石的自然堆叠。
      // ☠️ **用绝对 y 取条带**（同 `mesaSurfaceBlock`），不得用相对 lift：
      //   相对口径会让条带随山脚高低漂移，不同山脚的同一高度带不同色。
      const lvl = mesaLevelAt(cx, cz, seed, dx, dz);
      if (lvl >= 0) {
        for (let k = 1; k <= MESA_BAND_DEPTH; k++) {
          const y = targetY - k;
          if (y <= WORLD_MIN_Y) break;
          const idx = blockIndex(lx, y, lz);
          const cur = column.blocks[idx];
          // 只填「空 / 水」（同 ③ 的口径）；已有实心方块（洞穴壁 / 原山体）不动。
          // ⚠️ 这里的顺序载荷性：先写体层再写 ③，且 ③ 只在 cur 为空/水时才写 stone
          //   —— 倒过来会把体层陶土整层盖成 stone（而地表那一格仍是陶土，判据看不出）。
          if (cur === 0 || cur === waterId || cur === swampWaterId) {
            column.blocks[idx] = idOfName(mesaBandBlockAt(seed, wx, wz, y));
          }
        }
      }
      // ③ 向下填实（地下水一并换成石头，与 `fillTarnPlateau` 同口径）
      for (let y = WORLD_MIN_Y + 1; y < targetY; y++) {
        const idx = blockIndex(lx, y, lz);
        const cur = column.blocks[idx];
        if (cur === 0 || cur === waterId || cur === swampWaterId) column.blocks[idx] = stoneId;
      }
    }
  }
}

// ════════════════════════════════════════════════════════════════════════
// 瞬移落点
// ════════════════════════════════════════════════════════════════════════

/**
 * 瞬移落点方位扫描的尝试距离（格）。
 *
 * ☠️ **不是死钉「正南」**：实测 16 seed 里 **9 个**的正南缘外 6 格是水（`generateHeight <= SEA_Y`）
 * 或非 DESERT（seed 1 / 13344380 是 SWAMP）—— 直接落下去玩家会掉进海里。
 * 故沿南缘从锚点中线向东西两侧对称扫，取**第一个干燥且 DESERT** 的点
 * （与浅水高台 `SHALLOW_TARN_SHORE_PROBES` 的方位扫描同一手法）。
 */
export const MESA_TELEPORT_PROBE_MAX = 96;

/** 瞬移方位扫描的步长（格）。 */
export const MESA_TELEPORT_PROBE_STEP = 4;

/**
 * 瞬移到恶地高山的落点（设置面板「恶地」按钮，用户 2026-12-06：「放在迷宫按钮右侧」）。
 *
 * 落点 = 占地**南缘**再向南 `MESA_TELEPORT_GAP` 格；x 从锚点中线向东西两侧对称扫描，
 * 取第一个「DESERT ∧ `generateHeight > SEA_Y`」的点。全部方位都湿时回落中线
 * —— 按钮永远有反应，不因观感判据失效。
 *
 * 结构在 City 北侧 ⇒ 落点在其**南**缘（靠城那一侧），玩家面朝北就能看到整座山。
 *
 * ⚠️ **y 必须用「自然地表 + 1」，不能用顶面高度或 baseY**：
 * 落点在山脚之外（缓坡外），那里的地表就是自然沙漠高度。
 *
 * ⚠️ **唯一权威**：`Game.teleportToDesertMesa` 与 E2E 都消费本函数，不得各自复算。
 *
 * @param {number} seed
 * @returns {{x:number, y:number, z:number}|null} 该 seed 没有山时返回 null
 */
export function desertMesaTeleportPoint(seed) {
  const a = computeDesertMesaAnchor(seed);
  if (!a) return null;
  const z = a.cz + MESA_REACH + MESA_TELEPORT_GAP;
  let x = a.cx;
  for (let d = 0; d <= MESA_TELEPORT_PROBE_MAX; d += MESA_TELEPORT_PROBE_STEP) {
    for (const s of [0, 1, -1]) {
      const xx = a.cx + s * d;
      if (getBiome(xx, z, seed) === 'DESERT' && generateHeight(xx, z, seed) > SEA_Y) { x = xx; d = Infinity; break; }
    }
  }
  // ☠️ **y 必须用 `nativeHeightOf`（与 `fillColumn` 同源）**，不是 `generateHeight` ——
  // native_ biome 斑块里两者会差 1，用错会让玩家落点偏一格（悬空或埋进沙里）。
  const y = nativeHeightOf(x, z, seed) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}
