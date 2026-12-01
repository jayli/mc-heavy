// src/tests/test-enclave-suppress.js — 飞地压制循环地标（山地飞地 Task 5）
//
// ☠️ 本文件的核心是**零回归**：非飞地 region 的每个字段必须与 HEAD 逐位相同。
// 压制一律写成 `(tarn || enclave) ? null : <原表达式>` —— 保留原表达式的求值位置与顺序，
// 原值仍会被算出来（多花几次纯函数调用），换来的是既有 458 条结构断言不需重标。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';
import { isEnclaveZone, computeEnclaveZone, snowLandSuppressedByEnclave } from '../gen/structures/enclave-zone.js';
import { ENCLAVE_RADIUS } from '../gen/structures/enclave-config.js';
import { REGION_SIZE, LANDMARK_OFFSET, SNOW_LAND_SIZE, TRANSITION_SIZE } from '../gen/structures/region-config.js';
import { getRegionSeededCenter } from '../gen/structures/region-center.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];

/** 飞地圆覆盖到的 region 集合（含邻域，用于「非飞地」筛选）。 */
function enclaveRegions(seed) {
  const z = computeEnclaveZone(seed);
  const set = new Set();
  if (!z) return set;
  const rx0 = Math.floor((z.cx - ENCLAVE_RADIUS) / REGION_SIZE) - 1;
  const rx1 = Math.floor((z.cx + ENCLAVE_RADIUS) / REGION_SIZE) + 1;
  const rz0 = Math.floor((z.cz - ENCLAVE_RADIUS) / REGION_SIZE) - 1;
  const rz1 = Math.floor((z.cz + ENCLAVE_RADIUS) / REGION_SIZE) + 1;
  for (let rx = rx0; rx <= rx1; rx++) for (let rz = rz0; rz <= rz1; rz++) set.add(`${rx},${rz}`);
  return set;
}

test('enclave-suppress: layout 新增 enclave 字段，且与 isEnclaveZone 同源', () => {
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  const rx = Math.floor(z.cx / REGION_SIZE), rz = Math.floor(z.cz / REGION_SIZE);
  const L = computeRegionLayout(rx, rz, seed);
  assertTrue(L.enclave !== null && L.enclave !== undefined, '圆心所在 region 必须带 enclave');
  assertEqual(L.enclave.cx, z.cx, 'enclave.cx 必须与 computeEnclaveZone 同源');
  assertEqual(L.enclave.cz, z.cz, 'enclave.cz 同源');
  assertTrue(isEnclaveZone(rx, rz, seed), 'isEnclaveZone 必须为真');
});

test('enclave-suppress: 飞地 region 的循环地标全为 null', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const rx = Math.floor(z.cx / REGION_SIZE), rz = Math.floor(z.cz / REGION_SIZE);
    const L = computeRegionLayout(rx, rz, seed);
    for (const k of ['pyramid', 'frozenMountain', 'island', 'plainLand', 'giantPyramid']) {
      assertEqual(L[k], null, `seed ${seed} 飞地 region 的 ${k} 必须为 null（压制）`);
    }
  }
});

test('enclave-suppress: snowLand 不置 null（6 处消费方解引用 .cx）', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const rx = Math.floor(z.cx / REGION_SIZE), rz = Math.floor(z.cz / REGION_SIZE);
    const L = computeRegionLayout(rx, rz, seed);
    // ☠️ 置 null 会让 test-structure-layout / test-landmarks 等直接解引用 .snowLand.cx 抛 TypeError
    assertTrue(L.snowLand !== null && typeof L.snowLand === 'object',
      `seed ${seed} 飞地 region 的 snowLand 必须仍是对象（压制走 apply 阶段1 跳过门）`);
    assertTrue(Number.isFinite(L.snowLand.cx), 'snowLand.cx 必须可解引用');
  }
});

test('enclave-suppress: snowLandSuppressedByEnclave 命中「雪原盒与飞地圆相交」的 region', () => {
  // ⚠️ **不是「圆心所在 region 必被压制」** —— 雪原中心由 getRegionSeededCenter + LANDMARK_OFFSET
  // 确定，可跨 region 溢出。实测 seed 12345：圆心 region(-14,9) 的雪原中心距飞地圆心 444.5，
  // 盒半宽 28 ⇒ gap 416 > R=300，**不相交**；真正相交的是邻区 (-15,8)/(-15,9)。
  // 故本例独立算一遍「哪些 region 的雪原盒与圆相交」，再逐个比对判据。
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const rx0 = Math.floor(z.cx / REGION_SIZE), rz0 = Math.floor(z.cz / REGION_SIZE);
    let hits = 0, checked = 0;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const rx = rx0 + dx, rz = rz0 + dz;
        const raw = getRegionSeededCenter(rx, rz, seed);
        const sx = raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X;
        const sz = raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z;
        const half = Math.floor(SNOW_LAND_SIZE / 2) + TRANSITION_SIZE.SNOW_LAND;
        const gx = Math.max(0, Math.abs(sx - z.cx) - half);
        const gz = Math.max(0, Math.abs(sz - z.cz) - half);
        const expect = Math.hypot(gx, gz) < z.radius;
        assertEqual(snowLandSuppressedByEnclave(rx, rz, seed), expect,
          `seed ${seed} region(${rx},${rz}) 的雪原压制判据必须等于「盒与圆相交」`);
        if (expect) hits++;
        checked++;
      }
    }
    assertTrue(checked === 49, '应扫 7×7 邻域');
    assertTrue(hits > 0, `seed ${seed} 必须至少有一个 region 的雪原被压制（否则本例恒真）`);
  }
});

test('enclave-suppress: 非飞地 region 的 snowLandSuppressedByEnclave 为假', () => {
  const seed = 12345;
  const far = enclaveRegions(seed);
  let checked = 0;
  for (let rx = -3; rx <= 3; rx++) {
    for (let rz = -3; rz <= 3; rz++) {
      if (far.has(`${rx},${rz}`)) continue;
      assertTrue(!snowLandSuppressedByEnclave(rx, rz, seed),
        `远离飞地的 region(${rx},${rz}) 不得被压制`);
      checked++;
    }
  }
  assertTrue(checked > 20, `必须至少检 20 个远离 region（实测 ${checked}）`);
});

test('enclave-suppress: 压制不得泄漏——飞地外 region 的循环地标密度正常', () => {
  // 零回归的强版已在 Task 5 用 HEAD 快照对照验过（1690 个非飞地 region 逐字段相同）。
  // 那份对照靠临时快照，不能入库；本例是它的**永久代理判据**：
  // 若压制泄漏到飞地外，飞地外的金字塔密度会塔（实测基线 91.2%）。
  for (const seed of SEEDS) {
    const far = enclaveRegions(seed);
    let withPyramid = 0, checked = 0;
    for (let rx = -6; rx <= 6; rx++) {
      for (let rz = -6; rz <= 6; rz++) {
        if (far.has(`${rx},${rz}`)) continue;
        const L = computeRegionLayout(rx, rz, seed);
        if (L.pyramid) withPyramid++;
        checked++;
      }
    }
    assertTrue(checked > 100, `seed ${seed} 应检 >100 个非飞地 region（实测 ${checked}）`);
    assertTrue(withPyramid / checked > 0.75,
      `seed ${seed} 飞地外金字塔密度 ${(withPyramid / checked * 100).toFixed(1)}% 应 >75%`
      + '（报告 §13.1 实测基线 91.2%）—— 塔了说明压制泄漏');
  }
});

test('enclave-suppress: azaleaTrees 只剔圆内，圆外候选保留', () => {
  // v2.3 修过的缺陷：整块清空会留 104×91 格纯草地（用户报「杜鹃花地带中有大片空地没树」）
  let sawNonEmpty = false;
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const rx0 = Math.floor((z.cx - ENCLAVE_RADIUS) / REGION_SIZE);
    const rx1 = Math.floor((z.cx + ENCLAVE_RADIUS) / REGION_SIZE);
    const rz0 = Math.floor((z.cz - ENCLAVE_RADIUS) / REGION_SIZE);
    const rz1 = Math.floor((z.cz + ENCLAVE_RADIUS) / REGION_SIZE);
    for (let rx = rx0; rx <= rx1; rx++) {
      for (let rz = rz0; rz <= rz1; rz++) {
        const L = computeRegionLayout(rx, rz, seed);
        if (!L.enclave) continue;
        // 飞地圆只覆盖 region 的一部分 ⇒ 圆外候选必须保留
        if (L.azaleaTrees.length > 0) sawNonEmpty = true;
      }
    }
  }
  assertTrue(sawNonEmpty, '至少一个飞地 region 的 azaleaTrees 非空（否则说明整块清空了）');
});

test('enclave-suppress: 非飞地 region 的循环地标不受影响', () => {
  // 零回归的轻量版：远离飞地的 region 仍应有正常的循环地标
  const seed = 12345;
  const far = enclaveRegions(seed);
  let withPyramid = 0, checked = 0;
  for (let rx = -3; rx <= 3; rx++) {
    for (let rz = -3; rz <= 3; rz++) {
      if (far.has(`${rx},${rz}`)) continue;
      const L = computeRegionLayout(rx, rz, seed);
      assertEqual(L.enclave, null, `远离飞地的 region(${rx},${rz}) 的 enclave 必须为 null`);
      if (L.pyramid) withPyramid++;
      checked++;
    }
  }
  assertTrue(checked > 20, `必须至少检 20 个远离 region`);
  assertTrue(withPyramid > checked * 0.5,
    `远离飞地的 region 应多数有金字塔（实测 ${withPyramid}/${checked}）—— 压制不得泄漏到飞地外`);
});
test('enclave-suppress: 高台地带与飞地圆相交时必须被压制（否则接壤处断崖）', async () => {
  // ☠️☠️ 用户实测（2026-12-01，seed 12824813，xyz −6074/8/−5906）：
  // 「山地地形和高台地带接壤的地方，高台地带会出现断崖」。
  // 根因：structure-layout 第 61 行的 `tarn` **完全没有 enclave 压制门** ——
  // 我压制了金字塔/雪原/空岛/撒布/巨树，唯独漏了高台地带自己。
  // 实测该 seed：高台中心 (−6200,−5800) 距飞地圆心 283 < R=300，
  // 高台半径 138+24=162 ⇒ 两者重叠 41 格；apply 阶段 2.4 在飞地整形之后又叠台地
  // ⇒ 台地边缘（plateauY=2 的陡坎）直接坐在飞地斜坡上 ⇒ 断崖。
  const { computeRegionLayout } = await import('../gen/structures/structure-layout.js');
  const { computeEnclaveZone } = await import('../gen/structures/enclave-zone.js');
  const { ENCLAVE_SHORE_NOISE_AMP } = await import('../gen/structures/enclave-config.js');
  const { REGION_SIZE } = await import('../gen/structures/region-config.js');
  const { isTarnZone, computeTarnZone } = await import('../gen/structures/tarn-zone.js');
  // 用户报的 seed + 既有 10 seed，全量扫飞地周边 region
  const SEEDS2 = [12824813, 12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];
  let checked = 0, overlap = 0;
  for (const seed of SEEDS2) {
    const z = computeEnclaveZone(seed);
    if (!z) continue;
    const RE = z.radius + ENCLAVE_SHORE_NOISE_AMP;
    const r0x = Math.floor((z.cx - RE) / REGION_SIZE), r1x = Math.floor((z.cx + RE) / REGION_SIZE);
    const r0z = Math.floor((z.cz - RE) / REGION_SIZE), r1z = Math.floor((z.cz + RE) / REGION_SIZE);
    for (let rx = r0x - 1; rx <= r1x + 1; rx++) {
      for (let rz = r0z - 1; rz <= r1z + 1; rz++) {
        // ☠️ 必须用**独立权威**算「原本是否存在高台」——
        // 若读 L.tarn，压制生效后它恒 null ⇒ overlap 恒 0 ⇒ 守卫自己恒真（本轮踩到）。
        if (!isTarnZone(rx, rz, seed)) continue;
        const raw = computeTarnZone(rx, rz, seed);
        const half = (raw.plateauRadius || 0) + (raw.slopeWidth || 0);
        const gapX = Math.max(0, Math.abs(raw.cx - z.cx) - half);
        const gapZ = Math.max(0, Math.abs(raw.cz - z.cz) - half);
        const gap = Math.hypot(gapX, gapZ);
        if (gap > RE) continue;      // 不相交，允许存在
        overlap++;
        const L = computeRegionLayout(rx, rz, seed);
        assertEqual(L.tarn, null,
          `seed ${seed} region(${rx},${rz}) 高台 @${raw.cx},${raw.cz} 半宽 ${half} 与飞地圆相交（gap ${gap.toFixed(0)} <= ${RE}）必须被压制`);
      }
    }
    checked++;
  }
  assertTrue(checked >= 8, `至少检 8 个 seed（实测 ${checked}）`);
  // ⚠️ 负向守卫：必须真的存在「相交的高台」样本，否则本例恒真
  assertTrue(overlap > 0, `必须至少有一个相交样本（实测 ${overlap}）—— 否则本例恒真`);
});
