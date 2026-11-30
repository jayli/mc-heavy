// src/entities/zombie-nests/nest-config.js — M7：巢穴冻结玩法数据（M7 规格 §2）
//
// 同构层：**无 DOM、无 three、不新增 Worker**（`npm run check:arch` 静态门守）。
// 本文件是巢穴玩法数值的**唯一权威** —— service / controller / 测试都从这里派生，
// 不得各自写字面量（红线 1：同一事实的多个副本会漂移）。数值逐项对齐 mc-lite
// （`ZombieNest.js` 实测读源，非推断）。

/** 巢穴玩法数据 */
export const NEST = Object.freeze({
  /** 全局最多 8 个巢穴（mc-lite 同口径）。跨 column 卸载与重启仍有效 —— 靠 edits store 枚举锚点 */
  maxNests: 8,
  /** 刷怪尝试间隔 8 秒（mc-lite `spawnInterval`）。满额或无合法位置仍写回 lastSpawnAt，避免每帧重试 */
  spawnIntervalMs: 8000,
  /**
   * 刷怪扫描偏移（mc-lite `spawnOffsets` 顺序照搬）：先四个距离 3 的正交偏移，
   * 再四个距离 2√2 的对角偏移。**顺序固定** —— 首个合法位置即选中，改顺序会改变刷怪点分布。
   */
  spawnOffsets: Object.freeze([
    { x: 0, z: 3 }, { x: 3, z: 0 }, { x: 0, z: -3 }, { x: -3, z: 0 },
    { x: 2, z: 2 }, { x: 2, z: -2 }, { x: -2, z: 2 }, { x: -2, z: -2 },
  ]),
  /** 每个偏移按 dy = 3..-2 降序尝试，合计**六层**（mc-lite 同口径）。不是笼统的「半径 3 / 五层」 */
  spawnDyTop: 3,
  spawnDyBottom: -2,
  /**
   * 产出类型的**交替序列**（士兵 Epic，用户 2026-11-24：「丧尸和 soldier 可以间隔生成」）。
   *
   * ⚠️ **顺序是载荷性的**：首项是 soldier ⇒ 新放下的巢穴第一次先出士兵。
   * ⚠️ **满额回落不改序列**：首选类型 spawn 返回 null 时试另一种，
   * 但 `_spawnIndex` **只在真的产出一只后推进**（否则满额时会空转推进，恢复后节奏错乱）。
   * ⚠️ controller 未注入 `soldiers` 时退化为只产丧尸（既有 fixture 零回归）。
   */
  spawnOrder: Object.freeze(['soldier', 'zombie']),
  /**
   * 每产出 N 只**丧尸**后，下一拍插一只苦力怕（用户 2026-11-30：
   * 「丧尸巢穴里，平均每生成五个丧尸，就生成一个苦力怕」）。
   *
   * ⚠️ **实现是旁路计数器，不是把 creeper 加进 `spawnOrder`**：
   *   后者是严格轮转，加第三项会把士兵/丧尸各自的产出频率**稀释成 2/3**，
   *   而上方 `spawnOrder` 的顺序是载荷性的（既有 spec 钉着）。旁路只在「第 N+1 次产出」
   *   这一个点替换类型，**士兵的每一次产出逐位不变**。
   *
   * ⚠️ **只数丧尸，不数士兵**；苦力怕满额时回落产丧尸且**计数不清零**
   *   （照 `_spawnIndex` 的「只在真产出后推进」口径）。
   */
  creeperEveryNZombies: 5,
});

/** 受控创造模式选择入口的物品名（M7 规格 §2：不扩展 Hotbar/Inventory Epic） */
export const NEST_ALIAS_BLOCK = 'zombie_nest_alias_block';
