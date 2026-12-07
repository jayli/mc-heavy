// src/gen/structures/corner-guard-data.js — 石砖角楼的纯数据（零 node 依赖）
//
// ⚠️ **不要 import `tools/corner-guard-fingerprint.mjs`**：它依赖 `node:fs`，
// 浏览器/Worker 里解析会失败 → 整个模块不加载 → Worker 起不来 → 游戏白屏
// （B1 教训，`check:arch` 抓不到这类运行时解析失败）。
// 映射表与指纹留在 `tools/` 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const CORNER_GUARD_VARIANTS = Object.freeze(['cornerGuard']);

/**
 * 占地半宽（内容 bbox **16×20×16**）。
 *
 * ☠️ **16 是偶数 ⇒ 本地坐标不对称**：以中心为原点时是 **x/z ∈ [−7, 8]**
 *    （与神秘祭坛同形）。**用 ±8 会多算一格**（多出的那列不在产物里 ⇒
 *    石墩会写进没有产物的列，植被管理区会误扩一格）。
 */
export const CORNER_GUARD_HALF_X = 8;
export const CORNER_GUARD_HALF_Z = 8;

/** 产物本地坐标的真实闭区间（**唯一权威**，逐格扫描/落位/单测共用） */
export const CORNER_GUARD_LOCAL_MIN = -7;
export const CORNER_GUARD_LOCAL_MAX = 8;

/**
 * 地板层在**归一化坐标**里的 y（= 产物 JSON 的 floorRow）。
 *
 * ☠️ **实测 256 列 `colMinNy` 恒为 1**（源 y=0 层是 256 格 `structurize:blocksolidsubstitution`
 *    整层占位地基，烘焙时替换成 `stone_bricks`）⇒ baseY 公式退化为 `max(顶面 y) + 1`。
 *
 * ⚠️ **不能用 `floorRowOf()` 读**：它读主线程模块缓存，而产物只在 GEN Worker 里加载过
 *    ⇒ 主线程恒返兜底值 1。本结构恰好也是 1，但**不得依赖这个巧合** ——
 *    故这里是派生冻结值，由产物契约测试与 check:data 对账钉住。
 */
export const CORNER_GUARD_FLOOR_ROW = 1;

/** 产物总高（归一化 y ∈ [1,20]）。塔顶世界高度 = floorY + (HEIGHT − FLOOR_ROW) = floorY + 19。 */
export const CORNER_GUARD_HEIGHT = 20;
