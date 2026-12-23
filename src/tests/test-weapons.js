// src/tests/test-weapons.js — M4：武器纯逻辑层（catalog / policy / MAG7 扫描 / 控制器）
// 覆盖 M4 规格 §3/§4.2：冷却与 transform 目录冻结、不可破坏名单、
// MAG7「先过滤再计 40」扫描语义、单发/连射状态机、开关豁免。
import { test } from './runner.js';
import { assertEqual, assertFalse, assertTrue, assertDeepEqual } from './assert.js';
import { WEAPON_HITTABLE_TYPES, ARM_PUNCH } from '../entities/entity-types.js';
import { createRegistry } from '../voxel/block-registry.js';
import {
  WEAPON_IDS, WEAPONS, MAX_ACTIVE_TRACERS, SWORD_SWING_SECONDS, MACE_SWING_SECONDS,
} from '../player/weapons/weapon-catalog.js';
import { isWeaponDestructible, isMag7Candidate, isGunPassThrough } from '../player/weapons/weapon-target-policy.js';
import { collectMag7Changes } from '../player/weapons/mag7-pattern.js';
import { WeaponController } from '../player/weapons/weapon-controller.js';
import { BLOCKS } from '../voxel/blocks-data.js';

/** 登记**全部生产方块**的 registry（成员判据必须落在真实声明上，不是桩件的想象） */
function makeFullRegistry() {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  return registry;
}

const WEAPON_BLOCK_NAMES = ['air', 'stone', 'water', 'bedrock', 'end_stone',
  'end_stone_bricks', 'playground_block', 'playground_center_block', 'nuke'];

function makeRegistryWithWeaponBlocks() {
  const registry = createRegistry();
  for (const name of WEAPON_BLOCK_NAMES) {
    registry.register(name, {
      solid: name !== 'air' && name !== 'water',
      cullMode: name === 'water' ? 'transparent' : 'opaque',
      // 不可破坏由 registry 单一权威提供，本 fixture 与 `blocks-data.js` 同口径：
      // M8 登记 bedrock，**M9 追加创造台两项**（登记 indestructible 与「移出背包」成对做）。
      // ⚠️ fixture 漏标会让下面几条断言「照抄计划的翻转」后假失败 —— 两侧必须同步。
      indestructible: name === 'bedrock' || name === 'playground_block'
        || name === 'playground_center_block',
    });
  }
  registry.freeze();
  return {
    registry,
    ids: Object.fromEntries(WEAPON_BLOCK_NAMES.map((name) => [
      name === 'end_stone' ? 'endStone' : name === 'playground_block' ? 'playground' : name,
      registry.idOf(name),
    ])),
  };
}

function makeControllerFixture() {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    singleCalls: 0,
    batchCalls: 0,
    lastChange: null,
    setBlock(change) { this.singleCalls++; this.lastChange = change; return { changes: [{}] }; },
    setBlocks(changes) { this.batchCalls++; this.lastBatch = changes; return { changes: [{}] }; },
  };
  const effects = [];
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [2, 0, 0], dist: 2 },
  };
  return {
    registry,
    ids,
    editor,
    aim,
    controller: new WeaponController({
      registry,
      blockQuery: { getBlockId: () => ids.stone },
      editor,
      onEffect: (effect) => effects.push(effect),
    }),
    effects,
  };
}

// ---------- catalog ----------

test('weapon catalog: 冷却/扫描/曳光池上限与 minigun YXZ 固定', () => {
  assertEqual(WEAPONS[WEAPON_IDS.PISTOL].cooldown, 0.09);
  assertEqual(WEAPONS[WEAPON_IDS.MAG7].cooldown, 1.5);
  assertEqual(WEAPONS[WEAPON_IDS.MINIGUN].cooldown, 0.07);
  assertEqual(WEAPONS[WEAPON_IDS.MAG7].scan.maxBlocks, 40);
  assertEqual(WEAPONS[WEAPON_IDS.MINIGUN].transform.rotationOrder, 'YXZ');
  assertEqual(MAX_ACTIVE_TRACERS, 32);
  assertFalse(WEAPONS[WEAPON_IDS.PISTOL].automatic === false);
  assertFalse(WEAPONS[WEAPON_IDS.MAG7].automatic === true);
});

test('weapon catalog: 递归冻结，渲染层不得改写玩法目录', () => {
  assertTrue(Object.isFrozen(WEAPONS));
  assertTrue(Object.isFrozen(WEAPONS[WEAPON_IDS.PISTOL].transform));
  assertTrue(Object.isFrozen(WEAPONS[WEAPON_IDS.PISTOL].transform.scale));
  assertTrue(Object.isFrozen(WEAPONS[WEAPON_IDS.MAG7].scan));
});

// ---------- policy ----------

test('weapon policy: bedrock/创造台不可破坏，end_stone/水/end_stone_bricks 可破坏', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  assertFalse(isWeaponDestructible(ids.bedrock, registry));
  // ⚠️ **v2.90 翻转**：end_stone 的武器专属免疫已按用户要求关闭（「把这个设定去掉」）。
  // 它现在与 stone 一样可被枪械/MAG7 消除。副作用：end_stone 也是水底层与地标基座底，
  // 故现在能被打穿（用户要的「也可以被消除」）。
  assertTrue(isWeaponDestructible(ids.endStone, registry));
  // ⚠️ **M9 翻转**：创造台两项已登记进 indestructibleTable → 枪械打不动平台本体
  // （M8 期间这两条曾是 assertTrue —— 同一事实在两个 Epic 的不同状态，不是矛盾）。
  assertFalse(isWeaponDestructible(ids.playground, registry));
  assertFalse(isWeaponDestructible(registry.idOf('playground_center_block'), registry));
  assertFalse(isWeaponDestructible(ids.air, registry));
  assertTrue(isWeaponDestructible(ids.stone, registry));
  assertTrue(isWeaponDestructible(ids.water, registry));
  assertTrue(isWeaponDestructible(registry.idOf('end_stone_bricks'), registry));
  // MAG7 候选与枪械破坏同一名单（创造台两项走 indestructibleTable → 不是候选）
  assertFalse(isMag7Candidate(ids.playground, registry));
  assertTrue(isMag7Candidate(ids.water, registry));
  // end_stone 现在也是 MAG7 候选（isMag7Candidate 转调 isWeaponDestructible）
  assertTrue(isMag7Candidate(ids.endStone, registry));
});

test('weapon policy: nuke 不可被枪械 / MAG7 破坏（只能被点燃）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  // ☠️ **这是武器策略断言的唯一落点**（`test-nuke.js` 不重复写）。
  // 核弹靠 `WEAPON_ONLY_IMMUNE` 名单（武器专属收紧），**不靠** `indestructibleTable`
  // （那是全局语义：徒手也挖不掉；核弹可以被徒手四连挥拆掉）。
  assertFalse(isWeaponDestructible(ids.nuke, registry),
    '普通枪开着 gunBlockDamage 命中核弹时不得删掉它（否则既不爆炸也不走引信）');
  assertFalse(isMag7Candidate(ids.nuke, registry),
    'MAG7 体积扫描不得把核弹当候选删掉');
  // 对照：它不是全局不可破坏 —— registry 侧仍答 false（否则徒手也挖不掉）
  assertFalse(registry.isIndestructible(ids.nuke), 'nuke 不得进 indestructibleTable');
});

// ---------- MAG7 扫描 ----------

test('MAG7: 3×3 扫描先过滤再计 40，水可删且基岩/创造台不可删', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  // ⚠️ (4,0,0) 用 **bedrock** 而不是 end_stone 作「不可删」样本：v2.90 后 end_stone 已可删，
  // 本用例要钉的是「indestructibleTable 里的方块不被 MAG7 当候选」，故用真正不可破坏的 bedrock。
  // （end_stone 现在可删的行为由上方 policy 用例钉住。）
  const query = {
    getBlockId: (x, y, z) => x === 3 && y === 0 && z === 0 ? ids.water
      : x === 4 && y === 0 && z === 0 ? ids.bedrock
      : x === 5 && y === 0 && z === 0 ? ids.playground : ids.stone,
  };
  const changes = collectMag7Changes({
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
  }, query, registry);
  assertTrue(changes.length <= 40);
  // 水格 (3,0,0) 作为候选并删除（mc-lite 语义）
  assertTrue(changes.some((c) => c.x === 3 && c.y === 0 && c.z === 0 && c.id === 0));
  // 不可破坏的格位不出现在变更中。注意断言必须落到具体格位而非整个 x 列：
  // 扫描截面覆盖各 x 值的 3×3 邻域，(4,-1,0) 等邻格是 stone、合法入选。
  assertFalse(changes.some((c) => c.x === 4 && c.y === 0 && c.z === 0));
  // ⚠️ **M9 翻转**：playground 已登记进 indestructibleTable → (5,0,0) 不作为候选被删
  // （M8 期间本条曾是 assertTrue —— 平台本体可被 MAG7 打掉是撕裂状态）。
  assertFalse(changes.some((c) => c.x === 5 && c.y === 0 && c.z === 0));
  // 输出形状与**由命中点向外**的排序
  for (const c of changes) assertEqual(c.meta, 0);
  // ⚠️ v1.67 改：排序键从「距离组」改为**到命中点的真实几何距离**。
  // 距离组 `floor((d-1)/2)` 是沿**视线**的采样距离，同组内 3×3 截面的九格彼此距离差很大
  // （实测相邻两项 1.732 → 1.414，反而变近了）—— 白闪波浪直接沿用它时观感是
  // 「先向外扩散一小圈又收回来」。破坏行为不受影响（只依赖哪些格被删，不依赖次序）。
  // 无 target 时基准点退回相机原点。
  for (let i = 1; i < changes.length; i++) {
    assertTrue(changes[i].centerDist >= changes[i - 1].centerDist - 1e-9,
      `须按到命中点的距离非递减：第 ${i} 项 ${changes[i].centerDist} < 前一项 ${changes[i - 1].centerDist}`);
  }
});

test('MAG7: 世界坐标去重（0.5 步长相邻采样同格只留一次）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const query = { getBlockId: () => ids.stone };
  const changes = collectMag7Changes({
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
  }, query, registry);
  const keys = new Set(changes.map((c) => `${c.x},${c.y},${c.z}`));
  assertEqual(keys.size, changes.length, '无重复坐标');
});

// ---------- MAG7 曳光终点不变式（恒在准心轴上） ----------

/**
 * 把曳光终点相对 origin 分解到准心基底，得到 forward/right/up 三个分量。
 * 不变式：right 与 up 分量必须恒为 0 —— 终点一旦有横向/纵向分量，曳光就斜向偏转、
 * 与枪管方向不对齐（用户实玩报告的观感来源）。
 */
function decomposeEndOnAimAxis(aim, end) {
  const d = [end[0] - aim.origin[0], end[1] - aim.origin[1], end[2] - aim.origin[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return { forward: dot(d, aim.forward), right: dot(d, aim.right), up: dot(d, aim.up) };
}

test('MAG7: 准心无命中但邻格有方块时，曳光终点仍在准心轴上（不得斜向偏转）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    batchCalls: 0,
    lastBatch: null,
    setBlock() { return { changes: [] }; },
    setBlocks(changes) { this.batchCalls++; this.lastBatch = changes; return { changes: [] }; },
  };
  const controller = new WeaponController({
    registry,
    // 正前方（forward=+X）整条射线全是空气；右邻格（right=+Z，z=1）是一片石墙。
    // MAG7 是 right/up 基底上 i,j∈{-1,0,1} 的 3×3 体积扫描，必然扫到右邻格 ——
    // 这正是用户报告的场景：准心没瞄到任何方块，射界内却击中了旁边的方块。
    blockQuery: {
      getBlockId: (x, y, z) => (z === 1 && x >= 1 && x <= 6 && y === 0 ? ids.stone : ids.air),
    },
    editor,
    onEffect: () => {},
  });
  controller.select('mag7');
  const aim = {
    origin: [0.5, 0.5, 0.5], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: null, // 准心射线无命中（正前方全空气）
  };
  const fired = controller.fireOnce(aim);
  assertEqual(fired.length, 1);
  // 前置断言：复现条件确实成立（候选存在、且首个候选偏离准心轴）——
  // 否则下面的不变式断言根本不触发被测分支，会恒真。
  assertTrue(editor.lastBatch.length > 0, '右邻格石墙必须产生候选');
  const first = editor.lastBatch[0];
  assertTrue(first.y !== 0 || first.z !== 0, '首个候选必须偏离准心轴');
  const axis = decomposeEndOnAimAxis(aim, fired[0].end);
  assertEqual(axis.right, 0, '终点横向分量必须为 0');
  assertEqual(axis.up, 0, '终点纵向分量必须为 0');
  assertEqual(axis.forward, 10, '准心无命中 → 终点为前方 10 格（mc-lite raycaster.far=10）');
});

test('MAG7: 准心命中时曳光终点停在 target.dist 且仍在准心轴上', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => ids.stone },
    editor: { setBlock() {}, setBlocks() { return { changes: [] }; } },
    onEffect: () => {},
  });
  controller.select('mag7');
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [3, 0, 0], dist: 3 },
  };
  const fired = controller.fireOnce(aim);
  const axis = decomposeEndOnAimAxis(aim, fired[0].end);
  assertEqual(axis.forward, 3, '终点距离 = 准心命中距离');
  assertEqual(axis.right, 0);
  assertEqual(axis.up, 0);
});

test('MAG7: 准心命中超出扫描范围时曳光终点钳到 10 格', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => ids.stone },
    editor: { setBlock() {}, setBlocks() { return { changes: [] }; } },
    onEffect: () => {},
  });
  controller.select('mag7');
  // 主 DDA 的 REACH 是 40 格，远大于 MAG7 的 1~10 格扫描范围
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [25, 0, 0], dist: 25 },
  };
  const fired = controller.fireOnce(aim);
  const axis = decomposeEndOnAimAxis(aim, fired[0].end);
  assertEqual(axis.forward, 10, '终点钳到 MAG7 扫描范围上限');
  assertEqual(axis.right, 0);
  assertEqual(axis.up, 0);
});

// ---------- controller ----------

test('WeaponController: MAG7 单发且无视开关，手枪按住依冷却重复', () => {
  const { controller, editor, aim } = makeControllerFixture();
  controller.select('mag7');
  controller.setBlockDamage(false);
  controller.pointerDown(aim);
  controller.update(1.5, aim);
  assertEqual(editor.batchCalls, 1);
  controller.pointerUp(); controller.select('pistol');
  controller.setBlockDamage(true);
  controller.pointerDown(aim); controller.update(0.09, aim);
  assertEqual(editor.singleCalls, 2);
});

test('WeaponController: R 键循环八次回到徒手（2026-12-09 追加镐子；2026-12-22 追加战锤）', () => {
  const { controller } = makeControllerFixture();
  assertEqual(controller.debugState().selectedId, 'arm');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'pickaxe');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'pistol');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'mag7');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'minigun');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'sword');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'mace');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'carbine');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'arm');
});

test('pickaxe: 进 catalog —— tool 标记、无 melee/carbine/automatic、伤害派生自 ARM_PUNCH', () => {
  const p = WEAPONS[WEAPON_IDS.PICKAXE];
  assertTrue(!!p, 'WEAPONS 须有 pickaxe 条目（否则 select() 判据拒绝它）');
  assertTrue(p.tool === true, 'tool 标记是分流判据');
  assertFalse(!!p.melee, '不得加 melee（view-weapon 会去 load 不存在的 GLB）');
  assertFalse(!!p.carbine, '不得加 carbine（会走弹匣门）');
  assertFalse(!!p.automatic, '不得加 automatic（镐子不进 pointerDown）');
  assertEqual(p.entityDamage, ARM_PUNCH.damage, '伤害派生自手臂口径，不写第二份 1');
  assertEqual(p.entityRange, ARM_PUNCH.range, '射程派生自手臂口径');
});

// ---------- 2026-12-22：近战重武器战锤（mace）----------

test('mace: 进 catalog —— melee + mace 分流标记，无枪械字段，冷却派生自动画时长', () => {
  const m = WEAPONS[WEAPON_IDS.MACE];
  assertTrue(!!m, 'WEAPONS 须有 mace 条目（否则 select() 判据拒绝它）');
  assertTrue(m.melee === true, '战锤必须标记 melee（controller 据此走 _fireMelee：不写方块/不发曳光）');
  assertTrue(m.mace === true, 'mace 标记是视图分流判据（走 MaceView 而不是 viewWeapon）');
  assertFalse(!!m.carbine, '不得加 carbine（会走弹匣门）');
  assertFalse(!!m.automatic, '不得加 automatic（战锤是单发：左键一下一砸）');
  assertEqual(m.tracer, undefined, '战锤不发曳光');
  assertEqual(m.muzzleAnchor, undefined, '战锤无枪口锚点');
  assertEqual(m.entityDamage, 50, '伤害与剑一致（用户 2026-12-23 裁定）');
  assertEqual(m.entityDamage, WEAPONS[WEAPON_IDS.SWORD].entityDamage,
    '☠️ 伤害必须与剑同一权威（红线 1：不得写两份字面量）');
  assertEqual(m.entityRange, 5.5, '射程 5.5（必须 ≥ 焰魔站定环 5.0 + 一步余量 0.11）');
  assertTrue(m.entityRange >= 5.11, '☠️ 射程硬约束：不得低于 5.11（否则焰魔站环上永远打不到）');
  assertEqual(m.sound, 'player_swing', '挥砍音复用既有素材');
  assertEqual(m.hitSound, 'emp_activated', '命中音复用既有素材');
  assertEqual(m.knockbackDistance, 1.1, '击退 1.1（略强于剑 0.9）');
  assertTrue(m.knockbackDistance < 1.2,
    '☠️ 击退不得 ≥ 丧尸排斥半径 1.2（否则一次击退跳进连锁推挤）');
  assertEqual(m.swingSeconds, MACE_SWING_SECONDS, '挥砸时长 = MACE_SWING_SECONDS（唯一权威）');
  assertEqual(m.cooldown, MACE_SWING_SECONDS,
    '冷却必须派生自 MACE_SWING_SECONDS（不得写第二个字面量 —— 红线 1）');
  assertEqual(m.cooldown, m.swingSeconds,
    '冷却必须与动画时长相等：不等就是「动画回位了冷却还在烧」的空档');
  assertTrue(Object.isFrozen(m));
});

test('mace: 剑带 stormLance/cinderFall，战锤带 frostDart（互不串门）', () => {
  const m = WEAPONS[WEAPON_IDS.MACE];
  assertTrue(!!m.frostDart, '战锤带自己的蓄力大招 frostDart（2026-12-23）');
  assertFalse(!!m.stormLance, '战锤无 stormLance');
  assertFalse(!!m.cinderFall, '战锤无 cinderFall');
  assertFalse(!!WEAPONS[WEAPON_IDS.SWORD].frostDart, '剑无 frostDart');
});

test('WeaponController: 开关关闭时手枪只阻挡不写世界，冷却期内不重复', () => {
  const { controller, editor, aim, effects } = makeControllerFixture();
  controller.select('pistol');
  controller.setBlockDamage(false);
  const fired = controller.fireOnce(aim);
  assertEqual(fired.length, 1);
  assertEqual(editor.singleCalls, 0);
  assertEqual(fired[0].end[0], 2); assertEqual(fired[0].end[1], 0); assertEqual(fired[0].end[2], 0);
  assertEqual(effects.length, 1);
  // 同一冷却期内再次 fireOnce → 空数组
  assertEqual(controller.fireOnce(aim).length, 0);
});

test('WeaponController: 开关开启且冷却结束后手枪删首个命中', () => {
  const { controller, editor, aim } = makeControllerFixture();
  controller.select('pistol');
  controller.setBlockDamage(true);
  controller.fireOnce(aim);
  controller.update(0.09, aim);
  const fired = controller.fireOnce(aim);
  assertEqual(fired.length, 1);
  assertEqual(editor.singleCalls, 2);
  assertEqual(editor.lastChange.x, 2);
  assertEqual(editor.lastChange.y, 0);
  assertEqual(editor.lastChange.z, 0);
  assertEqual(editor.lastChange.id, 0);
});

test('WeaponController: 不可破坏方块（bedrock）命中曳光停在 target.dist 但不写世界', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    singleCalls: 0,
    setBlock() { this.singleCalls++; return { changes: [] }; },
    setBlocks() { return { changes: [] }; },
  };
  // ⚠️ v2.90 后 end_stone 可破坏，本用例改用 bedrock 钉「不可破坏方块不写世界」这条路径。
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => ids.bedrock },
    editor,
    onEffect: () => {},
  });
  controller.select('pistol');
  controller.setBlockDamage(true);
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [4, 0, 0], dist: 4 },
  };
  const fired = controller.fireOnce(aim);
  assertEqual(fired.length, 1);
  assertEqual(fired[0].end[0], 4);
  assertEqual(editor.singleCalls, 0);
});

test('WeaponController: 命中 nuke 调 onIgniteNuke 并早退（不走破坏）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    singleCalls: 0,
    batchCalls: 0,
    setBlock() { this.singleCalls++; return { changes: [] }; },
    setBlocks() { this.batchCalls++; return { changes: [] }; },
  };
  const ignited = [];
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => ids.nuke },
    editor,
    onEffect: () => {},
    onIgniteNuke: (x, y, z) => { ignited.push([x, y, z]); return true; },
  });
  controller.select('pistol');
  // ⚠️ **必须开着方块破坏**：关着时「不写世界」是开关的功劳，不是 nuke 分支的功劳
  //   ⇒ 判据零判别力（testing-policy §2.7 无效盲区）。
  controller.setBlockDamage(true);
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [4, 0, 0], dist: 4 },
  };
  const fired = controller.fireOnce(aim);
  assertEqual(fired.length, 1);
  assertEqual(ignited.length, 1, 'onIgniteNuke 必须被调一次');
  assertEqual(ignited[0].join(','), '4,0,0', '传的是命中格');
  assertEqual(editor.singleCalls, 0, '☠️ 不得走破坏分支（否则核弹被删而不是点燃）');
  assertEqual(fired[0].impacts.length, 0, '早退 ⇒ 无 impact');
});

test('WeaponController: 命中 nuke 但未注入 onIgniteNuke ⇒ 不写世界（不删核弹）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    singleCalls: 0,
    setBlock() { this.singleCalls++; return { changes: [] }; },
    setBlocks() { return { changes: [] }; },
  };
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => ids.nuke },
    editor,
    onEffect: () => {},
  });
  controller.select('pistol');
  controller.setBlockDamage(true);
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [4, 0, 0], dist: 4 },
  };
  controller.fireOnce(aim);
  assertEqual(editor.singleCalls, 0, '缺省回调时也不得删核弹');
});

test('WeaponController: 加特林按住连射，每个冷却周期一次', () => {  const { controller, aim } = makeControllerFixture();
  controller.select('minigun');
  controller.pointerDown(aim);
  const afterDown = controller.debugState().shotsFired;
  assertEqual(afterDown, 1);
  controller.update(0.07, aim);
  assertEqual(controller.debugState().shotsFired, afterDown + 1);
  controller.update(0.07, aim);
  assertEqual(controller.debugState().shotsFired, afterDown + 2);
});

test('WeaponController: 无 DDA 命中时曳光终点为前方 40 格', () => {
  const { controller, aim } = makeControllerFixture();
  controller.select('pistol');
  const missed = { ...aim, target: { hit: false } };
  const fired = controller.fireOnce(missed);
  assertEqual(fired.length, 1);
  assertEqual(fired[0].end[0], 40);
});

test('WeaponController: 效果事件为纯对象且经 onEffect 送达', () => {
  const { controller, aim, effects } = makeControllerFixture();
  controller.select('pistol');
  const fired = controller.fireOnce(aim);
  assertEqual(effects.length, 1);
  const effect = fired[0];
  assertEqual(effect.type, 'shot');
  assertEqual(effect.weaponId, 'pistol');
  assertEqual(effect.sound, 'gun_fire');
  assertEqual(effect.tracer.color, 0xffff00);
  // start = origin + right*localStart[0] + up*localStart[1] - forward*localStart[2]
  // v3.74：手枪 localStart **逐位等于实测枪口锚点** (0.525, −0.5631, −1.5133)
  //（用户「曳光起点一起改到实测枪口」）。
  //
  // ☠️ **本 fixture 的基不是相机基**：它用 forward=[1,0,0] / right=[0,0,1]，
  // 而 `localStart` 的语义是**相机空间**（forward = −Z）。所以这里只钉「公式逐位正确」，
  // 「在相机前方」那一条改用**真实相机基**的独立算式验（下面第二段）。
  // 旧冻结值 (0.98, −0.33, 0.3) 来自旧 localStart [0.3,−0.33,−0.98]：它的 z 符号对，
  // 错的是 x/y 与真实枪口不符（本轮修掉）。
  const anchor = WEAPONS[WEAPON_IDS.PISTOL].muzzleAnchor;
  assertEqual(effect.start[0], -anchor[2]);
  assertEqual(effect.start[1], anchor[1]);
  assertEqual(effect.start[2], anchor[0]);
  // 真实相机基（origin=0, forward=[0,0,−1], right=[1,0,0], up=[0,1,0]）下
  // start 必须逐位等于锚点 ⇒ 曳光与枪口火星同源，且在前方（z < 0）。
  const camStart = [...effect.localStart];
  assertEqual(camStart.join(','), anchor.join(','), '真实相机基下曳光起点须逐位等于枪口锚点');
  assertTrue(camStart[2] < 0, '枪口必须在相机前方（相机朝 −Z）');
});

// ---------- M6：实体伤害、最近命中与遮挡 ----------

test('weapon catalog: M6 实体伤害与射程六个冻结数值', () => {
  // M6 规格 §1 表格逐项对齐 mc-lite。这些数值是**玩法契约**（手枪四发死、加特林三发死、
  // MAG7 一击死），改错了玩家立刻能感觉出来，但没人会主动发现 —— 故用门禁断言钉住。
  assertEqual(WEAPONS[WEAPON_IDS.PISTOL].entityDamage, 25);
  assertEqual(WEAPONS[WEAPON_IDS.PISTOL].entityRange, 40);
  assertEqual(WEAPONS[WEAPON_IDS.MINIGUN].entityDamage, 35);
  assertEqual(WEAPONS[WEAPON_IDS.MINIGUN].entityRange, 40);
  assertEqual(WEAPONS[WEAPON_IDS.MAG7].entityDamage, 999);
  assertEqual(WEAPONS[WEAPON_IDS.MAG7].entityRange, 10);
  // 生命 100 口径的推论：手枪 4 发、加特林 3 发、MAG7 1 发致死
  assertEqual(Math.ceil(100 / WEAPONS[WEAPON_IDS.PISTOL].entityDamage), 4);
  assertEqual(Math.ceil(100 / WEAPONS[WEAPON_IDS.MINIGUN].entityDamage), 3);
  assertEqual(Math.ceil(100 / WEAPONS[WEAPON_IDS.MAG7].entityDamage), 1);
  // MAG7 实体射程必须等于其方块扫描上限（同一把枪的两个射程口径不得漂移）
  assertEqual(WEAPONS[WEAPON_IDS.MAG7].entityRange, WEAPONS[WEAPON_IDS.MAG7].scan.max);
  // 新增字段同样递归冻结（渲染层不得改写玩法目录）
  assertTrue(Object.isFrozen(WEAPONS[WEAPON_IDS.PISTOL]));
});

/**
 * 实体命中 fixture：可控的实体命中距离 + DDA 方块距离，记录 raycast 查询与 damage 调用。
 *
 * fake `raycast` **模拟 `EntityManager.raycast` 的 maxDist 裁剪语义**（dist > maxDist 返回
 * null）—— 若 fake 不裁剪，「MAG7 10.1 格不伤害」这条断言会因 fake 总是返回命中而恒过，
 * 测不出 controller 是否真的把 entityRange 传给了查询（testing-policy §2.5）。
 *
 * @param {{entityDist?: number|null, blockDist?: number, entityId?: string}} [opts]
 */
function makeEntityControllerFixture({ entityDist = null, blockDist = 4, entityId = 'z0' } = {}) {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    singleCalls: 0,
    batchCalls: 0,
    setBlock(change) { this.singleCalls++; this.lastChange = change; return { changes: [{}] }; },
    setBlocks(changes) { this.batchCalls++; this.lastBatch = changes; return { changes: [{}] }; },
  };
  /** @type {Array<{origin:number[], dir:number[], maxDist:number, predicate:Function}>} */
  const raycastCalls = [];
  /** @type {Array<{id:string, amount:number, nowMs:number}>} */
  const damageCalls = [];
  /** @type {Array<{id:string, dist:number}>} v2.65：近战击退调用记录 */
  const knockbackCalls = [];
  const entityQuery = {
    raycast(origin, dir, maxDist, predicate) {
      raycastCalls.push({ origin, dir, maxDist, predicate });
      if (entityDist === null) return null;
      if (entityDist > maxDist) return null; // 模拟真实 raycast 的 maxDist 裁剪
      return {
        id: entityId, type: 'zombie', dist: entityDist,
        point: [origin[0] + dir[0] * entityDist, origin[1] + dir[1] * entityDist, origin[2] + dir[2] * entityDist],
      };
    },
    damage(id, amount, nowMs) {
      damageCalls.push({ id, amount, nowMs });
      return { dead: amount >= 100, health: Math.max(0, 100 - amount) };
    },
    knockback(id, dist) {
      knockbackCalls.push({ id, dist });
      return true;
    },
  };
  const effects = [];
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: blockDist === Infinity
      ? { hit: false }
      : { hit: true, blockPos: [Math.round(blockDist), 0, 0], dist: blockDist },
  };
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => ids.stone },
    editor,
    onEffect: (effect) => effects.push(effect),
  });
  controller.setEntityQuery(entityQuery);
  controller.select('pistol');
  return {
    registry, ids, controller, aim, effects, editor, raycastCalls, damageCalls, knockbackCalls,
  };
}

test('WeaponController: 近实体优先 —— 实体比方块近时扣血并发 entity-hit', () => {
  // 实体 dist=2 < DDA dist=4 → 实体受伤
  const { controller, aim, raycastCalls, damageCalls, editor } =
    makeEntityControllerFixture({ entityDist: 2, blockDist: 4 });
  controller.setBlockDamage(true); // 开关开启：方块也可破坏（用来证明方块没被写）
  const fired = controller.fireOnce(aim);
  assertEqual(damageCalls.length, 1, '近实体必须扣血');
  assertEqual(damageCalls[0].id, 'z0');
  assertEqual(damageCalls[0].amount, WEAPONS[WEAPON_IDS.PISTOL].entityDamage);
  assertTrue(Number.isFinite(damageCalls[0].nowMs), 'nowMs 必须是有限数（红闪判定依据）');
  // 更近的实体挡在前面 → 方块不被写世界（实体遮挡方块）
  assertEqual(editor.singleCalls, 0, '实体更近时不得写方块');
  // 效果事件口径
  assertEqual(fired.length, 1);
  assertEqual(fired[0].type, 'entity-hit');
  assertEqual(fired[0].entityId, 'z0');
  assertEqual(fired[0].entityDamage, 25);
  // 曳光终点落在实体命中点（不是方块、不是 MISS_RANGE）
  assertEqual(fired[0].end[0], 2);
  // 查询用该枪的 entityRange 作 maxDist，且 predicate 过滤 zombie 类型
  assertEqual(raycastCalls.length, 1);
  assertEqual(raycastCalls[0].maxDist, WEAPONS[WEAPON_IDS.PISTOL].entityRange);
  assertTrue(raycastCalls[0].predicate({ type: 'zombie' }) === true);
  assertTrue(raycastCalls[0].predicate({ type: 'probe' }) === false, 'predicate 须只放行 zombie');
});

test('WeaponController: 近方块阻挡 —— 方块比实体近时不扣血', () => {
  // 实体 dist=5 > DDA dist=4 → 方块挡住，实体不受伤（实体不得穿墙）
  const { controller, aim, damageCalls, editor } =
    makeEntityControllerFixture({ entityDist: 5, blockDist: 4 });
  controller.setBlockDamage(true);
  controller.fireOnce(aim);
  assertEqual(damageCalls.length, 0, '方块更近时不得扣血');
  assertEqual(editor.singleCalls, 1, '方块命中照常写世界');
});

test('WeaponController: 距离相等按方块优先（保证实体不穿墙）', () => {
  const { controller, aim, damageCalls, editor } =
    makeEntityControllerFixture({ entityDist: 4, blockDist: 4 });
  controller.setBlockDamage(true);
  const fired = controller.fireOnce(aim);
  assertEqual(damageCalls.length, 0, '相等距离按方块优先');
  assertEqual(editor.singleCalls, 1);
  assertEqual(fired[0].type, 'shot', '相等距离不发 entity-hit');
});

test('WeaponController: 无方块命中时实体仍可受伤（DDA 距离为 Infinity）', () => {
  const { controller, aim, damageCalls } =
    makeEntityControllerFixture({ entityDist: 3, blockDist: Infinity });
  controller.fireOnce(aim);
  assertEqual(damageCalls.length, 1, '无方块阻挡 → 实体受伤');
});

test('WeaponController: setEntityQuery 校验函数签名，残缺查询降级为 null', () => {
  // **必须钉住校验分支**（自查发现的盲区）：注入「缺函数校验仍赋值」时，残缺的 query 会被
  // 存下来，后续开火调到不存在的 `.raycast` 才崩 —— 崩点离缺陷很远，难定位。
  // 校验让残缺注入**当场降级为 null**（等同未接线），开火照常，错误不扩散。
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = { singleCalls: 0, setBlock() { this.singleCalls++; return { changes: [{}] }; }, setBlocks() {} };
  const controller = new WeaponController({
    registry, blockQuery: { getBlockId: () => ids.stone }, editor, onEffect: () => {},
  });
  // 残缺注入：只有 raycast 没有 damage
  assertEqual(controller.setEntityQuery({ raycast: () => null }), null);
  assertEqual(controller.entityQuery, null, '残缺查询须降级为 null');
  // 只有 damage 没有 raycast
  assertEqual(controller.setEntityQuery({ damage: () => null }), null);
  // null / 非对象
  assertEqual(controller.setEntityQuery(null), null);
  assertEqual(controller.setEntityQuery('not an object'), null);
  // 完整注入才生效
  const full = { raycast: () => null, damage: () => null };
  assertEqual(controller.setEntityQuery(full), full);
  assertEqual(controller.entityQuery, full);
});

test('WeaponController: 未注入 entityQuery 时不查实体（向后兼容徒手/无丧尸场景）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = { singleCalls: 0, setBlock() { this.singleCalls++; return { changes: [{}] }; }, setBlocks() {} };
  const controller = new WeaponController({
    registry, blockQuery: { getBlockId: () => ids.stone }, editor, onEffect: () => {},
  });
  controller.select('pistol');
  const aim = { origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0], target: { hit: false } };
  const fired = controller.fireOnce(aim);
  assertEqual(fired.length, 1, '未接线实体查询时仍可正常开火');
  assertEqual(fired[0].type, 'shot');
});

test('WeaponController: MAG7 实体射程 10 —— 9.9 格一击致死，10.1 格不查询不伤害', () => {
  // 9.9 格：命中 → 999 伤害一击致死，且仍执行其原有的一次方块批量扫描
  const near = makeEntityControllerFixture({ entityDist: 9.9, blockDist: Infinity });
  near.controller.select('mag7');
  near.controller.fireOnce(near.aim);
  assertEqual(near.damageCalls.length, 1);
  assertEqual(near.damageCalls[0].amount, WEAPONS[WEAPON_IDS.MAG7].entityDamage);
  assertEqual(near.editor.batchCalls, 1, 'MAG7 仍执行一次 setBlocks（不是 projectile）');
  assertEqual(near.raycastCalls[0].maxDist, 10, 'MAG7 实体查询 maxDist 固定 10');
  assertEqual(near.effects[0].type, 'entity-hit');

  // 10.1 格：超出 entityRange → 查询裁剪掉，不伤害；方块扫描照常
  const far = makeEntityControllerFixture({ entityDist: 10.1, blockDist: Infinity });
  far.controller.select('mag7');
  far.controller.fireOnce(far.aim);
  assertEqual(far.damageCalls.length, 0, '10.1 格不得伤害');
  assertEqual(far.editor.batchCalls, 1, '方块扫描不受实体射程影响');
  assertEqual(far.effects[0].type, 'shot');
});

test('WeaponController: 加特林实体伤害 35，三发致死', () => {
  const { controller, aim, damageCalls } = makeEntityControllerFixture({ entityDist: 2, blockDist: Infinity });
  controller.select('minigun');
  controller.fireOnce(aim);
  assertEqual(damageCalls.length, 1);
  assertEqual(damageCalls[0].amount, WEAPONS[WEAPON_IDS.MINIGUN].entityDamage);
});

// ---------- 命中特效的 effect 契约（枪击方块消失特效 v1.64） ----------
//
// controller 只负责**报告发生了什么**（纯数据），渲染在 `render/block-hit-fx.js`。
// 这三条钉住「谁触发了效果、命中面从哪来、破坏关闭时怎么区分」。

test('impact: 手枪命中方块时事件带 impacts（命中面、方块 id、未破坏）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = { setBlock() { return { changes: [] }; }, setBlocks() { return { changes: [] }; } };
  const controller = new WeaponController({
    registry, blockQuery: { getBlockId: () => ids.stone }, editor, onEffect: () => {},
  });
  controller.select('pistol');
  controller.setBlockDamage(false);   // 默认档：方块不消失
  const aim = {
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    // normal 是命中面法线：DDA 沿 +x 打到 (2,0,0) 的 -x 面 → 法线 [-1,0,0]
    target: { hit: true, blockPos: [2, 0, 0], normal: [-1, 0, 0], dist: 2 },
  };
  const effect = controller.fireOnce(aim)[0];
  assertEqual(effect.impacts.length, 1);
  const impact = effect.impacts[0];
  assertEqual(impact.blockPos.join(','), '2,0,0');
  assertEqual(impact.normal.join(','), '-1,0,0');
  assertEqual(impact.blockId, ids.stone);
  // 破坏关闭 → destroyed=false（渲染层据此只出白闪 + 少量粉尘，不出整簇碎块）
  assertFalse(impact.destroyed);
});

test('impact: 破坏开启时 destroyed=true，且 id 为被删方块（不是 air）', () => {
  const { controller, aim } = makeControllerFixture();
  controller.select('pistol');
  controller.setBlockDamage(true);
  const effect = controller.fireOnce(aim)[0];
  assertEqual(effect.impacts.length, 1);
  assertTrue(effect.impacts[0].destroyed, '真删了方块须报告 destroyed=true');
  // ⚠️ 必须是**删除前**读到的 id —— 写成删除后再读会恒为 air，碎块颜色会变成石头默认色
  // （静默：特效照常播，只是颜色与方块无关）。
  assertEqual(effect.impacts[0].blockId, controller.registry.idOf('stone'));
});

test('impact: 打不动的方块（bedrock）不报告 destroyed', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = { setBlock() { return { changes: [] }; }, setBlocks() { return { changes: [] }; } };
  // ⚠️ v2.90 后 end_stone 可破坏，本用例改用 bedrock 钉「不可破坏方块不报 destroyed」。
  const controller = new WeaponController({
    registry, blockQuery: { getBlockId: () => ids.bedrock }, editor, onEffect: () => {},
  });
  controller.select('pistol');
  controller.setBlockDamage(true);
  const effect = controller.fireOnce({
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [4, 0, 0], normal: [-1, 0, 0], dist: 4 },
  })[0];
  assertEqual(effect.impacts.length, 1);
  assertFalse(effect.impacts[0].destroyed);
});

test('impact: 未命中任何方块时不产出 impacts（空气射击不得凭空出特效）', () => {
  const { controller, aim } = makeControllerFixture();
  controller.select('pistol');
  const effect = controller.fireOnce({ ...aim, target: { hit: false } })[0];
  assertEqual(effect.impacts.length, 0);
});

test('impact: 命中实体（未碰方块）时不产出 impacts', () => {
  const near = makeEntityControllerFixture({ entityDist: 2, blockDist: Infinity });
  near.controller.select('pistol');
  const effect = near.controller.fireOnce(near.aim)[0];
  assertEqual(effect.type, 'entity-hit');
  assertEqual(effect.impacts.length, 0, '打丧尸不出方块碎裂特效');
});

test('impact: MAG7 的白闪波浪覆盖**全部被毁格**，按命中点由近到远排序', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  const editor = {
    setBlock() { return { changes: [] }; },
    setBlocks(changes) { this.lastBatch = changes; return { changes }; },
  };
  const controller = new WeaponController({
    registry, blockQuery: { getBlockId: () => ids.stone }, editor, onEffect: () => {},
  });
  controller.select('mag7');
  const effect = controller.fireOnce({
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [2, 0, 0], normal: [-1, 0, 0], dist: 2 },
  })[0];
  // 一次 MAG7 仍是**一个** impact（一个命中点），但带上全部被毁格的波浪列表。
  // 用户 2026-10-23：「所有伴随着消失的方块都做白闪后消失」——只报一格就是旧行为。
  assertEqual(effect.impacts.length, 1);
  const impact = effect.impacts[0];
  assertTrue(impact.destroyed, 'MAG7 无视开关，必破坏');
  // 波浪必须覆盖**全量**被扫描到的格子，不是其中一格。
  // 负向锚点：写成 `stagger: [changes[0]]` → 下面第一条 FAIL（实得 1 格）。
  assertTrue(impact.stagger.length > 1,
    `白闪波浪须覆盖全部被毁格，实得 ${impact.stagger.length} 格`);
  assertEqual(impact.stagger.length, editor.lastBatch.length,
    '波浪格数须等于实际提交删除的格数');
  // 顺序 = 由命中点向外（`collectMag7Changes` 已按距离组排好，直接沿用）。
  // 判据落在**到准心命中格的距离**上：单调不减。
  const dists = impact.stagger.map((entry) => Math.hypot(
    entry.blockPos[0] - 2, entry.blockPos[1] - 0, entry.blockPos[2] - 0));
  for (let i = 1; i < dists.length; i++) {
    assertTrue(dists[i] >= dists[i - 1] - 1e-9,
      `白闪扩散须由近到远：第 ${i} 格 ${dists[i].toFixed(3)} < 前一个 ${dists[i - 1].toFixed(3)}`);
  }
  // 首格就是主命中点（`blockPos` 与波浪首项同源，不得各算一套）
  assertEqual(impact.stagger[0].blockPos.join(','), impact.blockPos.join(','));
});

test('impact: 徒手不产出 impacts（特效只接三种枪）', () => {
  const { controller, aim } = makeControllerFixture();
  assertEqual(controller.selectedId, 'arm');
  assertEqual(controller.fireOnce(aim).length, 0);
});

test('impact: MAG7 命中格的颜色源是删除前的方块 id（不是删除后的 air）', () => {
  const { registry, ids } = makeRegistryWithWeaponBlocks();
  // 删完再回查时这一格已经是 air —— 用可变查询模拟真实世界写入
  const world = new Map();
  const editor = {
    setBlock() { return { changes: [] }; },
    setBlocks(changes) {
      for (const c of changes) world.set(`${c.x},${c.y},${c.z}`, ids.air);
      return { changes };
    },
  };
  const controller = new WeaponController({
    registry,
    blockQuery: {
      getBlockId(x, y, z) {
        const key = `${x},${y},${z}`;
        return world.has(key) ? world.get(key) : ids.stone;
      },
    },
    editor,
    onEffect: () => {},
  });
  controller.select('mag7');
  const effect = controller.fireOnce({
    origin: [0, 0, 0], forward: [1, 0, 0], right: [0, 0, 1], up: [0, 1, 0],
    target: { hit: true, blockPos: [2, 0, 0], normal: [-1, 0, 0], dist: 2 },
  })[0];
  assertEqual(effect.impacts.length, 1);
  // 负向锚点：命中特效若回查（而非用扫描器记下的 sourceId），这里会是 0（air）
  assertEqual(effect.impacts[0].blockId, ids.stone, '须是删除前的方块 id');
  assertEqual(world.get('2,0,0'), ids.air, '世界确实已被删（前提校验）');
});

// ==================== v2.41 祭坛飞龙：命中 predicate 泛化 ====================
//
// `entityQuery` 契约新增可选字段 `isHittable`：缺省回落「只认 zombie」（M4 行为逐位不变），
// Game 注入 `WEAPON_HITTABLE_TYPES` 后龙也可被击中。
// ⚠️ controller 仍**不得** import entities/（自声明约束：注入而非 import，依赖方向 §3）。

test('武器命中: isHittable 缺省回落只认 zombie（M4 零回归）', () => {
  const { controller, aim } = makeControllerFixture();
  let gotPredicate = null;
  controller.setEntityQuery({
    raycast: (o, d, r, predicate) => { gotPredicate = predicate; return null; },
    damage: () => {},
  });
  // ⚠️ select 不可省：`_tryFire` 第一行就是 `if (selectedId === ARM) return []`，
  // fixture 不自带 select → 不选武器根本走不到实体射线。
  controller.select('pistol');
  controller.fireOnce(aim);
  assertTrue(gotPredicate !== null, '未发起实体射线（select/fireOnce 没走到 _queryEntityHit）');
  assertTrue(gotPredicate({ type: 'zombie' }), '缺省应放行 zombie');
  assertFalse(gotPredicate({ type: 'dragon' }), '缺省不得放行 dragon（M4 零回归）');
  assertFalse(gotPredicate({ type: 'projectile' }), '缺省不得放行弹丸');
});

test('武器命中: 注入 isHittable 后龙也可被击中', () => {
  const { controller, aim } = makeControllerFixture();
  let gotPredicate = null;
  controller.setEntityQuery({
    raycast: (o, d, r, predicate) => { gotPredicate = predicate; return null; },
    damage: () => {},
    isHittable: (e) => WEAPON_HITTABLE_TYPES.includes(e.type),
  });
  controller.select('pistol');
  controller.fireOnce(aim);
  assertTrue(gotPredicate({ type: 'dragon' }), '注入后应放行 dragon');
  assertTrue(gotPredicate({ type: 'zombie' }), '注入后仍放行 zombie');
  assertFalse(gotPredicate({ type: 'minecart' }), '非可击中类型仍拒绝');
  assertFalse(gotPredicate({ type: 'projectile' }), '弹丸不得被枪打（否则连锁误伤）');
});

test('武器命中: 打中龙时 damage 被调且伤害量取自武器目录', () => {
  const { controller, aim } = makeControllerFixture();
  const damaged = [];
  controller.setEntityQuery({
    // ⚠️ 实体 dist 必须**严格小于**方块 dist（fixture 的 aim.target.dist = 2）才算命中
    raycast: (o, d, r, predicate) => {
      const dragon = { id: 'dragon:tarn:2:0:0', type: 'dragon' };
      return predicate(dragon) ? { id: dragon.id, dist: 1 } : null;
    },
    damage: (id, amount) => damaged.push([id, amount]),
    isHittable: (e) => WEAPON_HITTABLE_TYPES.includes(e.type),
  });
  controller.select('pistol');
  controller.fireOnce(aim);
  assertDeepEqual(damaged, [['dragon:tarn:2:0:0', WEAPONS[WEAPON_IDS.PISTOL].entityDamage]]);
});

test('武器命中: 实体比方块远时不打实体（既有口径不因泛化而变）', () => {
  const { controller, aim } = makeControllerFixture();
  const damaged = [];
  controller.setEntityQuery({
    raycast: (o, d, r, predicate) => {
      const dragon = { id: 'dragon:tarn:2:0:0', type: 'dragon' };
      return predicate(dragon) ? { id: dragon.id, dist: 9 } : null;   // 远于方块 dist=2
    },
    damage: (id, amount) => damaged.push([id, amount]),
    isHittable: (e) => WEAPON_HITTABLE_TYPES.includes(e.type),
  });
  controller.select('pistol');
  controller.fireOnce(aim);
  assertEqual(damaged.length, 0, '实体更远时不得造成伤害');
});

test('武器命中: WEAPON_HITTABLE_TYPES 恰好是 zombie + dragon + ignis + guardian + soldier + passive + creeper（加类型须显式改这里）', () => {
  // v2.55 加 ignis（焰魔）：它**应该**可被武器与炮塔击中（用户可建炮塔助战）。
  // 本次加 guardian（末影守卫）：同理可被武器/炮塔击中。
  // 批次二（2026-11-29）加 passive（猪牛羊）与 creeper（苦力怕）：四条伤害路径
  // （枪/剑/炮塔/TNT）与溅射名册均已接线，由 tests/enemy-wiring.spec.mjs 双向钉住。
  // ⚠️ 本用例是「新增可击中类型必须是有意识的改动」的闸门 —— 不要图方便改成
  // `includes(...)`，那会让「静默把一个类型加进去」失去拦截。
  // ⚠️ **加类型还不够**：炮塔索敌是 `game.js::_runTurretAi` 里另一份独立清单，
  // 两处都要加（否则炮塔看不见新 Boss，而本用例全绿）。
  assertDeepEqual([...WEAPON_HITTABLE_TYPES].sort(), ['creeper', 'dragon', 'guardian', 'ignis', 'passive', 'soldier', 'zombie']);
  assertTrue(Object.isFrozen(WEAPON_HITTABLE_TYPES), '必须冻结（玩法数据唯一权威）');
});

// ---------- v2.65：近战剑 ----------

test('weapon catalog: 剑的近战冻结数值（伤害/射程/冷却/音效/击退）', () => {
  const sword = WEAPONS[WEAPON_IDS.SWORD];
  assertTrue(sword.melee === true, '剑必须标记 melee（controller 据此走 _fireMelee）');
  assertEqual(sword.entityDamage, 50);
  assertEqual(sword.entityRange, 6, '用户 2026-12-20：剑射程在 3 的基础上增加一倍');
  // ⚠️ 2026-12-12：冷却**不再**是独立的 0.5 —— 用户实玩报「剑体已回位却还要等几十毫秒才能
  // 再砍」。根因：0.5 − 0.225 = 0.275s 的空档里点击被 `_tryFire` 的 `cooldown > 0` 静默吞掉。
  // 现口径：冷却派生自动画时长（`SWORD_SWING_SECONDS`），动画回位那一帧即可再挥。
  assertEqual(sword.cooldown, SWORD_SWING_SECONDS,
    '剑冷却必须派生自 SWORD_SWING_SECONDS（不得写第二个字面量 —— 红线 1）');
  assertEqual(sword.cooldown, sword.swingSeconds,
    '冷却必须与动画时长相等：不等就是「动画回位了冷却还在烧」的空档');
  assertEqual(sword.sound, 'player_swing', '挥砍音');
  assertEqual(sword.hitSound, 'emp_activated', '砍中音');
  // 用户 2026-11-06 手改 0.4 → 0.9（更大的推离感）
  assertEqual(sword.knockbackDistance, 0.9);
  assertEqual(sword.swingSeconds, 0.225);   // 用户 2026-11-08：时长 ×3/4（0.3 → 0.225）
  // 剑刻意没有枪的专属字段（曳光/枪口/连射）
  assertFalse(sword.automatic === true, '剑是单发（用户：点击左键挥一刀）');
  assertEqual(sword.tracer, undefined, '剑不发曳光');
  assertEqual(sword.localStart, undefined, '剑无枪口起点');
  // 生命 100 口径：丧尸两刀致死
  assertEqual(Math.ceil(100 / sword.entityDamage), 2);
  assertTrue(Object.isFrozen(sword));
});

/**
 * 2026-12-12 回归：剑「动画回位 → 下一次点击真能挥出去」**不得有死区帧**。
 *
 * 用户实玩报障：「等剑体完全恢复原位后……可以马上点击鼠标执行下一次挥砍了。
 * 现在是我连续点击鼠标总感觉剑的挥砍结束后还要等个 10 几或者几十毫秒才能挥砍下一次」，
 * 并要求「参照镐子……镐子每次挥砍完了结束后点击鼠标左键马上就可以进行下一次的挥砍」。
 *
 * 镐子无此空档的原因：它走 `Player.digBlock()` → `pickaxeView.swing()`，**全链路无冷却门**。
 * 剑则多一道 `cooldown`；本用例钉的就是「这道门不得长于动画」。
 *
 * ⚠️ **判据不能只写 `cooldown === swingSeconds`**：那是数据层关系式，
 * 拓不到「两条浮点累加序列不同导致差一帧」的实现细节（controller 减法 vs view 加法）。
 * 故必须**逐帧推进真实状态机**，动画一结束就尝试点击，断言当帧就能挥出去。
 */
test('剑: 挥砍动画回位的那一帧即可再挥（无死区帧，含随机 dt 抖动）', () => {
  const { controller, aim } = makeControllerFixture();
  controller.select('sword');
  const sword = WEAPONS[WEAPON_IDS.SWORD];
  // 用真实的减法累加（`carbineCooldownNext` 钳 0）模拟冷却流逝；
  // 动画结束由 `swingSeconds` 累加到 1 判（与 `view-weapon.js` 的加法累加同口径）。
  let lcg = 12345;
  const rnd = () => { lcg = (lcg * 1664525 + 1013904223) >>> 0; return lcg / 4294967296; };
  for (let round = 0; round < 200; round++) {
    // 每轮从**空闲态**开始（上一轮末尾已挥出一刀，冷却还在烧）——
    // 否则第 2 轮的首刀会被上一轮的冷却吞掉，测的就不是「动画 vs 冷却」了。
    controller.cooldown = 0;
    const fx = controller.pointerDown(aim);
    assertEqual(fx.length, 1, `第 ${round} 轮首刀必须挥出去`);
    let animElapsed = 0;
    let firedAgain = false;
    for (let n = 0; n < 2000 && !firedAgain; n++) {
      // 真实帧时间抖动：60fps 基准 ±30%
      const dt = (1 / 60) * (0.7 + rnd() * 0.6);
      controller.update(dt, aim);
      animElapsed = Math.min(sword.swingSeconds, animElapsed + dt);
      // 动画回位那一帧（与 view-weapon `swingProgress >= 1` 同口径）就点击
      if (animElapsed >= sword.swingSeconds) {
        const again = controller.pointerDown(aim);
        assertEqual(again.length, 1,
          `动画回位当帧点击必须挥出去（第 ${round} 轮，已推进 ${n} 帧）—— `
          + '冷却长于动画 = 用户报障的「还要等几十毫秒」');
        firedAgain = true;
      }
    }
    assertTrue(firedAgain, '动画必须在有限帧内回位');
  }
});

test('weapon catalog: 剑的第一人称摆放冻结值（v3.64 实测定标口径）', () => {
  const sword = WEAPONS[WEAPON_IDS.SWORD];
  const { position, rotation, scale, rotationOrder } = sword.transform;
  // ⚠️ catalog 的 rotation 单位是**弧度**（与 MAG7 的 -Math.PI/2 同口径）。
  // v2.65 曾把度数直填进来 → 被当成 -3437°，剑体朝向完全无从预期。
  assertTrue(Math.abs(rotation[0]) <= Math.PI && Math.abs(rotation[1]) <= Math.PI
    && Math.abs(rotation[2]) <= Math.PI, 'rotation 必须是弧度（绝对值 ≤ π），填度数会让剑体乱转');
  // 冻结值（**2026-12-01 v3.64 重标**：`-7.58,2.57,-18.63` → `168.89,-4.57,-157.9`）。
  // 三轮缺陷：① v2.70 宽面法线在屏幕竖直方向 ⇒ 份额 53.6% + 倾角 0.81°（「竖着持握」）；
  // ② v3.62 把面法线钉向镜头（Fz>0.5）⇒ 因 **刃口 E ⊥ 宽面法线 F** 而逼着刃口躺进屏幕平面，
  //   实测刃口朝前分量 **−0.34**（朝屏幕右下）—— 用户报「刃口朝向玩家自己，像要砍自己」。
  // ③ ☠️☠️ v3.63 **把刃口侧定反了**（误将模型 −Z 当刃口，实际钉出去的是剑背）
  //   —— 用户实玩报「剑刃和剑背反了」。**当时全部数值判据全绿**，因为判据里的 E
  //   也用了同一个错侧（两侧共用错误假设的恒真陷阱）。
  // v3.64 刃口重定为 **模型 +Z**，三条独立证据：① 模型自带
  // `display.firstperson_righthand.rotation=[7,-176,0]` 下 +Z 朝前 +0.990 / −Z −0.990；
  // ② 剑尖收细时 zMin 恒 0.344、zMax 0.594→0.406 ⇒ 收缩在 +Z 侧（恒定的 −Z 是背）；
  // ③ el2.east 宽面最亮列在 uv u 最小端（真实 mesher 口径 uv/16），而 three BoxGeometry
  //   的 +X 面 u=0 顶点 z=+0.5 ⇒ u 小端 = 模型 +Z。
  // 目标基：刃口（+Z）投影到 ⊥L 平面后的正前方向；长轴纵深前倾 b=12°
  //（b=8° 刃口更正但剑体窗内只 49%，用户选定 b=12° 保住倾角与构图）。
  // 实测（1280×720，fov 73）：柄屏 (940,983) 藏屏下 / 尖 (1137,233)，
  // el0→el5 跨度 775px = 对角线 52.8%，窗内 58.9%，无顶点在相机背后；
  // 刃口朝前 **0.978** / 朝玩家 **−0.732**；倾角 11.47°（参考图同值）；宽面份额 **78.3%**。
  // ⚠️ **重标而不是放宽**：只改期望值以匹配用户选定的新姿态，判据的语义与上下界一个未动。
  assertEqual(rotationOrder, 'XYZ');
  const deg = rotation.map((r) => +((r * 180) / Math.PI).toFixed(2));
  assertEqual(deg.join(','), '168.89,-4.57,-157.9');
  assertEqual(position.map((v) => +v.toFixed(3)).join(','), '1.11,-0.285,-1.192');
  assertEqual(+scale[0].toFixed(3), 1.253);
  // 位置必须在相机前方（相机朝 -Z），否则模型跑到镜头背后
  assertTrue(position[2] < -0.3, '剑必须在相机前方');
  // 挥砍支点 = 剑柄末端（**节点局部**坐标，不乘 scale：挥砍矩阵作用在节点局部点上，
  // baseM 已含 scale，再乘一次等于把支点推远一倍 —— v2.69 实测握点漂移 166px 的根因）。
  const pivot = sword.swingPivot;
  assertTrue(Array.isArray(pivot) && pivot.length === 3, '近战武器必须给 swingPivot（挥砍支点）');
  // 柄末端节点局部坐标实测 (0, -0.9375, 0.0996)，与 scale 无关
  assertTrue(pivot[1] < -0.7 && pivot[1] > -1.1, '支点必须在剑柄侧（节点局部柄端 −0.9375）');
  assertTrue(Math.abs(pivot[1] - (-0.9375)) < 0.02, '支点必须等于柄末端节点局部坐标（不乘 scale）');
  // 挥砍参数（两段式扇形；用户澄清：「剑体不绕着剑柄的方向的轴旋转」——禁自转，不是禁挥砍）
  assertTrue(sword.swing.strikeEnd > 0 && sword.swing.strikeEnd < 1, '挥砍段占比必须在 (0,1)');
  assertTrue(sword.swing.arc < -0.3, 'arc 必须为负（绕相机 X 负向 = 剑尖向前下方砍出，正向会把剑尖翻向镜头）');
  // 向左挥扫（用户 2026-11-06：「剑头有一个向左挥的效果，而不是纯纯向前劈」）：
  // 绕相机 Y（垂直轴）偏航，正 = 剑尖向左扫；与 arc 共用同一条 amount 曲线。
  // 刻意**不是**平移（旧 swing.shift）：平移时剑身姿态不变，看起来只是整把剑横着挪。
  assertTrue(typeof sword.swing.yaw === 'number', 'swing.yaw 必须存在（向左挥扫幅度）');
  assertTrue(sword.swing.yaw > 0, 'swing.yaw 必须为正（相机 Y 正向 = 剑尖向左扫）');
  // 左移量（用户 2026-11-06 第二轮：「shift 这个就是左移的参数，加回来是不是就可以做到剑柄挥砍的时候稍微左移一下」）：
  // 与 yaw **互补而非互斥** —— yaw 让剑尖划弧扫过去（旋转），shift 把整个挥扫区域递向左（平移，剑柄一起左移）。
  // 必须为负（相机空间 x 负 = 屏幕左），且与 arc/yaw 共用同一条 amount 曲线。
  assertTrue(typeof sword.swing.shift === 'number', 'swing.shift 必须存在（挥砍时的左移量）');
  assertTrue(sword.swing.shift < 0, 'swing.shift 必须为负（屏幕左移，靠近准心）');
  // ⚠️ **下界 2026-11-12 从 −1 改到 −1.5**（用户调参值）：原注释写「实测 −1.5 时剑柄相机 x = −0.578，
  // 整把剑横穿屏幕」—— 那是配旧的 base 姿态（rotation X 168.639°）得出的结论。
  // v3.64 姿态（168.893°）下实测：静止柄屏 (940,983)、挥砍全程柄左移 594px；
  // 静止姿态与收刀末帧都回到屏幕右侧。剑刃跨度 52.8% 对角线、在窗内 58.9%。
  // 下界本身不变（−1.5），只钉住「不得把静止剑柄推过屏幕中轴」。
  assertTrue(sword.swing.shift >= -1.5,
    `swing.shift 不得 < -1.5（当前 ${sword.swing.shift}，会把剑柄推过屏幕中轴；新姿态实测下界 = −1.5）`);
  // 旧的四段式 / 绕剑轴自转 / 纯平移字段必须已删除
  for (const dead of ['windupEnd', 'windupRoll', 'roll', 'wrist', 'returnSweep',
    'chop', 'sweep', 'reach', 'rise', 'offset']) {
    assertEqual(sword.swing[dead], undefined, `挥砍不得再有 ${dead}（已改为屏幕平面扇形）`);
  }
});

test('WeaponController: 剑挥砍命中实体 —— 扣血 + 击退 + melee-hit 事件', () => {
  const { controller, aim, damageCalls, knockbackCalls, editor } =
    makeEntityControllerFixture({ entityDist: 2, blockDist: 4 });
  controller.select('sword');
  controller.setBlockDamage(true); // 开关开启也**不得**写方块（剑不破坏方块）
  const fired = controller.fireOnce(aim);
  assertEqual(damageCalls.length, 1, '命中必须扣血');
  assertEqual(damageCalls[0].id, 'z0');
  assertEqual(damageCalls[0].amount, WEAPONS[WEAPON_IDS.SWORD].entityDamage);
  assertTrue(Number.isFinite(damageCalls[0].nowMs), 'nowMs 必须是 performance.now() 口径的有限数');
  assertEqual(knockbackCalls.length, 1, '命中必须击退');
  assertEqual(knockbackCalls[0].id, 'z0');
  assertEqual(knockbackCalls[0].dist, WEAPONS[WEAPON_IDS.SWORD].knockbackDistance);
  // 效果事件口径：melee-hit + 砍中音，无曳光
  assertEqual(fired.length, 1);
  assertEqual(fired[0].type, 'melee-hit');
  assertEqual(fired[0].weaponId, 'sword');
  assertEqual(fired[0].sound, 'player_swing');
  assertEqual(fired[0].hitSound, 'emp_activated');
  assertEqual(fired[0].entityId, 'z0');
  assertEqual(fired[0].tracer, undefined, '剑不发曳光');
  assertEqual(editor.singleCalls, 0, '剑绝不写方块（即使开关开启）');
  assertEqual(editor.batchCalls, 0, '剑绝不批量写方块');
});

test('WeaponController: 剑挥空 —— 不扣血不击退，发 melee 事件（仍响挥砍音）', () => {
  const { controller, aim, damageCalls, knockbackCalls, editor } =
    makeEntityControllerFixture({ entityDist: null, blockDist: 4 });
  controller.select('sword');
  controller.setBlockDamage(true);
  const fired = controller.fireOnce(aim);
  assertEqual(damageCalls.length, 0, '挥空不得扣血');
  assertEqual(knockbackCalls.length, 0, '挥空不得击退');
  assertEqual(editor.singleCalls, 0, '挥空也不得写方块');
  assertEqual(fired.length, 1);
  assertEqual(fired[0].type, 'melee');
  assertEqual(fired[0].sound, 'player_swing', '挥空也响挥砍音');
  assertEqual(fired[0].hitSound, undefined, '挥空不响砍中音');
});

test('WeaponController: 剑超射程（>6 格）不命中，且被方块遮挡时也不命中', () => {
  // ① 实体 7 格 > entityRange 6 → raycast 的 maxDist 裁剪掉
  const far = makeEntityControllerFixture({ entityDist: 7, blockDist: Infinity });
  far.controller.select('sword');
  const firedFar = far.controller.fireOnce(far.aim);
  assertEqual(far.damageCalls.length, 0, '超射程不得扣血');
  assertEqual(firedFar[0].type, 'melee', '超射程 = 挥空');
  // ② 实体 2 格但方块 1 格挡在前面 → 方块优先（隔墙砍不中）
  const blocked = makeEntityControllerFixture({ entityDist: 2, blockDist: 1 });
  blocked.controller.select('sword');
  blocked.controller.fireOnce(blocked.aim);
  assertEqual(blocked.damageCalls.length, 0, '被方块遮挡时不得扣血');
});

// ---------- 枪械射穿装饰性非实心方块（2026-11-25）----------
//
// 用户裁定：破坏开关关闭时 pistol/minigun/carbine 要**射穿**藤蔓/枯草/蘑菇这类
// 「玩家踩不住、撞不上」的装饰方块；开关开启时逐位回到今天（击中即消除）。
// 范围取「非实心 ∧ cutout」= 既有 `registry.isPlant`（用户在三档里选了它）。

test('枪械射穿: 成员判据落在真实 registry 上 —— 11 项植物 + 吊灯可射穿', () => {
  const registry = makeFullRegistry();
  const passThrough = ['flower', 'short_grass', 'allium', 'azure_bluet', 'dead_bush',
    'oxeye_daisy', 'red_mushroom', 'vine', 'lilypad', 'bush_grass', 'hanging_lamp'];
  for (const name of passThrough) {
    const id = registry.idOf(name);
    // 前置自检：这些方块必须真的无碰撞（否则本用例测的是想象世界）
    assertEqual(registry.solidTable[id], 0, `sanity：${name} 必须非实心`);
    assertEqual(registry.supportsPlayerTable[id], 0, `sanity：${name} 玩家踩不住`);
    assertTrue(isGunPassThrough(id, registry), `${name} 应可被枪械射穿`);
  }
});

test('枪械射穿: 实心方块（玻璃/树叶/云/台阶/栏杆/仙人掌）仍挡子弹', () => {
  const registry = makeFullRegistry();
  // ⚠️ 玻璃与树叶是判别性样本：它们**透明/cutout**，若判据误写成「不透明才挡」
  // 或「cutout 就放行」，这两条会真红。用户口径是「玩家撞不上的才放行」。
  for (const name of ['stone', 'glass_block', 'leaves', 'cloud', 'cobblestone_step',
    'handrail', 'cactus', 'tnt', 'bedrock']) {
    const id = registry.idOf(name);
    assertEqual(registry.solidTable[id], 1, `sanity：${name} 必须实心`);
    assertFalse(isGunPassThrough(id, registry), `${name} 不得被射穿`);
  }
});

test('枪械射穿: 水与两个 alias 不在放行集合（水本来就跳过，alias 不是方块）', () => {
  const registry = makeFullRegistry();
  for (const name of ['air', 'water', 'swamp_water', 'mine_cart', 'bed_alias_block']) {
    assertFalse(isGunPassThrough(registry.idOf(name), registry), `${name} 不算装饰性植物`);
  }
  assertFalse(isGunPassThrough(undefined, registry), '未知 id 不放行');
  assertFalse(isGunPassThrough(9999, registry), '越界 id 不放行');
});

test('枪械射穿: 判据与 registry.isPlant 同源（不得出现第二份名单）', () => {
  const registry = makeFullRegistry();
  for (const { id } of registry.all()) {
    assertEqual(isGunPassThrough(id, registry), registry.isPlant(id),
      `${registry.nameOf(id)} 两个判据必须逐项一致`);
  }
});

test('枪械射穿: gunOccludes 三态门 —— 开关关时放行植物，开关开时逐字回到今天', () => {
  const registry = makeFullRegistry();
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => registry.idOf('stone') },
    editor: { setBlock() {}, setBlocks() {} },
  });
  const id = (n) => registry.idOf(n);
  // ① 开关关闭（默认）：植物不挡，实心方块仍挡，空气/水不挡
  controller.setBlockDamage(false);
  for (const n of ['vine', 'short_grass', 'red_mushroom', 'dead_bush', 'bush_grass', 'hanging_lamp']) {
    assertFalse(controller.gunOccludes(id(n)), `开关关：${n} 不得挡住子弹`);
  }
  for (const n of ['stone', 'glass_block', 'leaves', 'cloud', 'tnt', 'bedrock']) {
    assertTrue(controller.gunOccludes(id(n)), `开关关：${n} 仍须挡住子弹`);
  }
  assertFalse(controller.gunOccludes(id('air')), '空气不挡');
  assertFalse(controller.gunOccludes(id('water')), '水不挡（与缺省 DDA 同口径）');
  // ② 开关开启：植物也挡（击中即消除，跟原来一样）
  controller.setBlockDamage(true);
  for (const n of ['vine', 'short_grass', 'red_mushroom', 'hanging_lamp']) {
    assertTrue(controller.gunOccludes(id(n)), `开关开：${n} 必须挡住子弹（否则打不到也消不了）`);
  }
  assertFalse(controller.gunOccludes(id('air')), '开关开：空气仍不挡');
  assertFalse(controller.gunOccludes(id('water')), '开关开：水仍不挡');
});

test('枪械射穿: gunOccludes 开关开时 ≡ raycastVoxel 缺省判据（逐 id 对账）', () => {
  const registry = makeFullRegistry();
  const controller = new WeaponController({
    registry,
    blockQuery: { getBlockId: () => 0 },
    editor: { setBlock() {}, setBlocks() {} },
  });
  controller.setBlockDamage(true);
  const airId = registry.idOf('air');
  const waterId = registry.idOf('water');
  for (const { id } of registry.all()) {
    assertEqual(controller.gunOccludes(id), id !== airId && id !== waterId,
      `${registry.nameOf(id)}：开关开时必须与「非空气且非水即命中」逐位一致`);
  }
});

test('WeaponController: 剑单发 —— 按住不连砍，冷却期内不重复', () => {
  const { controller, aim, damageCalls } =
    makeEntityControllerFixture({ entityDist: 2, blockDist: 4 });
  controller.select('sword');
  controller.pointerDown(aim);
  assertEqual(damageCalls.length, 1, '按下边沿砍一刀');
  // 按住 + 推进不足冷却（0.5s）→ 不重复
  controller.update(0.3, aim);
  assertEqual(damageCalls.length, 1, '冷却期内按住不得连砍');
  // 冷却结束后仍**不**自动重复（automatic 缺省 false，单发语义）
  controller.update(0.3, aim);
  assertEqual(damageCalls.length, 1, '剑是单发：冷却结束也不自动重复');
  controller.pointerUp();
});
