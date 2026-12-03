// src/tests/test-mystical-site-gen.js — 神秘祭坛 Task 3：选址 + baseY + 逐列石墩
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §4.4 / §4.5 / §6.2
//
// ☠️ **判据必须落在 fillMysticalSitePiers 之后的 column 上**（照妖巢 Task 5 教训）：
//    「露空列」在写入前就是需要墩的列，写入后必须是 0。写入前判会把正确实现判成 FAIL。
//
// ☠️ **「斑块中心」不是「第一个合法点」**：妖巢实测两者差 82~138 格。
//    本结构锚定 jungle.wz 纬度带、取要塞西缘再往西的第一块森林**质心**。
//
// ☠️ **斑块必须设 ≥100 粗筛格阈值**：不设会选到 1~2 格碎片（8×8 林地），
//    16×16 的祭坛放不进去 ⇒ 恒无解或落在森林边缘（反目标 A1）。
//
// 钉的是这几类静默缺陷：
//   · 方向判据抄成城东/城南 ⇒ 每个候选都被拒，所有 seed 返回 null（结构永不生成、无报错）
//   · 与丛林要塞/妖巢/废弃堡垒占地重叠（反目标 A3）
//   · baseY 漏 FLOOR_ROW 项 ⇒ 差几格、建筑被埋（妖巢实测 2653 格）
//   · 墩覆盖产物格 ⇒ 祭坛被 dirt 糊掉
//   · 地表权威有第二份 ⇒ 瞬移落点与真实地表差几格（玩家悬空/埋土）
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import {
  computeMysticalSiteAnchor, mysticalSiteCandidateValid, mysticalSiteBaseY,
  mysticalSiteOverlapsRegion, inMysticalSiteFootprint, clearMysticalSiteCache,
} from '../gen/structures/mystical-site.js';
import {
  mysticalSiteGeometry, mysticalSiteSurfaceYAt, fillMysticalSitePiers,
  inMysticalSiteVegZone, MYSTICAL_SITE_VEG_BAND,
} from '../gen/structures/mystical-site-terrain.js';
import {
  MYSTICAL_SITE_HALF_X, MYSTICAL_SITE_HALF_Z, MYSTICAL_SITE_FLOOR_ROW,
  MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX,
} from '../gen/structures/mystical-site-data.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from '../gen/structures/jungle-fortress.js';
import {
  computeWildenDenAnchor, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z,
} from '../gen/structures/wilden-den.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from '../gen/structures/ruined-citadel.js';
import { loadStructure, rasterizeStructure } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { getBiome } from '../gen/noise.js';
import { blockIndex, WORLD_MIN_Y, WORLD_MAX_Y } from '../voxel/constants.js';

/** 设计 §4.4 冻结表：[seed, wx, wz, baseY]（按真实占地 HX=HZ=7 实测） */
const FROZEN = [
  [12345, -908, 222, 12], [1, -1129, -2, 12], [42, -1171, -42, 12], [7, -1137, -7, 12],
  [99, -1229, -99, 12], [2024, -1269, 489, 12], [31337, -1049, 78, 12], [2, -1132, -2, 12],
];
const SEED = 12345;

test('mystical-site 占地常量: 16×16 偶数边长 ⇒ 本地坐标 [−7,8] 不对称', () => {
  assertEqual(MYSTICAL_SITE_HALF_X, 7, 'HALF_X=7（内容 bbox 16 宽）');
  assertEqual(MYSTICAL_SITE_HALF_Z, 7, 'HALF_Z=7');
  assertEqual(MYSTICAL_SITE_LOCAL_MIN, -7, '本地下界 −7');
  assertEqual(MYSTICAL_SITE_LOCAL_MAX, 8, '☠️ 本地上界 8（偶数边长不对称，不是 7）');
  assertEqual(MYSTICAL_SITE_FLOOR_ROW, 1, 'dirt 满铺底层就是地板 ⇒ FLOOR_ROW=1（不是妖巢的 5）');
});

test('mystical-site 选址: 8 seed 落点与冻结表逐个一致（确定性 + 跨机可复现）', () => {
  for (const [seed, wx, wz] of FROZEN) {
    clearMysticalSiteCache();
    const a = computeMysticalSiteAnchor(seed);
    assertNotNull(a, `seed ${seed} 必须有落点`);
    assertEqual(a.wx, wx, `seed ${seed} 的 wx`);
    assertEqual(a.wz, wz, `seed ${seed} 的 wz`);
  }
});

test('mystical-site 选址: 在丛林要塞**西侧**，且占地与要塞零重叠', () => {
  for (const [seed] of FROZEN) {
    const a = computeMysticalSiteAnchor(seed);
    const j = computeJungleFortressAnchor(seed);
    assertNotNull(a, `seed ${seed}`);
    assertNotNull(j, `seed ${seed} 必须有丛林要塞（它是参照物）`);
    assertTrue(a.wx + MYSTICAL_SITE_LOCAL_MAX < j.wx - JUNGLE_FORTRESS_HALF_X,
      `☠️ seed ${seed}: 祭坛东缘必须在要塞西缘之外（实测 ${a.wx} vs ${j.wx}）—— 抄成城东会让所有候选被拒`);
    assertTrue(Math.abs(a.wx - j.wx) > JUNGLE_FORTRESS_HALF_X + MYSTICAL_SITE_LOCAL_MAX,
      `seed ${seed}: x 向占地不得重叠`);
  }
});

test('mystical-site 选址: 与妖巢（城南）/ 废弃堡垒零重叠', () => {
  for (const [seed] of FROZEN) {
    const a = computeMysticalSiteAnchor(seed);
    const wd = computeWildenDenAnchor(seed);
    const cit = computeRuinedCitadelAnchor(seed);
    if (wd) {
      assertTrue(Math.abs(a.wx - wd.wx) > WILDEN_DEN_HALF_X + MYSTICAL_SITE_LOCAL_MAX ||
        Math.abs(a.wz - wd.wz) > WILDEN_DEN_HALF_Z + MYSTICAL_SITE_LOCAL_MAX,
        `seed ${seed}: 与妖巢占地重叠（用户明确要求分开）`);
    }
    if (cit) {
      assertTrue(Math.abs(a.wx - cit.wx) > RUINED_CITADEL_HALF_X + MYSTICAL_SITE_LOCAL_MAX ||
        Math.abs(a.wz - cit.wz) > RUINED_CITADEL_HALF_Z + MYSTICAL_SITE_LOCAL_MAX,
        `seed ${seed}: 与废弃堡垒占地重叠`);
    }
  }
});

test('mystical-site 选址: 占地逐格全 FOREST + 全干燥（落点在森林内部而非边缘）', () => {
  for (const [seed] of FROZEN) {
    const a = computeMysticalSiteAnchor(seed);
    for (let dz = MYSTICAL_SITE_LOCAL_MIN; dz <= MYSTICAL_SITE_LOCAL_MAX; dz++) {
      for (let dx = MYSTICAL_SITE_LOCAL_MIN; dx <= MYSTICAL_SITE_LOCAL_MAX; dx++) {
        assertEqual(getBiome(a.wx + dx, a.wz + dz, seed), 'FOREST',
          `seed ${seed} 占地 (${dx},${dz}) 必须是森林`);
      }
    }
    const v = mysticalSiteCandidateValid(a.wx, a.wz, seed);
    assertTrue(v.ok, `seed ${seed} 落点必须自洽通过判据（导出判据与搜索侧同源）`);
    assertTrue(v.span <= 6, `seed ${seed} 起伏应 ≤6（石墩方案的前提，实测 ${v.span}）`);
  }
});

test('mystical-site 选址: 同 seed 两次调用返回同一落点（memo 不污染）', () => {
  clearMysticalSiteCache();
  const a = computeMysticalSiteAnchor(SEED);
  const b = computeMysticalSiteAnchor(SEED);
  assertEqual(a.wx, b.wx, 'wx 幂等');
  assertEqual(a.wz, b.wz, 'wz 幂等');
});

test('mystical-site baseY: 8 seed 全部 = 12，且等于 max(nat)+1（colMinNy 恒 1 / FLOOR_ROW=1）', async () => {
  const data = await loadStructure('mysticalSite');
  const geo = mysticalSiteGeometry(data);
  for (const [seed, wx, wz, wantBaseY] of FROZEN) {
    const baseY = mysticalSiteBaseY(wx, wz, seed, geo);
    assertEqual(baseY, wantBaseY, `seed ${seed} 的 baseY`);
    let mx = -Infinity;
    for (const ck of geo.colMinNy.keys()) {
      const [px, pz] = ck.split(',').map(Number);
      const h = nativeHeightOf(wx + px, wz + pz, seed);
      if (h > mx) mx = h;
    }
    assertEqual(baseY, mx + 1,
      `☠️ seed ${seed}: colMinNy 恒 1 且 FLOOR_ROW=1 ⇒ baseY 必须恰好 max(nat)+1`);
  }
});

test('mystical-site baseY: 零埋判据 —— 每列最低产物实心必须高于该列自然地表', async () => {
  const data = await loadStructure('mysticalSite');
  const geo = mysticalSiteGeometry(data);
  for (const [seed, wx, wz] of FROZEN) {
    const baseY = mysticalSiteBaseY(wx, wz, seed, geo);
    for (const [ck, lo] of geo.colMinNy) {
      const [px, pz] = ck.split(',').map(Number);
      const nat = nativeHeightOf(wx + px, wz + pz, seed);
      const wy = baseY + (lo - MYSTICAL_SITE_FLOOR_ROW);
      assertTrue(wy > nat,
        `☠️ seed ${seed} 列(${px},${pz}) 产物最低实心 y=${wy} 必须 > 自然地表 ${nat}（否则被埋）`);
    }
  }
});

test('mystical-site 几何派生: 256 列 / colMinNy 恒 1 / 499 实心格（产物契约同源）', async () => {
  const data = await loadStructure('mysticalSite');
  const geo = mysticalSiteGeometry(data);
  assertEqual(geo.colMinNy.size, 256, '16×16 满铺 ⇒ 256 列');
  for (const lo of geo.colMinNy.values()) assertEqual(lo, 1, 'colMinNy 恒 1（dirt 满铺底层）');
  assertEqual(geo.solid.size, 499, '内容格 499（501 − 占位块 1 − 逻辑锚点 1）');
  assertEqual(geo.air.size, 0, '本结构无地下内腔，不该写空气格');
});

test('mystical-site 地表权威: 恒等于 nativeHeightOf（不做裙边，与 fillColumn 同口径）', () => {
  const a = computeMysticalSiteAnchor(SEED);
  for (const [dx, dz] of [[0, 0], [-7, -7], [8, 8], [40, 40]]) {
    const x = a.wx + dx, z = a.wz + dz;
    assertEqual(mysticalSiteSurfaceYAt(x, z, SEED, a), nativeHeightOf(x, z, SEED),
      `(${x},${z}) 地表权威必须与 fillColumn 同口径`);
  }
});

/** 手工 GEN + 光栅化 + 补墩（装配阶段是 Task 5，这里走等价路径） */
async function genWithPiers(reg, cx, cz, ctx) {
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, SEED, reg);
  carveCaves(col, SEED);
  const { anchor, data } = ctx;
  rasterizeStructure('mysticalSite', anchor.wx, anchor.floorY - (MYSTICAL_SITE_FLOOR_ROW - 1), anchor.wz,
    (wx, wy, wz, name, meta) => {
      const lx = wx - cx * 16, lz = wz - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) return;
      const id = reg.idOf(name);
      if (!id) return;
      col.blocks[blockIndex(lx, wy, lz)] = id;
      if (meta) col.meta[blockIndex(lx, wy, lz)] = meta;
    }, col, reg, SEED, false);
  fillMysticalSitePiers(col, anchor, SEED, reg, data);
  return col;
}

test('mystical-site 石墩: 补墩后占地内零露空列（判据落在写入之后）', async () => {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('mysticalSite');
  const geo = mysticalSiteGeometry(data);
  const bare = computeMysticalSiteAnchor(SEED);
  const anchor = { wx: bare.wx, wz: bare.wz, floorY: mysticalSiteBaseY(bare.wx, bare.wz, SEED, geo) };
  const ctx = { anchor, data };
  // 祭坛 16×16 跨 2×2 column，逐列全扫
  const cxLo = Math.floor((anchor.wx + MYSTICAL_SITE_LOCAL_MIN) / 16);
  const cxHi = Math.floor((anchor.wx + MYSTICAL_SITE_LOCAL_MAX) / 16);
  const czLo = Math.floor((anchor.wz + MYSTICAL_SITE_LOCAL_MIN) / 16);
  const czHi = Math.floor((anchor.wz + MYSTICAL_SITE_LOCAL_MAX) / 16);
  const cols = new Map();
  for (let cx = cxLo; cx <= cxHi; cx++) for (let cz = czLo; cz <= czHi; cz++) {
    cols.set(`${cx},${cz}`, await genWithPiers(reg, cx, cz, ctx));
  }
  let floating = 0;
  for (const [ck, minNy] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    const baseWy = anchor.floorY + (minNy - MYSTICAL_SITE_FLOOR_ROW);
    const nat = nativeHeightOf(wx, wz, SEED);
    // 从产物最低实心的下一格到自然地表之上，必须逐格实心（墩填满了）
    for (let wy = baseWy - 1; wy > nat; wy--) {
      if (col.blocks[blockIndex(lx, wy, lz)] === 0) floating++;
    }
  }
  assertEqual(floating, 0, '☠️ 补墩后不得有露空格（写入前判会把正确实现判成 FAIL）');
});

test('mystical-site 石墩: 永不覆盖产物格（祭坛不被 dirt 糊掉）', async () => {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('mysticalSite');
  const geo = mysticalSiteGeometry(data);
  const bare = computeMysticalSiteAnchor(SEED);
  const anchor = { wx: bare.wx, wz: bare.wz, floorY: mysticalSiteBaseY(bare.wx, bare.wz, SEED, geo) };
  const cx = Math.floor(anchor.wx / 16), cz = Math.floor(anchor.wz / 16);
  const col = await genWithPiers(reg, cx, cz, { anchor, data });
  const dirtId = reg.idOf('dirt');
  let clobbered = 0;
  for (const b of data.blocks) {
    const wx = anchor.wx + b.x, wz = anchor.wz + b.z;
    if (Math.floor(wx / 16) !== cx || Math.floor(wz / 16) !== cz) continue;
    const wy = anchor.floorY + (b.y - MYSTICAL_SITE_FLOOR_ROW);
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
    const id = col.blocks[blockIndex(wx - cx * 16, wy, wz - cz * 16)];
    const want = reg.idOf(b.type);
    if (id !== want) clobbered++;
  }
  assertEqual(clobbered, 0, '☠️ 产物格必须逐个保持自身类型（墩只能写 blocks[idx]===0 的格）');
  assertTrue(dirtId > 0, 'dirt 必须已登记（墩材质）');
});

test('mystical-site region 裁剪: 占地跨 2×2 region 时每个相交 region 都要携带', () => {
  const a = computeMysticalSiteAnchor(SEED);
  const rx = Math.floor(a.wx / 400), rz = Math.floor(a.wz / 400);
  assertTrue(mysticalSiteOverlapsRegion(a, rx, rz), '锚点所在 region 必须相交');
  // 逐格算真实相交集合，与函数结论对齐
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    const minX = a.wx + MYSTICAL_SITE_LOCAL_MIN, maxX = a.wx + MYSTICAL_SITE_LOCAL_MAX;
    const minZ = a.wz + MYSTICAL_SITE_LOCAL_MIN, maxZ = a.wz + MYSTICAL_SITE_LOCAL_MAX;
    const rMinX = (rx + dx) * 400, rMaxX = rMinX + 399;
    const rMinZ = (rz + dz) * 400, rMaxZ = rMinZ + 399;
    const want = minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
    assertEqual(mysticalSiteOverlapsRegion(a, rx + dx, rz + dz), want,
      `region(${rx + dx},${rz + dz}) 相交判定必须与逐格 AABB 一致`);
  }
});

test('mystical-site 占地判据: 边界内 true / 边界外 false（唯一权威）', () => {
  const a = computeMysticalSiteAnchor(SEED);
  assertTrue(inMysticalSiteFootprint(a.wx, a.wz, [a]), '中心在占地内');
  assertTrue(inMysticalSiteFootprint(a.wx + MYSTICAL_SITE_LOCAL_MAX, a.wz + MYSTICAL_SITE_LOCAL_MAX, [a]),
    '本地上界 (8,8) 在占地内');
  assertTrue(!inMysticalSiteFootprint(a.wx + MYSTICAL_SITE_LOCAL_MAX + 1, a.wz, [a]),
    '超出上界一格必须在占地外');
  assertTrue(!inMysticalSiteFootprint(a.wx, a.wz, []), '空锚点集恒 false');
  assertTrue(!inMysticalSiteFootprint(a.wx, a.wz, null), 'null 恒 false');
});

test('mystical-site 植被管理区: 比占地大 VEG_BAND，防树冠打穿围栏', () => {
  const a = computeMysticalSiteAnchor(SEED);
  assertTrue(MYSTICAL_SITE_VEG_BAND > 0, '管理区必须外延（树冠半径 ≤3）');
  assertTrue(inMysticalSiteVegZone(a.wx, a.wz, [a]), '中心在管理区内');
  const edge = MYSTICAL_SITE_LOCAL_MAX + MYSTICAL_SITE_VEG_BAND;
  assertTrue(inMysticalSiteVegZone(a.wx + edge, a.wz, [a]), '管理区边界内');
  assertTrue(!inMysticalSiteVegZone(a.wx + edge + 1, a.wz, [a]), '超出管理区一格在外');
  assertTrue(!inMysticalSiteFootprint(a.wx + edge, a.wz, [a]),
    '☠️ 管理区 ≠ 占地：两个判据必须分开（撒布剔除用占地）');
});
