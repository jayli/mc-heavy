// src/entities/passive/passive-agent.js — 被动生物决策（wander / flee / 悬崖检查）
//
// 上游：MineJS `Ent.mobTick` 的 passive 分支。**只提取行为语义**。
// Worker 同构层（红线 8）：无 DOM、无 three、不自建 Worker。
//
// ## 与丧尸/士兵的本质差别
//
// 它们**不索敌、不攻击、不寻路**：只有「闲逛」与「被打后反向逃跑」两态。
// 故不需要 PathCache / A* / LOS —— 那些是敌对 AI 的机件，搬过来是纯负担。
//
// ## 悬崖检查为什么必需（上游 careful 分支）
//
// 被动生物会在 wander 时随机取 3~10 格外的目标，那条直线常穿过崖边。
// 没有探针它们会一路走下悬崖摔死（本仓无摔落伤害，于是永远掉在坑底出不来）。
// 判据：前伸 0.9 格处向下探 3 格，全空 ⇒ 本步不前进。
import { PASSIVE, PASSIVE_SPECIES } from './passive-config.js';
import { WORLD_MIN_Y } from '../../voxel/constants.js';

/** 角度归一到 (−π, π] */
function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}

/** 朝目标角转向，单步限幅（上游 turnToward） */
function turnToward(cur, target, rate) {
  const d = wrapAngle(target - cur);
  return cur + Math.max(-rate, Math.min(rate, d));
}

/**
 * 前方是否有地面（悬崖探针）。
 * @param {object} world @param {number[]} pos 脚底 @param {number} yaw
 * @returns {boolean} true = 有地面可走
 */
function groundAhead(world, pos, yaw) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const ax = Math.floor(pos[0] + fx * PASSIVE.cliffProbeForward);
  const az = Math.floor(pos[2] + fz * PASSIVE.cliffProbeForward);
  const baseY = Math.floor(pos[1]);
  for (let gy = 0; gy >= -PASSIVE.cliffProbeDown; gy--) {
    const y = baseY + gy - 1;
    if (y < WORLD_MIN_Y) break;
    if (world.isSolid(ax, y, az)) return true;
  }
  return false;
}

/**
 * 单步决策（纯函数：返回新 state，不改入参）。
 *
 * @param {object} state 见 passive-system 的 createState
 * @param {number} dt 秒
 * @param {{world:object, nowMs:number, rng?:()=>number, playerPosition?:number[]}} ctx
 * @returns {object} 新 state
 */
export function passiveAgentUpdate(state, dt, ctx) {
  const { world, nowMs } = ctx;
  const rng = ctx.rng ?? Math.random;
  const spec = PASSIVE_SPECIES[state.species] ?? PASSIVE_SPECIES.pig;
  const next = { ...state };

  // 死亡：清零水平意图（尸体只受重力），deadT 由 Service 推进
  if (next.dead) {
    next.velocity = [0, next.velocity[1], 0];
    return next;
  }

  const fleeing = nowMs < next.fleeUntil;
  next.mode = fleeing ? 'flee' : 'wander';

  let moveYaw = next.yaw;
  let speed = 0;

  if (fleeing) {
    // 逃跑：沿记下的 fleeDir 反向跑（上游 moveYaw = atan2(−fleeDir[0], −fleeDir[1])）
    const [fdx, fdz] = next.fleeDir ?? [0, 0];
    if (fdx !== 0 || fdz !== 0) {
      moveYaw = Math.atan2(-fdx, -fdz);
      speed = spec.speed * PASSIVE.fleeSpeedMult;
    }
  } else {
    // wander：目标过期则重新决策（取新目标或停下）
    if (nowMs >= next.wanderUntil) {
      if (rng() < 0.45 || !next.onGround) {
        next.wanderTarget = null;
        next.wanderUntil = nowMs + (PASSIVE.idleMin + rng() * PASSIVE.idleRange) * 1000;
      } else {
        const a = rng() * Math.PI * 2;
        const r = PASSIVE.wanderRadiusMin + rng() * PASSIVE.wanderRadiusRange;
        next.wanderTarget = [next.position[0] + Math.cos(a) * r, next.position[1], next.position[2] + Math.sin(a) * r];
        next.wanderUntil = nowMs + (PASSIVE.wanderHoldMin + rng() * PASSIVE.wanderHoldRange) * 1000;
      }
    }
    const t = next.wanderTarget;
    if (t) {
      const dx = t[0] - next.position[0], dz = t[2] - next.position[2];
      if (Math.hypot(dx, dz) < PASSIVE.arriveRadius) {
        next.wanderTarget = null;
      } else {
        moveYaw = Math.atan2(-dx, -dz);
        speed = spec.speed * PASSIVE.wanderSpeedMult;
      }
    }
  }

  next.yaw = turnToward(next.yaw, moveYaw, PASSIVE.turnRate);

  // 悬崖检查：只在「打算移动 + 站在地面」时判（空中不需要）
  let blocked = false;
  if (speed > 0 && next.onGround && world) {
    blocked = !groundAhead(world, next.position, next.yaw);
  }

  const accel = next.onGround ? PASSIVE.accelGround : PASSIVE.accelAir;
  const k = Math.min(1, accel * dt);
  if (speed > 0 && !blocked) {
    const fx = -Math.sin(next.yaw), fz = -Math.cos(next.yaw);
    next.velocity = [
      next.velocity[0] + (fx * speed - next.velocity[0]) * k,
      next.velocity[1],
      next.velocity[2] + (fz * speed - next.velocity[2]) * k,
    ];
  } else {
    // 停下/崖边：水平速度直接归零（不是衰减 —— 崖边必须立刻停，否则会滑出去）
    next.velocity = [0, next.velocity[1], 0];
  }
  return next;
}