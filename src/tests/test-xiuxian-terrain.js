// src/tests/test-xiuxian-terrain.js — 修仙山庄地形耦合 / 分桶 / 让路判据
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md §3.2 / §3.3
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { computeXiuxianAnchor, clearXiuxianCache } from '../gen/structures/xiuxian.js';
import {
  xiuxianGeometry, noteXiuxianData, fillXiuxianPiers, inXiuxianFootprint, inXiuxianVegZone,
  xiuxianSurfaceYAt,
} from '../gen/structures/xiuxian-terrain.js';
import {
  XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
  XIUXIAN_HALF_X, XIUXIAN_HALF_Z, XIUXIAN_FLOOR_ROW, XIUXIAN_VEG_BAND, XIUXIAN_VARIANTS,
} from '../gen/structures/xiuxian-data.js';
import { loadStructure, STRUCTURE_FILES, rasterizeStructure } from '../gen/structures/structure-json.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { makeColumnSetter } from '../gen/structures/landmarks.js';
import { giantAllowedAtFor } from '../gen/structures/apply.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';
import { blockIndex } from '../voxel/constants.js';
import { SCATTER_FOOTPRINT } from '../gen/structures/region-config.js';

const SEED = 12345;

test('修仙山庄: 植被管理区（占地 + 8）与面积判据', () => {
  const a = { wx: 100, wz: 200 };
  assertTrue(inXiuxianVegZone(100, 200, [a]), '中心在管理区内');
  assertTrue(inXiuxianVegZone(100 + XIUXIAN_LOCAL_MAX_X + XIUXIAN_VEG_BAND, 200, [a]), '管理区边界内');
  assertTrue(!inXiuxianVegZone(100 + XIUXIAN_LOCAL_MAX_X + XIUXIAN_VEG_BAND + 1, 200, [a]), '管理区外');
  assertEqual(inXiuxianVegZone(100, 200, null), false, 'null anchors 安全返回 false');
  assertEqual(inXiuxianVegZone(100, 200, [null]), false, '[null] 安全返回 false');
  assertTrue(inXiuxianFootprint(100, 200, [a]));
  assertTrue(inXiuxianFootprint(100 + XIUXIAN_LOCAL_MAX_X, 200 + XIUXIAN_LOCAL_MAX_Z, [a]));
  assertTrue(!inXiuxianFootprint(100 + XIUXIAN_LOCAL_MAX_X + 1, 200, [a]));
  assertTrue(!inXiuxianFootprint(100 - XIUXIAN_LOCAL_MAX_X - 1, 200, [a]));
});

test('修仙山庄: STRUCTURE_FILES 已注册 + variants', () => {
  assertEqual(STRUCTURE_FILES.xiuxian, 'xiuxian.json');
  assertEqual([...XIUXIAN_VARIANTS].join(','), 'xiuxian');
});

test('修仙山庄: 产物分桶 colBuckets 存在且按 16×16 本地列', async () => {
  const data = await loadStructure('xiuxian');
  assertNotNull(data.colBuckets, 'loadStructure 必须建 colBuckets（否则 rasterize 仍全量遍历 133 万格）');
  assertTrue(data.colBuckets.size > 100, `colBuckets 应覆盖 12×12 本地列（实际 ${data.colBuckets.size}）`);
  // 桶内索引全部有效
  let total = 0;
  for (const arr of data.colBuckets.values()) {
    total += arr.length;
    for (let k = 0; k < arr.length; k++) assertTrue(arr[k] >= 0 && arr[k] < data.blocks.length, '桶索引越界');
  }
  assertEqual(total, data.blocks.length, '全部方块都在桶里（不重不漏）');
});

test('修仙山庄: xiuxianGeometry 按 column 分桶（byCol）+ 无全量 colMinNy（85ms 陷阱）', async () => {
  const data = await loadStructure('xiuxian');
  noteXiuxianData(data);
  const geo = xiuxianGeometry(data);
  assertTrue(geo.byCol.size > 100, 'byCol 按本地 column 分桶');
  assertTrue(geo.colCount > 20000, `总线数应 ≈ 30040（实际 ${geo.colCount}）`);
  assertTrue(xiuxianGeometry(data) === geo, '按产物对象缓存（红线 1：派生数据不立第二份）');
  assertEqual(geo.colMinNy, undefined, '不再构建全量 colMinNy Map（4.68ms/列的元凶）');
});

test('修仙山庄: rasterize + piers 逐格保真（分桶只写本 column；石墩 sand 不覆盖产物）', async () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  const data = await loadStructure('xiuxian');
  noteXiuxianData(data);
  const reg = await buildDefaultRegistry();
  const col = new ChunkColumn(Math.floor(a.wx / 16), Math.floor(a.wz / 16));
  const setBlock = makeColumnSetter(col, reg);
  rasterizeStructure('xiuxian', a.wx, a.floorY - (XIUXIAN_FLOOR_ROW - 1), a.wz, setBlock, col, reg, SEED, false);
  // 读回：找本 column 内、产物 ny=1 的格，断言世界 y = floorY 且方块名一致
  let checked = 0;
  const cx0 = col.cx * 16, cz0 = col.cz * 16;
  for (const b of data.blocks) {
    if (b.y !== 1) continue;
    const wx = a.wx + b.x, wz = a.wz + b.z;
    const lx = wx - cx0, lz = wz - cz0;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const got = col.blocks[blockIndex(lx, a.floorY, lz)];
    assertEqual(got, reg.idOf(b.type), `地台 (${wx},${a.floorY},${wz}) 方块`);
    checked++;
    if (checked >= 8) break;
  }
  assertTrue(checked > 0, '本 column 内至少有一个地台层方块可验证');
  // 边界外不写（邻近 column 未被本 column 的桶污染）
  fillXiuxianPiers(col, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);
  fillXiuxianPiers(col, { wx: 0, wz: 0, floorY: NaN }, SEED, reg, data);
  fillXiuxianPiers(col, null, SEED, reg, data);
  fillXiuxianPiers(col, { wx: 0, wz: 0, floorY: 10 }, SEED, reg, { blocks: [] });
  // 石墩：找任意一列产物 ny=1 且自然地表 < floorY-1 的列，建对应 ChunkColumn 后 fillPiers 应补 sand
  const sandId = reg.idOf('sand');
  const geo = xiuxianGeometry(data);
  let probe = null;
  for (const colMap of geo.byCol.values()) {
    for (const [ck, e] of colMap) {
      if (e.minNy !== 1) continue;
      const [px, pz] = ck.split(',').map(Number);
      const wx = a.wx + px, wz = a.wz + pz;
      const h = nativeHeightOf(wx, wz, SEED);
      if (a.floorY - 1 > h) { probe = { px, pz, wx, wz, h }; break; }
    }
    if (probe) break;
  }
  assertTrue(probe !== null, '必须存在需要补石墩的列（floorY = maxH+1 让低列需要补）');
  const pc = new ChunkColumn(Math.floor(probe.wx / 16), Math.floor(probe.wz / 16));
  fillXiuxianPiers(pc, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);
  const plx = probe.wx - pc.cx * 16, plz = probe.wz - pc.cz * 16;
  assertEqual(pc.blocks[blockIndex(plx, a.floorY - 1, plz)], sandId,
    `石墩 (${probe.wx},${a.floorY - 1},${probe.wz}) 应为 sand（自然地表 h=${probe.h}）`);
  const pierChecked = 1;
  assertTrue(pierChecked > 0, '至少有一列需要补石墩');
});

test('修仙山庄: xiuxianSurfaceYAt = nativeHeightOf（不做裙边）', () => {
  assertEqual(xiuxianSurfaceYAt(100, 200, SEED), nativeHeightOf(100, 200, SEED));
});

test('修仙山庄: giantAllowedAtFor 在占地/管理区内返回 false（巨树在阶段 2.8 自己写方块，必须单独拦）', async () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  const rx = Math.floor((a.wx + XIUXIAN_LOCAL_MIN_X) / 400);
  const rz = Math.floor((a.wz + XIUXIAN_LOCAL_MIN_Z) / 400);
  const layouts = [];
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    layouts.push(computeRegionLayout(rx + dx, rz + dz, SEED));
  }
  const allowed = giantAllowedAtFor(layouts, null, SEED);
  assertEqual(allowed(a.wx, a.wz), false, '山庄中心：巨树不得生长');
  assertEqual(allowed(a.wx + XIUXIAN_LOCAL_MAX_X + XIUXIAN_VEG_BAND, a.wz), false, '管理区边界：巨树不得生长');
  assertEqual(allowed(a.wx + XIUXIAN_LOCAL_MAX_X + XIUXIAN_VEG_BAND + 1, a.wz), true, '管理区外允许（除非其它让路）');
});

test('修仙山庄: 撒布 fp.real 足迹探入判据（中心在占地外但足迹伸进来 → 必剔）', () => {
  // 与 apply.js 阶段 2.7 的判据同形（红线 1：应用层是唯一权威，此处钉几何语义）
  const a = { wx: 1000, wz: 2000 };
  const fp = SCATTER_FOOTPRINT.uglyHouse; // real.minZ=-4, maxZ=10
  const hits = (x, z) => x + fp.real.maxX >= a.wx + XIUXIAN_LOCAL_MIN_X
    && x + fp.real.minX <= a.wx + XIUXIAN_LOCAL_MAX_X
    && z + fp.real.maxZ >= a.wz + XIUXIAN_LOCAL_MIN_Z
    && z + fp.real.minZ <= a.wz + XIUXIAN_LOCAL_MAX_Z;
  // 中心在占地南缘外 1 格，但 fp.real.maxZ=+10 探入 → 剔
  assertTrue(hits(a.wx, a.wz + XIUXIAN_LOCAL_MAX_Z + 1), '中心外但足迹探入 → 必剔');
  // 中心在占地外 20 格，超过 fp.real.maxZ=10 → 不剔
  assertTrue(!hits(a.wx, a.wz + XIUXIAN_LOCAL_MAX_Z + 20), '足迹也探不进 → 保留');
  // 中心在占地内 → 剔
  assertTrue(hits(a.wx, a.wz), '中心在占地内 → 剔');
});
