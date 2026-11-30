// src/render/rain-shelter.js — 雨的**遮挡与高度规则**（three-free，可 Tier 1 单测）
//
// 用户 2026-11-22 裁定（本轮唯一新增约束）：
//   「如果是室内场景，这个雨的特效就不要生效了，雨要被房屋的屋顶拦住，
//     但不要被树叶、云彩、空岛所拦住，雨特效生效的高度不应该高于云朵。」
//
// ## 三条规则的实现口径
//
// ① **屋顶拦雨**：从雨幕上界往下扫，遇到「挡雨方块」就停在它的顶面。
//    挡雨判据 = `solid ∧ 非镂空遮挡体 ∧ 非云`。
//    房屋屋顶（石砖/木板/**台阶**/玻璃）全部命中；玻璃也算屋顶（室内不该下雨）。
//    ⚠️ **镂空遮挡体 = `hollowOccluderTable`（cutout ∧ opaque），不是整个 cutout 通道**：
//    台阶/栏杆/柱子虽在 cutout 通道（几何非整格）但是实心建材，必须挡雨。
//    旧口径读 `cullTable !== 1` 漏判了 21 个建材（含全部台阶）⇒ 木台阶棚子完全不挡雨。
// ② **树叶/云/空岛不拦**：
//    · 树叶族 = `hollowOccluderTable === 1`（镂空遮挡体：cutout ∧ opaque）⇒ 排除；
//    · 云 = `cloud`（有 `supportsPlayer:true` 且 `shadowCast:false` 的实心块）⇒ 排除；
//    · 空岛 = 岛体本身是石头/泥土（会挡雨），但**岛在云上**（底 Y ∈ [40,70]）
//      ⇒ 被规则③的高度上界整体排除，不需要单独识别岛体方块。
// ③ **高度上界 = 最低云层之下**：雨幕上界钳到 `CLOUD_CLUSTER_Y - 1`（= 34）。
//    云簇在 Y=35、单云层在 Y=55 ⇒ 雨永远在云之下，云与空岛都不参与遮挡扫描。
//
// ⚠️⚠️ **为什么不能直接用 `world.isSolid`**（既有 `rain.js` 的做法）：
// 那会把**树叶与云**都当成屋顶。v1.96 起 `cloud.solid = true`（云不可穿越），
// 而树叶族也是 `solid:true` ⇒ 既有雨效在树下/云上会停住。用户明确要求这三种不拦。
//
// ⚠️ **判据走 registry 的表而不是名字白名单**（红线 1）：新增方块只要按既有口径声明
// （屋顶类 = 实心且非镂空遮挡体；树叶类 = cutout ∧ opaque）就自动纳入，不需要改本文件。
// 唯一的例外是 `cloud` —— 它按声明是 opaque 实心，必须显式排除（它是「云」不是「屋顶」）。
//
// 本文件不 import three（Node 单测直接构造 registry + 假 world 即可断言）。
import { WORLD_MIN_Y } from '../voxel/constants.js';
import { CLOUD_CLUSTER_Y } from '../gen/structures/sky-structures.js';
import { WET_CLASS } from '../voxel/wet-material-data.js';
import { waterSurfaceYAt } from './water-surface.js';

/**
 * 雨幕的**绝对高度上界**（世界 y，开区间上界）。
 *
 * = 最低云层（云簇 Y=35）之下一格 ⇒ **34**。
 * ⚠️ 派生自 `CLOUD_CLUSTER_Y`（唯一权威在 gen/structures/sky-structures.js）——
 * 写死 34 会在云层高度改动时静默漂移（雨跑到云上面去）。
 */
export const RAIN_CEILING_Y = CLOUD_CLUSTER_Y - 1;

/**
 * 该方块是否**挡雨**（屋顶语义）。
 *
 * 判据三条（全部读 registry 的表，不写名字白名单）：
 *   ① `solidTable[id] === 1`（实心）；
 *   ② `hollowOccluderTable[id] !== 1`（**非镂空遮挡体**）⇒ 排除 13 个树叶族；
 *   ③ `id !== cloudId`（云不挡雨，尽管它 solid=true）。
 *
 * ⚠️ **transparent 通道算挡雨**：玻璃屋顶下的室内不该下雨（用户「室内不生效」）。
 * ⚠️ **水不挡雨**：`water.solid = false` ⇒ 第一条就排除（雨落进水里是对的）。
 * ⚠️ **cutout 通道里的实心建材也算挡雨**：台阶/半砖/栏杆/柱子/箱子虽在 cutout
 * （几何非整格需要镂空渲染）但它们是建材。旧口径读 `cullTable !== 1` 把它们全漏了。
 *
 * @param {number} id
 * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} registry
 * @returns {boolean}
 */
export function blocksRain(id, registry) {
  if (!Number.isInteger(id) || id <= 0) return false;
  if (registry.solidTable[id] !== 1) return false;
  // 镂空遮挡体（cutout ∧ opaque）= 13 个树叶族 ⇒ 不挡；
  // 台阶/栏杆/柱子虽在 cutout 通道但非 opaque ⇒ 不在该表里 ⇒ 仍挡雨。
  if (registry.hollowOccluderTable[id] === 1) return false;
  if (id === registry.idOf('cloud')) return false;      // 云：显式排除
  return true;
}

/**
 * 从 `fromY` 往下找**挡雨面**的顶面 y（雨滴/水花的落点）。
 *
 * ⚠️ **扫描上界钳到 `RAIN_CEILING_Y`**：云与空岛都在它之上 ⇒ 整体不参与。
 * ⚠️ **下界钳到 `WORLD_MIN_Y`**：`WorldData.getBlockId` 对 y < MIN_Y 返回 bedrock
 * （防穿底）⇒ 未加载列全 air 时扫描会一直命中世界底 ⇒ 雨停在 −32（本仓已记的教训）。
 * ⚠️ **x/z 必须取整**：`getBlockId` 用 `blockIndex(x - cx*16, …)`，小数坐标会算出
 * 小数数组下标 ⇒ undefined ⇒ 全读成 air（玩家坐标恒带 .5）。
 *
 * @param {{getBlockId:(x:number,y:number,z:number)=>number}} world
 * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} registry
 * @param {number} x @param {number} z
 * @param {number} fromY 扫描起点（会被钳到雨幕上界）
 * @param {number} [searchDepth=48] 最多往下扫几格
 * @returns {number|null} 挡雨面顶面 y；扫不到返回 null（调用方回落到默认循环底）
 */
export function rainShelterY(world, registry, x, z, fromY, searchDepth = 48) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const start = Math.min(Math.floor(fromY), RAIN_CEILING_Y);
  const end = Math.max(WORLD_MIN_Y, start - searchDepth);
  for (let y = start; y >= end; y--) {
    if (blocksRain(world.getBlockId(ix, y, iz), registry)) return y + 1;
  }
  return null;
}

/**
 * 该点是否**在室内**（头顶有挡雨面）—— 雨丝/水花/湿地面的门控判据。
 *
 * ⚠️ **判据是「头顶有屋顶」而不是「四周有墙」**：用户要的是「雨被屋顶拦住」，
 * 一个只有顶棚没有墙的凉亭同样不该下雨。反之，四面墙但没顶（天井）应该下雨。
 * ⚠️ **从玩家头顶往上扫**（不是往下）：室内判据问的是「我上方有没有盖」。
 *
 * @param {{getBlockId:Function}} world
 * @param {object} registry
 * @param {number} x @param {number} y @param {number} z 玩家眼睛/脚底位置
 * @param {number} [headroom=24] 往上最多扫几格（够覆盖任何建筑层高）
 * @returns {boolean}
 */
export function isUnderRoof(world, registry, x, y, z, headroom = 24) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const start = Math.floor(y) + 1;
  const end = Math.min(Math.floor(y) + headroom, RAIN_CEILING_Y);
  for (let yy = start; yy <= end; yy++) {
    if (blocksRain(world.getBlockId(ix, yy, iz), registry)) return true;
  }
  return false;
}

/**
 * 雨滴的出生高度（钳在雨幕上界之下）。
 *
 * 上游 `Rain` 的雨丝在一个绕相机的盒子里循环（`uBox`），盒顶可能高于云层。
 * 本仓把**整个盒子**钳到 `RAIN_CEILING_Y` 之下：盒心 y = min(玩家 y, 上界 − 半高)。
 *
 * @param {number} playerY
 * @param {number} boxHeight 雨幕盒的竖直边长（格）
 * @returns {number} 盒心 y
 */
export function rainBoxCenterY(playerY, boxHeight) {
  const half = boxHeight / 2;
  return Math.min(playerY, RAIN_CEILING_Y - half);
}

/**
 * 雨滴 / 水花的**截停面**（v3.30g，用户裁定「雨滴与水珠不要在水面以下出现」）。
 *
 * = `max(挡雨面, 水面)` —— 两个语义不同的表面取更高的那个：
 *   · **挡雨面**（`rainShelterY`）= 屋顶/地面顶面（实心 ∧ 非 cutout ∧ 非云）；
 *   · **水面**（`waterSurfaceYAt`）= 最上层暴露水体的顶面。
 *
 * ⚠️⚠️ **不能把水写进 `blocksRain`**（那样就变成「水挡雨」）：
 * `blocksRain` 同时被**室内判据** `isUnderRoof` 消费 —— 把水算成屋顶会让
 * 「站在浅水里」被当成室内 ⇒ 整片雨停掉（用户只要水下个体不画，不要整池停）。
 * 故截停面单独收口在本函数，`blocksRain` 的「水不挡雨」语义一字不动。
 *
 * ⚠️ 两者都扫不到 ⇒ null（调用方跳过，不回落）。
 *
 * @param {{getBlockId:Function}} world
 * @param {object} registry
 * @param {number} x @param {number} z
 * @param {number} fromY 扫描起点
 * @param {number} [searchDepth=48]
 * @returns {number|null} 截停面世界 y
 */
export function rainStopY(world, registry, x, z, fromY, searchDepth = 48) {
  const shelter = rainShelterY(world, registry, x, z, fromY, searchDepth);
  /**
   * ⚠️⚠️ **水面扫描必须与 `rainShelterY` 同口径：起点钳到雨幕上界、深度同值**
   * （本轮浏览器实测拓到的真缺陷）：
   * `rainShelterY` 内部 `start = min(floor(fromY), RAIN_CEILING_Y)`，而旧写法把
   * **未钳的 fromY** 传给水面扫描 ⇒ 玩家飞高时两者窗口不同：
   * 实测玩家 y=40（fromY 41.6）时水面扫描从 41 往下 24 格只到 17，
   * **永远到不了 −2 的水体** ⇒ water=null ⇒ 截停面退回湖底（静默失效）。
   * ⇒ 两边都从 `min(fromY, RAIN_CEILING_Y)` 起、扫同样的 searchDepth。
   */
  const start = Math.min(Math.floor(fromY), RAIN_CEILING_Y);
  const water = waterSurfaceYAt(world, registry, x, z, start, searchDepth);
  if (shelter === null) return water;
  if (water === null) return shelter;
  return Math.max(shelter, water);
}

/**
 * 该格**此刻是否是一块被雨淋着的湿地**（v3.38，用户 2026-11-24：「开启雨天光影的时候，
 * 当玩家进入被雨淋的湿地的时候，跑动时的脚步声音用 running_wet.wav」）。
 *
 * 两个条件同时成立才算：
 *   ① **头顶无挡雨面** —— 直接复用 `isUnderRoof`（屋顶/玻璃/台阶挡，树叶/云/空岛不挡），
 *      所以屋里、棚下、洞穴里是干的，树下仍是湿的（与雨效、雨声同一判据）；
 *   ② **该方块会变湿** —— `registry.wetClassTable[id] !== WET_CLASS.NONE`，
 *      即湿地面着色器用的**同一张材质分类表**（`voxel/wet-material-data.js`）。
 *      ⇒ 云、装置占位块、自发光体（glowstone/lava）上不会响踩水声，
 *      与「看不出湿的地面」对齐（红线 1：听感与画面共用一份权威，不再立第二张名单）。
 *
 * ⚠️ **空气 / 水 / 未加载格一律 false**：`wetClassTable[0] === NONE` 已覆盖空气；
 *    水另行由玩家物理判（`physics.inWater` 优先于本函数，见 `player/footstep-surface.js`）。
 * ⚠️ **y 传「玩家脚底所在的那一格」**（站立格），不是脚下支撑块的格 ——
 *    本函数自己往下找一格支撑块：玩家站在 y=21.0 时脚底格 = 21，支撑块在 20。
 *
 * @param {{getBlockId:Function}} world
 * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} registry
 * @param {number} x @param {number} y @param {number} z 玩家脚底（物理 pos 口径）
 * @returns {boolean}
 */
export function rainWetGround(world, registry, x, y, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  /**
   * 支撑块：**脚底所在格 ∪ 下一格**两点取样（2026-11-30 亚体素碰撞）。
   *
   * ⚠️ 不能写 `floor(y - 1e-4) - 1`：玩家站稳时 `pos.y` 恰等于支撑块顶面（y=21 对 block y=20），
   * 那式会得到 19（空气）⇒ 所有露天草地都被判干（实测：9 例中 4 例当场红）。
   *
   * ☠️ **为何从单点改成两点**（本轮实测，30 组中 6 组翻转）：
   *   亚体素碰撞后玩家站在半砖/薄雪层上时 `pos.y = blockY + 0.5 / + 0.125`，
   *   `floor(y) - 1` 指向支撑块的**下一格**（而不是支撑块本身）。
   *   实测：基底 glowstone / cloud / glass_block（wetClass=NONE）上放半砖时，
   *   旧口径 true（读到半砖）、新口径 false（读到基底）⇒ 雨天脚步声选错路。
   *   两点取样对「顶面共面」（y=21.0）与「格内任意高度」（y=21.42）两种口径都对。
   *
   * ⚠️ **取「会湿的那一个」而不是「优先脚底格」**：脚底格是半砖/薄雪层时它本身就是
   *   支撑面（玩家就踩在它上）；脚底格是空气时（站在整格顶面）才看下一格。
   * ⚠️ **不改 `blocksRain` / `isUnderRoof`**：它们服务雨幕与室内判据，语义不同。
   */
  const fy = Math.floor(y);
  const here = world.getBlockId(ix, fy, iz);
  const below = world.getBlockId(ix, fy - 1, iz);
  const wetHere = Number.isInteger(here) && here > 0 && registry.wetClassTable[here] !== WET_CLASS.NONE;
  const wetBelow = Number.isInteger(below) && below > 0 && registry.wetClassTable[below] !== WET_CLASS.NONE;
  if (!wetHere && !wetBelow) return false;
  return !isUnderRoof(world, registry, x, y, z);
}