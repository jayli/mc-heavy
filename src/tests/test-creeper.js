// src/tests/test-creeper.js — 苦力怕（批次二 Task 5）
//
// 判据选型：引信/膨胀是**状态与几何**，屏幕像素零判别力（膨胀 12% 在静帧里看不出）。
// 故断言落在 fuse/swell 数值与实例矩阵 scale 上。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull, assertNull, assertFalse, AssertionError } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { EntityManager } from '../entities/entity-manager.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { CREEPER, CREEPER_TYPE, CREEPER_STEERING, CREEPER_AI } from '../entities/creeper/creeper-config.js';
import { creeperDefinition, CreeperService } from '../entities/creeper/creeper-system.js';
import { creeperAgentUpdate, creeperSteerIntent } from '../entities/creeper/creeper-agent.js';
import { CreeperRenderer } from '../render/creeper-renderer.js';
import { steerIntent } from '../entities/zombies/zombie-navigation.js';
import { ZOMBIE, ZOMBIE_STEERING } from '../entities/zombies/zombie-config.js';

/** 浮点比较 */
function assertClose(actual, expected, tol, message = '') {
  if (!(Math.abs(actual - expected) <= tol)) {
    throw new AssertionError(
      `${message ? message + ': ' : ''}Expected ~${expected} (±${tol}), got ${actual}`);
  }
}

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

function makeWorld() {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const Y = WORLD_MIN_Y + 8;
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) col.blocks[blockIndex(lx, Y, lz)] = reg.idOf('grass');
      }
      world.add(col);
    }
  }
  return { world, reg, floorY: Y + 1 };
}

function makeService() {
  const { world, reg, floorY } = makeWorld();
  const entities = new EntityManager();
  entities.registerType(CREEPER_TYPE, creeperDefinition);
  const svc = new CreeperService({ entities, world });
  return { svc, entities, world, reg, floorY };
}

test('苦力怕: 常量按上游标定', () => {
  assertEqual(CREEPER.width, 0.3);
  assertEqual(CREEPER.height, 1.6);
  assertEqual(CREEPER.health, 20);
  assertEqual(CREEPER.fuseSeconds, 1.5);       // 上游 30 tick @20Hz
  assertEqual(CREEPER.fuseTriggerDist, 2.6);
  assertEqual(CREEPER.swellScale, 0.12);
});

test('苦力怕: 靠近即起引信，fuse 单调增', () => {
  const { world, floorY } = makeWorld();
  let st = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: 0, swell: 0, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const near = [8.5, floorY, 9.5];   // 1 格 < 2.6
  for (let i = 0; i < 5; i++) {
    st = creeperAgentUpdate(st, 0.05, { world, nowMs: 1000 + i * 50, playerPosition: near });
  }
  assertTrue(st.fuse > 0, `靠近后 fuse 必须 > 0（实际 ${st.fuse}）`);
  assertTrue(st.fuse <= CREEPER.fuseSeconds, 'fuse 不得超过上限');
});

test('苦力怕: 离开距离后 fuse 递减（不是清零）', () => {
  const { world, floorY } = makeWorld();
  let st = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: 1.0, swell: 1.0 / CREEPER.fuseSeconds, exploded: false,
    flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const far = [8.5, floorY, 20.5];   // 12 格 > 2.6
  const next = creeperAgentUpdate(st, 0.05, { world, nowMs: 1000, playerPosition: far });
  assertTrue(next.fuse < st.fuse, '离开后 fuse 必须减');
  assertTrue(next.fuse > 0, '离开一拍不该直接清零（上游每 tick 减 2/30）');
});

test('苦力怕: swell = fuse / fuseSeconds ∈ [0,1]', () => {
  const { world, floorY } = makeWorld();
  let st = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: 0, swell: 0, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const near = [8.5, floorY, 9.0];
  for (let i = 0; i < 40; i++) {
    st = creeperAgentUpdate(st, 0.05, { world, nowMs: 1000 + i * 50, playerPosition: near });
    assertTrue(st.swell >= 0 && st.swell <= 1, `swell 必须在 [0,1]（实际 ${st.swell}）`);
    assertEqual(st.swell, Math.min(1, st.fuse / CREEPER.fuseSeconds));
  }
});

test('苦力怕: 引信期间站定不动（水平速度 0）', () => {
  const { world, floorY } = makeWorld();
  let st = {
    position: [8.5, floorY, 8.5], velocity: [1, 0, 1], yaw: 0, health: 20,
    fuse: 0.5, swell: 0.33, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const near = [8.5, floorY, 9.0];
  const next = creeperAgentUpdate(st, 0.05, { world, nowMs: 1000, playerPosition: near });
  const hsp = Math.hypot(next.velocity[0], next.velocity[2]);
  assertTrue(hsp < 1e-6, `引信期必须站定（实际水平速度 ${hsp}）`);
});

test('苦力怕: 引信满 ⇒ 置 exploded（由装配层执行爆炸）', () => {
  const { world, floorY } = makeWorld();
  let st = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: CREEPER.fuseSeconds - 0.01, swell: 0.99, exploded: false,
    flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const near = [8.5, floorY, 9.0];
  const next = creeperAgentUpdate(st, 0.05, { world, nowMs: 1000, playerPosition: near });
  assertEqual(next.exploded, true, '引信满必须置 exploded');
});

test('苦力怕: Service 消费 exploded ⇒ 回调爆炸 + 自身不留尸', () => {
  const { svc, floorY } = makeService();
  const calls = [];
  svc.onExplode = (pos) => calls.push(pos);
  const id = svc.spawn([8.5, floorY, 8.5]);
  assertNotNull(id);
  // 手动置满引信
  const e = svc.get(id);
  e.state = { ...e.state, fuse: CREEPER.fuseSeconds, exploded: true };
  svc.update(0.05, { playerPosition: [8.5, floorY, 9.0], nowMs: 1000 });
  assertEqual(calls.length, 1, '必须回调一次爆炸');
  assertEqual(svc.get(id), null, '自爆后自身不留尸（上游 e.kill = true）');
});

test('苦力怕: 可被伤害致死（走既有 damage 契约）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5]);
  const r = svc.damage(id, 25, 1000);
  assertEqual(r.dead, true);
});

test('苦力怕: 临时实体不写盘（红线 2）', () => {
  assertEqual(creeperDefinition.serialize(), null);
  assertEqual(creeperDefinition.deserialize(), null);
});

// ---------------------------------------------------------------------------
// 生成入口 Epic（2026-11-30）：上限 20 / 受击反馈
// ---------------------------------------------------------------------------

test('苦力怕: 存活上限 20（用户 2026-11-30 裁定，与丧尸 maxActive 同口径）', () => {
  assertEqual(CREEPER.maxAlive, 20);
});

test('苦力怕: 连续 spawn 到 20 只成功，第 21 只被拒', () => {
  const { svc, floorY } = makeService();
  let ok = 0;
  // 落点互不相同（同格会被 EntityManager 的 id 规则拒）；跨 3×3 列 = 48×48 格足够
  for (let i = 0; i < CREEPER.maxAlive; i++) {
    const x = -8.5 + (i % 8) * 2;
    const z = -8.5 + Math.floor(i / 8) * 2;
    if (svc.spawn([x, floorY, z]) !== null) ok++;
  }
  assertEqual(ok, CREEPER.maxAlive, `必须能刷满 ${CREEPER.maxAlive} 只`);
  assertEqual(svc.count(), CREEPER.maxAlive);
  assertEqual(svc.spawn([12.5, floorY, 12.5]), null, '满额后必须返回 null');
});

test('苦力怕: 未死受击 ⇒ 置红闪窗口（任何伤害路径）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5]);
  const before = svc.get(id).state;
  assertEqual(before.flashedUntil, 0, '前置：出生时不在红闪中');
  const r = svc.damage(id, 5, 1000);
  assertEqual(r.dead, false, '5 < 20 血，不该死');
  const after = svc.get(id).state;
  assertEqual(after.flashedUntil, 1000 + CREEPER.flashMs, '红闪窗口 = now + flashMs');
  assertEqual(after.health, 15);
});

test('苦力怕: 无敌帧 —— 红闪窗口内的第二次伤害不扣血', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5]);
  svc.damage(id, 5, 1000);
  const r2 = svc.damage(id, 5, 1000 + CREEPER.flashMs - 1);
  assertEqual(r2.health, 15, '窗口内不扣血（与丧尸/被动生物同口径）');
  const r3 = svc.damage(id, 5, 1000 + CREEPER.flashMs);
  assertEqual(r3.health, 10, '窗口结束后照常扣血');
});

test('苦力怕: 击退是位置位移（不写 velocity —— 否则下一步被 agent 覆写）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5]);
  const p0 = [...svc.get(id).state.position];
  const v0 = [...svc.get(id).state.velocity];
  assertEqual(svc.knockback(id, 0.9, 0), true);
  const st = svc.get(id).state;
  assertTrue(Math.abs(st.position[0] - (p0[0] + 0.9)) < 1e-9, 'x 必须位移 0.9 格');
  assertEqual(st.position[1], p0[1], '击退不改 y');
  assertEqual(st.position[2], p0[2], 'z 不变（纯 x 方向推）');
  assertEqual(st.velocity[0], v0[0], 'velocity 不得被写（水平 velocity 是 AI 意图）');
});

test('苦力怕: 致死立即 despawn 不留尸（deadLingerSeconds = 0）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5]);
  const r = svc.damage(id, 1e9, 1000);
  assertEqual(r.dead, true);
  assertEqual(svc.get(id), null, '致死即回收（与丧尸同口径，不同于被动生物的留尸）');
  assertEqual(svc.count(), 0, 'slot 必须归还，否则满额后不再刷');
});
// ---------------------------------------------------------------------------
// 上台阶视觉缓动（v3.61，用户 2026-11-30：「苦力怕上台阶也是瞬移的」）
//
// 与被动生物/丧尸 v2.39 同一根因、同一修法：物理瞬时，只滞后**渲染 y**。
// 判据落在实例矩阵（只断言内部量时「算对了但没写进矩阵」仍全绿）。
// ---------------------------------------------------------------------------

function makeLiftFixture() {
  const { svc, entities, world, reg, floorY } = makeService();
  const renderer = new CreeperRenderer({ scene: new THREE.Scene() });
  // ☠️ **必须按 Game 的装配方式接上 `onKnockback`**（`game.js` 的 `new CreeperService({…})`
  //    里那个注入钩子）—— 不接的话 `svc.knockback()` 只改权威位置、渲染层收不到通知，
  //    判据就是在测「没接线的状态」而非「缓动对不对」。
  // ⚠️ 闭包延迟取值（与 Game 装配同一手法）：renderer 在本行之后才创建。
  const wired = { svc: null, renderer };
  wired.svc = new CreeperService({
    entities, world,
    onKnockback: (id, dx, dz) => wired.renderer.noteKnockback(id, dx, dz),
  });
  return { svc: wired.svc, entities, world, reg, floorY, renderer };
}

function creeperMatrixY(renderer, id) {
  const m = new THREE.Matrix4();
  renderer.meshes.body.getMatrixAt(renderer.slotOf(id), m);
  return m.elements[13];
}

test('苦力怕渲染: 上台阶那一帧渲染 y 滞后于物理 y（不是瞬移）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  assertNotNull(id);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  const physY = svc.get(id).state.position[1];
  const renderY = renderer.renderYOf(id);
  assertTrue(renderY < physY - 0.05, `渲染 y 须滞后（渲染 ${renderY} / 物理 ${physY}）`);
  assertTrue(renderY >= floorY - 1e-6, '渲染 y 不得落回旧高度以下');
  const withLift = creeperMatrixY(renderer, id);
  const slot = renderer.slotOf(id);
  renderer._poses[slot].lift.offset = 0;
  renderer._writeSlot(slot, renderer._poses[slot], svc.get(id).state, 1000 / 120, 1 / 120);
  const noLift = creeperMatrixY(renderer, id);
  assertTrue(withLift < noLift - 0.05,
    `实例矩阵 y 必须含 lift 偏移（含 ${withLift} 须低于无 ${noLift}）`);
});

test('苦力怕渲染: 上台阶后单调上升且 ~240ms 内追平 85%', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  let prev = -Infinity, last = 0;
  for (let i = 2; i <= 30; i++) {
    renderer.sync(svc.activeEntities(), i * 1000 / 120, 1 / 120);
    const y = renderer.renderYOf(id);
    assertTrue(y >= prev - 1e-9, `须单调上升，第 ${i} 帧 ${y} < ${prev}`);
    prev = y; last = y;
  }
  assertTrue(floorY + 1 - last <= 0.15,
    `242ms 后残差须 ≤15%，实测还差 ${(floorY + 1 - last).toFixed(4)} 格`);
});

test('苦力怕渲染: 下台阶立即跟随物理（缓动清零）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 100, 1 / 120);
  assertTrue(renderer.liftOffsetOf(id) !== 0, '前提：上升后须留有滞后');
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY, 8.5],
  });
  renderer.sync(svc.activeEntities(), 200, 1 / 120);
  assertEqual(renderer.liftOffsetOf(id), 0, '下落须立即清零');
  assertTrue(Math.abs(renderer.renderYOf(id) - floorY) < 1e-9, '下落帧渲染 y = 物理 y');
});

test('苦力怕渲染: 首帧不缓动 + 多实例互不干扰 + slot 复用不继承', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5]);
  const b = svc.spawn([10.5, floorY, 8.5]);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  assertEqual(renderer.liftOffsetOf(a), 0, '首帧 offset 须 0');
  assertTrue(Math.abs(renderer.renderYOf(a) - floorY) < 1e-9, '首帧渲染 y = 物理 y');
  entities.applyAsyncPose({
    id: a, generation: entities.get(a).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 100, 1 / 120);
  assertTrue(renderer.liftOffsetOf(a) !== 0, 'A 须有滞后');
  assertEqual(renderer.liftOffsetOf(b), 0, 'B 不得被干扰');
  // slot 复用：A 自爆回收 → 新实例拿同一 slot
  const slotA = renderer.slotOf(a);
  svc.entities.despawn(a, 'test');
  renderer.sync(svc.activeEntities(), 150, 1 / 120);
  const c = svc.spawn([12.5, floorY, 8.5]);
  assertNotNull(c, '前提：slot 已归还');
  renderer.sync(svc.activeEntities(), 200, 1 / 120);
  assertEqual(renderer.slotOf(c), slotA, '前提：slot 被复用');
  assertEqual(renderer.liftOffsetOf(c), 0, '新实例不得继承上一只的 offset');
});

test('苦力怕渲染: 缓动与膨胀共存（scale 仍是纯 swell 因子，y 仍滞后）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  const e = svc.get(id);
  e.state = { ...e.state, fuse: 0.75, swell: 0.5 };
  renderer.sync(svc.activeEntities(), 16, 1 / 120);
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  renderer.meshes.body.getMatrixAt(renderer.slotOf(id), m);
  m.decompose(p, q, s);
  assertTrue(Math.abs(s.x - (1 + 0.5 * CREEPER.swellScale)) < 0.01,
    `膨胀 scale 不受缓动影响，实测 ${s.x}`);
  assertTrue(renderer.liftOffsetOf(id) < 0, '同时仍须欠下 y 滞后');
});

// ---------------------------------------------------------------------------
// 击退视觉缓动（2026-12-09 用户：「苦力怕被手臂锤一下后有一个后退的动作，现在苦力怕的
// 后退动作是闪移，要像 soldier 一样和小动物一样，要有一个缓动的动画」）
//
// 与上台阶缓动同一根因、同一修法：服务层 `knockback()` 瞬时把权威 `state.position` 移满
// （AABB / 实体射线 / 方块碰撞 / AI 起点全读它，不能滞后），**只滞后渲染水平位置**。
//
// ☠️ 判据必须落在**实例矩阵**（`getMatrixAt` 的平移分量）：只断言内部 offset 会漏掉
//    「算对了但没写进矩阵」—— 而那正是「闪移」的形态。
// ---------------------------------------------------------------------------

/** 读实例矩阵里实际发布的水平位置（body 部件，x/z = 矩阵元素 12/14） */
function creeperMatrixXZ(renderer, id) {
  const m = new THREE.Matrix4();
  renderer.meshes.body.getMatrixAt(renderer.slotOf(id), m);
  return [m.elements[12], m.elements[14]];
}

test('苦力怕渲染: 击退那一帧渲染位置滞后于物理位置（不是瞬移）', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  assertNotNull(id);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  // 服务层击退 1 格（与徒手击打 / 剑同一条路径）
  assertTrue(svc.knockback(id, 0, 1), '前提：击退必须受理');
  const physZ = svc.get(id).state.position[2];
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  const [, renderZ] = creeperMatrixXZ(renderer, id);
  // ☠️ **瞬移的形态是首帧就到物理位置** —— 本用例拆的就是它。
  assertTrue(renderZ < physZ - 0.5,
    `渲染 z 须滞后于物理（渲染 ${renderZ} / 物理 ${physZ}）`);
  assertTrue(renderZ >= physZ - 1 - 1e-6, `渲染 z 不得退到旧位置之前（渲染 ${renderZ}）`);
  assertTrue(renderer.knockOffsetZOf(id) > 0.5, '内部 offset 须欠下补间');
});

test('苦力怕渲染: 击退后单调追平并最终精确收敛到物理位置', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  assertNotNull(id);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  assertTrue(svc.knockback(id, 0, 1));
  const physZ = svc.get(id).state.position[2];
  // 同步一次把 offset 欠上，再逐帧推进
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  let prev = -Infinity;
  let ms = 1000 / 120;
  for (let i = 2; i <= 70; i++) {
    ms = i * 1000 / 120;
    renderer.sync(svc.activeEntities(), ms, 1 / 120);
    const [, z] = creeperMatrixXZ(renderer, id);
    assertTrue(z >= prev - 1e-9, `渲染 z 必须单调不降（第 ${i} 帧 ${z} < 上一帧 ${prev}）`);
    assertTrue(z <= physZ + 1e-9, `渲染 z 不得越过物理位置（第 ${i} 帧 ${z} > ${physZ}）`);
    prev = z;
  }
  // 70 帧 @120Hz = 583ms；DECAY_RATE=12 + CUTOFF=0.004 ⇒ 约 467ms 归零
  assertTrue(Math.abs(creeperMatrixXZ(renderer, id)[1] - physZ) < 1e-6,
    `最终渲染 z 必须精确等于物理 z（实测 ${creeperMatrixXZ(renderer, id)[1]} vs ${physZ}）`);
  assertEqual(renderer.knockOffsetZOf(id), 0, 'offset 须归零');
});

test('苦力怕渲染: noteKnockback 对未渲染 id 返回 false（不抛错）', () => {
  const { renderer } = makeLiftFixture();
  assertEqual(renderer.noteKnockback('never', 1, 0), false);
});

test('苦力怕渲染: 多只互不干扰 + slot 复用不继承击退偏移', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5]);
  const b = svc.spawn([12.5, floorY, 8.5]);
  assertNotNull(a); assertNotNull(b);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  assertTrue(svc.knockback(a, 1, 0));
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  assertTrue(renderer.knockOffsetXOf(a) > 0.5, 'A 被击退须有滞后');
  assertEqual(renderer.knockOffsetXOf(b), 0, 'B 未被击退，offset 恒 0');
  assertClose(creeperMatrixXZ(renderer, b)[0], 12.5, 1e-9, 'B 渲染 x 恒等于物理 x');
  // slot 复用：A 回收 → 新实例拿同一 slot
  const slotA = renderer.slotOf(a);
  entities.despawn(a, 'test');
  renderer.sync(svc.activeEntities(), 2000 / 120, 1 / 120);
  const c = svc.spawn([4.5, floorY, 8.5]);
  assertNotNull(c, '前提：slot 已归还');
  renderer.sync(svc.activeEntities(), 3000 / 120, 1 / 120);
  assertEqual(renderer.slotOf(c), slotA, '前提：slot 被复用');
  assertEqual(renderer.knockOffsetXOf(c), 0, '新实例不得继承上一只的击退偏移');
});

test('苦力怕渲染: 击退缓动与上台阶缓动正交（y 滞后与水平滞后互不影响）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  assertNotNull(id);
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  assertTrue(svc.knockback(id, 0, 1));
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  assertTrue(renderer.liftOffsetOf(id) < 0, 'y 滞后须独立存在');
  assertTrue(renderer.knockOffsetZOf(id) > 0.5, '水平滞后须独立存在');
  const [x, z] = creeperMatrixXZ(renderer, id);
  assertClose(x, 8.5, 1e-9, 'x 不得被 y 缓动影响');
  assertTrue(z < svc.get(id).state.position[2] - 0.5, 'z 须含水平滞后');
});

// ---------------------------------------------------------------------------
// 方向判断复用丧尸三层（v3.61，用户 2026-11-30：「苦力怕 AI 太简单，方向判断完全按丧尸」）
//
// 复用范围（用户裁定）：**只搬方向判断**（A* 绕墙 / 8 向贴墙滑行 / 1.2 格局部避让 + 转身限速），
// **不搬行为层**（犹豫/后退/徘徊 —— 它输出速度倍率会破坏「速度不变」，且会把引信期站定
// 误判成卡住而后退，自爆机制就废了），**不搬排斥力**。
//
// ☠️ 判据选型：能力类断言必须走**真实 agent / 真实 Service**，不能只断言常量等于某值
//    （士兵 Epic 实测：只改 maxStep 常量而不动算法时那类断言全绿）。
// ---------------------------------------------------------------------------

/** 苦力怕版 fixture：可控墙体 + 玩家位置（照 test-zombies 的 makeAiFixture 口径） */
function makeNavFixture() {
  const { svc, entities, world, reg, floorY } = makeService();
  return { svc, entities, world, reg, floorY, stone: reg.idOf('grass') };
}

/** 推进真实帧序：Service 导航拍 → entities.update（agent 决策 + 60Hz 物理） */
function tick(svc, entities, world, player, nowMs, dt = 1 / 60) {
  svc.stepNavigation(dt, { playerPosition: player, nowMs });
  entities.update(dt, { world, nowMs, player: { position: player } });
}

test('苦力怕 AI: 无障碍时零回归（意图方向不被打偏 + 速度仍是 2.4）', () => {
  const { world, floorY } = makeWorld();
  const pos = [8.5, floorY, 8.5];
  // ① **探针层逐位零回归**：0° 命中时必须原样返回输入（归一化重建会让 2.4 变成
  //    2.3999999999999995，观感是走路开始画龙）。取会产生 1 ULP 误差的输入。
  for (const [vx, vz] of [[CREEPER.speed, 0], [-0.720745, 1.028745], [1.05292, -0.870183]]) {
    const o = creeperSteerIntent({ world, position: pos, vx, vz });
    assertTrue(Object.is(o.vx, vx) && Object.is(o.vz, vz),
      `无障碍输入 (${vx}, ${vz}) 须逐位原样返回，实得 (${o.vx}, ${o.vz})`);
    assertFalse(o.blocked);
  }
  // ② **agent 层稳态**：沿当前朝向前进（与改动前同口径）⇒ 速度大小收敛到 2.4。
  //    ☠️ 不得断言「vz 逐位为 0」：转向未完成时沿 yaw 走弧线，横向分量天然非零
  //    （本轮实测 −0.00065）—— 那是既有行为，不是缺陷。横向分量归零由①守。
  let s = {
    position: pos, velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: 0, swell: 0, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const player = [18.5, floorY, 8.5];   // +X 10 格外（< aggroDist 16）
  for (let i = 0; i < 120; i++) {
    s = creeperAgentUpdate(s, 1 / 60, { world, nowMs: 1000 + i * 16.7, playerPosition: player });
  }
  assertTrue(s.velocity[0] > CREEPER.speed * 0.99, '必须朝玩家（+X）前进');
  assertClose(Math.hypot(s.velocity[0], s.velocity[2]), CREEPER.speed, 1e-3,
    '稳态速度必须仍是 CREEPER.speed（用户：速度不变）');
  assertFalse(s.needsPath, '开阔地不该要求跑 A*（否则每拍 2401 格搜索）');
});

test('苦力怕 AI: 正前方 2 格高墙 ⇒ 方向被修偏且 needsPath 置位', () => {
  const { world, reg, floorY } = makeWorld();
  const stone = reg.idOf('grass');
  // 墙在 x=10（苦力怕在 8.5，探针前瞻 1.2 ⇒ 落点 9.7，AABB 半宽 0.3 压到 x=10）
  for (let dy = 0; dy < 2; dy++) world.setBlock(10, floorY + dy, 8, stone);
  let s = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: 0, swell: 0, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const player = [18.5, floorY, 8.5];
  for (let i = 0; i < 30; i++) {
    s = creeperAgentUpdate(s, 1 / 60, { world, nowMs: 1000 + i * 16.7, playerPosition: player });
  }
  assertTrue(Math.abs(s.velocity[2]) > 0.1,
    `直线被墙挡住 ⇒ 必须偏转（vz=${s.velocity[2]}）`);
  assertTrue(s.needsPath === true, '被障碍逼偏 ⇒ needsPath 必须置位（A* 的触发条件）');
});

test('苦力怕 AI: 与丧尸在同一夹具上给出同一个避让方向（单变量只差 box）', () => {
  const { world, reg, floorY } = makeWorld();
  const stone = reg.idOf('grass');
  for (let dy = 0; dy < 2; dy++) world.setBlock(10, floorY + dy, 8, stone);
  const pos = [8.5, floorY, 8.5];
  const mine = creeperSteerIntent({ world, position: pos, vx: CREEPER.speed, vz: 0 });
  const theirs = steerIntent({ world, position: pos, vx: ZOMBIE.speed, vz: 0 });
  assertFalse(mine.blocked);
  assertFalse(theirs.blocked);
  // 归一化后方向必须逐位一致（半宽同为 0.3、台阶同为 1.0 ⇒ 同一几何）
  const ml = Math.hypot(mine.vx, mine.vz), tl = Math.hypot(theirs.vx, theirs.vz);
  assertClose(mine.vx / ml, theirs.vx / tl, 1e-12, 'vx 方向须与丧尸一致');
  assertClose(mine.vz / ml, theirs.vz / tl, 1e-12, 'vz 方向须与丧尸一致');
  // 档位表本身也必须同值（另标一套会让两个实体绕同一堵墙走出不同路径）
  assertEqual(CREEPER_STEERING.probeDistance, ZOMBIE_STEERING.probeDistance);
  assertEqual(JSON.stringify(CREEPER_STEERING.anglesDeg), JSON.stringify(ZOMBIE_STEERING.anglesDeg));
});

test('苦力怕 AI: 引信期站定且不进导航（速度倍率/后退不得破坏自爆）', () => {
  const { svc, entities, world, floorY } = makeNavFixture();
  const id = svc.spawn([8.5, floorY, 8.5]);
  const player = [8.5, floorY, 9.5];   // 1 格 < fuseTriggerDist 2.6
  let nowMs = 1000;
  for (let i = 0; i < 40; i++) { nowMs += 16.7; tick(svc, entities, world, player, nowMs); }
  const st = svc.get(id).state;
  assertTrue(st.fuse > 0, '前提：靠近后引信必须已起');
  assertClose(Math.hypot(st.velocity[0], st.velocity[2]), 0, 1e-9, '引信期水平速度必须为 0');
  assertFalse(st.needsPath, '引信期不得要求寻路（站定不是卡住）');
  assertNull(st.navDir, '引信期不得写导航方向');
});

test('苦力怕 AI: Service 写出 navDir，agent 下一拍真的消费它（接线，不只纯函数）', () => {
  const { svc, entities, world, floorY, stone } = makeNavFixture();
  // 一道 5 格宽 3 格高短墙横在中间，两端留空 ⇒ 必须绕行
  for (let k = -2; k <= 2; k++) {
    for (let dy = 0; dy < 3; dy++) world.setBlock(12, floorY + dy, 8 + k, stone);
  }
  const id = svc.spawn([8.5, floorY, 8.5]);
  const player = [18.5, floorY, 8.5];
  let nowMs = 1000;
  let sawNavDir = false;
  for (let i = 0; i < 240; i++) {
    nowMs += 16.7;
    tick(svc, entities, world, player, nowMs);
    const st = svc.get(id).state;
    if (st.navDir) sawNavDir = true;
  }
  assertTrue(sawNavDir, 'Service 必须在被墙挡住时写出 navDir（漏接线时恒 null）');
  const st = svc.get(id).state;
  // 绕过去了：x 必须越过墙所在的 x=12
  assertTrue(st.position[0] > 12.5,
    `必须绕到墙的玩家这一侧（实测 x=${st.position[0].toFixed(2)}）`);
});

test('苦力怕 AI: 四面围死 ⇒ 原地站住（blocked），不消失', () => {
  const { svc, entities, world, floorY, stone } = makeNavFixture();
  // 3×3 竖井 + 顶盖，中心格留给苦力怕
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = 0; dy < 3; dy++) {
        if (dx === 0 && dz === 0) continue;
        world.setBlock(8 + dx, floorY + dy, 8 + dz, stone);
      }
      world.setBlock(8 + dx, floorY + 3, 8 + dz, stone);
    }
  }
  const id = svc.spawn([8.5, floorY, 8.5]);
  assertNotNull(id, '前提：围死格内仍能生成');
  const p0 = [...svc.get(id).state.position];
  const player = [18.5, floorY, 8.5];
  let nowMs = 1000;
  for (let i = 0; i < 180; i++) { nowMs += 16.7; tick(svc, entities, world, player, nowMs); }
  const st = svc.get(id).state;
  assertTrue(Math.hypot(st.position[0] - p0[0], st.position[2] - p0[2]) < 0.05,
    '围死时水平位移须为 0');
  assertEqual(st.navMode, 'blocked', '八向全不可走 ⇒ navMode=blocked');
  assertNotNull(svc.get(id), '不得被回收');
});

test('苦力怕 AI: 速度上限恒为 CREEPER.speed（导航只换方向不改长度）', () => {
  const { svc, entities, world, floorY, stone } = makeNavFixture();
  for (let k = -2; k <= 2; k++) {
    for (let dy = 0; dy < 3; dy++) world.setBlock(12, floorY + dy, 8 + k, stone);
  }
  const id = svc.spawn([8.5, floorY, 8.5]);
  const player = [18.5, floorY, 8.5];
  let nowMs = 1000, maxSpeed = 0;
  for (let i = 0; i < 300; i++) {
    nowMs += 16.7;
    tick(svc, entities, world, player, nowMs);
    const st = svc.get(id)?.state;
    if (!st) break;
    maxSpeed = Math.max(maxSpeed, Math.hypot(st.velocity[0], st.velocity[2]));
  }
  assertTrue(maxSpeed <= CREEPER.speed + 1e-9,
    `任何一拍都不得超过 ${CREEPER.speed}（实测峰值 ${maxSpeed}）`);
  assertTrue(maxSpeed > CREEPER.speed * 0.9, '前提：确实跑到过接近上限（否则本用例无判别力）');
});

test('苦力怕 AI: 转身限速 540°/s（不再随帧率漂移）', () => {
  const { world, floorY } = makeWorld();
  assertEqual(CREEPER_AI.turnRateDegPerSec, 540, '与丧尸同值');
  const base = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, health: 20,
    fuse: 0, swell: 0, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  // 玩家在 +X（yaw=0 时前向是 −Z）⇒ 需转 −90°，远大于单帧上限，限速必然生效。
  // ⚠️ 不得把玩家放正后方（需 180°）：`atan2(sin π, cos π)` 的最短弧恰为 0 ⇒ 不转，
  //    「确实转了」的前提恒假（本轮实测踩到）。
  const side = [18.5, floorY, 8.5];
  const dt = 1 / 120;
  const s1 = creeperAgentUpdate(base, dt, { world, nowMs: 1000, playerPosition: side });
  const turned = Math.abs(Math.atan2(Math.sin(s1.yaw), Math.cos(s1.yaw)));
  const cap = CREEPER_AI.turnRateDegPerSec * Math.PI / 180 * dt;
  assertTrue(turned > 1e-6, '前提：确实转了（否则恒真）');
  assertTrue(turned <= cap + 1e-9, `单帧转角 ${turned} 不得超过 ${cap}（540°/s × dt）`);
  // 60Hz 下单帧上限翻倍（证明它吃 dt，不是固定 rad/步）
  const s2 = creeperAgentUpdate(base, 1 / 60, { world, nowMs: 1000, playerPosition: side });
  const turned2 = Math.abs(Math.atan2(Math.sin(s2.yaw), Math.cos(s2.yaw)));
  assertClose(turned2, cap * 2, 1e-9, '60Hz 单帧转角须是 120Hz 的两倍（dt 相关）');
});

test('苦力怕 AI: 索敌距离与引信参数一字未动', () => {
  assertEqual(CREEPER.speed, 2.4);
  assertEqual(CREEPER.aggroDist, 16);
  assertEqual(CREEPER.fuseSeconds, 1.5);
  assertEqual(CREEPER.fuseTriggerDist, 2.6);
  assertEqual(CREEPER.fuseDecayMult, 2);
  assertEqual(CREEPER.accelGround, 8);
  assertEqual(CREEPER.accelAir, 2);
});

test('苦力怕 AI: 索敌门外不追击也不寻路', () => {
  const { world, floorY } = makeWorld();
  let s = {
    position: [8.5, floorY, 8.5], velocity: [1, 0, 1], yaw: 0, health: 20,
    fuse: 0, swell: 0, exploded: false, flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const far = [8.5 + CREEPER.aggroDist + 5, floorY, 8.5];
  s = creeperAgentUpdate(s, 1 / 60, { world, nowMs: 1000, playerPosition: far });
  assertClose(Math.hypot(s.velocity[0], s.velocity[2]), 0, 1e-9, '门外必须零速度');
  assertFalse(s.needsPath, '门外不寻路');
});

test('苦力怕 AI: navDir/needsPath 经 createState 重建后保留（受伤不得抹掉）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5]);
  const e = svc.get(id);
  e.state = { ...e.state, navDir: [1, 0], navMode: 'chasing', needsPath: true };
  svc.damage(id, 1, 1000);   // 走 createCreeperState 重建
  const st = svc.get(id).state;
  assertEqual(JSON.stringify(st.navDir), '[1,0]', 'navDir 必须在重建后保留');
  assertEqual(st.navMode, 'chasing');
  assertEqual(st.needsPath, true);
});

test('苦力怕 AI: 回收时清导航记忆与路径缓存（id 随 slot 复用不得带上一只）', () => {
  const { svc, entities, world, floorY, stone } = makeNavFixture();
  // 造墙逼出 needsPath（开阔地恒假 ⇒ 导航拍不写记忆，那是有意的零开销门）
  for (let dy = 0; dy < 3; dy++) world.setBlock(10, floorY + dy, 8, stone);
  const id = svc.spawn([8.5, floorY, 8.5]);
  const player = [18.5, floorY, 8.5];
  let nowMs = 1000;
  for (let i = 0; i < 30; i++) { nowMs += 16.7; tick(svc, entities, world, player, nowMs); }
  assertTrue(svc._navMemory.size > 0, '前提：被墙挡住后导航拍必须留下记忆');
  assertTrue(svc.debugNavigator().pathCache.size > 0, '前提：路径缓存非空');
  svc.damage(id, 999, nowMs);   // 致死 ⇒ _releaseSlot
  assertEqual(svc._navMemory.size, 0, '记忆必须随回收清掉');
  assertEqual(svc.debugNavigator().pathCache.size, 0, '路径缓存必须随回收清掉');
});

test('苦力怕 AI: 导航节流 20Hz（不是每帧跑 A*）', () => {
  const { svc, entities, world, floorY, stone } = makeNavFixture();
  for (let dy = 0; dy < 3; dy++) world.setBlock(10, floorY + dy, 8, stone);
  svc.spawn([8.5, floorY, 8.5]);
  const player = [18.5, floorY, 8.5];
  // 先跑一拍 agent 把 needsPath 置上（否则导航拍跳过所有实体，节流判据恒真）
  entities.update(1 / 60, { world, nowMs: 1000, player: { position: player } });
  assertTrue(svc.activeEntities()[0].state.needsPath, '前提：needsPath 已置位');
  // 单帧 1/120 远小于 navPeriod 0.05 ⇒ 不该决策
  svc.stepNavigation(1 / 120, { playerPosition: player, nowMs: 1008 });
  assertEqual(svc.debugNavigator().decisions, 0, '未到周期不得决策');
  for (let i = 0; i < 6; i++) {
    svc.stepNavigation(1 / 120, { playerPosition: player, nowMs: 1016 + i * 8.3 });
  }
  assertTrue(svc.debugNavigator().decisions > 0, '累计过周期后必须决策');
});
