// src/gen/structures/palace-data.js — 宫殿的纯数据（零 node 依赖）
//
// ⚠️ 不要 import `tools/palace-fingerprint.mjs`：它依赖 `node:fs`，浏览器/Worker
// 里解析会失败 → Worker 起不来 / 游戏白屏（B1 教训）。
// 映射表与指纹留在 tools/ 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const PALACE_VARIANTS = Object.freeze(['palace']);

/**
 * 本地坐标范围（产物内实际坐标；锚点 = 世界坐标加本地偏移）。
 * bbox 50×70（偶数宽 x 不对称，同末地城/角楼口径）。
 */
export const PALACE_LOCAL_MIN_X = -24;
export const PALACE_LOCAL_MAX_X = 25;
export const PALACE_LOCAL_MIN_Z = -34;
export const PALACE_LOCAL_MAX_Z = 35;

/** 占地半宽（AABB / region 裁剪用；与上面区间同源） */
export const PALACE_HALF_X = 25;
export const PALACE_HALF_Z = 35;

/** 地板层（归一化 y 最低层 = 1；源取 y≥2） */
export const PALACE_FLOOR_ROW = 1;

/** 产物总高（归一化 y∈[1,17]） */
export const PALACE_HEIGHT = 17;

/** 平台面到塔顶的高度差 = 17 − 1 = 16（顶层世界 y = floorY + 16） */
export const PALACE_TOP_DY = PALACE_HEIGHT - PALACE_FLOOR_ROW;

/** 植被管理区外延（格）—— 与迷宫/末地城口径对齐（巨树树冠最大外伸 8） */
export const PALACE_VEG_BAND = 8;
