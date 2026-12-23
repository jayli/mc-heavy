// src/core/game/storm-reflect.js — storm-reflect 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, stormReflectMethods)。

import { WATER_LEVEL_OFFSET } from '../../render/ocean.js';
import { PUDDLE_RELIEF_UNIFORMS } from '../../render/puddle-reflect.js';
import { puddleBlurClamp, puddleReliefClamp, puddleSoftWeightAt } from '../../render/puddle-relief-config.js';
import { RainShelterMap } from '../../render/rain-shelter-map.js';
import { uploadShelterTexture } from '../../render/rain-shelter-texture.js';
import { rainWetGround } from '../../render/rain-shelter.js';
import { STORM_AUDIO } from '../../render/storm-rain-config.js';
import { StormRain } from '../../render/storm-rain.js';
import { REFLECT_DISTORT, REFLECT_GRAZE, REFLECT_HEIGHT_FULL, REFLECT_HEIGHT_ZERO, REFLECT_MIP_LEVEL, REFLECT_RESOLUTION_SCALE, REFLECT_STRENGTH, REFLECT_TINT, reflectHeightFade, reflectVisible } from '../../render/water-reflect-config.js';
import { WET_STRENGTH_MAX } from '../../render/wet-surface-config.js';
import * as THREE from 'three';

export const stormReflectMethods = {
  /**
   * 水面倒影的反射 pass（v3.17）—— **主 `renderer.render()` 之前的唯一调用点**。
   *
   * ## 为什么在这里而不是让节点自动触发
   * 见 `ocean.js` 反射段的载荷性约束：reflector 自动触发时会在 transparent 队列末尾跑，
   * 而 BatchedMesh 的 instance 索引走 GPU 纹理、一帧内最后一次写入胜出 ⇒ 主画面天空被撕碎。
   *
   * ## 三道成本门（用户口径「几乎不影响性能」）
   *   ① **开关**：`?reflect=0` / 面板关掉 → 直接 return（零开销）；
   *   ② **可见性**：相机在水下 / 抬头看天 → 跳过（`reflectVisible`，纯函数可单测）；
   *   ③ **节流**：每 N 帧刷一次（`ReflectScheduler`）—— 这是成本主杠杆，
   *      实测 vd16 每帧 +0.93ms → 每 2 帧 +0.36ms。
   *
   * ⚠️ **第一人称手臂/武器必须临时隐身**：它们挂在 camera 下，反射用的是镜像虚拟相机
   * ⇒ 不藏的话水里会出现一条巨大手臂倒影。恢复在 `ocean.renderReflection` 的 finally 里。
   */
  _renderWaterReflection() {
    if (!this._reflectEnabled || !this.ocean || !this.player) return;
    const cam = this.camera;
    // 前向 y 分量：与 `player.js` 的相机姿态同口径（局部 −Z 经 camera 世界旋转）。
    // ⚠️ 用 `getWorldDirection` 而不是读 `camera.rotation.x`：后者在 yaw=π 时是等价表示，
    // 直读 pitch 会得出反向结论（AGENTS.md 已记的「判相机歪头读基向量」同一条教训）。
    const fwd = this._reflectForward || (this._reflectForward = new THREE.Vector3());
    cam.getWorldDirection(fwd);
    const halfFov = (cam.fov * Math.PI / 180) / 2;
    const visible = reflectVisible(cam.position.y, WATER_LEVEL_OFFSET, fwd.y, halfFov);
    // 高度衰减（v3.17b）—— **兼任性能门**：飞到 REFLECT_HEIGHT_ZERO 之上时 fade=0，
    // 此时整个反射 pass 不跑（而不是「跑了再把强度乘 0」—— 后者白付全部成本）。
    // ⚠️ **uniform 必须先写再判门**：否则飞高时 uniform 停在旧值（比如 0.6），
    // 水面仍混着 60% 的**旧 RT**（冻在低空那一帧的画面）—— 比「倒影不衰减」更坏。
    const fade = reflectHeightFade(cam.position.y, WATER_LEVEL_OFFSET,
      this._reflectHeightFull, this._reflectHeightZero);
    if (this.ocean.uReflectHeightFade) this.ocean.uReflectHeightFade.value = fade;
    if (!this.reflectScheduler.tick(visible && fade > 0.001)) return;
    const hidden = this._reflectHidden || (this._reflectHidden = []);
    hidden.length = 0;
    if (this.viewArm?.mesh) hidden.push(this.viewArm.mesh);
    // 镐子同理 —— 不隐的话水里会出现一把巨大的镐子。
    if (this.pickaxeView?.mesh) hidden.push(this.pickaxeView.mesh);
    if (this.maceView?.mesh) hidden.push(this.maceView.mesh);
    if (this.viewWeapon?.node) hidden.push(this.viewWeapon.node);
    // v3.20：闪电的七个 mesh 也隐掉 —— 反射 pass 的成本主杠杆是 draw call 数（v3.17 实测），
    // 多 7 个是白付；且 additive 特效在镜像相机下的观感未标定。与第一人称物件同手法。
    if (this.stormLance) hidden.push(...this.stormLance.meshes);
    // v3.21：岩石与落点特效同理（四个 mesh）—— 反射 pass 的成本主杠杆是 draw call 数。
    if (this.cinderFall) hidden.push(...this.cinderFall.meshes);
    // 2026-12-23：战锤飞冰的四个 mesh 同理。
    if (this.frostDart) hidden.push(...this.frostDart.meshes);
    // v3.22：焰魔火圈同理（环 + 火星）—— 反射 pass 的成本主杠杆是 draw call 数。
    if (this.fireRing) hidden.push(...this.fireRing.meshes);
    // v3.23：尖锥 + 破土火星 + 余烬同理（三个 mesh）。
    if (this.spikeFx) hidden.push(...this.spikeFx.meshes);
    // v3.72：挥刀轨迹刀光同理（逐焰魔一个 mesh）。
    if (this.bladeSweep) hidden.push(...this.bladeSweep.meshes);
    // v3.26：落叶与萤火虫同理（各一个 mesh）—— 反射 pass 的成本主杠杆是 draw call 数。
    if (this.leafFx) hidden.push(...this.leafFx.meshes);
    if (this.fireflyFx) hidden.push(...this.fireflyFx.meshes);
    // 2026-12-11：挖块裂痕叠加同理（透明叠加在镜像相机下观感未标定，且省 draw call）
    if (this.blockCrackOverlay?.mesh) hidden.push(this.blockCrackOverlay.mesh);
    // v3.30：KV-9 的五个特效池同理（反射 pass 的成本主杠杆是 draw call 数）。
    // ⚠️ 视图模型也要隐：它挂在 camera 下，不隐的话水里会出现一条巨大的枪。
    if (this.carbineFx) hidden.push(...this.carbineFx.meshes);
    if (this.carbineView?.mounted) hidden.push(this.carbineView.root);
    // v3.74：手枪/加特林的枪口火光与火星同理 —— 火光挂在 camera 下，
    // 不隐的话水里会出现一团巨大的枪口火。
    if (this.gunMuzzleFx) hidden.push(...this.gunMuzzleFx.meshes);
    // 2026-12-15：炮塔枪口火光同理（世界特效也要隐 —— 否则反射 pass 多付 draw call，
    // 且镜像相机下 additive/透明特效的观感未标定）。
    if (this.turretMuzzleFx) hidden.push(...this.turretMuzzleFx.meshes);
    // 核弹（2026-12-22）：蘑菇云四层同理（世界特效也要隐 —— 反射 pass 的成本主杠杆是 draw call 数，
    // 且镜像相机下 additive/透明特效的观感未标定）。空闲时四层 visible=false，零成本。
    if (this.nukeFx) hidden.push(...this.nukeFx.meshes);
    // 引信红闪叠加层同理（2026-12-22）：它是透明叠加 mesh，不隐会在倒影里出红方块。
    // 空闲时全槽 visible=false，零成本。
    if (this.nukeFuseFlash) hidden.push(...this.nukeFuseFlash.meshes());
    // v3.30：雨丝与水花同理（additive 粒子在镜像相机下的观感未标定，且省 draw call）
    if (this.stormRain) hidden.push(...this.stormRain.meshes);
    // ⚠️ 套 multi-draw 守卫：反射 pass 走 renderer.render ⇒ 会覆写 BatchedMesh 的
    // _multiDraw* / _indirectTexture，不隔离的话主 pass 读到反射视锥的剔除结果
    // ⇒ 主视锥内、反射视锥外的几何整帧不绘制（v3.17 天空撕裂同一条机制）。
    // ⚠️ v3.31：一帧内只剩**一条**反射 pass（水面）—— 地面那条已删。
    // 守卫仍保留：阴影 pass 与主 pass 也共用那份列表，隔离仍是必需的。
    this.renderWorld.beginReflectGuard();
    // v3.33 方案 A：积水真倒影采样同一张 RT ⇒ 反射 pass 期间必须把体素三通道
    // 换成**不引用该 RT** 的替身材质（单靠 uPuddleReflect=0 不够：texture 节点
    // 仍在 bind group 里，WebGPU 按绑定算 usage ⇒ writable usage 冲突、整帧作废）。
    const swap = this.renderWorld.beginReflectMaterialSwap();
    // v3.41 阴影刷新权隔离（根因见 docs/shadow-root-cause-2026-11-25.md）：
    // 替身材质由同一个 `createVoxelMaterials(atlas, sunLight, null)` 造 ⇒ 它**也**带一个
    // `ShadowNode`。两个 node 共享 `sunLight.shadow` 的**单一** `needsUpdate` 标志与
    // **单一** `shadow.matrix`，却各自持有**独立**的 VSM 贴图。反射 pass 在主 pass 之前跑
    // ⇒ 替身先消费 `needsUpdate`：渲自己的贴图 + 把共享矩阵更新到当前相机；主 pass 于是
    // 不刷新（贴图陈旧）却用新矩阵采样 ⇒「矩阵新 + 贴图旧」错配 ⇒ 走动时身边影子跳变、
    // 整片地形明暗错乱（用户报障 A/B 同源）。
    // 处置：反射期把刷新权暂存并置 false，pass 结束后原样写回 ⇒ 替身不消费、主 pass 正常消费。
    // ⚠️ **必须 try/finally 成对**（与 swap / guard 同一不变式）：异常时若把 false 留在标志上，
    // 该帧的刷新请求会被静默吞掉。
    // ⚠️ 代价（已接受）：替身自己的 VSM 贴图因此长期陈旧 ⇒ **倒影里**的地形阴影偏旧；
    // 主画面阴影不受影响。不要为修倒影去让替身也渲 —— 那正是本缺陷的成因。
    const shadowRefreshHeld = this.sunLight.shadow.needsUpdate;
    this.sunLight.shadow.needsUpdate = false;
    try {
      this.ocean.renderReflection(cam, this.ocean.plane.material, hidden);
      // v3.33：**pass 跑完立即把真 RT 同步给 clone**（积水真倒影采样的是 clone）。
      // 不同步 ⇒ clone 停在占位 RT ⇒ 水汪里没倒影（实玩截图才发现，数值判据全绿）。
      this.ocean.syncReflectTexture();
    } finally {
      this.sunLight.shadow.needsUpdate = shadowRefreshHeld;
      swap();
      this.renderWorld.endReflectGuard();
    }
  },

  /**
   * 水面倒影开关（面板与 `?reflect=0|1` 共用此入口）。
   *
   * 关掉时把混合强度置 0 → 水面颜色**逐位**回到无倒影的原式（mix 取左端），
   * 而不是只停掉 pass 却留着上一帧的旧 RT（那会让倒影冻在旧画面上）。
   * @param {boolean} enabled @returns {boolean} 实际生效值
   */
  setReflectEnabled(enabled) {
    this._reflectEnabled = !!enabled;
    const u = this.ocean?.uReflectStrength;
    if (u) u.value = this._reflectEnabled ? this._reflectStrength : 0;
    // 重新打开时强制下一帧刷新，避免显示关闭前的旧倒影
    if (this._reflectEnabled) this.reflectScheduler.invalidate();
    return this._reflectEnabled;
  },

  /** 倒影强度（0~1）。关闭状态下只存值不写 uniform（否则会把倒影偷偷打开）。 */
  setReflectStrength(v) {
    const n = Number(v);
    this._reflectStrength = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : REFLECT_STRENGTH;
    if (this._reflectEnabled && this.ocean?.uReflectStrength) {
      this.ocean.uReflectStrength.value = this._reflectStrength;
    }
    return this._reflectStrength;
  },

  /** 随波扰动幅度（0~0.08）。 */
  setReflectDistort(v) {
    const n = Number(v);
    const d = Number.isFinite(n) ? Math.max(0, Math.min(0.08, n)) : REFLECT_DISTORT;
    if (this.ocean?.uReflectDistort) this.ocean.uReflectDistort.value = d;
    return d;
  },

  /** 倒影朦胧度（mip 级别 0~4）。 */
  setReflectBlur(v) {
    const n = Math.round(Number(v));
    const b = Number.isFinite(n) ? Math.max(0, Math.min(4, n)) : REFLECT_MIP_LEVEL;
    if (this.ocean?.uReflectMip) this.ocean.uReflectMip.value = b;
    return b;
  },

  /** 倒影刷新节奏（每 N 帧）。 */
  setReflectEvery(v) {
    this.reflectScheduler.setEvery(v);
    this.reflectScheduler.invalidate();
    return this.reflectScheduler.every;
  },

  /**
   * 地面水汪的表面凹凸幅度（0~`PUDDLE_RELIEF_MAX`）。
   * 0 ⇒ 平镜（第五级零回归锚点）。静态，不随时间流动。
   */
  setPuddleRelief(v) {
    const a = puddleReliefClamp(v);
    PUDDLE_RELIEF_UNIFORMS.uPuddleRelief.value = a;
    return a;
  },

  /** 地面水汪倒影的基础朦胧度（mip 级别 0~4）。 */
  setPuddleBlur(v) {
    const b = puddleBlurClamp(v);
    PUDDLE_RELIEF_UNIFORMS.uPuddleBlur.value = b;
    return b;
  },

  /** 地面水汪倒影的圆核柔化强度（0~1）。0 ⇒ 只靠 mip（第六级零回归锚点）。 */
  setPuddleSoft(v) {
    const k = puddleSoftWeightAt(Number(v));
    PUDDLE_RELIEF_UNIFORMS.uPuddleSoft.value = k;
    return k;
  },

  /**
   * 倒影开始衰减的高度（格，相对水面）。与归零高度互相钳制，
   * 保证 `full < zero`（否则 smoothstep 两个边界重合 → 除零）。
   * @returns {number} 实际生效值
   */
  setReflectHeightFull(v) {
    const n = Number(v);
    const want = Number.isFinite(n) ? Math.max(1, Math.min(200, n)) : REFLECT_HEIGHT_FULL;
    this._reflectHeightFull = Math.min(want, this._reflectHeightZero - 1);
    if (this.ocean?.uReflectHeightFade) this.reflectScheduler.invalidate();
    return this._reflectHeightFull;
  },

  /** 倒影完全消失的高度（格）。超过它反射 pass 整个不跑。 */
  setReflectHeightZero(v) {
    const n = Number(v);
    const want = Number.isFinite(n) ? Math.max(2, Math.min(240, n)) : REFLECT_HEIGHT_ZERO;
    this._reflectHeightZero = Math.max(want, this._reflectHeightFull + 1);
    if (this.ocean?.uReflectHeightFade) this.reflectScheduler.invalidate();
    return this._reflectHeightZero;
  },

  /**
   * 掠射（视角）项权重 0~1。0 = 关掉该项（倒影不随俯仰变）。
   * ⚠️ 改它需重建材质节点（它是编译期常量进了 mix 的左端），故走 uniform 路径。
   */
  setReflectGraze(v) {
    const n = Number(v);
    const g = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : REFLECT_GRAZE;
    if (this.ocean?.uReflectGraze) this.ocean.uReflectGraze.value = g;
    return g;
  },

  /**
   * 反射 RT 分辨率倍率（0.1~1）。**不是性能旋钮**（实测 0.125 与 0.5 只差 0.1ms），
   * 它改的是显存与倒影锐度。改完强制下一帧刷新（RT 要重建）。
   */
  setReflectScale(v) {
    const s = this.ocean?.setReflectScale ? this.ocean.setReflectScale(v) : REFLECT_RESOLUTION_SCALE;
    this.reflectScheduler.invalidate();
    return s;
  },

  /**
   * 倒影反射率（0.1~1）—— 水面吸收。1 = 理想镜面（会把水面抬到天空亮度）。
   * 与强度是两个独立自由度：降它保留倒影形体、只压亮度。
   */
  setReflectTint(v) {
    const n = Number(v);
    const t = Number.isFinite(n) ? Math.max(0.1, Math.min(1, n)) : REFLECT_TINT;
    if (this.ocean?.uReflectTint) this.ocean.uReflectTint.value = t;
    return t;
  },

  // ==================== 雨天光影档（v3.30 引入，v3.31 重做湿表面） ====================

  /**
   * 雨天光影档的**唯一开关入口**（面板 + `?storm=` 共用）。
   *
   * 开启时做三件事：
   *   ① 关掉既有「循环雨滴」（`rain.setIntensity(0)` + 天气不再驱动它），
   *      改成**持续下雨**（`StormRain`，上游 Rain 移植 —— 这一块用户裁定保留）；
   *   ② **按材质分类的湿表面**（`renderWorld.materials.wet.uWet`）——
   *      v3.31 从零重做：压暗 + 有界天空反光 + 弱太阳高光 + 积水斑，不采样任何 RT；
   *   ③ 雨声改为雨天档常驻的更大雨声（**v3.36 起复用 `rain.mp3`**）+ 随机远雷。
   *
   * 关闭时**逐位回到改动前**：
   *   · `uWet = 0` ⇒ 体素材质 mix 取左端（零回归锚点）；
   *   · 雨丝/水花 visible=false（draw call 回基线）；
   *   · 雨声按还原后的天气回到天气音量（v3.36 起是同一个音源，只改音量）+ 还原开启前的天气快照。
   *
   * ⚠️ **生效值 = 玩家意图 AND 代码级隔离**（`?storm=0`）—— 与 ambientFx 同口径。
   * ⚠️ **v3.31：不再有后处理链**。体积雾/bloom/色差/暗角/冷调/颗粒整条删除
   * （用户裁定）：它们是高空云层光晕的放大器，且带来预热收敛/色彩空间分段/
   * 屏幕竖纹三类已知坑。雨夜氛围由**既有** DayNight 风格系统承担（傍晚/黑夜）。
   * ⇒ 帧循环恒走单 `renderer.render()`，雨天档的帧时不高于晴天档。
   *
   * @param {boolean} enabled
   * @returns {boolean} 实际生效值
   */
  setStormLighting(enabled) {
    this._stormWanted = !!enabled;
    const on = this._stormWanted && this._stormOption;
    this._stormActive = on;
    // v3.38：开关翻转 ⇒ 脚步声的湿地缓存作废（关→开时不得沿用上一轮的旧值）。
    this._wetGroundCache = null;

    // ---- ① 雨：循环雨滴 vs 持续雨 ----
    if (on) {
      if (!this.stormRain) {
        // v3.34：逐列遮挡高度图（三个消费方共用的唯一权威）。
        // 惰建：关档时不建、不扫、不上传（零成本）。
        if (!this.rainShelterMap) {
          this.rainShelterMap = new RainShelterMap({ world: this.world, registry: this.registry });
        }
        this.stormRain = new StormRain({
          scene: this.scene,
          world: this.world,
          registry: this.registry,
          playerPos: this.player.physics.pos,
          shelterMap: this.rainShelterMap,
          mode: this.settings.pixelRatio,
          skyDim: this.renderWorld?.materials?.dayNight?.uSkyDim,
          shadowStrength: this.renderWorld?.materials?.dayNight?.uShadowStrength,
        });
      }
      // 预热：开档当帧扫玩家周围 3×3 = 9 column（实测 0.11 ms）。
      // ⚠️ **不得写成「首帧满预算 tick」**：满预算 = 8 column，不足以覆盖 3×3；
      // 而整窗 1024 column 全扫要 12.5 ms ⇒ 爆帧。远处由 8/帧渐进（~2.1 s 收敛）。
      {
        const pp0 = this.player.physics.pos;
        this.rainShelterMap.setCenter(pp0.x, pp0.z);
        this.rainShelterMap.warmup(pp0.x, pp0.z);
        uploadShelterTexture(this.rainShelterMap.data);
      }
      this.stormRain.setEnabled(true);
      this.stormRain.setIntensity(1);
      // 既有循环雨滴彻底停掉（用户：「默认把我现在的循环雨滴装下雨的特效关掉」）
      this.rain?.setIntensity(0);
      // 天气状态机仍推进（雨声/其他消费方读它），但**不再驱动雨滴可见性**
      // ⚠️⚠️ **必须先快照开启前的天气**（v3.30e 用户报告「关掉雨天光影后声音还留着」的根因）：
      // 旧实现只 force('rain') 而不记原状态，关闭时只停了 rain_storm，天气却**永久停在 rain**
      // ⇒ 帧循环的 `_syncRainSound()` 接管，把旧的天气雨声 `rain` 又放出来
      // （实测：开启前 loops={} → 关闭后 rain 音量 0.12 → 4s 后 0.2）。
      // ⇒ 关闭时还原成开启前那一瞬（用户 2026-11-22 裁定「恢复开启前的天气」）。
      // ⚠️ 只在**首次开启**时快照：重复调用若覆盖，第二次开就会把自己推成的 rain
      // 当成「原状态」存下来 ⇒ 永远还原不回晴天。
      if (this._stormPrevWeather === undefined) {
        this._stormPrevWeather = {
          kind: this.weather.kind,
          intensity: this.weather.intensity,
          phase: this.weather._phase,
        };
      }
      this.weather.force('rain');
    } else {
      this.stormRain?.setEnabled(false);
      // 还原开启前的天气（见上方快照注释）—— 不还原就会留下旧的天气雨声
      this._restoreWeatherBeforeStorm();
      // 恢复既有循环雨滴（由天气强度驱动，帧循环里那行照旧）
      this.rain?.setIntensity(this.weather?.intensity ?? 0);
    }

    // ---- ② 湿表面（v3.31 按材质分类，不采样任何 RT）----
    const wet = this.renderWorld?.materials?.wet;
    if (wet) wet.uWet.value = on ? WET_STRENGTH_MAX : 0;

    // ---- ③ 雨声 ----
    this._syncStormAudio();
    return on;
  },

  /**
   * v3.38：玩家足下是否**此刻是一块被雨淋着的湿地**（脚步声换 `running_wet` 的判据）。
   *
   * 用户 2026-11-24：「开启雨天光影的时候，当玩家进入被雨淋的湿地的时候，跑动时的脚步声音
   * 用 running_wet.wav，而不是继续用 running_land.mp3，当回到非被淋雨的区域时，才用回
   * running_land.mp3，当未开启雨天光影的时候，玩家跑动时的音效始终都是 running_land.mp3」。
   *
   * ⚠️ **判据本体在 `render/rain-shelter.js` 的 `rainWetGround`**（头顶无挡雨面 ∧
   * 脚下方块会湿），本方法只做**挡位判断 + 按格缓存**，不重写任何一条判据（红线 1）。
   *
   * ⚠️ **缓存按「格」而不是按时间**：本方法每帧被调（`_updateFootsteps`），
   * 而头顶扫描最多 24 格 —— 不缓存就是每帧 24 次 `getBlockId`。跨格才重算：
   * 站立不动/原地跑时 y 不变，屋里屋外移动则必然跨格（同一格内不可能进出屋檐）。
   * 缓存键包含 `_stormActive`：开关翻转当场失效（关档 → 立即回陆地音）。
   *
   * ⚠️ **场景未就绪时返回 false**（安全失败方向：宁可响陆地音也不要报错
   *—— 本方法在帧循环的错误带里，一次异常就是黑屏）。
   *
   * @returns {boolean}
   */
  _isOnRainWetGround() {
    if (this._stormActive !== true) return false;          // 用户裁定：未开启则恒陆地音
    const p = this.player?.physics?.pos;
    if (!p) return false;
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y - 1e-4);   // 脚底格（站稳时 y 在支撑块顶面）
    const cz = Math.floor(p.z);
    const c = this._wetGroundCache;
    if (c && c.x === cx && c.y === cy && c.z === cz) return c.wet;
    let wet = false;
    try {
      wet = rainWetGround(this.world, this.registry, p.x, p.y, p.z) === true;
    } catch {
      wet = false;
    }
    this._wetGroundCache = { x: cx, y: cy, z: cz, wet };
    return wet;
  },

  /**
   * 还原「开启雨天档之前」的天气（v3.30e，用户报告关档后声音残留）。
   *
   * 为何需要它：开启时 `weather.force('rain')` 把状态机推成下雨，而旧的天气雨声
   * `rain` 是由帧循环的 `_syncRainSound()` 按 `weather.intensity` 驱动的。只停
   * `rain_storm` 不还原天气 ⇒ 旧雨声立即接管（实测音量 0.12 → 4s 后 0.2）。
   *
   * ⚠️ **不能只调 `force(prev.kind)`**：那会走 5 秒过渡，期间 intensity 仍 >0
   * ⇒ 雨声还会响几秒（用户要求「关掉就应当关闭」）。故**直接写回快照的稳态值**：
   * 本来是晴天 ⇒ intensity 立即归 0 ⇒ 同一帧 `_syncRainSound()` 就 stopLoop。
   * ⚠️ 快照只在首次开启时存（见 setStormLighting），这里消费后**必须清掉**，
   * 否则下一轮开启会拿到陈旧快照。
   * ⚠️ `_phase`/`_timer`/`stateSeconds` 也要一并复位：只改 kind/intensity 会留下
   * 「稳态但计时器停在过渡中」的不一致状态，下一次自动切天气的时机会漂。
   */
  _restoreWeatherBeforeStorm() {
    const prev = this._stormPrevWeather;
    if (!prev) return;
    this._stormPrevWeather = undefined;
    const w = this.weather;
    if (!w) return;
    w.kind = prev.kind;
    w.intensity = prev.intensity;
    w._phase = 'steady';
    w._timer = 0;
    w._startIntensity = prev.intensity;
    w._targetIntensity = prev.intensity;
    // 稳态段时长重抽（同 _finishTransition 的口径）—— 不重抽会拿着雨周期当晴周期用
    w.stateSeconds = prev.kind === 'rain' ? w._nextRain() : w._nextClear();
  },

  /**
   * 雨声切换（雨天档开 ⇒ 常驻雨声；关 ⇒ 回到天气驱动的雨声）。
   *
   * ⚠️⚠️ **v3.36 起两边是同一个音源**（用户 2026-11-24 裁定雨天档改用 `rain.mp3`）
   * ⇒ 这里**不得再写 `stopLoop('rain')` 再 `playLoop(...)`**：本方法每帧都被调用，
   * 而 `stopLoop` 会销毁循环实例 —— 每帧「先停再起」的听感是雨声每秒断续 60 次。
   * `playLoop` 同名已在播时**只改音量不重建**（`audio-manager.js` 的契约），这正是
   * 两边切换只需改音量、不需要换实例的原因。
   *
   * ⚠️ 音量权威**只有一份**：开档时写 `STORM_AUDIO.rainVolume`，关档时写
   * `RAIN.SOUND_VOLUME × intensity`。两处不得同时跑（帧循环里 `_syncRainSound()`
   * 有 `!this._stormActive` 门控），否则同一个实例会被两边每帧互相覆写
   *（实测形态：音量在两个值之间每帧抖动）。
   * ⚠️ 雨天档的雨声**不随天气强度淡入淡出**（它是持续雨，强度恒 1）；
   * 但**室内要小声**（用户：室内雨特效不生效 ⇒ 声音也该闷下来）。
   * ⚠️ 关闭分支必须立即把雨声对齐一次（v3.30e）：不等下一帧的 `_syncRainSound()`，
   * 「关档」这一个动作就把音量安置到位（晴天 ⇒ 还原后 intensity 0 ⇒ 立即停）。
   */
  _syncStormAudio() {
    const am = this.audioManager;
    if (!am) return;
    if (this._stormActive) {
      // 室内衰减真实听感（判据与视觉同一个 isUnderRoof）
      const indoor = this.stormRain?.debugState().underRoof === true;
      am.playLoop(STORM_AUDIO.rainLoop,
        STORM_AUDIO.rainVolume * (indoor ? STORM_AUDIO.indoorGain : 1));
    } else {
      // 雨声按**还原后**的天气强度对齐（晴天 ⇒ intensity 0 ⇒ 立即 stopLoop）
      this._syncRainSound();
    }
  },

  /**
   * 雨天档的每帧推进（帧循环调；未开启时**一次布尔判断即返回**）。
   *
   * @param {number} nowMs @param {number} dt 秒
   */
  _updateStorm(nowMs, dt) {
    if (!this._stormActive) return;
    const pp = this.player.physics.pos;
    /**
     * v3.34：推进遮挡高度图（每帧最多 8 column，实测 0.098 ms）。
     *
     * ⚠️ **上传必须早于本帧所有 render pass**（反射/阴影/主）—— 遮罩纹理是
     * 模块级单例，反射替身材质也采样它；pass 中途更新会让主画面与 RT 干湿不一致。
     * 帧循环顺序 `_updateStorm()` → `_renderWaterReflection()` → `renderer.render()` 已满足。
     * ⚠️ 静止世界 tick 返回 0 ⇒ **零上传**；关档时本函数首行就 return。
     */
    const map = this.rainShelterMap;
    if (map) {
      map.setCenter(pp.x, pp.z);
      if (map.tick(8) > 0) uploadShelterTexture(map.data);
    }
    // 相机前向（水花只在视野前方生成）
    const fwd = this._stormForward || (this._stormForward = new THREE.Vector3());
    this.camera.getWorldDirection(fwd);
    this.stormRain.setForward(fwd.x, fwd.y, fwd.z);
    this.stormRain.update(pp, dt, nowMs);
    /**
     * 湿表面总强度：**恒为 MAX**（v3.34）。
     *
     * ⚠️⚠️ 旧写法 `indoor ? 0 : MAX` 是用户报告缺陷的直接原因：
     * 玩家一进屋，**全世界**地面（包括屋外）一起变干。
     * 遮挡现已交给**片元门** `uWetShelter`（按世界坐标采高度图）。
     * ⚠️ v3.31：新湿表面**无时钟**（静态）⇒ Tier 4 判据天然稳定。
     */
    const wet = this.renderWorld?.materials?.wet;
    if (wet) wet.uWet.value = WET_STRENGTH_MAX;
    // 雨声（室内衰减）+ 随机远雷
    this._syncStormAudio();
    this._maybeThunder(nowMs);
  },

  /**
   * 随机远雷（上游 `thunder()`；间隔随机而不是固定周期）。
   * ⚠️ 室内不响（与雨声同一门控口径：屋顶隔住了外面的天气）。
   */
  _maybeThunder(nowMs) {
    if (this._nextThunderMs === undefined) {
      const [lo, hi] = STORM_AUDIO.thunderInterval;
      this._nextThunderMs = nowMs + (lo + Math.random() * (hi - lo)) * 1000;
      return;
    }
    if (nowMs < this._nextThunderMs) return;
    const [lo, hi] = STORM_AUDIO.thunderInterval;
    this._nextThunderMs = nowMs + (lo + Math.random() * (hi - lo)) * 1000;
    if (this.stormRain?.debugState().underRoof) return;
    this.audioManager?.play(STORM_AUDIO.thunder, STORM_AUDIO.thunderVolume);
  },
};
