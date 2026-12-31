// src/core/game.js — 主循环编排（§4.9）：input→physics→schedule→budget→render
// M1 范围：世界流式加载 + 地形渲染；玩家移动/交互 Task 9 接入。
import * as THREE from 'three';
import { WorldData } from '../voxel/world-data.js';
import { WorkerPool } from './worker-pool.js';
import { PerfMonitor } from './perf.js';
import { BudgetConfig } from './budget.js';
import { LoadWatchdog } from './load-watchdog.js';
import { resourceUrl } from './resource-url.js';
// 2026-12-22：地面水汪的表面凹凸 + 柔化（只改采样端，不动镜面高度）。
// v3.44：「普通」档的上游 AgX+punch 色调映射（注册到 renderer.library）。
// 已 GPU 实测：这条路径**不需要改帧循环**（详见该模块文件头）。
import { nightBlendOf } from '../render/daynight.js';
// v3.51：「光影微调」Tab 的复制文本格式（单一权威，与面板滑块表同一模块）。
import { formatTuningText } from '../render/light-tuning-config.js';
// 阴影贴图边长的权威常量（「光影微调」Tab 的 shadowMapSize 滑块与本处装配共用，红线 1）。
// v2.64：音量表 / 飞龙吼叫间隔 / 死亡爆散配色的唯一权威在各自 config（红线 1：不在装配层写字面量）。
import { BOB } from '../player/view-bob.js';
import { WEAPON_IDS, WEAPONS } from '../player/weapons/weapon-catalog.js';
// v3.30 KV-9 卡宾枪（上游 bj-shooting-game 移植）：程序化视图模型 + 五个特效池
import { CARBINE } from '../player/weapons/carbine.js';
// v3.30 雨天光影档：持续雨（雨丝/水花/雨声）—— 这一块仍是上游移植，用户裁定保留
// v3.31 湿表面：**从零重做**（按材质分类 + 有界天空反光），不参考上游。
// 上游湿地面（wet-ground / ground-reflect）与整条后处理链（storm-grade）已整体删除：
// 它们的前提（独立地面 mesh、地面就在镜面高度）在起伏体素世界里不成立，
// 是用户报告的岩壁亮带与高空云层光晕的根因（取证见 spec §2）。
// 核爆蘑菇云特效（2026-12-22）：闪光球 / 火球壳 / 地面冲击环 / 烟粒池（全部 TSL，零新增贴图）
// v3.26：环境特效（森林落叶 / 草地萤火虫）—— 两个独立 GPU 实例池，各 1 draw call。
// v3.22：持盾冲撞 / 举盾砸击的扩散火圈（取代原碎石圆环）
// 烟花方块（2026-12-06）：粒子池 + 发射系统 + 状态位判据。
// 核弹（2026-12-22）：引信 / 分帧破坏服务 + 常量与纯函数的唯一权威
import { isFireworkBlock, isFireworkOn, setFireworkOn } from '../voxel/firework-state.js';
import { stormLanceAxis, stormChargeProgress, cinderChargeProgress } from '../player/weapons/storm-lance.js';
// 2026-12-23：战锤蓄力大招「飞冰」
import { frostDartAxis } from '../player/weapons/frost-dart.js';
// v3.21：第三秒大招 Cinder Fall（飞行的燃烧岩石）
import { CINDER_TYPE } from '../entities/cinder/cinder-system.js';
// 批次二：被动生物（猪/牛/羊）+ 自然刷怪
import { IGNIS_TYPE } from '../entities/ignis/ignis-config.js';
// Pad 触屏操控层（2026-12-04）：左下方向键 / 右下跳 / 右上 Z X C V。
// （2026-12-10 起 Ctrl 键已删：ctrl+单击整体迁到徒手单击，修饰键不再存在。）
// ⚠️ **必须在 SettingsPanel 之前构造**：它要让位迷你地图与倒影调参坞，
// 而那两者已在前面建好；面板本身不依赖 Pad（只调 setPadControlsEnabled）。
import { getBiome } from '../gen/noise.js';
import { loadStoredSettings, resolveSettings } from '../ui/settings.js';
import { encodeProgress, decodeProgress } from '../save/progress-codec.js';

// 头部 helper 已归位到 game/*.js（单向 import：game.js → game/*.js，无环无 TDZ）。
import { randomSeed } from './game/bootstrap.js';
// randomSeed 原本由 game.js 导出：搬走后 re-export 保持公开导出面不变。
export { randomSeed } from './game/bootstrap.js';
import { debugMethods } from './game/debug.js';
import { togglesMethods } from './game/toggles.js';
import { nukeFxMethods } from './game/nuke-fx.js';
import { frameHudMethods } from './game/frame-hud.js';
import { nestsTurretsMethods } from './game/nests-turrets.js';
import { combatMethods } from './game/combat.js';
import { bossesMethods } from './game/bosses.js';
import { teleportMethods } from './game/teleport.js';
import { stormReflectMethods } from './game/storm-reflect.js';
import { initRenderMethods } from './game/init-render.js';
import { initWorldMethods } from './game/init-world.js';
import { initFxMethods } from './game/init-fx.js';
import { initPlayerMethods } from './game/init-player.js';

export class Game {
  /**
   * @param {Object} opts
   * @param {HTMLCanvasElement} opts.canvas
   * @param {*} opts.registry - BlockRegistry 实例
   * @param {number|null} [opts.seed] 显式 seed（?seed= 调试入口）；缺省 null → 无存档时随机生成（M3-4）
   * @param {number} [opts.viewDistance] 默认 8（测试可传 2 加速）
   * @param {HTMLElement} opts.hudRoot
   * @param {boolean} [opts.blurMipmap] blur 档位（§4.4.1）：atlas 开 mipmap 消远处莫尔纹
   * @param {'auto'|'high'|'low'} [opts.budgetProfile] 帧预算档位覆盖（M3-2；默认 auto）
   * @param {'rain'|'clear'|null} [opts.startWeather] 启动即强制天气（M3-3 调试/测试；null 自动周期）
   * @param {boolean} [opts.shadows] 太阳阴影总开关（DR-7，默认 true）。false = 启动即关
   *   （停阴影 pass + uShadowStrength=0）—— `?shadows=0` URL 入口（main.js）与测试隔离都走这里；
   *   运行时切换用 `setShadowsEnabled()`（本选项只在 start() 消费一次）。
   * @param {Object} [opts.settings] 生效设置（main.js resolveSettings 结果；缺省 start() 内自行合并）
   * @param {boolean} [opts.skybox] 天空盒开关（v1.58，默认 true）。false = 完全不加载、退回纯色天空
   *   （`?skybox=0` URL 入口）——既有 Tier 4 spec 用「±30 内等于 0x87ceeb」判纯色天空来数地形
   *   像素，照片天空会让那个判据失去意义，故它们 pin 该开关。
   * @param {boolean} [opts.reflect] 水面倒影开关（v3.17，默认 true）。false = 不跑反射 pass
   *   且混合强度恒 0（逐位回到无倒影的原式）—— `?reflect=0` URL 入口，Tier 4 单变量 A/B 用。
   * @param {boolean} [opts.ambient] 环境特效（落叶/萤火虫）的**代码级隔离开关**（v3.26，默认 true）。
   *   `?ambient=0` URL 入口，**不持久化**。与 `settings.ambientFx`（玩家意图，持久化）
   *   取 **AND**：既有 4 个 Tier 4 spec 的机位落在 FOREST/PLAINS，新池会引入持续动画
   *   而打破它们的「噪声底必须为 0」断言（spec §3.4 实测）⇒ 必须能不改存档就隔离。
   * @param {boolean} [opts.storm] 雨天光影档的**代码级隔离开关**（v3.30，默认 true）。`?storm=0` URL 入口。
   * @param {boolean} [opts.warm] 启动期渲染预热的**代码级隔离开关**（v3.107，默认 true）。
   *   `?warm=0` URL 入口（B 类构造选项，不落盘）：关掉则不做预热（对照/排查用）。
   * @param {import('./load-watchdog.js').LoadWatchdog} [opts.watchdog] 启动进展计时器（v2.99）。
   *   ⚠️ **全仓唯一实例**：`main.js` 建好后传进来，本类再传给 `Scheduler` → `StructureIndex`。
   *   缺省（fixture 页直建 Game）自建一个 —— 那些页面不启动 loading UI，自建只保证内部不必判空。
   */
  constructor({ canvas, registry, seed = null, viewDistance = 8, hudRoot, blurMipmap = false, budgetProfile = 'auto', chunkPace = 8, startWeather = null, shadows = true, skybox = true, reflect = true, ambient = true, storm = true, warm = true, settings = null, watchdog = null }) {
    this._settings = settings;
    /**
     * 启动进展计时器（v2.99）。**全仓唯一实例**，见 `core/load-watchdog.js` 的「单一权威」段。
     *
     * ⚠️ 两个实例会让 `main.js` 看到的 stalled 与等待循环用的那份脱钩 ——
     * 症状是「面板永不出现」或「等待循环放弃而 UI 还在转」，两者都不由任何断言覆盖。
     */
    this._watchdog = watchdog || new LoadWatchdog();
    /**
     * 零进展时的 UI 通知回调（单槽，由 `main.js` 赋值）。
     * ⚠️ **只通知，不中断等待** —— 出生点的 column 等待永不因零进展结束（见 `_waitForColumn`）。
     * @type {((verdict: 'stall'|'hard-cap') => void) | null}
     */
    this.onLoadStalled = null;
    /**
     * 生效设置：main.js 已 resolve（存储+URL）传入；缺省自行合并（fixture 页直建 Game 时）。
     *
     * ⚠️ **必须在构造期解析，不能等到 `start()` 尾部**（用户 2026-10-31 反馈「启动即傍晚/夜晚
     * 时水面颜色不对」的根因之一）：`DayNight` 在 `start()` 中段构造，而旧实现要到尾部才赋
     * `this.settings` → 构造时读不到持久化的 `visualStyle`。同款教训已记在 `bgmEnabled` 上
     * （AudioManager 构造在 settings 赋值之前，读 `this.settings.bgm` 会抛）。
     * 此处解析是**幂等**的（resolveSettings 是纯函数），start() 里的那行赋值保留作兵二。
     */
    this.settings = settings || resolveSettings(loadStoredSettings(), new URLSearchParams(location.search));
    this._shadowsOption = shadows;
    this._skyboxOption = skybox;
    this._reflectOption = reflect;
    // v3.26：环境特效的两个位——`_ambientOption` 是代码级隔离（?ambient=0，不持久化），
    // `_ambientWanted` 是玩家意图（面板，持久化到 settings.ambientFx）。生效值 = 两者 AND。
    this._ambientOption = ambient !== false;
    this._ambientWanted = true;
    // v3.30 雨天光影档：_stormOption 是代码级隔离（?storm=0，不持久化），
    // _stormWanted 是玩家意图（面板，持久化）。生效值 = 两者 AND（同 ambientFx）。
    this._stormOption = storm !== false;
    this._stormWanted = false;
    this._stormActive = false;
    /** 启动期渲染预热（v3.107）：`?warm=0` 关闭（代码级隔离，不落盘） */
    this._warmOption = warm !== false;
    /** 预热统计（`warmupGameRenderPipelines` 写入，诊断/测试读） */
    this._warmupStats = null;
    /** 预热进行中标志（测试用：世界就绪前为 true 一段） */
    this.warmupInProgress = false;
    this.registry = registry;
    this.seed = seed; // null → start() 中无存档时 randomSeed()（有存档恒读存档）
    this.viewDistance = viewDistance;
    /**
     * 模态栈（M3.1，§4.5.4）：设置面板与背包共用。原为可写布尔，单消费者时够用；
     * 两个面板后会互相踩（设置开着时开/关背包会误清门控）。
     * 栈内每项是 owner 标识（'settings' | 'inventory'）；`uiModal` getter = 栈非空。
     */
    this._modals = [];
    this.blurMipmap = blurMipmap;
    this.world = new WorldData(registry);
    this.perf = new PerfMonitor();
    /** 帧预算双档标定（M3-2）：Scheduler 上传/下发预算从这里读，主循环喂帧间隔 */
    this.budget = new BudgetConfig({ profile: budgetProfile });
    // 区块铺开节奏（观感旋钮，不是性能旋钮）：每帧最多发布 N 个 section。
    // ⚠️ 必须在这里写而不是等 `this.settings`（那是 start() 尾部才赋值的，见 bgm 的同款教训）。
    this.budget.meshUploadPerFrameLimit = chunkPace;
    // Worker 入口地址是站点根绝对路径时，仓库挂子路径部署会 404 → Worker 池全部起不来
    // （v1.87 实测：`/mc-heavy/` 下 8 个 worker 全部 ERR_FAILED）。走 resourceUrl 部署无关解析。
    this.pool = new WorkerPool({ workerUrl: resourceUrl('src/workers/world-worker.js') });
    this.renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
    // ACES 色调映射（v1.70）：高光柔和滚落、不再被 sRGB 传递函数削平成白块。
    // 实测整屏高光削顶（luma>=250）**0.44% → 0%**，对比跳度 p95−p5 **163 → 183**。
    // 曝光值（每风格不同）由 DayNight._apply 按风格/日夜写入（唯一收口点）。
    // ⚠️ v1.58 的 spec §7 曾以「用户否决」为由**不移植** ACES —— v1.70 用户重新拍板，
    // 那个否决**已作废**。本仓是 unlit 管线，故不需要 mc-lite 的每风格 CSS 色彩分级。
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    // far 覆盖加载半径对角线（滞回 +2 圈 × 16 × sqrt2 余量），与 setupFog 口径一致
    this.camera = new THREE.PerspectiveCamera(73, 1, 0.1, (viewDistance + 2) * 16 * 1.5);
    // M4：camera 必须加入 scene 图——three.js 中挂在 camera 下的子节点（视图武器模型）
    // 只有当 camera 本身在 scene 里才会被渲染。对齐 mc-lite Engine.js:139
    // `this.scene.add(this.camera)`；不加则 ViewWeapon 把枪挂到 camera 后永不渲染
    // （表现为「按 R 切武器没反应」）。camera 自身无几何，加入 scene 不产生 draw call。
    this.scene.add(this.camera);
    this.worldReady = false;
    this._hudRoot = hudRoot;
    this._startWeather = startWeather;
    this.player = null;
    this._lastFrameMs = -1;
    /**
     * v3.30 KV-9 的打击感状态（上游 main.js 的 `hitstopT` 与 player.trauma）。
     * 两者都是**纯视觉/手感**量，不入存档、不影响玩法判定。
     */
    this._hitstopT = 0;
    this._trauma = 0;
    /**
     * 上一帧的玩家位置（v2.62）—— 只为差分算出玩家速度（焰魔跳跃劈砍的落点预判用）。
     * `null` = 首帧（给 `[0,0,0]`，防 NaN）。
     */
    this._prevPlayerPos = null;
    this.persistence = null;
    /** 每帧 render 后捕获的 renderer.info 快照（异步读取不撞 autoReset 重置点） */
    this._lastRenderInfo = { drawCalls: 0, triangles: 0 };
  }

  async start() {
    const { atlasMeta } = await this._initRenderStack();
    const { hadMeta, resumedPos } = await this._initWorldStream(atlasMeta);
    await this._initEntityServices();
    await this._initFxPools();
    const { blockColorResolver } = await this._initSpecialSystems(hadMeta);
    const { startX, startY, startZ } = await this._initPlayerStart(resumedPos);
    await this._initPlayerAndWeapons(blockColorResolver, startX, startY, startZ);
    await this._initWeatherAndHud();

    this.renderer.setAnimationLoop((nowMs) => {
      this.perf.tick(nowMs);
      // dt（秒）：首帧为 0，钳制上限 0.1s 防后台切回大步长
      const realDt = this._lastFrameMs < 0 ? 0 : Math.min((nowMs - this._lastFrameMs) / 1000, 0.1);
      // M3-2：预算判档喂原始（未钳制）帧间隔——vsync 量化值正是测量对象
      if (this._lastFrameMs >= 0) this.budget.observeFrame(nowMs - this._lastFrameMs);
      this._lastFrameMs = nowMs;
      /**
       * v3.30 KV-9 hit stop（上游 main.js:286 逐字）：命中瞬间把**玩法 dt** 缩到 6%。
       *
       * ⚠️ **计时用 realDt 而不是缩放后的 dt**：用后者会让 hitstop 自身也被减速
       * ⇒ 0.022s 的 hitstop 实际持续 0.37s（读作卡帧而不是打击感）。
       * ⚠️ **只缩放玩法，不缩放渲染/音频/UI/天气**（上游同口径）。
       */
      let dt = realDt;
      if (this._hitstopT > 0) {
        // ⚠️ 钳到 0：不钳的话最后一帧会把它减成负数，而「hitstop 已结束」的判据
        // 如果写 `=== 0` 就会永不成立（本轮 spec 实测到 −0.0083）。
        this._hitstopT = Math.max(0, this._hitstopT - realDt);
        dt = realDt * CARBINE.hitstopTimeScale;
      }
      // trauma 衰减（上游 trauma - dt*1.7）。⚠️ 用 realDt：震动不应被 hitstop 拉长。
      if (this._trauma > 0) {
        this._trauma = Math.max(0, this._trauma - realDt * CARBINE.traumaDecayPerSecond);
      }
      // 设置面板打开时跳过玩家输入/物理（世界调度继续：后台填充不受 UI 阻塞）
      if (!this.uiModal) this.player.update(dt);
      // 模态期 `player.update` 被跳过而下面 `entities.update` 照跑 → 矿车继续移动
      // （乘坐基线 `_lastRidePos` 会冻结）。每帧把乘坐基线刷成车位：解除模态那帧的跟随
      // 增量退化为**至多一帧车位移**（实测 0.0164 格 ≈ 2.0/120），而非全部累积位移
      // （实测 6.02 格）；车已走远时由 `_updateMinecartRiding` 既有的偏离检查自然下车。
      // ⚠️ **不要**改成模态期调 `_updateMinecartRiding` —— 那会让面板开着时也执行
      // 空格下车/自动重绑/相机同步，爆炸半径更大。
      else this.player.syncRideBaseline();
      // M5 帧序固定：player.update → entities.update → scheduler.update → entityLayer.sync → render
      // （M5 规格 §2）。entities.update 在 scheduler 之前：实体先推进位置，scheduler 再用最新
      // position 判定卸载/恢复，避免实体跨 column 后被旧索引漏回收。
      //
      // M6 在此帧序里插入两步（M6 规格 §2）：
      // ① `zombies.update(dt)` 在 `entities.update` **之前** —— AI 编排先把追逐意图写进
      //    state.velocity，物理才能用本帧的意图推进。反序会让丧尸用上帧（或零）意图走一步。
      // ② 丧尸物理在 `zombieDefinition.update` 里，由下面这行 `entities.update` 驱动
      //    （60Hz 固定步长 accumulator 在 definition 内），**不在 ZombieService 里跑物理** ——
      //    两处物理会让丧尸推进两遍（速度翻倍），是同一事实的两个副本（红线 1）。
      const pp = this.player.physics.pos;
      // v2.62：玩家速度（焰魔跳跃劈砍的落点预判用）。**用位置差分实测**，不读
      // `physics.vel` —— `step()` 末尾把 vel.x/z 清零（无惯性手感），读它恒近 0。
      // ⚠️ 首帧 / dt=0 给 `[0,0,0]`（防 NaN 传进 Agent 的预判算式）。
      //
      // ⚠️ **合理性门是必需的**（final review P1-1）：传送路径（`_teleportTo` →
      // `player.spawn`）会让首帧差分出**几万格/秒**的伪速度（例：1200 格 / 0.016s
      // = 75000 格/秒），该值进跳劈预判 ⇒ 落点偏出几万格。`_teleportTo` 里已重置
      // `_prevPlayerPos`，这里是第二道防线：单帧位移超过 `PLAYER_TELEPORT_EPS`
      // 即视为传送 ⇒ 速度给 0。阈值不从 `physics.SPEED` 派生（避免把玩家速度权威
      // 拷进装配层，红线 1），取一个远大于任何合法单帧位移的常数。
      let pvel = [0, 0, 0];
      if (this._prevPlayerPos && dt > 0) {
        const dx = pp.x - this._prevPlayerPos.x;
        const dy = pp.y - this._prevPlayerPos.y;
        const dz = pp.z - this._prevPlayerPos.z;
        // 合法单帧位移上限：玩家 SPEED=8 × dt(≤0.1) = 0.8 格；飞行 16 × 0.1 = 1.6；
        // 矿车相向碰撞回弹实测单帧 ~2 格。取 4 格作为「超过即传送」的阈值。
        if (dx * dx + dy * dy + dz * dz <= 4 * 4) {
          pvel = [dx / dt, dy / dt, dz / dt];
        }
      }
      this._prevPlayerPos = { x: pp.x, y: pp.y, z: pp.z };
      // 矿车帧序：beginFrame 清瞬态（reservations/deferred/抬玩家意图）—— 必须在
      // entities.update 之前（mc-lite 的 frameReservations 同生命周期）
      this.minecarts.beginFrame();
      this.zombies.update(dt, { playerPosition: [pp.x, pp.y, pp.z] });
      // 士兵的班组节拍 + 寻路拍（同帧序：**必须在 entities.update 之前**）。
      // 它还要把班组情报（bursting / lastKnown / advancerId）喂给 Agent —— 经下面的 ctx。
      this.soldiers?.update(dt, { playerPosition: [pp.x, pp.y, pp.z], nowMs });
      // v2.61：焰魔的寻路拍（A\* + 决策），与丧尸同帧序 —— **必须在 entities.update 之前**，
      // 那样 Agent 本帧的移动意图才能读到本帧最新写好的 `state.navDir`。
      // 反序会让它用上帧的方向走一步（形态：长墙拐角晚一拍、看着像抖动）。
      // 内部 20Hz 节流，且只给 `needsPath` 的焰魔真跑 A\* —— 常态开销为零。
      this.ignises?.update(dt, { playerPosition: [pp.x, pp.y, pp.z], nowMs });
      // 守卫的寻路拍（同帧序、同节流口径）
      this.guardians?.update(dt, { playerPosition: [pp.x, pp.y, pp.z], nowMs });
      // v3.61：苦力怕的寻路拍（复用丧尸的 A* + 8 向决策），同帧序 ——
      // **必须在 entities.update 之前**，那样 Agent 本帧的移动意图才读得到本帧的 navDir。
      // ⚠️ 它与下面 `creepers.update()`（消费 exploded ⇒ 爆炸）**刻意分成两个方法**：
      //   导航必须在前、爆炸消费必须在后（本帧新生的实体不该在未跑物理时被判定）。
      this.creepers?.stepNavigation(dt, { playerPosition: [pp.x, pp.y, pp.z], nowMs });
      // ⚠️ **v2.43 起龙不再每帧自动 spawn**（原 `this.dragons.ensure()` 已删）：
      // 龙只在按 B 时召唤（`summonBoss()`）。保留自动生成的形态是「Boss1 已在 → 召唤 Boss2」
      // 永远命中「已在」，而高台地带没有 Boss2 ⇒ B 键对高台地带毫无作用。
      // 矿车 context：minecarts = service（跨车协调），player = 玩家位置（抬起判定）。
      // ⚠️ player 传**位置快照**而非 Player 对象 —— entities/ 是同构层，不得依赖 player/
      // ⚠️ **形状必须是 `{position:[x,y,z]}` 对象，不是裸数组** —— `resolvePlayerBlocking`
      // 读 `player.position`（mc-lite `checkPlayerCollision` 的入参形状）。传裸数组会让它
      // 解构 undefined → 每帧抛 TypeError → 帧循环中断 → **车永远停在起点**（实测：
      // idle 车在步骤①早退不读 player，故只有车真移动时才暴露；单测传对象/null 全绿）。
      // ⚠️ **复用上一行已有的 `pp`** —— 重复 `const pp` 会是 SyntaxError（同一块作用域）。
      this.entities.update(dt, {
        world: this.world, registry: this.registry,
        // 批次二：被动生物 agent 需要 nowMs（flee/wander 到期判定）与 rng。
        // ⚠️ nowMs 走 performance 基准（红线：禁 Date.now）。
        nowMs,
        minecarts: this.minecarts,
        // v2.62：多传 `velocity`（焰魔跳跃劈砍的落点预判）。矿车/丧尸不读它，零影响。
        // 士兵 Epic：速度另用于命中率公式（玩家跑得越快越难被打中），
        // 且 grounded 供「腾空惩罚」项。
        player: {
          position: [pp.x, pp.y, pp.z], velocity: pvel,
          speed: Math.hypot(pvel[0], pvel[2]),
          grounded: this.player.physics.onGround === true,
          aabb: this._playerAabbLocal,
        },
        // 士兵 Agent 的班组上下文（由 SoldierService.update 本帧算好）
        ...(this.soldiers ? this.soldiers.agentContext() : {}),
        // 焰魔同伴上下文（≥2 只在场才有值；同伴分离力用，单只时 null）
        ...(this.ignises ? this.ignises.agentContext() : {}),
      });
      // 批次二：被动生物编排（留尸计时 / 超时回收 / 远距 despawn）+ 自然刷怪。
      // ⚠️ **必须在 entities.update 之后**（与巢穴刷怪同口径）：本帧新生的实体
      //   不在本帧被推进，否则它还没跑过物理就被 despawn 判据读到未落地位置。
      this._updatePassives(dt, nowMs, [pp.x, pp.y, pp.z]);
      // 渲染同步（差集驱动 slot）—— 必须在编排之后，否则本帧回收的实体仍被画一帧。
      this.passiveRenderer?.sync(this.passives.activeEntities(), nowMs, dt);
      // 苦力怕：编排（消费 exploded ⇒ 爆炸 + 回收）+ 渲染同步
      this.creepers?.update(dt, { playerPosition: [pp.x, pp.y, pp.z], nowMs });
      this.creeperRenderer?.sync(this.creepers?.activeEntities() ?? [], nowMs, dt);
      // 位置索引同步（必须在 entities.update 之后）。
      // ⚠️ 2026-12-04：`applyDeferred()` 已删 —— 碰撞简化后**没有任何跨车写入**
      //   （唯一的碰撞语义是「前方有车或实心 ⇒ 自己停」，只写自己的 state）。
      this.minecarts.syncIndex();
      // 抬玩家：矿车把玩家顶到车顶（mc-lite checkPlayerCollision 的落地动作）
      if (this.minecarts.pendingPlayerLift !== null) {
        this.player.physics.pos.y = this.minecarts.pendingPlayerLift;
        this.player.physics.vel.y = 0;
      }
      // M8 Task 6：弹丸判定（**只判定 + despawn，不再推进** —— 见 _updateProjectiles 的 ⚠️）
      this._updateProjectiles(nowMs, dt);
      // v2.44：飞龙火球。先消费龙本帧的开火意图（生成火球实体），再判定已有火球。
      // ⚠️ **顺序是载荷性的**：消费在前 ⇒ 本帧新生成的火球**不**在本帧被判定（它还没推进过，
      // `traveled=0`，判定会拿「步后位置 − direction×stepLen」还原出一条**向后**的线段 →
      // 可能误判命中龙自己脚下的方块）。下一帧 entities.update 推进后才判定，与弹丸同口径。
      this._consumeDragonFireRequests();
      this._updateFireballs(dt);
      // v3.21：Cinder Fall 的岩石判定（**只判定 + 爆炸 + despawn，不再推进**）。
      // 位置推进已由 cinderDefinition.update 经 entities.update 驱动；两处推进会让速度翻倍。
      this._updateCinders(nowMs);
      // v2.55：焰魔的挥剑命中结算（消费 attackRequest）。
      // 位置与龙的火球无关，但同样必须在 `entities.update` 之后 —— Agent 本帧写入的
      // `attackRequest` 才存在。
      this._consumeIgnisAttackRequests(nowMs);
      // 守卫的四招命中结算（同口径：必须在 entities.update 之后）
      this._consumeGuardianAttackRequests(nowMs);
      // 士兵 Epic：消费本帧的开火意图（必须在 entities.update 之后 —— shotRequest 才存在）。
      this._consumeSoldierShots(nowMs);
      // v3.04：焰魔砸击特效（地面火焰法阵 / 碎石圆环）。读的是 `attackFxRequest`，
      // 与伤害结算分开 —— 特效不受命中帧的新鲜视线复查影响（原版同口径）。
      this._consumeIgnisFxRequests(nowMs);
      // v2.64：Boss 战音频（BGM 交叉淡化 + 焰魔挥刀/跳跃音 + 飞龙随机吼叫）。
      // ⚠️ **必须在 `entities.update` 之后**（Agent 本帧写入的 mode/leapKind 才存在），
      // 且在 `_consumeIgnisAttackRequests` 之后（两者都读焰魔 state，顺序不影响结果但
      // 放一起便于阅读）。内部零分配门控：没 Boss 时只有两次 count() + 一次布尔判断。
      this._syncBossAudio(nowMs);
      // M7：巢穴刷怪推进。放在 entities.update **之后** —— 刷怪经 ZombieService.spawn()
      // 创建实体，须等实体运行时本帧推进完成再创建，避免新实体在创建当帧被 update 漏处理。
      // 内部 8 秒节流（controller.update 自己判 nowMs-lastSpawnAt），故每帧调用是零成本的。
      this._updateNestControllers(nowMs);
      // M8：炮塔推进（朝向插值 / 开火）。放在 entities.update **之后** —— 开火会创建弹丸
      // 实体（Task 6），须等实体运行时本帧推进完成再创建，避免新实体在创建当帧被 update
      // 漏处理（与巢穴刷怪同一理由）。内部 8Hz 节流，故每帧调用是零成本的。
      this._updateTurretControllers(nowMs, dt);
      // M8：连锁引爆推进。放在巢穴之后、scheduler 之前 —— 爆炸写世界经 editor，
      // scheduler 本帧才能把受影响 column 送进 REMESH/light 队列。
      this._updateTntChain(nowMs);
      // 烟花：矿车撞到 TNT 的引爆意图（2026-12-06）—— 必须在 `_updateTntChain` **之后**，
      // 让同帧到期的连锁项与新触发的引爆走同一个去重权威。
      for (const [tx, ty, tz] of this.minecarts.pendingTntDetonations) {
        this.explodeTnt(tx, ty, tz);
      }
      this.minecarts.pendingTntDetonations.length = 0;
      // 开关引线（2026-12-16）：结算通电网络 + 消费上升沿触发的 TNT。
      // 放在 `_updateTntChain` 之后（同帧到期的连锁与新触发的引爆走同一个去重权威）。
      this._updatePower();
      // 核弹（2026-12-22）：引信滴答 + 到期引爆 + 分帧破坏提交。
      // 放在 `_updatePower()` 之后、`_updateFireworks` 之前 —— 与 TNT 连锁同理由：
      // 爆炸写世界经 editor，scheduler 本帧才能把受影响 column 送进 REMESH/light 队列。
      this._updateNuke(nowMs);
      // 烟花方块：发射节拍 + 火箭升空 + 碰撞/到高爆炸（含两个音效，见 `_updateFireworks`）。
      // ⚠️ **时间基准必须 performance.now()**（禁 Date.now() —— 相差约 17 亿毫秒）。
      this._updateFireworks(nowMs, dt);
      // 光源跟随（mc-lite Game.js:537 口径）：玩家移动超 5 格（distSq > 25）才重新定位
      // 光源/target —— 阴影相机 ±30 覆盖 60 格直径，5 格滞后内几何仍全覆盖，省掉每帧
      // target.updateMatrixWorld 的开销。重定位后必须 request()：autoUpdate=false 下
      // 阴影相机换了位置但不刷新，map 里仍是旧位置的深度（影子会钉在原地）。
      // ⚠️ 本块**不是唯一的重定位路径**：`onSunDirection` 回调（日夜方向变化时，构造处
      // :238）同样调 `_updateSunPosition()`。两条路径幂等（同读 `dayNight.params.sunDirection`
      // + 当场玩家位置 → 同结果）；但回调路径不刷 `_lastShadowPos`，故方向变化帧的阈值检查
      // 会基于旧快照多触发一次重定位 —— 幂等，且 request() 被 200ms 节流吸收
      // （重复请求只置同一个 `_pending`，量的是「有没有请求」而非请求次数）。
      // ⚠️ request() 同样判 castShadow（与 onSunDirection 同一不变式：阴影关闭时
      // 不产生任何刷新请求）；`_updateSunPosition()` 不门控（理由见构造处注释）。
      {
        const dx = pp.x - this._lastShadowPos.x;
        const dy = pp.y - this._lastShadowPos.y;
        const dz = pp.z - this._lastShadowPos.z;
        if (dx * dx + dy * dy + dz * dz > 25) {
          this._updateSunPosition();
          this._updateCelestial();
          if (this.sunLight.castShadow) this.shadowScheduler.request();
          this._lastShadowPos = { x: pp.x, y: pp.y, z: pp.z };
        }
      }
      this.scheduler.update(this.player.physics.pos.x, this.player.physics.pos.z);
      // 玩家位置节流落盘（重启后恢复到上次停留的位置；常态成本 = 一次时间比较）
      this._maybeSavePlayerPos(nowMs);
      // ⚠️ v1.89：高台地带的中央水池已整体删除（用户 2026-10-27 裁定），
      // 池面 uniform 刷新与 `setTarnPool` 接线一并移除 —— 地带不再向 transparent 通道
      // 贡献任何东西，也不再需要每帧/每 5 格算一次 `tarnPoolAt()`。
      this.persistence.tickIdleFlush(this.world, nowMs); // 静默 3s 分帧刷写：施工期间零写盘（2026-12-31-idle-save-flush-design）
      this.ocean.update(this.camera, dt);
      this.dayNight.update(dt);
      // 天气状态机推进 + 雨强度接线 + 雨幕跟随玩家（30Hz 内部检查）
      this.weather.update(dt);
      // v3.30：雨天光影档开启时**循环雨滴彻底停掉**（用户：改成持续下雨）。
      // 天气状态机仍推进（雨声/其他消费方读它），但不再驱动雨滴可见性。
      if (!this._stormActive) {
        this.rain.setIntensity(this.weather.intensity);
        if (this.weather.isRaining) this.rain.update(this.player.physics.pos, dt);
      }
      // 雨天档的每帧推进（未开启时一次布尔判断即返回）
      this._updateStorm(nowMs, realDt);
      // v3.26：环境特效跟随玩家（内部 biome 门控 + 30Hz 距离检查 + 分批迁移）。
      // 非目标 biome / 关闭时直接 return（零成本）；uTime 仍累计 ⇒ 回来时 age 不跳变。
      // 夜间因子直接调既有权威 `nightBlendOf`（不自己写公式、不从 skyDim 倒算）。
      if (this.leafFx || this.fireflyFx) {
        const pp = this.player.physics.pos;
        this.leafFx?.update(pp, dt);
        this.fireflyFx?.update(pp, dt, nightBlendOf(this.dayNight.params));
      }
      // v2.51：雨声（用户 2026-11-04：「雨声只有在下雨的时候才播放」）。
      // 强度直接当循环音量 → 淡入淡出与天气状态机同步（无雨时 intensity=0 → 停播）。
      if (!this._stormActive) this._syncRainSound();
      // 回城回血（用户 2026-11-28）：玩家回到 City 中心的城堡范围内时每 100ms 回 1 格。
      //
      // 位置取本帧 `player.update(dt)` 之后的 `physics.pos`（早一帧读会拿上一帧位置 ——
      // 跑进城门那一帧会晚回一拍，且出城那一帧会多回一格）。
      //
      // ⚠️ **必须在两个 HUD update 之前**：它写 `player.health`，而血心与回血边缘层都是
      // 本帧读该值的消费方。放到后面会让两者晚一帧（形态：回满后绿边多留一帧）。
      //
      // ⚠️ **`nowMs` 用帧循环透传的那个**（与 `_damageFlash.update` 同一时基），
      // 不得在这里新取 `performance.now()`。
      this._updateCastleHeal(nowMs);
      this._hud.update(nowMs);
      this._coordsHud.update(nowMs);
      // 迷你地图（v2.8）：内部 10Hz / 20Hz 双节流，每帧调用零成本（未到期直接 return）
      this._minimap.update(nowMs);
      // 倒影调参坞的读数（内部 250ms 节流，未到期只有一次时间比较）
      this._reflectDock?.update();
      this._hotbar.update(this.player.hotbarIndex);
      // 玩家血心：血量没变时内部直接 return（当前阶段恒满 → 每帧一次数值比较）
      this._healthHud.update(nowMs, this._castleHeal.active);
      // 敌人计数行（用户 2026-11-24）：内部 250ms 节流，未到期只有一次时间比较。
      // 放在血心之后（它们同层、同一行高度），与坐标/性能面板同节奏。
      this._enemyCounts.update(nowMs);
      // 受伤红闪（v3.29）：未激活时内部一次比较就 return（同血心的口径）
      this._damageFlash.update(nowMs);
      // 回血绿边（v3.56）：与红闪同层同宽，未激活时一次比较就 return
      this._healGlow.update(nowMs);
      // v3.16：Boss 召唤提示（内部 250ms 节流，未到期直接 return = 一次时间比较）。
      // 放在血心之后、实体发布之前：它只读 player.pos 与 entities，与渲染无关。
      this._bossHint.update(nowMs);
      // M5 帧序最后一步：把实体 pose 发布成 scene 节点（scheduler 可能已卸载/恢复实体，
      // 用最新集合 sync，节点数恒等于实体数 —— 生命周期对称）
      this.entityLayer.sync(this.entities.entities());
      // M8 Task 6：弹丸 pose 发布（差集驱动 slot —— 三条回收路径自动覆盖）
      this.projectileRenderer.sync(this.entities.entities());
      // v2.44：火球 pose 发布（同手法；无火球时 visible=false → draw call 归零）。
      // v2.45：传相机四元数（光晕 billboard 朝向）+ nowMs（光晕脉动闪烁）。
      this.fireballRenderer.sync(this.entities.entities(), this.camera.quaternion, nowMs);
      // v3.21：岩石 pose 发布（同手法；传相机四元数作光晕 billboard、相机位置作冲击环朝向）。
      // ⚠️ **先告知岩石数**：它是 sync 的常态零分配早退门（count() 零分配）。
      this.cinderFall.setRockCount(this.entities.count(CINDER_TYPE));
      this.cinderFall.sync(this.entities.entities(), this.camera.quaternion, nowMs, this.camera.position);
      this.cinderFall.update(nowMs, dt);
      // M6：丧尸六部件实例发布（只读 pose → 位置/朝向 + 步态 + 200ms 红闪）。
      // 传时间戳而非 dt —— renderer 自己算 dt 累积步态相位（mc-lite `_walkTime` 口径）。
      this.zombieRenderer.sync(this.zombies, nowMs);
      // 士兵：7 部件实例发布（含留尸的倒地动画）+ 枪口火光池推进。
      // ⚠️ 传 activeEntities()（**含留尸**）而不是只数活的 —— 否则尸体不画。
      if (this.soldierRenderer) this.soldierRenderer.sync(this.soldiers.activeEntities(), nowMs);
      this.soldierMuzzleFx?.update(nowMs);
      this.turretMuzzleFx?.update(nowMs);
      // 祭坛飞龙（v2.41）：pose 发布（位置/yaw/bank + 动画采样 + 红闪）。无实体时
      // visible=false → draw call 归零。⚠️ 传 `nowMs`（performance.now 基准，红闪判定）。
      if (this.dragonRenderer) this.dragonRenderer.sync(this.dragons.activeEntities(), nowMs);
      // 焰魔（v2.55）：同口径的 pose 发布（池容量 2，含脚底补偿）
      if (this.ignisRenderer) this.ignisRenderer.sync(this.ignises.activeEntities(), nowMs);
      /**
       * v3.72：挥刀轨迹刀光（swing + spin）。
       * ⚠️⚠️ **必须紧跟在 `ignisRenderer.sync()` 之后**：它读的是渲染器本帧写好的
       * 骨骼矩阵（`applyBoneTransform` + `matrixWorld`）。放前面的形态是刀光滞后一帧
       *（轨迹与剑错开），而所有计数判据全绿。
       * ⚠️ **常态零分配门控**：场上没焰魔时一次 `count()` 就返回（同既有三个 `_consume*`）。
       */
      if (this.bladeSweep && this.entities.count(IGNIS_TYPE) > 0) {
        this.bladeSweep.sync(this.ignisRenderer, this.ignises.activeEntities(), nowMs);
      }
      this.bladeSweep?.update(nowMs);
      // 末影守卫：同口径的 pose 发布（池容量 1，含脚底补偿 +1.6243）
      if (this.guardianRenderer) this.guardianRenderer.sync(this.guardians.activeEntities(), nowMs);
      // 矿车 pose 发布（差集驱动 slot；只读 state）
      this.minecartRenderer.sync(this.entities.entities());
      // M8：炮塔 pose 发布（pivot 世界坐标 + Task 4 插值出的当前 yaw/pitch）。
      // ⚠️ **复用模块级 Map**（`clear()` + 重填）而不是每帧 `new Map()` —— 每帧新建是分配
      // （20 炮塔 × 60fps = 每秒 1200 个 Map 对象 + 2400 个 pose 对象）。
      this._turretPoses.clear();
      for (const [id, controller] of this.turrets.controllers()) {
        this._turretPoses.set(id, {
          position: controller.pivot(),
          yaw: controller.currentRotation,
          pitch: controller.currentPitch,
        });
      }
      this.turretRenderer.sync(this._turretPoses);
      // M8：爆炸球体扩张推进（0.3s 寿命；全部结束后 visible=false → draw call 回基线）
      this.explosionRenderer.update(nowMs);
      // 爆炸序列帧 billboard 推进（0.5s 寿命；到期 slot visible=false → draw call 回基线）
      this.explosionSprite.update(nowMs);
      // 核爆蘑菇云推进（2026-12-22）：闪光/壳/环的时间线 + 烟柱按发射率补发；
      // 超过 `totalMs` 后全部 mesh visible=false → draw call 回基线。
      this.nukeFx.update(nowMs, dt);
      // 烟花粒子池推进（uTime 与出生延迟同源；空闲自动隐藏 mesh）
      this.fireworkRenderer.update(dt);
      // 枪击方块命中特效推进（碎块抛物线/自旋、白闪的保持与淡出）
      this.blockHitFx.update(nowMs);
      /**
       * v3.30 KV-9：视图模型动效 + 五个特效池推进。
       *
       * ⚠️ **必须在 player.update 之后**：视图模型要读弹匣的 reloadT（本帧刚推进过）
       * 与相机朝向（sway 的输入）。放前面会让换弹动画滞后一帧。
       * ⚠️ **视图模型用 realDt**：换弹/后坐/火光是**视觉计时**，不该被 hitstop 拉长
       * （上游同口径：hitstop 只改玩法 dt，weapon.update 拿的是缩放后的 dt ——
       *  但上游的 reload 时间线也在那个 dt 里；本仓刻意用 realDt，理由见下）。
       *
       * ⚠️⚠️ **为何本仓与上游在这一点上有意偏离**：上游 hitstop 只在**命中实体**时触发
       * （0.022~0.075s），而它的换弹是 2.15s 的长动作 —— 两者几乎不重叠。本仓的
       * hitstop 同样只在命中时触发，但连射打丧尸时每 0.087s 就来一次 0.022s
       * ⇒ 换弹期间若用缩放 dt，2.15s 会被拉长到约 2.4s，而**弹匣补弹的计时用的是
       * 玩法 dt**（controller.update）⇒ 动画与补弹时刻分家（枪还在摆而弹药已满）。
       * 故视图模型统一用 realDt，与弹匣计时的**视觉表现**对齐。
       */
      if (this.carbineView?.mounted) {
        const wc = this.player.weaponController;
        this.carbineView.update(realDt, {
          reloadT: wc.carbineMag.reloadT,
          bobPhase: this.player.viewBob.timer,
          bobAmp: this.player.viewBob.amount / BOB.intensity,
          yaw: this.player.yaw,
          pitch: this.player.pitch,
        });
      }
      this.carbineFx?.update(nowMs, realDt);
      // v3.74 手枪/加特林枪口特效：同样用 **realDt**（火光 45ms / 火星 ≤470ms 是视觉
      // 计时，不应被 hitstop 拉长）。空载时内部早退，成本在噪声内。
      this.gunMuzzleFx?.update(nowMs, realDt);
      // 镜头震动（trauma²）—— 叠在 player 写好的相机姿态**之后**（局部轴，同 viewBob 口径）。
      this._applyCarbineShake(nowMs);
      // v3.04：焰魔法阵推进（递延点亮 / 自转 / 末段淡出；全部结束后 visible=false）
      this.flameSigil?.update(nowMs);
      // v3.06：焰魔尖刺推进（递延升起 / 保持 / 缩回；全部结束后 visible=false）
      // v3.23：同一调用里逐根喷破土火星 / 上浮余烬（粒子层空闲超时后才隐藏）
      this.spikeFx?.update(nowMs);
      // v3.22：焰魔扩散火圈推进（半径外扩 / 末段淡出 / 环缘撒火星；结束后 visible=false）
      this.fireRing?.update(nowMs);
      // v3.20：Storm Lance 蓄力环 + 闪电推进。
      // ⚠️ **读 controller 的轻量字段，不调 `weaponDebugState()`** —— 后者是调试 API，
      // 它每帧遍历全部音频计数 Map + 构造两个对象，把它放进帧循环是白付热路径成本（红线 3 精神）。
      // 蓄力进度的唯一权威仍是 controller（`stormChargeProgress`），这里不重算时长。
      {
        const wc = this.player.weaponController;
        const cfg = WEAPONS[WEAPON_IDS.SWORD].stormLance;
        const cf = WEAPONS[WEAPON_IDS.SWORD].cinderFall;
        const seq = { ...cfg, cinderChargeSeconds: cf.chargeSeconds };
        const onSword = wc.selectedId === WEAPON_IDS.SWORD;
        const p1 = onSword ? stormChargeProgress(wc.novaChargeElapsed, cfg) : 0;
        const p2 = onSword ? cinderChargeProgress(wc.novaChargeElapsed, seq) : 0;
        // 阶段优先读 controller 的**跨越标志**（对 dt 累积误差免疫）
        const warm = onSword && wc._cinderStartFired ? 1 : 0;
        this._chargeRing?.update(warm ? p2 : p1, warm);
        /**
         * ⚠️⚠️ **尺寸进度取 max(p1,p2)，不是直接拿 p2**：
         * 第二段起步那一帧 p2 恰好是 0，而 `setCharge(0,…)` 会熄灭球
         * ⇒ 第三秒开始时球**闪断一下**（静默观感缺陷，数值判据拓不到）。
         * 用户 R4：「蓄力的动作是完全一样的」⇒ 球不得因换段而重置。
         */
        const size = Math.max(p1, p2);
        if (size > 0) {
          const aim = this.player._buildAim();
          const axis = stormLanceAxis(aim, cfg);
          this.stormLance.setCharge(size, axis.origin, axis.side, nowMs, this.camera.quaternion, warm);
        } else {
          this.stormLance.setCharge(0, null, null, nowMs);
        }
        this.stormLance.update(nowMs, dt);
        // 2026-12-23：战锤飞冰共用同一个蓄力球（手里）+ 准心蓄力环。时序与剑同口径。
        const onMace = wc.selectedId === WEAPON_IDS.MACE;
        if (onMace) {
          const fcfg = WEAPONS[WEAPON_IDS.MACE].frostDart;
          const fp = stormChargeProgress(wc.novaChargeElapsed, fcfg);
          if (fp > 0) {
            this._chargeRing?.update(fp, 0);
            const aim = this.player._buildAim();
            const axis = frostDartAxis(aim, fcfg);
            this.stormLance.setCharge(fp, axis.origin, aim.right, nowMs, this.camera.quaternion, 0);
          } else {
            this.stormLance.setCharge(0, null, null, nowMs);
          }
        }
        this.frostDart.update(nowMs, dt, this.camera.quaternion);
      }
      // DR-5 按需刷新：节流放行时才置 needsUpdate（必须在 render 之前 —— ShadowNode 的
      // updateBefore 在本帧渲染前读它）。tick 内部已消费 pending 并记录时刻。
      // ⚠️ **`tick()` 必须在前、`castShadow` 在后**，两侧顺序是**载荷性的，勿交换**：
      //   · `tick()` 在前：关阴影期间 pending 仍被正常消费（不残留）—— sun-shadow.spec 用例 6 的
      //     观测口径就是「窗口内采样 `_pending` 恒 false」，残留 true 会使它确定性 FAIL（实测）。
      //   · `castShadow` 在后：关阴影时不置 needsUpdate（**零开销**）。
      // 这是「关阴影 = 零开销」的**单点权威兜底**（Ruling (i) 补全）。三个请求源
      // （editor.subscribe / 帧循环移动阈值 / onSunDirection）各自的门控是纵深防御，但漏一个就复发
      // —— 且实测确实漏过：editor.subscribe（:274）与本消费端曾**双双无门控** → 关阴影后每次
      // 放/挖仍触发阴影 pass（vd=4 实测 drawCalls 168→402，每轮 +3 render = renderShadow + 2×vsmPass）。
      // 门控放在**成本真正发生的那一点**（置 needsUpdate），对现有与未来所有请求源一次生效。
      // 交换写法的实测后果：`castShadow && tick()` → tick 被短路完全不跑 → `_pending` 永久残留 →
      // 用例 6 观测到 46/46、47/47 次 pending（5/5 FAIL）。
      if (this.shadowScheduler.tick(nowMs) && this.sunLight.castShadow) {
        this.sunLight.shadow.needsUpdate = true;
      }
      // 水面倒影（v3.17）：**必须在主 render 之前** —— 后置会让 BatchedMesh 的
      // indirect 索引表被反射相机覆写 → 天空整片撕成黑多边形（详见 ocean.js 反射段）。
      this._renderWaterReflection();
      // v3.31：雨天档也走**单 pass** renderer.render —— 整条后处理链已按用户裁定删除
      // （体积雾/bloom/色差/暗角/冷调/颗粒）。ACES 仍由 renderer 那份应用（v1.70）。
      this.renderer.render(this.scene, this.camera);
      // 准心配色（v1.64）：**必须在 render 之后** —— 取的是本帧交换链纹理
      // （渲染前/帧外取到空白纹理，会让准心永远判为暗背景而恒白）。
      // 异步 GPU 回读（copyTextureToBuffer + mapAsync）+ 200ms 节流 + 迟滞，帧循环零等待。
      this.crosshair.update(nowMs);
      // 丧尸/Boss 受击浮动数字（生命系统显示层）。
      // ⚠️ **必须在 render 之后**（与准心同一理由，但成因不同）：投影读
      // `camera.matrixWorldInverse`，而它由 `renderer.render()` 每帧重算 —— 在 render 之前
      // 读到的是上一帧的矩阵，数字会滞后一帧（龙飞 9 格/秒时肉眼可见地甩在身后）。
      this._damageNumbers.update(nowMs);
      // 屏外敌人方位箭头（用户 2026-11-26）。⚠️ **同样必须在 render 之后**：它读
      // `camera.matrixWorldInverse`（经注入的 cameraSpaceFn），在 render 之前读的是上一帧
      // 的矩阵 ⇒ 箭头滞后一帧，龙飞 9 格/秒时肉眼可见地甩在身后。
      this._enemyArrows.update();
      // info 在每帧 render 前被 autoReset 清零，render 后捕获才是本帧真实值
      // （HUD/测试异步读取 renderer.info 会撞上重置点，必须在此快照）
      this._lastRenderInfo = {
        drawCalls: this.renderer.info.render.drawCalls,
        triangles: this.renderer.info.render.triangles,
      };
    });
  }

  /**
   * 等某个 column 加载完（GEN 完成）。
   *
   * ⚠️ **`driveX/driveZ` 是调度中心，不能省**（v1.92 实测踩坑）：原来的实现固定用
   * `this.spawnX/spawnZ` 驱动 `scheduler.update` —— 那对出生点是正确的（启动时帧循环
   * 还没跑，必须手动驱动），但**瞬移场景下目标是 1200 格外**，调度中心仍在出生点 →
   * 目标 column 永远不进加载半径 → 30 秒后抛 `spawn column timeout`
   * （实测瞬移按钮完全没反应，且 async 回调的异常被吞掉，toast 一个字都没有）。
   *
   * 默认值仍是出生点：既有调用方（`start()`）的行为逐位不变。
   *
   * @param {number} cx @param {number} cz 目标 column 坐标
   * @param {number} timeoutMs
   * @param {number} [driveX] 调度中心 x（缺省 = 出生点）
   * @param {number} [driveZ] 调度中心 z
   */
  _waitForColumn(cx, cz, driveX, driveZ) {
    const dx = driveX ?? this.spawnX, dz = driveZ ?? this.spawnZ;
    return new Promise((resolve) => {
      // 进展基线：**真的多了一列**才算进展（不是「GEN 在途」）
      let lastReady = this.world.columns.size;
      const timer = setInterval(() => {
        const nowReady = this.world.columns.size;
        if (nowReady > lastReady) { lastReady = nowReady; this._watchdog?.notifyProgress(); }
        if (this.world.hasColumn(cx, cz)) { clearInterval(timer); resolve(); return; }
        const verdict = this._watchdog ? this._watchdog.poll() : 'ok';
        // 零进展只通知 UI（弹诊断面板 + 自救按钮），**不中断等待**。
        // 旧实现在这里 reject(`column (...) 加载超时`) —— 实测慢网络下 worker 首个回包要
        // 90.9 秒，而预算 10 秒，于是「网络慢」被误报成「初始化失败」，游戏根本起不来。
        if ((verdict === 'stall' || verdict === 'hard-cap') && this.onLoadStalled) this.onLoadStalled(verdict);
        // 布局门控后 GEN 需后续帧驱动（启动期动画循环尚未启动；瞬移期目标远离玩家，
        // 也必须把调度中心推到目标附近，否则它永远不进入加载半径）
        this.scheduler.update(dx, dz);
      }, 50);
    });
  }

  /**
   * 带硬超时的 `_waitForColumn`：**只给「恢复位置」那条路径用**。
   *
   * 恢复位置与出生点是两种语义（不要合并）：
   *   · 出生点**必须到** —— 等多久都认，零进展只提示（玩家长时间等也比进不去好）；
   *   · 恢复位置去不了就**回落 City 出生点** —— 它已有 `try/catch` 兜底，无限等会让玩家
   *     卡在 loading 里永远进不去（这正是 v1.92 修过的形态）。
   *
   * @param {number} cx @param {number} cz @param {number} timeoutMs
   * @param {number} [driveX] @param {number} [driveZ]
   */
  _waitForColumnOrTimeout(cx, cz, timeoutMs, driveX, driveZ) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error(`恢复位置 column (${cx},${cz}) ${timeoutMs}ms 内未就绪`)),
        timeoutMs,
      );
      this._waitForColumn(cx, cz, driveX, driveZ).then(() => { clearTimeout(t); resolve(); });
    });
  }

  /** 当前实际生效的渲染像素比（E2E 断言用；与 `renderer.getPixelRatio()` 同源） */
  get pixelRatio() { return this.renderer.getPixelRatio(); }

  /**
   * 环境特效的**开关状态**（面板高亮 / E2E 断言用）。
   *
   * ⚠️ **刻意不读 `mesh.visible`**（与 `fogColorEnabled` 读 uniform 的口径不同）：
   * 特效可见性还受 **biome 门控**，在沙漠里恒为 false —— 拿它当开关状态会让面板
   * 在沙漠里把「开启」显示成未高亮（玩家以为没生效）。
   */
  get ambientFxEnabled() { return this._ambientWanted && this._ambientOption; }

  /**
   * 模态标志（M3.1，§4.5.4）：栈非空即 true —— 主循环跳过 `player.update`、
   * `Player._bindInput()` 的 keydown 守卫拦截按键。**只读**，面板通过 push/popModal 改动。
   */
  get uiModal() { return this._modals.length > 0; }

  /** v3.51：当前 15 项生效值（面板建滑块 / 同步读数都读它）。 */
  get lightTuningValues() { return this.dayNight.tuningValues; }

  /** v3.51：当前风格键（null = 自动循环）。 */
  get lightTuningStyleKey() { return this.dayNight.tuningStyleKey; }

  /**
   * v3.51：把当前 15 项参数复制成文本（用户指定格式：每行 `参数名，变量名:值`）。
   *
   * ⚠️ **两条路径都要**：`navigator.clipboard` 在非安全上下文 / 无头环境 / 权限拒绝时
   * 不可用或抛错，回落隐藏 textarea + `execCommand('copy')`。两条都失败返回 false，
   * 由面板给失败 toast —— **不得静默失败**（玩家看到的就是「点了没反应」）。
   * ⚠️ 文本组装走 `formatTuningText`（单一权威），不在这里拼第二份格式。
   * @returns {Promise<boolean>} 是否真的写进了剪贴板
   */
  async copyLightTuningText() {
    const text = formatTuningText(this.lightTuningValues, this.lightTuningStyleKey);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* 回落下一条路径 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      // 不能用 display:none / visibility:hidden —— 那样 select() 选不中，复制会静默空内容
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok === true;
    } catch {
      return false;
    }
  }

  /** 阴影是否开启（E2E 断言用） */
  get shadowsEnabled() { return this.sunLight.castShadow; }

  /** 雾色模式是否实际开启（E2E 断言用） */
  get fogColorEnabled() { return (this.fog?.uFogColorMix?.value ?? 0) > 0.5; }

  /** 背景音乐开关意图（面板/测试读设置口径，不判断是否已出声） */
  get musicEnabled() { return this.audioManager?.musicEnabled ?? false; }

  /**
   * 新世界（M3-4）：随机（或指定）seed 写入 meta、丢弃旧世界全部修改、带参重载。
   * 确定性红线 2 不受影响：seed 落库后重启读回同一 seed，地形完全可复现。
   * 丢弃口径：newWorld 是「离开旧世界」，旧 edits 一律不留（`_discardEdits`，含防卸载
   * 写回的竞态三步）。
   * @param {number|null} seed null = 随机
   */
  async newWorld(seed = null) {
    const newSeed = (seed === null || seed === undefined) ? randomSeed() : seed;
    await this._discardEdits();
    await this.persistence.saveMeta({ seed: newSeed, spawn: [8, 8], blockFp: this.registry.fingerprint(), blockCount: this.registry.count, savedAt: Date.now() });
    const url = new URL(location.href);
    url.searchParams.set('seed', String(newSeed));
    location.assign(url.toString());
  }

  /**
   * 删除缓存（设置面板）：丢弃玩家的全部方块改动，**保留 seed 与设置**。
   * 与 newWorld 的区别：不写新 meta、不带 `?seed=` 参数 → 重载后读回同一 seed，
   * 地形回到该世界的未修改原始版本（确定性红线 2：地形只由 seed 决定，edits 是叠加层）。
   * localStorage 设置（视距/画质/音量/风格/帧预算）完全不动。
   * 与 newWorld 共用 `_discardEdits` —— 两份竞态防护逻辑会漂移（红线 1 精神）。
   */
  async clearSave() {
    await this._discardEdits();
    location.reload();
  }

  /**
   * 丢弃全部玩家改动（内存 edits + IndexedDB edits store）。
   *
   * 三步顺序不可省略：
   * ① `cancelPendingFlush()` 作废在途静默分帧刷写；
   * ② 清 `world.columns` 各 column 的**内存** edits；
   * ③ `clearAllEdits()` 清 IndexedDB store 与 `editsCache`（预热源不得残留）。
   *
   * ② 为什么必要（实测口径，勿照推理实现）：`beforeunload → flushNow(world)` 读的是内存
   * edits，不清即存在写回风险。但**风险窗口比直觉窄** —— 实测（对照脚本，只差「reload 前
   * 是否 await flushNow」一个变量）：给卸载事务一点时间（多一次 evaluate 往返）则确实写回
   * （savedColumns 0→1）；紧跟 `location.reload()` 立即卸载则事务来不及提交就被中止、
   * 读回 0。故「不清这步」在生产路径上**不一定**当场暴露，却会在任何来得及提交的时机
   * （标签页关闭较慢、静默刷写未被取消、后续任何写盘机会）把旧改动写回刚清空的
   * store → 用户「点了没生效」。这类时序不定的缺陷只能靠内存侧断言钉住
   * （`tests/clear-save.spec.mjs`：E2E 断言抓不住，内存断言能抓住 —— 已做负向验证）。
   *
   * 消费者：`newWorld`（换 seed）/ `clearSave`（保留 seed）。
   */
  async _discardEdits() {
    this.persistence.cancelPendingFlush();
    // 位置写盘一并作废（见 `_savePlayerPos` 的 ②）：调用方随后都会 `saveMeta` 整行 put
    // （不含 playerPos）并导航重载，而 `beforeunload` 会再调一次 `_savePlayerPos` ——
    // 不清基线就会把旧世界的坐标写回新世界。
    this._lastSavedPos = null;
    for (const [, col] of this.world.columns) { col.edits.clear(); col.saveDirty = false; } // 防卸载 flush 写回（脏标记同清）
    // M5：持久实体同属「玩家改动」，必须一并回收 —— 否则 beforeunload → flushEntities
    // 会把仍活着的实体写回刚清空的 entities store（与 edits 的写回竞态同构），
    // 且换 seed 时旧世界的装置会泄漏进新世界（违反红线 2 确定性）。
    // 顺序：先回收内存里的持久实体，再清库（与 edits「先清内存再清库」同一口径）。
    if (this.entities) this.entities.despawnPersistent('discard');
    await this.persistence.clearAllEdits();
    await this.persistence.clearAllEntities();
  }

  /**
   * 导出进度：把当前世界的完整存档（seed + 全部玩家改动 + 持久实体）编码成 JSON 文本。
   *
   * ⚠️ **必须先 `flushNow(world)`** —— 内存 edits 才是真相（静默刷写到期前，刚放下的
   * 方块还没进 `edits` store）。不先落库就会导出一份「5 秒前的旧进度」，而导出侧看不出任何异常
   * （文件照样生成、格式照样合法），只有导入后才发现在丢方块。
   *
   * ⚠️ 导出期间**不暂停玩家编辑** —— 逐格复制而非快照：`listEdits`/`serializePersistent` 都是
   * 同步或单事务的纯读，产出的包内部自洽（实体取的是同一时刻的序列化结果）。
   *
   * 不导出逐格地形（红线 2：地形由 seed 确定性重算）、不导出玩家位置（消费它需改出生点逻辑，
   * 与 `meta.spawn` 语义冲突），详见设计文档 §4.8 的「进度包」段。
   * @returns {Promise<{ok:true, json:string, columns:number, cells:number, entities:number,
   *                     seed:number, filename:string}>}
   */
  async exportProgress() {
    await this.persistence.flushNow(this.world);   // 先落库，见上
    const columns = await this.persistence.listEdits();
    // 持久实体：以 cache（含已卸载 column 的 snapshot）为底，用**当前活着**的实体覆盖同 id
    // —— cache 里可能是该实体早先的旧状态（矿车开走前写的），活着的那份才是最新真相。
    const entitiesById = new Map();
    for (const snapshot of this.persistence.entitiesCache.values()) {
      entitiesById.set(snapshot.id, snapshot);
    }
    if (this.entities) {
      for (const snapshot of this.entities.serializePersistent()) entitiesById.set(snapshot.id, snapshot);
    }
    const entities = [...entitiesById.values()];
    const json = encodeProgress({
      seed: this.seed, spawn: [this.spawnX, this.spawnZ], columns, entities,
    }, this.registry);
    let cells = 0;
    for (const column of columns) cells += column.edits.length;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return {
      ok: true, json, columns: columns.length, cells, entities: entities.length, seed: this.seed,
      filename: `mc-heavy-progress-${this.seed}-${stamp}.json`,
    };
  }

  /**
   * 导入进度：**覆盖式**恢复一份进度包（清空当前全部改动 → 写入包里的 seed/改动 → 重载）。
   *
   * 三步顺序与 `newWorld` / `clearSave` 完全一致，中间那步复用 `_discardEdits()`（**唯一丢弃
   * 入口**：作废在途刷写 + 清内存 edits + 清两个 store）—— 不另写一份「清旧世界」的逻辑，
   * 否则内存 edits 的写回竞态会在两条路径里各修一次（红线 1 精神，v1.29 已记录该教训）。
   *
   * ⚠️ **解码失败时零世界写入**（`decodeProgress` 的失败分支不带 edits/entities）—— 坏文件
   * 不该把玩家现有进度清掉一半。
   *
   * ⚠️ **非原子**：IndexedDB 写失败只中止并返回 reason，世界会停在「已清空」状态；此时再导入
   * 一次即可恢复（导入是幂等的：先清后写）。不引入临时 store 交换 —— 那需要 DB 版本升级，
   * 成本远超收益（设计文档 §4.8 已登记）。
   *
   * @param {string} jsonText @returns {Promise<{ok:true, seed:number, columns:number,
   *   cells:number, entities:number, invalid:number, skipped:number} | {ok:false, reason:string}>}
   */
  async importProgress(jsonText) {
    const decoded = decodeProgress(jsonText, this.registry);
    if (!decoded.ok) return decoded;   // 零写入
    await this._discardEdits();
    // spawn 非法（null）→ 保留既有 meta.spawn：写 null 进存档会让下次启动读到非法出生点
    const spawn = decoded.spawn ?? [this.spawnX, this.spawnZ];
    await this.persistence.saveMeta({ seed: decoded.seed, spawn, blockFp: this.registry.fingerprint(), blockCount: this.registry.count, savedAt: Date.now() });
    let cells = 0;
    for (const column of decoded.edits) {
      await this.persistence.saveColumnEdits(column.columnKey, column.edits);
      cells += column.edits.length;
    }
    await this.persistence.saveEntities(decoded.entities);
    location.reload();
    return {
      ok: true, seed: decoded.seed, columns: decoded.edits.length, cells,
      entities: decoded.entities.length, invalid: decoded.invalid, skipped: decoded.skipped,
    };
  }

  /** 当前雨天光影档是否生效（测试 / HUD） */
  get stormLighting() { return this._stormActive === true; }
  /** 当前 hitstop / trauma（测试与 HUD） */
  get carbineFeel() {
    return { hitstop: this._hitstopT, trauma: this._trauma };
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    // M3.1：背包面板在 window 上挂 keydown 监听，不清理会跨实例串扰
    // （fixture 页多次构造 Game 时旧面板仍会响应按键）。生产路径不调 dispose，
    // 此处为完整清理入口的一致性收尾。
    this.inventoryPanel?.dispose();
    // 迷你地图（v2.8）：纯 DOM，摘除节点即可（无 GPU 资源、无事件监听）
    this._minimap?.dispose();
    this._reflectDock?.dispose();
    // v3.16：Boss 召唤提示（同口径：纯 DOM）
    this._bossHint?.dispose();
    // v3.29：受伤红闪（纯 DOM，摘除节点即可）
    this._damageFlash?.dispose();
    // v3.56：回血绿边（纯 DOM，与红闪同口径）
    this._healGlow?.dispose();
    // v3.42：屏外敌人方位箭头（同口径：纯 DOM）
    this._enemyArrows?.dispose();
    // Pad 触屏操控层（2026-12-04）：除 DOM 外还要摘 canvas 监听、释放按住的键、还原被让位的 HUD
    this.padControls?.dispose();
    // M4：反向释放武器运行时（Player → Audio → ModelLoader → WorkerPool → renderer）
    this.player?.dispose();
    this.audioManager?.dispose();
    this.weaponModelLoader?.dispose();
    // M5：反向释放实体运行时（layer → manager → pool → renderer）。
    // 先释放渲染层（scene 节点）再释放 manager（state 权威），与启动顺序相反。
    this.entityLayer?.dispose();
    // M6：先回收丧尸（service 归还 slot），再释放渲染器（scene 六部件），最后 manager
    // —— 与启动顺序相反。反序会让 manager.dispose 触发 despawn 时 renderer 已不存在。
    this.zombies?.dispose();
    this.zombieRenderer?.dispose();
    // 士兵：同口径（service 回收实体后释放渲染器与火光池）
    this.soldiers?.dispose();
    this.soldierRenderer?.dispose();
    this.soldierMuzzleFx?.dispose();
    this.turretMuzzleFx?.dispose();
    // 批次二：被动生物与苦力怕（同口径 —— service 回收实体后释放渲染器）。
    // ⚠️ **漏了就是 GPU 缓冲泄漏**：重载世界时旧 InstancedMesh 池不从 scene 移除，
    //   每次重载多 12 个 mesh（6 部件 × 2 类型）。由本轮终审自审抓到。
    this.passives?.dispose();
    this.passiveRenderer?.dispose();
    this.creepers?.dispose();
    this.creeperRenderer?.dispose();
    // 祭坛飞龙（v2.41）：service 回收实体后释放渲染器（与启动顺序相反）
    this.dragons?.dispose();
    this.dragonRenderer?.dispose();
    // 焰魔（v2.55）：同口径（service 回收实体后释放渲染器）
    this.ignises?.dispose();
    this.ignisRenderer?.dispose();
    this.bladeSweep?.dispose();
    // 末影守卫：同口径（service 回收实体后释放渲染器）
    this.guardians?.dispose();
    this.guardianRenderer?.dispose();
    // 矿车：service 回收实体后释放渲染器（与启动顺序相反）
    this.minecarts?.dispose();
    this.minecartRenderer?.dispose();
    // M8：炮塔渲染层 + 爆炸特效池（Game 装配的独立 scene 节点，不经 player.dispose 释放）
    this.turretRenderer?.dispose();
    this.projectileRenderer?.dispose();
    // v2.44：火球渲染池（实体已由上面的 dragons.dispose / entities.dispose 回收，这里只释放 scene 节点）
    this.fireballRenderer?.dispose();
    this.explosionRenderer?.dispose();
    this.explosionSprite?.dispose();
    this.fireworkRenderer?.dispose();
    this.fireworks?.dispose();
    this.power?.dispose();
    // 核弹（2026-12-22）：特效四层释放 GPU 资源 + 从 scene 移除；系统只清引信/爆炸表
    this.nukeFx?.dispose();
    this.nukeFuseFlash?.dispose();
    this.nuke?.dispose();
    this.blockHitFx?.dispose();
    this.blockCrackOverlay?.dispose();
    // v3.30 KV-9：视图模型与五个特效池
    this.carbineView?.dispose();
    this.carbineFx?.dispose();
    // v3.74：枪口特效（scene 下的火星 + camera 下的火光组，两侧都要摘）
    this.gunMuzzleFx?.dispose();
    this.stormRain?.dispose();
    this.flameSigil?.dispose();
    this.spikeFx?.dispose();
    this.fireRing?.dispose();
    this.leafFx?.dispose();
    this.fireflyFx?.dispose();
    // v3.20：Storm Lance 渲染器与蓄力环（与启动顺序相反）
    this.stormLance?.dispose();
    this.cinderFall?.dispose();
    this.frostDart?.dispose();
    this._chargeRing?.dispose();
    // v3.04：法阵贴图由 **Game 加载并持有**（渲染器只消费，不像 ignis/fireball 那样
    // 自己造纹理后 `_ownsTexture` 释放）⇒ 谁创建谁释放，不释会在换世界时泄漏。
    this._flameSigilTexture?.dispose();
    // 裂痕贴图同样由 Game 加载并持有（渲染器只消费）⇒ 谁创建谁释放
    if (this._blockCrackTextures) {
      this._blockCrackTextures.light?.dispose();
      this._blockCrackTextures.heavy?.dispose();
    }
    this.entities?.dispose();
    this.pool.dispose();
    this.renderer.dispose();
  }
}

/**
 * 把领域文件导出的纯方法对象挂回 `Game.prototype`，**逐位复刻类体方法的描述符**。
 *
 * ☠️ 不得用 `Object.assign`：① 它把方法变 enumerable（类体默认 false）；
 * ② 它会**求值源对象的 getter** —— `get uiModal()` 在原型上取不到 `_modals`，模块加载即 TypeError。
 * getter/setter 一律留在类体，这里遇到就抛错（写入前抛，无部分残留）。
 * @param {object} target
 * @param {object} methods
 */
function mixinClassMethods(target, methods) {
  for (const key of Object.getOwnPropertyNames(methods)) {
    const d = Object.getOwnPropertyDescriptor(methods, key);
    if (d.get || d.set) throw new Error(`mixin 不允许 getter/setter：${key}`);
    Object.defineProperty(target, key, {
      value: d.value, writable: true, enumerable: false, configurable: true,
    });
  }
}

mixinClassMethods(Game.prototype, debugMethods);
mixinClassMethods(Game.prototype, togglesMethods);
mixinClassMethods(Game.prototype, nukeFxMethods);
mixinClassMethods(Game.prototype, frameHudMethods);
mixinClassMethods(Game.prototype, nestsTurretsMethods);
mixinClassMethods(Game.prototype, combatMethods);
mixinClassMethods(Game.prototype, bossesMethods);
mixinClassMethods(Game.prototype, teleportMethods);
mixinClassMethods(Game.prototype, stormReflectMethods);
mixinClassMethods(Game.prototype, initRenderMethods);
mixinClassMethods(Game.prototype, initWorldMethods);
mixinClassMethods(Game.prototype, initFxMethods);
mixinClassMethods(Game.prototype, initPlayerMethods);
