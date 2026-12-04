// src/tests/test-hedge-maze-blocks.js — 树篱迷宫 Task 1：两个新方块的声明契约
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §3.5
//       docs/superpowers/plans/2026-12-03-hedge-maze.md Task 1
//
// 钉的是这几类静默缺陷：
//   · 方块插在中间而非末尾 → 旧存档方块 id 全错位（fingerprintOfPrefix 只保前缀）
//   · 栅栏 orientationModes 写成 4 → 放置期写低 2 位，与 meta bit2~5 连接掩码两套口径打架
//   · 非 box 几何漏 opaque:false → 面剔除/AO/blocklight/炮塔 LOS 四项后果（最后一项改玩法）
//   · 台阶/栅栏新造几何 → 本 Epic 承诺零新几何（复用 cobblestone_step / fence 模板）
//   · 贴图指新 tile → 本 Epic 承诺零新美术（Stone_Bricks / Acacia_Planks 都已在图集）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';

test('树篱迷宫：石砖台阶复用既有 cobblestone_step 几何，4 朝向 + 显式 opaque:false', () => {
  const step = BLOCKS.find((b) => b.name === 'stone_brick_step');
  assertTrue(!!step, 'stone_brick_step 未声明');
  assertEqual(step.geometry, 'cobblestone_step', '台阶复用既有几何（本 Epic 零新几何）');
  assertEqual(step.orientationModes, 4, '台阶要 4 朝向（facing→orient）');
  assertEqual(step.opaque, false, '☠️ 非 box 几何必须显式 opaque:false');
  assertEqual(step.cullMode, 'cutout', '台阶走 cutout 通道');
  assertEqual(step.solid, true, '台阶实心（可站）');
});

test('树篱迷宫：金合欢栅栏复用既有 fence 几何，orientationModes 必须 0', () => {
  const fence = BLOCKS.find((b) => b.name === 'acacia_fence');
  assertTrue(!!fence, 'acacia_fence 未声明');
  assertEqual(fence.geometry, 'fence', '栅栏复用既有几何');
  assertEqual(fence.orientationModes, 0,
    '☠️ 栅栏必须 0：形态由 meta bit2~5 掩码表达，设 4 会与放置期低位打架');
  assertEqual(fence.opaque, false, '☠️ 非 box 几何必须显式 opaque:false');
  assertEqual(fence.cullMode, 'cutout', '栅栏走 cutout 通道');
});

test('树篱迷宫：两个新方块末尾追加，air 仍是 index 0', () => {
  for (const name of ['stone_brick_step', 'acacia_fence']) {
    const idx = BLOCKS.findIndex((b) => b.name === name);
    assertTrue(idx >= 189, `${name} 必须末尾追加（idx=${idx}），否则旧存档方块 id 错位`);
  }
  // ☠️ 不钉总数而钉「本 Epic 两项仍在末尾且 air 恒 0」：总数会被**后续任何新方块**改动
  //   （照 test-wilden-den-blocks.js 的既有教训：祭坛栅栏就把 188 变成了 189）。
  assertTrue(BLOCKS.length >= 191, `BLOCKS 至少 191（原 189 + 2），实得 ${BLOCKS.length}`);
  assertEqual(BLOCKS[0].name, 'air', 'air 必须保持 index 0');
});

test('树篱迷宫：两个新方块的贴图都指既有 tile（零新美术）', () => {
  assertEqual(FACES_DATA.stone_brick_step, 'Stone_Bricks', '台阶贴图指既有 Stone_Bricks');
  assertEqual(FACES_DATA.acacia_fence, 'Acacia_Planks', '栅栏贴图指既有 Acacia_Planks');
});

test('树篱迷宫：前缀指纹不变（旧存档不清档）', async () => {
  const reg = await buildDefaultRegistry();
  assertEqual(reg.fingerprintOfPrefix(189), '6fd0bc24',
    '☠️ 前缀指纹必须不变，否则旧存档 edits 全部失效');
});