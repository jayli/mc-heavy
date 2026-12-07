// src/tests/test-firework-wiring.js — 烟花方块的两条接线（Tier 1，纯单测驱动 Game 原型壳）
//
// 覆盖两个**跨系统**行为，二者都不会有任何报错，只会在玩法上静默失效：
//   ① 矿车撞到 TNT → 引爆（TNT 没了、连锁/伤害照旧发生）；
//   ② TNT 爆炸半径内的烟花方块 → 开启（**不受 `canTntDestroyBlocks` 门控**）。
//
// ⚠️ 与 `test-tnt-chain.js` 同手法：`Object.create(Game.prototype)` 造壳，
// 不构造 DOM/WebGPU。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { Game } from '../core/game.js';
import { WorldEditor } from '../core/world-editor.js';
import { FireworkSystem } from '../core/firework-system.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { isFireworkOn, FIREWORK, FIREWORK_BLOCK_NAME } from '../voxel/firework-state.js';
import { planMinecartStep } from '../entities/minecarts/minecart-system.js';
import { MOVEMENT } from '../entities/minecarts/minecart-config.js';
import { SOUND_VOLUMES, SOUND_IDS, soundFileName, SOUND_VOICE_LIMITS, DEFAULT_SOUND_VOICES,
  FIREWORK_LAUNCH_SOUND, FIREWORK_BURST_SOUND, PASSIVE_TOUCH_SOUND } from '../render/audio-config.js';

function makeFixture() {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const game = Object.create(Game.prototype);
  game.world = world;
  game.registry = registry;
  game.editor = editor;
  game.canTntDestroyBlocks = false;
  game._ignitingTnt = new Set();
  game._tntChain = [];
  game._tntScheduled = new Set();
  game._tntExploded = 0;
  game.zombies = { activeEntities: () => [] };
  game.minecarts = null;
  game.audioManager = null;
  game.explosionSprite = { spawn() {} };
  game.explosionRenderer = { burst() {} };
  const bursts = [];
  const sounds = [];
  game.fireworkRenderer = { trail() {}, burst() {} };
  game.fireworks = new FireworkSystem({
    world, registry, editor,
    onLaunch: (x, y, z) => game._onFireworkLaunch(x, y, z),
    onBurst: (x, y, z, t) => {
      bursts.push([x, y, z, t]);
      game._onFireworkBurst(x, y, z, t, null);
    },
    rand: () => 0,
  });
  return { game, world, registry, editor, column, bursts, sounds };
}

const key = (c) => `${c[0]},${c[1]},${c[2]}`;

// ---------------------------------------------------------------- ② TNT → 烟花开启

test('TNT 爆炸：半径内的烟花方块被开启', () => {
  const { game, world, registry } = makeFixture();
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(6, 5, 5, fw, 0);   // 关闭态
  assertEqual(isFireworkOn(world.getBlockMeta(6, 5, 5)), false, '前提：初始关闭');
  game.explodeTnt(5, 5, 5);
  assertTrue(isFireworkOn(world.getBlockMeta(6, 5, 5)), '被炸到 → 必须开启');
  assertEqual(game.fireworks.registeredCount, 1, '必须登记（否则不会发射）');
});

test('TNT 爆炸：2 格外的烟花方块也被开启（与连锁半径同口径）', () => {
  const { game, world, registry } = makeFixture();
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(7, 5, 5, fw, 0);   // dx=2，在 5×5×5 内
  game.explodeTnt(5, 5, 5);
  assertTrue(isFireworkOn(world.getBlockMeta(7, 5, 5)), 'dx=2 必须被开启');
});

test('TNT 爆炸：3 格外不开启（半径有界）', () => {
  const { game, world, registry } = makeFixture();
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(8, 5, 5, fw, 0);   // dx=3，在 5×5×5 外
  game.explodeTnt(5, 5, 5);
  assertEqual(isFireworkOn(world.getBlockMeta(8, 5, 5)), false, '3 格外不得被开启');
});

test('☠️ TNT 爆炸开启烟花**不受 `canTntDestroyBlocks` 门控**（默认 false 时也必须开）', () => {
  const { game, world, registry } = makeFixture();
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(6, 5, 5, fw, 0);
  game.canTntDestroyBlocks = false;   // 默认值
  game.explodeTnt(5, 5, 5);
  assertTrue(isFireworkOn(world.getBlockMeta(6, 5, 5)),
    '默认关着破坏开关时也必须开启 —— 否则用户需求在默认配置下直接失效');
  assertEqual(world.getBlockId(6, 5, 5), fw, '方块本身不得被炸掉（破坏开关关着）');
});

test('TNT 爆炸：已开启的烟花方块保持开启且不重复写', () => {
  const { game, world, registry } = makeFixture();
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(6, 5, 5, fw, 1 << 4);   // 已开启
  const metaBefore = world.getBlockMeta(6, 5, 5);
  game.explodeTnt(5, 5, 5);
  assertEqual(world.getBlockMeta(6, 5, 5), metaBefore, 'meta 不得变');
  assertEqual(game.fireworks.registeredCount, 1, '只登记一次');
});

test('TNT 爆炸：只开烟花方块，不误开其它方块', () => {
  const { game, world, registry } = makeFixture();
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(6, 5, 5, registry.idOf('stone'));
  const metaBefore = world.getBlockMeta(6, 5, 5);
  game.explodeTnt(5, 5, 5);
  assertEqual(world.getBlockMeta(6, 5, 5), metaBefore, '石头不得被写 meta');
  assertEqual(game.fireworks.registeredCount, 0);
});

test('开启后的烟花方块真的会发射（端到端：TNT → 开启 → 起飞）', () => {
  const { game, world, registry, bursts } = makeFixture();
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(5, 5, 5, registry.idOf('tnt'));
  world.setBlock(6, 5, 5, fw, 0);
  game.explodeTnt(5, 5, 5);
  assertTrue(isFireworkOn(world.getBlockMeta(6, 5, 5)));
  // 推进：到点发射 + 飞到既定高度（rand 恒 0 → 高度下界 18）
  game.fireworks.update(0, 0.016);
  assertEqual(game.fireworks.rocketCount, 1, '必须起飞');
  // ⚠️ 不得写死速度字面量（升空速度已由 14 调为 9）—— 读唯一权威
  const needMs = 18 / FIREWORK.ascentSpeed * 1000;
  game.fireworks.update(needMs + 1, 0.016);
  assertEqual(bursts.length, 1, '必须爆炸');
});

test('烟花音效契约：两个 id 在预载清单里、文件名与用户指定的素材一致、各有音量、多声道', () => {
  // 用户 2026-12-06：「给烟花加上声音特效，发射的时候的声音：firework-fire.mp3，
  // 爆炸音效：firework-boom.mp3」。
  // ☠️ 四个失效形态全是**静默**的（页面照常能玩、只有一句 console.warn）：
  //   ① 漏进 `SOUND_IDS` ⇒ `preload()` 不加载 ⇒ `play()` 只涨计数、一点声不出；
  //   ② 文件名拼错（注意这两个 id 是**连字符**，与全仓下划线命名不同）⇒ 404 被 catch 吞；
  //   ③ 漏 `SOUND_VOLUMES` ⇒ 触发点只能写字面量（红线 1）；
  //   ④ 单声道 ⇒ 多朵并发时后一声剪断前一声。
  // ⚠️ 本用例必须落在 **Node 可跑**的档位：`check:data` 只遍历 `SOUND_IDS` 里的 id，
  //   漏进清单它拓不到（注入实测：把这两个 id 从清单删掉，音效门从 45 变 43 仍全绿）。
  assertEqual(FIREWORK_LAUNCH_SOUND, 'firework-fire', '发射音必须是用户指定的文件名');
  assertEqual(FIREWORK_BURST_SOUND, 'firework-boom', '爆炸音必须是用户指定的文件名');
  assertTrue(FIREWORK_LAUNCH_SOUND !== FIREWORK_BURST_SOUND, '发射与爆炸必须两个不同的音');
  for (const id of [FIREWORK_LAUNCH_SOUND, FIREWORK_BURST_SOUND]) {
    assertTrue(SOUND_IDS.includes(id), `${id} 必须在预载清单里（否则静默无声）`);
    assertEqual(soundFileName(id), `${id}.mp3`, `${id} 必须是 .mp3（漏扩展名覆盖表 / 拼错 = 404 静默）`);
    assertTrue(SOUND_VOLUMES[id] > 0, `${id} 必须有正音量（0/缺失 = 听不见）`);
    assertTrue((SOUND_VOICE_LIMITS[id] ?? DEFAULT_SOUND_VOICES) > 1,
      `${id} 必须多声道（实测 ${SOUND_VOICE_LIMITS[id] ?? DEFAULT_SOUND_VOICES}）—— 多朵并发会互相剪断`);
  }
});

test('烟花音效：发射响 firework-fire、燃爆响 firework-boom（各一次）', () => {
  // 用户 2026-12-06：「给烟花加上声音特效，发射的时候的声音：firework-fire.mp3，
  // 爆炸音效：firework-boom.mp3」。
  // ☠️ 失效形态是**静默**的：事件全对、粒子照旧、只有声音没接上（`playRequests`
  // 里那个 id 恒为 0）。故本用例必须从真实入口（放方块 → 开启 → 逐帧推进）走一遍。
  const { game, world, registry } = makeFixture();
  const played = [];
  game.audioManager = {
    play: (id, volume) => { played.push([id, volume]); return true; },
  };
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  world.setBlock(6, 5, 5, fw, 0);
  // ⚠️ 不能直接调 `game.fireworks.update` —— 音效接线在**装配层**（`_updateFireworks`），
  //   绕过它就会变成「系统能播，但游戏里没人调它」这种假绿。
  game.fireworks.turnOn(6, 5, 5);
  game._updateFireworks(0, 0.016);
  assertEqual(played.length, 1, '发射必须响一声');
  assertEqual(played[0][0], 'firework-fire', '发射音必须是用户指定的 firework-fire');
  // 飞到既定高度（rand 恒 0 → 高度下界 18；起飞格 y+1 ⇒ 实际飞 17 格）
  const needMs = (FIREWORK.burstHeightMin - 1) / FIREWORK.ascentSpeed * 1000;
  game._updateFireworks(needMs + 1, 0.016);
  assertEqual(played.length, 2, '燃爆必须再响一声');
  assertEqual(played[1][0], 'firework-boom', '燃爆音必须是用户指定的 firework-boom');
  // 音量走唯一权威表，不是装配层字面量（否则调音量要改两处）
  assertEqual(played[0][1], SOUND_VOLUMES['firework-fire'], '发射音音量必须取 SOUND_VOLUMES');
  assertEqual(played[1][1], SOUND_VOLUMES['firework-boom'], '燃爆音音量必须取 SOUND_VOLUMES');
});

test('徒手摸小动物音效契约：touch 在预载清单里、文件名 / 音量齐全、单声道', () => {
  // 用户 2026-12-07：「玩家徒手推动物的时候，增加一个音效：touch.mp3」。
  // ☠️ 四个失效形态全是**静默**的（页面照常能玩、只有一句 console.warn）：
  //   ① 漏进 `SOUND_IDS` ⇒ `preload()` 不加载 ⇒ `play()` 只涨计数、一点声不出；
  //   ② 文件名拼错 ⇒ 404 被 catch 吞；
  //   ③ 漏 `SOUND_VOLUMES` ⇒ 触发点只能写字面量（红线 1）；
  //   ④ 误配多声道 —— 本音是**单次交互反馈**，不应像士兵连射那样开池。
  // ⚠️ 本用例必须落在 **Node 可跑**的档位：`check:data` 只遍历 `SOUND_IDS` 里的 id，
  //   漏进清单它拓不到（烟花那条同类用例的注释已记过这个盲区）。
  assertEqual(PASSIVE_TOUCH_SOUND, 'touch', '必须是用户指定的 touch.mp3');
  assertTrue(SOUND_IDS.includes(PASSIVE_TOUCH_SOUND), 'touch 必须在预载清单里（否则静默无声）');
  assertEqual(soundFileName(PASSIVE_TOUCH_SOUND), 'touch.mp3',
    '必须是 .mp3（漏扩展名覆盖表 / 拼错 = 404 静默）；且不得进 overrides');
  assertTrue(SOUND_VOLUMES[PASSIVE_TOUCH_SOUND] > 0,
    `必须有正音量（实测 ${SOUND_VOLUMES[PASSIVE_TOUCH_SOUND]}）—— 0/缺失 = 听不见`);
  assertEqual(SOUND_VOICE_LIMITS[PASSIVE_TOUCH_SOUND] ?? DEFAULT_SOUND_VOICES, 1,
    '必须单声道（单次交互反馈；多声道只属于连射类音效）');
});

test('TNT 连锁：第二发 TNT 也开启它半径内的烟花方块', () => {
  const { game, world, registry } = makeFixture();  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  const tnt = registry.idOf('tnt');
  world.setBlock(5, 5, 5, tnt);
  world.setBlock(6, 5, 5, tnt);        // 连锁 TNT
  world.setBlock(8, 5, 5, fw, 0);      // 只在第二发的半径内（距首爆 3 格）
  game.explodeTnt(5, 5, 5);
  assertEqual(isFireworkOn(world.getBlockMeta(8, 5, 5)), false, '首爆够不到它');
  // 推进连锁到期
  const far = Math.max(...game._tntChain.map((t) => t.dueAt)) + 1;
  game._updateTntChain(far);
  assertTrue(isFireworkOn(world.getBlockMeta(8, 5, 5)), '连锁那一发必须开启它');
});

// ---------------------------------------------------------------- ① 矿车 → TNT

/** 一辆朝 +X 行驶的车，前方格坐标 front。 */
function makeCar(x, y, z, orientation = 0) {
  return {
    position: [x, y, z],
    orientation,
    movementState: MOVEMENT.FORWARD,
    lastTrack: [Math.floor(x), y, Math.floor(z)],
    pendingTargetCell: null,
    linked: [],
  };
}

test('planMinecartStep：前方格是 TNT → 上报引爆意图（不写世界）', () => {
  const { world, registry } = makeFixture();
  const tnt = registry.idOf('tnt');
  const track = registry.idOf('sand_train_track');
  // 车在 x=5.99（round=6），朝 +X；前方格 x=7
  for (let x = 4; x <= 8; x++) world.setBlock(x, 5, 5, track);
  world.setBlock(7, 5, 5, tnt);
  const r = planMinecartStep({
    state: makeCar(5.99, 5, 5), dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertTrue(!!r.detonateTnt, '必须上报引爆意图');
  assertEqual(key(r.detonateTnt), key([7, 5, 5]), '目标必须是前方那格 TNT');
  assertEqual(world.getBlockId(7, 5, 5), tnt, '同构层不得写世界（红线 8）');
});

test('planMinecartStep：车所在格是 TNT → 也上报（玩家可在车格补放）', () => {
  const { world, registry } = makeFixture();
  const tnt = registry.idOf('tnt');
  const track = registry.idOf('sand_train_track');
  for (let x = 4; x <= 8; x++) world.setBlock(x, 5, 5, track);
  world.setBlock(6, 5, 5, tnt);   // 车所在格（round=6 / floor=6）
  const r = planMinecartStep({
    state: makeCar(6.0, 5, 5), dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertTrue(!!r.detonateTnt, '所在格是 TNT 也必须上报');
  assertEqual(key(r.detonateTnt), key([6, 5, 5]));
});

test('planMinecartStep：没有 TNT → 不上报', () => {
  const { world, registry } = makeFixture();
  const track = registry.idOf('sand_train_track');
  for (let x = 4; x <= 8; x++) world.setBlock(x, 5, 5, track);
  const r = planMinecartStep({
    state: makeCar(5.99, 5, 5), dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertEqual(r.detonateTnt, null, '无 TNT 不得上报');
});

test('planMinecartStep：idle 车贴着 TNT 不得引爆（那是「相邻」不是「碰撞」）', () => {
  const { world, registry } = makeFixture();
  const tnt = registry.idOf('tnt');
  const track = registry.idOf('sand_train_track');
  for (let x = 4; x <= 8; x++) world.setBlock(x, 5, 5, track);
  world.setBlock(7, 5, 5, tnt);
  const state = { ...makeCar(5.99, 5, 5), movementState: MOVEMENT.IDLE };
  const r = planMinecartStep({
    state, dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertEqual(r.detonateTnt, null, 'idle 车不得引爆相邻 TNT');
});

test('planMinecartStep：非 TNT 方块不触发引爆', () => {
  const { world, registry } = makeFixture();
  const track = registry.idOf('sand_train_track');
  for (let x = 4; x <= 8; x++) world.setBlock(x, 5, 5, track);
  world.setBlock(7, 5, 5, registry.idOf('stone'));   // 实心但不是 TNT
  const r = planMinecartStep({
    state: makeCar(5.99, 5, 5), dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertEqual(r.detonateTnt, null, '只有 tnt 才引爆');
});

test('planMinecartStep：所有返回路径都带 detonateTnt 字段（防漏改）', () => {
  const { world, registry } = makeFixture();
  const track = registry.idOf('sand_train_track');
  for (let x = 4; x <= 8; x++) world.setBlock(x, 5, 5, track);
  // idle 分支
  const idle = planMinecartStep({
    state: { ...makeCar(5, 5, 5), movementState: MOVEMENT.IDLE },
    dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertTrue('detonateTnt' in idle, 'idle 分支必须带该字段');
  // 前方无轨道 → 停车分支
  const noTrack = planMinecartStep({
    state: makeCar(5.99, 5, 5), dt: 0.016,
    world: (() => { const w = new WorldData(registry); const c = new ChunkColumn(0, 0); c.state = 'ready'; w.add(c); w.setBlock(6, 5, 5, track); return w; })(),
    registry, service: null, selfId: 'm1',
  });
  assertTrue('detonateTnt' in noTrack, '停车分支必须带该字段');
  // 正常位移分支
  const move = planMinecartStep({
    state: makeCar(5.0, 5, 5), dt: 0.016, world, registry, service: null, selfId: 'm1',
  });
  assertTrue('detonateTnt' in move, '位移分支必须带该字段');
});
