// src/tests/test-block-support.js — 方块支撑检查与邻居传播（批次二 Task 1）
//
// 判据选型：支撑类缺陷的形态是「挖掉墙后火把还悬在空中」——
// 数值判据（方块数/顶点数）对此零判别力，必须逐格断言「那一格变成 air 了」。
//
// ⚠️ 负向验证必需：注掉传播调用后断言必须真 FAIL（否则判据可能恒真）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import {
  SUPPORT_RULES, supportSatisfied, unsupportedNeighbors,
} from '../voxel/block-support.js';

const SEED = 12345;
void SEED;

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 造一个 16³ 测试列（y 从 WORLD_MIN_Y+1 起），返回 {world, col, reg, id} */
function makeWorld() {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  world.add(col);
  return { world, col, reg, id: (n) => reg.idOf(n), Y: WORLD_MIN_Y + 8 };
}

test('支撑: 规则表覆盖 native_ 的附着类方块', () => {
  for (const n of ['native_torch', 'native_ladder', 'native_wheat',
    'native_sapling_oak', 'native_sapling_birch', 'native_sapling_spruce', 'native_brown_mushroom']) {
    assertTrue(Object.prototype.hasOwnProperty.call(SUPPORT_RULES, n), `${n} 缺支撑规则`);
  }
  assertEqual(SUPPORT_RULES.native_wheat, 'crop');
  assertEqual(SUPPORT_RULES.native_brown_mushroom, 'mushroom');
});

test('支撑: 火把 meta=0 需下方 solid（玻璃也算支撑）', () => {
  const { world, col, reg, id, Y } = makeWorld();
  const x = 8, z = 8;
  // 下方空气 → 失支撑
  col.blocks[blockIndex(x, Y, z)] = id('native_torch');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_torch'), 0), false);
  // 下方石头 → 满足
  col.blocks[blockIndex(x, Y - 1, z)] = id('stone');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_torch'), 0), true);
  // 下方玻璃（solid 但 opaque=false）→ 仍满足（上游口径）
  col.blocks[blockIndex(x, Y - 1, z)] = id('glass_block');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_torch'), 0), true);
});

test('支撑: 火把 meta=1..4 需对应方向墙 opaque', () => {
  const { world, col, reg, id, Y } = makeWorld();
  const x = 8, z = 8;
  col.blocks[blockIndex(x, Y, z)] = id('native_torch');
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let m = 1; m <= 4; m++) {
    // 无墙 → 失支撑
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_torch'), m), false, `meta=${m} 无墙`);
    const [dx, dz] = DIRS[m - 1];
    col.blocks[blockIndex(x + dx, Y, z + dz)] = id('stone');
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_torch'), m), true, `meta=${m} 有墙`);
    col.blocks[blockIndex(x + dx, Y, z + dz)] = 0;
  }
});

test('支撑: 梯子 meta&3 指向的墙必须**实心**（玻璃算墙，藤蔓/梯子不算）', () => {
  // ☠️ 判据翻转（2026-11-30 用户）：「这里的方块要求是实心方块，非实心方块（比如干草、
  //   藤蔓等）的表面是不应该附着梯子的」。旧判据是 `isOpaque`，它把**实心玻璃**判成不算墙，
  //   于是「玻璃墙上放梯子」放下去就掉 —— 那不是用户要的语义。
  //   ⚠️ 火把的贴墙档**仍是 opaque**（下方另一条用例钉住）：两者刻意不同，别一起改。
  const { world, col, reg, id, Y } = makeWorld();
  const x = 8, z = 8;
  col.blocks[blockIndex(x, Y, z)] = id('native_ladder');
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let m = 0; m < 4; m++) {
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_ladder'), m), false, `meta=${m} 无墙`);
    const [dx, dz] = DIRS[m];
    col.blocks[blockIndex(x + dx, Y, z + dz)] = id('stone');
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_ladder'), m), true, `meta=${m} 有墙`);
    // 玻璃：solid=true / opaque=false ⇒ **算墙**（用户口径 = 实心）
    col.blocks[blockIndex(x + dx, Y, z + dz)] = id('glass_block');
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_ladder'), m), true, `meta=${m} 玻璃是实心 ⇒ 算墙`);
    // 非实心的一律不算墙：藤蔓 / 花草 / 梯子自己 / 火把 / 水
    for (const bad of ['vine', 'short_grass', 'native_ladder', 'native_torch', 'water']) {
      col.blocks[blockIndex(x + dx, Y, z + dz)] = id(bad);
      assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_ladder'), m), false, `meta=${m} ${bad} 非实心 ⇒ 不算墙`);
    }
    col.blocks[blockIndex(x + dx, Y, z + dz)] = 0;
  }
});

test('支撑: 火把贴墙档仍要 opaque（玻璃不算）—— 与梯子刻意不同，不得一起改', () => {
  const { world, col, reg, id, Y } = makeWorld();
  col.blocks[blockIndex(8, Y, 8)] = id('native_torch');
  col.blocks[blockIndex(9, Y, 8)] = id('glass_block');
  assertEqual(supportSatisfied(world, reg, 8, Y, 8, id('native_torch'), 1), false,
    '火把 meta=1（墙在 +x）遇玻璃仍失支撑 —— 上游「贴得牢吗」口径本轮不动');
  col.blocks[blockIndex(9, Y, 8)] = id('stone');
  assertEqual(supportSatisfied(world, reg, 8, Y, 8, id('native_torch'), 1), true);
});

test('支撑: 小麦只认 native_farmland（不是任意土）', () => {
  const { world, col, reg, id, Y } = makeWorld();
  const x = 8, z = 8;
  col.blocks[blockIndex(x, Y, z)] = id('native_wheat');
  for (const bad of ['dirt', 'grass', 'sand', 'stone']) {
    col.blocks[blockIndex(x, Y - 1, z)] = id(bad);
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_wheat'), 0), false, `${bad} 不该托住小麦`);
  }
  col.blocks[blockIndex(x, Y - 1, z)] = id('native_farmland');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_wheat'), 0), true);
});

test('支撑: 树苗认草/土族，蘑菇认 solid∧opaque', () => {
  const { world, col, reg, id, Y } = makeWorld();
  const x = 8, z = 8;
  col.blocks[blockIndex(x, Y, z)] = id('native_sapling_oak');
  for (const ok of ['grass', 'dirt', 'snow_grass', 'native_farmland']) {
    col.blocks[blockIndex(x, Y - 1, z)] = id(ok);
    assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_sapling_oak'), 0), true, `${ok} 应托住树苗`);
  }
  col.blocks[blockIndex(x, Y - 1, z)] = id('glass_block');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_sapling_oak'), 0), false, '玻璃不托树苗');

  col.blocks[blockIndex(x, Y, z)] = id('native_brown_mushroom');
  col.blocks[blockIndex(x, Y - 1, z)] = id('stone');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_brown_mushroom'), 0), true);
  col.blocks[blockIndex(x, Y - 1, z)] = id('glass_block');
  assertEqual(supportSatisfied(world, reg, x, Y, z, id('native_brown_mushroom'), 0), false, '蘑菇需 opaque');
});

test('支撑: unsupportedNeighbors 只返回真正失支撑的格', () => {
  const { world, col, reg, id, Y } = makeWorld();
  // (8,Y,8) 放石头当地板；(8,Y+1,8) 火把立其上；(9,Y+1,8) 另一个火把无支撑
  col.blocks[blockIndex(8, Y, 8)] = id('stone');
  col.blocks[blockIndex(8, Y + 1, 8)] = id('native_torch');
  col.blocks[blockIndex(9, Y + 1, 8)] = id('native_torch');
  // 挖掉 (8,Y,8) 后：它上方的火把失支撑；(9,Y+1,8) 本来就失支撑但不是邻居 → 不返回
  col.blocks[blockIndex(8, Y, 8)] = 0;
  const list = unsupportedNeighbors(world, reg, 8, Y, 8);
  assertEqual(list.length, 1, '只应返回上方那一格');
  assertEqual(list[0].y, Y + 1);
  assertEqual(list[0].id, id('native_torch'));
});

test('支撑: 无规则方块恒满足（不得误删普通方块）', () => {
  const { world, reg, id, Y } = makeWorld();
  for (const n of ['stone', 'dirt', 'glass_block', 'native_gravel', 'native_snow_layer']) {
    assertEqual(supportSatisfied(world, reg, 8, Y, 8, id(n), 0), true, `${n} 不该有支撑门`);
  }
});
// ---------------------------------------------------------------------------
// 邻居传播接线（端到端）—— 抓「判据对但没接进唯一写入口」
// ---------------------------------------------------------------------------

/** 最小 Scheduler 桩：只需 remeshSections / enqueueLight 两个方法（形状对齐真实调用） */
function makeSchedulerStub() {
  return { remeshSections() {}, enqueueLight() {} };
}

test('支撑传播: 经 WorldEditor.setBlock 挖掉支撑墙 ⇒ 火把与梯子都掉落', async () => {
  const { WorldEditor } = await import('../core/world-editor.js');
  const { world, col, reg, id, Y } = makeWorld();
  const editor = new WorldEditor({ world, scheduler: makeSchedulerStub() });
  // 墙在 (8,Y,8)；火把贴在它 +x 面（meta=1 ⇒ 墙在 +x ⇒ 火把在 (7,Y,8) 的 +x 是墙）
  col.blocks[blockIndex(8, Y, 8)] = id('stone');
  col.blocks[blockIndex(7, Y, 8)] = id('native_torch');
  col.meta[blockIndex(7, Y, 8)] = 1;
  // 梯子贴在墙的 −x 面（meta=0 ⇒ +x 方向是墙）⇒ 放在 (7,Y,9) 不对，改放 (7,Y+1,8)
  col.blocks[blockIndex(7, Y + 1, 8)] = id('native_ladder');
  col.meta[blockIndex(7, Y + 1, 8)] = 0;

  const report = editor.setBlock({ x: 8, y: Y, z: 8, id: 0 });
  assertTrue(report.changes.length > 0, '挖墙本身必须成功');
  assertEqual(world.getBlockId(7, Y, 8), 0, '火把必须随墙掉落');
  assertEqual(world.getBlockId(7, Y + 1, 8), 0, '梯子必须随墙掉落');
});

test('支撑传播: 递归有界（连锁掉落不无限递归）', async () => {
  const { WorldEditor } = await import('../core/world-editor.js');
  const { world, col, reg, id, Y } = makeWorld();
  const editor = new WorldEditor({ world, scheduler: makeSchedulerStub() });
  // 竖直叠 12 层花（最底下一层土），挖土 ⇒ 整条链逐层掉落，
  // 但**不得超过递归上限**（SUPPORT_MAX_DEPTH=8）—— 这正是本用例要钉的：
  // 无界递归在病态地形（深堆叠）下会把主线程卡死。
  col.blocks[blockIndex(8, Y, 8)] = id('dirt');
  for (let k = 1; k <= 12; k++) {
    col.blocks[blockIndex(8, Y + k, 8)] = id('flower');
  }
  editor.setBlock({ x: 8, y: Y, z: 8, id: 0 });
  assertEqual(world.getBlockId(8, Y + 1, 8), 0, '第一朵花失去土 ⇒ 掉');
  // 递归上限内的都掉；超限的那几层留着（下次编辑再清）——
  // 这是「有界」的可观测后果，不是缺陷：宁可漏删几格，不可卡死主线程。
  assertEqual(world.getBlockId(8, Y + 8, 8), 0, '第 8 层在上限内 ⇒ 已掉');
  assertTrue(world.getBlockId(8, Y + 12, 8) !== 0 || world.getBlockId(8, Y + 9, 8) !== 0,
    '超出递归上限的层必须停下（否则递归无界）');
});

test('支撑传播: 普通方块不受影响（stone 挖 stone 不连带删邻居）', async () => {
  const { WorldEditor } = await import('../core/world-editor.js');
  const { world, col, reg, id, Y } = makeWorld();
  const editor = new WorldEditor({ world, scheduler: makeSchedulerStub() });
  for (let dx = 0; dx < 3; dx++) col.blocks[blockIndex(7 + dx, Y, 8)] = id('stone');
  editor.setBlock({ x: 8, y: Y, z: 8, id: 0 });
  assertEqual(world.getBlockId(7, Y, 8), id('stone'), '左邻 stone 必须还在');
  assertEqual(world.getBlockId(9, Y, 8), id('stone'), '右邻 stone 必须还在');
});

test('支撑传播: 编辑预算 —— 1000 次 setBlock 的 p95 < 2ms', async () => {
  const { WorldEditor } = await import('../core/world-editor.js');
  const { world, col, reg, id, Y } = makeWorld();
  const editor = new WorldEditor({ world, scheduler: makeSchedulerStub() });
  // 预置一层地板 + 其上花，反复挖放地板触发支撑传播
  for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
    col.blocks[blockIndex(lx, Y, lz)] = id('dirt');
    col.blocks[blockIndex(lx, Y + 1, lz)] = id('flower');
  }
  const ts = [];
  for (let i = 0; i < 1000; i++) {
    const lx = i % 16, lz = (i * 7) % 16;
    const t = performance.now();
    editor.setBlock({ x: lx, y: Y, z: lz, id: 0 });
    ts.push(performance.now() - t);
    // 复位（不计时）
    col.blocks[blockIndex(lx, Y, lz)] = id('dirt');
    col.blocks[blockIndex(lx, Y + 1, lz)] = id('flower');
  }
  ts.sort((a, b) => a - b);
  const p95 = ts[Math.floor(ts.length * 0.95)];
  assertTrue(p95 < 2, `支撑传播 p95=${p95.toFixed(3)}ms 必须 < 2ms 编辑预算`);
});

// ---------------------------------------------------------------------------
// 放置期 meta 朝向（批次一 Task 4 只声明了语义，本 Task 接线）
// ---------------------------------------------------------------------------

test('放置朝向: 火把按命中面法线定 meta（顶面→0，侧面→对应墙方向）', async () => {
  const { attachmentMeta } = await import('../voxel/block-support.js');
  const reg = makeRegistry();
  const torch = reg.idOf('native_torch');
  // 命中顶面（法线 +Y）⇒ 立在地上 meta=0
  assertEqual(attachmentMeta(torch, reg, [0, 1, 0]), 0);
  // 命中底面（法线 −Y）⇒ 火把不能倒挂 ⇒ null（拒放）
  assertEqual(attachmentMeta(torch, reg, [0, -1, 0]), null);
  // 命中侧面：法线指向玩家 ⇒ 墙在法线的反方向
  //   法线 +X（墙在 −X 侧）⇒ 支撑墙方向 = −X ⇒ meta=2
  assertEqual(attachmentMeta(torch, reg, [1, 0, 0]), 2);
  assertEqual(attachmentMeta(torch, reg, [-1, 0, 0]), 1);
  assertEqual(attachmentMeta(torch, reg, [0, 0, 1]), 4);
  assertEqual(attachmentMeta(torch, reg, [0, 0, -1]), 3);
});

test('放置朝向: 梯子只能贴侧面（顶/底面拒放）', async () => {
  const { attachmentMeta } = await import('../voxel/block-support.js');
  const reg = makeRegistry();
  const ladder = reg.idOf('native_ladder');
  assertEqual(attachmentMeta(ladder, reg, [0, 1, 0]), null, '顶面拒放');
  assertEqual(attachmentMeta(ladder, reg, [0, -1, 0]), null, '底面拒放');
  // 梯子 meta&3 直接索引方向表（无「地上」档）⇒ 墙在 −X 时 meta=1
  assertEqual(attachmentMeta(ladder, reg, [1, 0, 0]), 1);
  assertEqual(attachmentMeta(ladder, reg, [-1, 0, 0]), 0);
  assertEqual(attachmentMeta(ladder, reg, [0, 0, 1]), 3);
  assertEqual(attachmentMeta(ladder, reg, [0, 0, -1]), 2);
});

test('放置朝向: 非附着方块返回 undefined（走既有 orientation 路径）', async () => {
  const { attachmentMeta } = await import('../voxel/block-support.js');
  const reg = makeRegistry();
  for (const n of ['stone', 'native_gravel', 'native_furnace', 'flower']) {
    assertEqual(attachmentMeta(reg.idOf(n), reg, [0, 1, 0]), undefined, `${n} 不该有附着 meta`);
  }
});

test('放置朝向: 算出的 meta 与支撑判据自洽（同一份方向表）', async () => {
  const { attachmentMeta, supportSatisfied } = await import('../voxel/block-support.js');
  const { world, col, reg, id, Y } = makeWorld();
  // 墙在 (8,Y,8)，玩家从 +X 侧看它 ⇒ 命中法线 +X ⇒ 火把落在 (9,Y,8)
  col.blocks[blockIndex(8, Y, 8)] = id('stone');
  for (const name of ['native_torch', 'native_ladder']) {
    const m = attachmentMeta(id(name), reg, [1, 0, 0]);
    assertTrue(m !== null && m !== undefined, `${name} 侧面必须可放`);
    col.blocks[blockIndex(9, Y, 8)] = id(name);
    assertEqual(supportSatisfied(world, reg, 9, Y, 8, id(name), m), true,
      `${name} 放置算出的 meta=${m} 必须与支撑判据自洽（否则放下去立刻掉）`);
  }
});

// ---------------------------------------------------------------------------
// 梯子：贴墙几何 + 攀爬（2026-11-29，用户实玩报告）
// ---------------------------------------------------------------------------

test('梯子: 几何必须是贴墙单片，不是居中交叉草片（用户报告「像枯草」）', async () => {
  // ☠️ 用户 2026-11-29：「你把梯子方块实现成类似枯草方块一样的非实心方块了」。
  // 实测根因：blocks-data 声明 geometry:'vine'，而 TEMPLATES.vine = crossQuads(0.8,0,1)
  //   ⇒ **2 片交叉、x/z ∈ [0.1,0.9] 居中**，与 flower（crossQuads(0.7,…)）同族。
  // 判据取真实模板顶点，不看截图 —— 「像不像草」屏幕像素零判别力。
  const { TEMPLATES } = await import('../mesh/mesher.js');
  const reg = makeRegistry();
  const def = BLOCKS.find((b) => b.name === 'native_ladder');
  const t = TEMPLATES[def.geometry];
  assertTrue(!!t, `梯子的 geometry '${def.geometry}' 必须有模板`);
  assertEqual(t.length, 1, '梯子必须是单片 quad（vine 是 2 片交叉）');
  // 单片必须**贴墙**：某一水平轴恒为 1/16 或 15/16（距墙 1/16），而不是居中
  const flat = t[0].v.flat();
  const xs = [], zs = [];
  for (let i = 0; i < flat.length; i += 3) { xs.push(flat[i]); zs.push(flat[i + 2]); }
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanZ = Math.max(...zs) - Math.min(...zs);
  const flushX = spanX < 1e-6, flushZ = spanZ < 1e-6;
  assertTrue(flushX || flushZ, `必须有一轴厚度为 0（单片贴墙）；实测 spanX=${spanX} spanZ=${spanZ}`);
  const plane = flushX ? xs[0] : zs[0];
  assertTrue(Math.abs(plane - 1 / 16) < 1e-6 || Math.abs(plane - 15 / 16) < 1e-6,
    `片面必须距墙 1/16（实测 ${plane}）—— 居中的 0.1/0.9 是草片`);
});

test('梯子: 四档 meta 各自贴对应墙面（朝向只能实测定，不能推）', async () => {
  const { TEMPLATES } = await import('../mesh/mesher.js');
  const { WALL_DIRS } = await import('../voxel/block-support.js');
  const def = BLOCKS.find((b) => b.name === 'native_ladder');
  const base = TEMPLATES[def.geometry];
  assertTrue(!!base, '梯子模板存在');
  // 基准档（meta 0）贴 +x 墙 ⇒ 片面 x = 15/16；其余三档由 orientation 旋转产出。
  // 这里钉住「基准档贴 +x」与 WALL_DIRS[0] 一致 —— 两者必须是同一张表。
  assertEqual(WALL_DIRS[0].join(','), '1,0', 'WALL_DIRS[0] 必须是 +x（与几何基准档同口径）');
  const flat = base[0].v.flat();
  const xs = [];
  for (let i = 0; i < flat.length; i += 3) xs.push(flat[i]);
  assertTrue(Math.max(...xs) - Math.min(...xs) < 1e-6, '基准档必须是 x 恒定（贴 +x 墙）');
  assertTrue(Math.abs(xs[0] - 15 / 16) < 1e-6, `基准档 x 必须 15/16（实测 ${xs[0]}）`);
});

test('梯子: 四档 meta 用真实 mesher 实测，各贴对应墙面（不是推的）', async () => {
  // ☠️ 实测抓到的真缺陷：WALL_DIRS 是 [+x,−x,+z,−z]，而 mesher 的 rotateOffset
  // 把基准 +x 依次转到 [+x,−z,−x,+z] —— **两套顺序不同**。直接用 meta&3 当 orient
  // 会让 meta1 的片面跑到 z=8.063 而非 x=8.063（贴错墙）。
  // 火把是中心对称细柱所以没暴露；梯子是单片，方向错立刻可见。
  // 判据必须走**真实 buildSectionMesh**，不能只查模板（模板只有基准档）。
  const { buildSectionMesh } = await import('../mesh/mesher.js');
  const { WALL_DIRS } = await import('../voxel/block-support.js');
  const reg = makeRegistry();
  const lid = reg.idOf('native_ladder'), stone = reg.idOf('stone');
  const vIdx = (dx, dy, dz) => dx + dz * 18 + dy * 324;
  for (let meta = 0; meta < 4; meta++) {
    const data = new Uint16Array(18 * 18 * 18);
    const light = new Uint8Array(18 * 18 * 18).fill(0xF0);
    const m = new Uint8Array(18 * 18 * 18);
    const d = WALL_DIRS[meta];
    data[vIdx(9 + d[0], 2, 9 + d[1])] = stone;
    data[vIdx(9, 2, 9)] = lid;
    m[vIdx(9, 2, 9)] = meta;
    const r = buildSectionMesh({ data, light, missing: false, meta: m }, reg, {}, 0, 0, 0);
    const c = r.cutout;
    assertEqual(c.vertexCount, 4, `meta${meta} 梯子必须是单片 4 顶点`);
    const pos = c.positions;
    const xs = [], zs = [];
    for (let i = 0; i < pos.length; i += 3) { xs.push(pos[i]); zs.push(pos[i + 2]); }
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanZ = Math.max(...zs) - Math.min(...zs);
    // 墙在 +x/−x ⇒ 片面 x 恒定；墙在 +z/−z ⇒ 片面 z 恒定
    if (d[0] !== 0) {
      assertTrue(spanX < 1e-6, `meta${meta} 墙在 x 侧，片面必须 x 恒定（实测 spanX=${spanX}）`);
      const want = d[0] > 0 ? 8 + 15 / 16 : 8 + 1 / 16;
      assertTrue(Math.abs(xs[0] - want) < 1e-6, `meta${meta} 片面 x 须 ${want}（实测 ${xs[0]}）`);
    } else {
      assertTrue(spanZ < 1e-6, `meta${meta} 墙在 z 侧，片面必须 z 恒定（实测 spanZ=${spanZ}）`);
      const want = d[1] > 0 ? 8 + 15 / 16 : 8 + 1 / 16;
      assertTrue(Math.abs(zs[0] - want) < 1e-6, `meta${meta} 片面 z 须 ${want}（实测 ${zs[0]}）`);
    }
  }
});
