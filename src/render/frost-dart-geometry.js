// src/render/frost-dart-geometry.js — 飞冰的程序化几何（2026-12-23）
//
// 移植来源：00GameDevs «霜晶飛矢 / Frostcrystal Dart»（MIT）。
// 按本仓用户裁定只保留：**冰晶本体**（主冰枪 + 4 根伴随冰簇 + 3 片尾翼）、
// **双螺旋霜带**（5 组 × 2 正交条带）、**命中尖刺冠**（18 根）、**星芒 quad**。
//
// ## 口径
//   · 顶点里没有任何米数（与 storm-lance / cinder-fall 同手法）：
//     拖尾顶点只是 `(u, side)`，世界坐标由 shader 从 dart 局部空间重建；
//   · 冰晶用「闭合多环棱柱 + 逐三角面法线」⇒ 锐利宝石切面（上游 appendCrystalPrism 同构）；
//   · 每个三角面独立顶点 + 平面法线（faceted），不做光滑法线；
//   · `boundingSphere` 取 1e4（参数化几何实际位置由 shader 摆到几十格外），
//     渲染器另设 `frustumCulled=false` 双保险。
//
// **主线程专用**：构造 BufferGeometry 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import { FROST_DART_FX as FX } from './frost-dart-config.js';

// ---------------------------------------------------------------- 冰晶棱柱构建

/**
 * 在一个作用域里累积三角面（位置 + 属性），最后一次性生成 BufferGeometry。
 * `mode`: 0 = 主冰枪、1 = 伴随冰簇、2 = 尾翼（供 shader 分层着色）。
 */
function pushPrism(out, {
  rings, sides = 8, twist = 0, offset = [0, 0, 0], rotEuler = [0, 0, 0],
  part = 0, mode = 0,
}) {
  const quat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rotEuler[0], rotEuler[1], rotEuler[2], 'XYZ'),
  );
  const tmp = new THREE.Vector3();
  const ringVerts = rings.map((r, rIdx) => {
    const pts = [];
    const frac = rings.length > 1 ? rIdx / (rings.length - 1) : 0;
    const ringTwist = twist * frac;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2 + ringTwist;
      const facetMod = sides >= 6 ? 1 + (k % 2 === 0 ? 0.15 : -0.08) : 1;
      tmp.set(r.x, Math.cos(a) * r.ry * facetMod, Math.sin(a) * r.rz * facetMod)
        .applyQuaternion(quat)
        .add(new THREE.Vector3(offset[0], offset[1], offset[2]));
      pts.push([tmp.x, tmp.y, tmp.z, r.ridge ?? 1, r.axial ?? frac]);
    }
    return pts;
  });

  const pushTri = (a, b, c) => {
    out.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    out.ridge.push(a[3], b[3], c[3]);
    out.axial.push(a[4], b[4], c[4]);
    if (out.part) out.part.push(part, part, part);
    if (out.mode) out.mode.push(mode, mode, mode);
  };

  for (let r = 0; r < rings.length - 1; r++) {
    const curr = ringVerts[r];
    const next = ringVerts[r + 1];
    const currZero = rings[r].ry <= 1e-5 && rings[r].rz <= 1e-5;
    const nextZero = rings[r + 1].ry <= 1e-5 && rings[r + 1].rz <= 1e-5;
    for (let k = 0; k < sides; k++) {
      const kN = (k + 1) % sides;
      if (currZero && !nextZero) pushTri(curr[0], next[k], next[kN]);
      else if (!currZero && nextZero) pushTri(curr[k], next[0], curr[kN]);
      else if (!currZero && !nextZero) {
        pushTri(curr[k], next[k], next[kN]);
        pushTri(curr[k], next[kN], curr[kN]);
      }
    }
  }
}

/** 闭合三角面集合的有符号体积（×6）—— 用于统一朝外绕序 */
function signedVolume6(pos) {
  let vol = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    vol += ax * nx + ay * ny + az * nz;
  }
  return vol;
}

/** 把一批三角面（pos + 每顶点标量数组）翻转到朝外绕序，再算平面法线、建几何 */
function finalizeFaceted(pos, extra) {
  if (signedVolume6(pos) < 0) {
    const swapKeys = Object.keys(extra);
    for (let i = 0; i < pos.length; i += 9) {
      for (let k = 0; k < 3; k++) {
        const t = pos[i + 3 + k];
        pos[i + 3 + k] = pos[i + 6 + k];
        pos[i + 6 + k] = t;
      }
      const sIdx = i / 3;
      for (const key of swapKeys) {
        const arr = extra[key];
        const t = arr[sIdx + 1];
        arr[sIdx + 1] = arr[sIdx + 2];
        arr[sIdx + 2] = t;
      }
    }
  }
  const nrm = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (let k = 0; k < 3; k++) {
      nrm[i + k * 3] = nx;
      nrm[i + k * 3 + 1] = ny;
      nrm[i + k * 3 + 2] = nz;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  for (const key of Object.keys(extra)) {
    geo.setAttribute(key, new THREE.BufferAttribute(new Float32Array(extra[key]), 1));
  }
  return geo;
}

/**
 * 飞冰冰晶本体（合并为一个 draw call）：
 *   · 主冰枪（mode 0）：上游 Hero Lance —— x −1.92..1.96，最大半径 0.25 的细长八棱冰枪；
 *   · 4 根伴随冰簇（mode 1）：平行主枪、绕轴偏移的细针；
 *   · 3 片尾翼（mode 2）：尾端三向薄翼。
 * 每个顶点带 `aCrystal` vec4 = (ridge, axial, part, mode)。
 *
 * @returns {THREE.BufferGeometry}
 */
export function buildDartCrystalGeometry() {
  const out = { pos: [], ridge: [], axial: [], part: [], mode: [] };

  // ---- 主冰枪（mode 0，part 0 = 外壳 / part 1 = 内核）----
  pushPrism(out, {
    sides: 8, twist: 0.08, part: 0, mode: 0,
    rings: [
      { x: -1.92, ry: 0, rz: 0, ridge: 1, axial: 0 },
      { x: -1.48, ry: 0.115, rz: 0.105, ridge: 0.45, axial: 0.12 },
      { x: -0.78, ry: 0.148, rz: 0.136, ridge: 0.55, axial: 0.3 },
      { x: -0.18, ry: 0.172, rz: 0.158, ridge: 0.65, axial: 0.45 },
      { x: 0.14, ry: 0.252, rz: 0.228, ridge: 1, axial: 0.55 },
      { x: 0.54, ry: 0.236, rz: 0.208, ridge: 0.9, axial: 0.66 },
      { x: 1.18, ry: 0.128, rz: 0.112, ridge: 0.85, axial: 0.82 },
      { x: 1.96, ry: 0, rz: 0, ridge: 1, axial: 1 },
    ],
  });
  pushPrism(out, {
    sides: 6, part: 1, mode: 0,
    rings: [
      { x: -1.1, ry: 0, rz: 0, ridge: 1, axial: 0.18 },
      { x: 0.1, ry: 0.072, rz: 0.072, ridge: 1, axial: 0.54 },
      { x: 1.15, ry: 0.058, rz: 0.058, ridge: 1, axial: 0.82 },
      { x: 2.0, ry: 0, rz: 0, ridge: 1, axial: 1 },
    ],
  });

  // ---- 4 根伴随冰簇（mode 1）：绕轴均布的细针，平行主枪 ----
  const companions = [
    { len: 1.68, rad: 0.078, x: -0.22, ang: 0.42, r: 0.72 },
    { len: 1.46, rad: 0.07, x: -0.68, ang: 2.02, r: 0.68 },
    { len: 1.56, rad: 0.074, x: -0.44, ang: 3.64, r: 0.76 },
    { len: 1.32, rad: 0.064, x: -0.96, ang: 5.2, r: 0.64 },
  ];
  companions.forEach((sp, i) => {
    const half = sp.len * 0.5;
    pushPrism(out, {
      sides: 6, twist: 0.06, part: i, mode: 1,
      offset: [sp.x, Math.cos(sp.ang) * sp.r * 0.72, Math.sin(sp.ang) * sp.r * 0.72],
      rings: [
        { x: -half * 0.96, ry: 0, rz: 0, ridge: 0.95, axial: 0 },
        { x: -half * 0.22, ry: sp.rad * 0.86, rz: sp.rad * 0.76, ridge: 0.65, axial: 0.36 },
        { x: half * 0.3, ry: sp.rad, rz: sp.rad * 0.88, ridge: 0.95, axial: 0.65 },
        { x: half * 1.14, ry: 0, rz: 0, ridge: 1, axial: 1 },
      ],
    });
  });

  // ---- 3 片尾翼（mode 2）：绕轴 120° 均布的薄翼 ----
  for (let f = 0; f < 3; f++) {
    const ang = (f / 3) * Math.PI * 2 + 0.35;
    pushPrism(out, {
      sides: 6, part: f, mode: 2,
      rotEuler: [ang, 0, 0],
      offset: [0, Math.cos(ang) * 0.34, Math.sin(ang) * 0.34],
      rings: [
        { x: -0.55, ry: 0.02, rz: 0.09, ridge: 0.85, axial: 0.42 },
        { x: -1.26, ry: 0.02, rz: 0.3, ridge: 0.95, axial: 0.24 },
        { x: -2.0, ry: 0, rz: 0.05, ridge: 1, axial: 0.08 },
      ],
    });
  }

  return finalizeFaceted(out.pos, {
    aRidge: out.ridge,
    aAxial: out.axial,
    aPart: out.part,
    aMode: out.mode,
  });
}

// ---------------------------------------------------------------- 双螺旋霜带拖尾

/**
 * 双螺旋霜带（参数化几何，世界坐标由 shader 重建）。
 * 顶点 `(u, side, 0)`：u 从 0（贴近冰晶那头）到 1（尾端）；side = ±1。
 * 5 组参数（外圈双螺旋 2 + 内圈双螺旋 2 + 中线 1）× 2 正交条带 = 10 条。
 * `aMeta` vec4 = (id, orth, phase, radius)。
 *
 * @param {number} [segs=FX.trailSegs]
 * @returns {THREE.BufferGeometry}
 */
export function buildTrailRibbonGeometry(segs = FX.trailSegs) {
  const steps = Math.max(2, Math.round(segs));
  const groups = [
    { id: 0, phase: 0, rad: FX.trailRadius },
    { id: 1, phase: Math.PI, rad: FX.trailRadius },
    { id: 2, phase: Math.PI * 0.5, rad: FX.trailRadiusCore },
    { id: 3, phase: Math.PI * 1.5, rad: FX.trailRadiusCore },
    { id: 4, phase: 0, rad: 0 },
  ];
  const pos = [];
  const meta = [];
  const idx = [];
  for (const g of groups) {
    for (let orth = 0; orth < 2; orth++) {
      const base = pos.length / 3;
      for (let j = 0; j <= steps; j++) {
        const u = j / steps;
        for (let side = 0; side < 2; side++) {
          pos.push(u, side * 2 - 1, 0);
          meta.push(g.id, orth, g.phase, g.rad);
        }
      }
      for (let j = 0; j < steps; j++) {
        const a = base + j * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('aMeta', new THREE.BufferAttribute(new Float32Array(meta), 4));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geo;
}

// ---------------------------------------------------------------- 命中冰晶尖刺冠

/** 18 根冰晶尖刺的方向 / 长度 / 半径 / 延迟（取自上游 spireSpecs 的径向部分，去掉了 +X 前倾） */
const SPIRE_SPECS = [
  { dir: [0.44, 0.9, 0.04], len: 3.72, rad: 1.48, delay: 0 },
  { dir: [0.24, 0.92, 0.36], len: 2.95, rad: 1.18, delay: 0.002 },
  { dir: [0.3, 0.88, -0.4], len: 2.82, rad: 1.14, delay: 0.003 },
  { dir: [-0.46, 0.8, 0.38], len: 2.38, rad: 1.04, delay: 0.004 },
  { dir: [-0.52, 0.78, -0.34], len: 2.25, rad: 1.0, delay: 0.005 },
  { dir: [0.68, 0.62, 0.42], len: 2.48, rad: 1.02, delay: 0.004 },
  { dir: [0.66, 0.64, -0.44], len: 2.35, rad: 0.96, delay: 0.005 },
  { dir: [-0.08, 0.74, 0.68], len: 2.18, rad: 0.92, delay: 0.006 },
  { dir: [-0.12, 0.76, -0.66], len: 2.22, rad: 0.94, delay: 0.007 },
  { dir: [-0.74, 0.66, 0.05], len: 2.05, rad: 0.9, delay: 0.008 },
  { dir: [0.92, 0.36, 0.14], len: 1.82, rad: 0.82, delay: 0.006 },
  { dir: [0.82, 0.38, -0.44], len: 1.62, rad: 0.78, delay: 0.008 },
  { dir: [0.48, 0.34, 0.82], len: 1.56, rad: 0.74, delay: 0.009 },
  { dir: [-0.36, 0.36, 0.86], len: 1.52, rad: 0.72, delay: 0.01 },
  { dir: [-0.88, 0.4, 0.26], len: 1.58, rad: 0.76, delay: 0.011 },
  { dir: [-0.82, 0.38, -0.42], len: 1.48, rad: 0.72, delay: 0.012 },
  { dir: [-0.22, 0.34, -0.92], len: 1.54, rad: 0.74, delay: 0.01 },
  { dir: [0.44, 0.36, -0.84], len: 1.64, rad: 0.76, delay: 0.008 },
];

/**
 * 命中冰晶尖刺冠：18 根沿球面方向伸出的六棱尖刺（根在原点）。
 * 顶点位置已按方向/长度烘好，shader 里按 `uBurstAge` 与 `aMeta.y`（delay）做生长缩放。
 * `aMeta` vec4 = (len, delay, idFrac, radScale)。
 *
 * @param {number} [count=FX.spireCount] 最多 18（数据表固定）
 * @returns {THREE.BufferGeometry}
 */
export function buildSpireCrownGeometry(count = FX.spireCount) {
  const n = Math.max(1, Math.min(SPIRE_SPECS.length, Math.round(count)));
  const pos = [];
  const extraRidge = [];
  const extraAxial = [];
  const extraMeta = [];
  const xAxis = new THREE.Vector3(1, 0, 0);
  const quat = new THREE.Quaternion();
  const dir = new THREE.Vector3();
  const v = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const sp = SPIRE_SPECS[i];
    dir.set(sp.dir[0], sp.dir[1], sp.dir[2]).normalize();
    quat.setFromUnitVectors(xAxis, dir);
    // 模板棱柱：x 0..1，半径随 x 先粗后收尖
    const rings = [
      { x: 0, ry: 0.02, rz: 0.02, ridge: 0.5, axial: 0 },
      { x: 0.16, ry: 0.16, rz: 0.14, ridge: 0.7, axial: 0.16 },
      { x: 0.44, ry: 0.15, rz: 0.13, ridge: 0.9, axial: 0.44 },
      { x: 0.76, ry: 0.09, rz: 0.08, ridge: 0.95, axial: 0.76 },
      { x: 1, ry: 0, rz: 0, ridge: 1, axial: 1 },
    ];
    const local = { pos: [], ridge: [], axial: [] };
    pushPrism(local, { rings, sides: 6, twist: 0.06, part: 0, mode: 0 });
    const cnt = local.pos.length / 3;
    for (let k = 0; k < cnt; k++) {
      v.set(
        local.pos[k * 3] * sp.len,
        local.pos[k * 3 + 1] * sp.rad,
        local.pos[k * 3 + 2] * sp.rad,
      ).applyQuaternion(quat);
      pos.push(v.x, v.y, v.z);
      extraRidge.push(local.ridge[k]);
      extraAxial.push(local.axial[k]);
      extraMeta.push(sp.len, sp.delay, i / n, sp.rad);
    }
  }
  const geo = finalizeFaceted(pos, { aRidge: extraRidge, aAxial: extraAxial });
  // aMeta 是 vec4（finalizeFaceted 只处理 itemSize=1 的标量数组，这里单独挂）
  geo.setAttribute('aMeta', new THREE.BufferAttribute(new Float32Array(extraMeta), 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geo;
}

// ---------------------------------------------------------------- 碎冰粒子（实例化）

/**
 * 可复现 LCG（与上游 createRng 同式）—— 几何种子确定性。
 * @param {number} seed @returns {() => number}
 */
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 单片冰棱模板几何（上游 buildSingleIceShardGeo：6 边闭合棱柱，两端收尖）。
 * 顶点属性：position / normal / aFacet(vec2 = ridge, axial)。
 * @returns {THREE.BufferGeometry}
 */
function buildSingleIceShardGeo() {
  const out = { pos: [], ridge: [], axial: [], part: [], mode: [] };
  pushPrism(out, {
    sides: 6, twist: 0.14, part: 0, mode: 0,
    rings: [
      { x: -0.68, ry: 0, rz: 0, ridge: 1, axial: 0 },
      { x: -0.14, ry: 0.21, rz: 0.165, ridge: 0.75, axial: 0.38 },
      { x: 0.24, ry: 0.185, rz: 0.15, ridge: 0.88, axial: 0.66 },
      { x: 0.84, ry: 0, rz: 0, ridge: 1, axial: 1 },
    ],
  });
  const geo = finalizeFaceted(out.pos, { aRidge: out.ridge, aAxial: out.axial });
  // 合并成单个 vec2（属性总数压到 ≤7 个 vertex buffer：WebGPU maxVertexBuffers=8）
  const n = geo.getAttribute('position').count;
  const ridge = geo.getAttribute('aRidge').array;
  const axial = geo.getAttribute('aAxial').array;
  const facet = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    facet[i * 2] = ridge[i];
    facet[i * 2 + 1] = axial[i];
  }
  geo.deleteAttribute('aRidge');
  geo.deleteAttribute('aAxial');
  geo.setAttribute('aFacet', new THREE.BufferAttribute(facet, 2));
  return geo;
}

/**
 * 碎冰粒子几何（拖尾冰屑 + 命中飞溅，合一实例化 draw call）。
 *
 * 逐实例属性：
 *   aSeed  vec4 随机种子（方向 / 速度 / 寿命 / 旋转）
 *   aExtra vec4（模式内比例、速度 / 尺寸 / 旋转相位）
 *   aMode  float 0 = 拖尾冰屑（飞行期），1 = 命中飞溅（冰爆期）
 *
 * 属性总数 = position + normal + aFacet + aSeed + aExtra + aMode = 6（≤7，
 * WebGPU `maxVertexBuffers=8` 硬约束，超了管线创建失败整池零像素）。
 *
 * @param {number} [chipCount=FX.chipCount]
 * @param {number} [shrapnelCount=FX.shrapnelCount]
 * @param {number} [seed=FX.shardSeed]
 * @returns {THREE.InstancedBufferGeometry}
 */
export function buildIceShardGeometry(
  chipCount = FX.chipCount, shrapnelCount = FX.shrapnelCount, seed = FX.shardSeed,
) {
  const chips = Math.max(0, Math.round(chipCount));
  const shrap = Math.max(0, Math.round(shrapnelCount));
  const total = chips + shrap;
  const base = buildSingleIceShardGeo();
  const geo = new THREE.InstancedBufferGeometry();
  if (base.getIndex()) geo.setIndex(base.getIndex().clone());
  geo.setAttribute('position', base.getAttribute('position').clone());
  geo.setAttribute('normal', base.getAttribute('normal').clone());
  geo.setAttribute('aFacet', base.getAttribute('aFacet').clone());
  base.dispose();

  const rngChips = createRng(seed ^ 2276147);
  const rngShrap = createRng(seed ^ 4513109);
  const aSeed = new Float32Array(total * 4);
  const aExtra = new Float32Array(total * 4);
  const aMode = new Float32Array(total);
  for (let i = 0; i < chips; i++) {
    aSeed[i * 4] = rngChips();
    aSeed[i * 4 + 1] = rngChips();
    aSeed[i * 4 + 2] = rngChips();
    aSeed[i * 4 + 3] = rngChips();
    aExtra[i * 4] = chips > 0 ? i / chips : 0;
    aExtra[i * 4 + 1] = rngChips();
    aExtra[i * 4 + 2] = rngChips();
    aExtra[i * 4 + 3] = rngChips();
    aMode[i] = 0;
  }
  for (let j = 0; j < shrap; j++) {
    const i = chips + j;
    aSeed[i * 4] = rngShrap();
    aSeed[i * 4 + 1] = rngShrap();
    aSeed[i * 4 + 2] = rngShrap();
    aSeed[i * 4 + 3] = rngShrap();
    aExtra[i * 4] = shrap > 0 ? j / shrap : 0;
    aExtra[i * 4 + 1] = rngShrap();
    aExtra[i * 4 + 2] = rngShrap();
    aExtra[i * 4 + 3] = rngShrap();
    aMode[i] = 1;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 4));
  geo.setAttribute('aExtra', new THREE.InstancedBufferAttribute(aExtra, 4));
  geo.setAttribute('aMode', new THREE.InstancedBufferAttribute(aMode, 1));
  geo.instanceCount = total;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geo;
}

// ---------------------------------------------------------------- 星芒微光尘埃（实例化 quad）

/**
 * 尘埃 quad 几何（billboard，世界坐标由 shader 从飞行/落点参数重建）。
 * 逐实例属性：aSeed vec4 / aExtra vec4（aExtra.x = 0..1 比例，用于区分飞行期 / 冰爆期）。
 * 属性总数 = position + uv + aSeed + aExtra = 4。
 *
 * @param {number} [dustCount=FX.dustCount]
 * @param {number} [seed=FX.dustSeed]
 * @returns {THREE.InstancedBufferGeometry}
 */
export function buildDustGeometry(dustCount = FX.dustCount, seed = FX.dustSeed) {
  const count = Math.max(1, Math.round(dustCount));
  const rng = createRng(seed ^ 3394628);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  ]), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
  ]), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  const aSeed = new Float32Array(count * 4);
  const aExtra = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    aSeed[i * 4] = rng();
    aSeed[i * 4 + 1] = rng();
    aSeed[i * 4 + 2] = rng();
    aSeed[i * 4 + 3] = rng();
    aExtra[i * 4] = i / count;
    aExtra[i * 4 + 1] = rng();
    aExtra[i * 4 + 2] = rng();
    aExtra[i * 4 + 3] = rng();
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 4));
  geo.setAttribute('aExtra', new THREE.InstancedBufferAttribute(aExtra, 4));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geo;
}

// ---------------------------------------------------------------- 命中地面霜封星盘

/**
 * 轮廓贴合的 N 边形圆盘（上游 buildFittedDiscGeo）：平铺在 XZ 平面（贴地）。
 * uv 与 PlaneGeometry(2R) 同口径（中心 0.5 / 边缘 0..1）；本地坐标在 [-1,1]。
 * 比正方形少 17~28% 空白外角 overdraw。
 *
 * @param {number} [halfExtent=FX.groundSealRadius]
 * @param {number} [sides=FX.groundSealSides]
 * @returns {THREE.BufferGeometry}
 */
export function buildGroundSealGeometry(
  halfExtent = FX.groundSealRadius, sides = FX.groundSealSides,
) {
  const R = Math.max(0.1, halfExtent);
  const n = Math.max(6, Math.round(sides));
  const rOut = R / Math.cos(Math.PI / n);
  const pos = [0, 0, 0];
  const uv = [0.5, 0.5];
  const idx = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const cx = Math.cos(a) * rOut;
    const cy = Math.sin(a) * rOut;
    pos.push(cx, 0, -cy);
    uv.push(0.5 + cx / (R * 2), 0.5 + cy / (R * 2));
  }
  for (let i = 0; i < n; i++) idx.push(0, 1 + i, 1 + ((i + 1) % n));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geo;
}
