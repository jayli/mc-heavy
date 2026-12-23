// src/core/game/init-render.js — start() 的 A 段（逐字拆自 core/game.js）。
// 段间传值走参数 + 返回值（spec §4.2）；帧循环仍内联在 start() 里。

import * as THREE from 'three';
import { loadAtlas } from '../../mesh/atlas-loader.js';
import { ASHLAR_PUNCH_UNIFORMS, ensureAshlarToneMapping } from '../../render/ashlar-tonemap.js';
import { loadBlockCrackTextures } from '../../render/block-crack.js';
import { DayNight, SUN_LIGHT_BASE_HEX, SUN_LIGHT_BASE_RGB } from '../../render/daynight.js';
import { loadExplosionSpriteTexture } from '../../render/explosion-sprite.js';
import { loadFlameSigilTexture } from '../../render/flame-sigil.js';
import { setupFog } from '../../render/materials.js';
import { setupOcean } from '../../render/ocean.js';
import { RenderWorld } from '../../render/render-world.js';
import { SHADOW_CAMERA_FAR, SHADOW_MAP_SIZE } from '../../render/shade-params.js';
import { SUN_DIR_GATE_DEG, ShadowScheduler, sunDirectionChanged } from '../../render/shadow-manager.js';
import { setupSky } from '../../render/sky.js';
import { loadTurretTopGeometry } from '../../render/turret-top-geometry.js';
import { REFLECT_HEIGHT_FULL, REFLECT_HEIGHT_ZERO, REFLECT_REFRESH_EVERY, REFLECT_STRENGTH, ReflectScheduler } from '../../render/water-reflect-config.js';
import { loadZombieSkinTexture } from '../../render/zombie-skin-texture.js';
import { Persistence } from '../../save/persistence.js';
import { DEBUG_FLAGS } from '../debug-config.js';
import { resourceUrl } from '../resource-url.js';

export const initRenderMethods = {
  async _initRenderStack() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // 分辨率档位（v2.27）：清晰 = devicePixelRatio（改动前观感，零回归）、性能 = dpr × 0.5。
    // ⚠️ 这里只写像素比（`_applyPixelRatio`），**不调 `setPixelRatioMode`** —— 后者还会重建雨效，
    // 而此刻 `rain` 与 `scene` 都还没创建（重建只会白做且会被后面的构造覆盖）。雨效在下方
    // 构造时直接从 `settings.pixelRatio` 取雨滴数（`rainParticleCount`），两条路径读同一个值。
    this._applyPixelRatio(this.settings.pixelRatio);
    await this.renderer.init();

    // atlas：纹理 + tileRect 元数据(broadcast 给 Worker 供 mesher 查 UV)
    const { texture } = await loadAtlas({ mipmap: this.blurMipmap });
    this._atlasTexture = texture; // 调试/测试引用
    // 丧尸全身皮肤（标准 64×64）：与 atlas 一并 await（保持 ZombieRenderer 构造器同步 →
    // 首帧不闪纯色）。加载失败不应阻断启动 —— 皮肤只是观感，缺了退回各部件纯色即可
    // （_baseColorOf 的退回路径）。
    this._zombieSkinTexture = await loadZombieSkinTexture().catch((e) => {
      console.warn('[game] 丧尸皮肤加载失败，退回纯色：', e);
      return null;
    });
    // M8：炮塔塔顶几何产物。**零贴图**（v3.14）：装甲改走三档冷灰金属颜色渲染，
    // 旧的 armor.png 加载已整套删除。几何缺了不装配外观（玩法仍正常）。
    const turretTop = await loadTurretTopGeometry().catch((e) => {
      console.warn('[game] 炮塔塔顶几何加载失败，本局不装配炮塔外观：', e);
      return null;
    });
    this._turretTopGeometry = turretTop;
    // 爆炸序列帧图集（500×200，5×2 = 10 帧）。同上口径：加载失败不阻断启动 ——
    // 爆炸特效只是观感，缺了退回「只有球体扩张层」（`explosion-renderer.js`）即可。
    this._explosionSpriteTexture = await loadExplosionSpriteTexture().catch((e) => {
      console.warn('[game] 爆炸序列帧图集加载失败，退回只有球体扩张层：', e);
      return null;
    });
    // v3.04：焰魔地面火焰法阵贴图（mod 既有素材逐字节拷入，非新画美术资源）。
    // 同上容错口径：加载失败不阻断启动 —— 法阵只是观感，缺了仍有碎石反馈。
    this._flameSigilTexture = await loadFlameSigilTexture().catch((e) => {
      console.warn('[game] 焰魔法阵贴图加载失败，本轮不装配法阵层：', e);
      return null;
    });
    // 2026-12-11：徒手四连挥的两档裂痕叠加（原版 destroy_stage 透明裂痕图）。
    // 同上容错口径：加载失败不阻断启动 —— 裂痕只是观感，四连挥挖掘照常。
    this._blockCrackTextures = await loadBlockCrackTextures().catch((e) => {
      console.warn('[game] 方块裂痕贴图加载失败，本轮不装配裂痕叠加：', e);
      return null;
    });
    const atlasMeta = await (await fetch(resourceUrl('assets/atlas.json'))).json();
    this.pool.broadcast('atlas-meta', atlasMeta);
    // 调试开关同步给 Worker（mesher 与主线程快速路径同构生效，§4.9）
    this.pool.broadcast('debug-flags', { ...DEBUG_FLAGS });

    this.scene.background = new THREE.Color(0x87ceeb);
    // M4：武器模型灯光（设计文档 §4.2「武器模型灯光」段）—— GLTFLoader 对 GLB 生成
    // MeshPhysicalMaterial（PBR，必须吃场景灯光），而 mc-heavy 全场景是 unlit 设计（体素亮度
    // 烘焙在顶点 shade，ocean/rain/tracer/highlight 均不吃灯光），场景原本零灯光 → 枪体渲染
    // 为纯黑（建模颜色没丢在资源里，丢在渲染端没有光源）。补 mc-lite 同款双灯：
    // AmbientLight(0xddeeff, 2.3) = Engine.js:194 的 1 × _ambientBoost（TSL 管线间接漫射偏暗的
    // 经验补偿）；DirectionalLight(0xfffaf0, 3.2) 方向 [0,0.8,0.6]（Engine.js:168,161）——
    // 手枪 METAL 材质 metallicFactor=1（金属 diffuse 为 0、全靠镜面反射），只有环境光金属件
    // 仍然发黑，方向光高光不可省。灯光只影响 PBR 材质（枪），unlit 材质一律不吃灯光 →
    // 世界视觉零回归。月光与日夜灯光调制不移植（体素日夜走独立 uniform 体系）。
    this.scene.add(new THREE.AmbientLight(0xddeeff, 2.3));
    // 太阳灯（原 weaponSun，DR-3 复用为阴影投射灯，不新建第二盏）：方向/色/强度本就是
    // mc-lite 太阳口径（noon 值），兼作枪 PBR 高光的方向光。阴影相机参数照抄 mc-lite
    // Engine.js:30-34,168-182（DR-4）。光源跟随玩家（mc-lite Game.js:556）由
    // `_updateSunPosition()` 在帧循环驱动（Fix Round 2 提前进 Task 3：阴影相机 ±30 必须
    // 覆盖玩家所在几何，否则阴影系统对可见世界完全无效）；按需刷新（DR-5）由
    // `this.shadowScheduler` 在帧循环 tick 驱动（Fix Round 4 接线）。
    const sunLight = new THREE.DirectionalLight(SUN_LIGHT_BASE_HEX, 3.2);
    // 基准色只有一个权威（`daynight.js` 的 `SUN_LIGHT_BASE_RGB` / `_HEX`，从同一值派生）。
    // 色温由 DayNight._apply 按风格乘算回写（中性风格乘 1 → 逐位等于这个原色）。
    sunLight.color.setRGB(SUN_LIGHT_BASE_RGB[0], SUN_LIGHT_BASE_RGB[1], SUN_LIGHT_BASE_RGB[2]);
    // 初始位置 = 太阳方向（构造期玩家尚未创建；第一帧帧循环的 distSq 检查必 >25
    // → `_updateSunPosition()` 立即把光源定位到玩家处，无需在 start() 额外调一次）。
    sunLight.position.set(0, 0.8, 0.6); // 光源在太阳方向 → 照射方向 = -[0,0.8,0.6]（mc-lite 口径）
    sunLight.castShadow = true;
    // 阴影相机覆盖与贴图分辨率（v1.70 建立；**v3.39 覆盖 ±48 → ±96**）。
    //
    // **为什么有覆盖半径这回事**：正交阴影相机只在一个有限方盒内采样，盒外没有影子。
    // 盒子随玩家移动 ⇒ 玩家走动时周围一圈会有「有影 → 无影」的硬边界扫过地形（用户报障
    // 「阴影一会有一会无，跟着玩家扫过大面积的地形，很奇怪」）。
    //
    // **v1.70 从 ±30 扩到 ±48 的理由**：±30 只覆盖 60 格，树影/建筑影大多在覆盖外 →
    // 真实场景里开/关阴影的整屏差异只有 **1.19% 像素**（最大 27/255），影子几乎看不见。
    // ±48 + 1024² 后同样的对照升到 **3.21% 像素**（2.7×）。
    //
    // **v3.39 再扩到 ±96（覆盖 192 格直径）**，依据是 v3.39 的 12 组实测：
    //   · **影子实际能到多远**（每距离立一个平台+石柱，读影区/开阔区亮度比 <0.85 = 有影）：
    //     ±48 → **30 格** / ±96 → **90 格** / ±144 → 120 格。现状 48 格半径下大半个可见
    //     地形在覆盖外 ⇒ 正是「一会有一会无」的根源。
    //   · **边界藏在雾里**：雾区间 = `[vd×16×0.75, (vd+2)×16×0.95]`，vd=8 默认 → **96~152 格**。
    //     ±96 的边界恰好压在雾的**起点**（96 格）—— 再往外整个区间都在雾里，看不到
    //     「影子到此为止」的硬边。这是选 96 而不是 128/160 的决定性理由（不是凑整）。
    //     ⚠️ **但覆盖是方盒不是圆**：斜向（45°）的边界在 96×√2 ≈ **136 格**，已落在雾中
    //     中段（雾在 152 处完全不透）—— 实测该距离确实无影（±144 下 150 格比值 0.996）。
    //     这个残余边界的可见度取决于相机朝向相对太阳方位（noon 太阳在 −Z 侧），接受此项。
    //   · **成本几乎为零**（同会话交替对照各 3~5 轮，包装 `renderer.render` 的提交计时）：
    //     刷新帧中位 **1.1 → 1.4 ms**（城市）/ **1.3 → 1.7 ms**（几何最密处 -Z 600），
    //     摊到每帧 **+0.017 ms ≈ 帧预算的 0.2%**；稳态帧**逐位不变**（autoUpdate=false，
    //     不刷新的帧根本不跑阴影 pass）。
    //     阴影视锥内实例涨 **2.7~3.3 倍**而耗时只涨 30% —— 成本由 VSM 的固定开销
    //     （两次全屏模糊 pass + render target 切换）主导，不在实例遍历。
    //   · **不要再靠降 mapSize 来抵成本**（用户曾提议「加范围 + 降分辨率」）：实测 ±96/512²、
    //     ±144/512²、±192/512² **全部测不到影子**（比值 0.886 / 0.992 / 0.992）。
    //     VSM 的 `radius` 单位是**纹素** —— 512² 下 ±144 的一纹素 0.563 格，半影宽度比被测
    //     石柱本身还宽 ⇒ 影子被糊掉。降分辨率是纯损失，不省任何有意义的钱。
    //
    // **纹素反而清晰度足够**：纹素 = 覆盖宽 / 贴图宽 → 60/256 = 0.234 格 → 96/1024 = 0.094 格
    // → 192/1024 = **0.188 格**（仍是亚格，影子边缘不糊）。
    // **2026-12-11 用户裁定贴图 1024² → 2560²**（见 `SHADOW_MAP_SIZE`）：纹素 0.188 → **0.075 格**，
    // 影子边缘明显变锐利；覆盖 ±96、`radius`、节流阈值一律不动。
    // `_updateSunPosition()` 的 texel snapping 从 `(right−left)/mapSize` 读配置，
    // 故这里改完它自动跟随，**无需同步改任何字面量**（红线 1）。
    //
    // **成本口径（v1.70 记录，仍成立）**：renderer.render 提交时间实测 256² → 1024² 的刷新帧
    // 0.2 → 1.3ms、稳态帧 0.1 → 0.2ms。刷新被 ShadowScheduler 节流到 200ms（5Hz 上限）
    // → 摊到每帧约 0.05ms，在 8.3ms 帧预算里可忽略。
    // ⚠️ **2560² 的成本未实测**（2026-12-11 用户裁定改分辨率）：VSM 的两次全屏模糊 pass
    // 像素数 ×6.25 ⇒ 刷新帧会贵几倍，但节流仍是 5Hz、稳态帧不跑阴影 pass（autoUpdate=false）。
    // **不改节流阈值** —— 若实玩发现刷新帧吃帧预算，处置是调 `ShadowScheduler` 的
    // `minIntervalMs`，不是把覆盖或分辨率改回去。
    //
    // far=300（**v3.39 未改**，±96 后仍实测够用）：实测过 ±144/1024² 在本 far 下影子仍能
    // 覆盖到 120 格（影区/开阔区比值 0.72），即没有几何被远平面切掉。⚠️ **不要为「留余量」
    // 随手抬高 far**：VSM 的深度用 RGBA 半浮点存矩，near 0.1 不变、far 变大 ⇒ 深度分布被
    // 压缩 ⇒ **light-bleeding 漏光会变重**（VSM 的已知固有伪影，spec DR-4b 代价②）。要改
    // far 必须用「影区/开阔区亮度比」实测，不能只靠三角估算。
    // far（**v3.90：300 → 400**）：⚠️ 它与 `SUN_LIGHT_OFFSET` **是耦合的** —— 接收点的光空间
    // 深度 = `offset − (接收点 − target)·sunDir`，offset 每加 N，背太阳一侧的接收点深度就同加 N。
    // offset 60→140 把最坏机位（dusk / 西向）的 `maxRecvDepth` 从 251 推到 **331** ⇒ far=300 会被
    // 撞穿（实测 `recvBeyondFar` 385 个取样点）。实测证据与取值 400 的依据（影区/开阔区亮度比
    // **逐位等于基线 0.7998** ⇒ 不引入 VSM light-bleeding）见 `shade-params.js` 的
    // `SHADOW_CAMERA_FAR`。
    // ⚠️ 历史告警仍有效：**不要为「留余量」随手抬高 far**（VSM 的深度用 RGBA 半浮点存矩，near 0.1
    // 不变、far 变大 ⇒ 深度分布被压缩 ⇒ light-bleeding 漏光会变重）。本值是按那条判据实测过的。
    sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    sunLight.shadow.camera.left = -96;
    sunLight.shadow.camera.right = 96;
    sunLight.shadow.camera.top = 96;
    sunLight.shadow.camera.bottom = -96;
    sunLight.shadow.camera.near = 0.1;
    sunLight.shadow.camera.far = SHADOW_CAMERA_FAR;
    // 软化参数（radius 默认 1 / blurSamples 默认 8，three.core.js LightShadow）。
    // mc-lite 的 bias 0.00008 / normalBias 0.048 不移植；radius + blurSamples 是 VSM 的
    // 软化参数。
    // ⚠️ **radius 用 mc-lite 原值 2.6，不是 4**：原 4 是「阴影因子乘在最终颜色上」
    // （影区 ×0 纯黑）时代的补偿值 —— 那时需要把阴影糊开才不致于全黑。改成
    // 「只衰减 skylight 项 + 地板 SHADOW_FLOOR」后，radius=4 反而把阴影冲淡到
    // 谷底比值 0.852（地板 0.5 根本达不到）。实测扫描（同一平台/同一相机，只改 radius）：
    //   r=1 → 0.724 / r=2 → 0.724 / **r=2.6 → 0.726** / r=3 → 0.769 / r=4 → 0.852，
    //   半影宽度 r=2.6 与 r=4 同为 4/8 点（边缘不更硬）。
    // ⚠️ **v1.70 贴图 256²→1024² 后 radius 仍保持 2.6（用户拍板）**：VSM 的 radius 是
    // **纹素**单位，纹素从 0.234 变 0.094 格 → 同样的 2.6 只相当于原来的 ~1 纹素，
    // **半影宽度窄 2.5×、影子明显变硬**。这**不是回归而是有意结果**（用户要「真实感」
    // 而非「柔和」，硬一点的影子更像日光）。若将来实玩觉得生硬，处置是**按比例升到 ~6.5**
    // 的单次标定，**不得把覆盖改回去**。
    // ⚠️ **v3.39 覆盖 ±48→±96 后纹素 0.094 → 0.188 格，radius 仍保持 2.6（用户未要求改）**：
    // 半影宽度随纹素变大而变宽（2.6 纹素 × 0.188 ≈ 0.49 格 vs 原 0.24 格），影子略软一档。
    // 实测影区/开阔区亮度比 0.576（±128）~0.544（±48），地板语义与暗度都保持 —— 即
    // 「变软」只影响边缘过渡宽度，不影响影区有多暗。若实玩觉得糊，处置是把 radius 降到
    // **1.3**（保持与旧版相同的世界空间半影），**不要把覆盖改回去**。
    // ⚠️ **2026-12-11 贴图 1024² → 2560² 后 radius 仍保持 2.6（用户未要求改）**：纹素
    // 0.188 → 0.075 格 ⇒ 半影 0.49 → **0.195 格**，影子边缘明显变硬。**这是用户要的结果**
    // （分辨率滑块的语义就是「只改半影软硬」）；若实玩觉得生硬，处置是把 radius **按比例升到
    // ~6.5**（保持世界空间半影），**不得把覆盖或分辨率改回去**。
    // 0.726 与 mc-lite 的理论影区亮度 0.71（ambient 2.3 / (2.3 + sun 3.2×NdotL 0.8) = 0.4733
    // 线性 → sRGB 0.71）几乎重合 → radius=2.6 既对齐上游又让地板真正生效。
    sunLight.shadow.radius = 2.6;
    sunLight.shadow.blurSamples = 8;
    // DR-5 按需刷新：autoUpdate=false 关掉每帧重渲，只在 ShadowScheduler.tick() 放行时置
    // `shadow.needsUpdate = true`。⚠️ 这不是可选优化而是硬约束：VSM 下 receiveShadow 对象
    // 也进阴影 pass，每帧重渲会把 render-terrain 的冻结断言 drawCalls<100 从 53 打到 428。
    sunLight.shadow.autoUpdate = false;
    // 刷新节流器（mc-lite `World.requestShadowMapUpdate` 的 200ms 最小间隔同构）。
    // 三个请求源：① editor 订阅（世界编辑）② 帧循环移动阈值（光源重定位）
    // ③ DayNight 的 onSunDirection（日夜方向变化）。
    this.shadowScheduler = new ShadowScheduler();
    // 水面倒影（v3.17）：刷新节流器 + 四个参数快照。
    // 默认开（用户要的就是这个效果）；`?reflect=0` 与面板可关，关掉逐位回到原式。
    this.reflectScheduler = new ReflectScheduler({ every: REFLECT_REFRESH_EVERY });
    this._reflectEnabled = true;
    this._reflectStrength = REFLECT_STRENGTH;
    // 高度衰减的两个阈值（调参坞可改）
    this._reflectHeightFull = REFLECT_HEIGHT_FULL;
    this._reflectHeightZero = REFLECT_HEIGHT_ZERO;
    // target 必须入场景，否则其 matrixWorld 不更新 → 阴影相机朝向错。
    this.scene.add(sunLight.target);
    this.scene.add(sunLight);
    this.sunLight = sunLight;
    // 光源跟随节流快照（玩家位置；mc-lite Game.js:537 口径：移动超 5 格才重新定位）。
    // 初始 (0,0,0)：出生点距原点必 >5 格 → 第一帧即自动定位。
    this._lastShadowPos = { x: 0, y: 0, z: 0 };
    /**
     * 玩家位置落盘的节流基线（`_maybeSavePlayerPos` / `_savePlayerPos` 共用）。
     * 初始 null = 「还没有基线」→ 帧循环节流直接返回，不凭空写一次。
     * `start()` 在 `player.spawn` 之后把它设成实际出生位置（**不写盘** —— 启动时读的就是
     * 存档里的值，写回去是冗余事务）。
     */
    this._lastSavedPos = null;
    this._lastSavedPosAt = 0;
    // v1.47：太阳方向门控快照（onSunDirection 的角度阈值比较用）。初始 null → 首次恒通过
    // （启动即定位）。由 `_updateSunPosition()` 统一维护（两条重定位路径口径一致）。
    this._lastSunDir = null;
    // shadowMap.enabled 是硬门控（three.webgpu.js:43563）：不开则 castShadow 被忽略。
    // type = VSMShadowMap（DR-4b，用户拍板）：r185.1 WebGPU 后端的 depth-compare 阴影路径
    // （PCFSoft/PCF/Basic）有 GPUValidationError bug（ShadowDepthTexture 同 scope 内
    // RenderAttachment 与 TextureBinding 冲突 → CommandBuffer 失效、画面全黑），VSM 走
    // depthTexture.compareFunction = null（three.webgpu.js:45074）绕开 comparison-sampler，
    // 是唯一实测出影的档位。代价见 spec DR-4b（light-bleeding / 多 2 个模糊 pass /
    // receiveShadow 对象也进阴影 pass）。
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.VSMShadowMap;
    // 天空盒（v1.58）**必须先于 setupFog**：v1.59 的「雾色融入天空」要在雾节点里
    // 采样同一份立方图 —— 雾色与背景天空共用一个 uNightBlend，否则会漂移出
    // 「雾是白天色、天是夜幕色」的撕裂。
    // 加载失败不阻断启动（与丧尸头部/炮塔装甲纹理同一容错口径）：退回既有纯色背景。
    // ⚠️ 失败时必须把 `scene.background` 恢复成 Color：setupSky 成功路径会把它置 null
    // （让 DayNight 的纯色路径自动跳过）；半途失败不留这个 null。
    this.sky = null;
    if (this._skyboxOption) {
      try {
        this.sky = await setupSky(this.scene);
      } catch (e) {
        console.warn('[game] 天空盒加载失败，退回纯色天空：', e);
        this.scene.backgroundNode = null;
        this.scene.background = new THREE.Color(0x87ceeb);
      }
    }
    const fogUniforms = setupFog(this.scene, this.viewDistance, this.sky);
    this.fog = fogUniforms; // v1.59：雾色模式开关的 uniform 句柄（setFogColorEnabled）
    // ⚠️ 海面必须先于 DayNight 创建：它的 `uWaterTint`（v2.1 环境亮度乘数）由 DayNight._apply
    // 写入，而构造器末尾就会立即 apply 一次 —— 晚于构造就接不到启动那一帧。
    this.ocean = setupOcean(this.scene, fogUniforms);
    // 反射 pass 需要 renderer 句柄（此时 `renderer.init()` 已 await 完）。
    this.ocean.setRenderer(this.renderer);
    /**
     * ⚠️ 灯光创建必须在 RenderWorld 之前：材质的 shadow() 节点在构建时固定 light 引用。
     *
     * v3.31：湿表面**不采样任何反射 RT** ⇒ 不再需要第二条 reflector pass，
     * 也不再需要把采样节点/投影矩阵交进材质（旧实现那整套已删）。
     * 水面自己的反射 pass 原样保留，与湿表面无耦合。
     */
    this.renderWorld = new RenderWorld({
      scene: this.scene, atlasTexture: texture, viewDistance: this.viewDistance, sunLight,
      // v3.33 方案 A：积水真倒影复用 ocean 已验收的 reflector RT
      // （ocean 在本行之前已创建，故可直接传句柄）。
      reflectTexture: this.ocean.reflectTexture,
    });
    // 日夜循环（M2-6）：正午起步（与 M1 视觉口径一致），1200s 一天
    // ⚠️ v3.44：**必须先注册自定义色调映射**，再建 DayNight —— 后者构造末尾就会
    // `_apply` 一次（启动即目标风格），而「普通」档会写 `renderer.toneMapping = 91`。
    // 未注册时 `getToneMappingFunction` 返 null ⇒ 输出 pass 报
    // 「Unsupported Tone Mapping configuration」并回落无色调映射（首帧就错）。
    ensureAshlarToneMapping(this.renderer);
    this.dayNight = new DayNight({
      scene: this.scene,
      fog: fogUniforms,
      voxelUniforms: this.renderWorld.materials.dayNight,
      skyUniforms: this.sky
        ? {
          uNightBlend: this.sky.uNightBlend,
          uDuskBlend: this.sky.uDuskBlend,
          // v3.44：第四层「普通」天空（与难色采样共用同一个 uniform 实例）
          uNormalBlend: this.sky.uNormalBlend,
          // v3.94：第五层「正午」专用天空（雾色采样也共用同一实例）
          uNoonBlend: this.sky.uNoonBlend,
          // v3.94：天空盒饱和度 / 亮度（雾色采样共用同一对实例，见 materials.js setupFog）
          uSkySat: this.sky.uSkySat,
          uSkyBright: this.sky.uSkyBright,
          uWaterTint: this.ocean.uWaterTint,
        }
        : { uWaterTint: this.ocean.uWaterTint },
      // 启动即目标风格（用户 2026-10-31）：持久化的「傍晚/黑夜」必须在**构造首帧**就生效，
      // 而不是等 start() 尾部的 setVisualStyle() 补 —— 否则首帧（含水面 tint）是正午值。
      visualStyle: this.settings.visualStyle || null,
      // v3.51：punch 两参数的 uniform 句柄（「光影微调」Tab 拖对比度/饱和度靠它）。
      // DayNight 不依赖 three，句柄必须由装配层递进去（与 voxelUniforms 同一手法）。
      punchUniforms: ASHLAR_PUNCH_UNIFORMS,
      baseFogNear: this.viewDistance * 16 * 0.75,
      baseFogFar: (this.viewDistance + 2) * 16 * 0.95,
      // ACES 曝光写入目标（v1.70）：DayNight._apply 是唯一收口点（setStyle 与日夜循环共用）。
      renderer: this.renderer,
      // 色温（v1.71）：太阳灯的颜色也由 _apply 按风格重算 —— 它是枪 PBR 高光的源，
      // 不接的话傍晚里枪身高光仍是中性白，与暖橙直射光打架。
      sunLight,
      // 太阳方向变化 → 光源重定位 + 请求阴影刷新（DR-5 第三个请求源）。**用于定位的**方向由
      // `_updateSunPosition()` 从 `dayNight.params.sunDirection` 读（唯一权威，红线 1：
      // 回调里不写字面量方向）。
      // ⚠️ **门控比较用 `dir` 入参，定位仍读 `params`** —— 两者同值（DayNight 传的就是刚 apply
      // 的 `normalizeDirection(p.sunDirection)`），但 `get params()` 会走 `paramsAtHour()` →
      // `lerpParams()` + `normalizeDirection()`，**每次调用新分配 2 个小对象**。初版门控自己读
      // `params` 做比较 → 被门控掉的帧仍每帧分配，白做了一半。入参是 DayNight 已经算好的值，
      // 零额外分配。⚠️ 本门控消除的是「重定位路径上的额外 params 读取」（门控前每帧 2 次：
      // 门控自己 1 次 + `_updateSunPosition()` 1 次 → 门控后约 0.6Hz 各 1 次）；
      // `DayNight._apply` 自身的每帧分配（`paramsAtHour` + 末尾 `normalizeDirection`）不在本门控
      // 范围内，属日夜循环固有成本，本次不动。
      // ⚠️ **必须判 `this.player`**：本构造调用会立即触发一次 `_apply` → 回调，而
      // `this.player` 在 start() 后半段才创建 → 不判空启动即抛 TypeError。
      // ⚠️ **`request()` 必须判 `castShadow`（阴影总开关）**：日夜循环模式下
      // `DayNight.update()` 每帧调 `_apply` → 本回调每帧触发。不门控则「用户已关阴影」
      // 时系统仍每 200ms 重渲一次阴影贴图（VSM 下 receiveShadow 对象也进阴影 pass
      // → drawCalls 53→273）—— 语义上就是错的：关阴影必须是零开销关闭。
      // 实测（200 次采样，口径同 render-terrain:48）：门控前 ≥100 占比 6~8%，门控后 0%。
      // ⚠️ **`_updateSunPosition()` 不门控**：DirectionalLight 对着色只生效「方向」
      // （= position − target），而本方法保持该方向恒等于当前太阳方向 → 枪的 PBR 高光
      // 需它跟随日夜（与阴影开关无关）；它只改阴影相机的居中点，不门控不会产生重渲。
      onSunDirection: (dir) => {
        if (!this.player) return;
        // v1.47 角度阈值门控：日夜循环下太阳每帧只转 0.0025°（256² 贴图上不可见），
        // 门控前每帧重定位 120 次/秒且每帧 `paramsAtHour()` 新分配 2~3 个小对象（GC 压力源）；
        // 门控后约 0.6Hz（SUN_DIR_GATE_DEG=0.5°，太阳 0.3°/秒）。noon 平台段（hour 9~17）
        // 方向恒定 → 该时段零方向驱动刷新。
        // ⚠️ 门控**只加在这条路径**，不得加到帧循环的移动阈值路径（玩家移动必须让阴影
        // 相机跟上，加了会「走 5 格后影子钉在原地」）。
        if (!sunDirectionChanged(this._lastSunDir, dir, SUN_DIR_GATE_DEG)) return;
        this._updateSunPosition();
        this._updateCelestial(); // 日轮/月轮跟看太阳方向（与光源同一节奏，不每帧）
        if (this.sunLight.castShadow) this.shadowScheduler.request();
      },
      // 全局项 `shadowMapSize` 的唯一写出口（DayNight 调它；本类不依赖 three 写不了 mapSize）。
      // ⚠️ **回调由 DayNight 构造末尾立即触发一次**（启动即缺省 `SHADOW_MAP_SIZE`，2026-12-11 起为 2560），而 `this.player`
      // 在 start() 后半段才创建 ⇒ 必须判空（与 onSunDirection 同一理由）。
      // ⚠️ **三步缺一不可**（只改 mapSize 的静默失效形态：贴图尺寸变了但矩阵与纹素网格
      // 还是旧的 ⇒ 影子整片错位/消失，而所有「mapSize 读数对不对」的断言全绿）：
      //   ① `mapSize.set` —— three 的 `renderShadow` 每帧 `shadowMap.setSize(mapSize)`，
      //      VSM 的两张模糊 RT 同理；depthTexture 由后端尺寸不匹配时重建（已读源码确认）。
      //   ② **重算纹素吸附** —— `_updateSunPosition()` 从 `(right−left)/mapSize` 读纹素尺寸，
      //      mapSize 变了纹素网格就变了，不重算则光源停在旧网格上（偏移仍合法但不再对齐，
      //      表现为「改完分辨率后走动时影子边缘又开始抖」）。
      //   ③ **请求刷新** —— `autoUpdate=false`，不置 needsUpdate 则贴图永远停在旧尺寸
      //      （与 setShadowsEnabled(true) 必须置 needsUpdate 同一理由）。
      onShadowMapSize: (size) => {
        this.sunLight.shadow.mapSize.set(size, size);
        if (!this.player) return;
        this._updateSunPosition();
        this._lastShadowPos = { x: this.player.physics.pos.x, y: this.player.physics.pos.y, z: this.player.physics.pos.z };
        // 尺寸变了必须重渲：直接置位而不是走节流（玩家在拖滑块，等 200ms 会看到旧尺寸的影子）。
        if (this.sunLight.castShadow) this.sunLight.shadow.needsUpdate = true;
      },
    });

    // 存档：打开 IndexedDB、恢复 seed（edits 预热在出生点确定后，§4.8）
    // M3-4：有存档读存档；无存档时——opts.seed 显式指定（?seed= 调试入口）则用之，
    // 否则随机生成（roadmap「新世界」语义；随机 seed 保证每次新档地形不同）。
    this.persistence = new Persistence();
    await this.persistence.open();
    return { atlasMeta };
  },
};
