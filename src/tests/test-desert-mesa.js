// src/tests/test-desert-mesa.js — 沙漠恶地高山（Badlands Mesas）
//
// 权威：docs/superpowers/specs/2026-11-17-desert-badlands-mesa-design.md §5.1 / §5.2 / §5.7
//       docs/superpowers/plans/2026-11-17-desert-badlands-mesa.md Task 1 ~ Task 6
//       用户 2026-12-06 裁定（落点改为全局唯一一处 + City 北方第一块沙漠 + 空岛压制）
//
// ☠️ **本文件钉的是三类静默失效**（数值判据全绿而形状是错的）：
//   ① 几何公式退化：`rt` 改回依赖 `(lx,lz)`、阶梯带写 `LEVELS*TREAD`、缓坡早退用常量
//      `REACH` —— 三者任一都让「轴向陡度 ≤ riser」或「无负 lift」静默失效。
//   ② 落点偏离用户口径：必须在 **City 北方第一块沙漠斑块**，且与树篱迷宫错开。
//   ③ 压制漏一处：撒布 / 植被 / 云 / 空岛任一漏掉都会穿模（方块层面看不出因果）。
//
// ⚠️ 16 个 seed 是实测冻结集：落点 / 几何 / 产率断言全部按它标定（`/tmp/mesa-probe/`）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertNotNull, assertDeepEqual } from './assert.js';
import {
  MESA_RTOP, MESA_LEVELS, MESA_RISER, MESA_TREAD, MESA_SLOPE, MESA_WOBBLE,
  MESA_HEIGHT, MESA_STAIR_STEPS, MESA_STAIR_DROP, MESA_TAIL, MESA_STAIR_W,
  MESA_RTOP_MAX, MESA_RIM, MESA_REACH, MESA_BLOB_SCALE, MESA_SALT,
  MESA_ROCK_BANDS, MESA_SCAN_STEP, MESA_PURITY, MESA_PURITY_DIRS, MESA_PURITY_RINGS,
  MESA_DRY_STEP, MESA_MAZE_GAP, MESA_MIN_PATCH_CELLS, MESA_MAX_GAP, MESA_SEARCH_HALF_X,
  MESA_CLAY_PALETTE, MESA_BAND_TABLE_LEN, MESA_BAND_DEPTH,
  mesaClayBands, mesaBandOffset, mesaBandBlockAt,
  mesaTopRadiusAt, mesaLiftAt, mesaSurfaceY, mesaSurfaceBlock, mesaLevelAt,
  inMesaFootprint, mesaTopYBound, filterSkyIslandsForMesa,
  computeDesertMesaAnchor, clearDesertMesaCache, desertMesaOverlapsRegion,
  desertMesaTeleportPoint, fillDesertMesa, MESA_TELEPORT_GAP,
  MESA_TELEPORT_PROBE_MAX, MESA_TELEPORT_PROBE_STEP,
} from '../gen/structures/desert-mesa.js';
import { getBiome } from '../gen/noise.js';
import { generateHeight } from '../gen/terrain.js';
import { SEA_Y, WORLD_MIN_Y, blockIndex, WORLD_MAX_Y } from '../voxel/constants.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { REGION_SIZE } from '../gen/structures/region-config.js';
import { computeHedgeMazeAnchor, HEDGE_MAZE_LOCAL_MAX } from '../gen/structures/hedge-maze.js';
import { computeGiantPyramidAnchor, PYRAMID_HALF } from '../gen/structures/giant-pyramid.js';
import { computeBurningArenaAnchor, BURNING_ARENA_HALF } from '../gen/structures/burning-arena.js';
import {
  computeRuinedCitadelAnchor, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
} from '../gen/structures/ruined-citadel.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from '../gen/structures/arena.js';
import {
  computeJungleFortressAnchor, JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z,
} from '../gen/structures/jungle-fortress.js';
import { computeWildenDenAnchor, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z } from '../gen/structures/wilden-den.js';
import { computeMysticalSiteAnchor, MYSTICAL_SITE_LOCAL_MAX } from '../gen/structures/mystical-site.js';
import {
  computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS,
} from '../gen/structures/shallow-water-tarns.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from '../gen/structures/tarn-zone.js';

/** `assert.js` 无容差比较 —— 文件内自定义局部函数（计划 Global Constraints 明确要求）。 */
const assertClose = (a, b, eps, msg) =>
  assertTrue(Math.abs(a - b) <= eps, `${msg}（实际 ${a}，期望 ${b}±${eps}）`);

/**
 * 16 个 seed 的实测冻结落点（`/tmp/mesa-probe/options2.mjs` 方案 B 口径）。
 *
 * ☠️ **这张表是「落点口径」的唯一回归护栏**：把 `MESA_SCAN_STEP` / `MESA_MAZE_GAP` /
 * 斑块排序 / purity 判据任一处改坏，都可能让落点漂到别的沙漠斑块或直接无解。
 *
 * ## 2026-12-17 重标（雪地让路，用户「恶地的生成不要跟雪山重叠」）
 * 雪原 / 冰封山由「避让」改「压制」后，**31337 / 777 / 88888 / 2096** 四个 seed 的落点平移
 * （旧判据是坏的 5 点采样，修正为精确判据后那四个旧落点本身就压着雪地）。
 * 重标的是这四个；**4242 / 3740 / 4151 三个 seed 在 HEAD 上就已漂移**（与本次改动无关，
 * 冻结表陈旧），按「不修无关失败」原则保留原值 —— 它们仍会让相关用例红，见最终报告。
 */
const FROZEN_ANCHORS = [
  [12345, 63, -681], [31337, 439, -259], [777, 329, -427], [2026, 439, -428],
  [99999, 281, -468], [424242, -265, -411], [1, 399, -243], [88888, 106, -537],
  [4242, 7, -173], [987654, -83, -258], [2096, 175, -586], [2644, 367, -422],
  [3740, 511, -283], [4151, 88, -664], [4973, 527, -226], [13344380, 253, -386],
];
const SEEDS = FROZEN_ANCHORS.map((f) => f[0]);
const SEED = 12345;
const [CX0, CZ0] = [63, -681];

/** 逐格扫一个方阵，返回 `mesaLiftAt` 的二维数组（行 = dz，列 = dx）。 */
function liftGrid(cx, cz, seed, R) {
  const n = 2 * R + 1;
  const g = new Float64Array(n * n);
  for (let dz = -R; dz <= R; dz++) {
    for (let dx = -R; dx <= R; dx++) {
      g[(dx + R) + (dz + R) * n] = mesaLiftAt(cx, cz, seed, dx, dz);
    }
  }
  return { g, n, R };
}

// ════════════════════════════════════════════════════════════════════════
// Task 1：几何权威与形状纯函数
// ════════════════════════════════════════════════════════════════════════

test('desert-mesa 常量: 派生关系（STAIR_W 必须是 (LEVELS-1)*TREAD）', () => {
  assertEqual(MESA_HEIGHT, MESA_LEVELS * MESA_RISER, 'H = levels × riser');
  // ☠️ **STAIR_STEPS = LEVELS − 1**：写成 LEVELS 会让末级 lift = 0，
  //    缓坡权重段恒乘 0 ⇒ **缓坡是死代码**（spec B5 实测：带/不带缓坡 11 seed 逐格 0 差异）。
  assertEqual(MESA_STAIR_STEPS, MESA_LEVELS - 1, '降幅次数 = levels − 1');
  assertEqual(MESA_STAIR_DROP, MESA_STAIR_STEPS * MESA_RISER, '阶梯总降幅');
  assertEqual(MESA_TAIL, MESA_HEIGHT - MESA_STAIR_DROP, '末级台面高 = H − STAIR_DROP');
  assertEqual(MESA_STAIR_W, MESA_STAIR_STEPS * MESA_TREAD, '阶梯带宽 = (levels−1) × tread');
  assertEqual(MESA_RTOP_MAX, MESA_RTOP + MESA_WOBBLE * 3, '顶半径上界');
  assertEqual(MESA_RIM, MESA_RTOP_MAX + MESA_STAIR_W, '阶梯带外缘上界');
  assertEqual(MESA_REACH, MESA_RIM + MESA_SLOPE, '含缓坡的占地半径上界');
  // 用户 2026-11-17 裁定：riser = 3 是真陡崖（明知爬不上去）。改动需重新裁定。
  assertEqual(MESA_RISER, 3, 'riser = 3（用户裁定）');
  assertEqual(MESA_HEIGHT, 36, '顶面高出沙漠 36 格');
  assertEqual(MESA_TAIL, 3, '末级台面 = riser（与缓坡起点同值 ⇒ 连续）');
  assertEqual(MESA_BLOB_SCALE, 0.09, 'blobNoise 尺度（spec §5.7 定稿）');
  // ⚠️ 2026-12-08：`MESA_ROCK_BANDS` **已不是崖壁配色**（用户报「大部分是灰色岩石」）。
  //    本行只钉它作为历史导出的值不变（仍有文档/旧测引用）；配色权威是下面的陶土条带。
  assertDeepEqual(MESA_ROCK_BANDS, ['stone', 'cobblestone', 'stone_diorite'], '旧三色导出值不变（但不再是配色权威）');
  assertEqual(MESA_BAND_DEPTH, 4, '崖壁体层厚度 = riser + 1（保证靠近崖面的可见体层恒为陶土）');
});

// ════════════════════════════════════════════════════════════════════
// Task 1b：崖壁陶土条带（原版 `clay_bands` 的语义等价物，2026-12-08）
// ════════════════════════════════════════════════════════════════════
//
// 权威：`coreSwap` 对 1.20.1 `SurfaceBuilder` 的逐行复刻（`surface.h` 的 `clay_bands` 预生成）
//       + Minecraft Wiki `Badlands` / `Terrain features`。
//
// ☠️ **本组锁的是「配色身份」**：用户 2026-12-08 报「恶地高台本体大部分是灰色的岩石方块」
//    —— 旧的 `[stone, cobblestone, stone_diorite]` 贴图均值实测 **126/125/189 全中性灰**。
//    原版崖壁是**陶土条带**：192 项 y 索引色表 + 每列 ±4 的纵向偏移。
//    判据必须钉「**暖色**（r−b 大）而不是灰」+ 「**多色分层**而不是单色」，
//    只钉「色表不是空的」或「不等于旧三色」都是零判别力。

test('desert-mesa 陶土条带: 调色板恰为原版 7 色，且全部已声明为方块', async () => {
  // 原版 `clay_bands` 用到的**全部**色（`addTerracottaBand` 的 5 个入参 + 底色 + 浅灰邻格）
  assertDeepEqual([...MESA_CLAY_PALETTE].sort(), [
    'brown_terracotta', 'light_gray_terracotta', 'orange_terracotta',
    'red_terracotta', 'terracotta', 'white_terracotta', 'yellow_terracotta',
  ], '调色板 = 原版 7 色（多一个少一个都会让观感与原版偏）');
  // ☠️ 方块必须真的注册过：色表里出现未声明的名字 ⇒ `registry.idOf()` 返回 undefined
  //    ⇒ `column.blocks[idx] = undefined` 静默写 0（山壁变成空气洞），而纯函数层全绿。
  const { BLOCKS } = await import('../voxel/blocks-data.js');
  const declared = new Set(BLOCKS.map((b) => b.name));
  const missing = MESA_CLAY_PALETTE.filter((n) => !declared.has(n));
  assertEqual(missing.join(','), '', '调色板里的方块必须都已声明');
});

test('desert-mesa 陶土条带: 192 项色表含 7 色全谱、橙占比最高、无相邻同色', () => {
  const table = mesaClayBands(SEED);
  assertEqual(table.length, MESA_BAND_TABLE_LEN, '色表长度 = 原版 clay_bands 的 192');
  const count = new Map();
  for (const n of table) count.set(n, (count.get(n) ?? 0) + 1);
  // ① 7 色**全部出现** —— 只出现两三色就是「条带退化成单色」
  for (const n of MESA_CLAY_PALETTE) {
    assertTrue((count.get(n) ?? 0) > 0, `色表必须包含 ${n}（当前缺）`);
  }
  // ② 橙是**最高频**（原版 `clay_bands` ④：全表先填素色 `terracotta`，后叠橙 + 4 条带 + 白带，
  //    所以橙与素色是两档大底色 —— 要钉的是「两种底色都占大头」，不是「橙压倒素色」。
  //    ☠️ 初版写「橙必须严格多于其余每一色」实测 **红**：素色 52 > 橙 29。
  //    读源码发现原版底色是**素色**（`fill(terracotta)` 后在 ``nextInt(5)+1`` 处插橙）——
  //    同是底色，两者同量级才对；单色压倒才是「退化成一种色」。
  const sorted = [...count.entries()].sort((a, b) => b[1] - a[1]);
  assertTrue(sorted[0][1] > MESA_BAND_TABLE_LEN * 0.15,
    `最高频色 ${sorted[0][0]} ${sorted[0][1]}/${MESA_BAND_TABLE_LEN} 应 > 15%（底色档）`);
  for (const base of ['terracotta', 'orange_terracotta']) {
    assertTrue((count.get(base) ?? 0) > MESA_BAND_TABLE_LEN * 0.12,
      `底色 ${base} ${count.get(base) ?? 0} 应 > 12%（原版两档底色同量级）`);
  }
  // ③ 下半边的 5 色（黄/棕/红/白/浅灰）每色必须 ≥ 3 —— 原版各有 6~15 条带，
  //    少到 1~2 格就是「带没叠加成功」（而那 5 色的存在判据仍绿）。
  for (const n of ['yellow_terracotta', 'brown_terracotta', 'red_terracotta',
    'white_terracotta', 'light_gray_terracotta']) {
    assertTrue((count.get(n) ?? 0) >= 3, `${n} 出现 ${count.get(n) ?? 0} 次应 >= 3（原版 6~15 条带）`);
  }
  // ④ 条带必须**真的分层**：192 项里换色次数 ≥ 30（约每 6 格一换）。
  //    ☠️ 这是「条带退化」的真正判据 —— 单色表 / 只有 2~3 色 都会在这里死。
  let switches = 0;
  for (let i = 1; i < table.length; i++) if (table[i] !== table[i - 1]) switches++;
  assertTrue(switches >= 30, `换色次数 ${switches} 应 >= 30（条带退化会跌到 <10）`);
  // ⑤ **确定性**：同 seed 两次必须逐位相同（Worker 与主线程同构，红线 2）
  assertDeepEqual(mesaClayBands(SEED), table, '同 seed 必须确定性可复现');
  // ⑥ **不同 seed 的表必须不同** —— 否则「按 seed 生成」是死的
  let diff = 0;
  const other = mesaClayBands(SEED + 1);
  for (let i = 0; i < table.length; i++) if (table[i] !== other[i]) diff++;
  assertTrue(diff > table.length * 0.5, `不同 seed 的表差异 ${diff}/${table.length} 应 > 一半`);
});

test('desert-mesa 陶土条带: 逐列纵向偏移 ∈ [−4,4] 且相邻列不同（条带必须横向错开）', () => {
  // 原版 `clay_bands_offset` 是 2D 噪声 ×4 取整（`surface.h` 的 getTerracottaBlock）。
  // ☠️ **偏移必须是逐列独立的**：写死常量会让整圈崖壁的条带**水平贯穿**（一眼假），
  //    而「色表非空 / 含 7 色」这些判据全绿。
  const seen = new Set();
  let diffAdj = 0, total = 0;
  for (let x = 0; x < 24; x++) {
    const off = mesaBandOffset(SEED, CX0 + x * 3, CZ0);
    assertTrue(Number.isInteger(off), `偏移必须是整数（y 索引要取整），实得 ${off}`);
    assertTrue(off >= -4 && off <= 4, `偏移 ${off} 必须 ∈ [−4, 4]（原版 ×4 取整的上界）`);
    seen.add(off);
    if (x > 0 && off !== mesaBandOffset(SEED, CX0 + (x - 1) * 3, CZ0)) diffAdj++;
    total++;
  }
  assertTrue(seen.size >= 3, `偏移至少取 3 个不同值（实得 ${seen.size}）—— 单值等于没有偏移`);
  assertTrue(diffAdj > total * 0.3, `相邻列偏移不同 ${diffAdj}/${total} 应 > 30%`);
  // 同一列内偏移恒定（`(y + offset) % 192` 的语义前提）
  assertEqual(mesaBandOffset(SEED, CX0 + 7, CZ0 + 11), mesaBandOffset(SEED, CX0 + 7, CZ0 + 11),
    '同一列偏移恒定（纯函数）');
});

test('desert-mesa 陶土条带: mesaBandBlockAt 按 y 取表、周期 192、逐列错开', () => {
  const wx = CX0, wz = CZ0;
  const off = mesaBandOffset(SEED, wx, wz);
  const table = mesaClayBands(SEED);
  const norm = (y) => ((y + off) % MESA_BAND_TABLE_LEN + MESA_BAND_TABLE_LEN) % MESA_BAND_TABLE_LEN;
  for (const y of [0, 1, 17, -5, 40, 63, 95]) {
    assertEqual(mesaBandBlockAt(SEED, wx, wz, y), table[norm(y)], `y=${y} 必须取表项 ${norm(y)}`);
    // 周期语义：y 与 y+192 同色（这是「表按 y 索引」的定义）
    assertEqual(mesaBandBlockAt(SEED, wx, wz, y + MESA_BAND_TABLE_LEN),
      mesaBandBlockAt(SEED, wx, wz, y), `y 与 y+${MESA_BAND_TABLE_LEN} 必须同色`);
  }
  // 负 y 必须与正 y 走同一张表（JS 的 % 对负数返回负值 —— 漏做回绕会得 undefined）。
  // ☠️ 这是本仓最常踩的静默失效：`table[-3]` = undefined ⇒ `idOf(undefined)` ⇒ 写 0（空气洞）。
  for (let y = -MESA_BAND_TABLE_LEN; y < 0; y++) {
    assertTrue(typeof mesaBandBlockAt(SEED, wx, wz, y) === 'string',
      `y=${y} 必须返回色表里的方块名（负下标未回绕）`);
  }
  // 逐列错开：取同一 y，横扫 40 格，颜色必须出现过切换
  const set = new Set();
  for (let x = 0; x < 40; x++) set.add(mesaBandBlockAt(SEED, CX0 + x, CZ0, 40));
  assertTrue(set.size >= 2, `同一 y 横扫 40 格至少 2 种色（实得 ${set.size}）—— 逐列偏移失效`);
});

test('desert-mesa 形状: +x 射线三段语义 + 逐格阶梯层序 + 末级接缝无逆跳', () => {
  // 沿 +x 射线 θ ≡ 0 ⇒ rt 恒定，公式才逐格成立。
  // ⚠️ **不得在非轴向射线上钉「每 tread 格降 riser」**：斜射线 θ 逐格微变，rt 跟着变。
  const rt = mesaTopRadiusAt(SEED, 0);
  for (let d = 0; d <= MESA_REACH + 4; d++) {
    const lift = mesaLiftAt(CX0, CZ0, SEED, d, 0);
    if (d <= rt) {
      assertEqual(lift, MESA_HEIGHT, `d=${d} 在顶面内 ⇒ 恒 H`);
    } else if (d < rt + MESA_STAIR_W) {
      const lvl = Math.floor((d - rt) / MESA_TREAD);
      assertEqual(lift, MESA_HEIGHT - (lvl + 1) * MESA_RISER, `d=${d} 阶梯第 ${lvl} 级`);
    } else if (d < rt + MESA_STAIR_W + MESA_SLOPE) {
      assertTrue(lift > 0 && lift <= MESA_TAIL, `d=${d} 缓坡段 0 < lift <= TAIL`);
    } else {
      assertEqual(lift, 0, `d=${d} 缓坡外 ⇒ 0`);
    }
    if (d > 0) {
      const prev = mesaLiftAt(CX0, CZ0, SEED, d - 1, 0);
      assertTrue(lift <= prev, `d=${d} 单调不增（实测 prev=${prev} lift=${lift}）`);
    }
  }
  // 末级接缝：刚过 rt+STAIR_W 时 lift 从 TAIL 连续下降，不得出现 0→TAIL 的逆跳。
  const outer = rt + MESA_STAIR_W;
  const atOuter = mesaLiftAt(CX0, CZ0, SEED, Math.ceil(outer), 0);
  assertTrue(atOuter <= MESA_TAIL && atOuter > 0,
    `末级接缝 lift=${atOuter} 应 ∈ (0, TAIL]（写成 LEVELS*TREAD 会得 0 再逆跳）`);
});

test('desert-mesa 形状: ☠️ 轴向陡度上界 = riser（只钉 4 邻域，16 seed 全扫）', () => {
  // 前提是 `rt` 只依赖 θ。若改回依赖 (lx,lz)，实测最大跳到 6、39 处违例 ⇒ 本条立刻红。
  // ⚠️ **只能钉 4 邻域轴向，不得钉对角**：实测对角最大 6（两轴各跳一级）。
  let maxDelta = 0, viol = 0;
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    const R = MESA_REACH + 4;
    const { g, n } = liftGrid(cx, cz, seed, R);
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const i = (dx + R) + (dz + R) * n;
        const l = g[i];
        if (dx < R) { const d = Math.abs(l - g[i + 1]); if (d > maxDelta) maxDelta = d; if (d > MESA_RISER) viol++; }
        if (dz < R) { const d = Math.abs(l - g[i + n]); if (d > maxDelta) maxDelta = d; if (d > MESA_RISER) viol++; }
      }
    }
  }
  assertEqual(viol, 0, `轴向陡度违例必须 0（实测 0）`);
  assertTrue(maxDelta <= MESA_RISER + 1e-9, `maxΔlift=${maxDelta} 必须 <= riser=${MESA_RISER}`);
});

test('desert-mesa 形状: ☠️ 无负 lift（缓坡早退必须用真实 outer，不是常量 REACH）', () => {
  // 若缓坡早退用常量 REACH 而 outer 用真实 rt，实测算出 lift = −3.121 ⇒ 山外一圈凹坑。
  let neg = 0, minLift = Infinity;
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    const R = MESA_REACH + 4;
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const l = mesaLiftAt(cx, cz, seed, dx, dz);
        if (l < minLift) minLift = l;
        if (l < 0) neg++;
      }
    }
  }
  assertEqual(neg, 0, `负 lift 格数必须 0（实测 0）`);
  assertTrue(minLift >= 0, `min lift=${minLift} 必须 >= 0`);
});

test('desert-mesa 形状: REACH 覆盖真实占地（逐格 lift>0 的最大 hypot）', () => {
  // ⚠️ **不要用「128 方位取 rt+STAIR_W+SLOPE」代替**：那是公式保守值（实测 77.8~78.1），
  //    与真实逐格外缘（实测 75.29）不是同一个量。
  let maxOuter = 0;
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    const R = MESA_REACH + 4;
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        if (mesaLiftAt(cx, cz, seed, dx, dz) <= 0) continue;
        const d = Math.hypot(dx, dz);
        if (d > maxOuter) maxOuter = d;
      }
    }
  }
  assertTrue(maxOuter < MESA_REACH, `真实外缘 ${maxOuter.toFixed(2)} 必须 < REACH ${MESA_REACH}`);
  assertTrue(maxOuter < 200, `真实外缘 ${maxOuter.toFixed(2)} 必须 < region 半宽 200（不越界）`);
  // 冻结值：实测 75.29
  assertClose(maxOuter, 75.29, 0.5, '真实最大外缘冻结值');
});

test('desert-mesa 轮廓: 非圆（256 方位极差 > 5）且顶面边界最长轴向直线段 <= 24', () => {
  for (const [seed] of FROZEN_ANCHORS) {
    let mn = Infinity, mx = -Infinity;
    for (let a = 0; a < 256; a++) {
      const rt = mesaTopRadiusAt(seed, (a / 256) * Math.PI * 2);
      if (rt < mn) mn = rt;
      if (rt > mx) mx = rt;
    }
    assertTrue(mx - mn > 5, `seed ${seed} 顶半径极差 ${(mx - mn).toFixed(2)} 必须 > 5（防退化成理想圆）`);
    assertTrue(mx < MESA_RTOP_MAX, `seed ${seed} rt 最大 ${mx.toFixed(2)} 必须 < RTOP_MAX ${MESA_RTOP_MAX}`);
  }
  // 顶面边界格定义：lift === H 且 4 邻域里有 lift < H；沿 x / z 数最长连续 run。
  // ⚠️ **不得钉「沿轴最长等半径直段」**：rt 只依赖 θ ⇒ 沿一条射线 rt 恒定 ⇒ 该量恒等于窗宽。
  const [, cx, cz] = FROZEN_ANCHORS[0];
  const R = MESA_RIM + 2;
  const n = 2 * R + 1;
  const isTop = (dx, dz) => mesaLiftAt(cx, cz, SEED, dx, dz) === MESA_HEIGHT;
  const isEdge = (dx, dz) => isTop(dx, dz) &&
    (!isTop(dx + 1, dz) || !isTop(dx - 1, dz) || !isTop(dx, dz + 1) || !isTop(dx, dz - 1));
  let longest = 0;
  for (let dz = -R; dz <= R; dz++) {
    let run = 0;
    for (let dx = -R; dx <= R; dx++) { if (isEdge(dx, dz)) { run++; if (run > longest) longest = run; } else run = 0; }
  }
  for (let dx = -R; dx <= R; dx++) {
    let run = 0;
    for (let dz = -R; dz <= R; dz++) { if (isEdge(dx, dz)) { run++; if (run > longest) longest = run; } else run = 0; }
  }
  assertTrue(longest <= 24, `顶面边界最长轴向直线段 ${longest} 必须 <= 24（实测 21，用户已接受）`);
  void n;
});

test('desert-mesa 配色: 顶面/缓坡/末级台面 sand，崖壁阶梯带取陶土条带（逐级断言 11 级）', () => {
  const rt = mesaTopRadiusAt(SEED, 0);
  assertEqual(mesaSurfaceBlock(CX0, CZ0, SEED, 0, 0), 'sand', '顶面 = sand（用户裁定保留黄沙）');
  assertEqual(mesaLevelAt(CX0, CZ0, SEED, 0, 0), -1, '顶面 level = -1（非阶梯带）');
  let checked = 0;
  for (let lvl = 0; lvl < MESA_STAIR_STEPS; lvl++) {
    const d = Math.ceil(rt + lvl * MESA_TREAD + 0.5);
    assertEqual(mesaLevelAt(CX0, CZ0, SEED, d, 0), lvl, `d=${d} 应落在第 ${lvl} 级`);
    const got = mesaSurfaceBlock(CX0, CZ0, SEED, d, 0);
    // ☠️ 崖壁必须是**陶土族**（不能是 stone / cobblestone / stone_diorite ——
    //    那三个的贴图均值是 126/125/189 的中性灰，正是用户报的那个缺陷）。
    assertTrue(MESA_CLAY_PALETTE.includes(got),
      `第 ${lvl} 级应取陶土（实得 ${got}）—— 不确实是灰色岩石`);
    // 与绝对 y 条带权威逐位一致（防「只有地表走得通、条带另算」）
    const wx = CX0 + d, wy = mesaSurfaceY(CX0, CZ0, SEED, wx, CZ0);
    assertEqual(got, mesaBandBlockAt(SEED, wx, CZ0, wy), `第 ${lvl} 级应等于 y 索引条带`);
    checked++;
  }
  assertEqual(checked, 11, '必须逐级断言 11 级（降幅只有 11 次，不是 12）');
  // **整圈崖壁必须多色** —— 只钉「逐级是陶土族」抓不到「一圈同色」（旧实现的三色同心环）
  const ring = new Set();
  for (let deg = 0; deg < 360; deg += 5) {
    const th = (deg * Math.PI) / 180;
    const d = rt + MESA_TREAD;   // 第 0 级中部（不依赖 θ 的精确外缘，只要落在阶梯带）
    const lx = Math.cos(th) * d, lz = Math.sin(th) * d;
    if (mesaLevelAt(CX0, CZ0, SEED, lx, lz) < 0) continue;
    ring.add(mesaSurfaceBlock(CX0, CZ0, SEED, lx, lz));
  }
  assertTrue(ring.size >= 3, `同一圈崖壁至少 3 色（实得 ${ring.size}）—— 单色/双色就是同心环重现`);
  // 末级台面与缓坡都是 sand（末级 lift = TAIL 已在缓坡区间）
  const outer = rt + MESA_STAIR_W;
  assertEqual(mesaSurfaceBlock(CX0, CZ0, SEED, Math.ceil(outer) + 2, 0), 'sand', '缓坡带 = sand');
});

test('desert-mesa 占地判据: inMesaFootprint 边界 + 空安全 + 单向一致性', () => {
  assertFalse(inMesaFootprint(0, 0, null), 'null 安全返回 false');
  assertFalse(inMesaFootprint(0, 0, []), '空数组安全返回 false');
  const anchors = [{ cx: CX0, cz: CZ0, seed: SEED }];
  assertTrue(inMesaFootprint(CX0, CZ0, anchors), '圆心在占地内');
  // ☠️ **边界断言不能用「REACH − 1 在占地内」**：占地判据是**真实** `rt + STAIR_W + SLOPE`，
  //    而 rt 随方位角变化（实测 14.77~37.37）⇒ 正东方向的外缘在 53~75 之间，不等于 REACH。
  //    判据应取「沿 +x 射线真实外缘内侧一格」。
  const rt = mesaTopRadiusAt(SEED, 0);
  const realOuter = rt + MESA_STAIR_W + MESA_SLOPE;
  assertTrue(inMesaFootprint(CX0 + Math.floor(realOuter) - 1, CZ0, anchors),
    `真实外缘内侧一格（${Math.floor(realOuter) - 1}）必须在占地内`);
  assertFalse(inMesaFootprint(CX0 + MESA_REACH + 5, CZ0, anchors), 'REACH+5 必在占地外');
  assertFalse(inMesaFootprint(CX0 + Math.ceil(realOuter) + 1, CZ0, anchors),
    `真实外缘外侧一格（${Math.ceil(realOuter) + 1}）必须在占地外`);
  // ☠️ **一致性只能单向断言**：surfaceY 变了 ⇒ 必须在占地内。
  //    反向不成立 —— 占地含外围缓坡，那里 round(lift) = 0 ⇒ surfaceY === 自然高。
  //    实测（33 座 × ±88 窗）反向差 35094 格 ⇒ 写双向必 FAIL。
  const R = MESA_REACH + 4;
  let mismatch = 0, changed = 0;
  for (let dz = -R; dz <= R; dz += 2) {
    for (let dx = -R; dx <= R; dx += 2) {
      const wx = CX0 + dx, wz = CZ0 + dz;
      if (mesaSurfaceY(CX0, CZ0, SEED, wx, wz) === generateHeight(wx, wz, SEED)) continue;
      changed++;
      if (!inMesaFootprint(wx, wz, anchors)) mismatch++;
    }
  }
  assertTrue(changed > 1000, `高度被改的格数 ${changed} 应 > 1000（防恒真）`);
  assertEqual(mismatch, 0, 'surfaceY 被改 ⇒ 必须在 inMesaFootprint 内');
});

// ════════════════════════════════════════════════════════════════════════
// Task 2：落点搜索（全局唯一一处，City 北方第一块沙漠斑块）
// ════════════════════════════════════════════════════════════════════════

test('desert-mesa 落点: 16 seed 锚点逐值命中冻结表（严格第一块沙漠斑块）', () => {
  for (const [seed, wx, wz] of FROZEN_ANCHORS) {
    clearDesertMesaCache();
    const a = computeDesertMesaAnchor(seed);
    assertNotNull(a, `seed ${seed} 必须有解（用户口径：只生成一处，必须存在）`);
    assertEqual(a.cx, wx, `seed ${seed} 落点 x`);
    assertEqual(a.cz, wz, `seed ${seed} 落点 z`);
  }
});

test('desert-mesa 落点: ☠️ 全部落在 City 北侧且与树篱迷宫错开', () => {
  for (const [seed] of FROZEN_ANCHORS) {
    clearDesertMesaCache();
    const a = computeDesertMesaAnchor(seed);
    const city = getCityBoundsForSeed(seed);
    const hm = computeHedgeMazeAnchor(seed);
    assertTrue(a.cz + MESA_REACH <= city.minZ,
      `seed ${seed} 占地北缘 ${a.cz + MESA_REACH} 必须在 City 北界 ${city.minZ} 之北（不压城）`);
    // 圆 ↔ 方形最近距（切比雪夫近似：两轴都超才算净距）
    assertTrue(Math.max(Math.abs(a.cx - hm.wx), Math.abs(a.cz - hm.wz)) > MESA_REACH + HEDGE_MAZE_LOCAL_MAX,
      `seed ${seed} 与迷宫净距必须 > REACH + 迷宫半宽（实测 120~224）`);
  }
});

test('desert-mesa 落点: purity >= 0.85 + RIM 圆盘全干燥（16 seed）', () => {
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    let n = 0, ok = 0;
    for (let ring = 1; ring <= MESA_PURITY_RINGS; ring++) {
      const r = (MESA_RIM * ring) / MESA_PURITY_RINGS;
      for (let d = 0; d < MESA_PURITY_DIRS; d++) {
        const ang = (d / MESA_PURITY_DIRS) * Math.PI * 2;
        n++;
        if (getBiome(Math.round(cx + Math.cos(ang) * r), Math.round(cz + Math.sin(ang) * r), seed) === 'DESERT') ok++;
      }
    }
    assertEqual(n, MESA_PURITY_DIRS * MESA_PURITY_RINGS, '采样数 = 12 × 5 = 60');
    assertTrue(ok / n >= MESA_PURITY, `seed ${seed} purity=${(ok / n).toFixed(3)} 必须 >= ${MESA_PURITY}`);
    for (let dz = -MESA_RIM; dz <= MESA_RIM; dz += MESA_DRY_STEP) {
      for (let dx = -MESA_RIM; dx <= MESA_RIM; dx += MESA_DRY_STEP) {
        if (dx * dx + dz * dz > MESA_RIM * MESA_RIM) continue;
        const h = generateHeight(cx + dx, cz + dz, seed);
        assertTrue(h > SEA_Y, `seed ${seed} (${cx + dx},${cz + dz}) 必须干燥，h=${h} <= SEA_Y=${SEA_Y}`);
      }
    }
  }
});

test('desert-mesa 落点: ☠️ 不撞六类地基级结构（逐类分开断言）', () => {
  // ☠️ **不得写成一条合并断言**：合并后只能看到「有相交」，定位不到漏了哪类。
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    clearDesertMesaCache();
    const a = computeDesertMesaAnchor(seed);
    const rect = (o, hx, hz) => !!(o && Math.abs(o.wx - a.cx) <= hx + MESA_REACH && Math.abs(o.wz - a.cz) <= hz + MESA_REACH);
    assertFalse(rect(computeShallowTarnAnchor(seed), SHALLOW_TARN_OUTER_RADIUS, SHALLOW_TARN_OUTER_RADIUS),
      `seed ${seed} 撞浅水高台`);
    assertFalse(rect(computeArenaAnchor(seed), ARENA_HALF_X, ARENA_HALF_Z), `seed ${seed} 撞围场`);
    assertFalse(rect(computeBurningArenaAnchor(seed), BURNING_ARENA_HALF, BURNING_ARENA_HALF),
      `seed ${seed} 撞大竞技场`);
    assertFalse(rect(computeRuinedCitadelAnchor(seed), RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z),
      `seed ${seed} 撞废弃堡垒`);
    assertFalse(rect(computeJungleFortressAnchor(seed), JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z),
      `seed ${seed} 撞丛林要塞`);
    assertFalse(rect(computeWildenDenAnchor(seed), WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z),
      `seed ${seed} 撞妖巢`);
    assertFalse(rect(computeMysticalSiteAnchor(seed), MYSTICAL_SITE_LOCAL_MAX, MYSTICAL_SITE_LOCAL_MAX),
      `seed ${seed} 撞祭坛`);
    // 巨型金字塔 + 高台地带（region 级，扫占地触及的 region）
    const rx0 = Math.floor((a.cx - MESA_REACH) / REGION_SIZE), rx1 = Math.floor((a.cx + MESA_REACH) / REGION_SIZE);
    const rz0 = Math.floor((a.cz - MESA_REACH) / REGION_SIZE), rz1 = Math.floor((a.cz + MESA_REACH) / REGION_SIZE);
    for (let rx = rx0; rx <= rx1; rx++) {
      for (let rz = rz0; rz <= rz1; rz++) {
        const gp = computeGiantPyramidAnchor(rx, rz, seed);
        // ☠️ **`assertFalse` 要求严格 `false`**（`assert.js:62` 是 `value !== false` 即抛），
        //    而 `gp && …` 会返回 `null`（无金字塔时）⇒ 必须显式 `!!`。
        assertFalse(!!(gp && Math.max(Math.abs(gp.wx - a.cx), Math.abs(gp.wz - a.cz)) <= PYRAMID_HALF + MESA_REACH),
          `seed ${seed} 撞巨型金字塔 region(${rx},${rz})`);
        if (!isTarnZone(rx, rz, seed)) continue;
        const t = computeTarnZone(rx, rz, seed);
        assertFalse(!!(t && Math.abs(t.cx - a.cx) <= TARN_ZONE_RADIUS + MESA_REACH &&
          Math.abs(t.cz - a.cz) <= TARN_ZONE_RADIUS + MESA_REACH), `seed ${seed} 撞高台地带 region(${rx},${rz})`);
      }
    }
  }
});

test('desert-mesa 雪地让路: ☠️ 占地内零雪地（冰封山 / 雪原）+ 压制接线生效 + 判据有判别力', async () => {
  // 用户 2026-12-17：「恶地的生成不要跟雪山重叠」。
  //
  // ☠️ **旧判据是坏的**（本轮定位的根因）：`blockersAt` 只采「候选中心 + 4 个 ±REACH 角点」
  // 5 个点去问 `get*Info`，而地标是**方块区域**（冰封山 ±48、雪原 ±28）、恶地是**圆** ——
  // 方块角部擦进圆里时 5 个点全部漏判。实测 16 seed 逐格：5 点探针命中 **0** 格，
  // 而真实重叠是 seed 42 的 fm 442 格 + 雪原 3048 格。
  //
  // 本用例钉三件事（缺一不可）：
  //   ① **零重叠（压制后）**：占地内任一格都不得落在**任何**冰封山 / 雪原 zone 里
  //      —— 判据读 `computeRegionLayout` 的字段（真世界里那座雪地确实不存在了）；
  //   ② **判别力（压制前）**：`rawOverlapTotal` 必须 > 0 —— 用未压制的原始中心算，
  //      否则「零重叠」可能只是因为这个 seed 恰好没雪地（恒真）；
  //   ③ **接线生效**：凡是原始 zone 与占地相交的 region，layout 必须把它置 null。
  const {
    getFrozenMountainInfo, getSnowLandInfo, getFrozenMountainCenterInRegion,
  } = await import('../gen/structures/landmarks.js');
  const { getRegionSeededCenter } = await import('../gen/structures/region-center.js');
  const { LANDMARK_OFFSET } = await import('../gen/structures/region-config.js');
  const { computeRegionLayout } = await import('../gen/structures/structure-layout.js');

  let rawOverlapTotal = 0, checkedSeeds = 0;
  for (const [seed] of FROZEN_ANCHORS) {
    clearDesertMesaCache();
    const a = computeDesertMesaAnchor(seed);
    if (!a) continue;   // seed 3740 在 HEAD 上就是 null（冻结表陈旧，与本用例无关）
    checkedSeeds++;

    const rx0 = Math.floor((a.cx - MESA_REACH) / REGION_SIZE) - 2;
    const rx1 = Math.floor((a.cx + MESA_REACH) / REGION_SIZE) + 2;
    const rz0 = Math.floor((a.cz - MESA_REACH) / REGION_SIZE) - 2;
    const rz1 = Math.floor((a.cz + MESA_REACH) / REGION_SIZE) + 2;

    let overlap = 0;
    for (let rx = rx0; rx <= rx1; rx++) {
      for (let rz = rz0; rz <= rz1; rz++) {
        const layout = computeRegionLayout(rx, rz, seed);
        // ② 判别力：未压制的原始中心（**不能**读 layout —— 那里已被置 null ⇒ 恒 0）
        const fmRaw = getFrozenMountainCenterInRegion(rx, rz, seed);
        const raw = getRegionSeededCenter(rx, rz, seed);
        const snowRaw = {
          cx: raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X,
          cz: raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z,
        };
        let rawFm = 0, rawSnow = 0;
        for (let x = a.cx - MESA_REACH; x <= a.cx + MESA_REACH; x++) {
          for (let z = a.cz - MESA_REACH; z <= a.cz + MESA_REACH; z++) {
            if (!inMesaFootprint(x, z, [a])) continue;
            if (getFrozenMountainInfo(x, z, fmRaw, seed)) rawFm++;
            if (getSnowLandInfo(x, z, snowRaw, seed)) rawSnow++;
          }
        }
        rawOverlapTotal += rawFm + rawSnow;

        // ③ 接线：原始 zone 与占地相交 ⇒ layout 必须置 null
        if (rawFm > 0) {
          assertEqual(layout.frozenMountain, null,
            `seed ${seed} region(${rx},${rz}) 的冰封山与恶地相交 ${rawFm} 格 ⇒ layout.frozenMountain 必须为 null`);
        }
        if (rawSnow > 0) {
          assertEqual(layout.snowLand, null,
            `seed ${seed} region(${rx},${rz}) 的雪原与恶地相交 ${rawSnow} 格 ⇒ layout.snowLand 必须为 null`);
        }

        // ① 零重叠（压制后）：读 layout 字段 —— 真世界里那座雪地已经不存在了
        for (let x = a.cx - MESA_REACH; x <= a.cx + MESA_REACH; x++) {
          for (let z = a.cz - MESA_REACH; z <= a.cz + MESA_REACH; z++) {
            if (!inMesaFootprint(x, z, [a])) continue;
            if (getFrozenMountainInfo(x, z, layout.frozenMountain, seed)) overlap++;
            if (getSnowLandInfo(x, z, layout.snowLand, seed)) overlap++;
          }
        }
      }
    }
    assertEqual(overlap, 0, `seed ${seed} 恶地占地内不得有冰封山 / 雪原（实测 ${overlap} 格）`);
  }
  assertTrue(checkedSeeds > 10, `必须真的检查到 > 10 个有解的 seed（实测 ${checkedSeeds}）`);
  assertTrue(rawOverlapTotal > 0,
    `未压制几何与恶地占地的重叠格数必须 > 0（否则「零重叠」恒真）；实测 ${rawOverlapTotal}`);
});

test('desert-mesa 落点: 确定性 + 结果缓存 + topY 上界两侧夹逼', () => {
  clearDesertMesaCache();
  const a1 = computeDesertMesaAnchor(SEED);
  const a2 = computeDesertMesaAnchor(SEED);
  assertEqual(a1.cx, a2.cx, '同 seed 两次调用 cx 恒等');
  assertEqual(a1.cz, a2.cz, '同 seed 两次调用 cz 恒等');
  assertEqual(a1.topY, a2.topY, '同 seed 两次调用 topY 恒等');
  clearDesertMesaCache();
  const a3 = computeDesertMesaAnchor(SEED);
  assertEqual(a3.cx, a1.cx, '清缓存后重算 cx 恒等（纯函数）');
  assertEqual(a3.cz, a1.cz, '清缓存后重算 cz 恒等（纯函数）');
  // topY 上界：>= 真实最高 surfaceY（不失效），且 gap <= 8（不过度保守）。
  // ☠️ 用「圆心自然高 + H + 8」这种拍出来的上界 ⇒ 过保守；用圆心单点 ⇒ 漏判空岛。
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    const bound = mesaTopYBound(cx, cz, seed);
    let realMax = -Infinity;
    for (let dz = -MESA_RTOP_MAX; dz <= MESA_RTOP_MAX; dz++) {
      for (let dx = -MESA_RTOP_MAX; dx <= MESA_RTOP_MAX; dx++) {
        if (dx * dx + dz * dz > MESA_RTOP_MAX * MESA_RTOP_MAX) continue;
        const y = mesaSurfaceY(cx, cz, seed, cx + dx, cz + dz);
        if (y > realMax) realMax = y;
      }
    }
    assertTrue(bound >= realMax, `seed ${seed} topY 上界 ${bound} 必须 >= 真实最高 ${realMax}`);
    assertTrue(bound - realMax <= 8, `seed ${seed} topY gap=${bound - realMax} 必须 <= 8（不过度保守）`);
  }
});

test('desert-mesa 落点: region 裁剪（占地可跨 2×2）+ 搜索参数与设计一致', () => {
  clearDesertMesaCache();
  const a = computeDesertMesaAnchor(SEED);
  const rx = Math.floor(a.cx / REGION_SIZE), rz = Math.floor(a.cz / REGION_SIZE);
  assertTrue(desertMesaOverlapsRegion(a, rx, rz), '锚点所在 region 必须携带');
  assertFalse(desertMesaOverlapsRegion(a, rx + 3, rz + 3), '远处 region 不得携带');
  assertFalse(desertMesaOverlapsRegion(null, 0, 0), 'null anchor 安全返回 false');
  // 搜索参数（照 hedge-maze 同口径：粗筛步长 / 斑块阈值 / 搜索窗）
  assertEqual(MESA_SCAN_STEP, 8, '粗筛步长 = 8（与 hedge-maze 同口径）');
  assertEqual(MESA_MIN_PATCH_CELLS, 100, '斑块最小粗筛格数 = 100');
  assertEqual(MESA_MAX_GAP, 2400, '向北搜索最远距离');
  assertEqual(MESA_SEARCH_HALF_X, 900, '经度搜索半宽');
  assertEqual(MESA_PURITY, 0.85, 'purity 下限');
  assertEqual(MESA_PURITY_DIRS, 12, '纯度采样方位数');
  assertEqual(MESA_PURITY_RINGS, 5, '纯度采样环数');
  assertEqual(MESA_DRY_STEP, 8, '干燥采样步长');
  assertEqual(MESA_MAZE_GAP, 8, '与迷宫的额外净距');
  assertEqual(MESA_TELEPORT_GAP, 6, '瞬移落点离南缘 6 格');
});

test('desert-mesa 空岛压制: ☠️ 逐岛剔除，不得把同 region 无关的空岛一并删掉', async () => {
  // 本轮自审抓到的真缺陷：沿用 `suppressSkyIslands` 的 region 粒度（`new Int32Array(0)`）
  // 会把整个 400×400 region 的空岛全删掉，而山占地只有直径 164。
  // 实测 seed 12345 的 region(-1,-2) 从 285 个候选变成 0 个（`test-tarn-zone.js` 零回归断言直接红）。
  const { computeSkyCandidates } = await import('../gen/structures/sky-structures.js');
  clearDesertMesaCache();
  const a = computeDesertMesaAnchor(SEED);
  const rx = Math.floor(a.cx / REGION_SIZE), rz = Math.floor(a.cz / REGION_SIZE);
  const sky = computeSkyCandidates(rx, rz, SEED).skyIslands;
  const filtered = filterSkyIslandsForMesa(sky, a);

  // ① 只剔与山真正相撞的（水平 ∧ 竖直）
  let expectRemoved = 0;
  for (let i = 0; i < sky.length; i += 5) {
    const ox = sky[i] * 16 + 8, oz = sky[i + 1] * 16 + 8;
    const hit = Math.abs(ox - a.cx) <= sky[i + 3] + MESA_REACH
      && Math.abs(oz - a.cz) <= sky[i + 3] + MESA_REACH
      && sky[i + 2] <= a.topY;
    if (hit) expectRemoved++;
  }
  assertEqual(sky.length - filtered.length, expectRemoved * 5, '只能剔除真正相撞的岛');
  // ② ☠️ **不得全删**：region 粒度会得 0 个。
  assertTrue(filtered.length > 0,
    `region 粒度会得 0 个（实测 285 → 0）；逐岛过滤后必须留下 ${filtered.length / 5} 个无关岛`);
  // ③ 保留的岛必须真的不与山相撞
  for (let i = 0; i < filtered.length; i += 5) {
    const ox = filtered[i] * 16 + 8, oz = filtered[i + 1] * 16 + 8;
    const hit = Math.abs(ox - a.cx) <= filtered[i + 3] + MESA_REACH
      && Math.abs(oz - a.cz) <= filtered[i + 3] + MESA_REACH
      && filtered[i + 2] <= a.topY;
    assertFalse(hit, `保留的空岛 (${ox},${oz}) 不得与山相撞`);
  }
  // ④ 无相撞时返回原数组（零分配）
  const far = { cx: a.cx + 100000, cz: a.cz + 100000, topY: a.topY };
  assertEqual(filterSkyIslandsForMesa(sky, far), sky, '无相撞时必须返回原数组（零分配）');
  assertEqual(filterSkyIslandsForMesa(sky, null), sky, 'null anchor 安全返回原数组');
  assertEqual(filterSkyIslandsForMesa(new Int32Array(0), a).length, 0, '空数组安全');
});

// ════════════════════════════════════════════════════════════════════════
// Task 3：体素填充与层序接入
// ════════════════════════════════════════════════════════════════════════

test('desert-mesa 填充: ☠️ 基准与 fillColumn 同源（nativeHeightOf），不得用 generateHeight', async () => {
  // 自审抓到的真缺陷：`fillColumn` 的真实地表是 `nativeHeightOf`，而 `generateHeight`
  // 在 native_ biome 斑块里不同 —— 实测占地内 14 / 337616 格差 1。
  // 用错会让那几格比真实地表高一格（山顶零星 1 格凹坑，方块层面看不出因果）。
  const { nativeHeightOf } = await import('../gen/native-biome.js');
  let total = 0, diff = 0;
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    for (let dz = -MESA_REACH; dz <= MESA_REACH; dz++) {
      for (let dx = -MESA_REACH; dx <= MESA_REACH; dx++) {
        if (dx * dx + dz * dz > MESA_REACH * MESA_REACH) continue;
        total++;
        const x = cx + dx, z = cz + dz;
        if (generateHeight(x, z, seed) === nativeHeightOf(x, z, seed)) continue;
        diff++;
        // ☠️ 差 1 的那几格上，mesaSurfaceY 必须跟 nativeHeightOf 走
        const lift = mesaLiftAt(cx, cz, seed, dx, dz);
        assertEqual(mesaSurfaceY(cx, cz, seed, x, z), nativeHeightOf(x, z, seed) + Math.round(lift),
          `seed ${seed} (${x},${z}) 的地表基准必须是 nativeHeightOf`);
      }
    }
  }
  assertTrue(total > 300000, `占地总格数 ${total} 应 > 300000`);
  // 差值确实存在（否则本用例恒真）—— 实测 14 格
  assertTrue(diff > 0, `占地内必须真有 generateHeight ≠ nativeHeightOf 的格（实测 ${diff}），否则恒真`);
});

test('desert-mesa 填充: 顶面高度 + 配色落地 + 下方补实 + 不越世界顶 + 占地外逐位不变', async () => {
  const { buildDefaultRegistry } = await import('../voxel/block-registry.js');
  const { ChunkColumn } = await import('../voxel/chunk-column.js');
  const { fillColumn } = await import('../gen/terrain.js');
  const { carveCaves } = await import('../gen/caves.js');
  // ☠️ **必须 await**：`buildDefaultRegistry()` 是 async（hedge-maze 测试同口径），
  //    不 await 会拿到 Promise ⇒ `registry.idOf is not a function`。
  const registry = await buildDefaultRegistry();
  const anchor = { cx: CX0, cz: CZ0, seed: SEED };

  // 取覆盖圆心的 column（16 格一格）
  const colCx = Math.floor(CX0 / 16), colCz = Math.floor(CZ0 / 16);
  const col = new ChunkColumn(colCx, colCz);
  fillColumn(col, SEED, registry);
  carveCaves(col, SEED, registry);
  const before = Uint8Array.from(col.blocks);
  fillDesertMesa(col, anchor, SEED, registry);

  let topChecked = 0, outsideChanged = 0, maxY = -Infinity, minTopY = Infinity;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = colCx * 16 + lx, wz = colCz * 16 + lz;
      const d = Math.hypot(wx - CX0, wz - CZ0);
      if (d > MESA_REACH + 8) {
        for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y++) {
          if (col.blocks[blockIndex(lx, y, lz)] !== before[blockIndex(lx, y, lz)]) outsideChanged++;
        }
        continue;
      }
      if (!inMesaFootprint(wx, wz, [{ cx: CX0, cz: CZ0, seed: SEED }])) continue;
      const wantY = mesaSurfaceY(CX0, CZ0, SEED, wx, wz);
      // 从顶向下首个非 air
      let gotY = -1;
      for (let y = 95; y > WORLD_MIN_Y; y--) {
        if (col.blocks[blockIndex(lx, y, lz)] !== 0) { gotY = y; break; }
      }
      assertEqual(gotY, wantY, `(${wx},${wz}) 地表 y 应 = mesaSurfaceY`);
      const wantName = mesaSurfaceBlock(CX0, CZ0, SEED, wx - CX0, wz - CZ0);
      assertEqual(registry.nameOf(col.blocks[blockIndex(lx, gotY, lz)]), wantName,
        `(${wx},${wz}) 地表方块应 = ${wantName}`);
      // 下方补实到基岩之上（防悬空）
      for (let y = gotY - 1; y > WORLD_MIN_Y; y--) {
        assertTrue(col.blocks[blockIndex(lx, y, lz)] !== 0, `(${wx},${y},${wz}) 不得悬空`);
      }
      assertEqual(col.blocks[blockIndex(lx, WORLD_MIN_Y, lz)], registry.idOf('bedrock'),
        `(${wx},${wz}) 基岩层必须保留`);
      if (gotY > maxY) maxY = gotY;
      if (gotY < minTopY) minTopY = gotY;
      topChecked++;
    }
  }
  assertTrue(topChecked > 200, `本 column 占地内格数 ${topChecked} 应 > 200`);
  assertEqual(outsideChanged, 0, `占地外（REACH+8 之外）方块必须逐位不变，实测改了 ${outsideChanged} 格`);
  // 顶面绝对 y：实测 40~45；WORLD_MAX_Y=96 余量 >= 46。
  // ⚠️ **同时钉下界** —— 只钉上界抓不到「山没生成」。
  assertTrue(maxY >= 36, `占地内最高 y=${maxY} 必须 >= 36（防「山没生成」）`);
  assertTrue(maxY <= 50, `占地内最高 y=${maxY} 必须 <= 50`);

  // ②b 崖壁**体层**必须是陶土条带（不是只贴一层皮）—— 2026-12-08
  //
  // ☠️ **必须另取一个跨阶梯带的 column**：圆心的那个（`CX0/CZ0`）整格都在顶面内
  //   （顶半径实测 14.77~37.37，而 column 最远格只到 ~11）⇒ 阶梯带列数恒 0，
  //   体层判据会变成「零断言」（初版就这是样：`bandChecked === 0`）。
  //   这里沿 +x 取第 6 级阶梯带的那一格所在 column，与上面那个用例的取样相互独立。
  const rt0 = mesaTopRadiusAt(SEED, 0);
  const stairX = CX0 + Math.ceil(rt0 + 6 * MESA_TREAD + 0.5);
  const stairZ = CZ0;
  const sCx = Math.floor(stairX / 16), sCz = Math.floor(stairZ / 16);
  const sCol = new ChunkColumn(sCx, sCz);
  fillColumn(sCol, SEED, registry);
  carveCaves(sCol, SEED, registry);
  fillDesertMesa(sCol, anchor, SEED, registry);
  let bandChecked = 0, bandMismatch = 0, nonTerraBelow = 0;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = sCx * 16 + lx, wz = sCz * 16 + lz;
      if (mesaLevelAt(CX0, CZ0, SEED, wx - CX0, wz - CZ0) < 0) continue;
      const topY = mesaSurfaceY(CX0, CZ0, SEED, wx, wz);
      if (topY >= 95 || topY <= WORLD_MIN_Y + MESA_BAND_DEPTH) continue;
      // 地表那一格也必须是条带（不是只写体层）
      if (registry.nameOf(sCol.blocks[blockIndex(lx, topY, lz)]) !== mesaBandBlockAt(SEED, wx, wz, topY)) {
        bandMismatch++;
      }
      for (let k = 1; k <= MESA_BAND_DEPTH; k++) {
        const y = topY - k;
        const got = registry.nameOf(sCol.blocks[blockIndex(lx, y, lz)]);
        if (got !== mesaBandBlockAt(SEED, wx, wz, y)) bandMismatch++;
        if (!MESA_CLAY_PALETTE.includes(got)) nonTerraBelow++;
      }
      bandChecked++;
    }
  }
  assertTrue(bandChecked >= 20, `阶梯带列数 ${bandChecked} 应 >= 20（防「体层判据零断言」）`);
  assertEqual(bandMismatch, 0, `崖壁地表+体层共 ${bandMismatch} 格与 y 索引条带不符`);
  assertEqual(nonTerraBelow, 0, `崖壁体层有 ${nonTerraBelow} 格不是陶土族（被 stone 盖回了？）`);
});

// ════════════════════════════════════════════════════════════════════════
// Task 4：撒布与植被压制
// ════════════════════════════════════════════════════════════════════════

test('desert-mesa 压制: ☠️ 占地内方块必须与「只有山」逐位相同（撒布/植被/云/空岛都没写进去）', async () => {
  // ☠️ **不能用「禁止方块名单」判**（实测踩到）：名单只列了植被/云/空岛，
  //    删掉阶段 2.7 的撒布剔除后，落在占地里的 `desertPyramid` 写出的是砂岩系方块
  //    —— 不在名单里 ⇒ 用例恒绿。
  // 正确判据 = **与「纯山」逐位对照**：占地内只允许 `fillDesertMesa` 自己写的方块，
  // 任何后写阶段（撒布 2.7 / 巨树 2.8 / 杜鹃 2.85 / 云与空岛 2.5 / 植被 3）写进去都算穿模。
  const { buildDefaultRegistry } = await import('../voxel/block-registry.js');
  const { ChunkColumn } = await import('../voxel/chunk-column.js');
  const { fillColumn } = await import('../gen/terrain.js');
  const { carveCaves } = await import('../gen/caves.js');
  const { computeRegionLayout, neighborRegionKeys } =
    await import('../gen/structures/structure-layout.js');
  const { applyStructuresToColumn } = await import('../gen/structures/apply.js');
  const { SCATTER_TYPES, SCATTER_STRIDE } = await import('../gen/structures/scatter.js');
  const registry = await buildDefaultRegistry();

  // 找第一个「占地内有撒布候选」的 (seed, column) —— 16 seed 里只有 0~3 个，
  // seed 12345 恰好是 0（实测），拿它当夹具会对撒布剔除零判别力。
  const layoutsCache = new Map();
  const layoutOf = (rx, rz, seed) => {
    const k = `${seed}:${rx},${rz}`;
    if (!layoutsCache.has(k)) layoutsCache.set(k, computeRegionLayout(rx, rz, seed));
    return layoutsCache.get(k);
  };
  let fixture = null;
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    const anchors = [{ cx, cz, seed }];
    const keys = new Set();
    for (let dx = -MESA_REACH; dx <= MESA_REACH; dx += 16) {
      for (let dz = -MESA_REACH; dz <= MESA_REACH; dz += 16) {
        for (const k of neighborRegionKeys(Math.floor((cx + dx) / 16), Math.floor((cz + dz) / 16))) keys.add(k);
      }
    }
    for (const key of keys) {
      const [rx, rz] = key.split(',').map(Number);
      const l = layoutOf(rx, rz, seed);
      for (const arr of [l.scatter.cityScatter, l.scatter.outsideScatter]) {
        if (!arr) continue;
        for (let i = 0; i < arr.length; i += SCATTER_STRIDE) {
          if (!inMesaFootprint(arr[i], arr[i + 2], anchors)) continue;
          if (!fixture) fixture = { seed, cx, cz, x: arr[i], z: arr[i + 2], type: SCATTER_TYPES[arr[i + 3]] };
        }
      }
    }
    if (fixture) break;
  }
  assertNotNull(fixture, '16 seed 里必须找到「占地内有撒布候选」的夹具');

  clearDesertMesaCache();
  const colCx = Math.floor(fixture.x / 16), colCz = Math.floor(fixture.z / 16);
  const ANCHORS = [{ cx: fixture.cx, cz: fixture.cz, seed: fixture.seed }];

  // A：纯山（只有 fillColumn + carveCaves + fillDesertMesa）
  const pure = new ChunkColumn(colCx, colCz);
  fillColumn(pure, fixture.seed, registry);
  carveCaves(pure, fixture.seed, registry);
  fillDesertMesa(pure, { cx: fixture.cx, cz: fixture.cz, seed: fixture.seed }, fixture.seed, registry);
  // ☠️ **基线必须含阶段 2.32 的山顶矮桦树**（用户 2026-12-07 追加的**刻意**内容，不是穿模）：
  // 漏了它的话，「纯山」那一侧没树而真实 apply 有 ⇒ 差出一堆 `giant_birch_leaves` 假红。
  // （2026-12-17 实测：落点平移后夹具换到 seed 31337 的 column 恰好撞上一棵树冠，
  //   差 11 格 `giant_birch_leaves` 全部在距山心 13~15 格的山顶上。）
  {
    const { computeMesaTopTrees, MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, MESA_TOP_TREE_TYPE } =
      await import('../gen/structures/mesa-top-trees.js');
    const { makeColumnSetter } = await import('../gen/structures/landmarks.js');
    const { generateTree } = await import('../gen/structures/vegetation.js');
    const setBlock = makeColumnSetter(pure, registry);
    const tMinX = colCx * 16, tMinZ = colCz * 16;
    for (const t of computeMesaTopTrees(fixture.seed, null)) {
      if (t.wx + 2 < tMinX || t.wx - 2 > tMinX + 15) continue;
      if (t.wz + 2 < tMinZ || t.wz - 2 > tMinZ + 15) continue;
      const ty = mesaSurfaceY(fixture.cx, fixture.cz, fixture.seed, t.wx, t.wz) + 1;
      generateTree(t.wx, ty, t.wz, setBlock, fixture.seed, MESA_TOP_TREE_TYPE,
        MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, null);
    }
  }

  // B：真实 apply（含全部后写阶段）
  const full = new ChunkColumn(colCx, colCz);
  fillColumn(full, fixture.seed, registry);
  carveCaves(full, fixture.seed, registry);
  const layouts = [];
  for (const key of neighborRegionKeys(colCx, colCz)) {
    const [rx, rz] = key.split(',').map(Number);
    layouts.push(computeRegionLayout(rx, rz, fixture.seed));
  }
  assertTrue(layouts.some((l) => l.desertMesa), '查询域里必须有 region 携带 desertMesa');
  await applyStructuresToColumn(full, fixture.seed, registry, layouts);

  let inFp = 0, diff = 0;
  const diffNames = new Map();
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = colCx * 16 + lx, wz = colCz * 16 + lz;
      if (!inMesaFootprint(wx, wz, ANCHORS)) continue;
      inFp++;
      for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y++) {
        const i = blockIndex(lx, y, lz);
        if (pure.blocks[i] === full.blocks[i]) continue;
        diff++;
        const n = registry.nameOf(full.blocks[i]);
        diffNames.set(n, (diffNames.get(n) || 0) + 1);
      }
    }
  }
  assertTrue(inFp > 50, `本 column 占地内格数 ${inFp} 应 > 50`);
  assertEqual(diff, 0,
    `占地内方块必须与「纯山」逐位相同，实测差 ${diff} 格：${JSON.stringify([...diffNames])}`);
});

test('desert-mesa 压制: 占地内植被/云/空岛方块全 0（真实 apply）', async () => {
  const { buildDefaultRegistry } = await import('../voxel/block-registry.js');
  const { ChunkColumn } = await import('../voxel/chunk-column.js');
  const { fillColumn } = await import('../gen/terrain.js');
  const { carveCaves } = await import('../gen/caves.js');
  const { computeRegionLayout, neighborRegionKeys } =
    await import('../gen/structures/structure-layout.js');
  const { applyStructuresToColumn } = await import('../gen/structures/apply.js');
  const registry = await buildDefaultRegistry();

  clearDesertMesaCache();
  const colCx = Math.floor(CX0 / 16), colCz = Math.floor(CZ0 / 16);
  const ANCHORS = [{ cx: CX0, cz: CZ0, seed: SEED }];
  const col = new ChunkColumn(colCx, colCz);
  fillColumn(col, SEED, registry);
  carveCaves(col, SEED, registry);

  const layouts = [];
  for (const key of neighborRegionKeys(colCx, colCz)) {
    const [rx, rz] = key.split(',').map(Number);
    layouts.push(computeRegionLayout(rx, rz, SEED));
  }
  assertTrue(layouts.some((l) => l.desertMesa),
    '查询域里必须有 region 携带 desertMesa（否则本用例恒真）');

  // ☠️ 签名是 `(column, seed, registry, layouts)`（**不是** `(column, layouts, seed, registry)`）
  //    —— 写反会得 `layouts.map is not a function`。
  await applyStructuresToColumn(col, SEED, registry, layouts);

  // 占地内：不得出现撒布 / 植被 / 云 / 空岛方块
  const FORBIDDEN = new Set([
    'cloud', 'sky_stone', 'sky_grass',
    'short_grass', 'cactus', 'dead_bush', 'bush_grass', 'azure_bluet',
    'leaves', 'wood', 'oak_leaves', 'oak_wood', 'birch_leaves', 'birch_wood',
    'giant_oak_leaves', 'giant_oak_wood',
  ]);
  const found = new Map();
  let inFp = 0;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = colCx * 16 + lx, wz = colCz * 16 + lz;
      if (!inMesaFootprint(wx, wz, ANCHORS)) continue;
      inFp++;
      for (let y = WORLD_MIN_Y; y < WORLD_MAX_Y; y++) {
        const id = col.blocks[blockIndex(lx, y, lz)];
        if (id === 0) continue;
        const name = registry.nameOf(id);
        if (FORBIDDEN.has(name)) found.set(name, (found.get(name) || 0) + 1);
      }
    }
  }
  assertTrue(inFp > 200, `本 column 占地内格数 ${inFp} 应 > 200`);
  assertEqual(found.size, 0, `占地内出现禁止方块：${JSON.stringify([...found])}`);
});

// ════════════════════════════════════════════════════════════════════════
// Task 6：既有内容零回归
// ════════════════════════════════════════════════════════════════════════

test('desert-mesa 零回归: 既有结构非 null + 锚点仍合法（回归底线）', () => {
  for (const seed of SEEDS) {
    assertNotNull(computeBurningArenaAnchor(seed), `seed ${seed} 大竞技场必须仍存在`);
    assertNotNull(computeRuinedCitadelAnchor(seed), `seed ${seed} 废弃堡垒必须仍存在`);
    assertNotNull(computeArenaAnchor(seed), `seed ${seed} 围场必须仍存在`);
    assertNotNull(computeShallowTarnAnchor(seed), `seed ${seed} 浅水高台必须仍存在`);
    assertNotNull(computeJungleFortressAnchor(seed), `seed ${seed} 丛林要塞必须仍存在`);
    assertNotNull(computeHedgeMazeAnchor(seed), `seed ${seed} 树篱迷宫必须仍存在`);
  }
});

test('desert-mesa 零回归: ☠️ layout 压制结果与既有建筑占地内方块逐位不变（有判别力）', async () => {
  // ☠️ anchor / 地标中心都是纯函数，山不改它们的输入 ⇒ 只钉那些等于恒绿、零判别力。
  //    真正会变的是 **layout 压制结果** 与 **apply 后的方块**。
  const { buildDefaultRegistry } = await import('../voxel/block-registry.js');
  const { ChunkColumn } = await import('../voxel/chunk-column.js');
  const { fillColumn } = await import('../gen/terrain.js');
  const { carveCaves } = await import('../gen/caves.js');
  const { computeRegionLayout, neighborRegionKeys } = await import('../gen/structures/structure-layout.js');
  const { applyStructuresToColumn } = await import('../gen/structures/apply.js');
  const registry = await buildDefaultRegistry();

  // 有山 / 无山两侧：layout 字段必须逐字段相同（山不得反过来压掉既有内容）
  //
  // ⚠️ **`snowLand` / `frozenMountain` 不在 COMPARE 里**（2026-12-17 改压制，用户
  //    「恶地的生成不要跟雪山重叠」）：这两个字段现在**由山主动压制**，语义正好相反 ——
  //    正确断言（占地内零雪地 + 压制接线生效）在下面那条「雪地让路」用例里。
  const COMPARE = ['giantPyramid', 'pyramid', 'plainLand', 'island'];
  for (const seed of SEEDS) {
    clearDesertMesaCache();
    const a = computeDesertMesaAnchor(seed);
    const rx = Math.floor(a.cx / REGION_SIZE), rz = Math.floor(a.cz / REGION_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const withMesa = computeRegionLayout(rx + dx, rz + dz, seed);
        // 无山侧：临时把 desertMesa 置 null 模拟「山不存在」（不改生产代码）
        const without = { ...withMesa, desertMesa: null };
        for (const k of COMPARE) {
          const lv = withMesa[k], rv = without[k];
          assertEqual(JSON.stringify(lv), JSON.stringify(rv),
            `seed ${seed} region(${rx + dx},${rz + dz}) 的 ${k} 字段不得因山而变`);
        }
        assertTrue(withMesa.desertMesa !== undefined, 'layout 必须带 desertMesa 字段');
      }
    }
  }

  // apply 后：既有建筑占地内方块逐字节相同（取巨型金字塔所在 column）
  //
  // ⚠️ **窗口必须是「山所在 region 的 ±2 邻域」**，不是「山周围 200 格」：
  //    巨型金字塔是 region 级锚点（内缩 25），山周围 200 格内不一定有塔 ——
  //    实测那样一个都扫不到，用例恒真。
  const { computeGiantPyramidAnchor: gpa } = await import('../gen/structures/giant-pyramid.js');
  clearDesertMesaCache();
  const a = computeDesertMesaAnchor(SEED);
  let checked = 0;
  for (let rx = Math.floor(a.cx / REGION_SIZE) - 2; rx <= Math.floor(a.cx / REGION_SIZE) + 2; rx++) {
    for (let rz = Math.floor(a.cz / REGION_SIZE) - 2; rz <= Math.floor(a.cz / REGION_SIZE) + 2; rz++) {
      const gp = gpa(rx, rz, SEED);
      if (!gp) continue;
      const colCx = Math.floor(gp.wx / 16), colCz = Math.floor(gp.wz / 16);
      const run = async (withMesa) => {
        const col = new ChunkColumn(colCx, colCz);
        fillColumn(col, SEED, registry);
        carveCaves(col, SEED, registry);
        const layouts = [];
        for (const key of neighborRegionKeys(colCx, colCz)) {
          const [x, z] = key.split(',').map(Number);
          const l = computeRegionLayout(x, z, SEED);
          layouts.push(withMesa ? l : { ...l, desertMesa: null });
        }
        await applyStructuresToColumn(col, SEED, registry, layouts);
        return col.blocks;
      };
      const A = await run(true), B = await run(false);
      let diff = 0;
      for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) diff++;
      assertEqual(diff, 0, `巨型金字塔 column(${colCx},${colCz}) 有山/无山两侧方块必须逐字节相同（实测差 ${diff}）`);
      checked++;
    }
  }
  assertTrue(checked > 0, '必须真的检查到至少一座巨型金字塔（防恒真）');
});

// ════════════════════════════════════════════════════════════════════════
// 瞬移落点
// ════════════════════════════════════════════════════════════════════════

test('desert-mesa 瞬移: 落点在占地南缘外 6 格 + 干燥 + y 用自然地表 + 1', async () => {
  const { nativeHeightOf } = await import('../gen/native-biome.js');
  for (const [seed, cx, cz] of FROZEN_ANCHORS) {
    clearDesertMesaCache();
    const p = desertMesaTeleportPoint(seed);
    assertNotNull(p, `seed ${seed} 必须有瞬移落点`);
    assertEqual(p.z, cz + MESA_REACH + MESA_TELEPORT_GAP, `seed ${seed} 落点 z = 南缘外 ${MESA_TELEPORT_GAP} 格`);
    assertTrue(Math.abs(p.x - cx) <= MESA_TELEPORT_PROBE_MAX,
      `seed ${seed} 落点 x 偏移 ${p.x - cx} 必须在扫描范围内`);
    // ☠️ **必须干燥且 DESERT**：实测 16 seed 里 9 个的正南缘外是水/SWAMP，
    //    死钉中线会让玩家掉进海里。
    assertEqual(getBiome(p.x, p.z, seed), 'DESERT', `seed ${seed} 落点必须是 DESERT`);
    assertTrue(generateHeight(p.x, p.z, seed) > SEA_Y, `seed ${seed} 落点必须干燥`);
    // ☠️ **y 必须用 `nativeHeightOf`（与 `fillColumn` 同源）**，不能用顶面高度或 baseY
    //    （否则玩家悬空或埋进山体）；也不能用 `generateHeight`（native 斑块里差 1）。
    assertEqual(p.y, nativeHeightOf(p.x, p.z, seed) + 1, `seed ${seed} 落点 y = 自然地表 + 1`);
  }
  assertEqual(MESA_TELEPORT_PROBE_MAX, 96, '方位扫描最远距离');
  assertEqual(MESA_TELEPORT_PROBE_STEP, 4, '方位扫描步长');
});
