// src/core/game/init-fx.js — start() 的 D1/D2 段（逐字拆自 core/game.js）。
// 段间传值走参数 + 返回值（spec §4.2）；帧循环仍内联在 start() 里。

import { getCitySpawnPoint } from '../../gen/structures/city-layout.js';
import { computeEnclaveZone } from '../../gen/structures/enclave-zone.js';
import { SHALLOW_TARN_OUTER_RADIUS, computeShallowTarnAnchor } from '../../gen/structures/shallow-water-tarns.js';
import { createAtlasColorResolver } from '../../render/block-color.js';
import { BlockCrackOverlay } from '../../render/block-crack.js';
import { BlockHitFxRenderer } from '../../render/block-hit-fx.js';
import { CinderFallRenderer } from '../../render/cinder-fall-renderer.js';
import { ExplosionRenderer } from '../../render/explosion-renderer.js';
import { ExplosionSpriteRenderer } from '../../render/explosion-sprite.js';
import { FireRingRenderer } from '../../render/fire-ring-renderer.js';
import { FIREWORK_PAIRS, FIREWORK_TYPES } from '../../render/firework-fx-config.js';
import { FireworkFxRenderer } from '../../render/firework-fx.js';
import { FlameSigilRenderer } from '../../render/flame-sigil.js';
import { FrostDartRenderer } from '../../render/frost-dart-renderer.js';
import { NukeFuseFlashOverlay } from '../../render/nuke-fuse-flash.js';
import { NukeFxRenderer } from '../../render/nuke-fx.js';
import { SpikeFxRenderer } from '../../render/spike-fx.js';
import { StormLanceRenderer } from '../../render/storm-lance-renderer.js';
import { FireworkSystem } from '../firework-system.js';
import { NukeSystem } from '../nuke-system.js';
import { PowerSystem } from '../power-system.js';
import { resourceUrl } from '../resource-url.js';

export const initFxMethods = {
  _initFxPools() {
    this.canTntDestroyBlocks = false;
    /**
     * 引爆去重集合（**单一权威在此**，不在 player 侧）。三条引爆路径（左键 / 枪击 / 连锁到期）
     * 共用它 —— 防止连锁回环把同一格引爆两次（A↔B 相距 ≤2 的 TNT 会永久互爆）。
     * @type {Set<string>}
     */
    this._ignitingTnt = new Set();
    /** 连锁引爆队列：Array<{x,y,z,dueAt}>，dueAt 是 `performance.now()` 基准（禁止 Date.now()） */
    this._tntChain = [];
    /**
     * 「已排期、尚未引爆」的格键集合（v2.97）。
     * ⚠️ **不能合并进 `_ignitingTnt`**：后者的语义是「引爆进行中」，在 `explodeTnt` 出口就
     * 无条件释放（否则键残留 → 该格以后永远炸不掉）。而排期项要活到 500~1100ms 后真正引爆。
     * ⚠️ **也不能用「扫 `_tntChain` 查重」代替**：`_updateTntChain` 在逐项引爆前把本帧到期的项
     * **整批**从队列里抽走 ⇒ 同批两项互相看不见，去重失效（v2.97 实测：三连仍重复入队，
     * 多出一次幽灵爆炸 —— `exploded` 计数 4 而非 3）。
     * @type {Set<string>}
     */
    this._tntScheduled = new Set();
    /** 爆炸计数（只读测试钩子） */
    this._tntExploded = 0;
    /** 爆炸球体特效池（独立 InstancedMesh；无活跃实例时 visible=false） */
    this.explosionRenderer = new ExplosionRenderer({ scene: this.scene });
    /**
     * 爆炸序列帧 billboard 池（mc-lite `ParticleSystem.spawnExplosionEffect` 层）。
     * 与球体扩张层**同时触发** —— mc-lite `World.js:1296 spawnExplosionParticles` 就是
     * 两层叠加（billboard 为主、球体「作为底层增强」）。空闲 slot `visible=false`
     * → draw call 基线不变（`three.webgpu.js:62263` 首行 early return）。
     */
    this.explosionSprite = new ExplosionSpriteRenderer({
      scene: this.scene, texture: this._explosionSpriteTexture,
    });
    // ---- 核爆蘑菇云（2026-12-22）----
    // 四个 mesh：闪光球 / 火球壳 / 地面冲击环 / 烟粒池（柱 + 帽）。空闲全部 `visible=false`
    // ⇒ draw call 回基线、不进透明排序列表（不干扰水面绘制顺序不变式）。
    // ⚠️ **构造顺序无关**（`_detonateNuke` 用 `?.` 调它），但放在爆炸特效旁便于对照。
    this.nukeFx = new NukeFxRenderer({ scene: this.scene });
    // 引信期方块本体红闪（2026-12-22 用户：「一秒闪烁一次，直到爆炸」）。
    // 多槽叠加 mesh（照 block-crack 手法）—— 不碰 mesher、不写世界、不落盘。
    this.nukeFuseFlash = new NukeFuseFlashOverlay({ scene: this.scene });

    // ---- 烟花方块（2026-12-06 用户）----
    // 粒子池（环形缓冲；空闲 visible=false）+ 发射系统（节拍 / 火箭升空 / 碰撞即爆）。
    // ⚠️ **构造顺序**：先 renderer 后 system —— system 的回调闭包引用 renderer，
    //   反序会在「已创建但未赋值」的窗口里读到 undefined（同丧尸 renderer/service 的理由）。
    this.fireworkRenderer = new FireworkFxRenderer({ scene: this.scene });
    this.fireworks = new FireworkSystem({
      world: this.world,
      registry: this.registry,
      editor: this.editor,
      /** 发射瞬间的一发（音效入口，见 `_onFireworkLaunch`）。 */
      onLaunch: (x, y, z) => this._onFireworkLaunch(x, y, z),
      onTrail: (x, y, z, life) => this.fireworkRenderer.trail(x, y, z, life),
      onBurst: (x, y, z, type, pair) => this._onFireworkBurst(x, y, z, type, pair),
    });
    this.fireworks.setPalette(FIREWORK_TYPES, FIREWORK_PAIRS);

    // ---- 开关与引线（2026-12-16）----
    // 通电网络结算服务：订阅 block-changed、BFS 求通电集合、写引线 off/on、
    // 烟花方块电平（turnOn/turnOff）、TNT 上升沿入队（由 `_updatePower` 消费）。
    // 必须在 `this.fireworks` 之后构造（构造函数引用它）。
    this.power = new PowerSystem({
      world: this.world,
      registry: this.registry,
      editor: this.editor,
      fireworks: this.fireworks,
      // 矿车是实体不是方块（同构层读不到）：按格位查实体 id（2026-12-27 arm 末端）。
      getCartIdAt: (x, y, z) => this.minecarts?.carAt(x, y, z)?.id ?? null,
    });

    // ---- 核弹（2026-12-22）----
    // 引信表 + 分帧破坏游标 + 引爆数据层。**数据层只写世界**（红线 1：只走 editor），
    // 特效 / 伤害 / 音效 / 震屏在装配层回调 `_detonateNuke` 里做（职责单向）。
    // ⚠️ **引信与爆炸进度是纯运行时瞬态，不落盘**（同 TNT 连锁队列）。
    this.nuke = new NukeSystem({
      world: this.world,
      registry: this.registry,
      editor: this.editor,
      onTick: (x, y, z, progress) => this._onNukeTick(x, y, z, progress),
      onDetonate: (x, y, z, nowMs) => this._detonateNuke(x, y, z, nowMs),
    });
  },

  async _initSpecialSystems(hadMeta) {
    let blockColorResolver = null;
    try {
      blockColorResolver = createAtlasColorResolver({
        texture: this._atlasTexture, atlasMeta: await (await fetch(resourceUrl('assets/atlas.json'))).json(),
      });
    } catch (e) {
      console.warn('[game] 命中特效取色失败，退回中性灰：', e);
    }
    this.blockHitFx = new BlockHitFxRenderer({
      scene: this.scene,
      colorResolver: blockColorResolver,
      // 方块名来自 registry —— 「块 id → 名字」的唯一权威（红线 1）
      blockNameOf: (id) => this.registry.nameOf(id),
    });
    // 2026-12-11：徒手四连挥裂痕叠加（两档，空闲 visible=false → 0 draw call）。
    // 贴图缺失时跳过装配（置 null）—— 注入的回调一律 `?.` 调用，不阻断玩法。
    this.blockCrackOverlay = this._blockCrackTextures
      ? new BlockCrackOverlay({ scene: this.scene, textures: this._blockCrackTextures })
      : null;

    // v3.04：焰魔举盾砸击的地面火焰法阵（原版 Flame_Strike_Entity 的视觉层）。
    // ⚠️ 贴图缺失时**跳过装配**（置 null）—— 下游一律 `?.` 调用，
    // 不拿空贴图建一个永远看不见却占 draw call 的池。
    this.flameSigil = this._flameSigilTexture
      ? new FlameSigilRenderer({ scene: this.scene, texture: this._flameSigilTexture })
      : null;

    // v3.06：焰魔尖刺攻击的火焰尖锥（程序化几何）。
    // 原版无尖刺素材（它是把地面方块整块掀飞），本仓新建几何 —— 用户裁定「火焰尖锥」。
    // v3.23：同一渲染器另带**破土火星 + 上浮余烬**两个 GPU 粒子池（共 3 个 mesh）。
    // v3.24：锥面挂**剑纹**（用户 2026-11-20）—— 直接复用已加载的焰魔贴图，零新增资源。
    // v3.27：几何换成**焰魔宝剑的剑身**（从产物抽两盒立起来，露出 1.6 格、护手全埋），
    //   贴图**原色直采**（剑身 UV 六面实测 100% 不透明）；落点扩成**五向各 6 根 = 30 根**半圆阵列。
    //   ⚠️ `asset` 缺失时退回锥体（形状退化）但**阵列不回落** —— 两者可分辨。
    //   ⚠️ 贴图在 `ignisRenderer.loadTexture()` 里加载，而它**在本行之前**完成（同段上方）⇒
    //   这里能拿到已加载的实例。加载失败时 `ignisRenderer === null` ⇒ 传 null ⇒
    //   退回纯色（尖刺不应因贴图缺失而整体消失）。
    this.spikeFx = new SpikeFxRenderer({
      scene: this.scene,
      texture: this.ignisRenderer?.texture ?? null,
      asset: this._ignisAsset ?? null,
    });

    // v3.22：持盾冲撞 / 举盾砸击的**扩散火圈**（程序化几何 + TSL，零贴图依赖 ⇒ 恒装配）。
    // 用户 2026-11-20：「把地上扬起的碎石块的特效改为扩散火圈……以焰魔为中心」。
    // 空闲时全部 mesh visible=false ⇒ 0 draw call，bench 冻结基线逐位不变。
    this.fireRing = new FireRingRenderer({ scene: this.scene });

    // v3.20：持剑蓄力大招 Storm Lance（程序化几何 + TSL，**零贴图依赖** ⇒ 恒装配）。
    // 单槽：总视觉时长 1.773s < 蓄力 2.0s ⇒ 两道闪电不可能重叠（推导见渲染器文件头）。
    // 空闲时七个 mesh 全部 visible=false ⇒ 0 draw call，bench 冻结基线逐位不变。
    this.stormLance = new StormLanceRenderer({ scene: this.scene });

    // 2026-12-23：战锤蓄力大招「飞冰」（单槽；程序化几何 + TSL + 星芒 canvas 贴图）。
    // `onImpact` 由装配层给：到达落点那一帧撒碎冰 + 播落点音（渲染器不持有音频/碎块池）。
    this.frostDart = new FrostDartRenderer({
      scene: this.scene,
      onImpact: (info) => this._onFrostDartImpact(info),
    });

    // v3.21：第三秒大招 Cinder Fall（程序化岩石 + 火球式光晕，**零新增贴图** ⇒ 恒装配）。
    // 岩石是实体池（可多发在飞），落点特效单槽（最长视觉 2.611s < 最小间隔 3.0s）。
    // 空闲时四个 mesh 全部 visible=false ⇒ 0 draw call。
    this.cinderFall = new CinderFallRenderer({ scene: this.scene });

    // 出生点（mc-lite 语义：优先 City 中心出生，保证出生即见城市天际线，§7 M2 验收）
    const regionLayout = await this.scheduler.structureIndex.waitForRegion(0, 0);
    // 水面遮罩的城市门控 bounds（城市全世界唯一，固定 region [0,0]）。
    // 城市把地面压平到接近海平面 → 若不关掉水面平面，玩家在城市里下挖 2 格就会
    // 挖出一汪假水（洞底顶面降到 -2，低于水面平面 -1.5）。判据见 render/ocean-mask.js。
    this.ocean.setCityBounds(regionLayout.city);
    // 浅水高台的湖盆（v2.14）：湖底被整形压到 `SEA_Y-1`，而水域遮罩读的是
    // `generateHeight`（自然地形，没变）→ 不接这一项的话湖面上只剩体素水的
    // **静态顶面**（无波纹），用户报告的「波纹没盖全」就是这个。
    // 锚点来自 `computeShallowTarnAnchor` 的 seed 缓存（与 layout 层同一份，红线 1），
    // 不建第二份落点副本。
    //
    // ⚠️ **v2.15：半径用 `SHALLOW_TARN_OUTER_RADIUS`（整形区最大半径），不是湖半径**。
    // 理由：① 湖岸已不是圆，在 TSL 里重算谐波必然是第二份实现（会与 JS 漂移）；
    // ② 放大到整形区是**零风险**的 —— 整形区内干燥列的地表恒 ≥ `SEA_Y`（顶面 ≥ -1 >
    // 平面 -1.5），平面被深度测试遮掉；淹水列的体素水面顶面正好也是 -1.5。
    // ③ 接壤水系的水下方坡落在湖缘外 3.5 格之外，不放大就会只剩体素水顶面。
    const shallowTarn = computeShallowTarnAnchor(this.seed);
    this.ocean.setLakeCircle(shallowTarn
      ? { cx: shallowTarn.wx, cz: shallowTarn.wz, radius: SHALLOW_TARN_OUTER_RADIUS }
      : null);
    // 山地飞地：圆内是海，同样无条件渲染水面平面（复用湖圆门控，不需高度图纹理）。
    // ⚠️ 半径走 zone.radius（= ENCLAVE_RADIUS），不写字面量（红线 1）。
    const enclaveZone = computeEnclaveZone(this.seed);
    // ⚠️ 必须带 shore（岸线谐波）—— 岸线不规则后 GPU 侧要用它算局部半径，
    // 只喂 radius 会让水面按正圆判而陆地按不规则岸线 ⇒ 两者错开（红线 1）。
    this.ocean.setEnclaveCircle(enclaveZone
      ? { cx: enclaveZone.cx, cz: enclaveZone.cz, radius: enclaveZone.radius, shore: enclaveZone.shore }
      : null);
    const citySpawn = getCitySpawnPoint(regionLayout.city);
    this.spawnX = citySpawn.x; this.spawnZ = citySpawn.z;
    if (!hadMeta) {
      await this.persistence.saveMeta({ seed: this.seed, spawn: [this.spawnX, this.spawnZ], blockFp: this.registry.fingerprint(), blockCount: this.registry.count, savedAt: Date.now() });
    }
    return { blockColorResolver };
  },
};
