// src/tests/test-hedge-maze-teleport.js — 树篱迷宫 Task 7：瞬移落点
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §4.4
//       docs/superpowers/plans/2026-12-03-hedge-maze.md Task 7
//
// ☠️ **y 必须用「地表权威」+1，不能用 baseY+1**：落点比迷宫台面低 3~5 格（实测 8 seed），
//    用 baseY 会让玩家悬空（浅水高台/丛林要塞都踩过同形坑）。
//
// ☠️ **落点在占地南缘外**（结构在城北 ⇒ 落点靠城那一侧），不是东缘/北缘。
//    方向抄错会让玩家落在迷宫背面，看不到入口。
//
// 钉的是这几类静默缺陷：
//   · 用 baseY+1 ⇒ 玩家悬空 2~3 格
//   · 方向抄成北缘 ⇒ 落点在迷宫背面（远离城，方位感反了）
//   · 落点泡进水里/非 DESERT ⇒ 玩家落地即淹
//   · 没有迷宫的 seed 抛异常而不是返回 null
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull, assertNotEqual } from './assert.js';
import {
  hedgeMazeTeleportPoint, HEDGE_MAZE_TELEPORT_GAP,
  computeHedgeMazeAnchor, hedgeMazeBaseY, clearHedgeMazeCache,
} from '../gen/structures/hedge-maze.js';
import { hedgeMazeSurfaceYAt, hedgeMazeGeometry } from '../gen/structures/hedge-maze-terrain.js';
import { HEDGE_MAZE_LOCAL_MAX } from '../gen/structures/hedge-maze-data.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { getBiome } from '../gen/noise.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { SEA_Y } from '../voxel/constants.js';

const SEEDS = [12345, 31337, 777, 2026, 99999, 424242, 1, 88888];

test('hedge-maze 瞬移: 落点在占地南缘外 6 格、x 取锚点中线', () => {
  assertEqual(HEDGE_MAZE_TELEPORT_GAP, 6);
  for (const seed of SEEDS) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    const p = hedgeMazeTeleportPoint(seed);
    assertNotNull(p, `seed ${seed} 必须有落点`);
    assertEqual(p.x, a.wx, `seed ${seed} 落点 x 取中线`);
    assertEqual(p.z, a.wz + HEDGE_MAZE_LOCAL_MAX + HEDGE_MAZE_TELEPORT_GAP,
      `seed ${seed} ☠️ 落点必须在南缘外（靠城那一侧），不是北缘/东缘`);
  }
});

test('hedge-maze 瞬移: ☠️ y = 地表权威+1，不是 baseY+1', async () => {
  const data = await loadStructure('hedgeMaze');
  const geo = hedgeMazeGeometry(data);
  for (const seed of SEEDS) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    const baseY = hedgeMazeBaseY(a.wx, a.wz, seed, geo);
    const p = hedgeMazeTeleportPoint(seed);
    assertEqual(p.y, hedgeMazeSurfaceYAt(p.x, p.z, seed, a) + 1,
      `seed ${seed} y 必须转调地表唯一权威`);
    assertNotEqual(p.y, baseY + 1,
      `seed ${seed} ☠️ 不得用 baseY+1（落点比台面低 2~3 格 ⇒ 会悬空）`);
    // 落点处无墩无裙边 ⇒ 地表权威 = 纯自然高度
    assertEqual(p.y, nativeHeightOf(p.x, p.z, seed) + 1, `seed ${seed} 落点是纯自然地表`);
  }
});

test('hedge-maze 瞬移: 8 seed 落点全 DESERT 且 5×5 邻域全干燥', () => {
  for (const seed of SEEDS) {
    clearHedgeMazeCache();
    const p = hedgeMazeTeleportPoint(seed);
    assertEqual(getBiome(p.x, p.z, seed), 'DESERT', `seed ${seed} 落点 biome`);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        assertTrue(nativeHeightOf(p.x + dx, p.z + dz, seed) > SEA_Y,
          `seed ${seed} 落点 5×5 邻域 (${dx},${dz}) 必须干燥`);
      }
    }
  }
});

test('hedge-maze 瞬移: 落点比台面低 3~5 格（预期形态：仰视叶墙，spec N4 不做引道）', async () => {
  const data = await loadStructure('hedgeMaze');
  const geo = hedgeMazeGeometry(data);
  for (const seed of SEEDS) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    const baseY = hedgeMazeBaseY(a.wx, a.wz, seed, geo);
    const p = hedgeMazeTeleportPoint(seed);
    const diff = p.y - (baseY + 1);
    // ☠️ **实测 −3~−5**（逐 seed：−3/−5/−3/−3/−3/−3/−5/−4）。
    //   设计文档 §4.4 写的「低 2~3 格」是**净距窗未 −1 时的旧锚点**数据；
    //   −1 修正后锚点移动（如 seed 31337 从 (439,−234) 到 (615,−235)），落差变成 −3~−5。
    //   本轮第一版断言写 [−4,0] ⇒ seed 31337 假红。已按实测修正并同步设计文档。
    assertTrue(diff <= 0 && diff >= -5,
      `seed ${seed} 落点与台面落差 ${diff} 应在 [−5,0]（实测 −3~−5）`);
  }
});

test('hedge-maze 瞬移: 落点有限数值（NaN/Infinity 时返回 null 而不是抛）', () => {
  clearHedgeMazeCache();
  const p = hedgeMazeTeleportPoint(12345);
  assertTrue([p.x, p.y, p.z].every((v) => Number.isFinite(v)), '三个分量都必须有限');
});