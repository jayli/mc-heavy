// src/render/frost-dart-material.js — 战锤飞冰的 TSL 材质（2026-12-23）
//
// 移植来源：00GameDevs «霜晶飛矢 / Frostcrystal Dart»（MIT）。
// 上游是原生 GLSL `ShaderMaterial`（Three.js WebGL）；⚠️ 本仓 WebGPU 唯一后端
// （NodeMaterial 不注册 ShaderMaterial，v3.20 实测）⇒ **全部 TSL 重写**。
//
// 三个 pass：
//   CRYSTAL —— 冰晶本体（主冰枪 + 伴随冰簇 + 尾翼）：faceted 宝石切面着色
//   TRAIL   —— 双螺旋霜带（additive，参数化几何，世界坐标由 shader 重建）
//   SPIRE   —— 命中冰晶尖刺冠（自发光晶体，按 uBurstAge 生长 + 末段淡出）
//
// ## TSL 口径（与 storm-lance-material / cinder-fall-material 同源，每条都有实测依据）
//   ① 世界摆放走 `vertexNode`，不靠 `positionNode`；
//   ② varying 用 `varyingProperty`，顶点写、片元读；
//   ③ 反向 smoothstep 写 `oneMinus(smoothstep(...))`；
//   ④ 常量色显式拆分量 `vec3(c.r,c.g,c.b)`（`vec3(Color)` 输出纯黑且零报错）；
//   ⑤ 多层 `mix` 嵌套，不链式 `.mix()`；
//   ⑥ 节点不与裸 JS 数字做算术（一律 `.mul()/.add()`）；
//   ⑦ `Fn` 不返回多键对象。
//
// **主线程专用**：构造 NodeMaterial 必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute, uv,
  varyingProperty, mx_noise_float as perlin,
  cameraProjectionMatrix, cameraViewMatrix, modelViewMatrix, modelWorldMatrix, cameraPosition,
  positionGeometry, normalGeometry,
  sin, cos, abs, pow, mix, smoothstep, oneMinus, clamp, max, min, mod, atan, sqrt, step, select, and, Discard,
  normalize, length, dot, cross, exp,
} from 'three/tsl';
import { FROST_DART_FX as FX } from './frost-dart-config.js';

/** hex → 显式分量 vec3（口径 ④，禁 `vec3(Color)`） */
function rgb(hex) {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

function makeUniforms() {
  return {
    /** 绝对秒 */
    uTime: uniform(0),
    /** 冰晶世界原点（手点） */
    uOrigin: uniform(new THREE.Vector3()),
    /** 飞行方向（单位向量） */
    uDir: uniform(new THREE.Vector3(0, 0, -1)),
    /** 已飞距离（格） */
    uHead: uniform(0),
    /** 拖尾长度上限（格） */
    uTrailLen: uniform(FX.trailLength),
    /** 拖尾整体不透明度（命中后淡出） */
    uTrailFade: uniform(0),
    /** 命中冰爆已过时间（秒） */
    uBurstAge: uniform(0),
    /** 命中冰爆寿命（秒） */
    uBurstLife: uniform(FX.burstLifeSeconds),
    /** 逐发随机种子 */
    uSeed: uniform(0),
    /** 施放时刻（绝对秒）—— 碎冰/尘埃按它 + 飞行时长推进 */
    uFireAt: uniform(0),
    /** 飞行时长（秒）= length / speed */
    uFlightDur: uniform(0.4),
    /** 飞行距离（格） */
    uLength: uniform(FX.range),
    /** 落点世界坐标 */
    uTarget: uniform(new THREE.Vector3()),
    /** 落点处地面高度（无地面时 = 落点 y） */
    uGroundY: uniform(0),
    uGain: uniform(FX.gain),
    uGlow: uniform(FX.glow),
  };
}

/** 公共设置（口径见文件头） */
function tune(mat) {
  mat.transparent = true;
  mat.depthWrite = false;
  mat.depthTest = true;
  mat.side = THREE.DoubleSide;
  mat.fog = false;
  mat.lights = false;
  return mat;
}

/**
 * 冰晶的宝石切面着色（CRYSTAL 与 SPIRE 共用）。
 * 4 档明暗（深蓝 → 中蓝 → 主青）+ 脊线高光 + 尖端热 + 菲涅尔 + 内部脉络。
 *
 * @param {{N:object, V:object, axial:object, ridge:object, part:object, mode:object,
 *          flash:object|null}} n 节点集合（`flash` 为破土闪光节点，仅 SPIRE 传）
 * @returns {object} 颜色节点 vec3
 */
function shadeCrystal({ N, V, axial, ridge, part, mode, flash }) {
  const ndv = clamp(abs(dot(N, V)), 0, 1);
  const fres = pow(oneMinus(ndv), float(3.0));
  const L1 = normalize(vec3(0.3812, 0.7805, 0.5083));
  const L2 = normalize(vec3(-0.7195, -0.2199, -0.6596));
  const diff1 = max(dot(N, L1), float(0));
  const lightVal = clamp(
    diff1.mul(0.88).add(max(dot(N, L2), float(0)).mul(0.16)).add(0.03), 0, 1,
  );
  const H1 = normalize(L1.add(V));
  const spec = smoothstep(0.35, 0.72, pow(max(dot(N, H1), float(0)), float(42)).mul(1.35));

  // 4 档硬边光带（上游 crystalSharpness 的分档在固定阈值下的收敛形态）
  const band1 = smoothstep(0.24, 0.34, lightVal);
  const band2 = smoothstep(0.64, 0.74, lightVal);
  let col = mix(rgb(FX.colorDeep).mul(0.85), rgb(FX.colorMid), band1);
  col = mix(col, rgb(FX.colorPrimary), band2.mul(0.62));

  const tipHeat = pow(smoothstep(0.72, 1.0, axial), 1.65);
  // 内部脉络（低强度噪声，读作冰内裂纹）
  const vein = smoothstep(0.40, 0.95, perlin(axial.mul(6.0).add(part.mul(3.7))));
  col = col.add(rgb(FX.colorPrimary).mul(vein).mul(0.22).mul(oneMinus(tipHeat).mul(0.5).add(0.5)));
  col = mix(col, rgb(FX.colorAccent), fres.mul(0.30).mul(oneMinus(tipHeat)));
  col = col.add(rgb(FX.colorPrimary).mul(fres).mul(0.62));

  const coreAccent = clamp(
    spec.mul(0.88).add(ridge.mul(0.22)).add(tipHeat.mul(0.66)), 0, 0.92,
  );
  col = mix(col, rgb(FX.colorCore), coreAccent);

  // 内核层（主冰枪 part 1）：亮青芯
  const innerSel = and(mode.lessThan(0.5), part.greaterThan(0.5));
  const innerCol = mix(rgb(FX.colorPrimary), rgb(FX.colorCore),
    clamp(tipHeat.mul(0.35).add(0.65), 0, 1)).mul(1.28);
  col = select(innerSel, innerCol, col);

  // 冰爆瞬间整体提亮
  if (flash) col = col.add(rgb(FX.colorCore).mul(flash).mul(0.6));
  return col.mul(FX.gain);
}

/**
 * 冰晶本体材质（CRYSTAL）。
 * 顶点用世界法线/世界位置 ⇒ 不需要额外 uniform（颜色完全由几何属性与世界空间光照决定）。
 */
function makeCrystalPass() {
  const vN = varyingProperty('vec3', 'vFdCN');
  const vWp = varyingProperty('vec3', 'vFdCWp');
  const vAxial = varyingProperty('float', 'vFdCAxial');
  const vRidge = varyingProperty('float', 'vFdCRidge');
  const vPart = varyingProperty('float', 'vFdCPart');
  const vMode = varyingProperty('float', 'vFdCMode');

  const vertex = Fn(() => {
    const n = normalize(modelWorldMatrix.mul(vec4(normalGeometry, 0)).xyz);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz;
    vN.assign(n);
    vWp.assign(wp);
    vAxial.assign(attribute('aAxial', 'float'));
    vRidge.assign(attribute('aRidge', 'float'));
    vPart.assign(attribute('aPart', 'float'));
    vMode.assign(attribute('aMode', 'float'));
    return cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionGeometry, 1)));
  });

  const color = Fn(() => {
    const N = normalize(vN);
    const V = normalize(cameraPosition.sub(vWp));
    const col = shadeCrystal({
      N, V, axial: vAxial, ridge: vRidge, part: vPart, mode: vMode, flash: null,
    });
    return vec4(col, 1);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  // 冰晶是不透明实体：NormalBlending + 写深度（读作实心冰体，不是半透明雾）
  mat.blending = THREE.NormalBlending;
  mat.transparent = false;
  mat.depthWrite = true;
  mat.side = THREE.FrontSide;
  return mat;
}

/**
 * 双螺旋霜带材质（TRAIL，additive）。
 * 参数化几何 `(u, side)`，世界坐标由 shader 从 uOrigin/uDir/uHead 重建
 * （因此本材质用 `cameraViewMatrix`，渲染器不得给拖尾 mesh 写变换）。
 * @param {object} U uniform 组
 */
function makeTrailPass(U) {
  const vU = varyingProperty('float', 'vFdTU');
  const vSide = varyingProperty('float', 'vFdTSide');
  const vFade = varyingProperty('float', 'vFdTFade');
  const vId = varyingProperty('float', 'vFdTId');

  const vertex = Fn(() => {
    const u = positionGeometry.x;
    const side = positionGeometry.y;
    const meta = attribute('aMeta', 'vec4');
    const id = meta.x;
    const orth = meta.y;
    const phase = meta.z;
    const rad = meta.w;

    const isCore = id.greaterThan(1.5);
    const isSlip = id.greaterThan(3.5);
    const span = max(min(U.uHead, U.uTrailLen), float(0.001));
    const along = max(U.uHead.sub(u.mul(span)), float(0));
    const x = U.uOrigin.add(U.uDir.mul(along));

    // 轨道正交基：n1 ⊥ uDir，n2 = uDir × n1
    const n1Raw = cross(U.uDir, vec3(0, 1, 0));
    const n1len = length(n1Raw);
    const n1 = normalize(select(n1len.greaterThan(1e-4), n1Raw, cross(U.uDir, vec3(0, 0, 1))));
    const n2 = normalize(cross(U.uDir, n1));

    const twistRate = select(isCore, float(FX.trailTwistCore), float(FX.trailTwist));
    const spinSign = select(mod(id, 2.0).lessThan(0.5), float(1), float(-1));
    const a = phase
      .add(along.mul(twistRate).mul(spinSign))
      .sub(U.uTime.mul(select(isCore, float(3.2), float(2.1))));
    const ca = cos(a), sa = sin(a);
    const radDir = n1.mul(ca).add(n2.mul(sa));
    const tanDir = n1.mul(sa).negate().add(n2.mul(ca));

    const radEnv = smoothstep(0.0, 0.14, u).mul(u.mul(0.65).add(1.0));
    const center = x.add(radDir.mul(rad.mul(radEnv)));

    const baseW = select(isCore, float(FX.trailWidthCore), float(FX.trailWidth));
    const width = baseW.mul(smoothstep(0.0, 0.1, u)).mul(pow(max(oneMinus(u), float(0)), float(0.75)));
    const radDirEff = select(isSlip, vec3(0, 1, 0), radDir);
    const tanDirEff = select(isSlip, vec3(0, 0, 1), tanDir);
    const widthDir = select(orth.lessThan(0.5), radDirEff, tanDirEff);
    const p = center.add(widthDir.mul(side.mul(width)));

    vU.assign(u);
    vSide.assign(side);
    vId.assign(id);
    vFade.assign(clamp(U.uTrailFade, 0, 1));
    return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));
  });

  const color = Fn(() => {
    const across = abs(clamp(vSide, -1, 1));
    const coreLine = exp(across.mul(across).mul(-16.0));
    const glowSkirt = exp(across.mul(across).mul(-3.6)).mul(0.26).mul(U.uGlow);
    const edgeFade = oneMinus(smoothstep(0.32, 1.0, across));
    // 噪声侵蚀（沿程的细丝断裂感）
    const streak = perlin(vec3(vU.mul(7.0).sub(U.uTime.mul(4.2)).add(vId.mul(1.7)),
      across.mul(2.2), U.uSeed));
    const erode = smoothstep(-0.35, 0.35, streak.add(coreLine.mul(0.3)));
    const alongFade = smoothstep(0.0, 0.08, vU).mul(pow(max(oneMinus(vU), float(0)), 1.35));
    const baseCol = mix(rgb(FX.colorMid), rgb(FX.colorPrimary),
      clamp(oneMinus(vU.mul(0.55)).add(coreLine.mul(0.45)).add(glowSkirt), 0, 1));
    const col = mix(baseCol, rgb(FX.colorCore), coreLine.mul(oneMinus(vU).mul(0.6)));
    const a = clamp(edgeFade.mul(0.55).add(coreLine.mul(0.64)).add(glowSkirt),
      0, 1).mul(erode).mul(alongFade).mul(vFade).mul(FX.opacity);
    Discard(a.lessThanEqual(0.004));
    return vec4(col.mul(U.uGain).mul(FX.glow), a.mul(0.9));
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  mat.blending = THREE.AdditiveBlending;
  return mat;
}

/**
 * 命中冰晶尖刺冠材质（SPIRE）。
 * 顶点按 `uBurstAge` 与 aMeta.y 的延迟做爆发式生长，片元用冰晶着色 + 破土闪光 + 末段淡出。
 * @param {object} U uniform 组
 */
function makeSpirePass(U) {
  const vN = varyingProperty('vec3', 'vFdSN');
  const vWp = varyingProperty('vec3', 'vFdSWp');
  const vAxial = varyingProperty('float', 'vFdSAxial');
  const vRidge = varyingProperty('float', 'vFdSRidge');
  const vAge = varyingProperty('float', 'vFdSAge');

  const vertex = Fn(() => {
    const meta = attribute('aMeta', 'vec4');
    const delay = meta.y;
    const ageRaw = max(U.uBurstAge.sub(delay), float(0));
    const growT = clamp(ageRaw.div(float(FX.spireGrowSeconds)), 0, 1);
    // ease-out + 轻微 overshoot（上游 eruptT 同口径）
    const grow = oneMinus(pow(oneMinus(growT), float(3.2)))
      .mul(float(1).add(sin(growT.mul(Math.PI)).mul(0.09)));
    const s = float(FX.spireScale);
    const local = positionGeometry.mul(s);
    // 根部锁在原点：径向小幅收拢，纵向按 grow 长出；y 不低于地
    const rx = local.x.mul(mix(0.35, 1.0, grow));
    const rz = local.z.mul(mix(0.35, 1.0, grow));
    const y = max(local.y.mul(grow), float(-0.04));
    const p = vec3(rx, y, rz);
    const n = normalize(modelWorldMatrix.mul(vec4(normalGeometry, 0)).xyz);
    const wp = modelWorldMatrix.mul(vec4(p, 1)).xyz;
    vN.assign(n);
    vWp.assign(wp);
    vAxial.assign(attribute('aAxial', 'float'));
    vRidge.assign(attribute('aRidge', 'float'));
    vAge.assign(clamp(U.uBurstAge.div(max(U.uBurstLife, float(1e-3))), 0, 1));
    return cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(p, 1)));
  });

  const color = Fn(() => {
    const N = normalize(vN);
    const V = normalize(cameraPosition.sub(vWp));
    const flash = exp(U.uBurstAge.mul(-8.0));
    const col = shadeCrystal({
      N, V, axial: vAxial, ridge: vRidge,
      part: float(0), mode: float(0), flash,
    });
    // 末段淡出（最后 25% 寿命）
    const fade = oneMinus(smoothstep(0.75, 1.0, vAge));
    Discard(fade.lessThanEqual(0.01));
    return vec4(col, fade);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  mat.blending = THREE.NormalBlending;
  mat.side = THREE.FrontSide;
  mat.depthWrite = true;
  return mat;
}

/**
 * 星芒核心贴图（canvas 径向渐变 + 四向星芒，零 shader —— 照祭坛飞龙火球的既有手法）。
 * 白热中心 → 淡蓝 → 青 → 透明边缘；叠加水平/垂直/对角星芒线。
 * ⚠️ 主线程专用（canvas 2D）；单测注入假纹理免 canvas。
 *
 * @param {number} [size=128]
 * @returns {THREE.CanvasTexture}
 */
export function makeFrostFlashTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.25, 'rgba(210, 245, 255, 0.85)');
  g.addColorStop(0.55, 'rgba(78, 232, 255, 0.34)');
  g.addColorStop(1.0, 'rgba(16, 112, 232, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // 四向星芒（水平 / 垂直 / 两条对角）
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const drawRay = (angle, len, width, alpha) => {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(angle);
    const rg = ctx.createLinearGradient(0, 0, len, 0);
    rg.addColorStop(0, `rgba(255,255,255,${alpha})`);
    rg.addColorStop(1, 'rgba(160,235,255,0)');
    ctx.strokeStyle = rg;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len, 0);
    ctx.moveTo(0, 0);
    ctx.lineTo(-len, 0);
    ctx.stroke();
    ctx.restore();
  };
  drawRay(0, c * 0.96, 5, 0.95);
  drawRay(Math.PI / 2, c * 0.9, 5, 0.95);
  drawRay(Math.PI / 4, c * 0.62, 3, 0.7);
  drawRay(-Math.PI / 4, c * 0.62, 3, 0.7);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 碎冰粒子材质（SHARD，实例化）：拖尾冰屑（mode 0）+ 命中飞溅（mode 1）。
 *
 * 上游 `INSTANCED_SHARD_VERT/FRAG` 的 TSL 重写：空间几何改用
 * `uOrigin + uDir` 路径基（本仓任意朝向飞行）→ 世界坐标；重力用世界 +Y
 * 与地面 `uGroundY` 反弹。法线用 Rodrigues 旋转逐实例陀螺。
 *
 * @param {object} U uniform 组
 */
function makeShardPass(U) {
  const vN = varyingProperty('vec3', 'vFdShN');
  const vWp = varyingProperty('vec3', 'vFdShWp');
  const vFacet = varyingProperty('vec2', 'vFdShFacet');
  const vFade = varyingProperty('float', 'vFdShFade');
  const vGlint = varyingProperty('float', 'vFdShGlint');

  /** 沿飞行路径的出生进度（上游 evalFlightProgress 同式） */
  const flightProgress = (frac) => {
    const inv = oneMinus(frac);
    return pow(inv, float(2.25)).mul(-1).add(1).mul(0.34).add(pow(frac, float(1.38)).mul(0.66));
  };

  /** Rodrigues 旋转向量 */
  const rotAxis = (p, axis, ang) => {
    const c = cos(ang);
    const s = sin(ang);
    const kxp = cross(axis, p);
    const kdp = dot(axis, p);
    return p.mul(c).add(kxp.mul(s)).add(axis.mul(kdp).mul(oneMinus(c)));
  };

  const vertex = Fn(() => {
    const seed = attribute('aSeed', 'vec4');
    const extra = attribute('aExtra', 'vec4');
    const mode = attribute('aMode', 'float');
    vFacet.assign(attribute('aFacet', 'vec2'));

    const isChip = mode.lessThan(0.5);
    const impactTime = U.uFireAt.add(U.uFlightDur);

    // ---- 时间轴：拖尾冰屑 born = fireAt + frac·flightDur；命中飞溅 born = impactTime + delay ----
    const bornChip = U.uFireAt.add(extra.x.mul(U.uFlightDur));
    const bornShrap = impactTime.add(float(FX.shrapnelDelayBase).add(seed.w.mul(FX.shrapnelDelaySpan)));
    const born = select(isChip, bornChip, bornShrap);
    const dur = select(isChip, float(FX.chipLifeMin).add(seed.z.mul(FX.chipLifeSpan)),
      float(FX.shrapnelLifeMin).add(seed.z.mul(FX.shrapnelLifeSpan)));
    const age = U.uTime.sub(born).toVar();
    const life = clamp(age.div(max(dur, float(1e-3))), 0, 1).toVar();
    const alive = step(float(0), age).mul(step(age, dur));

    // ---- 路径基 ----
    const dir = U.uDir;
    const sideRaw = cross(dir, vec3(0, 1, 0));
    const side = normalize(select(length(sideRaw).greaterThan(1e-4), sideRaw, cross(dir, vec3(0, 0, 1))));

    // ---- 拖尾冰屑位置（上游 trailing chips）----
    const spawnChip = U.uOrigin.add(dir.mul(U.uLength.mul(flightProgress(extra.x))));
    const angC = seed.x.mul(6.283185);
    const outSpd = float(0.55).add(seed.y.mul(1.40));
    const radialC = float(0.28).add(outSpd.mul(age).mul(0.55));
    const perpC = side.mul(cos(angC)).add(normalize(cross(side, dir)).mul(sin(angC)));
    const chipPos = spawnChip
      .add(perpC.mul(radialC))
      .add(dir.mul(age.mul(float(0.75).add(seed.w.mul(1.15))).negate()));
    const chipY = chipPos.y.sub(age.mul(age).mul(2.35));

    // ---- 命中飞溅位置（上游 impact shrapnel，弹道 + 阻力积分）----
    const phi = seed.x.mul(6.283185);
    const cosTheta = float(-0.25).add(seed.y.mul(1.22));
    const sinTheta = sqrt(max(float(0), oneMinus(cosTheta.mul(cosTheta))));
    const velDir = normalize(
      dir.mul(cos(phi).mul(sinTheta).mul(0.92).add(0.12))
        .add(vec3(0, 1, 0).mul(cosTheta.add(0.32)))
        .add(side.mul(sin(phi).mul(sinTheta))),
    );
    const v0 = float(FX.shrapnelSpeedBase).add(extra.y.mul(FX.shrapnelSpeedSpan));
    const dragT = oneMinus(exp(age.mul(-FX.shrapnelDrag))).div(FX.shrapnelDrag);
    const shrapRaw = U.uTarget.add(velDir.mul(v0.mul(dragT).add(0.38)));
    const shrapPos = shrapRaw.add(vec3(0, age.mul(age).mul(-FX.shardGravity), 0));

    // 合并位置 + 地面反弹（弹到地板下时压回并衰减）
    const rawPos = select(isChip, vec3(chipPos.x, chipY, chipPos.z), shrapPos);
    const floorY = U.uGroundY.add(0.06);
    const under = rawPos.y.sub(floorY);
    const bounceY = floorY.add(abs(under).mul(0.28));
    const finalY = select(under.lessThan(0), bounceY, rawPos.y);
    const pos = vec3(rawPos.x, finalY, rawPos.z);

    // ---- 尺寸与透明度 ----
    const sizeChip = float(0.11).add(seed.w.mul(0.17))
      .mul(smoothstep(float(0), float(0.06), life))
      .mul(oneMinus(smoothstep(float(0.68), float(1), life)));
    const sizeShrap = float(0.14).add(extra.z.mul(0.24))
      .mul(oneMinus(smoothstep(float(0.72), float(1), life)));
    const shardScale = select(isChip, sizeChip, sizeShrap).mul(alive);
    const fadeChip = oneMinus(smoothstep(float(0.75), float(1), life));
    const fadeShrap = oneMinus(smoothstep(float(0.78), float(1), life));
    vFade.assign(select(isChip, fadeChip, fadeShrap).mul(alive));

    // ---- 逐实例旋转 ----
    const axis = normalize(seed.xyz.sub(0.5).add(vec3(0.01, 0.2, 0.03)));
    const spinAng = extra.w.mul(6.28).add(age.mul(float(4.5).add(seed.w.mul(7.5))));
    // 屏幕尺寸硬钳：在相机近处（命中点可能 2 格远）碎冰不能飊成满屏大块（照 cinder 粒子上限）
    // 模板半长 0.84 ⇒ 半长 ≤ depth × 1.4 × shardMaxScreen（1.4 = 2·tan(fov/2)）
    const depth = max(cameraViewMatrix.mul(vec4(pos, 1)).z.negate(), float(0.05));
    const scaleCap = depth.mul(float(FX.shardMaxScreen * 1.4 / 0.84));
    const localP = rotAxis(positionGeometry.mul(min(shardScale, scaleCap)), axis, spinAng);
    const wp = pos.add(localP);
    const wn = rotAxis(normalGeometry, axis, spinAng);
    vWp.assign(wp);
    vN.assign(wn);
    vGlint.assign(pow(max(float(0), sin(U.uTime.mul(12).add(seed.x.mul(41)))), float(10)));
    return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(wp, 1)));
  });

  const color = Fn(() => {
    Discard(vFade.lessThanEqual(0.02));
    const N = normalize(vN);
    const V = normalize(cameraPosition.sub(vWp));
    const fresnel = pow(oneMinus(clamp(abs(dot(N, V)), 0, 1)), float(3));
    const L1 = normalize(vec3(0.42, 0.86, 0.56));
    const lit = clamp(max(dot(N, L1), float(0)).mul(0.90).add(0.04), 0, 1);
    const H1 = normalize(L1.add(V));
    const spec = smoothstep(float(0.38), float(0.72), pow(max(dot(N, H1), float(0)), float(34)));
    const edgeLat = min(vFacet.y, oneMinus(vFacet.y));
    const bevel = oneMinus(smoothstep(float(0), float(0.11), edgeLat)).mul(0.45);

    let col = mix(rgb(FX.colorDeep).mul(0.88), rgb(FX.colorMid), smoothstep(float(0.22), float(0.40), lit));
    col = mix(col, rgb(FX.colorPrimary),
      smoothstep(float(0.60), float(0.80), lit).mul(0.65).add(fresnel.mul(0.55)));
    col = mix(col, rgb(FX.colorCore),
      clamp(spec.mul(0.85).add(bevel.mul(0.42)).add(vGlint.mul(0.65)), 0, 0.92));
    return vec4(col.mul(U.uGain), vFade);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  mat.blending = THREE.NormalBlending;
  mat.side = THREE.FrontSide;
  mat.depthWrite = true;
  return mat;
}

/**
 * 星芒微光尘埃材质（DUST，实例化 additive billboard）。
 *
 * 上游 `ADDITIVE_BILLBOARD_VERT/FRAG` Kind 0（snowflake glitter dust）的 TSL 重写：
 * 两相（飞行期 40% / 冰爆期 60%），屏幕尺寸硬钳，闪烁相位。
 *
 * @param {object} U uniform 组
 */
function makeDustPass(U) {
  const vFade = varyingProperty('float', 'vFdDuFade');
  const vTw = varyingProperty('float', 'vFdDuTw');
  const vKind = varyingProperty('float', 'vFdDuKind');
  const vP = varyingProperty('vec2', 'vFdDuP');

  const vertex = Fn(() => {
    const seed = attribute('aSeed', 'vec4');
    const extra = attribute('aExtra', 'vec4');
    const impactTime = U.uFireAt.add(U.uFlightDur);
    const isTrail = extra.x.lessThan(FX.dustTrailShare);

    // ---- 飞行期尘埃：沿路径出生，绕路径螺旋飘散下落 ----
    const fracT = extra.x.div(FX.dustTrailShare);
    const invT = oneMinus(fracT);
    const progT = pow(invT, float(2.25)).mul(-1).add(1).mul(0.34).add(pow(fracT, float(1.38)).mul(0.66));
    const bornT = U.uFireAt.add(fracT.mul(U.uFlightDur));
    const durT = float(FX.dustTrailLifeMin).add(seed.z.mul(FX.dustTrailLifeSpan));
    const ageT = U.uTime.sub(bornT);
    const lifeT = clamp(ageT.div(max(durT, float(1e-3))), 0, 1);
    const spawnT = U.uOrigin.add(U.uDir.mul(U.uLength.mul(progT)));
    const angT = seed.x.mul(6.283185).add(ageT.mul(0.8));
    const radT = float(0.24).add(seed.y.mul(0.82)).add(lifeT.mul(0.48));
    const dir = U.uDir;
    const sideRaw = cross(dir, vec3(0, 1, 0));
    const side = normalize(select(length(sideRaw).greaterThan(1e-4), sideRaw, cross(dir, vec3(0, 0, 1))));
    const posT = spawnT
      .add(side.mul(cos(angT).mul(radT)))
      .add(vec3(0, 1, 0).mul(sin(angT).mul(radT)))
      .add(dir.mul(ageT.mul(float(0.25).add(seed.w.mul(0.45))).negate()))
      .add(vec3(0, lifeT.mul(-0.62), 0));
    const fadeT = smoothstep(float(0), float(0.12), lifeT)
      .mul(oneMinus(smoothstep(float(0.65), float(1), lifeT)));
    const sizeT = float(0.075).add(seed.w.mul(0.145)).mul(sin(lifeT.mul(3.14159265)));

    // ---- 冰爆期尘埃：落点向外扩散 ----
    const fracI = extra.x.sub(FX.dustTrailShare).div(1 - FX.dustTrailShare);
    const bornI = impactTime.add(fracI.mul(FX.dustImpactDelaySpan));
    const durI = float(FX.dustImpactLifeMin).add(seed.z.mul(FX.dustImpactLifeSpan));
    const ageI = U.uTime.sub(bornI);
    const lifeI = clamp(ageI.div(max(durI, float(1e-3))), 0, 1);
    const easeI = oneMinus(pow(oneMinus(lifeI), float(2.2)));
    const phi = seed.x.mul(6.283185);
    const elev = seed.y.sub(0.25).mul(1.25);
    const dist = float(0.55).add(seed.z.mul(2.85)).mul(easeI);
    const jitterX = sin(U.uTime.mul(2.1).add(seed.w.mul(12))).mul(0.14);
    const jitterZ = cos(U.uTime.mul(1.9).add(seed.x.mul(11))).mul(0.14);
    const posI = U.uTarget
      .add(side.mul(cos(phi).mul(cos(elev)).mul(dist).add(jitterX)))
      .add(dir.mul(sin(phi).mul(cos(elev)).mul(dist).add(jitterZ)))
      .add(vec3(0, sin(elev).mul(dist).add(lifeI.mul(0.40)).sub(lifeI.mul(lifeI).mul(0.95)), 0));
    const fadeI = smoothstep(float(0), float(0.10), lifeI)
      .mul(oneMinus(smoothstep(float(0.55), float(1), lifeI)));
    const sizeI = float(0.08).add(seed.w.mul(0.155));

    const posRaw = select(isTrail, posT, posI);
    // 地面钳制 + 地面以上
    const floorY = U.uGroundY.add(0.14);
    const posFinal = vec3(posRaw.x, max(posRaw.y, floorY), posRaw.z);
    const alive = select(isTrail,
      step(float(0), ageT).mul(step(ageT, durT)),
      step(float(0), ageI).mul(step(ageI, durI)));
    const fade = select(isTrail, fadeT, fadeI).mul(alive);
    const size = select(isTrail, sizeT, sizeI).mul(alive);

    // 屏幕空间尺寸上限（防近处爆米花光斑）
    const centerView = cameraViewMatrix.mul(vec4(posFinal, 1));
    const depth = max(centerView.z.negate(), float(0.05));
    const sCap = depth.mul(float(FX.dustMaxScreen * 1.4));
    const s = min(size, sCap);
    const corner = positionGeometry.xy.mul(s);
    vFade.assign(fade);
    vTw.assign(float(0.42).add(pow(float(0.5).add(sin(U.uTime.mul(float(8).add(seed.z.mul(9)))
      .add(seed.x.mul(37))).mul(0.5)), float(4)).mul(0.58)));
    vKind.assign(step(0.78, seed.w));
    vP.assign(positionGeometry.xy.mul(2));
    return cameraProjectionMatrix.mul(vec4(centerView.xyz.add(vec3(corner, 0)), 1));
  });

  const color = Fn(() => {
    const p = vP;
    const r2 = dot(p, p);
    const r = sqrt(r2);
    Discard(r.greaterThan(1.0));
    const ang = atan(p.y, p.x);
    // 六角雪花射线
    const sec = float(1.04719755);
    const af = abs(mod(ang.add(0.5235988), sec).sub(0.5235988));
    const q = vec2(cos(af), sin(af)).mul(r);
    const ray = exp(abs(q.y).mul(-26)).mul(exp(q.x.mul(-2.2)));
    const coreA = exp(r2.mul(-30));
    const shapeA = clamp(ray.mul(0.78).add(coreA), 0, 1)
      .mul(oneMinus(smoothstep(float(0.75), float(1), r)));
    // 四角星芒
    const star = exp(abs(p.x).mul(-22).add(abs(p.y).mul(-2.4)).negate())
      .add(exp(abs(p.y).mul(-22).add(abs(p.x).mul(-2.4)).negate()));
    const coreB = exp(r2.mul(-36));
    const shapeB = clamp(star.mul(0.85).add(coreB), 0, 1)
      .mul(oneMinus(smoothstep(float(0.72), float(1), r)));
    const shape = select(vKind.greaterThan(0.5), shapeA, shapeB);
    const microGlow = exp(r2.mul(-8)).mul(0.20).mul(U.uGlow)
      .mul(oneMinus(smoothstep(float(0.68), float(0.98), r)));
    const alpha = shape.add(microGlow).mul(vFade).mul(vTw);
    Discard(alpha.lessThan(0.006));
    const col = mix(rgb(FX.colorPrimary), rgb(FX.colorCore),
      clamp(shape.mul(0.78).add(vTw.mul(0.35)), 0, 1));
    return vec4(col.mul(U.uGain).mul(1.34), clamp(alpha, 0, 1));
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  mat.blending = THREE.AdditiveBlending;
  return mat;
}

/**
 * 命中地面霜封星盘材质（SEAL，贴地/贴面 12 边形盘）。
 *
 * 上游 `GROUND_FROST_VERT/FRAG` PART 1（Obsidian-Sapphire Glacial Crater &
 * Astrolabe Frost Seal）的 TSL 重写，按本仓单槽寿命（1.5s）压缩时间轴：
 *   · 6/12 角星芒冰域展开（freezeExpand）+ 外缘青色光晕
 *   · 6 向主/次裂纹 + 3 道应力环
 *   · 星盘符文（四道同心轨 / 刻度 / 六边 / 星芒 / 罗盘轴与倒钩 / 星节点）
 *   · 两道扩散冲击波 + 冻结前沿闪光 + 白核心
 *   · 末尾 30% 淡出（`coolFade`）
 *
 * @param {object} U uniform 组
 */
function makeSealPass(U) {
  const vP = varyingProperty('vec2', 'vFdSealP');

  const segDist2D = (p, ax, ay, bx, by) => {
    const a = vec2(ax, ay);
    const b = vec2(bx, by);
    const pa = p.sub(a);
    const ba = b.sub(a);
    const h = clamp(dot(pa, ba).div(max(dot(ba, ba), float(1e-5))), 0, 1);
    return length(pa.sub(ba.mul(h)));
  };

  const vertex = Fn(() => {
    vP.assign(uv().sub(0.5).mul(2));
    const p = positionGeometry;
    return cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(p, 1)));
  });

  const color = Fn(() => {
    const age = U.uBurstAge;
    const life = max(U.uBurstLife, float(1e-3));
    const u = clamp(age.div(life), 0, 1);
    const coolFade = oneMinus(smoothstep(float(0.70), float(1), u));
    Discard(coolFade.lessThan(0.005));
    Discard(vP.length().greaterThan(0.95));

    const p = vP;
    const r = length(p);
    const a = atan(p.y, p.x);
    const aShifted = a.add(0.14);
    const sec6 = float(1.04719755);
    const sec12 = float(0.52359878);
    const tri6 = pow(oneMinus(abs(mod(aShifted.add(0.5235988), sec6).mul(1.9098593).sub(1))), float(1.35));
    const tri12 = pow(oneMinus(abs(mod(aShifted.add(0.2617994), sec12).mul(3.8197186).sub(1))), float(1.60));

    // 取代上游 DataTexture 的字段：perlin 高度场 / 晶面 / 裂纹噪声 / 闪烁种子
    const h0 = perlin(vec3(p.mul(5.5), U.uSeed)).mul(0.5).add(0.5);
    const facet = perlin(vec3(p.mul(9.0).add(vec2(4.1, 2.3)), U.uSeed.add(3))).mul(0.5).add(0.5);
    const fbmLo = perlin(vec3(p.mul(1.5), U.uSeed.add(7))).mul(0.5).add(0.5);
    const fbmMid = perlin(vec3(p.mul(2.7).add(vec2(1.7, 3.1)), U.uSeed.add(11))).mul(0.5).add(0.5);
    const spkSeed = perlin(vec3(p.mul(18).add(vec2(0.3, 0.7)), U.uSeed.add(17))).mul(0.5).add(0.5);

    const freezeExpand = oneMinus(exp(age.mul(-10)));
    const safeOuter = oneMinus(smoothstep(float(0.78), float(0.93), r));
    const starReach = float(0.37).add(tri6.mul(0.24)).add(tri12.mul(0.10))
      .add(fbmMid.sub(0.5).mul(0.07)).add(facet.sub(0.5).mul(0.06))
      .mul(freezeExpand);
    const smoothStarReach = float(0.39).add(tri6.mul(0.24)).add(tri12.mul(0.10))
      .add(fbmMid.sub(0.5).mul(0.07)).mul(freezeExpand);
    const edgeMargin = starReach.sub(r);
    const smoothEdgeMargin = smoothStarReach.sub(r);
    const iceField = smoothstep(float(0), float(0.028), edgeMargin).mul(safeOuter);
    const outerStarHalo = exp(max(float(0), smoothEdgeMargin.negate()).mul(-20))
      .mul(smoothstep(float(-0.18), float(0.02), smoothEdgeMargin))
      .mul(safeOuter).mul(0.36).mul(U.uGlow);
    const efD = edgeMargin.mul(34);
    const freezeFrontFlash = exp(efD.mul(efD).negate())
      .mul(oneMinus(smoothstep(float(0.15), float(0.70), age)))
      .mul(safeOuter).mul(facet.mul(0.55).add(0.45));

    // ---- 冲击波 ----
    const waveR1 = clamp(age.mul(2.2), 0, 0.88);
    const waveR2 = clamp(max(float(0), age.sub(0.05)).mul(1.9), 0, 0.80);
    const shock1Env = oneMinus(smoothstep(float(0.12), float(0.55), age));
    const shock2Env = oneMinus(smoothstep(float(0.18), float(0.65), age));
    const d1 = r.sub(waveR1).mul(44);
    const d2 = r.sub(waveR2).mul(36);
    const g1 = r.sub(waveR1).mul(14);
    const g2 = r.sub(waveR2).mul(12);
    const shock1 = exp(d1.mul(d1).negate()).mul(shock1Env).mul(oneMinus(smoothstep(float(0.66), float(0.86), r)));
    const shock2 = exp(d2.mul(d2).negate()).mul(shock2Env).mul(facet.mul(0.55).add(0.45))
      .mul(oneMinus(smoothstep(float(0.60), float(0.82), r)));
    const shockWave = clamp(shock1.mul(0.92).add(shock2.mul(0.58)), 0, 1);
    const shockGlow = exp(g1.mul(g1).negate()).mul(shock1Env).mul(0.44)
      .add(exp(g2.mul(g2).negate()).mul(shock2Env).mul(0.30))
      .mul(oneMinus(smoothstep(float(0.68), float(0.90), r)));

    // ---- 裂纹（6 向主/次断层 + 3 道应力环）----
    const crackWarp = fbmMid.sub(0.5).mul(0.30).add(h0.sub(0.5).mul(0.14));
    const afPrimary = abs(mod(aShifted.add(crackWarp).add(0.5235988), sec6).sub(0.5235988))
      .mul(max(float(0.18), r));
    const afSecondary = abs(mod(aShifted.add(0.5235988).sub(crackWarp.mul(0.8)).add(0.5235988), sec6)
      .sub(0.5235988)).mul(max(float(0.22), r));
    const faultChasm = exp(afPrimary.mul(-28)).add(exp(afSecondary.mul(-34)).mul(0.65))
      .mul(smoothstep(float(0.04), float(0.16), r)).mul(iceField);
    const mainFault = exp(afPrimary.mul(-135)).mul(smoothstep(float(0.03), float(0.12), r))
      .mul(oneMinus(smoothstep(float(0.58), float(0.84), r))).mul(iceField);
    const subFault = exp(afSecondary.mul(-155)).mul(smoothstep(float(0.16), float(0.28), r))
      .mul(oneMinus(smoothstep(float(0.50), float(0.78), r))).mul(0.78).mul(iceField);
    const faultBloom = exp(afPrimary.mul(-32)).mul(0.34)
      .add(exp(afSecondary.mul(-40)).mul(0.24))
      .mul(smoothstep(float(0.03), float(0.14), r))
      .mul(oneMinus(smoothstep(float(0.56), float(0.82), r))).mul(iceField);

    const rStress = r.add(h0.sub(0.5).mul(0.042)).add(fbmLo.sub(0.5).mul(0.038));
    const sr1 = rStress.sub(0.22).mul(115);
    const sr2 = rStress.sub(0.41).mul(110);
    const sr3 = rStress.sub(0.59).mul(100);
    const sRing1 = exp(sr1.mul(sr1).negate()).mul(smoothstep(float(0.25), float(0.68), facet));
    const sRing2 = exp(sr2.mul(sr2).negate()).mul(smoothstep(float(0.28), float(0.72), h0));
    const sRing3 = exp(sr3.mul(sr3).negate()).mul(smoothstep(float(0.32), float(0.76), facet));
    const stressRings = clamp(sRing1.mul(0.90).add(sRing2.mul(0.72)).add(sRing3.mul(0.55)), 0, 1)
      .mul(iceField);

    // ---- 星盘符文（四同心轨 / 刻度 / 六边 + 星芒 + 罗盘轴 / 星节点）----
    const pm = p.add(vec2(h0.sub(0.5), h0.sub(0.5)).mul(0.011));
    const rm = length(pm);
    const am = atan(pm.y, pm.x).add(0.14);
    const aFold = abs(mod(am.add(0.5235988), sec6).sub(0.5235988));
    const pf = vec2(cos(aFold), sin(aFold)).mul(rm);
    const aFoldB = abs(mod(am.add(1.04719755), sec6).sub(0.5235988));
    const pfB = vec2(cos(aFoldB), sin(aFoldB)).mul(rm);

    const dRo = rm.sub(0.560).mul(235);
    const dRi = rm.sub(0.522).mul(245);
    const dRm = rm.sub(0.355).mul(250);
    const dRc = rm.sub(0.220).mul(220);
    const railOuter = exp(dRo.mul(dRo).negate());
    const railInner = exp(dRi.mul(dRi).negate()).mul(0.85);
    const railMid = exp(dRm.mul(dRm).negate()).mul(0.72);
    const railCore = exp(dRc.mul(dRc).negate()).mul(0.88);
    const fineTicks = smoothstep(float(0.55), float(0.85), cos(am.mul(36)))
      .mul(smoothstep(float(0.522), float(0.526), rm))
      .mul(oneMinus(smoothstep(float(0.556), float(0.560), rm))).mul(0.55);
    const majorTicks = smoothstep(float(0.86), float(0.96), cos(am.mul(12)))
      .mul(smoothstep(float(0.515), float(0.520), rm))
      .mul(oneMinus(smoothstep(float(0.565), float(0.570), rm))).mul(0.90);

    const hexPrimary = oneMinus(smoothstep(float(0.0018), float(0.0052),
      segDist2D(pf, 0.522, 0.0, 0.452065, 0.2610)));
    const starPrimary = oneMinus(smoothstep(float(0.0018), float(0.0052),
      segDist2D(pf, 0.522, 0.0, 0.190526, 0.1100)));
    const hexInner = oneMinus(smoothstep(float(0.0016), float(0.0046),
      segDist2D(pfB, 0.355, 0.0, 0.307439, 0.1775)));
    const compassAxis = oneMinus(smoothstep(float(0.0018), float(0.0050),
      segDist2D(pf, 0.220, 0.0, 0.685, 0.0)));
    const compassBarb1 = oneMinus(smoothstep(float(0.0016), float(0.0046),
      segDist2D(pf, 0.560, 0.0, 0.635, 0.068)));
    const compassBarb2 = oneMinus(smoothstep(float(0.0015), float(0.0044),
      segDist2D(pf, 0.620, 0.0, 0.672, 0.044)));
    const dNode = pf.sub(vec2(0.541, 0.0));
    const starNode = oneMinus(smoothstep(float(0.011), float(0.020),
      abs(dNode.x).mul(1.10).add(abs(dNode.y).mul(1.75))));

    const runePower = mix(float(0.58), float(1.0), exp(age.mul(-1.5)));
    const rp = runePower.mul(iceField);
    const runeLines = max(
      max(railOuter, max(railInner, max(railMid, railCore))),
      max(max(hexPrimary.mul(0.90), max(starPrimary.mul(0.86), hexInner.mul(0.72))),
        max(compassAxis.mul(0.78), max(compassBarb1.mul(0.74), max(compassBarb2.mul(0.70), starNode)))),
    );
    const arcaneRune = clamp(runeLines.add(fineTicks).add(majorTicks), 0, 1).mul(rp);
    const runeGemAccent = starNode.mul(rp);

    // ---- 着色与合成 ----
    const deep = rgb(FX.colorDeep);
    const mid = rgb(FX.colorMid);
    const primary = rgb(FX.colorPrimary);
    const core = rgb(FX.colorCore);
    const accent = rgb(FX.colorAccent);

    const outerCrystalRim = smoothstep(float(0), float(0.014), edgeMargin)
      .mul(oneMinus(smoothstep(float(0.014), float(0.052), edgeMargin)))
      .mul(safeOuter).mul(facet.mul(0.45).add(0.55));

    const spkPhase = sin(p.x.mul(32).add(p.y.mul(32)).add(U.uTime.mul(3.8)).add(h0.mul(18)))
      .mul(0.5).add(0.5);
    const spkP2 = spkPhase.mul(spkPhase);
    const microSparkle = smoothstep(float(0.74), float(0.94), spkSeed)
      .mul(spkP2.mul(spkP2).mul(spkPhase)).mul(iceField);

    const pitDepth = exp(r.mul(r).mul(-11));
    let col = mix(deep.mul(0.24), deep.mul(0.72),
      clamp(h0.mul(0.58).add(facet.mul(0.26)).add(oneMinus(pitDepth).mul(0.28)), 0, 1));
    col = col.mul(oneMinus(faultChasm.mul(0.62)));
    col = mix(col, mid.mul(0.68), clamp(facet.mul(0.42).mul(oneMinus(pitDepth.mul(0.55))), 0, 1));
    col = col.add(accent.mul(smoothstep(float(0.60), float(0.92), h0)).mul(0.22).mul(iceField));

    const crackNetwork = clamp(mainFault.mul(1.15).add(subFault.mul(0.88)).add(stressRings.mul(0.82)), 0, 1);
    const cyanEnergy = clamp(
      crackNetwork.mul(0.86).add(arcaneRune.mul(0.96)).add(outerCrystalRim.mul(0.85))
        .add(freezeFrontFlash.mul(1.10)).add(shockWave.mul(1.02)), 0, 1);
    col = mix(col, primary.mul(1.12), cyanEnergy);

    const coreFlash = exp(r.mul(r).mul(-28))
      .mul(float(0.38).add(oneMinus(smoothstep(float(0.15), float(1.0), age)).mul(0.62)));
    const whiteCore = clamp(
      coreFlash.mul(0.86).add(mainFault.mul(0.84)).add(subFault.mul(0.52))
        .add(runeGemAccent.mul(0.92)).add(arcaneRune.mul(0.34)).add(outerCrystalRim.mul(0.35))
        .add(freezeFrontFlash.mul(0.78)).add(shockWave.mul(0.84)).add(microSparkle.mul(1.35)),
      0, 0.94,
    );
    col = mix(col, core, whiteCore);

    const craterOptical = faultBloom.add(shockGlow)
      .add(outerCrystalRim.mul(0.34)).add(coreFlash.mul(0.48)).mul(U.uGlow);
    col = col.add(primary.mul(craterOptical).mul(0.54));
    const starHaloCol = mix(mid, primary, float(0.76)).mul(1.20);
    col = mix(starHaloCol, col, smoothstep(float(0.02), float(0.48), iceField));
    const maxC = max(col.x, max(col.y, col.z));
    const over = maxC.sub(0.94);
    const factor = float(0.94).add(over.div(over.mul(1.15).add(1))).div(max(maxC, float(1e-4)));
    const compressed = col.mul(factor);
    col = select(maxC.greaterThan(0.94), compressed, col);

    const bodyCraterAlpha = iceField.mul(clamp(crackNetwork.add(arcaneRune).add(pitDepth), 0, 1)
      .mul(0.22).add(0.78));
    const alpha = clamp(
      max(bodyCraterAlpha, outerStarHalo)
        .add(freezeFrontFlash.mul(0.82)).add(shockWave.mul(0.88))
        .add(shockGlow.mul(0.46).mul(U.uGlow)).add(outerCrystalRim.mul(0.35)),
      0, 1,
    ).mul(coolFade);
    Discard(alpha.lessThan(0.008));
    return vec4(col.mul(U.uGain), clamp(alpha.mul(0.94), 0, 1));
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.vertexNode = vertex();
  mat.colorNode = color();
  tune(mat);
  mat.blending = THREE.NormalBlending;
  mat.side = THREE.DoubleSide;
  return mat;
}

/**
 * 造全部 TSL 材质 + 共享 uniform 组（每次调用新一组 uniform，不用模块级单例）。
 * @returns {{crystal, trail, spire, shard, dust, seal, uniforms}}
 */
export function createFrostDartMaterials() {
  const uniforms = makeUniforms();
  return {
    crystal: makeCrystalPass(),
    trail: makeTrailPass(uniforms),
    spire: makeSpirePass(uniforms),
    shard: makeShardPass(uniforms),
    dust: makeDustPass(uniforms),
    seal: makeSealPass(uniforms),
    uniforms,
  };
}
