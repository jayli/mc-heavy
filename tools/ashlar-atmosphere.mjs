// tools/ashlar-atmosphere.mjs — 上游 ASHLAR 大气散射的 Node 复现（烘焙期共用，three-free）
//
// **单一权威**：`bake-normal-sky.mjs`（「普通」天空）与 `bake-noon-sky.mjs`（v3.94「正午」天空）
// 共用这一份透射率 LUT / 多重散射 LUT / 方向求值 / 立方图面方向。
// 上游源码：`source/src/main/22_sky.js` 的 transPass / msPass / skyPass（逐字移植）。
//
// ⚠️ 本模块只做纯数值计算，不读写文件、不碰浏览器 —— 烘焙脚本与离线标定脚本共用。

// ------------------------------------------------------------------ 大气常量（上游 G_ATMOS 逐字）

export const RG = 6360.0, RT = 6460.0;                       // 地面/大气顶半径（km）
export const RAY_S = [5.802e-3, 13.558e-3, 33.1e-3];         // Rayleigh 散射系数
export const MIE_S = 3.996e-3, MIE_A = 4.4e-3;               // Mie 散射/吸收
export const OZO_A = [0.650e-3, 1.881e-3, 0.085e-3];         // 臭氧吸收

/** 密度剖面（上游 atmDensity 逐字）。 */
export function atmDensity(h) {
  const dr = Math.exp(-Math.max(h, 0) / 8.0);
  const dm = Math.exp(-Math.max(h, 0) / 1.2);
  const dz = Math.max(0.0, 1.0 - Math.abs(h - 25.0) / 15.0);
  const rayS = RAY_S.map((v) => v * dr);
  const mieS = MIE_S * dm;
  const ext = rayS.map((v, c) => v + (MIE_S + MIE_A) * dm + OZO_A[c] * dz);
  return { rayS, mieS, ext };
}

/** 射线-球最近正交点（上游 raySphere 逐字）；无交点返回 -1。 */
export function raySphere(o, d, r) {
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  if (-b - s > 0) return -b - s;
  return -b + s > 0 ? -b + s : -1;
}

export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm3 = (v) => { const l = len3(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** 透射率 LUT 的 uv 参数化（上游 transUV 逐字）。 */
export function transUV(r, mu) {
  const H = Math.sqrt(RT * RT - RG * RG);
  const rho = Math.sqrt(Math.max(r * r - RG * RG, 0));
  const d = -r * mu + Math.sqrt(Math.max(r * r * (mu * mu - 1) + RT * RT, 0));
  const dmin = RT - r, dmax = rho + H;
  return [(d - dmin) / (dmax - dmin), rho / H];
}

export const phaseRay = (c) => 3 / (16 * Math.PI) * (1 + c * c);
export const phaseMie = (c) => {
  const g = 0.8, g2 = g * g;
  return 3 / (8 * Math.PI) * ((1 - g2) * (1 + c * c))
    / ((2 + g2) * Math.pow(1 + g2 - 2 * g * c, 1.5));
};

// ------------------------------------------------------------------ pass 1：透射率 LUT

export function bakeTransmittance(P) {
  const W = P.transW, H = P.transH;
  const lut = new Float32Array(W * H * 3);
  const Hmax = Math.sqrt(RT * RT - RG * RG);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const rho = Hmax * v, r = Math.sqrt(rho * rho + RG * RG);
    const dmin = RT - r, dmax = rho + Hmax;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const d = dmin + u * (dmax - dmin);
      let mu = d === 0 ? 1 : (Hmax * Hmax - rho * rho - d * d) / (2 * r * d);
      mu = Math.min(1, Math.max(-1, mu));
      const od = [0, 0, 0];
      const dt = d / 40;
      for (let i = 0; i < 40; i++) {
        const t = (i + 0.5) * dt;
        const h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG;
        const { ext } = atmDensity(h);
        for (let c = 0; c < 3; c++) od[c] += ext[c] * dt;
      }
      const o = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) lut[o + c] = Math.exp(-od[c]);
    }
  }
  return lut;
}

/** 双线性采样（GPU 侧是 LinearFilter，这里同口径）。 */
export function makeSampler(lut, W, H) {
  return (u, v) => {
    const px = Math.min(W - 1.001, Math.max(0, u * W - 0.5));
    const py = Math.min(H - 1.001, Math.max(0, v * H - 0.5));
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const fx = px - x0, fy = py - y0;
    const at = (x, y, c) => lut[(y * W + x) * 3 + c];
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const top = at(x0, y0, c) + (at(x0 + 1, y0, c) - at(x0, y0, c)) * fx;
      const bot = at(x0, y0 + 1, c) + (at(x0 + 1, y0 + 1, c) - at(x0, y0 + 1, c)) * fx;
      out[c] = top + (bot - top) * fy;
    }
    return out;
  };
}

// ------------------------------------------------------------------ pass 2：多重散射 LUT

export function bakeMultiScatter(sampleTrans, P) {
  const S = P.msSize;
  const lut = new Float32Array(S * S * 3);
  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const r = RG + 0.01 + v * (RT - RG - 0.02);
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const sunMu = u * 2 - 1;
      const sunD = [Math.sqrt(Math.max(0, 1 - sunMu * sunMu)), sunMu, 0];
      const lum = [0, 0, 0], fms = [0, 0, 0];
      for (let a = 0; a < 8; a++) {
        for (let b = 0; b < 8; b++) {
          const ct = 1 - 2 * (b + 0.5) / 8;
          const st = Math.sqrt(1 - ct * ct);
          const ph = 2 * Math.PI * (a + 0.5) / 8;
          const dir = [st * Math.cos(ph), ct, st * Math.sin(ph)];
          const ro = [0, r, 0];
          const tG = raySphere(ro, dir, RG), tT = raySphere(ro, dir, RT);
          const tMax = tG > 0 ? tG : tT;
          const T = [1, 1, 1], L = [0, 0, 0], F = [0, 0, 0];
          const dt = tMax / 20;
          for (let i = 0; i < 20; i++) {
            const t = (i + 0.5) * dt;
            const p = [ro[0] + dir[0] * t, ro[1] + dir[1] * t, ro[2] + dir[2] * t];
            const pr = len3(p), h = pr - RG;
            const { rayS, mieS, ext } = atmDensity(h);
            const sT = ext.map((e) => Math.exp(-e * dt));
            const sc = rayS.map((v2) => v2 + mieS);
            const mu = dot3(p.map((v2) => v2 / pr), sunD);
            const [tu, tv] = transUV(pr, mu);
            const shadowed = raySphere(p, sunD, RG) > 0 ? 0 : 1;
            const trSun = sampleTrans(tu, tv).map((v2) => v2 * shadowed);
            for (let c = 0; c < 3; c++) {
              const Sc = trSun[c] * sc[c] / (4 * Math.PI);
              L[c] += T[c] * (Sc - Sc * sT[c]) / Math.max(ext[c], 1e-7);
              F[c] += T[c] * (sc[c] - sc[c] * sT[c]) / Math.max(ext[c], 1e-7);
              T[c] *= sT[c];
            }
          }
          if (tG > 0) {
            const p = ro.map((v2, c) => v2 + dir[c] * tG);
            const n = norm3(p);
            const mu = dot3(n, sunD);
            const [tu, tv] = transUV(RG, mu);
            const tr = sampleTrans(tu, tv);
            for (let c = 0; c < 3; c++) L[c] += T[c] * tr[c] * Math.max(mu, 0) * 0.22 / Math.PI;
          }
          for (let c = 0; c < 3; c++) { lum[c] += L[c]; fms[c] += F[c]; }
        }
      }
      const o = (y * S + x) * 3;
      for (let c = 0; c < 3; c++) lut[o + c] = (lum[c] / 64) / (1 - fms[c] / 64);
    }
  }
  return lut;
}

// ------------------------------------------------------------------ pass 3：天空视图（逐方向求值）

/**
 * 某个方向的天空辐射（上游 skyPass 的方向积分，32 步二次分布）。
 *
 * ⚠️ 只算**太阳**贡献（手动白昼档 `uNight=0`）；airglow floor 保留（上游有）。
 * `sunIllum` / `altitude` 由调用方传入（参数权威在指纹模块）。
 */
export function skyRadiance(dir, sunDir, sampleTrans, sampleMS, { sunIllum, altitude }) {
  const ro = [0, RG + altitude, 0];
  const tG = raySphere(ro, dir, RG), tT = raySphere(ro, dir, RT);
  const tMax = tG > 0 ? tG : tT;
  const T = [1, 1, 1], L = [0, 0, 0];
  const cS = dot3(dir, sunDir);
  const pR = phaseRay(cS), pM = phaseMie(cS);
  let prev = 0;
  for (let i = 0; i < 32; i++) {
    const f = (i + 1) / 32;
    const tNew = f * f * tMax;
    const dt = tNew - prev;
    const t = prev + dt * 0.5;
    prev = tNew;
    const p = [ro[0] + dir[0] * t, ro[1] + dir[1] * t, ro[2] + dir[2] * t];
    const pr = len3(p), h = pr - RG;
    const { rayS, mieS, ext } = atmDensity(h);
    const up = p.map((v) => v / pr);
    const muS = dot3(up, sunDir);
    const [tu, tv] = transUV(pr, muS);
    const shadowed = raySphere(p, sunDir, RG) > 0 ? 0 : 1;
    const trS = sampleTrans(tu, tv).map((v) => v * shadowed);
    const msS = sampleMS(muS * 0.5 + 0.5, (pr - RG) / (RT - RG));
    for (let c = 0; c < 3; c++) {
      const S = sunIllum * (trS[c] * (rayS[c] * pR + mieS * pM) + msS[c] * (rayS[c] + mieS));
      const sT = Math.exp(-ext[c] * dt);
      L[c] += T[c] * (S - S * sT) / Math.max(ext[c], 1e-7);
      T[c] *= sT;
    }
  }
  const k = 1 + 0.6 * Math.pow(1 - Math.abs(dir[1]), 4);
  L[0] += 0.0011 * k; L[1] += 0.0019 * k; L[2] += 0.0042 * k;
  return L;
}

// ------------------------------------------------------------------ 方向 ↔ 立方图面

/**
 * 面内 (u,v) → 立方体方向（OpenGL 立方图约定，v 向下为 +）。
 * **与 `bake-night-sky.mjs` 的 faceDir 逐字同源**（那条管线已实测无缝）。
 *
 * ⚠️ uv 用 `x/(SIZE-1)`：输出贴图的首末列必须对应面的**完整边缘**，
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

/** 上游 `Sky.update(hours)` 的太阳方向（逐字；与 VISUAL_STYLES.normal.sunDirection 同源）。 */
export function sunDirAt(hours) {
  const a = (hours - 6) / 24 * Math.PI * 2;
  return norm3([Math.cos(a), Math.sin(a) * 0.9, Math.sin(a) * 0.36 + 0.12]);
}

export const srgbEncode = (x) => {
  const v = Math.min(1, Math.max(0, x));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};

export const srgbDecode = (x) => {
  const v = Math.min(1, Math.max(0, x));
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

export const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** 3×3 线性方程组（列主元高斯消元）。 */
export function solve3(A, b) {
  const a = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let k = i + 1; k < 3; k++) if (Math.abs(a[k][i]) > Math.abs(a[p][i])) p = k;
    [a[i], a[p]] = [a[p], a[i]];
    for (let k = i + 1; k < 3; k++) {
      const f = a[k][i] / a[i][i];
      for (let j = i; j < 4; j++) a[k][j] -= f * a[i][j];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let s = a[i][3];
    for (let j = i + 1; j < 3; j++) s -= a[i][j] * x[j];
    x[i] = s / a[i][i];
  }
  return x;
}
