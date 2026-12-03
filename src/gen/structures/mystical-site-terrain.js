// src/gen/structures/mystical-site-terrain.js — 神秘祭坛地形耦合
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §4.5 / §6.2
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// ## 与妖巢（wilden-den-terrain.js）的同构与差异
// 同构：逐列石墩托底、地表唯一权威、植被管理区、几何 WeakMap 派生。
// 差异：
//   · 本结构 **16×16 方形土台**（256 列 colMinNy 恒 1），妖巢是 38×40 圆形土墩（1113 列起伏）
//   · `FLOOR_ROW = 1`（不是 5）⇒ baseY 公式退化为 `max(nat) + 1`
//   · 墩材质取 **dirt**（祭坛主材 256/499 = 51.3%），妖巢取 mud
//   · 同样**不做裙边/beard_thin**：那会整体抬升周边地形，与逐列石墩是两套方案
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { nativeHeightOf } from '../native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  MYSTICAL_SITE_FLOOR_ROW, MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX,
} from './mystical-site-data.js';

/**
 * 植被管理区的外延宽度（格）。
 *
 * 取 8（照妖巢）：本结构占地 16×16 比它（38×40）更小，而树冠半径 ≤3（VEGETATION_EXT）
 * ⇒ 8 格足够护住围栏顶。巨树/杜鹃的 AABB 达 17×17，管理区必须比占地大。
 */
export const MYSTICAL_SITE_VEG_BAND = 8;

/**
 * 产物的逐列竖直构成（石墩 / baseY 公式 / 单测共用的**唯一派生源**）。
 *
 * 红线 1：这是**可重建的派生数据**，不是第二份体素权威。按产物对象 WeakMap 缓存。
 *
 * ☠️ **必须在锚点发现之前就绪**：baseY 公式要读 colMinNy，
 *    若把它放在石墩那一步会让「锚点依赖石墩、石墩依赖锚点」成循环依赖。
 *
 * @param {{blocks:Array<{x:number,y:number,z:number,type:string,direction:number}>}} data 已加载产物
 */
const MS_GEOM_CACHE = new WeakMap();
export function mysticalSiteGeometry(data) {
  if (MS_GEOM_CACHE.has(data)) return MS_GEOM_CACHE.get(data);
  const colMinNy = new Map(), colMaxNy = new Map();
  const solid = new Set(), air = new Set();
  for (const b of data.blocks) {
    const k3 = `${b.x},${b.y},${b.z}`;
    if (b.type === 'air') { air.add(k3); continue; }
    solid.add(k3);
    const ck = `${b.x},${b.z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || b.y < lo) colMinNy.set(ck, b.y);
    const hi = colMaxNy.get(ck);
    if (hi === undefined || b.y > hi) colMaxNy.set(ck, b.y);
  }
  const entry = { colMinNy, colMaxNy, solid, air };
  MS_GEOM_CACHE.set(data, entry);
  return entry;
}

/**
 * 登记产物（GEN 一加载就调）。
 * 纯查询路径（baseY 计算 / 瞬移 / 单测）也要能拿到几何，不能依赖石墩那一步跑过。
 */
export function noteMysticalSiteData(data) {
  if (data && data.blocks && data.blocks.length) mysticalSiteGeometry(data);
}

/**
 * 某列的地表高度（**唯一权威**：墩 / 瞬移落点 / 植被 / 单测共用）。
 *
 * ⚠️ 不得在别处再写一份 —— 两份漂移会让瞬移落点与真实地表差几格
 * （浅水高台/丛林要塞都踩过同形坑：玩家悬空或埋进土里）。
 *
 * ⚠️ **本结构不做裙边**：故本函数恒等于 `nativeHeightOf`。
 *    仍必须导出这一个权威函数（红线 1）：将来若加裙边，只改这里一处。
 */
export function mysticalSiteSurfaceYAt(wx, wz, seed, _anchor) {
  return nativeHeightOf(wx, wz, seed);
}

/**
 * 逐列 dirt 石墩托底。
 *
 * 逐列从「该列最低产物实心的下一格」向下写 `dirt`，直到自然地表。
 * 材质选祭坛主材（dirt 256 格 = 51.3%）⇒ 观感是「祭坛自己的土台加高」。
 *
 * ⚠️ **必须在光栅化之后调**，且逐格守 `blocks[idx] === 0` ⇒ 永不覆盖产物。
 * ⚠️ **不补 groundSupport**（rasterizeStructure 第 9 参 false）：那套是「贴地层向下探 ≤5 格」，
 *    与本函数的「逐列补到自然地表」语义不同，叠加会重复写且探不到底。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor floorY = baseY
 */
export function fillMysticalSitePiers(column, anchor, seed, registry, data) {
  if (!data || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const { colMinNy } = mysticalSiteGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const dirtId = registry.idOf('dirt');
  if (!dirtId) return;
  const baseY = anchor.floorY;

  for (const [ck, minNy] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    // 产物已以中心为原点 ⇒ 直接相加，不再减 HALF
    const wx = anchor.wx + px;
    const wz = anchor.wz + pz;
    const lx = wx - colMinX, lz = wz - colMinZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const baseWy = baseY + (minNy - MYSTICAL_SITE_FLOOR_ROW);
    const h = nativeHeightOf(wx, wz, seed);
    for (let wy = baseWy - 1; wy > h; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      const idx = blockIndex(lx, wy, lz);
      if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物
      column.blocks[idx] = dirtId;
    }
  }
}

/**
 * 点是否落在**植被管理区**内（占地 + 8 格的外接方形）。
 *
 * ⚠️ **不是占地**：撒布剔除用 `inMysticalSiteFootprint`（占地），两个判据分开。
 * ⚠️ 不做这步 ⇒ 本仓 FOREST 的巨树/杜鹃（阶段 2.8/2.85 在结构之后）树冠会打穿围栏。
 */
export function inMysticalSiteVegZone(wx, wz, anchors) {
  if (!anchors) return false;
  // ☠️ 用真实本地区间 [−7,8] 而不是 ±HALF：偶数边长不对称，
  //   用 ±7 会让管理区在 +x/+z 侧少护一格（与占地判据同口径）。
  const lo = MYSTICAL_SITE_LOCAL_MIN - MYSTICAL_SITE_VEG_BAND;
  const hi = MYSTICAL_SITE_LOCAL_MAX + MYSTICAL_SITE_VEG_BAND;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= lo && dx <= hi && dz >= lo && dz <= hi) return true;
  }
  return false;
}
