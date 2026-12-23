// src/core/game/bootstrap.js — 启动期的两个模块级纯函数（拆自 core/game.js 头部）。
//
// ⚠️ **为什么不留在 game.js**：`_initWorldStream`（game/init-world.js）在恢复存档时要用
// 这两个函数，而 `game/*.js` 不得 import `game.js`（会成环 + 模块求值期 TDZ）。
// 抽成独立模块后 game.js 与 init-world.js 都单向 import 它。

import { WORLD_MAX_Y, WORLD_MIN_Y } from '../../voxel/constants.js';

/**
 * 校验存档里的玩家位置（`meta.playerPos`）。
 *
 * 只认「三个有限数 + y 在世界高度范围内」—— 坏存档（手改 / 旧版本 / 写入时被中止的
 * 不完整行）不得把玩家放到 NaN 或世界外（与 `markedPosition()` / `teleportToSpawn()` 的
 * 同一防御口径）。非法 → 返回 null，调用方回落 City 出生点（旧存档自然兼容，
 * 无需 settingsVersion 式迁移）。
 * @param {unknown} pos
 * @returns {[number, number, number]|null}
 */
export function validPlayerPos(pos) {
  if (!Array.isArray(pos) || pos.length !== 3) return null;
  if (!pos.every((v) => Number.isFinite(v))) return null;
  if (pos[1] < WORLD_MIN_Y || pos[1] > WORLD_MAX_Y) return null;
  return [pos[0], pos[1], pos[2]];
}

/** 随机世界 seed（M3-4 新世界）：24bit 正整数，避开 0（noise 退化）与负值 */
export function randomSeed() {
  return 1 + Math.floor(Math.random() * 0xFFFFFF);
}
