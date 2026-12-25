// src/tests/test-minecarts.js — 矿车 Epic Tier 1 单测
// 覆盖「改坏了肉眼玩不出来」的部分：方向/转弯的模运算、铁轨判定的单一权威、
// 移动系统的跨格与吸附、连挂递归上限、serialize 往返、跨 column 索引迁移。
import { test } from './runner.js';
import { assertEqual, assertNotEqual, assertTrue, assertFalse, assertNull, assertNotNull } from './assert.js';
import * as THREE from 'three';
import {
  MinecartRenderer, createBodyGeometry, loadMinecartTexture,
} from '../render/minecart-renderer.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { EntityManager } from '../entities/entity-manager.js';
import {
  MINECART, TRACK_BLOCK_TYPES, MINECART_ITEM, MINECART_TYPE, MOVEMENT, MINECART_AABB,
  directionOf, leftOf, rightOf, rotationAngleOf,
  isTrackBlock, hasTrackAt, hasSolidAt,
} from '../entities/minecarts/minecart-config.js';
import {
  cellKey, availableTrackDirections, alignToTrack, checkTurn, planMinecartStep,
  minecartDefinition, MinecartService,
} from '../entities/minecarts/minecart-system.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 纯世界 fixture：预加载 cx/cz ∈ [-1, 2] 的 column（覆盖 x/z ∈ [-16, 47]）。 */
function makeWorld() {
  const registry = makeRegistry();
  const world = new WorldData(registry);
  for (let cx = -1; cx <= 2; cx++) {
    for (let cz = -1; cz <= 2; cz++) {
      const col = new ChunkColumn(cx, cz);
      col.state = 'ready';
      world.add(col);
    }
  }
  return { world, registry };
}

test('config: 冻结数值（速度/上限为 2026-12-06 用户裁定值；连挂/AABB 对齐 mc-lite）', () => {
  assertEqual(MINECART.speed, 3.0, '速度 3.0 格/秒（用户 2026-12-06 裁定由 mc-lite 2.0 上调，已乘 dt 故不 ×60）');
  assertEqual(MINECART.maxMinecarts, 30, '全局上限 30（用户 2026-12-06 裁定由 mc-lite 50 下调）');
  assertEqual(MINECART.maxLinked, 10, '连挂上限 10（mc-lite MAX_LINKED_MINECARTS）');
  assertEqual(MINECART.rideHeight, 0.75, '乘坐高度 0.75 = 原版墙顶 0.6875 上方 1px（车Y + 0.75）');
  assertEqual(MINECART.interactRange, 15, '交互射程 15（mc-lite hits[0].distance < 15）');
  assertEqual(MINECART_ITEM, 'mine_cart');
  assertEqual(MINECART_TYPE, 'minecart');
  // AABB 与 mc-lite BOUNDING_BOX 1.0×0.9×1.0 一致（position 是占据格坐标 = 格角 → 盒从 0 起）
  assertEqual(MINECART_AABB.min[0], 0, 'position 是格角 → 盒从 0 起');
  assertEqual(MINECART_AABB.max[0], 1, '盒宽 = width（格角语义）');
  assertEqual(MINECART_AABB.max[1], 0.9);
});

test('config: TRACK_BLOCK_TYPES 两项都在 registry 内（拼错则门控静默失效）', () => {
  const registry = makeRegistry();
  assertEqual(TRACK_BLOCK_TYPES.length, 2);
  for (const name of TRACK_BLOCK_TYPES) {
    assertNotNull(registry.idOf(name), `"${name}" 必须在 registry 内`);
    assertTrue(isTrackBlock(registry.idOf(name), registry), `"${name}" 必须判为铁轨`);
  }
  // 负向：非铁轨方块不得判为铁轨
  assertFalse(isTrackBlock(registry.idOf('stone'), registry), 'stone 不是铁轨');
  assertFalse(isTrackBlock(0, registry), 'id 0（air）不是铁轨');
});

test('directionOf: 四朝向 × 前进/后退', () => {
  assertEqual(directionOf(0, MOVEMENT.FORWARD).x, 1, 'EAST 前进 → +x');
  assertEqual(directionOf(0, MOVEMENT.FORWARD).z, 0);
  assertEqual(directionOf(1, MOVEMENT.FORWARD).z, 1, 'SOUTH 前进 → +z');
  assertEqual(directionOf(2, MOVEMENT.FORWARD).x, -1, 'WEST 前进 → -x');
  assertEqual(directionOf(3, MOVEMENT.FORWARD).z, -1, 'NORTH 前进 → -z');
  assertEqual(directionOf(0, MOVEMENT.BACKWARD).x, -1, 'EAST 后退 → -x');
  assertEqual(directionOf(2, MOVEMENT.BACKWARD).x, 1, 'WEST 后退 → +x');
  // idle 也返回基础方向（mc-lite getDirectionVector 只判 BACKWARD，其余走 base）
  assertEqual(directionOf(0, MOVEMENT.IDLE).x, 1);
  // 越界朝向回落 EAST（mc-lite `|| DIRECTION_VECTORS[0]` 语义）
  assertEqual(directionOf(9, MOVEMENT.FORWARD).x, 1);
});

test('leftOf/rightOf: 与前进方向正交，且公式对齐 mc-lite', () => {
  for (let o = 0; o < 4; o++) {
    const f = directionOf(o, MOVEMENT.FORWARD);
    const l = leftOf(o);
    const r = rightOf(o);
    assertEqual(f.x * l.x + f.z * l.z, 0, `朝向 ${o} 的左向须与前进正交`);
    assertEqual(f.x * r.x + f.z * r.z, 0, `朝向 ${o} 的右向须与前进正交`);
    // mc-lite 公式：left = (-fz, fx)，right = (fz, -fx)
    assertEqual(l.x, -f.z, `朝向 ${o} 左向 x = -forward.z`);
    assertEqual(l.z, f.x, `朝向 ${o} 左向 z = forward.x`);
    assertEqual(r.x, f.z, `朝向 ${o} 右向 x = forward.z`);
    assertEqual(r.z, -f.x, `朝向 ${o} 右向 z = -forward.x`);
  }
});

test('rotationAngleOf: 朝向 → 弧度（渲染层与逻辑层共用）', () => {
  assertEqual(rotationAngleOf(0), 0);
  assertEqual(rotationAngleOf(1), Math.PI / 2);
  assertEqual(rotationAngleOf(2), Math.PI);
  assertEqual(rotationAngleOf(3), Math.PI * 1.5);
});

test('hasTrackAt / hasSolidAt: 读真实世界数据', () => {
  const { world, registry } = makeWorld();
  world.setBlock(4, 10, 4, registry.idOf('sand_train_track'), 0);
  world.setBlock(5, 10, 4, registry.idOf('sand_train_track_corner'), 0);
  world.setBlock(4, 11, 4, registry.idOf('stone'), 0);
  world.setBlock(6, 10, 4, registry.idOf('water'), 0);
  assertTrue(hasTrackAt(world, registry, 4, 10, 4), '直轨格判为铁轨');
  assertTrue(hasTrackAt(world, registry, 5, 10, 4), '角轨格判为铁轨');
  assertFalse(hasTrackAt(world, registry, 4, 11, 4), '石头格不是铁轨');
  assertFalse(hasTrackAt(world, registry, 9, 10, 9), '空气格不是铁轨');
  assertTrue(hasSolidAt(world, registry, 4, 11, 4), '石头判为实心');
  // 负向：非实心方块（water 声明 solid:false，blocks-data.js:20）不得判为实心 ——
  // 缺这条则「忽略 solidTable 恒返 true」的注入抓不到（testing-policy §2.7）。
  assertFalse(hasSolidAt(world, registry, 6, 10, 4), '水声明 solid:false → 不实心');
  assertFalse(hasSolidAt(world, registry, 9, 10, 9), '空气不实心');
  // 轨道现在声明 solid:false（2026-12-04 贴顶面薄片）→ **不判为实心**。
  // 这与下面 water/cloud 两条构成一真一假对照对：缺任一条都抓不到「忽略 solidTable」的注入。
  assertFalse(hasSolidAt(world, registry, 4, 10, 4), '轨道声明 solid:false → 不实心（薄片不拦人）');
  // v1.96：cloud 改 solid:true → 矿车「前方实心不能穿」与「玩家头顶净空」都会把云算进去。
  // 与水那条构成**一真一假对照对**：缺任一条都抓不到「忽略 solidTable」的注入。
  world.setBlock(7, 10, 4, registry.idOf('cloud'), 0);
  assertTrue(hasSolidAt(world, registry, 7, 10, 4), '云声明 solid:true → 判为实心');
  // fallback：registry 缺省走 world.registry（minecart-config.js 的 `registry ?? world.registry`）
  assertTrue(hasTrackAt(world, null, 4, 10, 4), 'registry=null 时回落 world.registry');
  assertFalse(isTrackBlock(registry.idOf('sand_train_track'), undefined), 'registry=undefined → false（无 registry 可查）');
});

/** 造一辆车的 state（形状与 createState 一致）。 */
function car(x, y, z, orientation = 0, movementState = MOVEMENT.IDLE, extra = {}) {
  return {
    position: [x, y, z], orientation, movementState,
    lastTrack: extra.lastTrack ?? null,
    pendingTargetCell: extra.pendingTargetCell ?? null,
    linked: extra.linked ?? [],
    ...(extra.id ? { id: extra.id } : {}),
  };
}

/**
 * 铺一段轨道：从 (x0,y,z0) 沿 (dx,dz) 铺 n 格。
 *
 * ☠️ **2026-12-04 口径变更**：`y` 参数仍是**旧轨道层**（调用方沿用 10），
 *   但轨道现在铺在 **y+1**（= 车所在格）—— 轨道成了贴顶面薄片、车与它同格。
 *   同时在 y 层补 stone 支撑（薄片 solid:false，车站在支撑方块顶面）。
 *   这样既有用例的车坐标（y=11）一个字不用改，判据口径却跟着生产代码走了。
 */
function layTrack(world, registry, x0, y, z0, dx, dz, n, name = 'sand_train_track') {
  const trackId = registry.idOf(name);
  const stoneId = registry.idOf('stone');
  for (let i = 0; i < n; i++) {
    const x = x0 + dx * i, z = z0 + dz * i;
    world.setBlock(x, y, z, stoneId, 0);        // 支撑
    world.setBlock(x, y + 1, z, trackId, 0);    // 轨道薄片（与车同格）
  }
}

/**
 * 最小 service stub。**形状必须与真实 MinecartService 一致**（`carAt` 返回 `{id,state}`
 * 包装、`cars()` 返回数组）—— fake 与真实接线口径不一致会让断言恒真
 * （CLAUDE.md 活跃约束：M6 的 fake pool 盲区）。
 * `carAtRound` 是 round 基查询（生产的④分支同时查 floor/round/即将入格三处）。
 */
function makeServiceStub(cars = []) {
  const list = cars.map((c, i) => ({ id: c.id ?? `stub${i}`, state: c }));
  const roundKey = (x, y, z) => `${Math.round(x)},${Math.floor(y)},${Math.round(z)}`;
  return {
    cars: () => list,
    carAt: (x, y, z) => list.find((e) => cellKey(e.state.position[0], e.state.position[1], e.state.position[2]) === cellKey(x, y, z)) ?? null,
    carAtRound: (x, y, z) => list.find((e) => roundKey(...e.state.position) === roundKey(x, y, z)) ?? null,
  };
}

/** 跑一帧：beginFrame → plan → 应用（测试用的最小循环）。 */
function step(service, state, selfId, dt, world, registry, player = null) {
  return planMinecartStep({ state, dt, world, registry, service, selfId, player });
}

test('cellKey: floor 后拼串（负坐标同样正确）', () => {
  assertEqual(cellKey(1.7, 2.2, 3.9), '1,2,3');
  assertEqual(cellKey(-1.2, 5, -3.8), '-2,5,-4', '负坐标 floor 到更小的整数');
});

test('availableTrackDirections: 只统计**车同层**的四邻轨道（2026-12-04 口径）', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 3, 10, 4, 1, 0, 3);      // layTrack 内部 +1 ⇒ 轨道在 y=11 = 车层
  const dirs = availableTrackDirections(world, registry, 4, 11, 4);
  assertTrue(dirs.includes(0), '东邻有轨 → 含 EAST');
  assertTrue(dirs.includes(2), '西邻有轨 → 含 WEST');
  assertFalse(dirs.includes(1), '南邻无轨');
  assertFalse(dirs.includes(3), '北邻无轨');
  // ☠️ **负向已随口径反转**：现在「车下方一格有轨」不算（旧口径正是它算）。
  //   缺这条则「判据退回 carY-1」的注入抓不到。
  const w2 = makeWorld();
  // 手写：只在 y=10（车下方一格）铺轨，车层 y=11 留空
  for (let x = 3; x <= 5; x++) w2.world.setBlock(x, 10, 4, w2.registry.idOf('sand_train_track'), 0);
  assertEqual(availableTrackDirections(w2.world, w2.registry, 4, 11, 4).length, 0,
    '下方一格的轨道不算（判据必须是车同层）');
});

test('alignToTrack: 可走原样返回；不可走选最近可用；全不可走返回 null', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 3, 10, 4, 1, 0, 3);      // 东西向
  assertEqual(alignToTrack(world, registry, 0, 4, 11, 4), 0, 'EAST 可走 → 原样');
  assertEqual(alignToTrack(world, registry, 2, 4, 11, 4), 2, 'WEST 可走 → 原样');
  const aligned = alignToTrack(world, registry, 3, 4, 11, 4);
  assertTrue(aligned === 0 || aligned === 2, `NORTH 不可走 → 须选到可用方向，实得 ${aligned}`);
  assertNull(alignToTrack(world, registry, 0, 20, 11, 20), '无相邻轨道 → null');
});

test('checkTurn: 左优先 —— 左右都有轨时必转左', () => {
  const { world, registry } = makeWorld();
  // ⚠️ 左右按 `leftOf(0) = {x:0, z:1}` 定：**左 = +z**（z=5）、右 = -z（z=3）。
  // （mc-lite 的注释把 leftOf 说成「顺时针」，但公式给出的是这一侧 —— 照公式不照注释）
  // ☠️ 2026-12-04：轨道与车同格 ⇒ 轨道放 y=11（车传的 y），不再是 10
  world.setBlock(4, 11, 5, registry.idOf('sand_train_track'), 0);   // 左（+z）
  world.setBlock(4, 11, 3, registry.idOf('sand_train_track'), 0);   // 右（-z）
  const r = checkTurn(world, registry, 0, MOVEMENT.FORWARD, { x: 4, y: 11, z: 4 });
  assertEqual(r.turn, 'left', '左右都有轨 → 左优先（mc-lite 统一转向优先级）');
  assertEqual(r.newOrientation, 1, 'EAST 左转 → SOUTH（(0+1)%4）');
  // 只有右轨（-z 侧）→ 转右
  const w2 = makeWorld();
  w2.world.setBlock(4, 11, 3, w2.registry.idOf('sand_train_track'), 0);
  const r2 = checkTurn(w2.world, w2.registry, 0, MOVEMENT.FORWARD, { x: 4, y: 11, z: 4 });
  assertEqual(r2.turn, 'right');
  assertEqual(r2.newOrientation, 3, 'EAST 右转 → NORTH（(0+3)%4）');
  // 都无轨 → null
  const w3 = makeWorld();
  assertEqual(checkTurn(w3.world, w3.registry, 0, MOVEMENT.FORWARD, { x: 4, y: 11, z: 4 }).turn, null);
});

test('checkTurn: 后退时左右反转（mc-lite 同口径）', () => {
  const { world, registry } = makeWorld();
  // 只在 +z 侧（前进口径的「左」）放轨：前进 → left；后退 → 左右互换 → right
  world.setBlock(4, 11, 5, registry.idOf('sand_train_track'), 0);
  const fwd = checkTurn(world, registry, 0, MOVEMENT.FORWARD, { x: 4, y: 11, z: 4 });
  const bwd = checkTurn(world, registry, 0, MOVEMENT.BACKWARD, { x: 4, y: 11, z: 4 });
  assertEqual(fwd.turn, 'left', '前进时 +z 侧算左');
  assertEqual(bwd.turn, 'right', '后退时同一侧算右（左右互换）');
  assertEqual(bwd.newOrientation, 3, '后退转右 → (0+3)%4');
});

test('planMinecartStep: idle 车不动，且返回全新对象与全新数组', () => {
  const { world, registry } = makeWorld();
  const s = car(4, 11, 4, 0, MOVEMENT.IDLE);
  const out = step(makeServiceStub(), s, 'c0', 1 / 60, world, registry);
  assertEqual(out.state.position[0], 4, 'idle 不移动');
  assertTrue(out.state !== s, '必须返回全新 state 对象（M6 活跃约束）');
  assertTrue(out.state.position !== s.position, '必须返回全新 position 数组');
  assertNull(out.liftPlayer);
});

test('planMinecartStep: 直轨上前进 —— 位移 = speed × dt', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  const dt = 0.1;
  const out = step(makeServiceStub(), car(4, 11, 4, 0, MOVEMENT.FORWARD, { lastTrack: [4, 11, 4] }),
    'c0', dt, world, registry);
  assertEqual(out.state.position[0], 4 + MINECART.speed * dt, `位移须为 speed×dt`);
  assertEqual(out.state.position[2], 4, 'z 不变');
  assertEqual(out.state.movementState, MOVEMENT.FORWARD, '仍在前进');
});

test('planMinecartStep: 轨道尽头无可转 → 停止并吸附到当前轨道格中心', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 6);      // (0..5, 10, 4)，尽头 x=5
  // 从 x=4.99 跨过 round 中心 5 → 触发终点检查；前方 (6,10,4) 无轨、左右无轨 → 停
  const out = step(makeServiceStub(), car(4.99, 11, 4, 0, MOVEMENT.FORWARD, { lastTrack: [4, 11, 4] }),
    'c0', 0.1, world, registry);
  assertEqual(out.state.movementState, MOVEMENT.IDLE, '尽头须停车');
  assertEqual(out.state.position[0], 5, '吸附到当前轨道格中心（round 基准）');
  assertEqual(out.state.position[2], 4);
});

test('planMinecartStep: 前方实心方块（即使有轨道）→ 停', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  world.setBlock(6, 11, 4, registry.idOf('stone'), 0);
  const out = step(makeServiceStub(), car(4.99, 11, 4, 0, MOVEMENT.FORWARD, { lastTrack: [4, 11, 4] }),
    'c0', 0.1, world, registry);
  assertEqual(out.state.movementState, MOVEMENT.IDLE, '前方实心 → 停');
});

test('planMinecartStep: 玩家在前方且头顶有空间 → 抬起玩家，车继续走', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  const out = step(makeServiceStub(),
    car(4.99, 11, 4, 0, MOVEMENT.FORWARD, { lastTrack: [4, 11, 4] }),
    'c0', 0.1, world, registry, { position: [6.4, 11, 4.5] });
  assertNotNull(out.liftPlayer, '须给出抬起玩家的意图');
  assertEqual(out.liftPlayer, 11 + MINECART.rideHeight, '抬到车顶 = 车Y + rideHeight');
  assertEqual(out.state.movementState, MOVEMENT.FORWARD, '车继续走');
});

test('planMinecartStep: 玩家在前方但头顶被堵 → 停车且不抬', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  // 车顶 y = 11.9 → 检查 floor(11.9+dy) for dy 0..2 = 11,12,13；堵 (6,13,4)
  world.setBlock(6, 13, 4, registry.idOf('stone'), 0);
  const out = step(makeServiceStub(),
    car(4.99, 11, 4, 0, MOVEMENT.FORWARD, { lastTrack: [4, 11, 4] }),
    'c0', 0.1, world, registry, { position: [6.4, 11, 4.5] });
  assertNull(out.liftPlayer, '头顶无空间不得抬');
  assertEqual(out.state.movementState, MOVEMENT.IDLE, '停车');
});

test('planMinecartStep: 转弯 —— 前方无轨但左侧有轨 → 改朝向且本帧不推进', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 6);              // 东西向到 x=5
  // 左侧 = +z（`leftOf(0) = {x:0,z:1}`）→ 在 (5,11,5) 放轨（车同层）；前方 (6,11,4) 无轨 → 转左
  world.setBlock(5, 11, 5, registry.idOf('sand_train_track'), 0);
  const out = step(makeServiceStub(), car(4.99, 11, 4, 0, MOVEMENT.FORWARD, { lastTrack: [4, 11, 4] }),
    'c0', 0.1, world, registry);
  assertEqual(out.state.orientation, 1, 'EAST 左转 → SOUTH（(0+1)%4）');
  assertEqual(out.state.position[0], 4.99, '转弯帧不推进（mc-lite 同口径）');
});

/**
 * 多帧循环 fixture（模拟真实 service 接线）：按 order 逐车 `planMinecartStep`。
 *
 * ⚠️ **2026-12-04 简化**：碰撞改为「遇障就停」后**没有任何跨车写入**
 *   ⇒ 不再需要 reservations / deferred 队列 / 帧前快照。
 *   保留 `carAt`（floor 基）与 `carAtRound`（round 基）两个查询 ——
 *   生产的④分支同时查两者 + 即将进入的 floor 格（实测：只查 frontX 会漏判
 *   「A 在 5.99、B 在 6」那种两车 round 格相同的情形）。
 * @param {Array<[string, object]>} initial [id, state] 列表
 * @param {string[]} order 遍历顺序
 */
function runFrames(world, registry, initial, order, frames = 60, dt = 1 / 60) {
  const cars = new Map(initial.map(([id, state]) => [id, { id, state }]));
  const roundKey = (x, y, z) => `${Math.round(x)},${Math.floor(y)},${Math.round(z)}`;
  const service = {
    cars: () => [...cars.values()],
    carAt: (x, y, z) => {
      for (const [id, c] of cars) {
        if (cellKey(...c.state.position) === cellKey(x, y, z)) return { id, state: c.state };
      }
      return null;
    },
    carAtRound: (x, y, z) => {
      for (const [id, c] of cars) {
        if (roundKey(...c.state.position) === roundKey(x, y, z)) return { id, state: c.state };
      }
      return null;
    },
  };
  for (let f = 0; f < frames; f++) {
    for (const id of order) {
      const c = cars.get(id);
      const out = planMinecartStep({
        state: c.state, dt, world, registry, service, selfId: id, player: null,
      });
      c.state = out.state;
    }
  }
  const fin = {};
  for (const [id, c] of cars) fin[id] = c.state;
  return { fin };
}

/**
 * 断言两车都停且不重叠（**新语义**：谁先跨中心谁先停，另一车随后撞上它也会停）。
 * ⚠️ 不再有「回弹」—— 停车位置就是各自跨中心时的当前轨道格。
 */
function assertBothStoppedApart(r, msg) {
  assertEqual(r.fin.a.movementState, MOVEMENT.IDLE, `${msg}: a 须停`);
  assertEqual(r.fin.b.movementState, MOVEMENT.IDLE, `${msg}: b 须停`);
  assertNotEqual(cellKey(...r.fin.a.position), cellKey(...r.fin.b.position),
    `${msg}: 两车不得重叠同格`);
}

// ---------------------------------------------------------------- Task 3：definition + service

/** service fixture：真 EntityManager + 真 world + 假 persistence（entitiesCache 形状一致）。 */
function makeServiceFixture({ cached = [] } = {}) {
  const { world, registry } = makeWorld();
  const entities = new EntityManager();
  entities.registerType(MINECART_TYPE, minecartDefinition);
  const entitiesCache = new Map();
  for (const snap of cached) entitiesCache.set(snap.id, snap);
  // ⚠️ 假 persistence 必须建模真实的 cache 副作用（fix round 1）：真实 `flushEntities`
  // = `saveEntities(serializePersistent())` = **upsert 进 entitiesCache**（persistence.js:159-175），
  // 真实 `deleteEntity` = 从 cache 删 + 删 store 行。写成 no-op 会让「拾取后 count()===0」
  // 只在省略了 cache 副作用的假对象上成立 —— 与 M6 fake WorkerPool 盲区同型
  // （fake 与真实接线口径不一致 → 断言恒真，泄漏抓不到）。
  const persistence = {
    entitiesCache,
    flushEntities: async () => {
      for (const snap of entities.serializePersistent()) entitiesCache.set(snap.id, snap);
    },
    deleteEntity: async (id) => { entitiesCache.delete(id); },
  };
  const service = new MinecartService({ entities, world, registry, persistence });
  return { world, registry, entities, service, persistence };
}

test('definition: create 校验 state 形状（非法 position → null）', () => {
  assertNotNull(minecartDefinition.create({ position: [1, 2, 3] }));
  assertNull(minecartDefinition.create({ position: [1, 2] }), '长度不足 → null');
  assertNull(minecartDefinition.create({ position: [1, NaN, 3] }), 'NaN → null');
  assertNull(minecartDefinition.create({}), '无 position → null');
  const s = minecartDefinition.create({ position: [1, 2, 3] });
  assertEqual(s.orientation, 0);
  assertEqual(s.movementState, MOVEMENT.IDLE);
  assertNull(s.lastTrack);
  assertNull(s.pendingTargetCell);
  assertEqual(s.linked.length, 0);
});

test('definition: serialize/deserialize 往返（瞬态字段不入 snapshot）', () => {
  const s = minecartDefinition.create({
    position: [4, 11, 4], orientation: 2, movementState: MOVEMENT.FORWARD,
    lastTrack: [3, 11, 4], pendingTargetCell: { x: 5, y: 11, z: 4 }, linked: ['c1'],
  });
  const snap = minecartDefinition.serialize(s);
  assertEqual(snap.position[0], 4);
  assertEqual(snap.orientation, 2);
  assertEqual(snap.movementState, MOVEMENT.FORWARD);
  assertEqual(snap.lastTrack[0], 3);
  assertTrue(!('pendingTargetCell' in snap), 'pendingTargetCell 是瞬态，不入档');
  assertTrue(!('linked' in snap), 'linked 是瞬态，不入档');
  const back = minecartDefinition.deserialize(snap);
  assertEqual(back.orientation, 2);
  assertEqual(back.movementState, MOVEMENT.FORWARD);
  assertNull(back.pendingTargetCell, '恢复后瞬态字段重置');
  assertNull(minecartDefinition.deserialize(null));
  assertNull(minecartDefinition.deserialize({ position: [1, 2] }));
});

test('definition: raycastAabb 用矿车 AABB（1.0×0.9×1.0，position 是格角）', () => {
  const s = minecartDefinition.create({ position: [4, 11, 4] });
  // 盒 x∈[4,5] y∈[11,11.9] z∈[4,5]（格角语义）；从 (4.4,11.5,0) 往 +z 射
  const dist = minecartDefinition.raycastAabb(s, [4.4, 11.5, 0], [0, 0, 1], 20);
  assertNotNull(dist, '须命中');
  assertTrue(Math.abs(dist - 4.0) < 0.01, `命中距离应约 4.0（z 从 0 到 4），实得 ${dist}`);
  assertNull(minecartDefinition.raycastAabb(s, [4.5, 20, 4.5], [1, 0, 0], 20), 'y=20 不在盒内');
});

test('service.place: 轨道格放置成功（车与轨道同格），朝向取本格 meta', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 3, 10, 4, 1, 0, 4);
  f.world.setBlock(4, 11, 4, f.registry.idOf('sand_train_track'), 2);   // meta 低2位=2（车同层）
  const r = f.service.place({ cell: [4, 11, 4] });
  assertTrue(r.ok, `放置须成功，实得 ${JSON.stringify(r)}`);
  assertEqual(f.service.count(), 1);
  const st = f.entities.get(r.id).state;
  assertEqual(st.orientation, 2, '朝向须取下方铁轨的 meta（东西向直轨上 2=WEST 可用）');
  assertEqual(st.movementState, MOVEMENT.IDLE, '新放置的车是静止的');
  assertNotNull(f.service.carAt(4, 11, 4), '位置索引已建');
});

test('service.place: 失败原因各自可辨，且零副作用（车与轨道同格口径）', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 3, 10, 4, 1, 0, 4);
  assertEqual(f.service.place({ cell: [4, 11, 20] }).reason, 'no-track', '本格不是轨道');
  // 空悬轨道：目标格是轨道薄片（no-track 已过），但下方一格无实心支撑 → no-support。
  // 注意夹具 y=10 是石头地板，y=11 下方有支撑，故放到空中 y=20 测空悬。
  const trackId = f.registry.idOf('sand_train_track');
  f.world.setBlock(5, 20, 4, trackId, 0);
  assertEqual(f.world.getBlockId(5, 19, 4), 0, '前提：(5,19,4) 是空气（确定无支撑）');
  assertEqual(f.service.place({ cell: [5, 20, 4] }).reason, 'no-support', '空悬轨道无实心支撑');
  const first = f.service.place({ cell: [4, 11, 4] });
  assertTrue(first.ok);
  assertEqual(f.service.place({ cell: [4, 11, 4] }).reason, 'occupied', '该格已有车');
  assertEqual(f.service.place({ cell: [400, 11, 400] }).reason, 'no-column', '未加载 column');
  assertEqual(f.service.count(), 1, '失败路径不得产生实体');
});

test('service.place: 全局上限来自 entities store（走远再回来不能无限放）', () => {
  const cached = [];
  for (let i = 0; i < MINECART.maxMinecarts; i++) {
    cached.push({
      id: `minecart-${i}`, type: MINECART_TYPE,
      state: { position: [1000 + i, 11, 1000], orientation: 0, movementState: MOVEMENT.IDLE, lastTrack: null },
    });
  }
  const f = makeServiceFixture({ cached });
  layTrack(f.world, f.registry, 3, 10, 4, 1, 0, 4);
  const r = f.service.place({ cell: [4, 11, 4] });
  assertTrue(!r.ok, '已达上限须拒绝');
  assertEqual(r.reason, 'limit');
  assertEqual(f.service.count(), MINECART.maxMinecarts, '计数须含未加载的');
});

test('service.place: id 确定性派生（minecart-N，不用 Math.random）', () => {
  const f = makeServiceFixture({
    cached: [{
      id: 'minecart-7', type: MINECART_TYPE,
      state: { position: [1000, 11, 1000], orientation: 0, movementState: MOVEMENT.IDLE, lastTrack: null },
    }],
  });
  layTrack(f.world, f.registry, 3, 10, 4, 1, 0, 8);
  const r = f.service.place({ cell: [4, 11, 4] });
  assertEqual(r.id, 'minecart-8', '须取最大后缀 +1（cache 里有 minecart-7）');
});

test('service.pickUp: 移除实体 + 清索引；重复拾取返回 false', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 8);
  const a = f.service.place({ cell: [4, 11, 4] });
  assertTrue(f.service.pickUp(a.id));
  assertNull(f.entities.get(a.id), '实体须已 despawn');
  assertNull(f.service.carAt(4, 11, 4), '索引须已清');
  assertEqual(f.service.count(), 0);
  assertFalse(f.service.pickUp(a.id), '重复拾取返回 false');
});

test('service.activate: 可走才激活；**只激活自己**（不再连挂）；后退参数生效', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  const a = f.service.place({ cell: [4, 11, 4] });
  const b = f.service.place({ cell: [3, 11, 4] });   // 相邻同朝向（旧口径会连挂）
  assertTrue(f.service.activate(a.id, false));
  assertEqual(f.entities.get(a.id).state.movementState, MOVEMENT.FORWARD);
  // ☠️ 2026-12-04 用户裁定简化：不做连挂列车 ⇒ 邻车必须仍 idle。
  //   这条是**新行为的回归防线**（旧实现会让它变 FORWARD）。
  assertEqual(f.entities.get(b.id).state.movementState, MOVEMENT.IDLE, '邻车不得被带着激活');
  const c = f.service.place({ cell: [8, 11, 4] });
  assertTrue(f.service.activate(c.id, true));
  assertEqual(f.entities.get(c.id).state.movementState, MOVEMENT.BACKWARD, 'shift → 后退');
  // 孤格轨道（四周无邻轨）→ 不可激活
  layTrack(f.world, f.registry, 30, 10, 4, 1, 0, 1);
  const e = f.service.place({ cell: [30, 11, 4] });
  assertTrue(e.ok, '孤格轨道上可放置');
  assertFalse(f.service.activate(e.id, false), '孤格无邻轨 → 不可激活');
  assertEqual(f.entities.get(e.id).state.movementState, MOVEMENT.IDLE);
});

// ---- 2026-12-04 新碰撞语义：遇障就停（唯一场景，无回弹）----

test('碰撞新语义: 相向两车各自停且不重叠（无回弹，与遍历顺序无关）', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  // a 在 4 向东、b 在 7 向西（奇数间距）
  const mk = (x, o) => car(x, 11, 4, o, MOVEMENT.FORWARD);
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const r = runFrames(world, registry, [['a', mk(4, 0)], ['b', mk(7, 2)]], order, 180);
    assertBothStoppedApart(r, `order=${order.join(',')}`);
  }
});

test('碰撞新语义: 偶数间距相向（round 格距会 2→0）也不得互相穿过', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  const mk = (x, o) => car(x, 11, 4, o, MOVEMENT.FORWARD);
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const r = runFrames(world, registry, [['a', mk(4, 0)], ['b', mk(6, 2)]], order, 180);
    assertBothStoppedApart(r, `偶数间距 order=${order.join(',')}`);
  }
});

test('碰撞新语义: 停车吸附不得与邻车重叠（round 格相同时退 floor 格）', () => {
  // ☠️ 实测缺陷回归（2026-12-04）：a 在 6.7→round 7、b 在 7.3→round 7
  //   ⇒ 两车都吸附到 7 ⇒ 重叠同格（Node 实测 a.x=7, b.x=7）。
  //   旧代码靠 lastTrack 回弹分开，删回弹时必须保留「分开」的保证。
  //   修法：round 被占 → floor 格（更近）→ lastTrack（兜底）。
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 16);
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const r = runFrames(world, registry, [
      ['a', car(4, 11, 4, 0, MOVEMENT.FORWARD)],
      ['b', car(10, 11, 4, 2, MOVEMENT.FORWARD)],
    ], order, 400);
    assertBothStoppedApart(r, `吸附分离 order=${order.join(',')}`);
    // 就近停下：两车应相邻（差 1 格），不是各自退很远
    assertEqual(Math.abs(r.fin.a.position[0] - r.fin.b.position[0]), 1,
      '两车应停在相邻格（就近吸附，不是退到 lastTrack 的远处）');
  }
});

test('碰撞新语义: 运动车撞静止车 → 自己停，**不激活对方**', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  const r = runFrames(world, registry, [
    ['a', car(4, 11, 4, 0, MOVEMENT.FORWARD)],
    ['b', car(7, 11, 4, 0, MOVEMENT.IDLE)],
  ], ['a', 'b'], 180);
  assertEqual(r.fin.a.movementState, MOVEMENT.IDLE, '撞静止车 → 自己停');
  assertEqual(r.fin.b.movementState, MOVEMENT.IDLE, '☠️ 静止车不得被激活（旧行为会推走它）');
  assertNotEqual(cellKey(...r.fin.a.position), cellKey(...r.fin.b.position), '不得重叠');
});

test('碰撞新语义: 追尾运动车 → 后车停（不再等待跟随）', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);
  const r = runFrames(world, registry, [
    ['a', car(4, 11, 4, 0, MOVEMENT.FORWARD)],
    ['b', car(6, 11, 4, 0, MOVEMENT.FORWARD)],
  ], ['a', 'b'], 240);
  assertEqual(r.fin.a.movementState, MOVEMENT.IDLE, '后车最终停（撞上或到轨端）');
  assertNotEqual(cellKey(...r.fin.a.position), cellKey(...r.fin.b.position), '不得重叠');
});

test('碰撞新语义: 单车长直轨必须一路走到头（查本格不得误停自己）', () => {
  const { world, registry } = makeWorld();
  layTrack(world, registry, 0, 10, 4, 1, 0, 12);   // 轨道 x 0..11，车在 y=11
  const r = runFrames(world, registry, [['a', car(1, 11, 4, 0, MOVEMENT.FORWARD)]], ['a'], 400);
  assertEqual(r.fin.a.movementState, MOVEMENT.IDLE, '到轨端才停');
  assertEqual(r.fin.a.position[0], 11, '停在最后一格轨道中心（证明中途没误停）');
});

test('service.destroyInRadius: 爆炸中心距车中心 ≤ 半径才摧毁（mc-lite 偏移口径）', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 20);
  const near = f.service.place({ cell: [4, 11, 4] });
  const far = f.service.place({ cell: [15, 11, 4] });
  const n = f.service.destroyInRadius([4, 11, 4], MINECART.explosionRadius);
  assertEqual(n, 1, '只摧毁半径内那辆');
  assertNull(f.entities.get(near.id));
  assertNotNull(f.entities.get(far.id), '半径外的车须保留');
});

test('service: EntityManager.update 驱动移动 + 跨 column 索引迁移', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 41);   // x 0..40，跨 cx 0/1/2
  const r = f.service.place({ cell: [14, 11, 4] });
  f.service.activate(r.id, false);
  for (let i = 0; i < 200; i++) {
    f.service.beginFrame();
    f.entities.update(1 / 60, { world: f.world, registry: f.registry, minecarts: f.service });
    f.service.syncIndex();
  }
  const st = f.entities.get(r.id).state;
  assertTrue(st.position[0] > 16, `车须已跨过 column 边界（x=16），实得 x=${st.position[0]}`);
  // ✅ column key 格式已核实：`voxel/constants.js` 的 `columnKey(cx,cz)` = `cx + ',' + cz`，
  // `columnKeyAt(x,z)` = `columnKey(floor(x/16), floor(z/16))` → x=14 属 '0,0'、x=17 属 '1,0'
  const keys = [];
  for (const entity of f.entities.entitiesInColumn('0,0')) keys.push(entity.id);
  assertFalse(keys.includes(r.id), '旧 column（0,0）索引须已清');
  const newKeys = [];
  for (const entity of f.entities.entitiesInColumn('1,0')) newKeys.push(entity.id);
  assertTrue(newKeys.includes(r.id), '新 column（1,0）索引须已建');
  assertNotNull(f.service.carAt(Math.floor(st.position[0]), 11, 4), 'service 位置索引同步');
});

test('definition.update: 带真实 player context（{position}）不抛错且抬玩家生效', () => {
  // ⚠️ **钉住 context.player 的契约形状**：`{position:[x,y,z]}` 对象（mc-lite
  // `checkPlayerCollision` 入参形状）。真游戏页曾传裸数组 → `resolvePlayerBlocking` 解构
  // `player.position`（undefined）抛 "undefined is not iterable" → 帧循环中断 → 车永远
  // 停在起点（idle 车在步骤①早退不读 player，故只有车真移动时才暴露；本用例补上
  // 「definition 层带真实 player context」这个盲区 —— 此前单测传对象给 planMinecartStep、
  // 传 null 给 entities.update，两头都没钉住接线形状）。
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  const r = f.service.place({ cell: [4, 11, 4] });
  f.service.activate(r.id, false);
  // 玩家在前方格内、脚底与车同层 → 跨中心帧应被抬到车顶。
  // ⚠️ 几何先实算再定值：车在整数格 x=4 → 首帧即跨中心（localX=0），frontX=round(4)+1=5；
  // overlapsX 要求 px−0.3 < 6 且 px+0.3 > 5 → px ∈ (4.7, 6.3)，故取 5.4（不是 6.4 ——
  // 6.4 不重叠前方格，抬玩家不触发，断言会假失败）。
  const ctx = {
    world: f.world, registry: f.registry, minecarts: f.service,
    player: { position: [5.4, 11, 4.5] },
  };
  let threw = null;
  f.service.beginFrame();
  try {
    f.entities.update(0.1, ctx);
  } catch (e) { threw = e; }
  assertNull(threw, `definition.update 带 {position} context 不得抛错，实得 ${threw}`);
  assertNotNull(f.service.pendingPlayerLift, '玩家应被抬起（pendingPlayerLift 非 null）');
  assertEqual(f.service.pendingPlayerLift, 11 + MINECART.rideHeight, '抬到车顶 = 车Y + rideHeight');
  // ⚠️ 本用例钉住的是**消费侧契约**（definition 层读到 `{position}` 就能工作）。
  // 生产侧（game.js 帧循环传的形状）由 E2E `tests/minecarts.spec.mjs` 的「激活与移动」
  // 与「乘坐穿低矮隧道」两条钉住 —— 它们实测过 FAIL（裸数组 → 每帧抛错 → 车不动）。
});

test('service: 两阶段卸载 —— 冻结期不推进，commit 后实体回收', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  const r = f.service.place({ cell: [4, 11, 4] });
  f.service.activate(r.id, false);
  const unload = f.entities.beginColumnUnload('0,0');
  assertEqual(unload.snapshots.length, 1, '持久实体须进 snapshot');
  assertEqual(unload.snapshots[0].type, MINECART_TYPE);
  const frozenX = f.entities.get(r.id).state.position[0];
  f.service.beginFrame();
  f.entities.update(1 / 60, { world: f.world, registry: f.registry, minecarts: f.service });
  assertEqual(f.entities.get(r.id).state.position[0], frozenX, '冻结期不得推进');
  unload.commit();
  assertNull(f.entities.get(r.id), 'commit 后须回收');
  f.service.syncIndex();
  assertNull(f.service.carAt(4, 11, 4), 'service 索引须同步清');
});

test('service.ridingCarFor: 站在车顶才返回（绑定容差 0.3）', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  f.service.place({ cell: [4, 11, 4] });
  const topY = 11 + MINECART.rideHeight;
  assertNotNull(f.service.ridingCarFor([4.5, topY, 4.5]), '站在车顶 → 命中');
  assertNotNull(f.service.ridingCarFor([4.5, topY + MINECART.rideBindTolerance - 0.05, 4.5]), '容差内 → 命中');
  assertNull(f.service.ridingCarFor([4.5, 13.0, 4.5]), '太高 → 不命中');
  assertNull(f.service.ridingCarFor([4.5, 10.0, 4.5]), '在车下方 → 不命中');
  assertNull(f.service.ridingCarFor([8.5, 11.9, 8.5]), '水平不在车上 → 不命中');
});

test('service.ridingCarFor: 玩家嵌在车体内（脚底格 == 车格）也返回（车撞静止玩家场景）', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  f.service.place({ cell: [4, 11, 4] });
  // 车在 cell y=11，车顶 = 11.9。玩家嵌在车体内：脚底 y ∈ [11, 11.9)
  assertNotNull(f.service.ridingCarFor([4.5, 11.0, 4.5]), '脚底在车格底面 → 命中');
  assertNotNull(f.service.ridingCarFor([4.5, 11.5, 4.5]), '脚底在车体中部（容差外但嵌入）→ 命中');
  // 负向：车在邻格不误绑
  assertNull(f.service.ridingCarFor([5.5, 11.0, 4.5]), '车在邻格 → 不命中');
  assertNull(f.service.ridingCarFor([4.5, 12.5, 4.5]), '脚底在车格上方一格 → 不命中');
});

// ---------------------------------------------------------------- fix round 1：store 单删

test('service: 拾取的车不占全局上限槽位（store 行被删）', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  const r = f.service.place({ cell: [4, 11, 4] });
  // 模拟真实路径：放置后 flush（写进 cache）
  return f.persistence.flushEntities().then(() => {
    assertEqual(f.service.count(), 1, '放置后 count=1');
    f.service.pickUp(r.id);
    return f.persistence.flushEntities();   // 拾取后 flush
  }).then(() => {
    assertEqual(f.service.count(), 0, '拾取后 count 必须回 0（store 行已删，不再占槽位）');
    assertEqual(f.persistence.entitiesCache.size, 0, 'cache 里不得残留已拾取的车');
  });
});

test('service: 拾取的车 reload 后不复活', () => {
  const f = makeServiceFixture();
  layTrack(f.world, f.registry, 0, 10, 4, 1, 0, 12);
  const r = f.service.place({ cell: [4, 11, 4] });
  return f.persistence.flushEntities().then(() => {
    f.service.pickUp(r.id);
    return f.persistence.flushEntities();
  }).then(() => {
    // 模拟 reload：从 cache 恢复
    const restored = new EntityManager();
    restored.registerType(MINECART_TYPE, minecartDefinition);
    const res = restored.restorePersistent([...f.persistence.entitiesCache.values()]);
    assertEqual(res.restored, 0, '已拾取的车不得从 cache 复活');
  });
});

// ── Task 4：渲染器（几何 / 纹理 / InstancedMesh 池 / sync 差集驱动）─────────────

test('renderer: 原版车斗几何是 5 个厚 2px 方盒（120 顶点 / 180 索引，外法线 CCW，无车轮）', () => {
  const g = createBodyGeometry();
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  assertEqual(pos.count, 120, '5 盒 × 6 面 × 4 顶点 = 120');
  assertEqual(g.getIndex().count, 180, '5 盒 × 6 面 × 2 三角 × 3 = 180 索引');
  assertEqual(uv.count, 120, 'UV 与顶点同数');
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    minX = Math.min(minX, pos.getX(i)); maxX = Math.max(maxX, pos.getX(i));
    minY = Math.min(minY, pos.getY(i)); maxY = Math.max(maxY, pos.getY(i));
    minZ = Math.min(minZ, pos.getZ(i)); maxZ = Math.max(maxZ, pos.getZ(i));
  }
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  assertEqual(r6(minX), -10 / 16, 'X 最小 = −10px = −0.625（车长方向半宽）');
  assertEqual(r6(maxX), 10 / 16, 'X 最大 = +10px = +0.625');
  assertEqual(r6(minZ), -8 / 16, 'Z 最小 = −0.5');
  assertEqual(r6(maxZ), 8 / 16, 'Z 最大 = +0.5');
  assertEqual(r6(minY), 1 / 16, '车底板底面离地 1/16（正好压在 1/16 厚轨道薄片顶面）');
  assertEqual(r6(maxY), 11 / 16, '墙顶 = 11/16 = 0.6875');
  // 内壁与墙厚：在 x ∈ [0.5, 0.625] 处必须有内侧面（法线 −X）与外侧面（法线 +X）
  const nrm = g.getAttribute('normal');
  let innerXPos = false, outerXPos = false;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const nx = nrm.getX(i);
    if (Math.abs(x - 0.5) < 1e-6 && nx < -0.99) innerXPos = true;
    if (Math.abs(x - 0.625) < 1e-6 && nx > 0.99) outerXPos = true;
  }
  assertTrue(innerXPos && outerXPos, '壁厚 0.125：内壁与外壁都是真实面');
  // 每个三角形几何法线朝外：与点积面中心位置 > 0（方盒外表面性质，负向可抓翻绕序）
  const idx = g.getIndex();
  let inwardTris = 0;
  for (let i = 0; i < idx.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(i));
    const b = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(i + 1));
    const c = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(i + 2));
    const cross = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const n = new THREE.Vector3().fromBufferAttribute(nrm, idx.getX(i));
    if (cross.dot(n) < 0.5) inwardTris++;
  }
  assertEqual(inwardTris, 0, '所有三角形的绕序必须与几何法线一致（FrontSide 不漏面）');
  // UV 必须落在 [0,1] 内且至少有一组落在贴图墙主面 uv(2,2,18,10) 像素区
  let inWallFaceUV = 0;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    assertTrue(u >= 0 && u <= 1 && v >= 0 && v <= 1, `UV 越界 (${u}, ${v})`);
    const px = u * MINECART.textureWidth, py = (1 - v) * MINECART.textureHeight;
    if (px >= 2 && px <= 18 && py >= 2 && py <= 10) inWallFaceUV++;
  }
  assertTrue(inWallFaceUV > 0, '车壁主面 UV 指向 minecart.png 的 uv(2..18, 2..10)');
});

test('renderer: 贴图从 minecart.png 加载（64×32、Nearest、无 mipmap、可灌入与更新材质）', async () => {
  assertTrue(MINECART.texturePath.startsWith('assets/minecart/'), '贴图不得放 assets/textures/（会被 atlas 扫走）');
  const tex = await loadMinecartTexture();
  assertNotNull(tex);
  assertEqual(tex.image.width, 64, '原版贴图宽 64');
  assertEqual(tex.image.height, 32, '原版贴图高 32');
  assertEqual(tex.magFilter, THREE.NearestFilter, '像素风 NearestFilter');
  assertFalse(tex.generateMipmaps, '64×32 小图不生成 mipmap');
  assertEqual(tex.flipY, true, 'flipY 保持默认 true（UV 按 1 − v_px/32 换算）');
  const scene = new THREE.Scene();
  const r = new MinecartRenderer({ scene });
  assertEqual(r.meshes.body.material.map, null, '未注入贴图时 map 为 null（退回纯色）');
  r.setTexture(tex);
  assertEqual(r.meshes.body.material.map, tex, 'setTexture 须把贴图灌进材质');
  assertEqual(r.meshes.body.material.alphaTest, 0.5, 'alphaTest=0.5 对应原版 cutout（墙底 UV 透明区须被裁）');
  r.dispose();
  tex.dispose();
});

test('renderer: 单个 InstancedMesh，容量从 config 派生，初始 visible=false，材质 unlit', () => {
  const scene = new THREE.Scene();
  const r = new MinecartRenderer({ scene });
  assertNotNull(r.meshes.body);
  assertTrue(r.meshes.wheel === undefined, '原版矿车模型无独立车轮部件，不得再有 wheel 实例池');
  assertEqual(Object.keys(r.meshes).length, 1, '只挂 1 个 mesh → 有车时仅 1 个 draw call');
  assertEqual(r.meshes.body.count, MINECART.maxMinecarts, '实例容量 = maxMinecarts');
  assertFalse(r.meshes.body.visible, '零实例时不得提交渲染（M6 活跃约束）');
  assertEqual(r.slotCount(), 0);
  assertEqual(r.meshes.body.material.type, 'MeshBasicMaterial',
    '车斗材质须 unlit（不得用 MeshStandardMaterial 吃 PBR 灯光漂移）');
  assertEqual(r.meshes.body.material.side, THREE.FrontSide, '闭合 5 盒用 FrontSide 减一半片元开销');
  r.dispose();
});

test('renderer.sync: 差集驱动 slot，矩阵含 +0.5 换算与车头方向对齐（4 个朝向）', () => {
  const scene = new THREE.Scene();
  const r = new MinecartRenderer({ scene });
  const entities = new EntityManager();
  entities.registerType(MINECART_TYPE, minecartDefinition);
  entities.spawn({
    id: 'minecart-1', type: MINECART_TYPE, persistent: true,
    state: { position: [4, 11, 4], orientation: 1, movementState: MOVEMENT.IDLE, lastTrack: null },
  });
  r.sync(entities.entities());
  assertEqual(r.slotCount(), 1);
  assertTrue(r.meshes.body.visible, '有车时须提交渲染');
  const m = new THREE.Matrix4();
  r.meshes.body.getMatrixAt(0, m);
  const e = m.elements;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  assertEqual(r3(e[12]), 4.5, 'x 须 +0.5（块底角 → 块中心）');
  assertEqual(r3(e[14]), 4.5, 'z 须 +0.5');
  assertEqual(r3(e[13]), 11, 'y 直接 = 车Y（模型 0.375 平移与翻转已烘进几何）');
  // 几何局部 +X 经实例矩阵变换后必须平行于行进方向 directionOf
  for (let o = 0; o < 4; o++) {
    entities.get('minecart-1').state = {
      ...entities.get('minecart-1').state, orientation: o,
    };
    r.sync(entities.entities());
    r.meshes.body.getMatrixAt(0, m);
    const localXAxis = new THREE.Vector3(1, 0, 0).transformDirection(m);
    const dir = directionOf(o, MOVEMENT.FORWARD);
    const dot = localXAxis.x * dir.x + localXAxis.z * dir.z;
    assertTrue(dot > 0.999, `朝向 ${o}：车头局部 +X 须与 directionOf 同向（实得 dot=${dot.toFixed(3)}）`);
  }
  // 消失 → slot 归还 + visible=false
  entities.despawn('minecart-1', 'test');
  r.sync(entities.entities());
  assertEqual(r.slotCount(), 0);
  assertFalse(r.meshes.body.visible, '无车时须停止提交');
  r.dispose();
});

test('service.place: 悬空轨道（下方无实心）→ no-support 拒放', () => {
  const f = makeServiceFixture();
  // 只铺轨道薄片、**不铺支撑**（layTrack 会补 stone，故这里手写）
  const trackId = f.registry.idOf('sand_train_track');
  f.world.setBlock(4, 11, 4, trackId, 0);
  const r = f.service.place({ cell: [4, 11, 4] });
  assertFalse(r.ok, '☠️ 悬空轨道上不得放车（车会悬空、玩家够不到）');
  assertEqual(r.reason, 'no-support');
  // 补上支撑后可放
  f.world.setBlock(4, 10, 4, f.registry.idOf('stone'), 0);
  const r2 = f.service.place({ cell: [4, 11, 4] });
  assertTrue(r2.ok, '有支撑后可放');
});
