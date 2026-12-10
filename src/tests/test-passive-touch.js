// src/tests/test-passive-touch.js — 用手摸小动物的**接线**（2026-12-03）
//
// 设计稿：docs/superpowers/specs/2026-12-03-passive-mob-touch-design.md
//
// ⚠️ **为什么单独一个文件而不塞进 test-passive.js**：本文件构造真实 `Player`
// （`_bindInput` 挂 window 监听）⇒ 需要 DOM，**不在 `UNIT_NODE_SAFE` 白名单里**，
// 只在 `index.html` 注册（浏览器档）。test-passive.js 是 three-free 逻辑层，Node 可跑。
//
// ⚠️ **判据必须走玩家真实入口 `digBlock()`**（M7 教训：只测 API 的用例全绿却漏主路径缺陷）。
// 本轮的接线点恰好在 `digBlock` 的分流里，漏接是**静默**的 —— 挖块照旧、动物毫无反应。
//
// ⚠️ **两条注入都要接**：`passives`（射线用）与 `onTouchPassive`（真正执行摸）。
// 只接前者会让 `Player.touchPassive` 恒 false，用例因错误原因红。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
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
import { probeDefinition } from '../entities/entity-types.js';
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

/** 记录调用的 fake editor（同时写 world，与真实编辑器同）。照 test-player-place.js */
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
 * 平坦草地世界 + 真实 EntityManager/PassiveService + Game 壳 + 真实 Player。
 * 地面在 y=Y（grass），脚底 floorY=Y+1；x/z ∈ [-16,32) 三列已加载。
 */
function makeFixture({ withPassives = true } = {}) {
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
  entities.registerType('passive', passiveDefinition);
  entities.registerType('probe', probeDefinition);
  const svc = new PassiveService({ entities, world });

  // Game 壳：touchPassive 只读 entities / passives / player.physics.pos（照 test-tnt-chain.js 手法）
  const game = Object.create(Game.prototype);
  game.entities = entities;
  game.passives = svc;

  const ignited = [];
  const player = new Player({
    world, registry: reg, editor,
    canvas: { addEventListener: () => {}, removeEventListener: () => {}, requestPointerLock: () => {} },
    camera: new THREE.PerspectiveCamera(),
    scheduler: null,
    passives: withPassives ? svc : null,
    onTouchPassive: (id) => game.touchPassive(id),
    onIgniteTnt: (x, y, z) => { ignited.push([x, y, z]); return true; },
  });
  game.player = player;
  return { player, game, svc, entities, world, reg, editor, floorY, Y, ignited };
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

test('摸小动物: 徒手左键命中 10 格内动物 ⇒ 摸到且不挖它身后的方块', () => {
  const f = makeFixture();
  const { player, svc, world, reg, editor, floorY } = f;
  // 动物在 +Z 方向 5 格外；身后 6 格立一块 stone（视线继续延伸会命中它）
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(id, '前提：动物须生成成功');
  world.setBlock(8, floorY, 15, reg.idOf('stone'));
  const target = aimFrom(f, 8.5, 8.5, [0, -0.25, 1]);
  assertNotNull(target, '前提：射线须命中方块（否则「零写入」是恒真）');
  const before = svc.get(id).state;
  const hp0 = before.health;
  const x0 = before.position[0], z0 = before.position[2];
  const calls0 = editor.calls.length;
  const now = performance.now();
  player.digBlock({});
  const after = svc.get(id).state;
  assertTrue(after.flashedUntil > now, `须置红闪，实测 ${after.flashedUntil} vs now ${now}`);
  assertClose(after.position[2], z0 + PASSIVE.touchDistance, 1e-6, '沿视线 +Z 推开 1 格');
  assertClose(after.position[0], x0, 1e-6, 'x 不动');
  assertEqual(after.health, hp0, '不扣血');
  assertEqual(after.mode, 'wander', '不逃跑');
  assertEqual(editor.calls.length, calls0, '命中动物时零方块写入');
  assertTrue(world.getBlockId(8, floorY, 15) !== 0, '身后那块 stone 必须还在');
  player.dispose();
});

test('摸小动物: 超出 10 格 ⇒ 摸不到，照常挖块', () => {
  const f = makeFixture();
  const { player, svc, world, reg, editor, floorY } = f;
  // 动物在 +Z 方向 12 格外（> touchRange 10）
  const id = svc.spawn([8.5, floorY, 20.5], { species: 'pig' });
  assertNotNull(id, '前提：动物须生成成功');
  world.setBlock(8, floorY, 22, reg.idOf('stone'));
  // ☠️ **必须按真实几何算俯角**（本轮新增前提断言拓出的夹具错）：
  //    相机眼高 floorY+1.62、猪身体中心 floorY+0.45 ⇒ dy = −1.17、dz = 12。
  //    原写 [0,−0.25,1] 在 5 格外恰好穿过身体，但 12 格外射线已降到 y≈floorY−0.4
  //    ⇒ 从动物**脚下穿过**，根本不在视线上 ⇒ 「摸不到」恒真。
  const target = aimFrom(f, 8.5, 8.5, [0, 0.45 - EYE_HEIGHT, 12]);
  assertNotNull(target, '前提：射线须命中方块');
  // ☠️ **防恒真前提**：动物必须真在视线上（射程 40 的实体射线能命中它），
  //    只是 10 格裁剪把它挡在外面。不钉这条时「摸不到」在动物根本不在视线上时恒真。
  const cp = player.camera.position;
  const v = new THREE.Vector3(0, 0, -1).applyEuler(player.camera.rotation);
  const farHit = svc.entities.raycast([cp.x, cp.y, cp.z], [v.x, v.y, v.z],
    40, (e) => e.type === 'passive');
  assertNotNull(farHit, '前提：射程 40 的实体射线必须命中它（否则本用例恒真）');
  assertEqual(farHit.id, id);
  assertTrue(farHit.dist > PASSIVE.touchRange, `前提：射线距离 ${farHit.dist} 须 >10`);
  const calls0 = editor.calls.length;
  player.digBlock({});
  assertEqual(svc.get(id).state.flashedUntil, 0, '超距不得置红闪');
  assertEqual(editor.calls.length, calls0 + 1, '超距时照常挖块一次');
  player.dispose();
});

test('摸小动物: 动物在墙后 ⇒ 摸不到（挖掉的是墙）', () => {
  const f = makeFixture();
  const { player, svc, world, reg, editor, floorY } = f;
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(id, '前提：动物须生成成功');
  // 墙在 3 格外（z=11）。☠️ **必须从 floorY−1 起垒三层**（本轮夹具实测）：
  //    水平视线在 y=floorY+1.62，命中的是墙的**上半格**；而挖掉它之后射线仍被
  //    floorY−1 那层拦住（本用例只摸一次，不关心挖后）。只垒 floorY..floorY+1 两层时
  //    实测命中的是 floorY−1（草地层）⇒ 「墙被挖掉」断言因错误原因红。
  for (let y = floorY - 1; y <= floorY + 1; y++) world.setBlock(8, y, 11, reg.idOf('stone'));
  const target = aimFrom(f, 8.5, 8.5, [0, 0, 1]);
  assertNotNull(target, '前提：射线须命中墙');
  assertEqual(target.blockPos[2], 11, '前提：命中的必须是墙而不是别处');
  const wallCell = [...target.blockPos];
  const calls0 = editor.calls.length;
  player.digBlock({});
  assertEqual(svc.get(id).state.flashedUntil, 0, '墙后不得置红闪');
  assertEqual(editor.calls.length, calls0 + 1, '挖掉的是墙');
  assertEqual(world.getBlockId(wallCell[0], wallCell[1], wallCell[2]), 0, '命中的那格墙被挖掉');
  player.dispose();
});

test('摸小动物: ctrl 是死键 —— 按着 ctrl 点 ⇒ 既不摸也不引爆（2026-12-10 用户裁定）', () => {
  const f = makeFixture();
  const { player, svc, world, reg, floorY, ignited } = f;
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(id, '前提：动物须生成成功');
  // TNT 在动物身后（z=15）：准心先穿过动物再命中 TNT
  world.setBlock(8, floorY, 15, reg.idOf('tnt'));
  const target = aimFrom(f, 8.5, 8.5, [0, -0.25, 1]);
  assertNotNull(target, '前提：射线须命中方块');
  // ☠️ **防恒真前提**：不带 ctrl 时本来必须摸得到它 —— 否则「ctrl 时不摸」恒真
  //    （动物根本不在视线上时也会绿）。只读射线不执行，不污染后续断言。
  assertEqual(player._raycastPassive()?.id ?? null, id, '前提：不带 ctrl 时本来摸得到');
  // 直接钉 target 到 TNT 格（DDA 命中的是它顶面/侧面，格坐标须是 TNT）
  player.target = { hit: true, blockPos: [8, floorY, 15], prevPos: [8, floorY + 1, 15], normal: [0, 1, 0], dist: 7 };
  // ① ctrl ⇒ 完全无反应（`primaryDown` 开头早退）
  player.primaryDown({ ctrl: true });
  player.primaryUp();
  assertEqual(ignited.length, 0, 'ctrl+左键不得引爆 TNT（ctrl 是死键）');
  assertEqual(svc.get(id).state.flashedUntil, 0, 'ctrl 时不得摸动物');
  // ② 无修饰键 ⇒ 实体优先于 TNT（既有优先级：矿车 > 实体 > 烟花 > TNT）
  player.primaryDown({});
  player.primaryUp();
  assertTrue(svc.get(id).state.flashedUntil > 0, '无修饰键时必须摸到动物');
  assertEqual(ignited.length, 0, '摸到动物时不得引爆身后的 TNT');
  player.dispose();
});

test('摸小动物: Game.touchPassive 方向背离玩家、距离取 PASSIVE.touchDistance', () => {
  const f = makeFixture();
  const { game, svc, floorY } = f;
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'cow' });
  assertNotNull(id, '前提：动物须生成成功');
  // 玩家在动物 −Z 侧 5 格
  game.player.physics.pos.x = 8.5;
  game.player.physics.pos.y = floorY;
  game.player.physics.pos.z = 8.5;
  const z0 = svc.get(id).state.position[2];
  assertEqual(game.touchPassive(id), true, '开阔地必须成功');
  const p = svc.get(id).state.position;
  assertClose(p[2], z0 + PASSIVE.touchDistance, 1e-6, '沿 +Z（背离玩家）推开');
  assertClose(p[0], 8.5, 1e-6, 'x 不动');
  f.player.dispose();
});

test('摸小动物: Game.touchPassive 退化与非法输入一律 false（不猜方向）', () => {
  const f = makeFixture();
  const { game, svc, entities, floorY } = f;
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(id);
  // 水平重合 ⇒ 没有可用的「背离玩家」方向
  game.player.physics.pos.x = 8.5;
  game.player.physics.pos.y = floorY;
  game.player.physics.pos.z = 13.5;
  assertEqual(game.touchPassive(id), false, '水平重合不得猜方向');
  assertEqual(game.touchPassive('never'), false, '未知 id');
  // 非 passive 类型（probe 是测试 fixture）
  entities.spawn({ id: 'p1', type: 'probe', state: { position: [8.5, floorY, 20.5] } });
  game.player.physics.pos.z = 8.5;
  assertEqual(game.touchPassive('p1'), false, '非 passive 类型不得受理');
  f.player.dispose();
});

test('摸小动物: 未注入 passives（fixture）⇒ digBlock 行为与改动前一致', () => {
  const f = makeFixture({ withPassives: false });
  const { player, world, reg, editor, floorY } = f;
  world.setBlock(8, floorY, 12, reg.idOf('stone'));
  const target = aimFrom(f, 8.5, 8.5, [0, -0.3, 1]);
  assertNotNull(target, '前提：射线须命中方块');
  const cell = target.blockPos;
  const calls0 = editor.calls.length;
  player.digBlock({});
  assertEqual(editor.calls.length, calls0 + 1, '照常挖块一次');
  assertEqual(world.getBlockId(cell[0], cell[1], cell[2]), 0, '命中的方块被挖掉');
  player.dispose();
});

// ---------------------------------------------------------------- 摸的音效（2026-12-07）

/**
 * 记录 `play(id, volume)` 调用的 fake AudioManager。
 * ⚠️ 只实现 `play` —— `touchPassive` 只调它（多写一份会让「漏调的别的方法」静默逃过）。
 */
function makeAudioSpy() {
  const plays = [];
  return { plays, play: (id, volume) => { plays.push({ id, volume }); return true; } };
}

test('摸小动物音效: 推开成功 ⇒ 播一声 touch，音量取 SOUND_VOLUMES', () => {
  // 用户 2026-12-07：「玩家徒手推动物的时候，增加一个音效：touch.mp3」。
  // ☠️ 失效形态是**静默**的：位移/红闪/玩家体验全对，只是没声音。
  // 故判据必须落在「播了哪个 id、什么音量」而不是「响了几个音」。
  const f = makeFixture();
  const { game, svc, player, floorY } = f;
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(id, '前提：动物须生成成功');
  const spy = makeAudioSpy();
  game.audioManager = spy;
  player.physics.pos.x = 8.5; player.physics.pos.z = 8.5;
  assertEqual(game.touchPassive(id), true, '开阔地必须推得动');
  assertEqual(spy.plays.length, 1, '推开成功必须响一声');
  assertEqual(spy.plays[0].id, ARM_HIT_SOUND, '必须是 touch');
  assertEqual(spy.plays[0].volume, SOUND_VOLUMES[ARM_HIT_SOUND],
    '音量必须取 SOUND_VOLUMES（装配层不得写字面量）');
  player.dispose();
});

test('摸小动物音效: 贴墙推不动 ⇒ **仍要响**（用户选定的「摸到就响」口径）', () => {
  // ☠️☠️ **本用例是触发口径的兵要点**：`passives.touch()` 对「贴死墙推不动」返回 false，
  // 拿它的返回值做门控会把这一支静默成无声 —— 而那正是用户否掉的那个读法。
  // 判据里的「推不动」必须由 **service 返回值** 确认，否则「仍要响」在推得动时也恒真。
  const f = makeFixture();
  const { game, svc, player, world, reg, floorY } = f;
  // 四面围住 + 动物已贴死墙（x=8.549：+0.45 恰好抵到 x=9 那面墙）
  const id = svc.spawn([8.549, floorY, 12.5], { species: 'pig' });
  assertNotNull(id, '前提：动物须生成成功');
  for (let y = floorY; y <= floorY + 1; y++) world.setBlock(9, y, 12, reg.idOf('stone'));
  const spy = makeAudioSpy();
  game.audioManager = spy;
  // ☠️ **玩家必须站在动物的 −X 侧**：`touchPassive` 推的方向是「背离玩家」，
  //    站在 −Z 侧会把方向改成 +Z 而墙在 +X ⇒ 推得动，本用例就拓不到那个分支
  //    （注：返回 false 又是「推不动」不可达导致的）。
  player.physics.pos.x = 7.5; player.physics.pos.z = 12.5;
  const pushed = game.touchPassive(id);
  assertEqual(pushed, false, '前提：贴死墙时 service 必须回 false（否则本用例拓的不是那个分支）');
  assertEqual(spy.plays.length, 1, '推不动也必须响（红闪只 200ms，声音是唯一持续反馈）');
  assertEqual(spy.plays[0].id, ARM_HIT_SOUND);
  player.dispose();
});

test('摸小动物音效: 未知 id / 非 passive / 方向退化 / 留尸期 ⇒ 不响（不猜）', () => {
  // 四道早退都必须在**播之前**：先播再判会让「点了就响」而动物毫无反应。
  // ☠️ 「留尸期」那条最易错：`passives.touch()` 对它是 st=null（连红闪都不置），
  // 但如果不在这里判死，它仍会先响一声 —— 玩家会以为摸到了尸体。
  const f = makeFixture();
  const { game, svc, entities, player, floorY } = f;
  const spy = makeAudioSpy();
  game.audioManager = spy;
  player.physics.pos.x = 8.5; player.physics.pos.z = 8.5;
  // ① 未知 id
  assertEqual(game.touchPassive('never'), false);
  assertEqual(spy.plays.length, 0, '未知 id 不得出声');
  // ② 非 passive 类型
  entities.spawn({ id: 'p1', type: 'probe', state: { position: [8.5, floorY, 13.5] } });
  assertEqual(game.touchPassive('p1'), false);
  assertEqual(spy.plays.length, 0, '非 passive 类型不得出声');
  // ③ 水平重合（方向退化）
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'pig' });
  assertNotNull(id);
  player.physics.pos.x = 8.5; player.physics.pos.z = 13.5;
  assertEqual(game.touchPassive(id), false);
  assertEqual(spy.plays.length, 0, '方向退化不得出声');
  // ④ 留尸期：先弄死（为确定性直接改 state，不走伤害路径）
  player.physics.pos.x = 8.5; player.physics.pos.z = 8.5;
  const dead = svc.spawn([8.5, floorY, 20.5], { species: 'pig' });
  assertNotNull(dead);
  const e = entities.get(dead);
  e.state = { ...e.state, dead: true, deadT: 0 };
  assertEqual(game.touchPassive(dead), false, '留尸期不可摸');
  assertEqual(spy.plays.length, 0, '尸体不得出声（那一支连红闪都不置）');
  // ☠️ **防恒真**：活着的同一只必须先能响 —— 否则「尸体不响」在整条路径都失效时也绿
  const alive = svc.spawn([8.5, floorY, 24.5], { species: 'pig' });
  assertNotNull(alive);
  assertEqual(game.touchPassive(alive), true, '前提：同样的位置活着的动物能摸到');
  assertEqual(spy.plays.length, 1, '前提：活着那一次确实响了一声');
  player.dispose();
});

test('摸小动物音效: 从 digBlock 主路径摸到也必须响（不是只在 API 里接）', () => {
  // ⚠️ M7 教训：只测 API 的用例全绿却漏主路径接线。这里走真实入口。
  const f = makeFixture();
  const { game, svc, player, floorY } = f;
  const id = svc.spawn([8.5, floorY, 13.5], { species: 'cow' });
  assertNotNull(id, '前提：动物须生成成功');
  const spy = makeAudioSpy();
  game.audioManager = spy;
  aimFrom(f, 8.5, 8.5, [0, 0.45 - EYE_HEIGHT, 5]);
  assertEqual(player._raycastPassive()?.id ?? null, id, '前提：动物必须在视线上');
  player.digBlock({});
  assertEqual(spy.plays.length, 1, '主路径摸到必须响一声');
  assertEqual(spy.plays[0].id, ARM_HIT_SOUND);
  assertTrue(svc.get(id).state.flashedUntil > 0, '前提：确实摸到了（置红闪）');
  player.dispose();
});