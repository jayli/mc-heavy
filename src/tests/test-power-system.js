// src/tests/test-power-system.js — 开关引线主线程服务：结算 / 引线写回 / 烟花电平 / TNT 上升沿（Tier 1）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §5
//
// 判据选型：
//   · 拨开关真的写世界（引线 id 切换）且保留掩码位；
//   · 幂等：第二次 resolveDirty 不重写（防自触发死循环）；
//   · 烟花方块：通电 turnOn（meta 开位写 + 登记）、断电 turnOff（关 + 注销）；
//   · TNT 上升沿：false→true 入队一次、再次 resolve 不入队、断电再通电入队第二次；
//   · 首次结算（无记忆项）已通电也不入队（防加载存档瞬间炸旧 TNT）；
//   · 非相关方块（石头）变更不入 dirty。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { WorldEditor } from '../core/world-editor.js';
import { FireworkSystem } from '../core/firework-system.js';
import { PowerSystem } from '../core/power-system.js';
import { isFireworkOn, FIREWORK_BLOCK_NAME } from '../voxel/firework-state.js';
import { POWER_WIRE_NAMES, POWER_SWITCH_NAMES } from '../voxel/power-network.js';

function makeFixture(opts = {}) {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  const setBlockCalls = [];
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const origSetBlock = editor.setBlock.bind(editor);
  editor.setBlock = (change, opts) => { setBlockCalls.push({ ...change }); return origSetBlock(change, opts); };
  const fireworks = new FireworkSystem({
    world, registry, editor,
    onTrail() {}, onBurst() {}, rand: () => 0,
  });
  const power = new PowerSystem({ world, registry, editor, fireworks, ...opts });
  const W = (x, y, z, name, meta = 0) => world.setBlock(x, y, z, registry.idOf(name), meta);
  // 引线 / 开关都要放在实心支撑上（支撑规则 rail 判下方 isSolid，否则 toggle 触发支撑传播把它删掉）
  const floor = (x, y, z) => world.setBlock(x, y - 1, z, registry.idOf('stone'));
  return { world, registry, editor, fireworks, power, column, setBlockCalls, W, floor };
}

test('turnOff: 写 meta 关并注销登记；非烟花零写入', () => {
  const f = makeFixture();
  const fw = f.registry.idOf(FIREWORK_BLOCK_NAME);
  f.world.setBlock(5, 4, 5, fw, 0);
  f.fireworks.toggle(5, 4, 5);   // 开
  assertEqual(f.fireworks.registeredCount, 1, '前提：开启后登记');
  assertEqual(f.fireworks.turnOff(5, 4, 5), true, '开启态 turnOff 应返回 true（有写入）');
  assertEqual(isFireworkOn(f.world.getBlockMeta(5, 4, 5)), false, 'meta 开位必须清掉');
  assertEqual(f.fireworks.registeredCount, 0, '关闭必须注销登记');
  assertEqual(f.fireworks.turnOff(5, 4, 5), false, '已是关态 ⇒ 零写入返回 false');
  // 非烟花方块
  f.world.setBlock(6, 4, 5, f.registry.idOf('stone'));
  const before = f.world.getBlockMeta(6, 4, 5);
  assertEqual(f.fireworks.turnOff(6, 4, 5), false, '非烟花方块返回 false');
  assertEqual(f.world.getBlockMeta(6, 4, 5), before, '不得写世界');
});

test('toggleSwitch: 换方块名（off↔on）并返回新状态；非开关 null 零写入', () => {
  const f = makeFixture();
  f.W(5, 4, 5, POWER_SWITCH_NAMES.off);
  const before = f.setBlockCalls.length;
  assertEqual(f.power.toggleSwitch(5, 4, 5), true, '第一次切换 → 开（返回 true）');
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_SWITCH_NAMES.on), '方块名变为 on');
  assertEqual(f.setBlockCalls.length, before + 1, '写世界一次');
  assertEqual(f.power.toggleSwitch(5, 4, 5), false, '第二次切换 → 关（返回 false）');
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_SWITCH_NAMES.off), '方块名变回 off');
  // 非开关
  f.W(6, 4, 5, 'stone');
  const calls = f.setBlockCalls.length;
  assertEqual(f.power.toggleSwitch(6, 4, 5), null, '非开关 → null');
  assertEqual(f.setBlockCalls.length, calls, '非开关零写入');
});

test('toggleSwitch: 保留开关的 meta 朝向（关→开→关不把 meta 清零）', () => {
  const f = makeFixture();
  f.W(5, 4, 5, POWER_SWITCH_NAMES.off, 2);
  f.power.toggleSwitch(5, 4, 5);
  assertEqual(f.world.getBlockMeta(5, 4, 5), 2, 'off→on 后朝向 meta=2 必须保留');
  f.power.toggleSwitch(5, 4, 5);
  assertEqual(f.world.getBlockMeta(5, 4, 5), 2, 'on→off 后朝向 meta=2 必须保留');
});

test('resolveDirty: 开关开 ⇒ 全部引线格变 power_wire_on（只换 id、meta 不变）', () => {
  const f = makeFixture();
  const wireCells = [[2, 5], [3, 5], [4, 5], [4, 4], [4, 3]];
  for (const [x, z] of wireCells) {
    f.floor(x, 4, z);
    // 走 editor 放（world.setBlock 直写不触发掩码传播）
    f.editor.setBlock({ x, y: 4, z, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  }
  f.floor(1, 4, 5); f.W(1, 4, 5, POWER_SWITCH_NAMES.off);
  // 先结算一次：掩码由邻居推导（连线后两端有值），记录切换前 meta
  f.power.resolveDirty();
  const metaBefore = wireCells.map(([x, z]) => f.world.getBlockMeta(x, 4, z));
  assertTrue(metaBefore.some((m) => (m >> 2) !== 0), '前提：至少一格有掩码位');

  f.power.toggleSwitch(1, 4, 5);
  const onId = f.registry.idOf(POWER_WIRE_NAMES.on);
  for (let i = 0; i < wireCells.length; i++) {
    const [x, z] = wireCells[i];
    assertEqual(f.world.getBlockId(x, 4, z), onId, `(${x},4,${z}) 必须变 on`);
    assertEqual(f.world.getBlockMeta(x, 4, z), metaBefore[i], `(${x},4,${z}) meta 必须保留（只换 id）`);
  }
});

test('resolveDirty: 开关关 ⇒ 引线回 power_wire；幂等零重写', () => {
  const f = makeFixture();
  const wireCells = [[2, 5], [3, 5]];
  for (const [x, z] of wireCells) { f.floor(x, 4, z); f.W(x, 4, z, POWER_WIRE_NAMES.off); }
  f.floor(1, 4, 5); f.W(1, 4, 5, POWER_SWITCH_NAMES.off);
  f.power.toggleSwitch(1, 4, 5);   // 开
  const onId = f.registry.idOf(POWER_WIRE_NAMES.on);
  assertEqual(f.world.getBlockId(3, 4, 5), onId, '前提：已通电');
  f.power.toggleSwitch(1, 4, 5);   // 关
  const offId = f.registry.idOf(POWER_WIRE_NAMES.off);
  for (const [x, z] of wireCells) assertEqual(f.world.getBlockId(x, 4, z), offId, '关闭后回 off');

  const calls = f.setBlockCalls.length;
  f.power.resolveDirty();
  f.power.resolveDirty();
  assertEqual(f.setBlockCalls.length, calls, '再 resolve 两次必须零写入（幂等）');
});

test('烟花方块: 通电 turnOn（meta 开位写 + 登记）；断电 turnOff（关 + 注销）', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const fw = f.registry.idOf(FIREWORK_BLOCK_NAME);
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(5, 5, 5, fw, 0);           // 上方（六邻）
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));   // 西邻引线

  f.power.toggleSwitch(4, 4, 5);   // 开
  assertEqual(isFireworkOn(f.world.getBlockMeta(5, 5, 5)), true, '通电 ⇒ 烟花开');
  assertEqual(f.fireworks.registeredCount, 1, '通电 ⇒ 登记发射');
  f.power.toggleSwitch(4, 4, 5);   // 关
  assertEqual(isFireworkOn(f.world.getBlockMeta(5, 5, 5)), false, '断电 ⇒ 烟花关');
  assertEqual(f.fireworks.registeredCount, 0, '断电 ⇒ 注销');
});

test('TNT 上升沿: 只在 false→true 入队一次；再次 resolve 不入队；断电再通电入队第二次', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(6, 4, 5, f.registry.idOf('tnt'));   // 东邻
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));

  // 先结算一次把「当前未通电」记进记忆（真实流程：column 加载 / 放方块后由帧循环结算）
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingTntDetonations.length, 0, '未通电结算不入队');
  f.power.toggleSwitch(4, 4, 5);   // 开 → 真上升沿
  assertEqual(f.power.pendingTntDetonations.length, 1, '上升沿入队一次');
  // 再 resolve 不应再入队
  f.power.pendingTntDetonations.length = 0;
  f.power.resolveDirty();
  assertEqual(f.power.pendingTntDetonations.length, 0, '再 resolve 不入队');
  // 断电再通电 → 第二个上升沿入队
  f.power.toggleSwitch(4, 4, 5);   // 关
  f.power.pendingTntDetonations.length = 0;
  f.power.toggleSwitch(4, 4, 5);   // 再开
  assertEqual(f.power.pendingTntDetonations.length, 1, '第二次上升沿入队一次');
});

test('TNT 首次结算（无记忆项）: 已通电也不入队，只记状态', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(6, 4, 5, f.registry.idOf('tnt'));
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.on));   // 已通电
  // 加载首次结算：scanColumnInputs 扫 edits → resolveDirty；无记忆项 ⇒ 只记状态、不触发
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingTntDetonations.length, 0, '首次结算不得触发 TNT');
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.on), '引线已结算成 on');
  // 之后真变化（断电再通电）才触发
  f.power.toggleSwitch(4, 4, 5);   // 关
  f.power.pendingTntDetonations.length = 0;
  f.power.toggleSwitch(4, 4, 5);   // 开
  assertEqual(f.power.pendingTntDetonations.length, 1, '之后真变化才入队');
});

test('scanColumnInputs: 从 edits 里找引线 / 开关并入 dirty', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const sw = f.registry.idOf(POWER_SWITCH_NAMES.on);
  f.floor(5, 4, 5); f.floor(4, 4, 5);
  // 直接写 column，不进 editor（模拟重启后加载存档）
  f.column.set(5, 4, 5, wire, 0);
  f.column.set(4, 4, 5, sw, 0);
  const before = f.power.dirtyCount;
  f.power.scanColumnInputs(f.column);
  assertTrue(f.power.dirtyCount > before || f.world.getBlockId(5, 4, 5) === f.registry.idOf(POWER_WIRE_NAMES.on),
    'scanColumnInputs 后必须入 dirty 或已结算');
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.on), '通电开关让引线变 on');
});

test('非相关方块变更不入 dirty（石头挖掉不触发结算）', () => {
  const f = makeFixture();
  f.W(5, 4, 5, 'stone');
  const n = f.power.dirtyCount;
  f.editor.setBlock({ x: 5, y: 4, z: 5, id: 0 });
  assertEqual(f.power.dirtyCount, n, '挖石头不入 dirty');
});

test('TNT 加载跨列顺序：开关列后加载也不得误触发（读档不炸 TNT）', () => {
  const f = makeFixture();
  // 列 A(x=0..15) 有引线 + TNT；列 B(x=16..31) 有开着的开关，跨列相邻。
  // ☠️ 必须模拟「列 B 此刻尚未加载」—— 先只写列 A 的世界内容并扫描，
  //   再把列 B 加入 world 并扫描（否则开关一开始就可见，复现不了跨列加载顺序）。
  const wireOn = f.registry.idOf(POWER_WIRE_NAMES.on);
  const swOn = f.registry.idOf(POWER_SWITCH_NAMES.on);
  f.world.setBlock(15, 3, 5, f.registry.idOf('stone'));
  f.world.setBlock(15, 4, 5, wireOn);
  f.world.setBlock(15, 4, 4, f.registry.idOf('tnt'));
  f.column.set(15, 4, 5, wireOn, 0);

  // 列 A 先 ready（列 B 未加载）
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingTntDetonations.length, 0, '列 A 加载不触发');

  // 列 B 后 ready：加入 world + edits 里的开态开关
  const colB = new ChunkColumn(1, 0);
  colB.state = 'ready';
  f.world.add(colB);
  f.world.setBlock(16, 4, 5, swOn);
  colB.set(0, 4, 5, swOn, 0);
  f.power.scanColumnInputs(colB);
  assertEqual(f.power.pendingTntDetonations.length, 0, '列 B 加载不得把 TNT 判成上升沿');
  assertEqual(f.world.getBlockId(15, 4, 5), wireOn, '跨列连通后引线应结算成 on');

  // 之后真实拨动（关→开）才触发一次
  f.power.toggleSwitch(16, 4, 5);   // 关
  f.power.pendingTntDetonations.length = 0;
  f.power.toggleSwitch(16, 4, 5);   // 开 → 真上升沿
  assertEqual(f.power.pendingTntDetonations.length, 1, '真实拨动才触发');
});

test('resolveDirty: 垂直相邻（正上方）的开关也驱动引线（六邻语义）', () => {
  const f = makeFixture();
  f.floor(5, 4, 5);
  f.editor.setBlock({ x: 5, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  f.W(5, 5, 5, POWER_SWITCH_NAMES.off);   // 正上方（六邻，非水平四邻）
  f.power.resolveDirty();
  f.power.toggleSwitch(5, 5, 5);
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.on),
    '正上方的开关拨开 ⇒ 引线必须变 on（开关是六邻判据）');
});

test('resolveDirty: 通电引线正上方的烟花方块被电平驱动（六邻末端）', () => {
  const f = makeFixture();
  f.floor(5, 4, 5);
  f.editor.setBlock({ x: 5, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  f.W(4, 4, 5, POWER_SWITCH_NAMES.on);   // 水平邻开关开
  f.power.resolveDirty();
  assertEqual(f.world.getBlockId(5, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.on), '前提：引线已通电');
  const fw = f.registry.idOf(FIREWORK_BLOCK_NAME);
  f.editor.setBlock({ x: 5, y: 5, z: 5, id: fw });   // 正上方放置
  f.power.resolveDirty();
  assertEqual(isFireworkOn(f.world.getBlockMeta(5, 5, 5)), true,
    '通电引线正上方的烟花方块必须开（末端是六邻判据）');
});

test('resolveDirty: 通电引线正上方的 TNT 也按六邻触发上升沿', () => {
  const f = makeFixture();
  f.floor(5, 4, 5);
  f.editor.setBlock({ x: 5, y: 4, z: 5, id: f.registry.idOf(POWER_WIRE_NAMES.off) });
  f.W(4, 4, 5, POWER_SWITCH_NAMES.off);
  f.W(5, 5, 5, 'tnt');   // 正上方（六邻，非水平四邻）
  f.power.resolveDirty();          // 首次结算：无记忆项，只记状态
  f.power.toggleSwitch(4, 4, 5);   // 关→开：首次记忆已写在上一轮 ⇒ 这是真上升沿
  assertEqual(f.power.pendingTntDetonations.length, 1, '垂直 TNT 上升沿必须入队一次');
  assertEqual(f.power.pendingTntDetonations[0].join(','), '5,5,5', '入队坐标是 TNT 格');
});

test('scanColumnInputs: 最后加载的列只有 TNT 编辑时也要重新结算（三列跨列顺序）', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const sw = f.registry.idOf(POWER_SWITCH_NAMES.off);
  const tnt = f.registry.idOf('tnt');
  // 列 (0,0)：引线 (15,4,5) + 开关 (15,4,4)，直接写 column（模拟重启加载存档）
  f.floor(15, 4, 5); f.floor(15, 4, 4);
  f.column.set(15, 4, 5, wire, 0);
  f.column.set(15, 4, 4, sw, 0);
  // 列 (1,0) 此刻尚未加载 ⇒ 扫描列 (0,0) 时网络 incomplete → 跳过
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingTntDetonations.length, 0, '列 (0,0) 加载不触发');

  // 列 (1,0) 后加载，该列只有 TNT 编辑（在 (16,4,5)，引线东邻）
  const colB = new ChunkColumn(1, 0);
  colB.state = 'ready';
  f.world.add(colB);
  colB.set(0, 4, 5, tnt, 0);
  f.power.scanColumnInputs(colB);   // 修复前：TNT 不是引线/开关 → 不入 dirty → 永不结算
  assertEqual(f.world.getBlockId(15, 4, 5), wire, '未通电时引线仍是 off');

  // 加载完成后第一次真实拨动（关→开）：TNT 必须有记忆项（false）才会判成上升沿
  f.power.toggleSwitch(15, 4, 4);
  assertEqual(f.power.pendingTntDetonations.length, 1, '加载后第一次拨开必须触发 TNT（记忆须在加载结算时种下）');
  assertEqual(f.world.getBlockId(15, 4, 5), f.registry.idOf(POWER_WIRE_NAMES.on), '引线变 on');
});

test('垂直爬台阶：非导电阶上引线只被下层供电，上层开关不向下传', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const onId = f.registry.idOf(POWER_WIRE_NAMES.on);
  const offId = wire;
  // 下层线 (5,4,5)，玻璃块 (6,4,5)（非导电台阶），上层线 (6,5,5)
  for (const [x, y, z] of [[5, 4, 5], [6, 5, 5], [5, 3, 5], [6, 4, 5], [7, 5, 5], [4, 4, 5], [5, 4, 4]]) {
    f.world.setBlock(x, y, z, 0);
  }
  f.floor(5, 4, 5); f.floor(6, 5, 5); f.floor(4, 4, 5); f.floor(7, 5, 5);
  f.world.setBlock(6, 4, 5, f.registry.idOf('glass_block'));
  f.editor.setBlock({ x: 5, y: 4, z: 5, id: wire });
  f.editor.setBlock({ x: 6, y: 5, z: 5, id: wire });
  // 下层线西邻放开关并打开 ⇒ 两条线都 on
  f.floor(4, 4, 5); f.W(4, 4, 5, POWER_SWITCH_NAMES.off);
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.world.getBlockId(5, 4, 5), onId, '下层线 on');
  assertEqual(f.world.getBlockId(6, 5, 5), onId, '非导电阶：下层通 ⇒ 上层也 on');
  // 关掉下层开关、在上层线东邻放开关打开 ⇒ 只有上层 on，下层 off
  f.power.toggleSwitch(4, 4, 5);
  f.floor(7, 5, 5); f.W(7, 5, 5, POWER_SWITCH_NAMES.off);
  f.power.toggleSwitch(7, 5, 5);
  assertEqual(f.world.getBlockId(6, 5, 5), onId, '上层线 on（开关在上层）');
  assertEqual(f.world.getBlockId(5, 4, 5), offId, '非导电阶不向下传：下层线保持 off');
});

// ---------------------------------------------------------------- arm 末端（2026-12-27）

test('核弹 arm 末端：上升沿入队一次；断电不触发；断电再通电第二次入队', () => {
  const f = makeFixture();
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_WIRE_NAMES.off));
  f.world.setBlock(6, 4, 5, f.registry.idOf('nuke'));   // 东邻
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算（未通电）不入队');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '上升沿入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'nuke');
  assertEqual([f.power.pendingArmHits[0].x, f.power.pendingArmHits[0].y, f.power.pendingArmHits[0].z].join(','), '6,4,5');
  f.power.pendingArmHits.length = 0;
  f.power.resolveDirty();
  assertEqual(f.power.pendingArmHits.length, 0, '再 resolve 不入队');
  f.power.toggleSwitch(4, 4, 5);   // 关
  assertEqual(f.power.pendingArmHits.length, 0, '断电不触发');
  f.power.toggleSwitch(4, 4, 5);   // 再开
  assertEqual(f.power.pendingArmHits.length, 1, '第二次上升沿再入队');
});

test('nuke 首次结算已通电：无记忆项只记状态、不点燃', () => {
  const f = makeFixture();
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_WIRE_NAMES.on));
  f.world.setBlock(6, 4, 5, f.registry.idOf('nuke'));
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.on));
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算不得触发核弹');
  f.power.toggleSwitch(4, 4, 5);   // 关
  f.power.pendingArmHits.length = 0;
  f.power.toggleSwitch(4, 4, 5);   // 开
  assertEqual(f.power.pendingArmHits.length, 1, '之后真变化才入队');
});

test('门 arm 末端：两格高平开门上下半共享同一记忆，整扇门只入队一次', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const sw = f.registry.idOf(POWER_SWITCH_NAMES.off);
  const doorId = f.registry.idOf('oak_door');
  f.world.setBlock(4, 4, 5, doorId, 0);   // 门底
  f.world.setBlock(4, 5, 5, doorId, 0);   // 门顶
  // 网络 A：wire (5,4,5) 邻门底 + 开关 (5,4,4)
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, wire);
  f.floor(5, 4, 4); f.world.setBlock(5, 4, 4, sw);
  // 网络 B：wire (4,5,6) 邻门顶 + 开关 (5,5,6)
  f.floor(4, 5, 6); f.world.setBlock(4, 5, 6, wire);
  f.floor(5, 5, 6); f.world.setBlock(5, 5, 6, sw);
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算不触发');
  f.power.toggleSwitch(5, 4, 4);          // 开网络 A
  assertEqual(f.power.pendingArmHits.length, 1, '上升沿入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'door');
  assertEqual([f.power.pendingArmHits[0].x, f.power.pendingArmHits[0].y, f.power.pendingArmHits[0].z].join(','), '4,4,5', '规范化到门最底格');
  f.power.pendingArmHits.length = 0;
  f.power.toggleSwitch(5, 5, 6);          // 开网络 B：同一扇门，不得重复入队
  assertEqual(f.power.pendingArmHits.length, 0, '同一扇门的另一半不得重复入队');
  f.power.toggleSwitch(5, 4, 4);          // 关 A → 记忆 false
  f.power.toggleSwitch(5, 4, 4);          // 再开
  assertEqual(f.power.pendingArmHits.length, 1, '断电再通电第二次触发');
});

test('矿车 arm 末端：通电上升沿入队一次；首次不触发；断电不触发；断电再通电第二次入队', () => {
  const carts = new Map([['6,4,5', 'minecart-1']]);
  const f = makeFixture({ getCartIdAt: (x, y, z) => carts.get(`${x},${y},${z}`) ?? null });
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_WIRE_NAMES.off));
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算不触发');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '上升沿入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'minecart');
  assertEqual(f.power.pendingArmHits[0].id, 'minecart-1');
  f.power.pendingArmHits.length = 0;
  f.power.resolveDirty();
  assertEqual(f.power.pendingArmHits.length, 0, '再 resolve 不入队');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 0, '断电不触发');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '断电再通电第二次入队');
});

test('矿车：同一辆车邻两条通电引线只入队一次', () => {
  const carts = new Map([['5,4,5', 'minecart-1']]);
  const f = makeFixture({ getCartIdAt: (x, y, z) => carts.get(`${x},${y},${z}`) ?? null });
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  // L 形三格引线，车在 (5,4,5) 同时邻 (4,4,5) 与 (5,4,6)
  for (const [x, z] of [[4, 5], [4, 6], [5, 6]]) {
    f.floor(x, 4, z); f.world.setBlock(x, 4, z, wire);
  }
  f.floor(3, 4, 5); f.world.setBlock(3, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  f.power.toggleSwitch(3, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '同车邻多通电引线只排一次');
  assertEqual(f.power.pendingArmHits[0].id, 'minecart-1');
});

test('隔离：车仅贴开关不触发 / 隔两格的 nuke 不触发', () => {
  // ① 车贴开关但无引线
  const carts = new Map([['6,4,5', 'minecart-1']]);
  const f = makeFixture({ getCartIdAt: (x, y, z) => carts.get(`${x},${y},${z}`) ?? null });
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  f.power.toggleSwitch(5, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 0, '开关不直接驱车（只认六邻引线）');

  // ② 引线 (5,4,5) + 开关 (4,4,5)，nuke 在 (7,4,5)（隔两格）；另在 (5,4,6) 放一扇门作正对照
  const f2 = makeFixture();
  f2.floor(5, 4, 5); f2.world.setBlock(5, 4, 5, f2.registry.idOf(POWER_WIRE_NAMES.off));
  f2.floor(4, 4, 5); f2.world.setBlock(4, 4, 5, f2.registry.idOf(POWER_SWITCH_NAMES.off));
  f2.world.setBlock(7, 4, 5, f2.registry.idOf('nuke'));
  f2.world.setBlock(5, 4, 6, f2.registry.idOf('oak_door'), 0);   // 南邻 = 六邻，门作为正对照
  f2.power.scanColumnInputs(f2.column);
  f2.power.toggleSwitch(4, 4, 5);
  assertEqual(f2.power.pendingArmHits.length, 1, '只入队六邻的门，隔两格的 nuke 不入队');
  assertEqual(f2.power.pendingArmHits[0].kind, 'door');

  // ③ 无引线的 nuke 也不触发（且它与引线 (5,4,5) 隔两格）
  assertEqual(f2.power.pendingArmHits.some((h) => h.kind === 'nuke'), false, '隔两格的 nuke 不触发');
});

test('门 arm 末端：同一网络内上下两截都通电时只入队一次（同网合并）', () => {
  const f = makeFixture();
  const doorId = f.registry.idOf('oak_door');
  f.world.setBlock(4, 4, 5, doorId, 0);
  f.world.setBlock(4, 5, 5, doorId, 0);
  const net = {
    wires: [], poweredWires: [], powered: true, switches: [],
    targets: [
      { x: 4, y: 4, z: 5, kind: 'arm', powered: true },
      { x: 4, y: 5, z: 5, kind: 'arm', powered: true },
    ],
    incomplete: false,
  };
  // 首次：只记记忆不触发
  f.power._applyArmHits(net, f.registry, new Set());
  assertEqual(f.power.pendingArmHits.length, 0, '首次不触发');
  // 断电写回 false
  f.power._applyArmHits({ ...net, powered: false, targets: net.targets.map((t) => ({ ...t, powered: false })) }, f.registry, new Set());
  // 再通电：同网两截只入队一次
  f.power._applyArmHits(net, f.registry, new Set());
  assertEqual(f.power.pendingArmHits.length, 1, '同一扇门只入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'door');
  assertEqual([f.power.pendingArmHits[0].x, f.power.pendingArmHits[0].y, f.power.pendingArmHits[0].z].join(','), '4,4,5', '归一到最底格');
});
