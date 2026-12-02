// src/gen/structures/wilden-den-terrain.js — Wilden Den 地形耦合
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §5.2.1 / §5.5
//
// ## 与丛林要塞的关键差异
// 丛林要塞是 159×155 **方形地基**，有地下房间内腔与裙边包络场；
// 本结构是 38×40 **圆形土墩塔**，无内腔、**不做裙边**（spec N1：不做原版 beard_thin，
// 它整体抬升周边地形，与逐列石墩是两套方案，混用会打架）。
//
// ## 本文件的职责
//   ① `wildenDenGeometry`：产物的逐列竖直构成（**纯派生**，不依赖 seed/锚点）
//   ② `noteWildenDenData`：登记产物，供纯查询路径预热
//   ③ `wildenDenSurfaceYAt`：地表**唯一权威**（墩/瞬移/植被/单测共用）
//   ④ `fillWildenDenPiers`：逐列 mud 石墩托底
//   ⑤ `inWildenDenVegZone`：植被管理区（防树冠打穿塔顶）
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { nativeHeightOf } from '../native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import { WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z, WILDEN_DEN_FLOOR_ROW } from './wilden-den-data.js';

/**
 * 植被管理区的外延宽度（格）。
 *
 * 取 8 而不是丛林要塞的 16：本结构占地 38×40 比它（159×155）小得多，
 * 而树冠半径 ≤3（VEGETATION_EXT）⇒ 8 格足够护住塔顶。
 */
export const WILDEN_DEN_VEG_BAND = 8;

/**
 * 产物的逐列竖直构成（石墩 / baseY 公式 / 单测共用的**唯一派生源**）。
 *
 * 红线 1：这是**可重建的派生数据**，不是第二份体素权威。按产物对象 WeakMap 缓存
 * （同 `jungleFortressGeometry` 手法）；它只依赖产物，不依赖 seed/锚点。
 *
 * ☠️ **必须在锚点发现之前就绪**：baseY 公式 `max(nat + 1 − colMinNy)` 要读 colMinNy，
 *    若把它放在石墩那一步会让「锚点依赖石墩、石墩依赖锚点」成循环依赖。
 *
 * @param {{blocks:Array<{x:number,y:number,z:number,type:string,direction:number}>}} data 已加载产物
 * @returns {{
 *   colMinNy: Map<string,number>,   // "px,pz" → 该列最低实心 ny
 *   colMaxNy: Map<string,number>,   // "px,pz" → 该列最高实心 ny
 *   solid: Set<string>,             // "px,ny,pz" 产物实心
 *   air: Set<string>,               // "px,ny,pz" 产物显式 air（本结构恒空）
 * }}
 */
const WD_GEOM_CACHE = new WeakMap();
export function wildenDenGeometry(data) {
  if (WD_GEOM_CACHE.has(data)) return WD_GEOM_CACHE.get(data);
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
  WD_GEOM_CACHE.set(data, entry);
  return entry;
}

/**
 * 登记产物（GEN 一加载就调）。
 *
 * 纯查询路径（锚点发现的 baseY 计算 / 瞬移 / 单测）也要能拿到几何，
 * 不能依赖石墩那一步跑过。WeakMap 按对象缓存 ⇒ 这里只是触发一次派生。
 */
export function noteWildenDenData(data) {
  if (data && data.blocks && data.blocks.length) wildenDenGeometry(data);
}

/**
 * 某列的地表高度（**唯一权威**：墩 / 瞬移落点 / 植被 / 单测共用）。
 *
 * ⚠️ 不得在别处再写一份 —— 两份漂移会让瞬移落点与真实地表差几格
 * （浅水高台踩过完全同形的坑：玩家悬空或埋进土里）。
 *
 * ⚠️ **本结构不做裙边/beard_thin**（spec N1）：原版 beard_thin 会把周围地形整体抬升，
 *    与逐列石墩是两套方案，混用会打架。故本函数恒等于 `nativeHeightOf`。
 *    仍必须导出这一个权威函数（红线 1）：将来若加裙边，只改这里一处。
 *
 * ⚠️ **与 `fillColumn` 同口径**：返回值是植被基点的唯一权威（apply 阶段 3 的 surface+1），
 *    读旧口径会把草/花/树写到真实地表**里**而不是之上。
 *
 * @param {number} wx @param {number} wz @param {number} seed
 * @param {{wx:number, wz:number, floorY:number}|null} _anchor 本结构不用它（无裙边），保留参数以与先例同形
 * @returns {number}
 */
export function wildenDenSurfaceYAt(wx, wz, seed, _anchor) {
  return nativeHeightOf(wx, wz, seed);
}

/**
 * 逐列 mud 石墩托底。
 *
 * 逐列从「该列最低产物实心的下一格」向下写 `mud`，直到自然地表。
 * 材质选塔身主材（mud 2759 格 = 29.9%）⇒ 观感是「建筑自己的基座加高」
 * 而不是外来土墩（同丛林要塞选 mossy_stone_bricks 的理由）。
 *
 * ⚠️ **必须在光栅化之后调**（同 DR-8 层序），且逐格守 `blocks[idx] === 0`
 *    ⇒ 永不覆盖产物。
 * ⚠️ **不补 groundSupport**（rasterizeStructure 第 9 参 false）：那套是「贴地层向下探 ≤5 格」，
 *    与本函数的「逐列补到自然地表」语义不同，两者叠加会重复写且探不到底。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor floorY = baseY
 * @param {number} seed
 * @param {import('../../voxel/block-registry.js').BlockRegistry} registry
 * @param {{blocks:Array}} data 已加载产物（调用方在异步上下文 await 后传入）
 */
export function fillWildenDenPiers(column, anchor, seed, registry, data) {
  if (!data || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const { colMinNy } = wildenDenGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const mudId = registry.idOf('mud');
  if (!mudId) return;
  const baseY = anchor.floorY;

  for (const [ck, minNy] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    // 产物已以中心为原点 ⇒ 直接相加，不再减 HALF
    const wx = anchor.wx + px;
    const wz = anchor.wz + pz;
    const lx = wx - colMinX, lz = wz - colMinZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const baseWy = baseY + (minNy - WILDEN_DEN_FLOOR_ROW);
    const h = nativeHeightOf(wx, wz, seed);
    for (let wy = baseWy - 1; wy > h; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      const idx = blockIndex(lx, wy, lz);
      if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物（含已写入的任何方块）
      column.blocks[idx] = mudId;
    }
  }
}

/**
 * 点是否落在**植被管理区**内（占地 + 8 格的外接方形）。
 *
 * ⚠️ **不是占地**：撒布剔除用 `inWildenDenFootprint`（占地），两个判据分开。
 * ⚠️ 不做这步 ⇒ 本仓 FOREST 的巨树/杜鹃（阶段 2.8/2.85 在结构之后）树冠会打穿塔顶
 *    （反目标 A2）。
 *
 * @param {Array<{wx:number, wz:number}|null>} anchors 邻域 layouts 的 wildenDen
 */
export function inWildenDenVegZone(wx, wz, anchors) {
  if (!anchors) return false;
  const bx = WILDEN_DEN_HALF_X + WILDEN_DEN_VEG_BAND;
  const bz = WILDEN_DEN_HALF_Z + WILDEN_DEN_VEG_BAND;
  for (const a of anchors) {
    if (!a) continue;
    if (Math.abs(wx - a.wx) <= bx && Math.abs(wz - a.wz) <= bz) return true;
  }
  return false;
}