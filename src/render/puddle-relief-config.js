// src/render/puddle-relief-config.js — 水汪表面「凹凸 + 柔化」的标定常量与纯函数（**three-free**）
//
// 设计稿：docs/superpowers/specs/2026-12-22-puddle-surface-relief-design.md
// TSL 侧在 `puddle-reflect.js`，两者公式**必须逐项一致**（红线 1：同一事实只有一份权威）。
//
// ## 本轮要什么（用户 2026-12-22）
//
// 「现在水洼镜面反射直接反射就像一面镜子，没有水面凹凸不平的感觉……
//  **镜面反射高度就不调整了，只调整一下镜面的凹凸感即可**。」
//
// ⇒ 只改**采样端**：世界坐标静态斜率场扰动 UV + mip 随距离渐增 + 可选多抽头柔化。
// **零新增 render pass / 零新增 RT / 不动镜面高度**。
// （分支 `fix/puddle-mirror-height-and-flicker` 的多高度档 RT 是另一件事：
//  每档一条反射 pass ⇒ draw call 线性增 ⇒ 用户实测更卡，本轮不搬。）
//
// ## 两条已确认口径（ask_user_question，2026-12-22）
//
// ① **静态凹凸，不随时间流动** —— 不给湿表面引入时钟。
//    这保住 `2026-11-22-wet-surface-rebuild-design.md` §3 的非目标「湿表面无动画」，
//    也保住全部既有 Tier 4 像素判据「不需要冻相位」的前提。
// ② **强度交给用户拨** —— 三个 uniform 暴露到既有水面调参坞（不持久化）。
//
// ⚠️ 下面的数值是**用户 2026-12-22 实玩手调定档**（凹凸 0.019 / 朝胧 1 级 / 柔化 25%），
//    不是我的估值：照值落地，判据按新值重标而不放宽容差。
//    （`PUDDLE_SOFT_RADIUS` 是空间尺度、不在面板上，已按 GPU 扇描定档 4.0。）
// ⚠️ 本文件不 import three / three/tsl（Node 单测直接读）。

/**
 * 凹凸幅度（UV 空间）—— 水汪表面起伏把倒影揉开的强度。
 *
 * **0.019（用户 2026-12-22 实玩拨定）**。参照 ocean 的 `REFLECT_DISTORT = 0.024`
 * （用户标定的「明显随波晃动，形体仍可辨」档）：水汪要的是「凹凸」而不是「晃」
 * ⇒ 略小于它；且水汪斑块只有 ≈3 格，幅度过大倒影会揉成色块（看不出映的是什么）。
 */
export const PUDDLE_RELIEF_AMT = 0.019;

/** 面板上界（与 ocean 的 `setReflectDistort` 上界 0.08 同量级但更紧，理由见 AMT）。 */
export const PUDDLE_RELIEF_MAX = 0.06;

/**
 * 宽层噪声尺度（世界 xz ⇒ λ≈2.5 格）—— 主导起伏，与水汪斑块（≈3 格）同量级。
 * ⚠️ 必须**小于**细层尺度（= 斑块更大），否则「凹凸」变成高频砂纸而不是水面起伏。
 */
export const PUDDLE_RELIEF_SCALE_WIDE = 0.40;

/** 细层噪声尺度（λ≈0.7 格）—— 只近处生效，给水面颗粒感。 */
export const PUDDLE_RELIEF_SCALE_FINE = 1.45;

/** 细层相对宽层的权重（∈(0,1)：细层是点缀，不能盖过宽层）。 */
export const PUDDLE_RELIEF_FINE_K = 0.55;

/**
 * 两层噪声的 z 偏移（非零常量）。
 *
 * ⚠️⚠️ **必须与积水噪声（z=0）和云影（z=7.3）都不相关**：否则凹凸边界与水汪边界重合，
 * 看起来像「每摊水自带一块歪图」而不是「水面有起伏」（与 `WET_PUDDLE_CLOUD_SCALE`
 * 必须小于积水尺度是同一条教训）。两层之间也须互异。
 */
export const PUDDLE_RELIEF_Z_WIDE = 3.1;
export const PUDDLE_RELIEF_Z_FINE = 9.7;

/**
 * 凹凸满幅度的水平距离（格）。近处全额 —— 玩家注视的就是脚下水汪。
 * 取 14：覆盖近地面注视区，又不至于让远处高频噪声上屏。
 */
export const PUDDLE_RELIEF_NEAR = 14;

/**
 * 凹凸归零的水平距离（格）。远景倒影已被雾吃掉，那里再扰只会变成无意义的高频噪声
 * （与 ocean 的 `REFLECT_DISTORT_FAR` 同一理由）。
 */
export const PUDDLE_RELIEF_FAR = 46;

/**
 * 水汪倒影的**基础朝胧度**（mip 级别）。
 *
 * **1（用户 2026-12-22 实玩拨定）**。
 *
 * ⚠️⚠️ **它是水汪自己的标定常量，不再复用 ocean 的 `REFLECT_MIP_LEVEL`（=2）**：
 * 用户拨定的水汪朝胧（1 级）与海面（2 级）**已分岔** ⇒ 再读同一份会把用户的值
 * 静默改回 2（红线 1 的「同一事实只有一份权威」指的是**同一个事实**；
 * 海面朝胧与水汪朝胧自本轮起是两个事实，各有一份权威）。
 * ⚠️ 远处仍会自动再糊 `PUDDLE_BLUR_FAR_ADD`（1.5）⇒ 远端 level ≈ 2.5。
 */
export const PUDDLE_BLUR_LEVEL = 1;

/**
 * 多抽头柔化强度（0 ⇒ **逐位回到「只有凹凸 + mip」**，第六级零回归锚点）。
 *
 * 为什么 mip 之外还要它：mip 是盒式降采样（各向异性、带方块感），
 * 抽头是圆核加权 ⇒ 给的是**各向同性的柔**，让凹凸读作水面而不是「一张被推歪的图」。
 *
 * **0.25（用户 2026-12-22 实玩拨定「25%」）**：柔化轻度、倒影形体清楚
 * （既有「内容级空间对应」用例守住这条）。
 * ⚠️ 它是**强度**旋钮（用户可拨 0~1），与半径 `PUDDLE_SOFT_RADIUS` 分工不同：
 *    半径定「柔性的空间尺度」（已扇描定档 4.0），强度定「柔了多少」。
 */
export const PUDDLE_SOFT_K = 0.25;

/**
 * 抽头半径（以**当前 mip** 的 texel 为单位）。
 *
 * ## 取值 4.0 的扇描依据（2026-12-22 GPU 实测，水汪掩码内 39k 像素）
 *
 * | 半径 | soft 0↔1 位级差分 | meanAbs |
 * |---|---|---|
 * | 1 | 491 | 0.0079 |
 * | **4** | **2235** | **0.0441** |
 * | 16 | 5144 | 0.1159 |
 *
 * 1 texel 的效应几乎被 8bit 量化吞掉（meanAbs 0.0079 ⇒ 绝大多数像素不变）；
 * 16 texel 开始把倒影形体糊掉（用户要「凹凸感」不是「糊成一团」）。
 * 取 4：效应可辨（meanAbs 0.044）且形体仍在。
 *
 * ⚠️ **缺陷态负向对照已验**：把抽头全改成采中心 UV ⇒ 差分归 **0**
 *    ⇒ 本旋钮的判据有判别力（不是恒真）。
 */
export const PUDDLE_SOFT_RADIUS = 4.0;

/**
 * 远处额外 mip（`farT=1` 时 level = 基础档 + 它）。
 *
 * 远处水汪的镜面高度错位更明显（本轮不修高度）⇒ 用更高 mip 糊掉偏差，
 * 与分支「近处严格 / 远处模糊」的**远处那一半**同手法，但不需要多 RT。
 */
export const PUDDLE_BLUR_FAR_ADD = 1.5;

// ---------------------------------------------------------------- 局部纯函数
// ⚠️ 不能 import three/tsl 的 clamp/smoothstep —— 本文件要在 Node 单测里求值。
// 与 GLSL/TSL 的 smoothstep 同定义（Hermite 插值，端点外钳制）。

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * 凹凸幅度按水平距离衰减（GPU 侧 `oneMinus(smoothstep(NEAR, FAR, dist))` 的 CPU 同构）。
 *
 * 与 `water-reflect-config.js` 的 `reflectDistortAt` 同定义（近处全额 / 远处归零 / 中间单调），
 * 但**不共用常量**：那是海面的波场尺度，水汪是「一摊水」的尺度。
 *
 * @param {number} dist 片元到相机的水平距离（格）
 * @param {number} [amt=PUDDLE_RELIEF_AMT] 基准幅度（0 ⇒ 恒 0，零回归锚点）
 * @returns {number} 0..amt
 */
export function puddleReliefAt(dist, amt = PUDDLE_RELIEF_AMT) {
  if (!Number.isFinite(dist)) return 0;
  if (!(amt > 0)) return 0;
  if (!(dist > PUDDLE_RELIEF_NEAR)) return amt;
  if (dist >= PUDDLE_RELIEF_FAR) return 0;
  return amt * (1 - smoothstep(PUDDLE_RELIEF_NEAR, PUDDLE_RELIEF_FAR, dist));
}

/**
 * 采样 mip 级别 = 基础档 + 远处增量（GPU 侧 `uPuddleBlur + farT × FAR_ADD` 的 CPU 同构）。
 *
 * ⚠️ 方向与 `puddleReliefAt` **相反**：远处凹凸归零、但模糊升高。
 * 两者都用同一对 NEAR/FAR 边界 ⇒ 过渡带重合，观感连续（不出硬环）。
 *
 * @param {number} dist 水平距离（格）
 * @param {number} base 基础 mip（水汪自己的标定档 `PUDDLE_BLUR_LEVEL`）
 * @param {number} [farAdd=PUDDLE_BLUR_FAR_ADD] 远处额外档
 * @returns {number} base..base+farAdd
 */
export function puddleBlurLevelAt(dist, base, farAdd = PUDDLE_BLUR_FAR_ADD) {
  const b = Number.isFinite(base) ? base : PUDDLE_BLUR_LEVEL;
  if (!Number.isFinite(dist)) return b;
  const t = smoothstep(PUDDLE_RELIEF_NEAR, PUDDLE_RELIEF_FAR, dist);
  return b + (Number.isFinite(farAdd) ? farAdd : 0) * t;
}

/**
 * 多抽头柔化权重（钳 0..1）。**0 必须是恒等**（`mix(center, blur4, 0)` 逐位取中心）。
 * @param {number} k @returns {number} 0..1
 */
export function puddleSoftWeightAt(k) {
  return Number.isFinite(k) ? clamp01(k) : 0;
}

/**
 * 面板钳制：凹凸幅度（非法回落默认，范围 0..`PUDDLE_RELIEF_MAX`）。
 * 与 `Game.setReflectDistort` 同手法（钳制 + 返回生效值，供滑块回写）。
 * @param {*} v @returns {number}
 */
export function puddleReliefClamp(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return PUDDLE_RELIEF_AMT;
  return Math.max(0, Math.min(PUDDLE_RELIEF_MAX, n));
}

/**
 * 面板钳制：基础 mip（整数档 0..4，非法回落**水汪自己的默认** `PUDDLE_BLUR_LEVEL`）。
 * 与 `Game.setReflectBlur` 同口径（`Math.round` + 钳制），但回落值不同源：
 * 用户 2026-12-22 把水汪朝胧拨到 1 级，而海面仍是 2 级。
 * @param {*} v @returns {number}
 */
export function puddleBlurClamp(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return PUDDLE_BLUR_LEVEL;
  return Math.max(0, Math.min(4, n));
}