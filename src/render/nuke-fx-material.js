// src/render/nuke-fx-material.js — 核爆蘑菇云的 TSL 材质与静态种子几何
//
// 移植来源：用户手写实现 `~/jaylli/hanhan/nuke.html`（2026-12-22）。
// 常量权威在 `nuke-fx-config.js`（three-free）；本模块只建节点与几何。
//
// ## 求值方式：**位置全部在 shader 里由时间解析算出**
//
// 逐实例属性只有 `aSeed` / `aSeed2`（各 vec4 静态随机数，构造期写一次）。
// 五个层各有一个 `compute(a, b, simT)` 返回 `{P, size, temp, alpha, albedo}`：
//   cap    云帽：火球先是一团球，随后 morph 成绕涡环核心翻滚的环面（蘑菇顶）
//   stem   云柱：自下而上抽吸，底部呈钟形
//   skirt  地面尘裙：贴地向外铺开，越高越稀
//   ring   冲击波扬尘：贴地高速外扩的一圈
//   spark  火花：带阻力与重力的抛射，沿屏幕速度方向拉出拖尾
//
// ⇒ **每帧零属性上传**（只推 `uTime` 一个 uniform），且「旧云重播」在结构上不可能：
//   没有「旧粒子」这个概念，整层形态由 `uTime` 单一变量决定。
//
// ## ☠️ 五条 TSL 静默失效（本仓实测，移植时逐条守住）
//
//   ① **`Fn` 返回多键对象会被包成 SplitNode、自定义键全 undefined** ⇒ `compute` 用
//      **普通 JS 函数**返回对象（它只是把节点表达式装起来，不需要是 shader 函数）；
//      只有 `colorNode` 那种「无参、返回单节点」的才用 `Fn`。
//   ② **`vec3(new THREE.Color())` 输出纯黑** ⇒ 颜色一律 `vec3(r, g, b)` 字面量。
//   ③ **`float(x) * 1.4` 生成 `NaN.0` 废掉整条管线** ⇒ JS 数与节点相乘一律
//      `node.mul(1.4)`，绝不写 `node * 1.4`。
//   ④ **int varying 被强制 flat** ⇒ 全部 varying 都是 float/vec（红线 11）。
//   ⑤ **属性数 >7 ⇒ 管线创建失败、整池零像素** ⇒ 本层 2 个种子 + position + uv = 4。
//
// ## 预乘 alpha 的正常混合（不是 additive）
//
// 上游 `premultiplied()`：`CustomBlending / OneFactor / OneMinusSrcAlphaFactor`。
// 片元输出 `vec4(rgb_already_premultiplied, a)`。**烟是遮光的**，additive 会让它在
// 亮背景（白昼天空 / 雪地）上消失 —— 与 `carbine-fx-material.js` 同口径。
//
// ## ☠️ `depthTest` 取 **true**（与上游 demo 相反，这是刻意的）
//
// demo 里 `depthTest:false` 是因为它的场景只有一片平地与天空球，云永远在最前。
// 本仓是**体素世界**：关掉深度测试会让蘑菇云穿透山体与建筑画在前面（玩家在山后
// 也看到整朵云盖住山）⇒ 必须开。代价是云被地形正确遮挡，这正是想要的。
//
// **主线程专用**：建材质与几何必然依赖 three。归属 `render/`。
import * as THREE from 'three';
import {
  Fn, uniform, attribute, varying, vec2, vec3, vec4, float,
  sin, cos, mix, smoothstep, pow, exp, max, clamp,
  dot, normalize, length, fract, abs, sqrt, atan, oneMinus,
  mx_noise_float, mx_noise_vec3,
  cameraViewMatrix, cameraProjectionMatrix, positionLocal, normalView,
  positionViewDirection, uv, texture, Discard,
} from 'three/tsl';
import { NUKE_FX as FX } from './nuke-fx-config.js';

const TAU = Math.PI * 2;

/**
 * 可平铺的 fbm 噪声贴图 —— 每个粒子取一小块，做出团块细节。
 *
 * ⚠️ **运行期程序化生成，不落盘、不进 atlas**（零新增美术资源）。
 * 三个通道取三处偏移的 fbm ⇒ R 做密度、G 做法线扰动与温度扰动、B 备用。
 * @param {number} size
 * @returns {THREE.DataTexture}
 */
function makePuffTexture(size) {
  let s = 20260422;
  const rnd = () => {
    s = (s + 0x6D2B79F5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const lattice = (n) => {
    const a = new Float32Array(n * n);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    return a;
  };
  const octaves = [4, 8, 16, 32].map((n) => [n, lattice(n)]);
  const sample = (lat, n, x, y) => {
    const fx = x * n, fy = y * n, x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const at = (i, j) => lat[((j % n + n) % n) * n + ((i % n + n) % n)];
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };
  const fbm = (x, y) => {
    let sum = 0, amp = 0.5, tot = 0;
    for (const [n, lat] of octaves) { sum += amp * sample(lat, n, x, y); tot += amp; amp *= 0.5; }
    return sum / tot;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = (y * size + x) * 4;
      data[i] = 255 * fbm(u, v);
      data[i + 1] = 255 * fbm(u + 0.37, v + 0.71);
      data[i + 2] = 255 * fbm(u + 0.11, v + 0.53);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 静态种子几何：每实例 8 个随机数（两组 vec4），**构造期写一次、之后永不上传**。
 *
 * ⚠️ 用 `InstancedBufferGeometry` + `THREE.Mesh`，**不能用 `InstancedMesh`** ——
 * 后者会在 shader 里额外乘自己的 `instanceMatrix` 并接管 `modelViewMatrix`
 * ⇒ 粒子全部塌到原点附近（cinder 实测：落点变成一条白色竖糊，而 visible /
 * 存活计数 / draw call / 零 console 错误全绿）。
 * @param {number} count
 * @param {number} seed
 * @returns {THREE.InstancedBufferGeometry}
 */
export function createNukeSeedGeometry(count, seed) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6D2B79F5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(base.index);
  g.setAttribute('position', base.getAttribute('position'));
  g.setAttribute('uv', base.getAttribute('uv'));
  const s1 = new Float32Array(count * 4), s2 = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i++) { s1[i] = rnd(); s2[i] = rnd(); }
  g.setAttribute(FX.seedAttr.a, new THREE.InstancedBufferAttribute(s1, 4));
  g.setAttribute(FX.seedAttr.b, new THREE.InstancedBufferAttribute(s2, 4));
  g.instanceCount = count;
  base.dispose();
  return g;
}

/**
 * 预乘 alpha 混合（上游 `premultiplied` 逐字，但 **depthTest 保持 true**，见文件头）。
 * @param {THREE.Material} m
 * @returns {THREE.Material}
 */
function premultiplied(m) {
  m.transparent = true;
  m.depthWrite = false;
  m.depthTest = true;
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return m;
}

/**
 * 建全部材质与共享 uniform。
 *
 * 共享 uniform 只有三个：
 *   `uTime`   **真实秒**（距引爆）—— shader 内部乘 `k` 得 simT
 *   `uCenter` 爆心世界坐标（vec3）—— 所有层的 P 都加它
 *   `uGain`   总强度（1 = 正常；调试/水下可压暗）
 *
 * ☠️ **时基必须同源**：`uTime` 是**相对引爆时刻的真实秒**，`update` 写
 * `(nowMs − detonateAt)/1000`。写绝对毫秒会让 `simT` 巨大 ⇒ 云直接演化到终态并淡出
 * ⇒ 整层零像素，而 visible / draw call 判据全绿（上一版实测踩过）。
 *
 * @returns {object} 材质表 + uniforms + puffTexture
 */
export function createNukeFxMaterials() {
  const uniforms = {
    uTime: uniform(0),
    uCenter: uniform(new THREE.Vector3(0, 0, 0)),
    uGain: uniform(1),
  };
  const puffTex = makePuffTexture(FX.puffTextureSize);

  const S = FX.scale;
  const K = FX.timeScale;
  const V = FX.shockSpeed;

  // ---- 时间轴：simT 是**模拟秒**（demo 的 36s 尺度），真实秒 × K ----
  const simT = max(uniforms.uTime, 0).mul(K);
  const started = smoothstep(0.0, 0.08, simT);
  // 冲击波半径用**真实秒**（独立标定，见 config）—— 不跟 simT 走
  const shockR = max(uniforms.uTime, 0).mul(V);

  // ---- 解析式（TSL 版，与 config 的 JS 版同式）----
  const capRadius = (t) => oneMinus(exp(t.div(0.7).negate())).mul(6.6)
    .add(oneMinus(exp(t.div(14).negate())).mul(3.9));
  const rise = (t) => oneMinus(exp(pow(t.div(8), 1.45).negate())).mul(17);
  const capCenterY = (t) => capRadius(t).mul(0.85).add(rise(t));
  const rollAmount = (t) => pow(max(t.sub(0.7), 0), 0.72).mul(1.15);

  // ---- 火球同时是光源：照亮烟尘（本仓不照亮地形，见文件头「不移植」）----
  const lightIntensity = (t) => exp(t.div(0.5).negate()).mul(55)
    .add(exp(t.div(3.2).negate()).mul(14))
    .add(exp(t.div(22).negate()).mul(2.5))
    .add(0.6);
  const lightColor = (t) => {
    const k = clamp(t.div(7), 0, 1);
    return vec3(1.0, float(0.92).sub(k.mul(0.5)), float(0.8).sub(k.mul(0.62)));
  };
  const lightI = lightIntensity(simT);
  const lightCol = lightColor(simT);
  // 光源位置（**世界坐标** = 爆心 + 帽中心上方）
  const lightPos = uniforms.uCenter.add(
    vec3(0, capCenterY(simT).add(capRadius(simT).mul(0.15)).mul(S), 0),
  );

  /** 温度 → HDR 辐射色（上游 fireColor 逐字） */
  const fireColor = (T) => {
    const t = clamp(T, 0, 1.3);
    const a = mix(vec3(0, 0, 0), vec3(0.55, 0.03, 0.0), smoothstep(0.0, 0.25, t));
    const b = mix(a, vec3(2.2, 0.42, 0.04), smoothstep(0.2, 0.5, t));
    const c = mix(b, vec3(7.0, 3.6, 0.9), smoothstep(0.45, 0.8, t));
    return mix(c, vec3(16.0, 14.0, 11.0), smoothstep(0.75, 1.15, t));
  };

  const ambient = vec3(FX.ambient[0], FX.ambient[1], FX.ambient[2]);

  /**
   * 烟团材质工厂。
   *
   * ☠️ `compute` 是**普通 JS 函数**（返回多键对象）—— 不能用 `Fn`：
   * `Fn` 返回多键对象会被包成 SplitNode、自定义键全 undefined（本仓实测）。
   * @param {(a:object,b:object,t:object)=>object} compute
   * @param {{lightScale?:number}} opt
   */
  function puffMaterial(compute, { lightScale = 0.25 } = {}) {
    const m = premultiplied(new THREE.MeshBasicNodeMaterial());
    const a = attribute(FX.seedAttr.a, 'vec4');
    const b = attribute(FX.seedAttr.b, 'vec4');
    const o = compute(a, b, simT);

    // 世界坐标 = 爆心 + 局部解析位置 × S
    const P = uniforms.uCenter.add(o.P.mul(S));
    const size = o.size.mul(S);

    const vTemp = varying(o.temp, 'vNukeTemp');
    const vAlpha = varying(o.alpha.mul(uniforms.uGain), 'vNukeAlpha');
    const vAlbedo = varying(o.albedo, 'vNukeAlbedo');
    const vSeed = varying(vec3(b.z, b.w, a.w), 'vNukeSeed');
    const toL = lightPos.sub(P);
    // 衰减用**格**距离（S 已乘）⇒ 系数按 S² 反向缩，保持与 demo 同样的衰减观感
    const attenK = 0.01 / (S * S);
    const vAtten = varying(float(1).div(float(1).add(dot(toL, toL).mul(attenK))), 'vNukeAtten');
    const vLight = varying(
      normalize(cameraViewMatrix.mul(vec4(normalize(toL), 0)).xyz), 'vNukeLight',
    );

    // billboard：视图空间里沿屏幕 xy 展开（上游逐字）
    m.vertexNode = cameraProjectionMatrix.mul(vec4(
      cameraViewMatrix.mul(vec4(P, 1)).xyz.add(vec3(positionLocal.xy.mul(size), 0)), 1,
    ));

    m.colorNode = Fn(() => {
      const q = uv().sub(0.5).mul(2);
      const r2 = dot(q, q);
      const r = sqrt(r2);
      // ☠️ 圆角早退：`r >= 1` 时 `fall = 1 − smoothstep(0.1,1,r) = 0` ⇒ 下面的
      // `aSmoke` / `emA` / `rgb` 全为 0（逐像素等价）。但能省掉后面的**纹理采样**
      // 与全部着色 —— 正方形 billboard 的四个角就是这么白白浪费的（占 1 − π/4 ≈ 21.5%）。
      // 2026-12-27 交替 A/B 实测（单核弹起爆期 `lostMs`）：原样 141~149 → 仅这条 126~135
      // → 再加下面 alpha 丢弃 70~79。
      Discard(r.greaterThanEqual(1.0));
      const ang = vSeed.x.mul(TAU);
      const cs = cos(ang), sn = sin(ang);
      const rq = vec2(q.x.mul(cs).sub(q.y.mul(sn)), q.x.mul(sn).add(q.y.mul(cs)));
      const tex = texture(puffTex, rq.mul(0.21).add(vSeed.yz.mul(7.0))).rgb;

      const fall = oneMinus(smoothstep(0.1, 1.0, r));
      const aSmoke = clamp(fall.mul(float(0.3).add(tex.r.mul(1.25))), 0, 1).mul(vAlpha);

      // 用贴图扰动的半球法线做半兰伯特：火球在云内部照亮朝向它的一侧
      const n = normalize(vec3(q.x, q.y, sqrt(max(oneMinus(r2), 0.02)).add(tex.g.sub(0.5).mul(0.7))));
      const wrap = dot(n, vLight).mul(0.5).add(0.5);
      const lit = vAlbedo.mul(
        lightCol.mul(lightI.mul(wrap).mul(vAtten).mul(lightScale))
          .add(ambient.mul(n.y.mul(0.5).add(0.7))),
      );

      const tEff = vTemp.mul(float(0.5).add(tex.g));
      const emA = clamp(pow(fall, 1.3).mul(vAlpha).mul(clamp(tEff.mul(1.4), 0, 1)), 0, 1);
      const aOut = emA.add(aSmoke.mul(oneMinus(emA)));
      // ☠️ **必须是 1e-4 而不是常见的 0.004**：火球色是 HDR（fireColor 最大 16），
      // `alpha=0.004 × HDR` 经 sRGB 输出后仍差 **164/765** 个色阶（fixture 实测 100ms 帧
      // 255 px 可观测差）⇒ 那不是「零代价」。取 1e-4 后：alpha 贡献 × HDR ≤ 0.0016，
      // 低于 8bit 量化台阶 ⇒ 逐像素等价（实测 100/500/2000/8000ms 四帧最大色阶和 0）。
      Discard(aOut.lessThanEqual(0.0001));
      const rgb = fireColor(tEff).mul(emA).add(lit.mul(aSmoke).mul(oneMinus(emA)));
      return vec4(rgb.mul(uniforms.uGain), aOut);
    })();
    return m;
  }

  // ---- ① 云帽：球形火球 → 绕涡环核心翻滚的环面（蘑菇顶）----
  const capCompute = (a, b, t) => {
    const Rr = capRadius(t), Hh = capCenterY(t);
    const morph = smoothstep(0.6, 4.5, t);          // 0=球形火球 → 1=涡环
    const aR = Rr.mul(0.52).mul(morph);             // 涡环主半径
    const bR = Rr.mul(mix(0.96, 0.56, morph));      // 管半径
    const rel = sqrt(b.x);                          // 管内归一化半径
    const q = bR.mul(rel);
    // 越靠近涡核转得越快 ⇒ 剪切翻滚
    const w = float(0.3).add(exp(rel.mul(rel).mul(-3.5)).mul(0.7));
    const theta = rollAmount(t).mul(w).mul(float(0.75).add(b.y.mul(0.5)));
    const alpha = a.x.mul(TAU).sub(theta);          // 内侧上升→顶部外翻→外侧下沉
    const wob = mx_noise_float(vec3(
      cos(alpha).mul(1.7).add(b.z.mul(9)), sin(alpha).mul(1.7), t.mul(0.12),
    )).mul(0.22);
    const qq = q.mul(wob.add(1));
    const rho = aR.add(qq.mul(cos(alpha)));
    const y = max(Hh.add(qq.mul(sin(alpha)).mul(0.86)), 0.05);
    const phi = a.y.mul(TAU).add(theta.mul(0.06));
    const P = vec3(rho.mul(cos(phi)), y, rho.mul(sin(phi)));
    const n = mx_noise_vec3(P.mul(0.15).add(vec3(b.z.mul(31), b.w.mul(17), t.mul(0.04))));
    const Pn = P.add(n.mul(Rr.mul(0.12).mul(smoothstep(0.4, 4.0, t))));

    const inner = oneMinus(rel);
    const cool = exp(t.div(float(2.0).add(b.z.mul(5.0))).negate());
    const ember = inner.mul(inner).mul(0.42).mul(exp(t.div(16).negate()))
      .mul(smoothstep(3, 8, t)).mul(float(0.3).add(b.x.mul(1.4)));
    return {
      P: Pn,
      size: Rr.mul(float(0.24).add(b.w.mul(0.22))).add(0.4),
      temp: cool.mul(float(0.75).add(inner.mul(0.6))).mul(1.15).add(ember),
      alpha: started.mul(float(0.42).add(b.y.mul(0.3))),
      albedo: mix(vec3(0.10, 0.085, 0.075), vec3(0.22, 0.17, 0.13), b.x),
    };
  };

  // ---- ② 云柱：自下而上抽吸，底部呈钟形 ----
  const stemCompute = (a, b, t) => {
    const Rr = capRadius(t), Hh = capCenterY(t);
    const top = max(Hh.sub(Rr.mul(0.3)), 0.1);
    const s = fract(a.x.add(t.mul(0.028).mul(float(0.6).add(b.x.mul(0.8)))));
    const y = s.mul(top);
    const bell = float(1).add(exp(y.mul(-0.3)).mul(1.9));
    const neck = float(1).add(smoothstep(0.7, 1.0, s).mul(0.9));
    const rs = float(0.5).add(top.mul(0.05)).mul(bell).mul(neck);
    const rho = rs.mul(sqrt(a.z));
    const phi = a.y.mul(TAU).add(y.mul(0.06)).add(t.mul(0.02).mul(b.y.sub(0.5)));
    const P = vec3(rho.mul(cos(phi)), y, rho.mul(sin(phi)));
    const n = mx_noise_vec3(P.mul(0.28).add(vec3(b.z.mul(23), b.w.mul(11), t.mul(0.07))));
    return {
      P: P.add(n.mul(float(0.5).mul(smoothstep(1, 5, t)))),
      size: float(1.0).add(b.w.mul(1.3)).mul(float(0.75).add(top.mul(0.02))),
      temp: exp(t.div(float(3).add(b.z.mul(5))).negate()).mul(0.8).mul(float(1).sub(s.mul(0.55)))
        .add(exp(t.div(18).negate()).mul(0.22).mul(oneMinus(s))),
      alpha: smoothstep(1.0, 3.2, t).mul(smoothstep(0.0, 0.07, s))
        .mul(oneMinus(smoothstep(0.86, 1.0, s)))
        .mul(float(0.38).add(b.y.mul(0.25))),
      albedo: mix(vec3(0.12, 0.10, 0.085), vec3(0.26, 0.20, 0.15), b.x),
    };
  };

  // ---- ③ 地面尘裙：贴地向外铺开，越高越稀 ----
  const skirtCompute = (a, b, t) => {
    const spread = oneMinus(exp(t.div(2.6).negate()));
    const rho = capRadius(t).mul(0.7)
      .add(spread.mul(float(2).add(a.z.mul(9))))
      .add(t.mul(0.12).mul(float(0.5).add(a.z)));
    const y = float(0.2).add(a.w.mul(a.w).mul(spread).mul(float(0.8).add(b.x.mul(3.4))));
    const phi = a.y.mul(TAU).add(t.mul(0.02).mul(b.y.sub(0.5)));
    const P = vec3(rho.mul(cos(phi)), y, rho.mul(sin(phi)));
    const n = mx_noise_vec3(P.mul(0.22).add(vec3(b.z.mul(13), b.w.mul(29), t.mul(0.05))));
    return {
      P: P.add(vec3(n.x, n.y.mul(0.5), n.z).mul(0.7)),
      size: float(1.2).add(b.z.mul(1.6)).add(spread),
      temp: exp(t.div(2.2).negate()).mul(0.5).mul(oneMinus(a.z)),
      alpha: smoothstep(0.1, 1.0, t).mul(float(0.42).sub(a.z.mul(0.2)))
        .mul(oneMinus(smoothstep(0.7, 1.0, a.w)))
        .mul(oneMinus(smoothstep(0.8, 1.0, a.z))),
      albedo: mix(vec3(0.20, 0.16, 0.12), vec3(0.34, 0.27, 0.20), b.x),
    };
  };

  // ---- ④ 冲击波扬尘：贴地高速外扩的一圈 ----
  // ☠️ 半径用 `shockR`（**格**，独立标定）而不是 `capRadius × S`：
  // 后者会让环跑到破坏半径的 2.5 倍外 ⇒ 环与坑错位（见 config 的 shockSpeed）。
  // 局部 P 已是格 ⇒ 这一层的 P **不再乘 S**（见下面 puffMaterialScaled）。
  const ringCompute = (a, b, t) => {
    const rho = shockR.mul(float(0.955).add(a.z.mul(0.05)));
    const y = float(0.2).add(a.w.mul(oneMinus(exp(t.div(1.2).negate())))
      .mul(float(0.45).add(b.x.mul(1.05))));
    const phi = a.y.mul(TAU);
    return {
      P: vec3(rho.mul(cos(phi)), y, rho.mul(sin(phi))),
      size: float(1.2).add(b.z.mul(1.4)).add(t.mul(0.22)),
      temp: float(0),
      alpha: smoothstep(0.0, 0.3, t).mul(0.4).mul(exp(t.div(3.4).negate()))
        .mul(oneMinus(smoothstep(FX.radius * 1.25, FX.radius * 2.2, rho))),
      albedo: vec3(0.30, 0.25, 0.20),
    };
  };

  /**
   * 与 `puffMaterial` 相同，但 **P 与 size 不乘 S**（ring 层的解析式已直接产出格）。
   * @param {(a:object,b:object,t:object)=>object} compute
   * @param {{lightScale?:number}} opt
   */
  function puffMaterialUnscaled(compute, opt) {
    return puffMaterial((a, b, t) => {
      const o = compute(a, b, t);
      // 除以 S 抵消工厂里的乘 S ⇒ 净效果是「按格原样」
      return { ...o, P: o.P.div(S), size: o.size.div(S) };
    }, opt);
  }

  // ---- ⑤ 火花：带阻力与重力的抛射，沿屏幕速度方向拉出拖尾 ----
  function sparkMaterial() {
    const m = premultiplied(new THREE.MeshBasicNodeMaterial());
    const a = attribute(FX.seedAttr.a, 'vec4');
    const b = attribute(FX.seedAttr.b, 'vec4');
    const t0 = b.w.mul(1.3);
    const dt = max(simT.sub(t0), 0);
    const at = (t) => {
      const d = max(t.sub(t0), 0);
      const el = mix(0.25, 1.45, a.x);
      const az = a.y.mul(TAU);
      const dir = vec3(cos(az).mul(cos(el)), sin(el), sin(az).mul(cos(el)));
      const travel = float(7).add(b.z.mul(13)).mul(1.5)
        .mul(oneMinus(exp(d.div(1.5).negate())));
      return dir.mul(travel.add(capRadius(t0).mul(0.8)))
        .add(vec3(0, capCenterY(t0).sub(d.mul(d).mul(0.9)), 0));
    };
    const v0 = cameraViewMatrix.mul(vec4(uniforms.uCenter.add(at(simT).mul(S)), 1)).xyz;
    const v1 = cameraViewMatrix.mul(vec4(uniforms.uCenter.add(at(simT.sub(0.06)).mul(S)), 1)).xyz;
    const d = v0.xy.sub(v1.xy);
    const dl = max(length(d), 0.0001);
    const dir2 = d.div(dl);
    const perp = vec2(dir2.y.negate(), dir2.x);
    const w = float(0.22).add(b.z.mul(0.25)).mul(S);
    const stretch = clamp(dl, 0, 2.5).add(w);
    m.vertexNode = cameraProjectionMatrix.mul(vec4(v0.add(vec3(
      dir2.mul(positionLocal.y.mul(stretch)).add(perp.mul(positionLocal.x.mul(w))), 0,
    )), 1));
    const vTemp = varying(exp(dt.div(1.4).negate()).mul(0.9).add(0.12), 'vNukeSparkTemp');
    // ☠️ 上游用 `smoothstep(0, 0.5, v0.y)` 剔除**视图空间 y < 0** 的火花。
    // 那是 demo 的相机恒在云上方向的产物；本仓玩家可能站在爆心正下方或云内，
    // 视图 y 的符号随相机朝向翻转 ⇒ 照搬会让火花在半数视角下整层消失。
    // 改为只按寿命淡出（去掉视角相关的剔除项）。
    const vFade = varying(
      smoothstep(0.0, 0.05, dt).mul(exp(dt.div(1.7).negate())).mul(uniforms.uGain),
      'vNukeSparkFade',
    );
    m.colorNode = Fn(() => {
      const q = uv().sub(0.5).mul(2);
      const fall = oneMinus(smoothstep(0.0, 1.0, length(q)));
      return vec4(fireColor(vTemp).mul(fall.mul(vFade)), 0);
    })();
    return m;
  }

  // ---- ⑥ 冲击波球壳：只有边缘可见的一层薄雾（半球）----
  const shellMaterial = premultiplied(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  shellMaterial.colorNode = Fn(() => {
    const fres = pow(oneMinus(abs(dot(normalize(normalView), normalize(positionViewDirection)))), 3.5);
    const I = exp(simT.div(1.1).negate()).mul(0.24).mul(smoothstep(0.0, 0.1, simT))
      .mul(oneMinus(smoothstep(FX.radius * 0.42, FX.radius * 1.42, shockR)))
      .mul(smoothstep(0.02, 0.3, positionLocal.y));
    return vec4(vec3(0.75, 0.85, 1.0).mul(fres).mul(I).mul(uniforms.uGain), 0);
  })();

  // ---- ⑦ 凝结环（威尔逊云）：云帽外缘一圈水汽 ----
  const wilsonMaterial = premultiplied(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  wilsonMaterial.colorNode = Fn(() => {
    const pl = positionLocal;
    const r = length(pl.xy);
    const band = smoothstep(0.85, 1.08, r).mul(oneMinus(smoothstep(1.14, 1.5, r)));
    const az = atan(pl.y, pl.x);
    const nz = mx_noise_float(vec3(cos(az).mul(2.5), sin(az).mul(2.5), simT.mul(0.05)))
      .mul(0.5).add(0.5);
    const env = smoothstep(4, 6.5, simT).mul(oneMinus(smoothstep(8, 12.5, simT)));
    const a = clamp(band.mul(clamp(nz.mul(1.8).sub(0.35), 0, 1)).mul(env).mul(0.22), 0, 1);
    const col = lightCol.mul(lightI.mul(0.05)).add(vec3(0.08, 0.09, 0.11));
    return vec4(col.mul(a).mul(uniforms.uGain), a);
  })();

  const computes = { cap: capCompute, stem: stemCompute, skirt: skirtCompute, ring: ringCompute };
  const materials = {};
  for (const layer of FX.layers) {
    if (layer.name === 'spark') materials.spark = sparkMaterial();
    else if (layer.name === 'ring') materials.ring = puffMaterialUnscaled(computes.ring, layer);
    else materials[layer.name] = puffMaterial(computes[layer.name], layer);
  }

  return {
    uniforms,
    puffTexture: puffTex,
    materials,
    shellMaterial,
    wilsonMaterial,
  };
}