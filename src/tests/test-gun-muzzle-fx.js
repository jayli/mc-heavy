// src/tests/test-gun-muzzle-fx.js — 手枪/加特林枪口特效（Tier 1：常量关系式 / 纯函数 / 池生命周期）
//
// 上游：`~/ttt/a/effect.html`（用户 2026-12-04 给的 Three.js FPS 机枪演示）的
// `emitSpark()` / `updateSparks()` / `shoot()` 三段。**数值逐项取自它**，
// 只有「每发颗数」按用户裁定减半（7~11 → 4~6，且不补弹道火星）。
//
// ⚠️ 本文件同时钉住 catalog 的枪口锚点与曳光起点的**派生关系** —— 那是「曳光与
// 火星同源」这条用户裁定的唯一实现口径（写第二份数就是红线 1）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import * as THREE from 'three';
import {
  GUN_MUZZLE_FX as FX,
  gunMuzzleSparkCount, gunMuzzleSparkSeeds, gunMuzzleSparkAdvance,
} from '../render/gun-muzzle-fx-config.js';
import { GunMuzzleFx } from '../render/gun-muzzle-fx.js';
import { WEAPONS, WEAPON_IDS } from '../player/weapons/weapon-catalog.js';

function assertClose(a, b, eps = 1e-9, msg = '') {
  if (!(Math.abs(a - b) <= eps)) throw new Error(`${msg ? msg + ': ' : ''}期望 ${b}±${eps}，实际 ${a}`);
}
/** 固定序列 RNG（可复现） */
function lcg(seed = 1) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}
/** 真实构造器夹具（相机 + 场景，rand 注入 ⇒ 可复现） */
function makeFx() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(73, 16 / 9, 0.1, 300);
  scene.add(camera);
  return { fx: new GunMuzzleFx({ scene, camera, rand: lcg(7) }), scene, camera };
}

// ---------- 常量：与上游 demo 对齐 ----------

test('gun muzzle fx: 火星轨迹参数 = demo 原值（重力 7 / 阻力 1.7 / 寿命 0.12+0.35）', () => {
  assertClose(FX.gravity, 7, 1e-12);
  assertClose(FX.drag, 1.7, 1e-12);
  assertClose(FX.lifeMin, 0.12, 1e-12);
  assertClose(FX.lifeRange, 0.35, 1e-12);
  // demo `(Math.random()-0.5)*5` ⇒ 半幅 2.5
  assertClose(FX.spread, 2.5, 1e-12);
  // demo `multiplyScalar(0.4 + Math.random()*0.9)`
  assertClose(FX.speedScaleMin, 0.4, 1e-12);
  assertClose(FX.speedScaleRange, 0.9, 1e-12);
  // demo shoot() 的枪口喷射初速 `worldDirection * 2`
  assertClose(FX.forwardSpeed, 2, 1e-12);
});

test('gun muzzle fx: 每发颗数 4~6（用户裁定减半，demo 原值 7~11）', () => {
  assertEqual(FX.countMin, 4);
  assertEqual(FX.countRange, 3);   // floor(4 + rand*3) ⇒ 4,5,6
  const rand = lcg(3);
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const n = gunMuzzleSparkCount(rand);
    assertTrue(n >= 4 && n <= 6, `颗数 ${n} 越界`);
    seen.add(n);
  }
  assertEqual(seen.size, 3, '三档都应出现（恒返回同一档说明 rand 没接上）');
  assertTrue(FX.countMin + FX.countRange - 1 < 7, '必须严格少于 demo 的下界 7');
});

test('gun muzzle fx: 颜色 = demo 比例 × HDR 增益（橙红，不是黄白）', () => {
  // demo sparkColors = (1.0, 0.25+rand*0.6, 0.02)
  assertClose(FX.color[0], 1.0, 1e-12);
  assertClose(FX.color[1], 0.25, 1e-12);
  assertClose(FX.color[2], 0.02, 1e-12);
  assertClose(FX.colorGreenRange, 0.6, 1e-12);
  assertTrue(FX.colorGain > 1, 'additive 在亮天空下需要 HDR 增益（本仓既有火花同口径）');
  assertTrue(FX.color[0] > FX.color[1] && FX.color[1] > FX.color[2], '必须 r>g>b（橙红身份）');
});

test('gun muzzle fx: 火光复用 KV-9 的寿命口径，尺寸/缩放取 demo', () => {
  assertClose(FX.flashLife, 0.045, 1e-12);
  assertClose(FX.flashSize, 0.24, 1e-12);
  // demo `0.85 + Math.random()*0.35`
  assertClose(FX.flashScaleMin, 0.85, 1e-12);
  assertClose(FX.flashScaleRange, 0.35, 1e-12);
  assertClose(FX.flashGain, 1.0, 1e-12);
});

// ---------- 池账（关系式，不是拍的数）----------

test('gun muzzle fx: 火星池容量 ≥ 理论并发（最快射速 0.07s × 最长命 0.47s × 6 颗）', () => {
  const maxLife = FX.lifeMin + FX.lifeRange;
  const maxCount = FX.countMin + FX.countRange - 1;
  const concurrent = Math.ceil(maxCount * maxLife / WEAPONS[WEAPON_IDS.MINIGUN].cooldown);
  assertTrue(FX.capacity >= concurrent, `容量 ${FX.capacity} < 理论并发 ${concurrent}`);
  assertTrue(FX.capacity >= concurrent * 2, '应留 ≥2 倍余量（本仓其余池同手法）');
});

test('gun muzzle fx: 火光池容量 ≥ 寿命/射速，且 renderOrder 排在曳光之后', () => {
  const concurrent = Math.ceil(FX.flashLife / WEAPONS[WEAPON_IDS.MINIGUN].cooldown);
  assertTrue(FX.flashCapacity >= concurrent);
  // 曳光是 2（水面顺序不变式），特效是 3
  assertEqual(FX.renderOrder, 3);
});

// ---------- 种子纯函数 ----------

test('gun muzzle fx: 种子数量/出生点/寿命/速度比都在 demo 口径内', () => {
  const rand = lcg(11);
  const pos = [3, 4, 5];
  const fwd = [0, 0, -1];
  const seeds = gunMuzzleSparkSeeds(pos, fwd, rand);
  const n = seeds.length;
  assertTrue(n >= FX.countMin && n <= FX.countMin + FX.countRange - 1, `颗数 ${n} 越界`);
  for (const s of seeds) {
    assertEqual(s.pos.join(','), '3,4,5', '出生点必须逐位等于枪口');
    assertTrue(s.life >= FX.lifeMin - 1e-9, `寿命 ${s.life} 低于下界`);
    assertTrue(s.life <= FX.lifeMin + FX.lifeRange + 1e-9, `寿命 ${s.life} 高于上界`);
    // demo：先 forward*2 再叠 ±2.5 散布，最后整体 ×(0.4~1.3)
    // ⇒ 速度模长上界 = (2 + √3·2.5) × 1.3
    const speed = Math.hypot(...s.vel);
    const upper = (FX.forwardSpeed + Math.sqrt(3) * FX.spread) * (FX.speedScaleMin + FX.speedScaleRange);
    assertTrue(speed <= upper + 1e-9, `速度 ${speed} 超上界 ${upper}`);
    assertTrue(speed > 0, '速度不得为 0（火星不会动）');
    assertTrue(s.width > 0, '半宽必须为正');
    // 颜色：r 恒 gain，g 在 [0.25,0.85]×gain，b 恒 0.02×gain
    assertClose(s.color[0], FX.color[0] * FX.colorGain, 1e-9);
    assertClose(s.color[2], FX.color[2] * FX.colorGain, 1e-9);
    assertTrue(s.color[1] >= FX.color[1] * FX.colorGain - 1e-9);
    assertTrue(s.color[1] <= (FX.color[1] + FX.colorGreenRange) * FX.colorGain + 1e-9);
  }
});

test('gun muzzle fx: 火星整体朝射向前冲（不是各向同性的定点星爆）', () => {
  const rand = lcg(23);
  const fwd = [0, 0, -1];
  let forwardSum = 0;
  let n = 0;
  for (let k = 0; k < 40; k++) {
    for (const s of gunMuzzleSparkSeeds([0, 0, 0], fwd, rand)) {
      forwardSum += s.vel[0] * fwd[0] + s.vel[1] * fwd[1] + s.vel[2] * fwd[2];
      n++;
    }
  }
  const avg = forwardSum / n;
  /**
   * ☠️ **阈不能写 `> 0`**（本轮负向验证实测逐出）：把 `forwardSpeed` 项摸掉后
   * 退化成各向同性星爆，四个种子下均值实测 **−0.1041 ~ +0.0911** —— `> 0` 是抛硬币。
   * 正确态四种子实测 **1.5684 ~ 1.7654**（理论上界 forwardSpeed×平均scale = 1.70）。
   * ⇒ 阈取 **1.0**：退化态落线下、正确态余量 ≥0.57。
   */
  assertTrue(avg > 1.0,
    `沿射向的平均分量 ${avg.toFixed(4)} ≤ 1.0 —— 方向分布反了或退化成星爆`);
});

test('gun muzzle fx: 射向改变时种子跟着转（forward 真的被消费）', () => {
  const a = gunMuzzleSparkSeeds([0, 0, 0], [0, 0, -1], lcg(5));
  const b = gunMuzzleSparkSeeds([0, 0, 0], [1, 0, 0], lcg(5));
  assertEqual(a.length, b.length);
  let same = 0;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i].vel[0] - b[i].vel[0]) < 1e-12
      && Math.abs(a[i].vel[2] - b[i].vel[2]) < 1e-12) same++;
  }
  assertTrue(same < a.length, '两个不同射向给出逐位相同的速度 ⇒ forward 没被消费');
});

test('gun muzzle fx: rand 注入 ⇒ 逐位可复现；count=0 返回空数组不产 NaN', () => {
  const a = gunMuzzleSparkSeeds([1, 2, 3], [0, 0, -1], lcg(42));
  const b = gunMuzzleSparkSeeds([1, 2, 3], [0, 0, -1], lcg(42));
  assertEqual(JSON.stringify(a), JSON.stringify(b));
  assertEqual(gunMuzzleSparkSeeds([0, 0, 0], [0, 0, -1], lcg(), { ...FX, countMin: 0, countRange: 1 }).length, 0);
});

// ---------- 积分纯函数（重力 + 阻力，demo updateSparks 逐字）----------

test('gun muzzle fx: 积分 —— 重力向下、阻力减速、位移按当前速度', () => {
  const p = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -4, age: 0, life: 0.4 };
  gunMuzzleSparkAdvance(p, 0.1);
  // ⚠️ 断言必须含**阻力对重力增量本身**的衰减：demo 同帧内先 `vy -= g*dt`
  // 再 `vel *= (1-dt*drag)` ⇒ vy = -g*dt*(1-dt*drag)，不是 -g*dt。
  assertClose(p.vy, -FX.gravity * 0.1 * (1 - 0.1 * FX.drag), 1e-12, '重力必须向下且同帧受阻力');
  assertTrue(p.vy < 0, '重力方向必须向下');
  assertClose(p.vz, -4 * (1 - 0.1 * FX.drag), 1e-12, '阻力必须按 (1 - dt*drag) 衰减');
  assertTrue(p.z < 0, '必须沿初速方向位移');
  assertClose(p.age, 0.1, 1e-12);
});

test('gun muzzle fx: 阻力真的存在（与无阻力对照必须不同）', () => {
  const a = { x: 0, y: 0, z: 0, vx: 3, vy: 0, vz: 0, age: 0, life: 1 };
  const b = { ...a };
  gunMuzzleSparkAdvance(a, 0.05);
  gunMuzzleSparkAdvance(b, 0.05, { ...FX, drag: 0 });
  assertTrue(Math.abs(a.vx - b.vx) > 1e-6,
    'drag 项被摘掉后轨迹不变 ⇒ 阻力没接上（demo 的火星是「喷出去就减速」）');
});

// ---------- 池生命周期 ----------

test('GunMuzzleFx: 空载全部隐藏（否则恒增 draw call 且干扰水面顺序）', () => {
  const { fx } = makeFx();
  assertEqual(fx.counts.flashes, 0);
  assertEqual(fx.counts.sparks, 0);
  for (const m of fx.meshes) assertEqual(m.visible, false, '空载须隐藏');
});

test('GunMuzzleFx: fire 当场点亮火光并写满功率（不等下一帧）', () => {
  const { fx } = makeFx();
  fx.fire([0.5, -0.5, -1.5], [10, 20, 8.5], [0, 0, -1], 1000);
  assertTrue(fx.counts.flashes > 0, '火光须活跃');
  assertTrue(fx.counts.sparks > 0, '火星须入池');
  // ⚠️ 不能写 `meshes.every(visible)` —— 池里只有被用到的 slot 可见，
  // 其余 slot 恒隐藏正是「空载不增 draw call」的要求（那样写是恒假判据）。
  assertTrue(fx.flashSlots[0].group.visible, '本发火光须提交渲染');
  assertTrue(fx.sparkMesh.visible, '火星须提交渲染');
  assertClose(fx.flashSlots[0].uniforms.uPower.value, FX.flashGain, 1e-12,
    '功率必须当场写满 —— 低帧率下等下一帧会一帧也不上屏');
});

test('GunMuzzleFx: 火光位置 = 传入的相机空间锚点（挂 camera 下，跟镜头转）', () => {
  const { fx, camera } = makeFx();
  fx.fire([0.525, -0.5631, -1.5133], [0, 0, 0], [0, 0, -1], 1000);
  const g = fx.flashSlots[0].group;
  assertEqual(g.parent, camera, '火光必须挂在 camera 下（世界冻结会在甩镜头时被留在原地）');
  assertClose(g.position.x, 0.525, 1e-12);
  assertClose(g.position.y, -0.5631, 1e-12);
  assertClose(g.position.z, -1.5133, 1e-12);
});

test('GunMuzzleFx: 火星出生点写进 GPU 属性，逐位等于世界枪口', () => {
  const { fx } = makeFx();
  fx.fire([0.5, -0.5, -1.5], [12.25, 20.5, 8.75], [0, 0, -1], 1000);
  const pos = fx.sparkGeo.getAttribute('aPos');
  let found = 0;
  for (let i = 0; i < FX.capacity; i++) {
    if (pos.getW(i) <= 0) continue;
    assertClose(pos.getX(i), 12.25, 1e-5);
    assertClose(pos.getY(i), 20.5, 1e-5);
    assertClose(pos.getZ(i), 8.75, 1e-5);
    found++;
  }
  assertTrue(found > 0, '一个火星都没写进 GPU 属性');
  assertEqual(found, fx.counts.sparks, '计数必须与真实写入数一致');
});

test('GunMuzzleFx: 寿命结束后回收并隐藏（火光 45ms / 火星 ≤470ms）', () => {
  const { fx } = makeFx();
  fx.fire([0.5, -0.5, -1.5], [0, 0, 0], [0, 0, -1], 1000);
  fx.update(1000 + 60, 0.06);
  assertEqual(fx.counts.flashes, 0, '火光到期须回收');
  for (let i = 0; i < 40; i++) fx.update(1000 + 60 + i * 20, 0.02);
  assertEqual(fx.counts.sparks, 0, '火星到期须回收');
  for (const m of fx.meshes) assertEqual(m.visible, false, '全部到期须隐藏');
});

test('GunMuzzleFx: 火星真的在动，且重力把 vy 拉低（位移方向不钉——散布允许向上）', () => {
  const { fx } = makeFx();
  fx.fire([0.5, -0.5, -1.5], [0, 0, 0], [0, 0, -1], 1000);
  const pos = fx.sparkGeo.getAttribute('aPos');
  const vel = fx.sparkGeo.getAttribute('aVel');
  const before = [];
  for (let i = 0; i < FX.capacity; i++) {
    if (pos.getW(i) > 0) before.push([i, pos.getX(i), pos.getY(i), pos.getZ(i), vel.getY(i)]);
  }
  assertTrue(before.length > 0);
  fx.update(1016, 0.016);
  let moved = 0;
  let vyDropped = 0;
  for (const [i, x, y, z, vy] of before) {
    if (pos.getW(i) <= 0) continue;
    if (Math.abs(pos.getX(i) - x) + Math.abs(pos.getY(i) - y) + Math.abs(pos.getZ(i) - z) > 1e-6) moved++;
    if (vel.getY(i) < vy) vyDropped++;
  }
  assertEqual(moved, before.length, '每颗都必须位移（不动 = 模拟没跑）');
  // ⚠️ 不能钉「每颗 y 都下降」：demo 的 ±2.5 散布允许初速向上，
  // 首帧向上飞是对的。重力的判据落在**速度分量逐颗变低**。
  assertEqual(vyDropped, before.length, '每颗的 vy 都必须被重力拉低');
});

test('GunMuzzleFx: clear() 同时归零计数与 GPU 属性（只清 life 会冻在最后一帧）', () => {
  const { fx } = makeFx();
  fx.fire([0.5, -0.5, -1.5], [1, 2, 3], [0, 0, -1], 1000);
  fx.update(1016, 0.016);
  fx.clear();
  assertEqual(fx.counts.flashes, 0);
  assertEqual(fx.counts.sparks, 0);
  const pos = fx.sparkGeo.getAttribute('aPos');
  const vel = fx.sparkGeo.getAttribute('aVel');
  for (let i = 0; i < FX.capacity; i++) {
    assertEqual(pos.getW(i), 0, `slot ${i} 的半宽未归零 ⇒ 仍可见`);
    assertEqual(vel.getW(i), 0, `slot ${i} 的淡出系数未归零`);
  }
  for (const m of fx.meshes) assertEqual(m.visible, false);
  // 清完再开一发必须照常工作（游标/计数没被清坏）
  fx.fire([0.5, -0.5, -1.5], [1, 2, 3], [0, 0, -1], 2000);
  assertTrue(fx.counts.sparks > 0, 'clear 后必须还能开火');
});

test('GunMuzzleFx: 池满 FIFO 绕回不越界（连发 300 次）', () => {
  const { fx } = makeFx();
  for (let i = 0; i < 300; i++) {
    fx.fire([0.5, -0.5, -1.5], [0, 0, -i * 0.1], [0, 0, -1], 1000 + i * 70);
    fx.update(1000 + i * 70, 0.07);
  }
  assertTrue(fx.counts.sparks <= FX.capacity, '活跃数不得超过容量');
  assertTrue(fx.counts.flashes <= FX.flashCapacity, '火光活跃数不得超过容量');
});

test('GunMuzzleFx: dispose 从 scene 与 camera 两侧摘干净', () => {
  const { fx, scene, camera } = makeFx();
  const sceneBefore = scene.children.length;
  const camBefore = camera.children.length;
  assertTrue(camBefore > 0, '火光应挂在 camera 下');
  fx.dispose();
  assertEqual(camera.children.length, 0, 'camera 下不得残留火光组');
  assertTrue(scene.children.length < sceneBefore, 'scene 下不得残留火星 mesh');
});

test('GunMuzzleFx: 火光必须开深度测试（被枪口遮挡，与火星同口径）', () => {
  const { fx } = makeFx();
  fx.fire([0.5, -0.5, -1.5], [10, 20, 8.5], [0, 0, -1], 1000);
  const slot = fx.flashSlots[0];
  /**
   * ☠️☠️ **用户 2026-12-04 实玩报告**：「火光盖住了枪口，应该在枪口的前面，
   * 枪口应该盖住火光，跟火星一样被枪口遮挡」。
   *
   * 根因：共用的 `createMuzzleFlashMaterial()` 写的是 `depthTest = false`
   *（KV-9 的**刻意**口径 —— 它的火光锚点在枪管后方 z=−0.72，需要盖在枪上），
   * 而手枪/加特林的锚点是**整把枪最前端** ⇒ 必须开深度测试才会被枪体遮住。
   * 火星材质本来就是 `depthTest = true`，所以它一直是对的。
   */
  assertEqual(slot.material.depthTest, true, '火光必须开深度测试（否则盖在枪口上）');
  assertEqual(slot.material.depthWrite, false, '自发光 quad 不写深度（不遮后面的火星）');
  // 火星同口径（对照：它一直是对的）
  assertEqual(fx.sparkMat.depthTest, true);
  assertEqual(fx.sparkMat.depthWrite, false);
});

test('共用火光工厂: 缺省 depthTest 仍为 false（KV-9 / 士兵零回归）', async () => {
  const { createMuzzleFlashMaterial } = await import('../render/muzzle-flash-material.js');
  // ☠️ 不能为了修手枪而改共用缺省：KV-9 的火光锚点在枪管**后方**（z=−0.72），
  // 开深度测试会让它被枪体吃掉 ⇒ 那是用户已验收的观感，不得回退。
  const d = createMuzzleFlashMaterial();
  assertEqual(d.material.depthTest, false, '缺省必须逐位不变');
  assertEqual(d.material.depthWrite, false);
  const on = createMuzzleFlashMaterial({ depthTest: true });
  assertEqual(on.material.depthTest, true, '显式传入时必须生效');
  // 两次调用各自独立（不能共享同一份材质实例）
  assertTrue(d.material !== on.material, '每次调用须返回独立材质');
  assertEqual(d.material.depthTest, false, '后一次调用不得污染前一次的缺省');
});

test('GunMuzzleFx: 火光材质复用共用工厂（不另写一份 shader）', async () => {
  let text;
  if (typeof window === 'undefined') {
    const fs = await import('node:fs');
    text = fs.readFileSync(new URL('../render/gun-muzzle-fx.js', import.meta.url), 'utf8');
  } else {
    text = await (await fetch(new URL('../render/gun-muzzle-fx.js', import.meta.url))).text();
  }
  assertTrue(text.includes('createMuzzleFlashMaterial'), '须 import KV-9/士兵共用的火光工厂');
  assertTrue(text.includes('createCarbineSparkMaterial'), '须复用既有火花 TSL（材质只有一份）');
});

// ---------- catalog：枪口锚点是唯一权威，曳光起点由它派生 ----------

test('weapon catalog: 手枪/加特林有实测枪口锚点，曳光起点由它派生（同源）', () => {
  for (const id of [WEAPON_IDS.PISTOL, WEAPON_IDS.MINIGUN]) {
    const w = WEAPONS[id];
    assertTrue(Array.isArray(w.muzzleAnchor), `${id} 缺 muzzleAnchor`);
    assertEqual(w.muzzleAnchor.length, 3);
    assertTrue(w.muzzleAnchor[2] < 0, `${id} 锚点 z 必须为负（相机朝 −Z，枪口在前方）`);
    // localStart 三分量逐位等于锚点（真实相机基 forward=(0,0,-1) ⇒ −forward·z = +z）
    assertEqual(w.localStart.join(','), w.muzzleAnchor.join(','),
      `${id} localStart 须逐位等于锚点（z 不取相反数 —— 取了会把起点放到相机后方）`);
    assertEqual(w.muzzleOffset.join(','), w.muzzleAnchor.join(','), `${id} muzzleOffset 须与锚点一致`);
    assertTrue(Object.isFrozen(w.muzzleAnchor), '锚点必须递归冻结');
  }
});

test('weapon catalog: 枪口锚点 = 实测值（手枪）/ 用户调定值与圆心的中点（加特林）', () => {
  // 手枪：真实 WeaponModelLoader._normalize + 真实 ViewWeapon（举枪走完）后，
  // 取枪管最前端面顶点质心。见设计稿 §2。
  const p = WEAPONS[WEAPON_IDS.PISTOL].muzzleAnchor;
  assertClose(p[0], 0.525, 1e-4); assertClose(p[1], -0.5631, 1e-4); assertClose(p[2], -1.5133, 1e-4);
  /**
   * ☠️☠️ **加特林 = 用户调定值与枪口圆心的中点**（用户 2026-12-04 第三轮）：
   * 「你调整完之后机枪的曳光位置视觉效果不太好，你把曳光位置调整为当前位置
   * 和加特林枪口圆心位置之间二分之一处」。
   *
   * 两个端点（都是已实测定下的量，不得重推）：
   *   · 用户第二轮调定值（= HEAD 的 localStart）`[0.5, −0.5, −1.8]`，屏幕 y 495.14
   *   · 六管环几何圆心（实测）`[0.478, −0.5508, −1.7242]`，屏幕 y 515.42
   * ⇒ 中点 `[0.489, −0.5254, −1.7621]`，屏幕 y **505.06**（正在两端中间）。
   *
   * 判据写成**中点关系式**而不是三个新字面量：将来任一端点重标时不会假红，
   * 而「退回某一端」与「算错中点」仍必红。
   */
  const USER_TUNED = [0.5, -0.5, -1.8];
  const BARREL_AXIS = [0.478, -0.5508, -1.7242];
  const m = WEAPONS[WEAPON_IDS.MINIGUN].muzzleAnchor;
  for (let k = 0; k < 3; k++) {
    assertClose(m[k], (USER_TUNED[k] + BARREL_AXIS[k]) / 2, 1e-9,
      `加特林锚点分量 ${k} 必须是两端点的中点`);
  }
  // 严格在两端点**之间**（不含端点）—— 退回任一端都必红
  assertTrue(m[1] < USER_TUNED[1] && m[1] > BARREL_AXIS[1],
    `锚点 y=${m[1]} 必须严格在 ${BARREL_AXIS[1]} 与 ${USER_TUNED[1]} 之间`);
  assertTrue(Math.abs(m[2]) < Math.abs(USER_TUNED[2]) && Math.abs(m[2]) > Math.abs(BARREL_AXIS[2]),
    `锚点 |z|=${Math.abs(m[2])} 必须严格在两端点之间`);
  // ☠️ 漏算 _normalize 的 1/maxDim 会得到 z≈−0.44 这一档（首轮实测踩到）
  assertTrue(Math.abs(p[2]) > 1, '手枪枪口 z 量级不对 —— 多半漏算了归一化系数');
  assertTrue(Math.abs(m[2]) > 1, '加特林枪口 z 量级不对');
});

test('weapon catalog: MAG7 / 剑 / KV-9 不受本轮影响（无锚点，字段逐位不变）', () => {
  assertFalse('muzzleAnchor' in WEAPONS[WEAPON_IDS.MAG7], 'MAG7 本轮不加枪口特效');
  assertFalse('muzzleAnchor' in WEAPONS[WEAPON_IDS.SWORD], '近战剑无枪口');
  assertFalse('muzzleAnchor' in WEAPONS[WEAPON_IDS.CARBINE], 'KV-9 有自己的火光与火星');
  assertEqual(WEAPONS[WEAPON_IDS.MAG7].localStart.join(','), '0.55,-0.4,-1.8');
  assertEqual(WEAPONS[WEAPON_IDS.CARBINE].localStart.join(','), '0.165,-0.169,1.01');
});