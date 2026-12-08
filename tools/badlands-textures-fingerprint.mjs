// tools/badlands-textures-fingerprint.mjs — 恶地陶土 7 色贴图入库的定义表与指纹（唯一权威）
//
// 权威：`tools/badlands-textures.mjs` 与 `tools/check-data.mjs` 都从这里 import。
// 来源：PrismarineJS/minecraft-assets（MC 本体资产抽取），与角楼贴图同一来源链。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **版本号进指纹**（`BADLANDS_ASSETS_VERSION`）：换版本而不重烘 = 静默过期，
//    `check:data` 的 `[恶地贴图]` 环节会抓到（照角楼贴图 §2 的口径）。
//
// ## 为什么是 1.20.2
//
// 与角楼同一版本口径（本地可得、且 `terracotta` / `orange_terracotta` 等 7 张源图与
// 1.21.4 **sha256 逐位相同** ⇒ 取哪个版本都不影响观感，这里选与角楼一致的那个）。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 源贴图目录（仓库外，用户 2026-12-07 / 2026-12-08 指定）。 */
export const BADLANDS_TEX_SRC_DIR = path.join(
  ROOT, '..', 'mc', 'minecraft-assets-1', 'data', '1.20.2', 'blocks',
);

/** 源版本号（进指纹；换版本必须重烘） */
export const BADLANDS_ASSETS_VERSION = '1.20.2';

/** 产物目录（`assets/textures/` —— 会被 `build-atlas` 递归扫描） */
export const BADLANDS_TEX_OUTPUT_DIR = path.join(ROOT, 'assets', 'textures');

/** meta 产物路径（指纹 + 每项均值/尺寸） */
export const BADLANDS_TEX_META = path.join(ROOT, 'assets', 'textures', 'badlands_textures.meta.json');

/**
 * 目标贴图名 → 源贴图名（`data/1.20.2/blocks/` 下，去 `.png`）。
 *
 * 这 7 项就是原版 `clay_bands` 色表用到的**全部**色（`SurfaceBuilder` 的
 * `addTerracottaBand(...)` 5 个入参 + 底色 `terracotta` + 白带相邻格的 `light_gray_terracotta`）。
 * ⇒ 少一项就是「条带缺一档色」，多一项则是原版恶地不会出现の色。
 */
export const BADLANDS_TEXTURES = Object.freeze({
  terracotta: Object.freeze({ source: 'terracotta' }),
  orange_terracotta: Object.freeze({ source: 'orange_terracotta' }),
  yellow_terracotta: Object.freeze({ source: 'yellow_terracotta' }),
  brown_terracotta: Object.freeze({ source: 'brown_terracotta' }),
  red_terracotta: Object.freeze({ source: 'red_terracotta' }),
  white_terracotta: Object.freeze({ source: 'white_terracotta' }),
  light_gray_terracotta: Object.freeze({ source: 'light_gray_terracotta' }),
});

/**
 * 源图的冻结尺寸与 RGB 均值（**全部实测**，不是估的）。
 *
 * ⚠️ 均值只算**不透明像素**（与 `bake-icon-atlas` / 草地贴图的 `meanRgb` 同口径）——
 *    陶土 7 张都是 16×16 全不透明，故等价；写成同一口径是为了将来复用时不漂移。
 */
export const BADLANDS_TEX_FROZEN = Object.freeze({
  terracotta: Object.freeze({ size: [16, 16], mean: [152.1328, 94.0156, 67.7188], opaque: 256 }),
  orange_terracotta: Object.freeze({ size: [16, 16], mean: [161.5977, 83.8711, 37.6719], opaque: 256 }),
  yellow_terracotta: Object.freeze({ size: [16, 16], mean: [186.2695, 133.1406, 35.3633], opaque: 256 }),
  brown_terracotta: Object.freeze({ size: [16, 16], mean: [77.2344, 51.1797, 35.7031], opaque: 256 }),
  red_terracotta: Object.freeze({ size: [16, 16], mean: [143.1094, 61.0195, 46.9063], opaque: 256 }),
  white_terracotta: Object.freeze({ size: [16, 16], mean: [209.6367, 178.0352, 161.3477], opaque: 256 }),
  light_gray_terracotta: Object.freeze({ size: [16, 16], mean: [135.2539, 106.8828, 97.5000], opaque: 256 }),
});

/** 源图绝对路径 */
export function badlandsSourcePath(name) {
  return path.join(BADLANDS_TEX_SRC_DIR, `${BADLANDS_TEXTURES[name].source}.png`);
}

/** 产物绝对路径 */
export function badlandsOutputPath(name) {
  return path.join(BADLANDS_TEX_OUTPUT_DIR, `${name}.png`);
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
export function badlandsTexturesFingerprint() {
  const parts = [];
  for (const [name, def] of Object.entries(BADLANDS_TEXTURES)) {
    const src = path.join(BADLANDS_TEX_SRC_DIR, `${def.source}.png`);
    if (!fs.existsSync(src)) {
      throw new Error(
        `[恶地贴图] 源图缺失：${src}`
        + '（源在仓库外 `~/jaylli/mc/minecraft-assets-1`；本脚本与 check:data 都需要它）',
      );
    }
    parts.push(`${name}:${createHash('sha256').update(fs.readFileSync(src)).digest('hex').slice(0, 16)}`);
  }
  const sourceSha256 = createHash('sha256').update(parts.join('|')).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      BADLANDS_ASSETS_VERSION,
      BADLANDS_TEXTURES,
      BADLANDS_TEX_FROZEN,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: 'PrismarineJS/minecraft-assets (Minecraft 本体资产抽取)',
  };
}