// tools/end-city-textures.mjs — 末地城缺失方块贴图入库
//
// **烘焙 = 数据格式转换，不产生新美术资源。**
// 输入是 PrismarineJS/minecraft-assets 抽取的原版 Minecraft 方块贴图
// （用户 2026-12-16 指定从 `~/jaylli/mc/minecraft-assets-1` 补齐）。
// 本脚本逐字节复制 16×16 源图到 `assets/textures/`，并写 meta + 指纹。
//
// 产物落 `assets/textures/`，之后必须 `npm run atlas` + `npm run icons`。
//
// 用法：npm run endcitytextures           烘焙（复制 + 校验均值 + 写指纹）
//       npm run endcitytextures -- --census  只打印源图尺寸/均值，不写盘
import fs from 'node:fs';
import { PNG } from 'pngjs';
import {
  END_CITY_TEXTURES, END_CITY_TEX_FROZEN, END_CITY_TEX_META,
  END_CITY_ASSETS_VERSION, endCitySourcePath, endCityOutputPath,
  endCityTexturesFingerprint, fileSha256,
} from './end-city-textures-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');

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

function assertFrozen(name, m) {
  const want = END_CITY_TEX_FROZEN[name];
  if (!want) throw new Error(`[末地城贴图] ${name} 不在 FROZEN 表里（漏登记）`);
  if (m.size[0] !== want.size[0] || m.size[1] !== want.size[1]) {
    throw new Error(`[末地城贴图] ${name} 尺寸 ${m.size.join('×')} ≠ 冻结 ${want.size.join('×')}`);
  }
  if (m.opaque !== want.opaque) {
    throw new Error(`[末地城贴图] ${name} 不透明像素 ${m.opaque} ≠ 冻结 ${want.opaque}`);
  }
  const dev = m.mean.map((v, i) => Math.abs(v - want.mean[i]));
  if (dev.some((d) => d > 1e-3)) {
    throw new Error(
      `[末地城贴图] ${name} 均值 ${m.mean.map((v) => v.toFixed(3)).join('/')}`
      + ` 偏离冻结 ${want.mean.map((v) => v.toFixed(3)).join('/')} > 1e-3/通道`,
    );
  }
}

const rows = [];
const textures = {};

for (const name of Object.keys(END_CITY_TEXTURES)) {
  const src = endCitySourcePath(name);
  if (!fs.existsSync(src)) {
    throw new Error(`[末地城贴图] 源图缺失：${src}（跑 --census 看路径）`);
  }
  const srcPng = PNG.sync.read(fs.readFileSync(src));
  const m = measure(srcPng);
  assertFrozen(name, m);
  rows.push(`${name.padEnd(24)} ${m.size.join('×').padEnd(8)} mean ${m.mean.map((v) => v.toFixed(1)).join('/')}`);
  textures[name] = {
    source: END_CITY_TEXTURES[name].source,
    size: m.size,
    opaque: m.opaque,
    mean: m.mean.map((v) => Number(v.toFixed(4))),
    sourceSha256: fileSha256(src),
  };
  if (CENSUS) continue;
  const dst = endCityOutputPath(name);
  const buf = fs.readFileSync(src);
  const dstPng = PNG.sync.read(buf);
  const dm = measure(dstPng);
  assertFrozen(name, dm);
  fs.writeFileSync(dst, buf);
}

console.log(rows.join('\n'));
if (CENSUS) {
  console.log('\n（--census：未写盘）');
} else {
  const fp = endCityTexturesFingerprint();
  const meta = {
    version: 1,
    assetsVersion: END_CITY_ASSETS_VERSION,
    origin: 'PrismarineJS/minecraft-assets（MC 本体资产抽取）',
    textures,
    fingerprints: fp,
  };
  fs.writeFileSync(END_CITY_TEX_META, `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`\n✓ ${Object.keys(END_CITY_TEXTURES).length} 张贴图入库 → assets/textures/（指纹 ${fp.input}）`);
  console.log('  之后必须：npm run atlas && npm run icons');
}
