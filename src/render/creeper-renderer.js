// src/render/creeper-renderer.js — 苦力怕渲染（批次二 Task 5）
//
// 手法照 passive-renderer / soldier-renderer：每部件一个 InstancedMesh + 逐实例矩阵。
//
// ## 膨胀与闪白
//
//   · 膨胀 = 逐实例 scale `1 + swell × 0.12 + sin(phase) × swell × 0.05`（上游 swellS）
//   · 闪白 = 引信期按 `floor(fuse / 0.1) & 1` 交替白/基色（上游 `(fuse & 4)` 的秒制等价）
//
// ⚠️ **本轮不做嘶嘶声**（assets/sounds 无该素材，用户裁定音效不烘焙）。
// ⚠️ **自爆不留尸** ⇒ 本渲染器不需要倒地/缩零分支（与被动生物不同）。
import * as THREE from 'three';
import { CREEPER } from '../entities/creeper/creeper-config.js';

/** 苦力怕基色（上游 camo 绿的主色） */
export const CREEPER_COLOR = 0x4fae4f;
export const CREEPER_FLASH_COLOR = 0xff0000;
const WHITE = 0xffffff;

/** 部件（上游 MODELS.creeper：head/body/leg0..3） */
export const CREEPER_PARTS = Object.freeze(['head', 'body', 'leg0', 'leg1', 'leg2', 'leg3']);
const MODEL = Object.freeze({
  head: { size: [8 / 32, 8 / 32, 8 / 32], pivot: [0, 18 / 16, 0], off: [0, 4 / 16, 0] },
  body: { size: [8 / 32, 12 / 32, 4 / 32], pivot: [0, 18 / 16, 0], off: [0, -6 / 16, 0] },
  leg0: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [-2 / 16, 6 / 16, -3 / 16], off: [0, -3 / 16, 0] },
  leg1: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [2 / 16, 6 / 16, -3 / 16], off: [0, -3 / 16, 0] },
  leg2: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [-2 / 16, 6 / 16, 3 / 16], off: [0, -3 / 16, 0] },
  leg3: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [2 / 16, 6 / 16, 3 / 16], off: [0, -3 / 16, 0] },
});
const LEG_PHASE = Object.freeze({ leg0: 1, leg1: -1, leg2: -1, leg3: 1 });

const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _root = new THREE.Object3D();
const _part = new THREE.Object3D();
const _m = new THREE.Matrix4();
const _scaleVec = new THREE.Vector3();
const _color = new THREE.Color();

export class CreeperRenderer {
  constructor({ scene, maxActive = CREEPER.maxAlive }) {
    this.scene = scene;
    this.maxActive = maxActive;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const n = box.attributes.position.count;
    box.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    this._geo = box;
    this._material = new THREE.MeshBasicNodeMaterial({ vertexColors: true, side: THREE.DoubleSide });

    this.meshes = {};
    for (const part of CREEPER_PARTS) {
      const mesh = new THREE.InstancedMesh(box, this._material, maxActive);
      mesh.name = `creeper:${part}`;
      mesh.frustumCulled = false;
      mesh.visible = false;
      for (let i = 0; i < maxActive; i++) {
        mesh.setMatrixAt(i, _zero);
        mesh.setColorAt(i, _color.setHex(CREEPER_COLOR));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.scene.add(mesh);
      this.meshes[part] = mesh;
    }
    this._slots = new Map();
    this._freeSlots = [];
    for (let i = maxActive - 1; i >= 0; i--) this._freeSlots.push(i);
    this._poses = new Array(maxActive).fill(null).map(() => ({ walkPhase: 0 }));
  }

  sync(entities, nowMs, dt = 1 / 60) {
    const live = new Set();
    for (const e of entities) {
      live.add(e.id);
      let slot = this._slots.get(e.id);
      if (slot === undefined) {
        if (this._freeSlots.length === 0) continue;
        slot = this._freeSlots.pop();
        this._slots.set(e.id, slot);
        this._poses[slot].walkPhase = 0;
      }
      this._writeSlot(slot, this._poses[slot], e.state, nowMs, dt);
    }
    for (const [id, slot] of [...this._slots]) {
      if (live.has(id)) continue;
      for (const part of CREEPER_PARTS) {
        this.meshes[part].setMatrixAt(slot, _zero);
        this.meshes[part].instanceMatrix.needsUpdate = true;
      }
      this._slots.delete(id);
      if (!this._freeSlots.includes(slot)) this._freeSlots.push(slot);
    }
    const any = this._slots.size > 0;
    for (const part of CREEPER_PARTS) this.meshes[part].visible = any;
  }

  _writeSlot(slot, pose, state, nowMs, dt) {
    const speed = Math.hypot(state.velocity[0], state.velocity[2]);
    if (speed > 1e-3) pose.walkPhase += speed * dt * 2.4;
    else pose.walkPhase = 0;

    const swell = Number.isFinite(state.swell) ? state.swell : 0;
    // 膨胀 + 呼吸抖动（上游 swellS）
    const s = 1 + swell * CREEPER.swellScale + Math.sin(nowMs * 0.02) * swell * 0.05;

    // 颜色：受击红闪优先，其次引信闪白
    let hex = CREEPER_COLOR;
    if (nowMs < state.flashedUntil) hex = CREEPER_FLASH_COLOR;
    else if (state.fuse > 0 && (Math.floor(state.fuse / 0.1) & 1)) hex = WHITE;
    _color.setHex(hex);

    _root.position.set(state.position[0], state.position[1], state.position[2]);
    _root.rotation.set(0, state.yaw, 0);
    _root.scale.set(s, s, s);
    _root.updateMatrix();

    for (const part of CREEPER_PARTS) {
      const def = MODEL[part];
      const phase = LEG_PHASE[part];
      const swing = phase !== undefined ? Math.sin(pose.walkPhase) * 0.5 * phase : 0;
      _part.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
      _part.rotation.set(swing, 0, 0);
      _part.scale.set(1, 1, 1);
      _part.updateMatrix();
      _m.makeTranslation(def.off[0], def.off[1], def.off[2]);
      _scaleVec.set(def.size[0], def.size[1], def.size[2]);
      _m.scale(_scaleVec);
      _m.premultiply(_part.matrix);
      _m.premultiply(_root.matrix);
      this.meshes[part].setMatrixAt(slot, _m);
      this.meshes[part].setColorAt(slot, _color);
      this.meshes[part].instanceMatrix.needsUpdate = true;
      if (this.meshes[part].instanceColor) this.meshes[part].instanceColor.needsUpdate = true;
    }
  }

  slotOf(id) { return this._slots.get(id) ?? -1; }

  dispose() {
    for (const part of CREEPER_PARTS) {
      const mesh = this.meshes[part];
      this.scene.remove(mesh);
      mesh.dispose();
    }
    this._geo.dispose();
    this._material.dispose();
    this._slots.clear();
  }
}