// src/tests/test-hedge-maze-gen.js — 树篱迷宫 Task 4：选址 + baseY（Task 6 追加装配用例）
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §4.2 / §4.3
//       docs/superpowers/plans/2026-12-03-hedge-maze.md Task 4
//
// ☠️ **方向判据抄反是最隐蔽的失效**：城北写成城南会让**每个**候选被拒
//    ⇒ 8/8 seed 返回 null，搜索几毫秒就退出（结构永不生成，且没有任何报错）。
//
// ☠️ **净距必须严格 > 32**：既有判据是 `>=` 即拒（jungle-fortress.js:126），
//    搜索窗上界要 −1。含等号会放进净距 == 32 的点（seed 31337 实测命中）。
//
// ☠️ **平坦度筛选是必需的不是优化**：单变量对照实测（精检上限都 40，只差排序）
//    不筛选 6/8 seed 无解；加了精检降到 1~2 次。
//
// 钉的是这几类静默缺陷：
//   · 方向抄反 ⇒ 8/8 null
//   · 净距窗含等号 ⇒ seed 31337 锚点漂移
//   · 斑块不设 ≥100 粗筛格阈值 ⇒ 选到碎片，53×53 放不进去
//   · 不做平坦筛选 ⇒ 6/8 seed 无解
//   · baseY 漏 FLOOR_ROW 项 ⇒ 差几格、建筑被埋
//   · 与既有 8 类地标重叠（用 max 当「净距」读会误判）
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull, assertFalse } from './assert.js';
import {
  computeHedgeMazeAnchor, hedgeMazeCandidateValid, hedgeMazeBaseY,
  hedgeMazeOverlapsRegion, inHedgeMazeFootprint, clearHedgeMazeCache,
  HEDGE_MAZE_MAX_GAP, HEDGE_MAZE_SEARCH_HALF_X, HEDGE_MAZE_MIN_PATCH_CELLS,
  HEDGE_MAZE_FLAT_SPAN, HEDGE_MAZE_EXACT_BUDGET,
} from '../gen/structures/hedge-maze.js';
import {
  HEDGE_MAZE_HALF_X, HEDGE_MAZE_HALF_Z, HEDGE_MAZE_FLOOR_ROW,
  HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
} from '../gen/structures/hedge-maze-data.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { CITY_TRANSITION_SIZE, REGION_SIZE } from '../gen/structures/region-config.js';
import { getBiome } from '../gen/noise.js';
import { generateHeight, fillColumn } from '../gen/terrain.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../voxel/constants.js';
import { loadStructure, preloadStructures } from '../gen/structures/structure-json.js';
import { computeRegionLayout, regionsForColumn } from '../gen/structures/structure-layout.js';
import { giantAllowedAtFor, applyStructuresToColumn } from '../gen/structures/apply.js';
import { hedgeMazeGeometry } from '../gen/structures/hedge-maze-terrain.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { carveCaves } from '../gen/caves.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from '../gen/structures/jungle-fortress.js';
import {
  computeWildenDenAnchor, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z,
} from '../gen/structures/wilden-den.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from '../gen/structures/ruined-citadel.js';
import {
  computeBurningArenaAnchor, BURNING_ARENA_HALF,
} from '../gen/structures/burning-arena.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from '../gen/structures/arena.js';
import {
  computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS,
} from '../gen/structures/shallow-water-tarns.js';
import {
  computeMysticalSiteAnchor, MYSTICAL_SITE_LOCAL_MAX,
} from '../gen/structures/mystical-site.js';
import { computeGiantPyramidAnchor, PYRAMID_HALF } from '../gen/structures/giant-pyramid.js';
import { getPyramidCenterInRegion } from '../gen/structures/landmarks.js';
import { LANDMARK_CLEARANCE } from '../gen/structures/landmark-circles.js';

/** spec §4.3 冻结表（8/8 seed 有解）。
 *  ☠️ seed 88888 从 (66,−545) 改为 (290,−553)：原址落在**冰封山**内（1325 格），
 *  阶段 1 地形整形会写 snow_grass 到产物未覆盖的格 ⇒ 自审加了 terraformBlockerAt。 */
const FROZEN = [
  [12345, -57, -665], [31337, 615, -235], [777, 209, -403], [2026, 215, -396],
  [99999, 265, -348], [424242, -393, -379], [1, 535, -315], [88888, 290, -553],
];
const SEED = 12345;

test('hedge-maze 选址: 8 seed 锚点逐值命中冻结表', () => {
  for (const [seed, wx, wz] of FROZEN) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    assertNotNull(a, `seed ${seed} 必须有解（不筛选平坦度会 6/8 无解）`);
    assertEqual(a.wx, wx, `seed ${seed} 锚点 x`);
    assertEqual(a.wz, wz, `seed ${seed} 锚点 z`);
  }
});

test('hedge-maze 选址: ☠️ 在 City 北侧且净距严格 > CITY_TRANSITION_SIZE', () => {
  for (const [seed] of FROZEN) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    const city = getCityBoundsForSeed(seed);
    assertTrue(a.wz + HEDGE_MAZE_LOCAL_MAX < city.minZ - CITY_TRANSITION_SIZE,
      `seed ${seed}: ☠️ 方向抄反会让 8/8 seed 返回 null（结构永不生成、无报错）`);
  }
});

test('hedge-maze 选址: 占地 53×53 逐格全 DESERT 且干燥', () => {
  for (const [seed] of FROZEN) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    for (let dz = HEDGE_MAZE_LOCAL_MIN; dz <= HEDGE_MAZE_LOCAL_MAX; dz++) {
      for (let dx = HEDGE_MAZE_LOCAL_MIN; dx <= HEDGE_MAZE_LOCAL_MAX; dx++) {
        const x = a.wx + dx, z = a.wz + dz;
        assertEqual(getBiome(x, z, seed), 'DESERT', `seed ${seed} (${x},${z}) biome`);
        assertTrue(generateHeight(x, z, seed) > SEA_Y, `seed ${seed} (${x},${z}) 必须干燥`);
      }
    }
  }
});

test('hedge-maze 选址: span ≤ FLAT_SPAN（沙漠最平窗，墩量降到产物 19~78%）', () => {
  for (const [seed] of FROZEN) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    assertTrue(a.span <= HEDGE_MAZE_FLAT_SPAN,
      `seed ${seed} span=${a.span} 应 ≤ ${HEDGE_MAZE_FLAT_SPAN}（森林选址是 8~9）`);
  }
});

test('hedge-maze 选址: 不与既有 7 个地标重叠（两轴 AND，不是 max 当净距读）', () => {
  for (const [seed] of FROZEN) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    // ☠️ AABB 重叠 ⇔ 两轴都 ≤ 阈值。只有一轴超了就够 ⇒ 不重叠。
    const overlaps = (o, hx, hz) => !!o &&
      Math.abs(o.wx - a.wx) <= hx + HEDGE_MAZE_HALF_X &&
      Math.abs(o.wz - a.wz) <= hz + HEDGE_MAZE_HALF_Z;
    assertTrue(!overlaps(computeJungleFortressAnchor(seed), JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z),
      `seed ${seed} 与丛林要塞重叠`);
    assertTrue(!overlaps(computeWildenDenAnchor(seed), WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z),
      `seed ${seed} 与妖巢重叠`);
    assertTrue(!overlaps(computeRuinedCitadelAnchor(seed), RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z),
      `seed ${seed} 与废弃堡垒重叠`);
    assertTrue(!overlaps(computeBurningArenaAnchor(seed), BURNING_ARENA_HALF, BURNING_ARENA_HALF),
      `seed ${seed} 与大竞技场重叠`);
    assertTrue(!overlaps(computeArenaAnchor(seed), ARENA_HALF_X, ARENA_HALF_Z),
      `seed ${seed} 与围场重叠`);
    assertTrue(!overlaps(computeMysticalSiteAnchor(seed), MYSTICAL_SITE_LOCAL_MAX, MYSTICAL_SITE_LOCAL_MAX),
      `seed ${seed} 与神秘祭坛重叠`);
    const sh = computeShallowTarnAnchor(seed);
    if (sh) {
      assertTrue(Math.hypot(sh.wx - a.wx, sh.wz - a.wz) > SHALLOW_TARN_OUTER_RADIUS + HEDGE_MAZE_HALF_X,
        `seed ${seed} 与浅水高台重叠`);
    }
  }
});

test('hedge-maze 选址: ☠️ 不与巨型金字塔 / 金字塔地标重叠（seed 7 / 5 实测重叠）', () => {
  const seeds = [...FROZEN.map(([seed]) => seed), 5, 7, 19, 20, 22, 24, 25, 27, 34, 44];
  for (const seed of seeds) {
    clearHedgeMazeCache();
    const a = computeHedgeMazeAnchor(seed);
    assertNotNull(a, `seed ${seed} 必须有解`);
    const rxLo = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
    const rxHi = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
    const rzLo = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
    const rzHi = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
    for (let rx = rxLo; rx <= rxHi; rx++) {
      for (let rz = rzLo; rz <= rzHi; rz++) {
        const gp = computeGiantPyramidAnchor(rx, rz, seed);
        if (gp) {
          const overlap = Math.abs(gp.wx - a.wx) <= PYRAMID_HALF + HEDGE_MAZE_HALF_X &&
                          Math.abs(gp.wz - a.wz) <= PYRAMID_HALF + HEDGE_MAZE_HALF_Z;
          assertFalse(overlap, `seed ${seed} 与巨型金字塔 (${gp.wx},${gp.wz}) 重叠`);
        }
        const py = getPyramidCenterInRegion(rx, rz, seed);
        if (py) {
          const overlap = Math.abs(py.cx - a.wx) <= LANDMARK_CLEARANCE.pyramid + HEDGE_MAZE_HALF_X &&
                          Math.abs(py.cz - a.wz) <= LANDMARK_CLEARANCE.pyramid + HEDGE_MAZE_HALF_Z;
          assertFalse(overlap, `seed ${seed} 与金字塔地标 (${py.cx},${py.cz}) 重叠`);
        }
      }
    }
  }
});

test('hedge-maze 选址: candidateValid 与锚点共用同一份判据（红线 1）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const v = hedgeMazeCandidateValid(a.wx, a.wz, SEED);
  assertEqual(v.ok, true, '锚点自身必须通过 candidateValid');
  assertEqual(v.span, a.span, 'span 两处同源');
  // 城内点必须被拒
  const city = getCityBoundsForSeed(SEED);
  const inCity = hedgeMazeCandidateValid(
    Math.round((city.minX + city.maxX) / 2), Math.round((city.minZ + city.maxZ) / 2), SEED);
  assertEqual(inCity.ok, false, '城内点必须被拒');
});

test('hedge-maze 选址: 确定性（同 seed 两次调用恒等，跨机可复现）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const b = computeHedgeMazeAnchor(SEED);
  assertEqual(a.wx, b.wx); assertEqual(a.wz, b.wz);
  assertEqual(a.minH, b.minH); assertEqual(a.span, b.span);
});

test('hedge-maze baseY: 通式退化为 max(nat)+1（colMinNy 恒 1、FLOOR_ROW=1）', async () => {
  const data = await loadStructure('hedgeMaze');
  const colMinNy = new Map();
  for (const b of data.blocks) {
    const k = `${b.x},${b.z}`;
    const lo = colMinNy.get(k);
    if (lo === undefined || b.y < lo) colMinNy.set(k, b.y);
  }
  const geo = { colMinNy };
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const baseY = hedgeMazeBaseY(a.wx, a.wz, SEED, geo);
  let maxNat = -Infinity;
  for (const [ck] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const h = nativeHeightOf(a.wx + px, a.wz + pz, SEED);
    if (h > maxNat) maxNat = h;
  }
  assertEqual(baseY, maxNat + 1,
    '☠️ 漏 FLOOR_ROW 项会让 baseY 差几格 ⇒ 建筑被埋（妖巢实测 2653 格）');
  // 带 geo 的锚点调用要返回同一个 floorY
  clearHedgeMazeCache();
  const withGeo = computeHedgeMazeAnchor(SEED, geo);
  assertEqual(withGeo.floorY, baseY, 'anchor.floorY 与 hedgeMazeBaseY 同源');
  // 不传 geo 时 floorY 是 null（layout 层跑在 preload 之前）
  clearHedgeMazeCache();
  assertEqual(computeHedgeMazeAnchor(SEED).floorY, null, '不传 geo ⇒ floorY=null');
});

test('hedge-maze baseY: 零埋（每列最低产物实心都在自然地表之上）', async () => {
  const data = await loadStructure('hedgeMaze');
  const colMinNy = new Map();
  for (const b of data.blocks) {
    const k = `${b.x},${b.z}`;
    const lo = colMinNy.get(k);
    if (lo === undefined || b.y < lo) colMinNy.set(k, b.y);
  }
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const baseY = hedgeMazeBaseY(a.wx, a.wz, SEED, { colMinNy });
  let buried = 0;
  for (const [ck, lo] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wy = baseY + (lo - HEDGE_MAZE_FLOOR_ROW);
    if (wy <= nativeHeightOf(a.wx + px, a.wz + pz, SEED)) buried++;
  }
  assertEqual(buried, 0, '零埋：每列最低实心必须 > 该列自然高度');
});

test('hedge-maze region 裁剪: 占地触及的每个 region 都要携带（最多 2×2）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const rxLo = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rxHi = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  const rzLo = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rzHi = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  let carried = 0;
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      assertTrue(hedgeMazeOverlapsRegion(a, rx, rz), `region (${rx},${rz}) 必须携带`);
      carried++;
    }
  }
  assertTrue(carried >= 1 && carried <= 4, `53 < REGION_SIZE=400 ⇒ 最多 2×2=4，实得 ${carried}`);
  // 远处 region 不得携带
  assertTrue(!hedgeMazeOverlapsRegion(a, rxHi + 3, rzHi + 3), '远处 region 不得携带');
  assertEqual(hedgeMazeOverlapsRegion(null, 0, 0), false, 'null anchor 安全返回 false');
});

test('hedge-maze 占地判据: 用真实本地区间 [−26,26]（用 ±25 漏 208 列）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  assertTrue(inHedgeMazeFootprint(a.wx, a.wz, [a]), '中心在占地内');
  assertTrue(inHedgeMazeFootprint(a.wx + 26, a.wz + 26, [a]), '☠️ 角点 (+26,+26) 必须在占地内');
  assertTrue(inHedgeMazeFootprint(a.wx - 26, a.wz - 26, [a]), '角点 (−26,−26) 必须在占地内');
  assertTrue(!inHedgeMazeFootprint(a.wx + 27, a.wz, [a]), '界外 (+27) 不得在占地内');
  assertEqual(inHedgeMazeFootprint(a.wx, a.wz, null), false, 'null anchors 安全返回 false');
  assertEqual(inHedgeMazeFootprint(a.wx, a.wz, [null]), false, '[null] 安全返回 false');
});

test('hedge-maze 常量: 搜索参数与设计文档一致', () => {
  assertEqual(HEDGE_MAZE_MAX_GAP, 2400);
  assertEqual(HEDGE_MAZE_SEARCH_HALF_X, 900);
  assertEqual(HEDGE_MAZE_MIN_PATCH_CELLS, 100);
  assertEqual(HEDGE_MAZE_FLAT_SPAN, 3);
  assertEqual(HEDGE_MAZE_EXACT_BUDGET, 40);
  assertEqual(HEDGE_MAZE_HALF_X, 26);
  assertEqual(HEDGE_MAZE_HALF_Z, 26);
});
// ============================ Task 6：GEN 装配 ============================
//
// ☠️ **巨树/榕树让路必须在 giantAllowedAtFor 里加**：榕树带（banyan）判据是
//    PLAINS/DESERT 交界 ±32，且它在**阶段 2.8** 自己写方块，不走阶段 3 的 treeSetter。
//    实测 6/8 seed 的迷宫外扩 32 格内触及 PLAINS ⇒ 只加阶段 3 的管理区拦不住。

test('hedge-maze 装配: layout 在占地触及的每个 region 携带 hedgeMaze', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const rxLo = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rxHi = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  const rzLo = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rzHi = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) {
      const l = computeRegionLayout(rx, rz, SEED);
      assertNotNull(l.hedgeMaze, `region (${rx},${rz}) 的 layout 必须携带 hedgeMaze`);
      assertEqual(l.hedgeMaze.wx, a.wx);
      assertEqual(l.hedgeMaze.wz, a.wz);
    }
  }
  // 远处 region 不得携带
  const far = computeRegionLayout(rxHi + 3, rzHi + 3, SEED);
  assertEqual(far.hedgeMaze, null, '远处 region 不得携带');
});

test('hedge-maze 装配: ☠️ giantAllowedAtFor 在植被管理区内返 false（榕树阶段 2.8）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  const layouts = [];
  const rxLo = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rxHi = Math.floor((a.wx + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  const rzLo = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MIN) / REGION_SIZE);
  const rzHi = Math.floor((a.wz + HEDGE_MAZE_LOCAL_MAX) / REGION_SIZE);
  for (let rx = rxLo; rx <= rxHi; rx++) {
    for (let rz = rzLo; rz <= rzHi; rz++) layouts.push(computeRegionLayout(rx, rz, SEED));
  }
  const allowed = giantAllowedAtFor(layouts, null, SEED);
  assertFalse(allowed(a.wx, a.wz),
    '☠️ 只加阶段 3 的管理区拦不住榕树 —— 巨树在阶段 2.8 自己写方块');
  assertFalse(allowed(a.wx + 26 + 8, a.wz), '管理区边界内也要拦');
  assertFalse(allowed(a.wx - 26 - 8, a.wz - 26 - 8), '负向边界内也要拦');
  assertTrue(allowed(a.wx + 26 + 9, a.wz), '管理区外不得误拦');
});

test('hedge-maze 装配: 真实 applyStructuresToColumn 写出产物 + sand 墩', async () => {
  const reg = await buildDefaultRegistry();
  await preloadStructures(['hedgeMaze']);
  const data = await loadStructure('hedgeMaze');
  const geo = hedgeMazeGeometry(data);
  clearHedgeMazeCache();
  const bare = computeHedgeMazeAnchor(SEED);
  const baseY = hedgeMazeBaseY(bare.wx, bare.wz, SEED, geo);
  const cx = Math.floor(bare.wx / 16), cz = Math.floor(bare.wz / 16);
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, SEED, reg);
  carveCaves(col, SEED);
  const layouts = [];
  for (const { regionX, regionZ } of regionsForColumn(cx, cz)) {
    layouts.push(computeRegionLayout(regionX, regionZ, SEED));
  }
  await applyStructuresToColumn(col, SEED, reg, layouts);
  // 本 column 内的产物格必须逐格保真
  let present = 0, wrong = 0;
  for (const b of data.blocks) {
    const wx = bare.wx + b.x, wz = bare.wz + b.z;
    const lx = wx - cx * 16, lz = wz - cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const wy = baseY + (b.y - HEDGE_MAZE_FLOOR_ROW);
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
    present++;
    if (col.blocks[blockIndex(lx, wy, lz)] !== reg.idOf(b.type)) wrong++;
  }
  assertTrue(present > 0, `本 column 必须含产物格（实得 ${present}）`);
  assertEqual(wrong, 0, '☠️ 阶段 2.98 必须逐格写出产物（漏接线 ⇒ 静默 0 格）');
});

test('hedge-maze 装配: 撒布剔除用 inHedgeMazeFootprint（占地内不撒布）', () => {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(SEED);
  // 占地内任一点都必须被判为「在占地内」⇒ apply 阶段 2.7 会 continue
  for (const [dx, dz] of [[0, 0], [26, 26], [-26, -26], [10, -20]]) {
    assertTrue(inHedgeMazeFootprint(a.wx + dx, a.wz + dz, [a]),
      `占地内 (${dx},${dz}) 必须被撒布剔除`);
  }
  assertTrue(!inHedgeMazeFootprint(a.wx + 27, a.wz, [a]), '占地外不得误剔');
});

test('hedge-maze 装配: ☠️ 管理区内单格植物也要抑制（DESERT 原生植被就是单格植物）', async () => {
  // ☠️ **本座与 FOREST 地标刻意不同**：DESERT 的原生植被是仙人掌 1% + 枯枝 0.5%、**零树**
  //   ⇒ 只拦 roll.tree 拦不到任何东西。实测缺陷：1 格仙人掌盖掉迷宫地板
  //   （local (−2,1,−26)，ctx.h+1 = nat+1 = baseY = 产物 ny=1 那一层）。
  //   本例在真实 applyStructuresToColumn 后逐格核对，任何植被覆盖产物都会红。
  const reg = await buildDefaultRegistry();
  await preloadStructures(['hedgeMaze']);
  const data = await loadStructure('hedgeMaze');
  const geo = hedgeMazeGeometry(data);
  clearHedgeMazeCache();
  const bare = computeHedgeMazeAnchor(SEED);
  const baseY = hedgeMazeBaseY(bare.wx, bare.wz, SEED, geo);
  const cxLo = Math.floor((bare.wx + HEDGE_MAZE_LOCAL_MIN) / 16);
  const cxHi = Math.floor((bare.wx + HEDGE_MAZE_LOCAL_MAX) / 16);
  const czLo = Math.floor((bare.wz + HEDGE_MAZE_LOCAL_MIN) / 16);
  const czHi = Math.floor((bare.wz + HEDGE_MAZE_LOCAL_MAX) / 16);
  const cols = new Map();
  for (let cx = cxLo; cx <= cxHi; cx++) {
    for (let cz = czLo; cz <= czHi; cz++) {
      const col = new ChunkColumn(cx, cz);
      fillColumn(col, SEED, reg);
      carveCaves(col, SEED);
      const layouts = [];
      for (const { regionX, regionZ } of regionsForColumn(cx, cz)) {
        layouts.push(computeRegionLayout(regionX, regionZ, SEED));
      }
      await applyStructuresToColumn(col, SEED, reg, layouts);
      cols.set(`${cx},${cz}`, col);
    }
  }
  const bad = [];
  for (const b of data.blocks) {
    const wx = bare.wx + b.x, wz = bare.wz + b.z;
    const wy = baseY + (b.y - HEDGE_MAZE_FLOOR_ROW);
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    const got = reg.nameOf(col.blocks[blockIndex(lx, wy, lz)]);
    if (got !== b.type) bad.push(`${b.x},${b.y},${b.z}: want ${b.type} got ${got}`);
  }
  assertEqual(bad.length, 0,
    `☠️ 全 ${data.blocks.length} 格产物必须逐格保真（植被/墩不得覆盖）：${bad.slice(0, 5).join('; ')}`);
});

test('hedge-maze 装配: ☠️ 区外树的树冠/地表覆盖不得探进占地（雪原树实测 14 格）', async () => {
  // ☠️ **本轮自审抓到的真缺陷**：seed 88888 的占地内有 14 格 snow_leaves / snow_grass。
  //   来源是**占地外雪原的树**（雪原中心 (358,-495)，与占地零重叠）——
  //   `ctx.kind === 'snow'` 分支不判 inHedgeMaze，且树冠会外溢。
  //   祭坛/妖巢用 treeSetter 逐格守，但它们只拦「顶以上的叶」；
  //   迷宫的外来物在 ny=2（**通道层**）与 ny=9 ⇒ 必须拦整个占地 AABB 内的树相关写入。
  //   且 snow_grass 不匹配 /leaves/ ⇒ 只守叶 id 抓不到它。
  const reg = await buildDefaultRegistry();
  await preloadStructures(['hedgeMaze']);
  const data = await loadStructure('hedgeMaze');
  const geo = hedgeMazeGeometry(data);
  const SEEDS_SNOW = [88888, 12345, 424242];
  for (const seed of SEEDS_SNOW) {
    clearHedgeMazeCache();
    const bare = computeHedgeMazeAnchor(seed);
    const baseY = hedgeMazeBaseY(bare.wx, bare.wz, seed, geo);
    const prod = new Map();
    for (const b of data.blocks) prod.set(`${b.x},${b.y},${b.z}`, b.type);
    const cxLo = Math.floor((bare.wx + HEDGE_MAZE_LOCAL_MIN) / 16);
    const cxHi = Math.floor((bare.wx + HEDGE_MAZE_LOCAL_MAX) / 16);
    const czLo = Math.floor((bare.wz + HEDGE_MAZE_LOCAL_MIN) / 16);
    const czHi = Math.floor((bare.wz + HEDGE_MAZE_LOCAL_MAX) / 16);
    const foreign = [];
    for (let cx = cxLo; cx <= cxHi; cx++) {
      for (let cz = czLo; cz <= czHi; cz++) {
        const col = new ChunkColumn(cx, cz);
        fillColumn(col, seed, reg);
        carveCaves(col, seed);
        const layouts = [];
        for (const { regionX, regionZ } of regionsForColumn(cx, cz)) {
          layouts.push(computeRegionLayout(regionX, regionZ, seed));
        }
        await applyStructuresToColumn(col, seed, reg, layouts);
        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const wx = cx * 16 + lx, wz = cz * 16 + lz;
            const dx = wx - bare.wx, dz = wz - bare.wz;
            if (dx < HEDGE_MAZE_LOCAL_MIN || dx > HEDGE_MAZE_LOCAL_MAX ||
                dz < HEDGE_MAZE_LOCAL_MIN || dz > HEDGE_MAZE_LOCAL_MAX) continue;
            for (let wy = baseY; wy <= baseY + 11; wy++) {
              if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
              const id = col.blocks[blockIndex(lx, wy, lz)];
              if (id === 0) continue;
              const nm = reg.nameOf(id);
              const want = prod.get(`${dx},${wy - baseY + 1},${dz}`);
              if (want === undefined && nm !== 'sand') foreign.push(`${dx},${wy - baseY + 1},${dz}:${nm}`);
            }
          }
        }
      }
    }
    assertEqual(foreign.length, 0,
      `☠️ seed ${seed} 占地内不得有非产物非 sand 的外来格（区外树冠/雪原地表）：${foreign.slice(0, 5).join('; ')}`);
  }
});
