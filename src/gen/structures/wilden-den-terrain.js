// src/gen/structures/wilden-den-terrain.js — Wilden Den 地形耦合
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §5.2.1 / §5.5
//
// ## 与丛林要塞的关键差异
// 丛林要塞是 159×155 **方形地基**，有地下房间内腔与裙边包络场；
// 本结构是 38×40 **圆形土墩塔**，无内腔、**不做裙边**（spec N1：不做原版 beard_thin，
// 它整体抬升周边地形，与逐列石墩是两套方案，混用会打架）。
//
// ## 本文件的职责（Task 2 只放几何派生，Task 5 加地表权威与石墩）
//   ① `wildenDenGeometry`：产物的逐列竖直构成（**纯派生**，不依赖 seed/锚点）
//   ② `noteWildenDenData`：登记产物，供纯查询路径预热
//
// Worker 同构：本文件不得 import three、不得自建 Worker、不得 fetch。

/**
 * 产物的逐列竖直构成（石墩 / baseY 公式 / 单测共用的**唯一派生源**）。
 *
 * 红线 1：这是**可重建的派生数据**，不是第二份体素权威。按产物对象 WeakMap 缓存
 * （同 `jungleFortressGeometry` 手法）；它只依赖产物，不依赖 seed/锚点。
 *
 * ☠️ **必须在锚点发现之前就绪**：baseY 公式 `max(nat + 1 − colMinNy)` 要读 colMinNy，
 *    若把它放在石墩那一步会让「锚点依赖石墩、石墩依赖锚点」成循环依赖。
 *
 * @param {{blocks:Array<{x:number,y:number,z:number,type:string,direction:number}>}} data 已加载产物
 * @returns {{
 *   colMinNy: Map<string,number>,   // "px,pz" → 该列最低实心 ny
 *   colMaxNy: Map<string,number>,   // "px,pz" → 该列最高实心 ny
 *   solid: Set<string>,             // "px,ny,pz" 产物实心
 *   air: Set<string>,               // "px,ny,pz" 产物显式 air（本结构恒空）
 * }}
 */
const WD_GEOM_CACHE = new WeakMap();
export function wildenDenGeometry(data) {
  if (WD_GEOM_CACHE.has(data)) return WD_GEOM_CACHE.get(data);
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
  WD_GEOM_CACHE.set(data, entry);
  return entry;
}

/**
 * 登记产物（GEN 一加载就调）。
 *
 * 纯查询路径（锚点发现的 baseY 计算 / 瞬移 / 单测）也要能拿到几何，
 * 不能依赖石墩那一步跑过。WeakMap 按对象缓存 ⇒ 这里只是触发一次派生。
 */
export function noteWildenDenData(data) {
  if (data && data.blocks && data.blocks.length) wildenDenGeometry(data);
}