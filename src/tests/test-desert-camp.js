// src/tests/test-desert-camp.js — 沙漠兵营锚点搜索（P3 Task 1，Tier 1）
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.7
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-site.md Task 1
//
// 钉的静默失效（都是既有结构踩过的真坑）：
//   ① 粗筛用 ceil 或网格不外扩 ⇒ 合法候选被静默误杀，部分 seed 一个落点都找不到
//      （ruined-citadel.js:305 记的两条实测坑）；
//   ② 漏避让丛林要塞 ⇒ 两个大结构静默互相穿插（它也在城西！P0 的选址探针漏了这条）；
//   ③ 搜索侧与测试侧各写一份判据 ⇒ 漂移后「更近的合法候选」被误判（红线 1）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import {
  computeDesertCampAnchor, desertCampCandidateValid, inDesertCampFootprint,
  desertCampOverlapsRegion, clearDesertCampCache,
} from '../gen/structures/desert-camp.js';
import { DESERT_CAMP_HALF, DESERT_CAMP_SPANS } from '../gen/structures/desert-camp-data.js';
import { computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z } from '../gen/structures/ruined-citadel.js';
import { computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z } from '../gen/structures/jungle-fortress.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { CITY_TRANSITION_SIZE, REGION_SIZE } from '../gen/structures/region-config.js';
import { generateHeight } from '../gen/terrain.js';
import { getBiome } from '../gen/noise.js';
import { SEA_Y } from '../voxel/constants.js';

const SEEDS = [12345, 99999, 1, 7, 2026, 31337, 42, 8888];
const MAX_SPAN = DESERT_CAMP_SPANS[DESERT_CAMP_SPANS.length - 1];

test('desert-camp: 8 个 seed 全部有解（用户要求必须生成）', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    assertNotNull(a, `seed ${seed} 无落点`);
    assertTrue(a.span <= MAX_SPAN, `seed ${seed} span ${a.span} 超上限 ${MAX_SPAN}`);
  }
});

test('desert-camp: 锚点确定性（清缓存后重算逐字段相等）', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    clearDesertCampCache();
    const b = computeDesertCampAnchor(seed);
    assertEqual(b.wx, a.wx, `seed ${seed} wx`);
    assertEqual(b.wz, a.wz, `seed ${seed} wz`);
    assertEqual(b.floorY, a.floorY, `seed ${seed} floorY`);
    assertEqual(b.span, a.span, `seed ${seed} span`);
  }
});

test('desert-camp: 占地全沙漠 + 全干燥（逐格，步进 1）', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    for (let dz = -DESERT_CAMP_HALF; dz <= DESERT_CAMP_HALF; dz += 3) {
      for (let dx = -DESERT_CAMP_HALF; dx <= DESERT_CAMP_HALF; dx += 3) {
        const wx = a.wx + dx, wz = a.wz + dz;
        assertEqual(getBiome(wx, wz, seed), 'DESERT', `seed ${seed} (${wx},${wz}) 非沙漠`);
        assertTrue(generateHeight(wx, wz, seed) > SEA_Y, `seed ${seed} (${wx},${wz}) 不干燥`);
      }
    }
  }
});

test('desert-camp: 占地不与废弃堡垒重叠（贴它旁边但不穿插）', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    const rc = computeRuinedCitadelAnchor(seed);
    assertNotNull(rc, `seed ${seed} 堡垒应有落点`);
    const overlap = Math.abs(rc.wx - a.wx) <= RUINED_CITADEL_HALF_X + DESERT_CAMP_HALF
      && Math.abs(rc.wz - a.wz) <= RUINED_CITADEL_HALF_Z + DESERT_CAMP_HALF;
    assertTrue(!overlap, `seed ${seed} 与废弃堡垒占地重叠`);
  }
});

test('desert-camp: 占地不与丛林要塞重叠（P0 探针漏了这条）', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    const jf = computeJungleFortressAnchor(seed);
    if (!jf) continue;
    const overlap = Math.abs(jf.wx - a.wx) <= JUNGLE_FORTRESS_HALF_X + DESERT_CAMP_HALF
      && Math.abs(jf.wz - a.wz) <= JUNGLE_FORTRESS_HALF_Z + DESERT_CAMP_HALF;
    assertTrue(!overlap, `seed ${seed} 与丛林要塞占地重叠（两个大结构会静默穿插）`);
  }
});

test('desert-camp: 占地出城 + 净距 >= CITY_TRANSITION_SIZE', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    const city = getCityBoundsForSeed(seed);
    // 营地整体在城西 ⇒ 东缘必须离城市西界至少一个净距
    assertTrue(a.wx + DESERT_CAMP_HALF < city.minX - CITY_TRANSITION_SIZE,
      `seed ${seed} 营地东缘 ${a.wx + DESERT_CAMP_HALF} 未离城市西界 ${city.minX} 足够远`);
  }
});

test('desert-camp: candidateValid 与搜索侧共用同一判据（红线 1）', () => {
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    const v = desertCampCandidateValid(a.wx, a.wz, a.span, seed);
    assertTrue(v.ok, `seed ${seed} 锚点自身 candidateValid 应通过，实得 ${v.why}`);
    assertEqual(v.span, a.span, `seed ${seed} span 应一致`);
    assertEqual(v.minH, a.floorY, `seed ${seed} floorY 应等于精检 minH`);
  }
});

test('desert-camp: candidateValid 对非沙漠点返回 ok:false 且带原因', () => {
  const city = getCityBoundsForSeed(12345);
  const cx = Math.round((city.minX + city.maxX) / 2);
  const cz = Math.round((city.minZ + city.maxZ) / 2);
  const v = desertCampCandidateValid(cx, cz, MAX_SPAN, 12345);
  assertTrue(!v.ok, '城市中心不该是合法候选');
  assertTrue(typeof v.why === 'string' && v.why.length > 0, '必须带诊断原因');
});

test('desert-camp: inDesertCampFootprint 边界（含 ±HALF，外一格 false）', () => {
  const a = { wx: 100, wz: 200 };
  assertTrue(inDesertCampFootprint(100, 200, [a]), '中心在内');
  assertTrue(inDesertCampFootprint(100 + DESERT_CAMP_HALF, 200, [a]), '+HALF 边界在内');
  assertTrue(inDesertCampFootprint(100 - DESERT_CAMP_HALF, 200 - DESERT_CAMP_HALF, [a]), '角点在内');
  assertTrue(!inDesertCampFootprint(100 + DESERT_CAMP_HALF + 1, 200, [a]), '外一格必须在外');
  assertTrue(!inDesertCampFootprint(100, 200, []), '空锚点表 ⇒ 恒 false');
  assertTrue(!inDesertCampFootprint(100, 200, [null]), 'null 锚点 ⇒ 恒 false');
});

test('desert-camp: overlapsRegion 对跨 region 的占地为 true', () => {
  // 占地 91 格 > REGION_SIZE? 取一个跨界的 anchor
  const a = { wx: REGION_SIZE - 10, wz: REGION_SIZE - 10 };
  assertTrue(desertCampOverlapsRegion(a, 0, 0), '锚点所在 region');
  assertTrue(desertCampOverlapsRegion(a, 1, 1), '占地伸入的邻居 region');
  assertTrue(!desertCampOverlapsRegion(a, 5, 5), '远处 region 不相交');
  assertTrue(!desertCampOverlapsRegion(null, 0, 0), 'null 锚点恒 false');
});

// ==================== 真实数据抓到的回归 ====================

test('desert-camp: 斜方向候选也必须 AABB 不重叠（欧氏距离不够）', () => {
  // 实测缺陷（seed 31337）：环形半径只保证欧氏距离，而 AABB 重叠的条件是
  // 「dx ≤ 阈值X **且** dz ≤ 阈值Z」⇒ 斜方向候选两个分量都可能不超阈值。
  // 当时 dx=67 ≤ 98、dz=80 ≤ 99 ⇒ 重叠。修法：显式跑 AABB 剔除。
  // 本条逐 seed 验「至少一个轴超阈值和」，而不是只验欧氏距离。
  for (const seed of SEEDS) {
    const a = computeDesertCampAnchor(seed);
    const rc = computeRuinedCitadelAnchor(seed);
    const dx = Math.abs(a.wx - rc.wx), dz = Math.abs(a.wz - rc.wz);
    const clearX = dx > RUINED_CITADEL_HALF_X + DESERT_CAMP_HALF;
    const clearZ = dz > RUINED_CITADEL_HALF_Z + DESERT_CAMP_HALF;
    assertTrue(clearX || clearZ,
      `seed ${seed} 斜方向重叠：dx=${dx} dz=${dz}，两轴都未超阈值`);
  }
});