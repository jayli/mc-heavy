// src/tests/test-power-network.js — 开关引线通电网络：连接掩码 + BFS 网络 + 末端判据 + 垂直爬升（Tier 1，Node 可跑）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §2 / §4
// 垂直爬台阶（2026-12-16）：对齐原版 1.21.4 RedStoneWireBlock 的三态连接与斜向取信号。
//
// 判据选型：
//   · 掩码 = 每水平方向 2 位（0 NONE / 1 SIDE / 2 UP），占 meta 全字节；
//   · connOfMeta / metaWithConn 往返（8 位掩码）；
//   · 水平四邻 + 上下斜一格连通（含导电块挡线 / 玻璃不挡线）；
//   · 任一开关开 ⇒ 整个网络 powered；开关 / 末端只收**六邻**（含上下）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import {
  WIRE_STATE, POWER_WIRE_SHIFT, POWER_WIRE_NAMES, POWER_SWITCH_NAMES,
  isPowerWireBlock, isPowerSwitchBlock,
  connOfMeta, metaWithConn, wireNeighborMask,
  wireStateOfMeta, wireMetaWithState, wireWallDirOfNormal,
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
const stateOf = (mask, dir) => (mask >> POWER_WIRE_SHIFT[dir]) & 3;

test('POWER_WIRE_SHIFT：每方向 2 位，north/east/south/west = 0/2/4/6', () => {
  assertEqual(POWER_WIRE_SHIFT.north, 0);
  assertEqual(POWER_WIRE_SHIFT.east, 2);
  assertEqual(POWER_WIRE_SHIFT.south, 4);
  assertEqual(POWER_WIRE_SHIFT.west, 6);
  assertEqual(WIRE_STATE.NONE, 0);
  assertEqual(WIRE_STATE.SIDE, 1);
  assertEqual(WIRE_STATE.UP, 2);
});

test('connOfMeta / metaWithConn：8 位掩码往返', () => {
  for (const meta of [0, 1, 2, 3, 0xFF]) {
    for (let mask = 0; mask <= 255; mask++) {
      const out = metaWithConn(meta, mask);
      assertEqual(connOfMeta(out), mask, `meta=${meta} mask=${mask} 往返`);
    }
  }
  assertEqual(connOfMeta(null), 0, 'null meta → 0');
  assertEqual(metaWithConn(undefined, 0), 0, 'undefined meta → 0');
  assertEqual(connOfMeta(0x1FF), 0xFF, '超 8 位截断');
});

test('wireNeighborMask：同层 0/单邻/对向双邻/转角/四邻；on 态邻居也算连', () => {
  const W = (f, x, y, z, name = 'power_wire') => f.world.setBlock(x, y, z, f.registry.idOf(name));

  // 0 邻
  let f = makeFixture();
  W(f, 5, 4, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), 0, '孤立引线 → 掩码 0');

  // 单邻各方向（同层 = SIDE=1）
  f = makeFixture(); W(f, 5, 4, 5); W(f, 5, 4, 4);   // 北 = −z
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'north'), WIRE_STATE.SIDE, '北邻');
  f = makeFixture(); W(f, 5, 4, 5); W(f, 6, 4, 5);   // 东 = +x
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.SIDE, '东邻');
  f = makeFixture(); W(f, 5, 4, 5); W(f, 5, 4, 6);   // 南 = +z
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'south'), WIRE_STATE.SIDE, '南邻');
  f = makeFixture(); W(f, 5, 4, 5); W(f, 4, 4, 5);   // 西 = −x
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'west'), WIRE_STATE.SIDE, '西邻');

  // 对向双邻
  f = makeFixture(); W(f, 5, 4, 5); W(f, 6, 4, 5); W(f, 4, 4, 5);
  let m = wireNeighborMask(f.world, 5, 4, 5);
  assertEqual(stateOf(m, 'east'), 1, '东西直通 east');
  assertEqual(stateOf(m, 'west'), 1, '东西直通 west');
  assertEqual(stateOf(m, 'north') + stateOf(m, 'south'), 0, '南北无连接');
  // 转角（北+东）
  f = makeFixture(); W(f, 5, 4, 5); W(f, 5, 4, 4); W(f, 6, 4, 5);
  m = wireNeighborMask(f.world, 5, 4, 5);
  assertEqual(stateOf(m, 'north'), 1, '北');
  assertEqual(stateOf(m, 'east'), 1, '东');
  // 四邻
  f = makeFixture(); W(f, 5, 4, 5);
  W(f, 5, 4, 4); W(f, 6, 4, 5); W(f, 5, 4, 6); W(f, 4, 4, 5);
  assertEqual(wireNeighborMask(f.world, 5, 4, 5), 0x55, '四邻全连 = 0x55');

  // 邻居是 power_wire_on 也算连；同列正上方无支撑物时不算水平邻居
  f = makeFixture(); W(f, 5, 4, 5); W(f, 6, 4, 5, POWER_WIRE_NAMES.on); W(f, 5, 5, 5);
  m = wireNeighborMask(f.world, 5, 4, 5);
  assertEqual(stateOf(m, 'east'), 1, 'on 态邻居算连');
  assertEqual(stateOf(m, 'north') + stateOf(m, 'south') + stateOf(m, 'west'), 0, '其余方向无');
});

test('wireNeighborMask：斜向 UP/SIDE 三态（爬台阶 / 导电块挡线 / 玻璃不挡）', () => {
  const R = () => makeFixture();
  const set = (f, x, y, z, name) => f.world.setBlock(x, y, z, f.registry.idOf(name));

  // ① 斜上爬台阶：本格 (5,4,5) 线，东邻 (6,4,5) 是石台阶？用 stone（导电，会挡）
  //    ⇒ 用非导电的 glass_block 作「台阶方块」（顶面坚固、非导电，可爬）
  let f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 6, 4, 5, 'glass_block');        // 非导电，整块坚固
  set(f, 6, 5, 5, 'power_wire');         // 东邻上方有线
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.UP,
    '非导电整块邻居上方有线 + 本格上方非导电 ⇒ UP');
  //    上层线那一侧：(6,5,5) 西邻 (5,5,5) 非导电且其下方 (5,4,5) 有线 ⇒ 下坡臂 SIDE
  assertEqual(stateOf(wireNeighborMask(f.world, 6, 5, 5), 'west'), WIRE_STATE.SIDE,
    '上层线的西侧：邻格非导电且其下方有线 ⇒ SIDE（下坡臂）');

  // ② 邻格是导电块（石）时（原版）canConnectUp 分支：(6,5,5) 是线且邻格顶面坚固 ⇒ 看邻格朝向本格的一面是否整面坚固：
  //    stone 整面坚固 ⇒ UP（原版：石阶旁的导电块上爬走 UP，但取信号邻域会因导电块被挡）—— 等等：
  //    原版 canConnectUp 用的是 !isRedstoneConductor(pos.above)，不看邻格是否导电。
  //    邻格 stone 顶面坚固 + 其上方有线 ⇒ UP（视觉上石阶旁会画竖片）；导电块只挡「取信号」不挡「画」。
  f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 6, 4, 5, 'stone');
  set(f, 6, 5, 5, 'power_wire');
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.UP,
    '邻格（无论导电与否）顶面坚固 + 其上方有线 ⇒ UP 竖片');
  // 下层线正上方压导电块 ⇒ canConnectUp=false，不能斜上连（即使邻格是非导电整块）
  f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 5, 5, 5, 'stone');               // 下层线正上方导电
  set(f, 6, 4, 5, 'glass_block');
  set(f, 6, 5, 5, 'power_wire');
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.NONE,
    '下层线正上方压导电块 ⇒ canConnectUp=false，不连斜上');

  // ④ 下坡臂：邻格非导电且其下方是线 ⇒ SIDE
  f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 6, 4, 5, 'air');
  set(f, 6, 3, 5, 'power_wire');          // 东邻下方有线
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.SIDE,
    '邻格非导电且其下方有线 ⇒ SIDE（下坡臂）');

  // ⑤ 顶面坚固但侧面不满（倒置半砖 half_block_updown）：UP 退化为 SIDE
  f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 6, 4, 5, 'birch_slab_updown');
  set(f, 6, 5, 5, 'power_wire');
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.SIDE,
    '倒置半砖（顶面坚固但侧面不满）⇒ 水平臂 SIDE 而非 UP');

  // ⑥ 正向半砖（顶面不在 y=1，非坚固顶面）：不连
  f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 6, 4, 5, 'birch_slab');
  set(f, 6, 5, 5, 'power_wire');
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.NONE,
    '正向半砖顶面不在 y=1 ⇒ 不连');

  // ⑦ 台阶（non-full top）不是可爬面：不连
  f = R();
  set(f, 5, 4, 5, 'power_wire');
  set(f, 6, 4, 5, 'stone_brick_step');
  set(f, 6, 5, 5, 'power_wire');
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.NONE,
    '台阶（非整块顶面）不能爬 ⇒ NONE');
});

test('computeNetwork: 同层不跨 y（无斜邻条件时）', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(5, 5, 5, wire);   // 同列正上方线（直接上下，不算斜邻）
  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.wires.length, 1, '直接上下无水平偏移不算连通');
  assertDeepEqual(net.wires[0], [5, 4, 5]);
});

test('computeNetwork: 斜向一格连通（石阶上爬）且导电块挡线判定同取信号邻域', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  // 下层线 (5,4,5)，上层线 (6,5,5)：中间 (6,4,5) 是 stone（导电块）= 「石阶」
  // 本格上方 (5,5,5) 空气 ⇒ 原版取信号邻域允许斜上连通
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(6, 4, 5, f.registry.idOf('stone'));
  f.world.setBlock(6, 5, 5, wire);
  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.wires.length, 2, '斜向一格连通：两格都在同一网（石阶上爬）');
  // 下层线正上方压 stone（导电块）⇒ 挡住斜上连通
  f.world.setBlock(5, 5, 5, f.registry.idOf('stone'));
  const net2 = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net2.wires.length, 1, '下层线正上方导电块挡断斜向连通');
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

test('isDrivenTarget: level / edge / arm（nuke 与门族）', () => {
  const { registry: R } = makeFixture();
  assertEqual(isDrivenTarget(R.idOf('firework_block'), R), 'level');
  assertEqual(isDrivenTarget(R.idOf('tnt'), R), 'edge');
  assertEqual(isDrivenTarget(R.idOf('nuke'), R), 'arm', '核弹 = arm 末端');
  assertEqual(isDrivenTarget(R.idOf('oak_door'), R), 'arm', '平开门 = arm 末端');
  assertEqual(isDrivenTarget(R.idOf('iron_trapdoor'), R), 'arm', '活板门 = arm 末端');
  assertEqual(isDrivenTarget(R.idOf('stone'), R), null);
  assertEqual(isDrivenTarget(R.idOf('power_switch_on'), R), null);
  assertEqual(isDrivenTarget(0, R), null, 'air → null');
});

test('computeNetwork: 六邻 nuke / 门收集为 arm 末端', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(6, 4, 5, f.registry.idOf('nuke'));          // 东邻
  f.world.setBlock(4, 4, 5, f.registry.idOf('oak_door'), 0);   // 西邻（门底）
  f.world.setBlock(4, 5, 5, f.registry.idOf('oak_door'), 0);   // 与 wire 斜对，不算六邻
  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  const byKey = new Map(net.targets.map((t) => [cellKey([t.x, t.y, t.z]), t.kind]));
  assertEqual(byKey.get('6,4,5'), 'arm', 'nuke = arm');
  assertEqual(byKey.get('4,4,5'), 'arm', '门底 = arm');
  assertEqual(byKey.has('4,5,5'), false, '斜对的另一截门不收（只认六邻）');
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

test('computeNetwork: 垂直爬台阶通电方向（非导电阶只能向上，导电阶双向，压顶导电块断）', () => {
  const R = () => makeFixture();
  const wireId = () => R().registry.idOf(POWER_WIRE_NAMES.off);
  void wireId;

  // ① 非导电阶（glass_block）：下层线给开关，上层线只能被下层供电
  let f = R();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const swOn = f.registry.idOf(POWER_SWITCH_NAMES.on);
  f.world.setBlock(5, 4, 5, wire);          // 下层线
  f.world.setBlock(6, 4, 5, f.registry.idOf('glass_block'));  // 非导电台阶块
  f.world.setBlock(6, 5, 5, wire);          // 上层线
  f.world.setBlock(4, 4, 5, swOn);          // 下层线西邻开开关
  let net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.wires.length, 2, '非导电阶：两格同网（连通分量）');
  assertEqual(net.poweredWires.length, 2, '非导电阶：下层通 ⇒ 上层也通（非导电只能向上传）');
  // 开关改到上层线旁：只有上层通，下层不通
  f.world.setBlock(4, 4, 5, 0);
  f.world.setBlock(7, 5, 5, swOn);          // 上层线东邻开开关
  net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.poweredWires.length, 1, '非导电阶：开关在上层 ⇒ 只上层通（不能向下传）');
  assertDeepEqual(net.poweredWires[0], [6, 5, 5], '通电的是上层线');

  // ② 导电台阶（stone）：双向传导
  f = R();
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(6, 4, 5, f.registry.idOf('stone'));
  f.world.setBlock(6, 5, 5, wire);
  f.world.setBlock(7, 5, 5, swOn);          // 上层线东邻开开关
  net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.poweredWires.length, 2, '导电台阶（stone）：上层通 ⇒ 下层也通（双向传）');

  // ③ 下层线正上方压导电块：斜向断电（两侧都不通）
  f = R();
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(5, 5, 5, f.registry.idOf('stone'));   // 下层线正上方导电块
  f.world.setBlock(6, 4, 5, f.registry.idOf('glass_block'));
  f.world.setBlock(6, 5, 5, wire);
  f.world.setBlock(7, 5, 5, swOn);
  net = computeNetwork(f.world, f.registry, 5, 4, 5);
  assertEqual(net.wires.length, 1, '下层线正上方导电块 ⇒ 斜向不连通');
  assertEqual(net.poweredWires.length, 0, '下层线不通电');
});

// ---------------------------------------------------------------- 贴墙引线（2026-12-17）

test('贴墙引线: WIRE_STATE.WALL = 3；wireStateOfMeta / wireMetaWithState 读写单方向状态', () => {
  assertEqual(WIRE_STATE.WALL, 3, '第四态占空阀值 3');
  // 写北方向 WALL，其余方向保留
  let m = 0;
  m = wireMetaWithState(m, 'north', WIRE_STATE.WALL);
  assertEqual(wireStateOfMeta(m, 'north'), WIRE_STATE.WALL, '北 = WALL');
  assertEqual(wireStateOfMeta(m, 'east'), WIRE_STATE.NONE, '东不受影响');
  // 再写西 SIDE：北 WALL 保留
  m = wireMetaWithState(m, 'west', WIRE_STATE.SIDE);
  assertEqual(wireStateOfMeta(m, 'north'), WIRE_STATE.WALL, '再写别的方向不得冲掉 WALL');
  assertEqual(wireStateOfMeta(m, 'west'), WIRE_STATE.SIDE, '西 = SIDE');
  // 未知方向原样返回
  assertEqual(wireStateOfMeta(m, 'up'), WIRE_STATE.NONE, '未知方向读 NONE');
  assertEqual(wireMetaWithState(m, 'up', 1), m, '未知方向写不变');
});

test('贴墙引线: wireWallDirOfNormal 法线→墙方向（反法线）', () => {
  assertEqual(wireWallDirOfNormal([1, 0, 0]), 'west', '法线 +X（墙在 −X）⇒ west');
  assertEqual(wireWallDirOfNormal([-1, 0, 0]), 'east', '法线 −X ⇒ east');
  assertEqual(wireWallDirOfNormal([0, 0, 1]), 'north', '法线 +Z ⇒ north');
  assertEqual(wireWallDirOfNormal([0, 0, -1]), 'south', '法线 −Z ⇒ south');
  assertEqual(wireWallDirOfNormal([0, 1, 0]), null, '顶面无贴墙方向');
  assertEqual(wireWallDirOfNormal([0, -1, 0]), null, '底面无贴墙方向');
  assertEqual(wireWallDirOfNormal(null), null, 'null 返回 null');
});

test('wireNeighborMask: prevMeta 的 WALL 态在邻居仍实心时保留；墙拆掉后清掉', () => {
  const f = makeFixture();
  const wire = f.registry.idOf('power_wire');
  const stone = f.registry.idOf('stone');
  // 引线格 (5,4,5)，东侧 (6,4,5) 是实心墙；meta 东 = WALL（对应玩家从东侧点墙场面）
  f.world.setBlock(5, 4, 5, wire, wireMetaWithState(0, 'east', WIRE_STATE.WALL));
  f.world.setBlock(6, 4, 5, stone);
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5, f.world.getBlockMeta(5, 4, 5)), 'east'),
    WIRE_STATE.WALL, '墙仍在 ⇒ WALL 保留');
  // 不传 prevMeta（旧口径） ⇒ 不走 WALL 分支
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5), 'east'), WIRE_STATE.NONE,
    '不传 prevMeta ⇒ WALL 不保留（旧口径逐位不变）');
  // 墙拆掉（变 air）⇒ WALL 清掉
  f.world.setBlock(6, 4, 5, 0);
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5, f.world.getBlockMeta(5, 4, 5)), 'east'),
    WIRE_STATE.NONE, '墙拆掉 ⇒ WALL 清掉');
});

test('wireNeighborMask: WALL 优先于邻居推导（邻格是线/斜上都不覆盖 WALL）', () => {
  const f = makeFixture();
  const wire = f.registry.idOf('power_wire');
  // 引线格 (5,4,5) 东侧同时是另一格引线 + 它的上方也有引线（会推导为 UP），且东邻是实心
  f.world.setBlock(5, 4, 5, wire, wireMetaWithState(0, 'east', WIRE_STATE.WALL));
  f.world.setBlock(6, 4, 5, f.registry.idOf('stone'));
  f.world.setBlock(6, 5, 5, wire);
  assertEqual(stateOf(wireNeighborMask(f.world, 5, 4, 5, f.world.getBlockMeta(5, 4, 5)), 'east'),
    WIRE_STATE.WALL, '即使邻居推导本是 UP，WALL 仍优先');
});
