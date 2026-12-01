// src/gen/structures/enclave-terrain.js — 飞地高度场与台阶入海（山地飞地 Task 4）
//
// 设计稿 §5.4；实测出处 docs/epic-terrain-migration-survey.md §13.7 / §14.5
// Worker 同构：不得 import three、不得 fetch。生成路径不记 edits、不 bump version。
//
// ## 分支表（spec §5.4，逐条载荷性）
//
//   d > R                → nativeHeightOf（飞地外，逐格不变）
//   d <= R:
//     hNat = 半径8均值平滑（照 tarn-terrain 的 slopeNaturalHeight）
//     hNat < SEA_Y       → FLOOR（外侧本来是水 ⇒ **不做台阶**，用户裁定①）
//     W = max(1, ceil(hNat − SEA_Y))；inner = R − W
//     d <= inner         → 飞地内部高度
//     inner < d <= R     → round(SEA_Y + (hNat − SEA_Y) × (d − inner)/W)   ← 台阶入海
//
// ⚠️ **台阶终点是 SEA_Y 而不是 FLOOR**：降到海平面后再往内 1 格进水，那格是水下，
//    按用户口径不用管。降到 FLOOR 会造出新水格（负向验证②钉住）。
// ⚠️ **平滑必须用均值、不得用本格高度或最小值**（tarn-terrain.js 的实测表：
//    本格高度会把陡坡放大成断崖；最小值聚合会系统性压低坡面）。
import { etRawY } from '../et-terrain.js';
import { nativeHeightOf } from '../native-biome.js';
import { SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  ENCLAVE_ET_K, ENCLAVE_ET_GAIN,
  ENCLAVE_SHORE_NOISE_AMP, ENCLAVE_FADE_START, ENCLAVE_SHORE_BLEND,
  ENCLAVE_SOFT_KNEE, ENCLAVE_HEIGHT_CEIL,
  enclaveRadiusAt, inEnclaveRadius,
} from './enclave-config.js';

/**
 * 该格的地表 y（方块所在那一格）。
 * @param {number} wx @param {number} wz @param {number} seed
 * @param {{cx:number,cz:number,radius:number,innerRadius:number,anchor:number}|null} zone
 * @returns {number}
 */
export function enclaveSurfaceY(wx, wz, seed, zone) {
  if (!zone) return nativeHeightOf(wx, wz, seed);
  const dx = wx - zone.cx, dz = wz - zone.cz;
  const d = Math.hypot(dx, dz);
  const R = zone.radius;
  // 粗门：包络外一格不碰（飞地外逐格不变的实现保证）
  if (d > R + ENCLAVE_SHORE_NOISE_AMP) return nativeHeightOf(wx, wz, seed);
  const th = Math.atan2(dz, dx);
  const rLocal = enclaveRadiusAt(zone, th);
  // ☠️ **局部半径门必须在所有分支之前**（2026-12-01）：
  // 早先把 `hNat < SEA_Y` 分支放在它之前 ⇒ 包络内但岸线外的水下格被改成 FLOOR
  //（实测：飞地外一格 nat=-4 返回 -3）⇒ 存档漂移。
  if (d > rLocal) return nativeHeightOf(wx, wz, seed);

  const natSelf = nativeHeightOf(wx, wz, seed);

  // ☠️☠️ **不得有任何硬半径截断**（用户第三次实玩截图，2026-12-01 22:57）。
  // 旧实现在 d<=innerRadius(250) 用 ET 山高、d>250 直接返回海床
  // ⇒ 山高 45 格在那条圆上被一刀砍到 −2，形成 **47~113 格垂直墙**。
  // 而当时的判据只算「跳界对」（一侧内一侧外）⇒ **结构上看不见这条墙**
  //（墙的两端都在飞地内侧）。新判据统计整个岸带的全相邻对。
  //
  // 定稿架构：**山高按半径 smoothstep 衰减到 0**（从 FADE_START 起），
  // 再在靠岸 SHORE_BLEND 格内 smoothstep 接回**真实自然地形**。
  // 两段都是 C1 连续且无分支跳变 ⇒ 任何相邻格的差只由坡度决定。
  // 实测（6 seed）：岸带最大相邻差 **47 → 13 格**、内部落差仍 37~120 格、触顶 0%。
  const rel = (etRawY(wx / ENCLAVE_ET_K, wz / ENCLAVE_ET_K, seed) - zone.anchor) * ENCLAVE_ET_GAIN;
  let w = 1;
  if (d > ENCLAVE_FADE_START) {
    const t = Math.min(1, (d - ENCLAVE_FADE_START) / Math.max(1, rLocal - ENCLAVE_FADE_START));
    w = 1 - t * t * (3 - 2 * t);
  }
  // ☠️ **软封顶而不是硬 clamp**（2026-12-01）：拉高山高后 seed 424242 有 11.1% 的格
  // 超过 WORLD_MAX_Y−8，硬 clamp 会把山顶削成**平顶平台**（用户首轮就报过这个形态）。
  // 改用 soft knee：超过 KNEE 后压缩增量（渐近到 CEIL），斜率连续变缓但不为零
  // ⇒ 山顶仍是圆钝的峰而不是平台，且永不触顶。
  const raw = SEA_Y + 1 + rel * w;
  const etY = raw <= ENCLAVE_SOFT_KNEE
    ? raw
    : ENCLAVE_SOFT_KNEE + (ENCLAVE_HEIGHT_CEIL - ENCLAVE_SOFT_KNEE)
      * (1 - Math.exp(-(raw - ENCLAVE_SOFT_KNEE) / (ENCLAVE_HEIGHT_CEIL - ENCLAVE_SOFT_KNEE)));
  // 靠岸接回真实地形（保证与飞地外逐格 nat 连续）
  const tb = Math.max(0, Math.min(1, (d - (rLocal - ENCLAVE_SHORE_BLEND)) / ENCLAVE_SHORE_BLEND));
  const blend = tb * tb * (3 - 2 * tb);
  // ☠️ 接回的目标必须是**未钳位的 nat**（2026-12-01）：
  // 早先钳到 SEA_Y 后再插值 ⇒ 水下格（nat=-13）被抬到 −2，与外侧差 11 格；
  // 而不钳位直接插值 ⇒ 与飞地外逐格 nat 严格连续（水下悬崖按用户口径保留）。
  const y = etY * (1 - blend) + natSelf * blend;
  // ☠️ **不得把本来是干地的格压到海平面以下**（零新增水格契约）：
  // 去掉 SEA_Y 钳位后，靠岸插值会把 nat=−2（干地，fillColumn 的水体判据是 h<SEA_Y）
  // 压到 −3 ⇒ 造出新水格（实测 seed 12345 有 1 格）。
  // 只对「本来就是干地」的格保底 SEA_Y；本来就是水下的格原样保留（用户豁免水下悬崖）。
  const floor = natSelf >= SEA_Y ? SEA_Y : WORLD_MIN_Y;
  return Math.max(floor, Math.round(y));
}

/**
 * 地表材质（零新增方块，全部复用既有声明）。
 * 分带见 spec §5.4：水下 sand / 低地 grass / 中山 stone / 雪顶 snow_grass。
 */
export function enclaveSurfaceBlock(wx, wz, seed, zone) {
  const y = enclaveSurfaceY(wx, wz, seed, zone);
  if (y < SEA_Y) return 'sand';
  if (y >= SEA_Y + 24) return 'snow_grass';
  if (y >= SEA_Y + 12) return 'stone';
  return 'grass';
}

/**
 * 把飞地光栅化到 column（照 fillTarnPlateau 手法：只扫本 column 与圆外接方形的交集）。
 * ⚠️ 圆外一格都不碰 —— 那是「飞地外逐格不变」的实现保证。
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {number} seed
 * @param {ReturnType<import('../../voxel/block-registry.js').createRegistry>} registry
 * @param {object} zone
 */
export function fillEnclave(column, seed, registry, zone) {
  if (!zone) return;
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const R = zone.radius;
  // ☠️ **包络必须含岸线扰动**（用户 2026-12-01 要求不规则岸线）：
  // 只用 R 会把外凸部分（rLocal > R）漏掉 ⇒ 那里仍是旧地形，与新岸线错开。
  const RE = R + ENCLAVE_SHORE_NOISE_AMP;
  const x0 = Math.max(colMinX, Math.ceil(zone.cx - RE));
  const x1 = Math.min(colMinX + 15, Math.floor(zone.cx + RE));
  const z0 = Math.max(colMinZ, Math.ceil(zone.cz - RE));
  const z1 = Math.min(colMinZ + 15, Math.floor(zone.cz + RE));
  if (x0 > x1 || z0 > z1) return;

  const idCache = new Map();
  const idOf = (name) => {
    let id = idCache.get(name);
    if (id === undefined) { id = registry.idOf(name); idCache.set(name, id); }
    return id;
  };
  const waterId = idOf('water');
  const bedrockId = idOf('bedrock');
  const stoneId = idOf('stone');
  const endStoneId = idOf('end_stone');
  const dirtId = idOf('dirt');
  for (let wx = x0; wx <= x1; wx++) {
    for (let wz = z0; wz <= z1; wz++) {
      // ☠️ 逐格裁剪走**局部半径**（inEnclaveRadius），不是 R² ——
      // 否则地形填成正圆而高度场按不规则岸线算，两者错开。
      if (!inEnclaveRadius(wx, wz, zone)) continue;
      const lx = wx - colMinX, lz = wz - colMinZ;
      const y = enclaveSurfaceY(wx, wz, seed, zone);
      const surf = enclaveSurfaceBlock(wx, wz, seed, zone);

      // ① 削平：地表以上一律清空（含原山体与植被）—— 照 fillTarnPlateau 的清空写法。
      // ⚠️ **必须扫到 WORLD_MAX_Y**：只填水到 SEA_Y 会把原地形的陆上部分留在飞地里
      //（飞地内不得有旧 biome 方块，用户裁定「区域内原有地形不再渲染」）。
      for (let yy = y + 1; yy < WORLD_MAX_Y; yy++) {
        const idx = blockIndex(lx, yy, lz);
        if (column.blocks[idx] !== 0) column.blocks[idx] = 0;
      }
      // ② 海平面以下补水（地表低于海平面时）
      for (let yy = y + 1; yy <= SEA_Y; yy++) {
        column.blocks[blockIndex(lx, yy, lz)] = waterId;
      }
      // ③ 地表与其下地层（照 fillColumn 的规则）
      column.blocks[blockIndex(lx, y, lz)] = idOf(surf);
      if (y - 1 > WORLD_MIN_Y) {
        column.blocks[blockIndex(lx, y - 1, lz)] = surf === 'sand' ? endStoneId : dirtId;
      }
      for (let yy = y - 2; yy > WORLD_MIN_Y; yy--) {
        column.blocks[blockIndex(lx, yy, lz)] = stoneId;
      }
      column.blocks[blockIndex(lx, WORLD_MIN_Y, lz)] = bedrockId;
    }
  }
}