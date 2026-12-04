// tools/hedge-maze-fingerprint.mjs — 树篱迷宫烘焙的映射表、产物指标与输入指纹
//
// 唯一权威（红线 1）：烘焙脚本 `bake-hedge-maze.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `mystical-site-fingerprint.mjs` 同一手法。
//
// 素材入库（`assets/hedge-maze/src/`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **`src/**` 与浏览器单测绝不能 import 它** —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏，`check:arch` 抓不到。
// 运行期需要的纯数据在 `src/gen/structures/hedge-maze-data.js` 侧。
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §3.2 / §3.5 / §3.6
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const HEDGE_MAZE_SOURCE_DIR = path.join(ROOT, 'assets', 'hedge-maze', 'src');

/** 上游蓝图文件名（入库原件） */
export const HEDGE_MAZE_SOURCE_FILE = 'hedgemaze.blueprint';

/** 烘焙产物 */
export const HEDGE_MAZE_JSON = path.join(ROOT, 'assets', 'structures', 'hedge_maze.json');
export const HEDGE_MAZE_META = path.join(ROOT, 'assets', 'structures', 'hedge_maze.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const HEDGE_MAZE_VARIANTS = Object.freeze(['hedgeMaze']);

/**
 * 源方块 → 本仓方块名（**唯一权威**，10 条）。
 *
 * ☠️ **`stone_brick_stairs` 不在此表**：它要读 `Properties.half` 校验（实测全 `bottom`）
 *   并算 `facing` → orient，见 stairOrientOf。写死一个名字会让 64 格朝向全错。
 *
 * ☠️ **`acacia_fence` 也不在此表**：它的 meta 是**连接位掩码**，逐格从
 *   `Properties.{north,east,south,west}` 算（见 fenceMaskOf）。
 *
 * ⚠️ `spruce_leaves` → `native_leaves_spruce_deep`（本仓三档色之一，spec §8.2 记为可逆参数）。
 */
export const HEDGE_MAZE_BLOCK_MAP = Object.freeze({
  'minecraft:grass_block': 'grass',
  'minecraft:oak_leaves': 'leaves',
  'minecraft:spruce_log': 'native_log_spruce',
  'minecraft:spruce_leaves': 'native_leaves_spruce_deep',
  'minecraft:dirt': 'dirt',
  'minecraft:polished_diorite': 'polished_diorite',
  'minecraft:torch': 'native_torch',
  'minecraft:water': 'water',
  'minecraft:stone_bricks': 'stone_bricks',
  'minecraft:cobblestone': 'cobblestone',
});

/**
 * 台阶目标名（`half` 实测全 `bottom` ⇒ 只有一个目标）。
 * ☠️ 烘焙器仍要读 `half` 并在非 bottom 时 **throw** —— 上游若改版会静默错。
 */
export const HEDGE_MAZE_STAIR_BLOCK = 'stone_brick_step';

/** 栅栏目标名 */
export const HEDGE_MAZE_FENCE_BLOCK = 'acacia_fence';

/**
 * 丢弃项（逐类裁决，spec N6）。
 *
 * · `oak_wall_sign`（1 格）—— 无玩法挂牌，本仓无对应概念（同祭坛口径）
 * · `structurize:blocksubstitution`（1 格，y=10 塔顶）—— 占位块，
 *   最终材料由上游建筑配置决定，**不在仓库里**；丢弃不影响形态
 */
export const HEDGE_MAZE_DROP = Object.freeze([
  'minecraft:oak_wall_sign',
  'structurize:blocksubstitution',
]);

/**
 * 栅栏连接位 → meta 位（**与 `src/mesh/mesher.js` 的 FENCE_CONN 必须一致**）。
 *
 * ☠️ 这里写的是**移位量**而不是位值：烘焙侧要 `(1 << shift)`，
 *   而 mesher 侧导出的是位值本身。两处数值由 check:data 对账钉住。
 *
 * ☠️ **必须避开低 2 位**：那是全仓既有 orient 语义（台阶/梯子/床/栏杆）。
 */
export const HEDGE_MAZE_FENCE_SHIFT = Object.freeze({
  north: 2,   // −z
  east: 3,    // +x
  south: 4,   // +z
  west: 5,    // −x
});

/**
 * 从 palette 条目的 Properties 算栅栏 meta。
 * @param {Object|null} props `{north:'true'|'false', east:…, south:…, west:…, waterlogged:…}`
 * @returns {number} meta（bit2~5；低 2 位恒 0）
 */
export function fenceMaskOf(props) {
  if (!props) return 0;
  let m = 0;
  for (const [dir, shift] of Object.entries(HEDGE_MAZE_FENCE_SHIFT)) {
    if (props[dir] === 'true') m |= (1 << shift);
  }
  return m;
}

/**
 * 台阶 meta：`half` 已由烘焙器校验（全 bottom），故 meta 只表达 `facing`。
 * @param {Object|null} props
 * @returns {number} orient（0..3）
 */
export function stairOrientOf(props) {
  const facing = props && props.facing;
  const o = FACING_TO_ORIENT[facing];
  return Number.isInteger(o) ? o : 0;
}

/** 地板层（= src 侧 HEDGE_MAZE_FLOOR_ROW；实测 2809 列 colMinNy 恒 1） */
export const HEDGE_MAZE_FLOOR_ROW = 1;

/**
 * 冻结产物指标（**全部本轮实测**，不是估的）。
 *
 * ☠️ **`fenceMaskCounts` 是本次移植的核心判据**：只数「栅栏 37 格」是**恒真判据**
 *   —— 四朝向直杆方案也是 37 格。逐掩码计数才能抓住「连接位没被消费」。
 *   本座有 **4 格四向全连（mask 15）**，祭坛没有这一档。
 *
 * ☠️ **`stairOrientCounts` 同理**：写死 orient=0 会让 64 格全朝西。
 *
 * ⚠️ **台阶转角有意偏离**（spec N1，用户 2026-12-03 裁定）：
 *   源 `shape` 分布 straight 32 / outer_left 30 / outer_right 2，
 *   本仓只有 L 形直台阶 ⇒ 32 格转角（50%）近似为直台阶。
 *   实测代价 = 每格多 0.125 格³，32 格共 4 格³ = 产物的 0.08%，cutout 顶点零增加。
 *   转角逐格实测**全在八个小水池的 3×3 围边四角**（32/32）。
 */
export const HEDGE_MAZE_METRICS = Object.freeze({
  hedgeMaze: Object.freeze({
    /** 容器尺寸（蓝图 size_x/y/z） */
    containerSize: Object.freeze([53, 11, 53]),
    /** 内容 bbox 尺寸（丢弃后真实占地） */
    width: 53, height: 11, depth: 53,
    /** 非空气格 4850 − 挂牌 1 − 占位块 1 */
    contentCells: 4848,
    columns: 2809,
    paletteSize: 12,
    /** ☠️ 不写显式 air（spec §3.7）：333 个内腔格在 baseY 之上，本来就是空气 */
    airCells: 0,
    /** 逐目标方块格数 */
    targetCounts: Object.freeze({
      grass: 2207,
      leaves: 1503,
      native_log_spruce: 537,
      native_leaves_spruce_deep: 324,
      dirt: 65,
      stone_brick_step: 64,
      polished_diorite: 40,
      acacia_fence: 37,
      native_torch: 31,
      water: 29,
      stone_bricks: 8,
      cobblestone: 3,
    }),
    /**
     * 栅栏逐掩码格数（键 = meta 的 bit2~5 右移 2 位后的 4 位值）。
     * bit0=north bit1=east bit2=south bit3=west
     *   0=孤柱 10 / 1=north单端 7 / 2=east单端 4 / 4=south单端 7
     *   5=north+south转角 1 / 8=west单端 4 / 15=四向全连 4
     */
    fenceMaskCounts: Object.freeze({ 0: 10, 1: 7, 2: 4, 4: 7, 5: 1, 8: 4, 15: 4 }),
    /** 台阶逐 orient 格数（键 = orient 0..3） */
    stairOrientCounts: Object.freeze({ 0: 15, 1: 17, 2: 15, 3: 17 }),
    /** colMinNy 分布（恒 1 ⇒ 2809 列） */
    colMinNyHist: Object.freeze({ 1: 2809 }),
    /** 丢弃格数（挂牌 1 + 占位 1） */
    droppedCells: 2,
    /** BFS 可玩性冻结值（spec §3.4） */
    walkTotal: 2275,
    walkReached: 2267,
  }),
});

/**
 * 输入指纹：原件 sha256 + 参数 sha256。
 *
 * ⚠️ **已知盲区**（AGENTS.md）：只改烘焙算法而不动参数时指纹不变
 * ⇒ 靠产物契约测试（逐掩码 + 逐 orient + BFS）与 Tier 4 兜住。
 */
export function hedgeMazeInputFingerprint() {
  const src = path.join(HEDGE_MAZE_SOURCE_DIR, HEDGE_MAZE_SOURCE_FILE);
  if (!fs.existsSync(src)) {
    throw new Error(
      `[树篱迷宫] 烘焙输入缺失：${path.relative(ROOT, src)}`
      + '（.blueprint 入库，缺失 = 仓库损坏；取回办法见 assets/hedge-maze/src/README.md）',
    );
  }
  const sourceSha256 = createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      HEDGE_MAZE_SOURCE_FILE,
      HEDGE_MAZE_BLOCK_MAP,
      HEDGE_MAZE_STAIR_BLOCK,
      HEDGE_MAZE_FENCE_BLOCK,
      HEDGE_MAZE_DROP,
      HEDGE_MAZE_FENCE_SHIFT,
      HEDGE_MAZE_METRICS,
      HEDGE_MAZE_FLOOR_ROW,
      FACING_TO_ORIENT,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: 'MineColonies (ldtteam/minecolonies, GPL-3.0)',
  };
}