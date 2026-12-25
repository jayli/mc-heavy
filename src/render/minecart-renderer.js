// src/render/minecart-renderer.js — 原版造型矿车渲染（1 个 InstancedMesh）
//
// **造型来源 = 原版 `MinecartEntityModel`（1.21.x）+ `AbstractMinecartEntityRenderer`**
// （不是 mc-lite 的倒梯形纸片车斗 + 4 个圆柱轮；原版模型本身没有车轮部件，`minecart.png`
// 里也完全没有车轮像素）。
// - 5 个厚 2px 的方盒：1 底板 `uv(0,10)` 20×16×2 + 4 壁 `uv(0,0)` 16×8×2；
// - 合并成**一个** BufferGeometry（5 盒 × 24 顶点 = 120 顶点 / 180 索引 / 60 三角），
//   单个材质（原版 64×32 贴图，UV 取图集子矩形）⇒ **1 个 InstancedMesh、每车 1 实例、
//   有车时 1 个 draw call**（旧实现是 2 个 InstancedMesh、每车 5 实例、2 个 draw call）；
// - 零实例时 `visible = false`（M6 铁律：空闲池恒增 draw call）。
// - 材质 unlit（`MeshBasicMaterial`）+ `alphaTest: 0.5`（对应原版 `entityCutoutNoCull` 的
//   alpha 裁剪；墙底面 UV 区在贴图里 alpha=0，不裁会露出透明底的背面）+ `FrontSide`
//   （5 盒闭合且外法线朝外，内壁本身是盒的真实面，无需 DoubleSide）。

import * as THREE from 'three';
import { MINECART, MINECART_TYPE, rotationAngleOf } from '../entities/minecarts/minecart-config.js';
import { resourceUrl } from '../core/resource-url.js';

// 复用的临时对象（避免每帧分配 —— 30 车 × 60fps）
const _dummy = new THREE.Object3D();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * 一个部件的 Java 局部 → 车格局部（原点在占据格底面中心）的 4×4 矩阵。
 * 照 `ModelPart.applyTransform`（`translate(origin/16)` × `Rz·Ry·Rx`）× 顶点 1/16
 * × `AbstractMinecartEntityRenderer` 的 `translate(0, 0.375, 0)` × `scale(-1, -1, 1)`。
 * @param {{origin: number[], rotation: number[]}} part
 */
function partMatrix(part) {
  const [ox, oy, oz] = part.origin;
  const [pitch, yaw, roll] = part.rotation;
  const m = new THREE.Matrix4().makeTranslation(
    0, MINECART.modelOriginY, 0,
  ).multiply(
    new THREE.Matrix4().makeScale(-1, -1, 1),
  ).multiply(
    new THREE.Matrix4().makeTranslation(ox / 16, oy / 16, oz / 16),
  ).multiply(
    new THREE.Matrix4().makeRotationZ(roll),
  ).multiply(
    new THREE.Matrix4().makeRotationY(yaw),
  ).multiply(
    new THREE.Matrix4().makeRotationX(pitch),
  ).multiply(
    new THREE.Matrix4().makeScale(1 / 16, 1 / 16, 1 / 16),
  );
  return m;
}

/**
 * 按 `ModelPart.Cuboid` 原公式构造 6 面的角点与 UV 像素矩形。
 * 面序固定 [DOWN, UP, WEST, NORTH, EAST, SOUTH]（对应 Java 局部方向名）。
 */
function cuboidFaces(part, tw, th) {
  const [u, v] = part.uv;
  const [x, y, z, sx, sy, sz] = part.box;
  const x2 = x + sx, y2 = y + sy, z2 = z + sz;
  const V = [
    [x, y, z], [x2, y, z], [x2, y2, z], [x, y2, z],
    [x, y, z2], [x2, y, z2], [x2, y2, z2], [x, y2, z2],
  ];
  const uW = u, uN = u + sz, uE = u + sz + sx, uE2 = u + 2 * sx + sz;
  const uS = uE + sz, uS2 = uE + sz + sx;
  const vT = v, vM = v + sz, vB = v + sz + sy;
  return [
    { idx: [5, 4, 0, 1], uv: [uN, vT, uE, vM] },   // DOWN（Java 局部）
    { idx: [2, 3, 7, 6], uv: [uE, vT, uE2, vM] },  // UP
    { idx: [0, 4, 7, 3], uv: [uW, vM, uN, vB] },   // WEST
    { idx: [1, 0, 3, 2], uv: [uN, vM, uE, vB] },   // NORTH
    { idx: [5, 1, 2, 6], uv: [uE, vM, uS, vB] },   // EAST
    { idx: [4, 5, 6, 7], uv: [uS, vM, uS2, vB] },  // SOUTH
  ].map((f) => {
    const [u1, v1, u2, v2] = f.uv;
    // Java `Quad`：v0=(u2,v1) v1=(u1,v1) v2=(u1,v2) v3=(u2,v2)；three `flipY=true` ⇒ v = 1 − v_px/th
    const px = [[u2, v1], [u1, v1], [u1, v2], [u2, v2]];
    return {
      verts: f.idx.map((i) => V[i]),
      uvs: px.map(([ux, vy]) => [ux / tw, 1 - vy / th]),
    };
  });
}

/**
 * 原版矿车合并几何：5 盒 = 120 顶点、180 索引（每面 4 独立顶点保证 UV 缝正确）。
 * **原点在车格底面中心**（x,z ∈ ±0.5/±0.625，y ∈ [0.0625, 0.6875]），`sync` 只需平移 `(x+0.5, y, z+0.5)`。
 * 每面顶点序按实际变换后三角形叉积校准为 CCW（`FrontSide` 外表面可见的前提）。
 */
export function createBodyGeometry() {
  const tw = MINECART.textureWidth;
  const th = MINECART.textureHeight;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (const part of MINECART.modelParts) {
    const M = partMatrix(part);
    const faceDefs = cuboidFaces(part, tw, th);
    // Java `direction` 法线（Cuboid 六面同序）
    const dirs = [[0, -1, 0], [0, 1, 0], [-1, 0, 0], [0, 0, -1], [1, 0, 0], [0, 0, 1]];
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(M);
    faceDefs.forEach((f, fi) => {
      const pts = f.verts.map(([vx, vy, vz]) =>
        new THREE.Vector3(vx, vy, vz).applyMatrix4(M));
      const n = new THREE.Vector3(...dirs[fi]).applyMatrix3(normalMatrix).normalize();
      const c = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0]));
      // 防御：若叉积与期望外法线反向（变换手性改变时），翻转顶点序同时交换对应 UV
      let order = [0, 1, 2, 3];
      if (c.dot(n) < 0) order = [0, 3, 2, 1];
      const base = positions.length / 3;
      for (const i of order) {
        positions.push(pts[i].x, pts[i].y, pts[i].z);
        uvs.push(f.uvs[i][0], f.uvs[i][1]);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 加载原版矿车贴图（64×32）。`flipY` 保持默认 `true`（UV 已按 `1 − v_px/32` 换算）。
 * `NearestFilter` 无 mipmap（64×32 小图防 mip 跨块串色，与丧尸/守卫皮肤同口径）。
 * @param {string} [url] 可注入覆盖（测试用）
 * @returns {Promise<THREE.Texture>}
 */
export async function loadMinecartTexture(url = resourceUrl(MINECART.texturePath)) {
  const tex = await new THREE.TextureLoader().loadAsync(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export class MinecartRenderer {
  /**
   * @param {{scene: THREE.Scene, maxActive?: number, texture?: THREE.Texture|null}} deps
   *        `maxActive` 缺省 = `MINECART.maxMinecarts`（**必须从 config 派生**，红线 1）；
   *        `texture` 可注入预加载贴图（装配层 `await loadMinecartTexture()` 传入）。
   */
  constructor({ scene, maxActive = MINECART.maxMinecarts, texture = null }) {
    this.scene = scene;
    this.maxActive = maxActive;
    this._texture = texture;
    this._bodyGeometry = createBodyGeometry();
    // ⚠️ **材质用 `MeshBasicMaterial`（unlit）**：本仓全场景 unlit 设计（实体不跟 PBR 灯光漂）。
    // 贴图加载失败（texture=null）时退回原版金属灰纯色，游戏照常可玩。
    this._bodyMaterial = new THREE.MeshBasicMaterial({
      color: this._texture ? 0xffffff : 0x9aa0a6,
      map: this._texture,
      alphaTest: this._texture ? 0.5 : 0,
      side: THREE.FrontSide,
    });
    this.meshes = {
      body: this._createMesh(this._bodyGeometry, this._bodyMaterial, maxActive, 'minecart:body'),
    };
    /** @type {Map<string, number>} minecartId → slot（差集驱动，炮塔同手法） */
    this._slots = new Map();
    this._nextSlot = 0;
  }

  /** 设置已加载贴图（支持先建渲染器后异步灌入贴图）。 */
  setTexture(texture) {
    this._texture = texture;
    this._bodyMaterial.map = texture || null;
    this._bodyMaterial.color.set(texture ? 0xffffff : 0x9aa0a6);
    this._bodyMaterial.alphaTest = texture ? 0.5 : 0;
    this._bodyMaterial.needsUpdate = true;
  }

  _createMesh(geometry, material, count, name) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;                 // 受控标识：测试与调试据此定位节点
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;       // 实例池包围球按 slot 0 算 → 会被误剔除（炮塔同口径）
    mesh.visible = false;             // ⚠️ 无活跃矿车时不提交渲染
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, _zero);
    mesh.instanceMatrix.needsUpdate = true;
    this.scene.add(mesh);
    return mesh;
  }

  /** 只读 slot 数（测试钩子）。 */
  slotCount() { return this._slots.size; }

  /**
   * 发布 pose（只读 state → 实例矩阵）。**差集驱动 slot**：新 id 分配、消失 id 归还。
   * ⚠️ 渲染层不回写 state（M5 约束）。
   * @param {Iterable<import('../entities/entity-manager.js').Entity>} entities
   */
  sync(entities) {
    const live = new Set();
    for (const entity of entities) {
      if (entity.type !== MINECART_TYPE) continue;
      const id = entity.id;
      live.add(id);
      let slot = this._slots.get(id);
      if (slot === undefined) {
        slot = this._nextSlot;
        this._nextSlot = (this._nextSlot + 1) % this.maxActive;   // 池满覆盖最旧（纯视觉）
        this._slots.set(id, slot);
      }
      const [x, y, z] = entity.state.position;
      // ⚠️ **原点换算 +0.5**（块底角 → 块中心）；y 不额外偏移 —— 原版 0.375 平移与翻转已烘进几何
      const px = x + 0.5;
      const pz = z + 0.5;
      // 局部 +X 为车头方向：three 绕 +Y 旋转 θ 把 +X 送到 (cosθ, 0, −sinθ)，
      // 而 `directionOf` 的方向是 (cosφ, sinφ)（φ = orientation×π/2）⇒ 取 θ = −φ 使两者同向。
      const ry = -rotationAngleOf(entity.state.orientation);
      _dummy.position.set(px, y, pz);
      _dummy.rotation.set(0, ry, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      this.meshes.body.setMatrixAt(slot, _dummy.matrix);
    }
    // 归还消失 id 的 slot（清矩阵，不留残影）
    for (const [id, slot] of [...this._slots]) {
      if (live.has(id)) continue;
      this.meshes.body.setMatrixAt(slot, _zero);
      this._slots.delete(id);
    }
    this.meshes.body.instanceMatrix.needsUpdate = true;
    this.meshes.body.visible = this._slots.size > 0;
  }

  dispose() {
    this.scene.remove(this.meshes.body);
    this.meshes.body.dispose();
    this._bodyGeometry.dispose();
    this._bodyMaterial.dispose();
    if (this._texture) this._texture.dispose();
    this._slots.clear();
  }
}
