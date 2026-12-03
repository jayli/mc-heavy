// tools/mystical-site-fingerprint.mjs — 神秘祭坛烘焙的映射表、产物指标与输入指纹
//
// 唯一权威（红线 1）：烘焙脚本 `bake-mystical-site.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `wilden-den-fingerprint.mjs` 同一手法。
//
// 素材入库（`assets/mystical-site/src/`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **`src/**` 与浏览器单测绝不能 import 它** —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏，`check:arch` 抓不到。
// 运行期需要的纯数据在 `src/gen/structures/mystical-site-data.js` 侧。
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §3 / §4.2
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const MYSTICAL_SITE_SOURCE_DIR = path.join(ROOT, 'assets', 'mystical-site', 'src');

/** 上游蓝图文件名（入库原件） */
export const MYSTICAL_SITE_SOURCE_FILE = 'mysticalsite2.blueprint';

/** 烘焙产物 */
export const MYSTICAL_SITE_JSON = path.join(ROOT, 'assets', 'structures', 'mystical_site.json');
export const MYSTICAL_SITE_META = path.join(ROOT, 'assets', 'structures', 'mystical_site.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const MYSTICAL_SITE_VARIANTS = Object.freeze(['mysticalSite']);

/**
 * 源方块 → 本仓方块名（**唯一权威**）。
 *
 * ☠️ **`cobblestone_stairs` 不在此表**：它必须按 `Properties.half` **逐格分流**到
 *   `cobblestone_step`（bottom）/ `cobblestone_step_updown`（top）。
 *   两者是**上下镜像的不同几何**，不是同一几何的朝向变体 ——
 *   写死一个会让 10 格 top 台阶朝向错（调研 §3 已钉这条陷阱）。
 *
 * ☠️ **`dark_oak_fence` 也不在此表**：它的 meta 是**连接位掩码**，逐格从
 *   `Properties.{north,east,south,west}` 算（见 fenceMaskOf）。
 *
 * ⚠️ `dark_planks` 是本仓短名，其贴图与上游 `dark_oak_planks.png` **逐字节相同**（实测）。
 */
export const MYSTICAL_SITE_BLOCK_MAP = Object.freeze({
  'minecraft:dirt': 'dirt',
  'minecraft:cobblestone': 'cobblestone',
  'minecraft:dark_oak_log': 'dark_oak',
  'minecraft:dark_oak_planks': 'dark_planks',
  'minecraft:torch': 'native_torch',
});

/** 台阶按 half 分流（唯一权威） */
export const MYSTICAL_SITE_STAIR_MAP = Object.freeze({
  bottom: 'cobblestone_step',
  top: 'cobblestone_step_updown',
});

/**
 * 丢弃项（逐类裁决，spec N3）。
 *
 * · `structurize:blocksubstitution` —— 占位块，最终材料由上游建筑配置决定，**不在仓库里**
 * · `minecolonies:blockhutmysticalsite` —— 殖民地 hut 建造点，纯游戏逻辑锚点，
 *   本仓无对应概念（调研 §5.2：43 种 minecolonies 方块一个都不该要）
 */
export const MYSTICAL_SITE_DROP = Object.freeze([
  'structurize:blocksubstitution',
  'minecolonies:blockhutmysticalsite',
]);

/**
 * 栅栏连接位 → meta 位（**与 `src/mesh/mesher.js` 的 FENCE_CONN 必须一致**）。
 *
 * ☠️ 这里写的是**移位量**而不是位值：烘焙侧要 `(1 << shift)`，
 *   而 mesher 侧导出的是位值本身。两处数值由产物契约测试对账钉住
 *   （`test-mystical-site-contract.js` 直接 import mesher 的 FENCE_CONN 比对）。
 *
 * ☠️ **必须避开低 2 位**：那是全仓既有 orient 语义（台阶/梯子/床/栏杆）。
 */
export const MYSTICAL_SITE_FENCE_SHIFT = Object.freeze({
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
  for (const [dir, shift] of Object.entries(MYSTICAL_SITE_FENCE_SHIFT)) {
    if (props[dir] === 'true') m |= (1 << shift);
  }
  return m;
}

/**
 * 台阶 meta：`half` 已由 STAIR_MAP 分流到不同方块，故 meta 只表达 `facing`。
 * @param {Object|null} props
 * @returns {number} orient（0..3）
 */
export function stairOrientOf(props) {
  const facing = props && props.facing;
  const o = FACING_TO_ORIENT[facing];
  return Number.isInteger(o) ? o : 0;
}

/** 地板层（= src 侧 MYSTICAL_SITE_FLOOR_ROW；实测 256 列 colMinNy 恒 1） */
export const MYSTICAL_SITE_FLOOR_ROW = 1;

/**
 * 冻结产物指标（**全部本轮实测**，不是估的）。
 *
 * ☠️ **`fenceMaskCounts` 是本次移植的核心判据**：只数「栅栏 56 格」是**恒真判据**
 *   —— 四朝向直杆方案也是 56 格。逐掩码计数才能抓住「连接位没被消费」
 *   （转角 2 / 孤柱 2 / 单端 10 共 14 格 = 25% 会形态错）。
 */
export const MYSTICAL_SITE_METRICS = Object.freeze({
  mysticalSite: Object.freeze({
    /** 容器尺寸（蓝图 size_x/y/z） */
    containerSize: Object.freeze([16, 17, 16]),
    /** 内容 bbox 尺寸（丢弃后真实占地） */
    width: 16, height: 7, depth: 16,
    /** 非空气格 501 − 占位块 1 − 逻辑锚点 1 */
    contentCells: 499,
    columns: 256,
    paletteSize: 8,
    /** 本结构无地下内腔 */
    airCells: 0,
    /** 逐目标方块格数 */
    targetCounts: Object.freeze({
      dirt: 256,
      cobblestone: 105,
      dark_oak_fence: 56,
      dark_oak: 24,
      dark_planks: 22,
      native_torch: 18,
      cobblestone_step_updown: 10,
      cobblestone_step: 8,
    }),
    /**
     * 栅栏逐掩码格数（键 = meta 的 bit2~5 右移 2 位后的 4 位值）。
     * bit0=north bit1=east bit2=south bit3=west
     *   0=孤柱 2 / 1=north单端 5 / 3=north+east转角 1 / 4=south单端 5
     *   5=north+south直杆 20 / 6=east+south转角 1 / 10=east+west直杆 22
     */
    fenceMaskCounts: Object.freeze({ 0: 2, 1: 5, 3: 1, 4: 5, 5: 20, 6: 1, 10: 22 }),
    /** colMinNy 分布（恒 1 ⇒ 256 列） */
    colMinNyHist: Object.freeze({ 1: 256 }),
    /** 台阶逐 orient 格数（facing=east 全部 ⇒ 单一 orient） */
    droppedCells: 2,
  }),
});

/**
 * 输入指纹：原件 sha256 + 参数 sha256。
 *
 * ⚠️ **已知盲区**（AGENTS.md）：只改烘焙算法而不动参数时指纹不变
 * ⇒ 靠产物契约测试（逐掩码计数 + 逐列构成）与 Tier 4 兜住。
 */
export function mysticalSiteInputFingerprint() {
  const src = path.join(MYSTICAL_SITE_SOURCE_DIR, MYSTICAL_SITE_SOURCE_FILE);
  if (!fs.existsSync(src)) {
    throw new Error(
      `[神秘祭坛] 烘焙输入缺失：${path.relative(ROOT, src)}`
      + '（.blueprint 入库，缺失 = 仓库损坏；取回办法见 assets/mystical-site/src/README.md）',
    );
  }
  const sourceSha256 = createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      MYSTICAL_SITE_SOURCE_FILE,
      MYSTICAL_SITE_BLOCK_MAP,
      MYSTICAL_SITE_STAIR_MAP,
      MYSTICAL_SITE_DROP,
      MYSTICAL_SITE_FENCE_SHIFT,
      MYSTICAL_SITE_METRICS,
      MYSTICAL_SITE_FLOOR_ROW,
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
