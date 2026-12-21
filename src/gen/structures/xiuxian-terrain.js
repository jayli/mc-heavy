// src/gen/structures/xiuxian-terrain.js — 修仙山庄地形耦合（沙墩托底 / 占地判据）
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md §3.3
//
// ## 落位方式（与宫殿/末地城同构）
// 山顶（归一化 ny=1，即整座山的 y=2 层）坐在 `floorY = 占地内自然最高 + 1`
// （取 `nativeHeightOf`，与 `fillColumn` 同源）。露空的列由 `fillXiuxianPiers`
// 从产物最低实心向下补 `sand` 到自然地表。
//
// ## 分桶（2026-12-21，阻断级）
// 山庄产物 132.6 万格 / 34,221 列 —— `for (const [ck, minNy] of colMinNy)` 全量遍历 +
// `ck.split(',')` 的写法（照 palace 抄）对每个相交 column 都走全部 34,221 列：
// 实测 **4.68ms/列**（比未分桶的 rasterizeStructure 3.4ms 还贵）。改为按 column 分桶：
// `colMinNyByCol: Map<"cx,cz", Map<"lx,lz", minNy>>`，只取本列 ~256 条。
//
// ⚠️ `noteXiuxianData` 的 `colMinNy` 全量构建实测 **85ms**（在 GEN 路径内）—— 只建
// 「按 column 分桶」的懒视图（一次遍历即分桶，后续 O(1) 查）：
// 产物的 `data.colBuckets`（`structure-json.js` 已按 16×16 本地列分好）直接给出
// 「某本地 column 有哪些格」，`xiuxianGeometry` 只对每桶算 minNy，**不碰 133 万格主循环**
// 之外的东西（仍是一次 O(n) 遍历，但只在首次调用；后续按列 O(1)）。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { nativeHeightOf } from '../native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  XIUXIAN_FLOOR_ROW, XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X,
  XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z, XIUXIAN_VEG_BAND,
} from './xiuxian-data.js';

/** 产物几何（按产物对象缓存：按本地 column 分桶的 colMinNy / colMaxNy）。 */
const XC_GEOM_CACHE = new WeakMap();

/**
 * 从已加载产物派生列几何（唯一派生源，红线 1）。
 *
 * 返回：
 *   · `colMinNy` / `colMaxNy` — 兼容全量视图（Map<"x,z", number>）？**不再构建全量 Map**
 *     （133 万格 + 34,221 列字符串 split 实测 ~85ms + 昂贵 GC）。
 *   · `byCol` — `Map<"bcx,bcz", Map<"lx,lz", {minNy, maxNy}>>`（本地 column 键 → 列内坐标 →
 *     归一化 y 极值）。`fillXiuxianPiers` 只查本列键，O(本列 256 列)。
 *
 * @param {{blocks:Array<{x:number,y:number,z:number}>, colBuckets?:Map<string,Int32Array>}} data
 * @returns {{byCol: Map<string, Map<string, {minNy:number, maxNy:number}>>, colCount:number}}
 */
export function xiuxianGeometry(data) {
  if (XC_GEOM_CACHE.has(data)) return XC_GEOM_CACHE.get(data);
  const byCol = new Map();
  const buckets = data.colBuckets;
  if (buckets) {
    // 走分桶：每个本地 column 直接拿它的方块下标数组，只遍历本桶（总工作量仍 O(n)，但
    // 没有 133 万次字符串拼接 + split 的额外分配，且降为按 column 的独立小 Map）。
    for (const [colKey, arr] of buckets) {
      let col = byCol.get(colKey);
      if (!col) { col = new Map(); byCol.set(colKey, col); }
      for (let k = 0; k < arr.length; k++) {
        const b = data.blocks[arr[k]];
        const ck = `${b.x},${b.z}`;
        const e = col.get(ck);
        if (!e) col.set(ck, { minNy: b.y, maxNy: b.y });
        else {
          if (b.y < e.minNy) e.minNy = b.y;
          if (b.y > e.maxNy) e.maxNy = b.y;
        }
      }
    }
  } else {
    // 兜底：产物无 colBuckets（旧产物/单测桩）→ 全量扫（只对小镇结构会走到）
    for (const b of data.blocks) {
      const bcx = Math.floor(b.x / 16), bcz = Math.floor(b.z / 16);
      const bk = `${bcx},${bcz}`;
      let col = byCol.get(bk);
      if (!col) { col = new Map(); byCol.set(bk, col); }
      const ck = `${b.x},${b.z}`;
      const e = col.get(ck);
      if (!e) col.set(ck, { minNy: b.y, maxNy: b.y });
      else {
        if (b.y < e.minNy) e.minNy = b.y;
        if (b.y > e.maxNy) e.maxNy = b.y;
      }
    }
  }
  const entry = { byCol, colCount: byCol.size > 0 ? countCols(byCol) : 0 };
  XC_GEOM_CACHE.set(data, entry);
  return entry;
}

function countCols(byCol) {
  let n = 0;
  for (const col of byCol.values()) n += col.size;
  return n;
}

/** 登记产物（GEN 一加载就调）。 */
export function noteXiuxianData(data) {
  if (data && data.blocks && data.blocks.length) xiuxianGeometry(data);
}

/**
 * 某列的地表高度权威（瞬移 / 单测共用）。本结构不做裙边，恒等于 naturalHeightOf。
 */
export function xiuxianSurfaceYAt(wx, wz, seed) {
  return nativeHeightOf(wx, wz, seed);
}

/**
 * 逐列 sand 石墩托底（只处理本 column 的桶）。
 *
 * 逐列从「该列最低产物实心的下一格」向下写 `sand`，直到自然地表。
 *
 * ⚠️ **必须在光栅化之后调**，且逐格守 `blocks[idx] === 0` ⇒ 永不覆盖产物。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor
 * @param {number} seed
 * @param {*} registry
 * @param {{blocks:Array}} data 已加载产物
 */
export function fillXiuxianPiers(column, anchor, seed, registry, data) {
  if (!data || !data.blocks || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const sandId = registry.idOf('sand');
  if (sandId === undefined) return;
  const { byCol } = xiuxianGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const baseY = anchor.floorY;

  // 本 column 在**本地坐标**里的 16×16 范围：本地 x = 世界 x − anchor.wx
  // 本地 column 键 = floor(本地 x / 16)。锚点是整数 ⇒ 本地 x 与会话坐标同为整数。
  const localX0 = colMinX - anchor.wx, localZ0 = colMinZ - anchor.wz;
  const bkeys = new Set();
  for (let dx = 0; dx <= 15; dx++) bkeys.add(`${Math.floor((localX0 + dx) / 16)}`);
  const bzKeys = new Set();
  for (let dz = 0; dz <= 15; dz++) bzKeys.add(`${Math.floor((localZ0 + dz) / 16)}`);
  for (const bx of bkeys) {
    for (const bz of bzKeys) {
      const col = byCol.get(`${bx},${bz}`);
      if (!col) continue;
      for (const [ck, e] of col) {
        const [px, pz] = ck.split(',').map(Number);
        const wx = anchor.wx + px, wz = anchor.wz + pz;
        const lx = wx - colMinX, lz = wz - colMinZ;
        if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
        const baseWy = baseY + (e.minNy - XIUXIAN_FLOOR_ROW);
        const h = nativeHeightOf(wx, wz, seed);
        for (let wy = baseWy - 1; wy > h; wy--) {
          if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
          const idx = blockIndex(lx, wy, lz);
          if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物
          column.blocks[idx] = sandId;
        }
      }
    }
  }
}

/**
 * 点是否落在占地矩形内（唯一权威：撒布剔除/单测等）。
 */
export function inXiuxianFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= XIUXIAN_LOCAL_MIN_X && dx <= XIUXIAN_LOCAL_MAX_X
        && dz >= XIUXIAN_LOCAL_MIN_Z && dz <= XIUXIAN_LOCAL_MAX_Z) return true;
  }
  return false;
}

/**
 * 点是否落在植被管理区（占地 + XIUXIAN_VEG_BAND）。
 * 与 `inXiuxianFootprint` 分开：撒布剔除用占地，树冠让路用管理区。
 */
export function inXiuxianVegZone(wx, wz, anchors) {
  if (!anchors) return false;
  const B = XIUXIAN_VEG_BAND;
  const loX = XIUXIAN_LOCAL_MIN_X - B;
  const hiX = XIUXIAN_LOCAL_MAX_X + B;
  const loZ = XIUXIAN_LOCAL_MIN_Z - B;
  const hiZ = XIUXIAN_LOCAL_MAX_Z + B;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= loX && dx <= hiX && dz >= loZ && dz <= hiZ) return true;
  }
  return false;
}
