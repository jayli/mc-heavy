// src/tests/test-nuke-system.js — NukeSystem：引信 / 分帧破坏 / 链式（Tier 1，Node 可跑）
//
// 判据选型（每条都针对「数值全绿而玩法是错的」）：
//   ① 重复 ignite **不重置**计时 —— 重置的话「连点两下就永远炸不了」；
//   ② 引信到期**不重验**方块 —— 与 TNT 同口径（引信期间被挖掉，到期仍引爆）；
//   ③ 分帧真的分帧 —— 0ms / 800ms / 2000ms 三快照必须单调递减且终帧删完；
//      游标一次提交完（或 `blastFront` 恒 1）会让三快照相等；
//   ④ 终帧 `t >= 1` 时把剩余**一次性提交** —— 否则分帧丢尾（少炸一块，静默）；
//   ⑤ `chained` 走 5 秒引信**不瞬间连环** —— 否则连锁核弹在同一帧全炸，没有过程感；
//   ⑥ `reset/dispose` 清空 —— 否则关卡切换后残留引信在新世界里幽灵引爆。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { WorldEditor } from '../core/world-editor.js';
import { NukeSystem } from '../core/nuke-system.js';
import { NUKE, NUKE_BLOCK_NAME, fuseTickSchedule, ellipsoidRadius } from '../voxel/nuke.js';

/**
 * 夹具：`fill` 铺满的 ready 列（默认 stone）+ WorldEditor（假 scheduler）+ NukeSystem。
 * `setBlocksCalls` 记录每次批量提交的大小，供「单帧只提交一次」断言。
 *
 * ⚠️ **列覆盖必须包含整个椭球**：中心 `[8,20,8]` + R=24 ⇒ x/z ∈ [-16, 32] ⇒
 * `cx,cz ∈ [-1, 2]` 共 16 列。少给列会让计数判据（39005）量到偏小的数（实测 5 列只有 29604）。
 */
function makeFixture({ fill = 'stone' } = {}) {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  for (let cx = -1; cx <= 2; cx++) {
    for (let cz = -1; cz <= 2; cz++) {
      const col = new ChunkColumn(cx, cz);
      col.state = 'ready';
      col.blocks.fill(registry.idOf(fill));
      world.add(col);
    }
  }
  const setBlocksCalls = [];
  const scheduler = { remeshSections() {}, enqueueLight() {} };
  const editor = new WorldEditor({ world, scheduler });
  const realSetBlocks = editor.setBlocks.bind(editor);
  editor.setBlocks = (changes) => {
    setBlocksCalls.push(changes.length);
    return realSetBlocks(changes);
  };
  const ticks = [];
  const detonations = [];
  const system = new NukeSystem({
    world, registry, editor,
    onTick: (x, y, z, progress) => ticks.push({ x, y, z, progress }),
    // ⚠️ **按生产接线**（Task 4 的 `Game` 就是这样接的）：到期 → `onDetonate` → `detonateNow`。
    // 不这样接的话 `update()` 到期后 `detonated` 恒 0（计数唯一落点在数据层 `detonateNow`）。
    onDetonate: (x, y, z, nowMs) => {
      detonations.push({ x, y, z, nowMs });
      system.detonateNow(x, y, z, nowMs);
    },
  });
  return {
    registry, world, editor, system, ticks, detonations, setBlocksCalls,
    nuke: registry.idOf(NUKE_BLOCK_NAME),
    stone: registry.idOf('stone'),
  };
}

/** 统计以 (cx,cy,cz) 为中心、半径 R 内仍是 stone 的格数。 */
function countStone(f, center, R = NUKE.radius) {
  const [cx, cy, cz] = center;
  let n = 0;
  for (let y = cy - Math.ceil(R * NUKE.downRatio); y <= cy + Math.ceil(R * NUKE.upRatio); y++) {
    for (let x = cx - R; x <= cx + R; x++) {
      for (let z = cz - R; z <= cz + R; z++) {
        if (ellipsoidRadius(x - cx, y - cy, z - cz) > 1) continue;
        if (f.world.getBlockId(x, y, z) === f.stone) n++;
      }
    }
  }
  return n;
}

// ---------------------------------------------------------------- ignite

test('ignite: 只接受 nuke 格；重复 ignite 不重置计时', () => {
  const f = makeFixture({ fill: 'air' });
  f.world.setBlock(5, 10, 5, f.nuke);
  assertEqual(f.system.ignite(5, 10, 5, 1000), true, 'nuke 格 → true');
  assertEqual(f.system.fuseCount(), 1);
  // 重复点燃：不重置计时
  assertEqual(f.system.ignite(5, 10, 5, 4000), false, '已在引信中 → false');
  assertEqual(f.system.fuseCount(), 1, '不得重复入表');
  // 计时未被重置：4000ms 时再点燃，若被重置则 dueAt = 9000
  f.system.update(5999);
  assertEqual(f.system.debugState().detonated, 0, '计时未重置 ⇒ 5999 时仍未引爆（重置则 dueAt=9000）');
  f.system.update(6000);
  assertEqual(f.system.debugState().detonated, 1, '原计时到期（1000+5000）');
  // 非 nuke 格
  assertEqual(f.system.ignite(6, 10, 5, 6000), false, '空气格 → false');
  f.world.setBlock(7, 10, 5, f.stone);
  assertEqual(f.system.ignite(7, 10, 5, 6000), false, 'stone 格 → false');
  assertEqual(f.system.fuseCount(), 0);
});

test('update: 5 秒前不引爆、到点引爆并移出引信表', () => {
  const f = makeFixture({ fill: 'air' });
  f.world.setBlock(5, 10, 5, f.nuke);
  f.system.ignite(5, 10, 5, 1000);
  f.system.update(1000 + 4999);
  assertEqual(f.system.debugState().detonated, 0, '4999ms 时不得引爆');
  assertEqual(f.detonations.length, 0);
  assertEqual(f.system.fuseCount(), 1, '仍在引信表');
  f.system.update(1000 + 5000);
  assertEqual(f.detonations.length, 1, '到点必须引爆一次');
  assertEqual(f.detonations[0].nowMs, 6000);
  assertEqual(f.system.debugState().detonated, 1);
  assertEqual(f.system.fuseCount(), 0, '引爆后移出引信表');
});

test('onTick: 按 fuseTickSchedule 回调（14 次到 5000ms 前）', () => {
  const f = makeFixture({ fill: 'air' });
  f.world.setBlock(5, 10, 5, f.nuke);
  const T0 = 1000;
  f.system.ignite(5, 10, 5, T0);
  const want = fuseTickSchedule(NUKE.fuseMs);
  // 逐毫秒步进太慢；按「每个 tick 时刻之后 1ms」驱动，保证每个 tick 都被 update 扫到
  const seen = [];
  for (const t of want) {
    f.system.update(T0 + t + 1);
    const last = f.ticks[f.ticks.length - 1];
    if (last && seen[seen.length - 1] !== last) seen.push(last);
  }
  assertEqual(f.ticks.length, want.length, `tick 次数应 = ${want.length}（实得 ${f.ticks.length}）`);
  // progress 严格递增、落在 [0,1]
  let prev = -1;
  for (const tk of f.ticks) {
    assertTrue(tk.progress > prev, `progress 必须严格递增（${prev} → ${tk.progress}）`);
    assertTrue(tk.progress >= 0 && tk.progress <= 1, `progress 越界 ${tk.progress}`);
    prev = tk.progress;
  }
  assertEqual(f.ticks[0].progress, 0, '首响 progress = 0');
});

// ---------------------------------------------------------------- detonateNow

test('detonateNow: 核弹自身被清空 + 登记 blast（cells>0）', () => {
  const f = makeFixture({ fill: 'stone' });
  f.world.setBlock(8, 20, 8, f.nuke);
  const res = f.system.detonateNow(8, 20, 8, 1000);
  assertEqual(f.world.getBlockId(8, 20, 8), 0, '核弹自身必须被清空');
  assertTrue(res.cells.length > 0, '必须收集到可破坏格');
  assertEqual(res.chained.length, 0, '本例无链式核弹');
  assertEqual(f.system.activeBlastCount(), 1, '必须登记一个进行中的 blast');
  assertEqual(f.system.debugState().detonated, 1);
  assertEqual(f.system.debugState().cellsRemaining, res.cells.length);
});

// ---------------------------------------------------------------- 分帧破坏

test('分帧破坏: 0ms 不提交、800ms 部分、2000ms 后删完（单调递减）', () => {
  const f = makeFixture({ fill: 'stone' });
  const center = [8, 20, 8];
  f.world.setBlock(8, 20, 8, f.nuke);
  // 放一个 water + 一个 bedrock 作为「保留」对照
  f.world.setBlock(9, 20, 8, f.registry.idOf('water'));
  f.world.setBlock(10, 20, 8, f.registry.idOf('bedrock'));

  const total = countStone(f, center);
  // 39005（满石头 R=24 的解析体积，与设计稿实测同口径）− 3 格（nuke/water/bedrock 各占一格）
  assertEqual(total, 39002, `满石头 R=24 减去 3 个特殊格应恰为 39002（实得 ${total}）`);

  const T0 = 1000;
  f.system.detonateNow(8, 20, 8, T0);
  // 0ms：front = 0 ⇒ 不提交（cells 里 r=0 的格不存在：中心格已清空且 r=0 的唯一格就是它）
  f.system.update(T0);
  assertEqual(f.setBlocksCalls.length, 0, 't=0 不得提交任何格');
  assertEqual(countStone(f, center), total, 't=0 世界不变');

  // 800ms：front = blastFront(0.5) = 0.75 ⇒ 部分提交
  f.system.update(T0 + 800);
  const mid = countStone(f, center);
  assertTrue(mid < total, `800ms 必须已删掉一部分（${total} → ${mid}）`);
  assertTrue(mid > 0, `800ms 不得删完（实得 ${mid}）`);

  // 2000ms：超过 blastDurationMs ⇒ 全部删完
  f.system.update(T0 + 2000);
  assertEqual(countStone(f, center), 0, '2000ms 后半径内必须全是空气');
  assertEqual(f.system.activeBlastCount(), 0, 'blast 必须已移除');

  // 水与基岩保留
  assertEqual(f.world.getBlockId(9, 20, 8), f.registry.idOf('water'), '水必须保留');
  assertEqual(f.world.getBlockId(10, 20, 8), f.registry.idOf('bedrock'), '基岩必须保留');
});

test('分帧破坏: 终帧 t>=1 时把剩余一次性提交（不丢）', () => {
  const f = makeFixture({ fill: 'stone' });
  const center = [8, 20, 8];
  f.world.setBlock(8, 20, 8, f.nuke);
  const total = countStone(f, center);
  const T0 = 1000;
  const res = f.system.detonateNow(8, 20, 8, T0);
  // 直接跳到结束之后：一次提交全部剩余
  f.system.update(T0 + NUKE.blastDurationMs + 1);
  assertEqual(f.setBlocksCalls.length, 1, '终帧只提交一次 setBlocks');
  assertEqual(f.setBlocksCalls[0], res.cells.length, '终帧必须提交全部剩余格（不丢）');
  assertEqual(countStone(f, center), 0, '半径内全部空气');
  assertEqual(f.system.activeBlastCount(), 0);
  assertEqual(total > 0, true);
});

test('分帧破坏: 每帧只提交一次 setBlocks（不逐格调 setBlock）', () => {
  const f = makeFixture({ fill: 'stone' });
  f.world.setBlock(8, 20, 8, f.nuke);
  const T0 = 1000;
  f.system.detonateNow(8, 20, 8, T0);
  // 60fps 跑满 blastDurationMs
  for (let t = 0; t <= NUKE.blastDurationMs + 50; t += 1000 / 60) {
    const before = f.setBlocksCalls.length;
    f.system.update(T0 + t);
    const added = f.setBlocksCalls.length - before;
    assertTrue(added <= 1, `单帧不得提交多次（t=${t.toFixed(1)} 提交了 ${added} 次）`);
  }
  assertEqual(countStone(f, [8, 20, 8]), 0, '跑满后必须删完');
});

// ---------------------------------------------------------------- 链式

test('链式: chained 里的核弹进引信表（5 秒后各自引爆）', () => {
  const f = makeFixture({ fill: 'air' });
  f.world.setBlock(8, 20, 8, f.nuke);
  f.world.setBlock(12, 20, 8, f.nuke);   // 半径内（距离 4）
  const T0 = 1000;
  const res = f.system.detonateNow(8, 20, 8, T0);
  assertEqual(res.chained.length, 1, '第二个核弹必须进 chained');
  assertEqual(f.system.fuseCount(), 1, 'chained 的核弹必须进引信表');
  assertEqual(f.system.debugState().detonated, 1, '只有第一个已引爆');
  assertEqual(f.world.getBlockId(12, 20, 8), f.nuke, '第二个核弹此刻还在（走 5 秒引信，不瞬间连环）');
  // 5 秒后第二个引爆
  f.system.update(T0 + NUKE.fuseMs);
  assertEqual(f.system.debugState().detonated, 2, '第二个核弹到期引爆');
  // ⚠️ 回调只 1 次：第一发是直接调 `detonateNow`（不经 `update` 到期），故只有第二发走 `onDetonate`
  assertEqual(f.detonations.length, 1, 'onDetonate 只被第二发触发一次');
  assertDeepEqual([f.detonations[0].x, f.detonations[0].y, f.detonations[0].z], [12, 20, 8]);
});

test('☠️ 引信表遍历必须快照：回调内新增的 chained 不得在同一趟被处理', () => {
  // 实测：活迭代器（`for (const [k] of map)`）会把迭代期间**新增**的项也在同一趟访问到
  // ⇒ A 到期时 `onDetonate` → `detonateNow` → `ignite(chained)` 新建的 fuse 会被立刻扫一遍
  // （`elapsed = 0` ⇒ 它的首响 tick 在**刚创建的同一帧**发出）。
  // 快照后新增的 fuse 留到下一帧（`tickIndex` 从 0 起、elapsed 从真实起点算）。
  const f = makeFixture({ fill: 'air' });
  f.world.setBlock(8, 20, 8, f.nuke);
  f.world.setBlock(12, 20, 8, f.nuke);   // A 的 chained（距离 4）
  const T0 = 1000;
  f.system.ignite(8, 20, 8, T0);
  f.ticks.length = 0;
  // 一步跨到 A 到期：A 的 onDetonate 会点燃 chained 的 B
  f.system.update(T0 + NUKE.fuseMs);
  assertEqual(f.system.debugState().detonated, 1, 'A 已引爆');
  assertEqual(f.system.fuseCount(), 1, 'B 已进引信表');
  // B 的首响 tick 必须**不在这一帧**发出（快照 ⇒ 新增项留到下一帧）
  const bTicks = f.ticks.filter((t) => t.x === 12);
  assertEqual(bTicks.length, 0,
    `☠️ chained 核弹的首响不得在它被创建的同一帧发出（实得 ${bTicks.length} 次）`);
  // 下一帧（+1ms）B 才发首响
  f.system.update(T0 + NUKE.fuseMs + 1);
  const bTicks2 = f.ticks.filter((t) => t.x === 12);
  assertEqual(bTicks2.length, 1, '下一帧 B 才发首响');
  assertEqual(bTicks2[0].progress, 0, '首响 progress = 0');
  // B 仍走完整 5 秒引信（不得被提前引爆）
  assertEqual(f.system.fuseCount(), 1, 'B 仍在引信表');
  assertEqual(f.world.getBlockId(12, 20, 8), f.nuke, 'B 还没炸');
});

test('引信到期不重验方块: 引爆前把 nuke 格删成空气，到期仍触发 onDetonate', () => {
  const f = makeFixture({ fill: 'air' });
  f.world.setBlock(5, 10, 5, f.nuke);
  f.system.ignite(5, 10, 5, 1000);
  // 引信期间被挖掉
  f.editor.setBlock({ x: 5, y: 10, z: 5, id: 0 });
  assertEqual(f.world.getBlockId(5, 10, 5), 0);
  f.system.update(1000 + NUKE.fuseMs);
  assertEqual(f.detonations.length, 1, '到期仍必须触发 onDetonate（与 TNT 同口径）');
  assertEqual(f.system.debugState().detonated, 1);
});

// ---------------------------------------------------------------- 同帧多枚迸发（分帧收集）

/**
 * 多枚核弹**同帧**到期时，收集按 `NUKE.collectBudgetMs` 摊到后续帧。
 *
 * 判据选型：
 *   ① 同帧多枚到期不得在一帧内收集完（否则 32 枚同帧 = 74ms 主线程尖峰）；
 *   ② 但 `onDetonate`（特效/伤害/音效/链式）**仍全部同帧** —— 时序不得变；
 *   ③ 队列最终必须收敛（每帧至少收一枚）且不丢格（32 枚必须都炸完）。
 */
test('同帧多枚到期：收集按预算摊到多帧、但 onDetonate 全部同帧', () => {
  const f = makeFixture({ fill: 'stone' });
  // 4 枚核弹排成一条线，彼此在破坏半径内（都不在对方爆心）
  const spots = [[8, 20, 8], [12, 20, 8], [16, 20, 8], [20, 20, 8]];
  for (const [x, y, z] of spots) f.world.setBlock(x, y, z, f.nuke);
  const T0 = 1000;
  for (const [x, y, z] of spots) f.system.ignite(x, y, z, T0);
  // 把四枚的 dueAt 拨到同一时刻
  for (const fuse of f.system._fuses.values()) fuse.dueAt = T0 + 100;

  f.system.update(T0 + 100);
  // ① 引爆帧只收集了一部分（预算 2ms ⇒ 不可能 4 枚全部收完），其余进待收集队列
  assertEqual(f.detonations.length, 4, '☠️ onDetonate 必须全部同帧调（特效/伤害时序不得変）');
  const pendingAfterDet = f.system.debugState().pendingCollects;
  assertTrue(pendingAfterDet > 0,
    `☠️ 同帧多枚到期不得在一帧内把收集做完（否则 32 枚同帧 = 74ms 尖峰；实得剩 ${pendingAfterDet}）`);
  assertTrue(f.system.activeBlastCount() < 4, '引爆帧不得登记全部 4 个 blast');

  // ② 逐帧收（每帧至少一枚），队列最终必须收敛
  f.system.update(T0 + 100 + 16);
  assertTrue(f.system.debugState().pendingCollects < pendingAfterDet,
    '下一帧必须又收了一批（每帧至少一枚）');
  assertEqual(f.system.fuseCount(), 0, '☠️ 同帧到期的四枚不得变成 chained 重新进引信表');

  // ③ 收敛：多跑几帧后队列清空、4 个 blast 全部登记
  for (let i = 0; i < 10; i++) f.system.update(T0 + 200 + i * 16);
  assertEqual(f.system.debugState().pendingCollects, 0, '队列必须收敛（每帧至少一枚）');
  assertEqual(f.system.activeBlastCount(), 4, '四个 blast 全部登记');

  // ④ 不丢格：跑到结束全部删完
  f.system.update(T0 + 100 + NUKE.blastDurationMs + 100);
  assertEqual(f.system.activeBlastCount(), 0, '全部 blast 完成');
  for (const [x, y, z] of spots) {
    assertEqual(f.world.getBlockId(x, y, z), 0, `爆心 (${x},${y},${z}) 必须被删`);
  }
  assertEqual(countStone(f, [8, 20, 8]), 0, '第 1 个爆心的椭球内必须全空');
  assertEqual(countStone(f, [20, 20, 8]), 0, '最后一枚（最晚收集）的椭球内也必须全空');
});

test('单枚到期: 收集仍在引爆帧同步完成（不分帧）', () => {
  const f = makeFixture({ fill: 'stone' });
  f.world.setBlock(8, 20, 8, f.nuke);
  f.system.ignite(8, 20, 8, 1000);
  f.system.update(1000 + NUKE.fuseMs);
  assertEqual(f.system.debugState().pendingCollects, 0,
    '单枚必须当帧就收完（体验不得因分帧变差）');
  assertEqual(f.system.activeBlastCount(), 1, '当帧就登记了 blast');
});

// ---------------------------------------------------------------- reset / dispose

test('reset/dispose: 清空引信与 blast 表', () => {
  const f = makeFixture({ fill: 'stone' });
  f.world.setBlock(8, 20, 8, f.nuke);
  f.world.setBlock(12, 20, 8, f.nuke);
  f.system.ignite(12, 20, 8, 1000);
  f.system.detonateNow(8, 20, 8, 1000);
  assertEqual(f.system.fuseCount(), 1);
  assertEqual(f.system.activeBlastCount(), 1);

  f.system.reset();
  assertEqual(f.system.fuseCount(), 0, 'reset 清空引信表');
  assertEqual(f.system.activeBlastCount(), 0, 'reset 清空 blast 表');
  assertEqual(f.system.debugState().cellsRemaining, 0);
  assertEqual(f.system.debugState().detonated, 0, 'reset 清零计数');
  // reset 后再 update 不得再引爆
  f.system.update(1000 + NUKE.fuseMs + 10);
  assertEqual(f.detonations.length, 0, 'reset 后不得幽灵引爆');

  // dispose 同样清空
  f.system.ignite(12, 20, 8, 5000);
  f.system.dispose();
  assertEqual(f.system.fuseCount(), 0);
  assertEqual(f.system.activeBlastCount(), 0);
});
