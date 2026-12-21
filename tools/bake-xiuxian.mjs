// tools/bake-xiuxian.mjs — 修仙山庄（用户提供 `.schem`）→ 结构 JSON
//
// 用法：npm run xiuxian                  烘焙 → assets/structures/xiuxian.json + .meta.json
//       npm run xiuxian -- --census     只解析 + 普查 + 对照冻结指标，不写产物
//
// ## 源格式
// Sponge Schematic v3（gzip + NBT），MC 1.20.2（DataVersion 3465，`青岫玄门 · 太极凌霄`）：
//   · `Blocks.Palette` 是 compound（blockstate 串 → 索引）；
//   · `Blocks.Data` 是 **varint 编码**的 paletted 字节流；
//   · 轴序 y-major：`index = (y * Length + z) * Width + x`；
//   · 只取 **y≥2**（建筑本体；y=0~1 是 195×193 矩形模板地台 + 草/土，不引入）。
//
// ## 1:1 原尺寸复刻（用户 2026-12-21 裁定）
// 不裁切、不降采样、不换比例：153 层 / 183×187 占地**含整座山体全量引入**。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { NbtReader } from './nbt-reader.mjs';
import {
  XIUXIAN_SOURCE_DIR, XIUXIAN_SOURCE_FILE, XIUXIAN_JSON, XIUXIAN_META,
  XIUXIAN_ORIGIN_X, XIUXIAN_ORIGIN_Z,
  XIUXIAN_LOCAL_MIN_X, XIUXIAN_LOCAL_MAX_X, XIUXIAN_LOCAL_MIN_Z, XIUXIAN_LOCAL_MAX_Z,
  XIUXIAN_FLOOR_ROW, XIUXIAN_HEIGHT, XIUXIAN_DROP, XIUXIAN_VARIANTS,
  classifySourceBlock, xiuxianInputFingerprint, XIUXIAN_METRICS, readXiuxianUserFix,
} from './xiuxian-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');
const STRIDE = 5;
const MIN_SOURCE_Y = 2; // 只取建筑本体（y=0~1 是矩形模板地台，不引入）

function parseState(raw) {
  const m = /^([^\[]+)(?:\[(.*)\])?$/.exec(raw);
  if (!m) throw new Error(`[修仙山庄] 无法解析 palette 条目：${raw}`);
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
      if (p >= bytes.length) throw new Error(`[修仙山庄] varint 流被截断 @${p}`);
      const b = bytes[p++];
      v |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 35) throw new Error(`[修仙山庄] varint 过长 @${p}`);
    }
    if (n >= expected) throw new Error(`[修仙山庄] varint 解码超过期望格数 ${expected}`);
    out[n++] = v;
  }
  if (n !== expected) throw new Error(`[修仙山庄] varint 解码格数 ${n} ≠ ${expected}`);
  return out;
}

function readSchem() {
  const file = path.join(XIUXIAN_SOURCE_DIR, XIUXIAN_SOURCE_FILE);
  const raw = gunzipSync(fs.readFileSync(file));
  const r = new NbtReader(raw);
  r.u1();
  r.str();
  return r.payload(10).Schematic;
}

function build() {
  const s = readSchem();
  const W = s.Width, H = s.Height, L = s.Length;
  if (s.Version !== 3) throw new Error(`[修仙山庄] Sponge 版本 ${s.Version} ≠ 3`);
  const P = s.Blocks.Palette, D = s.Blocks.Data;
  if (!P || !D) throw new Error('[修仙山庄] 缺少 Blocks.Palette 或 Blocks.Data');
  const paletteByIndex = new Map();
  for (const [k, v] of Object.entries(P)) paletteByIndex.set(v, parseState(k));
  const airIdx = [...paletteByIndex.entries()].find(([, e]) => e.name === 'air')?.[0];
  if (airIdx === undefined) throw new Error('[修仙山庄] palette 无 air 项');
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
        const lx = x - XIUXIAN_ORIGIN_X, lz = z - XIUXIAN_ORIGIN_Z;
        const ny = y - MIN_SOURCE_Y + 1; // y=2 → ny=1
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
        if (lz < minZ) minZ = lz;
        if (lz > maxZ) maxZ = lz;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
        cells.push({ x: lx, y: ny, z: lz, block: target.block, meta: target.meta });
      }
    }
  }
  if (!cells.length) throw new Error('[修仙山庄] 解析后内容为 0 格');
  if (minY !== 1) throw new Error(`[修仙山庄] 归一化最低 y=${minY} ≠ 1`);

  // ---- 用户修复叠加层（`user-fix.json`，2026-12-21 门）：施加在 schem 单元格归一化之后 ----
  //
  // 2026-12-21 用户进度包（seed 9364676）重装了天桥附近的两格宽门（4 格：dark_oak_door meta 3
  // → spruce_door）。同末地城 `user-fix.json` 先例：叠加层是烘焙输入的一部分，进指纹。
  const overlay = readXiuxianUserFix();
  const cellIndex = new Map();
  cells.forEach((c, i) => cellIndex.set(`${c.x},${c.y},${c.z}`, i));
  let overlaySet = 0, overlayAdded = 0;
  for (const [x, y, z, block, meta] of overlay.set) {
    const key = `${x},${y},${z}`;
    const hit = cellIndex.get(key);
    if (hit === undefined) {
      cells.push({ x, y, z, block, meta });
      cellIndex.set(key, cells.length - 1);
      overlayAdded++;
    } else {
      cells[hit].block = block;
      cells[hit].meta = meta;
    }
    overlaySet++;
  }
  let overlayRemoved = 0;
  for (const [x, y, z] of overlay.remove) {
    const key = `${x},${y},${z}`;
    const hit = cellIndex.get(key);
    // ⚠️ 删除目标必须存在（同末地城口径）：找不到 = 坐标空间算错或叠加层与素材不同步。
    if (hit === undefined) {
      throw new Error(`[修仙山庄] 用户修复叠加层要删除 (${x},${y},${z})，但 schem 里没有这一格 —— 坐标空间不同步`);
    }
    cellIndex.delete(key);
    cells[hit] = null;
    overlayRemoved++;
  }
  if (overlayRemoved > 0) {
    const cleaned = cells.filter(Boolean);
    cells.length = 0;
    // ⚠️ 不能用 `cells.push(...cleaned)`：133 万元展开会 RangeError（Maximum call stack size exceeded）
    for (let i = 0; i < cleaned.length; i++) cells.push(cleaned[i]);
  }
  // 恢复确定性顺序（与 schem 遍历序一致：y → z → x，叠加层新增格不会漂到末尾）
  cells.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);

  const height = maxY - minY + 1;
  if (height !== XIUXIAN_HEIGHT) throw new Error(`[修仙山庄] 高度 ${height} ≠ 冻结 ${XIUXIAN_HEIGHT}`);

  // ---- 指标 ----
  const byType = new Map();
  const colMinNy = new Map();
  const stairDown = new Map(), stairUp = new Map(), paneMask = new Map(), wallMask = new Map();
  const fenceMask = new Map(), lanternMeta = new Map(), chainMeta = new Map();
  const doorOrient = new Map();
  for (const c of cells) {
    byType.set(c.block, (byType.get(c.block) || 0) + 1);
    const ck = `${c.x},${c.z}`;
    if (!colMinNy.has(ck) || c.y < colMinNy.get(ck)) colMinNy.set(ck, c.y);
    if (c.block.endsWith('_step')) stairDown.set(c.meta, (stairDown.get(c.meta) || 0) + 1);
    if (c.block.endsWith('_step_updown')) stairUp.set(c.meta, (stairUp.get(c.meta) || 0) + 1);
    if (c.block.endsWith('_pane')) paneMask.set((c.meta >> 2) & 15, (paneMask.get((c.meta >> 2) & 15) || 0) + 1);
    if (c.block.endsWith('_wall')) wallMask.set((c.meta >> 2) & 15, (wallMask.get((c.meta >> 2) & 15) || 0) + 1);
    if (c.block.endsWith('_fence')) {
      fenceMask.set((c.meta >> 2) & 15, (fenceMask.get((c.meta >> 2) & 15) || 0) + 1);
    }
    if (c.block === 'lantern') lanternMeta.set(c.meta, (lanternMeta.get(c.meta) || 0) + 1);
    if (c.block === 'chain') chainMeta.set(c.meta, (chainMeta.get(c.meta) || 0) + 1);
    if (c.block.endsWith('_door')) doorOrient.set(c.meta, (doorOrient.get(c.meta) || 0) + 1);
  }
  const obj = (m) => Object.fromEntries([...m.entries()].sort((a, b) => a[0] - b[0]));
  const gotCounts = obj(byType);
  const gotStairDown = obj(stairDown), gotStairUp = obj(stairUp);
  const gotPane = obj(paneMask), gotWall = obj(wallMask), gotFence = obj(fenceMask);
  const gotLantern = obj(lanternMeta), gotChain = obj(chainMeta), gotDoor = obj(doorOrient);
  const gotColMinNy = obj([...colMinNy.values()].reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map()));
  const palette = [...new Set(cells.map((c) => c.block))];

  console.log(`[修仙山庄] 源 ${W}×${H}×${L} / palette ${paletteByIndex.size} 项 → 保留 ${cells.length} 格 / ${colMinNy.size} 列 / ${palette.length} 种方块 / 丢弃 ${dropped}`);
  console.log(`  用户修复叠加层：写入 ${overlaySet} 格（其中新增 ${overlayAdded}）/ 删除 ${overlayRemoved} 格`);  console.log(`  bbox ${maxX - minX + 1}×${height}×${maxZ - minZ + 1} / 本地区间 x[${minX},${maxX}] z[${minZ},${maxZ}] / floorRow ${XIUXIAN_FLOOR_ROW}`);
  console.log('  targetCounts:', JSON.stringify(gotCounts));
  console.log('  stair bottom:', JSON.stringify(gotStairDown), 'top:', JSON.stringify(gotStairUp));
  console.log('  paneMask:', JSON.stringify(gotPane), 'wallMask:', JSON.stringify(gotWall), 'fenceMask:', JSON.stringify(gotFence));
  console.log('  lanternMeta:', JSON.stringify(gotLantern), 'chainMeta:', JSON.stringify(gotChain));
  console.log('  doorOrient:', JSON.stringify(gotDoor));
  console.log('  colMinNyHist:', JSON.stringify(gotColMinNy));

  if (CENSUS) {
    const samples = [];
    for (const c of cells) {
      if (!c.block.endsWith('_step') && !c.block.endsWith('_step_updown')) continue;
      if (samples.some((s) => s.block === c.block && s.meta === c.meta)) continue;
      samples.push({ x: c.x, y: c.y, z: c.z, block: c.block, meta: c.meta });
      if (samples.length >= 8) break;
    }
    console.log('  stairSamples:', JSON.stringify(samples));
    console.log('\n（--census：未写盘）');
    return;
  }

  // ---- 与冻结指标对账（首次烘焙指标为空时跳过对账，先写产物 + meta）----
  const M = XIUXIAN_METRICS.xiuxian || {};
  const problems = [];
  const canon = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))));
  const eq = (a, b) => canon(a) === canon(b);
  if (M.contentCells !== undefined && cells.length !== M.contentCells) problems.push(`格数 ${cells.length} ≠ 冻结 ${M.contentCells}`);
  if (M.userFixSetCells !== undefined && overlaySet !== M.userFixSetCells) problems.push(`叠加层 set ${overlaySet} 条 ≠ 冻结 ${M.userFixSetCells}`);
  if (M.userFixRemoveCells !== undefined && overlayRemoved !== M.userFixRemoveCells) problems.push(`叠加层 remove ${overlayRemoved} 条 ≠ 冻结 ${M.userFixRemoveCells}`);
  if (M.columns !== undefined && colMinNy.size !== M.columns) problems.push(`列数 ${colMinNy.size} ≠ 冻结 ${M.columns}`);
  if (M.paletteSize !== undefined && palette.length !== M.paletteSize) problems.push(`palette ${palette.length} ≠ 冻结 ${M.paletteSize}`);
  if (M.droppedCells !== undefined && dropped !== M.droppedCells) problems.push(`丢弃 ${dropped} ≠ 冻结 ${M.droppedCells}`);
  if (M.height !== undefined && height !== M.height) problems.push(`高度 ${height} ≠ 冻结 ${M.height}`);
  if (M.width !== undefined && (maxX - minX + 1 !== M.width || maxZ - minZ + 1 !== M.depth)) problems.push('bbox 尺寸不符');
  if (minX !== XIUXIAN_LOCAL_MIN_X || maxX !== XIUXIAN_LOCAL_MAX_X
      || minZ !== XIUXIAN_LOCAL_MIN_Z || maxZ !== XIUXIAN_LOCAL_MAX_Z) problems.push('本地区间不符');
  if (M.targetCounts && !eq(gotCounts, M.targetCounts)) {
    problems.push(`targetCounts 不一致：\n  got ${JSON.stringify(gotCounts)}\n  want ${JSON.stringify(M.targetCounts)}`);
  }
  if (M.stairOrientCounts && !eq(gotStairDown, M.stairOrientCounts)) problems.push('stairOrientCounts 不一致');
  if (M.stairUpdownOrientCounts && !eq(gotStairUp, M.stairUpdownOrientCounts)) problems.push('stairUpdownOrientCounts 不一致');
  if (M.paneMaskCounts && !eq(gotPane, M.paneMaskCounts)) problems.push('paneMaskCounts 不一致');
  if (M.wallMaskCounts && !eq(gotWall, M.wallMaskCounts)) problems.push('wallMaskCounts 不一致');
  if (M.fenceMaskCounts && !eq(gotFence, M.fenceMaskCounts)) problems.push('fenceMaskCounts 不一致');
  if (M.lanternMetaCounts && !eq(gotLantern, M.lanternMetaCounts)) problems.push('lanternMetaCounts 不一致');
  if (M.chainMetaCounts && !eq(gotChain, M.chainMetaCounts)) problems.push('chainMetaCounts 不一致');
  if (M.doorOrientCounts && !eq(gotDoor, M.doorOrientCounts)) problems.push('doorOrientCounts 不一致');
  if (M.colMinNyHist && !eq(gotColMinNy, M.colMinNyHist)) problems.push('colMinNyHist 不一致');
  if (problems.length) {
    throw new Error(`[修仙山庄] 产物与冻结指标不一致：\n - ${problems.join('\n - ')}`);
  }

  // ---- 写产物 ----
  const pal = [];
  const palIdx = new Map();
  for (const c of cells) {
    if (!palIdx.has(c.block)) { palIdx.set(c.block, pal.length); pal.push(c.block); }
  }
  const blocks = [];
  for (const c of cells) blocks.push(c.x, c.y, c.z, palIdx.get(c.block), c.meta);
  const json = { version: 1, stride: STRIDE, floorRow: XIUXIAN_FLOOR_ROW, palette: pal, blocks };
  const fp = xiuxianInputFingerprint();
  const meta = {
    version: 1,
    source: XIUXIAN_SOURCE_FILE,
    containerSize: [W, H, L],
    contentCells: cells.length,
    columns: colMinNy.size,
    paletteSize: pal.length,
    droppedCells: dropped,
    floorRow: XIUXIAN_FLOOR_ROW,
    height,
    localRange: { minX, maxX, minZ, maxZ },
    targetCounts: gotCounts,
    stairOrientCounts: gotStairDown,
    stairUpdownOrientCounts: gotStairUp,
    paneMaskCounts: gotPane,
    wallMaskCounts: gotWall,
    fenceMaskCounts: gotFence,
    lanternMetaCounts: gotLantern,
    chainMetaCounts: gotChain,
    doorOrientCounts: gotDoor,
    colMinNyHist: gotColMinNy,
    userFix: { set: overlaySet, added: overlayAdded, removed: overlayRemoved, source: 'assets/xiuxian/src/user-fix.json' },
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(XIUXIAN_JSON), { recursive: true });
  fs.writeFileSync(XIUXIAN_JSON, JSON.stringify(json));
  fs.writeFileSync(XIUXIAN_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(XIUXIAN_JSON).size / 1024).toFixed(1);
  console.log(`\n✓ 修仙山庄 JSON ${kb} KB，${cells.length} 格，${maxX - minX + 1}×${height}×${maxZ - minZ + 1}（指纹 ${fp.input}）`);
}

build();
