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
  WALL_WIRE_CONN, wallWireDirOfMeta, wallWireMaskOfMeta, metaWithWallConn, wallWireNeighborMask,
  isPowerWireBlock, isFlatPowerWireBlock, isWallPowerWireBlock, isPowerSwitchBlock,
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

test('贴墙引线: isWallPowerWireBlock / isFlatPowerWireBlock 区分两类', () => {
  const f = makeFixture();
  const R = f.registry;
  assertTrue(isFlatPowerWireBlock(R.idOf('power_wire'), R));
  assertTrue(isFlatPowerWireBlock(R.idOf('power_wire_on'), R));
  assertTrue(!isFlatPowerWireBlock(R.idOf('power_wire_wall'), R));
  assertTrue(isWallPowerWireBlock(R.idOf('power_wire_wall'), R));
  assertTrue(isWallPowerWireBlock(R.idOf('power_wire_wall_on'), R));
  assertTrue(!isWallPowerWireBlock(R.idOf('power_wire'), R));
  assertTrue(isPowerWireBlock(R.idOf('power_wire_wall'), R), 'isPowerWireBlock 包含两类');
});

test('贴墙引线: 墙方向 meta 往返 + 墙面四向连接掩码', () => {
  const f = makeFixture();
  const R = f.registry;
  const wallId = R.idOf('power_wire_wall');
  // 墙在 −x（法线 −1,0,0 ⇒ meta=1）：切向正方向 = −z
  const meta = 1; // 低 2 位墙方向
  f.world.setBlock(5, 4, 5, wallId, meta);
  assertEqual(wallWireDirOfMeta(f.world.getBlockMeta(5, 4, 5)), 1, '墙方向 = 1');
  // 上方贴墙引线（同墙方向）⇒ up 位
  f.world.setBlock(5, 5, 5, wallId, meta);
  assertEqual(wallWireNeighborMask(f.world, 5, 4, 5) & WALL_WIRE_CONN.up, WALL_WIRE_CONN.up, '上方同墙线 ⇒ up');
  assertEqual(wallWireNeighborMask(f.world, 5, 5, 5) & WALL_WIRE_CONN.down, WALL_WIRE_CONN.down, '下方同墙线 ⇒ down');
  // 不同墙方向的邻居不算连
  f.world.setBlock(4, 4, 5, wallId, 0); // 墙方向 0（+x）
  assertEqual(wallWireNeighborMask(f.world, 5, 4, 5) & WALL_WIRE_CONN.neg, 0, '不同墙方向不连');
  // 切向：墙方向 1 的切向是 −z（pos = −z，neg = +z）
  f.world.setBlock(5, 4, 6, wallId, meta); // z+1 = neg 方向
  assertEqual(wallWireNeighborMask(f.world, 5, 4, 5) & WALL_WIRE_CONN.neg, WALL_WIRE_CONN.neg, '切向 +z ⇒ neg');
  f.world.setBlock(5, 4, 4, wallId, meta); // z−1 = pos 方向
  assertEqual(wallWireNeighborMask(f.world, 5, 4, 5) & WALL_WIRE_CONN.pos, WALL_WIRE_CONN.pos, '切向 −z ⇒ pos');
  // metaWithWallConn 保留低 2 位墙方向
  const m2 = metaWithWallConn(meta, WALL_WIRE_CONN.up);
  assertEqual(m2 & 3, 1, '保留墙方向 bit');
  assertEqual(wallWireMaskOfMeta(m2), WALL_WIRE_CONN.up, '掩码往返');
});

test('贴墙引线: 墙内上下连 + 同网；与水平引线六邻互通电', () => {
  const f = makeFixture();
  const R = f.registry;
  const wallId = R.idOf('power_wire_wall');
  const flatId = R.idOf('power_wire');
  const swOn = R.idOf(POWER_SWITCH_NAMES.on);
  // 墙在 −x：贴墙引线 (5,4,5) 与 (5,5,5) 上下相连
  f.world.setBlock(5, 4, 5, wallId, 1);
  f.world.setBlock(5, 5, 5, wallId, 1);
  let net = computeNetwork(f.world, R, 5, 4, 5);
  assertEqual(net.wires.length, 2, '墙上上下两格同网');
  // 水平引线贴在墙上方的地面（六邻相邻）：(5,5,6) 是水平线（与 (5,5,5) 六邻）
  f.world.setBlock(5, 5, 6, flatId);
  f.world.setBlock(4, 5, 6, swOn);   // 水平线西侧开开关
  net = computeNetwork(f.world, R, 5, 4, 5);
  assertEqual(net.wires.length, 3, '贴墙两格 + 水平线一格同网');
  assertEqual(net.poweredWires.length, 3, '水平线通电 ⇒ 倒传给贴墙两格（六邻互通）');
});

test('贴墙引线: 开关六邻贴墙线也能供电', () => {
  const f = makeFixture();
  const R = f.registry;
  const wallId = R.idOf('power_wire_wall');
  f.world.setBlock(5, 4, 5, wallId, 1);
  f.world.setBlock(6, 4, 5, R.idOf(POWER_SWITCH_NAMES.on), 0);
  const net = computeNetwork(f.world, R, 5, 4, 5);
  assertEqual(net.poweredWires.length, 1, '六邻开关供电');
  assertEqual(net.powered, true);
});
