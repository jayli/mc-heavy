// src/gen/structures/xiuxian.js — 修仙山庄落点（城北「恶地所在的沙漠带」→ 逐带向北顺延）
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md §2.3 / §2.4
// 上游：用户提供 `/Users/bachi/Downloads/修仙山庄.schem`（1:1 复刻，183×187 占地，153 层）。
//
// ## 选址口径（用户 2026-12-21）
// 「放在恶地所在的沙漠地界（City 北方第一沙漠带，迷宫/恶地/宫殿同带），不和恶地、迷宫、宫殿
//  重叠；沙漠常规建筑（金字塔/沙漠神殿/沙漠村庄）避让山庄；面积不够就换到迷宫所在的沙漠更靠北
//  的一块沙漠」。
//
// ## 算法（与 palace.js 骨架同源，两处关键差异）
//  ① **窗扫描用 S=4 积分图**（不是 8 格粗筛）：183×187 的窗要 23×24 全沙漠粗筛格，8 格网格对齐
//     实测 14 seed 仅 4/14 有解 ⇒ 改为 S=4 前缀和枚举全部窗（14/14）。
//  ② **循环地标用「压制」而不是「避让」**（照 burning-arena.js 先例）：避让时 14 seed 只有 12/14
//     （6409090/42 被区域金字塔/冰封山挡死）；循环内容压制一次零内容损失。且消掉
//     `xiuxian → giant-pyramid → landmark-circles → xiuxian` 循环依赖。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y } from '../../voxel/constants.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { scanDesertBands } from './desert-bands.js';
import { REGION_SIZE, LANDMARK_OFFSET, CITY_TRANSITION_SIZE } from './region-config.js';
import { getRegionSeededCenter } from './region-center.js';
import { computeHedgeMazeAnchor, HEDGE_MAZE_LOCAL_MAX } from './hedge-maze.js';
import { computeDesertMesaAnchor, MESA_REACH } from './desert-mesa.js';
import { computePalaceAnchor, PALACE_HALF_X, PALACE_HALF_Z } from './palace.js';
import { computeEndCityAnchor } from './end-city.js';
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
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from './tarn-zone.js';
import { isEnclaveZone, computeEnclaveZone } from './enclave-zone.js';
import {
  getPyramidCenterInRegion, getFrozenMountainCenterInRegion, getPlainLandCenterInRegion,
  isPlainLandValid, getIslandCenterInRegion, isIslandValid,
} from './landmarks.js';
import {
  XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
  XIUXIAN_HALF_X, XIUXIAN_HALF_Z, XIUXIAN_FLOOR_ROW, XIUXIAN_TOP_DY,
  XIUXIAN_MAX_GAP, XIUXIAN_SEARCH_HALF_X, XIUXIAN_MIN_PATCH_CELLS,
  XIUXIAN_FLAT_TARGET, XIUXIAN_EXACT_BUDGET,
  XIUXIAN_TELEPORT_GAP, XIUXIAN_TELEPORT_PROBE_MAX, XIUXIAN_TELEPORT_PROBE_STEP,
} from './xiuxian-data.js';

export {
  XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
  XIUXIAN_HALF_X, XIUXIAN_HALF_Z, XIUXIAN_FLOOR_ROW,
} from './xiuxian-data.js';

/** 窗扫描网格步长（S=4；见文件头 ①） */
const WINDOW_STEP = 4;

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearXiuxianCache() {
  anchorMemo.clear();
}

/** AABB 相交（两轴 AND） */
function rectNear(ax, az, hx, hz, bx, bz, bhx, bhz) {
  return Math.abs(ax - bx) <= hx + bhx && Math.abs(az - bz) <= hz + bhz;
}

/**
 * 候选点被哪些**唯一结构**挡掉（返回全部原因，供单测逐类断言）。
 * 循环地标（区域金字塔/冰封山/雪原/平地/海岛/巨型金字塔/空岛）**不在避让清单里** ——
 * 它们由 `xiuxianSuppressedLandmarks` 压制（照 burning-arena 先例）。
 */
function blockersAt(wx, wz, seed, ctx) {
  const out = new Set();
  const { city, hm, dm, pl, ec, shallow, arena, burning, citadel, jungle, wd, ms } = ctx;
  if (wz + XIUXIAN_LOCAL_MAX_Z >= city.minZ - CITY_TRANSITION_SIZE) out.add('city');
  if (hm && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, hm.wx, hm.wz, HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MAX)) out.add('hedgeMaze');
  if (dm) {
    const gx = Math.max(0, Math.abs(wx - dm.cx) - XIUXIAN_HALF_X);
    const gz = Math.max(0, Math.abs(wz - dm.cz) - XIUXIAN_HALF_Z);
    if (Math.hypot(gx, gz) <= MESA_REACH) out.add('desertMesa');
  }
  if (pl && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, pl.wx, pl.wz, PALACE_HALF_X, PALACE_HALF_Z)) out.add('palace');
  if (ec && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, ec.wx, ec.wz, 67, 43)) out.add('endCity');
  if (shallow && Math.hypot(shallow.wx - wx, shallow.wz - wz) <= SHALLOW_TARN_OUTER_RADIUS + Math.hypot(XIUXIAN_HALF_X, XIUXIAN_HALF_Z)) out.add('shallowTarn');
  if (arena && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, arena.wx, arena.wz, ARENA_HALF_X, ARENA_HALF_Z)) out.add('arena');
  if (burning && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, burning.wx, burning.wz, BURNING_ARENA_HALF, BURNING_ARENA_HALF)) out.add('burningArena');
  if (citadel && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, citadel.wx, citadel.wz, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z)) out.add('ruinedCitadel');
  if (jungle && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, jungle.wx, jungle.wz, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z)) out.add('jungleFortress');
  if (wd && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, wd.wx, wd.wz, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z)) out.add('wildenDen');
  if (ms && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, ms.wx, ms.wz, MYSTICAL_SITE_LOCAL_MAX, MYSTICAL_SITE_LOCAL_MAX)) out.add('mysticalSite');

  const rxLo = Math.floor((wx + XIUXIAN_LOCAL_MIN_X) / REGION_SIZE);
  const rxHi = Math.floor((wx + XIUXIAN_LOCAL_MAX_X) / REGION_SIZE);
  const rzLo = Math.floor((wz + XIUXIAN_LOCAL_MIN_Z) / REGION_SIZE);
  const rzHi = Math.floor((wz + XIUXIAN_LOCAL_MAX_Z) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      if (isTarnZone(rx, rz, seed)) {
        const t = computeTarnZone(rx, rz, seed);
        if (t && rectNear(wx, wz, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, t.cx, t.cz, TARN_ZONE_RADIUS, TARN_ZONE_RADIUS)) out.add('tarn');
      }
      if (isEnclaveZone(rx, rz, seed)) {
        const z = computeEnclaveZone(seed);
        if (z && Math.hypot(z.cx - wx, z.cz - wz) <= z.radius + Math.hypot(XIUXIAN_HALF_X, XIUXIAN_HALF_Z)) out.add('enclave');
      }
    }
  }
  return out;
}

/** 占地矩形逐格全检：全 DESERT + 干燥（generateHeight 与 nativeHeightOf 都 > SEA_Y） */
function exactFootprint(wx, wz, seed) {
  let minH = Infinity, maxH = -Infinity;
  for (let dz = XIUXIAN_LOCAL_MIN_Z; dz <= XIUXIAN_LOCAL_MAX_Z; dz++) {
    for (let dx = XIUXIAN_LOCAL_MIN_X; dx <= XIUXIAN_LOCAL_MAX_X; dx++) {
      const x = wx + dx, z = wz + dz;
      if (getBiome(x, z, seed) !== 'DESERT') return null;
      if (generateHeight(x, z, seed) <= SEA_Y) return null;
      const h = nativeHeightOf(x, z, seed);
      if (h <= SEA_Y) return null;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  return { minH, maxH, span: maxH - minH };
}

/**
 * 修仙山庄落点（每个 seed 恰好一处，或 null）。
 *
 * 逐带顺延：带 0（最靠 City / 恶地所在带）→ 带 1 → …，直到某带里出现合法窗。
 * 带内用 **S=4 积分图**枚举全部 183×187 全沙漠窗，按 (wz 降序, |wx−cityCx| 升序, wx 升序) 排；
 * 逐个 `blockersAt` → `exactFootprint`，取 span 最小者（`span ≤ FLAT_TARGET=10` 即停 ——
 * 实测合法窗 span 恒 10 ⇒ 即「首个合法候选胜」）。
 *
 * @param {number} seed
 * @returns {{wx:number, wz:number, floorY:number, topY:number, minH:number, maxH:number,
 *            span:number, bandIndex:number}|null}
 */
export function computeXiuxianAnchor(seed) {
  if (anchorMemo.has(seed)) return anchorMemo.get(seed);
  const stash = (v) => {
    if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
    anchorMemo.set(seed, v);
    return v;
  };

  const { city, cityCx, bands } = scanDesertBands(seed, {
    halfZ: XIUXIAN_HALF_Z,
    maxGap: XIUXIAN_MAX_GAP,
    searchHalfX: XIUXIAN_SEARCH_HALF_X,
    minPatchCells: XIUXIAN_MIN_PATCH_CELLS,
  });
  if (bands.length === 0) return stash(null);
  const ctx = {
    city,
    hm: computeHedgeMazeAnchor(seed),
    dm: computeDesertMesaAnchor(seed),
    pl: computePalaceAnchor(seed),
    ec: computeEndCityAnchor(seed),
    shallow: computeShallowTarnAnchor(seed),
    arena: computeArenaAnchor(seed),
    burning: computeBurningArenaAnchor(seed),
    citadel: computeRuinedCitadelAnchor(seed),
    jungle: computeJungleFortressAnchor(seed),
    wd: computeWildenDenAnchor(seed),
    ms: computeMysticalSiteAnchor(seed),
  };
  const W = XIUXIAN_LOCAL_MAX_X - XIUXIAN_LOCAL_MIN_X + 1; // 183
  const D = XIUXIAN_LOCAL_MAX_Z - XIUXIAN_LOCAL_MIN_Z + 1; // 187
  const w = Math.ceil(W / WINDOW_STEP), h = Math.ceil(D / WINDOW_STEP);

  for (let bandIndex = 0; bandIndex < bands.length; bandIndex++) {
    const band = bands[bandIndex];
    for (const p of band.patches) {
      if (p.maxX - p.minX + 1 < W || p.maxZ - p.minZ + 1 < D) continue;
      // S=4 积分图：枚举本斑块内全部全沙漠窗中心
      const nx = Math.floor((p.maxX - p.minX) / WINDOW_STEP) + 1;
      const nz = Math.floor((p.maxZ - p.minZ) / WINDOW_STEP) + 1;
      if (nx < 1 || nz < 1) continue;
      const grid = new Uint8Array(nx * nz);
      for (let j = 0; j < nz; j++) {
        const z = p.minZ + j * WINDOW_STEP;
        for (let i = 0; i < nx; i++) {
          const x = p.minX + i * WINDOW_STEP;
          grid[i + j * nx] = (getBiome(x, z, seed) === 'DESERT' && generateHeight(x, z, seed) > SEA_Y) ? 1 : 0;
        }
      }
      const pre = new Int32Array((nx + 1) * (nz + 1));
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          pre[(j + 1) * (nx + 1) + (i + 1)] = grid[i + j * nx]
            + pre[j * (nx + 1) + (i + 1)] + pre[(j + 1) * (nx + 1) + i] - pre[j * (nx + 1) + i];
        }
      }
      const cands = [];
      for (let j = 0; j + h <= nz; j++) {
        for (let i = 0; i + w <= nx; i++) {
          const sum = pre[(j + h) * (nx + 1) + (i + w)] - pre[j * (nx + 1) + (i + w)]
            - pre[(j + h) * (nx + 1) + i] + pre[j * (nx + 1) + i];
          if (sum !== w * h) continue;
          const wx = p.minX + i * WINDOW_STEP + XIUXIAN_HALF_X;
          const wz = p.minZ + j * WINDOW_STEP + XIUXIAN_HALF_Z;
          cands.push({ wx, wz });
        }
      }
      cands.sort((a, b) => (b.wz - a.wz)
        || (Math.abs(a.wx - cityCx) - Math.abs(b.wx - cityCx))
        || (a.wx - b.wx));
      let best = null, exact = 0;
      for (const c of cands) {
        if (exact >= XIUXIAN_EXACT_BUDGET) break;
        if (blockersAt(c.wx, c.wz, seed, ctx).size > 0) continue;
        exact++;
        const f = exactFootprint(c.wx, c.wz, seed);
        if (!f) continue;
        if (!best || f.span < best.span
            || (f.span === best.span && (c.wz > best.wz
              || (c.wz === best.wz && Math.abs(c.wx - cityCx) < Math.abs(best.wx - cityCx))))) {
          best = { wx: c.wx, wz: c.wz, ...f };
        }
        if (best.span <= XIUXIAN_FLAT_TARGET) break;
      }
      if (best) {
        const floorY = best.maxH + 1;
        return stash(Object.freeze({
          wx: best.wx, wz: best.wz, floorY,
          topY: floorY + XIUXIAN_TOP_DY,
          minH: best.minH, maxH: best.maxH, span: best.span,
          bandIndex, seed,
        }));
      }
    }
  }
  return stash(null);
}

/**
 * 占地 AABB 是否与本 region 相交（layout 层裁剪用）。
 */
export function xiuxianOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx + XIUXIAN_LOCAL_MIN_X, maxX = anchor.wx + XIUXIAN_LOCAL_MAX_X;
  const minZ = anchor.wz + XIUXIAN_LOCAL_MIN_Z, maxZ = anchor.wz + XIUXIAN_LOCAL_MAX_Z;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 本 region 的**哪些循环地标**被修仙山庄压掉（照 `burningArenaSuppressedLandmarks` 同构）。
 *
 * ⚠️ **廉价距离门（性能关键，同 burning-arena.js 的实测教训）**：本函数对每个 region
 * 都会被 `computeRegionLayout` 调用，而它内部要调 `computeRegionLocalGiantPyramid` 与
 * `computeSkyCandidates`（重函数）。不加门会让 layout 每 region 涨 ~10%，被 9 个邻域
 * 各调一次 ⇒ 主线程/Worker 被占满。超过 `MAX_REACH` 直接返回全 false。
 *
 * ⚠️ 必须用「圆↔矩形相交」而不是「地标中心在占地内」（burningArena 实测：中心判据漏压）。
 *
 * @returns {{pyramid:boolean, frozenMountain:boolean, plainLand:boolean, island:boolean,
 *            snowLand:boolean, giantPyramid:boolean, skyIslands:boolean}}
 */
export function xiuxianSuppressedLandmarks(anchor, regionX, regionZ, seed) {
  const out = {
    pyramid: false, frozenMountain: false, plainLand: false, island: false,
    snowLand: false, giantPyramid: false, skyIslands: false,
  };
  if (!anchor) return out;
  const HX = XIUXIAN_HALF_X, HZ = XIUXIAN_HALF_Z;

  // 廉价距离门（地用外接圆半径近似：矩形占地用 max(HX,HZ) 保守）
  const MAX_REACH = Math.max(...Object.values(LANDMARK_CLEARANCE)) + PYRAMID_HALF;
  const R = Math.max(HX, HZ);
  const regionMinX = regionX * REGION_SIZE, regionMaxX = regionMinX + REGION_SIZE - 1;
  const regionMinZ = regionZ * REGION_SIZE, regionMaxZ = regionMinZ + REGION_SIZE - 1;
  const gapX = Math.max(0, (anchor.wx - R) - regionMaxX, regionMinX - (anchor.wx + R));
  const gapZ = Math.max(0, (anchor.wz - R) - regionMaxZ, regionMinZ - (anchor.wz + R));
  if (Math.hypot(gapX, gapZ) > MAX_REACH) return out;

  const hits = (cx, cz, r) => {
    const dx = Math.max(0, Math.abs(cx - anchor.wx) - HX);
    const dz = Math.max(0, Math.abs(cz - anchor.wz) - HZ);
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
  // 巨型金字塔：用未过间距去重与概率门的**局部**锚点（更保守）
  const gp = computeGiantPyramidAnchor(regionX, regionZ, seed);
  if (gp && Math.abs(gp.wx - anchor.wx) <= PYRAMID_HALF + HX &&
      Math.abs(gp.wz - anchor.wz) <= PYRAMID_HALF + HZ) out.giantPyramid = true;
  return out;
}

/**
 * 本 region 的**雪原**是否被修仙山庄让路（与 `snowLandSuppressedByBurningArena` 同构）：
 * 山庄顶 162 远高于雪原，且雪原在地图/Boss 定位上独立消费（不读 layout）⇒ 必须单独一个函数。
 *
 * 消费方：① `structure-layout.js` 的 `snowSuppressedHere`；② `minimap-regions.js`；
 * ③ `boss-map.js`（后两者不读 layout —— 不判会把不存在的雪原画在地图上）。
 */
export function snowLandSuppressedByXiuxian(regionX, regionZ, seed) {
  const a = computeXiuxianAnchor(seed);
  if (!a) return false;
  const raw = getRegionSeededCenter(regionX, regionZ, seed);
  const snowCx = raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X;
  const snowCz = raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z;
  return Math.abs(a.wx - snowCx) <= XIUXIAN_HALF_X + LANDMARK_CLEARANCE.snowLand &&
         Math.abs(a.wz - snowCz) <= XIUXIAN_HALF_Z + LANDMARK_CLEARANCE.snowLand;
}

/**
 * 从 region 的空岛候选里**逐岛**剔除会与山庄相撞的那些（山庄顶 162 > 空岛底 40 ⇒ 水平重叠即撞）。
 * 照 `filterSkyIslandsForEndCity` 同构（不是整 region 清空 —— 那会误删同 region 与山庄无关的空岛）。
 */
export function filterSkyIslandsForXiuxian(islands, anchor) {
  if (!anchor || !islands || islands.length === 0) return islands;
  const keep = [];
  let removed = 0;
  for (let i = 0; i < islands.length; i += 5) {
    const ox = islands[i] * 16 + 8, oz = islands[i + 1] * 16 + 8;
    const bottomY = islands[i + 2], radius = islands[i + 3];
    const hit = Math.abs(ox - anchor.wx) <= radius + XIUXIAN_HALF_X
      && Math.abs(oz - anchor.wz) <= radius + XIUXIAN_HALF_Z
      && bottomY <= anchor.topY;
    if (hit) { removed++; continue; }
    for (let k = 0; k < 5; k++) keep.push(islands[i + k]);
  }
  if (removed === 0) return islands;
  return Int32Array.from(keep);
}

/**
 * 瞬移到修仙山庄的落点（设置面板「山庄」按钮）。
 *
 * 落点 = 占地南缘再向南 `XIUXIAN_TELEPORT_GAP` 格；x 沿中线向东西扫描到第一个干燥 DESERT 点。
 * y = 自然地表 + 1（与 fillColumn 同源）。
 */
export function xiuxianTeleportPoint(seed) {
  const a = computeXiuxianAnchor(seed);
  if (!a) return null;
  const z = a.wz + XIUXIAN_LOCAL_MAX_Z + XIUXIAN_TELEPORT_GAP;
  let x = a.wx;
  for (let d = 0; d <= XIUXIAN_TELEPORT_PROBE_MAX; d += XIUXIAN_TELEPORT_PROBE_STEP) {
    for (const s of [0, 1, -1]) {
      const xx = a.wx + s * d;
      if (getBiome(xx, z, seed) === 'DESERT' && generateHeight(xx, z, seed) > SEA_Y) {
        x = xx; d = Infinity; break;
      }
    }
  }
  const y = nativeHeightOf(x, z, seed) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}
