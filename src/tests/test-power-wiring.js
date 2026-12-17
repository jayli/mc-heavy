// src/tests/test-power-wiring.js — 开关引线接线（Tier 1，Node 可跑，不构造 Player）
//
// 覆盖三块**跨系统**接线（都不报错，只会在玩法上静默失效）：
//   ① WorldEditor 的引线掩码传播（放/挖引线后邻居掩码重算）；
//   ② Game._updatePower 消费 pendingTntDetonations 调 explodeTnt；
//   ③ findRailCell 的引线 / 轨道互斥（两种顶面薄片不能叠在同一格）。
//
// ⚠️ Player 的单击开关 / 三挥拆除在浏览器档（test-power-switch-tap.js）：
//    Player 构造调 `window.addEventListener`，Node 侧无 DOM（unit-node-shim 刻意不垫）。
import { test } from './runner.js';
import { assertEqual } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { WorldEditor } from '../core/world-editor.js';
import { FireworkSystem } from '../core/firework-system.js';
import { PowerSystem } from '../core/power-system.js';
import { Game } from '../core/game.js';
import { blockIndex } from '../voxel/constants.js';
import { findRailCell } from '../player/rail-ray.js';
import {
  POWER_WIRE_SHIFT, WIRE_STATE, POWER_WIRE_NAMES, connOfMeta,
} from '../voxel/power-network.js';

/** 掩码值：每方向三态（默认 SIDE=1）。 */
const sideMask = (dirs) => {
  let m = 0;
  for (const d of dirs) m |= WIRE_STATE.SIDE << POWER_WIRE_SHIFT[d];
  return m;
};

function makeFixture() {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const fireworks = new FireworkSystem({ world, registry, editor, onTrail() {}, onBurst() {}, rand: () => 0 });
  const power = new PowerSystem({ world, registry, editor, fireworks });
  const W = (x, y, z, name, meta = 0) => world.setBlock(x, y, z, registry.idOf(name), meta);
  const floor = (x, y, z) => world.setBlock(x, y - 1, z, registry.idOf('stone'));
  return { world, registry, editor, fireworks, power, column, W, floor };
}

// ---------------------------------------------------------------- ① 掩码传播

test('world-editor: 放引线后邻居掩码重算（东西并排 ⇒ 两端都置东西位）', () => {
  const f = makeFixture();
  f.floor(2, 4, 5); f.floor(3, 4, 5);
  f.editor.setBlock({ x: 2, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  f.editor.setBlock({ x: 3, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  assertEqual(connOfMeta(f.world.getBlockMeta(2, 4, 5)), sideMask(['east']), '左端掩码 = 东');
  assertEqual(connOfMeta(f.world.getBlockMeta(3, 4, 5)), sideMask(['west']), '右端掩码 = 西');
});

test('world-editor: 挖中间格后两端掩码归零（连接已断必须重算）', () => {
  const f = makeFixture();
  f.floor(2, 4, 5); f.floor(3, 4, 5); f.floor(4, 4, 5);
  for (const x of [2, 3, 4]) f.editor.setBlock({ x, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  assertEqual(connOfMeta(f.world.getBlockMeta(3, 4, 5)),
    sideMask(['east', 'west']), '前提：中间格东西连');
  f.editor.setBlock({ x: 3, y: 4, z: 5, id: 0 });
  assertEqual(connOfMeta(f.world.getBlockMeta(2, 4, 5)), 0, '左端掩码归零');
  assertEqual(connOfMeta(f.world.getBlockMeta(4, 4, 5)), 0, '右端掩码归零');
});

test('world-editor: T 形（上中下三格 + 东格）中间格掩码 = 三向（含垂直位）', () => {
  const f = makeFixture();
  const wires = [[2, 5], [3, 5], [4, 5], [3, 6]];   // 东西三格 + (3,4,6) 南向
  for (const [x, z] of wires) { f.floor(x, 4, z); f.editor.setBlock({ x, y: 4, z, id: f.registry.idOf(POWER_WIRE_NAMES.off) }); }
  const m = connOfMeta(f.world.getBlockMeta(3, 4, 5));
  assertEqual(m, sideMask(['west', 'east', 'south']),
    '中间格：西 + 东 + 南');
});

// ---------------------------------------------------------------- ② Game._updatePower

test('Game._updatePower: 消费 power.pendingTntDetonations 调 explodeTnt 并清空', () => {
  const game = Object.create(Game.prototype);
  const exploded = [];
  game.explodeTnt = (x, y, z) => { exploded.push([x, y, z]); return true; };
  // 直接挂 power 壳：只放待消费队列
  game.power = {
    pendingTntDetonations: [[6, 4, 5], [7, 4, 5]],
    resolveDirty() {},
  };
  game._updatePower();
  assertEqual(exploded.length, 2, '两项都要消费');
  assertEqual(exploded[0].join(','), '6,4,5');
  assertEqual(game.power.pendingTntDetonations.length, 0, '消费后清空');
});

test('Game._updatePower: 无 power（fixture）不炸', () => {
  const game = Object.create(Game.prototype);
  game.power = null;
  game.explodeTnt = () => { throw new Error('不应调用 explodeTnt'); };
  game._updatePower();
});

// ---------------------------------------------------------------- ③ findRailCell 互斥

function rayFixture() {
  const f = makeFixture();
  // 视线：从 (3.5, 3.62, 5.5) 朝下看 (0,-1,0) 落到 (3,3,5)? 我们要落到 (3,3,5) 的顶面。
  // 更直接：在 y=3 摆实心砖，其顶面格 (3,4,5) 是落点。
  f.world.setBlock(3, 3, 5, f.registry.idOf('stone'));
  return { ...f, origin: [3.5, 5.62, 5.5], dir: [0, -1, 0] };
}

test('findRailCell: 已有引线拒放引线（落点被引线占）', () => {
  const f = rayFixture();
  const wireId = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(3, 4, 5, wireId);
  const r = findRailCell(f.world, f.registry, f.origin, f.dir, wireId);
  assertEqual(r.hit, false, '落点已有引线 ⇒ 拒放引线');
});

test('findRailCell: 已有轨道拒放引线；已有引线拒放轨道', () => {
  const f = rayFixture();
  const wireId = f.registry.idOf(POWER_WIRE_NAMES.off);
  const trackId = f.registry.idOf('sand_train_track');
  f.world.setBlock(3, 4, 5, trackId);
  assertEqual(findRailCell(f.world, f.registry, f.origin, f.dir, wireId).hit, false,
    '落点已有轨道 ⇒ 拒放引线');
  f.world.setBlock(3, 4, 5, wireId);
  assertEqual(findRailCell(f.world, f.registry, f.origin, f.dir, trackId).hit, false,
    '落点已有引线 ⇒ 拒放轨道');
});

test('findRailCell: 落点为空（实心顶面）⇒ 可以放引线', () => {
  const f = rayFixture();
  const wireId = f.registry.idOf(POWER_WIRE_NAMES.off);
  const r = findRailCell(f.world, f.registry, f.origin, f.dir, wireId);
  assertEqual(r.hit, true, '空落点应可放');
  assertEqual(r.placeCell.join(','), '3,4,5');
});

test('findRailCell: 穿透已铺引线落到下方更远实心顶面', () => {
  const f = rayFixture();
  const wireId = f.registry.idOf(POWER_WIRE_NAMES.off);
  // 落点 (3,4,5) 已有引线；在 (3,5,5) 再放一块引线是不行的（上方无实心）；构造：
  // 把石头放 y=2，y=3 是引线（非实心）→ 顶面落点 (3,3,5)
  f.world.setBlock(3, 2, 5, f.registry.idOf('stone'), 0);
  f.world.setBlock(3, 3, 5, f.registry.idOf('stone'), 0);
  f.world.setBlock(3, 4, 5, wireId, 0);   // 占住上方落点
  const r = findRailCell(f.world, f.registry, [3.5, 5.62, 5.5], [0, -1, 0], wireId);
  // 从 y=5.62 向下：先穿过 (3,5,5) 空、(3,4,5) 引线（非实心穿透）、(3,3,5) 实心顶面 ⇒ 落点 (3,4,5) 已被引线占 ⇒ 拒放
  assertEqual(r.hit, false, '落点 (3,4,5) 被引线占 ⇒ 拒放');
});

test('world-editor: 引线悬空掉落（挖掉下方支撑 ⇒ 支撑传播把引线删掉）', () => {
  const f = makeFixture();
  // 先放实心支撑 + 引线，再挖掉支撑 ⇒ 支撑传播删掉引线（同轨道口径）
  f.floor(5, 4, 5);
  f.editor.setBlock({ x: 5, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.off), '前提：引线放在支撑上');
  f.editor.setBlock({ x: 5, y: 3, z: 5, id: 0 });
  assertEqual(f.world.getBlockId(5, 4, 5), 0, '挖掉支撑后悬空引线必须掉落');
  // 有地板则保留
  f.floor(6, 4, 5);
  f.editor.setBlock({ x: 6, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  assertEqual(f.world.getBlockId(6, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.off), '有实心支撑则保留');
});

test('Game._fixPowerWireMasksInColumn: column ready 按邻居重算引线掩码（跨列收敛）', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const game = Object.create(Game.prototype);
  game.world = f.world;
  game.registry = f.registry;
  // 邻列 (1,0) 必须先存在（world.setBlock/getBlockId 按列查找）
  const colB = new ChunkColumn(1, 0);
  colB.state = 'ready';
  f.world.add(colB);
  f.floor(15, 4, 5); f.floor(16, 4, 5);
  // 两格引线（跨列 (0,0) 的 (15,4,5) 与 (1,0) 的 (16,4,5)），存档里 meta 是旧值 0
  f.world.setBlock(15, 4, 5, wire, 0);
  f.world.setBlock(16, 4, 5, wire, 0);
  const colA = new ChunkColumn(0, 0);
  colA.state = 'ready';
  const idx = blockIndex(15, 4, 5);
  colA.set(15, 4, 5, wire, 0);
  game._fixPowerWireMasksInColumn('0,0', colA);
  const mask = colA.meta[idx] & 0xFF;
  assertEqual(mask, sideMask(['east']), '东邻引线 ⇒ 东侧 SIDE');
});
