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
//
// ## 姿态修正（2026-12-10 用户实玩缺陷：「镐子的姿态是瞄向前方的」）
//
// ☠️☠️ **根因**：贴图把镐子画在 **45° 对角线**上（柄末端像素 `(2,14)` → 柄上端像素 `(13,3)`，
// PCA / 握点→镐头质心 / 柄拟合三口径实测均为 **45.00°**），而 `armPoseMatrix` 假设
// 「局部 +y = 工具延伸方向」。手臂链把局部 +x 映到相机 `(-0.333, -0.683, -0.650)`、
// 局部 +y 映到 `(0.369, 0.541, -0.756)` ⇒ 局部对角 (1,1,0) 的 **xy 分量抵消、只剩 z**
// ⇒ 工具长轴在相机空间是 **(0.025, -0.100, -0.995)** —— 几乎纯朝前。
//
// **修法**：在姿态层叠一个**绕握点**的局部修正 `_hold`（右乘进链尾，
// `M ← armPoseMatrix · hold`）⇒ 工具刚性挂在手臂上，挥动 / 步态 / 收起全部自动继承。
// ⚠️ **几何层不动**（UV / 像素 / 局部 bbox 逐字不变）—— 朝向是姿态层的事。
//
// ⚠️ **修正量从目标反解、不写死四元数**：`_hold` 在模块加载时由
// 「静止姿态下长轴 / 宽面法线在相机空间的当前值」与「目标值」算出
// ⇒ 将来改了 `ARM_POSE`，镐子**仍然朝上**（钉的是不变式，不是现象）。
//   · 长轴目标 `(0.13053, 0.99144, 0)` —— 参考图实测柄在屏幕上**右倾 7.5°**，
//     按握点透视位置二分反解出的相机空间方向（校验：投影回屏幕正好 7.500°）；
//   · 宽面法线目标 = 绕相机 y 轴偏航 30°（朝玩家偏左）—— 参考图里头部**右侧露出厚度面**。
//
// ## 握持姿态自转（2026-12-15 用户裁定：「垂直轴从上向下看（俯视视角），让镐子顺时针旋转 30 度」）
//
// 历史：2026-12-11 首次裁定 5° → 2026-12-15 15°（「效果不明显」）→ 30°。
// 口径：
//   · **竖直轴** = 相机 **+Y**（视图模型挂在 camera 下，屏幕的「上」就是相机 +Y）；
//   · **从上向下看** = 俯视 ⇒ **顺时针** = 方位角 `atan2(x, −z)` **增大**
//     （前 0° → 右 90° → 后 ±180° → 左 −90°）；
//   · **转轴过握点**（工具在手里原地转，握点相机空间位置逐位不变）。
//
// ☠️ **符号**：three 的 `makeRotationY(θ)` 是 `x' = x·cosθ + z·sinθ / z' = −x·sinθ + z·cosθ`，
// 即**右手系绕 +Y 正角 = 俯视逆时针** ⇒ 顺时针 30° = **θ = −30°**（改反了会把 7.5° 屏幕倾角转向玩家）。
//
// ⚠️ **不是「只把宽面 yaw 30° 改成 60°」**：长轴也必须跟着转（判据钉 `bearing(长轴) = 120°`，
// 只转宽面时它仍是 90° ⇒ 真红）。


import * as THREE from 'three';
import { VIEW_ARM, armPoseMatrix } from './view-arm.js';
import { extrudeItemPixels } from './pickaxe-geometry.js';
import { resourceUrl } from '../core/resource-url.js';

/** 握点（贴图像素坐标）—— 柄末端：最左列的最下不透明像素（实测 `(2, 14)`）。 */
const GRIP_PIXEL = Object.freeze([2, 14]);

/** 柄上端像素（贴图坐标）—— 与握点一起定出**工具长轴**（实测 `(13, 3)`，对角 45.00°）。 */
const AXIS_TOP_PIXEL = Object.freeze([13, 3]);

/** 像素 → 格（**与 `createArmGeometry` 的 `S = 16` 同口径**，`view-arm.js`）。 */
const PIXEL_SCALE = 16;

/**
 * 镐子沿局部 +y 的抬高量（**格**，用户 2026-12-10 裁定「裸露的部分太小了，再让镐子向上露出一些」）。
 *
 * ## 标定表（真实 832 顶点投影，fov 73 / 1280×720，**朝上姿态**下的实测值）
 *
 * | lift | 静止 NDC x 范围 | 视锥内顶点 | 全状态贴墙穿模 |
 * |---|---|---|---|
 * | 0.6 | [0.256, **1.047**] | 823/832（**镐头右尖出屏**） | 0.322 |
 * | **0.7（采用）** | [0.263, **0.988**] | **832/832** | 0.355 |
 * | 0.8 | [0.269, 0.939] | 832/832 | 0.388 |
 *
 * ☠️ **这是观感参数，不是玩法参数**：改它不影响碰撞/交互，只影响露出多少。
 * 判据 23 的⑥钉住「NDC y 上界 > −0.2」—— 防止将来又被改回只露一角。
 */
const PICKAXE_LIFT = 0.7;

/** 握点（局部几何坐标）：与 `_buildGeometry` 的归一化口径逐位一致。 */
const GRIP_LOCAL = Object.freeze([0, VIEW_ARM.cube.y / PIXEL_SCALE + PICKAXE_LIFT, 0]);

/**
 * 镐子沿**相机空间**的纯竖直下移量（**格**，用户 2026-12-10 裁定「镐子看上去在屏幕里是悬空的，
 * 请让镐子不要悬空，即向屏幕下方移动一些距离，让镐子的柄刚好在屏幕的下边缘」）。
 *
 * ## 档位历史（用户 2026-12-10 两轮）
 * ① 初版悬空 110.4 px（NDC y −0.6933）⇒ 用户要求「柄刚好在屏幕下边缘」⇒ `−0.085`（实测 −0.9998）。
 * ② **用户裁定**：「就要 −0.130，这是我精心调试好的最佳参数了」
 *    ⇒ 柄末端**故意低于屏幕下边缘**（实测 NDC y **−1.1621**，掉出 58.3 px）。
 *
 * ## 为什么不用 `PICKAXE_LIFT`（实测对比，不是推测）
 * 局部 +y 在相机空间是 `(0.369, 0.541, -0.756)` —— 沿它下移会**同时**改 x / y / z。
 * 要让最低点贴下边缘需 `LIFT` 0.7 → 0.479，代价是 NDC x 从 `[0.263, 0.988]` 变成
 * `[0.247, 1.134]` ⇒ **镐头右尖出屏**（视锥内 795/832）。用户只要「向下移」。
 *
 * ## 标定表（真实 832 顶点投影，fov 73 / 1280×720）
 *
 * | dy | 静止 NDC y 范围 | 距下沿 | 静止视锥内顶点 | NDC x（须不变） |
 * |---|---|---|---|---|
 * | 0（初版） | [**−0.6933**, 0.6336] | **110.4 px（悬空）** | 832/832 | [0.2631, 0.9880] |
 * | −0.085 | [−0.9998, 0.3272] | 0.07 px（贴边） | 832/832 | [0.2631, 0.9880] |
 * | **−0.130（用户裁定）** | [**−1.1621**, 0.1649] | **−58.3 px（柄末端出屏）** | 791/832 | [0.2631, 0.9880] |
 *
 * ⚠️ **在视图缩放之后施加**（`mesh.position` 已乘 `viewScale`，这里再减一个格数）。
 * ⚠️ **不参与挥动 / bob / 收起**（它是屏幕落位，不是姿态）⇒ 叠在最终 position 上。
 * ⚠️ **该档位的实测代价**（改它前先看）：静止视锥内 791/832、bbox 8 角 4/8、
 * **挥动全程最少只有 75/832 个顶点在视锥内**（挥到中段时镐子大部分扫出屏幕）。
 * 往 0 靠会重新悬空（用户已否决 110px 悬空形态）。
 */
const PICKAXE_SINK = -0.130;

/**
 * 工具长轴（**局部空间**单位向量）：握点像素 → 柄上端像素。
 *
 * ☠️ **不是 `(0,1,0)`**：贴图把镐子画在对角线上（实测 45.00°），
 * 而 `_buildGeometry` 翻了 y（图像 y 向下 ⇒ 几何 y 向上），故两分量同号。
 */
const TOOL_AXIS_LOCAL = new THREE.Vector3(
  (AXIS_TOP_PIXEL[0] - GRIP_PIXEL[0]) / PIXEL_SCALE,
  (GRIP_PIXEL[1] - AXIS_TOP_PIXEL[1]) / PIXEL_SCALE,
  0,
).normalize();

/** 宽面法线（局部 +z，挤出厚度的正向）。 */
const TOOL_NORMAL_LOCAL = new THREE.Vector3(0, 0, 1);

/**
 * 静止姿态下工具长轴在**相机空间**的目标方向。
 *
 * 参考图（用户 2026-12-10 提供的正确姿态）实测：柄从屏幕 (957,638) 到 (1014,200)
 * ⇒ 相对正上**右倾 7.5°**。按握点的透视位置二分反解（校验：投影回屏幕正好 7.500°）。
 */
const HOLD_AXIS_CAMERA = new THREE.Vector3(0.13053, 0.99144, 0).normalize();

/**
 * 静止姿态下宽面法线在**相机空间**的目标方向：绕相机 y 轴偏航 `HOLD_YAW_DEG`（朝玩家偏左）。
 *
 * 参考图里头部**右侧露出厚度面** ⇒ 宽面朝玩家偏左（法线 x 为负）。
 * 取 30°：既露出厚度（0° 时右侧面恰好侧对玩家、不可见），又保住镐头的投影宽度。
 */
const HOLD_YAW_DEG = 30;
const HOLD_NORMAL_CAMERA = new THREE.Vector3(
  -Math.sin((HOLD_YAW_DEG * Math.PI) / 180), 0, Math.cos((HOLD_YAW_DEG * Math.PI) / 180),
).normalize();

/**
 * 握持姿态绕**竖直轴**（相机 +Y，过握点）的自转角（**度**，用户 2026-12-15 裁定 30°）。
 *
 * 方向：**从上向下看顺时针** ⇒ 方位角 `atan2(x, −z)` 增大 ⇒ three `makeRotationY(−HOLD_SPIN_DEG)`。
 *
 * ⚠️ **观感参数**（同 `PICKAXE_LIFT` / `PICKAXE_SINK`）：只改镐子怎么握，不影响碰撞 / 交互。
 * ⚠️ **改前实测**（`HOLD_SPIN_DEG = 0`）：长轴方位角 **90.000000°**、宽面法线 **−150.424516°**；
 *    本档位下依次为 **120°** 与 **−120.424516°**（两者的 y 分量逐位不变）。
 */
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
  // 目标帧整体绕**相机 +Y**（过握点）自转 `HOLD_SPIN_DEG` —— 左乘在 `F(目标)` 之前，
  // 效果是「先按原标定摆好，再整体绕竖直轴转」⇒ 长轴与宽面法线**同角**转动。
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
    const S = PIXEL_SCALE;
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
    // ☠️ **朝向修正（2026-12-10）**：贴图把镐子画在 45° 对角线上，而手臂链假设
    // 「局部 +y = 延伸方向」⇒ 不修正时工具长轴在相机空间是 (0.025, -0.100, -0.995)（纯朝前）。
    // 右乘绕握点的局部修正 ⇒ 工具刚性挂在手臂上，挥动 / 步态 / 收起全部继承。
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
    // 视图缩放（v3.60 同手臂）：相机空间最外层均匀缩放，position 与 scale 同乘 s。
    // ⚠️ **scale 取常量而不取 `decompose` 的 `_scale`**：整条链只有平移 + 旋转
    // （`armPoseMatrix` / `_hold` / bob 均无缩放），decompose 抽出的列向量长度是
    // **1 ± 1 ULP**（叠加 `_hold` 后实测 1.0000000000000002 ⇒ 0.35 × 它 = 0.35000000000000003）。
    // 取常量即「缩放只在姿态层」这条不变式的直接表达（实测 0.35000000000000003 vs 0.35）。
    const s = VIEW_ARM.viewScale * this.baseScale;
    _m.decompose(_pos, _quat, _scale);
    this.mesh.position.copy(_pos).multiplyScalar(VIEW_ARM.viewScale);
    // 屏幕落位（2026-12-10 用户裁定，档位见 `PICKAXE_SINK` 的注释）：
    // **纯相机空间竖直下移**，叠在视图缩放之后 —— 水平位置与远近逐位不变。
    // ☠️ **不得改 `PICKAXE_LIFT` 实现**：局部 +y 在相机空间是 (0.369, 0.541, -0.756)，
    // 沿它下移会连带把镐头右尖推出屏幕（实测 NDC x 上界 0.988 → 1.134）。
    this.mesh.position.y += PICKAXE_SINK;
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
