// src/tests/test-mystical-site-teleport.js — 神秘祭坛 Task 7：瞬移落点
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §4.4 / §5
// 用户需求（2026-12-02）：「不要忘了最后加一个瞬移的按钮，就放在妖巢的右侧。」
//
// ☠️ **y 必须用地表权威 + 1，不能用 baseY**：祭坛土台被逐列石墩抬高了，
//    用 baseY+1 会让玩家**悬空**（丛林要塞 v3.18 / 妖巢都踩过同形坑）。
//
// ☠️ **落点在东缘（靠 City 那一侧）**：祭坛在丛林要塞西侧 ⇒ 玩家从东边过来，
//    落东缘面朝西就能看到祭坛。抄妖巢的「北缘」会让玩家落在侧面。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  computeMysticalSiteAnchor, mysticalSiteBaseY, mysticalSiteTeleportPoint,
  MYSTICAL_SITE_TELEPORT_GAP,
} from '../gen/structures/mystical-site.js';
import { mysticalSiteGeometry, mysticalSiteSurfaceYAt } from '../gen/structures/mystical-site-terrain.js';
import { MYSTICAL_SITE_LOCAL_MAX } from '../gen/structures/mystical-site-data.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { getBiome } from '../gen/noise.js';

const SEED = 12345;

test('mystical-site 瞬移: 落点在占地东缘外 6 格，z 取锚点中线', () => {
  const a = computeMysticalSiteAnchor(SEED);
  const p = mysticalSiteTeleportPoint(SEED);
  assertTrue(!!p, '应有落点');
  assertEqual(p.z, a.wz, 'z 取锚点中线');
  assertEqual(p.x, a.wx + MYSTICAL_SITE_LOCAL_MAX + MYSTICAL_SITE_TELEPORT_GAP,
    '☠️ 落点在占地**东缘**再向东 6 格（靠 City 那一侧，不是妖巢的北缘）');
  assertEqual(MYSTICAL_SITE_TELEPORT_GAP, 6, '净距冻结 6（同妖巢/废弃堡垒/丛林要塞）');
});

test('mystical-site 瞬移: y 用地表权威+1（不是 baseY —— 否则玩家悬空）', async () => {
  const data = await loadStructure('mysticalSite');
  const geo = mysticalSiteGeometry(data);
  const bare = computeMysticalSiteAnchor(SEED);
  const a = { wx: bare.wx, wz: bare.wz, floorY: mysticalSiteBaseY(bare.wx, bare.wz, SEED, geo) };
  const p = mysticalSiteTeleportPoint(SEED);
  assertEqual(p.y, mysticalSiteSurfaceYAt(p.x, p.z, SEED, a) + 1,
    '落点 y 必须是地表权威+1');
  assertEqual(p.y, nativeHeightOf(p.x, p.z, SEED) + 1,
    '地表权威与 fillColumn 同口径（本结构不做裙边）');
  assertTrue(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), '三坐标必须有限');
});

test('mystical-site 瞬移: 落点在占地之外（不会传送到祭坛内部）', () => {
  const a = computeMysticalSiteAnchor(SEED);
  const p = mysticalSiteTeleportPoint(SEED);
  assertTrue(p.x > a.wx + MYSTICAL_SITE_LOCAL_MAX,
    `落点 x=${p.x} 必须严格大于占地东缘 ${a.wx + MYSTICAL_SITE_LOCAL_MAX}`);
});

test('mystical-site 瞬移: 落点仍在森林内且干燥（不会传送到水里/空地）', () => {
  const p = mysticalSiteTeleportPoint(SEED);
  assertEqual(getBiome(p.x, p.z, SEED), 'FOREST', '落点应在同一片森林里');
  assertTrue(p.y > 0, '落点 y 必须为正（干燥地表之上）');
});

test('mystical-site 瞬移: 8 seed 全部有有限落点（与选址同生命周期）', () => {
  for (const seed of [12345, 1, 42, 7, 99, 2024, 31337, 2]) {
    const p = mysticalSiteTeleportPoint(seed);
    assertTrue(!!p, `seed ${seed} 应有落点`);
    assertTrue([p.x, p.y, p.z].every((v) => Number.isFinite(v)),
      `seed ${seed} 三坐标必须有限`);
  }
});
