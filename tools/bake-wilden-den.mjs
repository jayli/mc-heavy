// tools/bake-wilden-den.mjs — Wilden Den：两片 NBT 离线合体 → 结构 JSON
//
// 用法：npm run wilden                烘焙
//       npm run wilden -- --census    只合体 + 普查 + 断言，不写产物
//
// ## 为什么是「离线合体」而不是运行时 jigsaw
// 上游 Ars Nouveau 用 jigsaw 拼 bottom + top。本结构只有两片、偏移固定，
// 故照废弃堡垒/大竞技场的「固定偏移拼合」手法离线定版（spec N5）。
//
// ☠️ **偏移 (0,5,0) 来自 jigsaw 实测**（不是估的）：
//   bottom jigsaw `(10,5,5)` up_north / top jigsaw `(10,0,5)` down_north
//   ⇒ top 的 y=0 与 bottom 的 y=5 **共面重合**。改成 [0,6,0] 会多出一层缝。
//
// ☠️ **层序是载荷性的**：必须**先完整合并**（top 覆盖共面层）**再按 DROP 丢弃**。
//   反之（先丢弃再合并）会让 top 的 cave_vines「让位」给已被它覆盖掉的 bottom
//   mud/chest ⇒ 多出 3 格（实测 8867 vs 8864）。本脚本用两遍 pass 显式保证这个顺序。
//
// ☠️ **`minecraft:grass` → `short_grass`**（1.20.3+ 改名）：本仓 `grass` 是草方块，
//   照名字直译会把 140 格短草变成实心土块。映射表在指纹模块（唯一权威）。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { NbtReader } from './nbt-reader.mjs';
import {
  WILDEN_DEN_SOURCE_DIR, WILDEN_DEN_PIECES, WILDEN_DEN_ASSEMBLE,
  WILDEN_DEN_BLOCK_MAP, WILDEN_DEN_DROP, WILDEN_DEN_METRICS, WILDEN_DEN_FLOOR_ROW,
  WILDEN_DEN_JSON, WILDEN_DEN_META, wildenDenInputFingerprint, FACING_TO_ORIENT,
} from './wilden-den-fingerprint.mjs';
import { WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z } from '../src/gen/structures/wilden-den-data.js';

const STRIDE = 5;
const isAir = (n) => n === 'minecraft:air' || /_air$/.test(n);

/** 读一片 NBT（gz 或未压缩都认） */
function readPiece(file) {
  const raw = fs.readFileSync(path.join(WILDEN_DEN_SOURCE_DIR, file));
  let buf = raw;
  try { buf = gunzipSync(raw); } catch { /* 未压缩 */ }
  const r = new NbtReader(buf);
  r.u1(); r.str();
  const n = r.payload(10);
  return {
    size: n.size,
    entries: (n.blocks || []).map((b) => ({
      pos: b.pos,
      name: n.palette[b.state].Name,
      props: n.palette[b.state].Properties || null,
    })),
  };
}

/**
 * vine 朝向：取第一个 `true` 的面 → FACING_TO_ORIENT（唯一权威在金字塔侧）。
 *
 * 上游 491 格有 25 种面组合，本仓 vine 只 4 朝向 ⇒ 单面 414 格无损、
 * 多面 77 格退化成单面（spec §5.3 已明示接受）。
 */
function vineOrient(props) {
  if (!props) return 0;
  for (const f of ['west', 'south', 'east', 'north']) {
    if (props[f] === 'true') return FACING_TO_ORIENT[f];
  }
  return 0;
}

/**
 * 合体：pass 1 按偏移完整合并（top 覆盖），pass 2 才映射 + 丢弃。
 * @returns {{cells:Map<string,{block:string,meta:number}>, overwritten:number, stats:object}}
 */
function assemble() {
  const [botFile, topFile] = WILDEN_DEN_PIECES;
  const bot = readPiece(botFile);
  const top = readPiece(topFile);
  const [ox, oy, oz] = WILDEN_DEN_ASSEMBLE.topOffset;

  // ---- pass 1：完整合并（含将被丢弃的项 —— 它们要参与覆盖！）----
  const merged = new Map();
  for (const e of bot.entries) {
    if (isAir(e.name)) continue;
    merged.set(`${e.pos[0]},${e.pos[1]},${e.pos[2]}`, e);
  }
  let overwritten = 0;
  for (const e of top.entries) {
    if (isAir(e.name)) continue;
    const k = `${e.pos[0] + ox},${e.pos[1] + oy},${e.pos[2] + oz}`;
    if (merged.has(k)) overwritten++;
    merged.set(k, e);
  }

  // ---- pass 2：映射 + 丢弃 ----
  const drop = new Set(WILDEN_DEN_DROP);
  const cells = new Map();
  const dropped = new Map();
  const unmapped = new Set();
  for (const [k, e] of merged) {
    if (drop.has(e.name)) { dropped.set(e.name, (dropped.get(e.name) || 0) + 1); continue; }
    const to = WILDEN_DEN_BLOCK_MAP[e.name];
    if (!to) { unmapped.add(e.name); continue; }
    cells.set(k, { block: to, meta: to === 'vine' ? vineOrient(e.props) : 0 });
  }
  if (unmapped.size) {
    throw new Error(`[Wilden Den] 未映射的源方块 ${unmapped.size} 种：${[...unmapped].join(', ')}`
      + '（映射表是唯一权威，新增源方块必须显式登记或加入 DROP）');
  }
  return { cells, overwritten, stats: { dropped, botSize: bot.size, topSize: top.size } };
}

/** 普查 + 指标计算（census 与 bake 共用同一份，避免两套口径） */
function measure(cells) {
  const counts = new Map();
  const colMinNy = new Map();
  const vineOrientCounts = {};
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
  for (const [k, c] of cells) {
    const [x, y, z] = k.split(',').map(Number);
    counts.set(c.block, (counts.get(c.block) || 0) + 1);
    if (x < mnx) mnx = x; if (x > mxx) mxx = x;
    if (y < mny) mny = y; if (y > mxy) mxy = y;
    if (z < mnz) mnz = z; if (z > mxz) mxz = z;
    const ck = `${x},${z}`;
    const lo = colMinNy.get(ck);
    if (lo === undefined || y < lo) colMinNy.set(ck, y);
    if (c.block === 'vine') vineOrientCounts[c.meta] = (vineOrientCounts[c.meta] || 0) + 1;
  }
  const colMinNyHist = {};
  for (const lo of colMinNy.values()) {
    const ny = lo - mny + 1;
    colMinNyHist[ny] = (colMinNyHist[ny] || 0) + 1;
  }
  return {
    counts, colMinNy, colMinNyHist, vineOrientCounts,
    bbox: [mnx, mxx, mny, mxy, mnz, mxz],
    W: mxx - mnx + 1, H: mxy - mny + 1, D: mxz - mnz + 1,
  };
}

/** 产物契约断言（与 check:data 同口径，这里先自守一道） */
function assertContract(m, cells, overwritten) {
  const M = WILDEN_DEN_METRICS.wildenDen;
  const fail = [];
  if (cells.size !== M.contentCells) fail.push(`格数 ${cells.size} ≠ ${M.contentCells}（层序反了会得 8867）`);
  if (m.colMinNy.size !== M.columns) fail.push(`列数 ${m.colMinNy.size} ≠ ${M.columns}`);
  if (m.counts.size !== M.paletteSize) fail.push(`palette ${m.counts.size} ≠ ${M.paletteSize}`);
  if (overwritten !== M.overwritten) fail.push(`共面覆盖 ${overwritten} ≠ ${M.overwritten}`);
  if (m.W !== M.width || m.H !== M.height || m.D !== M.depth) {
    fail.push(`bbox ${m.W}×${m.H}×${m.D} ≠ ${M.width}×${M.height}×${M.depth}`);
  }
  for (const [k, v] of Object.entries(M.targetCounts)) {
    const got = m.counts.get(k) || 0;
    if (got !== v) fail.push(`"${k}" 格数 ${got} ≠ 冻结 ${v}`);
  }
  const wantVine = Object.fromEntries(Object.entries(M.vineOrientationCounts).sort());
  const gotVine = Object.fromEntries(Object.entries(m.vineOrientCounts).sort());
  if (JSON.stringify(gotVine) !== JSON.stringify(wantVine)) {
    fail.push(`vine 朝向 ${JSON.stringify(gotVine)} ≠ ${JSON.stringify(wantVine)}`);
  }
  const wantHist = Object.fromEntries(Object.entries(M.colMinNyHist).sort());
  const gotHist = Object.fromEntries(Object.entries(m.colMinNyHist).sort());
  if (JSON.stringify(gotHist) !== JSON.stringify(wantHist)) {
    fail.push(`colMinNy 分布 ${JSON.stringify(gotHist)} ≠ ${JSON.stringify(wantHist)}`);
  }
  // ☠️ 短草撞车：映射成 grass 会让这 140 格变实心土块
  if ((m.counts.get('short_grass') || 0) !== 140) fail.push('short_grass 不是 140 格 —— minecraft:grass 映射错了？');
  for (const d of WILDEN_DEN_DROP) {
    const short = d.split(':')[1];
    if (m.counts.has(short)) fail.push(`丢弃项 "${short}" 竟在产物里`);
  }
  if (m.counts.has('air')) fail.push('产物含 air —— 本结构无地下内腔，不该写空气格');
  return fail;
}

function census() {
  const { cells, overwritten, stats } = assemble();
  const m = measure(cells);
  console.log(`两片：bottom ${stats.botSize.join('×')} / top ${stats.topSize.join('×')}`);
  console.log(`合体偏移 ${JSON.stringify(WILDEN_DEN_ASSEMBLE.topOffset)}，共面覆盖 ${overwritten} 格`);
  console.log(`产物 ${cells.size} 格 / ${m.colMinNy.size} 列 / palette ${m.counts.size} 种 / bbox ${m.W}×${m.H}×${m.D}`);
  console.log('逐目标格数：');
  for (const [k, v] of [...m.counts].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
  console.log(`丢弃 ${stats.dropped.size} 种 / ${[...stats.dropped.values()].reduce((a, b) => a + b, 0)} 格：`);
  for (const [k, v] of [...stats.dropped].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
  console.log(`vine 朝向：${JSON.stringify(m.vineOrientCounts)}`);
  console.log(`colMinNy 分布：${JSON.stringify(m.colMinNyHist)}`);
  const fail = assertContract(m, cells, overwritten);
  if (fail.length) {
    console.log(`\n✗ ${fail.length} 项与冻结指标不符：`);
    for (const f of fail) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else console.log('\n✓ 全部与 WILDEN_DEN_METRICS 一致');
  return { cells, m, overwritten, fail };
}

function bake() {
  const { cells, m, overwritten, fail } = census();
  if (fail.length) { console.log('\n✗ 契约不符，不写盘'); process.exitCode = 1; return; }
  const [mnx, , mny, , mnz] = m.bbox;
  const palette = [];
  const paletteIndex = new Map();
  const blocks = [];
  // 按 y→z→x 排序保证 palette 首次出现顺序确定（红线 2：跨机确定性）
  const sorted = [...cells.entries()].sort((a, b) => {
    const [ax, ay, az] = a[0].split(',').map(Number);
    const [bx, by, bz] = b[0].split(',').map(Number);
    return ay - by || az - bz || ax - bx;
  });
  for (const [k, c] of sorted) {
    const [x, y, z] = k.split(',').map(Number);
    let tpi = paletteIndex.get(c.block);
    if (tpi === undefined) { tpi = palette.length; palette.push(c.block); paletteIndex.set(c.block, tpi); }
    blocks.push(x - mnx - WILDEN_DEN_HALF_X, y - mny + 1, z - mnz - WILDEN_DEN_HALF_Z, tpi, c.meta);
  }
  const json = { version: 1, stride: STRIDE, floorRow: WILDEN_DEN_FLOOR_ROW, palette, blocks };
  const fp = wildenDenInputFingerprint();
  const meta = {
    version: 1,
    width: m.W, height: m.H, depth: m.D,
    blocks: cells.size,
    columns: m.colMinNy.size,
    floorRow: WILDEN_DEN_FLOOR_ROW,
    airCells: 0,
    paletteSize: palette.length,
    overwritten,
    targetCounts: Object.fromEntries([...m.counts].sort((a, b) => b[1] - a[1])),
    vineOrientationCounts: m.vineOrientCounts,
    colMinNyHist: m.colMinNyHist,
    origin: { minY: mny },
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(WILDEN_DEN_JSON), { recursive: true });
  fs.writeFileSync(WILDEN_DEN_JSON, JSON.stringify(json));
  fs.writeFileSync(WILDEN_DEN_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(WILDEN_DEN_JSON).size / 1024).toFixed(1);
  console.log(`\nWilden Den JSON ${kb} KB，${cells.size} 格，${m.W}×${m.H}×${m.D}，floorRow ${WILDEN_DEN_FLOOR_ROW}`);
  console.log(`指纹 ${fp.input}`);
}

if (process.argv.includes('--census')) census();
else bake();