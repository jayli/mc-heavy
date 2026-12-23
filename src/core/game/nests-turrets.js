// src/core/game/nests-turrets.js — nests-turrets 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, nestsTurretsMethods)。

import { CREEPER } from '../../entities/creeper/creeper-config.js';
import { FIREBALL_TYPE } from '../../entities/dragons/dragon-config.js';
import { findSoldierSpawnSite } from '../../entities/soldiers/soldier-spawn-site.js';
import { TURRET } from '../../entities/turrets/turret-config.js';
import { TurretController } from '../../entities/turrets/turret-controller.js';
import { computeTurretUpdates } from '../../entities/turrets/turret-system.js';
import { ZombieNestController } from '../../entities/zombie-nests/zombie-nest-controller.js';
import { SOLDIER_FIRE_SOUND, SOUND_VOLUMES } from '../../render/audio-config.js';
import { decodeBlockIndex } from '../../voxel/constants.js';
import { isPowerWireBlock, metaWithConn, wireNeighborMask } from '../../voxel/power-network.js';
import { RAIL_DIRS, deriveShape, railWriteFor, shapeOfMeta } from '../../voxel/rail-shape.js';

export const nestsTurretsMethods = {
  /**
 * 帧循环内推进连锁（放在 `_updateNestControllers(nowMs)` 之后）。
 * ⚠️ **不要在到期回调里加「先验证该格仍是 TNT」的门控**（这是无谓偏离）：
 * mc-lite 的到期回调也不重新校验（`PlayerInteraction.js:619-623` 直接 removeBlock →
 * delete(key) → explode()），`explode()` 对空气坐标照样发 worker。本仓库的行为与上游同构。
 */
  _updateTntChain(nowMs) {
  if (this._tntChain.length === 0) return;
  const due = this._tntChain.filter((t) => nowMs >= t.dueAt);
  if (due.length === 0) return;
  this._tntChain = this._tntChain.filter((t) => nowMs < t.dueAt);
  for (const t of due) {
    // 本批已从队列抽走 —— 同步释放排期键，该格以后才能重新排期（v2.97）
    this._tntScheduled.delete(`${t.x},${t.y},${t.z}`);
    this.explodeTnt(t.x, t.y, t.z);
  }
  },

  /** 只读连锁队列状态（测试钩子）。@returns {{pending: number, exploded: number, scheduled: number}} */
  tntChainDebugState() {
  return { pending: this._tntChain.length, exploded: this._tntExploded, scheduled: this._tntScheduled.size };
  },

  /**
 * 为一个锚点创建 controller（M7）。两条调用路径共用本方法：
 * ① `onColumnReady` —— column 加载时扫该 column 的 blockEntities 补建；
 * ② `onPlaced` —— 玩家放置成功后立刻建（anchor column 此刻已加载，`onColumnReady`
 *    早在放置前就触发过了 → 只有这条路径能让新巢穴开始刷怪）。
 *
 * **只读已加载 column 的 blockEntities**，不扫世界、不读盘 —— 全局索引在 `hydrate()` 时
 * 已从 edits store 建好，这里只是补上派生 controller。
 *
 * 去重判据 = 已有同 id 的 controller 则跳过：column 重复 ready（重入竞态 / reload）时
 * 不得创建第二个 controller，否则一个巢穴会刷怪两倍（M7 规格 §3「每个锚点只恢复一个」）。
 *
 * @param {string} id @param {Object|null} anchorEntity 巢穴 blockEntity；null → 从世界重读
 */
  _createNestController(id, anchorEntity = null) {
  if (!this.nests || this.nests.controllers().has(id)) return; // 已有 → 不重复创建
  let entity = anchorEntity;
  if (!entity) {
    const anchor = this.nests.anchorOf(id);
    if (!anchor) return;
    entity = this.world.getBlockEntity(anchor[0], anchor[1], anchor[2]);
  }
  if (!entity || entity.kind !== 'zombie-nest') return;
  // 索引缺失（hydrate 前就 ready 的 column）：补登记，使上限判定包含它
  if (!this.nests.hasIndex(id)) {
    const c = entity.critical;
    this.nests.registerAnchor(id, [c.x, c.y, c.z]);
  }
  const controller = new ZombieNestController({
    world: this.world, zombies: this.zombies, editor: this.editor, anchor: entity,
    soldiers: this.soldiers,
    // 生成入口 Epic（2026-11-30）：每 5 只丧尸插 1 只苦力怕（旁路计数，不改 spawnOrder）。
    creepers: this.creepers,
    onInvalidated: (nid) => this._invalidateNest(nid),
  });
  this.nests.setController(id, controller);
  },

  /**
 * 轨道旧 meta 纠正（2026-12-04，column ready 路径）。
 *
 * 轨道从「整格实心 + orient 四档」改成「贴顶面薄片 + shape 位」后，
 * 旧存档里的轨道格 meta 是旧 orient 值，新语义下会被读成 shape 位。
 * 这里按邻居重算一次 ⇒ 旧档自动纠正，**无需存档迁移代码**。
 *
 * ⚠️ **只写 column 本地 typed array + edits，不走 WorldEditor**：
 *   column 刚 ready、网格尚未发布，此时走 editor 会触发多余的 remesh/version bump；
 *   直接写 array 后由随后的首次 MESH 自然带上正确形态。
 * ⚠️ **邻居可能尚未加载**（跳 column 边界）⇒ 那些方向暂不算连接，
 *   邻居 column ready 时会再跑一次本方法（各自纠正自己那侧）；
 *   且玩家后续铺轨时 `_propagateRailShape` 会再纠一次 ⇒ 最终收敛。
 * @param {string} key @param {import('../voxel/chunk-column.js').ChunkColumn} column
 */
  _fixRailShapesInColumn(key, column) {
  if (!column) return;
  const reg = this.registry;
  const railIds = new Set();
  for (const n of ['sand_train_track', 'sand_train_track_corner']) {
    const id = reg.idOf(n);
    if (id !== undefined) railIds.add(id);
  }
  if (railIds.size === 0) return;
  // 先收集再写：边扫边改会让后面的格读到已改的 id（虽然 id 集合不变，但保持快照语义）。
  const pending = [];
  for (let i = 0; i < column.blocks.length; i++) {
    if (!railIds.has(column.blocks[i])) continue;
    const { lx, y, lz } = decodeBlockIndex(i);
    const wx = column.cx * 16 + lx, wz = column.cz * 16 + lz;
    const dirs = [];
    for (const d of RAIL_DIRS) {
      if (railIds.has(this.world.getBlockId(wx + d.dx, y, wz + d.dz))) dirs.push(d.key);
    }
    const shape = deriveShape(dirs, shapeOfMeta(column.meta[i]));
    const w = railWriteFor(shape, 0);
    const id = reg.idOf(w.name);
    if (column.blocks[i] === id && column.meta[i] === w.meta) continue;
    pending.push({ i, lx, y, lz, id, meta: w.meta });
  }
  for (const p of pending) {
    column.set(p.lx, p.y, p.lz, p.id, p.meta);
  }
  },

  /**
 * 引线连接掩码的 column ready 收敛（2026-12-16）—— 照 `_fixRailShapesInColumn` 同手法。
 *
 * 存档里可能存着旧掩码（或跨列邻格尚未加载时写下的残缺掩码）⇒ column 就绪时按当前
 * 邻居全量重算一次。邻居列尚未加载的方向暂不算（与轨道同口径），邻列 ready 时各自
 * 纠正自己那侧 ⇒ 最终收敛；玩家后续铺/挖引线时 `_propagatePowerWireShape` 再纠一次。
 * ⚠️ **只写 column 本地 typed array**（同轨道理由：column 刚 ready、网格未发布，
 *   走 editor 会触发多余 remesh/version bump）；不换方块名（on/off 归 PowerSystem）。
 * @param {string} key @param {import('../voxel/chunk-column.js').ChunkColumn} column
 */
  _fixPowerWireMasksInColumn(key, column) {
  if (!column) return;
  const reg = this.registry;
  const pending = [];
  for (let i = 0; i < column.blocks.length; i++) {
    if (!isPowerWireBlock(column.blocks[i], reg)) continue;
    const { lx, y, lz } = decodeBlockIndex(i);
    const wx = column.cx * 16 + lx, wz = column.cz * 16 + lz;
    // ☠️ 传 column.meta[i] 作 prevMeta：保留玩家写下的贴墙态（WALL，2026-12-17）。
    const mask = wireNeighborMask(this.world, wx, y, wz, column.meta[i]);
    const nextMeta = metaWithConn(column.meta[i], mask);
    if (column.meta[i] === nextMeta) continue;
    pending.push({ i, lx, y, lz, id: column.blocks[i], meta: nextMeta });
  }
  for (const p of pending) column.set(p.lx, p.y, p.lz, p.id, p.meta);
  },

  /**
 * 为该 column 内的巢穴锚点创建 controller（column ready 路径）。
 * @param {string} key @param {import('../voxel/chunk-column.js').ChunkColumn} column
 */
  _createNestControllers(key, column) {
  if (!this.nests || column?.blockEntities.size === 0) return;
  for (const entity of column.blockEntities.values()) {
    if (entity?.kind !== 'zombie-nest') continue;
    this._createNestController(entity.id, entity);
  }
  },

  /**
 * 销毁某 column 的全部巢穴 controller（column 卸载）。**保留 anchor 与全局索引** ——
 * 巢穴是方块锚定装置，column 卸载只丢派生对象；再次加载后从 blockEntity 恢复，
 * `lastSpawnAt` 不重置（M7 规格 §2）。
 * @param {string} key
 */
  _destroyNestControllers(key) {
  if (!this.nests) return;
  const [cx, cz] = key.split(',').map(Number);
  for (const [id, controller] of this.nests.controllers()) {
    // column 归属判据用 controller 自己持有的 anchor（它就是这个 column 的锚点）——
    // 不查 service 索引，避免伸手进私有字段（封装失效，改名即崩）。
    const critical = controller.anchor?.critical;
    if (!critical) continue;
    if (Math.floor(critical.x / 16) === cx && Math.floor(critical.z / 16) === cz) {
      controller.dispose();
      this.nests.setController(id, null);
    }
  }
  },

  /** 每帧推进全部巢穴 controller（内部 8 秒节流）。 */
  _updateNestControllers(nowMs) {
  if (!this.nests) return;
  for (const controller of this.nests.controllers().values()) controller.update(nowMs);
  },

  /**
 * 巢穴失效：关键方块被破坏（徒手 / 武器 / TNT 批量编辑同语义）。
 * 删锚点 blockEntity + 移除全局索引 + 销毁 controller —— 三者一起，不留半失效状态。
 * @param {string} id
 */
  _invalidateNest(id) {
  this.nests.destroy(id);
  },

  // ---- M8：炮塔 controller 生命周期（与上方巢穴方法逐条对称） ----

  /**
 * 为一个锚点创建炮塔 controller（**照 M7 的实际签名
 * `_createNestController(id, anchorEntity = null)`**，不是不存在的 `_readNestAnchor`）。
 * 两条调用路径共用：① `onColumnReady` 扫 blockEntities 补建；② `onPlaced` 放置成功后立刻建
 * （anchor column 此刻已加载，`onColumnReady` 早在放置前触发过了 → 只有这条路径能让新炮塔工作）。
 *
 * 去重判据 = 已有同 id 的 controller 则跳过：column 重复 ready（重入竞态 / reload）时不得
 * 创建第二个 controller。⚠️ **去重断言须比较对象引用**（`first === second`），不能用
 * `controllers().size`：按 id 为键 → 重复创建是覆盖写，size 恒为 1（M7 实测无效盲区）。
 *
 * @param {string} id @param {Object|null} [anchorEntity] 炮塔 blockEntity；null → 从世界重读
 */
  _createTurretController(id, anchorEntity = null) {
  if (!this.turrets || this.turrets.controllers().has(id)) return; // 已有 → 不重复创建
  let entity = anchorEntity;
  if (!entity) {
    const anchor = this.turrets.anchorOf(id);
    if (!anchor) return;
    entity = this.world.getBlockEntity(anchor[0], anchor[1], anchor[2]);
  }
  if (!entity || entity.kind !== 'turret') return;
  // 索引缺失（hydrate 前就 ready 的 column）：补登记，使上限判定包含它
  if (!this.turrets.hasIndex(id)) {
    const c = entity.critical;
    this.turrets.registerAnchor(id, [c.x, c.y, c.z], entity.rotation ?? 0);
  }
  const controller = new TurretController({
    world: this.world, zombies: this.zombies, editor: this.editor, anchor: entity,
    onInvalidated: (tid) => this._invalidateTurret(tid),
    // M8 Task 6：发射回调（controller 不反向依赖 entities/render —— 注入解耦）
    onFire: (position, direction, turretId) => this.fireProjectile(position, direction, turretId),
  });
  this.turrets.setController(id, controller);
  },

  /**
 * 为该 column 内的炮塔锚点创建 controller（column ready 路径）。
 * @param {string} key @param {import('../voxel/chunk-column.js').ChunkColumn} column
 */
  _createTurretControllers(key, column) {
  if (!this.turrets || column?.blockEntities.size === 0) return;
  for (const entity of column.blockEntities.values()) {
    if (entity?.kind !== 'turret') continue;
    this._createTurretController(entity.id, entity);
  }
  },

  /**
 * 销毁某 column 的全部炮塔 controller（column 卸载）。**保留 anchor 与全局索引** ——
 * 炮塔是方块锚定装置，column 卸载只丢派生对象；再次加载后从 blockEntity 恢复，
 * `lastFireAt` 不重置（规格 §3.2）。
 *
 * column 归属判据用 controller 自己持有的 anchor（它就是这个 column 的锚点）——
 * 不查 service 索引，避免伸手进私有字段（与 `_destroyNestControllers` 同手法）。
 * @param {string} key
 */
  _destroyTurretControllers(key) {
  if (!this.turrets) return;
  const [cx, cz] = key.split(',').map(Number);
  for (const [id, controller] of this.turrets.controllers()) {
    const critical = controller.anchor?.critical;
    if (!critical) continue;
    if (Math.floor(critical.x / 16) === cx && Math.floor(critical.z / 16) === cz) {
      controller.dispose();
      this.turrets.setController(id, null);
    }
  }
  },

  /**
 * 每帧推进全部炮塔 controller（Task 4 填朝向插值、Task 6 填发射）。
 * @param {number} nowMs @param {number} dt 秒
 */
  _updateTurretControllers(nowMs, dt) {
  if (!this.turrets) return;
  // 8Hz 索敌（accumulator 节流，对齐 mc-lite `TARGET_REACQUIRE_INTERVAL`）。
  // 照 `ZombieService.update` 的 `_aiAccum` 同手法 —— 索敌是重活（最坏 20 炮塔 × 20 丧尸
  // × 100 次 LOS 采样），每帧跑会浪费；朝向插值与开火节流则必须每帧（否则炮塔「一顿一顿」）。
  this._turretAiAccum += dt;
  if (this._turretAiAccum >= TURRET.aiPeriodMs / 1000) {
    this._turretAiAccum = 0;
    this._runTurretAi();
  }
  // 每帧朝向插值 + 连发节奏（controller.update 自己判 105ms 轮内间隔 / 1~1.5s 轮间间隔）
  for (const controller of this.turrets.controllers().values()) controller.update(nowMs, dt);
  },

  /**
 * 索敌：**同步**调同构纯函数，把意图写进各 controller。
 *
 * ⚠️ **不走 Worker RPC**（规格 §4.1）：LOS 必须读方块，而世界数据的唯一权威在主线程
 * （红线 1）。故无 `generation` 版本门 —— 但同步执行仍有一处竞态：索敌到写回之间
 * controller 可能被销毁（column 卸载）→ **写回前须查表**（下方 `if (!c) continue`）。
 */
  _runTurretAi() {
  const controllers = this.turrets.controllers();
  if (controllers.size === 0) return;   // 无炮塔 → 空批次不浪费（M6 同口径）
  const turrets = [];
  for (const [id, controller] of controllers) {
    turrets.push({ id, pivot: controller.pivot(), rotation: controller.anchor?.rotation ?? 0 });
  }
  const targets = this.zombies.activeEntities().map((e) => ({
    id: e.id, position: [...e.state.position],
  }));
  // v2.41：炮塔也打龙（用户裁定）。⚠️ **龙传 `bodyOffsetY: 0`** —— 它的 position 就是
  // 身体中心，而丧尸的 position 是脚底（缺省 +1.2 抬到胸部，mc-lite `ENEMY_BODY_OFFSET_Y`）。
  // ⚠️ **v2.43 起是全部龙**（多实例），不是单条。
  for (const dragon of this.dragons?.activeEntities() ?? []) {
    targets.push({ id: dragon.id, position: [...dragon.state.position], bodyOffsetY: 0 });
  }
  // v2.55：炮塔也打焰魔（它进了 `WEAPON_HITTABLE_TYPES`）。
  // ⚠️ **焰魔的 `position` 是脚底** ⇒ 用缺省的 `bodyOffsetY`（抬到胸部），
  // 与丧尸同口径；而龙的 position 已是身体中心，故显式传 0。
  for (const ignis of this.ignises?.activeEntities() ?? []) {
    targets.push({ id: ignis.id, position: [...ignis.state.position] });
  }
  // 炮塔也打末影守卫（本次新增）。⚠️ **光加 WEAPON_HITTABLE_TYPES 不够** ——
  // 那张表只管「能不能被打中」，炮塔索敌是本处这份独立清单。
  // 守卫的 position 是脚底 ⇒ 用缺省 bodyOffsetY（抬到胸部），同丧尸/焰魔。
  for (const g of this.guardians?.activeEntities() ?? []) {
    targets.push({ id: g.id, position: [...g.state.position] });
  }
  // 士兵 Epic：炮塔也打士兵（脚底语义 ⇒ 用缺省 bodyOffsetY 抬到胸部）。
  // ⚠️ 留尸的不索敌（否则炮塔对着尸体开火）。
  for (const s of this.soldiers?.activeEntities() ?? []) {
    if (s.state.dead) continue;
    targets.push({ id: s.id, position: [...s.state.position] });
  }
  // 批次二：炮塔也打被动生物（用户可建炮塔护院）。留尸的不索敌。
  // ⚠️ **第二份清单** —— WEAPON_HITTABLE_TYPES 只管「能不能被打中」。
  for (const pa of this.passives?.activeEntities() ?? []) {
    if (pa.state.dead) continue;
    targets.push({ id: pa.id, position: [...pa.state.position] });
  }
  // 苦力怕：炮塔也打它（已自爆的不索敌）。
  for (const cr of this.creepers?.activeEntities() ?? []) {
    if (cr.state.dead || cr.state.exploded) continue;
    targets.push({ id: cr.id, position: [...cr.state.position] });
  }
  const { updates } = computeTurretUpdates({
    turrets, targets, world: this.world, registry: this.registry,
  });
  for (const u of updates) {
    const c = controllers.get(u.id);
    if (!c) continue;   // 索敌到写回之间 controller 可能已被销毁（column 卸载）
    c.targetRotation = u.targetYaw;
    c.targetPitch = u.targetPitch;
    // ⚠️ **必须写回目标标识**（实玩反馈修正）：controller 的开火门控靠 `targetId` 判
    // 「有无目标」—— 不写回则它永远认为无目标（或永远认为有目标）。
    c.targetId = u.hasTarget ? u.targetId : null;
  }
  },

  /** 炮塔失效：关键 obsidian 被破坏（徒手 / 武器 / TNT 批量编辑同语义）。 */
  _invalidateTurret(id) {
  this.turrets.destroy(id);
  },

  /**
 * 创建一颗弹丸（M5 临时实体，不存档）。id 确定性派生（红线 2：不用 Math.random）。
 * `nowMs` 是炮塔火光时钟（`performance.now()` 基准）；`onFire` 回调仍传 3 参（走缺省值），
 * 单测可注入固定时刻。
 * @param {number[]} position @param {number[]} direction @param {string} turretId
 * @param {number} [nowMs]
 * @returns {boolean} false = 实体池满额
 */
  fireProjectile(position, direction, turretId, nowMs = performance.now()) {
  this._projectileSeq += 1;
  const id = `projectile-${turretId}-${this._projectileSeq}`;
  const spawned = this.entities.spawn({
    id, type: 'projectile',
    state: { position, direction, traveled: 0, source: turretId },
    persistent: false,   // 临时实体：随 column 卸载回收，不进 entities snapshot
  });
  // 炮塔枪口火光（2026-12-15）：位置 = controller.muzzle().position（与弹丸出生点同源）；
  // 第 4 参 direction = 炮管世界方向 ⇒ 星芒长轴对齐炮管在屏幕上的投影（向前喷射）；
  // 第 5 参 camera.position 是透视投影切线所需（不传会退回正射投影，偏屏心时错位）。
  // 与开火音效同级（不受 spawned===null 门控 —— 这是「这一发发生了」的视觉反馈）。
  this.turretMuzzleFx?.fire(
    position, nowMs, this.camera.quaternion, direction, this.camera.position);
  // 用户 2026-12-15 裁定：炮塔开火音改为士兵射击同款 `carbine_bullet`（音量同档 0.5）
  this.audioManager?.play(SOLDIER_FIRE_SOUND, SOUND_VOLUMES[SOLDIER_FIRE_SOUND] ?? 0.5);
  return spawned !== null;
  },

  /**
 * 创建一颗火球（v2.44，M5 临时实体，不存档）。id 确定性派生（红线 2：不用 Math.random）。
 *
 * ⚠️ **与 `fireProjectile` 刻意分开**：火球速度 15（vs 弹丸 40）、遮挡只看 solid（vs
 * solid && opaque）、命中即爆炸（vs 伤害）。共用一个 spawn 会让两套语义纠缠。
 *
 * @param {number[]} position 出生点（龙的身体中心）
 * @param {number[]} direction 归一化方向（指向玩家胸部）
 * @param {string} source 发射者（龙 id）
 * @returns {boolean} false = 实体池满额
 */
  fireFireball(position, direction, source) {
  this._fireballSeq += 1;
  const id = `fireball-${this._fireballSeq}`;
  const spawned = this.entities.spawn({
    id, type: FIREBALL_TYPE,
    state: { position, direction, traveled: 0, source },
    persistent: false,   // 临时实体：随 column 卸载回收，不进 entities snapshot
  });
  if (!spawned) {
    // ⚠️ **不得静默吞掉**（评审 I3）：计入诊断 + 首次 warn，否则形态是「龙张嘴没喷出东西」
    this._fireballSpawnFailed += 1;
    if (this._fireballSpawnFailed === 1) {
      console.warn('[dragon] 火球 spawn 失败（实体池满额？）—— 见 fireballsDebugState().spawnFailed');
    }
  }
  return spawned !== null;
  },

  /** 测试 API：放置炮塔（与背包分流同一 `place()` 入口，只是不带玩家 AABB 与朝向）。 */
  placeTurret(origin) {
  return this.turrets.place({ origin, playerAabb: null, rotation: 0 });
  },

  /** 只读炮塔诊断状态。@returns {{count: number, controllers: number}} */
  turretsDebugState() {
  return { count: this.turrets.count(), controllers: this.turrets.controllers().size };
  },

  /**
 * 测试 API（Task 3 的 UI 按钮也调这两个）：创建创造台。
 * 以玩家当前位置为选址基准（东侧优先 → 西侧 → Y−20 → Y−5）。
 * @returns {{ok:true, origin:[number,number,number]} | {ok:false, reason:string}}
 */
  createPlayground() {
  const p = this.player.physics.pos;
  return this.playground.create({ x: p.x, y: p.y, z: p.z });
  },

  /** 测试 API：关闭创造台。玩家须在平台区域外（否则拒绝，防止抽掉脚下地面）。 */
  closePlayground() {
  const p = this.player.physics.pos;
  return this.playground.close({ x: p.x, y: p.y, z: p.z });
  },

  /** 只读创造台诊断状态。@returns {{active: boolean, origin: [number,number,number]|null}} */
  playgroundDebugState() {
  return { active: this.playground.isActive(), origin: this.playground.origin() };
  },

  spawnZombieNearPlayer() {
  const p = this.player.physics.pos;
  let attempts = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    attempts++;
    // mc-lite 语义：随机角度 + 距玩家 2~10 格
    const angle = Math.random() * Math.PI * 2;
    const distance = Math.random() * 8 + 2;
    const x = Math.floor(p.x + Math.cos(angle) * distance);
    const z = Math.floor(p.z + Math.sin(angle) * distance);
    // 向下扫真实地面（solid 判据，见上方偏离 ①/②）
    for (let y = Math.floor(p.y); y >= Math.floor(p.y) - 64; y--) {
      if (this.world.getBlockId(x, y, z) === 0
        && this.world.getBlockId(x, y + 1, z) === 0
        && this.world.isSolid(x, y - 1, z)) {
        const id = this.zombies.spawn([x + 0.5, y, z + 0.5], { source: 'debug-key' });
        if (id) return { spawned: id, position: [x + 0.5, y, z + 0.5], attempts, count: this.zombies.count() };
        // 落点合法但被上限拒绝（20 只已满）→ 不再换落点重试，直接如实返回
        return { spawned: null, position: [x + 0.5, y, z + 0.5], attempts, count: this.zombies.count() };
      }
    }
  }
  return { spawned: null, position: null, attempts, count: this.zombies.count() };
  },

  /**
 * 在玩家附近生成一名士兵（C 键）。
 *
 * ## ☠️ 落点不再照 `spawnZombieNearPlayer`（用户 2026-11-27 实玩推翻）
 *
 * 用户原话：「我在地上的时候，按 c，有时候会把 soldier 生成到地下矿洞里……尽量生成在
 * 跟玩家一个水平线上的空间内，即便有高度差，也要在一个联通的空间内，高度差不要太大。」
 *
 * 旧口径（随机角度 2~10 格 + **向下扫 64 格**）只问「这一格能不能站」，不问它与玩家
 * 是否连通 ⇒ 洞穴顶板天然满足它。实测（真实 seed 12345）8 点 × 200 次最深 **−39 格**；
 * 浏览器真实按键 20 次里出现 −32 / −28 / −26，洞口密集区 47/60 落到地下。
 *
 * 现在走 `findSoldierSpawnSite`（**从玩家出发的有界连通洪泛** + 高度带 ±3）——
 * 可达性由构造保证，云与矿洞结构性到不了（唯一权威在那个模块，含空气通路判据）。
 *
 * ⚠️ **返回值形状一字不改**（`{spawned, position, attempts, count}`）：4 个既有 spec
 * 消费它。`attempts` 现在的语义 = 洪泛命中的兜底级（1/2/3），仍是「试了几轮」。
 * 新增 `dy` / `stage` 两个**只读诊断**字段，不影响既有解构。
 *
 * ⚠️ **三级全空时不退回旧算法**（那会让缺陷从兜底路径复活）：如实返回 null 并给 toast
 * —— 照 `summonBoss` 既有裁定，静默失败会让玩家以为按键坏了。
 *
 * @returns {{spawned:string|null, position:number[]|null, attempts:number, count:number,
 *            dy:number|null, stage:number}}
 */
  spawnSoldierNearPlayer() {
  const p = this.player.physics.pos;
  const site = findSoldierSpawnSite(this.world, [p.x, p.y, p.z]);
  if (!site) {
    this._bossToast('附近没有可站的地方');
    return {
      spawned: null, position: null, attempts: 0, count: this.soldiers.count(),
      dy: null, stage: 0,
    };
  }
  const id = this.soldiers.spawn(site.position, { source: 'debug-key' });
  return {
    spawned: id, position: site.position, attempts: site.stage, count: this.soldiers.count(),
    dy: site.dy, stage: site.stage,
  };
  },

  /**
 * 在玩家附近生成一只苦力怕（V 键，生成入口 Epic 2026-11-30）。
 *
 * ## 落点走**连通洪泛**，不照 `spawnZombieNearPlayer`
 *
 * 后者「随机角度 2~10 格 + 向下扫 64 格」只问「这一格能不能站」，不问它与玩家是否连通
 * ⇒ 洞穴顶板天然满足它（用户 2026-11-27 实玩推翻过士兵那边的同款缺陷，实测最深 −39 格）。
 * `findSoldierSpawnSite` 的可达性由构造保证，云与矿洞结构性到不了。
 *
 * ⚠️ **返回值形状照 `spawnSoldierNearPlayer`**（`{spawned, position, attempts, count, dy, stage}`），
 *   便于 spec 用同一套解构。
 * ⚠️ **静默失败会让玩家以为按键坏了** ⇒ 无落点/满额都给 toast（照 summonBoss 既有裁定）。
 *
 * @returns {{spawned:string|null, position:number[]|null, attempts:number, count:number,
 *            dy:number|null, stage:number}}
 */
  spawnCreeperNearPlayer() {
  const count = () => this.creepers?.count() ?? 0;
  if (!this.creepers) {
    return { spawned: null, position: null, attempts: 0, count: 0, dy: null, stage: 0 };
  }
  const p = this.player.physics.pos;
  const site = findSoldierSpawnSite(this.world, [p.x, p.y, p.z]);
  if (!site) {
    this._bossToast('附近没有可站的地方');
    return { spawned: null, position: null, attempts: 0, count: count(), dy: null, stage: 0 };
  }
  const id = this.creepers.spawn(site.position, { source: 'debug-key' });
  if (!id) this._bossToast(`苦力怕已达上限 ${CREEPER.maxAlive}`);
  return {
    spawned: id, position: site.position, attempts: site.stage, count: count(),
    dy: site.dy, stage: site.stage,
  };
  },

  /** 只读士兵诊断（测试/HUD）。 */
  soldiersDebugState() {
  return this.soldiers ? this.soldiers.debugState() : { alive: 0, dead: 0, bursting: 0, advancerId: null };
  },
};
