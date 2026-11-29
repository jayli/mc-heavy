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
  /** 同时存活上限（与丧尸共享敌对语义，但独立计数；上游敌对总 12） */
  maxAlive: 6,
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