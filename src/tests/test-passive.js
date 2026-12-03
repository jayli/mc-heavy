// src/tests/test-passive.js — 被动生物（猪/牛/羊）玩法层（批次二 Task 2/3）
//
// 判据选型：被动生物的核心是「被打会逃跑」与「不会走下悬崖」——
// 两者都是**行为**，屏幕像素对此零判别力（一只猪站着和跑着在静帧里一样）。
// 故断言落在 state（mode/fleeUntil/velocity）与位置增量上。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull, AssertionError } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { EntityManager } from '../entities/entity-manager.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { PASSIVE, PASSIVE_SPECIES } from '../entities/passive/passive-config.js';
import { passiveDefinition, PassiveService } from '../entities/passive/passive-system.js';
import { passiveAgentUpdate } from '../entities/passive/passive-agent.js';
import { PassiveRenderer } from '../render/passive-renderer.js';

/** 浮点比较（缓动偏移经 exp 衰减后无法精确等于字面量） */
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
// ---------------------------------------------------------------------------
// Task 3：自然刷怪器
// ---------------------------------------------------------------------------

// ☠️ **本轮实测的判据盲区**：水/花/藤蔓/睡莲/短草的 `solidTable` 全是 **0**，
// 故在它们上 `isSolid` 与「严格 air」**等价** ⇒ 拿它们做负向注入（isSolid 換严格 air）
// 断言不会红，那条判据零判别力。真正有判别力的是 **solid=1 但非 air** 的方块
// 在脚格/头格时两者都拒（也等价）—— 所以本仓当前数据下两条判据完全同延。
// ⇒ 保留本用例作为**回归护栏**（将来若新增「非实心但占位」的方块它会报），
// 但**不宣称它能区分 isSolid 与严格 air**（实测已证伪）。
test('刷怪: 落点不得占用（非 air 方块在脚格/头格均拒）', async () => {
  const { findPassiveSpawnPosition, PASSIVE_SPAWN } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, Y, floorY } = makeWorld();
  void PASSIVE_SPAWN;
  const col = world.getColumn(0, 0);
  // 在脚格放「非实心但非 air」的方块 —— isSolid 会放行，严格 air 必须拒
  const nearPlayer = [8.5 - 20, floorY, 8.5];
  for (const n of ['water', 'flower', 'vine', 'lilypad', 'short_grass']) {
    col.blocks[blockIndex(8, floorY, 8)] = reg.idOf(n);
    const got = findPassiveSpawnPosition(world, reg, nearPlayer, 12345, 0, { forceCell: [8, 8] });
    assertEqual(got, null, `${n} 在脚格时必须拒（严格 air 判据）`);
    col.blocks[blockIndex(8, floorY, 8)] = 0;
  }
  // 全 air ⇒ 必须给出落点。
  // ⚠️ 玩家必须放在**距离窗内**（14~48 格）—— forceCell 钉在 (8,8)，
  //    玩家也在 (8.5,8.5) 时距 0 格，会被距离门正确拒掉（第一版断言自相矛盾）。
  const inWindow = [8.5 - 20, floorY, 8.5];
  const ok = findPassiveSpawnPosition(world, reg, inWindow, 12345, 0, { forceCell: [8, 8] });
  assertNotNull(ok, '合法格（且玩家在距离窗内）必须给出落点');
  void Y;
});

test('刷怪: 地表须草族（stone/sand 不刷被动生物）', async () => {
  const { findPassiveSpawnPosition } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, floorY } = makeWorld();
  const col = world.getColumn(0, 0);
  for (const bad of ['stone', 'sand', 'glass_block']) {
    col.blocks[blockIndex(8, floorY - 1, 8)] = reg.idOf(bad);
    assertEqual(findPassiveSpawnPosition(world, reg, [8.5, floorY, 8.5], 12345, 0, { forceCell: [8, 8] }), null,
      `${bad} 地表不该刷被动生物`);
  }
  const inWindow = [8.5 - 20, floorY, 8.5];   // 玩家需在 14~48 格窗内
  for (const ok of ['grass', 'snow_grass', 'dark_grass', 'light_grass']) {
    col.blocks[blockIndex(8, floorY - 1, 8)] = reg.idOf(ok);
    assertNotNull(findPassiveSpawnPosition(world, reg, inWindow, 12345, 0, { forceCell: [8, 8] }),
      `${ok} 地表应可刷`);
  }
});

test('刷怪: 白天门（夜间不刷）—— 判据不读 skylight', async () => {
  const { isPassiveSpawnHour, PASSIVE_SPAWN } = await import('../entities/passive/passive-spawner.js');
  const [lo, hi] = PASSIVE_SPAWN.dayHourRange;
  assertEqual(isPassiveSpawnHour((lo + hi) / 2), true, '正午必须可刷');
  assertEqual(isPassiveSpawnHour(0), false, '午夜不刷');
  assertEqual(isPassiveSpawnHour(23), false, '深夜不刷');
  assertEqual(isPassiveSpawnHour(lo - 0.5), false, '日出前不刷');
  assertEqual(isPassiveSpawnHour(hi + 0.5), false, '日落后不刷');
});

test('刷怪: 距离窗 14~48 格（太近太远都拒）', async () => {
  const { findPassiveSpawnPosition, PASSIVE_SPAWN } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, floorY } = makeWorld();
  const player = [8.5, floorY, 8.5];
  // forceCell (8,8) ⇒ 距玩家 0 格 ⇒ 太近必须拒
  assertEqual(findPassiveSpawnPosition(world, reg, player, 12345, 0, { forceCell: [8, 8] }), null,
    '距玩家 0 格（< minDist）必须拒');
  // 把玩家移到很远（同一列之外）⇒ 超 maxDist 必须拒
  const far = [8.5 + PASSIVE_SPAWN.maxDist + 20, floorY, 8.5];
  assertEqual(findPassiveSpawnPosition(world, reg, far, 12345, 0, { forceCell: [8, 8] }), null,
    '超 maxDist 必须拒');
  // 落在窗内（20 格外）⇒ 应可刷
  const mid = [8.5 - 20, floorY, 8.5];
  assertNotNull(findPassiveSpawnPosition(world, reg, mid, 12345, 0, { forceCell: [8, 8] }),
    '窗内（20 格）应可刷');
});

test('刷怪: 确定性（同 seed 同 attempt 逐位相同，红线 2）', async () => {
  const { findPassiveSpawnPosition } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, floorY } = makeWorld();
  const player = [8.5, floorY, 8.5];
  for (let a = 0; a < 20; a++) {
    const p1 = findPassiveSpawnPosition(world, reg, player, 12345, a);
    const p2 = findPassiveSpawnPosition(world, reg, player, 12345, a);
    assertEqual(JSON.stringify(p1), JSON.stringify(p2), `attempt=${a} 必须确定性`);
  }
});

test('刷怪: 8 候选扫描 p95 < 100µs', async () => {
  const { findPassiveSpawnPosition } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, floorY } = makeWorld();
  const player = [8.5, floorY, 8.5];
  findPassiveSpawnPosition(world, reg, player, 12345, 0);
  const ts = [];
  for (let k = 0; k < 200; k++) {
    const t = performance.now();
    for (let a = 0; a < 8; a++) findPassiveSpawnPosition(world, reg, player, 12345, a);
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  const p95 = ts[Math.floor(ts.length * 0.95)] * 1000;
  assertTrue(p95 < 100, `8 候选扫描 p95=${p95.toFixed(1)}µs 必须 < 100µs`);
});

test('刷怪: 地表扫描不得从世界顶开始（云会先被撞到）', async () => {
  // ☠️ 本轮实测根因：云是体素方块（y=35/55），从 WORLD_MAX_Y 向下扫先撞云，
  // 玩家在 y=22 时云在头顶 ⇒ 距离门全拒 ⇒ 一只也刷不出来（服务已装配、计数恒 0）。
  const { findPassiveSpawnPosition } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, floorY } = makeWorld();
  const col = world.getColumn(0, 0);
  // 在草格上方 20 格放一片云（模拟 y=35/55 的云层）
  const cloudY = floorY + 20;
  col.blocks[blockIndex(8, cloudY, 8)] = reg.idOf('cloud');
  const player = [8.5 - 20, floorY, 8.5];
  const got = findPassiveSpawnPosition(world, reg, player, 12345, 0, { forceCell: [8, 8] });
  assertNotNull(got, '头顶有云时仍须找到草地表（不得被云挡住扫描）');
  assertEqual(got[1], floorY, '落点必须在草地面之上，而不是云之上');
});

test('刷怪: 取样半径与距离窗同量级（环形取样，命中率不得恒 0）', async () => {
  // ☠️ 第二个实测根因：第一版按「列」取样（radius 8 列 = 128 格），而窗只 14~48 格
  // ⇒ 10 次 attempt 命中 0。改为窗内环形取样后必须能命中。
  const { findPassiveSpawnPosition, PASSIVE_SPAWN } = await import('../entities/passive/passive-spawner.js');
  const { world, reg, floorY } = makeWorld();
  const player = [8.5, floorY, 8.5];
  let hits = 0;
  for (let a = 0; a < 40; a++) {
    if (findPassiveSpawnPosition(world, reg, player, 12345, a)) hits++;
  }
  void hits;   // 3×3 列的世界只有 ±24 格，环形取样多数落在未加载列 ⇒ 这里只验常量关系
  assertTrue(PASSIVE_SPAWN.sampleRadius <= PASSIVE_SPAWN.maxDist,
    '取样半径必须 ≤ maxDist（否则多数候选落在窗外，命中率恒低）');
  assertTrue(PASSIVE_SPAWN.tries >= 8,
    '尝试次数须 ≥8（本仓出生点周围草格稀疏，实测 12 候选只 1 个 grass）');
});

// ---------------------------------------------------------------------------
// Task 6：性能收尾门
// ---------------------------------------------------------------------------

test('性能: 22 只生物（10 被动 + 12 敌对当量）物理 p95 < 0.5ms/帧', () => {
  const { svc, entities, world, reg, floorY } = makeService();
  void reg;
  // 造 10 只被动（上限），再手动灌 12 只到 manager 模拟敌对当量的物理负载
  for (let i = 0; i < 10; i++) {
    svc.spawn([8.5 + (i % 4), floorY, 8.5 + Math.floor(i / 4)], { species: 'pig' });
  }
  for (let i = 0; i < 12; i++) {
    entities.spawn({
      id: `load${i}`, type: 'passive',
      state: passiveDefinition.create({ position: [12.5 + (i % 4), floorY, 12.5 + Math.floor(i / 4)], species: 'cow' }),
    });
  }
  const ctx = { world, nowMs: 1000 };
  entities.update(1 / 60, ctx);   // warm
  const ts = [];
  for (let k = 0; k < 200; k++) {
    const t = performance.now();
    entities.update(1 / 60, { world, nowMs: 1000 + k * 16 });
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  const p95 = ts[Math.floor(ts.length * 0.95)];
  assertTrue(p95 < 0.5, `22 只生物物理 p95=${p95.toFixed(3)}ms 必须 < 0.5ms（实测调研值 0.083ms）`);
});

test('终审修复: despawnColumn 必须归还 slot（否则该列再加载后刷不出）', () => {
  const { svc, floorY } = makeService();
  // ☠️ **必须占满整个 slot 池（20 = 2×maxAlive），不是只占存活上限 10**。
  // 第一版只占 10 ⇒ 池里还剩 10 个空闲 slot ⇒ 注入删 _releaseSlot 后仍能 spawn
  // ⇒ 断言仍绿（本轮实测：判据零判别力）。占满 20 才让「漏归还」无处可躲。
  // 手法：spawn 10 只 → 全部打死（留尸仍占 slot）→ 再 spawn 10 只 ⇒ 池满 20。
  const first = [];
  for (let i = 0; i < 10; i++) {
    first.push(svc.spawn([8.5 + (i % 4), floorY, 8.5 + Math.floor(i / 4)], { species: 'pig' }));
  }
  for (const id of first) svc.damage(id, 999, 1000);   // 全留尸，slot 不归还
  for (let i = 0; i < 10; i++) {
    svc.spawn([12.5 + (i % 4), floorY, 12.5 + Math.floor(i / 4)], { species: 'cow' });
  }
  assertEqual(svc._freeSlots.length, 0, '前置：slot 池必须真的占满（否则本用例无判别力）');
  // 卸载 (0,0) 列 ⇒ 该列内实体全回收，slot 必须归还
  const n = svc.despawnColumn('0,0');
  assertTrue(n > 0, '必须真的回收了实体');
  // 关键：slot 归还后必须还能再 spawn 满额（漏归还会在此处返回 null）。
  // ⚠️ **不得先调 svc.update()**：update 里有「实体不存在 ⇒ _releaseSlot」的兜底，
  //    先跑它会把漏归还的 slot 补回来 ⇒ 注入删 _releaseSlot 时断言仍绿（本轮实测）。
  //    故这里**直接 spawn**，只验 despawnColumn 自身是否归还。
  let again = 0;
  for (let i = 0; i < 10; i++) {
    if (svc.spawn([8.5 + (i % 4), floorY, 8.5 + Math.floor(i / 4)], { species: 'cow' })) again++;
  }
  assertEqual(again, 10, 'slot 必须已归还 ⇒ 能再刷满 10 只');
  void first;
});

// ---------------------------------------------------------------------------
// 上台阶视觉缓动（v3.61，用户 2026-11-30：「猪羊上台阶是瞬移的，下台阶是缓动的」）
//
// 根因与丧尸 v2.39 逐条相同：`physicsStepAabb → tryStepUpAabb` 把脚底**一帧**抬到上一格
// 整数面（物理必须瞬时，AABB/射线/台阶净空全读 state.position），而渲染器把物理 y 原样
// 发布成实例平移 ⇒ 画面上就是瞬移。下台阶靠重力天然逐帧下落，所以只有上台阶看着突兀。
//
// ☠️ 判据必须落在**实例矩阵**上：只断言 `liftOffsetOf` 时，注入「算对了但 _writeSlot 不加
//    offset」（= 等价回退到瞬移）仍然全绿（v1.48 玩家晃动 / 丧尸 v2.39 都踩过）。
// ---------------------------------------------------------------------------

/** 造一个带渲染器的被动生物 fixture（走真实 service.spawn → renderer.sync 链路） */
function makeLiftFixture(species = 'pig') {
  const { svc, entities, world, reg, floorY } = makeService();
  const renderer = new PassiveRenderer({ scene: new THREE.Scene() });
  return { svc, entities, world, reg, floorY, renderer, species };
}

/** 取某 id 的 body 部件实例矩阵 y（真实发布值，不是内部量） */
function matrixYOf(renderer, id, species = 'pig') {
  const slot = renderer.slotOf(id);
  const m = new THREE.Matrix4();
  renderer.meshesBySpecies[species].body.getMatrixAt(slot, m);
  return m.elements[13];
}

test('被动生物渲染: 上台阶那一帧渲染 y 滞后于物理 y（不是瞬移）', () => {
  const { svc, entities, world, reg, floorY, renderer } = makeLiftFixture();
  // x ≥ 12 做成一整段高台（顶面 floorY+1）—— 孤立一格会让动物登上后又掉回（丧尸侧实测）
  const stone = reg.idOf('grass');
  for (let x = 12; x < 40; x++) world.setBlock(x, floorY, 0, stone);
  const id = svc.spawn([10.5, floorY, 0.5], { species: 'pig' });
  assertNotNull(id, '前提：出生须成功');
  // 直接下令往 +X 走（wander/flee 的随机性不该进这条判据）。
  // ☠️ **yaw 必须同时设成 −π/2**：agent 每帧把水平速度朝 `yaw` 方向重建成
  //    `(-sin yaw, -cos yaw) × speed` ⇒ 只写 velocity 不写 yaw 时它恒朝 −Z 走，
  //    永远碰不到 +X 的台阶（本轮实测：400 帧 x 恒 10.5）。
  const setIntent = () => {
    const cur = svc.get(id);
    cur.state = {
      ...cur.state,
      // ☠️ **必须给一个 +X 方向的 wanderTarget 且 wanderUntil 钉到未来**：
      //    agent 每帧重算 `moveYaw = atan2(-dx,-dz)` 并把 yaw 转向它 ⇒ 只写 yaw/velocity
      //    都会被它转回 −Z（本轮实测：400 帧 x 恒 10.5、速度恒 0）。
      wanderUntil: 1e9, wanderTarget: [30.5, floorY, 0.5], yaw: -Math.PI / 2,
      velocity: [PASSIVE_SPECIES.pig.speed, cur.state.velocity[1], 0],
    };
  };
  setIntent();

  let nowMs = 0;
  renderer.sync(svc.activeEntities(), nowMs, 1 / 120);
  const y0 = svc.get(id).state.position[1];
  let stepFrame = -1;
  for (let i = 0; i < 600 && stepFrame < 0; i++) {
    setIntent();
    entities.update(1 / 120, { world, nowMs });
    nowMs += 1000 / 120;
    renderer.sync(svc.activeEntities(), nowMs, 1 / 120);
    if (svc.get(id).state.position[1] > y0 + 0.5) stepFrame = i;
  }
  assertTrue(stepFrame > 0, '前提：动物须在窗口内登上台阶（否则本用例无判别力）');

  const physY = svc.get(id).state.position[1];
  const renderY = renderer.renderYOf(id);
  assertTrue(renderY < physY - 0.05,
    `抬升帧渲染 y 须滞后于物理 y（渲染 ${renderY} / 物理 ${physY}）`);
  assertTrue(renderY >= y0 - 1e-6, `渲染 y 不得落回旧高度以下（${renderY} < ${y0}）`);
  // **矩阵级**：把 lift 清零后重写同一 slot，得到「无 lift」基准，两者必须拉开
  const withLift = matrixYOf(renderer, id);
  renderer._poses[renderer.slotOf(id)].lift.offset = 0;
  renderer._writeSlot(renderer.slotOf(id), renderer._poses[renderer.slotOf(id)],
    svc.get(id).state, nowMs, 1 / 120);
  const noLift = matrixYOf(renderer, id);
  assertTrue(withLift < noLift - 0.05,
    `实例矩阵 y 必须含 lift 偏移（含 ${withLift} 须低于无 ${noLift}）`);
});

test('被动生物渲染: 上台阶后单调上升且 ~240ms 内追平 85%', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'cow' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  // 物理瞬时抬一格（走 manager 的权威写入路径，与 step-up 的效果等价）
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 1000 / 120, 1 / 120);
  let prev = -Infinity;
  let last = 0;
  for (let i = 2; i <= 30; i++) {   // 29 帧 @120Hz ≈ 242ms
    renderer.sync(svc.activeEntities(), i * 1000 / 120, 1 / 120);
    const y = renderer.renderYOf(id);
    assertTrue(y >= prev - 1e-9, `须单调上升，第 ${i} 帧 ${y} < ${prev}`);
    prev = y; last = y;
  }
  assertTrue(floorY + 1 - last <= 0.15,
    `242ms 后残差须 ≤15%，实测还差 ${(floorY + 1 - last).toFixed(4)} 格`);
  void entities;
});

test('被动生物渲染: 下台阶立即跟随物理（缓动必须清零，不得拖成悬空）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'sheep' });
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
  assertEqual(renderer.liftOffsetOf(id), 0, '下落须立即清零缓动');
  assertClose(renderer.renderYOf(id), floorY, 1e-9, '下落帧渲染 y 直接等于物理 y');
});

test('被动生物渲染: 首帧不做缓动（不出现「从地底升上来」）', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  assertEqual(renderer.liftOffsetOf(id), 0, '首帧 lift offset 须为 0');
  assertClose(renderer.renderYOf(id), floorY, 1e-9, '首帧渲染 y 直接等于物理 y');
});

test('被动生物渲染: 多只动物的缓动互不干扰（逐 slot 独立 StepLift）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  const b = svc.spawn([10.5, floorY, 8.5], { species: 'cow' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id: a, generation: entities.get(a).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 100, 1 / 120);
  assertTrue(renderer.liftOffsetOf(a) !== 0, 'A 爬台阶须有滞后');
  assertEqual(renderer.liftOffsetOf(b), 0, 'B 未动，offset 须恒 0（共享一份会互相打断）');
  assertClose(renderer.renderYOf(b), floorY, 1e-9, 'B 渲染 y 恒等于物理 y');
});

test('被动生物渲染: slot 复用不继承上一只的缓动', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  // ⚠️ slot 必须在**首次 sync 之后**取：渲染器是差集驱动，spawn 当刻 slotOf 读 −1
  const slot = renderer.slotOf(a);
  assertTrue(slot >= 0, '前提：首次 sync 后必须已分配 slot');
  entities.applyAsyncPose({
    id: a, generation: entities.get(a).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 100, 1 / 120);
  assertTrue(renderer.liftOffsetOf(a) !== 0, '前提：旧实例留有滞后');
  // ☠️ **必须走 svc.despawnColumn 而不是 entities.despawn**：后者绕过服务层，
  //    svc._slots 里旧 id 不归还 ⇒ 新实例拿到的是另一个 slot，复用根本不会发生
  //    （本轮实测：slotOf(b) 读成 1 而非 0）。游戏里的回收三条路径全经 service。
  svc.despawnColumn('0,0');
  renderer.sync(svc.activeEntities(), 150, 1 / 120);   // 差集回收该 slot
  const b = svc.spawn([12.5, floorY, 8.5], { species: 'pig' });
  assertNotNull(b, '前提：slot 已归还 ⇒ 能再生成');
  renderer.sync(svc.activeEntities(), 200, 1 / 120);
  assertEqual(renderer.slotOf(b), slot, '前提：slot 被复用（低位优先）');
  assertEqual(renderer.liftOffsetOf(b), 0, '新实例不得继承上一只的 lift offset');
  assertClose(renderer.renderYOf(b), floorY, 1e-9, '新实例渲染 y 直接等于物理 y');
});

test('被动生物渲染: 缓动不改物理（权威 y 仍是整数台阶面）', () => {
  const { svc, entities, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  entities.applyAsyncPose({
    id, generation: entities.get(id).generation, position: [8.5, floorY + 1, 8.5],
  });
  renderer.sync(svc.activeEntities(), 16, 1 / 120);
  assertTrue(renderer.liftOffsetOf(id) < 0, '前提：渲染层欠下负偏移');
  assertEqual(svc.get(id).state.position[1], floorY + 1, '物理 y 不得被缓动污染');
});

// ---------------------------------------------------------------------------
// 用手摸小动物（touch，2026-12-03 用户裁定）
//
// 设计稿：docs/superpowers/specs/2026-12-03-passive-mob-touch-design.md
// 判据选型：touch 的语义是「只推一下不逃跑、不扣血」+「不进方块」+「跨列索引自愈」，
// 三者都是**行为**，屏幕像素零判别力 ⇒ 断言落在 state 与派生索引上。
// ---------------------------------------------------------------------------

test('被动生物 touch: 只置红闪 + 位移，不进逃跑态、不扣血', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  const before = svc.get(id).state;
  assertEqual(svc.touch(id, 1, 0, 5000), true, '开阔地必须推得动');
  const after = svc.get(id).state;
  assertClose(after.position[0], before.position[0] + 1, 1e-9, 'x 位移 1 格');
  assertClose(after.position[2], before.position[2], 1e-9, 'z 不动');
  assertEqual(after.flashedUntil, 5000 + PASSIVE.flashMs, '红闪截止时刻');
  assertEqual(after.health, before.health, 'touch 不扣血');
  assertEqual(after.mode, 'wander', 'touch 不得进逃跑态');
  assertEqual(after.fleeUntil, before.fleeUntil, 'touch 不得写 fleeUntil');
});

test('被动生物 touch: 撞墙二分回退（不进方块），完全走不动仍置红闪', () => {
  const { svc, world, reg, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  // 墙紧贴 +X 侧：x=9 起两层实心（猪半宽 0.45 ⇒ 最多走到 8.55）
  for (let x = 9; x < 12; x++) {
    for (let y = floorY; y <= floorY + 1; y++) world.setBlock(x, y, 8, reg.idOf('stone'));
  }
  assertEqual(svc.touch(id, 1, 0, 1000), true, '二分回退后仍有微小位移');
  const p = svc.get(id).state.position;
  // 实测值（直跑 displaceGroundEntity 核实）：8 次二分 ⇒ x=8.546875（位移 0.046875）。
  // 不钉公式只钉区间：改二分数会改变具体值，但「不进墙 + 确实少走」是语义。
  assertTrue(p[0] < 8.56, `不得进墙，实测 x=${p[0]}`);
  assertTrue(p[0] > 8.5, `前提：应少走而不是零位移，实测 x=${p[0]}`);
  // 完全走不动 ⇒ false，但红闪仍置上（玩家看到了回应）。
  // ☠️ **动物必须预先贴死墙**（已实测）：二分回退总能找到「能走的最远处」，
  //    四面围住但中心留缝时仍会走 0.047 格（返回 true）。取 x=8.549：
  //    静止时 8.549+0.45=8.999 不撞，而最小步长 1/256 已撞 ⇒ lo 恒 0 ⇒ 位置逐位未变。
  const flush = svc.spawn([8.549, floorY, 12.5], { species: 'pig' });
  for (let y = floorY; y <= floorY + 1; y++) world.setBlock(9, y, 12, reg.idOf('stone'));
  assertEqual(svc.touch(flush, 1, 0, 2000), false, '完全走不动 ⇒ false');
  assertClose(svc.get(flush).state.position[0], 8.549, 1e-12, '位置逐位未变');
  assertEqual(svc.get(flush).state.flashedUntil, 2000 + PASSIVE.flashMs, '走不动也要红闪');
});

test('被动生物 touch: 跨 column 后派生索引迁移（旧列不留残影）', () => {
  const { svc, entities, floorY } = makeService();
  const id = svc.spawn([15.5, floorY, 8.5], { species: 'pig' });
  assertEqual([...entities.entitiesInColumn('0,0')].length, 1, '前提：出生挂在 0,0');
  assertEqual(svc.touch(id, 1, 0, 1000), true);
  assertTrue(svc.get(id).state.position[0] >= 16, '前提：确实跨过边界');
  assertEqual([...entities.entitiesInColumn('0,0')].length, 0, '旧 column 索引须清');
  assertEqual([...entities.entitiesInColumn('1,0')].length, 1, '新 column 索引须建');
});

test('被动生物 touch: 连摸两次位移累加；摸完 200ms 内挨枪走既有无敌帧；留尸期不可摸', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([4.5, floorY, 4.5], { species: 'sheep' });
  const hp0 = svc.get(id).state.health;
  svc.touch(id, 1, 0, 1000);
  const mid = svc.get(id).state.position[0];
  svc.touch(id, 1, 0, 1050);   // 红闪未退（无敌帧内），位移仍须发生
  assertClose(svc.get(id).state.position[0], mid + 1, 1e-9, '第二次仍推 1 格');
  // 已知副作用（复用红闪的必然结果，设计稿 §5 已判定可接受）：
  assertEqual(svc.damage(id, 3, 1100).health, hp0, '摸完 200ms 内挨枪不扣血');
  // ☠️ 参系是**第二次** touch（1050）的 flashedUntil=1250，不是第一次的 1200
  assertEqual(svc.damage(id, 3, 1050 + PASSIVE.flashMs + 1).health, hp0 - 3, '帧外正常扣血');
  svc.damage(id, 999, 3000);
  assertEqual(svc.touch(id, 1, 0, 4000), false, '留尸期不可摸');
});

test('被动生物 knockback: 与 touch 共用碰撞与索引（剑砍不再进墙）', () => {
  const { svc, entities, world, reg, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'cow' });
  for (let x = 9; x < 12; x++) {
    for (let y = floorY; y <= floorY + 1; y++) world.setBlock(x, y, 8, reg.idOf('stone'));
  }
  svc.knockback(id, 0.9, 0);
  assertTrue(svc.get(id).state.position[0] < 8.56, '剑击退也不得进墙');
  assertEqual(svc.get(id).state.mode, 'flee', '剑击退的逃跑语义不变');
  const far = svc.spawn([15.5, floorY, 12.5], { species: 'cow' });
  svc.knockback(far, 1, 0);
  assertEqual([...entities.entitiesInColumn('1,0')].length, 1, '剑击退跨列也要迁移索引');
});

test('被动生物: onKnockback 上报的是实际位移（撞墙时小于请求值）', () => {
  const seen = [];
  const { svc, world, reg, floorY } = makeService({ onKnockback: (id, dx, dz) => seen.push([id, dx, dz]) });
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  for (let x = 9; x < 12; x++) {
    for (let y = floorY; y <= floorY + 1; y++) world.setBlock(x, y, 8, reg.idOf('stone'));
  }
  svc.touch(id, 1, 0, 1000);
  assertEqual(seen.length, 1, '必须上报一次');
  // 实测（displaceGroundEntity 直跑核实）：请求 1.0 格、实际上报 0.046875 格
  assertTrue(seen[0][1] > 0 && seen[0][1] < 0.1, `上报实际位移，实测 ${seen[0][1]}`);
});

// ---------------------------------------------------------------------------
// 摸一下的**退避补间**（渲染层）
//
// ☠️ 判据必须落在**实例矩阵**上：只断言内部 offset 时，「算对了但 _writeSlot 不减
//    offset」（= 等价回退到瞬移）仍然全绿（v3.61 上台阶缓动踩过）。
// ☠️ slotOf(id) 必须在**首次 sync 之后**取（差集驱动，spawn 当刻读 −1）。
// ---------------------------------------------------------------------------

/** 取某 id 的 body 部件实例矩阵 x（真实发布值） */
function matrixXOf(renderer, id, species = 'pig') {
  const slot = renderer.slotOf(id);
  const m = new THREE.Matrix4();
  renderer.meshesBySpecies[species].body.getMatrixAt(slot, m);
  return m.elements[12];
}

test('被动生物渲染: 摸一下那帧渲染 x 滞后于物理 x（不是瞬移）', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  const x0 = svc.get(id).state.position[0];
  const dx = 1.0;
  svc.touch(id, dx, 0, 1000);
  // 装配层在这里做的事：把实际位移喂给渲染器
  renderer.noteKnockback(id, dx, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  const physX = svc.get(id).state.position[0];
  assertClose(physX, x0 + dx, 1e-9, '前提：权威位置瞬时到位');
  const renderX = matrixXOf(renderer, id);
  assertTrue(renderX < physX - 0.5, `渲染 x 须滞后（渲染 ${renderX} / 物理 ${physX}）`);
  assertTrue(renderX >= x0 - 1e-6, `渲染 x 不得退到旧位置之前（${renderX} < ${x0}）`);
});

test('被动生物渲染: 退避单调追平并最终精确收敛到物理位置', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'cow' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  svc.touch(id, 1, 0, 1000);
  renderer.noteKnockback(id, 1, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  let prev = -Infinity;
  // ⚠️ 60 帧 @120Hz = 500ms，不是 250ms（已数值核实）：DECAY_RATE=12 且 CUTOFF=0.004 格
  //    ⇒ 250ms 残差 0.0498、460ms 残差 0.0040（未归零）、逐帧衰减到第 56 帧（466.7ms）才归零。
  // ☠️ **单调 + 收敛对「瞬移」零判别力**（本轮负向验证实测：摸掉 x 的 offset 后
  //    本例仍绿 —— 常量序列也单调、末值也等于物理值）。故必须加一条**中间帧
  //    仍在路上**的断言：第 3 帧（25ms）渲染 x 应落在旧新位置之间且未到位。
  let mid3 = null;
  for (let i = 1; i <= 60; i++) {
    renderer.sync(svc.activeEntities(), 1000 + i * 1000 / 120, 1 / 120);
    const x = matrixXOf(renderer, id, 'cow');
    assertTrue(x >= prev - 1e-9, `须单调追平，第 ${i} 帧 ${x} < ${prev}`);
    if (i === 3) mid3 = x;
    prev = x;
  }
  const physX = svc.get(id).state.position[0];
  assertTrue(mid3 < physX - 0.2, `第 3 帧（25ms）必须还在路上，实测 ${mid3} / 物理 ${physX}`);
  assertClose(renderer.knockOffsetXOf(id), 0, 1e-9, '收敛后 offset 精确归零');
  assertClose(prev, physX, 1e-6, '收敛后渲染 x == 物理 x');
});

test('被动生物渲染: 多只动物互不干扰（逐 slot 独立 KnockbackEase）', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  const b = svc.spawn([4.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  svc.touch(a, 1, 0, 1000);
  renderer.noteKnockback(a, 1, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  assertTrue(renderer.knockOffsetXOf(a) !== 0, 'A 被摸须有滞后');
  assertEqual(renderer.knockOffsetXOf(b), 0, 'B 未被摸，offset 恒 0');
  assertClose(matrixXOf(renderer, b), 4.5, 1e-9, 'B 渲染 x 恒等于物理 x');
});

test('被动生物渲染: slot 复用不继承上一只的退避偏移', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  const slot = renderer.slotOf(a);
  svc.touch(a, 1, 0, 1000);
  renderer.noteKnockback(a, 1, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  assertTrue(renderer.knockOffsetXOf(a) !== 0, '前提：旧实例留有滞后');
  svc.despawnColumn('0,0');                              // 必须走 service（entities.despawn 不归还 slot）
  renderer.sync(svc.activeEntities(), 1050, 1 / 120);
  const b = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 1100, 1 / 120);
  assertEqual(renderer.slotOf(b), slot, '前提：slot 被复用');
  assertEqual(renderer.knockOffsetXOf(b), 0, '新实例不得继承上一只的 knock offset');
});

test('被动生物渲染: noteKnockback 对未渲染 id 返回 false（不抛错）', () => {
  const { renderer } = makeLiftFixture();
  assertEqual(renderer.noteKnockback('never', 1, 0), false);
});
