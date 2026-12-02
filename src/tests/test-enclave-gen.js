// src/tests/test-enclave-gen.js — 飞地真实 GEN 与植被跳过（山地飞地 Task 6）
//
// 走真实管线：fillColumn → carveCaves → applyStructuresToColumn（与 world-worker 同口径）。
// ☠️ 核心是**飞地外逐格不变**：那是「存档 edits 不漂移」的实现保证（红线 1/2）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { blockIndex, SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y } from '../voxel/constants.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import { computeEnclaveZone, inEnclaveRadius } from '../gen/structures/enclave-zone.js';
import { enclaveSurfaceY } from '../gen/structures/enclave-terrain.js';
import { ENCLAVE_RADIUS } from '../gen/structures/enclave-config.js';

const SEED = 12345;
const _regPromise = buildDefaultRegistry();
const _layoutCache = new Map();

/** 飞地植被用到的树干（它们 solid+opaque，无法用通道判据排除） */
const VEG_LOG_IDS = new Set();

// 树干 id 集合（飞地植被的三种树干）—— 模块加载后填一次。
// ☠️ 不得写成名字白名单之外的推导：它们在 registry 里是 solid+opaque，
// 与石头/泥土同通道，只能按名字认（而名字清单来自植被模块的树种表）。
await (async () => {
  const reg = await _regPromise;
  for (const n of ['wood', 'birch_log', 'native_log_spruce']) VEG_LOG_IDS.add(reg.idOf(n));
})();

function layoutsFor(cx, cz, seed) {
  return neighborRegionKeys(cx, cz).map((key) => {
    const k = `${seed}|${key}`;
    if (!_layoutCache.has(k)) {
      const [rx, rz] = key.split(',').map(Number);
      _layoutCache.set(k, computeRegionLayout(rx, rz, seed));
    }
    return _layoutCache.get(k);
  });
}

async function genColumn(cx, cz, seed) {
  const reg = await _regPromise;
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, seed, reg);
  carveCaves(col, seed);
  await applyStructuresToColumn(col, seed, reg, layoutsFor(cx, cz, seed));
  return col;
}

/**
 * 飞地内某 column 的**地表**顶格 y（从上往下找首个非空非水非云非植被）。
 * ⚠️ **必须跳过 cloud**：云是天空内容（y=55），按既有口径飞地只清空岛不清云
 *（structure-layout 的 `cloudClusters 两种情况都必须保留`，与 tarn 同口径）。
 * 不跳云会把 y=55 当成地表 —— 那是判据取样错，不是生成错。
 * ⚠️ **2026-12-02 同样必须跳过植被**（草/花/树干/树叶）：飞地植被落地后
 * 地表上方不再是空气。不跳会把草方块当成地表（实测 -1 vs 真地表 -2）。
 * 判据走 **registry.solidTable + 非树叶**，不写名字白名单（白名单漏一项就假红）。
 */
function topSolid(col, wx, wz, reg) {
  const waterId = reg.idOf('water');
  const cloudId = reg.idOf('cloud');
  for (let y = WORLD_MAX_Y - 1; y > WORLD_MIN_Y; y--) {
    const id = col.blocks[blockIndex(wx - col.cx * 16, y, wz - col.cz * 16)];
    if (id === 0 || id === waterId || id === cloudId) continue;
    // 植被：非实心（草/花）或 cutout 通道的树叶/树干以外的镜空体
    if (!reg.solidTable[id]) continue;
    if (reg.cullTable[id] === 1 && reg.opaqueTable[id] === 1) continue;   // 树叶族
    if (VEG_LOG_IDS.has(id)) continue;                                   // 树干
    return y;
  }
  return WORLD_MIN_Y;
}

test('enclave-gen: 飞地内顶格 == enclaveSurfaceY', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  // 圆心附近取 4 个 column（含山体与海）
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  let checked = 0;
  for (const [dx, dz] of [[0, 0], [3, 0], [0, 3], [-3, -3]]) {
    const cx = ccx + dx, cz = ccz + dz;
    const col = await genColumn(cx, cz, SEED);
    for (let lx = 0; lx < 16; lx += 5) {
      for (let lz = 0; lz < 16; lz += 5) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        if (!inEnclaveRadius(wx, wz, z)) continue;
        const expect = enclaveSurfaceY(wx, wz, SEED, z);
        const got = topSolid(col, wx, wz, reg);
        assertEqual(got, expect, `飞地内 (${wx},${wz}) 顶格必须 == enclaveSurfaceY(${expect})`);
        checked++;
      }
    }
  }
  assertTrue(checked > 20, `必须至少检 20 格（实测 ${checked}）`);
});

test('enclave-gen: 飞地内无沼泽方块（用户裁定：圆内不生成既有 biome）', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const swampGrass = reg.idOf('swamp_grass'), swampWater = reg.idOf('swamp_water');
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  for (const [dx, dz] of [[0, 0], [5, 5], [-5, 5], [5, -5], [-5, -5]]) {
    const col = await genColumn(ccx + dx, ccz + dz, SEED);
    for (let i = 0; i < col.blocks.length; i++) {
      const id = col.blocks[i];
      assertTrue(id !== swampGrass && id !== swampWater,
        `飞地内 column(${ccx + dx},${ccz + dz}) 出现沼泽方块（idx ${i}）`);
    }
  }
});

test('enclave-gen: 飞地内无循环地标特征方块', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  // 雪原用 snow_grass 作地表，但飞地的雪顶也用它 ⇒ 改判「冰封山/金字塔的专有方块」
  const forbidden = ['sandstone', 'native_sandstone', 'chiseled_stone_bricks'].map((n) => {
    try { return reg.idOf(n); } catch { return -1; }
  }).filter((v) => v > 0);
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  for (const [dx, dz] of [[0, 0], [6, 0], [0, 6]]) {
    const col = await genColumn(ccx + dx, ccz + dz, SEED);
    for (let i = 0; i < col.blocks.length; i++) {
      assertTrue(!forbidden.includes(col.blocks[i]),
        `飞地内 column(${ccx + dx},${ccz + dz}) 出现地标特征方块（idx ${i}）`);
    }
  }
});

test('enclave-gen: 飞地外 column 与「无飞地」GEN 逐字节相同', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  // 取飞地外远处的 column（City 周边，那里有丰富结构）
  let checked = 0;
  for (const [cx, cz] of [[0, 0], [2, 2], [-2, 3], [5, -4], [10, 10]]) {
    // 前提：该 column 完全在飞地外
    const wx0 = cx * 16, wz0 = cz * 16;
    assertTrue(Math.hypot(wx0 - z.cx, wz0 - z.cz) > ENCLAVE_RADIUS + 32,
      `夹具前提：column(${cx},${cz}) 必须完全在飞地外`);
    const withEnclave = await genColumn(cx, cz, SEED);
    // 对照：把 layouts 里的 enclave 抹掉（模拟「无飞地」），其余不变
    const layouts = layoutsFor(cx, cz, SEED).map((l) => ({ ...l, enclave: null }));
    const col = new ChunkColumn(cx, cz);
    fillColumn(col, SEED, reg);
    carveCaves(col, SEED);
    await applyStructuresToColumn(col, SEED, reg, layouts);
    assertEqual(withEnclave.blocks.length, col.blocks.length, '长度必须相同');
    let diff = 0;
    for (let i = 0; i < col.blocks.length; i++) if (withEnclave.blocks[i] !== col.blocks[i]) diff++;
    assertEqual(diff, 0, `飞地外 column(${cx},${cz}) 必须逐字节相同（实测 ${diff} 格不同）`);
    checked++;
  }
  assertTrue(checked === 5, '应检 5 个飞地外 column');
});

test('enclave-gen: 飞地内海平面以下填水、以上只允许植被与云', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const waterId = reg.idOf('water');
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  const col = await genColumn(ccx, ccz, SEED);
  let sawWater = false, sawAir = false;
  for (let lx = 0; lx < 16; lx += 3) {
    for (let lz = 0; lz < 16; lz += 3) {
      const wx = ccx * 16 + lx, wz = ccz * 16 + lz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const y = enclaveSurfaceY(wx, wz, SEED, z);
      if (y < SEA_Y) {
        // 地表之上到海平面必须是水
        assertEqual(col.blocks[blockIndex(lx, SEA_Y, wz - ccz * 16)], waterId,
          `(${wx},${wz}) 海平面那格必须是水`);
        sawWater = true;
      }
      // 地表之上高于海平面的格：只允许空气 / 云 / **飞地植被**
      // ⚠️ 跳过云：云是天空内容，按既有口径不得被飞地清掉
      // ⚠️ **2026-12-02 改写而不是放宽**：旧例写「必须是空气」是「飞地无植被」时代的判据；
      //   现在真意图是「原地形已削平」⇒ 上方不得有**旧地形方块**（石头/泥土/沙…）。
      //   判据走「实心且非树干」而不是名字白名单：后者新增一种植被就假红。
      if (y + 1 < WORLD_MAX_Y && y + 1 > SEA_Y) {
        const above = col.blocks[blockIndex(lx, y + 1, wz - ccz * 16)];
        const isVeg = above !== 0 && (!reg.solidTable[above] || VEG_LOG_IDS.has(above)
          || (reg.cullTable[above] === 1 && reg.opaqueTable[above] === 1));
        assertTrue(above === 0 || above === reg.idOf('cloud') || isVeg,
          `(${wx},${wz}) 地表上方只能是空气/云/植被（原地形已清空），实测 ${reg.nameOf(above)}`);
        sawAir = true;
      }
    }
  }
  assertTrue(sawWater || sawAir, '必须至少检到一种情形（否则本例恒真）');
});
// ---------------------------------------------------------------------------
// 飞地植被真实 GEN 落地（2026-12-02）
//
// ☠️ 上面的纯函数用例（test-enclave-vegetation）**证不了接线**：
// `enclaveVegAt` 全绿而 apply.js 没调它时，世界里一棵树都没有 —— 数值判据全绿、画面是错的。
// 故必须走真实管线数列数（用户既有裁定：接线类测试要从真实入口进）。
// ---------------------------------------------------------------------------

test('enclave-gen: 飞地内真实 GEN 长出植被（树 + 草花，接线判别力）', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  const vegNames = ['short_grass', 'native_fern', 'native_poppy', 'native_dandelion',
    'azure_bluet', 'dead_bush', 'native_brown_mushroom', 'red_mushroom'];
  const vegIds = new Set(vegNames.map((n) => reg.idOf(n)));
  const leafIds = new Set(['leaves', 'giant_birch_leaves', 'giant_spruce_leaves'].map((n) => reg.idOf(n)));
  let plants = 0, leaves = 0, logs = 0, cols = 0;
  // 取圆心附近 5×5 column（含草地/岩石/雪顶三带）
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      const col = await genColumn(ccx + dx, ccz + dz, SEED);
      cols++;
      for (let i = 0; i < col.blocks.length; i++) {
        const id = col.blocks[i];
        if (id === 0) continue;
        if (vegIds.has(id)) plants++;
        else if (leafIds.has(id)) leaves++;
        else if (VEG_LOG_IDS.has(id)) logs++;
      }
    }
  }
  assertTrue(cols === 25, '应检 25 个 column');
  assertTrue(plants > 200, `飞地内单格植物只有 ${plants} 个（25 column 应有数百）—— 接线断了？`);
  assertTrue(logs > 10, `飞地内树干只有 ${logs} 格 —— 树没落地？`);
  assertTrue(leaves > 100, `飞地内树叶只有 ${leaves} 格 —— 树冠没落地？`);
});

test('enclave-gen: 飞地内植被只在地表之上（不得悬空/埋进土里）', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  const plantIds = new Set(['short_grass', 'native_fern', 'native_poppy', 'native_dandelion',
    'azure_bluet', 'dead_bush'].map((n) => reg.idOf(n)));
  let checked = 0;
  for (const [dx, dz] of [[0, 0], [2, 1], [-2, -1]]) {
    const cx = ccx + dx, cz = ccz + dz;
    const col = await genColumn(cx, cz, SEED);
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        if (!inEnclaveRadius(wx, wz, z)) continue;
        const surf = enclaveSurfaceY(wx, wz, SEED, z);
        for (let y = WORLD_MIN_Y + 1; y < WORLD_MAX_Y; y++) {
          if (!plantIds.has(col.blocks[blockIndex(lx, y, lz)])) continue;
          // 单格植物必须恰在地表上一格（与其余 biome 分支同口径）
          assertEqual(y, surf + 1,
            `(${wx},${wz}) 植物在 y=${y} 而地表 ${surf} ⇒ 必须恰在 surf+1（悬空或埋土）`);
          checked++;
        }
      }
    }
  }
  assertTrue(checked > 50, `样本量 ${checked} 不足 ⇒ 本例恒真`);
});

test('enclave-gen: 飞地内零仙人掌（材质带门在真实管线里也生效）', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  const cactusId = reg.idOf('cactus');
  for (const [dx, dz] of [[0, 0], [4, 4], [-4, 4], [4, -4], [-4, -4]]) {
    const col = await genColumn(ccx + dx, ccz + dz, SEED);
    for (let i = 0; i < col.blocks.length; i++) {
      assertTrue(col.blocks[i] !== cactusId,
        `飞地内 column(${ccx + dx},${ccz + dz}) 出现仙人掌（idx ${i}）—— 按 biome 取档了？`);
    }
  }
});
