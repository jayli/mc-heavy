// src/voxel/block-support.js — 方块支撑判据（批次二 Task 1）
//
// 上游：~/ttt/mc/Minecraft-by-fable-5（MineJS，MIT）`World.blockUpdate` 的支撑语义。
// **只提取判据，不搬架构**（它把判据写在 World.prototype 上，本仓按红线 1 抽成纯函数）。
//
// Worker 同构层（红线 8）：**无 DOM、无 three、不自建 Worker**。
//
// ## 为什么单独成模块而不是写进 WorldEditor
//
// 判据是**有对错可言的逻辑**（哪个方向、玻璃算不算墙、小麦认不认普通土），
// 必须能被 Tier 1 单测直接钉住。WorldEditor 依赖 Scheduler（主线程），
// 判据写在那里就只能经整条编辑链间接验证 —— 那类测试抓不到「方向表错一位」。
//
// ## meta 方向语义（批次一 Task 4 已钉死，此处消费）
//
//   native_torch：meta **0 = 立在地上，1..4 = 贴墙**
//   native_ladder：meta **&3 索引方向表**（0..3，无「地上」档）
//   方向表统一 [[1,0],[-1,0],[0,1],[0,-1]] = +x, −x, +z, −z
//
// ⚠️ **玻璃的两副面孔**（上游口径，不是笔误）：
//   · 火把「地上」档：下方 solid 即可，**玻璃算支撑**（glass_block 是 solid）；
//   · 火把「贴墙」档：墙必须 **opaque**，玻璃不算。
//   两处故意不同 —— 前者问「踩得住吗」，后者问「贴得牢吗」。
//
// ⚠️ **梯子是第三副面孔（2026-11-30 用户裁定，有意偏离上游）**：墙只要 **solid**。
//   用户原话：「这里的方块要求是实心方块，非实心方块（比如干草、藤蔓等）的表面是不应该
//   附着梯子的，梯子方块本身也是非实心方块」。实心玻璃/台阶/薄雪层都算墙，
//   藤蔓/花草/火把/**另一架梯子**都不算。
//   ☠️ 旧判据是 `isOpaque`，它把**实心玻璃与台阶**判成不算墙 ⇒ 那些墙上放梯子放下去就掉。
//   **只改梯子这一档**：火把的 opaque 口径与 plants/crop/mushroom 一字未动。
import { WORLD_MIN_Y, WORLD_MAX_Y } from './constants.js';

/** 贴墙方向表（meta 索引 → [dx, dz]）。火把 meta−1、梯子 meta&3 共用。 */
/** 附着方向表（meta 索引）。**mesher 的 ladder 基准档与本表 [0] 必须同口径**（+x）。 */
export const WALL_DIRS = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);

/**
 * 方块名 → 支撑类型。**唯一权威**（消费方：WorldEditor 的邻居传播）。
 *
 * 未列出的方块**恒满足**（无支撑门）—— 安全失败方向：新增方块顶多「不会自动掉落」，
 * 不会「被误删」。⚠️ 普通建材（stone/dirt/gravel/snow_layer）绝不能进本表。
 */
export const SUPPORT_RULES = Object.freeze({
  native_torch: 'torch',
  native_ladder: 'wall',
  native_wheat: 'crop',
  native_sapling_oak: 'plant',
  native_sapling_birch: 'plant',
  native_sapling_spruce: 'plant',
  native_brown_mushroom: 'mushroom',
  // 既有植被同口径（它们本来就没有支撑门，本次一并纳入 —— 挖掉草下方泥土后花会掉）
  flower: 'plant',
  short_grass: 'plant',
  bush_grass: 'plant',
  allium: 'plant',
  azure_bluet: 'plant',
  oxeye_daisy: 'plant',
  dead_bush: 'plant',
  red_mushroom: 'mushroom',
  // 轨道（2026-12-04）：贴顶面零厚度薄片，**下方必须有实心支撑**（原版 rail 同语义）。
  // ☠️ 不加这条会有真缺陷（实测）：轨道改成 solid:false 后，铺在悬空处的轨道
  //   不再托住玩家/车 ⇒ 玩家穿过薄片掉到下方地面、而车仍在轨道格
  //   ⇒ 车悬空、玩家够不到（实测 playerY=16 而 carTopY=18.9）。
  //   旧口径下轨道 solid:true 自己就是支撑，所以从未暴露。
  sand_train_track: 'rail',
  sand_train_track_corner: 'rail',
  // 引线（2026-12-16）：贴顶面零厚度薄片，与轨道**同一支撑规则**（下方实心即可，玻璃算）。
  power_wire: 'rail',
  power_wire_on: 'rail',
  // 贴墙引线（2026-12-17）：竖直贴侧面，墙只要实心（同梯子 `wall` 语义）。
  power_wire_wall: 'wall',
  power_wire_wall_on: 'wall',
});

/** 植物可扎根的地表（草/土族 + 耕地） */
const PLANT_SOIL = new Set([
  'grass', 'dirt', 'snow_grass', 'dark_grass', 'light_grass', 'swamp_grass',
  'native_farmland', 'moss',
]);

/**
 * 这一格的支撑是否满足。
 * @param {import('./world-data.js').WorldData} world
 * @param {*} registry
 * @param {number} x @param {number} y @param {number} z
 * @param {number} id 该格方块 id
 * @param {number} meta 该格 meta（朝向）
 * @returns {boolean} 无规则的方块恒 true
 */
export function supportSatisfied(world, registry, x, y, z, id, meta) {
  const name = registry.nameOf(id);
  const rule = SUPPORT_RULES[name];
  if (!rule) return true;

  if (rule === 'torch') {
    if (meta === 0) {
      // 地上：下方 solid 即可（玻璃算 —— 见文件头「玻璃的两副面孔」）
      if (y - 1 < WORLD_MIN_Y) return false;
      return world.isSolid(x, y - 1, z);
    }
    const d = WALL_DIRS[(meta - 1) & 3];
    return world.isOpaque(x + d[0], y, z + d[1]);
  }
  if (rule === 'wall') {
    const d = WALL_DIRS[meta & 3];
    // 实心即可（2026-11-30 用户裁定）—— 不是 opaque，见文件头「梯子是第三副面孔」。
    return world.isSolid(x + d[0], y, z + d[1]);
  }
  if (y - 1 < WORLD_MIN_Y) return false;
  // 轨道：下方实心即可（玻璃算 —— 同火把地上档口径）。
  // ⚠️ 用 isSolid 而不是 PLANT_SOIL：轨道可铺在任何实心方块顶面（原版同语义）。
  if (rule === 'rail') return world.isSolid(x, y - 1, z);
  const belowName = registry.nameOf(world.getBlockId(x, y - 1, z));
  if (rule === 'crop') return belowName === 'native_farmland';
  if (rule === 'plant') return PLANT_SOIL.has(belowName);
  if (rule === 'mushroom') {
    return world.isSolid(x, y - 1, z) && world.isOpaque(x, y - 1, z);
  }
  return true;
}

/**
 * 附着类方块的**放置期 meta**（由命中面法线定，不看玩家 yaw）。
 *
 * ⚠️ **法线指向玩家，墙在法线的反方向** —— 这是最容易反一步的地方。
 *   例：玩家从 +X 侧看墙，命中法线 = [+1,0,0]，墙在 −X 侧 ⇒ 支撑墙方向 = −X。
 *
 * ⚠️ **与 `supportSatisfied` 共用同一张 WALL_DIRS**（红线 1）：
 *   两处各写一份方向表会漂移出「放下去立即掉」（由自洽性断言钉住）。
 *
 * @param {number} id 待放方块 id
 * @param {*} registry
 * @param {number[]} normal 命中面法线 [nx,ny,nz]
 * @returns {number|null|undefined}
 *   number = 该用的 meta；null = **拒放**（火把倒挂/梯子贴顶底）；
 *   undefined = 非附着方块（调用方走既有 getPlacementOrientation）
 */
export function attachmentMeta(id, registry, normal) {
  const rule = SUPPORT_RULES[registry.nameOf(id)];
  if (rule !== 'torch' && rule !== 'wall') return undefined;
  const [nx, ny, nz] = normal;
  if (ny !== 0) {
    // 顶面：只有火把能立在地上；底面：两者都不能倒挂
    if (rule === 'torch' && ny > 0) return 0;
    return null;
  }
  // 侧面：墙在法线反方向 ⇒ 找 WALL_DIRS 里等于 (−nx, −nz) 的下标
  const wx = -nx, wz = -nz;
  let idx = -1;
  for (let i = 0; i < WALL_DIRS.length; i++) {
    if (WALL_DIRS[i][0] === wx && WALL_DIRS[i][1] === wz) { idx = i; break; }
  }
  if (idx < 0) return null;
  // 火把 meta 从 1 起（0 留给「地上」）；梯子 meta 直接是下标
  return rule === 'torch' ? idx + 1 : idx;
}

/** 6 邻居偏移（支撑只可能来自这 6 个方向之一） */
const NEIGHBOR_DIRS = Object.freeze([
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
]);

/**
 * (x,y,z) 变更后，6 邻居里**失去支撑**的方块。
 *
 * ⚠️ 只查 6 邻居而不是全列扫描：支撑关系是局部的，全列扫描在编辑热路径上
 * 会把 2ms 预算吃光（实测 6 邻居查询 0.316µs/次，全列 32768 格 × 判据 ≈ 数 ms）。
 *
 * @returns {Array<{x:number,y:number,z:number,id:number,meta:number}>}
 */
export function unsupportedNeighbors(world, registry, x, y, z) {
  const out = [];
  for (const [dx, dy, dz] of NEIGHBOR_DIRS) {
    const nx = x + dx, ny = y + dy, nz = z + dz;
    if (ny < WORLD_MIN_Y || ny >= WORLD_MAX_Y) continue;
    const cell = world.readCell(nx, ny, nz);
    if (!cell.column || cell.id === 0) continue;
    if (!SUPPORT_RULES[registry.nameOf(cell.id)]) continue;
    if (!supportSatisfied(world, registry, nx, ny, nz, cell.id, cell.meta)) {
      out.push({ x: nx, y: ny, z: nz, id: cell.id, meta: cell.meta });
    }
  }
  return out;
}