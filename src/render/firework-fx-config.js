// src/render/firework-fx-config.js — 烟花特效的观感常量与出生数据（**three-free**）
//
// 上游：`/Users/bachi/jaylli/hanhan/fireworks.html`（用户指定的烟花特效例子）。
//
// ## 移植口径（用户 2026-12-06 裁定：「保形态配色，着色简化」）
//
// 例子的**形态与配色**逐项保留：
//   · 7 种花型（peony / chrysanthemum / willow / ring / palm / double / crackle）及其权重；
//   · 14 组颜料对（`PAIRS`）与 11 种颜料（`PIG`）；
//   · 运动 = **线性阻力 + 重力的解析解**（`pos = p0 + (v0−gk)(1−e^(−kt))/k + gk·t`）；
//   · 拖尾 = 同一条轨迹上按时间差排布的采样点（`streak`）。
//
// 例子的**水彩后处理链不移植**：它靠 5 个渲染目标（dens/blur×2/glow×2）+ 一次全屏合成
// 把粒子晕染成水彩。mc-heavy 是 WebGPU + TSL，例子的 `THREE.Points` / `gl_PointSize` /
// GLSL `RawShaderMaterial` 都不存在；且新增一条全屏后处理链会与既有 tonemap / fog 叠加。
// ⇒ 粒子改为 **additive 光点**（本仓已验证的 TSL 粒子池手法）。
//
// ## 单位换算（⚠️ 例子是「米」，本仓 1 格 = 1 米）
//
// 例子的世界尺度是「相机在 y=8 看向 y=24，花团直径几十米」，**远大于** mc-heavy 的
// 一格。本仓把花团半径按 `worldScale` 整体缩到「十几格」量级 —— 玩家站在烟花方块
// 旁边能看全一朵花，而不是一朵花占满半个天空。
// ☠️ **不要逐项照抄例子的速度/尺寸**：例子的 `s = 40`（米/秒）在 mc-heavy 里会让
//   粒子一帧飞出十几格，读作「闪一下就没」。缩放系数是这里唯一的口径。

/**
 * 观感常量（冻结，渲染层不得改写）。
 */
export const FIREWORK_FX = Object.freeze({
  /** transparent 队列里的绘制序号 —— 与其它特效同档 3（体素水 0 < 海面 1 < 曳光 2 < 特效 3）。 */
  renderOrder: 3,

  /**
   * 环形缓冲容量（**粒子**，不是花）。
   *
   * 推导（实测，不是估）：一条拖尾 = `maxStreakSamples` 颗同轨迹采样点。
   * `maxStreakSamples = 16` 时最坏是 `double`（280 主粒子）≈ **4520 颗/发**；
   * 另加升空尾迹最多 320 粒（`FIREWORK.trailSpacing = 0.1` 格 × 32 格高度）。
   * 发射间隔 2.5s、最长寿命 4.3s ⇒ **每个方块同时约 2 朵在飞**；
   * 取 16384 ⇒ 可容纳约 **3 朵并发**（含尾迹）。
   * ⚠️ 超过后环形缓冲覆盖最旧的 —— 那些粒子此时多已接近熄灭，属可接受的观感降级。
   * ⚠️ 改花型颗数 / `maxStreakSamples` / 间隔时须重算（关系式由 `test-firework-fx.js` 钉住）。
   * 上传成本：16384 × 20 float × 4 B = **1.31 MiB/帧**（`DynamicDrawUsage` 全缓冲上传）。
   */
  capacity: 16384,

  /**
   * 世界尺度缩放（例子的米 → 本仓的格）。
   * 例子的花团初速 40 米/秒 ⇒ 本仓 40 × 0.3 = 12 格/秒，花团直径约 14 格。
   */
  worldScale: 0.3,

  /** 屏幕空间尺寸上限（占屏高比例）—— 玩家可能正站在烟花方块上，粒子离相机极近。 */
  maxScreen: 0.05,

  /** 亮度总增益（additive；暖色不可照抄冷色增益 —— 本仓 v3.21 实测教训）。 */
  gain: 1.0,

  /** 粒子空闲多久后隐藏 mesh（秒）—— 取最长寿命的 1.6 倍，让在飞的自然衰亡。 */
  idleSeconds: 5.6,

  /**
   * 拖尾每条采样点数（例子 `streak` 的 `dur/dt` 上限约 60）。
   *
   * ☠️ **这一项直接决定笔触粗细**（用户 2026-12-06：「尾巴短一些也没事，主要是要连续」）：
   * 着色器把笔触抬到 `间距 × 2.6` 宽以保证连续，而 `间距 = |v| × dur/(n−1)`。
   * 实测 n=8 时 chrysanthemum/willow 的笔触被抬到 **20 倍**（3.6~3.8 格粗）⇒ 糊成粗棍。
   * 取 **16** ⇒ 间距减半、笔触减半（仍重叠 2.6 倍 ⇒ 连续）。
   *
   * ⚠️ **容量是 n 的乘法项**：n=8 → 16 时单发粒子数翻倍（见 `capacity` 的推导）。
   */
  maxStreakSamples: 16,

  /**
   * 拖尾时长倍率（<1 = 尾巴更短）。
   *
   * 用户裁定「尾巴短一些也没事，主要是要连续」⇒ 把 7 种花型的 `dur` 统一 ×0.5：
   * 间距再减半 ⇒ 笔触再细一半 ⇒ 尾迹更短更细，但**连续性不变**（重叠仍是 2.6 倍）。
   * ⚠️ 只缩放时长，**不改花团半径**（半径由初速/阻力决定，与拖尾无关）。
   *
   * ⚠️ **本项只管「爆炸花型的拖尾」（花瓣拖在身后的那一截）**，
   * 不管**升空尾迹** —— 后者的长度是 `FIREWORK.trailLifeMin/Max × ascentSpeed`
   * （用户 2026-12-06 另行裁定「缩短为原来的三分之一、且随机」，权威在
   * `voxel/firework-state.js`）。两者是不同东西，不得用一个常量同时管两边。
   */
  streakDurScale: 0.5,
});

/** 颜料（例子 `PIG`，逐值照搬）。 */
export const FIREWORK_PIG = Object.freeze({
  WHITE: Object.freeze([1.0, 0.97, 0.92]),
  vermilion: Object.freeze([1.00, 0.30, 0.16]),
  rose: Object.freeze([1.00, 0.32, 0.55]),
  magenta: Object.freeze([0.95, 0.25, 0.85]),
  orange: Object.freeze([1.00, 0.55, 0.14]),
  gamboge: Object.freeze([1.00, 0.78, 0.22]),
  lemon: Object.freeze([0.98, 0.95, 0.45]),
  gold: Object.freeze([1.00, 0.86, 0.55]),
  viridian: Object.freeze([0.18, 0.92, 0.62]),
  cerulean: Object.freeze([0.25, 0.78, 1.00]),
  ultramarine: Object.freeze([0.36, 0.50, 1.00]),
  violet: Object.freeze([0.68, 0.45, 1.00]),
});

/** 颜料对（例子 `PAIRS`，14 组逐项照搬）。 */
export const FIREWORK_PAIRS = Object.freeze([
  Object.freeze([FIREWORK_PIG.vermilion, FIREWORK_PIG.gamboge]),
  Object.freeze([FIREWORK_PIG.rose, FIREWORK_PIG.gold]),
  Object.freeze([FIREWORK_PIG.cerulean, FIREWORK_PIG.WHITE]),
  Object.freeze([FIREWORK_PIG.violet, FIREWORK_PIG.rose]),
  Object.freeze([FIREWORK_PIG.viridian, FIREWORK_PIG.lemon]),
  Object.freeze([FIREWORK_PIG.gamboge, FIREWORK_PIG.orange]),
  Object.freeze([FIREWORK_PIG.magenta, FIREWORK_PIG.cerulean]),
  Object.freeze([FIREWORK_PIG.ultramarine, FIREWORK_PIG.violet]),
  Object.freeze([FIREWORK_PIG.orange, FIREWORK_PIG.vermilion]),
  Object.freeze([FIREWORK_PIG.lemon, FIREWORK_PIG.viridian]),
  Object.freeze([FIREWORK_PIG.WHITE, FIREWORK_PIG.cerulean]),
  Object.freeze([FIREWORK_PIG.rose, FIREWORK_PIG.violet]),
  Object.freeze([FIREWORK_PIG.gold, FIREWORK_PIG.vermilion]),
  Object.freeze([FIREWORK_PIG.cerulean, FIREWORK_PIG.viridian]),
]);

/** 花型与权重（例子 `TYPES`，逐项照搬）。 */
export const FIREWORK_TYPES = Object.freeze([
  Object.freeze(['peony', 3]),
  Object.freeze(['chrysanthemum', 3]),
  Object.freeze(['willow', 2]),
  Object.freeze(['ring', 1.5]),
  Object.freeze(['palm', 1.5]),
  Object.freeze(['double', 2]),
  Object.freeze(['crackle', 1.5]),
]);

/**
 * 一次爆炸产生的**粒子数上界**（用于容量关系式单测与 flush 判定）。
 * @param {string} type @returns {number}
 */
export function fireworkParticleCount(type) {
  switch (type) {
    case 'chrysanthemum': return 170 + 36 + 3;
    case 'willow': return 100 + 24 + 3;
    case 'ring': return 90 + 70 + 30 + 3;
    case 'palm': return 9 * 12 + 46 + 30 + 3;
    case 'double': return 160 + 120 + 40 + 3;
    case 'crackle': return 200 + 22 * 10 + 40 + 3;
    default: return 230 + 44 + 3;   // peony
  }
}

/**
 * 单一粒子的出生数据（**纯函数，rand 注入 ⇒ 可复现**）。
 *
 * 运动方程与例子逐字一致（线性阻力 + 重力）：
 *   `pos(t) = p0 + (v0 − gk)·(1 − e^(−k·t))/k + gk·t`，其中 `gk = (0, −g/k, 0)`
 * ⇒ 渲染侧只需在**出生时写一次**顶点，运动全部由 shader 按时间解析求解。
 *
 * @param {object} o
 * @param {number[]} o.pos 出生点
 * @param {number[]} o.vel 初速
 * @param {number} o.delay 出生延迟（秒）—— 拖尾采样点用它排布
 * @param {number} o.life 寿命（秒）
 * @param {number[]} o.c1 起始色 @param {number[]} o.c2 结束色
 * @param {number} o.size 粒径（格）
 * @param {number} o.drag 阻力 k @param {number} o.gravity 重力 g
 * @param {number} o.bleed 晕开速率 @param {number} o.dens 浓度
 * @returns {{pos:number[], vel:number[], spawn:number, life:number,
 *            c1:number[], c2:number[], size:number, drag:number, gravity:number,
 *            bleed:number, dens:number, seed:number}}
 */
export function fireworkParticle(o, rand) {
  return {
    pos: [o.pos[0], o.pos[1], o.pos[2]],
    vel: [o.vel[0], o.vel[1], o.vel[2]],
    spawn: o.delay,
    life: o.life,
    c1: o.c1,
    c2: o.c2,
    size: o.size,
    drag: o.drag,
    gravity: o.gravity,
    bleed: o.bleed,
    dens: o.dens,
    seed: rand(),
  };
}

/**
 * 一条拖尾的采样点（例子 `streak`）：同一颗粒子沿自身轨迹向后取一串点，
 * 每点延迟 `j·dt` ⇒ 飞得越快笔触越长。
 *
 * @param {object} base 见 `fireworkParticle` 的入参（`delay` 被覆盖）
 * @param {number} dur 拖尾时长（秒） @param {number} dt 采样间隔（秒）
 * @param {number} tf 拖尾位置 0..1（0 = 头，1 = 尾）
 * @param {() => number} rand
 * @returns {Array<object>} 粒子数组
 */
export function fireworkStreak(base, dur, dt, tf, rand) {
  const n = Math.max(2, Math.min(FIREWORK_FX.maxStreakSamples, Math.round(dur / dt)));
  const out = [];
  for (let j = 0; j < n; j++) {
    out.push(fireworkParticle({
      ...base,
      delay: j * dt,
      dens: base.dens * (1 - tf * j / (n - 1)),
    }, rand));
  }
  return out;
}
