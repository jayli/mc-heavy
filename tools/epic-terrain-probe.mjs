// tools/epic-terrain-probe.mjs — Epic-Terrain 迁移调研的离线数值探针（报告的可复现依据）
//
// 配套文档：docs/epic-terrain-migration-survey.md
// 上游：~/ttt/mc/Epic-Terrain @ 08507bd（MIT）—— 纯 JSON 数据包，无可执行代码，
//       故本文件自写 DF 解释器 + MC 口径 Perlin，**不是上游代码**。
//
// ⚠️ **这是调研探针，不是生产实现，也不是冻结基线**：
//   · shift_x/shift_z 用近似实现（offset 噪声 ×4，z 加 1000 去相关），未逐位核对 vanilla；
//   · PerlinNoise 的 octave 索引序与振幅归一按报告 §1.4 的标定判据定（值域须落进
//     DF 样条断点区间 [-1.2,1.3]）—— 写反时地形全错而数值判据全绿，见 §7.1；
//   · blend_offset/blend_alpha 化简为 0/1（本仓无 legacy blend）。
//   ⇒ 输出的绝对数值是**量级与形态依据**。落地实现须按 Tier 1 TDD 重新钉住。
//
// 用法：node tools/epic-terrain-probe.mjs [closure|cost|shape|walk|zone|dry|ridge|all]
// 只读：不写任何文件、不改世界、不依赖 three / DOM。
// 现状对照函数从 src/gen 直接 import（保证与被测代码同源）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { nativeHeightOf } from '../src/gen/native-biome.js';

const ROOT = process.env.ET_ROOT || path.join(os.homedir(), 'ttt/mc/Epic-Terrain/versions/1.19.2-1.19.4');

// ---------------- MC 口径 ImprovedNoise ----------------
const GRAD = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
  [1, 1, 0], [0, -1, 1], [-1, 1, 0], [0, -1, -1],
];
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + t * (b - a);

// Java Random（用于 permutation，与 MC 一致：48-bit LCG）
function javaRandom(seed) {
  let s = (BigInt(seed) ^ 0x5deece66dn) & ((1n << 48n) - 1n);
  const next = (bits) => {
    s = (s * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
    return Number(BigInt.asIntN(bits, s >> BigInt(48 - bits)));
  };
  return {
    nextInt: (bound) => {
      if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(next(31))) >> 31n);
      for (;;) { const b = next(31), v = b % bound; if (b - v + (bound - 1) >= 0) return v; }
    },
    nextDouble: () => (next(26) * 134217728 + next(27)) / 9007199254740992,
    nextLong: () => (BigInt(next(32)) << 32n) + BigInt(next(32)),
  };
}

function makeImproved(seed) {
  const r = javaRandom(seed);
  const p = new Uint8Array(512);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0; i < 256; i++) {
    const j = r.nextInt(256 - i) + i;
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const xo = r.nextDouble() * 256, yo = r.nextDouble() * 256, zo = r.nextDouble() * 256;
  return (x, y, z) => {
    const dx = x + xo, dy = y + yo, dz = z + zo;
    let X = Math.floor(dx), Y = Math.floor(dy), Z = Math.floor(dz);
    const fx = dx - X, fy = dy - Y, fz = dz - Z;
    X &= 255; Y &= 255; Z &= 255;
    const u = fade(fx), v = fade(fy), w = fade(fz);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    const g = (h, ax, ay, az) => { const q = GRAD[h & 15]; return q[0] * ax + q[1] * ay + q[2] * az; };
    return lerp(
      lerp(lerp(g(p[AA], fx, fy, fz), g(p[BA], fx - 1, fy, fz), u),
           lerp(g(p[AB], fx, fy - 1, fz), g(p[BB], fx - 1, fy - 1, fz), u), v),
      lerp(lerp(g(p[AA + 1], fx, fy, fz - 1), g(p[BA + 1], fx - 1, fy, fz - 1), u),
           lerp(g(p[AB + 1], fx, fy - 1, fz - 1), g(p[BB + 1], fx - 1, fy - 1, fz - 1), u), v), w);
  };
}

// MC PerlinNoise（1.18+）语义：octave **列表索引 j** 对应 noise level = firstOctave + (len-1-j)，
// 输入因子 = 2^level（firstOctave 负 ⇒ 低频），振幅因子 = 2^(-j)。
// ⇒ amplitudes[0] 是**最高频**，最后一项是最低频。
// 实测自相关标定：continentalness fo=-11 len=7 × xz_scale 0.25 ⇒ 特征波长 ~8192 格。
// 振幅归一：NormalNoise valueFactor = (1/6)/mean(|amplitudes|)，输出量级 ±1，
//   与 DF 里 [-1.2, 1.3] 的样条断点匹配（这是判断口径对不对的判据）。
function makePerlinSet(seed, firstOctave, amplitudes) {
  const r = javaRandom(seed);
  const len = amplitudes.length;
  const built = new Map();
  for (let i = len - 1; i >= 0; i--) {
    const n = makeImproved(Number(BigInt.asIntN(64, r.nextLong())));
    if (amplitudes[i] !== 0) built.set(i, n);
  }
  const lowestFreqValueFactor = Math.pow(2, len - 1) / (Math.pow(2, len) - 1);
  const octs = [];
  for (let j = 0; j < len; j++) {
    if (amplitudes[j] === 0) continue;
    const level = firstOctave + (len - 1 - j);
    octs.push({
      n: built.get(j),
      inF: Math.pow(2, level),
      outF: lowestFreqValueFactor * Math.pow(2, len - 1 - j),
      amp: amplitudes[j],
    });
  }
  return octs;
}
function samplePerlin(octs, x, y, z) {
  let s = 0;
  for (const o of octs) s += o.amp * o.outF * o.n(x * o.inF, y * o.inF, z * o.inF);
  return s;
}

function makeNormal(seed, firstOctave, amplitudes) {
  const a = makePerlinSet(seed, firstOctave, amplitudes);
  const b = makePerlinSet(seed + 1, firstOctave, amplitudes);
  const IF = 1.0181486317141026;
  const meanAbs = amplitudes.reduce((s, x) => s + Math.abs(x), 0) / amplitudes.length;
  const norm = 1.0 / (6 * (meanAbs || 1));
  return (x, y, z) => (samplePerlin(a, x * IF, y * IF, z * IF) + samplePerlin(b, x, y, z)) * norm;
}

// ---------------- DF 加载与编译 ----------------
const dfCache = new Map(), noiseCache = new Map();
function readJSON(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function loadDF(ref) {
  if (dfCache.has(ref)) return dfCache.get(ref);
  const [ns, rest] = ref.split(':');
  const p = path.join(ROOT, 'data', ns, 'worldgen', 'density_function', rest + '.json');
  const v = fs.existsSync(p) ? readJSON(p) : null;
  dfCache.set(ref, v);
  return v;
}
function loadNoise(ref) {
  const [ns, rest] = ref.split(':');
  const p = path.join(ROOT, 'data', ns, 'worldgen', 'noise', rest + '.json');
  return fs.existsSync(p) ? readJSON(p) : null;
}

// Hermite 三次样条（MC CubicSpline 的 constant/linear 情形：derivative 全 0 时是 smoothstep 段）
function splineEval(points, c, getVal) {
  const n = points.length;
  if (c < points[0].location) return getVal(points[0]) + points[0].derivative * (c - points[0].location);
  if (c > points[n - 1].location) return getVal(points[n - 1]) + points[n - 1].derivative * (c - points[n - 1].location);
  let i = 0; while (i < n - 1 && points[i + 1].location <= c) i++;
  const a = points[i], b = points[Math.min(n - 1, i + 1)];
  if (a === b) return getVal(a);
  const d = b.location - a.location, t = (c - a.location) / d;
  const av = getVal(a), bv = getVal(b);
  const ad = a.derivative * d, bd = b.derivative * d;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * av + (t3 - 2 * t2 + t) * ad + (-2 * t3 + 3 * t2) * bv + (t3 - t2) * bd;
}

export function buildWorld(seed, opts = {}) {
  const noises = new Map();
  const getNoise = (ref) => {
    if (noises.has(ref)) return noises.get(ref);
    const d = loadNoise(ref);
    if (!d) throw new Error('missing noise ' + ref);
    // MC: noise seed = new Random(seed).nextLong() 按注册顺序；这里用 ref 的稳定 hash（探针口径）
    let h = 0; for (const ch of ref) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const n = makeNormal(seed + h, d.firstOctave, d.amplitudes);
    noises.set(ref, n);
    return n;
  };
  // vanilla shift_x / shift_z（本仓没有这两个 DF，用 MC 语义近似：offset 噪声 ×0.25）
  const shiftNoise = getNoise('minecraft:offset');
  const shiftX = (x, z) => shiftNoise(x, 0, z) * 4;
  const shiftZ = (x, z) => shiftNoise(x, 0, z + 1000) * 4;

  const compiled = new Map();
  const stats = { evals: 0, noiseCalls: 0, splineCalls: 0 };
  function compile(o) {
    if (typeof o === 'number') { const v = o; return () => v; }
    if (typeof o === 'string') {
      if (o === 'minecraft:shift_x') return (x, y, z) => shiftX(x, z);
      if (o === 'minecraft:shift_z') return (x, y, z) => shiftZ(x, z);
      if (o === 'minecraft:blend_alpha') return () => 1;   // 无 legacy blend ⇒ alpha=1
      if (o === 'minecraft:blend_offset') return () => 0;
      if (compiled.has(o)) return compiled.get(o);
      const d = loadDF(o);
      if (!d) { const n = getNoise(o); const f = (x, y, z) => { stats.noiseCalls++; return n(x, y, z); }; compiled.set(o, f); return f; }
      const f = compile(d);
      compiled.set(o, f);
      return f;
    }
    if (!o.type && o.points) return compile({ type: 'minecraft:spline', spline: o });
    const t = (o.type || '?').replace('minecraft:', '');
    switch (t) {
      case 'flat_cache': case 'cache_2d': case 'cache_once': {
        const inner = compile(o.argument);
        let lastKey = null, lastVal = 0;
        return (x, y, z) => {
          const key = t === 'cache_once' ? x + ',' + y + ',' + z : x + ',' + z;
          if (key === lastKey) return lastVal;
          lastVal = inner(x, y, z); lastKey = key; return lastVal;
        };
      }
      case 'add': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => a(x, y, z) + b(x, y, z); }
      case 'mul': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => a(x, y, z) * b(x, y, z); }
      case 'min': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => Math.min(a(x, y, z), b(x, y, z)); }
      case 'max': { const a = compile(o.argument1), b = compile(o.argument2); return (x, y, z) => Math.max(a(x, y, z), b(x, y, z)); }
      case 'abs': { const a = compile(o.argument); return (x, y, z) => Math.abs(a(x, y, z)); }
      case 'square': { const a = compile(o.argument); return (x, y, z) => { const v = a(x, y, z); return v * v; }; }
      case 'clamp': { const a = compile(o.input), lo = o.min, hi = o.max; return (x, y, z) => Math.min(hi, Math.max(lo, a(x, y, z))); }
      case 'y_clamped_gradient': {
        const { from_y, to_y, from_value, to_value } = o;
        return (x, y, z) => from_value + (to_value - from_value) * Math.min(1, Math.max(0, (y - from_y) / (to_y - from_y)));
      }
      case 'noise': case 'shifted_noise': {
        const n = getNoise(o.noise);
        const xs = o.xz_scale, ys = o.y_scale;
        if (t === 'shifted_noise') {
          const sx = compile(o.shift_x), sz = compile(o.shift_z);
          return (x, y, z) => { stats.noiseCalls++; return n((x + sx(x, y, z)) * xs, y * ys, (z + sz(x, y, z)) * xs); };
        }
        return (x, y, z) => { stats.noiseCalls++; return n(x * xs, y * ys, z * xs); };
      }
      case 'range_choice': {
        const inp = compile(o.input), a = compile(o.when_in_range), b = compile(o.when_out_of_range);
        const lo = o.min_inclusive, hi = o.max_exclusive;
        return (x, y, z) => { const v = inp(x, y, z); return (v >= lo && v < hi) ? a(x, y, z) : b(x, y, z); };
      }
      case 'spline': {
        const s = o.spline;
        const coord = compile(s.coordinate);
        const pts = s.points.map(p => ({ location: p.location, derivative: p.derivative, get: compile(p.value) }));
        return (x, y, z) => {
          stats.splineCalls++;
          const c = coord(x, y, z);
          // 惰性：只算命中的两个端点（MC 语义）
          return splineEval(pts, c, (p) => p.get(x, y, z));
        };
      }
      case 'interpolated': case 'blend_density': { const a = compile(o.argument); return a; }
      case 'blend_alpha': return () => 1;
      case 'blend_offset': case 'blend_amplitude': return () => 0;
      case 'squeeze': { const a = compile(o.argument); return (x, y, z) => { const v = a(x, y, z); const c = Math.min(1, Math.max(-1, v)); return c - c * c * c / 24; }; }
      default: throw new Error('unsupported DF type ' + t);
    }
  }
  return { fn: (ref) => compile(ref), stats, getNoise };
}
// ===========================================================================
// 探针命令
// ===========================================================================
const SEA_Y = -2, MIN_Y = -32, MAX_Y = 96;
const FROM_Y = -64, TO_Y = 512, FROM_V = 1.5, TO_V = -1.5;
const Y_SLOPE = (TO_V - FROM_V) / (TO_Y - FROM_Y);
const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];

function makeRaw(seed) {
  const w = buildWorld(seed);
  const off = w.fn('minecraft:overworld/offset');
  return { raw: (x, z) => FROM_Y + (-off(x, 0, z) - FROM_V) / Y_SLOPE, w };
}
function pct(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }
function minmax(a) { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }

/** §1.1 引用闭包 + 2D 判据（三个版本对照） */
function probeClosure() {
  const Y_TYPES = new Set(['y_clamped_gradient', 'interpolated', 'quarter_negative', 'half_negative', 'blend_density', 'squeeze']);
  const Y_REFS = /base_3d_noise|overworld\/caves|noodle|pillar|cave_cheese|minecraft:y$/;
  for (const ver of ['1.19.2-1.19.4', '1.20-1.20.4', '1.20.5-1.21.4']) {
    const root = path.join(os.homedir(), 'ttt/mc/Epic-Terrain/versions', ver);
    const entry = ver === '1.20.5-1.21.4' ? 'etn:overworld/continents/c2' : 'minecraft:overworld/offset';
    const seen = new Set(), hits = [], nz = new Set();
    let nodes = 0, pts = 0;
    const rd = (ref, kind) => {
      const [ns, rest] = ref.split(':');
      const p = path.join(root, 'data', ns, 'worldgen', kind, rest + '.json');
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    };
    const walk = (o, trail) => {
      if (typeof o === 'string') {
        if (!o.includes(':') || seen.has(o)) return;
        if (Y_REFS.test(o)) hits.push(`${o} @${trail}`);
        const d = rd(o, 'density_function');
        if (!d) { if (rd(o, 'noise')) nz.add(o); return; }
        seen.add(o); walk(d, o); return;
      }
      if (Array.isArray(o)) { for (const v of o) walk(v, trail); return; }
      if (o && typeof o === 'object') {
        const t = (o.type || '').replace('minecraft:', '');
        if (Y_TYPES.has(t)) hits.push(`${t} @${trail}`);
        if (['noise', 'shifted_noise'].includes(t) && o.y_scale !== 0) hits.push(`y_scale=${o.y_scale} @${trail}`);
        if (o.points) { nodes++; pts += o.points.length; }
        if (typeof o.noise === 'string') nz.add(o.noise);
        for (const [k, v] of Object.entries(o)) if (k !== 'type') walk(v, trail);
      }
    };
    const d = rd(entry, 'density_function');
    if (!d) { console.log(`${ver}: ${entry} 不存在`); continue; }
    seen.add(entry); walk(d, entry);
    let oct = 0;
    for (const n of nz) { const p = rd(n, 'noise'); if (p) oct += p.amplitudes.filter(a => a !== 0).length; }
    const real = hits.filter(h => !h.startsWith('blend_'));
    console.log(`${ver.padEnd(18)} ${entry}`);
    console.log(`  df=${seen.size} 样条节点=${nodes} 控制点=${pts} 噪声原语=${nz.size} octave=${oct}`);
    console.log(`  纯2D=${real.length === 0 ? '✅ 是' : '❌ 否'}  y依赖: ${real.join(' | ') || '(仅 blend_*，无 legacy blend 时恒等)'}`);
  }
}

/** §2 成本（同进程同口径对照现状） */
function probeCost() {
  const { w } = makeRaw(12345);
  const off = w.fn('minecraft:overworld/offset');
  for (const [nm, f] of [['ET offset', (x, z) => off(x, 0, z)], ['nativeHeightOf', (x, z) => nativeHeightOf(x, z, 12345)]]) {
    let s = 0; const t0 = performance.now();
    for (let i = 0; i < 200000; i++) s += f((i % 997) * 3.1, ((i / 997) | 0) * 2.7);
    const dt = (performance.now() - t0) / 200000;
    console.log(`${nm.padEnd(16)} ${(dt * 1000).toFixed(4)} µs/次 ⇒ 逐格256 ${(dt * 256).toFixed(4)} ms/列 (${(dt * 256 / 8 * 100).toFixed(2)}% of 8ms), 4x4子采样 ${(dt * 16).toFixed(4)} ms/列`);
  }
  w.stats.noiseCalls = 0; w.stats.splineCalls = 0;
  for (let i = 0; i < 1000; i++) off(i * 1.7, 0, i * 2.3);
  console.log(`每次 offset 内部: ${(w.stats.noiseCalls / 1000).toFixed(1)} 次噪声 + ${(w.stats.splineCalls / 1000).toFixed(1)} 次样条`);
  console.log('\n4×4 子采样保真度（对逐格真值，±256 全格，K=0.15 anchor=100.17）：');
  const { raw } = makeRaw(12345);
  for (const k of [1, 2, 3, 4]) {
    const f = (x, z) => (raw(x / k, z / k) - 100.17) * 0.15 + SEA_Y;
    let sum = 0, mx = 0, n = 0;
    for (let bx = -256; bx < 256; bx += 16) for (let bz = -256; bz < 256; bz += 16) {
      const c = [];
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) c.push(f(bx + i * 4, bz + j * 4));
      const at = (i, j) => c[i * 5 + j];
      for (let dx = 0; dx < 16; dx++) for (let dz = 0; dz < 16; dz++) {
        const i = dx >> 2, j = dz >> 2, u = (dx & 3) / 4, v = (dz & 3) / 4;
        const ap = at(i, j) * (1 - u) + at(i + 1, j) * u, bp = at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u;
        const err = Math.abs(ap * (1 - v) + bp * v - f(bx + dx, bz + dz));
        sum += err; mx = Math.max(mx, err); n++;
      }
    }
    console.log(`  k=${k}: 平均误差 ${(sum / n).toFixed(3)} 格 / 最大 ${mx.toFixed(2)} 格`);
  }
}

/** §3.1~3.3 原生值域 + 重标档位 */
function probeShape() {
  const { raw } = makeRaw(12345);
  const hs = [];
  for (let x = -1200; x <= 1200; x += 7) for (let z = -1200; z <= 1200; z += 7) hs.push(raw(x, z));
  const [lo, hi] = minmax(hs);
  let under = 0; for (const v of hs) if (v < 63) under++;
  console.log(`ET 原生（sea 63）: min=${lo.toFixed(1)} max=${hi.toFixed(1)} 落差(p99-p1)=${(pct(hs, .99) - pct(hs, .01)).toFixed(1)} 水下=${(under / hs.length * 100).toFixed(1)}% p38=${pct(hs, .38).toFixed(1)}`);
  const A = pct(hs, .38);
  console.log('\n重标档位（±1200 步长7）: k K | 落差 min max | 水下% | 列内极差均/最大');
  const cols = []; for (let cx = -8; cx < 8; cx++) for (let cz = -8; cz < 8; cz++) cols.push([cx * 16, cz * 16]);
  for (const [k, K] of [[1, .10], [1, .15], [2, .15], [2, .20], [3, .15], [4, .15]]) {
    const f = (x, z) => Math.round((raw(x / k, z / k) - A) * K) + SEA_Y;
    const h2 = []; let u = 0;
    for (let x = -1200; x <= 1200; x += 7) for (let z = -1200; z <= 1200; z += 7) { const v = f(x, z); h2.push(v); if (v < SEA_Y) u++; }
    let rs = 0, rmax = 0;
    for (const [bx, bz] of cols) {
      let l = Infinity, h = -Infinity;
      for (let dx = 0; dx < 16; dx++) for (let dz = 0; dz < 16; dz++) { const v = f(bx + dx, bz + dz); if (v < l) l = v; if (v > h) h = v; }
      rs += h - l; rmax = Math.max(rmax, h - l);
    }
    const [l2, h2m] = minmax(h2);
    console.log(`  ${String(k).padStart(2)} ${K.toFixed(2)} | ${String(pct(h2, .99) - pct(h2, .01)).padStart(3)} ${String(l2).padStart(4)} ${String(h2m).padStart(3)} | ${(u / h2.length * 100).toFixed(1).padStart(5)} | ${(rs / cols.length).toFixed(2)} / ${rmax}`);
  }
  console.log('\n地貌类型分布（±3000 步长11）：');
  const { w } = makeRaw(12345); const cont = w.fn('etn:overworld/continents');
  const b = new Map(); let n = 0;
  for (let x = -3000; x <= 3000; x += 11) for (let z = -3000; z <= 3000; z += 11) {
    const c = cont(x, 0, z), h = raw(x, z);
    const kind = h < 63 ? '水下' : c < -0.4 ? '近海/海岸' : h > 200 ? '高山(>200)' : h > 140 ? '丘陵(140~200)' : '低地(63~140)';
    b.set(kind, (b.get(kind) || 0) + 1); n++;
  }
  for (const [k, v] of [...b].sort((a, c) => c[1] - a[1])) console.log(`  ${k.padEnd(16)} ${(v / n * 100).toFixed(1)}%`);
}

/** §3.4 可走性（逐格 step=1，与现状同口径）—— 决定性判据 */
function probeWalk() {
  const walk = (f, M = 300) => {
    let le1 = 0, ge3 = 0, pairs = 0, mx = 0; const hs = []; let under = 0;
    for (let x = -M; x <= M; x++) for (let z = -M; z <= M; z++) {
      const a = f(x, z); hs.push(a); if (a < SEA_Y) under++;
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const d = Math.abs(a - f(x + dx, z + dz)); pairs++; mx = Math.max(mx, d);
        if (d <= 1) le1++; if (d >= 3) ge3++;
      }
    }
    const [lo, hi] = minmax(hs);
    return `落差${String(pct(hs, .99) - pct(hs, .01)).padStart(3)} [${lo},${hi}] 水下${(under / hs.length * 100).toFixed(1)}% | <=1 ${(le1 / pairs * 100).toFixed(2)}% >=3 ${(ge3 / pairs * 100).toFixed(3)}% max${mx}`;
  };
  console.log('±300 逐格 step=1（722402 对相邻格）：');
  console.log('  现状          ', walk((x, z) => nativeHeightOf(x, z, 12345)));
  const { raw } = makeRaw(12345);
  for (const [k, K] of [[1, .10], [2, .20], [8, .15], [12, .15], [16, .15], [22, .15], [12, .25], [22, .25], [30, .30]]) {
    console.log(`  ET k=${String(k).padStart(2)} K=${K.toFixed(2)}`, walk((x, z) => Math.round((raw(x / k, z / k) - 100.17) * K) + SEA_Y));
  }
  console.log('\n原始坡度分布（±600 逐格，未重标）：');
  const g = [];
  for (let x = -600; x <= 600; x++) for (let z = -600; z <= 600; z += 3) g.push(Math.abs(raw(x + 1, z) - raw(x, z)));
  g.sort((a, b) => a - b);
  const q = (p) => g[Math.floor(p * (g.length - 1))];
  console.log(`  p50=${q(.5).toFixed(3)} p90=${q(.9).toFixed(3)} p99=${q(.99).toFixed(3)} max=${q(1).toFixed(2)} 格/格`);
  for (const K of [0.15, 0.25]) console.log(`  K=${K}: 覆盖 p99 需 k>=${(K * q(.99)).toFixed(2)}`);
  console.log('\n☠️ 上表全部是 seed 12345 —— 不可用于选档！最坏-seed 表见 walkWorst 命令。');
  console.log('\n周期性（重标 k=2 K=0.15，±300 步长3）：');
  const f = (x, z) => Math.round((raw(x / 2, z / 2) - 100.17) * 0.15) + SEA_Y;
  for (const sh of [314, 628, 1256]) {
    let same = 0, n = 0;
    for (let x = -300; x <= 300; x += 3) for (let z = -300; z <= 300; z += 3) { n++; if (f(x, z) === f(x + sh, z)) same++; }
    console.log(`  平移 ${sh}: 逐格相同 ${(same / n * 100).toFixed(1)}%（现状实测 314:48.2% / 628:89.3% / 1256:91.0%）`);
  }
}

/** §3.6 形态判别（压平后 ET 还剩什么）—— 最重要 */
function probeRidge() {
  const shape = (f, M = 400, step = 2) => {
    const hs = []; let ridge = 0, n = 0;
    for (let x = -M; x <= M; x += step) for (let z = -M; z <= M; z += step) {
      const a = f(x, z); hs.push(a); n++;
      if ([f(x + step, z), f(x - step, z), f(x, z + step), f(x, z - step)].every(v => v < a)) ridge++;
    }
    const mean = hs.reduce((s, v) => s + v, 0) / hs.length;
    const sd = Math.sqrt(hs.reduce((s, v) => s + (v - mean) ** 2, 0) / hs.length);
    const skew = hs.reduce((s, v) => s + ((v - mean) / sd) ** 3, 0) / hs.length;
    const g = [];
    for (let x = -M; x <= M; x += step) { const row = []; for (let z = -M; z <= M; z += step) row.push(f(x + step, z) - f(x, z)); g.push(row); }
    const corr = [];
    for (const lag of [1, 2, 4, 8, 16]) {
      let s = 0, nn = 0;
      for (let i = 0; i + lag < g.length; i++) for (let j = 0; j < g[i].length; j++) { s += g[i][j] * g[i + lag][j]; nn += g[i][j] ** 2; }
      corr.push(`${lag * step}格:${(s / nn).toFixed(2)}`);
    }
    return `落差${String(pct(hs, .99) - pct(hs, .01)).padStart(3)} 偏度${skew.toFixed(2).padStart(6)} 山脊密度${(ridge / n * 100).toFixed(2)}% | 梯度自相关 ${corr.join(' ')}`;
  };
  console.log('±400 step2。偏度>0=少数高峰+大片低地；山脊密度=局部峰顶格占比；自相关=一面坡延伸多远');
  console.log('  现状          ', shape((x, z) => nativeHeightOf(x, z, 12345)));
  const { raw } = makeRaw(12345);
  for (const [k, K] of [[1, .10], [3, .30], [8, .15], [12, .25], [22, .25]])
    console.log(`  ET k=${String(k).padStart(2)} K=${K.toFixed(2)}`, shape((x, z) => Math.round((raw(x / k, z / k) - 100.17) * K) + SEA_Y));
}

/** §4.2 全干燥选址可行性（这是「地带式」走不通的证据） */
function probeDry() {
  console.log('现状世界湿格占比随半径变化（region 中心为圆心，step=4，10 seed × 81 region）：');
  console.log('⚠️ 判据必须是「湿格占比」不是「圆内最低点」—— 后者在 32.5% 水下的世界里恒等于全域地板 −15');
  for (const R of [60, 80, 100, 138, 200, 300]) {
    let zero = 0, tot = 0; const fr = [];
    for (const seed of SEEDS) {
      for (let rx = -4; rx <= 4; rx++) for (let rz = -4; rz <= 4; rz++) {
        const CX = rx * 400 + 200, CZ = rz * 400 + 200; tot++;
        let wet = 0, n = 0;
        for (let dx = -R; dx <= R; dx += 4) for (let dz = -R; dz <= R; dz += 4) {
          if (dx * dx + dz * dz > R * R) continue; n++;
          if (nativeHeightOf(CX + dx, CZ + dz, seed) < SEA_Y + 1) wet++;
        }
        fr.push(wet / n); if (wet === 0) zero++;
      }
    }
    fr.sort((a, b) => a - b);
    const q = (p) => fr[Math.floor(p * (fr.length - 1))];
    console.log(`  R=${String(R).padStart(3)}: 全干燥圆 ${(zero / tot * 100).toFixed(1)}% (${zero}/${tot}) | 湿格占比 p10=${(q(.1) * 100).toFixed(1)}% p50=${(q(.5) * 100).toFixed(1)}% p90=${(q(.9) * 100).toFixed(1)}%`);
  }
}

/** §4.3 全局 anchor vs 局部 anchor（口径陷阱） */
function probeAnchor() {
  console.log('☠️ anchor 取局部窗口 p38 时，水下占比在 0.1%~98.7% 间乱跳（k=12 时 ±300 只覆盖 ET 场的 1/12）');
  console.log('   正解：anchor 取 ET 原生坐标 ±4000 的全局 p38\n');
  console.log('seed        局部p38  全局p38 | 局部anchor水下%  全局anchor水下%');
  for (const seed of SEEDS.slice(0, 6)) {
    const { raw } = makeRaw(seed);
    const loc = []; for (let x = -900; x <= 900; x += 9) for (let z = -900; z <= 900; z += 9) loc.push(raw(x, z));
    const glo = []; for (let x = -4000; x <= 4000; x += 17) for (let z = -4000; z <= 4000; z += 17) glo.push(raw(x, z));
    const aL = pct(loc, .38), aG = pct(glo, .38);
    const wet = (A) => {
      let u = 0, n = 0;
      for (let x = -300; x <= 300; x += 3) for (let z = -300; z <= 300; z += 3) { n++; if (Math.round((raw(x / 12, z / 12) - A) * 0.25) + SEA_Y < SEA_Y) u++; }
      return (u / n * 100).toFixed(1);
    };
    console.log(`${String(seed).padStart(9)} ${aL.toFixed(1).padStart(8)} ${aG.toFixed(1).padStart(8)} | ${wet(aL).padStart(15)} ${wet(aG).padStart(16)}`);
  }
}


/** 全局 anchor（ET 原生坐标 ±4000）—— 局部窗口分位会让水下占比在 0.1%~98.7% 乱跳 */
function globalAnchor(raw, step = 23) {
  const a = [];
  for (let x = -4000; x <= 4000; x += step) for (let z = -4000; z <= 4000; z += step) a.push(raw(x, z));
  a.sort((p, q) => p - q);
  return a[Math.floor(0.38 * (a.length - 1))];
}

/**
 * §6.1 + §6.2 选档表 —— **必须按最坏 seed，且陡坎与落差成对看**。
 * 本轮最严重的错误就是拿 seed 12345 的单表选了 k=12/K=0.25（在 seed 7 上 4.124%/max32）。
 */
function probeWorst() {
  const M = 200;
  const measure = (f) => {
    let ge3 = 0, pairs = 0, mx = 0;
    for (let x = -M; x <= M; x++) for (let z = -M; z <= M; z++) {
      const a = f(x, z);
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const d = Math.abs(a - f(x + dx, z + dz)); pairs++; mx = Math.max(mx, d); if (d >= 3) ge3++;
      }
    }
    return { bad: ge3 / pairs * 100, mx };
  };
  const relief = (f) => {
    const hs = []; let ridge = 0, n = 0;
    for (let x = -M; x <= M; x += 2) for (let z = -M; z <= M; z += 2) {
      const a = f(x, z); hs.push(a); n++;
      if ([f(x + 2, z), f(x - 2, z), f(x, z + 2), f(x, z - 2)].every(v => v < a)) ridge++;
    }
    return { span: pct(hs, .99) - pct(hs, .01), ridge: ridge / n * 100 };
  };
  console.log('现状基线（10 seed，±200 逐格）—— 验收线取最坏值，不取 seed 12345：');
  let bBad = 0, bMax = 0; const bSpan = [], bRidge = [];
  for (const s of SEEDS) {
    const m = measure((x, z) => nativeHeightOf(x, z, s));
    const r = relief((x, z) => nativeHeightOf(x, z, s));
    bBad = Math.max(bBad, m.bad); bMax = Math.max(bMax, m.mx); bSpan.push(r.span); bRidge.push(r.ridge);
  }
  console.log(`  最坏陡坎 ${bBad.toFixed(3)}% / max ${bMax} | 落差中位 ${pct(bSpan, .5)} | 山脊中位 ${pct(bRidge, .5).toFixed(3)}%`);
  console.log('  ⇒ 达标 = 最坏陡坎 <=0.25% 且 max <=11 且 落差中位 >=24 且 山脊中位 >=0.012%\n');
  const raws = {}, anchors = {};
  for (const s of SEEDS) { raws[s] = makeRaw(s).raw; anchors[s] = globalAnchor(raws[s]); }
  console.log('  k    K  | 最坏>=3%  最坏max | 落差中位 山脊中位% | 判定');
  for (const [k, K] of [[12, .25], [22, .25], [30, .30], [40, .35], [50, .45], [64, .60]]) {
    let wBad = 0, wMax = 0; const sp = [], ri = [];
    for (const s of SEEDS) {
      const raw = raws[s], A = anchors[s];
      const f = (x, z) => Math.round((raw(x / k, z / k) - A) * K) + SEA_Y;
      const m = measure(f), r = relief(f);
      wBad = Math.max(wBad, m.bad); wMax = Math.max(wMax, m.mx); sp.push(r.span); ri.push(r.ridge);
    }
    const med = pct(sp, .5), rm = pct(ri, .5);
    const ok = wBad <= 0.25 && wMax <= 11;
    const verdict = !ok ? '❌ 陡坎超线' : (med >= 24 && rm >= 0.012 ? '✅ 两条都过' : `❌ 太更平（落差${med}<24）`);
    console.log(`${String(k).padStart(3)} ${K.toFixed(2)} | ${wBad.toFixed(3).padStart(8)} ${String(wMax).padStart(8)} | ${String(med).padStart(8)} ${rm.toFixed(3).padStart(9)} | ${verdict}`);
  }
}

/**
 * §6 的 spike：非均匀重标（幂律凹函数）能否解绑「陡」与「高」。
 * h' = SEA_Y + K × sign(rel) × |rel|^p —— p<1 时小起伏保斜率、大落差压斜率。
 * ⚠️ 这是**探索性 spike**，不是定稿：达标也要再按 Tier 1 TDD 重钉。
 */
function probeSpike() {
  const M = 200;
  const raws = {}, anchors = {};
  for (const s of SEEDS) { raws[s] = makeRaw(s).raw; anchors[s] = globalAnchor(raws[s]); }
  console.log('幂律重标 h\' = SEA_Y + K·sign(rel)·|rel|^p（rel = rawY(x/k,z/k) − anchor）');
  console.log('验收两条成对：最坏陡坎<=0.25% & max<=11；落差中位>=24 & 山脊中位>=0.012%\n');
  console.log('  k   p    K  | 最坏>=3%  最坏max | 落差中位 山脊中位% | 判定');
  for (const [k, p, K] of [[3, .5, 2.2], [3, .5, 3.0], [4, .5, 2.2], [4, .6, 1.6], [6, .5, 2.2], [6, .6, 1.6], [8, .5, 2.2], [3, .4, 3.5], [4, .4, 3.0]]) {
    let wBad = 0, wMax = 0; const sp = [], ri = [];
    for (const s of SEEDS) {
      const raw = raws[s], A = anchors[s];
      const f = (x, z) => {
        const rel = raw(x / k, z / k) - A;
        return Math.round(Math.sign(rel) * Math.pow(Math.abs(rel), p) * K) + SEA_Y;
      };
      let ge3 = 0, pairs = 0, mx = 0;
      const hs = []; let ridge = 0, n = 0;
      for (let x = -M; x <= M; x++) for (let z = -M; z <= M; z++) {
        const a = f(x, z);
        for (const [dx, dz] of [[1, 0], [0, 1]]) {
          const d = Math.abs(a - f(x + dx, z + dz)); pairs++; mx = Math.max(mx, d); if (d >= 3) ge3++;
        }
      }
      for (let x = -M; x <= M; x += 2) for (let z = -M; z <= M; z += 2) {
        const a = f(x, z); hs.push(a); n++;
        if ([f(x + 2, z), f(x - 2, z), f(x, z + 2), f(x, z - 2)].every(v => v < a)) ridge++;
      }
      wBad = Math.max(wBad, ge3 / pairs * 100); wMax = Math.max(wMax, mx);
      sp.push(pct(hs, .99) - pct(hs, .01)); ri.push(ridge / n * 100);
    }
    const med = pct(sp, .5), rm = pct(ri, .5);
    const ok = wBad <= 0.25 && wMax <= 11;
    const verdict = !ok ? '❌ 陡坎超线' : (med >= 24 && rm >= 0.012 ? '✅ 两条都过' : `❌ 太平（落差${med}）`);
    console.log(`${String(k).padStart(3)} ${p.toFixed(2)} ${K.toFixed(1).padStart(4)} | ${wBad.toFixed(3).padStart(8)} ${String(wMax).padStart(8)} | ${String(med).padStart(8)} ${rm.toFixed(3).padStart(9)} | ${verdict}`);
  }
}


/**
 * §4.1.1 地带式的多 seed × 多圆心复核 —— **推翻「缓坡带没问题」那个单样本结论**。
 * 10 seed × 3 圆心 = 30 样本/配置；核心与缓坡分带归因。
 * ⚠️ 本命令很慢（~22min）：4 配置 × 30 样本 × 逐格。日常只跑 worst / dry。
 */
function probeZone() {
  const CENTERS = [[600, 600], [-1200, 800], [2000, -1600]];
  const CFG = [[300, 200, 3, 0.30], [300, 180, 3, 0.25], [400, 260, 4, 0.35], [200, 130, 3, 0.25]];
  const zoneFactory = (raw, seed, CX, CZ, R, W, k, K) => {
    const baseH = (x, z) => nativeHeightOf(x, z, seed);
    const sm = (x, z, r = 8) => {
      let s = 0, n = 0;
      for (let dx = -r; dx <= r; dx += 2) for (let dz = -r; dz <= r; dz += 2) { s += baseH(x + dx, z + dz); n++; }
      return s / n;
    };
    let A = 0, n = 0;
    for (let dx = -R; dx <= R; dx += 16) for (let dz = -R; dz <= R; dz += 16) {
      if (dx * dx + dz * dz > R * R) continue;
      A += raw((CX + dx) / k, (CZ + dz) / k); n++;
    }
    A /= n;
    const center = sm(CX, CZ, 12);
    // ⚠️ inner 侧**没有平滑** —— 这正是缓坡带也陡的根因（tarn 的 plateauY 是常量，ET 的是陡场）
    const inner = (x, z) => (raw(x / k, z / k) - A) * K + center;
    const flatR = R - W;
    return {
      f: (x, z) => {
        const d = Math.hypot(x - CX, z - CZ);
        if (d > R) return baseH(x, z);
        if (d <= flatR) return Math.round(inner(x, z));
        const t = (d - flatR) / W;
        return Math.round(inner(x, z) * (1 - t) + sm(x, z) * t);
      },
      flatR,
    };
  };
  console.log('地带式：10 seed × 3 圆心 = 30 样本/配置，核心/缓坡分带（现状基线 >=3 0.162% / max 8）');
  for (const [R, W, k, K] of CFG) {
    let cWorst = 0, sWorst = 0, cMax = 0, n = 0;
    for (const seed of SEEDS) {
      const raw = makeRaw(seed).raw;
      for (const [CX, CZ] of CENTERS) {
        const { f, flatR } = zoneFactory(raw, seed, CX, CZ, R, W, k, K);
        let cb = 0, cn = 0, sb = 0, sn = 0, mx = 0;
        const M = R + 20;
        for (let x = CX - M; x <= CX + M; x++) for (let z = CZ - M; z <= CZ + M; z++) {
          const d0 = Math.hypot(x - CX, z - CZ);
          if (d0 > R + 10) continue;
          const a = f(x, z);
          for (const [dx, dz] of [[1, 0], [0, 1]]) {
            const j = Math.abs(a - f(x + dx, z + dz)); mx = Math.max(mx, j);
            if (d0 <= flatR) { cn++; if (j >= 3) cb++; } else if (d0 <= R) { sn++; if (j >= 3) sb++; }
          }
        }
        cWorst = Math.max(cWorst, cb / Math.max(1, cn) * 100);
        sWorst = Math.max(sWorst, sb / Math.max(1, sn) * 100);
        cMax = Math.max(cMax, mx); n++;
      }
    }
    console.log(`  R=${R} W=${W} k=${k} K=${K}: 核心最坏 ${cWorst.toFixed(3)}% / 缓坡最坏 ${sWorst.toFixed(3)}% / max ${cMax}  (n=${n})`);
  }
}

const CMDS = { closure: probeClosure, cost: probeCost, shape: probeShape, walk: probeWalk, ridge: probeRidge, dry: probeDry, anchor: probeAnchor, worst: probeWorst, spike: probeSpike, zone: probeZone };
// 被 import 时（如 epic-terrain-probe-spike.mjs 复用 buildWorld）不跑任何命令、不打印。
if (process.argv[1] && process.argv[1].endsWith('epic-terrain-probe.mjs')) {
  const arg = process.argv[2] || 'all';
  const t0 = performance.now();
  if (arg === 'all') {
    // zone 要 ~22min，不进 all，需显式单跑
    for (const [n, f] of Object.entries(CMDS)) {
      if (n === 'zone') continue;
      console.log(`\n########## ${n} ##########`); f();
    }
  }
  else if (CMDS[arg]) CMDS[arg]();
  else { console.log('用法: node tools/epic-terrain-probe.mjs [' + Object.keys(CMDS).join('|') + '|all]'); process.exit(1); }
  console.log(`\n[耗时 ${((performance.now() - t0) / 1000).toFixed(1)}s]`);
}
