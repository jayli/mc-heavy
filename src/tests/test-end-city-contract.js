// src/tests/test-end-city-contract.js — 末地城产物契约
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md
// ☠️ 不 import tools/end-city-fingerprint.mjs（依赖 node:fs，浏览器会整页白屏）。
//    冻结值在契约测试里逐字复制一份是正当重复（钉的正是两侧一致）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { loadStructure, STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { FENCE_CONN } from '../mesh/mesher.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import {
  END_CITY_VARIANTS, END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X,
  END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z, END_CITY_HALF_X, END_CITY_HALF_Z,
  END_CITY_FLOOR_ROW, END_CITY_HEIGHT,
} from '../gen/structures/end-city-data.js';

const CELLS = 69955;
const COLUMNS = 8610;
const MAIN_COLUMNS = 8037;
const PALETTE_SIZE = 14;
const TARGET_COUNTS = {
  end_stone: 52512, purpur_block: 6601, end_stone_bricks: 5741, purpur_pillar: 1792,
  purple_stained_glass_pane: 1282, purpur_step_updown: 1142, purpur_slab: 409,
  native_ladder: 215, end_rod: 151, chorus_plant: 48, chorus_flower: 24,
  magenta_wool: 16, magenta_stained_glass: 12, purpur_step: 10,
};
const PANE_MASK_COUNTS = { 1: 12, 2: 6, 3: 22, 4: 12, 5: 571, 8: 3, 9: 22, 10: 612, 12: 22 };
const STAIR_ORIENT_COUNTS = { 3: 10 };
const STAIR_UPDOWN_ORIENT_COUNTS = { 0: 279, 1: 292, 2: 279, 3: 292 };
const LADDER_META_COUNTS = { 0: 215 };

test('末地城产物: STRUCTURE_FILES 已注册且变体名一致', () => {
  assertEqual(STRUCTURE_FILES.endCity, 'end_city.json', '漏注册 ⇒ rasterizeStructure 静默 0 格');
  assertEqual([...END_CITY_VARIANTS].join(','), 'endCity');
  assertEqual(END_CITY_FLOOR_ROW, 14);
  assertEqual(END_CITY_HEIGHT, 91);
  assertEqual(END_CITY_HALF_X, 67);
  assertEqual(END_CITY_HALF_Z, 43);
});

test('末地城产物: 69955 格 / 8610 列 / palette 14 种 / 逐目标格数逐项相符', async () => {
  const data = await loadStructure('endCity');
  assertEqual(data.floorRow, END_CITY_FLOOR_ROW, 'floorRow 三处一致');
  assertEqual(data.blocks.length, CELLS, '格数（龙头 1 格已丢弃）');
  const counts = {};
  const cols = new Set();
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
  for (const b of data.blocks) {
    counts[b.type] = (counts[b.type] || 0) + 1;
    cols.add(`${b.x},${b.z}`);
    if (b.x < mnx) mnx = b.x; if (b.x > mxx) mxx = b.x;
    if (b.y < mny) mny = b.y; if (b.y > mxy) mxy = b.y;
    if (b.z < mnz) mnz = b.z; if (b.z > mxz) mxz = b.z;
  }
  assertEqual(Object.keys(counts).length, PALETTE_SIZE, 'palette 种数');
  assertEqual(cols.size, COLUMNS, '列数');
  assertEqual(mny, 1, '归一化最低 y=1');
  assertEqual(mxy, END_CITY_HEIGHT, '归一化最高 y=91');
  assertEqual(mnx, END_CITY_LOCAL_MIN_X, '本地 x 下界');
  assertEqual(mxx, END_CITY_LOCAL_MAX_X, '本地 x 上界');
  assertEqual(mnz, END_CITY_LOCAL_MIN_Z, '本地 z 下界');
  assertEqual(mxz, END_CITY_LOCAL_MAX_Z, '本地 z 上界');
  for (const [name, want] of Object.entries(TARGET_COUNTS)) {
    assertEqual(counts[name] || 0, want, `"${name}" 格数`);
  }
  assertEqual(counts.dragon_head || 0, 0, '龙头必须已丢弃');
  assertEqual(counts.air || 0, 0, '不得写显式 air（会清掉既有地形）');
});

test('末地城产物: ☠️ 玻璃板 1282 格逐连接掩码保真（9 种形态）', async () => {
  const data = await loadStructure('endCity');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'purple_stained_glass_pane') continue;
    const m = (b.direction >> 2) & 15;
    hist[m] = (hist[m] || 0) + 1;
  }
  assertDeepEqual(hist, PANE_MASK_COUNTS);
  // FENCE_CONN 与烘焙侧同源（bit2~5）
  assertEqual(FENCE_CONN.north, 1 << 2);
  assertEqual(FENCE_CONN.east, 1 << 3);
  assertEqual(FENCE_CONN.south, 1 << 4);
  assertEqual(FENCE_CONN.west, 1 << 5);
});

test('末地城产物: ☠️ 台阶 1152 格（10 正置 + 1142 倒置）逐 orient 保真', async () => {
  const data = await loadStructure('endCity');
  const down = {}, up = {};
  for (const b of data.blocks) {
    if (b.type === 'purpur_step') down[b.direction] = (down[b.direction] || 0) + 1;
    if (b.type === 'purpur_step_updown') up[b.direction] = (up[b.direction] || 0) + 1;
  }
  assertDeepEqual(down, STAIR_ORIENT_COUNTS);
  assertDeepEqual(up, STAIR_UPDOWN_ORIENT_COUNTS);
  // ☠️ 四向分布对称 ⇒ 直方图抓不到 half=top 忘了 +2；逐坐标钉 5 个样本
  const byKey = new Map(data.blocks.map((b) => [`${b.x},${b.y},${b.z}`, b]));
  for (const s of [
    { x: -13, y: 15, z: 16, block: 'purpur_step', meta: 3 },
    { x: -47, y: 30, z: -4, block: 'purpur_step_updown', meta: 3 },
    { x: -49, y: 30, z: -2, block: 'purpur_step_updown', meta: 0 },
    { x: -35, y: 30, z: -2, block: 'purpur_step_updown', meta: 2 },
    { x: -47, y: 30, z: 10, block: 'purpur_step_updown', meta: 1 },
  ]) {
    const got = byKey.get(`${s.x},${s.y},${s.z}`);
    assertTrue(!!got, `台阶样本 (${s.x},${s.y},${s.z}) 必须存在`);
    assertEqual(got.type, s.block, `样本 (${s.x},${s.y},${s.z}) 方块`);
    assertEqual(got.direction, s.meta, `样本 (${s.x},${s.y},${s.z}) meta（含倒置 +2）`);
  }
});

test('末地城产物: ☠️ 梯子 215 格全部 facing=west → meta 0', async () => {
  const data = await loadStructure('endCity');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type === 'native_ladder') hist[b.direction] = (hist[b.direction] || 0) + 1;
  }
  assertDeepEqual(hist, LADDER_META_COUNTS);
});

test('末地城产物: palette 全部已注册 + 新方块已进 registry', async () => {
  const data = await loadStructure('endCity');
  const reg = await buildDefaultRegistry();
  for (const name of new Set(data.blocks.map((b) => b.type))) {
    assertTrue(reg.idOf(name) !== undefined, `palette 方块 "${name}" 未注册`);
  }
  for (const n of ['purpur_pillar', 'purpur_step', 'purpur_step_updown', 'purpur_slab',
    'purple_stained_glass_pane', 'magenta_stained_glass', 'magenta_wool',
    'end_rod', 'chorus_plant', 'chorus_flower']) {
    assertTrue(reg.idOf(n) !== undefined, `新方块 ${n} 未注册`);
  }
});

test('末地城产物: 平台层（归一化 y=14）覆盖率与浮空船列', async () => {
  const data = await loadStructure('endCity');
  const colMinNy = new Map();
  let floorCells = 0;
  for (const b of data.blocks) {
    if (b.y === END_CITY_FLOOR_ROW) floorCells++;
    const ck = `${b.x},${b.z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || b.y < lo) colMinNy.set(ck, b.y);
  }
  assertEqual(floorCells, 7939, '平台层（源 y=17）格数');
  let mainCols = 0, shipCols = 0;
  for (const lo of colMinNy.values()) {
    if (lo <= END_CITY_FLOOR_ROW) mainCols++; else shipCols++;
  }
  assertEqual(mainCols, MAIN_COLUMNS, '主岛列数（minNy ≤ FLOOR_ROW）');
  assertTrue(shipCols > 0, '浮空船列（minNy > FLOOR_ROW）必须存在，且不得补石墩');
});
