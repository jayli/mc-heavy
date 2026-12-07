// tools/bake-corner-guard.mjs — 石砖角楼：MineColonies .blueprint → 结构 JSON
//
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md
//
// 用法：npm run cornerguard                烘焙
//       npm run cornerguard -- --census    只解析 + 普查 + 断言，不写产物
//
// ## 为什么是「烘焙」而不是新美术
// 本脚本只做**数据格式转换**：gzip+NBT 蓝图 → 本仓 stride:5 palette JSON。
// 贴图侧另有 `npm run cornertextures`（把原版 PNG 复制进 `assets/textures/`）。
//
// ## 六条载荷性约束
// ☠️ **轴序 y-major**：`index = (y*sz + z)*sx + x`。写错轴序会让整座建筑螺旋错位。
// ☠️ **每 int 打包 2 个 15 位下标**（高 16 位在前）。体积校验 `ceil(vol/2) === ints`。
// ☠️ **palette 同名多条目必须累加**：本座 `stone_brick_stairs` 在 palette 里有 **16 条**
//   （facing×half×shape 组合），用 set 会让 175 格塌成 1 格。
// ☠️ **台阶按 half 分流正/倒置 + 按 facing 算 orient**：71 格是 `half=top`，
//   祭坛/迷宫（全 bottom）从未暴露这个分支。
// ☠️ **连接掩码族（铁栏杆/石砖墙/橡木栅栏）按 Properties 算 meta**：写死 meta=0
//   会让 94 格全变孤柱（方块层面看不出，只数总数是恒真判据）。
// ☠️ **附着类（梯子/贴墙火把/门）的 facing→meta 表只能用真实 mesher 实测定**：
//   本脚本把它们写成显式表（`corner-guard-fingerprint.mjs`），由
//   `tools/corner-guard-orient-probe.mjs` 逐档实测校验。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  CORNER_GUARD_SOURCE_DIR, CORNER_GUARD_SOURCE_FILE,
  CORNER_GUARD_BLOCK_MAP, CORNER_GUARD_STAIR_TARGETS, CORNER_GUARD_CONN_TARGETS,
  CORNER_GUARD_DOOR_TARGET, CORNER_GUARD_DROP, CORNER_GUARD_SUBSTITUTION,
  CORNER_GUARD_CONN_SHIFT, CORNER_GUARD_LADDER_FACING_TO_META,
  CORNER_GUARD_WALL_TORCH_FACING_TO_META,
  CORNER_GUARD_METRICS, CORNER_GUARD_FLOOR_ROW,
  CORNER_GUARD_JSON, CORNER_GUARD_META,
  connMaskOf, stairTargetOf, doorMetaOf, cornerGuardInputFingerprint,
} from './corner-guard-fingerprint.mjs';

const STRIDE = 5;

/** 解析未压缩 NBT（tag 1~12）。与树篱迷宫/神秘祭坛同一实现口径。 */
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
      default: throw new Error(`[石砖角楼] 未知 NBT tag ${t} @ ${p}`);
    }
  }
  buf[p++]; str();
  const root = pl(10);
  return { root, consumed: p, total: buf.length };
}

/** 读蓝图 + 自证（解压后逐字节读尽、体积校验） */
function readBlueprint() {
  const file = path.join(CORNER_GUARD_SOURCE_DIR, CORNER_GUARD_SOURCE_FILE);
  const raw = gunzipSync(fs.readFileSync(file));
  const { root, consumed, total } = parseNbt(raw);
  if (consumed !== total) {
    throw new Error(`[石砖角楼] NBT 未读尽：${consumed}/${total}（格式解析有误）`);
  }
  const vol = root.size_x * root.size_y * root.size_z;
  const ints = (root.blocks || []).length;
  if (ints !== Math.ceil(vol / 2)) {
    throw new Error(`[石砖角楼] 体积校验失败：ints=${ints} 应为 ceil(${vol}/2)=${Math.ceil(vol / 2)}`);
  }
  return root;
}

/**
 * 解析 + 映射 + 丢弃 + 替换 → 内容格 Map。
 * @returns {{cells:Map<string,{block:string,meta:number}>, dropped:Map<string,number>,
 *   substituted:number, container:number[], shapeHist:Object, halfHist:Object}}
 */
function assemble() {
  const nbt = readBlueprint();
  const sx = nbt.size_x, sy = nbt.size_y, sz = nbt.size_z;
  const pal = nbt.palette || [];
  const idx = [];
  for (const v of nbt.blocks || []) idx.push((v >>> 16) & 0xffff, v & 0xffff);

  const drop = new Set(CORNER_GUARD_DROP);
  const cells = new Map();
  const dropped = new Map();
  const unmapped = new Set();
  const shapeHist = {};
  const halfHist = {};
  let substituted = 0;

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        // ☠️ y-major 轴序
        const e = pal[idx[(y * sz + z) * sx + x]];
        if (!e || !e.Name || e.Name === 'minecraft:air') continue;
        const name = e.Name;
        if (drop.has(name)) { dropped.set(name, (dropped.get(name) || 0) + 1); continue; }
        const props = e.Properties || null;
        let block, meta = 0;

        if (name === 'structurize:blocksolidsubstitution') {
          // y=0 整层地基占位块 → 裁定材料（见 CORNER_GUARD_SUBSTITUTION 的理由）
          block = CORNER_GUARD_SUBSTITUTION;
          substituted++;
        } else if (name === 'minecraft:stone_brick_stairs') {
          const t = stairTargetOf(props);
          block = t.block; meta = t.meta;
          const shape = (props && props.shape) || 'straight';
          shapeHist[shape] = (shapeHist[shape] || 0) + 1;
          const half = (props && props.half) || 'bottom';
          halfHist[half] = (halfHist[half] || 0) + 1;
        } else if (CORNER_GUARD_CONN_TARGETS[name]) {
          block = CORNER_GUARD_CONN_TARGETS[name];
          meta = connMaskOf(props);
        } else if (name === 'minecraft:ladder') {
          block = 'native_ladder';
          const m = CORNER_GUARD_LADDER_FACING_TO_META[props && props.facing];
          if (!Number.isInteger(m)) throw new Error(`[石砖角楼] 梯子 facing 未知：「${props && props.facing}」`);
          meta = m;
        } else if (name === 'minecraft:wall_torch') {
          block = 'native_torch';
          const m = CORNER_GUARD_WALL_TORCH_FACING_TO_META[props && props.facing];
          if (!Number.isInteger(m)) throw new Error(`[石砖角楼] 贴墙火把 facing 未知：「${props && props.facing}」`);
          meta = m;
        } else if (name === 'minecraft:dark_oak_door') {
          block = CORNER_GUARD_DOOR_TARGET;
          meta = doorMetaOf(props);
        } else {
          block = CORNER_GUARD_BLOCK_MAP[name];
          if (!block) { unmapped.add(name); continue; }
        }
        cells.set(`${x},${y},${z}`, { block, meta });
      }
    }
  }
  if (unmapped.size) {
    throw new Error(`[石砖角楼] 未映射的源方块 ${unmapped.size} 种：${[...unmapped].join(', ')}`
      + '（映射表是唯一权威，新增源方块必须显式登记或加入 DROP）');
  }
  return { cells, dropped, substituted, container: [sx, sy, sz], shapeHist, halfHist };
}

/** 普查 + 指标计算（census 与 bake 共用同一份，避免两套口径） */
function measure(cells) {
  const counts = new Map();
  const colMinNy = new Map();
  const maskCounts = { iron_bars: {}, stone_brick_wall: {}, acacia_fence: {} };
  const orientCounts = {
    stone_brick_step: {}, stone_brick_step_updown: {}, native_ladder: {},
    native_torch: {}, dark_oak_door: {},
  };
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
    if (maskCounts[c.block]) {
      const m = (c.meta >> 2) & 0xF;
      maskCounts[c.block][m] = (maskCounts[c.block][m] || 0) + 1;
    }
    if (orientCounts[c.block]) {
      // ☠️ 火把必须读**完整 meta**（meta=4 与 meta=0 的 `& 3` 同为 0）
      const m = c.block === 'native_torch' ? c.meta : (c.meta & 3);
      orientCounts[c.block][m] = (orientCounts[c.block][m] || 0) + 1;
    }
  }
  const colMinNyHist = {};
  for (const lo of colMinNy.values()) {
    const ny = lo - mny + 1;
    colMinNyHist[ny] = (colMinNyHist[ny] || 0) + 1;
  }
  return {
    counts, colMinNy, colMinNyHist, maskCounts, orientCounts,
    bbox: [mnx, mxx, mny, mxy, mnz, mxz],
    W: mxx - mnx + 1, H: mxy - mny + 1, D: mxz - mnz + 1,
  };
}

/** 产物契约断言（与 check:data 同口径，这里先自守一道） */
function assertContract(m, cells, dropped, substituted, container) {
  const M = CORNER_GUARD_METRICS.cornerGuard;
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
  const sortedObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => a[0] - b[0]));
  // ☠️ 核心判据：逐掩码计数（只数总数是恒真判据）
  for (const [block, key] of [
    ['iron_bars', 'barsMaskCounts'], ['stone_brick_wall', 'wallMaskCounts'], ['acacia_fence', 'fenceMaskCounts'],
  ]) {
    const got = sortedObj(m.maskCounts[block]);
    const want = sortedObj(M[key]);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      fail.push(`☠️ ${block} 逐掩码格数 ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`
        + '（连接位没被消费？四朝向直杆方案会在这里红）');
    }
  }
  for (const [block, key] of [
    ['stone_brick_step', 'stairOrientCounts'], ['stone_brick_step_updown', 'stairUpdownOrientCounts'],
    ['native_ladder', 'ladderMetaCounts'], ['native_torch', 'wallTorchMetaCounts'],
    ['dark_oak_door', 'doorOrientCounts'],
  ]) {
    const got = sortedObj(m.orientCounts[block]);
    const want = sortedObj(M[key]);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      fail.push(`☠️ ${block} 逐 meta 格数 ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`
        + '（facing 没被消费？写死 meta=0 会在这里红）');
    }
  }
  const gotHist = sortedObj(m.colMinNyHist), wantHist = sortedObj(M.colMinNyHist);
  if (JSON.stringify(gotHist) !== JSON.stringify(wantHist)) {
    fail.push(`colMinNy 分布 ${JSON.stringify(gotHist)} ≠ ${JSON.stringify(wantHist)}`);
  }
  const droppedTotal = [...dropped.values()].reduce((a, b) => a + b, 0);
  if (droppedTotal !== M.droppedCells) fail.push(`丢弃格数 ${droppedTotal} ≠ ${M.droppedCells}`);
  if (substituted !== M.substitutedCells) fail.push(`替换格数 ${substituted} ≠ ${M.substitutedCells}`);
  for (const d of CORNER_GUARD_DROP) {
    const short = d.split(':')[1];
    if (m.counts.has(short)) fail.push(`丢弃项 "${short}" 竟在产物里`);
  }
  if (m.counts.has('air')) fail.push('产物含 air —— ☠️ 写 air 会清掉该格既有内容');
  // ☠️ 倒置台阶必须真的进了产物（否则 half=top 的 71 格静默变成正置）
  if (!(m.counts.get('stone_brick_step_updown') > 0)) {
    fail.push('产物无 stone_brick_step_updown —— half=top 分支没落地（71 格倒置台阶会静默变正置）');
  }
  return fail;
}

function census() {
  const { cells, dropped, substituted, container, shapeHist, halfHist } = assemble();
  const m = measure(cells);
  console.log(`容器 ${container.join('×')}，内容 bbox ${m.W}×${m.H}×${m.D}`);
  console.log(`产物 ${cells.size} 格 / ${m.colMinNy.size} 列 / palette ${m.counts.size} 种`);
  console.log('逐目标格数：');
  for (const [k, v] of [...m.counts].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
  console.log(`丢弃 ${dropped.size} 种 / ${[...dropped.values()].reduce((a, b) => a + b, 0)} 格：`);
  for (const [k, v] of dropped) console.log(`  ${k}: ${v}`);
  console.log(`占位替换 ${substituted} 格 → ${CORNER_GUARD_SUBSTITUTION}`);
  console.log(`台阶源 half 分布（top 走 stone_brick_step_updown）：${JSON.stringify(halfHist)}`);
  console.log(`台阶源 shape 分布（inner/outer 近似为直台阶）：${JSON.stringify(shapeHist)}`);
  for (const b of ['iron_bars', 'stone_brick_wall', 'acacia_fence']) {
    console.log(`${b} 逐掩码（bit0=north bit1=east bit2=south bit3=west）：${JSON.stringify(m.maskCounts[b])}`);
  }
  for (const b of ['stone_brick_step', 'stone_brick_step_updown', 'native_ladder', 'native_torch', 'dark_oak_door']) {
    console.log(`${b} 逐 meta：${JSON.stringify(m.orientCounts[b])}`);
  }
  console.log(`colMinNy 分布：${JSON.stringify(m.colMinNyHist)}`);
  const fail = assertContract(m, cells, dropped, substituted, container);
  if (fail.length) {
    console.log(`\n✗ ${fail.length} 项与冻结指标不符：`);
    for (const f of fail) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else console.log('\n✓ 全部与 CORNER_GUARD_METRICS 一致');
  return { cells, m, dropped, substituted, container, fail };
}

function bake() {
  const { cells, m, dropped, substituted, fail } = census();
  if (fail.length) { console.log('\n✗ 契约不符，不写盘'); process.exitCode = 1; return; }
  const [, , mny] = m.bbox;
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
  const json = { version: 1, stride: STRIDE, floorRow: CORNER_GUARD_FLOOR_ROW, palette, blocks };
  const fp = cornerGuardInputFingerprint();
  const meta = {
    version: 1,
    width: m.W, height: m.H, depth: m.D,
    blocks: cells.size,
    columns: m.colMinNy.size,
    floorRow: CORNER_GUARD_FLOOR_ROW,
    airCells: 0,
    paletteSize: palette.length,
    targetCounts: Object.fromEntries([...m.counts].sort((a, b) => b[1] - a[1])),
    barsMaskCounts: m.maskCounts.iron_bars,
    wallMaskCounts: m.maskCounts.stone_brick_wall,
    fenceMaskCounts: m.maskCounts.acacia_fence,
    stairOrientCounts: m.orientCounts.stone_brick_step,
    stairUpdownOrientCounts: m.orientCounts.stone_brick_step_updown,
    ladderMetaCounts: m.orientCounts.native_ladder,
    wallTorchMetaCounts: m.orientCounts.native_torch,
    doorOrientCounts: m.orientCounts.dark_oak_door,
    colMinNyHist: m.colMinNyHist,
    droppedCells: [...dropped.values()].reduce((a, b) => a + b, 0),
    substitutedCells: substituted,
    origin: { minY: mny, centerX: cx, centerZ: cz },
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(CORNER_GUARD_JSON), { recursive: true });
  fs.writeFileSync(CORNER_GUARD_JSON, JSON.stringify(json));
  fs.writeFileSync(CORNER_GUARD_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(CORNER_GUARD_JSON).size / 1024).toFixed(1);
  console.log(`\n石砖角楼 JSON ${kb} KB，${cells.size} 格，${m.W}×${m.H}×${m.D}，floorRow ${CORNER_GUARD_FLOOR_ROW}`);
  console.log(`指纹 ${fp.input}`);
}

if (process.argv.includes('--census')) census();
else bake();
