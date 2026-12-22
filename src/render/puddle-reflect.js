// src/render/puddle-reflect.js — 积水斑的**真倒影**：复用 ocean 已验收的 reflector RT
//
// 用户 2026-11-23 裁定走方案 A：「用目前已有的成熟方案，在地面水汪上构建镜像映射」。
//
// ## 为什么复用而不是自建（复盘 docs/retro-2026-11-23-puddle-mirror-reflection.md）
//
// 自建镜像 pass 那轮卡在「BatchedMesh + 逐实例 atlas UV」的适配上（RT 内容错）。
// 而 `ocean.js` 的 reflector **已在本仓跑通并被验收**
// （`tests/water-reflect.spec.mjs`：signal > 0.05、噪声底 < 0.01、天空不撕碎），
// 它已经解决了全部适配问题。**复用它 = 不重复踩那些坑。**
//
// ## 三条直接沿用既有口径（不自己发明）
//
// ① **采样 UV 用 `screenUV.flipX()`** —— 这是 three reflector 的默认口径
//    （`_defaultUV = screenUV.flipX()`），ocean 也用它。**不需要投影矩阵**：
//    reflector 的虚拟相机与主相机共享投影矩阵，屏幕空间 UV 天然对齐。
//    ⚠️ `.flipX()` 必须保留：RT 是渲染目标纹理，去掉它倒影上下颠倒，
//    而「颠倒的倒影看起来也有点像倒影」，极易误判为正确（ocean 注释已记）。
// ② **mip 模糊**：用户要「模糊一些」，基础档取**水汪自己的** `PUDDLE_BLUR_LEVEL`（=1）。
//    ⚠️ 2026-12-22 用户实玩把水汪朦胧拨到 1 级，而海面 `REFLECT_MIP_LEVEL` 仍是 2
//    ⇒ 两个事实已分岔，不得再读同一份（否则把用户的值静默改回 2）。
// ③ **multi-draw 守卫**：反射 pass 会覆写 BatchedMesh 的 `_indirectTexture`，
//    必须 `beginReflectGuard()/endReflectGuard()` 成对隔离（自建那轮我漏了这一步）。
//
// ## 与 ocean 的唯一差异：镜面高度
//
// ocean 的镜面是海平面（屏幕对齐的大平面），地面水汪在**玩家脚下那一层**。
// 二者高度不同 ⇒ 几何上是近似。用户要「模糊一些」，mip 正好掩盖偏差。
// **只朝上面生效**（用户裁定：只管地面，墙面完全不参与 ⇒ 岩壁光晕无从产生）。
//
// ## 2026-12-22 增量：表面凹凸 + 柔化（**只改采样端，不动镜面高度**）
//
// 设计稿：docs/superpowers/specs/2026-12-22-puddle-surface-relief-design.md
// 用户：「现在直接反射的效果就像一面镜子，没有水面凹凸不平的感觉……
// 镜面反射高度就不调整了，只调整一下镜面的凹凸感即可。」
//
// 三层（各自独立可关，常量与 CPU 同构在 `puddle-relief-config.js`）：
//   ① **凹凸**：世界 xz 上的双层静态 perlin 斜率场扰动采样 UV（近处细、远处粗）。
//      ⚠️ **无时间项**（用户口径：静态凹凸）⇒ 相机与世界静止时画面逐位静止，
//      既有全部 Tier 4 像素判据不需要冻相位（保住 wet-surface 设计稿 §3 的「无动画」非目标）。
//   ② **柔化（mip）**：level = 基础档 + 远处增量 × farT，用 **uniform** 而不是写死
//      （改档不重建节点树 ⇒ 不重编译着色器 ⇒ 不卡帧，ocean 已记这条）。
//   ③ **柔化（圆核抽头）**：4 个对角抽头加权平均（半径 = 当前 mip 的 texel × 4.0，
//      已 GPU 扇描定档：1/4/16 → 水汪掩码内差分 491/2235/5144 字节）。
//      mip 是盒式降采样（带方块感），抽头是圆核 ⇒ 各向同性的柔，
//      让凹凸读作水面而不是「一张被推歪的图」。
//
// ⚠️⚠️ **抽头必须用 `reflectTexture.sample(uv).level(lvl)`，禁止 `reflectTexture.clone()`**：
// `ReflectorNode.clone()` 只共享 base、**value 独立** ⇒ 新 clone 停在从未渲染的占位 RT
// ⇒ 抽头采到空图（黑）。而 `TextureNode.sample()` 内部 clone 后会设
// `referenceNode = this.getBase()`，`value` 的 getter/setter 都委托给它 ⇒ 与本体共享真 RT。
// （ocean.js 的 `reflectTexture` 句柄注释与分支调研文档都记过这条坑。）
//
// ⚠️ 本轮**不搬**分支 `fix/puddle-mirror-height-and-flicker` 的多高度档 RT：
// 那需要每档一条反射 pass（体素三通道各重渲一遍，draw call 线性增）⇒ 用户实测更卡。
//
// ## 已知硬约束（v3.31 注释记过，本轮必须正面处理）
//
// ⚠️⚠️ 体素材质采样反射 RT 时，若反射 pass 正在写同一张 RT ⇒ WebGPU 报
// `writable usage and another usage in the same synchronization scope` ⇒ 整帧作废。
// v3.31 当初就是因此删掉了地面 RT 采样。
// **本轮解法**：反射 pass 期间把 `uPuddleReflect` 临时置 0 **并不够**
// （texture 节点仍在 bind group 里，WebGPU 按绑定算 usage）⇒ 必须在反射 pass 期间
// **把体素三通道的材质换成不引用该 RT 的替身**，pass 后换回。
// 替身材质必须保留 atlas 采样与 packed 语义（否则 RT 内容错 —— 自建那轮的教训）。
import {
  float, vec2, vec3, mix, min, oneMinus, clamp, step, screenUV, uniform,
  positionWorld, cameraPosition, length, smoothstep, int, textureSize,
  mx_noise_vec3 as perlinVec,
} from 'three/tsl';
import {
  PUDDLE_RELIEF_AMT, PUDDLE_RELIEF_SCALE_WIDE, PUDDLE_RELIEF_SCALE_FINE,
  PUDDLE_RELIEF_FINE_K, PUDDLE_RELIEF_NEAR, PUDDLE_RELIEF_FAR,
  PUDDLE_RELIEF_Z_WIDE, PUDDLE_RELIEF_Z_FINE,
  PUDDLE_SOFT_K, PUDDLE_SOFT_RADIUS, PUDDLE_BLUR_FAR_ADD, PUDDLE_BLUR_LEVEL,
} from './puddle-relief-config.js';

/** 积水倒影强度上限（mix 有界 ⇒ 不钳白）。 */
export const PUDDLE_REFLECT_STRENGTH = 0.55;

/** 屏幕边缘淡出带（UV 单位）：贴边/出界淡出，避免取到垃圾像素。 */
export const PUDDLE_REFLECT_EDGE_FADE = 0.06;

/**
 * 表面凹凸与柔化的 uniform（**模块级单例**，与 `WET_SURFACE_UNIFORMS` 同手法）。
 *
 * ⚠️ 恒创建（即使雨天档未开启）：句柄存在 ⇒ 装配层与面板无条件可写。
 * ⚠️ **不 freeze**：Tier 4 要能单变量写成员做 A/B。
 * ⚠️ 消费方（`Game` 的三个 setter / 调参坞 / spec）必须 import **同一模块实例**
 *    （页面里经同源 URL import）—— 另取一份实例会写了不生效（静默）。
 */
export const PUDDLE_RELIEF_UNIFORMS = {
  /** 凹凸幅度（UV 空间）。**0 ⇒ 无凹凸**（第五级零回归锚点）。 */
  uPuddleRelief: uniform(PUDDLE_RELIEF_AMT),
  /** 基础 mip 档（水汪自己的标定常量 `PUDDLE_BLUR_LEVEL`，用户 2026-12-22 拨定 1 级）。 */
  uPuddleBlur: uniform(PUDDLE_BLUR_LEVEL),
  /** 圆核抽头柔化强度。**0 ⇒ 逐位回到「只有凹凸 + mip」**（第六级零回归锚点）。 */
  uPuddleSoft: uniform(PUDDLE_SOFT_K),
};

/**
 * 造「积水真倒影」的混合节点。
 *
 * @param {{reflectTexture: object, puddleW: object, uStrength: object}} deps
 *   `reflectTexture` ocean 交出的 `reflectTexture`（ReflectorNode.clone()）
 *   `puddleW`        积水权重（已含 topGate × uWetPuddleRefl × shelterGate）
 *   `uStrength`      本功能的开关强度 uniform（0 ⇒ 逐位回到 v3.32b）
 * @returns {{rgb: object, k: object}} 倒影颜色与混合权重
 */
export function createPuddleReflectNode({ reflectTexture, puddleW, uStrength }) {
  const U = PUDDLE_RELIEF_UNIFORMS;
  const wp = positionWorld;

  // ---- 水平距离（与遮挡门同口径：只算 xz，不算 y）----
  const dist = length(vec2(wp.x.sub(cameraPosition.x), wp.z.sub(cameraPosition.z)));
  // 近处全额 / 远处归零（口径⑥：反向 smoothstep 写 oneMinus(smoothstep(lo,hi,x))）
  const nearT = oneMinus(smoothstep(float(PUDDLE_RELIEF_NEAR), float(PUDDLE_RELIEF_FAR), dist));
  // 远处模糊升高（方向与 nearT 相反，共用同一对边界 ⇒ 过渡带重合，观感连续不出硬环）
  const farT = smoothstep(float(PUDDLE_RELIEF_NEAR), float(PUDDLE_RELIEF_FAR), dist);

  // ---- 静态双层斜率场（世界 xz，**无时间项**）----
  // ⚠️ 两层 z 偏移互异且与积水（0）/云影（7.3）不相关 ⇒ 凹凸边界不与水汪边界重合。
  // ⚠️ 用 perlin 的两个独立分量做 UV 偏移 ⇒ 倒影「揉动」而不是沿对角线整体平移（ocean 同手法）。
  const wide = perlinVec(vec3(
    wp.x.mul(PUDDLE_RELIEF_SCALE_WIDE), wp.z.mul(PUDDLE_RELIEF_SCALE_WIDE),
    float(PUDDLE_RELIEF_Z_WIDE)));
  const fine = perlinVec(vec3(
    wp.x.mul(PUDDLE_RELIEF_SCALE_FINE), wp.z.mul(PUDDLE_RELIEF_SCALE_FINE),
    float(PUDDLE_RELIEF_Z_FINE)));
  const slopeX = wide.x.add(fine.x.mul(PUDDLE_RELIEF_FINE_K).mul(nearT));
  const slopeY = wide.y.add(fine.y.mul(PUDDLE_RELIEF_FINE_K).mul(nearT));
  const amt = U.uPuddleRelief.mul(nearT);

  // ★ 沿用 reflector 默认口径（ocean 同源）：screenUV.flipX()，不用投影矩阵
  const uv = screenUV.flipX().add(vec2(slopeX, slopeY).mul(amt));
  const level = U.uPuddleBlur.add(farT.mul(PUDDLE_BLUR_FAR_ADD));
  reflectTexture.uvNode = uv;
  reflectTexture.levelNode = level;
  // ⚠️ 显式拆分量：vec3(node) 在 WebGPU 静默输出黑（本仓已记两次）
  const center = vec3(reflectTexture.r, reflectTexture.g, reflectTexture.b);

  // ---- 圆核柔化：4 个对角抽头（半径 = 当前 mip 的 texel × SOFT_RADIUS）----
  // ⚠️ textureSize 返回 uvec2 ⇒ 逐分量转 float 再取倒数（节点不与裸数字算术）。
  const ts = textureSize(reflectTexture, int(level));
  const texel = vec2(float(1).div(ts.x), float(1).div(ts.y));
  const rad = texel.mul(PUDDLE_SOFT_RADIUS);
  const tap = (dx, dy) => {
    // ⚠️ `.sample()` 而不是 `.clone()`：sample 内部设 referenceNode = getBase()
    //    ⇒ value 委托给本体（真 RT）；clone 的 value 独立 ⇒ 停在占位 RT（采到黑）。
    const s = reflectTexture.sample(uv.add(vec2(rad.x.mul(dx), rad.y.mul(dy)))).level(level);
    return vec3(s.r, s.g, s.b);
  };
  const blur4 = tap(1, 1).add(tap(1, -1)).add(tap(-1, 1)).add(tap(-1, -1)).mul(0.25);
  // ⚠️ uPuddleSoft = 0 ⇒ mix 取左端 ⇒ **逐位回到只有凹凸 + mip**（零回归锚点）
  const rgb = mix(center, blur4, U.uPuddleSoft);

  const edgeD = min(min(uv.x, oneMinus(uv.x)), min(uv.y, oneMinus(uv.y)));
  const edge = clamp(edgeD.div(float(PUDDLE_REFLECT_EDGE_FADE)), float(0), float(1));
  const k = clamp(
    float(PUDDLE_REFLECT_STRENGTH).mul(puddleW).mul(uStrength).mul(edge),
    float(0), float(PUDDLE_REFLECT_STRENGTH),
  );
  return { rgb, k };
}

void [step];