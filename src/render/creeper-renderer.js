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
import { remapFaceUV } from './zombie-model.js';
import { StepLift, STEP_LIFT_EPSILON } from '../player/step-lift.js';
import { KnockbackEase } from './knockback-ease.js';

const UV_FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
import { CREEPER } from '../entities/creeper/creeper-config.js';

/** 苦力怕基色（上游 camo 绿的主色） */
export const CREEPER_COLOR = 0x4fae4f;
export const CREEPER_FLASH_COLOR = 0xff0000;
const WHITE = 0xffffff;

/** 部件（上游 MODELS.creeper：head/body/leg0..3） */
export const CREEPER_PARTS = Object.freeze(['head', 'body', 'leg0', 'leg1', 'leg2', 'leg3']);
/**
 * 部件尺寸与枢轴（格，均 px/16）。
 * ☠️ size 必须 /16 而非 /32：上游 buildBoxMesh 的入参是**半 extents**，
 * BoxGeometry 要全尺寸（与 passive-geometry 同一根因，本轮实测）。
 */
const MODEL = Object.freeze({
  head: { size: [8 / 16, 8 / 16, 8 / 16], pivot: [0, 18 / 16, 0], off: [0, 4 / 16, 0] },
  body: { size: [8 / 16, 12 / 16, 4 / 16], pivot: [0, 18 / 16, 0], off: [0, -6 / 16, 0] },
  leg0: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [-2 / 16, 6 / 16, -3 / 16], off: [0, -3 / 16, 0] },
  leg1: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [2 / 16, 6 / 16, -3 / 16], off: [0, -3 / 16, 0] },
  leg2: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [-2 / 16, 6 / 16, 3 / 16], off: [0, -3 / 16, 0] },
  leg3: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [2 / 16, 6 / 16, 3 / 16], off: [0, -3 / 16, 0] },
});
const LEG_PHASE = Object.freeze({ leg0: 1, leg1: -1, leg2: -1, leg3: 1 });

const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _root = new THREE.Object3D();
const _part = new THREE.Object3D();
const _m = new THREE.Matrix4();
const _color = new THREE.Color();

export class CreeperRenderer {
  constructor({ scene, maxActive = CREEPER.maxAlive, skinManifest = null, skinTexture = null }) {
    this.scene = scene;
    this.maxActive = maxActive;
    this._skinTexture = skinTexture;
    // 逐部件真实尺寸几何 + 皮肤 UV（照 passive/zombie 同手法）
    const skin = skinManifest?.skins?.find((x) => x.name === 'creeper');
    this._geos = {};
    for (const part of CREEPER_PARTS) {
      const def = MODEL[part];
      const g = new THREE.BoxGeometry(def.size[0], def.size[1], def.size[2]);
      if (skin) {
        const key = part === 'head' || part === 'body' ? part : 'leg';
        const rects = skin.regions[key];
        const uv = g.getAttribute('uv');
        for (let f = 0; f < UV_FACES.length; f++) remapFaceUV(uv, f, rects[UV_FACES[f]], true);
      }
      this._geos[part] = g;
    }
    // 有皮肤时基色必须白（three 把 instanceColor 乘到纹理上）
    this._material = new THREE.MeshBasicMaterial(
      skinTexture ? { color: 0xffffff, map: skinTexture } : { color: 0xffffff },
    );

    this.meshes = {};
    for (const part of CREEPER_PARTS) {
      const mesh = new THREE.InstancedMesh(this._geos[part], this._material, maxActive);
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
    /**
     * 逐 slot 渲染态。
     *
     * `lift` = 上台阶视觉缓动（v3.61，用户：「苦力怕上台阶也是瞬移的」）。
     * 物理 `tryStepUpAabb` 必须瞬时抬一格（AABB / 实体射线 / 台阶净空全读
     * `state.position`），渲染层原样发布就是瞬移。与玩家相机 / 丧尸 v2.39 /
     * 士兵 / 焰魔 / 守卫同一分工：**只滞后渲染 y**。
     * ⚠️ 逐 slot 一份（共享会让多只互相打断）；衰减参数的唯一权威在 `StepLift`。
     */
    this._poses = new Array(maxActive).fill(null).map(() => ({
      entityId: null, walkPhase: 0,
      lift: new StepLift(CREEPER.maxStep),
      /**
       * 击退视觉补间（2026-12-09 用户：「苦力怕被手臂锤一下后有一个后退的动作，现在苦力怕的
       * 后退动作是闪移，要像 soldier 一样和小动物一样，要有一个缓动的动画」）。
       *
       * 与 `lift` 同一分工（见 `render/knockback-ease.js` 模块注释）：服务层 `knockback()`
       * 瞬时把权威 `state.position` 移满（AABB / 实体射线 / 方块碰撞 / AI 起点全读它，不能
       * 滞后），**只滞后渲染水平位置**。**逐 slot 一份** —— 共享会让多只互相打断。
       * ☠️ 不得改成「每帧比渲染与物理位置、差得多就补间」：苦力怕 AI 每帧位移与击退位移
       *    分帧后同一量级，阈值两侧都会误伤。故触发是显式事件（`noteKnockback`）。
       */
      knock: new KnockbackEase(),
      /** 上一帧物理 y（null = 未对齐）。首帧必须不触发缓动 */
      prevY: null,
    }));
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
      }
      const pose = this._poses[slot];
      // 实例复用给新实体：重置全部逐 slot 态（否则继承上一只的缓动与步态相位）
      if (pose.entityId !== e.id) {
        pose.entityId = e.id;
        pose.walkPhase = 0;
        pose.prevY = null;
        pose.lift.offset = 0;
        pose.knock.offsetX = 0;
        pose.knock.offsetZ = 0;
      }
      this._writeSlot(slot, pose, e.state, nowMs, dt);
    }
    for (const [id, slot] of [...this._slots]) {
      if (live.has(id)) continue;
      for (const part of CREEPER_PARTS) {
        this.meshes[part].setMatrixAt(slot, _zero);
        this.meshes[part].instanceMatrix.needsUpdate = true;
      }
      this._slots.delete(id);
      if (!this._freeSlots.includes(slot)) {
        this._freeSlots.push(slot);
        this._freeSlots.sort((a, b) => b - a);   // 低位优先（与 Service 同口径）
      }
      this._poses[slot].entityId = null;
    }
    const any = this._slots.size > 0;
    for (const part of CREEPER_PARTS) this.meshes[part].visible = any;
  }

  _writeSlot(slot, pose, state, nowMs, dt) {
    const speed = Math.hypot(state.velocity[0], state.velocity[2]);
    if (speed > 1e-3) pose.walkPhase += speed * dt * 2.4;
    else pose.walkPhase = 0;

    // 上台阶缓动（三分支与丧尸/士兵/焰魔/守卫逐条同义，见 `_advanceLift`）
    this._advanceLift(pose, state.position[1], dt);
    // 击退补间：只滞后渲染水平位置，权威 state.position 不动（与 lift 同分工）
    pose.knock.update(dt);

    const swell = Number.isFinite(state.swell) ? state.swell : 0;
    // 膨胀 + 呼吸抖动（上游 swellS）
    const s = 1 + swell * CREEPER.swellScale + Math.sin(nowMs * 0.02) * swell * 0.05;

    // 颜色：受击红闪优先，其次引信闪白
    let hex = this._skinTexture ? WHITE : CREEPER_COLOR;
    if (nowMs < state.flashedUntil) hex = CREEPER_FLASH_COLOR;
    else if (state.fuse > 0 && (Math.floor(state.fuse / 0.1) & 1)) hex = WHITE;
    _color.setHex(hex);

    // 水平减 `knock.offset`：击退的补间落在这一处 —— 触发当帧渲染位置仍在**旧位置**，
    // 再 ease-out 追平（与丧尸/士兵/被动生物同口径）。y 项与既有 lift 一字未动。
    _root.position.set(
      state.position[0] - pose.knock.offsetX,
      state.position[1] + pose.lift.offset,
      state.position[2] - pose.knock.offsetZ,
    );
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
      _m.premultiply(_part.matrix);
      _m.premultiply(_root.matrix);
      this.meshes[part].setMatrixAt(slot, _m);
      this.meshes[part].setColorAt(slot, _color);
      this.meshes[part].instanceMatrix.needsUpdate = true;
      if (this.meshes[part].instanceColor) this.meshes[part].instanceColor.needsUpdate = true;
    }
  }

  /**
   * 推进一只苦力怕的 y 缓动（v3.61）。三分支都是**载荷性的**，与丧尸 `_advanceLift` 同义：
   * ① `prevY === null`（首帧 / slot 刚分配）→ 对齐不触发（否则每只出生时从 y=0 升上来）；
   * ② `dy > epsilon`（上台阶）→ `trigger(dy)` 欠下负偏移，渲染 y ease-out 追平；
   * ③ `dy < 0`（下落）→ 立即清零（下台阶的动画来自重力，再叠缓动会陷进台阶下方）。
   */
  _advanceLift(pose, physY, dt) {
    const prev = pose.prevY;
    pose.prevY = physY;
    if (prev === null) pose.lift.offset = 0;
    else {
      const dy = physY - prev;
      if (dy > STEP_LIFT_EPSILON) pose.lift.trigger(dy);
      else if (dy < 0) pose.lift.offset = 0;
    }
    pose.lift.update(dt);
  }

  slotOf(id) { return this._slots.get(id) ?? -1; }

  /**
   * 登记一次击退（由 `CreeperService.knockback` 经 Game 装配的注入钩子调）。
   * @param {string} id @param {number} dx @param {number} dz **实际**水平位移（格）
   * @returns {boolean} false = 该 id 当前没有 slot（未渲染，无需补间）
   */
  noteKnockback(id, dx, dz) {
    const slot = this._slots.get(id);
    if (slot === undefined) return false;
    this._poses[slot].knock.trigger(dx, dz);
    return true;
  }

  /** @param {string} id @returns {number} 只读测试接口：当前 x 击退补间偏移（格） */
  knockOffsetXOf(id) {
    const slot = this._slots.get(id);
    return slot === undefined ? 0 : this._poses[slot].knock.offsetX;
  }

  /** @param {string} id @returns {number} 只读测试接口：当前 z 击退补间偏移（格） */
  knockOffsetZOf(id) {
    const slot = this._slots.get(id);
    return slot === undefined ? 0 : this._poses[slot].knock.offsetZ;
  }

  /** @param {string} id @returns {number} 只读测试接口：当前 y 缓动偏移（格，≤ 0） */
  liftOffsetOf(id) {
    const slot = this._slots.get(id);
    return slot === undefined ? 0 : this._poses[slot].lift.offset;
  }

  /**
   * @param {string} id @returns {number} 只读测试接口：**实际发布到实例矩阵**的 y
   *   = 物理 y + 缓动偏移。只断言 `liftOffsetOf` 会漏掉「测对了但没写进矩阵」。
   */
  renderYOf(id) {
    const slot = this._slots.get(id);
    if (slot === undefined) return 0;
    const pose = this._poses[slot];
    return (pose.prevY ?? 0) + pose.lift.offset;
  }

  dispose() {
    for (const part of CREEPER_PARTS) {
      const mesh = this.meshes[part];
      this.scene.remove(mesh);
      mesh.dispose();
    }
    for (const part of CREEPER_PARTS) this._geos[part].dispose();
    this._material.dispose();
    this._slots.clear();
  }
}