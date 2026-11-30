// src/player/attach-ray.js — 附着类方块（梯子）沿视线找「第一个实心方块的侧面」
//
// 用户 2026-11-30：「放置 native_ladder 梯子的时候……这里的方块要求是实心方块，非实心方块
// （比如干草、藤蔓等）的表面是不应该附着梯子的，梯子方块本身也是非实心方块，所以，十字准心
// 方向放置梯子方块的时候，要计算射线击中的第一个（可放置距离范围内）实心方块的面，如果这个面
// 已经有了梯子，则就不要放置梯子了。」
//
// ## 为什么不能复用主射线的 target
//
// 主射线（`raycast.js` 缺省 `occludes`）的命中判据是「非空气且非水即命中」—— 藤蔓、花草、
// 火把、**另一架梯子**都会让它当场返回。`_placeNearest` 于是取 `target.prevPos`，把梯子放到
// 那个非实心方块**再往前一格**。真实页面实测（seed 12345，墙在玩家东侧 5 格）：
//   · stone(x+5) + vine(x+4)   → 梯子落在 x+3（离墙两格，悬空）
//   · stone(x+5) + ladder(x+4) → 又叠一架在 x+3（用户说的「已有梯子还放」）
//   · 只有 vine 没有墙          → 梯子落在 x+3，四周全空
// 三种情形 `supportSatisfied` 都是 false，但放置路径从不问它 ⇒ 悬着也不掉。
//
// ## 为什么不能复用 `place-ray.js` 的 scanPlaceCells
//
// 那套判据找的是「**自己非实心**、旁边有实心邻居」的格（贴面兜底，服务普通方块的打空路径），
// 且碰到第一个实心格就**中止**。附着类要的恰好相反：**穿过**所有非实心方块，找到第一个
// 实心方块的**侧面**，落在它外侧那一格。两套语义不能合并成一个函数 —— 但**共用同一条 DDA**
// （红线 6：不写第二份射线实现）。
//
// Worker 同构：无 DOM、无 three（判据是纯函数，Tier 1 单测直接钉）。
import { raycastVoxel } from './raycast.js';
import { PLACE_RAY_MAX_DIST } from './place-ray.js';
import { attachmentMeta } from '../voxel/block-support.js';

/**
 * 沿视线找附着类方块的落点：第一个**实心**方块的**侧面**，落在其外侧一格。
 *
 * 判据（缺一不可）：
 *   ① 命中格 `solidTable === 1`（玻璃/台阶/薄雪层都算；藤蔓/花草/梯子自己不算）；
 *   ② 命中面是**侧面**（顶/底面无处可贴 —— 由 `attachmentMeta` 判，不写第二道）；
 *   ③ 落点（命中面前一格）**不是相机所在的头格**，也不是另一架梯子；
 *   ④ 落点上的草/花/藤蔓**被覆盖**（与炮塔 v3.13 同口径）。
 *
 * ⚠️ **不再调 `supportSatisfied` 复核**：墙就是① 那个实心命中格，而 `meta` 由同一法线
 *   经 `attachmentMeta` 算出 ⇒ 复核恒真。实测：注掉那行 67 例全绿，已删。
 *   两侧判据的**一致性**改由 `test-ladder-place.js` 的成对用例钉（同一批材质分别问
 *   `findAttachmentCell` 与 `supportSatisfied`）—— 那才是漂移的真判据。
 *
 * ⚠️ **「这个面已经有梯子」是显式一条**（③）：梯子自身非实心，会被下面的「覆盖花草」
 *   分支当成可覆盖物 ⇒ 不先拦就静默重写一遍（meta 不同时 editor 不判 no-change）。
 * ⚠️ **落点被别的非实心方块（草/花/藤蔓）占着 ⇒ 覆盖它**（与炮塔 v3.13 同口径）：
 *   用户要的是「贴到墙上」，那一株草不应把梯子顶到空中。
 * ⚠️ **只认第一个实心面**（用户原话「第一个实心方块的面」）：它不合法就整次右键作罢，
 *   **不继续往远处找** —— 否则又会变成「瞄哪儿不放哪儿」（v2.54 修过的就远缺陷）。
 *
 * @param {import('../voxel/world-data.js').WorldData} world
 * @param {*} registry
 * @param {number[]} origin 视线起点（相机位置；它所在的格是「头格」，永不作落点）
 * @param {number[]} dir 视线方向（**无需归一化**，内部归一化）
 * @param {number} id 待放方块 id（梯子）
 * @param {{maxDist?: number}} [opts] 射程，缺省 `PLACE_RAY_MAX_DIST`（15 格）
 * @returns {{hit: boolean, placeCell?: number[], wall?: number[], normal?: number[], meta?: number}}
 *          ⚠️ `hit:false` 时没有其余字段 —— 调用方必须判 `.hit`（与 `raycastVoxel` 同约定）。
 */
export function findAttachmentCell(world, registry, origin, dir, id, opts = {}) {
  const { maxDist = PLACE_RAY_MAX_DIST } = opts;
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(len > 0) || !(maxDist > 0)) return { hit: false };
  const nd = [dir[0] / len, dir[1] / len, dir[2] / len];

  const headX = Math.floor(origin[0]), headY = Math.floor(origin[1]), headZ = Math.floor(origin[2]);
  const solidTable = registry.solidTable;
  // 遮挡判据 = **只看实心**：非实心方块（藤蔓/花草/梯子/火把/水）一律穿透。
  // ⚠️ 不能用 `isProjectileOccluding`（solid && opaque）—— 那会把实心玻璃与台阶穿过去，
  //   而它们正是用户说的「实心方块」，梯子该贴得上去。
  const occludes = (bid) => solidTable[bid] === 1;

  /** @type {number[]|null} 沿视线第一个实心格 */
  let hitCell = null;
  /** @type {number[]|null} 进入该格的面法线（指向玩家一侧） */
  let hitNormal = null;
  // 借 DDA 的逐格遍历（`occludes` 传恒假，命中判定由本回调负责 —— 与 place-ray 同手法）。
  // 法线 = **上一格 − 本格**：DDA 每次只跨一条格边界，差恰有一个轴 ±1。
  // ⚠️ **相机就在实心格内（起点格即实心）⇒ 自然无落点**：`hasPrev` 为 false 时不记命中，
  //   且遍历当场止于那一格 ⇒ `hitCell` 恒 null。实测：再加一个 `startInSolid` 守卫是冗余
  //   （注掉后 67 例全绿），已删 —— 不留无判据保护的重复分支。
  let prevX = 0, prevY = 0, prevZ = 0, hasPrev = false;
  raycastVoxel(world, origin, nd, maxDist, () => false, (x, y, z) => {
    const solid = occludes(world.getBlockId(x, y, z));
    // 相机就在实心格内：没有入射面，也没有合法落点 ⇒ 当场作废
    if (!hasPrev) {
      if (solid) return true;
    } else if (solid) {
      hitCell = [x, y, z];
      hitNormal = [prevX - x, prevY - y, prevZ - z];
      return true;                       // 止于第一个实心格
    }
    prevX = x; prevY = y; prevZ = z; hasPrev = true;
    return false;
  });
  if (hitCell === null) return { hit: false };
  const [nx, ny, nz] = hitNormal;
  const px = hitCell[0] + nx, py = hitCell[1] + ny, pz = hitCell[2] + nz;
  if (px === headX && py === headY && pz === headZ) return { hit: false };   // 落点是头格
  // 落点被非实心方块（草/花/藤蔓）占着 ⇒ 允许覆盖（与炮塔 v3.13 同口径）。
  // ⚠️ **同种梯子必须先拦**：它也是非实心，不先拦就会被当成「草」覆写一遍（meta 不同时
  //   editor 不判 no-change ⇒ 真的重写，用户要的「已有梯子就不放」静默失效）。
  // ⚠️ 不再写「实心占格拒放」分支：落点是沿视线**第一个实心格之前**那一格，
  //   它按构造不可能实心（相机在实心格内时遍历当场中止，压根没有落点）。
  //   实测：注掉那道守卫 65 例全绿 ⇒ 它是不可达分支，已删。
  const occupant = world.getBlockId(px, py, pz);
  if (occupant === id) return { hit: false };
  const meta = attachmentMeta(id, registry, hitNormal);
  // 顶/底面与「非附着方块」全由它判（红线 1）—— 实测再写一道 `ny !== 0` 守卫是**冗余**：
  // 注掉那道守卫后 65 例全绿（`attachmentMeta` 已经拒了顶/底面）。不留无判据保护的重复分支。
  if (meta === null || meta === undefined) return { hit: false };
  return { hit: true, placeCell: [px, py, pz], wall: hitCell, normal: hitNormal, meta };
}