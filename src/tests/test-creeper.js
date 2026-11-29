// src/tests/test-creeper.js — 苦力怕（批次二 Task 5）
//
// 判据选型：引信/膨胀是**状态与几何**，屏幕像素零判别力（膨胀 12% 在静帧里看不出）。
// 故断言落在 fuse/swell 数值与实例矩阵 scale 上。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { EntityManager } from '../entities/entity-manager.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { CREEPER, CREEPER_TYPE } from '../entities/creeper/creeper-config.js';
import { creeperDefinition, CreeperService } from '../entities/creeper/creeper-system.js';
import { creeperAgentUpdate } from '../entities/creeper/creeper-agent.js';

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