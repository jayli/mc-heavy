// src/core/game/init-world.js — start() 的 B/C 段（逐字拆自 core/game.js）。
// 段间传值走参数 + 返回值（spec §4.2）；帧循环仍内联在 start() 里。

import { randomSeed, validPlayerPos } from './bootstrap.js';
import { CINDER_TYPE, cinderDefinition } from '../../entities/cinder/cinder-system.js';
import { CREEPER_TYPE } from '../../entities/creeper/creeper-config.js';
import { CreeperService, creeperDefinition } from '../../entities/creeper/creeper-system.js';
import { DRAGON_TYPE, FIREBALL_TYPE } from '../../entities/dragons/dragon-config.js';
import { DragonService, dragonDefinition } from '../../entities/dragons/dragon-system.js';
import { fireballDefinition } from '../../entities/dragons/fireball-system.js';
import { EntityManager } from '../../entities/entity-manager.js';
import { probeDefinition } from '../../entities/entity-types.js';
import { GUARDIAN_TYPE } from '../../entities/guardian/guardian-config.js';
import { GuardianService, guardianDefinition } from '../../entities/guardian/guardian-system.js';
import { IGNIS_TYPE } from '../../entities/ignis/ignis-config.js';
import { IgnisService, ignisDefinition } from '../../entities/ignis/ignis-system.js';
import { MINECART_TYPE } from '../../entities/minecarts/minecart-config.js';
import { MinecartService, minecartDefinition } from '../../entities/minecarts/minecart-system.js';
import { PASSIVE_TYPE } from '../../entities/passive/passive-config.js';
import { PassiveService, passiveDefinition } from '../../entities/passive/passive-system.js';
import { PlaygroundService } from '../../entities/playground/playground-service.js';
import { SOLDIER_TYPE } from '../../entities/soldiers/soldier-config.js';
import { SoldierService, soldierDefinition } from '../../entities/soldiers/soldier-system.js';
import { projectileDefinition } from '../../entities/turrets/projectile-system.js';
import { createTurretBlueprint } from '../../entities/turrets/turret-blueprint.js';
import { TURRET, TURRET_MUZZLE_FX } from '../../entities/turrets/turret-config.js';
import { TurretService } from '../../entities/turrets/turret-service.js';
import { loadNestBlueprint } from '../../entities/zombie-nests/nest-blueprint.js';
import { ZombieNestService } from '../../entities/zombie-nests/zombie-nest-service.js';
import { ZombieService, zombieDefinition } from '../../entities/zombies/zombie-system.js';
import { playerHitboxLocal } from '../../player/physics.js';
import { BladeSweepRenderer } from '../../render/blade-sweep.js';
import { CreeperRenderer } from '../../render/creeper-renderer.js';
import { loadDragonAsset } from '../../render/dragon-model.js';
import { DragonRenderer } from '../../render/dragon-renderer.js';
import { EntityRenderLayer, createProbeRenderDef } from '../../render/entity-render-layer.js';
import { FireballRenderer } from '../../render/fireball-renderer.js';
import { loadGuardianAsset } from '../../render/guardian-model.js';
import { GuardianRenderer } from '../../render/guardian-renderer.js';
import { loadIgnisAsset } from '../../render/ignis-model.js';
import { IgnisRenderer } from '../../render/ignis-renderer.js';
import { MinecartRenderer, loadMinecartTexture } from '../../render/minecart-renderer.js';
import { loadMobSkinManifest, loadMobSkinTexture } from '../../render/mob-skin-texture.js';
import { PassiveRenderer } from '../../render/passive-renderer.js';
import { ProjectileRenderer } from '../../render/projectile-renderer.js';
import { uploadShelterTexture } from '../../render/rain-shelter-texture.js';
import { SoldierMuzzleFx } from '../../render/soldier-muzzle-fx.js';
import { SoldierRenderer } from '../../render/soldier-renderer.js';
import { TurretRenderer } from '../../render/turret-renderer.js';
import { ZombieRenderer } from '../../render/zombie-renderer.js';
import { Scheduler } from '../scheduler.js';
import { WorldEditor } from '../world-editor.js';

export const initWorldMethods = {
  async _initWorldStream(atlasMeta) {
    let meta = await this.persistence.loadMeta();

    // ---- 方块清单指纹校验（v1.29）----
    //
    // **为什么必须在 `hadMeta` 之前校验**：edits 行存的是数字方块 ID，而 ID 由注册顺序决定。
    // 从 `blocks-data.js` 删/插一行声明会让**后面所有 ID 前移**，旧存档里的玩家改动会
    // 静默错位成别的方块（不报错，只是世界内容变了）。2026-11-04 按用户裁定删
    // `realistic_oak_leaves`（当时排第 17，后面还有 122 个）就会踩到。
    //
    // 处置 = **丢弃旧世界的 edits/entities，保留 seed 与玩家位置**：地形是 seed 的确定性
    // 函数（红线 2），重新生成后世界完整；丢的只是玩家手工改动（不可恢复，故给 `console.warn`）。
    // 旧存档没有该字段 → 视为不兼容（宁可丢改动也不静默错位）。
    const blockFp = this.registry.fingerprint();
    const blockCount = this.registry.count;
    if (meta && meta.seed !== undefined && meta.blockFp !== blockFp) {
      // ---- v3.19：**末尾追加**新方块不得清档 ----
      //
      // 既有 id = BLOCKS 下标，在末尾追加时它们**逐位未变** ⇒ 旧 edits 完全可读。
      // 但全量指纹会变（实测 fc6212f5 → 16d99151）⇒ 旧判据会把玩家手工建造白白清掉。
      //
      // 判据 = 「旧清单是当前清单的**前缀**」：meta 记了当时的方块数 `blockCount`，
      // 拿它算前缀指纹，相等则前 n 个 id 语义未变。
      // ⚠️ **中间插入 / 删除 / 换序仍走下面的清档路径**（前缀指纹会变，单测逐条钉住）。
      // ⚠️ **旧存档没有 blockCount** ⇒ 回落旧口径（全等），行为不变。
      // ⚠️ 哈希只在 registry 里算（红线 1），本处不自写循环。
      const oldCount = meta.blockCount;
      const appendOnly = Number.isInteger(oldCount) && oldCount > 0 && oldCount <= blockCount
        && this.registry.fingerprintOfPrefix(oldCount) === meta.blockFp;
      if (appendOnly) {
        console.info(`[save] 方块清单末尾追加了 ${blockCount - oldCount} 项（${meta.blockFp} → ${blockFp}）：`
          + `既有 ${oldCount} 个方块 ID 逐位未变，玩家改动与实体全部保留。`);
        await this.persistence.saveMeta({ ...meta, blockFp, blockCount, savedAt: Date.now() });
        meta = { ...meta, blockFp, blockCount };
      } else {
        console.warn(`[save] 方块清单已变（存档 ${meta.blockFp ?? '(无)'} → 当前 ${blockFp}）：`
          + '方块 ID 可能已前移，旧存档的玩家改动会错位，已丢弃（seed 与位置保留）。');
        await this.persistence.clearAllEdits();
        await this.persistence.clearAllEntities();
        await this.persistence.saveMeta({ ...meta, blockFp, blockCount, savedAt: Date.now() });
        meta = { ...meta, blockFp, blockCount };
      }
    }

    const hadMeta = !!(meta && meta.seed !== undefined);
    if (hadMeta) this.seed = meta.seed;
    else {
      if (this.seed === null || this.seed === undefined) {
        this.seed = randomSeed();
      }
      await this.persistence.saveMeta({ seed: this.seed, spawn: [8, 8], blockFp, blockCount, savedAt: Date.now() });
    }
    // 上次停留的位置（用户 2026-10-31：「游戏重新进入后……玩家位置也恢复到上次停留的状态」）。
    // 非法/缺失 → null，下面回落 City 出生点。
    const resumedPos = validPlayerPos(meta && meta.playerPos);
    this.ocean.setSeed(this.seed);
    // 高台地带池面：初始接一次（玩家可能直接出生在地带附近）。
    // 之后由帧循环按移动阈值刷新 —— 照 `_updateSunPosition()` 的同一手法（不每帧调）。
    this._tarnPoolAnchor = null;

    this.scheduler = new Scheduler({
      world: this.world, pool: this.pool, registry: this.registry,
      seed: this.seed, viewDistance: this.viewDistance, perf: this.perf,
      renderWorld: this.renderWorld, budget: this.budget,
      getEdits: (key) => this.persistence.getEditsSync(key),
      watchdog: this._watchdog,
    });
    this.scheduler._atlasMeta = atlasMeta; // 快速路径主线程 mesh 用（与 broadcast 同一份）
    // 布局等待的零进展通知：与 column 等待共用同一条 UI 出口（main.js 赋值 onLoadStalled）。
    // ⚠️ 只转发，不在这里做任何计时判断（判据的唯一权威是 LoadWatchdog）。
    this.scheduler.structureIndex.onStalled = (verdict) => { this.onLoadStalled?.(verdict); };
    // M4-0：世界编辑协调器 —— 唯一世界写入入口（remesh/light/event）。
    // 玩家挖放、武器破坏、未来 TNT 全部经此，不持有第二份体素真相。
    // M7：注入 persistence —— `setBlockEntity`（巢穴锚点纯 entity 写）靠它记入 edits 并调度落盘。
    this.editor = new WorldEditor({ world: this.world, scheduler: this.scheduler, persistence: this.persistence });
    // DR-5 按需刷新的第一个请求源：世界编辑（block-changed 唯一入口 → 放/挖/枪械破坏/
    // TNT/炮塔全覆盖）。`request()` 只置挂起标志，真正刷新由帧循环 tick 按 200ms 节流放行。
    // ⚠️ **同样判 `castShadow`**（与 onSunDirection / 移动阈值同一不变式）：本回调曾漏门控，
    // 而消费端当时也未门控 → 关阴影后每次放/挖仍刷阴影（实测 drawCalls 168→402）。
    // 消费端已补**单点权威兜底**（帧循环处），此处门控是纵深防御 + 不变式文档化。
    this.editor.subscribe(() => { if (this.sunLight.castShadow) this.shadowScheduler.request(); });
    // DR-5 按需刷新的**第四个**请求源：世界流式加载收敛（2026-12-11）。
    //
    // 根因（实测 seed 6409090 / 251.9,43.9,-558.9 / 面朝西俯瞰恶地高山）：
    // 原有三个请求源（编辑 / 移动超 5 格 / 太阳方向过 0.5°）**都不覆盖「新几何加载完成」**
    // ⇒ 玩家飞过去时第一帧触发一次重定位 + 刷新，那一刻世界还是空的；之后地形流式长出来，
    // 阴影贴图**永久停在那个半空状态** ⇒ 透射出来的只有「刷新那一刻已存在的方块」的影子。
    // 实测 recall（CPU 真值 DDA 对照 GPU 亮度差）：稳定后不碰 **0.233** / 强制重渲 **0.918**。
    // ⚠️ 覆盖范围**不是**根因：该机位应有阴影的取样点只有 **0.1%** 落在阴影相机 ±96 方盒外，
    // 而把覆盖翻倍到 ±192 后 recall 反而**降**（0.879 → 0.842，纹素 0.188 → 0.375 格，VSM 半影吃掉细影）。
    //
    // ⚠️ 用 `onSettled` 的**边沿**而不是「每次 section 发布就 request」：`docs/pitfalls.md` v3.40
    // 已实测后者（同一 200 帧冲刺 request 次数 **18 → 134**，节流器满频放行，已回退），
    // 结论是「只在队列收敛时补一次」—— 本行实现的就是那句。
    // ⚠️ 同样判 `castShadow`（与另三个请求源同一不变式：关阴影时零请求）。
    this.scheduler.onSettled(() => { if (this.sunLight.castShadow) this.shadowScheduler.request(); });

    // ---- M5：实体运行时装配 ----
    // EntityManager 是动态实体 state 的唯一权威；column 索引/generation 全是派生缓存（红线 1）。
    this.entities = new EntityManager();
    this.entities.registerType('probe', probeDefinition); // M5 fixture 类型（M6 丧尸另注册）
    // 卸载/恢复接线：
    // ① 卸载请求 —— Scheduler 发现 column 超界时调这里，冻结持久实体 + 异步保存，
    //    返回 {ready, commit, cancel} handle。只有 ready 成功后的下一帧才同步 commit。
    this.scheduler.onColumnUnloadRequested((key) => {
      const unload = this.entities.beginColumnUnload(key);
      return {
        ready: this.persistence.saveEntities(unload.snapshots),
        // **顺序：先 ZombieService 回收，再 M5 commit**。
        // `unload.commit()` 内部会调 `entities.despawnColumn(key)` 回收临时实体（含丧尸），
        // 那条路径**绕过 ZombieService** → 渲染 slot 不归还（实例矩阵残留、容量被占满）。
        // 故必须先走 `zombies.despawnColumn()`（它回收实体并归还 slot），再让 commit 收尾
        // （此时丧尸已回收，commit 内的 despawnColumn 返回 0，无害）。
        // 闭包延迟调用：注册时 this.zombies 尚未创建，卸载真正发生时已装配完成。
        // 返回值 = 丧尸回收数 + commit 回收数之和（本次卸载真实回收的实体总量）。
        // `unload.commit()` 只计持久实体 —— 单返回它会让「卸载回收了几只丧尸」不可观测
        // （Scheduler 只 try/catch 不消费该值，故改语义安全，见 scheduler.js:324）。
        commit: () => {
          const zombies = this.zombies?.despawnColumn(key) ?? 0;
          const soldiers = this.soldiers?.despawnColumn(key) ?? 0;
          // 批次二：被动生物/苦力怕同口径 —— **必须先走 service 的 despawnColumn**
          // （它回收实体并**归还 slot**），再让 commit 收尾。漏了它：commit 会 despawn
          // 实体但 service 的 _slots 不释放 ⇒ slot 池被占死，该列再加载后刷不出新生物。
          // 由本轮终审自审抓到（与上方丧尸/士兵的 ⚠️ 同一根因）。
          const passives = this.passives?.despawnColumn(key) ?? 0;
          const creepers = this.creepers?.despawnColumn(key) ?? 0;
          const n = zombies + soldiers + passives + creepers + unload.commit();
          // 矿车：commit 回收了该 column 的持久矿车 → 重建位置索引（清掉已回收车的条目）
          if (this.minecarts) this.minecarts.syncIndex();
          return n;
        },
        cancel: () => unload.cancel(),
      };
    });
    // ② column ready —— 恢复该 column 的持久 snapshot（按 position 过滤，只恢复缺失 id）。
    //    实体运行时不复制方块状态；方块锚定装置仍归 blockEntities。
    this.scheduler.onColumnReady((key, column) => {
      const snapshots = this.persistence.entitiesForColumn(key);
      if (snapshots.length > 0) this.entities.restorePersistent(snapshots);
      // 矿车：恢复持久实体后立即重建位置索引（否则本帧 place() 的 occupied 检查读不到
      // 刚恢复的车 → 同格双重放置；syncIndex 是 O(车数) 全量重建，50 辆规模无感）
      if (this.minecarts && snapshots.length > 0) this.minecarts.syncIndex();
      // 轨道旧 meta 纠正（2026-12-04）：轨道从「整格实心 + orient 四档」改成
      // 「贴顶面薄片 + shape 位」后，旧存档里那些轨道格的 meta 是**旧 orient 值**，
      // 新语义下会被读成 shape 位 ⇒ 形态可能错。这里按邻居重算一次，
      // **不写存档迁移代码**（轨道仍是 edits 里的方块，重算结果自然进下次 flush）。
      this._fixRailShapesInColumn(key, column);
      // 引线连接掩码（2026-12-16）：column 加载时按邻居重算掩码（跨列加载收敛）。
      this._fixPowerWireMasksInColumn(key, column);
      // M7：为该 column 内的巢穴锚点创建 controller（闭包延迟引用 this.nests，
      // 注册时尚未创建，column 真正 ready 时已装配完成 —— 与上方 this.zombies 同手法）。
      this._createNestControllers(key, column);
      // M8：炮塔锚点同理（同一闭包延迟引用手法 —— 注册回调时 this.turrets 尚未创建）
      this._createTurretControllers(key, column);
      // 烟花方块：从 edits 稀疏层恢复开启态登记（重启后仍开启的唯一保证）。
      // 只扫 edits（玩家放的烟花方块必然是 edit），不扫整列 32768 格。
      if (this.fireworks) this.fireworks.scanColumnEdits(column);
      // 开关引线（2026-12-16）：column 加载时扫 edits 里的引线 / 开关入 dirty 并结算。
      if (this.power) this.power.scanColumnInputs(column);
      // 解卡（传送/出生被埋的主修复点，见 `_resolvePlayerStuck`）：传送不等 column，
      // 玩家可能已掉到世界底，而本 column 的「底部补实」刚把那段填成实心 → 加载完成的
      // 这一刻把玩家抬出来。内部先做「column 与玩家 AABB 相交」门控，远处 column 零成本。
      this._resolvePlayerStuck(column);
    });
    // M7：column 卸载 —— 销毁 controller 但**保留 anchor 与全局索引**。
    // 再次加载后从 blockEntity 恢复，`lastSpawnAt` 不重置（M7 规格 §2）。
    // 与「卸载回收临时实体」相反：巢穴是方块锚定装置，不是临时实体。
    this.scheduler.onColumnWillRemove((key) => {
      this._destroyNestControllers(key);
      // M8：炮塔 controller 同理销毁（保留 anchor 与索引，reload 后从 blockEntity 恢复）
      this._destroyTurretControllers(key);
    });
    // Persistence 的实体 snapshot 来源（save/ 不 import entities/，注入纯函数解耦）
    this.persistence.attachEntities(() => this.entities.serializePersistent());
    // 预热持久 snapshot：loadEntities() 一次读库填充 entitiesCache，供 column ready 同步恢复
    await this.persistence.loadEntities();
    // 受控渲染层：只读 pose 发布（M5 规格 §2）。probe 节点 = 受控 THREE.Group（fixture，
    // 未来丧尸改用实例渲染器）。layer 不回写 state、不调 setBlock、不作命中真相。
    this.entityLayer = new EntityRenderLayer({ scene: this.scene });
    this.entityLayer.register('probe', createProbeRenderDef());
    return { hadMeta, resumedPos };
  },

  async _initEntityServices() {
    this.zombieRenderer = new ZombieRenderer({ scene: this.scene, skinTexture: this._zombieSkinTexture });
    // M8：炮塔渲染层（8 部件固定容量实例池）。slot 由 renderer 内部**差集驱动**分配
    // （sync(poses) 里新 id 分配、消失 id 归还）—— 不在 TurretService 侧建 slot 池。理由：
    // 炮塔不是 EntityManager 实体（是方块锚定装置），没有 `despawnColumn` 绕过玩法服务的
    // 回收路径，差集驱动即可覆盖全部回收场景（column 卸载 / 失效 / 放置）。M6 的 service 侧
    // slot 池是为高频 spawn/despawn 的丧尸设计的，炮塔低频放置，不需要那套记账。
    this.turretRenderer = new TurretRenderer({
      scene: this.scene,
      topGeometry: this._turretTopGeometry,
      // 金属高光（装甲三档 + 炮管单色）**复用体素材质的同一个太阳 uniform**（红线 1）：
      // 自己 new 一个会让日夜变了而炮塔高光钉在正午方向。
      sunDirection: this.renderWorld.materials.dayNight.uSunDirection,
      sunStrength: this.renderWorld.materials.dayNight.uSunStrength,
      sunColor: this.renderWorld.materials.dayNight.uSunColor,
    });
    // M8 Task 6：弹丸是 **M5 临时实体**（roadmap 指定接入点：EntityManager + 实体 raycast），
    // 不是渲染节点 —— 命中真相由实体逻辑 AABB 给出，渲染层只发布 pose。
    this.entities.registerType('projectile', projectileDefinition);
    this.projectileRenderer = new ProjectileRenderer({ scene: this.scene });
    /** 弹丸 id 序号（确定性派生 —— 红线 2：不用 Math.random） */
    this._projectileSeq = 0;
    // v2.44：飞龙火球是 M5 临时实体（与弹丸同构但刻意独立：速度/遮挡/命中语义全不同）。
    // ⚠️ **不复用 'projectile' type**：两个渲染器都按 type 过滤，共用会让火球被画成曳光弹。
    this.entities.registerType(FIREBALL_TYPE, fireballDefinition);
    /** 火球 id 序号（确定性派生 —— 红线 2：不用 Math.random） */
    this._fireballSeq = 0;
    // v3.21：Cinder Fall 的岩石也是 M5 临时实体（与火球同构但刻意独立：
    // 抛物线 vs 直线、打丧尸/Boss vs 打玩家、只扣血 vs 破坏方块）。
    // ⚠️ **不复用 'fireball' type**：两个渲染器都按 type 过滤，共用会让岩石被画成火球。
    this.entities.registerType(CINDER_TYPE, cinderDefinition);
    /** 岩石 id 序号（确定性派生 —— 红线 2） */
    this._cinderSeq = 0;
    // ---- v2.64：Boss 战音效与 BGM 状态（用户 2026-11-07）----
    /**
     * 焰魔/飞龙的表现层状态快照（帧间差分用）。
     *
     * ⚠️ **为什么不写进 Agent/createState**：挥刀音/跳跃音/随机吼叫是**纯表现层**关注点，
     * 而 `ignis-boss-agent.js` / `ignis-system.js` 属于 Worker 同构层（红线 8，不得碰音频）。
     * 把音效触发写进同构层会破坏红线 8（主线程/Worker 同构纯函数）。故在装配层（Game）
     * 用「上一帧 mode/leapKind」与「本帧」做差分检测状态迁移 —— 焰魔最多 2 只、飞龙最多 4 条，
     * 每帧一次 Map 查询成本可忽略。
     *
     * 形状：`Map<entityId, {mode, leapKind, generation, nextShoutAt}>`。
     * 实体 despawn 后由 `_syncBossAudio` 清理（按 generation 判失效，与伤害数字同手法）。
     * @type {Map<string, object>}
     */
    this._bossAudioState = new Map();
    /**
     * 火球 spawn 失败计数（评审 I3 防线）。
     *
     * ⚠️ **为什么需要**：`entities.spawn` 满额返回 null 时 `fireFireball` 返回 false，
     * 而 `_consumeDragonFireRequests` 若不检查返回值，火球会凭空消失且冷却已重置
     * （龙要再等 5~10 秒）—— 形态是「龙张嘴没喷出东西，然后长时间不喷」，玩家会读作
     * AI 坏了。概率低（需 EntityManager 全量满额）但是**静默**的，与本仓的去重集合污染同类，
     * 值得一个诊断口。计数进 `fireballsDebugState()`，首次失败时 console.warn 一次。
     */
    this._fireballSpawnFailed = 0;
    /** 火球渲染池（InstancedMesh 球体；无活跃火球时 visible=false → draw call 归零） */
    this.fireballRenderer = new FireballRenderer({ scene: this.scene });
    /** 玩家命中盒（局部，相对脚底中心）—— entities/ 不 import player/，故由装配层注入 ctx */
    this._playerAabbLocal = playerHitboxLocal();
    this.zombies = new ZombieService({
      entities: this.entities, world: this.world,
      // M6 AI：经既有 WorkerPool 的统一 `ai` RPC（不新建 Worker，红线 3 / M5 规格 §3）
      pool: this.pool,
      onSpawn: (id, slot) => this.zombieRenderer.acquireSlot(id, slot),
      onDespawn: (id) => this.zombieRenderer.releaseSlot(id),
      // v2.81 击退视觉补间：服务层知道这一帧确实发生了击退（它刚算完 next − prev），
      // 渲染层据此把渲染位置滞后一小段再 ease-out 追平。用位置增量猜必然误伤
      // （丧尸 AI 每帧 0.02 格 vs 0.9 格击退）。
      onKnockback: (id, dx, dz) => this.zombieRenderer.noteKnockback(id, dx, dz),
    });
    this.entities.registerType('zombie', zombieDefinition);

    // ---- 士兵装配（士兵 Epic，2026-11-24）----
    // 与丧尸同段同手法：先 renderer 后 service（钩子闭包引用 renderer）。
    // 材质走炮塔那套金属 TSL，太阳 uniform **必须复用 renderWorld 的三个句柄**
    // （自己 new 会让日夜变了而士兵高光钉在正午方向）。
    this.soldierRenderer = new SoldierRenderer({
      scene: this.scene,
      sunDirection: this.renderWorld.materials.dayNight.uSunDirection,
      sunStrength: this.renderWorld.materials.dayNight.uSunStrength,
      sunColor: this.renderWorld.materials.dayNight.uSunColor,
    });
    this.soldierMuzzleFx = new SoldierMuzzleFx({ scene: this.scene });
    // 2026-12-15：炮塔枪口火光（用户裁定「星芒火光」）—— 复用同一份池/材质，
    // 容量派生自 TURRET.maxTurrets（连发最短 105ms > 45ms 寿命 ⇒ 每塔同时最多 1 个）。
    this.turretMuzzleFx = new SoldierMuzzleFx({
      scene: this.scene, capacity: TURRET.maxTurrets, ...TURRET_MUZZLE_FX,
    });
    this.soldiers = new SoldierService({
      entities: this.entities, world: this.world,
      onDespawn: () => {},   // slot 由 renderer 差集驱动，不需逐个归还
      onKnockback: (id, dx, dz) => this.soldierRenderer.noteKnockback(id, dx, dz),
    });
    this.entities.registerType(SOLDIER_TYPE, soldierDefinition);

    // ---- 被动生物装配（批次二，2026-11-29）----
    // 猪/牛/羊：不索敌不攻击，只有 wander 与被打后 flee。
    // ⚠️ **自然刷怪器的门不读 skylight**（用户裁定不做光照遮挡 ⇒ 恒 15 零判别力），
    //   而是「白天 + 草族地表 + 两格严格 air」，见 passive-spawner.js 文件头。
    // ⚠️ 本轮**不做掉落物**（用户裁定）：打死只倒地 + 碎块爆散。
    this.entities.registerType(PASSIVE_TYPE, passiveDefinition);
    this.passives = new PassiveService({
      entities: this.entities, world: this.world,
      // 退避视觉补间（2026-12-03，与丧尸/士兵/龙/焰魔同口径）。☠️ 闭包延迟取值 ——
      // 本行早于 `passiveRenderer` 创建，击退/摸发生时它必已就位。
      // touch 与 knockback 两条路径共用本钩子，上报的都是**实际**位移。
      onKnockback: (id, dx, dz) => this.passiveRenderer?.noteKnockback(id, dx, dz),
    });
    // 皮肤加载（批次二追加）—— 用户两次实玩报告「动物只有骨架没贴图」。
    // ⚠️ **加载失败不得让整个游戏起不来**（照龙/武器模型的容错口径）：
    //   失败则 skinTextures=null，渲染器回落逐部件纯色（至少不是白骨架）。
    let passiveSkins = null, passiveManifest = null;
    try {
      passiveManifest = await loadMobSkinManifest();
      passiveSkins = {};
      for (const sp of ['pig', 'cow', 'sheep']) {
        passiveSkins[sp] = await loadMobSkinTexture(sp);
      }
      this._creeperSkin = await loadMobSkinTexture('creeper');
      this._mobSkinManifest = passiveManifest;
    } catch (err) {
      console.warn('[passive] 皮肤加载失败，动物回落纯色（不影响游戏）:', err);
      passiveSkins = null; passiveManifest = null;
    }
    this.passiveRenderer = new PassiveRenderer({
      scene: this.scene, skinManifest: passiveManifest, skinTextures: passiveSkins,
    });
    this._passiveSpawnAt = 0;
    this._passiveSpawnAttempt = 0;

    // ---- 苦力怕装配（批次二 Task 5）----
    // ⚠️ **自爆走 computeExplosion + _applyExplosion，不走 explodeTnt**：
    //   后者的去重集合以「格坐标」为键、语义是「这个 TNT 格已引爆过」。
    //   苦力怕的格**不是 TNT** ⇒ 走它会把那个格的键永久留在集合里，
    //   之后玩家在同一格放 TNT 会**静默不爆**（火球 Epic 已踩过这个坑，
    //   见 _applyExplosion 的 ⚠️ 注释）。故与火球同口径。
    this.entities.registerType(CREEPER_TYPE, creeperDefinition);
    this.creepers = new CreeperService({
      entities: this.entities, world: this.world,
      onExplode: (pos) => this._creeperExplode(pos),
      // 击退视觉补间（2026-12-09 用户：「苦力怕被手臂锤一下后有一个后退的动作，现在苦力怕的
      // 后退动作是闪移，要像 soldier 一样和小动物一样，要有一个缓动的动画」）。
      // ☠️ **这里原来写的是 `() => {}`** —— 服务层照常把权威位置移满，但渲染层收不到通知
      //   ⇒ 击退在画面上就是瞬移。与丧尸/士兵/被动生物/龙/焰魔/守卫同口径。
      // ⚠️ **闭包延迟取值**（与 passives 同一手法）：本行早于 `creeperRenderer` 创建，
      //   击退发生时它必已就位；加载失败为 null 则跳过。
      onKnockback: (id, dx, dz) => this.creeperRenderer?.noteKnockback(id, dx, dz),
    });
    this.creeperRenderer = new CreeperRenderer({
      scene: this.scene,
      skinManifest: this._mobSkinManifest ?? null,
      skinTexture: this._creeperSkin ?? null,
    });

    // ---- 祭坛飞龙装配（v2.41）----
    // 龙是**景观实体**：全世界恰好一条，在带祭坛的高台地带上空盘旋。
    // ⚠️ **装配位置必须在 `persistence`(:447) / `seed`(:451) 之后**（否则拿到 null persistence
    // 与未定 seed），且在 `_waitForColumn`(:769) **之前** —— 同 M7 巢穴/炮塔的装配约束。
    // ⚠️ **龙是临时实体**（`persistent: false`）：位置是 seed 的纯函数，进存档就是第二份
    // 权威（红线 2）。v2.43 起**不再有任何东西进存档** —— 永久死亡标记已随「死后可重召」移除。
    this.entities.registerType(DRAGON_TYPE, dragonDefinition);
    this.dragons = new DragonService({
      entities: this.entities, seed: this.seed,
      // v2.81 击退视觉补间（与丧尸同口径）。⚠️ 闭包延迟取值 —— 本行早于
      // `dragonRenderer` 创建，击退发生时它必已就位；加载失败为 null 则跳过。
      onKnockback: (id, dx, dz) => this.dragonRenderer?.noteKnockback(id, dx, dz),
    });
    // 渲染器：要 await 产物加载。⚠️ **加载失败不得让整个游戏起不来**（龙是景观，
    // 缺它不该白屏）—— 与 M4 武器模型 / M8 蓝图加载失败同一容错口径。失败则
    // `dragonRenderer = null`，帧循环判空。
    try {
      const dragonAsset = await loadDragonAsset();
      this.dragonRenderer = new DragonRenderer(this.scene, dragonAsset);
      await this.dragonRenderer.loadTexture();
    } catch (err) {
      console.warn('[dragon] 渲染器加载失败，龙不显示（不影响游戏）:', err);
      this.dragonRenderer = null;
    }
    // ⚠️ **v2.43 起不再预热**：龙不再绑定祭坛地带（`findAltarTarnRegion` 的 12.6ms 冷调用
    // 已不在龙的路径上），轨道中心由按 B 时的 `bossMapAt()` 给出。

    // ---- 焰魔装配（v2.55，高台地带的 Boss2）----
    // ⚠️ **装配位置与龙同段**（在 `persistence` / `seed` 之后、`_waitForColumn` 之前）。
    // 焰魔也是**临时实体**（`persistent: false`）—— 它是 Boss，但进存档就是第二份权威（红线 2）。
    this.entities.registerType(IGNIS_TYPE, ignisDefinition);
    // `world` 用于召唤时扫描地表落点（spec：不能用 `findSpawnY`，它会把高台地带的巨型云当地面）
    this.ignises = new IgnisService({
      entities: this.entities, world: this.world, seed: this.seed,
      // v2.81 击退视觉补间（与丧尸/飞龙同口径；闭包延迟取值，理由同上）
      onKnockback: (id, dx, dz) => this.ignisRenderer?.noteKnockback(id, dx, dz),
    });
    // 渲染器：加载失败不得让整个游戏起不来（与龙/武器模型/蓝图同一容错口径）
    try {
      const ignisAsset = await loadIgnisAsset();
      // v3.27：产物另存一份给尖刺的剑体几何（零重烘 —— 剑的顶点已在产物里）。
      // ⚠️ 漏了这行的形态是「剑体静默退回锥体」：Node 单测自己传 asset 所以全绿，
      // 只有浏览器里才现形（本轮 Tier 4 实测拓到）。
      this._ignisAsset = ignisAsset;
      this.ignisRenderer = new IgnisRenderer(this.scene, ignisAsset);
      await this.ignisRenderer.loadTexture();
      // v3.72：挥刀轨迹刀光（swing + spin 两招）。零新增贴图 —— 剑的顶点已在产物里。
      // ⚠️ **必须在 ignisRenderer 之后建**：它每帧读渲染器已发布的骨骼姿态（红线 1：
      // 姿态只有一份权威），不自己采样动画。
      this.bladeSweep = new BladeSweepRenderer({ scene: this.scene, asset: ignisAsset });
    } catch (err) {
      console.warn('[ignis] 渲染器加载失败，焰魔不显示（不影响游戏）:', err);
      this.ignisRenderer = null;
      this._ignisAsset = null;
      this.bladeSweep = null;
    }

    // ---- 末影守卫装配（废弃堡垒的 Boss1 + **围场的 Boss1**，v3.09）----
    // ⚠️ 两张图各一只 ⇒ `GUARDIAN.maxAlive = 2`（渲染池容量从它派生）。
    // ⚠️ **装配位置与龙/焰魔同段**（在 `_waitForColumn` 之前）。
    // 守卫也是**临时实体**（`persistent: false`）—— 进存档就是第二份权威（红线 2）。
    this.entities.registerType(GUARDIAN_TYPE, guardianDefinition);
    // `world` 用于召唤时扫描落点：守卫恒召到**上层房间**（summonY = floorY − 6），
    // 且 `_findGroundY` 的 HEADROOM = ceil(3.8) = 4（取 5 会静默召到中层，差 8 格）。
    this.guardians = new GuardianService({
      entities: this.entities, world: this.world, seed: this.seed,
      onKnockback: (id, dx, dz) => this.guardianRenderer?.noteKnockback(id, dx, dz),
    });
    // 渲染器：加载失败不得让整个游戏起不来（与龙/焰魔/武器模型同一容错口径）
    try {
      const guardianAsset = await loadGuardianAsset();
      this.guardianRenderer = new GuardianRenderer(this.scene, guardianAsset);
      await this.guardianRenderer.loadTexture();
    } catch (err) {
      console.warn('[guardian] 渲染器加载失败，末影守卫不显示（不影响游戏）:', err);
      this.guardianRenderer = null;
    }

    // ---- 矿车装配 ----
    // 矿车是 M5 持久实体（设计文档 §2.2）：白拿 entities store 写盘 / column 两阶段卸载 /
    // `_discardEdits` 清档。service 装配位置无 `_waitForColumn` 时序约束（矿车没有
    // onColumnReady 回调依赖 —— 恢复走既有的 `restorePersistent`），但为与 M6~M8 的
    // 装配段保持一致仍放在此处。
    this.minecarts = new MinecartService({
      entities: this.entities, world: this.world, registry: this.registry,
      persistence: this.persistence,
    });
    this.entities.registerType(MINECART_TYPE, minecartDefinition);
    // 恢复已加载 column 的矿车后校准位置索引（column ready 的 restorePersistent 先于
    // service 首帧 syncIndex；此处立即建一次，避免放置预检读到空索引的窗口）
    this.minecarts.syncIndex();
    // 渲染层：原版 5 盒造型（单 InstancedMesh），零实例时 visible=false。
    // 贴图加载失败不得让整个游戏起不来（与末影守卫同一容错口径），退回纯色金属灰。
    let minecartTexture = null;
    try {
      minecartTexture = await loadMinecartTexture();
    } catch (err) {
      console.warn('[minecart] 贴图加载失败，退回纯色材质（不影响游戏）:', err);
    }
    this.minecartRenderer = new MinecartRenderer({ scene: this.scene, texture: minecartTexture });

    // ---- M7：丧尸巢穴装配 ----
    // **装配位置必须在 `_waitForColumn`（出生点 column 加载）之前** —— 实测踩坑：
    // 放在武器运行时装配段（晚于 `_waitForColumn`）时，出生点 column 的 `onColumnReady`
    // 回调先跑，此刻 `this.nests` 还是 null → `_createNestControllers` 第一行直接 return →
    // reload 后 anchor 与索引都恢复了（`count=1`、column.blockEntities 里有锚点），
    // 但 controller 恒为 0（巢穴不刷怪）。对比 `this.zombies`：它装配在 `_waitForColumn`
    // 之前，故同样的 column ready 路径正常工作 —— 顺序差异是唯一原因。
    //
    // 蓝图加载失败不得中止 worldReady（与 M4 武器模型同一容错口径）：退化为 blueprint=null，
    // place() 一律返回 'invalid-blueprint' —— 玩家保持可玩，只是放不了巢穴。
    let nestBlueprint = null;
    try {
      nestBlueprint = await loadNestBlueprint(this.registry);
    } catch (err) {
      console.warn('[zombie-nest] blueprint load failed:', err);
    }
    this.nests = new ZombieNestService({
      world: this.world, editor: this.editor, registry: this.registry, blueprint: nestBlueprint,
      // 放置成功 → 立刻创建 controller。**没有这条接线则新巢穴永不刷怪**：anchor column
      // 此刻已加载，`onColumnReady` 早在放置前就触发过了，不会再为这个新锚点触发一次。
      onPlaced: (id) => this._createNestController(id),
    });
    // hydrate 必须在开放放置前：建立只含 id/anchor 的派生全局索引，使「全局最多 8 个」
    // 跨 column 卸载与重启仍有效（M7 规格 §2）。索引来源是 edits store，不是已加载 column
    // （`listBlockEntities` 走 cursor 扫库，不依赖 `preloadEdits` 预热，故此处可调）。
    await this.nests.hydrate(this.persistence);

    // ---- M8：炮塔装配 ----
    // ⚠️ **装配位置必须在 `_waitForColumn` 之前**（CLAUDE.md 活跃约束）：出生点 column 在
    // `_waitForColumn` 时 ready、`onColumnReady` 随之触发。若创建在其后，回调跑时 `this.turrets`
    // 还是 null → `_createTurretControllers` 第一行直接 return → reload 后 anchor 与索引都恢复了
    // 但 controller 恒为 0（炮塔不工作）。对照 `this.zombies` / `this.nests`：都装配在之前。
    this.turrets = new TurretService({
      world: this.world, editor: this.editor, registry: this.registry,
      blueprint: createTurretBlueprint(this.registry),   // 代码生成，无 fetch → 不会失败
      // 放置成功 → 立刻创建 controller。**没有这条接线则新炮塔永不工作**（M7 同坑）
      onPlaced: (id) => this._createTurretController(id),
    });
    // hydrate 必须在开放放置前。⚠️ hydrate 是 clear()+重建 → 调用前必须先 flushNow()，
    // 否则库里没锚点 → 索引被清成 0（真实重启路径本就是 flush → reload → hydrate）。
    await this.persistence.flushNow(this.world);
    await this.turrets.hydrate(this.persistence);

    // ---- M9：创造台装配 ----
    // 复用 M7 装置模式的**持久层半边**（blockEntity 锚点 + listBlockEntities 扫库恢复），
    // 但**不复用 controller / 增量失效那半边** —— 创造台无运行时行为（不刷怪、不射击），
    // 它的锚点只是「平台在哪、多大」的持久真相，关闭时由 origin+size 确定性重算枚举（红线 1：
    // 不维护 mc-lite 的 playgroundBlocks 方块集合副本）。
    this.playground = new PlaygroundService({
      world: this.world, editor: this.editor, registry: this.registry,
    });
    // ⚠️ **启动期 hydrate 不需要 flushNow**（审查低12）—— M7 的 nests.hydrate 同口径
    // （listBlockEntities 走 cursor 扫库，不依赖预热）。flushNow 是测试侧 reload 前调用的，
    // 见 playground.spec.mjs 的 reload 用例。上面的 flushNow 是为 turrets.hydrate 而调，
    // 顺带也让 playground 的锚点落了库，故此处直接 hydrate 即可。
    await this.playground.hydrate(this.persistence);

    /** 索敌 accumulator（8Hz 节流；`_updateTurretControllers` 消费） */
    this._turretAiAccum = 0;
    /** 帧循环复用的 pose Map（避免每帧 `new Map()` —— 见帧循环注释） */
    this._turretPoses = new Map();

    // 失效事件订阅：**全局只订阅一次**，再把同一个 event 分派给全部 controller。
    // 不为每个 controller 单独 subscribe —— N 个巢穴就有 N 份监听器，且销毁 controller 时
    // 必须逐个退订，漏一个就是常驻泄漏。分派路径下 controller 增删与订阅生命周期无关。
    this.editor.subscribe((event) => {
      for (const controller of this.nests.controllers().values()) controller.onWorldChange(event);
      for (const controller of this.turrets.controllers().values()) controller.onWorldChange(event);
      /**
       * v3.38：方块变了 ⇒ 脚步声的「雨天湿地」缓存作废。
       * ⚠️ **必须在这里失效**：按格缓存只看「跨格」，而玩家可以**原地不动**就
       * 给自己头顶盖屋顶（或把脚下挖空）—— 那种情形下永不跨格，缓存会永久停在旧值
       *（听感＝「盖了屋顶仍踩出踩水声」）。
       */
      this._wetGroundCache = null;
      // v3.34：遮挡高度图失效 —— 玩家挖放当帧重扫该列（插队首，不等轮到）。
      // ⚠️ 按 column 去重：一次 setBlocks 可能改同一列的几百格。
      const map = this.rainShelterMap;
      if (map) {
        const seen = new Set();
        for (const c of event.changes) {
          const cx = Math.floor(c.x / 16); const cz = Math.floor(c.z / 16);
          const k = cx + ',' + cz;
          if (seen.has(k)) continue;
          seen.add(k);
          map.invalidateColumn(cx, cz);
        }
        // ⚠️ **光插队首不够**：高度图重扫了，但雨丝的**逐滴属性**要等
        // 10Hz 分批轮转（~1 s）才跟上 ⇒ 新盖的屋顶下那期间照旧下雨（实测 7~11 滴）。
        // ⇒ 同步重扫这几列 + 立即重解全部滴，兼得「当帧跟随」。
        map.tick(seen.size);
        if (this.stormRain) {
          uploadShelterTexture(map.data);
          this.stormRain.refreshShelterNow();
        }
      }
    });
  },
};
