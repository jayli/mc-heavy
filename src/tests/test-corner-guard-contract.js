// src/tests/test-corner-guard-contract.js — 石砖角楼 Task 2：产物契约
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §3 / §4
//
// ☠️ **不 import tools/corner-guard-fingerprint.mjs**：它依赖 node:fs，浏览器解析失败会整页白屏。
//    冻结值在此逐字复制一份是**契约测试的正当重复**（它要钉的正是「两侧一致」）。
//
// 钉的是这几类静默缺陷：
//   · 轴序写错（非 y-major）⇒ 整座建筑螺旋错位，格数却不变
//   · palette 同名多条目用 set 而非 += ⇒ 175 格台阶塌成 1 格
//   · 连接掩码族只数总格数 ⇒ 四朝向直杆方案也是 94 格（恒真判据）
//   · 台阶写死 orient=0 ⇒ 175 格全朝西
//   · **倒置台阶没落地** ⇒ 167 格 `half=top` 静默变正置（祭坛/迷宫全 bottom，从未暴露）
//   · 本地坐标用 ±8 ⇒ 多算一列（16 偶数不对称，真实区间是 [−7,8]）
//   · 写显式 air ⇒ makeColumnSetter 会清掉该格既有内容（含墩/山体）
//   · STRUCTURE_FILES 漏注册 ⇒ rasterizeStructure 静默 0 格
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { loadStructure, STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { FENCE_CONN } from '../mesh/mesher.js';
import {
  CORNER_GUARD_VARIANTS, CORNER_GUARD_HALF_X, CORNER_GUARD_HALF_Z,
  CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX,
  CORNER_GUARD_HEIGHT, CORNER_GUARD_FLOOR_ROW,
} from '../gen/structures/corner-guard-data.js';

/** 产物冻结指标（与 tools/corner-guard-fingerprint.mjs 的 METRICS 对账） */
const CELLS = 1690;
const COLUMNS = 256;
const PALETTE_SIZE = 19;
const TARGET_COUNTS = {
  stone_bricks: 1167, stone_brick_step_updown: 167, grass: 83, iron_bars: 58,
  native_torch: 35, stone_brick_wall: 30, native_ladder: 27, chiseled_stone_bricks: 22,
  dark_oak_leaves: 20, dark_oak: 18, coarse_dirt: 17, native_gravel: 15,
  stone_brick_step: 8, acacia_fence: 6, sea_lantern: 4, dark_oak_door: 4,
  glowstone: 3, native_pumpkin: 3, cracked_stone_bricks: 3,
};
/** ☠️ 核心判据：逐掩码（bit0=north bit1=east bit2=south bit3=west） */
const BARS_MASK_COUNTS = { 0: 6, 1: 1, 3: 2, 4: 2, 5: 20, 6: 2, 8: 1, 9: 2, 10: 19, 11: 1, 12: 2 };
const WALL_MASK_COUNTS = { 3: 1, 5: 12, 6: 1, 8: 2, 9: 1, 10: 12, 12: 1 };
const FENCE_MASK_COUNTS = { 0: 2, 4: 1, 8: 2, 12: 1 };
const STAIR_ORIENT_COUNTS = { 0: 1, 1: 1, 2: 3, 3: 3 };
const STAIR_UPDOWN_ORIENT_COUNTS = { 0: 42, 1: 42, 2: 40, 3: 43 };
const LADDER_META_COUNTS = { 0: 3, 1: 10, 2: 10, 3: 4 };
const TORCH_META_COUNTS = { 0: 18, 1: 2, 2: 5, 3: 5, 4: 5 };
const DOOR_ORIENT_COUNTS = { 1: 2, 2: 2 };
const DROPPED = ['lantern', 'rail', 'lever', 'oak_button', 'hay_block', 'red_wall_banner', 'blocksubstitution'];

test('corner-guard 产物: STRUCTURE_FILES 已注册且变体名两侧一致', () => {
  assertEqual(STRUCTURE_FILES.cornerGuard, 'corner_guard.json',
    '漏注册 ⇒ rasterizeStructure 静默 0 格');
  assertEqual([...CORNER_GUARD_VARIANTS].join(','), 'cornerGuard');
});

test('corner-guard 产物: 1690 格 / 256 列 / palette 19 种 / 逐目标格数逐项相符', async () => {
  const data = await loadStructure('cornerGuard');
  assertEqual(data.blocks.length, CELLS, '格数');
  const counts = {};
  const cols = new Set();
  for (const b of data.blocks) {
    counts[b.type] = (counts[b.type] || 0) + 1;
    cols.add(`${b.x},${b.z}`);
  }
  assertEqual(Object.keys(counts).length, PALETTE_SIZE, 'palette 种数');
  assertEqual(cols.size, COLUMNS, '列数（16×16 满铺）');
  for (const [name, want] of Object.entries(TARGET_COUNTS)) {
    assertEqual(counts[name] || 0, want, `"${name}" 格数`);
  }
});

test('corner-guard 产物: ☠️ 铁栏杆 58 格逐连接掩码保真（11 种形态）', async () => {
  const data = await loadStructure('cornerGuard');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'iron_bars') continue;
    const m = (b.direction >> 2) & 0xF;
    hist[m] = (hist[m] || 0) + 1;
  }
  assertDeepEqual(hist, BARS_MASK_COUNTS,
    '☠️ 只数 58 格是恒真判据 —— 四朝向直杆方案也是 58 格，逐掩码才抓得住');
});

test('corner-guard 产物: ☠️ 石砖墙 30 格逐连接掩码保真（7 种形态，含 6+1 格转角）', async () => {
  const data = await loadStructure('cornerGuard');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'stone_brick_wall') continue;
    const m = (b.direction >> 2) & 0xF;
    hist[m] = (hist[m] || 0) + 1;
  }
  assertDeepEqual(hist, WALL_MASK_COUNTS,
    '☠️ 墙的 Properties 是 none/low/tall 三档不是布尔 —— 只判 ==="true" 会让 30 格全变孤柱');
});

test('corner-guard 产物: ☠️ 橡木栅栏 6 格逐连接掩码保真（映 acacia_fence）', async () => {
  const data = await loadStructure('cornerGuard');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'acacia_fence') continue;
    const m = (b.direction >> 2) & 0xF;
    hist[m] = (hist[m] || 0) + 1;
  }
  assertDeepEqual(hist, FENCE_MASK_COUNTS);
});

test('corner-guard 产物: ☠️ 倒置台阶 167 格真的进了产物（half=top 分支落地）', async () => {
  const data = await loadStructure('cornerGuard');
  const up = data.blocks.filter((b) => b.type === 'stone_brick_step_updown').length;
  const down = data.blocks.filter((b) => b.type === 'stone_brick_step').length;
  assertEqual(up, 167, '☠️ half=top 的 167 格必须映成倒置方块，否则静默变正置');
  assertEqual(down, 8, 'half=bottom 的 8 格映正置');
  // ☠️ 倒置的 meta 必须含 +2 偏移（cobblestone_step_updown 是「颠倒+水平镜像」）
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'stone_brick_step_updown') continue;
    hist[b.direction] = (hist[b.direction] || 0) + 1;
  }
  assertDeepEqual(hist, STAIR_UPDOWN_ORIENT_COUNTS, '倒置台阶逐 orient（meta 已含 +2）');
});

test('corner-guard 产物: 正置台阶 8 格逐 orient 保真（4 朝向）', async () => {
  const data = await loadStructure('cornerGuard');
  const hist = {};
  for (const b of data.blocks) {
    if (b.type !== 'stone_brick_step') continue;
    hist[b.direction] = (hist[b.direction] || 0) + 1;
  }
  assertDeepEqual(hist, STAIR_ORIENT_COUNTS, '写死 orient=0 会让台阶全朝西');
});

test('corner-guard 产物: 梯子 / 火把 / 门逐 meta 保真（facing 真的被消费）', async () => {
  const data = await loadStructure('cornerGuard');
  const ladder = {}, torch = {}, door = {};
  for (const b of data.blocks) {
    if (b.type === 'native_ladder') ladder[b.direction] = (ladder[b.direction] || 0) + 1;
    // ☠️ 火把必须读**完整 meta**（meta=4 与 meta=0 的 & 3 同为 0）
    if (b.type === 'native_torch') torch[b.direction] = (torch[b.direction] || 0) + 1;
    if (b.type === 'dark_oak_door') door[b.direction] = (door[b.direction] || 0) + 1;
  }
  assertDeepEqual(ladder, LADDER_META_COUNTS, '梯子 4 个贴墙方向');
  assertDeepEqual(torch, TORCH_META_COUNTS, '火把 18 立地 + 17 贴墙（5 档 meta）');
  assertDeepEqual(door, DOOR_ORIENT_COUNTS, '门 2 个朝向');
});

test('corner-guard 产物: FENCE_CONN 避开低 2 位（那是既有 orient 语义）', () => {
  for (const dir of ['north', 'east', 'south', 'west']) {
    assertEqual(FENCE_CONN[dir] & 3, 0, `${dir} 落在低 2 位 ⇒ 台阶/梯子/床全受影响`);
  }
});

test('corner-guard 产物: 本地坐标 [−7,8]（16 偶数不对称）、归一化 y∈[1,20]', async () => {
  const data = await loadStructure('cornerGuard');
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
  for (const b of data.blocks) {
    if (b.x < mnx) mnx = b.x; if (b.x > mxx) mxx = b.x;
    if (b.y < mny) mny = b.y; if (b.y > mxy) mxy = b.y;
    if (b.z < mnz) mnz = b.z; if (b.z > mxz) mxz = b.z;
  }
  // ☠️ 16 是偶数 ⇒ 本地不对称（与迷宫的 53 奇数对称刻意不同）。用 ±8 会多算一列。
  assertEqual(mnx, CORNER_GUARD_LOCAL_MIN, '本地 x 下界');
  assertEqual(mxx, CORNER_GUARD_LOCAL_MAX, '本地 x 上界');
  assertEqual(mnz, CORNER_GUARD_LOCAL_MIN, '本地 z 下界');
  assertEqual(mxz, CORNER_GUARD_LOCAL_MAX, '本地 z 上界');
  assertEqual(mxx - mnx + 1, 16, 'bbox 宽');
  assertEqual(mxz - mnz + 1, 16, 'bbox 深');
  assertEqual(mxy - mny + 1, CORNER_GUARD_HEIGHT, 'bbox 高');
  assertEqual(mny, 1, '归一化最低 y 必须是 1');
  assertEqual(mxy, CORNER_GUARD_HEIGHT, '归一化最高 y');
});

test('corner-guard 常量: 16 偶数 ⇒ 本地区间 [−7,8] 不对称（不是迷宫的 ±26）', () => {
  assertEqual(CORNER_GUARD_HALF_X, 8);
  assertEqual(CORNER_GUARD_HALF_Z, 8);
  assertEqual(CORNER_GUARD_LOCAL_MIN, -7);
  assertEqual(CORNER_GUARD_LOCAL_MAX, 8);
  assertEqual(CORNER_GUARD_LOCAL_MAX - CORNER_GUARD_LOCAL_MIN + 1, 16, '区间跨度 = 16');
  assertEqual(CORNER_GUARD_FLOOR_ROW, 1, '256 列 colMinNy 恒 1（y=0 是占位地基层）');
  assertEqual(CORNER_GUARD_HEIGHT, 20);
});

test('corner-guard 产物: 逐列最低实心恒 ny=1（256 列满铺地基）', async () => {
  const data = await loadStructure('cornerGuard');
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

test('corner-guard 产物: 7 种丢弃项一个都不出现，且不写显式 air', async () => {
  const data = await loadStructure('cornerGuard');
  const types = new Set(data.blocks.map((b) => b.type));
  for (const t of DROPPED) assertTrue(!types.has(t), `${t} 应被丢弃`);
  assertTrue(!types.has('air'),
    '☠️ 不写显式 air：makeColumnSetter 对 air 写 id=0 会清掉该格既有内容（含山体）');
});

test('corner-guard 产物: 占位地基层 256 格真的替换成 stone_bricks（不是丢弃）', async () => {
  const data = await loadStructure('cornerGuard');
  const base = data.blocks.filter((b) => b.y === 1);
  assertEqual(base.length, 256, 'y=1 层必须满铺 256 格');
  for (const b of base) {
    assertEqual(b.type, 'stone_bricks',
      '☠️ structurize:blocksolidsubstitution 必须替换成 stone_bricks，丢弃会让塔悬空 1 格');
  }
});
