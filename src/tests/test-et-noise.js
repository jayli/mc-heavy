// src/tests/test-et-noise.js — ET 口径 Perlin 噪声原语（山地飞地 Task 1）
//
// ## 为什么值域判据是唯一可靠的标定判据
//
// 调研期 octave 索引序试错 4 次（报告 §7.1）：写反时值域是 [-0.04,0.04]（差 30×）
// 或 [-5.95,5.74]（差 5×），而**所有落差/占比断言都能编出「合理」的数** ——
// 样条会全程走端点外插，地形变成平板或尖刺，数值判据全绿。
// ⇒ 唯一干净判据 = **输出值域必须覆盖 DF 样条的断点区间**（continentalness 是 [-1.2,1.3]）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { makeNormalNoise, javaRandom } from '../gen/et-noise.js';

// vanilla minecraft:continentalness 的参数（上游 noise/continentalness.json）
const CONT_FO = -11;
const CONT_AMPS = [1, 1, 2, 2, 2, 1, 1];

test('et-noise: octave 索引序正确（空间自相关判据）', () => {
  const n = makeNormalNoise(12345, CONT_FO, CONT_AMPS);
  const corr = (lag) => {
    let s = 0, nn = 0;
    for (let i = 0; i < 3000; i++) {
      const x = (i % 150) * 61 - 4000, z = ((i / 150) | 0) * 97 - 900;
      const a = n(x, 0, z), b = n(x + lag, 0, z);
      s += a * b; nn += a * a;
    }
    return s / nn;
  };
  // ☠️ **幅度判据对索引序零判别力**（本轮负向验证实测）：
  // 索引序反转只改「哪个 amp 配哪个频率」，**总权重和不变 ⇒ 幅度几乎不变**
  // （正确 [-6.00,6.69] vs 错序 [-5.49,6.37]，两者都在任何合理幅度窗内）。
  // 唯一有判别力的是**空间自相关**：amp 与频率的配对决定了特征尺度。
  // 实测：正确序 lag64 = 0.078（已去相关）；错序 lag64 = 0.977（几乎完全相关）。
  const c64 = corr(64), c256 = corr(256);
  assertTrue(c64 < 0.35,
    `lag64 自相关必须 < 0.35（实测 ${c64.toFixed(4)}）—— 偏大说明 octave 索引序写反（高频配了大振幅）`);
  assertTrue(Math.abs(c256) < 0.2,
    `lag256 自相关必须近 0（实测 ${c256.toFixed(4)}）`);
});

test('et-noise: raw 幅度量级正确（振幅归一的判别窗）', () => {
  const n = makeNormalNoise(12345, CONT_FO, CONT_AMPS);
  let min = Infinity, max = -Infinity;
  for (let x = -4000; x <= 4000; x += 37) {
    for (let z = -4000; z <= 4000; z += 37) {
      const v = n(x, 0, z);
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  // ⚠️ 量的是 raw NormalNoise，不是样条输出。
  // 实测 raw minecraft:continentalness = [-6.00, 6.69]；
  // [-1.2, 1.0] 是 **etn:overworld/c/2 样条输出**的值域（Task 2 钉）。
  // 本例只拦振幅归一错（如漏掉 1/(6×meanAbs) 会到 ±40），**不拦索引序**。
  const span = Math.max(Math.abs(min), Math.abs(max));
  assertTrue(span >= 3 && span <= 12,
    `raw continentalness 幅度应在 [3,12]（实测 max|x|=${span.toFixed(4)}）—— 偏大说明振幅归一写错`);
  assertTrue(min < 0 && max > 0, `raw 噪声必须双向过零（实测 [${min.toFixed(3)}, ${max.toFixed(3)}]）`);
});

test('et-noise: 同 seed 逐位可复现', () => {
  const a = makeNormalNoise(12345, CONT_FO, CONT_AMPS);
  const b = makeNormalNoise(12345, CONT_FO, CONT_AMPS);
  for (let i = 0; i < 100; i++) {
    const x = (i % 17) * 53 - 400, z = ((i / 17) | 0) * 71 - 200;
    assertEqual(a(x, 0, z), b(x, 0, z), `第 ${i} 个采样点两次构造必须逐位相同`);
  }
});

test('et-noise: 不同 seed 给不同噪声场', () => {
  const a = makeNormalNoise(12345, CONT_FO, CONT_AMPS);
  const b = makeNormalNoise(88, CONT_FO, CONT_AMPS);
  assertTrue(a(0, 0, 0) !== b(0, 0, 0),
    'seed 12345 与 88 在 (0,0,0) 的值必须不同 —— 相同说明 seed 未参与 permutation 派生');
});

test('et-noise: permutation 按 seed 缓存（热路径不得重建）', () => {
  // native-biome.js 记过：热路径重建让 GEN p95 假涨 221%
  const first = makeNormalNoise(12345, CONT_FO, CONT_AMPS);
  for (let i = 0; i < 10000; i++) {
    assertTrue(makeNormalNoise(12345, CONT_FO, CONT_AMPS) === first,
      `第 ${i} 次调用必须返回同一函数引用（缓存未生效）`);
  }
});

test('et-noise: javaRandom 与 Java LCG 口径一致', () => {
  // JDK 实测序列（可独立核对，不是估值）：new Random(42) 前三个 nextInt()
  const r = javaRandom(42);
  assertEqual(r.nextInt(), -1170105035, 'Random(42) 第1个 nextInt()');
  assertEqual(r.nextInt(), 234785527, 'Random(42) 第2个 nextInt()');
  assertEqual(r.nextInt(), -1360544799, 'Random(42) 第3个 nextInt()');
});

test('et-noise: nextInt(bound) 非负且小于 bound', () => {
  // ☠️ Java next(bits) 是无符号右移；用有符号会让这里返回负数
  const r = javaRandom(42);
  for (let i = 0; i < 200; i++) {
    const v = r.nextInt(256);
    assertTrue(v >= 0 && v < 256, `nextInt(256) 第${i}次返回 ${v}，必须在 [0,256)`);
  }
});