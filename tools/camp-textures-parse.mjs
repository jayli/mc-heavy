// tools/camp-textures-parse.mjs — 沙漠兵营贴图烘焙的**纯函数**（零 node: 依赖）
//
// ⚠️ **本文件必须零 `node:` 依赖**：浏览器单测 `src/tests/test-camp-textures.js` 直接 import 它。
// `tools/camp-textures-fingerprint.mjs` 依赖 node:fs/node:crypto，从本文件 re-export 供 node 侧
// 一站式 import；**`src/**` 与浏览器单测绝不能 import 那个指纹模块**（解析失败 → 模块不加载
// → Worker 起不来 → 白屏，而 check:arch 抓不到这类运行时失败）。
// 与 `stone-bricks-parse.mjs` / `stone-bricks-fingerprint.mjs` 同一分工。
//
// 两个函数各自钉住的静默失效：
//   · frameAt：动画条（campfire_log_lit 16×64 / campfire_fire 16×128）若整张当 16×16 用，
//     build-atlas 会按 LARGE_TILE=128 把它降成 128×128 的巨型 tile ⇒ 画面上营火是一条竖直彩带，
//     而「产物存在」「均值接近」这类判据全绿。
//   · meanRgb：把透明像素算进均值会让 pumpkin_stem（35/256 不透明）这类图的标定值失真，
//     且换素材后拓不到 ⇒ 口径固定 alpha ≥ 8（与 stone-bricks 的 meanRgb 一致）。

/**
 * 从动画条切出第 `frame` 帧。
 *
 * 非动画条（`img.height === size`）时 `frame` 必须为 0 —— 传别的值说明调用方把
 * 静态图当成了动画条，那是参数错而不是「宽容处理」的场景。
 *
 * @param {{width:number, height:number, data:Uint8ClampedArray|Uint8Array}} img
 * @param {number} frame 帧号（0 起）
 * @param {number} size tile 边长（本仓固定 16）
 * @returns {{width:number, height:number, data:Uint8ClampedArray}}
 */
export function frameAt(img, frame, size) {
  if (img.width !== size) {
    throw new Error(`frameAt: 源宽 ${img.width} ≠ tile 边长 ${size}`);
  }
  if (img.height % size !== 0) {
    throw new Error(`frameAt: 源高 ${img.height} 不是 ${size} 的整数倍（不是合法动画条）`);
  }
  const frames = img.height / size;
  if (!Number.isInteger(frame) || frame < 0 || frame >= frames) {
    throw new Error(`frameAt: 帧号 ${frame} 越界（共 ${frames} 帧）`);
  }
  if (frames === 1 && frame !== 0) {
    throw new Error(`frameAt: 非动画条（单帧）不得取 frame=${frame}`);
  }
  const cells = size * size;
  const data = new Uint8ClampedArray(cells * 4);
  const start = frame * cells * 4;
  for (let i = 0; i < cells * 4; i++) data[i] = img.data[start + i];
  return { width: size, height: size, data };
}

/**
 * 不透明像素（alpha ≥ 8）的逐通道均值。
 *
 * 口径与 `stone-bricks-parse.mjs` 的 `meanRgb` 一致（alpha≥8 而非 alpha>0：
 * 极淡的边缘像素是抗锯齿残留，计进去会让标定值随导出工具漂移）。
 *
 * @param {{width:number, height:number, data:Uint8ClampedArray|Uint8Array}} img
 * @returns {[number, number, number]}
 */
export function meanRgb(img) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 8) continue;
    r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
  }
  if (n === 0) throw new Error('meanRgb: 没有任何 alpha≥8 的像素（全透明图无法标定均值）');
  return [r / n, g / n, b / n];
}