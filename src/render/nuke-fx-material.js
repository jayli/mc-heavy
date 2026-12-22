// src/render/nuke-fx-material.js — 核爆蘑菇云四个 TSL 材质 + 烟粒池实例几何
//
// 设计稿：`docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md` §4
//
// ## 四个 pass（全部 TSL，**无 CanvasTexture / 无 DOM / 零新增贴图**）
//
//   FLASH  —— 闪光球：白热自发光（NormalBlending，白→透明）
//   SHELL  —— 火球壳：复用 `cinder-fall-material.js` 已过像素实测的爆壳结构
//             （噪声位移 + 硬阈值电弧 + fresnel rim），**NormalBlending 保橙红色相**
//   SHOCK  —— 地面冲击环：径向亮带随 age 外扩（参数经世界半径归一，见 config）
//   SMOKE  —— 烟粒池：billboard quad + 5 个逐实例属性，运动在 shader 里按时间解析求解
//
// ## 五条 TSL 口径（每条都有实测依据，照 `cinder-fall-material.js` / `firework-fx-material.js`）
//
//   ① 世界摆放用 `vertexNode` 而不是 `positionNode`（后者会被 modelViewMatrix 再乘一次）；
//   ② 逐 pass 的 varying 用 `varyingProperty`，顶点写、片元读
//      （片元阶段读不到 instanced 属性，直读 `positionGeometry` 会静默拿 0）；
//   ③ 反向 smoothstep 写 `oneMinus(smoothstep(lo,hi,x))`；
//   ④ **常量色显式拆分量 `vec3(r,g,b)`** —— `vec3(new THREE.Color(hex))` 在 WebGPU
//      输出**纯黑且零报错**（v3.14 实测非黑像素 0 vs 10455）；
//   ⑤ 节点不得与裸 JS 数字算术（生成 `NaN.0` 废掉整条管线），一律 `.mul(float(x))`；
//      `Fn` 不返回多键对象；多层渐变嵌套 `mix(mix(a,b,t),c,t2)`，不链式 `.mix()`。
//
// ## ⚠️ 逐实例属性必须 ≤7（+position = 8）
//
// WebGPU 的 `maxVertexBuffers` 是 **8**（本仓 v3.26 实测：12 个属性 ⇒ 管线创建失败、
// **整池零像素**，而所有数值判据全绿）。本池 5 个 + position = 6。
//
// **主线程专用**：构造 NodeMaterial 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute,
  varyingProperty, mx_noise_float as perlin,
  cameraProjectionMatrix, modelViewMatrix, positionGeometry, normalGeometry,
  sin, cos, abs, pow, mix, smoothstep, oneMinus, clamp, max, min, step,
  normalize, dot, length, Discard,
} from 'three/tsl';
import { NUKE_FX as FX, NUKE_SMOKE_ATTR, NUKE_SMOKE_ATTR_SIZE } from './nuke-fx-config.js';

/** 显式分量 vec3（口径 ④，禁 `vec3(new THREE.Color())`） */
function rgb3(c) {
  return vec3(c[0], c[1], c[2]);
}

/** 4 octave fbm（照 `cinder-fall-material.js` 的 `fbm4`） */
const fbm4 = Fn(([p]) => {
  const q = vec3(p).toVar();
  const amp = float(0.5).toVar();
  const sum = float(0).toVar();
  // ⚠️ `Loop` 第一参必须写 {start,end,type}：裸数字会被包成 ConstNode ⇒ 解构的 i 是 undefined
  // ⇒ 整片 pass 不上屏（v3.20 实测）。这里不用 i，但仍显式写。
  for (let k = 0; k < 4; k++) {
    sum.addAssign(amp.mul(perlin(q)));
    q.mulAssign(2.03).addAssign(vec3(17.3, 5.1, 9.7));
    amp.mulAssign(0.5);
  }
  return sum;
});

/** ridged multifractal（爆壳电弧用） */
const ridgedFbm = Fn(([p]) => {
  const q = vec3(p).toVar();
  const amp = float(0.5).toVar();
  const sum = float(0).toVar();
  for (let k = 0; k < 4; k++) {
    sum.addAssign(amp.mul(float(1).sub(abs(perlin(q)))));
    q.mulAssign(2.06);
    amp.mulAssign(0.5);
  }
  return sum;
});

/**
 * 公共材质设置。
 * @param {THREE.MeshBasicNodeMaterial} mat
 */
function tune(mat) {
  mat.transparent = true;
  mat.depthWrite = false;
  mat.depthTest = true;
  mat.side = THREE.DoubleSide;
  // ⚠️ scene.fogNode 存在 ⇒ 不关掉的话远处特效被雾洗成天空色（同其它粒子池）
  mat.fog = false;
  mat.lights = false;
  mat.castShadow = false;
  mat.receiveShadow = false;
  return mat;
}

/** 共享 uniform 组（**每次调用造一组新 uniform**，不是模块级单例：多个 Game 实例会互相覆写） */
function makeUniforms() {
  return {
    /** 相对引爆时刻的秒数（`update` 每帧写 `(nowMs − detonateAt) / 1000`） */
    uTime: uniform(0),
    /** 闪光球的 age / fade（独立于壳与环，否则寿命短的那个被拖着满亮，末尾硬 pop） */
    uFlashAge: uniform(0),
    uFlashFade: uniform(0),
    /** 火球壳 */
    uShellAge: uniform(0),
    uShellFade: uniform(0),
    /** 冲击环 */
    uShockAge: uniform(0),
    uShockFade: uniform(0),
    /** 亮度总增益 */
    uGain: uniform(1),
    /** 逐实例随机种子偏移 */
    uSeed: uniform(0),
  };
}

// ---------------------------------------------------------------- FLASH 闪光球

function makeFlashPass(U) {
  const vFacing = varyingProperty('float', 'vNkFlashFacing');
  const vNrmW = varyingProperty('vec3', 'vNkFlashNrmW');

  const vertex = Fn(() => {
    const n = normalGeometry;
    const here = modelViewMatrix.mul(vec4(positionGeometry, 1));
    vNrmW.assign(normalize(n));
    vFacing.assign(abs(dot(normalize(here.xyz.negate()), normalize(n))));
    return cameraProjectionMatrix.mul(here);
  });

  const color = Fn(() => {
    const age = U.uFlashAge;
    // 白热核心 + 边缘略偏暖（球心最亮）
    const core = pow(clamp(vFacing, 0, 1), float(0.6));
    const warm = vec3(1.0, 0.93, 0.78);
    const col = mix(warm, vec3(1.0, 1.0, 1.0), core);
    // 前 hotHoldMs 保持满亮，之后淡出（age 归一化后：hotHold/life ≈ 0.21）
    const hold = float(FX.flash.hotHoldMs / FX.flash.lifeMs);
    const fade = oneMinus(smoothstep(hold, float(1), age));
    const a = fade.mul(U.uFlashFade).mul(mix(float(0.55), float(1), core));
    Discard(a.lessThanEqual(0.004));
    return vec4(col.mul(U.uGain), a);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  // ⚠️ NormalBlending：加法混合在亮天空上会把白热洗没（与火球壳同一条实测教训）
  mat.blending = THREE.NormalBlending;
  return tune(mat);
}

// ---------------------------------------------------------------- SHELL 火球壳

function makeShellPass(U) {
  const vFacing = varyingProperty('float', 'vNkShellFacing');
  const vDisp = varyingProperty('float', 'vNkShellDisp');
  const vNrmW = varyingProperty('vec3', 'vNkShellNrmW');

  const vertex = Fn(() => {
    const n = normalGeometry;
    const age = U.uShellAge;
    const np = n.mul(float(1.6).add(age.mul(1.4)))
      .add(vec3(U.uSeed.mul(13)))
      .sub(vec3(0, U.uTime.mul(0.6), 0));
    const nz = fbm4(np).mul(0.6).add(ridgedFbm(np.mul(1.3)).mul(0.4));
    const amount = float(0.9).mul(float(0.35).add(age.mul(0.9)));
    const local = positionGeometry.add(n.mul(nz).mul(amount));
    const here = modelViewMatrix.mul(vec4(local, 1));
    vDisp.assign(nz);
    vNrmW.assign(normalize(n));
    vFacing.assign(abs(dot(normalize(here.xyz.negate()), normalize(n))));
    return cameraProjectionMatrix.mul(here);
  });

  const color = Fn(() => {
    const age = U.uShellAge;
    const fil = ridgedFbm(vNrmW.mul(float(5).add(age.mul(7)))
      .add(vec3(U.uSeed.mul(9)))
      .add(vec3(0, U.uTime.mul(3.4), 0)));
    // ⚠️ 阈值必须硬：放宽会把壳填成实心球（cinder 爆壳同一条实测注释）
    const arcs = smoothstep(float(0.62), float(0.86), fil)
      .mul(float(1).sub(age.mul(0.6)));
    const fres = pow(oneMinus(clamp(vFacing, 0, 1)), float(2.2));
    const rim = pow(clamp(fres, 0, 1), float(1.6));
    const heat = clamp(vDisp.mul(0.5).add(0.5), 0, 1);

    // 冷却：末段由橙红转暗褐（age 推进）
    const cool = smoothstep(float(0.45), float(1), age);
    const hotA = vec3(1.0, 0.86, 0.52);
    const hotB = vec3(1.0, 0.42, 0.14);
    const dark = vec3(0.30, 0.16, 0.10);
    // ⚠️ 嵌套 mix，不链式 .mix（链式会让暖色像素从 78620 崩到 88，cinder 实测）
    const body = mix(mix(hotA, hotB, heat.mul(0.6)), dark, cool);
    const col = body
      .add(hotB.mul(rim).mul(0.35).mul(float(1).sub(cool)))
      .add(vec3(1.0, 0.92, 0.70).mul(arcs).mul(0.9).mul(float(1).sub(cool)));

    /**
     * ⚠️⚠️ **壳必须保持「空」**（cinder 实测：首版 rim 权重 0.55 + arcs 0.9 ⇒
     * 一张盖满屏幕的淡色薄膜，因为 fresnel 在球背面也大而 DoubleSide 把两面都画了）。
     * 修法：rim 权重降到 0.18、arcs 提到 1.0 ⇒ 只剩细分叉丝，壳内透光。
     */
    const a = float(0.85)
      .mul(float(1).sub(age))
      .mul(rim.mul(0.18).add(arcs.mul(1.0)))
      .mul(U.uShellFade);
    Discard(a.lessThanEqual(0.02));
    return vec4(col.mul(U.uGain), a);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  /**
   * ⚠️⚠️ **爆壳走 NormalBlending**：加法混合下暖橙会被背景色洗掉
   * （cinder 实测：蓝水/白沙滩上均值 B=180 > R=173，warmPct 3.2% —— 看起来是白/青而不是火）。
   * 暖色的 r 已接近 1.0，加法只能把 g/b 抬上去 ⇒ 必然趋向白。普通混合才能保住橙红色相。
   */
  mat.blending = THREE.NormalBlending;
  return tune(mat);
}

// ---------------------------------------------------------------- SHOCK 地面冲击环

function makeShockPass(U) {
  const vR = varyingProperty('float', 'vNkShockR');

  const vertex = Fn(() => {
    // 径向量在**顶点**算（环面是平面 quad，插值后仍是径向距离）
    vR.assign(positionGeometry.xy.length());
    const here = modelViewMatrix.mul(vec4(positionGeometry, 1));
    return cameraProjectionMatrix.mul(here);
  });

  const color = Fn(() => {
    // front 随 age 从 frontStart 走到 frontEnd（**本环的归一化常量，不是 cinder 的**）
    const front = mix(float(FX.shock.frontStart), float(FX.shock.frontEnd), clamp(U.uShockAge, 0, 1));
    const w = max(float(FX.shock.band), float(0.01));
    const band = oneMinus(smoothstep(float(0), w, abs(vR.sub(front))));
    const inner = oneMinus(smoothstep(float(0), front, vR)).mul(0.12);
    const col = mix(vec3(1.0, 0.72, 0.36), vec3(1.0, 0.95, 0.80), band);
    const a = band.add(inner).mul(U.uShockFade);
    Discard(a.lessThanEqual(0.003));
    return vec4(col.mul(U.uGain).mul(1.8), a);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  mat.blending = THREE.NormalBlending;
  return tune(mat);
}

// ---------------------------------------------------------------- SMOKE 烟粒池

/**
 * 烟粒池几何：billboard quad + 5 个逐实例出生属性。
 *
 * CPU 只在出生时写一次顶点；运动全部由 shader 按 `uTime` 解析求解。
 * @param {number} capacity 环形缓冲容量
 * @returns {THREE.InstancedBufferGeometry}
 */
export function createNukeSmokeGeometry(capacity) {
  const cap = Math.max(1, Math.round(capacity));
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  ]), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

  for (const [name, itemSize] of Object.entries(NUKE_SMOKE_ATTR_SIZE)) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * itemSize), itemSize);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  // 初始全部「已死」：出生时刻远在过去、寿命极小 ⇒ age/life > 1 ⇒ shader 缩零
  const time = geometry.getAttribute(NUKE_SMOKE_ATTR.time);
  for (let i = 0; i < cap; i++) time.setXY(i, -1e3, 1e-3);

  geometry.instanceCount = cap;
  // 几何自身在单位方块内，实际被 shader 摆到几十格外 ⇒ 正常包围球会被误剔除
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geometry;
}

function makeSmokePass(U) {
  const S = FX.smoke;
  const vAge = varyingProperty('float', 'vNkSmAge');
  const vUv = varyingProperty('vec2', 'vNkSmUv');
  const vSeed = varyingProperty('float', 'vNkSmSeed');

  const vertex = Fn(() => {
    const origin = attribute(NUKE_SMOKE_ATTR.origin, 'vec3');
    const vel = attribute(NUKE_SMOKE_ATTR.vel, 'vec3');
    const time = attribute(NUKE_SMOKE_ATTR.time, 'vec2');
    const size = attribute(NUKE_SMOKE_ATTR.size, 'vec2');
    const misc = attribute(NUKE_SMOKE_ATTR.misc, 'vec4');

    const age = U.uTime.sub(time.x);
    const life = max(time.y, float(1e-3));
    const k = clamp(age.div(life), 0, 1);
    const drag = max(misc.x, float(1e-3));
    // 线性阻力闭式解：位移 = v0·(1 − e^(−k·age))/k
    const decay = pow(float(2.718281828), drag.mul(age).negate());
    const integ = float(1).sub(decay).div(drag);
    const pos = origin.add(vel.mul(integ)).add(vec3(0, misc.y.mul(age), 0)).toVar();

    // 蘑菇帽：径向扩张 `spread × smoothstep(kStart, kEnd, k)`，方位角由 seed 派生
    const radial = misc.z.mul(size.y)
      .mul(smoothstep(float(S.cap.spreadKStart), float(S.cap.spreadKEnd), k));
    const az = misc.w.mul(6.2831853);
    pos.addAssign(vec3(cos(az).mul(radial), float(0), sin(az).mul(radial)));

    // 烟越飘越大（出生小 → 末段大）
    const grow = mix(float(0.35), float(1.0), pow(k, float(0.5)));
    const alive = step(float(0), age).mul(step(k, float(0.999)));
    const s0 = size.x.mul(grow).mul(alive);

    const centerView = modelViewMatrix.mul(vec4(pos, 1));
    // 屏幕空间尺寸硬钳（玩家可能正站在爆心，粒子离相机极近）
    const depth = max(centerView.z.negate(), float(0.05));
    const s = min(s0, depth.mul(float(S.maxScreen).mul(1.4)));
    // 逐实例自转（烟团要滚，不是硬卡片）
    const ang = misc.w.mul(6.28).add(age.mul(0.6));
    const ca = cos(ang), sa = sin(ang);
    const p = positionGeometry.xy.mul(s);
    const rot = vec2(p.x.mul(ca).sub(p.y.mul(sa)), p.x.mul(sa).add(p.y.mul(ca)));

    vAge.assign(k);
    vUv.assign(positionGeometry.xy.mul(2));
    vSeed.assign(misc.w);
    return cameraProjectionMatrix.mul(vec4(centerView.xyz.add(vec3(rot, 0)), 1));
  });

  const color = Fn(() => {
    const r = length(vUv);
    // 噪声侵蚀边缘（否则是完美圆盘）
    const n = perlin(vec3(vUv.mul(1.9), vSeed.mul(7.3).add(vAge.mul(1.4))));
    const mask = oneMinus(smoothstep(float(0.25), float(1), r.add(n.mul(0.3))));
    const fadeIn = smoothstep(float(0), float(S.fadeInEnd), vAge);
    const fadeOut = oneMinus(smoothstep(float(S.fadeOutStart), float(1), vAge));
    const a = mask.mul(fadeIn).mul(fadeOut).mul(float(S.opacity));
    Discard(a.lessThanEqual(0.003));
    // 颜色四停靠（嵌套 mix，不链式）
    const c = S.colorStops;
    const a1 = mix(rgb3(c[0].rgb), rgb3(c[1].rgb), smoothstep(float(c[0].k), float(c[1].k), vAge));
    const a2 = mix(a1, rgb3(c[2].rgb), smoothstep(float(c[1].k), float(c[2].k), vAge));
    const col = mix(a2, rgb3(c[3].rgb), smoothstep(float(c[2].k), float(c[3].k), vAge));
    // 噪声明暗让烟团读作烟而不是实心球
    const shade = float(1).add(n.mul(0.35));
    return vec4(col.mul(U.uGain).mul(shade), a);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  // ⚠️ NormalBlending：烟要**遮挡**（这是爆炸层次的来源）；additive 会把橙洗成白
  mat.blending = THREE.NormalBlending;
  return tune(mat);
}

/**
 * 造四个材质 + 共享 uniform 组（**每次调用造一组新 uniform**）。
 * @returns {{flashMaterial, shellMaterial, shockMaterial, smokeMaterial, uniforms}}
 */
export function createNukeFxMaterials() {
  const U = makeUniforms();
  return {
    flashMaterial: makeFlashPass(U),
    shellMaterial: makeShellPass(U),
    shockMaterial: makeShockPass(U),
    smokeMaterial: makeSmokePass(U),
    uniforms: U,
  };
}
