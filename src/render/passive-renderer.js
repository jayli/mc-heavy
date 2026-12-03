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
import { StepLift, STEP_LIFT_EPSILON } from '../player/step-lift.js';
import { KnockbackEase } from './knockback-ease.js';
import {
  PASSIVE_PARTS, PASSIVE_MODEL, PASSIVE_LEG_PHASE, buildPassiveGeometries,
} from './passive-geometry.js';

/** 受伤红闪色（与丧尸 FLASH_COLOR 同值；那是模块私有常量，不可 import） */
export const PASSIVE_FLASH_COLOR = 0xff0000;

const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _root = new THREE.Object3D();
const _part = new THREE.Object3D();
const _m = new THREE.Matrix4();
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
  constructor({ scene, maxActive = PASSIVE.maxAlive * 2, skinManifest = null, skinTextures = null }) {
    this.scene = scene;
    this.maxActive = maxActive;
    this._geos = buildPassiveGeometries(skinManifest, true);
    this._skinTextures = skinTextures;

    /**
     * 逐 species × 逐部件一个 InstancedMesh。
     *
     * ⚠️ **为何不能六部件共用一个池**（用户两次实玩报告「只有骨架没贴图」的根因）：
     * 三 species 的皮肤版式不同（猪 8×8×8 头 / 羊 6×6×8 头）且各自一张纹理，
     * 而 InstancedMesh 只能绑一份几何 + 一份材质 ⇒ 必须按 species 分池。
     * 池数 3×6=18，但**空载时全部 visible=false** ⇒ draw call 回到基线（与丧尸同手法）。
     *
     * 材质基色**必须白**：three 自动 `instanceColor.mul(colorNode)`，
     * 有 map 时非白基色会把纹理乘暗（照 zombie-renderer 的同口径注释）。
     */
    this.meshesBySpecies = {};
    this._materials = [];
    for (const species of Object.keys(PASSIVE_MODEL)) {
      const tex = skinTextures?.[species] ?? null;
      const material = new THREE.MeshBasicMaterial(
        tex ? { color: 0xffffff, map: tex } : { color: 0xffffff },
      );
      this._materials.push(material);
      this.meshesBySpecies[species] = {};
      for (const part of PASSIVE_PARTS) {
        const mesh = new THREE.InstancedMesh(this._geos[species][part], material, maxActive);
        mesh.name = `passive:${species}:${part}`;
        mesh.frustumCulled = false;
        mesh.visible = false;
        for (let i = 0; i < maxActive; i++) {
          mesh.setMatrixAt(i, _zero);
          mesh.setColorAt(i, _color.setHex(0xffffff));
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        this.scene.add(mesh);
        this.meshesBySpecies[species][part] = mesh;
      }
    }
    /** 兼容旧诊断入口：meshes 指向当前有实体的那个 species（缺省 pig） */
    this.meshes = this.meshesBySpecies.pig;

    /** @type {Map<string,number>} id → slot（差集驱动） */
    this._slots = new Map();
    /** 空闲 slot 栈（低位优先）。⚠️ 不得抢占仍被占用的 slot（士兵实测教训） */
    this._freeSlots = [];
    for (let i = maxActive - 1; i >= 0; i--) this._freeSlots.push(i);
    /** 逐 slot 渲染态（species 决定写哪一组池） */
    this._poses = new Array(maxActive).fill(null).map(() => ({
      entityId: null, walkPhase: 0, species: 'pig',
      /**
       * 上台阶视觉缓动（v3.61，用户：「猪羊上台阶是瞬移的」）。
       *
       * 物理 `tryStepUpAabb` 把脚底**一帧**抬到上一格整数面（必须瞬时 —— AABB /
       * 实体射线 / 台阶净空全读 `state.position`），渲染层若原样发布就是瞬移。
       * 与玩家相机 / 丧尸 v2.39 / 士兵 / 焰魔 / 守卫同一分工：**只滞后渲染 y**。
       *
       * ⚠️ **逐 slot 一份**（共享会让多只互相打断）；衰减参数不写第二份 ——
       * 全在 `StepLift` 里（红线 1）。`maxLag` 传 `PASSIVE.maxStep`，不靠缺省值。
       */
      lift: new StepLift(PASSIVE.maxStep),
      /**
       * 退避视觉补间（摸一下 / 被剑砍，2026-12-03）。
       *
       * 权威位置瞬时、只滞后**渲染位置**（与 `lift` 同一分工，见
       * `render/knockback-ease.js` 模块注释）。**逐 slot 一份** —— 共享会让多只互相打断。
       * ☠️ 不得改成「每帧比渲染与物理位置、差得多就补间」：动物 wander 每帧 0.013 格、
       *    撞墙回退后的摸只 0.047 格 ⇒ 阈值两侧都会误伤。故触发是显式事件。
       */
      knock: new KnockbackEase(),
      /** 上一帧物理 y（null = 未对齐）。首帧必须不触发缓动 */
      prevY: null,
    }));
    /** 全局 slot 池跨 species 共享：一个 slot 同时只属于一只动物 */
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
      pose.species = PASSIVE_MODEL[e.state.species] ? e.state.species : 'pig';
      this._writeSlot(slot, pose, e.state, nowMs, dt);
    }
    for (const [id, slot] of [...this._slots]) {
      if (live.has(id)) continue;
      // 回收：**三组池都要清该 slot**（不知道它上次属于哪个 species，
      // 只清当前 species 会在另一组里留下残影）。
      for (const sp of Object.keys(this.meshesBySpecies)) {
        for (const part of PASSIVE_PARTS) {
          this.meshesBySpecies[sp][part].setMatrixAt(slot, _zero);
          this.meshesBySpecies[sp][part].instanceMatrix.needsUpdate = true;
        }
      }
      this._poses[slot].entityId = null;
      this._slots.delete(id);
      if (!this._freeSlots.includes(slot)) {
        this._freeSlots.push(slot);
        // 保持**低位优先**（与 `PassiveService._releaseSlot` 同口径）。
        // 不排序时归还的 slot 落在栈顶 ⇒ 下一只拿到的是刚用过的那个，
        // 「逐 slot 重置」就成了唯一防线；排序后空闲栈行为可预测、与服务层一致。
        this._freeSlots.sort((a, b) => b - a);
      }
    }
    // 逐 species 判是否有活实例 ⇒ 只点亮用到的那组（空载 draw call 回基线）
    const used = new Set();
    for (const slot of this._slots.values()) used.add(this._poses[slot].species);
    for (const sp of Object.keys(this.meshesBySpecies)) {
      const on = used.has(sp);
      for (const part of PASSIVE_PARTS) this.meshesBySpecies[sp][part].visible = on;
    }
    this.meshes = this.meshesBySpecies[[...used][0] ?? 'pig'];
  }

  /** 写一个 slot 的 6 部件矩阵与颜色 */
  _writeSlot(slot, pose, state, nowMs, dt) {
    const model = PASSIVE_MODEL[state.species] ?? PASSIVE_MODEL.pig;
    const speed = Math.hypot(state.velocity[0], state.velocity[2]);
    if (speed > 1e-3) pose.walkPhase += speed * dt * GAIT_PHASE_PER_BLOCK;
    else pose.walkPhase = 0;

    // 上台阶缓动（三分支与丧尸/士兵/焰魔/守卫逐条同义，见 `_advanceLift`）
    this._advanceLift(pose, state.position[1], dt);
    // 退避补间：只滞后渲染水平位置，权威 state.position 不动
    pose.knock.update(dt);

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

    // 水平减 `knock.offset`：退避的补间落在这一处 —— 触发当帧渲染位置仍在**旧位置**，
    // 再 ease-out 追平（与丧尸/士兵同口径）。y 项与既有 lift/drop 一字未动。
    _root.position.set(
      state.position[0] - pose.knock.offsetX,
      state.position[1] + pose.lift.offset + drop,
      state.position[2] - pose.knock.offsetZ,
    );
    _root.rotation.set(tilt, state.yaw, 0);
    _root.scale.set(shrink, shrink, shrink);
    _root.updateMatrix();

    const species = PASSIVE_MODEL[state.species] ? state.species : 'pig';
    const meshes = this.meshesBySpecies[species];
    for (const part of PASSIVE_PARTS) {
      const def = model.parts[part];
      const phase = PASSIVE_LEG_PHASE[part];
      const swing = phase !== undefined ? Math.sin(pose.walkPhase) * LEG_SWING * phase : 0;
      _part.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
      _part.rotation.set(swing, 0, 0);
      _part.scale.set(1, 1, 1);
      _part.updateMatrix();
      // 盒心偏移（几何已是真实尺寸，**不再逐实例 scale**）
      _m.makeTranslation(def.off[0], def.off[1], def.off[2]);
      _m.premultiply(_part.matrix);
      _m.premultiply(_root.matrix);
      meshes[part].setMatrixAt(slot, _m);
      // **有皮肤时基色必须白**（three 把 instanceColor 乘到纹理上，非白会乘暗）；
      // 无皮肤时才回落逐部件纯色（加载失败的降级路径）。
      // 红闪：纯红 × 纹理 ⇒ 整个动物变红（与丧尸同口径）。
      const hex = flash ? PASSIVE_FLASH_COLOR
        : this._skinTextures?.[species] ? 0xffffff
          : (model.partColor?.[part] ?? model.color);
      _color.setHex(hex);
      meshes[part].setColorAt(slot, _color);
      meshes[part].instanceMatrix.needsUpdate = true;
      if (meshes[part].instanceColor) meshes[part].instanceColor.needsUpdate = true;
    }
  }

  /**
   * 推进一只动物的 y 缓动（v3.61）。三分支都是**载荷性的**，与丧尸 `_advanceLift` 同义：
   * ① `prevY === null`（首帧 / slot 刚分配）→ **对齐不触发**。初值 0 会让每只动物
   *    出生时从 y=0 升上来；
   * ② `dy > epsilon`（上台阶）→ `trigger(dy)` 欠下一段负偏移，渲染 y 从旧高度 ease-out 追平；
   * ③ `dy < 0`（下落）→ **立即清零**。下台阶的「动画」本来就来自重力，再叠一层缓动
   *    会让模型短暂陷进台阶下方。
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

  /** 只读诊断（测试用）：某 id 的 slot */
  slotOf(id) { return this._slots.get(id) ?? -1; }

  /**
   * 登记一次退避（由 `PassiveService.touch` / `knockback` 经 Game 装配的注入钩子调）。
   * @param {string} id @param {number} dx @param {number} dz **实际**水平位移（格）
   * @returns {boolean} false = 该 id 当前没有 slot（未渲染，无需补间）
   */
  noteKnockback(id, dx, dz) {
    const slot = this._slots.get(id);
    if (slot === undefined) return false;
    this._poses[slot].knock.trigger(dx, dz);
    return true;
  }

  /** @param {string} id @returns {number} 只读测试接口：当前 x 退避补间偏移（格） */
  knockOffsetXOf(id) {
    const slot = this._slots.get(id);
    return slot === undefined ? 0 : this._poses[slot].knock.offsetX;
  }

  /** @param {string} id @returns {number} 只读测试接口：当前 z 退避补间偏移（格） */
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
   *   = 物理 y + 缓动偏移（不含死亡下沉）。只断言 `liftOffsetOf` 会漏掉「测对了但没写进矩阵」。
   */
  renderYOf(id) {
    const slot = this._slots.get(id);
    if (slot === undefined) return 0;
    const pose = this._poses[slot];
    return (pose.prevY ?? 0) + pose.lift.offset;
  }

  dispose() {
    for (const sp of Object.keys(this.meshesBySpecies)) {
      for (const part of PASSIVE_PARTS) {
        const mesh = this.meshesBySpecies[sp][part];
        this.scene.remove(mesh);
        mesh.dispose();
        this._geos[sp][part].dispose();
      }
    }
    for (const m of this._materials) m.dispose();
    // 纹理由加载方持有（同丧尸口径），本层不释放
    this._slots.clear();
  }
}