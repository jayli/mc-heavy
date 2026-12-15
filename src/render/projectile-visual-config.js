// src/render/projectile-visual-config.js — 炮塔弹丸的曳光外观常量（**three-free**）
//
// 用户 2026-12-15 需求：炮弹不再用白色管子，改成类似卡宾枪发射的曳光弹（带尾巴）。
// 颜色 / 最小半宽直接沿用卡宾枪曳光（`CARBINE_TRACER_FX`，红线 1 单一权威），
// 尾巴长度由弹速推导（`TURRET.projectileSpeed × trailSeconds`），不手写魔数。
import { TURRET } from '../entities/turrets/turret-config.js';
import { CARBINE_TRACER_FX } from './carbine-fx-config.js';

export const TURRET_PROJECTILE_FX = Object.freeze({
  /** 线性 HDR 暖色（与卡宾枪曳光同源，不是 sRGB hex） */
  color: CARBINE_TRACER_FX.color,
  /** 最小半宽（与卡宾枪曳光同宽，远处按距离放大补可见度） */
  width: CARBINE_TRACER_FX.width,
  /** 远距离半宽增长系数（与卡宾枪曳光 shader 同口径） */
  widthPerDistance: 0.0016,
  /**
   * 曳光尾巴对应的时间长度（秒）：2.4 格 = 弹速 40 格/秒 × 0.06s。
   * ⚠️ 必须小于连发发间距（弹速 × `burstShotIntervalMs` = 40 × 0.105 = 4.2 格）——
   * 旧值 0.12s（4.8 格）比发间距还长，实战观感是前后两发拖尾连成一条线（用户 2026-12-15 反馈）。
   */
  trailSeconds: 0.06,
  /** 尾巴长度（格，从弹头沿 −direction 向后延伸） */
  trailLength: TURRET.projectileSpeed * 0.06,
  /** 与曳光同档 2（保持水体/海面/曳光/特效的绘制顺序不变式） */
  renderOrder: CARBINE_TRACER_FX.renderOrder,
});
