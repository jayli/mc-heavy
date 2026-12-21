// src/gen/structures/structure-json.js — JSON 结构加载与光栅化（移植 mc-lite StructureLoader +
// generateStructureWithGroundSupport 语义）
// 每个 GEN Worker 按需 fetch 并模块级缓存（同结构只加载一次）；光栅化按 column 裁剪写入。
// Worker 同构：本文件不得 import three。
import { generateHeight } from '../terrain.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import { resourceUrl } from '../../core/resource-url.js';
// 高台地带的 35 个产物基名（纯数据、零 node 依赖 —— 浏览器/Worker 都能 import）。
// ⚠️ **不要 import `tools/cloudland-kit-fingerprint.mjs`**：它依赖 `node:fs`，在浏览器/Worker
// 里解析会失败 → 整个模块不加载 → **Worker 起不来 → 游戏白屏**（B1 教训，`check:arch` 抓不到
// 这类运行时解析失败）。映射表与指纹留在 `tools/` 侧，纯数据在 `src/gen/structures/` 侧。
import { KIT_VARIANTS } from './cloudland-kit-data.js';
// 城门竞技场的产物基名（纯数据、零 node 依赖）。
// ⚠️ 与高台那批同一个理由：**不要 import `tools/arena-fingerprint.mjs`**（依赖 `node:fs`）。
import { ARENA_VARIANTS } from './arena-variants.js';
// 浅水高台的 5 个产物基名（纯数据、零 node 依赖）
import { SHALLOW_TARN_VARIANTS } from './shallow-water-tarn-data.js';
// 中世纪船的 4 个旋转变体基名（纯数据、零 node 依赖）
import { MEDIEVAL_SHIP_VARIANTS } from './medieval-ship-data.js';
// 灾变竞技场的产物基名（纯数据、零 node 依赖）。
// ⚠️ 与高台那批同一个理由：**不要 import `tools/burning-arena-fingerprint.mjs`**（依赖 `node:fs`）。
import { BURNING_ARENA_VARIANTS } from './burning-arena-data.js';
// 废弃堡垒的产物基名（纯数据、零 node 依赖）。
// ⚠️ 与高台那批同一个理由：**不要 import `tools/ruined-citadel-fingerprint.mjs`**（依赖 `node:fs`）。
import { RUINED_CITADEL_VARIANTS } from './ruined-citadel-data.js';
// 丛林要塞的产物基名（纯数据、零 node 依赖）。
// ⚠️ 同上：**不要 import `tools/jungle-fortress-fingerprint.mjs`**（依赖 `node:fs`）。
import { JUNGLE_FORTRESS_VARIANTS } from './jungle-fortress-data.js';
// Wilden Den（Ars Nouveau，2026-12-02）的产物基名（纯数据、零 node 依赖）。
// ⚠️ 同上：**不要 import `tools/wilden-den-fingerprint.mjs`**（依赖 `node:fs`）。
import { WILDEN_DEN_VARIANTS } from './wilden-den-data.js';
// 神秘祭坛（MineColonies mysticalsite2，2026-12-02）的产物基名（纯数据、零 node 依赖）。
// ⚠️ 同上：**不要 import `tools/mystical-site-fingerprint.mjs`**（依赖 `node:fs`）。
import { MYSTICAL_SITE_VARIANTS } from './mystical-site-data.js';
import { HEDGE_MAZE_VARIANTS } from './hedge-maze-data.js';
import { CORNER_GUARD_VARIANTS } from './corner-guard-data.js';
import { END_CITY_VARIANTS } from './end-city-data.js';
import { PALACE_VARIANTS } from './palace-data.js';
import { XIUXIAN_VARIANTS } from './xiuxian-data.js';

/** placement 类型 → JSON 文件名（mc-lite structureLoaders 映射） */
const BASE_STRUCTURE_FILES = {
  castle: 'castle.json',
  bigHouse: 'big_house.json',
  regularHouse1: 'regular_house_1.json',
  desertTempleTube: 'desert_temple_tube.json',
  boxHouse: 'box_house.json',
  desertVillage: 'desert_village.json',
  doubleTower: 'double_tower.json',
  treeTower: 'tree_tower.json',
  junglePyramid: 'jungle_pyramid.json',
  pyramidIsland: 'pyramid_island.json',
  smallHouse: 'small_house.json',
  treeHouse: 'tree_house.json',
  uglyHouse: 'ugly_house.json',
  whiteTower: 'white_tower.json',
  woodHouse: 'wood_house.json',
  gate: 'gate.json',
  tank: 'tank.json',
  tower: 'tower.json',
  birchTree: 'brich_tree.json',
  birchTreeWithSnow: 'brich_tree_with_snow.json',
  // 撒布结构（M2 欠账补齐）。注意 JSON 文件名与 placement 类型名的拼写差异：
  // flower_bed（下划线）/ pavilion / tall_well（下划线）/ desert_pyramid（下划线）
  flowerBed: 'flower_bed.json',
  pavilion: 'pavilion.json',
  tallWell: 'tall_well.json',
  desertPyramid: 'desert_pyramid.json',
  // 巨型金字塔（Giant Pyramid Epic）：palette + 扁平数组格式（同高台地带的 35 个产物）
  giantPyramid: 'giant_pyramid.json',
};
// 浅水高台（Shallow Water Tarns，2026-11-01）：从 `SHALLOW_TARN_VARIANTS` 派生。
// 命名约定与文件同名（`shallow_tarn_01` → `shallow_tarn_01.json`）。
// ⚠️ 与竞技场同一理由：**手写 5 行清单会漏**，而漏一行会让那个变体**静默不出现**
// （`rasterizeStructure` 拿到空 blocks 直接 return，方块层面完全看不出）。
for (const base of SHALLOW_TARN_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base}.json`;
}
// 中世纪船（Medieval Ship Epic）：4 个旋转变体，从 `MEDIEVAL_SHIP_VARIANTS` 派生。
// ⚠️ 同上：手写 4 行会漏，漏一个变体会让那个朝向的船**静默不出现**。
for (const base of MEDIEVAL_SHIP_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base}.json`;
}
// 城门竞技场（Arena）：从 `ARENA_VARIANTS` 派生（红线 1：加第二个竞技场变体时不用改两处，
// 漏一行会让那个变体静默不出现 —— `rasterizeStructure` 拿到空 blocks 直接 return，
// 方块层面完全看不出是漏了映射）。
// 命名约定：camelCase 变体名 → snake_case 文件名（`arenaGrass` → `arena_grass.json`）。
for (const base of ARENA_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 灾变竞技场（burning arena，v2.85）：从 `BURNING_ARENA_VARIANTS` 派生（同上理由）。
// 产物是 Cataclysm 模组 burning_arena 的 8 片 nbt 拼合 + 重映射（方案 A：只用现有方块）。
for (const base of BURNING_ARENA_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 废弃堡垒（Ruined Citadel Epic，v2.89）：从 `RUINED_CITADEL_VARIANTS` 派生（同上理由）。
// 产物是 Cataclysm 模组 ruined_citadel 的 18 片 nbt 拼合 + 重映射（含甲板下空气格，spec DR-2）。
for (const base of RUINED_CITADEL_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 丛林要塞（Jungle Fortress，v3.13）：从 `JUNGLE_FORTRESS_VARIANTS` 派生（同上理由）。
// 产物是 Repurposed Structures 模组 fortress_jungle 的 17 片 jigsaw **离线拼装定版布局**
// + 重映射（含房间内腔空气格，spec DR-2）。
for (const base of JUNGLE_FORTRESS_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// Wilden Den（2026-12-02）：从 `WILDEN_DEN_VARIANTS` 派生（同上理由）。
// 产物是 Ars Nouveau 两片 nbt 按 jigsaw 实测偏移 (0,5,0) 离线合体 + 重映射。
for (const base of WILDEN_DEN_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 神秘祭坛（2026-12-02）：从 `MYSTICAL_SITE_VARIANTS` 派生（同上理由）。
// 产物是 MineColonies fortress/mystic/mysticalsite2.blueprint 的离线转换
// （gzip+NBT → stride:5 palette JSON，栅栏逐格带连接位掩码）。
for (const base of MYSTICAL_SITE_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 树篱迷宫（2026-12-03）：从 `HEDGE_MAZE_VARIANTS` 派生（同上理由）。
// 产物是 MineColonies original/infrastructure/parks/hedgemaze.blueprint 的离线转换
// （gzip+NBT → stride:5 palette JSON，栅栏逐格带连接位掩码、台阶逐格带 orient）。
for (const base of HEDGE_MAZE_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 石砖角楼（2026-12-07）：从 `CORNER_GUARD_VARIANTS` 派生（同上理由）。
// 产物是 MineColonies fortress/decorations/misc/cornerguard.blueprint 的离线转换
// （gzip+NBT → stride:5 palette JSON；铁栏杆/石砖墙/栅栏逐格带连接位掩码、
// 台阶按 half 分流正/倒置并带 orient、梯子/贴墙火把/门逐格带 facing→meta）。
for (const base of CORNER_GUARD_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 末地城（2026-12-16）：从 `END_CITY_VARIANTS` 派生（同上理由）。
for (const base of END_CITY_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 宫殿（2026-12-16）：从 `PALACE_VARIANTS` 派生（同上理由）。
for (const base of PALACE_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
// 修仙山庄（2026-12-21）：从 XIUXIAN_VARIANTS 派生。
for (const base of XIUXIAN_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}

// ⚠️ **不要手写这 35 行清单** —— 从 `KIT_VARIANTS` 派生（红线 1：加第 12 座高台时不用改两处，
// 漏一行会让那个变体静默不出现：`rasterizeStructure` 拿到空 blocks 直接 return，
// 方块层面完全看不出是漏了映射）。
for (const base of [
  ...KIT_VARIANTS.tarn, ...KIT_VARIANTS.arch,
  ...KIT_VARIANTS.spire, ...KIT_VARIANTS.giantCloud,
]) {
  BASE_STRUCTURE_FILES[base] = `${base}.json`;
}

export const STRUCTURE_FILES = Object.freeze(BASE_STRUCTURE_FILES);

/**
 * 需要底部支撑柱补地的结构（mc-lite generateStructureWithGroundSupport 清单）。
 *
 * ⚠️ 撒布结构里只有 `desertPyramid` / `desertVillage` / `uglyHouse` 在此清单 ——
 * mc-lite 实测：这三个走 `generateStructureWithGroundSupport`（WorldWorker.js:3085/3097/3283），
 * 而 `flowerBed` / `pavilion` / `tallWell` / `tank` 走 `loader.generate(...)`（:3049/3061/3072/767）
 * **不补支撑柱**。勿按「都是撒布结构」一刀切加进来 —— 加了会让花坛/亭子多出支撑柱（实测踩坑）。
 */
export const GROUND_SUPPORT_TYPES = new Set([
  'castle', 'gate', 'bigHouse', 'regularHouse1', 'desertTempleTube', 'boxHouse',
  'desertVillage', 'doubleTower', 'treeTower', 'junglePyramid', 'pyramidIsland',
  'smallHouse', 'treeHouse', 'woodHouse', 'uglyHouse', 'whiteTower',
  'desertPyramid',
]);

const cache = new Map();   // type → {blocks: [...]}（Y 已归一化，最低点=1）
const loading = new Map(); // type → Promise

/**
 * 把产物方块按 16×16 column 分桶（本地坐标 → 桶）。
 * 键 = `Math.floor(x/16),Math.floor(z/16)`；值 = stride 4 的 Int32Array `[x, y, z, dir, ...]`
 * （x/y/z 是归一化本地坐标，dir 是 meta）。`rasterizeStructure` 只遍历本 column 的桶。
 *
 * ⚠️ **x/z 可能为负**（如宫殿 x∈[-24,25]），`Math.floor(x/16)` 对负数取 floor 才能与
 * `Math.floor(x + b.x) / 16` 的 column 归属一致（锚点是整数）。若用 `x >> 4` 对负数也是
 * floor（算术右移），但 `Math.floor(x/16)` 更明确。
 * @param {Array<{x:number,y:number,z:number,type:string,direction:number}>} blocks
 * @returns {Map<string, Int32Array>}
 */
function buildColumnBuckets(blocks) {
  /** @type {Map<string, number[]>} */
  const tmp = new Map();
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const key = `${Math.floor(b.x / 16)},${Math.floor(b.z / 16)}`;
    let arr = tmp.get(key);
    if (!arr) { arr = []; tmp.set(key, arr); }
    arr.push(i);
  }
  const out = new Map();
  for (const [k, arr] of tmp) out.set(k, Int32Array.from(arr));
  return out;
}

/** 加载结构 JSON（缓存；失败返回空结构，与 mc-lite 兜底一致） */
export function loadStructure(type) {
  if (cache.has(type)) return Promise.resolve(cache.get(type));
  if (!loading.has(type)) {
    // 部署路径无关（v1.87）：旧写法是根绝对路径 `/assets/structures/...`，
    // 仓库挂子路径部署时 Worker 内 fetch 全部 404（结构静默变空）。
    loading.set(type, fetch(resourceUrl(`assets/structures/${STRUCTURE_FILES[type]}`))
      .then((r) => r.json())
      .then((data) => {
        // 三种产物形状（`structure-json.js` 同时认）：
        //  ① 旧：{blocks:[{x,y,z,type,direction}]} —— mc-lite 移植的 18 个 JSON
        //  ② 新：{palette:[name...], blocks:[x,y,z,paletteIndex, ...]} —— 万格级结构。
        //     10712 格逐字写对象约 500KB，palette 索引压缩后 106KB。
        //  ③ **带朝向的 palette 格式**：`{palette, stride: 5, blocks: [x,y,z,paletteIndex,direction, ...]}`
        //     —— 需要逐格朝向的结构（巨型金字塔的台阶）。
        //     ⚠️ **为什么必须有这种格式**：② 的路里 `direction` 被硬编码为 0，
        //     任何「同一种方块要 4 个朝向」的结构（台阶/楼梯）在 ② 下**静默丢掉朝向** ——
        //     世界里全部按 orient=0 渲染（巨型金字塔的 1219 个台阶曾因此全朝东）。
        //     用 stride 显式声明，不在 ② 上「猜」是否有第 5 项（两种格式的 blocks 长度差 25%，
        //     靠长度推导会在一格 0 格的结构上歧义）。
        const stride = Number.isInteger(data.stride) ? data.stride : 4;
        let raw;
        if (Array.isArray(data.palette) && Array.isArray(data.blocks)) {
          if (stride !== 4 && stride !== 5) {
            throw new Error(`structure "${type}": stride=${stride} 不支持（只允许 4 = 无朝向 / 5 = 带朝向）`);
          }
          raw = [];
          for (let i = 0; i < data.blocks.length; i += stride) {
            raw.push({
              x: data.blocks[i], y: data.blocks[i + 1], z: data.blocks[i + 2],
              type: data.palette[data.blocks[i + 3]],
              direction: stride === 5 ? data.blocks[i + 4] : 0,
            });
          }
        } else raw = data.blocks;
        let minY = Infinity;
        for (const b of raw) if (b.y < minY) minY = b.y;
        const blocks = raw.map((b) => ({
          x: b.x, y: b.y - minY + 1, z: b.z,
          type: b.type, direction: b.direction !== undefined ? b.direction : 0,
        }));
        const normalized = {
          blocks,
          // 地板层在归一化坐标里的 y（缺省 1 = 最低层就是地板）。
          // ⚠️ **必须由产物显式提供**：竞技场的水池把最低两层挖成了沙底 + 水，
          // 「最低层 = 地板」不再成立（实测源 y=2 是沙底、y=4 才是地板）→ `floorRow = 3`。
          // 消费方：`apply.js` 阶段 2.9 用它算落位高度（`floorY - (floorRow - 1)`）。
          floorRow: Number.isInteger(data.floorRow) ? data.floorRow : 1,
          // **按 column 分桶**（2026-12-21，修仙山庄 1.33M 格 / 18MB 产物）：
          // `rasterizeStructure` 对每个相交 column 全量遍历 `blocks`（133 万格 × 169 列 = 2.24 亿次，
          // 单列 3.4ms，撞破 genP95 10ms 门）。分桶后只遍历本列 ~7,850 格 ⇒ ~0.02ms/列。
          // 键 = 锚点本地坐标 `Math.floor(x/16),Math.floor(z/16)`（x/z 为本地相对锚点的整数偏移，
          // 与 rasterizeStructure 的 `Math.floor(x + b.x)` 同口径 —— 锚点 x/z 是整数）。
          colBuckets: buildColumnBuckets(blocks),
        };
        cache.set(type, normalized);
        return normalized;
      })
      .catch(() => {
        const empty = { blocks: [] };
        cache.set(type, empty);
        return empty;
      }));
  }
  return loading.get(type);
}

/** 批量预载（GEN 携带城市布局时一次拉齐全部城市结构） */
export function preloadStructures(types) {
  return Promise.all(types.map(loadStructure));
}

/**
 * 结构产物的 `floorRow`（地板层在归一化坐标里的 y）。未加载时返回 1（= 最低层就是地板）。
 *
 * ⚠️ **读的是已加载缓存，不触发加载**：调用方必须先 `await loadStructure(type)`
 * （`apply.js` 的阶段 2.9 之前已有 `preloadStructures`）。返回 1 是安全兜底 —— 对没有
 * 水池下挖的结构（绝大多数）它就是对的。
 * @param {string} type @returns {number}
 */
export function floorRowOf(type) {
  const data = cache.get(type);
  return data && Number.isInteger(data.floorRow) ? data.floorRow : 1;
}

/**
 * 读已加载的产物缓存（**不触发加载**），未加载返回 null。
 *
 * 用途：layout 层算 Wilden Den 的 baseY 需要产物几何，而 layout 是**同步**纯函数
 * （不能 await loadStructure）。GEN 异步段已 preloadStructures 预载 ⇒ 这里能拿到；
 * 拿不到时返回 null，由调用方降级（不错位置）。
 *
 * @param {string} type @returns {{blocks:Array, floorRow:number}|null}
 */
export function peekStructure(type) {
  const data = cache.get(type);
  return data && data.blocks && data.blocks.length ? data : null;
}

/**
 * 光栅化：(x, y, z) = 结构中心与地面参考高度（底层面块落在 y），裁剪写入 column。
 * @param {(wx:number, y:number, wz:number, name:string, meta?:number) => void} setBlock
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column ground support 探地用
 * @param {*} registry solid 判定
 * @param {number} seed support 兜底地形估算用
 * @param {boolean} groundSupport 是否补底部支撑柱
 */
export function rasterizeStructure(type, x, y, z, setBlock, column, registry, seed, groundSupport) {
  const data = cache.get(type);
  if (!data || !data.blocks.length) return;

  const buckets = data.colBuckets;
  if (buckets && column) {
    // 只遍历与本 column 相交的本地桶（1~2 桶/轴，最多 4 桶）；范围外由 setBlock 自身裁剪。
    const lxLo = column.cx * 16 - x, lxHi = lxLo + 15;
    const lzLo = column.cz * 16 - z, lzHi = lzLo + 15;
    const bxLo = Math.floor(lxLo / 16), bxHi = Math.floor(lxHi / 16);
    const bzLo = Math.floor(lzLo / 16), bzHi = Math.floor(lzHi / 16);
    for (let bx = bxLo; bx <= bxHi; bx++) {
      for (let bz = bzLo; bz <= bzHi; bz++) {
        const arr = buckets.get(`${bx},${bz}`);
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const b = data.blocks[arr[k]];
          setBlock(Math.floor(x + b.x), Math.floor(y + b.y - 1), Math.floor(z + b.z), b.type, b.direction || 0);
        }
      }
    }
  } else {
    for (const b of data.blocks) {
      setBlock(Math.floor(x + b.x), Math.floor(y + b.y - 1), Math.floor(z + b.z), b.type, b.direction || 0);
    }
  }

  if (!groundSupport) return;

  // ground support（mc-lite generateStructureWithGroundSupport）：
  // 本地 y=1（贴地层）方块向下探 ≤5 格，悬空则用自身类型补支撑柱。
  const maxFloatingBlocks = 5;
  const supportColumns = new Map();
  for (const b of data.blocks) {
    if (Math.floor(b.y) !== 1) continue;
    const wx = Math.floor(x + b.x);
    const wy = Math.floor(y + (b.y - 1));
    const wz = Math.floor(z + b.z);
    supportColumns.set(`${wx},${wz}`, { x: wx, y: wy, z: wz, type: b.type });
  }

  const isSolidAt = (wx, wy, wz) => {
    const lx = wx - column.cx * 16, lz = wz - column.cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return false;
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) return false;
    const id = column.blocks[blockIndex(lx, wy, lz)];
    return id !== 0 && registry.solidTable[id] === 1;
  };

  for (const base of supportColumns.values()) {
    const baseY = base.y;
    const probeMinY = Math.max(WORLD_MIN_Y, baseY - (maxFloatingBlocks + 1));
    let supportGroundY = null;

    for (let probeY = baseY - 1; probeY >= probeMinY; probeY--) {
      if (isSolidAt(base.x, probeY, base.z)) { supportGroundY = probeY; break; }
    }

    // 兜底：探不到（本 column 无该列数据）→ 地形高度估算，1~5 格悬空才补
    if (supportGroundY === null) {
      const terrainY = generateHeight(base.x, base.z, seed);
      const floatingBlocks = baseY - terrainY - 1;
      if (floatingBlocks >= 1 && floatingBlocks <= maxFloatingBlocks) supportGroundY = terrainY;
    }
    if (supportGroundY === null) continue;

    for (let fillY = baseY - 1; fillY > supportGroundY; fillY--) {
      setBlock(base.x, fillY, base.z, base.type, 0);
    }
  }
}
