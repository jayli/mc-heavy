// src/tests/test-blade-sweep.js — 焰魔挥刀轨迹（刀光扫掠面，Tier 1，v3.72）
//
// 用户 2026-12-03：「给焰魔的刀批砍的动作的刀的挥动的轨迹加一个特效……增加炫酷的效果」。
// 三项裁定：只做 `swing` + `spin`（剑阵下劈不做）/ 剑身扫掠面 / 金橙火焰色。
// 设计稿 `docs/superpowers/specs/2026-12-03-ignis-blade-sweep-design.md`。
//
// ## 本文件覆盖「数值全绿而画面全错」的六个失效形态
//
//   ① **端点没经真实 skinning / 漏乘 matrixWorld** ⇒ 再乘一次手写骨骼链偏 **2.0768 格**、
//      完全不做 skinning 偏 **3.0861 格**、漏乘 matrixWorld 偏 **0.0481 格**（= 脚底补偿量）。
//      ☠️ **初稿写的「用错骨骼会偏 2.2354 格」已被实测推翻**：两根骨骼的 skinning 矩阵
//      （boneWorld × boneInverse）全程恒等（最大差 1.110e-16）—— `sword_blade` 从不被动画
//      驱动，bind 关系被 boneInverse 约掉。那个 2.2354 出自一个漏了 `−R·pivot` 项的手写
//      探针（与 roadmap v3.01 记过的同类错误）。各用自己盒的下标仍是正确写法，
//      但**不得声称它是偏差修复** —— 那样写出的判据恒真。
//   ② **发射门用 quad 面积而不是剑尖速度** ⇒ 面积 ∝ dt，120fps 下每片面积只有 30fps 的
//      1/4（实测峰值 3.86 → 1.17 格²）⇒ 高帧率下刀光变淡甚至消失，而「有 quad 在画」全绿。
//   ③ **收势段也发光** ⇒ 读作「剑一直在发光」而不是「挥刀留下的轨迹」。
//   ④ **实例复用不清历史** ⇒ 新焰魔出生第一帧与上一只的端点连成横跨地图的巨型 quad。
//   ⑤ **另写一套橙色 / 另写一套火舌常量** ⇒ 与法阵/火圈的火色相漂移（红线 1）。
//   ⑥ **零活跃仍 visible=true** ⇒ 恒增 draw call 且进透明排序列表干扰水面顺序不变式。
//
// ⚠️ GPU 侧（TSL 在 GPU 求值）本文件证明不了 ⇒ 由 `tests/ignis-fx.spec.mjs` 的
// Tier 4 像素实测兜住（差分暖色 + 藏掉焰魔本体 + 朝向用几何投影面积不用像素）。
//
// ⚠️ 本文件的辅助复算**独立于被测实现**：自己扫 raw 顶点算 bbox、自己写四元数数学，
// 不 import 被测模块的内部函数 —— 两侧共用同一个错误假设会得出「一致」的假结论。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, AssertionError } from './assert.js';
import { IGNIS, IGNIS_ATTACKS } from '../entities/ignis/ignis-config.js';
import { CINDER_FX } from '../render/cinder-fall-config.js';
import { FIRE_RING } from '../render/fire-ring-config.js';
import { selectBladeBoxes } from '../render/spike-blade-geometry.js';
import { sampleIgnisAttack } from '../render/ignis-model.js';
import {
  IGNIS_BLADE_SWEEP, bladeSweepAlphaAt, bladeSweepEmits, bladeSweepQuad,
  bladeSweepEndpoints, BLADE_SWEEP_KINDS,
} from '../render/blade-sweep-config.js';
import { BladeSweepRenderer } from '../render/blade-sweep.js';

/** assert.js 没有 assertClose（AGENTS.md 已记），本文件自带 */
function assertClose(actual, expected, eps, msg = '') {
  if (!(Math.abs(actual - expected) <= eps)) {
    throw new AssertionError(`${msg ? msg + ': ' : ''}Expected ~${expected} (±${eps}), got ${actual}`);
  }
}

let cachedAsset = null;
async function loadAsset() {
  if (cachedAsset) return cachedAsset;
  const r = await fetch(new URL('../../assets/ignis/ignis.json', import.meta.url));
  cachedAsset = await r.json();
  return cachedAsset;
}

/** BoxGeometry 每盒 24 顶点（three 的 buildPlane 六面各 4 顶点） */
const VERTS_PER_BOX = 24;

/**
 * 剑身两盒的 bind bbox（**独立复算**：自己扫 skinIndex 选 z 跨度最大盒，
 * 不用被测模块的 `bladeSweepEndpoints`）。
 */
function bladeBboxIndependent(asset) {
  const names = asset.bones.map((b) => b.name);
  const pos = asset.geometry.position;
  const si = asset.geometry.skinIndex;
  const pick = (boneName) => {
    const bi = names.indexOf(boneName);
    const boxes = [];
    for (let s = 0; s < pos.length / 3; s += VERTS_PER_BOX) {
      if (si[s * 4] !== bi) continue;
      let z0 = Infinity; let z1 = -Infinity;
      for (let i = s; i < s + VERTS_PER_BOX; i++) {
        const z = pos[i * 3 + 2];
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
      boxes.push({ start: s, span: z1 - z0 });
    }
    return boxes.reduce((p, q) => (q.span > p.span ? q : p)).start;
  };
  const starts = [pick('sword'), pick('sword_blade')];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const s of starts) {
    for (let i = s; i < s + VERTS_PER_BOX; i++) {
      for (let k = 0; k < 3; k++) {
        const v = pos[i * 3 + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
  }
  return { min, max, starts };
}

/**
 * 造一副与 `IgnisRenderer._makeInstance` 同口径的骨架 + SkinnedMesh（测试夹具）。
 * ⚠️ 刻意不复用渲染器的实例 —— 那会让「渲染器写错骨骼」与本夹具一起错。
 */
function makeRig(asset) {
  const bones = asset.bones.map((b) => {
    const o = new THREE.Bone();
    o.position.set(b.localPosition[0], b.localPosition[1], b.localPosition[2]);
    o.quaternion.set(b.bindQuaternion[0], b.bindQuaternion[1],
      b.bindQuaternion[2], b.bindQuaternion[3]);
    return o;
  });
  for (let i = 0; i < bones.length; i++) {
    const p = asset.bones[i].parentIndex;
    if (p !== -1) bones[p].add(bones[i]);
  }
  const g = asset.geometry;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.position, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(g.skinIndex, 4));
  const weight = new Float32Array(g.skinIndex.length);
  for (let i = 0; i < weight.length; i += 4) weight[i] = 1;
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  geo.setIndex(g.index);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.position.set(0, asset.metrics.feetOffsetY, 0);
  const pivot = new THREE.Group();
  pivot.add(mesh);
  pivot.updateMatrixWorld(true);
  const bindQ = asset.bones.map((b) => b.bindQuaternion.slice());
  const piv = asset.bones.map((b) => (b.pivot || [0, 0, 0]).slice());
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  return {
    mesh,
    pivot,
    bones,
    /** 按 `IgnisRenderer._syncOne` 逐条同口径发布一帧姿态 */
    publish(anim, t) {
      const deltas = sampleIgnisAttack(anim, t);
      for (const [bi, d] of deltas) {
        const bone = bones[bi];
        const bq = bindQ[bi];
        bone.quaternion.set(bq[0], bq[1], bq[2], bq[3]);
        bone.quaternion.multiply(_q.set(d.rot[0], d.rot[1], d.rot[2], d.rot[3]));
        const p = piv[bi];
        _p.set(p[0], p[1], p[2]).applyQuaternion(bone.quaternion);
        bone.position.set(p[0] - _p.x + d.pos[0], p[1] - _p.y + d.pos[1], p[2] - _p.z + d.pos[2]);
      }
      pivot.updateMatrixWorld(true);
      mesh.skeleton.update();
    },
    dispose() {
      geo.dispose();
      mesh.material.dispose();
    },
  };
}

/** 逐帧扫一条动画，返回每帧的世界端点（用被测的 `bladeSweepEndpoints`） */
function scanClip(asset, rig, key, dt) {
  const anim = asset.animations[key];
  const dur = anim.frameCount / anim.fps;
  const n = Math.ceil(dur / dt);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = Math.min(i * dt, dur - 1e-6);
    rig.publish(anim, t);
    const ep = bladeSweepEndpoints(rig.mesh, asset);
    out.push({ t, root: ep.root.slice(), tip: ep.tip.slice() });
  }
  return out;
}

/** 相邻帧对里「过速度门」的那些帧的 t（发射时刻） */
function emitTimes(frames, cfg = IGNIS_BLADE_SWEEP) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].t - frames[i - 1].t;
    if (bladeSweepEmits(frames[i - 1], frames[i], dt, cfg)) out.push(frames[i].t);
  }
  return out;
}

/** 把发射时刻按连续性分簇（间隔 > 1.6 帧算断开） */
function clusters(times, dt) {
  const out = [];
  for (const t of times) {
    const last = out[out.length - 1];
    if (last && t - last[last.length - 1] < dt * 1.6) last.push(t);
    else out.push([t]);
  }
  return out;
}

// ==================== 常量与跨模块等式（红线 1） ====================

test('blade sweep: 常量冻结，池容量派生自 IGNIS.maxAlive（不写第二份）', () => {
  assertTrue(Object.isFrozen(IGNIS_BLADE_SWEEP), '常量须冻结（渲染层不得改写）');
  assertEqual(IGNIS_BLADE_SWEEP.maxActive, IGNIS.maxAlive);
  // 绘制序号与既有特效同档（体素水 0 < 海面 1 < 曳光 2 < 特效 3）
  assertEqual(IGNIS_BLADE_SWEEP.renderOrder, FIRE_RING.renderOrder);
});

test('blade sweep: 配色直接引 Cinder 火焰色阶（不另写一套橙）', () => {
  assertEqual(IGNIS_BLADE_SWEEP.colorEdge, CINDER_FX.colorFlameEdge);
  assertEqual(IGNIS_BLADE_SWEEP.colorMid, CINDER_FX.colorFlameMid);
  assertEqual(IGNIS_BLADE_SWEEP.colorHot, CINDER_FX.colorHot);
  for (const key of ['colorEdge', 'colorMid', 'colorHot']) {
    const c = new THREE.Color(IGNIS_BLADE_SWEEP[key]);
    assertTrue(c.r > c.b, `${key} 必须是暖色（r=${c.r} b=${c.b}）`);
  }
});

test('blade sweep: 火舌常量引 FIRE_RING（同一套火，不另标一遍）', () => {
  for (const key of ['tongueScale', 'turbulence', 'bandGain', 'flowSpeed', 'flicker', 'coreSharp']) {
    assertEqual(IGNIS_BLADE_SWEEP[key], FIRE_RING[key], `${key} 须与火圈同值`);
  }
  // 噪声必须能真的吃掉边缘（否则是光滑丝带，读作光环）—— 火圈那轮已实测
  assertTrue(IGNIS_BLADE_SWEEP.bandGain > 1, 'bandGain 必须 >1 才能侵蚀边缘');
  // 白热核必须窄（否则整片白弧）
  assertTrue(Math.pow(0.5, IGNIS_BLADE_SWEEP.coreSharp) < 0.13,
    'band=0.5 处白热权重须 <0.13');
});

test('blade sweep: 只认挥砍与旋斩两招（用户明确排除剑阵与盾两招）', () => {
  assertEqual(BLADE_SWEEP_KINDS.length, 2);
  assertTrue(BLADE_SWEEP_KINDS.includes('swing'));
  assertTrue(BLADE_SWEEP_KINDS.includes('spin'));
  for (const k of ['spikeSlash', 'shieldSmash', 'shieldBash']) {
    assertFalse(BLADE_SWEEP_KINDS.includes(k), `${k} 不得出刀光`);
  }
  assertTrue(Object.isFrozen(BLADE_SWEEP_KINDS));
});

// ==================== 端点几何（失效形态 ①） ====================

test('blade sweep: 剑根/剑尖落在剑身两盒的 z 两端，长度 2.6556 格', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const bb = bladeBboxIndependent(asset);
    const ep = bladeSweepEndpoints(rig.mesh, asset);
    // 剑根 = z 最大端（靠护手），剑尖 = z 最小端
    assertClose(ep.rootLocal[2], bb.max[2], 1e-5, '剑根局部 z');
    assertClose(ep.tipLocal[2], bb.min[2], 1e-5, '剑尖局部 z');
    // x/y 取两盒并集的中心（剑身中轴）
    // ⚠️ **比 bind 局部坐标而不是世界坐标**：世界 y 还叠了
    // `metrics.feetOffsetY`（−0.048090），拿世界 y 比 bind bbox 会恒红
    //（本轮首版就这么错的：实测 0.7394 vs 期望 0.7875）。
    assertClose(ep.rootLocal[0], (bb.min[0] + bb.max[0]) / 2, 1e-5, '剑根局部 x');
    assertClose(ep.rootLocal[1], (bb.min[1] + bb.max[1]) / 2, 1e-5, '剑根局部 y');
    const len = Math.hypot(
      ep.tipLocal[0] - ep.rootLocal[0],
      ep.tipLocal[1] - ep.rootLocal[1],
      ep.tipLocal[2] - ep.rootLocal[2],
    );
    assertClose(len, bb.max[2] - bb.min[2], 1e-5, '剑长须 = 两盒 z 跨度');
    assertClose(len, 2.6556, 1e-3, '剑长实测值');
    // 世界与局部的 y 差必须恰好是脚底补偿（证 `matrixWorld` 真的乘上了）
    assertClose(ep.root[1] - ep.rootLocal[1], asset.metrics.feetOffsetY, 1e-5,
      'bind 下世界 y − 局部 y 须 = feetOffsetY');
  } finally {
    rig.dispose();
  }
});

test('blade sweep: 选盒复用 selectBladeBoxes（不重写选盒逻辑）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const picked = selectBladeBoxes(asset);
    const bb = bladeBboxIndependent(asset);
    assertEqual(picked.bodyStart, bb.starts[0], '剑身盒下标须与独立复算一致');
    assertEqual(picked.tipStart, bb.starts[1], '剑尖盒下标须与独立复算一致');
    const ep = bladeSweepEndpoints(rig.mesh, asset);
    assertTrue(ep.rootIndex === picked.bodyStart || ep.rootIndex === picked.tipStart,
      '端点用的顶点下标须来自选中的两盒');
  } finally {
    rig.dispose();
  }
});

test('blade sweep: 端点必经真实 skinning + matrixWorld（三种错写法各自偏多少）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const { bodyStart, tipStart } = selectBladeBoxes(asset);
    const si = asset.geometry.skinIndex;
    const names = asset.bones.map((b) => b.name);
    // 前提：两盒确实绑在不同骨骼上，且 sword_blade 是 sword 的子骨骼
    assertTrue(si[bodyStart * 4] !== si[tipStart * 4], '两盒须绑不同骨骼');
    assertEqual(names[si[bodyStart * 4]], 'sword');
    assertEqual(names[si[tipStart * 4]], 'sword_blade');
    const S = names.indexOf('sword');
    const B = names.indexOf('sword_blade');
    assertEqual(names[asset.bones[B].parentIndex], 'sword', 'sword_blade 的父骨骼须是 sword');

    rig.publish(asset.animations.spin, 1.0);
    const ep = bladeSweepEndpoints(rig.mesh, asset);
    const dist = (v) => Math.hypot(v.x - ep.tip[0], v.y - ep.tip[1], v.z - ep.tip[2]);

    // ☠️ **不得写「用错骨骼会偏 2.2 格」**：实测两骨 skinning 矩阵恒等
    //（sword_blade 从不被动画驱动，bind 关系被 boneInverse 约掉）⇒ 那条恒真。
    // 这里反而**钉住恒等本身**：它是「为何用错骨骼不报错」的机制解释，
    // 将来烘焙器若改成驱动 sword_blade，本条会红 ⇒ 提醒重核端点写法。
    const sm = rig.mesh.skeleton.boneMatrices;
    let matrixDiff = 0;
    for (let k = 0; k < 16; k++) {
      matrixDiff = Math.max(matrixDiff, Math.abs(sm[S * 16 + k] - sm[B * 16 + k]));
    }
    assertTrue(matrixDiff < 1e-9,
      `两骨 skinning 矩阵当前恒等（实得差 ${matrixDiff.toExponential(3)}）`);

    // 负向锚点 C：再乘一次手写骨骼链（spike-blade 文件头记的镜像坑）
    const chain = new THREE.Matrix4();
    {
      const idx = [];
      let i = B;
      while (i !== -1) { idx.unshift(i); i = asset.bones[i].parentIndex; }
      for (const bi of idx) {
        const b = asset.bones[bi];
        chain.multiply(new THREE.Matrix4().compose(
          new THREE.Vector3(b.localPosition[0], b.localPosition[1], b.localPosition[2]),
          new THREE.Quaternion(b.bindQuaternion[0], b.bindQuaternion[1],
            b.bindQuaternion[2], b.bindQuaternion[3]),
          new THREE.Vector3(1, 1, 1),
        ));
      }
    }
    const doubled = new THREE.Vector3(ep.tip[0], ep.tip[1], ep.tip[2]).applyMatrix4(chain);
    assertTrue(dist(doubled) > 1.5,
      `再乘一次骨骼链须偏 >1.5 格（实得 ${dist(doubled).toFixed(4)}）`);

    // 负向锚点 D：完全不做 skinning（raw 局部当世界）
    const raw = new THREE.Vector3(ep.tipLocal[0], ep.tipLocal[1], ep.tipLocal[2]);
    assertTrue(dist(raw) > 1.5,
      `不做 skinning 须偏 >1.5 格（实得 ${dist(raw).toFixed(4)}）`);

    // 负向锚点 B：漏乘 mesh.matrixWorld ⇒ 偏差恰好等于脚底补偿量
    const noWorld = rig.mesh.applyBoneTransform(tipStart,
      new THREE.Vector3(ep.tipLocal[0], ep.tipLocal[1], ep.tipLocal[2]));
    assertClose(dist(noWorld), Math.abs(asset.metrics.feetOffsetY), 1e-5,
      '漏乘 matrixWorld 的偏差须 = |feetOffsetY|');
    assertTrue(dist(noWorld) > 0.01, '该偏差须可分辨（不是浮点噪声）');
  } finally {
    rig.dispose();
  }
});

test('blade sweep: bind 姿态下 skinning 是恒等变换（不得再乘骨骼链）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const { bodyStart, tipStart } = selectBladeBoxes(asset);
    const pos = rig.mesh.geometry.getAttribute('position');
    let maxDiff = 0;
    const v = new THREE.Vector3();
    for (const s of [bodyStart, tipStart]) {
      for (let i = s; i < s + VERTS_PER_BOX; i++) {
        v.fromBufferAttribute(pos, i);
        const o = v.clone();
        rig.mesh.applyBoneTransform(i, o);
        maxDiff = Math.max(maxDiff, v.distanceTo(o));
      }
    }
    assertTrue(maxDiff < 1e-9,
      `bind 下 applyBoneTransform 须恒等（实得 ${maxDiff.toExponential(3)}）`);
  } finally {
    rig.dispose();
  }
});

test('blade sweep: 剑长全程恒定（刚体，两端点不得各自漂）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    for (const key of ['attack', 'spin']) {
      const frames = scanClip(asset, rig, key, 1 / 30);
      const lens = frames.map((f) => Math.hypot(
        f.tip[0] - f.root[0], f.tip[1] - f.root[1], f.tip[2] - f.root[2]));
      const spread = Math.max(...lens) - Math.min(...lens);
      assertTrue(spread < 1e-4, `${key}: 剑长跨度 ${spread.toExponential(3)} 须 <1e-4`);
    }
  } finally {
    rig.dispose();
  }
});

// ==================== 速度门（失效形态 ②③） ====================

test('blade sweep: 速度门滤掉 swing 收势段（否则读作「剑一直发光」）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const frames = scanClip(asset, rig, 'attack', 1 / 60);
    const times = emitTimes(frames);
    assertTrue(times.length > 0, '挥砍段必须有发射（否则本判据恒真）');
    // 收势段 2.03~2.70s：剑尖仍在动但只有 ~10 格/s ⇒ 必须一片不发
    const inRecover = times.filter((t) => t >= 1.9);
    assertEqual(inRecover.length, 0,
      `收势段（t≥1.9s）不得发射，实得 ${inRecover.length} 片：${inRecover.map((t) => t.toFixed(2)).join(',')}`);
    // 挥砍段必须有（正向对照，防「门调到无穷大」也全绿）
    const inSwing = times.filter((t) => t >= 1.0 && t <= 1.3);
    assertTrue(inSwing.length >= 8, `挥砍段须有 ≥8 片（实得 ${inSwing.length}）`);
  } finally {
    rig.dispose();
  }
});

test('blade sweep: 速度门滤掉 spin 的举刀与收势，只留旋转段', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const frames = scanClip(asset, rig, 'spin', 1 / 60);
    const times = emitTimes(frames);
    const groups = clusters(times, 1 / 60);
    assertEqual(groups.length, 1,
      `spin 只应有一个连续发射窗口（实得 ${groups.length} 个：${groups.map((g) => g[0].toFixed(2) + '~' + g[g.length - 1].toFixed(2)).join(' , ')}）`);
    assertTrue(groups[0][0] > 0.5, `窗口起点 ${groups[0][0].toFixed(3)} 须 >0.5s（举刀段已滤掉）`);
    assertTrue(groups[0][groups[0].length - 1] < 1.45,
      `窗口终点须 <1.45s（收势段已滤掉）`);
    assertTrue(times.length >= 30, `旋转段须有 ≥30 片（实得 ${times.length}）`);
  } finally {
    rig.dispose();
  }
});

test('blade sweep: 发射窗口帧率无关（门用速度不用面积）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    for (const key of ['attack', 'spin']) {
      const bounds = [];
      for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
        const groups = clusters(emitTimes(scanClip(asset, rig, key, dt)), dt);
        assertTrue(groups.length > 0, `${key} dt=${dt}: 须有发射`);
        bounds.push({
          dt,
          first: groups[0][0],
          last: groups[groups.length - 1][groups[groups.length - 1].length - 1],
          count: groups.reduce((s, g) => s + g.length, 0),
        });
      }
      const firstSpread = Math.max(...bounds.map((b) => b.first)) - Math.min(...bounds.map((b) => b.first));
      const lastSpread = Math.max(...bounds.map((b) => b.last)) - Math.min(...bounds.map((b) => b.last));
      assertTrue(firstSpread <= 0.05,
        `${key}: 三档帧率的窗口起点跨度 ${firstSpread.toFixed(4)}s 须 ≤0.05`);
      assertTrue(lastSpread <= 0.05,
        `${key}: 三档帧率的窗口终点跨度 ${lastSpread.toFixed(4)}s 须 ≤0.05`);
      // 片数必然随帧率线性增长（这是对的）—— 钉住它，防「按面积门」时片数不随帧率变
      assertTrue(bounds[2].count > bounds[0].count * 3,
        `${key}: 120fps 片数 ${bounds[2].count} 须 >30fps 的 3 倍 ${bounds[0].count * 3}`);
    }
  } finally {
    rig.dispose();
  }
});

test('blade sweep: bladeSweepEmits 的退化输入一律不发射', () => {
  const a = { root: [0, 0, 0], tip: [0, 0, -2.6] };
  const b = { root: [0, 0, 0], tip: [1, 0, -2.6] };
  // dt 非法
  assertFalse(bladeSweepEmits(a, b, 0), 'dt=0 不得发射（除零）');
  assertFalse(bladeSweepEmits(a, b, -0.016), 'dt<0 不得发射');
  assertFalse(bladeSweepEmits(a, b, NaN), 'dt=NaN 不得发射');
  // 端点缺失
  assertFalse(bladeSweepEmits(null, b, 0.016), 'prev 缺失不得发射');
  assertFalse(bladeSweepEmits(a, null, 0.016), 'cur 缺失不得发射');
  // 恰好等于门限不发射（严格 >）
  const speed = IGNIS_BLADE_SWEEP.minTipSpeed;
  const exactly = { root: [0, 0, 0], tip: [speed * 0.016, 0, -2.6] };
  assertFalse(bladeSweepEmits(a, exactly, 0.016), '恰好等于门限不发射');
  const above = { root: [0, 0, 0], tip: [speed * 0.016 * 1.2, 0, -2.6] };
  assertTrue(bladeSweepEmits(a, above, 0.016), '超过门限须发射');
});

// ==================== quad 几何 ====================

test('blade sweep: quad 从剑身 bandFrom 处铺到剑尖（不含护手侧）', () => {
  const prev = { root: [0, 0, 0], tip: [0, 0, -2] };
  const cur = { root: [1, 0, 0], tip: [1, 0, -2] };
  const q = bladeSweepQuad(prev, cur);
  const f = IGNIS_BLADE_SWEEP.bandFrom;
  assertClose(q.a0[2], -2 * f, 1e-9, 'a0 须在剑身 bandFrom 处');
  assertClose(q.a1[2], -2, 1e-9, 'a1 须是剑尖');
  assertClose(q.b0[2], -2 * f, 1e-9, 'b0 同口径');
  assertClose(q.b1[2], -2, 1e-9, 'b1 须是剑尖');
  // 两帧的 x 各自独立（剑柄自己在动）⇒ 不是固定圆心扇形
  assertClose(q.a0[0], 0, 1e-9);
  assertClose(q.b0[0], 1, 1e-9);
  assertTrue(f > 0 && f < 1, 'bandFrom 须在 (0,1) 内');
});

test('blade sweep: bandFrom=0.35 是冻结的观感口径（用户本轮保留）', () => {
  assertClose(IGNIS_BLADE_SWEEP.bandFrom, 0.35, 1e-12);
  assertClose(IGNIS_BLADE_SWEEP.minTipSpeed, 15, 1e-12);
});

// ==================== 年龄包络 ====================

test('blade sweep: 年龄包络（前 fadeFrom 满亮 → 线性降 0 → done）', () => {
  const cfg = IGNIS_BLADE_SWEEP;
  const neg = bladeSweepAlphaAt(-1);
  assertFalse(neg.visible, 'age<0 不可见');
  const born = bladeSweepAlphaAt(0);
  assertTrue(born.visible);
  assertClose(born.alpha, 1, 1e-12, '出生即满亮');
  const holdEnd = cfg.lifeMs * cfg.fadeFrom;
  assertClose(bladeSweepAlphaAt(holdEnd - 1e-6).alpha, 1, 1e-6, '保持段末尾仍满亮');
  // 淡出段单调降
  let prev = 1;
  for (let k = cfg.fadeFrom; k <= 1; k += 0.05) {
    const a = bladeSweepAlphaAt(cfg.lifeMs * k).alpha;
    assertTrue(a <= prev + 1e-9, `淡出须单调不增（k=${k.toFixed(2)} 时 ${a} > ${prev}）`);
    prev = a;
  }
  assertClose(bladeSweepAlphaAt(cfg.lifeMs).alpha, 0, 1e-9, '寿命末归零');
  assertTrue(bladeSweepAlphaAt(cfg.lifeMs).done, '寿命末须 done（回收 slot）');
  assertFalse(bladeSweepAlphaAt(cfg.lifeMs).visible);
  assertTrue(bladeSweepAlphaAt(cfg.lifeMs + 100).done);
  // NaN 守卫
  assertFalse(bladeSweepAlphaAt(NaN).visible, 'age=NaN 不得上屏');
});

test('blade sweep: 寿命短于两招的「命中帧 → 收势」余量（不自己叠自己）', () => {
  for (const kind of BLADE_SWEEP_KINDS) {
    const a = IGNIS_ATTACKS[kind];
    assertTrue(IGNIS_BLADE_SWEEP.lifeMs / 1000 < a.animSeconds,
      `${kind}: 刀光寿命须短于本招动画时长`);
  }
});

// ==================== 池账与渲染器契约 ====================

test('blade sweep: 同屏峰值片数 ≤ quadsPerTrail（池账，120fps 最坏档）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  try {
    const cfg = IGNIS_BLADE_SWEEP;
    const life = cfg.lifeMs / 1000;
    for (const key of ['attack', 'spin']) {
      const times = emitTimes(scanClip(asset, rig, key, 1 / 120));
      let peak = 0;
      for (const t of times) {
        const n = times.filter((e) => e <= t && t - e < life).length;
        if (n > peak) peak = n;
      }
      assertTrue(peak > 0, `${key}: 须有同屏片（否则本判据恒真）`);
      assertTrue(peak <= cfg.quadsPerTrail,
        `${key}: 120fps 同屏峰值 ${peak} 须 ≤ 池容量 ${cfg.quadsPerTrail}`);
    }
  } finally {
    rig.dispose();
  }
});

test('blade sweep: 渲染器池容量派生、零活跃 visible=false', async () => {
  const asset = await loadAsset();
  const scene = new THREE.Scene();
  const r = new BladeSweepRenderer({ scene, asset });
  try {
    assertEqual(r.capacity, IGNIS.maxAlive);
    assertEqual(r.activeCount, 0);
    assertFalse(r.active);
    for (const m of r.meshes) {
      assertFalse(m.visible, '零活跃时不得提交渲染（draw call 基线）');
      assertEqual(m.renderOrder, IGNIS_BLADE_SWEEP.renderOrder);
      assertFalse(m.frustumCulled, '短命特效须关视锥剔除（同 tracer/spike-fx 口径）');
    }
    assertTrue(scene.children.length >= r.meshes.length, 'mesh 须已加入 scene');
  } finally {
    r.dispose();
  }
  assertEqual(scene.children.length, 0, 'dispose 须从 scene 移除全部 mesh');
});

test('blade sweep: 材质是 NormalBlending（暖橙 additive 会钳成白弧）', async () => {
  const asset = await loadAsset();
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    for (const m of r.meshes) {
      assertEqual(m.material.blending, THREE.NormalBlending,
        '暖色刀光必须普通混合（fire-ring 那轮实测：additive 下 g>r 读作白弧）');
      assertFalse(m.material.depthWrite, '特效不写深度');
      assertTrue(m.material.depthTest, '仍要深度测试（穿墙段正常遮挡）');
      assertTrue(m.material.transparent);
      assertEqual(m.material.side, THREE.DoubleSide);
      assertFalse(m.material.fog);
    }
  } finally {
    r.dispose();
  }
});

test('blade sweep: 顶点朝相机展开（自身法线在掠射帧会让刀光消失）', async () => {
  const asset = await loadAsset();
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    const mat = r.meshes[0].material;
    /**
     * 取真正的 TSL 函数体。
     * ⚠️ `vertexNode` 外面包着 VarNode（fire-ring 那轮实测），直读 `.jsFunc` 恒 undefined
     * ⇒ 断言会恒真。故递归下钻。
     */
    const dig = (n, depth = 0) => {
      if (!n || depth > 6) return null;
      if (typeof n.jsFunc === 'function') return n.jsFunc;
      for (const k of ['node', 'shaderNode']) {
        if (n[k]) { const f = dig(n[k], depth + 1); if (f) return f; }
      }
      return null;
    };
    const vs = String(dig(mat.vertexNode) ?? '');
    assertTrue(vs.length > 10, '须真的取到顶点节点函数体（否则下面两条恒真）');
    /**
     * ☠️☠️ **不能只查 `cameraPosition` 字样**（本轮 N3 负向验证实测拓到）：
     * 把宽度方向退回 `cross(axis, vec3(0,1,0))` 但保留一行 `void toCam;`，
     * 字样仍在 ⇒ 旧判据全绿，而画面已退化。
     * 正解：钉 **`toCam` 真的进了叉积** —— `cross(axis, toCam)` 这个调用形态。
     */
    assertTrue(/cross\s*\(\s*axis\s*,\s*toCam\s*\)/.test(vs),
      '宽度方向必须是 cross(剑轴, toCam)（只查 cameraPosition 字样会被 void 骗过）');
    // 且不得把固定世界轴当成主宽度方向（那就是扫掠面自身法线的退化态）
    assertFalse(/cross\s*\(\s*axis\s*,\s*vec3\s*\(\s*0\s*,\s*1\s*,\s*0\s*\)\s*\)\s*\.toVar/.test(vs),
      '不得用固定世界上方作主宽度方向（掠射帧会让刀光消失）');
  } finally {
    r.dispose();
  }
});

// ==================== 逐帧行为（失效形态 ④） ====================

/** 造一只焰魔的渲染实例替身（只含 BladeSweepRenderer 真正读的字段） */
function fakeIgnisRenderer(rig) {
  return { instances: [{ mesh: rig.mesh, pivot: rig.pivot, entityId: 'ignis:a:0' }] };
}

function fakeEntity(id, kind, t) {
  return { id, state: { attackKind: kind, attackAnimT: t, position: [0, 0, 0] } };
}

test('blade sweep: 只认两招 —— 剑阵/盾两招/idle 一片不发', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    const ir = fakeIgnisRenderer(rig);
    let now = 1000;
    for (const kind of ['spikeSlash', 'shieldSmash', 'shieldBash', null]) {
      const anim = asset.animations[kind === 'spikeSlash' ? 'spikeSlash' : 'attack'];
      for (let f = 0; f < 60; f++) {
        now += 1000 / 60;
        rig.publish(anim, f / 60);
        r.sync(ir, [fakeEntity('ignis:a:0', kind, f / 60)], now);
        r.update(now);
      }
      assertEqual(r.activeCount, 0, `${kind} 不得出刀光（实得 ${r.activeCount}）`);
    }
    // 正向对照：swing 必须有（防「一律不发」也全绿）。
    // ⚠️ **夹具必须停在发射窗口内**（本轮首版的夹具错）：挥砍段只到 t≈1.233s，
    // 而 90 帧 = 1.5s ⇒ 最后一片到那时已过期 180ms ⇒ activeCount 恒 0，
    // 看起来像「生产不发射」。取 75 帧 = 1.25s（窗口末端 + 一帧）。
    let sawEmit = 0;
    for (let f = 0; f < 75; f++) {
      now += 1000 / 60;
      rig.publish(asset.animations.attack, f / 60);
      r.sync(ir, [fakeEntity('ignis:a:0', 'swing', f / 60)], now);
      sawEmit += r.emittedThisFrame;
      r.update(now);
    }
    assertTrue(sawEmit > 0, 'swing 必须真的发射过（正向对照）');
    assertTrue(r.activeCount > 0, 'swing 窗口末端须有活跃片');
  } finally {
    r.dispose();
    rig.dispose();
  }
});

test('blade sweep: attackAnimT=0（非攻击态）不发射', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    const ir = fakeIgnisRenderer(rig);
    let now = 1000;
    for (let f = 0; f < 60; f++) {
      now += 1000 / 60;
      rig.publish(asset.animations.attack, 1.0 + f / 600);
      // attackKind 有值但 attackAnimT=0 ⇒ 不在攻击态（渲染器播的是 idle）
      r.sync(ir, [fakeEntity('ignis:a:0', 'swing', 0)], now);
      r.update(now);
    }
    assertEqual(r.activeCount, 0, 'attackAnimT=0 时不得发射');
  } finally {
    r.dispose();
    rig.dispose();
  }
});

test('blade sweep: 实例复用给新实体时清历史（不得连出跨地图巨型 quad）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    const ir = fakeIgnisRenderer(rig);
    let now = 1000;
    // 先把上一只喂到挥砍中段（历史里有端点）
    for (let f = 55; f < 70; f++) {
      now += 1000 / 60;
      rig.publish(asset.animations.attack, f / 60);
      r.sync(ir, [fakeEntity('ignis:a:0', 'swing', f / 60)], now);
      r.update(now);
    }
    const before = r.activeCount;
    assertTrue(before > 0, '前置：上一只须已留下刀光');
    // 换实体 id + 位置搬到 500 格外（模拟死在高台、重召到别处）
    ir.instances[0].entityId = 'ignis:b:1';
    rig.pivot.position.set(500, 0, 500);
    rig.pivot.updateMatrixWorld(true);
    now += 1000 / 60;
    rig.publish(asset.animations.attack, 1.1);
    r.sync(ir, [fakeEntity('ignis:b:1', 'swing', 1.1)], now);
    r.update(now);
    // 新实体的第一帧不得发射（无 prev 可连）
    assertEqual(r.emittedThisFrame, 0,
      '换实体后的第一帧不得发射（否则会连出横跨 500 格的 quad）');
    // 且不得有任何 quad 的两端相距超过剑长的合理倍数
    const maxSpan = r.maxQuadSpan();
    assertTrue(maxSpan < IGNIS_BLADE_SWEEP.maxQuadSpanLimit,
      `最长 quad 跨度 ${maxSpan.toFixed(2)} 格须 < ${IGNIS_BLADE_SWEEP.maxQuadSpanLimit}`);
  } finally {
    r.dispose();
    rig.dispose();
  }
});

test('blade sweep: 慢帧不累积成大跳（门不过时也要更新 prev）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    const ir = fakeIgnisRenderer(rig);
    let now = 1000;
    // 收势段（速度低于门）逐帧喂：若 prev 不更新，跨过整段后的一次快动作会连着
    // 一个 0.7s 前的端点 ⇒ quad 巨大
    for (let f = 120; f < 165; f++) {
      now += 1000 / 60;
      rig.publish(asset.animations.attack, f / 60);
      r.sync(ir, [fakeEntity('ignis:a:0', 'swing', f / 60)], now);
      r.update(now);
    }
    assertEqual(r.activeCount, 0, '收势段全程不得发射');
    assertTrue(r.maxQuadSpan() < IGNIS_BLADE_SWEEP.maxQuadSpanLimit,
      '不得留下超长 quad');
  } finally {
    r.dispose();
    rig.dispose();
  }
});

test('blade sweep: 全部片到期后 visible 归 false（draw call 回基线）', async () => {
  const asset = await loadAsset();
  const rig = makeRig(asset);
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    const ir = fakeIgnisRenderer(rig);
    let now = 1000;
    for (let f = 55; f < 75; f++) {
      now += 1000 / 60;
      rig.publish(asset.animations.attack, f / 60);
      r.sync(ir, [fakeEntity('ignis:a:0', 'swing', f / 60)], now);
      r.update(now);
    }
    assertTrue(r.active, '前置：须有活跃片');
    // 静置超过寿命（不再 sync，只 update）
    now += IGNIS_BLADE_SWEEP.lifeMs + 50;
    r.update(now);
    assertEqual(r.activeCount, 0);
    assertFalse(r.active);
    for (const m of r.meshes) assertFalse(m.visible, '到期后须隐藏');
  } finally {
    r.dispose();
    rig.dispose();
  }
});

test('blade sweep: 空列表 / 缺渲染器时安全早退（常态零分配门控）', async () => {
  const asset = await loadAsset();
  const r = new BladeSweepRenderer({ scene: new THREE.Scene(), asset });
  try {
    r.sync(null, [], 1000);
    r.update(1000);
    assertEqual(r.activeCount, 0);
    r.sync({ instances: [] }, [], 1016);
    r.update(1016);
    assertEqual(r.activeCount, 0);
    // nowMs 非法不得让 age 变 NaN 后整片消失或恒亮
    r.update(NaN);
    assertEqual(r.activeCount, 0);
  } finally {
    r.dispose();
  }
});