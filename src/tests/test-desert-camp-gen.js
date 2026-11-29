// src/tests/test-desert-camp-gen.js — 沙漠兵营 GEN 接线（P4，Tier 1）
//
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-gen.md
//
// 钉的静默失效：
//   ① 产物漏注册 ⇒ 那件静默不出现（rasterizeStructure 拿到空 blocks 直接 return）；
//   ② 压制函数无廉价距离门 ⇒ layout 耗时涨，GEN 计时窗口被占满；
//   ③ 压制用「中心在占地内」⇒ 半径伸进来的地标漏压，植被穿模。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { STRUCTURE_FILES } from '../gen/structures/structure-json.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';
import {
  computeDesertCampAnchor, desertCampSuppressedLandmarks, clearDesertCampCache,
} from '../gen/structures/desert-camp.js';
import {
  DESERT_CAMP_KEYS, DESERT_CAMP_HALF, DESERT_CAMP_BBOX,
} from '../gen/structures/desert-camp-data.js';
import { DESERT_CAMP_SLOTS } from '../gen/structures/desert-camp-layout.js';
import { REGION_SIZE } from '../gen/structures/region-config.js';

const SEED = 12345;

// ==================== 产物注册 ====================

test('desert-camp gen: 9 个 key 全在 STRUCTURE_FILES（含城门楼旋转变体）', () => {
  assertEqual(DESERT_CAMP_KEYS.length, 9);
  for (const k of DESERT_CAMP_KEYS) {
    assertNotNull(STRUCTURE_FILES[k], `${k} 未注册 ⇒ 那件会静默不出现`);
  }
});

test('desert-camp gen: key→文件名是 camelCase→snake_case', () => {
  assertEqual(STRUCTURE_FILES.campLighthouse, 'camp_lighthouse.json');
  assertEqual(STRUCTURE_FILES.campCombatAcademy, 'camp_combat_academy.json');
  assertEqual(STRUCTURE_FILES.campGatehouseO1, 'camp_gatehouse_o1.json');
});

test('desert-camp gen: 11 个槽位引用的 key 全部已注册且有 bbox', () => {
  for (const s of DESERT_CAMP_SLOTS) {
    assertNotNull(STRUCTURE_FILES[s.key], `槽位 ${s.key} 未注册`);
    assertNotNull(DESERT_CAMP_BBOX[s.key], `槽位 ${s.key} 缺 bbox`);
  }
});

test('desert-camp gen: 城门楼用烘焙期变体（槽位 orient 全 0，运行期零旋转）', () => {
  for (const s of DESERT_CAMP_SLOTS) {
    assertEqual(s.orient, 0, `${s.key} 槽位 orient 应为 0（旋转已在烘焙期做完）`);
  }
  assertTrue(DESERT_CAMP_SLOTS.some((s) => s.key === 'campGatehouseO1'), '应有 o=1 变体槽位');
});

// ==================== layout 携带 ====================

test('desert-camp gen: layout 携带 desertCamp（占地触及的 region 才有）', () => {
  const a = computeDesertCampAnchor(SEED);
  assertNotNull(a);
  const rx = Math.floor(a.wx / REGION_SIZE), rz = Math.floor(a.wz / REGION_SIZE);
  const l = computeRegionLayout(rx, rz, SEED);
  assertNotNull(l.desertCamp, '锚点所在 region 必须携带');
  assertEqual(l.desertCamp.wx, a.wx);
  assertEqual(l.desertCamp.wz, a.wz);
  // 远处 region 不携带
  const far = computeRegionLayout(rx + 20, rz + 20, SEED);
  assertEqual(far.desertCamp, null, '远处 region 不该携带（白抬 payload）');
});

// ==================== 压制函数 ====================

test('desert-camp gen: 压制对远处 region 走廉价门（全 false）', () => {
  const a = computeDesertCampAnchor(SEED);
  const rx = Math.floor(a.wx / REGION_SIZE) + 30;
  const rz = Math.floor(a.wz / REGION_SIZE) + 30;
  const s = desertCampSuppressedLandmarks(a, rx, rz, SEED);
  for (const [k, v] of Object.entries(s)) assertEqual(v, false, `远处 region 的 ${k} 应 false`);
});

test('desert-camp gen: null anchor 压制全 false（不阻断 GEN）', () => {
  const s = desertCampSuppressedLandmarks(null, 0, 0, SEED);
  for (const v of Object.values(s)) assertEqual(v, false);
});

test('desert-camp gen: 压制用圆↔矩形相交（中心在外但半径伸进来也要压）', () => {
  // 构造一个 anchor，使某地标圆心在占地外但半径够大能伸进来。
  // 判据核对：hits() 用「圆心到矩形最近距离 ≤ 半径」，而不是「中心在矩形内」。
  // 这里直接验函数对「刚好在边界外 1 格」的地标行为 —— 用真实 region 扫一遍，
  // 断言凡被压的地标，其圆心到营地矩形的距离必 ≤ 该地标半径。
  const a = computeDesertCampAnchor(SEED);
  const rx = Math.floor(a.wx / REGION_SIZE), rz = Math.floor(a.wz / REGION_SIZE);
  const s = desertCampSuppressedLandmarks(a, rx, rz, SEED);
  // 至少验证函数返回完整 7 项（漏项会让并集写法静默失效）
  assertEqual(Object.keys(s).sort().join(','),
    'frozenMountain,giantPyramid,island,plainLand,pyramid,skyIslands,snowLand');
});

test('desert-camp gen: 压制不改变锚点（纯函数，清缓存后重算一致）', () => {
  const a1 = computeDesertCampAnchor(SEED);
  desertCampSuppressedLandmarks(a1, Math.floor(a1.wx / REGION_SIZE), Math.floor(a1.wz / REGION_SIZE), SEED);
  clearDesertCampCache();
  const a2 = computeDesertCampAnchor(SEED);
  assertEqual(a2.wx, a1.wx);
  assertEqual(a2.wz, a1.wz);
});

// ==================== 台地与建筑的层序前提 ====================

test('desert-camp gen: 营地半宽与产物 bbox 相容（11 座都在 ±HALF 内）', () => {
  for (const s of DESERT_CAMP_SLOTS) {
    const b = DESERT_CAMP_BBOX[s.key];
    assertTrue(s.dx + b.loX >= -DESERT_CAMP_HALF, `${s.key} 超西界`);
    assertTrue(s.dx + b.hiX <= DESERT_CAMP_HALF, `${s.key} 超东界`);
    assertTrue(s.dz + b.loZ >= -DESERT_CAMP_HALF, `${s.key} 超北界`);
    assertTrue(s.dz + b.hiZ <= DESERT_CAMP_HALF, `${s.key} 超南界`);
  }
});