// src/core/game.js — 主循环编排（§4.9）：input→physics→schedule→budget→render
// M1 范围：世界流式加载 + 地形渲染；玩家移动/交互 Task 9 接入。
import * as THREE from 'three';
import { WorldData } from '../voxel/world-data.js';
import { Scheduler } from './scheduler.js';
import { WorkerPool } from './worker-pool.js';
import { PerfMonitor } from './perf.js';
import { PerfHUD } from './perf-hud.js';
import { BudgetConfig } from './budget.js';
import { LoadWatchdog } from './load-watchdog.js';
import { DEBUG_FLAGS } from './debug-config.js';
import { resourceUrl } from './resource-url.js';
import { RenderWorld } from '../render/render-world.js';
import { setupFog } from '../render/materials.js';
import { setupOcean, WATER_LEVEL_OFFSET } from '../render/ocean.js';
import {
  ReflectScheduler, reflectVisible, reflectHeightFade,
  REFLECT_STRENGTH, REFLECT_DISTORT, REFLECT_MIP_LEVEL, REFLECT_REFRESH_EVERY,
  REFLECT_HEIGHT_FULL, REFLECT_HEIGHT_ZERO, REFLECT_GRAZE, REFLECT_RESOLUTION_SCALE, REFLECT_TINT,
} from '../render/water-reflect-config.js';
// 2026-12-22：地面水汪的表面凹凸 + 柔化（只改采样端，不动镜面高度）。
import { PUDDLE_RELIEF_UNIFORMS } from '../render/puddle-reflect.js';
import {
  puddleReliefClamp, puddleBlurClamp, puddleSoftWeightAt,
} from '../render/puddle-relief-config.js';
import { setupSky, placeCelestial } from '../render/sky.js';
// v3.44：「普通」档的上游 AgX+punch 色调映射（注册到 renderer.library）。
// 已 GPU 实测：这条路径**不需要改帧循环**（详见该模块文件头）。
import { ensureAshlarToneMapping, ASHLAR_PUNCH_UNIFORMS } from '../render/ashlar-tonemap.js';
import { DayNight, SUN_LIGHT_BASE_HEX, SUN_LIGHT_BASE_RGB, nightBlendOf } from '../render/daynight.js';
// v3.51：「光影微调」Tab 的复制文本格式（单一权威，与面板滑块表同一模块）。
import { formatTuningText } from '../render/light-tuning-config.js';
import { ShadowScheduler, SUN_DIR_GATE_DEG, sunDirectionChanged, texelSnapOffset } from '../render/shadow-manager.js';
// 阴影贴图边长的权威常量（「光影微调」Tab 的 shadowMapSize 滑块与本处装配共用，红线 1）。
import { SHADOW_MAP_SIZE, SUN_LIGHT_OFFSET, SHADOW_CAMERA_FAR } from '../render/shade-params.js';
import { RainEffect } from '../render/rain.js';
import { WeatherState, RAIN } from '../render/weather.js';
import { WeaponModelLoader } from '../render/weapon-model-loader.js';
import { AudioManager } from '../render/audio-manager.js';
// v2.64：音量表 / 飞龙吼叫间隔 / 死亡爆散配色的唯一权威在各自 config（红线 1：不在装配层写字面量）。
import { SOUND_VOLUMES, DRAGON_SHOUT, ignisAttackSound, BOSS_HIT_SOUND, SOLDIER_HIT_SOUND, SOLDIER_FIRE_SOUND, SOLDIER_DEATH_SOUND, PLAYER_GUNSHOT_HURT_SOUND, FIREWORK_LAUNCH_SOUND, FIREWORK_BURST_SOUND, ARM_HIT_SOUND } from '../render/audio-config.js';
import { ZOMBIE_MODEL_DEFS } from '../render/zombie-model.js';
import { ViewWeapon } from '../render/view-weapon.js';
import { ViewArm, loadPlayerSkinTexture } from '../render/view-arm.js';
import { PickaxeView } from '../render/pickaxe-view.js';
import { MaceView } from '../render/mace-view.js';
import { BOB } from '../player/view-bob.js';
import { WEAPON_IDS, WEAPONS } from '../player/weapons/weapon-catalog.js';
import { TracerRenderer } from '../render/tracer-renderer.js';
// v3.30 KV-9 卡宾枪（上游 bj-shooting-game 移植）：程序化视图模型 + 五个特效池
import { CarbineView } from '../render/carbine-view.js';
import { CarbineFx } from '../render/carbine-fx.js';
import { GunMuzzleFx } from '../render/gun-muzzle-fx.js';
import { CARBINE } from '../player/weapons/carbine.js';
// v3.30 雨天光影档：持续雨（雨丝/水花/雨声）—— 这一块仍是上游移植，用户裁定保留
import { StormRain } from '../render/storm-rain.js';
import { RainShelterMap } from '../render/rain-shelter-map.js';
import { rainWetGround } from '../render/rain-shelter.js';
import { uploadShelterTexture } from '../render/rain-shelter-texture.js';
import { STORM_AUDIO } from '../render/storm-rain-config.js';
// v3.31 湿表面：**从零重做**（按材质分类 + 有界天空反光），不参考上游。
// 上游湿地面（wet-ground / ground-reflect）与整条后处理链（storm-grade）已整体删除：
// 它们的前提（独立地面 mesh、地面就在镜面高度）在起伏体素世界里不成立，
// 是用户报告的岩壁亮带与高空云层光晕的根因（取证见 spec §2）。
import { WET_STRENGTH_MAX } from '../render/wet-surface-config.js';
import { ExplosionRenderer } from '../render/explosion-renderer.js';
// 核爆蘑菇云特效（2026-12-22）：闪光球 / 火球壳 / 地面冲击环 / 烟粒池（全部 TSL，零新增贴图）
import { NukeFxRenderer } from '../render/nuke-fx.js';
import { NukeFuseFlashOverlay } from '../render/nuke-fuse-flash.js';
import { BlockHitFxRenderer, IGNIS_DEATH_BURST } from '../render/block-hit-fx.js';
import { BlockCrackOverlay, loadBlockCrackTextures } from '../render/block-crack.js';
import { FlameSigilRenderer, loadFlameSigilTexture, sigilSpawnPoints } from '../render/flame-sigil.js';
import { SpikeFxRenderer, spikeSpawnPoints } from '../render/spike-fx.js';
// v3.26：环境特效（森林落叶 / 草地萤火虫）—— 两个独立 GPU 实例池，各 1 draw call。
import { LeafFxRenderer } from '../render/leaf-fx.js';
import { FireflyFxRenderer } from '../render/firefly-fx.js';
import { ambientParticleCount } from '../render/ambient-fx-config.js';
// v3.22：持盾冲撞 / 举盾砸击的扩散火圈（取代原碎石圆环）
import { FireRingRenderer } from '../render/fire-ring-renderer.js';
import { createAtlasColorResolver } from '../render/block-color.js';
import {
  ExplosionSpriteRenderer, loadExplosionSpriteTexture,
} from '../render/explosion-sprite.js';
import { computeExplosion, EXPLOSION_DAMAGE_RADIUS, EXPLOSION_DAMAGE } from '../voxel/explosion.js';
// 烟花方块（2026-12-06）：粒子池 + 发射系统 + 状态位判据。
import { FireworkFxRenderer } from '../render/firework-fx.js';
import { FIREWORK_TYPES, FIREWORK_PAIRS } from '../render/firework-fx-config.js';
import { FireworkSystem } from './firework-system.js';
import { PowerSystem } from './power-system.js';
// 核弹（2026-12-22）：引信 / 分帧破坏服务 + 常量与纯函数的唯一权威
import { NukeSystem } from './nuke-system.js';
import { NUKE, NUKE_AUDIO, NUKE_BLOCK_NAME, damageAt } from '../voxel/nuke.js';
import {
  isFireworkBlock, isFireworkOn, setFireworkOn, FIREWORK_BLOCK_NAME,
} from '../voxel/firework-state.js';
import { stormLanceSweep, stormLanceAxis, stormChargeProgress, cinderChargeProgress } from '../player/weapons/storm-lance.js';
import { StormLanceRenderer } from '../render/storm-lance-renderer.js';
// 2026-12-23：战锤蓄力大招「飞冰」
import { frostDartSweep, frostDartAxis } from '../player/weapons/frost-dart.js';
import { FrostDartRenderer } from '../render/frost-dart-renderer.js';
import { FROST_DART_DEBRIS_COLOR as FROST_DEBRIS_COLOR } from '../render/frost-dart-config.js';
// v3.21：第三秒大招 Cinder Fall（飞行的燃烧岩石）
import { CINDER_TYPE, cinderDefinition, judgeCinder } from '../entities/cinder/cinder-system.js';
import { CinderFallRenderer } from '../render/cinder-fall-renderer.js';
import { CINDER_DEBRIS_COLOR } from '../render/cinder-fall-config.js';
import { ChargeRing } from '../ui/charge-ring.js';
import { ZOMBIE } from '../entities/zombies/zombie-config.js';
import { WorldEditor } from './world-editor.js';
import { EntityManager } from '../entities/entity-manager.js';
import { probeDefinition, WEAPON_HITTABLE_TYPES, ARM_HITTABLE_TYPES, ARM_PUNCH } from '../entities/entity-types.js';
import { EntityRenderLayer, createProbeRenderDef } from '../render/entity-render-layer.js';
import { ZombieService, zombieDefinition } from '../entities/zombies/zombie-system.js';
import { SoldierService, soldierDefinition } from '../entities/soldiers/soldier-system.js';
// 批次二：被动生物（猪/牛/羊）+ 自然刷怪
import { PassiveService, passiveDefinition } from '../entities/passive/passive-system.js';
import { PASSIVE_SPECIES_NAMES, PASSIVE_SPECIES, PASSIVE_TYPE, PASSIVE } from '../entities/passive/passive-config.js';
import { PassiveRenderer } from '../render/passive-renderer.js';
import { PASSIVE_MODEL } from '../render/passive-geometry.js';
import { CreeperService, creeperDefinition } from '../entities/creeper/creeper-system.js';
import { CREEPER_TYPE, CREEPER } from '../entities/creeper/creeper-config.js';
import { CreeperRenderer, CREEPER_COLOR } from '../render/creeper-renderer.js';
import { loadMobSkinTexture, loadMobSkinManifest } from '../render/mob-skin-texture.js';
import { PASSIVE_SPAWN, findPassiveSpawnPosition, isPassiveSpawnHour } from '../entities/passive/passive-spawner.js';
import { SOLDIER, SOLDIER_TYPE, SOLDIER_SHOT, SOLDIER_TRACER } from '../entities/soldiers/soldier-config.js';
import { soldierHitChance, soldierMissPoint, judgeSoldierShot } from '../entities/soldiers/soldier-shooting.js';
import { findSoldierSpawnSite } from '../entities/soldiers/soldier-spawn-site.js';
import { SoldierRenderer } from '../render/soldier-renderer.js';
import { SoldierMuzzleFx } from '../render/soldier-muzzle-fx.js';
import { SOLDIER_COLORS } from '../render/soldier-geometry.js';
import { carbineSparkSeeds, carbineSparkParams } from '../render/carbine-fx-config.js';
import { ZombieRenderer } from '../render/zombie-renderer.js';
import { loadZombieSkinTexture } from '../render/zombie-skin-texture.js';
import { TurretRenderer } from '../render/turret-renderer.js';
import { loadTurretTopGeometry } from '../render/turret-top-geometry.js';
import { loadNestBlueprint } from '../entities/zombie-nests/nest-blueprint.js';
import { ZombieNestService } from '../entities/zombie-nests/zombie-nest-service.js';
import { ZombieNestController } from '../entities/zombie-nests/zombie-nest-controller.js';
import { TurretService } from '../entities/turrets/turret-service.js';
import { TurretController } from '../entities/turrets/turret-controller.js';
import { createTurretBlueprint } from '../entities/turrets/turret-blueprint.js';
import { computeTurretUpdates, hasLineOfSight, shortestAngleDiff } from '../entities/turrets/turret-system.js';
import { DRAGON_TYPE, FIREBALL_TYPE, FIREBALL, DRAGON_CORE_OBB } from '../entities/dragons/dragon-config.js';
import { dragonDefinition, DragonService } from '../entities/dragons/dragon-system.js';
import { fireballDefinition, judgeFireball } from '../entities/dragons/fireball-system.js';
import { IGNIS_TYPE, IGNIS, IGNIS_ATTACKS, IGNIS_SPIKE, IGNIS_AOE } from '../entities/ignis/ignis-config.js';
import { ignisDefinition, IgnisService } from '../entities/ignis/ignis-system.js';
import { IgnisRenderer } from '../render/ignis-renderer.js';
import { BladeSweepRenderer } from '../render/blade-sweep.js';
import { loadIgnisAsset, IGNIS_DEATH_COLOR } from '../render/ignis-model.js';
import { GUARDIAN_TYPE, GUARDIAN, GUARDIAN_ATTACKS } from '../entities/guardian/guardian-config.js';
import { guardianDefinition, GuardianService } from '../entities/guardian/guardian-system.js';
import { GuardianRenderer } from '../render/guardian-renderer.js';
import { loadGuardianAsset, GUARDIAN_DEATH_COLOR } from '../render/guardian-model.js';
import { applyDamage } from '../player/health.js';
import { CastleHeal, isInCastleHealZone } from '../player/castle-heal.js';
import { FireballRenderer } from '../render/fireball-renderer.js';
import { playerHitboxLocal } from '../player/physics.js';
import { bossMapAt, warmBossAnchors } from '../entities/bosses/boss-map.js';
import { bossSlotsFor } from '../entities/bosses/boss-registry.js';
import { DragonRenderer } from '../render/dragon-renderer.js';
import { loadDragonAsset } from '../render/dragon-model.js';
import { projectileDefinition, judgeProjectile } from '../entities/turrets/projectile-system.js';
import { PlaygroundService } from '../entities/playground/playground-service.js';
import { ProjectileRenderer } from '../render/projectile-renderer.js';
import { TURRET, TURRET_MUZZLE_FX } from '../entities/turrets/turret-config.js';
import { MinecartService, minecartDefinition } from '../entities/minecarts/minecart-system.js';
import { MINECART_TYPE, MINECART } from '../entities/minecarts/minecart-config.js';
import { MinecartRenderer } from '../render/minecart-renderer.js';
import { loadAtlas } from '../mesh/atlas-loader.js';
import { findSpawnY } from '../gen/terrain.js';
import { getCitySpawnPoint, getCityInfo } from '../gen/structures/city-layout.js';
import { Player } from '../player/player.js';
import { Persistence } from '../save/persistence.js';
import { CoordsHUD } from '../ui/coords-hud.js';
import { HealthHUD } from '../ui/health-hud.js';
import { EnemyCountsHUD } from '../ui/enemy-counts.js';
import { EnemyArrows } from '../ui/enemy-arrows.js';
import { DamageFlash } from '../ui/damage-flash.js';
import { HealGlow } from '../ui/heal-glow.js';
import { DamageNumbers } from '../ui/damage-numbers.js';
import { Minimap } from '../ui/minimap.js';
import { WaterReflectDock } from '../ui/water-reflect-dock.js';
import { BossHintHUD } from '../ui/boss-hint.js';
import { Crosshair } from '../ui/crosshair.js';
import { SettingsPanel } from '../ui/settings-panel.js';
// Pad 触屏操控层（2026-12-04）：左下方向键 / 右下跳 / 右上 Z X C V。
// （2026-12-10 起 Ctrl 键已删：ctrl+单击整体迁到徒手单击，修饰键不再存在。）
// ⚠️ **必须在 SettingsPanel 之前构造**：它要让位迷你地图与倒影调参坞，
// 而那两者已在前面建好；面板本身不依赖 Pad（只调 setPadControlsEnabled）。
import { PadControls } from '../ui/pad-controls.js';
import { createHotbar } from '../ui/hotbar.js';
import { InventoryPanel } from '../ui/inventory.js';
import { loadIconManifest } from '../ui/icons.js';
import { getBiome, seededRandom } from '../gen/noise.js';
import { nativeBiomeOf } from '../gen/native-biome.js';
import { loadStoredSettings, resolveSettings } from '../ui/settings.js';
import { Toast } from '../ui/toast.js';
import { pixelRatioFor, normPixelRatioMode } from '../render/pixel-ratio.js';
import { encodeProgress, decodeProgress } from '../save/progress-codec.js';
import { computeTarnZone, findNearestTarnZone } from '../gen/structures/tarn-zone.js';
import { computeArenaAnchor } from '../gen/structures/arena.js';
import { burningArenaTeleportPoint } from '../gen/structures/burning-arena.js';
import { ruinedCitadelTeleportPoint } from '../gen/structures/ruined-citadel.js';
import { jungleFortressTeleportPoint } from '../gen/structures/jungle-fortress.js';
import { wildenDenTeleportPoint } from '../gen/structures/wilden-den.js';
import { mysticalSiteTeleportPoint } from '../gen/structures/mystical-site.js';
import { hedgeMazeTeleportPoint } from '../gen/structures/hedge-maze.js';
import { desertMesaTeleportPoint } from '../gen/structures/desert-mesa.js';
import { cornerGuardTeleportPoint } from '../gen/structures/corner-guard.js';
import { endCityTeleportPoint } from '../gen/structures/end-city.js';
import { palaceTeleportPoint } from '../gen/structures/palace.js';
import { xiuxianTeleportPoint } from '../gen/structures/xiuxian.js';
import {
  computeShallowTarnAnchor, SHALLOW_TARN_OUTER_RADIUS,
  BEACH_WIDTH, SLOPE_WIDTH, shallowTarnShapePhase, shallowTarnLakeRadiusAt,
} from '../gen/structures/shallow-water-tarns.js';
import { computeEnclaveZone, enclaveTeleportPoint, inEnclaveRadius } from '../gen/structures/enclave-zone.js';
import { shallowTarnSurfaceYAt } from '../gen/structures/shallow-water-terrain.js';
import { tarnSurfaceYAt } from '../gen/structures/tarn-terrain.js';
import { WORLD_MAX_Y, WORLD_MIN_Y, SEA_Y, decodeBlockIndex } from '../voxel/constants.js';
import { RAIL_DIRS, deriveShape, shapeOfMeta, railWriteFor } from '../voxel/rail-shape.js';
import { isPowerWireBlock, metaWithConn, wireNeighborMask } from '../voxel/power-network.js';

/**
 * 「标记位置」的 localStorage key（v1.92）。
 *
 * ⚠️ **不进 `DEFAULT_SETTINGS` / `STORAGE_KEY`** —— 标记是**玩家数据**而不是配置：
 * 它不参与 URL 覆盖（`?mark=` 没有意义）、不进 `settingsVersion` 迁移、也不该被
 * 「恢复默认设置」清掉。与 `mc_heavy_settings_v1` 分开存（红线 1：两类数据各有自己的权威）。
 */
const MARK_KEY = 'mc_heavy_mark_v1';

/**
 * 玩家位置落盘的最小间隔（毫秒）。
 *
 * 用户 2026-10-31 要求「记录玩家位置的方法不要影响性能」—— 故**不每帧写**：
 * 常态每帧成本只是 `_maybeSavePlayerPos()` 里的三次减法比较，静止时零写入。
 * 5s 与 `Persistence.scheduleFlush` 的 edits 防抖同量级（两个独立的节流，不共用计时器 ——
 * edits 写的是 column 行、位置写的是 meta 行）。
 */
const PLAYER_POS_SAVE_INTERVAL_MS = 5000;
/** 位置落盘的最小位移（格）：小于它不写（站着不动时不产生任何 IndexedDB 事务）。 */
const PLAYER_POS_SAVE_MIN_MOVE = 1;

/**
 * 校验存档里的玩家位置（`meta.playerPos`）。
 *
 * 只认「三个有限数 + y 在世界高度范围内」—— 坏存档（手改 / 旧版本 / 写入时被中止的
 * 不完整行）不得把玩家放到 NaN 或世界外（与 `markedPosition()` / `teleportToSpawn()` 的
 * 同一防御口径）。非法 → 返回 null，调用方回落 City 出生点（旧存档自然兼容，
 * 无需 settingsVersion 式迁移）。
 * @param {unknown} pos
 * @returns {[number, number, number]|null}
 */
function validPlayerPos(pos) {
  if (!Array.isArray(pos) || pos.length !== 3) return null;
  if (!pos.every((v) => Number.isFinite(v))) return null;
  if (pos[1] < WORLD_MIN_Y || pos[1] > WORLD_MAX_Y) return null;
  return [pos[0], pos[1], pos[2]];
}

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
 * **模块级纯函数**（不读 `this`）—— 与 `validPlayerPos` 同处。
 *
 * ⚠️ **这是第五处同构三元链**（前四处：damageEntity / knockback /
 *   _onEntityDeath / _emitDamageNumber）—— 漏了某一类型，它的 half 当 0（脚底）
 *   ⇒ 边界几何下静默打不到。由 tests/enemy-wiring.spec.mjs 的「溅射中心」门拓到。
 *
 * @param {import('../entities/entity-manager.js').Entity} entity
 * @returns {number}
 */
function entityBodyHalf(entity) {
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

/**
 * 瞬移到高台地带时，落点相对**平台外缘**再往外的格数（v1.92）。
 *
 * 平台半径 114、缓坡宽 24 → 取 6 落在缓坡中部：脚下是黏土缓坡（高度已在插值下降），
 * 视野里能看见整片地带的轮廓（圆心在 120 格外），又不会站在圆外的自然地形上看不清边界。
 */
const TARN_TELEPORT_MARGIN = 6;

/**
 * 瞬移到浅水高台时，落点相对**该方位的湖岸线**再往外的格数（v2.19）。
 *
 * = 沙滩带宽 + 半个缓坡带（7 + 12 = 19）：落在缓坡中部 —— 身后是 City 那一侧的自然地形，
 * 面前是整个湖与五座台地（与「高台」按钮的 `TARN_TELEPORT_MARGIN` 同一口径）。
 * ⚠️ 两个带宽都从 `shallow-water-tarns.js` 读，不写字面量（红线 1）。
 */
const SHALLOW_TARN_TELEPORT_OFFSET = BEACH_WIDTH + Math.round(SLOPE_WIDTH / 2);

/**
 * 找「干燥岸边」时扫的方位步长（弧度，≈8.6°）与候选数（24 个 = 正西 ±103°）。
 *
 * 湖岸谐波最多 6 条、最短周期 120° ⇒ 8.6° 的步长足以采到每一个凸起/凹陷方位，
 * 又不会把候选数推多（每个候选只调一次带缓存的纯函数）。
 */
const SHALLOW_TARN_SHORE_STEP = 0.15;
const SHALLOW_TARN_SHORE_PROBES = 24;

/** 随机世界 seed（M3-4 新世界）：24bit 正整数，避开 0（noise 退化）与负值 */
export function randomSeed() {
  return 1 + Math.floor(Math.random() * 0xFFFFFF);
}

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
   * @param {import('./load-watchdog.js').LoadWatchdog} [opts.watchdog] 启动进展计时器（v2.99）。
   *   ⚠️ **全仓唯一实例**：`main.js` 建好后传进来，本类再传给 `Scheduler` → `StructureIndex`。
   *   缺省（fixture 页直建 Game）自建一个 —— 那些页面不启动 loading UI，自建只保证内部不必判空。
   */
  constructor({ canvas, registry, seed = null, viewDistance = 8, hudRoot, blurMipmap = false, budgetProfile = 'auto', chunkPace = 8, startWeather = null, shadows = true, skybox = true, reflect = true, ambient = true, storm = true, settings = null, watchdog = null }) {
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

    // ---- M6：丧尸装配 ----
    // ZombieService 是 M6 唯一玩法入口（M6 规格 §2）：state 权威仍在 EntityManager，
    // ZombieService 只管玩法校验/生命/slot 分配/AI 编排，不持有第二份实体集合（红线 1）。
    // ZombieRenderer 是六个固定容量 20 的 InstancedMesh（M6 规格 §3），**不走 EntityRenderLayer**
    // —— layer 是 per-entity Group 语义（20+ 实体时是性能反模式，M6 规格明令禁止每尸 Group）。
    // 两者经 onSpawn/onDespawn 钩子对称接线：slot 单一权威在 service，renderer 只接收。
    // 构造顺序：先 renderer 后 service —— service 的钩子闭包引用 renderer，反序会让闭包
    // 在「已创建但未赋值」的窗口里读到 undefined（运行时不炸只因闭包延迟调用，勿照直觉改回）。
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
    // 渲染层：2 个 InstancedMesh（车斗 + 4 轮），零实例时 visible=false
    this.minecartRenderer = new MinecartRenderer({ scene: this.scene });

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

    // ---- M8：TNT 爆炸装配 ----
    /** TNT 是否破坏地形（mc-lite `Game.js:92` 代码事实为 false：默认只伤害 + 连锁、不动地形）。
     *  ⚠️ **不宣称「实测过默认开关下的爆炸行为」** —— mc-lite 的 TNT 运行时目前是坏的
     *  （`PlayerInteraction.js:620/686` 引用未声明的 `worldAccess` → ReferenceError），
     *  故本仓库的 TNT 对齐口径是「读源码 + 推断意图」，验收报告须如实记录。 */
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

    /**
     * v1.64：枪击方块命中的特效（白闪 / 碎块）。
     *
     * 与 mc-lite 的 `pick.png` / `block_crash.png` 通用序列帧**刻意不同**：碎块颜色取自
     * **该方块命中那一面**的真实 atlas 像素（``block-color.js``）—— 打石头出灰、
     * 打草出绿，不需要任何新美术资源，也没有离线烘焙产物要维护。
     *
     * v1.67 按实玩反馈收敛：去掉球形闪光与面闪灭（改成品白闪：命中格整格变白后消失），
     * 并去掉 MAG7 的碎块散落与冲击波环。
     *
     * 容错：`colorResolver` 构造失败（取不到 atlas 像素）时退化成中性灰，不阻断启动。
     */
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
    // ---- 实际出生位置（与 `spawnX/spawnY/spawnZ` 是**两套口径**，勿混）----
    // `spawnX/spawnY/spawnZ` 永远 = City 出生点（「回家」按钮与既有 spec 的权威，语义不变）；
    // 本次真正落地的位置 = 上次停留处（合法时），否则 City 出生点。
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
    this.pickaxeView.load()
      .catch((err) => console.warn('[game] 镐子贴图加载失败，镐子档无视图模型：', err));
    // 战锤视图模型（2026-12-22）：与 viewArm / viewWeapon / pickaxeView / carbineView 五者互斥。
    // 挂 camera 下 = 只增 1 个 draw call（一个 Mesh）。异步加载不阻断启动（同镐子）。
    this.maceView = new MaceView({ camera: this.camera });
    this.maceView.setWeapon(WEAPON_IDS.ARM);
    this.maceView.load()
      .catch((err) => console.warn('[game] 战锤贴图加载失败，战锤档无视图模型：', err));
    /**
     * v3.46：手臂皮肤（离线烘焙产物，照 OpusCraft `steveSkin()` 的配色与分段）。
     * ⚠️ **异步加载不阻断启动**：失败时手臂退回中性肤色（构造器里的兜底），
     * 与丧尸皮肤同口径 —— 不因为一张贴图 404 而整页起不来。
     */
    loadPlayerSkinTexture()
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
    /**
     * v3.74 手枪 / 加特林的枪口特效（用户 2026-12-04，上游 `~/ttt/a/effect.html`）。
     *
     * ⚠️ **两份材质都是复用**：星芒走 `muzzle-flash-material.js`（KV-9/士兵共用），
     * 火星走 `carbine-fx-material.js` 的火花 TSL。自持的只是 **CPU 模拟**
     *（demo 的火星带阻力，KV-9 火花没有 —— 共用会改动后者已冻结的轨迹基线）。
     * ⚠️ `camera` 必须传：星芒挂它下面（相机空间锚点），不传会退化成世界冻结。
     */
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

    // 天气 + 雨效（M3-3）：状态机自动周期（晴 60~180s → 雨 30~90s，5s 过渡），
    // rain 效果移植 mc-lite RainEffect（world.isSolid 地面截停；267 滴分批迁移削峰）
    // ⚠️ v1.96 起 cloud 是 `solid:true` → **雨滴会停在云顶**（Y=35/55 云簇完全在雨幕循环高度
    // 42 的范围内）。实测默认 seed 出生点 City 中心雨幕半径 18 内 0 个云列 → 地面附近体验不变。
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
      this.persistence.scheduleFlush(this.world); // 5s 防抖写盘（有 edits 才真正写）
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
  }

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
  }

  /**
   * 切换渲染分辨率档位（v2.27 设置面板「分辨率」行：清晰 / 性能）。
   *
   * ## 为什么这个开关**不重载页面**（与视距/画质刻意不同）
   *
   * `applyViewDistance` 与 `setBlurQuality` 都必须 `location.assign` 重载：前者要重建
   * `BatchedMesh`（maxInstances 构造期固定）、后者要重建 mip 链（在纹理创建期决定）。
   * 而像素比只是 drawing buffer 的物理尺寸 —— `renderer.setPixelRatio()` 会自己
   * `setSize(w, h, false)` 重建 canvas 后备缓冲（`three.webgpu.js:59017`）。
   * 重载反而是错的：它会把世界、实体、编辑、雨幕全部重建一遍（数秒）。
   *
   * ## 雨滴联动（对齐 mc-lite `refreshRainQualityIfNeeded()`）
   *
   * mc-lite 切分辨率时重建雨效，按档位选雨滴数（性能档 120 / 清晰档 267）。
   * ⚠️ **档位判据用 `mode` 而不是算出来的像素比**：本仓性能档在 Retina 屏（dpr=2）上
   * 像素比是 1.0，拿绝对像素比查表（mc-lite 的 `scale ≤ 0.4` 那种）会落回满雨滴档 →
   * 静默不联动。雨滴数是 `BufferGeometry` 的顶点数，构造期固定，故只能 dispose 重建。
   *
   * @param {'sharp'|'performance'} mode
   * @returns {'sharp'|'performance'} 实际生效的档位（非法值回落默认档）
   */
  setPixelRatioMode(mode) {
    const m = normPixelRatioMode(mode);
    this._applyPixelRatio(m);
    this._rebuildRain(m);
    this._rebuildAmbientFx(m);
    return m;
  }

  /** 当前实际生效的渲染像素比（E2E 断言用；与 `renderer.getPixelRatio()` 同源） */
  get pixelRatio() { return this.renderer.getPixelRatio(); }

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
  }

  /** 档位 → 雨滴数（唯一权威 = `RAIN` 常量，见 `render/weather.js`） */
  rainParticleCount(mode) {
    return normPixelRatioMode(mode) === 'performance'
      ? RAIN.PARTICLE_COUNT_PERFORMANCE
      : RAIN.PARTICLE_COUNT;
  }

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
  }

  /**
   * 环境特效开关（面板与 `?ambient=0` 共用此入口，v3.26）。
   *
   * 生效值 = **玩家意图 AND 代码级隔离开关**（写成 OR 会让 `?ambient=0` 的 spec 隔离失效）。
   * @param {boolean} enabled @returns {boolean} 实际生效值
   */
  setAmbientFxEnabled(enabled) {
    this._ambientWanted = !!enabled;
    const eff = this._ambientWanted && this._ambientOption;
    this.leafFx?.setEnabled(eff);
    this.fireflyFx?.setEnabled(eff);
    return eff;
  }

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
  }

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
  }

  perfSnapshot() { return this.perf.snapshot(); }
  /** 切换视觉风格（'morning'/'noon'/'night'，null 恢复日夜循环；M2-6，M3 设置面板接入） */
  setVisualStyle(key) { this.dayNight.setStyle(key); }

  /**
   * v3.51：「光影微调」Tab 的四个薄封装（面板不得直连 dayNight，与 setVisualStyle 同口径）。
   *
   * 业务逻辑全在 `DayNight`（override 分桶 / 钳制 / 自动档冻结）—— 这里只转发。
   * @param {string} key LIGHT_TUNING_PARAMS 里的 key
   * @param {unknown} value
   * @returns {number|null} 实际生效值；非法输入 → null（面板据此把滑块回写）
   */
  setLightTuning(key, value) { return this.dayNight.setTuning(key, value); }

  /** v3.51：当前风格的全部调参清空，回风格表缺省（自动档同时解冻日夜推进）。 */
  resetLightTuning() { this.dayNight.resetTuning(); }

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
  }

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
  }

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
  }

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
  }

  /** 倒影强度（0~1）。关闭状态下只存值不写 uniform（否则会把倒影偷偷打开）。 */
  setReflectStrength(v) {
    const n = Number(v);
    this._reflectStrength = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : REFLECT_STRENGTH;
    if (this._reflectEnabled && this.ocean?.uReflectStrength) {
      this.ocean.uReflectStrength.value = this._reflectStrength;
    }
    return this._reflectStrength;
  }

  /** 随波扰动幅度（0~0.08）。 */
  setReflectDistort(v) {
    const n = Number(v);
    const d = Number.isFinite(n) ? Math.max(0, Math.min(0.08, n)) : REFLECT_DISTORT;
    if (this.ocean?.uReflectDistort) this.ocean.uReflectDistort.value = d;
    return d;
  }

  /** 倒影朦胧度（mip 级别 0~4）。 */
  setReflectBlur(v) {
    const n = Math.round(Number(v));
    const b = Number.isFinite(n) ? Math.max(0, Math.min(4, n)) : REFLECT_MIP_LEVEL;
    if (this.ocean?.uReflectMip) this.ocean.uReflectMip.value = b;
    return b;
  }

  /** 倒影刷新节奏（每 N 帧）。 */
  setReflectEvery(v) {
    this.reflectScheduler.setEvery(v);
    this.reflectScheduler.invalidate();
    return this.reflectScheduler.every;
  }

  /**
   * 地面水汪的表面凹凸幅度（0~`PUDDLE_RELIEF_MAX`）。
   * 0 ⇒ 平镜（第五级零回归锚点）。静态，不随时间流动。
   */
  setPuddleRelief(v) {
    const a = puddleReliefClamp(v);
    PUDDLE_RELIEF_UNIFORMS.uPuddleRelief.value = a;
    return a;
  }

  /** 地面水汪倒影的基础朦胧度（mip 级别 0~4）。 */
  setPuddleBlur(v) {
    const b = puddleBlurClamp(v);
    PUDDLE_RELIEF_UNIFORMS.uPuddleBlur.value = b;
    return b;
  }

  /** 地面水汪倒影的圆核柔化强度（0~1）。0 ⇒ 只靠 mip（第六级零回归锚点）。 */
  setPuddleSoft(v) {
    const k = puddleSoftWeightAt(Number(v));
    PUDDLE_RELIEF_UNIFORMS.uPuddleSoft.value = k;
    return k;
  }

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
  }

  /** 倒影完全消失的高度（格）。超过它反射 pass 整个不跑。 */
  setReflectHeightZero(v) {
    const n = Number(v);
    const want = Number.isFinite(n) ? Math.max(2, Math.min(240, n)) : REFLECT_HEIGHT_ZERO;
    this._reflectHeightZero = Math.max(want, this._reflectHeightFull + 1);
    if (this.ocean?.uReflectHeightFade) this.reflectScheduler.invalidate();
    return this._reflectHeightZero;
  }

  /**
   * 掠射（视角）项权重 0~1。0 = 关掉该项（倒影不随俯仰变）。
   * ⚠️ 改它需重建材质节点（它是编译期常量进了 mix 的左端），故走 uniform 路径。
   */
  setReflectGraze(v) {
    const n = Number(v);
    const g = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : REFLECT_GRAZE;
    if (this.ocean?.uReflectGraze) this.ocean.uReflectGraze.value = g;
    return g;
  }

  /**
   * 反射 RT 分辨率倍率（0.1~1）。**不是性能旋钮**（实测 0.125 与 0.5 只差 0.1ms），
   * 它改的是显存与倒影锐度。改完强制下一帧刷新（RT 要重建）。
   */
  setReflectScale(v) {
    const s = this.ocean?.setReflectScale ? this.ocean.setReflectScale(v) : REFLECT_RESOLUTION_SCALE;
    this.reflectScheduler.invalidate();
    return s;
  }

  /**
   * 倒影反射率（0.1~1）—— 水面吸收。1 = 理想镜面（会把水面抬到天空亮度）。
   * 与强度是两个独立自由度：降它保留倒影形体、只压亮度。
   */
  setReflectTint(v) {
    const n = Number(v);
    const t = Number.isFinite(n) ? Math.max(0.1, Math.min(1, n)) : REFLECT_TINT;
    if (this.ocean?.uReflectTint) this.ocean.uReflectTint.value = t;
    return t;
  }

  /**
   * 阴影总开关（代码级开关，DR-7：**不进设置面板**，默认开）。
   * 两个入口：① 构造选项 `shadows`（`?shadows=0` URL 参数，main.js 解析后传入）② 本方法。
   * 消费方是 E2E / 视觉测试的隔离（关阴影消掉 drawCalls 尖峰，量 drawCalls 的 spec 须先关）。
   * 三步缺一不可：① castShadow 门控投射；② uShadowStrength 置 0 —— 只改 castShadow 时
   * shadow() 节点仍在 node graph 里（VSM 下 receiveShadow 对象也进阴影 pass），材质侧须
   * 同步归零；③ needsUpdate 强制下一次阴影 pass 重渲（否则 map 里仍是旧影）。
   * ⚠️ 同时设 `dayNight.shadowEnabled` 标志：DayNight._apply 每次日夜推进都写
   * uShadowStrength，不遵守标志的话「关闭」会在正常日夜循环的下一帧被覆写回 skyDim
   * —— 静默失效（override 风格的测试路径 update() early-return，测不出来）。
   */
  setShadowsEnabled(enabled) {
    this.dayNight.shadowEnabled = enabled;
    this.sunLight.castShadow = enabled;
    this.renderWorld.materials.dayNight.uShadowStrength.value = enabled ? this.dayNight.params.skyDim : 0;
    if (enabled) this.sunLight.shadow.needsUpdate = true;
  }

  /** 阴影是否开启（E2E 断言用） */
  get shadowsEnabled() { return this.sunLight.castShadow; }

  /**
   * 雾色模式开关（v1.59：雾色融入天空 vs 固定 0x87ceeb）。
   *
   * 消费方 = 设置面板「雾色」行（默认**开**）与 `?fog=0|1` URL 入口。
   * 开关走材质 uniform 的 `mix()` 插值（不是代码分支）→ 关闭时 **逐位** 回到 v1.58 行为。
   *
   * ⚠️ **开启条件是 `this.sky` 存在**：`setupFog()` 只在传入 sky 时构建天空采样节点。
   * 天空盒未启用（`?skybox=0`）、加载失败、或启动时「雾色」已开但 sky 为 null —— 三者都
   * 无法采样（没有立方图），此时 `uFogColorMix` 恒为 0，不得谎报开启状态。
   * 返回实际生效值（调用方 UI 可能据此提示，与 `setTntBlockDamage` 同口径）。
   *
   * @param {boolean} enabled
   * @returns {boolean} 实际生效值
   */
  setFogColorEnabled(enabled) {
    const u = this.fog?.uFogColorMix;
    if (!u) return false;
    // 没有天空盒就没有天空色可融入 —— 静默保持关闭（不写 1，否则采样未绑定立方图 → 全黑雾）
    const effective = !!enabled && this.sky !== null;
    u.value = effective ? 1 : 0;
    return effective;
  }

  /** 雾色模式是否实际开启（E2E 断言用） */
  get fogColorEnabled() { return (this.fog?.uFogColorMix?.value ?? 0) > 0.5; }

  /**
   * v1.63：背景音乐开关（设置面板「背景音乐」行与 `?bgm=0|1` 的落点）。
   *
   * ⚠️ **开关与「真的在出声」是两件事**：开启后还需 buffer 解码完（`preload()` 异步，4MB）
   * 且 AudioContext 已被用户手势恢复（`Player` 的 canvas 点击 → `unlock()`）。两者任意一个
   * 未到，音乐只是「待播」—— 消费者不得把 `musicEnabled === true` 当成「已经响了」。
   * 无法出声时本方法**不抛错也不谎报**：返回实际播放状态（与 `setFogColorEnabled` 同口径）。
   *
   * @param {boolean} enabled @returns {boolean} 当前是否真的在播
   */
  setMusicEnabled(enabled) {
    return this.audioManager?.setMusicEnabled(enabled) ?? false;
  }

  /** 背景音乐开关意图（面板/测试读设置口径，不判断是否已出声） */
  get musicEnabled() { return this.audioManager?.musicEnabled ?? false; }

  // ==================== 瞬移（设置面板「瞬移」行，v1.92） ====================
  //
  // 四个入口的**唯一权威都在本类**（面板只做 DOM 与文案，不碰 world/player）—— 与
  // `setMusicEnabled` 同一手法：面板拿不到世界数据，散落进去就会逼它 import voxel/gen 层，
  // 违反依赖方向（§3）。

  /**
   * 瞬移到**最近的高台地带边缘**（设置面板「高台地带」按钮）。
   *
   * ## 落点为什么是「边缘」而不是圆心
   *
   * 用户 2026-10-29 裁定：「传送到高台地带的边缘处」。圆心是冰面 + 紫晶柱内环，
   * 传送进去会**埋在结构里**（紫晶柱内环半径 20，圆心正中就是柱群）；边缘在缓坡上，
   * 一睁眼就能看见整片地带，也方便直接往里走。
   *
   * ## y 用真实方块高度，不用 `findSpawnY`
   *
   * `findSpawnY` 从世界顶向下扫**第一个非空方块**，会把地带的巨型云（y∈[54,95]）当地面
   * —— 实测那是既有坑（CLAUDE.md「findSpawnY 会把空中结构当出生点」）。这里从 `plateauY`
   * 向上扫到第一个「脚下实心且自身与头顶都是空气」的格，云层天然被排除。
   * ⚠️ **v1.96 起 cloud 是 `solid:true`**，旧理由「云 `solid=0`」已失效 —— 真正的判据是
   * 「自身与头顶都是空气」：云块本身占格，露天的云顶格上方才是空气，所以逐列扫描时云
   * **不会**成为落点。行为零变化（`tarn-zone.spec` 把 cloud 列入 `SLOPE_NON_SURFACE`，同口径）。
   *
   * ## 传送后不等 column
   *
   * `player.spawn` 只改 `physics.pos`，渲染/调度由帧循环的 `scheduler.update(playerX, playerZ)`
   * 自动跟上（同 `spawn` 的既有路径）。远处目标会先看到天空再逐片长出地形 —— 这与
   * 玩家自己飞过去时完全一致，不必另建等待逻辑。
   *
   * @returns {{ok: true, x: number, y: number, z: number, dist: number} | {ok: false, reason: string}}
   */
  teleportToTarnZone() {
    const p = this.player?.physics?.pos;
    if (!p) return { ok: false, reason: 'no-player' };
    const found = findNearestTarnZone(p.x, p.z, this.seed);
    if (!found) return { ok: false, reason: 'not-found' };
    const lay = computeTarnZone(found.regionX, found.regionZ, this.seed);
    if (!lay) return { ok: false, reason: 'not-found' };

    // 落点 = 平台外缘再往外 TARN_TELEPORT_MARGIN 格（落在缓坡带上，看得见整片地带）。
    // ⚠️ 方向从圆心指向玩家：玩家是从自己这一侧过来的，落在近端边缘而不是绕到对面。
    const dx = p.x - lay.cx, dz = p.z - lay.cz;
    const len = Math.hypot(dx, dz) || 1;
    const r = lay.platformRadius + TARN_TELEPORT_MARGIN;
    const x = Math.round(lay.cx + (dx / len) * r);
    const z = Math.round(lay.cz + (dz / len) * r);

    // y 用**纯函数**算，不等 column 加载（见下面 `_teleportTo` 的说明）。
    const y = tarnSurfaceYAt(x, z, this.seed, lay) + 1; // +1 = 地表方块之上那一格（脚底）
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'tarn', x, y, z, dist: Math.round(found.dist) };
  }

  /**
   * 传送的**唯一落地实现**（五个入口共用，红线 1）。
   *
   * ## 为什么不等目标 column 加载
   *
   * 第一版写成 `await _waitForColumn(...)` 再扫真实地表高度，**实测不可行**：
   * `_waitForColumn` 靠手动驱动 `scheduler.update` 逼 GEN，而 vd=2 时加载半径只有
   * 48 格 —— 目标在 1200 格外永远进不了半径 → 30 秒后抛超时，且 async 面板回调把异常
   * 吞掉，玩家看到的是「按钮完全没反应」（toast 一个字都没有）。
   * 把调度中心推过去也一样：那等于要求「在 tick 之外把整片目标区域加载完」，
   * 1500+ column 的 GEN 是秒级操作，面板点击不该阻塞那么久。
   *
   * ## 正确做法
   *
   * ① 高度用**纯函数**算（`tarnSurfaceYAt` 与地形生成同一份公式；标记位置直接存玩家踩过
   *    的 y），不依赖 column 是否已加载；
   * ② `player.spawn` 只改物理坐标，**不判断脚下有没有方块**；
   * ③ 传送后帧循环的 `scheduler.update(playerX, playerZ)` 自动把调度中心移过去，
   *    目标区域逐片加载 —— 与玩家自己飞过去时完全一致，没有额外的等待逻辑。
   * ④ 加载完成前玩家可能短暂悬空（下方是空气），由物理每帧重力拉落；`fillTarnPlateau`
   *    生成的地表一旦上传就站稳。
   *
   * @param {number} x @param {number} y @param {number} z
   */
  _teleportTo(x, y, z) {
    this.player.spawn(x, y, z);
    // v2.62：传送后位置突变，重置玩家速度差分的基准 —— 否则下一帧会算出
    // 「新pos − 旧pos」的伪速度（可达几万格/秒）传进焰魔跳劈预判（final review P1-1）。
    this._prevPlayerPos = null;
    // v3.56：传送同样重置回血推进器的时间基准。
    //
    // ⚠️ **为什么不是可选项**：`advance` 用「上一帧 nowMs」算 dt，而 dt 上限是 100ms。
    // 传送到城堡里时不会出问题（上限把它钳住了），但**离开**城堡时若不重置，
    // `reset()` 已把 `_lastMs` 置空 ⇒ 自然无害。真正需要它的场景是「传送前后都在范围内」
    // （例如从城墙上「回家」到中心）：累积的余数会跟到新位置，让第一格回得早一拍。
    // 同 `DamageFlash` 在 `reset()` 里清基准的口径。
    this._castleHeal?.reset();
    this._healGlow?.reset();
    // 解卡（近处传送）：目标 column 已加载时，落点可能已被地形/结构埋住 → 当场抬出来。
    // 远处传送此刻读到的全是空气（column 未加载），这里是 no-op，由 `onColumnReady`
    // 的那一次接管（见 `_resolvePlayerStuck`）。
    this._resolvePlayerStuck();
    // 传送后位置突变，不能等帧循环的 5s 节流 —— 否则「传送完立刻关页」会回到传送前的位置。
    this._savePlayerPos();
    // 把调度中心立刻推到目标：帧循环下一帧就会用它（`scheduler.update(playerX, playerZ)`
    // 本来每帧都读玩家位置，这里只是让**本帧剩余时间**就开始朝目标 GEN，省 16ms）。
    this.scheduler.update(x, z);
  }

  /**
   * 玩家被埋进方块时向上解卡（**唯一入口**，三个触发点共用）。
   *
   * ## 为什么需要（根因）
   *
   * `_teleportTo()` 刻意不等目标 column 加载 → 传送当帧目标区域全是未加载 column，
   * `getBlockId` 对缺失 column 返回 0（空气）→ 玩家悬空、重力一路拉到世界底；随后 column
   * GEN 完成，`fillColumn` 的「底部补实」把 `WORLD_MIN_Y` 到地表之间全填成 stone →
   * **玩家 AABB 整个埋在实心石头里**，而 `_moveAxis` 碰撞后二分回退到零位移并清零 `vel`
   * → 水平与竖直全部冻结（用户 2026-10-31 报告的「瞬移完卡在地底下动弹不得」）。
   *
   * ## 三个触发点（不放帧循环）
   *
   * ① `onColumnReady` —— **主根因的修复点**：传送/出生后目标 column 加载完成的那一刻；
   *    也覆盖「column 卸载重载后结构覆盖玩家」。
   * ② `_teleportTo` —— 近处传送（目标 column 已加载）。
   * ③ `start()` 的 `player.spawn` 之后 —— 恢复的位置被埋。
   *
   * 刻意**不**放帧循环：那里每帧跑会与矿车的 `pendingPlayerLift`（帧内把玩家顶到车顶）
   * 抢写 `pos.y`，而三个事件触发点已覆盖全部被埋路径。
   *
   * @param {import('../voxel/chunk-column.js').ChunkColumn} [column] 传入时先做「该 column 是否与
   *        玩家 AABB 覆盖的 column 范围相交」的门控 —— 远处 column 加载不该付这份钱
   *        （一帧可能有几十个 column ready）。
   * @returns {number} 实际抬升格数（0 = 没被埋 / 门控拦下 / 乘坐中）
   */
  _resolvePlayerStuck(column) {
    const physics = this.player?.physics;
    if (!physics) return 0;
    // 乘坐矿车期间位置由矿车锁定（`_updateMinecartRiding` 写 `pos.y = 车顶`），不得抢写 ——
    // 抢写会把乘客从车上抬走，下一帧又被锁回来（抖动）。
    if (this.player.ridingMinecartId) return 0;
    if (column) {
      // 相交判据走 `physics.aabb()`（PLAYER_WIDTH 的单一权威派生），不写 0.3 字面量副本。
      const b = physics.aabb();
      const cx0 = Math.floor(b.minX / 16), cx1 = Math.floor(b.maxX / 16);
      const cz0 = Math.floor(b.minZ / 16), cz1 = Math.floor(b.maxZ / 16);
      if (column.cx < cx0 || column.cx > cx1 || column.cz < cz0 || column.cz > cz1) return 0;
    }
    return physics.resolveStuck();
  }

  /**
   * 把玩家当前位置写进存档 meta（**唯一写入点**，三个调用方：帧循环节流 / 传送 / 页面隐藏退出）。
   *
   * ## `_lastSavedPos === null` 意味着「位置写盘未启用」
   *
   * 两个时机它是 null：① `start()` 还没跑到 `player.spawn`（Player 未构造）；
   * ② `_discardEdits()` 刚丢弃了玩家改动（换世界 / 删缓存 / 导入进度）。
   * ② 是**载荷性的**：那三条路径都用 `saveMeta` 整行 put（不含 playerPos）把旧位置作废，
   * 而随后的 `location.assign/reload` 会触发 `beforeunload` → 本方法。不拦的话旧世界的
   * 坐标会被写回新世界的 meta（新 seed 下那个坐标的地形完全不同）。同 CLAUDE.md 已记的
   * 「禁止只清 IndexedDB 不清内存 —— 残留会在任何来得及提交的时机写回」同一类竞态。
   *
   * 非有限数一律不写 —— 写 NaN 进存档会让下次启动读到非法位置（与 `teleportToSpawn` 的
   * 同一防御口径）。启动时读回的校验在 `validPlayerPos()`。
   */
  _savePlayerPos() {
    if (!this._lastSavedPos) return;   // 写盘未启用（见上）
    const p = this.player?.physics?.pos;
    if (!p || ![p.x, p.y, p.z].every((v) => Number.isFinite(v))) return;
    this._lastSavedPos = { x: p.x, y: p.y, z: p.z };
    this._lastSavedPosAt = performance.now();
    this.persistence.savePlayerPos([p.x, p.y, p.z]);
  }

  /**
   * 帧循环节流写盘：距上次写入 ≥ `PLAYER_POS_SAVE_INTERVAL_MS` **且** 移动 ≥
   * `PLAYER_POS_SAVE_MIN_MOVE` 格才写。
   *
   * 常态成本 = 一次时间比较（未到期直接 return）；到期后再做三次减法。静止时零写入、
   * 零 IndexedDB 事务（用户要求「不要影响性能」的落点）。
   *
   * ⚠️ 基线 `_lastSavedPos` 在 `start()` 里初始化（不写盘 —— 启动时读的就是存档里的值，
   * 写回去是冗余事务）；为 null 时直接返回，不得凭空写一次。
   * @param {number} nowMs 帧循环的 `performance.now()` 基准时间戳
   */
  _maybeSavePlayerPos(nowMs) {
    const last = this._lastSavedPos;
    if (!last) return;
    if (nowMs - this._lastSavedPosAt < PLAYER_POS_SAVE_INTERVAL_MS) return;
    const p = this.player.physics.pos;
    const dx = p.x - last.x, dy = p.y - last.y, dz = p.z - last.z;
    const min = PLAYER_POS_SAVE_MIN_MOVE;
    if (dx * dx + dy * dy + dz * dz < min * min) return;
    this._savePlayerPos();
  }

  /**
   * 记录当前玩家位置为「标记」（设置面板「标记位置」按钮）。
   *
   * 持久化到 localStorage（用户 2026-10-29 裁定「跨会话保留」），**不进设置对象** ——
   * 它不是一个「配置」，不参与 URL 覆盖、不进 `settingsVersion` 迁移。用独立 key。
   *
   * @returns {{ok: true, x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  markPosition() {
    const p = this.player?.physics?.pos;
    if (!p) return { ok: false, reason: 'no-player' };
    const mark = { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) };
    try {
      localStorage.setItem(MARK_KEY, JSON.stringify(mark));
    } catch { /* 私密模式配额失败：内存里也记一份，本次会话仍可用 */ }
    this._markCache = mark;
    return { ok: true, kind: 'mark', ...mark };
  }

  /**
   * 瞬移到已记录的位置（设置面板「跳转」按钮）。
   *
   * ⚠️ **没有标记时不做任何事**（不传送、不改玩家状态），只返回 reason —— 传送到 (0,0)
   * 之类的兜底会让玩家莫名其妙被扔到出生点附近。
   *
   * @returns {{ok: true, x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToMark() {
    const p = this.player?.physics?.pos;
    if (!p) return { ok: false, reason: 'no-player' };
    const mark = this.markedPosition();
    if (!mark) return { ok: false, reason: 'no-mark' };
    // y 用存档里的值（标记时玩家就站在那儿，比重新扫地表更忠实于「我刚站过的地方」），
    // 也因此不需要等目标 column 加载。
    this._teleportTo(mark.x, mark.y, mark.z);
    return { ok: true, kind: 'mark-go', ...mark };
  }

  /**
   * 回到出生点（设置面板「回家」按钮，v1.97）。
   *
   * 出生点 = `this.spawnX/spawnY/spawnZ`：启动期从 `getCitySpawnPoint(city)` 取 x/z、
   * `findSpawnY` 取 y（当时出生 column 已 `_waitForColumn` 完，横扫到的就是真实地表）。
   *
   * ## y 用启动时缓存的 spawnY，不在点击时重扫
   *
   * 点击时玩家可能在 1200 格外，出生 column 早已被卸载、世界里读到全是空气 ——
   * 此时 `findSpawnY` 会一路扫到兜底 `SEA_Y + 2`，把玩家传到半空或水面下。
   * 而缓存值来自「column 已加载」的启动期，与 `player.spawn(spawnX, spawnY, spawnZ)`
   * 走的是同一份数字（红线 1：出生点只有一份权威，不另建副本）。
   * 与 `teleportToMark` 同理：传送不等目标 column，落地后由帧循环的
   * `scheduler.update(playerX, playerZ)` 逐片加载（见 `_teleportTo`）。
   *
   * @returns {{ok: true, kind: 'spawn', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToSpawn() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const { spawnX: x, spawnY: y, spawnZ: z } = this;
    // `findSpawnY` 的兜底、以及 meta/URL 带来的异常值都可能是非有限数 —— 传送到 NaN
    // 会让玩家位置永久坏掉（物理层算不出碰撞），故宁可报错不动玩家。
    if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: 'not-found' };
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'spawn', x, y, z };
  }

  /**
   * 瞬移到**围场**（原「小竞技场」= 城门竞技场，设置面板「围场」按钮，v2.10 新增、v2.87 改名）。
   *
   * ⚠️ **术语（用户 2026-11-09 裁定）**：「围场」= 本方法去的城南门外草地竞技场
   * （`gen/structures/arena.js`，41×79）；「竞技场」= 城东沙漠的大竞技场
   * （`burning-arena.js`，85×85×80，见 `teleportToBurningArena`）。两者互不重叠。
   * 方法名 `teleportToArena` **刻意保留**（与 `arena.js` / `computeArenaAnchor` /
   * `btn-teleport-arena` 同一族命名，改名会波及 E2E 与单测的 id/函数名），
   * 只有**玩家可见文案**改成「围场」。
   *
   * 落点 = 围场占地**中心**、y = `anchor.floorY + 1`（脚底踩在地板层上方一格）。
   * 这个 y 口径与 `apply.js` 阶段 2.9 的光栅化落位同源：那里 `rasterizeStructure(... ,
   * floorY - (floorRow - 1), ...)` 让**地板层**正好坐落在 `floorY`，故站在 `floorY + 1`
   * 就是站在场地上（与 `tarn` 的 `tarnSurfaceYAt(...) + 1` 同一手法）。
   *
   * ⚠️ **不与 `computeArenaAnchor` 的缓存脱钩**：那个函数带 64 项 seed 缓存、实测中位 56ms，
   * 每次点击算一次完全可接受 —— 不要为它建第二份落点副本（红线 1）。
   *
   * ⚠️ **没有围场时不做任何事**（`computeArenaAnchor` 在少数 seed 会返回 null ——
   * 南门外 240 格内找不到合法落点），只返回 `no-arena`。
   *
   * ⚠️ **reason 必须与「没找到高台」的 `not-found` 区分开**：两者是完全不同的处境
   * （一个换个 seed 就能碰上、一个得再走远点），合成一句「附近没有」会让玩家走错方向。
   * 面板 `_teleportMessage` 按 reason 逐条映射（v1.92 定的口径）。
   *
   * @returns {{ok: true, kind: 'arena', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToArena() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const a = computeArenaAnchor(this.seed);
    if (!a) return { ok: false, reason: 'no-arena' };
    const x = a.wx, z = a.wz, y = a.floorY + 1;
    if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: 'no-arena' };
    // 落地后由帧循环的 `scheduler.update(playerX, playerZ)` 逐片加载（同 `_teleportTo` 的说明）。
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'arena', x, y, z };
  }

  /**
   * 瞬移到**大竞技场**（城东沙漠的 burning arena，设置面板「竞技场」按钮，v2.87）。
   *
   * ⚠️ **术语**：「竞技场」= 大竞技场（本方法）；「围场」= 原小竞技场（`teleportToArena`）。
   * 用户 2026-11-09：「原来设置面板中的『竞技场』按钮点击后跳转到现在刚增加的大竞技场，
   * 瞬移到大竞技场边缘的平地的位置」。
   *
   * 落点唯一权威 = `burningArenaTeleportPoint(seed)`（占地西缘外 6 格的沙漠平地，
   * y = 自然地表 + 1）—— 本方法**不复算**任何坐标（红线 1）。
   *
   * ⚠️ **reason 用独立的 `no-burning-arena`**：与围场的 `no-arena` 是两种处境
   * （大竞技场每 seed 必生成，返回 null 只可能是锚点搜索窗内无解），面板逐 reason 映射。
   *
   * @returns {{ok: true, kind: 'burning-arena', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToBurningArena() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = burningArenaTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-burning-arena' };
    // 落地后由帧循环的 `scheduler.update(playerX, playerZ)` 逐片加载（同 `_teleportTo` 的说明）。
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'burning-arena', ...p };
  }

  /**
   * 瞬移到**废弃堡垒**（城西干燥沙漠的 ruined citadel，设置面板「堡垒」按钮，v2.89）。
   *
   * ⚠️ **与大竞技场分居 City 两侧**：大竞技场在城东（`teleportToBurningArena`），本结构在城西。
   *
   * 落点唯一权威 = `ruinedCitadelTeleportPoint(seed)`（占地**东缘**外 6 格的沙漠平地，
   * y = 自然地表 + 1）—— 本方法**不复算**任何坐标（红线 1）。
   *
   * ⚠️ **reason 用独立的 `no-ruined-citadel`**：与大竞技场的 `no-burning-arena`、围场的
   * `no-arena` 是三种处境（本结构每 seed 必生成，返回 null 只可能是锚点搜索窗内无解），
   * 面板逐 reason 映射。
   *
   * @returns {{ok: true, kind: 'ruined-citadel', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToRuinedCitadel() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = ruinedCitadelTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-ruined-citadel' };
    // 落地后由帧循环的 `scheduler.update(playerX, playerZ)` 逐片加载（同 `_teleportTo` 的说明）。
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'ruined-citadel', ...p };
  }

  /**
   * 瞬移到**丛林要塞**（城西第一个丛林地带的 jungle fortress，面板「要塞」按钮，v3.13）。
   *
   * 落点唯一权威 = `jungleFortressTeleportPoint(seed)`（占地**东缘**外 6 格，
   * y = **整形后**地表 + 1）—— 本方法**不复算**任何坐标（红线 1）。
   *
   * ⚠️ **y 不能用自然高度**：落点在缓坡带内，8/8 seed 自然 h 4~5 而整形后 1~2
   * ⇒ 用自然值会让玩家悬空 2~3 格（判据已在单测里钉住）。
   *
   * ⚠️ **reason 用独立的 `no-jungle-fortress`**：与其余六个入口各自一种处境，面板逐 reason 映射。
   *
   * @returns {{ok: true, kind: 'jungle-fortress', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  /**
   * 瞬移到山地飞地（设置面板瞬移区**第二行**的「山地」按钮，2026-12-01）。
   *
   * 落点 = 飞地靠 City 那一侧的干燥岸上（唯一权威 `enclaveTeleportPoint`）。
   * y 由 `enclaveSurfaceY + 1` 给出（与地形生成同一份公式，红线 1）。
   * ⚠️ reason 用独立的 `no-mountain`（与「附近没有高台地带」的 not-found 是两种处境）。
   * @returns {{ok:true, kind:'mountain', x:number,y:number,z:number}|{ok:false, reason:string}}
   */
  teleportToMountain() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = enclaveTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-mountain' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'mountain', ...p };
  }

  teleportToJungleFortress() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = jungleFortressTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-jungle-fortress' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'jungle-fortress', ...p };
  }

  /**
   * 瞬移到 Wilden Den（设置面板「妖巢」按钮，2026-12-02）。
   *
   * 落点唯一权威 = `wildenDenTeleportPoint(seed)`（占地**北缘**外 6 格，
   * y 由 `wildenDenSurfaceYAt(...) + 1` 给出）—— 不得在此复算。
   * ☠️ 用 baseY 会让玩家悬空（塔基被逐列石墩抬高了）。
   */
  teleportToWildenDen() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = wildenDenTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-wilden-den' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'wilden-den', ...p };
  }

  /**
   * 瞬移到神秘祭坛（设置面板「祭坛」按钮，用户 2026-12-02：「就放在妖巢的右侧」）。
   *
   * 落点唯一权威 = `mysticalSiteTeleportPoint(seed)`（占地**东缘**外 6 格，
   * y 由 `mysticalSiteSurfaceYAt(...) + 1` 给出）—— 不得在此复算。
   * ☠️ 用 baseY 会让玩家悬空（土台被逐列石墩抬高了）。
   */
  teleportToMysticalSite() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = mysticalSiteTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-mystical-site' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'mystical-site', ...p };
  }

  /**
   * 瞬移到树篱迷宫（设置面板「迷宫」按钮，用户 2026-12-03：「祭坛右侧」）。
   *
   * 落点唯一权威 = `hedgeMazeTeleportPoint(seed)`（占地**南缘**外 6 格，
   * y 由 `hedgeMazeSurfaceYAt(...) + 1` 给出）—— 不得在此复算。
   * ☠️ 用 baseY 会让玩家悬空（落点比沙台低 3~5 格，那里无墩）。
   */
  teleportToHedgeMaze() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = hedgeMazeTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-hedge-maze' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'hedge-maze', ...p };
  }

  /**
   * 瞬移到沙漠恶地高山（设置面板「恶地」按钮，用户 2026-12-06：「放在迷宫按钮右侧」）。
   *
   * 落点唯一权威 = `desertMesaTeleportPoint(seed)`（占地**南缘**外 6 格，
   * 沿南缘向东西对称扫到第一个 DESERT ∧ 干燥点，y = 自然地表 + 1）—— 不得在此复算。
   * ☠️ 死钉「锚点中线」会让玩家掉海：实测 16 seed 里 9 个的正南缘外是水 / SWAMP。
   */
  teleportToDesertMesa() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = desertMesaTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-desert-mesa' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'desert-mesa', ...p };
  }

  /**
   * 瞬移到石砖角楼（2026-12-07；2026-12-16 只删了面板按钮，角楼生成与方法保留）。
   *
   * 落点唯一权威 = `cornerGuardTeleportPoint(seed)`（占地**南缘**外 2 格、
   * **在山顶平台上**，y = `mesaSurfaceY` + 1）—— 不得在此复算。
   *
   * ☠️ **落点必须在山顶而不是山脚**：山的 `riser=3` > `MAX_STEP=1.0`，
   * 实测可达顶面 0%（设计稿 §5.3）⇒ 落山脚的话玩家永远只能仰视塔。
   */
  teleportToCornerGuard() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = cornerGuardTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-corner-guard' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'corner-guard', ...p };
  }

  /**
   * 瞬移到末地城（设置面板「末城」按钮，用户 2026-12-16；替换面板上的「角楼」按钮）。
   *
   * 落点唯一权威 = `endCityTeleportPoint(seed)`（占地**南缘**外 6 格、
   * y = 自然地表 + 1）—— 不得在此复算。
   */
  teleportToEndCity() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = endCityTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-end-city' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'end-city', ...p };
  }

  /**
   * 瞬移到宫殿（设置面板「宫殿」按钮，用户 2026-12-16，方案 2）。
   *
   * 落点唯一权威 = `palaceTeleportPoint(seed)`（占地**南缘**外 6 格、
   * y = 自然地表 + 1）—— 不得在此复算。
   */
  teleportToPalace() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = palaceTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-palace' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'palace', ...p };
  }

  /**
   * 瞬移到修仙山庄（设置面板「山庄」按钮，用户 2026-12-21，1:1 原尺寸）。
   *
   * 落点唯一权威 = `xiuxianTeleportPoint(seed)`（占地南缘外 6 格、y = 自然地表 + 1）。
   */
  teleportToXiuxian() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = xiuxianTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-xiuxian' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'xiuxian', ...p };
  }

  /**
   * 瞬移到浅水高台（设置面板「湖」按钮，v2.19）。
   *
   * 落点 = 湖心**正西（City 那一侧）**的岸边缓坡上（下面说明为什么要在西侧扫一圈方位），
   * 与「高台地带」按钮同一手法：
   * x/z 由现成的纯函数算出，y 由 `shallowTarnSurfaceYAt(...) + 1` 给出（与地形生成同一份公式），
   * 传送当帧不等目标 column 加载（见 `_teleportTo`）。
   *
   * ## 为什么要扫方位而不是死钉「正西」
   *
   * v2.15 的干湿两态会让**整条沙滩带**在「自然地形本身就是水」那一侧沉成水下坡（两侧水面连通）
   * —— 死钉正西时玩家可能落在水下坡上，而用户 2026-10-30 选的是「干燥落地」。
   * 故从正西开始向两侧对称试 `SHALLOW_TARN_SHORE_PROBES` 个方位，取**第一个地表不低于
   * 海平面**的（地表 ≥ `SEA_Y` ⟺ 上方没有水方块，与 `fillColumn` 的水体判据同源）。
   * 全部方位都湿（湖整个泡在海里）时回落正西 —— 按钮永远有反应，不因观感判据失效。
   *
   * ⚠️ **不与 `computeShallowTarnAnchor` 的 seed 缓存脱钩**：每次点击算一次完全可接受，
   * 不要为落点建第二份副本（红线 1）；湖岸半径也只走 `shallowTarnLakeRadiusAt`。
   *
   * ⚠️ **reason 必须是独立的 `no-lake`**：与「附近没有高台地带」的 `not-found` 是两种处境
   * （这个是换个 seed 才有，那个是走远点再试），面板逐 reason 映射（v1.92 口径）。
   *
   * @returns {{ok: true, kind: 'lake', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToShallowTarn() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const a = computeShallowTarnAnchor(this.seed);
    if (!a) return { ok: false, reason: 'no-lake' };
    const phase = shallowTarnShapePhase(this.seed);
    const WEST = Math.PI;
    let chosen = null;
    for (let k = 0; k < SHALLOW_TARN_SHORE_PROBES; k++) {
      // 0, +1, −1, +2, −2 … 从正西向两侧对称展开（先近后远，落点尽量贴 City 那一侧）
      const ang = WEST + (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * SHALLOW_TARN_SHORE_STEP);
      const r = shallowTarnLakeRadiusAt(ang, phase) + SHALLOW_TARN_TELEPORT_OFFSET;
      const x = Math.round(a.wx + Math.cos(ang) * r);
      const z = Math.round(a.wz + Math.sin(ang) * r);
      const surfaceY = shallowTarnSurfaceYAt(x, z, this.seed, a);
      if (!chosen) chosen = { x, z, surfaceY };      // 兜底 = 正西（全湿时用它）
      if (surfaceY >= SEA_Y) { chosen = { x, z, surfaceY }; break; }
    }
    const { x, z } = chosen;
    const y = chosen.surfaceY + 1;                   // +1 = 地表方块之上那一格（脚底）
    if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: 'no-lake' };
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'lake', x, y, z };
  }

  /**
   * 读取已记录的标记（内存优先，回落 localStorage）。
   * @returns {{x: number, y: number, z: number} | null}
   */
  markedPosition() {
    if (this._markCache) return this._markCache;
    let mark = null;
    try {
      const raw = localStorage.getItem(MARK_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      // 只认三个有限数 —— 坏存档（手改/旧版本）不得把玩家传到 NaN
      if (parsed && [parsed.x, parsed.y, parsed.z].every((v) => Number.isFinite(v))) {
        mark = { x: parsed.x, y: parsed.y, z: parsed.z };
      }
    } catch { /* 解析失败按「无标记」处理 */ }
    this._markCache = mark;
    return mark;
  }

  /**
   * 城市布局（region [0,0]，全世界唯一的城市）。
   *
   * **返回 null 表示布局尚未就绪**（启动早期 / fixture 页直建 Game 时）。消费方须容错 ——
   * `biomeAt` 与迷你地图都走这里，**不得各自去解引用 `scheduler.structureIndex._layouts`**
   * （那是对私有字段的重复访问，两个消费方会各写一份 `get('0,0')` 与空值判定）。
   * @returns {Object|null}
   */
  cityLayout() {
    return this.scheduler?.structureIndex?._layouts?.get('0,0')?.city ?? null;
  }

  /**
   * 玩家位置的 biome 名（M3-4 坐标 HUD；CITY 布局边界优先）。
   *
   * ⚠️ **必须走 `nativeBiomeOf` 而不是裸 `getBiome`**：后者是既有 5 档的基底判定，
   * 拿不到 native_snowy / native_taiga / native_birch。旧写法会让 HUD 在针叶林里
   * 显示「biome PLAINS」—— 本轮实测碰到：探针说 native_taiga、HUD 说 PLAINS，
   * 两边不一致时先怀疑测量口径（而不是先信其中一个）。
   * 地形与植被早已走 nativeBiomeOf，只有 HUD 这一处漏接。
   */
  biomeAt(x, z) {
    const city = this.cityLayout();
    if (city && getCityInfo(Math.floor(x), Math.floor(z), city)) return 'CITY';
    // 山地飞地（2026-12-01）：圆内不生成任何既有 biome，报 DESERT/PLAINS 是错的
    //（实测截图：飞地圆心 HUD 显示 "biome DESERT"，而那里根本没有沙漠）。
    // 判据走 inEnclaveRadius（唯一权威），与 apply 的 kind:'enclave' 同源。
    const ez = computeEnclaveZone(this.seed);
    if (ez && inEnclaveRadius(Math.floor(x), Math.floor(z), ez)) return 'ENCLAVE';
    return nativeBiomeOf(Math.floor(x), Math.floor(z), this.seed);
  }

  /**
   * 切换视距（M3-4 设置面板）：持久化后带参重载。
   * BatchedMesh 的 maxInstances 在 RenderWorld 构造期固定，运行时无法扩容，
   * 且雾距/相机 far/加载半径全部依赖 viewDistance——重载是最简单且无副作用的路径。
   * @param {number} vd
   */
  applyViewDistance(vd) {
    const url = new URL(location.href);
    url.searchParams.set('vd', String(vd));
    location.assign(url.toString());
  }

  /**
   * 切换画质 blur 档（M3-4 设置面板，§4.4.1）：持久化后带参重载。
   * WebGPU 纹理的 mip level 数在创建期由 generateMipmaps 决定（vendor
   * three.webgpu.js needsMipmaps → options.levels），运行时翻 generateMipmaps
   * 不会重建 mip 链，故走重载（与视距同口径）。
   * @param {boolean} on
   */
  setBlurQuality(on) {
    const url = new URL(location.href);
    if (on) url.searchParams.set('blur', '1');
    else url.searchParams.delete('blur');
    location.assign(url.toString());
  }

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
   * ① `cancelPendingFlush()` 取消在途 5s 防抖写盘；
   * ② 清 `world.columns` 各 column 的**内存** edits；
   * ③ `clearAllEdits()` 清 IndexedDB store 与 `editsCache`（预热源不得残留）。
   *
   * ② 为什么必要（实测口径，勿照推理实现）：`beforeunload → flushNow(world)` 读的是内存
   * edits，不清即存在写回风险。但**风险窗口比直觉窄** —— 实测（对照脚本，只差「reload 前
   * 是否 await flushNow」一个变量）：给卸载事务一点时间（多一次 evaluate 往返）则确实写回
   * （savedColumns 0→1）；紧跟 `location.reload()` 立即卸载则事务来不及提交就被中止、
   * 读回 0。故「不清这步」在生产路径上**不一定**当场暴露，却会在任何来得及提交的时机
   * （标签页关闭较慢、5s 防抖 flush 未被取消、后续任何写盘机会）把旧改动写回刚清空的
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
    for (const [, col] of this.world.columns) col.edits.clear(); // 防卸载 flush 写回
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
   * ⚠️ **必须先 `flushNow(world)`** —— 内存 edits 才是真相（5s 防抖写盘到期前，刚放下的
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
   * 入口**：取消在途防抖 flush + 清内存 edits + 清两个 store）—— 不另写一份「清旧世界」的逻辑，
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

  /**
   * 内存预算快照（§4.10，M3-1 验收用）：
   * - voxelBytes：所有已加载 column 的 blocks/meta/light 字节和（289 列 ≈ 37MB 基线）；
   * - gpuVertexBytes：3 通道 BatchedMesh 已分配缓冲字节（maxVertexCount×24B 顶点
   *   + maxIndexCount×4B 索引；含扩容兜底后的实际分配，CPU 侧副本同额）；
   * - gpuActiveBytes：slot 预留（reservedV/reservedI）合计 = 实际被几何占用的部分；
   * - jsHeap*：performance.memory（仅 Chromium；其他环境为 null）。
   */
  memoryStats() {
    let voxelBytes = 0;
    for (const [, col] of this.world.columns) {
      voxelBytes += col.blocks.byteLength + col.meta.byteLength + col.light.byteLength;
    }
    let gpuVertexBytes = 0;
    for (const cap of Object.values(this.renderWorld._capacity)) {
      // flat 三属性顶点 = position(3×f32) + uv(2×f32) + packed(u32) = 24B；索引 u32 = 4B
      gpuVertexBytes += cap.maxVertexCount * 24 + cap.maxIndexCount * 4;
    }
    let gpuActiveBytes = 0;
    for (const slot of this.renderWorld.slotMap.values()) {
      gpuActiveBytes += slot.reservedV * 24 + slot.reservedI * 4;
    }
    const mem = performance.memory || null;
    return {
      columns: this.world.columns.size,
      sections: this.renderWorld.slotMap.size,
      voxelBytes,
      gpuVertexBytes,
      gpuActiveBytes,
      jsHeapUsedBytes: mem ? mem.usedJSHeapSize : null,
      jsHeapLimitBytes: mem ? mem.jsHeapSizeLimit : null,
    };
  }
  renderStats() {
    return { ...this.renderWorld.stats(), drawCalls: this._lastRenderInfo.drawCalls };
  }

  /**
   * 世界数据看板（HUD 2s 异步刷新）：体素/面剔除统计 + 通道级合批统计 + draw call。
   * 对应 mc-lite 面板的方块数/面数/剔除面数/合并 mesh 数/节省渲染量语义。
   * drawCalls/triangles 读 _lastRenderInfo（render 后快照），避免异步读撞上 autoReset 清零。
   */
  worldStats() {
    const voxel = this.scheduler.worldStats();
    const rw = this.renderWorld.stats();
    return {
      ...voxel,
      channels: rw.channels,
      sections: rw.sections,
      columns: this.world.columns.size,
      drawCalls: this._lastRenderInfo.drawCalls,
      triangles: this._lastRenderInfo.triangles,
    };
  }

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
  }

  /** 当前雨天光影档是否生效（测试 / HUD） */
  get stormLighting() { return this._stormActive === true; }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }
  /** 当前 hitstop / trauma（测试与 HUD） */
  get carbineFeel() {
    return { hitstop: this._hitstopT, trauma: this._trauma };
  }

  /** 选择武器（arm/pistol/mag7/minigun）。@returns {Promise<string>} 当前选中 id */
  selectWeapon(id) { return this.player.selectWeapon(id); }

  /** 开一枪（走与键鼠相同路径，仍遵守冷却）。@returns {object[]} 效果事件 */
  fireWeaponOnce() { return this.player.fireWeaponOnce(); }

  /** 设置普通枪是否破坏方块（默认 false；MAG7 不受限）。@returns {boolean} */
  setGunBlockDamage(enabled) { return this.player.setGunBlockDamage(enabled); }

  /** 只读武器调试状态（含曳光池/视图模型/音频请求计数）。 */
  weaponDebugState() { return this.player.weaponDebugState(); }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /**
   * 实体**身体中心**的世界坐标 —— 薄封装，half 的唯一权威在模块级 `entityBodyHalf`。
   *
   * @param {import('../entities/entity-manager.js').Entity} entity
   * @returns {number[]} `[x, y + half, z]`
   */
  entityBodyCenter(entity) {
    const [x, y, z] = entity.state.position;
    return [x, y + entityBodyHalf(entity), z];
  }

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
  }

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
  }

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
  }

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
  }

  // ---------------------------------------------------------------- 核弹（2026-12-22）

  /**
   * 点燃一格核弹 —— **唯一公开入口**（三条点燃路径都落到这里）。
   *
   * 路径：① 徒手单击（`Player._armDigBegin` / `_digInteract`）；② 枪击命中
   * （`WeaponController._fireHitscan`）；③ 被爆炸波及（`_applyExplosion` 的 5×5×5 扫描）。
   *
   * @param {number} x @param {number} y @param {number} z
   * @returns {boolean} 该格是 nuke 且不在引信中 ⇒ true；否则 false（**不重置**已有计时）
   */
  igniteNuke(x, y, z) {
    if (!this.nuke) return false;
    return this.nuke.ignite(x, y, z, performance.now());
  }

  /**
   * 每帧推进引信与分帧破坏（`this.nuke` 缺省 ⇒ 静默）。
   * @param {number} nowMs `performance.now()` 基准
   */
  _updateNuke(nowMs) {
    if (!this.nuke) return;
    this.nuke.update(nowMs);
    // 引信红闪同步（2026-12-22）—— **必须在 `update` 之后**：到期引爆会在
    // `update` 里把 fuse 删掉，先同步会让已爆的格多闪一帧（空中留红方块）。
    this._syncNukeFuseFlash(nowMs);
  }

  /**
   * 把引信表同步给红闪叠加层。
   *
   * ⚠️ **只喂「仍是 nuke」的引信**：引信期间该格可能被别的爆炸删掉（数据层
   * 到期不重验方块，与 TNT 同口径），但红闪不得在空气上留一个幽灵红壳。
   *
   * @param {number} nowMs
   */
  _syncNukeFuseFlash(nowMs) {
    if (!this.nukeFuseFlash) return;
    const fuses = this.nuke.fuseList();
    if (fuses.length === 0) {
      // 空引信表走快路径（绝大多数帧）—— sync([]) 会清掉残留槽
      if (this.nukeFuseFlash.activeCount() > 0) this.nukeFuseFlash.sync([], nowMs);
      return;
    }
    const nukeId = this.registry.idOf(NUKE_BLOCK_NAME);
    const live = [];
    for (const f of fuses) {
      if (this.world.getBlockId(f.x, f.y, f.z) === nukeId) live.push(f);
    }
    this.nukeFuseFlash.sync(live, nowMs);
  }

  /**
   * 引信滴答音（由疏变密，音量随进度从 min 升到 max）。
   * @param {number} x @param {number} y @param {number} z @param {number} progress 0..1
   */
  _onNukeTick(x, y, z, progress) {
    void x; void y; void z;   // 非空间音，坐标不入参（与 `_onFireworkLaunch` 同口径）
    const vol = NUKE_AUDIO.tickVolumeMin
      + (NUKE_AUDIO.tickVolumeMax - NUKE_AUDIO.tickVolumeMin) * progress;
    this.audioManager?.play(NUKE_AUDIO.tick, vol);
  }

  /**
   * 引爆结算 —— **装配层**（数据层交给 `this.nuke.detonateNow()`）。
   *
   * 职责单向：数据层做 self-removal / 收集破坏清单 / 登记 blast / 点燃 chained；
   * 本方法只做 ④ 特效与 ⑤ 伤害 / 矿车 / 震屏 / 音效。**两边都做就是两份权威。**
   *
   * 全部在引爆帧一次性结算，**无遮挡判定**（与 TNT 同口径）。
   *
   * @param {number} x @param {number} y @param {number} z @param {number} nowMs
   */
  _detonateNuke(x, y, z, nowMs) {
    const res = this.nuke.detonateNow(x, y, z, nowMs);
    const [bx, by, bz] = res.center;
    // 爆心取**块中心**（特效/伤害/震屏共用这一个点）
    const cx = bx + 0.5, cy = by + 0.5, cz = bz + 0.5;

    // ④ 特效（Task 5 的 NukeFxRenderer；缺省时静默）
    this.nukeFx?.detonate([cx, cy, cz], nowMs);

    // ⑤a 玩家伤害：身体中心取 `physics.aabb()` 的 (minY + maxY) / 2（不另写字面量高度）
    const box = this.player?.physics?.aabb?.();
    if (box) {
      const px = (box.minX + box.maxX) / 2;
      const py = (box.minY + box.maxY) / 2;
      const pz = (box.minZ + box.maxZ) / 2;
      const dmg = damageAt(Math.hypot(px - cx, py - cy, pz - cz));
      if (dmg > 0) this._damagePlayer(dmg, nowMs);
    }

    // ⑤b 实体伤害：☠️ **必须快照** —— `entities()` 返回活迭代器，而 `damageEntity` 致死
    //    会 despawn（改底层 Map）。实测：删「当前项」时活迭代器不漏，但删「尚未访问的项」
    //    时会漏（4 个实体只访问到 a,d）。既有四处（`_cinderBlast` / `_damageEntitiesInRadius`
    //    / `_updateCinders` / `_updateFireballs`）都是 `[...entities()]`。
    if (this.entities) {
      for (const entity of [...this.entities.entities()]) {
        if (!WEAPON_HITTABLE_TYPES.includes(entity.type)) continue;
        const [ex, ey, ez] = this.entityBodyCenter(entity);
        const dmg = damageAt(Math.hypot(ex - cx, ey - cy, ez - cz));
        if (dmg > 0) this.damageEntity(entity.id, dmg, nowMs);
      }
    }

    // ⑤c 矿车（不掉落）
    this.minecarts?.destroyInRadius([bx, by, bz], NUKE.radius);

    // ⑤d 震屏：trauma = clamp01(1 − d/shakeRadius)（**仓库没有导出的 `clamp01`**，内联）
    const cam = this.camera?.position?.toArray?.();
    if (cam) {
      const d = Math.hypot(cam[0] - cx, cam[1] - cy, cam[2] - cz);
      this.shake(Math.max(0, Math.min(1, 1 - d / NUKE.shakeRadius)));
    }

    // ⑤e 音效（用户 2026-12-23：「核弹爆炸的时候的音效，改用 nuke-exp.mp3」）
    // 唯一一声：`NUKE_AUDIO.explosion`（= `nuke-exp`，8.1s 自带低频长尾）。
    // 🕓 2026-12-22 首版是 `explosion` + `rain_thunder` 两层叠加（旧素材只 1.93s，
    //   靠远雷补底噪）；新素材自己就是 8.1s 的低频长尾 ⇒ 不再叠那层远雷。
    this.audioManager?.play(NUKE_AUDIO.explosion, NUKE_AUDIO.explosionVolume);
  }

  /**
   * 雨声循环接续（v2.51）。
   *
   * 用户 2026-11-04：「增加雨声（rain.mp3）… 其中雨声只有在下雨的时候才播放」。
   * 判据 = `weather.intensity`（**含过渡期**，`WeatherState.isRaining` 同一口径）→
   * 强度直接当音量：淡入淡出与天气状态机同步，无雨时 `intensity === 0` → `stopLoop`。
   * 音量上限 0.2 = mc-lite `Game.js:719` 的 `playSound('rain', 0.2, true)`
   * （常量在 `RAIN.SOUND_VOLUME`，单一权威）。
   *
   * 每帧调用：`playLoop` 同名已在播时只改音量（不重启），`stopLoop` 幂等 ——
   * 因此常态成本就是两次 Map 查询。
   */
  /**
   * 烟花方块：发射节拍 + 火箭升空 + 碰撞/到高爆炸 + **两个音效**。
   *
   * 用户 2026-12-06：「给烟花加上声音特效，发射的时候的声音：firework-fire.mp3，
   * 爆炸音效：firework-boom.mp3」。
   *
   * ⚠️ **为什么音效接线留在装配层而不是 `FireworkSystem`**：该类是主线程装配件但也
   *   拿不到 `AudioManager`（它构造时音频还没建完），而且音效是纯表现层关注点 ——
   *   与焰魔起手音 / 士兵开火音同一分工（`core/` 层接，子系统只发意图）。
   * ⚠️ **不得把发射音接在 `onTrail` 上**：尾迹要等火箭飞出 `trailSpacing` 格才第一次
   *   被调，声音会比本体晚几帧（且延迟随帧率变）。`onLaunch` 就是为这一帧存在的。
   * @param {number} nowMs `performance.now()` 基准 @param {number} dt 秒
   */
  _updateFireworks(nowMs, dt) {
    this.fireworks?.update(nowMs, dt);
  }

  /**
   * 开关引线通电网络（2026-12-16）：每帧结算 dirty + 消费上升沿 TNT。
   *
   * 顺序：先 `resolveDirty()`（写引线 off/on、烟花 turnOn/turnOff、把上升沿 TNT
   * 入队 `pendingTntDetonations`），再逐项调 `explodeTnt`（自带去重，与矿车
   * `pendingTntDetonations` 消费点同一段）。
   */
  _updatePower() {
    if (!this.power) return;
    this.power.resolveDirty();
    for (const [tx, ty, tz] of this.power.pendingTntDetonations) {
      this.explodeTnt(tx, ty, tz);
    }
    this.power.pendingTntDetonations.length = 0;
  }

  /**
   * 烟花**发射**瞬间的音效（用户 2026-12-06：「发射的时候的声音：firework-fire.mp3」）。
   *
   * ⚠️ **不是空间音**：`AudioManager` 没有 `PannerNode`，所有音效都是全向同响。
   *   烟花在远处炸时声音不会衰减 —— 这是与全仓其它音效一致的口径，不另开一条。
   * ⚠️ **音量走 `SOUND_VOLUMES`**（红线 1）：调音量只改那张表，不动本文件。
   * @param {number} x @param {number} y @param {number} z 发射格
   */
  _onFireworkLaunch(x, y, z) {
    void x; void y; void z;   // 非空间音，坐标不入参（留给将来做衰减时接）
    this.audioManager?.play(FIREWORK_LAUNCH_SOUND, SOUND_VOLUMES[FIREWORK_LAUNCH_SOUND]);
  }

  /**
   * 烟花**燃爆**的粒子 + 音效（用户 2026-12-06：「爆炸音效：firework-boom.mp3」）。
   *
   * ⚠️ **粒子与音效在这里同一个入口**：拆成两个回调的形态是「将来加一种花型忘了接音」，
   *   而燃放看起来完全正常。
   * @param {number} x @param {number} y @param {number} z 爆心
   * @param {string} type 花型 @param {readonly [number[], number[]]} pair 颜料对
   */
  _onFireworkBurst(x, y, z, type, pair) {
    this.fireworkRenderer?.burst(x, y, z, type, pair);
    this.audioManager?.play(FIREWORK_BURST_SOUND, SOUND_VOLUMES[FIREWORK_BURST_SOUND]);
  }

  _syncRainSound() {
    const am = this.audioManager;
    if (!am) return;
    const intensity = this.weather?.intensity ?? 0;
    if (intensity > 0) am.playLoop('rain', RAIN.SOUND_VOLUME * intensity);
    else am.stopLoop('rain');
  }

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
  }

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
  }

  /** 设置 TNT 是否破坏地形（默认 false）。@returns {boolean} */
  setTntBlockDamage(enabled) {
    this.canTntDestroyBlocks = !!enabled;
    return this.canTntDestroyBlocks;
  }

  /**
   * Pad 触屏操控层的显示/隐藏（2026-12-04）—— **唯一生效入口**。
   * 面板「Pad 操作」两按钮与启动应用都调它（与 setTntBlockDamage 同口径）。
   * @param {boolean} enabled @returns {boolean}
   */
  setPadControlsEnabled(enabled) {
    this.padControls?.setEnabled(enabled);
    return this.padControls?.enabled ?? false;
  }

  /** 只读连锁队列状态（测试钩子）。@returns {{pending: number, exploded: number, scheduled: number}} */
  tntChainDebugState() {
    return { pending: this._tntChain.length, exploded: this._tntExploded, scheduled: this._tntScheduled.size };
  }

  // ---- M6 调试键（X 键生成丧尸，对齐 mc-lite `Game.js:155-202`）----

  /**
   * 在玩家附近生成一只丧尸（X 键）。**调试入口，不是玩法** —— mc-lite 的 X 键同样是
   * `[Debug]` 用途（随机角度 + 随机距离 + console.log），M6 规格 §1 明确「无昼夜自然刷怪」，
   * 正式的生成入口是 M7 巢穴（经 `ZombieService.spawn()`）。
   *
   * **两处有意偏离 mc-lite**（都是 M6 验收时实测到的坑，详见验收报告 §4）：
   * ① 向下扫判据用 `isSolid`，不是 mc-lite 的「非空气」（`getBlock !== null && !== 'air'`）。
   *    理由：本判据必须与 `ZombieService.spawn` 的「脚下 solid」门控同源（红线 1）。
   *    ⚠️ v1.96 起 cloud 也是 `solid:true` → 云顶现在也满足本判据（扫描从玩家高度向下，
   *    实测出生点 City 中心雨幕半径内 0 个云列 → 地面附近的落点不受影响）。
   * ② 扫描深度 64 格，不是 mc-lite 的 10 格。理由：`findSpawnY`（`gen/terrain.js:98`）从世界顶
   *    向下扫第一个非空气方块，会把空中结构当出生点 → 随机 seed 下玩家可能在云面上（实测
   *    y≈56），与真实地面（y≈17~26）落差约 40 格，10 格扫不到。
   *
   * 另：mc-lite 只试一次落点，失败就静默无输出。这里最多试 8 次不同随机落点，并把结果
   * 返回给调用方（便于测试断言，不靠 console.log）。
   *
   * 随机数用 `Math.random()`（不是 seededRandom）：X 键是玩家手动触发的**调试动作**，
   * 时机本身不可复现，且丧尸是临时实体不入存档 —— 不属红线 2 的「seed 确定性世界生成」范畴
   * （对比 v1.37：`generateCodeHouse` 是生成期代码，必须用 seededRandom）。
   *
   * @returns {{spawned: string|null, position: number[]|null, attempts: number, count: number}}
   */
  /**
   * 受控创造模式选择入口（M7 规格 §2）：转发给 Player，供 Playwright 编程驱动。
   * 不改 Hotbar/背包/HUD —— 只置 Player 的标志位。
   * @param {string} id @returns {boolean}
   */
  selectPlaceable(id) {
    return this.player.selectPlaceable(id);
  }

  /**
   * 只读音频诊断状态（M7 规格 §2）：暴露 AudioManager 的播放请求计数。
   * Playwright 靠它断言「成功放置后尝试播放 put」—— AudioContext 在无头环境未必可播，
   * 故断言的是**请求计数**而非真实出声（M4 同一手法：play() 先递增计数）。
   * @returns {{playRequests: Record<string, number>}}
   */
  audioDebugState() {
    const counts = this.audioManager?.playRequests ?? new Map();
    const out = {};
    for (const [id, n] of counts) out[id] = n;
    return { playRequests: out };
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /** 每帧推进全部巢穴 controller（内部 8 秒节流）。 */
  _updateNestControllers(nowMs) {
    if (!this.nests) return;
    for (const controller of this.nests.controllers().values()) controller.update(nowMs);
  }

  /**
   * 巢穴失效：关键方块被破坏（徒手 / 武器 / TNT 批量编辑同语义）。
   * 删锚点 blockEntity + 移除全局索引 + 销毁 controller —— 三者一起，不留半失效状态。
   * @param {string} id
   */
  _invalidateNest(id) {
    this.nests.destroy(id);
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /** 炮塔失效：关键 obsidian 被破坏（徒手 / 武器 / TNT 批量编辑同语义）。 */
  _invalidateTurret(id) {
    this.turrets.destroy(id);
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /**
   * 是否在城堡回血范围内（只读查询，供面板/调试/spec 断言）。
   * **不推进回血** —— 推进唯一发生在 `_updateCastleHeal`。
   * @returns {boolean}
   */
  isInCastleHealZone() {
    const pos = this.player?.physics?.pos;
    if (!pos) return false;
    return isInCastleHealZone(pos.x, pos.z, { x: this.spawnX, z: this.spawnZ });
  }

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
  }

  /** 只读火球诊断状态。@returns {{count: number, spawnFailed: number}} */
  fireballsDebugState() {
    let count = 0;
    for (const entity of this.entities.entities()) if (entity.type === FIREBALL_TYPE) count++;
    return { count, spawnFailed: this._fireballSpawnFailed };
  }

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
  }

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
  }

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
  }

  /** 只读弹丸诊断状态。@returns {{count: number, slots: number}} */
  projectilesDebugState() {
    let count = 0;
    for (const entity of this.entities.entities()) if (entity.type === 'projectile') count++;
    return { count, slots: this.projectileRenderer.slotCount() };
  }

  /** 测试 API：放置炮塔（与背包分流同一 `place()` 入口，只是不带玩家 AABB 与朝向）。 */
  placeTurret(origin) {
    return this.turrets.place({ origin, playerAabb: null, rotation: 0 });
  }

  /** 只读炮塔诊断状态。@returns {{count: number, controllers: number}} */
  turretsDebugState() {
    return { count: this.turrets.count(), controllers: this.turrets.controllers().size };
  }

  /**
   * 测试 API（Task 3 的 UI 按钮也调这两个）：创建创造台。
   * 以玩家当前位置为选址基准（东侧优先 → 西侧 → Y−20 → Y−5）。
   * @returns {{ok:true, origin:[number,number,number]} | {ok:false, reason:string}}
   */
  createPlayground() {
    const p = this.player.physics.pos;
    return this.playground.create({ x: p.x, y: p.y, z: p.z });
  }

  /** 测试 API：关闭创造台。玩家须在平台区域外（否则拒绝，防止抽掉脚下地面）。 */
  closePlayground() {
    const p = this.player.physics.pos;
    return this.playground.close({ x: p.x, y: p.y, z: p.z });
  }

  /** 只读创造台诊断状态。@returns {{active: boolean, origin: [number,number,number]|null}} */
  playgroundDebugState() {
    return { active: this.playground.isActive(), origin: this.playground.origin() };
  }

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
  }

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
  }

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
  }

  /** 只读士兵诊断（测试/HUD）。 */
  soldiersDebugState() {
    return this.soldiers ? this.soldiers.debugState() : { alive: 0, dead: 0, bursting: 0, advancerId: null };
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
