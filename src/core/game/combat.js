// src/core/game/combat.js — combat 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, combatMethods)。

import { CREEPER, CREEPER_TYPE } from '../../entities/creeper/creeper-config.js';
import { DRAGON_CORE_OBB, DRAGON_TYPE } from '../../entities/dragons/dragon-config.js';
import { ARM_HITTABLE_TYPES, ARM_PUNCH } from '../../entities/entity-types.js';
import { GUARDIAN, GUARDIAN_TYPE } from '../../entities/guardian/guardian-config.js';
import { IGNIS, IGNIS_TYPE } from '../../entities/ignis/ignis-config.js';
import { MINECART } from '../../entities/minecarts/minecart-config.js';
import { PASSIVE, PASSIVE_SPECIES, PASSIVE_TYPE } from '../../entities/passive/passive-config.js';
import { SOLDIER, SOLDIER_TYPE } from '../../entities/soldiers/soldier-config.js';
import { ZOMBIE } from '../../entities/zombies/zombie-config.js';
import { applyDamage } from '../../player/health.js';
import { WEAPONS, WEAPON_IDS } from '../../player/weapons/weapon-catalog.js';
import { ARM_HIT_SOUND, BOSS_HIT_SOUND, SOLDIER_DEATH_SOUND, SOLDIER_HIT_SOUND, SOUND_VOLUMES } from '../../render/audio-config.js';
import { IGNIS_DEATH_BURST } from '../../render/block-hit-fx.js';
import { CINDER_DEBRIS_COLOR } from '../../render/cinder-fall-config.js';
import { CREEPER_COLOR } from '../../render/creeper-renderer.js';
import { GUARDIAN_DEATH_COLOR } from '../../render/guardian-model.js';
import { IGNIS_DEATH_COLOR } from '../../render/ignis-model.js';
import { PASSIVE_MODEL } from '../../render/passive-geometry.js';
import { SOLDIER_COLORS } from '../../render/soldier-geometry.js';
import { ZOMBIE_MODEL_DEFS } from '../../render/zombie-model.js';
import { EXPLOSION_DAMAGE, EXPLOSION_DAMAGE_RADIUS, computeExplosion } from '../../voxel/explosion.js';
import { FIREWORK_BLOCK_NAME } from '../../voxel/firework-state.js';
import { NUKE_BLOCK_NAME } from '../../voxel/nuke.js';

export const combatMethods = {
  /**
 * 伤害分发器（v2.41 祭坛飞龙，spec §5.3 分叉一方案 A）：按实体类型路由到对应 service。
 *
 * ⚠️ **这是「三处硬编码 zombie」的唯一收敛点**：武器射线（`setEntityQuery.damage`）、
 * 炮塔弹丸（`_updateProjectiles` 的 `onDamage`）都调它。Game 是装配层，依赖任何层合法
 * （§3）—— 不给 M5 EntityManager 加玩法接口（那是纯生命周期容器），也不复用
 * ZombieService 给龙（丧尸的 AI/物理/步态全不适用，开 `if (isDragon)` 分支是 mc-lite
 * 的补丁架构形态，红线 2/4 禁止）。
 *
 * ⚠️ **`this.dragons` 在 `start()` 的 service 装配段创建** → 这里保留 `if (!this.dragons) return null`
 * 守卫作纵深防御（构造器阶段或装配顺序错时不会抛 TypeError）。装配完成后该守卫自然不再触发。
 *
 * @param {string} id @param {number} amount @param {number} nowMs
 * @param {{ignoreIFrames?: boolean, muteHitSound?: boolean}} [opts]
 *   `ignoreIFrames` —— **只给徒手击打用**（2026-12-09）：苦力怕 `damage()` 有 200ms
 *   无敌帧，按住左键连点时第二下会被吞，而用户口径是「每击打一次都让对方血量减 1」。
 *   缺省 `false` ⇒ 武器/炮塔/TNT 全部路径**逐位不变**（只有苦力怕分支读它）。
 *   `muteHitSound` —— **只给徒手击打用**（2026-12-09）：手臂打 soldier 时用户要的是
 *   `touch.mp3`，而 soldier 分支自带 `carbine_impact_wet`（用户 2026-11-24 定的）⇒
 *   不静音会变成两声。缺省 `false` ⇒ 枪/剑/TNT 打 soldier 照旧响。**只有 soldier 分支读它**
 *   （丧尸/苦力怕本就没有受击音）。
 * @returns {{dead: boolean, health: number}|null} 未知 id / 不可击中类型返回 null
 */
  damageEntity(id, amount, nowMs, { ignoreIFrames = false, muteHitSound = false } = {}) {
  const entity = this.entities.get(id);
  if (!entity) return null;
  let result = null;
  if (entity.type === 'zombie') result = this.zombies.damage(id, amount, nowMs);
  else if (entity.type === CREEPER_TYPE) {
    // 批次二：苦力怕。同形状契约（红闪 + 致死立即 despawn，不留尸）。
    if (!this.creepers) return null;
    result = this.creepers.damage(id, amount, nowMs, { ignoreIFrames });
  }
  else if (entity.type === PASSIVE_TYPE) {
    // 批次二：被动生物（猪/牛/羊）。同形状契约：红闪 + 致死置 dead 留尸。
    // ⚠️ 无受击音（本轮无猪牛羊叫声音效素材，按用户「音效不烘焙」裁定不新增）。
    if (!this.passives) return null;
    result = this.passives.damage(id, amount, nowMs);
  }
  else if (entity.type === SOLDIER_TYPE) {
    // 士兵：同形状契约（红闪 + 致死置 dead 留尸，1.2s 后由 Service 回收）
    if (!this.soldiers) return null;
    result = this.soldiers.damage(id, amount, nowMs);
    // 班组报警：挨打即入战并通知 34 格内同伴（上游 damage() 的 enterCombat + alertOthers）
    if (result && !result.dead) {
      const e = this.entities.get(id);
      if (e && e.state.mode !== 'combat') {
        e.state = { ...e.state, mode: 'combat', awareness: 1, reaction: 0, nextBurst: 0 };
      }
      this.soldiers.alertNearby(id, nowMs);
    }
    // v3.36：士兵受击音（用户 2026-11-24：「soldier 被击中时的声音为
    // carbine_impact_wet.wav」）。**这里原来一行都没有** ⇒ 士兵挨枪只有枪声、
    // 没有受击反馈（扣血/红闪/伤害数字/报警全对，纯静默缺陷）。
    // ⚠️ 致死一击不播：那一下由 `_onEntityDeath` 播 `SOLDIER_DEATH_SOUND`，叠加会变成两声。
    // ⚠️ **徒手击打静音**（2026-12-09 用户：手臂打 soldier 只要 `touch.mp3`）——
    //    不静音的形态是两声叠在一起，而「响了几个音」的判据要靠这条才拓得到。
    if (result && !result.dead && !muteHitSound) {
      this.audioManager?.play(SOLDIER_HIT_SOUND, SOUND_VOLUMES[SOLDIER_HIT_SOUND]);
    }
  }
  else if (entity.type === DRAGON_TYPE) {
    if (!this.dragons) return null;
    result = this.dragons.damage(id, amount, nowMs);
  } else if (entity.type === IGNIS_TYPE) {
    // v2.55 焰魔：与龙同形状的 damage 契约（红闪 + 死亡即 despawn）
    if (!this.ignises) return null;
    result = this.ignises.damage(id, amount, nowMs);
    // v3.15：焰魔受击音（用户 2026-11-18）。**这里原来一行都没有** ⇒ 焰魔挨枪只有枪声、
    // 没有受击反馈（扣血/红闪/伤害数字全对，纯静默缺陷）。与守卫共用 BOSS_HIT_SOUND。
    // 2026-12-09：`muteHitSound` 扩到 Boss 分支 —— 镐子打 Boss 时 `punchEntity` 会另播
    // `touch.mp3`，不静音就是两声（与 soldier 那条同口径）。缺省 false ⇒ 枪/剑/TNT 逐位不变。
    if (result && !result.dead && !muteHitSound) {
      this.audioManager?.play(BOSS_HIT_SOUND, SOUND_VOLUMES[BOSS_HIT_SOUND]);
    }
  } else if (entity.type === GUARDIAN_TYPE) {
    // 末影守卫：同形状契约。v3.15 起受击音与焰魔**统一**为 `BOSS_HIT_SOUND`
    //（原来是守卫专属的 `guardian_hurt`，用户 2026-11-18 裁定统一掉）。
    // 玩家被打仍走 `_damagePlayer` → ignis_hurt，两条路径不混。
    // 2026-12-09：`muteHitSound` 同焰魔那条（镐子打守卫不叠两声）。
    if (!this.guardians) return null;
    result = this.guardians.damage(id, amount, nowMs);
    if (result && !result.dead && !muteHitSound) {
      this.audioManager?.play(BOSS_HIT_SOUND, SOUND_VOLUMES[BOSS_HIT_SOUND]);
    }
  } else return null;
  // v2.51/v2.64：死亡音效 + 死亡特效。**判断落在 `dead` 上而不是 `amount` 上** ——
  // 打中但没死不该响。音量表在 `audio-config.js`（红线 1，不在装配层写字面量）。
  // ⚠️ TNT 爆炸炸死丧尸走另一条路（`_damageEntitiesInRadius`），那里也要接（同一助手）。
  if (result?.dead) this._onEntityDeath(entity, nowMs);
  // v3.30 KV-9：记下本次是否击杀（供 `wasKilled` 回调读）。
  // ⚠️ 必须在 `_onEntityDeath` 之后也保持有效：击杀后实体已 despawn，
  // 重新查 `entities.get(id)` 会得 null ⇒ 不能靠它判。
  this._lastDamageKilled = result?.dead === true;
  // 生命系统显示层：受击后在头顶弹「掉血后还剩的血量」数字。
  // ⚠️ **必须在 `damage()` 之后**（`result.health` 才是掉血后的值），且与死亡音效同位点
  // —— 两条伤害路径（本方法 + `_damageEntitiesInRadius`）都要接，口径一致。
  if (result) this._emitDamageNumber(entity, result.health, nowMs);
  return result;
  },

  /**
 * 击退分发器（v2.65 近战剑）：按实体类型路由到对应 service 的 `knockback()`。
 *
 * 与 `damageEntity()` 同一手法（装配层按类型分发，不给 EntityManager 加玩法接口）。
 *
 * ## 方向在这里算，不在 controller 里
 *
 * controller 只传 `(id, dist)`：它是纯逻辑层，**不持有玩家位置**（依赖方向 §3）。
 * 击退方向 = 「背离玩家」= `normalize(entity.pos - player.pos)` 的水平分量，由本方法用
 * `this.player.physics.pos` 算。
 *
 * ## 退化情形：不猜方向
 *
 * 玩家与实体水平重合（`d < 1e-6`）⇒ 没有可用的「背离玩家」方向。此时**直接返回 false
 * 不击退**，而不是拿 yaw 兜一个方向 —— 两个理由：
 *
 * ① **yaw→前向的口径按实体类型不同**（实测）：丧尸是 `atan2(vx, vz)` ⇒ 前向
 *    `(sin yaw, cos yaw)`；焰魔与飞龙是 `atan2(-dx, -dz)` ⇒ 前向 `(-sin yaw, -cos yaw)`。
 *    在装配层写一张「类型 → 前向公式」表就是红线 1 的第二份权威（那两份公式的权威在
 *    各自的 `zombie-system.js` / `dragon-system.js` / `ignis-boss-agent.js`），且用错一侧的
 *    形态是「Boss 被砍一刀反而扑向玩家」。
 * ② **这个退化态各实体自己已有处理**：焰魔真重叠时走 `overlapEscapeDist` 后退自愈
 *    （v2.62 final review P1-3），丧尸/飞龙则被玩家物理挡住不会真重合。
 *
 * @param {string} id @param {number} dist 击退距离（格，来自 catalog 的 `knockbackDistance`）
 * @returns {boolean} false = 未知 id / 不可击退类型 / 方向退化 / 完全走不动
 */
  knockbackEntity(id, dist) {
  const entity = this.entities.get(id);
  if (!entity) return false;
  const amount = Number.isFinite(dist) ? dist : 0;
  if (!(amount > 0)) return false;
  const [ex, , ez] = entity.state.position;
  const p = this.player?.physics?.pos;
  if (!p) return false;
  const d = Math.hypot(ex - p.x, ez - p.z);
  if (!(d > 1e-6)) return false;   // 方向退化：不猜（见上）
  const dx = ((ex - p.x) / d) * amount;
  const dz = ((ez - p.z) / d) * amount;
  if (entity.type === 'zombie') return this.zombies.knockback(id, dx, dz);
  if (entity.type === PASSIVE_TYPE) return this.passives ? this.passives.knockback(id, dx, dz) : false;
  if (entity.type === CREEPER_TYPE) return this.creepers ? this.creepers.knockback(id, dx, dz) : false;
  if (entity.type === SOLDIER_TYPE) return this.soldiers ? this.soldiers.knockback(id, dx, dz) : false;
  if (entity.type === IGNIS_TYPE) return this.ignises ? this.ignises.knockback(id, dx, dz) : false;
  if (entity.type === DRAGON_TYPE) return this.dragons ? this.dragons.knockback(id, dx, dz) : false;
  /**
   * 末影守卫：**与焰魔同口径**（用户 2026-11-11 裁定）。
   *
   * ⚠️⚠️ 这里曾经是硬早退 `return false`（v2.91 按原版 `KNOCKBACK_RESISTANCE = 1.0`
   * 判「完全免疫击退」）。已撤销 —— 那条判断把**两件不同的事**混成了一件：
   *
   * · **不动如山**（`guardian-boss-agent.js` 的 `_ringIntent` 死区站定）：玩家贴身推它时
   *   它**不主动退让**。这是每帧的走位策略，与击退无关，本次未碰。
   * · **受击后退**（本方法）：挨了一剑没死就往后退一小步。这是一次性位移反馈 ——
   *   用户要的「回退动作」正是这一条（焰魔 v2.65 的同口径实现）。
   *
   * 原版 `KNOCKBACK_RESISTANCE = 1.0` 指的是**击退附魔/爆炸的位移**（本仓无该机制），
   * 而不是「被剑砍有无受击反馈」—— 后者在焰魔那边已经定为「一律后退一小步」。
   *
   * 服务层 `GuardianService.knockback()` 与渲染层 `GuardianRenderer.noteKnockback()`
   * 早就齐备（v2.91 装配时就接了 `onKnockback` 钩子），只有这一行挡着。
   */
  if (entity.type === GUARDIAN_TYPE) return this.guardians ? this.guardians.knockback(id, dx, dz) : false;
  return false;
  },

  /**
 * 摸一下小动物（2026-12-03 用户裁定）：沿「背离玩家」水平方向推开
 * `PASSIVE.touchDistance`（1.0 格）+ 置红闪，**不扣血、不逃跑**。
 *
 * ## 方向在这里算，不在 player 里
 *
 * 与 `knockbackEntity()` 同一口径：`normalize(entity.pos − player.pos)` 的水平分量。
 * 准心对着动物时它与「视线前向的水平分量」同向（用户原话「朝向十字准心的方向」）。
 *
 * ## 为何不复用 `knockbackEntity()`
 *
 * 它按 catalog 的 `knockbackDistance`（0.9）推、不带红闪，且 service 侧会写 flee 态。
 * touch 是**交互反馈**而不是受击：距离取 `PASSIVE.touchDistance`、要红闪、不逃跑。
 * 两个语义各自一条路径，不在既有玩法路径上开「如果是 touch 就跳过」的分支。
 *
 * ## 退化情形：不猜方向
 *
 * 水平重合（d ≤ 1e-6）⇒ 直接 false，理由同 `knockbackEntity`：yaw→前向的口径按实体类型不同，
 * 在装配层写一张「类型→前向公式」表就是红线 1 的第二份权威。
 *
 * ## 音效（用户 2026-12-07：「玩家徒手推动物的时候，增加一个音效：touch.mp3」）
 *
 * 触发口径 = **摸到就响**（用户在同日 `ask_user_question` 里选的），含「贴墙推不动」那一次：
 * 那种情形下红闪照样置上，声音是玩家确认「摸到了」的唯一持续反馈（红闪只 200ms）。
 * ☠️ **留尸期不响**：尸体不是「摸到」—— 那一支在 `_displace` 里 `st=null`（完全不做事，
 * 连红闪都不置），无反馈时出声就是「点了就响」。这里提前读同一个 `state.dead` 字段，
 * 不是另立一份判据（service 侧也是读它）。
 * ☠️ **必须在 `passives.touch()` 之前播**：`touch()` 的返回值是「是否推动了」，
 * 拿它做门控会把「贴墙推不动」这一支静默成无声，而那正是用户否掉的读法。
 * ☠️ **不得在 `PassiveService.touch()` 里播**：`entities/` 是同构层（红线 8，不得碰音频/DOM）。
 *
 * @param {string} id @returns {boolean} false = 未知 id / 非 passive / 方向退化 / 留尸期 / 完全走不动
 */
  touchPassive(id) {
  const entity = this.entities.get(id);
  if (!entity || entity.type !== PASSIVE_TYPE || !this.passives) return false;
  const p = this.player?.physics?.pos;
  if (!p) return false;
  // 留尸期不可摸（连红闪都不置）⇒ 不得出声（见上面「留尸期不响」）
  if (entity.state.dead) return false;
  const [ex, , ez] = entity.state.position;
  const d = Math.hypot(ex - p.x, ez - p.z);
  if (!(d > 1e-6)) return false;
  const k = PASSIVE.touchDistance / d;
  // 音量走 `SOUND_VOLUMES`（红线 1）：调音量只改那张表。
  // 素材 `touch.mp3` 自 2026-12-09 起同时服务徒手打敌人（见 `ARM_HIT_SOUND`）。
  this.audioManager?.play(ARM_HIT_SOUND, SOUND_VOLUMES[ARM_HIT_SOUND]);
  // 时间基准必须 performance.now()（与渲染层红闪判定同源，禁 Date.now()）
  return this.passives.touch(id, (ex - p.x) * k, (ez - p.z) * k, performance.now());
  },

  /**
 * 徒手打一下敌人（2026-12-09 用户：「手臂击打丧尸 / 苦力怕 / soldier」）。
 *
 * ## 三条用户裁定
 *   ① **每击打一次扣 1 血**（`ARM_PUNCH.damage`）；
 *   ② **退避一格**（`ARM_PUNCH.knockbackDistance`）—— 用户原话「跟用剑砍他们的退避效果
 *      一样，只是移植到手臂上来」，故**直接复用 `knockbackEntity()`**（同一份服务层位移 +
 *      渲染层补间，不是另写一条）；
 *   ③ 射程 10 格（`ARM_PUNCH.range`，与摸小动物一致，用户 2026-12-09 选定）。
 *
 * ## 为何不走 `touchPassive` / 不给 service 加新方法
 *
 * 「打」= 伤害 + 击退 + 红闪 + 伤害数字 + 死亡音与特效，**与武器完全同构** ⇒ 复用
 * `damageEntity()`（含士兵班组报警 / 死亡音 / 爆散 / 伤害数字的全部接线）与
 * `knockbackEntity()`。在 service 层新开一个 `punch()` 只会复制一份同样的逻辑
 * （红线 1 精神：不为新入口复制既有玩法路径）。
 *
 * ☠️ **必须 `ignoreIFrames: true`**：苦力怕有 200ms 无敌帧，按住左键连点时第二下会被吞
 *   ⇒ 违反「每击打一次都让对方血量减 1」。丧尸/士兵本来就没有无敌帧，该参数对它们无作用。
 *
 * ## 退化情形：不猜方向
 *
 * 水平重合（d ≤ 1e-6）⇒ 击退方向退化。此时**仍要扣血**（用户口径是「每击打一次都减 1」），
 * 只跳过击退 —— `knockbackEntity()` 自己对退化返回 false，伤害不受它影响。
 *
 * @param {string} id
 * @param {readonly string[]} [hittableTypes] 允许受理的类型清单。**缺省 `ARM_HITTABLE_TYPES`**
 *   ⇒ 既有调用点（单测/spec 直接调 `punchEntity(id)`）逐位不变。镐子传 `PICKAXE_HITTABLE_TYPES`。
 * @returns {boolean} false = 未知 id / 非 `hittableTypes` 类型
 */
  punchEntity(id, hittableTypes = ARM_HITTABLE_TYPES) {
  const entity = this.entities.get(id);
  // ☠️ **必须再过一道类型门**：装配层入口不能假定调用方（Player 射线）已经过滤过。
  //    未来任何新调用点直接传 id 就能打到 Boss / 小动物 —— 而手臂**刻意**打不到 Boss，
  //    镐子能（用户 2026-12-09 第二轮裁定），故这道门必须**按调用方传的表**判。
  if (!entity || !hittableTypes.includes(entity.type)) return false;
  const now = performance.now();
  // ☠️ **`muteHitSound: true` 是必需的**（2026-12-09 用户：「都换成 touch.mp3」）：
  // soldier 分支自带 `carbine_impact_wet`（用户 2026-11-24 定的），不静音就是两声。
  // 枪/剑/TNT 打 soldier 不传这个参数 ⇒ 照旧响（零回归）。
  const result = this.damageEntity(id, ARM_PUNCH.damage, now,
    { ignoreIFrames: true, muteHitSound: true });
  if (!result) return false;
  // 手臂击中音：`touch.mp3`（用户 2026-12-09 裁定统一用它，含苦力怕/丧尸/soldier）。
  // ☠️ **必须在 `damageEntity` 之后、且与「未命中/未知 id」的早退分开**：
  //    `damageEntity` 内部已可能播了死亡音（致死一击），这里再播 touch 会叠成两声；
  //    但用户口径是「击中一次就配上声音」⇒ **致死那一下也要响**（与 `SOLDIER_HIT_SOUND`
  //    「致死不播」的口径刻意不同：那条是为了不与死亡音叠加，而本条是用户对「击中」的
  //    明确要求 —— 击杀时听到的是 touch + 死亡音两声）。
  // ⚠️ 音量走 `SOUND_VOLUMES`（红线 1），不在装配层写字面量。
  this.audioManager?.play(ARM_HIT_SOUND, SOUND_VOLUMES[ARM_HIT_SOUND]);
  // 致死一击不击退（实体已 despawn 或已置 dead，`knockbackEntity` 自己会拒收）。
  // 伤害不受击退成败影响：贴墙推不动时照样扣了 1 血。
  if (!result.dead) this.knockbackEntity(id, ARM_PUNCH.knockbackDistance);
  return true;
  },

  /**
 * 实体死亡时的音效与特效（v2.64，用户 2026-11-07）。
 *
 * **两条伤害路径共用**（`damageEntity` + `_damageEntitiesInRadius`），口径一致。
 *
 * 死亡音**按类型分型**（v2.64 用户裁定：「焰魔死亡的音效 ignis_die.ogg，飞龙的死亡音效
 * 也是 ignis_die.ogg」，丧尸沿用 v2.51 的 `z_die`）：
 *   · zombie → `z_die`（音量 0.3，mc-lite `TurretManager.js:286` 原值）；
 *   · dragon / ignis → `ignis_die`。
 *
 * 死亡特效（用户裁定形态 = 碎块爆散）：在身体中心向全球面撒一簇碎块
 * （`block-hit-fx.spawnDeathBurst`，复用枪击碎块池，不开第二个池）：
 *   · 丧尸 → 绿色（皮肤色）+ `DEATH_BURST` 口径；
 *   · 焰魔 → 火焰色 + `IGNIS_DEATH_BURST` 口径（v2.64b 用户追问后补上：体型更大 ⇒
 *     块更多、块更大、炸得更开）；
 *   · 飞龙本期不做（用户未要求；池子通用，要加是一行调用）。
 *
 * ⚠️ **爆散锚点 = 身体中心**（不是脚底）：丧尸 `position` 是脚底，身体中心 = `y + height/2`。
 * 用脚底会让碎块从地里往上炸（观感是「地面炸了」而不是「身体炸了」）。
 *
 * @param {import('../entities/entity-manager.js').Entity} entity 刚死亡的实体
 * @param {number} nowMs `performance.now()` 基准
 */
  _onEntityDeath(entity, nowMs, { silent = false } = {}) {
  const type = entity.type;
  const state = entity.state;
  if (type === CREEPER_TYPE) {
    // 苦力怕被武器打死（不是自爆）：绿色碎块爆散。自爆路径已由爆炸特效覆盖。
    const hex = CREEPER_COLOR;
    const color = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    const [x, y, z] = state.position;
    this.blockHitFx.spawnDeathBurst([x, y + CREEPER.height / 2, z], color, nowMs);
  } else if (type === PASSIVE_TYPE) {
    // 批次二：被动生物死亡 —— 碎块爆散（色取该 species 主色）。
    // ⚠️ **无死亡音**（本轮无猪牛羊音效素材，按用户「音效不烘焙」裁定不新增）。
    // ⚠️ 锚点同丧尸/士兵：**身体中心**（脚底 + height/2），用脚底会读作「地面炸了」。
    const hex = (PASSIVE_MODEL[state.species] ?? PASSIVE_MODEL.pig).color;
    const color = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    const [x, y, z] = state.position;
    const h = (PASSIVE_SPECIES[state.species] ?? PASSIVE_SPECIES.pig).height;
    this.blockHitFx.spawnDeathBurst([x, y + h / 2, z], color, nowMs);
  } else if (type === 'zombie') {
    // ⚠️ `silent` 是 TNT 半径杀伤路径用的（一发炸死 N 只只响一声，聚合在调用方）；
    // 特效不静默 —— 每只死亡的丧尸都要有自己的碎块爆散。
    if (!silent) this.audioManager?.play('z_die', SOUND_VOLUMES.z_die);
    // 绿色碎块爆散：颜色取丧尸头部皮肤绿（`zombie-model.js` 的唯一权威，不写死字面量）。
    const hex = ZOMBIE_MODEL_DEFS.head.fallbackColor;
    const color = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    const [x, y, z] = entity.state.position;
    this.blockHitFx.spawnDeathBurst([x, y + ZOMBIE.height / 2, z], color, nowMs);
  } else if (type === SOLDIER_TYPE) {
    // 士兵阵亡：v3.36c 起用专属音 `carbine_kill.mp3`（用户 2026-11-24 第四轮裁定）。
    // ⚠️ 在此之前复用丧尸的 `z_die`（v3.35 的「本轮不做士兵专属音效」）。
    // ⚠️ `silent` 与丧尸分支同口径：TNT 一发炸死 N 只时只响一声（聚合在调用方）。
    // 爆散色取装甲灰（从 soldier-geometry 的常量派生，不写字面量）。
    if (!silent) {
      this.audioManager?.play(SOLDIER_DEATH_SOUND, SOUND_VOLUMES[SOLDIER_DEATH_SOUND] ?? 0.11);
    }
    const hex = SOLDIER_COLORS.ARMOR;
    const color = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    const [x, y, z] = entity.state.position;
    this.blockHitFx.spawnDeathBurst([x, y + SOLDIER.height / 2, z], color, nowMs);
  } else if (type === DRAGON_TYPE || type === IGNIS_TYPE) {
    this.audioManager?.play('ignis_die', SOUND_VOLUMES.ignis_die);
    // v2.64b：焰魔死亡碎块爆散（火焰色，Boss 口径）。飞龙不做（用户未要求）。
    // ⚠️ 锚点同丧尸：身体中心（脚底 + height/2），用脚底会读作「地面炸了」。
    if (type === IGNIS_TYPE) {
      const [x, y, z] = entity.state.position;
      this.blockHitFx.spawnDeathBurst(
        [x, y + IGNIS.height / 2, z], IGNIS_DEATH_COLOR, nowMs, { burst: IGNIS_DEATH_BURST },
      );
    }
  } else if (type === GUARDIAN_TYPE) {
    // 守卫：专属死亡音 + 主题紫碎块爆散（眼睛层主色）。
    // ⚠️ 锚点同丧尸/焰魔：**身体中心**（脚底 + height/2），用脚底会读作「地面炸了」。
    this.audioManager?.play('guardian_die', SOUND_VOLUMES.guardian_die);
    const [x, y, z] = entity.state.position;
    this.blockHitFx.spawnDeathBurst(
      [x, y + GUARDIAN.height / 2, z], GUARDIAN_DEATH_COLOR, nowMs, { burst: IGNIS_DEATH_BURST },
    );
  }
  },

  /**
 * 在实体头顶弹出「掉血后还剩的血量」浮动数字（生命系统显示层，用户 2026-11-05）。
 *
 * 显示的是**剩余血量**（不是伤害值）—— 用户明确要「掉血之后还剩的血量」。
 *
 * ⚠️ **锚点 Y 按实体类型取**：丧尸 / 焰魔 `position` 是脚底 → 头顶 = `y + ZOMBIE.height` /
 * `y + IGNIS.height`；龙 `position` 是身体中心 → 头顶 = `y + DRAGON_CORE_OBB.halfExtents[1]`。
 * 常量都从各自 config import，不写字面量（红线 1）。
 *
 * ⚠️ **首帧位置 `initial` 与逐帧 `anchor()` 必须共用同一个 `headY`**（v2.59）：曾经两处各写一份三元式，
 * `anchor()` 漏了焰魔分支 ⇒ 焰魔的数字首帧在头顶（脚底 + 3.25），下一帧就被拉进龙的口径（+1.875，胸口）。
 * 「数字弹出来了、内容也对」的断言抓不到它，只有锚点高度能（`health-hud.spec.mjs` 的 Boss2 用例）。
 *
 * ⚠️ **致命一击也有数字**：实体同帧 despawn，故锚点函数首次调用即返回 null ——
 * 用发射时刻的 `initialPos` 兜底，数字冻结在死亡位置继续上浮淡出。
 *
 * ⚠️ **传 `entity.id` 启用「同实体只显示最新数字」**（用户 2026-11-05 追加）：
 * 机枪连射时每次命中都弹数字，旧的还没淡出会叠在一起不可读 —— 新数字直接顶掉旧的。
 *
 * @param {import('../entities/entity-manager.js').Entity} entity 被击中的实体
 * @param {number} remaining 掉血后的剩余血量
 * @param {number} nowMs
 */
  _emitDamageNumber(entity, remaining, nowMs) {
  if (!this._damageNumbers) return; // 构造期/装配顺序错时的纵深防御
  const state = entity.state;
  const [x, y, z] = state.position;
  // 头顶 y 的唯一权威（`initial` 与逐帧 `anchor` 共用，见上方说明）
  const headY = (t, baseY) => t === 'zombie'
    ? baseY + ZOMBIE.height
    : t === PASSIVE_TYPE
      // 批次二：被动生物脚底语义，身高逐 species（猪 0.9 / 牛 1.4 / 羊 1.3）。
      // ⚠️ 漏这一支会落到飞龙口径（身体中心 +1.875）⇒ 数字飘在天上。
      ? baseY + (PASSIVE_SPECIES[state.species]?.height ?? 0.9)
      : t === CREEPER_TYPE
        ? baseY + CREEPER.height
    : t === SOLDIER_TYPE
      ? baseY + SOLDIER.height
    : t === IGNIS_TYPE
      // ⚠️ 焰魔的 `position` 是**脚底**（地面实体）⇒ 头顶 = y + IGNIS.height
      ? baseY + IGNIS.height
      : t === GUARDIAN_TYPE
        // ⚠️ 守卫同理（脚底语义）。**漏这一支会落到飞龙口径**（身体中心 +1.875），
        // 数字飘在胸口而不是头顶（焰魔 v2.59 踩过，health-hud.spec.mjs 有同类用例）。
        ? baseY + GUARDIAN.height
        : baseY + DRAGON_CORE_OBB.halfExtents[1];
  const initial = [x, headY(entity.type, y), z];
  const type = entity.type;
  // ⚠️ **捕获 generation**（红线 7 版本协议在实体侧的对应物）：丧尸 id 从 slot 池复用
  // （`z0`~`z19`），若锚点只按 id 查，旧丧尸的冻结死亡数字会**挂到同 id 重生的新丧尸身上**
  // （形态：新丧尸头顶飘着旧的「0」）。代数不符即返回 null（数字保持冻结）。
  const gen = entity.generation;
  // 锚点函数：实体活着返回头顶世界坐标；已 despawn 返回 null（数字冻结）。
  // ⚠️ 每帧重查 `entities.get(id)` 而不是闭包捕获 state —— state 是逐帧重建的
  // （`createState` 不变式），捕获旧引用会读到过期的 position。
  const anchor = () => {
    const e = this.entities.get(entity.id);
    if (!e || e.type !== type || e.generation !== gen) return null;
    const [ex, ey, ez] = e.state.position;
    return [ex, headY(type, ey), ez];
  };
  this._damageNumbers.spawn(
    String(Math.max(0, Math.round(remaining))), anchor, initial, nowMs, entity.id,
  );
  },

  // ---- M8 TNT 公开 API ----

  /**
 * 引爆一格 TNT（M8 唯一爆炸入口）。三条路径（左键挖块 / 枪击命中 / 连锁到期）都经此处。
 *
 * 顺序固定（规格 §2.2）：① **去重** → ② 算范围 → ③ 移除引爆格自身 → ④ 破坏事务 →
 * ⑤ 入队连锁 → ⑥ 伤害丧尸 → ⑦ 音效与特效。
 *
 * ⚠️ **去重必须在本函数内**（不能只在 `player.igniteTnt` 里）：连锁队列与枪击路径都直接
 * 调本函数，若去重只在 player 侧，A↔B 两格相距 ≤2 的 TNT 会**永久互爆**
 * （A 炸 → 入队 B → B 到期炸 → 入队 A → …），`_tntExploded` 无界增长。
 * mc-lite 同口径：四个引爆入口（`:172` ctrl+左键 / `:617` 连锁 / `:1048` / `:1083` 子弹命中）
 * 全部先 `has` 再 `add`。
 *
 * ⚠️ **移除引爆格自身独立于破坏开关**：mc-lite `explode()` 的 `removeBlock` 只以
 * 「该格是 tnt」为条件（`PlayerInteraction.js:683-688`），而 `canTntDestroyBlocks` 门控只包住
 * 周围 3×3×3 的 `removeBlocksBatch`（`:608-614`）。若把自身移除塞进破坏开关内，默认关闭时
 * 被引爆的 TNT 方块永不消失 → 连锁链永不终止（这是 mc-lite 的链能终止的原因：
 * `:620` 先 removeBlock 再 explode）。
 *
 * ⚠️ **去重键的生命周期 = 一次引爆的进行中**（v2.97 修，用户报告「相邻 TNT 连锁后有些方块
 * 没消失、再点也没反应」）。键在**每次调用的出口无条件释放**，**包括中心格已经不含 TNT 的
 * 早退路径**（连锁幽灵项 / 枪击命中的格已被别处删掉 / column 暂时卸载导致写不进世界）。
 * 曾经的写法把 `delete(key)` 放在 `if (中心格是 tnt)` 之内 ⇒ 中心格是空气时键永久残留 ⇒
 * ① 该格**未来**放的 TNT 被 `has(key)` 静默拒绝引爆（方块永远炸不掉也永远不消失）；
 * ② 残留键参与 `_applyExplosion` 的 `pending` 过滤，把真 TNT 排除出破坏事务。
 *
 * ⚠️ **不在此加「中心格必须仍是 TNT 才引爆」的门控**（v2.97 曾试过、已回退）：① mc-lite 的
 * 到期回调也不重新校验（`PlayerInteraction.js:619-623`），本仓 `_updateTntChain` 的注释
 * 明确禁止这个偏离；② 它会顺带把语义改成「玩家可以在 500~1100ms 窗口内拆掉引信」——
 * 那是没被要求的玩法变更。**重复引爆靠第 ⑤ 步的入队去重解决**，不靠到期时重验。
 *
 * @param {number} x @param {number} y @param {number} z
 * @returns {boolean} false = 去重命中（已引爆过），零世界写入
 */
  explodeTnt(x, y, z) {
  // ① 去重（唯一入口 —— 三条路径共用同一集合）
  const key = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
  if (this._ignitingTnt.has(key)) return false;
  this._ignitingTnt.add(key);
  // ①b 这一格若已在连锁队列里排期（玩家在 500~1100ms 窗口内抢先引爆）：撤掉排期项。
  //     不撤的话它到期时会再炸一次「空爆炸」—— 方块一格不少，却多一发音效/伤害/特效
  //     （v2.97 实测：三连 TNT 的 exploded 计数为 4 而非 3，就是重项造成的）。
  if (this._tntScheduled.delete(key)) {
    this._tntChain = this._tntChain.filter((t) => `${t.x},${t.y},${t.z}` !== key);
  }

  const result = computeExplosion({ world: this.world, registry: this.registry, center: [x, y, z] });
  const tntId = this.registry.idOf('tnt');
  // ③ 移除引爆格自身（**不受破坏开关影响** —— 见上方 ⚠️）
  if (this.world.getBlockId(result.center[0], result.center[1], result.center[2]) === tntId) {
    this.editor.setBlock({ x: result.center[0], y: result.center[1], z: result.center[2], id: 0 });
  }
  // ③b 键存活期到此结束 —— **无条件释放**（mc-lite `:687` 只在该格确实是 tnt 时删，
  //     但那正是「键永久残留」的来源，见开头 ⚠️）。中心格非 TNT 时键也必须走，
  //     否则该格之后再也炸不掉。
  this._ignitingTnt.delete(key);
  this._applyExplosion(result);
  return true;
  },

  /**
 * 爆炸执行（v2.44 从 `explodeTnt` 抽出，**不碰去重集合**）。
 *
 * ⚠️ **为什么必须抽出来、火球不能直接调 `explodeTnt`**（Review Focus 1）：
 * `explodeTnt` 的去重集合 `_ignitingTnt` 以「格坐标」为键，语义是「这个 TNT 格已引爆过」。
 * 火球爆炸的格**不是 TNT**，若走 `explodeTnt` 会把那个格的键永久留在集合里 ——
 * 之后玩家在同一格放 TNT 引爆会返回 false **静默不爆**（方块层面看不出，
 * 只有「先炸火球再放 TNT」的对照能抓 —— `tests/dragon-fireball.spec.mjs` 的负向验证）。
 *
 * ⚠️ **入参是 `computeExplosion` 的结果**（不是坐标）：TNT 路径在 self-removal 之前
 * 就算好了 result（chain 不含中心格，`explosion.js` 的 `dx===0&&dy===0&&dz===0 continue`），
 * 火球路径直接算 —— 两条路径共享本函数，行为逐位一致。
 *
 * @param {{center:[number,number,number], destroy:Array, chain:Array}} result
 * @param {{effect?: 'cinder', at?: number[], normal?: number[], hitKind?: 'block'|'entity'}|null} [fx]
 *        传 `effect:'cinder'` 则视觉改用 Cinder Fall 落点特效（爆壳+冲击环+粒子+碎块），
 *        伤害/破坏/TNT 连锁/音效口径逐位不变；缺省/TNT/苦力怕仍走原两层爆炸特效。
 */
  _applyExplosion(result, fx = null) {
  // ④ 破坏事务（周围 3×3×3，受开关门控）。⚠️ **过滤掉待爆 TNT** —— 否则连锁 TNT 会被
  //    自己的破坏事务删掉（连锁静默丢失：pending 队列里有它，但它已经是空气了）。
  //
  // ⚠️ **过滤集合必须包含本批连锁项，不能只查 `this._ignitingTnt`**（实测修正了计划的写法）：
  //    本函数里破坏事务（④）跑在连锁入队（⑤）**之前**，此刻本批连锁 TNT 还没进
  //    `_ignitingTnt` → 只查该集合会让过滤恒不命中。mc-lite 同口径：`:605-606` 构造
  //    `ignitingKeys = new Set(ignitingTNTs)` 后**再 add 本批 `tntToIgnite` 的全部键**，
  //    `:610` 才用它过滤 —— 即「已有去重键 ∪ 本批待爆项」。
  if (this.canTntDestroyBlocks && result.destroy.length > 0) {
    const pending = new Set(this._ignitingTnt);
    for (const t of result.chain) pending.add(`${t.x},${t.y},${t.z}`);
    // ☠️ **核弹必须从破坏事务里过滤掉**（2026-12-22，Review Focus 1）：
    // 漏了则 `tntDamage=true` 时 TNT 直接把核弹从世界删了 —— 既不爆炸也不走 5 秒引信，
    // 用户要的「引信 + 逃跑窗口」静默失效。过滤后由 ⑥d 的 5×5×5 扫描点燃它。
    const nukeId = this.registry.idOf(NUKE_BLOCK_NAME);
    this.editor.setBlocks(result.destroy
      .filter((c) => !pending.has(`${c.x},${c.y},${c.z}`)
        && this.world.getBlockId(c.x, c.y, c.z) !== nukeId)
      .map((c) => ({ x: c.x, y: c.y, z: c.z, id: 0 })));
  }
  // ⑤ 入队连锁。**performance 基准 —— 禁止 Date.now()**（Global Constraints：
  //    两者相差约 17 亿毫秒，混用会让到期判定恒真 → 连锁立即全炸）
  //
  // ⚠️ **同格必须去重**（v2.97 修）：`computeExplosion` 只在**引爆的那一帧**枚举 5×5×5。
  //    首爆把 B、C 一起入队后，B 先炸时又把仍是 TNT 的 C 搜进了 chain ⇒ 队列里 C 有两项。
  //    C 被 B 那一项引爆后，**它自己的那一项到期时中心格已是空气** → 一次幽灵爆炸
  //    （计数 +1、音效/伤害/特效各多一次），且那一步的早退路径当年还泄了去重键。
  //    去重集合在 ③ 已释放（键生命周期只覆盖「进行中」），所以这里必须自己按格去重 ——
  //    判据是 `_tntScheduled`（「已排期、尚未引爆」的格集合），**不是 `_tntChain`**：
  //    `_updateTntChain` 在逐项引爆前把本帧到期的项**整批**从队列里抽走 ⇒ 只查
  //    `_tntChain` 时同批的两个项互相看不见，去重会失效（v2.97 实测：三连仍重复入队）。
  const now = performance.now();
  for (const t of result.chain) {
    const chainKey = `${t.x},${t.y},${t.z}`;
    if (this._tntScheduled.has(chainKey)) continue;
    this._tntScheduled.add(chainKey);
    this._tntChain.push({ x: t.x, y: t.y, z: t.z, dueAt: now + t.delayMs });
  }
  // ⑥ 半径 4 格内丧尸受 50 伤害
  this._damageEntitiesInRadius(result.center, EXPLOSION_DAMAGE_RADIUS, EXPLOSION_DAMAGE, now);
  // ⑥b 半径内矿车摧毁（mc-lite 爆炸段语义；不掉落物品）
  if (this.minecarts) this.minecarts.destroyInRadius(result.center, MINECART.explosionRadius);
  // ⑦ 音效与特效同帧。音效出处 = mc-lite `PlayerInteraction.js:673`（音量 0.4）；
  //    特效出处 = `World.js:1296 spawnExplosionParticles` —— **两层叠加**：① 序列帧
  //    billboard（`ParticleSystem.js:177`）② 球体扩张（`World.js:1301-1311`，注释原文
  //    「作为底层增强」）。mc-lite 就是这个顺序（billboard 先、球体后），此处照搬。
  this.audioManager?.play('explosion', 0.4);
  // ⚠️ **两层共用同一坐标与同一时间戳**：坐标须 +0.5 换算成块中心（mc-heavy 模板坐标以
  //    块底角为原点，mc-lite 特效位置是 `x+0.5,y+0.5,z+0.5`）；时间戳须 `performance.now()`
  //    基准（M6 活跃约束，禁止 `Date.now()` —— 两者相差约 17 亿毫秒）。
  const burstPos = [
    result.center[0] + 0.5, result.center[1] + 0.5, result.center[2] + 0.5,
  ];
  if (fx && fx.effect === 'cinder') {
    // 飞龙火球：视觉沿用玩家持剑 Cinder Fall 落点特效（用户裁定）
    const fxAt = Array.isArray(fx.at) ? fx.at : burstPos;
    this.cinderFall.burst(fxAt, now, fx.hitKind === 'entity' ? 'entity' : 'block',
      this.camera.position.toArray(), fx.normal ?? null);
    this.blockHitFx?.spawnDeathBurst(fxAt, CINDER_DEBRIS_COLOR, now, {
      count: WEAPONS[WEAPON_IDS.SWORD].cinderFall.debrisCount,
    });
  } else {
    this.explosionSprite.spawn(burstPos, now);
    this.explosionRenderer.burst(burstPos, now);
  }
  // ⑥c 爆炸半径内的烟花方块 → 开启（2026-12-06 用户：「只要被 tnt 炸到就始终开启烟花」）。
  // ☠️ **不受 `canTntDestroyBlocks` 门控**：那个开关管的是**炸地形**，而这里是**触发状态**。
  //   默认关着时若被它门控，烟花方块永远不会被 TNT 开启（用户需求直接失效）。
  // ☠️ **半径用 5×5×5 连锁半径（与 `computeExplosion` 的 chain 同口径）**：
  //   同一发爆炸能连锁到 2 格外的 TNT，也应当能点亮 2 格外的烟花方块。
  // ☠️ **即使 `canTntDestroyBlocks` 开着、该格马上会被炸掉也先开启**：
  //   开启后下一帧方块就没了，系统侧会注销它 —— 顺序无关。
  if (this.fireworks) {
    const fwId = this.registry.idOf(FIREWORK_BLOCK_NAME);
    const [cx, cy, cz] = result.center;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          if (this.world.getBlockId(cx + dx, cy + dy, cz + dz) !== fwId) continue;
          this.fireworks.turnOn(cx + dx, cy + dy, cz + dz);
        }
      }
    }
  }
  // ⑥d 爆炸半径内的核弹 → 点燃（2026-12-22）。与 ⑥c 烟花同口径，但**一处刻意不同**：
  // ☠️ **不得跳过中心格**（烟花的 ⑥c 跳过它，是因为 TNT 引爆时中心格是 TNT 自己、
  //   已被 `explodeTnt` 移除，那裡不可能有烟花方块）。
  //   核弹不同：`_applyExplosion` 也被**飞龙火球 / 苦力怕自爆**调用，它们的 `result.center`
  //   可以正好是一格核弹 —— 此时 ④ 的过滤让它不被删（`destroy` 含它），而 ⑥d 再跳过中心格
  //   就会让核弹**完好无损、什么都不发生**（静默失效）。故中心格也要点燃。
  // ☠️ **不受 `canTntDestroyBlocks` 门控** —— 那个开关管的是**炸地形**，而这里是**触发状态**；
  //   且核弹已在上面的 ④ 破坏事务里被过滤掉（不会被直接删）。
  // ☠️ **半径用 5×5×5 连锁半径**（与 `computeExplosion` 的 chain / ⑥c 烟花同口径）：
  //   同一发爆炸能连锁到 2 格外的 TNT，也应当能点燃 2 格外的核弹。
  //   `igniteNuke` 内部去重（已在引信中 ⇒ false，不重置计时）。
  if (this.nuke) {
    const nukeId = this.registry.idOf(NUKE_BLOCK_NAME);
    const [cx, cy, cz] = result.center;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (this.world.getBlockId(cx + dx, cy + dy, cz + dz) !== nukeId) continue;
          this.igniteNuke(cx + dx, cy + dy, cz + dz);
        }
      }
    }
  }
  this._tntExploded++;
  },

  /**
 * 半径内实体伤害（TNT 路径）。
 *
 * ⚠️ **士兵 Epic：从「只遍历丧尸」改为「丧尸 + 士兵」**（用户明确要 TNT 也能击伤士兵）。
 * 仍**不扫 EntityManager 全量集合** —— 那会把弹丸/矿车也炸伤（既有对照用例钉着 probe 不受影响）。
 * @param {[number,number,number]} center @param {number} radius
 * @param {number} damage @param {number} nowMs
 */
  _damageEntitiesInRadius(center, radius, damage, nowMs) {
  const cx = center[0] + 0.5, cy = center[1] + 0.5, cz = center[2] + 0.5;
  let killed = false;
  const groups = [
    { list: this.zombies.activeEntities(), svc: this.zombies, half: ZOMBIE.height / 2 },
    // 士兵与丧尸同尺寸，但 half 从各自 config 派生（不共享字面量）
    ...(this.soldiers ? [{
      list: this.soldiers.activeEntities().filter((e) => !e.state.dead),
      svc: this.soldiers, half: SOLDIER.height / 2,
    }] : []),
    // 苦力怕（批次二）：TNT 半径杀伤也能炸死它。half 从 config 派生。
    ...(this.creepers ? [{
      list: this.creepers.activeEntities().filter((e) => !e.state.dead && !e.state.exploded),
      svc: this.creepers, half: CREEPER.height / 2,
    }] : []),
    // 批次二：被动生物。**第三份清单** —— 漏了它就是「枪打得到而 TNT 炸不到」。
    // half 逐 species 取（猪 0.9 / 牛 1.4 / 羊 1.3），故逐实体算而不是组级常量。
    ...(this.passives ? [{
      list: this.passives.activeEntities().filter((e) => !e.state.dead),
      svc: this.passives, half: null,   // null = 逐实体按 species 算
    }] : []),
  ];
  for (const group of groups) {
    for (const entity of group.list) {
      const [px, py, pz] = entity.state.position;
      const half = group.half ?? ((PASSIVE_SPECIES[entity.state.species]?.height ?? 0.9) / 2);
      const dy = py + half;
      if (Math.hypot(px - cx, dy - cy, pz - cz) > radius) continue;
      if (group.svc.damage(entity.id, damage, nowMs)?.dead) {
        killed = true;
        this._onEntityDeath(entity, nowMs, { silent: true });
      }
      const after = group.svc.get(entity.id);
      this._emitDamageNumber(entity, after ? after.health : 0, nowMs);
    }
  }
  if (killed) this.audioManager?.play('z_die', 0.3);
  },

  /**
 * 玩家受伤的唯一入口（v2.64）。
 *
 * 用户 2026-11-07：「玩家被击中时的音效（**不管被谁击中**，只要被击中就有这个音效）
 * ignis_hurt.ogg」。故把「扣血 + 受击音」收成一个方法 —— 将来任何新的伤害源
 * （火球直接扣血、坠落、其它 Boss）都调它，不会再出现「某条路径忘了配音效」。
 *
 * ⚠️ **抽这个方法不是为了少写一行**：v2.64 之前 `applyDamage` 只有一处调用点，
 * 音效本可以直接写在那里。但「不管被谁击中」是一条**对未来生效**的约束 ——
 * 散在调用点的音效无法保证它，唯一入口可以。
 *
 * ⚠️⚠️ **音效与红闪同口径：任何正伤害都响，不看血量是否真的变了**
 *（用户 2026-11-24：「只要玩家被击中就有音效，不管玩家是不是还有血」）。
 *
 * 旧口径是 `if (after < before)`（v2.64），血停在 0 后 after===before ⇒ **静音**。
 * 用户实玩报告「杀一个 soldier 后其他 soldier 再打我就没声了」—— 探针查明真因是
 * **血被打空**（击杀只是时间上的巧合）：满血 40→38 响、1→0 响、**0→0 不响**。
 * ⇒ 改成与红闪同一判据 `amount > 0`（红闪自 v3.29 就是这么做的）。
 * ⚠️ **零伤害/负数仍不响**（那不是「被击中」）。
 *
 * ⚠️⚠️ **红闪的判据与音效不同**（v3.29，用户 2026-11-21 明确要求）：
 * 音效看 `after < before`，而**红闪看 `amount > 0`** ——
 * 用户原话「如果血量掉完，受到攻击时也显示这个掉血的动画」。血停在 0 后
 * `after === before === 0`，用「血量真的变了」作红闪判据会让所有受击都不再闪。
 *
 * ⚠️ 当前四条伤害路径（焰魔 attackRequest / 尖刺 attackFxRequest / 法阵 attackFxRequest /
 * 守卫 attackRequest）**全部是瞬态的一次性判定**，不是每帧 —— 所以「血量为 0 时也用
 * amount > 0 判闪」不会刷成常亮。将来若接入持续伤害源（出血/着火），红闪要自带最小重复间隔。
 *
 * @param {number} amount 伤害格数
 * @param {number} nowMs 帧循环的 `performance.now()` 基准时间戳。
 *   ⚠️ **必须由调用方传入**，不得在方法内新取 —— 同帧两个时基会让红闪的起点与
 *   `_damageFlash.update(nowMs)` 的基准错开一截（帧内耗时），淡出曲线跟着漂。
 *   同 `_consumeIgnisFxRequests` / `_syncBossAudio` 口径。
 * @param {{sound?: string}} [opts] 受击音覆盖（士兵 Epic，用户 2026-11-24）。
 *   缺省 `ignis_hurt`（Boss 近战 / 尖刺 / 法阵）；士兵子弹传 `PLAYER_GUNSHOT_HURT_SOUND`。
 *   ⚠️ **只换音，不叠音**：一次伤害只响一声（否则枪击会变成两声）。
 * @returns {number} 扣血后的剩余血量
 */
  _damagePlayer(amount, nowMs, { sound = 'ignis_hurt' } = {}) {
  const before = this.player.health;
  const after = applyDamage(before, amount);
  this.player.health = after;
  // 红闪：任何正伤害都闪（**不看血量是否真的变了** —— 血为 0 时也要闪）
  if (Number.isFinite(amount) && amount > 0) {
    this._damageFlash?.show(nowMs);
  }
  // 音效：**任何正伤害都响**（与红闪同口径，不看血量是否真的变了）。
  // 用户 2026-11-24：「只要玩家被击中就有音效，不管玩家是不是还有血」。
  if (Number.isFinite(amount) && amount > 0) {
    this.audioManager?.play(sound, SOUND_VOLUMES[sound] ?? 0.5);
  }
  return after;
  },
};
