// src/tests/test-turret-muzzle-fx.js — 炮塔枪口火光（Tier 1：常量 / 池生命周期 /）
//
// 2026-12-15：用户裁定「星芒火光」—— 复用士兵/手枪共用的 `createMuzzleFlashMaterial()`，
// 池实现复用 `SoldierMuzzleFx`（可选参数泛化），不另写 shader（红线 1）。
// Game.fireProjectile 的接线单测在 Task 2 追加。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import * as THREE from 'three';
import { TURRET, TURRET_MUZZLE_FX } from '../entities/turrets/turret-config.js';
import { CARBINE_FLASH_QUADS } from '../render/carbine-geometry.js';
import { SoldierMuzzleFx } from '../render/soldier-muzzle-fx.js';
import { Game } from '../core/game.js';

/** 炮塔池夹具：真实构造器 + 炮塔配置（不传 camera：火光在世界空间） */
function makeTurretPool() {
  const scene = new THREE.Scene();
  const fx = new SoldierMuzzleFx({
    scene, capacity: TURRET.maxTurrets, ...TURRET_MUZZLE_FX,
  });
  return { scene, fx };
}

/**
 * 独立期望：用真实 `PerspectiveCamera.project()` 投影炮口与炮口+0.5·direction 两点，
 * 取屏幕平面（NDC XY，y 向上）方向再转回世界。**不抄实现的切线公式** ——
 * 若测试与实现共用正射投影假设，公式写错时断言仍全绿（本轮 bug 的成因）。
 */
function expectedLongAxis(camera, position, direction) {
  const p = new THREE.Vector3(position[0], position[1], position[2]);
  const q = p.clone().addScaledVector(
    new THREE.Vector3(direction[0], direction[1], direction[2]), 0.5);
  const a = p.clone().project(camera);
  const b = q.clone().project(camera);
  // ⚠️ project() 返回 NDC（X 已乘 1/aspect）——换算回相机平面内等比例方向须乘回 aspect
  const dx = (b.x - a.x) * camera.aspect;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-9) return new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  return new THREE.Vector3(dx / len, dy / len, 0)
    .applyQuaternion(camera.quaternion).normalize();
}

// ---------- 常量（用户 2026-12-15 裁定） ----------

test('TURRET_MUZZLE_FX: 星芒 / 深度测试 / 无 blade（用户 2026-12-15 裁定）', () => {
  assertEqual(TURRET_MUZZLE_FX.depthTest, true, '炮口在炮管最前端 ⇒ 必须被炮管遮挡（同手枪实测口径）');
  assertEqual(TURRET_MUZZLE_FX.withBlades, false, '用户选星芒火光，不做炮口十字 blade');
  assertEqual(TURRET_MUZZLE_FX.renderOrder, 31, '与视图模型火光同档');
  assertTrue(TURRET_MUZZLE_FX.flashSize > 0.56, '须大于炮管截面宽 0.56 格（否则火光比炮口还小）');
  assertTrue(TURRET_MUZZLE_FX.flashSize > CARBINE_FLASH_QUADS.star[0], '须大于手枪口径的 0.24');
  // 2026-12-15 用户实玩反馈：「火光有点太小，是不是可以拉长一点，就好像枪口向前喷射的火光一样」
  assertTrue(TURRET_MUZZLE_FX.stretch > 1, '须沿炮管方向拉长（stretch > 1）');
  assertTrue(TURRET_MUZZLE_FX.flashSize * TURRET_MUZZLE_FX.stretch > 1.2, '拉长后总长须超过 1.2 格');
  assertTrue(TURRET_MUZZLE_FX.forwardShift > 0, '星芒中心沿炮管方向前移，焰尾向前延伸');
});

// ---------- 池：容量 / 结构 ----------

test('炮塔火光池: 容量 = TURRET.maxTurrets，每 slot 只有一片星芒', () => {
  const { fx } = makeTurretPool();
  assertEqual(fx.capacity, TURRET.maxTurrets);
  assertEqual(fx._slots.length, TURRET.maxTurrets);
  for (const slot of fx._slots) {
    assertEqual(slot.group.children.length, 1, 'withBlades:false ⇒ 只有星芒');
    assertEqual(slot.material.depthTest, true, '火光须被炮管遮挡');
    assertEqual(slot.group.children[0].renderOrder, TURRET_MUZZLE_FX.renderOrder);
    assertEqual(slot.group.children[0].geometry.parameters.width, TURRET_MUZZLE_FX.flashSize);
  }
});

test('炮塔火光池: 星芒沿 local +Y 拉长并前移（scale.y = stretch / position.y = forwardShift）', () => {
  const { fx } = makeTurretPool();
  const star = fx._slots[0].group.children[0];
  assertEqual(star.scale.x, 1);
  assertEqual(star.scale.y, TURRET_MUZZLE_FX.stretch);
  assertEqual(star.scale.z, 1);
  assertEqual(star.position.y, TURRET_MUZZLE_FX.forwardShift);
  assertEqual(star.geometry.parameters.width, TURRET_MUZZLE_FX.flashSize, '几何仍是正方形，拉长靠 scale');
});

test('炮塔火光池: 星芒长轴对齐炮管方向在屏幕上的透视投影，且仍朝相机', () => {
  const { fx } = makeTurretPool();
  const camera = new THREE.PerspectiveCamera(73, 16 / 9, 0.1, 300);
  camera.position.set(3, 5, 7);
  camera.quaternion.setFromEuler(new THREE.Euler(0.1, 0.2, 0, 'YXZ'));
  camera.updateMatrixWorld(true);
  const position = [0, 0, 0];
  const dir = [0.6, 0, 0.8];
  fx.fire(position, 1000, camera.quaternion, dir, camera.position);
  const slot = fx._slots[0];
  const expectWorld = expectedLongAxis(camera, position, dir);
  const yAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(slot.group.quaternion);
  assertTrue(yAxis.distanceTo(expectWorld) < 1e-6,
    `local +Y 须沿炮管在屏幕上的投影（期望 ${expectWorld.toArray()}，实际 ${yAxis.toArray()}）`);
  const zAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(slot.group.quaternion);
  const camZ = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
  assertTrue(zAxis.distanceTo(camZ) < 1e-6, 'quad 法线仍须指向相机（billboard 不被转歪）');
});

test('炮塔火光池: 炮口偏屏幕右侧且炮管平行视轴 → 长轴沿屏幕径向（不回退相机 up）', () => {
  const { fx } = makeTurretPool();
  const camera = new THREE.PerspectiveCamera(73, 16 / 9, 0.1, 300);
  camera.position.set(0, 0, 0);
  camera.updateMatrixWorld(true);
  const position = [6, -1, -12];
  const dir = [0, 0, -1];
  fx.fire(position, 1000, camera.quaternion, dir, camera.position);
  const slot = fx._slots[0];
  const expectWorld = expectedLongAxis(camera, position, dir);
  // 夹具闩门：该场景的期望方向须是斜向径向，否则与旧实现的「回退相机 up」无法区分
  assertTrue(Math.abs(expectWorld.x) > 0.5 && Math.abs(expectWorld.y) > 0.1,
    `夹具：期望长轴须是斜向径向（实际 ${expectWorld.toArray()}）`);
  const yAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(slot.group.quaternion);
  assertTrue(yAxis.distanceTo(expectWorld) < 1e-6,
    `炮管平行视轴时须指向屏幕消失点方向（期望 ${expectWorld.toArray()}，实际 ${yAxis.toArray()}）`);
});

test('炮塔火光池: 炮管正对相机时投影为零 → 回退相机朝向（无 NaN）', () => {
  const { fx } = makeTurretPool();
  const camera = new THREE.PerspectiveCamera(73, 16 / 9, 0.1, 300);
  camera.position.set(0, 0, 0);
  // identity：相机看 −Z；炮口在视轴上、炮管沿视轴 ⇒ 透视切线投影为零
  fx.fire([0, 0, -5], 1000, camera.quaternion, [0, 0, -1], camera.position);
  const slot = fx._slots[0];
  const yAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(slot.group.quaternion);
  assertTrue(yAxis.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-9, '回退到相机 up');
  assertTrue(Number.isFinite(slot.group.quaternion.x) && Number.isFinite(slot.group.quaternion.y)
    && Number.isFinite(slot.group.quaternion.z) && Number.isFinite(slot.group.quaternion.w));
});

test('炮塔火光池: 开火当场点亮并写满功率（同步取样，不等 update）', () => {
  const { fx } = makeTurretPool();
  const quat = new THREE.Quaternion(0.1, 0.2, 0.3, 0.9).normalize();
  fx.fire([3, 4, 5], 1000, quat);
  const slot = fx._slots[0];
  assertEqual(slot.group.position.toArray().join(','), '3,4,5');
  for (const [k, v] of Object.entries({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })) {
    assertTrue(Math.abs(slot.group.quaternion[k] - v) < 1e-9, `quaternion.${k} 须等于相机四元数`);
  }
  assertEqual(slot.group.visible, true, 'fire 当场可见，不等下一帧 update');
  assertEqual(slot.uniforms.uPower.value, 1, 'fire 当场写满功率');
  assertEqual(fx.activeCount(), 1);
});

test('炮塔火光池: 45ms 到期回收，空载全部隐藏', () => {
  const { fx } = makeTurretPool();
  assertTrue(fx.meshes.every((m) => !m.visible), '空载须全隐藏（20 个 group 常驻 scene）');
  fx.fire([0, 1, 0], 1000);
  assertTrue(fx.meshes.some((m) => m.visible), '开火后须提交渲染');
  fx.update(1060);
  assertEqual(fx.activeCount(), 0, '45ms 寿命到期须回收');
  assertTrue(fx.meshes.every((m) => !m.visible), '到期须回全隐藏基线');
});

test('炮塔火光池: 各发独立 uniform；20 发满池后 FIFO 绕回不越界', () => {
  const { fx } = makeTurretPool();
  for (let i = 0; i < TURRET.maxTurrets; i++) fx.fire([i, 1, 0], 1000 + i);
  assertEqual(fx.activeCount(), TURRET.maxTurrets, '满池 20 个火光同时活跃');
  fx.update(1000 + 10);
  const powers = fx._slots.map((s) => s.uniforms.uPower.value);
  assertTrue(new Set(powers).size > 1, '各发亮度须不同（各自时钟，共享 uniform 会同步亮灭）');
  fx.fire([99, 1, 0], 1100);
  assertEqual(fx.activeCount(), TURRET.maxTurrets, '第 21 发 FIFO 复用最旧 slot，不越界');
});

test('炮塔火光池: dispose 从 scene 摘干净', () => {
  const { scene, fx } = makeTurretPool();
  assertTrue(scene.children.length > 0);
  fx.dispose();
  assertEqual(scene.children.length, 0);
});

test('炮塔火光材质: 复用共用火光工厂（不另写 shader）', async () => {
  let text;
  if (typeof window === 'undefined') {
    const fs = await import('node:fs');
    text = fs.readFileSync(new URL('../render/soldier-muzzle-fx.js', import.meta.url), 'utf8');
  } else {
    text = await (await fetch(new URL('../render/soldier-muzzle-fx.js', import.meta.url))).text();
  }
  assertTrue(text.includes('createMuzzleFlashMaterial'), '须 import KV-9/士兵共用的火光工厂');
  assertFalse(text.includes('MeshBasicMaterial'), '不得另写一份火光材质');
});

// ---------- Game.fireProjectile 接线（原型壳，不构造 DOM/WebGPU） ----------

function makeGameShell() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(73, 16 / 9, 0.1, 300);
  camera.position.set(1, 2, 4);
  camera.quaternion.set(0.1, 0.2, 0.3, 0.9);
  camera.quaternion.normalize();
  camera.updateMatrixWorld(true);
  const fx = new SoldierMuzzleFx({ scene, capacity: TURRET.maxTurrets, ...TURRET_MUZZLE_FX });
  const spawned = [];
  const plays = [];
  const game = Object.create(Game.prototype);
  game._projectileSeq = 0;
  game.entities = { spawn: (e) => { spawned.push(e); return e; } };
  game.audioManager = { play: (id, vol) => plays.push([id, vol]) };
  game.camera = camera;
  game.turretMuzzleFx = fx;
  return { game, fx, spawned, plays, camera };
}

test('Game.fireProjectile: 开火同步点亮炮塔枪口火光（位置/时间/四元数同源，弹丸与音效照旧）', () => {
  const { game, fx, spawned, plays, camera } = makeGameShell();
  const pos = [3.5, 4.2, -1.25];
  const dir = [0.6, 0, 0.8];
  game.fireProjectile(pos, dir, 'turret-7', 5000);
  assertEqual(fx.activeCount(), 1, '开火即点亮');
  const slot = fx._slots.find((s) => s.active);
  assertEqual(slot.group.position.toArray().join(','), pos.join(','), '火光位置 = 传入的炮口');
  assertEqual(slot.uniforms.uPower.value, 1, 'fire 当场写满功率');
  assertEqual(slot.group.visible, true);
  // billboard 局部 +Z 仍指向相机；局部 +Y 对齐炮管方向在屏幕上的投影（拉长轴）
  const camZ = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
  const zAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(slot.group.quaternion);
  assertTrue(zAxis.distanceTo(camZ) < 1e-6, 'quad 法线仍须指向相机');
  const a = new THREE.Vector3(pos[0], pos[1], pos[2]).project(camera);
  const b = new THREE.Vector3(pos[0], pos[1], pos[2])
    .addScaledVector(new THREE.Vector3(dir[0], dir[1], dir[2]), 0.5).project(camera);
  assertTrue(Math.hypot((b.x - a.x) * camera.aspect, b.y - a.y) > 1e-4,
    '夹具：炮管方向在屏幕平面上的投影须非零');
  const expectY = expectedLongAxis(camera, pos, dir);
  const yAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(slot.group.quaternion);
  assertTrue(yAxis.distanceTo(expectY) < 1e-6, '局部 +Y 须对齐炮管在屏幕上的透视投影方向（拉长轴）');
  assertEqual(spawned.length, 1, '弹丸照旧 spawn');
  assertEqual(spawned[0].type, 'projectile');
  assertEqual(spawned[0].state.position, pos, '弹丸出生点与火光同源（同一 position）');
  assertEqual(spawned[0].state.direction, dir);
  assertEqual(plays.length, 1, '开火音效照旧');
  fx.update(5060);
  assertEqual(fx.activeCount(), 0, '45ms 后到期回收');
});

test('Game.fireProjectile: 不传 nowMs 时默认 performance.now()（onFire 仍传 3 参）', () => {
  const { game, fx } = makeGameShell();
  const before = performance.now();
  game.fireProjectile([0, 1, 0], [0, 0, 1], 'turret-8');
  assertEqual(fx.activeCount(), 1, '三参调用也须点亮');
  const slot = fx._slots.find((s) => s.active);
  assertTrue(Number.isFinite(slot.bornAt), 'bornAt 必须是有限数（NaN 时钟会让 update 永不过期）');
  assertTrue(slot.bornAt >= before - 1, 'bornAt 取 performance.now() 基准');
  assertTrue(Math.abs(slot.bornAt - performance.now()) < 1000);
});
