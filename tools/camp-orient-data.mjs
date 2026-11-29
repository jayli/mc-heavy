// tools/camp-orient-data.mjs — facing → orient 的映射（零 node: 依赖）
//
// ⚠️ **值必须与 `giant-pyramid-fingerprint.mjs:47` 的 `FACING_TO_ORIENT` 逐值相同**。
// 那份是 node 侧的实测标定权威（用真实 mesher 重测台阶高侧方向定的，`--census-orient`）。
// 本文件是它的**浏览器可用副本** —— 因为浏览器单测不能 import 依赖 node:fs 的指纹模块。
//
// 为什么不直接让浏览器 import 那份：它 import 了 node:fs/node:crypto，
// 浏览器解析失败 → 模块不加载 → Worker 起不来 → 白屏（check:arch 抓不到这类运行时失败）。
//
// ⚠️ 两份的一致性由 `test-camp-bake.js` 的断言 + node 侧烘焙器自检钉住：
// 烘焙器从指纹模块 import 权威值，若与本副本不符则 throw。
export const FACING_TO_ORIENT = Object.freeze({
  west: 0,   // 高侧 -X
  south: 1,  // 高侧 +Z
  east: 2,   // 高侧 +X
  north: 3,  // 高侧 -Z
});