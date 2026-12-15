// src/gen/structures/end-city-data.js — 末地城的纯数据（零 node 依赖）
//
// ⚠️ 不要 import `tools/end-city-fingerprint.mjs`：它依赖 `node:fs`，浏览器/Worker
// 里解析会失败 → Worker 起不来 / 游戏白屏（B1 教训）。
// 映射表与指纹留在 tools/ 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const END_CITY_VARIANTS = Object.freeze(['endCity']);

/**
 * 本地坐标范围（产物内实际坐标；锚点 = 世界坐标加本地偏移）。
 * 源内容 bbox 134×87，x 偶数不对称 [-67,66]，z 对称 [-43,43]。
 */
export const END_CITY_LOCAL_MIN_X = -67;
export const END_CITY_LOCAL_MAX_X = 66;
export const END_CITY_LOCAL_MIN_Z = -43;
export const END_CITY_LOCAL_MAX_Z = 43;

/**
 * 占地半宽（AABB / region 裁剪用；与上面区间同源）。
 * ⚠️ 不得在本仓别处再写一份字面量（红线 1）。
 */
export const END_CITY_HALF_X = 67;
export const END_CITY_HALF_Z = 43;

/**
 * 平台顶面在归一化坐标里的 y（= 产物 JSON 的 floorRow）。
 * 源平台 y=17、最低内容 y=4 ⇒ 17−4+1 = 14。
 */
export const END_CITY_FLOOR_ROW = 14;

/** 产物总高（归一化 y∈[1,91]） */
export const END_CITY_HEIGHT = 91;

/** 平台面到塔顶的高度差 = 91 − 14 = 77（顶层世界 y = floorY + 77） */
export const END_CITY_TOP_DY = END_CITY_HEIGHT - END_CITY_FLOOR_ROW;

/** 植被管理区外延（格）—— 与管理区外 8 格巨树树冠半径对齐（同树篱迷宫口径） */
export const END_CITY_VEG_BAND = 8;

/**
 * 边缘随机台阶裙边的外延宽度（格）—— 从平台轮廓向外最多延伸这么远。
 *
 * 实测（8 seed，TREAD=1.5）：台阶最高需 18.4 格才降到自然地面（floorY 10 / 自然 0 的最陡侧），
 * 取 20 留余量；外圈实测零抬升（台阶已汇入自然地面）。
 * 也是「地形整形区」半径：撒布/植被/巨树在 footprint + 本值内部让路。
 */
export const END_CITY_SKIRT_BAND = 20;
