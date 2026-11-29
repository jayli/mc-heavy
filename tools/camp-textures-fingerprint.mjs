// tools/camp-textures-fingerprint.mjs — 沙漠兵营贴图的烘焙参数、冻结均值与输入指纹
//
// 唯一权威（红线 1）：烘焙器 `bake-camp-textures.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。手法照 `stone-bricks-fingerprint.mjs`。
//
// 纯函数（切帧 / 均值）在 `camp-textures-parse.mjs`（零 node: 依赖），本模块 re-export
// 供 node 侧一站式 import；浏览器单测直接 import 那个纯函数模块。
//
// ⚠️ 本文件依赖 `node:fs` / `node:crypto` ⇒ **只在 node 侧使用**。
// `src/**` 与浏览器单测**绝不能** import 它（会解析失败 → 模块不加载 → 白屏）。
//
// 素材来源：PrismarineJS/minecraft-assets（本地 ~/jaylli/mc/minecraft-assets-1），
// 版本 1.20.2。这是 MC 本体资产的提取，与建筑蓝图上游 MineColonies 是两条独立来源链
// （详见 assets/desert-camp/src/README.md）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export { frameAt, meanRgb } from './camp-textures-parse.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * 烘焙输入目录。
 *
 * ⚠️ **必须在 `assets/desert-camp/src/` 而不是 `assets/textures/`**：
 * `build-atlas` 递归扫描后者，`campfire_log_lit`（16×64）与 `campfire_fire`（16×128）
 * 会各变成一个被降到 128×128 的巨型 tile（`LARGE_TILE=128`），
 * 且 `tests/atlas.spec.mjs` 的「tile 数 ≡ PNG 数」断言会同时红。
 */
export const CAMP_SRC_DIR = path.join(ROOT, 'assets', 'desert-camp', 'src', 'textures');
/** 产物目录（世界 atlas 会扫这里） */
export const CAMP_OUT_DIR = path.join(ROOT, 'assets', 'textures');
/** 伴生 meta（尺寸 / 均值 / 帧号 / 指纹），`check:data` 读它判过期 */
export const CAMP_META = path.join(CAMP_OUT_DIR, 'desert_camp_textures.meta.json');

/** 目标 tile 边长（与 atlas 里普通方块同口径） */
export const CAMP_TILE_SIZE = 16;

/**
 * 上游素材版本 —— **进指纹**。
 *
 * 蓝图 `mcversion=3465` = MC 1.20.1，1.20.2 是本地可得的最接近版本。
 * 实测与 26.1 的关键贴图逐字节不同但均值色距 ≤1（同美术微调）。
 * 换版本而不重烘 = 静默过期，门禁比这个值。
 */
export const CAMP_ASSETS_VERSION = '1.20.2';

/**
 * 29 张产物的定义 —— **唯一权威**。
 *
 * `frame` 是动画条取第几帧：只有 `campfire_log_lit`（源 16×64 / 4 帧）与
 * `campfire_fire`（源 16×128 / 8 帧）是动画条，都取第 0 帧（营火静态点燃态，
 * 设计稿 §4.6 有意偏离）。其余 27 张源已是 16×16，frame 恒 0。
 *
 * ⚠️ 均值必须按**切帧后**的图算：整条均值与第 0 帧均值不同
 * （log_lit 整条 110.8594/88.4482/54.4355 vs 第 0 帧 108.3477/85.1250/52.4180），
 * 用错会让门禁恒红。
 */
export const CAMP_TEXTURES = Object.freeze({
  // ---- 砂岩系 5 张（新增方块用；用户裁定「不改色」，保留原版配色）----
  sandstone: Object.freeze({ source: 'sandstone.png', out: 'sandstone.png', frame: 0 }),
  sandstone_top: Object.freeze({ source: 'sandstone_top.png', out: 'sandstone_top.png', frame: 0 }),
  sandstone_bottom: Object.freeze({ source: 'sandstone_bottom.png', out: 'sandstone_bottom.png', frame: 0 }),
  cut_sandstone: Object.freeze({ source: 'cut_sandstone.png', out: 'cut_sandstone.png', frame: 0 }),
  chiseled_sandstone: Object.freeze({ source: 'chiseled_sandstone.png', out: 'chiseled_sandstone.png', frame: 0 }),
  // ---- 门 4 张 ----
  oak_door_top: Object.freeze({ source: 'oak_door_top.png', out: 'oak_door_top.png', frame: 0 }),
  oak_door_bottom: Object.freeze({ source: 'oak_door_bottom.png', out: 'oak_door_bottom.png', frame: 0 }),
  spruce_door_top: Object.freeze({ source: 'spruce_door_top.png', out: 'spruce_door_top.png', frame: 0 }),
  spruce_door_bottom: Object.freeze({ source: 'spruce_door_bottom.png', out: 'spruce_door_bottom.png', frame: 0 }),
  // ---- 活板门 1 张 ----
  oak_trapdoor: Object.freeze({ source: 'oak_trapdoor.png', out: 'oak_trapdoor.png', frame: 0 }),
  // ---- 梯子 1 张（P1 Task 2 补：P0 当时判它可复用 procedural/handrail，
  //      但那是木杆图不是梯级图 ⇒ 改用原版 ladder）----
  ladder: Object.freeze({ source: 'ladder.png', out: 'ladder.png', frame: 0 }),
  // ---- 土路 / 砂砾 / 粗土 4 张（P1 Task 4 补：P0 当时判它们可复用近似图
  //      （dirt_podzol / stone_diorite），但那不是原版材质 ⇒ 改用真图）----
  coarse_dirt: Object.freeze({ source: 'coarse_dirt.png', out: 'coarse_dirt.png', frame: 0 }),
  gravel: Object.freeze({ source: 'gravel.png', out: 'gravel.png', frame: 0 }),
  dirt_path_side: Object.freeze({ source: 'dirt_path_side.png', out: 'dirt_path_side.png', frame: 0 }),
  dirt_path_top: Object.freeze({ source: 'dirt_path_top.png', out: 'dirt_path_top.png', frame: 0 }),
  // ---- 桶 4 张 ----
  barrel_top: Object.freeze({ source: 'barrel_top.png', out: 'barrel_top.png', frame: 0 }),
  barrel_bottom: Object.freeze({ source: 'barrel_bottom.png', out: 'barrel_bottom.png', frame: 0 }),
  barrel_side: Object.freeze({ source: 'barrel_side.png', out: 'barrel_side.png', frame: 0 }),
  barrel_top_open: Object.freeze({ source: 'barrel_top_open.png', out: 'barrel_top_open.png', frame: 0 }),
  // ---- 工作台 3 张 ----
  crafting_table_top: Object.freeze({ source: 'crafting_table_top.png', out: 'crafting_table_top.png', frame: 0 }),
  crafting_table_side: Object.freeze({ source: 'crafting_table_side.png', out: 'crafting_table_side.png', frame: 0 }),
  crafting_table_front: Object.freeze({ source: 'crafting_table_front.png', out: 'crafting_table_front.png', frame: 0 }),
  // ---- 熔炉 4 张 ----
  furnace_top: Object.freeze({ source: 'furnace_top.png', out: 'furnace_top.png', frame: 0 }),
  furnace_side: Object.freeze({ source: 'furnace_side.png', out: 'furnace_side.png', frame: 0 }),
  furnace_front: Object.freeze({ source: 'furnace_front.png', out: 'furnace_front.png', frame: 0 }),
  furnace_front_on: Object.freeze({ source: 'furnace_front_on.png', out: 'furnace_front_on.png', frame: 0 }),
  // ---- 营火 3 张（后两张是动画条，取第 0 帧）----
  campfire_log: Object.freeze({ source: 'campfire_log.png', out: 'campfire_log.png', frame: 0 }),
  campfire_log_lit: Object.freeze({ source: 'campfire_log_lit.png', out: 'campfire_log_lit.png', frame: 0 }),
  campfire_fire: Object.freeze({ source: 'campfire_fire.png', out: 'campfire_fire.png', frame: 0 }),
  // ---- 靶子 2 张 ----
  target_top: Object.freeze({ source: 'target_top.png', out: 'target_top.png', frame: 0 }),
  target_side: Object.freeze({ source: 'target_side.png', out: 'target_side.png', frame: 0 }),
  // ---- 南瓜 3 张 ----
  pumpkin_top: Object.freeze({ source: 'pumpkin_top.png', out: 'pumpkin_top.png', frame: 0 }),
  pumpkin_side: Object.freeze({ source: 'pumpkin_side.png', out: 'pumpkin_side.png', frame: 0 }),
  pumpkin_stem: Object.freeze({ source: 'pumpkin_stem.png', out: 'pumpkin_stem.png', frame: 0 }),
});

/**
 * 产物目标均值（不透明像素口径 alpha≥8，**切帧后**）—— 实测冻结。
 *
 * 这些数字是从入库素材算出来的，不是拍的：换素材或改切帧参数后必须重算
 * （烘焙器与门禁都会比，偏差 >0.05/通道即红）。
 */
export const CAMP_TARGET_MEAN = Object.freeze({
  sandstone: Object.freeze([216.4336, 203.2578, 155.8359]),
  sandstone_top: Object.freeze([223.8398, 214.1992, 170.3359]),
  sandstone_bottom: Object.freeze([215.6836, 202.0508, 154.1914]),
  cut_sandstone: Object.freeze([217.8086, 206.4453, 159.8125]),
  chiseled_sandstone: Object.freeze([216.2227, 202.9844, 155.4180]),
  oak_door_top: Object.freeze([140.6442, 110.8173, 66.0625]),
  oak_door_bottom: Object.freeze([138.7266, 108.1406, 62.3828]),
  spruce_door_top: Object.freeze([106.4766, 80.4531, 48.6563]),
  spruce_door_bottom: Object.freeze([105.8672, 80.3828, 48.8633]),
  oak_trapdoor: Object.freeze([124.9045, 99.4455, 56.7182]),
  ladder: Object.freeze([124.6528, 96.6528, 54.6806]),
  coarse_dirt: Object.freeze([119.4453, 85.6016, 59.3984]),
  gravel: Object.freeze([131.9336, 127.4609, 126.5039]),
  dirt_path_side: Object.freeze([136.5333, 101.0750, 66.5625]),
  dirt_path_top: Object.freeze([148.2930, 121.6953, 65.3281]),
  barrel_top: Object.freeze([134.5156, 100.5391, 58.4961]),
  barrel_bottom: Object.freeze([115.5781, 85.4219, 48.8477]),
  barrel_side: Object.freeze([107.8750, 81.3125, 50.1641]),
  barrel_top_open: Object.freeze([92.5156, 67.5625, 34.2344]),
  crafting_table_top: Object.freeze([119.7813, 73.2422, 42.4453]),
  crafting_table_side: Object.freeze([128.5781, 102.6172, 63.1992]),
  crafting_table_front: Object.freeze([129.2344, 105.5586, 70.3359]),
  furnace_top: Object.freeze([110.3711, 109.7305, 109.7305]),
  furnace_side: Object.freeze([120.6172, 120.0781, 120.0781]),
  furnace_front: Object.freeze([91.7305, 91.2461, 91.2461]),
  furnace_front_on: Object.freeze([121.0664, 112.8555, 93.6758]),
  campfire_log: Object.freeze([79.4471, 74.5433, 67.6538]),
  campfire_log_lit: Object.freeze([108.3477, 85.1250, 52.4180]),
  campfire_fire: Object.freeze([222.6115, 166.1655, 65.9640]),
  target_top: Object.freeze([226.3828, 170.3164, 157.8047]),
  target_side: Object.freeze([229.2109, 176.2266, 168.0625]),
  pumpkin_top: Object.freeze([198.1016, 118.7344, 24.4609]),
  pumpkin_side: Object.freeze([195.5391, 114.8242, 24.1758]),
  pumpkin_stem: Object.freeze([154.1143, 154.1714, 154.1143]),
});

/**
 * 产物不透明格数（alpha≥8）—— 实测冻结。
 *
 * ⚠️ **这是均值之外的第二条内容级判据**：均值相同但透明区形状变了（例如换了导出工具
 * 让边缘抗锯齿像素数变化）时，均值可能仍在 0.05 容差内，而不透明格数会立刻不符。
 * 大部分图是 256（全不透明），少数有镂空：
 * oak_door_top 208 / oak_trapdoor 220 / campfire_log 208 / campfire_fire 139 / pumpkin_stem 35。
 */
export const CAMP_OPAQUE_CELLS = Object.freeze({
  sandstone: 256, sandstone_top: 256, sandstone_bottom: 256,
  cut_sandstone: 256, chiseled_sandstone: 256,
  oak_door_top: 208, oak_door_bottom: 256,
  spruce_door_top: 256, spruce_door_bottom: 256,
  oak_trapdoor: 220,
  ladder: 144,
  coarse_dirt: 256, gravel: 256, dirt_path_side: 240, dirt_path_top: 256,
  barrel_top: 256, barrel_bottom: 256, barrel_side: 256, barrel_top_open: 256,
  crafting_table_top: 256, crafting_table_side: 256, crafting_table_front: 256,
  furnace_top: 256, furnace_side: 256, furnace_front: 256, furnace_front_on: 256,
  campfire_log: 208, campfire_log_lit: 256, campfire_fire: 139,
  target_top: 256, target_side: 256,
  pumpkin_top: 256, pumpkin_side: 256, pumpkin_stem: 35,
});

/** 源图完整路径 */
export function campSourcePath(name) {
  return path.join(CAMP_SRC_DIR, CAMP_TEXTURES[name].source);
}
/** 产物完整路径 */
export function campOutputPath(name) {
  return path.join(CAMP_OUT_DIR, CAMP_TEXTURES[name].out);
}
/** 产物在 atlas 里的 tile 名（build-atlas 用相对 assets/textures/ 的路径作键） */
export function campTileName(name) {
  return CAMP_TEXTURES[name].out.replace(/\.png$/, '');
}

/** 文件 sha256 */
export function fileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * 输入指纹：源图字节 + 版本号 + 全部烘焙参数 + 冻结均值 + 不透明格数。
 *
 * ⚠️ **版本号必须进指纹**：换 minecraft-assets 版本（1.20.2 → 别的）而不重烘 = 静默过期。
 * ⚠️ **frame 必须进指纹**：改取帧号产物图案会整体换一帧，而尺寸/色数可能看着正常。
 * ⚠️ **不透明格数进指纹**：它是均值之外的第二条内容级判据（见 CAMP_OPAQUE_CELLS 注释）。
 *
 * 已知盲区（与既有烘焙产物同口径）：只改**算法实现**而不动参数/素材时指纹不变 ——
 * 那类回归靠尺寸 / 均值 / 不透明格数三条内容级判据兜住。
 */
export function campTexturesInputFingerprint() {
  const parts = [`tile:${CAMP_TILE_SIZE}`, `version:${CAMP_ASSETS_VERSION}`];
  const sources = {};
  for (const [name, def] of Object.entries(CAMP_TEXTURES)) {
    const src = campSourcePath(name);
    const sha = fs.existsSync(src) ? fileSha256(src) : 'missing';
    sources[name] = sha;
    parts.push(`${name}:${def.source}:${def.out}:frame=${def.frame}:${sha}`
      + `:mean=${CAMP_TARGET_MEAN[name].join(',')}:opaque=${CAMP_OPAQUE_CELLS[name]}`);
  }
  return {
    input: crypto.createHash('sha256').update(parts.join('|')).digest('hex'),
    sources,
  };
}