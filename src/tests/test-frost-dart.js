// src/tests/test-frost-dart.js — 战锤蓄力大招「飞冰」的纯函数与状态机（2026-12-23）
//
// 分四组：
//   ① catalog：frostDart 配置派生关系（伤害/时长/单槽前提/音效/手点）
//   ② 几何与扫描：frostDartAxis / frostDartSweep（实体截断 / 墙挡 / 空气）
//   ③ 阶段门：frostDartChargeStage（进入第 2 秒即可发、非法输入钳 none）
//   ④ controller：静默期 / 短按只挥锤 / 1.5s 松手发飞冰 / 单实体 50 / 不写方块 / 冷却门 / 切武器清蓄力
//
// ⚠️ 本文件同时在 Node 轻档与浏览器整页跑 ⇒ 不得 import node:* 模块。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertDeepEqual } from './assert.js';
import { WEAPONS, WEAPON_IDS } from '../player/weapons/weapon-catalog.js';
import { EXPLOSION_DAMAGE } from '../voxel/explosion.js';
import { raycastAabbSlab, WEAPON_HITTABLE_TYPES } from '../entities/entity-types.js';
import { WeaponController } from '../player/weapons/weapon-controller.js';
import {
  frostDartAxis, frostDartSweep, frostDartChargeStage,
} from '../player/weapons/frost-dart.js';

/** assert.js 没有 assertClose，本文件自带（AGENTS.md 已记） */
function assertClose(actual, expected, eps, msg) {
  assertTrue(Math.abs(actual - expected) <= eps,
    `${msg ?? 'assertClose'}: expected ${expected} ±${eps}, got ${actual}`);
}

const CFG = () => WEAPONS[WEAPON_IDS.MACE].frostDart;
const SWORD_SL = () => WEAPONS[WEAPON_IDS.SWORD].stormLance;
const HITTABLE = (e) => WEAPON_HITTABLE_TYPES.includes(e.type);

// ==================== ① catalog ====================

test('frost catalog: 战锤带 frostDart，剑不带（只挂在战锤上）', () => {
  const c = CFG();
  assertTrue(!!c, '战锤必须有 frostDart 配置');
  assertFalse(!!WEAPONS[WEAPON_IDS.SWORD].frostDart, '剑不得带 frostDart');
  assertFalse(!!WEAPONS[WEAPON_IDS.MACE].stormLance, '战锤不得带 stormLance');
});

test('frost catalog: 蓄力时序 = 1s 静默 + 1s 蓄力，与剑 stormLance 同档', () => {
  const c = CFG();
  assertEqual(c.chargeDelaySeconds, 1.0);
  assertEqual(c.chargeSeconds, 1.0);
  assertEqual(c.chargeDelaySeconds, SWORD_SL().chargeDelaySeconds, '静默期与剑一致（用户裁定）');
  assertEqual(c.chargeSeconds, SWORD_SL().chargeSeconds, '蓄力时长与剑一致');
});

test('frost catalog: 伤害派生自 EXPLOSION_DAMAGE（红线 1，不写第二份 50）', () => {
  assertEqual(CFG().damage, EXPLOSION_DAMAGE);
});

test('frost catalog: 单槽前提 —— 飞行 + 命中冰爆 < 冷却（载荷性推导）', () => {
  const c = CFG();
  const visual = c.range / c.speed + c.burstLifeSeconds;
  assertTrue(visual < c.cooldown,
    `视觉总时长 ${visual.toFixed(3)} 必须 < 冷却 ${c.cooldown}，否则两发飞冰重叠、单槽渲染器不成立`);
  assertTrue(c.cooldown >= c.chargeDelaySeconds,
    `冷却 ${c.cooldown} 必须 ≥ 进入可发窗口的蓄力时间 ${c.chargeDelaySeconds}`);
  assertClose(c.range / c.speed, 0.4, 1e-9, '满射程飞行应 0.4s');
});

test('frost catalog: 手点与剑同算（handOffset 同值）', () => {
  assertDeepEqual(CFG().handOffset, SWORD_SL().handOffset, '与剑同一手点（读作从锤头前方射出）');
});

// ==================== ② 几何与扫描 ====================

const AIM = () => ({
  origin: [0, 5, 0], forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], target: null,
});

/** 假 world：`solidAt(x,y,z)` 判实心（匹配 raycastVoxel 真实契约：需要 registry.idOf('water')） */
function fakeWorld(solidAt) {
  return {
    registry: { idOf: (name) => (name === 'water' ? 9 : 1), solidTable: [0, 1] },
    getBlockId: (x, y, z) => (solidAt(x, y, z) ? 1 : 0),
  };
}

/**
 * 带「实心表」的假 world：`ids` 把 `"x,y,z"` 映射到方块 id（缺省 0 空气），
 * `solidIds` 列出声明的实心 id（其余一律非实心）。
 * 用作「花草（solid 0）不挡飞冰」的判别性夹具。
 */
function fakeWorldIds(ids = new Map(), solidIds = [1]) {
  const solidTable = new Uint8Array(64);
  for (const id of solidIds) solidTable[id] = 1;
  return {
    registry: { idOf: (name) => (name === 'water' ? 9 : 1), solidTable },
    getBlockId: (x, y, z) => ids.get(`${x},${y},${z}`) ?? 0,
  };
}

/** 假 entities：内部用真 raycastAabbSlab，不自编返回值 */
function entitiesOf(list) {
  return {
    raycastAll(origin, dir, maxDist, predicate) {
      const len = Math.hypot(dir[0], dir[1], dir[2]);
      const unit = [dir[0] / len, dir[1] / len, dir[2] / len];
      const out = [];
      for (const e of list) {
        if (predicate && !predicate(e)) continue;
        const dist = raycastAabbSlab(e.state, origin, unit, maxDist, e.aabb);
        if (dist === null || dist < 0 || dist > maxDist) continue;
        out.push({ id: e.id, type: e.type, dist, point: [0, 0, 0] });
      }
      return out.sort((a, b) => a.dist - b.dist);
    },
  };
}

function zombieAt(id, x, y, z) {
  return {
    id, type: 'zombie', state: { position: [x, y, z] },
    aabb: { min: [-0.3, 0, -0.3], max: [0.3, 1.8, 0.3] },
  };
}

test('frost axis: 起点 = 相机 + handOffset（读作从锤头前方射出）', () => {
  const c = CFG();
  const a = frostDartAxis(AIM(), c);
  const [hr, hu, hf] = c.handOffset;
  assertClose(a.origin[0], hr, 1e-9);
  assertClose(a.origin[1], 5 + hu, 1e-9);
  assertClose(a.origin[2], -hf, 1e-9);
  assertClose(a.length, c.range, 1e-9);
  assertClose(a.target[2], a.origin[2] - c.range, 1e-6);
});

test('frost sweep: 无遮挡无实体 ⇒ length = range，impactKind = air', () => {
  const r = frostDartSweep({
    world: fakeWorld(() => false), entities: entitiesOf([]), isHittable: HITTABLE, aim: AIM(), cfg: CFG(),
  });
  assertClose(r.length, CFG().range, 1e-9);
  assertEqual(r.impactKind, 'air');
  assertDeepEqual(r.hits, []);
  assertEqual(r.normal, null);
});

test('frost sweep: 实体在 8 格 ⇒ length 截到实体表面，只命中最近一个', () => {
  // 手点 y 比相机低 0.22、x 偏移 0.28 ⇒ 实体必须落在这条射线上（丧尸 y 4 时 AABB [4,5.8] 含 4.78）
  const r = frostDartSweep({
    world: fakeWorld(() => false),
    entities: entitiesOf([zombieAt('far', 0.28, 4, -15), zombieAt('near', 0.28, 4, -8)]),
    isHittable: HITTABLE, aim: AIM(), cfg: CFG(),
  });
  assertEqual(r.impactKind, 'entity');
  assertEqual(r.hits.length, 1, '单体：只命中最近一个');
  assertEqual(r.hits[0].id, 'near');
  assertTrue(r.length < CFG().range, '必须截到实体表面，不是跑满射程');
  // 落点必须在轴线上
  assertClose(r.target[0], r.origin[0], 1e-9);
  assertClose(r.target[1], r.origin[1], 1e-9);
});

test('frost sweep: 墙在 6 格、实体在 12 格 ⇒ 墙挡实体，hits 为空，normal 来自方块', () => {
  const r = frostDartSweep({
    world: fakeWorld((x, y, z) => z <= -6 && y <= 4),
    entities: entitiesOf([zombieAt('z1', 0.28, 4, -12)]),
    isHittable: HITTABLE, aim: AIM(), cfg: CFG(),
  });
  assertEqual(r.impactKind, 'block');
  assertDeepEqual(r.hits, [], '墙后实体不得被命中');
  assertTrue(r.length < 12, '必须比实体近');
  assertTrue(Array.isArray(r.normal), '方块命中必须给法线（尖刺冠朝向用）');
});

test('frost sweep: 实体严格比方块近才算命中（相等按方块优先）', () => {
  // 墙在 z=-2 边界（射线从 z=-0.55 出发 ⇒ blockDist=1.45）；假 entities 返回恰好 dist=1.45
  // 的实体（相等）⇒ 必须按方块优先（严格小于才算实体命中）
  const world = fakeWorld((x, y, z) => z <= -2);
  // 先用真实方块命中量出 blockDist（起点 z=-0.55，墙格 z=-2 的历史边界在 z=-1 ⇒ ≈0.45）
  const base = frostDartSweep({
    world, entities: entitiesOf([]), isHittable: HITTABLE, aim: AIM(), cfg: CFG(),
  });
  const blockDist = base.length;
  const tie = {
    raycastAll: () => [{ id: 'tie', type: 'zombie', dist: blockDist, point: [0, 0, 0] }],
  };
  const r = frostDartSweep({ world, entities: tie, isHittable: HITTABLE, aim: AIM(), cfg: CFG() });
  assertEqual(r.impactKind, 'block', '相等距离 ⇒ 方块优先');
  assertDeepEqual(r.hits, [], '相等距离的实体不得命中');
  // 对照：实体再近 0.01 就应命中
  const nearer = {
    raycastAll: () => [{ id: 'nearer', type: 'zombie', dist: blockDist - 0.01, point: [0, 0, 0] }],
  };
  const r2 = frostDartSweep({ world, entities: nearer, isHittable: HITTABLE, aim: AIM(), cfg: CFG() });
  assertEqual(r2.impactKind, 'entity', '更近 0.01 ⇒ 实体命中');
  assertEqual(r2.hits.length, 1);
});

test('frost sweep: 非实心花草（solid 0）不挡飞冰，仍命中后面的实体', () => {
  // 2026-12-23 实玩报障：「飞冰不能让小动物（猪、羊等）掉血」——
  // 根因：Sweep 用 raycastVoxel 缺省判据（非空气非水即命中）⇒ 地表 short_grass(19)/flower(18)
  // 被当成遮挡物（它们 solid:false）。Cinder 岩石 / 飞龙火球用的是 solidTable[id] === 1。
  // 夹具：射线沿 x=0.28、y=4.78 走 -Z（AIM origin [0,5,0]，handOffset [0.28,-0.22,0.55]）
  const ids = new Map([
    ['0,4,-3', 19],   // short_grass（solid 0）
    ['0,4,-4', 18],   // flower（solid 0）
  ]);
  const world = fakeWorldIds(ids, [1]);
  assertEqual(world.registry.solidTable[19], 0, 'sanity：草是非实心');
  assertEqual(world.registry.solidTable[18], 0, 'sanity：花是非实心');
  const r = frostDartSweep({
    world,
    entities: entitiesOf([zombieAt('behind', 0.28, 4, -8)]),
    isHittable: HITTABLE, aim: AIM(), cfg: CFG(),
  });
  assertEqual(r.impactKind, 'entity', '花草不得挡飞冰');
  assertEqual(r.hits.length, 1, '后面的实体必须被命中');
  assertEqual(r.hits[0].id, 'behind');
});

test('frost sweep: 实心方块（含玻璃）仍然挡飞冰', () => {
  // 与 Cinder 岩石 / 飞龙火球同口径：只看 solidTable（玻璃 solid=1 ⇒ 挡）
  const ids = new Map([
    ['0,4,-3', 19],   // 前面先放一株草（不应挡）
    ['0,4,-6', 1],    // 实心块在 6 格
  ]);
  const world = fakeWorldIds(ids, [1]);
  const r = frostDartSweep({
    world,
    entities: entitiesOf([zombieAt('z1', 0.28, 4, -12)]),
    isHittable: HITTABLE, aim: AIM(), cfg: CFG(),
  });
  assertEqual(r.impactKind, 'block', '实心块必须挡（不是穿过去）');
  assertTrue(r.hits.length === 0, '墙后实体不得命中');
  assertTrue(r.length < 12, '落点必须截在实心块前');
});

// ==================== ③ 阶段门 ====================

test('frost stage: 静默期 < 1s 为 none，≥ 1s 为 lance（进入第 2 秒即可发）', () => {
  const c = CFG();
  for (const t of [0, 0.1, 0.5, 0.99]) {
    assertEqual(frostDartChargeStage(t, c), 'none', `t=${t} 还在静默期`);
  }
  for (const t of [1.0, 1.01, 1.2, 2.0, 5.0]) {
    assertEqual(frostDartChargeStage(t, c), 'lance', `t=${t} 已进可发窗口`);
  }
});

test('frost stage: 非法输入 → none；缺配置 → none', () => {
  const c = CFG();
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, -5]) {
    assertEqual(frostDartChargeStage(bad, c), 'none', `bad=${bad}`);
  }
  assertEqual(frostDartChargeStage(1.5, null), 'none');
  assertEqual(frostDartChargeStage(1.5, {}), 'none');
});

test('frost stage: 边界对 dt 累积误差免疫（60 × 0.05 累加必须已进窗口）', () => {
  const c = CFG();
  let acc = 0;
  for (let i = 0; i < 20; i++) acc += 0.05;
  // 20 × 0.05 可能落在 1.0 的两侧；阶段门用 CHARGE_EPS 保证不分裂
  assertEqual(frostDartChargeStage(acc, c), 'lance', '累加到 1s 必须已进窗口');
});

// ==================== ④ controller ====================

/** 合成 world：`"x,y,z" → id`，缺省 0（空气） */
function worldOf(blocks = new Map()) {
  return {
    registry: { idOf: (name) => (name === 'water' ? 99 : 0), solidTable: [0, 1] },
    getBlockId: (x, y, z) => blocks.get(`${x},${y},${z}`) ?? 0,
  };
}

function fixture({ blocks = new Map(), entities = [], withSweep = true } = {}) {
  const effects = [];
  const damageCalls = [];
  const editor = {
    singleCalls: 0, batchCalls: 0,
    setBlock() { this.singleCalls++; return { changes: [{}] }; },
    setBlocks() { this.batchCalls++; return { changes: [{}] }; },
  };
  const controller = new WeaponController({
    registry: { idOf: () => 0, isIndestructible: () => false, nameOf: () => 'stone' },
    blockQuery: { getBlockId: () => 0 },
    editor,
    onEffect: (e) => effects.push(e),
  });
  /** 手点射线（aim = [0,5,0] 朝 -Z，handOffset [0.28,-0.22,0.55]）⇒ 起点 [0.28,4.78,-0.55] */
  const world = worldOf(blocks);
  const ents = entitiesOf(entities);
  const query = {
    raycast: () => null,
    damage: (id, amount, nowMs) => { damageCalls.push({ id, amount, nowMs }); return null; },
    knockback: () => true,
    isHittable: HITTABLE,
  };
  if (withSweep) {
    query.sweepFrostDart = (aim, cfg) => {
      const r = frostDartSweep({ world, entities: ents, isHittable: HITTABLE, aim, cfg });
      for (const h of r.hits) query.damage(h.id, cfg.damage, 0);
      return r;
    };
  }
  controller.setEntityQuery(query);
  controller.select('mace');
  return { controller, effects, damageCalls, editor, aim: AIM() };
}

function hold(f, seconds, dt = 0.05) {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) f.controller.update(dt, f.aim);
}

function ofType(f, type) { return f.effects.filter((e) => e.type === type); }

test('frost ctrl: 短按（0.3s）只有 melee，无 frost-dart、无蓄力事件', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  hold(f, 0.3);
  f.controller.pointerUp(f.aim);
  assertEqual(ofType(f, 'frost-dart').length, 0, '未过静默期不得施法');
  assertEqual(ofType(f, 'melee').length, 1, '按下边沿仍挥一锤（零回归）');
  assertEqual(ofType(f, 'frost-charge-start').length, 0, '静默期不得发起手事件');
  assertEqual(f.controller.debugState().novaCharge, 0, '松开后蓄力归零');
});

test('frost ctrl: 静默期（0.9s）内零蓄力事件、零进度（与剑 R1 同款）', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  hold(f, 0.9);
  assertEqual(f.controller.debugState().novaCharge, 0, '静默期进度必须 0');
  assertEqual(ofType(f, 'frost-charge-start').length, 0,
    '静默期不得发起手事件（否则渲染层会画蓄力球）');
  f.controller.pointerUp(f.aim);
  assertEqual(ofType(f, 'frost-dart').length, 0);
});

test('frost ctrl: 越过 1s 才发起手事件，2s 蓄满且只一次', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  hold(f, 1.05);
  assertEqual(ofType(f, 'frost-charge-start').length, 1, '1s 后起手一次');
  assertTrue(f.controller.debugState().novaCharge > 0, '开始爬');
  hold(f, 1.0);
  assertTrue(f.controller.debugState().novaCharged, '总 2s 后蓄满');
  assertEqual(ofType(f, 'frost-charge-ready').length, 1, '蓄满音只一次');
  assertEqual(ofType(f, 'storm-charge-start').length, 0, '不得发剑的事件名');
});

test('frost ctrl: 按住 1.5s 松开恰好一个 frost-dart，截到实体且只扣一次 50', () => {
  const f = fixture({ entities: [zombieAt('z0', 0.28, 4, -8), zombieAt('z1', 0.6, 4, -10)] });
  f.controller.pointerDown(f.aim);
  hold(f, 1.5);
  f.controller.pointerUp(f.aim);
  const darts = ofType(f, 'frost-dart');
  assertEqual(darts.length, 1);
  assertEqual(darts[0].weaponId, 'mace');
  assertEqual(darts[0].hits.length, 1, '单体：最近一个');
  assertEqual(darts[0].hits[0].id, 'z0');
  assertEqual(darts[0].impactKind, 'entity');
  assertTrue(darts[0].length < CFG().range, '截到实体表面');
  assertTrue(Number.isFinite(darts[0].seed));
  assertEqual(f.damageCalls.length, 1, '只对最近一个扣血');
  assertEqual(f.damageCalls[0].amount, EXPLOSION_DAMAGE);
  assertEqual(f.editor.singleCalls, 0, '不得写方块');
  assertEqual(f.editor.batchCalls, 0);
});

test('frost ctrl: 空中/墙命中不扣血、不写方块', () => {
  // 射线沿 x=0.28、y=4.78 走 -Z ⇒ 在 (0, 4, -6) 放一格实心砖拦截
  const f = fixture({ blocks: new Map([['0,4,-6', 1]]) });
  f.controller.pointerDown(f.aim);
  hold(f, 1.5);
  f.controller.pointerUp(f.aim);
  const darts = ofType(f, 'frost-dart');
  assertEqual(darts.length, 1);
  assertEqual(darts[0].impactKind, 'block');
  assertEqual(f.damageCalls.length, 0);
  assertEqual(f.editor.singleCalls, 0);
});

test('frost ctrl: 按住不松不施法；蓄满不松同样不发', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  hold(f, 4.0);
  assertEqual(ofType(f, 'frost-dart').length, 0, '必须松开才触发');
  assertTrue(f.controller.debugState().novaCharged);
});

test('frost ctrl: 冷却未到期不得再施法', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim); hold(f, 1.5); f.controller.pointerUp(f.aim);
  assertEqual(ofType(f, 'frost-dart').length, 1);
  f.controller.cooldown = 5;
  f.controller.pointerDown(f.aim); hold(f, 1.5); f.controller.pointerUp(f.aim);
  assertEqual(ofType(f, 'frost-dart').length, 1, '冷却未到期不得再施法');
});

test('frost ctrl: select 切武器清蓄力', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  hold(f, 1.5);
  assertTrue(f.controller.debugState().novaCharge > 0);
  f.controller.select('pistol');
  assertEqual(f.controller.debugState().novaCharge, 0);
  f.controller.select('mace');
  f.controller.pointerUp(f.aim);
  assertEqual(ofType(f, 'frost-dart').length, 0, '切武器后不得凭空放飞冰');
});

test('frost ctrl: pointerUp() 无 aim 不抛错不施法（向后兼容）', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  hold(f, 1.5);
  f.controller.pointerUp();
  assertEqual(ofType(f, 'frost-dart').length, 0);
  assertEqual(f.controller.debugState().novaCharge, 0);
});

test('frost ctrl: 未注入 sweepFrostDart 仍发视觉但零伤害（fixture 兼容）', () => {
  const f = fixture({ entities: [zombieAt('z0', 0, 0, -8)], withSweep: false });
  f.controller.pointerDown(f.aim);
  hold(f, 1.5);
  f.controller.pointerUp(f.aim);
  const darts = ofType(f, 'frost-dart');
  assertEqual(darts.length, 1, '仍发视觉');
  assertDeepEqual(darts[0].hits, [], '但不扣血');
  assertEqual(f.damageCalls.length, 0);
});

test('frost ctrl: 事件 recoil 恒 0（防 onShot 写出 NaN）且不带 impacts', () => {
  const f = fixture();
  f.controller.pointerDown(f.aim);
  // 蓄到 2.1s：越过蓄满点（否则 frost-charge-ready 根本不会出现 ⇒ 恒真判据）
  hold(f, 2.1);
  f.controller.pointerUp(f.aim);
  for (const t of ['frost-charge-start', 'frost-charge-ready', 'frost-dart']) {
    const list = ofType(f, t);
    assertTrue(list.length > 0, `${t} 必须真的出现过（否则本例恒真）`);
    for (const e of list) {
      assertEqual(e.recoil, 0, `${t} 的 recoil 必须是 0 而不是缺席`);
      assertDeepEqual(e.impacts, [], `${t} 不得带方块命中记录`);
    }
  }
});

test('frost ctrl: 剑的 storm-lance 行为零回归（1.5s 松手仍是剑的事件）', () => {
  const effects = [];
  const controller = new WeaponController({
    registry: { idOf: () => 0, isIndestructible: () => false, nameOf: () => 'stone' },
    blockQuery: { getBlockId: () => 0 },
    editor: { setBlock() { return { changes: [{}] }; }, setBlocks() { return { changes: [{}] }; } },
    onEffect: (e) => effects.push(e),
  });
  controller.setEntityQuery({
    raycast: () => null, damage: () => null, knockback: () => true, isHittable: HITTABLE,
    sweepLance: (aim) => ({
      origin: aim.origin, target: [0, 1, -24], side: aim.right, length: 24,
      impactKind: 'air', hits: [],
    }),
  });
  controller.select('sword');
  controller.pointerDown(AIM());
  for (let i = 0; i < 30; i++) controller.update(0.05, AIM());
  controller.pointerUp(AIM());
  assertEqual(effects.filter((e) => e.type === 'storm-lance').length, 1, '剑仍发 storm-lance');
  assertEqual(effects.filter((e) => e.type === 'frost-dart').length, 0, '剑不得发飞冰');
});
