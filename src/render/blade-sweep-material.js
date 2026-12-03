// src/render/blade-sweep-material.js — 焰魔挥刀轨迹（刀光扫掠面）的 TSL 材质（v3.72）
//
// 一个 pass：剑身扫过的四边形带，**朝相机展开** + 火舌噪声侵蚀 + 三段火焰色 + 量化闪烁。
//
// ## 结构逐字沿用本仓**已过像素实测**的暖色写法，不新发明
//
//   · 火舌的流场 / 域扭曲 / 侵蚀 / 量化闪烁 → `fire-ring-material.js:makeRingPass`
//   · 朝相机展开的 ribbon `binormal` → `cinder-fall-material.js:makeFlamePass`
//   · 三段色的嵌套 `mix` + 窄白热核 → 同上
//
// ## ⚠️⚠️ 为什么朝相机展开，而不是用扫掠面自身的法线（实测）
//
// 同一批探针（相机在焰魔前方 5 格、眼高 1.62，只统计面积 > 0.4 格² 的 quad）：
//
// | 取向 | `swing` 平均朝向因子 | 最差 | `spin` 平均 | 最差 |
// |---|---|---|---|---|
// | 扫掠面自身法线 | 0.292 | **0.006** | 0.214 | **0.018** |
// | **朝相机展开** | **0.525** | **0.215** | **0.607** | **0.119** |
//
// 自身法线在掠射帧几乎为 0 ⇒ 那些帧的刀光**在画面上消失**，而顶点数 / 面积 / 计数判据
// 全绿。朝相机展开后任何视角都保持表观宽度（与 storm-lance / cinder-fall 同一分工）。
//
// ## ⚠️ CPU 只写「剑轴上的两点」，宽度朝向全在 GPU
//
// 每片 quad 的四个顶点携带 `aInner`（bandFrom 处的点）与 `aOuter`（剑尖），
// 外加 `aSide`（±1，带宽方向）与 `aAge`（归一化亮度包络）、`aAlong`（0=内 / 1=尖）。
// 顶点着色器按 `cross(normalize(outer−inner), normalize(cameraPosition−center))` 展开
// ⇒ **相机转动时刀光自动跟着转，不需要重算历史片**。
//
// ## 六条 TSL 口径（每条都有实测依据，违反任一都是「非像素判据全绿而画面全错」）
//
//   ① 世界摆放走 `vertexNode`（`positionNode` 的返回值会被 `modelViewMatrix` 再乘一次）；
//   ② 逐 pass 的 varying 用 `varyingProperty`，顶点写、片元读
//      （片元阶段读不到逐顶点属性，直读会静默拿 0）；
//   ③ 反向 smoothstep 写 `oneMinus(smoothstep(lo,hi,x))`；
//   ④ **常量色显式拆分量 `vec3(c.r,c.g,c.b)`** —— `vec3(new THREE.Color(hex))`
//      在 WebGPU 输出**纯黑且零报错**（v3.14 实测）；
//   ⑤ **多层渐变一律嵌套 `mix(mix(a,b,t),c,t2)`，不得链式 `.mix()`**
//      （v3.21 实测：链式让暖色像素 78620 → 88）；
//   ⑥ **节点不得与裸 JS 数字做算术**（`float(x) * 1.4` 生成 `NaN.0` 废掉整条管线），
//      一律 `.mul(1.4)`。
//
// ⚠️ **uniform 按调用闭包捕获**，不用模块级 `let U`：本渲染器**逐焰魔一组**
// （两只的种子/时钟不同），而 TSL 的 `Fn` 体是惰性求值 ⇒ 模块级变量会被后一次调用覆写
// （`fire-ring-material.js` 文件头记的同一实测坑）。
//
// ⚠️ **`NormalBlending` 而不是 additive**：暖橙 r≈1.0，加法混合只能把 g/b 抬上去
// ⇒ 在亮草地上钳成白（fire-ring 那轮实测缺陷态 g>r，画面是白弧不是火）。
//
// **主线程专用**：构造 NodeMaterial 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import {
  Fn, float, vec3, vec4, uniform, attribute,
  varyingProperty, mx_noise_float as perlin,
  cameraProjectionMatrix, modelViewMatrix, cameraPosition,
  sin, abs, pow, mix, smoothstep, oneMinus, clamp, max,
  normalize, length, cross, fract, floor, Discard,
} from 'three/tsl';
import { IGNIS_BLADE_SWEEP as FX } from './blade-sweep-config.js';

/** hex → 显式分量 vec3（口径 ④，禁 `vec3(Color)`） */
function rgb(hex) {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

/** 2 octave fbm —— 火舌的湍流（与 fire-ring 逐字同形） */
const fbm2 = Fn(([p]) => {
  const q = vec3(p).toVar();
  const sum = perlin(q).mul(0.65).toVar();
  q.mulAssign(2.07).addAssign(vec3(11.3, 5.1, 7.7));
  sum.addAssign(perlin(q).mul(0.35));
  return sum;
});

function makeUniforms() {
  return {
    /** 绝对秒（`performance.now()/1000`，与渲染器同源） */
    uTime: uniform(0),
    /** 逐条轨迹的随机种子（两只焰魔的火舌形状不同） */
    uSeed: uniform(0),
    uGain: uniform(FX.gain),
  };
}

function tune(mat) {
  mat.transparent = true;
  mat.depthWrite = false;
  mat.depthTest = true;
  mat.side = THREE.DoubleSide;
  mat.fog = false;
  mat.lights = false;
  return mat;
}

/**
 * 刀光扫掠面。
 *
 * 逐顶点属性（CPU 每帧写，见 `blade-sweep.js`）：
 *   `aInner` vec3 —— 该片这一端在剑身 `bandFrom` 处的世界点
 *   `aOuter` vec3 —— 该片这一端的剑尖世界点
 *   `aSide`  float —— ±1，带宽方向（朝相机展开的两侧）
 *   `aAge`   float —— 亮度包络 0..1（CPU 侧 `bladeSweepAlphaAt` 算好）
 *   `aAlong` float —— 0 = 内侧（bandFrom 处）/ 1 = 剑尖
 *
 * ⚠️ **`position` 属性仍存在但不参与摆放**（three 要求它存在来定顶点数）：
 * 真实位置由 `aInner/aOuter` 决定。写 `positionNode` 会被 `modelViewMatrix` 再乘一次
 * ⇒ 一律走 `vertexNode`（口径 ①）。
 *
 * @param {object} U 本条轨迹的 uniform 组（**闭包捕获**，见文件头）
 */
function makeSweepPass(U) {
  const vSide = varyingProperty('float', 'vBsSide');
  const vAlong = varyingProperty('float', 'vBsAlong');
  const vAge = varyingProperty('float', 'vBsAge');
  const vAxis = varyingProperty('vec3', 'vBsAxis');

  const vertex = Fn(() => {
    const inner = attribute('aInner', 'vec3');
    const outer = attribute('aOuter', 'vec3');
    const side = attribute('aSide', 'float');
    const age = attribute('aAge', 'float');
    const along = attribute('aAlong', 'float');

    // 剑轴（这一端的 inner → outer）
    const axisRaw = outer.sub(inner).toVar();
    const axisLen = max(length(axisRaw), float(1e-4));
    const axis = axisRaw.div(axisLen);
    // 带宽中心：沿剑轴按 along 取点（0=inner，1=outer）
    const center = inner.add(axisRaw.mul(along));

    /**
     * 朝相机展开（见文件头的实测表）：宽度方向 = cross(剑轴, toCam)。
     * ⚠️ 两者近平行时叉积趋零 ⇒ 必须兜底一个固定方向，否则 normalize 出 NaN
     * ⇒ 整片 quad 不上屏（storm-lance 的 `select(bl > 1e-4, …)` 同一守卫）。
     */
    const toCam = normalize(cameraPosition.sub(center));
    const binRaw = cross(axis, toCam).toVar();
    const bl = length(binRaw);
    const binormal = binRaw.div(max(bl, float(1e-6)));
    // 叉积退化（剑轴指向相机）时改用世界上方叉剑轴，仍得到一个合法宽度方向
    const fallback = normalize(cross(axis, vec3(0, 1, 0)));
    const dir = mix(fallback, binormal, smoothstep(float(1e-4), float(1e-2), bl));

    /**
     * 宽度剖面：剑尖端略宽、内侧收窄（读作「刀锋甩出去」而不是等宽丝带）。
     * ⚠️ 年龄包络同时压宽度与亮度 ⇒ 淡出时是「收细并变暗」，不是硬切消失。
     */
    const taper = float(0.55).add(float(0.45).mul(along));
    const halfWidth = float(FX.sweepWidth).mul(taper).mul(age);
    const here = center.add(dir.mul(side).mul(halfWidth));

    vSide.assign(side);
    vAlong.assign(along);
    vAge.assign(age);
    vAxis.assign(axis);
    return cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(here, 1)));
  });

  const color = Fn(() => {
    const v = clamp(abs(vSide), 0, 1);
    // 带内剖面：中心实、边缘 0
    const band = oneMinus(pow(v, float(1.4)));

    /**
     * 火舌：沿刀光长度方向的流场 + 域扭曲（照 fire-ring 的 makeRingPass）。
     * ⚠️ 采样坐标用世界轴向分量而不是角度 —— 刀光不是圆环，没有方位角。
     */
    const flow = vec3(
      vAlong.mul(float(FX.tongueScale)),
      vAxis.y.mul(2.3).add(vAxis.x.mul(1.7)),
      U.uTime.mul(FX.flowSpeed).add(U.uSeed.mul(3.1)),
    ).toVar();
    const warp = perlin(flow.mul(0.6)).mul(0.8);
    flow.addAssign(vec3(warp, warp.mul(0.7), warp.mul(0.4)));
    const turb = fbm2(flow);

    /**
     * 侵蚀：噪声把带的边缘吃成火舌。
     * ⚠️ **bandGain 必须 >1**（引 FIRE_RING）：写成 `band + turb` 时噪声只能加亮不能吃掉
     * ⇒ 边缘永远光滑，读作光环而不是火（fire-ring 那轮实测）。
     */
    const eaten = band.mul(float(FX.bandGain)).sub(abs(turb).mul(FX.turbulence));
    const mask = smoothstep(float(0.18), float(0.62), eaten);

    /**
     * 热度：带体炽橙 → 窄白热核 → 外缘暗红。
     * ⚠️ 口径 ⑤：嵌套 mix，不得链式 `.mix()`。
     * ⚠️ **白热核必须窄**（coreSharp 引 FIRE_RING = 4.0）：否则整片带都是 colorHot
     * ⇒ 画面是一条白弧（fire-ring 那轮 CPU 复刻 + GPU 像素双重定位过）。
     */
    const heat = clamp(band.mul(0.85).add(turb.mul(0.22)).add(float(0.12)), 0, 1);
    const core = pow(clamp(band, 0, 1), float(FX.coreSharp));
    const body = mix(rgb(FX.colorMid), rgb(FX.colorEdge), float(FX.bodyRedBias));
    const col = mix(
      mix(rgb(FX.colorEdge), body, smoothstep(float(0.15), float(0.55), heat)),
      rgb(FX.colorHot), core,
    );

    // 量化闪烁（真火在几个亮度之间跳，不是正弦呼吸）
    const flick = float(1).sub(float(FX.flicker)
      .mul(fract(sin(floor(U.uTime.mul(18)).mul(12.9898).add(U.uSeed)).mul(43758.5453))));

    const a = clamp(mask.mul(vAge).mul(FX.opacity), 0, 1);
    Discard(a.lessThanEqual(0.004));
    return vec4(col.mul(U.uGain).mul(flick), a);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  /**
   * ⚠️ **NormalBlending 而不是 additive**（fire-ring 那轮像素实测）：
   * 暖橙的 r 已≈1.0，加法混合只能把 g/b 抬上去 ⇒ 在亮草地上钳成白（实测 g>r）。
   * 普通混合才能保住橙红色相；alpha 仍由 mask 控制 ⇒ 边缘依旧羽化。
   */
  mat.blending = THREE.NormalBlending;
  return mat;
}

/**
 * 造一组 uniform + 刀光材质（**每条轨迹一组**，闭包捕获 ⇒ 互不覆写）。
 * @returns {{sweep:THREE.MeshBasicNodeMaterial, uniforms:object}}
 */
export function createBladeSweepMaterial() {
  const uniforms = makeUniforms();
  return { sweep: makeSweepPass(uniforms), uniforms };
}