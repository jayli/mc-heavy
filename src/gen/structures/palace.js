// src/gen/structures/palace.js — 宫殿落点（城北第一块沙漠带・相对平坦）
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md
// 方案 2（用户 2026-12-16 选定）：主体材质 + 常见装饰真烘，冷门机关丢弃/映射。
//
// ## 选址口径（用户 2026-12-16）
// 「放在 City 北方第一个沙漠地带（迷宫也在这里），和金字塔、迷宫等沙漠地带已有的
//   实体建筑错开，在空地生成至少一个。」
// ⇒ 复用树篱迷宫/恶地高山的粗筛斑块口径：扫描 City 北方沙漠斑块，按南北分成沙漠带，
//   取**从南数第一带**（bands[0]，即「北方第一块沙漠」与迷宫/恶地同带）里的大斑块，
//   取最平的 50×70 窗。
//
// ## 避让（全套既有地标）
// City（净距 32 严格 >）、树篱迷宫、恶地高山、末地城、巨型金字塔、金字塔地标、
// 浅水高台、围场、大竞技场、废弃堡垒、丛林要塞、妖巢、神秘祭坛、高台地带、山地飞地、
// 雪原/冰封山/平地/海岛。
// 实测 14 seed 全部有解（第一带、span 3~6、floorY 3~9）。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y } from '../../voxel/constants.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { CITY_TRANSITION_SIZE, REGION_SIZE, LANDMARK_OFFSET } from './region-config.js';
import { getRegionSeededCenter } from './region-center.js';
import { computeHedgeMazeAnchor } from './hedge-maze.js';
import { HEDGE_MAZE_LOCAL_MAX } from './hedge-maze-data.js';
import { computeDesertMesaAnchor, MESA_REACH } from './desert-mesa.js';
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
  getPyramidCenterInRegion, getSnowLandInfo, getFrozenMountainInfo,
  getFrozenMountainCenterInRegion, getPlainLandInfo, getPlainLandCenterInRegion,
  isPlainLandValid, getIslandInfo, getIslandCenterInRegion, isIslandValid,
} from './landmarks.js';
import {
  PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X, PALACE_LOCAL_MIN_Z, PALACE_LOCAL_MAX_Z,
  PALACE_HALF_X, PALACE_HALF_Z, PALACE_FLOOR_ROW, PALACE_TOP_DY,
} from './palace-data.js';

export {
  PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X, PALACE_LOCAL_MIN_Z, PALACE_LOCAL_MAX_Z,
  PALACE_HALF_X, PALACE_HALF_Z, PALACE_FLOOR_ROW,
} from './palace-data.js';

/** 粗筛网格步长（与树篱迷宫/恶地高山/末地城同口径） */
const COARSE_STEP = 8;

/** 向北搜索最远距离（格） */
export const PALACE_MAX_GAP = 2400;

/** 经度搜索半宽（相对 City 中心 x） */
export const PALACE_SEARCH_HALF_X = 900;

/** 「真实沙漠斑块」最小粗筛格数 */
export const PALACE_MIN_PATCH_CELLS = 100;

/** 目标平坦跨度（实测 3~6；达到即停止精检） */
export const PALACE_FLAT_TARGET = 6;

/** 每个候选窗的精检预算（次） */
export const PALACE_EXACT_BUDGET = 40;

/** 瞬移落点与占地南缘的水平净距（格） */
export const PALACE_TELEPORT_GAP = 6;

/** 瞬移方位扫描的最大距离 / 步长（同恶地高山/末地城口径） */
export const PALACE_TELEPORT_PROBE_MAX = 96;
export const PALACE_TELEPORT_PROBE_STEP = 4;

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearPalaceCache() {
  anchorMemo.clear();
}

/** AABB 相交（两轴 AND） */
function rectNear(ax, az, hx, hz, bx, bz, bhx, bhz) {
  return Math.abs(ax - bx) <= hx + bhx && Math.abs(az - bz) <= hz + bhz;
}

/** 扫描 City 北方的沙漠粗筛斑块，并按南北 z 带分组（与 end-city.js 同口径） */
function scanDesertBands(seed) {
  const city = getCityBoundsForSeed(seed);
  const cityCx = Math.round((city.minX + city.maxX) / 2);
  // 搜索窗上界：占地南缘 + 净空 + 1（严格不等式口径同树篱迷宫）
  const zHi = city.minZ - PALACE_HALF_Z - CITY_TRANSITION_SIZE - 1;
  const zLo = zHi - PALACE_MAX_GAP;
  const xLo = cityCx - PALACE_SEARCH_HALF_X;
  const xHi = cityCx + PALACE_SEARCH_HALF_X;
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
    if (n >= PALACE_MIN_PATCH_CELLS) patches.push({ n, cx: Math.round(sumX / n), minX, maxX, minZ, maxZ });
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

/** 候选点被哪些既有内容挡掉（返回全部原因，供单测逐类断言） */
function blockersAt(wx, wz, seed, ctx) {
  const out = new Set();
  const { city, hm, dm, ec, shallow, arena, burning, citadel, jungle, wd, ms } = ctx;
  // 城北方向：占地南缘不得进入 City 北界 − 过渡带
  if (wz + PALACE_LOCAL_MAX_Z >= city.minZ - CITY_TRANSITION_SIZE) out.add('city');
  if (hm && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    hm.wx, hm.wz, HEDGE_MAZE_LOCAL_MAX, HEDGE_MAZE_LOCAL_MAX)) out.add('hedgeMaze');
  if (dm) {
    const gx = Math.max(0, Math.abs(wx - dm.cx) - PALACE_HALF_X);
    const gz = Math.max(0, Math.abs(wz - dm.cz) - PALACE_HALF_Z);
    if (Math.hypot(gx, gz) <= MESA_REACH) out.add('desertMesa');
  }
  if (ec && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z, ec.wx, ec.wz, 67, 43)) out.add('endCity');
  if (shallow && Math.hypot(shallow.wx - wx, shallow.wz - wz)
      <= SHALLOW_TARN_OUTER_RADIUS + Math.hypot(PALACE_HALF_X, PALACE_HALF_Z)) out.add('shallowTarn');
  if (arena && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    arena.wx, arena.wz, ARENA_HALF_X, ARENA_HALF_Z)) out.add('arena');
  if (burning && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    burning.wx, burning.wz, BURNING_ARENA_HALF, BURNING_ARENA_HALF)) out.add('burningArena');
  if (citadel && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    citadel.wx, citadel.wz, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z)) out.add('ruinedCitadel');
  if (jungle && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    jungle.wx, jungle.wz, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z)) out.add('jungleFortress');
  if (wd && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    wd.wx, wd.wz, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z)) out.add('wildenDen');
  if (ms && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
    ms.wx, ms.wz, MYSTICAL_SITE_LOCAL_MAX, MYSTICAL_SITE_LOCAL_MAX)) out.add('mysticalSite');

  const rxLo = Math.floor((wx + PALACE_LOCAL_MIN_X) / REGION_SIZE);
  const rxHi = Math.floor((wx + PALACE_LOCAL_MAX_X) / REGION_SIZE);
  const rzLo = Math.floor((wz + PALACE_LOCAL_MIN_Z) / REGION_SIZE);
  const rzHi = Math.floor((wz + PALACE_LOCAL_MAX_Z) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      const gp = computeGiantPyramidAnchor(rx, rz, seed);
      if (gp && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
        gp.wx, gp.wz, PYRAMID_HALF, PYRAMID_HALF)) out.add('giantPyramid');
      const py = getPyramidCenterInRegion(rx, rz, seed);
      if (py && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
        py.cx, py.cz, LANDMARK_CLEARANCE.pyramid, LANDMARK_CLEARANCE.pyramid)) out.add('pyramid');
      if (isTarnZone(rx, rz, seed)) {
        const t = computeTarnZone(rx, rz, seed);
        if (t && rectNear(wx, wz, PALACE_HALF_X, PALACE_HALF_Z,
          t.cx, t.cz, TARN_ZONE_RADIUS, TARN_ZONE_RADIUS)) out.add('tarn');
      }
      if (isEnclaveZone(rx, rz, seed)) {
        const z = computeEnclaveZone(seed);
        if (z && Math.hypot(z.cx - wx, z.cz - wz)
            <= z.radius + Math.hypot(PALACE_HALF_X, PALACE_HALF_Z)) out.add('enclave');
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
        [PALACE_LOCAL_MIN_X, PALACE_LOCAL_MIN_Z], [PALACE_LOCAL_MAX_X, PALACE_LOCAL_MIN_Z],
        [PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_Z], [PALACE_LOCAL_MAX_X, PALACE_LOCAL_MAX_Z]]) {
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

/** 占地矩形逐格全检：全 DESERT + 干燥（generateHeight 与 nativeHeightOf 都 > SEA_Y） */
function exactFootprint(wx, wz, seed) {
  let minH = Infinity, maxH = -Infinity;
  for (let dz = PALACE_LOCAL_MIN_Z; dz <= PALACE_LOCAL_MAX_Z; dz++) {
    for (let dx = PALACE_LOCAL_MIN_X; dx <= PALACE_LOCAL_MAX_X; dx++) {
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

/** 9 点估平（排序启发式；合法性仍由 exactFootprint 全检决定） */
function flatnessEstimate(wx, wz, seed) {
  let mn = Infinity, mx = -Infinity;
  for (const ox of [PALACE_LOCAL_MIN_X, 0, PALACE_LOCAL_MAX_X]) {
    for (const oz of [PALACE_LOCAL_MIN_Z, 0, PALACE_LOCAL_MAX_Z]) {
      const x = wx + ox, z = wz + oz;
      if (getBiome(x, z, seed) !== 'DESERT') return null;
      const h = nativeHeightOf(x, z, seed);
      if (h <= SEA_Y) return null;
      if (h < mn) mn = h;
      if (h > mx) mx = h;
    }
  }
  return mx - mn;
}

/**
 * 宫殿落点（每个 seed 恰好一处，或 null）。
 *
 * @param {number} seed
 * @returns {{wx:number, wz:number, floorY:number, topY:number, minH:number, maxH:number, span:number}|null}
 */
export function computePalaceAnchor(seed) {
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
    ec: computeEndCityAnchor(seed),
    shallow: computeShallowTarnAnchor(seed),
    arena: computeArenaAnchor(seed),
    burning: computeBurningArenaAnchor(seed),
    citadel: computeRuinedCitadelAnchor(seed),
    jungle: computeJungleFortressAnchor(seed),
    wd: computeWildenDenAnchor(seed),
    ms: computeMysticalSiteAnchor(seed),
  };

  // 优先第一带（用户口径「City 北方第一个沙漠地带」）；找不到再顺延后续带
  const order = [];
  for (let i = 0; i < bands.length; i++) order.push(i);

  const minPatchW = (PALACE_LOCAL_MAX_X - PALACE_LOCAL_MIN_X + 1) + 16;
  const minPatchD = (PALACE_LOCAL_MAX_Z - PALACE_LOCAL_MIN_Z + 1) + 16;

  for (const bandIndex of order) {
    const band = bands[bandIndex];
    const ps = band.patches
      .filter((p) => p.maxX - p.minX >= minPatchW && p.maxZ - p.minZ >= minPatchD)
      .sort((a, b) => (Math.abs(a.cx - cityCx) - Math.abs(b.cx - cityCx))
        || (b.maxZ - a.maxZ) || (a.cx - b.cx));
    for (const p of ps.slice(0, 4)) {
      const cands = [];
      for (let wz = p.minZ + PALACE_HALF_Z; wz <= p.maxZ - PALACE_HALF_Z; wz += COARSE_STEP) {
        for (let wx = p.minX + PALACE_HALF_X; wx <= p.maxX - PALACE_HALF_X; wx += COARSE_STEP) {
          const est = flatnessEstimate(wx, wz, seed);
          if (est === null) continue;
          cands.push({ wx, wz, est });
        }
      }
      cands.sort((a, b) => (a.est - b.est) || (b.wz - a.wz)
        || (Math.abs(a.wx - cityCx) - Math.abs(b.wx - cityCx)) || (a.wx - b.wx));
      let best = null, exact = 0;
      for (const c of cands) {
        if (exact >= PALACE_EXACT_BUDGET) break;
        if (blockersAt(c.wx, c.wz, seed, ctx).size > 0) continue;
        exact++;
        const f = exactFootprint(c.wx, c.wz, seed);
        if (!f) continue;
        if (!best || f.span < best.span
            || (f.span === best.span && (c.wz > best.wz
              || (c.wz === best.wz && Math.abs(c.wx - cityCx) < Math.abs(best.wx - cityCx))))) {
          best = { wx: c.wx, wz: c.wz, ...f };
        }
        if (best.span <= PALACE_FLAT_TARGET) break;
      }
      if (best) {
        const floorY = best.maxH + 1;
        return stash(Object.freeze({
          wx: best.wx, wz: best.wz, floorY,
          topY: floorY + PALACE_TOP_DY,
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
export function palaceOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx + PALACE_LOCAL_MIN_X, maxX = anchor.wx + PALACE_LOCAL_MAX_X;
  const minZ = anchor.wz + PALACE_LOCAL_MIN_Z, maxZ = anchor.wz + PALACE_LOCAL_MAX_Z;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 瞬移到宫殿的落点（设置面板「宫殿」按钮）。
 *
 * 落点 = 占地南缘再向南 `PALACE_TELEPORT_GAP` 格；x 沿中线向东西扫描到第一个干燥 DESERT 点。
 * y = 自然地表 + 1（与 fillColumn 同源）。
 */
export function palaceTeleportPoint(seed) {
  const a = computePalaceAnchor(seed);
  if (!a) return null;
  const z = a.wz + PALACE_LOCAL_MAX_Z + PALACE_TELEPORT_GAP;
  let x = a.wx;
  for (let d = 0; d <= PALACE_TELEPORT_PROBE_MAX; d += PALACE_TELEPORT_PROBE_STEP) {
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
