// src/gen/structures/desert-camp-data.js — 沙漠兵营地带的常量与建筑 bbox（纯数据，零依赖）
//
// ⚠️ **必须零依赖**：node 侧烘焙/门禁与浏览器/Worker 侧都要读它，而指纹模块依赖 node:fs
// （浏览器 import 会解析失败 → 模块不加载 → Worker 起不来 → 白屏）。
// 与 `ruined-citadel-data.js` / `burning-arena-data.js` 同一手法。
//
// Worker 同构（红线 8）：本文件不得 import three、不得 fetch、无 DOM。

/**
 * 营地占地半宽（格）⇒ **91×91**。
 *
 * ⚠️ **为什么是 45 而不是 60**：实测 121×121（半宽 60）在避让全 6 类地基级结构后
 * 只有 **5/8 seed 有解**，而 91×91 是 **8/8**。用户要求「必须生成」（同废弃堡垒口径）
 * ⇒ 取有解的尺寸。71×71 也 8/8 但面积少 65%，放不下 11 座。
 */
export const DESERT_CAMP_HALF = 45;

/**
 * 外缘缓坡宽度（格）：从占地边缘往外，地表在这段内线性过渡到自然高度。
 * 照 `TARN_SLOPE_WIDTH` 的手法，但营地小得多故取 8（高台地带是 24）。
 */
export const DESERT_CAMP_SLOPE = 8;

/**
 * 台地边缘的「轮廓带」宽度（格）：铺 `cut_sandstone` 而不是内圈的 `chiseled_sandstone`。
 *
 * ⚠️ **这是台地可见边界的来源**：实测 chiseled_sandstone 与 desert sand 的均值色距只有 9
 * （几乎同色），故判别力必须来自**图案差异 + 台地高差**，不能靠色差（设计稿 §2.11）。
 * 边缘换一种砂岩图案，让轮廓在俯视时可辨。
 */
export const DESERT_CAMP_RIM = 2;

/**
 * 地表高差上限档（先严后松）：取第一个有解的档。
 * 照 `BURNING_ARENA_SPANS` / `RUINED_CITADEL_SPANS` 的「相对平坦优先 + 必须生成兜底」。
 */
export const DESERT_CAMP_SPANS = Object.freeze([5, 6, 7, 8]);

/**
 * 环形搜索的最大净距（格）：从「紧贴废弃堡垒」往外扩到这么远。
 * 实测 8 seed 的最优落点距堡垒中心 104~116 格（净距 6~18）⇒ 200 足够宽松。
 */
export const DESERT_CAMP_MAX_GAP = 200;

/**
 * 营地最高点相对 `floorY` 的高度（格）= 灯塔 28。
 * 供空岛压制判据用（照 RUINED_CITADEL_HEIGHT - FLOOR_ROW 的口径）。
 * ⚠️ 取产物实测的最高 height（campLighthouse 28），不是猜的。
 */
export const DESERT_CAMP_MAX_HEIGHT = 28;

/**
 * 8 件建筑的 key（与 `assets/structures/camp.meta.json` 的 buildings 键一致）。
 * ⚠️ 顺序确定性：布局按此顺序遍历。
 */
export const DESERT_CAMP_KEYS = Object.freeze([
  'campLighthouse', 'campGuardTower', 'campBarracks', 'campArchery',
  'campCombatAcademy', 'campBarracksTower', 'campGatehouse', 'campStable',
  'campGatehouseO1',
]);

/**
 * 逐件产物的**精确 bbox**（相对 anchor，居中后）—— 从 P2 烘焙实测抄来。
 *
 * ⚠️ **为什么要抄一份**：Worker 侧不能 import `tools/camp-fingerprint.mjs`（依赖 node:fs）。
 * 与 `ruined-citadel-data.js` 的 HALF_X/HALF_Z 同一手法：纯数据在这里，node 侧权威在指纹模块，
 * `check:data` 双向钉住两者相等 —— 只改一边会让布局用的 bbox 与真实产物漂移，
 * 而**方块层面完全看不出**（建筑重叠或超界 1~2 格）。
 *
 * ⚠️ **loX/hiX 不对称是正常的**：偶数跳度居中后必然偏一格（width=26 ⇒ loX=-12, hiX=13）。
 * 布局判据必须用精确 bbox，**不能用 width/2 当对称半宽**。
 * ⚠️ **8 个 key 全用到**（campGatehouse 的基准朝向未用，用的是它的 o=1 变体）。
 */
export const DESERT_CAMP_BBOX = Object.freeze({
  campLighthouse: Object.freeze({ loX: -6, hiX: 6, loZ: -8, hiZ: 9, height: 28 }),
  campGuardTower: Object.freeze({ loX: -3, hiX: 3, loZ: -3, hiZ: 3, height: 27 }),
  campBarracks: Object.freeze({ loX: -12, hiX: 13, loZ: -5, hiZ: 6, height: 14 }),
  campArchery: Object.freeze({ loX: -12, hiX: 13, loZ: -5, hiZ: 6, height: 14 }),
  campCombatAcademy: Object.freeze({ loX: -12, hiX: 13, loZ: -5, hiZ: 6, height: 14 }),
  campBarracksTower: Object.freeze({ loX: -5, hiX: 5, loZ: -5, hiZ: 5, height: 19 }),
  campGatehouse: Object.freeze({ loX: -8, hiX: 9, loZ: -2, hiZ: 3, height: 19 }),
  campStable: Object.freeze({ loX: -7, hiX: 8, loZ: -7, hiZ: 8, height: 20 }),
  // 城门楼的 o=1 变体：**烘焙期已旋转并重居中**，故它是独立产物有自己的 bbox。
  // ⚠️ **不能用 rotatedBBox('campGatehouse', 1) 算它**：那个函数旋转后**不重居中**
  //    （得 z[-9,8]），而烘焙重居中后是 z[-8,9] —— 偶数跳度下中心约定差 1 格。
  //    两者跳度相同（6×18）但偏移不同，用错会让建筑偏一格。
  campGatehouseO1: Object.freeze({ loX: -2, hiX: 3, loZ: -8, hiZ: 9, height: 19 }),
});