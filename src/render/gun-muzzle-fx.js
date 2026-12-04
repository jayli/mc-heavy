// src/render/gun-muzzle-fx.js — 手枪 / 加特林的枪口特效（星芒火光 + 前冲火星）
//
// 上游：`~/ttt/a/effect.html`（用户 2026-12-04）的 `muzzleFlash` + `emitSpark`。
// 用户原话：「把这个效果放在枪口的前面，很好的融入到当前的机枪发射的特效中」。
//
// ## 两份材质都是**复用**，本文件不写 shader（红线 1）
//   · 星芒 → `muzzle-flash-material.js`（KV-9 与士兵共用那份，已过像素实测：
//     `uv()*2-1` 口径 + NormalBlending + alpha=gain，亮天空下不钳白）；
//   · 火星 → `carbine-fx-material.js` 的 `createCarbineSparkMaterial()`
//     （沿速度方向拉伸的条状亮点；圆形羽化 quad 会被读作「冒爆米花」，已记教训）。
//
// ## 为什么火星自持一个池而不借 KV-9 的
// demo 火星带**阻力**（`vel *= 1-dt*1.7`），KV-9 火花只有重力 + 落地反弹。
// 给共用池加 per-particle drag 会改动 KV-9/士兵已冻结的轨迹基线 ⇒ 分家的只是
// **CPU 模拟参数**，shader 仍只有一份。枪口火星也**不落地反弹**（demo 没有，
// 且它活不到落地：最长 0.47s、初速量级 2~6 格/秒）。
//
// ## 两个坐标系刻意不同（这是本文件最容易写错的一处）
//   · **星芒挂 `camera` 下**，位置 = catalog 的 `muzzleAnchor`（相机空间）
//     ⇒ 甩镜头/后坐时火光跟着枪走。世界冻结会让它被留在原地（枪转开了火还在原处）。
//   · **火星在世界空间**（`scene` 下的 instanced quad），出生点 = 开火瞬间的
//     枪口世界坐标 ⇒ 与曳光同口径（v1.33：弹道残影钉在原地，镜头移动不歪斜）。
//
// ## 三条池化硬约束（与本仓其余特效池同口径）
//   · 空闲时 `visible=false`（否则恒增 draw call 且进透明排序列表，干扰水面顺序不变式）；
//   · 每帧零分配：临时对象都是模块级常量；
//   · 时间基准 `performance.now()`（装配层传 nowMs），**禁止 Date.now()**。
import * as THREE from 'three';
import {
  GUN_MUZZLE_FX as FX, gunMuzzleSparkSeeds, gunMuzzleSparkAdvance,
} from './gun-muzzle-fx-config.js';
import { createMuzzleFlashMaterial } from './muzzle-flash-material.js';
import { createCarbineSparkGeometry, createCarbineSparkMaterial } from './carbine-fx-material.js';

export class GunMuzzleFx {
  /**
   * @param {{scene: THREE.Scene, camera: THREE.Camera, rand?: () => number}} deps
   *   `camera` 是星芒的父节点（相机空间锚点）；`scene` 承载世界空间的火星。
   */
  constructor({ scene, camera, rand = Math.random }) {
    this.scene = scene;
    this.camera = camera;
    this._rand = rand;

    // ---- ① 星芒火光（每 slot 一组独立 uniform —— 共享会让连发的火光同步亮灭）----
    /** @type {Array<{group:THREE.Group, material:object, uniforms:object, geometries:object[], bornAt:number, active:boolean}>} */
    this.flashSlots = [];
    for (let i = 0; i < FX.flashCapacity; i++) {
      /**
       * ☠️☠️ **必须 `depthTest: true`**（用户 2026-12-04 实玩：「火光盖住了枪口，
       * 应该被枪口遮挡，跟火星一样」）。共用工厂缺省 false 是 **KV-9 的口径**
       *（它的火光锚点在枪管后方，需要盖在枪上）；而手枪/加特林的锚点是整把枪
       * 最前端，实测 quad 横向覆盖内有 6319 / 458 个枪体顶点更靠近相机
       * ⇒ 开深度测试后那些像素正确遮住火光。**不改共用缺省**（KV-9/士兵零回归）。
       */
      const { material, uniforms } = createMuzzleFlashMaterial({ depthTest: true });
      const group = new THREE.Group();
      const geometry = new THREE.PlaneGeometry(FX.flashSize, FX.flashSize);
      const star = new THREE.Mesh(geometry, material);
      star.frustumCulled = false;
      star.castShadow = false;
      star.receiveShadow = false;
      // 与 KV-9 视图模型火光同档（31）：排在枪体之后，不被枪管挡住
      star.renderOrder = 31;
      group.add(star);
      group.visible = false;
      camera.add(group);
      this.flashSlots.push({
        group, material, uniforms, geometries: [geometry],
        bornAt: -1e9, active: false,
      });
    }
    this._flashCursor = 0;

    // ---- ② 火星（CPU 模拟：重力 + 阻力；材质复用 KV-9 火花）----
    this.sparkGeo = createCarbineSparkGeometry(FX.capacity);
    this.sparkMat = createCarbineSparkMaterial().material;
    this.sparkMesh = new THREE.Mesh(this.sparkGeo, this.sparkMat);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = FX.renderOrder;
    this.sparkMesh.visible = false;
    scene.add(this.sparkMesh);
    this._sparks = new Array(FX.capacity).fill(null).map(() => ({
      life: 0, age: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, w: FX.width,
    }));
    this._sparkCursor = 0;
    this._sparkActive = 0;
    this._nowMs = 0;
  }

  /** 全部节点（反射 pass 要临时隐身它们 —— 成本主杠杆是 draw call 数） */
  get meshes() {
    return [this.sparkMesh, ...this.flashSlots.map((s) => s.group)];
  }

  /** 活跃计数（测试 / HUD） */
  get counts() {
    return {
      flashes: this.flashSlots.reduce((n, s) => n + (s.active ? 1 : 0), 0),
      sparks: this._sparkActive,
    };
  }

  /**
   * 开一发的枪口特效。
   *
   * @param {number[]} anchor 枪口的**相机空间**锚点（catalog 的 `muzzleAnchor`）
   * @param {number[]} worldMuzzle 枪口的**世界**坐标（火星出生点，开火瞬间冻结）
   * @param {number[]} forward 相机前向（单位向量）
   * @param {number} nowMs `performance.now()` 基准
   */
  fire(anchor, worldMuzzle, forward, nowMs) {
    if (!Array.isArray(anchor) || !anchor.every((n) => Number.isFinite(n))) return;
    if (!Array.isArray(worldMuzzle) || !worldMuzzle.every((n) => Number.isFinite(n))) return;
    const t = Number.isFinite(nowMs) ? nowMs : this._nowMs;
    const r = this._rand;

    // ---- 星芒：当场点亮并写满功率 ----
    // ⚠️ 只置 bornAt 而等下一帧 update 写 visible 时，两帧间隔 > 45ms（低帧率/
    // 后台标签页）火光已过期 ⇒ **一帧也不上屏**，而火星全对（静默失效，本仓已记）。
    const slot = this.flashSlots[this._flashCursor];
    this._flashCursor = (this._flashCursor + 1) % FX.flashCapacity;
    slot.bornAt = t;
    slot.active = true;
    slot.group.position.set(anchor[0], anchor[1], anchor[2]);
    slot.group.rotation.z = r() * Math.PI * 2;
    slot.group.scale.setScalar(FX.flashScaleMin + r() * FX.flashScaleRange);
    slot.uniforms.uSeed.value = r();
    slot.uniforms.uPower.value = FX.flashGain;
    slot.group.visible = true;

    // ---- 火星：写出生属性（后续由 update 逐帧推进）----
    const seeds = gunMuzzleSparkSeeds(worldMuzzle, forward, r);
    const g = this.sparkGeo;
    const pos = g.getAttribute('aPos');
    const vel = g.getAttribute('aVel');
    const col = g.getAttribute('aCol');
    for (const s of seeds) {
      const i = this._sparkCursor;
      this._sparkCursor = (i + 1) % FX.capacity;
      const p = this._sparks[i];
      if (p.life <= 0) this._sparkActive++;
      p.x = s.pos[0]; p.y = s.pos[1]; p.z = s.pos[2];
      p.vx = s.vel[0]; p.vy = s.vel[1]; p.vz = s.vel[2];
      p.life = s.life; p.age = 0; p.w = s.width;
      pos.setXYZW(i, p.x, p.y, p.z, p.w);
      vel.setXYZW(i, p.vx, p.vy, p.vz, 1);
      col.setXYZ(i, s.color[0], s.color[1], s.color[2]);
    }
    if (seeds.length > 0) {
      pos.needsUpdate = true; vel.needsUpdate = true; col.needsUpdate = true;
      this.sparkMesh.visible = true;
    }
  }

  /**
   * 每帧推进：火光按剩余寿命线性淡出、火星积分 + 淡出。
   * @param {number} nowMs `performance.now()` 基准
   * @param {number} dt 秒（**realDt** —— 视觉计时不该被 hitstop 拉长）
   */
  update(nowMs, dt) {
    this._nowMs = Number.isFinite(nowMs) ? nowMs : this._nowMs;
    for (const slot of this.flashSlots) {
      if (!slot.active) continue;
      const age = (this._nowMs - slot.bornAt) / 1000;
      if (age >= FX.flashLife) {
        slot.active = false;
        slot.uniforms.uPower.value = 0;
        slot.group.visible = false;
        continue;
      }
      slot.uniforms.uPower.value = Math.max(0, 1 - age / FX.flashLife) * FX.flashGain;
    }
    if (dt > 0) this._updateSparks(dt);
  }

  /** 火星：重力 + 阻力 + 位移 + 淡出（demo updateSparks 的观感，积分走共用纯函数） */
  _updateSparks(dt) {
    if (this._sparkActive === 0) {
      if (this.sparkMesh.visible) this.sparkMesh.visible = false;
      return;
    }
    const g = this.sparkGeo;
    const pos = g.getAttribute('aPos');
    const vel = g.getAttribute('aVel');
    let active = 0;
    for (let i = 0; i < FX.capacity; i++) {
      const p = this._sparks[i];
      if (p.life <= 0) continue;
      gunMuzzleSparkAdvance(p, dt);
      if (p.age >= p.life) {
        p.life = 0;
        pos.setW(i, 0);
        vel.setW(i, 0);
        continue;
      }
      // demo `sparkAlpha = life/maxLife`（线性淡出）
      const fade = 1 - p.age / p.life;
      pos.setXYZW(i, p.x, p.y, p.z, p.w);
      vel.setXYZW(i, p.vx, p.vy, p.vz, fade);
      active++;
    }
    pos.needsUpdate = true; vel.needsUpdate = true;
    this._sparkActive = active;
    this.sparkMesh.visible = active > 0;
  }

  /**
   * 清空两个池（切枪）。
   *
   * ⚠️⚠️ **必须同时归零计数与 GPU 属性**（本仓已记的静默失效）：只置 `life=0`
   * 时 `counts` 仍报旧值，且下一帧 `_updateSparks` 因 `active===0` 早退而不再写零
   * ⇒ 火星冻在最后一帧的位置上永久可见。
   */
  clear() {
    const g = this.sparkGeo;
    const pos = g.getAttribute('aPos');
    const vel = g.getAttribute('aVel');
    for (let i = 0; i < FX.capacity; i++) {
      this._sparks[i].life = 0;
      pos.setW(i, 0);
      vel.setW(i, 0);
    }
    pos.needsUpdate = true; vel.needsUpdate = true;
    this._sparkActive = 0;
    this._sparkCursor = 0;
    for (const slot of this.flashSlots) {
      slot.active = false;
      slot.bornAt = -1e9;
      slot.uniforms.uPower.value = 0;
      slot.group.visible = false;
    }
    this._flashCursor = 0;
    this.sparkMesh.visible = false;
  }

  /** 从 scene 与 camera 两侧摘除并释放全部 GPU 资源。 */
  dispose() {
    this.scene.remove(this.sparkMesh);
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    for (const slot of this.flashSlots) {
      this.camera.remove(slot.group);
      for (const geo of slot.geometries) geo.dispose();
      slot.material.dispose();
    }
    this.flashSlots.length = 0;
  }
}