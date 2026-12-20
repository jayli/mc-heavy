// src/tests/test-enclave-zone.js — 山地飞地选址四道门（山地飞地 Task 3）
//
// ☠️ 本文件的核心是**落差门**：报告 §14.2 实测「只判距 City + 避地标」会选到
// offset 的常量支上，内部落差仅 6 格（一片平地），而所有其他判据全绿。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  ENCLAVE_RADIUS, ENCLAVE_MIN_CITY_DIST, ENCLAVE_INNER_RADIUS, ENCLAVE_FLOOR_Y,
  ENCLAVE_ET_K, ENCLAVE_ET_GAIN, ENCLAVE_CONT_LO, ENCLAVE_CONT_HI, ENCLAVE_MIN_SPAN,
  ENCLAVE_SHORE_NOISE_AMP, ENCLAVE_LAND_BASE,
} from '../gen/structures/enclave-config.js';
import { isEnclaveZone, computeEnclaveZone, inEnclaveRadius } from '../gen/structures/enclave-zone.js';
import { etContinents, etRawY, etAnchor } from '../gen/et-terrain.js';
import { SEA_Y } from '../voxel/constants.js';
import { REGION_SIZE } from '../gen/structures/region-config.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from '../gen/structures/arena.js';
import { computeBurningArenaAnchor } from '../gen/structures/burning-arena.js';
import { BURNING_ARENA_HALF } from '../gen/structures/burning-arena-data.js';
import { computeRuinedCitadelAnchor } from '../gen/structures/ruined-citadel.js';
import { RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z } from '../gen/structures/ruined-citadel-data.js';
import { computeJungleFortressAnchor } from '../gen/structures/jungle-fortress.js';
import { JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z } from '../gen/structures/jungle-fortress-data.js';
import { computeShallowTarnAnchor, circleRectGap } from '../gen/structures/shallow-water-tarns.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

/** 六个「全世界唯一」地标的世界矩形（唯一权威：各自的 HALF 常量）。 */
function uniqueBlockers(seed) {
  const out = [];
  const cb = getCityBoundsForSeed(seed);
  out.push({ name: 'City', ...cb });
  const a = computeArenaAnchor(seed);
  if (a) out.push({ name: '城门竞技场', minX: a.wx - ARENA_HALF_X, maxX: a.wx + ARENA_HALF_X, minZ: a.wz - ARENA_HALF_Z, maxZ: a.wz + ARENA_HALF_Z });
  const ba = computeBurningArenaAnchor(seed);
  if (ba) out.push({ name: '大竞技场', minX: ba.wx - BURNING_ARENA_HALF, maxX: ba.wx + BURNING_ARENA_HALF, minZ: ba.wz - BURNING_ARENA_HALF, maxZ: ba.wz + BURNING_ARENA_HALF });
  const rc = computeRuinedCitadelAnchor(seed);
  if (rc) out.push({ name: '废弃堡垒', minX: rc.wx - RUINED_CITADEL_HALF_X, maxX: rc.wx + RUINED_CITADEL_HALF_X, minZ: rc.wz - RUINED_CITADEL_HALF_Z, maxZ: rc.wz + RUINED_CITADEL_HALF_Z });
  const jf = computeJungleFortressAnchor(seed);
  if (jf) out.push({ name: '丛林要塞', minX: jf.wx - JUNGLE_FORTRESS_HALF_X, maxX: jf.wx + JUNGLE_FORTRESS_HALF_X, minZ: jf.wz - JUNGLE_FORTRESS_HALF_Z, maxZ: jf.wz + JUNGLE_FORTRESS_HALF_Z });
  const st = computeShallowTarnAnchor(seed);
  if (st) out.push({ name: '浅水高台', minX: st.wx - st.hardRadius, maxX: st.wx + st.hardRadius, minZ: st.wz - st.hardRadius, maxZ: st.wz + st.hardRadius });
  return out;
}

/** 圆内重标高度采样（与实现同口径，但独立写一份用于验收）。 */
/**
 * 圆内重标高度的 p99−p1。
 *
 * ☠️ **必须与选址门同口径（去趋势）**：旧版用 `raw − anchor`（含大陆度倾斜），
 * 而生成侧已改为减拟合平面 ⇒ 两者不同源时本例在测另一个量。
 */
function innerSpan(zone, seed, step = 8) {
  const hs = [];
  const R = ENCLAVE_INNER_RADIUS;
  // 趋势平面（与 enclaveTrend / 选址门同口径：±250 步长 12）
  let sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxy = 0, sxY = 0, szY = 0, n = 0;
  for (let ax = -250; ax <= 250; ax += 12) {
    for (let az = -250; az <= 250; az += 12) {
      const y = etRawY((zone.cx + ax) / ENCLAVE_ET_K, (zone.cz + az) / ENCLAVE_ET_K, seed);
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
  for (let dx = -R; dx <= R; dx += step) {
    for (let dz = -R; dz <= R; dz += step) {
      if (dx * dx + dz * dz > R * R) continue;
      const raw = etRawY((zone.cx + dx) / ENCLAVE_ET_K, (zone.cz + dz) / ENCLAVE_ET_K, seed);
      const rel = (raw - (ta * dx + tb * dz + my)) * ENCLAVE_ET_GAIN;
      hs.push(Math.round(SEA_Y + ENCLAVE_LAND_BASE + rel));
    }
  }
  return pct(hs, 0.99) - pct(hs, 0.01);
}

test('enclave-config: FLOOR_Y 从 SEA_Y 派生，不是字面量', () => {
  assertEqual(ENCLAVE_FLOOR_Y, SEA_Y - 1, 'FLOOR_Y 必须 === SEA_Y - 1（写死 −3 会让 SEA_Y 改动时静默漂移）');
  assertEqual(ENCLAVE_RADIUS, 300, 'R 冻结 300');
  assertEqual(ENCLAVE_MIN_CITY_DIST, 1200, '距 City 门冻结 1200');
  assertEqual(ENCLAVE_MIN_SPAN, 80, '落差门冻结 80（60→80：K=0.7/G=0.7 下同门 60 会选到 1~2 峰孤峰点）');
});

test('enclave-zone: 10 seed 全部有解', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    assertTrue(z !== null, `seed ${seed} 必须找到合法飞地（报告 §14.3 实测 64~124 个候选）`);
  }
});

test('enclave-zone: 距 City 门', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    assertTrue(Math.hypot(z.cx, z.cz) >= ENCLAVE_MIN_CITY_DIST,
      `seed ${seed} 圆心 (${z.cx},${z.cz}) 距 City 必须 >= ${ENCLAVE_MIN_CITY_DIST}`);
  }
});

test('enclave-zone: 避开六个全世界唯一地标', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    for (const b of uniqueBlockers(seed)) {
      const g = circleRectGap(z.cx, z.cz, ENCLAVE_RADIUS, b);
      assertTrue(g > 0, `seed ${seed} 飞地与 ${b.name} 净距必须 >0（实测 ${g.toFixed(1)}）`);
    }
  }
});

test('enclave-zone: 形态门 —— 圆心落在山地+河谷支', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const c = etContinents(z.cx / ENCLAVE_ET_K, z.cz / ENCLAVE_ET_K, seed);
    assertTrue(c >= ENCLAVE_CONT_LO && c < ENCLAVE_CONT_HI,
      `seed ${seed} 圆心大陆度 ${c.toFixed(4)} 必须 ∈ [${ENCLAVE_CONT_LO}, ${ENCLAVE_CONT_HI})`);
  }
});

test('enclave-zone: 落差门 —— 内部落差 >= 20（防滑落回常量支平地）', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const span = innerSpan(z, seed);
    assertTrue(span >= ENCLAVE_MIN_SPAN,
      `seed ${seed} 内部落差 ${span} 必须 >= ${ENCLAVE_MIN_SPAN}`
      + ' —— 掉到 6 左右说明选到了 offset 的常量支（报告 §14.2 的缺陷）');
  }
});

test('enclave-zone: 同 seed 逐位可复现', () => {
  for (const seed of SEEDS) {
    assertEqual(JSON.stringify(computeEnclaveZone(seed)), JSON.stringify(computeEnclaveZone(seed)),
      `seed ${seed} 两次调用必须逐位相同`);
  }
});

test('enclave-zone: isEnclaveZone 与 computeEnclaveZone 同源', () => {
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  const rx0 = Math.floor((z.cx - ENCLAVE_RADIUS) / REGION_SIZE);
  const rx1 = Math.floor((z.cx + ENCLAVE_RADIUS) / REGION_SIZE);
  const rz0 = Math.floor((z.cz - ENCLAVE_RADIUS) / REGION_SIZE);
  const rz1 = Math.floor((z.cz + ENCLAVE_RADIUS) / REGION_SIZE);
  for (let rx = rx0 - 1; rx <= rx1 + 1; rx++) {
    for (let rz = rz0 - 1; rz <= rz1 + 1; rz++) {
      const rect = { minX: rx * REGION_SIZE, maxX: (rx + 1) * REGION_SIZE, minZ: rz * REGION_SIZE, maxZ: (rz + 1) * REGION_SIZE };
      const intersects = circleRectGap(z.cx, z.cz, ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP, rect) <= 0;
      assertEqual(isEnclaveZone(rx, rz, seed), intersects,
        `region(${rx},${rz}) 的 isEnclaveZone 必须等于「AABB 与飞地圆相交」`);
    }
  }
});

test('enclave-zone: inEnclaveRadius 判据与半径常量同源（含岸线扰动包络）', () => {
  const z = computeEnclaveZone(12345);
  assertTrue(inEnclaveRadius(z.cx, z.cz, z), '圆心在内');
  // ☠️ 用户 2026-12-01 要求去掉正圆 ⇒ 边界不再是 R，而是 R±AMP 的**包络**。
  // 旧断言「R±1 内外」钉的是正圆，已按新口径改（不是放宽，是判据对象变了）。
  assertTrue(inEnclaveRadius(z.cx + ENCLAVE_RADIUS - ENCLAVE_SHORE_NOISE_AMP - 1, z.cz, z),
    'R−AMP−1 必在内（包络下界）');
  assertTrue(!inEnclaveRadius(z.cx + ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP + 1, z.cz, z),
    'R+AMP+1 必在外（包络上界）');
  assertTrue(!inEnclaveRadius(z.cx, z.cz, null), 'null 哨兵不得误伤');
});

test('enclave-zone: anchor 与 etAnchor 同源（不得另算一份）', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    assertEqual(z.anchor, etAnchor(seed), `seed ${seed} 的 zone.anchor 必须 === etAnchor(seed)`);
  }
});
test('enclave-zone: 岸线半径按方位起伏（不再是正圆）', async () => {
  const { enclaveRadiusAt } = await import('../gen/structures/enclave-zone.js');
  const { ENCLAVE_RADIUS, ENCLAVE_SHORE_NOISE_AMP } = await import('../gen/structures/enclave-config.js');
  const z = computeEnclaveZone(12345);
  const rs = [];
  for (let i = 0; i < 360; i++) rs.push(enclaveRadiusAt(z, i / 360 * 2 * Math.PI));
  const lo = Math.min(...rs), hi = Math.max(...rs);
  // ① 必须真有起伏（正圆时 hi-lo === 0）
  assertTrue(hi - lo > ENCLAVE_SHORE_NOISE_AMP * 0.8,
    `岸线半径起伏 ${(hi - lo).toFixed(1)} 必须 > ${(ENCLAVE_SHORE_NOISE_AMP * 0.8).toFixed(1)}（否则还是正圆）`);
  // ② 不得超出 R±AMP（选址与净空前提）
  assertTrue(lo >= ENCLAVE_RADIUS - ENCLAVE_SHORE_NOISE_AMP - 1e-6,
    `最小半径 ${lo.toFixed(2)} 不得小于 R−AMP`);
  assertTrue(hi <= ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP + 1e-6,
    `最大半径 ${hi.toFixed(2)} 不得大于 R+AMP`);
  // ③ 方位连续（相邻 1° 不得突跳 ⇒ 岸线是缓弯不是锯齿）
  let maxJump = 0;
  for (let i = 1; i < rs.length; i++) maxJump = Math.max(maxJump, Math.abs(rs[i] - rs[i - 1]));
  assertTrue(maxJump < 3, `相邻 1° 的半径跳变 ${maxJump.toFixed(3)} 必须 < 3 格（缓弯）`);
});

test('enclave-zone: inEnclaveRadius 与 enclaveRadiusAt 同源（不规则岸线）', async () => {
  const { enclaveRadiusAt, inEnclaveRadius } = await import('../gen/structures/enclave-zone.js');
  const z = computeEnclaveZone(12345);
  // 沿 24 个方位，在「局部半径」内外各 3 格取样，判据必须与局部半径一致
  for (let i = 0; i < 24; i++) {
    const th = i / 24 * 2 * Math.PI;
    const rLocal = enclaveRadiusAt(z, th);
    for (const [dr, want] of [[-3, true], [3, false]]) {
      const wx = Math.round(z.cx + Math.cos(th) * (rLocal + dr));
      const wz = Math.round(z.cz + Math.sin(th) * (rLocal + dr));
      assertEqual(inEnclaveRadius(wx, wz, z), want,
        `方位 ${i} 局部半径 ${rLocal.toFixed(1)} ${dr > 0 ? '外' : '内'} 3 格必须是 ${want}`);
    }
  }
});
