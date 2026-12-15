// src/gen/structures/end-city-terrain.js — 末地城地形耦合（石墩托底 / 占地判据）
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md
//
// ## 落位方式（与树篱迷宫同构，但底座更高）
// 平台顶面坐在 `floorY = 占地内自然最高 + 1`（取 `nativeHeightOf`，与 `fillColumn` 同源）。
// 岛底（最低 ny=1）会沉入地下（这是世界高度 96 的硬约束，也是「平台贴着沙地」的观感）。
// 露空的列由 `fillEndCityPiers` 从产物最低实心向下补 `sand` 到自然地表。
//
// ☠️ **浮空船列（colMinNy > FLOOR_ROW）不补石墩**：否则会在船下灌出一根 40+ 格高的沙柱。
// ☠️ **墩必须在光栅化之后**：逐格守 `blocks[idx] === 0`，永不覆盖产物。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { nativeHeightOf } from '../native-biome.js';
import { getBiome } from '../noise.js';
import { blobNoise } from './tarn-terrain.js';
import { SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  END_CITY_FLOOR_ROW, END_CITY_HEIGHT, END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X,
  END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z, END_CITY_VEG_BAND,
  END_CITY_SKIRT_BAND,
} from './end-city-data.js';

/** 产物几何（colMinNy 的派生缓存，按产物对象 WeakMap）。 */
const EC_GEOM_CACHE = new WeakMap();

/**
 * 从已加载产物派生列几何（唯一派生源，红线 1）。
 * @param {{blocks:Array<{x:number,y:number,z:number}>}} data
 * @returns {{colMinNy:Map<string,number>, colMaxNy:Map<string,number>}}
 */
export function endCityGeometry(data) {
  if (EC_GEOM_CACHE.has(data)) return EC_GEOM_CACHE.get(data);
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
  EC_GEOM_CACHE.set(data, entry);
  return entry;
}

/** 登记产物（GEN 一加载就调）。 */
export function noteEndCityData(data) {
  if (data && data.blocks && data.blocks.length) endCityGeometry(data);
}

/**
 * 某列的地表高度权威（墩 / 瞬移 / 单测共用）。
 * 瞬移点在裙边带（END_CITY_SKIRT_BAND）之外，未被台阶抬升，故恒等于 naturalHeightOf。
 */
export function endCitySurfaceYAt(wx, wz, seed) {
  return nativeHeightOf(wx, wz, seed);
}

/**
 * 平台轮廓列（在归一化 y = FLOOR_ROW 层有实心方块的列）。
 * 裙边/台阶以它为基准（不是 bbox 矩形——岛是圆形的，且浮空船列不应算进去）。
 */
export function endCityPlatformCols(data) {
  const set = new Set();
  for (const b of data.blocks) {
    if (b.y === END_CITY_FLOOR_ROW) set.add(`${b.x},${b.z}`);
  }
  return set;
}

/**
 * 逐列 sand 石墩托底（只对与主岛相连的列：`minNy <= FLOOR_ROW`）。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor
 * @param {number} seed
 * @param {*} registry
 * @param {{blocks:Array}} data 已加载产物
 */
export function fillEndCityPiers(column, anchor, seed, registry, data) {
  if (!data || !data.blocks || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const { colMinNy } = endCityGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const sandId = registry.idOf('sand');
  if (sandId === undefined) return;
  const baseY = anchor.floorY;

  for (const [ck, minNy] of colMinNy) {
    // ☠️ 浮空船列：minNy 远高于平台层，不能往下补柱
    if (minNy > END_CITY_FLOOR_ROW) continue;
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const lx = wx - colMinX, lz = wz - colMinZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const baseWy = baseY + (minNy - END_CITY_FLOOR_ROW);
    const h = nativeHeightOf(wx, wz, seed);
    for (let wy = baseWy - 1; wy > h; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      const idx = blockIndex(lx, wy, lz);
      if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物
      column.blocks[idx] = sandId;
    }
  }
}

// ==================== 边缘随机台阶裙边（2026-12-16 用户追加）====================
//
// 用户：「末城在一个小台子上，台子相对平坦，但边缘就有了“悬崖”三到五个方块高度，
// 我想边缘做上一些自然随机的台阶，可以和悬崖底部地面衔接起来。」
//
// 做法：平台轮廓（`endCityPlatformCols`）外做一圈**只抬不削**的沙台阶：
//   · 距离场 = 轮廓外的 8 邻域（Chebyshev）距离 d（BFS，缓存一次）；
//   · 高度 = floorY - 1 - lvl，lvl = floor((d - 0.5) / TREAD + noiseN * AMP)；
//   · noiseN = blobNoise(...)/4 ∈ [-1,1] ⇒ 台阶边界被有机打乱（台阶宽度 1~2 格自然变化）；
//   · `lvl ≤ d - 1` 硬钳制：相邻高度差 ≤1（玩家 MAX_STEP=1.0 能逐级走上平台）；
//   · 只在 DESERT biome 且 nat > SEA_Y 的列上抬（只抬不削，不覆写已有方块）；
//   · 外圈实测零抬升（band=20 覆盖最陡侧 18.4 格）。
//
// ☠️ **距离必须是整数 Chebyshev（8 邻 BFS）**：float chamfer 距离相邻格可差 1.414，
//    除以 TREAD=1.5 后加噪声会偶尔跨 2 级 ⇒ 台阶出现 2 格高缺口。整数距离相邻只差 ≤1 ⇒ 有界。
// ☠️ **浮空船列不在平台轮廓里**（只在 y=14 有块的列才算），船悬空不参与台阶。

export const END_CITY_SKIRT_TREAD = 1.5;
export const END_CITY_SKIRT_NOISE_AMP = 0.7;
export const END_CITY_SKIRT_NOISE_SCALE = 0.12;
/** 噪声 salt（1090 经扫描空闲；现占用到 1056） */
export const END_CITY_SKIRT_SALT = 1090;
const SKIRT_NONE = -32768;

/** 裙边场缓存（按 seed + 锚点坐标；产物对象校验） */
const EC_SKIRT_CACHE = new Map();
const EC_SKIRT_CACHE_MAX = 8;

/** 清空裙边场缓存（单测隔离用；生产代码不需要调用） */
export function clearEndCitySkirtCache() {
  EC_SKIRT_CACHE.clear();
}

/**
 * 建裙边场（纯函数，按锚点/seed 缓存一次；不进逐 column 热路径）
 *
 * @param {{wx:number, wz:number, floorY:number}} anchor
 * @param {number} seed
 * @param {{blocks:Array}} data 已加载产物
 * @returns {{
 *   bounds:{x0:number,x1:number,z0:number,z1:number},
 *   W:number, H:number,
 *   raiseTop:Int16Array, natGrid:Int16Array,
 *   isRaised:(px:number,pz:number)=>boolean,
 *   topAt:(px:number,pz:number)=>number
 * }}
 */
export function endCitySkirtField(anchor, seed, data) {
  const key = `${anchor.wx},${anchor.wz},${anchor.floorY}:${seed}`;
  const hit = EC_SKIRT_CACHE.get(key);
  if (hit && hit.data === data) return hit.field;
  const field = buildEndCitySkirtField(anchor, seed, data);
  if (EC_SKIRT_CACHE.size >= EC_SKIRT_CACHE_MAX) {
    EC_SKIRT_CACHE.delete(EC_SKIRT_CACHE.keys().next().value);
  }
  EC_SKIRT_CACHE.set(key, { data, field });
  return field;
}

function buildEndCitySkirtField(anchor, seed, data) {
  const platform = endCityPlatformCols(data);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const ck of platform) {
    const [x, z] = ck.split(',').map(Number);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const B = END_CITY_SKIRT_BAND;
  const x0 = minX - B, x1 = maxX + B, z0 = minZ - B, z1 = maxZ + B;
  const W = x1 - x0 + 1, H = z1 - z0 + 1;
  const dist = new Int16Array(W * H).fill(-1);
  const queue = [];
  for (const ck of platform) {
    const [x, z] = ck.split(',').map(Number);
    const i = (z - z0) * W + (x - x0);
    if (dist[i] === -1) { dist[i] = 0; queue.push(i); }
  }
  // 8 邻 BFS → Chebyshev 距离（相邻格距离差 ≤1，保证台阶相邻差 ≤1）
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = (i % W) + x0, z = Math.floor(i / W) + z0;
    const d = dist[i];
    for (const [dx, dz] of DIRS) {
      const nx = x + dx, nz = z + dz;
      if (nx < x0 || nx > x1 || nz < z0 || nz > z1) continue;
      const k = (nz - z0) * W + (nx - x0);
      if (dist[k] === -1) { dist[k] = d + 1; queue.push(k); }
    }
  }

  const raiseTop = new Int16Array(W * H).fill(SKIRT_NONE);
  const natGrid = new Int16Array(W * H).fill(SKIRT_NONE);
  const floorY = anchor.floorY;
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const i = (z - z0) * W + (x - x0);
      const d = dist[i];
      if (d <= 0 || d > B) continue;
      const wx = anchor.wx + x, wz = anchor.wz + z;
      const nat = nativeHeightOf(wx, wz, seed);
      natGrid[i] = nat;
      // 只抬不削：非沙漠 / 湿列不动（保持自然地表材质，不往水里堆沙）
      if (nat <= SEA_Y || getBiome(wx, wz, seed) !== 'DESERT') continue;
      const n = blobNoise(wx, wz, seed + END_CITY_SKIRT_SALT, END_CITY_SKIRT_NOISE_SCALE) / 4;
      let lvl = Math.floor((d - 0.5) / END_CITY_SKIRT_TREAD + n * END_CITY_SKIRT_NOISE_AMP);
      if (lvl < 0) lvl = 0;
      if (lvl > d - 1) lvl = d - 1;   // 相邻高差 ≤1 的硬上界（d=1 ⇒ lvl 0）
      const top = floorY - 1 - lvl;
      if (top <= nat) continue;
      // 沙漠边缘（如 seed 5 的沙漠/SWAMP 交界）：相邻列非沙漠就不抬，
      // 否则会在天然生物群系崖壁上再磊一层沙台阶（只抬不削前提下的硬伤）。
      let desertNeighbors = true;
      for (const [dx, dz] of DIRS) {
        if (getBiome(wx + dx, wz + dz, seed) !== 'DESERT') { desertNeighbors = false; break; }
      }
      if (desertNeighbors) raiseTop[i] = top;
    }
  }
  const idxOf = (px, pz) => {
    if (px < x0 || px > x1 || pz < z0 || pz > z1) return -1;
    return (pz - z0) * W + (px - x0);
  };
  return {
    bounds: { x0, x1, z0, z1 }, W, H,
    raiseTop, natGrid, dist,
    isRaised: (px, pz) => {
      const i = idxOf(px, pz);
      return i >= 0 && raiseTop[i] !== SKIRT_NONE;
    },
    topAt: (px, pz) => {
      const i = idxOf(px, pz);
      return i >= 0 ? raiseTop[i] : SKIRT_NONE;
    },
  };
}

/**
 * 写入边缘随机台阶裙边（必须在光栅化与石墩之后调）。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor
 * @param {number} seed
 * @param {*} registry
 * @param {{blocks:Array}} data 已加载产物
 */
export function fillEndCitySkirt(column, anchor, seed, registry, data) {
  if (!data || !data.blocks || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const field = endCitySkirtField(anchor, seed, data);
  const sandId = registry.idOf('sand');
  if (sandId === undefined) return;
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const b = field.bounds;
  const wx0 = Math.max(colMinX, anchor.wx + b.x0);
  const wx1 = Math.min(colMinX + 15, anchor.wx + b.x1);
  const wz0 = Math.max(colMinZ, anchor.wz + b.z0);
  const wz1 = Math.min(colMinZ + 15, anchor.wz + b.z1);
  if (wx0 > wx1 || wz0 > wz1) return;
  for (let wx = wx0; wx <= wx1; wx++) {
    for (let wz = wz0; wz <= wz1; wz++) {
      const px = wx - anchor.wx, pz = wz - anchor.wz;
      const i = (pz - b.z0) * field.W + (px - b.x0);
      const top = field.raiseTop[i];
      if (top === SKIRT_NONE) continue;
      const nat = field.natGrid[i];
      const lx = wx - colMinX, lz = wz - colMinZ;
      for (let wy = nat + 1; wy <= top; wy++) {
        if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
        const idx = blockIndex(lx, wy, lz);
        if (column.blocks[idx] !== 0) continue;   // 永不覆盖已有方块（产物/墩/撒布）
        column.blocks[idx] = sandId;
      }
    }
  }
}

/**
 * 点是否落在**地形整形区**（占地 + END_CITY_SKIRT_BAND）：
 * 台阶裙边可能延伸到这里；撒布剔除与植被让路必须用这个范围（不是仅占地）。
 */
export function inEndCityTerraform(wx, wz, anchors) {
  if (!anchors) return false;
  const B = END_CITY_SKIRT_BAND;
  const loX = END_CITY_LOCAL_MIN_X - B, hiX = END_CITY_LOCAL_MAX_X + B;
  const loZ = END_CITY_LOCAL_MIN_Z - B, hiZ = END_CITY_LOCAL_MAX_Z + B;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= loX && dx <= hiX && dz >= loZ && dz <= hiZ) return true;
  }
  return false;
}

/**
 * 点是否落在占地矩形内（唯一权威：测试边界等）。
 * ☠️ **不得用于云让路**：云是 1 格厚的层（y=35 / 55），按整个 134×87 矩形剔除
 * 会把大片天空的云挖出矩形缺口（用户 2026-12-16 报告 seed 3970626）。
 * 云让路用 `endCityBlocksAt`（只剔实体所在格）。
 */
export function inEndCityFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= END_CITY_LOCAL_MIN_X && dx <= END_CITY_LOCAL_MAX_X
        && dz >= END_CITY_LOCAL_MIN_Z && dz <= END_CITY_LOCAL_MAX_Z) return true;
  }
  return false;
}

// ---- 云让路（按实体格逐层判断，2026-12-16 修缺口）----
//
// 云层只有 y=35（云簇）与 y=55（单云）两层、各 1 格厚。旧口径用整个占地矩形
// （`inEndCityFootprint`）剔除，把 134×87 的云全挖掉——实测 seed 3970626：
// y=55 层占地内噪声云 3198 格，其中只有 51 格真与末地城实体重合（y=35 层 120 格）。
// ⇒ 只跳过「该云层高度上该格有末地城实体方块」的列，其余云自然保留。

/** 按 (data, ny) 缓存的层列集合（`"x,z"` 局部坐标） */
const EC_LAYER_COLS_CACHE = new WeakMap();

/**
 * 某归一化 y 层（产物坐标）有实心方块的列集合。缓存一次，供云让路逐格查询。
 * @param {{blocks:Array<{x:number,y:number,z:number}>}} data
 * @param {number} ny 归一化 y（1..END_CITY_HEIGHT）
 * @returns {Set<string>} `"x,z"`
 */
export function endCityLayerCols(data, ny) {
  let byNy = EC_LAYER_COLS_CACHE.get(data);
  if (!byNy) { byNy = new Map(); EC_LAYER_COLS_CACHE.set(data, byNy); }
  let set = byNy.get(ny);
  if (set) return set;
  set = new Set();
  if (data && data.blocks) {
    for (const b of data.blocks) {
      if (b.y === ny) set.add(`${b.x},${b.z}`);
    }
  }
  byNy.set(ny, set);
  return set;
}

/**
 * 世界坐标格 (wx, wz, wy) 是否被末地城实体方块占据（**云让路唯一判据**）。
 *
 * 只认「同层实体」：`ny = wy − anchor.floorY + END_CITY_FLOOR_ROW`，
 * 该 (x,z) 在 ny 层有方块才返回 true。广场上空（y=35/55 无实体）的云保留。
 * `data` 缺失时保守退回整块占地（由调用方处理）。
 */
export function endCityBlocksAt(wx, wz, wy, anchors, data) {
  if (!anchors || !data || !data.blocks) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx < END_CITY_LOCAL_MIN_X || dx > END_CITY_LOCAL_MAX_X
        || dz < END_CITY_LOCAL_MIN_Z || dz > END_CITY_LOCAL_MAX_Z) continue;
    const ny = wy - a.floorY + END_CITY_FLOOR_ROW;
    if (ny < 1 || ny > END_CITY_HEIGHT) continue;
    if (endCityLayerCols(data, ny).has(`${dx},${dz}`)) return true;
  }
  return false;
}

/**
 * 点是否落在植被管理区（占地 + END_CITY_VEG_BAND）。
 * 与 `inEndCityFootprint` 分开：撒布剔除用占地，树冠让路用管理区。
 */
export function inEndCityVegZone(wx, wz, anchors) {
  if (!anchors) return false;
  // 植被让路范围 = 占地 + 裙边带宽 + 树冠外延（巨树冠幅 17×17 ⇒ 8 格）
  const B = END_CITY_SKIRT_BAND + END_CITY_VEG_BAND;
  const loX = END_CITY_LOCAL_MIN_X - B;
  const hiX = END_CITY_LOCAL_MAX_X + B;
  const loZ = END_CITY_LOCAL_MIN_Z - B;
  const hiZ = END_CITY_LOCAL_MAX_Z + B;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= loX && dx <= hiX && dz >= loZ && dz <= hiZ) return true;
  }
  return false;
}
