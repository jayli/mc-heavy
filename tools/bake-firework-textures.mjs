// tools/bake-firework-textures.mjs — firework_block 贴图烘焙（一次性产物生成）
//
// 用法：node tools/bake-firework-textures.mjs
// 产物：assets/textures/firework_block_side.png（直接转码 16×16 源图）
//       assets/textures/firework_block_top.png （从 300×300 等距图**逆投影**顶面菱形）
//
// ## 为什么要逆投影
// 用户给的顶/底源图 `Underwater_TNT_BE1.webp` 是 300×300 的**等距渲染图**（整块立体图），
// 顶面在其中是一个斜菱形，不是平面贴图。直接裁会得到平行四边形，贴到方块顶面会歪。
// 故按菱形四角做**逆仿射投影** → 16×16 平面 tile，再做面积平均（box filter）而不是最近邻，
// 因为源菱形每边约 134px、目标 16px（≈8.4:1 降采样），最近邻会丢掉整条深色网格线。
//
// ## 菱形四角是**实测**的，不是目测
// 沿每列扫 alpha 找顶轮廓，得 apex=(148,2) / left=(16,68) / right=(283,68)；
// 上下轮廓严格对称（y 68-2=66 与 134-68=66）⇒ 底角 = (148,134)。
// 这四角是**平行四边形**（等距投影下正方形顶面恒为菱形），故逆变换是纯仿射，无透视项。
//
// ⚠️ 本脚本是**离线产物生成器**，不进运行时。产物由 `npm run atlas` 入世界图集、
// `npm run icons` 入背包图标；`check:data` 用指纹守住过期。

import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'assets', 'textures');

/** 用户指定的两个源图（绝对路径，脚本外可改）。 */
const SRC_SIDE = '/Users/bachi/ttt/bug/BlockSprite_underwater-tnt.webp';
const SRC_ISO = '/Users/bachi/ttt/bug/Underwater_TNT_BE1.webp';

const OUT_SIDE = path.join(OUT_DIR, 'firework_block_side.png');
const OUT_TOP = path.join(OUT_DIR, 'firework_block_top.png');

const TILE = 16;

/**
 * 顶面菱形四角（源图像素坐标，**实测**，见文件头）。
 * 顺序：上(apex) → 右 → 下 → 左。
 */
const RHOMBUS = Object.freeze({
  apex: [148, 2],
  right: [283, 68],
  bottom: [148, 134],
  left: [16, 68],
});

/** webp → png（sips 是 macOS 自带；仓库无 webp 解码依赖）。 */
function toPng(src, dst) {
  execFileSync('/usr/bin/sips', ['-s', 'format', 'png', src, '--out', dst], { stdio: 'pipe' });
  return PNG.sync.read(fs.readFileSync(dst));
}

function writePng(png, file) {
  fs.writeFileSync(file, PNG.sync.write(png));
}

// ---------------------------------------------------------------- 侧面：直接转码

/**
 * 侧面源图本来就是 16×16 全不透明平面 tile（实测 256/256 opaque）⇒ 零重采样，直接落盘。
 * ⚠️ 若将来源图尺寸变了，本函数会抛错而不是静默缩放 —— 静默缩放会让人以为「贴图就是这样的」。
 */
function bakeSide() {
  const src = toPng(SRC_SIDE, path.join(OUT_DIR, '.tmp-fw-side.png'));
  fs.rmSync(path.join(OUT_DIR, '.tmp-fw-side.png'), { force: true });
  if (src.width !== TILE || src.height !== TILE) {
    throw new Error(`侧面源图尺寸 ${src.width}×${src.height} 不是 ${TILE}×${TILE}，需人工确认是否缩放`);
  }
  writePng(src, OUT_SIDE);
  return { w: src.width, h: src.height };
}

// ---------------------------------------------------------------- 顶面：逆投影

/**
 * 菱形内一点 = apex + u·(right−apex) + v·(left−apex)，u/v ∈ [0,1]。
 * 这是**逆投影**：目标 tile 的 (u,v) → 源图菱形内的像素位置。
 */
function rhombusPoint(u, v) {
  const [ax, ay] = RHOMBUS.apex;
  const [rx, ry] = RHOMBUS.right;
  const [lx, ly] = RHOMBUS.left;
  return [
    ax + u * (rx - ax) + v * (lx - ax),
    ay + u * (ry - ay) + v * (ly - ay),
  ];
}

/**
 * 顶面 → 16×16。
 *
 * 每个目标像素在源菱形里占一个**平行四边形小格**（u/v 方向各 1/16）。
 * 用 SS×SS 超采样做面积平均：源图每边 134px / 16 ≈ 8.4px，故 SS=8 让每个目标像素采 64 个点，
 * 覆盖该小格约 8.4×8.4 的范围（近似 box filter）。
 *
 * ⚠️ **alpha 不参与平均**：源图背景透明，但菱形四角贴在不透明边界上，边缘采样会混入
 * alpha=0 的背景色（黑）⇒ 顶面四边发黑。平均时只累加 alpha>8 的样本，
 * 目标 tile 整张**不透明**（与仓库其它方块 tile 同口径）。
 */
function bakeTop() {
  const src = toPng(SRC_ISO, path.join(OUT_DIR, '.tmp-fw-iso.png'));
  fs.rmSync(path.join(OUT_DIR, '.tmp-fw-iso.png'), { force: true });
  const { width: W, height: H, data } = src;

  const SS = 8;
  const out = new PNG({ width: TILE, height: TILE });

  for (let ty = 0; ty < TILE; ty++) {
    for (let tx = 0; tx < TILE; tx++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          // 目标像素中心对应的 (u,v)，落在该像素自己的小格内
          const u = (tx + (sx + 0.5) / SS) / TILE;
          const v = (ty + (sy + 0.5) / SS) / TILE;
          const [px, py] = rhombusPoint(u, v);
          const ix = Math.min(W - 1, Math.max(0, Math.floor(px)));
          const iy = Math.min(H - 1, Math.max(0, Math.floor(py)));
          const i = (iy * W + ix) << 2;
          if (data[i + 3] <= 8) continue;   // 背景透明样本不计入（见上方 ⚠️）
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
      }
      const o = (ty * TILE + tx) << 2;
      if (n === 0) {
        // 菱形外（理论上不可达：u/v ∈ [0,1] 恒在菱形内）→ 记为洋红以便肉眼发现
        out.data[o] = 255; out.data[o + 1] = 0; out.data[o + 2] = 255; out.data[o + 3] = 255;
      } else {
        out.data[o] = Math.round(r / n);
        out.data[o + 1] = Math.round(g / n);
        out.data[o + 2] = Math.round(b / n);
        out.data[o + 3] = 255;   // 目标 tile 恒不透明（仓库其它方块 tile 同口径）
      }
    }
  }
  writePng(out, OUT_TOP);
  return { w: TILE, h: TILE };
}

// ---------------------------------------------------------------- main

const side = bakeSide();
console.log(`[firework] side → ${path.relative(ROOT, OUT_SIDE)} (${side.w}×${side.h})`);
const top = bakeTop();
console.log(`[firework] top  → ${path.relative(ROOT, OUT_TOP)} (${top.w}×${top.h})`);
