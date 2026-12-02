// src/tests/test-wilden-den-contract.js — Wilden Den Task 2：产物契约
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §3.4
//       docs/superpowers/plans/2026-12-02-wilden-den-port.md Task 2
//
// ☠️ 本文件走 **浏览器档**（loadStructure 内部 fetch 产物 JSON，Node 侧无 fetch）
//    ⇒ 不进 UNIT_NODE_SAFE，只在 index.html 注册。
// ☠️ **不 import tools/*-fingerprint.mjs**：它依赖 node:fs，浏览器解析失败会整页白屏。
//    冻结值在此逐字复制一份是**契约测试的正当重复**（它要钉的正是「两侧一致」）。
//
// 钉的是这几类静默缺陷：
//   · `minecraft:grass` 映射成 `grass`（草方块）⇒ 140 格短草变实心土块，玩家被顶起
//   · 层序反了（先丢弃再合并）⇒ 8867 而非 8864，共面层 3 格 mud/chest「复活」
//   · STRUCTURE_FILES 漏注册 ⇒ loadStructure 返回空 blocks，rasterizeStructure 静默 0 格
//   · 丢弃清单漏一项 ⇒ 需新几何的装饰进产物，mesher 拿不到 TEMPLATES 兜底成 stone
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { loadStructure, STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import {
  WILDEN_DEN_VARIANTS, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z,
  WILDEN_DEN_HEIGHT, WILDEN_DEN_FLOOR_ROW,
} from '../gen/structures/wilden-den-data.js';
import { wildenDenGeometry } from '../gen/structures/wilden-den-terrain.js';

/** 产物冻结指标（与 tools/wilden-den-fingerprint.mjs 的 METRICS 对账） */
const CELLS = 8864;
const COLUMNS = 1113;
const TARGET_COUNTS = {
  dirt: 3780, mud: 2759, stripped_green_archwood_log: 565, grass: 555,
  coarse_dirt: 511, vine: 491, short_grass: 140, dead_bush: 59,
  cobblestone: 2, chest: 2,
};
const DROPPED = ['tall_grass', 'cave_vines', 'cave_vines_plant', 'hanging_roots',
  'cobweb', 'spore_blossom', 'jigsaw', 'ritual_brazier'];
const VINE_ORIENT = { 0: 149, 1: 116, 2: 121, 3: 105 };

test('wilden-den 产物: STRUCTURE_FILES 已注册且变体名两侧一致', () => {
  assertEqual(STRUCTURE_FILES.wildenDen, 'wilden_den.json',
    '漏注册 ⇒ rasterizeStructure 静默 0 格');
  assertEqual([...WILDEN_DEN_VARIANTS].join(','), 'wildenDen');
});

test('wilden-den 产物: 8864 格 / 逐目标格数与冻结值逐项相符', async () => {
  const data = await loadStructure('wildenDen');
  assertEqual(data.blocks.length, CELLS, '格数（层序反了会得 8867）');
  const counts = {};
  for (const b of data.blocks) counts[b.type] = (counts[b.type] || 0) + 1;
  assertEqual(Object.keys(counts).length, 10, 'palette 种数');
  for (const [name, want] of Object.entries(TARGET_COUNTS)) {
    assertEqual(counts[name] || 0, want, `"${name}" 格数`);
  }
});

test('wilden-den 产物: minecraft:grass 映射成 short_grass 而非草方块', async () => {
  const data = await loadStructure('wildenDen');
  const counts = {};
  for (const b of data.blocks) counts[b.type] = (counts[b.type] || 0) + 1;
  assertEqual(counts.short_grass, 140, '140 格短草必须在（映射成 grass 会让它变实心土块）');
  assertEqual(counts.grass, 555, 'grass（草方块）只应有 grass_block 那 555 格');
  const reg = await buildDefaultRegistry();
  assertEqual(reg.solidTable[reg.idOf('short_grass')], 0, 'short_grass 必须非实心');
  assertEqual(reg.solidTable[reg.idOf('grass')], 1, 'grass 是实心草方块');
});

test('wilden-den 产物: 8 种丢弃项一个都不出现', async () => {
  const data = await loadStructure('wildenDen');
  const types = new Set(data.blocks.map((b) => b.type));
  for (const t of DROPPED) assertTrue(!types.has(t), `${t} 应被丢弃`);
  assertTrue(!types.has('air'), '本结构无地下内腔，不写空气格');
});

test('wilden-den 产物: 归一化 y∈[1,25]、bbox 38×40、floorRow 冻结值', async () => {
  const data = await loadStructure('wildenDen');
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
  for (const b of data.blocks) {
    if (b.x < mnx) mnx = b.x; if (b.x > mxx) mxx = b.x;
    if (b.y < mny) mny = b.y; if (b.y > mxy) mxy = b.y;
    if (b.z < mnz) mnz = b.z; if (b.z > mxz) mxz = b.z;
  }
  assertEqual(mny, 1, 'y 归一化最低 = 1');
  assertEqual(mxy, WILDEN_DEN_HEIGHT, 'y 最高 = HEIGHT');
  assertEqual(mxx - mnx + 1, WILDEN_DEN_HALF_X * 2, 'x 跨度 = 2×HALF_X');
  assertEqual(mxz - mnz + 1, WILDEN_DEN_HALF_Z * 2, 'z 跨度 = 2×HALF_Z');
  assertEqual(data.floorRow, WILDEN_DEN_FLOOR_ROW, 'floorRow 与 -data.js 冻结值一致');
});

test('wilden-den 产物: vine 四向分布与冻结值一致（多面退化成单面已明示）', async () => {
  const data = await loadStructure('wildenDen');
  const vo = {};
  for (const b of data.blocks) {
    if (b.type !== 'vine') continue;
    vo[b.direction] = (vo[b.direction] || 0) + 1;
  }
  for (const [o, want] of Object.entries(VINE_ORIENT)) {
    assertEqual(vo[o] || 0, want, `vine orient=${o} 格数`);
  }
});

test('wilden-den 几何派生: 1113 列、colMinNy 分布与冻结值一致、WeakMap 缓存同一对象', async () => {
  const data = await loadStructure('wildenDen');
  const geo = wildenDenGeometry(data);
  assertEqual(geo.colMinNy.size, COLUMNS, '有内容列数');
  const hist = {};
  for (const ny of geo.colMinNy.values()) hist[ny] = (hist[ny] || 0) + 1;
  const want = { 1: 462, 2: 88, 3: 86, 4: 352, 5: 111, 6: 10, 7: 2, 8: 1, 9: 1 };
  for (const [ny, c] of Object.entries(want)) {
    assertEqual(hist[ny] || 0, c, `colMinNy=${ny} 的列数`);
  }
  assertEqual(geo.solid.size, CELLS, 'solid 集合 = 产物格数');
  assertEqual(geo.air.size, 0, '本结构不写空气格');
  assertTrue(wildenDenGeometry(data) === geo, '同一产物对象必须命中 WeakMap 缓存（红线 1：派生数据不重建）');
});