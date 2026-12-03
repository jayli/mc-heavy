// src/entities/passive/passive-system.js — 被动生物 definition + Service（批次二）
//
// 形状**逐项对齐 `SoldierService`**（src/entities/soldiers/soldier-system.js）：
// definition 管 create/update/raycastAabb/serialize，Service 管编排与 slot。
// 物理在 definition 里由 EntityManager.update 驱动（两处物理会让速度翻倍）。
//
// Worker 同构层（红线 8）：无 DOM、无 three、不自建 Worker。
import { PASSIVE, PASSIVE_SPECIES } from './passive-config.js';
import { passiveAgentUpdate } from './passive-agent.js';
import { physicsStepAabb, displaceGroundEntity } from '../zombies/zombie-navigation.js';
import { raycastAabbSlab, normalizePosition } from '../entity-types.js';
import { columnKeyAt } from '../../voxel/constants.js';

/** 逐 species 的 AABB（脚底为原点） */
export const PASSIVE_AABB_BY_SPECIES = Object.freeze(
  Object.fromEntries(Object.entries(PASSIVE_SPECIES).map(([k, s]) => [k, Object.freeze({
    min: Object.freeze([-s.width, 0, -s.width]),
    max: Object.freeze([s.width, s.height, s.width]),
  })])),
);

function physBoxOf(species) {
  const s = PASSIVE_SPECIES[species] ?? PASSIVE_SPECIES.pig;
  return { halfWidth: s.width, height: s.height, maxStep: PASSIVE.maxStep, gravity: PASSIVE.gravity };
}

/** state 构造（唯一权威：所有字段在此归一，避免两处各写一份默认值） */
export function createPassiveState({
  position, velocity, yaw, species, health, mode, fleeUntil, fleeDir,
  wanderTarget, wanderUntil, flashedUntil, dead, deadT, onGround, _physAccum,
} = {}) {
  const sp = PASSIVE_SPECIES[species] ? species : 'pig';
  return {
    position: normalizePosition(position) ?? [0, 0, 0],
    velocity: Array.isArray(velocity) ? [velocity[0] || 0, velocity[1] || 0, velocity[2] || 0] : [0, 0, 0],
    yaw: Number.isFinite(yaw) ? yaw : 0,
    species: sp,
    health: Number.isFinite(health) ? health : PASSIVE_SPECIES[sp].health,
    mode: mode === 'flee' ? 'flee' : 'wander',
    fleeUntil: Number.isFinite(fleeUntil) ? fleeUntil : 0,
    fleeDir: Array.isArray(fleeDir) ? [fleeDir[0] || 0, fleeDir[1] || 0] : [0, 0],
    wanderTarget: Array.isArray(wanderTarget) ? wanderTarget : null,
    wanderUntil: Number.isFinite(wanderUntil) ? wanderUntil : 0,
    flashedUntil: Number.isFinite(flashedUntil) ? flashedUntil : 0,
    dead: dead === true,
    deadT: Number.isFinite(deadT) ? deadT : 0,
    onGround: onGround === true,
    _physAccum: Number.isFinite(_physAccum) ? _physAccum : 0,
  };
}

/** M5 definition（形状照 soldierDefinition） */
export const passiveDefinition = Object.freeze({
  create: createPassiveState,

  update(entity, dt, context) {
    const world = context?.world;
    if (!world) return entity.state;
    const next = passiveAgentUpdate(entity.state, dt, {
      world, nowMs: context.nowMs ?? 0, rng: context.rng,
    });
    const state = createPassiveState(next);
    // 60Hz 固定步 accumulator（与丧尸/士兵同口径，n<5 防后台切回补跑上百步）
    state._physAccum = (entity.state._physAccum ?? 0) + (Number.isFinite(dt) ? dt : 0);
    const step = 1 / 60;
    const box = physBoxOf(state.species);
    let n = 0;
    while (state._physAccum >= step && n < 5) {
      // ⚠️ 留尸期也跑物理（尸体要落地），但 agent 已把水平速度清零
      physicsStepAabb(state, world, step, box);
      state._physAccum -= step;
      n++;
    }
    return state;
  },

  /** ⚠️ 留尸期返回 null —— 不可鞭尸（照 soldierDefinition） */
  raycastAabb: (state, origin, dir, maxDist) => (
    state?.dead ? null
      : raycastAabbSlab(state, origin, dir, maxDist,
        PASSIVE_AABB_BY_SPECIES[state.species] ?? PASSIVE_AABB_BY_SPECIES.pig)
  ),

  /** 临时实体，不写 snapshot（红线 2） */
  serialize() { return null; },
  deserialize() { return null; },
});

/** 被动生物玩法入口（形状对齐 ZombieService / SoldierService） */
export class PassiveService {
  /**
   * @param {{entities:object, world:object, maxAlive?:number, rng?:()=>number,
   *          onSpawn?:Function, onDespawn?:Function, onKnockback?:Function}} deps
   */
  constructor({ entities, world, maxAlive = PASSIVE.maxAlive, rng = Math.random,
    onSpawn = null, onDespawn = null, onKnockback = null }) {
    this.entities = entities;
    this.world = world;
    this.maxAlive = maxAlive;
    this._rng = rng;
    this._onSpawn = onSpawn;
    this._onDespawn = onDespawn;
    this._onKnockback = onKnockback;
    /** @type {Map<string,number>} id → 渲染 slot */
    this._slots = new Map();
    /**
     * 空闲 slot（低位优先）。
     * ⚠️ **容量 2×maxAlive**：留尸期尸体仍占 slot（渲染要画倒地），
     * 池只给 maxAlive 会在「打死一只立即补上」时抛「slot 池与存活数不同步」（士兵实测）。
     */
    this._freeSlots = [];
    for (let i = maxAlive * 2 - 1; i >= 0; i--) this._freeSlots.push(i);
    this._nowMs = 0;
  }

  /**
   * 出生。四道门：上限（只数活的）→ column 已加载 → 脚格 air → 头格 air → 脚下 solid。
   * @param {number[]} position 脚底 @param {{species?:string, source?:string|null}} [opts]
   * @returns {string|null}
   */
  spawn(position, { species = 'pig', source = null } = {}) {
    if (this.count() >= this.maxAlive) return null;
    if (!PASSIVE_SPECIES[species]) return null;
    const pos = normalizePosition(position);
    if (!pos) return null;
    const [x, y, z] = pos;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (!this.world.getColumn(Math.floor(bx / 16), Math.floor(bz / 16))) return null;
    // ⚠️ **严格 air**（getBlockId === 0）而不是 !isSolid：本仓有 15 种非实心非 air 方块
    //   （水/花/草/藤蔓/睡莲…），用 isSolid 会选中它们然后此处拒收（士兵 Epic 实测）。
    if (this.world.getBlockId(bx, by, bz) !== 0) return null;
    if (this.world.getBlockId(bx, by + 1, bz) !== 0) return null;
    if (!this.world.isSolid(bx, by - 1, bz)) return null;
    if (this._freeSlots.length === 0) return null;

    const slot = this._freeSlots.pop();
    const id = `pas${slot}`;
    const state = createPassiveState({
      position: pos, species, yaw: this._rng() * Math.PI * 2,
      wanderUntil: 0, source,
    });
    const created = this.entities.spawn({ id, type: 'passive', state, persistent: false });
    if (!created) { this._freeSlots.push(slot); return null; }
    this._slots.set(id, slot);
    this._onSpawn?.(id, slot);
    return id;
  }

  get(id) { return this.entities.get(id); }

  /** ⚠️ **只数活着的**（留尸不占存活名额，见 PASSIVE.maxAlive 注释） */
  count() {
    let n = 0;
    for (const id of this._slots.keys()) {
      const e = this.entities.get(id);
      if (e && !e.state.dead) n++;
    }
    return n;
  }

  activeEntities() {
    const out = [];
    for (const id of this._slots.keys()) {
      const e = this.entities.get(id);
      if (e) out.push(e);
    }
    return out;
  }

  /**
   * 造成伤害：置红闪 + 进 flee 态；health ≤ 0 置 dead 留尸（**不立即 despawn**）。
   * ⚠️ **无敌帧**：距上次受击不足 flashMs 时不扣血（上游 `if (hurtT > 4) return`）。
   * @returns {{dead:boolean, health:number}|null}
   */
  damage(id, amount, nowMs) {
    const e = this.entities.get(id);
    if (!e || e.type !== 'passive') return null;
    const st = e.state;
    if (st.dead) return { dead: true, health: 0 };
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    // 无敌帧：上次红闪还没结束 ⇒ 本次不扣血（但仍返回当前血量，供伤害数字显示）
    if (now < st.flashedUntil) return { dead: false, health: st.health };
    const dmg = Number.isFinite(amount) ? amount : 0;
    const health = st.health - dmg;
    const dead = health <= 0;
    e.state = createPassiveState({
      ...st, health: dead ? 0 : health,
      flashedUntil: now + PASSIVE.flashMs,
      dead, deadT: dead ? 0 : st.deadT,
      mode: dead ? st.mode : 'flee',
      fleeUntil: dead ? st.fleeUntil : now + PASSIVE.fleeSeconds * 1000,
    });
    return { dead, health: dead ? 0 : health };
  }

  /**
   * 内部：沿水平位移推开，走**与物理同一份**碰撞判据。
   *
   * ☠️ **不能直接加位移**（改动前的缺陷）：会把动物推进方块里，下一帧物理二分回退
   *    把它弹回来 ⇒ 观感是抽搽。`displaceGroundEntity` 用共用 `aabbCollidesAt` +
   *    撞墙二分回退（红线 1：不写第二份碰撞判据），**不做 step-up**。
   *
   * 本方法**不写 state** —— touch 与 knockback 还要写不同的东西（红闪 vs 逃跑），
   * 由两个调用方各自经 `createPassiveState` 重建。
   *
   * @returns {{ok:boolean, st:object|null, next?:number[], adx?:number, adz?:number}}
   *   ok=false 包含「未知 id / 类型不符 / 留尸期」与「完全走不动」两类，
   *   前者 st 为 null（调用方据此早退），后者 st 非空（touch 仍要置红闪）。
   */
  _displace(id, dx, dz) {
    const e = this.entities.get(id);
    if (!e || e.type !== 'passive' || e.state.dead) return { ok: false, st: null };
    const st = e.state;
    const spec = PASSIVE_SPECIES[st.species] ?? PASSIVE_SPECIES.pig;
    const next = displaceGroundEntity(this.world, st.position, dx, dz, spec.width, spec.height);
    if (next[0] === st.position[0] && next[2] === st.position[2]) return { ok: false, st };
    return {
      ok: true, st, next,
      adx: next[0] - st.position[0], adz: next[2] - st.position[2],
    };
  }

  /**
   * 用手摸一下（用户 2026-12-03）：置红闪 + 沿给定水平位移推开，
   * **不扣血、不致死、不进逃跑态**（用户裁定「只推一下，不逃跑」）。
   *
   * ☠️ **不复用 `damage(id, 0, now)`**：它会进 flee 态，且装配层会弹伤害数字
   *    （`_emitDamageNumber` 在 result 非空时无条件调）—— 那是「被打」而不是「被摸」。
   * ☠️ **也不写 velocity**：水平 velocity 是 AI 意图，每步被 agent 覆写（同 knockback）。
   *
   * 已知副作用（复用红闪的必然结果，设计稿 §5）：摸完 200ms 内动物处于既有无敌帧；
   * 同一只 200ms 内连摸两次不重新闪（但位移每次都发生）。
   *
   * @param {string} id @param {number} dx @param {number} dz 水平位移（格，已含方向与距离）
   * @param {number} nowMs **必须 performance.now() 基准**（Date.now() 会让红闪恒真永不消退）
   * @returns {boolean} false = 未知 id / 非 passive / 留尸期 / 完全走不动
   *   ⚠️ 后三种情形下红闪**仍已置上**（玩家看到了回应），只有未知 id 才什么都不做。
   */
  touch(id, dx, dz, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    const flashedUntil = now + PASSIVE.flashMs;
    const r = this._displace(id, dx, dz);
    if (!r.st) return false;
    const e = this.entities.get(id);
    if (!r.ok) {
      // 完全走不动（贴死墙）：只置红闪，位置不动
      e.state = createPassiveState({ ...r.st, flashedUntil });
      return false;
    }
    e.state = createPassiveState({ ...r.st, position: r.next, flashedUntil });
    // ☠️ **必须显式 reindexColumn**：本方法在 EntityManager.update 之外改 position，
    //    不调它实体就停在旧 column 索引上不自愈 ⇒ 旧列卸载时在玩家眼前消失。
    this.entities.reindexColumn(id);
    // 上报**实际**位移（撞墙二分回退后可能只走了 0.047 格）供渲染层补间
    this._onKnockback?.(id, r.adx, r.adz);
    return true;
  }

  /**
   * 击退（近战剑）：沿水平位移推开，并把该方向记为 fleeDir。
   * ⚠️ **必须是位置位移，不能写 velocity**：水平 velocity 是 AI 意图，
   * 每步被 agent 覆写 ⇒ 写进去的击退下一步就没了（丧尸 Epic 实测）。
   * 碰撞 / 索引 / 实际位移上报与 touch 共用 `_displace`（红线 1）。
   */
  knockback(id, dx, dz) {
    const r = this._displace(id, dx, dz);
    if (!r.ok) return false;
    const e = this.entities.get(id);
    e.state = createPassiveState({
      ...r.st, position: r.next,
      fleeDir: [dx, dz],
      mode: 'flee', fleeUntil: this._nowMs + PASSIVE.fleeSeconds * 1000,
    });
    this.entities.reindexColumn(id);
    this._onKnockback?.(id, r.adx, r.adz);
    return true;
  }

  /**
   * 编排推进：留尸计时 + 超时回收 + 远距 despawn。
   * 物理与决策由 definition.update 经 EntityManager.update 驱动，本方法不重复跑。
   */
  update(dt, { playerPosition, nowMs } = {}) {
    if (Number.isFinite(nowMs)) this._nowMs = nowMs;
    const step = Number.isFinite(dt) ? dt : 0;
    for (const id of [...this._slots.keys()]) {
      const e = this.entities.get(id);
      if (!e) { this._releaseSlot(id); continue; }
      const st = e.state;
      if (st.dead) {
        const deadT = st.deadT + step;
        if (deadT >= PASSIVE.deadLingerSeconds) {
          this.entities.despawn(id, 'corpse-expired');
          this._releaseSlot(id);
          continue;
        }
        e.state = createPassiveState({ ...st, deadT });
      }
      // 远距回收（活的与尸体都收）
      if (Array.isArray(playerPosition)) {
        const d = Math.hypot(
          st.position[0] - playerPosition[0],
          st.position[1] - playerPosition[1],
          st.position[2] - playerPosition[2],
        );
        if (d > PASSIVE.despawnDistance) {
          this.entities.despawn(id, 'too-far');
          this._releaseSlot(id);
        }
      }
    }
  }

  slotOf(id) { return this._slots.get(id) ?? -1; }

  /** column 卸载：回收该列内的被动生物（临时实体不写盘） */
  despawnColumn(columnKey) {
    let n = 0;
    for (const id of [...this._slots.keys()]) {
      const e = this.entities.get(id);
      if (!e) { this._releaseSlot(id); continue; }
      const [x, , z] = e.state.position;
      if (columnKeyAt(Math.floor(x), Math.floor(z)) === columnKey) {
        this.entities.despawn(id, 'column-unloaded');
        this._releaseSlot(id);
        n++;
      }
    }
    return n;
  }

  dispose() {
    for (const id of [...this._slots.keys()]) {
      this.entities.despawn(id, 'dispose');
      this._releaseSlot(id);
    }
  }

  _releaseSlot(id) {
    const slot = this._slots.get(id);
    if (slot === undefined) return;
    this._slots.delete(id);
    this._freeSlots.push(slot);
    this._freeSlots.sort((a, b) => b - a);   // 保持低位优先
    this._onDespawn?.(id);
  }
}