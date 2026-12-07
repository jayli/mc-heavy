// tools/bake-night-sky.mjs — 烘焙夜空立方图（逐方向程序化求值，确定性，无随机）
//
// 产物：assets/sky/night/{posx,negx,posy,negy,posz,negz}.jpg + night-sky.json（指纹）
// 输入：**参考页 `~/jaylli/hanhan/fireworks.html` 的 `PAPER_FRAG` 着色器**（纯数值公式）
//       + tools/night-sky-fingerprint.mjs 的参数与调色板
//       + tools/night-sky-shade.mjs 的求值核心（纯函数，本脚本只负责「按面求值 + 编码 + 写盘」）
//
// ## 烘焙 = 数据格式转换，不产生新美术资源
//
// 参考页的夜空是**屏幕空间的 2D 湿画法**着色器（`PAPER_FRAG`），全部在 GPU 上算，
// **没有任何贴图文件可搬**。本脚本把那套公式改写成**方向空间**的 3D 求值，
// 按立方图方向算出后写成与既有四套同规格的六张 JPEG。运行时不引入任何算法：
// 天空盒照旧只按这六张图加载（`src/render/{sky,sky-config,daynight}.js` 零改动）。
//
// ## 无缝是怎么保证的
//
// 与本脚本的旧版（v1.60，六张 mc-lite `skyBox1` 源图在方向空间加权重采样）不同：
// **每个像素直接由方向求值**（`shadeDir(dir)` 是方向的连续函数）
// ⇒ 同一条射线在相邻面算出的是同一个值 ⇒ 接缝**数学上为零**，不需要羽化或加权混合。
// ⚠️ 但 uv 必须用 `x/(SIZE-1)`（面的完整边缘）而不是硬件采样的 `(x+0.5)/SIZE`，
// 否则边界两侧各偏半像素 → 方向不同 → 出现接缝（同 bake-normal-sky 的教训）。
//
// 用法：node tools/bake-night-sky.mjs
// 输出 JSON 里的指纹供 `npm run check:data` 的 [夜空] 环节比对。
//
// ⚠️ 本脚本**只写** assets/sky/night/ 下的 7 个文件，不删除任何东西。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import {
  NIGHT_SKY_FACES, NIGHT_SKY_SIZE, NIGHT_SKY_PARAMS, nightSkyFingerprint,
  NIGHT_SKY_FINGERPRINT_JSON,
} from './night-sky-fingerprint.mjs';
import { buildStars, faceDir, shadeDir } from './night-sky-shade.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', 'assets', 'sky', 'night');
const OUT_JSON = path.join(__dirname, '..', NIGHT_SKY_FINGERPRINT_JSON);
const SIZE = NIGHT_SKY_SIZE;
const P = NIGHT_SKY_PARAMS;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function buildFace(faceIdx, st) {
  const png = new PNG({ width: SIZE, height: SIZE });
  const denom = SIZE - 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const rgb = shadeDir(faceDir(faceIdx, x / denom, y / denom), st);
      const o = ((y * SIZE) + x) << 2;
      for (let c = 0; c < 3; c++) png.data[o + c] = Math.round(clamp(rgb[c], 0, 1) * 255);
      png.data[o + 3] = 255;
    }
  }
  return png;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const st = buildStars();
  console.log(`[nightsky] 星点 ${st.n} 颗（平均 ${P.starDensityPerSqDeg}/平方度；候选 ${st.nCand} × 实测接受率 ${st.meanAccept.toFixed(3)}，fbm 疏密调制）`);

  // node 无原生 JPEG 编码器 → 借 chromium canvas（本仓既有手法，同 bake-normal-sky）
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('data:text/html,<canvas id=c></canvas>');

  for (let i = 0; i < NIGHT_SKY_FACES.length; i++) {
    const tFace = Date.now();
    const png = buildFace(i, st);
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
    const file = path.join(OUT_DIR, NIGHT_SKY_FACES[i]);
    fs.writeFileSync(file, Buffer.from(out, 'base64'));
    console.log(`  ✓ ${NIGHT_SKY_FACES[i]}  ${(fs.statSync(file).size / 1024).toFixed(0)}KB`
      + `  (${((Date.now() - tFace) / 1000).toFixed(1)}s)`);
  }
  await browser.close();

  fs.writeFileSync(OUT_JSON, JSON.stringify({
    size: SIZE,
    faces: NIGHT_SKY_FACES,
    source: 'fireworks.html PAPER_FRAG（湿画法夜空）→ 方向空间 3D 求值 → 立方图',
    fingerprint: nightSkyFingerprint(),
  }, null, 1));
  console.log('  ✓ night-sky.json');
  console.log('[nightsky] 完成');
}

main().catch((e) => { console.error(e); process.exit(1); });
