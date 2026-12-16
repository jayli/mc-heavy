// tools/power-textures.mjs — 开关引线 4 张贴图入库（2026-12-16）
//
// **烘焙 = 数据格式转换，不产生新美术资源。**
// 输入是 PrismarineJS/minecraft-assets 抽取的**原版 Minecraft 方块贴图**
// （用户 2026-12-16 指定从 `~/jaylli/mc/minecraft-assets-1` 补齐）。
//
// 产物：
//   assets/textures/power_wire_off.png    引线（断电，暗红）
//   assets/textures/power_wire_on.png     引线（通电，亮红）
//   assets/textures/power_switch_off.png  开关把手（关态，钢灰金属柄）
//   assets/textures/power_switch_on.png   开关把手（开态，染红金属柄）
//   assets/textures/power_textures.meta.json
//
// ⚠️ 开关（2026-12-16 用户第二轮修订）：把手是**立体几何**（mesher.js 的
//    `powerSwitchQuads`）—— 这两个 tile 只供把手部件的 `q.tile` 使用，
//    底座六面用 `Cobblestone`（faces-data: 'Cobblestone'）。
//    素材库没有金属柄图 ⇒ 这里程序化画 16×16 钢灰金属柄（WRENCH_HANDLE），开态染红。
//
// 之后必须 `npm run atlas` + `npm run icons`。
//
// ## 引线形状（为什么是「竖线 + 中心斑」）
//
// 原版 `redstone_dust_line0.png` 实测是**竖**线（列 6..9 不透明贯穿全高，20 个不透明像素），
// `redstone_dust_dot.png` 是中心 7×7 的斑块（29 个不透明像素）。本仓 mesher 的
// `powerWireQuads` 把中心片映射到贴图中心 [0.25,0.75]²、把四条臂映射到贴图外带
// （南北臂 u=x/v 纵向、东西臂转置）—— 于是**一张「竖线 + 中心斑」的合并图**就能
// 同时服务中心片与四向臂（南北向靠 u=x 取竖线，东西向靠转置 u=z 取同一竖线）。
//
// ## 为什么用「乘法 tint」而不是运行时染色
//
// 原版红石粉是灰度图 + 运行时 biome tint 成红色；本仓**没有运行时 tint 通道**
// （`materials.js` 的着色只有光照/AO/湿表面）。故离线烘成暗红 / 亮红两张，
// 用**方块名**区分（mesher 按 blockName 查 faces-data 贴图）。
//
// 用法：node tools/power-textures.mjs           烘焙（写 4 张 PNG + meta）
//       node tools/power-textures.mjs --census  只打印源图尺寸/均值，不写盘
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  POWER_TEXTURES, POWER_TEX_FROZEN, POWER_TEX_META,
  POWER_ASSETS_VERSION, powerSourcePath, powerOutputPath,
  powerTexturesFingerprint, fileSha256,
} from './power-textures-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');

function readPng(file) {
  return PNG.sync.read(fs.readFileSync(file));
}

function writePng(png, file) {
  fs.writeFileSync(file, PNG.sync.write(png));
}

/** 不透明像素的 RGB 均值 + 不透明像素数（与 `FROZEN` 同口径） */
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
 * 引线形状合成：竖线底 + 中心点覆写。
 * 中心点只盖**不透明**像素（不把竖线中间的透明像素擦掉）。
 */
function composeWireShape(linePng, dotPng) {
  const out = new PNG({ width: 16, height: 16 });
  PNG.bitblt(linePng, out, 0, 0, 16, 16, 0, 0);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const si = (y * 16 + x) << 2;
      if (dotPng.data[si + 3] === 0) continue;   // 点透明 ⇒ 保留线
      const di = (y * 16 + x) << 2;
      out.data[di] = dotPng.data[si];
      out.data[di + 1] = dotPng.data[si + 1];
      out.data[di + 2] = dotPng.data[si + 2];
      out.data[di + 3] = dotPng.data[si + 3];
    }
  }
  return out;
}

/** 对一张 16×16 图逐像素乘 tint（只改 RGB，保留 alpha） */
function tintPng(src, tint) {
  const out = new PNG({ width: src.width, height: src.height });
  for (let i = 0; i < src.data.length; i += 4) {
    out.data[i] = Math.min(255, Math.round(src.data[i] * tint[0]));
    out.data[i + 1] = Math.min(255, Math.round(src.data[i + 1] * tint[1]));
    out.data[i + 2] = Math.min(255, Math.round(src.data[i + 2] * tint[2]));
    out.data[i + 3] = src.data[i + 3];
  }
  return out;
}

/**
 * 16×16 金属柄纹理（开关立体把手部件的贴图；填满 16×16 不透明）。
 * H=高光 m=主体 S=暗部；无需轮廓（几何自身的六面体边就是轮廓）。
 * 关态乘 [1,1,1]（钢灰）；开态同图乘 [1.0,0.25,0.20]（染红）。
 */
const WRENCH_HANDLE = [
  'HHHHHHHHHHHHHHHH',
  'HMMMMMMMMMMMMMMS',
  'HMMMHMMMMMSMMMMS',
  'HMMMHMMMMMMSMMMS',
  'HMMMHMMMMMMSMMMS',
  'HMMMHMMMMMMSMMMS',
  'HMMMMMMMMMSMMMMS',
  'HMMMMMMMMSMMMMMS',
  'HMMMMMMMSMMMMMMS',
  'HMMMMMMSMMMMMMMS',
  'HMMMMMSMMMMMMMMS',
  'HMMMMSMMMMMMMMMS',
  'HMMMSMMMMMMMMMMS',
  'HMMSMMMMMMMMMMMS',
  'HMSMMMMMMMMMMMMS',
  'SSSSSSSSSSSSSSSS',
];

/** 扳手字符 → RGB（未染色的钢灰色）。O=轮廓。 */
const WRENCH_COLORS = Object.freeze({
  O: [48, 48, 58],
  H: [222, 222, 232],
  M: [168, 168, 180],
  S: [110, 110, 124],
});

/** 挤 16×16 字符格；自动给邻接填色的透明格加 1px 轮廓 O。 */
function expandWrench(rows, orientation) {
  const fill = orientation === 'down' ? [...rows].reverse() : rows;
  const grid = fill.map((r) => r.split(''));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (grid[y][x] !== '.') continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nx = x + dx, ny = y + dy;
        return nx >= 0 && nx < 16 && ny >= 0 && ny < 16 && fill[ny]?.[nx] !== '.';
      });
      if (near) grid[y][x] = 'O';
    }
  }
  return grid;
}

/**
 * 开关把手贴图（2026-12-16 用户第二轮修订）：纯金属柄（不贴圆石底 ——
 * 底座由几何模板的 boxQuads 用 `Cobblestone` 渲）。
 * @param {string[]} rows 16×16 字符表（WRENCH_HANDLE）
 * @param {number[]} tint 乘法 tint
 */
function composeWrenchTexture(rows, tint) {
  const out = new PNG({ width: 16, height: 16 });
  const grid = expandWrench(rows, 'up');   // 方向由几何模板旋转控制，贴图不再翻转
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const ch = grid[y][x];
      if (ch === '.') continue;
      const c = WRENCH_COLORS[ch];
      const di = (y * 16 + x) << 2;
      out.data[di] = Math.min(255, Math.round(c[0] * tint[0]));
      out.data[di + 1] = Math.min(255, Math.round(c[1] * tint[1]));
      out.data[di + 2] = Math.min(255, Math.round(c[2] * tint[2]));
      out.data[di + 3] = 255;
    }
  }
  return out;
}

/** 源图：引线用 line0 + dot；开关用 Cobblestone（扳手为程序化绘制） */
const linePng = readPng(powerSourcePath('redstone_dust_line0'));
const dotPng = readPng(powerSourcePath('redstone_dust_dot'));

const wireShape = composeWireShape(linePng, dotPng);

const built = {
  power_wire_off: tintPng(wireShape, POWER_TEXTURES.power_wire_off.tint),
  power_wire_on: tintPng(wireShape, POWER_TEXTURES.power_wire_on.tint),
  power_switch_off: composeWrenchTexture(WRENCH_HANDLE, POWER_TEXTURES.power_switch_off.tint),
  power_switch_on: composeWrenchTexture(WRENCH_HANDLE, POWER_TEXTURES.power_switch_on.tint),
};

/** 对照 `FROZEN` 校验（仅当冻结值已回填；--census 时跳过） */
function assertFrozen(name, m) {
  const want = POWER_TEX_FROZEN[name];
  if (!want) throw new Error(`[引线贴图] ${name} 不在 FROZEN 表里（漏登记）`);
  if (want.opaque === 0) return;   // 占位未回填（首次 --census 之前）
  if (m.size[0] !== want.size[0] || m.size[1] !== want.size[1]) {
    throw new Error(`[引线贴图] ${name} 尺寸 ${m.size.join('×')} ≠ 冻结 ${want.size.join('×')}`);
  }
  if (m.opaque !== want.opaque) {
    throw new Error(`[引线贴图] ${name} 不透明像素 ${m.opaque} ≠ 冻结 ${want.opaque}`);
  }
  const dev = m.mean.map((v, i) => Math.abs(v - want.mean[i]));
  if (dev.some((d) => d > 1e-3)) {
    throw new Error(
      `[引线贴图] ${name} 均值 ${m.mean.map((v) => v.toFixed(3)).join('/')}`
      + ` 偏离冻结 ${want.mean.map((v) => v.toFixed(3)).join('/')} > 1e-3/通道`,
    );
  }
}

const rows = [];
const textures = {};
for (const [name, png] of Object.entries(built)) {
  const m = measure(png);
  rows.push(`${name.padEnd(22)} ${m.size.join('×').padEnd(8)} mean ${m.mean.map((v) => v.toFixed(1)).join('/')} opaque ${m.opaque}`);
  textures[name] = {
    source: POWER_TEXTURES[name].source,
    size: m.size,
    opaque: m.opaque,
    mean: m.mean.map((v) => Number(v.toFixed(4))),
  };
}

if (CENSUS) {
  console.log('[引线贴图] --census（不写盘）');
  for (const r of rows) console.log(`  ${r}`);
  process.exit(0);
}

// 写盘前先校验冻结值（占位时跳过，回填后必过）
for (const [name, png] of Object.entries(built)) assertFrozen(name, measure(png));

for (const [name, png] of Object.entries(built)) {
  writePng(png, powerOutputPath(name));
  // 源图 sha256（引线两项用 line0；开关两项是程序化源，无源文件）
  if (POWER_TEXTURES[name].kind === 'wire') {
    textures[name].sourceSha256 = fileSha256(powerSourcePath('redstone_dust_line0'));
  }
  textures[name].bytes = fs.statSync(powerOutputPath(name)).size;
}

const fp = powerTexturesFingerprint();
fs.writeFileSync(POWER_TEX_META, `${JSON.stringify({
  version: 1,
  assetsVersion: POWER_ASSETS_VERSION,
  origin: fp.origin,
  textures,
  fingerprints: {
    input: fp.input,
    sourceSha256: fp.sourceSha256,
    paramsSha256: fp.paramsSha256,
  },
}, null, 2)}\n`);

console.log(`[引线贴图] ${rows.length} 张入库 → assets/textures/`);
for (const r of rows) console.log(`  ${r}`);
console.log(`  指纹 ${fp.input}`);
console.log('  下一步：npm run atlas && npm run icons');
