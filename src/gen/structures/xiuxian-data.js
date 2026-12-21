// src/gen/structures/xiuxian-data.js — 修仙山庄的纯数据（零 node 依赖）
//
// ⚠️ 不要 import `tools/xiuxian-fingerprint.mjs`：它依赖 `node:fs`，浏览器/Worker
// 里解析会失败 → Worker 起不来 / 游戏白屏（B1 教训）。
// 映射表与指纹留在 tools/ 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const XIUXIAN_VARIANTS = Object.freeze(['xiuxian']);

/**
 * 本地坐标范围（产物内实际坐标；锚点 = 世界坐标加本地偏移）。
 * bbox 183×187（奇数宽对称，同树篱迷宫口径）。
 */
export const XIUXIAN_LOCAL_MIN_X = -91;
export const XIUXIAN_LOCAL_MAX_X = 91;
export const XIUXIAN_LOCAL_MIN_Z = -93;
export const XIUXIAN_LOCAL_MAX_Z = 93;

/** 占地半宽（AABB / region 裁剪用；与上面区间同源） */
export const XIUXIAN_HALF_X = 91;
export const XIUXIAN_HALF_Z = 93;

/** 地板层（归一化 y 最低层 = 1；源取 y≥2） */
export const XIUXIAN_FLOOR_ROW = 1;

/** 产物总高（归一化 y∈[1,153]） */
export const XIUXIAN_HEIGHT = 153;

/** 平台面到塔顶的高度差 = 153 − 1 = 152（顶层世界 y = floorY + 152） */
export const XIUXIAN_TOP_DY = XIUXIAN_HEIGHT - XIUXIAN_FLOOR_ROW;

/** 植被管理区外延（格）—— 与迷宫/末地城/宫殿口径对齐（巨树树冠最大外伸 8） */
export const XIUXIAN_VEG_BAND = 8;

/** 向北搜索最远距离（格）。按实测最大带 z≈−5500，取 5600（不是 palace 的 2400） */
export const XIUXIAN_MAX_GAP = 5600;

/** 经度搜索半宽（相对 City 中心 x；实测最远 x≈±2400） */
export const XIUXIAN_SEARCH_HALF_X = 2400;

/** 「真实沙漠斑块」最小粗筛格数（同树篱迷宫/恶地/末地城口径） */
export const XIUXIAN_MIN_PATCH_CELLS = 100;

/** 目标平坦跨度（实测合法窗 span 恒 10；达到即停 —— 即「首个合法候选胜」） */
export const XIUXIAN_FLAT_TARGET = 10;

/** 每个候选窗的精检预算（次）—— 34,221 格/次 × 3 噪声函数，16 足够（实测 5~20 次命中） */
export const XIUXIAN_EXACT_BUDGET = 16;

/** 瞬移落点与占地南缘的水平净距（格） */
export const XIUXIAN_TELEPORT_GAP = 6;

/** 瞬移方位扫描的最大距离 / 步长（同恶地高山/末地城口径） */
export const XIUXIAN_TELEPORT_PROBE_MAX = 96;
export const XIUXIAN_TELEPORT_PROBE_STEP = 4;
