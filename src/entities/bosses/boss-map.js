// src/entities/bosses/boss-map.js — Boss 召唤框架：「玩家站在哪张地标级地图里」的唯一权威
//
// 同构层：**无 DOM、无 three、无 Worker**（`check:arch` 的 `ISOMORPHIC_DIRS` 静态门守）。
//
// ## 为什么只登记「有离散中心」的地标级地图
//
// 用户 2026-11-03 裁定：Boss「只能从玩家所在的地图**中心位置**召唤出来」。这要求每张地图
// 有一个**确定的中心点**。City / 高台地带 / 大竞技场 / 雪原 / 浅水高台五类都有现成的中心权威；
// 而 biome 类地图（沙漠 / 森林 / 草地 / 沼泽 / 杜鹃）是噪声生成的**连续区域**，
// 没有离散中心 —— 等真要给它们加 Boss 时再定中心口径（例如用沙漠金字塔的位置）。
//
// ## 判据全部转调既有权威（红线 1，与 `src/ui/minimap-regions.js` 同一张表）
//
// | 地图 | 权威 |
// |---|---|
// | CITY | `getCityBoundsForSeed` + `inCityBounds`（`gen/structures/city-layout.js` / `scatter.js`） |
// | TARN | `isTarnZone` + `tarnZoneCenter` + `inTarnRadius`（`gen/structures/tarn-zone.js`） |
// | BURNING_ARENA | `computeBurningArenaAnchor` + `inBurningArenaFootprint`（`gen/structures/burning-arena.js`） |
// | RUINED_CITADEL | `computeRuinedCitadelAnchor` + `inRuinedCitadelFootprint`（`gen/structures/ruined-citadel.js`） |
// | ARENA | `computeArenaAnchor` + `inArenaFootprint`（`gen/structures/arena.js`，v3.09） |
// | SNOW | `getRegionSeededCenter` + `LANDMARK_OFFSET.SNOW_LAND_*` + `snowLandSuppressedByTarn` |
// | SHALLOW_TARN | `computeShallowTarnAnchor` + `inShallowTarnFootprint` |
//
// ⚠️ **不得自己写一份判据**：两份「玩家在哪张地图」漂移的形态是「迷你地图显示高台地带、
// 按 B 却说这里没有 Boss」（或反过来）。
//
// ## 优先级 = 迷你地图的同一套（先命中者胜）
//
// CITY > TARN > BURNING_ARENA > RUINED_CITADEL > ARENA > SNOW > SHALLOW_TARN。
// ⚠️ **BURNING_ARENA 必须在 SNOW 之前**：雪原盒是 region 级包围盒（±28），可伸进竞技场
// 占地（±42）—— 实测 8 seed 中 2 个命中（1249026 / 8888）；那座雪原已被竞技场压制
//（`burningArenaSuppressedLandmarks` ⇒ 世界里根本不存在），而 `snowMapAt` 只跳 **tarn** 压制的
// 雪原 ⇒ 顺序反了会把竞技场内的点误判成 SNOW，按 B 召到几十格外的虚空
//（修复前实测重叠点 (648,319) 返回 `{kind:'SNOW', cx:676, cz:347}`）。
// 守卫：`test-boss-map.js` 的「雪原盒伸进竞技场占地」用例。
// ⚠️ **RUINED_CITADEL 同理必须在 SNOW 之前**：雪原盒（±28）可伸进堡垒占地（±53/54），
// 那座雪原已被堡垒压制（`ruinedCitadelSuppressedLandmarks` ⇒ 世界里根本不存在）。
// 实测五个 seed（2096/2644/3740/4151/4973）有重叠，其中 2096/4151 那座雪原不存在。
// ⚠️ **seed 清单不得照搬大竞技场那八个**：它们在堡垒上**零重叠**（净距 64~98 格），
// 照搬会让用例的 `checked > 0` 直接 FAIL。守卫：同文件的「雪原盒伸进堡垒占地」用例。
// ⚠️ 城市必须最前 —— 城市 bounds 内地形被压平、
// 可能低于海平面，且它与其它三类在落点判据上互斥（浅水高台的 `CITY_CLEARANCE` 保证
// 湖与城市 bounds 恒相距 40 格；雪原被 `snowLandSuppressedByTarn` 让路），
// 所以实际几乎不会同时命中，但保留同一顺序以免将来加地图时出现口径分裂。
import { REGION_SIZE, LANDMARK_OFFSET, SNOW_LAND_SIZE, TRANSITION_SIZE } from '../../gen/structures/region-config.js';
import {
  isTarnZone, tarnZoneCenter, inTarnRadius, snowLandSuppressedByTarn,
} from '../../gen/structures/tarn-zone.js';
import { inCityBounds } from '../../gen/structures/scatter.js';
import { getCityBoundsForSeed } from '../../gen/structures/city-layout.js';
import { getRegionSeededCenter } from '../../gen/structures/region-center.js';
import {
  computeShallowTarnAnchor, inShallowTarnFootprint,
} from '../../gen/structures/shallow-water-tarns.js';
import {
  computeBurningArenaAnchor, inBurningArenaFootprint, BURNING_ARENA_SUMMON_FEET_DY,
} from '../../gen/structures/burning-arena.js';
import {
  computeRuinedCitadelAnchor, inRuinedCitadelFootprint,
  RUINED_CITADEL_SUMMON_FEET_DY, RUINED_CITADEL_SUMMON_DX, RUINED_CITADEL_SUMMON_DZ,
} from '../../gen/structures/ruined-citadel.js';
import {
  computeArenaAnchor, inArenaFootprint, ARENA_SUMMON_FEET_DY,
} from '../../gen/structures/arena.js';
import { snowLandSuppressedByDesertMesa } from '../../gen/structures/desert-mesa.js';
import { snowLandSuppressedByXiuxian } from '../../gen/structures/xiuxian.js';

/**
 * 可召唤 Boss 的地图种类（**唯一权威**：名册、单测、文档都从这里派生）。
 *
 * 顺序即判据优先级（见文件头）。
 */
export const BOSS_MAP_KINDS = Object.freeze(['CITY', 'TARN', 'BURNING_ARENA', 'RUINED_CITADEL', 'ARENA', 'SNOW', 'SHALLOW_TARN']);

/** 雪原包围盒半宽（与 `minimap-regions.js` 的 `SNOW_HALF_EXTENT` 同推导） */
const SNOW_HALF_EXTENT = Math.floor(SNOW_LAND_SIZE / 2) + TRANSITION_SIZE.SNOW_LAND;

/**
 * 玩家所在地图。
 * @typedef {{
 *   kind: string,      `BOSS_MAP_KINDS` 之一
 *   cx: number,        地图中心 x（Boss 的召唤点）
 *   cz: number,        地图中心 z
 *   key: string,       该地图实例的稳定标识（同一张地图恒同值，跨重启一致）
 *   summonY?: number,  **强制召唤高度**（脚底 y）。给了就无视玩家所在高度，把 Boss 召到
 *                      这一层（大竞技场：恒在顶层平台，用户裁定）；不给则按玩家 y 就近取地面。
 * }} BossMap
 */

/**
 * 玩家所在的高台地带（圆内才算，不是整个 region）。
 *
 * ⚠️ **必须用 `inTarnRadius` 而不是只看 `isTarnZone(region)`**：地带圆半径 138 只覆盖
 * 400×400 region 的 **37.4%**（AGENTS.md「杜鹃树大片空地」条已记这个坑）。只看 region
 * 会让玩家在离地带中心 190 格的普通草地上按 B 也召出龙 —— 而那条龙会在 138 格外的
 * 地带中心盘旋，玩家根本看不见（形态是「按了 B 什么都没发生」）。
 *
 * @returns {BossMap|null}
 */
function tarnMapAt(wx, wz, seed) {
  const rx = Math.floor(wx / REGION_SIZE);
  const rz = Math.floor(wz / REGION_SIZE);
  if (!isTarnZone(rx, rz, seed)) return null;
  const c = tarnZoneCenter(rx, rz);
  if (!inTarnRadius(wx, wz, c)) return null;
  return { kind: 'TARN', cx: c.cx, cz: c.cz, key: `tarn:${rx}:${rz}` };
}

/** 玩家所在的城市（bounds 内）。@returns {BossMap|null} */
function cityMapAt(wx, wz, seed) {
  const b = getCityBoundsForSeed(seed);
  if (!b || !inCityBounds(wx, wz, b)) return null;
  return {
    kind: 'CITY',
    cx: Math.round((b.minX + b.maxX) / 2),
    cz: Math.round((b.minZ + b.maxZ) / 2),
    key: 'city:0:0',
  };
}

/**
 * 玩家所在的雪原（方框内）。
 *
 * ⚠️ **必须扫 3×3 邻域 region**：雪原中心 = `getRegionSeededCenter(rx,rz) + LANDMARK_OFFSET.SNOW_LAND_*`，
 * 而 X 偏移是 **160** 格 ⇒ 一座雪原可以探进相邻 region。只查玩家所在 region 会漏掉
 * 「中心在邻区、身体伸到本区」的那座（`minimap-regions.js` 的 `SNOW_CENTER_OFFSET_X_*`
 * 区间是同一个道理）。
 * ⚠️ **必须跳过被高台地带让路掉的雪原**（`snowLandSuppressedByTarn`）：那种雪原
 * **世界里根本不存在**（`apply.js` 阶段 1 的跳过门），召出的 Boss 会站在普通草地上。
 *
 * @returns {BossMap|null}
 */
function snowMapAt(wx, wz, seed) {
  const prx = Math.floor(wx / REGION_SIZE);
  const prz = Math.floor(wz / REGION_SIZE);
  for (let drx = -1; drx <= 1; drx++) {
    for (let drz = -1; drz <= 1; drz++) {
      const rx = prx + drx, rz = prz + drz;
      if (snowLandSuppressedByTarn(rx, rz, seed)) continue;
      // ⚠️ **同理必须跳过被恶地高山让路的雪原**（2026-12-17，用户「恶地的生成不要跟雪山重叠」）：
      // 那种雪原世界里根本不存在（`structure-layout.js` 已置 null），召出的 Boss 会站在沙漠里。
      // 本文件**不读 layout** ⇒ 必须自己调同一个判据（红线 1）。
      if (snowLandSuppressedByDesertMesa(rx, rz, seed)) continue;
      // 修仙山庄（2026-12-21）同理：不读 layout，必须自己调同一个判据。
      if (snowLandSuppressedByXiuxian(rx, rz, seed)) continue;
      const raw = getRegionSeededCenter(rx, rz, seed);
      const cx = raw.centerX + LANDMARK_OFFSET.SNOW_LAND_X;
      const cz = raw.centerZ + LANDMARK_OFFSET.SNOW_LAND_Z;
      if (wx < cx - SNOW_HALF_EXTENT || wx > cx + SNOW_HALF_EXTENT) continue;
      if (wz < cz - SNOW_HALF_EXTENT || wz > cz + SNOW_HALF_EXTENT) continue;
      return { kind: 'SNOW', cx, cz, key: `snow:${rx}:${rz}` };
    }
  }
  return null;
}

/**
 * 玩家所在的浅水高台（整形区内）。
 *
 * ⚠️ **迷你地图把浅水高台归成 `WATER`**（它的 9 种分类里没有这一类），而用户明确把
 * 浅水高台当作**一张独立地图**（「玩家在浅水高台地图，就召唤浅水高台地图的 Boss」）。
 * 故这里不复用 `kindAt`，而是直接转调浅水高台自己的占地权威 `inShallowTarnFootprint`。
 *
 * @returns {BossMap|null}
 */
function shallowTarnMapAt(wx, wz, seed) {
  const a = computeShallowTarnAnchor(seed);
  if (!a || !inShallowTarnFootprint(wx, wz, [a])) return null;
  return { kind: 'SHALLOW_TARN', cx: a.wx, cz: a.wz, key: 'shallowtarn:0' };
}

/**
 * 玩家所在的大竞技场（85×85 占地内 —— **任意高度、任意层**，用户裁定）。
 *
 * ⚠️ **`summonY` 恒为「房顶下面这一层」的中心可站面，与玩家所在高度无关**：
 * 用户 2026-11-09 裁定「不要召唤到房顶上，而是房顶下面的这一层」。房顶 = 产物归一化
 * y=`BURNING_ARENA_HEIGHT`(80) 的平板（脚底 y=floorY+71 = 屋顶**外表面**，曾错召于此）；
 * 房顶下面 = 室内，顶层中心可站面 = 中心塔顶 gold_block（normY=44）之上，脚底
 * y = `floorY + BURNING_ARENA_SUMMON_FEET_DY`（=floorY+35）。该常量的推导与守卫在
 * `burning-arena.js`（产物是权威，红线 1），本处只消费、不复算。
 *
 * @returns {BossMap|null}
 */
function burningArenaMapAt(wx, wz, seed) {
  const a = computeBurningArenaAnchor(seed);
  if (!a || !inBurningArenaFootprint(wx, wz, [a])) return null;
  return {
    kind: 'BURNING_ARENA',
    cx: a.wx,
    cz: a.wz,
    key: 'burningarena:0',
    summonY: a.floorY + BURNING_ARENA_SUMMON_FEET_DY,
  };
}

/**
 * 废弃堡垒（城西沙漠）—— 末影守卫的召唤地图。
 *
 * ⚠️ **`cx/cz` 返回的是落点而不是锚点中心**：`summon` 直接拿它当落点列，
 * 三个偏移的唯一权威在 `ruined-citadel.js`（本文件只消费不复算，红线 1）。
 * ⚠️ **`summonY` 恒为上层房间**（`floorY − 6`），与玩家所在高度无关：
 * 三层地牢互不连通，玩家只能走到上层（spec §2.3.1）。
 */
function ruinedCitadelMapAt(wx, wz, seed) {
  const a = computeRuinedCitadelAnchor(seed);
  if (!a || !inRuinedCitadelFootprint(wx, wz, [a])) return null;
  return {
    kind: 'RUINED_CITADEL',
    cx: a.wx + RUINED_CITADEL_SUMMON_DX,
    cz: a.wz + RUINED_CITADEL_SUMMON_DZ,
    key: 'ruinedcitadel:0',
    summonY: a.floorY + RUINED_CITADEL_SUMMON_FEET_DY,
  };
}

/**
 * 围场（城南门外草地竞技场）—— 末影守卫的第二张地图。
 *
 * 用户 2026-11-16：「在围栏内增加一个 boss 就是末影守卫，在围栏处按 B 召唤围栏 boss」。
 * 「围栏」= **围场**（`gen/structures/arena.js`，41×79，外圈 236 格闭合栏杆环）——
 * 本仓只有它有闭合栏杆环；大竞技场（burning arena）与创造台都不是。
 *
 * ⚠️ **判据转调 `inArenaFootprint`**（唯一权威），不自写 `Math.abs(dx) <= 20`。
 * ⚠️ **`summonY` 恒为场地地板上方一格**，与玩家所在高度无关：围场是下沉式场地，
 *    玩家可能站在靠高一侧的土壁上，不传会召到土壁那一层（同大竞技场口径）。
 * ⚠️ 排在 SNOW **之前**：雪原盒是 region 级包围盒（±28），口径与另两个地面级结构一致。
 *    实测 8 seed × 整个占地零重叠（结构层互相避让），本顺序是防御性的。
 */
function arenaMapAt(wx, wz, seed) {
  const a = computeArenaAnchor(seed);
  if (!a || !inArenaFootprint(wx, wz, [a])) return null;
  return {
    kind: 'ARENA',
    cx: a.wx,
    cz: a.wz,
    key: 'arena:0',
    summonY: a.floorY + ARENA_SUMMON_FEET_DY,
  };
}

/** 判据表（顺序 = 优先级）。加新地图 = 在这里加一行 + 在 `BOSS_ROSTER` 加一行。 */
const DETECTORS = Object.freeze([
  cityMapAt, tarnMapAt, burningArenaMapAt, ruinedCitadelMapAt, arenaMapAt,
  snowMapAt, shallowTarnMapAt,
]);

/**
 * 玩家站在哪张地标级地图里（Boss 召唤的定位入口）。
 *
 * 纯函数（`(wx, wz, seed)` 决定结果）。v2.43~v3.15 **只在按 B 时调用一次**；
 * v3.16 起「这里可以召唤 Boss」提示（`ui/boss-hint.js`）也调它，但是**250ms 节流**
 * 且启动期已经 `warmBossAnchors()` 预热 ⇒ 实测最坏 0.13ms / 中位 0.004ms。
 *
 * ⚠️ **进帧循环前必须先预热**：未预热时首次远点调用实测 **111ms**
 *（`computeArenaAnchor` 的候选扫描，它不在主线程的 layout 路径上 —— Worker 自己算一份），
 * 那一下就是一帧卡顿。见 `warmBossAnchors`。
 *
 * @param {number} wx @param {number} wz 玩家世界坐标
 * @param {number} seed
 * @returns {BossMap|null} 不在任何地标级地图内（例如站在沙漠/森林里）返回 null
 */
export function bossMapAt(wx, wz, seed) {
  if (!Number.isFinite(wx) || !Number.isFinite(wz) || !Number.isFinite(seed)) return null;
  for (const detect of DETECTORS) {
    const map = detect(wx, wz, seed);
    if (map) return map;
  }
  return null;
}

/**
 * 预热本 seed 的全部地标级锚点缓存（v3.16，**启动期调一次**）。
 *
 * ## 为什么需要它
 *
 * 上面各 `compute*Anchor` 都带 seed 级 memo，但**主线程的 memo 与 Worker 的是两份**
 *（Worker 在 `world-worker.js` 的 layout 入口自己预热，不回传锚点）。主线程只在
 * 「按 B」与「点瞬移按钮」时才碰它们 ⇒ 未预热时首次调用实测：
 * `computeArenaAnchor` **22~88ms**（候选扫描）、整个 `bossMapAt` 远点首调 **111ms**。
 * 按 B 时那一下没人计较（玩家刚按键），但提示要**每 250ms 跑一次** ⇒ 必须先把这笔
 * 一次性成本付在启动期（那里已经在 await 列加载，多 150ms 无感）。
 *
 * ⚠️ **这不是第二份权威**（红线 1）：它不缓存任何结果，只是把既有函数各调一次
 * 让它们自己的 memo 填上。判据仍然只有 `bossMapAt` 一条路。
 *
 * ⚠️ **顺序是载荷性的**：围场 → 大竞技场 → 废弃堡垒。后两者内部要读前者的锚点做避让，
 * 倒序不会错（它们自己会调）但会把同一个扫描拆成两次计时，与 `world-worker.js` 的
 * layout 入口保持同一顺序便于对照。
 *
 * @param {number} seed
 */
export function warmBossAnchors(seed) {
  if (!Number.isFinite(seed)) return;
  getCityBoundsForSeed(seed);
  computeShallowTarnAnchor(seed);
  computeArenaAnchor(seed);
  computeBurningArenaAnchor(seed);
  computeRuinedCitadelAnchor(seed);
}
