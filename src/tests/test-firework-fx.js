// src/tests/test-firework-fx.js — 烟花粒子池（Tier 1：纯函数 + 真实池，无 DOM）
//
// 判据选型（避开「数值全绿而画面是错的」）：
//   · 7 种花型都必须真的出粒子（缺一种不会有任何报错）；
//   · 容量关系式：单发粒子数 × 可能的并发 ≤ 容量（否则环形缓冲覆盖未熄灭的粒子）；
//   · 属性数必须 ≤7（WebGPU maxVertexBuffers=8，12 个属性会让整池零像素而判据全绿）；
//   · 空闲后必须隐藏 mesh（否则恒增 draw call 且干扰水面排序不变式）；
//   · 时间轴取模不得让粒子「复活」。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  FIREWORK_FX, FIREWORK_PIG, FIREWORK_PAIRS, FIREWORK_TYPES, fireworkParticleCount,
} from '../render/firework-fx-config.js';
import { FireworkFxRenderer } from '../render/firework-fx.js';
import { FIREWORK_ATTR, createFireworkGeometry } from '../render/firework-fx-material.js';
import { FIREWORK, FIREWORK_BLOCK_NAME } from '../voxel/firework-state.js';
// 系统 fixture（验尾迹按飞行距离逐格发射）
import { FireworkSystem } from '../core/firework-system.js';
import { WorldEditor } from '../core/world-editor.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';

/** 确定性随机源（LCG）—— 不用 Math.random，红线 2。 */
function lcg(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function makeRenderer() {
  const scene = { add() {}, remove() {} };
  return new FireworkFxRenderer({ scene, rand: lcg(7) });
}

/**
 * 最小烟花系统 fixture（验「尾迹按飞行距离逐格发射」）。
 * 复用 test-firework-system.js 的构造口径；这里只要 world + editor + 回调。
 */
function makeSystem() {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const trails = [];
  const system = new FireworkSystem({
    world, registry, editor,
    onTrail: (x, y, z, life) => trails.push([x, y, z, life]),
    onBurst: () => {},
    rand: () => 0,   // 高度恒取下界 ⇒ 可预测
  });
  return { world, registry, editor, system, trails, fw: registry.idOf(FIREWORK_BLOCK_NAME) };
}

function place(f, x, y, z) { f.world.setBlock(x, y, z, f.fw, 0); }

test('7 种花型与权重逐项对齐上游例子', () => {
  assertEqual(FIREWORK_TYPES.length, 7);
  const names = FIREWORK_TYPES.map((t) => t[0]).sort().join(',');
  assertEqual(names, 'chrysanthemum,crackle,double,palm,peony,ring,willow');
  // 权重必须真的不同（否则「权重」是摆设）
  const weights = new Set(FIREWORK_TYPES.map((t) => t[1]));
  assertTrue(weights.size > 1, '权重必须有区分');
});

test('颜料对 14 组、每组两段不同色', () => {
  assertEqual(FIREWORK_PAIRS.length, 14);
  for (const [a, b] of FIREWORK_PAIRS) {
    assertEqual(a.length, 3);
    assertEqual(b.length, 3);
    assertTrue(a.some((v, i) => v !== b[i]), '起始色与结束色必须不同（否则两段色形同虚设）');
  }
});

test('每种花型都真的出粒子（缺一种不会有任何报错）', () => {
  for (const [type] of FIREWORK_TYPES) {
    const r = makeRenderer();
    r.burst(0, 20, 0, type, FIREWORK_PAIRS[0]);
    assertTrue(r.spawnedCount > 0, `${type} 必须出粒子`);
    assertEqual(r.explosionCount, 1);
  }
});

test('各花型粒子数与 fireworkParticleCount 的上界一致（容量推导依据）', () => {
  for (const [type] of FIREWORK_TYPES) {
    const r = makeRenderer();
    r.burst(0, 20, 0, type, FIREWORK_PAIRS[0]);
    // 拖尾采样点会放大实际粒子数；上界函数是**主粒子 + splash + flash** 的和，
    // 实际数 = 主粒子 × 拖尾点数 + 其余。断言「实际 ≥ 上界」即可（下界关系）。
    assertTrue(r.spawnedCount >= fireworkParticleCount(type),
      `${type}: 实际 ${r.spawnedCount} 应 ≥ 上界 ${fireworkParticleCount(type)}`);
  }
});

test('容量关系式：单发粒子数 × 2 朵并发 ≤ 容量', () => {
  // 最长寿命（willow 3.4~4.3s）> 发射间隔 2.5s ⇒ 同时可能 2 朵在飞
  let worst = 0;
  for (const [type] of FIREWORK_TYPES) {
    const r = makeRenderer();
    r.burst(0, 20, 0, type, FIREWORK_PAIRS[0]);
    worst = Math.max(worst, r.spawnedCount);
  }
  assertTrue(worst * 2 <= FIREWORK_FX.capacity,
    `最坏单发 ${worst} × 2 = ${worst * 2} 超出容量 ${FIREWORK_FX.capacity}（会覆盖未熄灭的粒子）`);
});

test('逐实例属性必须 ≤7 个（+position = 8，WebGPU maxVertexBuffers）', () => {
  const names = Object.values(FIREWORK_ATTR);
  assertTrue(names.length <= 7,
    `${names.length} 个属性 + position = ${names.length + 1} > 8 ⇒ 管线创建失败、整池零像素而判据全绿`);
  assertEqual(names.length, 7, '当前打包为 7 个');
});

test('几何初始全部已死（出生延迟远在过去 + 寿命极小）', () => {
  const g = createFireworkGeometry(16);
  const sl = g.getAttribute(FIREWORK_ATTR.spawnLife);
  for (let i = 0; i < 16; i++) {
    assertEqual(sl.getX(i), -1e3, '初始出生延迟必须是 -1e3');
    // ⚠️ 断言 float32 存回来的值用 `Math.fround`：直接比 `1e-3` 恒假
    // （实测存回 0.0010000000474974513）—— 那会让这条断言变成「只看 X」的半截判据。
    assertEqual(sl.getY(i), Math.fround(1e-3), '初始寿命必须是 1e-3（float32 精度）');
  }
  assertEqual(g.instanceCount, 16);
});

test('burst 后 mesh 可见；空闲超过 idleSeconds 后隐藏', () => {
  const r = makeRenderer();
  assertEqual(r.mesh.visible, false, '初始不可见');
  r.burst(0, 20, 0, 'peony', FIREWORK_PAIRS[0]);
  assertEqual(r.mesh.visible, true, '发射后必须可见');
  r.update(0.1);
  assertEqual(r.mesh.visible, true, '仍在寿命内 → 保持可见');
  r.update(FIREWORK_FX.idleSeconds + 0.1);
  assertEqual(r.mesh.visible, false, '空闲后必须隐藏（draw call 回基线）');
});

test('时间轴取模不复活粒子：uTime 恒 < 周期', () => {
  const r = makeRenderer();
  r.burst(0, 20, 0, 'peony', FIREWORK_PAIRS[0]);
  for (let i = 0; i < 200; i++) r.update(5);   // 推进 1000s（越过 600s 周期）
  assertTrue(r.uniforms.uTime.value < 600, `uTime=${r.uniforms.uTime.value} 必须 < 周期 600`);
  assertTrue(r.uniforms.uTime.value >= 0, 'uTime 不得为负');
});

test('环形缓冲：超过容量后回绕（不越界写）', () => {
  const scene = { add() {}, remove() {} };
  const r = new FireworkFxRenderer({ scene, capacity: 64, rand: lcg(3) });
  r.burst(0, 20, 0, 'peony', FIREWORK_PAIRS[0]);   // 远多于 64 颗
  assertTrue(r.spawnedCount > 64);
  assertTrue(r._cursor >= 0 && r._cursor < 64, `cursor=${r._cursor} 必须回绕在容量内`);
});

test('trail：起飞尾迹出粒子且不计入爆炸数', () => {
  const r = makeRenderer();
  r.trail(0.5, 10, 0.5, 0.3);
  assertTrue(r.spawnedCount > 0, '尾迹必须出粒子');
  assertEqual(r.explosionCount, 0, '尾迹不是爆炸');
  assertEqual(r.mesh.visible, true);
});

test('worldScale 必须 >0 且把例子的米缩到格量级', () => {
  assertTrue(FIREWORK_FX.worldScale > 0);
  assertTrue(FIREWORK_FX.worldScale <= 1, '缩放系数必须 ≤1（例子的米比本仓的格大）');
  // 花团直径约 2 × 初速/drag ≈ 2 × (40×0.3)/2.2 ≈ 11 格 —— 玩家能看全一朵
  const radius = 40 * FIREWORK_FX.worldScale / 2.2;
  assertTrue(radius > 3 && radius < 25, `花团半径 ${radius.toFixed(1)} 格应在可看全的量级`);
});

test('idleSeconds 必须 ≥ 最长寿命（否则在飞的粒子被硬切）', () => {
  // willow 最长命 = 3.4 + 0.9 = 4.3s；crackle 的二次爆点延迟 0.8+0.9 = 1.7s + 寿命
  assertTrue(FIREWORK_FX.idleSeconds >= 4.3 * 1.2,
    `idleSeconds=${FIREWORK_FX.idleSeconds} 必须 ≥ 最长寿命的 1.2 倍`);
});

test('颜料表与上游例子逐值一致（抽查三种身份色）', () => {
  assertEqual(FIREWORK_PIG.vermilion.join(','), '1,0.3,0.16');
  assertEqual(FIREWORK_PIG.cerulean.join(','), '0.25,0.78,1');
  assertEqual(FIREWORK_PIG.WHITE.join(','), '1,0.97,0.92');
});

test('发射间隔与容量互相自洽（间隔来自 firework-state）', () => {
  assertEqual(FIREWORK.intervalSec, 2.5);
  assertTrue(FIREWORK_FX.capacity >= 4096, '容量必须够多朵并发');
});

// ---------------------------------------------------------------- 连续性（用户 2026-12-06 报告）
//
// ☠️ **判据是「相邻采样间距 ≤ 笔触宽度」，不是「粒子数 > 0」**：
// 旧实现撒 14 粒、间距 0.5 格、粒径 0.21 格 ⇒ 间距/粒径 = 2.38 ⇒ 画面上是一串散点
// （用户截图），而 spawnedCount / visible / draw call 判据**全部全绿**。

test('升空尾迹：相邻火花间距必须 ≤ 粒径的一半（否则尾迹断开成散点）', () => {
  // 间距 > 粒径 ⇒ 两粒之间必出空隙；取 ≤ 一半 ⇒ 保证重叠
  assertTrue(FIREWORK.trailSpacing <= FIREWORK.trailSize / 2,
    `间距 ${FIREWORK.trailSpacing} 必须 ≤ 粒径 ${FIREWORK.trailSize} 的一半`);
  assertTrue(FIREWORK.trailSize - FIREWORK.trailSpacing > 0, '相邻两粒必须有重叠');
});

test('升空尾迹：覆盖整条升空路径（不是只盖底部一小段）', () => {
  const f = makeSystem();
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  const needMs = FIREWORK.burstHeightMin / FIREWORK.ascentSpeed * 1000;
  f.system.update(needMs + 1, 0.016);
  // ☠️ **量实际发射**，不得由常量推导（旧版这条断言是恒真的：
  //   旧实现只撒 14 粒，但用 `trailSpacing × 14` 算出的「覆盖高度」照样通过）。
  const ys = f.trails.map((t) => t[1]);
  assertTrue(ys.length > 14, `单发尾迹粒子数 ${ys.length} 必须多于旧实现的 14`);
  const span = Math.max(...ys) - Math.min(...ys);
  // 尾迹必须从起飞格一路铺到爆炸高度附近（至少盖住 80% 的升空路径）
  assertTrue(span >= FIREWORK.burstHeightMin * 0.8,
    `尾迹实际跨度 ${span.toFixed(2)} 格，必须 ≥ 升空路径的 80%（${(FIREWORK.burstHeightMin * 0.8).toFixed(1)} 格）`);
});

test('升空尾迹：按飞行距离发射，与帧率无关（大 dt 也不漏格）', () => {
  const f = makeSystem();
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  // 用一次极大的 dt 推进到既定高度（模拟掉帧）
  const needMs = FIREWORK.burstHeightMin / FIREWORK.ascentSpeed * 1000;
  f.system.update(needMs + 1, 0.5);
  // 尾迹必须撒满整条路径：相邻两粒的 y 差恒为 trailSpacing（无漏格）
  const ys = f.trails.map((t) => t[1]).sort((a, b) => a - b);
  assertTrue(ys.length > 10, `尾迹粒子数 ${ys.length} 过少`);
  for (let i = 1; i < ys.length; i++) {
    const gap = ys[i] - ys[i - 1];
    assertTrue(gap <= FIREWORK.trailSpacing + 1e-6,
      `相邻尾迹火花间距 ${gap.toFixed(3)} 超过 ${FIREWORK.trailSpacing} ⇒ 漏格（尾迹断开）`);
  }
});

test('☠️ 整条尾迹共用一个寿命（逐粒随机会让存活集合不均匀 ⇒ 瞬时缺口）', () => {
  const f = makeSystem();
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  const needMs = FIREWORK.burstHeightMin / FIREWORK.ascentSpeed * 1000;
  f.system.update(needMs + 1, 0.016);
  const lives = f.trails.map((t) => t[3]);
  assertTrue(lives.length > 10, '必须真的撒出了尾迹');
  const distinct = new Set(lives.map((v) => v.toFixed(6)));
  assertEqual(distinct.size, 1,
    `同一发的尾迹必须共用一个寿命（实测 ${distinct.size} 种）—— 逐粒随机会让存活集合不均匀`);
});

test('不同发次的尾迹寿命不同（长度随机：一发长一发短）', () => {
  // ⚠️ 必须用**会变**的 rand：`rand: () => 0` 会让每发寿命恒等（实测过），
  //   那样这条断言恒真、失去判别力。
  let n = 0;
  const varying = () => { n++; return (n * 0.37) % 1; };
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const lives = [];
  const system = new FireworkSystem({
    world, registry, editor,
    onTrail: (x, y, z, life) => { if (lives[lives.length - 1] !== life) lives.push(life); },
    onBurst: () => {}, rand: varying,
  });
  world.setBlock(5, 4, 5, registry.idOf(FIREWORK_BLOCK_NAME), 0);
  system.toggle(5, 4, 5);
  // 推进足够久 ⇒ 多发（发射节拍 2.5s）
  for (let t = 0; t < 12000; t += 50) system.update(t, 0.016);
  assertTrue(system.launchCount >= 3, `必须发射多发（实测 ${system.launchCount}）`);
  const distinct = new Set(lives.map((v) => v.toFixed(6)));
  assertTrue(distinct.size >= 2, `各发尾迹寿命必须不同（实测 ${distinct.size} 种）`);
  for (const v of lives) {
    assertTrue(v >= FIREWORK.trailLifeMin && v <= FIREWORK.trailLifeMax, `寿命 ${v} 越界`);
  }
});

test('拖尾 streakDt：必须等于相邻采样点的实际时间差（着色器靠它算间距）', () => {
  const r = makeRenderer();
  r.burst(0, 20, 0, 'peony', FIREWORK_PAIRS[0]);
  const misc = r._geometry.getAttribute(FIREWORK_ATTR.misc);
  const spawnLife = r._geometry.getAttribute(FIREWORK_ATTR.spawnLife);
  const origin = r._geometry.getAttribute(FIREWORK_ATTR.origin);
  const vel = r._geometry.getAttribute(FIREWORK_ATTR.vel);
  // 按「出生点 + 初速」分组：同一条拖尾的采样点**初速完全相同**
  // （只按出生点分组会撞车：同一次爆炸的多个粒子共享出生点）。
  const groups = new Map();
  for (let i = 0; i < r.capacity; i++) {
    if (spawnLife.getY(i) <= 1e-3) continue;   // 未写过的槽位
    const dt = misc.getW(i);
    if (dt <= 0) continue;                      // 非拖尾粒子（splash / flash）
    const k = [origin.getX(i), origin.getY(i), origin.getZ(i),
      vel.getX(i), vel.getY(i), vel.getZ(i)].map((v) => v.toFixed(4)).join(',');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ spawn: spawnLife.getX(i), dt });
  }
  assertTrue(groups.size > 0, '必须有拖尾粒子');
  let checked = 0;
  for (const [, pts] of groups) {
    if (pts.length < 2) continue;
    pts.sort((a, b) => a.spawn - b.spawn);
    const actual = pts[1].spawn - pts[0].spawn;
    assertTrue(Math.abs(actual - pts[0].dt) < 1e-4,
      `streakDt=${pts[0].dt} 与实际采样间隔 ${actual} 不符 ⇒ 笔触宽度算错`);
    checked++;
    if (checked > 20) break;
  }
  assertTrue(checked > 0, '必须真的验到了拖尾');
});

test('非拖尾粒子 streakDt=0（不抬尺寸、不降浓度）', () => {
  const r = makeRenderer();
  r.trail(0.5, 10, 0.5, 0.3);   // 升空尾迹的一粒（寿命 0.3s）
  const misc = r._geometry.getAttribute(FIREWORK_ATTR.misc);
  assertEqual(misc.getW(0), 0, '尾迹火花不是拖尾 ⇒ streakDt 必须 0');
});

test('☠️ trail() 必须原样使用传入的寿命（不得在渲染层再随机）', () => {
  // 逐粒随机会让存活集合不均匀（实测最大空隙 1.0 格）⇒ 尾迹出现瞬时缺口。
  // 寿命的随机权威在 FireworkSystem（按火箭一次），渲染层只负责写。
  for (const life of [0.26, 0.39, 0.52]) {
    const r = makeRenderer();
    r.trail(0.5, 10, 0.5, life);
    const spawnLife = r._geometry.getAttribute(FIREWORK_ATTR.spawnLife);
    assertEqual(spawnLife.getY(0), Math.fround(life),
      `传入 ${life} 必须原样写入（实测 ${spawnLife.getY(0)}）`);
  }
  // 同一发撒多粒：寿命必须全部相同
  const r2 = makeRenderer();
  for (let i = 0; i < 12; i++) r2.trail(0.5, 10 + i * 0.1, 0.5, 0.4);
  const sl = r2._geometry.getAttribute(FIREWORK_ATTR.spawnLife);
  for (let i = 0; i < 12; i++) {
    assertEqual(sl.getY(i), Math.fround(0.4), `第 ${i} 粒寿命必须都是 0.4（不得各自随机）`);
  }
});

test('拖尾时长倍率 <1（用户裁定：尾巴短一些没关系）', () => {
  assertTrue(FIREWORK_FX.streakDurScale > 0 && FIREWORK_FX.streakDurScale < 1,
    `streakDurScale=${FIREWORK_FX.streakDurScale} 必须在 (0,1)`);
});

test('笔触不被抬得过粗：最坏拖尾的笔触 ≤ 1 格', () => {
  // 着色器抬到 间距×2.6；间距 = |v|×dt。若笔触 > 1 格会糊成粗棍（用户要的是「细而连续」）。
  const S = FIREWORK_FX.worldScale;
  const n = FIREWORK_FX.maxStreakSamples;
  const k = FIREWORK_FX.streakDurScale;
  const cases = [
    ['peony', 0.45, 40 * 0.8 * S], ['chrysanthemum', 0.95, 40 * 0.85 * S],
    ['willow', 2.1, 23 * 0.7 * S], ['palm', 1.5, 42 * 0.45 * S],
    ['ring', 0.5, 37 * 0.96 * S], ['double', 0.45, 43 * 0.85 * S],
    ['crackle', 0.45, 39 * 0.8 * S],
  ];
  for (const [type, dur, v] of cases) {
    const scaled = dur * k;
    const nn = Math.max(2, Math.min(n, Math.round(scaled / 0.015)));
    const stroke = v * (scaled / (nn - 1)) * 2.6;
    assertTrue(stroke <= 1.0, `${type} 笔触 ${stroke.toFixed(3)} 格 > 1 格 ⇒ 糊成粗棍`);
  }
});

test('容量：最坏单发 + 尾迹，两朵并发仍不超容量', () => {
  const r = makeRenderer();
  let worst = 0;
  for (const [type] of FIREWORK_TYPES) {
    const before = r.spawnedCount;
    r.burst(0, 20, 0, type, FIREWORK_PAIRS[0]);
    worst = Math.max(worst, r.spawnedCount - before);
  }
  const perRocket = Math.ceil(FIREWORK.burstHeightMax / FIREWORK.trailSpacing);
  assertTrue((worst + perRocket) * 2 <= FIREWORK_FX.capacity,
    `(最坏单发 ${worst} + 尾迹 ${perRocket}) × 2 = ${(worst + perRocket) * 2} 超出容量 ${FIREWORK_FX.capacity}`);
});
