// src/tests/test-xiuxian-contract.js — 修仙山庄产物契约（1:1 原尺寸）
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md
// ☠️ 不 import tools/xiuxian-fingerprint.mjs（依赖 node:fs，浏览器会整页白屏）。
//    冻结值在契约测试里逐字复制一份是正当重复（钉的正是两侧一致）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { loadStructure, STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { FENCE_CONN } from '../mesh/mesher.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import {
  XIUXIAN_VARIANTS, XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X,
  XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z, XIUXIAN_HALF_X, XIUXIAN_HALF_Z,
  XIUXIAN_FLOOR_ROW, XIUXIAN_HEIGHT,
} from '../gen/structures/xiuxian-data.js';

const CELLS = 1326425;
const COLUMNS = 30040;
const PALETTE_SIZE = 76;
const TARGET_COUNTS = {
  stone: 729444, andesite: 363746, tuff: 148302, deepslate_tiles: 11932,
  polished_andesite: 9540, stone_bricks: 8030, native_leaves_spruce_warm: 7137,
  native_planks_spruce: 6736, mossy_cobblestone: 6431, smooth_stone: 4816,
  white_concrete: 4298, polished_blackstone: 3430, moss_block: 3353, grass: 2863,
  deepslate_bricks: 2601, cobblestone: 2506, deepslate_brick_slab: 1565,
  deepslate_tile_slab: 1369, stone_brick_step: 954, leaves: 792, stone_brick_wall: 740,
  deepslate_brick_slab_updown: 679, light_gray_stained_glass_pane: 494,
  dark_oak_fence: 498, smooth_quartz: 354, dark_planks: 333, chiseled_stone_bricks: 323,
  deepslate_tile_step: 264, native_log_spruce: 263, lantern: 244,
  light_blue_stained_glass: 211, deepslate_brick_wall: 202, chiseled_polished_blackstone: 174,
  gray_stained_glass: 143, chain: 142, clay: 133, polished_blackstone_step_updown: 123,
  polished_blackstone_step: 8, bookshelf: 128, iron_bars: 113, stripped_dark_oak_log: 112,
  gray_carpet: 107, bamboo: 96, water: 91, deepslate_tile_wall: 73,
  chiseled_deepslate: 56, dark_oak_step: 56, block_of_quartz: 48, spruce_wood: 44,
  dark_oak_door: 36, spruce_door: 4, light_gray_carpet: 36, spruce_step: 31, fern: 28, azalea: 24,
  white_stained_glass: 21, barrel: 18, oxeye_daisy: 16, spruce_slab_updown: 14,
  bed_head: 12, bed_tail: 12, blue_orchid: 12, azure_bluet: 12, decorated_pot: 8,
  target: 8, lilypad: 5, flowering_azalea: 4, water_cauldron: 4, smoker: 4,
  brewing_stand: 4, chiseled_quartz_block: 4, lectern: 3, chest: 3, potted_fern: 2,
  end_rod: 2, cartography_table: 1,
};

const STAIR_ORIENT_COUNTS = { 0: 200, 1: 75, 2: 196, 3: 842 };
const STAIR_UPDOWN_ORIENT_COUNTS = { 1: 61, 3: 62 };
const PANE_MASK_COUNTS = { 0: 5, 1: 34, 2: 153, 3: 24, 4: 35, 6: 19, 7: 12, 8: 156, 9: 21, 11: 2, 12: 19, 13: 12, 14: 2 };
const WALL_MASK_COUNTS = { 0: 1015 };
const FENCE_MASK_COUNTS = { 0: 209, 1: 21, 2: 1, 3: 1, 4: 10, 5: 45, 8: 1, 10: 154, 11: 22, 14: 20, 15: 14 };
const LANTERN_META_COUNTS = { 0: 198, 1: 46 };
const CHAIN_META_COUNTS = { 1: 114, 2: 28 }; // 1=沿 X / 2=沿 Z（天桥下链 2026-12-21 修）
const DOOR_ORIENT_COUNTS = { 1: 6, 3: 32, 4: 2 }; // 2026-12-21 用户修门叠加层：多 2 格 spruce_door meta4（开）

test('修仙山庄产物: STRUCTURE_FILES 已注册且变体名一致', () => {
  assertEqual(STRUCTURE_FILES.xiuxian, 'xiuxian.json', '漏注册 ⇒ rasterizeStructure 静默 0 格');
  assertEqual([...XIUXIAN_VARIANTS].join(','), 'xiuxian');
  assertEqual(XIUXIAN_FLOOR_ROW, 1);
  assertEqual(XIUXIAN_HEIGHT, 153);
  assertEqual(XIUXIAN_HALF_X, 91);
  assertEqual(XIUXIAN_HALF_Z, 93);
});

test('修仙山庄产物: 1326425 格 / 30040 列 / palette 75 种 / 逐目标格数逐项相符', async () => {
  const data = await loadStructure('xiuxian');
  assertEqual(data.floorRow, XIUXIAN_FLOOR_ROW, 'floorRow 三处一致');
  assertEqual(data.blocks.length, CELLS, '格数（1:1 全量，丢弃 0）');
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
  assertEqual(mxy, XIUXIAN_HEIGHT, '归一化最高 y=153');
  assertEqual(mnx, XIUXIAN_LOCAL_MIN_X, '本地 x 下界');
  assertEqual(mxx, XIUXIAN_LOCAL_MAX_X, '本地 x 上界');
  assertEqual(mnz, XIUXIAN_LOCAL_MIN_Z, '本地 z 下界');
  assertEqual(mxz, XIUXIAN_LOCAL_MAX_Z, '本地 z 上界');
  for (const [name, want] of Object.entries(TARGET_COUNTS)) {
    assertEqual(counts[name] || 0, want, `"${name}" 格数`);
  }
  assertEqual(counts.air || 0, 0, '不得写显式 air（会清掉既有地形）');
});

test('修仙山庄产物: ☠️ 玻璃板/铁栏杆逐连接掩码保真', async () => {
  const data = await loadStructure('xiuxian');
  const hist = {};
  for (const b of data.blocks) {
    if (!b.type.endsWith('_pane')) continue;
    const m = (b.direction >> 2) & 15;
    hist[m] = (hist[m] || 0) + 1;
  }
  assertDeepEqual(hist, PANE_MASK_COUNTS);
  assertEqual(FENCE_CONN.north, 1 << 2);
  assertEqual(FENCE_CONN.east, 1 << 3);
  assertEqual(FENCE_CONN.south, 1 << 4);
  assertEqual(FENCE_CONN.west, 1 << 5);
});

test('修仙山庄产物: ☠️ 台阶逐 orient 保真（正置 / 倒置）', async () => {
  const data = await loadStructure('xiuxian');
  const down = {}, up = {};
  for (const b of data.blocks) {
    if (b.type.endsWith('_step')) down[b.direction] = (down[b.direction] || 0) + 1;
    if (b.type.endsWith('_step_updown')) up[b.direction] = (up[b.direction] || 0) + 1;
  }
  assertDeepEqual(down, STAIR_ORIENT_COUNTS);
  assertDeepEqual(up, STAIR_UPDOWN_ORIENT_COUNTS);
});

test('修仙山庄产物: 墙 / 栅栏 / 灯笼 / 链 / 门逐项保真', async () => {
  const data = await loadStructure('xiuxian');
  const wall = {}, fence = {}, lantern = {}, chain = {}, door = {};
  for (const b of data.blocks) {
    if (b.type.endsWith('_wall')) wall[(b.direction >> 2) & 15] = (wall[(b.direction >> 2) & 15] || 0) + 1;
    if (b.type.endsWith('_fence')) fence[(b.direction >> 2) & 15] = (fence[(b.direction >> 2) & 15] || 0) + 1;
    if (b.type === 'lantern') lantern[b.direction] = (lantern[b.direction] || 0) + 1;
    if (b.type === 'chain') chain[b.direction] = (chain[b.direction] || 0) + 1;
    if (b.type.endsWith('_door')) door[b.direction] = (door[b.direction] || 0) + 1;
  }
  assertDeepEqual(wall, WALL_MASK_COUNTS);
  assertDeepEqual(fence, FENCE_MASK_COUNTS);
  assertDeepEqual(lantern, LANTERN_META_COUNTS);
  assertDeepEqual(chain, CHAIN_META_COUNTS);
  assertDeepEqual(door, DOOR_ORIENT_COUNTS);
});

test('修仙山庄产物: 用户修门叠加层已并入（4 格 spruce_door：x=-1 meta4 / x=0 meta1）', async () => {
  const data = await loadStructure('xiuxian');
  const byKey = new Map(data.blocks.map((b) => [`${b.x},${b.y},${b.z}`, b]));
  // 来源：用户进度包 seed 9364676（2026-12-21）重装天桥附近的两格宽门：
  // 本地 (-1/0, 53/54, -21)，原 dark_oak_door meta 3 → spruce_door（x=-1 两格 meta4 开 / x=0 两格 meta1 关）
  for (const [x, y, z, meta] of [[-1, 53, -21, 4], [-1, 54, -21, 4], [0, 53, -21, 1], [0, 54, -21, 1]]) {
    const b = byKey.get(`${x},${y},${z}`);
    assertTrue(!!b, `修门格 (${x},${y},${z}) 必须存在`);
    assertEqual(b.type, 'spruce_door', `修门格 (${x},${y},${z}) 方块`);
    assertEqual(b.direction, meta, `修门格 (${x},${y},${z}) meta`);
  }
});

test('修仙山庄产物: palette 全部已注册 + 新方块已进 registry', async () => {
  const data = await loadStructure('xiuxian');
  const reg = await buildDefaultRegistry();
  for (const name of new Set(data.blocks.map((b) => b.type))) {
    assertTrue(reg.idOf(name) !== undefined, `palette 方块 "${name}" 未注册`);
  }
  for (const n of ['andesite', 'deepslate_tiles', 'polished_blackstone', 'deepslate_brick_slab',
    'light_gray_stained_glass_pane', 'bamboo', 'barrel', 'lectern', 'deepslate_tile_step_updown']) {
    assertTrue(reg.idOf(n) !== undefined, `新方块 ${n} 未注册`);
  }
});

test('修仙山庄产物: 地台层（归一化 y=1）列数与 colMinNy 分布', async () => {
  const data = await loadStructure('xiuxian');
  const colMinNy = new Map();
  for (const b of data.blocks) {
    const ck = `${b.x},${b.z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || b.y < lo) colMinNy.set(ck, b.y);
  }
  const hist = {};
  for (const v of colMinNy.values()) hist[v] = (hist[v] || 0) + 1;
  assertDeepEqual(hist, { 1: 29844, 2: 51, 3: 42, 4: 26, 5: 12, 6: 13, 7: 14, 8: 6, 9: 2, 10: 2, 12: 2, 13: 13, 14: 12, 48: 1 });
});
