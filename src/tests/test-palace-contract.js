// src/tests/test-palace-contract.js — 宫殿产物契约（方案 2）
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md
// ☠️ 不 import tools/palace-fingerprint.mjs（依赖 node:fs，浏览器会整页白屏）。
//    冻结值在契约测试里逐字复制一份是正当重复（钉的正是两侧一致）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { loadStructure, STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { FENCE_CONN } from '../mesh/mesher.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import {
  PALACE_VARIANTS, PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X,
  PALACE_LOCAL_MIN_Z, PALACE_LOCAL_MAX_Z, PALACE_HALF_X, PALACE_HALF_Z,
  PALACE_FLOOR_ROW, PALACE_HEIGHT,
} from '../gen/structures/palace-data.js';

const CELLS = 20417;
const COLUMNS = 2704;
const PALETTE_SIZE = 121;
const TARGET_COUNTS = {
  smooth_quartz: 5650, white_concrete: 3231, smooth_quartz_slab: 1999, brick_wall: 1747,
  smooth_quartz_slab_updown: 1532, brown_carpet: 602, chiseled_quartz_block: 491,
  white_carpet: 402, white_terracotta: 346, quartz_pillar: 310, yellow_terracotta: 305,
  block_of_quartz: 250, sea_lantern: 216, quartz_bricks: 206, birch_fence: 163,
  bookshelf: 147, cherry_planks: 137, glass_pane: 115, smooth_quartz_step_updown: 103,
  iron: 102, birch_slab_updown: 101, smooth_quartz_step: 94, water: 92, chest: 89,
  glass_block: 82, light_gray_stained_glass: 82, birch_slab: 80, azalea_flowers: 78,
  quartz_step: 73, lantern: 71, end_rod: 62, cherry_trapdoor: 62, birch_trapdoor: 59,
  white_stained_glass_pane: 58, jungle_trapdoor: 56, vine: 51, ochre_froglight: 50,
  stripped_cherry_log: 50, pink_stained_glass: 48, grass: 47, spruce_trapdoor: 45,
  red_carpet: 44, quartz_step_updown: 41, cherry_fence: 35, amethyst_cluster: 33,
  verdant_froglight: 25, kelp_plant: 30, emerald: 30, chain: 27, cobblestone: 21,
  cherry_slab: 22, birch_step: 19, pink_concrete: 18, giant_cherry_leaves: 18,
  tinted_glass: 17, diamond: 17, short_grass: 16, spruce_door: 16, cherry_step: 16,
  black_wool: 15, lime_carpet: 15, white_wool: 15, purple_stained_glass_pane: 14,
  quartz_slab: 14, gold_block: 14, glowstone: 14, dead_brain_coral_fan: 13, iron_trapdoor: 12,
  stone: 12, piston: 11, obsidian: 11, acacia_trapdoor: 11, kelp: 11,
  budding_amethyst: 10, pink_stained_glass_pane: 10, potted_red_tulip: 9,
  potted_flowering_azalea_bush: 9, potted_blue_orchid: 9, brown_wool: 8, pink_carpet: 8,
  sea_pickle: 8, stone_diorite: 8, oxidized_cut_copper: 8, diorite_wall: 8, black_concrete: 8,
  potted_azure_bluet: 8, rose_bush: 8, lime_wool: 7, spruce_step_updown: 7,
  dark_oak_door: 6, brain_coral_fan: 6, seagrass: 6, acacia_door: 6, peony: 6, lilac: 6,
  tube_coral: 5, fire_coral_fan: 5, iron_door: 4, birch_door: 4, cherry_step_updown: 4,
  bubble_coral_fan: 4, spruce_step: 4, oak_door: 4, potted_cherry_sapling: 3,
  horn_coral_fan: 3, birch_log: 3, lava: 3, dirt: 2, quartz_slab_updown: 2,
  jungle_door: 2, black_stained_glass_pane: 2, flower_pot: 2, native_ladder: 2,
  block_of_quartz_dup: 0, stone_diorite_step: 2, potted_bamboo: 1, pink_wool: 1,
  native_snow_layer: 4, native_planks_spruce: 15, planks: 24, native_log_spruce: 2,
};
delete TARGET_COUNTS.block_of_quartz_dup;

const STAIR_ORIENT_COUNTS = { 0: 61, 1: 56, 2: 53, 3: 38 };
const STAIR_UPDOWN_ORIENT_COUNTS = { 0: 44, 1: 41, 2: 36, 3: 34 };
const PANE_MASK_COUNTS = { 0: 14, 1: 2, 2: 3, 4: 3, 5: 96, 8: 3, 10: 75, 13: 2, 14: 1 };
const WALL_MASK_COUNTS = { 0: 6, 2: 2, 6: 1, 7: 1, 11: 4, 13: 6, 14: 2, 15: 1733 };
const FENCE_MASK_COUNTS = { 0: 35, 1: 6, 2: 8, 3: 3, 4: 5, 5: 55, 6: 5, 8: 2, 9: 3, 10: 67, 11: 2, 12: 3, 14: 2, 15: 2 };
const TRAPDOOR_META_COUNTS = { 0: 13, 1: 12, 2: 2, 3: 49, 4: 30, 5: 20, 6: 21, 7: 19, 8: 23, 9: 8, 10: 5, 11: 20, 12: 6, 13: 4, 14: 7, 15: 6 };
const LANTERN_META_COUNTS = { 0: 22, 1: 49 };
const CHAIN_META_COUNTS = { 0: 25, 1: 2 };
const CHEST_ORIENT_COUNTS = { 0: 19, 1: 9, 2: 56, 3: 5 };
const DOOR_ORIENT_COUNTS = { 0: 20, 2: 14, 3: 8 };

test('宫殿产物: STRUCTURE_FILES 已注册且变体名一致', () => {
  assertEqual(STRUCTURE_FILES.palace, 'palace.json', '漏注册 ⇒ rasterizeStructure 静默 0 格');
  assertEqual([...PALACE_VARIANTS].join(','), 'palace');
  assertEqual(PALACE_FLOOR_ROW, 1);
  assertEqual(PALACE_HEIGHT, 17);
  assertEqual(PALACE_HALF_X, 25);
  assertEqual(PALACE_HALF_Z, 35);
});

test('宫殿产物: 20417 格 / 2704 列 / palette 121 种 / 逐目标格数逐项相符', async () => {
  const data = await loadStructure('palace');
  assertEqual(data.floorRow, PALACE_FLOOR_ROW, 'floorRow 三处一致');
  assertEqual(data.blocks.length, CELLS, '格数（19,963 保留 + 217 丢弃后）');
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
  assertEqual(mxy, PALACE_HEIGHT, '归一化最高 y=17');
  assertEqual(mnx, PALACE_LOCAL_MIN_X, '本地 x 下界');
  assertEqual(mxx, PALACE_LOCAL_MAX_X, '本地 x 上界');
  assertEqual(mnz, PALACE_LOCAL_MIN_Z, '本地 z 下界');
  assertEqual(mxz, PALACE_LOCAL_MAX_Z, '本地 z 上界');
  for (const [name, want] of Object.entries(TARGET_COUNTS)) {
    assertEqual(counts[name] || 0, want, `"${name}" 格数`);
  }
  assertEqual(counts.air || 0, 0, '不得写显式 air（会清掉既有地形）');
});

test('宫殿产物: ☠️ 玻璃板逐连接掩码保真', async () => {
  const data = await loadStructure('palace');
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

test('宫殿产物: ☠️ 台阶逐 orient 保真（正置 / 倒置）', async () => {
  const data = await loadStructure('palace');
  const down = {}, up = {};
  for (const b of data.blocks) {
    if (b.type.endsWith('_step')) down[b.direction] = (down[b.direction] || 0) + 1;
    if (b.type.endsWith('_step_updown')) up[b.direction] = (up[b.direction] || 0) + 1;
  }
  assertDeepEqual(down, STAIR_ORIENT_COUNTS);
  assertDeepEqual(up, STAIR_UPDOWN_ORIENT_COUNTS);
  const byKey = new Map(data.blocks.map((b) => [`${b.x},${b.y},${b.z}`, b]));
  for (const s of [
    { x: -5, y: 1, z: -24, block: 'smooth_quartz_step', meta: 2 },
    { x: -2, y: 1, z: -15, block: 'smooth_quartz_step', meta: 3 },
    { x: -4, y: 2, z: -18, block: 'smooth_quartz_step_updown', meta: 0 },
    { x: 18, y: 2, z: -23, block: 'cherry_step', meta: 3 },
  ]) {
    const got = byKey.get(`${s.x},${s.y},${s.z}`);
    assertTrue(!!got, `台阶样本 (${s.x},${s.y},${s.z}) 必须存在`);
    assertEqual(got.type, s.block, `样本 (${s.x},${s.y},${s.z}) 方块`);
    assertEqual(got.direction, s.meta, `样本 (${s.x},${s.y},${s.z}) meta（含倒置 +2）`);
  }
});

test('宫殿产物: 墙 / 栅栏掩码 / 活板门 meta / 灯笼 / 链 / 箱子 / 门逐项保真', async () => {
  const data = await loadStructure('palace');
  const wall = {}, fence = {}, trap = {}, lantern = {}, chain = {}, chest = {}, door = {};
  for (const b of data.blocks) {
    if (b.type.endsWith('_wall')) wall[(b.direction >> 2) & 15] = (wall[(b.direction >> 2) & 15] || 0) + 1;
    if (b.type.endsWith('_fence')) fence[(b.direction >> 2) & 15] = (fence[(b.direction >> 2) & 15] || 0) + 1;
    if (b.type.endsWith('_trapdoor')) trap[b.direction] = (trap[b.direction] || 0) + 1;
    if (b.type === 'lantern') lantern[b.direction] = (lantern[b.direction] || 0) + 1;
    if (b.type === 'chain') chain[b.direction] = (chain[b.direction] || 0) + 1;
    if (b.type === 'chest') chest[b.direction] = (chest[b.direction] || 0) + 1;
    if (b.type.endsWith('_door')) door[b.direction] = (door[b.direction] || 0) + 1;
  }
  assertDeepEqual(wall, WALL_MASK_COUNTS);
  assertDeepEqual(fence, FENCE_MASK_COUNTS);
  assertDeepEqual(trap, TRAPDOOR_META_COUNTS);
  assertDeepEqual(lantern, LANTERN_META_COUNTS);
  assertDeepEqual(chain, CHAIN_META_COUNTS);
  assertDeepEqual(chest, CHEST_ORIENT_COUNTS);
  assertDeepEqual(door, DOOR_ORIENT_COUNTS);
});

test('宫殿产物: palette 全部已注册 + 83 个新方块已进 registry', async () => {
  const data = await loadStructure('palace');
  const reg = await buildDefaultRegistry();
  for (const name of new Set(data.blocks.map((b) => b.type))) {
    assertTrue(reg.idOf(name) !== undefined, `palette 方块 "${name}" 未注册`);
  }
  for (const n of ['smooth_quartz', 'brick_wall', 'lantern', 'chain', 'cherry_planks',
    'white_concrete', 'brown_carpet', 'smooth_quartz_step_updown', 'potted_blue_orchid']) {
    assertTrue(reg.idOf(n) !== undefined, `新方块 ${n} 未注册`);
  }
});

test('宫殿产物: 地台层（归一化 y=1）列数与 colMinNy 分布', async () => {
  const data = await loadStructure('palace');
  const colMinNy = new Map();
  for (const b of data.blocks) {
    const ck = `${b.x},${b.z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || b.y < lo) colMinNy.set(ck, b.y);
  }
  const hist = {};
  for (const v of colMinNy.values()) hist[v] = (hist[v] || 0) + 1;
  assertDeepEqual(hist, { 1: 2600, 2: 11, 3: 1, 4: 15, 5: 64, 6: 3, 10: 2, 11: 8 });
});
