// src/render/nuke-fx.js — 核爆蘑菇云特效渲染器（解析式粒子云 + 冲击壳 + 凝结环）
//
// 移植来源：用户手写实现 `~/jaylli/hanhan/nuke.html`（2026-12-22 用户「我重新写了一个
// 更好的爆炸蘑菇云的特效，请你直接参照接入进来。你只需调整好大小尺寸即可」）。
//
// ## 七个 mesh（全部空闲 `visible=false`、零新增美术资源）
//
//   `nuke:skirt`  地面尘裙   1750 粒   贴地向外铺开
//   `nuke:ring`   冲击扬尘    750 粒   贴地高速外扩（半径独立标定，与破坏坑对齐）
//   `nuke:stem`   云柱       1250 粒   自下而上抽吸，底部钟形
//   `nuke:cap`    云帽       3000 粒   球形火球 → 涡环翻滚（蘑菇顶）
//   `nuke:spark`  火花        500 粒   抛射 + 屏幕速度方向拖尾
//   `nuke:shell`  冲击球壳      —      半球，只有边缘可见的薄雾
//   `nuke:wilson` 凝结环        —      云帽外缘一圈水汽
//
// ## ☠️ 与上一版的架构差异：**没有环形缓冲、没有游标、每帧零属性上传**
//
// 位置全部在 shader 里由 `uTime` 解析算出，逐实例属性只有构造期写一次的静态随机种子。
// ⇒ ① `update` 每帧只推一个 uniform；② **「旧云重播」在结构上不可能发生** ——
//    没有「旧粒子」这个概念，整层形态由 `uTime` 单一变量决定，`detonate` 换爆心 +
//    归零时间轴就等于换了一朵全新的云（用户 2026-12-22 报障的缺陷在新架构下消失）。
//
// ## 三条池化硬约束（与 firework / cinder / explosion 同口径）
//
//   · 空闲时全部 mesh `visible=false` —— 否则恒增 draw call，且常驻透明 mesh 会进
//     透明排序列表干扰水面绘制顺序不变式（`water-order.spec` 守）；
//   · 每帧零分配：临时对象都是模块级常量；
//   · 时间基准 `performance.now()`，禁 `Date.now()`。
//
// ## 单槽（新爆清除旧云 —— 用户 2026-12-22 裁定）
//
// `detonate` 驱动一条时间线；上一发未结束则**重启**（换爆心 + `uTime` 归零）。
//
// **主线程专用**：构造 Mesh 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import { NUKE_FX as FX, nukeCapRadius, nukeCapCenterY } from './nuke-fx-config.js';
import { createNukeFxMaterials, createNukeSeedGeometry } from './nuke-fx-material.js';

const _xAxis = new THREE.Vector3(1, 0, 0);

export class NukeFxRenderer {
  /**
   * @param {{scene: THREE.Scene}} deps
   */
  constructor({ scene }) {
    this.scene = scene;

    const made = createNukeFxMaterials();
    this.uniforms = made.uniforms;
    this._mats = made;
    this._puffTex = made.puffTexture;

    /** @type {THREE.InstancedBufferGeometry[]} */
    this._geos = [];
    /** @type {THREE.Mesh[]} */
    this.meshes = [];
    /** 层名 → mesh（只读诊断用） */
    this.layerMeshes = {};

    // ---- 五个粒子层（静态种子几何，构造期写一次）----
    for (const layer of FX.layers) {
      const geo = createNukeSeedGeometry(layer.count, layer.seed);
      const mesh = new THREE.Mesh(geo, made.materials[layer.name]);
      mesh.name = `nuke:${layer.name}`;
      // ☠️ 层间次序载荷性：尘裙在最底、火花在最上。全部取同一 renderOrder 会让
      // three 按距离排序 ⇒ 层间穿插（云帽盖住火花 / 尘裙盖住云柱）。
      mesh.renderOrder = FX.renderOrder + layer.layerOrder / 100;
      this._geos.push(geo);
      this.meshes.push(mesh);
      this.layerMeshes[layer.name] = mesh;
    }

    // ---- 冲击球壳（半球：SphereGeometry 的 phiLength 半圆）----
    this._shellGeo = new THREE.SphereGeometry(1, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2);
    this.shellMesh = new THREE.Mesh(this._shellGeo, made.shellMaterial);
    this.shellMesh.name = 'nuke:shell';
    this.shellMesh.renderOrder = FX.renderOrder + FX.shell.layerOrder / 100;
    this.meshes.push(this.shellMesh);

    // ---- 凝结环（威尔逊云）----
    this._wilsonGeo = new THREE.RingGeometry(0.85, 1.5, 96, 1);
    this.wilsonMesh = new THREE.Mesh(this._wilsonGeo, made.wilsonMaterial);
    this.wilsonMesh.name = 'nuke:wilson';
    this.wilsonMesh.renderOrder = FX.renderOrder + FX.wilson.layerOrder / 100;
    this.meshes.push(this.wilsonMesh);

    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.visible = false;
      m.castShadow = false;
      m.receiveShadow = false;
      scene.add(m);
    }

    this._detonateAt = -1;
    this._lastAgeMs = 0;
    this._explosions = 0;
    this._center = [0, 0, 0];
  }

  /** 当前是否有可见 mesh */
  get visible() { return this.meshes.some((m) => m.visible); }

  /**
   * 只读诊断状态（Tier 4 spec 读它；**不读 `getMatrixAt`** —— 粒子层不是 InstancedMesh）。
   *
   * ⚠️ 新架构没有游标：`particleCount` 是**静态实例总数**（恒定），
   * `capRadius` / `capCenterY` 是**当前时刻的解析值**（格）—— 判据据此算取样点。
   * @returns {object}
   */
  debugState() {
    const realSec = this._lastAgeMs / 1000;
    return {
      active: this._detonateAt >= 0,
      ageMs: this._detonateAt >= 0 ? this._lastAgeMs : 0,
      visibleMeshes: this.meshes.filter((m) => m.visible).length,
      particleCount: FX.layers.reduce((s, l) => s + l.count, 0),
      explosions: this._explosions,
      capRadius: nukeCapRadius(realSec),
      capCenterY: nukeCapCenterY(realSec),
      scale: FX.scale,
      timeScale: FX.timeScale,
    };
  }

  /**
   * 引爆：起一条新时间线（上一发未结束则**重启** = 新爆清除旧云）。
   *
   * ☠️ 新架构下「清旧云」是**结构性**的：粒子位置由 `uTime` 与 `uCenter` 解析算出，
   * 换爆心 + 归零 `uTime` 后整层立刻变成新爆心处的一朵新云 —— 旧位置不再有粒子。
   * 不需要（也不存在）清池 / 置死槽位 / 游标归零那套操作。
   * @param {number[]} center 爆心（块中心）
   * @param {number} nowMs `performance.now()` 基准
   */
  detonate(center, nowMs) {
    if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite)) return;
    if (!Number.isFinite(nowMs)) return;
    this._center[0] = center[0];
    this._center[1] = center[1];
    this._center[2] = center[2];
    this._detonateAt = nowMs;
    this._lastAgeMs = 0;
    this._explosions++;

    this.uniforms.uCenter.value.set(center[0], center[1], center[2]);
    this.uniforms.uTime.value = 0;
    this.uniforms.uGain.value = 1;

    // 粒子层的顶点全部在 shader 里算世界坐标 ⇒ mesh 自身恒在原点（不得再平移，
    // 否则 uCenter 与 mesh.position 会叠两次）。
    for (const layer of FX.layers) this.layerMeshes[layer.name].position.set(0, 0, 0);

    // 壳与凝结环是普通几何 ⇒ 用 mesh.position 摆到爆心
    this.shellMesh.position.set(center[0], center[1], center[2]);
    this.shellMesh.scale.setScalar(0.001);
    this.wilsonMesh.position.set(center[0], center[1], center[2]);
    this.wilsonMesh.quaternion.setFromAxisAngle(_xAxis, -Math.PI / 2);
    this.wilsonMesh.scale.setScalar(0.001);

    for (const m of this.meshes) m.visible = true;
    // 凝结环在 sim 4s 后才出现 ⇒ 起始隐藏（避免第一帧闪一下单位环）
    this.wilsonMesh.visible = false;
  }

  /**
   * 每帧推进时间线。
   *
   * ☠️ **每帧零属性上传**：只写 `uTime` 一个 uniform + 壳/环的 scale/position。
   * `dt` 参数保留是为了与既有调用点 `nukeFx.update(nowMs, dt)` 兼容 —— 新架构
   * 不需要它（没有按发射率补发这回事），显式忽略而不是悄悄改签名。
   * @param {number} nowMs `performance.now()` 基准
   * @param {number} [_dt] 秒（新架构不消费）
   */
  update(nowMs, _dt = 0) {
    if (this._detonateAt < 0 || !Number.isFinite(nowMs)) return;
    const ageMs = nowMs - this._detonateAt;
    this._lastAgeMs = ageMs;
    if (ageMs < 0) return;
    const realSec = ageMs / 1000;
    this.uniforms.uTime.value = realSec;

    // 超过总时长 ⇒ 全部隐藏（draw call 回基线）
    if (ageMs >= FX.totalMs) {
      for (const m of this.meshes) m.visible = false;
      this._detonateAt = -1;
      return;
    }

    const simSec = realSec * FX.timeScale;

    // ---- 冲击球壳：半径 = 冲击前沿（格，独立标定）----
    // ☠️ 不得为 0：scale=0 会让法线退化 ⇒ fresnel 全 NaN（整壳黑或整壳白）
    this.shellMesh.scale.setScalar(Math.max(FX.shockSpeed * realSec, 0.001));

    // ---- 凝结环：跟着帽顶升，sim 3.5~13s 可见 ----
    const R = nukeCapRadius(realSec);
    const wy = Math.min(1, Math.max(0, (simSec - 4) / 8));
    this.wilsonMesh.position.set(
      this._center[0],
      this._center[1] + nukeCapCenterY(realSec) + 0.1 * R,
      this._center[2],
    );
    this.wilsonMesh.scale.setScalar(Math.max(R * (1.25 + 0.35 * wy), 0.001));
    this.wilsonMesh.visible = simSec > 3.5 && simSec < 13;
  }

  /** 清空时间线并隐藏全部 mesh（关卡切换 / 重置）。 */
  reset() {
    this._detonateAt = -1;
    this._lastAgeMs = 0;
    for (const m of this.meshes) m.visible = false;
    this.uniforms.uTime.value = 0;
    this.uniforms.uGain.value = 0;
  }

  /** 释放 GPU 资源并从 scene 移除。 */
  dispose() {
    for (const m of this.meshes) this.scene.remove(m);
    for (const g of this._geos) g.dispose();
    this._shellGeo.dispose();
    this._wilsonGeo.dispose();
    this._puffTex.dispose();
    for (const mat of Object.values(this._mats.materials)) mat.dispose();
    this._mats.shellMaterial.dispose();
    this._mats.wilsonMaterial.dispose();
    this.meshes.length = 0;
    this._geos.length = 0;
    this._detonateAt = -1;
  }
}