// src/entities/creeper/creeper-agent.js — 苦力怕决策（索敌 / 引信 / 膨胀 / 方向判断）
//
// 上游：MineJS `Ent.mobTick` 的 creeper 分支。Worker 同构层（红线 8）。
//
// ## 与丧尸的差别
//
// 它**不近战扣血**，而是靠近后站定膨胀 1.5s 然后自爆。故：
//   · 引信期间水平速度必须**归零**（站定膨胀，上游 moveSpeed = 0）；
//   · 离开距离后引信**衰减而非清零**（上游每 tick −2，是增速的 2 倍）——
//     清零会让「贴一下就跑」永远炸不了，衰减保留了「反复贴近会累积」的压迫感。
//
// ## 方向判断复用丧尸（v3.61，用户 2026-11-30：「行动方向的判断就完全按照丧尸的来做」）
//
// 本层只接**第④层**（`steerIntentAabb`，最后 1.2 格精细避让）+ 转身限速；
// 第①②层（A\* 绕墙 + 8 向贴墙滑行）在 `CreeperService.stepNavigation`（它们需要跨帧状态
// 与节流，而 Agent 的契约是「只读 state + ctx、返回全新 state」）—— 与士兵/焰魔/守卫同分工。
//
// ⚠️ **不搬丧尸行为层**（犹豫/后退/徘徊）：它输出速度倍率会破坏「速度恒 2.4」，
// 且会把「引信期站定 1.5s」误判成卡住而后退 ⇒ 引信衰减 ⇒ 自爆机制被破坏。
// 详见 `creeper-config.js` 的 `CREEPER_AI` 注释。
import { CREEPER, CREEPER_AI, CREEPER_STEERING } from './creeper-config.js';
import { steerIntentAabb } from '../zombies/zombie-navigation.js';
import { steerYawLimited } from '../zombies/zombie-behavior.js';
import { ZOMBIE_MOVING_EPSILON } from '../zombies/zombie-config.js';

/**
 * 苦力怕体型的局部避让（丧尸 `steerIntent` 的苦力怕参数薄包装）。
 *
 * 实现只有一份（`zombie-navigation.js` 的 `steerIntentAabb`，红线 1），
 * 本函数只持有「苦力怕那一组 box 参数」。导出只为单测能直接验它与丧尸同方向。
 *
 * @param {{world: object, position: number[], vx: number, vz: number}} p
 * @returns {{vx: number, vz: number, blocked: boolean}}
 */
export function creeperSteerIntent({ world, position, vx, vz }) {
  return steerIntentAabb({
    world, position, vx, vz,
    halfWidth: CREEPER.width,
    height: CREEPER.height,
    maxStep: CREEPER.maxStep,
    steering: CREEPER_STEERING,
  });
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
    next.needsPath = false;
    return next;
  }
  const player = ctx.playerPosition;
  const step = Number.isFinite(dt) ? dt : 0;
  const world = ctx.world;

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

  // ---- 移动意图 ----
  // 引信期间站定（上游 moveSpeed = 0）；否则索敌追击
  const fusing = next.fuse > 0;
  let speed = 0;
  let wantVx = 0, wantVz = 0;
  if (!fusing && dist < CREEPER.aggroDist && Array.isArray(player)) {
    const dx = player[0] - next.position[0], dz = player[2] - next.position[2];
    const hl = Math.hypot(dx, dz);
    if (hl > 1e-6) { wantVx = dx / hl; wantVz = dz / hl; }
    speed = CREEPER.speed;
  }

  // ---- 方向判断（复用丧尸第④层）+ 是否需要 A* ----
  next.needsPath = false;
  let dirX = wantVx, dirZ = wantVz;
  if (world && speed > 0 && (wantVx !== 0 || wantVz !== 0)) {
    const steered = creeperSteerIntent({
      world, position: next.position,
      vx: wantVx * speed, vz: wantVz * speed,
    });
    if (steered.blocked) {
      next.needsPath = true;
      dirX = 0; dirZ = 0;
    } else {
      const sl = Math.hypot(steered.vx, steered.vz);
      if (sl > 1e-9) {
        dirX = steered.vx / sl; dirZ = steered.vz / sl;
        // 偏差判据：被障碍逼偏超阈值才值得跑 A*（开阔地 0° 分支逐位原样返回 ⇒ 偏差 0）
        const cos = Math.max(-1, Math.min(1, wantVx * dirX + wantVz * dirZ));
        if (Math.acos(cos) > CREEPER_AI.pathDeviationDeg * Math.PI / 180) next.needsPath = true;
      }
    }
  }
  // 寻路方向优先（Service 上一拍写好的 navDir）—— 与士兵/焰魔/守卫同口径
  if (next.needsPath && Array.isArray(next.navDir) && speed > 0) {
    const nl = Math.hypot(next.navDir[0], next.navDir[1]);
    if (nl > 1e-9) { dirX = next.navDir[0] / nl; dirZ = next.navDir[1] / nl; }
  }

  // ---- 朝向（限速）----
  // ⚠️ **yaw 约定保持苦力怕现有的 `atan2(-dx,-dz)`**（前向 = `(-sin yaw, -cos yaw)`），
  // 与丧尸的 `atan2(vx,vz)` 差 π。改约定会把贴图朝向整体翻转 —— 只复用限速纯函数。
  // ⚠️ 静止时不转（与丧尸 setIntent 同口径）：零速度不该把朝向清零。
  const intentMoving = Math.hypot(dirX, dirZ) > ZOMBIE_MOVING_EPSILON;
  if (intentMoving) {
    next.yaw = steerYawLimited(
      next.yaw, Math.atan2(-dirX, -dirZ),
      CREEPER_AI.turnRateDegPerSec * Math.PI / 180 * step,
    );
  }

  const accel = next.onGround ? CREEPER.accelGround : CREEPER.accelAir;
  const k = Math.min(1, accel * step);
  if (speed > 0 && intentMoving) {
    // 沿**当前朝向**前进（与改动前同口径：转向未完成时走弧线而不是横移）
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