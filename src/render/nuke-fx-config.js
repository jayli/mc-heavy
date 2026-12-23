// src/render/nuke-fx-config.js — 核爆蘑菇云的观感常量（**three-free**）
//
// 移植来源：用户手写实现 `~/jaylli/hanhan/nuke.html`（2026-12-22 用户「我重新写了一个
// 更好的爆炸蘑菇云的特效，请你直接参照接入进来。你只需调整好大小尺寸即可」）。
// 上一版设计稿：`docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md` §4
//
// ## 与上一版的**架构差异**（不是调参，是换了求值方式）
//
// 上一版：CPU 每帧往环形缓冲写粒子的 origin/vel/time/size/misc，shader 按
//   `age = uTime − spawnSec` 积分位置 ⇒ 每帧上传属性、且「新爆归零时间轴」会让旧粒
//   复活（用户 2026-12-22 实玩报障的「旧核弹重复爆炸」）。
//
// 本版：**位置全部在 shader 里由时间解析算出**（`capCompute` / `stemCompute` /
//   `skirtCompute` / `ringCompute` / `sparkMaterial`），逐实例属性只有两组**静态随机种子**
//   `aSeed` / `aSeed2`（各 vec4），构造期写一次、之后**永不再上传**。
//   ⇒ ① 每帧零属性上传；② 旧云重播在结构上不可能发生（没有「旧粒子」这个概念，
//      整层由 `uTime` 单一变量决定形态）；③ 无环形缓冲、无游标、无发射率累加器。
//
// ## ☠️ 三条载荷性标定（改它们必须重算，见下）
//
//   · **`scale`（世界缩放 S）** —— demo 的单位不是格。S 由「帽终态半径 = 破坏半径」定，
//     派生自 `NUKE.radius`，**不得写字面量**（红线 1：判定用的坑与画出来的云同一处）。
//   · **`timeScale`（时间压缩 k）** —— demo 演化要 36 秒（它带慢放旋钮），本仓总时长
//     10 秒 ⇒ k = 36 / 10 = 3.6。**只压时间不改形态**：所有解析式的自变量是
//     `simT = 真实秒 × k`，形态曲线逐字保留 ⇒ 观感是「同样的云，演得慢一些」。
//   · **`shockSpeed`** —— demo 是 16 单位/s，36s 跑到 576 单位（远超它的画面）。
//     本仓乘 S 后会跑到 1355 格，比破坏半径 24 格大 56 倍 ⇒ 必须**独立标定**成
//     「破坏窗口结束时前沿刚好扫过破坏半径」，不能跟着 S 一起放大。
//
// ## 零新增美术资源
//
// 唯一的贴图是**运行期程序化生成**的 128² 可平铺 fbm 噪声（`makePuffTexture`，
// 在 material 模块里建 `DataTexture`）—— 不落盘、不进 atlas、不是新美术素材。
// 音效全部用库内现成素材（`voxel/nuke.js` 的 `NUKE_AUDIO`）。
//
// ## 不移植的部分（用户 demo 里的演示脚手架）
//
// 天空球 / 地面平面 / 相机环绕 / 慢放 UI / `RenderPipeline` + bloom + 半分辨率云 pass。
// 理由：本仓有自己的天空盒与体素地形；帧循环是单 `renderer.render()`，75 个 spec 读
// `renderer.info`，且准心配色 / 屏外敌人箭头 / 伤害数字全部依赖「主 render 之后」的时机
// （`ashlar-tonemap.js` 文件头已记这条实测结论）。⇒ 只移植**云层与壳**，不移植后处理。
import { NUKE } from '../voxel/nuke.js';

/** demo 的演化总时长（秒）—— `timeScale` 的分子，改它等于改压缩比。 */
const UPSTREAM_T_END = 36;

/**
 * demo 的帽半径解析式（JS 版，**与 TSL 版同式**）。
 *
 * ⚠️ 两份实现必须同式：JS 版供 Tier 1 单测标定 S 与 Tier 4 fixture 算取样点，
 * TSL 版在 shader 里求值。不同式会让「判据算出的帽高」与「画面上的帽高」错位
 * ⇒ 像素采样落在空气里，判据恒假（`ocean.js` 的 `getTerrainHeight` 同构教训）。
 * @param {number} t 模拟秒（已乘 timeScale）
 * @returns {number} 帽半径（demo 单位）
 */
export function upstreamCapRadius(t) {
  return 6.6 * (1 - Math.exp(-t / 0.7)) + 3.9 * (1 - Math.exp(-t / 14));
}

/**
 * demo 的帽中心高度解析式（JS 版，与 TSL 版同式）。
 * @param {number} t 模拟秒
 * @returns {number} 帽中心 Y（demo 单位）
 */
export function upstreamCapCenterY(t) {
  const rise = 17 * (1 - Math.exp(-Math.pow(t / 8, 1.45)));
  return 0.85 * upstreamCapRadius(t) + rise;
}

/**
 * 特效总时长（ms）—— 2026-12-23 用户：「核弹的爆炸特效现在应该是8秒，我想延长到10秒」
 * （8.4s → 10s）。它是 `timeScale` 的分母：改它就整体放慢云演化，形态不变（只压时间）。
 */
const TOTAL_MS = 10000;

/**
 * 世界缩放 S：让**帽终态半径 = 破坏半径**（24 格）。
 *
 * 推导：`upstreamCapRadius(36) ≈ 10.20` demo 单位 ⇒ S = 24 / 10.20 ≈ 2.3525。
 * 于是云顶终态高 ≈ 84.4 格（世界 y 上限 192、地面约 64 ⇒ 留足余量）。
 */
const SCALE = NUKE.radius / upstreamCapRadius(UPSTREAM_T_END);

/**
 * 观感常量（冻结，渲染层不得改写）。
 */
export const NUKE_FX = Object.freeze({
  /**
   * transparent 队列里的绘制序号 —— 与其它特效同档 3
   * （体素水 0 < 海面 1 < 曳光 2 < 特效 3）。空闲 `visible=false` ⇒ 队列回基线。
   *
   * ⚠️ 五个粒子层 + 壳 + 凝结环**各自有相对次序**（见 `layerOrder`）：它们之间靠
   * `renderOrder` 分层叠加（尘裙在最底、火花在最上），全部落在 3 这一档内是不行的
   * —— three 的透明排序按 renderOrder 优先，同档内按距离，会让层间穿插。
   * ⇒ 本仓取 `renderOrder = 3 + layerOrder/100`，既保持「> 曳光 2」又保住层间次序。
   */
  renderOrder: 3,

  /** 特效总时长（ms）。超过后 `update` 把全部 mesh 置 `visible=false`。 */
  totalMs: TOTAL_MS,

  /** 破坏半径（**派生自 `voxel/nuke.js`**，不得另写字面量） */
  radius: NUKE.radius,
  /** 破坏前沿扩张总时长（派生） */
  blastDurationMs: NUKE.blastDurationMs,

  /** 世界缩放 S（派生，见上）*/
  scale: SCALE,
  /** 时间压缩 k = demo 36s / 本仓 10s */
  timeScale: UPSTREAM_T_END / (TOTAL_MS / 1000),
  /** demo 演化总时长（秒，标定用） */
  upstreamEndSec: UPSTREAM_T_END,

  /**
   * 冲击波速度（**格/真实秒**，独立标定 —— 不跟 S 放大）。
   *
   * 标定口径：破坏窗口（`blastDurationMs` = 1.6s）结束时，前沿刚好扫到破坏半径 24 格
   * ⇒ v = 24 / 1.6 = 15 格/s。demo 的 16 单位/s 乘 S 会变成 37.6 格/s（1.6s 就跑到
   * 60 格，是坑的 2.5 倍）⇒ 环与坑错位。
   */
  shockSpeed: NUKE.radius / (NUKE.blastDurationMs / 1000),

  /**
   * 五个粒子层（顺序 = 叠加次序，从底到顶）。
   *
   * 粒子数取用户 demo 的 **1/4**（2026-12-22 用户裁定：29000 → 7250）：
   * demo 是为「空场景只看云」调的，本仓还要同时渲染体素地形 / 实体 / 水面。
   * 新架构每帧零属性上传（位置全在 shader 算），成本远低于按粒上传的写法。
   *
   * `seed` 逐字保留 demo 的取值 —— 它决定团块的花纹分布，换了就不是同一朵云。
   * `lightScale`  likewise：帽在云内部自遮蔽最强（0.25），尘裙贴地受光最强（0.9）。
   */
  layers: Object.freeze([
    Object.freeze({ name: 'skirt', count: 1750, seed: 37, lightScale: 0.9, layerOrder: 1 }),
    Object.freeze({ name: 'ring', count: 750, seed: 51, lightScale: 0.8, layerOrder: 2 }),
    Object.freeze({ name: 'stem', count: 1250, seed: 23, lightScale: 0.3, layerOrder: 3 }),
    Object.freeze({ name: 'cap', count: 3000, seed: 11, lightScale: 0.25, layerOrder: 4 }),
    Object.freeze({ name: 'spark', count: 500, seed: 77, lightScale: 0, layerOrder: 5 }),
  ]),

  /** 冲击波球壳（只有边缘可见的一层薄雾，半球） */
  shell: Object.freeze({ layerOrder: 6 }),
  /** 凝结环（威尔逊云）：云帽外缘一圈水汽，demo 在 sim 4~12.5s 可见 */
  wilson: Object.freeze({ layerOrder: 7 }),

  /**
   * 烟团环境光（demo 逐字）—— 夜空的环境色，火光之外的底光。
   * ⚠️ 不得置 0：纯黑环境下烟的背光面会完全消失，云变成一堆发光斑点。
   */
  ambient: Object.freeze([0.26, 0.28, 0.37]),

  /**
   * 逐实例属性名（**只有两组静态随机种子**）。
   *
   * ☠️ 属性数必须 ≤7（+position/uv = 3 个基础属性）—— WebGPU `maxVertexBuffers` 是 8
   * （本仓 v3.26 实测：12 个属性 ⇒ 管线创建失败、**整池零像素**，而数值判据全绿）。
   * 本层 2 个种子 + position + uv = 4。
   */
  seedAttr: Object.freeze({ a: 'aSeed', b: 'aSeed2' }),

  /** 噪声贴图尺寸（运行期程序化生成，不落盘） */
  puffTextureSize: 128,
});

/**
 * 一次核爆的粒子总数（容量关系式单测用）。
 * @returns {number}
 */
export function nukeParticleCount() {
  return NUKE_FX.layers.reduce((sum, l) => sum + l.count, 0);
}

/**
 * 按层名取配置（找不到返回 null —— 调用方须自己判空，不静默回落）。
 * @param {string} name
 * @returns {object|null}
 */
export function nukeLayer(name) {
  return NUKE_FX.layers.find((l) => l.name === name) ?? null;
}

/**
 * 帽半径（**格**，真实秒）—— Tier 4 fixture 算取样点用这一份，别自己乘系数。
 * @param {number} realSec 距引爆的真实秒数
 * @returns {number}
 */
export function nukeCapRadius(realSec) {
  return NUKE_FX.scale * upstreamCapRadius(realSec * NUKE_FX.timeScale);
}

/**
 * 帽中心高度（**格**，真实秒）。
 * @param {number} realSec
 * @returns {number}
 */
export function nukeCapCenterY(realSec) {
  return NUKE_FX.scale * upstreamCapCenterY(realSec * NUKE_FX.timeScale);
}

/**
 * 冲击波前沿半径（**格**，真实秒）。
 * @param {number} realSec
 * @returns {number}
 */
export function nukeShockRadius(realSec) {
  return NUKE_FX.shockSpeed * realSec;
}