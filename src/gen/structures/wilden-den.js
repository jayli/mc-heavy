// src/gen/structures/wilden-den.js — Wilden Den 落点（City 南方第一个森林斑块的**中心**）
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §5.2 / §5.2.1 / §5.6
//
// 与丛林要塞（jungle-fortress.js）同构：本文件只做**全局唯一锚点**的纯函数发现，
// 光栅化与石墩在 apply.js 阶段 2.96 / wilden-den-terrain.js。
//
// ## 为什么是「城南第一个斑块的**中心**」（用户裁定 2026-12-02）
// 用户原话：「在 City 南方第一个森林的中心位置渲染一个 Wilden Den」。
// ☠️ **「中心」不是「第一个合法点」**：实测两者差 82~138 格。
//   丛林要塞取的是「西方第一个合法点」= 森林西缘；本结构要多走两步：
//   先定斑块（沿单列量南北纵深），再落中点。取边缘会让塔紧贴森林北缘、
//   北侧一半是空地 —— 那是反目标 A1。
//
// ## 为什么必须逐列石墩（而不是整体对齐某个高度）
// 它**自带圆形土墩**：bottom 的 y=0 只有 30.4% 实心且全是 dirt，
// 建筑本体从 y=1~5 开始 ⇒ 土墩只能吸收 1 格起伏，而 FOREST 实测 span p50=8。
// 三档实测（10 seed）：
//   · 整体对齐 p75：691 列露空 ❌
//   · 整体对齐 min：2,427 格建筑被埋 ❌
//   · 逐列贴合 + 石墩：0 露空 / 0 被埋 ✅ ← 选定
// ⇒ baseY 取「使最不利那列也恰好不被埋的最小值」，见 wildenDenBaseY。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y } from '../../voxel/constants.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { REGION_SIZE, CITY_TRANSITION_SIZE } from './region-config.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from './tarn-zone.js';
import { computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS } from './shallow-water-tarns.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from './arena.js';
import { computeBurningArenaAnchor, BURNING_ARENA_HALF } from './burning-arena.js';
import { computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z } from './ruined-citadel.js';
import {
  computeJungleFortressAnchor,
  JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from './jungle-fortress.js';
import { WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z, WILDEN_DEN_FLOOR_ROW } from './wilden-den-data.js';
import { wildenDenGeometry, wildenDenSurfaceYAt } from './wilden-den-terrain.js';

export { WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z } from './wilden-den-data.js';

/** 向南搜索的最远距离（格）。超过它就不生成（返回 null，不阻断 GEN） */
export const WILDEN_DEN_MAX_GAP = 2400;

/** 经度搜索半宽（相对城市 x 中心） */
export const WILDEN_DEN_SEARCH_HALF_X = 900;

/**
 * 斑块纵深扫描上限（格）。
 *
 * ☠️ **必须设上限**：森林可能一直延伸，不设限会走出搜索窗；
 *    且本扫描在 GEN 计时路径上（锚点每 seed 算一次）。实测最大斑块纵深 275。
 */
export const WILDEN_DEN_MAX_PATCH_DEPTH = 3000;

/** 中心点不合法时的螺旋搜索半径（格）。仍失败则回退到斑块北缘种子。 */
export const WILDEN_DEN_CENTER_SEARCH_R = 24;

/** 占地北缘到城市 bounds 的最小净距（复用 CITY_TRANSITION_SIZE，红线 1 不另写 32） */
const CITY_CLEARANCE = CITY_TRANSITION_SIZE;

/**
 * 粗筛网格步长（格）。
 *
 * ⚠️ 两级筛选是性能关键：38×40 = 1520 格逐格全检，城南窗内有上千个森林点。
 * 实测粗筛后每 seed 只需 2~22 次精检。
 */
const COARSE_STEP = 8;

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearWildenDenCache() {
  anchorMemo.clear();
}

/**
 * 占地内逐格全检：全 FOREST + 全干燥（`generateHeight > SEA_Y`）。
 *
 * ⚠️ 干燥判据与 `fillColumn` 的水体判据同源（红线 1）：`h > SEA_Y` ⟺ 不填体素水；
 * 同时海面平面遮罩也读 `generateHeight` ⇒ 一条判据堵住两处水源。
 *
 * @returns {{minH:number, maxH:number, span:number}|null}
 */
function exactFootprint(wx, wz, seed) {
  let minH = Infinity, maxH = -Infinity;
  for (let dz = -WILDEN_DEN_HALF_Z; dz <= WILDEN_DEN_HALF_Z; dz++) {
    for (let dx = -WILDEN_DEN_HALF_X; dx <= WILDEN_DEN_HALF_X; dx++) {
      const x = wx + dx, z = wz + dz;
      if (getBiome(x, z, seed) !== 'FOREST') return null;
      const h = generateHeight(x, z, seed);
      if (h <= SEA_Y) return null;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  return { minH, maxH, span: maxH - minH };
}

/**
 * 地基级大结构的 AABB 冲突判定（**七类**：城市 + 五个既有大结构 + 丛林要塞）。
 *
 * ⚠️ **方向是城南**：判据用占地**北缘** `wz - HALF_Z` 对城市**南界** `city.maxZ`。
 * 照抄丛林要塞那行（`wx + HALF_X >= city.minX - CLEAR`，城西）会让**每个**候选都被拒
 * ⇒ 所有 seed 返回 null，搜索几毫秒就退出（结构永不生成，且没有任何报错）。
 *
 * ⚠️ x/z 半宽不同（19/20）⇒ 两个方向分开比，不得共用一个半径。
 *
 * @returns {string|null} 冲突原因（诊断用），无冲突返回 null
 */
function fixedBlockerAt(wx, wz, city, shallow, arena, burningArena, citadel, jungle, seed) {
  if (wz - WILDEN_DEN_HALF_Z <= city.maxZ + CITY_CLEARANCE) return 'city';
  if (shallow &&
      Math.hypot(shallow.wx - wx, shallow.wz - wz) <= SHALLOW_TARN_OUTER_RADIUS + WILDEN_DEN_HALF_X) {
    return 'shallowTarn';
  }
  if (arena &&
      Math.abs(arena.wx - wx) <= ARENA_HALF_X + WILDEN_DEN_HALF_X &&
      Math.abs(arena.wz - wz) <= ARENA_HALF_Z + WILDEN_DEN_HALF_Z) {
    return 'arena';
  }
  if (burningArena &&
      Math.abs(burningArena.wx - wx) <= BURNING_ARENA_HALF + WILDEN_DEN_HALF_X &&
      Math.abs(burningArena.wz - wz) <= BURNING_ARENA_HALF + WILDEN_DEN_HALF_Z) {
    return 'burningArena';
  }
  if (citadel &&
      Math.abs(citadel.wx - wx) <= RUINED_CITADEL_HALF_X + WILDEN_DEN_HALF_X &&
      Math.abs(citadel.wz - wz) <= RUINED_CITADEL_HALF_Z + WILDEN_DEN_HALF_Z) {
    return 'ruinedCitadel';
  }
  // 第 7 类：丛林要塞（本结构新增 —— 它也是城西大结构，占地 161×155）
  if (jungle &&
      Math.abs(jungle.wx - wx) <= JUNGLE_FORTRESS_HALF_X + WILDEN_DEN_HALF_X &&
      Math.abs(jungle.wz - wz) <= JUNGLE_FORTRESS_HALF_Z + WILDEN_DEN_HALF_Z) {
    return 'jungleFortress';
  }
  // 高台地带：整圆让路。必须扫占地触及的全部 region（38×40 可跨 2×2 个 region）
  const rxLo = Math.floor((wx - WILDEN_DEN_HALF_X) / REGION_SIZE);
  const rxHi = Math.floor((wx + WILDEN_DEN_HALF_X) / REGION_SIZE);
  const rzLo = Math.floor((wz - WILDEN_DEN_HALF_Z) / REGION_SIZE);
  const rzHi = Math.floor((wz + WILDEN_DEN_HALF_Z) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      if (!isTarnZone(rx, rz, seed)) continue;
      const t = computeTarnZone(rx, rz, seed);
      if (!t) continue;
      if (Math.abs(t.cx - wx) <= TARN_ZONE_RADIUS + WILDEN_DEN_HALF_X &&
          Math.abs(t.cz - wz) <= TARN_ZONE_RADIUS + WILDEN_DEN_HALF_Z) return 'tarn';
    }
  }
  return null;
}

/**
 * 一个候选点是否**完全合法**（导出供单测复用同一份判据 —— 红线 1）。
 *
 * ⚠️ 必须导出：单测要钉「锚点是斑块中心而非第一个合法点」，就得能判
 * 「另一个更北的点合不合法」。若测试自己写一份判据会与搜索侧漂移。
 *
 * @returns {{ok:true, minH:number, maxH:number, span:number}|{ok:false, why:string}}
 */
export function wildenDenCandidateValid(wx, wz, seed) {
  const city = getCityBoundsForSeed(seed);
  const blocker = fixedBlockerAt(wx, wz, city,
    computeShallowTarnAnchor(seed), computeArenaAnchor(seed),
    computeBurningArenaAnchor(seed), computeRuinedCitadelAnchor(seed),
    computeJungleFortressAnchor(seed), seed);
  if (blocker) return { ok: false, why: blocker };
  const f = exactFootprint(wx, wz, seed);
  if (!f) return { ok: false, why: 'footprint' };
  return { ok: true, minH: f.minH, maxH: f.maxH, span: f.span };
}

/**
 * baseY：使「最不利的那一列」也恰好不被埋的**最小**整体基准。
 *
 * 推导：零埋 ⇔ 每列最低实心 `baseY + (colMinNy − FLOOR_ROW) > nat`
 *   ⇔ `baseY > nat − colMinNy + FLOOR_ROW`；取所有列最大值再 +1 即最小合法 baseY。
 *   石墩量随 baseY 单调增 ⇒ 它就是墩最少的解。
 *
 * ☠️ **必须带 FLOOR_ROW 项**：`rasterizeStructure` 的落位是 `floorY + ny − FLOOR_ROW`
 *    （它内部 `y + b.y - 1`，而调用方传 `floorY - (FLOOR_ROW-1)`）。
 *    漏这一项会差 FLOOR_ROW=5 格，实测导致 2653 格被埋（本轮抓到）。
 *
 * ☠️ **不能用丛林要塞的 percentile75**：那是被本设计否决的 A 档（实测 691 列露空）。
 * 丛林要塞用 p75 是因为它要**露出地下房间**（诉求不同）；本结构要零埋 + 零露空。
 *
 * ☠️ **产物坐标已以中心为原点**（x∈[-19,18] / z∈[-20,19]，烘焙时归一化）
 *    ⇒ 世界坐标 = anchor + p，**不得再减 HALF**（本轮实测双重偏移导致 baseY=-Infinity）。
 *
 * @param {number} wx 锚点世界 x
 * @param {number} wz 锚点世界 z
 * @param {number} seed
 * @param {{colMinNy:Map<string,number>}} geo wildenDenGeometry 的返回
 * @returns {number}
 */
export function wildenDenBaseY(wx, wz, seed, geo) {
  let base = -Infinity;
  for (const [ck, lo] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const nat = nativeHeightOf(wx + px, wz + pz, seed);
    const need = nat + 1 - lo + WILDEN_DEN_FLOOR_ROW;
    if (need > base) base = need;
  }
  return base;
}

/**
 * Wilden Den 的落点（**每个 seed 恰好一个**）。
 *
 * ## 判据
 *   ① 整个 38×40 占地都是 FOREST biome；
 *   ② 占地逐格 `generateHeight > SEA_Y`（干燥，堵体素水与海面平面两处）；
 *   ③ 在 City **南侧**，整个占地出城且净距 ≥ `CITY_TRANSITION_SIZE`；
 *   ④ 不与高台地带 / 浅水高台 / 围场 / 大竞技场 / 废弃堡垒 / **丛林要塞**重叠；
 *   ⑤ 取「**南方第一个斑块**」= 候选按 `z 升序 → |x−cityCx| 升序 → x 升序` 后第一个合法的；
 *   ⑥ 沿该 x 量斑块南北纵深，落**中点**（这是与丛林要塞的关键差异）；
 *   ⑦ 中点不合法则在 `CENTER_SEARCH_R` 内螺旋找，仍不行回退到北缘种子（不返回 null）。
 *
 * ⚠️ **确定性**：tie 用坐标字典序 ⇒ 跨机 / 跨 Worker 结果恒一致（红线 2）。
 *
 * @param {number} seed
 * @param {{colMinNy:Map<string,number>}|null} geo 已加载产物的几何（Task 2 的 wildenDenGeometry）
 *   ⚠️ 传 null 时 `floorY` 返回 null —— 调用方须在 GEN 异步段 await loadStructure 后重算。
 *   锚点坐标本身不依赖产物，故 wx/wz 恒可用。
 * @returns {{wx:number, wz:number, floorY:number|null, minH:number, span:number}|null}
 */
export function computeWildenDenAnchor(seed, geo = null) {
  // ☠️ **坐标搜索与 baseY 分开缓存**：早期写法按 `seed` / `seed:geo` 分两个键，
  //   同一 seed 会**跑两遂完整搜索**（实测冷启动 103ms + 11ms）——
  //   而本函数在 GEN 计时路径上，layout 每 region 都调。
  //   坐标（wx/wz/minH/span）**不依赖产物**，baseY 才依赖 ⇒ 只缓存前者，
  //   baseY 每次现算（它只遭 1113 列，实测 ~0.1ms）。
  if (anchorMemo.has(seed)) {
    const cached = anchorMemo.get(seed);
    if (!cached) return null;
    return Object.freeze({
      ...cached,
      floorY: geo ? wildenDenBaseY(cached.wx, cached.wz, seed, geo) : null,
    });
  }

  const city = getCityBoundsForSeed(seed);
  const cityCx = Math.round((city.minX + city.maxX) / 2);
  const shallow = computeShallowTarnAnchor(seed);
  const arena = computeArenaAnchor(seed);
  const burningArena = computeBurningArenaAnchor(seed);
  const citadel = computeRuinedCitadelAnchor(seed);
  const jungle = computeJungleFortressAnchor(seed);

  // 搜索窗：城南起点 = 城市南界 + 半宽 + 净空（是**最北**的合法 z），向南最多 MAX_GAP
  const zLo = city.maxZ + WILDEN_DEN_HALF_Z + CITY_CLEARANCE;
  const zHi = zLo + WILDEN_DEN_MAX_GAP;
  const x0 = cityCx - WILDEN_DEN_SEARCH_HALF_X;
  const x1 = cityCx + WILDEN_DEN_SEARCH_HALF_X;

  // ⚠️ **必须用 floor 而不是 ceil**：粗筛只能是精检的**必要条件**（覆盖范围更小 = 更宽）。
  // ceil 会让粗筛覆盖超出精检，于是「精检范围内全合法、但粗筛多出来那圈有非森林」的点
  // 被误杀 ⇒ 跳过更北的合法候选，违反「南方第一个斑块」口径。
  // ⚠️ x/z 半宽不同（19/20）⇒ giX/giZ 分开算。
  const giX = Math.floor(WILDEN_DEN_HALF_X / COARSE_STEP);
  const giZ = Math.floor(WILDEN_DEN_HALF_Z / COARSE_STEP);

  // ⚠️ 网格必须向四周外扩 gi 格：coarseOk 要查候选的 ±gi 邻域，
  // 若网格只覆盖搜索窗本身，窗边缘候选的邻域会越界 → 返回 false → 合法候选被静默误杀。
  const gx0 = x0 - giX * COARSE_STEP;
  const gz0 = zLo - giZ * COARSE_STEP;
  const nx = Math.ceil((x1 + giX * COARSE_STEP - gx0) / COARSE_STEP) + 1;
  const nz = Math.ceil((zHi + giZ * COARSE_STEP - gz0) / COARSE_STEP) + 1;

  const forest = new Uint8Array(nx * nz);
  const hgt = new Float32Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const wx = gx0 + i * COARSE_STEP, wz = gz0 + j * COARSE_STEP;
      forest[i + j * nx] = getBiome(wx, wz, seed) === 'FOREST' ? 1 : 0;
      hgt[i + j * nx] = generateHeight(wx, wz, seed);
    }
  }

  // 候选 = 搜索窗内的森林点（外扩那圈只作邻域数据，不当候选）
  const iLo = giX, iHi = Math.ceil((x1 - gx0) / COARSE_STEP);
  const jLo = giZ, jHi = Math.ceil((zHi - gz0) / COARSE_STEP);
  const pts = [];
  for (let i = iLo; i <= iHi; i++) {
    for (let j = jLo; j <= jHi; j++) {
      if (!forest[i + j * nx]) continue;
      pts.push([gx0 + i * COARSE_STEP, gz0 + j * COARSE_STEP, i, j]);
    }
  }
  // 「南方第一个」：z 升序（越北越优先）→ |x−cityCx| 升序 → x 升序
  pts.sort((a, b) =>
    (a[1] - b[1]) ||
    (Math.abs(a[0] - cityCx) - Math.abs(b[0] - cityCx)) ||
    (a[0] - b[0]));

  /** 粗筛：网格邻域内全森林 + 全干燥（必要条件，命中后仍要精检） */
  const coarseOk = (i, j) => {
    for (let dj = -giZ; dj <= giZ; dj++) {
      const jj = j + dj;
      if (jj < 0 || jj >= nz) return false;
      for (let di = -giX; di <= giX; di++) {
        const ii = i + di;
        if (ii < 0 || ii >= nx) return false;
        const k = ii + jj * nx;
        if (!forest[k]) return false;
        if (hgt[k] <= SEA_Y) return false;
      }
    }
    return true;
  };

  const blockerAt = (wx, wz) => fixedBlockerAt(wx, wz, city, shallow, arena, burningArena, citadel, jungle, seed);

  // ---- ⑤ 找斑块北缘种子 ----
  let seedPt = null;
  for (const [wx, wz, i, j] of pts) {
    if (!coarseOk(i, j)) continue;
    if (blockerAt(wx, wz)) continue;
    if (!exactFootprint(wx, wz, seed)) continue;
    seedPt = { wx, wz };
    break;
  }
  if (!seedPt) {
    if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
    anchorMemo.set(seed, null);
    return null;
  }

  // ---- ⑥ 沿该 x 量斑块南北纵深，取中点 ----
  let zEnd = seedPt.wz;
  while (zEnd < seedPt.wz + WILDEN_DEN_MAX_PATCH_DEPTH && getBiome(seedPt.wx, zEnd, seed) === 'FOREST') zEnd++;
  let zStart = seedPt.wz;
  while (zStart > seedPt.wz - WILDEN_DEN_MAX_PATCH_DEPTH && getBiome(seedPt.wx, zStart - 1, seed) === 'FOREST') zStart--;
  const centerZ = Math.round((zStart + zEnd) / 2);

  // ---- ⑦ 中点精检；不合法则螺旋找；仍不行回退北缘种子 ----
  let chosen = null;
  const tryAt = (wx, wz) => {
    if (blockerAt(wx, wz)) return false;
    const f = exactFootprint(wx, wz, seed);
    if (!f) return false;
    chosen = { wx, wz, ...f };
    return true;
  };
  if (!tryAt(seedPt.wx, centerZ)) {
    // 螺旋：按半径升序、同半径按 (dz,dx) 字典序 ⇒ 确定性
    outer:
    for (let r = 1; r <= WILDEN_DEN_CENTER_SEARCH_R; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (tryAt(seedPt.wx + dx, centerZ + dz)) break outer;
        }
      }
    }
    if (!chosen) {
      const f = exactFootprint(seedPt.wx, seedPt.wz, seed);
      chosen = { wx: seedPt.wx, wz: seedPt.wz, ...f };
    }
  }

  // 只缓存坐标（不含 floorY）—— 它不依赖产物，可被两种调用共享
  const coords = Object.freeze({
    wx: chosen.wx, wz: chosen.wz, minH: chosen.minH, span: chosen.span,
  });
  if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
  anchorMemo.set(seed, coords);
  return Object.freeze({
    ...coords,
    floorY: geo ? wildenDenBaseY(coords.wx, coords.wz, seed, geo) : null,
  });
}

/**
 * 占地 AABB 是否与本 region 相交（layout 层裁剪用）。
 *
 * ⚠️ **不能写成「只在锚点所在 region 携带」**：38×40 占地可跨 2×2 个 region，
 * 只让一个 region 携带会让邻区负责的那部分**缺半边**。
 * ⚠️ x/z 半宽不同（19/20），两个方向分开比。
 */
export function wildenDenOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx - WILDEN_DEN_HALF_X, maxX = anchor.wx + WILDEN_DEN_HALF_X;
  const minZ = anchor.wz - WILDEN_DEN_HALF_Z, maxZ = anchor.wz + WILDEN_DEN_HALF_Z;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 点是否落在占地内（38×40 矩形）。
 *
 * 唯一权威（红线 1）：apply.js 的撒布剔除与植被让路都用这一份。
 */
export function inWildenDenFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    if (Math.abs(wx - a.wx) <= WILDEN_DEN_HALF_X &&
        Math.abs(wz - a.wz) <= WILDEN_DEN_HALF_Z) return true;
  }
  return false;
}

/**
 * 瞬移落点与占地**北缘**的水平净距（格）。
 *
 * 结构在城南 ⇒ 落点在其**北**缘（靠 City 那一侧），玩家面朝南就能看到整座塔。
 * 取 6 的理由同废弃堡垒/大竞技场/丛林要塞：离缘太近会被结构挡视线，
 * 太远失去「就在门口」的方位感。
 */
export const WILDEN_DEN_TELEPORT_GAP = 6;

/**
 * 瞬移到 Wilden Den 的落点（设置面板按钮）。
 *
 * 落点 = 占地**北缘**再向北 `WILDEN_DEN_TELEPORT_GAP` 格、z 取锚点中线。
 *
 * ⚠️ **y 必须用「地表权威」+ 1，不能用 baseY**：
 * 塔基比周边地表高（逐列石墩抬起来的），用 baseY+1 会让玩家**悬空**。
 * 丛林要塞 v3.18 踩过同形坑（悬空 4~5 格）。判据转调 `wildenDenSurfaceYAt`
 * （地表唯一权威，红线 1），不在此复算。
 *
 * ⚠️ **唯一权威**：`Game.teleportToWildenDen` 与 E2E 都消费本函数，不得各自复算。
 *
 * @param {number} seed
 * @returns {{x:number, y:number, z:number}|null} 该 seed 没有塔时返回 null
 */
export function wildenDenTeleportPoint(seed) {
  const a = computeWildenDenAnchor(seed);
  if (!a) return null;
  const x = a.wx - WILDEN_DEN_HALF_X - WILDEN_DEN_TELEPORT_GAP;
  const z = a.wz;
  const y = wildenDenSurfaceYAt(x, z, seed, a) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}