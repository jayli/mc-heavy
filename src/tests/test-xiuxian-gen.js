// src/tests/test-xiuxian-gen.js — 修仙山庄落点 / 压制 / 瞬移（1:1 原尺寸）
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md §2.3 / §2.4
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import {
  computeXiuxianAnchor, clearXiuxianCache, xiuxianOverlapsRegion,
  xiuxianSuppressedLandmarks, snowLandSuppressedByXiuxian,
  filterSkyIslandsForXiuxian, xiuxianTeleportPoint,
} from '../gen/structures/xiuxian.js';
import {
  XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
  XIUXIAN_HALF_X, XIUXIAN_HALF_Z, XIUXIAN_FLOOR_ROW, XIUXIAN_TOP_DY, XIUXIAN_TELEPORT_GAP,
  XIUXIAN_VEG_BAND,
} from '../gen/structures/xiuxian-data.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';
import { computeHedgeMazeAnchor } from '../gen/structures/hedge-maze.js';
import { computeDesertMesaAnchor, MESA_REACH } from '../gen/structures/desert-mesa.js';
import { computePalaceAnchor, PALACE_HALF_X, PALACE_HALF_Z } from '../gen/structures/palace.js';
import { computeEndCityAnchor } from '../gen/structures/end-city.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { getBiome } from '../gen/noise.js';
import { generateHeight } from '../gen/terrain.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { SEA_Y } from '../voxel/constants.js';
import { REGION_SIZE } from '../gen/structures/region-config.js';

const SEED = 12345;

test('修仙山庄: 常量与数据自洽', () => {
  assertEqual(XIUXIAN_LOCAL_MIN_X, -91);
  assertEqual(XIUXIAN_LOCAL_MAX_X, 91);
  assertEqual(XIUXIAN_LOCAL_MIN_Z, -93);
  assertEqual(XIUXIAN_LOCAL_MAX_Z, 93);
  assertEqual(XIUXIAN_HALF_X, 91);
  assertEqual(XIUXIAN_HALF_Z, 93);
  assertEqual(XIUXIAN_FLOOR_ROW, 1);
  assertEqual(XIUXIAN_TOP_DY, 152);
  assertEqual(XIUXIAN_TELEPORT_GAP, 6);
  assertEqual(XIUXIAN_VEG_BAND, 8);
});

test('修仙山庄: 锚点确定性（清缓存重算一致）', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  clearXiuxianCache();
  const b = computeXiuxianAnchor(SEED);
  assertNotNull(a, 'seed 12345 必须有修仙山庄锚点');
  assertEqual(a.wx, b.wx);
  assertEqual(a.wz, b.wz);
  assertEqual(a.floorY, b.floorY);
  assertEqual(a.topY, a.floorY + 152, 'topY = floorY + 152');
});

test('修仙山庄: 多 seed 全部有解（逐带顺延，最远到更北的沙漠带）', () => {
  for (const seed of [12345, 1, 2026, 42]) {
    clearXiuxianCache();
    const a = computeXiuxianAnchor(seed);
    assertNotNull(a, `seed ${seed} 必须有修仙山庄锚点`);
    assertEqual(a.topY, a.floorY + 152, `seed ${seed} topY = floorY + 152`);
    assertTrue(a.span <= 10, `seed ${seed} span=${a.span} ≤ 10`);
  }
});

test('修仙山庄: 占地全 DESERT 且干燥（seed 12345 逐格校验）', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  let bad = 0;
  for (let dz = XIUXIAN_LOCAL_MIN_Z; dz <= XIUXIAN_LOCAL_MAX_Z; dz++) {
    for (let dx = XIUXIAN_LOCAL_MIN_X; dx <= XIUXIAN_LOCAL_MAX_X; dx++) {
      const x = a.wx + dx, z = a.wz + dz;
      if (getBiome(x, z, SEED) !== 'DESERT' || generateHeight(x, z, SEED) <= SEA_Y
          || nativeHeightOf(x, z, SEED) <= SEA_Y) bad++;
    }
  }
  assertEqual(bad, 0, '占地内非沙漠/湿格数必须 0');
});

test('修仙山庄: 避让 City / 树篱迷宫 / 恶地高山 / 宫殿 / 末地城（seed 12345）', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  const city = getCityBoundsForSeed(SEED);
  assertTrue(a.wz + XIUXIAN_LOCAL_MAX_Z < city.minZ - 32, '占地南缘在 City 北界外 >32');
  const hm = computeHedgeMazeAnchor(SEED);
  if (hm) {
    const overlap = Math.abs(hm.wx - a.wx) <= XIUXIAN_HALF_X + 26
      && Math.abs(hm.wz - a.wz) <= XIUXIAN_HALF_Z + 26;
    assertTrue(!overlap, '不与树篱迷宫重叠');
  }
  const dm = computeDesertMesaAnchor(SEED);
  if (dm) {
    const gx = Math.max(0, Math.abs(a.wx - dm.cx) - XIUXIAN_HALF_X);
    const gz = Math.max(0, Math.abs(a.wz - dm.cz) - XIUXIAN_HALF_Z);
    assertTrue(Math.hypot(gx, gz) > MESA_REACH, '不与恶地高山重叠');
  }
  const pl = computePalaceAnchor(SEED);
  if (pl) {
    const overlap = Math.abs(pl.wx - a.wx) <= XIUXIAN_HALF_X + PALACE_HALF_X
      && Math.abs(pl.wz - a.wz) <= XIUXIAN_HALF_Z + PALACE_HALF_Z;
    assertTrue(!overlap, '不与宫殿重叠');
  }
  const ec = computeEndCityAnchor(SEED);
  if (ec) {
    const overlap = Math.abs(ec.wx - a.wx) <= XIUXIAN_HALF_X + 67
      && Math.abs(ec.wz - a.wz) <= XIUXIAN_HALF_Z + 43;
    assertTrue(!overlap, '不与末地城重叠');
  }
});

test('修仙山庄: 瞬移点在占地南缘外 6 格、y=地表+1', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  const p = xiuxianTeleportPoint(SEED);
  assertNotNull(p, '瞬移点必须存在');
  assertTrue(!(p.x - a.wx >= XIUXIAN_LOCAL_MIN_X && p.x - a.wx <= XIUXIAN_LOCAL_MAX_X
    && p.z - a.wz >= XIUXIAN_LOCAL_MIN_Z && p.z - a.wz <= XIUXIAN_LOCAL_MAX_Z), '落点在占地之外');
  assertEqual(p.z, a.wz + XIUXIAN_LOCAL_MAX_Z + XIUXIAN_TELEPORT_GAP, 'z = 南缘 + gap');
  assertEqual(p.y, nativeHeightOf(p.x, p.z, SEED) + 1, 'y = 地表 + 1');
  assertTrue(Math.abs(p.x - a.wx) <= 96, 'x 扫描不超过 96');
});

test('修仙山庄: 占地跨 region 时每个相交 region 都携带 anchors（layout 携带用）', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  const rx = Math.floor(a.wx / REGION_SIZE), rz = Math.floor(a.wz / REGION_SIZE);
  assertTrue(xiuxianOverlapsRegion(a, rx, rz), '锚点所在 region 必须相交');
  assertEqual(xiuxianOverlapsRegion(a, rx + 9, rz + 9), false, '远处 region 不相交');
  assertEqual(xiuxianOverlapsRegion(null, rx, rz), false, 'null 锚点恒 false');
});

test('修仙山庄: 循环地标压制（含廉价距离门 + 圆↔矩形相交）', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  const rx = Math.floor(a.wx / REGION_SIZE), rz = Math.floor(a.wz / REGION_SIZE);
  const s = xiuxianSuppressedLandmarks(a, rx, rz, SEED);
  assertEqual(typeof s.pyramid, 'boolean');
  assertEqual(typeof s.frozenMountain, 'boolean');
  assertEqual(typeof s.plainLand, 'boolean');
  assertEqual(typeof s.island, 'boolean');
  assertEqual(typeof s.snowLand, 'boolean');
  assertEqual(typeof s.giantPyramid, 'boolean');
  // 远 region → 廉价距离门直接返回全 false
  const far = xiuxianSuppressedLandmarks(a, rx + 30, rz + 30, SEED);
  assertEqual(far.pyramid || far.frozenMountain || far.giantPyramid, false, '远 region 全 false（距离门）');
  assertEqual(xiuxianSuppressedLandmarks(null, rx, rz, SEED).pyramid, false, 'null 锚点全 false');
});

test('修仙山庄: snowLandSuppressedByXiuxian + filterSkyIslandsForXiuxian', () => {
  clearXiuxianCache();
  const a = computeXiuxianAnchor(SEED);
  // 远处 region 不被压
  assertEqual(snowLandSuppressedByXiuxian(Math.floor(a.wx / REGION_SIZE) + 20, Math.floor(a.wz / REGION_SIZE) + 20, SEED), false);
  // 空岛：在山庄上方放一座假空岛 → 必须被剔除；远处的不动
  const hit = Int32Array.from([Math.floor(a.wx / 16), Math.floor(a.wz / 16), a.topY - 10, 10, 20]);
  const miss = Int32Array.from([Math.floor(a.wx / 16) + 200, Math.floor(a.wz / 16) + 200, a.topY - 10, 10, 20]);
  const islands = new Int32Array(hit.length + miss.length);
  islands.set(hit, 0); islands.set(miss, hit.length);
  const out = filterSkyIslandsForXiuxian(islands, a);
  assertEqual(out.length, miss.length, '山庄上方空岛被剔除、远处保留');
  assertEqual(filterSkyIslandsForXiuxian(islands, null), islands, 'null 锚点原样返回');
});
