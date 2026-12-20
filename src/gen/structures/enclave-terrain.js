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
import { seededRandom } from '../noise.js';
import { SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  ENCLAVE_ET_K, ENCLAVE_ET_GAIN,
  ENCLAVE_SHORE_NOISE_AMP, ENCLAVE_FADE_WIDTH, ENCLAVE_SHORE_JOIN,
  ENCLAVE_SOFT_KNEE, ENCLAVE_HEIGHT_CEIL,
  ENCLAVE_SEA_RING, ENCLAVE_LAND_BASE, ENCLAVE_SEA_FLOOR_OFFSET,
  ENCLAVE_RELIEF_NOISE_AMP, ENCLAVE_RELIEF_NOISE_SCALE, ENCLAVE_RELIEF_NOISE_SALT,
  enclaveRadiusAt, inEnclaveRadius,
} from './enclave-config.js';

/**
 * 二维值噪声 [−1, 1]（双线性 + smoothstep）。
 * ⚠️ 用 `seededRandom`（同 seed 逐位可复现）而不是随机数——存档不得漂移（红线 2）。
 * ⚠️ 不 import 任何内置噪声（`et-noise` 是 ET 的，换尺度会与上游口径混淆）。
 */
function reliefNoise(wx, wz, seed) {
  const x = wx / ENCLAVE_RELIEF_NOISE_SCALE, z = wz / ENCLAVE_RELIEF_NOISE_SCALE;
  const xi = Math.floor(x), zi = Math.floor(z);
  const u = x - xi, v = z - zi;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const s = seed + ENCLAVE_RELIEF_NOISE_SALT;
  const a = seededRandom(xi, zi, s), b = seededRandom(xi + 1, zi, s);
  const c = seededRandom(xi, zi + 1, s), d = seededRandom(xi + 1, zi + 1, s);
  const top = a + (b - a) * su, bot = c + (d - c) * su;
  return (top + (bot - top) * sv) * 2 - 1;
}

/**
 * 飞地的 ET 趋势平面（最小二乘拟合，按 seed+圆心缓存）。
 *
 * ☠️ **为何要去趋势**：ET 原生场在飞地窗口内有强烈的大陆度倾斜
 *（实测沿 x 斜率 −0.111 ⇒ 600 格贡献 66 格），它会把山形压成单一斜面。
 * 减掉拟合平面后，relief 均值≈ 0 ⇒ 山脊与谷地对称分布，这才是用户要的「高低起伏」。
 * ⚠️ 拟合只在飞地内采样（±250 步长 12），成本 ~1800 点，按 seed 缓存一次。
 */
const _trend = new Map();
function enclaveTrend(seed, zone) {
  const key = `${seed}|${zone.cx}|${zone.cz}`;
  const hit = _trend.get(key);
  if (hit) return hit;
  let sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxy = 0, sxY = 0, szY = 0, n = 0;
  const half = 250;
  for (let dx = -half; dx <= half; dx += 12) {
    for (let dz = -half; dz <= half; dz += 12) {
      const y = etRawY((zone.cx + dx) / ENCLAVE_ET_K, (zone.cz + dz) / ENCLAVE_ET_K, seed);
      sx += dx; sz += dz; sy += y;
      sxx += dx * dx; szz += dz * dz; sxy += dx * dz;
      sxY += dx * y; szY += dz * y; n++;
    }
  }
  const mx = sx / n, mz = sz / n, my = sy / n;
  const cxx = sxx / n - mx * mx, czz = szz / n - mz * mz, cxz = sxy / n - mx * mz;
  const cxy = sxY / n - mx * my, czy = szY / n - mz * my;
  const det = cxx * czz - cxz * cxz;
  const out = {
    a: det ? (cxy * czz - czy * cxz) / det : 0,
    b: det ? (czy * cxx - cxy * cxz) / det : 0,
    c: my,
  };
  if (_trend.size >= 16) _trend.clear();
  _trend.set(key, out);
  return out;
}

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

  // ☠️☠️ **去趋势：只搬山形，不搬大陆度整体倾斜**（用户第四次实玩，2026-12-01）。
  // 用户：「起伏太规律…就是一个高山一侧陡坡一侧长缓坡，很枯燥」。
  // 实测根因：ET 原生场在 600 格窗口内是**单调整体倾斜**（沿 x 斜率 −0.111，
  // 600 格贡献 66 格），而真正的山形起伏只有去趋势后才显现。
  // 减去拟合平面（最小二乘）⇒ 保留山脊、去掉倾斜。
  const tr = enclaveTrend(seed, zone);
  const rawEt = etRawY(wx / ENCLAVE_ET_K, wz / ENCLAVE_ET_K, seed);
  // ☠️ 中频起伏（2026-12-20 用户：「山坡就像楼梯一样整齐」）：ET 山体 + 径向衰减带的
  // 等高线平滑平行 ⇒ 取整后等宽台阶。叠一层 25 格波长 / 8 格振幅的值噪声，让台阶宽度
  // 与走势出现变化。波长 ≥ 2×振幅 ⇒ 单格高差 ≤ ~0.8（不造碎石）。
  const relief = (rawEt - (tr.a * dx + tr.b * dz + tr.c)) * ENCLAVE_ET_GAIN
    + ENCLAVE_RELIEF_NOISE_AMP * reliefNoise(wx, wz, seed);

  // ☠️ **海环：陆地半径 = 局部岸线半径 − SEA_RING**（用户：「海的间隔也不见了」）。
  const rLand = rLocal - ENCLAVE_SEA_RING;
  // 加性衰减：只把「超出部分」smoothstep 降到海床，**不乘性压缩山形**
  //（乘性衰减会把山脊一起抹平 —— 实测山脊密度只剩 ET 原生的 7%）。
  let sub = 0;
  const fadeFrom = rLand - ENCLAVE_FADE_WIDTH;
  if (d > fadeFrom) {
    const t = Math.min(1, (d - fadeFrom) / Math.max(1, ENCLAVE_FADE_WIDTH));
    sub = t * t * (3 - 2 * t);
  }
  const landY = SEA_Y + ENCLAVE_LAND_BASE + relief;
  const seaY = SEA_Y + ENCLAVE_SEA_FLOOR_OFFSET;
  const raw = landY * (1 - sub) + seaY * sub;
  // ☠️ **软封顶而不是硬 clamp**：硬 clamp 会把山顶削成**平顶平台**
  //（用户首轮截图的缺陷形态）。指数渐近 ⇒ 峰顶圆钝、永不触顶。
  const etY = raw <= ENCLAVE_SOFT_KNEE
    ? raw
    : ENCLAVE_SOFT_KNEE + (ENCLAVE_HEIGHT_CEIL - ENCLAVE_SOFT_KNEE)
      * (1 - Math.exp(-(raw - ENCLAVE_SOFT_KNEE) / (ENCLAVE_HEIGHT_CEIL - ENCLAVE_SOFT_KNEE)));
  // 最外圈接回真实地形（保证与飞地外逐格 nat 连续）
  const tb = Math.max(0, Math.min(1, (d - (rLocal - ENCLAVE_SHORE_JOIN)) / ENCLAVE_SHORE_JOIN));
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