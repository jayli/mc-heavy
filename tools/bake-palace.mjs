// tools/bake-palace.mjs — 宫殿（用户提供 `.schem`）→ 结构 JSON
//
// 用法：npm run palace                  烘焙 → assets/structures/palace.json + .meta.json
//       npm run palace -- --census     只解析 + 普查 + 对照冻结指标，不写产物
//
// ## 源格式
// Sponge Schematic v3（gzip + NBT），MC 1.21.1：
//   · `Blocks.Palette` 是 compound（blockstate 串 → 索引）；
//   · `Blocks.Data` 是 **varint 编码**的 paletted 字节流（1 字节/格，非定长）；
//   · 轴序 y-major：`index = (y * Length + z) * Width + x`；
//   · 只取 **y≥2**（建筑本体；y=0~1 是泥土/草方块地台模板与少量地下机关，不引入）。
//
// ## 方案 2（用户 2026-12-16 裁定）
// 主体材质 + 常见装饰真烘，冷门机关（红石/告示牌/旗帜/头颅/蛋糕/蛋/竹子/蜡烛/隐形 light/
// 栅栏门）丢弃或映射到既有方块。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { NbtReader } from './nbt-reader.mjs';
import {
  PALACE_SOURCE_DIR, PALACE_SOURCE_FILE, PALACE_JSON, PALACE_META,
  PALACE_ORIGIN_X, PALACE_ORIGIN_Z,
  PALACE_LOCAL_MIN_X, PALACE_LOCAL_MAX_X, PALACE_LOCAL_MIN_Z, PALACE_LOCAL_MAX_Z,
  PALACE_FLOOR_ROW, PALACE_HEIGHT, PALACE_DROP, PALACE_VARIANTS,
  classifySourceBlock, palaceInputFingerprint, PALACE_METRICS,
} from './palace-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');
const STRIDE = 5;
const MIN_SOURCE_Y = 2; // 只取建筑本体（y=0~1 是地台模板，不引入）

function parseState(raw) {
  const m = /^([^\[]+)(?:\[(.*)\])?$/.exec(raw);
  if (!m) throw new Error(`[宫殿] 无法解析 palette 条目：${raw}`);
  const props = {};
  if (m[2]) {
    for (const kv of m[2].split(',')) {
      const [k, v] = kv.split('=');
      props[k] = v;
    }
  }
  return { name: m[1].replace(/^minecraft:/, ''), props };
}

/** 解码 varint 流（Blocks.Data）→ palette 索引数组 */
function decodeVarints(bytes, expected) {
  const out = new Uint32Array(expected);
  let p = 0, n = 0;
  while (p < bytes.length) {
    let v = 0, shift = 0;
    for (;;) {
      if (p >= bytes.length) throw new Error(`[宫殿] varint 流被截断 @${p}`);
      const b = bytes[p++];
      v |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 35) throw new Error(`[宫殿] varint 过长 @${p}`);
    }
    if (n >= expected) throw new Error(`[宫殿] varint 解码超过期望格数 ${expected}`);
    out[n++] = v;
  }
  if (n !== expected) throw new Error(`[宫殿] varint 解码格数 ${n} ≠ ${expected}`);
  return out;
}

function readSchem() {
  const file = path.join(PALACE_SOURCE_DIR, PALACE_SOURCE_FILE);
  const raw = gunzipSync(fs.readFileSync(file));
  const r = new NbtReader(raw);
  r.u1();
  r.str();
  return r.payload(10).Schematic;
}

function build() {
  const s = readSchem();
  const W = s.Width, H = s.Height, L = s.Length;
  if (s.Version !== 3) throw new Error(`[宫殿] Sponge 版本 ${s.Version} ≠ 3`);
  const P = s.Blocks.Palette, D = s.Blocks.Data;
  if (!P || !D) throw new Error('[宫殿] 缺少 Blocks.Palette 或 Blocks.Data');
  const paletteByIndex = new Map();
  for (const [k, v] of Object.entries(P)) paletteByIndex.set(v, parseState(k));
  const airIdx = [...paletteByIndex.entries()].find(([, e]) => e.name === 'air')?.[0];
  if (airIdx === undefined) throw new Error('[宫殿] palette 无 air 项');
  const idx = decodeVarints(D, W * H * L);

  const cells = [];
  let dropped = 0, minY = Infinity, maxY = -Infinity;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let y = MIN_SOURCE_Y; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        const pi = idx[(y * L + z) * W + x];
        const entry = paletteByIndex.get(pi);
        if (!entry || pi === airIdx) continue;
        let target;
        try {
          target = classifySourceBlock(entry.name, entry.props);
        } catch (e) {
          throw new Error(`${e.message} @ (${x},${y},${z})`);
        }
        if (target === null) { dropped++; continue; }
        const lx = x - PALACE_ORIGIN_X, lz = z - PALACE_ORIGIN_Z;
        const ny = y - MIN_SOURCE_Y + 1; // y=2 → ny=1
        if (lx < minX) minX = lx; if (lx > maxX) maxX = lx;
        if (lz < minZ) minZ = lz; if (lz > maxZ) maxZ = lz;
        if (ny < minY) minY = ny; if (ny > maxY) maxY = ny;
        cells.push({ x: lx, y: ny, z: lz, block: target.block, meta: target.meta });
      }
    }
  }
  if (!cells.length) throw new Error('[宫殿] 解析后内容为 0 格');
  if (minY !== 1) throw new Error(`[宫殿] 归一化最低 y=${minY} ≠ 1`);
  const height = maxY - minY + 1;
  if (height !== PALACE_HEIGHT) throw new Error(`[宫殿] 高度 ${height} ≠ 冻结 ${PALACE_HEIGHT}`);

  // ---- 指标 ----
  const byType = new Map();
  const colMinNy = new Map();
  const stairDown = new Map(), stairUp = new Map(), paneMask = new Map(), wallMask = new Map();
  const fenceMask = new Map(), trapMeta = new Map(), lanternMeta = new Map(), chainMeta = new Map();
  const chestOrient = new Map(), doorOrient = new Map();
  for (const c of cells) {
    byType.set(c.block, (byType.get(c.block) || 0) + 1);
    const ck = `${c.x},${c.z}`;
    if (!colMinNy.has(ck) || c.y < colMinNy.get(ck)) colMinNy.set(ck, c.y);
    if (c.block.endsWith('_step')) stairDown.set(c.meta, (stairDown.get(c.meta) || 0) + 1);
    if (c.block.endsWith('_step_updown')) stairUp.set(c.meta, (stairUp.get(c.meta) || 0) + 1);
    if (c.block.endsWith('_pane')) paneMask.set((c.meta >> 2) & 15, (paneMask.get((c.meta >> 2) & 15) || 0) + 1);
    if (c.block.endsWith('_wall')) wallMask.set((c.meta >> 2) & 15, (wallMask.get((c.meta >> 2) & 15) || 0) + 1);
    if (c.block.endsWith('_fence')) fenceMask.set((c.meta >> 2) & 15, (fenceMask.get((c.meta >> 2) & 15) || 0) + 1);
    if (c.block.endsWith('_trapdoor')) trapMeta.set(c.meta, (trapMeta.get(c.meta) || 0) + 1);
    if (c.block === 'lantern') lanternMeta.set(c.meta, (lanternMeta.get(c.meta) || 0) + 1);
    if (c.block === 'chain') chainMeta.set(c.meta, (chainMeta.get(c.meta) || 0) + 1);
    if (c.block === 'chest') chestOrient.set(c.meta, (chestOrient.get(c.meta) || 0) + 1);
    if (c.block.endsWith('_door')) doorOrient.set(c.meta, (doorOrient.get(c.meta) || 0) + 1);
  }
  const obj = (m) => Object.fromEntries([...m.entries()].sort((a, b) => a[0] - b[0]));
  const gotCounts = obj(byType);
  const gotStairDown = obj(stairDown), gotStairUp = obj(stairUp);
  const gotPane = obj(paneMask), gotWall = obj(wallMask), gotFence = obj(fenceMask);
  const gotTrap = obj(trapMeta), gotLantern = obj(lanternMeta), gotChain = obj(chainMeta);
  const gotChest = obj(chestOrient), gotDoor = obj(doorOrient);
  const gotColMinNy = obj([...colMinNy.values()].reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map()));
  const palette = [...new Set(cells.map((c) => c.block))];

  console.log(`[宫殿] 源 ${W}×${H}×${L} / palette ${paletteByIndex.size} 项 → 保留 ${cells.length} 格 / ${colMinNy.size} 列 / ${palette.length} 种方块 / 丢弃 ${dropped}`);
  console.log(`  bbox ${maxX - minX + 1}×${height}×${maxZ - minZ + 1} / 本地区间 x[${minX},${maxX}] z[${minZ},${maxZ}] / floorRow ${PALACE_FLOOR_ROW}`);
  console.log('  targetCounts:', JSON.stringify(gotCounts));
  console.log('  stair bottom:', JSON.stringify(gotStairDown), 'top:', JSON.stringify(gotStairUp));
  console.log('  paneMask:', JSON.stringify(gotPane), 'wallMask:', JSON.stringify(gotWall), 'fenceMask:', JSON.stringify(gotFence));
  console.log('  trapdoorMeta:', JSON.stringify(gotTrap), 'lanternMeta:', JSON.stringify(gotLantern), 'chainMeta:', JSON.stringify(gotChain));
  console.log('  chestOrient:', JSON.stringify(gotChest), 'doorOrient:', JSON.stringify(gotDoor));
  console.log('  colMinNyHist:', JSON.stringify(gotColMinNy));

  if (CENSUS) {
    // 打印样本（供 PALACE_METRICS.stairSamples / trapdoorSamples）
    const samples = [];
    for (const c of cells) {
      if (!c.block.endsWith('_step') && !c.block.endsWith('_step_updown')) continue;
      if (samples.some((s) => s.block === c.block && s.meta === c.meta)) continue;
      samples.push({ x: c.x, y: c.y, z: c.z, block: c.block, meta: c.meta });
      if (samples.length >= 8) break;
    }
    console.log('  stairSamples:', JSON.stringify(samples));
    const tSamples = [];
    for (const c of cells) {
      if (!c.block.endsWith('_trapdoor')) continue;
      if (tSamples.some((s) => s.meta === c.meta)) continue;
      tSamples.push({ x: c.x, y: c.y, z: c.z, block: c.block, meta: c.meta });
      if (tSamples.length >= 8) break;
    }
    console.log('  trapdoorSamples:', JSON.stringify(tSamples));
    console.log('\n（--census：未写盘）');
    return;
  }

  // ---- 与冻结指标对账 ----
  const M = PALACE_METRICS.palace;
  const problems = [];
  const canon = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))));
  const eq = (a, b) => canon(a) === canon(b);
  if (cells.length !== M.contentCells) problems.push(`格数 ${cells.length} ≠ 冻结 ${M.contentCells}`);
  if (colMinNy.size !== M.columns) problems.push(`列数 ${colMinNy.size} ≠ 冻结 ${M.columns}`);
  if (palette.length !== M.paletteSize) problems.push(`palette ${palette.length} ≠ 冻结 ${M.paletteSize}`);
  if (dropped !== M.droppedCells) problems.push(`丢弃 ${dropped} ≠ 冻结 ${M.droppedCells}`);
  if (height !== M.height) problems.push(`高度 ${height} ≠ 冻结 ${M.height}`);
  if (maxX - minX + 1 !== M.width || maxZ - minZ + 1 !== M.depth) problems.push(`bbox 尺寸不符`);
  if (minX !== PALACE_LOCAL_MIN_X || maxX !== PALACE_LOCAL_MAX_X
      || minZ !== PALACE_LOCAL_MIN_Z || maxZ !== PALACE_LOCAL_MAX_Z) problems.push(`本地区间不符`);
  if (!eq(gotCounts, M.targetCounts)) problems.push(`targetCounts 不一致：\n  got ${JSON.stringify(gotCounts)}\n  want ${JSON.stringify(M.targetCounts)}`);
  if (!eq(gotStairDown, M.stairOrientCounts)) problems.push(`stairOrientCounts ${JSON.stringify(gotStairDown)} ≠ ${JSON.stringify(M.stairOrientCounts)}`);
  if (!eq(gotStairUp, M.stairUpdownOrientCounts)) problems.push(`stairUpdownOrientCounts ${JSON.stringify(gotStairUp)} ≠ ${JSON.stringify(M.stairUpdownOrientCounts)}`);
  if (!eq(gotPane, M.paneMaskCounts)) problems.push(`paneMaskCounts 不一致`);
  if (!eq(gotWall, M.wallMaskCounts)) problems.push(`wallMaskCounts 不一致`);
  if (!eq(gotFence, M.fenceMaskCounts)) problems.push(`fenceMaskCounts 不一致`);
  if (!eq(gotTrap, M.trapdoorMetaCounts)) problems.push(`trapdoorMetaCounts 不一致`);
  if (!eq(gotLantern, M.lanternMetaCounts)) problems.push(`lanternMetaCounts 不一致`);
  if (!eq(gotChain, M.chainMetaCounts)) problems.push(`chainMetaCounts 不一致`);
  if (!eq(gotChest, M.chestOrientCounts)) problems.push(`chestOrientCounts 不一致`);
  if (!eq(gotDoor, M.doorOrientCounts)) problems.push(`doorOrientCounts 不一致`);
  if (!eq(gotColMinNy, M.colMinNyHist)) problems.push(`colMinNyHist 不一致`);
  for (const s of M.stairSamples) {
    const got = cells.find((c) => c.x === s.x && c.y === s.y && c.z === s.z);
    if (!got || got.block !== s.block || got.meta !== s.meta) {
      problems.push(`台阶样本 (${s.x},${s.y},${s.z}) 期望 ${s.block} meta=${s.meta}，实得 ${got ? `${got.block} meta=${got.meta}` : '缺失'}`);
    }
  }
  for (const s of M.trapdoorSamples) {
    const got = cells.find((c) => c.x === s.x && c.y === s.y && c.z === s.z);
    if (!got || got.block !== s.block || got.meta !== s.meta) {
      problems.push(`活板门样本 (${s.x},${s.y},${s.z}) 期望 ${s.block} meta=${s.meta}，实得 ${got ? `${got.block} meta=${got.meta}` : '缺失'}`);
    }
  }
  if (problems.length) {
    throw new Error(`[宫殿] 产物与冻结指标不一致：\n - ${problems.join('\n - ')}`);
  }

  // ---- 写产物 ----
  const pal = [];
  const palIdx = new Map();
  for (const c of cells) {
    if (!palIdx.has(c.block)) { palIdx.set(c.block, pal.length); pal.push(c.block); }
  }
  const blocks = [];
  for (const c of cells) blocks.push(c.x, c.y, c.z, palIdx.get(c.block), c.meta);
  const json = { version: 1, stride: STRIDE, floorRow: PALACE_FLOOR_ROW, palette: pal, blocks };
  const fp = palaceInputFingerprint();
  const meta = {
    version: 1,
    source: PALACE_SOURCE_FILE,
    containerSize: [W, H, L],
    contentCells: cells.length,
    columns: colMinNy.size,
    paletteSize: pal.length,
    droppedCells: dropped,
    floorRow: PALACE_FLOOR_ROW,
    height,
    localRange: { minX, maxX, minZ, maxZ },
    targetCounts: gotCounts,
    stairOrientCounts: gotStairDown,
    stairUpdownOrientCounts: gotStairUp,
    paneMaskCounts: gotPane,
    wallMaskCounts: gotWall,
    fenceMaskCounts: gotFence,
    trapdoorMetaCounts: gotTrap,
    lanternMetaCounts: gotLantern,
    chainMetaCounts: gotChain,
    chestOrientCounts: gotChest,
    doorOrientCounts: gotDoor,
    colMinNyHist: gotColMinNy,
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(PALACE_JSON), { recursive: true });
  fs.writeFileSync(PALACE_JSON, JSON.stringify(json));
  fs.writeFileSync(PALACE_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(PALACE_JSON).size / 1024).toFixed(1);
  console.log(`\n✓ 宫殿 JSON ${kb} KB，${cells.length} 格，${maxX - minX + 1}×${height}×${maxZ - minZ + 1}（指纹 ${fp.input}）`);
}

build();
