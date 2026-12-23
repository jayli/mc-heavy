// src/render/frost-dart-config.js — 战锤飞冰的观感常量（**three-free**）
//
// 与 `storm-lance-config.js` / `cinder-fall-config.js` 同手法单独成模块：
//   ① Node 单测能直接 import 它断言常量关系，**不必经过 three 的 GPU 初始化**；
//   ② 玩法量（射程 / 速度 / 伤害 / 冷却 / 爆裂时长）从 `weapon-catalog.js` 派生，
//      观感量在这里 —— 两边各写一份会漂移出「判定用的飞冰与画出来的飞冰不在同一处」（红线 1）。
//
// ## 数值来源：00GameDevs «霜晶飛矢 / Frostcrystal Dart»（MIT）
//
// 上游是 Three.js r187 + 原生 GLSL `ShaderMaterial`（18 层 / 四条幕 / 4.8s）。
// ⚠️ 本仓 WebGPU 唯一后端（NodeMaterial 不注册 ShaderMaterial，v3.20 实测）⇒ 按上游的
// 几何与配色在 TSL 里重写。2026-12-23 首轮按用户裁定去掉起手法阵圈与飞行期地面霜痕；
// 二轮用户实玩后「击中目标的特效有点单调，粒子特效少了一些…碎冰片的散落效果，还有地面有图案」
// ⇒ 补上上游的**实例化碎冰棱**（拖尾冰屑 48 + 命中飞溅 64，合一 draw call）、
// **星芒微光尘埃**（210，三相位）与**命中地面霜封星盘**（12 边形星盘 + 裂纹 + 冲击波）。
import { WEAPONS } from '../player/weapons/weapon-catalog.js';

const FD = WEAPONS.mace.frostDart;

export const FROST_DART_FX = Object.freeze({
  // ---- 玩法派生（唯一权威在 weapon-catalog）----
  range: FD.range,
  speed: FD.speed,
  burstLifeSeconds: FD.burstLifeSeconds,

  // ---- 绘制顺序与容量 ----
  /**
   * transparent 队列里的绘制序号。**与闪电/岩石同档 3**（体素水 0 < 海面 1 < 曳光 2 < 特效 3）。
   * 空闲 `visible=false` ⇒ 队列回到基线，水面顺序不变式不受影响。
   */
  renderOrder: 3,

  // ---- 冰晶本体（上游 Act 2 的 Hero Lance + Companion Cluster + Fletching Wings）----
  /** 冰晶本体缩放（上游模型长度约 ±2，缩到约 1.7 格长） */
  dartScale: 0.42,
  /** 飞行中绕自身长轴（+X）滚转速度（弧度/秒）—— 上游同量级 */
  dartRollSpeed: 5.2,

  // ---- 双螺旋霜带拖尾（上游 helicalFrostRibbons）----
  /** 拖尾最大长度（格）—— 满射程 24 格时覆盖身后约 7 格 */
  trailLength: 7.0,
  /** 螺旋半径（格） */
  trailRadius: 0.5,
  /** 螺旋每格扭转率（弧度/格） */
  trailTwist: 1.55,
  /** 环境螺旋（第 4/5 组较细）半径 */
  trailRadiusCore: 0.28,
  trailTwistCore: 2.45,
  /** 条带半宽（格） */
  trailWidth: 0.23,
  trailWidthCore: 0.14,
  /** 条带沿程采样节点数 */
  trailSegs: 48,

  // ---- 命中冰爆（上游 Act 3 的 18-spire bloom + starburst core）----
  /** 冰晶尖刺冠尖刺数（上游 18） */
  spireCount: 18,
  /** 尖刺冠整体缩放（格） */
  spireScale: 1.0,
  /** 尖刺生成时长（秒）—— 上游 erupt 0.14s */
  spireGrowSeconds: 0.14,
  /** 星芒核心相对尖刺冠的尺度倍率 */
  flashScale: 2.6,
  /** 星芒核心寿命（秒） */
  flashLifeSeconds: 0.42,

  // ---- 命中碎冰粒子（上游 batchedIceShards：拖尾冰屑 + 命中飞溅合一 draw call）----
  /** 飞行中拖尾冰屑数（上游 quality high chipCount 48） */
  chipCount: 48,
  /** 命中飞溅冰片数（上游 quality high shrapnelCount 64） */
  shrapnelCount: 64,
  /** 实例随机种子（与上游同量级，固定 = 确定性几何） */
  shardSeed: 27561,
  /** 拖尾冰屑寿命 = min + seed.z × span（秒）—— 必须 < burstLife 以免被硬切 */
  chipLifeMin: 0.50,
  chipLifeSpan: 0.45,
  /** 命中飞溅延迟 = base + seed.w × span（秒） */
  shrapnelDelayBase: 0.018,
  shrapnelDelaySpan: 0.040,
  /** 命中飞溅寿命 = min + seed.z × span（秒）—— 必须 < burstLife */
  shrapnelLifeMin: 0.75,
  shrapnelLifeSpan: 0.50,
  /** 命中飞溅初速（格/秒）与阻力 / 重力（上游同值） */
  shrapnelSpeedBase: 4.8,
  shrapnelSpeedSpan: 5.8,
  shrapnelDrag: 1.15,
  shardGravity: 4.9,
  /**
   * 碎冰屏幕尺寸硬钳：世界尺寸 ≤ 相机距离 × 此值。
   * ⚠️ **第一人称必须钳**：命中点可能只有 1~2 格远，不钳时 0.4 格的冰片会在镜头前
   * 糊成几十像素的大块（cinder 粒子「爆米花」实测同源）。
   */
  shardMaxScreen: 0.06,

  // ---- 星芒微光尘埃（上游 snowflakeGlitterDust）----
  /** 尘埃实例数（上游 quality high dustCount 210） */
  dustCount: 210,
  dustSeed: 27561,
  /** 尘埃屏幕尺寸上限（占屏高比例，同 cinder sparkMaxScreen 手法） */
  dustMaxScreen: 0.012,
  /** 飞行期尘埃占全部实例的比例（其余为冰爆期） */
  dustTrailShare: 0.45,
  dustTrailLifeMin: 0.55,
  dustTrailLifeSpan: 0.40,
  dustImpactDelaySpan: 0.30,
  dustImpactLifeMin: 0.65,
  dustImpactLifeSpan: 0.40,

  // ---- 命中地面霜封星盘（上游 impactGroundFrostSeal，PART 1）----
  /** 星盘半径 halfExtent（格）—— 有效显色半径约 0.9× */
  groundSealRadius: 5.5,
  /** 抬离地面高度（格）—— 与 shockLift 同手法，不抬会被地面深度遮死 */
  groundSealLift: 0.03,
  /** 星盘边数（上游 12 边形） */
  groundSealSides: 12,

  // ---- 总增益与不透明度 ----
  /** 由 Tier 4 像素实测标定（ACES 下初值 1.0） */
  gain: 1.0,
  glow: 1.25,
  opacity: 1.0,

  // ---- 配色（逐项取自上游 FROSTCRYSTAL_DART_DEFAULTS）----
  colorCore: '#f2fdff',
  colorPrimary: '#4ee8ff',
  colorMid: '#1070e8',
  colorDeep: '#061b4d',
  colorAccent: '#8b5cf6',
});

/**
 * 飞冰命中碎冰的基色（0..1 三分量，喂给 `blockHitFx.spawnDeathBurst`）。
 * 取淡青白（与冰晶本体同色系）。
 */
export const FROST_DART_DEBRIS_COLOR = Object.freeze([0.62, 0.92, 1.0]);
