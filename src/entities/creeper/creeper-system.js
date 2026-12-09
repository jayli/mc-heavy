// src/entities/creeper/creeper-system.js — 苦力怕 definition + Service（批次二 Task 5）
//
// 形状照 PassiveService / SoldierService。Worker 同构层（红线 8）。
//
// ⚠️ **自爆走装配层回调**（onExplode），不在本层直接调爆炸函数 ——
// 爆炸的去重集合与伤害分发都在 Game（单一权威），本层直接调会绕开它
// （形态：连锁 TNT 永久互爆、_tntExploded 无界增长）。
import { CREEPER, CREEPER_TYPE, CREEPER_AI, CREEPER_STEERING } from './creeper-config.js';
import { creeperAgentUpdate } from './creeper-agent.js';
import {
  physicsStepAabb, aabbCollidesAt, resolveStepUpY,
} from '../zombies/zombie-navigation.js';
import { PathCache } from '../zombies/zombie-pathfinder.js';
import { decideStep, memoryFor } from '../zombies/zombie-navigator.js';
import { raycastAabbSlab, normalizePosition } from '../entity-types.js';
import { columnKeyAt } from '../../voxel/constants.js';

export const CREEPER_AABB = Object.freeze({
  min: Object.freeze([-CREEPER.width, 0, -CREEPER.width]),
  max: Object.freeze([CREEPER.width, CREEPER.height, CREEPER.width]),
});

const PHYS_BOX = Object.freeze({
  halfWidth: CREEPER.width, height: CREEPER.height,
  maxStep: CREEPER.maxStep, gravity: CREEPER.gravity,
});

export function createCreeperState({
  position, velocity, yaw, health, fuse, swell, exploded,
  flashedUntil, dead, deadT, onGround, _physAccum, source,
  navDir, navMode, needsPath,
} = {}) {
  return {
    position: normalizePosition(position) ?? [0, 0, 0],
    velocity: Array.isArray(velocity) ? [velocity[0] || 0, velocity[1] || 0, velocity[2] || 0] : [0, 0, 0],
    yaw: Number.isFinite(yaw) ? yaw : 0,
    health: Number.isFinite(health) ? health : CREEPER.health,
    fuse: Number.isFinite(fuse) ? fuse : 0,
    swell: Number.isFinite(swell) ? swell : 0,
    exploded: exploded === true,
    flashedUntil: Number.isFinite(flashedUntil) ? flashedUntil : 0,
    dead: dead === true,
    deadT: Number.isFinite(deadT) ? deadT : 0,
    onGround: onGround === true,
    _physAccum: Number.isFinite(_physAccum) ? _physAccum : 0,
    /**
     * 来源标记（`'debug-key'` / 巢穴 id）。
     *
     * ☠️ **本轮补上的既有缺口**（2026-11-30，由 V 键判据抓到）：
     *   `spawn()` 一直在传 `{source}`，但本函数的解构里没有它 ⇒ 静默丢弃。
     *   丧尸（`zombie-system.js` createState）与士兵都保留了它，只有苦力怕漏。
     *   形态：所有诊断/判据读 `state.source` 恒得 null，分不出「按键生成」与「巢穴产出」。
     * ⚠️ **必须在重建时保留**（同丧尸 `prev.source` 口径）：`damage`/`knockback`/agent
     *   都经本函数重建 state，不保留会让每次受伤把来源抹掉。
     */
    source: typeof source === 'string' ? source : null,
    /**
     * 寻路结果（v3.61，Service 写 / Agent 读）—— 与士兵/焰魔/守卫同口径。
     *
     * ☠️ **必须在本函数的解构里保留**：`damage`/`knockback`/agent 都经它重建 state，
     * 不保留会让每次受伤把导航方向抹掉（同 `source` 那条已踩过的坑）。
     */
    navDir: Array.isArray(navDir) && navDir.length === 2
      && navDir.every(Number.isFinite) ? [navDir[0], navDir[1]] : null,
    navMode: navMode === 'chasing' || navMode === 'blocked' ? navMode : null,
    needsPath: needsPath === true,
  };
}

export const creeperDefinition = Object.freeze({
  create: createCreeperState,

  update(entity, dt, context) {
    const world = context?.world;
    if (!world) return entity.state;
    const next = creeperAgentUpdate(entity.state, dt, {
      world, nowMs: context.nowMs ?? 0,
      playerPosition: context.player?.position,
    });
    const state = createCreeperState(next);
    state._physAccum = (entity.state._physAccum ?? 0) + (Number.isFinite(dt) ? dt : 0);
    const step = 1 / 60;
    let n = 0;
    while (state._physAccum >= step && n < 5) {
      physicsStepAabb(state, world, step, PHYS_BOX);
      state._physAccum -= step;
      n++;
    }
    return state;
  },

  /** 已自爆/已死不可再命中 */
  raycastAabb: (state, origin, dir, maxDist) => (
    (state?.dead || state?.exploded) ? null
      : raycastAabbSlab(state, origin, dir, maxDist, CREEPER_AABB)
  ),

  serialize() { return null; },
  deserialize() { return null; },
});

export class CreeperService {
  constructor({ entities, world, maxAlive = CREEPER.maxAlive, rng = Math.random,
    onExplode = null, onKnockback = null }) {
    this.entities = entities;
    this.world = world;
    this.maxAlive = maxAlive;
    this._rng = rng;
    /** @type {(pos:number[])=>void|null} 自爆回调（装配层注入，走既有爆炸入口） */
    this.onExplode = onExplode;
    this._onKnockback = onKnockback;
    this._slots = new Map();
    this._freeSlots = [];
    for (let i = maxAlive - 1; i >= 0; i--) this._freeSlots.push(i);
    this._nowMs = 0;
    // ---- 寻路（v3.61，与丧尸/士兵/焰魔/守卫共用同一套实现）----
    this._pathCache = new PathCache();
    /** @type {Map<string, object>} id → 导航记忆（只剩 plan，同丧尸 v2.49） */
    this._navMemory = new Map();
    this._navAccum = 0;
    this._navDebug = { decisions: 0, blocked: 0 };
  }

  spawn(position, { source = null } = {}) {
    if (this.count() >= this.maxAlive) return null;
    const pos = normalizePosition(position);
    if (!pos) return null;
    const [x, y, z] = pos;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (!this.world.getColumn(Math.floor(bx / 16), Math.floor(bz / 16))) return null;
    if (this.world.getBlockId(bx, by, bz) !== 0) return null;
    if (this.world.getBlockId(bx, by + 1, bz) !== 0) return null;
    if (!this.world.isSolid(bx, by - 1, bz)) return null;
    if (this._freeSlots.length === 0) return null;
    const slot = this._freeSlots.pop();
    const id = `crp${slot}`;
    const created = this.entities.spawn({
      id, type: CREEPER_TYPE,
      state: createCreeperState({ position: pos, yaw: this._rng() * Math.PI * 2, source }),
      persistent: false,
    });
    if (!created) { this._freeSlots.push(slot); return null; }
    this._slots.set(id, slot);
    return id;
  }

  get(id) { return this.entities.get(id); }
  count() { return this._slots.size; }

  activeEntities() {
    const out = [];
    for (const id of this._slots.keys()) {
      const e = this.entities.get(id);
      if (e) out.push(e);
    }
    return out;
  }

  /**
   * 伤害：致死立即 despawn（苦力怕不留尸，与丧尸同口径）。
   *
   * @param {string} id @param {number} amount @param {number} nowMs
   * @param {{ignoreIFrames?: boolean}} [opts]
   *   `ignoreIFrames` —— **只给徒手击打用**（2026-12-09 用户：「每击打一次都让对方血量减 1」）。
   *   缺省 `false` ⇒ 武器/炮塔/TNT 路径逐位不变（无敌帧是上游 `hurtT > 4` 的语义）。
   * @returns {{dead: boolean, health: number}|null}
   */
  damage(id, amount, nowMs, { ignoreIFrames = false } = {}) {
    const e = this.entities.get(id);
    if (!e || e.type !== CREEPER_TYPE) return null;
    const st = e.state;
    if (st.dead || st.exploded) return { dead: true, health: 0 };
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    if (!ignoreIFrames && now < st.flashedUntil) return { dead: false, health: st.health };
    const health = st.health - (Number.isFinite(amount) ? amount : 0);
    if (health <= 0) {
      this.entities.despawn(id, 'killed');
      this._releaseSlot(id);
      return { dead: true, health: 0 };
    }
    e.state = createCreeperState({ ...st, health, flashedUntil: now + CREEPER.flashMs });
    return { dead: false, health };
  }

  knockback(id, dx, dz) {
    const e = this.entities.get(id);
    if (!e || e.type !== CREEPER_TYPE || e.state.dead) return false;
    const st = e.state;
    e.state = createCreeperState({
      ...st, position: [st.position[0] + dx, st.position[1], st.position[2] + dz],
    });
    this._onKnockback?.(id, dx, dz);
    return true;
  }

  /**
   * 寻路一拍（v3.61）：给「Agent 报告需要绕行」的苦力怕跑 A\* + decideStep，
   * 把方向写进 `state.navDir`。**常开、零网络**（与丧尸同口径）。
   *
   * ⚠️ **走服务层而不是 Agent**：A\* 需要 `PathCache` 与节流（跳帧状态），
   * 而 Agent 的契约是「只读 state + ctx、返回全新 state」，不得持有跳帧成员。
   *
   * ⚠️ **必须在 `entities.update` 之前调**（与丧尸/士兵/焰魔/守卫同帧序）：
   * 反序会让它用上帧的方向走一步（长墙拐角看着像抖动）。
   * 这也是它与 `update()` **分开两个方法**的原因：`update()` 消费 `exploded` ⇒ 爆炸，
   * 那一步必须在 `entities.update` **之后**（本帧新生的实体不该在未跑物理时被判定）。
   *
   * ⚠️ **只给 `needsPath === true` 的真跑 A\***：开阔地形上这个标志恒假 ⇒ 零 A\* 开销。
   * 引信期站定时 Agent 已把它置 false（站定不是卡住）。
   *
   * @param {number} dt 秒 @param {{playerPosition:number[], nowMs:number}} ctx
   */
  stepNavigation(dt, { playerPosition, nowMs } = {}) {
    const world = this.world;
    if (!world || typeof world.isSolid !== 'function') return;
    if (!Array.isArray(playerPosition)) return;
    if (Number.isFinite(nowMs)) this._nowMs = nowMs;
    this._navAccum += Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this._navAccum < CREEPER_AI.navPeriod) return;
    this._navAccum = 0;

    // 可走性判据**复用 aabbCollidesAt / resolveStepUpY**（与物理同源，红线 1）；
    // maxStep 以内的台阶算可走。自己用 isSolid 拼判据会把「脚下是地面」误判成不可走。
    const isWalkable = (w, bx, y, bz) => {
      if (!aabbCollidesAt(w, bx + 0.5, y, bz + 0.5, CREEPER.width, CREEPER.height)) return true;
      return resolveStepUpY(
        w, bx + 0.5, y, bz + 0.5, CREEPER.width, CREEPER.height, CREEPER.maxStep,
      ) !== null;
    };
    const box = {
      halfWidth: CREEPER.width, height: CREEPER.height, maxStep: CREEPER.maxStep,
    };
    const active = this.activeEntities().filter((e) => !e.state.dead && !e.state.exploded);
    // 清理已消失实体的寻路残留（column 卸载绕过本服务）
    if (this._navMemory.size > active.length) {
      const live = new Set(active.map((e) => e.id));
      for (const id of [...this._navMemory.keys()]) {
        if (!live.has(id)) { this._navMemory.delete(id); this._pathCache.forget(id); }
      }
    }
    for (const e of active) {
      if (e.state.needsPath !== true) continue;
      const mem = memoryFor(this._navMemory, e.id);
      const step = decideStep({
        world, position: e.state.position, playerPosition, memory: mem,
        pathCache: this._pathCache, nowMs: this._nowMs, isWalkable,
        box, steering: CREEPER_STEERING,
      });
      this._navDebug.decisions++;
      if (step.blocked) this._navDebug.blocked++;
      e.state = createCreeperState({
        ...e.state,
        navDir: step.blocked ? null : [step.vx, step.vz],
        navMode: step.mode,
      });
    }
  }

  /** 只读导航诊断（测试/调试用）。没有开关 —— 寻路常开。 */
  debugNavigator() {
    return {
      decisions: this._navDebug.decisions,
      blocked: this._navDebug.blocked,
      memorySize: this._navMemory.size,
      pathCache: this._pathCache.debugState(),
    };
  }

  /**
   * 编排：消费 exploded ⇒ 回调爆炸 + 自身立即回收；远距 despawn。
   * ⚠️ **自爆不留尸**（上游 `e.kill = true`）。
   * ⚠️ **寻路不在这里**：它必须在 `entities.update` 之前，见 `stepNavigation`。
   */
  update(dt, { playerPosition, nowMs } = {}) {
    if (Number.isFinite(nowMs)) this._nowMs = nowMs;
    void dt;
    for (const id of [...this._slots.keys()]) {
      const e = this.entities.get(id);
      if (!e) { this._releaseSlot(id); continue; }
      const st = e.state;
      if (st.exploded) {
        this.onExplode?.([...st.position]);
        this.entities.despawn(id, 'exploded');
        this._releaseSlot(id);
        continue;
      }
      if (Array.isArray(playerPosition)) {
        const d = Math.hypot(
          st.position[0] - playerPosition[0],
          st.position[1] - playerPosition[1],
          st.position[2] - playerPosition[2],
        );
        if (d > CREEPER.despawnDistance) {
          this.entities.despawn(id, 'too-far');
          this._releaseSlot(id);
        }
      }
    }
  }

  slotOf(id) { return this._slots.get(id) ?? -1; }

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
    if (!this._freeSlots.includes(slot)) this._freeSlots.push(slot);
    this._freeSlots.sort((a, b) => b - a);
    // **同处回收导航记忆与路径缓存**（v3.61，与丧尸 `_releaseSlot` 同口径）：
    // 三条回收路径（致死 / column 卸载 / dispose）都经本函数，漏了会带上一只的计划
    //（id 随 slot 复用）。
    this._navMemory.delete(id);
    this._pathCache.forget(id);
  }
}