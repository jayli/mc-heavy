// src/tests/test-end-city-blocks.js — 末地城 10 个新方块与 2 样新几何的声明契约
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { TEMPLATES, collisionBoxesOf, FENCE_CONN } from '../mesh/mesher.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';

const NEW_BLOCKS = [
  'purpur_pillar', 'purpur_step', 'purpur_step_updown', 'purpur_slab',
  'purple_stained_glass_pane', 'magenta_stained_glass', 'magenta_wool',
  'end_rod', 'chorus_plant', 'chorus_flower',
];

test('末地城: 10 个新方块全部末尾追加（additionally id 不前移）', () => {
  for (const name of NEW_BLOCKS) {
    const idx = BLOCKS.findIndex((b) => b.name === name);
    assertTrue(idx >= 205, `${name} 必须末尾追加（idx=${idx}），否则旧存档方块 id 错位`);
  }
  assertEqual(BLOCKS[0].name, 'air', 'air 必须保持 index 0');
});

test('末地城: 紫珀族声明契约（柱/正倒置台阶/半砖）', () => {
  const pillar = BLOCKS.find((x) => x.name === 'purpur_pillar');
  assertEqual(pillar.geometry, 'box');
  assertEqual(pillar.cullMode, 'opaque');
  assertEqual(pillar.orientationModes, 0);

  for (const [name, geom] of [
    ['purpur_step', 'cobblestone_step'],
    ['purpur_step_updown', 'cobblestone_step_updown'],
  ]) {
    const b = BLOCKS.find((x) => x.name === name);
    assertTrue(!!b, `${name} 未声明`);
    assertEqual(b.geometry, geom, `${name} 几何`);
    assertEqual(b.cullMode, 'cutout');
    assertEqual(b.opaque, false, '☠️ 非 box 几何必须显式 opaque:false');
    assertEqual(b.orientationModes, 4, '台阶要 4 朝向');
  }
  const slab = BLOCKS.find((x) => x.name === 'purpur_slab');
  assertEqual(slab.geometry, 'half_block');
  assertEqual(slab.cullMode, 'cutout');
  assertEqual(slab.opaque, false);
  assertEqual(slab.orientationModes, 0);
});

test('末地城: 玻璃板 / 品红玻璃 / 羊毛 / 末地烛 / 紫颂声明', () => {
  const pane = BLOCKS.find((x) => x.name === 'purple_stained_glass_pane');
  assertEqual(pane.geometry, 'pane');
  assertEqual(pane.cullMode, 'transparent');
  assertEqual(pane.opaque, false);
  assertEqual(pane.orientationModes, 0, '☠️ 连接掩码族必须 0（形态由 meta bit2~5 表达）');

  const mg = BLOCKS.find((x) => x.name === 'magenta_stained_glass');
  assertEqual(mg.geometry, 'box');
  assertEqual(mg.cullMode, 'transparent');

  const wool = BLOCKS.find((x) => x.name === 'magenta_wool');
  assertEqual(wool.geometry, 'box');
  assertEqual(wool.cullMode, 'opaque');

  const rod = BLOCKS.find((x) => x.name === 'end_rod');
  assertEqual(rod.geometry, 'end_rod');
  assertEqual(rod.cullMode, 'cutout');
  assertEqual(rod.opaque, false);
  assertEqual(rod.emissive, 14);

  const plant = BLOCKS.find((x) => x.name === 'chorus_plant');
  assertEqual(plant.geometry, 'vertical_pillar');
  assertEqual(plant.cullMode, 'cutout');
  assertEqual(plant.opaque, false);
  const flower = BLOCKS.find((x) => x.name === 'chorus_flower');
  assertEqual(flower.geometry, 'box');
  assertEqual(flower.cullMode, 'opaque');
});

test('末地城: FACES_DATA 映射齐全（不静默 fallback stone）', () => {
  assertEqual(FACES_DATA.purpur_pillar[0], 'purpur_pillar');
  assertEqual(FACES_DATA.purpur_pillar[2], 'purpur_pillar_top');
  for (const n of ['purpur_step', 'purpur_step_updown', 'purpur_slab']) {
    assertEqual(FACES_DATA[n], 'purpur_block', `${n} 复用既有 purpur_block tile`);
  }
  assertEqual(FACES_DATA.purple_stained_glass_pane, 'purple_stained_glass');
  assertEqual(FACES_DATA.magenta_stained_glass, 'magenta_stained_glass');
  assertEqual(FACES_DATA.magenta_wool, 'magenta_wool');
  assertEqual(FACES_DATA.end_rod, 'end_rod');
  assertEqual(FACES_DATA.chorus_plant, 'chorus_plant');
  assertEqual(FACES_DATA.chorus_flower, 'chorus_flower');
});

test('末地城: 新几何 pane / end_rod 存在且碰撞盒形状正确', async () => {
  assertTrue(!!TEMPLATES.pane, 'TEMPLATES.pane 不存在');
  assertTrue(!!TEMPLATES.end_rod, 'TEMPLATES.end_rod 不存在');
  // pane 孤柱档 = 中柱 [7/16,9/16]² 全高
  const paneBox = collisionBoxesOf('pane');
  assertEqual(JSON.stringify(paneBox), JSON.stringify([[0.4375, 0, 0.4375, 0.5625, 1, 0.5625]]));
  // end_rod = 底座 + 细杆 两个盒
  const rodBox = collisionBoxesOf('end_rod');
  assertEqual(rodBox.length, 2, 'end_rod 两个盒（底座 + 细杆）');
  // 注册表能拿到几何名
  const reg = await buildDefaultRegistry();
  assertEqual(reg.geometryNameOf(reg.idOf('purple_stained_glass_pane')), 'pane');
  assertEqual(reg.geometryNameOf(reg.idOf('end_rod')), 'end_rod');
  // FENCE_CONN 低 2 位必须为空（pane 同样不能和 orient 打架）
  for (const k of ['north', 'east', 'south', 'west']) {
    assertEqual((FENCE_CONN[k] & 3), 0, `FENCE_CONN.${k} 不得落在低 2 位`);
  }
});
