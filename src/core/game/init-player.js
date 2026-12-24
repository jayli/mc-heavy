// src/core/game/init-player.js — start() 的 E/F1/F2 段（逐字拆自 core/game.js）。
// 段间传值走参数 + 返回值（spec §4.2）；帧循环仍内联在 start() 里。

import * as THREE from 'three';
import { warmBossAnchors } from '../../entities/bosses/boss-map.js';
import { WEAPON_HITTABLE_TYPES } from '../../entities/entity-types.js';
import { findSpawnY } from '../../gen/terrain.js';
import { CastleHeal } from '../../player/castle-heal.js';
import { Player } from '../../player/player.js';
import { WEAPON_IDS } from '../../player/weapons/weapon-catalog.js';
import { ambientParticleCount } from '../../render/ambient-fx-config.js';
import { AudioManager } from '../../render/audio-manager.js';
import { CarbineFx } from '../../render/carbine-fx.js';
import { CarbineView } from '../../render/carbine-view.js';
import { FireflyFxRenderer } from '../../render/firefly-fx.js';
import { GunMuzzleFx } from '../../render/gun-muzzle-fx.js';
import { LeafFxRenderer } from '../../render/leaf-fx.js';
import { MaceView } from '../../render/mace-view.js';
import { PickaxeView } from '../../render/pickaxe-view.js';
import { RainEffect } from '../../render/rain.js';
import { TracerRenderer } from '../../render/tracer-renderer.js';
import { ViewArm, loadPlayerSkinTexture } from '../../render/view-arm.js';
import { ViewWeapon } from '../../render/view-weapon.js';
import { WeaponModelLoader } from '../../render/weapon-model-loader.js';
import { warmupGameRenderPipelines } from '../../render/warmup.js';
import { WeatherState } from '../../render/weather.js';
import { BossHintHUD } from '../../ui/boss-hint.js';
import { ChargeRing } from '../../ui/charge-ring.js';
import { CoordsHUD } from '../../ui/coords-hud.js';
import { Crosshair } from '../../ui/crosshair.js';
import { DamageFlash } from '../../ui/damage-flash.js';
import { DamageNumbers } from '../../ui/damage-numbers.js';
import { EnemyArrows } from '../../ui/enemy-arrows.js';
import { EnemyCountsHUD } from '../../ui/enemy-counts.js';
import { HealGlow } from '../../ui/heal-glow.js';
import { HealthHUD } from '../../ui/health-hud.js';
import { createHotbar } from '../../ui/hotbar.js';
import { loadIconManifest } from '../../ui/icons.js';
import { InventoryPanel } from '../../ui/inventory.js';
import { Minimap } from '../../ui/minimap.js';
import { PadControls } from '../../ui/pad-controls.js';
import { SettingsPanel } from '../../ui/settings-panel.js';
import { loadStoredSettings, resolveSettings } from '../../ui/settings.js';
import { WaterReflectDock } from '../../ui/water-reflect-dock.js';
import { DEBUG_FLAGS } from '../debug-config.js';
import { PerfHUD } from '../perf-hud.js';

export const initPlayerMethods = {
  async _initPlayerStart(resumedPos) {
    let startX = resumedPos ? resumedPos[0] : this.spawnX;
    let startY = resumedPos ? resumedPos[1] : 0;   // City 分支的 y 要等 findSpawnY 才算得出
    let startZ = resumedPos ? resumedPos[2] : this.spawnZ;
    {
      // edits 预热必须覆盖 **City ∪ 恢复位置** 两个区域：`getEditsSync` 是同步的，GEN 前没
      // preload 就等于「该 column 无修改」→ 玩家改动静默丢失。顺带修掉一个既有缺口
      // （在远离 City 处编辑后重启、再走回去，改动会丢）。Set 去重（两区域常重叠）。
      const R = this.viewDistance;
      const keys = new Set();
      const addArea = (wx, wz) => {
        const pcx = Math.floor(wx / 16), pcz = Math.floor(wz / 16);
        for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) keys.add(`${pcx + dx},${pcz + dz}`);
      };
      addArea(this.spawnX, this.spawnZ);
      if (resumedPos) addArea(startX, startZ);
      await this.persistence.preloadEdits([...keys]);
    }
    this.scheduler.update(this.spawnX, this.spawnZ);
    await this._waitForColumn(Math.floor(this.spawnX / 16), Math.floor(this.spawnZ / 16));
    // 首次阴影渲染：autoUpdate=false 下 map 是空的，不置 needsUpdate 则第一帧无影
    // （后续刷新由 shadowScheduler 按需放行）。
    this.sunLight.shadow.needsUpdate = true;
    this.spawnY = findSpawnY(this.world, this.spawnX, this.spawnZ);
    if (!resumedPos) startY = this.spawnY;
    // 恢复位置的 column 可能不在 City 加载半径内 → 单独等它。
    // ⚠️ `driveX/driveZ` 必须传（v1.92 已踩过的坑：不推调度中心则目标永远进不了加载半径
    // → 超时）。⚠️ 超时**不得让启动整体失败** —— 回落 City 出生点比弹错误遮罩好。
    const rcx = Math.floor(startX / 16), rcz = Math.floor(startZ / 16);
    if (!this.world.hasColumn(rcx, rcz)) {
      this.scheduler.update(startX, startZ);
      try {
        await this._waitForColumnOrTimeout(rcx, rcz, 10000, startX, startZ);
      } catch (err) {
        console.warn('[game] 恢复位置加载失败，回落 City 出生点：', err);
        startX = this.spawnX; startY = this.spawnY; startZ = this.spawnZ;
      }
    }
    // M4：武器渲染/音频运行时（只在主线程；不进 Worker/体素 meshing 管线）。
    // 模型加载失败只记录 console，不中止 worldReady——玩家保持徒手可玩。
    this.weaponModelLoader = new WeaponModelLoader();
    // v1.63：背景音乐开关来自生效设置。
    // ⚠️ 旧实现因为 `this.settings` 在 start() 尾部才赋值，这里只能再解析一次；现在已改为
    // **构造期解析**（见构造器注释，v2.1 修启动即傍晚/夜晚水面不准时一并收口）→ 直接读。
    this.audioManager = new AudioManager(this.camera, {
      bgmEnabled: this.settings.bgm,
    });
    this.audioManager.preload().catch((err) => console.warn('[audio] preload failed:', err));
    this.viewWeapon = new ViewWeapon({ camera: this.camera, modelLoader: this.weaponModelLoader });
    // 第一人称手臂（徒手可见 + 挖/放挥动）：与 viewWeapon 互斥，同一时刻只显其一。
    // 挂 camera 下 = 只增 1 个 draw call（一个 Mesh）。徒手是默认武器（controller 初值 arm），
    // 故这里就置为可见（对齐 mc-lite：进入游戏即能看到手臂）。
    this.viewArm = new ViewArm({ camera: this.camera });
    this.viewArm.setWeapon(WEAPON_IDS.ARM);
    // 镐子视图模型（2026-12-09）：与 viewArm / viewWeapon / carbineView 四者互斥。
    // 挂 camera 下 = 只增 1 个 draw call（一个 Mesh）。
    this.pickaxeView = new PickaxeView({ camera: this.camera });
    this.pickaxeView.setWeapon(WEAPON_IDS.ARM);
    // ⚠️ **异步加载不阻断启动**（与手臂皮肤同口径）—— 但 `load()` 之前 `pickaxeView.mesh`
    // 已建（空几何）⇒ 切到镐子档能看到一个不可见的空网格而不是报错。
    // ⚠️ promise 存到字段：`warmupGameRenderPipelines()` 要 await 它（同一位图加载在飞，
    // 重调会重复 fetch + 重建几何），让几何/贴图在管线编译前就位。
    this._pickaxeLoadPromise = this.pickaxeView.load()
      .catch((err) => console.warn('[game] 镐子贴图加载失败，镐子档无视图模型：', err));
    // 战锤视图模型（2026-12-22）：与 viewArm / viewWeapon / pickaxeView / carbineView 五者互斥。
    // 挂 camera 下 = 只增 1 个 draw call（一个 Mesh）。异步加载不阻断启动（同镐子）。
    this.maceView = new MaceView({ camera: this.camera });
    this.maceView.setWeapon(WEAPON_IDS.ARM);
    this._maceLoadPromise = this.maceView.load()
      .catch((err) => console.warn('[game] 战锤贴图加载失败，战锤档无视图模型：', err));
    /**
     * v3.46：手臂皮肤（离线烘焙产物，照 OpusCraft `steveSkin()` 的配色与分段）。
     * ⚠️ **异步加载不阻断启动**：失败时手臂退回中性肤色（构造器里的兜底），
     * 与丧尸皮肤同口径 —— 不因为一张贴图 404 而整页起不来。
     * ⚠️ promise 存到字段：`warmupGameRenderPipelines()` 要 await 它，让 `setTexture()`
     * 在 `compileAsync` 之前生效（材质换 map 会改版本 ⇒ 预热编译的必须是新材质的管线）。
     */
    this._playerSkinPromise = loadPlayerSkinTexture()
      .then((tex) => this.viewArm?.setTexture(tex))
      .catch((err) => console.warn('[game] 手臂皮肤加载失败，退回中性肤色：', err));
    this.tracerRenderer = new TracerRenderer({ scene: this.scene });
    /**
     * v3.30 KV-9 卡宾枪：独立的视图模型 + 五个特效池。
     *
     * ⚠️ **为何不复用 `ViewWeapon` / `TracerRenderer`**：
     *   · 视图模型：KV-9 是**程序化几何**（上游 buildGun 的盒/柱批次）且需要
     *     独立移动弹匣与左臂（换弹动作的本体）—— GLB 路s径的单一 clone 做不到；
     *   · 曳光：上游是「沿线推进的亮条」（有头有尾、320 格/秒），而既有池是
     *     「整条瞬现后淡出的圆柱」—— 共用会让其中一方静默退化。
     * 两者都是**短寿命视觉对象**，不新增地形渲染通道 / 不污染体素管线（同既有特效池）。
     *
     * ⚠️ `groundAt` 由装配层给（渲染层不查体素，与 flame-sigil / spike-fx 同口径）。
     */
    this.carbineView = new CarbineView({ camera: this.camera });
    this.carbineFx = new CarbineFx({
      scene: this.scene,
      groundAt: (x, z, fromY) => this._carbineGroundAt(x, z, fromY),
      blockNameOf: (id) => this.registry.nameOf(id),
      // 弹壳落地音：逐次减半（上游 `0.2/n` 同口径），最多三声
      onCasingBounce: (pos, bounce) => {
        void pos;
        this.audioManager?.play('carbine_casing', 0.35 / bounce);
      },
    });
    return { startX, startY, startZ };
  },

  _initPlayerAndWeapons(blockColorResolver, startX, startY, startZ) {
    this.gunMuzzleFx = new GunMuzzleFx({ scene: this.scene, camera: this.camera });
    // 玩家出生（第一人称，眼高由 Player 管）
    this.player = new Player({
      world: this.world, camera: this.camera, scheduler: this.scheduler,
      registry: this.registry, canvas: this.renderer.domElement,
      editor: this.editor,
      weaponRuntime: {
        viewWeapon: this.viewWeapon,
        viewArm: this.viewArm,
        pickaxeView: this.pickaxeView,
        maceView: this.maceView,
        tracerRenderer: this.tracerRenderer,
        audioManager: this.audioManager,
        blockHitFx: this.blockHitFx,
        /**
         * v3.46：徒手挖块碎片。**同一个池实例**（不开第二个池，红线 1），
         * 只是把「挖块」那个入口与取色器单独喂给 player（它拿不到武器效果事件）。
         * ⚠️ resolver 为 null（atlas 取色失败）时仍装配：渲染层会退回中性灰，
         * 不阻断「挖块有碎片」这个反馈（与枪击碎块同口径）。
         */
        blockDigFx: {
          spawnDigBurst: (pos, color, nowMs) => this.blockHitFx.spawnDigBurst(pos, color, nowMs),
          colorResolver: blockColorResolver,
        },
        // 2026-12-11：徒手四连挥的裂痕叠加（两档，Game 装配、Player 推进）
        blockCrackFx: {
          show: (cell, stage) => this.blockCrackOverlay?.show(cell, stage),
          clear: () => this.blockCrackOverlay?.clear(),
        },
        // v3.30 KV-9：视图模型与特效池（同上，player/ 不 import render/）
        carbineView: this.carbineView,
        carbineFx: this.carbineFx,
        // v3.74 手枪/加特林枪口特效（同上，player/ 不 import render/）
        gunMuzzleFx: this.gunMuzzleFx,
        // hitstop / 震动的唯一入口在 Game（帧循环消费）—— 注入而非反向依赖 core/
        onHitstop: (s) => this.hitstop(s),
        onShake: (a) => this.shake(a),
        // v3.20：Storm Lance 渲染器（上面刚装配）—— 玩家松手施放时由它出视觉
        stormLanceRenderer: this.stormLance,
        // 2026-12-23：战锤飞冰渲染器（同上）
        frostDartRenderer: this.frostDart,
        // v3.21：Cinder Fall 的岩石生成（装配层职责，player/ 不持有 EntityManager）
        onCinderLaunch: (launch) => this.launchCinder(launch),
      },
      // M3.1 模态守卫（§4.5.4）：面板打开时 Player 的 keydown 全部拦截。
      // 谓词注入而非传 Game 本身，保持 player/ 不反向依赖 core/（依赖方向 §3）
      isModal: () => this.uiModal,
      // M6：X 键生成丧尸（调试键，对齐 mc-lite）。注入回调而非传 Game（依赖方向 §3，与 isModal 同手法）
      onSpawnZombie: () => this.spawnZombieNearPlayer(),
      // 士兵 Epic：C 键召唤士兵 + 玩家开火时通知士兵班组（听枪声搜索）
      onSpawnSoldier: () => this.spawnSoldierNearPlayer(),
      // 生成入口 Epic（2026-11-30）：V 键生成苦力怕（同手法注入回调）
      onSpawnCreeper: () => this.spawnCreeperNearPlayer(),
      onPlayerShot: (pos) => this.soldiers?.hearShot(pos, performance.now()),
      // v2.43：B 键召唤玩家所在地图的 Boss。注入回调而非传 Game（依赖方向 §3，同手法）
      onSummonBoss: () => this.summonBoss(),
      // M7：巢穴服务注入。同样注入而非传 Game —— `src/entities/**` 是同构层，
      // Player 不得反向依赖它（依赖方向 §3，与 isModal / onSpawnZombie 同手法）
      nests: this.nests,
      // M8：炮塔服务注入（同手法）。`CREATIVE_SPECIALS` 已含 `turret_alias_block`，
      // 背包选中它右键时 `placeBlock()` 会分流到 `_placeSpecial()` 的这个分支。
      turrets: this.turrets,
      // 矿车服务注入（同手法）。`CREATIVE_SPECIALS` 已含 `mine_cart`，背包选中它右键时
      // `placeBlock()` 会分流到 `_placeSpecial()` 的矿车分支（origin = prevPos，单格实体）。
      minecarts: this.minecarts,
      // 摸小动物（2026-12-03）：服务注入供射线用，回调供执行用（同 minecarts / onIgniteTnt 手法）。
      passives: this.passives,
      onTouchPassive: (id) => this.touchPassive(id),
      // 徒手击打（2026-12-09）：同手法 —— 射线用注入的 EntityManager，执行回调交给装配层
      // （伤害/击退距离/方向的权威都在 `punchEntity` + `ARM_PUNCH`）。
      entities: this.entities,
      onPunchEntity: (id) => this.punchEntity(id, this.player.currentTouchTypes()),
      // M8：TNT 引爆路由。**透传返回值** —— player 的 `igniteTnt()` 据此告诉调用方是否
      // 真的引爆了（false = 去重命中）。左键挖块与枪击命中两条路径都经此函数落到
      // `explodeTnt()`（去重集合的单一权威在本类，见其注释）。
      onIgniteTnt: (x, y, z) => this.explodeTnt(x, y, z),
      // 核弹点燃路由（2026-12-22）：徒手单击 / 枪击命中 / 被爆炸波及三条路径都落到
      // `Game.igniteNuke()`（引信去重的单一权威在 `NukeSystem.ignite`）。
      // 与 `onIgniteTnt` 同手法 —— Player 不反向依赖 core/。
      onIgniteNuke: (x, y, z) => this.igniteNuke(x, y, z),
      // 烟花方块开关切换路由（2026-12-06）：徒手单击命中 firework_block 时调
      // （2026-12-10 起，原 ctrl+左键）。
      // 与 `onIgniteTnt` 同手法 —— Player 不反向依赖 core/。
      onToggleFirework: (x, y, z) => this.fireworks?.toggle(x, y, z) ?? null,
      // 开关方块切换路由（2026-12-16）：徒手单击命中 power_switch / power_switch_on 时调。
      // 换方块名（off↔on）由 PowerSystem.toggleSwitch 完成。
      onTogglePowerSwitch: (x, y, z) => this.power?.toggleSwitch(x, y, z) ?? null,
      // v3.38：跑动脚步声的「雨天湿地」判据（用户 2026-11-24）。
      // 注入而非让 `player/` import `render/`（依赖方向 §3，与 isModal 同手法）。
      isRainWetGround: () => this._isOnRainWetGround(),
    });
    this.player.spawn(startX, startY, startZ);
    // v2.62：把焰魔服务注入玩家物理（用户缺陷⑦「不动如山」）—— 玩家撞上焰魔身体盒
    // 就像撞上实心方块。注入而非让 `player/` import `entities/`（依赖方向 §3，与
    // `physics.minecarts` / `nests` / `turrets` 完全同一手法）。`this.ignises` 在 :665 已建好。
    this.player.physics.ignises = this.ignises;
    // 守卫同理（本次新增）：玩家撞上守卫身体盒就像撞上实心方块。
    // `_ejectFromBoss` 对两套 service 各探一次最近出口（双 Boss 同时在场时两套盒都生效）。
    this.player.physics.guardians = this.guardians;
    // 解卡（出生路径）：恢复的位置可能被埋（玩家上次停在结构/地形边缘，或存档里的 y
    // 与当前生成结果有出入）。常态下这里是一次 `collidesAt` 的 no-op。
    this._resolvePlayerStuck();
    // 位置落盘的节流基线：设成实际出生位置，**不写盘**（启动时读的就是存档里的值，
    // 写回去是冗余事务；玩家移动 ≥1 格后由帧循环的 `_maybeSavePlayerPos` 接管）。
    this._lastSavedPos = { x: startX, y: startY, z: startZ };
    this._lastSavedPosAt = performance.now();
    this.scene.add(this.player.highlight);

    /**
     * v3.26：环境特效——**森林落叶**（FOREST）与**草地萤火虫**（PLAINS）。
     *
     * 两个独立 GPU 实例池，各 1 draw call；非目标 biome 时 `visible=false` 且零成本
     * （不查体素、不推进粒子）⇒ 沙漠出生点的 bench 冻结基线不受影响。
     *
     * ⚠️ **落叶的颜色复用上面那个 `blockColorResolver`**（红线 1）：不再调一次
     * `createAtlasColorResolver`（那会把 2048² 的 atlas 再读一遍像素 = 第二份缓存）。
     * resolver 为 null（取色失败）时**跳过落叶装配**（同 `flameSigil` 口径）——
     * 不拿兼底灰建一个「颜色错了但看得见」的池。萤火虫不依赖取色（常量色）⇒ 恒装配。
     *
     * ⚠️ **装配位置必须在 `player.spawn` 之后**（本轮实测踩到）：plan 原写「`blockHitFx`
     * 之后」，但那里 `this.player` 还是 null（它在更下面才构造）⇒ 读 `physics.pos` 抛
     * `Cannot read properties of null` ⇒ **整页启动失败**（实测：about-tab / audio-fx / bgm 全红）。
     * `blockColorResolver` 是同一函数作用域的局部变量，移到这里仍可读。
     *
     * ⚠️ **昼夜亮度直接传体素那两个 uniform 实例**（不是新建）：白天逐位乘 1（零回归）、
     * 夜里自动跟着体素变暗，且日夜插值无需 CPU 每帧写任何东西。
     */
    const voxelDayNight = this.renderWorld?.materials?.dayNight || {};
    this.leafFx = blockColorResolver
      ? new LeafFxRenderer({
        scene: this.scene,
        world: this.world,
        registry: this.registry,
        seed: this.seed,
        colorResolver: blockColorResolver,
        playerPos: this.player.physics.pos,
        capacity: ambientParticleCount(this.settings.pixelRatio, 'leaf'),
        skyDim: voxelDayNight.uSkyDim,
        shadowStrength: voxelDayNight.uShadowStrength,
      })
      : null;
    this.fireflyFx = new FireflyFxRenderer({
      scene: this.scene,
      world: this.world,
      seed: this.seed,
      playerPos: this.player.physics.pos,
      capacity: ambientParticleCount(this.settings.pixelRatio, 'firefly'),
    });
    this.setAmbientFxEnabled(this.settings.ambientFx);

    // M6：把实体查询注入**同一个** M4 controller（M6 规格 §2）。只注入两个函数 ——
    // ① `EntityManager.raycast()`：实体命中唯一入口（红线 6 禁止 Raycaster，地形仍走 DDA）；
    // ② `ZombieService.damage()`：立即改权威 state + 置 flashedUntil。
    // controller 不持有任何实体集合、不 import entities/render（依赖方向 §3）。
    // 必须在 Player 构造之后调 —— weaponController 由 Player 构造期创建。
    this.player.weaponController.setEntityQuery({
      raycast: (origin, dir, maxDist, predicate) =>
        this.entities.raycast(origin, dir, maxDist, predicate),
      // v2.41：伤害改为按实体类型分发（不再硬编码丧尸）；predicate 读共享集合
      damage: (id, amount, nowMs) => this.damageEntity(id, amount, nowMs),
      isHittable: (entity) => WEAPON_HITTABLE_TYPES.includes(entity.type),
      // v2.65 近战剑：击退（方向由 Game 用玩家位置算，controller 只传 id 与距离）
      knockback: (id, dist) => this.knockbackEntity(id, dist),
      // v3.20 Storm Lance：五射线扫描 + 逐个扣血。controller 不持有 world/entities（依赖方向 §3）。
      sweepLance: (aim, cfg) => this._stormLanceSweep(aim, cfg),
      // 2026-12-23 战锤飞冰：直线扫描（唯一 DDA + 实体 raycastAll）+ 最近单个实体扣血。
      sweepFrostDart: (aim, cfg) => this._frostDartSweep(aim, cfg),
      /**
       * v3.30 KV-9：「上一发是否击杀」—— hitstop / 震动要区分击杀与未死。
       *
       * ⚠️ **读上一次 damage 的返回值而不是重新查实体**：击杀后实体已 despawn，
       * `entities.get(id)` 返回 null ⇒ 拿它判会恒得「未死」（静默失效）。
       * 故在 `damageEntity` 里记下最后一次的 dead，本回调只读它。
       */
      wasKilled: () => this._lastDamageKilled === true,
    });
  },

  async _initWeatherAndHud() {
    this.weather = new WeatherState();
    if (this._startWeather) this.weather.force(this._startWeather);
    this.rain = new RainEffect(this.scene, {
      world: this.world,
      playerPos: this.player.physics.pos,
      particleCount: this.rainParticleCount(this.settings.pixelRatio),
    });
    this.rain.setIntensity(this.weather.intensity);

    this._hud = new PerfHUD(this.perf, this._hudRoot,
      DEBUG_FLAGS.worldStats ? () => this.worldStats() : null);
    // M3-4 HUD：坐标+biome、快捷栏（atlas tile CSS 裁剪）、设置面板
    this._coordsHud = new CoordsHUD(this._hudRoot, this);
    // 生命系统显示层（用户 2026-11-05）：
    // ① 玩家血心 —— 10 颗心紧挨性能看板右侧。血量权威在 `player.health`（当前阶段恒满，
    //    掉血逻辑用户后续添加）；血量 → 心形的换算权威在 `player/health.js` 的 `heartsFor()`。
    this._healthHud = new HealthHUD(this._hudRoot, this.player);
    // 敌人计数行（用户 2026-11-24）：血心**右侧**一行五项存活数
    //（丧尸 / 士兵 / 飞龙 / 守卫 / 焰魔）。简写标签、0 也常显、不换行、空间不够压缩成省略号。
    // ⚠️ 必须在 `this.soldiers` 等 service 装配之后构造，但它自己有 `?.` 兜底
    // （装配顺序错时读 0，不抛错）。
    this._enemyCounts = new EnemyCountsHUD(this._hudRoot, this);
    // 受伤红闪（用户 2026-11-21）：屏幕四周 40px 红色渐变，0.35s 淡出。
    // 挂 `#hud-root` 下 ⇒ Tier 4 像素用例隐藏 HUD 时一并被隐藏（与血心同口径）。
    // 触发点在 `_damagePlayer()` —— 伤害的唯一入口，未来任何新伤害源自动覆盖。
    this._damageFlash = new DamageFlash(this._hudRoot);
    // 回城回血（用户 2026-11-28）：屏幕四周 40px 淡绿呼吸边（与红闪同宽、同层，
    // 靠插入顺序压在红闪之上）。
    // ⚠️ **必须在 `_damageFlash` 之后构造**：两者 z-index 都是 56，后插入者在 DOM 序更后
    // ⇒ 同时在显示时绿边在上。挨打的同时在城堡里回血是真实情形（焰魔能追进城），
    // 此时「正在回血」这个持续状态比「刚挨了一刀」的瞬时闪更该被看见。
    this._healGlow = new HealGlow(this._hudRoot);
    // 回血推进器（用户 2026-11-28 裁定：每 100ms 回 1 格 = 半颗心）。
    // 纯推进器：本类只在帧循环里喂位置与 nowMs、把返回值写回 `player.health`
    // （唯一权威仍是 `player.health`，红线 1 —— 推进器不持有血量副本）。
    this._castleHeal = new CastleHeal();
    // ② 丧尸/Boss 受击浮动数字 —— DOM 覆盖层（零 draw call），显示「掉血后还剩的血量」。
    //    投影函数在这里注入（本模块 three-free，`src/ui/` 既有口径）。
    //    ⚠️ **必须先判「相机背后」再投影**：`Vector3.project()` 对背后的点会除以负 w，
    //    得到镜像到屏幕内的假坐标（形态：数字出现在身后实体的镜像位置）。
    //    three 相机看 −Z ⇒ 相机空间 z ≥ 0 即在背后。复用同一个 scratch Vector3（零分配）。
    const projVec = new THREE.Vector3();
    this._damageNumbers = new DamageNumbers(this._hudRoot, (worldPos) => {
      const cam = this.camera;
      projVec.set(worldPos[0], worldPos[1], worldPos[2]).applyMatrix4(cam.matrixWorldInverse);
      if (projVec.z >= -0.05) return null;
      projVec.set(worldPos[0], worldPos[1], worldPos[2]).project(cam);
      return [
        (projVec.x * 0.5 + 0.5) * window.innerWidth,
        (-projVec.y * 0.5 + 0.5) * window.innerHeight,
      ];
    });
    // ③ 屏外敌人方位箭头（用户 2026-11-26）—— 五类各一个彩色小三角贴在屏幕边框，
    //    指向该类**屏外最近**那只，旁边标屏外总数与距离。地图很大时用来找敌人。
    //    相机空间函数在这里注入（本模块 three-free，`src/ui/` 既有口径）。
    //    ⚠️⚠️ **这个函数只用于判可见性，不算方位**（v3.43）：它含玩家 pitch，
    //    而方位必须与相机朝向解耦 —— 否则玩家一抬头，身后丧尸的箭头就跑到屏幕上边
    //    （v3.42 的缺陷，用户实玩报障）。方位走 `arrowDirection(delta, player.yaw)`。
    //    ⚠️ **每次返回新数组**：目标选择要同时持有多个候选的坐标，复用数组会互相覆盖。
    const arrowVec = new THREE.Vector3();
    this._enemyArrows = new EnemyArrows(this._hudRoot, this, (worldPos) => {
      arrowVec.set(worldPos[0], worldPos[1], worldPos[2]).applyMatrix4(this.camera.matrixWorldInverse);
      return [arrowVec.x, arrowVec.y, arrowVec.z];
    });
    // 左下角迷你区域地图（v2.8）：玩家恒在中心，底图随位置滚动。
    // 区域判据在 `ui/minimap-regions.js`（纯函数，复用 gen 的既有权威）；本层只管画布与节流。
    // 启动时显式 `redraw()` 一次：`update()` 的时间节流初值是 `-Infinity`，本可以第一帧就画，
    // 但那样「开局地图是否可见」就寄望于一个远处的初值 —— 显式画一次更稳，也方便将来改节流初值。
    this._minimap = new Minimap(this._hudRoot, this);
    // 城市布局此刻已就绪（上面 `structureIndex.waitForRegion(0,0)` 已 await）→ 首帧就能画出城市。
    this._minimap.redraw();
    // 水面倒影常驻调参坞（v3.17，右下角）—— 七个滑块实时生效。
    // 不进设置面板：面板是全屏黑遮罩，开着它根本看不见水面 ⇒ 无法边看边调。
    this._reflectDock = new WaterReflectDock(this._hudRoot, this);
    // v3.16：「这里可以召唤 Boss」常驻提示（用户 2026-11-18）。
    // 判据转调按 B 的同一份权威（`bossMapAt` + `nextSummonableBoss`）⇒ 提示与召唤结果
    // 结构上不会分裂；本层只负责把它接进帧循环。
    //
    // ⚠️ **必须先 `warmBossAnchors(seed)`**：主线程的锚点 memo 与 Worker 的是两份，
    // 未预热时首次远点 `bossMapAt` 实测 **111ms**（computeArenaAnchor 的候选扫描）。
    // 按 B 时那一下没人计较，但提示要每 250ms 跑一次 ⇒ 把这笔一次性成本付在启动期
    //（此处已在等列加载之后，实测共 ~150ms）。预热后最坏 0.13ms / 中位 0.004ms。
    warmBossAnchors(this.seed);
    this._bossHint = new BossHintHUD(this._hudRoot, this);
    // 显式算一次（同迷你地图的 redraw 口径）：不寄望于「首帧恰好跑到节流分支」。
    // 恢复存档时玩家可能直接落在高台地带/围场里 ⇒ 开局就该看得到提示。
    this._bossHint.update(performance.now());
    // 准心配色自适应（v1.64）：按准心背后画面亮度在白色/黑色间切 —— 固定白在雪地/白墙上消失。
    // 挂在 `_hudRoot` 下（与其他 HUD 同层），但**独立于 HUD 的显示/隐藏**：它是准心不是 HUD。
    this.crosshair = new Crosshair(document.body, this);
    // v3.20：Storm Lance 蓄力环。⚠️ **挂 document.body，不是 #crosshair** ——
    // `tests/crosshair.spec.mjs` 钉死准心只有两笔 2px 笔画，往里加子节点会让它红。
    this._chargeRing = new ChargeRing(document.body);
    // v1.26：图标走预生成的 CSS 串（`npm run icons` → assets/icons.json）。
    // 两套尺寸档：hotbar=40px / inventory=32px —— 按显示尺寸烘焙，运行时零缩放。
    // 取代此前的 atlasTiles/atlasSize/tileOfName/atlasUrl 四个参数 + 运行时裁剪数学。
    const iconManifest = await loadIconManifest();
    // M3.1：快捷栏是背包前 HOTBAR_SIZE 格的视图（§4.5.4，v2.96 起 9 格），内容/高亮都读 inventory，
    // 不再有第二份物品状态
    this._hotbar = createHotbar(this._hudRoot, {
      inventory: this.player.inventory,
      icons: iconManifest.hotbar,
    });
    // M3.1：背包面板（Z toggle / Escape 关闭 / 点击槽位选中；模态栈 owner 'inventory'）
    this.inventoryPanel = new InventoryPanel(this._hudRoot, this, {
      icons: iconManifest.inventory,
    });
    // 生效设置：main.js 已 resolve（存储+URL）传入；缺省自行合并（fixture 页直建 Game 时）
    // ⚠️ 构造期已解析过（见构造器），此处保留幂等赋值作兵二。
    this.settings = this.settings || resolveSettings(loadStoredSettings(), new URLSearchParams(location.search));
    this.settingsPanel = new SettingsPanel(this._hudRoot, this, this.settings);
    // Pad 触屏操控层（2026-12-04 用户：「开启后就显示 iPad 里的这些操控按钮，关闭就不显示」）。
    // 默认关 ⇒ 桌面玩家与既有 Tier 4 像素基线零回归（与 stormLighting 同一理由）。
    // 挂 `_hudRoot` 下 ⇒ 像素用例隐藏 HUD 时一并被隐藏。
    this.padControls = new PadControls(this._hudRoot, this);
    // 启动应用视觉风格（设置持久化：null=日夜循环，M2-6）
    // ⚠️ 风格已在 `new DayNight({visualStyle})` 构造首帧生效（用户 2026-10-31）；此处只在
    // **面板/持久化的值在 start() 期间被改过**时补一次 —— 未变时不重复 apply（避免无谓的一次全量写入）。
    if (this.settings.visualStyle && this.dayNight._styleOverride !== this.settings.visualStyle) {
      this.setVisualStyle(this.settings.visualStyle);
    }
    // 启动应用枪械破坏开关（M4：默认 false 已是 weaponController 初值，仅 true 时需调）
    if (this.settings.gunBlockDamage) this.setGunBlockDamage(true);
    // 启动应用 TNT 破坏开关（M8：默认 false 已是 `canTntDestroyBlocks` 初值，仅 true 时需调）
    if (this.settings.tntDamage) this.setTntBlockDamage(true);
    // 启动应用 Pad 触屏操控层（2026-12-04：默认 false 已是构造期初值，仅 true 时需调）
    if (this.settings.padControls) this.setPadControlsEnabled(true);
    // 启动应用阴影开关（DR-7；默认开，仅关时需调）。**必须在 sunLight 与 dayNight 都就绪后**
    // —— `setShadowsEnabled` 同时写三处：renderWorld 材质的 uShadowStrength、sunLight.castShadow、
    // dayNight.shadowEnabled；本行已是 start() 尾部（三者早已创建）。
    // ⚠️ 此处默认开（不无条件调用）：`setShadowsEnabled(true)` 会置 `needsUpdate = true`，
    // 而「默认开」路径的重渲早已由 start() 中段的首次 needsUpdate 覆盖。
    if (!this._shadowsOption) this.setShadowsEnabled(false);
    // 水面倒影开关（v3.17）：`?reflect=0` 时关掉。无条件走一道——把坞的按钮文案与
    // uniform 同步到真实生效值（只写字段不写 uniform 会留下「坞显示已开而实际没倒影」）。
    this.setReflectEnabled(this._reflectOption);
    this._reflectDock?._syncToggle();
    // 启动应用雾色模式（默认**开**，用户 2026-10-25 裁定）。
    // ⚠️ 必须在 sky 就绪之后（此处已是 start() 尾部）；`?skybox=0` 时 sky 为 null → 静默保持关。
    // 两条都要显式走：材质初值 `uFogColorMix` 恒 0（= 关闭，`materials.js` 的 mix 左端），
    // 所以「关」也不是空操作 —— 落到这里才把 uniform 写成 0，与设置面板点击同一路径。
    this.setFogColorEnabled(this.settings.fogColor);
    // v3.30：应用持久化的雨天光影档（默认关 ⇒ 这里通常是 no-op）。
    // ⚠️ 必须在 renderWorld / ocean / player 都就绪之后（此处已是 start() 尾部）。
    this.setStormLighting(this.settings.stormLighting);
    // v3.107（2026-12-24）：启动期渲染预热 —— 在 `worldReady` 之前把空闲隐藏池 / 武器模型 /
    // 视图模型的 GPU 管线编好（否则首次核爆 / 切枪 / 造矿车炮塔时同步
    // createRenderPipeline 会卡一下，用户实玩报告）。
    // ⚠️ **必须在这里、必须在 `setAnimationLoop` 注册之前**（`start()` 里 `await
    // _initWeatherAndHud()` 之后才注册帧循环）：预热期间帧循环若在跑，rAF 会插进
    // compileAsync 的 await 点并恢复/渲染；更关键的是 loading 遮罩此时还在。
    await warmupGameRenderPipelines(this);
    this.worldReady = true;

    window.addEventListener('resize', () => this._onResize());
    this._onResize();
    // 存档 flush：页面隐藏/退出立即写盘（§4.8）。M5 起实体 snapshot 同步 flush。
    // ⚠️ 玩家位置也在这里补写一次，但它只是**补充** —— CLAUDE.md 已实测 unload 期的
    // IndexedDB 事务常被中止，主保障是帧循环的 5s 节流（`_maybeSavePlayerPos`）。
    window.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this._savePlayerPos();
        this.persistence.flushNow(this.world); this.persistence.flushEntities();
      }
    });
    window.addEventListener('beforeunload', () => {
      this._savePlayerPos();
      this.persistence.flushNow(this.world); this.persistence.flushEntities();
    });
  },
};
