// src/render/blade-sweep-config.js — 焰魔挥刀轨迹（刀光扫掠面）的观感常量与纯函数
//
// 用户 2026-12-03：「我想给焰魔的刀批砍的动作的刀的挥动的轨迹加一个特效，加一个挥刀
// 轨迹的特效，增加炫酷的效果」。三项裁定（`ask_user_question`）：
//   · 覆盖 **`swing`（用户俗称「批砍」）+ `spin`（旋斩）**，剑阵下劈 `spikeSlash` **不做**；
//   · 形态 **剑身扫掠面**（逐帧取剑根/剑尖连成四边形，按年龄淡出）；
//   · 配色 **金橙火焰**（直接引 `CINDER_FX` / `FIRE_RING`，不另写一套橙）。
// 设计稿 `docs/superpowers/specs/2026-12-03-ignis-blade-sweep-design.md`。
//
// 这正是 v3.04 那轮列入「本轮不做」的 **C 剑尖拖焰**
//（`2026-11-15-ignis-attack-fx-design.md` §8），本轮补上但形态改为整片扫掠面。
//
// ## 为什么单独成模块（与 fire-ring-config / storm-lance-config 同手法）
//
// Tier 1 单测要能直接 import 它断言常量关系与曲线，**不必经过 three 的 GPU 初始化**。
// 本文件**自身不 import three**（`bladeSweepEndpoints` 只调传入 mesh 的方法，
// 不构造任何 three 对象）⇒ Node 轻档可跑。
//
// ## ⚠️⚠️ 三条实测定的口径（凭直觉写会静默失效）
//
// **① 两个端点必须各用自己盒的 `skinIndex`。** `sword_blade` 是 `sword` 的**子骨骼**，
// bind 相对旋转 −45°（`bindQuat = [−0.3827, 0, 0, 0.9239]`）。用同一根骨骼变换两个端点，
// 剑尖会偏 **2.2354 格**（实测，全部 6 条动画一致），而剑长/顶点数/发射计数全部仍正确。
// 正解：`mesh.applyBoneTransform(该盒的顶点下标, 端点)` —— 它按该下标的 skinIndex 取骨骼。
//
// **② 发射门用「剑尖世界速度」而不是 quad 面积。** 面积 ∝ dt：120fps 下每片面积只有
// 30fps 的 1/4（实测 `swing` 峰值 3.86 → 1.17 格²）⇒ 面积阈会让高帧率下刀光变淡甚至消失。
// 速度是帧率无关量（三档帧率实测发射窗口边界差 ≤0.03s）。
//
// **③ bind 姿态下 skinning 是恒等变换**（实测 48 顶点最大差 3.331e-16）⇒ 产物顶点已是
// 绝对模型坐标，**绝不能手写骨骼链再乘一次**（`spike-blade-geometry.js` 文件头的镜像坑）。
//
// ## 发射窗口的实测形状（速度门 15 格/秒，三档帧率 30/60/120fps）
//
// | 招 | 发射窗口 | 被滤掉的段 |
// |---|---|---|
// | `swing` | 0.04~0.47s（举刀）+ **1.01~1.23s（挥砍）** | 收势 2.03~2.70s（~10 格/s） |
// | `spin` | **0.61~1.40s（旋转）** | 举刀 0.03~0.50s、收势 1.47~1.87s |
//
// ⚠️ **举刀段保留是有意的**（它也是「刀在动」）。若实玩觉得多余，把 `minTipSpeed`
// 调到 26 以上就只剩真正的挥砍段 —— 那是观感旋钮，不是语义。
import { IGNIS } from '../entities/ignis/ignis-config.js';
import { CINDER_FX as CF } from './cinder-fall-config.js';
import { FIRE_RING as FR } from './fire-ring-config.js';
import { selectBladeBoxes } from './spike-blade-geometry.js';

/**
 * 出刀光的招式（**唯一权威**，渲染器与单测共用）。
 *
 * ⚠️ 用户明确排除 `spikeSlash`（剑阵下劈）；盾两招用的是盾不是刀，天然不在列。
 * ⚠️ **不得写成「除某几招之外都算」**：将来加新招会静默给它也带上刀光。
 */
export const BLADE_SWEEP_KINDS = Object.freeze(['swing', 'spin']);

/**
 * 观感常量（冻结，渲染层不得改写）。
 *
 * ⚠️ **火舌与配色全部引既有权威**（红线 1）：另写一套橙会让「同样是火」的三处特效
 * （法阵 / 火圈 / 刀光）色相漂移，而所有数值判据全绿。
 */
export const IGNIS_BLADE_SWEEP = Object.freeze({
  /**
   * transparent 队列里的绘制序号。**与闪电 / Cinder / 火圈同档 3**
   * （体素水 0 < 海面 1 < 曳光 2 < 特效 3）。空闲 `visible=false` ⇒ 队列回到基线，
   * 水面顺序不变式（`water-order.spec.mjs`）不受影响。
   */
  renderOrder: FR.renderOrder,
  /**
   * 并发条数。**从 `IGNIS.maxAlive` 派生**（同时最多两只焰魔，各一条轨迹）。
   * ⚠️ 不硬编码 2：那是第二份权威，改 maxAlive 时会静默不够用。
   */
  maxActive: IGNIS.maxAlive,
  /**
   * 每条轨迹的四边形环形缓冲容量。
   *
   * ⚠️ **32 是推导的，不是拍的**：最坏是 `spin` 在 120fps 下 0.80s 窗口 = 96 帧发射，
   * 但 `lifeMs 180` ⇒ **同时存活只有 22 片**（实测，`swing` 同档也是 22）。
   * 取 32 留 45% 余量。绕回时覆盖最旧片（纯视觉，丢弃无副作用）。
   * 守卫：`test-blade-sweep.js` 的「同屏峰值片数 ≤ quadsPerTrail」（120fps 最坏档）。
   */
  quadsPerTrail: 32,
  /**
   * 单片寿命（ms）。180ms ⇒ 峰值同屏 6/11/22 片（30/60/120fps 实测）。
   * 调大 ⇒ 尾巴更长（`spin` 会接近一整圈糊）；调小 ⇒ 更利落。
   */
  lifeMs: 180,
  /** 淡出起点（寿命进度）—— 前 35% 满亮，之后线性到 0 */
  fadeFrom: 0.35,
  /**
   * 刀光带从剑身的这个比例处铺到剑尖（0=剑根 / 1=剑尖）。
   *
   * ⚠️ **不取 0**（用户本轮保留 0.35）：护手附近那 35% 在挥砍时几乎不平移（绕握点转），
   * 扫出的面窄而亮，会读作「剑柄糊了一团光」。实测 0.35 让峰值同屏投影从
   * 12.5 → 9.7 格²（`swing`）、20.3 → 14.8（`spin`），观感集中在刀身外侧。
   */
  bandFrom: 0.35,
  /**
   * 发射门：剑尖世界速度（格/秒）超过它才留一片。
   *
   * ⚠️ **必须用速度不用面积**（见文件头 ②）。15 是实测标定：正好滤掉 `swing` 收势段
   * （~10 格/s）与 `spin` 的举刀/收势，保留举刀（~26）与两处真正的快动作（117 / 183）。
   */
  minTipSpeed: 15,
  /**
   * 刀光的表观半宽（格）—— 顶点着色器沿 `cross(剑轴, toCam)` 展开这个量。
   *
   * ⚠️ **朝相机展开而不是用扫掠面自身法线**（实测）：自身法线在掠射帧的平均朝向因子
   * 只有 0.292、最差 **0.006** ⇒ 那些帧刀光在画面上消失，而顶点数/面积/计数判据全绿。
   * 朝相机展开后平均 0.525、最差 **0.215**（`spin` 0.607 / 0.119）。
   * 与 `storm-lance` / `cinder-fall` 的 ribbon `binormal` 同一手法。
   */
  sweepWidth: 0.22,
  /**
   * 单片最长跨度的合理上限（格）—— **实例复用/慢帧的守卫**。
   *
   * 剑长 2.6556，挥砍单帧剑尖最大步长实测 3.76 格（30fps）⇒ 一片 quad 的最长对角线
   * 不超过约 `剑长 + 最大步长` 的量级。取 12 格：正常片远小于它，而「换实体不清历史」
   * 会连出横跨几百格的巨型 quad ⇒ 必被抓。
   */
  maxQuadSpanLimit: 12,

  // ---- 火舌（引 FIRE_RING，同一套火，不另标一遍）----
  tongueScale: FR.tongueScale,
  turbulence: FR.turbulence,
  bandGain: FR.bandGain,
  flowSpeed: FR.flowSpeed,
  flicker: FR.flicker,
  /** 白热核锐度（越大越窄）。⚠️ 必须 ≥3，否则整片带都是近白色 ⇒ 读作白弧 */
  coreSharp: FR.coreSharp,
  /** 带体基色往红端偏的程度（拉开与亮草地的色相距离） */
  bodyRedBias: FR.bodyRedBias,
  /** 总增益。⚠️ 过曝时调它，**不改混合模式**（改模式会破「是火不是白弧」） */
  gain: 1.0,
  /** 不透明度上限 */
  opacity: 0.95,

  // ---- 配色（引 Cinder 火焰色阶，不另写一套橙）----
  colorEdge: CF.colorFlameEdge,
  colorMid: CF.colorFlameMid,
  colorHot: CF.colorHot,
});

const sat = (x) => Math.max(0, Math.min(1, x));

/**
 * 单片的年龄包络。
 *
 * 三段语义：
 *   · `age < 0` / 非有限 ⇒ 不可见（未出生 / 非法输入，**不得上屏**）
 *   · `age < lifeMs × fadeFrom` ⇒ 满亮
 *   · 之后线性降到 0；`age ≥ lifeMs` ⇒ `done`（回收 slot）
 *
 * ⚠️ **返回值默认是复用对象**（每帧每片调一次）：渲染器传模块级 `_env`，
 * 调用后须立即消费、不得保留引用。单测不传 `out` 时每次新建（方便逐次比较）。
 *
 * @param {number} ageMs 自该片出生起的毫秒数
 * @param {object} [cfg]
 * @param {{alpha:number, visible:boolean, done:boolean}} [out]
 * @returns {{alpha:number, visible:boolean, done:boolean}}
 */
export function bladeSweepAlphaAt(ageMs, cfg = IGNIS_BLADE_SWEEP,
  out = { alpha: 0, visible: false, done: false }) {
  if (!Number.isFinite(ageMs) || ageMs < 0) {
    out.alpha = 0; out.visible = false; out.done = false;
    return out;
  }
  if (ageMs >= cfg.lifeMs) {
    out.alpha = 0; out.visible = false; out.done = true;
    return out;
  }
  const k = ageMs / cfg.lifeMs;
  const a = k < cfg.fadeFrom ? 1 : sat((1 - k) / (1 - cfg.fadeFrom));
  out.alpha = a;
  out.visible = a > 0;
  out.done = false;
  return out;
}

/**
 * 速度门：这一帧要不要留一片刀光。
 *
 * ⚠️⚠️ **判据是剑尖世界速度，不是 quad 面积**（见文件头 ②）：面积 ∝ dt，
 * 用面积会让高帧率下刀光变淡甚至消失，而「有 quad 在画」类断言全绿。
 *
 * ⚠️ **`dt ≤ 0` / 非有限一律 false**（除零会得 Infinity ⇒ 恒发射）。
 * ⚠️ **严格 `>`**：恰好等于门限不发射（与 `spikeScaleAt` 的边界口径一致）。
 *
 * @param {{root:number[], tip:number[]}|null} prev 上一帧端点
 * @param {{root:number[], tip:number[]}|null} cur 本帧端点
 * @param {number} dtSeconds 两帧之间的秒数
 * @param {object} [cfg]
 * @returns {boolean}
 */
export function bladeSweepEmits(prev, cur, dtSeconds, cfg = IGNIS_BLADE_SWEEP) {
  if (!prev || !cur) return false;
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return false;
  const a = prev.tip;
  const b = cur.tip;
  if (!a || !b) return false;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return false;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) / dtSeconds > cfg.minTipSpeed;
}

/**
 * 两帧端点 → 一个四边形的四个角（**纯数组进出**，不构造 three 对象）。
 *
 * `a0/a1` 是上一帧剑轴上的两点（bandFrom 处 → 剑尖），`b0/b1` 是本帧的对应两点。
 * 四边形 = `a0 → a1 → b1 → b0`。
 *
 * ⚠️ **两帧的剑根各自独立**（挥砍期间剑柄自己移动实测 1.719 格 / 旋斩 3.153 格）
 * ⇒ 这不是「固定圆心的扇形」，而是真实扫掠面。方案 C 被否的实测依据。
 *
 * @param {{root:number[], tip:number[]}} prev
 * @param {{root:number[], tip:number[]}} cur
 * @param {object} [cfg]
 * @returns {{a0:number[], a1:number[], b0:number[], b1:number[]}}
 */
export function bladeSweepQuad(prev, cur, cfg = IGNIS_BLADE_SWEEP) {
  const f = cfg.bandFrom;
  const lerp = (p, q) => [
    p[0] + (q[0] - p[0]) * f,
    p[1] + (q[1] - p[1]) * f,
    p[2] + (q[2] - p[2]) * f,
  ];
  return {
    a0: lerp(prev.root, prev.tip),
    a1: prev.tip.slice(),
    b0: lerp(cur.root, cur.tip),
    b1: cur.tip.slice(),
  };
}

/**
 * 从**已发布的渲染实例**读剑根/剑尖的世界坐标。
 *
 * ⚠️⚠️ **不自己采样动画**（红线 1）：姿态的唯一权威是 `IgnisRenderer` 本帧写好的骨骼。
 * 调用方必须在 `ignisRenderer.sync()` **之后**调本函数，否则读到上一帧的骨骼矩阵。
 *
 * ⚠️⚠️ **两个端点各用自己盒的顶点下标**（见文件头 ①）：`applyBoneTransform` 按该下标的
 * `skinIndex` 取骨骼。用同一根骨骼变换剑尖会偏 **2.2354 格**。
 *
 * ⚠️ **选盒复用 `selectBladeBoxes`**（`spike-blade-geometry.js` 的唯一权威），
 * 不在这里重写「z 跨度最大盒」的判据。
 *
 * ⚠️ **每帧零分配**：`out` 由调用方传模块级对象；两个临时 Vector3 由 `tmp` 传入。
 * 不传 `tmp` 时从 `mesh.position.constructor` 取构造器自造（**单测路径**，非热路径）
 * —— 本文件自身不 import three。
 *
 * @param {import('three').SkinnedMesh} mesh 已发布姿态的焰魔 mesh
 * @param {object} asset `loadIgnisAsset()` 的结果（只用它的 geometry 与 bones）
 * @param {{root:number[], tip:number[], rootLocal:number[], tipLocal:number[],
 *          rootIndex:number, tipIndex:number}} [out] 复用载体
 * @param {{root:import('three').Vector3, tip:import('three').Vector3}} [tmp]
 *   两个临时向量（调用方持有，避免每帧 new）
 * @returns {{root:number[], tip:number[], rootLocal:number[], tipLocal:number[],
 *            rootIndex:number, tipIndex:number}}
 */
export function bladeSweepEndpoints(mesh, asset, out, tmp) {
  const o = out || {
    root: [0, 0, 0], tip: [0, 0, 0],
    rootLocal: [0, 0, 0], tipLocal: [0, 0, 0],
    rootIndex: 0, tipIndex: 0,
  };
  const cache = endpointsCacheFor(asset);
  o.rootIndex = cache.bodyStart;
  o.tipIndex = cache.tipStart;
  for (let k = 0; k < 3; k++) {
    o.rootLocal[k] = cache.rootLocal[k];
    o.tipLocal[k] = cache.tipLocal[k];
  }
  const R = tmp ? tmp.root : makeVec(mesh);
  const T = tmp ? tmp.tip : makeVec(mesh);
  R.set(cache.rootLocal[0], cache.rootLocal[1], cache.rootLocal[2]);
  T.set(cache.tipLocal[0], cache.tipLocal[1], cache.tipLocal[2]);
  mesh.applyBoneTransform(cache.bodyStart, R);
  mesh.applyBoneTransform(cache.tipStart, T);
  R.applyMatrix4(mesh.matrixWorld);
  T.applyMatrix4(mesh.matrixWorld);
  o.root[0] = R.x; o.root[1] = R.y; o.root[2] = R.z;
  o.tip[0] = T.x; o.tip[1] = T.y; o.tip[2] = T.z;
  return o;
}

/**
 * 造一个与 mesh 同类的三维向量（**本文件不 import three**）。
 *
 * ⚠️ 只在单测路径（调用方没传 `tmp`）走这里；渲染器每帧传模块级临时向量 ⇒ 零分配。
 * 手法：从 `mesh.position`（一个真实的 Vector3）拿构造器，避免 import three。
 */
function makeVec(mesh) {
  const Ctor = mesh.position.constructor;
  return new Ctor();
}

/**
 * 端点的 bind 局部坐标缓存（**按 asset 对象身份缓存**，WeakMap ⇒ 不阻止 GC）。
 *
 * ⚠️ 为什么要缓存：`selectBladeBoxes` 要扫全部 1920 顶点，每帧每只焰魔跑一次是白付。
 * 产物是启动时加载一次的只读数据 ⇒ 按对象身份缓存天然正确（换产物 ⇒ 新键）。
 */
const _endpointCache = new WeakMap();

function endpointsCacheFor(asset) {
  let c = _endpointCache.get(asset);
  if (c) return c;
  const { bodyStart, tipStart } = selectBladeBoxes(asset);
  const pos = asset.geometry.position;
  const VERTS = 24;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const s of [bodyStart, tipStart]) {
    for (let i = s; i < s + VERTS; i++) {
      for (let k = 0; k < 3; k++) {
        const v = pos[i * 3 + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
  }
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  c = {
    bodyStart,
    tipStart,
    // 剑在模型里沿 −Z 躺着：z 越大越靠护手，越小越靠剑尖
    rootLocal: [cx, cy, max[2]],
    tipLocal: [cx, cy, min[2]],
  };
  _endpointCache.set(asset, c);
  return c;
}