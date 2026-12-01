// src/gen/et-noise.js — Epic-Terrain 口径的 Perlin 噪声原语（山地飞地 Task 1）
//
// 上游：~/ttt/mc/Epic-Terrain @ 08507bd（MIT）的 noise/*.json 参数表；
// 语义是 Minecraft 1.18+ 的 ImprovedNoise / PerlinNoise / NormalNoise，实现自写。
// Worker 同构层（红线 8/10）：**无 DOM、无 three、不自建 Worker、不 fetch**。
//
// ## ☠️ octave 索引序是载荷性的（调研期试错 4 次）
//
// MC 语义：octave **列表索引 j** 对应 noise level = `firstOctave + (len-1-j)`，
// 输入因子 = `2^level`（firstOctave 为负 ⇒ 低频），振幅因子 = `2^(len-1-j)`。
// ⇒ `amplitudes[0]` 是**最高频**，最后一项是最低频。
//
// 写反成 `firstOctave + j` 时值域是 [-0.04, 0.04]（差 30×）；
// 写反成 `2^-(fo+j)` 时是 [-5.95, 5.74]（差 5×）。
// **两者都会让 DF 样条全程走端点外插 ⇒ 地形是平板或尖刺，而落差/占比断言全绿。**
// ⇒ 唯一可靠标定判据 = 输出值域须覆盖样条断点区间（continentalness 是 [-1.2, 1.3]），
//    由 test-et-noise.js 的值域用例钉住。
//
// ## 缓存是性能载荷的
//
// `native-biome.js` 记过：permutation 在热路径重建会让 GEN p95 从 0.79ms 假涨到 2.645ms（+221%）。
// 故按 `seed|firstOctave|amplitudes` 缓存整个采样闭包。

const GRAD = Object.freeze([
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
  [1, 1, 0], [0, -1, 1], [-1, 1, 0], [0, -1, -1],
]);

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + t * (b - a);

/**
 * Java Random 的 48-bit LCG（MC 用它派生 permutation，必须逐位一致）。
 * @param {number} seed
 * @returns {{nextInt: (bound: number) => number, nextDouble: () => number, nextLong: () => bigint}}
 */
export function javaRandom(seed) {
  let s = (BigInt(seed) ^ 0x5deece66dn) & ((1n << 48n) - 1n);
  // ⚠️ **Java 的 next(bits) 是无符号右移 `>>>`**，结果非负。
  // 用 BigInt.asIntN（有符号）会让 next(31) 变负 ⇒ nextInt 返回负数、permutation 全错。
  // 已对 JDK 实测序列校验：Random(42) 前三个 nextInt() =
  //   -1170105035, 234785527, -1360544799（由 test-et-noise 钉住）。
  const next = (bits) => {
    s = (s * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
    return s >> BigInt(48 - bits);
  };
  return {
    nextInt: (bound) => {
      // 无参 = Java 的 nextInt()：直接取 next(32) 的有符号 32 位
      if (bound === undefined) return Number(BigInt.asIntN(32, next(32)));
      // power-of-2 分支：(int)((bound * (long)next(31)) >> 31)
      if ((bound & -bound) === bound) return Number(BigInt.asIntN(32, (BigInt(bound) * next(31)) >> 31n));
      for (;;) {
        const b = Number(next(31)), v = b % bound;
        if (b - v + (bound - 1) < 0x7fffffff) return v;
      }
    },
    // nextDouble = ((next(26) << 27) + next(27)) * 2^-53
    // ⚠️ 用 BigInt 左移：JS 的 `next(26)*134217728` 会超 2^53 丢精度
    nextDouble: () => Number((next(26) << 27n) + next(27)) / 9007199254740992,
    nextLong: () => BigInt.asIntN(64, (next(32) << 32n) + next(32)),
  };
}

/** 单个 octave 的 ImprovedNoise（梯度点积 + 五次 fade 插值）。 */
function makeImproved(seed) {
  const r = javaRandom(seed);
  const p = new Uint8Array(512);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0; i < 256; i++) {
    const j = r.nextInt(256 - i) + i;
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const xo = r.nextDouble() * 256, yo = r.nextDouble() * 256, zo = r.nextDouble() * 256;
  return (x, y, z) => {
    const dx = x + xo, dy = y + yo, dz = z + zo;
    let X = Math.floor(dx), Y = Math.floor(dy), Z = Math.floor(dz);
    const fx = dx - X, fy = dy - Y, fz = dz - Z;
    X &= 255; Y &= 255; Z &= 255;
    const u = fade(fx), v = fade(fy), w = fade(fz);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    const g = (h, ax, ay, az) => { const q = GRAD[h & 15]; return q[0] * ax + q[1] * ay + q[2] * az; };
    return lerp(
      lerp(lerp(g(p[AA], fx, fy, fz), g(p[BA], fx - 1, fy, fz), u),
           lerp(g(p[AB], fx, fy - 1, fz), g(p[BB], fx - 1, fy - 1, fz), u), v),
      lerp(lerp(g(p[AA + 1], fx, fy, fz - 1), g(p[BA + 1], fx - 1, fy, fz - 1), u),
           lerp(g(p[AB + 1], fx, fy - 1, fz - 1), g(p[BB + 1], fx - 1, fy - 1, fz - 1), u), v), w);
  };
}

/** 一套 PerlinNoise 的 octave 表。索引序见文件头。 */
function makePerlinSet(seed, firstOctave, amplitudes) {
  const r = javaRandom(seed);
  const len = amplitudes.length;
  const built = new Map();
  // ⚠️ MC 的非 legacy 分支用 forkPositional().fromHashOf("octave_"+level) 派生，
  // 与本仓的 nextLong 序列不同 —— 本仓不追求与 MC **逐位**一致（只要形态口径一致）。
  // 从 len-1 往 0 建：每个 octave 都消耗一次 nextLong（即使 amplitude=0 也消耗）。
  for (let i = len - 1; i >= 0; i--) {
    const n = makeImproved(Number(BigInt.asIntN(64, r.nextLong())));
    if (amplitudes[i] !== 0) built.set(i, n);
  }
  const lowestFreqValueFactor = Math.pow(2, len - 1) / (Math.pow(2, len) - 1);
  const octs = [];
  // ☠️☠️ **索引序按 MC PerlinNoise.getValue 逐字对齐**（2026-12-01 用户实玩截图抓出）。
  // 权威源码（PerlinNoise.java，已逐行核对）：
  //   d1 = lowestFreqInputFactor = 2^firstOctave;  d2 = lowestFreqValueFactor;
  //   for (i = 0; i < len; i++) {
  //     d0 += amplitudes[i] * noise_i(x*d1, y*d1, z*d1) * d2;
  //     d1 *= 2;  d2 /= 2;
  //   }
  // ⇒ 索引 i 的输入因子 = 2^(firstOctave+i)（**升序**），权重 = amp_i × lvf / 2^i。
  //
  // 旧实现写成 `level = firstOctave + (len-1-j)` + `outF = lvf × 2^(len-1-j)`，
  // 把「大振幅配低频」错成了「大振幅配高频」，且权重多乘一次 2 的幂
  // ⇒ continentalness 实测值域 ±7.21（MC 量级应 ±1.6）、lag512 自相关 −0.02（应 >0.9）。
  // 后果是**静默的**：值域超出样条断点区间 [-1.2,1.3] ⇒ 绝大多数格走端点线性外插
  // ⇒ 地形是「平顶台地 + 垂直条纹墙」，相邻格差 max 119 格、24.7% 完全平坦。
  // ⚠️ 旧用例「lag64 自相关 < 0.35」是**错判据**（它把错误实现钉成了正确），已按源码改。
  for (let j = 0; j < len; j++) {
    if (amplitudes[j] === 0) continue;
    octs.push({
      n: built.get(j),
      inF: Math.pow(2, firstOctave + j),
      outF: lowestFreqValueFactor / Math.pow(2, j),
      amp: amplitudes[j],
    });
  }
  return octs;
}

function samplePerlin(octs, x, y, z) {
  let s = 0;
  for (const o of octs) s += o.amp * o.outF * o.n(x * o.inF, y * o.inF, z * o.inF);
  return s;
}

/** NormalNoise 第一套的输入偏移因子（MC 常量，去两套相关性）。 */
const INPUT_FACTOR = 1.0181486317141026;

const _cache = new Map();

/**
 * NormalNoise = 两套 PerlinNoise（seed, seed+1），第一套输入 ×INPUT_FACTOR，
 * 输出 ×valueFactor ⇒ 量级 ±1，与 DF 样条断点区间匹配。
 *
 * ☠️☠️ **valueFactor 不是 1/(6×meanAbs)**（2026-12-01 修正，三源交叉核对）。
 * MC 真实公式（NormalNoise.java 的 expectedDeviation / createAmplitude）：
 *   minIdx / maxIdx = amplitudes 中**非零项**的最小 / 最大**索引**
 *   expectedDeviation(span) = 0.1 × (1 + 1/(span + 1))
 *   valueFactor = (1/6) / expectedDeviation(maxIdx − minIdx)
 * 出处：PerlinNoise.java 逐字源码 + tungsten_mc_compile/noise.rs + CoreSwap/noise.h
 * （后两者都写 `0.16666666666666666 / createAmplitude(k - j)`，与上式等价）。
 *
 * 旧写法用 meanAbs ⇒ continentalness 归一偏小 ~6.4 倍（实测值域 ±0.045，应 ±0.29）
 * ⇒ 样条全程命中中段 ⇒ 地形又是一片平地。**两种错法都静默**，故用例同时钉上下界。
 *
 * ⚠️ **按 seed 缓存**：热路径重建会让 GEN p95 假涨 221%（native-biome.js 实测）。
 * @param {number} seed
 * @param {number} firstOctave
 * @param {number[]} amplitudes
 * @returns {(x: number, y: number, z: number) => number}
 */
export function makeNormalNoise(seed, firstOctave, amplitudes) {
  const key = `${seed}|${firstOctave}|${amplitudes.join(',')}`;
  const hit = _cache.get(key);
  if (hit) return hit;
  const a = makePerlinSet(seed, firstOctave, amplitudes);
  const b = makePerlinSet(seed + 1, firstOctave, amplitudes);
  // 非零项的索引跨度（不是 len！中间或两端的 0 不计入）
  let minIdx = Infinity, maxIdx = -Infinity;
  for (let i = 0; i < amplitudes.length; i++) {
    if (amplitudes[i] !== 0) { if (i < minIdx) minIdx = i; if (i > maxIdx) maxIdx = i; }
  }
  const span = maxIdx >= minIdx ? maxIdx - minIdx : 0;
  const expectedDeviation = 0.1 * (1 + 1 / (span + 1));
  const norm = (1 / 6) / expectedDeviation;
  const fn = (x, y, z) => (
    samplePerlin(a, x * INPUT_FACTOR, y * INPUT_FACTOR, z * INPUT_FACTOR)
    + samplePerlin(b, x, y, z)
  ) * norm;
  _cache.set(key, fn);
  return fn;
}