// src/tests/test-native-biome.js — native_ biome 斑块场与后置细分（批次一 Task 1/2/7）
//
// 判据选型的实测教训（本轮调研踩了 4 次才落对）：
//   「边界漂移」「对角自相关」「双向自相关」「等值线残差」四种判据**全部零判别力** ——
//   现状 sin/cos 场在它们下与真斑块读数重叠。唯一干净的是**混合差分 ∂²f/∂x∂z**：
//   可分离函数（f(x,z)=g(x)+h(z)）恒为 0，这是数学定义、无阈值可调。
//   本仓 noise() = 2sin(x·s)+2cos(z·s) 严格可分离 ⇒ 任何 scale 组合都产不出斑块。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { getBiome } from '../gen/noise.js';
import { generateHeight } from '../gen/terrain.js';
import {
  NATIVE_BIOME_PARAMS, nativeBiomeOf, nativePatchAt, nativeHeightOf, isNativeBiome,
} from '../gen/native-biome.js';

const SEED = 12345;
const NATIVE_NAMES = ['native_snowy', 'native_taiga', 'native_birch', 'native_mountain'];

test('native biome: 未被借地的格高度逐位不变（既有存档不得漂移）', () => {
  let checked = 0;
  for (let x = -400; x < 400; x += 3) {
    for (let z = -400; z < 400; z += 3) {
      // ⚠️ 筛「nativeBiomeOf 仍返回既有档」而不是光筛 getBiome：
      // Task 2 接入高度后，PLAINS 里被借为 native_mountain 的格本就应该不等。
      if (nativeBiomeOf(x, z, SEED) !== getBiome(x, z, SEED)) continue;
      assertEqual(nativeHeightOf(x, z, SEED), generateHeight(x, z, SEED),
        `未借地格 (${x},${z}) 高度必须逐位不变`);
      checked++;
    }
  }
  assertTrue(checked > 10000, `样本量足够（实际 ${checked}）`);
});

test('native biome: 斑块场 x/z 真耦合（混合差分非 0，不是直线条带）', () => {
  let sum = 0, n = 0, max = 0;
  for (let x = -400; x < 400; x += 17) {
    for (let z = -400; z < 400; z += 17) {
      const v = nativePatchAt(x + 1, z + 1, SEED) - nativePatchAt(x + 1, z, SEED)
              - nativePatchAt(x, z + 1, SEED) + nativePatchAt(x, z, SEED);
      const a = Math.abs(v);
      sum += a; if (a > max) max = a; n++;
    }
  }
  const meanAbs = sum / n;
  // 实测：真 Perlin fbm3 = 1.176e-4；sin/cos 基底恒 0
  assertTrue(meanAbs > 1e-5, `混合差分 meanAbs=${meanAbs} 必须 > 1e-5（可分离场恒 0）`);
  assertTrue(max > 1e-4, `混合差分 maxAbs=${max} 必须 > 1e-4`);
});

test('native biome: DESERT / SWAMP 完全不让地（保留 100%）', () => {
  for (const keep of ['DESERT', 'SWAMP']) {
    let was = 0;
    for (let x = -600; x < 600; x += 5) {
      for (let z = -600; z < 600; z += 5) {
        if (getBiome(x, z, SEED) !== keep) continue;
        was++;
        assertEqual(nativeBiomeOf(x, z, SEED), keep, `${keep} 格 (${x},${z}) 不得被借走`);
      }
    }
    assertTrue(was > 500, `${keep} 样本量足够（实际 ${was}）`);
  }
});

test('native biome: 四档都出现且占比命中标定区间', () => {
  const hist = {};
  let total = 0;
  for (let x = -800; x < 800; x += 4) {
    for (let z = -800; z < 800; z += 4) {
      const b = nativeBiomeOf(x, z, SEED);
      hist[b] = (hist[b] || 0) + 1; total++;
    }
  }
  // 区间 = 实测值 ±20%（实测 mountain 9.2 / taiga 5.5 / birch 4.1 / snowy 2.4）
  const bands = {
    native_mountain: [7, 11], native_taiga: [4, 7], native_birch: [3, 5], native_snowy: [1.5, 3.5],
  };
  for (const [name, [lo, hi]] of Object.entries(bands)) {
    const pct = (hist[name] || 0) / total * 100;
    assertTrue(pct >= lo && pct <= hi, `${name} 占比 ${pct.toFixed(1)}% 须在 [${lo},${hi}]`);
  }
});

test('native biome: isNativeBiome 与命名前缀一致', () => {
  for (const n of NATIVE_NAMES) assertTrue(isNativeBiome(n), `${n} 应判为 native`);
  for (const n of ['PLAINS', 'FOREST', 'DESERT', 'AZALEA', 'SWAMP', 'CITY']) {
    assertTrue(!isNativeBiome(n), `${n} 不应判为 native`);
  }
});

test('native biome: 确定性（同 seed 同坐标逐位相同，红线 2）', () => {
  for (let i = 0; i < 200; i++) {
    const x = (i * 37) % 900 - 450, z = (i * 53) % 900 - 450;
    assertEqual(nativeBiomeOf(x, z, SEED), nativeBiomeOf(x, z, SEED));
    assertEqual(nativePatchAt(x, z, SEED), nativePatchAt(x, z, SEED));
    assertEqual(nativeHeightOf(x, z, SEED), nativeHeightOf(x, z, SEED));
  }
});

test('native biome: 山地抬升常量是 +16（用户裁决，不是 +30）', () => {
  assertEqual(NATIVE_BIOME_PARAMS.MTN_GAIN, 16);
});