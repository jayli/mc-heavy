// tools/end-city-textures-fingerprint.mjs — 末地城缺失方块贴图入库的定义表与指纹（唯一权威）
//
// 权威：`tools/end-city-textures.mjs` 与 `tools/check-data.mjs` 都从这里 import。
// 来源：PrismarineJS/minecraft-assets（MC 本体资产抽取，用户 2026-12-16 指定
//       `~/jaylli/mc/minecraft-assets-1`）。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ 版本号进指纹（`END_CITY_ASSETS_VERSION`）：换版本而不重烘 = 静默过期。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 源贴图目录（仓库外，用户指定）。1.20.2 与角楼/恶地陶土同一版本口径 */
export const END_CITY_TEX_SRC_DIR = path.join(
  ROOT, '..', 'mc', 'minecraft-assets-1', 'data', '1.20.2', 'blocks',
);

/** 源版本号（进指纹；换版本必须重烘） */
export const END_CITY_ASSETS_VERSION = '1.20.2';

/** 产物目录（`assets/textures/` —— 会被 `build-atlas` 递归扫描） */
export const END_CITY_TEX_OUTPUT_DIR = path.join(ROOT, 'assets', 'textures');

/** 产物 meta（指纹 + 每项均值/尺寸） */
export const END_CITY_TEX_META = path.join(ROOT, 'assets', 'textures', 'end_city_textures.meta.json');

/**
 * 目标贴图名 → 源贴图名（`data/1.20.2/blocks/` 下，去 `.png`）。
 *
 * 说明：
 *   · `purple_stained_glass` —— 玻璃板大面用（原版 pane 模型的 `pane` 贴图，
 *     `*_pane_top` 是只含中间 2 列的边缘条，不用于大面）；
 *   · 台阶/半砖复用既有 `purpur_block` tile，四类紫珀方块不重复入库；
 *   · 龙头（`dragon_head`）按用户 2026-12-16 裁定丢弃，且 1.20.2 `blocks/` 下
 *     没有该方块贴图（原版用实体模型）。
 */
export const END_CITY_TEXTURES = Object.freeze({
  purpur_pillar: Object.freeze({ source: 'purpur_pillar' }),
  purpur_pillar_top: Object.freeze({ source: 'purpur_pillar_top' }),
  purple_stained_glass: Object.freeze({ source: 'purple_stained_glass' }),
  magenta_stained_glass: Object.freeze({ source: 'magenta_stained_glass' }),
  magenta_wool: Object.freeze({ source: 'magenta_wool' }),
  end_rod: Object.freeze({ source: 'end_rod' }),
  chorus_plant: Object.freeze({ source: 'chorus_plant' }),
  chorus_flower: Object.freeze({ source: 'chorus_flower' }),
});

/** 源图冻结尺寸与 RGB 均值（只算 alpha > 0 像素；全部实测） */
export const END_CITY_TEX_FROZEN = Object.freeze({
  purpur_pillar: Object.freeze({ size: [16, 16], mean: [171.7695, 129.5000, 171.5781], opaque: 256 }),
  purpur_pillar_top: Object.freeze({ size: [16, 16], mean: [171.8008, 128.3633, 171.4922], opaque: 256 }),
  purple_stained_glass: Object.freeze({ size: [16, 16], mean: [127.0000, 63.0000, 178.0000], opaque: 256 }),
  magenta_stained_glass: Object.freeze({ size: [16, 16], mean: [178.0000, 76.0000, 216.0000], opaque: 256 }),
  magenta_wool: Object.freeze({ size: [16, 16], mean: [189.5430, 68.7656, 179.9180], opaque: 256 }),
  end_rod: Object.freeze({ size: [16, 16], mean: [207.5517, 198.2759, 187.1034], opaque: 58 }),
  chorus_plant: Object.freeze({ size: [16, 16], mean: [93.8789, 57.0938, 93.8086], opaque: 256 }),
  chorus_flower: Object.freeze({ size: [16, 16], mean: [151.3359, 120.9688, 151.7578], opaque: 256 }),
});

/** 源图绝对路径 */
export function endCitySourcePath(name) {
  return path.join(END_CITY_TEX_SRC_DIR, `${END_CITY_TEXTURES[name].source}.png`);
}

/** 产物绝对路径 */
export function endCityOutputPath(name) {
  return path.join(END_CITY_TEX_OUTPUT_DIR, `${name}.png`);
}

/** 文件 sha256（check:data 与烘焙器共用） */
export function fileSha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * 输入指纹 = 源图 sha256 串 + 定义表 sha256 + 版本号。
 *
 * ⚠️ 已知盲区（AGENTS.md）：只改烘焙算法而不动参数时指纹不变 ⇒ 靠冻结均值断言兜住。
 */
export function endCityTexturesFingerprint() {
  const parts = [];
  for (const [name, def] of Object.entries(END_CITY_TEXTURES)) {
    const src = path.join(END_CITY_TEX_SRC_DIR, `${def.source}.png`);
    if (!fs.existsSync(src)) {
      throw new Error(
        `[末地城贴图] 源图缺失：${src}`
        + '（源在仓库外 `~/jaylli/mc/minecraft-assets-1`；本脚本与 check:data 都需要它）',
      );
    }
    parts.push(`${name}:${createHash('sha256').update(fs.readFileSync(src)).digest('hex').slice(0, 16)}`);
  }
  const sourceSha256 = createHash('sha256').update(parts.join('|')).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      END_CITY_ASSETS_VERSION,
      END_CITY_TEXTURES,
      END_CITY_TEX_FROZEN,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: 'PrismarineJS/minecraft-assets (Minecraft 本体资产抽取)',
  };
}
