// src/gen/structures/wilden-den-data.js — Wilden Den 的纯数据（零 node 依赖）
//
// ⚠️ **不要 import `tools/wilden-den-fingerprint.mjs`**：它依赖 `node:fs`，
// 浏览器/Worker 里解析会失败 → 整个模块不加载 → Worker 起不来 → 游戏白屏
// （B1 教训，`check:arch` 抓不到这类运行时解析失败）。
// 映射表与指纹留在 `tools/` 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const WILDEN_DEN_VARIANTS = Object.freeze(['wildenDen']);

/**
 * 占地半宽（产物 bbox 38×40 ⇒ HALF_X=19、HALF_Z=20，**两轴不同**）。
 *
 * ⚠️ 不得在本仓别处再写一份字面量（红线 1）：两份会漂移出「AABB 裁剪判据与产物尺寸
 * 两套口径」，形态是结构缺一整条边而方块层面看不出。
 */
export const WILDEN_DEN_HALF_X = 19;
export const WILDEN_DEN_HALF_Z = 20;

/**
 * 地板层在**归一化坐标**里的 y（= 产物 JSON 的 floorRow）。
 *
 * ny=1 是圆形土墩底面（462 格全 dirt），塔内第一层满铺是 ny=5（1098 格，逐层最大）。
 * 落位时使该层正好坐在 baseY 上：
 * `rasterizeStructure(type, wx, floorY - (FLOOR_ROW - 1), wz, …)`。
 *
 * ⚠️ **不能用 `floorRowOf()` 读**：它读主线程模块缓存，而产物只在 GEN Worker 里加载过
 * ⇒ 主线程恒返兜底值 1（废弃堡垒/大竞技场/丛林要塞都踩过同源坑）。
 * 故这里是**派生冻结值**，与 `tools/wilden-den-fingerprint.mjs` 的 FLOOR_ROW 同源，
 * 由产物契约测试与 check:data 对账钉住。
 */
export const WILDEN_DEN_FLOOR_ROW = 5;

/**
 * 产物总高（归一化 y ∈ [1,25]）。
 * 塔顶世界高度 = floorY + (HEIGHT − FLOOR_ROW) = floorY + 20。
 */
export const WILDEN_DEN_HEIGHT = 25;