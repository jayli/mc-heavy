// src/tests/test-hedge-maze-piers.js — 树篱迷宫 Task 5：地表权威 + 逐列 sand 墩
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §4.1 / §4.5
//       docs/superpowers/plans/2026-12-03-hedge-maze.md Task 5
//
// ☠️ **判据必须落在 fillHedgeMazePiers 之后的 column 上**（照妖巢 Task 5 教训）：
//    「露空列」在写入前就是需要墩的列，写入后必须是 0。写入前判会把正确实现判成 FAIL。
//
// ☠️ **column 是 16 格，不是 region 的 400**：53×53 占地跨最多 5×5 = 25 个 column
//    （实测 seed 12345 就是 25），而 region 只跨 1~4 个。两个粒度混了会漏扫。
//
// 钉的是这几类静默缺陷：
//   · 墩材质照抄祭坛的 dirt ⇒ 沙地上出现棕土台（观感缺陷，方块计数看不出）
//   · 墩覆盖产物格 ⇒ 迷宫被沙糊掉
//   · 地表权威有第二份 ⇒ 瞬移落点与真实地表差几格（玩家悬空/埋土）
//   · 管理区用 ±HALF 而不是 LOCAL_MIN/MAX ⇒ 与占地判据不同口径
//   · 产物坐标再减一次 HALF ⇒ 墩写到错误位置（妖巢实测 baseY=−Infinity）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  hedgeMazeGeometry, noteHedgeMazeData, hedgeMazeSurfaceYAt,
  fillHedgeMazePiers, inHedgeMazeVegZone, HEDGE_MAZE_VEG_BAND,
} from '../gen/structures/hedge-maze-terrain.js';
import {
  computeHedgeMazeAnchor, hedgeMazeBaseY, clearHedgeMazeCache,
} from '../gen/structures/hedge-maze.js';
import {
  HEDGE_MAZE_FLOOR_ROW, HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
} from '../gen/structures/hedge-maze-data.js';
import { loadStructure, rasterizeStructure } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../voxel/constants.js';

const SEED = 12345;

/** 手工 GEN + 光栅化 + 补墩（装配阶段是 Task 6，这里走等价路径） */
async function genWithPiers(reg, cx, cz, ctx) {
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, SEED, reg);
  carveCaves(col, SEED);
  const { anchor, data } = ctx;
  rasterizeStructure('hedgeMaze', anchor.wx, anchor.floorY - (HEDGE_MAZE_FLOOR_ROW - 1), anchor.wz,
    (wx, wy, wz, name, meta) => {
      const lx = wx - cx * 16, lz = wz - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) return;
      const id = reg.idOf(name);
      if (id === undefined) return;
      col.blocks[blockIndex(lx, wy, lz)] = id;
      col.meta[blockIndex(lx, wy, lz)] = meta;
    }, col, reg, SEED, false);
  fillHedgeMazePiers(col, anchor, SEED, reg, data);
  return col;
}

/** 逐 column 生成整块占地（53×53 跨最多 25 个 column） */
async function genFootprint() {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('hedgeMaze');
  noteHedgeMazeData(data);
  const geo = hedgeMazeGeometry(data);
  clearHedgeMazeCache();
  const bare = computeHedgeMazeAnchor(SEED);
  const anchor = { wx: bare.wx, wz: bare.wz, floorY: hedgeMazeBaseY(bare.wx, bare.wz, SEED, geo) };
  const cxLo = Math.floor((anchor.wx + HEDGE_MAZE_LOCAL_MIN) / 16);
  const cxHi = Math.floor((anchor.wx + HEDGE_MAZE_LOCAL_MAX) / 16);
  const czLo = Math.floor((anchor.wz + HEDGE_MAZE_LOCAL_MIN) / 16);
  const czHi = Math.floor((anchor.wz + HEDGE_MAZE_LOCAL_MAX) / 16);
  const cols = new Map();
  for (let cx = cxLo; cx <= cxHi; cx++) {
    for (let cz = czLo; cz <= czHi; cz++) {
      cols.set(`${cx},${cz}`, await genWithPiers(reg, cx, cz, { anchor, data }));
    }
  }
  return { reg, data, geo, anchor, cols };
}

test('hedge-maze 几何: colMinNy 恒 1 / 2809 列（纯派生，不依赖 seed）', async () => {
  const data = await loadStructure('hedgeMaze');
  const geo = hedgeMazeGeometry(data);
  assertEqual(geo.colMinNy.size, 2809, '列数');
  for (const lo of geo.colMinNy.values()) assertEqual(lo, 1, 'colMinNy 恒 1');
  // WeakMap 缓存：同一 data 两次调用返回同一对象
  assertTrue(hedgeMazeGeometry(data) === geo, '按产物对象缓存（红线 1：派生数据不立第二份）');
  assertEqual(geo.air.size, 0, '产物不含显式 air');
});

test('hedge-maze 地表权威: 无裙边 ⇒ 恒等 nativeHeightOf（逐格）', async () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  for (let dz = HEDGE_MAZE_LOCAL_MIN; dz <= HEDGE_MAZE_LOCAL_MAX; dz += 5) {
    for (let dx = HEDGE_MAZE_LOCAL_MIN; dx <= HEDGE_MAZE_LOCAL_MAX; dx += 5) {
      const x = a.wx + dx, z = a.wz + dz;
      assertEqual(hedgeMazeSurfaceYAt(x, z, SEED, a), nativeHeightOf(x, z, SEED),
        `(${x},${z}) 地表权威必须与 fillColumn 同口径`);
    }
  }
  // 占地外（瞬移落点那一带）也必须是纯自然地表
  const zOut = a.wz + HEDGE_MAZE_LOCAL_MAX + 6;
  assertEqual(hedgeMazeSurfaceYAt(a.wx, zOut, SEED, a), nativeHeightOf(a.wx, zOut, SEED),
    '落点处无墩无裙边 ⇒ 纯自然地表');
});

test('hedge-maze 石墩: ☠️ 补墩后占地内零露空列，且墩材质全是 sand', async () => {
  const { reg, geo, anchor, cols } = await genFootprint();
  const sandId = reg.idOf('sand');
  let floating = 0, wrongMat = 0, pierCells = 0;
  for (const [ck, minNy] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    const baseWy = anchor.floorY + (minNy - HEDGE_MAZE_FLOOR_ROW);
    const nat = nativeHeightOf(wx, wz, SEED);
    for (let wy = baseWy - 1; wy > nat; wy--) {
      const id = col.blocks[blockIndex(lx, wy, lz)];
      pierCells++;
      if (id === 0) floating++;
      else if (id !== sandId) wrongMat++;
    }
  }
  assertEqual(floating, 0, '☠️ 补墩后不得有露空格（写入前判会把正确实现判成 FAIL）');
  assertEqual(wrongMat, 0,
    '☠️ 墩材质必须是 sand（SURFACE_BY_BIOME.DESERT = [sand,sand]），不是祭坛的 dirt');
  assertTrue(pierCells > 0, `必须真的有需要墩的格（实得 ${pierCells}）`);
});

test('hedge-maze 石墩: 永不覆盖产物格（迷宫不被沙糊掉）', async () => {
  // ☠️ **本判据的有效注入是「循环上界 baseWy-1→baseWy」+ 「去掉 blocks[idx]===0 守卫」两条一起**：
  //   当前循环上界 baseWy-1 严格低于产物最低实心 baseWy ⇒ 守卫**单独去掉不会红**
  //   （它不可达，是防将来 baseY 公式改动的纵深防御）。本轮实测确认过这一点。
  const { reg, data, anchor, cols } = await genFootprint();
  let clobbered = 0;
  for (const b of data.blocks) {
    const wx = anchor.wx + b.x, wz = anchor.wz + b.z;
    const wy = anchor.floorY + (b.y - HEDGE_MAZE_FLOOR_ROW);
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    const want = reg.idOf(b.type);
    if (col.blocks[blockIndex(lx, wy, lz)] !== want) clobbered++;
  }
  assertEqual(clobbered, 0, '☠️ 墩逐格守 blocks[idx]===0 ⇒ 产物格必须逐格保真');
});

test('hedge-maze 石墩: 53×53 跨最多 5×5=25 个 column（不是 region 的 400 粒度）', async () => {
  const { cols } = await genFootprint();
  assertTrue(cols.size >= 16 && cols.size <= 25,
    `53 格跨 4~5 个 16 格 column ⇒ 16~25 个，实得 ${cols.size}`);
});

test('hedge-maze 石墩: 缺 floorY / 空产物时安全早退（不抛）', async () => {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('hedgeMaze');
  const col = new ChunkColumn(0, 0);
  const before = col.blocks.slice();
  fillHedgeMazePiers(col, { wx: 0, wz: 0, floorY: NaN }, SEED, reg, data);
  fillHedgeMazePiers(col, null, SEED, reg, data);
  fillHedgeMazePiers(col, { wx: 0, wz: 0, floorY: 10 }, SEED, reg, { blocks: [] });
  assertEqual(col.blocks.join(','), before.join(','), '三种非法入参都不得写入任何格');
});

test('hedge-maze 植被管理区: 占地 + 8 格，用真实本地区间（不是 ±HALF）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  assertEqual(HEDGE_MAZE_VEG_BAND, 8,
    '☠️ 8 是用真实 treeBox 实测的巨树最大水平外伸（cherry/0 的 17×17 AABB）');
  assertTrue(inHedgeMazeVegZone(a.wx, a.wz, [a]), '中心在管理区内');
  const edge = HEDGE_MAZE_LOCAL_MAX + HEDGE_MAZE_VEG_BAND;
  assertTrue(inHedgeMazeVegZone(a.wx + edge, a.wz, [a]), '管理区边界内');
  assertTrue(inHedgeMazeVegZone(a.wx - edge, a.wz - edge, [a]), '负向边界内（本地区间对称）');
  assertTrue(!inHedgeMazeVegZone(a.wx + edge + 1, a.wz, [a]), '管理区外不得误拦');
  assertEqual(inHedgeMazeVegZone(a.wx, a.wz, null), false, 'null anchors 安全返回 false');
  assertEqual(inHedgeMazeVegZone(a.wx, a.wz, [null]), false, '[null] 安全返回 false');
});