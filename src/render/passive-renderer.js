// src/render/passive-renderer.js — 被动生物渲染（批次二 Task 4）
//
// 手法**照 soldier-renderer.js**：每部件一个 InstancedMesh + 逐实例矩阵 + instanceColor 红闪。
//
// ## 死亡表现：侧倒 + 缩零（不是 alpha 淡出）
//
// ⚠️ **实测硬约束**：`InstancedMesh.instanceColor` 是 **3 通道 Float32（RGB，无 alpha）**，
// `setColorAt` 结构上给不了逐实例透明度。三条路的代价：
//   · 整池 transparent:true ⇒ 6 个 mesh 进透明排序列表、增 draw call、撞 bench 门；
//   · 材质级 opacity ⇒ **一只死全池 20 只一起变淡**（静默失效）；
//   · **缩零** ⇒ 零材质改动，与倒地同为矩阵操作。
// 本仓 `block-hit-fx.js:334` 已明文裁定「缩零而非透明 —— 不透明网格没有排序问题，
// 也不需要 per-instance opacity」⇒ 沿用该裁定。**这是我的决定，不是用户裁决**。
//
// ## 三条池化硬约束（与丧尸/士兵/碎块同口径，M6 实测教训）
//
//   · 空闲 slot 必须写零矩阵，且整池空载时 `visible=false`（否则每帧恒增 draw call）
//   · 每帧零分配：临时对象全是模块级常量
//   · 时间基准 performance.now()
import * as THREE from 'three';
import { PASSIVE } from '../entities/passive/passive-config.js';
import {
  PASSIVE_PARTS, PASSIVE_MODEL, PASSIVE_LEG_PHASE, buildPassiveGeometries,
} from './passive-geometry.js';

/** 受伤红闪色（与丧尸 FLASH_COLOR 同值；那是模块私有常量，不可 import） */
export const PASSIVE_FLASH_COLOR = 0xff0000;

const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _root = new THREE.Object3D();
const _part = new THREE.Object3D();
const _m = new THREE.Matrix4();
const _scaleVec = new THREE.Vector3();
const _color = new THREE.Color();

/** 步态：每格相位（照 view-bob 的步频口径，被动生物走得慢 ⇒ 取 2.4） */
const GAIT_PHASE_PER_BLOCK = 2.4;
/** 腿摆幅（rad，上游 amp × 0.8，此处取 0.5） */
const LEG_SWING = 0.5;

export class PassiveRenderer {
  /**
   * @param {{scene:THREE.Scene, maxActive?:number}} deps
   *   maxActive 缺省 2×maxAlive（含留尸余量，与 Service 的 slot 池同口径）
   */
  constructor({ scene, maxActive = PASSIVE.maxAlive * 2 }) {
    this.scene = scene;
    this.maxActive = maxActive;
    this._geos = buildPassiveGeometries();
    this._material = new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide });

    /** @type {Object<string, THREE.InstancedMesh>} */
    this.meshes = {};
    for (const part of PASSIVE_PARTS) {
      const mesh = new THREE.InstancedMesh(this._geos.unit, this._material, maxActive);
      mesh.name = `passive:${part}`;
      mesh.frustumCulled = false;   // 实例池包围球按零 scale 算，会被误剔除
      mesh.visible = false;         // 空载不提交渲染
      for (let i = 0; i < maxActive; i++) {
        mesh.setMatrixAt(i, _zero);
        mesh.setColorAt(i, _color.setHex(0xffffff));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.scene.add(mesh);
      this.meshes[part] = mesh;
    }

    /** @type {Map<string,number>} id → slot（差集驱动） */
    this._slots = new Map();
    /** 空闲 slot 栈（低位优先）。⚠️ 不得抢占仍被占用的 slot（士兵实测教训） */
    this._freeSlots = [];
    for (let i = maxActive - 1; i >= 0; i--) this._freeSlots.push(i);
    /** 逐 slot 渲染态 */
    this._poses = new Array(maxActive).fill(null).map(() => ({
      entityId: null, walkPhase: 0, species: 'pig',
    }));
  }

  /**
   * 同步本帧实体集合（差集分配/回收 slot）。
   * @param {Array} entities PassiveService.activeEntities()
   * @param {number} nowMs @param {number} [dt]
   */
  sync(entities, nowMs, dt = 1 / 60) {
    const live = new Set();
    for (const e of entities) {
      live.add(e.id);
      let slot = this._slots.get(e.id);
      if (slot === undefined) {
        if (this._freeSlots.length === 0) continue;   // 池满：本帧不画（不得抢占）
        slot = this._freeSlots.pop();
        this._slots.set(e.id, slot);
        this._poses[slot].entityId = e.id;
        this._poses[slot].walkPhase = 0;
      }
      this._writeSlot(slot, this._poses[slot], e.state, nowMs, dt);
    }
    for (const [id, slot] of [...this._slots]) {
      if (live.has(id)) continue;
      for (const part of PASSIVE_PARTS) {
        this.meshes[part].setMatrixAt(slot, _zero);
        this.meshes[part].instanceMatrix.needsUpdate = true;
      }
      this._poses[slot].entityId = null;
      this._slots.delete(id);
      if (!this._freeSlots.includes(slot)) this._freeSlots.push(slot);
    }
    const any = this._slots.size > 0;
    for (const part of PASSIVE_PARTS) this.meshes[part].visible = any;
  }

  /** 写一个 slot 的 6 部件矩阵与颜色 */
  _writeSlot(slot, pose, state, nowMs, dt) {
    const model = PASSIVE_MODEL[state.species] ?? PASSIVE_MODEL.pig;
    const speed = Math.hypot(state.velocity[0], state.velocity[2]);
    if (speed > 1e-3) pose.walkPhase += speed * dt * GAIT_PHASE_PER_BLOCK;
    else pose.walkPhase = 0;

    // 死亡：侧倒（照士兵 0.55s smoothstep）+ 末段缩零
    let tilt = 0, drop = 0, shrink = 1;
    if (state.dead) {
      const t = Math.min(1, (state.deadT ?? 0) / PASSIVE.deathTiltSeconds);
      const ease = t * t * (3 - 2 * t);
      tilt = -ease * 1.5;
      drop = -ease * 0.35;
      // 倒地完成后到留尸结束之间线性缩零（**不是 alpha**，见文件头）
      const linger = PASSIVE.deadLingerSeconds;
      const tiltEnd = PASSIVE.deathTiltSeconds;
      const dt2 = state.deadT ?? 0;
      if (dt2 > tiltEnd && linger > tiltEnd) {
        shrink = Math.max(0, 1 - (dt2 - tiltEnd) / (linger - tiltEnd));
      }
    }

    const flash = !state.dead && nowMs < state.flashedUntil;

    _root.position.set(state.position[0], state.position[1] + drop, state.position[2]);
    _root.rotation.set(tilt, state.yaw, 0);
    _root.scale.set(shrink, shrink, shrink);
    _root.updateMatrix();

    for (const part of PASSIVE_PARTS) {
      const def = model.parts[part];
      const phase = PASSIVE_LEG_PHASE[part];
      const swing = phase !== undefined ? Math.sin(pose.walkPhase) * LEG_SWING * phase : 0;
      _part.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
      _part.rotation.set(swing, 0, 0);
      _part.scale.set(1, 1, 1);
      _part.updateMatrix();
      // 盒心偏移 + 尺寸缩放（几何是单位盒）
      _m.makeTranslation(def.off[0], def.off[1], def.off[2]);
      // ⚠️ 零分配：scale 向量走模块级常量（每帧 6 部件 × N 只，新建 Vector3 会堆 GC）
      _scaleVec.set(def.size[0], def.size[1], def.size[2]);
      _m.scale(_scaleVec);
      _m.premultiply(_part.matrix);
      _m.premultiply(_root.matrix);
      this.meshes[part].setMatrixAt(slot, _m);
      // 逐部件色（头/身/腿不同）—— 红闪时全部件纯红。
      // ⚠️ 单一 species 色会让羊读作白骨架（用户实玩报告，见 PASSIVE_MODEL.partColor）。
      _color.setHex(flash ? PASSIVE_FLASH_COLOR : (model.partColor?.[part] ?? model.color));
      this.meshes[part].setColorAt(slot, _color);
      this.meshes[part].instanceMatrix.needsUpdate = true;
      if (this.meshes[part].instanceColor) this.meshes[part].instanceColor.needsUpdate = true;
    }
  }

  /** 只读诊断（测试用）：某 id 的 slot */
  slotOf(id) { return this._slots.get(id) ?? -1; }

  dispose() {
    for (const part of PASSIVE_PARTS) {
      const mesh = this.meshes[part];
      this.scene.remove(mesh);
      mesh.dispose();
    }
    this._geos.unit.dispose();
    this._material.dispose();
    this._slots.clear();
  }
}