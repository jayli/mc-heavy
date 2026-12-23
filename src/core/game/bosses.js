// src/core/game/bosses.js — Boss / 火球 / 弹丸 / 尖刺 / 寒箭（拆自 core/game.js）。

import { bossMapAt } from '../../entities/bosses/boss-map.js';
import { bossSlotsFor } from '../../entities/bosses/boss-registry.js';
import { CINDER_TYPE, judgeCinder } from '../../entities/cinder/cinder-system.js';
import { CREEPER, CREEPER_TYPE } from '../../entities/creeper/creeper-config.js';
import { DRAGON_TYPE, FIREBALL, FIREBALL_TYPE } from '../../entities/dragons/dragon-config.js';
import { judgeFireball } from '../../entities/dragons/fireball-system.js';
import { WEAPON_HITTABLE_TYPES } from '../../entities/entity-types.js';
import { GUARDIAN, GUARDIAN_ATTACKS, GUARDIAN_TYPE } from '../../entities/guardian/guardian-config.js';
import { IGNIS, IGNIS_AOE, IGNIS_ATTACKS, IGNIS_SPIKE, IGNIS_TYPE } from '../../entities/ignis/ignis-config.js';
import { PASSIVE_SPECIES, PASSIVE_TYPE } from '../../entities/passive/passive-config.js';
import { SOLDIER, SOLDIER_SHOT, SOLDIER_TRACER, SOLDIER_TYPE } from '../../entities/soldiers/soldier-config.js';
import { judgeSoldierShot, soldierHitChance, soldierMissPoint } from '../../entities/soldiers/soldier-shooting.js';
import { judgeProjectile } from '../../entities/turrets/projectile-system.js';
import { TURRET } from '../../entities/turrets/turret-config.js';
import { hasLineOfSight, shortestAngleDiff } from '../../entities/turrets/turret-system.js';
import { ZOMBIE } from '../../entities/zombies/zombie-config.js';
import { frostDartSweep } from '../../player/weapons/frost-dart.js';
import { stormLanceSweep } from '../../player/weapons/storm-lance.js';
import { WEAPONS, WEAPON_IDS } from '../../player/weapons/weapon-catalog.js';
import { DRAGON_SHOUT, PLAYER_GUNSHOT_HURT_SOUND, SOLDIER_FIRE_SOUND, SOUND_VOLUMES, ignisAttackSound } from '../../render/audio-config.js';
import { carbineSparkParams, carbineSparkSeeds } from '../../render/carbine-fx-config.js';
import { CINDER_DEBRIS_COLOR } from '../../render/cinder-fall-config.js';
import { sigilSpawnPoints } from '../../render/flame-sigil.js';
import { FROST_DART_DEBRIS_COLOR as FROST_DEBRIS_COLOR } from '../../render/frost-dart-config.js';
import { spikeSpawnPoints } from '../../render/spike-fx.js';
import { Toast } from '../../ui/toast.js';
import { computeExplosion } from '../../voxel/explosion.js';


/**
 * 实体**身体中心**相对 `state.position.y` 的偏移（half）—— 「类型 → 中心高度」口径的
 * **唯一权威**（`Game.entityBodyCenter` 与 `_cinderBlast` 共用，2026-12-22 核弹接入）。
 *
 * 从 `_cinderBlast` 的内联三元链**逐字抽出**：
 *   · 丧尸 / 士兵 / 焰魔 / 守卫 / 苦力怕 / 被动生物 = **脚底**语义 ⇒ `height / 2`；
 *   · 飞龙 = **身体中心**语义 ⇒ `0`；
 *   · 被动生物**逐 species** 取（猪 0.9 / 牛 1.4 / 羊 1.3），不是单值；
 *   · 未知类型回落 `0`（与原内联链的 `: 0` 兜底同口径）。
 *
 * ⚠️⚠️ **不得「顺手统一」成 `height / 2`**：飞龙是体心语义，统一会让它偏半个身位，
 * `tests/enemy-wiring.spec.mjs` 的「溅射中心」门当场红。
 *
 * ⚠️ **为什么单独抽 half 而不是只留 `entityBodyCenter`**：`_cinderBlast` 要的是
 * **half 本身**（与 `ey` 相加得中心）。若在那里写 `entityBodyCenter(e)[1] − ey`，
 * 浮点往返 `(y + h) − y ≠ h`（实测 32 处偏差，最大 2.3e-11）⇒ 既有行为不再逐位不变。
 *
 * **模块级纯函数**（不读 `this`）—— 与它的两个消费方同文件。
 *
 * ⚠️ **这是第五处同构三元链**（前四处：damageEntity / knockback /
 *   _onEntityDeath / _emitDamageNumber）—— 漏了某一类型，它的 half 当 0（脚底）
 *   ⇒ 边界几何下静默打不到。由 tests/enemy-wiring.spec.mjs 的「溅射中心」门拓到。
 *
 * @param {import('../entities/entity-manager.js').Entity} entity
 * @returns {number}
 */
export function entityBodyHalf(entity) {
  return entity.type === 'zombie' ? ZOMBIE.height / 2
    : entity.type === SOLDIER_TYPE ? SOLDIER.height / 2
      : entity.type === IGNIS_TYPE ? IGNIS.height / 2
        : entity.type === GUARDIAN_TYPE ? GUARDIAN.height / 2
          // 批次二：被动生物逐 species、苦力怕从 config。
          : entity.type === PASSIVE_TYPE
            ? (PASSIVE_SPECIES[entity.state.species]?.height ?? 0.9) / 2
            : entity.type === CREEPER_TYPE ? CREEPER.height / 2
              : 0;
}


export const bossesMethods = {
  // ---- v2.43 Boss 召唤（按 B）----

  /**
 * 按 B 召唤玩家所在地图的 Boss（v2.43）。
 *
 * 流程（`boss-registry.js` 文件头）：定位地图 → 查名册 → 按 slot 升序找第一个空槽 →
 * 在地图中心召唤；全占着 → 提示「Boss 都在了」。
 *
 * ⚠️ **本方法是通用的**：它只读 `bossMapAt()` 与 `bossSlotsFor()`，对具体 Boss 类型
 * 一无所知 —— 加 Boss2 / 给别的地图加 Boss 只改 `boss-registry.js` 的名册与对应 service，
 * 不动这里。service 契约 = `summon(mapKey, cx, cz, slot)` 返回
 * `{ok:true, id} | {ok:false, reason:'exists'|'limit'}`。
 *
 * ⚠️ **召不出时必须给 toast**（用户裁定）：静默失败会让玩家以为按键坏了
 * （AGENTS.md v1.98「点了没反应」同源教训）。
 *
 * @returns {{ok: boolean, reason?: string, id?: string}}
 */
  summonBoss() {
  const p = this.player?.physics?.pos;
  if (!p) return { ok: false, reason: 'no-player' };
  const map = bossMapAt(p.x, p.z, this.seed);
  if (!map) {
    this._bossToast('这里没有可召唤的 Boss');
    return { ok: false, reason: 'no-map' };
  }
  const slots = bossSlotsFor(map.kind);
  if (!slots.length) {
    this._bossToast('这里没有可召唤的 Boss');
    return { ok: false, reason: 'no-boss' };
  }
  for (const slotDef of slots) {
    const svc = this[slotDef.service];
    if (!svc || typeof svc.summon !== 'function') continue;
    // ⚠️ **参考高度：地图带 `summonY` 就用它，否则用玩家 y**。
    // · 无 `summonY`（高台地带）：传玩家 y，焰魔的地面扫描据此取「玩家所在那一层」的
    //   地面，而不是地图中心列上的最低位置。高台地带有多层可站结构（广场地面 /
    //   高台顶 46 / 拱洞 / 巨云 54~95），不传会让焰魔落到与玩家相距 30+ 格的高度。
    // · 有 `summonY`（大竞技场）：**恒召到建筑最高层中心**，与玩家所在高度/层无关
    //   （用户裁定：「不管玩家在什么高度、在竞技场的哪个层，都可以召唤出 boss」）。
    //   实测不传的后果：玩家站碗内地板（y≈0）时，`_findGroundY` 取「离玩家最近的可站位置」
    //   ⇒ 焰魔落在中心熔岩柱顶（y=34）而不是顶层平台（y=70），差 36 格。
    // 飞龙忽略这个多余参数（它恒在轨道高度）。
    const refY = Number.isFinite(map.summonY) ? map.summonY : p.y;
    const r = svc.summon(map.key, map.cx, map.cz, slotDef.slot, refY);
    if (r.ok) {
      this._bossToast(`已召唤 Boss${slotDef.slot + 1}`);
      // v2.64：召唤音效（用户 2026-11-07：「焰魔和飞龙被创建的时候的音效 ignis_burn.ogg」）。
      // ⚠️ **接在 `summonBoss` 的成功分支而不是各 service 的 `summon()` 里**：
      // ① service 是同构层（不得碰音频，红线 8）；② 这里是飞龙与焰魔的**唯一**召唤入口
      // （按 B），一处接线两种 Boss 都覆盖。Boss 战 BGM 不用在这里触发 ——
      // `_syncBossAudio` 每帧按 `entities.count()` 判定，下一帧自然淡入。
      this.audioManager?.play('ignis_burn', SOUND_VOLUMES.ignis_burn);
      return r;
    }
    if (r.reason === 'limit') {
      this._bossToast('Boss 数量已达上限');
      return r;
    }
    // 'exists' → 该槽位已有，试下一个
  }
  this._bossToast('Boss 都在了');
  return { ok: false, reason: 'all-exist' };
  },

  /**
 * Boss 召唤的 toast（懒建）。
 *
 * ⚠️ **与设置面板的 Toast 共享同一个 `#mc-toast` DOM 元素**（`Toast._install` 按 id 幂等）。
 * 这是有意的：两个实例各建一个同 id 元素时，`document.getElementById` 只返回文档序里的
 * 第一个 ⇒ 后建的那个写的文案玩家永远看不到（v2.43 实测踩到，已修 `Toast._install`）。
 * ⚠️ 因此**不要给本实例调 `dispose()`** —— 它会把共享元素从文档里摘掉，
 * 设置面板的提示随之静默失效。
 */
  _bossToast(message) {
  if (!this._bossToastInstance) this._bossToastInstance = new Toast({});
  this._bossToastInstance.show(message);
  return undefined;
  },

  /**
 * Storm Lance 的五射线扫描 + 伤害结算（v3.20，装配层）。
 *
 * 几何与命中走纯函数 `stormLanceSweep`（`player/weapons/storm-lance.js`），本方法只加扣血。
 *
 * ⚠️⚠️ **必须走 `damageEntity`，不得复用 `_damageEntitiesInRadius`**：
 * 后者只遍历 `zombies.activeEntities()` ⇒ **Boss 压根打不到**，而用户明确要
 * 「boss 或者丧尸」都掉血。`damageEntity` 按类型分发到 zombie/dragon/ignis/guardian，
 * 红闪 / 伤害数字 / 死亡音效 / 死亡爆散全部自动跟上。
 *
 * ⚠️ **一次施法每个实体只扣一次**（用户裁定）：燃烧期不重复结算 ——
 * 本方法只在 `pointerUp` 那一帧被调一次，天然不重复。
 * ⚠️ **不写方块、不击退**（炸弹不击退，用户要「等同被炸弹炸到」）。
 *
 * @param {object} aim @param {object} cfg
 * @returns {{origin:number[], target:number[], side:number[], length:number, hits:Array}}
 */
  _stormLanceSweep(aim, cfg) {
  const res = stormLanceSweep({
    world: this.world,
    entities: this.entities,
    isHittable: (entity) => WEAPON_HITTABLE_TYPES.includes(entity.type),
    aim,
    cfg,
  });
  const now = performance.now();
  for (const hit of res.hits) this.damageEntity(hit.id, cfg.damage, now);
  return res;
  },

  /**
 * 战锤飞冰的直线扫描 + 单体伤害结算（2026-12-23，装配层）。
 *
 * 几何与命中走纯函数 `frostDartSweep`（`player/weapons/frost-dart.js`），本方法只加扣血。
 * 用户裁定「单体扣 50，不破方块」：只对最近命中的那一个实体调 `damageEntity`，不写方块、不击退。
 *
 * @param {object} aim @param {object} cfg
 * @returns {{origin:number[], target:number[], length:number, impactKind:string,
 *            hits:Array, normal:number[]|null}}
 */
  _frostDartSweep(aim, cfg) {
  const res = frostDartSweep({
    world: this.world,
    entities: this.entities,
    isHittable: (entity) => WEAPON_HITTABLE_TYPES.includes(entity.type),
    aim,
    cfg,
  });
  if (res.hits.length > 0) {
    const now = performance.now();
    for (const hit of res.hits) this.damageEntity(hit.id, cfg.damage, now);
  }
  return res;
  },

  /**
 * 飞冰到达落点那一帧的回调（渲染器调用一次）：撒碎冰 + 播落点音。
 * 空气命中不播声音也不撒碎冰（没有撞击对象）；碎冰复用 `blockHitFx` 池，不新开池。
 * @param {{at:number[], kind:'entity'|'block'|'air', normal:number[]|null, nowMs:number}} info
 */
  _onFrostDartImpact(info) {
  const cfg = WEAPONS[WEAPON_IDS.MACE].frostDart;
  if (info.kind === 'air') return;
  if (this.audioManager && cfg.impactSound) {
    this.audioManager.play(cfg.impactSound, cfg.impactVolume ?? 0.4);
  }
  if (this.blockHitFx) {
    this.blockHitFx.spawnDeathBurst(info.at, FROST_DEBRIS_COLOR, info.nowMs, {
      count: cfg.debrisCount,
    });
  }
  },

  /**
 * 只读战锤飞冰诊断状态（E2E 与调试用）。
 * @returns {{active:boolean, phase:string, meshes:number, impacts:number}}
 */
  frostDartDebugState() {
  return {
    active: this.frostDart?.active ?? false,
    phase: this.frostDart?.phase ?? 'idle',
    meshes: this.frostDart?.meshes.length ?? 0,
    impacts: this.frostDart?.impactCount?.() ?? 0,
  };
  },

  /**
 * 只读 Storm Lance 诊断状态（E2E 与调试用）。
 * @returns {{active:boolean, phase:string, charge:number, charged:boolean, meshes:number}}
 */
  stormLanceDebugState() {
  const ws = this.player?.weaponDebugState?.() ?? { novaCharge: 0, novaCharged: false };
  return {
    active: this.stormLance?.active ?? false,
    phase: this.stormLance?.phase ?? 'idle',
    charge: ws.novaCharge,
    charged: ws.novaCharged,
    meshes: this.stormLance?.meshes.length ?? 0,
  };
  },

  /**
 * 抛出一颗 Cinder Fall 岩石（v3.21，装配层）。
 *
 * ⚠️ **生成实体是装配层职责**（entities/ 同构层不得碰 EntityManager 的写接口），
 * 与 `fireFireball` / 矿车 `pendingPlayerLift` 同一先例。
 *
 * @param {object} launch `cinderLaunch` 的产物（controller 已算好并冻结）
 * @returns {boolean} false = 实体池满额
 */
  launchCinder(launch) {
  this._cinderSeq += 1;
  const id = `cinder-${this._cinderSeq}`;
  const spawned = this.entities.spawn({
    id, type: CINDER_TYPE,
    state: { launch, traveled: 0, source: 'sword' },
    persistent: false,   // 临时实体：随 column 卸载回收，不进存档
  });
  if (!spawned) {
    // ⚠️ 不得静默吞掉（照 fireFireball）：否则形态是「招放了但天上没东西」
    this._cinderSpawnFailed = (this._cinderSpawnFailed ?? 0) + 1;
    if (this._cinderSpawnFailed === 1) {
      console.warn('[cinder] 岩石 spawn 失败（实体池满额？）—— 见 cinderDebugState().spawnFailed');
    }
  }
  return spawned !== null;
  },

  /**
 * 帧循环内判定岩石（放在 `entities.update` 之后）。
 *
 * ⚠️ **推进不能做两遍**（同 `_updateFireballs` / `_updateProjectiles`）：
 * 位置推进已由 `cinderDefinition.update` 经 `entities.update(dt, ctx)` 驱动；
 * 本方法**只调 `judgeCinder`（纯谓词）+ 爆炸 + despawn**。
 *
 * ⚠️ **常态零分配门控**：没岩石时（绝大多数帧）直接早退，不快照实体集合。
 * （AGENTS.md：`_updateFireballs` 无门控时把 fastRemeshP95 从 1.1 抬到 4.5。）
 *
 * @param {number} nowMs `performance.now()` 基准
 */
  _updateCinders(nowMs) {
  if (this.entities.count(CINDER_TYPE) === 0) return;
  for (const entity of [...this.entities.entities()]) {   // 快照：despawn 会改底层集合
    if (entity.type !== CINDER_TYPE) continue;
    const { reason, at, hitId, normal } = judgeCinder({
      next: entity.state, world: this.world, registry: this.registry,
      entities: this.entities,
    });
    if (!reason) continue;
    /**
     * 两种爆炸理由，**冲击环朝向不同**：
     *   entity → 环面朝玩家（读作「炸在它身上」）
     *   block  → 贴**命中面**（地面/墙面/天花板，按 DDA 法线）
     * ⚠️⚠️ **没有「末端空中自爆」这回事**（用户 2026-11-19：「碰到地面才爆炸」）。
     * 飞满瞄准点后岩石转重力下落，落地自然给 `block`；
     * 掉出世界底/下落超时给 `void`（**无 at ⇒ 不爆不出视觉**，防实体泄漏）。
     */
    if (at) {
      this._cinderBlast(at, reason === 'entity' ? 'entity' : 'block', hitId, nowMs, normal);
    }
    this.entities.despawn(entity.id, reason);
  }
  },

  /**
 * 实体**身体中心**的世界坐标 —— 薄封装，half 的唯一权威在模块级 `entityBodyHalf`。
 *
 * @param {import('../entities/entity-manager.js').Entity} entity
 * @returns {number[]} `[x, y + half, z]`
 */
  entityBodyCenter(entity) {
  const [x, y, z] = entity.state.position;
  return [x, y + entityBodyHalf(entity), z];
  },

  /**
 * 岩石落点结算（v3.21）：直接命中者 + 半径内实体**各扣一次 50** + 视觉。
 *
 * ⚠️⚠️ **必须走 `damageEntity`，不得用 `_damageEntitiesInRadius`**：
 * 后者只遍历 `zombies.activeEntities()` ⇒ **Boss 压根打不到**，而用户明确要
 * 「碰到丧尸或者 boss 都爆炸」。`damageEntity` 按类型分发，红闪/伤害数字/死亡特效全跟上。
 *
 * ⚠️ **去重**：直接命中者已在半径内，不得扣两次（用户：一次施法每实体只扣一次）。
 * ⚠️ **不破坏方块、不击退、不走 `_applyExplosion`**（后者会破坏方块 + 引爆连锁 TNT）。
 *
 * @param {number[]} at **表面接触点**（世界坐标；block 与 entity 同口径，不再 +0.5）
 * @param {'block'|'entity'} kind @param {string|null} hitId @param {number} nowMs
 */
  _cinderBlast(at, kind, hitId, nowMs, normal = null) {
  const cfg = WEAPONS[WEAPON_IDS.SWORD].cinderFall;
  /**
   * ⚠️⚠️ **`at` 已是世界坐标的表面接触点，不得再 +0.5**
   * （用户 2026-11-19：「碰到方块表面就爆炸，而不是跑到方块内部爆炸」）。
   * 旧写法对 block 加 0.5 把格坐标转块心 ⇒ 爆壳/冲击环/碎块全在**实心内部**
   * （实测 `centerInsideSolid: true`，离顶面 0.5 格），用户看到的就是「钻进地里炸」。
   * 现在 block 与 entity 同一口径（都是接触点），溅射度量也直接用它。
   */
  const [cx, cy, cz] = at;
  const damaged = new Set();
  if (hitId) {
    this.damageEntity(hitId, cfg.damage, nowMs);
    damaged.add(hitId);
  }
  // 半径内溅射（枚举全量实体 + 可击中类型过滤，不写第二份「类型→高度」表）
  for (const entity of [...this.entities.entities()]) {
    if (!WEAPON_HITTABLE_TYPES.includes(entity.type)) continue;
    if (damaged.has(entity.id)) continue;
    const [ex, ey, ez] = entity.state.position;
    // 中心 y 按类型取（`entityBodyHalf` 是这一份口径的唯一权威，核弹共用）。
    // ⚠️ **取 half 本身而非 `entityBodyCenter(e)[1] − ey`** —— 后者是浮点往返
    // （`(y + h) − y ≠ h`，实测 32 处偏差、最大 2.3e-11），会让既有行为不再逐位不变。
    const half = entityBodyHalf(entity);
    if (Math.hypot(ex - cx, ey + half - cy, ez - cz) > cfg.blastRadius) continue;
    this.damageEntity(entity.id, cfg.damage, nowMs);
    damaged.add(entity.id);
  }
  // 视觉：爆壳 + 冲击环（朝向按 kind/法线分流）+ 碎块（复用既有池，不新开）
  this.cinderFall.burst([cx, cy, cz], nowMs, kind, this.camera.position.toArray(), normal);
  this.blockHitFx?.spawnDeathBurst([cx, cy, cz], CINDER_DEBRIS_COLOR, nowMs, {
    count: cfg.debrisCount,
  });
  this.audioManager?.play(cfg.impactSound, cfg.impactVolume);
  this._cinderBlasts = (this._cinderBlasts ?? 0) + 1;
  },

  /**
 * 只读 Cinder Fall 诊断状态（E2E 与调试用）。
 * @returns {{rocks:number, active:boolean, blasts:number, spawnFailed:number,
 *            charge:number, charged:boolean, stage:string, meshes:number}}
 */
  cinderDebugState() {
  const ws = this.player?.weaponDebugState?.() ?? {};
  return {
    rocks: this.entities.count(CINDER_TYPE),
    active: this.cinderFall?.active ?? false,
    blasts: this._cinderBlasts ?? 0,
    spawnFailed: this._cinderSpawnFailed ?? 0,
    charge: ws.cinderCharge ?? 0,
    charged: ws.cinderCharged ?? false,
    stage: ws.chargeStage ?? 'none',
    meshes: this.cinderFall?.meshes.length ?? 0,
  };
  },

  /**
 * 士兵开火结算（士兵 Epic）。消费 Agent 本帧写的 `shotRequest`。
 *
 * ⚠️ **必须在 `entities.update` 之后调**（同 `_consumeIgnisAttackRequests`）。
 * ⚠️ **常态零分配门控**：无士兵时一次 count() 就返回。
 * ⚠️ **命中骰子与几何判定是两件事，都要过**：骰子算「这一发算不算打中玩家」，
 * DDA 算「弹道有没有被墙挡住」（体素世界随时被挖改，Agent 的 10Hz 视线缓存可能已过期）。
 *
 * @param {number} nowMs `performance.now()` 基准
 */
  _consumeSoldierShots(nowMs) {
  if (!this.soldiers || this.entities.count(SOLDIER_TYPE) === 0) return;
  const pp = this.player.physics.pos;
  const playerBox = {
    position: [pp.x, pp.y, pp.z],
    aabb: this._playerAabbLocal,
  };
  for (const entity of this.soldiers.activeEntities()) {
    const req = entity.state.shotRequest;
    if (!req) continue;
    const st = entity.state;
    // 命中骰子（上游 shootAt 的 chance）—— 只对「有视线且矄准玩家」的那一发掷
    const dist = Math.hypot(pp.x - req.muzzle[0], pp.z - req.muzzle[2]);
    const chance = soldierHitChance({
      accuracy: req.accuracy,
      distance: dist,
      playerSpeed: Math.hypot(this.player.physics.vel.x, this.player.physics.vel.z),
      playerGrounded: this.player.physics.onGround === true,
    });
    const willHit = req.hasLos && Math.random() < chance;
    // 未命中 ⇒ 弹着点改到玩家周围的散布点（上游同口径）
    const target = willHit
      ? [pp.x, pp.y + 1.34, pp.z]
      : soldierMissPoint([pp.x, pp.y, pp.z], Math.random);
    const shot = judgeSoldierShot({
      muzzle: req.muzzle, target, world: this.world, registry: this.registry,
      player: playerBox, maxDistance: SOLDIER_SHOT.maxDistance,
    });
    // 扣血：骰子过 ∧ 几何上真的打到玩家盒（墙更近则 shot.hitPlayer 为假）
    if (willHit && shot.hitPlayer) {
      // 用户 2026-11-24 第二轮：玩家被 soldier 击中的声音 = hited.mp3
      //（第一轮曾是 carbine_impact_wet，本轮与士兵挨打音**对调**）。
      this._damagePlayer(SOLDIER_SHOT.playerDamage, nowMs, { sound: PLAYER_GUNSHOT_HURT_SOUND });
    }
    // 视觉：曳光 + 枪口火光 + 火花（全部复用 KV-9 已过像素实测的池）
    this.carbineFx?.spawnTracer(req.muzzle, shot.end, SOLDIER_TRACER, nowMs);
    this.soldierMuzzleFx?.fire(req.muzzle, nowMs, this.camera.quaternion);
    // v3.36b：士兵**开火**的声音（用户 2026-11-24：「soldier 射击的时候，用音效
    // carbine_bullet.mp3」）。
    // ⚠️ **每发都播，不看 `willHit` / `shot.hitPlayer`**：开火声是对「开枪」这个动作的
    // 反馈，受击声（`hited`）才是对「被打中」的。只给命中分支接音的形态是
    // 「连射时听起来像命中才响」，而数「响了几个音」的判据拓不到。
    // ⚠️ 位置必须在**判定分支之外**（与曳光/火光同级）—— 这三样都是「这一发发生了」的视觉/听觉。
    this.audioManager?.play(SOLDIER_FIRE_SOUND, SOUND_VOLUMES[SOLDIER_FIRE_SOUND] ?? 0.5);
    const normal = shot.normal || [0, 1, 0];
    this.carbineFx?.spawnSparksAt(
      carbineSparkSeeds(shot.end, normal, carbineSparkParams(shot.hitPlayer ? 'entity' : 'wall'), Math.random),
      shot.normal && shot.normal[1] > 0.5 ? shot.end[1] : -1e9,
    );
    // 班组情报：开火的那只知道玩家在哪
    this.soldiers.lastKnown = [pp.x, pp.y, pp.z];
    if (req.hasLos) this.soldiers.lastSeenAny = nowMs;
    void st;
  }
  },

  /**
 * Boss 战音频总接线（v2.64，用户 2026-11-07）。帧循环每帧调（放在
 * `_consumeIgnisAttackRequests` 之后 —— 焰魔本帧的 mode/leapKind 已由 Agent 写入）。
 *
 * 四件事：
 *   ① **Boss 战 BGM 意图**：场上有任一 Boss（龙或焰魔）→ `setBossMusicActive(true)`，
 *      全灭 → false；再调 `audioManager.update(nowMs)` 逐帧推进交叉淡化。
 *      判据用 `entities.count()`（零分配，与 `_consumeDragonFireRequests` 同手法）。
 *   ② **焰魔起手音**：mode 迁入 `attack` 的那一帧，按本招的 `attackKind` 播对应音
 *      （`IGNIS_ATTACK_SOUNDS`：`swing` → `ignis_attack_swing`、`spin` → `ignis_attack_circle`，
 *      v2.79 用户裁定「旋斩只用 circle，不与挥刀音叠播」）。chase→attack 与 leap→attack
 *      两条路径都算。`attackKind` 在起手当帧就由 Agent 写进 state，所以迁移帧读到的一定是当招的值。
 *   ③ **焰魔跳跃音**：mode 迁入 `leap` 的那一帧响 `ignis_jump`
 *      （escape 脱困跳与 attack 跳劈都算，用户裁定「跳跃时」不分种类）。
 *   ④ **飞龙随机吼叫**：每条龙维护独立的下次吼叫时刻（`DRAGON_SHOUT` 区间内随机），
 *      到期响 `dragon_shout` 并续期。
 *
 * ⚠️ **为什么用「上一帧快照差分」而不是在 Agent 里直接响**：`ignis-boss-agent.js` 属于
 * Worker 同构层（红线 8：不得 import 渲染/DOM 依赖），碰不了音频。音效是纯表现层关注点，留在装配层。
 * （⚠️ 本注释刻意不写同构自声明的原字样：`check-architecture.mjs` 的
 * `ISOMORPHIC_DECLARED` 正则扫全文，game.js 里出现该字样会让本文件被误判成
 * 自声明同构模块 → 架构门 12 条误报，实测已踩到。）
 * 快照按 `{id → {mode, leapKind, generation}}` 存 `_bossAudioState`，**generation 不符
 * 视为新实体**（id 会被「死了又召」复用，与伤害数字的 generation 守卫同手法）——
 * 否则旧快照的 mode 会与新实体的 idle 构成假迁移。
 *
 * ⚠️ **常态成本**：没 Boss 时（绝大多数帧）= 两次 `count()` + 一次 `update()` 里的
 * 布尔判断 + 空 Map 遍历，零分配。
 *
 * @param {number} nowMs `performance.now()` 基准
 */
  _syncBossAudio(nowMs) {
  const am = this.audioManager;
  if (!am) return;

  // ① Boss 战 BGM：有 Boss 在场 → 战斗曲；全灭 → 淡回开局那首。
  const bossAlive = this.entities.count(DRAGON_TYPE) + this.entities.count(IGNIS_TYPE)
    + this.entities.count(GUARDIAN_TYPE) > 0;
  am.setBossMusicActive(bossAlive);
  am.update(nowMs);

  // ②③④ 需要逐实体读 state —— 没 Boss 时直接跳过（零分配门控，同 `_consumeDragonFireRequests`）
  if (!bossAlive) {
    if (this._bossAudioState.size > 0) this._bossAudioState.clear();
    return;
  }

  const prev = this._bossAudioState;

  // ---- 焰魔：挥刀 / 跳跃迁移检测 ----
  if (this.ignises && this.entities.count(IGNIS_TYPE) > 0) {
    for (const ignis of this.ignises.activeEntities()) {
      const { mode, leapKind } = ignis.state;
      const old = prev.get(ignis.id);
      // generation 不符（死了又召）→ 视为新实体，不触发迁移音（否则旧 mode 与新 idle
      // 构成假迁移；且召唤瞬间的 `ignis_burn` 已由 summonBoss 负责，不重复）。
      const isNew = !old || old.generation !== ignis.generation;
      if (!isNew) {
        if (old.mode !== 'attack' && mode === 'attack') {
          // v2.79：按本招选起手音（旋斩 → `ignis_attack_circle`，普攻 → `ignis_attack_swing`）。
          // 表与缺省回落都在 `audio-config.js`（红线 1：装配层不写招式分支）。
          const soundId = ignisAttackSound(ignis.state.attackKind);
          am.play(soundId, SOUND_VOLUMES[soundId]);
        }
        if (old.mode !== 'leap' && mode === 'leap') {
          am.play('ignis_jump', SOUND_VOLUMES.ignis_jump);
        }
      }
      // ⚠️ **原地改条目而不是每帧新建 Map**（分配）：`seenAt` 是本帧时间戳，
      // 扫完一轮后把 `seenAt !== nowMs` 的条目删掉 —— 那就是已 despawn 的实体。
      if (old) {
        old.mode = mode; old.leapKind = leapKind;
        old.generation = ignis.generation; old.seenAt = nowMs;
      } else {
        prev.set(ignis.id, {
          mode, leapKind, generation: ignis.generation, seenAt: nowMs, nextShoutAt: null,
        });
      }
    }
  }

  // ---- 末影守卫：起手 / 跳跃迁移检测 ----
  // ⚠️ **generation 守卫不可省**（同焰魔）：漏了会让「死了又召」的旧 mode 与新 idle
  // 构成假迁移（重召那一帧白响一声起手音）。
  // ⚠️ 四招共用一个起手音 `guardian_attack`（原版只有一个拳击音，不按招分）。
  if (this.guardians && this.entities.count(GUARDIAN_TYPE) > 0) {
    for (const g of this.guardians.activeEntities()) {
      const { mode, leapKind } = g.state;
      const old = prev.get(g.id);
      const isNew = !old || old.generation !== g.generation;
      if (!isNew) {
        if (old.mode !== 'attack' && mode === 'attack') {
          am.play('guardian_attack', SOUND_VOLUMES.guardian_attack);
        }
        if (old.mode !== 'leap' && mode === 'leap') {
          // 守卫只有脱困跳（无跳劈），沿用焰魔的跳跃音（不为它开第二个素材）
          am.play('ignis_jump', SOUND_VOLUMES.ignis_jump);
        }
      }
      if (old) {
        old.mode = mode; old.leapKind = leapKind;
        old.generation = g.generation; old.seenAt = nowMs;
      } else {
        prev.set(g.id, {
          mode, leapKind, generation: g.generation, seenAt: nowMs, nextShoutAt: null,
        });
      }
    }
  }

  // ---- 飞龙：随机吼叫 ----
  if (this.dragons && this.entities.count(DRAGON_TYPE) > 0) {
    for (const dragon of this.dragons.activeEntities()) {
      const old = prev.get(dragon.id);
      const isNew = !old || old.generation !== dragon.generation;
      let nextShoutAt = isNew ? null : old.nextShoutAt;
      if (nextShoutAt === null || nowMs >= nextShoutAt) {
        // 首次（或死了又召）不在当帧吼 —— 那一刻已有 `ignis_burn`；到期才吼并续期。
        if (!isNew) am.play('dragon_shout', SOUND_VOLUMES.dragon_shout);
        const { minSeconds: lo, maxSeconds: hi } = DRAGON_SHOUT;
        nextShoutAt = nowMs + (lo + Math.random() * (hi - lo)) * 1000;
      }
      // 龙的快照只存吼叫时刻（mode/leapKind 是焰魔的字段，龙没有）
      if (old && !isNew) {
        old.generation = dragon.generation; old.seenAt = nowMs; old.nextShoutAt = nextShoutAt;
      } else {
        prev.set(dragon.id, {
          mode: null, leapKind: null, generation: dragon.generation,
          seenAt: nowMs, nextShoutAt,
        });
      }
    }
  }

  // 清理已 despawn 的条目（本帧没被看到的）。常态最多 6 条，遍历成本可忽略。
  for (const [id, entry] of prev) {
    if (entry.seenAt !== nowMs) prev.delete(id);
  }
  },

  /**
 * 消费龙的开火意图（v2.44）。放在 `entities.update` **之后** —— 龙 AI 在 definition.update
 * 里把「要开火」写进 state.fireRequest，本方法读它并生成火球实体。
 *
 * ⚠️ **为什么不在 definition 里直接 spawn**：生成实体是主线程装配层职责（entities/ 同构层
 * 不得碰 EntityManager 的写接口），与矿车 `pendingPlayerLift`（definition 算意图、game.js 执行）
 * 同一先例。
 *
 * ⚠️ **fireRequest 是瞬态**：消费后不写回（state 每帧由 definition 重建，下一帧自然是 null）。
 * ⚠️ **这依赖一条不变式（评审 M2）：`EntityManager.update` 用 definition 的返回值整体替换
 * `entity.state`**（entity-manager.js 的 `entity.state = next`）。若将来某个 definition 改成
 * 原地更新 state，陈旧的 fireRequest 会被**重复消费**（形态是「龙每帧都喷一发」）。
 * 存档路径已由 serialize 白名单防住（不含 fireRequest 键），这条是运行时路径的同类风险。
 * 多条龙共存时逐条消费（activeEntities 返回快照，spawn 不改变它）。
 */
  _consumeDragonFireRequests() {
  if (!this.dragons) return;
  // ⚠️ **常态零分配门控**：`activeEntities()` 会新建一个数组，而本方法每帧都跑 ——
  // 场上没龙时（绝大多数时间）白付一次分配。`count()` 只遍历不分配。
  // （AGENTS.md：「每帧新建是分配」—— 炮塔 pose 的 Map 复用是同一个教训。）
  if (this.entities.count(DRAGON_TYPE) === 0) return;
  for (const dragon of this.dragons.activeEntities()) {
    const req = dragon.state.fireRequest;
    if (!req) continue;
    // v2.64：喷火球音效（用户 2026-11-07：「飞龙发出火球时的声音 dragon_fire.ogg」）。
    // ⚠️ **接在消费点而不是 `fireFireball()` 里**：后者是公开 API（测试与未来其它调用方
    // 都会走），把音效塞进去会让「程序化生成一颗火球」也响一声。这里才是「龙真的喷了」。
    this.audioManager?.play('dragon_fire', SOUND_VOLUMES.dragon_fire);
    this.fireFireball(req.position, req.direction, dragon.id);
  }
  },

  /**
 * 焰魔的挥剑命中结算（v2.55）。
 *
 * 消费 `state.attackRequest`（**瞬态**，由 `IgnisBossAgent` 在动画到达命中帧那一帧写入）。
 * 三条判据全过才扣血：
 *   ① 玩家水平距 ≤ **本招的 `hitRange`**（v2.75 起按 `req.kind` 取；两招都是 6.5）
 *   ② |Δyaw| ≤ **本招的 `hitConeDeg`**（横扫 35° = 作者 `arc 70` 的一半；
 *      旋斩 155° = 作者 `arc 310` 的一半 —— **不是 180**，那会抹掉作者刻意的背向死角）
 *   ③ 焰魔胸部 → 玩家胸部视线通
 *
 * ⚠️ **只在该帧判定一次**（不是每帧）：`attackRequest` 只在命中帧出现，Agent 下一帧自动置 null。
 * 否则玩家站在旁边会被连续扣血。
 *
 * ⚠️ **`attackRequest.at` 是焰魔的身体位置**（不是玩家位置）—— 距离与角度都要从它算。
 *
 * ⚠️ **伤害写 `player.health`（不走 `Player` 的方法）**：本仓 `Player.health` 没有
 * setter/伤害方法（`player/health.js` 的口径是「纯函数 + 外部写回」），而
 * `applyDamage` 已把钳制逻辑封装。用户 2026-11-05 裁定：**只扣血、不做死亡**。
 *
 * ⚠️ **常态零分配门控**：`activeEntities()` 会新建数组，而本方法每帧都跑 ——
 * 场上没焰魔时用 `count()` 直接返回（与 `_consumeDragonFireRequests` 同一手法）。
 *
 * @param {number} nowMs 帧循环的 `performance.now()` 基准 —— 一路透传给 `_damagePlayer`
 *   作红闪起点（不得在本方法内另取，同 `_consumeIgnisFxRequests` 口径）。
 */
  _consumeIgnisAttackRequests(nowMs) {
  if (!this.ignises || !this.player) return;
  if (this.entities.count(IGNIS_TYPE) === 0) return;
  const p = this.player.physics?.pos;
  if (!p) return;
  for (const ignis of this.ignises.activeEntities()) {
    const req = ignis.state.attackRequest;
    if (!req) continue;
    const [ex, ey, ez] = req.at;
    // 本招的档案（v2.75）—— 射程与半角都按招取。
    // ⚠️ **不能读 `IGNIS_AI.hitRange/hitConeDeg`**：那是两招的**派生最大值**（6.5 / **155°**），
    // 用它判定普攻会把锥从 35° 扩到 155° —— 玩家绕到侧面也会被横扫打中，而数据层完全正常。
    const profile = IGNIS_ATTACKS[req.kind] || IGNIS_ATTACKS.swing;
    const dx = p.x - ex;
    const dz = p.z - ez;
    // ① 水平距
    if (Math.hypot(dx, dz) > profile.hitRange) continue;
    // ② 前方锥（本仓 yaw 口径：指向玩家 = atan2(−dx, −dz)）
    const toPlayerYaw = Math.atan2(-dx, -dz);
    const cone = profile.hitConeDeg * Math.PI / 180;
    if (Math.abs(shortestAngleDiff(req.yaw, toPlayerYaw)) > cone) continue;
    // ③ 视线（从焰魔胸部到玩家胸部；与炮塔 LOS / 飞龙火球同一份权威）
    const from = [ex, ey + IGNIS.height * 0.5, ez];
    const to = [p.x, p.y + 1.0, p.z];
    if (!hasLineOfSight({ world: this.world, registry: this.registry, from, to })) continue;
    // 三条全过 → 扣血（钳制在 applyDamage 里）
    this._damagePlayer(IGNIS.attackDamage, nowMs);
  }
  },

  /**
 * 焰魔四招的**命中特效**结算（v3.04）。
 *
 * 与 `_consumeIgnisAttackRequests`（伤害）**刻意分开**：后者只在命中帧的
 * `freshLos` 新鲜视线复查通过时才有 `attackRequest`，而原版
 * `Ignis_Entity.aiStep()` 的特效调用（`ShieldSmashparticle` / `spawnFlameStrike`）
 * **不看视线** ⇒ 玩家侧移出锥/隔墙时仍看得到 Boss 大招的规模。
 *
 * ⚠️ **纯视觉，不带伤害**：原版法阵每 5 tick 扣血 + 叠燃烧 debuff，
 * 本轮按用户裁定③「只扣血」全部不取 —— 四招伤害仍走 `IGNIS.attackDamage`。
 *
 * ⚠️ **招式过滤在这里，不在 Agent 里**：Agent 四招都产请求，
 * 「哪些招出哪种特效」是装配层的决定（同构层不做装配层的事）。
 * `swing` 本轮不出特效（原版它的特效是剑尖拖焰，未选）。
 *
 * ⚠️ **常态零分配门控**：`activeEntities()` 会新建数组，而本方法每帧都跑。
 *
 * @param {number} nowMs 帧循环的 `performance.now()` 基准时间戳。
 *   ⚠️ **必须由调用方传入，不得在方法内新取 `performance.now()`** ——
 *   同帧两个时基会让特效的 `bornAt` 与 `update(nowMs)` 的基准错开一截
 *   （帧内耗时），寿命判定与递延点亮都跟着漂。同 `_syncBossAudio` / `_updateTntChain` 口径。
 */
  _consumeIgnisFxRequests(nowMs) {
  if (!this.ignises) return;
  if (this.entities.count(IGNIS_TYPE) === 0) return;
  for (const ignis of this.ignises.activeEntities()) {
    const req = ignis.state.attackFxRequest;
    if (!req) continue;
    // v3.09：旋斩也要进特效消费（它要铺地面法阵）。
    // ⚠️ **入口 gate 与下面的法阵段必须一起放行**：只改法阵段的形态是
    // 「改了却一点效果也没有」（spin 在这里就被 continue 掉，实测拓到）。
    if (req.kind !== 'shieldSmash' && req.kind !== 'shieldBash'
      && req.kind !== 'spikeSlash' && req.kind !== 'spin') continue;

    // ---- 扩散火圈（**仅持盾冲撞 / 举盾砸击**，v3.22）----
    // 用户 2026-11-20：「把地上扬起的碎石块的特效改为扩散火圈……以焰魔为中心来散出
    // 一个逐渐向外燃烧的火圈，不需要外加声音，只实现视觉特效」。
    // ⚠️ **圆心 = 焰魔脚底**，不是原碎石那个「正前方 2.75 格」的偏心环
    //（`smashRingCenter` 已随本轮删除）。
    // ⚠️ 旋斩刻意**不出火圈**（用户 2026-11-16 裁定「只加法阵」）；
    // 尖刺攻击也不出（它有自己的火焰尖锥）。
    // ⚠️ **纯视觉、无伤害、无音效**：两招伤害仍走 `IGNIS.attackDamage`。
    // 地面高度复用 `_findSigilGroundY`（与法阵/尖刺同一份权威，不在这里重写扫描）。
    if (req.kind === 'shieldSmash' || req.kind === 'shieldBash') {
      const y = this.world ? this._findSigilGroundY(req.at[0], req.at[2], req.at[1]) : null;
      // 扫不到地面（未加载列 / 悬崖外）⇒ **跳过**，同法阵口径。
      // 不得回落到脚底 y 或世界底 —— 那会在空中/地底凭空出一个火圈。
      if (y !== null) this.fireRing?.spawn({ x: req.at[0], y, z: req.at[2] }, nowMs);
    }

    // ---- 火焰尖锥（仅尖刺攻击，v3.06）----
    // ⚠️ **带伤害**（`IGNIS_SPIKE.damage = 18`）：与法阵的「纯视觉」不同 ——
    // 那是 v3.04 对法阵的裁定，本轮用户明确要尖刺带 18。
    // ⚠️ **不看视线**：原版 `ShieldSmashDamage` / `UltimateAttack` 都不查 LOS，
    // 而 `attackFxRequest` 本身已绕过 `freshLos` ⇒ 结算侧不得再查。
    // ⚠️ **一次命中帧只扣一次**：命中即 break（不是逐根累加）。
    // 去重靠「`attackFxRequest` 是瞬态」：Agent 下一帧自动清 null ⇒ 天然只消费一次。
    if (req.kind === 'spikeSlash') {
      if (!this.world) continue;
      const spikes = [];
      for (const p of spikeSpawnPoints(req.at, req.yaw)) {
        const y = this._findSigilGroundY(p.x, p.z, req.at[1]);
        // 扫不到地面（未加载列 / 悬崖外）⇒ **跳过该根**，同法阵口径。
        if (y === null) continue;
        spikes.push({ x: p.x, y, z: p.z, delayMs: p.delayMs, yaw: p.yaw });
      }
      if (spikes.length > 0) this.spikeFx?.spawn(spikes, nowMs);
      // 伤害：玩家 AABB 与任一根尖刺的**那一格**正体积重叠
      //（尺寸权威走 `PlayerPhysics.overlapsBlock`，不在这里重算一遍）。
      const phys = this.player?.physics;
      if (phys) {
        for (const s of spikes) {
          if (phys.overlapsBlock(Math.floor(s.x), Math.floor(s.y), Math.floor(s.z))) {
            this._damagePlayer(IGNIS_SPIKE.damage, nowMs);
            break;
          }
        }
      }
      continue;
    }

    // ---- 地面火焰法阵（举盾砸击 + 旋斩）----
    // v3.09：旋斩也铺法阵（用户 2026-11-16「旋转攻击也要加上法阵的图案，跟盾击攻击一样，
    // 图案的位置也跟盾击攻击一样」）。
    // v3.29（用户 2026-11-21）：「法阵的图案如果在玩家脚底生成，玩家也掉 1 格血」。
    //
    // ⚠️ **复用同一套 `sigilSpawnPoints` + `_findSigilGroundY`**，不得为旋斩另写落点公式 ——
    // 第二份权威会让两招位置漂移，而段数/间距/延迟/寿命全部仍然正确（静默失效）。
    //
    // ⚠️⚠️ **门槛里刻意不含 `!this.flameSigil`**：伤害是玩法，渲染器是观感。
    // `flame_sigil.png` 加载失败时 `this.flameSigil` 为 null（`flame-sigil.js` 文件头明确
    // 允许这个降级）⇒ 若把伤害写进 `!this.flameSigil` 门控，观感降级会连带让**玩法伤害
    // 静默消失**，而单测用 `flameSigil: null` 造壳还会把它读成「不扣血 = 正常」。
    // 伤害只依赖 `world` 与 `player`。
    if ((req.kind !== 'shieldBash' && req.kind !== 'spin') || !this.world) continue;
    const points = [];
    for (const p of sigilSpawnPoints(req.at, req.yaw)) {
      const y = this._findSigilGroundY(p.x, p.z, req.at[1]);
      // 扫不到地面（未加载列 / 悬崖外）⇒ **跳过该段**，与原版「flag 为假则不生成」同语义。
      // 不得回落到 y=0 或世界底 —— 那会在空中/地底凭空出一个法阵。
      if (y === null) continue;
      points.push({ x: p.x, y, z: p.z, delayMs: p.delayMs });
    }
    if (points.length === 0) continue;

    // 玩法：玩家 AABB 与任一段法阵的 XZ 足迹相交 ⇒ 扣 1 格，命中即 break
    //（四段共用一次机会，「一次攻击最多扣 1 格」是用户 2026-11-21 的裁定）。
    //
    // ⚠️ **在 spawn 那一刻一次性判全部四段**，不追求「逐段在各自点亮时刻判定」：
    // 四段的点亮延迟（`sigilDelayMs` = 0/50/150/200ms）由 `flame-sigil.js` 渲染器
    // 内部按 `age >= delayMs` 决定，装配层完全看不到；而 `attackFxRequest` 是瞬态，
    // 本方法只在命中帧拿得到它。用户说的「图案在玩家脚底**生成**」就是这一刻。
    //
    // ⚠️ 判定用 **XZ 矩形重叠**，不是 `overlapsBlock`（那是单格）：法阵画出来是
    // `2 × sigilHalfExtent` = 4×4 格的面。高度不判 —— 法阵贴地，玩家不可能在它下方。
    //
    // ⚠️ 玩家半宽 0.3 与 `PlayerPhysics.PLAYER_WIDTH/2` 同值：此处不 import physics
    // （它会拖进整个物理模块到本热路径的判定里），靠 `test-flame-sigil.js` 的用例
    // 与 `test-spike-fx.js` 夹具的同一份 `hw = 0.3` 保持同口径。
    const phys = this.player?.physics?.pos;
    if (phys) {
      const hw = 0.3;
      const pMaxX = phys.x + hw, pMinX = phys.x - hw;
      const pMaxZ = phys.z + hw, pMinZ = phys.z - hw;
      const e = IGNIS_AOE.sigilHalfExtent;
      for (const s of points) {
        if (pMaxX > s.x - e && pMinX < s.x + e
          && pMaxZ > s.z - e && pMinZ < s.z + e) {
          this._damagePlayer(IGNIS_AOE.damage, nowMs);
          break;
        }
      }
    }

    this.flameSigil?.spawn(points, nowMs);
  }
  },

  /**
 * 法阵落点的地面顶面 y（原版 `spawnFlameStrike` 的向下扫描，`Ignis_Entity.java:2163-2189`）。
 *
 * ⚠️ **从 Boss 上方起扫，不是从脚底起扫**：前方有凸起地形时脚底高度已低于前方地表，
 * 从脚底扫会把法阵放进山体内部。窗口 `脚底+4 → 脚底−8`（共 12 格）。
 *
 * ⚠️ 未加载列 `getBlockId` 恒返 0（air）⇒ 扫完无地面 ⇒ 返回 null，调用方跳过该段。
 *
 * @param {number} wx @param {number} wz 世界 x/z（可为小数，内部 floor）
 * @param {number} feetY 焰魔脚底 y
 * @returns {number|null} 地面顶面 y（= 实心格 y + 1），无地面时 null
 */
  _findSigilGroundY(wx, wz, feetY) {
  const x = Math.floor(wx);
  const z = Math.floor(wz);
  const base = Math.floor(feetY);
  for (let y = base + 4; y >= base - 8; y--) {
    if (this.world.isSolid(x, y, z) && !this.world.isSolid(x, y + 1, z)) return y + 1;
  }
  return null;
  },

  /**
 * 末影守卫的四招命中结算（本次新增）。
 *
 * 与 `_consumeIgnisAttackRequests` 逐条对应，**两处不同**：
 * ① 档案读 `GUARDIAN_ATTACKS[req.kind]`（**四档**，射程/锥角各不相同）；
 * ② 视线起点用 `GUARDIAN.height * 0.5`。
 *
 * ⚠️ **踩踏的 hitConeDeg = 180**（全向）—— 不得加「半角必须 < 180」的守卫
 *（那是焰魔旋斩的口径，守卫踩踏是环形近战，spec §4.3）。
 * ⚠️ **只在该帧判定一次**：`attackRequest` 是瞬态，Agent 下一帧自动置 null。
 * ⚠️ **常态零分配门控**：`activeEntities()` 会新建数组，而本方法每帧都跑。
 *
 * @param {number} nowMs 帧循环的 `performance.now()` 基准（透传给 `_damagePlayer`）。
 */
  _consumeGuardianAttackRequests(nowMs) {
  if (!this.guardians || !this.player) return;
  if (this.entities.count(GUARDIAN_TYPE) === 0) return;
  const p = this.player.physics?.pos;
  if (!p) return;
  for (const g of this.guardians.activeEntities()) {
    const req = g.state.attackRequest;
    if (!req) continue;
    const [ex, ey, ez] = req.at;
    // ⚠️ **按招取档案**，不读 `GUARDIAN_AI.hitRange/hitConeDeg`（那是四招的派生
    // 最大值 6.25 / **180°**）—— 用它判定重击会把锥从 35° 扩到 180°，
    // 玩家绕到背后也被打中，而数据层完全正常。
    const profile = GUARDIAN_ATTACKS[req.kind] || GUARDIAN_ATTACKS.strong_right;
    const dx = p.x - ex;
    const dz = p.z - ez;
    if (Math.hypot(dx, dz) > profile.hitRange) continue;
    const toPlayerYaw = Math.atan2(-dx, -dz);
    const cone = profile.hitConeDeg * Math.PI / 180;
    if (Math.abs(shortestAngleDiff(req.yaw, toPlayerYaw)) > cone) continue;
    const from = [ex, ey + GUARDIAN.height * 0.5, ez];
    const to = [p.x, p.y + 1.0, p.z];
    if (!hasLineOfSight({ world: this.world, registry: this.registry, from, to })) continue;
    this._damagePlayer(GUARDIAN.attackDamage, nowMs);
  }
  },

  /**
 * 帧循环内判定火球（放在 `entities.update` 之后 —— 位置已推进，本方法只判定 + 爆炸 + despawn）。
 *
 * ⚠️ **推进不能做两遍**（同 `_updateProjectiles`）：位置推进已由 `fireballDefinition.update`
 * 经 `entities.update(dt, ctx)` 驱动；本方法**只调 `judgeFireball`（纯谓词）+ 爆炸 + despawn**。
 *
 * ⚠️ **爆炸走 `_applyExplosion`，不走 `explodeTnt`**（Review Focus 1）：后者会把火球炸过的格
 * 键永久留在 `_ignitingTnt` 去重集合里 → 之后玩家在同格放 TNT 静默不爆。
 * `_applyExplosion` 不碰去重集合。超距（`max-distance`）不爆炸（judgeFireball 不给 at）。
 */
  _updateFireballs(dt) {
  // ⚠️ **常态零分配门控**（与 `_consumeDragonFireRequests` 同理）：下面要构造 player 盒对象
  // + 快照展开实体集合，没火球时（绝大多数帧）这两笔分配是白付的。
  // 实测后果：bench 场景 ③ fastRemeshP95 1.1 → 4.5（GC 压力正是该指标的记录抖动源）。
  if (this.entities.count(FIREBALL_TYPE) === 0) return;
  const player = this.player && this.player.physics
    ? { position: [this.player.physics.pos.x, this.player.physics.pos.y, this.player.physics.pos.z],
        aabb: this._playerAabbLocal }
    : null;
  for (const entity of [...this.entities.entities()]) {   // 快照：despawn 会改底层集合
    if (entity.type !== FIREBALL_TYPE) continue;
    const { reason, at, surfaceAt, normal } = judgeFireball({
      next: entity.state, world: this.world, registry: this.registry,
      player, stepLen: FIREBALL.speed * dt,
    });
    if (!reason) continue;
    // 命中玩家或方块 → 爆炸（伤害/破坏/TNT 连锁仍 TNT 同口径）；超距 → 只消失不爆炸
    if (at) {
      this._applyExplosion(computeExplosion({ world: this.world, registry: this.registry, center: at }), {
        effect: 'cinder',
        at: surfaceAt ?? at,
        normal: normal ?? null,
        hitKind: reason === 'player' ? 'entity' : 'block',
      });
    }
    this.entities.despawn(entity.id, reason);
  }
  },

  /** 只读火球诊断状态。@returns {{count: number, spawnFailed: number}} */
  fireballsDebugState() {
  let count = 0;
  for (const entity of this.entities.entities()) if (entity.type === FIREBALL_TYPE) count++;
  return { count, spawnFailed: this._fireballSpawnFailed };
  },

  _updateProjectiles(nowMs, dt) {
  for (const entity of [...this.entities.entities()]) {   // 快照：despawn 会改底层集合
    if (entity.type !== 'projectile') continue;
    const { reason } = judgeProjectile({
      next: entity.state, world: this.world, registry: this.registry,
      entities: this.entities, stepLen: TURRET.projectileSpeed * dt, nowMs,
      onDamage: (id, amount, ms) => this.damageEntity(id, amount, ms),
    });
    if (reason) this.entities.despawn(entity.id, reason);
  }
  },

  /** 只读弹丸诊断状态。@returns {{count: number, slots: number}} */
  projectilesDebugState() {
  let count = 0;
  for (const entity of this.entities.entities()) if (entity.type === 'projectile') count++;
  return { count, slots: this.projectileRenderer.slotCount() };
  },
};
