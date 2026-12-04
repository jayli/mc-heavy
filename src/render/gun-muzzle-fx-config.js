// src/render/gun-muzzle-fx-config.js — 手枪/加特林枪口特效的观感常量与纯函数（**three-free**）
//
// 上游：`~/ttt/a/effect.html`（用户 2026-12-04 给的 Three.js FPS 机枪演示）的
// `emitSpark()` / `updateSparks()` / `shoot()` 三段。**数值逐项取自它**。
//
// ## 与 demo 的两处必要偏离
//   ① **每发颗数减半**（用户裁定）：demo `7 + floor(rand*5)` ⇒ 本仓 `4 + floor(rand*3)`；
//      并且**不做** demo 里「每颗子弹 80% 概率沿弹道再补 2 颗」那一支
//      （本仓曳光已是 hitscan 瞬现圆柱，再补弹道火星会读作两条弹道）。
//   ② **颜色乘 HDR 增益**：demo 是 WebGL 夜景（背景近黑），`sparkColors` 直接写
//      `(1, 0.25~0.85, 0.02)` 就够亮；本仓正午天空 luma≈200 + ACES，additive 下
//      单位量级的橙会被背景吃掉 ⇒ 按既有火花池同口径放大（`CARBINE_SPARK_FX`
//      的 entity 档是 `[10,6,2]`）。**比例逐字保留 demo 的 r:g:b**。
//
// ## 为什么不复用 KV-9 的火花池（`carbine-fx.js`）
// demo 的火星带**阻力**（`vel *= 1 - dt*1.7`），而 KV-9 火花只有重力 + 落地反弹。
// 给共用池加 per-particle drag 会改动 KV-9/士兵已按无阻力标定的实测基线。
// ⇒ 本特效自持一个小池，但**材质复用** `createCarbineSparkMaterial()`
// （shader 仍只有一份，红线 1；分家的只是 CPU 模拟参数）。
//
// ⚠️ 本文件不 import three（Node 门禁与单测直接读）。

/** 枪口火星 + 星芒火光（冻结，单一权威） */
export const GUN_MUZZLE_FX = Object.freeze({
  // ---- 火星池账 ----
  /**
   * 池容量。**推导**：最快射速 = 加特林 0.07s，每发最多 6 颗，
   * 单颗最长命 0.12+0.35 = 0.47s ⇒ 理论并发 ≤ 6×0.47/0.07 ≈ 41 颗。
   * 取 **128** ≈ 3 倍余量（本仓其余池同手法）。
   */
  capacity: 128,

  // ---- 每发颗数（用户裁定：demo 7~11 减半）----
  /** 下界（demo 是 7） */
  countMin: 4,
  /** 随机跨度：`countMin + floor(rand*countRange)` ⇒ 4/5/6（demo 是 5 ⇒ 7~11） */
  countRange: 3,

  // ---- 出生参数（demo emitSpark 逐字）----
  /** 沿射向的初速（demo `worldDirection.multiplyScalar(2)`） */
  forwardSpeed: 2,
  /** 三轴散布半幅（demo `(Math.random()-0.5)*5`） */
  spread: 2.5,
  /** 整体速度缩放（demo `multiplyScalar(0.4 + Math.random()*0.9)`） */
  speedScaleMin: 0.4,
  speedScaleRange: 0.9,
  /** 寿命下界（demo `0.12 + Math.random()*0.35`） */
  lifeMin: 0.12,
  lifeRange: 0.35,
  /**
   * 半宽（格）。demo 的 `sparkSizes` 是 **点精灵像素口径**（0.035~0.09），
   * 本仓火花材质是**世界空间半宽** ⇒ 取既有火花池同档 0.007
   * （材质里另有 `max(w, dist*0.0012)` 的远处增长，不必在这里补）。
   */
  width: 0.007,

  // ---- 颜色（demo 比例 × HDR 增益）----
  /** demo `sparkColors = (1.0, 0.25+rand*0.6, 0.02)` 的三个基准分量 */
  color: Object.freeze([1.0, 0.25, 0.02]),
  /** g 分量的随机跨度（demo 0.6） */
  colorGreenRange: 0.6,
  /** HDR 增益（本仓亮天空必需，见文件头②） */
  colorGain: 9,

  // ---- 逐帧积分（demo updateSparks 逐字）----
  /** 重力（demo `d.velocity.y -= 7*dt`） */
  gravity: 7,
  /** 阻力（demo `d.velocity.multiplyScalar(1 - dt*1.7)`） */
  drag: 1.7,

  // ---- 星芒火光（材质复用 KV-9/士兵那份）----
  /**
   * 火光池容量。推导：寿命 0.045s ÷ 最快射速 0.07s ⇒ 理论并发 ≤ 1。
   * 取 **4**（与 `SoldierMuzzleFx` 同档，留余量给低帧率下的跨帧重叠）。
   */
  flashCapacity: 4,
  /** 寿命（秒）—— 与 KV-9 `CARBINE.flashSeconds` / 士兵 `FLASH_LIFE` 同档 */
  flashLife: 0.045,
  /**
   * 星芒 quad 边长（格）。取 KV-9 同值 0.24 —— 实测投影半径手枪 38.6px /
   * 加特林 33.9px（1280×720 / fov 73）。**观感旋钮，不是冻结值**。
   * ⚠️ 只做星芒一片，不做 KV-9 那两片沿枪管的十字 blade：手枪/加特林的枪管
   * 朝向与 KV-9 不同（加特林是六管环），blade 会横穿枪体。
   */
  flashSize: 0.24,
  /** 每发随机缩放（demo `0.85 + Math.random()*0.35`） */
  flashScaleMin: 0.85,
  flashScaleRange: 0.35,
  /** 满功率（与 KV-9 `CARBINE_VIEW.flashGain` 同值） */
  flashGain: 1.0,

  /**
   * transparent 队列序号。**与既有特效同档 3**（体素水 0 < 海面 1 < 曳光 2 < 特效 3）。
   * ⚠️ 改它会破坏 `water-order.spec` / `tracer-water-occlusion.spec` 的顺序不变式。
   */
  renderOrder: 3,
});

/**
 * 本发喷几颗火星（纯函数，rand 注入）。
 * @param {() => number} rand
 * @param {object} [cfg]
 * @returns {number}
 */
export function gunMuzzleSparkCount(rand, cfg = GUN_MUZZLE_FX) {
  return Math.max(0, Math.floor(cfg.countMin + rand() * cfg.countRange));
}

/**
 * 一发的枪口火星种子（**纯函数，rand 注入 ⇒ 可复现**）。
 *
 * demo `shoot()` → `emitSpark(worldMuzzle, worldDirection*2, n)` 逐项：
 *   vel = forward*forwardSpeed
 *   vel += (rand-0.5)*2*spread   （三轴）
 *   vel *= speedScaleMin + rand*speedScaleRange
 *   life = lifeMin + rand*lifeRange
 *   color = (1, 0.25+rand*0.6, 0.02) × colorGain
 *
 * ⚠️ **顺序是载荷性的**：先叠散布再整体缩放（反序会让散布也被缩放，
 * 观感从「喷射锥」变成「各向同性小星爆」）。
 *
 * @param {number[]} pos 枪口**世界**坐标
 * @param {number[]} forward 相机前向（单位向量）
 * @param {() => number} rand
 * @param {object} [cfg]
 * @returns {Array<{pos:number[], vel:number[], life:number, color:number[], width:number}>}
 */
export function gunMuzzleSparkSeeds(pos, forward, rand, cfg = GUN_MUZZLE_FX) {
  const out = [];
  const n = gunMuzzleSparkCount(rand, cfg);
  for (let i = 0; i < n; i++) {
    const k = cfg.speedScaleMin + rand() * cfg.speedScaleRange;
    const vx = (forward[0] * cfg.forwardSpeed + (rand() * 2 - 1) * cfg.spread) * k;
    const vy = (forward[1] * cfg.forwardSpeed + (rand() * 2 - 1) * cfg.spread) * k;
    const vz = (forward[2] * cfg.forwardSpeed + (rand() * 2 - 1) * cfg.spread) * k;
    out.push({
      pos: [pos[0], pos[1], pos[2]],
      vel: [vx, vy, vz],
      life: cfg.lifeMin + rand() * cfg.lifeRange,
      color: [
        cfg.color[0] * cfg.colorGain,
        (cfg.color[1] + rand() * cfg.colorGreenRange) * cfg.colorGain,
        cfg.color[2] * cfg.colorGain,
      ],
      width: cfg.width,
    });
  }
  return out;
}

/**
 * 推进一颗火星（**原地改写**，每帧零分配）。demo `updateSparks` 的积分段逐字：
 *   vy -= gravity*dt
 *   pos += vel*dt
 *   vel *= (1 - dt*drag)
 *
 * ⚠️ **位移用衰减前的速度**（demo 同序）：反序会让首帧位移偏小，
 * 高帧率下累积成「火星喷不出去」。
 * ⚠️ 阻力因子钳到 ≥0：dt 很大（后台切回）时 `1-dt*1.7` 会成负数 ⇒ 速度反向。
 *
 * @param {{x:number,y:number,z:number,vx:number,vy:number,vz:number,age:number,life:number}} p
 * @param {number} dt 秒
 * @param {object} [cfg]
 */
export function gunMuzzleSparkAdvance(p, dt, cfg = GUN_MUZZLE_FX) {
  p.vy -= cfg.gravity * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  const k = Math.max(0, 1 - dt * cfg.drag);
  p.vx *= k; p.vy *= k; p.vz *= k;
  p.age += dt;
}