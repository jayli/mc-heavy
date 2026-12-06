// src/render/firework-fx.js — 烟花粒子池（环形缓冲，TSL 实例化 quad）
//
// 上游：`/Users/bachi/jaylli/hanhan/fireworks.html`。移植口径见 `firework-fx-config.js`。
//
// ## 三条池化硬约束（与 explosion / tracer / spike / firefly 同口径）
//
//   · 空闲时 `visible=false` —— 否则恒增 draw call，且常驻透明 mesh 会进透明排序列表
//     干扰水面绘制顺序不变式；
//   · 运动**全在 shader 里按时间解析求解**，CPU 只在出生时写一次顶点
//     （例子的做法，也是零逐帧分配的前提）；
//   · 时间基准是**渲染器自己的 `_time`（秒）**，与 `uTime` 同源 —— 混用两个时基的形态是
//     「粒子在某个瞬间全部消失」而相位/可见性/draw call 判据全绿（本仓 v3.20 实测）。
//
// ## ☠️ float32 时间精度
//
// 例子每 240 秒整体回拨一次时间（`P[i] -= shift`）以保 float32 精度。
// 本仓改用 **`uTime` 取模**：粒子寿命最长 ~5.6s，故时间轴周期取 600s，
// 出生延迟与 uTime 都对周期取模 ⇒ 精度恒定，且**不需要全缓冲重传**。
// ⚠️ 周期必须远大于最长寿命，否则上一周期的粒子会在本周期「复活」。

import * as THREE from 'three';
import {
  FIREWORK_FX, FIREWORK_PIG, FIREWORK_PAIRS, FIREWORK_TYPES,
} from './firework-fx-config.js';
import {
  FIREWORK_ATTR, createFireworkGeometry, createFireworkMaterial,
} from './firework-fx-material.js';
// 尾迹间距/粒径/寿命的唯一权威在 voxel/firework-state.js（红线 1：渲染层不得另写字面量）
import { FIREWORK } from '../voxel/firework-state.js';

/** 时间轴周期（秒）—— 远大于最长寿命，保 float32 精度。 */
const TIME_PERIOD = 600;

/** 例子 `streak` 的默认采样间隔（秒）。 */
const STREAK_DT = 0.015;

const _d = [0, 0, 0];
/** 单位球均匀方向（例子 `randDir` 逐字）。 */
function randDir(rand) {
  const u = rand() * 2 - 1, a = rand() * 6.2831853, s = Math.sqrt(1 - u * u);
  _d[0] = s * Math.cos(a); _d[1] = u; _d[2] = s * Math.sin(a);
  return _d;
}

export class FireworkFxRenderer {
  /**
   * @param {object} deps
   * @param {THREE.Scene} deps.scene
   * @param {number} [deps.capacity]
   * @param {() => number} [deps.rand]
   */
  constructor({ scene, capacity = FIREWORK_FX.capacity, rand = Math.random }) {
    this.scene = scene;
    this.capacity = Math.max(1, Math.round(capacity));
    this._rand = rand;

    this._geometry = createFireworkGeometry(this.capacity);
    const made = createFireworkMaterial();
    this._material = made.material;
    this.uniforms = made.uniforms;

    this.mesh = new THREE.Mesh(this._geometry, this._material);
    this.mesh.name = 'fx:firework';
    this.mesh.renderOrder = FIREWORK_FX.renderOrder;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    /** 供 `_renderWaterReflection` 的 hidden 展开 */
    this.meshes = [this.mesh];
    this.scene.add(this.mesh);

    this._time = 0;
    this._cursor = 0;
    this._dirty = false;
    this._lastEmitAt = -1e9;
    this._spawned = 0;
    /** 测试钩子：置为数组则 `trail()` 逐粒登记（默认 null = 零开销）。 */
    this._trailLog = null;
    this._explosions = 0;

    this._attrs = {};
    for (const name of Object.values(FIREWORK_ATTR)) {
      this._attrs[name] = this._geometry.getAttribute(name);
    }
  }

  /** @returns {number} 累计出生粒子数（诊断/测试） */
  get spawnedCount() { return this._spawned; }
  /** @returns {number} 累计爆炸次数（诊断/测试） */
  get explosionCount() { return this._explosions; }

  debugState() {
    return {
      visible: this.mesh.visible,
      time: this._time,
      cursor: this._cursor,
      spawned: this._spawned,
      explosions: this._explosions,
      capacity: this.capacity,
    };
  }

  /** 写一颗粒子（环形缓冲：写满后覆盖最旧的 —— 那时最旧的早已熄灭）。 */
  _put(p) {
    const i = this._cursor;
    this._attrs[FIREWORK_ATTR.origin].setXYZ(i, p.pos[0], p.pos[1], p.pos[2]);
    this._attrs[FIREWORK_ATTR.vel].setXYZ(i, p.vel[0], p.vel[1], p.vel[2]);
    this._attrs[FIREWORK_ATTR.spawnLife].setXY(i, this._time + p.spawn, p.life);
    this._attrs[FIREWORK_ATTR.color1].setXYZ(i, p.c1[0], p.c1[1], p.c1[2]);
    this._attrs[FIREWORK_ATTR.color2].setXYZ(i, p.c2[0], p.c2[1], p.c2[2]);
    this._attrs[FIREWORK_ATTR.sizeDrag].setXY(i, p.size, p.drag);
    // ⚠️ 第四项是**拖尾采样间隔**（不是随机种子 —— 着色器不读种子，此槽位已改作连续性下界）。
    // 0 = 非拖尾粒子（shader 侧 `sp = 0` ⇒ 不抬高尺寸、不降浓度）。
    this._attrs[FIREWORK_ATTR.misc].setXYZW(i, p.gravity, p.bleed, p.dens, p.streakDt ?? 0);
    this._cursor = i + 1 === this.capacity ? 0 : i + 1;
    this._dirty = true;
    this._spawned++;
  }

  /**
   * 一条拖尾（例子 `streak`）：同一粒子沿轨迹向后排一串采样点。
   *
   * ⚠️ **`streakDt` 必须等于相邻采样点的实际时间差**（= `dur / (n−1)`）——
   * shader 用它算「间距 = |v| × dt」并把笔触抬到 `间距 × 2.6` 宽（连续性下界）。
   * 写错会让笔触盖不住间隙（轨迹断开）或粗得离谱（糊成一片）。
   */
  _streak(x, y, z, vx, vy, vz, delay, life, c1, c2, size, drag, grav, dur, dens, bleed) {
    // 用户裁定「尾巴短一些也没事」⇒ 时长统一 ×streakDurScale ⇒ 间距变小 ⇒ 笔触更细
    const scaled = dur * FIREWORK_FX.streakDurScale;
    const n = Math.max(2, Math.min(FIREWORK_FX.maxStreakSamples, Math.round(scaled / STREAK_DT)));
    const dt = scaled / (n - 1);   // 相邻采样点的**实际**时间差（不是 STREAK_DT —— n 被钳过）
    for (let j = 0; j < n; j++) {
      this._put({
        pos: [x, y, z], vel: [vx, vy, vz],
        spawn: delay + j * dt, life,
        c1, c2, size, drag, gravity: grav,
        bleed, dens: dens * (1 - j / (n - 1)), streakDt: dt,
      });
    }
  }

  /** 飞溅的颜料点（例子 `splash`）：多数很小、少数较大，飞得比主花更远。 */
  _splash(x, y, z, c1, c2, sp, n) {
    const S = FIREWORK_FX.worldScale;
    for (let i = 0; i < n; i++) {
      const d = randDir(this._rand);
      const s = sp * (0.55 + 0.9 * this._rand()) * S;
      const r = this._rand();
      this._put({
        pos: [x, y, z], vel: [d[0] * s, d[1] * s, d[2] * s],
        spawn: this._rand() * 0.06, life: 0.6 + this._rand() * 0.9,
        c1, c2, size: (0.35 + r * r * 1.5) * S, drag: 2.2, gravity: 7,
        bleed: 0.25 + this._rand() * 0.5, dens: 1.3, seed: this._rand(),
      });
    }
  }

  /** 爆心的一团湿晕（例子 `flash`）。 */
  _flash(x, y, z, c) {
    const S = FIREWORK_FX.worldScale;
    const w = [c[0] * 0.35 + 0.65, c[1] * 0.35 + 0.63, c[2] * 0.35 + 0.6];
    for (let i = 0; i < 3; i++) {
      const d = randDir(this._rand);
      const s = (1 + this._rand() * 3) * S;
      this._put({
        pos: [x, y, z], vel: [d[0] * s, d[1] * s, d[2] * s],
        spawn: 0, life: 0.22 + this._rand() * 0.18,
        c1: w, c2: c, size: (6 + this._rand() * 4) * S, drag: 3, gravity: 0,
        bleed: 5, dens: 0.7, seed: this._rand(),
      });
    }
  }

  /**
   * 一次爆炸（例子 `explode` 的 7 种花型逐条移植）。
   * @param {number} x @param {number} y @param {number} z
   * @param {string} type 花型名
   * @param {readonly [number[], number[]]} pair 颜料对
   */
  burst(x, y, z, type, pair) {
    const S = FIREWORK_FX.worldScale;
    const [c1, c2] = pair;
    const PIG = FIREWORK_PIG;
    switch (type) {
      case 'chrysanthemum':
        for (let i = 0; i < 170; i++) {
          const d = randDir(this._rand), s = 40 * (0.85 + 0.22 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.03,
            2.3 + this._rand() * 0.7, c1, PIG.gold, 0.55 * S, 1.7 + this._rand() * 0.2, 6.5, 0.95, 1.2, 0.35);
        }
        this._splash(x, y, z, c1, c2, 52, 36);
        break;
      case 'willow':
        for (let i = 0; i < 100; i++) {
          const d = randDir(this._rand), s = 23 * (0.7 + 0.5 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.05,
            3.4 + this._rand() * 0.9, PIG.gold, PIG.orange, 0.5 * S,
            0.95 + this._rand() * 0.15, 5.5, 2.1, 1.1, 0.3);
        }
        this._splash(x, y, z, PIG.gold, PIG.orange, 30, 24);
        break;
      case 'ring': {
        const tilt = (this._rand() - 0.5) * 1.3, yaw = this._rand() * Math.PI;
        const ct = Math.cos(tilt), st = Math.sin(tilt), cy = Math.cos(yaw), sy = Math.sin(yaw);
        for (let i = 0; i < 90; i++) {
          const a = (i + this._rand() * 0.5) / 90 * 6.2831853, s = 37 * (0.96 + 0.08 * this._rand()) * S;
          const rx = Math.cos(a), ry = Math.sin(a) * ct, rz = Math.sin(a) * st;
          this._streak(x, y, z, (rx * cy + rz * sy) * s, ry * s, (-rx * sy + rz * cy) * s, 0,
            1.9 + this._rand() * 0.4, c1, c2, 0.6 * S, 2.0, 4, 0.5, 1.4, 0.5);
        }
        for (let i = 0; i < 70; i++) {
          const d = randDir(this._rand), s = 17 * (0.8 + 0.4 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.03,
            1.5 + this._rand() * 0.5, c2, c1, 0.55 * S, 2.4, 4, 0.3, 1.3, 0.5);
        }
        this._splash(x, y, z, c1, c2, 50, 30);
        break;
      }
      case 'palm': {
        const arms = 7 + ((this._rand() * 3) | 0);
        for (let a = 0; a < arms; a++) {
          const d = randDir(this._rand);
          d[1] = Math.abs(d[1]) * 0.9 + 0.1;
          const dl = Math.hypot(d[0], d[1], d[2]);
          for (let j = 0; j < 12; j++) {
            const s = 42 * (0.45 + 0.55 * j / 11) * (0.95 + 0.1 * this._rand()) * S;
            const jx = (this._rand() - 0.5) * 0.06, jy = (this._rand() - 0.5) * 0.06, jz = (this._rand() - 0.5) * 0.06;
            this._streak(x, y, z, (d[0] / dl + jx) * s, (d[1] / dl + jy) * s, (d[2] / dl + jz) * s, 0,
              2.6 + this._rand() * 0.6, PIG.gold, c1, 0.95 * S, 1.5, 8, 1.5, 1.7, 0.35);
          }
        }
        for (let i = 0; i < 46; i++) {
          const d = randDir(this._rand), s = 13 * (0.6 + 0.6 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.04,
            1.6 + this._rand() * 0.6, c1, PIG.gold, 0.6 * S, 2.4, 5, 0.35, 1.4, 0.5);
        }
        this._splash(x, y, z, PIG.gold, c1, 56, 30);
        break;
      }
      case 'double':
        for (let i = 0; i < 160; i++) {
          const d = randDir(this._rand), s = 43 * (0.85 + 0.22 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.03,
            2.3 + this._rand() * 0.6, c1, c1, 0.66 * S, 2.1, 5, 0.45, 1.6, 0.5);
        }
        for (let i = 0; i < 120; i++) {
          const d = randDir(this._rand), s = 23 * (0.85 + 0.25 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, 0.05 + this._rand() * 0.03,
            2.0 + this._rand() * 0.6, c2, PIG.WHITE, 0.6 * S, 2.5, 4, 0.45, 1.5, 0.5);
        }
        this._splash(x, y, z, c1, c2, 54, 40);
        break;
      case 'crackle':
        for (let i = 0; i < 200; i++) {
          const d = randDir(this._rand), s = 39 * (0.8 + 0.32 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.03,
            2.1 + this._rand() * 0.7, c1, c2, 0.62 * S, 2.2 + this._rand() * 0.3, 5.5, 0.45,
            i % 5 < 3 ? 1.6 : 1.0, 0.5);
        }
        for (let i = 0; i < 22; i++) {
          const d = randDir(this._rand), rr = (9 + this._rand() * 11) * S;
          const tb = 0.8 + this._rand() * 0.9;
          const px = x + d[0] * rr, py = y + d[1] * rr, pz = z + d[2] * rr;
          for (let j = 0; j < 10; j++) {
            const d2 = randDir(this._rand), s = (4 + this._rand() * 5) * S;
            this._put({
              pos: [px, py, pz], vel: [d2[0] * s, d2[1] * s, d2[2] * s],
              spawn: tb, life: 0.22 + this._rand() * 0.25,
              c1: PIG.WHITE, c2, size: 0.6 * S, drag: 4, gravity: 2,
              bleed: 0.3, dens: 1.5, seed: this._rand(),
            });
          }
        }
        this._splash(x, y, z, c1, c2, 50, 40);
        break;
      default:   // peony
        for (let i = 0; i < 230; i++) {
          const d = randDir(this._rand), s = 40 * (0.8 + 0.32 * this._rand()) * S;
          this._streak(x, y, z, d[0] * s, d[1] * s, d[2] * s, this._rand() * 0.03,
            2.0 + this._rand() * 0.8, c1, c2, 0.64 * S, 2.2 + this._rand() * 0.3, 5.5, 0.45, 1.5, 0.5);
        }
        this._splash(x, y, z, c1, c2, 52, 44);
    }
    this._flash(x, y, z, c1);
    this._explosions++;
    this._lastEmitAt = this._time;
    this.mesh.visible = true;
  }

  /**
   * 升空尾迹的**一粒**火花（由 `FireworkSystem` 每飞 `trailSpacing` 格调一次）。
   * ☠️ **旧的实现是在起飞时一次性撒一根 14 粒的静柱**（间距 0.5 格、粒径 0.21 格
   * ⇒ 间距/粒径 = 2.38 ⇒ 必然断开）且只盖 6.5 格 —— 用户 2026-12-06 截图报告的
   * 「轨迹是离散点」就是它。现在改为**跟随火箭逐格发射**：
   *   · 间距 0.1 格 vs 粒径 0.24 格 ⇒ 相邻两粒重叠 0.14 格 ⇒ 连续；
   *   · 覆盖整条升空路径（18~32 格），不再只盖底部一小段。
   *
   * ## 长度（用户 2026-12-06 裁定）
   *
   * 「轨迹痕迹的长度有点太长了，缩短为原来的三分之一左右，轨迹的长度也可以是一个随机值」。
   * 可见长度 = **寿命 × 升空速度**，故寿命由 `pickTrailLife(rand)` 给（随机、长短错落），
   * 旧值 0.5~1.0s × 14 = 7~14 格 → 新值 0.26~0.52s × 9 = **2.3~4.7 格**（≈1/3）。
   *
   * ☠️ **寿命由调用方（`FireworkSystem`）按火箭随机一次并传入，本方法不得再随机。**
   * 逐粒随机会让存活集合不均匀（实测最大空隙 1.0 格）⇒ 尾迹出现瞬时缺口。
   * 「随机长度」必须落在**整条尾迹**上（一发长一发短）。
   * @param {number} x @param {number} y @param {number} z
   * @param {number} life 整条尾迹共用的寿命（秒）
   */
  trail(x, y, z, life) {
    const S = FIREWORK_FX.worldScale;
    const PIG = FIREWORK_PIG;
    const size = FIREWORK.trailSize * (0.9 + this._rand() * 0.2);
    const index = this._cursor;
    this._put({
      pos: [x, y, z],
      // 横向轻微抖动 + 向下的初速（例子的沿途火花：飞得比火箭慢、随后下坠）
      vel: [(this._rand() - 0.5) * 1.2 * S, (-0.6 - this._rand() * 1.4) * S,
        (this._rand() - 0.5) * 1.2 * S],
      spawn: 0,
      life,
      c1: PIG.gold, c2: PIG.orange,
      // ⚠️ 粒径必须 ≥ 间距的 2 倍（FIREWORK.trailSpacing 的 2.4 倍）—— 见文件头连续性判据
      size,
      drag: 2.6, gravity: 4, bleed: 0.6, dens: 0.9, streakDt: 0,
    });
    /**
     * 测试钩子：记下**这一粒确实是升空尾迹**（槽位 + 出生参数）。
     * ☠️ **不可靠几何特征反推**（实测踩过）：按 `size ≥ 0.2` / 出生点 x/z 过滤会同时
     * 命中爆炸的 `splash`（粒径可达 0.555）与 `flash`（几格大），量出来的是别的粒子群。
     * 这里直接登记槽位 ⇒ 探针能精确读回「尾迹且仅尾迹」。
     */
    if (this._trailLog) this._trailLog.push({ index, y, life, size, at: this._time });
    this._lastEmitAt = this._time;
    this.mesh.visible = true;
  }

  /**
   * @param {number} dt 秒
   */
  update(dt) {
    if (!Number.isFinite(dt) || dt < 0) return;
    this._time += dt;
    // 时间轴取模保 float32 精度（粒子寿命远小于周期 ⇒ 不会「复活」）
    if (this._time > TIME_PERIOD) this._time -= TIME_PERIOD;
    this.uniforms.uTime.value = this._time;

    if (this._dirty) {
      this._dirty = false;
      for (const name of Object.values(FIREWORK_ATTR)) this._attrs[name].needsUpdate = true;
    }
    // 空闲即隐藏 mesh：draw call 回基线，且不进透明排序列表
    if (this.mesh.visible && this._time - this._lastEmitAt > FIREWORK_FX.idleSeconds) {
      this.mesh.visible = false;
    }
  }

  dispose() {
    this.scene.remove(this.mesh);
    this._geometry.dispose();
    this._material.dispose();
    this.meshes.length = 0;
  }
}

export { FIREWORK_TYPES, FIREWORK_PAIRS };
