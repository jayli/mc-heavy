// src/render/frost-dart-renderer.js — 战锤蓄力大招「飞冰」的单槽渲染器（2026-12-23）
//
// 七层（首轮四层 + 2026-12-23 二轮按用户「粒子特效少了一些…碎冰片的散落效果，还有地面有图案」补三层）：
//   CRYSTAL —— 冰晶本体（主冰枪 + 4 伴随冰簇 + 3 尾翼，单 draw call；TSL faceted 宝石着色）
//   TRAIL   —— 双螺旋霜带拖尾（world-space 参数化 ribbon，additive）
//   SPIRE   —— 命中冰晶尖刺冠（18 根，TSL 生长 + 淡出）
//   FLASH   —— 星芒核心（canvas 径向渐变 + 四向星芒，additive billboard，零 shader）
//   SHARD   —— 碎冰粒子：拖尾冰屑 + 命中飞溅（实例化冰棱，合一 draw call）
//   DUST    —— 星芒微光尘埃（实例化 additive billboard，飞行期 + 冰爆期）
//   SEAL    —— 命中地面霜封星盘（贴地 12 边形盘：星芒冰域 + 裂纹 + 星盘符文 + 冲击波）
//
// ## 单槽前提（推导，单测钉关系式）
// 视觉总时长 = 飞行 `range/speed` + 命中冰爆 `burstLifeSeconds` = 24/60 + 0.8 = 1.2s；
// 施法冷却 `cooldown` 2.0s > 1.2s ⇒ 两发飞冰不可能在视觉上重叠 ⇒ 单槽成立。
//
// ## 池化硬约束（同 storm-lance / cinder-fall）
//   · 空闲时全部 mesh `visible=false`（否则恒增 draw call、进透明排序列表）；
//   · 每帧零分配：临时向量/四元数都是模块级常量；
//   · 时间基准 `performance.now()`，禁 `Date.now()`；
//   · `uTime` 恒为绝对秒（与 `fire` 的 nowMs 同一时钟）。
//
// ## 落点法线
// 方块命中时尖刺冠朝向命中面法线（撞墙时朝墙面、不是恒朝上）；实体/空气命中用世界向上。
// 与 Storm Lance / Cinder 的冲击环朝向同口径。
//
// **主线程专用**：构造 Mesh/NodeMaterial 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import { FROST_DART_FX as FX } from './frost-dart-config.js';
import {
  buildDartCrystalGeometry, buildTrailRibbonGeometry, buildSpireCrownGeometry,
  buildIceShardGeometry, buildDustGeometry, buildGroundSealGeometry,
} from './frost-dart-geometry.js';
import { createFrostDartMaterials, makeFrostFlashTexture } from './frost-dart-material.js';

const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _target = new THREE.Vector3();
const _qAlign = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _qSpire = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _scale = new THREE.Vector3();

const sat = (x) => Math.max(0, Math.min(1, x));
const outCubic = (t) => 1 - Math.pow(1 - sat(t), 3);

/** 校验三维有限数组 */
function finite3(a) {
  return Array.isArray(a) && a.length === 3
    && Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]);
}

export class FrostDartRenderer {
  /**
   * @param {{scene: THREE.Scene, flashTexture?: THREE.Texture|null, onImpact?: ((info:object)=>void)|null}} deps
   *   `flashTexture` 可注入（单测传假纹理免 canvas，照 FireballRenderer 同手法）。
   *   `onImpact(info)` 在冰晶到达落点的**那一帧**回调一次（Game 侧撒碎冰 + 落点音）。
   */
  constructor({ scene, flashTexture = null, onImpact = null }) {
    this.scene = scene;
    this.onImpact = typeof onImpact === 'function' ? onImpact : null;

    const mats = createFrostDartMaterials();
    this.uniforms = mats.uniforms;
    this._mats = mats;

    // ---- ① 冰晶本体 ----
    const crystalGeo = buildDartCrystalGeometry();
    this.crystalMesh = new THREE.Mesh(crystalGeo, mats.crystal);
    this.crystalMesh.name = 'frost:crystal';

    // ---- ② 双螺旋霜带拖尾（world-space，mesh 矩阵恒等）----
    const trailGeo = buildTrailRibbonGeometry(FX.trailSegs);
    this.trailMesh = new THREE.Mesh(trailGeo, mats.trail);
    this.trailMesh.name = 'frost:trail';

    // ---- ③ 命中冰晶尖刺冠 ----
    const spireGeo = buildSpireCrownGeometry(FX.spireCount);
    this.spireMesh = new THREE.Mesh(spireGeo, mats.spire);
    this.spireMesh.name = 'frost:spire';

    // ---- ④ 星芒核心（canvas 贴图 billboard，零 shader）----
    this._flashTexture = flashTexture || makeFrostFlashTexture();
    this._ownsFlashTexture = flashTexture === null;
    const flashGeo = new THREE.PlaneGeometry(1, 1);
    this._flashMaterial = new THREE.MeshBasicMaterial({
      map: this._flashTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.flashMesh = new THREE.Mesh(flashGeo, this._flashMaterial);
    this.flashMesh.name = 'frost:flash';

    // ---- ⑤ 碎冰粒子（实例化冰棱：拖尾冰屑 + 命中飞溅）----
    const shardGeo = buildIceShardGeometry(FX.chipCount, FX.shrapnelCount, FX.shardSeed);
    this.shardMesh = new THREE.Mesh(shardGeo, mats.shard);
    this.shardMesh.name = 'frost:shard';

    // ---- ⑥ 星芒微光尘埃（实例化 additive billboard）----
    const dustGeo = buildDustGeometry(FX.dustCount, FX.dustSeed);
    this.dustMesh = new THREE.Mesh(dustGeo, mats.dust);
    this.dustMesh.name = 'frost:dust';

    // ---- ⑦ 命中地面霜封星盘（贴地 12 边形盘）----
    const sealGeo = buildGroundSealGeometry(FX.groundSealRadius, FX.groundSealSides);
    this.sealMesh = new THREE.Mesh(sealGeo, mats.seal);
    this.sealMesh.name = 'frost:seal';

    this._geos = [crystalGeo, trailGeo, spireGeo, flashGeo, shardGeo, dustGeo, sealGeo];
    this.meshes = [
      this.crystalMesh, this.trailMesh, this.spireMesh, this.flashMesh,
      this.shardMesh, this.dustMesh, this.sealMesh,
    ];
    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.renderOrder = FX.renderOrder;
      m.visible = false;
      scene.add(m);
    }

    /** @type {'idle'|'flying'|'burst'} */
    this._phase = 'idle';
    this._bornAt = -1;
    this._impactAt = -1;
    this._length = 1;
    this._impactKind = 'air';
    this._normal = null;
    this._seed = 0;
    this._impactFired = false;
    /** 本回累计到达次数（测试 / 调试钩子） */
    this._impacts = 0;
    this._origin = new THREE.Vector3();
    this._dirVec = new THREE.Vector3(0, 0, -1);
    this._impactPoint = new THREE.Vector3();
    this._groundY = 0;
    this._hasFlashQuat = false;
    this._lastCamQuat = new THREE.Quaternion();

    this.uniforms.uTrailFade.value = 0;
    this.uniforms.uBurstAge.value = 0;
    this.uniforms.uHead.value = 0;
  }

  get active() {
    return this._phase !== 'idle';
  }

  get phase() {
    return this._phase;
  }

  /** 只读：到达回调累计次数（E2E / 单测断言用） */
  impactCount() {
    return this._impacts;
  }

  /**
   * 施放。冻结 origin/target/dir/length/impactKind/normal（镜头移动时整条轨迹纹丝不动，
   * 与 Storm Lance 同口径）。
   *
   * @param {{origin:number[], target:number[], length:number, impactKind?:string,
   *          normal?:number[]|null, seed?:number}} p
   * @param {number} nowMs `performance.now()` 基准
   */
  fire(p, nowMs) {
    if (!Number.isFinite(nowMs)) return;
    if (!finite3(p?.origin) || !finite3(p?.target)) return;
    if (!Number.isFinite(p.length) || !(p.length > 0)) return;

    this._origin.set(p.origin[0], p.origin[1], p.origin[2]);
    this._impactPoint.set(p.target[0], p.target[1], p.target[2]);
    this._length = p.length;
    this._impactKind = p.impactKind ?? 'air';
    this._normal = Array.isArray(p.normal) && finite3(p.normal) ? [...p.normal] : null;
    this._seed = Number.isFinite(p.seed) ? p.seed : 0;
    this._hasGround = Number.isFinite(p.groundY);
    this._groundY = this._hasGround ? p.groundY : p.target[1];

    _dir.set(p.target[0] - p.origin[0], p.target[1] - p.origin[1], p.target[2] - p.origin[2]);
    if (_dir.lengthSq() < 1e-10) _dir.set(0, 0, -1);
    _dir.normalize();
    this._dirVec.copy(_dir);

    this._bornAt = nowMs;
    this._impactAt = -1;
    this._impactFired = false;
    this._phase = 'flying';

    // 朝向：+X → 飞行方向（冰晶局部长轴是 +X）
    _qAlign.setFromUnitVectors(_xAxis, _dir);
    this._qAlign = _qAlign.clone();

    const u = this.uniforms;
    u.uOrigin.value.copy(this._origin);
    u.uDir.value.copy(this._dirVec);
    u.uHead.value = 0;
    u.uTrailLen.value = FX.trailLength;
    u.uTrailFade.value = 1;
    u.uBurstAge.value = 0;
    u.uBurstLife.value = FX.burstLifeSeconds;
    u.uSeed.value = this._seed;
    u.uTime.value = nowMs / 1000;
    u.uFireAt.value = nowMs / 1000;
    u.uFlightDur.value = this._length / FX.speed;
    u.uLength.value = this._length;
    u.uTarget.value.copy(this._impactPoint);
    // 无地面（高空/空气中命中）：星盘不画，碎冰/尘埃的地面钳制下放到 -1e6（自然下落）
    u.uGroundY.value = this._hasGround ? this._groundY : -1e6;

    this._placeCrystal(0, nowMs);
    this.crystalMesh.visible = true;
    this.trailMesh.visible = true;
    this.spireMesh.visible = false;
    this.flashMesh.visible = false;
    this.shardMesh.visible = true;
    this.dustMesh.visible = true;
    this.sealMesh.visible = false;
  }

  /**
   * 每帧推进飞行与命中冰爆。
   * @param {number} nowMs `performance.now()` 基准
   * @param {number} _dt 秒（本渲染器按绝对时刻算，dt 只作签名兼容）
   * @param {THREE.Quaternion|null} [cameraQuat] 星芒 billboard 用（装配层每帧传）
   */
  update(nowMs, _dt = 0, cameraQuat = null) {
    if (!Number.isFinite(nowMs)) return;
    const u = this.uniforms;
    u.uTime.value = nowMs / 1000;
    if (cameraQuat) {
      this._lastCamQuat.copy(cameraQuat);
      this._hasFlashQuat = true;
    }

    if (this._phase === 'flying') {
      const ageSec = Math.max(0, (nowMs - this._bornAt) / 1000);
      const head = Math.min(this._length, ageSec * FX.speed);
      u.uHead.value = head;
      this._placeCrystal(head, nowMs);
      if (head >= this._length) {
        this._phase = 'burst';
        this._impactAt = nowMs;
        u.uBurstAge.value = 0;
        this._showBurst(nowMs);
      }
      return;
    }

    if (this._phase === 'burst') {
      const ageSec = Math.max(0, (nowMs - this._impactAt) / 1000);
      u.uBurstAge.value = ageSec;
      // 拖尾随命中淡出
      const trailK = sat(ageSec / Math.min(0.35, FX.burstLifeSeconds));
      u.uTrailFade.value = 1 - trailK;
      if (trailK >= 1) this.trailMesh.visible = false;

      // 星芒核心：快速放大 + 淡出
      if (this.flashMesh.visible) {
        const fk = sat(ageSec / FX.flashLifeSeconds);
        if (fk >= 1) {
          this.flashMesh.visible = false;
          this._flashMaterial.opacity = 0;
        } else {
          const grow = outCubic(fk);
          const s = FX.flashScale * (0.55 + 1.2 * grow) * FX.spireScale;
          _scale.set(s, s, s);
          this.flashMesh.position.copy(this._impactPoint);
          this.flashMesh.scale.copy(_scale);
          if (this._hasFlashQuat) this.flashMesh.quaternion.copy(this._lastCamQuat);
          this._flashMaterial.opacity = (1 - fk * fk) * 0.95;
          this.flashMesh.visible = true;
        }
      }

      // 尖刺冠：由 uBurstAge 驱动生长，末段在 shader 里淡出
      if (this.spireMesh.visible && ageSec >= FX.burstLifeSeconds) {
        this.spireMesh.visible = false;
      }

      if (ageSec >= FX.burstLifeSeconds) {
        // 全部结束
        this._phase = 'idle';
        this._impactAt = -1;
        this.crystalMesh.visible = false;
        this.trailMesh.visible = false;
        this.spireMesh.visible = false;
        this.flashMesh.visible = false;
        this.shardMesh.visible = false;
        this.dustMesh.visible = false;
        this.sealMesh.visible = false;
        u.uTrailFade.value = 0;
        u.uBurstAge.value = 0;
      }
    }
  }

  /**
   * 到达落点：隐藏冰晶、摆好尖刺冠与星芒、回调 `onImpact` **一次**。
   * @param {number} nowMs
   */
  _showBurst(nowMs) {
    this.crystalMesh.visible = false;
    // 落点法线：方块命中朝命中面（撞墙朝墙、撞地朝上），其余用世界向上
    if (this._impactKind === 'block' && this._normal && this._normal.some((v) => v !== 0)) {
      _normal.set(this._normal[0], this._normal[1], this._normal[2]).normalize();
    } else {
      _normal.set(0, 1, 0);
    }
    _qSpire.setFromUnitVectors(_up, _normal);
    this.spireMesh.position.copy(this._impactPoint);
    this.spireMesh.quaternion.copy(_qSpire);
    this.spireMesh.visible = true;
    this.uniforms.uBurstAge.value = 0;

    // 星芒核心：初始态（update 会按 age 推进）
    const s0 = FX.flashScale * 0.55 * FX.spireScale;
    this.flashMesh.position.copy(this._impactPoint);
    this.flashMesh.scale.set(s0, s0, s0);
    if (this._hasFlashQuat) this.flashMesh.quaternion.copy(this._lastCamQuat);
    this._flashMaterial.opacity = 0.95;
    this.flashMesh.visible = true;

    // 地面霜封星盘：只在真的扫到地面时画（贴地平铺在落点下方的地面，lift 防共面）
    if (this._hasGround) {
      this.sealMesh.position.set(
        this._impactPoint.x, this._groundY + FX.groundSealLift, this._impactPoint.z,
      );
      this.sealMesh.quaternion.identity();
      this.sealMesh.scale.setScalar(1);
      this.sealMesh.visible = true;
    } else {
      this.sealMesh.visible = false;
    }

    if (!this._impactFired) {
      this._impactFired = true;
      this._impacts++;
      if (this.onImpact) {
        this.onImpact({
          at: [this._impactPoint.x, this._impactPoint.y, this._impactPoint.z],
          kind: this._impactKind,
          normal: this._normal ? [normalOrUp(this._normal)[0], normalOrUp(this._normal)[1], normalOrUp(this._normal)[2]] : null,
          nowMs,
        });
      }
    }
  }

  /**
   * 摆冰晶：位置沿飞行方向推进，姿态 = 对齐 + 绕长轴滚转。
   * @param {number} head 已飞距离（格）
   * @param {number} nowMs
   */
  _placeCrystal(head, nowMs) {
    _pos.copy(this._origin).addScaledVector(this._dirVec, head);
    const roll = ((nowMs - this._bornAt) / 1000) * FX.dartRollSpeed;
    _qRoll.setFromAxisAngle(_xAxis, roll);
    this.crystalMesh.position.copy(_pos);
    this.crystalMesh.quaternion.copy(this._qAlign).multiply(_qRoll);
    this.crystalMesh.scale.setScalar(FX.dartScale);
  }

  dispose() {
    for (const m of this.meshes) this.scene.remove(m);
    for (const g of this._geos) g.dispose();
    for (const key of ['crystal', 'trail', 'spire', 'shard', 'dust', 'seal']) this._mats[key].dispose();
    this._flashMaterial.dispose();
    if (this._ownsFlashTexture && this._flashTexture) this._flashTexture.dispose();
    this.meshes.length = 0;
    this._phase = 'idle';
    this._impactAt = -1;
  }
}

/** 法线兜底（落地/实体命中用世界向上） */
function normalOrUp(n) {
  if (n && n.some((v) => v !== 0)) return n;
  return [0, 1, 0];
}
