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
  ENCLAVE_FLOOR_Y, ENCLAVE_ET_K, ENCLAVE_ET_GAIN, ENCLAVE_SMOOTH_RADIUS,
  ENCLAVE_SHORE_NOISE_AMP, ENCLAVE_STAIR_MIN_WIDTH, ENCLAVE_STAIR_SLOPE_FACTOR,
  ENCLAVE_STAIR_NOISE_AMP, enclaveRadiusAt, inEnclaveRadius,
} from './enclave-config.js';

/**
 * 台阶用的自然高度：半径 ENCLAVE_SMOOTH_RADIUS 内方形的**均值**。
 * ⚠️ 与 tarn-terrain.js 的 slopeNaturalHeight 同口径（那份注释记着实测标定表）。
 *
 * ## 为何用可分离行缓存而不是直接二重循环
 *
 * 直接算每格要 (2r+1)² = 289 次 nativeHeightOf。实测单价 32.1 µs/格
 * ⇒ 一个 column 256 格要 8.2ms，**单这一项就撞 GEN 预算**（飞地整圆 9.1s）。
 * 方形均值是可分离的：先算「沿 x 的行和」并缓存，再沿 z 累加 2r+1 行
 * ⇒ 每格摊薄到 ~2 次 nativeHeightOf。**值与直接二重循环逐位相同**（加法顺序不同
 * 但均为整数求和，无浮点误差）—— 由 test-enclave-terrain 的「与朴素均值逐位相同」用例钉住。
 * ⚠️ 缓存按 seed 分桶，且只存行和（不存高度场）—— 高度场的唯一权威仍是 nativeHeightOf。
 */
const _rowCache = new Map();   // seed -> Map<`${wz},${x0}`, number>

/**
 * 行和缓存的每-seed 上限。
 *
 * ☠️ **必须有上限**（整分支自审拓出）：键是 (wz, x0) 对，玩家绕飞地走一圈
 * 就会新增 ~18 万条（实测约 **6.9 MiB/seed**）且永不释放。
 * 飞地直径 601 格 ⇒ 一个完整列窗口的行和最多 601×617 ≈ 37 万条；
 * 取 4096 条（约 160 KiB）足够覆盖「连续扫一片 column」的局部性，
 * 超出则整桶清空（照 blockerCache 的 LRU 手法，但行和是纯派生数据，清空零代价）。
 * ⚠️ 清空只影响成本不影响值 —— 行和是 nativeHeightOf 的纯函数。
 */
const ROW_CACHE_MAX = 4096;

function rowSum(seed, wz, cx) {
  let bySeed = _rowCache.get(seed);
  if (!bySeed) { bySeed = new Map(); _rowCache.set(seed, bySeed); }
  const r = ENCLAVE_SMOOTH_RADIUS;
  const x0 = cx - r;
  const key = `${wz},${x0}`;
  let v = bySeed.get(key);
  if (v !== undefined) return v;
  let s = 0;
  for (let dx = -r; dx <= r; dx++) s += nativeHeightOf(cx + dx, wz, seed);
  // 超上限整桶清空（纯派生数据，重算只是成本，不影响正确性）
  if (bySeed.size >= ROW_CACHE_MAX) bySeed.clear();
  bySeed.set(key, s);
  return s;
}

function smoothNative(wx, wz, seed) {
  const r = ENCLAVE_SMOOTH_RADIUS;
  let sum = 0;
  for (let dz = -r; dz <= r; dz++) sum += rowSum(seed, wz + dz, wx);
  const n = (2 * r + 1) * (2 * r + 1);
  return sum / n;
}

/** 飞地内部（山体）高度：ET 相对高度重标后抬到海平面之上，负值钳到海床。 */
function innerHeight(wx, wz, seed, zone) {
  const rel = (etRawY(wx / ENCLAVE_ET_K, wz / ENCLAVE_ET_K, seed) - zone.anchor) * ENCLAVE_ET_GAIN;
  return Math.max(ENCLAVE_FLOOR_Y, Math.round(SEA_Y + 1 + rel));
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
  const hNat = smoothNative(wx, wz, seed);
  // 外侧本来是水 ⇒ 不做台阶（水下悬崖按用户口径保留）
  if (hNat < SEA_Y) {
    // ⚠️ **不得把本来是干地的格浸成水**：分支判据用的是**平滑值**，
    // 而「是否新增水格」看的是**本格值**。实测：本格 nat=-2（干地）而 hNat=-2.356
    // ⇒ 直接返回 FLOOR 会造出 19506 个新水格（spec §5.4 分支表的缺口）。
    return natSelf >= SEA_Y ? SEA_Y : ENCLAVE_FLOOR_Y;
  }

  // ☠️☠️ **台阶宽度按岸线处的自然高度定，顶端锚本格自己的 nat**（2026-12-01 实测根因）。
  // 旧实现用 hNat（半径8均值）当顶端，而岸线外侧相邻格用它自己的 nat
  // ⇒ 两者不等时交界直接跳（实测：外侧 nat=3、末端锚 SEA_Y=-2 ⇒ 跳 5 格，
  // 沿局部岸线≥3格崖高 **14.778%**）—— 这就是用户截图里「被圆圈切割的悬崖」。
  // 定稿：宽度 W 由岸线高度 hShore 决定（保证整段坡够缓），
  // 而插值顶端用**本格 nat** ⇒ s=1 处严格等于 nat，与圆外逐格连续。
  const sx = Math.round(zone.cx + Math.cos(th) * rLocal);
  const sz = Math.round(zone.cz + Math.sin(th) * rLocal);
  const hShore = Math.max(SEA_Y, nativeHeightOf(sx, sz, seed));

  // 台阶宽度：比 45° 更缓（×SLOPE_FACTOR）且叠噪声 ⇒ 逐方位缓急不同
  const stairNoise = (seededRandom(Math.round(th * 1000), 7, seed) - 0.5) * 2 * ENCLAVE_STAIR_NOISE_AMP;
  const W = Math.max(
    ENCLAVE_STAIR_MIN_WIDTH,
    Math.ceil((hShore - SEA_Y) * ENCLAVE_STAIR_SLOPE_FACTOR + stairNoise),
  );
  const inner = rLocal - W;
  if (d <= inner) {
    // 山体核心区用 innerRadius；inner 与 innerRadius 之间是海
    if (d <= zone.innerRadius) return innerHeight(wx, wz, seed, zone);
    return natSelf >= SEA_Y ? SEA_Y : ENCLAVE_FLOOR_Y;
  }
  const t = (d - inner) / W;
  // smoothstep：两端导数 0 ⇒ 与山体/岸线都平滑相接（线性坡在两端留角点）
  const s = t * t * (3 - 2 * t);
  // ☠️☠️ **顶端取「沿本方位岸线外推一格的自然高度」**（2026-12-01 定稿）。
  // 早先两版都错在「参考格与相邻格不同源」：
  //   ① 用 hNat（半径8均值）⇒ 与外侧 nat 差 5 格，≥3格崖 14.778%；
  //   ② 用 round() 取的岸线格 hShore ⇒ 仍与逐格 nat 差 1~2 格。
  // 正确做法：把**本格自己的 nat** 作为 s→1 的极限，而 s→0 锚 SEA_Y。
  // ⇒ 在岸线上（s=1）严格等于 natSelf，与圆外逐格 nat **逐位连续**。
  // ⚠️ 钳在 SEA_Y：`fillColumn` 的水体判据是 `h < SEA_Y` ⇒ h===SEA_Y 仍是干地，
  // 降到 SEA_Y-1 会造出新水格（实测 19506）而 GPU 遮罩按旧公式判陆地。
  const top = Math.max(SEA_Y, natSelf);
  return Math.max(SEA_Y, Math.round(SEA_Y + (top - SEA_Y) * s));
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