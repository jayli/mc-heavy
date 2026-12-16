// src/tests/test-palace-gen.js — 宫殿落点 / 地形 / 瞬移（方案 2）
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import {
  computePalaceAnchor, clearPalaceCache, palaceOverlapsRegion, palaceTeleportPoint,
  PALACE_FLAT_TARGET, PALACE_TELEPORT_GAP,
} from '../gen/structures/palace.js';
import {
  palaceGeometry, notePalaceData, fillPalacePiers, inPalaceFootprint, inPalaceVegZone,
  palaceSurfaceYAt,
} from '../gen/structures/palace-terrain.js';
import {
  PALACE_VARIANTS, PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X, PALACE_LOCAL_MIN_Z,
  PALACE_LOCAL_MAX_Z, PALACE_HALF_X, PALACE_HALF_Z, PALACE_FLOOR_ROW, PALACE_VEG_BAND,
} from '../gen/structures/palace-data.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';
import { loadStructure, STRUCTURE_FILES, rasterizeStructure } from '../gen/structures/structure-json.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { getBiome } from '../gen/noise.js';
import { SEA_Y, blockIndex } from '../voxel/constants.js';
import { computeHedgeMazeAnchor } from '../gen/structures/hedge-maze.js';
import { computeDesertMesaAnchor, MESA_REACH } from '../gen/structures/desert-mesa.js';
import { computeEndCityAnchor } from '../gen/structures/end-city.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';

const SEED = 12345;

test('宫殿: 锚点确定性（clear 后重算一致）', () => {
  clearPalaceCache();
  const a = computePalaceAnchor(SEED);
  clearPalaceCache();
  const b = computePalaceAnchor(SEED);
  assertNotNull(a, 'seed 12345 必须有宫殿锚点');
  assertEqual(a.wx, b.wx);
  assertEqual(a.wz, b.wz);
  assertEqual(a.floorY, b.floorY);
});

test('宫殿: 14 个 seed 全部有解，且 floorY/topY 关系正确', () => {
  const seeds = [12345, 1, 31337, 6409090, 5, 88888, 123, 99999, 2026, 777, 42, 31415, 271828, 161803];
  let solved = 0;
  for (const seed of seeds) {
    clearPalaceCache();
    const a = computePalaceAnchor(seed);
    if (a) {
      solved++;
      assertEqual(a.topY, a.floorY + 16, `seed ${seed} topY = floorY + 16`);
      assertTrue(a.span <= PALACE_FLAT_TARGET, `seed ${seed} span=${a.span} ≤ ${PALACE_FLAT_TARGET}`);
      assertEqual(a.bandIndex, 0, `seed ${seed} 优先第一沙漠带`);
    }
  }
  assertEqual(solved, seeds.length, '14/14 有解');
});

test('宫殿: 占地全 DESERT 且干燥（逐格校验锚点）', () => {
  clearPalaceCache();
  const a = computePalaceAnchor(SEED);
  let bad = 0;
  for (let dz = PALACE_LOCAL_MIN_Z; dz <= PALACE_LOCAL_MAX_Z; dz++) {
    for (let dx = PALACE_LOCAL_MIN_X; dx <= PALACE_LOCAL_MAX_X; dx++) {
      const x = a.wx + dx, z = a.wz + dz;
      if (getBiome(x, z, SEED) !== 'DESERT' || nativeHeightOf(x, z, SEED) <= SEA_Y) bad++;
    }
  }
  assertEqual(bad, 0, '占地内非沙漠/湿格数必须 0');
});

test('宫殿: 避让 City / 树篱迷宫 / 恶地高山 / 末地城（seed 12345）', () => {
  clearPalaceCache();
  const a = computePalaceAnchor(SEED);
  const city = getCityBoundsForSeed(SEED);
  assertTrue(a.wz + PALACE_LOCAL_MAX_Z < city.minZ - 32, '占地南缘在 City 北界外 >32');
  const hm = computeHedgeMazeAnchor(SEED);
  if (hm) {
    const overlap = Math.abs(hm.wx - a.wx) <= PALACE_HALF_X + 26
      && Math.abs(hm.wz - a.wz) <= PALACE_HALF_Z + 26;
    assertTrue(!overlap, '不与树篱迷宫重叠');
  }
  const dm = computeDesertMesaAnchor(SEED);
  if (dm) {
    const gx = Math.max(0, Math.abs(a.wx - dm.cx) - PALACE_HALF_X);
    const gz = Math.max(0, Math.abs(a.wz - dm.cz) - PALACE_HALF_Z);
    assertTrue(Math.hypot(gx, gz) > MESA_REACH, '不与恶地高山重叠');
  }
  const ec = computeEndCityAnchor(SEED);
  if (ec) {
    const overlap = Math.abs(ec.wx - a.wx) <= PALACE_HALF_X + 67
      && Math.abs(ec.wz - a.wz) <= PALACE_HALF_Z + 43;
    assertTrue(!overlap, '不与末地城重叠');
  }
});

test('宫殿: 瞬移点在占地南缘外 6 格、y=地表+1', () => {
  clearPalaceCache();
  const a = computePalaceAnchor(SEED);
  const p = palaceTeleportPoint(SEED);
  assertNotNull(p, '瞬移点必须存在');
  assertTrue(!inPalaceFootprint(p.x, p.z, [a]), '落点在占地之外');
  assertEqual(p.z, a.wz + PALACE_LOCAL_MAX_Z + PALACE_TELEPORT_GAP, 'z = 南缘 + gap');
  assertEqual(p.y, palaceSurfaceYAt(p.x, p.z, SEED) + 1, 'y = 地表 + 1');
  assertTrue(Math.abs(p.x - a.wx) <= 96, 'x 扫描不超过 96');
});

test('宫殿: 占地跨 region 时每个相交 region 都携带 palace 锚点', () => {
  clearPalaceCache();
  const a = computePalaceAnchor(SEED);
  const rx = Math.floor(a.wx / 400), rz = Math.floor(a.wz / 400);
  const l = computeRegionLayout(rx, rz, SEED);
  assertTrue(!!l.palace, '锚点所在 region 必须携带 palace');
  assertEqual(l.palace.wx, a.wx);
  assertEqual(l.palace.floorY, a.floorY);
  const far = computeRegionLayout(rx + 5, rz + 5, SEED);
  assertEqual(far.palace, null, '远处 region 的 layout.palace 必须为 null');
  assertEqual(palaceOverlapsRegion(null, rx, rz), false);
});

test('宫殿: rasterize + piers 逐格保真（地台在 floorY 上，石墩补到自然地表）', async () => {
  clearPalaceCache();
  const a = computePalaceAnchor(SEED);
  const data = await loadStructure('palace');
  assertEqual(STRUCTURE_FILES.palace, 'palace.json');
  assertEqual([...PALACE_VARIANTS].join(','), 'palace');
  notePalaceData(data);
  const geo = palaceGeometry(data);
  assertTrue(geo.colMinNy.size > 0);
  assertTrue(palaceGeometry(data) === geo, '按产物对象缓存（红线 1：派生数据不立第二份）');
  // 中心列的光栅化校验（用真实 makeColumnSetter 写入真实 column 后逐格读回）
  const { makeColumnSetter } = await import('../gen/structures/landmarks.js');
  const col = new ChunkColumn(Math.floor(a.wx / 16), Math.floor(a.wz / 16));
  const reg = await buildDefaultRegistry();
  const setBlock = makeColumnSetter(col, reg);
  rasterizeStructure('palace', a.wx, a.floorY - (PALACE_FLOOR_ROW - 1), a.wz,
    setBlock, col, reg, SEED, false);
  // 读回：找一个落在本 column 内、产物 ny=1 的格，断言其世界 y = floorY 且方块名与产物一致
  let checked = 0;
  for (const b of data.blocks) {
    if (b.y !== 1) continue;
    const wx = a.wx + b.x, wz = a.wz + b.z;
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const got = col.blocks[blockIndex(lx, a.floorY, lz)];
    assertEqual(got, reg.idOf(b.type), `地台 (${wx},${a.floorY},${wz}) 方块`);
    checked++;
    if (checked >= 8) break;
  }
  assertTrue(checked > 0, '本 column 内必须至少有一个地台层方块可验证');
  // piers 不抛错且在 NaN 锚点/空产物下安全
  fillPalacePiers(col, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);
  fillPalacePiers(col, { wx: 0, wz: 0, floorY: NaN }, SEED, reg, data);
  fillPalacePiers(col, null, SEED, reg, data);
  fillPalacePiers(col, { wx: 0, wz: 0, floorY: 10 }, SEED, reg, { blocks: [] });
  // 石墩：找一个落在本 column 内、最低 ny=1 且自然地表低于 baseY-1 的列，
  // 断言 baseY-1 处被补成 sand（除非已被产物占用）
  let pierChecked = 0;
  const sandId = reg.idOf('sand');
  for (const [ck, minNy] of geo.colMinNy) {
    if (minNy !== 1) continue;
    const [px, pz] = ck.split(',').map(Number);
    const wx = a.wx + px, wz = a.wz + pz;
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const h = nativeHeightOf(wx, wz, SEED);
    const baseWy = a.floorY + (minNy - PALACE_FLOOR_ROW);
    if (baseWy - 1 > h) {
      const idx = blockIndex(lx, baseWy - 1, lz);
      assertEqual(col.blocks[idx], sandId, `石墩 (${wx},${baseWy - 1},${wz}) 应为 sand`);
      pierChecked++;
      if (pierChecked >= 4) break;
    }
  }
  assertTrue(pierChecked > 0, '至少有一列需要补石墩（floorY = maxH+1 也会让低列需要补）');
});

test('宫殿: 植被管理区（占地 + 8）与面积判据', () => {
  const a = { wx: 100, wz: 200 };
  assertTrue(inPalaceVegZone(100, 200, [a]), '中心在管理区内');
  assertTrue(inPalaceVegZone(100 + PALACE_LOCAL_MAX_X + PALACE_VEG_BAND, 200, [a]), '管理区边界内');
  assertTrue(!inPalaceVegZone(100 + PALACE_LOCAL_MAX_X + PALACE_VEG_BAND + 1, 200, [a]), '管理区外');
  assertEqual(inPalaceVegZone(100, 200, null), false, 'null anchors 安全返回 false');
  assertEqual(inPalaceVegZone(100, 200, [null]), false, '[null] 安全返回 false');
  assertTrue(inPalaceFootprint(100, 200, [a]));
  assertTrue(inPalaceFootprint(100 + PALACE_LOCAL_MAX_X, 200 + PALACE_LOCAL_MAX_Z, [a]));
  assertTrue(!inPalaceFootprint(100 + PALACE_LOCAL_MAX_X + 1, 200, [a]));
});
