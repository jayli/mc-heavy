// src/tests/test-et-terrain.js — ET 样条与 offset 高度场（山地飞地 Task 2）
//
// 判据出处：docs/epic-terrain-migration-survey.md §1.2（闭式解）/ §3.1（值域）/ §4.3（anchor）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { splineAt } from '../gen/et-spline.js';
import { etOffset, etRawY, etContinents, etAnchor } from '../gen/et-terrain.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

test('et-spline: 端点按 derivative 线性外插，不是 clamp', () => {
  // Tectonic 报告 §2.4 记过：写成 clamp 时 spline(idxPts,0) 得 −25 而正确值是 3
  const pts = [{ location: 0, derivative: 2, value: 5 }];
  assertEqual(splineAt(pts, -3), -1, '左端外插 = 5 + 2*(-3-0) = -1（clamp 会错给 5）');
  assertEqual(splineAt(pts, 4), 13, '右端外插 = 5 + 2*(4-0) = 13');
});

test('et-spline: 段内 Hermite 两端命中控制点', () => {
  const pts = [
    { location: 0, derivative: 0, value: 0 },
    { location: 1, derivative: 0, value: 1 },
  ];
  assertEqual(splineAt(pts, 0), 0, '左控制点');
  assertEqual(splineAt(pts, 1), 1, '右控制点');
  // derivative 全 0 的 Hermite 段在中点是 0.5（smoothstep 对称）
  assertTrue(Math.abs(splineAt(pts, 0.5) - 0.5) < 1e-9, '中点必须是 0.5');
});

test('et-terrain: etRawY 落差与上游同量级', () => {
  const hs = [];
  // ☠️ **窗口必须覆盖大陆波长**（2026-12-01）：continentalness 最低 octave 波长 2048 格，
  // 旧窗口 ±1200 不足一个波长 ⇒ 只看到局部坡面，实测落差 157.4（假红）。
  // ±4000 步长 17（约 22 万点）覆盖两个波长，实测 285.7 ≈ 上游 286.8。
  for (let x = -4000; x <= 4000; x += 17) {
    for (let z = -4000; z <= 4000; z += 17) hs.push(etRawY(x, z, 12345));
  }
  const span = pct(hs, 0.99) - pct(hs, 0.01);
  // 实测 285.7（上游口径 286.8）；给 ±25% 容差，防口径错但不锁死浮点
  assertTrue(span > 200 && span < 380,
    `etRawY 落差(p99-p1) 应在 (200,380)（实测 ${span.toFixed(1)}，上游口径 286.8）`);
});

test('et-terrain: etContinents 落在样条断点区间内', () => {
  let min = Infinity, max = -Infinity;
  for (let x = -3000; x <= 3000; x += 11) {
    for (let z = -3000; z <= 3000; z += 11) {
      const v = etContinents(x, z, 12345);
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  // 这是**样条输出**（c/2 → continents），实测 [-1.2, 0.911]。
  // 与 Task 1 的 raw 噪声值域 [-6.0, 6.7] 是两个不同的量，不要混。
  assertTrue(min >= -1.25 && max <= 1.0,
    `etContinents 应在 [-1.25, 1.0]（实测 [${min.toFixed(4)}, ${max.toFixed(4)}]）`);
});

test('et-terrain: etAnchor 十 seed 稳定在全局 p38 量级', () => {
  for (const seed of SEEDS) {
    const a = etAnchor(seed);
    // 实测 104.6~113.1（报告 §4.3）；⚠️ 不得用局部窗口分位（会让水下占比 0.1%~98.7% 乱跳）
    // ☠️ 旧门 [95,125] 是**错误噪声下的标定值**（2026-12-01 修正索引序+归一后重测）。
    // 正确实现下 12 seed 实测 anchor 范围 **17.97~77.73**（全局 p38）。
    assertTrue(a >= 10 && a <= 90,
      `seed ${seed} 的 anchor=${a.toFixed(2)} 应在 [10,90]（全局 p38 量级）`);
  }
});

test('et-terrain: 同 seed 逐位可复现', () => {
  for (let i = 0; i < 50; i++) {
    const x = (i % 11) * 37 - 200, z = ((i / 11) | 0) * 53 - 100;
    assertEqual(etRawY(x, z, 12345), etRawY(x, z, 12345), `第 ${i} 点两次调用必须逐位相同`);
    assertEqual(etOffset(x, z, 88), etOffset(x, z, 88), `etOffset 第 ${i} 点`);
  }
});

test('et-terrain: etAnchor 首次成本在预算内（新 seed）', () => {
  // 成本门（brief Task 2 Step 3）：首次 > 200ms 就要降采样密度。
  // 实测：步长 23 → 495ms（超门）；步长 47 → ~120ms，anchor 值变化 <1 格。
  // 用一个没被其他用例碰过的 seed，确保量的是首次而非缓存。
  const t0 = performance.now();
  const a = etAnchor(20261201);
  const dt = performance.now() - t0;
  assertTrue(a >= 10 && a <= 90, `新 seed 的 anchor=${a.toFixed(2)} 仍应在 [10,90]`);
  assertTrue(dt < 200, `etAnchor 首次耗时 ${dt.toFixed(1)}ms 必须 <200ms（超了要降采样密度）`);
});

test('et-terrain: etAnchor 按 seed 缓存', () => {
  const a = etAnchor(12345);
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) etAnchor(12345);
  const dt = performance.now() - t0;
  assertEqual(etAnchor(12345), a, '缓存后值必须相同');
  assertTrue(dt < 20, `200 次缓存命中应 <20ms（实测 ${dt.toFixed(1)}ms）—— 超了说明每次在重算`);
});