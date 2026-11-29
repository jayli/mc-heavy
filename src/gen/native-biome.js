// src/gen/native-biome.js — 4 个 native_ biome 的斑块场与后置细分（批次一）
//
// 上游：~/ttt/mc/Minecraft-by-fable-5（MineJS，MIT）的 biome 语义；实现完全自写。
// Worker 同构层（红线 8）：**无 DOM、无 three、不自建 Worker**。
//
// ## 为什么必须换噪声基底（本轮调研最重要的实测结论）
//
// 本仓 `gen/noise.js` 的 `noise(x,z) = 2sin((x+seed)·s) + 2cos((z+seed)·s)`
// **x/z 完全可分离** ⇒ 等值线是垂直于坐标轴的**直线条带**，不是自然斑块。
// 实测（沿 x 轴）：biome 在 **1257 格严格周期重复，100.0% 逐位匹配**。
//
// 判别性判据 = **混合差分 ∂²f/∂x∂z**（可分离函数恒 0，数学定义、无阈值可调）：
//   · 现状单场            meanAbs = 0
//   · 两个不同 scale 相加  meanAbs = 0      ← 仍可分离，换参数没用
//   · 域扭曲 warp40/90    meanAbs ≈ 6e-6   ← warp 场自身也可分离，耦合被压到浮点噪声级
//   · **真 Perlin fbm3    meanAbs = 1.2e-4** ← 梯度点积产生真 x/z 耦合
// ⇒ 想要斑块必须用梯度噪声，调 sin/cos 的参数是徒劳。
//
// ## 为什么是「后置细分」而不是重写 getBiome
//
// `generateHeight` 被 21 个 src 模块 + 18 个 Playwright spec 消费（选址/干燥判据/落地/
// 撒布/小地图），且存档 edits diff 是相对旧地形算的。改既有档的高度会让所有既有建筑
// 悬空或埋进土里。故本模块**只在既有 getBiome 结果之上借地**：
//   · DESERT / SWAMP **完全不让地**（实测保留 100%）
//   · PLAINS / FOREST 让出约 1/3
//   · 未被借地的格 `nativeHeightOf` 与 `generateHeight` **逐位相等**
//
// ## 冻结常量的来源
//
// 阈值全部取自**实测分位**，不是挑一个好看的数：patch 场 3oct 值域 [-0.633, 0.637]，
// p5=-0.309 / p95=0.299 ⇒ HI=0.16 命中 19.5%、LO=-0.20 命中 15.1%。
// ⚠️ 第一版曾把阈值取在 ±2.x（照 sin/cos 的 ±4 值域），结果 snowy/taiga 占比恒 0 ——
// 「断言描述想象中的世界」那条坑。**改阈值前先打印实际分布**。
import { getBiome, noise } from './noise.js';
import { TERRAIN_HEIGHT_PARAMS } from './terrain-params.js';

// ⚠️ **不得 import terrain.js**：terrain.fillColumn 要读本模块的 nativeBiomeOf /
// nativeHeightOf，反向 import 会成环（ESM 循环下 TERRAIN_HEIGHT_PARAMS 可能拿到
// undefined，形态是「高度全 NaN」而不是报错）。故参数表抽到 terrain-params.js，
// 两边都从那里读 —— 仍是单一权威（红线 1）。
// generateHeight 同理：本模块内联它的公式（与 terrain.generateHeightForBiome 逐字相同，
// 由 test-native-biome 的「未借地格高度逐位不变」断言钉住）。

/** native_ biome 的标定常量（唯一权威，禁止在第二处写字面量） */
export const NATIVE_BIOME_PARAMS = Object.freeze({
  /** 斑块场基频（3 octave fbm） */
  PATCH_SCALE: 0.0055,
  /** 变体种类场基频（2 octave fbm，与 patch 去相关） */
  KIND_SCALE: 0.0031,
  /** 高于此值 → 升级为 snowy/taiga/birch（实测命中 19.5%） */
  PATCH_HI: 0.16,
  /** 低于此值 → 升级为 mountain（实测命中 15.1%） */
  PATCH_LO: -0.20,
  /** kind 低于此值 → snowy */
  KIND_SNOW: -0.14,
  /** kind 低于此值（且不低于 KIND_SNOW）→ taiga，否则 birch */
  KIND_TAIGA: 0.06,
  /** 山地抬升上限（格）。**用户 2026-11-29 裁决 +16**，不是 +30 */
  MTN_GAIN: 16,
  /** 山地抬升的斜坡宽度（patch 值域），让山脚渐变而非断崖 */
  MTN_RAMP: 0.18,
  /** 雪原高度系数（略压平） */
  SNOW_FACTOR: 0.94,
  /** 针叶林高度系数与偏移（略抬） */
  TAIGA_FACTOR: 1.06,
  TAIGA_OFFSET: 1,
  /** patch 场的 seed 盐 */
  PATCH_SALT: 0x5a17,
  /** kind 场的 seed 盐 */
  KIND_SALT: 0x2c93,
});

const NATIVE_SET = new Set(['native_snowy', 'native_taiga', 'native_birch', 'native_mountain']);

/** 是否 native_ biome（消费方判前缀的唯一出口） */
export function isNativeBiome(biome) {
  return NATIVE_SET.has(biome);
}

// ---------------------------------------------------------------------------
// 梯度噪声（Perlin 2D）
// ---------------------------------------------------------------------------

const GRAD2 = Object.freeze([
  [1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1],
]);

function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }

/**
 * seed 派生的 permutation 表 + 采样闭包。
 * 随机源用 LCG（与 `caves.js` 的 rooms 同手法），保证同 seed 逐位可复现（红线 2）。
 */
function makePerlin(seed) {
  const perm = new Uint8Array(256);
  for (let i = 0; i < 256; i++) perm[i] = i;
  let s = (seed | 0) || 1;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
  }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];

  return (x, y) => {
    const fx = Math.floor(x), fy = Math.floor(y);
    const X = fx & 255, Y = fy & 255;
    const dx = x - fx, dy = y - fy;
    const u = fade(dx), v = fade(dy);
    const A = p[X] + Y, B = p[X + 1] + Y;
    const g = (h, ax, ay) => { const q = GRAD2[h & 7]; return q[0] * ax + q[1] * ay; };
    const n00 = g(p[A], dx, dy), n10 = g(p[B], dx - 1, dy);
    const n01 = g(p[A + 1], dx, dy - 1), n11 = g(p[B + 1], dx - 1, dy - 1);
    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return nx0 + (nx1 - nx0) * v;
  };
}

/**
 * ⚠️ **permutation 必须按 seed 缓存**，不得在每次调用里重建。
 * 实测：热路径重建会让 GEN p95 从 0.79ms **假涨到 2.645ms**（+221%），
 * 而单次函数成本只 +168% —— 那是测量伪象，不是真开销。
 */
const _noiseCache = new Map();
function noisesFor(seed) {
  let n = _noiseCache.get(seed);
  if (!n) {
    const P = NATIVE_BIOME_PARAMS;
    n = { patch: makePerlin(seed ^ P.PATCH_SALT), kind: makePerlin(seed ^ P.KIND_SALT) };
    _noiseCache.set(seed, n);
  }
  return n;
}

/** fbm：振幅 ×0.5 / 频率 ×2，**除以振幅总和归一化**（值域约 ±0.65） */
function fbm(nf, x, z, oct, scale) {
  let sum = 0, amp = 1, freq = scale, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += nf(x * freq, z * freq) * amp;
    norm += amp; amp *= 0.5; freq *= 2;
  }
  return sum / norm;
}

/** 斑块场原始值（「是否升级」）。导出供测试算混合差分、供高度斜坡共用。 */
export function nativePatchAt(x, z, seed) {
  const P = NATIVE_BIOME_PARAMS;
  return fbm(noisesFor(seed).patch, x, z, 3, P.PATCH_SCALE);
}

/** 变体种类场（「升级成哪一种」），与 patch 去相关 */
function kindAt(x, z, seed) {
  const P = NATIVE_BIOME_PARAMS;
  return fbm(noisesFor(seed).kind, x, z, 2, P.KIND_SCALE);
}

// ---------------------------------------------------------------------------
// 后置细分
// ---------------------------------------------------------------------------

/**
 * native_ biome 判定 —— **既有 getBiome 之上借地**，既有判定本体一行不改。
 * @returns {'PLAINS'|'FOREST'|'DESERT'|'AZALEA'|'SWAMP'|'native_snowy'|'native_taiga'|'native_birch'|'native_mountain'}
 */
export function nativeBiomeOf(x, z, seed) {
  const base = getBiome(x, z, seed);
  const P = NATIVE_BIOME_PARAMS;
  if (base === 'PLAINS' || base === 'FOREST') {
    const p = nativePatchAt(x, z, seed);
    if (p > P.PATCH_HI) {
      const k = kindAt(x, z, seed);
      if (k < P.KIND_SNOW) return 'native_snowy';
      if (k < P.KIND_TAIGA) return 'native_taiga';
      return 'native_birch';
    }
    if (p < P.PATCH_LO) return 'native_mountain';
    return base;
  }
  if (base === 'AZALEA') {
    const p = nativePatchAt(x, z, seed);
    if (p > P.PATCH_HI && kindAt(x, z, seed) < P.KIND_TAIGA) return 'native_taiga';
    return base;
  }
  // DESERT / SWAMP 完全不让地（保住既有沙漠/沼泽内容与它们的结构选址）
  return base;
}

/**
 * native_ 高度 —— 未被借地的格**逐位返回 generateHeight**（既有存档不漂移）。
 * ⚠️ `generateHeight` 与 `generateHeightForBiome` 本体不得改动：它们是 39 个消费方的入口。
 */
export function nativeHeightOf(x, z, seed) {
  const biome = nativeBiomeOf(x, z, seed);
  const base = getBiome(x, z, seed);
  const T = TERRAIN_HEIGHT_PARAMS;
  // 基底：与 terrain.generateHeightForBiome 逐字相同的公式（内联而非 import，避开循环）。
  // 未借地的格直接返回它 ⇒ 与 generateHeight 逐位相等（既有存档不漂移）。
  let h = Math.floor(noise(x, z, seed, T.COARSE_SCALE) + noise(x, z, seed, T.FINE_SCALE) * T.FINE_WEIGHT);
  if (base === 'DESERT') h = Math.floor(h * T.DESERT_FACTOR + T.DESERT_OFFSET);
  if (base === 'SWAMP') h = Math.floor(h * T.SWAMP_FACTOR + T.SWAMP_OFFSET);
  if (base === 'CITY') h = Math.floor(h * T.CITY_FACTOR + T.CITY_OFFSET);
  if (!isNativeBiome(biome)) return h;
  const P = NATIVE_BIOME_PARAMS;
  if (biome === 'native_mountain') {
    const ramp = Math.min(1, Math.max(0, (P.PATCH_LO - nativePatchAt(x, z, seed)) / P.MTN_RAMP));
    return Math.floor(h + ramp * P.MTN_GAIN);
  }
  if (biome === 'native_snowy') return Math.floor(h * P.SNOW_FACTOR);
  if (biome === 'native_taiga') return Math.floor(h * P.TAIGA_FACTOR + P.TAIGA_OFFSET);
  return h;   // native_birch：高度沿用既有档
}