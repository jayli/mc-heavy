// src/tests/test-mesa-top-trees.js — 恶地山顶 4 棵矮桦树：落点判据 + 真实 apply 接线
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §9
// 用户 2026-12-07 两轮：先「两三颗」⇒ 3 棵，同日追加「渲染处四棵树吧，相互之间错开就可以」⇒ **4 棵**
//   + 裁定：① 矮桦树 **5 格高**（复用 `default` 型 + 桦木方块）② **固定棵数 + 错开**
//
// 钉的是这几类静默缺陷：
//   · 树冠探出崖沿 ⇒ 悬在崖外（玩家从山下看是「树长在崖外」）
//   · 树冠贴塔身 ⇒ 观感「树长在墙里」（数值判据全绿，只有位置对账抓得住）
//   · 三棵挤在同一扇区 ⇒ 观感「一排」而不是「点缀」
//   · 落点用 `nativeHeightOf`（山脚）⇒ 树种进山体里 36 格（方块层面看不出因果）
//   · 树冠跨 column 边界漏写 ⇒ 树缺一块（apply 是逐 column 调的，跨边界要各写各的）
//   · 数量不定（3 棵时分扇区丢扇区 ⇒ 777/123 只出 2 棵；4 棵时分扇区 ⇒ 99/777/123 只出 3 棵）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  computeMesaTopTrees, clearMesaTopTreesCache,
  MESA_TOP_TREE_COUNT, MESA_TOP_TREE_CROWN_R, MESA_TOP_TREE_EDGE_MARGIN,
  MESA_TOP_TREE_TOWER_CLEAR, MESA_TOP_TREE_SPACING,
  MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, MESA_TOP_TREE_TYPE,
} from '../gen/structures/mesa-top-trees.js';
import {
  computeDesertMesaAnchor, mesaSurfaceY, mesaTopRadiusAt,
} from '../gen/structures/desert-mesa.js';
import { computeCornerGuardAnchor } from '../gen/structures/corner-guard.js';
import { CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX } from '../gen/structures/corner-guard-data.js';
import { generateTree } from '../gen/structures/vegetation.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { computeRegionLayout, regionsForColumn } from '../gen/structures/structure-layout.js';
import { loadStructure } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { blockIndex } from '../voxel/constants.js';

const SEED = 12345;
/** 实测 16 个都有恶地高山的 seed */
const SEEDS = [12345, 42, 1234, 7, 99, 20260101, 1, 2, 3, 8, 5, 777, 123, 0, 6, 9];

/** 树冠四角是否都在顶面内（与模块同口径的独立复算 —— 不 import 内部函数） */
function crownInsideTop(seed, mesa, wx, wz) {
  const R = MESA_TOP_TREE_CROWN_R;
  for (const dx of [-R, R]) {
    for (const dz of [-R, R]) {
      const X = wx + dx - mesa.cx, Z = wz + dz - mesa.cz;
      if (Math.hypot(X, Z) > mesaTopRadiusAt(seed, Math.atan2(Z, X)) - MESA_TOP_TREE_EDGE_MARGIN) {
        return false;
      }
    }
  }
  return true;
}

/** 树干到塔占地的切比雪夫净距（独立复算） */
function towerClearance(tower, wx, wz) {
  const lx = wx - tower.wx, lz = wz - tower.wz;
  const dx = lx < CORNER_GUARD_LOCAL_MIN ? CORNER_GUARD_LOCAL_MIN - lx
    : lx > CORNER_GUARD_LOCAL_MAX ? lx - CORNER_GUARD_LOCAL_MAX : 0;
  const dz = lz < CORNER_GUARD_LOCAL_MIN ? CORNER_GUARD_LOCAL_MIN - lz
    : lz > CORNER_GUARD_LOCAL_MAX ? lz - CORNER_GUARD_LOCAL_MAX : 0;
  return Math.max(dx, dz);
}

test('山顶树: ☠️ 16 seed 全部恰好 4 棵（贪心分散，间距/方位差硬约束）', () => {
  for (const seed of SEEDS) {
    clearMesaTopTreesCache();
    const t = computeMesaTopTrees(seed, computeCornerGuardAnchor(seed));
    assertEqual(t.length, MESA_TOP_TREE_COUNT,
      `seed ${seed} 必须恰好 4 棵`
      + '（首版「分扇区取最远点」在 4 棵时 seed 99/777/123 只出 3 棵 ⇒ 改贪心最大化分散度）');
  }
});

test('山顶树: ☠️ 树冠四角都在顶面内（不探出崖沿）', () => {
  for (const seed of SEEDS) {
    clearMesaTopTreesCache();
    const mesa = computeDesertMesaAnchor(seed);
    for (const t of computeMesaTopTrees(seed, computeCornerGuardAnchor(seed))) {
      assertTrue(crownInsideTop(seed, mesa, t.wx, t.wz),
        `seed ${seed} 树 (${t.wx},${t.wz}) 冠四角必须在顶面内（留 ${MESA_TOP_TREE_EDGE_MARGIN} 格）`);
    }
  }
});

test('山顶树: ☠️ 树冠不贴塔身（净距 ≥ 冠半径 + 余量）', () => {
  const need = MESA_TOP_TREE_CROWN_R + MESA_TOP_TREE_TOWER_CLEAR;
  for (const seed of SEEDS) {
    clearMesaTopTreesCache();
    const tower = computeCornerGuardAnchor(seed);
    for (const t of computeMesaTopTrees(seed, tower)) {
      const c = towerClearance(tower, t.wx, t.wz);
      assertTrue(c >= need,
        `seed ${seed} 树 (${t.wx},${t.wz}) 到塔占地净距 ${c} 必须 ≥ ${need}`
        + '（贴上去观感是「树长在墙里」）');
    }
  }
});

test('山顶树: ☠️ 四棵彼此错开（≥ SPACING）且方位分散（≥ 60°）', () => {
  for (const seed of SEEDS) {
    clearMesaTopTreesCache();
    const mesa = computeDesertMesaAnchor(seed);
    const t = computeMesaTopTrees(seed, computeCornerGuardAnchor(seed));
    for (let i = 0; i < t.length; i++) {
      for (let j = i + 1; j < t.length; j++) {
        const d = Math.hypot(t[i].wx - t[j].wx, t[i].wz - t[j].wz);
        assertTrue(d >= MESA_TOP_TREE_SPACING,
          `seed ${seed} 树 ${i}/${j} 间距 ${d.toFixed(1)} 必须 ≥ ${MESA_TOP_TREE_SPACING}`);
      }
    }
    // 方位分散：任意两棵的方位角差 ≥ 60°（分 3 扇区 = 120° 一档，实测最小差 20° 是
    // 「扇区内顺延替补」的结果 —— 仍必须显著分开，60° 是观感下界）
    const angs = t.map((p) => Math.atan2(p.wz - mesa.cz, p.wx - mesa.cx));
    for (let i = 0; i < angs.length; i++) {
      for (let j = i + 1; j < angs.length; j++) {
        let d = Math.abs(angs[i] - angs[j]);
        if (d > Math.PI) d = Math.PI * 2 - d;
        assertTrue(d >= Math.PI / 3,
          `seed ${seed} 树 ${i}/${j} 方位差 ${(d * 180 / Math.PI).toFixed(0)}° 必须 ≥ 60°（不挤成一排）`);
      }
    }
  }
});

test('山顶树: ☠️ 选点必须真的最大化分散度（贪心，不是「随便找 4 个合法点」）', () => {
  // ☠️ **这条钉的是「算法退化」而非「约束缺失」**：
  //   负向验证实测 —— 单独去掉 `MESA_TOP_TREE_MIN_BEARING` 硬约束时断言**不红**，
  //   因为贪心每步就在取「与已选集合的最小方位差最大」者，约束是它的自然结果。
  //   若把算法换成「取离山心最远的 4 个」或「按扇区取」，方位差会掉到 20°~42°
  //   （3 棵时的实测教训），而棵数/间距/崖沿/塔净距四条断言**全部仍绿**。
  //   ⇒ 必须有一条独立判据钉住「分散度」这个**质量**指标，而不只是「不违约束」。
  for (const seed of SEEDS) {
    clearMesaTopTreesCache();
    const mesa = computeDesertMesaAnchor(seed);
    const t = computeMesaTopTrees(seed, computeCornerGuardAnchor(seed));
    const angs = t.map((p) => Math.atan2(p.wz - mesa.cz, p.wx - mesa.cx));
    let minGap = Infinity;
    for (let i = 0; i < angs.length; i++) {
      for (let j = i + 1; j < angs.length; j++) {
        let d = Math.abs(angs[i] - angs[j]);
        if (d > Math.PI) d = Math.PI * 2 - d;
        if (d < minGap) minGap = d;
      }
    }
    // 贪心实测 16 seed 全部 ≥ 88°（下限 80° 留余量；退化算法实测只有 20°~61°）
    assertTrue(minGap >= (80 * Math.PI) / 180,
      `seed ${seed} 最小方位差 ${(minGap * 180 / Math.PI).toFixed(0)}° 必须 ≥ 80°`
      + '（贪心最大化分散度；退化算法实测只有 20°~61°）');
  }
});

test('山顶树: 确定性 —— 同 seed 两次结果逐位相同（红线 2）', () => {
  for (const seed of SEEDS.slice(0, 6)) {
    clearMesaTopTreesCache();
    const a = computeMesaTopTrees(seed, computeCornerGuardAnchor(seed));
    clearMesaTopTreesCache();
    const b = computeMesaTopTrees(seed, computeCornerGuardAnchor(seed));
    assertEqual(JSON.stringify(a), JSON.stringify(b), `seed ${seed} 必须跨调用逐位一致`);
  }
});

test('山顶树: 没有恶地高山的 seed 返回空数组（不抛）', () => {
  let found = false;
  for (let seed = 1; seed < 400 && !found; seed++) {
    clearMesaTopTreesCache();
    if (computeDesertMesaAnchor(seed) === null) {
      found = true;
      assertEqual(computeMesaTopTrees(seed, null).length, 0, `seed ${seed} 无山 ⇒ 无树`);
    }
  }
  assertTrue(true, '未找到无山 seed 时本条只钉「不抛」');
});

test('山顶树: 树型是 default + 桦木方块（零新几何 / 零新方块 / 零新贴图）', () => {
  assertEqual(MESA_TOP_TREE_TYPE, 'default', '复用既有 default 型（实测高 5 格 / 冠 5×5）');
  assertEqual(MESA_TOP_TREE_LOG, 'birch_log', '既有方块');
  assertEqual(MESA_TOP_TREE_LEAF, 'giant_birch_leaves',
    '☠️ 桦叶复用既有（用户 2026-11-29 裁定：cutout 余量仅 6.17 MiB）');
  // 实测：default + 桦木 ⇒ 4 干 + 47~52 叶，高 5 格
  for (const [wx, wz] of [[69, -658], [35, -679], [84, -705], [0, 0], [10, 10]]) {
    const b = [];
    generateTree(wx, 40, wz, (x, y, z, t) => b.push({ x, y, z, t }), SEED,
      MESA_TOP_TREE_TYPE, MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, null);
    const log = b.filter((c) => c.t === MESA_TOP_TREE_LOG).length;
    const leaf = b.filter((c) => c.t === MESA_TOP_TREE_LEAF).length;
    let mnY = Infinity, mxY = -Infinity;
    for (const c of b) { if (c.y < mnY) mnY = c.y; if (c.y > mxY) mxY = c.y; }
    assertEqual(log, 4, `(${wx},${wz}) 树干必须 4 格`);
    assertEqual(mxY - mnY + 1, 5, `(${wx},${wz}) ☠️ 树高必须 5 格（birchCrown 是 6~13 格会与塔抢视线）`);
    assertTrue(leaf >= 47 && leaf <= 60, `(${wx},${wz}) 叶量 ${leaf} 应在 47~60`);
  }
});

test('山顶树: ☠️ 真实 apply 后逐格保真（跨 column 边界的树冠不漏写）', async () => {
  const reg = await buildDefaultRegistry();
  await loadStructure('cornerGuard');   // 角楼产物（阶段 2.31 会 await 它）
  clearMesaTopTreesCache();
  const mesa = computeDesertMesaAnchor(SEED);
  const tower = computeCornerGuardAnchor(SEED);
  const trees = computeMesaTopTrees(SEED, tower);

  // 期望集：直接用 generateTree 算
  const want = new Map();
  for (const t of trees) {
    const ty = mesaSurfaceY(mesa.cx, mesa.cz, SEED, t.wx, t.wz) + 1;
    generateTree(t.wx, ty, t.wz, (x, y, z, n) => want.set(`${x},${y},${z}`, n), SEED,
      MESA_TOP_TREE_TYPE, MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, null);
  }

  // 实际集：扫树触及的全部 column
  const cols = new Set();
  for (const k of want.keys()) {
    const [x, , z] = k.split(',').map(Number);
    cols.add(`${Math.floor(x / 16)},${Math.floor(z / 16)}`);
  }
  const got = new Map();
  for (const k of cols) {
    const [cx, cz] = k.split(',').map(Number);
    const col = new ChunkColumn(cx, cz);
    await applyStructuresToColumn(col, SEED, reg,
      regionsForColumn(cx, cz).map((r) => computeRegionLayout(r.regionX, r.regionZ, SEED)));
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) for (let y = 30; y < 60; y++) {
      const id = col.blocks[blockIndex(lx, y, lz)];
      if (!id) continue;
      const n = reg.nameOf(id);
      if (n === MESA_TOP_TREE_LOG || n === MESA_TOP_TREE_LEAF) {
        got.set(`${cx * 16 + lx},${y},${cz * 16 + lz}`, n);
      }
    }
  }

  const missing = [...want].filter(([k, v]) => got.get(k) !== v);
  const extra = [...got].filter(([k, v]) => want.get(k) !== v);
  assertEqual(missing.length, 0,
    `☠️ 缺失 ${missing.length} 格：${missing.slice(0, 5).map(([k, v]) => `${k}=${v}`).join(' ')}`
    + '（跨 column 边界的树冠漏写）');
  assertEqual(extra.length, 0,
    `☠️ 多余 ${extra.length} 格：${extra.slice(0, 5).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  assertEqual(want.size, 216, 'seed 12345 实测 4 棵合计 216 格（4+48 / 4+52 / 4+47 / 4+53）');
});
