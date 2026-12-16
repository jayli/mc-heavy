// tools/bake-palace-textures.mjs — 宫殿缺失方块贴图入库
//
// **烘焙 = 数据格式转换，不产生新美术资源。**
// 输入是 PrismarineJS/minecraft-assets 抽取的原版 Minecraft 方块贴图
// （用户 2026-12-16 指定从 `~/jaylli/mc/minecraft-assets-1` 补齐，版本 1.21.1）。
// 本脚本把 16×16 源图逐字节复制到 `assets/textures/`；动画条（lantern 16×48 /
// kelp、kelp_plant 16×320 / seagrass 16×288）取第 0 帧（照 sea_lantern 先例）。
// 并写 meta + 指纹。
//
// 产物落 `assets/textures/`，之后必须 `npm run atlas` + `npm run icons`。
//
// 用法：npm run palacetextures           烘焙（复制 + 校验均值 + 写指纹）
//       npm run palacetextures -- --census  只打印源图尺寸/均值，不写盘
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  PALACE_TEXTURES, PALACE_TEX_FROZEN, PALACE_TEX_META,
  PALACE_ASSETS_VERSION, PALACE_TEX_OUTPUT_DIR, palaceSourcePath, palaceOutputPath,
  palaceTexturesFingerprint, fileSha256,
} from './palace-textures-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');

/** 源图第 0 帧的均值（只算不透明像素） */
function firstFrameMean(png) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < 16 && y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) << 2;
      if (png.data[i + 3] === 0) continue;
      n++; r += png.data[i]; g += png.data[i + 1]; b += png.data[i + 2];
    }
  }
  if (n === 0) return { mean: [0, 0, 0], opaque: 0 };
  return { mean: [r / n, g / n, b / n], opaque: n };
}

function assertFrozen(name, m, width, height) {
  const want = PALACE_TEX_FROZEN[name];
  if (!want) throw new Error(`[宫殿贴图] ${name} 不在 FROZEN 表里（漏登记）`);
  if (width !== want.size[0] || height !== want.size[1]) {
    throw new Error(`[宫殿贴图] ${name} 源图尺寸 ${width}×${height} ≠ 冻结 ${want.size.join('×')}`);
  }
  if (m.opaque !== want.opaque) {
    throw new Error(`[宫殿贴图] ${name} 第 0 帧不透明像素 ${m.opaque} ≠ 冻结 ${want.opaque}`);
  }
  const dev = m.mean.map((v, i) => Math.abs(v - want.mean[i]));
  if (dev.some((d) => d > 1e-2)) {
    throw new Error(
      `[宫殿贴图] ${name} 第 0 帧均值 ${m.mean.map((v) => v.toFixed(4)).join('/')}`
      + ` 偏离冻结 ${want.mean.map((v) => v.toFixed(4)).join('/')} > 1e-2/通道`,
    );
  }
}

if (!CENSUS) fs.mkdirSync(PALACE_TEX_OUTPUT_DIR, { recursive: true });

const rows = [];
const textures = {};

for (const name of Object.keys(PALACE_TEXTURES)) {
  const src = palaceSourcePath(name);
  if (!fs.existsSync(src)) {
    throw new Error(`[宫殿贴图] 源图缺失：${src}（跑 --census 看路径）`);
  }
  const png = PNG.sync.read(fs.readFileSync(src));
  const frames = png.height / 16;
  const m = firstFrameMean(png);
  assertFrozen(name, m, png.width, png.height);
  rows.push(`${name.padEnd(34)} ${png.width}×${png.height}(${frames}帧) mean ${m.mean.map((v) => v.toFixed(1)).join('/')} opaque ${m.opaque}`);
  textures[name] = {
    source: PALACE_TEXTURES[name].source,
    sourceSize: [png.width, png.height],
    frames,
    size: [16, 16],
    opaque: m.opaque,
    mean: m.mean.map((v) => Number(v.toFixed(4))),
    sourceSha256: fileSha256(src),
  };
  if (CENSUS) continue;
  const dst = palaceOutputPath(name);
  if (frames > 1) {
    // 动画条取第 0 帧（16 行切）
    const out = new PNG({ width: 16, height: 16 });
    PNG.bitblt(png, out, 0, 0, 16, 16, 0, 0);
    fs.writeFileSync(dst, PNG.sync.write(out));
  } else {
    fs.writeFileSync(dst, fs.readFileSync(src));
  }
}

console.log(rows.join('\n'));
if (CENSUS) {
  console.log('\n（--census：未写盘）');
} else {
  const fp = palaceTexturesFingerprint();
  const meta = {
    version: 1,
    assetsVersion: PALACE_ASSETS_VERSION,
    origin: 'PrismarineJS/minecraft-assets（MC 本体资产抽取）',
    textures,
    fingerprints: fp,
  };
  fs.writeFileSync(PALACE_TEX_META, `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`\n✓ ${Object.keys(PALACE_TEXTURES).length} 张贴图入库 → assets/textures/（指纹 ${fp.input}）`);
  console.log('  之后必须：npm run atlas && npm run icons');
}
