// src/tests/test-passive.js — 被动生物（猪/牛/羊）玩法层（批次二 Task 2/3）
//
// 判据选型：被动生物的核心是「被打会逃跑」与「不会走下悬崖」——
// 两者都是**行为**，屏幕像素对此零判别力（一只猪站着和跑着在静帧里一样）。
// 故断言落在 state（mode/fleeUntil/velocity）与位置增量上。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { EntityManager } from '../entities/entity-manager.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { PASSIVE, PASSIVE_SPECIES } from '../entities/passive/passive-config.js';
import { passiveDefinition, PassiveService } from '../entities/passive/passive-system.js';
import { passiveAgentUpdate } from '../entities/passive/passive-agent.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 平坦草地世界：y=Y 一层 grass，其上全 air */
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
  return { world, reg, Y, floorY: Y + 1 };
}

function makeService(opts = {}) {
  const { world, reg, floorY } = makeWorld();
  const entities = new EntityManager();
  entities.registerType('passive', passiveDefinition);
  const svc = new PassiveService({ entities, world, ...opts });
  return { svc, entities, world, reg, floorY };
}

test('被动生物: 三 species 体型/血量按上游标定', () => {
  assertEqual(PASSIVE_SPECIES.pig.width, 0.45);
  assertEqual(PASSIVE_SPECIES.pig.height, 0.9);
  assertEqual(PASSIVE_SPECIES.pig.health, 10);
  assertEqual(PASSIVE_SPECIES.cow.height, 1.4);
  assertEqual(PASSIVE_SPECIES.cow.health, 10);
  assertEqual(PASSIVE_SPECIES.sheep.height, 1.3);
  assertEqual(PASSIVE_SPECIES.sheep.health, 8);
  assertEqual(PASSIVE.maxAlive, 10);
});

test('被动生物: spawn 四道门（上限/列已加载/两格 air/脚下 solid）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  assertNotNull(id, '合法落点必须成功');
  // 脚下无支撑（悬空 3 格）→ 拒
  assertEqual(svc.spawn([8.5, floorY + 3, 8.5], { species: 'cow' }), null, '悬空必须拒');
  // 未加载列 → 拒
  assertEqual(svc.spawn([999.5, floorY, 999.5], { species: 'pig' }), null, '缺 column 必须拒');
  // 未知 species → 拒
  assertEqual(svc.spawn([8.5, floorY, 9.5], { species: 'dragon' }), null, '未知 species 必须拒');
});

test('被动生物: 上限只数活的（留尸不占名额）', () => {
  const { svc, floorY } = makeService();
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const id = svc.spawn([8.5 + (i % 4), floorY, 8.5 + Math.floor(i / 4)], { species: 'pig' });
    assertNotNull(id, `第 ${i + 1} 只必须成功`);
    ids.push(id);
  }
  assertEqual(svc.count(), 10);
  assertEqual(svc.spawn([12.5, floorY, 12.5], { species: 'pig' }), null, '满额必须拒');
  // 打死一只 ⇒ 留尸期实体仍在 manager 里，但 count() 只数活的
  const r = svc.damage(ids[0], 999, 1000);
  assertEqual(r.dead, true);
  assertEqual(svc.count(), 9, '留尸不占存活名额');
  assertNotNull(svc.entities.get(ids[0]), '留尸期实体必须还在（渲染要画倒地）');
  assertNotNull(svc.spawn([12.5, floorY, 12.5], { species: 'pig' }), '打死一只后必须能补上');
});

test('被动生物: damage 置红闪 + 进 flee 态（核心行为）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'cow' });
  const before = svc.get(id);
  assertEqual(before.state.mode, 'wander');
  const r = svc.damage(id, 3, 5000);
  assertEqual(r.dead, false);
  assertEqual(r.health, 7);
  const after = svc.get(id);
  assertEqual(after.state.flashedUntil, 5000 + PASSIVE.flashMs, '红闪截止时刻');
  assertEqual(after.state.mode, 'flee', '被打必须进逃跑态');
  assertTrue(after.state.fleeUntil > 5000, '逃跑截止时刻必须在未来');
});

test('被动生物: 无敌帧 —— 200ms 内第二次 damage 不扣血', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  assertEqual(svc.damage(id, 3, 1000).health, 7);
  const second = svc.damage(id, 3, 1000 + PASSIVE.flashMs - 1);
  assertEqual(second.health, 7, '无敌帧内不得再扣血');
  // 超出无敌帧 ⇒ 正常扣
  assertEqual(svc.damage(id, 3, 1000 + PASSIVE.flashMs + 1).health, 4);
});

test('被动生物: 留尸期 raycastAabb 返回 null（不可鞭尸）', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'sheep' });
  const st = svc.get(id).state;
  const origin = [8.5, floorY + 0.5, 4.5], dir = [0, 0, 1];
  assertNotNull(passiveDefinition.raycastAabb(st, origin, dir, 20), '活着必须可命中');
  svc.damage(id, 999, 1000);
  const dead = svc.get(id).state;
  assertEqual(passiveDefinition.raycastAabb(dead, origin, dir, 20), null, '留尸期不可命中');
});

test('被动生物: 临时实体不写盘（红线 2）', () => {
  assertEqual(passiveDefinition.serialize(), null);
  assertEqual(passiveDefinition.deserialize(), null);
});

test('被动生物: 留尸超时后回收', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  svc.damage(id, 999, 1000);
  // 推进到留尸期内 ⇒ 还在
  svc.update(0.5, { playerPosition: [8.5, floorY, 8.5], nowMs: 1500 });
  assertNotNull(svc.entities.get(id), '留尸期内必须还在');
  // 推进超过 deadLingerSeconds ⇒ 回收
  svc.update(PASSIVE.deadLingerSeconds + 0.1, { playerPosition: [8.5, floorY, 8.5], nowMs: 3000 });
  assertEqual(svc.entities.get(id), null, '留尸超时必须回收');
});

test('被动生物: 远距 despawn', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  svc.update(0.05, { playerPosition: [8.5 + PASSIVE.despawnDistance + 5, floorY, 8.5], nowMs: 1000 });
  assertEqual(svc.entities.get(id), null, '超出 despawnDistance 必须回收');
});

test('被动生物 agent: wander 到期取新目标，到目标附近清空', () => {
  const { world, floorY } = makeWorld();
  let st = {
    position: [8.5, floorY, 8.5], velocity: [0, 0, 0], yaw: 0, species: 'pig',
    health: 10, mode: 'wander', fleeUntil: 0, wanderTarget: null, wanderUntil: 0,
    flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  // wanderUntil 已过期 ⇒ 应取新目标（或明确决定停下）
  st = passiveAgentUpdate(st, 0.05, { world, nowMs: 1000, rng: () => 0.9 });
  assertTrue(st.wanderTarget !== null || st.wanderUntil > 1000,
    'wander 到期必须做出决策（取目标或延后），不得原地卡死');
});

test('被动生物 agent: 悬崖检查 —— 前方无地面则不前进', () => {
  const { world, reg, floorY, Y } = makeWorld();
  void reg;
  // 把 (10,Y,8) 及其下方挖空，造一个崖边
  const col = world.getColumn(0, 0);
  for (let y = WORLD_MIN_Y; y <= Y; y++) col.blocks[blockIndex(10, y, 8)] = 0;
  const st = {
    position: [9.5, floorY, 8.5], velocity: [0, 0, 0], yaw: -Math.PI / 2, species: 'pig',
    health: 10, mode: 'wander', fleeUntil: 0, wanderTarget: [12.5, floorY, 8.5], wanderUntil: 99999,
    flashedUntil: 0, dead: false, deadT: 0, onGround: true,
  };
  const next = passiveAgentUpdate(st, 0.05, { world, nowMs: 1000, rng: () => 0.5 });
  const hsp = Math.hypot(next.velocity[0], next.velocity[2]);
  assertTrue(hsp < 0.01, `崖边必须停住（实际水平速度 ${hsp.toFixed(3)}）`);
});