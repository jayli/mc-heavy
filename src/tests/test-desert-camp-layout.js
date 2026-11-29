// src/tests/test-desert-camp-layout.js — 沙漠兵营 11 座布局（P3 Task 3，Tier 1）
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.8
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-site.md Task 3
//
// 用户 2026-11-29：「灯塔在中心位置，四周的角有四个守卫塔，其他的建筑各一个，
// 以合理的间隔生成在兵营地带里」。
//
// 钉的静默失效：
//   ① 用 width/2 当对称半宽 ⇒ 偶数跳度的建筑实际偏一格，重叠或超界看不出来；
//   ② 旋转后 bbox 假设「宽高互换」⇒ 实测 gatehouse o=1 是 x[-2,3] z[-9,8]，不对称；
//   ③ 槽位漏一座或多一座 ⇒ 用户要的「其他各一个」被破坏。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  DESERT_CAMP_SLOTS, computeDesertCampPlacements, desertCampPlacementsValid,
  rotatedBBox,
} from '../gen/structures/desert-camp-layout.js';
import {
  DESERT_CAMP_HALF, DESERT_CAMP_BBOX, DESERT_CAMP_KEYS,
} from '../gen/structures/desert-camp-data.js';

const ANCHOR = Object.freeze({ wx: -640, wz: -71, floorY: 4, span: 5 });

test('desert-camp layout: 11 座（1 灯塔 + 4 守卫塔 + 6 其他）', () => {
  assertEqual(DESERT_CAMP_SLOTS.length, 11);
  const byKey = new Map();
  for (const s of DESERT_CAMP_SLOTS) byKey.set(s.key, (byKey.get(s.key) || 0) + 1);
  assertEqual(byKey.get('campLighthouse'), 1, '灯塔恰好 1');
  assertEqual(byKey.get('campGuardTower'), 4, '守卫塔恰好 4');
  // 其他 6 类各一座（城门楼用 o=1 变体 key，旋转已在烘焙期做完）
  for (const k of ['campBarracks', 'campArchery', 'campCombatAcademy',
    'campBarracksTower', 'campGatehouseO1', 'campStable']) {
    assertEqual(byKey.get(k), 1, `${k} 恰好 1 座`);
  }
  // 8 类建筑全部有落位（campGatehouse 的基准朝向未用，用的是变体）
  assertEqual(byKey.size, 8, '8 类建筑全部有落位');
  assertTrue(!byKey.has('campGatehouse'), '城门楼应用变体 key，不用基准朝向');
});

test('desert-camp layout: 灯塔在中心（dx=dz=0）', () => {
  const l = DESERT_CAMP_SLOTS.find((s) => s.key === 'campLighthouse');
  assertEqual(l.dx, 0);
  assertEqual(l.dz, 0);
  assertEqual(l.role, 'center');
});

test('desert-camp layout: 四角守卫塔对称（±37, ±37）', () => {
  const towers = DESERT_CAMP_SLOTS.filter((s) => s.key === 'campGuardTower');
  assertEqual(towers.length, 4);
  const coords = towers.map((t) => `${t.dx},${t.dz}`).sort();
  assertEqual(coords.join(' '), '-37,-37 -37,37 37,-37 37,37');
  for (const t of towers) assertEqual(t.role, 'corner');
});

test('desert-camp layout: rotatedBBox 用真实 rotateOffset（不是宽高互换）', () => {
  // 实测 gatehouse（bbox x[-8,9] z[-2,3]）转 o=1 得 x[-2,3] z[-9,8]
  // ⚠️ 这是**旋转后不重居中**的结果；烘焙变体会重居中（z[-8,9]）。
  //    布局用变体 key + orient=0，不调本函数 —— 两者中心约定差 1 格。
  const b1 = rotatedBBox('campGatehouse', 1);
  assertEqual(b1.loX, -2); assertEqual(b1.hiX, 3);
  assertEqual(b1.loZ, -9); assertEqual(b1.hiZ, 8);
  // o=0 应原样
  const b0 = rotatedBBox('campGatehouse', 0);
  const raw = DESERT_CAMP_BBOX.campGatehouse;
  assertEqual(b0.loX, raw.loX); assertEqual(b0.hiX, raw.hiX);
  assertEqual(b0.loZ, raw.loZ); assertEqual(b0.hiZ, raw.hiZ);
});

test('desert-camp layout: 11 座两两不重叠（精确 bbox + 旋转）', () => {
  const p = computeDesertCampPlacements(ANCHOR);
  const v = desertCampPlacementsValid(p);
  assertTrue(v.ok, `布局非法：${v.problems.join('; ')}`);
  assertEqual(v.problems.length, 0);
});

test('desert-camp layout: 11 座全在营地内（bbox 不超 ±HALF）', () => {
  const p = computeDesertCampPlacements(ANCHOR);
  for (const b of p) {
    assertTrue(b.loX >= ANCHOR.wx - DESERT_CAMP_HALF, `${b.type} loX 超西界`);
    assertTrue(b.hiX <= ANCHOR.wx + DESERT_CAMP_HALF, `${b.type} hiX 超东界`);
    assertTrue(b.loZ >= ANCHOR.wz - DESERT_CAMP_HALF, `${b.type} loZ 超北界`);
    assertTrue(b.hiZ <= ANCHOR.wz + DESERT_CAMP_HALF, `${b.type} hiZ 超南界`);
  }
});

test('desert-camp layout: 最小间隔 >= 4 格（实测 5）', () => {
  const p = computeDesertCampPlacements(ANCHOR);
  let minGap = Infinity;
  for (let i = 0; i < p.length; i++) {
    for (let j = i + 1; j < p.length; j++) {
      const A = p[i], B = p[j];
      const gapX = Math.max(A.loX - B.hiX, B.loX - A.hiX);
      const gapZ = Math.max(A.loZ - B.hiZ, B.loZ - A.hiZ);
      const gap = Math.max(gapX, gapZ);
      if (gap < minGap) minGap = gap;
    }
  }
  assertTrue(minGap >= 4, `最小间隔 ${minGap} < 4`);
});

test('desert-camp layout: 落位坐标 = anchor + 槽位偏移，floorY 取 anchor.floorY', () => {
  const p = computeDesertCampPlacements(ANCHOR);
  assertEqual(p.length, DESERT_CAMP_SLOTS.length);
  for (let i = 0; i < p.length; i++) {
    const s = DESERT_CAMP_SLOTS[i], b = p[i];
    assertEqual(b.type, s.key);
    assertEqual(b.wx, ANCHOR.wx + s.dx, `${s.key} wx`);
    assertEqual(b.wz, ANCHOR.wz + s.dz, `${s.key} wz`);
    assertEqual(b.floorY, ANCHOR.floorY, `${s.key} floorY`);
    assertEqual(b.orient, s.orient, `${s.key} orient`);
  }
});

test('desert-camp layout: 确定性（同 anchor 两次逐字段相等）', () => {
  const a = computeDesertCampPlacements(ANCHOR);
  const b = computeDesertCampPlacements(ANCHOR);
  assertEqual(JSON.stringify(b), JSON.stringify(a));
});

test('desert-camp layout: null anchor 返回空表（不阻断 GEN）', () => {
  assertEqual(computeDesertCampPlacements(null).length, 0);
});

test('desert-camp layout: valid 对故意重叠的表报问题', () => {
  const p = computeDesertCampPlacements(ANCHOR);
  // 把第二座挪到第一座身上 ⇒ 必须报重叠
  const bad = p.map((b, i) => (i === 1 ? { ...b, loX: p[0].loX, hiX: p[0].hiX, loZ: p[0].loZ, hiZ: p[0].hiZ } : b));
  const v = desertCampPlacementsValid(bad);
  assertTrue(!v.ok, '故意重叠必须被判非法');
  assertTrue(v.problems.some((s) => s.includes('重叠')), `应报重叠，实得 ${v.problems.join('; ')}`);
});

test('desert-camp layout: valid 对超界的表报问题', () => {
  const p = computeDesertCampPlacements(ANCHOR);
  const bad = p.map((b, i) => (i === 0 ? { ...b, hiX: ANCHOR.wx + DESERT_CAMP_HALF + 5 } : b));
  const v = desertCampPlacementsValid(bad);
  assertTrue(!v.ok, '超界必须被判非法');
  assertTrue(v.problems.some((s) => s.includes('超界')), `应报超界，实得 ${v.problems.join('; ')}`);
});

test('desert-camp layout: 每座 bbox 必等于「槽位偏移 + 产物原始 bbox」（防少算占地）', () => {
  // ⚠️ **这条比「不重叠」更强**：实测把精确 bbox 换成对称半宽后，
  //    最小间距从 5 变 **6**（bbox 被缩小了）⇒ 重叠/超界判据**都不红**，
  //    但建筑实际占地被少算了一格 —— 那会让光栅化写出布局判据以为不存在的格。
  //    故必须直接钉「bbox 逐值等于产物原值旋转后的结果」。
  const p = computeDesertCampPlacements(ANCHOR);
  for (let i = 0; i < p.length; i++) {
    const s = DESERT_CAMP_SLOTS[i], b = p[i];
    const raw = DESERT_CAMP_BBOX[s.key];
    // 未旋转的座（orient=0）bbox 必与原值逐值相等
    if (s.orient === 0) {
      assertEqual(b.loX, b.wx + raw.loX, `${s.key} loX`);
      assertEqual(b.hiX, b.wx + raw.hiX, `${s.key} hiX`);
      assertEqual(b.loZ, b.wz + raw.loZ, `${s.key} loZ`);
      assertEqual(b.hiZ, b.wz + raw.hiZ, `${s.key} hiZ`);
    }
    // 所有座：跳度必等于原 bbox 的跳度（旋转不会改变面积）
    const w = b.hiX - b.loX, d = b.hiZ - b.loZ;
    const rw = raw.hiX - raw.loX, rd = raw.hiZ - raw.loZ;
    assertTrue((w === rw && d === rd) || (w === rd && d === rw),
      `${s.key} 旋转后跳度 ${w}×${d} 与原 ${rw}×${rd} 不匹配（bbox 被缩放了）`);
  }
});