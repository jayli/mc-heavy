// src/gen/structures/enclave-config.js — 山地飞地冻结常量（唯一权威）
//
// 设计稿：docs/superpowers/specs/2026-12-01-mountain-enclave-design.md §4
// 实测出处：docs/epic-terrain-migration-survey.md §13/§14
// Worker 同构层：不得 import three、不得 fetch。
//
// ⚠️ **改任何一个数之前必须重测**（每个常量都有实测出处，见各行注释）。
import { SEA_Y } from '../../voxel/constants.js';

/** 飞地硬净空半径（含台阶带）。§13.2 实测边界水上 0.138%/max11。 */
export const ENCLAVE_RADIUS = 300;

/**
 * 距 City 的最小距离。
 * §13.1 实测：只判「全世界唯一」地标时，距 City ≥1200 格 **40/40 安全**（10 seed × 4 方位）。
 * ⚠️ 循环地标（雪原/金字塔/冰封山…）**不参与选址** —— 它们无限重复，压制一次零损失。
 */
export const ENCLAVE_MIN_CITY_DIST = 1200;

/** 新地形半径（R − 50 余量，留给台阶带与海）。 */
export const ENCLAVE_INNER_RADIUS = 250;

/**
 * 飞地海床高度。
 * ⚠️ **必须从 SEA_Y 派生，不得写字面量 −3** —— 写死后 SEA_Y 改动时这里会静默漂移
 * （照 `LAKE_FLOOR_Y` / `TARN_PLATEAU_Y` 的既有手法）。
 */
export const ENCLAVE_FLOOR_Y = SEA_Y - 1;

/** ET 水平缩放。§14.5 A 档（用户 2026-12-01 批准「内部有真陡崖」）。 */
export const ENCLAVE_ET_K = 3;

/**
 * ET 高度系数。§14.5 A 档。
 * ⚠️ **内部陡坎 5.080% / max37 是用户明知代价的批准，不是缺陷** ——
 * 不得为了「让判据变绿」把它压小（那会让落差塌回平地，§14.2 已踩过）。
 */
export const ENCLAVE_ET_GAIN = 0.20;

/**
 * 形态门：圆心大陆度必须落在 ET offset 的「山地+河谷」支。
 * §14.1 实测四支：①深海 c<−1.05（常量）②海岸 −1.05~−0.18（常量）
 * ③山地+河谷 −0.18~0.3 ④高大陆度 c≥0.3（内层是河谷掩码，多数取值在样条平坦段）。
 */
export const ENCLAVE_CONT_LO = -0.18;
export const ENCLAVE_CONT_HI = 0.3;

/**
 * 落差门：内部 p99−p1 的最小值。
 * ☠️ **这道门是 §14.2 的缺陷修复**：只判距 City + 避地标会选到常量支，
 * 内部落差仅 6 格（一片平地），而其他判据全绿。
 */
export const ENCLAVE_MIN_SPAN = 20;

/** 台阶用的自然高度平滑半径（照 tarn-terrain.js 的 SLOPE_SMOOTH_RADIUS）。 */
export const ENCLAVE_SMOOTH_RADIUS = 8;

/** 选址搜索半径（世界格）。§14.3 实测 ±6000 步长 200 时 10 seed 全部有解。 */
export const ENCLAVE_SEARCH_HALF = 6000;

/** 选址粗筛步长。 */
export const ENCLAVE_SEARCH_STEP = 200;

/** 落差门的粗采样步长（廉价筛；精检在 Task 4 的逐格用例）。 */
export const ENCLAVE_SPAN_STEP = 8;