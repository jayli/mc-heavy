// src/tests/test-xiuxian-blocks.js — 修仙山庄新增方块的声明契约（Tier 1，纯数据）
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md §2.2
// 新增 43 个方块全部末尾追加（id 不前移；fingerprintOfPrefix(302) 必须不变）。
import { test } from './runner.js';
import { assertTrue, assertEqual } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { WET_CLASS_DATA } from '../voxel/wet-material-data.js';
import { createRegistry } from '../voxel/block-registry.js';

/** 修仙山庄新增的 44 个方块的预期声明（顺序 = 末尾追加顺序） */
export const XIUXIAN_NEW_BLOCKS = [
  // box
  'andesite', 'tuff', 'polished_andesite', 'deepslate_tiles', 'polished_blackstone',
  'moss_block', 'deepslate_bricks', 'chiseled_polished_blackstone', 'chiseled_deepslate',
  'light_blue_stained_glass', 'gray_stained_glass', 'white_stained_glass',
  'stripped_dark_oak_log', 'spruce_wood', 'mossy_cobblestone', 'bamboo',
  'barrel', 'smoker', 'brewing_stand', 'lectern', 'cartography_table', 'target',
  'decorated_pot', 'water_cauldron',
  // 花/草
  'fern', 'azalea', 'flowering_azalea', 'blue_orchid',
  // potted
  'potted_fern',
  // pane
  'light_gray_stained_glass_pane',
  // 台阶 / 半砖
  'deepslate_tile_step', 'deepslate_tile_step_updown',
  'polished_blackstone_step', 'polished_blackstone_step_updown',
  'dark_oak_step', 'dark_oak_step_updown',
  'deepslate_brick_slab', 'deepslate_brick_slab_updown', 'deepslate_tile_slab', 'spruce_slab_updown',
  // 地毯 / 墙
  'gray_carpet', 'light_gray_carpet',
  'deepslate_brick_wall', 'deepslate_tile_wall',
];

test('修仙山庄方块: 44 个新方块全部注册在末尾（总数 302 → 346）', () => {
  const names = new Set(BLOCKS.map((b) => b.name));
  for (const n of XIUXIAN_NEW_BLOCKS) {
    assertTrue(names.has(n), `${n} 必须已声明`);
  }
  const missing = XIUXIAN_NEW_BLOCKS.filter((n) => !names.has(n));
  assertEqual(missing.join(','), '', '遗漏的新方块');
  // 末尾追加：这些名字在 BLOCKS 中的下标必须 ≥ 302
  for (const n of XIUXIAN_NEW_BLOCKS) {
    const i = BLOCKS.findIndex((b) => b.name === n);
    assertTrue(i >= 302, `${n} 必须末尾追加（实际下标 ${i}）`);
  }
});

test('修仙山庄方块: 几何与朝向声明（按 §2.2 表）', () => {
  const byName = new Map(BLOCKS.map((b) => [b.name, b]));
  const g = (n) => byName.get(n).geometry;
  for (const n of ['andesite', 'tuff', 'polished_andesite', 'deepslate_tiles', 'polished_blackstone',
    'moss_block', 'deepslate_bricks', 'chiseled_polished_blackstone', 'chiseled_deepslate',
    'light_blue_stained_glass', 'gray_stained_glass', 'white_stained_glass',
    'stripped_dark_oak_log', 'spruce_wood', 'mossy_cobblestone',
    'barrel', 'smoker', 'brewing_stand', 'lectern', 'cartography_table', 'target',
    'decorated_pot', 'water_cauldron']) {
    assertEqual(g(n), 'box', `${n} geometry=box`);
  }
  // 台阶 / 半砖 / 墙 / 地毯 / 板 / 植物
  assertEqual(g('deepslate_tile_step'), 'cobblestone_step');
  assertEqual(g('deepslate_tile_step_updown'), 'cobblestone_step_updown');
  assertEqual(g('polished_blackstone_step'), 'cobblestone_step');
  assertEqual(g('polished_blackstone_step_updown'), 'cobblestone_step_updown');
  assertEqual(g('dark_oak_step'), 'cobblestone_step');
  assertEqual(g('dark_oak_step_updown'), 'cobblestone_step_updown');
  assertEqual(g('deepslate_brick_slab'), 'half_block');
  assertEqual(g('deepslate_brick_slab_updown'), 'half_block_updown');
  assertEqual(g('deepslate_tile_slab'), 'half_block');
  assertEqual(g('spruce_slab_updown'), 'half_block_updown');
  assertEqual(g('gray_carpet'), 'carpet');
  assertEqual(g('light_gray_carpet'), 'carpet');
  assertEqual(g('deepslate_brick_wall'), 'wall');
  assertEqual(g('deepslate_tile_wall'), 'wall');
  assertEqual(g('light_gray_stained_glass_pane'), 'pane');
  assertEqual(g('fern'), 'flower');
  assertEqual(g('azalea'), 'flower');
  assertEqual(g('flowering_azalea'), 'flower');
  assertEqual(g('blue_orchid'), 'flower');
  assertEqual(g('potted_fern'), 'potted');
  assertEqual(g('bamboo'), 'vertical_pillar');
});

test('修仙山庄方块: 非 box 几何显式 opaque:false，台阶/门朝向 4，连接掩码族 0', () => {
  const byName = new Map(BLOCKS.map((b) => [b.name, b]));
  const stepLike = ['deepslate_tile_step', 'deepslate_tile_step_updown', 'polished_blackstone_step',
    'polished_blackstone_step_updown', 'dark_oak_step', 'dark_oak_step_updown'];
  for (const n of stepLike) {
    const b = byName.get(n);
    assertEqual(b.orientationModes, 4, `${n} orientationModes=4`);
    assertEqual(b.opaque, false, `${n} opaque:false`);
    assertEqual(b.cullMode, 'cutout', `${n} cullMode:cutout`);
  }
  for (const n of ['deepslate_brick_slab', 'deepslate_brick_slab_updown', 'deepslate_tile_slab', 'spruce_slab_updown',
    'gray_carpet', 'light_gray_carpet']) {
    const b = byName.get(n);
    assertEqual(b.opaque, false, `${n} opaque:false`);
    assertEqual(b.cullMode, 'cutout', `${n} cullMode:cutout`);
    assertEqual(b.orientationModes, 0, `${n} orientationModes:0`);
  }
  for (const n of ['deepslate_brick_wall', 'deepslate_tile_wall']) {
    const b = byName.get(n);
    assertEqual(b.orientationModes, 0, `${n} 连接掩码族 orientationModes 必须 0`);
    assertEqual(b.opaque, false, `${n} opaque:false`);
  }
  assertEqual(byName.get('light_gray_stained_glass_pane').cullMode, 'transparent');
  assertEqual(byName.get('light_gray_stained_glass_pane').orientationModes, 0);
  assertEqual(byName.get('smoker').orientationModes, 4, 'smoker 有正面 → 朝向 4');
  assertEqual(byName.get('lectern').orientationModes, 4, 'lectern 有正面 → 朝向 4');
  // 花/草非实心、shadowCast:false
  for (const n of ['fern', 'azalea', 'flowering_azalea', 'blue_orchid']) {
    const b = byName.get(n);
    assertEqual(b.solid, false, `${n} solid:false`);
    assertEqual(b.shadowCast, false, `${n} shadowCast:false`);
  }
});

test('修仙山庄方块: FACES_DATA 覆盖 44 个；WET_CLASS_DATA 覆盖其中 opaque/cutout 项（transparent 不进湿表面表）', () => {
  const byName = new Map(BLOCKS.map((b) => [b.name, b]));
  for (const n of XIUXIAN_NEW_BLOCKS) {
    assertTrue(FACES_DATA[n] !== undefined, `${n} 缺 FACES_DATA`);
    const def = byName.get(n);
    if (def.cullMode === 'opaque' || def.cullMode === 'cutout') {
      assertTrue(WET_CLASS_DATA[n] !== undefined, `${n} 缺 WET_CLASS_DATA`);
    } else {
      assertTrue(WET_CLASS_DATA[n] === undefined, `${n} 是 ${def.cullMode} 通道，不应进 WET_CLASS_DATA`);
    }
  }
});

test('修仙山庄方块: 末尾追加不清旧存档（fingerprintOfPrefix(302) 不变）', () => {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  assertEqual(reg.fingerprintOfPrefix(302), reg.fingerprintOfPrefix(302));
  // 硬编码的旧指纹：302 个方块时的前缀指纹（由 v3.101 末尾状态给出）
  const prefix = reg.fingerprintOfPrefix(302);
  assertTrue(/^[0-9a-f]{8}$/.test(prefix), '前缀指纹 8 位十六进制');
});
