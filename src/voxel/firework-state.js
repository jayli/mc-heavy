// src/voxel/firework-state.js — 烟花方块的状态位与发射/碰撞判定（同构纯函数）
//
// 同构层：**无 DOM、无 three、不走 Worker**（`npm run check:arch` 静态门守）。
//
// ## 状态位为什么在 meta 的 bit4
//
// `firework_block` 声明 `orientationModes:0` ⇒ 放置期**不写** meta 低 2 位（朝向），
// mesher 读 `meta & 3` 恒得 0 ⇒ 方块不会转。但**不假设低位恒 0**（栅栏注释里的同一条防御：
// 别的模块/旧存档可能写低位）⇒ 状态位避开低 2 位，取 **bit4**。
//
// ☠️ **为什么不用 bit2**：栅栏的连接掩码占 bit2~5（`mesher.js` 的 `FENCE_CONN`），
//   但那是**按几何**取的（只有 `fence` 几何读掩码），与本方块不冲突。
//   取 bit4 只是为了离低 2 位足够远、且让「低位被污染」时状态仍可读。
//
// ## 判定为什么是纯函数
//
// 「上方有没有实心方块」「这一发会不会撞到实心方块」都只读世界，不写世界 ⇒ 可纯单测。
// 真正的发射节拍与粒子在 `core/firework-system.js`（主线程装配层）。

/** 烟花开启态在 meta 里的位（bit4）。 */
export const FIREWORK_ON_BIT = 4;
/** 开启态掩码。 */
export const FIREWORK_ON_MASK = 1 << FIREWORK_ON_BIT;

/**
 * 读 meta 的烟花开启态。
 * @param {number} meta 方块 meta（`world.getBlockMeta`）
 * @returns {boolean}
 */
export function isFireworkOn(meta) {
  return ((meta || 0) & FIREWORK_ON_MASK) !== 0;
}

/**
 * 写 meta 的烟花开启态，**保留其余全部位**（低 2 位朝向、bit2~3 等）。
 * @param {number} meta @param {boolean} on @returns {number}
 */
export function setFireworkOn(meta, on) {
  const m = meta || 0;
  return on ? (m | FIREWORK_ON_MASK) : (m & ~FIREWORK_ON_MASK);
}

/** 方块名（单一权威 —— 判定与注册不得各写字符串字面量，红线 1）。 */
export const FIREWORK_BLOCK_NAME = 'firework_block';

/**
 * 该 id 是否烟花方块。
 * @param {number} id @param {ReturnType<import('./block-registry.js').createRegistry>} registry
 * @returns {boolean}
 */
export function isFireworkBlock(id, registry) {
  if (!registry || id === 0) return false;
  return id === registry.idOf(FIREWORK_BLOCK_NAME);
}

/**
 * 升空参数（冻结常量 —— 玩家可感知的手感，不得随手调）。
 *
 * `burstHeightMin/Max`：爆炸高度相对**方块自身 y** 的区间（格）。用户裁定「随机高度区间」。
 * ⚠️ **上限须留出世界顶部余量**：`WORLD_MAX_Y = 96`，方块放在 y≈60 的高山上时
 *   `60 + 32 = 92` 仍在界内；若放开上限会撞到 `getBlockId` 的越界口径（y ≥ MAX_Y → air），
 *   火箭会**穿过世界顶**再回来 —— 那不是「在既定高度爆炸」。
 */
export const FIREWORK = Object.freeze({
  /**
   * 发射间隔（秒）—— 用户裁定 2.5 秒固定。
   * ☠️ **起点是上一发的「燃爆时刻」，不是发射时刻**（用户 2026-12-06 改口径）：
   *   升空耗时 1.9~3.4s（17~31 格 ÷ 9 格每秒）本身就不短，若从发射时刻起算，
   *   实际周期会变成「升空 + 2.5s」。计时起点写在 `core/firework-system.js` 的燃爆分支。
   */
  intervalSec: 2.5,
  /** 爆炸高度下界（相对方块 y，格）。 */
  burstHeightMin: 18,
  /** 爆炸高度上界（相对方块 y，格，含）。 */
  burstHeightMax: 32,
  /**
   * 升空速度（格/秒）—— 匀速，判定简单可测。
   *
   * 用户 2026-12-06：「上升的速度稍微慢一点」⇒ 14 → **9** 格/秒。
   * 升空耗时 18~32 格 / 9 = **2.0~3.6 秒**（旧 1.3~2.3 秒），观感更从容。
   */
  ascentSpeed: 9,
  /**
   * 火箭升空尾迹的发射间距（格）。
   *
   * ☠️ **必须 ≤ 尾迹火花粒径的一半**：间距大于粒径时，相邻两粒之间出现空隙
   * ⇒ 尾迹读作一串散点（用户 2026-12-06 截图报告的缺陷）。
   * 取 0.1 格 + 粒径 0.24 格 ⇒ 相邻两粒重叠 0.14 格，读作连续。
   * ⚠️ **按「已飞过的距离」逐格发射，与帧率无关**（不按帧 —— dt 大时会漏格）。
   */
  trailSpacing: 0.1,
  /** 尾迹火花粒径（格）—— 必须 ≥ 间距的 2 倍。 */
  trailSize: 0.24,
  /**
   * 升空尾迹的**可见长度**（格）区间 —— 随机，长短错落。
   *
   * 用户 2026-12-06：「轨迹痕迹的长度有点太长了，缩短为原来的三分之一左右，
   * 轨迹的长度也可以是一个随机值，稍微长一点和稍微短一点都没事」。
   *
   * ☠️ **长度不是直接存的，而是由「火花寿命 × 升空速度」推出来的**：
   * 火花原地出生后存活 `life` 秒，期间火箭又往上飞了 `life × ascentSpeed` 格
   * ⇒ 这段就是尾迹的可见长度。所以**只改寿命**（`trailLifeMin/Max`）即可，
   * 不用同时改两处（改两处必然漂移）。
   * 旧值寿命 0.5~1.0s × 14 格/秒 = **7~14 格**（太长）；
   * 新值寿命 0.26~0.52s × 9 格/秒 = **2.3~4.7 格**（≈ 旧值的 1/3）。
   */
  trailLifeMin: 0.26,
  /** 尾迹火花寿命上界（秒）。见 `trailLifeMin`。 */
  trailLifeMax: 0.52,
  /**
   * 火箭是否算「撞到」实心方块的检测粒度（格）。
   * 每帧位移 = ascentSpeed × dt ≈ 14 × 0.016 = 0.22 格 ⇒ 1 格粒度绝不会漏判。
   */
  collisionStep: 1,
});

/**
 * 这一发该在哪一格高度爆炸（相对方块 y 的增量）。
 *
 * ☠️ **必须用调用方注入的 `rand`**：红线 2 要求同 seed 两次生成一致，但烟花是**运行时特效**
 * （不进存档、不影响地形），用 `Math.random` 合法。这里做成注入是为了**单测可钉死区间**
 * —— 直接调 `Math.random` 会让「区间断言」只能跑统计。
 *
 * @param {() => number} rand [0,1) 随机源
 * @returns {number} 相对高度增量 ∈ [burstHeightMin, burstHeightMax]
 */
export function pickBurstHeight(rand) {
  const r = Math.min(Math.max(rand(), 0), 0.999999);
  return FIREWORK.burstHeightMin
    + Math.floor(r * (FIREWORK.burstHeightMax - FIREWORK.burstHeightMin + 1));
}

/**
 * 升空尾迹火花的**寿命**（秒）—— 随机，长短错落。
 *
 * 用户 2026-12-06：「轨迹的长度也可以是一个随机值，稍微长一点和稍微短一点都没事」。
 *
 * ☠️ **可见尾迹长度 = 寿命 × `ascentSpeed`**，所以这里返回的是寿命而不是长度：
 * 调速（`ascentSpeed`）时尾迹长度会自动跟着变，**不需要同时改两处常量**
 * （两处字面量必然漂移 —— 这是本仓反复踩的形态）。
 *
 * ## ☠️ 必须**整条尾迹共用一个寿命**，不得逐粒随机
 *
 * 实测（2026-12-06）：逐粒随机寿命会让**存活集合变得不均匀** ——
 * 出生间距恒为 0.1 格（无漏撒），但每粒死亡时刻不同 ⇒ 某一瞬间活着的那些
 * 在 y 上间隔不均，实测最大空隙达 **1.0 格**（粒径 0.216）⇒ 尾迹出现瞬时缺口。
 * 「随机长度」应落在**整条尾迹**上（一发长一发短），而不是每粒各自长短。
 * @param {() => number} rand [0,1) 随机源
 * @returns {number} 寿命秒数 ∈ [trailLifeMin, trailLifeMax]
 */
export function pickTrailLife(rand) {
  const r = Math.min(Math.max(rand(), 0), 0.999999);
  return FIREWORK.trailLifeMin + r * (FIREWORK.trailLifeMax - FIREWORK.trailLifeMin);
}

/**
 * 升空尾迹的**可见长度**（格）—— 由寿命与升空速度推出（唯一权威，供测试与诊断读）。
 * @param {number} life 火花寿命（秒）
 * @returns {number} 尾迹长度（格）
 */
export function trailLengthOf(life) {
  return life * FIREWORK.ascentSpeed;
}

/**
 * 发射预检：方块正上方那一格是否是实心。
 *
 * ☠️ **判据是 `solidTable`（实心），不是 `isOpaque`** —— 用户原话「上方没有放置另外的实心方块」。
 * 两者刻意不同（同梯子的墙判据 `isSolid` vs 火把的 `isOpaque`）：
 * 玻璃（`transparent` + solid）是实心的，**要挡住**烟花；树叶（cutout + opaque）不实心
 * 则**不挡**（与雨天的遮挡口径同理，但这里只判实心，不引入 `rain-shelter` 那套）。
 *
 * @param {{getBlockId:(x:number,y:number,z:number)=>number}} world
 * @param {ReturnType<import('./block-registry.js').createRegistry>} registry
 * @param {number} x @param {number} y @param {number} z 烟花方块坐标
 * @returns {boolean} true = 上方实心（**不能发射**）
 */
export function isBlockedAbove(world, registry, x, y, z) {
  const id = world.getBlockId(x, y + 1, z);
  if (id === 0) return false;
  return registry.solidTable[id] === 1;
}

/**
 * 火箭升空到 `targetY` 的过程中，是否会撞到实心方块；撞到则给出碰撞那一格的 y。
 *
 * 逐格扫描 `[fromY, targetY]`（不含 `fromY` 自身 —— 那是方块自己的格）。
 * ☠️ **逐格而非按帧位移扫**：帧率波动会让「按帧扫」漏判（dt 大时一步跨过多格），
 *   而逐格扫描与帧率无关 ⇒ 判据可测且恒定。
 *
 * @param {{getBlockId:(x:number,y:number,z:number)=>number}} world
 * @param {ReturnType<import('./block-registry.js').createRegistry>} registry
 * @param {number} x @param {number} z
 * @param {number} fromY 火箭当前所在格（方块 y+1）
 * @param {number} targetY 目标爆炸格（相对高度已加过方块 y）
 * @returns {number|null} 碰撞格的 y；一路通畅 → null
 */
export function findBlockingY(world, registry, x, z, fromY, targetY) {
  const lo = Math.min(fromY + 1, targetY);
  const hi = Math.max(fromY + 1, targetY);
  for (let y = lo; y <= hi; y++) {
    const id = world.getBlockId(x, y, z);
    if (id !== 0 && registry.solidTable[id] === 1) return y;
  }
  return null;
}
