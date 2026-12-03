// src/render/blade-sweep.js — 焰魔挥刀轨迹：**剑身扫掠面**（v3.72）
//
// 用户 2026-12-03：「给焰魔的刀批砍的动作的刀的挥动的轨迹加一个特效……增加炫酷的效果」。
// 三项裁定：只做 `swing` + `spin`（剑阵下劈不做）/ 剑身扫掠面 / 金橙火焰色。
// 设计稿 `docs/superpowers/specs/2026-12-03-ignis-blade-sweep-design.md`。
//
// ## 做什么
//
// 每帧从**已发布的焰魔骨骼姿态**读剑根/剑尖两点，与上一帧的对应两点连成一个四边形，
// 写进一个短命 quad 环形缓冲；每片按年龄淡出。读作「刀扫过空间留下的一片刀光」。
//
// ## ⚠️⚠️ 不自己采样动画（红线 1）
//
// 姿态的唯一权威是 `IgnisRenderer._syncOne` 本帧写好的骨骼。本渲染器只**读**
// `inst.mesh`（`applyBoneTransform` + `matrixWorld`），不碰 state、不调 sample*。
// ⇒ **必须在 `ignisRenderer.sync()` 之后调**，否则读到上一帧的骨骼矩阵。
//
// ## 与被否的两个方案的关键差异（实测依据在 config 文件头）
//
//   · **不是剑尖一条拖尾**（方案 B）：那样读作「一条火线」而不是刀光扇面；
//   · **不是固定圆心的扇形**（方案 C）：剑柄自己在动（`swing` 单帧 1.719 格 /
//     `spin` 3.153 格）⇒ 固定圆心与真实刀路错开。
//
// ## 三条池化硬约束（与 flame-sigil / fire-ring / spike-fx 同口径）
//
//   · 空闲时全部 mesh `visible=false` —— 否则恒增 draw call，且常驻透明 mesh 会进
//     透明排序列表干扰水面绘制顺序不变式（`water-order.spec.mjs` 守）；
//   · 每帧零分配：临时向量/包络对象都是模块级常量；
//   · 时间基准 `performance.now()`，禁 `Date.now()`。
//
// ## ⚠️⚠️ 两个「历史状态」坑（与 prevY / knock / transition 同一类）
//
//   ① **实例复用给新实体时必须清 prev**：`sync` 按 list 下标分配实例，焰魔死亡后实例
//      隐藏但 prev 残留 ⇒ 新焰魔在几百格外重召时，第一帧会与上一只的端点连成一个
//      **横跨地图的巨型 quad**。故 `inst.entityId` 变了就清历史（且不发射）。
//   ② **速度门不过时也要更新 prev**：否则慢动作段（收势 ~10 格/s）累积成一个
//      0.7s 前的端点，下一次快动作会连出超长 quad。
//
// **主线程专用**：构造 BufferGeometry / NodeMaterial 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import {
  IGNIS_BLADE_SWEEP as FX, BLADE_SWEEP_KINDS,
  bladeSweepAlphaAt, bladeSweepEmits, bladeSweepQuad, bladeSweepEndpoints,
} from './blade-sweep-config.js';
import { createBladeSweepMaterial } from './blade-sweep-material.js';

/** 每片 quad 的顶点数（两个三角共 6 个索引，但顶点只 4 个） */
const VERTS_PER_QUAD = 4;

/** 模块级临时载体（每帧零分配） */
const _ep = {
  root: [0, 0, 0], tip: [0, 0, 0],
  rootLocal: [0, 0, 0], tipLocal: [0, 0, 0],
  rootIndex: 0, tipIndex: 0,
};
const _tmp = { root: new THREE.Vector3(), tip: new THREE.Vector3() };
const _env = { alpha: 0, visible: false, done: false };
const _quad = { a0: [0, 0, 0], a1: [0, 0, 0], b0: [0, 0, 0], b1: [0, 0, 0] };

/**
 * 造一条轨迹的几何：`quadsPerTrail` 片四边形，逐顶点携带剑轴两端 + 侧向 + 年龄 + 沿轴位置。
 *
 * ⚠️ **`position` 属性必须存在**（three 用它定顶点数与 drawRange），但**不参与摆放** ——
 * 真实位置由 `aInner/aOuter` 在 `vertexNode` 里算（口径 ①：`positionNode` 的返回值会被
 * `modelViewMatrix` 再乘一次）。这里把它填成 inner 点，只为让包围盒有个合理值。
 *
 * ⚠️ **`boundingSphere` 取 1e4 + `frustumCulled=false` 双保险**：顶点是世界坐标而
 * mesh 自身在原点，正常包围球会让它被误剔除（同 tracer / spike-fx / storm-lance 口径）。
 *
 * @param {number} quads 片数
 * @returns {THREE.BufferGeometry}
 */
function createSweepGeometry(quads) {
  const n = Math.max(1, Math.round(quads)) * VERTS_PER_QUAD;
  const geometry = new THREE.BufferGeometry();
  const mk = (name, itemSize) => {
    const attr = new THREE.BufferAttribute(new Float32Array(n * itemSize), itemSize);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
    return attr;
  };
  mk('position', 3);
  mk('aInner', 3);
  mk('aOuter', 3);
  mk('aSide', 1);
  mk('aAge', 1);
  mk('aAlong', 1);

  // 索引：每片 4 顶点 → 2 三角。顶点序 = [a0(-1), a1(-1), b1(+1), b0(+1)]
  // ⚠️ 这里的 ±1 是**时间方向的两侧**（上一帧 / 本帧），不是带宽方向；
  // 带宽方向由 aSide 给（每片 4 顶点分别是 -1,-1,+1,+1 的两组）。
  const index = new Uint16Array(Math.max(1, Math.round(quads)) * 6);
  for (let q = 0; q < Math.max(1, Math.round(quads)); q++) {
    const v = q * VERTS_PER_QUAD;
    const o = q * 6;
    index[o + 0] = v; index[o + 1] = v + 1; index[o + 2] = v + 2;
    index[o + 3] = v; index[o + 4] = v + 2; index[o + 5] = v + 3;
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geometry;
}

/**
 * 焰魔挥刀轨迹渲染器（逐焰魔一条轨迹，每条一个 mesh + 一组 uniform）。
 *
 * ⚠️ **为什么逐条一个 mesh 而不是一个全局池**：uniform（种子/时钟）逐条不同，
 * 而 TSL 的 `Fn` 体惰性求值 ⇒ 共享一组会让两只焰魔的火舌形状完全同步
 * （`fire-ring-material.js` 文件头记的同一实测坑）。两条 mesh 的成本可忽略
 * （各 128 顶点），且空闲时都 `visible=false`。
 */
export class BladeSweepRenderer {
  /**
   * @param {{scene:THREE.Scene, asset:object, maxActive?:number}} deps
   *   `asset` = `loadIgnisAsset()` 的结果（剑的顶点与骨骼已在里面，零重烘）。
   *   ⚠️ 缺省容量**从 `IGNIS.maxAlive` 派生**（不硬编码 2）。
   */
  constructor({ scene, asset, maxActive = FX.maxActive }) {
    this.scene = scene;
    this.asset = asset;
    this.maxActive = maxActive;
    this._trails = [];
    this._geos = [];
    this._mats = [];
    for (let i = 0; i < maxActive; i++) this._trails.push(this._makeTrail(i));
    /** 供水面倒影的 hidden 列表展开（与 fireRing / spikeFx 同口径） */
    this.meshes = this._trails.map((t) => t.mesh);
    /** 本帧发射了几片（测试钩子：验证实例复用后第一帧不发射） */
    this.emittedThisFrame = 0;
  }

  _makeTrail(slot) {
    const geometry = createSweepGeometry(FX.quadsPerTrail);
    this._geos.push(geometry);
    const { sweep: material, uniforms } = createBladeSweepMaterial();
    this._mats.push(material);
    uniforms.uSeed.value = slot * 37.13 + 11.7;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `ignis:blade-sweep-${slot}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = FX.renderOrder;
    mesh.visible = false;
    this.scene.add(mesh);
    return {
      mesh,
      geometry,
      uniforms,
      /** 环形缓冲写指针 */
      next: 0,
      /** 逐片出生时刻（ms）；`-1` = 空槽 */
      bornAt: new Float64Array(FX.quadsPerTrail).fill(-1),
      /** 上一帧的端点（`null` = 无历史，不得发射） */
      prev: null,
      /** 上一帧的时间戳（ms） */
      prevAt: -1,
      /** 当前占用本条轨迹的实体 id（`null` = 空闲） */
      entityId: null,
    };
  }

  /** 池容量（= draw call 上限） */
  get capacity() { return this._trails.length; }

  /** 活跃片数（全部轨迹合计，测试钩子） */
  get activeCount() {
    let n = 0;
    for (const t of this._trails) {
      for (let i = 0; i < t.bornAt.length; i++) if (t.bornAt[i] >= 0) n++;
    }
    return n;
  }

  /** 是否有任何东西在画（测试钩子） */
  get active() { return this.activeCount > 0; }

  /**
   * 当前所有活跃片里最长的对角线跨度（格，测试钩子）。
   *
   * ⚠️ 它专抓「实例复用不清历史」与「慢帧累积」两个坑：正常片远小于剑长量级，
   * 而跨地图 quad 会是几百格。读的是**真实写进几何的顶点**，不是内部记录
   * （只断言内部量会漏掉「算对了但没写进缓冲」）。
   *
   * @returns {number}
   */
  maxQuadSpan() {
    let max = 0;
    for (const t of this._trails) {
      const inner = t.geometry.getAttribute('aInner');
      const outer = t.geometry.getAttribute('aOuter');
      for (let q = 0; q < FX.quadsPerTrail; q++) {
        if (t.bornAt[q] < 0) continue;
        const v = q * VERTS_PER_QUAD;
        // 四角：a0(inner,-1) a1(outer,-1) b1(outer,+1) b0(inner,+1)
        const pts = [];
        for (let k = 0; k < VERTS_PER_QUAD; k++) {
          const useOuter = (k === 1 || k === 2);
          const a = useOuter ? outer : inner;
          pts.push([a.getX(v + k), a.getY(v + k), a.getZ(v + k)]);
        }
        for (let i = 0; i < pts.length; i++) {
          for (let j = i + 1; j < pts.length; j++) {
            const d = Math.hypot(
              pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]);
            if (d > max) max = d;
          }
        }
      }
    }
    return max;
  }

  /**
   * 与当前焰魔集合对齐：读已发布的骨骼端点，过速度门就留一片刀光。
   *
   * ⚠️⚠️ **必须在 `ignisRenderer.sync()` 之后调**（那时骨骼矩阵才是本帧的）。
   * ⚠️ **常态零分配门控由调用方负责**（`game.js` 用 `entities.count(IGNIS_TYPE)`）；
   * 本方法自己也早退：`renderer` 缺失 / 列表空 ⇒ 直接返回。
   *
   * @param {{instances:Array}|null} ignisRenderer 焰魔渲染器（只读它的 instances）
   * @param {Array<{id:string, state:{attackKind:string|null, attackAnimT:number}}>} entities
   * @param {number} nowMs `performance.now()` 基准
   */
  sync(ignisRenderer, entities, nowMs) {
    this.emittedThisFrame = 0;
    if (!ignisRenderer || !Array.isArray(ignisRenderer.instances)) return;
    if (!Number.isFinite(nowMs)) return;
    const list = entities || [];
    const used = new Set();
    for (let i = 0; i < list.length && i < this._trails.length; i++) {
      const entity = list[i];
      const inst = ignisRenderer.instances[i];
      if (!inst || !inst.mesh) continue;
      const trail = this._trails[i];
      used.add(i);
      // ⚠️ 实例复用给新实体：清历史（否则连出跨地图巨型 quad），且本帧不发射
      if (trail.entityId !== entity.id) {
        trail.entityId = entity.id;
        trail.prev = null;
        trail.prevAt = -1;
      }
      const st = entity.state;
      const attacking = Number.isFinite(st.attackAnimT) && st.attackAnimT > 0
        && BLADE_SWEEP_KINDS.includes(st.attackKind);
      if (!attacking) {
        // 非攻击态 / 别的招：清历史（下次起手从零开始，不与上一次的收势相连）
        trail.prev = null;
        trail.prevAt = -1;
        continue;
      }
      const ep = bladeSweepEndpoints(inst.mesh, this.asset, _ep, _tmp);
      // ⚠️ **prev 必须无条件更新**（门不过时也更新）—— 否则慢动作段累积成大跳。
      // 用 trail 自己的数组承载（_ep 是模块级复用对象，不能直接持有）。
      const dt = trail.prevAt >= 0 ? (nowMs - trail.prevAt) / 1000 : 0;
      if (trail.prev && bladeSweepEmits(trail.prev, ep, dt, FX)) {
        this._emit(trail, trail.prev, ep, nowMs);
      }
      if (!trail.prev) {
        trail.prev = { root: [0, 0, 0], tip: [0, 0, 0] };
      }
      for (let k = 0; k < 3; k++) {
        trail.prev.root[k] = ep.root[k];
        trail.prev.tip[k] = ep.tip[k];
      }
      trail.prevAt = nowMs;
    }
    // 未用到的轨迹清历史（实体消失 / 顺序变化）；已在飞的片让它自然衰亡
    for (let i = 0; i < this._trails.length; i++) {
      if (used.has(i)) continue;
      const t = this._trails[i];
      t.entityId = null;
      t.prev = null;
      t.prevAt = -1;
    }
  }

  /**
   * 写一片四边形进环形缓冲（CPU 只写剑轴两端，宽度朝向全在 GPU）。
   *
   * 顶点序与 `createSweepGeometry` 的索引约定一致：
   *   v+0 = a0（上一帧 inner，side −1）
   *   v+1 = a1（上一帧剑尖，side −1）
   *   v+2 = b1（本帧剑尖，side +1）
   *   v+3 = b0（本帧 inner，side +1）
   *
   * ⚠️ **`aAlong` 是「沿剑轴」而不是「沿时间」**：inner=0 / 剑尖=1，
   * 片元用它做火舌流场与宽度剖面。时间方向由 `aSide` 承担。
   */
  _emit(trail, prev, cur, nowMs) {
    const q = bladeSweepQuad(prev, cur, FX);
    // 复用模块级载体的四个数组（bladeSweepQuad 每次新建 ⇒ 拷进来后不再持有）
    for (let k = 0; k < 3; k++) {
      _quad.a0[k] = q.a0[k]; _quad.a1[k] = q.a1[k];
      _quad.b0[k] = q.b0[k]; _quad.b1[k] = q.b1[k];
    }
    const slot = trail.next;
    trail.next = (slot + 1) % FX.quadsPerTrail;
    trail.bornAt[slot] = nowMs;
    const g = trail.geometry;
    const pos = g.getAttribute('position');
    const inner = g.getAttribute('aInner');
    const outer = g.getAttribute('aOuter');
    const side = g.getAttribute('aSide');
    const along = g.getAttribute('aAlong');
    const age = g.getAttribute('aAge');
    const v = slot * VERTS_PER_QUAD;
    const corners = [_quad.a0, _quad.a1, _quad.b1, _quad.b0];
    const inners = [_quad.a0, _quad.a0, _quad.b0, _quad.b0];
    const outers = [_quad.a1, _quad.a1, _quad.b1, _quad.b1];
    const sides = [-1, -1, 1, 1];
    const alongs = [0, 1, 1, 0];
    for (let k = 0; k < VERTS_PER_QUAD; k++) {
      const c = corners[k];
      const ii = inners[k];
      const oo = outers[k];
      pos.setXYZ(v + k, c[0], c[1], c[2]);
      inner.setXYZ(v + k, ii[0], ii[1], ii[2]);
      outer.setXYZ(v + k, oo[0], oo[1], oo[2]);
      side.setX(v + k, sides[k]);
      along.setX(v + k, alongs[k]);
      age.setX(v + k, 1);
    }
    for (const name of ['position', 'aInner', 'aOuter', 'aSide', 'aAlong', 'aAge']) {
      g.getAttribute(name).needsUpdate = true;
    }
    trail.uniforms.uTime.value = nowMs / 1000;
    trail.mesh.visible = true;
    this.emittedThisFrame++;
  }

  /**
   * 每帧推进：逐片算年龄包络写 `aAge`，到期回收，全死则 `visible=false`。
   * @param {number} nowMs `performance.now()` 基准
   */
  update(nowMs) {
    if (!Number.isFinite(nowMs)) return;
    const tSec = nowMs / 1000;
    for (const t of this._trails) {
      t.uniforms.uTime.value = tSec;
      const age = t.geometry.getAttribute('aAge');
      let live = 0;
      let dirty = false;
      for (let q = 0; q < FX.quadsPerTrail; q++) {
        const born = t.bornAt[q];
        if (born < 0) continue;
        const env = bladeSweepAlphaAt(nowMs - born, FX, _env);
        const v = q * VERTS_PER_QUAD;
        if (env.done) {
          t.bornAt[q] = -1;
          for (let k = 0; k < VERTS_PER_QUAD; k++) age.setX(v + k, 0);
          dirty = true;
          continue;
        }
        for (let k = 0; k < VERTS_PER_QUAD; k++) age.setX(v + k, env.alpha);
        dirty = true;
        if (env.visible) live++;
      }
      if (dirty) age.needsUpdate = true;
      // ⚠️ 零活跃必须隐藏（draw call 归零 + 不干扰水面透明排序）
      t.mesh.visible = live > 0;
    }
  }

  dispose() {
    for (const t of this._trails) this.scene.remove(t.mesh);
    for (const g of this._geos) g.dispose();
    for (const m of this._mats) m.dispose();
    this._trails.length = 0;
    this._geos.length = 0;
    this._mats.length = 0;
    this.meshes.length = 0;
  }
}