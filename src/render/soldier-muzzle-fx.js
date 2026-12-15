// src/render/soldier-muzzle-fx.js — 士兵枪口火光池（受控发布层）
//
// 材质**复用** `muzzle-flash-material.js`（与 KV-9 同一份，Task 7 提取）——
// 两侧各写一份会漂移出「士兵的火光是方块而玩家的不是」（v3.30b 修过的缺陷）。
//
// 2026-12-15：池泛化为可选参数（flashSize / stretch / forwardShift / depthTest / renderOrder / withBlades）——
// 炮塔枪口火光复用同一份池实现与材质（炮塔实例 withBlades:false、depthTest:true、
// capacity = TURRET.maxTurrets）。缺省值逐位保持士兵原口径（3 片 / 0.24 / depthTest false /
// stretch 1 / forwardShift 0）。
// 2026-12-15 实玩迭代：炮塔火光沿炮管方向拉长（`stretch`）并向前移（`forwardShift`），
// `fire()` 第 4 参 `direction` 给定炮管方向时把星芒长轴对齐它在屏幕上的投影
// （quad 仍 billboard 朝相机：局部 +Z 永远是相机 +Z）。
// 2026-12-16 修复方向偏差：屏幕投影方向必须用**透视投影切线**
// `T = (D.x·q + P.x·D.z, D.y·q + P.y·D.z)`（P=炮口相机局部坐标，q=−P.z），
// 不能只用 `(D.x, D.y)` —— 炮口偏离屏幕中心且炮管有朝向/背向相机分量时两者可差近 180°。
//
// ## 池账（推导，不是拍的）
//
// 并发点射 ≤ `SOLDIER_SHOT.maxConcurrentBursts`(2) 名 × 火光寿命 0.045s
// ÷ 发间隔 0.105s ⇒ 理论并发 ≤ 2。取 **4** = 2 倍余量（照本仓其余池的留余量手法）。
//
// ⚠️ **短命特效**：0.045s 的火光，断言必须**开火后同步立刻取样** ——
// 任何 `await`（含 dynamic import）都会让它自然过期（本仓已记的教训）。
// ⚠️ 空载 `visible=false`（否则恒增 draw call 且进透明排序列表，干扰水面顺序不变式）。
// ⚠️ 每帧零分配：临时对象都是模块级常量。
import * as THREE from 'three';
import { createMuzzleFlashMaterial } from './muzzle-flash-material.js';
import { CARBINE_FLASH_QUADS } from './carbine-geometry.js';

/** 火光寿命（秒）—— 上游 `lights.flash(..., 0.07, 1)` 的观感量级，取 KV-9 同档 */
const FLASH_LIFE = 0.045;
/** 池容量（推导见文件头） */
const CAPACITY = 4;

const _m = new THREE.Matrix4();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
// 对齐炮管投影用的常驻临时对象（每帧零分配）
const _dirLocal = new THREE.Vector3();
const _posLocal = new THREE.Vector3();
const _qInv = new THREE.Quaternion();
const _qRot = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);

export class SoldierMuzzleFx {
  /**
   * @param {{scene:THREE.Scene, capacity?:number, flashSize?:number, stretch?:number,
   *          forwardShift?:number, depthTest?:boolean, renderOrder?:number,
   *          withBlades?:boolean}} deps
   *   `flashSize` = 星芒 quad 宽（格）；`stretch` = 沿 local +Y 的拉长倍数（缺省 1 = 不拉）；
   *   `forwardShift` = 星芒沿 local +Y 前移（格，缺省 0）；`depthTest` 透传共用火光材质
   *   （缺省 false = KV-9/士兵口径）；`renderOrder` 逐 mesh 设置；
   *   `withBlades` = 是否建沿枪管的两片 blade（士兵 true，炮塔 false）。
   */
  constructor({
    scene, capacity = CAPACITY,
    flashSize = CARBINE_FLASH_QUADS.star[0],
    stretch = 1,
    forwardShift = 0,
    depthTest = false,
    renderOrder = 0,
    withBlades = true,
  }) {
    this.scene = scene;
    this.capacity = capacity;
    /** 每个 slot 一组独立 uniform（共享会让多只士兵的火光同步亮灭） */
    this._slots = [];
    this.meshes = [];
    for (let i = 0; i < capacity; i++) {
      const { material, uniforms } = createMuzzleFlashMaterial({ depthTest });
      const group = new THREE.Group();
      const geometries = [];
      const meshes = [];
      // 星芒 + （可选）两片沿枪管的十字 blade（照 KV-9 的三片结构）
      const star = new THREE.Mesh(new THREE.PlaneGeometry(flashSize, flashSize), material);
      // 拉长 / 前移只影响星芒（几何仍是正方形；blade 不受影向）
      star.scale.set(1, stretch, 1);
      star.position.y = forwardShift;
      meshes.push(star);
      geometries.push(star.geometry);
      if (withBlades) {
        const b1 = new THREE.Mesh(
          new THREE.PlaneGeometry(CARBINE_FLASH_QUADS.blade[0], CARBINE_FLASH_QUADS.blade[1]), material);
        const b2 = new THREE.Mesh(
          new THREE.PlaneGeometry(CARBINE_FLASH_QUADS.blade[0], CARBINE_FLASH_QUADS.blade[1]), material);
        b1.position.z = CARBINE_FLASH_QUADS.bladeOffsetZ;
        b2.position.z = CARBINE_FLASH_QUADS.bladeOffsetZ;
        b2.rotation.z = Math.PI / 2;
        meshes.push(b1, b2);
        geometries.push(b1.geometry, b2.geometry);
      }
      for (const mesh of meshes) {
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = renderOrder;
        group.add(mesh);
      }
      group.visible = false;
      this.scene.add(group);
      this._slots.push({
        group, material, uniforms, geometries,
        bornAt: -1e9, active: false,
      });
      this.meshes.push(group);
    }
    this._cursor = 0;
    this._nowMs = 0;
  }

  /**
   * 开一发火光。
   * @param {number[]} position 枪口世界坐标
   * @param {number} nowMs `performance.now()` 基准
   * @param {THREE.Quaternion} [cameraQuat] 传入则 billboard 朝相机
   * @param {number[]} [direction] 炮管世界方向（单位向量）—— 传入则把星芒长轴（local +Y）
   *   对齐它在屏幕平面上的投影（炮管正对/背对相机时投影为零，回退相机朝向）
   * @param {{x:number,y:number,z:number}|number[]} [cameraPosition] 相机世界坐标 ——
   *   传入则按透视投影切线算屏幕方向；不传退回正射投影 `(D.x,D.y)`（兼容旧调用）
   */
  fire(position, nowMs, cameraQuat = null, direction = null, cameraPosition = null) {
    if (!Array.isArray(position) || !position.every((n) => Number.isFinite(n))) return;
    const slot = this._slots[this._cursor];
    this._cursor = (this._cursor + 1) % this.capacity;
    slot.bornAt = Number.isFinite(nowMs) ? nowMs : this._nowMs;
    slot.active = true;
    slot.group.position.set(position[0], position[1], position[2]);
    if (cameraQuat) slot.group.quaternion.copy(cameraQuat);
    if (cameraQuat && direction
      && Array.isArray(direction) && direction.every((n) => Number.isFinite(n))) {
      // 把炮管方向转到相机局部系（相机看向 −Z）
      _qInv.copy(cameraQuat).invert();
      _dirLocal.set(direction[0], direction[1], direction[2]).applyQuaternion(_qInv);
      let tx = _dirLocal.x;
      let ty = _dirLocal.y;
      // 屏幕方向 = 3D 直线在投影点的切线（透视除法）：P=炮口相机局部坐标，q=−P.z
      // T = (D.x·q + P.x·D.z, D.y·q + P.y·D.z)。只用 D.xy 是正射投影，炮口偏屏心时错位。
      const cx = Array.isArray(cameraPosition) ? cameraPosition[0] : cameraPosition?.x;
      const cy = Array.isArray(cameraPosition) ? cameraPosition[1] : cameraPosition?.y;
      const cz = Array.isArray(cameraPosition) ? cameraPosition[2] : cameraPosition?.z;
      if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cz)) {
        _posLocal.set(position[0] - cx, position[1] - cy, position[2] - cz).applyQuaternion(_qInv);
        const q = -_posLocal.z;
        if (q > 1e-6) {
          tx = _dirLocal.x * q + _posLocal.x * _dirLocal.z;
          ty = _dirLocal.y * q + _posLocal.y * _dirLocal.z;
        }
      }
      const plen = Math.hypot(tx, ty);
      if (plen > 1e-4) {
        // 把 local +Y 转到投影方向：Rz(φ)·(0,1,0) = (−sinφ, cosφ, 0)
        const phi = Math.atan2(-tx / plen, ty / plen);
        _qRot.setFromAxisAngle(_zAxis, phi);
        slot.group.quaternion.multiply(_qRot);
      }
    }
    slot.uniforms.uSeed.value = Math.random();
    slot.uniforms.uPower.value = 1;
    slot.group.visible = true;
  }

  /**
   * 每帧推进（到期隐藏）。
   * @param {number} nowMs
   */
  update(nowMs) {
    this._nowMs = Number.isFinite(nowMs) ? nowMs : this._nowMs;
    for (const slot of this._slots) {
      if (!slot.active) continue;
      const age = (this._nowMs - slot.bornAt) / 1000;
      if (age >= FLASH_LIFE) {
        slot.active = false;
        slot.uniforms.uPower.value = 0;
        slot.group.visible = false;
        continue;
      }
      // 线性淡出（火光是瞬态闪光，不做复杂包络）
      slot.uniforms.uPower.value = Math.max(0, 1 - age / FLASH_LIFE);
    }
  }

  /** @returns {number} 当前活跃数（测试/HUD） */
  activeCount() { return this._slots.reduce((n, s) => n + (s.active ? 1 : 0), 0); }

  dispose() {
    for (const slot of this._slots) {
      this.scene.remove(slot.group);
      for (const g of slot.geometries) g.dispose();
      slot.material.dispose();
    }
    this._slots.length = 0;
    this.meshes.length = 0;
  }
}

export { FLASH_LIFE as SOLDIER_FLASH_LIFE };