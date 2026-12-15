// tools/noon-sky-fingerprint.mjs — 「正午」天空立方图的烘焙参数与输入指纹（v3.94）
//
// **两个消费者共用同一份逻辑**（红线 1：参数只有一份权威），沿用
// `tools/normal-sky-fingerprint.mjs` 的既有模式：
//   - `tools/bake-noon-sky.mjs` 烘焙时按本参数生成并写进 `assets/sky/noon/noon-sky.json`
//   - `tools/check-data.mjs` 用当前参数重算并比对 → 不匹配即报「跑 npm run noonsky」
//
// ## 为什么正午要单独烘一套（v3.94）
//
// 原「正午」用的是 mc-lite 的 `skyBox4`（浅蓝天空 + 稀薄白云）。用户 2026-12-15 对比
// 参考截图（Miplands，深蓝高饱和天空 + 丰富的白云）后裁定：正午重新烘焙一套专用天空盒，
// 颜色风格完全 follow 参考截图（可以比它多一些云彩）。
//
// 烘焙管线与「普通」同源（ASHLAR 大气 + 体积云 + AgX+punch 烘焙曲线），差异：
//   ① 太阳方向 = `VISUAL_STYLES.noon.sunDirection`（仰角 53.13°），不是 normal 的 32.42°；
//   ② 背景蓝幂律增益重新标定到 Muplands 的深蓝梯度（见 skyGradePower / skyGradeGain）；
//   ③ 云量上调（cloudCover 0.52 > normal 的 0.35，用户「可以比他多一些云彩」），
//      并用 `weatherOffset` 换一套云图布局（不跟普通天空撞脸）；
//   ④ **ACES 预补偿**：正午风格运行时走 `ACESFilmicToneMapping`（exposure 1.0）。
//      烘焙的输出是「最终屏幕想长什么样」（finalSrgb），写进贴图前先用 `acesInverse`
//      把运行时那条 ACES 抵消掉 ⇒ 运行时 ACES 只做一次、不会像「普通」那样双重压缩。
//      （普通档烘焙期用 AgX、运行时再 AgX ⇒ 天空饱和度被压掉一截；正午这套不重复。）
//
// node 侧模块（不进 src/，浏览器不消费）。

/** 立方图面序（与 `src/render/sky-config.js` 的 `SKY_FACE_FILES` 必须一致）。 */
export const NOON_SKY_FACES = Object.freeze([
  'posx.jpg', 'negx.jpg', 'posy.jpg', 'negy.jpg', 'posz.jpg', 'negz.jpg',
]);

/** 产物指纹文件（相对仓库根）。烘焙脚本与 check:data 共用。 */
export const NOON_SKY_FINGERPRINT_JSON = 'assets/sky/noon/noon-sky.json';

/** 单面边长（与既有各套同尺寸）。 */
export const NOON_SKY_SIZE = 1024;

/**
 * 烘焙参数。
 *
 * ⚠️ 所有字段都参与指纹：改任何一个都必须重跑 `npm run noonsky`。
 */
export const NOON_SKY_PARAMS = Object.freeze({
  /**
   * 太阳方向 —— **必须与 `VISUAL_STYLES.noon.sunDirection` 逐位一致**（`[0, 0.8, 0.6]`，
   * 已归一化：仰角 53.13°、方位 +Z 正南）。否则贴图里的太阳位置与地面影子方向对不上。
   */
  sunDirection: [0, 0.8, 0.6],
  /** 日轮角半径（弧度）—— 上游 `23_glsl_lighting.js` 的 `const float SR = 0.0105`。 */
  sunAngularRadius: 0.0105,
  /** 日轮峰值辐射（上游 `uSunDisc = transmittance × 820 × vis`）。 */
  sunDiscGain: 820.0,
  /** 太阳辐照强度（上游 `U.uSunIllum` 原值 13.0） */
  sunIllum: 13.0,
  /** 观察点海拔（上游 skyPass 的 uAlt，单位 km；地面视角取 0.12） */
  altitude: 0.12,
  /** JPEG 编码质量（与普通/夜空同档） */
  jpegQuality: 0.92,
  /** 透射率 LUT 尺寸（上游 transRT 256×64） */
  transW: 256,
  transH: 64,
  /** 多重散射 LUT 尺寸（上游 msRT 32×32） */
  msSize: 32,

  // ---------------------------------------------------------------- 烘焙期色调映射

  /** 烘焙期 AgX+punch 的曝光（与「普通」同口径：把 HDR 压进 8bit 的可分辨区间）。 */
  bakeTonemapExposure: 3.5,

  // ---------------------------------------------------------------- 天空背景幂律调色（v3.94 标定）

  /**
   * 背景蓝幂律调色：`graded_c = skyGradeGain_c × skyRadiance_c ^ skyGradePower`。
   *
   * 标定方法：把 ASHLAR 大气在 noon 太阳方向下按 24 个方位平均，取 10°~90° 七个仰角的
   * 物理辐射，用烘焙期 AgX 链（`agxToneMap(lin × bakeTonemapExposure)`）预测最终屏幕色，
   * 拟合参考截图（Miplands）同仰角的天空色：
   *
   * | 仰角 | 参考目标（sRGB） | 拟合（sRGB） |
   * |---|---|---|
   * | 10° | 104,138,174 | 103,138,168 |
   * | 24° | 74,107,146 | 69,104,146 |
   * | 50° | 52,84,124 | 57,84,125 |
   * | 90° | 38,66,106 | 43,72,115 |
   *
   * 拟合 RMS 3.30 灰阶。地平线以下与 0~3° 由 `horizonHazeColor` 接管（见下）。
   */
  skyGradePower: 0.8703,
  skyGradeGain: [0.5536, 0.5148, 0.44],

  // ---------------------------------------------------------------- 体积云（v3.94 正午版）

  /**
   * 云量（上游 `uCloudCover`）。「普通」是 0.35；正午 0.52 —— 参考截图云很多，
   * 用户也说「可以比他多一些云彩」。
   */
  cloudCover: 0.52,
  /** 云密度倍率（上游 `uCloudDensity`；「普通」0.3）。 */
  cloudDensity: 0.32,
  /** 云的直射/环境亮度缩放（「普通」0.15；正午天空更暗更蓝，云相应提亮一点）。 */
  cloudGain: 0.16,
  /** march 步数上限（与普通同档 64）。 */
  cloudSteps: 64,
  /** 云的可见距离上限（上游 `uMaxDist = 6500`）。 */
  cloudMaxDist: 6500,
  /** 烘焙用的相机高度（米）。 */
  cloudCamY: 12,
  /** 地面反照率（给云底的 `ambBot` 用）。 */
  cloudGroundAlbedo: [0.13, 0.12, 0.07],
  /**
   * 云图布局偏移（weather 噪声 UV 偏移）。与「普通」错开 ⇒ 两套天空的云不长一个样。
   * `[0, 0]` 时逐位等于不偏移（普通天空不走这个字段）。
   */
  weatherOffset: [0.37, 0.21],

  // ---------------------------------------------------------------- 地平线雾色

  /**
   * 地平线雾色的**最终屏幕 8bit sRGB**（v3.94）。
   *
   * 与「普通」的 `horizonHazeColor` 不同：正午的天空贴图写了 ACES 预补偿，
   * 运行时 ACES 只把画面还原成烘焙出来的 `finalSrgb` ⇒ 这里直接写「屏幕色」。
   * 取偏浅的蓝（参考截图地平线带 rgb ≈ 120,154,190 再往上的淡蓝）。
   */
  horizonHazeColor: [146, 174, 200],
  /** 雾色**向上盖到**的 `dir.y`（同普通：3° = sin(0.05234)）。 */
  horizonHazeTop: 0.05234,
  /** 从雾色渐变回大气天空的带宽（同普通：3°~8°）。 */
  horizonHazeFade: 0.08716,
});

/**
 * 输入指纹 = 全部烘焙参数（与烘焙脚本读的东西一一对应）。
 *
 * 已知盲区（与 `normal-sky-fingerprint.mjs` 同类）：改**烘焙算法**而不动参数时指纹不变
 * ⇒ 这类改动须靠 `tests/skybox.spec.mjs` 的像素断言兜住。
 */
export function noonSkyFingerprint() {
  const p = NOON_SKY_PARAMS;
  return [
    `size:${NOON_SKY_SIZE}`,
    'src:ashlar-atmosphere',
    `sundir:${p.sunDirection.join(',')}`,
    `sr:${p.sunAngularRadius}`,
    `sd:${p.sunDiscGain}`,
    `sun:${p.sunIllum}`,
    `alt:${p.altitude}`,
    `q:${p.jpegQuality}`,
    `tmap:${p.bakeTonemapExposure}`,
    `trans:${p.transW}x${p.transH}`,
    `ms:${p.msSize}`,
    `cov:${p.cloudCover}`,
    `cgain:${p.cloudGain}`,
    `cdens:${p.cloudDensity}`,
    `csteps:${p.cloudSteps}`,
    `cmax:${p.cloudMaxDist}`,
    `ccamy:${p.cloudCamY}`,
    `cgalb:${p.cloudGroundAlbedo.join(',')}`,
    `cwoff:${p.weatherOffset.join(',')}`,
    `sgp:${p.skyGradePower}`,
    `sgg:${p.skyGradeGain.join(',')}`,
    `hzc:${p.horizonHazeColor.join(',')}`,
    `hzt:${p.horizonHazeTop}`,
    `hzf:${p.horizonHazeFade}`,
    'precomp:aces-film@1',
  ].join(';');
}
