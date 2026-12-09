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

    // 归一化：握点 → 手臂盒手端；整体按 1/maxDim 缩放
    const spanX = g.bbox.max[0] - g.bbox.min[0];
    const spanY = g.bbox.max[1] - g.bbox.min[1];
    const spanZ = g.bbox.max[2] - g.bbox.min[2];
    const maxDim = Math.max(spanX, spanY, spanZ);
    // ☠️ 除零防御（`pixels: null` ⇒ maxDim = 0）
    this.baseScale = maxDim > 0 ? 1 / maxDim : 1;

    // 握点在**几何坐标**里的位置：像素 (gx, gy) 的盒占 x∈[gx, gx+1] / y∈[gy, gy+1]，
    // 握点取该像素的中心。
    const gripX = GRIP_PIXEL[0] + 0.5;
    const gripY = GRIP_PIXEL[1] + 0.5;
    // 手臂盒手端（`ARM_CUBE.y` = 盒的 y 下界，像素单位）
    const handY = VIEW_ARM.cube.y;

    const position = new Float32Array(g.position.length);
    for (let i = 0; i < g.position.length; i += 3) {
      position[i] = g.position[i] - gripX;
      // 几何 y 与像素 y 同向（挤出不翻 y；贴图翻转只在 UV 层）
      position[i + 1] = g.position[i + 1] - gripY + handY;
      position[i + 2] = g.position[i + 2];
    }
    const uv = new Float32Array(g.uv);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(g.normal), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(g.index), 1));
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
