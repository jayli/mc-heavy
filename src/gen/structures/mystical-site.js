// src/gen/structures/mystical-site.js — 神秘祭坛落点（丛林要塞所在森林**再向西**一块的中心）
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §4.4
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// ## 为什么锚定丛林要塞而不是 City（用户裁定 2026-12-02）
// 用户原话：「丛林要塞所在的森林**再向西**数一个森林，和丛林要塞分开，
//            和妖巢所在的森林也分开。」
// ⇒ 参照物是**丛林要塞**，纬度带取 `jungle.wz`，不是城市中心。
//
// ☠️ **为什么不能按「城市西第 2 块」数**：实测城西真实森林斑块每 seed 12~18 个，
//   按最东缘排序的第 1 块 **8/8 seed 都被丛林要塞占着**；而原始连通分量含 1~2 格碎片，
//   按 |Δz| 排会选到 8×8 的林地碎片 ⇒ 16×16 祭坛放不进去。
//   故必须 ① 锚定 jungle.wz 纬度带 ② 只数 ≥MIN_PATCH_CELLS 的斑块。
//
// ☠️ **「中心」不是「第一个合法点」**：妖巢实测两者差 82~138 格。
//   本结构取斑块**质心**，不合法再螺旋兜底（同妖巢 §5.2.1 手法）。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import { getBiome } from '../noise.js';
import { generateHeight } from '../terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y } from '../../voxel/constants.js';
import { CITY_TRANSITION_SIZE, REGION_SIZE } from './region-config.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from './tarn-zone.js';
import { computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS } from './shallow-water-tarns.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from './arena.js';
import { computeBurningArenaAnchor, BURNING_ARENA_HALF } from './burning-arena.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from './ruined-citadel.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X,
} from './jungle-fortress.js';
import { computeWildenDenAnchor, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z } from './wilden-den.js';
import { mysticalSiteSurfaceYAt } from './mystical-site-terrain.js';
import {
  MYSTICAL_SITE_HALF_X, MYSTICAL_SITE_HALF_Z, MYSTICAL_SITE_FLOOR_ROW,
  MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX,
} from './mystical-site-data.js';

export {
  MYSTICAL_SITE_HALF_X, MYSTICAL_SITE_HALF_Z,
  MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX,
} from './mystical-site-data.js';

/** 向西搜索的最远距离（格）。超过它就不生成（返回 null，不阻断 GEN） */
export const MYSTICAL_SITE_MAX_GAP = 2400;

/** 纬度搜索半宽（相对**丛林要塞** wz，不是城市中心） */
export const MYSTICAL_SITE_SEARCH_HALF_Z = 900;

/** 占地东缘到丛林要塞西缘的最小净距（复用 CITY_TRANSITION_SIZE，红线 1 不另写 32） */
const JUNGLE_CLEARANCE = CITY_TRANSITION_SIZE;

/** 粗筛网格步长（格）—— 与既有大结构同口径 */
const COARSE_STEP = 8;

/**
 * 「真实森林斑块」的最小粗筛格数。
 *
 * ☠️ **必须设阈值**：原始 4-邻连通分量里有大量 1~2 格碎片（= 8×8~16×16 林地），
 *    16×16 的祭坛放不进去。实测 seed 12345 按 |Δz| 排序的最小斑块只有 2 格。
 * 100 粗筛格 ≈ 80×80 以上 ⇒ 足够容下 16×16 占地并留出中心螺旋余量。
 */
export const MYSTICAL_SITE_MIN_PATCH_CELLS = 100;

/** 质心不合法时的螺旋搜索半径（格） */
export const MYSTICAL_SITE_CENTER_SEARCH_R = 120;

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearMysticalSiteCache() {
  anchorMemo.clear();
}

/**
 * 占地内逐格全检：全 FOREST + 全干燥（`generateHeight > SEA_Y`）。
 *
 * ⚠️ 干燥判据与 `fillColumn` 的水体判据同源（红线 1）：`h > SEA_Y` ⟺ 不填体素水；
 * 同时海面平面遮罩也读 `generateHeight` ⇒ 一条判据堵住两处水源。
 *
 * ☠️ **窗口用 LOCAL_MIN..LOCAL_MAX（[−7,8]）而不是 ±HALF**：偶数边长 16 不对称，
 *    用 ±7 只覆盖 15×15 ⇒ 漏掉最东/最南一列，那一列可能淹水或非森林。
 */
function exactFootprint(wx, wz, seed) {
  let minH = Infinity, maxH = -Infinity;
  for (let dz = MYSTICAL_SITE_LOCAL_MIN; dz <= MYSTICAL_SITE_LOCAL_MAX; dz++) {
    for (let dx = MYSTICAL_SITE_LOCAL_MIN; dx <= MYSTICAL_SITE_LOCAL_MAX; dx++) {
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
 * 地基级大结构的 AABB 冲突判定（**八类**：七个既有 + 丛林要塞参照物自身）。
 *
 * ☠️ **方向是城西**：判据用占地**东缘** `wx + LOCAL_MAX` 对丛林要塞**西缘**
 *   `jungle.wx − JUNGLE_FORTRESS_HALF_X`。抄成城东/城南会让**每个**候选都被拒
 *   ⇒ 所有 seed 返回 null，搜索几毫秒就退出（结构永不生成，且没有任何报错）。
 */
function fixedBlockerAt(wx, wz, jungle, shallow, arena, burningArena, citadel, wd, seed) {
  if (jungle && wx + MYSTICAL_SITE_LOCAL_MAX >= jungle.wx - JUNGLE_FORTRESS_HALF_X - JUNGLE_CLEARANCE) {
    return 'jungleFortress';
  }
  if (shallow &&
      Math.hypot(shallow.wx - wx, shallow.wz - wz) <= SHALLOW_TARN_OUTER_RADIUS + MYSTICAL_SITE_HALF_X) {
    return 'shallowTarn';
  }
  if (arena &&
      Math.abs(arena.wx - wx) <= ARENA_HALF_X + MYSTICAL_SITE_HALF_X &&
      Math.abs(arena.wz - wz) <= ARENA_HALF_Z + MYSTICAL_SITE_HALF_Z) {
    return 'arena';
  }
  if (burningArena &&
      Math.abs(burningArena.wx - wx) <= BURNING_ARENA_HALF + MYSTICAL_SITE_HALF_X &&
      Math.abs(burningArena.wz - wz) <= BURNING_ARENA_HALF + MYSTICAL_SITE_HALF_Z) {
    return 'burningArena';
  }
  if (citadel &&
      Math.abs(citadel.wx - wx) <= RUINED_CITADEL_HALF_X + MYSTICAL_SITE_HALF_X &&
      Math.abs(citadel.wz - wz) <= RUINED_CITADEL_HALF_Z + MYSTICAL_SITE_HALF_Z) {
    return 'ruinedCitadel';
  }
  if (wd &&
      Math.abs(wd.wx - wx) <= WILDEN_DEN_HALF_X + MYSTICAL_SITE_HALF_X &&
      Math.abs(wd.wz - wz) <= WILDEN_DEN_HALF_Z + MYSTICAL_SITE_HALF_Z) {
    return 'wildenDen';
  }
  // 高台地带：整圆让路。必须扫占地触及的全部 region
  const rxLo = Math.floor((wx + MYSTICAL_SITE_LOCAL_MIN) / REGION_SIZE);
  const rxHi = Math.floor((wx + MYSTICAL_SITE_LOCAL_MAX) / REGION_SIZE);
  const rzLo = Math.floor((wz + MYSTICAL_SITE_LOCAL_MIN) / REGION_SIZE);
  const rzHi = Math.floor((wz + MYSTICAL_SITE_LOCAL_MAX) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      if (!isTarnZone(rx, rz, seed)) continue;
      const t = computeTarnZone(rx, rz, seed);
      if (!t) continue;
      if (Math.abs(t.cx - wx) <= TARN_ZONE_RADIUS + MYSTICAL_SITE_HALF_X &&
          Math.abs(t.cz - wz) <= TARN_ZONE_RADIUS + MYSTICAL_SITE_HALF_Z) return 'tarn';
    }
  }
  return null;
}

/**
 * 一个候选点是否**完全合法**（导出供单测复用同一份判据 —— 红线 1）。
 * @returns {{ok:true, minH:number, maxH:number, span:number}|{ok:false, why:string}}
 */
export function mysticalSiteCandidateValid(wx, wz, seed) {
  const jungle = computeJungleFortressAnchor(seed);
  if (!jungle) return { ok: false, why: 'noJungleFortress' };
  const blocker = fixedBlockerAt(wx, wz, jungle,
    computeShallowTarnAnchor(seed), computeArenaAnchor(seed),
    computeBurningArenaAnchor(seed), computeRuinedCitadelAnchor(seed),
    computeWildenDenAnchor(seed), seed);
  if (blocker) return { ok: false, why: blocker };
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
 * ☠️ **产物坐标已以中心为原点**（x/z ∈ [−7,8]）⇒ 世界坐标 = anchor + p，
 *    **不得再减 HALF**（妖巢实测双重偏移导致 baseY=−Infinity）。
 */
export function mysticalSiteBaseY(wx, wz, seed, geo) {
  let base = -Infinity;
  for (const [ck, lo] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const nat = nativeHeightOf(wx + px, wz + pz, seed);
    const need = nat + 1 - lo + MYSTICAL_SITE_FLOOR_ROW;
    if (need > base) base = need;
  }
  return base;
}

/**
 * 神秘祭坛的落点（**每个 seed 恰好一个**）。
 *
 * ## 判据
 *   ① 整个 16×16 占地都是 FOREST biome；
 *   ② 占地逐格 `generateHeight > SEA_Y`（干燥）；
 *   ③ 在**丛林要塞西侧**，占地东缘出要塞西缘且净距 ≥ CITY_TRANSITION_SIZE；
 *   ④ 不与高台/浅水高台/围场/大竞技场/废弃堡垒/**妖巢**重叠；
 *   ⑤ 纬度带 = `jungle.wz ± SEARCH_HALF_Z`；
 *   ⑥ 只数 **≥MIN_PATCH_CELLS 粗筛格**的斑块（排除碎片）；
 *   ⑦ 斑块排序：**最东缘降序**（最靠要塞）→ `|z − jungle.wz|` 升序 → z 升序，取第 1 个；
 *   ⑧ 落斑块**质心**；不合法则螺旋找，仍不行回退到质心附近首个合法点。
 *
 * ⚠️ **确定性**：tie 用坐标字典序 ⇒ 跨机 / 跨 Worker 结果恒一致（红线 2）。
 *
 * @param {number} seed
 * @param {{colMinNy:Map<string,number>}|null} geo 已加载产物几何
 *   ⚠️ 传 null 时 `floorY` 返回 null —— 调用方须在 GEN 异步段 await loadStructure 后重算。
 * @returns {{wx:number, wz:number, floorY:number|null, minH:number, span:number}|null}
 */
export function computeMysticalSiteAnchor(seed, geo = null) {
  // ☠️ 坐标搜索与 baseY 分开缓存（照妖巢）：坐标不依赖产物，baseY 才依赖。
  if (anchorMemo.has(seed)) {
    const cached = anchorMemo.get(seed);
    if (!cached) return null;
    return Object.freeze({
      ...cached,
      floorY: geo ? mysticalSiteBaseY(cached.wx, cached.wz, seed, geo) : null,
    });
  }

  const jungle = computeJungleFortressAnchor(seed);
  const stash = (coords) => {
    if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
    anchorMemo.set(seed, coords);
  };
  if (!jungle) { stash(null); return null; }

  const shallow = computeShallowTarnAnchor(seed);
  const arena = computeArenaAnchor(seed);
  const burningArena = computeBurningArenaAnchor(seed);
  const citadel = computeRuinedCitadelAnchor(seed);
  const wd = computeWildenDenAnchor(seed);

  // 搜索窗：x 上界 = 要塞西缘 − 本占地东伸 − 净空（是**最东**的合法 x）
  const xHi = jungle.wx - JUNGLE_FORTRESS_HALF_X - MYSTICAL_SITE_LOCAL_MAX - JUNGLE_CLEARANCE;
  const xLo = xHi - MYSTICAL_SITE_MAX_GAP;
  const zLo = jungle.wz - MYSTICAL_SITE_SEARCH_HALF_Z;
  const zHi = jungle.wz + MYSTICAL_SITE_SEARCH_HALF_Z;

  const nx = Math.ceil((xHi - xLo) / COARSE_STEP) + 1;
  const nz = Math.ceil((zHi - zLo) / COARSE_STEP) + 1;
  const grid = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const wx = xLo + i * COARSE_STEP, wz = zLo + j * COARSE_STEP;
      grid[i + j * nx] =
        (getBiome(wx, wz, seed) === 'FOREST' && generateHeight(wx, wz, seed) > SEA_Y) ? 1 : 0;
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
    let n = 0, sumX = 0, sumZ = 0, east = -Infinity;
    while (stack.length) {
      const k = stack.pop();
      const i = k % nx, j = (k - i) / nx;
      const wx = xLo + i * COARSE_STEP, wz = zLo + j * COARSE_STEP;
      n++; sumX += wx; sumZ += wz;
      if (wx > east) east = wx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || ii >= nx || jj < 0 || jj >= nz) continue;
        const kk = ii + jj * nx;
        if (grid[kk] && label[kk] < 0) { label[kk] = id; stack.push(kk); }
      }
    }
    if (n >= MYSTICAL_SITE_MIN_PATCH_CELLS) {
      patches.push({ cells: n, cx: Math.round(sumX / n), cz: Math.round(sumZ / n), east });
    }
  }
  // 「再向西一个」：最东缘降序（最靠要塞）→ |z − jungle.wz| 升序 → z 升序
  patches.sort((a, b) =>
    (b.east - a.east) ||
    (Math.abs(a.cz - jungle.wz) - Math.abs(b.cz - jungle.wz)) ||
    (a.cz - b.cz));

  const blockerAt = (wx, wz) =>
    fixedBlockerAt(wx, wz, jungle, shallow, arena, burningArena, citadel, wd, seed);

  let chosen = null;
  const tryAt = (wx, wz) => {
    if (wx > xHi || wz < zLo || wz > zHi) return false;
    if (blockerAt(wx, wz)) return false;
    const f = exactFootprint(wx, wz, seed);
    if (!f) return false;
    chosen = { wx, wz, ...f };
    return true;
  };

  for (const p of patches) {
    if (tryAt(p.cx, p.cz)) break;
    // 螺旋：按半径升序、同半径按 (dz,dx) 字典序 ⇒ 确定性
    let hit = false;
    outer:
    for (let r = COARSE_STEP; r <= MYSTICAL_SITE_CENTER_SEARCH_R; r += COARSE_STEP) {
      for (let dz = -r; dz <= r; dz += COARSE_STEP) {
        for (let dx = -r; dx <= r; dx += COARSE_STEP) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (tryAt(p.cx + dx, p.cz + dz)) { hit = true; break outer; }
        }
      }
    }
    if (hit) break;
  }

  if (!chosen) { stash(null); return null; }
  const coords = Object.freeze({
    wx: chosen.wx, wz: chosen.wz, minH: chosen.minH, span: chosen.span,
  });
  stash(coords);
  return Object.freeze({
    ...coords,
    floorY: geo ? mysticalSiteBaseY(coords.wx, coords.wz, seed, geo) : null,
  });
}

/**
 * 占地 AABB 是否与本 region 相交（layout 层裁剪用）。
 *
 * ⚠️ **不能写成「只在锚点所在 region 携带」**：16×16 占地可跨 2×2 个 region，
 * 只让一个 region 携带会让邻区负责的那部分**缺半边**。
 */
export function mysticalSiteOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx + MYSTICAL_SITE_LOCAL_MIN, maxX = anchor.wx + MYSTICAL_SITE_LOCAL_MAX;
  const minZ = anchor.wz + MYSTICAL_SITE_LOCAL_MIN, maxZ = anchor.wz + MYSTICAL_SITE_LOCAL_MAX;
  const rMinX = regionX * REGION_SIZE, rMaxX = rMinX + REGION_SIZE - 1;
  const rMinZ = regionZ * REGION_SIZE, rMaxZ = rMinZ + REGION_SIZE - 1;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 点是否落在占地内（16×16 矩形，本地 [−7,8]）。
 * 唯一权威（红线 1）：apply.js 的撒布剔除与植被让路都用这一份。
 */
export function inMysticalSiteFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= MYSTICAL_SITE_LOCAL_MIN && dx <= MYSTICAL_SITE_LOCAL_MAX &&
        dz >= MYSTICAL_SITE_LOCAL_MIN && dz <= MYSTICAL_SITE_LOCAL_MAX) return true;
  }
  return false;
}

/**
 * 瞬移落点与占地**东缘**的水平净距（格）。
 *
 * 结构在丛林要塞西侧 ⇒ 落点在其**东**缘（靠 City 那一侧），玩家面朝西就能看到祭坛。
 * 取 6 的理由同妖巢/废弃堡垒/丛林要塞：离缘太近被结构挡视线，太远失去方位感。
 */
export const MYSTICAL_SITE_TELEPORT_GAP = 6;

/**
 * 瞬移到神秘祭坛的落点（设置面板按钮，用户 2026-12-02：「就放在妖巢的右侧」）。
 *
 * 落点 = 占地**东缘**再向东 `MYSTICAL_SITE_TELEPORT_GAP` 格、z 取锚点中线。
 *
 * ⚠️ **y 必须用「地表权威」+ 1，不能用 baseY**：
 * 祭坛土台比周边地表高（逐列石墩抬起来的），用 baseY+1 会让玩家**悬空**。
 * 判据转调 `mysticalSiteSurfaceYAt`（地表唯一权威，红线 1），不在此复算。
 *
 * ⚠️ **唯一权威**：`Game.teleportToMysticalSite` 与 E2E 都消费本函数，不得各自复算。
 *
 * @param {number} seed
 * @returns {{x:number, y:number, z:number}|null} 该 seed 没有祭坛时返回 null
 */
export function mysticalSiteTeleportPoint(seed) {
  const a = computeMysticalSiteAnchor(seed);
  if (!a) return null;
  const x = a.wx + MYSTICAL_SITE_LOCAL_MAX + MYSTICAL_SITE_TELEPORT_GAP;
  const z = a.wz;
  const y = mysticalSiteSurfaceYAt(x, z, seed, a) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}
