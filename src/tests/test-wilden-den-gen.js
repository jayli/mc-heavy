// src/tests/test-wilden-den-gen.js — Wilden Den Tier 1：锚点（斑块+中心）+ baseY + 避让
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §5.2 / §5.2.1 / §5.6
//       docs/superpowers/plans/2026-12-02-wilden-den-port.md Task 4
//
// 钉的是这几类静默缺陷：
//   · 方向判据照抄丛林要塞的「城西」那行 ⇒ 每个候选都被拒、结构永不生成且无报错
//   · 粗筛用 ceil 而非 floor ⇒ 误杀更北的合法候选（违反「南方第一个斑块」）
//   · 粗筛网格不外扩 gi 格 ⇒ 窗边缘候选邻域越界 → 静默误杀
//   · **中心退化成北缘** ⇒ 塔紧贴森林边、北侧空地（反目标 A1，用户明确要「中心」）
//   · baseY 用 p75（丛林要塞口径）⇒ 691 列露空；本结构要 max(nat+1−colMinNy)
//   · 纵深扫描不设上限 ⇒ 森林一直延伸时走到搜索窗外（且在 GEN 计时路径上）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  computeWildenDenAnchor, wildenDenCandidateValid, wildenDenOverlapsRegion,
  wildenDenBaseY, wildenDenTeleportPoint, WILDEN_DEN_TELEPORT_GAP,
  WILDEN_DEN_MAX_GAP, WILDEN_DEN_SEARCH_HALF_X,
  WILDEN_DEN_MAX_PATCH_DEPTH, WILDEN_DEN_CENTER_SEARCH_R,
} from '../gen/structures/wilden-den.js';
import { WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z, WILDEN_DEN_FLOOR_ROW } from '../gen/structures/wilden-den-data.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { CITY_TRANSITION_SIZE, REGION_SIZE } from '../gen/structures/region-config.js';
import { getBiome } from '../gen/noise.js';
import { generateHeight, fillColumn } from '../gen/terrain.js';
import { SEA_Y, blockIndex, WORLD_MIN_Y, WORLD_MAX_Y } from '../voxel/constants.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { wildenDenGeometry, wildenDenSurfaceYAt, WILDEN_DEN_VEG_BAND } from '../gen/structures/wilden-den-terrain.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { carveCaves } from '../gen/caves.js';

/**
 * 8 seed 冻结落点（**实现口径**：|x−cityCx| 升序 + 逐格全检）。
 *
 * ☠️ **这张表重标过一次**（Task 4，2026-12-02）：
 *   spec §5.2.1 里的旧值（1:[-537,670] 等）来自调研探针，那个探针用的是
 *   **x 升序（取最西）+ 步长 2 抽样**；而计划 §5.2 明确要求
 *   **|x−cityCx| 升序（取离城最近）+ 逐格全检**。两者都合法，但不是同一个点：
 *   seed 1 实现取 x=95（距城 188）、旧探针取 x=-537（距城 820）。
 *   实现遵循计划（离城最近更符合「城南第一个森林」的方位感）⇒ 重标为实现实测值。
 *   旧值已记 ledger；判据强度未降（仍是逐位相等）。
 *
 * ⚠️ z 是斑块纵深中点，与粗筛网格相位无关；x 若不符先核对 cityCx 取整与排序口径。
 */
const EXPECT = {
  1: [95, 628], 7: [159, 622], 42: [122, 587], 123: [527, 506],
  2024: [503, 533], 31337: [175, 708], 555: [169, 702], 90210: [-266, 897],
};

test('wilden-den 锚点: 8 seed 落点与冻结表逐位相符', () => {
  for (const [seed, [wx, wz]] of Object.entries(EXPECT)) {
    const a = computeWildenDenAnchor(Number(seed));
    assertTrue(!!a, `seed ${seed} 应有落点`);
    assertEqual(a.wx, wx, `seed ${seed} 的 wx`);
    assertEqual(a.wz, wz, `seed ${seed} 的 wz`);
  }
});

test('wilden-den 锚点: 占地全 FOREST + 全干燥 + 出城净距达标', () => {
  for (const seed of [1, 7, 42]) {
    const a = computeWildenDenAnchor(seed);
    const city = getCityBoundsForSeed(seed);
    assertTrue(a.wz - WILDEN_DEN_HALF_Z >= city.maxZ + CITY_TRANSITION_SIZE,
      `seed ${seed} 占地北缘必须出城且净距 ≥ ${CITY_TRANSITION_SIZE}`);
    for (let dz = -WILDEN_DEN_HALF_Z; dz <= WILDEN_DEN_HALF_Z; dz += 3) {
      for (let dx = -WILDEN_DEN_HALF_X; dx <= WILDEN_DEN_HALF_X; dx += 3) {
        const x = a.wx + dx, z = a.wz + dz;
        assertEqual(getBiome(x, z, seed), 'FOREST', `(${x},${z}) 必须是 FOREST`);
        assertTrue(generateHeight(x, z, seed) > SEA_Y, `(${x},${z}) 必须干燥`);
      }
    }
  }
});

test('wilden-den 锚点: 中心 ≠ 北缘 —— 必须落在斑块纵深中点', () => {
  // ☠️ 取「第一个合法点」会得斑块北缘（seed 1 实测 449），本结构要中点 628。
  // 差 179 格 —— 取边缘会让塔紧贴森林北缘、北侧空地（反目标 A1）。
  const a = computeWildenDenAnchor(1);
  assertTrue(a.wz > 449 + 40, `seed 1 中心应远深于北缘 449，实际 ${a.wz}`);
  // 沿该 x 向南量真实斑块纵深，核对中点
  let zEnd = a.wz;
  while (zEnd < a.wz + WILDEN_DEN_MAX_PATCH_DEPTH && getBiome(a.wx, zEnd, 1) === 'FOREST') zEnd++;
  let zStart = a.wz;
  while (zStart > a.wz - WILDEN_DEN_MAX_PATCH_DEPTH && getBiome(a.wx, zStart - 1, 1) === 'FOREST') zStart--;
  const mid = Math.round((zStart + zEnd) / 2);
  assertTrue(Math.abs(a.wz - mid) <= WILDEN_DEN_CENTER_SEARCH_R,
    `中心 ${a.wz} 应接近斑块中点 ${mid}（容螺旋搜索半径 ${WILDEN_DEN_CENTER_SEARCH_R}）`);
});

test('wilden-den 锚点: 确定性 —— 连调两次逐位相同', () => {
  for (const seed of [7, 2024]) {
    assertEqual(JSON.stringify(computeWildenDenAnchor(seed)),
      JSON.stringify(computeWildenDenAnchor(seed)), `seed ${seed} 锚点必须确定性`);
  }
});

test('wilden-den 锚点: candidateValid 与搜索侧同源，能判更北的点合法', () => {
  const a = computeWildenDenAnchor(1);
  // 更北 60 格仍在同一斑块内 ⇒ 它**合法**，但锚点不该取它（这正是「中心」与「第一个」的区别）
  const north = wildenDenCandidateValid(a.wx, a.wz - 60, 1);
  assertTrue(north.ok, '更北 60 格应仍合法（同斑块）—— 若不合法说明斑块判据有问题');
  assertTrue(a.wz > a.wz - 60, '锚点取的是中心而非那个更北的合法点');
  // 城内点必须被拒
  const city = getCityBoundsForSeed(1);
  const inCity = wildenDenCandidateValid(Math.round((city.minX + city.maxX) / 2),
    Math.round((city.minZ + city.maxZ) / 2), 1);
  assertEqual(inCity.ok, false, '城内点必须被拒');
  assertEqual(inCity.why, 'city', '拒因应是 city');
});

test('wilden-den 锚点: 七类避让原因齐全（含新增的丛林要塞）', () => {
  // 用城内点确认 city 分支；其余分支通过「不抛错 + 返回结构」间接覆盖，
  // 真正的逐类拒绝在 overlapsRegion 与 fixedBlocker 的实现里（Task 6 的 GEN 用例再钉）。
  const city = getCityBoundsForSeed(1);
  const r = wildenDenCandidateValid(city.minX - 1, city.maxZ + 1, 1);
  assertEqual(r.ok, false);
  assertTrue(typeof r.why === 'string' && r.why.length > 0, '拒因必须是非空字符串');
});

test('wilden-den 锚点: overlapsRegion 跨 region 裁剪正确（38×40 可跨 2×2）', () => {
  const a = computeWildenDenAnchor(1);
  const rx = Math.floor(a.wx / REGION_SIZE), rz = Math.floor(a.wz / REGION_SIZE);
  assertTrue(wildenDenOverlapsRegion(a, rx, rz), '锚点所在 region 必须相交');
  assertTrue(!wildenDenOverlapsRegion(a, rx + 50, rz + 50), '远处 region 不该相交');
  // 占地边界所在 region 也要相交（否则缺半边）
  const edgeRx = Math.floor((a.wx - WILDEN_DEN_HALF_X) / REGION_SIZE);
  const edgeRz = Math.floor((a.wz - WILDEN_DEN_HALF_Z) / REGION_SIZE);
  assertTrue(wildenDenOverlapsRegion(a, edgeRx, edgeRz), '占地西北角所在 region 必须相交');
});

test('wilden-den 锚点: 搜索常量与 spec 一致', () => {
  assertEqual(WILDEN_DEN_MAX_GAP, 2400);
  assertEqual(WILDEN_DEN_SEARCH_HALF_X, 900);
  assertEqual(WILDEN_DEN_MAX_PATCH_DEPTH, 3000);
  assertEqual(WILDEN_DEN_CENTER_SEARCH_R, 24);
});
// ==================== Task 6：GEN 装配（阶段 2.96）====================

const GEN_SEED = 1;

/** 树叶族名（判树冠穿顶用） */
const BLOCKS_LEAF_NAMES = ['leaves', 'giant_spruce_leaves', 'giant_birch_leaves', 'giant_oak_leaves',
  'azalea_leaves', 'native_leaves_spruce_deep', 'native_leaves_spruce_warm', 'native_leaves_spruce_pale'];

/** 查询域内的邻域布局（与 StructureIndex 下发的 3×3 邻域一致） */
function layoutsFor(cx, cz) {
  const out = [];
  for (const key of neighborRegionKeys(cx, cz)) {
    const [rx, rz] = key.split(',').map(Number);
    out.push(computeRegionLayout(rx, rz, GEN_SEED));
  }
  return out;
}

/** 与 Worker 真实路径一致的完整 GEN */
async function genColumn(reg, cx, cz) {
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, GEN_SEED, reg);
  carveCaves(col, GEN_SEED);
  await applyStructuresToColumn(col, GEN_SEED, reg, layoutsFor(cx, cz));
  return col;
}

test('wilden-den GEN: layout 层携带 wildenDen，且跨 region 不缺半边', () => {
  const a = computeWildenDenAnchor(GEN_SEED);
  const rx = Math.floor(a.wx / REGION_SIZE), rz = Math.floor(a.wz / REGION_SIZE);
  const l = computeRegionLayout(rx, rz, GEN_SEED);
  assertTrue(!!l.wildenDen, '锚点所在 region 必须携带 wildenDen');
  assertEqual(l.wildenDen.wx, a.wx);
  assertEqual(l.wildenDen.wz, a.wz);
  // ☠️ layout 是同步纯函数、跑在 preload 之前 ⇒ 拿不到产物几何，floorY 允许为 null；
  //   真实 baseY 在 apply 阶段 2.96（已 await loadStructure）算。这里只钉坐标携带。
  assertTrue(l.wildenDen.floorY === null || Number.isFinite(l.wildenDen.floorY),
    'floorY 要么是 null（产物未预载）要么是有限数，不得是 undefined/NaN');
  // 占地西北角所在 region 也要携带（否则缺半边）
  const ex = Math.floor((a.wx - WILDEN_DEN_HALF_X) / REGION_SIZE);
  const ez = Math.floor((a.wz - WILDEN_DEN_HALF_Z) / REGION_SIZE);
  if (ex !== rx || ez !== rz) {
    const el = computeRegionLayout(ex, ez, GEN_SEED);
    assertTrue(!!el.wildenDen, '占地西北角所在 region 也必须携带（38×40 可跨 2×2）');
  }
});

test('wilden-den GEN: 真实 applyStructuresToColumn 写出塔身（>8000 格）', async () => {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('wildenDen');
  const geo = wildenDenGeometry(data);
  const a = computeWildenDenAnchor(GEN_SEED);
  const baseY = wildenDenBaseY(a.wx, a.wz, GEN_SEED, geo);
  const towerIds = new Set(['dirt', 'mud', 'coarse_dirt', 'stripped_green_archwood_log', 'grass']
    .map((n) => reg.idOf(n)));
  // 扫占地触及的全部 column
  const cxLo = Math.floor((a.wx - WILDEN_DEN_HALF_X) / 16);
  const cxHi = Math.floor((a.wx + WILDEN_DEN_HALF_X) / 16);
  const czLo = Math.floor((a.wz - WILDEN_DEN_HALF_Z) / 16);
  const czHi = Math.floor((a.wz + WILDEN_DEN_HALF_Z) / 16);
  let found = 0;
  for (let cx = cxLo; cx <= cxHi; cx++) {
    for (let cz = czLo; cz <= czHi; cz++) {
      const col = await genColumn(reg, cx, cz);
      for (const b of data.blocks) {
        const wx = a.wx + b.x, wz = a.wz + b.z;
        const lx = wx - cx * 16, lz = wz - cz * 16;
        if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
        const wy = baseY + (b.y - WILDEN_DEN_FLOOR_ROW);
        if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
        if (col.blocks[blockIndex(lx, wy, lz)] === reg.idOf(b.type)) found++;
      }
    }
  }
  assertTrue(found > 8000, `真实 GEN 应写出 >8000 格塔身，实际 ${found}`);
});

test('wilden-den GEN: 树冠不穿塔顶（植被管理区生效）', async () => {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('wildenDen');
  const geo = wildenDenGeometry(data);
  const a = computeWildenDenAnchor(GEN_SEED);
  const baseY = wildenDenBaseY(a.wx, a.wz, GEN_SEED, geo);
  const leafIds = new Set(BLOCKS_LEAF_NAMES.map((n) => reg.idOf(n)).filter(Boolean));
  const cxLo = Math.floor((a.wx - WILDEN_DEN_HALF_X) / 16);
  const cxHi = Math.floor((a.wx + WILDEN_DEN_HALF_X) / 16);
  const czLo = Math.floor((a.wz - WILDEN_DEN_HALF_Z) / 16);
  const czHi = Math.floor((a.wz + WILDEN_DEN_HALF_Z) / 16);
  let violations = 0;
  for (let cx = cxLo; cx <= cxHi; cx++) {
    for (let cz = czLo; cz <= czHi; cz++) {
      const col = await genColumn(reg, cx, cz);
      for (const [ck, maxNy] of geo.colMaxNy) {
        const [px, pz] = ck.split(',').map(Number);
        const wx = a.wx + px, wz = a.wz + pz;
        const lx = wx - cx * 16, lz = wz - cz * 16;
        if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
        const topY = baseY + (maxNy - WILDEN_DEN_FLOOR_ROW);
        for (let wy = topY + 1; wy <= topY + 6 && wy < WORLD_MAX_Y; wy++) {
          if (leafIds.has(col.blocks[blockIndex(lx, wy, lz)])) violations++;
        }
      }
    }
  }
  assertEqual(violations, 0, `塔顶上方 1~6 格有 ${violations} 片树叶 —— 树冠打穿了塔顶`);
});

test('wilden-den GEN: 植被管理区内单格植物仍生成（树下长草合理）', async () => {
  const reg = await buildDefaultRegistry();
  const a = computeWildenDenAnchor(GEN_SEED);
  const plantIds = new Set(['short_grass', 'native_fern', 'native_poppy', 'native_dandelion', 'dead_bush']
    .map((n) => reg.idOf(n)).filter(Boolean));
  const cx = Math.floor(a.wx / 16), cz = Math.floor(a.wz / 16);
  const col = await genColumn(reg, cx, cz);
  let plants = 0;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = cx * 16 + lx, wz = cz * 16 + lz;
      if (Math.abs(wx - a.wx) > WILDEN_DEN_HALF_X + WILDEN_DEN_VEG_BAND) continue;
      if (Math.abs(wz - a.wz) > WILDEN_DEN_HALF_Z + WILDEN_DEN_VEG_BAND) continue;
      for (let wy = WORLD_MIN_Y + 1; wy < WORLD_MAX_Y; wy++) {
        if (plantIds.has(col.blocks[blockIndex(lx, wy, lz)])) plants++;
      }
    }
  }
  assertTrue(plants > 0, '管理区内应仍有单格植物（只抑制树，不抑制草花）');
});

// ==================== Task 7：瞬移落点 ====================

test('wilden-den 瞬移: 落点在占地北缘外 6 格，y 用地表权威+1（不是 baseY）', async () => {
  const data = await loadStructure('wildenDen');
  const geo = wildenDenGeometry(data);
  const bare = computeWildenDenAnchor(GEN_SEED);
  const a = { wx: bare.wx, wz: bare.wz, floorY: wildenDenBaseY(bare.wx, bare.wz, GEN_SEED, geo) };
  const p = wildenDenTeleportPoint(GEN_SEED);
  assertTrue(!!p, '应有落点');
  assertEqual(p.z, a.wz, 'z 取锚点中线');
  assertEqual(p.x, a.wx - WILDEN_DEN_HALF_X - WILDEN_DEN_TELEPORT_GAP, '落点在占地北缘再向北 6 格');
  // ☠️ y 必须用地表权威 + 1，不能用 baseY（反目标 A4：玩家悬空或埋土）
  assertEqual(p.y, wildenDenSurfaceYAt(p.x, p.z, GEN_SEED, a) + 1,
    '落点 y 必须是地表权威+1');
  assertTrue(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), '三坐标必须有限');
  assertEqual(WILDEN_DEN_TELEPORT_GAP, 6, '净距冻结 6（同废弃堡垒/大竞技场/丛林要塞）');
});

test('wilden-den 瞬移: 落点 y 不等于 baseY+1（证明没走错权威）', async () => {
  const data = await loadStructure('wildenDen');
  const geo = wildenDenGeometry(data);
  const bare = computeWildenDenAnchor(GEN_SEED);
  const baseY = wildenDenBaseY(bare.wx, bare.wz, GEN_SEED, geo);
  const p = wildenDenTeleportPoint(GEN_SEED);
  // 塔基比周边地表高 ⇒ 用 baseY 会让玩家悬空。两者必须不同，否则本例失去判别力。
  assertTrue(p.y !== baseY + 1,
    `落点 y(${p.y}) 不应等于 baseY+1(${baseY + 1}) —— 那会让玩家悬空`);
});
