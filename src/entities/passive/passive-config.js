// src/entities/passive/passive-config.js — 被动生物（猪/牛/羊）玩法常量（批次二）
//
// 上游：~/ttt/mc/Minecraft-by-fable-5（MineJS，MIT）`Ent.SPECIES` 的 pig/cow/sheep。
// **只提取数值与行为语义，不搬架构**（它把 species 表与物理/AI 混在一个 IIFE 里）。
//
// Worker 同构层（红线 8）：无 DOM、无 three。
//
// ⚠️ **本轮不做掉落物**（用户裁定只做方块本体）：猪牛羊被打死只倒地 + 碎块爆散，
// 不掉肉/皮革/羊毛。不要凭直觉「补齐」掉落表。

/** 实体类型名（EntityManager 注册键，与 SOLDIER_TYPE 同手法） */
export const PASSIVE_TYPE = 'passive';

/** 三种被动生物的体型与血量（上游标定，逐项对齐） */
export const PASSIVE_SPECIES = Object.freeze({
  pig: Object.freeze({ width: 0.45, height: 0.9, health: 10, speed: 1.6 }),
  cow: Object.freeze({ width: 0.45, height: 1.4, health: 10, speed: 1.5 }),
  sheep: Object.freeze({ width: 0.45, height: 1.3, health: 8, speed: 1.5 }),
});

export const PASSIVE_SPECIES_NAMES = Object.freeze(Object.keys(PASSIVE_SPECIES));

/** 被动生物玩法常量（唯一权威） */
export const PASSIVE = Object.freeze({
  /**
   * 同时存活上限（上游 passives < 10）。
   * ⚠️ **判定只数活着的**：留尸期实体仍在 EntityManager 里，用 `entities.count()`
   * 会把尸体算进去 ⇒ 打死一只后不再补（士兵 Epic 实测踩过）。
   */
  maxAlive: 10,
  /**
   * 死后留尸时长（秒）。照 `SOLDIER.deadLingerSeconds` 同口径 ——
   * 倒地动画要 0.55s，留 1.2s 让玩家看清「它倒了」再消失。
   */
  deadLingerSeconds: 1.2,
  /** 倒地动画时长（秒，照 soldier-renderer 的 0.55s smoothstep） */
  deathTiltSeconds: 0.55,
  /** 远距回收阈值（格，上游 hostiles 60 格同口径） */
  despawnDistance: 60,
  /** 受击红闪时长（ms，与 ZOMBIE_FLASH_MS 同值） */
  flashMs: 200,
  /** 逃跑持续（秒，上游 fleeT = 90 tick ÷ 20Hz = 4.5s） */
  fleeSeconds: 4.5,
  /** 逃跑速度倍率（上游 speed × 1.5） */
  fleeSpeedMult: 1.5,
  /** wander 目标半径区间（格，上游 3 + rand × 7） */
  wanderRadiusMin: 3,
  wanderRadiusRange: 7,
  /** wander 目标保持时长区间（秒，上游 80 + rand × 100 tick ÷ 20） */
  wanderHoldMin: 4,
  wanderHoldRange: 5,
  /** 停下不动的时长区间（秒，上游 30 + rand × 80 tick ÷ 20） */
  idleMin: 1.5,
  idleRange: 4,
  /** 到达目标的判定半径（格，上游 0.8） */
  arriveRadius: 0.8,
  /** wander 巡航速度倍率（上游 speed × 0.5） */
  wanderSpeedMult: 0.5,
  /** 悬崖探针：前伸距离（格，上游 0.9） */
  cliffProbeForward: 0.9,
  /** 悬崖探针：向下探几格（上游 gy 0..−3） */
  cliffProbeDown: 3,
  /** 转向速率（rad/步，上游 turnToward rate 0.25） */
  turnRate: 0.25,
  /** 重力（与丧尸/士兵同口径，用共用物理） */
  gravity: -26,
  /** 自动上台阶上限（格，与玩家 MAX_STEP 同口径） */
  maxStep: 1.0,
  /** 水平加速度（上游 onGround ? 8 : 2） */
  accelGround: 8,
  accelAir: 2,
  /**
   * 用手摸的交互射程（格）。**用户 2026-12-03 裁定取 10**（不是原版交互距离）。
   * 消费方：`Player._raycastPassive()` 拿它做 `EntityManager.raycast` 的 maxDist ——
   * 超距实体根本不返回，不是「返回了再判距离」（与武器 entityRange 同口径）。
   */
  touchRange: 10,
  /**
   * 摸一下的推开距离（格）。用户原话「朝向十字准心的方向移动 1 个格的位置」。
   * ☠️ **与剑的 `knockbackDistance`（0.9）刻意不同**：那是武器 catalog 的值，
   *    本项是交互反馈，两个语义各自持有常量（不互相 import）。
   */
  touchDistance: 1.0,
});