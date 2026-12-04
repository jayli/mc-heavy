// src/voxel/rail-shape.js — 轨道形态（shape）唯一权威：6 档常量 + meta 位布局 + 邻居推导
//
// 同构层：**无 DOM、无 three**（`npm run check:arch` 静态门守）。
// 设计稿：docs/superpowers/specs/2026-12-04-rail-attach-simplified-design.md §2.3 / §3
//
// ## 为什么形态由 meta 的 shape 位表达，而不是 orient
//
// 原版 rail 有 10 档 `shape`（2 直 + 4 转角 + 4 坡道），朝向**由邻居轨道自动连接推导**，
// 不由玩家朝向决定。本仓只做 6 档（坡道不做：实测矿车 y 从不改变，见 blocks-data 注释）。
//
// ☠️ **shape 位必须避开低 2 位**：低 2 位是全仓既有 orient 语义（台阶/梯子/床/栏杆），
//   占它会让那些方块静默旋转。栅栏 `FENCE_CONN` 用 bit2~5 就是这条（mesher.js）。
//   6 档需 3 位 ⇒ 占 bit2~4。
//
// ☠️ **两个方块名分工**：直轨用 `sand_train_track`（geometry `rail`），
//   转角用 `sand_train_track_corner`（geometry `rail_corner`）。
//   ⇒ shape 同时决定 **id 与 orient**，不是只决定 orient。这与栅栏（单方块 + 掩码）不同。
//
// ## orient 映射是实测反解的，不是照抄原版
//
// 满格水平片的**几何旋转不变** ⇒ 6 档形态全靠 UV 随 orient 转产出。
// 用真实 `buildSectionMesh` 逐档发射、读顶点 UV 反算贴图角、再比对贴图连接边（像素 alpha）
// 得到下表（探针 tools/tmp-rail-orient-probe.mjs，已删；结论固化在此 + 单测）：
//
//   直轨  orient 0 → -Z/+Z (NS)    orient 1 → -X/+X (EW)
//   转角  orient 0 → +X/+Z (SE)    orient 1 → +X/-Z (NE)
//         orient 2 → -X/-Z (NW)    orient 3 → -X/+Z (SW)
//
// ☠️ **照抄原版 blockstate 的 y 值会把 SW/NE 弄反**（设计稿 §2.4 初值就是错的）：
//   原版 `south_west` → y=90、`north_east` → y=270，而本仓 `rotateOffset` 的 orient1
//   把 +X→−Z（与原版 y=90 转向相反）。**这类映射只能用真实 mesher 实测定**。

/** 6 档形态。值即 meta 里存的 shape 编号（右移 RAIL_SHAPE_SHIFT 后）。 */
export const RAIL_SHAPE = Object.freeze({
  NS: 0,   // 直轨 南北
  EW: 1,   // 直轨 东西
  SE: 2,   // 转角 南+东
  NE: 3,   // 转角 北+东
  NW: 4,   // 转角 北+西
  SW: 5,   // 转角 南+西
});

/** shape 在 meta 里的起始位（避开低 2 位的既有 orient 语义）。 */
export const RAIL_SHAPE_SHIFT = 2;

/** shape 占 3 位（6 档）⇒ 掩码 0x7。 */
export const RAIL_SHAPE_MASK = 0x7;

/** 直轨两档用 `sand_train_track`，转角四档用 `sand_train_track_corner`。 */
export const RAIL_BLOCK_NAMES = Object.freeze({
  straight: 'sand_train_track',
  corner: 'sand_train_track_corner',
});

/**
 * 挖除时的**物品归一**（原版口径，2026-12-04 用户裁定「挖弯轨掉直轨」）。
 *
 * ☠️ **本仓创造模式没有掉落物/拾取系统**（全仓无 addItem / dropItem 路径）⇒
 *   原版「掉落物归一」无处可挂。本轮把它落在**唯一真存在的等价语义**上：
 *   `lastRemovedBlock.id` 记为直轨 id ⇒ 原位重放（`getPlacementOrientation` 分支②：
 *   x/y/z/id 四者全等）时，玩家手里选中的直轨物品能匹配上，得到「挖掉再放回去」的连续手感。
 *
 * ⚠️ **将来做生存模式掉落时直接复用本表**（仍是唯一权威），不要在掉落侧再写一份映射。
 * ⚠️ 弯轨方块**仍存在于世界**（自动连接靠两名切换），只是不进背包、挖后归一为直轨。
 */
export const RAIL_DROP_ITEM = Object.freeze({
  [RAIL_BLOCK_NAMES.straight]: RAIL_BLOCK_NAMES.straight,
  [RAIL_BLOCK_NAMES.corner]: RAIL_BLOCK_NAMES.straight,
});

/**
 * shape → { 方块名, orient }。**唯一权威**，消费方：mesher 探针 / 推导写入 / 单测。
 * orient 值由真实 mesher 实测反解（见文件头）。
 */
export const RAIL_SHAPE_TABLE = Object.freeze({
  [RAIL_SHAPE.NS]: Object.freeze({ name: RAIL_BLOCK_NAMES.straight, orient: 0 }),
  [RAIL_SHAPE.EW]: Object.freeze({ name: RAIL_BLOCK_NAMES.straight, orient: 1 }),
  [RAIL_SHAPE.SE]: Object.freeze({ name: RAIL_BLOCK_NAMES.corner, orient: 0 }),
  [RAIL_SHAPE.NE]: Object.freeze({ name: RAIL_BLOCK_NAMES.corner, orient: 1 }),
  [RAIL_SHAPE.NW]: Object.freeze({ name: RAIL_BLOCK_NAMES.corner, orient: 2 }),
  [RAIL_SHAPE.SW]: Object.freeze({ name: RAIL_BLOCK_NAMES.corner, orient: 3 }),
});

/** 四水平方向（与 minecart-config 的 DIRECTION_VECTORS 同枚举语义：东/南/西/北）。 */
export const RAIL_DIRS = Object.freeze([
  Object.freeze({ key: 'E', dx: 1, dz: 0 }),
  Object.freeze({ key: 'S', dx: 0, dz: 1 }),
  Object.freeze({ key: 'W', dx: -1, dz: 0 }),
  Object.freeze({ key: 'N', dx: 0, dz: -1 }),
]);

/** 方向键 → shape（两个方向的组合，顺序无关）。 */
const PAIR_SHAPE = Object.freeze({
  NS: RAIL_SHAPE.NS, SN: RAIL_SHAPE.NS,
  EW: RAIL_SHAPE.EW, WE: RAIL_SHAPE.EW,
  ES: RAIL_SHAPE.SE, SE: RAIL_SHAPE.SE,
  EN: RAIL_SHAPE.NE, NE: RAIL_SHAPE.NE,
  NW: RAIL_SHAPE.NW, WN: RAIL_SHAPE.NW,
  SW: RAIL_SHAPE.SW, WS: RAIL_SHAPE.SW,
});

/** 单方向 → 共线直轨（孤立轨道朝该方向延伸）。 */
const SINGLE_SHAPE = Object.freeze({
  E: RAIL_SHAPE.EW, W: RAIL_SHAPE.EW,
  N: RAIL_SHAPE.NS, S: RAIL_SHAPE.NS,
});

/** 从 meta 读 shape（越界回落 NS）。 */
export function shapeOfMeta(meta) {
  const s = ((meta || 0) >> RAIL_SHAPE_SHIFT) & RAIL_SHAPE_MASK;
  return RAIL_SHAPE_TABLE[s] ? s : RAIL_SHAPE.NS;
}

/**
 * 写 shape 进 meta，**保留低 2 位**（那是既有 orient 语义，虽然本方块 orientationModes=0
 * 使其恒 0，但不得假设「别的模块不会写低位」——栅栏注释里的同一条防御）。
 */
export function metaWithShape(meta, shape) {
  return ((meta || 0) & 3) | ((shape & RAIL_SHAPE_MASK) << RAIL_SHAPE_SHIFT);
}

/** shape 的两个连接方向键（用于「是否已连接」判定与择对）。 */
export function shapeDirs(shape) {
  const entry = Object.entries(PAIR_SHAPE).find(([, v]) => v === shape);
  if (!entry) return ['N', 'S'];
  // 键是两字符串（如 'SE'），拆成方向键
  return [entry[0][0], entry[0][1]];
}

/**
 * 由邻居方向集合推导 shape。
 *
 * 规则（设计稿 §3.2）：
 *   0 个 → NS（原版孤立 rail 也是 NS）
 *   1 个 → 与该方向共线的直轨
 *   2 个 → 共线给直轨、垂直给转角
 *   3+ 个 → 取「与当前 shape 最接近的那对」（避免已成型轨道抖动）
 *
 * @param {string[]} dirs 邻居轨道的方向键子集（'E'/'S'/'W'/'N'，去重）
 * @param {number} [currentShape] 当前 shape（3+ 连接时用于择对）
 * @returns {number} RAIL_SHAPE.*
 */
export function deriveShape(dirs, currentShape = RAIL_SHAPE.NS) {
  const uniq = [...new Set(dirs)];
  if (uniq.length === 0) return RAIL_SHAPE.NS;
  if (uniq.length === 1) return SINGLE_SHAPE[uniq[0]] ?? RAIL_SHAPE.NS;
  if (uniq.length === 2) {
    const s = PAIR_SHAPE[uniq[0] + uniq[1]];
    if (s !== undefined) return s;
    return SINGLE_SHAPE[uniq[0]] ?? RAIL_SHAPE.NS;
  }
  // 3+：优先保留当前 shape（若它的两个方向都还在邻居里），否则取第一个可用对。
  const cur = shapeDirs(currentShape);
  if (cur.every((d) => uniq.includes(d))) return currentShape;
  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      const s = PAIR_SHAPE[uniq[i] + uniq[j]];
      if (s !== undefined) return s;
    }
  }
  return RAIL_SHAPE.NS;
}

/** shape + 方块名 → 写入用的 { name, meta }（meta 保留原低 2 位）。 */
export function railWriteFor(shape, oldMeta) {
  const entry = RAIL_SHAPE_TABLE[shape] ?? RAIL_SHAPE_TABLE[RAIL_SHAPE.NS];
  // ⚠️ orient 存低 2 位：mesher 读 `meta & 3` 取 orient（满格片几何不变，靠它转 UV）。
  //   shape 存 bit2~4 供推导/单测读回；两者并存不冲突（低 2 位 = orient 是既有语义）。
  const meta = (entry.orient & 3) | ((shape & RAIL_SHAPE_MASK) << RAIL_SHAPE_SHIFT);
  return { name: entry.name, meta, orient: entry.orient };
}