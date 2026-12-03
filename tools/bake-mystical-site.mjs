// tools/bake-mystical-site.mjs — 神秘祭坛：MineColonies .blueprint → 结构 JSON
//
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §3 / §4.2 / §5
//
// 用法：npm run mysticalsite                烘焙
//       npm run mysticalsite -- --census    只解析 + 普查 + 断言，不写产物
//
// ## 为什么是「烘焙」而不是新美术
// 本脚本只做**数据格式转换**：gzip+NBT 蓝图 → 本仓 stride:5 palette JSON。
// 栅栏复用既有 dark_planks 贴图（实测与上游 dark_oak_planks.png 逐字节相同）⇒ 零新美术。
//
// ## 三条载荷性约束
// ☠️ **轴序 y-major**：`index = (y*sz + z)*sx + x`。调研 §1.2 用 tile_entity 落格判据
//   实测 100.0%（x/z 轴只有 35.8%/40.7%）。写错轴序会让整座建筑螺旋错位。
// ☠️ **每 int 打包 2 个 15 位下标**（高 16 位在前）。体积校验 `ceil(vol/2) === ints`。
// ☠️ **台阶按 half 分流、栅栏按连接位算 meta**：这两类**不走 BLOCK_MAP**。
//   台阶写死一个名字会让 10 格 top 台阶朝向错；栅栏只数 56 格是恒真判据。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  MYSTICAL_SITE_SOURCE_DIR, MYSTICAL_SITE_SOURCE_FILE,
  MYSTICAL_SITE_BLOCK_MAP, MYSTICAL_SITE_STAIR_MAP, MYSTICAL_SITE_DROP,
  MYSTICAL_SITE_METRICS, MYSTICAL_SITE_FLOOR_ROW,
  MYSTICAL_SITE_JSON, MYSTICAL_SITE_META,
  fenceMaskOf, stairOrientOf, mysticalSiteInputFingerprint,
} from './mystical-site-fingerprint.mjs';
import {
  MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX,
} from '../src/gen/structures/mystical-site-data.js';

const STRIDE = 5;

/** 解析未压缩 NBT（tag 1~12）。与调研探针同一实现口径。 */
function parseNbt(buf) {
  let p = 0;
  const str = () => { const n = buf.readUInt16BE(p); p += 2; const s = buf.toString('utf8', p, p + n); p += n; return s; };
  function pl(t) {
    switch (t) {
      case 1: return buf[p++];
      case 2: { const v = buf.readInt16BE(p); p += 2; return v; }
      case 3: { const v = buf.readInt32BE(p); p += 4; return v; }
      case 4: { const v = Number(buf.readBigInt64BE(p)); p += 8; return v; }
      case 5: { const v = buf.readFloatBE(p); p += 4; return v; }
      case 6: { const v = buf.readDoubleBE(p); p += 8; return v; }
      case 7: { const n = buf.readInt32BE(p); p += 4 + n; return null; }
      case 8: return str();
      case 9: { const et = buf[p++]; const n = buf.readInt32BE(p); p += 4; const o = []; for (let i = 0; i < n; i++) o.push(pl(et)); return o; }
      case 10: { const o = {}; for (;;) { const t2 = buf[p++]; if (t2 === 0) break; const k = str(); o[k] = pl(t2); } return o; }
      case 11: { const n = buf.readInt32BE(p); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(buf.readInt32BE(p)); p += 4; } return a; }
      case 12: { const n = buf.readInt32BE(p); p += 4 + 8 * n; return null; }
      default: throw new Error(`[神秘祭坛] 未知 NBT tag ${t} @ ${p}`);
    }
  }
  buf[p++]; str();
  const root = pl(10);
  return { root, consumed: p, total: buf.length };
}

/** 读蓝图 + 自证（解压后逐字节读尽、体积校验） */
function readBlueprint() {
  const file = path.join(MYSTICAL_SITE_SOURCE_DIR, MYSTICAL_SITE_SOURCE_FILE);
  const raw = gunzipSync(fs.readFileSync(file));
  const { root, consumed, total } = parseNbt(raw);
  if (consumed !== total) {
    throw new Error(`[神秘祭坛] NBT 未读尽：${consumed}/${total}（格式解析有误）`);
  }
  const vol = root.size_x * root.size_y * root.size_z;
  const ints = (root.blocks || []).length;
  if (ints !== Math.ceil(vol / 2)) {
    throw new Error(`[神秘祭坛] 体积校验失败：ints=${ints} 应为 ceil(${vol}/2)=${Math.ceil(vol / 2)}`);
  }
  return root;
}

/**
 * 解析 + 映射 + 丢弃 → 内容格 Map。
 * @returns {{cells:Map<string,{block:string,meta:number}>, dropped:Map<string,number>, container:number[]}}
 */
function assemble() {
  const nbt = readBlueprint();
  const sx = nbt.size_x, sy = nbt.size_y, sz = nbt.size_z;
  const pal = nbt.palette || [];
  const idx = [];
  for (const v of nbt.blocks || []) idx.push((v >>> 16) & 0xffff, v & 0xffff);

  const drop = new Set(MYSTICAL_SITE_DROP);
  const cells = new Map();
  const dropped = new Map();
  const unmapped = new Set();

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        // ☠️ y-major 轴序（调研 §1.2 实测 100.0%）
        const e = pal[idx[(y * sz + z) * sx + x]];
        if (!e || !e.Name || e.Name === 'minecraft:air') continue;
        if (drop.has(e.Name)) { dropped.set(e.Name, (dropped.get(e.Name) || 0) + 1); continue; }
        const props = e.Properties || null;
        let block, meta = 0;
        if (e.Name === 'minecraft:dark_oak_fence') {
          block = 'dark_oak_fence';
          meta = fenceMaskOf(props);
        } else if (e.Name === 'minecraft:cobblestone_stairs') {
          const half = props && props.half;
          block = MYSTICAL_SITE_STAIR_MAP[half];
          if (!block) { unmapped.add(`${e.Name}[half=${half}]`); continue; }
          meta = stairOrientOf(props);
        } else {
          block = MYSTICAL_SITE_BLOCK_MAP[e.Name];
          if (!block) { unmapped.add(e.Name); continue; }
        }
        cells.set(`${x},${y},${z}`, { block, meta });
      }
    }
  }
  if (unmapped.size) {
    throw new Error(`[神秘祭坛] 未映射的源方块 ${unmapped.size} 种：${[...unmapped].join(', ')}`
      + '（映射表是唯一权威，新增源方块必须显式登记或加入 DROP）');
  }
  return { cells, dropped, container: [sx, sy, sz] };
}

/** 普查 + 指标计算（census 与 bake 共用同一份，避免两套口径） */
function measure(cells) {
  const counts = new Map();
  const colMinNy = new Map();
  const fenceMaskCounts = {};
  const stairOrientCounts = {};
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
    if (c.block === 'dark_oak_fence') {
      const m = (c.meta >> 2) & 0xF;
      fenceMaskCounts[m] = (fenceMaskCounts[m] || 0) + 1;
    }
    if (c.block === 'cobblestone_step' || c.block === 'cobblestone_step_updown') {
      const key = `${c.block}:${c.meta}`;
      stairOrientCounts[key] = (stairOrientCounts[key] || 0) + 1;
    }
  }
  const colMinNyHist = {};
  for (const lo of colMinNy.values()) {
    const ny = lo - mny + 1;
    colMinNyHist[ny] = (colMinNyHist[ny] || 0) + 1;
  }
  return {
    counts, colMinNy, colMinNyHist, fenceMaskCounts, stairOrientCounts,
    bbox: [mnx, mxx, mny, mxy, mnz, mxz],
    W: mxx - mnx + 1, H: mxy - mny + 1, D: mxz - mnz + 1,
  };
}

/** 产物契约断言（与 check:data 同口径，这里先自守一道） */
function assertContract(m, cells, dropped, container) {
  const M = MYSTICAL_SITE_METRICS.mysticalSite;
  const fail = [];
  if (cells.size !== M.contentCells) fail.push(`格数 ${cells.size} ≠ ${M.contentCells}`);
  if (m.colMinNy.size !== M.columns) fail.push(`列数 ${m.colMinNy.size} ≠ ${M.columns}`);
  if (m.counts.size !== M.paletteSize) fail.push(`palette ${m.counts.size} ≠ ${M.paletteSize}`);
  if (m.W !== M.width || m.H !== M.height || m.D !== M.depth) {
    fail.push(`bbox ${m.W}×${m.H}×${m.D} ≠ ${M.width}×${M.height}×${M.depth}`);
  }
  if (container.join(',') !== M.containerSize.join(',')) {
    fail.push(`容器尺寸 ${container.join('×')} ≠ ${M.containerSize.join('×')}`);
  }
  for (const [k, v] of Object.entries(M.targetCounts)) {
    const got = m.counts.get(k) || 0;
    if (got !== v) fail.push(`"${k}" 格数 ${got} ≠ 冻结 ${v}`);
  }
  // ☠️ 核心判据：逐掩码计数（只数总 56 格是恒真判据）
  const wantMask = Object.fromEntries(Object.entries(M.fenceMaskCounts).sort((a, b) => a[0] - b[0]));
  const gotMask = Object.fromEntries(Object.entries(m.fenceMaskCounts).sort((a, b) => a[0] - b[0]));
  if (JSON.stringify(gotMask) !== JSON.stringify(wantMask)) {
    fail.push(`☠️ 栅栏逐掩码格数 ${JSON.stringify(gotMask)} ≠ ${JSON.stringify(wantMask)}`
      + '（连接位没被消费？四朝向直杆方案会在这里红）');
  }
  const wantHist = Object.fromEntries(Object.entries(M.colMinNyHist).sort((a, b) => a[0] - b[0]));
  const gotHist = Object.fromEntries(Object.entries(m.colMinNyHist).sort((a, b) => a[0] - b[0]));
  if (JSON.stringify(gotHist) !== JSON.stringify(wantHist)) {
    fail.push(`colMinNy 分布 ${JSON.stringify(gotHist)} ≠ ${JSON.stringify(wantHist)}`);
  }
  const droppedTotal = [...dropped.values()].reduce((a, b) => a + b, 0);
  if (droppedTotal !== M.droppedCells) fail.push(`丢弃格数 ${droppedTotal} ≠ ${M.droppedCells}`);
  for (const d of MYSTICAL_SITE_DROP) {
    const short = d.split(':')[1];
    if (m.counts.has(short)) fail.push(`丢弃项 "${short}" 竟在产物里`);
  }
  if (m.counts.has('air')) fail.push('产物含 air —— 本结构无地下内腔，不该写空气格');
  // ☠️ 本地坐标必须落在冻结区间（偶数边长不对称）
  const [mnx, mxx, , , mnz, mxz] = m.bbox;
  const cx = Math.floor((mnx + mxx) / 2), cz = Math.floor((mnz + mxz) / 2);
  if (mnx - cx !== MYSTICAL_SITE_LOCAL_MIN || mxx - cx !== MYSTICAL_SITE_LOCAL_MAX ||
      mnz - cz !== MYSTICAL_SITE_LOCAL_MIN || mxz - cz !== MYSTICAL_SITE_LOCAL_MAX) {
    fail.push(`本地坐标 x∈[${mnx - cx},${mxx - cx}] z∈[${mnz - cz},${mxz - cz}]`
      + ` ≠ [${MYSTICAL_SITE_LOCAL_MIN},${MYSTICAL_SITE_LOCAL_MAX}]（偶数边长不对称）`);
  }
  return fail;
}

function census() {
  const { cells, dropped, container } = assemble();
  const m = measure(cells);
  console.log(`容器 ${container.join('×')}，内容 bbox ${m.W}×${m.H}×${m.D}`);
  console.log(`产物 ${cells.size} 格 / ${m.colMinNy.size} 列 / palette ${m.counts.size} 种`);
  console.log('逐目标格数：');
  for (const [k, v] of [...m.counts].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
  console.log(`丢弃 ${dropped.size} 种 / ${[...dropped.values()].reduce((a, b) => a + b, 0)} 格：`);
  for (const [k, v] of dropped) console.log(`  ${k}: ${v}`);
  console.log(`栅栏逐掩码（bit0=north bit1=east bit2=south bit3=west）：${JSON.stringify(m.fenceMaskCounts)}`);
  console.log(`台阶逐 orient：${JSON.stringify(m.stairOrientCounts)}`);
  console.log(`colMinNy 分布：${JSON.stringify(m.colMinNyHist)}`);
  const fail = assertContract(m, cells, dropped, container);
  if (fail.length) {
    console.log(`\n✗ ${fail.length} 项与冻结指标不符：`);
    for (const f of fail) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else console.log('\n✓ 全部与 MYSTICAL_SITE_METRICS 一致');
  return { cells, m, dropped, container, fail };
}

function bake() {
  const { cells, m, dropped, fail } = census();
  if (fail.length) { console.log('\n✗ 契约不符，不写盘'); process.exitCode = 1; return; }
  const [mnx, , mny, , mnz] = m.bbox;
  const cx = Math.floor((m.bbox[0] + m.bbox[1]) / 2);
  const cz = Math.floor((m.bbox[4] + m.bbox[5]) / 2);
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
    blocks.push(x - cx, y - mny + 1, z - cz, tpi, c.meta);
  }
  const json = { version: 1, stride: STRIDE, floorRow: MYSTICAL_SITE_FLOOR_ROW, palette, blocks };
  const fp = mysticalSiteInputFingerprint();
  const meta = {
    version: 1,
    width: m.W, height: m.H, depth: m.D,
    blocks: cells.size,
    columns: m.colMinNy.size,
    floorRow: MYSTICAL_SITE_FLOOR_ROW,
    airCells: 0,
    paletteSize: palette.length,
    localRange: [MYSTICAL_SITE_LOCAL_MIN, MYSTICAL_SITE_LOCAL_MAX],
    targetCounts: Object.fromEntries([...m.counts].sort((a, b) => b[1] - a[1])),
    fenceMaskCounts: m.fenceMaskCounts,
    stairOrientCounts: m.stairOrientCounts,
    colMinNyHist: m.colMinNyHist,
    droppedCells: [...dropped.values()].reduce((a, b) => a + b, 0),
    origin: { minY: mny, centerX: cx, centerZ: cz },
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(MYSTICAL_SITE_JSON), { recursive: true });
  fs.writeFileSync(MYSTICAL_SITE_JSON, JSON.stringify(json));
  fs.writeFileSync(MYSTICAL_SITE_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(MYSTICAL_SITE_JSON).size / 1024).toFixed(1);
  console.log(`\n神秘祭坛 JSON ${kb} KB，${cells.size} 格，${m.W}×${m.H}×${m.D}，floorRow ${MYSTICAL_SITE_FLOOR_ROW}`);
  console.log(`指纹 ${fp.input}`);
}

if (process.argv.includes('--census')) census();
else bake();
