// src/gen/structures/palace-terrain.js — 宫殿地形耦合（沙墩托底 / 占地判据）
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md
//
// ## 落位方式（与树篱迷宫/末地城同构）
// 地台（归一化 ny=1）坐在 `floorY = 占地内自然最高 + 1`（取 `nativeHeightOf`，与 `fillColumn` 同源）。
// 露空的列由 `fillPalacePiers` 从产物最低实心向下补 `sand` 到自然地表。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { nativeHeightOf } from '../native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  PALACE_FLOOR_ROW, PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X,
  PALACE_LOCAL_MIN_Z, PALACE_LOCAL_MAX_Z, PALACE_VEG_BAND,
} from './palace-data.js';

/** 产物几何（colMinNy 的派生缓存，按产物对象 WeakMap）。 */
const PC_GEOM_CACHE = new WeakMap();

/**
 * 从已加载产物派生列几何（唯一派生源，红线 1）。
 * @param {{blocks:Array<{x:number,y:number,z:number}>}} data
 * @returns {{colMinNy:Map<string,number>, colMaxNy:Map<string,number>}}
 */
export function palaceGeometry(data) {
  if (PC_GEOM_CACHE.has(data)) return PC_GEOM_CACHE.get(data);
  const colMinNy = new Map();
  const colMaxNy = new Map();
  for (const b of data.blocks) {
    const ck = `${b.x},${b.z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || b.y < lo) colMinNy.set(ck, b.y);
    const hi = colMaxNy.get(ck);
    if (hi === undefined || b.y > hi) colMaxNy.set(ck, b.y);
  }
  const entry = { colMinNy, colMaxNy };
  PC_GEOM_CACHE.set(data, entry);
  return entry;
}

/** 登记产物（GEN 一加载就调）。 */
export function notePalaceData(data) {
  if (data && data.blocks && data.blocks.length) palaceGeometry(data);
}

/**
 * 某列的地表高度权威（瞬移 / 单测共用）。本结构不做裙边，恒等于 naturalHeightOf。
 */
export function palaceSurfaceYAt(wx, wz, seed) {
  return nativeHeightOf(wx, wz, seed);
}

/**
 * 逐列 sand 石墩托底。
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
export function fillPalacePiers(column, anchor, seed, registry, data) {
  if (!data || !data.blocks || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const { colMinNy } = palaceGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const sandId = registry.idOf('sand');
  if (sandId === undefined) return;
  const baseY = anchor.floorY;

  for (const [ck, minNy] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const lx = wx - colMinX, lz = wz - colMinZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const baseWy = baseY + (minNy - PALACE_FLOOR_ROW);
    const h = nativeHeightOf(wx, wz, seed);
    for (let wy = baseWy - 1; wy > h; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      const idx = blockIndex(lx, wy, lz);
      if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物
      column.blocks[idx] = sandId;
    }
  }
}

/**
 * 点是否落在占地矩形内（唯一权威：撒布剔除/单测等）。
 */
export function inPalaceFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= PALACE_LOCAL_MIN_X && dx <= PALACE_LOCAL_MAX_X
        && dz >= PALACE_LOCAL_MIN_Z && dz <= PALACE_LOCAL_MAX_Z) return true;
  }
  return false;
}

/**
 * 点是否落在植被管理区（占地 + PALACE_VEG_BAND）。
 * 与 `inPalaceFootprint` 分开：撒布剔除用占地，树冠让路用管理区。
 */
export function inPalaceVegZone(wx, wz, anchors) {
  if (!anchors) return false;
  const B = PALACE_VEG_BAND;
  const loX = PALACE_LOCAL_MIN_X - B;
  const hiX = PALACE_LOCAL_MAX_X + B;
  const loZ = PALACE_LOCAL_MIN_Z - B;
  const hiZ = PALACE_LOCAL_MAX_Z + B;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= loX && dx <= hiX && dz >= loZ && dz <= hiZ) return true;
  }
  return false;
}
