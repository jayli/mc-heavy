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
  turnRate: 0.25,
  /** 死后不留尸（自爆即消失；被武器打死也立即 despawn，与丧尸同口径） */
  deadLingerSeconds: 0,
});