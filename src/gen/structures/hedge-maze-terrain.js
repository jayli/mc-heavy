// src/gen/structures/hedge-maze-terrain.js — 树篱迷宫地形耦合
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §4.1 / §4.5
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// ## 与神秘祭坛（mystical-site-terrain.js）的同构与差异
// 同构：逐列石墩托底、地表唯一权威、植被管理区、几何 WeakMap 派生。
// 差异：
//   · 本结构 **53×53 方形沙台**（2809 列 colMinNy 恒 1），祭坛是 16×16（256 列）
//   · 墩材质取 **sand**（`SURFACE_BY_BIOME.DESERT = ['sand','sand']`），祭坛取 dirt
//     ⇒ 观感是「沙丘自己托起迷宫」而不是外来土台
//   · 本地坐标**对称** [−26,26]（53 奇数），祭坛是 [−7,8] 不对称
//   · 同样**不做裙边/beard**：沙漠 span 实测只 1~3，跨界落差 max 3
//     （优于用户已验收的祭坛 max 4）⇒ 裙边只多 160~180 格收益不大（spec §4.1 D 案）
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。
import { nativeHeightOf } from '../native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../../voxel/constants.js';
import {
  HEDGE_MAZE_FLOOR_ROW, HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX,
} from './hedge-maze-data.js';

/**
 * 植被管理区的外延宽度（格）。
 *
 * ☠️ **8 是实测值不是猜的**：用真实 `treeBox(v, rot, 0, 0)` 扫全部 6 族 × 全变体 × 4 朝向，
 *    巨树相对树干基点的**最大水平外伸 = 8**（`cherry/0` 的 17×17 AABB）
 *    ⇒ 8 格刚好挡住树干在占地外的巨树树冠。
 *    （本轮曾手工扫 `blocks[i]` 取 max(|x|,|z|) 得出 32 —— 那是**测量错误**：
 *     漏减 anchor、漏走 `rotateCell`。几何外伸判据必须走真实 AABB 函数。）
 *
 * ⚠️ **DESERT 不是「无树」**：`giant-trees.js` 的榕树带（banyan）判据是
 *    `isBiomeEdge(wx, wz, seed, 32)` —— PLAINS/DESERT 交界 ±32 格内就生成，
 *    且它在**阶段 2.8** 自己写方块。实测 6/8 seed 的迷宫外扩 32 格内触及 PLAINS
 *    ⇒ 必须在 `giantAllowedAtFor` 里也用本管理区拦（只加阶段 3 拦不住）。
 */
export const HEDGE_MAZE_VEG_BAND = 8;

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
const HM_GEOM_CACHE = new WeakMap();
export function hedgeMazeGeometry(data) {
  if (HM_GEOM_CACHE.has(data)) return HM_GEOM_CACHE.get(data);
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
  HM_GEOM_CACHE.set(data, entry);
  return entry;
}

/**
 * 登记产物（GEN 一加载就调）。
 * 纯查询路径（baseY 计算 / 瞬移 / 单测）也要能拿到几何，不能依赖石墩那一步跑过。
 */
export function noteHedgeMazeData(data) {
  if (data && data.blocks && data.blocks.length) hedgeMazeGeometry(data);
}

/**
 * 某列的地表高度（**唯一权威**：墩 / 瞬移落点 / 植被 / 单测共用）。
 *
 * ⚠️ 不得在别处再写一份 —— 两份漂移会让瞬移落点与真实地表差几格
 * （浅水高台/丛林要塞都踩过同形坑：玩家悬空或埋进土里）。
 *
 * ⚠️ **本结构不做裙边**：故本函数恒等于 `nativeHeightOf`。
 *    仍必须导出这一个权威函数（红线 1）：将来若加裙边，只改这里一处。
 *
 * ⚠️ **瞬移落点比迷宫台面低 2~3 格**（实测 8 seed）—— 那是**预期形态**：
 *    玩家站在沙地上仰视 3~4 格高的叶墙，正是迷宫该有的观感（spec N4 不做引道）。
 */
export function hedgeMazeSurfaceYAt(wx, wz, seed, _anchor) {
  return nativeHeightOf(wx, wz, seed);
}

/**
 * 逐列 sand 石墩托底。
 *
 * 逐列从「该列最低产物实心的下一格」向下写 `sand`，直到自然地表。
 * 材质选沙漠地表材（`SURFACE_BY_BIOME.DESERT = ['sand','sand']`）
 * ⇒ 观感是「沙丘自己托起迷宫」，与自然地层无缝衔接。
 *
 * ⚠️ **必须在光栅化之后调**，且逐格守 `blocks[idx] === 0` ⇒ 永不覆盖产物。
 * ⚠️ **不补 groundSupport**（rasterizeStructure 第 9 参 false）：那套是「贴地层向下探 ≤5 格」，
 *    与本函数的「逐列补到自然地表」语义不同，叠加会重复写且探不到底。
 *
 * @param {import('../../voxel/chunk-column.js').ChunkColumn} column
 * @param {{wx:number, wz:number, floorY:number}} anchor floorY = baseY
 */
export function fillHedgeMazePiers(column, anchor, seed, registry, data) {
  if (!data || !data.blocks.length) return;
  if (!anchor || !Number.isFinite(anchor.floorY)) return;
  const { colMinNy } = hedgeMazeGeometry(data);
  const colMinX = column.cx * 16, colMinZ = column.cz * 16;
  const sandId = registry.idOf('sand');
  if (sandId === undefined) return;
  const baseY = anchor.floorY;

  for (const [ck, minNy] of colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    // 产物已以中心为原点 ⇒ 直接相加，不再减 HALF
    const wx = anchor.wx + px;
    const wz = anchor.wz + pz;
    const lx = wx - colMinX, lz = wz - colMinZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const baseWy = baseY + (minNy - HEDGE_MAZE_FLOOR_ROW);
    const h = nativeHeightOf(wx, wz, seed);
    for (let wy = baseWy - 1; wy > h; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      const idx = blockIndex(lx, wy, lz);
      if (column.blocks[idx] !== 0) continue;   // 永不覆盖产物
      column.blocks[idx] = sandId;
    }
  }
}

/**
 * 点是否落在**植被管理区**内（占地 + 8 格的外接方形）。
 *
 * ⚠️ **不是占地**：撒布剔除用 `inHedgeMazeFootprint`（占地），两个判据分开。
 * ⚠️ 不做这步 ⇒ 榕树（阶段 2.8，PLAINS/DESERT 交界 ±32）与仙人掌（阶段 3）
 *    会打穿/写进叶墙（反目标 A2）。
 * ⚠️ **两处都要用**：`giantAllowedAtFor`（阶段 2.8 巨树/榕树）+ 阶段 3 植被。
 */
export function inHedgeMazeVegZone(wx, wz, anchors) {
  if (!anchors) return false;
  // ☠️ 用真实本地区间 [−26,26]（与占地判据同口径）。
  //   本座 53 奇数 ⇒ 与 ±HALF 恰好等价，但仍写 LOCAL_* 以与祭坛同形、
  //   将来产物改成偶数边长时不用改这里。
  const lo = HEDGE_MAZE_LOCAL_MIN - HEDGE_MAZE_VEG_BAND;
  const hi = HEDGE_MAZE_LOCAL_MAX + HEDGE_MAZE_VEG_BAND;
  for (const a of anchors) {
    if (!a) continue;
    const dx = wx - a.wx, dz = wz - a.wz;
    if (dx >= lo && dx <= hi && dz >= lo && dz <= hi) return true;
  }
  return false;
}