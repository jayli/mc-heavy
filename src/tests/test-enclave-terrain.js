// src/tests/test-enclave-terrain.js — 飞地高度场与台阶入海（山地飞地 Task 4）
//
// ☠️ **判据口径是本文件的关键**（报告 §13.7）：
// 用户明确「水下的悬崖不用管，只管水上的」。台阶用例必须**只统计高端 >= SEA_Y 的相邻对** ——
// 把水下对算进去会得出「台阶方案更差」的错误结论（水下 max 12 出现在 d=R 处：
// 外侧天然海床 −15 ↔ 内侧飞地海床 −3，那正是用户豁免的部分）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  ENCLAVE_RADIUS, ENCLAVE_INNER_RADIUS, ENCLAVE_FLOOR_Y, ENCLAVE_SMOOTH_RADIUS,
} from '../gen/structures/enclave-config.js';
import { computeEnclaveZone } from '../gen/structures/enclave-zone.js';
import { enclaveSurfaceY, enclaveSurfaceBlock } from '../gen/structures/enclave-terrain.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { SEA_Y } from '../voxel/constants.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

test('enclave-terrain: 飞地外逐格等于 nativeHeightOf（存档不得漂移）', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    // 环带 R+1..R+12（step=1）：飞地外一格都不许改
    for (let dx = -ENCLAVE_RADIUS - 12; dx <= ENCLAVE_RADIUS + 12; dx++) {
      for (let dz = -ENCLAVE_RADIUS - 12; dz <= ENCLAVE_RADIUS + 12; dz++) {
        const d2 = dx * dx + dz * dz;
        if (d2 <= ENCLAVE_RADIUS * ENCLAVE_RADIUS) continue;
        if (d2 > (ENCLAVE_RADIUS + 12) * (ENCLAVE_RADIUS + 12)) continue;
        const wx = z.cx + dx, wz = z.cz + dz;
        assertEqual(enclaveSurfaceY(wx, wz, seed, z), nativeHeightOf(wx, wz, seed),
          `seed ${seed} 飞地外 (${wx},${wz}) 高度必须逐位不变`);
      }
    }
  }
});

test('enclave-terrain: 内部落差 >= 20（防滑回常量支平地）', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const hs = [];
    for (let dx = -ENCLAVE_INNER_RADIUS; dx <= ENCLAVE_INNER_RADIUS; dx += 4) {
      for (let dz = -ENCLAVE_INNER_RADIUS; dz <= ENCLAVE_INNER_RADIUS; dz += 4) {
        if (dx * dx + dz * dz > ENCLAVE_INNER_RADIUS * ENCLAVE_INNER_RADIUS) continue;
        hs.push(enclaveSurfaceY(z.cx + dx, z.cz + dz, seed, z));
      }
    }
    const span = pct(hs, 0.99) - pct(hs, 0.01);
    assertTrue(span >= 20, `seed ${seed} 内部落差 ${span} 必须 >= 20`);
  }
});

test('enclave-terrain: 内部陡坎落在用户批准的区间（记录值，不是红线）', () => {
  // ⚠️ 用户 2026-12-01 批准 A 档：内部真陡崖 5.080%/max37。
  // 本例**不是**要求它变小 —— 若掉到 0.5% 说明滑回平地，那才是缺陷。
  let worst = 0, worstMax = 0;
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const R = ENCLAVE_INNER_RADIUS;
    let ge3 = 0, pairs = 0;
    for (let dx = -R; dx <= R; dx += 2) {
      for (let dz = -R; dz <= R; dz += 2) {
        if (dx * dx + dz * dz > R * R) continue;
        const a = enclaveSurfaceY(z.cx + dx, z.cz + dz, seed, z);
        for (const [ddx, ddz] of [[2, 0], [0, 2]]) {
          const nx = dx + ddx, nz = dz + ddz;
          if (nx * nx + nz * nz > R * R) continue;
          const j = Math.abs(a - enclaveSurfaceY(z.cx + nx, z.cz + nz, seed, z));
          pairs++; if (j >= 3) ge3++;
          if (j > worstMax) worstMax = j;
        }
      }
    }
    worst = Math.max(worst, ge3 / pairs * 100);
  }
  assertTrue(worst >= 1.0 && worst <= 12.0,
    `内部最坏陡坎 ${worst.toFixed(3)}% 应在 [1,12]（step=2 口径；用户批准的 A 档 step=1 实测 5.080%）`
    + ' —— 低于 1% 说明滑回平地，高于 12% 说明重标系数被改坏');
});

test('enclave-terrain: 台阶只算水上相邻对 —— >=3格 <=0.20% 且 max <=11', () => {
  let bad = 0, tot = 0, mx = 0;
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const lo = ENCLAVE_RADIUS - 24, hi = ENCLAVE_RADIUS + 4;
    for (let dx = -hi - 2; dx <= hi + 2; dx++) {
      for (let dz = -hi - 2; dz <= hi + 2; dz++) {
        const d2 = dx * dx + dz * dz;
        if (d2 < (lo - 2) * (lo - 2) || d2 > (hi + 2) * (hi + 2)) continue;
        const a = enclaveSurfaceY(z.cx + dx, z.cz + dz, seed, z);
        for (const [ddx, ddz] of [[1, 0], [0, 1]]) {
          const nx = dx + ddx, nz = dz + ddz, nd2 = nx * nx + nz * nz;
          if (nd2 < (lo - 2) * (lo - 2) || nd2 > (hi + 2) * (hi + 2)) continue;
          const b = enclaveSurfaceY(z.cx + nx, z.cz + nz, seed, z);
          // ☠️ 只算水上：高端 >= SEA_Y（用户豁免水下悬崖）
          if (Math.max(a, b) < SEA_Y) continue;
          const j = Math.abs(a - b);
          tot++; if (j >= 3) bad++;
          if (j > mx) mx = j;
        }
      }
    }
  }
  const ratio = bad / tot * 100;
  assertTrue(ratio <= 0.20, `边界水上 >=3格 ${ratio.toFixed(3)}% 必须 <= 0.20%（报告 §13.7 实测 0.138%）`);
  assertTrue(mx <= 11, `边界水上最大跳 ${mx} 必须 <= 11（实测 11）`);
});

test('enclave-terrain: 水下侧不做台阶（外侧本来是水的方位）', () => {
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  let checked = 0;
  // 找外侧天然低于海平面的方位，验圆内**不做插值**（只两种取值）。
  // ⚠️ 取值不是恒 FLOOR：本格若是干地（nat >= SEA_Y）则保底 SEA_Y，
  // 否则会造出新水格（spec §5.4 缺口，见 enclave-terrain.js 的 natSelf 分支）。
  for (let i = 0; i < 360; i++) {
    const th = i / 360 * 2 * Math.PI;
    const ox = Math.round(z.cx + Math.cos(th) * (ENCLAVE_RADIUS + 2));
    const oz = Math.round(z.cz + Math.sin(th) * (ENCLAVE_RADIUS + 2));
    if (nativeHeightOf(ox, oz, seed) >= SEA_Y) continue;
    for (let r = ENCLAVE_RADIUS - 6; r <= ENCLAVE_RADIUS; r++) {
      const wx = Math.round(z.cx + Math.cos(th) * r), wz = Math.round(z.cz + Math.sin(th) * r);
      if ((wx - z.cx) ** 2 + (wz - z.cz) ** 2 > ENCLAVE_RADIUS * ENCLAVE_RADIUS) continue;
      const got = enclaveSurfaceY(wx, wz, seed, z);
      const natSelf = nativeHeightOf(wx, wz, seed);
      const expect = natSelf >= SEA_Y ? SEA_Y : ENCLAVE_FLOOR_Y;
      assertEqual(got, expect,
        `外侧水下方位 th=${th.toFixed(2)} r=${r}：本格 nat=${natSelf} ⇒ 应为 ${expect}（不得做插值台阶）`);
      checked++;
    }
  }
  assertTrue(checked > 0, '必须至少检到一个水下方位（否则本例恒真）');
});

test('enclave-terrain: 边界带零新增水格', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const lo = ENCLAVE_RADIUS - 24, hi = ENCLAVE_RADIUS;
    let added = 0;
    for (let dx = -hi; dx <= hi; dx++) {
      for (let dz = -hi; dz <= hi; dz++) {
        const d2 = dx * dx + dz * dz;
        if (d2 < lo * lo || d2 > hi * hi) continue;
        const wx = z.cx + dx, wz = z.cz + dz;
        const nat = nativeHeightOf(wx, wz, seed);
        const now = enclaveSurfaceY(wx, wz, seed, z);
        if (now < SEA_Y && nat >= SEA_Y) added++;
      }
    }
    assertEqual(added, 0, `seed ${seed} 边界带不得造出新水格（实测 ${added}）`);
  }
});

test('enclave-terrain: 地表分带复用既有方块', () => {
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  let sawSand = false, sawSnow = false, sawGrass = false;
  for (let dx = -ENCLAVE_RADIUS; dx <= ENCLAVE_RADIUS; dx += 3) {
    for (let dz = -ENCLAVE_RADIUS; dz <= ENCLAVE_RADIUS; dz += 3) {
      if (dx * dx + dz * dz > ENCLAVE_RADIUS * ENCLAVE_RADIUS) continue;
      const wx = z.cx + dx, wz = z.cz + dz;
      const y = enclaveSurfaceY(wx, wz, seed, z);
      const b = enclaveSurfaceBlock(wx, wz, seed, z);
      if (y < SEA_Y) { assertEqual(b, 'sand', `水下 (${wx},${wz}) y=${y} 必须是 sand`); sawSand = true; }
      else if (y >= SEA_Y + 24) { assertEqual(b, 'snow_grass', `雪顶 y=${y} 必须是 snow_grass`); sawSnow = true; }
      else if (y < SEA_Y + 12) { sawGrass = true; }
    }
  }
  assertTrue(sawSand, '必须出现海床 sand（否则本例恒真）');
  assertTrue(sawGrass, '必须出现低地草地');
  assertTrue(sawSnow, '必须出现雪顶（内部最高 >= SEA_Y+24；若无说明落差不足）');
});

test('enclave-terrain: 平滑与朴素二重均值逐位相同（行缓存不得改值）', () => {
  // 行缓存是纯性能优化（可分离方形均值），**值必须与直接二重循环逐位相同**。
  // 若将来有人改成高斯权或最小值聚合，本例会真 FAIL。
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  const naive = (wx, wz) => {
    let s = 0, n = 0;
    const r = ENCLAVE_SMOOTH_RADIUS;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) { s += nativeHeightOf(wx + dx, wz + dz, seed); n++; }
    return s / n;
  };
  let checked = 0;
  // ☠️ 台阶带在 d∈[282,300] 的**环**上（W=ceil(hNat−SEA_Y)，现状幅度±15 ⇒ W 多数 4~18）。
  // 方形网格采样在那个环上太稀（实测 0 命中）⇒ 改沿半径扫。
  for (let i = 0; i < 240; i++) {
    const th = i / 240 * 2 * Math.PI;
    for (let r = ENCLAVE_RADIUS - 20; r <= ENCLAVE_RADIUS; r++) {
      const wx = Math.round(z.cx + Math.cos(th) * r), wz = Math.round(z.cz + Math.sin(th) * r);
      const d = Math.hypot(wx - z.cx, wz - z.cz);
      if (d > ENCLAVE_RADIUS) continue;
      const hNat = naive(wx, wz);
      if (hNat < SEA_Y) continue;
      const W = Math.max(1, Math.ceil(hNat - SEA_Y));
      const inner = ENCLAVE_RADIUS - W;
      if (d <= inner) continue;
      const t = (d - inner) / W;
      const expect = Math.max(SEA_Y, Math.round(SEA_Y + (hNat - SEA_Y) * t));
      assertEqual(enclaveSurfaceY(wx, wz, seed, z), expect,
        `台阶带 (${wx},${wz}) d=${d.toFixed(1)} 必须等于朴素均值算出的 ${expect}`);
      checked++;
    }
  }
  assertTrue(checked > 20, `必须至少验 20 个台阶带点（实测 ${checked}，否则本例恒真）`);
});

test('enclave-terrain: 单格成本在 GEN 预算内', () => {
  // 实测：直接二重循环 32.1 µs/格 ⇒ column 256 格 8.2ms（单这一项就撞预算）；
  // 行缓存后 9.8 µs/格 ⇒ 2.51ms。本例钉住「不得退回逐格重算 289 次」。
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) enclaveSurfaceY(z.cx + (i % 50), z.cz + ((i / 50) | 0), seed, z);
  const per = (performance.now() - t0) * 1000 / 1000;
  assertTrue(per < 20, `enclaveSurfaceY 单价 ${per.toFixed(2)} µs 必须 <20（退回逐格重算会到 32）`);
});

test('enclave-terrain: 平滑半径常量与 tarn 同口径', () => {
  assertEqual(ENCLAVE_SMOOTH_RADIUS, 8, '平滑半径冻结 8（tarn-terrain 实测：均值聚合、半径8 时 >1 占比 0.000%）');
});
test('enclave-terrain: 行缓存有上限且清空不改值（防无界增长）', () => {
  // ☠️ 整分支自审抓出：键是 (wz,x0) 对，绕飞地走一圈新增 ~18 万条 ≈ 6.9 MiB/seed 且永不释放。
  // 本例扫远超上限的点数，验①不抛错②值仍与朴素均值逐位相同（清空只影响成本）。
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  const naive = (wx, wz) => {
    let s = 0, n = 0;
    const r = ENCLAVE_SMOOTH_RADIUS;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) { s += nativeHeightOf(wx + dx, wz + dz, seed); n++; }
    return s / n;
  };
  let checked = 0;
  // ⚠️ 台阶带在 d∈[282,300] 的**环**上 ⇒ 必须沿半径扫，方形小窗口采不到（本轮踩过三次）。
  // 扫 360 方位 × 21 半径 = 7560 点，每点 17 行 ⇒ 远超 4096 上限，必然触发多次清空。
  for (let i = 0; i < 360; i++) {
    const th = i / 360 * 2 * Math.PI;
    for (let rr = ENCLAVE_RADIUS - 20; rr <= ENCLAVE_RADIUS; rr++) {
    const wx = Math.round(z.cx + Math.cos(th) * rr), wz = Math.round(z.cz + Math.sin(th) * rr);
    const d = Math.hypot(wx - z.cx, wz - z.cz);
    if (d > ENCLAVE_RADIUS) continue;
    const hNat = naive(wx, wz);
    if (hNat < SEA_Y) continue;
    const W = Math.max(1, Math.ceil(hNat - SEA_Y));
    const inner = ENCLAVE_RADIUS - W;
    if (d <= inner) continue;
    const t = (d - inner) / W;
    const expect = Math.max(SEA_Y, Math.round(SEA_Y + (hNat - SEA_Y) * t));
    assertEqual(enclaveSurfaceY(wx, wz, seed, z), expect,
      `清空后 (${wx},${wz}) 的值必须仍等于朴素均值 ${expect}`);
    checked++;
    }
  }
  assertTrue(checked > 100, `必须至少验 100 个台阶带点（实测 ${checked}）`);
});
