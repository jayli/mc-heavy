// src/render/projectile-renderer.js — M8：炮塔弹丸渲染（曳光式 billboard，用户 2026-12-15 升级）
//
// 旧实现是白色圆柱 InstancedMesh；现改为与卡宾枪曳光同风格的发光拖尾：
//   · InstancedBufferGeometry + 逐实例属性（aPos = 弹头 xyz + alive，aDir = 方向 + 尾长）
//   · TSL additive billboard：弹头亮、沿 −direction 拖出渐暗的尾巴，尾端略收窄
//   · 每个实例位置每帧由实体 state 同步 → 弹丸飞行时尾巴跟着走
//
// ⚠️ **不要改回 InstancedMesh**：instanceMatrix 会接管 modelViewMatrix，而本 shader
// 用 `vertexNode` 在**世界空间**摆 quad（与 carbine-fx 同口径）—— 混用会全部塌到原点。
// ⚠️ 无活跃弹丸时 `visible=false`（否则恒增 1 个 draw call —— M6 实测教训）。
// ⚠️ 差集驱动 slot（不显式记账）：命中 despawn / despawnColumn / dispose 三条回收路径
// 自动覆盖（与既有 ProjectileRenderer 同口径）。
import * as THREE from 'three';
import {
  Fn, float, vec2, vec3, vec4, attribute, varyingProperty,
  positionGeometry, cameraProjectionMatrix, modelViewMatrix, cameraPosition,
  abs, mix, max, oneMinus, normalize, length, cross, Discard,
} from 'three/tsl';
import { TURRET } from '../entities/turrets/turret-config.js';
import { TURRET_PROJECTILE_FX as FX } from './projectile-visual-config.js';

/** 单位 quad：四角 [x, y, z]，y=0 是尾端、y=1 是弹头端（与 carbine-fx-material 同口径） */
const QUAD_POS = Object.freeze([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]);
const QUAD_IDX = Object.freeze([0, 1, 2, 0, 2, 3]);

/**
 * 建弹丸实例几何。
 * 属性（+ position = 3 个 buffer，远低于 WebGPU 上限 8）：
 *   aPos  vec4：弹头世界坐标 xyz + alive（1 = 活，0 = 空闲 slot）
 *   aDir  vec4：归一化飞行方向 xyz + 尾巴长度（格）
 */
function createProjectileGeometry(capacity) {
  const cap = Math.max(1, Math.round(capacity));
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(QUAD_POS), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(QUAD_IDX), 1));
  for (const [name, size] of [['aPos', 4], ['aDir', 4]]) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, a);
  }
  g.instanceCount = cap;
  // 几何自身在单位 quad 内，实际由 shader 摆到几十格外 → 正常包围球会被误剔除
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return g;
}

/**
 * 弹丸材质（TSL additive billboard）。
 * 与卡宾枪曳光同一观感公式：横向羽化 `1−|x|`、纵向由尾(0.15)到头(1.0)渐亮；
 * 半宽 `max(width, dist × 0.0016)` 随距离放大。
 * ⚠️ 不做尾端收窄 —— 实测在 5~10 格距离下尾段半宽会降到 1px 以下，
 * 细段被光栅化判为无覆盖 ⇒ 尾巴整段“消失”，只剩枪口附近一小截。
 */
function createProjectileMaterial() {
  const vC = varyingProperty('vec2', 'vTurretProjC');
  const vertex = Fn(() => {
    const A = attribute('aPos', 'vec4');
    const D = attribute('aDir', 'vec4');
    const dir = D.xyz.div(max(length(D.xyz), float(1e-4)));
    const head = A.xyz;
    const tail = head.sub(dir.mul(D.w));
    const y = positionGeometry.y;
    const p = mix(tail, head, y);
    const toCam = cameraPosition.sub(p);
    const side = normalize(cross(dir, toCam).add(vec3(1e-5)));
    const w = max(float(FX.width), length(toCam).mul(float(FX.widthPerDistance))).mul(A.w);
    vC.assign(vec2(positionGeometry.x.mul(2), y));
    const wp = p.add(side.mul(positionGeometry.x.mul(2).mul(w)));
    return cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(wp, 1)));
  });
  const color = Fn(() => {
    const a = oneMinus(abs(vC.x)).mul(float(0.15).add(vC.y.mul(0.85)));
    Discard(a.lessThanEqual(0.004));
    return vec4(vec3(FX.color[0], FX.color[1], FX.color[2]).mul(a), 1);
  });
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  mat.transparent = true;
  mat.blending = THREE.AdditiveBlending;
  mat.depthWrite = false;
  mat.depthTest = true;
  mat.side = THREE.DoubleSide;
  mat.fog = false;
  mat.lights = false;
  mat.toneMapped = false;
  mat.castShadow = false;
  mat.receiveShadow = false;
  return mat;
}

export class ProjectileRenderer {
  /**
   * @param {{scene: THREE.Scene, maxActive?: number}} deps
   *        ⚠️ 缺省容量**从 `TURRET.projectilePoolSize` 派生**（不是硬编码）——
   *        单测不传 maxActive 时钉的是这个值（照 ZombieRenderer 从 ZOMBIE.maxActive 派生）。
   */
  constructor({ scene, maxActive = TURRET.projectilePoolSize }) {
    this.scene = scene;
    this.maxActive = maxActive;
    this.geometry = createProjectileGeometry(maxActive);
    this.material = createProjectileMaterial();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'projectile:pool';
    // 实例几何的实际位置由 shader 摆放 → 必须无条件提交（同曳光池）
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = FX.renderOrder;
    this.mesh.visible = false;              // ⚠️ 无活跃弹丸时不提交渲染
    this.scene.add(this.mesh);
    /** @type {Map<string, number>} entityId → slot（差集驱动，本层自己分配） */
    this._slots = new Map();
    this._nextSlot = 0;
    this._aPos = this.geometry.getAttribute('aPos');
    this._aDir = this.geometry.getAttribute('aDir');
  }

  /**
   * 与当前弹丸集合对齐：新实体分配 slot、已有实体更新弹头位置/方向、消失实体归还 slot。
   * @param {Iterable<{id: string, type: string, state: {position:number[], direction:number[]}}>} entities
   */
  sync(entities) {
    const live = new Set();
    for (const entity of entities) {
      if (entity.type !== 'projectile') continue;
      live.add(entity.id);
      let slot = this._slots.get(entity.id);
      if (slot === undefined) {
        slot = this._nextSlot;
        this._nextSlot = (this._nextSlot + 1) % this.maxActive;   // 池满覆盖最旧（纯视觉）
        this._slots.set(entity.id, slot);
      }
      const { position, direction } = entity.state;
      this._aPos.setXYZW(slot, position[0], position[1], position[2], 1);
      this._aDir.setXYZW(slot, direction[0], direction[1], direction[2], FX.trailLength);
    }
    // 归还消失实体的 slot（三条回收路径自动覆盖 —— 见文件头注释）
    for (const [id, slot] of [...this._slots]) {
      if (live.has(id)) continue;
      this._aPos.setXYZW(slot, 0, 0, 0, 0);   // alive=0 → 宽度 0 不可见
      this._aDir.setXYZW(slot, 0, 0, 0, 0);
      this._slots.delete(id);
    }
    this._aPos.needsUpdate = true;
    this._aDir.needsUpdate = true;
    this.mesh.visible = this._slots.size > 0;   // ⚠️ 无弹丸时不提交渲染
  }

  /** 只读 slot 数（测试钩子：验证三条回收路径都归还了 slot）。@returns {number} */
  slotCount() { return this._slots.size; }

  dispose() {
    this.scene.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this._slots.clear();
  }
}
