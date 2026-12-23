// src/core/game/frame-hud.js — frame-hud 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, frameHudMethods)。

import { PASSIVE_SPECIES_NAMES } from '../../entities/passive/passive-config.js';
import { PASSIVE_SPAWN, findPassiveSpawnPosition, isPassiveSpawnHour } from '../../entities/passive/passive-spawner.js';
import { seededRandom } from '../../gen/noise.js';
import { isInCastleHealZone } from '../../player/castle-heal.js';
import { ambientParticleCount } from '../../render/ambient-fx-config.js';
import { FireflyFxRenderer } from '../../render/firefly-fx.js';
import { LeafFxRenderer } from '../../render/leaf-fx.js';
import { normPixelRatioMode, pixelRatioFor } from '../../render/pixel-ratio.js';
import { RainEffect } from '../../render/rain.js';
import { SUN_LIGHT_OFFSET } from '../../render/shade-params.js';
import { texelSnapOffset } from '../../render/shadow-manager.js';
import { placeCelestial } from '../../render/sky.js';
import { RAIN } from '../../render/weather.js';
import { computeExplosion } from '../../voxel/explosion.js';

export const frameHudMethods = {
  _onResize() {
  this.camera.aspect = window.innerWidth / window.innerHeight;
  this.camera.updateProjectionMatrix();
  this.renderer.setSize(window.innerWidth, window.innerHeight);
  // 分辨率档位（v2.27）：setSize 只改尺寸、不改像素比 —— 但浏览器缩放/跨屏拖动时
  // `devicePixelRatio` 会变，而清晰档的像素比是它的**值**（不是固定 1）。不减不行：
  // 拖动窗口到不同 DPI 的屏幕上时，画面会一下变糊/变锐，而面板按钮显示的仍是「清晰」。
  // ⚠️ **走 `_applyPixelRatio()` 这个唯一入口**，不在这里直调 `renderer.setPixelRatio` ——
  // 两份写入点会造成真回归（实测负向验证时发现）：`start()` 先调 `setPixelRatioMode()`
  // 应用存档档位，紧接着 `_onResize()` 用旧的直调写法把它的效果**覆盖**掉 →
  // 「删掉 `setPixelRatioMode` 里的 renderer 调用」这个缺陷会被 `_onResize` 遮住（用例仍绿）。
  // 雨滴数不在这里重建（窗口缩放不改变档位，重建雨幕只是白白换一次几何）。
  this._applyPixelRatio(this.settings.pixelRatio);
  },

  /**
 * 像素比的**唯一写入点**（v2.27）：档位 × `devicePixelRatio` → `renderer.setPixelRatio()`。
 * 三处调用方：`start()`（应用生效设置）、`_onResize()`（dpr 变了要重算）、
 * `setPixelRatioMode()`（玩家切档）。**不得在其他地方直调 `renderer.setPixelRatio`** ——
 * 两份写入点会互相覆盖，且会让「哪一处写错了」变得无法从行为上判断。
 * @param {'sharp'|'performance'} mode @returns {number} 实际生效像素比
 */
  _applyPixelRatio(mode) {
  const ratio = pixelRatioFor(normPixelRatioMode(mode), window.devicePixelRatio);
  this.renderer.setPixelRatio(ratio);
  return ratio;
  },

  /**
 * 按分辨率档重建雨效（雨滴数在 `BufferGeometry` 构造期固定）。
 * 无雨/无 rain 实例时也安全：只是重建一个不可见的雨幕，不产生任何画面/性能影响。
 * @param {'sharp'|'performance'} mode
 */
  _rebuildRain(mode) {
  if (!this.rain || !this.scene) return;
  this.rain.dispose();
  this.rain = new RainEffect(this.scene, {
    world: this.world,
    playerPos: this.player.physics.pos,
    particleCount: this.rainParticleCount(mode),
  });
  this.rain.setIntensity(this.weather.intensity);
  },

  /** 档位 → 雨滴数（唯一权威 = `RAIN` 常量，见 `render/weather.js`） */
  rainParticleCount(mode) {
  return normPixelRatioMode(mode) === 'performance'
    ? RAIN.PARTICLE_COUNT_PERFORMANCE
    : RAIN.PARTICLE_COUNT;
  },

  /**
 * 按分辨率档重建两个环境特效池（v3.26）。粒子数是 `InstancedBufferGeometry` 的容量，
 * 构造期固定 ⇒ 只能 dispose 重建（同 `_rebuildRain`）。
 *
 * ⚠️⚠️ **重建后必须重新喂一次开关**（Review Focus #1）：不喂的形态是「玩家点『性能』后
 * 落叶没了」，而 draw call / 计数 / 面板高亮全对（静默失效）。biome 门控不需重喂：
 * 新池首帧 `update` 自己算（每帧算 biome，无迟滞）。
 *
 * ⚠️ 落叶只在首次已装配时重建：resolver 为 null 时 `leafFx` 恒 null，切档不得凭空
 * 把它造出来（那会得到颜色错的中性绿叶子）。故从旧池取回 resolver 引用。
 * @param {'sharp'|'performance'} mode
 */
  _rebuildAmbientFx(mode) {
  if (!this.scene || !this.player) return;
  const pp = this.player.physics.pos;
  const voxelDayNight = this.renderWorld?.materials?.dayNight || {};
  if (this.leafFx) {
    const resolver = this.leafFx.colorResolver;
    this.leafFx.dispose();
    this.leafFx = new LeafFxRenderer({
      scene: this.scene,
      world: this.world,
      registry: this.registry,
      seed: this.seed,
      colorResolver: resolver,
      playerPos: pp,
      capacity: ambientParticleCount(mode, 'leaf'),
      skyDim: voxelDayNight.uSkyDim,
      shadowStrength: voxelDayNight.uShadowStrength,
    });
  }
  if (this.fireflyFx) {
    this.fireflyFx.dispose();
    this.fireflyFx = new FireflyFxRenderer({
      scene: this.scene,
      world: this.world,
      seed: this.seed,
      playerPos: pp,
      capacity: ambientParticleCount(mode, 'firefly'),
    });
  }
  this.setAmbientFxEnabled(this._ambientWanted);
  },

  /**
 * 打开一个模态面板（幂等：同一 owner 重复 push 不叠层）。
 *
 * ☠️☠️ **必须在这里清手臂四连挥**（2026-12-09 最终 review I1）：
 * 面板是**点击打开 / 点击关闭**的，而打开时 `exitPointerLock` 让 `mouseup` 收不到
 * ⇒ `primaryUp` 不跑；主循环又因 `uiModal` 跳过 `player.update` ⇒ `_armDigUpdate` 冻结。
 * 若清零只挂在 `Player` 的 `keydown` 守卫上，**全程零 keydown 的真实路径**上
 * `holding` 会冻在 true、`swingsDone` 残留 ⇒ 关面板后只补 1 次就删掉准心对的方块。
 * @param {string} owner 面板标识（'settings' | 'inventory'）
 */
  pushModal(owner) {
  if (!this._modals.includes(owner)) this._modals.push(owner);
  // 开面板那一刻就清零（不能等玩家按键）
  this.player?._armDigReset?.();
  },

  /**
 * 关闭一个模态面板。**只移除自己的 owner**，不误清其他面板的门控
 * （原可写布尔的竞争根因：设置面板开着时关背包会把门控一起清掉）。
 * @param {string} owner 面板标识
 */
  popModal(owner) {
  const i = this._modals.indexOf(owner);
  if (i >= 0) this._modals.splice(i, 1);
  // 关面板时再清一道（防御：其它路径开的面板 / 未来新增的入口）
  this.player?._armDigReset?.();
  },

  /**
 * 光源跟随玩家：光源放在「玩家位置 + 太阳方向 × `SUN_LIGHT_OFFSET`」，
 * target 指向玩家 → 阴影相机（±96）始终覆盖玩家周围可见几何。
 * ⚠️ 太阳方向从 `dayNight.params.sunDirection` 取（唯一权威，日夜风格/循环切换自动跟随；
 * 红线 1：不得在此写字面量方向）。
 *
 * ## `SUN_LIGHT_OFFSET` 的取值（v3.90：60 → 140）
 *
 * **原值 60 是 mc-lite Game.js:558 的原值**（本仓 v1.70 之前逐字照搬）。它同时决定两件事：
 * ① 枪 PBR 高光的方向光位置（只吃方向，不吃距离）；② **阴影相机的光平面位置**
 * —— 投影体只要比光平面更靠近太阳，就落在 `near`（0.1）之外，**整个不写深度**
 * ⇒ 那一片的影子**整块缺失**（不是变淡）。
 *
 * **实测（2026-12-11，用户报障「恶地高台的阴影中间有破损」，seed 6409090 /
 * `214.4,30.7,-540.5` / 面朝北）**：站在恶地西缘坡上、巨物在太阳那一侧（+X）时，
 * 恶地朝太阳一侧延伸到 x≈348，而光平面在 x≈292 ⇒ 那一整半被近平面裁掉。
 * 判据 = CPU 真值 DDA 对照 GPU `uShadowStrength` 1↔0 同帧 A/B：
 *
 * | 臂 | 唯一变量 | recall | `casterNearRecvIn` | 影区暗度比 | 刷新帧耗时 |
 * |---|---|---|---|---|---|
 * | base | offset 60 | 0.964 | **601** | 0.699 | 0.3ms |
 * | offset140 | offset **140** | **0.981** | **0** | 0.699 | 0.4ms |
 * | offset140far380 | 再把 far 300→380 | 0.981 | 0 | 0.699 | 0.3ms |
 * | nearNeg80 | near 0.1→−80 | 0.981 | 0 | 0.699 | 0.3ms |
 *
 * `shadowRatio` 四臂**逐位相同 0.699** ⇒ 不引入 VSM light-bleeding 回归。
 * ⚠️ **但 far 必须同步 300 → 400**（实测）：接收点深度 = `offset − (接收点 − target)·sunDir`，
 * offset 加 80 ⇒ 背太阳一侧的接收点深度同加 80（最坏机位 `maxRecvDepth` 251 → 331），
 * far=300 会被撞穿（`recvBeyondFar` **385** 个取样点）；far=400 后归零，且影区/开阔区亮度比
 * 与基线**逐位相同 0.7998**（权威与完整扫描见 `shade-params.js` 的 `SHADOW_CAMERA_FAR`）。
 *
 * ⚠️ 选 offset 而不是「near 改负值」：后者实测逐位等效，但依赖 three 的正交相机接受负 near
 * （r185.1 实测可以），那是 vendor 行为不是本仓可控的常量。
 *
 * ## ⚠️ 已知残余：140 仍不是「任意巨物都够」
 *
 * offset 只能把光平面往太阳侧推固定的距离。占地比 `140 × sunDir.x` 更远的结构
 * （恶地占地直径 164，本机位下刚好够）仍会被近平面裁掉。同类缺陷的通用解是
 * 「按当前视距内朝太阳方向最远的投影体动态定 offset」，代价是每帧扫世界 + 现有
 * 「移动超 5 格才重定位」的节流失效 —— 本轮不做，见 roadmap v3.90 的残余条目。
 *
 * v1.47 纹素对齐（texel snapping，有意偏离 mc-lite —— 它无连续日夜循环且无此机制）：
 * 阴影相机 ±96 / 贴图 2560²（2026-12-11 用户裁定；原 1024²）→ 每纹素 ≈ 0.075 格（原 0.188 格）；
 * 相机连续跟随玩家时世界相对纹素网格
 * 错位分数纹素 → 影子边缘随移动抖动（用户实玩可察觉）。把相机中心吸附到纹素边界后
 * 网格只按整纹素步进 → 影子稳定。texelSize 从实际配置读（红线 1：不写字面量）。
 * ⚠️ **载荷性**：偏移必须**同时**加到 position 与 target —— 两者之差平行于相机 Z 轴，
 * 加同一向量方向严格不变；只加一个会改「position − target」→ 枪 PBR 高光漂移。
 * 故本方法不受 `castShadow` 门控（关阴影时枪的高光仍须跟随日夜，见构造处注释）。
 */
  _updateSunPosition() {
  if (!this.player) return; // 防御：帧循环里 player 必然已建，判空成本为零
  const p = this.player.physics.pos;
  const dir = this.dayNight.params.sunDirection; // 已归一化（DayNight.get params）
  this._lastSunDir = dir; // 两条重定位路径统一维护门控快照（口径一致）
  const cam = this.sunLight.shadow.camera;
  const texelSize = (cam.right - cam.left) / this.sunLight.shadow.mapSize.width;
  const off = texelSnapOffset([p.x, p.y, p.z], dir, texelSize);
  const D = SUN_LIGHT_OFFSET;
  this.sunLight.position.set(p.x + off[0] + dir[0] * D, p.y + off[1] + dir[1] * D, p.z + off[2] + dir[2] * D);
  this.sunLight.target.position.set(p.x + off[0], p.y + off[1], p.z + off[2]);
  },

  /**
 * 日轮/月轮跟随（v1.58）。位置跟随相机（而非玩家）—— sprite 在相机附近漂浮，
 * 相机因 StepLift/视角晃动产生的微小位移用玩家位置跟不上，会看到 sprite 相对视野漂移。
 *
 * ⚠️ **不得每帧调**：调用点是 `_updateSunPosition()` 的两个触发点（移动超 5 格 /
 * 太阳方向过 0.5° 门控）。每帧调等于白付两次 `dayNight.params`（它每次新分配 2 个小对象）
 * ——与 SUN_DIR_GATE_DEG 门控要消除的就是同一笔派开销。
 *
 * ⚠️ 可见性来自 `dayNight.params.moonVisible`（风格数据）：三套风格里**太阳全是 false**
 * —— `skyBox4` 贴图本身烘焙了太阳光晕，再画一个会变成两个太阳（mc-lite 同口径，
 * 它的 sunVisible 也全是 false）。改一个字段就能打开。
 */
  _updateCelestial() {
  if (!this.sky || !this.player) return; // ?skybox=0 / 加载失败 → 无 sprite 可跟
  const p = this.dayNight.params;
  placeCelestial(this.sky.sunSprite, this.camera, p.sunDirection, 28);
  placeCelestial(this.sky.moonSprite, this.camera, p.moonDirection, p.moonSize);
  this.sky.sunSprite.visible = p.sunVisible === true;
  this.sky.moonSprite.visible = p.moonVisible === true;
  },

  // ---- M4 公开 API（Playwright 与 UI 都走这些方法，委派给同一控制器，不复制玩法逻辑）----

  /**
 * v3.30 KV-9：弹壳落地高度探针（渲染层不查体素，由装配层给）。
 *
 * 从 `fromY` 往下找第一个**实心**方块的顶面（同 `rain._resolveRainMinY` 的语义，
 * 但这里只找 8 格 —— 弹壳不会被抛到很高，深扫是白付成本）。
 * ⚠️ 未加载列 / 扫不到 → null（弹壳继续下落直到寿命结束，仍可见）。
 *
 * @param {number} x @param {number} z @param {number} fromY
 * @returns {number|null} 地面顶面世界 y
 */
  _carbineGroundAt(x, z, fromY) {
  const top = Math.floor(fromY);
  for (let y = top; y >= top - 8; y--) {
    if (this.world.isSolid(x, y, z)) return y + 1;
  }
  return null;
  },

  /**
 * v3.30 KV-9：hit stop（命中瞬间的时间减速）。
 *
 * 上游 `G.hitstop(s)` = `hitstopT = max(hitstopT, s)`，帧循环里
 * `if (hitstopT > 0) { hitstopT -= realDt; dt = realDt * 0.06; }`。
 *
 * ⚠️ **只缩放玩法 dt，不缩放渲染/音频/UI**：上游同口径（它也只改 dt）。
 * 把渲染也冻住会让画面真的卡住（读作掉帧而不是「打击感」）。
 * ⚠️ **取 max 而不是累加**：连射时多次命中不得叠成好几秒的冻帧。
 *
 * @param {number} seconds
 */
  hitstop(seconds) {
  if (!(seconds > 0)) return;
  this._hitstopT = Math.max(this._hitstopT, seconds);
  },

  /**
 * v3.30 KV-9：镜头震动（trauma 模型，上游 `G.shake(a)`）。
 *
 * 上游：`trauma = min(1, trauma + a)`，每帧 `trauma -= dt*1.7`，
 * 相机偏移幅度 ∝ `trauma²`（平方 ⇒ 小震动很轻、大震动明显）。
 * 噪声是三个不同频率的双正弦叠加（上游 `n(s)`）—— 不是白噪（白噪读作抖而不是晃）。
 *
 * @param {number} amount
 */
  shake(amount) {
  if (!(amount > 0)) return;
  this._trauma = Math.min(1, this._trauma + amount);
  },

  /**
 * v3.30 KV-9：镜头震动（上游 player.js 的 applyCamera 震动段逐字）。
 *
 * 幅度 ∝ trauma²（平方 ⇒ 小震动很轻、大震动明显），噪声是三个不同频率的
 * 双正弦叠加（上游 n(s) = sin(t*s*1.3+s)*0.6 + sin(t*s*2.9+s*3.1)*0.4）——
 * **不是白噪声**：白噪读作「抖」而不是「晃」。
 *
 * ⚠️ **必须叠在 player.update 写好的相机姿态之后、用局部轴**（同 viewBob 的口径）：
 * 先把 roll 加进 this.yaw 会把视角的水平方向一起转 ⇒ 玩家撞向侧面。
 * ⚠️ **全量重写不安全**：本方法只做增量 rotate/translate，而 player.update 每帧
 * 全量 set 相机姿态 ⇒ 增量天然不累积（同 viewBob 的既有做法）。
 * ⚠️ trauma=0 时**零操作**（不进任何三角函数）—— 常态零成本。
 *
 * @param {number} nowMs
 */
  _applyCarbineShake(nowMs) {
  const tr = this._trauma;
  if (!(tr > 0)) return;
  const sh = tr * tr;
  const t = nowMs / 1000;
  const n = (s) => Math.sin(t * s * 1.3 + s) * 0.6 + Math.sin(t * s * 2.9 + s * 3.1) * 0.4;
  const cam = this.camera;
  // 上游：pitch/yaw 各 0.035、roll 0.03、眼高 0.02（弧度 / 格）
  cam.rotateX(n(37) * sh * 0.035);
  cam.rotateY(n(43) * sh * 0.035);
  cam.rotateZ(n(53) * sh * 0.03);
  cam.position.y += n(31) * sh * 0.02;
  },

  _syncRainSound() {
  const am = this.audioManager;
  if (!am) return;
  const intensity = this.weather?.intensity ?? 0;
  if (intensity > 0) am.playLoop('rain', RAIN.SOUND_VOLUME * intensity);
  else am.stopLoop('rain');
  },

  /**
 * 回城回血（用户 2026-11-28）。
 *
 * ## 语义
 *
 * 玩家站在 **City 中心的城堡**范围内（`castle-heal.js` 的方形 footprint，中心 = 出生点）
 * 时，每 100ms 回 1 格（= 半颗心）直到满血；离开范围立刻停、满血也停。
 *
 * ## 为什么中心用 `spawnX/spawnZ` 而不是重新查 layout
 *
 * `castle` 在 `buildCityLayout` 里是**固定在 City 中心的唯一 placement**
 *（`city-layout.js:463`），而 `spawnX/spawnZ` 就来自 `getCitySpawnPoint(city)`
 *（`city.layout.js:568`）——**同一个点**，已有 spec 钉住
 *（`tests/city-visual.spec.mjs:56`：castle 落点 === spawnX/spawnZ）。
 * 再查一次 layout 就是第二份权威（红线 1），而且 `buildCityLayout` 实测 10~12ms。
 *
 * ## 三条口径（都是有对错可言的）
 *
 * 1. **只看水平距离，不看 y**：玩家在城墙上、屋顶上、地下室里都算「回到了城堡」。
 *    若把 y 纳入，站在二楼就会静默失去回血（城堡中心列最高方块实测 y=21、整体到 y=74）。
 * 2. **离开不减血**：回血只是「不继续回」，永远不会因为走出城而掉血。
 * 3. **满血也把推进器复位**：否则站在城堡里满血待很久，出去挨一刀再回来，
 *    累积的时间还在 ⇒ 一回去就瞬间回一格（用户要的是可见的逐格过程）。
 *
 * ## 为什么写在这里而不是 `player.update` 里
 *
 * `player.update` 按秒推进物理/输入，**不持有** `performance.now()` 基准（它拿 `dt`）；
 * 而回血必须按**绝对时间**推进（每 100ms 一格，不能拿被 hitstop 缩放过的 `dt`）。
 * 与 `_damagePlayer` 同一层（帧循环里的玩法结算段），也保证两个方向的血量写入相邻：
 * 扣血与回血各有一个入口，都不散落到子系统里。
 *
 * @param {number} nowMs 帧循环的 `performance.now()` 基准（调用方透传）
 * @returns {number} 本帧结束时的血量（格）
 */
  _updateCastleHeal(nowMs) {
  const pos = this.player?.physics?.pos;
  // 防御：`pos` 缺失（构造期/测试桩）时不回血也不报错 —— 同 `_damagePlayer` 的 `?.` 口径
  if (!pos) return this.player?.health ?? 0;
  const inZone = isInCastleHealZone(pos.x, pos.z, { x: this.spawnX, z: this.spawnZ });
  this.player.health = this._castleHeal.advance({
    health: this.player.health, inZone, nowMs,
  });
  // 绿边跟随推进器的 active（离开城堡/满血时内部 reset 会让它转 false）
  if (this._castleHeal.active) this._healGlow?.show(nowMs);
  else this._healGlow?.reset();
  return this.player.health;
  },

  /**
 * 是否在城堡回血范围内（只读查询，供面板/调试/spec 断言）。
 * **不推进回血** —— 推进唯一发生在 `_updateCastleHeal`。
 * @returns {boolean}
 */
  isInCastleHealZone() {
  const pos = this.player?.physics?.pos;
  if (!pos) return false;
  return isInCastleHealZone(pos.x, pos.z, { x: this.spawnX, z: this.spawnZ });
  },

  /**
 * 帧循环内判定弹丸（放在 `entities.update` 之后 —— 位置已推进，本方法只判定与 despawn）。
 *
 * ⚠️ **推进不能做两遍**（红线 1：同一事实的两个副本）。位置推进已由
 * `projectileDefinition.update` 经 `entities.update(dt, {world})` 驱动；本方法**只调
 * `judgeProjectile`（纯谓词）+ despawn**，不得再写 state —— 两处推进会让弹丸速度翻倍
 * （与丧尸「两处物理会让丧尸推进两遍」同一类缺陷）。
 * `judgeProjectile` 内部用 `from = position − direction×stepLen` 还原本步穿越的线段，
 * 故即便只拿到步后位置也能判定正确区间。
 */
  /**
 * 被动生物编排 + 自然刷怪（批次二）。
 *
 * 刷怪内部 1Hz 节流（未到期直接 return，照迷你地图手法）。
 * ⚠️ **满额也写回时钟**（照 nest-controller）：否则满额时每帧重试搜索。
 * ⚠️ **attempt 只在真的产出一只后推进**：否则满额那拍空转推进，恢复后节律错乱。
 *
 * @param {number} dt @param {number} nowMs @param {number[]} playerPos
 */
  _updatePassives(dt, nowMs, playerPos) {
  if (!this.passives) return;
  this.passives.update(dt, { playerPosition: playerPos, nowMs });
  const S = PASSIVE_SPAWN;
  if (nowMs - this._passiveSpawnAt < S.intervalMs) return;
  this._passiveSpawnAt = nowMs;
  // 白天门（不读 skylight —— 恒 15 零判别力，见 passive-spawner 文件头）
  const hour = this.dayNight?.hour;
  if (!isPassiveSpawnHour(hour)) return;
  if (this.passives.count() >= this.passives.maxAlive) return;
  const species = PASSIVE_SPECIES_NAMES;
  for (let i = 0; i < S.tries; i++) {
    const pos = findPassiveSpawnPosition(
      this.world, this.registry, playerPos, this.seed, this._passiveSpawnAttempt + i,
    );
    if (!pos) continue;
    const pick = species[Math.floor(seededRandom(this._passiveSpawnAttempt, i, this.seed + 9200) * species.length)];
    if (this.passives.spawn(pos, { species: pick }) !== null) {
      this._passiveSpawnAttempt += S.tries;
      return;
    }
  }
  },

  /**
 * 苦力怕自爆（批次二 Task 5）。
 *
 * ⚠️ **走 computeExplosion + _applyExplosion，不走 explodeTnt**（同火球口径）：
 * explodeTnt 的 `_ignitingTnt` 以格坐标为键、语义是「该 TNT 格已引爆」，
 * 苦力怕的格不是 TNT ⇒ 走它会把键永久留下，之后同格放 TNT 静默不爆。
 *
 * ⚠️ 爆炸口径**复用既有 TNT**（3×3×3 破坏 + 5×5×5 连锁），不单独标定 power=3。
 * 这是我的决定（最省且与既有去重/伤害分发一致）；若实玩觉得太大再单独标定。
 *
 * @param {number[]} pos 苦力怕脚底位置
 */
  _creeperExplode(pos) {
  const center = [Math.floor(pos[0]), Math.floor(pos[1]), Math.floor(pos[2])];
  const result = computeExplosion({ world: this.world, registry: this.registry, center });
  this._applyExplosion(result);
  },
};
