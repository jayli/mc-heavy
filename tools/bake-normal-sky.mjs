// tools/bake-normal-sky.mjs — 烘焙「普通」风格的天空立方图（确定性，无随机）
//
// 产物：assets/sky/normal/{posx,negx,posy,negy,posz,negz}.jpg + normal-sky.json（指纹）
// 输入：**上游 ASHLAR 的大气散射公式**（纯数值，见下方来源）+ tools/normal-sky-fingerprint.mjs 的参数
//
// ## 烘焙 = 数据格式转换，不产生新美术资源
//
// 上游 `source/src/main/22_sky.js` 的天空是 Hillaire 式程序化大气：
// 透射率 LUT 256×64 + 多重散射 LUT 32×32 + 天空视图 LUT，全部 GLSL 全屏 pass。
// **没有任何贴图文件可搬**。本脚本把那三个 pass 在 Node 里精确复现，
// 按立方图方向求值后写成与既有四套同规格的六张 JPEG。
//
// ## 为什么不能直接用上游的 CPU 镜像
//
// 上游 `Sky.radiance()` 是给**环境光**用的低精度近似（10 步、msTerm=0.045·clamp(...)、g=0.76），
// GPU 版走真多重散射 LUT（32 步、g=0.8）。实测两者比 0.92~1.16 —— 差异有限但存在。
// 本脚本用 **GPU 版公式**（三个 pass 逐字），不用那个近似。
//
// ## 无缝是怎么保证的
//
// 与 `bake-night-sky.mjs` 不同：那边是「六张源图重采样」，需要跨面加权混合；
// 这边**每个像素直接由方向求值**（`skyRadiance(dir)` 是方向的连续函数）
// ⇒ 同一条射线在相邻面算出的是同一个值 ⇒ 接缝**数学上为零**，不需要羽化。
// ⚠️ 但 uv 必须用 `x/(SIZE-1)`（面的完整边缘）而不是硬件采样的 `(x+0.5)/SIZE`，
// 否则边界两侧各偏半像素 → 方向不同 → 出现接缝（同 bake-night-sky 的教训）。
//
// 用法：node tools/bake-normal-sky.mjs
// 输出 JSON 里的指纹供 `npm run check:data` 的 [普通天空] 环节比对。
//
// ⚠️ 本脚本**只写** assets/sky/normal/ 下的 7 个文件，不删除任何东西。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import {
  NORMAL_SKY_FACES, NORMAL_SKY_SIZE, NORMAL_SKY_PARAMS, normalSkyFingerprint,
  NORMAL_SKY_FINGERPRINT_JSON,
} from './normal-sky-fingerprint.mjs';
import {
  norm3, dot3, RG, transUV, bakeTransmittance, makeSampler, bakeMultiScatter, skyRadiance, faceDir,
  sunDirAt, srgbEncode, smoothstep, solve3,
} from './ashlar-atmosphere.mjs';
import { bakeWeatherNoise, bakeCloudNoise } from './normal-sky-noise.mjs';
import { makeCloudShader } from './normal-sky-clouds.mjs';
import { agxToneMap } from './normal-sky-tonemap.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', 'assets', 'sky', 'normal');
const OUT_JSON = path.join(__dirname, '..', NORMAL_SKY_FINGERPRINT_JSON);
const SIZE = NORMAL_SKY_SIZE;
const P = NORMAL_SKY_PARAMS;

// ------------------------------------------------------------------ 编码

/**
 * 大气天空辐射的幂律调色（v3.49，用户「蓝天过于明亮」；v3.49b 改取两端点亮度中点）。
 *
 * `graded_c = skyGradeGain_c × L_c ^ skyGradePower`，p<1 压平仰角梯度、逐通道 gain 定色相。
 * 参数与取值依据全在 `normal-sky-fingerprint.mjs`（唯一权威，参与指纹）。
 *
 * ⚠️ **只作用于大气天空**：云（`S`）、日轮/光晕、云透射率 `T` 一律不过这道调色 ——
 * 用户只要求改背景天空，云要仍是白云。云的环境光回调也仍喂**未调色**的天空
 * （否则云跟着变暗，与参考截图的白云不符）。
 * ⚠️ 天底半的地面色已改为与雾色**同色**（v3.58；见 `hazeLin`），
 * 否则两半编码不同源 → 地平线处出现台阶。
 */
function gradeSky(L) {
  return [0, 1, 2].map((c) => P.skyGradeGain[c] * Math.pow(Math.max(L[c], 1e-8), P.skyGradePower));
}

// ------------------------------------------------------------------ 地平线雾色（v3.58）

/**
 * 对「烘焙期编码链」求逆：`agxToneMap(lin × bakeTonemapExposure)` → 目标 8bit 色。
 *
 * ## 为什么需要求逆
 *
 * `horizonHazeColor` 写的是**产物 8bit 色**（改它即可直接预览效果），
 * 而合成发生在**编码之前**的线性空间 ⇒ 必须先反推出「什么线性值经 AgX+punch 后
 * 恰好等于这个 8bit 色」。三通道联立牛顿迭代（AgX 的 inset/outset 是矩阵，
 * 单通道求逆会偏色）。
 *
 * ⚠️ 求不出来就**抛错**，不静默回落一个近似值 —— 雾色是本轮交付物本身。
 */
function invertBakeTonemap(target8) {
  const E = P.bakeTonemapExposure;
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
  // 自检：回代后必须逐位回到目标 8bit（写错目标色/曝光时这里真红，而不是烘出一张错图）
  const back = agxToneMap(x.map((v) => v * E)).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  if (res > 1e-6 || back.some((v, i) => v !== target8[i])) {
    throw new Error(
      `[normalsky] 雾色求逆失败：目标 ${target8.join(',')} → 回代 ${back.join(',')}（残差 ${res.toExponential(2)}）`,
    );
  }
  return x;
}

/**
 * 雾色权重（v3.58）：
 *   · `dir.y ≤ horizonHazeTop`（地平线到天底**全域** + 向上盖到 3°）→ **1**（纯雾色）
 *   · `horizonHazeTop ~ +horizonHazeFade`（3°~8°）→ smoothstep 平滑降到 0
 *   · 更高 → 0（完全交回原有大气天空）
 *
 * ⚠️ **下半球恒为 1，不做任何过渡**（用户 2026-12-09 的教训：下半球的过渡带会让
 * 「天空中有雾地表没雾一样」）。
 */
function hazeWeight(dirY) {
  return 1 - smoothstep(P.horizonHazeTop, P.horizonHazeTop + P.horizonHazeFade, dirY);
}

/**
 * 日轮 + 光晕（上游 `23_glsl_lighting.js` 的 `skyColor()` 太阳段，逐字）。
 *
 *   ang = acos(dot(rd, sunDir))
 *   盘面（ang < SR×1.15）：limb-darkening `0.42 + 0.58×sqrt(1−x²)`，边缘 smoothstep 抗齿
 *   光晕：exp(−ang²×2600)×0.012 + exp(−ang×26)×0.0016
 *
 * ⚠️ `horizon = smoothstep(-0.03, 0.05, rd.y)`：地平线以下不画日轮
 * （否则太阳会出现在地面那半）。本档太阳仰角 32.4°，恒在可见区。
 * ⚠️ 日轮颜色 = 透射率×820（上游 uSunDisc）—— 清晨/傍晚它会自然偏红，
 * 因为蓝光被大气散射掉了。本档 h=8.5 仰角 32° ⇒ 接近白。
 */
function sunDisc(dir, sunDir, sampleTrans) {
  const cs = Math.min(1, Math.max(-1, dot3(dir, sunDir)));
  const ang = Math.acos(cs);
  const SR = P.sunAngularRadius;
  const horizon = smoothstep(-0.03, 0.05, dir[1]);
  // 太阳方向的透射率（决定日轮颜色）—— 上游 prepareSky 用 max(sunY, 0)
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

function buildFace(faceIdx, sunDir, sampleTrans, sampleMS, hazeLin, clouds) {
  const png = new PNG({ width: SIZE, height: SIZE });
  const denom = SIZE - 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dir = faceDir(faceIdx, x / denom, y / denom);
      let rgb;
      if (dir[1] <= P.horizonHazeTop) {
        // ☠️ **v3.58：雾色区 = 整个下半球 + 向上盖到 `horizonHazeTop`（3°）**。
        //
        // 用户 2026-12-09：「雾色改成 rgb(164 181 201)，下半球也都用这个颜色」。
        // · **无过渡带**（旧 `groundBlend` 已删）—— 下半球的过渡会让「天上有雾、地表没雾」。
        // · **无亮度比例**（旧 `groundFactor` 已删）—— 天底比地平线暗正是同一缺陷的成因。
        // · 不画云、不画日轮（天底半不画云是上游几何限制；日轮 `horizon` 项本就在 ≤0 时为 0）。
        //
        // ⚠️ `hazeLin` 是 `horizonHazeColor`（产物 8bit）经烘焙色调映射求逆得到的线性值
        //   ⇒ 编码后逐位等于目标色，全方向零差异。
        rgb = agxToneMap(hazeLin.map((v) => v * P.bakeTonemapExposure));
      } else {
        // 上半：纯大气（经 v3.49 幂律调色，v3.49b 取中点亮度）+ 日轮/光晕 + 体积云（v3.48）
        //
        // ⚠️ v3.58 雾色：在线性空间、**加日轮与云之前**混入（与 gradeSky 同层）。
        //   · 放在 `base` 之后 → 日轮光晕与云都会被染蓝（用户明确「云要仍是白云」）。
        //   · 放在编码之后 → 两半不同源，地平线出现台阶。
        //   · 权重在 `horizonHazeTop`(3°) ~ `+horizonHazeFade`(8°) 内平滑降到 0（见 hazeWeight）。
        const graded = gradeSky(skyRadiance(dir, sunDir, sampleTrans, sampleMS, { sunIllum: P.sunIllum, altitude: P.altitude }));
        const w = hazeWeight(dir[1]);
        const sky = [0, 1, 2].map((c) => graded[c] + (hazeLin[c] - graded[c]) * w);
        const disc = sunDisc(dir, sunDir, sampleTrans);
        const base = [0, 1, 2].map((c) => sky[c] + disc[c]);
        // ⚠️ 云在**线性空间**里合成（`base×T + S`），与上游 lighting pass 的
        // `col*cl.a + cl.rgb` 同构。先 sRGB 再合成会得到发灰的云。
        const shaded = clouds ? clouds.shadeSkyWithClouds(dir, base) : base;
        // ⚠️ v3.48 改走 AgX+punch，不再用线性 bakeExposure：
        // 云的线性亮度是天空的 21~50 倍，线性路线必然削顶成死白
        // （实测：云像素 lum 251.1、整片纯白）。曲线与运行时同源。
        rgb = agxToneMap(shaded.map((v) => v * P.bakeTonemapExposure));
      }
      const o = ((y * SIZE) + x) << 2;
      // `agxToneMap` 已返回 sRGB 0..1 ⇒ 直接量化，不再 `srgbEncode`。
      for (let c = 0; c < 3; c++) png.data[o + c] = Math.round(Math.min(1, Math.max(0, rgb[c])) * 255);
      png.data[o + 3] = 255;
    }
  }
  return png;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sunDir = sunDirAt(P.hour);
  console.log(`[normalsky] h=${P.hour} 太阳仰角 ${(Math.asin(sunDir[1]) * 180 / Math.PI).toFixed(2)}°`);

  console.log(`[normalsky] 烘焙透射率 LUT ${P.transW}×${P.transH}`);
  const trans = bakeTransmittance(P);
  const sampleTrans = makeSampler(trans, P.transW, P.transH);

  console.log(`[normalsky] 烘焙多重散射 LUT ${P.msSize}×${P.msSize}（8×8 方向 × 20 步）`);
  const ms = bakeMultiScatter(sampleTrans, P);
  const sampleMS = makeSampler(ms, P.msSize, P.msSize);

  // 地平线雾色（v3.58）：产物 8bit 目标色 → 反推烘焙前线性值（自检不过就抛错）
  const hazeLin = invertBakeTonemap(P.horizonHazeColor);
  console.log(`[normalsky] 地平线雾色 8bit ${P.horizonHazeColor.join(',')}`
    + ` → 线性 ${hazeLin.map((v) => v.toFixed(4)).join(', ')}`
    + `（下半球全域 + 向上盖到 dir.y=${P.horizonHazeTop}，再渐变 ${P.horizonHazeFade} 回天空）`);

  // ---------------------------------------------------------------- 体积云（v3.48）
  // 三个噪声输入全部在 Node 生成（确定性），再交给云求值器。
  console.log('[normalsky] 生成云噪声：weather 256² + cloudNoise 96³ + cloudDetail 40³');
  const tNoise = Date.now();
  const weatherNoise = bakeWeatherNoise(256);
  const cloudNoise = bakeCloudNoise(96, false);
  const cloudDetail = bakeCloudNoise(40, true);
  console.log(`  噪声就绪 ${((Date.now() - tNoise) / 1000).toFixed(1)}s`);

  // sunColor = 上游 `uLightColor` = transmittance(0.25, sunY) × sunIllum × sunFade
  const sunT = (() => {
    const [tu, tv] = transUV(RG + 0.25, Math.max(sunDir[1], -0.02));
    return sampleTrans(tu, tv);
  })();
  const sunFade = smoothstep(-0.045, 0.035, sunDir[1]);
  const cloudSunColor = sunT.map((t) => t * P.sunIllum * sunFade);
  console.log(`[normalsky] 云光照 uLightColor = ${cloudSunColor.map((v) => v.toFixed(3)).join(', ')}`);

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
      sunDir,
      sunColor: cloudSunColor,
      groundAlbedo: P.cloudGroundAlbedo,
    },
    skyRadiance: (d) => skyRadiance(d, sunDir, sampleTrans, sampleMS, { sunIllum: P.sunIllum, altitude: P.altitude }),
  });
  console.log(`[normalsky] 云环境光 ambTop=${clouds._ambient.ambTop.map((v) => v.toFixed(3)).join(',')}`
    + ` ambBot=${clouds._ambient.ambBot.map((v) => v.toFixed(3)).join(',')}`);

  // node 无原生 JPEG 编码器 → 借 chromium canvas（本仓既有手法，同 bake-night-sky）
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('data:text/html,<canvas id=c></canvas>');

  for (let i = 0; i < NORMAL_SKY_FACES.length; i++) {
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
    const file = path.join(OUT_DIR, NORMAL_SKY_FACES[i]);
    fs.writeFileSync(file, Buffer.from(out, 'base64'));
    console.log(`  ✓ ${NORMAL_SKY_FACES[i]}  ${(fs.statSync(file).size / 1024).toFixed(0)}KB`
      + `  (${((Date.now() - tFace) / 1000).toFixed(1)}s)`);
  }
  await browser.close();

  fs.writeFileSync(OUT_JSON, JSON.stringify({
    size: SIZE,
    faces: NORMAL_SKY_FACES,
    source: 'ASHLAR atmosphere (22_sky.js transPass/msPass/skyPass) → 方向求值 → 立方图',
    fingerprint: normalSkyFingerprint(),
  }, null, 1));
  console.log('  ✓ normal-sky.json');
  console.log('[normalsky] 完成');
}

main().catch((e) => { console.error(e); process.exit(1); });