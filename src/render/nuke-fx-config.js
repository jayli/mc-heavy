// src/render/nuke-fx-config.js — 核爆蘑菇云的观感常量（**three-free**）
//
// 设计稿：`docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md` §4
//
// 与 `firework-fx-config.js` / `cinder-fall-config.js` 同手法单独成模块：
//   ① Tier 1 单测能直接 import 它断言常量关系，**不必经过 three 的 GPU 初始化**；
//   ② 玩法量（破坏半径 / 破坏时长）从 `voxel/nuke.js` 派生 —— 两边各写一份会漂移出
//      「判定用的坑与画出来的环不在同一处」（红线 1）。
//
// ## 零新增贴图 / 零新增音频
//
// 四个 mesh 全部 TSL 程序化生成：闪光球 / 火球壳 / 地面冲击环 / 烟粒池（柱 + 帽）。
// 音效全部用库内现成素材（`voxel/nuke.js` 的 `NUKE_AUDIO`）。
//
// ## ⚠️ 三条载荷性数值（改它们必须重算停高）
//
//   · **cap 的 `drag = 0.9`、`rise = 0`** —— `rise > 0` 是 cinder 烟团的写法，本特效不取：
//     粒子靠初速 + 阻力衰减上升，**停高 = v / k**（cap 14~26 格/s ÷ 0.9 ⇒ 15.6~28.9 格）。
//     写成 `rise > 0` 会让粒子永远在爬，不存在停高 ⇒ 蘑菇帽没有「摊开」的那一瞬。
//   · **stem 发射率 45 粒/s**（0~1400ms 共约 63 粒）—— 柱体要连得上地面与帽顶。
//   · **cap 发射数 420**（0~350ms 一次性）—— 帽顶要够厚实。
//
// ## 冲击环的归一化不是 cinder 的 `makeShockPass` 常量
//
// cinder 的 `front 0.15→0.95` / `shockWidth 0.07` 是给 `scale=6` 的环用的。
// 本环 `scale = 30`（`PlaneGeometry(2,2)` ⇒ 局部 `vR ∈ [0, 1.414]`，世界半径 = `vR × 30`）：
//   · `start = 0.04` ⇒ 世界 1.2 格；`end = 0.933` ⇒ 世界 28 格；
//   · `band = 0.04` ⇒ 带宽 1.2 格。
// 直接照抄 cinder 的归一化常量会得到一个半径 4.5~28.5 格、带宽 2.1 格的环 —— 数值判据
// （`scale` / `visible` / age）全绿而观感全错。
import { NUKE } from '../voxel/nuke.js';

/**
 * 观感常量（冻结，渲染层不得改写）。
 */
export const NUKE_FX = Object.freeze({
  /**
   * transparent 队列里的绘制序号 —— 与其它特效同档 3
   * （体素水 0 < 海面 1 < 曳光 2 < 特效 3）。空闲 `visible=false` ⇒ 队列回基线。
   */
  renderOrder: 3,

  /**
   * 特效总时长（ms）。
   *
   * 推导：帽粒最晚 350ms 发射 + 最长寿命 8s = 8.35s ⇒ 留 50ms 余量。
   * 超过后 `update` 把全部 mesh 置 `visible=false`（draw call 回基线）。
   */
  totalMs: 8400,

  /** 破坏半径（**派生自 `voxel/nuke.js`**，不得另写字面量） */
  radius: NUKE.radius,
  /** 破坏前沿扩张总时长（派生）—— 环与破坏前沿同步外扩 */
  blastDurationMs: NUKE.blastDurationMs,

  // ---- 闪光球（白热）----
  flash: Object.freeze({
    /** 寿命（ms） */
    lifeMs: 380,
    /** 半径起止（格） */
    radiusStart: 2,
    radiusEnd: 10,
    /** 前 80ms 保持白热（不淡出） */
    hotHoldMs: 80,
  }),

  // ---- 火球壳（复用 cinder 爆壳结构：噪声位移 + 硬阈值电弧 + fresnel rim）----
  shell: Object.freeze({
    lifeMs: 1300,
    radiusStart: 2.5,
    radiusEnd: 8.5,
    /** 中心缓慢上浮（格） */
    riseBlocks: 4,
  }),

  // ---- 地面冲击环 ----
  shock: Object.freeze({
    lifeMs: 1000,
    /** `PlaneGeometry(2,2)` 的缩放 —— 世界半径 = 局部 `vR` × scale */
    scale: 30,
    /** 归一化 front 起止（世界 1.2 → 28 格） */
    frontStart: 0.04,
    frontEnd: 0.933,
    /** 归一化带宽（世界 1.2 格） */
    band: 0.04,
    /**
     * 抬离地面（格）。**不得为 0** —— 与地面共面时 `depthTest:true` 下被地面完全遮住
     * （z-fight 全输）：`visible` / age / scale 判据全绿而画面上什么都没有
     * （cinder 冲击环实测踩过，见 `cinder-fall-renderer.js` 的 `shockLift`）。
     */
    yLift: 0.03,
  }),

  // ---- 烟粒池（柱 + 帽共用一个环形缓冲）----
  smoke: Object.freeze({
    /**
     * 环形缓冲容量（粒子）。
     *
     * 推导：stem 45 粒/s × 1.4s = 63 粒 + cap 420 粒 = **483 粒** ⇒ 1600 留 3.3 倍余量。
     * 超过后覆盖最旧的 —— 那时它们多已接近熄灭，属可接受的观感降级。
     */
    capacity: 1600,
    /** 屏幕空间尺寸上限（占屏高比例）—— 玩家可能正站在爆心，粒子离相机极近 */
    maxScreen: 0.09,
    /** 烟团不透明度（NormalBlending） */
    opacity: 0.9,

    /** 颜色四停靠（按寿命进度 k 插值，全部在 shader 内） */
    colorStops: Object.freeze([
      Object.freeze({ k: 0, rgb: Object.freeze([1.0, 0.96, 0.84]) }),    // 白热
      Object.freeze({ k: 0.35, rgb: Object.freeze([1.0, 0.45, 0.18]) }), // 橙红
      Object.freeze({ k: 0.55, rgb: Object.freeze([0.28, 0.24, 0.21]) }),// 暗褐
      Object.freeze({ k: 1, rgb: Object.freeze([0.55, 0.53, 0.52]) }),   // 灰烟
    ]),
    /** alpha：0~0.02 快速淡入；0.6 之后淡出到 0 */
    fadeInEnd: 0.02,
    fadeOutStart: 0.6,

    /** 烟柱 stem：连接地面与帽顶 */
    stem: Object.freeze({
      /** 发射窗口（ms） */
      emitStartMs: 0,
      emitEndMs: 1400,
      /** 发射率（粒/秒）—— 0~1400ms 共约 63 粒 */
      ratePerSec: 45,
      /** 柱底发射半径（格） */
      radius: 2.2,
      /** 向上初速（格/s） */
      speedMin: 8,
      speedMax: 14,
      /** 线性阻力 k —— 停高 = v / k = 8.9~15.6 格 */
      drag: 0.9,
      /** ⚠️ 必须为 0（见文件头「三条载荷性数值」） */
      rise: 0,
      lifeMinSec: 4.5,
      lifeMaxSec: 6.5,
      sizeMin: 1.6,
      sizeMax: 2.6,
      /** stem 不做径向扩张 */
      spread: 0,
    }),

    /** 蘑菇帽 cap：边升边向外翻卷、摊成帽 */
    cap: Object.freeze({
      /** 发射窗口（ms）—— 一次性 420 粒 */
      emitStartMs: 0,
      emitEndMs: 350,
      count: 420,
      /** 向上初速（格/s）—— 停高 = v / k = 15.6~28.9 格 */
      speedMin: 14,
      speedMax: 26,
      /** 线性阻力 k */
      drag: 0.9,
      /** ⚠️ 必须为 0（见文件头） */
      rise: 0,
      /** 径向扩张终值（格）—— `spread × smoothstep(0.15, 0.6, k)` */
      spreadMin: 7,
      spreadMax: 14,
      /** 径向扩张的 smoothstep 区间 */
      spreadKStart: 0.15,
      spreadKEnd: 0.6,
      lifeMinSec: 5.5,
      lifeMaxSec: 8,
      sizeMin: 2.2,
      sizeMax: 3.6,
    }),
  }),
});

/**
 * 一次核爆的**粒子总数上界**（容量关系式单测用）。
 * @returns {number}
 */
export function nukeSmokeParticleCount() {
  const s = NUKE_FX.smoke;
  const stem = Math.ceil(s.stem.ratePerSec * (s.stem.emitEndMs - s.stem.emitStartMs) / 1000);
  return stem + s.cap.count;
}

/**
 * 烟粒池的逐实例属性名与尺寸（几何与材质共用这一份字面量）。
 *
 * ⚠️ **属性数必须 ≤7（+position = 8）** —— WebGPU 的 `maxVertexBuffers` 是 8
 * （本仓 v3.26 实测：12 个属性 ⇒ 管线创建失败、**整池零像素**，而所有数值判据全绿）。
 * 本池 5 个 + position = 6。
 */
export const NUKE_SMOKE_ATTR = Object.freeze({
  origin: 'aNukeOrigin',   // vec3 出生点
  vel: 'aNukeVel',         // vec3 初速
  time: 'aNukeTime',       // vec2 (出生时刻秒, 寿命秒)
  size: 'aNukeSize',       // vec2 (粒径格, 径向扩张终值格)
  misc: 'aNukeMisc',       // vec4 (阻力 k, 线性爬升 rise, 径向标志, 随机种子)
});

export const NUKE_SMOKE_ATTR_SIZE = Object.freeze({
  [NUKE_SMOKE_ATTR.origin]: 3,
  [NUKE_SMOKE_ATTR.vel]: 3,
  [NUKE_SMOKE_ATTR.time]: 2,
  [NUKE_SMOKE_ATTR.size]: 2,
  [NUKE_SMOKE_ATTR.misc]: 4,
});
