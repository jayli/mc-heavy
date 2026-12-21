// src/gen/structures/desert-bands.js — 城北「沙漠粗筛斑块 → 沙漠带」公共扫描（纯函数）
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md §3.1
//
// 从 `palace.js` / `end-city.js` 的模块私有 `scanDesertBands` 参数化抽出（三处算法逐行一致，
// 只有 4 个常量不同）—— 红线 1：不复制第二份。
//
// 口径（与树篱迷宫 / 恶地高山 / 末地城 / 宫殿完全同源）：
//   ① 粗筛网格 `COARSE_STEP=8`，扫 City 北侧 `zHi = city.minZ − halfZ − CITY_TRANSITION_SIZE − 1`
//      往下 `maxGap` 格、经度 `cityCx ± searchHalfX`；
//   ② 格值 = `getBiome === 'DESERT' ∧ generateHeight > SEA_Y`；
//   ③ 4-邻连通分量 → 斑块（≥ `minPatchCells` 粗筛格）；
//   ④ 斑块排序：最南缘降序 → |cx − cityCx| 升序 → cx 升序；
//   ⑤ 按 z 区间重叠合并成「沙漠带」，带按 maxZ 降序。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { SEA_Y } from '../../voxel/constants.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { CITY_TRANSITION_SIZE } from './region-config.js';

/** 粗筛网格步长（格）—— 与既有大结构同口径 */
export const DESERT_BANDS_COARSE_STEP = 8;

/**
 * 扫描 City 北方的沙漠粗筛斑块，并按南北 z 带分组。
 *
 * @param {number} seed
 * @param {{halfZ:number, maxGap:number, searchHalfX:number, minPatchCells:number}} opts
 *   调用方自己的占地半深 / 搜索上限 / 经度半宽 / 斑块阈值（**必须显式传**，不设默认值 ——
 *   默认值会让「漏传」静默变成另一套常量，正是本模块抽出来要避免的）。
 * @returns {{city:Object, cityCx:number, bands:Array<{minZ:number,maxZ:number,patches:Array}>}}
 */
export function scanDesertBands(seed, opts) {
  const { halfZ, maxGap, searchHalfX, minPatchCells } = opts;
  if (![halfZ, maxGap, searchHalfX, minPatchCells].every((v) => Number.isFinite(v))) {
    throw new Error('[desert-bands] opts 四个常量必须都是有限数');
  }
  const city = getCityBoundsForSeed(seed);
  const cityCx = Math.round((city.minX + city.maxX) / 2);
  // 搜索窗上界：占地南缘 + 净空 + 1（严格不等式口径同树篱迷宫）
  const zHi = city.minZ - halfZ - CITY_TRANSITION_SIZE - 1;
  const zLo = zHi - maxGap;
  const xLo = cityCx - searchHalfX;
  const xHi = cityCx + searchHalfX;
  const nx = Math.ceil((xHi - xLo) / DESERT_BANDS_COARSE_STEP) + 1;
  const nz = Math.ceil((zHi - zLo) / DESERT_BANDS_COARSE_STEP) + 1;
  const grid = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const wx = xLo + i * DESERT_BANDS_COARSE_STEP, wz = zLo + j * DESERT_BANDS_COARSE_STEP;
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
      const wx = xLo + i * DESERT_BANDS_COARSE_STEP, wz = zLo + j * DESERT_BANDS_COARSE_STEP;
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
    if (n >= minPatchCells) patches.push({ n, cx: Math.round(sumX / n), minX, maxX, minZ, maxZ });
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
