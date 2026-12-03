// src/tests/test-wilden-den-blocks.js — Wilden Den Task 1：三个新方块的声明契约
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §3.4
//       docs/superpowers/plans/2026-12-02-wilden-den-port.md Task 1
//
// 钉的是这几类静默缺陷：
//   · 方块插在中间而非末尾 → 旧存档方块 id 全错位（fingerprintOfPrefix 只保前缀）
//   · 原木声明成 orientationModes>4 → 本仓 rotateOffset 只绕 Y，4 朝向转不出第三轴；
//     而 box 是立方，任何 axis 观感相同 ⇒ 三向靠 faces-data 六面贴图，不是几何旋转
//   · 原木顶/底面漏配端面贴图 → 六面全侧面纹理，端面年轮消失
//   · cullMode 写成 cutout → 白吃 cutout 通道容量（该通道实测只剩 1,357,400 顶点）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';

const NEW_BLOCKS = ['mud', 'coarse_dirt', 'stripped_green_archwood_log'];

test('Wilden Den 三个新方块都已声明且是实心不透明立方', () => {
  for (const name of NEW_BLOCKS) {
    const b = BLOCKS.find((x) => x.name === name);
    assertTrue(!!b, `${name} 未声明`);
    assertEqual(b.geometry, 'box', `${name} 必须是 box（立方 ⇒ axis 三向无观感差异）`);
    assertEqual(b.cullMode, 'opaque', `${name} 必须 opaque（cutout 会白吃容量）`);
    assertEqual(b.solid, true, `${name} 必须实心`);
    assertTrue(!!FACES_DATA[name], `${name} 缺面映射`);
  }
});

test('Wilden Den 新方块末尾追加，air 仍是 index 0', () => {
  for (const name of NEW_BLOCKS) {
    const idx = BLOCKS.findIndex((x) => x.name === name);
    assertTrue(idx >= 185, `${name} 必须末尾追加（idx=${idx}），否则旧存档方块 id 错位`);
  }
  // ☠️ 不钉总数而钉「本 Epic 三项仍在末尾且 air 恒 0」：总数会被**后续任何新方块**改动
  //   （神秘祭坛栅栏 2026-12-02 就把 188 变 189）—— 那不是本 Epic 的不变式。
  //   总数由 test-stone-bricks / test-bush-grass 的末尾追加契约统一守。
  assertTrue(BLOCKS.length >= 188, `BLOCKS 至少 188（原 185 + 3），实得 ${BLOCKS.length}`);
  assertEqual(BLOCKS[0].name, 'air', 'air 必须保持 index 0');
});

test('绿架构原木不声明多朝向：三向靠六面贴图而非几何旋转', () => {
  const b = BLOCKS.find((x) => x.name === 'stripped_green_archwood_log');
  assertEqual(b.orientationModes, 0,
    'rotateOffset 只绕 Y 转，4 朝向永远转不出 Y 轴；box 是立方 ⇒ 无需朝向');
  const f = FACES_DATA.stripped_green_archwood_log;
  assertEqual(f.length, 6, '原木必须逐面声明（顶底与侧面不同贴图）');
  assertEqual(f[2], 'stripped_green_archwood_log_top', '+Y 面必须用端面贴图');
  assertEqual(f[3], 'stripped_green_archwood_log_top', '-Y 面必须用端面贴图');
  assertEqual(f[0], 'stripped_green_archwood_log', '+X 面用侧面主图');
  assertEqual(f[4], 'stripped_green_archwood_log', '+Z 面用侧面主图');
});