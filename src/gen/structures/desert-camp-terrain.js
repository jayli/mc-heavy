// src/gen/structures/desert-camp-terrain.js — 沙漠兵营台地整形（P3 Task 2）
//
// 用户 2026-11-29：「类似于形成一个新的沙漠地带内部的小地形」+ 裁定「平整台地」。
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §3.4 / §2.11
//
// ## 三步手法（照 fillShallowTarnBasin / fillTarnPlateau）
//   ① **削平**：targetY 以上一律清空（含原山体与原水体）
//   ② **铺地表**：内圈 chiseled_sandstone / 边缘 RIM 圈 cut_sandstone / 缓坡 sand
//   ③ **向下填实**到 WORLD_MIN_Y+1：空气**与天然水**都换成 stone
//
// ⚠️ ③ 的两个理由都是既有实测坑：
//   · `carveCaves` 在 `fillColumn` **之后**挖洞 ⇒ 不填实的话玩家挖开地面会掉进洞里
//     （竞技场占地内实测 236 列曾在地板正下方就是空气）；
//   · 只填空气不填水 ⇒ 地面**正下方**留一层天然水（浅水高台实测 492 列，
//     用户看到的是「湖底下面还有一层水」）。
//
// ## 为什么方形而不是圆形
// 营地是 91×91 的方形布局（11 座建筑按边排布），故整形区用 `max(|dx|,|dz|)`（切比雪夫距离）。
// 高台地带/浅水高台是圆形因为它们是自然地貌；本结构是人造营地。
//
// ## 台地怎么「看得见」（⚠️ 不能靠色差）
// 实测 chiseled_sandstone 与 desert sand 的**均值色距只有 9**（几乎同色）。
// 判别力来自三处：① 雕花图案 ≠ 沙粒噪声 ② 边缘 RIM 圈换 cut_sandstone 图案
// ③ 台地相对周围的高差。Tier 4 判据必须量**纹理方差**而不是均值差（设计稿 §2.11）。
//
// Worker 同构（红线 8）：无 DOM、无 three。
import { generateHeight } from '../terrain.js';
import { blockIndex, WORLD_MIN_Y, WORLD_MAX_Y } from '../../voxel/constants.js';
import { DESERT_CAMP_HALF, DESERT_CAMP_SLOPE, DESERT_CAMP_RIM } from './desert-camp-data.js';

/** 整形区外缘（占地 + 缓坡） */
const OUTER = DESERT_CAMP_HALF + DESERT_CAMP_SLOPE;

/**
 * 是否在整形区内（**方形**，含缓坡）。
 * ⚠️ 用切比雪夫距离 `max(|dx|,|dz|)`，不是欧氏距离 —— 营地是方的。
 */
export function inDesertCampPlateau(wx, wz, anchor) {
  if (!anchor) return false;
  return Math.max(Math.abs(wx - anchor.wx), Math.abs(wz - anchor.wz)) <= OUTER;
}

/**
 * 目标地表高度：内圈恒 `anchor.floorY`，缓坡带线性过渡到自然高度。
 *
 * ⚠️ **seed 是显式必填参数**，不从 anchor 里摸 —— 实测踩过：写成 `anchor.seed ?? 0`
 *    会让漏传 seed 的调用方**静默用 seed 0 算地形**（自然高度 11 vs 真实 1），
 *    而内圈判据全绿（内圈不用 seed）。AGENTS.md：不得让 fallback 供关键值。
 *
 * @param {number} wx @param {number} wz
 * @param {{wx:number, wz:number, floorY:number}} anchor
 * @param {number} seed
 */
export function desertCampSurfaceYAt(wx, wz, anchor, seed) {
  const d = Math.max(Math.abs(wx - anchor.wx), Math.abs(wz - anchor.wz));
  if (d <= DESERT_CAMP_HALF) return anchor.floorY;
  // 缓坡：t 从 0（占地边缘）到 1（整形区外缘）
  const t = Math.min(1, (d - DESERT_CAMP_HALF) / DESERT_CAMP_SLOPE);
  const nat = generateHeight(wx, wz, seed);
  return Math.round(anchor.floorY + (nat - anchor.floorY) * t);
}

/**
 * 地表方块：内圈雕花砂岩 / 边缘轮廓带切制砂岩 / 缓坡保持沙。
 *
 * ⚠️ **缓坡必须是 sand 而不是 grass**：`fillShallowTarnBasin` 记的 v2.15 实测坑 ——
 * 只用保守圆裁剪会让缓坡那些列的 targetY 等于自然高度，但「削平 + 铺地表」仍会把
 * 自然地表材质刷成 grass ⇒ **沙漠里冒出一圈绿色**。本函数按距离显式分流，避免那个坑。
 */
export function desertCampSurfaceBlock(wx, wz, anchor) {
  const d = Math.max(Math.abs(wx - anchor.wx), Math.abs(wz - anchor.wz));
  if (d > DESERT_CAMP_HALF) return 'sand';
  // 轮廓带 = 最外 RIM 圈（d ∈ (HALF-RIM, HALF]）
  if (d > DESERT_CAMP_HALF - DESERT_CAMP_RIM) return 'cut_sandstone';
  return 'chiseled_sandstone';
}

/**
 * 台地整形：削平 + 铺地表 + 向下填实。**只扫本 column 与整形区的交集**。
 *
 * ⚠️ 调用时机：在 `fillColumn` + `carveCaves` **之后**（要覆盖它们的结果），
 * 在建筑光栅化**之前**（建筑要落在整平后的地面上）。P4 接进 apply.js 的阶段 2.46。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor
 * @param {number} seed
 * @param {object} registry
 */
export function fillDesertCampPlateau(column, anchor, seed, registry) {
  if (!anchor) return;
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  // 只扫交集 —— 整形区外一格都不碰（性能 + 零影响）
  const x0 = Math.max(colMinX, anchor.wx - OUTER);
  const x1 = Math.min(colMinX + 15, anchor.wx + OUTER);
  const z0 = Math.max(colMinZ, anchor.wz - OUTER);
  const z1 = Math.min(colMinZ + 15, anchor.wz + OUTER);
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
  // 缓坡要知道自然高度 ⇒ seed 显式传给 surfaceYAt（不挂进 anchor，避免隐式兼底）

  for (let wx = x0; wx <= x1; wx++) {
    const lx = wx - colMinX;
    for (let wz = z0; wz <= z1; wz++) {
      const lz = wz - colMinZ;
      const targetY = desertCampSurfaceYAt(wx, wz, anchor, seed);

      // ── ① 削平：targetY 以上一律清空 ──
      for (let y = targetY + 1; y < WORLD_MAX_Y; y++) {
        const idx = blockIndex(lx, y, lz);
        if (column.blocks[idx] !== 0) column.blocks[idx] = 0;
      }

      // ── ② 地表 ──
      column.blocks[blockIndex(lx, targetY, lz)] = idOfName(desertCampSurfaceBlock(wx, wz, anchor));

      // ── ③ 向下填实（空气与天然水都换成石头）──
      for (let y = WORLD_MIN_Y + 1; y < targetY; y++) {
        const idx = blockIndex(lx, y, lz);
        const cur = column.blocks[idx];
        if (cur === 0 || cur === waterId || cur === swampWaterId) column.blocks[idx] = stoneId;
      }
    }
  }
}