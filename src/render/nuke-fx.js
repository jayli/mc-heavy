// src/render/nuke-fx.js — 核爆蘑菇云特效渲染器（闪光球 / 火球壳 / 地面冲击环 / 烟粒池）
//
// 设计稿：`docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md` §4
//
// ## 四个 mesh（全部空闲 `visible=false`、`renderOrder: 3`、零新增贴图）
//
//   `nuke:flash`  闪光球   0~380ms   半径 2 → 10，前 80ms 白热保持
//   `nuke:shell`  火球壳   0~1300ms  半径 2.5 → 8.5，中心上浮 4 格
//   `nuke:shock`  冲击环   0~1000ms  世界半径 1.2 → 28 格（归一化 front 0.04 → 0.933）
//   `nuke:smoke`  烟粒池   柱 0~1400ms（45 粒/s）+ 帽 0~350ms（一次性 420 粒）
//
// ## 三条池化硬约束（与 firework / cinder / explosion 同口径）
//
//   · 空闲时全部 mesh `visible=false` —— 否则恒增 draw call，且常驻透明 mesh 会进
//     透明排序列表干扰水面绘制顺序不变式（`water-order.spec` 守）；
//   · 每帧零分配：临时对象都是模块级常量；
//   · 时间基准 `performance.now()`，禁 `Date.now()`（相差约 17 亿毫秒 → 首帧即消失）。
//
// ## 单槽（核弹不会同时两发）
//
// `detonate` 驱动一条时间线；若上一发未结束则**重启时间线**（核弹引信 5 秒 > 特效 8.4 秒
// 的可能性存在，故必须允许重启而不是忽略）。
//
// ## ⚠️ 烟粒池用 `THREE.Mesh` + InstancedBufferGeometry，不能用 `InstancedMesh`
//
// `InstancedMesh` 会在 shader 里额外乘上它自己的 `instanceMatrix`，而 `modelViewMatrix`
// 已被它接管 ⇒ 粒子全部塌到原点附近（cinder 实测：落点变成一条白色竖糊，
// 而 `visible` / 存活计数 / draw call / 零 console 错误全绿）。
//
// **主线程专用**：构造 Mesh 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import { NUKE_FX as FX, NUKE_SMOKE_ATTR } from './nuke-fx-config.js';
import { createNukeFxMaterials, createNukeSmokeGeometry } from './nuke-fx-material.js';

const sat = (x) => Math.max(0, Math.min(1, x));
/** outCubic —— 闪光/壳的膨胀曲线（outQuint 太快，闪光只在前 20% 可见） */
const outCubic = (t) => 1 - Math.pow(1 - sat(t), 3);
/** inCubic —— 末段淡出 */
const inCubic = (t) => Math.pow(sat(t), 3);

const _xAxis = new THREE.Vector3(1, 0, 0);

export class NukeFxRenderer {
  /**
   * @param {{scene: THREE.Scene, rand?: () => number}} deps
   */
  constructor({ scene, rand = Math.random }) {
    this.scene = scene;
    this._rand = rand;

    const made = createNukeFxMaterials();
    this.uniforms = made.uniforms;
    this._mats = made;

    // ---- ① 闪光球（单位球，缩放即半径）----
    this._flashGeo = new THREE.IcosahedronGeometry(1, 3);
    this.flashMesh = new THREE.Mesh(this._flashGeo, made.flashMaterial);
    this.flashMesh.name = 'nuke:flash';

    // ---- ② 火球壳 ----
    this._shellGeo = new THREE.IcosahedronGeometry(1, 3);
    this.shellMesh = new THREE.Mesh(this._shellGeo, made.shellMaterial);
    this.shellMesh.name = 'nuke:shell';

    // ---- ③ 地面冲击环（PlaneGeometry(2,2) ⇒ 局部 vR ∈ [0, 1.414]）----
    this._shockGeo = new THREE.PlaneGeometry(2, 2);
    this.shockMesh = new THREE.Mesh(this._shockGeo, made.shockMaterial);
    this.shockMesh.name = 'nuke:shock';

    // ---- ④ 烟粒池（环形缓冲）----
    this._smokeGeo = createNukeSmokeGeometry(FX.smoke.capacity);
    this.smokeMesh = new THREE.Mesh(this._smokeGeo, made.smokeMaterial);
    this.smokeMesh.name = 'nuke:smoke';
    this._smokeAttrs = {};
    for (const name of Object.values(NUKE_SMOKE_ATTR)) {
      this._smokeAttrs[name] = this._smokeGeo.getAttribute(name);
    }
    this._cursor = 0;
    this._smokeDirty = false;
    this._stemAcc = 0;
    this._stemEmitted = 0;
    this._capEmitted = false;

    /** 四个 mesh（供 `_renderWaterReflection` 的 hidden 展开） */
    this.meshes = [this.flashMesh, this.shellMesh, this.shockMesh, this.smokeMesh];
    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.renderOrder = FX.renderOrder;
      m.visible = false;
      m.castShadow = false;
      m.receiveShadow = false;
      scene.add(m);
    }

    this._detonateAt = -1;
    this._center = [0, 0, 0];
    this._explosions = 0;
  }

  /** 当前是否有可见 mesh */
  get visible() { return this.meshes.some((m) => m.visible); }

  /**
   * 只读诊断状态（Tier 4 像素 spec 读 `smokeCursor` 与烟池几何，**不**读 `getMatrixAt` ——
   * 烟池不是 InstancedMesh）。
   * @returns {{active:boolean, ageMs:number, visibleMeshes:number, smokeCursor:number,
   *            explosions:number, capacity:number}}
   */
  debugState() {
    return {
      active: this._detonateAt >= 0,
      ageMs: this._detonateAt >= 0 ? this._lastAgeMs ?? 0 : 0,
      visibleMeshes: this.meshes.filter((m) => m.visible).length,
      smokeCursor: this._cursor,
      explosions: this._explosions,
      capacity: FX.smoke.capacity,
    };
  }

  /**
   * 引爆：起一条新时间线（上一发未结束则**重启**）。
   * @param {number[]} center 爆心（块中心）
   * @param {number} nowMs `performance.now()` 基准
   */
  detonate(center, nowMs) {
    if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite)) return;
    if (!Number.isFinite(nowMs)) return;
    // ☠️ **必须先清掉上一发的烟粒**（用户 2026-12-22 实玩报告的缺陷）。
    // 烟粒池是**跨引爆共享**的环形缓冲，而本方法把 `uTime` 归零；旧粒子的
    // `spawnSec` 是上一发的相对秒数（0~0.35s）⇒ 新时间线从 0 重新推进时，它们的
    // `age` 重新变小、`alive` 重新为 1，而 `origin` 仍是**上一发的世界坐标**
    // ⇒ 旧蘑菇云在旧位置**从头重播**，每引爆一发就多一处重播。
    // （实测：第3发引爆后1s，第1/2 发各 420 粒全部重新判为存活。）
    // 用户裁定：**新爆清除旧云**（单槽语义）。`_clearSmoke()` 同时置死全池 + 游标归零，
    // 两者缺一不可：只归游标不置死，旧槽位仍会在 shader 里被点亮。
    this._clearSmoke();
    this._center = [center[0], center[1], center[2]];
    this._detonateAt = nowMs;
    this._lastAgeMs = 0;
    this._explosions++;
    this._stemAcc = 0;
    this._stemEmitted = 0;
    this._capEmitted = false;
    this.uniforms.uSeed.value = this._rand() * 100;

    // 环：水平朝上（几何在 XY 平面 ⇒ 法线 +Z，转到 +Y）
    this.shockMesh.quaternion.setFromAxisAngle(_xAxis, -Math.PI / 2);
    // ⚠️ **必须抬离地面**（config 的 `yLift`）：与地面共面时 `depthTest:true` 下被完全遮住
    // （z-fight 全输）—— `visible` / age / scale 判据全绿而画面上什么都没有。
    this.shockMesh.position.set(center[0], center[1] + FX.shock.yLift, center[2]);
    this.shockMesh.scale.setScalar(FX.shock.scale);

    this.flashMesh.position.set(center[0], center[1], center[2]);
    this.shellMesh.position.set(center[0], center[1], center[2]);
    this.smokeMesh.position.set(0, 0, 0);

    this.flashMesh.visible = true;
    this.shellMesh.visible = true;
    this.shockMesh.visible = true;
    this.smokeMesh.visible = true;

    this.uniforms.uFlashAge.value = 0;
    this.uniforms.uFlashFade.value = 1;
    this.uniforms.uShellAge.value = 0;
    this.uniforms.uShellFade.value = 1;
    this.uniforms.uShockAge.value = 0;
    this.uniforms.uShockFade.value = 1;
    this.uniforms.uTime.value = 0;

    // 帽：引爆帧一次性写完 420 粒（`emitEndMs` 内均布出生延迟）
    this._emitCap(nowMs);
  }

  /** 写一颗粒子（环形缓冲：写满后覆盖最旧的 —— 那时最旧的早已熄灭）。 */
  _put(o) {
    const i = this._cursor;
    this._smokeAttrs[NUKE_SMOKE_ATTR.origin].setXYZ(i, o.x, o.y, o.z);
    this._smokeAttrs[NUKE_SMOKE_ATTR.vel].setXYZ(i, o.vx, o.vy, o.vz);
    this._smokeAttrs[NUKE_SMOKE_ATTR.time].setXY(i, o.spawnSec, o.lifeSec);
    this._smokeAttrs[NUKE_SMOKE_ATTR.size].setXY(i, o.size, o.spread);
    this._smokeAttrs[NUKE_SMOKE_ATTR.misc].setXYZW(i, o.drag, o.rise, o.radial, o.seed);
    this._cursor = i + 1 === FX.smoke.capacity ? 0 : i + 1;
    this._smokeDirty = true;
  }

  /** 蘑菇帽：一次性 `count` 粒，出生延迟在 `emitStartMs..emitEndMs` 内均布。 */
  _emitCap(nowMs) {
    const C = FX.smoke.cap;
    const r = this._rand;
    const [cx, cy, cz] = this._center;
    // ☠️ **`spawnSec` 必须与 shader 的 `uTime` 同源 = 相对引爆时刻的秒数**（不是绝对 `nowMs/1000`）。
    // shader 算 `age = uTime − spawnSec`，而 `update` 写 `uTime = (nowMs − detonateAt)/1000`。
    // 写绝对毫秒时（真实游戏里是页面加载后的数万毫秒）`age` 会是巨大负数 ⇒ `alive = 0`
    // ⇒ **整层烟零像素**，而 visible / 粒子计数 / draw call 判据全绿。
    const t0 = (nowMs - this._detonateAt) / 1000;
    for (let i = 0; i < C.count; i++) {
      const delayMs = C.emitStartMs + r() * (C.emitEndMs - C.emitStartMs);
      const speed = C.speedMin + r() * (C.speedMax - C.speedMin);
      // 出生点在爆心附近小范围散布（帽根要有点厚度）
      const ang = r() * 6.2831853;
      const rad = r() * 1.2;
      this._put({
        x: cx + Math.cos(ang) * rad,
        y: cy + 0.5,
        z: cz + Math.sin(ang) * rad,
        vx: 0, vy: speed, vz: 0,
        spawnSec: t0 + delayMs / 1000,
        lifeSec: C.lifeMinSec + r() * (C.lifeMaxSec - C.lifeMinSec),
        size: C.sizeMin + r() * (C.sizeMax - C.sizeMin),
        spread: C.spreadMin + r() * (C.spreadMax - C.spreadMin),
        drag: C.drag,
        rise: C.rise,
        radial: 1,                 // 帽粒做径向扩张
        seed: r(),
      });
    }
    this._capEmitted = true;
  }

  /** 烟柱：按发射率逐帧补发（分数速率累加器，低速率下不因取整而永不发射）。 */
  _emitStem(dtSec, nowMs) {
    const S = FX.smoke.stem;
    const ageMs = nowMs - this._detonateAt;
    if (ageMs > S.emitEndMs) return;
    this._stemAcc += S.ratePerSec * dtSec;
    const n = Math.floor(this._stemAcc);
    if (n <= 0) return;
    this._stemAcc -= n;
    const r = this._rand;
    const [cx, cy, cz] = this._center;
    // ☠️ 与 `_emitCap` 同口径：**相对引爆时刻**的秒数（不是绝对 `nowMs/1000`）
    const t0 = (nowMs - this._detonateAt) / 1000;
    for (let i = 0; i < n; i++) {
      const ang = r() * 6.2831853;
      const rad = r() * S.radius;
      const speed = S.speedMin + r() * (S.speedMax - S.speedMin);
      this._put({
        x: cx + Math.cos(ang) * rad,
        y: cy,
        z: cz + Math.sin(ang) * rad,
        vx: 0, vy: speed, vz: 0,
        spawnSec: t0,
        lifeSec: S.lifeMinSec + r() * (S.lifeMaxSec - S.lifeMinSec),
        size: S.sizeMin + r() * (S.sizeMax - S.sizeMin),
        spread: S.spread,
        drag: S.drag,
        rise: S.rise,
        radial: 0,                 // 柱粒不做径向扩张
        seed: r(),
      });
      this._stemEmitted++;
    }
  }

  /**
   * 每帧推进时间线。
   * @param {number} nowMs `performance.now()` 基准
   * @param {number} dt 秒
   */
  update(nowMs, dt = 0) {
    if (this._detonateAt < 0 || !Number.isFinite(nowMs)) return;
    const ageMs = nowMs - this._detonateAt;
    this._lastAgeMs = ageMs;
    if (ageMs < 0) return;
    const u = this.uniforms;
    u.uTime.value = ageMs / 1000;

    // 超过总时长 ⇒ 全部隐藏（draw call 回基线）
    if (ageMs >= FX.totalMs) {
      for (const m of this.meshes) m.visible = false;
      this._detonateAt = -1;
      u.uFlashFade.value = 0;
      u.uShellFade.value = 0;
      u.uShockFade.value = 0;
      return;
    }

    // ---- 闪光球 ----
    {
      const k = ageMs / FX.flash.lifeMs;
      if (k >= 1) {
        this.flashMesh.visible = false;
        u.uFlashFade.value = 0;
      } else {
        const s = FX.flash.radiusStart
          + (FX.flash.radiusEnd - FX.flash.radiusStart) * outCubic(k);
        this.flashMesh.scale.setScalar(s);
        u.uFlashAge.value = sat(k);
        u.uFlashFade.value = 1;
      }
    }

    // ---- 火球壳（中心缓慢上浮）----
    {
      const k = ageMs / FX.shell.lifeMs;
      if (k >= 1) {
        this.shellMesh.visible = false;
        u.uShellFade.value = 0;
      } else {
        const s = FX.shell.radiusStart
          + (FX.shell.radiusEnd - FX.shell.radiusStart) * outCubic(k);
        this.shellMesh.scale.setScalar(s);
        this.shellMesh.position.set(
          this._center[0],
          this._center[1] + FX.shell.riseBlocks * sat(k),
          this._center[2],
        );
        u.uShellAge.value = sat(k);
        u.uShellFade.value = 1 - inCubic(k);
      }
    }

    // ---- 冲击环 ----
    {
      const k = ageMs / FX.shock.lifeMs;
      if (k >= 1) {
        this.shockMesh.visible = false;
        u.uShockFade.value = 0;
      } else {
        u.uShockAge.value = sat(k);
        u.uShockFade.value = 1 - inCubic(k);
      }
    }

    // ---- 烟粒池：柱按发射率逐帧补发 ----
    this._emitStem(Number.isFinite(dt) && dt > 0 ? dt : 0, nowMs);
    if (this._smokeDirty) {
      this._smokeDirty = false;
      for (const name of Object.values(NUKE_SMOKE_ATTR)) {
        this._smokeAttrs[name].needsUpdate = true;
      }
    }
  }

  /**
   * 烟池全部置死 + 游标归零 —— `detonate()`（新爆清旧云）与 `reset()` 共用这一份。
   *
   * ☠️ **两件事必须一起做**：只把游标归零而不置死旧槽位，shader 依旧会把它们
   * 点亮（`instanceCount = capacity`，整池每帧都参与绘制）。
   * 「出生时刻远在过去 + 寿命极小」⇒ `age/life > 1` ⇒ `alive = 0`。
   */
  _clearSmoke() {
    const time = this._smokeAttrs[NUKE_SMOKE_ATTR.time];
    for (let i = 0; i < FX.smoke.capacity; i++) time.setXY(i, -1e3, 1e-3);
    time.needsUpdate = true;
    this._cursor = 0;
  }

  /** 清空时间线并隐藏全部 mesh（关卡切换 / 重置）。 */
  reset() {
    this._detonateAt = -1;
    this._lastAgeMs = 0;
    this._stemAcc = 0;
    this._stemEmitted = 0;
    this._capEmitted = false;
    for (const m of this.meshes) m.visible = false;
    this.uniforms.uFlashFade.value = 0;
    this.uniforms.uShellFade.value = 0;
    this.uniforms.uShockFade.value = 0;
    this._clearSmoke();
  }

  /** 释放 GPU 资源并从 scene 移除。 */
  dispose() {
    for (const m of this.meshes) this.scene.remove(m);
    this._flashGeo.dispose();
    this._shellGeo.dispose();
    this._shockGeo.dispose();
    this._smokeGeo.dispose();
    for (const mat of Object.values(this._mats)) {
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    }
    this.meshes.length = 0;
    this._detonateAt = -1;
  }
}
