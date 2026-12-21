// src/gen/structures/apply.js — 结构注入：fillColumn 之后、光照之前叠加结构方块（设计文档 §4.2）
// 地形整形（地标 elif 链，mc-lite 列循环优先级 city > pyramid > island > plainLand > snowLand > fm）
// + JSON 结构光栅化（城市建筑 / 海岛塔 / 平地金字塔岛，按 AABB 裁剪到本 column）。
// 树木/植被 M2-3 追加。Worker 同构：本文件不得 import three。
import { generateHeight, generateHeightForBiome } from '../terrain.js';
import { getBiome, seededRandom } from '../noise.js';
import { nativeBiomeOf, nativeHeightOf } from '../native-biome.js';
import {
  getPyramidInfo, generatePyramid, makeColumnSetter,
  getSnowLandInfo, generateSnowLand, snowLandSurfaceY,
  getFrozenMountainInfo, generateFrozenMountain, frozenMountainSurfaceY,
  getIslandInfo, generateIsland, generateIslandSandRing, islandSurfaceY,
  getPlainLandInfo, generatePlainLand,
  getCityInfo, generateCity, getCityFinalSurfaceY,
} from './landmarks.js';
import { getCitySurfaceY, isPointNearCityStructure } from './city-layout.js';
import { CITY_STRUCTURE_FOOTPRINT, ISLAND_SEA_LEVEL, SCATTER_FOOTPRINT } from './region-config.js';
import { preloadStructures, rasterizeStructure, GROUND_SUPPORT_TYPES, floorRowOf, loadStructure } from './structure-json.js';
import { applySkyStructures } from './sky-structures.js';
import { generateTree, rollVegetation, rollCityTree, PLAINS_EMPTY_SHARE } from './vegetation.js';
import { BLOCKS } from '../../voxel/blocks-data.js';
import {
  SCATTER_TYPES, SCATTER_STRIDE, CODE_GENERATED_SCATTER_TYPES,
  generateCodeHouse, generateCodeShip, inCityBounds,
} from './scatter.js';
import { SEA_Y, blockIndex, WORLD_MIN_Y } from '../../voxel/constants.js';
import { applyGiantTrees, loadGiantTrees, getGiantTreesSync } from './giant-trees.js';
import { applyAzaleaTrees, loadAzaleaTrees } from './azalea-trees.js';
import { PYRAMID_HALF, inGiantPyramidFootprint } from './giant-pyramid.js';
import { ARENA_HALF_X, ARENA_HALF_Z, ARENA_SUPPORT_MAX_DEPTH, inArenaFootprint } from './arena.js';
import {
  BURNING_ARENA_HALF, inBurningArenaFootprint,
} from './burning-arena.js';
import { BURNING_ARENA_VARIANTS } from './burning-arena-data.js';
import {
  RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z, inRuinedCitadelFootprint,
} from './ruined-citadel.js';
import { RUINED_CITADEL_VARIANTS } from './ruined-citadel-data.js';
import { JUNGLE_FORTRESS_HALF_X, JUNGLE_FORTRESS_HALF_Z, JUNGLE_FORTRESS_VARIANTS } from './jungle-fortress-data.js';
import {
  WILDEN_DEN_VARIANTS, WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z, WILDEN_DEN_FLOOR_ROW,
  WILDEN_DEN_HEIGHT,
} from './wilden-den-data.js';
import {
  noteWildenDenData, fillWildenDenPiers, inWildenDenVegZone, WILDEN_DEN_VEG_BAND,
  wildenDenGeometry,
} from './wilden-den-terrain.js';
import { wildenDenBaseY } from './wilden-den.js';
import {
  MYSTICAL_SITE_VARIANTS, MYSTICAL_SITE_HALF_X, MYSTICAL_SITE_HALF_Z, MYSTICAL_SITE_FLOOR_ROW,
  MYSTICAL_SITE_HEIGHT, MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX,
} from './mystical-site-data.js';
import {
  noteMysticalSiteData, fillMysticalSitePiers, inMysticalSiteVegZone,
  MYSTICAL_SITE_VEG_BAND, mysticalSiteGeometry,
} from './mystical-site-terrain.js';
import { mysticalSiteBaseY, inMysticalSiteFootprint } from './mystical-site.js';
import {
  HEDGE_MAZE_VARIANTS, HEDGE_MAZE_HALF_X, HEDGE_MAZE_HALF_Z, HEDGE_MAZE_FLOOR_ROW,
  HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
} from './hedge-maze-data.js';
import {
  noteHedgeMazeData, fillHedgeMazePiers, inHedgeMazeVegZone,
  HEDGE_MAZE_VEG_BAND, hedgeMazeGeometry,
} from './hedge-maze-terrain.js';
import { hedgeMazeBaseY, inHedgeMazeFootprint } from './hedge-maze.js';
import {
  CORNER_GUARD_VARIANTS, CORNER_GUARD_FLOOR_ROW, CORNER_GUARD_LOCAL_MAX,
} from './corner-guard-data.js';
import {
  noteCornerGuardData, fillCornerGuardPiers, cornerGuardGeometry,
} from './corner-guard-terrain.js';
import { cornerGuardBaseY } from './corner-guard.js';
import {
  END_CITY_VARIANTS, END_CITY_HALF_X, END_CITY_HALF_Z, END_CITY_FLOOR_ROW,
  END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z,
  END_CITY_VEG_BAND, END_CITY_SKIRT_BAND,
} from './end-city-data.js';
import {
  noteEndCityData, fillEndCityPiers, fillEndCitySkirt, inEndCityFootprint, inEndCityTerraform,
  inEndCityVegZone, endCityBlocksAt,
} from './end-city-terrain.js';
import {
  PALACE_VARIANTS, PALACE_HALF_X, PALACE_HALF_Z, PALACE_FLOOR_ROW, PALACE_VEG_BAND,
} from './palace-data.js';
import {
  notePalaceData, fillPalacePiers, inPalaceFootprint, inPalaceVegZone,
} from './palace-terrain.js';
import {
  noteXiuxianData, fillXiuxianPiers, inXiuxianFootprint, inXiuxianVegZone,
} from './xiuxian-terrain.js';
import {
  XIUXIAN_VARIANTS, XIUXIAN_HALF_X, XIUXIAN_HALF_Z, XIUXIAN_FLOOR_ROW, XIUXIAN_VEG_BAND,
  XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
} from './xiuxian-data.js';
import {
  computeMesaTopTrees, MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, MESA_TOP_TREE_TYPE,
} from './mesa-top-trees.js';
import { fillDesertMesa, inMesaFootprint, mesaSurfaceY } from './desert-mesa.js';
import {
  inJungleFortressTerraform, jungleFortressSurfaceYAt, fillJungleFortressPiers,
  fillJungleFortressSkirt, noteJungleFortressData, jungleFortressVegIndex,
  JUNGLE_FORTRESS_SLOPE_BAND,
} from './jungle-fortress-terrain.js';
import { TARN_ZONE_RADIUS, snowLandSuppressedByTarn, TARN_CLOUD_MIN_Y } from './tarn-zone.js';
import { fillTarnPlateau, tarnSnowCap, tarnPlantAt } from './tarn-terrain.js';
import { rasterizeAltar, ALTAR_ARM_LENGTH } from './tarn-altar.js';
import { inShallowTarnFootprint } from './shallow-water-tarns.js';
import { inEnclaveRadius, snowLandSuppressedByEnclave } from './enclave-zone.js';
import { fillEnclave, enclaveSurfaceY } from './enclave-terrain.js';
import { enclaveVegAt, enclaveVegTreeChance } from './enclave-vegetation.js';
import { rasterizeShallowTarnBridge } from './shallow-water-bridge.js';
import { rasterizeMedievalShip } from './medieval-ship.js';
import { MEDIEVAL_SHIP_VARIANTS } from './medieval-ship-data.js';
import { SHALLOW_TARN_VARIANTS } from './shallow-water-tarn-data.js';
import {
  fillShallowTarnBasin, rasterizeShallowTarnPlatforms, paintShallowTarnGrass,
  plantShallowTarnGrass,
} from './shallow-water-terrain.js';
import { KIT_VARIANTS, KIT_METRICS } from './cloudland-kit-data.js';

/** 城市 placement 用到的 JSON 结构（GEN 携带城市布局时预载）+ 植被树 JSON */
const CITY_STRUCTURE_TYPES = [
  'castle', 'bigHouse', 'regularHouse1', 'desertTempleTube', 'boxHouse', 'desertVillage',
  'doubleTower', 'treeTower', 'junglePyramid', 'pyramidIsland', 'smallHouse', 'treeHouse',
  'uglyHouse', 'whiteTower', 'woodHouse', 'gate', 'tank', 'tower',
  'birchTree', 'birchTreeWithSnow',
];

/**
 * 代码生成撒布类型的光栅化入口（无 JSON，几何由函数直接写方块）。
 *
 * 统一签名 `(x, y, z, setBlock, seed)` —— `generateCodeShip` 不吃 `seed`（mc-lite 的 ship
 * 几何不含 `Math.random`，天然确定性），多余实参被忽略，故两者可共用同一调用点。
 */
const CODE_GENERATORS = Object.freeze({
  house: generateCodeHouse,
  ship: generateCodeShip,
});

/**
 * 植被扫描外扩（树冠半径 ≤ 3）。阶段 3 的扫描窗口与阶段 2.8 巨树的「旧植被覆盖窗口」共用这一个值
 * （单一权威：两处各写一份会漂移出「旧树冠游离在巨树边缘」的缺陷）。
 */
const VEGETATION_EXT = 3;

// ==================== 丛林要塞空地植被（v3.13b，用户 2026-11-18）====================
//
// 用户：「丛林要塞只有建筑没有树就很奇怪，请你在丛林要塞的空地上面植树，高低不同的树，
//       密度同森林的树一样，不要让丛林要塞的平地里光秃秃的」
//       「而且空地上要有草，矮草和高草都放置一些」「过渡带也要有树」。
//
// ## 为什么密度/树种/高度全部转调 `rollVegetation(…, 'FOREST', …)`
// 用户要「密度同森林一样」+「高低不同」。FOREST 分支本身就已经是：
//   · 树 3.966%（实测 296,346 格采样）：`big` 81.9%（**h = 6 + rand×8 ⇒ 6~13 格，天然高低不同**）
//     + `big+birch_log` 9.1% + `birchTree` 9.0%（产物 7 格高）；
//   · 单格植物 4.159%：azure_bluet / oxeye_daisy / red_mushroom / dead_bush。
// 自己写一套密度或树种就会与森林漂移（红线 1：同一事实不抄第二份）。
//
// ## 草：矮草 short_grass + 高草 bush_grass
// FOREST 分支**不产草**（它只产花/蘑菇/枯枝），故草要另加两档，
// 密度对齐 PLAINS 的既有口径（short_grass 5% / bush_grass 5%，后者阈值除空档占比）。
// 盐用 1045/1046（程序化扫描确认：1043/1044 已被 v3.12 占，1045 起空闲）。
//
// ## 范围：整形区（占地 + 缓坡带），只种在「结构未占用的空地」上
// ⚠️ 用户明确「过渡带也要有树」⇒ 范围是**整形区**不是占地。
// ⚠️ 必须判「该列结构未占用」：否则树会长进墙里/屋顶上（穿模）。

/** 空地植被的盐（程序化扫描确认空闲：1043/1044 已被 v3.12 的 bush_grass/草配色占） */
export const JF_GRASS_SALT = 1045;
export const JF_BUSH_SALT = 1046;
/**
 * 树密度稀疏抽签的盐（v3.13e，程序化扫描确认 1047 空闲；
 * 扫描时必需解析 `seed + 常量名` 形式，只匹字面量会误判 1045/1046 也空闲）。
 */
export const JF_TREE_THIN_SALT = 1047;
/**
 * 树密度保留比例（v3.13e 用户：「丛林要塞里的树密度过于高了，密度减半」）。
 *
 * ⚠️ **只在本结构分支稀疏，不改 `rollVegetation` 的 FOREST 概率**：
 *    后者是全地图森林的共享权威，改它会把世界各处森林一起砍半（超出请求范围）。
 * ⚠️ **只降树，不降草/花**：用户只说树密度高。
 * ⚠️ 用**独立盐的逐列抽签**而不是「隔一列种一棵」：后者会在地图上留下规则条纹。
 */
export const JF_TREE_KEEP_SHARE = 0.5;

/**
 * 该列的树是否保留（单一权威：生产代码与单测共用，避免第二份判据漂移）。
 * @returns {boolean}
 */
export function jfTreeKept(wx, wz, seed) {
  return seededRandom(wx, wz, seed + JF_TREE_THIN_SALT) < JF_TREE_KEEP_SHARE;
}

/**
 * 该**格**能不能长植被（v3.13d 定稿）。
 *
 * 用户裁定的让位语义：「树叶的位置被城堡方块占位了，这时才让位」⇒ **逐格**判。
 * 但「产物里是 air」不等于「可以长树」—— 分三种情形：
 *   ① 产物该格是**实心** ⇒ 让位（渲染要塞方块）；
 *   ② 产物该格是**显式 air** 且**上方有屋顶** ⇒ 那是**室内房间**，不得长树
 *      （实测：不判屋顶会让 28/205 个房间格被树叶/树干填掉 ⇒ 地牢里长树）；
 *   ③ 产物该格是 air 且**上方直通天空**，或产物根本未覆盖 ⇒ 室外，可长。
 *
 * ⚠️⚠️ **不得用列级判据**（用户两次报「树叶被切割」的根因）：
 * 列级判据把矮墙/台阶列的**高处室外空气**也禁写 ⇒ 树冠被垂直切一刀
 * （实测误杀 3837 格 / 5.56%，真占位仅 503 格）；树干落点用列级则会让 313 棵树整棵不生成。
 *
 * ⚠️ `ny` 是**产物局部 y**（已归一化，最低点=1），不是世界 y：
 *    调用方必须用 `wy - anchor.floorY + floorRow` 换算（与阶段 2.95 光栅化同口径）。
 *
 * @param {Map<string,string>} cellType 产物非空气格索引
 * @param {Map<string,number>} roofTop 每列最高实心格的 ny（判「上方有无屋顶」）
 * @param {Set<string>} [roomAir] 地下房间/竖井的 air 格（v3.18）
 */
function jfCellFreeAt(px, ny, pz, cellType, roofTop, roomAir) {
  const key = `${px},${ny},${pz}`;
  if (cellType.has(key)) return false;                      // ① 真占位 ⇒ 让位
  // ①b **地下房间/竖井的 air ⇒ 让位**（v3.18）：
  //    抬升后露天竖井会高出自然地表，旧判据把它当「室外空地」⇒ 草/树干长进坑口
  //    （实测 seed 4242 有 9 格竖井被 short_grass/bush_grass/wood/dead_bush 填掉）。
  //    用户要的是「露天坑」，不是「坑里长草」⇒ 这一格属建筑内部，让位。
  if (roomAir && roomAir.has(key)) return false;
  const top = roofTop.get(`${px},${pz}`);
  if (top !== undefined && ny < top) return false;          // ② 屋顶下方 ⇒ 室内
  return true;                                             // ③ 室外 / 未覆盖
}

/**
 * 该位置是否可种**树干**：**逐格**判树干那一格有没有被要塞占位（v3.13d）。
 *
 * ⚠️⚠️ **不得用列级判据**（v3.13c 只改了树冠、漏了这里，用户第二次报同一症状）：
 * 列级判据把「贴着墙但树干格是空气」的树**整棵挡掉** ⇒ 邻居树的树冠伸过来时
 * 被「缺一棵树」的空洞切平 —— 画面上与「树冠被切」一模一样。
 * 实测（seed 12345）：抽签命中 1334 棵，列级判据只种 912 棵，**422 棵被挡**；
 * 其中 **313 棵的树干格完全是空气**（纯误挡），它们的树冠本能填 **21644 格**叶。
 *
 * ⚠️ 树干只需判**它自己那一格**：树干上方的格由 `jfVegSetter` 逐格守（同口径）。
 *    若树干中段的某格被要塞占位，那一格让位、上下继续长（用户要的「只在占位格让位」）。
 */
function jfTreePlantableAt(px, ny, pz, cellType, roofTop, roomAir) {
  return jfCellFreeAt(px, ny, pz, cellType, roofTop, roomAir);
}

/**
 * 植被专用 setBlock 包装：**只在要塞真占位的那一格让位**（v3.13c）。
 *
 * 为什么需要它：树冠跨 column 写入（`generateTree` 逐格调 setBlock），
 * 而树干可能在空地、树冠伸到隔壁墙上。在写入口拦一道，既保住密度又不穿模。
 *
 * ⚠️⚠️ **必须逐格判（`jfCellFreeAt`），不得用列级 `jfPlantableAt`**：
 * 后者会把矮墙列的**高处空气**也禁写 ⇒ 树冠贴墙那侧被垂直切割
 * （用户截图报的就是这个；实测误杀 3837 格 / 5.56%，真占位仅 503 格）。
 *
 * ⚠️ `floorRow` 由调用方传入（`floorRowOf('jungleFortress')`，唯一权威），
 *    不在此硬编码 13 —— 重烘改层时硬编码会静默错位。
 */
function jfVegSetter(setBlock, anchor, cellType, floorRow, roofTop, roomAir) {
  return (wx, y, wz, name, meta = 0) => {
    const ny = y - anchor.floorY + floorRow;
    if (!jfCellFreeAt(wx - anchor.wx, ny, wz - anchor.wz, cellType, roofTop, roomAir)) return;
    setBlock(wx, y, wz, name, meta);
  };
}

/**
 * Wilden Den 守卫用的树叶族名（从 BLOCKS 派生，不手写清单 —— 红线 1）。
 * 懒初始化：registry.idOf 要等 registry 就绪，故按 registry 缓存。
 */
const WD_LEAF_CACHE = new WeakMap();

/**
 * 锚点 baseY 的进程内缓存（按 "seed:wx:wz" 键）。
 *
 * ☠️ 为何必需：`wildenDenBaseY` 要遭产物的 1113 列，而植被守卫在**逐点热循环**里
 *   （管理区 ≈3000 点）。不缓存就是 3000×1113 次噪声采样，直接拖垮 GEN。
 *   它是**纯函数结果**（只依赖 seed/锚点/产物）⇒ 缓存安全，不是第二份权威。
 */
const WD_BASEY_CACHE = new Map();
function wdBaseYFor(anchor, seed, geo) {
  if (Number.isFinite(anchor.floorY)) return anchor.floorY;
  const key = `${seed}:${anchor.wx}:${anchor.wz}`;
  if (WD_BASEY_CACHE.has(key)) return WD_BASEY_CACHE.get(key);
  const v = wildenDenBaseY(anchor.wx, anchor.wz, seed, geo);
  if (WD_BASEY_CACHE.size >= 64) WD_BASEY_CACHE.delete(WD_BASEY_CACHE.keys().next().value);
  WD_BASEY_CACHE.set(key, v);
  return v;
}
function wdLeafIds(registry) {
  if (WD_LEAF_CACHE.has(registry)) return WD_LEAF_CACHE.get(registry);
  const ids = new Set();
  for (const b of BLOCKS) {
    if (!/leaves/.test(b.name)) continue;
    const id = registry.idOf(b.name);
    if (id) ids.add(id);
  }
  WD_LEAF_CACHE.set(registry, ids);
  return ids;
}

/**
 * Wilden Den 专用：树冠写入守卫（2026-12-02）。
 *
 * ☠️ **为何光抑制「基部在区内」不够**：树的基部可能在管理区外，
 *   而树冠（半径 ≤3）探进塔顶上方 —— 实测只抑制基部后仍有 115 片树叶穿顶。
 *   故逐格守：**任何落在「占地 AABB 内 + 塔顶以上」的树叶都不得写**。
 *   同丛林要塞 `jfVegSetter` 的手法（它拦的是树冠外溢到墙上）。
 */
function wdVegSetter(setBlock, anchor, colMaxNy, leafIds, registry) {
  return (wx, y, wz, name, meta = 0) => {
    const px = wx - anchor.wx, pz = wz - anchor.wz;
    if (Math.abs(px) <= WILDEN_DEN_HALF_X && Math.abs(pz) <= WILDEN_DEN_HALF_Z) {
      const id = registry.idOf(name);
      if (leafIds.has(id)) {
        const topNy = colMaxNy.get(`${px},${pz}`);
        const topY = topNy === undefined
          ? anchor.floorY + (WILDEN_DEN_HEIGHT - WILDEN_DEN_FLOOR_ROW)
          : anchor.floorY + (topNy - WILDEN_DEN_FLOOR_ROW);
        if (y > topY) return;   // 塔顶上方不得长叶
      }
    }
    setBlock(wx, y, wz, name, meta);
  };
}

/**
 * 神秘祭坛专用：树冠写入守卫（2026-12-02）。
 *
 * 与 `wdVegSetter` 同手法：区内的树已抑制，但**区外的树树冠会探进来**
 * ⇒ 逐格守：任何落在「占地 AABB 内 + 祭坛顶以上」的树叶都不得写。
 *
 * ☠️ 本结构占地用**真实本地区间 [−7,8]**而不是 ±HALF（偶数边长不对称）。
 */
function msVegSetter(setBlock, anchor, colMaxNy, leafIds, registry) {
  return (wx, y, wz, name, meta = 0) => {
    const px = wx - anchor.wx, pz = wz - anchor.wz;
    if (px >= MYSTICAL_SITE_LOCAL_MIN && px <= MYSTICAL_SITE_LOCAL_MAX &&
        pz >= MYSTICAL_SITE_LOCAL_MIN && pz <= MYSTICAL_SITE_LOCAL_MAX) {
      const id = registry.idOf(name);
      if (leafIds.has(id)) {
        const topNy = colMaxNy.get(`${px},${pz}`);
        const topY = topNy === undefined
          ? anchor.floorY + (MYSTICAL_SITE_HEIGHT - MYSTICAL_SITE_FLOOR_ROW)
          : anchor.floorY + (topNy - MYSTICAL_SITE_FLOOR_ROW);
        if (y > topY) return;   // 祭坛顶上方不得长叶
      }
    }
    setBlock(wx, y, wz, name, meta);
  };
}

/**
 * 树篱迷宫专用：树写入守卫（2026-12-03）。
 *
 * ☠️ **与妖巢/祭坛刻意不同：拦整个占地 AABB 内的任何 y，而不只是「顶以上」**。
 *   本轮自审实测：seed 88888 占地内有 **14 格** snow_leaves / snow_grass，
 *   位置在 ny=2（**通道层**，玩家脚位）与 ny=9。来源是占地**外**的雪原树
 *   （雪原中心 (358,-495)，与占地零重叠）—— `ctx.kind === 'snow'` 分支不判管理区，
 *   且树冠会外溢。只拦「顶以上的叶」拦不住 ny=2 那些。
 *
 * ☠️ **也不能只守叶 id**：`snow_grass` 不匹配 `/leaves/`，而它是雪原树的地表覆盖。
 *   故本守卫拦的是**全部树相关方块**（叶/干/雪草/仙人掌/枯枝）。
 *
 * ⚠️ **为何可以一律拦**：迷宫自带 1827 格树叶 + 2207 格草，它就是绿洲；
 *   占地内不需要任何外部植被。而区外（管理区外缘）仍照常长 —— 用户要的
 *   「周围有原生植被」不受影响。
 */
function hmVegSetter(setBlock, anchor, registry) {
  return (wx, y, wz, name, meta = 0) => {
    const px = wx - anchor.wx, pz = wz - anchor.wz;
    if (px >= HEDGE_MAZE_LOCAL_MIN && px <= HEDGE_MAZE_LOCAL_MAX &&
        pz >= HEDGE_MAZE_LOCAL_MIN && pz <= HEDGE_MAZE_LOCAL_MAX) {
      if (HM_TREE_BLOCK_NAMES.has(name)) return;   // 占地内一律不写树相关方块
    }
    setBlock(wx, y, wz, name, meta);
  };
}

/**
 * 树相关方块名（叶/干/雪原覆盖/沙漠植物）—— `hmVegSetter` 的拦截集合。
 *
 * ⚠️ **用名字而不是 id**：守卫拿到的 `name` 就是方块名，比逐次 idOf 更快（热路径）。
 * ⚠️ 从 BLOCKS 派生叶/干类（新增树叶方块自动覆盖），非叶类显式列出。
 */
const HM_TREE_BLOCK_NAMES = new Set([
  ...BLOCKS.filter((b) => /leaves|_log$|^wood$|^log$|sapling/.test(b.name)).map((b) => b.name),
  'snow_grass', 'cactus', 'dead_bush', 'vine', 'short_grass', 'bush_grass',
]);

/**
 * 神秘祭坛锚点 baseY 的进程内缓存（同 `wdBaseYFor` 理由）。
 * 本结构只 256 列（比妖巢 1113 小），但仍在逐植被点热循环里 ⇒ 同样缓存。
 */
const MS_BASEY_CACHE = new Map();
function msBaseYFor(anchor, seed, geo) {
  if (Number.isFinite(anchor.floorY)) return anchor.floorY;
  const key = `${seed}:${anchor.wx}:${anchor.wz}`;
  if (MS_BASEY_CACHE.has(key)) return MS_BASEY_CACHE.get(key);
  const v = mysticalSiteBaseY(anchor.wx, anchor.wz, seed, geo);
  if (MS_BASEY_CACHE.size >= 64) MS_BASEY_CACHE.delete(MS_BASEY_CACHE.keys().next().value);
  MS_BASEY_CACHE.set(key, v);
  return v;
}

/** AABB 相交判定余量（JSON 实测占地与 footprint 表最大偏差 1 格） */
const INTERSECT_MARGIN = 2;

/** placement AABB 是否与 column 相交 */
function placementIntersects(p, halfX, halfZ, cx, cz) {
  const minX = cx * 16, maxX = cx * 16 + 15, minZ = cz * 16, maxZ = cz * 16 + 15;
  return p.x + halfX + INTERSECT_MARGIN >= minX && p.x - halfX - INTERSECT_MARGIN <= maxX &&
         p.z + halfZ + INTERSECT_MARGIN >= minZ && p.z - halfZ - INTERSECT_MARGIN <= maxZ;
}

/**
 * 构建「pavilion 覆盖格」查询器（v2.2）。
 *
 * 供阶段 3 的城市树让路：pavilion 占地区（**真实包围盒 + `ext` 外扩**）内不长树。
 *
 * ⚠️ `ext` 传的值 = 树冠最大伸出量（`VEGETATION_EXT`）：基部在真实框外扩 `ext` 内的树，
 * 树冠都可能探进亭子。实测外扩 3 / 4 / 6 三档下「pavilion 真实框内外来树方块」都是 0 格
 * —— 说明 3 已经够用；再往外扩只会误删正常城市树（2 倍外扩直接让 `test-vegetation.js` 的
 * 城市树 fixture FAIL）。
 *
 * @param {Int32Array[]} arrs 本 column 查询域内全部撒布候选数组（cityScatter + outsideScatter）
 * @param {Set<Int32Array>} cityArrs 其中哪些是城市撒布（pavilion 只在城市撒布里）
 * @param {number} ext 外扩格数
 * @returns {{has:(wx:number,wz:number)=>boolean}} 查询器
 *
 * ⚠️ **必须在阶段 2.7 之后、阶段 3 之前调**，且只用已合并的 `scatterCandidates`（与光栅化
 * 消费同一份数组，不另算候选 —— 红线 1）。
 * ⚠️ 空集合时 `has` 恒 false，零开销（大多数 column 没有 pavilion）。
 * ⚠️ **只对 pavilion 做**：tallWell / flowerBed 占地内的树仍会穿（与修复前同），
 * 属既存行为，不在本需求范围内。
 */
function buildPavilionCovers(arrs, cityArrs, ext) {
  /** @type {Set<string>|null} 懒建：只有真遇到 pavilion 才分配 Set */
  let cells = null;
  for (const arr of arrs) {
    if (!cityArrs.has(arr)) continue;   // pavilion 只出现在城市撒布里
    for (let i = 0; i < arr.length; i += SCATTER_STRIDE) {
      if (SCATTER_TYPES[arr[i + 3]] !== 'pavilion') continue;
      const cx = arr[i], cz = arr[i + 2];
      const real = SCATTER_FOOTPRINT.pavilion.real;
      if (!cells) cells = new Set();
      for (let dx = real.minX - ext; dx <= real.maxX + ext; dx++) {
        for (let dz = real.minZ - ext; dz <= real.maxZ + ext; dz++) {
          cells.add(`${cx + dx},${cz + dz}`);
        }
      }
    }
  }
  if (!cells) return { has: () => false };
  return { has: (wx, wz) => cells.has(`${wx},${wz}`) };
}

/**
 * 植被上下文（mc-lite 列循环各分支的植被挂载点）：
 * kind = city / tarn / island / snow / fm / normal / water / none（金字塔/平地不挂植被）。
 */
function pointContext(wx, wz, layouts, cityLayout, seed) {
  const cityInfo = cityLayout && getCityInfo(wx, wz, cityLayout);
  if (cityInfo) {
    // 残丘已清除（generateCity 清 surfaceY+1..naturalH），树直接植根城市地表。
    return { kind: 'city', surfaceY: getCityFinalSurfaceY(wx, wz, cityInfo, seed) };
  }
  // 高台地带占地：整片让路（`kind: 'tarn'`，与巨型金字塔的 `kind: 'none'` 同手法 ——
  // 一个分支同时覆盖五个下游消费者：阶段 2.75 高台让路 / 阶段 2.8 巨树 allowedAt /
  // 阶段 3 的城市树·普通树·单格植物）。
  //
  // ⚠️ **必须在 snowLand 判定之前**：地带是地基级内容，压在地带圆内的雪原本来就不该生成
  // （apply 阶段 1 另有 `snowLandSuppressedByTarn` 跳过门，这里是把它的**植被**一并压掉）。
  // 放在 city 之后：城市优先级最高（且 CITY_REGION 恒非地带，两者互斥）。
  for (const layout of layouts) {
    const tarn = layout.tarn;
    if (!tarn) continue;
    if (Math.hypot(wx - tarn.cx, wz - tarn.cz) < TARN_ZONE_RADIUS) {
      // `tarn` 带着 layout 一并返回：阶段 3 的草地植被要用它调 `tarnSurfaceBlock`
      // （判「这一格是不是草地」的唯一权威）。不带的话调用方只能自己 import
      // tarn-zone 再算一遍半径 —— 那就是第二份几何判据（红线 1）。
      return { kind: 'tarn', tarn };
    }
  }
  // 浅水高台整形区：整片让路（`kind: 'shallowTarn'`），与上面 `tarn` 同手法 ——
  // 一个分支同时覆盖五个下游消费者（阶段 2.7 撒布剔除 / 巨树 allowedAt / 城市树 /
  // 普通树 / 单格植物与睡莲）。
  //
  // ⚠️ **判据用「整形区」而不是「湖」**：缓坡带的地表也被改写过，树/结构中在缓坡上
  // 会穿模；且用户要的「与其它地形有梯度的衔接」里，缓坡是本地图的一部分。
  // 判据函数 `inShallowTarnFootprint` 是唯一权威（与阶段 2.7 共用同一份）。
  if (inShallowTarnFootprint(wx, wz, layouts.map((l) => l.shallowTarn))) {
    return { kind: 'shallowTarn' };
  }
  // 山地飞地：整片让路（`kind: 'enclave'`），与 tarn / shallowTarn 同手法 ——
  // 一个分支同时覆盖五个下游消费者（阶段 2.7 撒布剔除 / 巨树 allowedAt / 城市树 / 普通树 / 单格植物）。
  // ⚠️ 判据走 inEnclaveRadius（唯一权威），不另写半径比较。
  for (const layout of layouts) {
    if (layout.enclave && inEnclaveRadius(wx, wz, layout.enclave)) {
      return { kind: 'enclave', enclave: layout.enclave };
    }
  }
  // 沙漠恶地高山占地（含缓坡）：整片让路（`kind:'none'`，与巨型金字塔 / 大竞技场 / 废弃堡垒
  // 同手法 —— **一个分支同时覆盖五个下游消费者**：阶段 2.75 高台让路 / 阶段 2.8 巨树 allowedAt /
  // 阶段 3 的城市树·普通树·单格植物）。
  //
  // ⚠️ **判据转调 `inMesaFootprint`**（唯一权威，与阶段 2.7 的撒布剔除共用同一份），
  //    不在此重写几何（红线 1）。
  // ⚠️ **压制粒度是「含缓坡的整个占地」**：缓坡的地表也被改写过，树/结构长在上面会穿模
  //    （同 `inShallowTarnFootprint` 的理由）。
  // ⚠️ 放在 city 之后：城市优先级最高；占地在城北（锚点层已保证），两者互斥。
  if (inMesaFootprint(wx, wz, layouts.map((l) => l.desertMesa))) {
    return { kind: 'none' };
  }
  // 末地城地形整形区（占地 + 20 格台阶裙边）：整片让路（同恶地高山手法，
  // 一个分支覆盖五个下游消费者）。
  if (inEndCityTerraform(wx, wz, layouts.map((l) => l.endCity))) {
    return { kind: 'none' };
  }
  // 宫殿占地（2026-12-16，方案 2）：整片让路（同恶地/末地城手法，一个分支覆盖五个下游消费者）。
  if (inPalaceFootprint(wx, wz, layouts.map((l) => l.palace))) {
    return { kind: 'none' };
  }
  // 修仙山庄占地（2026-12-21，1:1 原尺寸）：整片让路（同恶地/末地城/宫殿手法）。
  if (inXiuxianFootprint(wx, wz, layouts.map((l) => l.xiuxian))) {
    return { kind: 'none' };
  }
  // 巨型金字塔占地：让路给塔。
  //
  // `kind: 'none'` 一个分支就同时覆盖五个下游消费者（**不要为每一处各写一份判据**）：
  //   ① 阶段 2.75 高台的让路（它判 `kind !== 'normal'`）
  //   ② 阶段 2.8 巨树的 `allowedAt`（只允许 normal/water）
  //   ③ 阶段 3 的城市树 / 普通树 / 巨树覆盖窗口
  //   ④ 阶段 3 的单格植物与睡莲（`inColumn` 分支都按 kind 分流）
  //   ⑤ 将来的新植被路径
  // 放在 city 之后（保持「城市优先级最高」的既有语义）；金字塔占地不可能在城市内
  // （候选层已用 getCityBoundsForSeed 排除），两个分支互斥。
  for (const layout of layouts) {
    const gp = layout.giantPyramid;
    if (!gp) continue;
    if (Math.abs(wx - gp.wx) <= PYRAMID_HALF && Math.abs(wz - gp.wz) <= PYRAMID_HALF) {
      return { kind: 'none' };
    }
  }
  // 城门竞技场占地：同样整片让路（`kind:'none'`，一个分支覆盖上面列出的五个消费者）。
  //
  // ⚠️ **与巨型金字塔同一个手法、同一个理由**：竞技场是用户明确要求「不要和其他实体
  // 重合」的人工结构；树/植物/巨树/杜鹃长在场地里就是穿模。而锚点层**刻意不避让**这些
  // 点状内容（否则多数 seed 找不到落点，spec DR-4）—— 两条设计是一对，改一条要重评估另一条。
  for (const layout of layouts) {
    const a = layout.arena;
    if (!a) continue;
    if (Math.abs(wx - a.wx) <= ARENA_HALF_X && Math.abs(wz - a.wz) <= ARENA_HALF_Z) {
      return { kind: 'none' };
    }
  }
  // 大竞技场占地：同样整片让路（`kind:'none'`，一个分支覆盖上面列出的五个消费者）。
  //
  // ⚠️ **与巨型金字塔 / 围场同一个手法、同一个理由**：大竞技场是用户明确要求
  // 「不要跟其他沙漠建筑重叠」的人工结构；树/植物/巨树/杜鹃长在场地里就是穿模。
  // 而锚点层**刻意不避让**这些点状内容（实测避让会让部分 seed 找不到落点，见
  // `burning-arena.js` 文件头「压制 vs 避让」）—— 两条设计是一对，改一条要重评估另一条。
  //
  // ⚠️ 判据转调 `inBurningArenaFootprint`（唯一权威，与阶段 2.7 的撒布剔除共用同一份），
  //    不在此重写一遍 `Math.abs(dx) <= 42`（红线 1）。
  if (inBurningArenaFootprint(wx, wz, layouts.map((l) => l.burningArena))) {
    return { kind: 'none' };
  }
  // 废弃堡垒占地（城西，v2.89）：同样整片让路（`kind:'none'`）。
  //
  // ⚠️ 与大竞技场同一个手法、同一个理由：用户明确要求「不要跟其他沙漠建筑重叠」，
  // 树/植物/巨树/杜鹃长在堡垒里就是穿模。锚点层**刻意不避让**这些点状内容
  // （实测避让会让部分 seed 找不到落点）—— 两条设计是一对，改一条要重评估另一条。
  //
  // ⚠️ 判据转调 `inRuinedCitadelFootprint`（唯一权威，与阶段 2.7 的撒布剔除共用同一份），
  //    不在此重写一遍 `Math.abs(dx) <= 53`（红线 1）。
  if (inRuinedCitadelFootprint(wx, wz, layouts.map((l) => l.ruinedCitadel))) {
    return { kind: 'none' };
  }
  // 丛林要塞**整形区**（城西，v3.13）：整片让路，用**专属 kind**。
  //
  // ⚠️ 判据用「整形区」而不是「占地」：缓坡带的地表也被改写过，
  //    树/撒布长在缓坡上会穿模（与浅水高台同一理由）。
  // ⚠️ **不用 `kind:'none'`**：那个语义是「这里什么都不长」，而本结构的缓坡带
  //    将来可能要长草（它是自然地表）。专属 kind 保留那个扩展位，
  //    与 `'tarn'` / `'shallowTarn'` 同口径。
  // ⚠️ 三个既有判据（giantAllowedAtFor / azaleaAllowedAtFor / azaleaCrownAllowedAtFor）
  //    只放行 normal/water ⇒ 新 kind 自动被挡住，无需改它们。
  for (const layout of layouts) {
    const jf = layout.jungleFortress;
    if (!jf) continue;
    if (inJungleFortressTerraform(wx, wz, [jf])) {
      // 带出 anchor：阶段 3 的空地植被要用它算 surfaceYAt 与产物局部坐标
      // （不带的话调用方只能自己再找一遍锚点 = 第二份判据，红线 1）
      return { kind: 'jungleFortress', jf };
    }
  }
  for (const layout of layouts) {
    if (getPyramidInfo(wx, wz, layout.pyramid)) return { kind: 'none' };
    if (layout.island) {
      const ii = getIslandInfo(wx, wz, layout.island, seed);
      if (ii) {
        const sy = islandSurfaceY(wx, wz, ii, seed);
        if (sy === null) return { kind: 'none' };
        return { kind: 'island', core: ii.zone === 'core', surfaceY: sy, island: layout.island };
      }
    }
    if (layout.plainLand && getPlainLandInfo(wx, wz, layout.plainLand)) return { kind: 'none' };
    const slInfo = getSnowLandInfo(wx, wz, layout.snowLand, seed);
    if (slInfo) {
      // 与阶段 1 的整形基准同口径（nativeHeightOf）—— 否则植被会长在低一格的旧地表上。
      const sy = snowLandSurfaceY(nativeHeightOf(wx, wz, seed), slInfo);
      return { kind: 'snow', core: slInfo.zone === 'core', belowSea: sy <= SEA_Y - 1, surfaceY: sy };
    }
    const fmInfo = getFrozenMountainInfo(wx, wz, layout.frozenMountain, seed);
    if (fmInfo) {
      const sy = frozenMountainSurfaceY(nativeHeightOf(wx, wz, seed), fmInfo);
      return { kind: 'fm', core: fmInfo.zone === 'core', belowSea: sy <= SEA_Y - 1, surfaceY: sy };
    }
  }
  // 批次一（2026-11-29）：改读 native 判定与高度。
  // ⚠️ **这一行是载荷性的**：不改它，rollVegetation 里新增的四个 native_ 分支
  //   永远不会被触发（ctx.biome 恒为既有 5 档）—— 单测全绿而世界里看不到新植被。
  // ⚠️ 地表高度必须与 fillColumn 同口径（都用 nativeHeightOf），否则植被会长在
  //   悬空半格或埋进土里（山地 +16 抬升后尤甚）。
  const biome = nativeBiomeOf(wx, wz, seed);
  const h = nativeHeightOf(wx, wz, seed);
  if (h < SEA_Y) return { kind: 'water', biome, h };
  return { kind: 'normal', biome, h };
}

/**
 * 巨树的「允许落位」判定（阶段 2.8 用；导出供单测复用同一份判据 —— 红线 1）：
 * 只允许 pointContext 为 normal / water 的点（water = 树冠悬在水面上）。其余 = 城市 / 金字塔 / 平地岛 /
 * 海岛 / 雪原 / 冰封山（kind 为 city/none/island/snow/fm），树让路。
 * @returns {(wx:number, wz:number) => boolean}
 */
export function azaleaAllowedAtFor(layouts, cityLayout, seed) {
  return (wx, wz) => {
    const ctx = pointContext(wx, wz, layouts, cityLayout, seed);
    return ctx.kind === 'normal' && ctx.biome === 'AZALEA';
  };
}

/**
 * 杜鹃树的「**树冠**允许范围」判据（与 `azaleaAllowedAtFor` 配对使用）。
 *
 * 语义差别是载荷性的：
 *   · **锚点**用 `azaleaAllowedAtFor`（必须落在 AZALEA biome 的陆地上 —— 树「长在」那里）；
 *   · **树冠覆盖的九点**只要求「不是城市/金字塔/高地/雪原/冰封山/海岛/高台地带」
 *     （`kind === 'normal'`），**不要求**是 AZALEA —— 树冠伸到 Biome 边界外是自然现象。
 *
 * ⚠️ **不要用 `azaleaAllowedAtFor` 判九点**（v2.0 第一版就是这样）：AZALEA 地块在真实世界是
 * 不规则小块，树冠半宽 6 格的九点采样极易落在地块外 → 实测 234 个候选只剩 **71 个**通过
 * （拒掉 70%），视域内只有 **8 棵**树（面积估算应有 29 棵）—— 用户要的「密林」完全落空。
 */
export function azaleaCrownAllowedAtFor(layouts, cityLayout, seed) {
  return (wx, wz) => pointContext(wx, wz, layouts, cityLayout, seed).kind === 'normal';
}

export function giantAllowedAtFor(layouts, cityLayout, seed) {
  // ⚠️ v1.80：沙漠孤立高台已删除，不再有「巨树给高台让路」这一段。
  // 高台地带的占地让路走 `pointContext` 的 `kind:'tarn'`（一个分支覆盖全部下游消费者）。
  const wdAnchors = layouts.map((l) => l.wildenDen).filter(Boolean);
  const msAnchorsForGiant = layouts.map((l) => l.mysticalSite).filter(Boolean);
  const hmAnchorsForGiant = layouts.map((l) => l.hedgeMaze).filter(Boolean);
  const ecAnchorsForGiant = layouts.map((l) => l.endCity).filter(Boolean);
  const palaceAnchorsForGiant = layouts.map((l) => l.palace).filter(Boolean);
  const xiuxianAnchorsForGiant = layouts.map((l) => l.xiuxian).filter(Boolean);
  return (wx, wz) => {
    // Wilden Den 植被管理区（2026-12-02）：区内不长巨树/杜鹃 ——
    // 它们的树冠高达 20+ 格、AABB 达 17×17，会直接打穿塔顶（实测 115 片叶穿顶）。
    // ☠️ 阶段 3 的 treeSetter 守不住它们：巨树在阶段 2.8 自己写方块，不走那条路。
    if (inWildenDenVegZone(wx, wz, wdAnchors)) return false;
    // 神秘祭坛（2026-12-02）：同理 —— 17×17 的巨树 AABB 会盖死 16×16 的祭坛。
    if (inMysticalSiteVegZone(wx, wz, msAnchorsForGiant)) return false;
    // 树篱迷宫（2026-12-03）：☠️ **DESERT 不是「无树」** —— 榕树带（banyan）判据是
    // PLAINS/DESERT 交界 ±32（`giant-trees.js` 的 isBiomeEdge），实测 6/8 seed 的
    // 迷宫外扩 32 格内触及 PLAINS ⇒ 榕树会打穿叶墙。只加阶段 3 的管理区拦不住它。
    if (inHedgeMazeVegZone(wx, wz, hmAnchorsForGiant)) return false;
    // 末地城（2026-12-16）：同理 —— 沙漠带里也可能长榕树，管理区外扩 8 格。
    if (inEndCityVegZone(wx, wz, ecAnchorsForGiant)) return false;
    // 宫殿（2026-12-16）：同理 —— 沙漠带里也可能长榕树，管理区外扩 8 格。
    if (inPalaceVegZone(wx, wz, palaceAnchorsForGiant)) return false;
    // 修仙山庄植被管理区（2026-12-21）：巨树在阶段 2.8 **自己写方块**，阶段 3 的 treeSetter 守不住
    // （见 apply.js:663 注释）⇒ 必须单独在 giantAllowedAtFor 拦（同 Wilden Den/祭坛/迷宫口径）。
    if (inXiuxianVegZone(wx, wz, xiuxianAnchorsForGiant)) return false;
    const kind = pointContext(wx, wz, layouts, cityLayout, seed).kind;
    return kind === 'normal' || kind === 'water';
  };
}

/**
 * 将布局覆盖本 column 的结构方块裁剪写入 column（生成路径：不记 edits、不 bump version）。
 * 异步：城市布局需预载建筑 JSON（Worker 内 fetch + 模块缓存）。
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {number} seed
 * @param {*} registry
 * @param {Array<Object>} layouts 查询域内全部 region 布局（StructureIndex.layoutsForColumn）
 */
export async function applyStructuresToColumn(column, seed, registry, layouts) {
  if (!layouts || layouts.length === 0) return;
  const setBlock = makeColumnSetter(column, registry);

  // 雪原让路（spec DR-6）：某个 region 的雪原若压进任一邻域「高台地带」的圆 → 该雪原整座不生成。
  //
  // 判定是**纯 region 级**的，与 column / 点无关 → 在 column 的 16×16 循环之前按 layout 算一次
  // （逐点调用等于同一换算做 256 × layouts 遍）。
  // ⚠️ 入参是 **region 坐标**（`layout.regionX/regionZ`），不是 `column.cx/cz` —— 后者是
  // column 坐标（16 格一格），两者差 25 倍。
  const snowSuppressed = layouts.map((l) => snowLandSuppressedByTarn(l.regionX, l.regionZ, seed)
    || snowLandSuppressedByEnclave(l.regionX, l.regionZ, seed));

  // 大竞技场 / 废弃堡垒占地内的雪原（v2.94，用户 2026-11-11 实玩报告）。
  //
  // ## 为何读 `layout.snowLand === null` 而不是在这里再算一份判据
  // 判据本身住 `structure-layout.js`（`snowLandSuppressedByBurningArena` /
  // `snowLandSuppressedByRuinedCitadel`，在 layout 阶段算一次并置 null）。本阶段**只消费**：
  //   · 纯函数、事实单一（红线 1）：两处各算一件事 = 两条路径可能漂移；
  //   · **`apply` 在 GEN 计时路径上**：`snowLandSuppressedByBurningArena` 内部要调
  //     `computeBurningArenaAnchor`（锚点搜索，首个调用 ~100ms）—— 生产路径它在
  //     `world-worker.js` 的 layout 入口已预热，但任何**不经 layout** 的 GEN 调用（例如
  //     `test-structure-gen.html` 的预算 fixture 直接下发 layouts）会现场付这笔钱。
  //     实测（浏览器，3 轮）：加上它后 `genP95` 从门禁内的数 ms 涨到 **102~126ms**，
  //     交替对照确认是真实回归而不是负载抖动。
  //   · 本循环的 `layout` 是查询域里的**任意邻域 region**，`getSnowLandInfo` 接受任何
  //     region 的 `snowLand` —— 只要 `structure-layout.js` 把被压的那个置成了 null，
  //     下一行的 `getSnowLandInfo` 就自然返回 null（它自带 null 守卫），整个雪原跳过。
  const snowLandAbsent = layouts.map((l) => l.snowLand === null);
  const snowBlocked = (li) => snowLandAbsent[li];

  const cityLayout = layouts.find((l) => l.city)?.city || null;
  // 预载清单按布局内容确定：城市建筑 / 海岛中心塔 / 平地金字塔岛 / 植被树
  // （跨 column 光栅化要求凡查询域内出现对应地标即载入，否则 rasterize 静默跳过）
  const needTypes = new Set(['birchTree', 'birchTreeWithSnow']);
  if (cityLayout) for (const t of CITY_STRUCTURE_TYPES) needTypes.add(t);
  for (const layout of layouts) {
    if (layout.island) needTypes.add('tower');
    if (layout.plainLand) needTypes.add('pyramidIsland');
  }

  // 撒布候选（阶段 2.7 光栅化用）：先收集，**据实际出现的类型惰性预载**。
  //
  // ⚠️ 不能无条件预载全部 7 个撒布 JSON —— 实测冷 fetch 并行 **3.1ms**（flowerBed 2.9 /
  // uglyHouse 2.8 / tank 2.8 …），每个新 GEN Worker 的**首个任务**都要付这个代价 →
  // `genP95` 从 6.5~7.1ms 涨到 8.5~9.2ms（+30%），撞破 §4.2 的 8ms 冻结预算。
  // 按实际候选预载后，大多数 column 只需 0~2 个类型（撒布命中稀疏），成本回到噪声级。
  const scatterCandidates = [];
  /** 城市撒布数组（与 outsideScatter 区分：城市自撒的不做城市 bounds 剔除） */
  const cityScatterArrs = new Set();
  for (const layout of layouts) {
    if (!layout.scatter) continue;
    for (const arr of [layout.scatter.cityScatter, layout.scatter.outsideScatter]) {
      if (!arr || arr.length === 0) continue;
      scatterCandidates.push(arr);
      if (arr === layout.scatter.cityScatter) cityScatterArrs.add(arr);
      // 扫一遍 typeIndex 收集本 column 查询域实际出现的类型（廉价：只读 Int32Array）。
      // 代码生成类型（house/ship）无 JSON，跳过 —— 从 CODE_GENERATED_SCATTER_TYPES 派生，
      // 勿写成 `t !== 'house'` 字面量（漏 ship → 白 fetch 一个不存在的 JSON）。
      for (let i = 3; i < arr.length; i += SCATTER_STRIDE) {
        const t = SCATTER_TYPES[arr[i]];
        if (!CODE_GENERATED_SCATTER_TYPES.includes(t)) needTypes.add(t);
      }
    }
  }
  // 高台：只在锚点存在时需要。命中才预载（同撒布结构的惰性预载理由：
  // 无条件预载会让每个新 Worker 的首个 GEN 多付一次冷 fetch）。
  // 巨型金字塔：同理只在锚点存在时预载
  if (layouts.some((l) => l.giantPyramid)) needTypes.add('giantPyramid');
  // 城门竞技场：同理（惰性预载，实测 51KB 一个 JSON）
  if (layouts.some((l) => l.arena)) needTypes.add('arenaGrass');
  // 大竞技场（burning arena，v2.85）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // ⚠️ **本产物 1.4MB，是全部结构里最大的**（115,381 格）—— 无条件预载会让每个新 Worker
  // 的首个 GEN 都付一次冷 fetch + 解析。从 `BURNING_ARENA_VARIANTS` 派生而不是手写清单
  // （红线 1：漏一行会让结构**静默不出现** —— `rasterizeStructure` 拿到空 blocks 直接 return）。
  if (layouts.some((l) => l.burningArena)) {
    for (const base of BURNING_ARENA_VARIANTS) needTypes.add(base);
  }
  // 废弃堡垒（Ruined Citadel，v2.89）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // ⚠️ **本产物 3.7MB（288,744 格），超过大竞技场成为全部结构里最大的** —— 无条件预载
  // 会让每个新 Worker 的首个 GEN 都付一次冷 fetch + 解析。从 `RUINED_CITADEL_VARIANTS`
  // 派生而不是手写清单（红线 1：漏一行会让结构**静默不出现**）。
  if (layouts.some((l) => l.ruinedCitadel)) {
    for (const base of RUINED_CITADEL_VARIANTS) needTypes.add(base);
  }
  // 丛林要塞（v3.13）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // 产物 1.01MB（81,238 格），无条件预载会让每个新 Worker 的首个 GEN 付冷 fetch + 解析。
  if (layouts.some((l) => l.jungleFortress)) {
    for (const base of JUNGLE_FORTRESS_VARIANTS) needTypes.add(base);
  }
  // Wilden Den（2026-12-02）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // 产物仅 104KB（8,864 格），但仍照既有口径惰性拉。
  if (layouts.some((l) => l.wildenDen)) {
    for (const base of WILDEN_DEN_VARIANTS) needTypes.add(base);
  }
  // 神秘祭坛（2026-12-02）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // 产物仅 5.5KB（499 格），但仍照既有口径惰性拉。
  if (layouts.some((l) => l.mysticalSite)) {
    for (const base of MYSTICAL_SITE_VARIANTS) needTypes.add(base);
  }
  // 石砖角楼（2026-12-07）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // 产物仅 19KB（1,691 格），但仍照既有口径惰性拉。
  if (layouts.some((l) => l.cornerGuard)) {
    for (const base of CORNER_GUARD_VARIANTS) needTypes.add(base);
  }
  // 末地城（2026-12-16）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  // 产物约 900KB（70,030 格），照既有口径惰性拉。
  if (layouts.some((l) => l.endCity)) {
    for (const base of END_CITY_VARIANTS) needTypes.add(base);
  }
  // 宫殿（2026-12-16）：惰性预载 —— 只有与占地相交的 region 才携带锚点。
  if (layouts.some((l) => l.palace)) {
    for (const base of PALACE_VARIANTS) needTypes.add(base);
  }
  // 修仙山庄（2026-12-21，1:1）：惰性预载 —— 只有与山庄相交的 region 才拉 18MB 产物。
  if (layouts.some((l) => l.xiuxian)) {
    for (const base of XIUXIAN_VARIANTS) needTypes.add(base);
  }
  // 浅水高台：5 个产物。惰性预载 —— 只有整形区相交的 region 才拉。
  // 从 `SHALLOW_TARN_VARIANTS` 派生而不是手写清单（红线 1）。
  if (layouts.some((l) => l.shallowTarn)) {
    for (const base of SHALLOW_TARN_VARIANTS) needTypes.add(base);
    // 中世纪船（Medieval Ship Epic）：4 个旋转变体。与浅水高台同一个惰性门控 ——
    // 船只可能落在湖里，故只有携带 `shallowTarn` 锚点的 region 才需要拉。
    // ⚠️ 从 `MEDIEVAL_SHIP_VARIANTS` 派生（红线 1）：漏一个变体会让那个朝向的船
    // **静默不出现**（`rasterizeStructure` 拿到空 blocks 直接 return）。
    for (const base of MEDIEVAL_SHIP_VARIANTS) needTypes.add(base);
  }
  // 高台地带：35 个产物。惰性预载 —— 只有地带 region 才拉（1/3 的 region）。
  // 从 KIT_VARIANTS 派生而不是手写清单（红线 1）。
  // ⚠️ 用 `some` 而不是 `find(Boolean)` —— 只要邻域里**有任何一个**地带就需要这 35 个文件。
  if (layouts.some((l) => l.tarn)) {
    for (const base of [
      ...KIT_VARIANTS.tarn, ...KIT_VARIANTS.arch,
      ...KIT_VARIANTS.spire, ...KIT_VARIANTS.giantCloud,
    ]) needTypes.add(base);
  }
  await preloadStructures([...needTypes]);
  // 巨树变体加载。Worker 里已在模块加载期预热（world-worker.js 的 giantPreloadPromise，layout 入口 await），
  // 这里命中缓存 ≈ 0ms；⚠️ 不预热的话每个 Worker 的首个 GEN 要付 fetch+解析（实测使 structure-gen 的
  // genP95 从 ~9ms 涨到 ~12ms，撞破 10ms 门）。fetch 失败不阻断 GEN（空 families → 本列无巨树）。
  await loadGiantTrees();
  await loadAzaleaTrees();

  // ---- 阶段 1：地形整形（mc-lite 列循环 elif 链）----
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = column.cx * 16 + lx;
      const wz = column.cz * 16 + lz;

      // CITY biome 压平：城内点走 CITY 分支（mc-lite 语义的逐点近似）
      const cityInfo = cityLayout ? getCityInfo(wx, wz, cityLayout) : null;
      // ⚠️ **非城内的整形基准必须与 `fillColumn` 同口径（`nativeHeightOf`）**：
      // 地标（金字塔/岛/平地/雪原/冰封山）都是「在自然地表上覆写」，基准取低一格
      // 会让 fillColumn 填的最顶那层自然方块既不被覆写也不被清除。
      // 实测（seed 11726175）：冰封山 1314 格 / 金字塔 897 格 顶格残留 grass。
      // 城内仍用 CITY 压平高度（generateCity 自己取 nativeHeightOf 作清除上界）。
      const h = cityInfo
        ? generateHeightForBiome(wx, wz, seed, 'CITY')
        : nativeHeightOf(wx, wz, seed);

      if (cityInfo) {
        generateCity(wx, wz, h, cityInfo, setBlock, seed);
        continue;
      }

      let handled = false;
      for (let li = 0; li < layouts.length; li++) {
        if (handled) break;
        const layout = layouts[li];
        const pyInfo = getPyramidInfo(wx, wz, layout.pyramid);
        if (pyInfo) { generatePyramid(wx, wz, h, pyInfo, setBlock, seed); handled = true; break; }

        if (layout.island) {
          const islandInfo = getIslandInfo(wx, wz, layout.island, seed);
          if (islandInfo) {
            const islandResult = generateIsland(wx, wz, islandInfo, setBlock, seed);
            // 过渡圈沙洲与岛内形状噪声挖除处的补沙（mc-lite 列循环 island 分支）
            const dist = islandInfo.distFromCenter;
            if ((dist > 19 && dist < 39) || (!islandResult && dist <= 19)) {
              generateIslandSandRing(wx, wz, islandInfo, setBlock);
            }
            handled = true;
            break;
          }
        }

        if (layout.plainLand) {
          const plainInfo = getPlainLandInfo(wx, wz, layout.plainLand);
          if (plainInfo) { generatePlainLand(wx, wz, h, plainInfo, setBlock); handled = true; break; }
        }

        // 雪原：被邻域地带压进圆内时整座跳过（`snowSuppressed[li]`），否则照旧。
        // 跳过的形态必须是「当作这里没有雪原」而不是「continue 整列」—— 后面的冰封山仍要判。
        // ⚠️ 另两道是 v2.94 的大竞技场 / 废弃堡垒占地雪压（`snowBlocked`，即 layout 里
        // `snowLand === null`，同上「整座跳过」语义）。
        if (!snowSuppressed[li] && !snowBlocked(li)) {
          const slInfo = getSnowLandInfo(wx, wz, layout.snowLand, seed);
          if (slInfo) { generateSnowLand(wx, wz, h, slInfo, setBlock, seed); handled = true; break; }
        }

        const fmInfo = getFrozenMountainInfo(wx, wz, layout.frozenMountain, seed);
        if (fmInfo) { generateFrozenMountain(wx, wz, h, fmInfo, setBlock, seed); handled = true; break; }
      }
    }
  }

  // ---- 阶段 2.3：沙漠恶地高山（Badlands Mesas，2026-12-06）----
  //
  // 层序理由（三条都是载荷性的，spec §4.1）：
  //   · **必须在阶段 1 之后** —— 山要覆盖 `fillColumn` + `carveCaves` + 地标整形的结果，
  //     放前面会被盖回（阶段 1 是原始地层）。
  //   · **必须在阶段 2.45 / 2.4 之前** —— 浅水高台与高台地带都是「地基级」内容且锚点层已保证
  //     互不重叠；放前面保证 `fillTarnPlateau` / `fillShallowTarnBasin` 不会与山抢同一片地。
  //   · **必须在阶段 2.5 之前** —— 空岛 / 云在 2.5 写；山先写则后写胜（空岛已在 layout 层
  //     压制；云走 `skipAt` 门控，见阶段 2.5）。
  //
  // ⚠️ **必须遍历全部 layout**：占地直径 164 跨 2×2 region，3×3 邻域里可能有多个 region 携带它
  // （同 `tarnLayouts` / `hmAnchors` 的实测教训 —— 写成 `.find(Boolean)` 会让邻区负责的那部分
  // **缺半边**，且方块层面看不出是取错了 layout）。
  for (const layout of layouts) {
    if (layout.desertMesa) fillDesertMesa(column, layout.desertMesa, seed, registry);
  }

  // ---- 阶段 2.31：石砖角楼（MineColonies cornerguard，2026-12-07）----
  //
  // ☠️ **用户 2026-12-16：只去掉「角楼」瞬移按钮，角楼生成保留**（勿再连根移除）。
  //
  // 层序理由（**必须紧跟 2.3 山体之后**，与祭坛 2.97 / 迷宫 2.98 刻意不同）：
  //   · **必须在 2.3 之后** —— 角楼立在山顶平台上，baseY 要读 `mesaSurfaceY`
  //     （= `nativeHeightOf + mesaLift`），而那个抬升是 2.3 写出来的；
  //     放前面会把塔埋进还没抬升的地表里。
  //   · **必须在 2.45 / 2.4 / 2.5 / 2.7 / 3 之前** —— 山的 `inMesaFootprint` 已让
  //     浅水高台/高台地带/空岛/云/撒布/植被整片让路，角楼在这里写不会与它们冲突；
  //     反过来放后面会让撒布物/树长进塔基。
  //
  // ☠️ **baseY 在这里算**（同妖巢/祭坛/迷宫）：layout 是同步纯函数、跑在 preload 之前，
  //    拿不到产物几何（colMinNy）。本阶段已 await loadStructure ⇒ 此处才能算对。
  // ☠️ **墩必须在光栅化之后**：墩逐格守 blocks[idx]===0。
  // ☠️ **墩材质是 stone_bricks**：与塔身同族（塔身 911 格 stone_bricks + 占位地基层
  //    256 格烘焙时已替换成 stone_bricks）⇒ 观感是「塔从岩石里长出来」，接缝看不出。
  //    ⚠️ 不用迷宫的 sand / 祭坛的 dirt：这里是**恶地山顶裸岩**，不是沙丘也不是草地。
  const cgAnchors = layouts.map((l) => l.cornerGuard).filter(Boolean);
  const cgData = cgAnchors.length ? await loadStructure('cornerGuard') : null;
  if (cgData) noteCornerGuardData(cgData);
  const cgGeo = cgData ? cornerGuardGeometry(cgData) : null;
  for (const cg of cgAnchors) {
    // ☠️ **裁剪半宽用 LOCAL_MAX + 1（= 8），不用 HALF + VEG_BAND**：
    //   本结构**没有植被管理区**（`corner-guard-terrain.js` 文件头实测证明它恒在
    //   `inMesaFootprint` 内，那一个分支已覆盖全部五个植被下游）。
    //   沿用祭坛/迷宫的 `HALF + VEG_BAND` 会多扫 8 圈 column（无害但多花 256 格 × 8 层）。
    const cgBX = CORNER_GUARD_LOCAL_MAX + 1;
    const cgBZ = CORNER_GUARD_LOCAL_MAX + 1;
    if (!placementIntersects({ x: cg.wx, z: cg.wz }, cgBX, cgBZ, column.cx, column.cz)) continue;
    // ☠️ **baseY 的底数是 `mesaSurfaceY`（山顶地表），不是 `nativeHeightOf`**：
    //   两者差 MESA_HEIGHT = 36 格。`cornerGuardBaseY` 内部已转调前者，这里只传 mesa。
    const baseY = Number.isFinite(cg.floorY)
      ? cg.floorY : cornerGuardBaseY(cg.wx, cg.wz, seed, cgGeo, cg.mesa);
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: cg.wx, wz: cg.wz, floorY: baseY };
    // ① 光栅化：FLOOR_ROW 层坐在 baseY 上（用 -data.js 冻结常量，不用 floorRowOf）
    rasterizeStructure('cornerGuard', cg.wx, baseY - (CORNER_GUARD_FLOOR_ROW - 1), cg.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 stone_bricks 石墩托底（**用户 2026-12-07 要求**：露出就在下方补齐）
    fillCornerGuardPiers(column, anchor, seed, registry, cgData, cg.mesa);
  }

  // ---- 阶段 2.32：恶地山顶的 3 棵矮桦树（用户 2026-12-07：「山顶空白的地方还是有点多」）----
  //
  // 层序理由（**必须紧跟 2.31 角楼之后**）：
  //   · **必须在 2.3 之后** —— 树要站在 `mesaSurfaceY`（山顶地表）上，那个抬升是 2.3 写出来的；
  //   · **必须在 2.31 之后** —— 落点判据要读塔位（`computeCornerGuardAnchor`），
  //     而塔的 baseY / 光栅化在这里才完成（树冠不能贴塔身）。
  //
  // ☠️ **为什么不能走阶段 3 植被**：`pointContext` 对整片山占地返回 `kind:'none'`
  //   （`inMesaFootprint`，实测最小半径 52.77），那一个分支同时压制撒布 / 巨树 / 城市树 /
  //   普通树 / 单格植物五个下游 ⇒ 阶段 3 在山顶**一格植被都不长**（设计稿 §5.5 的原意：
  //   「山顶不长植被 —— 裸岩 + 沙的 butte 观感」）。
  //   本轮是**用户明确要求破例**：只加 3 棵，**不改 `kind:'none'`**
  //   （改它会让崖壁/缓坡也长满植被，那不是用户要的）。
  //
  // ⚠️ **零新几何 / 零新方块 / 零新贴图**：`birch_log` + `giant_birch_leaves` 都是既有方块，
  //   桦叶复用既有（用户 2026-11-29 裁定，理由是 cutout 余量）。
  //   实测 3 棵 cutout **1676 顶点** = 容量 2.2M 的 0.076%（0.53 MiB，门余量 6.17 MiB）。
  //   树型 `default`：实测高 5 格 / 冠 5×5 / 51~56 格（`birchCrown` 是 6~13 格高，会与塔抢视线）。
  {
    const mesaForTrees = layouts.map((l) => l.desertMesa).find(Boolean);
    if (mesaForTrees) {
      // ☠️ `colMinX`/`colMinZ` 在阶段 3 的植被循环里才定义（那里是 `const minX = column.cx * 16`），
      //   本阶段在它之前 ⇒ 必须自己取，不能沿用。
      const tMinX = column.cx * 16, tMinZ = column.cz * 16;
      const towerForTrees = layouts.map((l) => l.cornerGuard).find(Boolean) || null;
      for (const t of computeMesaTopTrees(seed, towerForTrees)) {
        // 只写与本 column 相交的树（冠 5×5 ⇒ ±2，跨 column 边界时相邻 column 各自写自己那部分）
        if (t.wx + 2 < tMinX || t.wx - 2 > tMinX + 15) continue;
        if (t.wz + 2 < tMinZ || t.wz - 2 > tMinZ + 15) continue;
        // ☠️ **y 必须用 `mesaSurfaceY`**（山顶地表权威），不是 `nativeHeightOf`（山脚）：
        //   两者差 MESA_HEIGHT = 36 格，用错会把树种进山体里。
        const ty = mesaSurfaceY(mesaForTrees.cx, mesaForTrees.cz, seed, t.wx, t.wz) + 1;
        generateTree(t.wx, ty, t.wz, setBlock, seed, MESA_TOP_TREE_TYPE,
          MESA_TOP_TREE_LOG, MESA_TOP_TREE_LEAF, null);
      }
    }
  }

  // ---- 阶段 2.45：浅水高台（Shallow Water Tarns，2026-11-01）----
  //
  // 层序理由：
  //   · 在阶段 1 的地形整形**之后** —— 它要在 `fillColumn` + `carveCaves` 的结果上重塑地表；
  //     放在阶段 1 循环里会和城市/地标的 elif 链抢优先级（而它是与城市互斥的独立地图）。
  //   · 在阶段 2.4 高台地带**之前** —— 两者都是「地基级」内容且锚点层已保证互不重叠
  //     （`fixedBlockers` 把地带整圆列为阻挡），先后不影响结果，但放前面保证
  //     `fillTarnPlateau` 不会与本结构抢同一片地。
  //
  // 四件事的顺序是载荷性的：
  //   ① `fillShallowTarnBasin`：整形湖盆/沙滩/缓坡（含削平、填实、填水）
  //   ② `rasterizeShallowTarnPlatforms`：五座高台（底座坐湖底）
  //   ③ `paintShallowTarnGrass`：把高台里的草基准色按噪声刷成深/浅两种
  //   ④ `plantShallowTarnGrass`：缓坡草地上的单格植被（v2.22）
  // 倒过来（先光栅化再整形）会把高台削掉。
  //
  // ⚠️ **④ 必须留在这个循环里，不能搬到阶段 3**：它逐格算 `shallowTarnSurfaceYAt`
  // → `slopeNaturalHeight`（半径 8 的均值，289 次采样），而 `SLOPE_CACHE` 的
  // **精确坐标**缓存刚被 ① 填过 —— 同一 column 内紧邻调用几乎全命中。搬到别的阶段
  // 会退化成「每列重新探 289 次」。
  for (const layout of layouts) {
    const st = layout.shallowTarn;
    if (!st) continue;
    // 裁剪由 `fillShallowTarnBasin` 与 `rasterizeShallowTarnPlatforms` 各自内部的
    // 「扫掠矩形 / AABB 相交」检查完成 —— 这里不再叠一道（两道判据漂移会变成第二份几何权威）。
    fillShallowTarnBasin(column, st, seed, registry);
    rasterizeShallowTarnPlatforms(column, st, seed, registry, setBlock);
    paintShallowTarnGrass(column, st, seed, registry, setBlock);
    // ④ 缓坡草地植被（v2.22，用户 2026-11-03：「路基部分的草地方块……按照草地地图的
    // 地标植被的渲染方式，增加地表植被的渲染，包括草、花、蘑菇等，频率密度跟草地地标保持一样」）。
    // 范围与密度全在 `shallowTarnPlantAt` 里（纯函数，单测直接驱动）：
    // 只长缓坡 `grass`，密度零拷贝地转调 `rollVegetation(…, 'PLAINS', …)`。
    plantShallowTarnGrass(column, st, seed, registry, setBlock);
    // ⑤ 跨湖拱桥（v2.24，用户 2026-11-03：「从浅水湖两岸之间架起一座高大的桥……
    //   单层方块，三个方块宽……形成一个横跨天幕的桥，很雄伟好看」）。
    //
    // ⚠️ **必须在 ②③ 之后**：桥的净空判据比对的是**真实烘焙方块**的最顶层，
    // 先写桥再光栅化高台会被后写胜覆盖（缺陷形态：桥某几段静默消失，方块层面看不出）。
    // ⚠️ **必须在 ④ 之后**：桥头落在缓坡带上，会顶掉那里的草/花；反过来桥头被植物挡住。
    //
    // `platformTop` 传 `null`：本函数不持有「全部烘焙方块的最顶层」这份派生数据，
    // 逐 column 重建 5 个 JSON 的顶层映射（5442 格 × 5 座）会撞 GEN 预算。
    // 净空已由 `computeShallowTarnBridge(seed, platformTop)` 在候选层算出并**缓存**，
    // 这里传入 null 直接命中该缓存（轴向与剖面与择优结果完全一致）。
    rasterizeShallowTarnBridge(column, st, seed, registry, setBlock, null);
    // ⑥ 中世纪船（Medieval Ship Epic，用户：「把最大的船的模型搬运到我的游戏里，
    //   生成到浅水高台地图的水域里……船不要跟其他实体重叠，比如船不接触高台等等」）。
    //
    // ⚠️ **必须在 ① 之后**：船坐在湖底（`y = lakeFloorY + 1`）上，而湖底方块由
    // `fillShallowTarnBasin` 写。先光栅化船会被湖盆整形覆盖掉。
    // ⚠️ **与 ②⑤ 无层序依赖**：落点判据已保证船不压高台、不压桥（水平 AABB 含 2 格余量），
    // 故先后不影响结果。放在最后是为了让「船体挤开那一格水」是最后写入的语义。
    //
    // 朝向与落点全是 seed 的纯函数（`computeMedievalShipPlacement`，带缓存），
    // 任意 column 算出的结论恒一致 ⇒ 跨 column 接缝无缝拼接。
    rasterizeMedievalShip(column, st, seed, registry, setBlock);
  }

  // ---- 阶段 2.46：山地飞地（Mountain Enclave，2026-12-01）----
  //
  // 层序理由：与浅水高台(2.45)/高台地带(2.4)同属「地基级」内容 ——
  // 它整形整个圆的地表（填海床 + 中心放 ET 山地），必须在阶段 1 的 fillColumn 之后。
  // 放在 2.4 之前：三者锚点层已保证互不重叠（飞地选址避开唯一地标，循环地标被压制），
  // 先后不影响结果，但放前面与「地基级内容优先」的既有层序一致。
  //
  // ⚠️ **必须遍历全部 layout**：飞地半径 300 跨多个 region，3×3 邻域里可能有多个携带它。
  // ⚠️ fillEnclave 内部只扫「本 column 与**岸线包络**（R+SHORE_NOISE_AMP）外接方形的交集」，
  // 且逐格走 inEnclaveRadius（局部半径）⇒ 岸线外一格都不碰。
  for (const layout of layouts) {
    if (layout.enclave) fillEnclave(column, seed, registry, layout.enclave);
  }

  // ---- 阶段 2.4：高台地带（Cloudland Tarn Zone）----
  //
  // 层序理由：台地整形必须在阶段 1 的 `fillColumn` 之后（它覆盖原始地层），
  // 而高台与装饰件在台地之后写（后写胜）。城市结构不该写进地带（地带已在 layout 层
  // 压制了 `city`，所以下面的阶段 2 对地带 region 是空转）。
  //
  // ⚠️ **y 参数是 `plateauY`，不是 `plateauY + 1`**（易错一格）：
  //   · 池底实心在 `plateauY - 1`、水在 `plateauY`；
  //   · `rasterizeStructure(type, x, y, z, …)` 把**最低那层写成 y**（内部是 `y + b.y - 1`，
  //     而产物已把最低点归一化为 b.y = 1）；
  //   · 故 `y = plateauY` ⇒ 台基最低层正好落在水那一层、坐在池底上（台体占掉它自己的水格）。
  //   传 `plateauY + 1` 会让整座高台**悬在水面上方一格**（区块层面看不出，只是台子浮在水上）。
  // ⚠️ **必须遍历全部 tarn layout，不能只取第一个**：3×3 邻域里可能同时有**两个**地带
  // （地带半径 160、region 边长 400，相邻两个 region 各自中奖是常见的 —— 实测
  // seed 12345 的 column(-188,-113) 邻域里同时有 (-9,-6) 与 (-8,-5) 两个）。
  // 写成 `layouts.map(l => l.tarn).find(Boolean)` 会只取字典序第一个，
  // 而它可能完全不覆盖本 column ⇒ **台地整形静默不生效**（池心 y=2 是空气不是水，
  // 方块层面看不出是取错了 layout），且纯函数单测全绿。
  const tarnLayouts = layouts.map((l) => l.tarn).filter(Boolean);
  for (const tarnLayout of tarnLayouts) {
    fillTarnPlateau(column, tarnLayout, seed, registry);

    // 祭坛（v2.30，用户 2026-10-31）：只在**离 City 最近的那个地带**（`layout.altar`）
    // 的圆心广场铺祭坛 —— 设置面板「高台」瞬移到达的就是它。
    //
    // ⚠️ **层序是载荷性的**：必须在 `fillTarnPlateau` **之后**（祭坛地表替换掉广场的
    //    tuff_bricks/smooth_stone_1，晚于台地整形才不会被它盖回去）。
    //    （v2.31 起祭坛地带已无紫晶柱 —— `computeTarnZone` 对 `altar` 地带不放 spire，
    //    故「早于紫晶柱」这条层序不再有实际效果；接线位置不动，若将来加回柱子，
    //    后写胜仍是正确语义。）
    // ⚠️ **AABB 早退**：祭坛占地 ±`ALTAR_ARM_LENGTH`（29，v2.82 重做后外环比广场半径大 1 格），
    //    而每个 column 的查询域里 3×3 邻域的全部地带 layout 都会进这个循环 —— 不早退会对
    //    每个不覆盖祭坛的 column 白跑 59×59 次 `altarSurfaceBlockAt`
    //    （与 tarns/decos 的 `placementIntersects` 同一手法）。
    if (tarnLayout.altar &&
        placementIntersects({ x: tarnLayout.cx, z: tarnLayout.cz }, ALTAR_ARM_LENGTH, ALTAR_ARM_LENGTH, column.cx, column.cz)) {
      rasterizeAltar(tarnLayout, setBlock);
    }

    // 8 座高台（`TARN_KEPT_TARN_IDS`；烘焙有 11 个产物，运行时只用 8 座）
    for (const t of tarnLayout.tarns) {
      const wx = Math.round(tarnLayout.cx + t.ring * Math.cos(t.ang));
      const wz = Math.round(tarnLayout.cz + t.ring * Math.sin(t.ang));
      // ⚠️ 轴对齐摆放下 AABB 半宽就是 `halfX` / `halfZ` 本身（spec DR-7 方案 1，不旋转）。
      //    不要写成 `halfX + halfZ`（那是旋转假设下的保守投影，轴对齐下会把裁剪框撑大一倍）。
      if (!placementIntersects({ x: wx, z: wz }, t.halfX, t.halfZ, column.cx, column.cz)) continue;
      // `rasterizeStructure` 签名不动（无 orientation 参数）—— 方案 1 不新增旋转机制。
      rasterizeStructure(t.variant, wx, tarnLayout.plateauY, wz, setBlock, column, registry, seed, false);
    }

    // 12 个装饰件：⚠️ **拱洞与紫晶柱的 y 口径不同**（DR-8 把拱洞移到了池外台地）：
    //   · 紫晶柱在**池内** → 最低层落在 `plateauY`（= 水那一层），坐在池底 `plateauY - 1` 上；
    //   · 拱洞在**池外台地** → 台地地表方块就在 `plateauY`，故最低层要落在 `plateauY + 1`
    //     （坐在地表之上）。传 `plateauY` 会把拱洞最底下一层**埋进台地地表**。
    for (const d of tarnLayout.decos) {
      const wx = Math.round(tarnLayout.cx + d.ring * Math.cos(d.ang));
      const wz = Math.round(tarnLayout.cz + d.ring * Math.sin(d.ang));
      if (!placementIntersects({ x: wx, z: wz }, d.halfX, d.halfZ, column.cx, column.cz)) continue;
      const dy = d.kind === 'arch' ? tarnLayout.plateauY + 1 : tarnLayout.plateauY;
      rasterizeStructure(d.variant, wx, dy, wz, setBlock, column, registry, seed, false);
    }

    // 3. 高台顶层换雪（v1.91，用户 2026-10-28 裁定：「一圈高台的位置用雪方块铺设……
    //    高台顶层也换雪」）。
    //
    // ⚠️ **必须在光栅化之后做**，不能在 `fillTarnPlateau` 里做 —— 那时高台还没长出来。
    // ⚠️ **只换「露天顶层那一格」**：用「向上第一格是空气」判据逐列找地表。
    //    写成「从 y=plateauY 到天上全部换」会把高台内部的楼层/墙面也换掉（那就不再是建筑了）。
    // ⚠️ **只在雪环带内换**（`TARN_ICE_RADIUS` 到 `TARN_SNOW_RADIUS` 的温度带）：
    //    高台环半径 58 落在带内（44~72），而紫晶柱内环 20 在冰区、拱洞环 96 在草斑区 ——
    //    如果全圆无条件换雪，会把冰区地面和草斑地面也变成雪。
    tarnSnowCap(column, tarnLayout, seed, registry, setBlock);

    // 4 朵巨型云（用户要求「原有云朵可以渲染」的额外一层 —— 与 `sky.cloudClusters` 的
    // 既有小云簇**并存**，不是替代）。
    //
    // ⚠️ y = `TARN_CLOUD_MIN_Y`（= 54），不是 `plateauY`：云是空中结构，不是台地附属物。
    // ⚠️ 半宽从 `KIT_METRICS` 读，**不要写 30 之类的字面量** —— 每个变体尺寸不同
    //    （实测 21×16×20 ~ 60×38×60），写死会让大云在部分 column 被误判不相交 → 缺半边
    //    且静默（方块层面看不出是裁剪判据写错了）。
    for (const cloud of tarnLayout.clouds) {
      const wx = Math.round(tarnLayout.cx + cloud.ring * Math.cos(cloud.ang));
      const wz = Math.round(tarnLayout.cz + cloud.ring * Math.sin(cloud.ang));
      const m = KIT_METRICS[cloud.variant];
      if (!m) continue;
      if (!placementIntersects({ x: wx, z: wz }, m.width / 2, m.depth / 2, column.cx, column.cz)) continue;
      rasterizeStructure(cloud.variant, wx, TARN_CLOUD_MIN_Y, wz, setBlock, column, registry, seed, false);
    }
  }

  // ---- 阶段 2：JSON 结构光栅化（AABB 覆盖本 column 的全部 placement）----
  if (cityLayout) {
    const all = [...cityLayout.placements, ...cityLayout.fillerPlacements];
    for (const p of all) {
      const fp = CITY_STRUCTURE_FOOTPRINT[p.type];
      const halfX = fp ? fp.halfX : 12; // filler tank 无 footprint 表项，用实测占地
      const halfZ = fp ? fp.halfZ : 12;
      if (!placementIntersects(p, halfX, halfZ, column.cx, column.cz)) continue;
      const surfaceY = getCitySurfaceY(p.x, p.z, cityLayout, seed);
      const centerY = (surfaceY === null ? cityLayout.baseHeight : surfaceY) + 1;
      rasterizeStructure(p.type, p.x, centerY, p.z, setBlock, column, registry, seed,
        GROUND_SUPPORT_TYPES.has(p.type));
    }
  }

  for (const layout of layouts) {
    // 海岛中心塔（表面 = 海平面）：塔占地 9×10 可跨 column，按 AABB 相交裁剪
    if (layout.island) {
      const t = layout.island;
      const fp = CITY_STRUCTURE_FOOTPRINT.tower;
      if (placementIntersects({ x: t.cx, z: t.cz }, fp.halfX, fp.halfZ, column.cx, column.cz)) {
        rasterizeStructure('tower', t.cx, ISLAND_SEA_LEVEL + 1, t.cz, setBlock, column, registry, seed, false);
      }
    }
    // 平地中心金字塔岛（mc-lite：y = 自然地形 h + 1，ground support 补平）：
    // 占地 34×39 必跨多 column，按 AABB 相交裁剪（仅中心 column 光栅化会被 chunk 切割）
    if (layout.plainLand) {
      const pl = layout.plainLand;
      const fp = CITY_STRUCTURE_FOOTPRINT.pyramidIsland;
      if (placementIntersects({ x: pl.cx, z: pl.cz }, fp.halfX, fp.halfZ, column.cx, column.cz)) {
        const h = generateHeight(pl.cx, pl.cz, seed);
        rasterizeStructure('pyramidIsland', pl.cx, h + 1, pl.cz, setBlock, column, registry, seed, true);
      }
    }
  }

  // ---- 阶段 2.7：撒布结构光栅化（M2 欠账补齐，flower_bed/pavilion/tall_well/house/沙漠结构）----
  // 候选在 region layout 层算一次（computeScatterCandidates，DR-13），这里只做 AABB 裁剪
  // 光栅化（与 pyramidIsland/tower 同模式）—— 每个候选点被所有相交 column 各自光栅化本 column
  // 部分，接缝无缝拼接（判定是 region 级纯函数，跨 column 结论恒一致）。
  //
  // 层序：放在 JSON 结构之后、空中结构之前 —— 撒布结构是地面级内容，须先于空中云/岛写入，
  // 但晚于城市 placement（mc-lite 城市后置填充在主结构之后，WorldWorker.js:1132）。
  // 复用上面预载阶段已收集的候选数组（勿在此重新收集 —— 重复声明 `scatterCandidates`
  // 会让整个模块 SyntaxError → 页面白屏，且重复扫一遍 layouts 是浪费）。
  //
  // 巨型金字塔锚点列表（阶段 2.7 的撒布剔除用）：只算一次，不每个候选重算
  const giantAnchors = layouts.map((l) => l.giantPyramid);
  // 竞技场锚点列表（同日手法，同一判据函数消费）
  const arenaAnchors = layouts.map((l) => l.arena);
  // 浅水高台锚点列表（同上）
  const shallowTarnAnchors = layouts.map((l) => l.shallowTarn);
  // 大竞技场锚点列表（同上手法，同一判据函数消费）
  const burningArenaAnchors = layouts.map((l) => l.burningArena);
  // 废弃堡垒锚点列表（同上手法，同一判据函数消费）
  const ruinedCitadelAnchors = layouts.map((l) => l.ruinedCitadel);
  // 丛林要塞锚点列表（同上手法，同一判据函数消费）
  const jungleFortressAnchors = layouts.map((l) => l.jungleFortress);
  // 神秘祭坛锚点列表（同上手法，同一判据函数消费）
  const mysticalSiteAnchors = layouts.map((l) => l.mysticalSite);
  const hedgeMazeAnchors = layouts.map((l) => l.hedgeMaze);
  const endCityAnchors = layouts.map((l) => l.endCity);
  const palaceAnchors = layouts.map((l) => l.palace);
  const xiuxianAnchors = layouts.map((l) => l.xiuxian);
  for (const arr of scatterCandidates) {
    for (let i = 0; i < arr.length; i += SCATTER_STRIDE) {
      const x = arr[i], y = arr[i + 1], z = arr[i + 2];
      const type = SCATTER_TYPES[arr[i + 3]];
      // 「远离主建筑 / 避开树 / 避开 flowerBed」等门控已在候选层（rollCityScatter）做过，
      // 这里只做几何裁剪，不重复判定（重复门控会引入第二份判据 → 红线 1）。
      //
      // ⚠️ **唯一例外：城市 bounds 内的「城市外撒布」必须在这里跳过**（同一判据
      // `inCityBounds`，不是第二份：候选层只能过滤**持有 city 布局的 region [0,0]**，
      // 而城市 bounds 可跨 region（实测 seed=12345 bounds=[0,566]×[-166,400]），
      // 落在 region [1,0] 扫描范围内那部分只有 apply.js 能判 —— 它拿得到 cityLayout）。
      // 不跳过的后果：城市外的落点用自然地形高度、而城内地面已被 generateCity 整形
      // → 房子飘在空中（实测悬空率 37%~90%，最高 15 格）。上游 mc-lite 是
      // `if (inCity) {...} else {城市外撒布}` 互斥（WorldWorker.js:793 / :1084-1086）。
      // 城市自己的撒布（cityScatter）不受影响。
      if (cityLayout && !cityScatterArrs.has(arr) && inCityBounds(x, z, cityLayout)) continue;
      // 巨型金字塔占地内的撒布候选一律不落地（用户裁定：巨型金字塔不与任何撒布结构重合）。
      // 判据函数在 `giant-pyramid.js`（与 `inCityBounds` 同手法：单一权威，不在此另写一份）。
      // 不剔除的后果：24 格高的小沙漠神殿会长在塔身内部（从外面看像塔上多出一块）；
      // 且因为金字塔在阶段 2.76 **后写胜**，被埋的神殿方块会被塔身覆盖掉一半，剩下的露在空里。
      if (inGiantPyramidFootprint(x, z, giantAnchors)) continue;
      // 竞技场占地内的撒布候选一律不落地（同上一行的手法与理由：用户要求「竞技场不要
      // 和其他实体重合」）。竞技场本身在阶段 2.9 光栅化（后写胜），但**只靠后写胜不够**：
      // 被埋的撒布结构会有一半露在竞技场外面（与巨型金字塔完全同形的缺陷）。
      if (inArenaFootprint(x, z, arenaAnchors)) continue;
      // 浅水高台整形区内的撒布候选一律不落地（同上手法与理由）。
      // 本结构已在阶段 2.45 光栅化完毕，而撒布在阶段 2.7 **后写胜** —— 不剔除的话
      // 花坛/亭子/房屋会直接长在湖面或高台上（方块层面看不出是缺了一道门控）。
      if (inShallowTarnFootprint(x, z, shallowTarnAnchors)) continue;
      // 大竞技场占地内的撒布候选一律不落地（用户 2026-11-09：「不要跟其他沙漠建筑重叠」）。
      // ⚠️ **只靠阶段 2.93 的后写胜不够**：被埋的沙漠神殿/村落会有一半露在碗身外面
      // （与巨型金字塔、围场完全同形的缺陷）—— 必须在候选层就剔除。
      // 判据函数 `inBurningArenaFootprint` 是唯一权威（与 `pointContext` 的植被让路共用同一份）。
      if (inBurningArenaFootprint(x, z, burningArenaAnchors)) continue;
      // 废弃堡垒占地内的撒布候选一律不落地（用户裁定：城西堡垒也不与其他沙漠建筑重叠）。
      // ⚠️ **只靠阶段 2.94 的后写胜不够**：被埋的沙漠神殿/村落会有一半露在堡垒外面
      // （与巨型金字塔、围场、大竞技场完全同形的缺陷）—— 必须在候选层就剔除。
      // 判据函数 `inRuinedCitadelFootprint` 是唯一权威（与 `pointContext` 的植被让路共用同一份）。
      if (inRuinedCitadelFootprint(x, z, ruinedCitadelAnchors)) continue;
      // 丛林要塞**整形区**内的撒布候选一律不落地（同废弃堡垒：后写胜盖不住，
      // 被埋的神殿/村落会有一半露在外面）。判据用整形区（含缓坡带）而不是占地。
      if (inJungleFortressTerraform(x, z, jungleFortressAnchors)) continue;
      // 神秘祭坛占地内的撒布候选一律不落地（同上手法）。
      // ☠️ 祭坛在阶段 2.97，比撒布 2.7 **后写胜** —— 但被埋的花坛/亭子会有一半
      //   露在祭坛围栏外面（与巨型金字塔/围场完全同形的缺陷）⇒ 必须在候选层就剔除。
      if (inMysticalSiteFootprint(x, z, mysticalSiteAnchors)) continue;
      // 树篱迷宫占地内的撒布候选一律不落地（同上手法，阶段 2.98）。
      if (inHedgeMazeFootprint(x, z, hedgeMazeAnchors)) continue;
      // 沙漠恶地高山占地内的撒布候选一律不落地（同上手法）。
  // ☠️ 山在阶段 **2.3** 先写、撒布在 2.7 **后写胜** ⇒ 不剔除的话沙漠神殿/村落会直接长在崖壁上。
  const desertMesaAnchors = layouts.map((l) => l.desertMesa);
  if (inMesaFootprint(x, z, desertMesaAnchors)) continue;
  // 末地城整形区（占地 + 20 格台阶裙边）内的撒布候选一律不落地（同上手法，阶段 2.99）。
  if (inEndCityTerraform(x, z, endCityAnchors)) continue;
  // 宫殿占地内的撒布候选一律不落地（同上手法，阶段 2.991）。
  if (inPalaceFootprint(x, z, palaceAnchors)) continue;
  // 修仙山庄占地内的撒布候选一律不落地（2026-12-21；含 fp.real 足迹探入，同 hedgeMaze/endCity 写法）。
  if (inXiuxianFootprint(x, z, xiuxianAnchors)) continue;
  const fp = SCATTER_FOOTPRINT[type];
      if (!fp) continue;
      // ☠️ **中心在占地外但足迹探进来也要剔**（本轮自审实测）：
      //   seed 88888 的 uglyHouse 中心在本地 (23,−34)（占地外）但 z 半宽 10
      //   ⇒ 伸进 −26 的占地，写出 iron 等方块。只判中心会漏。
      //   用 `fp.real`（真实包围盒）而不是 halfX/halfZ（后者是保守外接）。
      if (hedgeMazeAnchors.some((a) => a &&
          x + fp.real.maxX >= a.wx + HEDGE_MAZE_LOCAL_MIN &&
          x + fp.real.minX <= a.wx + HEDGE_MAZE_LOCAL_MAX &&
          z + fp.real.maxZ >= a.wz + HEDGE_MAZE_LOCAL_MIN &&
          z + fp.real.minZ <= a.wz + HEDGE_MAZE_LOCAL_MAX)) continue;
      // 修仙山庄同口径：撒布中心在占地外但 fp.real 足迹探进来也要剔（183×187 周长大）。
      if (xiuxianAnchors.some((a) => a &&
          x + fp.real.maxX >= a.wx + XIUXIAN_LOCAL_MIN_X &&
          x + fp.real.minX <= a.wx + XIUXIAN_LOCAL_MAX_X &&
          z + fp.real.maxZ >= a.wz + XIUXIAN_LOCAL_MIN_Z &&
          z + fp.real.minZ <= a.wz + XIUXIAN_LOCAL_MAX_Z)) continue;
      // 末地城同口径：撒布中心在整形区外但足迹探进来也要剔（含 20 格裙边）。
      if (endCityAnchors.some((a) => a &&
          x + fp.real.maxX >= a.wx + END_CITY_LOCAL_MIN_X - END_CITY_SKIRT_BAND &&
          x + fp.real.minX <= a.wx + END_CITY_LOCAL_MAX_X + END_CITY_SKIRT_BAND &&
          z + fp.real.maxZ >= a.wz + END_CITY_LOCAL_MIN_Z - END_CITY_SKIRT_BAND &&
          z + fp.real.minZ <= a.wz + END_CITY_LOCAL_MAX_Z + END_CITY_SKIRT_BAND)) continue;
      if (!placementIntersects({ x, z }, fp.halfX, fp.halfZ, column.cx, column.cz)) continue;
      // 代码生成类型走映射表（house/ship），其余走 JSON 光栅化。
      // 用映射表而非 if/else if 链 —— 加第三个代码生成类型时不用改分支逻辑。
      const codeGen = CODE_GENERATORS[type];
      if (codeGen) {
        codeGen(x, y, z, setBlock, seed);
      } else {
        rasterizeStructure(type, x, y, z, setBlock, column, registry, seed,
          GROUND_SUPPORT_TYPES.has(type));
      }
    }
  }

  // ---- 阶段 2.7 末尾：构建「pavilion 覆盖格集合」（供阶段 3 城市树让路，v2.2）----
  // 用户 2026-10-28：「渲染的时候注意不要跟其他实体有重叠」。实测（seed 12345）修复前
  // **82/174** 个 pavilion 的占地内有城市树（共 124 格）。
  //
  // 根因：阶段 3 城市树在阶段 2.7 撒布**之后**跑，而 `makeColumnSetter` 对未注册名字是后写胜、
  // **无占用格守卫** → 树冠直接把亭子屋顶打穿（树完全长在亭子里，方块层面看不出是缺陷）。
  //
  // ⚠️ **为什么在这里构建而不是逐点判**：pavilion 候选可从多个邻域 layout 的 `cityScatter`
  // 里来（城市 bounds 可跨 region），而阶段 3 是逐格循环（10 万次量级）—— 在那里对每个格
  // 扫全部候选是 O(n·m)。这里一次构建 Set、阶段 3 只做 O(1) 查。
  //
  // ⚠️ 外扩量 = `VEGETATION_EXT`（= 树冠半径 3）：树冠最远能伸出基部 3 格，所以「基部落在
  // 真实框外扩 3 格内」的树都可能打到亭子上。
  // ⚠️ **不要外扩到 2 倍**（试过）：那会把覆盖区撑到 12×18，实测把城市中心正常生长的
  // 城市树大片误删 —— `test-vegetation.js` 的「城市残丘清除后：树植根城市地表」直接 FAIL
  // （fixture 点 (311,-88) 距最近 pavilion (308,-95) 是 dt=(3,7)，在真实框外、但落在 2 倍外扩带里）。
  // 1 倍外扩实测已经做到「pavilion 真实框内外来树方块 0 格」（EXT=3/4/6 三档实测都是 0）。
  const pavilionCover = buildPavilionCovers(scatterCandidates, cityScatterArrs, VEGETATION_EXT);

  // ---- 阶段 2.75：Cloudland 高台（桌山景观）----
  // 层序理由：撒布结构（2.7）是地面级小内容，先写；高台是地面级固定景观，在其上（后写胜）；
  // 巨树（2.8）有 allowedAt 判据可避让，故高台先于巨树。
  //
  // 让路必须在**这里**判而不能在候选层：城市 bounds 可跨 region（实测 seed=12345
  // bounds x∈[0,566]），只有持有 city 的 region [0,0] 拿得到 cityLayout —— 与 v1.74
  // 修「City 里 house 悬空」的判据落点完全同源（见 scatter.js 的口径差异②）。
  // `pointContext().kind !== 'normal'` 一次性排除：城市 / 金字塔 / 平地 / 雪原 / 冰封山 /
  // 海岛（island/snow/fm/none/city/water 六类），只允许纯自然陆地。

  // ---- 阶段 2.76：巨型金字塔（Giant Pyramid Epic）----
  // 层序理由：撒布结构（2.7）与高台（2.75）都是地面级内容，先写；金字塔是 24 格高的大型结构，
  // 在其上（后写胜）；巨树（2.8）有 allowedAt 判据可避让（`pointContext` 已对金字塔占地返回
  // `kind:'none'`），故金字塔先于巨树。
  //
  // 让路已在候选层做过（城市 / 地标 / 空岛 / 高台），这里只做两项**纵深防御**：
  //   ① 城市 bounds —— 候选层用的是 `getCityBoundsForSeed` 的同一份数据，理论上不会命中，
  //      但城市 bounds 可跨 region（实测 4 个），这里用 cityLayout 再判一次零成本；
  //   ② 高台 —— **只在同一 region** 可能相交（内缩量保证相邻 region 不相交，见 spec DR-7），
  //      候选层已排除，这里再判一次防“将来有人改内缩量”。
  for (const layout of layouts) {
    const anchor = layout.giantPyramid;
    if (!anchor) continue;
    if (cityLayout &&
        anchor.wx + PYRAMID_HALF >= cityLayout.minX && anchor.wx - PYRAMID_HALF <= cityLayout.maxX &&
        anchor.wz + PYRAMID_HALF >= cityLayout.minZ && anchor.wz - PYRAMID_HALF <= cityLayout.maxZ) continue;
    if (!placementIntersects({ x: anchor.wx, z: anchor.wz }, PYRAMID_HALF, PYRAMID_HALF, column.cx, column.cz)) continue;
    // 不补 groundSupport：底层是满铺 49×49 实心（2401 格），补柱会在沙漠里插 2401 根沙柱
    rasterizeStructure('giantPyramid', anchor.wx, anchor.floorY + 1, anchor.wz,
      setBlock, column, registry, seed, false);
  }

  // ---- 阶段 2.8：巨树景观（Giant Trees Epic）----
  // 候选在 region 层算好（computeGiantTreeCandidates），这里：合并邻域候选 → 排除（地标/撒布/城市）→ 光栅化 →
  // 返回覆盖窗口供阶段 3 抑制旧植被。排除只允许 pointContext 为 normal/water 的点（water = 树冠悬在水面上）。
  const giant = applyGiantTrees(column, layouts, seed, registry, {
    ext: VEGETATION_EXT,
    allowedAt: giantAllowedAtFor(layouts, cityLayout, seed),
  });

  // ---- 阶段 2.85：杜鹃树（Azalea Trees Epic）----
  // 层序理由：在巨树之后（杜鹃树给巨树让路 —— 巨树 AABB 达 17×17，重叠时必须由巨树胜出），
  // 在阶段 3 植被之前（阶段 3 的旧植物按覆盖窗口抑制，与巨树同一机制）。
  //
  // 让路判据复用 `pointContext` 的 kind：只允许 natural 陆地 + AZALEA biome
  // （`pointContext` 已一次覆盖城市/金字塔/平地/雪原/冰封山/海岛/高台地带 —— **不要为每一处各写一份**）。
  // ⚠️ 额外要求 biome === 'AZALEA'：候选层已判过，这里是纵深防御（allowedAt 的九点采样会
  // 落到树冠边缘，而树冠可能越过 biome 边界）。`pointContext` 只在 kind==='normal' 时带 biome。
  const azalea = applyAzaleaTrees(column, layouts, seed, registry, {
    ext: VEGETATION_EXT,
    // 锚点判据 = 必须落在 AZALEA 陆地；树冠九点判据 = 只要不被地标占住（见函数注释的实测理由）
    allowedAt: azaleaAllowedAtFor(layouts, cityLayout, seed),
    crownAllowedAt: azaleaCrownAllowedAtFor(layouts, cityLayout, seed),
    // 巨树变体数据：杜鹃树的「树干间距」判据要按巨树的**真实树干列**算（不能只用锚点 ——
    // 实测巨树树干相对锚点最多偏 ±5 格，只用锚点会漏判到 1 格）。
    // ⚠️ 必须在这里显式传入：`getGiantTreesSync()` 在页面主线程恒 null（巨树数据只在 Worker 加载），
    // 靠它自取会让判据静默退化（不报错，只是「间距没生效」）。
    giantData: getGiantTreesSync(),
  });

  // ---- 阶段 2.9：城门竞技场（Arena，2026-10-29）----
  // 层序理由：
  //   · 在巨型金字塔（2.76）与巨树（2.8）**之后** —— 竞技场是用户明确要求「不要和
  //     其他实体重合」的人工结构，后写胜保证不会被树冠/塔身打穿；
  //   · 在空中结构（2.5）**之前** —— 空岛/云在 Y=55 以上，与竞技场（贴地）不冲突，
  //     保持「地面级内容先于空中内容」的既有层序。
  //
  // 让路已经在别处做完，这里只做三件事（顺序载荷性，见 spec DR-6）：
  //   ① **清空占地内 [floorY+1, naturalH]**：不清的话占地内高处的土丘会从地板里长出来；
  //   ② **补实地板下方的空洞**（cave 挖出来的）：不补的话玩家挖开地板会掉进洞穴；
  //   ③ **光栅化**：落位 y = floorY - (floorRow - 1)，使**地板层**（归一化 y=floorRow）
  //     正好落在 floorY（占地内最低自然高度）—— 用户要求「高度贴合周围地形的最低点」。
  const stoneId = registry.idOf('stone');
  for (const layout of layouts) {
    const a = layout.arena;
    if (!a) continue;
    if (!placementIntersects({ x: a.wx, z: a.wz }, ARENA_HALF_X, ARENA_HALF_Z, column.cx, column.cz)) continue;

    const lx0 = Math.max(0, a.wx - ARENA_HALF_X - column.cx * 16);
    const lx1 = Math.min(15, a.wx + ARENA_HALF_X - column.cx * 16);
    const lz0 = Math.max(0, a.wz - ARENA_HALF_Z - column.cz * 16);
    const lz1 = Math.min(15, a.wz + ARENA_HALF_Z - column.cz * 16);
    for (let lx = lx0; lx <= lx1; lx++) {
      for (let lz = lz0; lz <= lz1; lz++) {
        const wx = column.cx * 16 + lx;
        const wz = column.cz * 16 + lz;
        const naturalH = nativeHeightOf(wx, wz, seed);
        // ① 清空地板以上、自然地表以下的凸起
        // ⚠️ 上界取 nativeHeightOf（= fillColumn 的填充上界），不是 generateHeight：
        //    旧口径在 native 借地格上低一格 ⇒ 顶那层草皮从地板里长出来。
        //    实测 seed 11726175 围场占地内 1634 格漏清（默认 seed 12345 为 0，故判据须换 seed）。
        for (let y = a.floorY + 1; y <= naturalH; y++) {
          column.blocks[blockIndex(lx, y, lz)] = 0;
          column.meta[blockIndex(lx, y, lz)] = 0;
        }
        // ② 补实地板正下方的空洞（**cave 是在 fillColumn 之后挖的** —— 实测占地内
        //    236 列在地板正下方是空，最深 21 格）。不补的话玩家挖开地板就掉进洞里；
        //    用城市地下同款 `stone` 填（与 `generateCity` 补水体缺口的手法一致：
        //    「清成 air 会造出空洞，挖下去掉进洞里比看到水更糟」）。
        //    上限 `ARENA_SUPPORT_MAX_DEPTH` 是安全阀：超过它就让它空着（极深的洞不应
        //    被一根 30 格的实心柱填满 —— 那会让地下矿洞突然断头）。
        for (let d = 1; d <= ARENA_SUPPORT_MAX_DEPTH; d++) {
          const y = a.floorY - d;
          if (y < WORLD_MIN_Y) break;
          if (column.blocks[blockIndex(lx, y, lz)] !== 0) break;
          column.blocks[blockIndex(lx, y, lz)] = stoneId;
          column.meta[blockIndex(lx, y, lz)] = 0;
        }
      }
    }

    // ③ 光栅化（**不补 groundSupport**：上面已显式把地板下方补实，而
    //    `groundSupport` 会从本地 y=1（地板层）向下探 5 格补柱 —— 那对地板层没用，
    //    还会在水池底（归一化 y=1）外再插一圈柱子）
    const floorRow = floorRowOf('arenaGrass');
    rasterizeStructure('arenaGrass', a.wx, a.floorY - (floorRow - 1), a.wz,
      setBlock, column, registry, seed, false);
  }

  // ---- 阶段 2.93：大竞技场（burning arena，v2.85，城东沙漠）----
  // 层序理由：
  //   · 在围场（2.9）之后、空中结构（2.5）之前 —— 同为「地面级人工结构后写胜」语义；
  //   · 空岛已在 layout 层被压制（`suppressSkyIslands`），不会与本结构相撞（用户 2026-11-09
  //     裁定「大竞技场上面的空岛可以先不显示，空岛给大竞技场让路」）。
  //
  // 让路已在别处做完（撒布剔除 + `pointContext` 植被让路 + 地标/金字塔/空岛压制），
  // 这里只做三件事（顺序载荷性，同围场）：
  //   ① 清空占地内 [floorY+1, naturalH]：不清的话沙漠沙丘会从地板里冒出来；
  //   ② 补实基座下方的空洞（cave 挖出来的）：不补的话玩家挖穿基座会掉进洞穴；
  //   ③ 光栅化：落位 y = floorY - (floorRow - 1)，使地板层（归一化 y=floorRow）正好落在 floorY。
  for (const layout of layouts) {
    const ba = layout.burningArena;
    if (!ba) continue;
    if (!placementIntersects({ x: ba.wx, z: ba.wz }, BURNING_ARENA_HALF, BURNING_ARENA_HALF, column.cx, column.cz)) continue;

    const baFloorRow = floorRowOf('burningArena');
    const baBaseDepth = baFloorRow - 1;   // 基座层数（归一化 y=1..floorRow-1，实测 9 层）

    const lx0 = Math.max(0, ba.wx - BURNING_ARENA_HALF - column.cx * 16);
    const lx1 = Math.min(15, ba.wx + BURNING_ARENA_HALF - column.cx * 16);
    const lz0 = Math.max(0, ba.wz - BURNING_ARENA_HALF - column.cz * 16);
    const lz1 = Math.min(15, ba.wz + BURNING_ARENA_HALF - column.cz * 16);
    for (let lx = lx0; lx <= lx1; lx++) {
      for (let lz = lz0; lz <= lz1; lz++) {
        const wx = column.cx * 16 + lx;
        const wz = column.cz * 16 + lz;
        const naturalH = nativeHeightOf(wx, wz, seed);
        // ① 清空地板以上、自然地表以下的沙丘凸起（沙漠 span≤5，最多清 5 层）
        // ⚠️ 上界与 fillColumn 同口径（见围场那一段的理由）。DESERT 不借地 ⇒ 当前逐位等价，
        //    但口径必须统一：将来若放宽借地范围，这里不会静默漏清。
        for (let y = ba.floorY + 1; y <= naturalH; y++) {
          column.blocks[blockIndex(lx, y, lz)] = 0;
          column.meta[blockIndex(lx, y, lz)] = 0;
        }
        // ② 补实基座下方的空洞（基座占 floorY-baBaseDepth .. floorY-1，下方从 floorY-baBaseDepth-1 起）
        for (let d = 1; d <= ARENA_SUPPORT_MAX_DEPTH; d++) {
          const y = ba.floorY - baBaseDepth - d;
          if (y < WORLD_MIN_Y) break;
          if (column.blocks[blockIndex(lx, y, lz)] !== 0) break;
          column.blocks[blockIndex(lx, y, lz)] = stoneId;
          column.meta[blockIndex(lx, y, lz)] = 0;
        }
      }
    }

    // ③ 光栅化（不补 groundSupport：基座 9 层已足够，补柱会在碗底外多插一圈）
    rasterizeStructure('burningArena', ba.wx, ba.floorY - (baFloorRow - 1), ba.wz,
      setBlock, column, registry, seed, false);
  }

  // ---- 阶段 2.94：废弃堡垒（Ruined Citadel，v2.89，城西干燥沙漠）----
  // 层序理由：
  //   · 在大竞技场（2.93）之后、空中结构（2.5）之前 —— 同为「地面级人工结构后写胜」语义；
  //   · 空岛已在 layout 层被压制（`suppressSkyIslands`）。⚠️ 本结构塔顶只有 floorY+18
  //     （世界 y=17~22）而空岛底 y≥40 ⇒ 当前恒不相撞，压制项是「将来加高塔楼」的预留。
  //
  // 让路已在别处做完（撒布剔除 + `pointContext` 植被让路 + 地标/金字塔压制），
  // 这里只做两件事（顺序载荷性，同大竞技场）：
  //   ① 清空占地内 [floorY+1, naturalH] 的沙丘凸起；
  //   ② 光栅化：落位 y = floorY - (floorRow - 1)，使甲板层（归一化 y=45）正好落在 floorY。
  //
  // ⚠️ **① 是实测必需的，不是照抄大竞技场的保险动作**：甲板在 floorY = 占地**最低**地表，
  //    而 span≤5 ⇒ 8 个 seed 实测 **88.8%~93.3%** 的列自然地表高出甲板（最多 5 格）。
  //    又因为甲板覆盖率只有 **71.6%**（8,197/11,448，废墟形态刻意不满铺），那 28.4% 的
  //    开口处若不清空，沙丘会直接从甲板平面里冒出来 1~5 格。
  // ⚠️ **必须先清后光栅化**：塔楼在甲板以上（ny=46..63 → 世界 y=floorY+1..floorY+18），
  //    与沙丘清空区间重叠。反序会把刚写好的塔楼底部清掉。
  // ⚠️ **不需要「补实基座下方空洞」**（大竞技场的 ②）：本结构甲板以下是 44 层地牢，
  //    底部为实心 end_stone 锥体，且**后写胜**于 `carveCaves` ⇒ 洞穴已被结构自身覆盖。
  //    （大竞技场需要补是因为它的碗底只有 9 层基座，下方是 cave 挖空的天然岩层。）
  for (const layout of layouts) {
    const rc = layout.ruinedCitadel;
    if (!rc) continue;
    // ⚠️ x/z 半宽不同（53/54），必须分开传（本结构不是正方形）
    if (!placementIntersects({ x: rc.wx, z: rc.wz }, RUINED_CITADEL_HALF_X, RUINED_CITADEL_HALF_Z,
      column.cx, column.cz)) continue;

    const lx0 = Math.max(0, rc.wx - RUINED_CITADEL_HALF_X - column.cx * 16);
    const lx1 = Math.min(15, rc.wx + RUINED_CITADEL_HALF_X - column.cx * 16);
    const lz0 = Math.max(0, rc.wz - RUINED_CITADEL_HALF_Z - column.cz * 16);
    const lz1 = Math.min(15, rc.wz + RUINED_CITADEL_HALF_Z - column.cz * 16);
    for (let lx = lx0; lx <= lx1; lx++) {
      for (let lz = lz0; lz <= lz1; lz++) {
        const wx = column.cx * 16 + lx;
        const wz = column.cz * 16 + lz;
        const naturalH = nativeHeightOf(wx, wz, seed);
        // ① 清空甲板以上、自然地表以下的沙丘凸起（沙漠 span≤5，最多清 5 层）
        // ⚠️ 上界与 fillColumn 同口径（同大竞技场）。
        for (let y = rc.floorY + 1; y <= naturalH; y++) {
          column.blocks[blockIndex(lx, y, lz)] = 0;
          column.meta[blockIndex(lx, y, lz)] = 0;
        }
      }
    }

    // ② 光栅化（不补 groundSupport：甲板以下全是实心结构体/地牢房间，补柱会把房间填实）
    const rcFloorRow = floorRowOf('ruinedCitadel');
    rasterizeStructure('ruinedCitadel', rc.wx, rc.floorY - (rcFloorRow - 1), rc.wz,
      setBlock, column, registry, seed, false);
  }

  // ---- 阶段 2.95：丛林要塞（Jungle Fortress，v3.13 移植 / v3.18 地形耦合）----
  //
  // 层序：在废弃堡垒（2.94）之后、空中结构（2.5）之前 —— 保持「地面级内容先于
  // 空中内容」的既有层序；与废弃堡垒已在锚点层互斥，先后不影响结果。
  //
  // ⚠️ **v3.18 删除了削平整形**（旧① `fillJungleFortressGround`）：地形保留自然起伏，
  //    结构整体抬到 `jf.floorY`（= baseY，占地自然高度 75 分位），底面悬空处由石墩托底。
  //    旧层序约束「不得先整形后光栅化」自动满足（无整形）。
  //
  // ⚠️ **不补 groundSupport**（第 9 参仍 false）：那套是「贴地层向下探 ≤5 格」，
  //    与墩的「逐列补到自然地表」语义不同（墩高最大 22 > 5），两者叠加会重复写且探不到底。
  //
  // ⚠️ **墩必须在光栅化之后**（DR-8）：墩逐格守 `blocks[idx]===0`，
  //    先光栅化能确保产物已写入的格（含显式 air）不被墩覆盖。
  const jfAnchors = layouts.map((l) => l.jungleFortress).filter(Boolean);
  const jfData = jfAnchors.length ? await loadStructure('jungleFortress') : null;
  // ⚠️ 产物一加载就登记：`jungleFortressSurfaceYAt` 的**纯查询路径**（瞬移/单测/
  //    还没写到裙边的 column）也要能拿到包络场 T，不能依赖 fillSkirt 跑过。
  if (jfData) noteJungleFortressData(jfData);
  for (const jf of jfAnchors) {
    // 裁剪用植被管理区半宽（含 16 格外延）：后续墩/裙边也在这一带写
    const jfBX = JUNGLE_FORTRESS_HALF_X + JUNGLE_FORTRESS_SLOPE_BAND;
    const jfBZ = JUNGLE_FORTRESS_HALF_Z + JUNGLE_FORTRESS_SLOPE_BAND;
    if (!placementIntersects({ x: jf.wx, z: jf.wz }, jfBX, jfBZ, column.cx, column.cz)) continue;
    // ① 光栅化：floorRow 层坐在 baseY 上
    const jfFloorRow = floorRowOf('jungleFortress');
    rasterizeStructure('jungleFortress', jf.wx, jf.floorY - (jfFloorRow - 1), jf.wz,
      setBlock, column, registry, seed, false);
    // ② 石墩托底 + 地下房间漏底修补
    fillJungleFortressPiers(column, jf, seed, registry, jfData);
    // ③ 接壤阶梯过渡裙边（DR-10）—— 必须在墩之后（它读墩顶作为包络源）
    fillJungleFortressSkirt(column, jf, seed, registry, jfData);
  }

  // ---- 阶段 2.96：Wilden Den（城南森林斑块中心，2026-12-02）----
  //
  // 与丛林要塞同构：先光栅化再逐列补 mud 石墩。**不做裙边/beard_thin**（spec N1）。
  //
  // ☠️ **baseY 在这里算，不在 layout 层**：layout 是同步纯函数、跑在 preload 之前，
  //    拿不到产物几何（colMinNy）。本阶段已 await loadStructure ⇒ 此处才是唯一能算对的地方。
  //    （计划原写「layout 携带真实 floorY」，实测不可行 —— 已记 ledger 裁定。）
  // ☠️ **墩必须在光栅化之后**（同 DR-8）：墩逐格守 blocks[idx]===0，
  //    先光栅化能确保产物已写入的格不被墩覆盖。
  // ☠️ **不补 groundSupport**（第 9 参 false）：那套是「贴地层向下探 ≤5 格」，
  //    与墩的「逐列补到自然地表」语义不同，叠加会重复写且探不到底。
  const wdAnchors = layouts.map((l) => l.wildenDen).filter(Boolean);
  const wdData = wdAnchors.length ? await loadStructure('wildenDen') : null;
  if (wdData) noteWildenDenData(wdData);
  const wdGeo = wdData ? wildenDenGeometry(wdData) : null;
  for (const wd of wdAnchors) {
    const wdBX = WILDEN_DEN_HALF_X + WILDEN_DEN_VEG_BAND;
    const wdBZ = WILDEN_DEN_HALF_Z + WILDEN_DEN_VEG_BAND;
    if (!placementIntersects({ x: wd.wx, z: wd.wz }, wdBX, wdBZ, column.cx, column.cz)) continue;
    const baseY = Number.isFinite(wd.floorY) ? wd.floorY : wildenDenBaseY(wd.wx, wd.wz, seed, wdGeo);
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: wd.wx, wz: wd.wz, floorY: baseY };
    // ① 光栅化：FLOOR_ROW 层坐在 baseY 上（用 -data.js 冻结常量，不用 floorRowOf）
    rasterizeStructure('wildenDen', wd.wx, baseY - (WILDEN_DEN_FLOOR_ROW - 1), wd.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 mud 石墩托底
    fillWildenDenPiers(column, anchor, seed, registry, wdData);
  }

  // ---- 阶段 2.97：神秘祭坛（MineColonies mysticalsite2，2026-12-02）----
  //
  // 层序理由（spec §5）：必须在植被（阶段 3）之前 —— 树要长在祭坛周围而不是穿过它；
  // 必须在撒布（2.7）之后 —— 祭坛要压住撒布物。紧跟妖巢 2.96，两者同构。
  //
  // ☠️ **baseY 在这里算**（同妖巢）：layout 是同步纯函数、跑在 preload 之前，
  //    拿不到产物几何（colMinNy）。本阶段已 await loadStructure ⇒ 此处才能算对。
  // ☠️ **墩必须在光栅化之后**：墩逐格守 blocks[idx]===0。
  // ☠️ **不补 groundSupport**（第 9 参 false）：那套是「贴地层向下探 ≤5 格」，语义不同。
  const msAnchors = layouts.map((l) => l.mysticalSite).filter(Boolean);
  const msData = msAnchors.length ? await loadStructure('mysticalSite') : null;
  if (msData) noteMysticalSiteData(msData);
  const msGeo = msData ? mysticalSiteGeometry(msData) : null;
  for (const ms of msAnchors) {
    const msBX = MYSTICAL_SITE_HALF_X + MYSTICAL_SITE_VEG_BAND;
    const msBZ = MYSTICAL_SITE_HALF_Z + MYSTICAL_SITE_VEG_BAND;
    if (!placementIntersects({ x: ms.wx, z: ms.wz }, msBX, msBZ, column.cx, column.cz)) continue;
    const baseY = Number.isFinite(ms.floorY) ? ms.floorY : mysticalSiteBaseY(ms.wx, ms.wz, seed, msGeo);
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: ms.wx, wz: ms.wz, floorY: baseY };
    // ① 光栅化：FLOOR_ROW 层坐在 baseY 上（用 -data.js 冻结常量，不用 floorRowOf）
    rasterizeStructure('mysticalSite', ms.wx, baseY - (MYSTICAL_SITE_FLOOR_ROW - 1), ms.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 dirt 石墩托底
    fillMysticalSitePiers(column, anchor, seed, registry, msData);
  }

  // ---- 阶段 2.98：树篱迷宫（MineColonies hedgemaze，2026-12-03）----
  //
  // 层序理由（spec §5）：必须在植被（阶段 3）之前 —— 仙人掌要长在迷宫周围而不是穿过它；
  // 必须在撒布（2.7）之后 —— 迷宫要压住撒布物。紧跟祭坛 2.97，三者同构。
  //
  // ☠️ **baseY 在这里算**（同妖巢/祭坛）：layout 是同步纯函数、跑在 preload 之前，
  //    拿不到产物几何（colMinNy）。本阶段已 await loadStructure ⇒ 此处才能算对。
  // ☠️ **墩必须在光栅化之后**：墩逐格守 blocks[idx]===0。
  // ☠️ **不补 groundSupport**（第 9 参 false）：那套是「贴地层向下探 ≤5 格」，语义不同。
  // ☠️ **墩材质是 sand 不是 dirt**：沙漠地表是 [sand,sand]，观感是「沙丘自己托起迷宫」。
  const hmAnchors = layouts.map((l) => l.hedgeMaze).filter(Boolean);
  const hmData = hmAnchors.length ? await loadStructure('hedgeMaze') : null;
  if (hmData) noteHedgeMazeData(hmData);
  const hmGeo = hmData ? hedgeMazeGeometry(hmData) : null;
  for (const hm of hmAnchors) {
    const hmBX = HEDGE_MAZE_HALF_X + HEDGE_MAZE_VEG_BAND;
    const hmBZ = HEDGE_MAZE_HALF_Z + HEDGE_MAZE_VEG_BAND;
    if (!placementIntersects({ x: hm.wx, z: hm.wz }, hmBX, hmBZ, column.cx, column.cz)) continue;
    const baseY = Number.isFinite(hm.floorY) ? hm.floorY : hedgeMazeBaseY(hm.wx, hm.wz, seed, hmGeo);
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: hm.wx, wz: hm.wz, floorY: baseY };
    // ① 光栅化：FLOOR_ROW 层坐在 baseY 上（用 -data.js 冻结常量，不用 floorRowOf）
    rasterizeStructure('hedgeMaze', hm.wx, baseY - (HEDGE_MAZE_FLOOR_ROW - 1), hm.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 sand 石墩托底
    fillHedgeMazePiers(column, anchor, seed, registry, hmData);
  }

  // ---- 阶段 2.99：末地城（End City，用户提供 `.schem`，2026-12-16）----
  // 层序：在树篱迷宫（2.98）之后、空中结构（2.5）之前 —— 地面级人工结构后写胜；
  // 空岛已在 layout 层逐岛剔除，云在下面阶段 2.5 走 skipAt 门控。
  //
  // ☠️ `floorY` 由锚点纯函数给出（占地内自然最高 + 1，不依赖产物几何）。
  // ☠️ 石墩必须在光栅化之后（逐格守 blocks[idx]===0）；浮空船列（minNy > FLOOR_ROW）不补柱。
  // ☠️ 不补 groundSupport（第 9 参 false）：语义与墩不同。
  const ecAnchors = layouts.map((l) => l.endCity).filter(Boolean);
  const ecData = ecAnchors.length ? await loadStructure('endCity') : null;
  if (ecData) noteEndCityData(ecData);
  for (const ec of ecAnchors) {
    const ecBX = END_CITY_HALF_X + END_CITY_VEG_BAND;
    const ecBZ = END_CITY_HALF_Z + END_CITY_VEG_BAND;
    if (!placementIntersects({ x: ec.wx, z: ec.wz }, ecBX, ecBZ, column.cx, column.cz)) continue;
    const baseY = ec.floorY;
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: ec.wx, wz: ec.wz, floorY: baseY };
    // ① 光栅化：FLOOR_ROW（平台层）坐在 baseY 上（用 -data.js 冻结常量，不用 floorRowOf）
    rasterizeStructure('endCity', ec.wx, baseY - (END_CITY_FLOOR_ROW - 1), ec.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 sand 石墩托底（只补与主岛相连的列，跳过浮空船）
    fillEndCityPiers(column, anchor, seed, registry, ecData);
    // ③ 边缘随机台阶裙边（只抬不削，衔接悬崖底部地面）
    fillEndCitySkirt(column, anchor, seed, registry, ecData);
  }

  // ---- 阶段 2.991：宫殿（Palace，用户提供 `.schem`，2026-12-16，方案 2）----
  // 层序：在末地城（2.99）之后、空中结构（2.5）之前 —— 地面级人工结构后写胜。
  // ☠️ `floorY` 由锚点纯函数给出（占地内自然最高 + 1，不依赖产物几何）。
  // ☠️ 石墩必须在光栅化之后（逐格守 blocks[idx]===0）。
  const palaceAnchorsForStage = layouts.map((l) => l.palace).filter(Boolean);
  const palaceData = palaceAnchorsForStage.length ? await loadStructure('palace') : null;
  if (palaceData) notePalaceData(palaceData);
  for (const pl of palaceAnchorsForStage) {
    const plBX = PALACE_HALF_X + PALACE_VEG_BAND;
    const plBZ = PALACE_HALF_Z + PALACE_VEG_BAND;
    if (!placementIntersects({ x: pl.wx, z: pl.wz }, plBX, plBZ, column.cx, column.cz)) continue;
    const baseY = pl.floorY;
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: pl.wx, wz: pl.wz, floorY: baseY };
    // ① 光栅化：FLOOR_ROW（地台层）坐在 baseY 上（用 -data.js 冻结常量）
    rasterizeStructure('palace', pl.wx, baseY - (PALACE_FLOOR_ROW - 1), pl.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 sand 石墩托底
    fillPalacePiers(column, anchor, seed, registry, palaceData);
  }

  // ---- 阶段 2.992：修仙山庄（Villa，用户提供 `.schem`，2026-12-21，1:1 原尺寸）----
  // 层序：在宫殿（2.991）之后、空中结构（2.5）之前 —— 地面级人工结构后写胜。
  // ☠️ `floorY` 由锚点纯函数给出（占地内自然最高 + 1，不依赖产物几何）。
  // ☠️ 石墩必须在光栅化之后（逐格守 blocks[idx]===0）。
  // ☠️ 产物 18MB / 133 万格 —— 只有与山庄相交的 column 才会走到这里（placementIntersects 裁剪）。
  const xiuxianAnchorsForStage = layouts.map((l) => l.xiuxian).filter(Boolean);
  const xiuxianData = xiuxianAnchorsForStage.length ? await loadStructure('xiuxian') : null;
  if (xiuxianData) noteXiuxianData(xiuxianData);
  for (const xx of xiuxianAnchorsForStage) {
    const xxBX = XIUXIAN_HALF_X + XIUXIAN_VEG_BAND;
    const xxBZ = XIUXIAN_HALF_Z + XIUXIAN_VEG_BAND;
    if (!placementIntersects({ x: xx.wx, z: xx.wz }, xxBX, xxBZ, column.cx, column.cz)) continue;
    const baseY = xx.floorY;
    if (!Number.isFinite(baseY)) continue;
    const anchor = { wx: xx.wx, wz: xx.wz, floorY: baseY };
    // ① 光栅化：地台层坐在 baseY 上（用 -data.js 冻结常量）
    rasterizeStructure('xiuxian', xx.wx, baseY - (XIUXIAN_FLOOR_ROW - 1), xx.wz,
      setBlock, column, registry, seed, false);
    // ② 逐列 sand 石墩托底（按 column 分桶只取本列，见 xiuxian-terrain.js 文件头）
    fillXiuxianPiers(column, anchor, seed, registry, xiuxianData);
  }

  // ---- 阶段 2.5：空中结构（M2-7：Y=55 单云 + 空岛，层序先云后岛；mc-lite 空中内容后写）----
  //
  // ☠️ **云让路（沙漠恶地高山，用户 2026-12-06 裁定「山优先、云让路」）**：
  // 山在阶段 2.3 已写完，顶面绝对 y 实测 40~45 —— 与云簇层（35）/ 单云层（55）共处同一 y 段，
  // 而 `cloud` 是 `solid:true` ⇒ 不让路就会**穿进崖壁**。
  // 判据转调 `inMesaFootprint`（唯一权威，与 `pointContext` / 阶段 2.7 撒布剔除共用同一份）。
  // ⚠️ **只门控云**：空岛已在 `structure-layout.js` 的 `suppressSkyIslands` 里整块压制，
  //    这里不叠第二份判据（红线 1）。
  const skyCandidates = layouts.map((l) => l.sky).filter(Boolean);
  if (skyCandidates.length > 0) {
    const mesaAnchors = layouts.map((l) => l.desertMesa);
    // 末地城（2026-12-16）：高 91 格，云层 y=35/55 会穿过建筑 ⇒ 云让路。
    // ☠️ **必须按实体格逐层判（`endCityBlocksAt`），不能用整个 134×87 占地矩形**：
    //   云只有 1 格厚，按矩形剔除会把广场上空大片云挖出矩形缺口（seed 3970626 实测：
    //   y=55 层占地内噪声云 3198 格，仅 51 格真与实体重合）。
    //   `ecData` 缺失时保守退回整个占地（正常路径 stage 2.99 已加载）。
    const skipAt = (mesaAnchors.some(Boolean) || ecAnchors.some(Boolean) || xiuxianAnchors.some(Boolean))
      ? (wx, wz, wy) => inMesaFootprint(wx, wz, mesaAnchors)
        || (ecData ? endCityBlocksAt(wx, wz, wy, ecAnchors, ecData)
          : inEndCityFootprint(wx, wz, ecAnchors))
        || inXiuxianFootprint(wx, wz, xiuxianAnchors)
      : undefined;
    applySkyStructures(column, skyCandidates, seed, registry, skipAt);
  }

  // ---- 阶段 3：植被（M2-3，mc-lite 各分支植被规则）----
  // 树冠半径 ≤3：扫描扩展 3 格，树在基点光栅化（setBlock 自动裁剪到本 column）；
  // 单格植物只在本 column 内的点写入。
  const EXT = VEGETATION_EXT;
  const minX = column.cx * 16, maxX = column.cx * 16 + 15;
  const minZ = column.cz * 16, maxZ = column.cz * 16 + 15;
  // 海岛树锚点偏移（只吃 `(i, seed)`，与基点无关）—— 提到循环外，避免每个海岛点重算
  const ISLAND_TREE_OFFS = [0, 1].map((i) => ({
    ox: Math.floor(seededRandom(i, i + 10, seed + 200) * 10) - 5,
    oz: Math.floor(seededRandom(i + 5, i + 15, seed + 201) * 10) - 5,
  }));
  for (let wx = minX - EXT; wx <= maxX + EXT; wx++) {
    for (let wz = minZ - EXT; wz <= maxZ + EXT; wz++) {
      const inColumn = wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ;
      const ctx = pointContext(wx, wz, layouts, cityLayout, seed);
      // 巨树 / 杜鹃树覆盖区内的旧植被树不再生成（替换语义）。覆盖窗口含 column 外 EXT 格带：
      // 带内旧树的树冠会写进本 column。
      const inGiant = giant.covers(wx, wz);
      // 杜鹃树覆盖区（Azalea Trees Epic）：旧杜鹃树（代码生成的 5×5 小树）在这里被抑制掉 ——
      // 新造型由阶段 2.85 写入，旧树若再生就成了「一棵新大树 + 一坨旧小树」叠在一起。
      // ⚠️ 只抑制**树**，不抑制单格植物：覆盖区标记的是完整 AABB，树下长草是合理的
      // （与巨树的判据同口径 —— `roll.plant` 分支只额外判目标格是否已被占用）。
      const inAzalea = azalea.covers(wx, wz);
      // Wilden Den 植被管理区（2026-12-02）：占地 + 8 格内不生树 ——
      // 本仓 FOREST 的巨树/杜鹃阶段（2.8/2.85）在结构之后，不抑制会让树冠打穿塔顶
      // （实测 248 片树叶穿顶）。☠️ **只抑制树，不抑制单格植物**（树下长草合理，
      // 同丛林要塞/巨树口径）。
      const inWildenDen = inWildenDenVegZone(wx, wz, wdAnchors);
      // 神秘祭坛植被管理区（2026-12-02）：同样只抑制树，不抑制单格植物。
      const inMysticalSite = inMysticalSiteVegZone(wx, wz, msAnchors);
      // 树篱迷宫植被管理区（2026-12-03）：同样只抑制树，不抑制单格植物。
      // ☠️ DESERT 的原生植被是仙人掌 1% + 枯枝 0.5%（零树），但榕树带会在交界生成
      //   —— 后者已在 giantAllowedAtFor 里拦（阶段 2.8），这里拦的是阶段 3 的仙人掌/枯枝。
      const inHedgeMaze = inHedgeMazeVegZone(wx, wz, hmAnchors);
      // 末地城植被管理区（2026-12-16）：占地 + 8 格内不生树/植物（沙漠仙人掌也会顶掉平台）。
      const inEndCity = inEndCityVegZone(wx, wz, ecAnchors);
      // 宫殿植被管理区（2026-12-16）：同样只抑制树，不抑制单格植物。
      const inPalace = inPalaceVegZone(wx, wz, palaceAnchors);
      // 修仙山庄植被管理区（2026-12-21）：占地 + 8 格内不生树/植物。
      const inXiuxian = inXiuxianVegZone(wx, wz, xiuxianAnchors);

      if (inColumn && ctx.kind === 'water' && ctx.biome === 'SWAMP' && seededRandom(wx, wz, seed + 12) < 0.08) {
        // 睡莲放在水面格的**上一格**（SEA_Y+1，原本是空气），不是 SEA_Y：
        // ① 不覆盖 y=SEA_Y 的水 → 消除「水洞」（原实现盖掉最高一层水格，四周水还在，
        //    且 lilypad.solid=false → 玩家踩上去会掉进洞里）；
        // ② 配合 TEMPLATES.lilypad 的 y=-0.48 → 叶面 (SEA_Y+1)-0.48 = -1.48，恰好高出
        //    下沉后的暴露水面顶面 (SEA_Y+1)-0.5 = -1.50 两厘米 → 紧贴水面、不沉水。
        // mc-lite 的 lilypad 是装饰实体（EntityManager.js:412）不占体素格，故天然无水洞；
        // 本仓库搬成体素方块后必须显式选格。详见 §4.3。
        setBlock(wx, SEA_Y + 1, wz, 'lilypad');
      }

      let tree = null;
      let baseY = null;
      // 丛林要塞专用：树冠写入守卫（其余分支恒 null ⇒ 用原 setBlock）
      let treeSetter = null;
      // Wilden Den：区内树已抑制，但**区外的树树冠会探进来** ⇒ 逐格守卫。
      if (wdGeo && wdAnchors.length) {
        const near = wdAnchors.find((a) =>
          Math.abs(wx - a.wx) <= WILDEN_DEN_HALF_X + WILDEN_DEN_VEG_BAND &&
          Math.abs(wz - a.wz) <= WILDEN_DEN_HALF_Z + WILDEN_DEN_VEG_BAND);
        if (near) {
          // ☠️ **baseY 必须缓存**：它要遭 1113 列，而本分支在**逐植被点**的热循环里
          //   （管理区 54×56 ≈ 3000 个点）—— 每点重算会是 3000×1113 次噪声采样。
          const baseY2 = wdBaseYFor(near, seed, wdGeo);
          if (Number.isFinite(baseY2)) {
            treeSetter = wdVegSetter(setBlock,
              { wx: near.wx, wz: near.wz, floorY: baseY2 }, wdGeo.colMaxNy, wdLeafIds(registry), registry);
          }
        }
      }
      // 神秘祭坛：同样逐格守区外树的树冠外溢（复用同一份树叶 id 集合）。
      if (!treeSetter && msGeo && msAnchors.length) {
        const near = msAnchors.find((a) =>
          inMysticalSiteVegZone(wx, wz, [a]));
        if (near) {
          const baseY2 = msBaseYFor(near, seed, msGeo);
          if (Number.isFinite(baseY2)) {
            treeSetter = msVegSetter(setBlock,
              { wx: near.wx, wz: near.wz, floorY: baseY2 }, msGeo.colMaxNy, wdLeafIds(registry), registry);
          }
        }
      }
      // 树篱迷宫：逐格守区外树的树冠/地表覆盖外溢。
      // ☠️ **不能只拦「顶以上的叶」**：实测 seed 88888 有 14 格 snow_leaves/snow_grass
      //   落在 ny=2（通道层）与 ny=9，来自占地外的雪原树（snow 分支不判管理区）。
      if (!treeSetter && hmAnchors.length) {
        const near = hmAnchors.find((a) => inHedgeMazeVegZone(wx, wz, [a]));
        if (near) {
          const baseY2 = Number.isFinite(near.floorY)
            ? near.floorY : hedgeMazeBaseY(near.wx, near.wz, seed, hmGeo);
          if (Number.isFinite(baseY2)) {
            treeSetter = hmVegSetter(setBlock, { wx: near.wx, wz: near.wz, floorY: baseY2 }, registry);
          }
        }
      }
      if (ctx.kind === 'normal') {
        const roll = rollVegetation(wx, wz, ctx.biome, seed);
        // 单格植物：覆盖区内若目标格已被巨树方块占用（树干底格/贴地叶）则不覆盖 —— 否则单树干的树
        // 会被一朵花顶掉唯一的底格而悬空。目标格是空气则照常生成（树下长草合理）。
        //
        // ☠️ **树篱迷宫管理区内连单格植物也要抑制**（与 FOREST 地标刻意不同）：
        //   DESERT 的原生植被**就是单格植物**（仙人掌 1% + 枯枝 0.5%，零树）
        //   ⇒ 只拦 roll.tree 根本拦不到任何东西。实测：1 格仙人掌盖掉了迷宫地板
        //   （local (−2,1,−26)，ctx.h+1 = nat+1 = baseY = 产物 ny=1 那一层）。
        //   FOREST 地标只拦树是因为那里「树下长草合理」；沙地上仙人掌直接顶掉地板不合理。
        if (inColumn && roll.plant && !inHedgeMaze && !inEndCity && !inPalace && !inXiuxian &&
            !(inGiant && column.blocks[blockIndex(wx - minX, ctx.h + 1, wz - minZ)] !== 0)) {
          setBlock(wx, ctx.h + 1, wz, roll.plant);
        }
        if (roll.tree && !inWildenDen && !inMysticalSite && !inHedgeMaze && !inEndCity && !inPalace && !inXiuxian) { tree = roll.tree; baseY = ctx.h + 1; }
      } else if (ctx.kind === 'city') {
        // pavilion 占地区（外扩 2×树冠半径）内不生成城市树（v2.2，见 `buildPavilionCovers`）。
        // 必须判在 `rollCityTree` 之前 —— 它挡的是「基部在这里、树冠会伸进亭子」的树。
        if (pavilionCover.has(wx, wz)) continue;
        if (!isPointNearCityStructure(wx, wz, cityLayout, 2)) {
          const roll = rollCityTree(wx, wz, seed);
          if (roll.tree) { tree = roll.tree; baseY = ctx.surfaceY + 1; }
        }
      } else if (inColumn && ctx.kind === 'tarn') {
        // 地带草地的单格植被（v1.93，用户：「高台地图的草地上随机生成一些 short_grass
        // 和 azure 花」）。判据与密度全在 `tarnPlantAt` 里（纯函数，单测直接驱动）：
        // 只有 `tarnSurfaceBlock === 'grass'` 的格会长，密度对齐普通 PLAINS。
        //
        // ⚠️ 只在 `inColumn` 时写，且**不做巨树覆盖检查** —— `pointContext` 的 tarn 分支
        // 让巨树的 `allowedAt` 判 false，地带里根本不会有巨树。
        const plant = tarnPlantAt(wx, wz, seed, ctx.tarn);
        if (plant) setBlock(wx, ctx.tarn.plateauY + 1, wz, plant);
      } else if (ctx.kind === 'snow') {
        if (ctx.core && !ctx.belowSea && seededRandom(wx, wz, seed + 10) < 0.002) {
          tree = { type: 'birchTreeWithSnow' }; baseY = ctx.surfaceY + 1;
        }
      } else if (ctx.kind === 'fm') {
        if (ctx.core && !ctx.belowSea && seededRandom(wx, wz, seed + 11) < 0.001) {
          tree = { type: 'birchTreeWithSnow' }; baseY = ctx.surfaceY + 1;
        }
      } else if (ctx.kind === 'island' && ctx.core) {
        // 海岛树（mc-lite 语义）：基点抽数量，偏移落点决定树锚点。
        //
        // ☠️ **必须以锚点所在列触发**（不能以基点所在列触发 + `inColumn` 门控）：
        //   锚点相对基点偏移可达 ±5 格，跨 column 时基点列只会把树冠里恰好落在本列的那几格写出去
        //   （`makeColumnSetter` 静默裁剪越界），树干落在邻列却无人写 → 用户 2026-12-20 报告的
        //   「只有树叶没有树干」（seed 14598538 的 (96,-441) 等 3 棵树全是跨列）。
        //   偏移只吃 `(i, seed)`（不吃基点坐标）⇒ 可由锚点反推基点 = 锚点 − 偏移(i)。
        for (let i = 0; i < ISLAND_TREE_OFFS.length; i++) {
          const { ox, oz } = ISLAND_TREE_OFFS[i];
          const bx = wx - ox, bz = wz - oz;
          // 轻量预门：基点必须是海岛 core（绝大多数点在这里就掉头，不付 `pointContext` 代价）
          const bInfo = getIslandInfo(bx, bz, ctx.island, seed);
          if (!bInfo || bInfo.zone !== 'core') continue;
          const treeChance = seededRandom(bx, bz, seed + 100);
          const treeCount = treeChance < 0.0015 ? 2 : treeChance < 0.003 ? 1 : 0;
          if (treeCount <= i) continue;
          const distTower = Math.max(Math.abs(wx - ctx.island.cx), Math.abs(wz - ctx.island.cz));
          if (distTower <= 5) continue;
          // 纵深防御：基点仍须是 `pointContext` 认定的 island point（与旧口径同义）
          const bCtx = pointContext(bx, bz, layouts, cityLayout, seed);
          if (bCtx.kind !== 'island') continue;
          generateTree(wx, bCtx.surfaceY + 1, wz, setBlock, seed, 'default');
        }
      } else if (ctx.kind === 'enclave') {
        // 山地飞地植被（2026-12-02，用户：「按这些原版参数对齐植被密度…把植被也引入进来」）。
        //
        // 密度/树种/分带的唯一权威在 `enclave-vegetation.js`（按**地表材质带**，不按 biome
        // —— 后者会在雪顶上长仙人掌，实测 4621 格，见该文件头）。
        //
        // ☠️☠️ **两段式扫描，顺序是性能载荷的**：
        //   本分支在 22×22 窗口里跑，比 column 多 228 格。逐格调 `enclaveSurfaceY`
        //   （含 ET 噪声求值）实测让植被 pass 从 1.58ms 涨到 2.81ms（p95 1.85 → 3.41），
        //   叠在 base GEN 7.3ms 上撞 `structure-gen` 的 10ms 门。
        //   故：**外扩带先过廉价树概率预门**（只吃 (wx,wz,seed)），命中才付高度代价；
        //   单格植物只在本 column 内产出（与其余分支同口径）。
        // ⚠️ 预门阈值是全带最大值，带内精确判定在 `enclaveVegAt`（同一个抽签值，幂等）。
        const treeHit = enclaveVegTreeChance(wx, wz, seed);
        if (treeHit || inColumn) {
          // ☠️ **高度只算一次**：第一版在 plant 与 tree 两个分支里各调一次
          //   `enclaveSurfaceY`（含 ET 噪声求值，实测 0.93 µs/次），而两个分支对同一格
          //   互斥但都要用 y ⇒ 写成两次调用时热点格重复付费。
          const surfY = enclaveSurfaceY(wx, wz, seed, ctx.enclave);
          const roll = enclaveVegAt(wx, wz, seed, ctx.enclave);
          if (inColumn && roll.plant) {
            setBlock(wx, surfY + 1, wz, roll.plant);
          }
          if (roll.tree) {
            tree = roll.tree;
            baseY = surfY + 1;
          }
        }
      } else if (ctx.kind === 'jungleFortress') {
        // 丛林要塞空地植被（v3.13b，用户 2026-11-18：「空地上植树，高低不同，密度同森林」
        // +「矮草和高草都放一些」+「过渡带也要有树」）。
        //
        // ⚠️ 范围是**整形区**（含缓坡带），不是占地 —— 用户明确要过渡带也有树。
        // ⚠️ 只种在「结构该列无实心」的空地上，否则树长进墙里/屋顶上。
        // ⚠️ 密度/树种/高度**全部转调 rollVegetation(…,'FOREST',…)**：FOREST 的 big 树
        //    h = 6 + rand×8 ⇒ 6~13 格天然高低不同，密度实测 3.966%。自己写一套会与森林漂移。
        const jf = ctx.jf;
        const px = wx - jf.wx, pz = wz - jf.wz;
        const jfData = await loadStructure('jungleFortress');
        const { cells: jfCells, roof: jfRoof, roomAir: jfRoomAir } = jungleFortressVegIndex(jfData, jf, seed);
        const jfFloorRow = floorRowOf('jungleFortress');
        const surface = jungleFortressSurfaceYAt(wx, wz, seed, jf);
        {
          // 地表之上一格（草/花/树干基点）的世界 y 与产物 ny
          const groundY = surface + 1;
          const groundNy = groundY - jf.floorY + jfFloorRow;
          // ⚠️⚠️ **逐格判这一格能不能写**，不是逐列（v3.13d）：
          //    列级判据会把「贴着矮墙但上方是空气」的位置整列禁写 ⇒ 贴墙的树整棵不生成，
          //    邻居树冠伸过来时被「缺一棵树」的空洞切平（用户第二次报的就是这个）。
          if (jfCellFreeAt(px, groundNy, pz, jfCells, jfRoof, jfRoomAir)) {
            const roll = rollVegetation(wx, wz, 'FOREST', seed);
            if (inColumn && roll.plant) {
              setBlock(wx, groundY, wz, roll.plant);
            }
            // 草：FOREST 分支不产草，另加两档（密度对齐 PLAINS 的 5% / 5%）
            if (inColumn && !roll.plant && !roll.tree) {
              if (seededRandom(wx, wz, seed + JF_GRASS_SALT) < 0.05) {
                setBlock(wx, groundY, wz, 'short_grass');
              } else if (seededRandom(wx, wz, seed + JF_BUSH_SALT) < 0.05 / PLAINS_EMPTY_SHARE) {
                setBlock(wx, groundY, wz, 'bush_grass');
              }
            }
            if (roll.tree && jfTreeKept(wx, wz, seed)
                && jfTreePlantableAt(px, groundNy, pz, jfCells, jfRoof, jfRoomAir)) {
              tree = roll.tree; baseY = groundY;
              // 树干与树冠逐格写入 ⇒ 只在要塞真占位那一格让位（v3.13c/d）
              treeSetter = jfVegSetter(setBlock, jf, jfCells, jfFloorRow, jfRoof, jfRoomAir);
            }
          }
        }
      }

      if (tree && !inGiant && !inAzalea) {
        // 丛林要塞的树用守卫 setter（拦树冠外溢到墙上）；其余分支用原 setBlock。
        const ts = treeSetter || setBlock;
        if (tree.type === 'birchTree') {
          rasterizeStructure('birchTree', wx, baseY, wz, ts, column, registry, seed, false);
        } else if (tree.type === 'birchTreeWithSnow') {
          rasterizeStructure('birchTreeWithSnow', wx, baseY, wz, ts, column, registry, seed, false);
        } else {
          // `leafMix` 是树叶混表档位（由 `rollVegetation` 按 biome 判定，城市/海岛/天空树恒缺省）：
          // 权重与掷签的唯一权威在 `vegetation.js` 的 `pickLeaf` / `leafTypeFor`，此处只透传。
          generateTree(wx, baseY, wz, ts, seed, tree.type, tree.customLog || null, tree.customLeaf || null, tree.leafMix || null);
        }
      }
    }
  }
}
