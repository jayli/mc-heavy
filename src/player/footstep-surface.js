// src/player/footstep-surface.js — 跑动脚步声「按地表选哪一路音」的唯一权威（v3.38；v3.103 加硬质档）
//
// 用户 2026-11-24：**开启雨天光影**时，玩家进入**被雨淋的湿地**跑动要用 `running_wet.wav`；
// 回到非淋雨区就回 `running_land.mp3`；**未开启雨天光影**时始终 `running_land.mp3`。
//
// 用户 2026-12-21：新增一种**硬质地表**（木头、石头这类较硬的方块）的跑动音效
// `running-on-hard-block.mp3` —— 材质不同，音效不应与草地、沙漠等软材质混用。
//
// ## 为什么单独一个模块（而不是在 `player.js` 里写 if/else）
//
// `player.js` 依赖 three + DOM，无法在 Node 单测里驱动；本模块是纯函数 + 冻结常量，
// 交 `test-footstep-surface.js` 钉住四档优先级与四卷音量（与 `view-bob.js` / `step-lift.js`
// 同一手法）。判据本体（头顶有没有屋顶、方块会不会湿）在 `render/rain-shelter.js`，
// 硬/软材质的分类本体在 `voxel/wet-material-data.js` —— 这里只做**优先级**与脚下取样，
// 不重写任何一条判据（红线 1）。
//
// ## 四档优先级
//
//   ① **入水**（`physics.inWater`，身体格是水）→ `water`：沿用 v3.37 的 `running_wet` 0.25。
//      ⚠️ 它**优先于**雨天湿地：湖面淋着雨，但玩家已经在水里，那一路更响更贴切。
//   ② **雨天湿地**（雨天档开着 ∧ 脚下会湿 ∧ 头顶无屋顶）→ `wet`：`running_wet` **0.2**。
//      ⚠️ 它**优先于硬质档**：雨天档开着时踩在被雨淋湿的石头/木板上，用户 2026-11-24 的
//      裁定是「进入被雨淋的湿地就用 running_wet」，那条需求一字未改。
//   ③ **硬质地表**（脚下是硬质材质类，见 `HARD_FOOTSTEP_CLASSES`）→ `hard`：
//      `running-on-hard-block` **0.36**（响度对齐推导见 `FOOTSTEP_LOOPS` 注释）。
//   ④ 其余（SOIL / FABRIC / PLANT / NONE 等软质）→ `land`：`running_land` 0.2。
//
// ## 为什么湿地取 0.2 而不是与入水一样的 0.25（用户 2026-11-24 裁定）
//
// `running_wet.wav` 是全片 RMS 对齐 `running_land` 烘焙的（见 `footstep-water-recipe.js`）
// ⇒ 与陆地同档时**过界只换音色、不跳音量**。取 0.25 会在进出屋檐的瞬间多出约 2 dB 的
// 音量台阶，听感是「突然变响」而不是「踩到水」。
//
// ## 硬质判据为什么复用湿表面材质分类表（v3.103）
//
// `voxel/wet-material-data.js` 的 `WET_CLASS` 本来就是**按表面物理（致密度/吸水性）**
// 给每个渲染通道方块分的类（见该文件头）—— 硬/软正落在同一张表的同一条轴上：
//   · 硬质 = POLISHED（抛光石/石英/黑曜石）· STONE（原石/圆石/砖/矿石/陶土/沙岩）·
//          WOOD（原木/木板/门/栅栏/箱子）· METAL（金属块/栏杆/链）· ICE；
//   · 软质 = SOIL（草/土/沙/雪/黏土/mossy_stone）· FABRIC（羊毛/地毯/干草）· PLANT（叶/花/草）；
//     ⚠️ `HARD_FOOTSTEP_EXCEPTIONS` 里的方块用户 2026-12-21 裁定**跑步声音按硬石块播**
//     （`mossy_stone_bricks` / `light_gray_cloth` / `clay`）—— 只改脚步声，
//     不改 `wet-material-data.js` ⇒ 雨天湿表面外观保持原样。
//   · NONE（云/玻璃/发光体/装置占位/轨道/引线）是混合桶、没有材质归属 ⇒ **保底算软质**，
//     保持这些方块既有的 `running_land` 行为（用户要的是「木头和石头这类方块」）。
// 另写一份「哪些方块硬」的名字名单就是红线 1 禁止的第二份权威（新增方块时必然漂移）；
// 上面那三个只是用户点名的**声音特例**（不改材质表），不是第二份判据。
//
// ⚠️ 本文件不 import three、不碰 DOM（Node 单测直接 import）。

import { WET_CLASS } from '../voxel/wet-material-data.js';

/** 脚步声地表（`footstepSurfaceOf` 的返回值域）。 */
export const FOOTSTEP_SURFACE = Object.freeze({
  /** 入水（身体格是水） */
  WATER: 'water',
  /** 雨天被雨淋着的湿地 */
  WET: 'wet',
  /** 硬质地表（石头/木头/金属/冰等致密材质） */
  HARD: 'hard',
  /** 其余软质地表（草地/沙漠/雪/布/植被等） */
  LAND: 'land',
});

/**
 * 硬质地表对应的湿表面材质类（`voxel/wet-material-data.js` 的 `WET_CLASS` 值）。
 * ⚠️ 只收「表面致密」的类，判据本体在 `wet-material-data.js` 那张表（红线 1）；
 * 这里只是把同一张表按硬/软二值化，给脚步调用方一个常数集合。
 */
export const HARD_FOOTSTEP_CLASSES = Object.freeze([
  WET_CLASS.POLISHED,
  WET_CLASS.STONE,
  WET_CLASS.WOOD,
  WET_CLASS.METAL,
  WET_CLASS.ICE,
]);

/**
 * **脚步声专用硬质特例**（用户 2026-12-21）：湿表面材质分类表把它们归为软质
 * （`mossy_stone_bricks` / `clay` 是 SOIL，`light_gray_cloth` 是 FABRIC），但用户要求
 * 跑动时按硬石块播 `running-on-hard-block`。
 * ⚠️ **只影响脚步声**：`wet-material-data.js` 一个字不动 ⇒ 雨天湿表面外观不变。
 * ⚠️ 为什么不改材质表：材质表是渲染湿表面的权威，改它会把雨天观感也一起改了。
 */
export const HARD_FOOTSTEP_EXCEPTIONS = Object.freeze([
  'mossy_stone_bricks',
  'light_gray_cloth',
  'clay',
]);

/**
 * 地表 → 循环音效（id + 音量）。**唯一权威**：`player._updateFootsteps()` 只查这张表，
 * 不在别处写 `'running_wet'` / `0.25` 这类字面量（写两份会在调音量时漂移）。
 *
 * ⚠️ `water` 与 `wet` **共用同一个 id**（`running_wet`）—— 这不是笔误：
 *    它们是同一个音频素材、只是音量与语义不同。因此「停另一路」不能靠 id 互斥
 *    （`playLoop` 同名只改音量），必须由调用方按本模块给的 surface 决定停谁。
 */
export const FOOTSTEP_LOOPS = Object.freeze({
  water: Object.freeze({ id: 'running_wet', volume: 0.25 }),
  wet: Object.freeze({ id: 'running_wet', volume: 0.2 }),
  /**
   * 硬质地表（v3.103，`running-on-hard-block.mp3`）。
   *
   * ⚠️ 音量按**实测响度对齐** `running_land`（同 ffmpeg ebur128 / RMS）：
   *   `running_land.mp3` 降混单声道 RMS **0.01780**（音量 0.2）
   *   `running-on-hard-block.mp3` 单声道 RMS **0.00999**（低约 5.0 dB）
   *   ⇒ 同听感音量 = 0.2 × 0.01780 / 0.00999 ≈ 0.356 → 取 **0.36**。
   *   直接沿用 0.2 会是「走到石头上声音突然小一半」；这是素材自带响度差，不是参数拍脑袋。
   *   调音量只改这一个数，不动触发点（红线 1）。
   */
  hard: Object.freeze({ id: 'running-on-hard-block', volume: 0.36 }),
  land: Object.freeze({ id: 'running_land', volume: 0.2 }),
});

/**
 * 全部循环音效 id（去重，顺序稳定）。`player._updateFootsteps()` 停下时要停**全部**，
 * 从这里派生 —— 将来再加一档，停下分支不必改（漏停一路就是「停下后还在响」）。
 */
export const FOOTSTEP_LOOP_IDS = Object.freeze([
  ...new Set(Object.values(FOOTSTEP_LOOPS).map((l) => l.id)),
]);

/**
 * 另外一个地表对应需要停掉的音效 id（用于「多路互斥」）。同 id 的不会出现在返回里。
 * ⚠️ 返回**数组**而不是单个 id：v3.103 起有三路不同素材（wet / hard / land），
 *    返回单个会让调用方只停掉其中一路，另外两路留在播（「串音」）。
 * @param {'water'|'wet'|'hard'|'land'} surface
 * @returns {string[]}
 */
export function otherFootstepIds(surface) {
  const cur = FOOTSTEP_LOOPS[surface];
  if (!cur) return [];
  const out = [];
  for (const key of Object.keys(FOOTSTEP_LOOPS)) {
    const other = FOOTSTEP_LOOPS[key];
    if (other.id !== cur.id && !out.includes(other.id)) out.push(other.id);
  }
  return out;
}

/**
 * 本帧该用哪一路脚步声。
 *
 * @param {{inWater?: boolean, onRainWetGround?: boolean, onHardGround?: boolean}} s
 *   `inWater`            `physics.inWater`（身体格是水）
 *   `onRainWetGround`    装配层注入的谓词结果：**雨天档开着 ∧ 脚下会湿 ∧ 头顶无屋顶**
 *                        （判据本体在 `render/rain-shelter.js` 的 `rainWetGround`）
 *   `onHardGround`       脚下是否有硬质方块（`footstepHardGround` 的返回值）
 * @returns {'water'|'wet'|'hard'|'land'}
 */
export function footstepSurfaceOf({
  inWater = false, onRainWetGround = false, onHardGround = false,
} = {}) {
  if (inWater === true) return FOOTSTEP_SURFACE.WATER;
  if (onRainWetGround === true) return FOOTSTEP_SURFACE.WET;
  if (onHardGround === true) return FOOTSTEP_SURFACE.HARD;
  return FOOTSTEP_SURFACE.LAND;
}

/**
 * 该方块是否是**硬质地表**（石头/木头/金属/冰等致密材质）。
 * 判据 = `registry.wetClassTable[id]` 属于 `HARD_FOOTSTEP_CLASSES`（红线 1：读那张表），
 * 另加 `HARD_FOOTSTEP_EXCEPTIONS` 的脚步声专用特例（按方块名匹配，只影响声音）。
 * 空气（0）/ 未知 id / 非渲染通道的 NONE 类一律 false（保底软质）。
 *
 * @param {number} id 方块 id
 * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} registry
 * @returns {boolean}
 */
export function isHardFootstepBlock(id, registry) {
  if (!Number.isInteger(id) || id <= 0) return false;
  const table = registry?.wetClassTable;
  if (!table) return false;
  if (HARD_FOOTSTEP_CLASSES.includes(table[id])) return true;
  const name = registry?.nameOf?.(id);
  return name !== undefined && HARD_FOOTSTEP_EXCEPTIONS.includes(name);
}

/**
 * 玩家脚下是否有硬质地表（`player._updateFootsteps()` 每帧调）。
 *
 * **两点取样**：脚底所在格 ∪ 下一格（与 `render/rain-shelter.js` 的 `rainWetGround`
 * 同一口径，2026-11-30 亚体素碰撞后必须如此）：
 *   · 站在整格顶面（`pos.y = 21.0`）时 `floor(y) = 21` 是空气，支撑块在下一格（20）；
 *   · 站在半砖/台阶上（`pos.y = blockY + 0.5`）时支撑块就是脚底那一格。
 * 两格任一为硬质即算硬质（取「踩着的那个面」的材质；同 `rainWetGround` 的 `wetHere || wetBelow`）。
 *
 * ⚠️ **不缓存**：每帧两次 O(1) `getBlockId` 与 `physics.step` 同量级；
 *    按格缓存会在「原地把脚下方块换成石头」时失效（`Game._wetGroundCache` 需要编辑事件清缓存，
 *    而 Player 不持有 editor）—— 不做缓存就零失效面。
 * ⚠️ 场景未就绪 / 参数缺失时返回 false（安全失败方向：宁可响陆地音也不要抛异常，
 *    本函数在帧循环里调）。
 *
 * @param {{getBlockId: (x:number,y:number,z:number)=>number}} world
 * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} registry
 * @param {number} x @param {number} y @param {number} z 玩家脚底（物理 pos 口径）
 * @returns {boolean}
 */
export function footstepHardGround(world, registry, x, y, z) {
  if (!world || typeof world.getBlockId !== 'function' || !registry?.wetClassTable) return false;
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fy = Math.floor(y);
  return isHardFootstepBlock(world.getBlockId(ix, fy, iz), registry)
    || isHardFootstepBlock(world.getBlockId(ix, fy - 1, iz), registry);
}
