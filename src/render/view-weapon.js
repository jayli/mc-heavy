// src/render/view-weapon.js — 第一人称视图模型（M4 规格 §4.2）
// 只在主线程引入 three：把已加载模型 clone 后挂到 camera（单个相机子节点，
// 不新增地形渲染通道 / InstancedMesh / BatchedMesh，也不污染 M3 draw-call 基线）。
// 每次只有当前一把枪存在；模型缓存只保存只读模板（由 WeaponModelLoader 持有），装备时 clone。
// 加特林视图节点在应用绕局部 x 轴的枪管旋转前设 rotation.order='YXZ'（避免万向锁）。
import * as THREE from 'three';
import { WEAPONS, WEAPON_IDS, SWORD_SWING_SECONDS } from '../player/weapons/weapon-catalog.js';
import { VIEW_BOB } from './view-bob-config.js';

/**
 * 近战视图缩放（v3.68，用户 2026-12-02）—— 整条相机空间链绕眼睛均匀缩到 **0.15**。
 *
 * 与 v3.60 手臂那轮同构（`ARM_VIEW_SCALE`，设计稿
 * `docs/superpowers/specs/2026-11-30-view-arm-scale-design.md`）：
 * 透视投影对绕眼睛的均匀缩放恒等（`x/(−z)` 与 `y/(−z)` 里 s 上下相消）
 * ⇒ `proj(S(s)·M·v) ≡ proj(M·v)`，**屏幕逐像素不变**而世界占位按 s 线性缩小。
 *
 * ## 为何需要它（实测，真实几何 384 顶点）
 *
 * 剑的世界占位比手臂大得多：静止时最远端离眼睛 **1.574 格**（手臂 1.209），
 * 挥砍峰值 **3.772 格**；而玩家 AABB 半宽只有 **0.3**（`physics.js` `PLAYER_WIDTH=0.6`）
 * ⇒ 贴墙站着就有 **1.274 格**埋在墙里，挥砍时 **3.472 格**。
 * v3.60 那轮的真实游戏页探针已测到「剑贴墙时 0 px」（整把被墙面裁没），
 * 当时按用户裁定只处理手臂，本轮补上。
 *
 * ## 档位表（全状态扫描 5863 状态 × 384 顶点 = 2251392 采样点）
 *
 * | s | 静止穿模 | 全程最大穿模 | 近平面最小余量 |
 * |---|---|---|---|
 * | 1（原值） | 1.2739 | 3.4721 | 0.68126 |
 * | 0.35（手臂同档） | 0.2508 | 1.0203 | 0.17344 |
 * | 0.2 | 0.0148 | 0.4544 | 0.05625 |
 * | **0.15** | **0** | **0.2658** | **0.01719** |
 * | 0.13 | 0 | 0.1904 | 0.00156 |
 * | 0.12 | 0 | 0.1527 | **−0.00625（被近平面切）** |
 *
 * ☠️☠️ **首轮推荐 0.12 已被实测推翻**：那个余量只算了**静止姿态**，
 * 漏了挥砍起手与举剑中途。全状态下最近端来自 **el13 零厚刃光薄片**，
 * 出现在 `swing=0 + draw≈0.9`；fov≥73 时 0.12 有 **930 个顶点采样**落在 near 内。
 * 0.15 在 fov 60/73/90/100 四档下窗内被切顶点均为 **0**。
 *
 * ☠️ **必须整条链一起缩（含步态 bob 与挥砍矩阵），不能只缩几何**：
 * 只缩 `scale` 会让剑跑位、只缩 `position` 会让剑 giant 化（手臂那轮实测
 * 556.8 px / 46874 px）。本轮同口径实测：正确实现屏幕偏差 **7.2e-13 px**。
 *
 * ⚠️ **只作用于近战（`weapon.melee`）**：三把枪的分支逐位不变（用户只要求剑）。
 * KV-9 走独立的 `carbine-view.js`，不经本文件。
 * ⚠️ **catalog 的 transform / swingPivot / swing.* 与几何、UV、贴图全部不动**：
 * 缩放只落在姿态矩阵（同手臂那轮「几何与 UV 不许跟着改」）。
 * ⚠️ **改这个值前先跑 `test-sword-view-scale.js` 的近平面余量与穿模两条扫描判据**。
 */
export const MELEE_VIEW_SCALE = 0.15;

/** 逐帧复用的临时对象（步态 bob 用，禁止在 update 里 new） */
const _bobT = new THREE.Matrix4();
const _bobR = new THREE.Matrix4();
/** 视图缩放的临时对象（v3.68）—— 同样禁止在 update 里 new */
const _scalePos = new THREE.Vector3();
const _scaleQuat = new THREE.Quaternion();
const _scaleVec = new THREE.Vector3();
const _scaleM = new THREE.Matrix4();

/**
 * 近战挥砍曲线（v2.70：只有「扫向准心 + 收回」两段，且**纯平移、不旋转**）。
 *
 * **为何是纯平移**（用户 2026-11-06 第三轮）：「不管你怎么设计动画，都要把剑柄藏在
 * 屏幕下放，剑尖尽量指向十字准心，**剑体不要旋转**，保持跟开始时旋转姿态一致」。
 * 之前两轮都是靠旋转实现挥砍 —— 旋转必然改变剑的朝向（用户能直接看出来），
 * 而且绕手的半径会把剑尖甩到屏外。改成平移后，姿态逐位等于 catalog 的基础值，
 * 只有位置在动：剑柄始终在屏幕下方外，剑尖扫到准心。
 *
 * **两段**（第二轮：「我只需执行两个动作，一个是向前挥砍，一个是挥砍结束后收回」）：
 * `strike` 单调 0→1（扫向准心），`recover` 单调 1→0（沿原路收回）。
 * 用 1−(1−t)² 而不用 sin：sin 会 0→1→0 形成一个自动回位的完整弧，
 * 两段就变成三段；单调曲线才对应「一刀扫出去、再收回来」。
 */
const SWORD_SWING_CURVES = Object.freeze({
  /**
   * 挥砍段曲线：`end` 之前 0→1 单调递增（砍出去），之后交给收回段。
   * 用 1−(1−t)² 而不是 sin：sin 会 0→1→0 形成一个「抡出去再自己抽回来」的完整弧，
   * 两段变三段；单调曲线才对应「一刀砍到底」。
   */
  strike: (p, end) => (p >= end ? 1 : 1 - Math.pow(1 - p / end, 2)),
  /** 收回段曲线：`end` 之后 1→0 单调退回；走平缓的 cos 避免收刀太快像弹回 */
  recover: (p, end) => (p <= end ? 1 : 1 - Math.sin(((p - end) / (1 - end)) * Math.PI / 2)),
});

export class ViewWeapon {
  /**
   * @param {{camera: import('three').PerspectiveCamera,
   *          modelLoader: import('./weapon-model-loader.js').WeaponModelLoader}} deps
   */
  constructor({ camera, modelLoader }) {
    this.camera = camera;
    this.modelLoader = modelLoader;
    this.selectedId = WEAPON_IDS.ARM;
    /** @type {import('three').Group | null} 当前挂在 camera 上的视图节点 */
    this.node = null;
    this._token = 0; // 异步加载竞态守卫：只有最新 select 的结果才挂载
    this._recoil = 0;
    this._drawProgress = 1; // 举枪进度（0=收起，1=就位）
    this._spinRotation = 0; // 加特林枪管累计转角
    this._spinVelocity = 0; // 加特林枪管角速度 rad/s
    // v2.65 近战剑挥砍：_swingElapsed ≥ _swingDuration 表示未在挥砍。
    // ⚠️ 时长**不在这里写字面量**：唯一权威是 catalog 的 `swingSeconds`，由 `onShot()`
    // 在触发挥砍时写入（写第二份时长字面量就是红线 1，调参时会漂移成「动画与判据不同长」）。
    this._swingElapsed = Infinity;
    this._swingDuration = Infinity;
  }

  /**
   * 切换视图模型。arm 时移除现有节点；其他 id 异步加载 clone，
   * 仅当请求 token 仍为最新时才挂载（防止快速切枪的加载竞态）。
   * @param {string} id @returns {Promise<string>} 当前实际选中的 id
   */
  async select(id) {
    const token = ++this._token;
    if (id === WEAPON_IDS.ARM) {
      this._removeNode();
      this.selectedId = WEAPON_IDS.ARM;
      return this.selectedId;
    }
    if (!WEAPONS[id]) return this.selectedId; // 非法 id 不改变状态
    const clone = await this.modelLoader.load(id);
    if (token !== this._token) return this.selectedId; // 已被更新的 select 取代，丢弃本次 clone
    this._removeNode();
    const weapon = WEAPONS[id];
    if (weapon.transform.rotationOrder) clone.rotation.order = weapon.transform.rotationOrder;
    this.selectedId = id;
    this.node = clone;
    this._drawProgress = 0; // 从收起状态举起
    this._recoil = 0;
    this._spinRotation = 0;
    this._spinVelocity = 0;
    this._swingElapsed = Infinity; // 切枪时不在挥砍中
    this.camera.add(clone);
    this.update(0, { shooting: false }); // 立即写入 catalog transform
    return this.selectedId;
  }

  /**
   * 开火时由控制器调用：把当前后坐设为效果事件的后坐值。
   * v2.65：近战效果（`melee`/`melee-hit`）不产生后坐，而是触发挥砍动画。
   */
  onShot(effect) {
    if (effect.type === 'melee' || effect.type === 'melee-hit') {
      this._swingElapsed = 0;
      // 时长唯一权威 = catalog 的 `swingSeconds`（缺省回落 `SWORD_SWING_SECONDS` 同一份
      // 常量作纵深防御 —— **不写第二个字面量**：写 0.225 的形态会在调时长时静默漂移成
      // 「动画与判据不同长」，正是 2026-12-12 修掉的缺陷根源）
      this._swingDuration = WEAPONS[this.selectedId]?.swingSeconds ?? SWORD_SWING_SECONDS;
      return;
    }
    this._recoil = effect.recoil;
  }

  /**
   * 每帧推进：举枪缓动、后坐衰减、加特林枪管旋转，并把 catalog transform 写入节点。
   * 帧率无关：插值系数用 Math.pow(retention, dt*60) 折算到 60Hz 口径。
   *
   * @param {number} dt 秒
   * @param {{recoil?: number, shooting?: boolean, bobPhase?: number, bobAmp?: number}} [opts]
   *   `bobPhase` / `bobAmp` = 步态晃动（v3.46，由装配层从 `ViewBob` 喂）。
   *   ⚠️ **只对近战（剑）生效**：用户 2026-11-27「除了卡宾枪以外的枪就先保奔跑时不晃动」
   *   ⇒ pistol / mag7 / minigun 的分支**逐位不变**（卡宾枪走独立的 `carbine-view.js`，
   *   它 v3.30 起已有 bob）。漏这道门控的形态是「三把枪也跟着晃」，而所有计数判据全绿。
   */
  update(dt, { shooting = false, bobPhase = 0, bobAmp = 0 } = {}) {
    if (!this.node) return;
    const weapon = WEAPONS[this.selectedId];
    if (!weapon) return;
    // 举枪：drawProgress 向 1 收敛，未就位时下移 pow(1-p,2)*1.2
    this._drawProgress = Math.min(1, this._drawProgress + dt * 4);
    const drawOffset = Math.pow(1 - this._drawProgress, 2) * 1.2;
    // 后坐衰减（mc-lite 60Hz 0.8 口径折算）
    this._recoil *= Math.pow(0.8, dt * 60);
    // 加特林枪管：射击时向 targetRadiansPerSecond 插值，停火时向 0 插值
    if (weapon.spin) {
      const retention = shooting
        ? weapon.spin.shootingRetentionAt60Hz
        : weapon.spin.idleRetentionAt60Hz;
      const target = shooting ? weapon.spin.targetRadiansPerSecond : 0;
      this._spinVelocity += (target - this._spinVelocity) * (1 - Math.pow(retention, dt * 60));
      this._spinRotation += this._spinVelocity * dt;
    }
    const [px, py, pz] = weapon.transform.position;
    const [rx, ry, rz] = weapon.transform.rotation;
    const [sx, sy, sz] = weapon.transform.scale;

    // ---- 非近战（枪）：原路径逐位不变 ----
    if (!weapon.melee) {
      this.node.position.set(px, py - drawOffset, pz + this._recoil);
      this.node.rotation.set(rx + (weapon.spin ? this._spinRotation : 0), ry, rz);
      this.node.scale.set(sx, sy, sz);
      return;
    }

    // ---- 近战：向前劈砍（绕相机 X 轴、以剑柄为支点，**不绕剑身长轴自转**）----
    //
    // 用户 2026-11-06 最终口径：「你要向前挥刀，不是向左摆刀」。
    // 历史：v2.67 绕模型中心（螺旋桨）→ v2.68 绕握点但轴向错 → v2.69 纯平移（没有砍的动作）
    // → 绕相机 Z 在屏幕平面内扇形摆（**向左摆刀**，被否掉）→ 本版绕相机 X。
    //
    // 「剑体不要旋转」的准确含义（用户澄清）：**不绕剑柄方向的轴自转**（不拧腕），
    // 但砍击弧线必须有 —— 所以旋转轴选相机 X（屏幕水平轴），
    // 负角度把剑尖朝**屏幕纵深**砍出（实测 tipZ −1.331 → −2.756，前进 1.42 格）。
    // 支点在剑柄（`swingPivot`），剑柄在相机空间里钉住不动、始终在屏幕下方外。
    //
    // ⬜ 不写 `wrist`/绕剑轴的分量：那就是用户说的「剑轴自转」，已删除。
    const pivot = weapon.swingPivot ?? [0, 0, 0];
    const swinging = weapon.swing && this._swingElapsed < this._swingDuration;
    if (swinging) {
      this._swingElapsed = Math.min(this._swingDuration, this._swingElapsed + dt);
      const p = this._swingElapsed / this._swingDuration;
      const w = weapon.swing;
      // 两段：0→strikeEnd 砍出去（strike 0→1），strikeEnd→1 收回（recover 1→0）
      const amount = p <= w.strikeEnd
        ? SWORD_SWING_CURVES.strike(p, w.strikeEnd)
        : SWORD_SWING_CURVES.recover(p, w.strikeEnd);
      const baseM = new THREE.Matrix4().compose(
        new THREE.Vector3(px, py - drawOffset, pz + this._recoil),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
        new THREE.Vector3(sx, sy, sz),
      );
      // 绕相机 X（屏幕水平轴）向前劈 + 绕相机 Y（垂直轴）向左扫：
      // dR = R_y(amount·yaw) · R_x(amount·arc) —— 先劈后扫的复合旋转（顺序不能反）。
      // 平移版（旧 `shift`）剑身姿态不变，看起来只是整把剑横着挪；旋转才是真挥扫。
      const dR = new THREE.Matrix4().makeRotationY(amount * (w.yaw ?? 0))
        .multiply(new THREE.Matrix4().makeRotationX(amount * w.arc));
      const P = new THREE.Vector3(...pivot);
      const p0 = P.clone().applyMatrix4(baseM);
      const c = p0.clone().applyMatrix4(dR.clone().invert()).applyMatrix4(baseM.clone().invert()).sub(P);
      // 左移（平移）叠在**最外层**：在相机空间直接把整个挥扫区域递向左，
      // 不改变旋转支点（`c` 的补偿）的行为。与 `yaw` 叠加 = 先左移到位、再向左挥扫。
      const shift = amount * (w.shift ?? 0);
      const M = new THREE.Matrix4().makeTranslation(shift, 0, 0)
        .multiply(dR).multiply(baseM).multiply(new THREE.Matrix4().makeTranslation(c.x, c.y, c.z));
      this._applyBob(M, bobPhase, bobAmp);
      // 视图缩放（v3.68）：**相机空间最外层**均匀缩放，等价于 `M ← S(s)·M`。
      // bob 已在上面叠进 M ⇒ 一并缩到（漏掉 bob 会让跑动时剑漂移）。
      this._applyViewScale(M);
      return;
    }
    this.node.position.set(px, py - drawOffset, pz + this._recoil);
    this.node.rotation.set(rx, ry, rz);
    this.node.scale.set(sx, sy, sz);
    // 静止持剑（未在挥砍）也要随步伐晃 —— 否则跑动时剑会「时晃时不晃」
    if (bobAmp !== 0) {
      _bobT.makeTranslation(
        Math.cos(bobPhase) * VIEW_BOB.x * bobAmp,
        -Math.abs(Math.sin(bobPhase)) * VIEW_BOB.y * bobAmp,
        0,
      );
      this.node.position.applyMatrix4(_bobT);
      this.node.rotateZ(Math.sin(bobPhase) * VIEW_BOB.roll * bobAmp);
    }
    // 视图缩放（v3.68）：静止分支也要缩，否则「站着不穿模、一挥就穿」。
    // 姿态已写进 node ⇒ 先 compose 回矩阵再走同一个缩放入口（两条分支共用一份 s）。
    _scaleM.compose(this.node.position, this.node.quaternion, this.node.scale);
    this._applyViewScale(_scaleM);
  }

  /**
   * 把相机空间姿态矩阵均匀缩到 `MELEE_VIEW_SCALE` 并写回节点（v3.68）。
   *
   * 透视下 `proj(S·M·v) ≡ proj(M·v)` ⇒ 屏幕逐像素不变，而世界占位按 s 缩小。
   *
   * ⚠️ **位置与 scale 必须同乘 s、旋转不动**：只乘 scale 会让剑跑位，
   * 只乘 position 会让它 giant 化（手臂那轮实测 556.8 px / 46874 px）。
   * decompose 后同乘即 `S·M` 的精确分解（均匀缩放与旋转可交换）。
   *
   * ⚠️ **每帧零分配**：用模块级临时对象（同 `_bobT` / `_bobR` 口径）。
   */
  _applyViewScale(m) {
    const s = MELEE_VIEW_SCALE;
    m.decompose(_scalePos, _scaleQuat, _scaleVec);
    this.node.position.copy(_scalePos).multiplyScalar(s);
    this.node.quaternion.copy(_scaleQuat);
    this.node.scale.copy(_scaleVec).multiplyScalar(s);
  }

  /**
   * 把步态 bob 叠到挥砍矩阵的**最外层**（v3.46）。
   *
   * ⚠️ **不改支点补偿 `c`**：bob 是相机空间的整体平移 + 绕 Z 滚转，与挥砍的
   * 支点几何无关 ⇒ 既有 8 条挥砍轨迹判据（剑柄钉在屏下 / 剑尖扫向准心 /
   * 恰好一个位移峰）的几何关系不变。叠进内层会被挥砍旋转带走，读作「剑自己在扭」。
   *
   * ⚠️ `amp === 0` 时**零操作**（不进任何三角函数）—— 静止夹具下逐位回到改动前。
   */
  _applyBob(M, phase, amp) {
    if (amp === 0) return;
    _bobT.makeTranslation(
      Math.cos(phase) * VIEW_BOB.x * amp,
      -Math.abs(Math.sin(phase)) * VIEW_BOB.y * amp,
      0,
    );
    M.premultiply(_bobT);
    _bobR.makeRotationZ(Math.sin(phase) * VIEW_BOB.roll * amp);
    M.premultiply(_bobR);
  }

  /** @returns {{selectedId: string, loaded: boolean, rotationOrder: string | undefined, swingProgress: number}} */
  get state() {
    // 挥砍进度（0..1，1 = 未在挥砍）—— 供测试断言「挥砍动画已触发」
    const swingProgress = this._swingElapsed >= this._swingDuration
      ? 1
      : this._swingElapsed / this._swingDuration;
    return {
      selectedId: this.selectedId,
      loaded: this.node !== null,
      rotationOrder: this.node ? this.node.rotation.order : undefined,
      swingProgress,
    };
  }

  /** 从 camera 移除视图节点；不 dispose WeaponModelLoader 的共享 geometry/material。 */
  dispose() {
    this._token++; // 让在途的异步加载结果作废
    this._removeNode();
    this.selectedId = WEAPON_IDS.ARM;
  }

  _removeNode() {
    if (this.node) {
      this.camera.remove(this.node);
      this.node = null;
    }
  }
}
