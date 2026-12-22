// tools/nuke-textures.mjs — 核弹方块 2 张贴图入库（2026-12-22）
//
// **烘焙 = 数据格式转换，不产生新美术资源。**
// 输入是 `tools/nuke-textures-fingerprint.mjs` 里的**程序化像素表**（用户要求「方块你来设计
// 样式并烘焙，不要异形方块，你主要设计贴图」；仓库没有对应上游素材，不是转换原版贴图）。
//
// 产物：
//   assets/textures/nuke_side.png            钢壳 + 黄黑警示带 + 辐射三叶标志（四侧 + 底面）
//   assets/textures/nuke_top.png             钢灰法兰 + 4 颗铆钉 + 红色引信盖（仅 +Y 面）
//   assets/textures/nuke_textures.meta.json  指纹 + 每项尺寸/均值/不透明像素数
//
// 之后必须 `npm run atlas` + `npm run icons`。
//
// ## 确定性
//
// 无随机、无时间戳、无外部文件 —— 同一份像素表跑两次产物**逐字节相同**（红线 2 的同一口径）。
//
// 用法：node tools/nuke-textures.mjs           烘焙（写 2 张 PNG + meta）
//       node tools/nuke-textures.mjs --census  只打印尺寸/均值，不写盘
import fs from 'node:fs';
import { PNG } from 'pngjs';
import {
  NUKE_PALETTE, NUKE_PIXEL_ROWS, NUKE_TEXTURES, NUKE_TEX_FROZEN, NUKE_TEX_META,
  NUKE_ASSETS_VERSION, nukeOutputPath, nukeTexturesFingerprint, fileSha256,
} from './nuke-textures-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');

function writePng(png, file) {
  fs.writeFileSync(file, PNG.sync.write(png));
}

/** 不透明像素的 RGB 均值 + 不透明像素数（与 `NUKE_TEX_FROZEN` 同口径） */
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
 * 像素表 → PNG。alpha 恒 255（两张都是全不透明贴图）。
 * @param {readonly string[]} rows 16 行 × 16 列
 */
function buildPng(rows) {
  if (rows.length !== 16) throw new Error(`像素表必须 16 行，实得 ${rows.length}`);
  const png = new PNG({ width: 16, height: 16 });
  for (let y = 0; y < 16; y++) {
    const row = rows[y];
    if (row.length !== 16) throw new Error(`第 ${y} 行必须 16 列，实得 ${row.length}`);
    for (let x = 0; x < 16; x++) {
      const ch = row[x];
      const c = NUKE_PALETTE[ch];
      if (!c) throw new Error(`第 ${y} 行第 ${x} 列出现未登记的调色板字符 "${ch}"`);
      const o = (y * 16 + x) * 4;
      png.data[o] = c[0];
      png.data[o + 1] = c[1];
      png.data[o + 2] = c[2];
      png.data[o + 3] = 255;
    }
  }
  return png;
}

/** 写盘前校验冻结值（占位时跳过，回填后必过） */
function assertFrozen(name, m) {
  const want = NUKE_TEX_FROZEN[name];
  if (!want) return;
  if (m.size[0] !== want.size[0] || m.size[1] !== want.size[1]) {
    throw new Error(`${name}: 尺寸 ${m.size.join('×')} ≠ 冻结 ${want.size.join('×')}`);
  }
  if (m.opaque !== want.opaque) {
    throw new Error(`${name}: 不透明像素 ${m.opaque} ≠ 冻结 ${want.opaque}`);
  }
  const dev = m.mean.map((v, i) => Math.abs(v - want.mean[i]));
  if (dev.some((d) => d > 1e-2)) {
    throw new Error(`${name}: 均值 ${m.mean.map((v) => v.toFixed(4)).join('/')}`
      + ` 偏离冻结 ${want.mean.map((v) => v.toFixed(4)).join('/')} > 1e-2/通道`);
  }
}

const built = {};
for (const name of Object.keys(NUKE_TEXTURES)) {
  const rows = NUKE_PIXEL_ROWS[name];
  if (!rows) throw new Error(`NUKE_PIXEL_ROWS 缺 ${name}`);
  built[name] = buildPng(rows);
}

const rows = [];
const textures = {};
for (const [name, png] of Object.entries(built)) {
  const m = measure(png);
  rows.push(`${name.padEnd(12)} ${m.size.join('×').padEnd(8)} mean ${m.mean.map((v) => v.toFixed(4)).join('/')} opaque ${m.opaque}`);
  textures[name] = {
    source: NUKE_TEXTURES[name].source,
    size: m.size,
    opaque: m.opaque,
    mean: m.mean.map((v) => Number(v.toFixed(4))),
  };
}

if (CENSUS) {
  console.log('[核弹贴图] --census（不写盘）');
  for (const r of rows) console.log(`  ${r}`);
  process.exit(0);
}

for (const [name, png] of Object.entries(built)) assertFrozen(name, measure(png));

for (const [name, png] of Object.entries(built)) {
  writePng(png, nukeOutputPath(name));
  textures[name].bytes = fs.statSync(nukeOutputPath(name)).size;
  textures[name].sha256 = fileSha256(nukeOutputPath(name));
}

const fp = nukeTexturesFingerprint();
fs.writeFileSync(NUKE_TEX_META, `${JSON.stringify({
  version: 1,
  assetsVersion: NUKE_ASSETS_VERSION,
  textures,
  fingerprints: {
    input: fp.input,
    paramsSha256: fp.paramsSha256,
  },
}, null, 2)}\n`);

console.log(`[核弹贴图] ${rows.length} 张入库 → assets/textures/`);
for (const r of rows) console.log(`  ${r}`);
console.log(`  指纹 ${fp.input}`);
console.log('  下一步：npm run atlas && npm run icons');
