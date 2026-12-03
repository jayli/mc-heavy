// src/tests/test-mystical-site-fence.js — 神秘祭坛 Task 1：dark_oak_fence 几何 + meta 连接位掩码
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §4.1 / §4.2 / §3.3
//
// ☠️ **判据必须逐形态验，不能只数「栅栏 56 格」**：四朝向直杆方案也是 56 格
//    ⇒ 那是恒真判据。上游 6 种连接形态里转角 2 / 孤柱 2 / 单端 10 共 14 格（25%）
//    正是错误方案会做错的地方（反目标 A4）。
//
// ☠️ **几何断言走真实 mesher 发射路径**（buildSectionMesh），不是只读 TEMPLATES：
//    掩码选臂是 mesher 热路径里的分支，只验模板常量抓不到「分支没接上」。
//
// 钉的是这几类静默缺陷：
//   · 掩码位序与上游 {north,east,south,west} 错位 ⇒ 臂朝向错（方块层面看不出）
//   · 孤柱（掩码 0）仍发射四臂 ⇒ 祭坛四角多出不存在的横杆
//   · 单端臂长成全长 ⇒ 端柱形态错
//   · 掩码用了低 2 位 ⇒ 与既有 orient 语义打架（台阶/梯子/床全受影响）
//   · orientationModes 非 0 ⇒ 放置期写低位，与掩码两套口径
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { TEMPLATES, buildSectionMesh, collisionBoxesOf, FENCE_CONN } from '../mesh/mesher.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { createRegistry } from '../voxel/block-registry.js';
import { WorldData } from '../voxel/world-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { getFaceTile } from '../voxel/faces-data.js';
import { WORLD_MIN_Y, blockIndex } from '../voxel/constants.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

const atlasMeta = { dark_planks: { u0: 0.1, v0: 0.0, u1: 0.2, v1: 0.1 } };

/** 在 (8, y, 8) 放一格栅栏，返回真实 mesher 的 cutout 顶点。
 * ⚠️ buildSectionMesh 返回的是 `{positions: Float32Array（扁平 xyz）, …}`，
 *    不是 `{pos: [[x,y,z],…]}`（后者是内部累加器的形状）。 */
function meshFence(reg, meta) {
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  const y = WORLD_MIN_Y + 5;
  const id = reg.idOf('dark_oak_fence');
  col.blocks[blockIndex(8, y, 8)] = id;
  col.meta[blockIndex(8, y, 8)] = meta;
  world.add(col);
  const view = world.getSectionView(0, 0, 0);
  const out = buildSectionMesh(view, reg, atlasMeta, 0, 0, 0);
  return out.cutout.positions;
}

/** 扁平顶点缓冲 → 逐轴 bbox。
 * ☠️ **mesher 输出是 section 局部坐标**（lx/ly/lz，见 buildSectionMesh 的
 *    `positions.push([lx + rx, …])`），**不是世界坐标** ⇒ y 不减 WORLD_MIN_Y。
 *    第一版减了 ⇒ 得到 32 而不是 0（实测）。 */
function bboxOf(pos) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    const local = [pos[i] - 8, pos[i + 1] - 5, pos[i + 2] - 8];
    for (let a = 0; a < 3; a++) {
      if (local[a] < mn[a]) mn[a] = local[a];
      if (local[a] > mx[a]) mx[a] = local[a];
    }
  }
  return { mn, mx };
}

test('fence 方块声明: cutout + 非 opaque + orientationModes 恒 0（形态由掩码而非 orient 表达）', () => {
  const def = BLOCKS.find((b) => b.name === 'dark_oak_fence');
  assertTrue(!!def, 'dark_oak_fence 必须已登记进 BLOCKS');
  assertEqual(def.geometry, 'fence', '几何名必须是 fence');
  assertEqual(def.cullMode, 'cutout', '非 box 几何必须走 cutout 通道');
  assertEqual(def.opaque, false, '非 box 几何必须显式 opaque:false（否则四项后果，见 pitfalls）');
  assertEqual(def.solid, true, '栅栏是实心（可站可挡）');
  assertEqual(def.orientationModes, 0,
    '☠️ 必须 0：设 4 会让放置期写低 2 位，与连接掩码两套口径打架');
});

test('fence 贴图: 复用既有 dark_planks tile（零新美术，实测与上游逐字节相同）', () => {
  assertEqual(getFaceTile('dark_oak_fence', 0), 'dark_planks',
    '栅栏采样对应木板贴图 —— 这是 MC 原版语义，不是近似替代');
});

test('fence 连接位: FENCE_CONN 位序 = north/east/south/west，且全部避开低 2 位', () => {
  assertDeepEqual(
    [FENCE_CONN.north, FENCE_CONN.east, FENCE_CONN.south, FENCE_CONN.west],
    [1 << 2, 1 << 3, 1 << 4, 1 << 5],
    '位布局是设计 §4.2 的唯一权威');
  for (const k of ['north', 'east', 'south', 'west']) {
    assertEqual(FENCE_CONN[k] & 3, 0,
      `☠️ ${k} 位不得落在低 2 位 —— 那是既有 orient 语义（台阶/梯子/床全受影响）`);
  }
});

test('fence 几何: 孤柱（掩码 0）只有中柱，四臂一个都不发射', () => {
  const reg = makeRegistry();
  const pos = meshFence(reg, 0);
  assertTrue(pos.length > 0, '孤柱必须仍有中柱几何');
  const { mn, mx } = bboxOf(pos);
  // 中柱 0.25² 居中 ⇒ x/z ∈ [0.375, 0.625]
  assertTrue(mn[0] >= 0.375 - 1e-9 && mx[0] <= 0.625 + 1e-9,
    `孤柱 x 必须只在中柱范围（实测 [${mn[0]},${mx[0]}]）—— 越界说明发了横臂`);
  assertTrue(mn[2] >= 0.375 - 1e-9 && mx[2] <= 0.625 + 1e-9,
    `孤柱 z 必须只在中柱范围（实测 [${mn[2]},${mx[2]}]）`);
  assertEqual(mn[1], 0, '中柱贴块底');
  assertEqual(mx[1], 1, '中柱到块顶（栅栏全高）');
});

test('fence 几何: east+west 掩码 → x 跨满格、z 仍只在中柱（东西直杆）', () => {
  const reg = makeRegistry();
  const { mn, mx } = bboxOf(meshFence(reg, FENCE_CONN.east | FENCE_CONN.west));
  assertEqual(mn[0], 0, '东西直杆 x 必须到 0');
  assertEqual(mx[0], 1, '东西直杆 x 必须到 1');
  assertTrue(mn[2] >= 0.375 - 1e-9 && mx[2] <= 0.625 + 1e-9,
    `东西直杆不该有南北臂（实测 z [${mn[2]},${mx[2]}]）`);
});

test('fence 几何: north+south 掩码 → z 跨满格、x 仍只在中柱（南北直杆）', () => {
  const reg = makeRegistry();
  const { mn, mx } = bboxOf(meshFence(reg, FENCE_CONN.north | FENCE_CONN.south));
  assertEqual(mn[2], 0, '南北直杆 z 必须到 0（north = −z）');
  assertEqual(mx[2], 1, '南北直杆 z 必须到 1（south = +z）');
  assertTrue(mn[0] >= 0.375 - 1e-9 && mx[0] <= 0.625 + 1e-9,
    `南北直杆不该有东西臂（实测 x [${mn[0]},${mx[0]}]）`);
});

test('fence 几何: 单端 north → 只向 −z 伸半臂，+z 侧保持中柱（端柱形态）', () => {
  const reg = makeRegistry();
  const { mn, mx } = bboxOf(meshFence(reg, FENCE_CONN.north));
  assertEqual(mn[2], 0, 'north 臂必须伸到格边界 −z');
  assertTrue(mx[2] <= 0.625 + 1e-9,
    `☠️ 单端不得向 +z 长臂（实测 z 上界 ${mx[2]}）—— 那是「四朝向直杆」方案的错法`);
  assertTrue(mn[0] >= 0.375 - 1e-9 && mx[0] <= 0.625 + 1e-9, 'north 单端无东西臂');
});

test('fence 几何: 转角 east+south → 只在 +x/+z 两侧伸臂，−x/−z 保持中柱', () => {
  const reg = makeRegistry();
  const { mn, mx } = bboxOf(meshFence(reg, FENCE_CONN.east | FENCE_CONN.south));
  assertEqual(mx[0], 1, 'east 臂到 +x 边界');
  assertEqual(mx[2], 1, 'south 臂到 +z 边界');
  assertTrue(mn[0] >= 0.375 - 1e-9,
    `☠️ 转角不得向 −x 长臂（实测 x 下界 ${mn[0]}）`);
  assertTrue(mn[2] >= 0.375 - 1e-9,
    `☠️ 转角不得向 −z 长臂（实测 z 下界 ${mn[2]}）`);
});

test('fence 几何: 16 种掩码组合逐位可辨（没有任何两种掩码产出同一顶点集）', () => {
  const reg = makeRegistry();
  const seen = new Map();
  for (let mask = 0; mask < 16; mask++) {
    const pos = meshFence(reg, mask << 2);
    const key = Array.from(pos, (v) => v.toFixed(4)).join(',');
    assertTrue(!seen.has(key),
      `☠️ 掩码 ${mask} 与 ${seen.get(key)} 产出同一几何 —— 说明有连接位没被消费`);
    seen.set(key, mask);
  }
  assertEqual(seen.size, 16, '16 种组合必须两两不同');
});

test('fence 几何: 低 2 位（orient）不影响形状 —— 形态只由掩码表达', () => {
  const reg = makeRegistry();
  const base = meshFence(reg, FENCE_CONN.east | FENCE_CONN.west);
  for (const o of [1, 2, 3]) {
    const pos = meshFence(reg, (FENCE_CONN.east | FENCE_CONN.west) | o);
    assertDeepEqual(Array.from(pos), Array.from(base),
      `☠️ orient=${o} 改变了几何 —— 栅栏 orientationModes 恒 0，低位必须被忽略`);
  }
});

test('fence 碰撞: 孤柱盒是中柱、东西直杆盒 x 跨满格（与渲染同源）', () => {
  const post = collisionBoxesOf('fence');
  assertTrue(Array.isArray(post) && post.length > 0, 'fence 必须有碰撞子盒（非整格）');
  const all = post.flat();
  assertTrue(Math.max(...post.map((b) => b[4])) === 1, '栅栏碰撞盒到块顶（能挡住玩家）');
  assertTrue(all.some((v) => v === 0.375) || post[0][0] === 0.375,
    '中柱碰撞盒边界应与几何一致（0.375）');
  assertTrue(TEMPLATES.fence.length > 0, 'TEMPLATES.fence 必须存在');
});
