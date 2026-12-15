// src/gen/structures/hedge-maze.js — 树篱迷宫落点（City **北方**第一块沙漠的最平 53×53 窗）
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §4.2 / §4.3
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// ## 为什么锚定 City 而不是丛林要塞（用户裁定 2026-12-03）
// 用户原话：「在 City 北方的第一个沙漠地形（沙漠地形相对平坦）中生成，
//            不要和其他实体建筑重合。」
// ⇒ 参照物是 **City**，经度带取 `cityCx`（x 方向），方向是 **−z**。
//
// ## 为什么沙漠能让地基问题自然消失
// `TERRAIN_HEIGHT_PARAMS.DESERT_FACTOR = 0.5` ⇒ 沙漠高度振幅减半
// ⇒ 实测 span **1~3**（森林是 8~9），sand 墩 942~3788 格 = 产物的 19~78%，
// 跨界落差 max **3** —— 都优于用户已验收的神秘祭坛（87~100%、max 4）。
//
// ☠️ **净距必须严格 > 32**：既有判据是 `wx + HALF >= city.minX - CLEARANCE` 即拒
//   （`jungle-fortress.js:126`）⇒ 搜索窗上界要 **−1**。含等号的窗会放进净距 == 32 的点
//   （seed 31337 实测命中，锚点从 (439,−234) 漂到 (615,−235)）。
//
// ☠️ **平坦度筛选是必需的不是优化**：单变量对照实测（精检上限都 40，只差排序是否按
//   5 点极差）—— 不筛选 **6/8 seed 无解**；加了精检降到 1~2 次且 8/8 有解。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y } from '../../voxel/constants.js';
import { getCityBoundsForSeed } from './city-layout.js';
import {
  getSnowLandInfo, getFrozenMountainInfo, getFrozenMountainCenterInRegion,
  getPlainLandInfo, getPlainLandCenterInRegion, isPlainLandValid,
  getIslandInfo, getIslandCenterInRegion, isIslandValid,
  getPyramidCenterInRegion,
} from './landmarks.js';
import { getRegionSeededCenter } from './region-center.js';
import { LANDMARK_OFFSET, CITY_TRANSITION_SIZE, REGION_SIZE } from './region-config.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from './tarn-zone.js';
import { computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS } from './shallow-water-tarns.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from './arena.js';
import { computeBurningArenaAnchor, BURNING_ARENA_HALF } from './burning-arena.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from './ruined-citadel.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from './jungle-fortress.js';
import { computeWildenDenAnchor, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z } from './wilden-den.js';
import { computeMysticalSiteAnchor, MYSTICAL_SITE_LOCAL_MAX } from './mystical-site.js';
import { computeGiantPyramidAnchor, PYRAMID_HALF } from './giant-pyramid.js';
import { LANDMARK_CLEARANCE } from './landmark-circles.js';
import { hedgeMazeSurfaceYAt } from './hedge-maze-terrain.js';
import {
  HEDGE_MAZE_HALF_X, HEDGE_MAZE_HALF_Z, HEDGE_MAZE_FLOOR_ROW,
  HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
} from './hedge-maze-data.js';

export {
  HEDGE_MAZE_HALF_X, HEDGE_MAZE_HALF_Z,
  HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
} from './hedge-maze-data.js';

/** 向北搜索的最远距离（格）。超过它就不生成（返回 null，不阻断 GEN） */
export const HEDGE_MAZE_MAX_GAP = 2400;

/** 经度搜索半宽（相对 **City 中心 x**，不是丛林要塞） */
export const HEDGE_MAZE_SEARCH_HALF_X = 900;

/** 占地南缘到 City 北界的最小净距（复用 CITY_TRANSITION_SIZE，红线 1 不另写 32） */
const CITY_CLEARANCE = CITY_TRANSITION_SIZE;

/** 粗筛网格步长（格）—— 与既有大结构同口径 */
const COARSE_STEP = 8;

/**
 * 「真实沙漠斑块」的最小粗筛格数。
 *
 * ☠️ **必须设阈值**：原始 4-邻连通分量里有大量 1~2 格碎片（= 8×8~16×16 沙地），
 *    53×53 的迷宫放不进去。100 粗筛格 ≈ 80×80 以上 ⇒ 足够容下占地并留螺旋余量。
 */
export const HEDGE_MAZE_MIN_PATCH_CELLS = 100;

/**
 * 「最平窗」的 span 上限（格）。达到即停止精检。
 *
 * 实测 8/8 seed 都能找到 span ≤ 3 的窗（沙漠振幅减半）；
 * 取 3 让 sand 墩落在产物的 19~78%、跨界落差 max 3（优于祭坛的 4）。
 */
export const HEDGE_MAZE_FLAT_SPAN = 3;

/**
 * 每个斑块的精检预算（次）。
 *
 * ☠️ **5 点估平 + 预算 40 是载荷性的**：单变量对照实测（上限都 40，只差排序）
 *    不按极差排序时 **6/8 seed 无解**（最南的粗筛点逐格全检往往跨 biome 边界）；
 *    按极差升序后精检只需 1~2 次。单次精检 53×53 = 2809 格约 0.2ms。
 */
export const HEDGE_MAZE_EXACT_BUDGET = 40;

/** 斑块数上限（只试最靠城的前 2 块，与祭坛同口径） */
const MAX_PATCHES_TRIED = 2;

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearHedgeMazeCache() {
  anchorMemo.clear();
}

/**
 * 占地内逐格全检：全 DESERT + 全干燥（`generateHeight > SEA_Y`）。
 *
 * ⚠️ 干燥判据与 `fillColumn` 的水体判据同源（红线 1）：`h > SEA_Y` ⟺ 不填体素水；
 * 同时海面平面遮罩也读 `generateHeight` ⇒ 一条判据堵住两处水源。
 *
 * ☠️ **53 奇数 ⇒ ±HALF 就是精确窗口**（与祭坛的偶数边长不对称刻意不同）。
 *    用 ±25 会漏最外一圈 208 列。
 */
function exactFootprint(wx, wz, seed) {
  let minH = Infinity, maxH = -Infinity;
  for (let dz = HEDGE_MAZE_LOCAL_MIN; dz <= HEDGE_MAZE_LOCAL_MAX; dz++) {
    for (let dx = HEDGE_MAZE_LOCAL_MIN; dx <= HEDGE_MAZE_LOCAL_MAX; dx++) {
      const x = wx + dx, z = wz + dz;
      if (getBiome(x, z, seed) !== 'DESERT') return null;
      const h = generateHeight(x, z, seed);
      if (h <= SEA_Y) return null;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  return { minH, maxH, span: maxH - minH };
}

/**
 * 5 点估平（中心 + 四角）：粗筛候选的排序键。
 *
 * ☠️ **只读 5 格而不是 2809 格**：它是**排序启发式**，不是判据 ——
 *    真正的合法性仍由 `exactFootprint` 逐格全检决定（红线 1：判据只有一份）。
 * @returns {number|null} 极差；任一点湿则 null（该候选直接弃）
 */
function flatnessEstimate(wx, wz, seed) {
  let mn = Infinity, mx = -Infinity;
  for (const [dx, dz] of [[0, 0],
    [HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MIN], [HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MIN],
    [HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX], [HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MAX]]) {
    const h = nativeHeightOf(wx + dx, wz + dz, seed);
    if (h <= SEA_Y) return null;
    if (h < mn) mn = h;
    if (h > mx) mx = h;
  }
  return mx - mn;
}

/**
 * 地基级大结构的 AABB 冲突判定（**十一类**：City + 七个既有地标 + 巨型金字塔 + 金字塔地标 + 高台地带）。
 *
 * ☠️ **方向是城北**：判据用占地**南缘** `wz + LOCAL_MAX` 对 City **北界** `city.minZ`。
 *   抄成城南/城东会让**每个**候选都被拒 ⇒ 所有 seed 返回 null，
 *   搜索几毫秒就退出（结构永不生成，且没有任何报错）。
 *
 * ☠️ **AABB 重叠是两轴 AND**：只有一轴超阈值就不重叠。
 *   把 `max(dx−thx, dz−thz)` 当「最近净距」读会误判（本轮设计阶段真实踩过）。
 */
function fixedBlockerAt(wx, wz, city, shallow, arena, burningArena, citadel, jungle, wd, ms, seed) {  if (wz + HEDGE_MAZE_LOCAL_MAX >= city.minZ - CITY_CLEARANCE) return 'city';
  if (shallow &&
      Math.hypot(shallow.wx - wx, shallow.wz - wz) <= SHALLOW_TARN_OUTER_RADIUS + HEDGE_MAZE_HALF_X) {
    return 'shallowTarn';
  }
  if (arena &&
      Math.abs(arena.wx - wx) <= ARENA_HALF_X + HEDGE_MAZE_HALF_X &&
      Math.abs(arena.wz - wz) <= ARENA_HALF_Z + HEDGE_MAZE_HALF_Z) {
    return 'arena';
  }
  if (burningArena &&
      Math.abs(burningArena.wx - wx) <= BURNING_ARENA_HALF + HEDGE_MAZE_HALF_X &&
      Math.abs(burningArena.wz - wz) <= BURNING_ARENA_HALF + HEDGE_MAZE_HALF_Z) {
    return 'burningArena';
  }
  if (citadel &&
      Math.abs(citadel.wx - wx) <= RUINED_CITADEL_HALF_X + HEDGE_MAZE_HALF_X &&
      Math.abs(citadel.wz - wz) <= RUINED_CITADEL_HALF_Z + HEDGE_MAZE_HALF_Z) {
    return 'ruinedCitadel';
  }
  if (jungle &&
      Math.abs(jungle.wx - wx) <= JUNGLE_FORTRESS_HALF_X + HEDGE_MAZE_HALF_X &&
      Math.abs(jungle.wz - wz) <= JUNGLE_FORTRESS_HALF_Z + HEDGE_MAZE_HALF_Z) {
    return 'jungleFortress';
  }
  if (wd &&
      Math.abs(wd.wx - wx) <= WILDEN_DEN_HALF_X + HEDGE_MAZE_HALF_X &&
      Math.abs(wd.wz - wz) <= WILDEN_DEN_HALF_Z + HEDGE_MAZE_HALF_Z) {
    return 'wildenDen';
  }
  if (ms &&
      Math.abs(ms.wx - wx) <= MYSTICAL_SITE_LOCAL_MAX + HEDGE_MAZE_HALF_X &&
      Math.abs(ms.wz - wz) <= MYSTICAL_SITE_LOCAL_MAX + HEDGE_MAZE_HALF_Z) {
    return 'mysticalSite';
  }
  // 高台地带：整圆让路。必须扫占地触及的全部 region
  const rxLo = Math.floor((wx + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rxHi = Math.floor((wx + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  const rzLo = Math.floor((wz + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rzHi = Math.floor((wz + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      // 巨型金字塔（region 级最终锚点）：方↔方 AABB 相交，与 desert-mesa.js 同口径
      const gp = computeGiantPyramidAnchor(rx, rz, seed);
      if (gp &&
          Math.abs(gp.wx - wx) <= PYRAMID_HALF + HEDGE_MAZE_HALF_X &&
          Math.abs(gp.wz - wz) <= PYRAMID_HALF + HEDGE_MAZE_HALF_Z) {
        return 'giantPyramid';
      }
      // region 级金字塔地标（核心 + 过渡带，LANDMARK_CLEARANCE 唯一权威）
      const py = getPyramidCenterInRegion(rx, rz, seed);
      if (py &&
          Math.abs(py.cx - wx) <= LANDMARK_CLEARANCE.pyramid + HEDGE_MAZE_HALF_X &&
          Math.abs(py.cz - wz) <= LANDMARK_CLEARANCE.pyramid + HEDGE_MAZE_HALF_Z) {
        return 'pyramid';
      }
      if (!isTarnZone(rx, rz, seed)) continue;
      const t = computeTarnZone(rx, rz, seed);
      if (!t) continue;
      if (Math.abs(t.cx - wx) <= TARN_ZONE_RADIUS + HEDGE_MAZE_HALF_X &&
          Math.abs(t.cz - wz) <= TARN_ZONE_RADIUS + HEDGE_MAZE_HALF_Z) return 'tarn';
    }
  }
  return null;
}

/**
 * ☠️ **阶段 1 地形整形类地标的占地冲突**（雪原 / 冰封山 / 平地 / 海岛）。
 *
 * 本轮自审实测抓到的真缺陷：seed 88888 的占地内有 **1325 格**落在冰封山
 * （中心 (49,−495)）—— 它在**阶段 1** 就重写地表（snow_grass），而迷宫在阶段 2.98；
 * 产物后写胜但**产物未覆盖的格**会留下 snow_grass/snow_leaves ⇒ 实测 9~14 格外来物。
 *
 * ⚠️ **妖巢/祭坛没拦这四类**（它们靠 FOREST biome 间接避开）；
 *   **DESERT 与冰封山不互斥** ⇒ 本座必须显式拦。
 *
 * ☠️ **不能 import `structure-layout.js`**：它已 import 本文件 ⇒ 循环依赖。
 *   改用与它同源的**纯几何重建**：`getRegionSeededCenter` + `LANDMARK_OFFSET`
 *   （`structure-layout.js` 自己就是这么算 snowLand/frozenMountain 中心的），
 *   再交给 `landmarks.js` 的真实 `get*Info` 判 zone（红线 1：不自写 zone 判据）。
 *
 * ⚠️ 只扫占地触及的 region（最多 2×2），每 region 算一次中心 ⇒ 成本极低。
 */
function terraformBlockerAt(wx, wz, seed) {
  const rxLo = Math.floor((wx + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rxHi = Math.floor((wx + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  const rzLo = Math.floor((wz + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rzHi = Math.floor((wz + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  const probes = [[0, 0],
    [HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MIN], [HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MIN],
    [HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX], [HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MAX]];
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      const c = getRegionSeededCenter(rx, rz, seed);
      const snow = {
        cx: c.centerX + LANDMARK_OFFSET.SNOW_LAND_X, cz: c.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z,
      };
      // ☠️ 冰封山中心走**导出权威**（它带 clampCenterToRegion，自算会漂）
      const fm = getFrozenMountainCenterInRegion(rx, rz, seed);
      // 平地 / 海岛：同样走导出权威 + 各自的 valid 门（与 structure-layout 同口径）
      const pl = getPlainLandCenterInRegion(rx, rz, seed);
      const plainLand = isPlainLandValid(pl.cx, pl.cz, seed) ? pl : null;
      const ic = getIslandCenterInRegion(rx, rz, seed);
      const island = isIslandValid(ic.islandCx, ic.islandCz, seed)
        ? { cx: ic.islandCx, cz: ic.islandCz } : null;
      for (const [dx, dz] of probes) {
        const px = wx + dx, pz = wz + dz;
        if (getSnowLandInfo(px, pz, snow, seed)) return 'snowLand';
        if (getFrozenMountainInfo(px, pz, fm, seed)) return 'frozenMountain';
        if (plainLand && getPlainLandInfo(px, pz, plainLand)) return 'plainLand';
        if (island && getIslandInfo(px, pz, island, seed)) return 'island';
      }
    }
  }
  return null;
}

/**
 * 一个候选点是否**完全合法**（导出供单测复用同一份判据 —— 红线 1）。
 * @returns {{ok:true, minH:number, maxH:number, span:number}|{ok:false, why:string}}
 */
export function hedgeMazeCandidateValid(wx, wz, seed) {
  const city = getCityBoundsForSeed(seed);
  const blocker = fixedBlockerAt(wx, wz, city,
    computeShallowTarnAnchor(seed), computeArenaAnchor(seed),
    computeBurningArenaAnchor(seed), computeRuinedCitadelAnchor(seed),
    computeJungleFortressAnchor(seed), computeWildenDenAnchor(seed),
    computeMysticalSiteAnchor(seed), seed);
  if (blocker) return { ok: false, why: blocker };
  const tf = terraformBlockerAt(wx, wz, seed);
  if (tf) return { ok: false, why: tf };
  const f = exactFootprint(wx, wz, seed);
  if (!f) return { ok: false, why: 'footprint' };
  return { ok: true, minH: f.minH, maxH: f.maxH, span: f.span };
}

/**
 * baseY：使「最不利的那一列」也恰好不被埋的**最小**整体基准。
 *
 * 推导：零埋 ⇔ 每列最低实心 `baseY + (colMinNy − FLOOR_ROW) > nat`
 *   ⇔ `baseY > nat − colMinNy + FLOOR_ROW`；取所有列最大值再 +1。
 *
 * ☠️ **本结构 colMinNy 恒 1、FLOOR_ROW=1** ⇒ 公式退化为 `max(nat) + 1`。
 *    但**仍保留通式**：将来若产物改成有起伏的底座，只改产物不改这里。
 *
 * ☠️ **产物坐标已以中心为原点**（x/z ∈ [−26,26]）⇒ 世界坐标 = anchor + p，
 *    **不得再减 HALF**（妖巢实测双重偏移导致 baseY=−Infinity）。
 *
 * @param {{colMinNy:Map<string,number>}} geo 鸭子类型（不 import -terrain.js，避免循环）
 */
export function hedgeMazeBaseY(wx, wz, seed, geo) {
  let base = -Infinity;
  for (const [ck, lo] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const nat = nativeHeightOf(wx + px, wz + pz, seed);
    const need = nat + 1 - lo + HEDGE_MAZE_FLOOR_ROW;
    if (need > base) base = need;
  }
  return base;
}

/**
 * 树篱迷宫的落点（**每个 seed 恰好一个**）。
 *
 * ## 判据
 *   ① 整个 53×53 占地都是 DESERT biome；
 *   ② 占地逐格 `generateHeight > SEA_Y`（干燥）；
 *   ③ 在 **City 北侧**，占地南缘出城北界且净距 **> CITY_TRANSITION_SIZE**（严格）；
 *   ④ 不与高台/浅水高台/围场/大竞技场/废弃堡垒/丛林要塞/妖巢/**神秘祭坛**、
 *      **巨型金字塔**、**金字塔地标**重叠；
 *   ⑤ 经度带 = `cityCx ± SEARCH_HALF_X`；
 *   ⑥ 只数 **≥MIN_PATCH_CELLS 粗筛格**的斑块（排除碎片）；
 *   ⑦ 斑块排序：**最南缘降序**（最靠城）→ `|x − cityCx|` 升序 → x 升序，取前 2 块；
 *   ⑧ **斑块内按 5 点极差升序**排候选，精检 ≤EXACT_BUDGET 次，取 span 最小者，
 *      span ≤ FLAT_SPAN 即停。
 *
 * ⚠️ **确定性**：tie 用坐标字典序 ⇒ 跨机 / 跨 Worker 结果恒一致（红线 2）。
 *
 * @param {number} seed
 * @param {{colMinNy:Map<string,number>}|null} geo 已加载产物几何
 *   ⚠️ 传 null 时 `floorY` 返回 null —— 调用方须在 GEN 异步段 await loadStructure 后重算。
 * @returns {{wx:number, wz:number, floorY:number|null, minH:number, span:number}|null}
 */
export function computeHedgeMazeAnchor(seed, geo = null) {
  // ☠️ 坐标搜索与 baseY 分开缓存（照妖巢/祭坛）：坐标不依赖产物，baseY 才依赖。
  if (anchorMemo.has(seed)) {
    const cached = anchorMemo.get(seed);
    if (!cached) return null;
    return Object.freeze({
      ...cached,
      floorY: geo ? hedgeMazeBaseY(cached.wx, cached.wz, seed, geo) : null,
    });
  }

  const city = getCityBoundsForSeed(seed);
  const stash = (coords) => {
    if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
    anchorMemo.set(seed, coords);
  };

  const cityCx = Math.round((city.minX + city.maxX) / 2);
  const shallow = computeShallowTarnAnchor(seed);
  const arena = computeArenaAnchor(seed);
  const burningArena = computeBurningArenaAnchor(seed);
  const citadel = computeRuinedCitadelAnchor(seed);
  const jungle = computeJungleFortressAnchor(seed);
  const wd = computeWildenDenAnchor(seed);
  const ms = computeMysticalSiteAnchor(seed);

  // 搜索窗：z 上界 = 城北界 − 本占地南伸 − 净空 − 1（是**最南**的合法 z）
  // ☠️ **−1 是载荷性的**：既有净距判据是严格不等式（`>=` 即拒），
  //   含等号的窗会放进净距 == 32 的点（seed 31337 实测命中）。
  const zHi = city.minZ - HEDGE_MAZE_LOCAL_MAX - CITY_CLEARANCE - 1;
  const zLo = zHi - HEDGE_MAZE_MAX_GAP;
  const xLo = cityCx - HEDGE_MAZE_SEARCH_HALF_X;
  const xHi = cityCx + HEDGE_MAZE_SEARCH_HALF_X;

  const nx = Math.ceil((xHi - xLo) / COARSE_STEP) + 1;
  const nz = Math.ceil((zHi - zLo) / COARSE_STEP) + 1;
  const grid = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const wx = xLo + i * COARSE_STEP, wz = zLo + j * COARSE_STEP;
      grid[i + j * nx] =
        (getBiome(wx, wz, seed) === 'DESERT' && generateHeight(wx, wz, seed) > SEA_Y) ? 1 : 0;
    }
  }

  // 4-邻连通分量：只保留 ≥MIN_PATCH_CELLS 的「真实斑块」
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
      const wx = xLo + i * COARSE_STEP, wz = zLo + j * COARSE_STEP;
      n++; sumX += wx; cells.push([wx, wz]);
      if (wz > south) south = wz;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || ii >= nx || jj < 0 || jj >= nz) continue;
        const kk = ii + jj * nx;
        if (grid[kk] && label[kk] < 0) { label[kk] = id; stack.push(kk); }
      }
    }
    if (n >= HEDGE_MAZE_MIN_PATCH_CELLS) {
      patches.push({ cells, cx: Math.round(sumX / n), south });
    }
  }
  // 「北方第一块」：最南缘降序（最靠城）→ |x − cityCx| 升序 → x 升序
  patches.sort((a, b) =>
    (b.south - a.south) ||
    (Math.abs(a.cx - cityCx) - Math.abs(b.cx - cityCx)) ||
    (a.cx - b.cx));

  const blockerAt = (wx, wz) =>
    fixedBlockerAt(wx, wz, city, shallow, arena, burningArena, citadel, jungle, wd, ms, seed);

  let chosen = null;
  for (const p of patches.slice(0, MAX_PATCHES_TRIED)) {
    // ☠️ 斑块内按 5 点极差升序（不排序会 6/8 seed 无解）
    const scored = [];
    for (const [wx, wz] of p.cells) {
      if (wz > zHi) continue;
      const est = flatnessEstimate(wx, wz, seed);
      if (est === null) continue;
      scored.push({ wx, wz, est });
    }
    scored.sort((a, b) => (a.est - b.est) || (b.wz - a.wz) || (a.wx - b.wx));

    let best = null, exact = 0;
    for (const c of scored) {
      if (exact >= HEDGE_MAZE_EXACT_BUDGET) break;
      exact++;
      if (blockerAt(c.wx, c.wz)) continue;
      if (terraformBlockerAt(c.wx, c.wz, seed)) continue;
      const f = exactFootprint(c.wx, c.wz, seed);
      if (!f) continue;
      if (!best || f.span < best.span ||
          (f.span === best.span && (c.wz > best.wz || (c.wz === best.wz && c.wx < best.wx)))) {
        best = { wx: c.wx, wz: c.wz, ...f };
      }
      if (best.span <= HEDGE_MAZE_FLAT_SPAN) break;
    }
    if (best) { chosen = best; break; }
  }

  if (!chosen) { stash(null); return null; }
  const coords = Object.freeze({
    wx: chosen.wx, wz: chosen.wz, minH: chosen.minH, span: chosen.span,
  });
  stash(coords);
  return Object.freeze({
    ...coords,
    floorY: geo ? hedgeMazeBaseY(coords.wx, coords.wz, seed, geo) : null,
  });
}

/**
 * 占地 AABB 是否与本 region 相交（layout 层裁剪用）。
 *
 * ⚠️ **不能写成「只在锚点所在 region 携带」**：53×53 占地可跨 2×2 个 region，
 * 只让一个 region 携带会让邻区负责的那部分**缺半边**。
 */
export function hedgeMazeOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx + HEDGE_MAZE_LOCAL_MIN, maxX = anchor.wx + HEDGE_MAZE_LOCAL_MAX;
  const minZ = anchor.wz + HEDGE_MAZE_LOCAL_MIN, maxZ = anchor.wz + HEDGE_MAZE_LOCAL_MAX;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 点是否落在占地内（53×53 矩形，本地 [−26,26]）。
 * 唯一权威（红线 1）：apply.js 的撒布剔除与植被让路都用这一份。
 */
export function inHedgeMazeFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= HEDGE_MAZE_LOCAL_MIN && dx <= HEDGE_MAZE_LOCAL_MAX &&
        dz >= HEDGE_MAZE_LOCAL_MIN && dz <= HEDGE_MAZE_LOCAL_MAX) return true;
  }
  return false;
}

// ⚠️ **瞬移落点（`HEDGE_MAZE_TELEPORT_GAP` / `hedgeMazeTeleportPoint`）在 Task 7 加**：
//   它要 import `hedgeMazeSurfaceYAt`（Task 5 的 -terrain.js），在本 Task 就写会形成
//   T4 → T5 的提前依赖（实测：模块不存在 ⇒ import 失败）。
//   祭坛同形：它的 teleport 也在锚点模块里，但那是同一个 Epic 全部写完后的状态。

/**
 * 瞬移落点与占地**南缘**的水平净距（格）。
 *
 * 结构在 City 北侧 ⇒ 落点在其**南**缘（靠城那一侧），玩家面朝北就能看到迷宫。
 * 取 6 的理由同妖巢/祭坛/废弃堡垒：离缘太近被结构挡视线，太远失去方位感。
 */
export const HEDGE_MAZE_TELEPORT_GAP = 6;

/**
 * 瞬移到树篱迷宫的落点（设置面板「迷宫」按钮，用户 2026-12-03：「祭坛右侧」）。
 *
 * 落点 = 占地**南缘**再向南 `HEDGE_MAZE_TELEPORT_GAP` 格、x 取锚点中线。
 *
 * ⚠️ **y 必须用「地表权威」+ 1，不能用 baseY**：
 * 落点比迷宫台面低 2~3 格（实测 8 seed），用 baseY+1 会让玩家**悬空**。
 * 判据转调 `hedgeMazeSurfaceYAt`（地表唯一权威，红线 1），不在此复算。
 *
 * ⚠️ **为什么落点取中线而不对准开口**：南缘正中（本地 x=0）是实心叶墙，
 * 最近的宽开口中心在本地 x=±9。对准它要引入「魔法偏移 −9」（上游开口段的派生值）。
 * 取中线零魔法数、与既有 7 个地标同构，玩家落地后横向走 ≤13 格找门。
 *
 * ⚠️ **不做引道**（spec N4）：落点低 2~3 格 ⇒ 玩家仰视 3~4 格高叶墙，
 * 那**正是迷宫该有的观感**（走进去才知道路）。祭坛同形且用户已验收。
 *
 * ⚠️ **唯一权威**：`Game.teleportToHedgeMaze` 与 E2E 都消费本函数，不得各自复算。
 *
 * @param {number} seed
 * @returns {{x:number, y:number, z:number}|null} 该 seed 没有迷宫时返回 null
 */
export function hedgeMazeTeleportPoint(seed) {
  const a = computeHedgeMazeAnchor(seed);
  if (!a) return null;
  const x = a.wx;
  const z = a.wz + HEDGE_MAZE_LOCAL_MAX + HEDGE_MAZE_TELEPORT_GAP;
  const y = hedgeMazeSurfaceYAt(x, z, seed, a) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}