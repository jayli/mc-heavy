// src/tests/test-nuke-wiring.js — 核弹的三条点燃路径 + 引爆结算接线（Tier 1，Node 可跑）
//
// 覆盖四个**跨系统**行为，四者都不会有任何报错，只会在玩法上静默失效：
//   ① `_applyExplosion` 的 `destroy` 列表**必须过滤 nuke** —— 漏了则 `tntDamage=true` 时
//      TNT 直接把核弹从世界删了，既不爆炸也不走 5 秒引信；
//   ② 5×5×5 内（不在 `destroy` 里）的 nuke 也必须点燃；
//   ③ `_detonateNuke` 的实体遍历**必须是快照** —— 活迭代器在「删除尚未访问的项」时
//      会漏访（实测：4 个实体只访问到 a,d）；
//   ④ `entityBodyCenter` 抽取必须是**逐字搬运** —— 顺手「统一」成 `height/2` 会让
//      飞龙（体心语义）偏半个身位，`tests/enemy-wiring.spec.mjs` 的溅射中心门会红。
//
// ⚠️ 与 `test-tnt-chain.js` / `test-firework-wiring.js` 同手法：`Object.create(Game.prototype)`
// 造壳，不构造 DOM/WebGPU。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import { Game } from '../core/game.js';
import { WorldEditor } from '../core/world-editor.js';
import { NukeSystem } from '../core/nuke-system.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { EntityManager } from '../entities/entity-manager.js';
import { probeDefinition } from '../entities/entity-types.js';
import { ZOMBIE } from '../entities/zombies/zombie-config.js';
import { IGNIS, IGNIS_TYPE } from '../entities/ignis/ignis-config.js';
import { GUARDIAN, GUARDIAN_TYPE } from '../entities/guardian/guardian-config.js';
import { SOLDIER, SOLDIER_TYPE } from '../entities/soldiers/soldier-config.js';
import { CREEPER, CREEPER_TYPE } from '../entities/creeper/creeper-config.js';
import { PASSIVE_SPECIES, PASSIVE_TYPE } from '../entities/passive/passive-config.js';
import { NUKE, NUKE_BLOCK_NAME, damageAt } from '../voxel/nuke.js';
import { Player } from '../player/player.js';

/**
 * 夹具：`Object.create(Game.prototype)` 壳 + 真实 NukeSystem + 真实 EntityManager。
 *
 * ⚠️ **`entities` 与 `blockHitFx` 不可省**：
 *   · `damageEntity` 读 `this.entities.get(id)`；
 *   · 致死走 `_onEntityDeath` → `this.blockHitFx.spawnDeathBurst(...)`（**非可选链**），
 *     漏了会在「半径内实体致死」用例 TypeError。
 * ⚠️ **`canTntDestroyBlocks=true` 与四个 `_tnt*` 字段**是 `_applyExplosion` 用例的前提
 *   （否则 `destroy` 列表根本不被消费，负向验证无判别力；`_tntExploded++` 得 NaN）。
 */
function makeFixture({ fill = 'air' } = {}) {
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
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const game = Object.create(Game.prototype);
  game.world = world;
  game.registry = registry;
  game.editor = editor;
  game.canTntDestroyBlocks = true;
  game._ignitingTnt = new Set();
  game._tntChain = [];
  game._tntScheduled = new Set();
  game._tntExploded = 0;
  game.zombies = { activeEntities: () => [] };
  game.soldiers = null;
  game.creepers = null;
  game.passives = null;
  game.minecarts = null;
  game.fireworks = null;
  game.cinderFall = null;

  // 记录调用的 stub
  const sounds = [];
  game.audioManager = { play: (id, vol) => sounds.push([id, vol]) };
  game.explosionSprite = { spawn() {} };
  game.explosionRenderer = { burst() {} };
  const deathBursts = [];
  game.blockHitFx = { spawnDeathBurst: (...args) => deathBursts.push(args) };
  const shakes = [];
  game.shake = (amount) => shakes.push(amount);
  const minecartDestroys = [];
  game.minecarts = { destroyInRadius: (center, radius) => minecartDestroys.push([center, radius]) };
  const fxDetonates = [];
  game.nukeFx = { detonate: (center, nowMs) => fxDetonates.push([center, nowMs]), meshes: [] };
  // 引信红闪叠加层的记录 stub（形状与真实 `NukeFuseFlashOverlay` 一致）。
  // ⚠️ `sync` 必须记快照 —— 装配层传的是数组，存引用会让后续断言读到被改过的值。
  const flashSyncs = [];
  const flashState = { active: 0 };
  game.nukeFuseFlash = {
    sync: (fuses, nowMs) => {
      flashSyncs.push({ fuses: fuses.map((x) => ({ ...x })), nowMs });
      flashState.active = fuses.length;
    },
    activeCount: () => flashState.active,
    meshes: () => [],
  };
  game.camera = { position: { toArray: () => [0, 0, 0] } };

  // 真实 EntityManager + 记录伤害。
  // ⚠️ **类型必须既是已注册的、又要在 `WEAPON_HITTABLE_TYPES` 里** —— 夹具只有
  // `probeDefinition`，而 `probe` 不在可击中名单（会被 `_detonateNuke` 的类型过滤跳过
  // ⇒ 集合非空但一个都打不到，断言恒真 = 无效盲区）。故把同一份 definition 注册到
  // `zombie` 名下（它在名单里），state 形状不变（只有 position）。
  const entities = new EntityManager();
  entities.registerType('zombie', probeDefinition);
  game.entities = entities;
  const damaged = [];
  const killed = new Set();
  /** 逐 id 记录伤害；`kills` 里的 id 被打死（模拟 service 的 despawn）。 */
  game.damageEntity = (id, amount, nowMs) => {
    damaged.push({ id, amount, nowMs });
    if (killed.has(id)) {
      entities.despawn(id, 'dead');   // 致死 → despawn（改底层 Map）
      game._onEntityDeath({ id, type: 'zombie', state: { position: [0, 0, 0] } }, nowMs);
      return { dead: true, health: 0 };
    }
    return { dead: false, health: 100 - amount };
  };
  game._onEntityDeath = (entity, nowMs) => game.blockHitFx.spawnDeathBurst([0, 0, 0], [1, 1, 1], nowMs);

  game.nuke = new NukeSystem({
    world, registry, editor,
    onTick: (x, y, z, p) => game._onNukeTick(x, y, z, p),
    onDetonate: (x, y, z, now) => game._detonateNuke(x, y, z, now),
  });
  game.player = null;
  return {
    game, world, registry, editor, entities, damaged, killed, sounds,
    deathBursts, shakes, minecartDestroys, fxDetonates, flashSyncs,
    nuke: registry.idOf(NUKE_BLOCK_NAME),
  };
}

// ---------------------------------------------------------------- ① 公开点燃入口

test('Game.igniteNuke: nuke 格 → true 并进 nuke 引信表；非 nuke → false', () => {
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  assertEqual(f.game.igniteNuke(8, 20, 8), true);
  assertEqual(f.game.nuke.fuseCount(), 1, '必须进引信表');
  assertEqual(f.game.igniteNuke(8, 20, 8), false, '重复点燃不重置（返回 false）');
  assertEqual(f.game.igniteNuke(9, 20, 8), false, '非 nuke 格 → false');
  assertEqual(f.game.nuke.fuseCount(), 1);
});

test('Game.igniteNuke: this.nuke 缺省 ⇒ false（不抛）', () => {
  const f = makeFixture();
  f.game.nuke = null;
  assertEqual(f.game.igniteNuke(8, 20, 8), false);
});

// ---------------------------------------------------------------- ② TNT → 核弹

test('Game._applyExplosion: tntDamage=true 且 destroy 含 nuke 格 ⇒ nuke 不被删、被点燃', () => {
  const f = makeFixture();
  const { game, world } = f;
  world.setBlock(8, 20, 8, f.nuke);
  const result = {
    center: [8, 20, 8],
    destroy: [{ x: 8, y: 20, z: 8 }, { x: 9, y: 20, z: 8 }],
    chain: [],
  };
  game._applyExplosion(result);
  assertEqual(world.getBlockId(8, 20, 8), f.nuke,
    '☠️ 核弹不得被 TNT 的破坏事务删掉（否则既不爆炸也不走引信）');
  assertEqual(game.nuke.fuseCount(), 1, '必须被点燃（进引信表）');
  assertEqual(world.getBlockId(9, 20, 8), 0, '对照：非核弹格照常被炸掉');
});

test('Game._applyExplosion: 5×5×5 内 nuke（不在 destroy）也点燃', () => {
  const f = makeFixture();
  const { game, world } = f;
  world.setBlock(8, 20, 8, f.nuke);
  world.setBlock(10, 20, 8, f.nuke);   // 距离 2（5×5×5 内），不在 3×3×3 的 destroy 里
  game._applyExplosion({ center: [8, 20, 8], destroy: [], chain: [] });
  assertEqual(game.nuke.fuseCount(), 2, '5×5×5 内的两格都必须点燃');
});

test('Game._applyExplosion: 5×5×5 之外的 nuke 不点燃（半径口径）', () => {
  const f = makeFixture();
  const { game, world } = f;
  world.setBlock(8, 20, 8, f.nuke);
  world.setBlock(11, 20, 8, f.nuke);   // 距离 3 ⇒ 超出 5×5×5
  game._applyExplosion({ center: [8, 20, 8], destroy: [], chain: [] });
  assertEqual(game.nuke.fuseCount(), 1, '只有半径内的被点燃');
});

// ---------------------------------------------------------------- ③ 引爆结算

test('Game._detonateNuke: 自身清空 + blast 登记 + 链式 + 玩家/实体伤害 + 矿车 + 震屏 + 音效', () => {
  const f = makeFixture({ fill: 'air' });
  const { game, world, entities } = f;
  world.setBlock(8, 20, 8, f.nuke);
  world.setBlock(12, 20, 8, f.nuke);   // 链式（距离 4）

  // 玩家：身体中心在半径内（aabb 中心 = y + PLAYER_HEIGHT/2）
  const playerDamages = [];
  game.player = {
    health: 40,
    physics: {
      aabb: () => ({ minX: 8, maxX: 9, minY: 20, maxY: 21.8, minZ: 8, maxZ: 9 }),
    },
  };
  game._damagePlayer = (amount, nowMs) => { playerDamages.push([amount, nowMs]); return 0; };

  // 实体：半径内 3 个（其中 1 个会被打死）+ 半径外 1 个
  // 类型用 `zombie`（夹具把 probeDefinition 注册在它名下；见 makeFixture 的 ⚠️）
  const mk = (id, x) => entities.spawn({ id, type: 'zombie', state: { position: [x, 20, 8] } });
  mk('in1', 9.5); mk('in2', 10.5); mk('in3', 11.5);
  mk('out', 8 + 40);
  assertEqual(entities.count('zombie'), 4, '前提：4 个实体必须真的 spawn 成功');
  f.killed.add('in1');   // 半径内且会被打死（验证快照）

  game._detonateNuke(8, 20, 8, 1000);

  assertEqual(world.getBlockId(8, 20, 8), 0, '核弹自身清空');
  assertEqual(game.nuke.fuseCount(), 1, '链式核弹进引信表');
  assertEqual(game.nuke.activeBlastCount(), 1, 'blast 登记');
  assertEqual(game.nuke.debugState().detonated, 1);

  // 玩家伤害：中心距离 ≈ 0.9（aabb 中心 8.5/20.9/8.5 到爆心 8.5/20.5/8.5）⇒ 满伤害
  assertEqual(playerDamages.length, 1, '_damagePlayer 必须被调一次');
  assertEqual(playerDamages[0][0], NUKE.damageMax, '近中心 = 满伤害');

  // 实体伤害：半径内 3 个全部收到（快照），半径外不受伤
  const hitIds = f.damaged.map((d) => d.id).sort();
  assertEqual(hitIds.join(','), 'in1,in2,in3',
    '☠️ 半径内 3 个实体必须全部收到伤害（活迭代器会漏）');
  // 中心 = 脚底 y + ZOMBIE.height/2（`entityBodyCenter` 对 zombie 的口径）
  for (const d of f.damaged) {
    const dist = d.id === 'in1' ? 1 : d.id === 'in2' ? 2 : 3;
    const want = damageAt(Math.hypot(dist, ZOMBIE.height / 2 - 0.5));
    assertTrue(Math.abs(d.amount - want) < 1e-9,
      `${d.id} 伤害应 = damageAt(hypot(${dist}, ${ZOMBIE.height / 2} − 0.5))（期望 ${want}，实得 ${d.amount}）`);
  }
  assertFalse(f.damaged.some((d) => d.id === 'out'), '半径外实体不得受伤');
  assertEqual(f.deathBursts.length, 1, '致死的实体走死亡爆散');

  // 矿车 / 震屏 / 音效 / 特效
  assertEqual(f.minecartDestroys.length, 1, '矿车 destroyInRadius 调一次');
  assertEqual(f.minecartDestroys[0][1], NUKE.radius, '半径 = NUKE.radius');
  assertEqual(f.shakes.length, 1, '震屏一次');
  assertTrue(f.shakes[0] > 0 && f.shakes[0] <= 1, `震屏量须在 (0,1]（实得 ${f.shakes[0]}）`);
  const soundIds = f.sounds.map((s) => s[0]);
  assertTrue(soundIds.includes('nuke-exp'), '必须播 nuke-exp（用户 2026-12-23 指定的引爆音）');
  assertFalse(soundIds.includes('rain_thunder'), '新素材自带 8.1s 低频长尾，不再叠 rain_thunder');
  assertEqual(f.sounds.length, 1, '引爆只播一声（旧的 explosion + rain_thunder 两层已合并）');
  assertEqual(f.fxDetonates.length, 1, '特效 detonate 调一次');
  assertEqual(f.fxDetonates[0][0].join(','), '8.5,20.5,8.5', '特效中心 = 块中心');
});

test('Game._detonateNuke: 实体遍历必须是快照（活迭代器删未访问项会漏）', () => {
  // ☠️ **实测口径**：删「当前项」时活迭代器不漏（a,b,c,d 全访问到）；
  //   删「尚未访问的项」时才漏 —— 4 个实体只访问到 a,d。
  //   `damageEntity` 致死会 despawn，故快照是必需的；本用例钉它的真实形态。
  const f = makeFixture({ fill: 'air' });
  const { game, world, entities } = f;
  world.setBlock(8, 20, 8, f.nuke);
  game.player = null;
  const ids = ['a', 'b', 'c', 'd'];
  for (const id of ids) entities.spawn({ id, type: 'zombie', state: { position: [9, 20, 8] } });
  assertEqual(entities.count('zombie'), 4, '前提：4 个实体必须真的 spawn 成功');
  // 打死 a 时**连带 despawn 尚未访问的 b、c**（真实 service 的群体回收/连锁 despawn 形态）
  game.damageEntity = (id, amount, nowMs) => {
    f.damaged.push({ id, amount, nowMs });
    if (id === 'a') { entities.despawn('b', 'dead'); entities.despawn('c', 'dead'); }
    return { dead: false, health: 50 };
  };
  game._detonateNuke(8, 20, 8, 1000);
  const seen = f.damaged.map((d) => d.id).sort().join(',');
  assertEqual(seen, 'a,b,c,d',
    '快照必须访问全部 4 个（活迭代器在「删未访问项」时只看到 a,d）');
});

// ---------------------------------------------------------------- ④ entityBodyCenter

test('Game.entityBodyCenter: 6 种 feet 类型 + dragon 中心与既有 inline 口径同值', () => {
  const f = makeFixture();
  const g = f.game;
  const at = [3, 10, 4];
  const c = (type, species) => g.entityBodyCenter({ type, state: { position: at, species } });

  // 期望值逐项从各自 config 常量手算（不 import `tests/enemy-roster.mjs` ——
  // 名册的 passive 行只登记了 pig 的 0.9，不是 passive 全量真值）
  assertEqual(c('zombie')[1], 10 + ZOMBIE.height / 2, 'zombie 脚底语义');
  assertEqual(c(SOLDIER_TYPE)[1], 10 + SOLDIER.height / 2, 'soldier 脚底语义');
  assertEqual(c(IGNIS_TYPE)[1], 10 + IGNIS.height / 2, 'ignis 脚底语义');
  assertEqual(c(GUARDIAN_TYPE)[1], 10 + GUARDIAN.height / 2, 'guardian 脚底语义');
  assertEqual(c(CREEPER_TYPE)[1], 10 + CREEPER.height / 2, 'creeper 脚底语义');
  // passive **逐 species**
  assertEqual(c(PASSIVE_TYPE, 'pig')[1], 10 + PASSIVE_SPECIES.pig.height / 2, 'pig 0.9 ⇒ 0.45');
  assertEqual(c(PASSIVE_TYPE, 'cow')[1], 10 + PASSIVE_SPECIES.cow.height / 2, 'cow 1.4 ⇒ 0.7');
  assertEqual(c(PASSIVE_TYPE, 'sheep')[1], 10 + PASSIVE_SPECIES.sheep.height / 2, 'sheep 1.3 ⇒ 0.65');
  // dragon = 身体中心语义 ⇒ 偏移 0（**不得**被「统一」成 height/2）
  assertEqual(c('dragon')[1], 10, 'dragon 是身体中心语义 ⇒ y + 0');
  // 未知类型回落 0（与既有 inline 三元链的 `: 0` 兜底同口径）
  assertEqual(c('__unknown__')[1], 10, '未知类型回落 0');
  // x/z 原样透传
  assertEqual(c('zombie')[0], 3);
  assertEqual(c('zombie')[2], 4);
});

test('Game.entityBodyCenter: 中心逐位等于 y + 原内联链的 half', () => {
  // 钉住 `entityBodyCenter` 的中心语义与 HEAD 的内联三元链**逐位一致**。
  //
  // ⚠️ **本条不判别 `_cinderBlast` 的取法**（负向实测：把 `_cinderBlast` 改回
  // `entityBodyCenter(e)[1] − ey` 的浮点往返形态，本条照样全绿 —— 因为缺陷在**取法**
  // 而不在 `entityBodyCenter` 本身）。`_cinderBlast` 的边界几何行为由
  // `tests/enemy-wiring.spec.mjs` 的「溅射中心」门盖（已通过）。
  const f = makeFixture();
  const g = f.game;
  // 原内联三元链的逐字复刻（HEAD 版本），只用于比对
  const SPECIES = { pig: 0.9, cow: 1.4, sheep: 1.3 };
  const oldInline = (type, species) => (type === 'zombie' ? ZOMBIE.height / 2
    : type === SOLDIER_TYPE ? SOLDIER.height / 2
      : type === IGNIS_TYPE ? IGNIS.height / 2
        : type === GUARDIAN_TYPE ? GUARDIAN.height / 2
          : type === PASSIVE_TYPE ? (SPECIES[species] ?? 0.9) / 2
            : type === CREEPER_TYPE ? CREEPER.height / 2
              : 0);
  let checked = 0;
  for (const type of ['zombie', SOLDIER_TYPE, IGNIS_TYPE, GUARDIAN_TYPE,
    PASSIVE_TYPE, CREEPER_TYPE, 'dragon', '__unknown__']) {
    for (const species of ['pig', 'cow', 'sheep', '__none__']) {
      for (const y of [-32, -0.5, 0, 0.1, 1, 10, 63.7, 191.999, 1e6, -1e6]) {
        const got = g.entityBodyCenter({ type, state: { position: [3, y, 4], species } });
        const want = y + oldInline(type, species);
        assertEqual(got[1], want,
          `${type}/${species} y=${y}: 中心必须逐位等于 y + 原 inline half（${want}），实得 ${got[1]}`);
        assertEqual(got[0], 3);
        assertEqual(got[2], 4);
        checked++;
      }
    }
  }
  assertTrue(checked >= 300, `必须真的验到足够多组（实得 ${checked}）`);
});

// ---------------------------------------------------------------- ⑤ 引信滴答音效

test('Game._onNukeTick: 播 single-touch，音量按 progress 从 min 升到 max', () => {
  const f = makeFixture();
  f.game._onNukeTick(8, 20, 8, 0);
  f.game._onNukeTick(8, 20, 8, 1);
  assertEqual(f.sounds.length, 2);
  assertEqual(f.sounds[0][0], 'single-touch');
  assertTrue(Math.abs(f.sounds[0][1] - 0.35) < 1e-9, `progress=0 ⇒ 最小音量 0.35（实得 ${f.sounds[0][1]}）`);
  assertTrue(Math.abs(f.sounds[1][1] - 0.6) < 1e-9, `progress=1 ⇒ 最大音量 0.6（实得 ${f.sounds[1][1]}）`);
});

// ---------------------------------------------------------------- ⑦ Player 薄路由

test('Player.igniteNuke: 透传回调返回值并 floor 坐标', () => {
  // 最小 Player 壳（不构造 DOM/WebGPU）—— 只验薄路由的三个契约：
  // ① 回调缺省 ⇒ false；② 返回值透传；③ 坐标 Math.floor。
  const calls = [];
  const player = Object.create(Player.prototype);
  player._onIgniteNuke = null;
  assertEqual(player.igniteNuke(1, 2, 3), false, '回调缺省 ⇒ false');

  player._onIgniteNuke = (x, y, z) => { calls.push([x, y, z]); return true; };
  assertEqual(player.igniteNuke(1.9, 2.1, 3.5), true, '返回值透传');
  assertEqual(calls[0].join(','), '1,2,3', '坐标必须 floor');

  player._onIgniteNuke = () => false;
  assertEqual(player.igniteNuke(1, 2, 3), false, 'false 也透传（已在引信中）');
});

test('Player._scanInteractTarget: 准心指到 nuke ⇒ {kind:"nuke", cell}', () => {
  const f = makeFixture();
  const player = Object.create(Player.prototype);
  player.world = f.world;
  player.registry = f.registry;
  player.target = { blockPos: [8, 20, 8] };
  // 其余扫描分支的方法在壳上不存在 ⇒ 用 stub 让它们返回 null（不改动优先级链的相对顺序）
  player._raycastMinecart = () => null;
  player._pickEntityInteraction = () => null;
  player._switchCellAtTarget = () => null;
  player._fireworkCellAtTarget = () => null;
  player._doorCellAtTarget = () => null;

  assertEqual(player._scanInteractTarget(), null, '前提：空气格不命中');
  f.world.setBlock(8, 20, 8, f.nuke);
  const hit = player._scanInteractTarget();
  assertEqual(hit?.kind, 'nuke', '必须命中 nuke 分支');
  assertEqual(hit.cell.join(','), '8,20,8');
});

// ---------------------------------------------------------------- ⑥ 帧循环入口

test('Game._updateNuke: 推进引信（this.nuke 缺省 ⇒ 静默）', () => {
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  f.game.igniteNuke(8, 20, 8);
  const T0 = performance.now();
  f.game.nuke._fuses.get('8,20,8').dueAt = T0 + NUKE.fuseMs;
  f.game._updateNuke(T0 + NUKE.fuseMs + 1);
  assertEqual(f.game.nuke.debugState().detonated, 1, '到点必须引爆');
  // 缺省
  const g2 = makeFixture().game;
  g2.nuke = null;
  g2._updateNuke(0);   // 不得抛
});

// ---------------------------------------------------------------- ⑦ 引信红闪接线（2026-12-22）

test('Game._updateNuke: 引信中的 nuke 被喂给红闪叠加层（含 litAt）', () => {
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  const T0 = 1000;
  f.game.nuke.ignite(8, 20, 8, T0);
  f.game._updateNuke(T0 + 100);
  assertTrue(f.flashSyncs.length > 0, '必须调过 sync');
  const last = f.flashSyncs[f.flashSyncs.length - 1];
  assertEqual(last.fuses.length, 1, '一条引信');
  assertEqual(last.fuses[0].x, 8);
  assertEqual(last.fuses[0].y, 20);
  assertEqual(last.fuses[0].z, 8);
  assertEqual(last.fuses[0].litAt, T0, 'litAt 必须 = 点燃时刻（由 dueAt − fuseMs 派生）');
  assertEqual(last.fuses[0].dueAt, T0 + NUKE.fuseMs);
});

test('Game._updateNuke: 到期引爆后红闪槽必须清空（不得在空气上留红壳）', () => {
  // ☠️ **顺序是载荷性的**：`_syncNukeFuseFlash` 必须在 `nuke.update()` **之后** ——
  // 到期引爆会在 update 里把 fuse 删掉；先同步会让已爆的格多闪一帧。
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  const T0 = 1000;
  f.game.nuke.ignite(8, 20, 8, T0);
  f.game._updateNuke(T0 + 100);
  assertEqual(f.game.nukeFuseFlash.activeCount(), 1, '引信期内有红闪');
  f.game._updateNuke(T0 + NUKE.fuseMs + 1);
  assertEqual(f.game.nuke.debugState().detonated, 1, '必须已引爆');
  assertEqual(f.game.nukeFuseFlash.activeCount(), 0,
    '引爆后红闪必须立即清空（否则空中留一个红方块）');
});

test('Game._syncNukeFuseFlash: 引信中的格被别人拆掉 ⇒ 不喂给红闪层', () => {
  // 数据层「到期不重验方块是否仍是 nuke」（与 TNT 同口径），但**红闪不得画在空气上**。
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  const T0 = 1000;
  f.game.nuke.ignite(8, 20, 8, T0);
  f.game._updateNuke(T0 + 100);
  assertEqual(f.game.nukeFuseFlash.activeCount(), 1);
  // 别的爆炸把这格删了（引信仍在表里 —— 数据层不重验）
  f.world.setBlock(8, 20, 8, 0);
  assertEqual(f.game.nuke.fuseCount(), 1, '引信仍在（数据层口径不变）');
  f.game._updateNuke(T0 + 200);
  assertEqual(f.game.nukeFuseFlash.activeCount(), 0,
    '方块已不是 nuke ⇒ 不得画红闪（幽灵红壳）');
});

test('Game._updateNuke: 空引信表走快路径，但残留槽仍被清掉', () => {
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  const T0 = 1000;
  f.game.nuke.ignite(8, 20, 8, T0);
  f.game._updateNuke(T0 + 100);
  assertEqual(f.game.nukeFuseFlash.activeCount(), 1);
  // 直接清引信表（模拟 reset / 关卡切换）
  f.game.nuke.reset();
  const before = f.flashSyncs.length;
  f.game._updateNuke(T0 + 200);
  assertEqual(f.game.nukeFuseFlash.activeCount(), 0, '残留槽必须被清');
  assertTrue(f.flashSyncs.length > before, '有残留时必须真的调一次 sync([])');
  // 再调一次：已无残留 ⇒ 不再调 sync（快路径）
  const mid = f.flashSyncs.length;
  f.game._updateNuke(T0 + 300);
  assertEqual(f.flashSyncs.length, mid, '无残留的空表不得每帧调 sync（快路径）');
});

test('Game._syncNukeFuseFlash: nukeFuseFlash 缺省 ⇒ 静默不抛', () => {
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  f.game.nuke.ignite(8, 20, 8, 1000);
  f.game.nukeFuseFlash = null;
  f.game._updateNuke(1100);   // 不得抛
  assertEqual(f.game.nuke.fuseCount(), 1, '引信推进不受影响');
});

test('NukeSystem.fuseList: 返回快照（调用方改它不影响引信表）', () => {
  const f = makeFixture();
  f.world.setBlock(8, 20, 8, f.nuke);
  f.game.nuke.ignite(8, 20, 8, 1000);
  const list = f.game.nuke.fuseList();
  assertEqual(list.length, 1);
  list[0].x = 999;
  list.length = 0;
  assertEqual(f.game.nuke.fuseCount(), 1, '改快照不得影响引信表');
  assertEqual(f.game.nuke.fuseList()[0].x, 8);
});

test('NukeSystem.fuseList: 空表返回共享冻结快照（零分配早退，且不可被污染）', () => {
  const f = makeFixture();
  const a = f.game.nuke.fuseList();
  const b = f.game.nuke.fuseList();
  assertEqual(a.length, 0);
  assertTrue(a === b, '空表必须返回同一个共享数组（不得每帧新建）');
  assertTrue(Object.isFrozen(a), '共享快照必须冻结（调用方误写不得污染下一次调用）');
  // 有引信后必须返回新数组（不是那个冻结的空数组）
  f.world.setBlock(8, 20, 8, f.nuke);
  f.game.nuke.ignite(8, 20, 8, 1000);
  const c = f.game.nuke.fuseList();
  assertEqual(c.length, 1);
  assertTrue(c !== a, '非空表必须是新数组');
});
