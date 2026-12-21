// tools/icon-fingerprint.mjs — 背包图标的输入指纹（§4.5.4 v1.26）
//
// **两个消费者共用同一份逻辑**（红线 1：指纹算法只有一份权威）：
//   - `tools/bake-icon-atlas.mjs` 烘焙时计算并写进 `assets/icons.json`
//   - `tools/check-data.mjs` 用当前源码重算并比对 → 不匹配即报「跑 npm run icons」
//
// 图标是**派生产物**，权威输入是 mesher 的几何 + faces-data 的贴图。改了其中一处却忘跑
// `npm run icons`，图标会**静默过期**（渲染旧形状/旧配色，肉眼看不出）—— 这正是
// v1.24 记录过的失效路径（改了 mesher 几何忘跑 atlas）。范围从 9 项扩到物品集合全量后更容易踩。
//
// node 侧模块（要读 PNG 文件），不进 src/，浏览器不消费。

import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATES } from '../src/mesh/mesher.js';
import { cubeQuads, ISO_RENDER_VERSION } from '../src/mesh/iso-icon.js';
import { getFaceTile } from '../src/voxel/faces-data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEX_DIR = path.join(__dirname, '..', 'assets', 'textures');

/** 贴图缓存（一张贴图被多个方块/多个面共用） */
const cache = new Map();

export function loadTex(tileName) {
  if (cache.has(tileName)) return cache.get(tileName);
  const file = path.join(TEX_DIR, `${tileName}.png`);
  if (!fs.existsSync(file)) throw new Error(`贴图文件不存在：${file}（tile ${tileName}）`);
  const png = PNG.sync.read(fs.readFileSync(file));
  cache.set(tileName, png);
  return png;
}

/**
 * 贴图内容哈希（FNV-1a 32bit，纯整数无依赖）。
 *
 * **必须进指纹**：只钉贴图名的话，「改了 PNG 内容但没动 faces-data 的映射」会漏掉 ——
 * 而这正是最常见的过期路径（换一张同名贴图）。实测确认过这个盲区。
 */
export function texHash(tileName) {
  const png = loadTex(tileName);
  let h = 0x811c9dc5;
  for (let i = 0; i < png.data.length; i++) {
    h ^= png.data[i];
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return (h >>> 0).toString(36);
}

/** 等轴测图标的三个可见面（与 iso-icon.js 的 VISIBLE_FACES 同口径） */
const VISIBLE_FACES = [0, 2, 4];

/**
 * 图标的 alpha 处理模式，**与烘焙脚本 `alphaModeOf()` 同一口径**（红线 1）。
 * 直接从 `cullMode` 派生 —— 不另立一份「哪些方块要透明」名单（那会与世界渲染漂移）。
 * @param {{cullMode?: string}} def
 * @returns {'opaque'|'cutout'|'blend'}
 */
function alphaModeOf(def) {
  const mode = def?.cullMode ?? 'opaque';
  if (mode === 'cutout') return 'cutout';
  if (mode === 'transparent') return 'blend';
  return 'opaque';
}

/**
 * **非实心方块保持平面贴图**（§4.5.4 v1.26，用户指定口径）：等轴测立方体对植被/水/云
 * 不合适 —— 植被贴图有透明像素（实测 `flower` 86% / `vine` 76%）、水/云无几何语义。
 *
 * 放在共享模块而非烘焙脚本内：`check-data.mjs` 重算指纹时必须用**同一份**清单
 * （红线 1），否则「改了一处忘了另一处」会让指纹比对得出错误结论。
 *
 * `mine_cart` 走平面路径采 mc-lite 手工图标 `Invicon_Minecart`（是**实体**不是方块，
 * mesher 无其几何模板 → 等轴测不适用）。
 *
 * **清单里有一项 `solid: true` 的例外**（`zombie_nest_alias_block`），别按「非实心」口径
 * 「修正」它 —— 它走平面的理由是另一类：**多方块结构的占位物品**。该物品在背包里代表
 * 一整个 38 方块的巢穴结构（放置走 `player.js` 的物品名路由，不会真的放进世界一格），
 * 立方体是错的表达。mc-lite 同口径：`ItemIconUtils.getCustomIconPath()` 把
 * `zombie_nest_alias_block` / `turret_alias_block` / `bed_alias_block` / `mine_cart`
 * 一起映射到手工图，**绕过** `HUD.generateIcon()` 的立方体生成。
 */
export const FLAT_BLOCKS = [
  'water', 'swamp_water', 'cloud', 'flower', 'short_grass', 'bush_grass', 'allium', 'azure_bluet',
  'dead_bush', 'oxeye_daisy', 'red_mushroom', 'vine', 'lilypad', 'mine_cart', 'hanging_lamp',
  'zombie_nest_alias_block', 'turret_alias_block',
  // native_ 非立方体项（批次一）：solid=false 的装饰方块必须走平面图，
  // 否则图标渲成一个坐方体（火把/梯子/小麦/树苗/蘑菇看不出是什么）。
  // ⚠️ native_snow_layer 不在此：它 solid=true，薄层仍走等轴测（与 sand_slab 同口径）。
  'native_torch', 'native_ladder', 'native_wheat',
  // 轨道（2026-12-04）：零厚度贴顶面薄片，等轴测会渲成一个看不出是什么的坐方体
  // （与梯子同口径）。⚠️ `sand_train_track_corner` 不在此 —— 它已进
  // `HIDDEN_FROM_INVENTORY`（自动连接代选形态，玩家不需要手动选弯轨），无图标。
  'sand_train_track',
  'native_sapling_oak', 'native_sapling_birch', 'native_sapling_spruce', 'native_brown_mushroom',
  // 飞地植被三件套（2026-12-02）：cross 双片几何，图标必须走平面图
  // （否则背包里渲成一个不透明立方体，看不出是蕨/花）。
  'native_fern', 'native_poppy', 'native_dandelion',
  // 轨道薄片（2026-12-04）：solid=false 的零厚度水平片 ⇒ 图标必须走平面图，
  // 否则等轴测立方体把轨道渲成一个不透明坐方体（看不出是轨道）。
  'sand_train_track', 'sand_train_track_corner',
  // 宫殿（2026-12-16）：非立方体装饰（花/珊瑚/海藻/灌木/灯笼）走平面图标
  'amethyst_cluster', 'brain_coral_fan', 'bubble_coral_fan', 'dead_brain_coral_fan', 'fire_coral_fan', 'horn_coral_fan', 'kelp', 'kelp_plant', 'lantern', 'lilac', 'peony', 'rose_bush', 'sea_pickle', 'seagrass', 'tube_coral',
  // 花盆 / 盆栽（2026-12-16 用户裁定）：等轴测渲出来是变形的小立体，不自然 ——
  // 像 seagrass 一样直接展示平面侧面贴图（face0 tile）。
  'flower_pot', 'potted_azure_bluet', 'potted_blue_orchid', 'potted_cherry_sapling',
  'potted_flowering_azalea_bush', 'potted_red_tulip',
  // 引线（2026-12-16）：零厚度水平片 ⇒ 平面图标（同轨道）。开关是 box 走等轴测，不在此。
  'power_wire',
  // 修仙山庄（2026-12-21）：花/蕨/杜鹃/兰花/竹/盆栽非立方体 ⇒ 平面图标
  'fern', 'azalea', 'flowering_azalea', 'blue_orchid', 'bamboo', 'potted_fern',
];

/** 平面路径方块名 → 手工图标 tile（其余走 faces-data 的 face 0） */
export const FLAT_ICON_TILE = {
  mine_cart: 'Invicon_Minecart',
  // ☠️ 轨道的 face0 是 `sand`（faces-data:136）—— 直接走缺省会烘出一块**不透明沙子立方体**
  //   （实测：图标 16×16 降采样全 '#'）。轨道贴图在 **face2**（顶面）⇒ 必须显式指定。
  sand_train_track: 'sand_train_track',
};

/**
 * 平面图标的**采样旋转**（顺时针度数，只支持 0/90/180/270）。
 *
 * 用户 2026-12-04：轨道图标「最好是横着的，梯子方块是竖着的」。
 * 源图 `sand_train_track.png` 实测是**竖**向（alpha 两条竖线在 x=2,3 / x=12,13）
 * ⇒ 图标采样转 90° 得横轨。世界里的几何与 UV **不变**（只动背包图标）。
 *
 * ☠️ **必须同时进指纹**（`fingerprint()` 的 flat 分支）：指纹要覆盖「烘焙读了什么 + 怎么铺」，
 *   否则改旋转角度不重烘 = 静默过期（同 `ISO_RENDER_VERSION` 那条教训）。
 */
export const FLAT_ICON_ROTATE = { sand_train_track: 90 };

/**
 * 算某方块的指纹（自动判定平面/等轴测路径）。两个消费者共用的入口。
 * @param {string} name 方块名
 * @param {{geometry?: string}} def BLOCKS 条目
 * @returns {string} 指纹串
 */
export function iconFingerprintFor(name, def) {
  return fingerprint(name, def, FLAT_BLOCKS.includes(name));
}

/**
 * 平面路径实际采样哪张贴图。**必须与烘焙脚本 `bakeFlatIcon()` 的取图口径完全一致** ——
 * 否则指纹会算错输入：
 *   - 假阳：改一张指纹算了、但烘焙没用的贴图（实测踩过：改 `stone.png` 误报 mine_cart 过期，
 *     因为 faces-data 里 `mine_cart` 的 face0 是 `stone`）
 *   - 假阴：改一张烘焙实际用了、但指纹没算的贴图（更危险 —— `Invicon_Minecart.png`
 *     变了图标会静默过期而门禁放行）
 */
function flatTile(name) {
  return FLAT_ICON_TILE[name] ?? getFaceTile(name, 0);
}

/**
 * 计算某方块的输入指纹。
 *
 * 指纹 = 该方块的**全部实际输入**（与烘焙脚本读的东西一一对应）：
 *   - 等轴测路径：几何模板（名称 + quad 数 + **顶点序列**）+ 三个可见面的贴图名与**内容哈希**
 *   - 平面路径：`flatTile(name)` 的贴图名与**内容哈希**（平面只采一张，无逐面语义）
 *
 * 为什么用指纹而非颜色比对：指纹是**精确**判定（任一输入变了必不匹配），不依赖阈值调参；
 * 颜色启发式会有假阴（改了一张贴图但主色恰好相近）与假阳（同贴图不同采样点）。
 *
 * @param {string} name 方块名
 * @param {{geometry?: string}} def BLOCKS 条目（取 geometry 字段）
 * @param {boolean} flat 是否走平面路径（非实心方块保持平面贴图）
 * @returns {string} 指纹串
 */
export function fingerprint(name, def, flat) {
  const parts = [];
  // **渲染算法版本必须进指纹**（v1.29）：指纹只覆盖“烘焙读了什么”（几何 + 贴图内容），
  // 覆盖不到“怎么铺”。改重心插值 / alpha 传播 / 超采样后，同一份输入会烘出完全不同的
  // 像素（实测 v1.29 的重心修正让 114 个等轴测图标**全部逐像素变化**）—— 若指纹不变，
  // “改了算法忘重烘”就是静默过期（玩家一直看到旧图标，而门禁放行）。
  parts.push(`rv:${ISO_RENDER_VERSION}`);
  if (flat) {
    // 平面路径：只采 flatTile(name) 这一张（与 bakeFlatIcon 同口径）
    const tile = flatTile(name) ?? '';
    parts.push(`flat;t:${tile}${tile ? `#${texHash(tile)}` : ''}`);
    // 旋转角度进指纹（否则改角度不重烘 = 静默过期，同 ISO_RENDER_VERSION 那条教训）
    parts.push(`rot:${FLAT_ICON_ROTATE[name] ?? 0}`);
    return parts.join(';');
  }
  // alpha 处理模式进指纹：opaque / cutout / blend 会烘出不同 alpha（透明与否）
  parts.push(`alpha:${alphaModeOf(def)}`);
  const quads = (def?.geometry && TEMPLATES[def.geometry]) || cubeQuads();
  parts.push(`geom:${def?.geometry ?? 'cube'}`);
  parts.push(`quads:${quads.length}`);
  // 顶点序列进指纹：几何改了（哪怕 quad 数不变）也能抓到
  // quad 级 tile 覆盖（q.tile）也进指纹：把手贴图名 + 内容哈希（改贴图必过期）
  // quad 级 `iconOutline`（2026-12-19）也进指纹：加上/去掉图标描边标记必须重烘，
  //   否则“标记改了忘重烘”= 静默过期（玩家看到的还是无把手轮廓的旧图标）。
  for (const q of quads) {
    parts.push(`f${q.face}:`
      + (q.tile ? `tile:${q.tile}#${texHash(q.tile)};` : '')
      + (q.iconOutline ? 'outline;' : '')
      + q.v.map((p) => p.join(',')).join('|'));
  }
  // 三个可见面的贴图名 + 内容哈希（逐面采样 → 任一面改贴图都会让图标过期）
  for (const face of VISIBLE_FACES) {
    const tile = getFaceTile(name, face) ?? '';
    parts.push(`t${face}:${tile}${tile ? `#${texHash(tile)}` : ''}`);
  }
  return parts.join(';');
}
