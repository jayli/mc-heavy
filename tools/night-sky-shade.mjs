// tools/night-sky-shade.mjs — 夜空立方图的**纯求值核心**（three-free、确定性、无随机）
//
// 被 `tools/bake-night-sky.mjs` 消费（写六张 JPEG），也被对照探针复用
// （探针与产物共用同一份函数 ⇒ 不会出现「两侧各抄一份、各自漂移」的假对照）。
// 分层口径同 `tools/normal-sky-noise.mjs` / `normal-sky-clouds.mjs`。
//
// 公式来源：参考页 `~/jaylli/hanhan/fireworks.html` 的 `PAPER_FRAG` 着色器
// （屏幕空间 2D 湿画法夜空）。本模块把它改写成**方向空间**的 3D 求值 ——
// 逐段对应关系见 `skyColor()` 的注释表。

import { NIGHT_SKY_PARAMS as P, NIGHT_SKY_STOPS as S } from './night-sky-fingerprint.mjs';

const DEG = Math.PI / 180;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, k) => a + (b - a) * k;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix3 = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const mul3 = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const norm3 = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

// ------------------------------------------------------------------ 3D 值噪声
//
// 参考页 `GLSL_NOISE` 的 `hash12` / `vnoise` / `fbm` 是 **2D** 的（屏幕 uv）。
// 本模块在方向空间求值 ⇒ 换 3D：`vnoise3` 与 `fbm3` 的八度结构（6 层、`p = p*2.03 + offset`、
// `a *= 0.5`）与平滑插值 `f*f*(3-2f)` **逐字照搬**；只有 hash 从 `fract(sin(x)*43758.5453)`
// 换成整数格点哈希 —— 那个 sin 写法在 3D 大整数格点上不可靠，整数哈希既确定又跨平台逐位一致
// （指纹才靠得住）。

/** 整数格点哈希 → [0,1)。三轴乘数互不相同，避免沿轴向的可见周期。 */
export function ihash3(x, y, z) {
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841)
        ^ Math.imul(z | 0, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** 值噪声（参考 `vnoise` 的 3D 版：立方平滑插值 + 八角格点）。 */
export function vnoise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(ihash3(ix, iy, iz), ihash3(ix + 1, iy, iz), fx),
      l(ihash3(ix, iy + 1, iz), ihash3(ix + 1, iy + 1, iz), fx), fy),
    l(l(ihash3(ix, iy, iz + 1), ihash3(ix + 1, iy, iz + 1), fx),
      l(ihash3(ix, iy + 1, iz + 1), ihash3(ix + 1, iy + 1, iz + 1), fx), fy),
    fz,
  );
}

/**
 * 3D fbm（参考 `fbm` 逐字：`a=0.5`、每层 `p = p*2.03 + offset`、`a *= 0.5`）。
 *
 * @param {number} octaves 层数（湿中湿三层用参考的 6；纸纹颗粒用 3 / 4，见指纹文件）
 * @param {number} ox 参考的 `+ vec2(17.1, 9.2)` 偏移（3D 版补一个 z 分量 4.7）
 */
export function fbm3(x, y, z, octaves = 6, ox = 17.1, oy = 9.2, oz = 4.7) {
  let a = 0.5, s = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * vnoise3(x, y, z);
    x = x * 2.03 + ox; y = y * 2.03 + oy; z = z * 2.03 + oz;
    a *= 0.5;
  }
  return s;
}

// ------------------------------------------------------------------ 方向 ↔ 立方图面

/**
 * 面内 (u,v) → 立方体方向（OpenGL 立方图约定，v 向下为 +）。
 * **与 `bake-normal-sky.mjs` 的 faceDir 逐字同源**（那条管线已实测无缝）。
 *
 * ⚠️ 调用方必须传 `x/(SIZE-1)`（面的完整边缘）而不是硬件采样的 `(x+0.5)/SIZE`，
 * 否则边界两侧各偏半像素 → 方向不同 → 出现接缝。
 */
export function faceDir(face, u, v) {
  const s = u * 2 - 1;
  const t = v * 2 - 1;
  switch (face) {
    case 0: return norm3([1, -t, -s]);   // posx
    case 1: return norm3([-1, -t, s]);   // negx
    case 2: return norm3([s, 1, t]);     // posy
    case 3: return norm3([s, -1, -t]);   // negy
    case 4: return norm3([s, -t, 1]);    // posz
    case 5: return norm3([-s, -t, -1]);  // negz
    default: throw new Error(`bad face ${face}`);
  }
}

// ------------------------------------------------------------------ 星点（球面点集）

/**
 * 用**球面均匀随机 + 3D fbm 密度调制**撒星（用户 2026-12-05：嫌原版「排列过于整齐」）。
 *
 * ## 为什么不用斐波那契点集
 *
 * v1 用的是斐波那契球面点集 —— 它的定义就是**球面上最均匀的分布**（螺旋线上的等距点），
 * 实拍出来是一片规整的螺旋阵列，不像星空。用户实拍后裁定「要有疏密之分，更加自然」。
 *
 * ## 现在怎么做
 *
 * 1. **位置**：每个候选点取自 `ihash3` 的球面均匀随机（`y` 均匀 + `方位` 均匀 ⇒ 球面均匀测度），
 *    位置本身完全无规。
 * 2. **疏密**：候选点按 `fbm3(dir × starClusterScale)` 做**接受-拒绝** —— fbm 高的地方
 *    保留率高（聚团），低的地方大部分被丢弃（稀疏）。这就是银河/星团的来源。
 *    接受率在球面确定性网格上**实测**后反推候选数 ⇒ 平均密度精确落在目标上，
 *    调制只改分布、不改总量。
 *
 * 仍然满足的两条不变式：
 * - **跨面连续**：星的位置是方向空间的点，不是屏幕/面内坐标 ⇒ 相邻面取到同一颗星，
 *   不会被面边界切一半（这是不用参考的 34×34 屏幕网格的原因）。
 * - **确定性**：全部来自 `ihash3` / `fbm3`（整数哈希）⇒ 无 `Math.random`，指纹可复现。
 *
 * `starDensityPerSqDeg` 现在是**平均**密度（调制后）：候选数 = 平均密度 ÷ 实测平均接受率。
 */
export function buildStars() {
  const areaSqDeg = 4 * Math.PI / (DEG * DEG);                 // 41253 平方度
  const keepOf = (d) => clamp(
    (fbm3(d[0] * P.starClusterScale, d[1] * P.starClusterScale, d[2] * P.starClusterScale,
      P.starClusterOctaves, 3.7, 8.1, 5.3) - P.starClusterFloor)
      / (P.starClusterCeil - P.starClusterFloor),
    0, 1,
  );
  // 实测平均接受率（在球面确定性网格上采样，与候选数无关）⇒ 候选数能反推，
  // 使**平均密度**精确落在 starDensityPerSqDeg 上（调制只改分布，不改总量）。
  let acc = 0;
  const NS = 4096, golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < NS; i++) {
    const y = 1 - (2 * (i + 0.5)) / NS, r = Math.sqrt(Math.max(0, 1 - y * y));
    acc += keepOf([Math.cos(golden * i) * r, y, Math.sin(golden * i) * r]);
  }
  const meanAccept = acc / NS;
  const nCand = Math.round(areaSqDeg * P.starDensityPerSqDeg / meanAccept);
  const stars = [];
  for (let i = 0; i < nCand; i++) {
    // 球面均匀随机（y 均匀 ⇒ 球带面积均匀）
    const y = 1 - 2 * ihash3(i, 15485863, 32452843);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = 2 * Math.PI * ihash3(i, 32452843, 15485863);
    const d = [Math.cos(th) * r, y, Math.sin(th) * r];
    // 疏密调制：接受-拒绝（fbm 高 ⇒ 聚团；低 ⇒ 稀疏）
    if (ihash3(i, 49979687, 67867967) >= keepOf(d)) continue;
    stars.push({ d, mag: ihash3(i, 104395301, 1299709) });
  }
  const AZ = 64, EL = 32;
  const buckets = Array.from({ length: AZ * EL }, () => []);
  for (const s of stars) {
    const az = Math.atan2(s.d[2], s.d[0]);
    const el = Math.asin(clamp(s.d[1], -1, 1));
    const bx = Math.min(AZ - 1, Math.floor(((az + Math.PI) / (2 * Math.PI)) * AZ));
    const by = Math.min(EL - 1, Math.floor(((el + Math.PI / 2) / Math.PI) * EL));
    buckets[by * AZ + bx].push(s);
  }
  return { n: stars.length, stars, buckets, AZ, EL, meanAccept, nCand };
}

/** 某方向附近最亮的星点贡献（已乘亮度分级，未乘 `sy` 淡入）。 */
export function starAt(dir, st) {
  const outer = P.starOuterDeg * DEG;
  if (dir[1] < -0.2) return 0;                                  // 天底半不画星（省一半桶查询）
  const az = Math.atan2(dir[2], dir[0]);
  const el = Math.asin(clamp(dir[1], -1, 1));
  const bx = Math.min(st.AZ - 1, Math.floor(((az + Math.PI) / (2 * Math.PI)) * st.AZ));
  const by = Math.min(st.EL - 1, Math.floor(((el + Math.PI / 2) / Math.PI) * st.EL));
  const cosCut = Math.cos(outer);
  let best = 0;
  // 查 3×3 邻格（方位环绕）：星的外沿半径 0.165° 远小于桶宽 5.6°，但桶边界两侧的像素
  // 都须看到完整的星 ⇒ 邻格里的星也要参与。
  for (let dy = -1; dy <= 1; dy++) {
    const yy = by + dy;
    if (yy < 0 || yy >= st.EL) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const list = st.buckets[yy * st.AZ + ((bx + dx + st.AZ) % st.AZ)];
      for (let k = 0; k < list.length; k++) {
        const s = list[k];
        const c = s.d[0] * dir[0] + s.d[1] * dir[1] + s.d[2] * dir[2];
        if (c <= cosCut) continue;
        const shape = smoothstep(outer, P.starInnerDeg * DEG, Math.acos(Math.min(1, c)));
        const v = shape * (0.2 + 0.8 * s.mag * s.mag);          // 参考逐字：`0.2 + 0.8*mag*mag`
        if (v > best) best = v;
      }
    }
  }
  return best;
}

// ------------------------------------------------------------------ 天空着色（参考 PAPER_FRAG 逐段改造）

/**
 * 仰角 → 参考的渐变参数 `sy`（0 = 地平线余晖，1 = 天顶靛蓝）。
 *
 * 参考是屏幕平面高度 `sy = clamp(yW / uSkyTop, 0, 1)`；用它的真实相机沿屏幕中轴线反解，
 * `sy` 是 `tan(仰角)` 的 **Möbius 函数**（三点定系数，残差 1.16e-16）：
 * `sy = clamp((gradA + gradB·tan θ) / (1 + gradC·tan θ), 0, 1)`。
 *
 * 默认 `gradientShiftDeg = 5.711`：把参考的 `sy` 整体沿仰角**上移 5.711°**
 * （参考里余晖锚点在地平线**下** 5.711°）—— 保留参考的**角尺度**（`sy=1` 仍在 42.088°），
 * 只让暖色余晖真的出现在地平线上（用户 2026-12-05 裁定「照搬含暖色余晖」）。设成 0 即退回参考锚点。
 */
export function skyT(dir) {
  const up = Math.max(dir[1], 0);
  // tan(仰角) = up / sqrt(1-up²)；天顶 up→1 时 tan→∞，clamp 后恒为 1，不会 NaN。
  const tanEl = up / Math.sqrt(Math.max(1 - up * up, 1e-12));
  const shift = Math.tan(P.gradientShiftDeg * DEG);
  // tan(仰角 − shift) 的和差公式
  const x = (tanEl - shift) / (1 + tanEl * shift);
  return clamp((P.gradA + P.gradB * x) / (1 + P.gradC * x), 0, 1);
}

/**
 * 天空着色主体（不含星点）—— 上半球与**下半球共用**（用户 2026-12-07：下半球也要有图案）。
 *
 * 2026-12-07 修订：旧版把下半球做成近黑的近岸纯色（`shore` 6,8,22），玩家升空后看到天空边缘
 * 是一圈**大黑环**。原版 mc-lite `skyBox1` 的下半球实测是**同一种星云的延续**（negy 面八条横带
 * 均值 11~25 / 13~61 / 23~99，亮度 p50 11~54，全是深蓝底 + 亮蓝云絮 + 星点，无纯黑区）。
 *
 * ## 下半球怎么算
 *
 * 用**同一个** `skyT` 渐变骨架与湿中湿三层，但 `sy` **不**用 `|dir.y|` 镜像，
 * 而是**沿深度独立推进**：地平线处接上半球的 `sy`（连续），越往下越大，
 * 天底推到 `groundSyEnd`（接近靛蓝）。
 *
 * ⚠️ 旧版（已否决）用 `skyT(|dir.y|) × groundDarken` 压暗：实测那样下半球**八条横带全同**
 * （negy 面恒为 22,27,78），成了一片死色 —— 因为 `sy` 在下半球本就接近地平线值，
 * 压暗只会停在紫区。原版下半球实测是 11,13,23 → 25,61,99 的**大幅变化**（有云絮层次）。
 *
 * `sy_below = mix(sy_horizon, groundSyEnd, smoothstep(0, groundSyEndDepth, depth))`
 * —— 地平线处 depth=0 ⇒ 精确等于上半球（无台阶）。
 *
 * ## 与参考 `PAPER_FRAG` 的逐段对应
 *
 * | 参考 | 本函数 |
 * |---|---|
 * | `sy = clamp(yW / uSkyTop, 0, 1)`（屏幕平面高度） | `skyT(dir)`（仰角正切） |
 * | 渐变罩染三段 mix | **逐字同色标、同 smoothstep 区间** |
 * | `col *= 0.80 + 0.42 * n1`（浓度起伏） | 同式，`n1 = fbm3(dir * n1Scale)` |
 * | bloom / fringe（回水花 + 深色水线） | 同式，`n2 = fbm3(dir * n2Scale)` |
 * | 冷暖色漂移两段 | 同式，`n3 = fbm3(dir * n3Scale)` |
 * | 颗粒沉淀 `0.90 + 0.14*g1 + 0.08*g2` | 同式，频率见指纹文件（唯一主动偏离） |
 * | 星点 `smoothstep(0.20, 0.60, sy)` 淡入 | 同式（见 `skyColor`） |
 *
 * 远山 / 近岸剪影 / 岸上灯火 / 湖面倒影 / 留白纸边 **不搬**
 * （用户红线：天空盒只画天空，地面景物由引擎渲染，画进贴图会与真实世界重影）。
 *
 * @param {{grain?: boolean, nScale?: number[]}} [opts] 分层与尺度开关（默认全开）。
 *   仅供**标定探针**用 —— 「湿中湿」与「纸纹颗粒」必须分开量（否则颗粒的高频会混进
 *   前者的误差里），尺度也要能扫。烘焙路径不传它。
 */
export function skyBody(dir, st, opts = {}) {
  const { grain = true, nScale = [P.n1Scale, P.n2Scale, P.n3Scale] } = opts;
  const below = dir[1] < 0;
  const depth = below ? -dir[1] : 0;                       // 0 地平线 → 1 天底
  let sy;
  if (below) {
    // 地平线处（depth=0）取上半球的 sy ⇒ 两侧精确连续、无台阶
    const syH = skyT([dir[0], 0, dir[2]]);
    sy = mix(syH, P.groundSyEnd, smoothstep(0, P.groundSyEndDepth, depth));
  } else {
    sy = skyT(dir);
  }

  // 渐变罩染：地平线余晖 → 紫 → 群青 → 靛蓝（参考逐字）
  // `horizonGlow` 压低地平线暖色强度（用户 2026-12-07：「不必这么在地表边缘位置显红色」）
  const glow = mix3(S.violet, S.glow, P.horizonGlow);
  // 地平线暖色带按仰角收窄（`horizonBandDeg`）。
  //
  // ⚠️ 必须**上下半球同式**（`asin(|dir.y|)`）：只用上半球会在地平线处出一条**水平硬边**
  // （`dir.y=0` 两侧颜色不同）—— 2026-12-07 实拍扣到过。
  const band = smoothstep(0, P.horizonBandDeg * DEG, Math.asin(clamp(Math.abs(dir[1]), -1, 1)));
  const glowSoft = mix3(S.violet, glow, band);
  let col = mix3(glowSoft, S.violet, smoothstep(0.0, 0.14, sy));
  col = mix3(col, S.ultra, smoothstep(0.08, 0.48, sy));
  col = mix3(col, S.indigo, smoothstep(0.42, 1.0, sy));

  // 湿中湿：颜料浓度起伏、回水花（浅色斑 + 深色水线）、冷暖色漂移（参考逐字）
  const n1 = fbm3(dir[0] * nScale[0] + 3.1, dir[1] * nScale[0] + 1.7, dir[2] * nScale[0]);
  const n2 = fbm3(dir[0] * nScale[1] + 11.3, dir[1] * nScale[1] + 5.9, dir[2] * nScale[1]);
  const n3 = fbm3(dir[0] * nScale[2] + 2.7, dir[1] * nScale[2] + 8.1, dir[2] * nScale[2]);
  col = scale3(col, 0.80 + 0.42 * n1);
  const bloom = smoothstep(0.52, 0.72, n2);
  const fringe = smoothstep(0.46, 0.52, n2) * (1 - smoothstep(0.52, 0.60, n2));
  col = mix3(col, [col[0] * 1.35 + 0.02, col[1] * 1.35 + 0.03, col[2] * 1.35 + 0.05], bloom * 0.35);
  col = scale3(col, 1 - fringe * 0.15);
  col = mix3(col, mul3(col, [0.80, 1.05, 1.15]), smoothstep(0.45, 0.80, n3) * 0.35);
  col = mix3(col, mul3(col, [1.25, 0.85, 1.10]), smoothstep(0.50, 0.85, 1 - n3) * 0.25);

  // 颗粒沉淀（参考逐字：0.90 + 0.14*g1 + 0.08*g2；频率为贴图角分辨率代偿）
  if (grain) {
    const g1 = fbm3(dir[0] * P.grain1Scale, dir[1] * P.grain1Scale, dir[2] * P.grain1Scale,
      P.grain1Octaves, 5.3, 1.9, 8.3);
    const g2 = fbm3(dir[0] * P.grain2Scale, dir[1] * P.grain2Scale, dir[2] * P.grain2Scale,
      P.grain2Octaves, 7.1, 2.3, 3.9);
    col = scale3(col, 0.90 + 0.14 * g1 + 0.08 * g2);
  }

  // 下半球再叠一层冷色云絮（`nebula`）：原版下半球的亮蓝云絮在参考公式里没有，
  // 靠这一项补回来。强度乘 `smoothstep(0, nebulaFadeDepth, depth)`（地平线处为 0）
  // ⇒ 不引入地平线台阶。
  if (below) {
    const nb = smoothstep(0.40, 0.72, fbm3(dir[0] * P.nebulaScale + 7.7, dir[1] * P.nebulaScale + 2.3,
      dir[2] * P.nebulaScale + 9.1, 4, 1.7, 6.1, 3.3));
    col = mix3(col, S.nebula, nb * P.nebulaStrength * smoothstep(0, P.nebulaFadeDepth, depth));
  }

  return col;
}

/**
 * 方向 → sRGB 0..1（上下半球的统一入口）。
 *
 * 2026-12-07 起**上下半球共用同一套着色**（`skyBody`），星点也铺满整个球
 * （原版下半球就有星）。旧的 `groundColor`（近岸浓靛纯色）已删除 ——
 * 它是「升空后看到一圈大黑环」的根因。
 */
export function skyColor(dir, st, opts = {}) {
  const { stars = true, grain = true, nScale = undefined } = opts;
  const col = skyBody(dir, st, { grain, nScale });
  if (!stars) return col;
  // 星点：甩上去的白颜料。上下半球都画（原版下半球也有星）。
  const syAbs = dir[1] >= 0 ? skyT(dir) : P.groundSyEnd;
  const fade = smoothstep(P.starFadeSy0, P.starFadeSy1, syAbs)
    * (dir[1] >= 0 ? 1 : P.groundStarFade);
  const star = starAt(dir, st) * P.starGain * fade;
  if (star > 0) {
    col[0] += S.star[0] * star; col[1] += S.star[1] * star; col[2] += S.star[2] * star;
  }
  return col;
}

/** 烘焙入口。 */
export function shadeDir(dir, st) {
  return skyColor(dir, st);
}
