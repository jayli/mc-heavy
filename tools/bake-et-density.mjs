// tools/bake-et-density.mjs — 把 Epic-Terrain 的 offset DF 子树烘成 JS 常量
//
// 用法：node tools/bake-et-density.mjs
// 产物：src/gen/et-density-data.js（40 个 DF 节点 + 7 个噪声参数表 + 指纹）
//
// **烘焙 = 数据格式转换**：把上游 JSON 的 density_function 子树转成离线 JS 常量，
// 不产生新美术资源、不改变任何数值语义。
//
// 为什么要烘而不是运行时读 JSON：
//   · Worker 同构层不得 fetch（红线 8/10）；
//   · 手写 40 个节点会引入转录错误（调研期已踩过 octave 索引序的坑）。
//
// ⚠️ 只取 `minecraft:overworld/offset` 的引用闭包 —— 不含洞穴/3D 项（本仓不迁）。
// ⚠️ 上游路径可用 ET_ROOT 覆盖；默认 ~/ttt/mc/Epic-Terrain/versions/1.19.2-1.19.4。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const ROOT = process.env.ET_ROOT
  || path.join(os.homedir(), 'ttt/mc/Epic-Terrain/versions/1.19.2-1.19.4');
const ENTRY = 'minecraft:overworld/offset';
const OUT = path.resolve('src/gen/et-density-data.js');

const read = (ref, kind) => {
  const [ns, rest] = ref.split(':');
  const p = path.join(ROOT, 'data', ns, 'worldgen', kind, `${rest}.json`);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
};

const dfs = new Map();
const noises = new Map();
const missing = new Set();

function walk(o) {
  if (typeof o === 'string') {
    if (!o.includes(':') || dfs.has(o)) return;
    const d = read(o, 'density_function');
    if (!d) {
      const n = read(o, 'noise');
      if (n) noises.set(o, n); else missing.add(o);
      return;
    }
    dfs.set(o, d);
    walk(d);
    return;
  }
  if (Array.isArray(o)) { o.forEach(walk); return; }
  if (o && typeof o === 'object') {
    if (typeof o.noise === 'string') {
      const n = read(o.noise, 'noise');
      if (n) noises.set(o.noise, n); else missing.add(o.noise);
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'type') walk(v);
  }
}

const root = read(ENTRY, 'density_function');
if (!root) {
  console.error(`[bake-et] ✗ 找不到入口 ${ENTRY}（上游路径 ${ROOT}）`);
  process.exit(1);
}
dfs.set(ENTRY, root);
walk(root);

// ⚠️ shift_x / shift_z 是 vanilla 内置 DF（包里没有），et-terrain.js 用
// `minecraft:offset` 噪声近似它们。那个噪声**不在 offset 闭包里**（它是位移场自己的），
// 故必须显式补进产物 —— 否则运行时报「缺噪声参数 minecraft:offset」。
const SHIFT_NOISE = 'minecraft:offset';
if (!noises.has(SHIFT_NOISE)) {
  const n = read(SHIFT_NOISE, 'noise');
  if (!n) {
    console.error(`[bake-et] ✗ 找不到域扭曲噪声 ${SHIFT_NOISE}`);
    process.exit(1);
  }
  noises.set(SHIFT_NOISE, n);
}

// vanilla 内置、包里没有的引用：只允许 shift_x/shift_z（域扭曲，用 offset 噪声近似）
const ALLOWED_MISSING = new Set(['minecraft:shift_x', 'minecraft:shift_z']);
const unexpected = [...missing].filter((m) => !ALLOWED_MISSING.has(m));
if (unexpected.length) {
  console.error(`[bake-et] ✗ 闭包里有未预期的缺失引用（说明取到了 3D/洞穴项）：${unexpected.join(', ')}`);
  process.exit(1);
}

// 2D 判据：闭包内不得有 y 依赖（blend_* 除外，无 legacy blend 时恒等）
const Y_TYPES = new Set(['y_clamped_gradient', 'interpolated', 'quarter_negative', 'half_negative', 'squeeze']);
const yHits = [];
(function scan(o, trail) {
  if (typeof o === 'string') { const d = dfs.get(o); if (d) scan(d, o); return; }
  if (Array.isArray(o)) { o.forEach((v) => scan(v, trail)); return; }
  if (o && typeof o === 'object') {
    const t = (o.type || '').replace('minecraft:', '');
    if (Y_TYPES.has(t)) yHits.push(`${t}@${trail}`);
    if (['noise', 'shifted_noise'].includes(t) && o.y_scale !== 0) yHits.push(`y_scale=${o.y_scale}@${trail}`);
    for (const [k, v] of Object.entries(o)) if (k !== 'type') scan(v, trail);
  }
})(root, ENTRY);
if (yHits.length) {
  console.error(`[bake-et] ✗ offset 子树含 y 依赖（不可迁）：${yHits.join(', ')}`);
  process.exit(1);
}

const payload = {
  entry: ENTRY,
  dfs: Object.fromEntries([...dfs].sort(([a], [b]) => a.localeCompare(b))),
  noises: Object.fromEntries([...noises].sort(([a], [b]) => a.localeCompare(b))),
};
const json = JSON.stringify(payload);
const sha = crypto.createHash('sha256').update(json).digest('hex').slice(0, 16);

const banner = `// src/gen/et-density-data.js — 【生成物，不要手改】
// 由 \`node tools/bake-et-density.mjs\` 从 Epic-Terrain（MIT）@ 1.19.2-1.19.4 烘出。
// 内容 = ${ENTRY} 的引用闭包：${dfs.size} 个 DF 节点 + ${noises.size} 个噪声参数表。
// 指纹 ${sha}（check:data 用它抓过期）。
//
// ⚠️ 只含 offset 子树（纯 2D），**不含洞穴/3D 项** —— 那些本仓不迁。
// ⚠️ 缺失引用只有 ${[...missing].sort().join(' / ')}（vanilla 域扭曲位移，
//    由 et-terrain.js 用 offset 噪声近似，见该文件注释）。
// Worker 同构层：无 DOM、无 three、无 fetch。
`;

fs.writeFileSync(OUT, `${banner}\nexport const ET_DENSITY_FINGERPRINT = '${sha}';\n\nexport const ET_DENSITY = ${JSON.stringify(payload, null, 1)};\n`);
console.log(`[bake-et] ✓ ${dfs.size} DF / ${noises.size} 噪声 → ${path.relative(process.cwd(), OUT)}`);
console.log(`[bake-et]   指纹 ${sha}；缺失引用（已白名单）：${[...missing].sort().join(', ')}`);