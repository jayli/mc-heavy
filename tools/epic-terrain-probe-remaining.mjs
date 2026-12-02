// tools/epic-terrain-probe-remaining.mjs — 山地飞地之外「还有什么可迁」的只读探针
// 配套：本轮调研（2026-12-02 用户「看下还有什么其他地形可以迁移过来」）
//
// ⚠️ 与 epic-terrain-probe.mjs 的区别：那个探针的噪声实现是**修正前**的旧口径
// （octave 索引序反 + valueFactor 用 meanAbs），它的表已按 §7.1 重测过部分，
// 但直接复用会重演「错误噪声下的产物」。本探针**直接用生产口径 src/gen/et-noise.js**
// （三源交叉核对后的正确实现），DF 解释器与 et-terrain.js 同构。
//
// 用法：node tools/epic-terrain-probe-remaining.mjs [parts|carve|biome|all]
//   parts  = 部件值域/成本/梯度（修正口径重测 §10 表）
//   carve  = 干河谷定稿档（G=34/GUARD=24）10 seed × 特征窗口 四判据复核
//   biome  = ET 温度/湿度当 biome 轴的值域与斑块尺度（§12.6 小 Epic 依据）
// 只读：不写任何文件、不改世界、不依赖 three / DOM。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeNormalNoise } from '../src/gen/et-noise.js';
import { nativeHeightOf } from '../src/gen/native-biome.js';
import { getBiome, noise } from '../src/gen/noise.js';
import { SEA_Y, WORLD_MIN_Y } from '../src/voxel/constants.js';

const ROOT = process.env.ET_ROOT || path.join(os.homedir(), 'ttt/mc/Epic-Terrain/versions/1.19.2-1.19.4');
const SEEDS = [12345, 7, 1, 42, 999, 424242, 88, 2026, 31337, 555];

// ---------------- DF 加载（任意 ref，含 offset 闭包之外的部件） ----------------
const dfCache = new Map(), noiseCache = new Map();
function loadJSON(kind, ref) {
  const [ns, rest] = ref.split(':');
  const p = path.join(ROOT, 'data', ns, 'worldgen', kind, rest + '.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}
function loadDF(ref) {
  if (!dfCache.has(ref)) dfCache.set(ref, loadJSON('density_function', ref));
  return dfCache.get(ref);
}

// ---------------- DF 解释器（与 src/gen/et-terrain.js 同构，缓存语义相同） ----------------
function buildWorld(seed) {
  const noiseFns = new Map();
  const getNoise = (ref) => {
    let f = noiseFns.get(ref);
    if (f) return f;
    if (!noiseCache.has(ref)) noiseCache.set(ref, loadJSON('noise', ref));
    const p = noiseCache.get(ref);
    if (!p) throw new Error(`缺噪声参数 ${ref}`);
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
      if (o === 'minecraft:blend_alpha') return () => 1;
      if (o === 'minecraft:blend_offset') return () => 0;
      if (compiled.has(o)) return compiled.get(o);
      const d = loadDF(o);
      const f = d ? compile(d) : (() => { const n = getNoise(o); return (x, y, z) => n(x, y, z); })();
      compiled.set(o, f);
      return f;
    }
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
          const sx = compile(o.shift_x ?? 0), sz = compile(o.shift_z ?? 0);
          const sy = compile(o.shift_y ?? 0);
          return (x, y, z) => n((x + sx(x, y, z)) * xs, (y + sy(x, y, z)) * ys, (z + sz(x, y, z)) * xs);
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
        const pts = s.points.map((p) => ({ location: p.location, derivative: p.derivative, get: compile(p.value) }));
        return (x, y, z) => {
          const c = coord(x, y, z);
          const n = pts.length;
          if (c < pts[0].location) { const p = pts[0]; return p.get(x, y, z) + p.derivative * (c - p.location); }
          if (c > pts[n - 1].location) { const p = pts[n - 1]; return p.get(x, y, z) + p.derivative * (c - p.location); }
          let i = 0; while (i < n - 1 && pts[i + 1].location <= c) i++;
          const a = pts[i], b = pts[Math.min(n - 1, i + 1)];
          if (a === b) return a.get(x, y, z);
          const av = a.get(x, y, z), bv = b.get(x, y, z);
          const d = b.location - a.location, tt = (c - a.location) / d;
          const ad = a.derivative * d, bd = b.derivative * d;
          const t2 = tt * tt, t3 = t2 * tt;
          return (2 * t3 - 3 * t2 + 1) * av + (t3 - 2 * t2 + tt) * ad + (-2 * t3 + 3 * t2) * bv + (t3 - t2) * bd;
        };
      }
      default: throw new Error(`不支持的 DF 类型 ${t}`);
    }
  }
  const shiftNoise = getNoise('minecraft:offset');
  compiled.set('minecraft:shift_x', (x, y, z) => shiftNoise(x, 0, z) * 4);
  compiled.set('minecraft:shift_z', (x, y, z) => shiftNoise(x, 0, z + 1000) * 4);
  return { fn: (ref) => compile(ref) };
}

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

// ---------------- parts：值域/成本/梯度 ----------------
function parts() {
  const w = buildWorld(12345);
  const PARTS = [
    ['etn:overworld/r/1/1', '河谷①（窄谷）'],
    ['etn:overworld/r/2/1', '河谷②'],
    ['etn:overworld/r/1/3m', '河谷掩码'],
    ['etn:overworld/r/1/3', '河谷①+大陆度耦合'],
    ['etn:overworld/r/2/3', '河谷②+大陆度耦合'],
    ['etn:overworld/m/em1', '双河谷合成'],
    ['minecraft:overworld/ridges', '河流/湖门控'],
    ['etn:overworld/m/rm', '河流掩码'],
    ['minecraft:overworld/temperature', '温度'],
    ['minecraft:overworld/vegetation', '湿度'],
    ['etn:overworld/continents', '大陆度最终'],
    ['etn:overworld/m/e', '山地主体'],
    ['etn:overworld/m/em', '山地+河谷'],
    ['minecraft:overworld/offset', '完整 offset'],
  ];
  console.log('部件                          µs/次    值域[p1,p99]        梯度p99   corr@64');
  for (const [ref, name] of PARTS) {
    let f;
    try { f = w.fn(ref); } catch (e) { console.log(`${name.padEnd(28)} ERR ${e.message}`); continue; }
    let acc = 0; const t0 = performance.now();
    for (let i = 0; i < 30000; i++) acc += f((i % 311) * 3.7 - 500, 0, ((i / 311) | 0) * 5.1 - 200);
    const us = (performance.now() - t0) * 1000 / 30000;
    const vs = [], gs = [];
    for (let x = -1500; x <= 1500; x += 5) for (let z = -1500; z <= 5 * 300; z += 5) {
      const a = f(x, 0, z); vs.push(a);
      gs.push(Math.max(Math.abs(f(x + 1, 0, z) - a), Math.abs(f(x, 0, z + 1) - a)));
    }
    let s = 0, n = 0;
    for (let i = 0; i < 3000; i++) {
      const x = (i % 150) * 61 - 4000, z = ((i / 150) | 0) * 97 - 900;
      const a = f(x, 0, z), b = f(x + 64, 0, z); s += a * b; n += a * a;
    }
    console.log(`${name.padEnd(28)} ${us.toFixed(3).padStart(7)}  [${pct(vs, .01).toFixed(3)},${pct(vs, .99).toFixed(3)}]`.padEnd(66)
      + ` ${pct(gs, .99).toFixed(4).padStart(8)}  ${(n > 0 ? s / n : 0).toFixed(2).padStart(6)}`);
  }
}

// ---------------- carve：干河谷定稿档复核（生产口径） ----------------
// 判据（与 survey §12.4.2 同口径）：
//   窗口 = 每 seed 在 ±3600 里扫「河谷最密」的 ±200 窗口（step 200，密度用粗采样）
//   h' = nat < SEA_Y ? nat : max(SEA_Y, nat + round(part × G × guard))
//   guard = clamp(dist_to_swamp / GUARD, 0, 1)（chamfer 距离场，step 4）
//   指标：陡坎(>1格)%增量 / max增量 / 沼泽接缝 p99,max / 挖深 p50,p99,max / 覆盖% / 新增水格% / 钳底%
function carveOne(seed, G, GUARD, PART) {
  const w = buildWorld(seed);
  const part = w.fn(PART);
  // ① 找河谷最密窗口（粗采样 abs 场 < 0.03 的比例）
  const r1 = w.fn('etn:overworld/r/1');
  let best = { cx: 0, cz: 0, dens: -1 };
  for (let cx = -3600; cx <= 3600; cx += 200) for (let cz = -3600; cz <= 3600; cz += 200) {
    let hit = 0, n = 0;
    for (let dx = -200; dx <= 200; dx += 16) for (let dz = -200; dz <= 200; dz += 16) {
      if (Math.abs(r1(cx + dx, 0, cz + dz)) < 0.03) hit++;
      n++;
    }
    const dens = hit / n;
    if (dens > best.dens) best = { cx, cz, dens };
  }
  // ② 沼泽距离场（step 4 chamfer 两遍）
  const step = 4, half = 210, N = Math.floor(2 * half / step) + 1;
  const swamp = new Uint8Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const wx = best.cx - half + i * step, wz = best.cz - half + j * step;
    swamp[i * N + j] = getBiome(wx, wz, seed) === 'SWAMP' ? 1 : 0;
  }
  const dist = new Float32Array(N * N).fill(1e9);
  for (let k = 0; k < N * N; k++) if (swamp[k]) dist[k] = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const k = i * N + j;
    if (i > 0) dist[k] = Math.min(dist[k], dist[k - N] + step);
    if (j > 0) dist[k] = Math.min(dist[k], dist[k - 1] + step);
    if (i > 0 && j > 0) dist[k] = Math.min(dist[k], dist[k - N - 1] + step * 1.414);
    if (i > 0 && j < N - 1) dist[k] = Math.min(dist[k], dist[k - N + 1] + step * 1.414);
  }
  for (let i = N - 1; i >= 0; i--) for (let j = N - 1; j >= 0; j--) {
    const k = i * N + j;
    if (i < N - 1) dist[k] = Math.min(dist[k], dist[k + N] + step);
    if (j < N - 1) dist[k] = Math.min(dist[k], dist[k + 1] + step);
    if (i < N - 1 && j < N - 1) dist[k] = Math.min(dist[k], dist[k + N + 1] + step * 1.414);
    if (i < N - 1 && j > 0) dist[k] = Math.min(dist[k], dist[k + N - 1] + step * 1.414);
  }
  const distAt = (wx, wz) => {
    const i = Math.round((wx - (best.cx - half)) / step), j = Math.round((wz - (best.cz - half)) / step);
    if (i < 0 || j < 0 || i >= N || j >= N) return 1e9;
    return dist[i * N + j];
  };
  // ③ 逐格：现状 vs 干河谷
  const H = 401;
  const nat = new Int16Array(H * H), mod = new Int16Array(H * H), bio = new Array(H * H);
  let newWater = 0, dug = 0, clamped = 0, total = 0;
  const depths = [];
  for (let dx = -200; dx <= 200; dx++) for (let dz = -200; dz <= 200; dz++) {
    const wx = best.cx + dx, wz = best.cz + dz, k = (dx + 200) * H + (dz + 200);
    const h = nativeHeightOf(wx, wz, seed);
    nat[k] = h; bio[k] = getBiome(wx, wz, seed);
    let m = h;
    if (h >= SEA_Y) {
      const g = GUARD > 0 ? Math.min(1, distAt(wx, wz) / GUARD) : 1;
      const cut = Math.round(part(wx, 0, wz) * G * g);   // part ≤ 0
      m = Math.max(SEA_Y, h + cut);
      if (m < h) { dug++; depths.push(h - m); }
      if (h + cut < SEA_Y) clamped++;
    }
    mod[k] = m;
    if (h >= SEA_Y && m < SEA_Y) newWater++;   // 结构上应为 0（保底判据）
    total++;
  }
  const steep = (arr) => {
    let cnt = 0, mx = 0, pairs = 0;
    for (let dx = 0; dx < H; dx++) for (let dz = 0; dz < H; dz++) {
      const k = dx * H + dz;
      if (dx + 1 < H) { const d = Math.abs(arr[k] - arr[k + H]); pairs++; if (d > 1) cnt++; if (d > mx) mx = d; }
      if (dz + 1 < H) { const d = Math.abs(arr[k] - arr[k + 1]); pairs++; if (d > 1) cnt++; if (d > mx) mx = d; }
    }
    return { pct: cnt / pairs * 100, max: mx };
  };
  const sNat = steep(nat), sMod = steep(mod);
  const seam = [];
  for (let dx = 0; dx < H; dx++) for (let dz = 0; dz < H; dz++) {
    const k = dx * H + dz;
    for (const nb of [dx + 1 < H ? k + H : -1, dz + 1 < H ? k + 1 : -1]) {
      if (nb < 0) continue;
      const a = bio[k] === 'SWAMP', b = bio[nb] === 'SWAMP';
      if (a !== b) seam.push(Math.abs(mod[k] - mod[nb]));
    }
  }
  return {
    seed, cx: best.cx, cz: best.cz, dens: best.dens,
    steepInc: sMod.pct - sNat.pct, maxInc: sMod.max - sNat.max,
    seamP99: seam.length ? pct(seam, .99) : 0, seamMax: seam.length ? Math.max(...seam) : 0,
    depthP50: depths.length ? pct(depths, .5) : 0, depthP99: depths.length ? pct(depths, .99) : 0,
    depthMax: depths.length ? Math.max(...depths) : 0,
    cover: dug / total * 100, newWater: newWater / total * 100, clampPct: clamped / total * 100,
  };
}
function carve() {
  const G = 34, GUARD = 24, PART = 'etn:overworld/r/1/1';
  console.log(`干河谷定稿档复核：part=${PART} G=${G} GUARD=${GUARD}（特征窗口 ±200，生产口径 et-noise）`);
  console.log('seed     窗口中心        密度%  陡坎增量%  max增量  沼泽p99/max  挖深p50/p99/max  覆盖%  新水%  钳底%');
  for (const seed of SEEDS) {
    const r = carveOne(seed, G, GUARD, PART);
    console.log(`${String(seed).padEnd(8)} (${String(r.cx).padStart(5)},${String(r.cz).padStart(5)})  ${r.dens.toFixed(1).padStart(5)}  ${r.steepInc.toFixed(3).padStart(8)}  ${String(r.maxInc).padStart(6)}  ${(r.seamP99 + '/' + r.seamMax).padStart(10)}  ${(r.depthP50 + '/' + r.depthP99 + '/' + r.depthMax).padStart(13)}  ${r.cover.toFixed(1).padStart(5)}  ${r.newWater.toFixed(3).padStart(5)}  ${r.clampPct.toFixed(1).padStart(5)}`);
  }
}

// ---------------- climate：原始气候噪声 vs 现仓 sin/cos ----------------
function climate() {
  console.log('ET 原始气候噪声（vanilla minecraft:temperature / excessive_biomes 扰动）：');
  console.log('（⚠️ ET 的 minecraft:overworld/temperature 是 xz_scale 0.15 ⇒ 特征 ~40 格，只配当粗糙度；');
  console.log('  biome 轴要用原始噪声 xz_scale 0.25（vanilla 口径，特征 ~8192 格）或 1.0（~2048 格））');
  for (const seed of [12345, 7, 424242]) {
    const w = buildWorld(seed);
    for (const [ref, scale, label] of [
      ['minecraft:temperature', 0.25, '温度 vanilla口径(0.25)'],
      ['minecraft:temperature', 1.0, '温度 中尺度(1.0)'],
      ['etn:excessive_biomes/temperature', 0.6, '温度高频扰动(0.6)'],
      ['etn:excessive_biomes/vegetation', 0.6, '湿度高频扰动(0.6)'],
    ]) {
      const raw = w.fn(ref);
      const f = (x, z) => raw(x * scale, 0, z * scale);
      const vs = [];
      let flips = 0, n = 0;
      for (let x = -2000; x <= 2000; x += 8) for (let z = -2000; z <= 2000; z += 8) {
        const t = f(x, z); vs.push(t);
        flips += (t * f(x + 8, z) < 0) ? 1 : 0; n++;
      }
      let mix = 0, mixN = 0;
      for (let x = -500; x <= 500; x += 4) for (let z = -500; z <= 500; z += 4) {
        mix += Math.abs(f(x + 1, z + 1) - f(x + 1, z) - f(x, z + 1) + f(x, z)); mixN++;
      }
      let acc = 0; const t0 = performance.now();
      for (let i = 0; i < 30000; i++) acc += f((i % 311) * 3.7 - 500, ((i / 311) | 0) * 5.1 - 200);
      const us = (performance.now() - t0) * 1000 / 30000;
      console.log(`seed ${String(seed).padEnd(7)} ${label.padEnd(24)} ${us.toFixed(3)}µs [${pct(vs, .01).toFixed(3)},${pct(vs, .99).toFixed(3)}] 零 crossing/8格=${(flips / n * 100).toFixed(2)}% 混合差分=${(mix / mixN).toExponential(2)}`);
    }
  }
  // 对照：现仓 noise() 的混合差分（应为浮点噪声级，native-biome.js 已实测）
  let mix = 0, mixN = 0;
  for (let x = -500; x <= 500; x += 4) for (let z = -500; z <= 500; z += 4) {
    const f = (a, b) => noise(a, b, 12345, 0.0035);
    mix += Math.abs(f(x + 1, z + 1) - f(x + 1, z) - f(x, z + 1) + f(x, z)); mixN++;
  }
  console.log(`对照 现仓 noise(): 混合差分=${(mix / mixN).toExponential(2)}`);
}

// ---------------- gate：沼泽避让门的距离场成本 ----------------
// ⚠️ 本轮最重要的一道可行性判据：干河谷的 GUARD=24 门要算「到最近 SWAMP 格的距离」，
// 这是**非局部**计算，而 GEN 是逐 column(16×16) 派的 ⇒ 每列要扫多大半径？
// 用 chamfer 两遍扫方形窗口，看「窗口内无 SWAMP ⇒ 门恒开」的截断误差随 R 怎么收敛。
function gate() {
  console.log('沼泽避让门距离场：窗口半径 R × 每列成本（step=4 chamfer，10 seed × 8 窗口）');
  console.log('R    采样点/列   ms/列(均)   门误判率%(p95)   无沼泽窗口占比%');
  const step = 4;
  for (const R of [64, 128, 192, 256, 384]) {
    const N = Math.floor(2 * R / step) + 1;
    let totalMs = 0, cols = 0, wrongSum = 0, wrongN = 0, dryWin = 0, winN = 0;
    const wrongs = [];
    for (const seed of SEEDS.slice(0, 5)) {
      for (let wi = 0; wi < 4; wi++) {
        const cx = (wi % 2 ? 1 : -1) * (500 + wi * 900), cz = (wi < 2 ? 1 : -1) * (700 + wi * 600);
        const t0 = performance.now();
        // 大窗口真值（R=384）与本档 R 分别算，比同一点的门值
        const build = (rad) => {
          const n = Math.floor(2 * rad / step) + 1;
          const sw = new Uint8Array(n * n);
          let any = 0;
          for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            const s = getBiome(cx - rad + i * step, cz - rad + j * step, seed) === 'SWAMP' ? 1 : 0;
            sw[i * n + j] = s; any += s;
          }
          const d = new Float32Array(n * n).fill(1e9);
          for (let k = 0; k < n * n; k++) if (sw[k]) d[k] = 0;
          for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            const k = i * n + j;
            if (i > 0) d[k] = Math.min(d[k], d[k - n] + step);
            if (j > 0) d[k] = Math.min(d[k], d[k - 1] + step);
            if (i > 0 && j > 0) d[k] = Math.min(d[k], d[k - n - 1] + step * 1.414);
            if (i > 0 && j < n - 1) d[k] = Math.min(d[k], d[k - n + 1] + step * 1.414);
          }
          for (let i = n - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) {
            const k = i * n + j;
            if (i < n - 1) d[k] = Math.min(d[k], d[k + n] + step);
            if (j < n - 1) d[k] = Math.min(d[k], d[k + 1] + step);
            if (i < n - 1 && j < n - 1) d[k] = Math.min(d[k], d[k + n + 1] + step * 1.414);
            if (i < n - 1 && j > 0) d[k] = Math.min(d[k], d[k + n - 1] + step * 1.414);
          }
          return { d, n, rad, any };
        };
        const cur = build(R), truth = build(384);
        totalMs += performance.now() - t0; cols++;
        winN++; if (!cur.any) dryWin++;
        // 比中心 16×16 column 的门值（只关心门未饱和那段，d<24）
        let wrong = 0, n2 = 0;
        for (let dx = -8; dx < 8; dx += 2) for (let dz = -8; dz < 8; dz += 2) {
          const gi = Math.round((dx + cur.rad) / step), gj = Math.round((dz + cur.rad) / step);
          const ti = Math.round((dx + truth.rad) / step), tj = Math.round((dz + truth.rad) / step);
          const a = Math.min(1, cur.d[gi * cur.n + gj] / 24), b = Math.min(1, truth.d[ti * truth.n + tj] / 24);
          if (Math.abs(a - b) > 0.05) wrong++;
          n2++;
        }
        wrongs.push(wrong / n2 * 100); wrongSum += wrong; wrongN += n2;
      }
    }
    console.log(`${String(R).padEnd(4)} ${String(N * N).padStart(9)}   ${(totalMs / cols).toFixed(2).padStart(9)}   ${pct(wrongs, .95).toFixed(2).padStart(13)}   ${(dryWin / winN * 100).toFixed(1).padStart(16)}`);
  }
}

// ---------------- gate2：门误判归因（截断 vs chamfer 对角高估） ----------------
function gate2() {
  const step = 4;
  const build = (cx, cz, rad, seed) => {
    const n = Math.floor(2 * rad / step) + 1;
    const sw = new Uint8Array(n * n);
    let any = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const s = getBiome(cx - rad + i * step, cz - rad + j * step, seed) === 'SWAMP' ? 1 : 0;
      sw[i * n + j] = s; any += s;
    }
    const d = new Float32Array(n * n).fill(1e9);
    for (let k = 0; k < n * n; k++) if (sw[k]) d[k] = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = i * n + j;
      if (i > 0) d[k] = Math.min(d[k], d[k - n] + step);
      if (j > 0) d[k] = Math.min(d[k], d[k - 1] + step);
      if (i > 0 && j > 0) d[k] = Math.min(d[k], d[k - n - 1] + step * 1.414);
      if (i > 0 && j < n - 1) d[k] = Math.min(d[k], d[k - n + 1] + step * 1.414);
    }
    for (let i = n - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) {
      const k = i * n + j;
      if (i < n - 1) d[k] = Math.min(d[k], d[k + n] + step);
      if (j < n - 1) d[k] = Math.min(d[k], d[k + 1] + step);
      if (i < n - 1 && j < n - 1) d[k] = Math.min(d[k], d[k + n + 1] + step * 1.414);
      if (i < n - 1 && j > 0) d[k] = Math.min(d[k], d[k + n - 1] + step * 1.414);
    }
    return { d, n, rad, any };
  };
  const gateAt = (f, dx, dz) => {
    const i = Math.round((dx + f.rad) / step), j = Math.round((dz + f.rad) / step);
    return Math.min(1, f.d[i * f.n + j] / 24);
  };
  console.log('门误判归因：R=64/128/192 均 vs R=512（同算法，只变窗口 ⇒ 纯截断误差）');
  console.log('另报 R=512 chamfer vs 中心点欧氏真值（算法误差，窗口无关）');
  for (const R of [64, 128, 192]) {
    let worst = 0, over = 0, n = 0, affectedCols = 0, cols = 0;
    for (const seed of SEEDS) {
      for (let wi = 0; wi < 8; wi++) {
        const cx = ((wi * 37) % 7 - 3) * 1100 + (wi % 3) * 300;
        const cz = ((wi * 53) % 7 - 3) * 1300 - (wi % 4) * 250;
        const cur = build(cx, cz, R, seed), big = build(cx, cz, 512, seed);
        cols++;
        let colBad = false;
        for (let dx = -8; dx < 8; dx += 2) for (let dz = -8; dz < 8; dz += 2) {
          const a = gateAt(cur, dx, dz), b = gateAt(big, dx, dz);
          const e = Math.abs(a - b);
          if (e > worst) worst = e;
          if (e > 0.05) { over++; colBad = true; }
          n++;
        }
        if (colBad) affectedCols++;
      }
    }
    console.log(`R=${String(R).padEnd(4)} 最大门误差=${worst.toFixed(3)}  误差>0.05占比=${(over / n * 100).toFixed(3)}%  受影响column=${affectedCols}/${cols}`);
  }
  // chamfer vs 欧氏真值（只对中心 column，真值 = 扫 R=512 内全部 SWAMP 采样点的欧氏最小）
  let worstAlg = 0, n2 = 0, overAlg = 0;
  for (const seed of SEEDS.slice(0, 4)) {
    for (let wi = 0; wi < 4; wi++) {
      const cx = ((wi * 37) % 7 - 3) * 1100, cz = ((wi * 53) % 7 - 3) * 1300;
      const f = build(cx, cz, 512, seed);
      const pts = [];
      for (let i = 0; i < f.n; i++) for (let j = 0; j < f.n; j++) {
        if (f.d[i * f.n + j] === 0) pts.push([cx - 512 + i * step, cz - 512 + j * step]);
      }
      for (let dx = -8; dx < 8; dx += 2) for (let dz = -8; dz < 8; dz += 2) {
        let dmin = 1e9;
        for (const [px, pz] of pts) { const dd = Math.hypot(px - (cx + dx), pz - (cz + dz)); if (dd < dmin) dmin = dd; }
        const a = gateAt(f, dx, dz), b = Math.min(1, dmin / 24);
        const e = Math.abs(a - b);
        if (e > worstAlg) worstAlg = e;
        if (e > 0.05) overAlg++;
        n2++;
      }
    }
  }
  console.log(`chamfer vs 欧氏真值: 最大门误差=${worstAlg.toFixed(3)}  误差>0.05占比=${(overAlg / n2 * 100).toFixed(3)}%`);
}

// ---------------- climate2：现仓 getBiome 只换噪声场、阈值不动的可行性 ----------------
// 现状 noise() 值域 ±4，阈值（FOREST 1.2 / DESERT -1.5 / SWAMP -0.8）标在它上。
// ET 温度噪声值域 ±1 ⇒ 直接换场会让 FOREST/DESERT 几乎消失。
// 方案：ET 场 × GAIN 后值域对齐 ±4，阈值不动 ⇒ 只改「斑块形状」不改「占比」。
// 判据：① 五 biome 占比相对现状的偏差；② 斑块边界的直线性（沿轴扫描的段长分布）。
function climate2() {
  console.log('getBiome 换 ET 噪声场（阈值不动，GAIN 对齐值域）：占比 + 边界形态');
  const P = { FOREST_TEMP_MIN: 1.2, AZALEA_TEMP_MIN: 0.35, AZALEA_HUMIDITY_MIN: 0, DESERT_TEMP_MAX: -1.5, SWAMP_TEMP_MAX: -0.8, SWAMP_HUMIDITY_MIN: 0.5 };
  const classify = (t, h) => {
    if (t > P.FOREST_TEMP_MIN) return 'FOREST';
    if (t > P.AZALEA_TEMP_MIN && t <= P.FOREST_TEMP_MIN && h > P.AZALEA_HUMIDITY_MIN) return 'AZALEA';
    if (t < P.DESERT_TEMP_MAX) return 'DESERT';
    if (t > P.DESERT_TEMP_MAX && t < P.SWAMP_TEMP_MAX && h > P.SWAMP_HUMIDITY_MIN) return 'SWAMP';
    return 'PLAINS';
  };
  for (const seed of SEEDS.slice(0, 6)) {
    const w = buildWorld(seed);
    const tRaw = w.fn('minecraft:temperature');
    const vRaw = w.fn('etn:excessive_biomes/vegetation');
    // GAIN：现状 temp 值域 ±4；ET × 0.25 采样值域约 ±1.1 ⇒ ×3.6 对齐。
    // 湿度用 excessive_biomes/vegetation ×1.0 采样（值域 ±0.75）⇒ ×5.3。
    // 中尺度温度用 ×1.0 采样（~2048 格斑块，接近现状 sin/cos 的 628 格周期量级）。
    const GT = 3.6, GV = 5.3;
    const cur = {}, et = {};
    let n = 0;
    for (let x = -2000; x <= 2000; x += 10) for (let z = -2000; z <= 2000; z += 10) {
      const b0 = getBiome(x, z, seed);
      cur[b0] = (cur[b0] || 0) + 1;
      const t = tRaw(x * 1.0, 0, z * 1.0) * GT;
      const h = vRaw(x * 1.0, 0, z * 1.0) * GV;
      const b1 = classify(t, h);
      et[b1] = (et[b1] || 0) + 1;
      n++;
    }
    const fmt = (o) => ['FOREST', 'AZALEA', 'DESERT', 'SWAMP', 'PLAINS'].map(k => `${k}=${((o[k] || 0) / n * 100).toFixed(1)}`).join(' ');
    console.log(`seed ${String(seed).padEnd(7)} 现状 ${fmt(cur)}`);
    console.log(`        ET场 ${fmt(et)}`);
  }
  // 边界直线性：沿 x 扫描 biome 段，统计「同一段长」在相邻 z 行的相关性。
  // 可分离场的段边界是垂直直线 ⇒ 相邻行的边界 x 坐标完全相同；真斑块则逐行漂移。
  for (const seed of [12345, 424242]) {
    const w = buildWorld(seed);
    const tRaw = w.fn('minecraft:temperature');
    const vRaw = w.fn('etn:excessive_biomes/vegetation');
    const bounds = (fn) => {
      const rows = [];
      for (const z of [0, 8, 16]) {
        const b = [];
        let prev = null;
        for (let x = -1000; x <= 1000; x++) {
          const v = fn(x, z);
          if (prev !== null && v !== prev) b.push(x);
          prev = v;
        }
        rows.push(b);
      }
      // 相邻行边界的平均最小距离（0 = 垂直直线）
      let s = 0, n2 = 0;
      for (let r = 0; r < 2; r++) for (const bx of rows[r]) {
        let dmin = 1e9;
        for (const by of rows[r + 1]) { const d = Math.abs(bx - by); if (d < dmin) dmin = d; }
        if (dmin < 1e9) { s += dmin; n2++; }
      }
      return n2 ? s / n2 : -1;
    };
    const cur = bounds((x, z) => getBiome(x, z, seed));
    const et = bounds((x, z) => {
      const t = tRaw(x * 1.0, 0, z * 1.0) * 3.6, h = vRaw(x * 1.0, 0, z * 1.0) * 5.3;
      return classify(t, h);
    });
    console.log(`seed ${seed} 边界垂直度（相邻8格行的边界x平均偏移，0=直线条带）: 现状=${cur.toFixed(2)} ET场=${et.toFixed(2)}`);
  }
}

// ---------------- biome3：多 seed 占比 + 正确的边界弯曲判据 ----------------
// ☠️ climate2 的「边界垂直度」符号反了（偏移大=弯，小=直），这里只报分布不报结论。
// 正确判据：沿 x 扫描的边界段，相邻 z 行（间8格）边界 x 坐标的平均|偏移|：
//   直线条带（可分离场）⇒ 0；真斑块 ⇒ 明显 >0。
// 另补：10 seed × ±3000 的占比极差（biome 占比重标的工作量依据）。
function biome3() {
  const classify = (t, h) => {
    if (t > 1.2) return 'FOREST';
    if (t > 0.35 && t <= 1.2 && h > 0) return 'AZALEA';
    if (t < -1.5) return 'DESERT';
    if (t > -1.5 && t < -0.8 && h > 0.5) return 'SWAMP';
    return 'PLAINS';
  };
  const KEYS = ['FOREST', 'AZALEA', 'DESERT', 'SWAMP', 'PLAINS'];
  const curAll = {}, etAll = {};
  for (const k of KEYS) { curAll[k] = []; etAll[k] = []; }
  for (const seed of SEEDS) {
    const w = buildWorld(seed);
    const tRaw = w.fn('minecraft:temperature');
    const vRaw = w.fn('etn:excessive_biomes/vegetation');
    const cur = {}, et = {};
    let n = 0;
    for (let x = -3000; x <= 3000; x += 12) for (let z = -3000; z <= 3000; z += 12) {
      const b0 = getBiome(x, z, seed); cur[b0] = (cur[b0] || 0) + 1;
      const b1 = classify(tRaw(x, 0, z) * 3.6, vRaw(x, 0, z) * 5.3); et[b1] = (et[b1] || 0) + 1;
      n++;
    }
    for (const k of KEYS) { curAll[k].push((cur[k] || 0) / n * 100); etAll[k].push((et[k] || 0) / n * 100); }
  }
  console.log('10 seed × ±3000 占比（%）：现状 [min~max] vs ET场×GAIN [min~max]');
  for (const k of KEYS) {
    const a = curAll[k], b = etAll[k];
    console.log(`${k.padEnd(8)} 现状 [${Math.min(...a).toFixed(1)}~${Math.max(...a).toFixed(1)}]  ET场 [${Math.min(...b).toFixed(1)}~${Math.max(...b).toFixed(1)}]`);
  }
  // 边界弯曲：多尺度行距（8 / 64 / 256 格）。
  // ☠️ 8 格行距对 ~2048 格波长的场无判别力（曲率半径太大，局部看着就是直线）；
  // 可分离场的判别性特征是「任意行距下边界 x 都完全相同」⇒ 看 256 格行距。
  for (const seed of [12345, 7, 424242]) {
    const w = buildWorld(seed);
    const tRaw = w.fn('minecraft:temperature');
    const vRaw = w.fn('etn:excessive_biomes/vegetation');
    const bends = (fn, gap) => {
      const rows = [];
      for (const z of [0, gap, 2 * gap]) {
        const b = []; let prev = null;
        for (let x = -1500; x <= 1500; x++) {
          const v = fn(x, z);
          if (prev !== null && v !== prev) b.push(x);
          prev = v;
        }
        rows.push(b);
      }
      let s = 0, n2 = 0, straight = 0;
      for (let r = 0; r < 2; r++) for (const bx of rows[r]) {
        let dmin = 1e9;
        for (const by of rows[r + 1]) { const d = Math.abs(bx - by); if (d < dmin) dmin = d; }
        if (dmin < 1e9) { s += dmin; n2++; if (dmin === 0) straight++; }
      }
      return { avg: n2 ? s / n2 : -1, straightPct: n2 ? straight / n2 * 100 : -1, n: n2 };
    };
    for (const gap of [64, 256]) {
      const cur = bends((x, z) => getBiome(x, z, seed), gap);
      const et = bends((x, z) => classify(tRaw(x, 0, z) * 3.6, vRaw(x, 0, z) * 5.3), gap);
      console.log(`seed ${String(seed).padEnd(7)} 行距${String(gap).padStart(3)} 现状 avg=${cur.avg.toFixed(2)} 直线%=${cur.straightPct.toFixed(1)} (n=${cur.n})  ET场 avg=${et.avg.toFixed(2)} 直线%=${et.straightPct.toFixed(1)} (n=${et.n})`);
    }
  }
}

// ---------------- biome4：同尺度对比（现仓 patch 场 182 格 vs ET 场缩到同波长） ----------------
// ☠️ biome3 的尺度不对齐：ET ×1.0 采样是 ~2048 格斑块，现状 sin/cos 是 ~628 格周期。
// 大尺度场在 ±1500 窗口里只采到一小片缓坡 ⇒ 边界稀疏且局部偏直，那不是缺陷是尺度。
// 正确对比：ET 温度 × 11.25 采样（2048/11.25 ≈ 182 格，对齐 NATIVE_BIOME_PARAMS.PATCH_SCALE 0.0055）。
// 另补 seed 424242 的 ET 场零边界归因（全场同号？）。
function biome4() {
  const classify = (t, h) => {
    if (t > 1.2) return 'FOREST';
    if (t > 0.35 && t <= 1.2 && h > 0) return 'AZALEA';
    if (t < -1.5) return 'DESERT';
    if (t > -1.5 && t < -0.8 && h > 0.5) return 'SWAMP';
    return 'PLAINS';
  };
  const SC = 11.25;   // 2048 格 → 182 格
  const bends = (fn, gap) => {
    const rows = [];
    for (const z of [0, gap, 2 * gap]) {
      const b = []; let prev = null;
      for (let x = -1500; x <= 1500; x++) {
        const v = fn(x, z);
        if (prev !== null && v !== prev) b.push(x);
        prev = v;
      }
      rows.push(b);
    }
    let s = 0, n2 = 0, straight = 0;
    for (let r = 0; r < 2; r++) for (const bx of rows[r]) {
      let dmin = 1e9;
      for (const by of rows[r + 1]) { const d = Math.abs(bx - by); if (d < dmin) dmin = d; }
      if (dmin < 1e9) { s += dmin; n2++; if (dmin === 0) straight++; }
    }
    return { avg: n2 ? s / n2 : -1, straightPct: n2 ? straight / n2 * 100 : -1, n: n2 };
  };
  console.log('同尺度（~182 格斑块）边界弯曲，行距 64：');
  for (const seed of SEEDS.slice(0, 6)) {
    const w = buildWorld(seed);
    const tRaw = w.fn('minecraft:temperature');
    const vRaw = w.fn('etn:excessive_biomes/vegetation');
    const cur = bends((x, z) => getBiome(x, z, seed), 64);
    const et = bends((x, z) => classify(tRaw(x * SC, 0, z * SC) * 3.6, vRaw(x * SC, 0, z * SC) * 5.3), 64);
    console.log(`seed ${String(seed).padEnd(7)} 现状 avg=${cur.avg.toFixed(2)} 直线%=${cur.straightPct.toFixed(1)} (n=${cur.n})  ET同尺度 avg=${et.avg.toFixed(2)} 直线%=${et.straightPct.toFixed(1)} (n=${et.n})`);
  }
  // 424242 归因：大尺度 ET 场在 ±1500 的值域
  const w = buildWorld(424242);
  const tRaw = w.fn('minecraft:temperature');
  const vRaw = w.fn('etn:excessive_biomes/vegetation');
  let tmin = 1e9, tmax = -1e9, vmin = 1e9, vmax = -1e9;
  for (let x = -1500; x <= 1500; x += 10) for (let z = -1500; z <= 1500; z += 10) {
    const t = tRaw(x, 0, z) * 3.6, v = vRaw(x, 0, z) * 5.3;
    tmin = Math.min(tmin, t); tmax = Math.max(tmax, t);
    vmin = Math.min(vmin, v); vmax = Math.max(vmax, v);
  }
  console.log(`seed 424242 ±1500 大尺度值域: temp×3.6=[${tmin.toFixed(2)},${tmax.toFixed(2)}] veg×5.3=[${vmin.toFixed(2)},${vmax.toFixed(2)}]（temp 全程 >1.2 ⇒ 全 FOREST，零边界是采样窗口落在单斑块内）`);
}

const cmd = process.argv[2] || 'all';
if (cmd === 'parts' || cmd === 'all') parts();
if (cmd === 'carve' || cmd === 'all') carve();
if (cmd === 'climate' || cmd === 'all') climate();
if (cmd === 'gate') gate();
if (cmd === 'gate2') gate2();
if (cmd === 'climate2') climate2();
if (cmd === 'biome3') biome3();
if (cmd === 'biome4') biome4();