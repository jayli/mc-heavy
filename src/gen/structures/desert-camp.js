// src/gen/structures/desert-camp.js — 沙漠兵营地带的锚点搜索（P3 Task 1）
//
// 用户 2026-11-29：「在沙漠地带里，末日地堡的地面的旁边的相对空的位置处，建设一个兵营」
// ⇒ 落位在**废弃堡垒（末日地堡）西侧**，紧贴但不重叠，全世界一个，seed 确定性。
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.7 / §4.5
//
// ## 为什么是环形搜索而不是线性扫
// 既有大结构（大竞技场/废弃堡垒/丛林要塞）都从城市边界向一侧线性扫，取「距城市中心最近」。
// 本结构的语义是「**贴废弃堡垒旁边**」⇒ 以堡垒锚点为中心环形展开，取「距堡垒最近」。
// 线性扫会取到「距城市最近」而非「距堡垒最近」，两者在堡垒偏 z 时差别很大。
//
// ## 避让 6 类地基级结构（⚠️ 含丛林要塞）
// 城市 / 废弃堡垒 / **丛林要塞** / 大竞技场 / 围场 / 浅水高台 / 高台地带。
// ⚠️ **丛林要塞也在城西**（`JUNGLE_FORTRESS_HALF_X=80 / HALF_Z=77`）——
//    P0 的选址探针漏了它，本轮补上。漏避让会让两个大结构静默互相穿插
//    （锚点层各自认为对方不存在，而光栅化是后写胜，方块层面看不出是避让漏了）。
// ⚠️ **不避让废弃堡垒本身**（用户要贴它），但搜索起点已含它的半宽 ⇒ 几何上保证不重叠。
//
// ## 两条粗筛实测坑（照 ruined-citadel.js:305 的教训）
//   ① **必须用 floor 而不是 ceil**：粗筛只能是精检的**必要条件**（覆盖范围更小 = 更宽）。
//      ceil 会让粗筛覆盖超出精检 ⇒ 「精检内全合法但粗筛多出来那圈有非沙漠」的点被误杀。
//   ② **网格必须向四周外扩 gi 格**：coarseOk 要查候选的 ±gi 邻域，若网格只覆盖搜索窗本身，
//      窗边缘候选的邻域会越界 → 返回 false → 合法候选被静默误杀。
//
// Worker 同构（红线 8）：无 DOM、无 three、不自建 Worker。
import { generateHeight } from '../terrain.js';
import { getBiome } from '../noise.js';
import { SEA_Y } from '../../voxel/constants.js';
import { REGION_SIZE, CITY_TRANSITION_SIZE, LANDMARK_OFFSET } from './region-config.js';
import { computeRegionLocalGiantPyramid, PYRAMID_HALF } from './giant-pyramid.js';
import { computeSkyCandidates } from './sky-structures.js';
import { getRegionSeededCenter } from './region-center.js';
import { LANDMARK_CLEARANCE } from './landmark-circles.js';
import {
  getPyramidCenterInRegion, getFrozenMountainCenterInRegion,
  getPlainLandCenterInRegion, getIslandCenterInRegion,
} from './landmarks.js';
import { getCityBoundsForSeed } from './city-layout.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from './ruined-citadel.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from './jungle-fortress.js';
import { computeBurningArenaAnchor, BURNING_ARENA_HALF } from './burning-arena.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from './arena.js';
import { computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS } from './shallow-water-tarns.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from './tarn-zone.js';
import {
  DESERT_CAMP_HALF, DESERT_CAMP_SPANS, DESERT_CAMP_MAX_GAP, DESERT_CAMP_MAX_HEIGHT,
} from './desert-camp-data.js';

const CITY_CLEARANCE = CITY_TRANSITION_SIZE;
/** 粗筛网格步长（照既有大结构口径） */
const COARSE_STEP = 8;
/** 环形搜索的净距步长与角度步长（确定性遍历顺序） */
const GAP_STEP = 6;
const DEG_STEP = 10;
const ANCHOR_MEMO_MAX = 64;
const anchorMemo = new Map();

/** 清缓存（单测用：验确定性时必须先清，否则第二次读的是缓存） */
export function clearDesertCampCache() { anchorMemo.clear(); }

/**
 * 逐格精检占地：全沙漠 + 全干燥 + 高差 ≤ span。
 * ⚠️ 步进 1（不是粗筛的 COARSE_STEP）—— 这是「精」检的定义。
 */
function exactFootprint(wx, wz, span, seed) {
  let minH = Infinity, maxH = -Infinity;
  for (let dz = -DESERT_CAMP_HALF; dz <= DESERT_CAMP_HALF; dz++) {
    for (let dx = -DESERT_CAMP_HALF; dx <= DESERT_CAMP_HALF; dx++) {
      if (getBiome(wx + dx, wz + dz, seed) !== 'DESERT') return null;
      const h = generateHeight(wx + dx, wz + dz, seed);
      if (h <= SEA_Y) return null;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
      if (maxH - minH > span) return null;   // 早退
    }
  }
  return { minH, maxH, span: maxH - minH };
}

/**
 * 地基级结构的 AABB 冲突判定（6 类，**不含废弃堡垒**）。
 *
 * ⚠️ 废弃堡垒不在此列：营地要贴它旁边，搜索起点 `R = RC_HALF_X + HALF + gap` 已含它的半宽
 * ⇒ 几何上保证不重叠。把它也当避让项会让**每个**候选都被拒（同 ruined-citadel 记的
 * 「照抄大竞技场那行方向搞反 ⇒ 8/8 seed 返回 null」那类坑）。
 *
 * @returns {string|null} 冲突原因（诊断用），无冲突返回 null
 */
function fixedBlockerAt(wx, wz, city, jf, ba, ar, st, seed) {
  // ① 城市：整个占地都要出城（营地在城西 ⇒ 判东缘对城市西界）
  if (wx + DESERT_CAMP_HALF >= city.minX - CITY_CLEARANCE) return 'city';
  // ② 丛林要塞（也在城西！P0 探针漏了这条）
  if (jf && Math.abs(jf.wx - wx) <= JUNGLE_FORTRESS_HALF_X + DESERT_CAMP_HALF
    && Math.abs(jf.wz - wz) <= JUNGLE_FORTRESS_HALF_Z + DESERT_CAMP_HALF) return 'jungleFortress';
  // ③ 大竞技场（城东，理论不可能撞，但判据必须在跑）
  if (ba && Math.abs(ba.wx - wx) <= BURNING_ARENA_HALF + DESERT_CAMP_HALF
    && Math.abs(ba.wz - wz) <= BURNING_ARENA_HALF + DESERT_CAMP_HALF) return 'burningArena';
  // ④ 围场（城南门外）—— x/z 半宽不同，分开比
  if (ar && Math.abs(ar.wx - wx) <= ARENA_HALF_X + DESERT_CAMP_HALF
    && Math.abs(ar.wz - wz) <= ARENA_HALF_Z + DESERT_CAMP_HALF) return 'arena';
  // ⑤ 浅水高台：整形区（含缓坡）整圆让路
  if (st && Math.hypot(st.wx - wx, st.wz - wz) <= SHALLOW_TARN_OUTER_RADIUS + DESERT_CAMP_HALF) {
    return 'shallowTarn';
  }
  // ⑥ 高台地带：扫占地触及的全部 region（91 格可跨 2×2 个 region）
  const rxLo = Math.floor((wx - DESERT_CAMP_HALF) / REGION_SIZE);
  const rxHi = Math.floor((wx + DESERT_CAMP_HALF) / REGION_SIZE);
  const rzLo = Math.floor((wz - DESERT_CAMP_HALF) / REGION_SIZE);
  const rzHi = Math.floor((wz + DESERT_CAMP_HALF) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      if (!isTarnZone(rx, rz, seed)) continue;
      const t = computeTarnZone(rx, rz, seed);
      if (!t) continue;
      if (Math.abs(t.cx - wx) <= TARN_ZONE_RADIUS + DESERT_CAMP_HALF
        && Math.abs(t.cz - wz) <= TARN_ZONE_RADIUS + DESERT_CAMP_HALF) return 'tarn';
    }
  }
  return null;
}

/**
 * 一个候选点是否**完全合法**（导出供单测复用同一份判据 —— 红线 1）。
 *
 * ⚠️ 为什么必须导出：单测要钉「锚点合法」，就得能判「另一个点合不合法」。
 * 若测试自己写一份判据会与搜索侧漂移 —— 大竞技场实测踩过（测试漏了城市净距判据，
 * 把被城市挡掉的点当成「更近的合法候选」报假 FAIL）。
 *
 * @returns {{ok:true, minH:number, maxH:number, span:number}|{ok:false, why:string}}
 */
export function desertCampCandidateValid(wx, wz, span, seed) {
  const city = getCityBoundsForSeed(seed);
  const blocker = fixedBlockerAt(wx, wz, city,
    computeJungleFortressAnchor(seed), computeBurningArenaAnchor(seed),
    computeArenaAnchor(seed), computeShallowTarnAnchor(seed), seed);
  if (blocker) return { ok: false, why: blocker };
  // 废弃堡垒：不避让但要保证不重叠（搜索起点已含其半宽，这里兜底核验）
  const rc = computeRuinedCitadelAnchor(seed);
  if (rc && Math.abs(rc.wx - wx) <= RUINED_CITADEL_HALF_X + DESERT_CAMP_HALF
    && Math.abs(rc.wz - wz) <= RUINED_CITADEL_HALF_Z + DESERT_CAMP_HALF) {
    return { ok: false, why: 'ruinedCitadelOverlap' };
  }
  const f = exactFootprint(wx, wz, span, seed);
  if (!f) return { ok: false, why: 'biomeOrHeight' };
  return { ok: true, ...f };
}

/**
 * 沙漠兵营地带的落点（**每个 seed 恰好一个**）。
 *
 * 环形搜索：以废弃堡垒锚点为中心，净距从 GAP_STEP 起逐圈外扩到 MAX_GAP，
 * 每圈按角度 0→350 步进 DEG_STEP 遍历（确定性）。先严后松遍历 SPANS。
 *
 * @returns {{wx:number, wz:number, floorY:number, span:number}|null} 找不到返回 null（不阻断 GEN）
 *
 * ## 实测（8 seed，先严后松档） * | seed | camp (wx,wz) | floorY | span | 距堡垒 |
 * |---|---|---:|---:|---:|
 * | 12345 | (-640,-71) | 4 | 5 | 171 |
 * | 99999 | (-233,197) | -1 | 7 | 105 |
 * | 1 | (-236,297) | 4 | 5 | 165 |
 * | 7 | (-98,282) | -1 | 6 | 153 |
 * | 2026 | (-376,186) | 4 | 5 | 177 |
 * | 31337 | (-149,464) | -1 | 8 | 105 |
 * | 42 | (-179,241) | -1 | 7 | 111 |
 * | 8888 | (-325,201) | 4 | 5 | 171 |
 *
 * ⚠️ **距堡垒 105~177 而不是紧贴**：AABB 不重叠要求 dx 或 dz 超「两半宽之和」
 *    （53+45=98 / 54+45=99），而斜方向候选要同时满足两个轴 ⇒ 实际净距比纸面大。
 *    用户说「旁边的相对空的位置」，105~177 格（约 6~11 个 chunk）仍在「旁边」语义内。
 *
 * ## layout 耗时实测（P4，交替对照 ON/OFF 各 2 轮）
 * ON 中位 **13.84ms/region** vs OFF（不算 dcSuppress）**12.80** ⇒ 本结构增 ~1.04ms（8%）。
 * 廉价距离门有效：远处 region **0.0002ms/次**，49 个 region 中 48 个全 false 早退。
 * ⇒ 增量主要来自**锚点搜索本身**（环形候选 + 逐格精检），不是压制函数。
 * ⚠️ 锚点有 memo（上限 64），同 seed 只算一次；上面对照是清缓存后的冷启动口径。
 */
export function computeDesertCampAnchor(seed) {
  if (anchorMemo.has(seed)) return anchorMemo.get(seed);

  const rc = computeRuinedCitadelAnchor(seed);
  // 堡垒无落点时本结构也不生成（它的位置语义依赖堡垒）。实测 8/8 seed 堡垒都有解。
  if (!rc) { anchorMemo.set(seed, null); return null; }

  const city = getCityBoundsForSeed(seed);
  const jf = computeJungleFortressAnchor(seed);
  const ba = computeBurningArenaAnchor(seed);
  const ar = computeArenaAnchor(seed);
  const st = computeShallowTarnAnchor(seed);

  // 粗筛网格：覆盖「堡垒周围 R_max 环形域」的外接方形，**向四周外扩 gi 格**
  // ⚠️ floor 不是 ceil（见文件头坑 ①）
  const gi = Math.floor(DESERT_CAMP_HALF / COARSE_STEP);
  const rMax = Math.max(RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z)
    + DESERT_CAMP_HALF + DESERT_CAMP_MAX_GAP;
  const gx0 = rc.wx - rMax - gi * COARSE_STEP;
  const gz0 = rc.wz - rMax - gi * COARSE_STEP;
  const span = 2 * (rMax + gi * COARSE_STEP);
  const nx = Math.ceil(span / COARSE_STEP) + 1;
  const nz = nx;

  const desert = new Uint8Array(nx * nz);
  const hgt = new Float32Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const wx = gx0 + i * COARSE_STEP, wz = gz0 + j * COARSE_STEP;
      desert[i + j * nx] = getBiome(wx, wz, seed) === 'DESERT' ? 1 : 0;
      hgt[i + j * nx] = generateHeight(wx, wz, seed);
    }
  }

  /** 粗筛：网格邻域内全沙漠 + 全干燥 + 高差 ≤ span（必要条件，命中后仍精检） */
  const coarseOk = (wx, wz, spanLimit) => {
    const i = Math.round((wx - gx0) / COARSE_STEP);
    const j = Math.round((wz - gz0) / COARSE_STEP);
    let mn = Infinity, mx = -Infinity;
    for (let dj = -gi; dj <= gi; dj++) {
      const jj = j + dj;
      if (jj < 0 || jj >= nz) return false;
      for (let di = -gi; di <= gi; di++) {
        const ii = i + di;
        if (ii < 0 || ii >= nx) return false;
        const k = ii + jj * nx;
        if (!desert[k]) return false;
        const h = hgt[k];
        if (h <= SEA_Y) return false;
        if (h < mn) mn = h;
        if (h > mx) mx = h;
        if (mx - mn > spanLimit) return false;
      }
    }
    return true;
  };

  // 候选环：净距升序 × 角度升序（确定性；「最近」语义由净距升序保证）
  //
  // ⚠️ **环形半径必须用堡垒的 max(HALF_X, HALF_Z)**，且候选还要过 AABB 不重叠检查：
  //    AABB 重叠的条件是「dx ≤ 阈值X **且** dz ≤ 阈值Z」，而环形只保证**欧氏距离**。
  //    斜方向的候选即使 R 足够大，dx 与 dz 也可能**两个都不超阈值** ⇒ 仍然重叠。
  //    实测 seed 31337：dx=67 ≤ 98、dz=80 ≤ 99 ⇒ 重叠（单测抓到）。
  //    故必须显式跑 AABB 判据，不能只靠半径。
  const rcHalfMax = Math.max(RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z);
  const rcClears = (wx, wz) => {
    const dx = Math.abs(wx - rc.wx), dz = Math.abs(wz - rc.wz);
    // 不重叠 = 至少一个轴超出阈值和
    return dx > RUINED_CITADEL_HALF_X + DESERT_CAMP_HALF
      || dz > RUINED_CITADEL_HALF_Z + DESERT_CAMP_HALF;
  };
  const candidates = [];
  for (let gap = GAP_STEP; gap <= DESERT_CAMP_MAX_GAP; gap += GAP_STEP) {
    const R = rcHalfMax + DESERT_CAMP_HALF + gap;
    for (let deg = 0; deg < 360; deg += DEG_STEP) {
      const rad = deg * Math.PI / 180;
      const wx = Math.round(rc.wx + R * Math.cos(rad));
      const wz = Math.round(rc.wz + R * Math.sin(rad));
      if (!rcClears(wx, wz)) continue;   // 斜方向仍可能 AABB 重叠，显式剔除
      candidates.push([wx, wz]);
    }
  }

  // 先严后松：取第一个有解的 span 档（相对平坦优先 + 必须生成兜底）
  let result = null;
  for (const spanLimit of DESERT_CAMP_SPANS) {
    for (const [wx, wz] of candidates) {
      if (!coarseOk(wx, wz, spanLimit)) continue;
      if (fixedBlockerAt(wx, wz, city, jf, ba, ar, st, seed)) continue;
      const f = exactFootprint(wx, wz, spanLimit, seed);
      if (!f) continue;
      result = Object.freeze({ wx, wz, floorY: f.minH, span: f.span });
      break;
    }
    if (result) break;
  }
  if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
  anchorMemo.set(seed, result);
  return result;
}

/**
 * 逐格占地判据（**唯一权威**，与阶段 2.7 撒布剔除 / 植被让路共用同一份 —— 红线 1）。
 * ⚠️ 只判占地（±HALF），**不含缓坡**：缓坡是地形过渡，其上的植被照常生长。
 */
export function inDesertCampFootprint(wx, wz, anchors) {
  for (const a of anchors) {
    if (!a) continue;
    if (Math.abs(wx - a.wx) <= DESERT_CAMP_HALF && Math.abs(wz - a.wz) <= DESERT_CAMP_HALF) return true;
  }
  return false;
}

/** 占地是否与某 region 相交（供 layout 携带裁剪，照 burningArenaOverlapsRegion） */
export function desertCampOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx - DESERT_CAMP_HALF, maxX = anchor.wx + DESERT_CAMP_HALF;
  const minZ = anchor.wz - DESERT_CAMP_HALF, maxZ = anchor.wz + DESERT_CAMP_HALF;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}
/**
 * 本结构要压制哪些地标（layout 层用，照 `ruinedCitadelSuppressedLandmarks`）。
 *
 * ⚠️ **廉价距离门是性能关键**（ruined-citadel.js:490 记的实测教训）：本函数对**每个** region
 * 都会被 `computeRegionLayout` 调用，而它内部要调 `computeRegionLocalGiantPyramid`（扫全区
 * 沙漠）与 `computeSkyCandidates`（两个都是重函数）。不加门时废弃堡垒那次让
 * `computeRegionLayout` 从 7.81 → 8.57ms/region，而 layout 在 GEN 计时路径上被 9 个邻域
 * region 各调一次 ⇒ 会让 `lake-ripple.spec` 的波纹测量窗口被 layout 占满。
 *
 * ⚠️ **必须用「圆↔矩形相交」而不是「地标中心在占地内」**（大竞技场实测真缺陷）：
 * 地标是「中心 + 半径」的圆，占地是矩形。plainLand 中心可能在占地外 1 格但半径 15
 * 伸进来 ⇒ 中心判据漏压，实测 16 格植被穿模。
 *
 * @returns {{pyramid:boolean, frozenMountain:boolean, plainLand:boolean, island:boolean,
 *           snowLand:boolean, giantPyramid:boolean, skyIslands:boolean}}
 */
export function desertCampSuppressedLandmarks(anchor, regionX, regionZ, seed) {
  const out = {
    pyramid: false, frozenMountain: false, plainLand: false, island: false,
    snowLand: false, giantPyramid: false, skyIslands: false,
  };
  if (!anchor) return out;
  const H = DESERT_CAMP_HALF;   // 营地方形对称 ⇒ x/z 同一个半宽

  // 廉价门：region AABB 到营地矩形的最近距离 > 最大地标触及半径 ⇒ 全 false
  const MAX_REACH = Math.max(...Object.values(LANDMARK_CLEARANCE)) + PYRAMID_HALF;
  const regionMinX = regionX * REGION_SIZE, regionMaxX = regionMinX + REGION_SIZE - 1;
  const regionMinZ = regionZ * REGION_SIZE, regionMaxZ = regionMinZ + REGION_SIZE - 1;
  const gapX = Math.max(0, (anchor.wx - H) - regionMaxX, regionMinX - (anchor.wx + H));
  const gapZ = Math.max(0, (anchor.wz - H) - regionMaxZ, regionMinZ - (anchor.wz + H));
  if (Math.hypot(gapX, gapZ) > MAX_REACH) return out;

  /** 圆↔矩形相交（地标圆心到营地矩形的最近距离 ≤ 半径） */
  const hits = (cx, cz, r) => {
    const dx = Math.max(0, Math.abs(cx - anchor.wx) - H);
    const dz = Math.max(0, Math.abs(cz - anchor.wz) - H);
    return Math.hypot(dx, dz) <= r;
  };

  const py = getPyramidCenterInRegion(regionX, regionZ, seed);
  if (py && hits(py.cx, py.cz, LANDMARK_CLEARANCE.pyramid)) out.pyramid = true;
  const fm = getFrozenMountainCenterInRegion(regionX, regionZ, seed);
  if (fm && hits(fm.cx, fm.cz, LANDMARK_CLEARANCE.frozenMountain)) out.frozenMountain = true;
  const plain = getPlainLandCenterInRegion(regionX, regionZ, seed);
  if (plain && hits(plain.cx, plain.cz, LANDMARK_CLEARANCE.plainLand)) out.plainLand = true;
  const isl = getIslandCenterInRegion(regionX, regionZ, seed);
  if (isl && hits(isl.islandCx, isl.islandCz, LANDMARK_CLEARANCE.island)) out.island = true;
  const raw = getRegionSeededCenter(regionX, regionZ, seed);
  if (hits(raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X, raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z,
    LANDMARK_CLEARANCE.snowLand)) {
    out.snowLand = true;
  }
  // 巨型金字塔：方形占地，用方↔方相交（与 inGiantPyramidFootprint 同口径）
  const gp = computeRegionLocalGiantPyramid(regionX, regionZ, seed);
  if (gp && Math.abs(gp.wx - anchor.wx) <= PYRAMID_HALF + H
    && Math.abs(gp.wz - anchor.wz) <= PYRAMID_HALF + H) out.giantPyramid = true;
  // 空岛：本结构最高点是灯塔顶 floorY + 28（实测 world y ≈ 24~32），空岛底 y≥40
  // ⇒ 当前恒不相撞。⚠️ 仍保留判据（照废弃堡垒 DR-6）：将来加高建筑时自动生效。
  const topY = anchor.floorY + DESERT_CAMP_MAX_HEIGHT;
  const sky = computeSkyCandidates(regionX, regionZ, seed).skyIslands;
  for (let i = 0; i < sky.length; i += 5) {
    const ox = sky[i] * 16 + 8, oz = sky[i + 1] * 16 + 8;
    const bottomY = sky[i + 2], radius = sky[i + 3];
    if (Math.abs(ox - anchor.wx) > radius + H) continue;
    if (Math.abs(oz - anchor.wz) > radius + H) continue;
    if (bottomY <= topY) { out.skyIslands = true; break; }
  }
  return out;
}
