// src/entities/creeper/creeper-config.js — 苦力怕玩法常量（批次二 Task 5）
//
// 上游：MineJS `Ent.SPECIES.creeper` + `mobTick` 的 creeper 分支。
// Worker 同构层（红线 8）：无 DOM、无 three。
//
// ⚠️ **本轮不做嘶嘶声**：`assets/sounds/` 实测无 hiss/fuse/creeper 类素材，
// 按用户「音效不烘焙、优先用现成文件」裁定不新增。只保留视觉引信（膨胀 + 闪白）。
// ⚠️ **爆炸复用既有 TNT 口径**（3×3×3 破坏 + 5×5×5 连锁），不单独标定 power=3。
// 这是我的决定：最省且与既有爆炸去重集合一致；若用户实玩觉得太大再单独标定。

/** 实体类型名 */
export const CREEPER_TYPE = 'creeper';

/** 苦力怕常量（唯一权威） */
export const CREEPER = Object.freeze({
  width: 0.3,
  height: 1.6,
  health: 20,
  speed: 2.4,
  /**
   * 同时存活上限（独立计数，不与丧尸/士兵共享）。
   *
   * 用户 2026-11-30：「增加一个苦力怕的数量上限限制，最多 20 个」
   * ⇒ 与丧尸 `ZOMBIE.maxActive = 20` 同口径（上游敌对总 12，本仓有意偏离）。
   *
   * ⚠️ **渲染池容量从它派生**（`creeper-renderer.js` 的 `maxActive` 默认值）——
   *   只改这里不同步渲染器会让第 7~20 只拿不到渲染槽位，
   *   形态是「计数对但看不见」。现渲染器已读同一个常量，改这一处即可。
   */
  maxAlive: 20,
  /** 引信时长（秒，上游 30 tick @20Hz = 1.5s） */
  fuseSeconds: 1.5,
  /** 起引信距离（格，上游 2.6） */
  fuseTriggerDist: 2.6,
  /**
   * 离开后引信衰减倍率。
   * 上游 `fuse = max(0, fuse − 2)` 而每 tick +1 ⇒ 衰减是**增速的 2 倍**。
   */
  fuseDecayMult: 2,
  /** 膨胀幅度（上游 swellS = 1 + swell × 0.12） */
  swellScale: 0.12,
  /** 索敌距离（格，上游 pd < 16 进 aggro） */
  aggroDist: 16,
  /** 放弃索敌距离（格，上游 pd > 28） */
  deaggroDist: 28,
  /** 受击红闪时长（ms，与丧尸/被动生物同值） */
  flashMs: 200,
  /** 远距回收（格） */
  despawnDistance: 60,
  gravity: -26,
  maxStep: 1.0,
  accelGround: 8,
  accelAir: 2,
  /** 死后不留尸（自爆即消失；被武器打死也立即 despawn，与丧尸同口径） */
  deadLingerSeconds: 0,
});

/**
 * 苦力怕 AI 参数（v3.61，用户 2026-11-30：「方向判断完全按照丧尸的来做」）。
 *
 * 复用范围（用户裁定）：**只搬方向判断三层**（A\* 绕墙 / 8 向贴墙滑行 /
 * 1.2 格局部避让 + 转身限速），**不搬行为层**（犹豫/后退/徘徊）、**不搬排斥力**。
 *
 * ☠️ 不搬行为层的两条硬理由（不是省事）：
 * ① 它输出的是**速度倍率**（巡航 0.92~1.0 / 后退 0.55 / 徘徊 0.45），搬过来速度就不再是
 *   恒定 2.4，直接违背用户「行动速度还是跟现在苦力怕一样」；
 * ② 它的卡住判据是「1.5s 窗口净位移 < 0.35 格」，而苦力怕**起引信后必须站定 1.5s**
 *   （`fuseTriggerDist` 2.6 > 丧尸 `arriveDistance` 1.5，到达门挡不住）⇒ 会被判「卡住」
 *   而后退，引信随之衰减 ⇒ **自爆机制被破坏**。
 */
export const CREEPER_AI = Object.freeze({
  /** 导航拍周期（秒）= 20Hz，与丧尸 `ZOMBIE.aiPeriod` 同值（不新开节流） */
  navPeriod: 0.05,
  /**
   * 「路径偏差多大才值得跑 A\*」阈值（度）—— 与士兵/守卫的 `PATH_DEVIATION_EPS` 同值。
   * ⚠️ **取 ~5° 而不是 0**：`steerIntentAabb` 在 0° 通行时逐位原样返回，但 atan2 与
   * 归一化的浮点残渣会让偏差恒微正 ⇒ 写 0 会让开阔地也每拍跑 A\*（2401 格）。
   */
  pathDeviationDeg: 5,
  /**
   * 转身限速（度/秒）—— 与丧尸 `ZOMBIE_BEHAVIOR.turnRateDegPerSec` 同值。
   *
   * ☠️ **它替掉了旧的 `CREEPER.turnRate: 0.25`（rad/步）**：那个值不乘 dt，
   * 120Hz 下转身速度是 60Hz 的两倍（帧率相关的静默缺陷）。改成 °/s × dt 后与帧率无关。
   */
  turnRateDegPerSec: 540,
});

/**
 * 局部避障与 8 向滑行的偏角档位 —— **必须与丧尸 `ZOMBIE_STEERING` 同值**。
 *
 * 这些档位是**角度**，与实体宽度无关；另标一套会让「两个地面实体绕同一堆墙时
 * 走出不同路径」—— 那正是探针漂移的形态（红线 1）。苦力怕半宽 0.3 与丧尸逐位相同，
 * 只有高度 1.6 vs 1.8（那一份差别由 `box.height` 表达，不靠改档位）。
 *
 * ⚠️ **已知取舍（记录，不是缺陷）**：`probeDistance` 同为 1.2 格，而苦力怕速度 2.4
 * ⇒ 前瞻时间是 0.5s（丧尸 1s）。几何路径与拐点一致，只是反应早半秒。
 * 用户要的是「方向判断完全按丧尸」，故取同值不缩放。
 */
export const CREEPER_STEERING = Object.freeze({
  probeDistance: 1.2,
  anglesDeg: Object.freeze([22.5, 45, 67.5, 90]),
});
