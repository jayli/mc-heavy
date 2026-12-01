// src/gen/et-spline.js — MC CubicSpline 的 Hermite 求值（山地飞地 Task 2）
//
// 上游语义：Minecraft 的 CubicSpline。Worker 同构层（无 DOM / three / fetch）。
//
// ## ☠️ 端点必须按 derivative 线性外插，不是 clamp
//
// Tectonic 报告 §2.4 记过：写成 clamp 时 `spline(idxPts, 0)` 得 −25 而正确值是 3。
// 后果是**静默的** —— 大陆度超出断点区间的格会全部取端点值，地形变成一片平板，
// 而落差/占比类断言仍能编出「合理」的数。由 test-et-terrain 的外插用例钉住。

/**
 * @typedef {{location: number, derivative: number, value: number}} SplinePoint
 */

/**
 * 求 Hermite 三次样条在 c 处的值。
 *
 * ⚠️ 调用方负责**惰性求值**：本函数只接受已算好的标量 value。
 * ET 的样条 value 可以是子样条（DF 里的内联对象），由 et-terrain.js 先按坐标
 * 定位到命中的两个端点、再只求值那两个 —— 全量求值会让成本翻数倍。
 *
 * @param {SplinePoint[]} points 按 location 升序
 * @param {number} c 坐标
 * @returns {number}
 */
export function splineAt(points, c) {
  const n = points.length;
  if (n === 0) return 0;
  const first = points[0], last = points[n - 1];
  // 端点外：value + derivative × (c − location)
  if (c < first.location) return first.value + first.derivative * (c - first.location);
  if (c > last.location) return last.value + last.derivative * (c - last.location);
  let i = 0;
  while (i < n - 1 && points[i + 1].location <= c) i++;
  const a = points[i], b = points[Math.min(n - 1, i + 1)];
  if (a === b) return a.value;
  const d = b.location - a.location;
  if (d === 0) return a.value;
  const t = (c - a.location) / d;
  const ad = a.derivative * d, bd = b.derivative * d;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a.value
    + (t3 - 2 * t2 + t) * ad
    + (-2 * t3 + 3 * t2) * b.value
    + (t3 - t2) * bd;
}

/**
 * 定位 c 命中的段索引（供惰性求值：只算 points[i] 与 points[i+1] 的 value）。
 * @param {SplinePoint[]} points
 * @param {number} c
 * @returns {{i: number, j: number, t: number, outside: 'left'|'right'|null}}
 */
export function splineSegment(points, c) {
  const n = points.length;
  if (c < points[0].location) return { i: 0, j: 0, t: 0, outside: 'left' };
  if (c > points[n - 1].location) return { i: n - 1, j: n - 1, t: 0, outside: 'right' };
  let i = 0;
  while (i < n - 1 && points[i + 1].location <= c) i++;
  const j = Math.min(n - 1, i + 1);
  const d = points[j].location - points[i].location;
  return { i, j, t: d === 0 ? 0 : (c - points[i].location) / d, outside: null };
}