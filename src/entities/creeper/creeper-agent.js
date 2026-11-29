// src/entities/creeper/creeper-agent.js — 苦力怕决策（索敌 / 引信 / 膨胀）
//
// 上游：MineJS `Ent.mobTick` 的 creeper 分支。Worker 同构层（红线 8）。
//
// ## 与丧尸的差别
//
// 它**不近战扣血**，而是靠近后站定膨胀 1.5s 然后自爆。故：
//   · 引信期间水平速度必须**归零**（站定膨胀，上游 moveSpeed = 0）；
//   · 离开距离后引信**衰减而非清零**（上游每 tick −2，是增速的 2 倍）——
//     清零会让「贴一下就跑」永远炸不了，衰减保留了「反复贴近会累积」的压迫感。
import { CREEPER } from './creeper-config.js';

function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}
function turnToward(cur, target, rate) {
  const d = wrapAngle(target - cur);
  return cur + Math.max(-rate, Math.min(rate, d));
}

/**
 * 单步决策（纯函数）。
 * @param {object} state @param {number} dt 秒
 * @param {{world:object, nowMs:number, playerPosition?:number[]}} ctx
 */
export function creeperAgentUpdate(state, dt, ctx) {
  const next = { ...state };
  if (next.dead || next.exploded) {
    next.velocity = [0, next.velocity[1], 0];
    return next;
  }
  const player = ctx.playerPosition;
  const step = Number.isFinite(dt) ? dt : 0;

  let dist = Infinity;
  if (Array.isArray(player)) {
    dist = Math.hypot(
      player[0] - next.position[0],
      player[1] - next.position[1],
      player[2] - next.position[2],
    );
  }

  // ---- 引信 ----
  if (dist < CREEPER.fuseTriggerDist) {
    next.fuse = Math.min(CREEPER.fuseSeconds, next.fuse + step);
  } else if (next.fuse > 0) {
    next.fuse = Math.max(0, next.fuse - step * CREEPER.fuseDecayMult);
  }
  next.swell = Math.min(1, next.fuse / CREEPER.fuseSeconds);
  if (next.fuse >= CREEPER.fuseSeconds) next.exploded = true;

  // ---- 移动 ----
  // 引信期间站定（上游 moveSpeed = 0）；否则索敌追击
  const fusing = next.fuse > 0;
  let speed = 0;
  if (!fusing && dist < CREEPER.aggroDist && Array.isArray(player)) {
    const dx = player[0] - next.position[0], dz = player[2] - next.position[2];
    next.yaw = turnToward(next.yaw, Math.atan2(-dx, -dz), CREEPER.turnRate);
    speed = CREEPER.speed;
  }
  const accel = next.onGround ? CREEPER.accelGround : CREEPER.accelAir;
  const k = Math.min(1, accel * step);
  if (speed > 0) {
    const fx = -Math.sin(next.yaw), fz = -Math.cos(next.yaw);
    next.velocity = [
      next.velocity[0] + (fx * speed - next.velocity[0]) * k,
      next.velocity[1],
      next.velocity[2] + (fz * speed - next.velocity[2]) * k,
    ];
  } else {
    next.velocity = [0, next.velocity[1], 0];
  }
  return next;
}