// tools/corner-guard-fingerprint.mjs — 石砖角楼烘焙的映射表、产物指标与输入指纹
//
// 唯一权威（红线 1）：烘焙脚本 `bake-corner-guard.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。与 `hedge-maze-fingerprint.mjs` / `mystical-site-fingerprint.mjs`
// 同一手法。
//
// 素材入库（`assets/corner-guard/src/`）⇒ 指纹不依赖仓库外文件。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **`src/**` 与浏览器单测绝不能 import 它** —— 依赖 `node:fs`，浏览器无法解析
// `node:` 协议 → 整个模块图不加载 → Worker 起不来 / 游戏白屏，`check:arch` 抓不到。
// 运行期需要的纯数据在 `src/gen/structures/corner-guard-data.js` 侧。
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 台阶 facing→orient 的唯一权威在巨型金字塔那侧（同一事实不抄第二份，红线 1）。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';
import { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 烘焙输入目录（入库，不是渲染资源） */
export const CORNER_GUARD_SOURCE_DIR = path.join(ROOT, 'assets', 'corner-guard', 'src');

/** 上游蓝图文件名（入库原件） */
export const CORNER_GUARD_SOURCE_FILE = 'cornerguard.blueprint';

/** 烘焙产物 */
export const CORNER_GUARD_JSON = path.join(ROOT, 'assets', 'structures', 'corner_guard.json');
export const CORNER_GUARD_META = path.join(ROOT, 'assets', 'structures', 'corner_guard.meta.json');

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const CORNER_GUARD_VARIANTS = Object.freeze(['cornerGuard']);

/**
 * 源方块 → 本仓方块名（**唯一权威**）。
 *
 * ☠️ **三类方块不在此表**（它们要读 `Properties` 算 meta，写死名字/朝向会全错）：
 *   · `stone_brick_stairs` → 按 `half` 分流正/倒置、按 `facing` 算 orient（`stairTargetOf`）
 *   · `iron_bars` / `stone_brick_wall` / `oak_fence` → 按 `Properties.{north,east,south,west}`
 *     算连接掩码（`connMaskOf`）
 *   · `dark_oak_door` → 按 `half` 选上下贴图（`doorTargetOf`）
 *
 * ☠️ **`structurize:blocksolidsubstitution` 也不在此表**：它是 y=0 整层 256 格的占位块，
 *   最终材料由上游建筑配置决定、**不在仓库里** ⇒ 走 `CORNER_GUARD_SUBSTITUTION` 的裁定值。
 *
 * ⚠️ `dark_oak_log` → `dark_oak`（本仓是**剥皮**版，贴图 `Stripped_Dark_Oak_Log`）：
 *   观感是深色木梁，与原版带树皮的深色橡木不同 —— **这是本仓既有方块，没有带皮版本可映**。
 *   源 `axis` 实测全 `z`，但本仓原木是 box + orientationModes:0（立方在任何 axis 下观感相同，
 *   端面差异靠 faces-data 六面贴图）⇒ **不需要朝向映射**。
 */
export const CORNER_GUARD_BLOCK_MAP = Object.freeze({
  'minecraft:stone_bricks': 'stone_bricks',
  'minecraft:chiseled_stone_bricks': 'chiseled_stone_bricks',
  'minecraft:cracked_stone_bricks': 'cracked_stone_bricks',
  'minecraft:grass_block': 'grass',
  'minecraft:coarse_dirt': 'coarse_dirt',
  'minecraft:gravel': 'native_gravel',
  'minecraft:dark_oak_leaves': 'dark_oak_leaves',
  'minecraft:dark_oak_log': 'dark_oak',
  'minecraft:sea_lantern': 'sea_lantern',
  'minecraft:glowstone': 'glowstone',
  'minecraft:carved_pumpkin': 'native_pumpkin',
  'minecraft:torch': 'native_torch',
  'minecraft:wall_torch': 'native_torch',
  'minecraft:ladder': 'native_ladder',
});

/**
 * 台阶目标（`half` → 方块名）。
 *
 * ☠️ **`half=top` 实测 71 格（占 175 格台阶的 41%）**：本仓 `stone_brick_step` 只有正置，
 *   祭坛/迷宫的台阶实测全 `bottom` 所以从未暴露 ⇒ 本座**必须**有倒置方块。
 *   `stone_brick_step_updown` 用 `cobblestone_step_updown` 几何（「上下颠倒 + 水平镜像」），
 *   故 **meta = (orient + 2) % 4**（照废弃堡垒 `--census-orient` 的实测口径）。
 */
export const CORNER_GUARD_STAIR_TARGETS = Object.freeze({
  bottom: 'stone_brick_step',
  top: 'stone_brick_step_updown',
});

/** 连接掩码族的目标方块（`Properties.{north,east,south,west}` → meta bit2~5） */
export const CORNER_GUARD_CONN_TARGETS = Object.freeze({
  'minecraft:iron_bars': 'iron_bars',
  'minecraft:stone_brick_wall': 'stone_brick_wall',
  // 橡木栅栏：本仓没有 `oak_fence`（`feat/desert-camp` 分支才有，未合并）。
  // 复用 `acacia_fence`（树篱迷宫先例：唯一栅栏几何复用）⇒ **贴图不同源**（金合欢 vs 橡木）。
  // 6 格 / 1435 = 0.4%，观感差异可忽略，且用户已接受迷宫同款手法。
  'minecraft:oak_fence': 'acacia_fence',
});

/**
 * 门的目标（`half` → 上下两半）。
 *
 * ☠️ **本仓门是单方块整门**（无上下半/开合状态机）：源里 4 格 `dark_oak_door` 是
 * 2 扇 × 上下两半。烘焙时上下两格**都**映成 `dark_oak_door`（占 2 格高），
 * 观感是一扇 2 格高的厚门（而不是原版的 2 格高 1 格宽）。
 * `dark_oak_door_top` 贴图入库但 faces-data 不用（见 faces-data 的注释）。
 */
export const CORNER_GUARD_DOOR_TARGET = 'dark_oak_door';

/**
 * 丢弃项（逐类裁决）。
 *
 * · `minecraft:rail`（29 格，y=2 屋顶）—— 建筑装饰性的「屋顶护栏」，**不是可跑的轨道**。
 *   本仓轨道是矿车系统（`sand_train_track` + meta shape 位），把装饰 rail 烘成真轨道
 *   会让矿车在屋顶上跑（玩法污染）。同迷宫丢 `oak_wall_sign` 的口径。
 * · `minecraft:lever`（6）/ `oak_button`（3）—— 红石装置，本仓无对应玩法概念。
 * · `minecraft:hay_block`（6）—— 干草垛，藏在塔内作装饰；本仓 `hay_bale` 贴图是
 *   `Hay_Bale`（原版 `hay_block` 的同一张图），但**逐格实测它在 y=3 的塔身内部**，
 *   丢弃不影响外部轮廓 ⇒ 按「无玩法装饰」丢弃（少一个 axis 变体要处理）。
 * · `minecraft:red_wall_banner`（2）—— 旗帜，本仓无对应概念。
 * · `structurize:blocksubstitution`（1 格，y=19 塔顶）—— 占位块，材料不在仓库里。
 * · `minecraft:lantern`（1 格，y=5 吊在梁下）—— **用户 2026-12-07 裁定删除**：
 *   本仓曾用 `hanging_lamp` 几何 + 原版 `lantern.png` 承接它，但那个模板的 `uvRegion`
 *   是**按 64×64 的 `procedural/hanging_lamp` 贴图布局算的常量**，套到 16×16 的
 *   `lantern.png` 上实测：绳区 **x[8,8) 零宽**（退化成一个纹素）、灯体区 **7/42 不透明**
 *   ⇒ 渲染出来基本是空的（用户实看：「感觉没有皮肤的样子」）。
 *   根因 = **复用几何时 UV 分区不会自动跟着新贴图走**。
 *   1 格 / 1691 = 0.06%，丢弃不影响形态（塔身那个位置本来是空腔）。
 */
export const CORNER_GUARD_DROP = Object.freeze([
  'minecraft:lantern',
  'minecraft:rail',
  'minecraft:lever',
  'minecraft:oak_button',
  'minecraft:hay_block',
  'minecraft:red_wall_banner',
  'structurize:blocksubstitution',
]);

/**
 * `structurize:blocksolidsubstitution` 的裁定材料（y=0 整层 256 格地基）。
 *
 * 裁定（用户 2026-12-07 批准方案 A）：用 `stone_bricks` —— 与塔身同族（塔身 911 格
 * stone_bricks），观感是「塔从岩石里长出来」而不是外来的异色地基。
 *
 * ⚠️ 与 `feat/desert-camp` 分支的 `CAMP_SUBSTITUTION.solid = 'sandstone'` 刻意不同：
 *   camp 是**沙漠**地面（砂岩与沙同色系），本座在**恶地山顶裸岩**上（石砖与岩壁同族）。
 *   照抄 camp 的 sandstone 会让山顶出现一片与崖壁三色层理无关的黄色地基。
 */
export const CORNER_GUARD_SUBSTITUTION = 'stone_bricks';

/**
 * 连接位 → meta 位（**与 `src/mesh/mesher.js` 的 FENCE_CONN 必须一致**）。
 *
 * ☠️ 这里写的是**移位量**而不是位值：烘焙侧要 `(1 << shift)`，
 *   而 mesher 侧导出的是位值本身。两处数值由 check:data 对账钉住。
 *
 * ☠️ **必须避开低 2 位**：那是全仓既有 orient 语义（台阶/梯子/床/栏杆）。
 */
export const CORNER_GUARD_CONN_SHIFT = Object.freeze({
  north: 2,   // −z
  east: 3,    // +x
  south: 4,   // +z
  west: 5,    // −x
});

/**
 * 从 palette 条目的 Properties 算连接掩码（fence / wall / bars 共用）。
 *
 * ☠️ **两个上游口径必须同时处理**（实测）：
 *   · 栅栏 / 铁栏杆：`north|east|south|west` = `'true'` / `'false'`
 *   · **石砖墙：`'none'` / `'low'` / `'tall'`** —— 字符串三档，**不是布尔**。
 *     只判 `=== 'true'` 会让 30 格墙**全部**变孤柱（本轮实测：掩码全 0，
 *     而总数/格数/bbox/指纹全部不变 —— 只有逐掩码断言能抓住）。
 *
 * @param {Object|null} props `{north:…, east:…, south:…, west:…, waterlogged:…}`
 * @returns {number} meta（bit2~5；低 2 位恒 0）
 */
export function connMaskOf(props) {
  if (!props) return 0;
  let m = 0;
  for (const [dir, shift] of Object.entries(CORNER_GUARD_CONN_SHIFT)) {
    // 'true'（栅栏/铁栏杆）| 'low' / 'tall'（墙）都算「该侧有连接」；'false' / 'none' 不算
    const v = props[dir];
    if (v === 'true' || v === 'low' || v === 'tall') m |= (1 << shift);
  }
  return m;
}

/**
 * 墙的 `up` 标志（`stone_brick_wall` 独有）。
 *
 * ⚠️ **本仓 `wall` 几何不区分 `up`**（`template_wall_post` 与 `_side` 的 arm 都是固定高度）。
 *   原版 `up=false` 时墙臂更矮（`template_wall_side` 14/16 vs `_side_tall` 16/16）。
 *   本仓取 14/16 一档（`WALL_ARM_TOP`）⇒ `up` 标志**被有意忽略**，
 *   代价是 `up=false` 的 12 格臂比原版矮 2/16 —— 记在这里以免将来误以为漏实现。
 */
export const CORNER_GUARD_WALL_UP_IGNORED = true;

/**
 * 台阶 meta：`half` 决定方块与 orient 偏移。
 * @param {Object|null} props
 * @returns {{block: string, meta: number}}
 */
export function stairTargetOf(props) {
  const facing = props && props.facing;
  const orient = FACING_TO_ORIENT[facing];
  if (!Number.isInteger(orient)) {
    throw new Error(`[石砖角楼] 台阶 facing 未知：「${facing ?? '(缺失)'}」—— 补 FACING_TO_ORIENT`);
  }
  const half = (props && props.half) || 'bottom';
  const target = CORNER_GUARD_STAIR_TARGETS[half];
  if (!target) throw new Error(`[石砖角楼] 台阶 half 未知：「${half}」`);
  // ☠️ 倒置用 `cobblestone_step_updown`（「颠倒 + 水平镜像」）⇒ meta 要 +2
  return half === 'top'
    ? { block: target, meta: (orient + 2) % 4 }
    : { block: target, meta: orient };
}

/**
 * 梯子 meta：`facing` → 贴墙方向（`WALL_DIRS` 顺序 +x, −x, +z, −z，与 mesher 的
 * `ATTACH_ORIENT.ladder = [0,2,3,1]` 配对）。
 *
 * ☠️ **不得直接把 facing 映射成 0..3**：本仓 `native_ladder` 的 meta 语义是
 *   `WALL_DIRS` 索引（+x=0, −x=1, +z=2, −z=3），而原版 `ladder[facing]` 的
 *   `facing` 是**梯子贴的那面墙的反方向**（原版 ladder 的 facing 指梯子朝向，
 *   墙在它背后）。
 *   原版 blockstate 实测：`facing=north` 的 ladder 模型贴 **+z 侧墙**（北面朝南）。
 *   故 `facing=north → 墙在 +z → WALL_DIRS[2] → meta 2`。
 *   对照表（facing → 墙侧 → meta）：north→+z→2 / south→−z→3 / east→−x→1 / west→+x→0。
 *
 * ⚠️ **该表只能用真实 mesher 实测定**（`tools/corner-guard-orient-probe.mjs`），
 *   本仓 `ATTACH_ORIENT.ladder` 就是这么反解出来的。
 */
export const CORNER_GUARD_LADDER_FACING_TO_META = Object.freeze({
  west: 0,    // 墙在 +x
  east: 1,    // 墙在 −x
  north: 2,   // 墙在 +z
  south: 3,   // 墙在 −z
});

/**
 * 贴墙火把 meta：`wall_torch` 的 `facing` → 本仓 `native_torch` 的 meta 1..4。
 *
 * ☠️ **本表是三方实测对账的结果，不是照原版语义推导的**（`tools/corner-guard-orient-probe.mjs`）：
 *   · 原版 `wall_torch` 模型（`template_torch_wall`）的**基准档墙在 −x**（`from [-1,3.5,7]`，
 *     柄根 x=0 钉在墙面上、火焰端 x=+0.24 外伸）⇒ `facing=east` 墙在 **−x**。
 *   · 原版 blockstate：`facing=east → y=0`（基准）/ `north → y=270` / `south → y=90` / `west → y=180`。
 *   · **蓝图地面真值**（逐格查实心邻格，只取**恰好一个**实心邻格的 6 格无歧义样本）：
 *     `north`（(4,3,6) (7,3,6)）墙 +z、`east`（(9,3,8)）墙 −x、
 *     `south`（(6,4,8) (3,8,8)）墙 −z、`west`（(7,8,12)）墙 +x
 *     ⇒ **墙恒在 facing 的反侧**（火把尖指向 facing）。
 *   · 本仓 `native_torch` 的 meta 1..4 索引 `WALL_DIRS`（+x, −x, +z, −z）⇒ 墙 −x = meta 2、+z = meta 3。
 *
 * ⚠️ **与梯子刻意不同**：原版 `ladder` 的基准档（`facing=north`，y=0）模型贴在 **z=15.2**
 *   （即 −z 侧的墙），而 `wall_torch` 的基准档（`facing=east`，y=0）贴在 **−x 侧** ——
 *   两者的「facing ↔ 墙侧」关系不同，**两张表绝不能共用**。
 */
export const CORNER_GUARD_WALL_TORCH_FACING_TO_META = Object.freeze({
  east: 2,    // 墙在 −x（原版基准档 y=0：`template_torch_wall` 柄根钉在 x=0、火焰端向 +x 外伸）
  north: 3,   // 墙在 +z（y=270）
  south: 4,   // 墙在 −z（y=90）
  west: 1,    // 墙在 +x（y=180）
});

/** 门 meta：`facing` → orient（门的厚板贴 -X 侧基准，orient 0 = 板在 -X） */
export function doorMetaOf(props) {
  const facing = props && props.facing;
  // 原版 `door[facing]` 的 facing 是**门板朝向**（玩家推门时面向的方向）；
  // 本仓 `door` 几何是「厚板贴 -X 侧」⇒ orient 0 表示板在 -X。
  // ⚠️ 该映射**只能用真实 mesher 实测定**（见 orient 探针）。
  const table = { west: 0, north: 1, east: 2, south: 3 };
  const o = table[facing];
  if (!Number.isInteger(o)) throw new Error(`[石砖角楼] 门 facing 未知：「${facing ?? '(缺失)'}」`);
  return o;
}

/** 地板层（= src 侧 CORNER_GUARD_FLOOR_ROW） */
export const CORNER_GUARD_FLOOR_ROW = 1;

/**
 * 冻结产物指标（**全部实测**，不是估的）。
 *
 * ☠️ **`connMaskCounts` 是本次移植的核心判据**：只数「铁栏杆 58 格」是**恒真判据**
 *   —— 四朝向直杆方案也是 58 格。逐掩码计数才能抓住「连接位没被消费」。
 *   本座铁栏杆有 **11 种掩码组合**（迷宫只有 7 种），墙有 **9 种**。
 *
 * ☠️ **`stairOrientCounts` 同理**：写死 orient=0 会让 175 格台阶全朝西。
 */
export const CORNER_GUARD_METRICS = Object.freeze({
  cornerGuard: Object.freeze({
    /** 容器尺寸（蓝图 size_x/y/z） */
    containerSize: Object.freeze([16, 20, 16]),
    /** 内容 bbox 尺寸（丢弃后真实占地） */
    width: 16, height: 20, depth: 16,
    /** 非空气格 1738 − 丢弃 48 = 1690 */
    contentCells: 1690,
    columns: 256,
    paletteSize: 19,
    /** ☠️ 不写显式 air：塔内腔格在 baseY 之上，本来就是空气 */
    airCells: 0,
    /** 逐目标方块格数（占位层 256 格 → stone_bricks，故 stone_bricks = 911 + 256） */
    targetCounts: Object.freeze({
      stone_bricks: 1167,
      stone_brick_step_updown: 167,
      grass: 83,
      iron_bars: 58,
      native_torch: 35,
      stone_brick_wall: 30,
      native_ladder: 27,
      chiseled_stone_bricks: 22,
      dark_oak_leaves: 20,
      dark_oak: 18,
      coarse_dirt: 17,
      native_gravel: 15,
      stone_brick_step: 8,
      acacia_fence: 6,
      sea_lantern: 4,
      dark_oak_door: 4,
      glowstone: 3,
      native_pumpkin: 3,
      cracked_stone_bricks: 3,
    }),
    /**
     * 铁栏杆逐掩码格数（键 = meta bit2~5 右移 2 位后的 4 位值）。
     * bit0=north bit1=east bit2=south bit3=west
     */
    barsMaskCounts: Object.freeze({
      0: 6, 1: 1, 3: 2, 4: 2, 5: 20, 6: 2, 8: 1, 9: 2, 10: 19, 11: 1, 12: 2,
    }),
    /** 石砖墙逐掩码格数 */
    wallMaskCounts: Object.freeze({
      3: 1, 5: 12, 6: 1, 8: 2, 9: 1, 10: 12, 12: 1,
    }),
    /** 橡木栅栏逐掩码格数（映 acacia_fence） */
    fenceMaskCounts: Object.freeze({ 0: 2, 4: 1, 8: 2, 12: 1 }),
    /** 正置台阶逐 orient 格数（键 = orient 0..3） */
    stairOrientCounts: Object.freeze({ 0: 1, 1: 1, 2: 3, 3: 3 }),
    /** 倒置台阶逐 orient 格数（键 = meta，已含 +2 偏移） */
    stairUpdownOrientCounts: Object.freeze({ 0: 42, 1: 42, 2: 40, 3: 43 }),
    /** 梯子逐 meta 格数（0..3） */
    ladderMetaCounts: Object.freeze({ 0: 3, 1: 10, 2: 10, 3: 4 }),
    /** 火把逐 meta 格数（0 = 立地 18 格，1..4 = 贴墙 17 格） */
    wallTorchMetaCounts: Object.freeze({ 0: 18, 1: 2, 2: 5, 3: 5, 4: 5 }),
    /** 门逐 orient 格数 */
    doorOrientCounts: Object.freeze({ 1: 2, 2: 2 }),
    /** colMinNy 分布（256 列全为 1：y=0 整层是占位地基） */
    colMinNyHist: Object.freeze({ 1: 256 }),
    /** 丢弃格数（lantern 1 + rail 29 + lever 6 + oak_button 3 + hay_block 6 + banner 2 + 占位 1） */
    droppedCells: 48,
    /** 替换格数（structurize:blocksolidsubstitution 256） */
    substitutedCells: 256,
  }),
});

/**
 * 输入指纹：原件 sha256 + 参数 sha256。
 *
 * ⚠️ **已知盲区**（AGENTS.md）：只改烘焙算法而不动参数时指纹不变
 * ⇒ 靠产物契约测试（逐掩码 + 逐 orient）与 Tier 4 兜住。
 */
export function cornerGuardInputFingerprint() {
  const src = path.join(CORNER_GUARD_SOURCE_DIR, CORNER_GUARD_SOURCE_FILE);
  if (!fs.existsSync(src)) {
    throw new Error(
      `[石砖角楼] 烘焙输入缺失：${path.relative(ROOT, src)}`
      + '（.blueprint 入库，缺失 = 仓库损坏；取回办法见 assets/corner-guard/src/README.md）',
    );
  }
  const sourceSha256 = createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      CORNER_GUARD_SOURCE_FILE,
      CORNER_GUARD_BLOCK_MAP,
      CORNER_GUARD_STAIR_TARGETS,
      CORNER_GUARD_CONN_TARGETS,
      CORNER_GUARD_DOOR_TARGET,
      CORNER_GUARD_DROP,
      CORNER_GUARD_SUBSTITUTION,
      CORNER_GUARD_CONN_SHIFT,
      CORNER_GUARD_LADDER_FACING_TO_META,
      CORNER_GUARD_WALL_TORCH_FACING_TO_META,
      CORNER_GUARD_METRICS,
      CORNER_GUARD_FLOOR_ROW,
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
