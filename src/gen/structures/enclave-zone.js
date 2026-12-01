// src/gen/structures/enclave-zone.js — 山地飞地选址（四道门）
//
// 设计稿 §5.3；实测出处 docs/epic-terrain-migration-survey.md §13.1 / §14.2 / §14.3
// Worker 同构：不得 import three、不得自建 Worker、**不得 fetch**。
//
// ## ☠️ 为什么必须四道门，而不是「找个远处空地」
//
// 用户 2026-12-01 澄清：循环地标（雪原/金字塔/冰封山）**不用刻意错开** ——
// 它们无限重复，压制一次后再走远还会出现，零内容损失。
// 故选址只判「全世界唯一」的六个地标（都在 City 附近）。
//
// 但**只判距 City + 避地标还不够**：报告 §14.2 实测那样选出的圆心
// （如正南 1200）落在 ET offset 的**海岸常量支**上，内部落差仅 6 格 —— 一片平地。
// 故加第三道形态门（大陆度 ∈ 山地+河谷支）与第四道落差门（≥20 格）。
// ⚠️ 光判分支也不够：④ 高大陆度支的内层是河谷掩码，多数取值在样条平坦段，仍可能是平地。
import { etContinents, etRawY, etAnchor } from '../et-terrain.js';
import { seededRandom } from '../noise.js';
import { enclaveSurfaceY } from './enclave-terrain.js';
import { SEA_Y } from '../../voxel/constants.js';
import { REGION_SIZE, LANDMARK_OFFSET, SNOW_LAND_SIZE, TRANSITION_SIZE } from './region-config.js';
import { getRegionSeededCenter } from './region-center.js';
import { getCityBoundsForSeed } from './city-layout.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from './arena.js';
import { computeBurningArenaAnchor } from './burning-arena.js';
import { BURNING_ARENA_HALF } from './burning-arena-data.js';
import { computeRuinedCitadelAnchor } from './ruined-citadel.js';
import { RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z } from './ruined-citadel-data.js';
import { computeJungleFortressAnchor } from './jungle-fortress.js';
import { JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z } from './jungle-fortress-data.js';
import { computeShallowTarnAnchor, circleRectGap } from './shallow-water-tarns.js';
import {
  ENCLAVE_RADIUS, ENCLAVE_MIN_CITY_DIST, ENCLAVE_INNER_RADIUS, ENCLAVE_FLOOR_Y,
  ENCLAVE_ET_K, ENCLAVE_ET_GAIN, ENCLAVE_CONT_LO, ENCLAVE_CONT_HI,
  ENCLAVE_MIN_SPAN, ENCLAVE_SEARCH_HALF, ENCLAVE_SEARCH_STEP, ENCLAVE_SPAN_STEP,
  ENCLAVE_SHORE_NOISE_AMP, ENCLAVE_LAND_BASE, enclaveRadiusAt,
} from './enclave-config.js';

/**
 * 六个「全世界唯一」地标的世界矩形。
 * ⚠️ 半宽一律走各自的 HALF 常量（唯一权威），不得写字面量。
 * ⚠️ **循环地标不在这里** —— 它们由 structure-layout 压制，不参与选址。
 */
function uniqueBlockers(seed) {
  const out = [];
  const cb = getCityBoundsForSeed(seed);
  out.push(cb);
  const a = computeArenaAnchor(seed);
  if (a) out.push({ minX: a.wx - ARENA_HALF_X, maxX: a.wx + ARENA_HALF_X, minZ: a.wz - ARENA_HALF_Z, maxZ: a.wz + ARENA_HALF_Z });
  const ba = computeBurningArenaAnchor(seed);
  if (ba) out.push({ minX: ba.wx - BURNING_ARENA_HALF, maxX: ba.wx + BURNING_ARENA_HALF, minZ: ba.wz - BURNING_ARENA_HALF, maxZ: ba.wz + BURNING_ARENA_HALF });
  const rc = computeRuinedCitadelAnchor(seed);
  if (rc) out.push({ minX: rc.wx - RUINED_CITADEL_HALF_X, maxX: rc.wx + RUINED_CITADEL_HALF_X, minZ: rc.wz - RUINED_CITADEL_HALF_Z, maxZ: rc.wz + RUINED_CITADEL_HALF_Z });
  const jf = computeJungleFortressAnchor(seed);
  if (jf) out.push({ minX: jf.wx - JUNGLE_FORTRESS_HALF_X, maxX: jf.wx + JUNGLE_FORTRESS_HALF_X, minZ: jf.wz - JUNGLE_FORTRESS_HALF_Z, maxZ: jf.wz + JUNGLE_FORTRESS_HALF_Z });
  const st = computeShallowTarnAnchor(seed);
  if (st) out.push({ minX: st.wx - st.hardRadius, maxX: st.wx + st.hardRadius, minZ: st.wz - st.hardRadius, maxZ: st.wz + st.hardRadius });
  return out;
}

/** 圆内重标高度的 p99−p1（粗采样，廉价筛）。 */
/**
 * 圆内重标高度的 p99−p1（粗采样，廉价筛）。
 *
 * ☠️☠️ **必须用与生成侧同一份公式（去趋势）**（2026-12-01）：
 * 旧版用 `raw − anchor`（包含大陆度倾斜）⇒ 选中的圆心在**去趋势后可能是平的**
 *（实测 seed 12345：沿 +x 从 −1 单调升到 14，零个山峰）。
 * 选址判据与生成公式不同源 = 「选出的地方不符合自己的验收标准」。
 */
function innerSpan(cx, cz, seed, anchor) {
  const hs = [];
  const R = ENCLAVE_INNER_RADIUS;
  // 去趋势：与 enclaveTrend 同口径（±250 步长 12 的最小二乘平面）
  let sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxy = 0, sxY = 0, szY = 0, n = 0;
  for (let ax = -250; ax <= 250; ax += 12) {
    for (let az = -250; az <= 250; az += 12) {
      const y = etRawY((cx + ax) / ENCLAVE_ET_K, (cz + az) / ENCLAVE_ET_K, seed);
      sx += ax; sz += az; sy += y;
      sxx += ax * ax; szz += az * az; sxy += ax * az; sxY += ax * y; szY += az * y; n++;
    }
  }
  const mx = sx / n, mz = sz / n, my = sy / n;
  const cxx = sxx / n - mx * mx, czz = szz / n - mz * mz, cxz = sxy / n - mx * mz;
  const cxy = sxY / n - mx * my, czy = szY / n - mz * my;
  const det = cxx * czz - cxz * cxz;
  const ta = det ? (cxy * czz - czy * cxz) / det : 0;
  const tb = det ? (czy * cxx - cxy * cxz) / det : 0;
  for (let dx = -R; dx <= R; dx += ENCLAVE_SPAN_STEP) {
    for (let dz = -R; dz <= R; dz += ENCLAVE_SPAN_STEP) {
      if (dx * dx + dz * dz > R * R) continue;
      const raw = etRawY((cx + dx) / ENCLAVE_ET_K, (cz + dz) / ENCLAVE_ET_K, seed);
      const rel = (raw - (ta * dx + tb * dz + my)) * ENCLAVE_ET_GAIN;
      hs.push(Math.round(SEA_Y + ENCLAVE_LAND_BASE + rel));
    }
  }
  if (!hs.length) return 0;
  hs.sort((p, q) => p - q);
  const at = (p) => hs[Math.min(hs.length - 1, Math.floor(p * hs.length))];
  return at(0.99) - at(0.01);
}

const _cache = new Map();

/**
 * 岸线谐波系数 [a1,φ1, a2,φ2, a3,φ3]。
 * ⚠️ 用既有 seededRandom（与本仓其他生成同口径），不另引 RNG。
 * 幅值固定 1/0.5/0.25（归一分母 1.75），只相位随机 ⇒ 起伏幅度恒定可控。
 */
function shoreCoeffs(seed) {
  const TAU = Math.PI * 2;
  return [
    1, seededRandom(seed, 11, 7717) * TAU,
    0.5, seededRandom(seed, 23, 7717) * TAU,
    0.25, seededRandom(seed, 37, 7717) * TAU,
  ];
}

/**
 * 飞地布局（每 seed 至多一个）。四道门顺序 = 廉价在前。
 * @param {number} seed
 * @returns {{cx:number, cz:number, radius:number, innerRadius:number, anchor:number}|null}
 */
export function computeEnclaveZone(seed) {
  if (_cache.has(seed)) return _cache.get(seed);
  let result = null;
  const blockers = uniqueBlockers(seed);
  const anchor = etAnchor(seed);
  const H = ENCLAVE_SEARCH_HALF, S = ENCLAVE_SEARCH_STEP;
  // 字典序扫描：保证同 seed 逐位可复现
  outer:
  for (let cx = -H; cx <= H; cx += S) {
    for (let cz = -H; cz <= H; cz += S) {
      // ① 距 City
      if (Math.hypot(cx, cz) < ENCLAVE_MIN_CITY_DIST) continue;
      // ② 避六个唯一地标
      let blocked = false;
      for (const b of blockers) {
        if (circleRectGap(cx, cz, ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP, b) <= 0) { blocked = true; break; }
      }
      if (blocked) continue;
      // ③ 形态门：山地+河谷支
      const c = etContinents(cx / ENCLAVE_ET_K, cz / ENCLAVE_ET_K, seed);
      if (!(c >= ENCLAVE_CONT_LO && c < ENCLAVE_CONT_HI)) continue;
      // ④ 落差门（最贵，放最后）
      if (innerSpan(cx, cz, seed, anchor) < ENCLAVE_MIN_SPAN) continue;
      result = Object.freeze({
        cx, cz,
        radius: ENCLAVE_RADIUS,
        innerRadius: ENCLAVE_INNER_RADIUS,
        anchor,
        // 岸线谐波系数（由 seed 定 ⇒ 同 seed 逐位可复现，存档不漂移）。
        // 幅值 1 / 0.5 / 0.25 ⇒ 大湾为主、小湾点缀；相位错开避免对称感。
        shore: Object.freeze(shoreCoeffs(seed)),
      });
      break outer;
    }
  }
  _cache.set(seed, result);
  return result;
}

/**
 * 该 region 是否与飞地圆相交（照 `isTarnZone` 的 region 级判定手法）。
 * ⚠️ 判据必须与 `computeEnclaveZone` 同源 —— 两份几何判据会漂移（红线 1）。
 */
export function isEnclaveZone(regionX, regionZ, seed) {
  const z = computeEnclaveZone(seed);
  if (!z) return false;
  const rect = {
    minX: regionX * REGION_SIZE, maxX: (regionX + 1) * REGION_SIZE,
    minZ: regionZ * REGION_SIZE, maxZ: (regionZ + 1) * REGION_SIZE,
  };
  return circleRectGap(z.cx, z.cz, z.radius + ENCLAVE_SHORE_NOISE_AMP, rect) <= 0;
}

export { enclaveRadiusAt, inEnclaveRadius } from './enclave-config.js';

/**
 * 该 region 的雪原是否被飞地压制（照 `snowLandSuppressedByTarn` 手法）。
 *
 * ⚠️ **雪原不在 structure-layout 里置 null** —— 6 处消费方直接解引用 `.snowLand.cx`，
 * 置 null 会抛 TypeError。压制走 apply.js 阶段 1 的跳过门（与地带同一手法）。
 * @param {number} regionX @param {number} regionZ @param {number} seed
 * @returns {boolean}
 */
export function snowLandSuppressedByEnclave(regionX, regionZ, seed) {
  const z = computeEnclaveZone(seed);
  if (!z) return false;
  // ⚠️ **判据是「雪原盒与飞地圆相交」，不是「雪原中心在圆内」** ——
  // 照 snowLandSuppressedByTarn 的既有口径（雪原有半宽 SNOW_HALF_EXTENT，可跨 region 溢出）。
  // 实测：圆心 region 的雪原中心距飞地圆心 444.5 > R=300，但它的盒仍与圆相交。
  const raw = getRegionSeededCenter(regionX, regionZ, seed);
  const sx = raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X;
  const sz = raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z;
  const half = Math.floor(SNOW_LAND_SIZE / 2) + TRANSITION_SIZE.SNOW_LAND;
  const gapX = Math.max(0, Math.abs(sx - z.cx) - half);
  const gapZ = Math.max(0, Math.abs(sz - z.cz) - half);
  return Math.hypot(gapX, gapZ) < z.radius;
}

/** 落点扫描的方位数（照 teleportToShallowTarn 的「不死钉一个方位」手法）。 */
const ENCLAVE_TELEPORT_PROBES = 24;

/**
 * 瞬移「山地」的落点（设置面板第二行按钮）。
 *
 * 落点 = 飞地**靠 City 那一侧**的岸上（干燥），与既有「堡垒/要塞落点在东缘靠 City 一侧」
 * 同口径 —— 玩家一落地就面朝整片山地。
 *
 * ⚠️ **不死钉一个方位**：飞地边缘的干湿由自然地形决定，死钉正南可能落在水下坡
 * （`teleportToShallowTarn` 的注释记着同一教训）。故从「朝 City 方向」起向两侧对称扫，
 * 取第一个地表 ≥ SEA_Y 的点；全湿时回落首个方位（按钮永远有反应）。
 * ⚠️ **y 必须走 `enclaveSurfaceY + 1`**（与地形生成同一份公式，红线 1）——
 * 另写一份会让玩家悬空或埋进土里。
 *
 * @param {number} seed
 * @returns {{x:number, y:number, z:number}|null}
 */
export function enclaveTeleportPoint(seed) {
  const z = computeEnclaveZone(seed);
  if (!z) return null;
  // 朝 City 的方位（City 在原点附近）
  const baseTh = Math.atan2(-z.cz, -z.cx);
  let fallback = null;
  for (let k = 0; k < ENCLAVE_TELEPORT_PROBES; k++) {
    // 0, +1, -1, +2, -2 … 对称扫
    const step = Math.ceil(k / 2) * (k % 2 === 1 ? 1 : -1);
    const th = baseTh + step * (2 * Math.PI / ENCLAVE_TELEPORT_PROBES);
    // ☠️ **半径必须按方位取局部值**（2026-12-01 岸线不规则后）：
    // 写死 z.radius−8 在内凹方位会落到飞地**外**（实测 seed 20240101 落点 inEnclave=false）。
    const r = enclaveRadiusAt(z, th) - 8;   // 岸带内侧，避开最外圈的台阶末端
    const x = Math.round(z.cx + Math.cos(th) * r);
    const zz = Math.round(z.cz + Math.sin(th) * r);
    const surf = enclaveSurfaceY(x, zz, seed, z);
    const p = { x, y: surf + 1, z: zz };
    if (!fallback) fallback = p;
    if (surf >= SEA_Y) return p;
  }
  return fallback;
}
