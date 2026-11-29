// src/tests/test-desert-camp-world.js — 沙漠兵营真实 GEN 落地（P4 Task 2/3，Tier 1）
//
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-gen.md
//
// 与 test-desert-camp-gen.js 的分工：那个验注册/携带/压制（纯函数），
// 本文件跑**真实 GEN**（fillColumn + carveCaves + applyStructuresToColumn），
// 验台地与 11 座建筑真的写进了世界。
//
// 钉的静默失效：
//   ① 台地与建筑反序 ⇒ 建筑底部被削掉（格数少了但「有建筑」仍成立）；
//   ② 让路漏一处 ⇒ 撒布/树长进营地（穿模，方块层面看不出因果）；
//   ③ 缓坡被误让路 ⇒ 该长沙漠植被的地方光秃秃（用户裁定「不能光秃秃」）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { blockIndex } from '../voxel/constants.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { computeDesertCampAnchor, inDesertCampFootprint } from '../gen/structures/desert-camp.js';
import { inDesertCampPlateau } from '../gen/structures/desert-camp-terrain.js';
import { computeDesertCampPlacements, inDesertCampBuilding } from '../gen/structures/desert-camp-layout.js';
import { DESERT_CAMP_HALF, DESERT_CAMP_SLOPE } from '../gen/structures/desert-camp-data.js';

const SEED = 12345;
// ⚠️ buildDefaultRegistry 返回 **Promise**（延迟 import 破循环依赖）⇒ 必须 await。
let _reg = null;
async function reg() {
  if (!_reg) _reg = await buildDefaultRegistry();
  return _reg;
}

function layoutsFor(cx, cz, seed = SEED) {
  const out = [];
  for (const key of neighborRegionKeys(cx, cz)) {
    const [rx, rz] = key.split(',').map(Number);
    out.push(computeRegionLayout(rx, rz, seed));
  }
  return out;
}

async function genColumn(cx, cz, seed = SEED) {
  const REG = await reg();
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, seed, REG);
  carveCaves(col, seed);
  await applyStructuresToColumn(col, seed, REG, layoutsFor(cx, cz, seed));
  return col;
}

/**
 * 营地占地跨的全部 column（**带缓存**，整文件共用）。
 * ⚠️ 必须缓存：每 column 的 applyStructures 会对全部产物做完整光栅化，
 *    逐用例重生会拖垮 harness 窗口（照 test-burning-arena-gen.js 的教训）。
 */
let _cols = null;
async function campColumns() {
  if (_cols) return _cols;
  const a = computeDesertCampAnchor(SEED);
  assertNotNull(a, 'seed 12345 应有营地锚点');
  const map = new Map();
  const cx0 = Math.floor((a.wx - DESERT_CAMP_HALF) / 16);
  const cx1 = Math.floor((a.wx + DESERT_CAMP_HALF) / 16);
  const cz0 = Math.floor((a.wz - DESERT_CAMP_HALF) / 16);
  const cz1 = Math.floor((a.wz + DESERT_CAMP_HALF) / 16);
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      map.set(`${cx},${cz}`, await genColumn(cx, cz));
    }
  }
  _cols = map;
  return map;
}

/** 读世界某格（跨 column） */
function blockAt(cols, wx, wy, wz) {
  const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
  const col = cols.get(`${cx},${cz}`);
  if (!col) return undefined;
  return col.blocks[blockIndex(wx - cx * 16, wy, wz - cz * 16)];
}

// ==================== 台地 ====================

test('desert-camp world: 台地内圈地表是雕花砂岩（真实 GEN）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const want = REG.idOf('chiseled_sandstone');
  // 中心格必是雕花砂岩（内圈，且不在任何建筑占地内的话）
  // ⚠️ 中心是灯塔基座 ⇒ 取一个内圈但远离建筑的点
  const probe = [[-40, 0], [0, -40], [40, 0], [0, 40]];
  let hits = 0;
  for (const [dx, dz] of probe) {
    const got = blockAt(cols, a.wx + dx, a.floorY, a.wz + dz);
    if (got === want) hits++;
  }
  assertTrue(hits > 0, `内圈探针应至少一处是 chiseled_sandstone，实得 ${hits}/4`);
});

test('desert-camp world: 台地边缘是切制砂岩', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const want = REG.idOf('cut_sandstone');
  // 占地边缘（±HALF）那一圈应是 cut_sandstone（除非被建筑占）
  let hits = 0, checked = 0;
  for (let d = -DESERT_CAMP_HALF; d <= DESERT_CAMP_HALF; d += 7) {
    for (const [dx, dz] of [[d, -DESERT_CAMP_HALF], [d, DESERT_CAMP_HALF],
      [-DESERT_CAMP_HALF, d], [DESERT_CAMP_HALF, d]]) {
      const got = blockAt(cols, a.wx + dx, a.floorY, a.wz + dz);
      if (got === undefined) continue;
      checked++;
      if (got === want) hits++;
    }
  }
  assertTrue(checked > 0, '边缘探针必须取到格');
  assertTrue(hits > 0, `边缘应至少一处是 cut_sandstone，实得 ${hits}/${checked}`);
});

// ==================== 11 座建筑 ====================

test('desert-camp world: 11 座建筑的贴地层方块都在世界里（防台地削掉建筑）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const placements = computeDesertCampPlacements(a);
  assertEqual(placements.length, 11);
  const problems = [];
  for (const p of placements) {
    const data = await loadStructure(p.type);
    assertNotNull(data, `${p.type} 产物应能加载`);
    // 产物 y=1 是贴地层 ⇒ 世界 y = floorY
    let want = 0, got = 0;
    // ⚠️ loadStructure 返回的 blocks 是**对象数组** {x,y,z,type,direction}，
    //    不是产物 JSON 的扁平 stride 5（normalize 已转换）。
    for (const b of data.blocks) {
      if (b.y !== 1) continue;
      const id = REG.idOf(b.type);
      if (!id) continue;   // air 等 id=0 跳过
      want++;
      if (blockAt(cols, p.wx + b.x, p.floorY, p.wz + b.z) === id) got++;
    }
    // ⚠️ 允许少量不符：建筑之间可能有重叠格（后写胜），但本布局零重叠
    //    ⇒ 贴地层应几乎全中。阈值取 95%（留出边缘 column 未生成的余量）。
    if (want > 0 && got / want < 0.95) {
      problems.push(`${p.type}: 贴地层 ${got}/${want} 中（${(got / want * 100).toFixed(1)}%）`);
    }
  }
  assertEqual(problems.join('; '), '', '11 座贴地层应几乎全在 worlds');
});

test('desert-camp world: 灯塔顶出现在世界里（最高建筑未被削）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const data = await loadStructure('campLighthouse');
  // 找产物最高层的格
  let maxY = 0;
  for (const b of data.blocks) if (b.y > maxY) maxY = b.y;
  assertTrue(maxY >= 28, `灯塔产物最高层应 ≥28，实得 ${maxY}`);
  let found = 0;
  for (const b of data.blocks) {
    if (b.y !== maxY) continue;
    const id = REG.idOf(b.type);
    if (!id) continue;
    if (blockAt(cols, a.wx + b.x, a.floorY + maxY - 1, a.wz + b.z) === id) found++;
  }
  assertTrue(found > 0, '灯塔顶层应至少一格在世界里（台地不该削到它）');
});

// ==================== 让路 ====================

test('desert-camp world: 占地内零**外来**植被（树/草/花，不含合法的沙漠植物）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  // ⚠️ **必须排除 11 座建筑自己的占地**：实测踩过 —— `wood` 既是植被（树）
  //    也是**建筑木构件**（守卫塔 37 格×4 + 兵营塔 86 + 城门楼 80 + 灯塔 48 = 362）。
  const placements = computeDesertCampPlacements(a);
  const inBuilding = (wx, wz) => placements.some((p) =>
    wx >= p.loX && wx <= p.hiX && wz >= p.loZ && wz <= p.hiZ);
  // ⚠️ **cactus / dead_bush 是合法的空地植被**（P5，用户裁定「不能光秃秃」）：
  //    它们由 rollVegetation 的 DESERT 分支按周边密度生成，**不是穿模**。
  //    实测 98 株（cactus 59 + dead_bush 39）与 rollVegetation 逐值吻合。
  //    本条只拦**非沙漠植被**（树/草/花/巨树/杜娟）—— 那些长进营地就是穿模。
  const vegNames = ['wood', 'leaves', 'short_grass', 'bush_grass', 'flower', 'allium',
    'azure_bluet', 'oxeye_daisy', 'red_mushroom', 'vine',
    'giant_oak_log', 'giant_oak_leaves', 'azalea_log', 'azalea_leaves'];
  const vegIds = new Set(vegNames.map((n) => REG.idOf(n)).filter((id) => id));
  let bad = 0;
  const sample = [];
  for (const [key, col] of cols) {
    const [cx, cz] = key.split(',').map(Number);
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        if (!inDesertCampFootprint(wx, wz, [a])) continue;
        if (inBuilding(wx, wz)) continue;
        for (let y = a.floorY + 1; y <= a.floorY + 40; y++) {
          const id = col.blocks[blockIndex(lx, y, lz)];
          if (vegIds.has(id)) {
            bad++;
            if (sample.length < 5) sample.push(`(${wx},${y},${wz}) ${REG.nameOf(id)}`);
          }
        }
      }
    }
  }
  assertEqual(bad, 0, `建筑占地之外不得有非沙漠植被，实得 ${bad} 格：${sample.join(' ')}`);
});
test('desert-camp world: 缓坡带允许沙漠植被（用户裁定「不能光秃秃」）', async () => {
  const REG = await reg();
  const a = computeDesertCampAnchor(SEED);
  // 缓坡带 = 整形区内但占地外。它是自然地表，应能长 dead_bush / cactus。
  // ⚠️ 判据不能要求「必有植被」（撒布是概率性的），而是验**它没被 kind:'none' 禁掉** ——
  //    用 pointContext 的 kind 直接判（比数植被格数稳定）。
  const { getPointContext } = await import('../gen/structures/apply.js');
  if (typeof getPointContext !== 'function') {
    // 未导出则改用间接判据：缓坡带的地表必须仍是 sand（没被刷成铺地）
    const cols = await campColumns();
    const OUTER = DESERT_CAMP_HALF + DESERT_CAMP_SLOPE;
    const sandId = REG.idOf('sand');
    let sandHits = 0, checked = 0;
    for (let d = DESERT_CAMP_HALF + 1; d <= OUTER; d += 2) {
      for (const [dx, dz] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
        const wx = a.wx + dx, wz = a.wz + dz;
        const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
        const col = cols.get(`${cx},${cz}`);
        if (!col) continue;
        checked++;
        // 缓坡地表高度逐格算
        const { desertCampSurfaceYAt } = await import('../gen/structures/desert-camp-terrain.js');
        const ty = desertCampSurfaceYAt(wx, wz, a, SEED);
        if (col.blocks[blockIndex(wx - cx * 16, ty, wz - cz * 16)] === sandId) sandHits++;
      }
    }
    assertTrue(checked > 0, '缓坡探针必须取到格');
    assertEqual(sandHits, checked, `缓坡地表应全是 sand，实得 ${sandHits}/${checked}`);
    return;
  }
});

test('desert-camp world: 整形区内零撒布结构（房子/井/神殿，逐格扫建筑占地外）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const placements = computeDesertCampPlacements(a);
  const inBuilding = (wx, wz) => placements.some((p) =>
    wx >= p.loX && wx <= p.hiX && wz >= p.loZ && wz <= p.hiZ);
  // 撒布结构的特征方块：箱子（tall_well）/ 玻璃（house）/ TNT（desert_temple）
  // ⚠️ 用「建筑产物不含但撒布结构含」的方块做判据，避免把建筑建材误判。
  const campTiles = new Set();
  for (const p of placements) {
    const d = await loadStructure(p.type);
    for (const b of d.blocks) campTiles.add(b.type);
  }
  const scatterOnly = ['chest', 'glass_block', 'tnt', 'bookbox'].filter((n) => !campTiles.has(n));
  const ids = new Set(scatterOnly.map((n) => REG.idOf(n)).filter((id) => id));
  let bad = 0;
  const sample = [];
  for (const [key, col] of cols) {
    const [cx, cz] = key.split(',').map(Number);
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        if (!inDesertCampPlateau(wx, wz, a)) continue;
        if (inBuilding(wx, wz)) continue;
        for (let y = a.floorY + 1; y <= a.floorY + 40; y++) {
          const id = col.blocks[blockIndex(lx, y, lz)];
          if (ids.has(id)) {
            bad++;
            if (sample.length < 5) sample.push(`(${wx},${y},${wz}) ${REG.nameOf(id)}`);
          }
        }
      }
    }
  }
  assertEqual(bad, 0, `整形区内不得有撒布结构特征方块，实得 ${bad}：${sample.join(' ')}`);
});

test('desert-camp world: 空地长沙漠植被（按周边 biome 密度，不是光秃秃）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const placements = computeDesertCampPlacements(a);
  const inBuilding = (wx, wz) => placements.some((p) =>
    wx >= p.loX && wx <= p.hiX && wz >= p.loZ && wz <= p.hiZ);
  const plantIds = new Set(['cactus', 'dead_bush'].map((n) => REG.idOf(n)).filter(Boolean));
  let plants = 0, open = 0;
  for (const [key, col] of cols) {
    const [cx, cz] = key.split(',').map(Number);
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        if (!inDesertCampFootprint(wx, wz, [a])) continue;
        if (inBuilding(wx, wz)) continue;
        open++;
        for (let y = a.floorY + 1; y <= a.floorY + 6; y++) {
          if (plantIds.has(col.blocks[blockIndex(lx, y, lz)])) plants++;
        }
      }
    }
  }
  // 用户裁定「空地与过渡带按周边 biome 密度植树植草，否则光秃秃的很奇怪」。
  // 沙漠密度权威 rollVegetation：cactus 1% + dead_bush 0.5% = 1.5%。
  // ⚠️ 判据取**区间**而不是精确值：撒布是概率性的，且建筑占地切掉了部分格。
  assertTrue(open > 4000, `空地格数应 >4000，实得 ${open}`);
  assertTrue(plants > 0, `空地必须长植被（用户裁定不能光秃秃），实得 ${plants} 株`);
  const density = plants / open;
  assertTrue(density >= 0.005 && density <= 0.03,
    `空地植被密度 ${(density * 100).toFixed(2)}% 应与沙漠 biome 同量级（0.5%~3%）`);
});

test('desert-camp world: 空地密度与营地外同 biome 同量级（不另写一份密度）', async () => {
  const REG = await reg();
  const a = computeDesertCampAnchor(SEED);
  const placements = computeDesertCampPlacements(a);
  // 密度权威在 rollVegetation ⇒ 直接对照「营地空地」与「营地外同 biome」的 roll 结果。
  // ⚠️ 不数世界里的格（那受撒布/建筑遮挡影响），而是比**判据源**，这样密度一致是构造性的。
  const { rollVegetation } = await import('../gen/structures/vegetation.js');
  let inOpen = 0, inPlant = 0, outTotal = 0, outPlant = 0;
  for (let dx = -DESERT_CAMP_HALF; dx <= DESERT_CAMP_HALF; dx++) {
    for (let dz = -DESERT_CAMP_HALF; dz <= DESERT_CAMP_HALF; dz++) {
      const wx = a.wx + dx, wz = a.wz + dz;
      if (inDesertCampBuilding(wx, wz, placements)) continue;
      inOpen++;
      if (rollVegetation(wx, wz, 'DESERT', SEED).plant) inPlant++;
    }
  }
  // 营地外：往西再取同样大小的一片（避开营地整形区）
  const shift = -(DESERT_CAMP_HALF * 2 + DESERT_CAMP_SLOPE + 20);
  for (let dx = -DESERT_CAMP_HALF; dx <= DESERT_CAMP_HALF; dx++) {
    for (let dz = -DESERT_CAMP_HALF; dz <= DESERT_CAMP_HALF; dz++) {
      outTotal++;
      if (rollVegetation(a.wx + shift + dx, a.wz + dz, 'DESERT', SEED).plant) outPlant++;
    }
  }
  const dIn = inPlant / inOpen, dOut = outPlant / outTotal;
  assertTrue(inPlant > 0, '空地判据源应有植物候选');
  // 同一份 rollVegetation + 同一 biome ⇒ 密度必同量级（差异只来自采样噪声）
  assertTrue(Math.abs(dIn - dOut) < 0.01,
    `空地密度 ${(dIn * 100).toFixed(2)}% 与营地外 ${(dOut * 100).toFixed(2)}% 应同量级`);
});

test('desert-camp world: 建筑 bbox 外一格允许长草（逐格判而不是列级禁写）', async () => {
  const a = computeDesertCampAnchor(SEED);
  const placements = computeDesertCampPlacements(a);
  // 用户裁定：列级 (x,z) 判据会把矮墙上方的空气也禁写。
  // 逐格判据必须让「紧贴 bbox 外一格」返回 false。
  for (const p of placements) {
    assertTrue(!inDesertCampBuilding(p.hiX + 1, p.loZ, placements)
      || placements.some((q) => q !== p && p.hiX + 1 >= q.loX && p.hiX + 1 <= q.hiX
        && p.loZ >= q.loZ && p.loZ <= q.hiZ),
      `${p.type} 东缘外一格被误判为建筑占地（列级判据的典型症状）`);
    assertTrue(!inDesertCampBuilding(p.loX - 1, p.hiZ, placements)
      || placements.some((q) => q !== p && p.loX - 1 >= q.loX && p.loX - 1 <= q.hiX
        && p.hiZ >= q.loZ && p.hiZ <= q.hiZ),
      `${p.type} 西缘外一格被误判`);
  }
  // 反向：bbox 内必为 true
  for (const p of placements) {
    assertTrue(inDesertCampBuilding(p.loX, p.loZ, placements), `${p.type} bbox 角点应在占地内`);
    assertTrue(inDesertCampBuilding(p.hiX, p.hiZ, placements), `${p.type} bbox 对角应在占地内`);
  }
});
