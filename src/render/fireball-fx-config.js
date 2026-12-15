// src/render/fireball-fx-config.js — 火球基础渲染常量（**three-free**）
//
// 单独成模块是为了解开 `fireball-renderer.js ↔ cinder-fall-config.js` 的循环 import：
// Cinder 的光晕倍率直接等于火球的 `FIREBALL_HALO_SCALE`（用户裁定照火球手法），
// 而火球尾巴现在要复用 Cinder 的火焰 ribbon 材质 ⇒ 两边都得能读这两个常量。
/**
 * 亮核颜色（炽橙）。
 *
 * ⚠️ **v2.45 从 v2.44 的 `0xff6a00` 调亮**：用户要「发光的样子」。纯橙在亮天空下读起来
 * 像塑料球；调亮到炽橙后 + 光晕层，读起来是「燃烧」。仍保持 R > G > B（Tier 4 的
 * 火焰色判据按此写）。改这个值必须重跑 `tests/fireball-render.spec.mjs`。
 */
export const FIREBALL_CORE_COLOR = 0xffb340;

/** 光晕相对核心的直径倍数（3.4 倍：够「发光」又不糊成一团） */
export const FIREBALL_HALO_SCALE = 3.4;

/** 脉动参数：幅度 ±15%、频率 6Hz（火焰跳动；相位按 slot 错开避免同步闪） */
export const FIREBALL_PULSE_AMP = 0.15;
export const FIREBALL_PULSE_HZ = 6;
