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
import { generateHeight, fillColumn, surfaceTypeOfBiome } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, SEA_Y } from '../voxel/constants.js';
import {
  NATIVE_BIOME_PARAMS, nativeBiomeOf, nativePatchAt, nativeHeightOf, isNativeBiome,
} from '../gen/native-biome.js';

const SEED = 12345;
// ⚠️ **三档，不是四档**：用户 2026-11-29 裁定删掉 native_mountain
// （原话「山地悬崖过于多了……我决定不保留山地地形了」）。
const NATIVE_NAMES = ['native_snowy', 'native_taiga', 'native_birch'];

test('native biome: 未被借地的格高度逐位不变（既有存档不得漂移）', () => {
  let checked = 0;
  for (let x = -400; x < 400; x += 3) {
    for (let z = -400; z < 400; z += 3) {
      // ⚠️ 筛「nativeBiomeOf 仍返回既有档」而不是光筛 getBiome：
      // 被借为 native_snowy / native_taiga 的格高度本就应该不等（它们有系数）。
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

test('native biome: 三档都出现且占比命中标定区间', () => {
  const hist = {};
  let total = 0;
  for (let x = -800; x < 800; x += 4) {
    for (let z = -800; z < 800; z += 4) {
      const b = nativeBiomeOf(x, z, SEED);
      hist[b] = (hist[b] || 0) + 1; total++;
    }
  }
  // 区间 = 实测值 ±20%（实测 taiga 5.5 / birch 4.1 / snowy 2.4）
  const bands = {
    native_taiga: [4, 7], native_birch: [3, 5], native_snowy: [1.5, 3.5],
  };
  for (const [name, [lo, hi]] of Object.entries(bands)) {
    const pct = (hist[name] || 0) / total * 100;
    assertTrue(pct >= lo && pct <= hi, `${name} 占比 ${pct.toFixed(1)}% 须在 [${lo},${hi}]`);
  }
});

test('native biome: 山地已整档删除（用户 2026-11-29 裁定）', () => {
  // ☠️ 判据必须是「一个格都不剩」而不是「占比变小」——
  // 调小 MTN_GAIN 只会把台地变矮，边缘悬崖仍在（实测山地内相邻高差>1 仅 1.8%，
  // 说明观感上的悬崖来自 +16 整体抬升与周边平原的台地边缘，不是山地内部碎坡）。
  assertTrue(!isNativeBiome('native_mountain'), 'native_mountain 不得再被判为 native biome');
  let found = 0;
  for (let x = -800; x < 800; x += 4) {
    for (let z = -800; z < 800; z += 4) {
      if (nativeBiomeOf(x, z, SEED) === 'native_mountain') found++;
    }
  }
  assertEqual(found, 0, `160000 取样里不得有任何山地格（实际 ${found}）`);
  // 山地删除后那些格必须回落到 getBiome 基底（PLAINS/FOREST），不是变成别的 native 档
  assertTrue(NATIVE_BIOME_PARAMS.MTN_GAIN === undefined, 'MTN_GAIN 死常量必须一并删除');
  assertTrue(NATIVE_BIOME_PARAMS.PATCH_LO === undefined, 'PATCH_LO 死常量必须一并删除');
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

// 原「山地抬升常量是 +16」用例已删 —— 山地整档取消（用户 2026-11-29），
// 常量本身也已删除，由上面「山地已整档删除」用例钉住。

// ---------------------------------------------------------------------------
// Task 2：高度分布 / 可走性 / 选址平整度门 / GEN 预算 / 地表映射
// ---------------------------------------------------------------------------

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

test('native biome: 高度分布命中标定（max=29、越界 0）', () => {
  let mn = Infinity, mx = -Infinity, over = 0, under = 0;
  for (let x = -400; x < 400; x += 2) {
    for (let z = -400; z < 400; z += 2) {
      const h = nativeHeightOf(x, z, SEED);
      if (h < mn) mn = h;
      if (h > mx) mx = h;
      if (h > WORLD_MAX_Y - 4) over++;
      if (h < WORLD_MIN_Y + 2) under++;
    }
  }
  // 重标基线（不是放宽容差）：山地删除后实测上限 **15**（原 29 = 山地 +16）。
  assertEqual(mx, 15, '山地删除后高度上限');
  assertEqual(mn, -15, '深度下限不变');
  assertEqual(over, 0, '不得超顶部可用带');
  assertEqual(under, 0, '不得穿底部');
});

test('native biome: 可走性（逐格落差 >1 占比在标定区间）', () => {
  let cliff = 0, pairs = 0;
  for (let x = -400; x < 400; x += 2) {
    for (let z = -400; z < 400; z += 2) {
      pairs++;
      if (Math.abs(nativeHeightOf(x + 1, z, SEED) - nativeHeightOf(x, z, SEED)) > 1) cliff++;
    }
  }
  const pct = cliff / pairs * 100;
  // 重标基线：山地删除后实测 **0.294%**（原 0.46% 含山地台地边缘）；区间 ±25%。
  // ⇒ 删山地确实让全局悬崖变少，与用户「悬崖过于多」的观感一致。
  assertTrue(pct >= 0.22 && pct <= 0.37, `落差 >1 占比 ${pct.toFixed(2)}% 须在 [0.22,0.37]`);
});

test('native biome: 选址平整度门不退化（house 12² span<=3）', () => {
  // 确定性取样（不用 Math.random，否则无法区分 flake 与真失败）
  let hit = 0;
  const SAMPLES = 600, HALF = 6;
  for (let i = 0; i < SAMPLES; i++) {
    const cx = ((i * 137) % 1600) - 800, cz = ((i * 311) % 1600) - 800;
    let min = Infinity, max = -Infinity, wet = false;
    for (let x = cx - HALF; x <= cx + HALF && !wet; x += 2) {
      for (let z = cz - HALF; z <= cz + HALF; z += 2) {
        const h = nativeHeightOf(x, z, SEED);
        if (h < SEA_Y) { wet = true; break; }
        if (h < min) min = h;
        if (h > max) max = h;
      }
    }
    if (!wet && max - min <= 3) hit++;
  }
  const pct = hit / SAMPLES * 100;
  // 重标基线：山地删除后实测 **46.83%**（原 45.8%）—— 台地消失后可建地变多。
  assertTrue(pct >= 45 && pct <= 49, `house 命中率 ${pct.toFixed(1)}% 须在 [45,49]`);
});

test('native biome: 三档地表映射均已登记', () => {
  assertEqual(surfaceTypeOfBiome('native_snowy'), 'snow_grass');
  assertEqual(surfaceTypeOfBiome('native_taiga'), 'grass');
  assertEqual(surfaceTypeOfBiome('native_birch'), 'grass');
});

test('native biome: fillColumn 已接入 native 判定（雪原地表真的出现）', () => {
  const reg = makeRegistry();
  const snowId = reg.idOf('snow_grass');
  let snowCells = 0;
  // 扫 40×40 列找雪原（实测占比 2.4%，400 列足够命中）
  for (let i = 0; i < 400 && snowCells === 0; i++) {
    const cx = (i * 7) % 40 - 20, cz = (i * 13) % 40 - 20;
    const col = new ChunkColumn(cx, cz);
    fillColumn(col, SEED, reg);
    for (let k = 0; k < col.blocks.length; k++) if (col.blocks[k] === snowId) snowCells++;
  }
  assertTrue(snowCells > 0, 'fillColumn 必须能生成 snow_grass 地表（否则 native 判定未接入）');
});

test('native biome: GEN 预算 p95 < 8ms（400 列 fillColumn+carveCaves）', () => {
  const reg = makeRegistry();
  const gen = (cx, cz) => {
    const c = new ChunkColumn(cx, cz);
    fillColumn(c, SEED, reg); carveCaves(c, SEED);
    return c;
  };
  gen(0, 0);
  const ts = [];
  for (let i = 0; i < 400; i++) {
    const t = performance.now();
    gen((i * 7) % 60 - 30, (i * 13) % 60 - 30);
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  const p95 = ts[Math.floor(ts.length * 0.95)];
  assertTrue(p95 < 8, `GEN p95=${p95.toFixed(3)}ms 必须 < 8ms`);
});
// ---------------------------------------------------------------------------
// Task 7：容量与 GEN 预算收尾门
// ---------------------------------------------------------------------------

test('native biome: 三通道 gpuVertexBytes < 600 MiB（不得触发离散扩容）', () => {
  // 与 render-world.js 的 CAPACITY + game.memoryStats 同公式（24B 顶点 + 4B 索引）
  // ⚠️ **v3.89 容量 ×3（纯性能，2026-12-11）**：三通道 active ×3，`avgVerts` 不动。**功能代码零改动**。
  const CAP = {
    opaque: { active: 5400, avgVerts: 1900 },
    cutout: { active: 1650, avgVerts: 3200 },
    transparent: { active: 720, avgVerts: 1000 },
  };
  let V = 0, I = 0;
  for (const c of Object.values(CAP)) {
    const mv = Math.ceil(c.active * c.avgVerts * 1.25);
    V += mv; I += mv * 1.5;
  }
  const mib = (V * 24 + I * 4) / 1048576;
  // 静态 581.50 MiB；cutout 一次 ×1.5 扩容会到 675.92 ⇒ 仍破 600（门禁对意外扩容的判别力保住了）
  assertTrue(mib < 600, `三通道 ${mib.toFixed(2)} MiB 必须 < 600（cutout 一次 ×1.5 扩容会到 675.92）`);
});

test('native biome: 新增方块未把 cutout 通道推过扩容线', () => {
  // 批次一的 20 项里 7 项走 cutout（torch/ladder/wheat/sapling×3/mushroom），13 项走 opaque。
  // ⚠️ snow_layer 走 opaque + opaque:false（照 chimney 手法），不吃 cutout 预算。
  // **2026-11-29 重标：+3 档云杉变体叶色（用户要求针叶颜色有变化）⇒ cutout 7→10**。
  // **2026-12-02 再重标：+3 飞地植被（fern/poppy/dandelion）⇒ 10→13**。
  // 这不是放宽：新植物确实必须走 cutout（否则 alphaTest=0 ⇒ 双片变不透光实心块）。
  // 叶量不涨由 test-vegetation 的「新造型叶量不涨」钉住（均值 67.8 < 现状 81）。
  const cutoutNew = BLOCKS.filter((b) => b.name.startsWith('native_') && b.cullMode === 'cutout');
  const opaqueNew = BLOCKS.filter((b) => b.name.startsWith('native_') && b.cullMode === 'opaque');
  assertEqual(cutoutNew.length, 13, 'cutout 新增 13 项（7 + 3 档云杉变体叶 + 3 飞地植被）');
  assertEqual(opaqueNew.length, 13, 'opaque 新增 13 项（12 box + snow_layer）');
  // cutout 峰值上限（真实 CAPACITY 派生）
  const cutMax = Math.ceil(1650 * 3200 * 1.25);
  assertEqual(cutMax, 6600000);
  // 既有实测峰值 842400（旧容量下 38.3%）；新植被最激进密度下实测 41.1% ⇒ 仍远低于 100%
  const projected = 842400 + 216 * 289;   // 216 顶点/列 × 289 列视域
  assertTrue(projected < cutMax,
    `cutout 投影峰值 ${projected} 必须 < ${cutMax}（否则触发 ×1.5 扩容破 600 MiB 门）`);
});
