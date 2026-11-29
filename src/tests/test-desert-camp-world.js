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
import { computeDesertCampPlacements } from '../gen/structures/desert-camp-layout.js';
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

test('desert-camp world: 占地内零植被（树/草/花，逐格扫）', async () => {
  const REG = await reg();
  const cols = await campColumns();
  const a = computeDesertCampAnchor(SEED);
  const vegNames = ['wood', 'leaves', 'short_grass', 'bush_grass', 'flower', 'allium',
    'azure_bluet', 'oxeye_daisy', 'red_mushroom', 'dead_bush', 'cactus', 'vine',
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
        // 扫台地以上 40 格（树冠最高约 30）
        for (let y = a.floorY + 1; y <= a.floorY + 40; y++) {
          const id = col.blocks[blockIndex(lx, y, lz)];
          if (vegIds.has(id)) {
            bad++;
            if (sample.length < 5) sample.push(`(${wx},${y},${wz}) id=${id}`);
          }
        }
      }
    }
  }
  assertEqual(bad, 0, `占地内不得有植被，实得 ${bad} 格：${sample.join(' ')}`);
});