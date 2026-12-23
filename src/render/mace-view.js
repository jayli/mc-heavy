// src/render/mace-view.js — 战锤第一人称视图模型（2026-12-22，仿 `pickaxe-view.js`）
//
// ## 上游出处与手法
// 原版 Minecraft 手持物：16×16 贴图按**不透明像素**挤出 1 像素厚（`extrudeItemPixels`），
// 握在手臂手端，随手臂的姿态链一起挥动 / 步态晃动。战锤（mace，1.21.1+）的源贴图
// `assets/models/weapons/mace/mace.png` 与镐子同口径：源素材原样入库（无烘焙、无指纹）。
//
// ## 与 `PickaxeView` 的四条一致
//   ① **姿态链**：复用 `armPoseMatrix(swing, equip, out)`（不新标定一套）；
//   ② **步态**：同一组 `VIEW_ARM.bobX/bobY/bobRoll`，由装配层从 `ViewBob` 喂入；
//   ③ **视图缩放**：`VIEW_ARM.viewScale`（0.35）在相机空间最外层，与 position 同乘；
//   ④ **unlit**：`MeshBasicMaterial`（同手臂），颜色全部来自贴图。
//
// ## 三条与镐子的差异
//   ① **挥砸时长 = `MACE_SWING_SECONDS`（0.42s）**：镐子是工具（0.1s 手臂挥动），
//      战锤是重武器 ⇒ 同一套 `armPoseMatrix` 曲线按 0.42s 拉伸播放，读作「重砸」；
//      与 catalog 的 `cooldown` 同源（红线 1：动画时长与冷却是同一件事）；
//   ② **抬升/下沉量与镐子同档，但理由是实测的**：`MACE_LIFT = 0.7` / `MACE_SINK = -0.13`
//      是 2026-12-22 离线扫描标定的（`lift=0` 会越过近平面，镐子那两项用户手调值恰好同档）；
//      两者各自独立常量，不互相 import（将来任一方拨动不牵连另一方）；
//   ③ **无 `melee` 的 ViewWeapon 路径**：`Player.selectWeapon()` 的 `isMace` 分支
//      让它走本类而不是 `view-weapon.js`（`WEAPON_ASSET_URLS` 无 mace）。
//
// ## 几何与握点（实测，勿凭手感改）
//   · 贴图实测 **99 个不透明像素**、bbox `x[0,15] y[0,15]`（满幅）；
//   · 形态是 **45° 对角线**（柄末端在左下 `(0,15)`，锤头在右上），与镐子同型
//     ⇒ 同样需要绕握点的局部修正 `_hold`（见下）。整体 PCA 实测 -45.0°；
//   · 握点像素 = 最左列的最下不透明像素 **`(0, 15)`**；
//   · 长轴上端像素 = **`(14, 1)`**（与握点恰好差 `(14, -14)`，45° 对角）；
//   · 像素 → 格：`PIXEL_SCALE = 16`（**与 `createArmGeometry` 的 `S = 16` 同口径**）。
//
// ## 姿态修正（`_hold`）
// ☠️ **根因与镐子完全相同**（`pickaxe-view.js` 文件头已记）：贴图把工具画在 **45° 对角线**上，
// 而 `armPoseMatrix` 假设「局部 +y = 工具延伸方向」⇒ 不修正时工具长轴在相机空间是
// **(0.025, -0.100, -0.995)**（几乎纯朝前，「瞄向前方」）。
// **修法**：在姿态层叠一个**绕握点**的局部修正 `_hold`（右乘进链尾，
// `M ← armPoseMatrix · hold`）⇒ 工具刚性挂在手臂上，挥动 / 步态 / 收起全部自动继承。
// ⚠️ **几何层不动**（UV / 像素 / 局部 bbox 逐字不变）—— 朝向是姿态层的事。
// ⚠️ **修正量从目标反解、不写死四元数**：`_hold` 在模块加载时由「静止姿态下长轴 /
// 宽面法线在相机空间的当前值」与「目标值」算出 ⇒ 将来改了 `ARM_POSE`，战锤**仍然朝上**。
//
// ## 目标基（静止姿态，相机空间）
//   · 长轴 `(0.13053, 0.99144, 0)` —— 沿用镐子标定的「基本朝上、右倾 7.5°」（用户 2026-12-10
//     对镐子的参考图实测值）；
//   · 宽面法线 = 绕相机 y 轴偏航 30°（朝玩家偏左，照镐子的 `HOLD_YAW_DEG = 30`）；
//   · 整体再绕竖直轴（相机 +Y，过握点）顺时针 30°（照镐子 `HOLD_SPIN_DEG = 30`）。
// ⚠️ 这组目标是**镐子的实测标定值**，战锤还没有用户实玩调过的专属档位 —— 改这里前先看
// `test-view-bob.js` 的 `mace-view` 朝向判据（长轴 y>0.9、|z|<0.3、x∈(0,0.35)）。

import * as THREE from 'three';
import { VIEW_ARM, armPoseMatrix } from './view-arm.js';
import { extrudeItemPixels } from './pickaxe-geometry.js';
import { resourceUrl } from '../core/resource-url.js';
import { MACE_SWING_SECONDS } from '../player/weapons/weapon-catalog.js';

/** 握点（贴图像素坐标）—— 最左列的最下不透明像素（实测 `(0, 15)`）。 */
const GRIP_PIXEL = Object.freeze([0, 15]);

/** 长轴上端像素（贴图坐标）—— 与握点差 `(14, -14)`（45° 对角，PCA 实测 -45.0°）。 */
const AXIS_TOP_PIXEL = Object.freeze([14, 1]);

/** 像素 → 格（**与 `createArmGeometry` 的 `S = 16` 同口径**，`view-arm.js`）。 */
const PIXEL_SCALE = 16;

/**
 * 战锤沿局部 +y 的抬高量（**格**，2026-12-22 离线扫描标定）。
 *
 * ☠️ **不得为 0**（实测）：战锤贴图斜对角长度 21.2px（镐子 15.6px），`lift=0` 时
 * 几何最近端越过相机近平面（zmax **+0.0345 > −0.1**，62 个顶点在近平面后）
 * 且 NDC x 炸到 **[0.35, 2.46]**（锤头甩到屏幕外）。档位扫描（fov 73 / 1280×720）：
 *
 * | lift | 静止 NDC y | 视锥内 |
 * |---|---|---|
 * | 0.5 | [−1.34, 0.88] | 996/1096 |
 * | 0.6 | [−1.13, 0.95] | 1060/1096 |
 * | **0.7（采用）** | **[−1.15, 0.53]** | **1040/1096** |
 * | 0.8 | [−1.01, 0.56] | 1093/1096 |
 *
 * 取与镐子同档 **0.7**：锤头带出屏幕上方，视锥内 1040/1096，
 * 全挥周期无顶点近平面（最坏 z −0.261）。
 */
const MACE_LIFT = 0.7;

/**
 * 战锤沿相机空间的纯竖直下移量（**格**，2026-12-22 离线标定）。
 *
 * 与镐子同档 **−0.13**：锤柄末端 NDC y **−1.15**（与镐子 −1.15 一致）——
 * 柄端掉出屏幕下沿（故意，用户在镐子上裁定的形态），举锤时锤头从屏下打入视野。
 */
const MACE_SINK = -0.13;

/** 握点（局部几何坐标）：与 `_buildGeometry` 的归一化口径逐位一致。 */
const GRIP_LOCAL = Object.freeze([0, VIEW_ARM.cube.y / PIXEL_SCALE + MACE_LIFT, 0]);

/** 战锤 id（与 catalog 的 `WEAPON_IDS.MACE` 同值；视图层只判一个字符串）。 */
const MACE_ID = 'mace';

/**
 * 工具长轴（**局部空间**单位向量）：握点像素 → 长轴上端像素。
 *
 * ☠️ **不是 `(0,1,0)`**：贴图把战锤画在 45° 对角线上，而 `_buildGeometry` 翻了 y
 * （图像 y 向下 ⇒ 几何 y 向上），故两分量同号 ⇒ `(1,1,0)/√2`。
 */
const TOOL_AXIS_LOCAL = new THREE.Vector3(
  (AXIS_TOP_PIXEL[0] - GRIP_PIXEL[0]) / PIXEL_SCALE,
  (GRIP_PIXEL[1] - AXIS_TOP_PIXEL[1]) / PIXEL_SCALE,
  0,
).normalize();

/** 宽面法线（局部 +z，挤出厚度的正向）。 */
const TOOL_NORMAL_LOCAL = new THREE.Vector3(0, 0, 1);

/** 静止姿态下工具长轴在**相机空间**的目标方向（照镐子标定：基本朝上、右倾 7.5°）。 */
const HOLD_AXIS_CAMERA = new THREE.Vector3(0.13053, 0.99144, 0).normalize();

/** 静止姿态下宽面法线在相机空间的目标方向：绕相机 y 轴偏航（朝玩家偏左）。 */
const HOLD_YAW_DEG = 30;
const HOLD_NORMAL_CAMERA = new THREE.Vector3(
  -Math.sin((HOLD_YAW_DEG * Math.PI) / 180), 0, Math.cos((HOLD_YAW_DEG * Math.PI) / 180),
).normalize();

/** 握持姿态绕**竖直轴**（相机 +Y，过握点）的自转角（度，照镐子 `HOLD_SPIN_DEG = 30`）。 */
const HOLD_SPIN_DEG = 30;

/** 由「长轴 a + 法线 n」张成的正交基（列向量依次为 a / n⊥ / a×n⊥）。 */
function frameOf(a, n) {
  const b = new THREE.Vector3().crossVectors(a, n).normalize();
  const n2 = new THREE.Vector3().crossVectors(b, a).normalize();
  return new THREE.Matrix4().makeBasis(a.clone().normalize(), n2, b);
}

/**
 * 绕握点的局部修正矩阵（模块加载时算一次）。
 *
 * 推导：设 `q0` = 静止姿态的链旋转（局部 → 相机），则相机空间里把
 * 「当前长轴/法线」转到「目标长轴/法线」的旋转是 `Rcam = F(目标) · F(当前)ᵀ`，
 * 换回局部空间即 `q0⁻¹ · Rcam · q0`（右乘进链尾）。
 */
const _hold = (() => {
  const rest = armPoseMatrix(1, 0, new THREE.Matrix4());
  const q0 = new THREE.Quaternion().setFromRotationMatrix(rest);
  const curAxis = TOOL_AXIS_LOCAL.clone().applyQuaternion(q0);
  const curNormal = TOOL_NORMAL_LOCAL.clone().applyQuaternion(q0);
  const spin = new THREE.Matrix4().makeRotationY((-HOLD_SPIN_DEG * Math.PI) / 180);
  const rCam = spin
    .multiply(frameOf(HOLD_AXIS_CAMERA, HOLD_NORMAL_CAMERA))
    .multiply(frameOf(curAxis, curNormal).transpose());
  const qLocal = q0.clone().invert()
    .multiply(new THREE.Quaternion().setFromRotationMatrix(rCam))
    .multiply(q0);
  const [gx, gy, gz] = GRIP_LOCAL;
  return new THREE.Matrix4().makeTranslation(gx, gy, gz)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(qLocal))
    .multiply(new THREE.Matrix4().makeTranslation(-gx, -gy, -gz));
})();

/** 模块级临时对象（每帧零分配，同 `ViewArm` / `PickaxeView`）。 */
const _m = new THREE.Matrix4();
const _tmp = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();

/** 挥砸动画时长（秒）—— 唯一权威在 catalog（红线 1）。 */
const SWING_DURATION = MACE_SWING_SECONDS;

export class MaceView {
  /**
   * @param {{camera: import('three').PerspectiveCamera,
   *          texture?: import('three').Texture|null,
   *          pixels?: {width:number, height:number, data:Uint8Array|Uint8ClampedArray}|null}} deps
   *   `pixels` 可注入（单测免 fetch）。**`null` 也必须建出 `this.mesh`**（空几何）——
   *   否则「构造期无像素 ⇒ 无 mesh」会让单测 TypeError，且装配层 `load()` 之前
   *   切到战锤档会抛错而不是显示一个空网格。
   */
  constructor({ camera, texture = null, pixels = null }) {
    this.camera = camera;
    this.texture = texture;
    /** 挤出几何的原始数据（`load()` 之后重建） */
    this._pixels = pixels;
    /** 归一化前的缩放（恒 1 —— 像素 → 格已在 `_buildGeometry` 用 `S = 16` 完成） */
    this.baseScale = 1;
    this._buildGeometry(pixels);

    this.material = new THREE.MeshBasicMaterial({
      map: texture,
      color: 0xffffff,
      // ☠️ **alphaTest 是载荷性的**（同手臂/镐子）：MeshBasicMaterial 默认 transparent=false
      // ⇒ alpha 被忽略，透明像素会写成黑色实心。
      alphaTest: 0.5,
      // 挤出面无背面保证 ⇒ 双面（同镐子）
      side: THREE.DoubleSide,
      toneMapped: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'view-mace';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    camera.add(this.mesh);

    /** 举起进度（0 = 完全收起，1 = 就位） */
    this.drawProgress = 0;
    /** 当前选中的武器 id */
    this.selectedId = null;
    /** 挥砸已过时间（秒）；>= SWING_DURATION 即结束 */
    this.swingElapsed = SWING_DURATION;
    /** 当前挥砸进度的稳定快照（0..1，1 表示未在挥动） */
    this.swingProgress = 1;
    this._bobPhase = 0;
    this._bobAmp = 0;
    this._apply();
  }

  /**
   * 建/重建几何。`pixels` 为 null 时建**空几何**（`extrudeItemPixels` 对 0×0 返回空数组）。
   * @param {{width:number, height:number, data:Uint8Array|Uint8ClampedArray}|null} pixels
   */
  _buildGeometry(pixels) {
    const src = pixels || { width: 0, height: 0, data: new Uint8Array(0) };
    const g = extrudeItemPixels(src);
    this.opaquePixels = g.opaquePixels;
    this.quadCount = g.quadCount;

    // 归一化：握点 → 手臂盒手端；像素 → 格（与手臂同口径 `S = 16`）。
    // ⚠️ 与镐子同一条：**不再用 `1/maxDim` 做缩放**（`baseScale` 恒 1，保留字段供单测钉关系）。
    this.baseScale = 1;
    const gripX = GRIP_PIXEL[0] + 0.5;
    const gripY = GRIP_PIXEL[1] + 0.5;
    const handY = VIEW_ARM.cube.y;
    const S = PIXEL_SCALE;
    // ☠️ **必须翻 y**（同镐子的用户实玩缺陷根因）：挤出几何的 y 与图像 y 同向，
    // 而 `GRIP_PIXEL` 是最下 ⇒ 不翻的话整把锤子朝 −y 伸出屏幕外。
    const position = new Float32Array(g.position.length);
    for (let i = 0; i < g.position.length; i += 3) {
      position[i] = (g.position[i] - gripX) / S;
      position[i + 1] = (-(g.position[i + 1] - gripY) + handY) / S + MACE_LIFT;
      position[i + 2] = g.position[i + 2] / S;
    }
    const uv = new Float32Array(g.uv);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(g.normal), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(g.index), 1));
    // 翻 y 后法线的 y 分量也要翻（否则背面剔除 / 光照会反）
    const nrm = geometry.getAttribute('normal');
    for (let i = 0; i < nrm.count; i++) nrm.setY(i, -nrm.getY(i));
    nrm.needsUpdate = true;
    this.geometry = geometry;
    if (this.mesh) this.mesh.geometry = geometry;
  }

  /**
   * 加载贴图并建几何（异步；装配层调）。失败不抛（调用方 `.catch` 记诊断）。
   * ⚠️ **像素必须走 `createImageBitmap` + canvas**（浏览器侧唯一读法）。
   */
  async load() {
    const url = resourceUrl('assets/models/weapons/mace/mace.png');
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob);
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    this._pixels = { width: bmp.width, height: bmp.height, data: img.data };
    this._buildGeometry(this._pixels);

    if (!this.texture) {
      const tex = await new THREE.TextureLoader().loadAsync(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      this.texture = tex;
      this.material.map = tex;
      this.material.needsUpdate = true;
    }
    this.loaded = true;
    return this;
  }

  /**
   * 切换显示（由武器选择驱动）。`'mace'` 时显示 + 重播「举起」，其余隐藏。
   * @param {string} id
   */
  setWeapon(id) {
    const wasMace = this.selectedId === MACE_ID;
    this.selectedId = id;
    const isMace = id === MACE_ID;
    this.mesh.visible = isMace;
    if (isMace && !wasMace) this.drawProgress = 0;
    this._apply();
  }

  /** 触发一次挥砸（左键近战命中 / 挥空时调用）。重复触发时从 0 重播。 */
  swing() {
    this.swingElapsed = 0;
    this.swingProgress = 0;
  }

  /**
   * 每渲染帧推进（同 `ViewArm.update` 签名与语义）。
   * @param {number} dt 秒
   * @param {{bobPhase?: number, bobAmp?: number}} [state]
   */
  update(dt, state = {}) {
    if (this.drawProgress < 1) {
      this.drawProgress = Math.min(1, this.drawProgress + dt * VIEW_ARM.drawSpeed);
    }
    if (this.swingElapsed < SWING_DURATION) {
      this.swingElapsed = Math.min(SWING_DURATION, this.swingElapsed + dt);
      this.swingProgress = this.swingElapsed / SWING_DURATION;
    } else {
      this.swingProgress = 1;
    }
    this._bobPhase = Number.isFinite(state.bobPhase) ? state.bobPhase : 0;
    this._bobAmp = Number.isFinite(state.bobAmp) ? state.bobAmp : 0;
    this._apply();
  }

  /** 把当前状态写进 mesh。纯派生，无副作用，每帧零分配（同 `ViewArm._apply`）。 */
  _apply() {
    const equip = Math.pow(1 - this.drawProgress, 2);
    armPoseMatrix(this.swingProgress, equip, _m);
    // ☠️ **朝向修正（2026-12-22）**：贴图把战锤画在 45° 对角线上，而手臂链假设
    // 「局部 +y = 延伸方向」⇒ 不修正时工具长轴在相机空间是 (0.025, -0.100, -0.995)（纯朝前）。
    // 右乘绕握点的局部修正 ⇒ 刚性挂在手臂上，挥动 / 步态 / 收起全部继承。
    // ⚠️ **必须在 bob 之前**（bob 是相机空间最外层）。
    _m.multiply(_hold);
    const amp = this._bobAmp;
    if (amp !== 0) {
      const ph = this._bobPhase;
      _tmp.makeTranslation(
        Math.cos(ph) * VIEW_ARM.bobX * amp,
        -Math.abs(Math.sin(ph)) * VIEW_ARM.bobY * amp,
        0,
      );
      _m.premultiply(_tmp);
      _tmp.makeRotationZ(Math.sin(ph) * VIEW_ARM.bobRoll * amp);
      _m.premultiply(_tmp);
    }
    // 视图缩放（同手臂 v3.60）：相机空间最外层均匀缩放，position 与 scale 同乘 s。
    // ⚠️ **scale 取常量而不取 `decompose` 的 `_scale`**（同 `pickaxe-view.js` 的理由：
    // decompose 的列向量长度有 1 ULP 误差）。
    const s = VIEW_ARM.viewScale * this.baseScale;
    _m.decompose(_pos, _quat, _scale);
    this.mesh.position.copy(_pos).multiplyScalar(VIEW_ARM.viewScale);
    // 屏幕落位（同镐子 `PICKAXE_SINK` 口径）：纯相机空间竖直下移，叠在视图缩放之后。
    this.mesh.position.y += MACE_SINK;
    this.mesh.quaternion.copy(_quat);
    this.mesh.scale.setScalar(s);
  }

  /** 只读状态（测试 / 调试用）。 */
  get state() {
    return {
      selectedId: this.selectedId,
      visible: this.mesh.visible,
      swingProgress: this.swingProgress,
      bobPhase: this._bobPhase,
      bobAmp: this._bobAmp,
      loaded: !!this.loaded,
    };
  }

  /** 从相机移除并释放几何/材质（`Player.dispose` 调用）。 */
  dispose() {
    this.camera.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}
