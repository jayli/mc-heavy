// tools/wilden-den-fingerprint.mjs — Wilden Den 烘焙的映射表、拼装参数、产物指标与输入指纹
//
// 唯一权威（红线 1）：烘焙脚本 `bake-wilden-den.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `jungle-fortress-fingerprint.mjs` 同一手法。
//
// 素材入库（`assets/wilden-den/src/`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **`src/**` 与浏览器单测绝不能 import 它** —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏，`check:arch` 抓不到。
// 运行期需要的纯数据在 `src/gen/structures/wilden-den-data.js` 侧。
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §3.4 / §5.2.1
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶/朝向 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const WILDEN_DEN_SOURCE_DIR = path.join(ROOT, 'assets', 'wilden-den', 'src');

/** 烘焙产物 */
export const WILDEN_DEN_JSON = path.join(ROOT, 'assets', 'structures', 'wilden_den.json');
export const WILDEN_DEN_META = path.join(ROOT, 'assets', 'structures', 'wilden_den.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const WILDEN_DEN_VARIANTS = Object.freeze(['wildenDen']);

/** 两片素材（bottom 在下、top 在上） */
export const WILDEN_DEN_PIECES = Object.freeze([
  'wilden_den_bottom.nbt',
  'wilden_den_top.nbt',
]);

/**
 * 拼装参数（唯一权威，进指纹）。
 *
 * ☠️ **偏移 (0,5,0) 来自 jigsaw 实测，不是估的**：
 *   bottom 的 jigsaw 在 `(10,5,5)` orientation=`up_north`
 *   top    的 jigsaw 在 `(10,0,5)` orientation=`down_north`
 *   ⇒ top 的 y=0 与 bottom 的 y=5 **共面重合**（不是相邻堆叠）。
 *   改成 [0,6,0] 会把共面层拆开、多出一层缝。
 *
 * ☠️ **overwrite:'top' + 层序是载荷性的**：必须**先完整合并**（top 覆盖 bottom 共面层）
 *   **再按 DROP 丢弃**。反之（先丢弃再合并）会让 top 的 cave_vines「让位」给
 *   已被它覆盖掉的 bottom mud/chest ⇒ 多出 3 格（实测 8867 vs 8864，
 *   差的是 (8,5,18)/(21,5,10) 的 mud 与 (28,5,12) 的 chest）。
 */
export const WILDEN_DEN_ASSEMBLE = Object.freeze({
  topOffset: Object.freeze([0, 5, 0]),
  overwrite: 'top',
  dropAfterMerge: true,
});

/**
 * 源方块名 → 目标方块名（spec §3.4 的 18 种穷举，非猜）。
 *
 * ☠️ **`minecraft:grass` → `short_grass`**：1.20.3+ vanilla 把短草从 `grass` 改名成
 *   `short_grass`，而**本仓 `grass` 是草方块**（geometry:box, solid:true）。
 *   照名字直接映射会把 140 格短草变成 140 个**实心土块**（玩家踩上去被顶起）。
 *
 * ☠️ 三个新方块都是 `geometry:box` + `orientationModes:0`：本仓所有原木都是立方，
 *   `rotateOffset` 只绕 Y 转、4 朝向永远转不出 Y 轴，而立方在任何 axis 下观感相同
 *   ⇒ 上游 565 格原木的 x/y/z 三向（44.4%/31.2%/24.4%）**无需朝向映射**，
 *   端面差异靠 `faces-data.js` 六面贴图表达。
 */
export const WILDEN_DEN_BLOCK_MAP = Object.freeze({
  'minecraft:dirt': 'dirt',
  'minecraft:mud': 'mud',
  'ars_nouveau:stripped_green_archwood_log': 'stripped_green_archwood_log',
  'minecraft:grass_block': 'grass',
  'minecraft:coarse_dirt': 'coarse_dirt',
  'minecraft:vine': 'vine',
  'minecraft:grass': 'short_grass',
  'minecraft:dead_bush': 'dead_bush',
  'minecraft:cobblestone': 'cobblestone',
  // 2 格，替身可接受（spec §3.4 ♻️）
  'ars_nouveau:archwood_chest': 'chest',
});

/**
 * 丢弃清单（8 种）：5 种需新几何的装饰 + 2 个功能块 + 1 个仪式方块。
 *
 * 合计 372 格 = 4.0%（spec §3.4 📐）。先落地主体，观感缺口交用户实玩裁定。
 * ⚠️ `cave_vines_plant` 154 格是塔身垂藤主装饰 —— 丢弃后观感损失最大的就是它。
 */
export const WILDEN_DEN_DROP = Object.freeze([
  'minecraft:cave_vines_plant',
  'minecraft:tall_grass',
  'minecraft:hanging_roots',
  'minecraft:cave_vines',
  'minecraft:cobweb',
  'minecraft:spore_blossom',
  'minecraft:jigsaw',
  'ars_nouveau:ritual_brazier',
]);

/**
 * 地板层在**归一化坐标**里的 y。
 *
 * Wilden Den 的最低层（ny=1）是圆形土墩的底面（462 格全 dirt），
 * 塔内第一层满铺是 ny=5（1098 格，逐层实测最大）⇒ 取 5 作地板层。
 *
 * ⚠️ **不能用 `floorRowOf()` 在运行期读**：它读主线程模块缓存，而产物只在 GEN Worker
 * 里加载过 ⇒ 主线程恒返兜底 1（废弃堡垒/大竞技场/丛林要塞都踩过同源坑）。
 * 故这里是**派生冻结值**，由产物契约测试与 check:data 对账钉住。
 */
export const WILDEN_DEN_FLOOR_ROW = 5;

/**
 * 产物指标（实测冻结）。改任一项都会改指纹 → 门禁报「产物已过期」。
 *
 * 已知盲区（与既有烘焙产物同口径）：只改**烘焙算法**而不动参数时指纹不变 ——
 * 那类改动靠 targetCounts / vineOrientationCounts 等「算法产物」与产物契约测试兜住。
 */
export const WILDEN_DEN_METRICS = Object.freeze({
  wildenDen: Object.freeze({
    width: 38,
    height: 25,
    depth: 40,
    floorRow: WILDEN_DEN_FLOOR_ROW,
    /** 非空产物格数（合并 + 丢弃后） */
    contentCells: 8864,
    /** 有内容列数（石墩逐列遍历的基数） */
    columns: 1113,
    paletteSize: 10,
    /**
     * top 非空格覆盖掉 bottom **非空**格的数目（实心∩实心）。
     *
     * ☠️ 口径必须说清：初稿冻结过 664，那是探针在**过滤 top 空气之前**数的
     *   pos 重合数（把 top 的 air 也计入了）—— 它不是「覆盖」。
     *   实测三种口径：实心∩实心 **446** / top非空∩bottom任意pos 465 / 含 air 664。
     *   产物只关心前者（真正的材质覆盖）⇒ 取 446。
     */
    overwritten: 446,
    /** 本结构**不写空气格**（无地下房间内腔，与丛林要塞/废弃堡垒不同） */
    airCells: 0,
    targetCounts: Object.freeze({
      dirt: 3780,
      mud: 2759,
      stripped_green_archwood_log: 565,
      grass: 555,
      coarse_dirt: 511,
      vine: 491,
      short_grass: 140,
      dead_bush: 59,
      cobblestone: 2,
      chest: 2,
    }),
    /**
     * vine 朝向分布（本仓 vine 只 4 朝向，取第一个 true 的面）。
     * 上游 491 格有 25 种面组合：单面 414 格（84.3%）无损、多面 77 格退化成单面
     * （spec §5.3 已明示接受）。
     */
    vineOrientationCounts: Object.freeze({ 0: 149, 1: 116, 2: 121, 3: 105 }),
    /**
     * 逐列最低实心的归一化 y 分布（Task 4 的 baseY 公式与 Task 5 的石墩都读它）。
     * ny=1 的 462 列就是土墩底面。
     */
    colMinNyHist: Object.freeze({
      1: 462, 2: 88, 3: 86, 4: 352, 5: 111, 6: 10, 7: 2, 8: 1, 9: 1,
    }),
  }),
});

/**
 * 烘焙输入指纹：`<两片内容合并 sha 前 16>:<参数 sha 前 16>`。
 *
 * 改映射表 / 丢弃清单 / 拼装参数 / METRICS / 任一片 nbt 都会改指纹 → 门禁报「产物过期」。
 */
export function wildenDenInputFingerprint() {
  const missing = WILDEN_DEN_PIECES
    .map((f) => path.join(WILDEN_DEN_SOURCE_DIR, f))
    .filter((f) => !fs.existsSync(f));
  if (missing.length > 0) {
    throw new Error(
      `[Wilden Den] 烘焙输入缺失 ${missing.length}/${WILDEN_DEN_PIECES.length} 片：`
      + `${missing.map((f) => path.relative(ROOT, f)).join(', ')}（.nbt 入库，缺失 = 仓库损坏）`,
    );
  }
  const merged = createHash('sha256');
  for (const f of WILDEN_DEN_PIECES) {
    merged.update(fs.readFileSync(path.join(WILDEN_DEN_SOURCE_DIR, f)));
  }
  const sourceSha256 = merged.digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      WILDEN_DEN_PIECES,
      WILDEN_DEN_ASSEMBLE,
      WILDEN_DEN_BLOCK_MAP,
      WILDEN_DEN_DROP,
      WILDEN_DEN_METRICS,
      WILDEN_DEN_FLOOR_ROW,
      FACING_TO_ORIENT,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 16)}:${paramsSha256.slice(0, 16)}`,
    sourceSha256,
    paramsSha256,
  };
}