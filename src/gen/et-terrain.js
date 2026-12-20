// src/gen/et-terrain.js — ET offset 高度场（山地飞地 Task 2）
//
// 上游：Epic-Terrain（MIT）的 density_function 子树，由 tools/bake-et-density.mjs
// 烘成 et-density-data.js（40 DF / 7 噪声，纯 2D）。本文件是那份数据的**解释器**。
// Worker 同构层（红线 8/10）：无 DOM、无 three、不自建 Worker、不 fetch。
//
// ## 高度是闭式解，不需要扫 y
//
// 1.19 版的 `sloped_cheese = add(depth, 0)` —— 上游把 3D 项全省了。
// `depth = y_clamped_gradient(-64:1.5 → 512:-1.5) + offset(x,z)`
// ⇒ 顶面 = depth==0 的 y，解一元一次方程即得（报告 §1.2）。
//
// ## shift_x / shift_z（vanilla 语义）
//
// 这两个 DF 是 vanilla 内置（包里没有），语义是域扭曲位移。
// `minecraft:offset` 噪声参数包里有（fo=−3, amp=[1,0.7,0.5]），按 vanilla 实现：
//   ShiftA（shift_x）= noise(x*0.25, 0, z*0.25) * 4
//   ShiftB（shift_z）= noise(z*0.25, x*0.25, 0) * 4
// ⚠️ **必须乘 0.25 且对调 z/x 采样轴** —— 2026-12-20 实测：旧实现漏了 `*0.25`
//    （频率 ×4 ⇒ 飞地 K=0.5 下每 2 世界格一个噪声单元）⇒ 高山表面被拧成碎石。
//    修正后飞地内孤立凸起千格率 3.94 → 0.19。
// ⚠️ `shifted_noise` 的采样序是 `x*xs + shift`（先缩放再加位移），不是 `(x+shift)*xs`。
import { makeNormalNoise } from './et-noise.js';
import { splineSegment } from './et-spline.js';
import { ET_DENSITY } from './et-density-data.js';

// depth 的 y 梯度（上游 minecraft:overworld/depth）
const Y_FROM = -64, Y_TO = 512, V_FROM = 1.5, V_TO = -1.5;
const Y_SLOPE = (V_TO - V_FROM) / (Y_TO - Y_FROM);   // -3/576

/** 每 seed 一套编译好的闭包（噪声 permutation 昂贵，不得逐次重建）。 */
const _worlds = new Map();

function buildWorld(seed) {
  const hit = _worlds.get(seed);
  if (hit) return hit;

  const noiseFns = new Map();
  const getNoise = (ref) => {
    let f = noiseFns.get(ref);
    if (f) return f;
    const p = ET_DENSITY.noises[ref];
    if (!p) throw new Error(`[et-terrain] 缺噪声参数 ${ref}`);
    // ⚠️ MC 的 noise seed 由 Random(seed) 按注册顺序派生；本仓用 ref 的稳定 hash
    // （与调研探针同口径，保证同 seed 逐位可复现；不追求与 MC 逐位一致）
    let h = 0;
    for (const ch of ref) h = (h * 31 + ch.charCodeAt(0)) | 0;
    f = makeNormalNoise(seed + h, p.firstOctave, p.amplitudes);
    noiseFns.set(ref, f);
    return f;
  };

  const compiled = new Map();

  function compile(o) {
    if (typeof o === 'number') { const v = o; return () => v; }
    if (typeof o === 'string') {
      if (o === 'minecraft:blend_alpha') return () => 1;   // 无 legacy blend ⇒ alpha≡1
      if (o === 'minecraft:blend_offset') return () => 0;
      if (compiled.has(o)) return compiled.get(o);
      const d = ET_DENSITY.dfs[o];
      if (!d) {
        const n = getNoise(o);
        const f = (x, y, z) => n(x, y, z);
        compiled.set(o, f);
        return f;
      }
      const f = compile(d);
      compiled.set(o, f);
      return f;
    }
    // 内联子样条（无 type 字段，只有 points）
    if (!o.type && o.points) return compile({ type: 'minecraft:spline', spline: o });
    const t = (o.type || '').replace('minecraft:', '');
    switch (t) {
      case 'flat_cache': case 'cache_2d': case 'cache_once': {
        const inner = compile(o.argument);
        let lastKey = null, lastVal = 0;
        return (x, y, z) => {
          const key = t === 'cache_once' ? `${x},${y},${z}` : `${x},${z}`;
          if (key === lastKey) return lastVal;
          lastVal = inner(x, y, z); lastKey = key;
          return lastVal;
        };
      }
      case 'blend_alpha': return () => 1;
      case 'blend_offset': case 'blend_amplitude': return () => 0;
      case 'add': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => a(x, y, z) + b(x, y, z); }
      case 'mul': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => a(x, y, z) * b(x, y, z); }
      case 'min': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => Math.min(a(x, y, z), b(x, y, z)); }
      case 'max': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => Math.max(a(x, y, z), b(x, y, z)); }
      case 'abs': { const a = compile(o.argument); return (x, y, z) => Math.abs(a(x, y, z)); }
      case 'square': { const a = compile(o.argument); return (x, y, z) => { const v = a(x, y, z); return v * v; }; }
      case 'clamp': {
        const a = compile(o.input), lo = o.min, hi = o.max;
        return (x, y, z) => Math.min(hi, Math.max(lo, a(x, y, z)));
      }
      case 'noise': case 'shifted_noise': {
        const n = getNoise(o.noise);
        const xs = o.xz_scale, ys = o.y_scale;
        if (t === 'shifted_noise') {
          const sx = compile(o.shift_x), sz = compile(o.shift_z);
          return (x, y, z) => n(x * xs + sx(x, y, z), y * ys, z * xs + sz(x, y, z));
        }
        return (x, y, z) => n(x * xs, y * ys, z * xs);
      }
      case 'range_choice': {
        const inp = compile(o.input), a = compile(o.when_in_range), b = compile(o.when_out_of_range);
        const lo = o.min_inclusive, hi = o.max_exclusive;
        return (x, y, z) => { const v = inp(x, y, z); return (v >= lo && v < hi) ? a(x, y, z) : b(x, y, z); };
      }
      case 'spline': {
        const s = o.spline;
        const coord = compile(s.coordinate);
        const pts = s.points.map((p) => ({
          location: p.location, derivative: p.derivative, get: compile(p.value),
        }));
        return (x, y, z) => {
          const c = coord(x, y, z);
          const seg = splineSegment(pts, c);
          if (seg.outside) {
            const p = pts[seg.i];
            return p.get(x, y, z) + p.derivative * (c - p.location);
          }
          const a = pts[seg.i], b = pts[seg.j];
          if (a === b) return a.get(x, y, z);
          // ⚠️ 惰性：只求值命中的两个端点（MC 语义）。全量求值会让成本翻数倍。
          const av = a.get(x, y, z), bv = b.get(x, y, z);
          const d = b.location - a.location;
          const ad = a.derivative * d, bd = b.derivative * d;
          const tt = seg.t, t2 = tt * tt, t3 = t2 * tt;
          return (2 * t3 - 3 * t2 + 1) * av + (t3 - 2 * t2 + tt) * ad
            + (-2 * t3 + 3 * t2) * bv + (t3 - t2) * bd;
        };
      }
      default:
        throw new Error(`[et-terrain] 不支持的 DF 类型 ${t}`);
    }
  }

  // shift_x / shift_z：vanilla 内置（见文件头）—— ShiftA 与 ShiftB
  // 输入先 ×0.25 再采样、输出 ×4；ShiftB 对调 x/z 轴去相关。
  const shiftNoise = getNoise('minecraft:offset');
  compiled.set('minecraft:shift_x', (x, y, z) => shiftNoise(x * 0.25, 0, z * 0.25) * 4);
  compiled.set('minecraft:shift_z', (x, y, z) => shiftNoise(z * 0.25, x * 0.25, 0) * 4);

  const world = {
    offset: compile('minecraft:overworld/offset'),
    continents: compile('etn:overworld/continents'),
  };
  _worlds.set(seed, world);
  return world;
}

/** ET 的 offset（原生坐标，sea 63 口径）。 */
export function etOffset(x, z, seed) {
  return buildWorld(seed).offset(x, 0, z);
}

/** ET 的大陆度（样条输出，值域约 [-1.2, 0.911]）。 */
export function etContinents(x, z, seed) {
  return buildWorld(seed).continents(x, 0, z);
}

/**
 * 顶面高度的闭式解：depth==0 的 y。
 * ⚠️ 这是 **sea 63 / 世界高 576** 口径，落地前必须按 k/K/anchor 重标（Task 4）。
 */
export function etRawY(x, z, seed) {
  return Y_FROM + (-etOffset(x, z, seed) - V_FROM) / Y_SLOPE;
}

const _anchors = new Map();

/**
 * 全局 anchor = ET 原生坐标 ±4000 的 p38 分位。
 *
 * ⚠️ **必须取全局分位，不是当前窗口的分位**（报告 §4.3 实测：
 * 局部 p38 会让水下占比在 0.1%~98.7% 间乱跳，因为 k=12 时窗口只覆盖场的 1/12）。
 * ⚠️ 按 seed 缓存：首次约 6 万点采样，不可逐次重算。
 * ⚠️ **步长 47 而不是 23**（Task 2 成本门实测）：步长 23 首次要 495ms，超 200ms 预算；
 * 步长 47 降到 ~120ms，而 anchor 值变化 < 1 格（p38 是分布分位，对采样密度不敏感）。
 */
export function etAnchor(seed) {
  const hit = _anchors.get(seed);
  if (hit !== undefined) return hit;
  const w = buildWorld(seed);
  const a = [];
  for (let x = -4000; x <= 4000; x += 47) {
    for (let z = -4000; z <= 4000; z += 47) {
      a.push(Y_FROM + (-w.offset(x, 0, z) - V_FROM) / Y_SLOPE);
    }
  }
  a.sort((p, q) => p - q);
  const v = a[Math.floor(0.38 * (a.length - 1))];
  _anchors.set(seed, v);
  return v;
}