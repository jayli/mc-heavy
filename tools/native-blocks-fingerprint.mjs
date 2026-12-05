// tools/native-blocks-fingerprint.mjs — 20 个 native_ 方块贴图的烘焙参数与指纹（唯一权威）
//
// 上游：~/ttt/mc/Minecraft-by-fable-5（MineJS，MIT）js/textures.js 的程序化绘制语义。
// **只提取参数与算法，不搬架构**（它的 Painter/atlas 组织方式与本仓不同）。
//
// ## 例外：`native_torch` 走 vanilla 原图（2026-12-05）
//
// 源图 = `assets/native-blocks/src/torch.png`（`minecraft-assets-1/data/1.21.11/blocks/torch.png`
// 逐字节搬，PrismarineJS 抽取的 vanilla 贴图）。**烘焙 = 格式转换，不新增美术资源**。
// 为什么换：原版贴图与 `template_torch_wall` 的 `uv [7,6,9,16]` / `[7,6,9,8]` 是**同一套
// 像素坐标系**（实测：原版只有 x∈{7,8} 两列、y∈6..15 十行不透明，火焰在 y=6..7），
// 而程序化版把火焰画在 y=3..6 —— 两侧的 `uvRegion` 口径对不上（见 mesher.js 的
// TORCH_*_REGION 注释）。
// ⚠️ 源图目录**绝不能放 `assets/textures/`**（`build-atlas` 递归扫描所有 PNG；
// 同 `assets/grass-textures/src/` 的处置）。
//
// 两个消费方共用本文件（红线 1）：
//   ① tools/bake-native-blocks.mjs（产 PNG）
//   ② tools/check-data.mjs（守过期）
// 各写一份参数会漂移出「指纹说没变、烘出来是另一张图」。
//
// ⚠️ **随机源必须 seed 派生**：上游用 `mulberry32(strSeed('tile:'+name))`。
// 用 Math.random 会让每次烘出不同像素、指纹永不相等（check:data 恒红）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..');
export const TILE_SIZE = 16;
export const NATIVE_BLOCKS_META = path.join(REPO_ROOT, 'assets/textures/native_blocks.meta.json');
export const TEXTURES_DIR = path.join(REPO_ROOT, 'assets/textures');

/** 上游源文件（指纹的一部分：它改了说明绘制语义可能变了） */
export const UPSTREAM_TEXTURES = path.resolve(REPO_ROOT, '../ttt/mc/Minecraft-by-fable-5/js/textures.js');

/** vanilla 源图目录（16×16 原尺寸，**不入 atlas**，仅 `native_torch` 消费） */
export const VANILLA_SRC_DIR = path.join(REPO_ROOT, 'assets', 'native-blocks', 'src');

/**
 * 20 个方块的贴图清单。
 * `tiles` 顺序 = [top, bottom, side, front] 的**去重集合**，实际面映射在 faces-data.js。
 * kind 决定 mesher 几何：box / cross（flower 复用）/ layer（新薄层）/ torch（新细柱）。
 */
export const NATIVE_BLOCK_TEXTURES = Object.freeze([
  { name: 'native_torch', kind: 'torch', tiles: ['native_torch'] },
  { name: 'native_ladder', kind: 'cross', tiles: ['native_ladder'] },
  { name: 'native_furnace', kind: 'box', tiles: ['native_furnace_top', 'native_furnace_side', 'native_furnace_front'] },
  { name: 'native_furnace_lit', kind: 'box', tiles: ['native_furnace_top', 'native_furnace_side', 'native_furnace_lit'] },
  { name: 'native_crafting_table', kind: 'box', tiles: ['native_table_top', 'native_planks_oak_base', 'native_table_side', 'native_table_front'] },
  { name: 'native_farmland', kind: 'box', tiles: ['native_farmland', 'native_dirt_base'] },
  { name: 'native_wheat', kind: 'cross', tiles: [0,1,2,3,4,5,6,7].map((i) => `native_wheat_${i}`) },
  { name: 'native_sapling_oak', kind: 'cross', tiles: ['native_sapling_oak'] },
  { name: 'native_sapling_birch', kind: 'cross', tiles: ['native_sapling_birch'] },
  { name: 'native_sapling_spruce', kind: 'cross', tiles: ['native_sapling_spruce'] },
  { name: 'native_gravel', kind: 'box', tiles: ['native_gravel'] },
  { name: 'native_sandstone', kind: 'box', tiles: ['native_sandstone_top', 'native_sandstone_bottom', 'native_sandstone'] },
  { name: 'native_pumpkin', kind: 'box', tiles: ['native_pumpkin_top', 'native_pumpkin_side', 'native_pumpkin_face'] },
  { name: 'native_jack_o_lantern', kind: 'box', tiles: ['native_pumpkin_top', 'native_pumpkin_side', 'native_pumpkin_lit'] },
  { name: 'native_coal_ore', kind: 'box', tiles: ['native_coal_ore'] },
  { name: 'native_snow_layer', kind: 'layer', tiles: ['native_snow'] },
  { name: 'native_brown_mushroom', kind: 'cross', tiles: ['native_brown_mushroom'] },
  { name: 'native_log_spruce', kind: 'box', tiles: ['native_log_spruce_top', 'native_log_spruce'] },
  { name: 'native_planks_spruce', kind: 'box', tiles: ['native_planks_spruce'] },
  { name: 'native_planks_birch', kind: 'box', tiles: ['native_planks_birch'] },
]);

/** 全部 tile 名（去重，烘焙产物的清单） */
export const ALL_TILES = Object.freeze(
  [...new Set(NATIVE_BLOCK_TEXTURES.flatMap((b) => b.tiles))].sort(),
);

export function tileOutputPath(tile) {
  return path.join(TEXTURES_DIR, `${tile}.png`);
}

/**
 * 绘制参数表（从上游逐条提取，**改这里就等于改烘焙输入**）。
 * 每项 = 一个 tile 的画法描述，bake 脚本按 kind 派发。
 */
export const PAINT_SPECS = Object.freeze({
  // ⚠️ `op:'copy'` = 直接用 vanilla 原字节（不做任何着色）。与程序化画法**互斥**：
  //   改回 `op:'torch'` 会静默退回旧程序化贴图（火焰在 y=3..6，与 mesher 的 uvRegion 不匹配）。
  native_torch: { op: 'copy', source: 'torch.png' },
  native_ladder: { op: 'ladder' },
  native_furnace_side: { op: 'furnaceSide' },
  native_furnace_top: { op: 'furnaceSide' },
  native_furnace_front: { op: 'furnaceFront' },
  native_furnace_lit: { op: 'furnaceLit' },
  native_table_top: { op: 'tableTop', base: '#a8854f' },
  native_table_side: { op: 'tableSide', base: '#9c7f4e' },
  native_table_front: { op: 'tableFront', base: '#9c7f4e' },
  native_planks_oak_base: { op: 'planks', base: '#9c7f4e' },
  native_dirt_base: { op: 'noiseTile', pal: ['#6b4a2f', '#7a5636', '#5d4028', '#83603d'], cells: 5, jitter: 0.5 },
  native_farmland: { op: 'farmland' },
  native_gravel: { op: 'noiseTile', pal: ['#7a7168', '#8d847b', '#675f57', '#998f85', '#56504a'], cells: 7, jitter: 0.9 },
  native_sandstone: { op: 'sandstone' },
  native_sandstone_top: { op: 'noiseTile', pal: ['#dbd3a0', '#e3dcb0', '#d1c894'], cells: 4, jitter: 0.3 },
  native_sandstone_bottom: { op: 'noiseTile', pal: ['#cfc592', '#c6bc88', '#d8cf9f'], cells: 4, jitter: 0.3 },
  native_pumpkin_side: { op: 'pumpkinSide' },
  native_pumpkin_top: { op: 'pumpkinTop' },
  native_pumpkin_face: { op: 'pumpkinFace' },
  native_pumpkin_lit: { op: 'pumpkinLit' },
  native_coal_ore: { op: 'ore', c1: '#2c2c2c', c2: '#171717' },
  native_snow: { op: 'noiseTile', pal: ['#f4fafa', '#fdffff', '#e8f2f2'], cells: 4, jitter: 0.2 },
  native_brown_mushroom: { op: 'mushroomBrown' },
  native_log_spruce: { op: 'logSide', dark: '#2e2113', light: '#4a3823' },
  native_log_spruce_top: { op: 'logTop', bark: '#3a2c19', wood: '#80603a' },
  native_planks_spruce: { op: 'planks', base: '#6b5030' },
  native_planks_birch: { op: 'planks', base: '#c6b77d' },
  native_sapling_oak: { op: 'sapling', c1: '#4d8f2a', c2: '#3e7a20' },
  native_sapling_birch: { op: 'sapling', c1: '#74a83e', c2: '#5f9230' },
  native_sapling_spruce: { op: 'sapling', c1: '#2e5b32', c2: '#234c27' },
  native_stone_base: { op: 'noiseTile', pal: ['#7e7e7e', '#878787', '#909090', '#9a9a9a'], cells: 5, jitter: 0.5 },
  ...Object.fromEntries([0,1,2,3,4,5,6,7].map((i) => [`native_wheat_${i}`, { op: 'wheat', stage: i }])),
});

/** 上游 mulberry32（逐位复刻，保证与上游同 seed 同像素序列） */
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 上游 Util.strSeed（FNV 风格逐字符散列） */
export function strSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 某 tile 的确定性随机源（与上游 `buildTileBitmap` 同 seed 口径） */
export function tileRand(tile) {
  return mulberry32(strSeed(`tile:${tile}`));
}

export function fileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * 烘焙输入指纹 = 绘制参数表 + 清单 + 上游源文件 sha256。
 * ⚠️ 已知盲区（项目既有教训）：只改烘焙**算法**而不动参数时指纹不变 ⇒ 靠产物契约测试兜住。
 */
export function nativeBlocksInputFingerprint() {
  const payload = JSON.stringify({ PAINT_SPECS, NATIVE_BLOCK_TEXTURES, TILE_SIZE });
  const parts = [crypto.createHash('sha256').update(payload).digest('hex')];
  // 上游文件可能不在（别人的机器）⇒ 缺失时记 'absent'，不 throw（check:data 要能跑）
  parts.push(fs.existsSync(UPSTREAM_TEXTURES) ? fileSha256(UPSTREAM_TEXTURES) : 'absent');
  // vanilla 源图（`op:'copy'` 项）也算指纹 —— 换了源图必须重烘
  for (const spec of Object.values(PAINT_SPECS)) {
    if (spec.op !== 'copy') continue;
    const f = path.join(VANILLA_SRC_DIR, spec.source);
    parts.push(fs.existsSync(f) ? fileSha256(f) : 'absent');
  }
  return { input: crypto.createHash('sha256').update(parts.join('|')).digest('hex') };
}

/** 16×16 RGBA 的均值（产物契约用） */
export function meanRgb(data) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;   // 透明像素不计入
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  return n ? [r / n, g / n, b / n].map((v) => +v.toFixed(2)) : [0, 0, 0];
}