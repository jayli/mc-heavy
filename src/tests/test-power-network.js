// src/tests/test-power-network.js — 开关引线通电网络：连接掩码 + BFS 网络 + 末端判据（Tier 1，Node 可跑）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §2 / §4
//
// 判据选型：
//   · 掩码位值必须与 mesher 的 FENCE_CONN 逐位相同（Task 2 断言钉住，本文件只钉自身值）；
//   · connOfMeta / metaWithConn 往返且**保留低 2 位**（低 2 位是既有 orient 语义）；
//   · BFS 只走同一 y 层水平四邻（不跨 y）；
//   · 任一开关开 ⇒ 整个网络 powered；开关 / 末端只收**六邻**（含上下）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import {
  POWER_WIRE_CONN, POWER_WIRE_NAMES, POWER_SWITCH_NAMES,
  isPowerWireBlock, isPowerSwitchBlock,
  connOfMeta, metaWithConn, wireNeighborMask,
  computeNetwork, isDrivenTarget,
} from '../voxel/power-network.js';

function makeFixture() {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const col = new ChunkColumn(0, 0);
  col.state = 'ready';
  world.add(col);
  return { world, registry };
}

const cellKey = (c) => `${c[0]},${c[1]},${c[2]}`;

test('POWER_WIRE_CONN 位值 = bit2..5（north/east/south/west）', () => {
  assertEqual(POWER_WIRE_CONN.north, 1 << 2);
  assertEqual(POWER_WIRE_CONN.east, 1 << 3);
  assertEqual(POWER_WIRE_CONN.south, 1 << 4);
  assertEqual(POWER_WIRE_CONN.west, 1 << 5);
});

test('connOfMeta / metaWithConn 往返并保留低 2 位', () => {
  for (const meta of [0, 1, 2, 3, 0b1011]) {
    for (let mask = 0; mask <= 15; mask++) {
      const out = metaWithConn(meta, mask);
      assertEqual(connOfMeta(out), mask, `meta=${meta} mask=${mask} 往返`);
      assertEqual(out & 3, meta & 3, `meta=${meta} mask=${mask} 低 2 位保留`);
    }
  }
  assertEqual(connOfMeta(null), 0, 'null meta → 0');
  assertEqual(metaWithConn(undefined, 0), 0, 'undefined meta → 0');
});

test('wireNeighborMask: 0/单邻/对向双邻/垂直双邻/四邻；on 态邻居也算连', () => {
  const W = (f, x, y, z, name = 'power_wire') => f.world.setBlock(x, y, z, f.registry.idOf(name));

  // 0 邻
  let f = makeFixture();
  W(f, 5, 4, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), 0, '孤立引线 → 掩码 0');

  // 单邻各方向
  f = makeFixture(); W(f, 5, 4, 5); W(f, 5, 4, 4);   // 北 = −z
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), POWER_WIRE_CONN.north >> 2, '北邻');
  f = makeFixture(); W(f, 5, 4, 5); W(f, 6, 4, 5);   // 东 = +x
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), POWER_WIRE_CONN.east >> 2, '东邻');
  f = makeFixture(); W(f, 5, 4, 5); W(f, 5, 4, 6);   // 南 = +z
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), POWER_WIRE_CONN.south >> 2, '南邻');
  f = makeFixture(); W(f, 5, 4, 5); W(f, 4, 4, 5);   // 西 = −x
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), POWER_WIRE_CONN.west >> 2, '西邻');

  // 对向双邻
  f = makeFixture(); W(f, 5, 4, 5); W(f, 6, 4, 5); W(f, 4, 4, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), (POWER_WIRE_CONN.east | POWER_WIRE_CONN.west) >> 2, '东西直通');
  // 垂直双邻（转角）
  f = makeFixture(); W(f, 5, 4, 5); W(f, 5, 4, 4); W(f, 6, 4, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), (POWER_WIRE_CONN.north | POWER_WIRE_CONN.east) >> 2, '北+东转角');
  // 四邻
  f = makeFixture(); W(f, 5, 4, 5);
  W(f, 5, 4, 4); W(f, 6, 4, 5); W(f, 5, 4, 6); W(f, 4, 4, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), 0b1111, '四邻全连');

  // 邻居是 power_wire_on 也算连；上下层引线不算水平邻居
  f = makeFixture(); W(f, 5, 4, 5); W(f, 6, 4, 5, POWER_WIRE_NAMES.on); W(f, 5, 5, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), POWER_WIRE_CONN.east >> 2, 'on 态邻居算连，同列上层不算');
});

test('computeNetwork: 不跨 y 层', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(5, 5, 5, wire);
  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.wires.length, 1, '只含同层那一格');
  assertDeepEqual(net.wires[0], [5, 4, 5]);
});

test('computeNetwork: 链式连通 + 任一开关开 ⇒ 整网 powered；另一网络关开关 ⇒ false', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  // L 形 5 格：(2,4,5) (3,4,5) (4,4,5) (4,4,4) (4,4,3)
  for (const [x, z] of [[2, 5], [3, 5], [4, 5], [4, 4], [4, 3]]) f.world.setBlock(x, 4, z, wire);
  // 开关开态挨在 (2,4,5) 的六邻 (1,4,5)
  f.world.setBlock(1, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.on));

  const net = computeNetwork(f.world, f.registry, 4, 4, 4);
  assertEqual(net.wires.length, 5, 'BFS 收集全部 5 格');
  assertEqual(net.powered, true, '任一开关开 ⇒ 整网 powered');
  assertEqual(net.switches.length, 1);
  assertEqual(net.switches[0].on, true);

  // 另一张独立网络：只有关态开关（同一 column 内摆远处一格，避免与第一张网络串）
  const wire2 = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(12, 4, 12, wire2);
  f.world.setBlock(12, 4, 13, f.registry.idOf(POWER_SWITCH_NAMES.off));
  const net2 = computeNetwork(f.world, f.registry, 12, 4, 12);
  assertEqual(net2.powered, false, '关态开关 ⇒ 未通电');
  assertEqual(net2.switches.length, 1, '第二网收到 1 个开关');
  assertEqual(net2.switches[0].on, false);
});

test('computeNetwork: 末端类型 level/edge 且只收六邻（含上下），隔两格不收', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(5, 4, 5, wire);
  const fw = f.registry.idOf('firework_block');
  const tnt = f.registry.idOf('tnt');
  // 六邻各一个：上 (5,5,5)=烟花，东 (6,4,5)=TNT，北 (5,4,4)=烟花，下 (5,3,5)=TNT
  f.world.setBlock(5, 5, 5, fw);
  f.world.setBlock(6, 4, 5, tnt);
  f.world.setBlock(5, 4, 4, fw);
  f.world.setBlock(5, 3, 5, tnt);
  // 隔两格：不在六邻
  f.world.setBlock(7, 4, 5, tnt);

  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  const byKey = new Map(net.targets.map((t) => [cellKey([t.x, t.y, t.z]), t.kind]));
  assertEqual(byKey.size, 4, '只收六邻的 4 个末端');
  assertEqual(byKey.get('5,5,5'), 'level', '上方烟花 = level');
  assertEqual(byKey.get('6,4,5'), 'edge', '东侧 TNT = edge');
  assertEqual(byKey.get('5,4,4'), 'level');
  assertEqual(byKey.get('5,3,5'), 'edge');
  assertEqual(byKey.has('7,4,5'), false, '隔两格的 TNT 不收');
});

test('computeNetwork: seed 非引线 ⇒ 空返回', () => {
  const f = makeFixture();
  f.world.setBlock(5, 4, 5, f.registry.idOf('stone'));
  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.wires.length, 0);
  assertEqual(net.powered, false);
  assertEqual(net.switches.length, 0);
  assertEqual(net.targets.length, 0);
});

test('isPowerWireBlock / isPowerSwitchBlock: 认 off/on 两名，其余 false', () => {
  const f = makeFixture();
  const R = f.registry;
  assertTrue(isPowerWireBlock(R.idOf(POWER_WIRE_NAMES.off), R));
  assertTrue(isPowerWireBlock(R.idOf(POWER_WIRE_NAMES.on), R));
  assertTrue(!isPowerWireBlock(R.idOf('stone'), R));
  assertTrue(isPowerSwitchBlock(R.idOf(POWER_SWITCH_NAMES.off), R));
  assertTrue(isPowerSwitchBlock(R.idOf(POWER_SWITCH_NAMES.on), R));
  assertTrue(!isPowerSwitchBlock(R.idOf('tnt'), R));
  assertTrue(!isPowerWireBlock(0, R));
});

test('isDrivenTarget: firework_block → level / tnt → edge / stone → null', () => {
  assertEqual(isDrivenTarget('firework_block'), 'level');
  assertEqual(isDrivenTarget('tnt'), 'edge');
  assertEqual(isDrivenTarget('stone'), null);
  assertEqual(isDrivenTarget('power_switch_on'), null);
});

test('computeNetwork: 触及未加载 column ⇒ incomplete=true（跨列加载判据）', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  // 引线放在列 (0,0) 的东边界 (15,4,5)：东邻 (16,4,5) 在列 (1,0)，未加载
  f.world.setBlock(15, 4, 5, wire);
  const net = computeNetwork(f.world, f.registry, 15, 4, 5);
  assertEqual(net.incomplete, true, '东邻列未加载 ⇒ incomplete');
  // 加载列 (1,0) 后不再 incomplete
  const colB = new ChunkColumn(1, 0);
  colB.state = 'ready';
  f.world.add(colB);
  const net2 = computeNetwork(f.world, f.registry, 15, 4, 5);
  assertEqual(net2.incomplete, false, '邻列加载后完整');
});
