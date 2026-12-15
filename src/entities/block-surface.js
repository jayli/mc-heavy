// src/entities/block-surface.js — 射线与方块**外表面**的接触点 + 入射面法线（纯函数）
//
// 从 `cinder-system.js` 抽出给飞龙火球共用：两者都用体素 DDA 判方块命中，
// 爆炸视觉都要画在**表面接触点**而不是块心（用户 2026-11-19：「碰到方块表面就爆炸，
// 而不是跑到方块内部爆炸」）。同一事实只留一份实现（红线 1）。
//
// 同构层：无 DOM、无 three。

/**
 * 射线与方块**外表面**的接触点（用户：「碰到方块表面就爆，不是跑到内部爆」）。
 *
 * 两种情形必须分开（实测）：
 * ① **起点在格外**：DDA 的 `dist` 就是精确入射参数（实测纯 −Z 射线得 z=−5.000000），
 *    `from + dir×dist` 即接触点，`normal` 是入射面法线。
 * ② **起点已在格内**（逐步判定的常态：上一帧末位置已跨进方块）：
 *    DDA 给 `dist=0` / `normal=[0,0,0]` ⇒ 直接用它会拿到**方块内部的点**
 *    （实测 z=−5.75，已在表下 0.75 格）。
 *    此时把起点**沿运动反方向投影回本步线段与格面的交点**：
 *    对每个轴算「从 from 退到该格两个边界」的参数，取**最小的非负回退量**
 *    ⇒ 那正是本步刚刚跨过的那个面。
 *
 * ⚠️⚠️ **「起点已埋在实心内」走的是②，不是另一条分支**（实测确认）：
 * `raycastVoxel` 从 `from` 开始逐格查，**起点格本身就先被命中** ⇒ 只要 `from` 在实心内，
 * 它必返 `dist=0` / `normal=[0,0,0]`（探针实测：fromSolid=true 时 dist 恒 0）。
 * 所以②的回退逻辑同时覆盖了「刚跨进一格」与「穿坡时已埋在土里」两种情形。
 *
 * ⚠️ 不得回退成 `blockPos + 0.5`（块心）—— 那就是用户报的缺陷本身。
 *
 * @param {number[]} from 本步起点 @param {number[]} dir 已归一化
 * @param {{dist:number, normal:number[], blockPos:number[]}} hit DDA 结果
 * @param {object} world 体素世界（需 `isSolid(x,y,z)`）
 * @returns {{at:number[], normal:number[]}}
 */
export function blockSurfacePoint(from, dir, hit, world) {
  const cell = hit.blockPos;
  const d = Number.isFinite(hit.dist) ? hit.dist : 0;
  const n = Array.isArray(hit.normal) ? hit.normal : [0, 0, 0];
  const hasNormal = n[0] !== 0 || n[1] !== 0 || n[2] !== 0;
  if (d > 1e-9 && hasNormal) {
    return {
      at: [from[0] + dir[0] * d, from[1] + dir[1] * d, from[2] + dir[2] * d],
      normal: [...n],
    };
  }
  /**
   * ② 起点已在实心格内（DDA 必返 dist=0）⇒ 沿 −dir 回退找**最后一个空气位置**。
   *
   * ⚠️⚠️ **不能只退到「命中格的最近边界」**（首版这里错过，浏览器实测）：
   * 穿坡时岩石已埋在土里，命中格的六个面**全是实心**
   * （实测 `outwardSolid=true` 且 `inwardSolid=true`）⇒ 退到那个面仍在土里，
   * 爆炸仍画在地底。必须退到**真正露天的那一面**。
   *
   * 手法：粗退（1/8 格）找首个空气点 → 二分逐近实心边界（12 轮 ⇒ 误差 <1e-4 格）。
   * 回退上限 = 2 格（单步最大 18×0.2=3.6 格，但埋入深度实测 ≤1 格；取 2 留余）。
   */
  const solidAt = (p) => world.isSolid(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]));
  const backMax = 2;
  const h = 1 / 8;
  let airK = -1;
  for (let k = h; k <= backMax; k += h) {
    const p = [from[0] - dir[0] * k, from[1] - dir[1] * k, from[2] - dir[2] * k];
    if (!solidAt(p)) { airK = k; break; }
  }
  if (airK < 0) {
    // 整段都在实心里（极端 dt 尖峰 / 出生就在土里）⇒ 保底取命中格顶面
    return { at: [cell[0] + 0.5, cell[1] + 1, cell[2] + 0.5], normal: [0, 1, 0] };
  }
  // 二分：lo = 空气侧，hi = 实心侧
  let lo = airK;
  let hi = 0;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const p = [from[0] - dir[0] * mid, from[1] - dir[1] * mid, from[2] - dir[2] * mid];
    if (solidAt(p)) hi = mid; else lo = mid;
  }
  const at = [from[0] - dir[0] * lo, from[1] - dir[1] * lo, from[2] - dir[2] * lo];
  // 法线：空气格 → 实心格 跨的那个轴（取与运动方向最对齐的那个）
  const pa = at.map(Math.floor);
  const pb = [from[0] - dir[0] * hi, from[1] - dir[1] * hi, from[2] - dir[2] * hi].map(Math.floor);
  const normal = [0, 0, 0];
  let axis = -1;
  let bestDot = -1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] === pb[i]) continue;
    if (Math.abs(dir[i]) > bestDot) { bestDot = Math.abs(dir[i]); axis = i; }
  }
  if (axis >= 0) {
    normal[axis] = dir[axis] > 0 ? -1 : 1;
    at[axis] = dir[axis] > 0 ? pb[axis] : pb[axis] + 1;   // 钉在面上
  } else {
    normal[1] = 1;
  }
  return { at, normal };
}
