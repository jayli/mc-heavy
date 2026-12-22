// tools/nuke-textures-fingerprint.mjs — 核弹方块 2 张贴图的定义表与指纹（唯一权威）
//
// 权威：`tools/nuke-textures.mjs` 与 `tools/check-data.mjs` 都从这里 import。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
//
// ## 为什么是程序化像素表而不是外部素材
//
// 仓库没有对应上游素材（核弹不是原版方块，也不是任何模组的转换）—— 用户要求
// 「方块你来设计样式并烘焙，不要异形方块，你主要设计贴图」。故走 `tools/power-textures.mjs`
// 程序化画开关扳手的先例：**确定性像素表 + 调色板查表**，无随机、无外部文件。
//
// ## 指纹口径（无外部源 ⇒ 与 power-textures 的差异）
//
// `powerTexturesFingerprint()` 的 `input` 里含**源图 sha256**（引线两项有源 PNG）。
// 核弹两张都是程序化源 ⇒ 没有源文件可哈希，指纹 = **像素表 + 调色板 + 冻结均值 + 版本号**
// 的哈希：改任何一个像素、改任何一个调色板分量、改冻结均值、换版本号，都会让指纹变，
// 而产物不重烘 ⇒ `check:data` 的 `[核弹贴图]` 门当场报「跑 npm run nuketextures」。
// ⚠️ **已知盲区**（与全仓烘焙产物同源）：只改烘焙脚本的解释逻辑而不动上面四项时指纹不变
// —— 那一面由产物契约测试与 Tier 4 像素兜住。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 产物目录（`assets/textures/` —— 会被 `build-atlas` 递归扫描） */
export const NUKE_TEX_OUTPUT_DIR = path.join(ROOT, 'assets', 'textures');

/** meta 产物路径（指纹 + 每项均值/尺寸） */
export const NUKE_TEX_META = path.join(ROOT, 'assets', 'textures', 'nuke_textures.meta.json');

/** 烘焙参数版本号（进指纹；换版本必须重烘） */
export const NUKE_ASSETS_VERSION = '1';

/**
 * 调色板（单字符 → RGB）。**唯一权威**：像素表里出现的每个字符都必须在这里。
 *
 * 分组：K 轮廓 / D·M·L 钢壳三档灰 / H 铆钉高光 / Y·B 辐射三叶标志（黄底黑叶）/
 * R·r 引信盖（红 + 暗红描边）。
 */
export const NUKE_PALETTE = Object.freeze({
  K: Object.freeze([0x1b, 0x1e, 0x22]),
  D: Object.freeze([0x4a, 0x51, 0x58]),
  M: Object.freeze([0x5c, 0x64, 0x6c]),
  L: Object.freeze([0x6e, 0x77, 0x80]),
  H: Object.freeze([0xc9, 0xd1, 0xd6]),
  Y: Object.freeze([0xf2, 0xc2, 0x1a]),
  B: Object.freeze([0x15, 0x16, 0x1a]),
  R: Object.freeze([0xd6, 0x28, 0x28]),
  r: Object.freeze([0x9d, 0x1c, 0x1c]),
});

/**
 * 两张 16×16 像素表（自上而下，每行 16 列）。**这是唯一权威** —— 改这里必须重烘。
 *
 * `nuke_side`：深灰钢壳 + 四周 1px 轮廓 + 上下沿黄黑警示斜纹带 + 正中辐射三叶标志。
 * `nuke_top`：钢灰法兰外圈 + 4 颗铆钉（H）+ 正中 4px 红色引信盖（r 描边 + R 盖面 + K 引信孔）。
 */
export const NUKE_PIXEL_ROWS = Object.freeze({
  nuke_side: Object.freeze([
    'KKKKKKKKKKKKKKKK',
    'KKYKYKYKYKYKYKYK',
    'KKYKYKYKYKYKYKYK',
    'KDHDDYYYYYYDDHDK',
    'KDDDYYYYBBYYLDDK',
    'KDDYYYYYBYYYYDDK',
    'KDLYYYYYYYYYYDDK',
    'KDDYYYYBBYYYYLDK',
    'KDDYBBYBBYBBYDDK',
    'KDDYBBBYYBBBYMDK',
    'KDLYBBYYYYBBYDDK',
    'KDDDYYYYYYYYMLDK',
    'KDHDLYYYYYYDLHDK',
    'KYKYKYKYKYKYKYKK',
    'KYKYKYKYKYKYKYKK',
    'KKKKKKKKKKKKKKKK',
  ]),
  nuke_top: Object.freeze([
    'KKKKKKKKKKKKKKKK',
    'KLLLLLLDMLLLLLLK',
    'KLHLMDLMDDMDLHLK',
    'KLLMDDMDDMDDMLLK',
    'KLMDDMDDMDDMLDLK',
    'KLDDMrrrrrrDDMLK',
    'KLDMLrRRRRrLMDLK',
    'KDMDDrRKKRrMDDMK',
    'KMDLMrRKKRrDDMDK',
    'KLDMDrRRRRrDMLLK',
    'KLMDDrrrrrrMDDLK',
    'KLDDMLDMDDMDLMLK',
    'KLLMDDMDLMDDMLLK',
    'KLHLLMDDMDDMLHLK',
    'KLLLLLLMDLLLLLLK',
    'KKKKKKKKKKKKKKKK',
  ]),
});

/**
 * 2 个产物 → 源描述。程序化源 ⇒ `source` 是标识串而非文件路径。
 */
export const NUKE_TEXTURES = Object.freeze({
  nuke_side: Object.freeze({ source: 'procedural_nuke_side' }),
  nuke_top: Object.freeze({ source: 'procedural_nuke_top' }),
});

/**
 * 冻结的产物契约（尺寸 / 不透明像素数 / RGB 均值）。
 *
 * ⚠️ **均值是按 `NUKE_PIXEL_ROWS` + `NUKE_PALETTE` 逐字符算出的实测值**，不是估：
 * `nuke_side` = `[118.9492, 103.75, 44.5625]`、`nuke_top` = `[88.6719, 76.2109, 82.1875]`。
 * 门禁按 1e-2/通道比对 —— 超出即判「产物被重采样 / 手改过」。
 */
export const NUKE_TEX_FROZEN = Object.freeze({
  nuke_side: Object.freeze({
    size: Object.freeze([16, 16]),
    mean: Object.freeze([118.9492, 103.75, 44.5625]),
    opaque: 256,
  }),
  nuke_top: Object.freeze({
    size: Object.freeze([16, 16]),
    mean: Object.freeze([88.6719, 76.2109, 82.1875]),
    opaque: 256,
  }),
});

/** 产物路径（`assets/textures/<name>.png`） */
export function nukeOutputPath(name) {
  return path.join(NUKE_TEX_OUTPUT_DIR, `${name}.png`);
}

/**
 * 指纹。`input` = sha256(像素表 + 调色板 + 冻结均值 + 版本号) 前 12 位。
 * @returns {{input: string, paramsSha256: string}}
 */
export function nukeTexturesFingerprint() {
  const params = JSON.stringify({
    NUKE_PIXEL_ROWS,
    NUKE_PALETTE,
    NUKE_TEX_FROZEN,
    version: NUKE_ASSETS_VERSION,
  });
  const paramsSha256 = createHash('sha256').update(params).digest('hex');
  return { input: paramsSha256.slice(0, 12), paramsSha256 };
}

/** 产物文件的 sha256（meta 里记录，供人工比对；门禁不依赖它） */
export function fileSha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
