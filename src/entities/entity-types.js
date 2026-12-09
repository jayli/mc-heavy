// src/entities/entity-types.js — M5：实体类型定义与 state 校验 helper
//
// 同构层：**无 DOM、无 three、不新增 Worker**（M5 规格 §2；`npm run check:arch` 静态门守）。
// definition 只提供纯函数 create/update/raycastAabb/serialize/deserialize —— 渲染层与
// Scheduler 都只经 EntityManager 消费这些函数，不得持有第二份实体逻辑。
//
// M5 只交付 `probe` 一种类型（render contract fixture / 单测载体）：M6 丧尸、炮塔弹丸、
// 矿车各自注册自己的 definition，不在本文件里预埋玩法。
import { columnKeyAt } from '../voxel/constants.js';

/** probe 的 AABB（相对 state.position 的局部偏移）：0.6×1.8×0.6 的人形盒 */
export const PROBE_AABB = Object.freeze({
  min: Object.freeze([-0.3, 0, -0.3]),
  max: Object.freeze([0.3, 1.8, 0.3]),
});

/**
 * 「哪些实体类型可被武器 / 炮塔弹丸击中」的**唯一权威**（v2.41 祭坛飞龙）。
 *
 * 三个消费方都从它派生（红线 1：各写一份会漂移出「枪打得到但炮塔打不到」的撕裂语义）：
 *  ① `weapon-controller.js` 的实体射线 predicate（经 Game 注入的 `isHittable`）；
 *  ② `projectile-system.js` 的弹丸命中 predicate（同层 import）；
 *  ③ `turret-system.js` 的索敌目标集合（由 Game 构造 `targets` 时决定放谁进去）。
 *
 * ⚠️ **加新的可击中实体类型时只改这一处**。⚠️ 弹丸（`projectile`）与矿车（`minecart`）
 * **刻意不在里面**：弹丸互相命中会连锁误伤，矿车是玩家资产不是敌对目标。
 *
 * v2.55 加 `ignis`（焰魔）：它**应该**可被武器与炮塔击中（用户可建炮塔助战），
 * 故加入本表即可 —— `turret-system.js` 会自动开始索敌它（消费同一份表）。
 *
 * 本次加 `guardian`（末影守卫）：同理可被武器/炮塔击中。
 * ⚠️ **光加本表不够**：本表只管「能不能被打中」，**炮塔索敌是另一份清单**
 *（`game.js` 的 `_runTurretAi` 构造 `targets`）—— 两处都要加，否则炮塔看不见守卫。
 *
 * 士兵 Epic（2026-11-24）加 `soldier`：用户要「被机枪/散弹枪/刀/卡宾枪等现有武器击伤，
 * 包括 tnt」。⚠️ **TNT 是第三份清单**（`_damageEntitiesInRadius` 原本只遍历丧尸），
 * 必须同时改那里，否则形态是「枪打得到而 TNT 炸不到」。
 */
export const WEAPON_HITTABLE_TYPES = Object.freeze(['zombie', 'dragon', 'ignis', 'guardian', 'soldier', 'passive', 'creeper']);

/**
 * 「徒手能打得到哪些实体类型」的**唯一权威**（2026-12-09 用户：「手臂击打丧尸 / 苦力怕 /
 * soldier」）。
 *
 * ## 与 `WEAPON_HITTABLE_TYPES` 的关系
 *
 * **不是它的子集，而是一份独立清单** —— 两个语义不同：
 *   · `WEAPON_HITTABLE_TYPES` 答「哪些类型**可以被武器/炮塔/TNT 击中**」；
 *   · 本表答「**徒手左键**打得到谁」。
 *
 * ☠️ **不得改成从 `WEAPON_HITTABLE_TYPES` 过滤**（那会把飞龙/焰魔/守卫/小动物一起放进来）：
 *   · 被动生物（`passive`）**刻意不在本表** —— 徒手左键命中它是**摸**（推 1 格、不扣血、
 *     不逃跑，见 `Game.touchPassive`），不是打；两者语义不同，混在一张表里必然要写
 *     「如果是 passive 就跳过伤害」的条件分支；
 *   · 三个 Boss（`dragon` / `ignis` / `guardian`）用户本轮**没有要求**，徒手打 Boss
 *     每次只扣 1 血本身也没有意义（焰魔 3500 血）。
 *
 * ⚠️ **与摸动物共用同一条射线**：`Player._raycastArmPunch()` 与 `_raycastPassive()`
 * 都调 `EntityManager.raycast`，本表只作 predicate —— 实体命中的唯一入口仍是它（红线 6）。
 */
export const ARM_HITTABLE_TYPES = Object.freeze(['zombie', 'creeper', 'soldier']);

/**
 * 「镐子能 touch 到哪些实体类型」的**唯一权威**（2026-12-09 用户第二轮裁定）。
 *
 * ## 与 `ARM_HITTABLE_TYPES` / `WEAPON_HITTABLE_TYPES` 的关系
 * 三张表答三个不同的问题：
 *   · `WEAPON_HITTABLE_TYPES` —— 哪些类型**可以被武器/炮塔/TNT 击中**；
 *   · `ARM_HITTABLE_TYPES` —— **徒手左键**打得到谁（丧尸/苦力怕/士兵，刻意不含 Boss）；
 *   · 本表 —— **镐子左键** touch 得到谁（手臂那三类 + 飞龙/焰魔/末影守卫）。
 *
 * ☠️ **不得写成 `[...ARM_HITTABLE_TYPES, 'dragon', 'ignis', 'guardian']`**：
 * 那样会把「手臂能打谁」与「镐子能打谁」绑成一份，改一处两处都变
 * —— 而用户对两者的裁定是分开的（手臂不打 Boss、镐子打）。
 *
 * ☠️ **`passive` 刻意不在本表**（同 `ARM_HITTABLE_TYPES` 的理由）：命中它是**摸**
 * （推 1 格、不扣血、不逃跑），不是打；混进同一张表必然要写「如果是 passive 就跳过伤害」。
 */
export const PICKAXE_HITTABLE_TYPES = Object.freeze([
  'zombie', 'creeper', 'soldier', 'dragon', 'ignis', 'guardian',
]);

/**
 * 徒手击打（手臂）的玩法常量（唯一权威）。
 *
 * 用户 2026-12-09 的三条裁定：
 *   ① **每击打一次扣 1 血**（`damage: 1`）；
 *   ② **退避一格**（`knockbackDistance: 1.0`）—— 用户原话「跟用剑砍他们的退避效果一样，
 *      只是移植到手臂上来」；
 *   ③ 射程取 **10 格**（2026-12-09 `ask_user_question` 用户选「与小动物一致」）。
 *
 * ## 为何与剑的 `knockbackDistance`（0.9）刻意不同
 *
 * 用户口径是「退避**一格**」，与摸小动物的 `PASSIVE.touchDistance`（1.0）同值，
 * 而**不是**剑 catalog 的 0.9。两个语义各自持有常量，不互相 import（红线 1 的精神：
 * 摸/打/砍是三件事，不是同一个事实的三个副本）。
 *
 * ## `damage: 1` 必须配「跳过无敌帧」
 *
 * ☠️ 苦力怕的 `CreeperService.damage()` 有 200ms 无敌帧（`now < st.flashedUntil` 时**不扣血**）。
 * 徒手按住左键连点时两次击打间隔可能 < 200ms ⇒ 第二下被吞 ⇒ 违反用户「每击打一次都让
 * 对方血量减 1」。故 `Game.punchEntity()` 走 `damageEntity(..., { ignoreIFrames: true })`
 * （苦力怕专属的第四个参数；丧尸/士兵本来就没有无敌帧）。
 */
export const ARM_PUNCH = Object.freeze({
  /** 每击伤害（用户裁定固定 1，与武器 catalog 的 25/35/50 刻意不同量级） */
  damage: 1,
  /** 击打射程（格）。用户 2026-12-09 裁定取 10（与小动物 `PASSIVE.touchRange` 同值） */
  range: 10,
  /** 退避距离（格）。用户裁定「退避一格」 */
  knockbackDistance: 1.0,
});

/**
 * position 合法性：必须是 3 个有限数。
 * 校验放在类型侧而非 manager 侧 —— 各类型的 state 形状不同（M6 丧尸还有 yaw/health），
 * 只有 definition 知道自己的合法形状（M5 规格 §2「spawn 仅在 definition.create(state)
 * 返回合法 state 时成功」）。
 * @param {*} position
 * @returns {[number,number,number]|null}
 */
export function normalizePosition(position) {
  if (!Array.isArray(position) || position.length !== 3) return null;
  const [x, y, z] = position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

/** 世界 position → 派生 column key（几何推导唯一权威 = `voxel/constants.js` 的 columnKeyAt） */
export function columnKeyOfPosition(position) {
  return columnKeyAt(position[0], position[2]);
}

/**
 * 射线 vs AABB（slab 法，Amanatides-Woo 的连续版）。
 *
 * 为什么是纯 AABB 而不是 three mesh 求交：红线 6 要求地形交互走体素 DDA，而**实体命中只由
 * `EntityManager.raycast()` 给出**（M5 规格 §2）—— 命中真相是实体的逻辑 AABB，不是渲染节点。
 * 渲染层因此不得参与命中判定（`entity-render-layer.js` 只读 pose）。
 *
 * @param {{position:[number,number,number]}} state
 * @param {[number,number,number]} origin
 * @param {[number,number,number]} dir **已归一化**（调用方 EntityManager 负责）
 * @param {number} maxDist
 * @param {{min:number[],max:number[]}} [aabb] 缺省用 PROBE_AABB
 * @returns {number|null} 进入距离 t（>=0，<=maxDist）；未命中返回 null
 */
export function raycastAabbSlab(state, origin, dir, maxDist, aabb = PROBE_AABB) {
  if (!state || !Array.isArray(state.position)) return null;
  const [px, py, pz] = state.position;
  let tEnter = 0;
  let tExit = maxDist;
  for (let axis = 0; axis < 3; axis++) {
    const lo = aabb.min[axis] + (axis === 0 ? px : axis === 1 ? py : pz);
    const hi = aabb.max[axis] + (axis === 0 ? px : axis === 1 ? py : pz);
    const o = origin[axis];
    const d = dir[axis];
    if (d === 0) {
      // 射线平行该轴：起点必须已在 slab 内，否则永不进入
      if (o < lo || o > hi) return null;
      continue;
    }
    let t0 = (lo - o) / d;
    let t1 = (hi - o) / d;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tEnter) tEnter = t0;
    if (t1 < tExit) tExit = t1;
    if (tEnter > tExit) return null;
  }
  // 起点已在盒内 → tEnter=0（命中自己脚下的实体，dist 0 合法）
  if (tEnter > maxDist || tExit < 0) return null;
  return tEnter;
}

/**
 * probe 类型定义（M5 fixture）。
 * `update` 是 no-op —— M5 不交付任何玩法运动；M6 丧尸注册自己的 definition 时才接 AI 回包。
 */
export const probeDefinition = Object.freeze({
  /** @param {*} state @returns {{position:[number,number,number]}|null} */
  create(state) {
    const position = normalizePosition(state && state.position);
    return position ? { position } : null;
  },
  /** M5 无玩法运动：state 原样返回（签名对齐 M6 的 AI 回包消费点） */
  update(entity) { return entity.state; },
  raycastAabb: raycastAabbSlab,
  /** 最小 snapshot：只有 position（M5 规格 §3「snapshot 形状严格为 {id,type,state}」） */
  serialize(state) {
    const position = normalizePosition(state && state.position);
    return position ? { position } : null;
  },
  deserialize(raw) {
    const position = normalizePosition(raw && raw.position);
    return position ? { position } : null;
  },
});
