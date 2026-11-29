// tools/bake-camp-textures.mjs — 沙漠兵营地带贴图烘焙（P0）
//
// 用法：npm run camptextures
// 产物：assets/textures/ 下 29 张 16×16 PNG
//       + assets/textures/desert_camp_textures.meta.json（尺寸 / 均值 / 帧号 / 指纹）
// 之后必须：npm run atlas（入世界图集）+ npm run icons（背包图标）
//
// ## 烘焙 = 数据格式转换，不产生新美术资源
// 源图是 MC 原版贴图（PrismarineJS/minecraft-assets 1.20.2），逐字节复制入库。
// 本脚本只做两件事：**动画条切第 0 帧** + **断言均值与不透明格数**。
// 不改配色（用户 2026-11-29 裁定「沙岩不要改色」）、不重采样（源已是 16×16）。
//
// ## 为什么必须切帧
// `campfire_log_lit` 源 16×64（4 帧）、`campfire_fire` 源 16×128（8 帧）。
// 整张写出去的话 build-atlas 会按 LARGE_TILE=128 把它降成 128×128 的巨型 tile
// ⇒ 画面上营火是一条竖直彩带，而「产物存在」「尺寸有值」这类判据全绿。
//
// ## 两条内容级判据（指纹之外的兜底）
// 均值（alpha≥8，容差 0.05/通道）+ 不透明格数。后者能抓「均值仍在容差内但透明区形状变了」
// （换导出工具让边缘抗锯齿像素数变化）。已知盲区：只改算法实现而不动参数时指纹不变。
//
// 素材出处与许可：assets/desert-camp/src/README.md
// 设计：docs/superpowers/specs/2026-11-29-desert-camp-design.md §4.1
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  CAMP_TEXTURES, CAMP_TILE_SIZE, CAMP_ASSETS_VERSION, CAMP_META,
  CAMP_TARGET_MEAN, CAMP_OPAQUE_CELLS,
  campSourcePath, campOutputPath, fileSha256, campTexturesInputFingerprint,
  frameAt, meanRgb,
} from './camp-textures-fingerprint.mjs';

const SIZE = CAMP_TILE_SIZE;

function readPng(file) {
  if (!fs.existsSync(file)) throw new Error(`素材缺失：${file}（入库文件，缺失 = 仓库损坏）`);
  return PNG.sync.read(fs.readFileSync(file));
}

function writePng(file, img) {
  const out = new PNG({ width: img.width, height: img.height });
  out.data.set(img.data);
  fs.writeFileSync(file, PNG.sync.write(out));
}

/** 均值断言：与门禁同口径（±0.05/通道） */
function assertMean(name, img) {
  const got = meanRgb(img);
  const want = CAMP_TARGET_MEAN[name];
  const dev = got.map((v, i) => Math.abs(v - want[i]));
  if (dev.some((d) => d > 0.05)) {
    throw new Error(`${name}: 均值 ${got.map((v) => v.toFixed(4)).join('/')}`
      + ` 偏离标定 ${want.join('/')} 达 ${dev.map((d) => d.toFixed(4)).join('/')} > 0.05/通道`);
  }
  return got;
}

/** 不透明格数断言（均值之外的第二条内容级判据） */
function assertOpaque(name, img) {
  let n = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] >= 8) n++;
  const want = CAMP_OPAQUE_CELLS[name];
  if (n !== want) {
    throw new Error(`${name}: 不透明格数 ${n} ≠ 标定 ${want}`
      + `（切帧参数错了？源图换了？尺寸 ${img.width}×${img.height}）`);
  }
  return n;
}

function bake() {
  const records = {};
  for (const [name, def] of Object.entries(CAMP_TEXTURES)) {
    const srcFile = campSourcePath(name);
    const src = readPng(srcFile);
    const out = frameAt(src, def.frame, SIZE);
    const mean = assertMean(name, out);
    const opaque = assertOpaque(name, out);
    writePng(campOutputPath(name), out);
    records[name] = {
      source: def.source,
      sourceSha256: fileSha256(srcFile),
      out: def.out,
      frame: def.frame,
      srcSize: [src.width, src.height],
      outSize: SIZE,
      outMean: mean.map((v) => +v.toFixed(4)),
      targetMean: [...CAMP_TARGET_MEAN[name]],
      opaqueCells: opaque,
    };
    const frames = src.height / SIZE;
    console.log(`${name.padEnd(24)} ${src.width}×${src.height}`
      + `${frames > 1 ? `(${frames}帧→第${def.frame}帧)` : '        '} → ${SIZE}×${SIZE}`
      + `  均值 ${mean.map((v) => v.toFixed(2)).join('/')}  不透明 ${opaque}`);
  }

  const fp = campTexturesInputFingerprint();
  fs.mkdirSync(path.dirname(CAMP_META), { recursive: true });
  fs.writeFileSync(CAMP_META, `${JSON.stringify({
    version: 1, tileSize: SIZE, assetsVersion: CAMP_ASSETS_VERSION,
    textures: records, fingerprints: fp,
  }, null, 2)}\n`);
  console.log(`共 ${Object.keys(records).length} 张 / 素材版本 ${CAMP_ASSETS_VERSION}`);
  console.log(`指纹 ${fp.input}`);
  console.log('⚠️ 接着必须跑：npm run atlas && npm run icons');
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(import.meta.url.replace('file://', ''));
if (invokedDirectly) bake();