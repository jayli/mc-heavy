// src/gen/structures/mesa-top-trees.js — 恶地高山顶面的 3 棵矮桦树（落点纯函数）
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §9
// 用户 2026-12-07：「恶地山顶空白的地方还是有点多，山顶空白的地方种上两三颗矮桦树吧」
//   + 两条裁定：① **矮桦树 5 格高**（复用 `generateTree` 的 `default` 型 + 桦木方块）；
//               ② **固定 3 棵 + 错开**（确定性选点，不随机撒）。
//
// ## 为什么是独立模块而不是塞进 `desert-mesa.js`
// `desert-mesa.js` 是**山体几何**的权威（`mesaLiftAt` / `mesaTopRadiusAt` / `mesaSurfaceY` /
// `fillDesertMesa`），不含任何「山顶上放什么」的语义。树是**山体之上的内容**，
// 落点判据要读山的几何（`mesaTopRadiusAt`）但不改它 —— 分开写避免把装饰逻辑混进地形权威。
//
// ## 为什么必须自己选点而不是走阶段 3 植被
// `apply.js` 的 `pointContext` 对**整片山占地**返回 `kind:'none'`（`inMesaFootprint`，
// 实测最小半径 52.77），那一个分支同时压制撒布 / 巨树 / 城市树 / 普通树 / 单格植物五个下游
// ⇒ 阶段 3 在山顶**一格植被都不长**。这是设计稿 §5.5 的原意（「山顶不长植被 —— 裸岩 + 沙的
// butte 观感」），本轮是**用户明确要求破例**：只加 3 棵，**不改 `kind:'none'`**
//（改它会让崖壁/缓坡也长满植被，那不是用户要的）。
//
// ## 树型：为什么用 `default` 而不是 `birchCrown`
// 实测（`generateTree` 逐棵回调收集）：
//   · `default` + `birch_log`/`giant_birch_leaves` ⇒ **高 5 格、冠 5×5、51~56 格**
//     （4 桦木干 + 47~52 桦叶）—— 正是「矮」。
//   · `birchCrown` ⇒ **高 6~13 格、冠 7×7** —— 树冠会高过塔腰（塔高 20），
//     从「山顶点缀」变成「和塔抢视线」，且 cutout 增量翻数倍。
// **零新几何、零新方块、零新贴图**：`birch_log` / `giant_birch_leaves` 都是既有方块，
// 桦叶复用既有（用户 2026-11-29 裁定，理由是 cutout 余量）。
// 实测 3 棵 cutout **1676 顶点** = 容量 2.2M 的 **0.076%**（0.53 MiB，门余量 6.17 MiB）。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import {
  computeDesertMesaAnchor, mesaTopRadiusAt,
} from './desert-mesa.js';
import { CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX } from './corner-guard-data.js';

/** 树的数量（用户 2026-12-07 两轮：先「两三颗」⇒ 3，同日追加「渲染处四棵树吧，相互之间错开就可以」⇒ **4**）。 */
export const MESA_TOP_TREE_COUNT = 4;

/**
 * 噪声 salt 基址（**本模块不掷签** —— 选点全靠几何判据 + 字典序 tie，
 * 保留此常量只为将来若要加「每棵树的形态抖动」时有个不冲突的基址）。
 *
 * ⚠️ 程序化扫描确认空闲（现占用到 `MESA_SALT = 1050`，1051+ 无占用）。
 */
export const MESA_TOP_TREE_SALT = 1055;

/**
 * 树冠半径（格）。
 *
 * 实测 `default` 型冠幅 **x/z ∈ [−2, 2]**（5×5）⇒ 半径 2。
 * ⚠️ 不是猜的：`generateTree` 的 `default` 分支是 `for (let lx = wx - 2; lx <= wx + 2; lx++)`。
 */
export const MESA_TOP_TREE_CROWN_R = 2;

/**
 * 树冠离崖沿的最小余量（格）。
 *
 * 判据：冠的四角到山心距离 ≤ `rt(θ)` − 本值。
 * 取 1：冠最外那格不会探出崖沿（探出去会悬在崖外，玩家从山下看是「树长在崖外」）。
 */
export const MESA_TOP_TREE_EDGE_MARGIN = 1;

/**
 * 树冠离塔身的最小净距（格）。
 *
 * ☠️ **判据是「树干到塔占地的净距 ≥ 冠半径 + 本值」**，不是「到塔心的距离」。
 *   塔占本地 x/z ∈ [−7,8]（半宽 8），冠半径 2 ⇒ 净距 ≥ 3 时冠最外格离塔身 1 格。
 *   实测净距 3 的落点（如塔心 +11）冠缘在 +9，塔身到 +8 ⇒ **不相接**。
 * 取 1（冠缘离塔身 1 格）：贴上去观感是「树长在墙里」，隔着 1 格才像两件东西。
 *
 * ⚠️ **本判据的有效性靠「扇区内取离山心最远」配合**（见 `computeMesaTopTrees`）：
 *   负向验证实测 —— **单独**去掉本判据时断言仍全绿（排序天然让树远离塔），
 *   必须**同时**把排序改成「取最近」才会红（净距实测 0）。
 *   ⇒ 两条是**联合防御**，不是冗余：排序是主防线（观感），本判据是硬下限（不穿模）。
 */
export const MESA_TOP_TREE_TOWER_CLEAR = 1;

/** 两棵树之间的最小距离（格）—— 保证「错开」不扎堆。 */
export const MESA_TOP_TREE_SPACING = 10;

/**
 * 两棵树的最小方位角差（弧度）。
 *
 * ☠️ **必须是硬判据，不能靠「分 3 扇区」的副作用**：
 *   首版只在扇区内取「离山心最远」那棵，间距剔除后顺延取替补 —— 实测替补会落到
 *   扇区边缘，seed 123 的两棵只差 **20°**、seed 99 差 **42°**（观感是「两棵挤在一侧」）。
 *   取 60°：三棵在 360° 里至少各自占 1/6 扇面，观感是「点缀在山顶四周」。
 */
export const MESA_TOP_TREE_MIN_BEARING = Math.PI / 3;

/**
 * 选点搜索半径（格）。
 *
 * 实测 16 seed 的 `rt` 最小 14.77 ⇒ 合法落点恒在半径 40 内（实测每 seed 834~1519 个合法位）。
 * 取 40 只为剪枝，不影响结果。
 */
const SEARCH_R = 40;

/** 树冠的四角是否都在顶面内（含崖沿余量）。 */
function crownFitsOnTop(seed, lx, lz) {
  const R = MESA_TOP_TREE_CROWN_R;
  for (const dx of [-R, R]) {
    for (const dz of [-R, R]) {
      const X = lx + dx, Z = lz + dz;
      if (Math.hypot(X, Z) > mesaTopRadiusAt(seed, Math.atan2(Z, X)) - MESA_TOP_TREE_EDGE_MARGIN) {
        return false;
      }
    }
  }
  return true;
}

/**
 * 树干到塔占地的切比雪夫净距（格）。
 * @param {number} lx @param {number} lz 相对塔锚点的偏移
 */
function towerClearance(lx, lz) {
  // 塔占 [LOCAL_MIN, LOCAL_MAX]（不对称：−7..8）
  const dx = lx < CORNER_GUARD_LOCAL_MIN ? CORNER_GUARD_LOCAL_MIN - lx
    : lx > CORNER_GUARD_LOCAL_MAX ? lx - CORNER_GUARD_LOCAL_MAX : 0;
  const dz = lz < CORNER_GUARD_LOCAL_MIN ? CORNER_GUARD_LOCAL_MIN - lz
    : lz > CORNER_GUARD_LOCAL_MAX ? lz - CORNER_GUARD_LOCAL_MAX : 0;
  return Math.max(dx, dz);
}

/**
 * 两点相对山心的方位角差（0..π）。
 * @param {{lx:number, lz:number}} a @param {{lx:number, lz:number}} b
 */
function bearingGap(a, b) {
  let d = Math.abs(Math.atan2(a.lz, a.lx) - Math.atan2(b.lz, b.lx));
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

const memo = new Map();
const MEMO_MAX = 64;

/** 清空 memo（单测隔离用；生产代码不需要调用）。 */
export function clearMesaTopTreesCache() {
  memo.clear();
}

/**
 * 恶地高山顶面的 3 棵矮桦树落点（**每个 seed 恰好 3 棵**，或空数组 —— 该 seed 没有山）。
 *
 * ## 判据（全部确定性，红线 2：跨机 / 跨 Worker 结果恒一致）
 *   ① 冠（5×5）四角都在顶面内：到山心距离 ≤ `rt(θ)` − `EDGE_MARGIN`；
 *   ② 冠不贴塔身：树干到塔占地的切比雪夫净距 ≥ `CROWN_R + TOWER_CLEAR`（= 3）；
 *   ③ 彼此错开：任意两棵 ≥ `SPACING`（= 10）；
 *   ④ 分散不扎堆：**按方位角分 3 扇区**（每扇区最多 1 棵），扇区内取「离山心最远」
 *      的合法点（靠崖沿那圈 —— 观感是「树在山顶边缘点缀」而不是挤在塔脚）。
 *
 * ☠️ **为什么按扇区分而不是「全局取离山心最远的 3 个」**：后者会全部落在同一方位
 *   （`rt` 最小的方位空间最大），三棵挤成一排。分扇区保证「错开」。
 * ☠️ **为什么取扇区内离山心最远的**：离塔最远 ⇒ 最不会与塔抢视线。
 *
 * @param {number} seed
 * @param {{wx:number, wz:number}|null} tower 角楼锚点（`computeCornerGuardAnchor(seed)`）；
 *   传 null 时按「塔在山心」处理（实测 16 seed 恒成立）。
 * @returns {ReadonlyArray<{wx:number, wz:number}>} 落点世界坐标（长度 0 或 `MESA_TOP_TREE_COUNT`）
 */
export function computeMesaTopTrees(seed, tower = null) {
  const key = `${seed}:${tower ? `${tower.wx},${tower.wz}` : '-'}`;
  if (memo.has(key)) return memo.get(key);

  const mesa = computeDesertMesaAnchor(seed);
  if (!mesa) { memo.set(key, Object.freeze([])); return memo.get(key); }

  // 塔位（相对山心）。实测 16 seed 塔锚点 == 山心；传 null 时按 0 处理。
  const tx = tower ? tower.wx - mesa.cx : 0;
  const tz = tower ? tower.wz - mesa.cz : 0;
  const needClear = MESA_TOP_TREE_CROWN_R + MESA_TOP_TREE_TOWER_CLEAR;

  // ☠️ **贪心最大化分散度**（不是「分 N 扇区取最远点」）：
  //   实测 4 棵时分扇区算法在 seed 99 / 777 / 123 上**只出 3 棵** ——
  //   扇区宽 90° 而最小方位差要 60°，扇区内顺延的候选常被相邻扇区的树卡住。
  //   贪心每次取「与已选集合的最小方位差最大」者，天然把树推向最空的方位。
  //   实测 16 seed 全部 4 棵、最小方位差 **90°**（3 棵时是 61°）。
  //
  // **确定性**（红线 2）：起点按「离山心最远 → 字典序」取（观感靠崖沿那圈）；
  // 后续每步的候选按同样 tie 序遍历，`<` 严格比较 ⇒ 跨机 / 跨 Worker 结果恒一致。
  const cands = [];
  for (let lx = -SEARCH_R; lx <= SEARCH_R; lx++) {
    for (let lz = -SEARCH_R; lz <= SEARCH_R; lz++) {
      if (!crownFitsOnTop(seed, lx, lz)) continue;
      if (towerClearance(lx - tx, lz - tz) < needClear) continue;
      cands.push({ lx, lz, d: Math.hypot(lx, lz) });
    }
  }
  // 候选排序：离山心最远优先 → lx 升序 → lz 升序（确定性 tie）
  cands.sort((a, b) => (b.d - a.d) || (a.lx - b.lx) || (a.lz - b.lz));
  if (cands.length === 0) { memo.set(key, Object.freeze([])); return memo.get(key); }

  const picked = [cands[0]];
  while (picked.length < MESA_TOP_TREE_COUNT) {
    let best = null, bestGap = -1;
    for (const c of cands) {
      if (picked.some((o) => Math.hypot(c.lx - o.lx, c.lz - o.lz) < MESA_TOP_TREE_SPACING)) continue;
      let minGap = Infinity;
      for (const o of picked) {
        const g = bearingGap(c, o);
        if (g < minGap) minGap = g;
      }
      // 严格 `<` ⇒ 首个达到最大值的候选胜出（候选已按确定性序排好）
      if (minGap > bestGap) { bestGap = minGap; best = c; }
    }
    // 没有任何候选能满足间距/方位差硬约束 ⇒ 提前收手（不足 4 棵也宁可少种，
    // 不种出挤在一起或贴塔的树 —— 那是用户明确要避免的）
    if (!best || bestGap < MESA_TOP_TREE_MIN_BEARING) break;
    picked.push(best);
  }

  const result = Object.freeze(picked.map((c) => Object.freeze({ wx: mesa.cx + c.lx, wz: mesa.cz + c.lz })));
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
  memo.set(key, result);
  return result;
}

/** 矮桦树的树干 / 树叶方块（既有方块，零新增）。 */
export const MESA_TOP_TREE_LOG = 'birch_log';
export const MESA_TOP_TREE_LEAF = 'giant_birch_leaves';

/** `generateTree` 的 type 档（实测高 5 格 / 冠 5×5 / 51~56 格）。 */
export const MESA_TOP_TREE_TYPE = 'default';
