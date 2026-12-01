// src/tests/test-et-noise.js — ET 口径 Perlin 噪声原语（山地飞地 Task 1）
//
// ## ☠️☠️ 索引序与归一系数的唯一权威是 MC 源码，不是「看起来合理」的数值窗
//
// 2026-12-01 用户实玩截图推翻了两条既有断言（它们把**错误实现钉成了正确**）：
//   · 旧「lag64 自相关 < 0.35」——方向搞反了。MC 的 continentalness 是**大陆尺度**
//     噪声（最低 octave 波长 2048 格），lag64 本来就应**强相关**（实测 0.977）。
//   · 旧「raw 幅度 ∈ [3,12]」——量级错了 6.4 倍。正确 raw 值域是 **±1.07~1.24**
//     （刚好覆盖样条断点 [-1.2,1.3]），旧实现的 ±6 是振幅归一写错的结果。
//
// 权威公式（PerlinNoise.java 逐字 + tungsten noise.rs + CoreSwap noise.h 三源一致）：
//   inF_i  = 2^(firstOctave + i)        ← **升序**，i 是 amplitudes 的索引
//   outF_i = lowestFreqValueFactor / 2^i
//   valueFactor = (1/6) / (0.1 × (1 + 1/(maxIdx − minIdx + 1)))   ← 非零项索引跨度
//
// ⇒ 判据必须同时钉**量级**（覆盖断点且不超）与**尺度**（大陆级强相关），
//    因为两种错法（振幅平方化 / meanAbs 归一）都只破坏其中一个而另一个仍绿。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { makeNormalNoise, javaRandom } from '../gen/et-noise.js';

// vanilla minecraft:continentalness 的参数（上游 noise/continentalness.json）
const CONT_FO = -11;
const CONT_AMPS = [1, 1, 2, 2, 2, 1, 1];

test('et-noise: octave 索引序正确（大陆尺度：lag64 强相关、lag4096 去相关）', () => {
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
  // ☠️ 幅度判据对索引序零判别力（总权重和不变）⇒ 必须用空间自相关。
  // ⚠️ **方向按 MC 源码**：索引 i 的 inF = 2^(FO+i) 升序 ⇒ 大振幅（amp=2 在中间）
  // 配的是**低频**，continentalness 是大陆尺度噪声。
  // 实测正确实现：lag64=0.9768、lag256=0.7899、lag2048=0.2104。
  // 旧断言「lag64 < 0.35」把错误实现（高频配大振幅）钉成了正确 —— 已按源码纠正。
  const c64 = corr(64), c4096 = corr(4096);
  assertTrue(c64 > 0.9,
    `lag64 自相关必须 > 0.9（实测 ${c64.toFixed(4)}）—— 偏小说明索引序写反（高频配了大振幅）`);
  assertTrue(Math.abs(c4096) < 0.35,
    `lag4096 自相关必须已去相关（实测 ${c4096.toFixed(4)}）—— 否则低频项缺失`);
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
  // ⚠️ 量的是 raw NormalNoise（不带 xz_scale），不是样条输出。
  // ☠️ 旧门 [3,12] 是**错的**：正确 raw 值域实测 **[-1.0718, 1.2437]**，
  // 刚好覆盖 etn:overworld/c/2 的样条断点区间 [-1.2, 1.3]。
  // 旧实现的 ±6~7 来自「outF 多乘 2^(len-1-j)」把振幅平方化；
  // 而 meanAbs 归一错法会给出 ±0.045（偏小 6.4 倍）。**两侧都要拦**。
  const span = Math.max(Math.abs(min), Math.abs(max));
  assertTrue(span >= 0.9 && span <= 2.0,
    `raw continentalness 幅度应在 [0.9,2.0]（实测 max|x|=${span.toFixed(4)}）—— 偏大=振幅平方化，偏小=归一系数错`);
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
test('et-noise: continentalness 值域必须匹配样条断点区间（不得超 ±2）', () => {
  // ☠️☠️ 用户实玩截图抓出的真缺陷（2026-12-01）：飞地地形是「平顶台地 + 垂直条纹墙」。
  // 根因：outF 写成 lowestFreqValueFactor × 2^(len-1-j)，与 amp_j **重复计入 amplitudes**
  // ⇒ 振幅被平方化，实测值域 ±7.21（应 ±1.6）。样条断点在 [-1.2,1.3]
  // ⇒ 绝大多数格走端点线性外插 ⇒ 长段常量 + 突跳（实测相邻格差 max 119 格）。
  // ⚠️ 旧用例的值域门 [3,12] 是「振幅归一」判据，对这个缺陷零判别力（7.21 在区间内）。
  const n = makeNormalNoise(12345, -11, [1, 1, 2, 2, 2, 1, 1]);
  let lo = Infinity, hi = -Infinity;
  // ⚠️ **窗口必须覆盖大陆波长**：带 xz_scale=0.25 时最低 octave 有效波长 8192 格
  // ⇒ ±2000（只 1000 原生格）取不到极值，实测上界仅 0.087（取样窗口错，不是实现错）。
  // 用 ±16000 步长 137（约 27000 点）覆盖两个完整波长。
  for (let x = -16000; x <= 16000; x += 137) {
    for (let z = -16000; z <= 16000; z += 137) {
      const v = n(x * 0.25, 0, z * 0.25);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  assertTrue(hi <= 2.0, `continentalness 上界 ${hi.toFixed(3)} 必须 <= 2.0（MC 量级 ±1.6）`);
  assertTrue(lo >= -2.0, `continentalness 下界 ${lo.toFixed(3)} 必须 >= -2.0`);
  // 同时不能退化成近零（那会让样条全程命中中段，地形也是平的）
  // ⚠️ 带 xz_scale=0.25 时实测 [-0.807, 0.445]（采样窗口有限，取不到全域极值）；
  // 门限只拦「退化到近零」（那会让样条全程命中中段 ⇒ 地形一片平地）。
  assertTrue(hi > 0.4, `上界 ${hi.toFixed(3)} 必须 > 0.4（否则样条全程命中中段 ⇒ 平地）`);
  assertTrue(lo < -0.4, `下界 ${lo.toFixed(3)} 必须 < -0.4`);
});

test('et-noise: 大陆度必须是大陆尺度（lag 512 仍强相关）', () => {
  // 频率判据：continentalness 最低 octave 波长 2048 原生格 ×(1/0.25) = 8192 格。
  // ⇒ lag 512 应仍显著正相关。旧实现因振幅平方化把高频项放大，实测 lag512 ≈ -0.02。
  const n = makeNormalNoise(12345, -11, [1, 1, 2, 2, 2, 1, 1]);
  const S = 0.25;
  const corr = (lag) => {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, m = 0;
    for (let x = -3000; x <= 3000; x += 53) {
      for (let z = -3000; z <= 3000; z += 53) {
        const a = n(x * S, 0, z * S), b = n((x + lag) * S, 0, z * S);
        sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; m++;
      }
    }
    return (sab / m - (sa / m) * (sb / m))
      / Math.sqrt((saa / m - (sa / m) ** 2) * (sbb / m - (sb / m) ** 2));
  };
  const c512 = corr(512);
  assertTrue(c512 > 0.6, `lag512 自相关 ${c512.toFixed(4)} 必须 > 0.6（大陆尺度，实测 0.757）`);
});
