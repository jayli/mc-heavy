// tools/corner-guard-textures.mjs — 角楼（MineColonies cornerguard）贴图入库
//
// **烘焙 = 数据格式转换，不产生新美术资源。**
// 输入是 PrismarineJS/minecraft-assets 抽取的**原版 Minecraft 方块贴图**（用户 2026-12-07 指定
// 从 `~/jaylli/mc/minecraft-assets-1` 补齐），本脚本只做两件事：
//   ① 逐字节复制 16×16 的源图；
//   ② 动画条（`sea_lantern` 16×80 / `lantern` 16×48）**取第 0 帧**（照 camp 分支 §3 的口径）。
// 产物落 `assets/textures/`，之后必须 `npm run atlas` + `npm run icons`。
//
// ## 来源与许可（两条独立来源链）
// | 内容 | 上游 | 许可 |
// |---|---|---|
// | 建筑蓝图（`.blueprint`） | `ldtteam/minecolonies` | GPL-3.0（用户 2026-11-28 裁定可任意使用） |
// | **本目录的方块贴图** | `PrismarineJS/minecraft-assets`（MC 本体资产） | 随 Mojang 条款 |
//
// ⚠️ MineColonies 仓库**不含任何原版方块贴图**（camp 分支实测：177 张 block 贴图里 127 张是
//    作物生长阶段，其余是 mod 独有方块）。所以贴图必须另找来源。
//
// ## 为什么取 1.20.2
// MineColonies 蓝图 `mcversion = 3465` = MC 1.20.1；1.20.2 是本地可得的最接近版本
// （仓库有 25 个版本，无 1.20.1）。与 camp 分支同一版本 ⇒ **同一批贴图只入库一次**。
//
// ## 为什么 `stone_brick_wall` 不需要贴图
// 实测 1.20.2 `blocks/` 下**没有** `stone_brick_wall*.png` —— 原版墙复用母材质贴图
// （`blocks_models.json` 的 `stone_brick_wall_post` / `_side` 的 `textures.wall =
// "minecraft:block/stone_bricks"`）⇒ 本仓已有 `Stone_Bricks` tile，**零新贴图**。
// 同理 `oak_fence` 复用既有 `Acacia_Planks`（树篱迷宫先例）。
//
// 用法：npm run cornertextures           烘焙（复制 + 取第 0 帧 + 写指纹）
//       npm run cornertextures -- --census  只打印源图尺寸/帧数/均值，不写盘
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import {
  CORNER_GUARD_TEX_SRC_DIR, CORNER_GUARD_ASSETS_VERSION,
  CORNER_GUARD_TEX_OUTPUT_DIR, CORNER_GUARD_TEXTURES, cornerGuardTexturesFingerprint,
} from './corner-guard-textures-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');

/** 逐字节复制（源已是 16×16 单帧） */
function copyBytes(src, dst) {
  const buf = fs.readFileSync(src);
  fs.writeFileSync(dst, buf);
  return buf.length;
}

/** 动画条取第 0 帧（**必须按 16 行切**，不是整条缩放 —— 整条会变成 16×80 的畸形 tile） */
function firstFrame(src, dst) {
  const p = PNG.sync.read(fs.readFileSync(src));
  if (p.height % 16 !== 0 || p.width !== 16) {
    throw new Error(`[角楼贴图] ${src} 不是 16 宽的 16 倍高条：${p.width}×${p.height}`);
  }
  const out = new PNG({ width: 16, height: 16 });
  PNG.bitblt(p, out, 0, 0, 16, 16, 0, 0);
  fs.writeFileSync(dst, PNG.sync.write(out));
  return { bytes: fs.statSync(dst).size, frames: p.height / 16 };
}

/** 源图第 0 帧的 RGB 均值（只算不透明像素）—— 冻结判据用 */
function firstFrameMean(src) {
  const p = PNG.sync.read(fs.readFileSync(src));
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const i = (y * p.width + x) << 2;
    if (p.data[i + 3] === 0) continue;
    r += p.data[i]; g += p.data[i + 1]; b += p.data[i + 2]; n++;
  }
  return { r: r / n, g: g / n, b: b / n, opaque: n };
}

if (!CENSUS) fs.mkdirSync(CORNER_GUARD_TEX_OUTPUT_DIR, { recursive: true });

console.log(`角楼贴图入库（源 ${CORNER_GUARD_TEX_SRC_DIR}，版本 ${CORNER_GUARD_ASSETS_VERSION}）`);
let changed = 0;
for (const [name, def] of Object.entries(CORNER_GUARD_TEXTURES)) {
  const src = path.join(CORNER_GUARD_TEX_SRC_DIR, `${def.source}.png`);
  if (!fs.existsSync(src)) throw new Error(`[角楼贴图] 源图缺失：${src}`);
  const p = PNG.sync.read(fs.readFileSync(src));
  const m = firstFrameMean(src);
  const frames = p.height / 16;
  console.log(`  ${name.padEnd(20)} ← ${def.source.padEnd(22)} ${p.width}×${p.height}`
    + `（${frames} 帧${frames > 1 ? '，取第 0 帧' : ''}）  第0帧均值 `
    + `${m.r.toFixed(4)}/${m.g.toFixed(4)}/${m.b.toFixed(4)}  不透明 ${m.opaque}`);
  if (CENSUS) continue;
  const dst = path.join(CORNER_GUARD_TEX_OUTPUT_DIR, `${name}.png`);
  if (frames > 1) firstFrame(src, dst);
  else copyBytes(src, dst);
  changed++;
}
if (CENSUS) {
  console.log('\n（--census：未写盘）');
} else {
  const fp = cornerGuardTexturesFingerprint();
  const meta = {
    version: 1,
    assetsVersion: CORNER_GUARD_ASSETS_VERSION,
    origin: 'PrismarineJS/minecraft-assets（MC 本体资产抽取）',
    textures: Object.fromEntries(
      Object.entries(CORNER_GUARD_TEXTURES).map(([k, d]) => [k, { source: d.source, frame: 0 }]),
    ),
    fingerprints: fp,
  };
  fs.writeFileSync(path.join(CORNER_GUARD_TEX_OUTPUT_DIR, 'corner_guard_textures.meta.json'),
    `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`\n✓ ${changed} 张贴图入库 → assets/textures/（指纹 ${fp.input}）`);
  console.log('  之后必须：npm run atlas && npm run icons');
}
