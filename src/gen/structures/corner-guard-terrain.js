// src/gen/structures/corner-guard-terrain.js — 石砖角楼地形耦合
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §4 / §6
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// ## 与树篱迷宫 / 神秘祭坛的同构与差异
// 同构：逐列石墩托底、地表唯一权威、植被管理区、几何 WeakMap 派生。
// 差异（**三条都是载荷性的**）：
//   · **地表权威不是 `nativeHeightOf` 而是 `mesaSurfaceYAt`** —— 本结构立在
//     恶地高山的**顶面**上，那里的真实地表是 `nativeHeightOf + mesaLift`
//     （`fillDesertMesa` 在 apply 阶段 2.3 写出来的）。用 `nativeHeightOf` 会让
//     石墩从山顶下方 36 格开始填（填穿整座山）。
//   · **石墩材质取 `stone_bricks`**（不是迷宫的 sand / 祭坛的 dirt）：
//     观感是「塔从岩石里长出来」；且占位地基层（y=0 整层 256 格）烘焙时已替换成
//     `stone_bricks` ⇒ 墩与地基同材，接缝看不出。
//   · **baseY = max(顶面 y) + 1**，不是 `max(nat) + 1`：顶面本身有 1~3 格起伏
//     （实测 16 seed），把塔整体抬到**最高**那一格之上，露出的部分由石墩向下补齐
//     —— 这正是用户 2026-12-07 的要求（「尽量让建筑体都置于山顶平台之上，
//     如果真的有露出，就在建筑体下方补齐方块」）。
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { mesaSurfaceY } from './desert-mesa.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  CORNER_GUARD_FLOOR_ROW,
} from './corner-guard-data.js';

/**
 * ## 为什么本结构**不需要**植被管理区（与祭坛/迷宫刻意不同）
 * 祭坛/迷宫有 `inXxxVegZone`（占地 + 8 格），因为它们立在**普通地形**上，
 * 树冠/巨树会从旁边长进来。
 * 本结构立在**恶地高山的顶面内**，而 `apply.js` 的 `pointContext` 已对
 * 「山的整片占地（含缓坡）」返回 `kind:'none'`（`inMesaFootprint`），
 * 那一个分支同时覆盖撒布 / 巨树 / 城市树 / 普通树 / 单格植物五个下游消费者。
 *
 * **实测证明本结构恒在那个 footprint 内**（16 seed × 1440 方位）：
 *   · `inMesaFootprint` 的最小半径 = `min(rt(θ)) + STAIR_W + SLOPE` = **52.77**
 *   · 角楼离山心的最远距离 = `hypot(8,8) + MAX_SHIFT(10)` = **21.31**
 *   ⇒ 21.31 < 52.77，**恒成立**。
 * 再加一道 `inCornerGuardVegZone` 会是**永不触发的死代码**（AGENTS.md：不要凭直觉
 * 「补齐」看起来缺失的分支）。若将来调小 `MESA_*` 常量或调大 `MAX_SHIFT`，
 * 上面那个不等式可能不再成立 —— **那时才需要补管理区**，判据已记在这里。
 */

/**
 * 产物的逐列竖直构成（石墩 / baseY 公式 / 单测共用的**唯一派生源**）。
 *
 * 红线 1：这是**可重建的派生数据**，不是第二份体素权威。按产物对象 WeakMap 缓存。
 *
 * ☠️ **必须在锚点发现之前就绪**：baseY 公式要读 colMinNy，
 *    若把它放在石墩那一步会让「锚点依赖石墩、石墩依赖锚点」成循环依赖。
 *
 * @param {{blocks:Array<{x:number,y:number,z:number,type:string,direction:number}>}} data 已加载产物
 */
const CG_GEOM_CACHE = new WeakMap();
export function cornerGuardGeometry(data) {
  if (CG_GEOM_CACHE.has(data)) return CG_GEOM_CACHE.get(data);
  const colMinNy = new Map(), colMaxNy = new Map();
  const solid = new Set(), air = new Set();
  for (const b of data.blocks) {
    const k3 = `${b.x},${b.y},${b.z}`;
    if (b.type === 'air') { air.add(k3); continue; }
    solid.add(k3);
    const ck = `${b.x},${b.z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || b.y < lo) colMinNy.set(ck, b.y);
    const hi = colMaxNy.get(ck);
    if (hi === undefined || b.y > hi) colMaxNy.set(ck, b.y);
  }
  const entry = { colMinNy, colMaxNy, solid, air };
  CG_GEOM_CACHE.set(data, entry);
  return entry;
}

/**
 * 登记产物（GEN 一加载就调）。
 * 纯查询路径（baseY 计算 / 瞬移 / 单测）也要能拿到几何，不能依赖石墩那一步跑过。
 */
export function noteCornerGuardData(data) {
  if (data && data.blocks && data.blocks.length) cornerGuardGeometry(data);
}

/**
 * 某列的**山顶地表**高度（唯一权威：墩 / baseY / 瞬移落点 / 单测共用）。
 *
 * ☠️ **必须转调 `mesaSurfaceY`（恶地高山的几何权威）**，不得用 `nativeHeightOf`：
 *   后者是**山脚**的自然地表，山顶的真实地表是它 + `mesaLift`（顶面 = +36）。
 *   实测 16 seed 的顶面绝对 y = 37~42，而山脚是 0~7 —— 用错会让整座塔埋进山里
 *   或者悬在 36 格高空（方块层面看不出因果，只能靠坐标对账发现）。
 *
 * ⚠️ **不得在别处再写一份** —— 两份漂移会让瞬移落点与真实地表差几格
 *   （浅水高台/丛林要塞都踩过同形坑：玩家悬空或埋进土里）。
 *
 * @param {number} wx @param {number} wz @param {number} seed
 * @param {{cx:number, cz:number}|null} mesaAnchor `computeDesertMesaAnchor(seed)`
 */
export function cornerGuardSurfaceYAt(wx, wz, seed, mesaAnchor) {
  if (!mesaAnchor) return mesaSurfaceY(wx, wz, seed, wx, wz);
  return mesaSurfaceY(mesaAnchor.cx, mesaAnchor.cz, seed, wx, wz);
}

/**
 * 逐列 `stone_bricks` 石墩托底。
 *
 * 逐列从「该列最低产物实心的下一格」向下写 `stone_bricks`，直到**山顶地表**。
 *
 * ☠️ **必须在光栅化之后调**，且逐格守 `blocks[idx] === 0` ⇒ 永不覆盖产物。
 * ☠️ **不补 groundSupport**（`rasterizeStructure` 第 9 参 false）：那套是「贴地层向下探 ≤5 格」，
 *    与本函数的「逐列补到地表」语义不同，叠加会重复写且探不到底。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor floorY = baseY
 * @param {{cx:number, cz:number}} mesaAnchor 恶地高山锚点（地表权威要用）
 */
export function fillCornerGuardPiers(column, anchor, seed, registry, data, mesaAnchor) {
  if (!data || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const { colMinNy } = cornerGuardGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const brickId = registry.idOf('stone_bricks');
  if (brickId === undefined) return;
  const baseY = anchor.floorY;

  for (const [ck, minNy] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    // 产物已以中心为原点 ⇒ 直接相加，不再减 HALF
    const wx = anchor.wx + px;
    const wz = anchor.wz + pz;
    const lx = wx - colMinX, lz = wz - colMinZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const baseWy = baseY + (minNy - CORNER_GUARD_FLOOR_ROW);
    const h = cornerGuardSurfaceYAt(wx, wz, seed, mesaAnchor);
    for (let wy = baseWy - 1; wy > h; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      const idx = blockIndex(lx, wy, lz);
      if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物
      column.blocks[idx] = brickId;
    }
  }
}
