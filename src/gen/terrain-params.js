// src/gen/terrain-params.js — 地形高度参数（唯一权威，从 terrain.js 提级）
//
// ## 为什么单独成文件
//
// `gen/native-biome.js` 要用同一份参数算基底高度，而 `gen/terrain.js` 的 `fillColumn`
// 要读 native-biome 的 `nativeBiomeOf` / `nativeHeightOf` —— 两个模块互相 import 会成环。
// ESM 循环下 `TERRAIN_HEIGHT_PARAMS` 可能拿到 undefined，形态是**高度全 NaN**而不是报错
// （静默失效）。把参数表提到第三方文件，两边都从这里读，环就断了。
//
// ⚠️ **这不是第二份权威**：`terrain.js` re-export 本文件的常量，既有 import 路径
// （`render/ocean.js` 等 39 个消费方）一行未改、拿到的仍是同一个对象。
//
// Worker 同构：本文件不得 import three。

/**
 * 地形高度参数（唯一权威）。
 *
 * ⚠️ **三个消费方**：`generateHeightForBiome`（CPU/Worker 生成侧）、
 * `gen/native-biome.js`（native 档的基底）、`render/ocean.js` 的水面遮罩（TSL 着色器）。
 * 着色器无法调 JS 函数，只能同构实现 —— 数值常量必须从这里读。
 * 各写一份字面量会漂移出「生成侧的地形与水面遮罩判的不是同一套高度」的撕裂
 * （后果：陆地上出现假水面 / 真实湖泊失去水面，肉眼只觉得「水怪怪的」）。
 */
export const TERRAIN_HEIGHT_PARAMS = Object.freeze({
  /** 低频噪声 scale（地形大体轮廓） */
  COARSE_SCALE: 0.08,
  /** 高频噪声 scale（地形细节），权重 3 */
  FINE_SCALE: 0.02,
  FINE_WEIGHT: 3,
  /** DESERT：`floor(h * 0.5 + 2)` —— 压低且更平坦 */
  DESERT_FACTOR: 0.5, DESERT_OFFSET: 2,
  /** SWAMP：`floor(h * 0.3 - 2)` —— 显著压低形成低洼湿地 */
  SWAMP_FACTOR: 0.3, SWAMP_OFFSET: -2,
  /** CITY：`floor(h * 0.25 + 1)` —— 进一步压平（M2 城市区域；着色器侧算不出，见 noise.js BIOME_PARAMS） */
  CITY_FACTOR: 0.25, CITY_OFFSET: 1,
});