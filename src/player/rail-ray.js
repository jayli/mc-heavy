// src/player/rail-ray.js — 轨道沿视线找「第一个实心方块的**顶面**」，穿透一切非实心方块
//
// 用户 2026-12-04：「和梯子一样，十字准心对准了轨道方块继续放置轨道方块的时候，是穿过这个
// 轨道方块的空白区域一直到命中可放置方块的位置……一直达到十字准心对准的实心方块，在那个
// 实心方块上面放置轨道方块，这个逻辑从梯子中移植到轨道里。」
//
// ## 为什么不能复用主射线的 target
//
// 主射线（`raycast.js` 缺省 `occludes`）判据是「非空气且非水即命中」⇒ **已铺好的轨道**会让它
// 当场返回。`_placeNearest` 于是取 `target.prevPos`，把新轨道放到那格轨道的**上方**（悬空）
// ⇒ 支撑规则随即让它掉落。玩家看到的是「铺长轨时轨道放下去就消失」。
//
// ## 为什么不能复用 attach-ray.js 的 findAttachmentCell
//
// 那条是**梯子**的：落点 meta 由 `attachmentMeta` 算，而后者**拒顶/底面**（梯子只贴侧面）。
// 轨道要的恰好相反 —— **只要顶面**。两套判面语义不能合并成一个函数，
// 但**共用同一条 DDA**（红线 6：不写第二份射线实现）。
//
// ## 为什么不动主射线
//
// 2026-12-04 实测否定过「让主射线穿透轨道」：薄片零厚度，斜掠视线会掠过整条轨道
// ⇒ 命中点从 1.83 格跳到 4.78 格外那格，挖块与放置落点双双跑偏。主射线是挖放方块的权威，
// 只在**轨道放置**这一条分流上穿透。
//
// Worker 同构：无 DOM、无 three（纯函数，Tier 1 单测直接钉）。
import { raycastVoxel } from './raycast.js';
import { PLACE_RAY_MAX_DIST } from './place-ray.js';
import { isTrackBlock } from '../entities/minecarts/minecart-config.js';
import { isPowerWireBlock } from '../voxel/power-network.js';

/**
 * 沿视线找轨道落点：第一个**实心**方块的**顶面**，落在其正上方一格。
 *
 * 判据（缺一不可）：
 *   ① 遮挡判据 = **只看实心**（`solidTable === 1`）⇒ 轨道/藤蔓/花草/梯子/水一律穿透；
 *   ② 命中面是**顶面**（法线 `[0,1,0]`）—— 侧面/底面无处铺轨；
 *   ③ 落点（命中格正上方）**不是相机所在的头格**；
 *   ④ 落点已有**任一种轨道**（直轨/弯轨）⇒ 拒放，不重写；
 *   ⑤ 落点上的草/花/藤蔓**被覆盖**（与梯子、炮塔 v3.13 同口径）。
 *
 * ⚠️ **只认第一个实心面**：它不合法就整次右键作罢，**不继续往远处找**
 *   （与 `findAttachmentCell` 同口径；v2.54 修过的「瞄哪儿不放哪儿」就远缺陷）。
 * ⚠️ **相机就在实心格内 ⇒ 自然无落点**：`hasPrev` 为 false 时不记命中且当场中止遍历。
 * ⚠️ 玻璃/台阶 `solidTable=1` ⇒ 是合法支撑（与梯子同口径，不能用 `solid && opaque`）。
 *
 * @param {import('../voxel/world-data.js').WorldData} world
 * @param {*} registry
 * @param {number[]} origin 视线起点（相机位置；它所在的格是「头格」，永不作落点）
 * @param {number[]} dir 视线方向（**无需归一化**，内部归一化）
 * @param {number} id 待放方块 id（轨道；仅用于类型语义，落点判据用 isTrackBlock 覆盖两个名字）
 * @param {{maxDist?: number}} [opts] 射程，缺省 `PLACE_RAY_MAX_DIST`（15 格）
 * @returns {{hit: boolean, placeCell?: number[], support?: number[], normal?: number[]}}
 *          ⚠️ `hit:false` 时没有其余字段 —— 调用方必须判 `.hit`（与 `raycastVoxel` 同约定）。
 */
export function findRailCell(world, registry, origin, dir, id, opts = {}) {
  const { maxDist = PLACE_RAY_MAX_DIST } = opts;
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(len > 0) || !(maxDist > 0)) return { hit: false };
  const nd = [dir[0] / len, dir[1] / len, dir[2] / len];

  const headX = Math.floor(origin[0]), headY = Math.floor(origin[1]), headZ = Math.floor(origin[2]);
  const solidTable = registry.solidTable;

  /** @type {number[]|null} 沿视线第一个实心格 */
  let hitCell = null;
  /** @type {number[]|null} 进入该格的面法线（指向玩家一侧） */
  let hitNormal = null;
  // 借 DDA 的逐格遍历（`occludes` 传恒假，命中判定由本回调负责 —— 与 attach-ray / place-ray 同手法）。
  // 法线 = **上一格 − 本格**：DDA 每次只跨一条格边界，差恰有一个轴 ±1。
  let prevX = 0, prevY = 0, prevZ = 0, hasPrev = false;
  raycastVoxel(world, origin, nd, maxDist, () => false, (x, y, z) => {
    const solid = solidTable[world.getBlockId(x, y, z)] === 1;
    if (!hasPrev) {
      if (solid) return true;          // 相机在实心格内：无入射面也无合法落点
    } else if (solid) {
      hitCell = [x, y, z];
      hitNormal = [prevX - x, prevY - y, prevZ - z];
      return true;                     // 止于第一个实心格
    }
    prevX = x; prevY = y; prevZ = z; hasPrev = true;
    return false;
  });
  if (hitCell === null) return { hit: false };
  // ② 只认顶面：法线必须是 [0,1,0]（侧面/底面无处铺轨）
  if (hitNormal[0] !== 0 || hitNormal[1] !== 1 || hitNormal[2] !== 0) return { hit: false };
  const px = hitCell[0], py = hitCell[1] + 1, pz = hitCell[2];
  // ③ 落点是头格 ⇒ 拒放
  if (px === headX && py === headY && pz === headZ) return { hit: false };
  // ④ 已有任一种轨道或引线 ⇒ 拒放（不重写；弯轨也算 —— 自动连接会在两名之间切换）
  // 引线（2026-12-16）与轨道都是顶面零厚度薄片，两种不能叠在同一格（互斥）。
  const occupant = world.getBlockId(px, py, pz);
  if (isTrackBlock(occupant, registry) || isPowerWireBlock(occupant, registry)) return { hit: false };
  // ⑤ 其余非实心占位物（草/花/藤蔓）由 _placeSingle → editor 覆盖，与梯子同口径。
  return { hit: true, placeCell: [px, py, pz], support: hitCell, normal: hitNormal };
}