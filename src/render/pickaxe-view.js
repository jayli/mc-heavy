// src/render/pickaxe-view.js — 镐子第一人称视图模型（2026-12-09）
//
// ## 上游出处
// 原版 Minecraft 手持物：16×16 贴图按**不透明像素**挤出 1 像素厚（`extrudeItemPixels`），
// 握在手臂手端，随手臂的姿态链一起挥动 / 步态晃动。
//
// ## 与 `ViewArm` 的四条一致
//   ① **姿态链**：复用 `armPoseMatrix(swing, equip, out)`（不新标定一套）；
//   ② **步态**：同一组 `VIEW_ARM.bobX/bobY/bobRoll`，由装配层从 `ViewBob` 喂入；
//   ③ **视图缩放**：`VIEW_ARM.viewScale`（0.35）在相机空间最外层，与 position 同乘；
//   ④ **unlit**：`MeshBasicMaterial`（同手臂），颜色全部来自贴图。
//
// ## 两条差异
//   ① **几何来源**：`extrudeItemPixels`（不是 `createArmGeometry`）；
//   ② **`side: DoubleSide`**：挤出面无背面保证（正/背面显式生成，但侧面在凹形处
//      可能被相邻像素遮挡后露出内壁），单面剔除会穿帮。
//
// ## 网格归一化
//   · **握点** = 柄末端像素（实测：贴图最左列的最下不透明像素 `(2, 14)`），
//     平移到手臂盒手端（`ARM_CUBE` 的 y 下界 `cube.y`）；
//   · **缩放** `baseScale = 1 / maxDim`（maxDim = bbox 三轴最大跨度，像素单位）。
//   ☠️ **`1/maxDim` 必须显式施加** —— 漏算会得屏幕外的假坐标
//   （KV-9 与手枪枪口锚点已两次踩过同一坑）。

import * as THREE from 'three';
import { VIEW_ARM, armPoseMatrix } from './view-arm.js';
import { extrudeItemPixels } from './pickaxe-geometry.js';
import { resourceUrl } from '../core/resource-url.js';

/** 握点（贴图像素坐标）—— 柄末端：最左列的最下不透明像素（实测 `(2, 14)`）。 */
const GRIP_PIXEL = Object.freeze([2, 14]);

/**
 * 镐子沿局部 +y 的抬高量（**格**，用户 2026-12-10 裁定「裸露的部分太小了，再让镐子向上露出一些」）。
 *
 * ## 为什么需要它（实测标定，非凭感觉）
 * 握点对齐手臂手端后，镐头大部分落在屏幕下方外面 —— 探针实测五档（同一机位、抬空背景）：
 *
 * | lift | NDC y 范围 | 视锥内角点 | 观感（截图确认） |
 * |---|---|---|---|
 * | 0（初版） | [−3.314, **−0.961**] | 1/8 | 只露柄末端一小块、**镐头完全在屏幕外** |
 * | 0.15 | [−1.734, −0.373] | 4/8 | 露得更多但镐头仍不全 |
 * | 0.3 | [−1.364, −0.262] | 4/8 | 同上 |
 * | 0.45 | [−1.174, −0.168] | 5/8 | 接近 |
 * | **0.6（采用）** | [−1.012, **−0.087**] | **7/8** | **整把镐子（柄 + 镐头）完整可见** |
 *
 * ☠️ **这是观感参数，不是玩法参数**：改它不影响碰撞/交互，只影响露出多少。
 * 判据 23 的⑥钉住「NDC y 上界 > −0.2」—— 防止将来又被改回只露一角。
 */
const PICKAXE_LIFT = 0.6;

/** 模块级临时对象（每帧零分配，同 `ViewArm`）。 */
const _m = new THREE.Matrix4();
const _tmp = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();

export class PickaxeView {
  /**
   * @param {{camera: import('three').PerspectiveCamera,
   *          texture?: import('three').Texture|null,
   *          pixels?: {width:number, height:number, data:Uint8Array|Uint8ClampedArray}|null}} deps
   *   `pixels` 可注入（单测免 fetch）。**`null` 也必须建出 `this.mesh`**（空几何）——
   *   否则「构造期无像素 ⇒ 无 mesh」会让单测 TypeError，且装配层 `load()` 之前
   *   切到镐子档会抛错而不是显示一个空网格。
   */
  constructor({ camera, texture = null, pixels = null }) {
    this.camera = camera;
    this.texture = texture;
    /** 挤出几何的原始数据（`load()` 之后重建） */
    this._pixels = pixels;
    /** 归一化前的缩放（`1 / maxDim`）—— 单测读它钉「缩放只在姿态层」 */
    this.baseScale = 1;
    this._buildGeometry(pixels);

    this.material = new THREE.MeshBasicMaterial({
      map: texture,
      color: texture ? 0xffffff : 0xffffff,
      // ☠️ **alphaTest 是载荷性的**（同手臂）：MeshBasicMaterial 默认 transparent=false
      // ⇒ alpha 被忽略，透明像素会写成黑色实心。
      alphaTest: 0.5,
      // 挤出面无背面保证 ⇒ 双面（见文件头差异 ②）
      side: THREE.DoubleSide,
      toneMapped: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'view-pickaxe';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    camera.add(this.mesh);

    /** 举起进度（0 = 完全收起，1 = 就位） */
    this.drawProgress = 0;
    /** 当前选中的武器 id */
    this.selectedId = null;
    /** 挥动已过时间（秒）；>= swingDuration 即结束 */
    this.swingElapsed = VIEW_ARM.swingDuration;
    /** 当前挥动进度的稳定快照（0..1，1 表示未在挥动） */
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

    // 归一化：握点 → 手臂盒手端；像素 → 格（与手臂同口径）
    // ☠️ **不再用 `1/maxDim` 做缩放**（2026-12-09 用户实玩缺陷后改）：
    // 归一化已改在下面用 `S = 16` 完成（与 `createArmGeometry` 同口径），
    // 再叠 `1/maxDim` 会把镐子缩到 0.022（看不见）。
    // `baseScale` 保留字段（单测钉「缩放只在姿态层」的奇偶校验），恒为 1。
    this.baseScale = 1;

    // 握点在**几何坐标**里的位置：像素 (gx, gy) 的盒占 x∈[gx, gx+1] / y∈[gy, gy+1]，
    // 握点取该像素的中心。
    const gripX = GRIP_PIXEL[0] + 0.5;
    const gripY = GRIP_PIXEL[1] + 0.5;
    // 手臂盒手端（`ARM_CUBE.y` = 盒的 y 下界，像素单位）
    const handY = VIEW_ARM.cube.y;
    // 像素 → 格（**与 `createArmGeometry` 的 `S = 16` 同口径**，`view-arm.js:197`）。
    // ☠️ **漏这个除法 = 镐子比手臂大 28%**（用户实玩：画面里完全看不到）。
    const S = 16;
    // ☠️☠️ **必须翻 y**（用户 2026-12-09 实玩缺陷的根因）：
    // 挤出几何的 y 与图像 y **同向**（v 轴翻转只在 UV 层），
    // 而握点 `GRIP_PIXEL` 是图像最下（y 最大）⇒ 减去握点后整条镐子**朝 −y 伸**，
    // 手臂是**朝 +y**（局部 bbox y ∈ [−0.14, +0.64]）⇒ 镐子伸到屏幕下方外面
    // （实测 NDC y ∈ [−6.4, +9.2]，8 个角点 **0 个**在视锥内）。
    // 翻 y 后：柄末端在 y 最小处、镐头朝 +y，与手臂同向。
    const position = new Float32Array(g.position.length);
    for (let i = 0; i < g.position.length; i += 3) {
      position[i] = (g.position[i] - gripX) / S;
      // 抬高 `PICKAXE_LIFT` 格（用户 2026-12-10：露出太少）—— 判据 23⑥钉住
      position[i + 1] = (-(g.position[i + 1] - gripY) + handY) / S + PICKAXE_LIFT;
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
    const url = resourceUrl('assets/models/weapons/pickaxe/pickaxe.png');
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
   * 切换显示（由武器选择驱动）。`'pickaxe'` 时显示 + 重播「举起」，其余隐藏。
   * @param {string} id
   */
  setWeapon(id) {
    const wasPickaxe = this.selectedId === 'pickaxe';
    this.selectedId = id;
    const isPickaxe = id === 'pickaxe';
    this.mesh.visible = isPickaxe;
    if (isPickaxe && !wasPickaxe) this.drawProgress = 0;
    this._apply();
  }

  /** 触发一次挥动（挖块 / 放置成功时调用）。重复触发时从 0 重播。 */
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
    if (this.swingElapsed < VIEW_ARM.swingDuration) {
      this.swingElapsed = Math.min(VIEW_ARM.swingDuration, this.swingElapsed + dt);
      this.swingProgress = this.swingElapsed / VIEW_ARM.swingDuration;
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
    // 视图缩放（v3.60 同手臂）：相机空间最外层均匀缩放，position 与 scale 同乘 s。
    const s = VIEW_ARM.viewScale * this.baseScale;
    _m.decompose(_pos, _quat, _scale);
    this.mesh.position.copy(_pos).multiplyScalar(VIEW_ARM.viewScale);
    this.mesh.quaternion.copy(_quat);
    this.mesh.scale.copy(_scale).multiplyScalar(s);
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
