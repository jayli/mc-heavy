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
function innerSpan(cx, cz, seed, anchor) {
  const hs = [];
  const R = ENCLAVE_INNER_RADIUS;
  for (let dx = -R; dx <= R; dx += ENCLAVE_SPAN_STEP) {
    for (let dz = -R; dz <= R; dz += ENCLAVE_SPAN_STEP) {
      if (dx * dx + dz * dz > R * R) continue;
      const rel = (etRawY((cx + dx) / ENCLAVE_ET_K, (cz + dz) / ENCLAVE_ET_K, seed) - anchor) * ENCLAVE_ET_GAIN;
      hs.push(Math.max(ENCLAVE_FLOOR_Y, Math.round(SEA_Y + 1 + rel)));
    }
  }
  if (!hs.length) return 0;
  hs.sort((p, q) => p - q);
  const at = (p) => hs[Math.min(hs.length - 1, Math.floor(p * hs.length))];
  return at(0.99) - at(0.01);
}

const _cache = new Map();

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
        if (circleRectGap(cx, cz, ENCLAVE_RADIUS, b) <= 0) { blocked = true; break; }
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
  return circleRectGap(z.cx, z.cz, z.radius, rect) <= 0;
}

/** 点是否在飞地圆内（null 哨兵不误伤，照 `inLakeCircle` 手法）。 */
export function inEnclaveRadius(wx, wz, zone) {
  if (!zone) return false;
  const dx = wx - zone.cx, dz = wz - zone.cz;
  return dx * dx + dz * dz <= zone.radius * zone.radius;
}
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
