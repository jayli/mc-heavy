// src/tests/test-end-city-gen.js — 末地城落点 / 地形 / 石墩 / 区域携带 / 瞬移
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import {
  computeEndCityAnchor, clearEndCityCache, endCityOverlapsRegion,
  filterSkyIslandsForEndCity, endCityTeleportPoint, END_CITY_MAX_FLOOR_Y,
  END_CITY_TELEPORT_GAP,
} from '../gen/structures/end-city.js';
import {
  END_CITY_FLOOR_ROW, END_CITY_HEIGHT, END_CITY_TOP_DY,
  END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z,
  END_CITY_VARIANTS, END_CITY_SKIRT_BAND,
} from '../gen/structures/end-city-data.js';
import {
  endCityGeometry, endCityPlatformCols, endCitySkirtField, clearEndCitySkirtCache,
  fillEndCityPiers, fillEndCitySkirt, inEndCityFootprint, inEndCityTerraform,
  inEndCityVegZone, endCityBlocksAt, endCityLayerCols,
} from '../gen/structures/end-city-terrain.js';
import {
  writeSingleCloudLayer, writeCloudClusters, SINGLE_CLOUD_Y, CLOUD_CLUSTER_Y,
} from '../gen/structures/sky-structures.js';
import { computeHedgeMazeAnchor } from '../gen/structures/hedge-maze.js';
import { computeDesertMesaAnchor, MESA_REACH } from '../gen/structures/desert-mesa.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { getBiome, noise } from '../gen/noise.js';
import { generateHeight } from '../gen/terrain.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { SEA_Y, blockIndex, WORLD_MAX_Y, WORLD_MIN_Y } from '../voxel/constants.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { createRegistry } from '../voxel/block-registry.js';
import { loadStructure, rasterizeStructure } from '../gen/structures/structure-json.js';
import { makeColumnSetter } from '../gen/structures/landmarks.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';

const SEED = 12345;

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

test('末地城落点: 城北第二块沙漠带、有解、高度不超世界顶', () => {
  for (const seed of [SEED, 1, 5, 7, 42, 1337]) {
    clearEndCityCache();
    const a = computeEndCityAnchor(seed);
    assertTrue(!!a, `seed ${seed} 必须有末地城`);
    assertEqual(a.bandIndex, 1, `seed ${seed} 应落在城北第二沙漠带`);
    assertTrue(a.span <= 8, `seed ${seed} span=${a.span} 应 ≤ 8`);
    assertEqual(a.floorY, a.maxH + 1, 'floorY = 占地内自然最高 + 1');
    assertEqual(a.topY, a.floorY + END_CITY_TOP_DY, 'topY = floorY + 77');
    assertTrue(a.floorY <= END_CITY_MAX_FLOOR_Y, `floorY=${a.floorY} ≤ ${END_CITY_MAX_FLOOR_Y}`);
    assertTrue(a.topY < WORLD_MAX_Y, `topY=${a.topY} 必须 < ${WORLD_MAX_Y}`);
    const city = getCityBoundsForSeed(seed);
    assertTrue(a.wz + END_CITY_LOCAL_MAX_Z < city.minZ - 32, '必须在 City 北界之外（含 32 净空）');
  }
});

test('末地城落点: 124×87 占地逐格全 DESERT + 干燥 + 高度合规（seed 12345 全检）', () => {
  clearEndCityCache();
  const a = computeEndCityAnchor(SEED);
  assertTrue(!!a);
  let minH = Infinity, maxH = -Infinity;
  for (let dz = END_CITY_LOCAL_MIN_Z; dz <= END_CITY_LOCAL_MAX_Z; dz++) {
    for (let dx = END_CITY_LOCAL_MIN_X; dx <= END_CITY_LOCAL_MAX_X; dx++) {
      const x = a.wx + dx, z = a.wz + dz;
      assertEqual(getBiome(x, z, SEED), 'DESERT', `(${x},${z}) 必须 DESERT`);
      assertTrue(generateHeight(x, z, SEED) > SEA_Y, `(${x},${z}) 必须干燥`);
      const h = nativeHeightOf(x, z, SEED);
      assertTrue(h > SEA_Y && h <= a.floorY - 1, `(${x},${z}) h=${h} 越界`);
      if (h < minH) minH = h; if (h > maxH) maxH = h;
    }
  }
  assertEqual(minH, a.minH);
  assertEqual(maxH, a.maxH);
  assertEqual(a.floorY, maxH + 1);
});

test('末地城落点: 确定性（清缓存重算逐位一致）', () => {
  clearEndCityCache();
  const a = computeEndCityAnchor(SEED);
  clearEndCityCache();
  const b = computeEndCityAnchor(SEED);
  assertDeepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
});

test('末地城落点: 不重叠恶地高山 / 树篱迷宫（与既有首带地标错开）', () => {
  clearEndCityCache();
  const a = computeEndCityAnchor(SEED);
  const hm = computeHedgeMazeAnchor(SEED);
  const dm = computeDesertMesaAnchor(SEED);
  if (hm) {
    const overlap = Math.abs(a.wx - hm.wx) <= 67 + 26 && Math.abs(a.wz - hm.wz) <= 43 + 26;
    assertTrue(!overlap, '不得与树篱迷宫重叠');
  }
  if (dm) {
    const gx = Math.max(0, Math.abs(a.wx - dm.cx) - 67);
    const gz = Math.max(0, Math.abs(a.wz - dm.cz) - 43);
    assertTrue(Math.hypot(gx, gz) > MESA_REACH, '不得与恶地高山重叠');
  }
  assertTrue(a.wz < (hm ? hm.wz : 0) - 100 || Math.abs(a.wz - (hm ? hm.wz : 0)) > 100,
    '应在城北更远处（第二带）');
});

test('末地城: 占地 / 地形整形区 / 植被管理区判据（裙边 20 + 树冠 8）', () => {
  const a = { wx: 100, wz: 200 };
  assertTrue(inEndCityFootprint(100, 200, [a]));
  assertTrue(inEndCityFootprint(100 + END_CITY_LOCAL_MAX_X, 200 + END_CITY_LOCAL_MAX_Z, [a]));
  assertTrue(!inEndCityFootprint(100 + END_CITY_LOCAL_MAX_X + 1, 200, [a]));
  // 地形整形区 = 占地 + 裙边带（20）
  assertTrue(inEndCityTerraform(100 + END_CITY_LOCAL_MAX_X + END_CITY_SKIRT_BAND, 200, [a]));
  assertTrue(!inEndCityTerraform(100 + END_CITY_LOCAL_MAX_X + END_CITY_SKIRT_BAND + 1, 200, [a]));
  // 植被管理区 = 占地 + 裙边带 + 8 格树冠外延
  const vegX = END_CITY_LOCAL_MAX_X + END_CITY_SKIRT_BAND + 8;
  assertTrue(inEndCityVegZone(100 + vegX, 200, [a]));
  assertTrue(!inEndCityVegZone(100 + vegX + 1, 200, [a]));
});

test('末地城: region 裁剪 + layout 携带', () => {
  clearEndCityCache();
  const a = computeEndCityAnchor(SEED);
  const rx = Math.floor(a.wx / 400), rz = Math.floor(a.wz / 400);
  assertTrue(endCityOverlapsRegion(a, rx, rz), '锚点所在 region 必须携带');
  assertTrue(!endCityOverlapsRegion(a, rx + 5, rz + 5), '远处 region 不得携带');
  assertEqual(endCityOverlapsRegion(null, 0, 0), false);
  const l = computeRegionLayout(rx, rz, SEED);
  assertTrue(!!l.endCity, 'layout 必须携带 endCity');
  assertEqual(l.endCity.wx, a.wx);
  assertEqual(l.endCity.wz, a.wz);
  assertEqual(l.endCity.floorY, a.floorY);
  const far = computeRegionLayout(rx + 5, rz + 5, SEED);
  assertEqual(far.endCity, null, '远处 region 的 layout.endCity 必须为 null');
});

test('末地城: 空岛逐岛剔除（只剔水平相交且底部 ≤ topY）', () => {
  const anchor = { wx: 1000, wz: 1000, topY: 85 };
  const inCx = Math.floor(1000 / 16), inCz = Math.floor(1000 / 16);
  const farCx = Math.floor(5000 / 16), farCz = Math.floor(5000 / 16);
  const arr = Int32Array.from([
    inCx, inCz, 70, 5, 5,          // 相撞 → 剔
    farCx, farCz, 70, 5, 5,        // 远 → 留
    inCx + 1, inCz, 90, 5, 5,      // 在占地上方但 bottomY > topY → 留
  ]);
  const out = filterSkyIslandsForEndCity(arr, anchor);
  assertEqual(out.length, 10, '3 个岛剩 2 个');
  assertEqual(out[0], farCx, '远处岛保留');
  assertEqual(out[5], inCx + 1, '高空岛保留');
  assertTrue(filterSkyIslandsForEndCity(arr, null) === arr, 'null anchor 原样返回');
});

test('末地城: 瞬移落点在占地南缘外、自然地表 + 1', () => {
  clearEndCityCache();
  const a = computeEndCityAnchor(SEED);
  const p = endCityTeleportPoint(SEED);
  assertTrue(!!p, '必须有瞬移落点');
  assertEqual(p.z, a.wz + END_CITY_LOCAL_MAX_Z + END_CITY_TELEPORT_GAP,
    'z = 南缘外 END_CITY_TELEPORT_GAP 格');
  assertTrue(END_CITY_TELEPORT_GAP > END_CITY_SKIRT_BAND,
    '☠️ 瞬移落点必须在裙边带之外（否则主线程算不准 y，会埋进台阶）');
  assertTrue(Math.abs(p.x - a.wx) <= 96, 'x 在中线 ±96 内扫描');
  assertEqual(p.y, nativeHeightOf(p.x, p.z, SEED) + 1, 'y = 自然地表 + 1');
  assertEqual(getBiome(p.x, p.z, SEED), 'DESERT', '落点是沙漠');
  assertTrue(!inEndCityFootprint(p.x, p.z, [a]), '落点在占地之外');
});

test('末地城: 光栅化 + 石墩托底（含浮空船不补柱）', async () => {
  clearEndCityCache();
  const a = computeEndCityAnchor(SEED);
  const reg = makeRegistry();
  const data = await loadStructure('endCity');
  const geo = endCityGeometry(data);

  // 找一个平台层列（minNy = FLOOR_ROW 且自然高 < floorY-1，需要沙墩）
  let pierCol = null;
  for (const [ck, lo] of geo.colMinNy) {
    if (lo !== END_CITY_FLOOR_ROW) continue;
    const [px, pz] = ck.split(',').map(Number);
    const wx = a.wx + px, wz = a.wz + pz;
    if (nativeHeightOf(wx, wz, SEED) < a.floorY - 1) { pierCol = { px, pz, wx, wz }; break; }
  }
  assertTrue(!!pierCol, '必须找到需要补墩的平台列');

  const cx = Math.floor(pierCol.wx / 16), cz = Math.floor(pierCol.wz / 16);
  const col = new ChunkColumn(cx, cz);
  const setBlock = makeColumnSetter(col, reg);
  rasterizeStructure('endCity', a.wx, a.floorY - (END_CITY_FLOOR_ROW - 1), a.wz,
    setBlock, col, reg, SEED, false);
  fillEndCityPiers(col, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);

  const lx = pierCol.wx - cx * 16, lz = pierCol.wz - cz * 16;
  // 平台层必须真的写出结构方块
  const platformId = col.blocks[blockIndex(lx, a.floorY, lz)];
  assertTrue(platformId !== 0, '平台层必须已光栅化');
  // 自然地表与 floorY 之间必须是 sand 石墩
  const h = nativeHeightOf(pierCol.wx, pierCol.wz, SEED);
  const sandId = reg.idOf('sand');
  let sandCount = 0;
  for (let y = h + 1; y < a.floorY; y++) {
    if (col.blocks[blockIndex(lx, y, lz)] === sandId) sandCount++;
  }
  assertTrue(sandCount > 0, '平台与自然地表之间必须由 sand 石墩补齐');

  // 用户通道叠加层（2026-12-16）：在真实光栅化路径里逐格落到本地坐标
  const pny = (ny) => a.floorY + ny - END_CITY_FLOOR_ROW;
  const towerEndWx = a.wx + 36, towerEndWz = a.wz + 3;
  const tcx = Math.floor(towerEndWx / 16), tcz = Math.floor(towerEndWz / 16);
  const tcol = new ChunkColumn(tcx, tcz);
  rasterizeStructure('endCity', a.wx, a.floorY - (END_CITY_FLOOR_ROW - 1), a.wz,
    makeColumnSetter(tcol, reg), tcol, reg, SEED, false);
  assertEqual(tcol.blocks[blockIndex(towerEndWx - tcx * 16, pny(56), towerEndWz - tcz * 16)],
    reg.idOf('purpur_block'), '通道塔楼端（本地 36,56,3）必须是紫珀块');
  const shipEndWx = a.wx + 53, shipEndWz = a.wz + 4;
  const scx2 = Math.floor(shipEndWx / 16), scz2 = Math.floor(shipEndWz / 16);
  const scol2 = new ChunkColumn(scx2, scz2);
  rasterizeStructure('endCity', a.wx, a.floorY - (END_CITY_FLOOR_ROW - 1), a.wz,
    makeColumnSetter(scol2, reg), scol2, reg, SEED, false);
  assertEqual(scol2.blocks[blockIndex(shipEndWx - scx2 * 16, pny(62), shipEndWz - scz2 * 16)],
    reg.idOf('white_terracotta'), '通道船端（本地 53,62,4）必须是白色陶土');

  // 浮空船列（minNy > FLOOR_ROW）：在空列上补墩必须一格不写
  let shipCol = null;
  for (const [ck, lo] of geo.colMinNy) {
    if (lo > END_CITY_FLOOR_ROW) { shipCol = ck.split(',').map(Number); break; }
  }
  assertTrue(!!shipCol, '必须存在浮空船列');
  const swx = a.wx + shipCol[0], swz = a.wz + shipCol[1];
  const scx = Math.floor(swx / 16), scz = Math.floor(swz / 16);
  const scol = new ChunkColumn(scx, scz);
  fillEndCityPiers(scol, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);
  let written = 0;
  for (let i = 0; i < scol.blocks.length; i++) if (scol.blocks[i] !== 0) written++;
  assertEqual(written, 0, '☠️ 浮空船列不得补石墩（否则灌出沙柱）');
});

test('末地城: DATA 常量与变体名自洽', () => {
  assertEqual(END_CITY_HEIGHT - END_CITY_FLOOR_ROW, END_CITY_TOP_DY);
  assertEqual([...END_CITY_VARIANTS].join(','), 'endCity');
});

// ==================== 边缘随机台阶裙边（2026-12-16 用户追加）====================

test('末地城台阶: 平台外有随机多级台阶（只抬不削 / 外圈归零 / 噪声抖动）', async () => {
  clearEndCityCache(); clearEndCitySkirtCache();
  const a = computeEndCityAnchor(SEED);
  const data = await loadStructure('endCity');
  const f1 = endCitySkirtField(a, SEED, data);
  assertTrue(endCitySkirtField(a, SEED, data) === f1, '裙边场按 (seed+锚点) 缓存');
  const plat = endCityPlatformCols(data);
  assertTrue(plat.size > 7000, '平台轮廓列集合来自产物 y=FLOOR_ROW 层');

  let raised = 0, sum = 0, edgeRaised = 0;
  const levels = new Set();
  const byDist = new Map();
  const SKIRT_NONE = -32768;
  for (let z = f1.bounds.z0; z <= f1.bounds.z1; z++) {
    for (let x = f1.bounds.x0; x <= f1.bounds.x1; x++) {
      const i = (z - f1.bounds.z0) * f1.W + (x - f1.bounds.x0);
      const top = f1.raiseTop[i];
      if (top === SKIRT_NONE) continue;
      raised++;
      sum = (sum + (x * 7919 + z * 104729 + top * 31)) | 0;
      assertTrue(top > f1.natGrid[i], '只抬不削：台阶顶必须高于自然地面');
      assertTrue(top <= a.floorY - 1, '台阶不得高于平台下面那一层（第一环只降 1 格）');
      levels.add(a.floorY - 1 - top);
      if (f1.dist[i] >= END_CITY_SKIRT_BAND - 1) edgeRaised++;
      const d = f1.dist[i];
      if (!byDist.has(d)) byDist.set(d, new Set());
      byDist.get(d).add(top);
    }
  }
  assertTrue(raised > 1000, `实际抬升 ${raised} 列（应为千级）`);
  assertTrue(levels.size >= 5, `台阶档数 ${levels.size}（应 ≥5 级）`);
  assertEqual(edgeRaised, 0, '☠️ 裙边外缘（band 边界）必须已经汇入自然地面（零抬升）');
  // 噪声抖动：同一距离上的抬升高度不全相同（不是死板的同心环）
  let varied = 0;
  for (const [, set] of byDist) if (set.size >= 2) varied++;
  assertTrue(varied >= 3, `同一距离出现多种高度的环数 ${varied}（应 ≥3，噪声抖动生效）`);

  // 确定性：清缓存重建逐值一致
  clearEndCitySkirtCache();
  const f2 = endCitySkirtField(a, SEED, data);
  let sum2 = 0, raised2 = 0;
  for (let z = f2.bounds.z0; z <= f2.bounds.z1; z++) {
    for (let x = f2.bounds.x0; x <= f2.bounds.x1; x++) {
      const i = (z - f2.bounds.z0) * f2.W + (x - f2.bounds.x0);
      const top = f2.raiseTop[i];
      if (top === SKIRT_NONE) continue;
      raised2++;
      sum2 = (sum2 + (x * 7919 + z * 104729 + top * 31)) | 0;
    }
  }
  assertEqual(raised2, raised, '重建列数一致');
  assertEqual(sum2, sum, '重建逐值一致（确定性）');
});

test('末地城台阶: ☠️ 相邻高差 ≤1（玩家可逐级走上平台）', async () => {
  const data = await loadStructure('endCity');
  const plat = endCityPlatformCols(data);
  const SKIRT_NONE = -32768;
  // seed 5 的裙边外缘碰到沙漠/SWAMP 自然边界（天然崖壁是既有地形，非台阶造成）⇒ 单独看台阶带内。
  for (const seed of [SEED, 1, 7, 42, 1337, 4, 31337]) {
    clearEndCityCache(); clearEndCitySkirtCache();
    const a = computeEndCityAnchor(seed);
    const f = endCitySkirtField(a, seed, data);
    const idx = (px, pz) => (px < f.bounds.x0 || px > f.bounds.x1 || pz < f.bounds.z0 || pz > f.bounds.z1)
      ? -1 : (pz - f.bounds.z0) * f.W + (px - f.bounds.x0);
    const hOf = (px, pz) => {
      if (plat.has(`${px},${pz}`)) return a.floorY;
      const i = idx(px, pz);
      if (i < 0) return null;
      if (f.raiseTop[i] !== SKIRT_NONE) return f.raiseTop[i];
      return f.natGrid[i] === SKIRT_NONE ? null : f.natGrid[i];
    };
    let bad = 0;
    for (let z = f.bounds.z0; z <= f.bounds.z1; z++) {
      for (let x = f.bounds.x0; x <= f.bounds.x1; x++) {
        const h = hOf(x, z);
        if (h === null) continue;
        for (const [dx, dz] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
          const nh = hOf(x + dx, z + dz);
          if (nh === null) continue;
          if (Math.abs(h - nh) > 1) bad++;
        }
      }
    }
    assertEqual(bad, 0, `seed ${seed}: 台阶与相邻列（含平台边）高差不得 >1`);
  }
});

test('末地城台阶: 真实填充只抬不削、不覆盖已有方块、与石墩衔接', async () => {
  clearEndCityCache(); clearEndCitySkirtCache();
  const a = computeEndCityAnchor(SEED);
  const reg = makeRegistry();
  const data = await loadStructure('endCity');
  const f = endCitySkirtField(a, SEED, data);
  const SKIRT_NONE = -32768;
  // 找一个有抬升的格子
  let cell = null;
  for (let i = 0; i < f.raiseTop.length; i++) {
    if (f.raiseTop[i] === SKIRT_NONE) continue;
    if (f.natGrid[i] + 2 <= f.raiseTop[i]) {
      cell = {
        px: f.bounds.x0 + (i % f.W), pz: f.bounds.z0 + Math.floor(i / f.W),
        top: f.raiseTop[i], nat: f.natGrid[i],
      };
      break;
    }
  }
  assertTrue(!!cell, '至少应找到一格高差 ≥2 的抬升列');
  const wx = a.wx + cell.px, wz = a.wz + cell.pz;
  const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
  const col = new ChunkColumn(cx, cz);
  const lx = wx - cx * 16, lz = wz - cz * 16;
  const sandId = reg.idOf('sand');
  const stoneId = reg.idOf('stone');
  // 自然地表写 sand，再在 nat+1 放一块 stone（模拟撒布/既有方块：不得被覆盖）
  col.blocks[blockIndex(lx, cell.nat, lz)] = sandId;
  col.blocks[blockIndex(lx, cell.nat + 1, lz)] = stoneId;
  fillEndCitySkirt(col, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);
  assertEqual(col.blocks[blockIndex(lx, cell.nat + 1, lz)], stoneId, '已有方块不得被沙台阶覆盖');
  assertEqual(col.blocks[blockIndex(lx, cell.top, lz)], sandId, '抬升顶面必须是 sand');
  // 自然地表以下不受影响（只抬不削）：nat 格仍是原方块
  assertEqual(col.blocks[blockIndex(lx, cell.nat, lz)], sandId, '自然地表格不被改动');
  // 未被抬升的格子一格不写
  let flat = null;
  for (let i = 0; i < f.raiseTop.length; i++) {
    if (f.raiseTop[i] === SKIRT_NONE && f.natGrid[i] !== SKIRT_NONE) {
      flat = { px: f.bounds.x0 + (i % f.W), pz: f.bounds.z0 + Math.floor(i / f.W), nat: f.natGrid[i] };
      break;
    }
  }
  assertTrue(!!flat, '应存在无需抬升的格子');
  const fx = a.wx + flat.px, fz = a.wz + flat.pz;
  const fcx = Math.floor(fx / 16), fcz = Math.floor(fz / 16);
  const flx = fx - fcx * 16, flz = fz - fcz * 16;
  const fcol = new ChunkColumn(fcx, fcz);
  fillEndCitySkirt(fcol, { wx: a.wx, wz: a.wz, floorY: a.floorY }, SEED, reg, data);
  let writtenHere = 0;
  for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y++) if (fcol.blocks[blockIndex(flx, y, flz)] !== 0) writtenHere++;
  assertEqual(writtenHere, 0, '未被抬升的列不得写入任何方块');
});

test('末地城台阶: 瞬移落点在裙边带之外（不被台阶埋住）', async () => {
  clearEndCityCache(); clearEndCitySkirtCache();
  const a = computeEndCityAnchor(SEED);
  const data = await loadStructure('endCity');
  const f = endCitySkirtField(a, SEED, data);
  const p = endCityTeleportPoint(SEED);
  assertTrue(!!p);
  assertTrue(!f.isRaised(p.x - a.wx, p.z - a.wz), '☠️ 瞬移落点不得落在被台阶抬升的格上');
  assertTrue(!inEndCityTerraform(p.x, p.z, [a]), '瞬移落点在地形整形区之外');
  assertEqual(p.y, nativeHeightOf(p.x, p.z, SEED) + 1);
});

// ==================== 云让路（按实体格逐层，2026-12-16 修缺口）====================

test('末地城云让路: ☠️ 只剔实体所在格，不再把整块占地云挖出矩形缺口（seed 3970626）', async () => {
  const seed = 3970626; // 用户报告：坐标 (154, 2, −1116) 面朝北看到末城上方天空大缺口
  clearEndCityCache();
  const a = computeEndCityAnchor(seed);
  assertTrue(!!a, 'seed 3970626 必须有末地城');
  const data = await loadStructure('endCity');
  const reg = makeRegistry();

  // 层列缓存同一引用（派生数据不重复建）
  const lc1 = endCityLayerCols(data, 59);
  const lc2 = endCityLayerCols(data, 59);
  assertTrue(lc1 === lc2, '层列集合按 (data, ny) 缓存');
  assertTrue(lc1.size > 0, 'y=55（ny=59）层必须有末地城实体列');

  // 找两格：y=55 有噪声云但无实体（应保留）/ y=55 有噪声云且有实体（应让路）
  let emptyCloud = null, solidCloud = null;
  for (let lz = END_CITY_LOCAL_MIN_Z; lz <= END_CITY_LOCAL_MAX_Z && (!emptyCloud || !solidCloud); lz++) {
    for (let lx = END_CITY_LOCAL_MIN_X; lx <= END_CITY_LOCAL_MAX_X; lx++) {
      const wx = a.wx + lx, wz = a.wz + lz;
      if (!(noise(wx, wz, seed, 0.03) > 1.2)) continue;
      const solid = endCityBlocksAt(wx, wz, 55, [a], data);
      if (solid && !solidCloud) solidCloud = { wx, wz };
      if (!solid && !emptyCloud) emptyCloud = { wx, wz };
      if (emptyCloud && solidCloud) break;
    }
  }
  assertTrue(!!emptyCloud && !!solidCloud, '必须同时存在噪声云空列与实体列（否则无判别力）');
  assertTrue(endCityBlocksAt(solidCloud.wx, solidCloud.wz, 55, [a], data), 'y=55 实体格返回 true');
  assertTrue(!endCityBlocksAt(emptyCloud.wx, emptyCloud.wz, 55, [a], data), 'y=55 无实体格返回 false');

  // 空地噪声列：新口径写 cloud（修复前整矩形口径会挖掉）
  const cx = Math.floor(emptyCloud.wx / 16), cz = Math.floor(emptyCloud.wz / 16);
  const lx = emptyCloud.wx - cx * 16, lz = emptyCloud.wz - cz * 16;
  const colNew = new ChunkColumn(cx, cz);
  writeSingleCloudLayer(colNew, seed, reg, (x, z, y) => endCityBlocksAt(x, z, y, [a], data));
  assertEqual(colNew.blocks[blockIndex(lx, SINGLE_CLOUD_Y, lz)], reg.idOf('cloud'),
    '空地噪声云必须保留（按实体格让路）');
  const colOld = new ChunkColumn(cx, cz);
  writeSingleCloudLayer(colOld, seed, reg, (x, z) => inEndCityFootprint(x, z, [a]));
  assertEqual(colOld.blocks[blockIndex(lx, SINGLE_CLOUD_Y, lz)], 0,
    '旧整矩形口径会挖掉这格（对照）');

  // 实体列：新口径不写云（不得覆盖末地城方块）
  const scx = Math.floor(solidCloud.wx / 16), scz = Math.floor(solidCloud.wz / 16);
  const scol = new ChunkColumn(scx, scz);
  writeSingleCloudLayer(scol, seed, reg, (x, z, y) => endCityBlocksAt(x, z, y, [a], data));
  assertEqual(scol.blocks[blockIndex(solidCloud.wx - scx * 16, SINGLE_CLOUD_Y, solidCloud.wz - scz * 16)], 0,
    '☠️ 与末地城实体重合的云格必须跳过（否则云覆盖建筑）');

  // 全占地统计：y=55 噪声云 3198 − 实体 51 = 3147 格保留（修复前 0）
  let clouds = 0;
  const cx0 = Math.floor((a.wx + END_CITY_LOCAL_MIN_X) / 16), cx1 = Math.floor((a.wx + END_CITY_LOCAL_MAX_X) / 16);
  const cz0 = Math.floor((a.wz + END_CITY_LOCAL_MIN_Z) / 16), cz1 = Math.floor((a.wz + END_CITY_LOCAL_MAX_Z) / 16);
  for (let ccx = cx0; ccx <= cx1; ccx++) {
    for (let ccz = cz0; ccz <= cz1; ccz++) {
      const col = new ChunkColumn(ccx, ccz);
      writeSingleCloudLayer(col, seed, reg, (x, z, y) => endCityBlocksAt(x, z, y, [a], data));
      for (let k = 0; k < 256; k++) {
        const qlx = k % 16, qlz = (k - qlx) / 16;
        const wx = ccx * 16 + qlx, wz = ccz * 16 + qlz;
        if (wx < a.wx + END_CITY_LOCAL_MIN_X || wx > a.wx + END_CITY_LOCAL_MAX_X) continue;
        if (wz < a.wz + END_CITY_LOCAL_MIN_Z || wz > a.wz + END_CITY_LOCAL_MAX_Z) continue;
        if (col.blocks[blockIndex(qlx, SINGLE_CLOUD_Y, qlz)]) clouds++;
      }
    }
  }
  assertEqual(clouds, 3147, '修复后占地内 y=55 云 3147 格（3198 噪声云 − 51 实体格；修复前 0）');

  // 云簇（y=35）也必须把高度传给 skipAt
  const seenY = new Set();
  const sky = [{ skyIslands: new Int32Array(0), cloudClusters: Int32Array.from([0, 0, emptyCloud.wx, emptyCloud.wz, 30]) }];
  const ccol = new ChunkColumn(cx, cz);
  writeCloudClusters(ccol, sky, seed, reg, (x, z, y) => { seenY.add(y); return false; });
  assertTrue(seenY.has(CLOUD_CLUSTER_Y), 'writeCloudClusters 必须把云层高度（y=35）传给 skipAt');
});
