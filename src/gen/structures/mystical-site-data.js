// src/gen/structures/mystical-site-data.js — 神秘祭坛的纯数据（零 node 依赖）
//
// ⚠️ **不要 import `tools/mystical-site-fingerprint.mjs`**：它依赖 `node:fs`，
// 浏览器/Worker 里解析会失败 → 整个模块不加载 → Worker 起不来 → 游戏白屏
// （B1 教训，`check:arch` 抓不到这类运行时解析失败）。
// 映射表与指纹留在 `tools/` 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §3.1 / §4.5
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const MYSTICAL_SITE_VARIANTS = Object.freeze(['mysticalSite']);

/**
 * 占地半宽（内容 bbox **16×7×16** ⇒ HALF_X=HALF_Z=7）。
 *
 * ☠️ **偶数边长 ⇒ 本地坐标不对称**：16 宽以中心为原点时是 **x/z ∈ [−7, 8]**，
 * 不是 [−7,7]。用 ±HALF 当窗口会漏掉最东/最南那一列（16 格只覆盖 15 格），
 * 形态是祭坛缺一整条边而方块层面看不出。
 * ⇒ 逐格扫描必须用 `MYSTICAL_SITE_LOCAL_MIN..MYSTICAL_SITE_LOCAL_MAX`。
 *
 * ⚠️ HALF 仍保留：AABB 粗判与既有大结构的冲突判据用它（保守方向，多算一格无害）。
 */
export const MYSTICAL_SITE_HALF_X = 7;
export const MYSTICAL_SITE_HALF_Z = 7;

/** 产物本地坐标的真实闭区间（**唯一权威**，逐格扫描/落位/单测共用） */
export const MYSTICAL_SITE_LOCAL_MIN = -7;
export const MYSTICAL_SITE_LOCAL_MAX = 8;

/**
 * 地板层在**归一化坐标**里的 y（= 产物 JSON 的 floorRow）。
 *
 * ☠️ **本结构是 1，不是妖巢的 5**：实测 256 列 `colMinNy` **恒为 1**
 * （y=0 层 256 格 dirt 满铺就是地板），逐层格数
 * `y0:256 y1:84 y2:36 y3:39 y4:46 y5:34 y6:4`。
 * 照抄妖巢的 5 会让 baseY 差 4 格 ⇒ 建筑被埋（妖巢文件头记了漏这项导致 2653 格被埋）。
 *
 * ⚠️ **不能用 `floorRowOf()` 读**：它读主线程模块缓存，而产物只在 GEN Worker 里加载过
 * ⇒ 主线程恒返兜底值 1。本结构恰好也是 1，但**不得依赖这个巧合** ——
 * 故这里是派生冻结值，由产物契约测试与 check:data 对账钉住。
 */
export const MYSTICAL_SITE_FLOOR_ROW = 1;

/** 产物总高（归一化 y ∈ [1,7]）。祭坛顶世界高度 = floorY + (HEIGHT − FLOOR_ROW) = floorY + 6。 */
export const MYSTICAL_SITE_HEIGHT = 7;
