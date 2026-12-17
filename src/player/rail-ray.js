// src/player/rail-ray.js — 轨道/引线沿视线找「第一个实心方块的命中面」，按命中面落格
//
// 用户 2026-12-04：「和梯子一样，十字准心对准了轨道方块继续放置轨道方块的时候，是穿过这个
// 轨道方块的空白区域一直到命中可放置方块的位置……一直达到十字准心对准的实心方块，在那个
// 实心方块上面放置轨道方块，这个逻辑从梯子中移植到轨道里。」
// 用户 2026-12-17：「导电线还是不能放置到方块的侧面」→ 按原版「跟面走」：命中哪个面，
// 就把薄片放到那一面外侧的格子（`clickedPos.relative(face)`），只要落点下方有实心支撑即可
// （原版放置红石粉就是这个语义：不要求正对顶面，侧击墙脚也能落到地面那一格）。
//
// ## 为什么不能复用主射线的 target
//
// 主射线（`raycast.js` 缺省 `occludes`）判据是「非空气且非水即命中」⇒ **已铺好的轨道**会让它
// 当场返回。`_placeNearest` 于是取 `target.prevPos`，把新轨道放到那格轨道的**上方**（悬空）
// ⇒ 支撑规则随即让它掉落。玩家看到的是「铺长轨时轨道放下去就消失」。
//
// ## 为什么不能复用 attach-ray.js 的 findAttachmentCell
//
// 那条是**梯子**的：落点 meta 由 `attachmentMeta` 算，而后者**拒顶/底面**（梯子只贴侧面），
// 且它只认实心面、落点放在面的**外侧**（有入射面）。轨道/引线的判面语义不同（命中面外侧格
// 要有支撑），**共用同一条 DDA**（红线 6：不写第二份射线实现）。
//
// ## 为什么不动主射线
//
// 2026-12-04 实测否定过「让主射线穿透轨道」：薄片零厚度，斜掠视线会掠过整条轨道
// ⇒ 命中点从 1.83 格跳到 4.78 格外那格，挖块与放置落点双双跑偏。主射线是挖放方块的权威，
// 只在**轨道/引线放置**这一条分流上穿透。
//
// Worker 同构：无 DOM、无 three（纯函数，Tier 1 单测直接钉）。
import { raycastVoxel } from './raycast.js';
import { PLACE_RAY_MAX_DIST } from './place-ray.js';
import { isTrackBlock } from '../entities/minecarts/minecart-config.js';
import { isPowerWireBlock, POWER_WIRE_WALL_NAMES } from '../voxel/power-network.js';

/** 命中面法线 → 该面外侧的格偏移（法线指向玩家侧；落点 = 命中格 + 法线） */
const NORMAL_DELTA = {
  '1,0,0': [1, 0, 0], '-1,0,0': [-1, 0, 0],
  '0,1,0': [0, 1, 0], '0,-1,0': [0, -1, 0],
  '0,0,1': [0, 0, 1], '0,0,-1': [0, 0, -1],
};

/**
 * 沿视线找轨道/引线落点：第一个**实心**方块的**命中面**外侧格，落点下方必须有实心支撑。
 *
 * 判据（缺一不可）：
 *   ① 遮挡判据 = **只看实心**（`solidTable === 1`）⇒ 轨道/引线/藤蔓/花草/梯子/水一律穿透；
 *   · 水平引线瞄准侧面 ⇒ 改为贴墙引线（`wall: true` + `wallId`，2026-12-17）——落点是命中面外侧格，
 *     由 `attachmentMeta`（SUPPORT_RULES 'wall'）从同一法线算墙方向 meta。
 *   · 轨道 / 水平引线瞄准顶面 ⇒ 落点 = 命中格 + 法线，落点下方必须实心支撑。
 *   ③ 落点下方 (x, y-1, z) 必须是实心（`solidTable === 1`）—— 支撑规则（rail）要求；
 *      ⇒ 点侧面但墙脚旁没有地面（悬空）/ 落点下方不是实心 ⇒ 拒放（与原版一致：尘只铺在
 *      有实心支撑的顶面）；
 *   ④ 落点是相机所在的头格 ⇒ 拒放；
 *   ⑤ 落点已有**任一种轨道或引线** ⇒ 拒放，不重写；
 *   ⑥ 落点上的草/花/藤蔓**被覆盖**（由 `_placeSingle` → editor 覆盖，与梯子同口径）。
 *
 * ⚠️ **只认第一个实心格**：它不合法就整次右键作罢，**不继续往远处找**
 *   （与 `findAttachmentCell` 同口径；v2.54 修过的「瞄哪儿不放哪儿」就远缺陷）。
 * ⚠️ **相机就在实心格内 ⇒ 自然无落点**：`hasPrev` 为 false 时不记命中且当场中止遍历。
 * ⚠️ 玻璃/台阶 `solidTable=1` ⇒ 是合法支撑（与梯子同口径，不能用 `solid && opaque`）。
 *
 * @param {import('../voxel/world-data.js').WorldData} world
 * @param {*} registry
 * @param {number[]} origin 视线起点（相机位置；它所在的格是「头格」，永不作落点）
 * @param {number[]} dir 视线方向（**无需归一化**，内部归一化）
 * @param {number} id 待放方块 id（轨道/引线；仅用于类型语义）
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
  // 借 DDA 的逐格遍历（`occludes` 传假，命中判定由本回调负责 —— 与 attach-ray / place-ray 同手法）。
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
  // ② 落点 = 命中格 + 命中面法线（命中面外侧那一格）
  const delta = NORMAL_DELTA[hitNormal.join(',')];
  if (!delta) return { hit: false };
  const px = hitCell[0] + delta[0], py = hitCell[1] + delta[1], pz = hitCell[2] + delta[2];
  // ④ 落点是头格 ⇒ 拒放（所有分支共用）
  if (px === headX && py === headY && pz === headZ) return { hit: false };
  // ②b 引线 + 命中侧面 ⇒ 改为放置贴墙引线（2026-12-17，用户「顶面放顶面、侧面放侧面」）
  //     贴墙引线在落点格里、往墙（命中格）方向贴；墙就是命中格本身，不需再判下方支撑；
  //     墙方向 meta 由 `attachmentMeta`（SUPPORT_RULES 'wall'）从同一法线算出。
  //     ⚠️ 用 `isPowerWireBlock`（含 wall 形态）而不是 `isFlatPowerWireBlock`：
  //        入口归一后任何引线 id 都走同一条「按命中面定形态」的规则。
  if (isPowerWireBlock(id, registry) && hitNormal[1] === 0) {
    const occupant0 = world.getBlockId(px, py, pz);
    if (isTrackBlock(occupant0, registry) || isPowerWireBlock(occupant0, registry)) return { hit: false };
    return { hit: true, placeCell: [px, py, pz], support: [hitCell[0], hitCell[1], hitCell[2]],
      normal: hitNormal, wall: true, wallId: registry.idOf(POWER_WIRE_WALL_NAMES.off) };
  }
  // ③ 落点下方必须是实心（轨道/引线支撑规则）
  if (solidTable[world.getBlockId(px, py - 1, pz)] !== 1) return { hit: false };
  // ⑤ 已有任一种轨道或引线 ⇒ 拒放（不重写；弯轨也算 —— 自动连接会在两名之间切换）
  // 引线（2026-12-16）与轨道都是顶面零厚度薄片，两种不能叠在同一格（互斥）。
  const occupant = world.getBlockId(px, py, pz);
  if (isTrackBlock(occupant, registry) || isPowerWireBlock(occupant, registry)) return { hit: false };
  // ⑥ 其余非实心占位物（草/花/藤蔓）由 _placeSingle → editor 覆盖，与梯子同口径。
  return { hit: true, placeCell: [px, py, pz], support: [px, py - 1, pz], normal: hitNormal };
}