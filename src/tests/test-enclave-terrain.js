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
  ENCLAVE_SHORE_NOISE_AMP, ENCLAVE_STAIR_MIN_WIDTH, ENCLAVE_STAIR_SLOPE_FACTOR,
  ENCLAVE_STAIR_NOISE_AMP, enclaveRadiusAt, inEnclaveRadius,
} from '../gen/structures/enclave-config.js';
import { seededRandom } from '../gen/noise.js';
import { computeEnclaveZone } from '../gen/structures/enclave-zone.js';
import { enclaveSurfaceY, enclaveSurfaceBlock } from '../gen/structures/enclave-terrain.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { SEA_Y } from '../voxel/constants.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

test('enclave-terrain: 飞地外逐格等于 nativeHeightOf（存档不得漂移）', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    // 环带（step=1）：飞地外一格都不许改。
    // ☠️ 岸线不规则后，「外」的定义是 **!inEnclaveRadius**，不是 d>R
    //（外凸部分 rLocal>R 仍属飞地内，拿 d>R 当外会把合法改动判成漂移）。
    const RE = ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP;
    for (let dx = -RE - 12; dx <= RE + 12; dx++) {
      for (let dz = -RE - 12; dz <= RE + 12; dz++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > (RE + 12) * (RE + 12)) continue;
        const wx = z.cx + dx, wz = z.cz + dz;
        if (inEnclaveRadius(wx, wz, z)) continue;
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

test('enclave-terrain: 跨界相邻对（飞地内↔外）水上 >=3格 <=0.35% 且 max <=11', () => {
  // ☠️☠️ **判据必须只算「跨界对」**（2026-12-01 用户实玩推翻后重定）。
  // 旧用例在固定环带 R−24..R+4 上统计**所有**相邻对 ⇒ 岸线不规则后，
  // 那个环带同时包含「内部山体」与「跨界」，内部陡坎被算进边界指标（实测 1.006% 假红）。
  // 用户关心的是「被圆圈切割的悬崖」= **跨界**跳变，故判据落在 insideA !== insideB 的对上。
  // 直接测量（10 seed，tools 探针 shore-quality）：跨界 ≥3格 0.000~0.319%、max ≤9。
  let bad = 0, tot = 0, mx = 0;
  const RE = ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP;
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    if (!z) continue;
    for (let dx = -RE - 2; dx <= RE + 2; dx++) {
      for (let dz = -RE - 2; dz <= RE + 2; dz++) {
        const inA = inEnclaveRadius(z.cx + dx, z.cz + dz, z);
        for (const [ddx, ddz] of [[1, 0], [0, 1]]) {
          const nx = dx + ddx, nz = dz + ddz;
          const inB = inEnclaveRadius(z.cx + nx, z.cz + nz, z);
          if (inA === inB) continue;                 // 只要跨界对
          const a = enclaveSurfaceY(z.cx + dx, z.cz + dz, seed, z);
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
  assertTrue(tot > 1000, `必须采到足够跨界对（实测 ${tot}）`);
  assertTrue(ratio <= 0.35, `跨界水上 >=3格 ${ratio.toFixed(3)}% 必须 <= 0.35%（实测最差 0.319%）`);
  assertTrue(mx <= 11, `跨界水上最大跳 ${mx} 必须 <= 11（实测最差 9）`);
});

test('enclave-terrain: 水下侧不做台阶（逐格判外侧，不按方位）', () => {
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  let checked = 0;
  // ☠️ **判据必须逐格判「该格外侧是否水下」，不能按方位一刀切**（2026-12-01）。
  // 岸线不规则后，同一方位的岸线内外可能一处湿一处干；旧用例按方位取样
  // 把干地侧的格也要求「压平」，实测 nat=-1 的格被要求返回 -3（假红）。
  // 正确口径：只对**平滑邻域整体在水下**（hNat < SEA_Y）的格验「不做插值」。
  const naive = (wx, wz) => {
    let s = 0, n = 0;
    const r = ENCLAVE_SMOOTH_RADIUS;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) { s += nativeHeightOf(wx + dx, wz + dz, seed); n++; }
    return s / n;
  };
  const RE = ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP;
  for (let dx = -RE; dx <= RE; dx += 3) {
    for (let dz = -RE; dz <= RE; dz += 3) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      if (naive(wx, wz) >= SEA_Y) continue;          // 只要邻域整体水下的格
      const got = enclaveSurfaceY(wx, wz, seed, z);
      const natSelf = nativeHeightOf(wx, wz, seed);
      const expect = natSelf >= SEA_Y ? SEA_Y : ENCLAVE_FLOOR_Y;
      assertEqual(got, expect,
        `水下格 (${wx},${wz}) nat=${natSelf} ⇒ 应为 ${expect}（不得做插值台阶）`);
      checked++;
    }
  }
  assertTrue(checked > 50, `必须至少检到 50 个水下格（实测 ${checked}，否则本例恒真）`);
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
    for (let r = ENCLAVE_RADIUS - 60; r <= ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP; r++) {
      const wx = Math.round(z.cx + Math.cos(th) * r), wz = Math.round(z.cz + Math.sin(th) * r);
      const d = Math.hypot(wx - z.cx, wz - z.cz);
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const hNat = naive(wx, wz);
      if (hNat < SEA_Y) continue;
      const thCell = Math.atan2(wz - z.cz, wx - z.cx);
      const rLocal = enclaveRadiusAt(z, thCell);
      const sx = Math.round(z.cx + Math.cos(thCell) * rLocal);
      const sz = Math.round(z.cz + Math.sin(thCell) * rLocal);
      const hShore = Math.max(SEA_Y, nativeHeightOf(sx, sz, seed));
      const noise = (seededRandom(Math.round(thCell * 1000), 7, seed) - 0.5) * 2 * ENCLAVE_STAIR_NOISE_AMP;
      const W = Math.max(ENCLAVE_STAIR_MIN_WIDTH, Math.ceil((hShore - SEA_Y) * ENCLAVE_STAIR_SLOPE_FACTOR + noise));
      const inner = rLocal - W;
      if (d <= inner || d > rLocal) continue;
      const t = (d - inner) / W, sm = t * t * (3 - 2 * t);
      const top = Math.max(SEA_Y, nativeHeightOf(wx, wz, seed));
      const expect = Math.max(SEA_Y, Math.round(SEA_Y + (top - SEA_Y) * sm));
      assertEqual(enclaveSurfaceY(wx, wz, seed, z), expect,
        `台阶带 (${wx},${wz}) d=${d.toFixed(1)} 必须等于岸线高度 ${hShore} 的 smoothstep 值 ${expect}`);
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
    for (let rr = ENCLAVE_RADIUS - 60; rr <= ENCLAVE_RADIUS + ENCLAVE_SHORE_NOISE_AMP; rr++) {
    const wx = Math.round(z.cx + Math.cos(th) * rr), wz = Math.round(z.cz + Math.sin(th) * rr);
    const d = Math.hypot(wx - z.cx, wz - z.cz);
    if (d > ENCLAVE_RADIUS) continue;
    const hNat = naive(wx, wz);
    if (hNat < SEA_Y) continue;
    const thCell = Math.atan2(wz - z.cz, wx - z.cx);
    const rLocal = enclaveRadiusAt(z, thCell);
    const sx = Math.round(z.cx + Math.cos(thCell) * rLocal);
    const sz = Math.round(z.cz + Math.sin(thCell) * rLocal);
    const hShore = Math.max(SEA_Y, nativeHeightOf(sx, sz, seed));
    const noise = (seededRandom(Math.round(thCell * 1000), 7, seed) - 0.5) * 2 * ENCLAVE_STAIR_NOISE_AMP;
    const W = Math.max(ENCLAVE_STAIR_MIN_WIDTH, Math.ceil((hShore - SEA_Y) * ENCLAVE_STAIR_SLOPE_FACTOR + noise));
    const inner = rLocal - W;
    if (d <= inner || d > rLocal) continue;
    const t = (d - inner) / W, sm = t * t * (3 - 2 * t);
    const top = Math.max(SEA_Y, nativeHeightOf(wx, wz, seed));
    const expect = Math.max(SEA_Y, Math.round(SEA_Y + (top - SEA_Y) * sm));
    assertEqual(enclaveSurfaceY(wx, wz, seed, z), expect,
      `清空后 (${wx},${wz}) 的值必须仍等于 ${expect}`);
    checked++;
    }
  }
  assertTrue(checked > 100, `必须至少验 100 个台阶带点（实测 ${checked}）`);
});
