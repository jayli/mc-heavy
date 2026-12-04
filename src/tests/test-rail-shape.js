// src/tests/test-rail-shape.js — 轨道 shape 推导 + 自动连接（Tier 1）
//
// 权威：docs/superpowers/specs/2026-12-04-rail-attach-simplified-design.md §2.3 / §3
//
// ☠️ **判据必须走真实 mesher 发射路径**（buildSectionMesh），不是只读 TEMPLATES：
//    满格水平片的**几何旋转不变** ⇒ 只验 bbox 是恒真判据（6 档 bbox 全同）。
//    形态差异全在 **UV 随 orient 转**，故必须量「顶点 UV → 贴图角 → 世界方向」。
//
// ☠️ **orient 映射是实测反解的**：照抄原版 blockstate 的 y 值会把 SW/NE 弄反
//    （本仓 rotateOffset 的 orient1 把 +X→−Z，与原版 y=90 转向相反）。
//    下面 MAP 那组断言就是钉这个 —— 改错一档立刻红。
import { test } from './runner.js';
import { resourceUrl } from '../core/resource-url.js';
import { assertEqual, assertTrue, assertFalse, assertNotEqual, assertDeepEqual } from './assert.js';
import { buildSectionMesh } from '../mesh/mesher.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { createRegistry } from '../voxel/block-registry.js';
import { WorldData } from '../voxel/world-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WORLD_MIN_Y, blockIndex } from '../voxel/constants.js';
import { getFaceTile } from '../voxel/faces-data.js';
import { WorldEditor } from '../core/world-editor.js';
import { supportSatisfied } from '../voxel/block-support.js';
import {
  RAIL_SHAPE, RAIL_SHAPE_SHIFT, RAIL_SHAPE_MASK, RAIL_SHAPE_TABLE, RAIL_DIRS,
  RAIL_BLOCK_NAMES, deriveShape, shapeOfMeta, metaWithShape, shapeDirs, railWriteFor,
} from '../voxel/rail-shape.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

// 6 档的期望世界连接方向（实测反解，见文件头）
const EXPECT_DIRS = {
  NS: ['N', 'S'], EW: ['E', 'W'],
  SE: ['E', 'S'], NE: ['E', 'N'], NW: ['N', 'W'], SW: ['S', 'W'],
};
// 实测 orient（**不是**原版 blockstate 的 y 值换算）
const EXPECT_ORIENT = { NS: 0, EW: 1, SE: 0, NE: 1, NW: 2, SW: 3 };

test('rail 方块声明: 四项缺一不可（solid/opaque/cullMode/orientationModes）', () => {
  for (const [name, geom] of [['sand_train_track', 'rail'], ['sand_train_track_corner', 'rail_corner']]) {
    const def = BLOCKS.find((b) => b.name === name);
    assertTrue(!!def, `${name} 必须已登记`);
    assertEqual(def.geometry, geom);
    assertEqual(def.solid, false, `${name}: 原版 rail 无碰撞 ⇒ solid:false（车站支撑方块顶面）`);
    assertEqual(def.opaque, false, `${name}: 非 box 几何必须显式 opaque:false（四项后果）`);
    assertEqual(def.cullMode, 'cutout', `${name}: 贴图 112/148 全透明 ⇒ 必须 alphaTest 镂空`);
    assertEqual(def.orientationModes, 0,
      `☠️ ${name}: 必须 0 —— 设 4 会让放置期写低 2 位，与 shape 位打架`);
    assertEqual(def.shadowCast, false, `${name}: 零厚度片投影会留硬边（lilypad 同口径）`);
  }
});

test('rail shape 位布局: 避开低 2 位（那是既有 orient 语义）', () => {
  assertTrue(RAIL_SHAPE_SHIFT >= 2, 'shape 起始位必须 ≥2');
  assertEqual(RAIL_SHAPE_MASK, 0x7, '6 档占 3 位');
  // 最高档写进 meta 后不得污染低 2 位
  const maxShape = Math.max(...Object.values(RAIL_SHAPE));
  const meta = metaWithShape(0, maxShape);
  assertEqual(meta & 3, 0, '☠️ shape 位不得落进低 2 位（否则台阶/梯子/床静默旋转）');
  // 保留低 2 位
  assertEqual(metaWithShape(3, RAIL_SHAPE.NS) & 3, 3, '写 shape 必须保留原低 2 位');
});

test('rail shape 表: 6 档的 orient 与实测逐档一致（照抄原版 y 值会错 SW/NE）', () => {
  for (const [name, shape] of Object.entries(RAIL_SHAPE)) {
    const entry = RAIL_SHAPE_TABLE[shape];
    assertTrue(!!entry, `${name} 必须有表项`);
    assertEqual(entry.orient, EXPECT_ORIENT[name],
      `☠️ ${name} 的 orient 必须是实测值 ${EXPECT_ORIENT[name]}（不是原版 y 换算）`);
    const wantName = (name === 'NS' || name === 'EW')
      ? RAIL_BLOCK_NAMES.straight : RAIL_BLOCK_NAMES.corner;
    assertEqual(entry.name, wantName, `${name} 的方块名`);
  }
});

test('rail shapeDirs: 与期望连接方向一致', () => {
  for (const [name, shape] of Object.entries(RAIL_SHAPE)) {
    assertDeepEqual([...shapeDirs(shape)].sort(), [...EXPECT_DIRS[name]].sort(), `${name} 连接方向`);
  }
});

test('rail deriveShape: 0/1/2 邻居的推导', () => {
  assertEqual(deriveShape([]), RAIL_SHAPE.NS, '孤立 → NS（原版孤立 rail 也是 NS）');
  assertEqual(deriveShape(['E']), RAIL_SHAPE.EW, '单东邻 → 东西直轨');
  assertEqual(deriveShape(['N']), RAIL_SHAPE.NS, '单北邻 → 南北直轨');
  assertEqual(deriveShape(['N', 'S']), RAIL_SHAPE.NS, '共线 → 直轨');
  assertEqual(deriveShape(['E', 'W']), RAIL_SHAPE.EW, '共线 → 直轨');
  assertEqual(deriveShape(['S', 'E']), RAIL_SHAPE.SE, '垂直 → 转角');
  assertEqual(deriveShape(['E', 'S']), RAIL_SHAPE.SE, '顺序无关');
  assertEqual(deriveShape(['N', 'W']), RAIL_SHAPE.NW);
  assertEqual(deriveShape(['E', 'N']), RAIL_SHAPE.NE);
  assertEqual(deriveShape(['S', 'W']), RAIL_SHAPE.SW);
});

test('rail deriveShape: 3+ 邻居优先保留当前 shape（防已成型轨道抖动）', () => {
  assertEqual(deriveShape(['N', 'S', 'E'], RAIL_SHAPE.NS), RAIL_SHAPE.NS,
    '当前 NS 的两向都还在 ⇒ 保留');
  assertEqual(deriveShape(['N', 'S', 'E'], RAIL_SHAPE.EW), RAIL_SHAPE.NS,
    '当前 EW 的 W 已不在 ⇒ 改选可用对');
  // 去重：重复方向不得当成多邻居
  assertEqual(deriveShape(['E', 'E']), RAIL_SHAPE.EW, '重复方向去重后是单邻居');
});

test('rail meta 往返: railWriteFor → shapeOfMeta 逐档读回', () => {
  for (const [name, shape] of Object.entries(RAIL_SHAPE)) {
    const w = railWriteFor(shape, 0);
    assertEqual(shapeOfMeta(w.meta), shape, `${name} 写后读回`);
    assertEqual(w.meta & 3, EXPECT_ORIENT[name], `${name} 低 2 位 = orient（mesher 读它转 UV）`);
  }
  // 越界 shape 回落 NS（防脏 meta 让表查空）
  assertEqual(shapeOfMeta(0xFF), RAIL_SHAPE.NS, '越界 shape 回落 NS');
});

test('rail 贴图: 直轨与转角各自采样对应 tile（不是同一张）', () => {
  assertEqual(getFaceTile('sand_train_track', 2), 'sand_train_track', '直轨 +Y 面');
  assertEqual(getFaceTile('sand_train_track_corner', 2), 'sand_train_track_conner', '转角 +Y 面');
});

// ---- 真实 mesher 发射路径：6 档的世界连接方向 ----

const RAIL_Y = 1 / 16;
const TILE_OF = {
  sand_train_track: 'sand_train_track',
  sand_train_track_corner: 'sand_train_track_conner',
};
// 贴图自身的连接边（像素 alpha 实测）：直轨=顶+底，转角=底+右
const TEX_EDGES = { sand_train_track: ['T', 'B'], sand_train_track_conner: ['B', 'R'] };

/**
 * 用真实 mesher 发射一格轨道，反解它连接的世界方向。
 * ☠️ 只取「y == 1/16 且落在本格」的 4 个顶点 —— section 视图带邻域，
 *    不筛会混入别的方块顶点（实测反算出 col=-52 这种越界值）。
 */
function worldDirsOf(reg, atlasMeta, name, meta) {
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  const y = WORLD_MIN_Y + 5;
  const idx = blockIndex(8, y, 8);
  col.blocks[idx] = reg.idOf(name);
  col.meta[idx] = meta;
  world.add(col);
  const out = buildSectionMesh(world.getSectionView(0, 0, 0), reg, atlasMeta, 0, 0, 0);
  const pos = out.cutout.positions, uv = out.cutout.uvs;
  const tileName = TILE_OF[name];
  const tile = atlasMeta.tiles[tileName];
  assertTrue(!!tile, `atlas 必须有 ${tileName} tile`);
  const vs = [];
  for (let v = 0; v < pos.length / 3; v++) {
    const lx = pos[v * 3] - 8, ly = pos[v * 3 + 1] - 5, lz = pos[v * 3 + 2] - 8;
    if (Math.abs(ly - RAIL_Y) > 1e-6) continue;
    if (lx < -1e-6 || lx > 1 + 1e-6 || lz < -1e-6 || lz > 1 + 1e-6) continue;
    const uL = (uv[v * 2] - tile.u0) / (tile.u1 - tile.u0);
    const vL = (uv[v * 2 + 1] - tile.v0) / (tile.v1 - tile.v0);
    const on = [];
    // atlas v 轴翻转：vL=1 → 贴图顶行(row0)，vL=0 → 底行(row15)
    if (vL > 0.99) on.push('T');
    if (vL < 0.01) on.push('B');
    if (uL < 0.01) on.push('L');
    if (uL > 0.99) on.push('R');
    vs.push({ lx, ly, lz, on });
  }
  assertEqual(vs.length, 4, `${name} meta=${meta} 必须恰好 4 个轨面顶点`);
  const dirs = new Set();
  for (const e of TEX_EDGES[tileName]) {
    const onEdge = vs.filter((p) => p.on.includes(e));
    if (onEdge.length < 2) continue;
    if (onEdge.every((p) => Math.abs(p.lx) < 1e-6)) dirs.add('W');
    if (onEdge.every((p) => Math.abs(p.lx - 1) < 1e-6)) dirs.add('E');
    if (onEdge.every((p) => Math.abs(p.lz) < 1e-6)) dirs.add('N');
    if (onEdge.every((p) => Math.abs(p.lz - 1) < 1e-6)) dirs.add('S');
  }
  return { dirs: [...dirs].sort(), y: vs[0].ly };
}

test('rail 几何: 6 档走真实 mesher → 世界连接方向与 shape 语义逐档一致', async () => {
  const reg = makeRegistry();
  const atlasMeta = await fetch(resourceUrl('assets/atlas.json')).then((r) => r.json());
  for (const [name, shape] of Object.entries(RAIL_SHAPE)) {
    const w = railWriteFor(shape, 0);
    const { dirs, y } = worldDirsOf(reg, atlasMeta, w.name, w.meta);
    assertDeepEqual(dirs, [...EXPECT_DIRS[name]].sort(),
      `☠️ ${name}（orient=${w.orient}）的世界连接方向必须是 ${EXPECT_DIRS[name].join(',')}`);
    assertEqual(y, RAIL_Y, `${name} 轨面 y 恒 1/16（贴支撑方块顶面之上）`);
  }
});

test('rail 几何: 零厚度（y 上下界相同）+ 满格幅', async () => {
  const reg = makeRegistry();
  const atlasMeta = await fetch(resourceUrl('assets/atlas.json')).then((r) => r.json());
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  const y = WORLD_MIN_Y + 5;
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  col.blocks[blockIndex(8, y, 8)] = reg.idOf(w.name);
  col.meta[blockIndex(8, y, 8)] = w.meta;
  world.add(col);
  const out = buildSectionMesh(world.getSectionView(0, 0, 0), reg, atlasMeta, 0, 0, 0);
  const pos = out.cutout.positions;
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (let v = 0; v < pos.length / 3; v++) {
    const lx = pos[v * 3] - 8, ly = pos[v * 3 + 1] - 5, lz = pos[v * 3 + 2] - 8;
    if (lx < -1e-6 || lx > 1 + 1e-6 || lz < -1e-6 || lz > 1 + 1e-6) continue;
    minY = Math.min(minY, ly); maxY = Math.max(maxY, ly);
    minX = Math.min(minX, lx); maxX = Math.max(maxX, lx);
  }
  assertEqual(maxY - minY, 0, '☠️ 零厚度：y 上下界必须相同（原版 from[1] to[1]）');
  assertEqual(minX, 0, '满格幅 x 从 0');
  assertEqual(maxX, 1, '满格幅 x 到 1');
});

test('rail 碰撞: solid:false ⇒ 不进玩家碰撞盒集（collisionBoxesOf 无 rail 项）', () => {
  const reg = makeRegistry();
  // 轨道声明 solid:false ⇒ WorldData.isSolid 为 false ⇒ 玩家站在支撑方块顶面
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  const y = WORLD_MIN_Y + 5;
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  col.blocks[blockIndex(8, y, 8)] = reg.idOf(w.name);
  col.blocks[blockIndex(8, y - 1, 8)] = reg.idOf('stone');
  world.add(col);
  assertEqual(world.isSolid(8, y, 8), false, '轨道格不实心（薄片不拦人）');
  assertEqual(world.isSolid(8, y - 1, 8), true, '支撑格实心（车站它顶面）');
});

test('rail RAIL_DIRS: 四方向与 minecart DIRECTION_VECTORS 同枚举语义', () => {
  assertDeepEqual(RAIL_DIRS.map((d) => d.key), ['E', 'S', 'W', 'N']);
  assertDeepEqual(RAIL_DIRS.map((d) => [d.dx, d.dz]), [[1, 0], [0, 1], [-1, 0], [0, -1]]);
});
// ---- 自动连接（用户 2026-12-04 的两条规则）----
//
// ☠️ 规则②「已连接到其他轨道的不再改贴图」是**核心约束**：它把「每次重算全部邻居」
//    变成「只动没连上的」⇒ 已成型路网不被新支线改写。
// ☠️ 挖除时规则②**不适用**（连接已断必须重算）—— 与放置不对称，必须分开钉。

/** 造一个带假 scheduler 的 editor（只验方块写入，不做真 remesh）。 */
function makeEditor() {
  const world = new WorldData(makeRegistry());
  world.add(new ChunkColumn(0, 0));
  const scheduler = { remeshSections() {}, enqueueLight() {}, bumpVersion() {} };
  const editor = new WorldEditor({ world, scheduler, persistence: null });
  return { world, editor, registry: world.registry };
}
const RAIL_TEST_Y = WORLD_MIN_Y + 5;
function putRail(world, registry, x, z) {
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  world.setBlock(x, RAIL_TEST_Y, z, registry.idOf(w.name), w.meta);
}
function shapeAt(world, x, z) {
  if (world.getBlockId(x, RAIL_TEST_Y, z) === 0) return 'air';
  return shapeOfMeta(world.getBlockMeta(x, RAIL_TEST_Y, z));
}

test('rail 连接规则①: 孤立轨道旁放一节 → 两节自动接上', () => {
  const { world, editor, registry } = makeEditor();
  putRail(world, registry, 5, 8);
  assertEqual(shapeAt(world, 5, 8), RAIL_SHAPE.NS, '孤立时是 NS');
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  editor.setBlock({ x: 6, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  assertEqual(shapeAt(world, 5, 8), RAIL_SHAPE.EW, '☠️ 既有那节必须被改成 EW（规则①）');
  assertEqual(shapeAt(world, 6, 8), RAIL_SHAPE.EW, '新那节也是 EW');
});

test('rail 连接规则②: 已连接的轨道不被新支线改写', () => {
  const { world, editor, registry } = makeEditor();
  for (const x of [4, 5, 6]) putRail(world, registry, x, 8);
  for (const x of [4, 5, 6]) {
    const w = railWriteFor(RAIL_SHAPE.EW, 0);
    editor.setBlock({ x, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  }
  const before = [4, 5, 6].map((x) => shapeAt(world, x, 8));
  assertDeepEqual(before, [RAIL_SHAPE.EW, RAIL_SHAPE.EW, RAIL_SHAPE.EW], '直线成型');
  // 在 5 号南侧放支线：5 号已连 4 和 6 ⇒ 规则②不得改它
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  editor.setBlock({ x: 5, y: RAIL_TEST_Y, z: 9, id: registry.idOf(w.name), meta: w.meta });
  assertDeepEqual([4, 5, 6].map((x) => shapeAt(world, x, 8)), before,
    '☠️ 已连接的三节全部不变（这是用户规则②，缺它会把成型路网改成 T 形）');
  assertEqual(shapeAt(world, 5, 9), RAIL_SHAPE.NS, '新支线朝北接上');
});

test('rail 连接: 两垂直邻居 → 转角档（不是直轨）', () => {
  const { world, editor, registry } = makeEditor();
  putRail(world, registry, 6, 8);   // 东
  putRail(world, registry, 5, 9);   // 南
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  editor.setBlock({ x: 5, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  assertEqual(shapeAt(world, 5, 8), RAIL_SHAPE.SE, '中心格必须是 SE 转角');
  assertEqual(registry.nameOf(world.getBlockId(5, RAIL_TEST_Y, 8)), 'sand_train_track_corner',
    '☠️ 转角要换方块名（直轨↔转角是两个 geometry）');
});

test('rail 连接: 挖除时规则②不适用 —— 两端必须重算（不对称）', () => {
  const { world, editor, registry } = makeEditor();
  for (const x of [4, 5, 6]) putRail(world, registry, x, 8);
  for (const x of [4, 5, 6]) {
    const w = railWriteFor(RAIL_SHAPE.EW, 0);
    editor.setBlock({ x, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  }
  editor.setBlock({ x: 5, y: RAIL_TEST_Y, z: 8, id: 0, meta: 0 });   // 挖中间
  assertEqual(shapeAt(world, 5, 8), 'air');
  assertEqual(shapeAt(world, 4, 8), RAIL_SHAPE.NS, '☠️ 左端断连后必须回孤立 NS');
  assertEqual(shapeAt(world, 6, 8), RAIL_SHAPE.NS, '☠️ 右端同理（否则指着断口）');
});

test('rail 连接: 一层不递归 —— 远端已连接的格不受影响', () => {
  const { world, editor, registry } = makeEditor();
  for (const x of [3, 4, 5, 6, 7]) putRail(world, registry, x, 8);
  for (const x of [3, 4, 5, 6, 7]) {
    const w = railWriteFor(RAIL_SHAPE.EW, 0);
    editor.setBlock({ x, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  }
  const before = [3, 4, 5, 6, 7].map((x) => shapeAt(world, x, 8));
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  editor.setBlock({ x: 8, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  assertDeepEqual([3, 4, 5, 6, 7].map((x) => shapeAt(world, x, 8)), before,
    'shape 只依赖邻居存在性 ⇒ 一层足够，远端不得连锁改写');
});

test('rail 连接: 重复放同形态 → no-change 零写入（防多余 remesh）', () => {
  const { world, editor, registry } = makeEditor();
  putRail(world, registry, 5, 8);
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  const r = editor.setBlock({ x: 5, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  assertDeepEqual(r.skipped.map((s) => s.reason), ['no-change']);
});

test('rail 连接: setBlocks 批量路径与单块同口径（TNT 炸轨也要重算）', () => {
  const { world, editor, registry } = makeEditor();
  for (const x of [4, 5, 6]) putRail(world, registry, x, 8);
  for (const x of [4, 5, 6]) {
    const w = railWriteFor(RAIL_SHAPE.EW, 0);
    editor.setBlock({ x, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  }
  // 批量挖中间（模拟 TNT）—— 必须与单块挖除同样触发两端重算
  editor.setBlocks([{ x: 5, y: RAIL_TEST_Y, z: 8, id: 0, meta: 0 }]);
  assertEqual(shapeAt(world, 4, 8), RAIL_SHAPE.NS, '☠️ 批量路径漏接线则两端仍指断口');
  assertEqual(shapeAt(world, 6, 8), RAIL_SHAPE.NS);
});

// ---- 轨道支撑（2026-12-04 实测缺陷的回归防线）----
//
// ☠️ 根因：轨道改成 solid:false 薄片后，**悬空轨道不再托住车与玩家**
//    ⇒ 玩家穿过薄片掉到下方地面、而车仍在轨道格 ⇒ 车悬空、乘客够不到
//    （浏览器实测 playerY=16 而 carTopY=18.9，绑定永不发生）。
//    旧口径轨道 solid:true 自己就是支撑，所以这个缺陷从未暴露。
// ⇒ 判据落在 supportSatisfied 单一权威（与「挖支撑自动掉落」同源）。

test('rail 支撑: 下方空气 → supportSatisfied false；下方实心 → true', () => {
  const { world, registry } = makeEditor();
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  const id = registry.idOf(w.name);
  world.setBlock(5, RAIL_TEST_Y, 8, id, w.meta);
  assertFalse(supportSatisfied(world, registry, 5, RAIL_TEST_Y, 8, id, w.meta),
    '☠️ 悬空轨道必须判无支撑（否则车悬空、玩家掉下去）');
  world.setBlock(5, RAIL_TEST_Y - 1, 8, registry.idOf('stone'), 0);
  assertTrue(supportSatisfied(world, registry, 5, RAIL_TEST_Y, 8, id, w.meta),
    '下方 stone → 有支撑');
});

test('rail 支撑: 挖掉支撑方块 → 轨道自动掉落（_propagateSupport 已纳入 rail）', () => {
  const { world, editor, registry } = makeEditor();
  world.setBlock(5, RAIL_TEST_Y - 1, 8, registry.idOf('stone'), 0);
  const w = railWriteFor(RAIL_SHAPE.NS, 0);
  editor.setBlock({ x: 5, y: RAIL_TEST_Y, z: 8, id: registry.idOf(w.name), meta: w.meta });
  assertNotEqual(world.getBlockId(5, RAIL_TEST_Y, 8), 0, '有支撑时轨道存在');
  editor.setBlock({ x: 5, y: RAIL_TEST_Y - 1, z: 8, id: 0, meta: 0 });
  assertEqual(world.getBlockId(5, RAIL_TEST_Y, 8), 0,
    '☠️ 挖支撑后轨道必须掉落（否则世界里留一片悬空轨道）');
});
