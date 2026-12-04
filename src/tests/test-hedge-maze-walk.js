// src/tests/test-hedge-maze-walk.js — 树篱迷宫 Task 2：可玩性 BFS（纯产物，零 GEN 依赖）
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §3.3 / §3.4 / §6.3
//       docs/superpowers/plans/2026-12-03-hedge-maze.md Task 2
//
// ☠️ **这是本座特有的判据**：既有 8 个地标都是「看/打」型，迷宫是第一个「可玩」的结构。
//    方块计数全绿而通道被堵死，是本 Epic 最可能的静默失效（反目标 A2 的玩法侧）。
//
// 钉的是这几类静默缺陷：
//   · 台阶/栅栏映射错把通道堵死 ⇒ 方块层面看不出，只有走进去才发现
//   · 判据用源 y 而不是归一化 ny ⇒ 扫错层，连通率算成别的数
//   · ☠️ BFS 起点取台阶格 ⇒ 它在小水池围边上，会得「可达 1 格」的**假阴性**（本轮真实踩过）
//   · 把栅栏/台阶当障碍 ⇒ 它们是半格/细杆，玩家能过（判据须与 physics.js 的 1.8 身高同源）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { walkMaze, HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX } from '../gen/structures/hedge-maze-data.js';

test('hedge-maze 可玩性: 2275 可走格 / 2267 可达 = 99.6% 全连通', async () => {
  const data = await loadStructure('hedgeMaze');
  const { total, reached } = walkMaze(data);
  assertEqual(total, 2275, '可走格总数（ny=2 与 ny=3 都可过的列）');
  assertEqual(reached, 2267, '从外侧草地 BFS 可达格数');
  assertTrue(reached / total >= 0.99, `连通率必须 ≥99%，实得 ${(reached / total * 100).toFixed(1)}%`);
});

test('hedge-maze 可玩性: 未可达 8 格全是中心喷泉池内圈（不是断路）', async () => {
  const data = await loadStructure('hedgeMaze');
  const { unreachable } = walkMaze(data);
  assertEqual(unreachable.length, 8, '未可达格数');
  // 中心喷泉在本地 (0,0)，3×3 水池内圈 = x/z ∈ [−1,1] 去掉中心柱
  for (const [x, z] of unreachable) {
    assertTrue(Math.abs(x) <= 1 && Math.abs(z) <= 1,
      `未可达格 (${x},${z}) 必须在中心喷泉 3×3 内圈 —— 否则是真断路`);
    assertTrue(!(x === 0 && z === 0), '中心是 polished_diorite 柱，本就不是可走格');
  }
});

test('hedge-maze 可玩性: 中心喷泉外圈可达（玩家能走到喷泉边）', async () => {
  const data = await loadStructure('hedgeMaze');
  const { reachable } = walkMaze(data);
  // ☠️ **外圈在半径 3 而不是 4**：喷泉 5×5 底座在本地 [−2,2]，
  //   其外紧贴的一圈（半径 3）是通道，再外一圈（半径 4）是叶墙。
  //   本轮第一版断言写 (0,±4) —— 那是墙，得到假红（“断言描述想象中的世界”）。
  //   实测可达外环共 21 格，四个正向中点均在其中。
  assertTrue(reachable.has('0,-3'), '喷泉南侧外圈必须可达');
  assertTrue(reachable.has('0,3'), '喷泉北侧外圈必须可达');
  assertTrue(reachable.has('-3,0'), '喷泉西侧外圈必须可达');
  assertTrue(reachable.has('3,0'), '喷泉东侧外圈必须可达');
});

test('hedge-maze 可玩性: 起点在外侧草地而不是台阶格（防假阴性）', async () => {
  const data = await loadStructure('hedgeMaze');
  const { total, reached } = walkMaze(data);
  // ☠️ 若起点误取台阶格（小水池围边），BFS 只能到 1 格 ⇒ 这条断言会红
  assertTrue(reached > total * 0.9,
    '☠️ 起点取台阶格会得「可达 1 格」的假阴性 —— 必须取外侧草地');
  // 起点本身在占地范围内（本地 [−26,26]）
  const { reachable } = walkMaze(data);
  assertTrue(reachable.has('-15,-25'), '起点 (-15,-25) = 源 (11,1) 的外侧草地必须可达');
});

test('hedge-maze 可玩性: 墙不可翻越（4 格高 > MAX_STEP=1）', async () => {
  const data = await loadStructure('hedgeMaze');
  // 叶墙 = ny 2/3/4 三层 leaves + ny=1 的 native_log_spruce 木芯 ⇒ 总高 4 格
  const byCol = new Map();
  for (const b of data.blocks) {
    const k = `${b.x},${b.z}`;
    if (!byCol.has(k)) byCol.set(k, new Map());
    byCol.get(k).set(b.y, b.type);
  }
  let wallCols = 0;
  for (const [, layers] of byCol) {
    if (layers.get(2) === 'leaves' && layers.get(3) === 'leaves' && layers.get(4) === 'leaves') {
      wallCols++;
      assertEqual(layers.get(1), 'native_log_spruce', '叶墙下方必须是云杉木芯（墙总高 4 格）');
    }
  }
  assertEqual(wallCols, 501, '501 格叶墙列（与 501 格木芯一一对应）');
  assertTrue(HEDGE_MAZE_LOCAL_MIN === -26 && HEDGE_MAZE_LOCAL_MAX === 26,
    '扫描窗口用真实本地区间');
});