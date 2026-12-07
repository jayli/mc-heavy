// src/tests/test-corner-guard-blocks.js — 石砖角楼 Task 1：7 个新方块 + 3 样新几何的声明契约
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §2 / §3
//
// 钉的是这几类静默缺陷：
//   · 方块插在中间而非末尾 → 旧存档方块 id 全错位（fingerprintOfPrefix 只保前缀）
//   · 连接掩码族（石砖墙/铁栏杆）orientationModes 写成 4 → 放置期写低 2 位，
//     与 meta bit2~5 掩码两套口径打架（栅栏已踩过）
//   · 非 box 几何漏 opaque:false → 面剔除/AO/blocklight/炮塔 LOS 四项后果（最后一项改玩法）
//   · 倒置台阶没落地 → cornerguard 的 167 格 `half=top` 静默变正置（祭坛/迷宫全 bottom，从未暴露）
//   · 新几何尺寸凭直觉 → 与原版 `template_wall_post/_side` 不符（臂高 14/16 而非 1）
//   · 贴图指不存在的 tile → 静默 fallback 'stone'（faces-data 未知方块兜底）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { TEMPLATES, collisionBoxesOf } from '../mesh/mesher.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';

// ☠️ `lantern` 已按用户 2026-12-07 裁定删除（复用 hanging_lamp 几何时 UV 分区
//    不跟新贴图走 ⇒ 渲染出来基本是空的）。本名单随之改为 6 项。
const NEW_BLOCKS = [
  'stone_brick_step_updown', 'stone_brick_wall', 'iron_bars',
  'dark_oak_leaves', 'sea_lantern', 'dark_oak_door',
];

test('角楼：6 个新方块全部末尾追加（≥192），air 仍是 index 0', () => {
  for (const name of NEW_BLOCKS) {
    const idx = BLOCKS.findIndex((b) => b.name === name);
    assertTrue(idx >= 192, `${name} 必须末尾追加（idx=${idx}），否则旧存档方块 id 错位`);
  }
  // ☠️ 不钉总数而钉「本 Epic 7 项都在末尾且 air 恒 0」：总数会被后续任何新方块改动
  //   （照 test-hedge-maze-blocks.js 的既有教训）。
  assertTrue(BLOCKS.length >= 198, `BLOCKS 至少 198（原 192 + 7 − 1 lantern），实得 ${BLOCKS.length}`);
  assertEqual(BLOCKS[0].name, 'air', 'air 必须保持 index 0');
});

test('角楼：前缀指纹不变（旧存档不清档）', async () => {
  const reg = await buildDefaultRegistry();
  // 192 = 本 Epic 追加前的总数（firework_block 是第 192 项）
  assertEqual(reg.fingerprintOfPrefix(192), 'a9722747',
    '☠️ 前缀指纹必须不变，否则旧存档 edits 全部失效');
});

test('角楼：倒置台阶复用既有 cobblestone_step_updown 几何（零新几何）', () => {
  const b = BLOCKS.find((x) => x.name === 'stone_brick_step_updown');
  assertTrue(!!b, 'stone_brick_step_updown 未声明');
  assertEqual(b.geometry, 'cobblestone_step_updown', '复用既有倒置几何');
  assertEqual(b.orientationModes, 4, '台阶要 4 朝向（facing→orient）');
  assertEqual(b.opaque, false, '☠️ 非 box 几何必须显式 opaque:false');
  assertEqual(b.cullMode, 'cutout', '台阶走 cutout 通道');
  assertEqual(FACES_DATA.stone_brick_step_updown, 'Stone_Bricks', '贴图复用既有 Stone_Bricks（零新贴图）');
});

test('角楼：连接掩码族（石砖墙 / 铁栏杆）orientationModes 必须 0 + 显式 opaque:false', () => {
  for (const [name, geom] of [['stone_brick_wall', 'wall'], ['iron_bars', 'bars']]) {
    const b = BLOCKS.find((x) => x.name === name);
    assertTrue(!!b, `${name} 未声明`);
    assertEqual(b.geometry, geom, `${name} 几何`);
    assertEqual(b.orientationModes, 0,
      `☠️ ${name} 必须 0：形态由 meta bit2~5 掩码表达，设 4 会与放置期低位打架`);
    assertEqual(b.opaque, false, `☠️ ${name} 非 box 几何必须显式 opaque:false`);
  }
  // ☠️ 石砖墙 `cullMode:"opaque"` 但 `opaque:false` —— 通道走 opaque（不占 cutout 容量），
  //    而面剔除/AO 不把它当遮挡体（否则非 box 几何的四项后果）。
  assertEqual(BLOCKS.find((x) => x.name === 'stone_brick_wall').cullMode, 'opaque');
  assertEqual(BLOCKS.find((x) => x.name === 'iron_bars').cullMode, 'cutout');
});

test('角楼：树叶 / 海晶灯 / 门的声明契约', () => {
  const leaves = BLOCKS.find((x) => x.name === 'dark_oak_leaves');
  assertEqual(leaves.geometry, 'box', '树叶是 box');
  assertEqual(leaves.cullMode, 'cutout', '树叶走 cutout（镂空）');
  assertEqual(leaves.opaque, true, '☠️ 树叶必须 opaque:true（叶-叶共享面互剔 + 镂空遮挡体）');
  assertEqual(leaves.orientationModes, 0, '树叶无朝向');

  const sea = BLOCKS.find((x) => x.name === 'sea_lantern');
  assertEqual(sea.geometry, 'box');
  assertEqual(sea.emissive, 15, '海晶灯自发光 15');
  assertEqual(sea.cullMode, 'opaque');

  const door = BLOCKS.find((x) => x.name === 'dark_oak_door');
  assertEqual(door.geometry, 'door', '门用新几何 door');
  assertEqual(door.orientationModes, 4, '门要 4 朝向');
  assertEqual(door.opaque, false, '☠️ 非 box 几何必须显式 opaque:false');
});

test('角楼：3 样新几何（wall / bars / door）的尺寸照原版 blocks_models.json 实测', () => {
  // 墙：中柱 [4,12]² 全高 ⇒ 孤柱档 bbox x/z ∈ [0.25, 0.75]、y ∈ [0,1]
  const wall = TEMPLATES.wall;
  assertEqual(wall.length, 6, '孤柱档 = 1 个 boxQuads（6 面）');
  const wBox = collisionBoxesOf('wall');
  assertEqual(JSON.stringify(wBox), JSON.stringify([[0.25, 0, 0.25, 0.75, 1, 0.75]]),
    '☠️ 中柱必须 [4/16,12/16]² 全高（template_wall_post = [4,0,4]→[12,16,12]）');

  // 铁栏杆：中柱 [7,9]² 全高（iron_bars_post 的 2/16 十字薄片 → 本仓取 2/16 实心柱）
  const bBox = collisionBoxesOf('bars');
  assertEqual(JSON.stringify(bBox), JSON.stringify([[0.4375, 0, 0.4375, 0.5625, 1, 0.5625]]),
    '☠️ 中柱必须 2/16 见方全高');

  // 门：3/16 厚板贴 -X 侧（door_bottom_left = [0,0,0]→[3,16,16]）
  const dBox = collisionBoxesOf('door');
  assertEqual(JSON.stringify(dBox), JSON.stringify([[0, 0, 0, 0.1875, 1, 1]]),
    '☠️ 门必须 3/16 厚、贴 -X 侧、整格高宽');
});

test('角楼：贴图全部指向已入库 tile（不静默 fallback stone）', () => {
  const expect = {
    stone_brick_step_updown: 'Stone_Bricks',   // 零新贴图（复用）
    stone_brick_wall: 'Stone_Bricks',          // 零新贴图（原版墙复用母材质）
    iron_bars: 'iron_bars',
    dark_oak_leaves: 'dark_oak_leaves',
    sea_lantern: 'sea_lantern',
  };
  for (const [name, tile] of Object.entries(expect)) {
    assertEqual(FACES_DATA[name], tile, `${name} 贴图`);
  }
  // 门是数组：±X 两个大面是门面，其余四面配母材质 dark_planks
  const door = FACES_DATA.dark_oak_door;
  assertTrue(Array.isArray(door) && door.length === 6, '门是 6 项数组');
  assertEqual(door[0], 'dark_oak_door_bottom', '+X 面 = 门面');
  assertEqual(door[1], 'dark_oak_door_bottom', '-X 面 = 门面');
  for (const f of [2, 3, 4, 5]) assertEqual(door[f], 'dark_planks', `面 ${f} = 母材质`);
});
