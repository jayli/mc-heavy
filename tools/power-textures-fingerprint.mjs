// tools/power-textures-fingerprint.mjs — 开关引线 4 张贴图的定义表与指纹（唯一权威）
//
// 权威：`tools/power-textures.mjs` 与 `tools/check-data.mjs` 都从这里 import。
// 来源：PrismarineJS/minecraft-assets（MC 本体资产抽取），26.1 版本。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **版本号进指纹**（`POWER_ASSETS_VERSION`）：换版本而不重烘 = 静默过期。
//
// ## 为什么是 26.1
//
// 用户指定的素材目录 `~/jaylli/mc/minecraft-assets-1/data/26.1/blocks/` 里有
// `redstone_dust_line0.png` / `redstone_dust_dot.png`（原版红石粉）。
// 1.20.2 也有同名的两张；取 26.1 是因为它是用户明确点名的目录下最新版本。
// 扳手（2026-12-16 用户后续）：素材库里没有扳手图 ⇒ 由烘焙脚本程序化画 16×16 像素扳手。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 源贴图目录（仓库外，用户 2026-12-16 指定）。 */
export const POWER_TEX_SRC_DIR = path.join(
  ROOT, '..', 'mc', 'minecraft-assets-1', 'data', '26.1', 'blocks',
);

/** 源版本号（进指纹；换版本必须重烘） */
export const POWER_ASSETS_VERSION = '26.1';

/** 产物目录（`assets/textures/` —— 会被 `build-atlas` 递归扫描） */
export const POWER_TEX_OUTPUT_DIR = path.join(ROOT, 'assets', 'textures');

/** meta 产物路径（指纹 + 每项均值/尺寸） */
export const POWER_TEX_META = path.join(ROOT, 'assets', 'textures', 'power_textures.meta.json');

/**
 * 4 个产物 → 源贴图描述。
 *
 * - power_wire_off / power_wire_on：源 = redstone_dust_line0 + redstone_dust_dot（合成形状），
 *   两态只是 tint 不同（暗红 / 亮红）。
 * - power_switch_off / power_switch_on：源 = **程序化金属柄纹理**（power-textures.mjs 的
 *   WRENCH_HANDLE，无外部贴图）—— 供立体把手部件的 `q.tile` 使用（底座用 Cobblestone）；
 *   两态同图、只差 tint（关钢灰 / 开染红）。
 */
export const POWER_TEXTURES = Object.freeze({
  power_wire_off: Object.freeze({
    source: 'redstone_dust_line0+redstone_dust_dot',
    kind: 'wire',
    tint: Object.freeze([0.32, 0.02, 0.02]),
  }),
  power_wire_on: Object.freeze({
    source: 'redstone_dust_line0+redstone_dust_dot',
    kind: 'wire',
    tint: Object.freeze([1.0, 0.10, 0.08]),
  }),
  power_switch_off: Object.freeze({
    source: 'procedural_wrench_handle',
    kind: 'switch',
    tint: Object.freeze([1.0, 1.0, 1.0]),
  }),
  power_switch_on: Object.freeze({
    source: 'procedural_wrench_handle',
    kind: 'switch',
    tint: Object.freeze([1.0, 0.25, 0.20]),
  }),
});

/**
 * 源图的冻结尺寸与 RGB 均值（**全部实测**，不是估的）。
 *
 * ⚠️ 均值只算**不透明像素**（与 `bake-icon-atlas` / 草地贴图的 `meanRgb` 同口径）——
 *    引线贴图是镂空的，陶土 7 张全不透明；按不透明像素算对两者统一。
 * ⚠️ 本表在烘焙时用 `--census` 实测后回填，不是手写猜测值。
 */
export const POWER_TEX_FROZEN = Object.freeze({
  power_wire_off: Object.freeze({ size: [16, 16], mean: [76.6098, 4.7561, 4.7561], opaque: 41 }),
  power_wire_on: Object.freeze({ size: [16, 16], mean: [240.3415, 24.0244, 19.0244], opaque: 41 }),
  power_switch_off: Object.freeze({ size: [16, 16], mean: [165.4297, 165.4297, 177.5], opaque: 256 }),
  power_switch_on: Object.freeze({ size: [16, 16], mean: [165.4297, 41.5078, 35.4805], opaque: 256 }),
});

/** 源图绝对路径（按源名判目录：Cobblestone 在仓内，程序化源无文件，其余在素材目录）。 */
export function powerSourcePath(sourceName) {
  if (sourceName === 'Cobblestone') {
    return path.join(POWER_TEX_OUTPUT_DIR, 'Cobblestone.png');
  }
  return path.join(POWER_TEX_SRC_DIR, `${sourceName}.png`);
}

/** 程序化源（不读文件，无源 sha256）。 */
export function isProceduralSource(sourceName) {
  return sourceName === 'procedural_wrench_handle';
}

/** 产物绝对路径 */
export function powerOutputPath(name) {
  return path.join(POWER_TEX_OUTPUT_DIR, `${name}.png`);
}

/** 文件 sha256（check:data 与烘焙器共用） */
export function fileSha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * 输入指纹 = 源图 sha256 串 + 定义表 sha256 + 版本号。
 *
 * ⚠️ **已知盲区**（AGENTS.md）：只改烘焙算法而不动参数时指纹不变 ⇒ 靠 `FROZEN` 均值断言兜住。
 */
export function powerTexturesFingerprint() {
  const parts = [];
  const sources = new Set();
  for (const def of Object.values(POWER_TEXTURES)) {
    for (const s of def.source.split('+')) sources.add(s);
  }
  for (const s of [...sources].sort()) {
    if (s === 'procedural_wrench_handle') { parts.push(`${s}:procedural`); continue; }
    const src = powerSourcePath(s);
    if (!fs.existsSync(src)) {
      throw new Error(
        `[引线贴图] 源图缺失：${src}`
        + '（源在仓库外 `~/jaylli/mc/minecraft-assets-1`；本脚本与 check:data 都需要它）',
      );
    }
    parts.push(`${s}:${createHash('sha256').update(fs.readFileSync(src)).digest('hex').slice(0, 16)}`);
  }
  const sourceSha256 = createHash('sha256').update(parts.join('|')).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      POWER_ASSETS_VERSION,
      POWER_TEXTURES,
      POWER_TEX_FROZEN,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: 'PrismarineJS/minecraft-assets (Minecraft 本体资产抽取)',
  };
}
