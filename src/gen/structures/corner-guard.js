// src/gen/structures/corner-guard.js — 石砖角楼的落点（**恶地高山顶面中心**，全世界唯一一处）
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §4 / §5
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// ## 为什么锚定恶地山顶而不是新写一套搜索（用户 2026-12-07 裁定）
// 用户原话：「就迁移 cornerguard……尽量让建筑体都置于山顶平台之上，
//            如果真的有露出，就在建筑体下方补齐方块」。
// ⇒ 恶地高山**全世界恰好一处**（`computeDesertMesaAnchor` 是 seed 级纯函数），
//   且它的顶面是**平顶**（`mesaLiftAt` 在 `d ≤ rt(θ)` 恒返 `MESA_HEIGHT`）——
//   正是「山顶平台」。**不新写第二套选址搜索**（红线 1：落点权威只有一份）。
//
// ## 为什么不需要「与既有地标避让」
// 角楼 16×16 立在**山体顶面内**（`d ≤ rt`），而山的 `inMesaFootprint` 已把整片占地
// （含缓坡）交给 `apply.js` 的撒布/植被/云/空岛让路 ⇒ 角楼不可能与任何既有地标重叠。
//
// ## 顶面起伏与「平台」的落地方式
// 顶面**不是绝对水平**：`mesaSurfaceY = nativeHeightOf + round(MESA_HEIGHT)`，
// 而 `nativeHeightOf` 在占地内有 1~3 格起伏（实测 16 seed）。
// ⇒ `cornerGuardBaseY` 取**占地内最高**那一格 + 1，让塔整体坐在平台之上；
//   露出的部分由 `fillCornerGuardPiers` 逐列向下补 `stone_bricks`（用户要求）。
//   ⚠️ **不用「先削平山顶再放塔」**：那会改 `fillDesertMesa` 写出的山体
//   （阶段 2.3 已写完，且它是 `mesaSurfaceY` 的唯一权威）⇒ 第二份地形权威。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、**不得 fetch**。
import {
  computeDesertMesaAnchor, mesaSurfaceY, mesaTopRadiusAt,
} from './desert-mesa.js';
import { cornerGuardGeometry } from './corner-guard-terrain.js';
import {
  CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX, CORNER_GUARD_FLOOR_ROW,
} from './corner-guard-data.js';

export {
  CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX,
  CORNER_GUARD_HALF_X, CORNER_GUARD_HALF_Z,
} from './corner-guard-data.js';

/**
 * 落点相对山心的最大平移（格）。
 *
 * 顶面半径 `rt(θ)` 实测 14.77~37.37，16×16 占地（半对角 11.31）要四角都在顶面内，
 * 允许平移可让 `rt` 偏小的方位也能放下。
 * 取 10：实测 16 seed × 全部都能找到 ≤10 格内的落点（`place` 探针）。
 * ⚠️ **不要调大**：平移越远塔越偏离山顶中心，观感从「山顶上的塔」退化成「崖边的塔」。
 */
export const CORNER_GUARD_MAX_SHIFT = 10;

/**
 * 塔基座（16×16）是否完整落在顶面内（含 1 格外沿）。
 *
 * 判据：四角到锚点的距离 ≤ 该方位的 `rt(θ)` − 1（留 1 格给石墩与崖沿过渡）。
 *
 * @param {number} seed @param {number} ox @param {number} oz 相对山心的平移
 * @returns {boolean}
 */
function fitsOnTop(seed, ox, oz) {
  const hx = (CORNER_GUARD_LOCAL_MAX - CORNER_GUARD_LOCAL_MIN + 1) / 2;
  const hz = (CORNER_GUARD_LOCAL_MAX - CORNER_GUARD_LOCAL_MIN + 1) / 2;
  // 本地坐标不对称（[−7,8]）⇒ 中心在 +0.5 处；用四角真实偏移
  const cx = (CORNER_GUARD_LOCAL_MIN + CORNER_GUARD_LOCAL_MAX) / 2;
  const cz = (CORNER_GUARD_LOCAL_MIN + CORNER_GUARD_LOCAL_MAX) / 2;
  for (const lx of [CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX]) {
    for (const lz of [CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX]) {
      const X = lx - cx + ox, Z = lz - cz + oz;
      if (Math.hypot(X, Z) > mesaTopRadiusAt(seed, Math.atan2(Z, X)) - 1) return false;
    }
  }
  void hx; void hz;
  return true;
}

const anchorMemo = new Map();
const ANCHOR_MEMO_MAX = 64;

/** 清空锚点 memo（单测隔离用；生产代码不需要调用） */
export function clearCornerGuardCache() {
  anchorMemo.clear();
}

/**
 * baseY：使「最不利的那一列」也恰好不被埋的**最小**整体基准。
 *
 * 推导：零埋 ⇔ 每列最低实心 `baseY + (colMinNy − FLOOR_ROW) > 顶面 y`
 *   ⇔ `baseY > 顶面y − colMinNy + FLOOR_ROW`；取所有列最大值再 +1。
 *
 * ☠️ **底数必须是 `mesaSurfaceY`（山顶地表），不是 `nativeHeightOf`**：
 *   后者是山脚自然地表，与山顶差 `MESA_HEIGHT = 36` 格。用错会让 baseY 低 36 格
 *   ⇒ 整座塔埋进山体里（方块层面看不出因果）。
 *
 * ☠️ **产物坐标已以中心为原点**（x/z ∈ [−7,8]）⇒ 世界坐标 = anchor + p，
 *    **不得再减 HALF**（妖巢实测双重偏移导致 baseY=−Infinity）。
 *
 * @param {{colMinNy:Map<string,number>}} geo 鸭子类型（不 import -terrain.js，避免循环）
 * @param {{cx:number, cz:number}} mesa 恶地高山锚点
 */
export function cornerGuardBaseY(wx, wz, seed, geo, mesa) {
  let base = -Infinity;
  for (const [ck, lo] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const top = mesaSurfaceY(mesa.cx, mesa.cz, seed, wx + px, wz + pz);
    const need = top + 1 - lo + CORNER_GUARD_FLOOR_ROW;
    if (need > base) base = need;
  }
  return base;
}

/**
 * 石砖角楼的落点（**每个 seed 恰好一个**，或 null —— 该 seed 没有恶地高山）。
 *
 * ## 判据
 *   ① 恶地高山存在（`computeDesertMesaAnchor(seed)` 非 null）；
 *   ② 在**山心 ±CORNER_GUARD_MAX_SHIFT** 内扫平移（先 0，再按「离山心距离升序」扫），
 *      取第一个「16×16 四角都在顶面内」的位置（确定性：tie 用 `|ox|+|oz|` 升序 → ox 升序 → oz 升序）。
 *   ③ `floorY` = `cornerGuardBaseY`（需已加载产物几何；传 null 时为 null）。
 *
 * ⚠️ **确定性**：tie 用坐标字典序 ⇒ 跨机 / 跨 Worker 结果恒一致（红线 2）。
 *
 * @param {number} seed
 * @param {{colMinNy:Map<string,number>}|null} geo 已加载产物几何
 *   ⚠️ 传 null 时 `floorY` 返回 null —— 调用方须在 GEN 异步段 await loadStructure 后重算。
 * @returns {{wx:number, wz:number, floorY:number|null, mesa:{cx:number, cz:number, topY:number}}|null}
 */
export function computeCornerGuardAnchor(seed, geo = null) {
  if (anchorMemo.has(seed)) {
    const cached = anchorMemo.get(seed);
    if (!cached) return null;
    return Object.freeze({
      ...cached,
      floorY: geo ? cornerGuardBaseY(cached.wx, cached.wz, seed, geo, cached.mesa) : null,
    });
  }

  const mesa = computeDesertMesaAnchor(seed);
  if (!mesa) { anchorMemo.set(seed, null); return null; }

  // 候选平移：0 优先，然后按「离山心距离升序 → ox 升序 → oz 升序」扫
  const shifts = [];
  for (let ox = -CORNER_GUARD_MAX_SHIFT; ox <= CORNER_GUARD_MAX_SHIFT; ox++) {
    for (let oz = -CORNER_GUARD_MAX_SHIFT; oz <= CORNER_GUARD_MAX_SHIFT; oz++) {
      shifts.push([ox, oz]);
    }
  }
  shifts.sort((a, b) =>
    (Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1])) || (a[0] - b[0]) || (a[1] - b[1]));

  let chosen = null;
  for (const [ox, oz] of shifts) {
    if (fitsOnTop(seed, ox, oz)) { chosen = [ox, oz]; break; }
  }
  if (!chosen) { anchorMemo.set(seed, null); return null; }

  const coords = Object.freeze({
    wx: mesa.cx + chosen[0], wz: mesa.cz + chosen[1],
    mesa: Object.freeze({ cx: mesa.cx, cz: mesa.cz, topY: mesa.topY }),
  });
  if (anchorMemo.size >= ANCHOR_MEMO_MAX) anchorMemo.delete(anchorMemo.keys().next().value);
  anchorMemo.set(seed, coords);
  return Object.freeze({
    ...coords,
    floorY: geo ? cornerGuardBaseY(coords.wx, coords.wz, seed, geo, coords.mesa) : null,
  });
}

/**
 * 占地 AABB 是否与本 region 相交（layout 层裁剪用）。
 *
 * ⚠️ 16×16 占地可跨 2×2 region（奇数坐标时），不能只在锚点所在 region 携带。
 */
export function cornerGuardOverlapsRegion(anchor, regionX, regionZ) {
  if (!anchor) return false;
  const minX = anchor.wx + CORNER_GUARD_LOCAL_MIN, maxX = anchor.wx + CORNER_GUARD_LOCAL_MAX;
  const minZ = anchor.wz + CORNER_GUARD_LOCAL_MIN, maxZ = anchor.wz + CORNER_GUARD_LOCAL_MAX;
  const rMinX = regionX * 400, rMaxX = rMinX + 399;
  const rMinZ = regionZ * 400, rMaxZ = rMinZ + 399;
  return minX <= rMaxX && maxX >= rMinX && minZ <= rMaxZ && maxZ >= rMinZ;
}

/**
 * 点是否落在占地内（16×16 矩形，本地 [−7,8]）。
 * 唯一权威（红线 1）：apply.js 的撒布剔除与植被让路都用这一份。
 */
export function inCornerGuardFootprint(wx, wz, anchors) {
  if (!anchors) return false;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= CORNER_GUARD_LOCAL_MIN && dx <= CORNER_GUARD_LOCAL_MAX &&
        dz >= CORNER_GUARD_LOCAL_MIN && dz <= CORNER_GUARD_LOCAL_MAX) return true;
  }
  return false;
}

/**
 * 瞬移落点与占地**南缘**的水平净距（格）。
 *
 * ☠️ **落点在山顶平台上，不在山脚**（用户 2026-12-07：塔在山顶，玩家要能走到塔下）。
 * 山顶爬不上去（`riser=3` > `MAX_STEP=1.0`，设计稿 §5.3 实测可达 0%），
 * 落点若在山脚，玩家永远只能仰视。
 * 取 2：紧贴塔基南缘外 2 格（塔基南缘是本地 z=8，再往南 2 格），
 * 仍在顶面内（`rt` 最小 14.77 ≫ 8 + 2 = 10）。
 */
export const CORNER_GUARD_TELEPORT_GAP = 2;

/**
 * 瞬移到石砖角楼的落点（设置面板「角楼」按钮）。
 *
 * 落点 = 占地**南缘**再向南 `CORNER_GUARD_TELEPORT_GAP` 格、x 取锚点中线。
 *
 * ⚠️ **y 必须用「山顶地表权威」+ 1，不能用 baseY**：
 * baseY 是塔基地基的高度（比山顶地表高 1~3 格），用它会让玩家**悬空**。
 * 判据转调 `cornerGuardSurfaceYAt`（地表唯一权威，红线 1），不在此复算。
 *
 * ⚠️ **唯一权威**：`Game.teleportToCornerGuard` 与 E2E 都消费本函数，不得各自复算。
 *
 * @param {number} seed
 * @returns {{x:number, y:number, z:number}|null} 该 seed 没有山时返回 null
 */
export function cornerGuardTeleportPoint(seed) {
  const a = computeCornerGuardAnchor(seed);
  if (!a) return null;
  const x = a.wx;
  const z = a.wz + CORNER_GUARD_LOCAL_MAX + CORNER_GUARD_TELEPORT_GAP;
  const y = mesaSurfaceY(a.mesa.cx, a.mesa.cz, seed, x, z) + 1;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  return { x, y, z };
}

export { cornerGuardGeometry };
