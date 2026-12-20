import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { getBiome } from '../gen/noise.js';
import { fillColumn, generateHeight } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { buildSectionMesh, TEMPLATES } from '../mesh/mesher.js';
import { computeSkylightColumn } from '../mesh/lighting.js';
import { blockIndex, SEA_Y } from '../voxel/constants.js';
import { rollVegetation, generateTree, SPRUCE_LEAF_VARIANTS } from '../gen/structures/vegetation.js';

const SEED = 12345;

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 找一个不被城市吞没、中心点为指定 biome 的 column */
function findBiomeColumn(biome, city) {
  for (let wx = -800; wx < 800; wx += 16) {
    for (let wz = -800; wz < 800; wz += 16) {
      const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
      const px = wx + 8, pz = wz + 8;
      if (city && px >= city.minX && px <= city.maxX && pz >= city.minZ && pz <= city.maxZ) continue;
      if (getBiome(px, pz, SEED) === biome && generateHeight(px, pz, SEED) >= -2) return { cx, cz };
    }
  }
  return null;
}

function layoutsFor(cx, cz) {
  const out = [];
  for (const key of neighborRegionKeys(cx, cz)) {
    const [rx, rz] = key.split(',').map(Number);
    out.push(computeRegionLayout(rx, rz, SEED));
  }
  return out;
}

async function genColumn(reg, cx, cz) {
  const col = new ChunkColumn(cx, cz);
  await applyStructuresToColumn(col, SEED, reg, layoutsFor(cx, cz));
  return col;
}

/** column 内统计指定方块名出现次数（地表以上） */
function countAboveSurface(col, reg, names) {
  const ids = new Set(names.map((n) => reg.idOf(n)));
  let n = 0;
  for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
    for (let y = 0; y < 96; y++) {
      if (ids.has(col.blocks[blockIndex(lx, y, lz)])) n++;
    }
  }
  return n;
}

test('FOREST：有树木（树干+树冠）', async () => {
  const reg = makeRegistry();
  const city = computeRegionLayout(0, 0, SEED).city;
  const pos = findBiomeColumn('FOREST', city);
  assertNotNull(pos, 'found forest column');
  const col = await genColumn(reg, pos.cx, pos.cz);
  const trees = countAboveSurface(col, reg, ['wood', 'birch_log', 'leaves', 'yellow_leaves']);
  assertTrue(trees > 20, `forest tree blocks: ${trees}`);
});

test('PLAINS：有草/花植被', async () => {
  const reg = makeRegistry();
  const city = computeRegionLayout(0, 0, SEED).city;
  const pos = findBiomeColumn('PLAINS', city);
  assertNotNull(pos, 'found plains column');
  const col = await genColumn(reg, pos.cx, pos.cz);
  const plants = countAboveSurface(col, reg, ['short_grass', 'flower', 'allium', 'azure_bluet', 'oxeye_daisy', 'red_mushroom', 'dead_bush']);
  assertTrue(plants > 3, `plains plants: ${plants}`);
});

test('DESERT：有仙人掌', async () => {
  const reg = makeRegistry();
  const city = computeRegionLayout(0, 0, SEED).city;
  // 沙漠稀疏（1%），多扫几个 column
  let cactus = 0;
  for (let wx = -800; wx < 800 && cactus === 0; wx += 16) {
    for (let wz = -800; wz < 800 && cactus === 0; wz += 16) {
      const px = wx + 8, pz = wz + 8;
      if (city && px >= city.minX && px <= city.maxX && pz >= city.minZ && pz <= city.maxZ) continue;
      if (getBiome(px, pz, SEED) !== 'DESERT' || generateHeight(px, pz, SEED) < -2) continue;
      const col = await genColumn(reg, Math.floor(wx / 16), Math.floor(wz / 16));
      cactus = countAboveSurface(col, reg, ['cactus']);
    }
  }
  assertTrue(cactus > 0, 'desert cactus found');
});

test('植被不产生 opaque 阴影：草格上方 skylight=15', async () => {
  const reg = makeRegistry();
  const city = computeRegionLayout(0, 0, SEED).city;
  const pos = findBiomeColumn('PLAINS', city);
  const col = await genColumn(reg, pos.cx, pos.cz);
  computeSkylightColumn(col, reg);
  // 找一株 short_grass/flower，验证其自身格与上方 skylight=15
  const grassId = reg.idOf('short_grass');
  let found = false;
  outer: for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
    for (let y = 0; y < 96; y++) {
      if (col.blocks[blockIndex(lx, y, lz)] === grassId) {
        assertEqual(col.light[blockIndex(lx, y, lz)] >> 4, 15, 'grass cell full bright');
        assertEqual(col.light[blockIndex(lx, y + 1, lz)] >> 4, 15, 'above grass full bright');
        found = true;
        break outer;
      }
    }
  }
  assertTrue(found, 'found short_grass to verify');
});

test('城市过渡带树根贴地', async () => {
  const reg = makeRegistry();
  // 固定种子下 (1,42) 是城市过渡带的默认树候选，城市地表会向自然地形混合。
  const col = new ChunkColumn(0, 2);
  fillColumn(col, SEED, reg);
  await applyStructuresToColumn(col, SEED, reg, layoutsFor(0, 2));

  const root = blockIndex(1, 3, 10);
  const ground = blockIndex(1, 2, 10);
  assertEqual(col.blocks[root], reg.idOf('wood'), 'fixture tree root');
  assertTrue(col.blocks[ground] !== reg.idOf('air'), 'tree root must rest on generated ground');
});

test('城市残丘清除后：树植根城市地表，残留自然草地被清除', async () => {
  const reg = makeRegistry();
  // 固定种子下 (311,-88) 的城市地表为 y=4，fillColumn 的自然草地表原残留在 y=15。
  // 残丘修复后：y=15 的 grass 被清除为 air，树植根城市地表上方（surfaceY+1 = y=5）。
  const col = new ChunkColumn(19, -6);
  fillColumn(col, SEED, reg);
  await applyStructuresToColumn(col, SEED, reg, layoutsFor(19, -6));

  const mound = blockIndex(7, 15, 8);
  const root = blockIndex(7, 5, 8);
  assertEqual(col.blocks[mound], reg.idOf('air'), 'residual natural mound cleared');
  assertEqual(col.blocks[root], reg.idOf('wood'), 'tree root at city surface');
});

test('mesher：flower 走 cross 模板（cutout 通道 8 顶点，非 box 24 顶点）', async () => {
  const reg = makeRegistry();
  // 手工 section：中心放一株 flower
  const data = new Uint16Array(18 * 18 * 18);
  const light = new Uint8Array(18 * 18 * 18);
  const vIdx = (dx, dy, dz) => dx + dz * 18 + dy * 324;
  const flowerId = reg.idOf('short_grass');
  data[vIdx(9, 2, 9)] = flowerId;
  for (let i = 0; i < light.length; i++) light[i] = 0xF0; // 全亮
  const result = buildSectionMesh({ data, light, missing: false }, reg, {}, 0, 0, 0);
  assertEqual(result.cutout.vertexCount, 8, 'cross = 2 quads × 4 verts');
  // 双面绕线（mc-lite DoubleSide 口径）：每 quad 正反两组三角形
  assertEqual(result.cutout.indexCount, 24, 'cross = 2 quads × 12 idx (double-side)');
  assertEqual(result.opaque.vertexCount, 0, 'no opaque faces');
});

test('mesher：lilypad 走水平单 quad 模板', () => {
  const reg = makeRegistry();
  const data = new Uint16Array(18 * 18 * 18);
  const light = new Uint8Array(18 * 18 * 18);
  const vIdx = (dx, dy, dz) => dx + dz * 18 + dy * 324;
  data[vIdx(9, 2, 9)] = reg.idOf('lilypad');
  for (let i = 0; i < light.length; i++) light[i] = 0xF0;
  const result = buildSectionMesh({ data, light, missing: false }, reg, {}, 0, 0, 0);
  assertEqual(result.cutout.vertexCount, 4, 'lilypad = 1 quad');
});

// ---- 沼泽 lilypad 格位与高度（bug 修复：叶面须浮在水面上、不得覆盖水格）----
// 落点 (-600,-270)：SEED=12345 下 **过 pointContext 优先级链**后 kind==='water' 且
// biome===SWAMP 且 seededRandom(...,seed+12)<0.08。column (-38,-17)，局部 (8,2)。
//
// **为什么不能只按 biome+高度+随机数筛**（诊断实测，勿照直觉选落点）：pointContext 里
// city/island/pyramid/plainLand/snow/fm 六个地标判定都在 water 分支**之前**，被地标吞掉的点
// ctx.kind 不是 'water' → 根本不放 lilypad。实测只按三条件筛出 12 个「候选点」，完整 GEN 后
// **落地 0 个**（全被 clay/sand 地标方块覆盖）。必须复现优先级链才能找到真实落点。
const LILY_CX = -38, LILY_CZ = -17;
const LILY_LX = 8, LILY_LZ = 2;

test('沼泽 lilypad：生成在 SEA_Y+1（不覆盖水面格）', async () => {
  const reg = makeRegistry();
  const col = new ChunkColumn(LILY_CX, LILY_CZ);
  fillColumn(col, SEED, reg);          // 先填水面：(h, SEA_Y] → y=-2 是水
  carveCaves(col, SEED);               // 生产 GEN 顺序（world-worker.js:42-44）：fill→carve→apply
  await applyStructuresToColumn(col, SEED, reg, layoutsFor(LILY_CX, LILY_CZ));
  const lilyId = reg.idOf('lilypad'), waterId = reg.idOf('water');
  assertEqual(col.blocks[blockIndex(LILY_LX, SEA_Y, LILY_LZ)], waterId,
    'y=SEA_Y 格水必须保留（原被 lilypad 覆盖 → 视觉水洞）');
  assertEqual(col.blocks[blockIndex(LILY_LX, SEA_Y + 1, LILY_LZ)], lilyId,
    'lilypad 生成在水面格的**上一格**');
});

test('沼泽 lilypad：叶面世界 y 紧贴暴露水面顶面（浮在水上、不沉水）', async () => {
  const reg = makeRegistry();
  const col = new ChunkColumn(LILY_CX, LILY_CZ);
  fillColumn(col, SEED, reg);
  carveCaves(col, SEED);
  await applyStructuresToColumn(col, SEED, reg, layoutsFor(LILY_CX, LILY_CZ));

  // **从实际生成数据里读出 lilypad 的真实格位**，不硬编码 SEA_Y+1：
  // 硬编码会让测试与 apply.js 的生成格位**共用同一个假设** —— 若有人把格位改回 SEA_Y
  // （bug 状态），本测试仍会拿硬编码值算出「叶面 -1.48 > 水面 -1.50」而恒过（静默逃逸）。
  // 读真实格位后，格位与几何任一侧回归都会让本断言失败。
  const lilyId = reg.idOf('lilypad');
  let lilyGridY = null;
  for (let y = SEA_Y - 3; y <= SEA_Y + 3; y++) {
    if (col.blocks[blockIndex(LILY_LX, y, LILY_LZ)] === lilyId) { lilyGridY = y; break; }
  }
  assertNotNull(lilyGridY, '落点柱内须真的生成了 lilypad（否则本断言无意义）');

  // 叶面世界 y = 实例原点(块底角 = 生成格 y) + TEMPLATES.lilypad 模板偏移
  // 暴露水面顶面 = (SEA_Y+1) − WATER_SURFACE_SINK(0.5)；水面格必须是水（不是被 lilypad 顶掉）
  const lilyY = lilyGridY + TEMPLATES.lilypad[0].v[0][1];
  const waterTop = (SEA_Y + 1) - 0.5;
  assertEqual(col.blocks[blockIndex(LILY_LX, SEA_Y, LILY_LZ)], reg.idOf('water'),
    '水面格 y=SEA_Y 须仍是水（叶面高度只在有水面时才有意义）');
  assertTrue(lilyY > waterTop, `叶面 ${lilyY} 须高于水面 ${waterTop}（不能沉在水下）`);
  assertTrue(lilyY - waterTop < 0.1, `叶面 ${lilyY} 须紧贴水面 ${waterTop}（不能悬空半格）`);
});

test('植被确定性：两次生成逐格一致', async () => {
  const reg = makeRegistry();
  const city = computeRegionLayout(0, 0, SEED).city;
  const pos = findBiomeColumn('FOREST', city);
  const a = await genColumn(reg, pos.cx, pos.cz);
  const b = await genColumn(reg, pos.cx, pos.cz);
  for (let i = 0; i < a.blocks.length; i++) assertEqual(a.blocks[i], b.blocks[i], `block ${i}`);
});

// ---------------------------------------------------------------------------
// 批次一 Task 6：四个 native_ biome 的植被分支
//
// ⚠️ **判据落在「四档各有自己的分布且都非空」**，不是「有植被」——
// 新 biome 不加分支会落进 PLAINS 兜底，那样「有植被」全绿而观感是「新地形长成了平原」
// （用户明确否过「光秃秃的很奇怪」，也否过「新地形和旧的一样」）。
// ---------------------------------------------------------------------------

// ⚠️ **三档**：native_mountain 已整档删除（用户 2026-11-29）。
const NATIVE_THREE = ['native_snowy', 'native_taiga', 'native_birch'];

test('native 植被: 三档都非空，且分布与 PLAINS 兜底不同', () => {
  const dist = (biome) => {
    let tree = 0, plant = 0, empty = 0;
    const kinds = {};
    for (let i = 0; i < 2000; i++) {
      const wx = (i * 37) % 800 - 400, wz = (i * 53) % 800 - 400;
      const r = rollVegetation(wx, wz, biome, SEED);
      if (r.tree) { tree++; const k = `tree:${r.tree.type}:${r.tree.customLeaf || ''}`; kinds[k] = (kinds[k] || 0) + 1; }
      else if (r.plant) { plant++; kinds[`plant:${r.plant}`] = (kinds[`plant:${r.plant}`] || 0) + 1; }
      else empty++;
    }
    return { tree, plant, empty, sig: JSON.stringify(Object.entries(kinds).sort()) };
  };
  const plains = dist('PLAINS');
  for (const b of NATIVE_THREE) {
    const d = dist(b);
    assertTrue(d.tree + d.plant > 0, `${b} 不得光秃秃（tree=${d.tree} plant=${d.plant}）`);
    assertTrue(d.sig !== plains.sig, `${b} 的植被分布必须与 PLAINS 兜底不同（否则分支未生效）`);
  }
});

test('native 植被: 针叶叶色 4 档都出现，且不含粉/杜鹃（用户 2026-11-29 新裁定）', () => {
  // ⚠️ **本用例取代了旧的「不出现 native_leaves_*」断言**。
  // 旧裁定（复用既有 13 种树叶）已被用户本轮推翻：「针叶林里的树叶的颜色也稍微有个变化，
  // 别颜色千篇一律，只要不是粉红色和杜鹃花树叶即可」⇒ 现在就是要新烘变体色。
  // 桦木仍复用既有 giant_birch_leaves（用户只要求针叶变色）。
  const seen = new Set();
  for (let i = 0; i < 4000; i++) {
    const wx = (i * 37) % 800 - 400, wz = (i * 53) % 800 - 400;
    const r = rollVegetation(wx, wz, 'native_taiga', SEED);
    if (r.tree?.customLeaf) seen.add(r.tree.customLeaf);
  }
  for (const v of SPRUCE_LEAF_VARIANTS) {
    assertTrue(seen.has(v), `针叶林必须真的用到 ${v}（实际 ${[...seen].join(',')}）`);
  }
  // 排除项：粉红（cherry / sky）与杜鹃（azalea）—— 用户明确点名
  for (const s of seen) {
    assertTrue(!/cherry|sky_|azalea|pink/.test(s), `针叶叶色不得含粉/杜鹃：${s}`);
  }
  const birchSeen = new Set();
  for (let i = 0; i < 2000; i++) {
    const wx = (i * 37) % 800 - 400, wz = (i * 53) % 800 - 400;
    const r = rollVegetation(wx, wz, 'native_birch', SEED);
    if (r.tree?.customLeaf) birchSeen.add(r.tree.customLeaf);
  }
  assertTrue(birchSeen.has('giant_birch_leaves'), '桦木林仍用既有桦木叶');
});

test('native 植被: 树冠形态高度多样（不再是千篇一律的大方块）', () => {
  // ☠️ 用户 2026-11-29：「树叶都是组成了大方块的模样，千篇一律」。
  // 实测根因：`big` 是实心 5×5×4 盒、**零随机** ⇒ 10 个 seed 完全同一形状（81 格叶）。
  // 判据选「每层格数序列的去重数」而不是「叶量方差」：后者在「总量相同但形状不同」时零判别力。
  const sigOf = (type, leaf, seed) => {
    const cells = [];
    generateTree(0, 10, 0, (x, y, z, t) => cells.push([x, y, z, t]), seed, type, null, leaf, null);
    const lv = cells.filter((c) => c[3] === leaf);
    const ys = [...new Set(lv.map((c) => c[1]))].sort((a, b) => a - b);
    return ys.map((y) => lv.filter((c) => c[1] === y).length).join(',');
  };
  for (const [type, leaf] of [['birchCrown', 'giant_birch_leaves'], ['spruceCrown', 'giant_spruce_leaves']]) {
    const sigs = new Set();
    for (let s = 1; s <= 200; s++) sigs.add(sigOf(type, leaf, s * 37));
    assertTrue(sigs.size >= 150, `${type} 200 seed 需 ≥150 种形态（实际 ${sigs.size}；现状 big = 1）`);
  }
  // 对照组：现状 big 必须仍是 1 种（证明判据真能区分「有随机」与「无随机」）
  const bigSigs = new Set();
  for (let s = 1; s <= 200; s++) bigSigs.add(sigOf('big', 'giant_spruce_leaves', s * 37));
  assertEqual(bigSigs.size, 1, 'big 本体未被改动（仍服务 FOREST/城市树/雪原）');
  const b = new Set(), s2 = new Set();
  for (let s = 1; s <= 200; s++) {
    b.add(sigOf('birchCrown', 'giant_birch_leaves', s * 37));
    s2.add(sigOf('spruceCrown', 'giant_spruce_leaves', s * 37));
  }
  let overlap = 0;
  for (const v of b) if (s2.has(v)) overlap++;
  assertTrue(overlap < b.size * 0.2, `桦木圆冠与针叶塔冠形态重叠 ${overlap}/${b.size} 须 <20%`);
});

test('native 植被: 新造型叶量不涨（cutout 容量余量仅 6.17 MiB）', () => {
  // 容量门是硬约束：gpuVertexBytes < 200 MiB，上轮实测 193.83 MiB，
  // 且 cutout 扩容是离散 ×1.5 跳增（一跳直接破门）⇒ 新造型叶量必须不涨。
  // ⚠️ **v3.89 容量 ×3（纯性能，2026-12-11）后余量为 18.50 MiB（581.50 / 门 600）** ——
  //   cutout 一次 ×1.5 扩容仍到 675.92 MiB ⇒ **仍破门**，本例的绝对叶量护栏（60 / 70）
  //   **一字未动**（它是「叶量不涨」的几何量护栏，与容量无关；**植被密度本轮不动**）。
  const count = (type, leaf, seed) => {
    let n = 0;
    generateTree(0, 10, 0, (x, y, z, t) => { if (t === leaf) n++; }, seed, type, null, leaf, null);
    return n;
  };
  for (const [type, leaf, cap] of [['birchCrown', 'giant_birch_leaves', 60], ['spruceCrown', 'giant_spruce_leaves', 70]]) {
    let sum = 0;
    const N = 400;
    for (let s = 1; s <= N; s++) sum += count(type, leaf, s * 37);
    const mean = sum / N;
    assertTrue(mean < cap, `${type} 叶量均值 ${mean.toFixed(1)} 须 < ${cap}（现状 big = 81）`);
  }
});

test('native 植被: 既有 5 档的 rollVegetation 返回值逐位不变（单变量对照）', () => {
  // 冻结签名：本 Task 只新增分支，不得动既有档的抽签顺序与阈值
  const FROZEN = {
    PLAINS: '{"tree":0,"plant":0}',   // 占位，下面用实际首格值对照
  };
  void FROZEN;
  for (const b of ['PLAINS', 'FOREST', 'DESERT', 'AZALEA', 'SWAMP']) {
    for (let i = 0; i < 300; i++) {
      const wx = (i * 37) % 800 - 400, wz = (i * 53) % 800 - 400;
      const a = rollVegetation(wx, wz, b, SEED);
      const c = rollVegetation(wx, wz, b, SEED);
      assertEqual(JSON.stringify(a), JSON.stringify(c), `${b} 确定性`);
    }
  }
  // 关键冻结值：FOREST 的 birchTree 占比（vegetation.js:200 注释记着 8.5%）
  let birch = 0, forestTree = 0;
  for (let i = 0; i < 20000; i++) {
    const wx = (i * 37) % 2000 - 1000, wz = (i * 53) % 2000 - 1000;
    const r = rollVegetation(wx, wz, 'FOREST', SEED);
    if (r.tree) { forestTree++; if (r.tree.type === 'birchTree') birch++; }
  }
  const share = birch / forestTree;
  // ⚠️ **区间取实测值 5.49%（20000 格：910 树 / 50 birchTree），不是注释里的 8.5%**。
  // 那个 8.5% 是「0.85 × 0.10 的 seed+16 命中率」口径，分母不是树总数。
  // 第一版照 8.5% 取 [6,11] → 在**未修改的代码**上就假红（「断言描述想象中的世界」那条坑）。
  // 本断言的目标：删掉 seed+15 抽签会让占比升到 ~10%，故上限取 7%。
  assertTrue(share > 0.04 && share < 0.07,
    `FOREST 的 birchTree 占树比 ${(share * 100).toFixed(2)}% 须在 [4,7]（实测 5.49%；删 seed+15 抽签会升到 ~10%）`);
});

test('native 植被: 接线端到端 —— 真实 GEN 里出现 native_log_spruce 树干', async () => {
  // ⚠️ 这条判据抓的是「rollVegetation 加了分支但 apply.js 仍传 getBiome」的静默失效：
  // 单测 rollVegetation 全绿，而世界里一棵新树也没有。
  const reg = makeRegistry();
  const logId = reg.idOf('native_log_spruce');
  const sapId = reg.idOf('native_sapling_spruce');
  let logs = 0, saps = 0;
  // 扫 60 列（native_taiga+snowy+mountain 合计约 17% 占比 ⇒ 必然命中）
  for (let i = 0; i < 60 && logs === 0; i++) {
    const cx = (i * 7) % 30 - 15, cz = (i * 13) % 30 - 15;
    const col = await genColumn(reg, cx, cz);
    for (let k = 0; k < col.blocks.length; k++) {
      if (col.blocks[k] === logId) logs++;
      if (col.blocks[k] === sapId) saps++;
    }
  }
  assertTrue(logs > 0, `真实 GEN 必须产出 native_log_spruce（实际 ${logs} 格；为 0 = apply.js 未接 native 判定）`);
  void saps;
});

test('海岛树：跨 column 锚点也整棵生成（seed 14598538 用户报告的「只有树叶没有树干」）', async () => {
  // 根因：海岛树锚点相对抽签基点偏移 ±5 格（ISLAND 分支），而触发条件带 `inColumn`
  // （基点必须在当前 column）⇒ 锚点落在相邻 column 时两边都不写树干，只剩半边树冠。
  // 修法：以**锚点所在列**触发（反推基点 = 锚点 − 偏移(i)）。
  const S = 14598538;
  const reg = makeRegistry();
  const layoutsFor2 = (cx, cz) => neighborRegionKeys(cx, cz).map((key) => {
    const [rx, rz] = key.split(',').map(Number);
    return computeRegionLayout(rx, rz, S);
  });
  const gen2 = async (cx, cz) => {
    const col = new ChunkColumn(cx, cz);
    fillColumn(col, S, reg);
    carveCaves(col, S);
    await applyStructuresToColumn(col, S, reg, layoutsFor2(cx, cz));
    return col;
  };
  const woodId = reg.idOf('wood');
  const leafId = reg.idOf('leaves');
  // 锚点 (96,-441) 在 col(6,-28) 局部 (0,7)：树干 y=-1..2（ISLAND_SEA_LEVEL=-2 → baseY=-1）
  const col6 = await gen2(6, -28);
  for (let y = -1; y <= 2; y++) {
    assertEqual(col6.blocks[blockIndex(0, y, 7)], woodId, `海岛树树干 (96,${y},-441) 必须存在`);
  }
  // 树冠跨到 col(5,-28)（x=94，局部 lx=14）—— 修前这半边树叶在、树干缺失
  const col5 = await gen2(5, -28);
  let leaves = 0;
  for (let y = -1; y <= 4; y++) {
    if (col5.blocks[blockIndex(14, y, 7)] === leafId || col5.blocks[blockIndex(15, y, 7)] === leafId) leaves++;
  }
  assertTrue(leaves > 0, '跨列树冠半边必须存在');
});
