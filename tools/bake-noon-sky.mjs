// tools/bake-noon-sky.mjs — 烘焙「正午」风格的专用天空立方图（v3.94）
//
// 产物：assets/sky/noon/{posx,negx,posy,negy,posz,negz}.jpg + noon-sky.json（指纹）
// 输入：ASHLAR 大气散射（`tools/ashlar-atmosphere.mjs`）+ 体积云（`tools/normal-sky-clouds.mjs`）
//       + `tools/noon-sky-fingerprint.mjs` 的参数。
//
// ## 与「普通」天空（`bake-normal-sky.mjs`）的三处不同
//
//   ① 太阳方向 = `VISUAL_STYLES.noon.sunDirection`（仰角 53.13°），
//      背景蓝幂律调色按「Miplands 参考截图的深蓝梯度」重新标定；
//   ② 云量上调（cover 0.52 vs 0.35）并换一套云图偏移；
//   ③ **ACES 预补偿**：正午运行时走 `ACESFilmicToneMapping`（exposure 1.0）。烘焙把
//      「最终屏幕该长什么样」算出来（finalSrgb），写进 JPEG 前先经 `acesInverse`
//      抵消运行时的 ACES ⇒ 运行时那条曲线只还原、不二次压缩。
//      （「普通」是 AgX 烘 + AgX 运行时双重压缩，天空饱和度被压掉一截。）
//
// ## 无缝
//
// 每个像素直接由方向求值（连续函数）⇒ 接缝数学上为零。
// ⚠️ uv 用 `x/(SIZE-1)`（面的完整边缘），不是 `(x+0.5)/SIZE`，否则边界偏半像素出接缝。
//
// 用法：node tools/bake-noon-sky.mjs
// ⚠️ 本脚本**只写** assets/sky/noon/ 下的 7 个文件，不删除任何东西。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import {
  NOON_SKY_FACES, NOON_SKY_SIZE, NOON_SKY_PARAMS, noonSkyFingerprint,
  NOON_SKY_FINGERPRINT_JSON,
} from './noon-sky-fingerprint.mjs';
import {
  norm3, RG, transUV, bakeTransmittance, makeSampler, bakeMultiScatter, skyRadiance,
  faceDir, srgbEncode, srgbDecode, smoothstep, solve3,
} from './ashlar-atmosphere.mjs';
import { bakeWeatherNoise, bakeCloudNoise } from './normal-sky-noise.mjs';
import { makeCloudShader } from './normal-sky-clouds.mjs';
import { agxToneMap } from './normal-sky-tonemap.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', 'assets', 'sky', 'noon');
const OUT_JSON = path.join(__dirname, '..', NOON_SKY_FINGERPRINT_JSON);
const SIZE = NOON_SKY_SIZE;
const P = NOON_SKY_PARAMS;
const E = P.bakeTonemapExposure;

// ------------------------------------------------------------------ 烘焙期幂律调色 / 雾色

function gradeSky(L) {
  return [0, 1, 2].map((c) => P.skyGradeGain[c] * Math.pow(Math.max(L[c], 1e-8), P.skyGradePower));
}

/**
 * 对烘焙期编码链求逆：`agxToneMap(lin × bakeTonemapExposure)` → 目标 8bit 色。
 * （与 `bake-normal-sky.mjs` 的 `invertBakeTonemap` 同一手法：三通道牛顿求逆，失败即抛错。）
 */
function invertBakeTonemap(target8) {
  const target = target8.map((v) => v / 255);
  let x = [0.5, 0.5, 0.5];
  let res = Infinity;
  for (let it = 0; it < 300; it++) {
    const f = agxToneMap(x.map((v) => v * E));
    const r = [0, 1, 2].map((i) => f[i] - target[i]);
    res = Math.max(...r.map(Math.abs));
    if (res < 1e-10) break;
    const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const h = 1e-6;
    for (let j = 0; j < 3; j++) {
      const xp = x.slice();
      xp[j] += h;
      const fp = agxToneMap(xp.map((v) => v * E));
      for (let i = 0; i < 3; i++) J[i][j] = (fp[i] - f[i]) / h;
    }
    const d = solve3(J, r);
    x = x.map((v, i) => Math.max(v - d[i], 1e-7));
  }
  const back = agxToneMap(x.map((v) => v * E)).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  if (res > 1e-6 || back.some((v, i) => v !== target8[i])) {
    throw new Error(
      `[noonsky] 雾色求逆失败：目标 ${target8.join(',')} → 回代 ${back.join(',')}（残差 ${res.toExponential(2)}）`,
    );
  }
  return x;
}

/** 雾色权重：dir.y ≤ horizonHazeTop 全域 1；top ~ top+fade 平滑降到 0。 */
function hazeWeight(dirY) {
  return 1 - smoothstep(P.horizonHazeTop, P.horizonHazeTop + P.horizonHazeFade, dirY);
}

/** 日轮 + 光晕（与 `bake-normal-sky.mjs` 的 `sunDisc` 同源，只是太阳方向换成正午）。 */
function sunDisc(dir, sunDir, sampleTrans) {
  const cs = Math.min(1, Math.max(-1, dir[0] * sunDir[0] + dir[1] * sunDir[1] + dir[2] * sunDir[2]));
  const ang = Math.acos(cs);
  const SR = P.sunAngularRadius;
  const horizon = smoothstep(-0.03, 0.05, dir[1]);
  const [tu, tv] = transUV(RG + P.altitude, Math.max(sunDir[1], 0));
  const tr = sampleTrans(tu, tv);
  const gain = P.sunDiscGain * horizon;
  const out = [0, 0, 0];
  if (ang < SR * 1.15) {
    const x = ang / SR;
    const mu = Math.sqrt(Math.max(0, 1 - x * x));
    const limb = (0.42 + 0.58 * mu) * smoothstep(1.08, 0.92, x);
    for (let c = 0; c < 3; c++) out[c] += tr[c] * gain * limb;
  }
  const glow = Math.exp(-ang * ang * 2600) * 0.012 + Math.exp(-ang * 26) * 0.0016;
  for (let c = 0; c < 3; c++) out[c] += tr[c] * gain * glow;
  return out;
}

// ------------------------------------------------------------------ ACES 逆（three.js r185 ACESFilmicToneMapping 逐字）

// ⚠️ 列主序/行主序：three TSL 的 `mat3(...)` 参数是**行主序**（行和恰为 1 已核）。
const ACES_IN = [
  [0.59719, 0.35458, 0.04823],
  [0.07600, 0.90834, 0.01566],
  [0.02840, 0.13383, 0.83777],
];
const ACES_OUT = [
  [1.60475, -0.53108, -0.07367],
  [-0.10208, 1.10813, -0.00605],
  [-0.00327, -0.07276, 1.07602],
];
function invert3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}
const ACES_IN_INV = invert3(ACES_IN);
const ACES_OUT_INV = invert3(ACES_OUT);
const mulM3 = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];
/** RRTAndODTFit 逐字：`x(x+0.0245786)−0.000090537 / (x(0.983729x+0.4329510)+0.238081)` */
const rrt = (x) => (x * (x + 0.0245786) - 0.000090537)
  / (x * (0.983729 * x + 0.4329510) + 0.238081);
/** `rrt` 的反函数（解二次方程 + 两次牛顿收尾；取正根）。 */
function rrtInv(y) {
  const a = 1 - 0.983729 * y;
  const b = 0.0245786 - 0.432951 * y;
  const c = -0.000090537 - 0.238081 * y;
  let x = (-b + Math.sqrt(Math.max(b * b - 4 * a * c, 0))) / (2 * a);
  for (let k = 0; k < 3; k++) {
    const dx = 1e-6;
    const f = rrt(x) - y;
    const df = (rrt(x + dx) - rrt(x - dx)) / (2 * dx);
    x -= f / df;
  }
  return x;
}
/** three r185 `ACESFilmicToneMapping(color, exposure)` 逐字（返回 0..1 线性）。 */
function acesForward(C, exposure = 1) {
  const x = C.map((c) => (c * exposure) / 0.6);
  const v = mulM3(ACES_IN, x).map(rrt);
  const y = mulM3(ACES_OUT, v);
  return y.map((c) => Math.min(1, Math.max(0, c)));
}
/** 给定「运行时 ACES 的输出 G」，反推贴图里该存的线性值 C（使 ACES(C, exposure)=G）。 */
function acesInverse(G, exposure = 1) {
  const u = mulM3(ACES_OUT_INV, G).map(rrtInv);
  const x = mulM3(ACES_IN_INV, u);
  return x.map((c) => (c * 0.6) / exposure);
}
/** 贴图 sRGB 像素（0..1）→ 运行时 noon ACES 之后的最终线性值上限（C=1 时）。 */
const ACES_MAX_LIN = acesForward([1, 1, 1], 1)[0];

// ------------------------------------------------------------------ 单面烘焙

function buildFace(faceIdx, sunDir, sampleTrans, sampleMS, hazeLin, clouds) {
  const png = new PNG({ width: SIZE, height: SIZE });
  const denom = SIZE - 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dir = faceDir(faceIdx, x / denom, y / denom);
      let finalSrgb;
      if (dir[1] <= P.horizonHazeTop) {
        // 下半球 + 3° 以下：纯雾色（无过渡、无云、无日轮）
        finalSrgb = agxToneMap(hazeLin.map((v) => v * E));
      } else {
        const graded = gradeSky(skyRadiance(dir, sunDir, sampleTrans, sampleMS, {
          sunIllum: P.sunIllum, altitude: P.altitude,
        }));
        const w = hazeWeight(dir[1]);
        const sky = [0, 1, 2].map((c) => graded[c] + (hazeLin[c] - graded[c]) * w);
        const disc = sunDisc(dir, sunDir, sampleTrans);
        const base = [0, 1, 2].map((c) => sky[c] + disc[c]);
        const shaded = clouds ? clouds.shadeSkyWithClouds(dir, base) : base;
        finalSrgb = agxToneMap(shaded.map((v) => v * E));
      }
      // 运行时 ACES 预补偿：G（post-ACES 线性）= srgbDecode(finalSrgb)，夹到可见上限
      // ⇒ C = acesInverse(G) 写进贴图；运行时 ACES(C) 精确还原 G → 屏幕 = finalSrgb。
      const G = finalSrgb.map((c) => Math.min(srgbDecode(c), ACES_MAX_LIN));
      const C = acesInverse(G, 1).map((c) => Math.min(1, Math.max(0, c)));
      const o = ((y * SIZE) + x) << 2;
      for (let c = 0; c < 3; c++) png.data[o + c] = Math.round(srgbEncode(C[c]) * 255);
      png.data[o + 3] = 255;
    }
  }
  return png;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sunDir = norm3(P.sunDirection);
  console.log(`[noonsky] 太阳仰角 ${(Math.asin(sunDir[1]) * 180 / Math.PI).toFixed(2)}°`);

  // ACES 逆自检（写错矩阵/公式时这里真红，而不是烘出一张偏色天空）
  for (const probe of [[0.05, 0.1, 0.2], [0.3, 0.5, 0.7], [0.7, 0.72, 0.75]]) {
    const back = acesForward(acesInverse(probe), 1);
    const err = Math.max(...back.map((v, i) => Math.abs(v - probe[i])));
    if (err > 1e-6) throw new Error(`[noonsky] ACES 逆自检失败：${probe} → ${back}（err ${err}）`);
  }
  console.log(`[noonsky] ACES 逆自检通过（C=1 时 ACES 上限 ${ACES_MAX_LIN.toFixed(4)}）`);

  console.log(`[noonsky] 烘焙透射率 LUT ${P.transW}×${P.transH}`);
  const trans = bakeTransmittance(P);
  const sampleTrans = makeSampler(trans, P.transW, P.transH);

  console.log(`[noonsky] 烘焙多重散射 LUT ${P.msSize}×${P.msSize}（8×8 方向 × 20 步）`);
  const ms = bakeMultiScatter(sampleTrans, P);
  const sampleMS = makeSampler(ms, P.msSize, P.msSize);

  const hazeLin = invertBakeTonemap(P.horizonHazeColor);
  console.log(`[noonsky] 地平线雾色 8bit ${P.horizonHazeColor.join(',')} → 线性 ${hazeLin.map((v) => v.toFixed(4)).join(', ')}`);

  console.log('[noonsky] 生成云噪声：weather 256² + cloudNoise 96³ + cloudDetail 40³');
  const tNoise = Date.now();
  const weatherNoise = bakeWeatherNoise(256);
  const cloudNoise = bakeCloudNoise(96, false);
  const cloudDetail = bakeCloudNoise(40, true);
  console.log(`  噪声就绪 ${((Date.now() - tNoise) / 1000).toFixed(1)}s`);

  const sunT = (() => {
    const [tu, tv] = transUV(RG + 0.25, Math.max(sunDir[1], -0.02));
    return sampleTrans(tu, tv);
  })();
  const sunFade = smoothstep(-0.045, 0.035, sunDir[1]);
  const cloudSunColor = sunT.map((t) => t * P.sunIllum * sunFade);
  console.log(`[noonsky] 云光照 uLightColor = ${cloudSunColor.map((v) => v.toFixed(3)).join(', ')}`);

  const clouds = makeCloudShader({
    weatherNoise, weatherSize: 256,
    cloudNoise, cloudNoiseRes: 96,
    cloudDetail, cloudDetailRes: 40,
    params: {
      cloudCover: P.cloudCover,
      cloudDensity: P.cloudDensity,
      cloudSteps: P.cloudSteps,
      cloudMaxDist: P.cloudMaxDist,
      cloudCamY: P.cloudCamY,
      cloudGain: P.cloudGain,
      weatherOffset: P.weatherOffset,
      sunDir,
      sunColor: cloudSunColor,
      groundAlbedo: P.cloudGroundAlbedo,
    },
    skyRadiance: (d) => skyRadiance(d, sunDir, sampleTrans, sampleMS, {
      sunIllum: P.sunIllum, altitude: P.altitude,
    }),
  });
  console.log(`[noonsky] 云环境光 ambTop=${clouds._ambient.ambTop.map((v) => v.toFixed(3)).join(',')}`
    + ` ambBot=${clouds._ambient.ambBot.map((v) => v.toFixed(3)).join(',')}`);

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('data:text/html,<canvas id=c></canvas>');

  for (let i = 0; i < NOON_SKY_FACES.length; i++) {
    const tFace = Date.now();
    const png = buildFace(i, sunDir, sampleTrans, sampleMS, hazeLin, clouds);
    const b64 = png.data.toString('base64');
    const out = await page.evaluate(async ({ w, h, data, q }) => {
      const c = document.getElementById('c');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      const bin = atob(data);
      const arr = new Uint8ClampedArray(bin.length);
      for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
      ctx.putImageData(new ImageData(arr, w, h), 0, 0);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', q));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let k = 0; k < buf.length; k++) s += String.fromCharCode(buf[k]);
      return btoa(s);
    }, { w: SIZE, h: SIZE, data: b64, q: P.jpegQuality });
    const file = path.join(OUT_DIR, NOON_SKY_FACES[i]);
    fs.writeFileSync(file, Buffer.from(out, 'base64'));
    console.log(`  ✓ ${NOON_SKY_FACES[i]}  ${(fs.statSync(file).size / 1024).toFixed(0)}KB`
      + `  (${((Date.now() - tFace) / 1000).toFixed(1)}s)`);
  }
  await browser.close();

  fs.writeFileSync(OUT_JSON, JSON.stringify({
    size: SIZE,
    faces: NOON_SKY_FACES,
    source: 'ASHLAR atmosphere + volumetric clouds → 幂律调色 → AgX bake → ACES 预补偿 → 立方图',
    fingerprint: noonSkyFingerprint(),
  }, null, 1));
  console.log('  ✓ noon-sky.json');
  console.log('[noonsky] 完成');
}

main().catch((e) => { console.error(e); process.exit(1); });
