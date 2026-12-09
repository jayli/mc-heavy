// src/tests/test-pickaxe-geometry.js — 镐子像素挤出几何（2026-12-09，three-free 纯函数）
// 读**真实** PNG（不是桩件想象），判据见设计稿 §5.1。
// ⚠️ **浏览器档**：PNG 像素要 createImageBitmap + canvas（Node 垫片刻意不提供），
// 手法照 test-ignis-bake.js。不进 tools/test-tiers.mjs 的 UNIT_NODE_SAFE。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { extrudeItemPixels } from '../render/pickaxe-geometry.js';

/** 真实 PNG 的 RGBA（照 test-ignis-bake.js:276-282 的口径） */
let _src = null;
async function loadRgba() {
  if (_src) return _src;
  const blob = await (await fetch(new URL('../../assets/models/weapons/pickaxe/pickaxe.png', import.meta.url))).blob();
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = bmp.width; cv.height = bmp.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  _src = { width: bmp.width, height: bmp.height, data: img.data };
  return _src;
}

test('pickaxe-geo: 真实 PNG 16×16，不透明像素 68，bbox x[2,14] y[2,14]', async () => {
  const g = extrudeItemPixels(await loadRgba());
  assertEqual(g.opaquePixels, 68, '源素材实测 68 个不透明像素');
  assertEqual(g.bbox.min[0], 2, 'bbox x 下界');
  assertEqual(g.bbox.max[0], 15, 'bbox x 上界 = 14+1（像素格右边界）');
  assertEqual(g.bbox.min[1], 2, 'bbox y 下界');
  assertEqual(g.bbox.max[1], 15, 'bbox y 上界 = 14+1');
});

test('pickaxe-geo: 厚度跨度 = thickness（缺省 1）', async () => {
  const src = await loadRgba();
  const g = extrudeItemPixels(src);
  assertEqual(g.bbox.max[2] - g.bbox.min[2], 1, '缺省厚度 1 像素');
  const g2 = extrudeItemPixels(src, { thickness: 2 });
  assertEqual(g2.bbox.max[2] - g2.bbox.min[2], 2, '显式厚度');
});

test('pickaxe-geo: quadCount = 2×68 + 边界侧面数（只生成可见面）', async () => {
  const src = await loadRgba();
  const g = extrudeItemPixels(src);
  // 独立算一遍边界侧面数（不共用被测代码的逻辑）
  const isOpaque = (x, y) => x >= 0 && y >= 0 && x < src.width && y < src.height
    && src.data[((src.width * y + x) << 2) + 3] > 127;
  let sides = 0;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      if (!isOpaque(x, y)) continue;
      if (!isOpaque(x - 1, y)) sides++;
      if (!isOpaque(x + 1, y)) sides++;
      if (!isOpaque(x, y - 1)) sides++;
      if (!isOpaque(x, y + 1)) sides++;
    }
  }
  assertEqual(g.quadCount, 2 * 68 + sides, '正反两面 + 未被邻居挡住的侧面');
});

test('pickaxe-geo: 每个三角形的法线朝外（绕序判据 —— 手写绕序实测 4/6 面朝内）', async () => {
  const src = await loadRgba();
  const g = extrudeItemPixels(src);
  const { position: p, index } = g;
  const W = src.width, H = src.height;
  // 独立读源图的不透明性（不共用被测代码）
  const isOpaque = (x, y) => x >= 0 && y >= 0 && x < W && y < H
    && src.data[((W * y + x) << 2) + 3] > 127;
  let inward = 0;
  for (let q = 0; q < index.length; q += 6) {
    const a = index[q] * 3, b = index[q + 1] * 3, d = index[q + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    // 正/背面：法线的 z 分量必须与面的 z 位置同号
    if (Math.abs(nz) > 0.5) {
      if (nz * (p[a + 2] > 0 ? 1 : -1) <= 0) inward++;
      continue;
    }
    // 侧面：法线指向的那一格**必须是透明的**（那个面就是从这个方向被看见的）。
    //
    // ☠️ **参考方向不得由被测对象推出来**：用「bbox 中心」或「法线反推格心」时，
    // 翻转绕序会让参考点跟着翻 ⇒ 判据自我抵消（实测：bbox 参考下假红 68，
    // 格心参考下注入翻转后**假绿**）。这里的外侧格位置由**面的几何边界 k** 决定
    // （侧面恒贴在像素格边界上，面心在该轴上是整数），只有符号取自法线。
    const fx = (p[a] + p[b] + p[d]) / 3, fy = (p[a + 1] + p[b + 1] + p[d + 1]) / 3;
    const axisIsX = Math.abs(nx) > 0.5;
    const k = Math.round(axisIsX ? fx : fy);          // 面所在的格边界
    const other = Math.floor(axisIsX ? fy : fx);      // 另一轴上的格坐标
    const s = Math.sign(axisIsX ? nx : ny);
    const outer = s > 0 ? k : k - 1;                  // 外侧格（+ 方向 = 格 k）
    const outerOpaque = axisIsX ? isOpaque(outer, other) : isOpaque(other, outer);
    if (outerOpaque) inward++;
  }
  assertEqual(inward, 0, '不得有朝内的三角形（法线指向的那一格必须透明）');
});

test('pickaxe-geo: UV 全部落在 [0,1]（v 轴已翻）', async () => {
  const g = extrudeItemPixels(await loadRgba());
  for (let i = 0; i < g.uv.length; i++) {
    assertTrue(g.uv[i] >= 0 && g.uv[i] <= 1, `uv[${i}] = ${g.uv[i]} 越界`);
  }
});

test('pickaxe-geo: 第一个不透明像素的正面 UV 逐值钉住（v 轴必须翻）', async () => {
  // ☠️ **上面那条「全部落在 [0,1]」对 v 轴颠倒无判别力**（负向验证实测：漏翻后仍全绿）——
  // 翻转后 v 仍在 [0,1] 内，只是上下颠倒（贴图镜像）。本条钉**具体值**。
  // 第一个不透明像素实测 = 图像 (6, 2) ⇒ 期望正面 UV：
  //   u0 = 6/16 = 0.375 / u1 = 7/16 = 0.4375 / vBot = 1 − 3/16 = 0.8125 / vTop = 1 − 2/16 = 0.875
  const src = await loadRgba();
  const g = extrudeItemPixels(src);
  // 第一个 quad = 第一个不透明像素的正面（实现按行优先遍历，首个 quad 就是它）
  const uvs = g.uv.slice(0, 8);
  assertEqual(uvs[0], 0.375, 'u0 = 6/16');
  assertEqual(uvs[2], 0.4375, 'u1 = 7/16');
  assertEqual(uvs[1], 0.8125, 'vBot = 1 − (y+1)/H（v 轴已翻）');
  assertEqual(uvs[5], 0.875, 'vTop = 1 − y/H（v 轴已翻）');
  // 漏翻 v 轴时 vBot 会是 3/16 = 0.1875、vTop = 2/16 = 0.125 ⇒ 上面两条会红
});

test('pickaxe-geo: 顶点属性长度自洽（position/normal/uv 三者同长，index 3 的倍数）', async () => {
  const g = extrudeItemPixels(await loadRgba());
  assertEqual(g.position.length, g.normal.length, 'position 与 normal 同长');
  assertEqual(g.position.length / 3 * 2, g.uv.length, 'uv 分量数 = 顶点数 × 2');
  assertEqual(g.index.length % 3, 0, 'index 必须是 3 的倍数');
  assertEqual(g.index.length / 6, g.quadCount, '每 quad 2 个三角形 6 个索引');
});
