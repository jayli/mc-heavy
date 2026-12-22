// src/tests/test-nuke-fuse-flash.js — 核弹引信红闪叠加层（Tier 1：真实渲染器，无 DOM）
//
// 用户 2026-12-22 裁定：「核弹进入引爆阶段加一个倒计时标识，可以让核弹进行红色闪烁，
// 一秒闪烁一次，直到爆炸」，形式选**方块本体红色闪烁**。
//
// 判据选型（避开「数值全绿而画面是错的」）：
//   · 闪烁周期必须真的是 1Hz —— 钉 `flashOnAt` 在整秒边界的取值，而不是只看「有 visible」；
//   · 占空比 50%（半秒亮半秒暗），否则「一秒一次」会读成常亮或几乎不亮；
//   · 多槽：多个核弹各自独立相位（按各自点燃时刻，不是全局同相位）；
//   · 引信结束 / 方块被拆除 ⇒ 该槽立即隐藏（否则爆炸后空中留一个红方块）；
//   · 空闲全部 `visible=false`（draw call 回基线，同 block-crack / explosion-sprite 口径）；
//   · 叠加层只略放大（防 z-fighting 又不「浮在空气中」）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { NUKE_FUSE_FLASH, NukeFuseFlashOverlay } from '../render/nuke-fuse-flash.js';
import { NUKE } from '../voxel/nuke.js';

function makeOverlay() {
  const added = [];
  const removed = [];
  const scene = { add: (m) => added.push(m), remove: (m) => removed.push(m) };
  const o = new NukeFuseFlashOverlay({ scene });
  return { o, scene, added, removed };
}

// ---------------------------------------------------------------- 配置常量

test('NUKE_FUSE_FLASH: 周期 1s、占空比 50%（用户「一秒闪烁一次」）', () => {
  assertEqual(NUKE_FUSE_FLASH.periodMs, 1000, '周期必须是 1 秒');
  assertEqual(NUKE_FUSE_FLASH.dutyCycle, 0.5, '占空比 50%（半秒亮半秒暗）');
  assertTrue(Object.isFrozen(NUKE_FUSE_FLASH), '常量表必须冻结');
});

test('NUKE_FUSE_FLASH: 叠加只略放大（防 z-fighting，又不浮在空气中）', () => {
  assertTrue(NUKE_FUSE_FLASH.inflate > 1, '必须略大于 1，否则与方块表面共面 z-fighting');
  assertTrue(NUKE_FUSE_FLASH.inflate < 1.02,
    `放大不得过多（实得 ${NUKE_FUSE_FLASH.inflate}）—— 否则红壳明显浮在方块外`);
});

test('NUKE_FUSE_FLASH: 槽位数足够（多个核弹可同时引信）', () => {
  assertTrue(NUKE_FUSE_FLASH.maxActive >= 8,
    `槽位 ${NUKE_FUSE_FLASH.maxActive} 必须 ≥ 8（链式核弹 + 玩家连点）`);
});

// ---------------------------------------------------------------- 装配与空闲

test('装配: 全部槽位空闲时 visible=false（draw call 回基线）', () => {
  const { o, added } = makeOverlay();
  assertEqual(added.length, NUKE_FUSE_FLASH.maxActive, '每槽一个 mesh 入 scene');
  assertEqual(o.activeCount(), 0);
  for (const m of o.meshes()) assertEqual(m.visible, false, '空闲槽必须 visible=false');
});

test('装配: renderOrder = 3（与特效同档，不干扰水面绘制顺序）', () => {
  const { o } = makeOverlay();
  for (const m of o.meshes()) assertEqual(m.renderOrder, 3);
});

// ---------------------------------------------------------------- 1Hz 闪烁

test('sync: 单个引信核弹按 1Hz 闪烁，整秒边界亮、半秒处暗', () => {
  const { o } = makeOverlay();
  const T0 = 5000;
  // 一条引信：5000ms 点燃，10000ms 到期
  const fuses = [{ x: 3, y: 20, z: 4, litAt: T0, dueAt: T0 + NUKE.fuseMs }];
  const litAt = (t) => { o.sync(fuses, t); return o.meshes()[0].visible; };

  // 整秒起点亮（elapsed = 0, 1000, 2000, 3000, 4000）
  for (const k of [0, 1, 2, 3, 4]) {
    assertEqual(litAt(T0 + k * 1000), true, `elapsed=${k * 1000}ms 必须是亮的半周期起点`);
  }
  // 半秒处暗（elapsed = 500, 1500, 2500, 3500, 4500）
  for (const k of [0, 1, 2, 3, 4]) {
    assertEqual(litAt(T0 + k * 1000 + 500), false, `elapsed=${k * 1000 + 500}ms 必须是暗的半周期`);
  }
  // 亮半周期的末尾仍亮（499ms），暗半周期的末尾仍暗（999ms）
  assertEqual(litAt(T0 + 499), true, '499ms 仍在亮半周期内');
  assertEqual(litAt(T0 + 999), false, '999ms 仍在暗半周期内');
});

test('sync: 引信期内闪烁次数 = 5（5 秒引信 / 1 秒周期）', () => {
  const { o } = makeOverlay();
  const T0 = 1000;
  const fuses = [{ x: 0, y: 0, z: 0, litAt: T0, dueAt: T0 + NUKE.fuseMs }];
  // 逐 10ms 采样，数「暗→亮」的上升沿
  let prev = false;
  let rises = 0;
  for (let t = T0; t < T0 + NUKE.fuseMs; t += 10) {
    o.sync(fuses, t);
    const now = o.meshes()[0].visible;
    if (now && !prev) rises++;
    prev = now;
  }
  assertEqual(rises, 5, `5 秒引信必须闪 5 次（实得 ${rises}）`);
});

test('sync: 到期后该槽立即隐藏（爆炸后不得留红方块）', () => {
  const { o } = makeOverlay();
  const T0 = 1000;
  const due = T0 + NUKE.fuseMs;
  const fuses = [{ x: 1, y: 2, z: 3, litAt: T0, dueAt: due }];
  o.sync(fuses, due - 1);
  assertEqual(o.activeCount(), 1, '到期前一瞬仍活跃');
  // 到期帧：引信表里已没有它（NukeSystem 到期即 delete）
  o.sync([], due);
  assertEqual(o.activeCount(), 0, '到期后必须立即全部隐藏');
  for (const m of o.meshes()) assertEqual(m.visible, false);
});

test('sync: 引信中的方块被别人拆除 ⇒ 该槽隐藏（不留幽灵红壳）', () => {
  const { o } = makeOverlay();
  const fuses = [{ x: 5, y: 6, z: 7, litAt: 0, dueAt: NUKE.fuseMs }];
  o.sync(fuses, 100);
  assertEqual(o.activeCount(), 1);
  // 装配层只喂「仍是 nuke 的引信」⇒ 拆除后该条不再出现
  o.sync([], 200);
  assertEqual(o.activeCount(), 0);
});

// ---------------------------------------------------------------- 多槽独立相位

test('sync: 多个核弹各自独立相位（按各自点燃时刻，不是全局同相位）', () => {
  const { o } = makeOverlay();
  // A 在 0ms 点燃，B 在 500ms 点燃 ⇒ t=500 时 A 暗 B 亮
  const fuses = [
    { x: 0, y: 0, z: 0, litAt: 0, dueAt: NUKE.fuseMs },
    { x: 10, y: 0, z: 0, litAt: 500, dueAt: 500 + NUKE.fuseMs },
  ];
  o.sync(fuses, 500);
  assertEqual(o.activeCount(), 2, '两条引信各占一槽');
  const byPos = new Map();
  for (const m of o.meshes()) {
    if (!m.visible && m.userData.nukeKey === undefined) continue;
    byPos.set(m.userData.nukeKey, m.visible);
  }
  assertEqual(byPos.get('0,0,0'), false, 'A（elapsed 500ms）必须暗');
  assertEqual(byPos.get('10,0,0'), true, 'B（elapsed 0ms）必须亮');
});

test('sync: 同一格重复 sync 不占新槽（按坐标去重）', () => {
  const { o } = makeOverlay();
  const fuses = [{ x: 2, y: 3, z: 4, litAt: 0, dueAt: NUKE.fuseMs }];
  for (let t = 0; t < 2000; t += 100) o.sync(fuses, t);
  assertEqual(o.activeCount(), 1, '同一格必须始终只用一个槽');
});

test('sync: 槽位耗尽时不抛错（超出 maxActive 的引信只是没有红闪）', () => {
  const { o } = makeOverlay();
  const many = [];
  for (let i = 0; i < NUKE_FUSE_FLASH.maxActive + 5; i++) {
    many.push({ x: i * 2, y: 0, z: 0, litAt: 0, dueAt: NUKE.fuseMs });
  }
  o.sync(many, 0);
  assertEqual(o.activeCount(), NUKE_FUSE_FLASH.maxActive, '最多占满 maxActive 个槽');
});

// ---------------------------------------------------------------- 位置与清理

test('sync: 叠加 mesh 落在方块中心（角坐标 + 0.5）', () => {
  const { o } = makeOverlay();
  o.sync([{ x: 7, y: 20, z: -3, litAt: 0, dueAt: NUKE.fuseMs }], 0);
  const m = o.meshes().find((x) => x.visible);
  assertTrue(!!m, '必须有一个可见槽');
  assertEqual(m.position.x, 7.5);
  assertEqual(m.position.y, 20.5);
  assertEqual(m.position.z, -2.5);
});

test('reset: 清空全部槽位', () => {
  const { o } = makeOverlay();
  o.sync([{ x: 0, y: 0, z: 0, litAt: 0, dueAt: NUKE.fuseMs }], 0);
  assertEqual(o.activeCount(), 1);
  o.reset();
  assertEqual(o.activeCount(), 0);
  for (const m of o.meshes()) assertEqual(m.visible, false);
});

test('dispose: 从 scene 移除全部 mesh', () => {
  const { o, removed, added } = makeOverlay();
  o.dispose();
  assertEqual(removed.length, added.length, '每个入 scene 的 mesh 都必须被移除');
});
test('sync: 逐帧零分配（热路径硬约束）—— 稳定态下不新增对象', () => {
  // ☠️ 仓库热路径硬约束：每帧零分配。第一版用 `new Map()` + 逐条临时对象 +
  // 两次 `find` 闭包 ⇒ 每帧分配。改为「标未命中 → 线性找槽 → 清未命中」。
  //
  // 判据：稳定态（同一条引信连续 sync）下，`globalThis.Map` 与 `Array.prototype.find`
  // 都不得被调用 —— 它们是第一版分配的来源。用计数探针钉住，而不是只看「结果对不对」。
  const { o } = makeOverlay();
  const fuses = [{ x: 3, y: 20, z: 4, litAt: 0, dueAt: NUKE.fuseMs }];
  o.sync(fuses, 0);   // 首帧建槽（允许）

  const RealMap = globalThis.Map;
  const realFind = Array.prototype.find;
  let mapCalls = 0;
  let findCalls = 0;
  globalThis.Map = class extends RealMap { constructor(...a) { super(...a); mapCalls++; } };
  Array.prototype.find = function (...a) { findCalls++; return realFind.apply(this, a); };
  try {
    for (let t = 100; t < 3000; t += 100) o.sync(fuses, t);
    o.activeCount();
  } finally {
    globalThis.Map = RealMap;
    Array.prototype.find = realFind;
  }
  assertEqual(mapCalls, 0, `稳定态 sync 不得新建 Map（实得 ${mapCalls} 次）`);
  assertEqual(findCalls, 0, `稳定态 sync/activeCount 不得用 find 闭包（实得 ${findCalls} 次）`);
});

test('sync: 槽位耗尽时已有槽的相位仍被更新（不冻结在旧可见性）', () => {
  // 边界：槽位满 + 新引信进来。新引信静默跳过是对的，但**已有槽不得因此停止更新相位**
  // —— 否则它们会冻结在上一帧的可见性（常亮或常暗），1Hz 闪烁失效。
  const { o } = makeOverlay();
  const N = NUKE_FUSE_FLASH.maxActive;
  const many = [];
  for (let i = 0; i < N; i++) many.push({ x: i * 2, y: 0, z: 0, litAt: 0, dueAt: NUKE.fuseMs });
  o.sync(many, 0);
  assertEqual(o.activeCount(), N);
  assertEqual(o.meshes().filter((m) => m.visible).length, N, 'elapsed=0 全部亮');

  // 加一条超出容量的新引信，同时推进到暗半周期
  const next = many.concat([{ x: 999, y: 0, z: 0, litAt: 0, dueAt: NUKE.fuseMs }]);
  o.sync(next, 500);
  assertEqual(o.activeCount(), N, '槽位耗尽不得挤掉已有槽');
  assertEqual(o.meshes().filter((m) => m.visible).length, 0,
    '已有槽的相位必须仍被更新（elapsed=500 ⇒ 全部暗）');
});

test('sync: 槽位释放后可被新格复用，且位置正确', () => {
  const { o } = makeOverlay();
  o.sync([{ x: 1, y: 2, z: 3, litAt: 0, dueAt: NUKE.fuseMs }], 0);
  o.sync([], 100);
  assertEqual(o.activeCount(), 0);
  o.sync([{ x: 7, y: 8, z: 9, litAt: 100, dueAt: 100 + NUKE.fuseMs }], 100);
  const m = o.meshes().find((x) => x.visible);
  assertTrue(!!m, '必须有一个可见槽');
  assertEqual(m.position.x, 7.5, '复用槽必须移到新格（不得留在旧位置）');
  assertEqual(m.position.y, 8.5);
  assertEqual(m.position.z, 9.5);
});

test('meshes(): 返回构造期建好的同一数组（反射 pass 每帧调，不得逐帧分配）', () => {
  // ☠️ 反射 pass 每帧 `hidden.push(...meshes())`。第一版每次 `map` 新建 ⇒ 逐帧分配。
  // 与 `nukeFx.meshes`（构造期数组属性）同口径。
  const { o } = makeOverlay();
  const a = o.meshes();
  const b = o.meshes();
  assertTrue(a === b, 'meshes() 必须返回同一个数组（不得每次新建）');
  assertEqual(a.length, NUKE_FUSE_FLASH.maxActive);
  // sync 后仍是同一数组（槽位复用不换 mesh 对象）
  o.sync([{ x: 1, y: 2, z: 3, litAt: 0, dueAt: NUKE.fuseMs }], 0);
  assertTrue(o.meshes() === a, 'sync 后仍须是同一数组');
});
