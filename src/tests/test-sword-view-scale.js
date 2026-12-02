// src/tests/test-sword-view-scale.js — 近战剑的**视图缩放**（v3.68，Tier 1）
//
// 用户 2026-12-02：「持剑也会跟前方的方块产生交叉，所以让持剑的视觉效果保持完全一样的前提下，
// 做和原来手臂的缩小处理一样的处理，大大减少剑和前方方块的碰撞交叉的概率。」
//
// 手法与 v3.60 手臂那轮同构（`docs/superpowers/specs/2026-11-30-view-arm-scale-design.md`）：
// 整条相机空间链左乘 `S(s)` ⇒ 透视下成像恒等（`x/(−z)` 里 s 上下相消），世界占位按 s 线性缩。
//
// ## 本文件守的四条失效路径（都是「计数判据全绿而观感错」那一类）
//
//   ① **只缩几何**（`scale×s`、位移不缩）⇒ 剑跑位；
//   ② **只缩位移**（`position×s`、几何不缩）⇒ 剑 giant 化；
//   ③ **漏了 bob 或漏了挥砍分支** ⇒ 静止对了但跑动/挥砍时漂移；
//   ④ **缩放污染三把枪** ⇒ pistol/mag7/minigun 跟着变小（用户只要求剑）。
//
// ⚠️ **判据不落在欧拉角上**：catalog 的 rotationOrder 是 XYZ，但 `Matrix4.decompose`
// 的四元数提取在迹接近零处有浮点敏感度（手臂那轮实测同姿态重复 update 恒差 2.98e-8 rad）。
// 「朝向不变」比**真实几何长轴方向**（两点差归一化，与 scale 无关）。
//
// ⚠️ **节点局部顶点不乘 loader 归一化系数**：`node = wrapper.clone()`，而
// `ViewWeapon.update` 每帧 `node.scale.set(catalog.scale)` ⇒ 归一化 scale 已被覆写。
// 探针里再乘一次 0.516129 会让所有读数小一半（v3.64 亲历的测量伪象）。
// 本文件的 `swordLocals()` 走 `matrixWorld` 反解，天然含 wrapper 内部变换，不重乘。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { ViewWeapon } from '../render/view-weapon.js';
import { parseBlockbenchElements } from '../render/blockbench-geometry.js';
import { WEAPONS, WEAPON_IDS } from '../player/weapons/weapon-catalog.js';

/**
 * 视图缩放档位 —— **字面量写死，不从 `MELEE_VIEW_SCALE` 派生**
 *（policy §2.7 第 7 类：抄被测常量会让「改成 1」的注入恒真）。
 *
 * 用户 2026-12-02 裁定（第二轮，修正首轮 0.12）：s = 0.15。
 * 0.12 被实测推翻：全状态扫描下 fov≥73 时有 930 个顶点采样越过 near=0.1
 *（最近端来自 el13 零厚刃光薄片，出现在挥砍起手 + 举剑中途）。
 */
const VIEW_SCALE = 0.15;

/**
 * 被测常量（RED 阶段该导出还不存在 ⇒ undefined ⇒ 第一条判据真红）。
 * 用命名空间读而不直接 named import，是为了让 RED 报**断言失败**而不是模块加载错
 *（后者会让整个文件 0 例注册，看不出到底哪条不满）。
 */
const viewWeaponModule = await import('../render/view-weapon.js');
const MELEE_VIEW_SCALE = viewWeaponModule.MELEE_VIEW_SCALE;

/** 玩家 AABB 半宽（`player/physics.js` 的 `PLAYER_WIDTH = 0.6`）—— 眼到墙面的最近距离 */
const PLAYER_HALF_WIDTH = 0.3;
/** 主相机近平面（`core/game.js` 的 `PerspectiveCamera(73, 1, 0.1, …)`） */
const CAMERA_NEAR = 0.1;
/** 探针视口（与真游戏页 spec 同口径） */
const PROBE_W = 1280;
const PROBE_H = 720;
const PROBE_FOV = 73;
const PROBE_TAN = Math.tan((PROBE_FOV / 2) * Math.PI / 180);
const PROBE_ASPECT = PROBE_W / PROBE_H;

function toScreen(v) {
  return [
    ((v.x / (-v.z * PROBE_TAN * PROBE_ASPECT)) + 1) / 2 * PROBE_W,
    (1 - v.y / (-v.z * PROBE_TAN)) / 2 * PROBE_H,
  ];
}

/** 真实素材（浏览器内 fetch / Node 侧走 file:// 垫片；同构层不 import node 模块） */
let swordModel = null;
async function loadSwordModel() {
  if (swordModel) return swordModel;
  const r = await fetch(new URL('../../assets/models/weapons/sword/sword.json', import.meta.url));
  swordModel = await r.json();
  return swordModel;
}

/**
 * 造一份与 `blockbench-model-loader.loadBlockbenchSword()` **同口径**的模板：
 * 逐元素 `BoxGeometry` → 元素旋转（绕 origin）→ 盒中心平移 → 居中 + 按最大维度归一化。
 *
 * ⚠️ **不合并几何**（`mergeGeometries` 在 addons 里，Node 侧解析路径不同）：
 * 逐盒挂 Mesh 的**顶点集合与包围盒**与合并后逐位相同，本文件只量几何不量 draw call。
 * 材质用无贴图的 `MeshBasicMaterial`（不触 TextureLoader ⇒ 无 DOM 依赖，Node 可跑）。
 */
async function buildSwordTemplate() {
  const model = await loadSwordModel();
  const els = parseBlockbenchElements(model);
  const group = new THREE.Group();
  for (const el of els) {
    const g = new THREE.BoxGeometry(el.size[0], el.size[1], el.size[2]);
    if (el.rotation.angleDeg) {
      const rad = (el.rotation.angleDeg * Math.PI) / 180;
      const o = el.rotation.origin;
      const dx = o[0] - el.center[0];
      const dy = o[1] - el.center[1];
      const dz = o[2] - el.center[2];
      const axis = el.rotation.axis === 'x' ? new THREE.Vector3(1, 0, 0)
        : el.rotation.axis === 'z' ? new THREE.Vector3(0, 0, 1)
          : new THREE.Vector3(0, 1, 0);
      const m = new THREE.Matrix4().makeTranslation(dx, dy, dz);
      m.multiply(new THREE.Matrix4().makeRotationAxis(axis, rad));
      m.multiply(new THREE.Matrix4().makeTranslation(-dx, -dy, -dz));
      g.applyMatrix4(m);
    }
    g.translate(el.center[0], el.center[1], el.center[2]);
    group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
  }
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  group.position.set(-center.x, -center.y, -center.z);
  const wrapper = new THREE.Group();
  wrapper.add(group);
  const s = 1 / (Math.max(size.x, size.y, size.z) || 1);
  wrapper.scale.set(s, s, s);
  return wrapper;
}

/** 已挂载剑的 ViewWeapon（真实几何模板） */
async function makeSwordView() {
  const camera = new THREE.PerspectiveCamera(PROBE_FOV, PROBE_ASPECT, CAMERA_NEAR, 500);
  const template = await buildSwordTemplate();
  const view = new ViewWeapon({ camera, modelLoader: { load: async () => template.clone() } });
  await view.select(WEAPON_IDS.SWORD);
  // 举剑动画走完（_drawProgress → 1）
  for (let i = 0; i < 60; i++) view.update(1 / 60);
  return { camera, view };
}

/**
 * 节点局部顶点（含 wrapper 内部的居中与归一化）。
 * 走 `matrixWorld` 反解 ⇒ 不重乘归一化系数（见文件头测量口径）。
 */
function swordLocals(node) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const out = [];
  node.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      out.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m));
    }
  });
  return out;
}

/**
 * 把 ViewWeapon 驱到指定状态。
 *
 * ☠️ **必须写 `_swingElapsed`（update 真正读的量），不能只写 state.swingProgress**
 *（它是 getter 派生量）—— 手臂那轮实测：直写派生量会让所有采样点都退回静止姿态，
 * 「全状态扫描」变成在测同一个姿态（假结论）。
 *
 * ☠️ **`_drawProgress` 也要显式写**：挥砍最近平面点出现在**举剑中途**（draw≈0.9），
 * 只扫 draw=1 会漏掉它 —— 这正是首轮把 0.12 误判为安全的根因。
 */
function drive(view, swing, drawProgress, bobPhase, bobAmp) {
  const sw = WEAPONS[WEAPON_IDS.SWORD];
  view._drawProgress = drawProgress;
  view._swingDuration = sw.swingSeconds;
  view._swingElapsed = swing === null ? Infinity : swing * sw.swingSeconds;
  view.update(0, { bobPhase, bobAmp });
  return new THREE.Matrix4().compose(view.node.position, view.node.quaternion, view.node.scale);
}

/**
 * **未缩放**的参考链（catalog 冻结值 + view-weapon.js 的挥砍公式，独立复算）。
 *
 * ⚠️ 这是「屏幕恒等」判据的对照侧：它不经 `MELEE_VIEW_SCALE`，故把 s 改成 1
 * 时被测侧与它相同 ⇒ 恒等断言仍绿，但**世界占位**那条会红（两条判据分工）。
 * 曲线与装配顺序逐条照 `view-weapon.js`（strikeEnd 两段、dR = R_y·R_x、shift 最外层）。
 */
function referenceMatrix(swing, drawProgress, bobPhase, bobAmp) {
  const sw = WEAPONS[WEAPON_IDS.SWORD];
  const [px, py, pz] = sw.transform.position;
  const [rx, ry, rz] = sw.transform.rotation;
  const [sx, sy, sz] = sw.transform.scale;
  const drawOffset = Math.pow(1 - drawProgress, 2) * 1.2;
  const baseM = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py - drawOffset, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    new THREE.Vector3(sx, sy, sz),
  );
  let m = baseM;
  if (swing !== null) {
    const w = sw.swing;
    const amount = swing <= w.strikeEnd
      ? (swing >= w.strikeEnd ? 1 : 1 - Math.pow(1 - swing / w.strikeEnd, 2))
      : 1 - Math.sin(((swing - w.strikeEnd) / (1 - w.strikeEnd)) * Math.PI / 2);
    const dR = new THREE.Matrix4().makeRotationY(amount * w.yaw)
      .multiply(new THREE.Matrix4().makeRotationX(amount * w.arc));
    const P = new THREE.Vector3(...sw.swingPivot);
    const p0 = P.clone().applyMatrix4(baseM);
    const c = p0.clone().applyMatrix4(dR.clone().invert())
      .applyMatrix4(baseM.clone().invert()).sub(P);
    m = new THREE.Matrix4().makeTranslation(amount * w.shift, 0, 0)
      .multiply(dR).multiply(baseM)
      .multiply(new THREE.Matrix4().makeTranslation(c.x, c.y, c.z));
  }
  if (bobAmp !== 0) {
    // ⚠️ bob 幅度用**上游字面量**（0.012/0.014/0.018），不从 VIEW_BOB 派生：
    // 抄被测常量会让「bob 幅度写错」的注入恒真（policy §2.7 第 7 类）。
    //
    // ☠️☠️ **静止分支的 bob 与挥砍分支不同口径**（实测发现，勿凭直觉统一）：
    //   · 挥砍分支 `_applyBob` = 矩阵**最外层** premultiply（T 然后 Rz）；
    //   · 静止分支 = `position.applyMatrix4(T)` + `node.rotateZ(…)`，
    //     而 `Object3D.rotateZ` 是绕**局部轴**右乘 ⇒ 等于 `q ← q · Rz`。
    // 两者相差一个旋转共轭：实测把静止分支也写成 premultiply 时长轴夹角
    // **0.0229 rad**（不是浮点噪声）。本函数按各自真实口径复算。
    const t = new THREE.Matrix4().makeTranslation(
      Math.cos(bobPhase) * 0.012 * bobAmp,
      -Math.abs(Math.sin(bobPhase)) * 0.014 * bobAmp, 0);
    const roll = Math.sin(bobPhase) * 0.018 * bobAmp;
    if (swing !== null) {
      m.premultiply(t);
      m.premultiply(new THREE.Matrix4().makeRotationZ(roll));
    } else {
      // ☠️ **不能走 `setFromRotationMatrix` / `setFromMatrixScale`**：未缩放的 baseM
      // 含非均匀有效缩放时（举剑中途的 y 位移与旋转叠加）decompose 会失真。
      // 直接用 catalog 的 q 与 s 构造（与实现同口径，实测 angle=0 / posdiff=0）。
      const p = new THREE.Vector3(px, py - drawOffset, pz).applyMatrix4(t);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
      m = new THREE.Matrix4().compose(p, q, new THREE.Vector3(sx, sy, sz));
    }
  }
  return m;
}

/** 贴墙穿模深度（格）：玩家贴墙时眼睛离墙 0.3，剑比它更远的部分即穿进墙里 */
function wallPenetration(zMin) {
  return Math.max(0, -zMin - PLAYER_HALF_WIDTH);
}

/**
 * 全状态扫描集合：挥砍 41 档（含静止）× 举剑 11 档 × bob 13 档（amp 0/1）。
 * 与离线标定探针同口径（5863 状态 × 384 顶点 = 2251392 采样点）。
 */
function* states() {
  for (let si = 0; si <= 40; si++) {
    const swing = si === 40 ? null : si / 40;
    for (let di = 0; di <= 10; di++) {
      const dp = di / 10;
      for (let bi = 0; bi < 12; bi++) yield { swing, dp, ph: (bi * Math.PI) / 6, amp: 1 };
      yield { swing, dp, ph: 0, amp: 0 };
    }
  }
}

test('sword-view-scale: 缩放常量 = 0.15，且只落在近战（三把枪逐位不受影响）', async () => {
  assertEqual(MELEE_VIEW_SCALE, VIEW_SCALE, '视图缩放须是用户裁定的 0.15');
  const { view } = await makeSwordView();
  const sw = WEAPONS[WEAPON_IDS.SWORD];
  // 剑：node.scale = catalog.scale × s（三轴均匀，否则观感变形）
  for (const axis of ['x', 'y', 'z']) {
    assertTrue(Math.abs(view.node.scale[axis] - sw.transform.scale[0] * VIEW_SCALE) < 1e-12,
      `剑 node.scale.${axis} 须 = catalog.scale × ${VIEW_SCALE}，实测 ${view.node.scale[axis]}`);
  }
  view.dispose();
  // 三把枪：scale 必须逐位等于 catalog（缩放漏进枪分支 ⇒ 这条真红）
  for (const id of [WEAPON_IDS.PISTOL, WEAPON_IDS.MAG7, WEAPON_IDS.MINIGUN]) {
    const camera = new THREE.PerspectiveCamera(PROBE_FOV, PROBE_ASPECT, CAMERA_NEAR, 500);
    const v = new ViewWeapon({ camera, modelLoader: { load: async () => new THREE.Group() } });
    await v.select(id);
    for (let i = 0; i < 60; i++) v.update(1 / 60);
    const cat = WEAPONS[id].transform;
    for (const axis of ['x', 'y', 'z']) {
      const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      assertTrue(Math.abs(v.node.scale[axis] - cat.scale[k]) < 1e-12,
        `${id} 的 scale.${axis} 须逐位等于 catalog（${cat.scale[k]}），实测 ${v.node.scale[axis]}`);
      assertTrue(Math.abs(v.node.position[axis] - cat.position[k]) < 1e-9,
        `${id} 的 position.${axis} 须逐位等于 catalog（${cat.position[k]}），实测 ${v.node.position[axis]}`);
    }
    v.dispose();
  }
});

test('sword-view-scale: 缩放后屏幕投影与未缩放逐像素相同（全状态扫描）', async () => {
  /**
   * 本轮**核心不变式**：用户要「持剑的视觉效果保持完全一样」。
   *
   * 判据 = 单变量 A/B：被测侧走真实 node 姿态，对照侧走独立复算的未缩放链，
   * 两侧投影**真实几何全部 384 顶点**到屏幕比最大距离。
   *
   * ⚠️ 扫描必须含 **挥砍 × 举剑中途 × bob**：只扫静止会让「漏缩挥砍分支」
   * 或「漏缩 bob」的实现全绿（那两种缺陷只在动的时候现形）。
   * 实测正确实现最大偏差 **7.2e-13 px**；两种半吊子实现会到几百~几万 px。
   */
  const { view } = await makeSwordView();
  const locals = swordLocals(view.node);
  assertEqual(locals.length, 384, '前提：剑须是 16 元素 × 24 顶点（几何未被改动）');
  let maxDev = 0;
  let worst = null;
  let compared = 0;
  for (const st of states()) {
    const m = drive(view, st.swing, st.dp, st.ph, st.amp);
    const ref = referenceMatrix(st.swing, st.dp, st.ph, st.amp);
    for (const l of locals) {
      const a = l.clone().applyMatrix4(ref);
      const b = l.clone().applyMatrix4(m);
      // 只比两侧都在近平面之外的点（被切的点没有屏幕坐标可言，由下一条判据守）
      if (a.z >= -CAMERA_NEAR || b.z >= -CAMERA_NEAR) continue;
      const sa = toScreen(a);
      const sb = toScreen(b);
      const d = Math.hypot(sa[0] - sb[0], sa[1] - sb[1]);
      compared++;
      if (d > maxDev) { maxDev = d; worst = st; }
    }
  }
  assertTrue(compared > 100000, `前提：须真的比了大量采样点，实测 ${compared}`);
  assertTrue(maxDev < 0.01,
    `缩放后屏幕投影须与未缩放逐像素相同（<0.01px），实测 ${maxDev.toExponential(3)}px @ ${JSON.stringify(worst)}`);
  // 前提：静止时剑真的投在右半屏（防「两侧都投到无穷远」使相等断言恒真）
  const rest = drive(view, null, 1, 0, 0);
  const tipScreen = toScreen(locals[0].clone().applyMatrix4(rest));
  assertTrue(Number.isFinite(tipScreen[0]) && Number.isFinite(tipScreen[1]), '前提：投影须有限');
  assertTrue(tipScreen[0] > PROBE_W * 0.5, `前提：剑须在右半屏，实测 x=${tipScreen[0]}`);
  view.dispose();
});

test('sword-view-scale: 静止时世界占位真的缩小到玩家半宽内（贴墙零穿模）', async () => {
  /**
   * ⚠️ **判据落在世界空间的绝对量**，不是「屏幕看起来小了」——
   * 屏幕恒等是上一条，这一条抓「屏幕对了但世界没缩」（例如把 s 乘到了投影矩阵）。
   *
   * 实测（真实几何 384 顶点）：
   *   s=1    静止 zMin = −1.573856 ⇒ 贴墙穿模 **1.273856** 格
   *   s=0.15 静止 zMin = −0.236078 ⇒ 贴墙穿模 **0**（前伸 0.236 < 半宽 0.3）
   * 阈：前伸 < 0.3（= 玩家半宽，贴墙站着完全不穿模）；s≥0.2 时前伸 0.315 ⇒ 真红。
   */
  const { view } = await makeSwordView();
  const locals = swordLocals(view.node);
  const m = drive(view, null, 1, 0, 0);
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const l of locals) {
    const v = l.clone().applyMatrix4(m);
    zMin = Math.min(zMin, v.z);
    zMax = Math.max(zMax, v.z);
  }
  assertEqual(wallPenetration(zMin), 0,
    `静止贴墙穿模须为 0（缩放前实测 1.274 格），实测 ${wallPenetration(zMin).toFixed(6)}`);
  assertTrue(-zMin < PLAYER_HALF_WIDTH,
    `静止最远端离眼睛须 < ${PLAYER_HALF_WIDTH} 格（缩放前 1.574），实测 ${(-zMin).toFixed(6)}`);
  assertTrue(-zMin > 0.15, '前提：剑仍须有可测前伸（否则可能是剑根本没画）');
  assertTrue(-zMax > CAMERA_NEAR,
    `静止最近端须在近平面之外（> ${CAMERA_NEAR}），实测 ${(-zMax).toFixed(6)}`);
  view.dispose();
});

test('sword-view-scale: 挥砍+举剑+跑动全程既不越过近平面、穿模也降九成', async () => {
  /**
   * ☠️☠️ **本条是首轮标定失误的守门人**：首轮只扫静止姿态就断言 s=0.12 有 0.018 格
   * 近平面余量，实测全状态下 0.12 的最近端是 **0.09375**（越过 near=0.1，930 个顶点
   * 采样被切，出现在挥砍起手 + 举剑中途 draw≈0.9 的 el13 零厚刃光薄片）。
   * ⇒ 扫描必须覆盖 **挥砍 × 举剑 × bob** 三个维度，缺一个都会给出偏乐观的余量。
   *
   * 实测 s=0.15：最大穿模 **0.2658** 格（缩放前 3.4721，降 92.3%）、
   * 最近端 **0.11719** ⇒ 余量 **0.01719** 格。
   * 阈：穿模 < 0.5（s=1 的 3.47 与 s=0.35 的 1.02 都必红）、余量 > 0.01
   *（s=0.13 余量 0.0016、s=0.12 为负 ⇒ 都必红）。
   */
  const { view } = await makeSwordView();
  const locals = swordLocals(view.node);
  let worstPen = 0;
  let minNearMargin = Infinity;
  let worstState = null;
  const v = new THREE.Vector3();
  for (const st of states()) {
    const m = drive(view, st.swing, st.dp, st.ph, st.amp);
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const l of locals) {
      v.copy(l).applyMatrix4(m);
      if (v.z < zMin) zMin = v.z;
      if (v.z > zMax) zMax = v.z;
    }
    const pen = wallPenetration(zMin);
    if (pen > worstPen) worstPen = pen;
    const margin = -zMax - CAMERA_NEAR;
    if (margin < minNearMargin) { minNearMargin = margin; worstState = st; }
  }
  assertTrue(worstPen < 0.5,
    `挥砍+举剑+跑动全程穿模须 < 0.5 格（缩放前实测 3.472），实测 ${worstPen.toFixed(6)}`);
  assertTrue(worstPen > 0.05, '前提：挥砍确实前探（否则本条零判别力）');
  assertTrue(minNearMargin > 0.01,
    `全程须在近平面之外且留 >0.01 格余量，实测最小余量 ${minNearMargin.toFixed(6)} @ ${JSON.stringify(worstState)}`);
  view.dispose();
});

test('sword-view-scale: 缩放不改朝向（长轴逐位不变），位置严格按 s 缩', async () => {
  /**
   * 「剑的动作保持完全一样」的硬判据：缩放是**相似变换**，不得掺进任何旋转。
   *
   * ☠️ 判据不落在 `quaternion.angleTo`（decompose 的浮点敏感度，见文件头），
   * 改比**真实几何长轴方向**：模型 +Y 两点差归一化，与 scale 无关。
   *
   * ⚠️ **阈取 1e-7 rad 而不是 1e-9**：挥砍分支的 `M.decompose` 在旋转迹接近零处
   * 有浮点敏感度，实测 `swing=0` 时长轴夹角 **2.107e-8 rad**（约 1.2e-6 度，
   * 屏幕上当量约 1e-5 px）—— 同手臂那轮实测的 2.98e-8 同一量级。
   * 取 1e-9 是**假红**；而任何真的旋转污染（如把静止 bob 写成 premultiply）
   * 会给 **0.02 rad** 以上，相差六个数量级 ⇒ 1e-7 两侧都不贴线。
   */
  const { view } = await makeSwordView();
  const axisOf = (m) => {
    const a = new THREE.Vector3(0, -0.5, 0).applyMatrix4(m);
    const b = new THREE.Vector3(0, 0.5, 0).applyMatrix4(m);
    return b.sub(a).normalize();
  };
  for (const swing of [null, 0, 0.1, 0.25, 0.45, 0.7, 0.95]) {
    const m = drive(view, swing, 1, 0.7, 1);
    const ref = referenceMatrix(swing, 1, 0.7, 1);
    assertTrue(axisOf(m).angleTo(axisOf(ref)) < 1e-7,
      `swing=${swing} 时长轴朝向须与未缩放链相同（<1e-7 rad），实测 ${axisOf(m).angleTo(axisOf(ref))}`);
    const rp = new THREE.Vector3();
    const rq = new THREE.Quaternion();
    const rs = new THREE.Vector3();
    ref.decompose(rp, rq, rs);
    assertTrue(view.node.position.distanceTo(rp.multiplyScalar(VIEW_SCALE)) < 1e-12,
      `swing=${swing} 时位置须 = 未缩放位置 × ${VIEW_SCALE}`);
    for (const axis of ['x', 'y', 'z']) {
      assertTrue(Math.abs(view.node.scale[axis] - rs[axis] * VIEW_SCALE) < 1e-12,
        `swing=${swing} 时 scale.${axis} 须 = 未缩放 × ${VIEW_SCALE}（均匀）`);
    }
  }
  view.dispose();
});

test('sword-view-scale: 挥砍支点几何不被缩放破坏（剑柄仍钉在屏幕下方外）', async () => {
  /**
   * 用户既有裁定：「剑柄藏在屏幕的下方」+「挥砍时剑柄跟着左移」。
   * 缩放是相似变换 ⇒ 屏幕落点不变，故这两条在缩放后必须仍成立。
   *
   * ⚠️ 判据落在**真实屏幕投影**，不是「支点补偿 c 没变」——
   * 后者是实现细节，改对了 c 但忘了缩 position 时它仍绿。
   */
  const { view } = await makeSwordView();
  const sw = WEAPONS[WEAPON_IDS.SWORD];
  assertNotNull(sw.swingPivot, '前提：剑须有挥砍支点');
  const pivot = new THREE.Vector3(...sw.swingPivot);
  let minHiltY = Infinity;
  let maxLeft = 0;
  const restM = drive(view, null, 1, 0, 0);
  const restHilt = toScreen(pivot.clone().applyMatrix4(restM));
  for (let i = 0; i <= 40; i++) {
    const m = drive(view, i / 40, 1, 0, 0);
    const s = toScreen(pivot.clone().applyMatrix4(m));
    minHiltY = Math.min(minHiltY, s[1]);
    maxLeft = Math.max(maxLeft, restHilt[0] - s[0]);
  }
  assertTrue(minHiltY > PROBE_H,
    `剑柄全程须藏在屏幕下方外（y > ${PROBE_H}），实测最浅 ${minHiltY.toFixed(1)}`);
  assertTrue(maxLeft > 80,
    `挥砍时剑柄须跟着左移（>80px），实测 ${maxLeft.toFixed(1)}px`);
  view.dispose();
});
