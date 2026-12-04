// src/tests/test-hedge-maze-contract.js — 树篱迷宫 Task 2：产物契约
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §3.2 / §3.5 / §3.6 / §3.7
//       docs/superpowers/plans/2026-12-03-hedge-maze.md Task 2
//
// ☠️ **不 import tools/*-fingerprint.mjs**：它依赖 node:fs，浏览器解析失败会整页白屏。
//    冻结值在此逐字复制一份是**契约测试的正当重复**（它要钉的正是「两侧一致」）。
//
// 钉的是这几类静默缺陷：
//   · 轴序写错（非 y-major）⇒ 整座建筑螺旋错位，格数却不变
//   · palette 同名多条目用 set 而非 += ⇒ stone_brick_step 64 格塌成 1 格
//   · 栅栏只数总格数 ⇒ 四朝向直杆方案也是 37 格（恒真判据）
//   · 台阶写死 orient=0 ⇒ 64 格全朝西
//   · 本地坐标用 ±25 ⇒ 漏最外一圈 208 列（51²=2601 vs 53²=2809）
//   · 写显式 air ⇒ makeColumnSetter 会清掉该格既有内容（含墩/地形）
//   · STRUCTURE_FILES 漏注册 ⇒ rasterizeStructure 静默 0 格
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { loadStructure, STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { FENCE_CONN } from '../mesh/mesher.js';
import {
  HEDGE_MAZE_VARIANTS, HEDGE_MAZE_HALF_X, HEDGE_MAZE_HALF_Z,
  HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
  HEDGE_MAZE_HEIGHT, HEDGE_MAZE_FLOOR_ROW,
} from '../gen/structures/hedge-maze-data.js';

/** 产物冻结指标（与 tools/hedge-maze-fingerprint.mjs 的 METRICS 对账） */
const CELLS = 4848;
const COLUMNS = 2809;
const PALETTE_SIZE = 12;
const TARGET_COUNTS = {
  grass: 2207, leaves: 1503, native_log_spruce: 537, native_leaves_spruce_deep: 324,
  dirt: 65, stone_brick_step: 64, polished_diorite: 40, acacia_fence: 37,
  native_torch: 31, water: 29, stone_bricks: 8, cobblestone: 3,
};
/** ☠️ 核心判据：逐掩码（bit0=north bit1=east bit2=south bit3=west） */
const FENCE_MASK_COUNTS = { 0: 10, 1: 7, 2: 4, 4: 7, 5: 1, 8: 4, 15: 4 };
const STAIR_ORIENT_COUNTS = { 0: 15, 1: 17, 2: 15, 3: 17 };
const DROPPED = ['oak_wall_sign', 'blocksubstitution'];

test('hedge-maze 产物: STRUCTURE_FILES 已注册且变体名两侧一致', () => {
  assertEqual(STRUCTURE_FILES.hedgeMaze, 'hedge_maze.json',
    '漏注册 ⇒ rasterizeStructure 静默 0 格');
  assertEqual([...HEDGE_MAZE_VARIANTS].join(','), 'hedgeMaze');
});

test('hedge-maze 产物: 4848 格 / 2809 列 / palette 12 种 / 逐目标格数逐项相符', async () => {
  const data = await loadStructure('hedgeMaze');
  assertEqual(data.blocks.length, CELLS, '格数');
  const counts = {};
  const cols = new Set();
  for (const b of data.blocks) {
    counts[b.type] = (counts[b.type] || 0) + 1;
    cols.add(`${b.x},${b.z}`);
  }
  assertEqual(Object.keys(counts).length, PALETTE_SIZE, 'palette 种数');
  assertEqual(cols.size, COLUMNS, '列数（53×53 满铺）');
  for (const [name, want] of Object.entries(TARGET_COUNTS)) {
    assertEqual(counts[name] || 0, want, `"${name}" 格数`);
  }
});

test('hedge-maze 产物: ☠️ 栅栏 37 格逐连接掩码保真（7 种形态，含 4 格四向全连）', async () => {
  const data = await loadStructure('hedgeMaze');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'acacia_fence') continue;
    const m = (b.direction >> 2) & 0xF;
    hist[m] = (hist[m] || 0) + 1;
  }
  assertDeepEqual(hist, FENCE_MASK_COUNTS,
    '☠️ 只数 37 格是恒真判据 —— 四朝向直杆方案也是 37 格，逐掩码才抓得住');
});

test('hedge-maze 产物: 台阶 64 格逐 orient 保真（4 朝向）', async () => {
  const data = await loadStructure('hedgeMaze');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'stone_brick_step') continue;
    hist[b.direction] = (hist[b.direction] || 0) + 1;
  }
  assertDeepEqual(hist, STAIR_ORIENT_COUNTS, '写死 orient=0 会让 64 格全朝西');
});

test('hedge-maze 产物: FENCE_CONN 避开低 2 位（那是既有 orient 语义）', () => {
  for (const dir of ['north', 'east', 'south', 'west']) {
    assertEqual(FENCE_CONN[dir] & 3, 0, `${dir} 落在低 2 位 ⇒ 台阶/梯子/床全受影响`);
  }
});

test('hedge-maze 产物: 本地坐标对称 [−26,26]、归一化 y∈[1,11]、bbox 53×11×53', async () => {
  const data = await loadStructure('hedgeMaze');
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
  for (const b of data.blocks) {
    if (b.x < mnx) mnx = b.x; if (b.x > mxx) mxx = b.x;
    if (b.y < mny) mny = b.y; if (b.y > mxy) mxy = b.y;
    if (b.z < mnz) mnz = b.z; if (b.z > mxz) mxz = b.z;
  }
  // ☠️ 53 是奇数 ⇒ 本地对称，与祭坛的 [−7,8] 刻意不同。用 ±25 会漏 208 列。
  assertEqual(mnx, HEDGE_MAZE_LOCAL_MIN, '本地 x 下界');
  assertEqual(mxx, HEDGE_MAZE_LOCAL_MAX, '本地 x 上界');
  assertEqual(mnz, HEDGE_MAZE_LOCAL_MIN, '本地 z 下界');
  assertEqual(mxz, HEDGE_MAZE_LOCAL_MAX, '本地 z 上界');
  assertEqual(mxx - mnx + 1, 53, 'bbox 宽');
  assertEqual(mxz - mnz + 1, 53, 'bbox 深');
  assertEqual(mxy - mny + 1, HEDGE_MAZE_HEIGHT, 'bbox 高');
  assertEqual(mny, 1, '归一化最低 y 必须是 1');
  assertEqual(mxy, HEDGE_MAZE_HEIGHT, '归一化最高 y');
});

test('hedge-maze 常量: 53 奇数 ⇒ HALF=26 且本地区间对称（不是祭坛的不对称写法）', () => {
  assertEqual(HEDGE_MAZE_HALF_X, 26);
  assertEqual(HEDGE_MAZE_HALF_Z, 26);
  assertEqual(HEDGE_MAZE_LOCAL_MIN, -26);
  assertEqual(HEDGE_MAZE_LOCAL_MAX, 26);
  assertEqual(HEDGE_MAZE_LOCAL_MAX - HEDGE_MAZE_LOCAL_MIN + 1, 53, '区间跨度 = 53');
  assertEqual(HEDGE_MAZE_FLOOR_ROW, 1, '2809 列 colMinNy 恒 1 ⇒ FLOOR_ROW=1');
  assertEqual(HEDGE_MAZE_HEIGHT, 11);
});

test('hedge-maze 产物: 逐列最低实心恒 ny=1（2809 列满铺地板）', async () => {
  const data = await loadStructure('hedgeMaze');
  const colMin = new Map();
  for (const b of data.blocks) {
    const k = `${b.x},${b.z}`;
    const lo = colMin.get(k);
    if (lo === undefined || b.y < lo) colMin.set(k, b.y);
  }
  const hist = {};
  for (const lo of colMin.values()) hist[lo] = (hist[lo] || 0) + 1;
  assertDeepEqual(hist, { 1: COLUMNS },
    '☠️ colMinNy 分布错了会让 baseY 差几格 ⇒ 建筑被埋或悬空');
});

test('hedge-maze 产物: 2 种丢弃项一个都不出现，且不写显式 air', async () => {
  const data = await loadStructure('hedgeMaze');
  const types = new Set(data.blocks.map((b) => b.type));
  for (const t of DROPPED) assertTrue(!types.has(t), `${t} 应被丢弃`);
  assertTrue(!types.has('air'),
    '☠️ 不写显式 air：makeColumnSetter 对 air 写 id=0 会清掉该格既有内容（spec §3.7）');
});