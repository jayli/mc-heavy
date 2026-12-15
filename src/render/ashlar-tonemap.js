// src/render/ashlar-tonemap.js — 上游 ASHLAR 的 AgX + display-space punch（TSL）
//
// 设计文档：docs/superpowers/specs/2026-11-27-normal-env-style-ashlar-port-design.md §3.3
// 移植来源：上游 `source/src/main/25_post.js` 的 `G_TONEMAP_FRAG`（agx / agxContrast 两个函数）
//
// ## 为什么不改帧循环（已 GPU 实测，不是推断）
//
// `renderer.library.addToneMapping(fn, id)` 是**公开 API**（`three.webgpu.js:56602`），
// 而 `getOutputCacheKey()` 含 `toneMapping`（:56004）⇒ 写 `renderer.toneMapping = id`
// 就会让输出 pass 自动重建并真的用上这条曲线。一次性探针实测：
//
//   线性 0.05 / 0.2 / 0.6 →  上游 AgX **47 / 110 / 165**
//                          three 内置 AgX 70 / 133 / 182
//                          ACES          50 / 135 / 207
//   切回 ACES 后读数**逐位回到** [50,135,207]，零 GPU 校验错误。
//
// ⇒ **不需要 RenderPipeline、不需要 pass()、不碰帧循环**。这一点很关键：
// 准心配色 / 屏外敌人箭头 / 伤害数字 / renderer.info 快照全部依赖「主 render 之后」，
// 改成 pipeline.render() 会牵动 4 处静态守卫与 35 个读 info 的 spec。
//
// ## 为什么必须自写而不能用 THREE.AgXToneMapping
//
// three 内置那组矩阵走 Rec2020 中间空间，与上游不是同一组（见 config 注释）。
// 同一输入实测差 23 luma ⇒ 直接用内置 AgX 得不到上游观感。
//
// ⚠️ 常量（矩阵/ev 区间/punch 参数）权威在 `ashlar-tonemap-config.js`（three-free），
// 本模块只负责建 TSL 节点 —— 那边能被 daynight.js 与 node 单测直接 import。
import * as THREE from 'three';
import { Fn, vec3, float, mat3, log2, pow, max, clamp, mix, uniform } from 'three/tsl';
import {
  ASHLAR_TONE_MAPPING, ACES_FILMIC_TONE_MAPPING,
  ASHLAR_AGX_INSET, ASHLAR_AGX_OUTSET,
  ASHLAR_AGX_MIN_EV, ASHLAR_AGX_MAX_EV,
  ASHLAR_PUNCH_GAMMA, ASHLAR_PUNCH_SAT, ASHLAR_LUMA_WEIGHTS,
} from './ashlar-tonemap-config.js';

export { ASHLAR_TONE_MAPPING, ACES_FILMIC_TONE_MAPPING };

/** 列主序常量 → TSL mat3（三个 vec3 就是 GLSL 的三个列，顺序载荷性）。 */
function mat3FromCols(cols) {
  return mat3(
    vec3(cols[0][0], cols[0][1], cols[0][2]),
    vec3(cols[1][0], cols[1][1], cols[1][2]),
    vec3(cols[2][0], cols[2][1], cols[2][2]),
  );
}

/**
 * AgX 的对比曲线近似（上游 `agxContrast` 六次多项式，逐字）。
 *
 * ⚠️ **用普通 JS 函数而不是 `Fn`**：它只是「把几行节点表达式装起来」，不需要是 shader 函数。
 * pitfalls 已记：`Fn` 返回多键对象会被包成 SplitNode、自定义键全 undefined；
 * 而返回单个节点虽然能用，但这里没有跨 pass 复用的需求，普通函数更简单也更不易踩坑。
 */
function agxContrast(x) {
  const x2 = x.mul(x);
  const x4 = x2.mul(x2);
  return x4.mul(x2).mul(15.5)
    .sub(x4.mul(x).mul(40.14))
    .add(x4.mul(31.96))
    .sub(x2.mul(x).mul(6.868))
    .add(x2.mul(0.4298))
    .add(x.mul(0.1191))
    .sub(0.00232);
}

/**
 * v3.51：display-space punch 两参数的**运行时 uniform**（「光影微调」Tab 可拖）。
 *
 * ## 为什么是 uniform 而不是改 config 常量
 *
 * `ASHLAR_PUNCH_GAMMA` / `ASHLAR_PUNCH_SAT` 同时被**离线烘焙**
 * （`tools/normal-sky-tonemap.mjs`）消费 —— 改常量会连带改烘焙输入，
 * `check:data` 的【普通天空】指纹门会判贴图过期 ⇒ 要重烘六面。
 * 改成 uniform 后烘焙脚本继续吃常量，**产物与指纹逐位不动**。
 *
 * ⚠️ **初值 = 那两个常量**（不写字面量，红线 1）⇒ 未调参时曲线逐位回到 v3.50。
 * ⚠️ **模块顶层单例**：`renderer.library.addToneMapping` 只注册一次，曲线节点只建一份，
 * 句柄放顶层才能被 `DayNight._apply` 拿同一份写（与 `uSkyDim` 同口径）。
 * ⚠️⚠️ **它们是 Fn 的入参，不得在 Fn 函数体里直接引用**（v3.94 实测，见下方
 * `ashlarToneMapping` 的注释）—— 函数体是 three 按 backend 永久缓存的。
 * ⚠️ **副作用（不是 bug）**：天空立方图已经过一次 AgX+punch（预烘），运行时再调
 * punch 会让天空与方块一起变，但天空是「二次经过曲线」—— 预烘天空架构的必然结果。
 */
const uPunchGamma = uniform(ASHLAR_PUNCH_GAMMA);
const uPunchSat = uniform(ASHLAR_PUNCH_SAT);
export const ASHLAR_PUNCH_UNIFORMS = { uPunchGamma, uPunchSat };

/**
 * 上游 AgX + display-space punch 的 TSL 实现。
 *
 * 外层注册入口 `ashlarToneMapping(color, exposure)` 满足 `ToneMappingNode` 的
 * `(color, exposure) => vec3` 签名（`three.webgpu.js:10175`：
 * `toneMappingFn(colorNode.rgb, this.exposureNode)`）；punch 两参数作为显式入参传入。
 *
 * 步骤（顺序**载荷性**，与上游逐字对应）：
 *   ① c = inset × max(color × exposure, 1e-10)
 *   ② c = (clamp(log2(c), minEv, maxEv) − minEv) / (maxEv − minEv)
 *   ③ c = agxContrast(c)
 *   ④ **display-space punch**：c = pow(c, gamma); l = luma(c); c = l + sat×(c − l)
 *   ⑤ c = outset × c
 *   ⑥ return pow(max(c, 0), 2.2)   ← 回到线性，随后由 renderOutput 做 sRGB 编码
 *
 * ⚠️ ④ 必须在 display 空间（③ 之后、⑤ 之前）。挪到线性空间或 sRGB 之后都会得出不同结果。
 * ⚠️ ⑥ 的 pow(2.2) 是上游 `agx()` 的收尾（它返回线性值，调用方再 toSrgb）——
 * 漏掉它会让整个画面偏亮一大截。
 * ⚠️⚠️ **punchGamma / punchSat 必须走 Fn 入参**（v3.94 实测）：three 按 backend 永久缓存
 * `Fn` 生成的 WGSL 函数体（`NodeBuilder.buildFunctionNode` 的 `_functionNodeCache`）。
 * 函数体里若直接引用模块级 uniform（`uPunchGamma` / `uPunchSat`），首次构建时分配的
 * `object.nodeUniformN` 名字会被烘死在缓存代码里；切风格重建输出 pass 时（如正午 ACES
 * → 普通 ASHLAR）新 builder 的 uniform 编号不同 ⇒ 引用不存在的 struct 成员 ⇒
 * WGSL 解析报 `struct member nodeUniform0 not found` ⇒ 整屏黑（实测第二次进普通档）。
 */
const ashlarAgxToneMapping = Fn(([color, exposure, punchGamma, punchSat]) => {
  const inset = mat3FromCols(ASHLAR_AGX_INSET);
  const outset = mat3FromCols(ASHLAR_AGX_OUTSET);
  const minEv = float(ASHLAR_AGX_MIN_EV);
  const maxEv = float(ASHLAR_AGX_MAX_EV);
  const lumaW = vec3(ASHLAR_LUMA_WEIGHTS[0], ASHLAR_LUMA_WEIGHTS[1], ASHLAR_LUMA_WEIGHTS[2]);

  const c = vec3(color).toVar();
  c.assign(inset.mul(max(c.mul(exposure), vec3(1e-10))));
  c.assign(clamp(log2(c), minEv, maxEv).sub(minEv).div(maxEv.sub(minEv)));
  c.assign(agxContrast(c));
  // display-space punch
  c.assign(pow(max(c, vec3(0.0)), vec3(punchGamma)));
  const l = c.dot(lumaW);
  c.assign(mix(vec3(l), c, punchSat));
  c.assign(outset.mul(c));
  return pow(max(c, vec3(0.0)), vec3(2.2));
}).setLayout({
  name: 'ashlarAgxToneMapping',
  type: 'vec3',
  inputs: [
    { name: 'color', type: 'vec3' },
    { name: 'exposure', type: 'float' },
    { name: 'punchGamma', type: 'float' },
    { name: 'punchSat', type: 'float' },
  ],
});

/**
 * v3.94：注册给 `renderer.library` 的色调映射入口 —— 每次构建都重新求值的普通函数。
 *
 * ⚠️ **为什么不能把 Fn 直接注册**：`ToneMappingNode.setup` 只传 (color, exposure)；
 * 而 punch uniform 必须以**节点入参**形式进入调用点（主 flow），才能让每个 NodeBuilder
 * 按自己的 uniform 编号表重新注册它们。把 uniform 单例求值放在 Fn 函数体里会被
 * `_functionNodeCache` 连同首次分配的名字一起烘死（缺陷形态见上方注释）。
 */
const ashlarToneMapping = (color, exposure) => ashlarAgxToneMapping(color, exposure, uPunchGamma, uPunchSat);

/**
 * 把自定义曲线注册到 renderer 的 NodeLibrary（**幂等**）。
 *
 * ⚠️ **必须在写 `renderer.toneMapping = ASHLAR_TONE_MAPPING` 之前调**：
 * `getToneMappingFunction` 返 null 时输出 pass 会报
 * 「ToneMappingNode: Unsupported Tone Mapping configuration」并回落无色调映射。
 *
 * ⚠️ `addType` 对**已存在的 id** 会 `warn` 并**拒绝覆盖**（`three.webgpu.js:56677`）
 * ⇒ 重复调不仅无意义还会刷警告。故用 WeakSet 记住已注册的 renderer。
 *
 * @param {THREE.WebGPURenderer} renderer
 * @returns {boolean} 本次是否真的执行了注册（已注册过则 false）
 */
const registered = new WeakSet();
export function ensureAshlarToneMapping(renderer) {  if (!renderer || !renderer.library) return false;
  if (registered.has(renderer)) return false;
  renderer.library.addToneMapping(ashlarToneMapping, ASHLAR_TONE_MAPPING);
  registered.add(renderer);
  return true;
}

/**
 * 一致性守卫：config 里写的 ACES 常量必须与 vendor 的 `THREE.ACESFilmicToneMapping` 相等。
 *
 * **为什么需要它**：`ashlar-tonemap-config.js` 必须 three-free（daynight.js 要 import 它），
 * 所以那里写的是字面量 4。这条断言把「字面量」钉到 vendor 真值上 ——
 * 换 three 版本导致常量变化时立刻抛错，而不是静默回落到错误的色调映射。
 */
if (ACES_FILMIC_TONE_MAPPING !== THREE.ACESFilmicToneMapping) {
  throw new Error(
    `[ashlar-tonemap] config 的 ACES_FILMIC_TONE_MAPPING（${ACES_FILMIC_TONE_MAPPING}）`
    + `与 THREE.ACESFilmicToneMapping（${THREE.ACESFilmicToneMapping}）不一致 —— `
    + 'vendor three 版本变了，必须同步 ashlar-tonemap-config.js。',
  );
}

/** 自定义 id 不得撞 three 已占用的 0~7（撞了会静默不生效，见 config 注释）。 */
if (ASHLAR_TONE_MAPPING <= THREE.NeutralToneMapping) {
  throw new Error(
    `[ashlar-tonemap] ASHLAR_TONE_MAPPING（${ASHLAR_TONE_MAPPING}）撞上了 three 已占用的 id`
    + '（0~7）—— addType 会拒绝覆盖，曲线静默不生效。',
  );
}