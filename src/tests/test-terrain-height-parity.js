// src/tests/test-terrain-height-parity.js — 「填列高度」与「整形/清除高度」必须同口径
//
// ## 这条不变式为什么需要单独一份判据
//
// `fillColumn`（gen/terrain.js）按 **nativeHeightOf** 预填整列；而城市/地标的整形与
// 「清除自然残留」是**覆写**语义，它们的上下界必须读同一个高度函数，否则差几格就漏几格。
//
// 2026-11-30 用户实玩报告（seed 11726175，城内 (233,432)）：`generateCity` 的清除上界
// 写的是 `generateHeight`（=13），而 `fillColumn` 填到 `nativeHeightOf`（=14）
// ⇒ y=14 那格 grass 永远擦不到，城市地表在 y=2 ⇒ 悬着一块 12 格高的草皮板。
// 全城实测 1834 格（分阶段快照归因），冰封山 1314 格、金字塔 897 格、围场 1634 格同形态；
// 丛林要塞则是另一种形态：它的 surfaceYAt 是植被基点权威，旧口径把 108 格草/花/树
// 写进真实地表**里**（裙边/墩本身零方块变化 —— 实测 pier+skirt 逐格相同）。
//
// ☠️ **既有 test-landmarks 的残丘用例抓不到它**：那份用例的断言上界**也**写
// `generateHeight` —— 判据与被测代码共用同一个错误假设，`[sy+1, gh]` 区间确实干净，
// 看不见 `gh+1 .. nh` 那一层。实测盲区：seed 12345 有 822 格、seed 11726175 有 12175 格。
// ⇒ 本文件的断言上界一律取 **nativeHeightOf**（= fillColumn 的真实填充上界）。
//
// ☠️ **夹具必须满足 `nh > gh`**（native 真的借了地并抬升）。否则两个口径逐位相等，
// 用例恒真、对「口径错」零判别力 —— 这正是既有夹具 (32,-107)/(52,222) 的处境。
// 每条用例都显式断言这个前提。
//
// ☠️ **雪原夹具不能选 region(1,1)**：它查询域里 region(1,0) 的 snowLandSuppressedByTarn
// 为 true，而那份 layout 的雪原中心与 (1,1) 只差一个 LANDMARK_OFFSET ⇒ 逐格命中同一批格
// 却整座跳过，实测会把夹具点的雪面又盖回自然草。选夹具时逐 region 验过「查询域内无雪压」。
//
// ☠️ **雪原的真实写入顶格是 `max(h, finalSurfaceY)`**（generateSnowLand 的 fillEndY），
// 不是纯函数 snowLandSurfaceY 返回的 finalSurfaceY —— heightOffset 为负（压低）时差一格。
//
// Worker 同构层的纯函数 + 真实 GEN 管线（fillColumn → carveCaves → applyStructures），
// 无 DOM、无 three ⇒ Node 轻档可跑。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { blockIndex, SEA_Y } from '../voxel/constants.js';
import { fillColumn, generateHeight, generateHeightForBiome } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import {
  getCityInfo, getCityFinalSurfaceY, generateCity, makeColumnSetter,
  getSnowLandInfo, snowLandSurfaceY, getFrozenMountainInfo, frozenMountainSurfaceY,
} from '../gen/structures/landmarks.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { computeArenaAnchor } from '../gen/structures/arena.js';
import { computeJungleFortressAnchor } from '../gen/structures/jungle-fortress.js';
import { inJungleFortressTerraform } from '../gen/structures/jungle-fortress-terrain.js';

/** 用户报告的 seed（城内 (233,432) 残丘）。既有默认 seed 12345 也各留一条，防守旧存档。 */
const SEED_REPORT = 11726175;
const SEED_DEFAULT = 12345;

const _regPromise = buildDefaultRegistry();
const _layoutCache = new Map();

function layoutsFor(cx, cz, seed) {
  return neighborRegionKeys(cx, cz).map((key) => {
    const k = `${seed}|${key}`;
    if (!_layoutCache.has(k)) {
      const [rx, rz] = key.split(',').map(Number);
      _layoutCache.set(k, computeRegionLayout(rx, rz, seed));
    }
    return _layoutCache.get(k);
  });
}

/** 与 world-worker 真实 GEN 同口径（不含 edits/light —— 它们不改方块 id） */
async function genColumn(cx, cz, seed) {
  const reg = await _regPromise;
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, seed, reg);
  carveCaves(col, seed);
  await applyStructuresToColumn(col, seed, reg, layoutsFor(cx, cz, seed));
  return col;
}

const getAt = (col, wx, wy, wz) =>
  col.blocks[blockIndex(wx - col.cx * 16, wy, wz - col.cz * 16)];

/** 前提断言：native 真的借地抬升了（否则该点对「口径错」零判别力） */
function assertBorrowed(wx, wz, seed) {
  const gh = generateHeight(wx, wz, seed);
  const nh = nativeHeightOf(wx, wz, seed);
  assertTrue(nh > gh, `夹具前提：(${wx},${wz}) nativeHeightOf(${nh}) 必须 > generateHeight(${gh})`);
  return { gh, nh };
}

// ---------------------------------------------------------------------------
// ① 城市：清除上界 = fillColumn 的填充上界
// ---------------------------------------------------------------------------

test('城市残丘清除上界 = nativeHeightOf：用户报告点 (233,432) 地表上方全空', async () => {
  const wx = 233, wz = 432;
  const { nh } = assertBorrowed(wx, wz, SEED_REPORT);
  const city = computeRegionLayout(0, 0, SEED_REPORT).city;
  const ci = getCityInfo(wx, wz, city);
  assertNotNull(ci, '报告点必须在城市 bounds 内');
  const sy = getCityFinalSurfaceY(wx, wz, ci, SEED_REPORT);
  assertTrue(nh > sy, `夹具前提：自然高度 ${nh} 必须高于城市地表 ${sy}`);

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_REPORT);
  const reg = await _regPromise;
  for (let y = sy + 1; y <= nh; y++) {
    assertEqual(getAt(col, wx, y, wz), 0,
      `(${wx},${y},${wz}) 必须已清除，实得 ${reg.nameOf(getAt(col, wx, y, wz))}`);
  }
});

test('城市残丘清除上界 = nativeHeightOf：默认 seed 城内点 (242,312)', async () => {
  const wx = 242, wz = 312;
  const { nh } = assertBorrowed(wx, wz, SEED_DEFAULT);
  const city = computeRegionLayout(0, 0, SEED_DEFAULT).city;
  const ci = getCityInfo(wx, wz, city);
  assertNotNull(ci, '夹具点在城市内');
  const sy = getCityFinalSurfaceY(wx, wz, ci, SEED_DEFAULT);
  assertTrue(nh > sy, `夹具前提：${nh} > ${sy}`);
  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_DEFAULT);
  for (let y = sy + 1; y <= nh; y++) {
    assertEqual(getAt(col, wx, y, wz), 0, `(${wx},${y},${wz}) 必须已清除`);
  }
});

test('城市过渡带：混合后的地表不得高于 nativeHeightOf（否则地表上方留自然层）', async () => {
  // 过渡带的 naturalH 是混合基准：读旧口径会让 surfaceY 停在 gh，
  // 而 fillColumn 填到 nh ⇒ 顶上那层自然方块既没被覆写也没被清除。
  const wx = -65, wz = 212;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_REPORT);
  const city = computeRegionLayout(0, 0, SEED_REPORT).city;
  const ci = getCityInfo(wx, wz, city);
  assertNotNull(ci, '夹具点在城市内');
  assertTrue(ci.isTransition, '夹具点必须在过渡带');

  // 只跑城市整形（隔离结构阶段的合法写入），与 generateCity 的生产调用同参
  const reg = await _regPromise;
  const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, SEED_REPORT, reg);
  carveCaves(col, SEED_REPORT);
  generateCity(wx, wz, generateHeightForBiome(wx, wz, SEED_REPORT, 'CITY'),
    ci, makeColumnSetter(col, reg), SEED_REPORT);

  const sy = getCityFinalSurfaceY(wx, wz, ci, SEED_REPORT);
  assertTrue(sy >= nh,
    `过渡带地表 ${sy} 必须 >= nativeHeightOf(${nh})（旧口径 generateHeight=${gh} 会停在低一格）`);
  for (let y = sy + 1; y <= nh; y++) {
    assertEqual(getAt(col, wx, y, wz), 0, `(${wx},${y},${wz}) 不得有自然残留`);
  }
});

// ---------------------------------------------------------------------------
// ② 地标整形：整形基准 h = fillColumn 的填充上界
// ---------------------------------------------------------------------------

test('冰封山过渡带：整形到 nativeHeightOf，顶格是 snow_grass 而非残留 grass', async () => {
  const wx = -362, wz = 773;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_REPORT);
  const fm = computeRegionLayout(-1, 1, SEED_REPORT).frozenMountain;
  const info = getFrozenMountainInfo(wx, wz, fm, SEED_REPORT);
  assertNotNull(info, '夹具点必须在冰封山内');
  assertEqual(info.zone, 'transition', '夹具点是过渡带（layerHeight=0，整形高度就是 h 本身）');
  assertEqual(frozenMountainSurfaceY(gh, info), gh, '旧口径下整形高度停在 gh');
  assertEqual(frozenMountainSurfaceY(nh, info), nh, '新口径下整形高度到 nh');

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_REPORT);
  const reg = await _regPromise;
  assertEqual(getAt(col, wx, nh, wz), reg.idOf('snow_grass'),
    `(${wx},${nh},${wz}) 必须是雪原地表，实得 ${reg.nameOf(getAt(col, wx, nh, wz))}`);
});

test('雪原过渡带：整形到 nativeHeightOf，顶格自然草被覆写成雪面', async () => {
  // ⚠️ 夹具取 region(-2,-1) 而不是 (1,1)：后者的查询域里 region(1,0) 的
  // `snowLandSuppressedByTarn` 为 true，而那份 layout 的雪原中心与 (1,1) 只差一个
  // LANDMARK_OFFSET ⇒ 逐格命中同一批格却整座跳过，实测会把夹具点的雪面又盖回自然草。
  //
  // ⚠️ **雪原的真实地表是 `fillEndY = max(h, finalSurfaceY)`**（generateSnowLand），
  // 不是纯函数 `snowLandSurfaceY` 返回的 finalSurfaceY —— heightOffset 为负（压低）时
  // 两者差一格。本例 ho=-1 ⇒ finalSurfaceY=6、fillEndY=7=nh，故断言 nh 那格是雪面。
  const wx = -338, wz = -153;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_DEFAULT);
  const sl = computeRegionLayout(-2, -1, SEED_DEFAULT).snowLand;
  const info = getSnowLandInfo(wx, wz, sl, SEED_DEFAULT);
  assertNotNull(info, '夹具点必须在雪原内');
  assertEqual(info.zone, 'transition', '夹具点是过渡带');
  assertTrue(snowLandSurfaceY(nh, info) > snowLandSurfaceY(gh, info),
    '夹具前提：两种口径的整形高度必须不同（否则用例恒真）');

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_DEFAULT);
  const reg = await _regPromise;
  assertEqual(getAt(col, wx, nh, wz), reg.idOf('snow_grass'),
    `(${wx},${nh},${wz}) 自然顶格必须已被雪原覆写，实得 ${reg.nameOf(getAt(col, wx, nh, wz))}`);
});

test('城外金字塔过渡带：整形到 nativeHeightOf，顶格不是残留 grass', async () => {
  const wx = 316, wz = 591;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_DEFAULT);
  const layout = computeRegionLayout(0, 1, SEED_DEFAULT);
  assertNotNull(layout.pyramid, 'region(0,1) 必须有金字塔');
  assertNull_city(wx, wz);
  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_DEFAULT);
  const reg = await _regPromise;
  assertTrue(getAt(col, wx, nh, wz) !== reg.idOf('grass'),
    `(${wx},${nh},${wz}) 不得是自然残留 grass（旧口径 generateHeight=${gh} 擦不到它）`);
  assertTrue(getAt(col, wx, nh, wz) !== 0, `(${wx},${nh},${wz}) 必须被金字塔整形覆写（非空气）`);
});

/** 金字塔夹具必须在城外（城内会走 city 分支，测不到金字塔口径） */
function assertNull_city(wx, wz) {
  const city = computeRegionLayout(0, 0, SEED_DEFAULT).city;
  assertEqual(getCityInfo(wx, wz, city), null, '金字塔夹具点必须在城市 bounds 之外');
}

// ---------------------------------------------------------------------------
// ③ 植被挂载点：pointContext 的 surfaceY 必须与整形后的真实地表一致
// ---------------------------------------------------------------------------

test('冰封山核心：雪树植根于整形后的地表（不是低一格的旧口径地表）', async () => {
  const wx = -242, wz = -105;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_DEFAULT);
  const fm = computeRegionLayout(-1, -1, SEED_DEFAULT).frozenMountain;
  const info = getFrozenMountainInfo(wx, wz, fm, SEED_DEFAULT);
  assertNotNull(info, '夹具点在冰封山内');
  assertEqual(info.zone, 'core', '夹具点是核心区（有雪树落点）');
  const syOld = frozenMountainSurfaceY(gh, info);
  const syNew = frozenMountainSurfaceY(nh, info);
  assertTrue(syNew > syOld, `夹具前提：整形高度须随口径变化（${syOld} → ${syNew}）`);

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_DEFAULT);
  const reg = await _regPromise;
  assertEqual(getAt(col, wx, syNew, wz), reg.idOf('snow_grass'),
    `(${wx},${syNew},${wz}) 应是整形后的雪面`);
  assertEqual(getAt(col, wx, syNew + 1, wz), reg.idOf('birch_log'),
    `树干必须落在 snow_grass 之上（${syNew + 1}），实得 ${reg.nameOf(getAt(col, wx, syNew + 1, wz))}`);
});

test('雪原核心：雪树植根于整形后的地表（不是低一格的旧口径地表）', async () => {
  // 夹具选 ho=0 的格（finalSurfaceY == fillEndY == nh），避开雪原压低档下
  // 「纯函数返回值 ≠ 真实写入顶格」的口径差（见上一条用例注释）。
  const wx = -316, wz = -123;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_DEFAULT);
  const sl = computeRegionLayout(-2, -1, SEED_DEFAULT).snowLand;
  const info = getSnowLandInfo(wx, wz, sl, SEED_DEFAULT);
  assertNotNull(info, '夹具点在雪原内');
  assertEqual(info.zone, 'core', '夹具点是核心区');
  const syOld = snowLandSurfaceY(gh, info);
  const syNew = snowLandSurfaceY(nh, info);
  assertTrue(syNew > syOld, `夹具前提：整形高度须随口径变化（${syOld} → ${syNew}）`);
  assertEqual(syNew, nh, '夹具前提：本格 ho=0，纯函数返回值即真实顶格');

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_DEFAULT);
  const reg = await _regPromise;
  assertEqual(getAt(col, wx, syNew, wz), reg.idOf('snow_grass'), `(${wx},${syNew},${wz}) 应是雪面`);
  assertEqual(getAt(col, wx, syNew + 1, wz), reg.idOf('birch_log'),
    `树干必须落在 snow_grass 之上（${syNew + 1}），实得 ${reg.nameOf(getAt(col, wx, syNew + 1, wz))}`);
});

// ---------------------------------------------------------------------------
// ④ 围场（城门竞技场）：清沙丘上界 = fillColumn 的填充上界
// ---------------------------------------------------------------------------

test('围场清沙丘上界 = nativeHeightOf：产物内容以上到自然地表之间全空', async () => {
  // seed 11726175 的围场占地内实测 1634 格漏清（默认 seed 12345 为 0 ⇒ 必须换 seed）。
  const data = await loadStructure('arenaGrass');
  const a = computeArenaAnchor(SEED_REPORT);
  assertNotNull(a, 'seed 11726175 必须有围场锚点（否则本用例恒真）');
  const wx = 208, wz = 541;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_REPORT);
  assertTrue(nh > a.floorY, `夹具前提：自然高度 ${nh} 高于地板 ${a.floorY}`);

  // 产物在该列的最高层（排除栏杆/干草柱等合法内容），与 test-arena-gen 同口径
  const topOf = new Map();
  for (const b of data.blocks) {
    const k = `${b.x},${b.z}`;
    if ((topOf.get(k) ?? -Infinity) < b.y) topOf.set(k, b.y);
  }
  const row = topOf.get(`${wx - a.wx},${wz - a.wz}`) ?? data.floorRow;
  const contentTopY = a.floorY + (row - data.floorRow);
  assertTrue(nh > contentTopY, `夹具前提：自然高度 ${nh} 必须高于产物内容顶 ${contentTopY}`);

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_REPORT);
  const reg = await _regPromise;
  for (let y = contentTopY + 1; y <= nh; y++) {
    assertEqual(getAt(col, wx, y, wz), 0,
      `(${wx},${y},${wz}) 必须已清空，实得 ${reg.nameOf(getAt(col, wx, y, wz))}（旧上界 gh=${gh}）`);
  }
});

test('丛林要塞：单格植被长在真实地表之上（不是埋在草里）', async () => {
  // 同一根因的第 4 处落点：`jungleFortressSurfaceYAt` 是植被基点的唯一权威，
  // 它读旧口径 ⇒ 草/花/树被写到真实地表**里**而不是之上。
  // 单变量对照实测（HEAD 版 vs 改后版，只差 nat 口径）：
  //   (-476,213) oxeye_daisy  HEAD 在 y=7（= nh，grass 那一格）/ 改后在 y=8（grass 之上）。
  //   管理区内共 108 格植被受影响。
  // ⚠️ **不要拿「顶格是不是 grass」当判据**：裙边按设计只在 T>nat 时写，
  //    T==nat 的格顶格本就是自然草（实测 1123 格）—— 那是正确地形，不是残留。
  const wx = -476, wz = 213;
  const { gh, nh } = assertBorrowed(wx, wz, SEED_REPORT);
  const a = computeJungleFortressAnchor(SEED_REPORT);
  assertNotNull(a, 'seed 11726175 必须有丛林要塞锚点');
  assertTrue(inJungleFortressTerraform(wx, wz, [a]), '夹具点必须在植被管理区内');

  const col = await genColumn(Math.floor(wx / 16), Math.floor(wz / 16), SEED_REPORT);
  const reg = await _regPromise;
  assertEqual(getAt(col, wx, nh, wz), reg.idOf('grass'),
    `(${wx},${nh},${wz}) 应是真实地表草（旧口径 gh=${gh}）`);
  assertEqual(getAt(col, wx, nh + 1, wz), reg.idOf('oxeye_daisy'),
    `花必须在草之上（${nh + 1}），实得 ${reg.nameOf(getAt(col, wx, nh + 1, wz))}`);
});

// ---------------------------------------------------------------------------
// ⑤ 不变式本体：两套口径在 native 借地格上确实不同（防守「夹具恒真」）
// ---------------------------------------------------------------------------

test('口径分歧真实存在：城内 native 借地格上 nativeHeightOf > generateHeight 的样本量', () => {
  // 这条不是测实现，是测「上面那些用例的夹具有判别力」——
  // 若将来 native 档被删/系数改成 1，分歧消失，上面的用例会静默变成恒真。
  const city = computeRegionLayout(0, 0, SEED_REPORT).city;
  let diverged = 0, aboveSurface = 0;
  for (let x = city.minX; x <= city.maxX; x += 3) {
    for (let z = city.minZ; z <= city.maxZ; z += 3) {
      const gh = generateHeight(x, z, SEED_REPORT);
      const nh = nativeHeightOf(x, z, SEED_REPORT);
      if (nh <= gh) continue;
      diverged++;
      const ci = getCityInfo(x, z, city);
      if (nh > getCityFinalSurfaceY(x, z, ci, SEED_REPORT)) aboveSurface++;
    }
  }
  assertTrue(diverged > 500, `城内口径分歧格数须 > 500（实得 ${diverged}）`);
  assertTrue(aboveSurface > 500, `其中高于城市地表的须 > 500（实得 ${aboveSurface}）`);
});

test('海面判据不受口径影响：湿/干判定在两口径下逐格一致', () => {
  // 水面遮罩（render/ocean-mask.js）与沉船选址读 generateHeight。
  // native 档最大高差 1 格，实测 144 万取样零翻转 —— 这条钉住它，
  // 将来若调 TAIGA_OFFSET/SNOW_FACTOR 让翻转出现，这里先红。
  let flipped = 0, n = 0;
  for (let x = -600; x <= 600; x += 7) {
    for (let z = -600; z <= 600; z += 7) {
      const gw = generateHeight(x, z, SEED_REPORT) < SEA_Y;
      const nw = nativeHeightOf(x, z, SEED_REPORT) < SEA_Y;
      if (gw !== nw) flipped++;
      n++;
    }
  }
  assertTrue(n > 20000, `样本量足够（实得 ${n}）`);
  assertEqual(flipped, 0, `湿/干判定翻转格数须为 0（实得 ${flipped}）`);
});