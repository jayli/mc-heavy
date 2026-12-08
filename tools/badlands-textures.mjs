// tools/badlands-textures.mjs — 恶地陶土 7 色贴图入库（Badlands clay bands，2026-12-08）
//
// **烘焙 = 数据格式转换，不产生新美术资源。**
// 输入是 PrismarineJS/minecraft-assets 抽取的**原版 Minecraft 方块贴图**
// （用户 2026-12-07 / 2026-12-08 指定从 `~/jaylli/mc/minecraft-assets-1` 补齐）。
// 本脚本只做一件事：**逐字节复制 16×16 的源图**到 `assets/textures/`，并写 meta + 指纹。
//
// 产物落 `assets/textures/`，之后必须 `npm run atlas` + `npm run icons`。
//
// ## 为什么需要这 7 张
//
// 原版恶地崖壁是**陶土条带**（`SurfaceBuilder` 的 192 项 `clay_bands` 色表），
// 而本仓此前零个陶土方块 —— 恶地高台的崖壁只能拿 `stone / cobblestone / stone_diorite`
// 顶替，贴图均值实测 126/125/189 **全中性灰**，与用户记忆里的「褐 / 黄 / 偏红褐」相去甚远。
//
// ## 来源与许可
//
// PrismarineJS/minecraft-assets（MC 本体资产抽取）。与角楼（cornerguard）同一来源链、
// 同一版本（1.20.2）。7 张源图在 1.20.2 与 1.21.4 之间 **sha256 逐位相同**（已核）。
//
// 用法：npm run badlandsterracotta           烘焙（复制 + 校验均值 + 写指纹）
//       npm run badlandsterracotta -- --census  只打印源图尺寸/均值，不写盘
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  BADLANDS_TEXTURES, BADLANDS_TEX_FROZEN, BADLANDS_TEX_META,
  BADLANDS_ASSETS_VERSION, badlandsSourcePath, badlandsOutputPath,
  badlandsTexturesFingerprint, fileSha256,
} from './badlands-textures-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');

/**
 * 不透明像素的 RGB 均值 + 不透明像素数（**与 `FROZEN` 同口径**）。
 * @returns {{mean: number[], opaque: number, size: [number, number]}}
 */
function measure(png) {
  let r = 0, g = 0, b = 0, opaque = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    if (png.data[i + 3] === 0) continue;
    opaque++;
    r += png.data[i]; g += png.data[i + 1]; b += png.data[i + 2];
  }
  if (opaque === 0) return { mean: [0, 0, 0], opaque: 0, size: [png.width, png.height] };
  return {
    mean: [r / opaque, g / opaque, b / opaque],
    opaque,
    size: [png.width, png.height],
  };
}

/**
 * 对照 `FROZEN` 校验：尺寸逐位、像素数逐位、均值 **1e-3/通道** 内。
 *
 * ☠️ **这是指纹的补充而不是重复**：指纹只覆盖源图字节与定义表，**不覆盖烘焙算法**
 *    （AGENTS.md 的已知盲区）。均值偏差能抓到「读错通道 / 算了透明像素 / 整条缩放」。
 */
function assertFrozen(name, m) {
  const want = BADLANDS_TEX_FROZEN[name];
  if (!want) throw new Error(`[恶地贴图] ${name} 不在 FROZEN 表里（漏登记）`);
  if (m.size[0] !== want.size[0] || m.size[1] !== want.size[1]) {
    throw new Error(`[恶地贴图] ${name} 尺寸 ${m.size.join('×')} ≠ 冻结 ${want.size.join('×')}`);
  }
  if (m.opaque !== want.opaque) {
    throw new Error(`[恶地贴图] ${name} 不透明像素 ${m.opaque} ≠ 冻结 ${want.opaque}`);
  }
  const dev = m.mean.map((v, i) => Math.abs(v - want.mean[i]));
  if (dev.some((d) => d > 1e-3)) {
    throw new Error(
      `[恶地贴图] ${name} 均值 ${m.mean.map((v) => v.toFixed(3)).join('/')}`
      + ` 偏离冻结 ${want.mean.map((v) => v.toFixed(3)).join('/')} > 1e-3/通道`,
    );
  }
}

const rows = [];
const textures = {};

for (const name of Object.keys(BADLANDS_TEXTURES)) {
  const src = badlandsSourcePath(name);
  if (!fs.existsSync(src)) {
    throw new Error(`[恶地贴图] 源图缺失：${src}（跑 --census 看路径）`);
  }
  const srcPng = PNG.sync.read(fs.readFileSync(src));
  const m = measure(srcPng);
  assertFrozen(name, m);
  rows.push(`${name.padEnd(22)} ${m.size.join('×').padEnd(8)} mean ${m.mean.map((v) => v.toFixed(1)).join('/')}`);
  textures[name] = {
    source: BADLANDS_TEXTURES[name].source,
    size: m.size,
    opaque: m.opaque,
    mean: m.mean.map((v) => Number(v.toFixed(4))),
    sourceSha256: fileSha256(src),
  };
  if (CENSUS) continue;
  // 逐字节复制（源已是 16×16 单帧，无需任何重采样 —— 重采样会引入色阶漂移）
  const dst = badlandsOutputPath(name);
  const buf = fs.readFileSync(src);
  const srcPngCheck = PNG.sync.read(buf);
  if (srcPngCheck.width !== 16 || srcPngCheck.height !== 16) {
    throw new Error(`[恶地贴图] ${name} 源图 ${srcPngCheck.width}×${srcPngCheck.height} ≠ 16×16`);
  }
  fs.writeFileSync(dst, buf);
  textures[name].bytes = buf.length;
}

if (CENSUS) {
  console.log('[恶地贴图] --census（不写盘）');
  for (const r of rows) console.log(`  ${r}`);
  process.exit(0);
}

const fp = badlandsTexturesFingerprint();
fs.writeFileSync(BADLANDS_TEX_META, `${JSON.stringify({
  version: 1,
  assetsVersion: BADLANDS_ASSETS_VERSION,
  origin: fp.origin,
  textures,
  fingerprints: {
    input: fp.input,
    sourceSha256: fp.sourceSha256,
    paramsSha256: fp.paramsSha256,
  },
}, null, 2)}\n`);

console.log(`[恶地贴图] ${rows.length} 张入库 → assets/textures/`);
for (const r of rows) console.log(`  ${r}`);
console.log(`  指纹 ${fp.input}`);
console.log('  下一步：npm run atlas && npm run icons');