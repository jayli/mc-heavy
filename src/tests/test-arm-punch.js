// src/tests/test-arm-punch.js — 徒手击打（手臂打丧尸 / 苦力怕 / soldier）的**接线**（2026-12-09）
//
// 用户裁定：① 每击打一次扣 1 血；② 退避一格（与剑的击退同一实现，移植到手臂）；
//          ③ 射程 10 格（与小动物一致）。
//
// ⚠️ **为什么单独一个文件**：构造真实 `Player`（`_bindInput` 挂 window 监听）⇒ 需要 DOM，
// **不在 `UNIT_NODE_SAFE` 白名单里**，只在 `index.html` 注册（浏览器档）。
//
// ⚠️ **判据必须走玩家真实入口 `digBlock()`**（M7 教训：只测 API 的用例全绿却漏主路径缺陷）——
// 接线点就在 `digBlock` 的分流里，漏接是**静默**的：挖块照旧、敌人毫无反应。
//
// ⚠️ **三条注入都要接**：`entities`（射线用）、`onPunchEntity`（真正执行）、
// `passives` + `onTouchPassive`（摸动物那条既有路径，用于验「打优先于摸」）。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertNotNull } from './assert.js';
import { Player } from '../player/player.js';
import { raycastVoxel } from '../player/raycast.js';
import { Game } from '../core/game.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { EntityManager } from '../entities/entity-manager.js';
import { PASSIVE } from '../entities/passive/passive-config.js';
import { passiveDefinition, PassiveService } from '../entities/passive/passive-system.js';
import { ZombieService, zombieDefinition } from '../entities/zombies/zombie-system.js';
import { CreeperService, creeperDefinition } from '../entities/creeper/creeper-system.js';
import { SoldierService, soldierDefinition } from '../entities/soldiers/soldier-system.js';
import { CREEPER, CREEPER_TYPE } from '../entities/creeper/creeper-config.js';
import { SOLDIER, SOLDIER_TYPE } from '../entities/soldiers/soldier-config.js';
import { ZOMBIE } from '../entities/zombies/zombie-config.js';
import { ARM_HITTABLE_TYPES, PICKAXE_HITTABLE_TYPES, ARM_PUNCH, probeDefinition } from '../entities/entity-types.js';
import { ARM_HIT_SOUND, SOUND_VOLUMES } from '../render/audio-config.js';

const EYE_HEIGHT = 1.62;

function assertClose(actual, expected, tol, message = '') {
  if (!(Math.abs(actual - expected) <= tol)) {
    throw new Error(`${message ? message + ': ' : ''}Expected ~${expected} (±${tol}), got ${actual}`);
  }
}

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 记录调用的 fake editor（同时写 world，与真实编辑器同）。照 test-passive-touch.js */
function makeEditor(world) {
  return {
    calls: [],
    setBlock(c) {
      this.calls.push(c);
      world.setBlock(c.x, c.y, c.z, c.id, c.meta ?? 0);
      return { changes: [c] };
    },
    setBlocks(cs) { this.calls.push(...cs); return { changes: cs }; },
    setBlockEntity(r) { this.calls.push(r); },
    subscribe: () => () => {},
  };
}

/**
 * 平坦草地世界 + 真实 EntityManager/四个 Service + Game 壳 + 真实 Player。
 * 地面在 y=Y（grass），脚底 floorY=Y+1；x/z ∈ [-16,32) 三列已加载。
 *
 * ⚠️ **`world.hasColumn` 与 `getColumn` 都在**（丧尸/士兵 spawn 读前者，苦力怕/被动读后者），
 * 夹具必须两者都满足，否则生成静默返回 null。
 */
function makeFixture() {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const Y = WORLD_MIN_Y + 8;
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      col.state = 'ready';
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) col.blocks[blockIndex(lx, Y, lz)] = reg.idOf('grass');
      }
      world.add(col);
    }
  }
  const floorY = Y + 1;
  const editor = makeEditor(world);
  const entities = new EntityManager();
  entities.registerType('zombie', zombieDefinition);
  entities.registerType(CREEPER_TYPE, creeperDefinition);
  entities.registerType(SOLDIER_TYPE, soldierDefinition);
  entities.registerType('passive', passiveDefinition);
  entities.registerType('probe', probeDefinition);
  // 丧尸 service 不注入 pool ⇒ 不发 AI RPC（纯 fixture），AI 意图不会污染位移断言。
  const zombies = new ZombieService({ entities, world });
  const creepers = new CreeperService({ entities, world });
  const soldiers = new SoldierService({ entities, world });
  const passives = new PassiveService({ entities, world });

  // Game 壳：punchEntity / touchPassive 只读 entities / 各 service / player.physics.pos
  // （照 test-passive-touch.js 的手法）。
  const game = Object.create(Game.prototype);
  game.entities = entities;
  game.zombies = zombies;
  game.creepers = creepers;
  game.soldiers = soldiers;
  game.passives = passives;
  // ☠️ **死亡接线要能真跑**（`_onEntityDeath` 里的 `blockHitFx.spawnDeathBurst` 不是可选链）——
  // 不桩它时「打死」类用例会因 TypeError 红，而不是因行为断言红。
  const bursts = [];
  game.blockHitFx = { spawnDeathBurst: (pos, color) => { bursts.push({ pos, color }); } };
  // 记录 `play(id, volume)` 的 fake AudioManager（照 test-passive-touch.js 的 makeAudioSpy）。
  // ⚠️ 只实现 `play` —— 多写一份会让「漏调的别的方法」静默逃过。
  const plays = [];
  game.audioManager = { play: (id, volume) => { plays.push({ id, volume }); return true; } };

  const ignited = [];
  const player = new Player({
    world, registry: reg, editor,
    canvas: { addEventListener: () => {}, removeEventListener: () => {}, requestPointerLock: () => {} },
    camera: new THREE.PerspectiveCamera(),
    scheduler: null,
    passives,
    onTouchPassive: (id) => game.touchPassive(id),
    entities,
    onPunchEntity: (id) => game.punchEntity(id),
    onIgniteTnt: (x, y, z) => { ignited.push([x, y, z]); return true; },
  });
  game.player = player;
  return {
    player, game, entities, world, reg, editor, floorY, ignited, bursts, plays,
    zombies, creepers, soldiers, passives,
  };
}

/**
 * 把玩家放到 (x, floorY, z) 并朝 `dir` 看，**同帧重算相机姿态 + 真实 DDA target**
 * （与 `Player.setTestAim` 同款流程，但这里连位置一起摆）。
 */
function aimFrom(f, x, z, dir) {
  const { player, world, floorY } = f;
  player.physics.pos.x = x;
  player.physics.pos.y = floorY;
  player.physics.pos.z = z;
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  player.yaw = Math.atan2(-dir[0], -dir[2]);
  player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, Math.asin(dir[1] / len)));
  const camY = floorY + EYE_HEIGHT;
  player.camera.position.set(x, camY, z);
  player.camera.rotation.set(0, 0, 0);
  player.camera.rotateY(player.yaw);
  player.camera.rotateX(player.pitch);
  const fwd = new THREE.Vector3(0, 0, -1).applyEuler(player.camera.rotation);
  const r = raycastVoxel(world, [x, camY, z], [fwd.x, fwd.y, fwd.z], 40);
  player.target = r.hit ? r : null;
  return player.target;
}

/** 三类敌人的生成表（`kind` 同时用作用例名与诊断） */
const KINDS = [
  {
    kind: 'zombie', type: 'zombie', height: ZOMBIE.height, health: ZOMBIE.health,
    spawn: (f, pos) => f.zombies.spawn(pos),
    get: (f, id) => f.entities.get(id),
  },
  {
    kind: 'creeper', type: CREEPER_TYPE, height: CREEPER.height, health: CREEPER.health,
    spawn: (f, pos) => f.creepers.spawn(pos),
    get: (f, id) => f.entities.get(id),
  },
  {
    kind: 'soldier', type: SOLDIER_TYPE, height: SOLDIER.height, health: SOLDIER.health,
    spawn: (f, pos) => f.soldiers.spawn(pos),
    get: (f, id) => f.entities.get(id),
  },
];

// ---------------------------------------------------------------- 常量权威

test('徒手击打: ARM_HITTABLE_TYPES = 丧尸/苦力怕/士兵，ARM_PUNCH = 1 血 / 10 格 / 退 1 格', () => {
  // 用户裁定逐项钉住。☠️ **不得写成「从 WEAPON_HITTABLE_TYPES 过滤」** ——
  // 被动生物是「摸」不是「打」，三个 Boss 用户本轮没要求。
  assertEqual([...ARM_HITTABLE_TYPES].join(','), 'zombie,creeper,soldier');
  assertEqual(ARM_PUNCH.damage, 1, '每击扣 1 血');
  assertEqual(ARM_PUNCH.range, 10, '射程 10 格（与小动物一致）');
  assertEqual(ARM_PUNCH.knockbackDistance, 1.0, '退避一格');
});

test('镐子 touch 清单: 手臂三类 + 三个 Boss；passive 不在内（2026-12-09 用户第二轮裁定）', () => {
  assertEqual([...PICKAXE_HITTABLE_TYPES].join(','),
    'zombie,creeper,soldier,dragon,ignis,guardian', '镐子能 touch 七类');
  assertEqual([...ARM_HITTABLE_TYPES].join(','), 'zombie,creeper,soldier', '手臂仍只三类（不被污染）');
  assertFalse(PICKAXE_HITTABLE_TYPES.includes('passive'), 'passive 是摸不是打，不进表');
});

// ---------------------------------------------------------------- 主路径（逐类型）

for (const k of KINDS) {
  test(`徒手击打 ${k.kind}: 走 digBlock 主路径 ⇒ 扣 1 血 + 退避一格 + 红闪 + 零方块写入`, () => {
    const f = makeFixture();
    const { player, world, reg, editor, floorY } = f;
    // 敌人在 +Z 方向 5 格外；身后立一块 stone（视线继续延伸会命中它）
    const id = k.spawn(f, [8.5, floorY, 13.5]);
    assertNotNull(id, `前提：${k.kind} 须生成成功`);
    world.setBlock(8, floorY, 15, reg.idOf('stone'));
    // 瞄准身体中心（眼高 1.62 ⇒ dy = height/2 − 1.62）
    const target = aimFrom(f, 8.5, 8.5, [0, k.height / 2 - EYE_HEIGHT, 5]);
    assertNotNull(target, '前提：射线须命中方块（否则「零写入」是恒真）');
    const e0 = k.get(f, id);
    assertNotNull(e0, '前提：实体须在 EntityManager 里');
    const pos0 = [...e0.state.position];
    const hp0 = e0.state.health;
    const calls0 = editor.calls.length;
    const now = performance.now();
    player.digBlock({});
    // ⚠️ 同步立刻取样（红闪 200ms + AI 会污染位置）
    const e1 = k.get(f, id);
    assertNotNull(e1, '击打后实体必须还在（1 点伤害不该致死）');
    const st = e1.state;
    assertEqual(hp0 - st.health, ARM_PUNCH.damage, `必须恰好扣 ${ARM_PUNCH.damage} 血`);
    assertTrue(st.flashedUntil > now, `须置红闪，实测 ${st.flashedUntil} vs now ${now}`);
    assertClose(st.position[2], pos0[2] + ARM_PUNCH.knockbackDistance, 1e-6, '沿背离玩家方向 +Z 退 1 格');
    assertClose(st.position[0], pos0[0], 1e-6, 'x 不动');
    assertEqual(editor.calls.length, calls0, '命中敌人时零方块写入');
    assertTrue(world.getBlockId(8, floorY, 15) !== 0, '身后那块 stone 必须还在');
    player.dispose();
  });

  test(`徒手击打 ${k.kind}: 超出 10 格 ⇒ 打不到，照常挖块`, () => {
    const f = makeFixture();
    const { player, world, reg, editor, floorY } = f;
    const id = k.spawn(f, [8.5, floorY, 20.5]);
    assertNotNull(id, `前提：${k.kind} 须生成成功`);
    world.setBlock(8, floorY, 22, reg.idOf('stone'));
    const target = aimFrom(f, 8.5, 8.5, [0, k.height / 2 - EYE_HEIGHT, 12]);
    assertNotNull(target, '前提：射线须命中方块');
    // ☠️ **防恒真前提**：射程 40 的实体射线必须命中它 —— 只是被 10 格裁剪挡在外面。
    //    不钉这条时「打不到」在敌人根本不在视线上时恒真。
    const cp = player.camera.position;
    const v = new THREE.Vector3(0, 0, -1).applyEuler(player.camera.rotation);
    const farHit = f.entities.raycast([cp.x, cp.y, cp.z], [v.x, v.y, v.z],
      40, (e) => e.type === k.type);
    assertNotNull(farHit, '前提：射程 40 的实体射线必须命中它（否则本用例恒真）');
    assertEqual(farHit.id, id);
    assertTrue(farHit.dist > ARM_PUNCH.range, `前提：射线距离 ${farHit.dist} 须 >${ARM_PUNCH.range}`);
    const hp0 = k.get(f, id).state.health;
    const calls0 = editor.calls.length;
    player.digBlock({});
    assertEqual(k.get(f, id).state.health, hp0, '超距不得扣血');
    assertEqual(editor.calls.length, calls0 + 1, '超距时照常挖块一次');
    player.dispose();
  });

  test(`徒手击打 ${k.kind}: 敌人在墙后 ⇒ 打不到（挖掉的是墙）`, () => {
    const f = makeFixture();
    const { player, world, reg, editor, floorY } = f;
    const id = k.spawn(f, [8.5, floorY, 13.5]);
    assertNotNull(id, `前提：${k.kind} 须生成成功`);
    // 墙在 3 格外（z=11），从 floorY−1 起垒三层（照 test-passive-touch 的夹具实测）
    for (let y = floorY - 1; y <= floorY + 1; y++) world.setBlock(8, y, 11, reg.idOf('stone'));
    const target = aimFrom(f, 8.5, 8.5, [0, 0, 1]);
    assertNotNull(target, '前提：射线须命中墙');
    assertEqual(target.blockPos[2], 11, '前提：命中的必须是墙而不是别处');
    const wallCell = [...target.blockPos];
    const hp0 = k.get(f, id).state.health;
    const calls0 = editor.calls.length;
    player.digBlock({});
    assertEqual(k.get(f, id).state.health, hp0, '墙后不得扣血');
    assertEqual(editor.calls.length, calls0 + 1, '挖掉的是墙');
    assertEqual(world.getBlockId(wallCell[0], wallCell[1], wallCell[2]), 0, '命中的那格墙被挖掉');
    player.dispose();
  });
}

// ---------------------------------------------------------------- 无敌帧（用户口径「每击必扣 1」）

test('徒手击打: 连点两下（间隔 < 200ms）每次都扣 1 血 —— 苦力怕无敌帧不吞击打', () => {
  // ☠️ **本用例是「每击打一次都让对方血量减 1」的兵要点**：苦力怕 `damage()` 有 200ms
  // 无敌帧（上游 hurtT 语义），第二次击打若落进窗口会被静默吞掉 ⇒ 玩家连点看着
  // 每次都挥手、有红闪，血量却只掉一次。`Game.punchEntity` 走 `ignoreIFrames: true` 绕开它。
  const f = makeFixture();
  const { player, floorY } = f;
  const id = f.creepers.spawn([8.5, floorY, 13.5]);
  assertNotNull(id, '前提：苦力怕须生成成功');
  aimFrom(f, 8.5, 8.5, [0, CREEPER.height / 2 - EYE_HEIGHT, 5]);
  const hp0 = f.entities.get(id).state.health;
  player.digBlock({});                       // 第一下
  const hp1 = f.entities.get(id).state.health;
  assertEqual(hp0 - hp1, 1, '第一下扣 1');
  // ☠️ **同一帧内再打**（不推进时间）⇒ 必落在 200ms 无敌帧内。
  //    先证明无敌帧确实存在（否则本用例拓不到那个分支）：
  assertEqual(f.creepers.damage(id, 1, performance.now()).health, hp1,
    '前提：普通伤害路径在同一时刻确实被无敌帧吞掉（否则本用例恒真）');
  // 重新对准（第一下把它推走了 1 格）
  aimFrom(f, 8.5, 8.5, [0, CREEPER.height / 2 - EYE_HEIGHT, 6]);
  player.digBlock({});                       // 第二下（仍在无敌帧内）
  const hp2 = f.entities.get(id).state.health;
  assertEqual(hp1 - hp2, 1, '无敌帧内也必须扣 1 血');
  player.dispose();
});

test('徒手击打: 苦力怕的普通伤害路径无敌帧逐位不变（武器/炮塔/TNT 零回归）', () => {
  const f = makeFixture();
  const id = f.creepers.spawn([8.5, f.floorY, 13.5]);
  assertNotNull(id);
  const t = 100000;
  const hp0 = f.entities.get(id).state.health;
  assertEqual(f.creepers.damage(id, 5, t).health, hp0 - 5, '首次正常扣血');
  assertEqual(f.creepers.damage(id, 5, t + 100).health, hp0 - 5, '200ms 内被无敌帧吞掉（既有语义）');
  assertEqual(f.creepers.damage(id, 5, t + 250).health, hp0 - 10, '过了无敌帧恢复扣血');
  f.player.dispose();
});

// ---------------------------------------------------------------- 打优先于摸（两条射线取最近）

test('徒手击打: 敌人站在小动物前面 ⇒ 打敌人（不是摸到后面的动物）', () => {
  // ☠️ **两条射线必须取最近者**：`EntityManager.raycast` 每次只返回满足 predicate 的最近一个，
  // 两个 predicate 的类型集合互斥 —— 只发动物射线会「只看到后面的动物」⇒ 玩家对着丧尸
  // 却摸到了动物，丧尸永远打不到。
  const f = makeFixture();
  const { player, floorY } = f;
  const zid = f.zombies.spawn([8.5, floorY, 11.5]);
  const pid = f.passives.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(zid, '前提：丧尸须生成成功');
  assertNotNull(pid, '前提：动物须生成成功');
  aimFrom(f, 8.5, 8.5, [0, ZOMBIE.height / 2 - EYE_HEIGHT, 3]);
  // ☠️ **防恒真前提**：两条射线各自都命中（否则「打优先」在只有一条命中时恒真）
  assertEqual(player._raycastPassive()?.id ?? null, pid, '前提：动物射线命中后面的动物');
  assertEqual(player._raycastArmPunch()?.id ?? null, zid, '前提：击打射线命中前面的丧尸');
  const zhp = f.entities.get(zid).state.health;
  const pmode0 = f.entities.get(pid).state.mode;
  player.digBlock({});
  assertEqual(f.entities.get(zid).state.health, zhp - 1, '必须打前面的丧尸');
  assertEqual(f.entities.get(pid).state.mode, pmode0, '后面的动物不得被摸（零位移）');
  assertClose(f.entities.get(pid).state.position[2], 13.5, 1e-9, '动物位置不动');
  player.dispose();
});

test('徒手击打: 小动物站在敌人前面 ⇒ 摸动物（打不到后面的敌人）', () => {
  const f = makeFixture();
  const { player, floorY } = f;
  const pid = f.passives.spawn([8.5, floorY, 11.5], { species: 'pig' });
  const zid = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(pid, '前提：动物须生成成功');
  assertNotNull(zid, '前提：丧尸须生成成功');
  // ☠️ **俯角按猪的顶段取**（0.85 而不是中心 0.45）：按中心瞄准时射线在 z≈12.65 就落地，
  //    后面的丧尸被地面遮挡 ⇒ 「打不到」因错误原因恒真。取 0.85 时射线在 z≈14.8 才落地，
  //    丧尸（z=13.2~13.8）与动物都在视线上，两条射线各命中一个。
  aimFrom(f, 8.5, 8.5, [0, 0.85 - EYE_HEIGHT, 3]);
  assertEqual(player._raycastPassive()?.id ?? null, pid, '前提：动物射线命中前面的动物');
  assertEqual(player._raycastArmPunch()?.id ?? null, zid, '前提：击打射线命中后面的丧尸');
  const zhp = f.entities.get(zid).state.health;
  player.digBlock({});
  assertClose(f.entities.get(pid).state.position[2], 11.5 + PASSIVE.touchDistance, 1e-6,
    '前面的动物被摸（推 1 格）');
  assertEqual(f.entities.get(zid).state.health, zhp, '后面的丧尸不得被打');
  player.dispose();
});

// ---------------------------------------------------------------- 装配层入口

test('徒手击打: Game.punchEntity 拒收非 ARM_HITTABLE_TYPES（不让新调用点打到 Boss/小动物）', () => {
  const f = makeFixture();
  const { game, entities, floorY } = f;
  // ① 未知 id
  assertEqual(game.punchEntity('never'), false, '未知 id');
  // ② 被动生物（摸的对象，不得被打）
  const pid = f.passives.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(pid);
  const php = entities.get(pid).state.health;
  assertEqual(game.punchEntity(pid), false, '小动物不得受理');
  assertEqual(entities.get(pid).state.health, php, '小动物不得扣血');
  // ③ probe（测试 fixture 类型，不在任何清单里）
  entities.spawn({ id: 'p1', type: 'probe', state: { position: [8.5, floorY, 20.5] } });
  assertEqual(game.punchEntity('p1'), false, 'probe 不得受理');
  f.player.dispose();
});

test('徒手击打: punchEntity 的类型门 —— 手臂表拒 Boss，镐子表收 Boss（2026-12-09 第二轮裁定）', () => {
  // ☠️ **必须有一条断言「传镐子表 → true」**（最终 review I3）：
  // 初版四条断言全是 `false`，而「让 `punchEntity` 完全忽略第二个参数」
  // （退回 `ARM_HITTABLE_TYPES.includes`）**四条仍全绿** ⇒ 无判别力。
  // 故这里注入一个 stub `dragons` service，让 `damageEntity` 的 dragon 分支真能扣血，
  // 从而钉住「换了表就换受理结果」。
  const f = makeFixture();
  const { game, entities } = f;
  // 用 fixture 已注册的 probe definition 注册一个 dragon 类型实体
  entities.registerType('dragon', probeDefinition);
  entities.spawn({ id: 'd1', type: 'dragon', state: { position: [8.5, f.floorY, 20.5], health: 100 } });
  // stub dragon service（真 `DragonService.damage` 契约：返回 `{ dead, health }`；
  // `punchEntity` 未致死时会再调 `knockbackEntity` → `dragons.knockback`）
  let damaged = 0;
  game.dragons = {
    damage(id, amount) {
      damaged++;
      const e = entities.get(id);
      const next = (e?.state?.health ?? 100) - amount;
      if (e) e.state = { ...e.state, health: next };
      return { dead: next <= 0, health: next };
    },
    knockback() { return true; },
  };
  // ① 缺省表 = 手臂口径 ⇒ 拒收 Boss（既有调用点逐位不变）
  assertEqual(game.punchEntity('d1'), false, '手臂表必须拒收 Boss');
  assertEqual(damaged, 0, '手臂表不得进 damageEntity');
  // ② 显式传手臂表 ⇒ 同样拒收
  assertEqual(game.punchEntity('d1', ARM_HITTABLE_TYPES), false, '显式手臂表仍拒 Boss');
  assertEqual(damaged, 0, '显式手臂表也不得进 damageEntity');
  // ③ **传镐子表 ⇒ 必须 true**（这条是判别力所在：忽略第二参数的退法会让它红）
  assertEqual(game.punchEntity('d1', PICKAXE_HITTABLE_TYPES), true, '镐子表必须受理 Boss');
  assertEqual(damaged, 1, '镐子表必须真的进 damageEntity 一次');
  assertEqual(entities.get('d1').state.health, 99, 'Boss 血量必须真的 −1');
  // ④ 对照：probe 在**两张表里都不在** ⇒ 无论传哪张表都被类型门拒
  entities.spawn({ id: 'p2', type: 'probe', state: { position: [8.5, f.floorY, 22.5] } });
  assertEqual(game.punchEntity('p2', PICKAXE_HITTABLE_TYPES), false, 'probe 不在镐子表');
  assertEqual(game.punchEntity('p2'), false, 'probe 也不在手臂表');
  f.player.dispose();
});

test('徒手击打: 方向退化（玩家与敌人水平重合）⇒ 仍扣 1 血，只跳过击退', () => {
  // 用户口径是「每击打一次都让对方血量减 1」—— 击退方向退化时伤害不能跟着丢。
  const f = makeFixture();
  const { game, entities, floorY } = f;
  const id = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(id);
  const hp0 = entities.get(id).state.health;
  const p = f.player.physics.pos;
  p.x = 8.5; p.y = floorY; p.z = 13.5;      // 水平重合
  assertEqual(game.punchEntity(id), true, '必须受理');
  assertEqual(hp0 - entities.get(id).state.health, 1, '退化态照样扣 1 血');
  assertClose(entities.get(id).state.position[2], 13.5, 1e-9, '退化态不得位移（不猜方向）');
  f.player.dispose();
});

test('徒手击打: 打死（血量归零）⇒ 走既有死亡接线（丧尸 despawn + 爆散入口被调）', () => {
  // 最后一击与武器完全同构（`damageEntity` 内的 `_onEntityDeath`），这里验「扣到 0 会死」。
  const f = makeFixture();
  const { game, entities, floorY } = f;
  const id = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(id);
  // 直接把血量压到 1（不改服务层语义，只造前置）
  entities.get(id).state = { ...entities.get(id).state, health: 1 };
  const p = f.player.physics.pos;
  p.x = 8.5; p.y = floorY; p.z = 8.5;
  assertEqual(game.punchEntity(id), true);
  assertEqual(entities.get(id), null, '血量归零后丧尸必须 despawn');
  assertEqual(f.bursts.length, 1, '死亡爆散必须被调一次（走的是既有 _onEntityDeath）');
  f.player.dispose();
});

test('徒手击打: 未注入 entities（fixture）⇒ digBlock 行为与改动前一致', () => {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const Y = WORLD_MIN_Y + 8;
  const col = new ChunkColumn(0, 0);
  col.state = 'ready';
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) col.blocks[blockIndex(lx, Y, lz)] = reg.idOf('grass');
  }
  world.add(col);
  const floorY = Y + 1;
  const editor = makeEditor(world);
  const player = new Player({
    world, registry: reg, editor,
    canvas: { addEventListener: () => {}, removeEventListener: () => {}, requestPointerLock: () => {} },
    camera: new THREE.PerspectiveCamera(),
    scheduler: null,
  });
  world.setBlock(8, floorY, 12, reg.idOf('stone'));
  const f = { player, world, reg, editor, floorY };
  const target = aimFrom(f, 8.5, 8.5, [0, -0.3, 1]);
  assertNotNull(target, '前提：射线须命中方块');
  const cell = target.blockPos;
  const calls0 = editor.calls.length;
  player.digBlock({});
  assertEqual(editor.calls.length, calls0 + 1, '照常挖块一次');
  assertEqual(world.getBlockId(cell[0], cell[1], cell[2]), 0, '命中的方块被挖掉');
  assertEqual(player._raycastArmPunch(), null, '未注入 entities 时击打射线恒 null');
  assertEqual(player.punchEntity('x'), false, '未注入回调时 punchEntity 恒 false');
  player.dispose();
});

test('徒手击打: ctrl 是死键 —— 按着 ctrl 点 ⇒ 既不打也不引爆（2026-12-10 用户裁定）', () => {
  const f = makeFixture();
  const { player, world, reg, floorY, ignited } = f;
  const id = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(id, '前提：丧尸须生成成功');
  world.setBlock(8, floorY, 15, reg.idOf('tnt'));
  const target = aimFrom(f, 8.5, 8.5, [0, ZOMBIE.height / 2 - EYE_HEIGHT, 5]);
  assertNotNull(target, '前提：射线须命中方块');
  // ☠️ **防恒真前提**：不带 ctrl 时本来必须打得到它
  assertEqual(player._raycastArmPunch()?.id ?? null, id, '前提：不带 ctrl 时本来打得到');
  player.target = { hit: true, blockPos: [8, floorY, 15], prevPos: [8, floorY + 1, 15], normal: [0, 1, 0], dist: 7 };
  const hp0 = f.entities.get(id).state.health;
  // ① ctrl ⇒ 完全无反应（`primaryDown` 开头早退）
  player.primaryDown({ ctrl: true });
  player.primaryUp();
  assertEqual(ignited.length, 0, 'ctrl+左键不得引爆 TNT（ctrl 是死键）');
  assertEqual(f.entities.get(id).state.health, hp0, 'ctrl 时不得打敌人');
  // ② 无修饰键 ⇒ 实体优先于 TNT（既有优先级：矿车 > 实体 > 烟花 > TNT）
  player.primaryDown({});
  player.primaryUp();
  assertEqual(hp0 - f.entities.get(id).state.health, ARM_PUNCH.damage, '无修饰键时必须打到敌人');
  assertEqual(ignited.length, 0, '打到敌人时不得引爆身后的 TNT');
  player.dispose();
});

// ---------------------------------------------------------------- 击中音（2026-12-09）
//
// 用户 2026-12-09：「手臂打击小动物、苦力怕、Soldier、丧尸 等等实体的时候，击中一次就配上
// 声音 hited.mp3」→ **当场撤回**：「暂停，都换成 touch.mp3……即苦力怕被手臂锤也用 touch.mp3」。
//
// ☠️ 失效形态是**静默**的：位移/红闪/血量/玩家体验全对，只是没声音。
//    故判据必须落在「播了哪个 id、什么音量」，而不是「响了几个音」。

test('手臂击中音: 三类敌人逐个 ⇒ 各响一声 touch，音量取 SOUND_VOLUMES', () => {
  for (const k of KINDS) {
    const f = makeFixture();
    const { player, floorY } = f;
    const id = k.spawn(f, [8.5, floorY, 13.5]);
    assertNotNull(id, `前提：${k.kind} 须生成成功`);
    aimFrom(f, 8.5, 8.5, [0, k.height / 2 - EYE_HEIGHT, 5]);
    player.digBlock({});
    // 丧尸/苦力怕没有受击音 ⇒ plays 恰好一声；soldier 的 carbine_impact_wet 已被静音
    assertEqual(f.plays.length, 1, `${k.kind}：必须恰好响一声（实测 ${JSON.stringify(f.plays)}）`);
    assertEqual(f.plays[0].id, ARM_HIT_SOUND, `${k.kind}：必须是 touch`);
    assertEqual(f.plays[0].volume, SOUND_VOLUMES[ARM_HIT_SOUND],
      `${k.kind}：音量必须取 SOUND_VOLUMES（装配层不得写字面量）`);
    player.dispose();
  }
});

test('手臂击中音: 打 soldier 不得触发它自带的 carbine_impact_wet（只播 touch）', () => {
  // ☠️ **本用例是「只播 touch」的兵要点**：`damageEntity` 的 soldier 分支自带受击音
  // （用户 2026-11-24 定的），不静音就是 touch + carbine_impact_wet 两声叠在一起。
  //    判据里的「只有一声」必须由 **plays 长度** 确认，而不是只看「touch 响了」。
  const f = makeFixture();
  const { player, floorY } = f;
  const id = f.soldiers.spawn([8.5, floorY, 13.5]);
  assertNotNull(id, '前提：士兵须生成成功');
  aimFrom(f, 8.5, 8.5, [0, SOLDIER.height / 2 - EYE_HEIGHT, 5]);
  player.digBlock({});
  assertEqual(f.plays.length, 1, `只许一声（实测 ${JSON.stringify(f.plays)}）`);
  assertEqual(f.plays[0].id, ARM_HIT_SOUND);
  assertEqual(f.plays.filter((p) => p.id === 'carbine_impact_wet').length, 0,
    '不得播 soldier 自带的受击音');
  player.dispose();
});

test('手臂击中音: 枪/剑打 soldier 仍响 carbine_impact_wet（手臂路径的静音零回归）', () => {
  // ☠️ `muteHitSound` 缺省 false ⇒ 非手臂路径**逐位不变**。
  //    不钉这条的话「把静音写死在 damageEntity 里」也会全绿（那就连枪打 soldier 都没声了）。
  const f = makeFixture();
  const { game, entities, floorY } = f;
  const id = f.soldiers.spawn([8.5, floorY, 13.5]);
  assertNotNull(id);
  const p = f.player.physics.pos;
  p.x = 8.5; p.y = floorY; p.z = 8.5;
  const r = game.damageEntity(id, 25, performance.now());
  assertEqual(r.dead, false, '前提：25 伤害打不死士兵（血量 100）');
  const hits = f.plays.filter((x) => x.id === 'carbine_impact_wet');
  assertEqual(hits.length, 1, '枪/剑打 soldier 必须照旧响一声');
  assertEqual(hits[0].volume, SOUND_VOLUMES.carbine_impact_wet, '音量取音量表');
  assertEqual(entities.get(id).state.health, SOLDIER.health - 25, '前提：确实扣了血');
  f.player.dispose();
});

test('手臂击中音: 未知 id / 非 ARM_HITTABLE_TYPES ⇒ 不响（不猜）', () => {
  // 四道早退都必须在**播之前**：先播再判会让「点了就响」而实体毫无反应。
  const f = makeFixture();
  const { game, entities, floorY } = f;
  assertEqual(game.punchEntity('never'), false, '未知 id');
  assertEqual(f.plays.length, 0, '未知 id 不得出声');
  const pid = f.passives.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(pid);
  assertEqual(game.punchEntity(pid), false, '小动物不是击打对象（走 touchPassive）');
  assertEqual(f.plays.length, 0, '非击打类型不得出声');
  entities.spawn({ id: 'p1', type: 'probe', state: { position: [8.5, floorY, 20.5] } });
  assertEqual(game.punchEntity('p1'), false);
  assertEqual(f.plays.length, 0, 'probe 不得出声');
  f.player.dispose();
});

test('手臂击中音: 致死一击也响 touch（用户口径「击中一次就配上声音」）', () => {
  // ☠️ 与 `SOLDIER_HIT_SOUND`「致死不播」的口径**刻意不同**：那条是为了不与死亡音叠成
  //    两声；本条是用户对「击中」的明确要求 ⇒ 击杀时是 touch + 死亡音两声。
  const f = makeFixture();
  const { game, entities, floorY } = f;
  const id = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(id);
  entities.get(id).state = { ...entities.get(id).state, health: 1 };
  const p = f.player.physics.pos;
  p.x = 8.5; p.y = floorY; p.z = 8.5;
  assertEqual(game.punchEntity(id), true);
  assertEqual(entities.get(id), null, '前提：确实打死了');
  assertEqual(f.plays.filter((x) => x.id === ARM_HIT_SOUND).length, 1, '致死那一下也要响 touch');
  assertEqual(f.plays.filter((x) => x.id === 'z_die').length, 1, '死亡音照旧（走既有 _onEntityDeath）');
  f.player.dispose();
});

test('手臂击中音: 从 digBlock 主路径打中也必须响（不是只在 API 里接）', () => {
  // ⚠️ M7 教训：只测 API 的用例全绿却漏主路径接线。这里走真实入口。
  const f = makeFixture();
  const { player, floorY } = f;
  const id = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(id);
  aimFrom(f, 8.5, 8.5, [0, ZOMBIE.height / 2 - EYE_HEIGHT, 5]);
  assertEqual(player._raycastArmPunch()?.id ?? null, id, '前提：敌人必须在视线上');
  player.digBlock({});
  assertEqual(f.plays.length, 1, '主路径打中必须响一声');
  assertEqual(f.plays[0].id, ARM_HIT_SOUND);
  player.dispose();
});

test('手臂击中音: 方向退化（水平重合）⇒ 照样响（伤害已扣，音不能丢）', () => {
  const f = makeFixture();
  const { game, entities, floorY } = f;
  const id = f.zombies.spawn([8.5, floorY, 13.5]);
  assertNotNull(id);
  const p = f.player.physics.pos;
  p.x = 8.5; p.y = floorY; p.z = 13.5;
  assertEqual(game.punchEntity(id), true);
  assertEqual(f.plays.length, 1, '退化态照样响一声');
  assertEqual(f.plays[0].id, ARM_HIT_SOUND);
  assertEqual(entities.get(id).state.health, ZOMBIE.health - 1, '前提：确实扣了 1 血');
  f.player.dispose();
});
