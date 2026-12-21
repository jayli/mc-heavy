// src/tests/test-door-state.js — 门 / 活板门开合状态（2026-12-16）
//
// 覆盖四层，任何一层漂移都是「方块层面看不出」的静默缺陷：
//   ① 状态位纯函数（`voxel/door-state.js`）：bit2 读写保留其余位、竖直联动只连同 id 同朝向
//   ② 渲染档位（真实 `buildSectionMesh`）：开态门是关态门旋转 90°（逐 orient 互证）
//   ③ 碰撞盒（`collisionBoxesFor` + 真实 `PlayerPhysics.collidesAt`）：关态挡路、开态放行
//   ④ 切换写入只走注入的 editor（`toggleDoor` 纯函数不写第二份世界）
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertDeepEqual, assertNull } from './assert.js';
import {
  DOOR_OPEN_BIT, DOOR_OPEN_MASK, isDoorGeometry, isDoorBlock, isDoorOpen, setDoorOpen,
  doorTogglePlan, toggleDoor,
} from '../voxel/door-state.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { WORLD_MIN_Y } from '../voxel/constants.js';
import {
  TEMPLATES, templateKeyFor, collisionBoxesOf, collisionBoxesFor, rotateCollisionBoxes,
  buildSectionMesh,
} from '../mesh/mesher.js';
import { PlayerPhysics } from '../player/physics.js';

const DOORS = [
  'dark_oak_door', 'acacia_door', 'birch_door', 'iron_door', 'jungle_door', 'oak_door', 'spruce_door',
];
const TRAPDOORS = [
  'acacia_trapdoor', 'birch_trapdoor', 'cherry_trapdoor', 'iron_trapdoor', 'jungle_trapdoor',
  'spruce_trapdoor',
];

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

function makeWorld(reg) {
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  col.state = 'ready';
  world.add(col);
  return { world, col, reg };
}

/** 记录写入的 fake editor（与真实 editor 同形，顺带写 world 让多次切换读得到新 meta） */
function makeEditor(world) {
  return {
    calls: [],
    setBlock(c) {
      this.calls.push({ x: c.x, y: c.y, z: c.z, id: c.id, meta: c.meta ?? 0 });
      world.setBlock(c.x, c.y, c.z, c.id, c.meta ?? 0);
      return { changes: [c] };
    },
  };
}

// ---------------------------------------------------------------- ① 状态位纯函数

test('door-state: 状态位 = meta bit2；读写保留朝向低 2 位与活板门 half=top（bit3）', () => {
  assertEqual(DOOR_OPEN_BIT, 2, 'open 位固定在 bit2（与 Palace 烘焙口径同源）');
  assertEqual(DOOR_OPEN_MASK, 4);
  assertFalse(isDoorOpen(0), 'meta 0 关态');
  assertTrue(isDoorOpen(4), 'bit2 = 开路');
  // 朝向 0..3 往返 / 幂等
  for (let orient = 0; orient < 4; orient++) {
    const closed = setDoorOpen(orient, false);
    assertEqual(closed, orient, `orient=${orient} 关态保持低 2 位`);
    const opened = setDoorOpen(orient, true);
    assertEqual(opened, orient | 4, `orient=${orient} 开态只置 bit2`);
    assertEqual(setDoorOpen(opened, false), orient, '再关回原 orient');
    assertEqual(setDoorOpen(opened, true), opened, '重复开幂等');
  }
  // 活板门 bit3 = half=top 必须保留
  assertEqual(setDoorOpen(8 | 1, true), 8 | 1 | 4, 'half=top + orient1 开 ⇒ 保留 bit3');
  assertEqual(setDoorOpen(8 | 1 | 4, false), 8 | 1, '关回来仍保留 half=top');
});

test('door-state: isDoorBlock 判据 = geometry（13 种门全部命中，其它方块不命中）', () => {
  const reg = makeRegistry();
  for (const name of DOORS) {
    assertTrue(isDoorGeometry(reg.geometryNameOf(reg.idOf(name))), `${name} geometry=door`);
    assertTrue(isDoorBlock(reg.idOf(name), reg), `${name} 是门`);
  }
  for (const name of TRAPDOORS) {
    assertTrue(isDoorGeometry(reg.geometryNameOf(reg.idOf(name))), `${name} geometry=trapdoor`);
    assertTrue(isDoorBlock(reg.idOf(name), reg), `${name} 是活板门（也算门）`);
  }
  for (const name of ['air', 'stone', 'planks', 'firework_block', 'acacia_fence', 'chest']) {
    assertFalse(isDoorBlock(reg.idOf(name), reg), `${name} 不是门`);
  }
  assertFalse(isDoorBlock(0, reg), 'air id 0 不是门');
  assertFalse(isDoorBlock(undefined, reg), 'undefined 防御');
  assertFalse(isDoorGeometry('box'), 'box 不是门族几何');
});

// ---------------------------------------------------------------- ② 联动计划 / 写入

test('door-state: 平开门竖直联动（同 id 同朝向的 2 格一起切换）；异朝向 / 异型 / 活板门不联动', () => {
  const reg = makeRegistry();
  const { world } = makeWorld(reg);
  const oak = reg.idOf('oak_door');
  const Y = WORLD_MIN_Y + 10;
  world.setBlock(4, Y, 4, oak, 2);
  world.setBlock(4, Y + 1, 4, oak, 2);
  world.setBlock(4, Y + 2, 4, oak, 1);       // 朝向不同 → 不属于同一扇
  world.setBlock(5, Y, 4, reg.idOf('spruce_door'), 2); // 不同门型
  world.setBlock(6, Y, 4, reg.idOf('birch_trapdoor'), 0);
  world.setBlock(6, Y + 1, 4, reg.idOf('birch_trapdoor'), 0); // 活板门竖直不联动

  const plan = doorTogglePlan(world, reg, 4, Y, 4);
  assertTrue(plan.next, '关 → 开');
  assertEqual(plan.cells.length, 2, '只联动同 id 同朝向的两格');
  for (const c of plan.cells) assertEqual(c.meta, 2 | 4, '两格都置 open 且保留 orient=2');

  const planTop = doorTogglePlan(world, reg, 4, Y + 2, 4);
  assertEqual(planTop.cells.length, 1, '异朝向邻格不并入');

  const trap = doorTogglePlan(world, reg, 6, Y, 4);
  assertEqual(trap.cells.length, 1, '活板门只切自己（不竖直联动）');
  assertFalse(isDoorOpen(world.getBlockMeta(6, Y + 1, 4)), '邻格活板门未被写入');

  assertNull(doorTogglePlan(world, reg, 0, Y, 0), '非门格 → null 零计划');
});

test('door-state: toggleDoor 只经注入的 editor 写入；非门零写入；再切一次回到原状态', () => {
  const reg = makeRegistry();
  const { world } = makeWorld(reg);
  const editor = makeEditor(world);
  const oak = reg.idOf('oak_door');
  const Y = WORLD_MIN_Y + 10;
  world.setBlock(4, Y, 4, oak, 1);
  world.setBlock(4, Y + 1, 4, oak, 1);

  assertEqual(toggleDoor(world, reg, editor, 4, Y, 4), true, '第一次切 ⇒ 开');
  assertEqual(editor.calls.length, 2, '两格各写一次');
  assertTrue(editor.calls.every((c) => c.meta === (1 | 4)), '写入 meta 带 open 位且 orient 保留');
  assertEqual(world.getBlockMeta(4, Y, 4), 1 | 4);
  assertEqual(world.getBlockMeta(4, Y + 1, 4), 1 | 4);

  assertEqual(toggleDoor(world, reg, editor, 4, Y + 1, 4), false, '点在另一半也切回关');
  assertEqual(editor.calls.length, 4, '两次共写四格');
  assertEqual(world.getBlockMeta(4, Y, 4), 1, '恢复关态');
  assertEqual(world.getBlockMeta(4, Y + 1, 4), 1);

  world.setBlock(8, Y, 8, reg.idOf('stone'), 0);
  const before = editor.calls.length;
  assertNull(toggleDoor(world, reg, editor, 8, Y, 8), '非门 ⇒ null');
  assertEqual(editor.calls.length, before, '非门零写入');
});

// ---------------------------------------------------------------- ③ 渲染档位与几何

const atlasMeta = {
  oak_door_bottom: { u0: 0.0, v0: 0.0, u1: 0.1, v1: 0.1 },
  planks_birch: { u0: 0.2, v0: 0.0, u1: 0.3, v1: 0.1 },
  oak_trapdoor: { u0: 0.4, v0: 0.0, u1: 0.5, v1: 0.1 },
  stone: { u0: 0.6, v0: 0.0, u1: 0.7, v1: 0.1 },
};

/** 在单格上放一个方块并走真实 mesher，返回该格局部坐标顶点 [{x,y,z,u,v}] */
function meshSingle(reg, name, meta) {
  const { world } = makeWorld(reg);
  const Y = WORLD_MIN_Y + 8;
  world.setBlock(8, Y, 8, reg.idOf(name), meta);
  const view = world.getSectionView(0, 0, 0);
  const res = buildSectionMesh(view, reg, atlasMeta, 0, 0, 0);
  const ch = res.cutout.vertexCount > 0 ? res.cutout : res.opaque;
  const y0 = Y - WORLD_MIN_Y;
  const out = [];
  for (let i = 0; i < ch.vertexCount; i++) {
    out.push({
      x: ch.positions[i * 3] - 8,
      y: ch.positions[i * 3 + 1] - y0,
      z: ch.positions[i * 3 + 2] - 8,
      u: ch.uvs[i * 2],
      v: ch.uvs[i * 2 + 1],
    });
  }
  return out;
}

const bboxOf = (vs) => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of vs) {
    b[0] = Math.min(b[0], p.x); b[1] = Math.min(b[1], p.y); b[2] = Math.min(b[2], p.z);
    b[3] = Math.max(b[3], p.x); b[4] = Math.max(b[4], p.y); b[5] = Math.max(b[5], p.z);
  }
  return b;
};
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

test('door-state: 模板档位表（门 bit2 → door_open；活板门 open 优先于 top；其余几何原样）', () => {
  assertEqual(templateKeyFor('door', 0), 'door');
  assertEqual(templateKeyFor('door', 3), 'door');
  assertEqual(templateKeyFor('door', 4), 'door_open');
  assertEqual(templateKeyFor('door', 7), 'door_open');
  assertEqual(templateKeyFor('trapdoor', 0), 'trapdoor');
  assertEqual(templateKeyFor('trapdoor', 8), 'trapdoor_top');
  assertEqual(templateKeyFor('trapdoor', 4), 'trapdoor_open');
  assertEqual(templateKeyFor('trapdoor', 12), 'trapdoor_open', 'open 优先于 half=top');
  assertEqual(templateKeyFor('torch', 0), 'torch');
  assertEqual(templateKeyFor('torch', 4), 'wall_torch');
  assertEqual(templateKeyFor('lantern', 1), 'lantern_hanging');
  assertEqual(templateKeyFor('chain', 0), 'chain');
  assertEqual(templateKeyFor('chain', 1), 'chain_x');
  // 2026-12-21 修仙山庄：源里 chain 有 axis=z 一档（28 格沿 Z 的桥下链）—— meta 2 = chain_z。
  assertEqual(templateKeyFor('chain', 2), 'chain_z');
  assertEqual(templateKeyFor('stone', 0), 'stone');
  assertTrue(Array.isArray(TEMPLATES.door_open) && TEMPLATES.door_open.length === 6, 'door_open = 1 个箱体 6 quad');
});

test('door-state: 开态门几何 = 关态门绕格心旋转 90°（逐 orient 用真实 mesher 互证）', () => {
  const reg = makeRegistry();
  const closedBoxes = [];
  const openBoxes = [];
  for (let o = 0; o < 4; o++) {
    const c = bboxOf(meshSingle(reg, 'oak_door', o));
    const op = bboxOf(meshSingle(reg, 'oak_door', o | 4));
    closedBoxes.push(c);
    openBoxes.push(op);
  }
  // 关态基准：厚板贴 -X 侧（x∈[0,0.1875]）
  assertTrue(near(closedBoxes[0], [0, 0, 0, 0.1875, 1, 1]), `orient0 关态 bbox=${JSON.stringify(closedBoxes[0])}`);
  // 开态基准：厚板转 +90° 到 +Z 侧（z∈[13/16,1]）
  assertTrue(near(openBoxes[0], [0, 0, 13 / 16, 1, 1, 1]), `orient0 开态 bbox=${JSON.stringify(openBoxes[0])}`);
  // 开态(o) ≡ 关态(o+1)：90° 转向与 orient 同源
  for (let o = 0; o < 4; o++) {
    assertTrue(near(openBoxes[o], closedBoxes[(o + 1) % 4]),
      `开态 orient${o} 必须等于关态 orient${(o + 1) % 4}：${JSON.stringify(openBoxes[o])} vs ${JSON.stringify(closedBoxes[(o + 1) % 4])}`);
  }
});

test('door-state: 锁链 meta 0/1/2 分别竖 / 沿 X / 沿 Z（2026-12-21 修仙天桥：meta 不得再被 orient 二次旋转）', () => {
  const reg = makeRegistry();
  const yUp = bboxOf(meshSingle(reg, 'chain', 0));
  const xLong = bboxOf(meshSingle(reg, 'chain', 1));
  const zLong = bboxOf(meshSingle(reg, 'chain', 2));
  // 竖链：y 0..1、x/z 0.41..0.59
  assertTrue(Math.abs(yUp[1]) < 1e-6 && Math.abs(yUp[4] - 1) < 1e-6, `meta0 竖链 y 应 0..1：${JSON.stringify(yUp)}`);
  assertTrue(yUp[0] > 0.4 && yUp[3] < 0.6 && yUp[2] > 0.4 && yUp[5] < 0.6, `meta0 竖链 x/z 应窄：${JSON.stringify(yUp)}`);
  // meta1 沿 X：x 0..1、y/z 窄
  assertTrue(xLong[0] < 1e-6 && Math.abs(xLong[3] - 1) < 1e-6, `meta1 应沿 X（x 0..1）：${JSON.stringify(xLong)}`);
  assertTrue(xLong[1] > 0.4 && xLong[4] < 0.6 && xLong[2] > 0.4 && xLong[5] < 0.6, `meta1 应薄 y/z：${JSON.stringify(xLong)}`);
  // meta2 沿 Z：z 0..1、x/y 窄
  assertTrue(zLong[2] < 1e-6 && Math.abs(zLong[5] - 1) < 1e-6, `meta2 应沿 Z（z 0..1）：${JSON.stringify(zLong)}`);
  assertTrue(zLong[0] > 0.4 && zLong[3] < 0.6 && zLong[1] > 0.4 && zLong[4] < 0.6, `meta2 应薄 x/y：${JSON.stringify(zLong)}`);
});

test('door-state: 开态门的大面仍采门贴图（不是薄边的母材质）', () => {
  const reg = makeRegistry();
  const inDoorTile = (p) => p.u >= 0 - 1e-6 && p.u <= 0.1 + 1e-6;
  // 关态：±X 大面（x=0 或 0.1875）= 8 顶点采门贴图
  const closed = meshSingle(reg, 'oak_door', 0);
  const closedDoor = closed.filter(inDoorTile);
  assertEqual(closedDoor.length, 8, '关态门 8 顶点采门贴图（两个大面）');
  assertTrue(closedDoor.every((p) => p.x < 1e-9 || Math.abs(p.x - 0.1875) < 1e-9), '关态门面在 ±X 侧');
  // 开态：±Z 大面（z=0.8125 或 1）= 8 顶点采门贴图
  const open = meshSingle(reg, 'oak_door', 4);
  const openDoor = open.filter(inDoorTile);
  assertEqual(openDoor.length, 8, '开态门 8 顶点仍采门贴图');
  assertTrue(openDoor.every((p) => Math.abs(p.z - 13 / 16) < 1e-9 || Math.abs(p.z - 1) < 1e-9), '开态门面在 ±Z 侧');
});

test('door-state: 活板门开态竖板（真实 mesher）：关态薄板 y∈[0,3/16]，开态 x∈[13/16,1] 全高', () => {
  const reg = makeRegistry();
  const closed = bboxOf(meshSingle(reg, 'birch_trapdoor', 0));
  const top = bboxOf(meshSingle(reg, 'birch_trapdoor', 8));
  const open = bboxOf(meshSingle(reg, 'birch_trapdoor', 4));
  const openTop = bboxOf(meshSingle(reg, 'birch_trapdoor', 12));
  assertTrue(near(closed, [0, 0, 0, 1, 3 / 16, 1]), `贴底关态 ${JSON.stringify(closed)}`);
  assertTrue(near(top, [0, 13 / 16, 0, 1, 1, 1]), `贴顶关态 ${JSON.stringify(top)}`);
  assertTrue(near(open, [13 / 16, 0, 0, 1, 1, 1]), `开态竖板 ${JSON.stringify(open)}`);
  assertTrue(near(openTop, open), 'open 优先于 half=top（两档开态同形）');
});

// ---------------------------------------------------------------- ④ 碰撞

test('door-state: collisionBoxesFor 随 meta 选盒（门 / 活板门），其它几何零变化', () => {
  // 门：关态 -X 薄板 / 开态 +Z 薄板（未旋转，orient 在 physics 侧施加）
  assertDeepEqual(collisionBoxesFor('door', 0), [[0, 0, 0, 0.1875, 1, 1]]);
  assertDeepEqual(collisionBoxesFor('door', 4), [[0, 0, 13 / 16, 1, 1, 1]]);
  assertDeepEqual(collisionBoxesFor('door', 3), [[0, 0, 0, 0.1875, 1, 1]], '低 2 位 orient 不改盒形');
  // 活板门：贴底 / 贴顶 / 开态竖板（open 优先）
  assertDeepEqual(collisionBoxesFor('trapdoor', 0), [[0, 0, 0, 1, 3 / 16, 1]]);
  assertDeepEqual(collisionBoxesFor('trapdoor', 8), [[0, 13 / 16, 0, 1, 1, 1]]);
  assertDeepEqual(collisionBoxesFor('trapdoor', 4), [[13 / 16, 0, 0, 1, 1, 1]]);
  assertDeepEqual(collisionBoxesFor('trapdoor', 12), [[13 / 16, 0, 0, 1, 1, 1]]);
  // 非门几何：与 collisionBoxesOf 同源（逐位相等）
  assertEqual(JSON.stringify(collisionBoxesFor('planks_step', 1)), JSON.stringify(collisionBoxesOf('planks_step')));
  assertEqual(collisionBoxesFor('box', 0), null);
  // 与 rotateCollisionBoxes 组合：开态 orient1 = 关态 orient2（+X 侧）
  const openOrient1 = rotateCollisionBoxes(collisionBoxesFor('door', 4), 1);
  const closedOrient2 = rotateCollisionBoxes(collisionBoxesFor('door', 0), 2);
  assertDeepEqual(openOrient1, closedOrient2);
});

test('door-state: 真实物理碰撞 —— 关态门挡路、开态门放行；活板门开态从地板变竖墙', () => {
  const reg = makeRegistry();
  const { world } = makeWorld(reg);
  const Y = WORLD_MIN_Y + 8;
  const doorId = reg.idOf('oak_door');
  // 铺地板 y=Y，门放在 (5, Y+1, 5) 朝向 0（关态薄板 x∈[5,5.1875]）
  for (let x = 2; x <= 9; x++) for (let z = 2; z <= 9; z++) world.setBlock(x, Y, z, reg.idOf('stone'), 0);
  world.setBlock(5, Y + 1, 5, doorId, 0);
  const p = new PlayerPhysics(world);
  // 玩家中心在 (4.5, Y+1, 5.5)：朝 +X 跨进格 (5) 会被关态门挡
  assertTrue(p.collidesAt(5.0, Y + 1, 5.5), '关态门挡路（x 0..3/16 薄板横在通道里）');
  // 玩家中心在 (5.5, Y+1, 5.5)：z∈[5.2,5.8] 不与关态薄板 x∈[5,5.1875] 重叠 → 格内站得住
  assertFalse(p.collidesAt(5.5, Y + 1, 5.2), '东侧半格不在关态薄板内');
  // 开门（orient 0 → +Z 薄板 z∈[5.8125,6]）
  world.setBlock(5, Y + 1, 5, doorId, 4);
  assertFalse(p.collidesAt(5.0, Y + 1, 5.5), '开态门让开 +X 通道');
  assertFalse(p.collidesAt(5.5, Y + 1, 5.5), '开态门也允许站在格中');
  assertTrue(p.collidesAt(5.5, Y + 1, 5.85), '开态薄板实体仍在 +Z 侧（z≥5.8125）');

  // 活板门（放在地板层 y=Y+1 的格上）：关态是可站立的薄板，开态变竖墙不再托住玩家
  world.setBlock(7, Y + 1, 7, reg.idOf('birch_trapdoor'), 0);
  const top = Y + 1 + 3 / 16;
  assertFalse(p.collidesAt(7.5, top + 0.01, 7.5), '关态活板门顶面上可站（盒只到 y=Y+1+3/16）');
  assertTrue(p.collidesAt(7.5, top - 0.01, 7.5), '关态活板门本体确实挡在格中（判据非恒真）');
  // 玩家从上方落到关态活板门：停在 y = Y+1+3/16（被薄板托住）
  const tp = new PlayerPhysics(world);
  tp.pos = { x: 7.5, y: top + 2, z: 7.5 };
  for (let i = 0; i < 120; i++) tp.step(1 / 60);
  assertTrue(Math.abs(tp.pos.y - top) < 0.01, `关态活板门可站住，y=${tp.pos.y}（期望 ${top}）`);
  // 打开（orient0 → 竖板 x∈[7.8125,8]，全高 y∈[Y+1,Y+2]）
  world.setBlock(7, Y + 1, 7, reg.idOf('birch_trapdoor'), 4);
  assertTrue(p.collidesAt(7.9, top - 0.01, 7.5), '开态竖板在 +X 侧挡人（x≥7.8125）');
  assertFalse(p.collidesAt(7.5, top - 0.01, 7.5), '开态中央无板（不再托住玩家）');
  // 玩家从上方落到开态活板门同一格：会落到地板 Y+1（不再被薄板托住）
  const tp2 = new PlayerPhysics(world);
  tp2.pos = { x: 7.5, y: top + 2, z: 7.5 };
  for (let i = 0; i < 120; i++) tp2.step(1 / 60);
  assertTrue(Math.abs(tp2.pos.y - (Y + 1)) < 0.01, `开态活板门托不住人，落回地面 y=${tp2.pos.y}（期望 ${Y + 1}）`);
});
