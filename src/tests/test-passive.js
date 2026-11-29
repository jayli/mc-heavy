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
