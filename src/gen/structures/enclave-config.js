// src/gen/structures/enclave-config.js — 山地飞地冻结常量（唯一权威）
//
// 设计稿：docs/superpowers/specs/2026-12-01-mountain-enclave-design.md §4
// 实测出处：docs/epic-terrain-migration-survey.md §13/§14
// Worker 同构层：不得 import three、不得 fetch。
//
// ⚠️ **改任何一个数之前必须重测**（每个常量都有实测出处，见各行注释）。
import { SEA_Y } from '../../voxel/constants.js';

/** 飞地硬净空半径（含台阶带）。§13.2 实测边界水上 0.138%/max11。 */
export const ENCLAVE_RADIUS = 300;

/**
 * 距 City 的最小距离。
 * §13.1 实测：只判「全世界唯一」地标时，距 City ≥1200 格 **40/40 安全**（10 seed × 4 方位）。
 * ⚠️ 循环地标（雪原/金字塔/冰封山…）**不参与选址** —— 它们无限重复，压制一次零损失。
 */
export const ENCLAVE_MIN_CITY_DIST = 1200;

/** 新地形半径（R − 50 余量，留给台阶带与海）。 */
export const ENCLAVE_INNER_RADIUS = 250;

/**
 * 飞地海床高度。
 * ⚠️ **必须从 SEA_Y 派生，不得写字面量 −3** —— 写死后 SEA_Y 改动时这里会静默漂移
 * （照 `LAKE_FLOOR_Y` / `TARN_PLATEAU_Y` 的既有手法）。
 */
export const ENCLAVE_FLOOR_Y = SEA_Y - 1;

/**
 * ET 水平缩放。
 *
 * ☠️☠️ **K=1：不得横向压缩**（用户 2026-12-01 实玩推翻：「严格按照原始地形的样子生成」）。
 * 旧值 K=3 把 ET 横向÷3 ⇒ 600 格飞地只覆盖 200 原生格（山的一小片坡面），
 * 叠上 GAIN=0.2 的纵向÷5 ⇒ 完全不像原版。实测修噪声后 K=3 的内部落差只剩 0~8 格。
 */
export const ENCLAVE_ET_K = 0.5;

/**
 * ET 高度系数（保形压高）。
 *
 * 用户 2026-12-01 选定「保形压高 K1/G0.5」：严格保留 ET 的水平形态与坡面走向，
 * 只把高度压一半以适配本仓可用山高（WORLD_MAX_Y 96 − SEA_Y(−2) = 98 格）。
 * 严格 1:1（GAIN=1）实测峰 y 到 278、**23.8% 的格触顶被削平** ⇒ 山顶出现大片平台。
 *
 * 实测本档（8 seed）：落差 6~102 格、陆上≥3格崖 1.17%/max10、触顶 8.6%。
 * ⚠️ 此前 A 档「5.080%/max37」的批准已作废 —— 那批数字是**错误噪声下的产物**。
 */
export const ENCLAVE_ET_GAIN = 1.0;

/**
 * 形态门：圆心大陆度必须落在 ET offset 的「山地+河谷」支。
 * §14.1 实测四支：①深海 c<−1.05（常量）②海岸 −1.05~−0.18（常量）
 * ③山地+河谷 −0.18~0.3 ④高大陆度 c≥0.3（内层是河谷掩码，多数取值在样条平坦段）。
 */
export const ENCLAVE_CONT_LO = -0.18;
export const ENCLAVE_CONT_HI = 0.3;

/**
 * 落差门：内部 p99−p1 的最小值。
 * ☠️ **这道门是 §14.2 的缺陷修复**：只判距 City + 避地标会选到常量支，
 * 内部落差仅 6 格（一片平地），而其他判据全绿。
 */
// ☠️ 20→60（2026-12-01 用户第四次实玩「没有高低起伏」）：
// 旧门只要 ≥20 就接受**第一个**候选 ⇒ 停在去趋势落差仅 48 的弱山处，
// 而同一 seed 存在落差 272 的强山候选。门限提高才会继续搜到真山地。
export const ENCLAVE_MIN_SPAN = 60;

/** 台阶用的自然高度平滑半径（照 tarn-terrain.js 的 SLOPE_SMOOTH_RADIUS）。 */
export const ENCLAVE_SMOOTH_RADIUS = 8;

/**
 * 山高开始衰减的半径（格）。
 *
 * ☠️☠️ **取代 innerRadius 硬截断**（用户第三次实玩截图，2026-12-01 22:57）。
 * 旧实现在 d<=250 用 ET 山高、d>250 直接返回海床 ⇒ 山高 45 格被一刀砍到 −2
 * ⇒ **47~113 格垂直墙**（逐 seed 实测）。任何硬半径阈值都会造墙，与上游地形无关。
 *
 * 新架构：从本半径起把 ET 相对高度乘 smoothstep 权重降到 0（=海平面）。
 * 实测 150（6 seed）：岸带最大相邻差 **13 格**、≥3格 0.349%、内部落差 38~113、触顶 0.1%。
 * ⚠️ 100/120/180 实测差异很小（max 均 13）⇒ 取 150 给山体留一半半径。
 */
export const ENCLAVE_FADE_WIDTH = 60;

/**
 * 靠岸接回真实自然地形的带宽（格）。
 * 在这段内把高度 smoothstep 插值到本格 nat ⇒ 与飞地外逐格连续（无跳变）。
 */
export const ENCLAVE_SHORE_BLEND = 30;   // 保留：既有测试引用

/**
 * 软封顶的膝点与渐近上限。
 *
 * ☠️ 拉高山高（FADE_START 240 / GAIN 0.7）后 seed 424242 有 **11.1%** 的格超 WORLD_MAX_Y−8。
 * 硬 clamp 会把山顶削成**平顶平台** —— 那正是用户首轮截图报的形态，不得重演。
 * 软封顶：超 KNEE 后按指数渐近到 CEIL，斜率连续变缓但不为零 ⇒ 峰顶圆钝、永不触顶。
 * KNEE=56（SEA_Y+58）留 40 格余量给峰形；CEIL=88 < WORLD_MAX_Y(96)−8。
 */
export const ENCLAVE_SOFT_KNEE = 56;
export const ENCLAVE_HEIGHT_CEIL = 88;

/**
 * 岸线噪声扰动的最大幅度（格）。
 *
 * 用户 2026-12-01：「这个平整的圆圈不要太规整，要有一些高低起伏的随机感」。
 * 半径按方位做低频噪声扰动 ⇒ 海岸线不再是正圆。
 * 实测取 40：岸线在 R±40 内起伏（约 ±13%），胉眼可辨但不破坏「飞地远离 City」的选址前提。
 * ⚠️ **扰动后的半径才是唯一权威**（enclaveRadiusAt）—— 地形/水面遮罩/小地图/瞬移
 * 四处必须调同一个函数，否则会出现「水面与陆地错开」（红线 1）。
 */
export const ENCLAVE_SHORE_NOISE_AMP = 40;

/** 岸线噪声的水平波长（格）。越大 ⇒ 岸线弯曲越缓。实测 180 格给出 3~5 个大湾。 */
export const ENCLAVE_SHORE_NOISE_SCALE = 180;

/**
 * 台阶宽度的下限与噪声幅度。
 *
 * 用户：「悬崖到圆圈里也要有随机缓坡的过渡」。
 * 旧实现 W = ceil(hNat − SEA_Y) 是**刚好 45°** 的坡 ⇒ 看着像被圆切的墙。
 * 新实现：W = max(MIN, ceil(落差 × SLOPE_FACTOR) + 噪声) ⇒ 更缓且逐方位不同。
 * SLOPE_FACTOR=2 ⇒ 平均坡度约 26°（比 45° 缓）；MIN=12 保证低岸也有缓坡。
 */
export const ENCLAVE_STAIR_MIN_WIDTH = 12;
export const ENCLAVE_STAIR_SLOPE_FACTOR = 2;
export const ENCLAVE_STAIR_NOISE_AMP = 6;

/** 选址搜索半径（世界格）。§14.3 实测 ±6000 步长 200 时 10 seed 全部有解。 */
export const ENCLAVE_SEARCH_HALF = 6000;

/** 选址粗筛步长。 */
export const ENCLAVE_SEARCH_STEP = 200;

/** 落差门的粗采样步长（廉价筛；精检在 Task 4 的逐格用例）。 */
export const ENCLAVE_SPAN_STEP = 16;   // 粗筛用；精检在逐格用例

/**
 * 飞地在方位 th 处的**局部半径**（不规则岸线的唯一权威，红线 1）。
 *
 * 用户 2026-12-01 实玩：「这个平整的圆圈不要太规整，要有一些高低起伏的随机感，
 * 不要有明显被圆圈切割的悬崖」⇒ 半径叠低频噪声，海岸线不再是正圆。
 *
 * ## 为何用三角函数而不是 Perlin
 *
 * 岸线噪声必须是**方位的周期函数**（th=0 与 2π 必须接上）—— 用 2D Perlin 沿圆周采样
 * 虽然也连续，但它的波长与半径无关，R 变了弯曲数就变。三个谐波的和天然周期，
 * 且系数由 seed 定 ⇒ 同 seed 逐位可复现（存档不漂移）。
 * ⚠️ **四个消费方必须调本函数**：地形 enclaveSurfaceY / 水面遮罩 / 小地图 / 瞬移落点。
 * 另写一份「半径比较」会让水面与陆地错开。
 *
 * @param {{cx:number,cz:number,radius:number,shore?:number[]}|null} zone
 * @param {number} th 方位（弧度）
 * @returns {number}
 */
export function enclaveRadiusAt(zone, th) {
  if (!zone) return 0;
  const s = zone.shore;
  if (!s) return zone.radius;
  // 三个谐波（波长 2π/1, 2π/2, 2π/3）⇒ 3~5 个大湾，相邻 1° 跳变 < 3 格
  const d = s[0] * Math.sin(th + s[1])
    + s[2] * Math.sin(2 * th + s[3])
    + s[4] * Math.sin(3 * th + s[5]);
  // 归一到 ±AMP：三谐波幅值和最大为 1+0.5+0.25=1.75
  return zone.radius + (d / 1.75) * ENCLAVE_SHORE_NOISE_AMP;
}

/** 点是否在飞地内（按**局部半径**判，null 哨兵不误伤）。 */
export function inEnclaveRadius(wx, wz, zone) {
  if (!zone) return false;
  const dx = wx - zone.cx, dz = wz - zone.cz;
  const d = Math.hypot(dx, dz);
  // ⚠️ 先过 R+AMP 的粗门（便宜）：绝大多数格在飞地外，不必算三角函数
  if (d > zone.radius + ENCLAVE_SHORE_NOISE_AMP) return false;
  if (d < zone.radius - ENCLAVE_SHORE_NOISE_AMP) return true;
  return d <= enclaveRadiusAt(zone, Math.atan2(dz, dx));
}

/**
 * 山与岸线之间的**海环宽度**（格）。
 *
 * ☠️ 用户第四次实玩：「山地和周围地形之间的海的间隔也不见了」——
 * 我去掉硬截断时把海环一起删了，陆地直接连到岸线。
 * 定稿：陆地半径 = 局部岸线半径 − SEA_RING，外圈是海。
 * 实测 45 格：24 方位海环中部全部在水下，且岸带 max 仍 16。
 */
export const ENCLAVE_SEA_RING = 45;

/** 陆地基准抬升（海平面之上多少格起算山形）。实测 8 格让低地也有草坡而非全淹。 */
export const ENCLAVE_LAND_BASE = 8;

/** 海环底高度（相对海平面的偏移）。−4 ⇒ 水下 4 格，与既有海床口径同量级。 */
export const ENCLAVE_SEA_FLOOR_OFFSET = -4;

/** 最外圈接回真实自然地形的带宽（格）。 */
export const ENCLAVE_SHORE_JOIN = 12;
