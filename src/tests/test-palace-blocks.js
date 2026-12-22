// src/tests/test-palace-blocks.js — 宫殿 83 个新方块与 6 样新几何的声明契约（方案 2）
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { TEMPLATES, collisionBoxesOf, FENCE_CONN } from '../mesh/mesher.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';

const NEW_BLOCKS = [
  'smooth_quartz', 'chiseled_quartz_block', 'quartz_pillar', 'white_concrete', 'pink_concrete',
  'black_concrete', 'white_wool', 'brown_wool', 'black_wool', 'lime_wool', 'cherry_planks',
  'stripped_cherry_log', 'bookshelf', 'pearlescent_froglight', 'verdant_froglight',
  'light_gray_stained_glass', 'pink_stained_glass', 'tinted_glass', 'budding_amethyst',
  'smooth_quartz_slab', 'smooth_quartz_slab_updown', 'birch_slab', 'birch_slab_updown',
  'cherry_slab', 'quartz_slab', 'quartz_slab_updown',
  'smooth_quartz_step', 'smooth_quartz_step_updown', 'quartz_step', 'quartz_step_updown',
  'birch_step', 'cherry_step', 'cherry_step_updown', 'spruce_step', 'spruce_step_updown',
  'brown_carpet', 'white_carpet', 'red_carpet', 'lime_carpet', 'pink_carpet',
  'brick_wall', 'diorite_wall', 'birch_fence', 'cherry_fence',
  'spruce_door', 'acacia_door', 'birch_door', 'iron_door', 'oak_door', 'jungle_door',
  'cherry_trapdoor', 'birch_trapdoor', 'jungle_trapdoor', 'spruce_trapdoor',
  'iron_trapdoor', 'acacia_trapdoor',
  'glass_pane', 'white_stained_glass_pane', 'pink_stained_glass_pane', 'black_stained_glass_pane',
  'lantern', 'chain', 'amethyst_cluster', 'dead_brain_coral_fan', 'sea_pickle', 'brain_coral_fan',
  'fire_coral_fan', 'tube_coral', 'bubble_coral_fan', 'horn_coral_fan',
  'kelp_plant', 'kelp', 'seagrass', 'rose_bush', 'peony', 'lilac', 'flower_pot',
  'potted_flowering_azalea_bush', 'potted_blue_orchid', 'potted_azure_bluet',
  'potted_red_tulip', 'potted_cherry_sapling', 'potted_bamboo',
];

test('宫殿: 83 个新方块全部末尾追加（id 不前移）', () => {
  assertEqual(NEW_BLOCKS.length, 83, '清单数 = 83');
  assertEqual(BLOCKS.length, 215 + 83 + 4 + 44 + 1, 'BLOCKS = 215 + 83 宫殿 + 4 开关引线 + 44 修仙山庄（2026-12-21）+ 1 核弹（2026-12-22）');
  for (const name of NEW_BLOCKS) {
    const idx = BLOCKS.findIndex((b) => b.name === name);
    assertTrue(idx >= 215, `${name} 必须末尾追加（idx=${idx}），否则旧存档方块 id 错位`);
  }
  assertEqual(BLOCKS[0].name, 'air', 'air 必须保持 index 0');
});

test('宫殿: 台阶 / 半砖声明契约（cobblestone_step 复用 + 倒置档）', () => {
  for (const [name, geom] of [
    ['smooth_quartz_step', 'cobblestone_step'],
    ['smooth_quartz_step_updown', 'cobblestone_step_updown'],
    ['quartz_step', 'cobblestone_step'],
    ['quartz_step_updown', 'cobblestone_step_updown'],
    ['cherry_step_updown', 'cobblestone_step_updown'],
  ]) {
    const b = BLOCKS.find((x) => x.name === name);
    assertTrue(!!b, `${name} 未声明`);
    assertEqual(b.geometry, geom, `${name} 几何`);
    assertEqual(b.cullMode, 'cutout');
    assertEqual(b.opaque, false, '☠️ 非 box 几何必须显式 opaque:false');
    assertEqual(b.orientationModes, 4, '台阶要 4 朝向');
  }
  for (const [name, geom] of [
    ['smooth_quartz_slab', 'half_block'],
    ['smooth_quartz_slab_updown', 'half_block_updown'],
    ['birch_slab', 'half_block'],
    ['quartz_slab_updown', 'half_block_updown'],
  ]) {
    const b = BLOCKS.find((x) => x.name === name);
    assertTrue(!!b, `${name} 未声明`);
    assertEqual(b.geometry, geom, `${name} 几何`);
    assertEqual(b.cullMode, 'cutout');
    assertEqual(b.opaque, false);
    assertEqual(b.orientationModes, 0);
  }
});

test('宫殿: 6 样新几何（carpet / trapdoor / lantern / chain / flower_pot / potted）', async () => {
  for (const g of ['carpet', 'trapdoor', 'trapdoor_top', 'trapdoor_open', 'lantern',
    'lantern_hanging', 'chain', 'chain_x', 'chain_z', 'flower_pot', 'potted']) {
    assertTrue(!!TEMPLATES[g], `TEMPLATES.${g} 不存在`);
  }
  // 地毯碰撞盒 = 1/16 薄层
  assertEqual(JSON.stringify(collisionBoxesOf('carpet')),
    JSON.stringify([[0, 0, 0, 1, 0.0625, 1]]));
  // 活板门 = 3/16 薄板
  assertEqual(JSON.stringify(collisionBoxesOf('trapdoor')),
    JSON.stringify([[0, 0, 0, 1, 0.1875, 1]]));
  // 灯笼两档（立地 / 挂顶）都有模板
  assertTrue(TEMPLATES.lantern.length > 0 && TEMPLATES.lantern_hanging.length > 0);
  // 锁链竖 / 横
  assertEqual(TEMPLATES.chain.length, 2, '锁链 = 两片交叉');
  assertEqual(TEMPLATES.chain_x.length, 2);
  assertEqual(TEMPLATES.chain_z.length, 2, '锁链沿 Z 档（2026-12-21 修仙天桥）');
  // 盆栽逐 quad tile 覆盖：盆体 quad 带 q.tile='flower_pot'
  assertTrue(TEMPLATES.potted.some((q) => q.tile === 'flower_pot'), '盆体 quad 必须带 q.tile');
  const reg = await buildDefaultRegistry();
  assertEqual(reg.geometryNameOf(reg.idOf('brown_carpet')), 'carpet');
  assertEqual(reg.geometryNameOf(reg.idOf('cherry_trapdoor')), 'trapdoor');
  assertEqual(reg.geometryNameOf(reg.idOf('lantern')), 'lantern');
  assertEqual(reg.geometryNameOf(reg.idOf('chain')), 'chain');
  assertEqual(reg.geometryNameOf(reg.idOf('flower_pot')), 'flower_pot');
  assertEqual(reg.geometryNameOf(reg.idOf('potted_blue_orchid')), 'potted');
});

test('宫殿: 连接掩码族 orientationModes 必须 0（形态由 meta bit2~5 表达）', () => {
  for (const name of ['brick_wall', 'diorite_wall', 'birch_fence', 'cherry_fence',
    'glass_pane', 'white_stained_glass_pane', 'pink_stained_glass_pane', 'black_stained_glass_pane']) {
    const b = BLOCKS.find((x) => x.name === name);
    assertTrue(!!b, `${name} 未声明`);
    assertEqual(b.orientationModes, 0, `${name} 连接掩码族 orientationModes 必须 0`);
  }
  for (const k of ['north', 'east', 'south', 'west']) {
    assertEqual((FENCE_CONN[k] & 3), 0, `FENCE_CONN.${k} 不得落在低 2 位`);
  }
});

test('宫殿: FACES_DATA 映射齐全（不静默 fallback stone）', () => {
  for (const name of NEW_BLOCKS) {
    assertTrue(!!FACES_DATA[name], `${name} 缺 FACES_DATA 映射`);
  }
  assertEqual(FACES_DATA.smooth_quartz, 'quartz_block_bottom');
  assertEqual(FACES_DATA.chiseled_quartz_block[2], 'chiseled_quartz_block_top');
  assertEqual(FACES_DATA.quartz_pillar[2], 'quartz_pillar_top');
  assertEqual(FACES_DATA.brick_wall, 'Bricks', '砖墙复用既有 Bricks tile');
  assertEqual(FACES_DATA.pink_carpet, 'Pink_Wool', '☠️ macOS 大小写：复用既有 Pink_Wool');
  assertEqual(FACES_DATA.potted_azure_bluet, 'Azure_Bluet', '☠️ 复用既有 Azure_Bluet');
});
