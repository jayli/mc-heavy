// src/gen/structures/end-city.js — 末地城落点（城北正北方第二块沙漠带・相对平坦）
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md
//
// ## 选址口径（用户 2026-12-16 裁定）
// 「按主世界新地标接入，选址你帮我选一个不和当前地标重叠的地方即可。要生成在一个
//   沙漠地带，沙漠地带地形相对平坦。比如城北正北方第二块沙漠地带。」
// ⇒ 复用树篱迷宫/沙漠恶地高山的粗筛斑块口径：扫描 City 北方沙漠斑块，按南北分成
//   沙漠带，取**从南数第二带**中离 City 经度最近的那块大斑块；带内取最平的 134×87 窗。
// ⇒ 空岛在该占地上方**逐岛剔除**（`filterSkyIslandsForEndCity`），云在 apply 层让路。
//
// ## 为什么 baseY 不是产物几何（colMinNy）派生的
// 平台顶面取「占地内自然最高 + 1」：世界高度上限 96，顶层最多 floorY+77 ⇒ floorY ≤ 18。
// 若像树篱迷宫那样保证最低实心不埋地，岛底会把 floorY 顶到 20+，塔顶超过世界高度。
// 因此岛底允许沉入地下，露空列由 sand 石墩补齐（见 end-city-terrain.js）。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y, WORLD_MAX_Y } from '../../voxel/constants.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { CITY_TRANSITION_SIZE, REGION_SIZE, LANDMARK_OFFSET } from './region-config.js';
import { getRegionSeededCenter } from './region-center.js';
import { computeHedgeMazeAnchor, HEDGE_MAZE_LOCAL_MAX } from './hedge-maze.js';
import { computeDesertMesaAnchor, MESA_REACH } from './desert-mesa.js';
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
  getPyramidCenterInRegion, getSnowLandInfo, getFrozenMountainInfo,
  getFrozenMountainCenterInRegion, getPlainLandInfo, getPlainLandCenterInRegion,
  isPlainLandValid, getIslandInfo, getIslandCenterInRegion, isIslandValid,
} from './landmarks.js';
import {
  END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z,
  END_CITY_HALF_X, END_CITY_HALF_Z, END_CITY_FLOOR_ROW, END_CITY_TOP_DY, END_CITY_SKIRT_BAND,
} from './end-city-data.js';
import { endCitySurfaceYAt } from './end-city-terrain.js';

export {
  END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z,
  END_CITY_HALF_X, END_CITY_HALF_Z, END_CITY_FLOOR_ROW,
} from './end-city-data.js';

/** 粗筛网格步长（与树篱迷宫/恶地高山同口径） */
const COARSE_STEP = 8;

/** 向北搜索最远距离（格） */
export const END_CITY_MAX_GAP = 2400;

/** 经度搜索半宽（相对 City 中心 x） */
export const END_CITY_SEARCH_HALF_X = 900;

/** 「真实沙漠斑块」最小粗筛格数 */
export const END_CITY_MIN_PATCH_CELLS = 100;

/** 目标平坦跨度（实测 6~8；达到即停止精检） */
export const END_CITY_FLAT_TARGET = 8;

/** 每个候选窗的精检预算（次） */
export const END_CITY_EXACT_BUDGET = 24;

/**
 * 瞬移落点与占地南缘的水平净距（格）。
 *
 * ☠️ **必须大于裙边带宽（END_CITY_SKIRT_BAND=20）**：落点要落在未经台阶抬升的自然地表上 ——
 * 主线程（Game.teleportToEndCity）拿不到产物 JSON，无法重建裙边高度场；落在带内会让
 * `y = nativeHeightOf + 1` 比真实地表低几格（瞬移后埋进沙台阶）。
 */
export const END_CITY_TELEPORT_GAP = END_CITY_SKIRT_BAND + 2;

/** 瞬移方位扫描的最大距离 / 步长（同恶地高山口径） */
export const END_CITY_TELEPORT_PROBE_MAX = 96;
export const END_CITY_TELEPORT_PROBE_STEP = 4;

/** 世界高度硬上限：顶层世界 y = floorY + TOP_DY 必须 < WORLD_MAX_Y */
export const END_CITY_MAX_FLOOR_Y = WORLD_MAX_Y - 1 - END_CITY_TOP_DY;

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearEndCityCache() {
  anchorMemo.clear();
}

/** AABB 相交（两轴 AND） */
function rectNear(ax, az, hx, hz, bx, bz, bhx, bhz) {
  return Math.abs(ax - bx) <= hx + bhx && Math.abs(az - bz) <= hz + bhz;
}

/** 候选点被哪些既有内容挡掉（返回全部原因，供单测逐类断言） */
function blockersAt(wx, wz, seed, ctx) {
  const out = new Set();
  const { city, hm, dm, shallow, arena, burning, citadel, jungle, wd, ms } = ctx;
  // 城北方向：占地南缘不得进入 City 北界 − 过渡带
  if (wz + END_CITY_LOCAL_MAX_Z >= city.minZ - CITY_TRANSITION_SIZE) out.add('city');
  if (hm && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    hm.wx, hm.wz, HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MAX)) out.add('hedgeMaze');
  if (dm) {
    const gx = Math.max(0, Math.abs(wx - dm.cx) - END_CITY_HALF_X);
    const gz = Math.max(0, Math.abs(wz - dm.cz) - END_CITY_HALF_Z);
    if (Math.hypot(gx, gz) <= MESA_REACH) out.add('desertMesa');
  }
  if (shallow && Math.hypot(shallow.wx - wx, shallow.wz - wz)
      <= SHALLOW_TARN_OUTER_RADIUS + Math.hypot(END_CITY_HALF_X, END_CITY_HALF_Z)) out.add('shallowTarn');
  if (arena && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    arena.wx, arena.wz, ARENA_HALF_X, ARENA_HALF_Z)) out.add('arena');
  if (burning && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    burning.wx, burning.wz, BURNING_ARENA_HALF, BURNING_ARENA_HALF)) out.add('burningArena');
  if (citadel && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    citadel.wx, citadel.wz, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z)) out.add('ruinedCitadel');
  if (jungle && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    jungle.wx, jungle.wz, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z)) out.add('jungleFortress');
  if (wd && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    wd.wx, wd.wz, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z)) out.add('wildenDen');
  if (ms && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
    ms.wx, ms.wz, MYSTICAL_SITE_LOCAL_MAX, MYSTICAL_SITE_LOCAL_MAX)) out.add('mysticalSite');

  const rxLo = Math.floor((wx + END_CITY_LOCAL_MIN_X) / REGION_SIZE);
  const rxHi = Math.floor((wx + END_CITY_LOCAL_MAX_X) / REGION_SIZE);
  const rzLo = Math.floor((wz + END_CITY_LOCAL_MIN_Z) / REGION_SIZE);
  const rzHi = Math.floor((wz + END_CITY_LOCAL_MAX_Z) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      const gp = computeGiantPyramidAnchor(rx, rz, seed);
      if (gp && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
        gp.wx, gp.wz, PYRAMID_HALF, PYRAMID_HALF)) out.add('giantPyramid');
      const py = getPyramidCenterInRegion(rx, rz, seed);
      if (py && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
        py.cx, py.cz, LANDMARK_CLEARANCE.pyramid, LANDMARK_CLEARANCE.pyramid)) out.add('pyramid');
      if (isTarnZone(rx, rz, seed)) {
        const t = computeTarnZone(rx, rz, seed);
        if (t && rectNear(wx, wz, END_CITY_HALF_X, END_CITY_HALF_Z,
          t.cx, t.cz, TARN_ZONE_RADIUS, TARN_ZONE_RADIUS)) out.add('tarn');
      }
      if (isEnclaveZone(rx, rz, seed)) {
        const z = computeEnclaveZone(seed);
        if (z && Math.hypot(z.cx - wx, z.cz - wz)
            <= z.radius + Math.hypot(END_CITY_HALF_X, END_CITY_HALF_Z)) out.add('enclave');
      }
      const c = getRegionSeededCenter(rx, rz, seed);
      const snow = {
        cx: c.centerX + LANDMARK_OFFSET.SNOW_LAND_X,
        cz: c.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z,
      };
      const fm = getFrozenMountainCenterInRegion(rx, rz, seed);
      const pl = getPlainLandCenterInRegion(rx, rz, seed);
      const plainLand = isPlainLandValid(pl.cx, pl.cz, seed) ? pl : null;
      const ic = getIslandCenterInRegion(rx, rz, seed);
      const island = isIslandValid(ic.islandCx, ic.islandCz, seed)
        ? { cx: ic.islandCx, cz: ic.islandCz } : null;
      for (const [dx, dz] of [[0, 0],
        [END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MIN_Z], [END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MIN_Z],
        [END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_Z], [END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MAX_Z]]) {
        const px = wx + dx, pz = wz + dz;
        if (getSnowLandInfo(px, pz, snow, seed)) out.add('snowLand');
        if (getFrozenMountainInfo(px, pz, fm, seed)) out.add('frozenMountain');
        if (plainLand && getPlainLandInfo(px, pz, plainLand)) out.add('plainLand');
        if (island && getIslandInfo(px, pz, island, seed)) out.add('island');
      }
    }
  }
  return out;
}

/** 扫描 City 北方的沙漠粗筛斑块，并按南北 z 带分组 */
function scanDesertBands(seed) {
  const city = getCityBoundsForSeed(seed);
  const cityCx = Math.round((city.minX + city.maxX) / 2);
  // 搜索窗上界：占地南缘 + 净空 + 1（严格不等式口径同树篱迷宫）
  const zHi = city.minZ - END_CITY_LOCAL_MAX_Z - CITY_TRANSITION_SIZE - 1;
  const zLo = zHi - END_CITY_MAX_GAP;
  const xLo = cityCx - END_CITY_SEARCH_HALF_X;
  const xHi = cityCx + END_CITY_SEARCH_HALF_X;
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
  const label = new Int32Array(nx * nz).fill(-1);
  const patches = [];
  for (let s = 0; s < nx * nz; s++) {
    if (!grid[s] || label[s] >= 0) continue;
    const id = patches.length;
    const stack = [s];
    label[s] = id;
    let n = 0, sumX = 0, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    while (stack.length) {
      const k = stack.pop();
      const i = k % nx, j = (k - i) / nx;
      const wx = xLo + i * COARSE_STEP, wz = zLo + j * COARSE_STEP;
      n++; sumX += wx;
      if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || ii >= nx || jj < 0 || jj >= nz) continue;
        const kk = ii + jj * nx;
        if (grid[kk] && label[kk] < 0) { label[kk] = id; stack.push(kk); }
      }
    }
    if (n >= END_CITY_MIN_PATCH_CELLS) patches.push({ n, cx: Math.round(sumX / n), minX, maxX, minZ, maxZ });
  }
  // 「城北」排序：最南缘降序 → |x−cityCx| 升序 → x 升序
  patches.sort((a, b) =>
    (b.maxZ - a.maxZ) || (Math.abs(a.cx - cityCx) - Math.abs(b.cx - cityCx)) || (a.cx - b.cx));
  // 按 z 区间重叠合并成「沙漠带」
  const bands = [];
  for (const p of patches) {
    let joined = false;
    for (const b of bands) {
      if (p.minZ <= b.maxZ && p.maxZ >= b.minZ) {
        b.patches.push(p);
        if (p.minZ < b.minZ) b.minZ = p.minZ;
        if (p.maxZ > b.maxZ) b.maxZ = p.maxZ;
        joined = true;
        break;
      }
    }
    if (!joined) bands.push({ minZ: p.minZ, maxZ: p.maxZ, patches: [p] });
  }
  bands.sort((a, b) => b.maxZ - a.maxZ);
  return { city, cityCx, bands };
}

/** 占地矩形逐格全检：全 DESERT + 干燥 + 高度不超世界上限；返回高差 */
function exactFootprint(wx, wz, seed) {
  let minH = Infinity, maxH = -Infinity;
  const limit = END_CITY_MAX_FLOOR_Y - 1;
  for (let dz = END_CITY_LOCAL_MIN_Z; dz <= END_CITY_LOCAL_MAX_Z; dz++) {
    for (let dx = END_CITY_LOCAL_MIN_X; dx <= END_CITY_LOCAL_MAX_X; dx++) {
      const x = wx + dx, z = wz + dz;
      if (getBiome(x, z, seed) !== 'DESERT') return null;
      if (generateHeight(x, z, seed) <= SEA_Y) return null;
      const h = nativeHeightOf(x, z, seed);
      if (h <= SEA_Y || h > limit) return null;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  return { minH, maxH, span: maxH - minH };
}

/** 9 点估平（排序启发式；合法性仍由 exactFootprint 全检决定） */
function flatnessEstimate(wx, wz, seed) {
  const limit = END_CITY_MAX_FLOOR_Y - 1;
  let mn = Infinity, mx = -Infinity;
  for (const ox of [END_CITY_LOCAL_MIN_X, 0, END_CITY_LOCAL_MAX_X]) {
    for (const oz of [END_CITY_LOCAL_MIN_Z, 0, END_CITY_LOCAL_MAX_Z]) {
      const x = wx + ox, z = wz + oz;
      if (getBiome(x, z, seed) !== 'DESERT') return null;
      const h = nativeHeightOf(x, z, seed);
      if (h <= SEA_Y || h > limit) return null;
      if (h < mn) mn = h;
      if (h > mx) mx = h;
    }
  }
  return mx - mn;
}

/**
 * 末地城落点（每个 seed 恰好一处，或 null）。
 *
 * @param {number} seed
 * @returns {{wx:number, wz:number, floorY:number, topY:number, minH:number, maxH:number, span:number, bandIndex:number}|null}
 */
export function computeEndCityAnchor(seed) {
  if (anchorMemo.has(seed)) return anchorMemo.get(seed);
  const stash = (v) => {
    if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
    anchorMemo.set(seed, v);
    return v;
  };

  const { city, cityCx, bands } = scanDesertBands(seed);
  if (bands.length === 0) return stash(null);
  const ctx = {
    city,
    hm: computeHedgeMazeAnchor(seed),
    dm: computeDesertMesaAnchor(seed),
    shallow: computeShallowTarnAnchor(seed),
    arena: computeArenaAnchor(seed),
    burning: computeBurningArenaAnchor(seed),
    citadel: computeRuinedCitadelAnchor(seed),
    jungle: computeJungleFortressAnchor(seed),
    wd: computeWildenDenAnchor(seed),
    ms: computeMysticalSiteAnchor(seed),
  };

  // 优先第二带（用户口径）；找不到再顺延后续带，最后才回落第一带
  const order = [];
  if (bands[1]) order.push(1);
  for (let i = 2; i < bands.length; i++) order.push(i);
  if (bands[0]) order.push(0);

  const minPatchW = (END_CITY_LOCAL_MAX_X - END_CITY_LOCAL_MIN_X + 1) + 16;
  const minPatchD = (END_CITY_LOCAL_MAX_Z - END_CITY_LOCAL_MIN_Z + 1) + 16;

  for (const bandIndex of order) {
    const band = bands[bandIndex];
    const ps = band.patches
      .filter((p) => p.maxX - p.minX >= minPatchW && p.maxZ - p.minZ >= minPatchD)
      .sort((a, b) => (Math.abs(a.cx - cityCx) - Math.abs(b.cx - cityCx))
        || (b.maxZ - a.maxZ) || (a.cx - b.cx));
    for (const p of ps.slice(0, 3)) {
      const cands = [];
      for (let wz = p.minZ + END_CITY_HALF_Z; wz <= p.maxZ - END_CITY_HALF_Z; wz += COARSE_STEP) {
        for (let wx = p.minX + END_CITY_HALF_X; wx <= p.maxX - END_CITY_HALF_X; wx += COARSE_STEP) {
          const est = flatnessEstimate(wx, wz, seed);
          if (est === null) continue;
          cands.push({ wx, wz, est });
        }
      }
      cands.sort((a, b) => (a.est - b.est) || (b.wz - a.wz)
        || (Math.abs(a.wx - cityCx) - Math.abs(b.wx - cityCx)) || (a.wx - b.wx));
      let best = null, exact = 0;
      for (const c of cands) {
        if (exact >= END_CITY_EXACT_BUDGET) break;
        if (blockersAt(c.wx, c.wz, seed, ctx).size > 0) continue;
        exact++;
        const f = exactFootprint(c.wx, c.wz, seed);
        if (!f) continue;
        if (!best || f.span < best.span
            || (f.span === best.span && (c.wz > best.wz
              || (c.wz === best.wz && Math.abs(c.wx - cityCx) < Math.abs(best.wx - cityCx))))) {
          best = { wx: c.wx, wz: c.wz, ...f };
        }
        if (best.span <= END_CITY_FLAT_TARGET) break;
      }
      if (best) {
        const floorY = best.maxH + 1;
        return stash(Object.freeze({
          wx: best.wx, wz: best.wz, floorY,
          topY: floorY + END_CITY_TOP_DY,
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
export function endCityOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx + END_CITY_LOCAL_MIN_X, maxX = anchor.wx + END_CITY_LOCAL_MAX_X;
  const minZ = anchor.wz + END_CITY_LOCAL_MIN_Z, maxZ = anchor.wz + END_CITY_LOCAL_MAX_Z;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 从 region 的空岛候选里逐岛剔除会与末地城相撞的那些（空岛压制的唯一权威）。
 * 判据：水平 AABB 相交 ∧ island.bottomY <= anchor.topY。
 */
export function filterSkyIslandsForEndCity(islands, anchor) {
  if (!anchor || !islands || islands.length === 0) return islands;
  const keep = [];
  let removed = 0;
  for (let i = 0; i < islands.length; i += 5) {
    const ox = islands[i] * 16 + 8, oz = islands[i + 1] * 16 + 8;
    const bottomY = islands[i + 2], radius = islands[i + 3];
    const hit = Math.abs(ox - anchor.wx) <= radius + END_CITY_HALF_X
      && Math.abs(oz - anchor.wz) <= radius + END_CITY_HALF_Z
      && bottomY <= anchor.topY;
    if (hit) { removed++; continue; }
    for (let k = 0; k < 5; k++) keep.push(islands[i + k]);
  }
  if (removed === 0) return islands;
  return Int32Array.from(keep);
}

/**
 * 瞬移到末地城的落点（设置面板「末城」按钮）。
 *
 * 落点 = 占地南缘再向南 `END_CITY_TELEPORT_GAP` 格；x 沿中线向东西扫描到第一个干燥 DESERT 点。
 * y = 自然地表 + 1（与 fillColumn 同源）。
 */
export function endCityTeleportPoint(seed) {
  const a = computeEndCityAnchor(seed);
  if (!a) return null;
  const z = a.wz + END_CITY_LOCAL_MAX_Z + END_CITY_TELEPORT_GAP;
  let x = a.wx;
  for (let d = 0; d <= END_CITY_TELEPORT_PROBE_MAX; d += END_CITY_TELEPORT_PROBE_STEP) {
    for (const s of [0, 1, -1]) {
      const xx = a.wx + s * d;
      if (getBiome(xx, z, seed) === 'DESERT' && generateHeight(xx, z, seed) > SEA_Y) {
        x = xx; d = Infinity; break;
      }
    }
  }
  const y = endCitySurfaceYAt(x, z, seed) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}
