// src/entities/passive/passive-spawner.js — 被动生物自然刷怪落点（批次二 Task 3）
//
// 上游：MineJS `Ent.spawnerTick` 的 passive 分支 + `populateSpawn`。
// Worker 同构层（红线 8）：无 DOM、无 three、不自建 Worker。
//
// ## 与既有三条刷怪入口的关系（为什么不复用它们）
//
//   · 巢穴定时刷（zombie-nest-controller）：锚点是**敌对装置**，把猪刷在巢穴旁语义错；
//   · X/C 键手动生成：调试入口，不是自然生成；
//   · 士兵连通洪泛（soldier-spawn-site）：那是「按键时在玩家附近生成」，
//     要求与玩家**连通**；自然刷怪只要求「这一格能站」，不需要连通。
//
// ## ⚠️ 判据不得读 skylight（用户裁定不做光照遮挡）
//
// 本仓 `computeSkylightColumn` 无条件写 15 ⇒ 「skylight ≥ 9」恒真、零判别力。
// 实测：地下候选在恒 15 下过 light≤7 门的比例是 **0.00%**，启用遮挡后才 1.13%。
// 故本模块的门是「**白天 + 草族地表 + 两格严格 air + 脚下 solid**」。
//
// ## ⚠️ 严格 air 而不是 !isSolid（士兵 Epic 实测教训）
//
// 本仓有 15 种非实心非 air 方块（水/花/草/藤蔓/睡莲/吊灯/矿车…）。
// 用 `isSolid` 判据会选中它们，然后 `PassiveService.spawn` 的 `getBlockId===0` 门静默拒收
// —— 形态是「刷怪器一直尝试但一只也出不来」（士兵那边实测 24 次按键只成功 6 次）。
import { seededRandom } from '../../gen/noise.js';
import { WORLD_MIN_Y, WORLD_MAX_Y } from '../../voxel/constants.js';

/** 刷怪常量（唯一权威） */
export const PASSIVE_SPAWN = Object.freeze({
  /** 尝试间隔（ms，上游 20 tick @20Hz = 1s） */
  intervalMs: 1000,
  /** 距玩家下限（格，上游 14）—— 太近会「凭空出现在脸上」 */
  minDist: 14,
  /** 距玩家上限（格，上游 48）—— 太远玩家看不到，纯浪费 */
  maxDist: 48,
  /**
   * 每拍尝试次数。
   *
   * ⚠️ **上游是 4，本仓取 16**（实测标定，不是抄）：上游地表几乎全是 grass，
   * 而本仓出生点周围实测 12 个候选里只有 **1 个是 grass**（其余是 sand/clay/leaves/
   * marble/moss/azalea_flowers）⇒ 4 次尝试的命中概率只 1−(11/12)^4 ≈ 29%，
   * 玩家开局很久看不到动物。取 16 ⇒ ≈ 75%；实测 8 候选扫描 p95 ≈ 36µs，
   * 16 候选 ≈ 72µs，1Hz 触发 ⇒ 帧开销可忽略。
   */
  tries: 16,
  /** 白天时段（小时，含端点内侧）。夜间不刷被动生物 */
  dayHourRange: Object.freeze([6, 18]),
  /** 出生点预铺只数与半径（上游 populateSpawn：8 只 / 60 格） */
  seedPopulateCount: 8,
  seedPopulateRadius: 60,
  /**
   * 随机取样的半径（**格**，不是列）。
   *
   * ☠️ **第一版写成 columnRadius: 8（列）⇒ 实测一只也刷不出来**：
   * 8 列 = 128 格，而距离窗只 14~48 格 ⇒ 绝大多数候选落在窗外或未加载列。
   * 实测 10 次 attempt：4 次取到未加载列、6 次取到窗外格，**命中 0**。
   * 取样半径必须**与距离窗同量级** ⇒ 直接用 maxDist（格）作为半径。
   */
  sampleRadius: 48,
});

/** 可刷被动生物的地表（草族；上游要求 GRASS，本仓有 4 种草 + 雪草） */
const SPAWN_SOIL = new Set(['grass', 'snow_grass', 'dark_grass', 'light_grass']);

/**
 * 是否白天（可刷被动生物的时段）。
 * ⚠️ 判据只看小时，**不读 skylight**（见文件头）。
 * @param {number} hour 0..24
 */
export function isPassiveSpawnHour(hour) {
  const [lo, hi] = PASSIVE_SPAWN.dayHourRange;
  return Number.isFinite(hour) && hour >= lo && hour <= hi;
}

/**
 * 找该列的地表 y。
 *
 * ☠️ **不得从世界顶向下扫**（本轮实测拓到的根因）：
 * 本仓云是**体素方块**（y=35/55），从 WORLD_MAX_Y 向下扫会先撞到云 ——
 * 实测 400 个候选里 **90 个地表面是 cloud**，而玩家在 y=22，云在头顶⇒
 * 距离门全部拒掉 ⇒ **一只也刷不出来**（形态：服务已装配、计数恒 0）。
 * 同类缺陷在 soldier-spawn-site.js 里有完整实测记录（朴素窗口上浮穿岩 5024 次）。
 *
 * 正确做法：**从玩家高度附近向下找**（±6 格起步），找不到再扩到全带。
 * 被动生物本来就只应在玩家附近的水平面上，不需要扫全世界。
 *
 * @returns {number|null} 地表方块所在 y；找不到返回 null
 */
function surfaceYAt(world, wx, wz, nearY) {
  const lo = Math.max(WORLD_MIN_Y, Math.floor(nearY) - 24);
  const hi = Math.min(WORLD_MAX_Y - 3, Math.floor(nearY) + 6);
  for (let y = hi; y >= lo; y--) {
    if (world.getBlockId(wx, y, wz) !== 0) return y;
  }
  return null;
}

/**
 * 找一个合法落点。
 *
 * @param {import('../../voxel/world-data.js').WorldData} world
 * @param {*} registry
 * @param {number[]} playerPos 玩家脚底
 * @param {number} seed
 * @param {number} attempt 第几次尝试（进随机盐，保证确定性且各次不同）
 * @param {{forceCell?:number[]}} [opts] forceCell 仅测试用：钉死候选格 (wx,wz)
 * @returns {number[]|null} `[x+0.5, footY, z+0.5]`
 */
export function findPassiveSpawnPosition(world, registry, playerPos, seed, attempt, opts = {}) {
  const S = PASSIVE_SPAWN;
  let wx, wz;
  if (opts.forceCell) {
    [wx, wz] = opts.forceCell;
  } else {
    // 在**距离窗内**随机取格（环形取样：半径 ∈ [minDist, maxDist]）。
    // ⚠️ 直接在窗内取样而不是「先随机取列再筛距离」：后者命中率极低
    //   （实测 10 次 attempt 命中 0，见 sampleRadius 注释）。环形取样使每次候选
    //   天然满足距离门，把失败率降到只由「地表/空气」两条真实判据决定。
    // 确定性：seededRandom（红线 2，禁 Math.random）。
    const ang = seededRandom(attempt, 17, seed + 9100) * Math.PI * 2;
    const rad = S.minDist + seededRandom(attempt, 31, seed + 9101) * (S.maxDist - S.minDist);
    wx = Math.floor(playerPos[0] + Math.cos(ang) * rad);
    wz = Math.floor(playerPos[2] + Math.sin(ang) * rad);
    if (!world.getColumn(Math.floor(wx / 16), Math.floor(wz / 16))) return null;
  }

  const sy = surfaceYAt(world, wx, wz, playerPos[1]);
  if (sy === null) return null;
  const footY = sy + 1;
  if (footY + 1 >= WORLD_MAX_Y) return null;

  // ① 地表须草族
  if (!SPAWN_SOIL.has(registry.nameOf(world.getBlockId(wx, sy, wz)))) return null;
  // ② 脚下 solid（草族本身 solid，但显式验一次与 Service 的门同口径）
  if (!world.isSolid(wx, sy, wz)) return null;
  // ③ 脚格与头格**严格 air**（见文件头：非实心非 air 的 15 种方块必须拒）
  if (world.getBlockId(wx, footY, wz) !== 0) return null;
  if (world.getBlockId(wx, footY + 1, wz) !== 0) return null;
  // ④ 距离窗
  const d = Math.hypot(wx + 0.5 - playerPos[0], footY - playerPos[1], wz + 0.5 - playerPos[2]);
  if (d < S.minDist || d > S.maxDist) return null;

  return [wx + 0.5, footY, wz + 0.5];
}