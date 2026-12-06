// src/render/firework-fx-material.js — 烟花粒子的 TSL 材质与实例几何
//
// 上游：`/Users/bachi/jaylli/hanhan/fireworks.html`。移植口径见 `firework-fx-config.js`。
//
// ## 结构沿用本仓**已过像素实测**的粒子写法（`spike-fx-material.js` / `firefly-fx-material.js`）
//
//   · 世界摆放走 `vertexNode`（`positionNode` 会被 modelViewMatrix 再乘一次）；
//   · 逐实例参数走 instanced attribute + `varyingProperty`（片元读不到 instanced 属性）；
//   · **常量色显式拆分量 `vec3(r,g,b)`**（`vec3(new THREE.Color())` 在 WebGPU 输出纯黑，v3.14）；
//   · 节点不得与裸 JS 数字算术（生成 `NaN.0` 废掉整条管线），一律 `.mul()`；
//   · 多层渐变嵌套 `mix(mix(a,b,t),c,t2)`，不得链式 `.mix()`；
//   · `Fn` 不返回多键对象；uniform 按调用闭包捕获。
//
// ## 与既有粒子池的**两处实质差异**
//
//   ① **解析运动的完整形式**：既有池是「阻力 + 匀加速」的分项近似；这里照例子用
//      线性阻力 + 重力的**闭式解**（含 `gk·t` 那一项），才能复现例子的「先冲后垂」
//      柳条/菊花形态。漏掉 `gk·t` 项会让粒子全部往上飘 —— 数值判据全绿而形态全错。
//   ② **逐粒子两段颜色**（`aColor1 → aColor2` 随寿命插值），不是四停靠渐变 ——
//      例子的颜料对（`PAIRS`）就是两段色。
//
// ## ☠️ 逐实例属性必须 ≤7 个（+position = 8）
//
// WebGPU 的 `maxVertexBuffers` 是 **8**（本仓 v3.26 实测：12 个属性 ⇒ 管线创建失败、
// **整池零像素**，而所有数值判据全绿）。故把 12 项出生数据打包成 7 个：
//   aOrigin(3) aVel(3) aSpawnLife(2) aColor1(3) aColor2(3) aSizeDrag(2) aMisc(4)
// = 7 + position = **8**，正好卡上限。

import * as THREE from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute, varyingProperty,
  cameraProjectionMatrix, modelViewMatrix, positionGeometry,
  pow, mix, smoothstep, oneMinus, clamp, max, min, step, length, Discard,
} from 'three/tsl';
import { FIREWORK_FX } from './firework-fx-config.js';

/** 逐实例属性名（几何与材质共用这一份字面量）。 */
export const FIREWORK_ATTR = Object.freeze({
  origin: 'aOrigin',        // vec3 出生点
  vel: 'aVel',              // vec3 初速
  spawnLife: 'aSpawnLife',  // vec2 (出生延迟秒, 寿命秒)
  color1: 'aColor1',        // vec3 起始色
  color2: 'aColor2',        // vec3 结束色
  sizeDrag: 'aSizeDrag',    // vec2 (粒径格, 阻力 k)
  misc: 'aMisc',            // vec4 (重力 g, 晕开 bleed, 浓度 dens, **拖尾采样间隔 dt**)
});

const FIREWORK_ATTR_SIZE = Object.freeze({
  [FIREWORK_ATTR.origin]: 3,
  [FIREWORK_ATTR.vel]: 3,
  [FIREWORK_ATTR.spawnLife]: 2,
  [FIREWORK_ATTR.color1]: 3,
  [FIREWORK_ATTR.color2]: 3,
  [FIREWORK_ATTR.sizeDrag]: 2,
  [FIREWORK_ATTR.misc]: 4,
});

/**
 * 烟花 quad + 7 个逐实例出生属性。初始全部已死（`aSpawnLife=(-1e3, 1e-3)`）。
 * @param {number} capacity
 * @returns {THREE.InstancedBufferGeometry}
 */
export function createFireworkGeometry(capacity) {
  const cap = Math.max(1, Math.round(capacity));
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  ]), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

  for (const [name, itemSize] of Object.entries(FIREWORK_ATTR_SIZE)) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * itemSize), itemSize);
    // ⚠️ Dynamic ⇒ WebGPU 后端每帧无条件全缓冲上传（`three.webgpu.js:31003`）。
    // 8192 × 20 float = 655 KiB/帧 —— 与其它粒子池同口径（leaf-fx 有完整实测）。
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  const spawnLife = geometry.getAttribute(FIREWORK_ATTR.spawnLife);
  for (let i = 0; i < cap; i++) spawnLife.setXY(i, -1e3, 1e-3);

  geometry.instanceCount = cap;
  // 几何自身在单位方块内，实际被 shader 摆到几十格外 ⇒ 正常包围球会被误剔除
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geometry;
}

/**
 * 造烟花材质 + 它自己那组 uniform（**闭包捕获**）。
 * @returns {{material: THREE.MeshBasicNodeMaterial, uniforms: {uTime: object, uGain: object}}}
 */
export function createFireworkMaterial() {
  const U = {
    /** 绝对秒（全局单一时钟；粒子出生延迟与它同源） */
    uTime: uniform(0),
    uGain: uniform(FIREWORK_FX.gain),
  };

  const vUv = varyingProperty('vec2', 'vFwUv');
  const vK = varyingProperty('float', 'vFwK');
  const vColor = varyingProperty('vec3', 'vFwColor');
  const vDens = varyingProperty('float', 'vFwDens');

  const vertex = Fn(() => {
    const origin = attribute(FIREWORK_ATTR.origin, 'vec3');
    const vel = attribute(FIREWORK_ATTR.vel, 'vec3');
    const spawnLife = attribute(FIREWORK_ATTR.spawnLife, 'vec2');
    const color1 = attribute(FIREWORK_ATTR.color1, 'vec3');
    const color2 = attribute(FIREWORK_ATTR.color2, 'vec3');
    const sizeDrag = attribute(FIREWORK_ATTR.sizeDrag, 'vec2');
    const misc = attribute(FIREWORK_ATTR.misc, 'vec4');

    const age = U.uTime.sub(spawnLife.x);
    const life = max(spawnLife.y, float(1e-3));
    const k = clamp(age.div(life), 0, 1);
    const drag = max(sizeDrag.y, float(1e-3));

    // 线性阻力 + 重力的**闭式解**（照例子逐字）：gk = (0, −g/k, 0)
    //   pos = p0 + (v0 − gk)·(1 − e^(−k·t))/k + gk·t
    // ⚠️ `gk·t` 那一项不可省：它是「阻力下匀速下落」的终态项，漏了粒子会往上飘。
    const decay = pow(float(2.718281828), drag.mul(age).negate());
    const integ = float(1).sub(decay).div(drag);
    const gk = vec3(float(0), misc.x.negate().div(drag), float(0));
    const pos = origin.add(vel.sub(gk).mul(integ)).add(gk.mul(age));

    // 尺寸：出生即满 → 末段收零；`bleed` 让笔触随时间晕开（例子的 `1 + bleed·age`）
    const alive = step(float(0), age).mul(step(k, float(0.999)));
    const grow = float(1).add(misc.y.mul(age));
    const shrink = mix(float(1), float(0.25), smoothstep(float(0.55), float(1), k));
    const sBase = sizeDrag.x.mul(grow).mul(shrink).mul(alive);

    /**
     * **连续性下界**（例子逐字移植 —— 用户 2026-12-06 报告「轨迹是离散点」）：
     *   `sp = |vel_now| × dt` = 同一条拖尾上相邻采样点的**间距**；
     *   `size = max(size, sp × 2.6)` ⇒ 每一笔至少盖住它与下一个采样点的间隙（留 2.6 倍重叠）。
     *
     * ☠️ **没有这一行，拖尾必断**：实测本仓 peony 采样间距 0.617 格、粒径仅 0.19 格
     *   ⇒ 间距/粒径 = 3.2 ⇒ 必然读作一串散点（用户截图）。
     *   注意例子里 `aF.w`（采样间隔）为 0 时 `sp = 0` ⇒ 不抬高尺寸（单点粒子保持原粒径），
     *   与 `lin` 的 `aF.w > 0.0 ? … : 1.0` 同一道门。
     *
     * ⚠️ **`sp` 用的是当前速度（已衰减）**，不是初速 —— 例子逐字如此：
     *   粒子减速后间距变小，笔触跟着变细 ⇒ 颜料总量守恒。
     */
    const velNow = vel.sub(gk).mul(decay).add(gk);
    const sp = length(velNow).mul(misc.w);
    const s0 = max(sBase, sp.mul(2.6));

    const centerView = modelViewMatrix.mul(vec4(pos, 1));
    // 屏幕空间尺寸硬钳（玩家可能正站在烟花方块上 ⇒ 粒子离相机极近）
    const depth = max(centerView.z.negate(), float(0.05));
    const s = min(s0, depth.mul(float(FIREWORK_FX.maxScreen).mul(1.4)));
    const corner = positionGeometry.xy.mul(s);

    vUv.assign(positionGeometry.xy.mul(2));
    vK.assign(k);
    // 两段色随寿命插值（例子的 `mix(aC, aD, smoothstep(0.1, 0.85, u))`）
    vColor.assign(mix(color1, color2, smoothstep(float(0.1), float(0.85), k)));
    // 浓度：出生时最浓 → 末段淡出（例子的 `pow(1 − smoothstep(0.25,1,u), 1.5)`）
    const fade = pow(oneMinus(smoothstep(float(0.25), float(1), k)), float(1.5));
    /**
     * **浓度随笔触变粗而变淡**（例子逐字）：`lin = clamp(sp / size, 0.1, 1.0)`。
     * ⚠️ **不可省**：上面把尺寸抬到 `sp × 2.6` 后，同一粒子占的屏幕面积涨了，
     *   不按面积反比降浓度的话，additive 叠加会**糊成一片白**
     *   （例子靠这个式子保证「颜料总量守恒」）。`misc.w = 0`（非拖尾粒子）时 `lin = 1`。
     */
    const lin = mix(float(1), clamp(sp.div(max(s0, float(1e-3))), 0.1, 1), step(float(1e-5), misc.w));
    vDens.assign(misc.z.mul(fade).mul(lin));
    return cameraProjectionMatrix.mul(vec4(centerView.xyz.add(vec3(corner, 0)), 1));
  });

  const color = Fn(() => {
    // ⚠️ 径向量在**片元**算：quad 只有 4 顶点，顶点算 length 插值后恒为常数（v3.23 实测）
    const r = length(vUv);
    // 柔边光点（例子的水彩小色斑退化成 additive 光斑 —— 用户裁定「着色简化」）
    const mask = oneMinus(smoothstep(float(0.1), float(1), r));
    const a = mask.mul(vDens);
    Discard(a.lessThanEqual(0.004));
    return vec4(vColor.mul(U.uGain).mul(vDens), a);
  });

  const material = new THREE.MeshBasicNodeMaterial();
  material.vertexNode = vertex();
  material.colorNode = color();
  material.transparent = true;
  material.blending = THREE.AdditiveBlending;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = THREE.DoubleSide;
  // ⚠️ scene.fogNode 存在 ⇒ 不关掉的话远处烟花被雾洗成天空色（同其它粒子池）
  material.fog = false;
  material.lights = false;
  material.castShadow = false;
  material.receiveShadow = false;
  return { material, uniforms: U };
}
