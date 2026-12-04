// tools/bake-hedge-maze.mjs — 树篱迷宫：MineColonies .blueprint → 结构 JSON
//
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §3 / §4.1 / §5
//
// 用法：npm run hedgemaze                烘焙
//       npm run hedgemaze -- --census    只解析 + 普查 + 断言，不写产物
//
// ## 为什么是「烘焙」而不是新美术
// 本脚本只做**数据格式转换**：gzip+NBT 蓝图 → 本仓 stride:5 palette JSON。
// 台阶复用既有 Stone_Bricks tile、栅栏复用 Acacia_Planks tile ⇒ **零新美术、零新几何**。
//
// ## 四条载荷性约束
// ☠️ **轴序 y-major**：`index = (y*sz + z)*sx + x`。写错轴序会让整座建筑螺旋错位。
// ☠️ **每 int 打包 2 个 15 位下标**（高 16 位在前）。体积校验 `ceil(vol/2) === ints`。
// ☠️ **palette 同名多条目必须累加**：本座 stone_brick_stairs 在 palette 里有多条
//   （每个 facing×shape 组合一条），用 set 会让 64 格塌成 1 格。
// ☠️ **台阶按 facing 算 orient、栅栏按连接位算 meta**：这两类**不走 BLOCK_MAP**。
//   台阶写死 orient 会让 64 格朝向全错；栅栏只数 37 格是恒真判据。
//
// ## 有意偏离素材的一处（spec N1，用户 2026-12-03 裁定）
// **转角台阶**（`shape=outer_left/outer_right`，32 格 = 全部台阶的 50%）→ 直台阶近似：
// 本仓 `STEP_BOXES` 只有 L 形直台阶。实测代价 = 每格多 0.125 格³，32 格共 4 格³
// = 产物的 0.08%，cutout 顶点零增加。转角逐格实测全在八个小水池的 3×3 围边四角。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  HEDGE_MAZE_SOURCE_DIR, HEDGE_MAZE_SOURCE_FILE,
  HEDGE_MAZE_BLOCK_MAP, HEDGE_MAZE_STAIR_BLOCK, HEDGE_MAZE_FENCE_BLOCK,
  HEDGE_MAZE_DROP, HEDGE_MAZE_METRICS, HEDGE_MAZE_FLOOR_ROW,
  HEDGE_MAZE_JSON, HEDGE_MAZE_META,
  fenceMaskOf, stairOrientOf, hedgeMazeInputFingerprint,
} from './hedge-maze-fingerprint.mjs';
import {
  HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX, walkMaze,
} from '../src/gen/structures/hedge-maze-data.js';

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
      default: throw new Error(`[树篱迷宫] 未知 NBT tag ${t} @ ${p}`);
    }
  }
  buf[p++]; str();
  const root = pl(10);
  return { root, consumed: p, total: buf.length };
}

/** 读蓝图 + 自证（解压后逐字节读尽、体积校验） */
function readBlueprint() {
  const file = path.join(HEDGE_MAZE_SOURCE_DIR, HEDGE_MAZE_SOURCE_FILE);
  const raw = gunzipSync(fs.readFileSync(file));
  const { root, consumed, total } = parseNbt(raw);
  if (consumed !== total) {
    throw new Error(`[树篱迷宫] NBT 未读尽：${consumed}/${total}（格式解析有误）`);
  }
  const vol = root.size_x * root.size_y * root.size_z;
  const ints = (root.blocks || []).length;
  if (ints !== Math.ceil(vol / 2)) {
    throw new Error(`[树篱迷宫] 体积校验失败：ints=${ints} 应为 ceil(${vol}/2)=${Math.ceil(vol / 2)}`);
  }
  return root;
}

/**
 * 解析 + 映射 + 丢弃 → 内容格 Map。
 * @returns {{cells:Map<string,{block:string,meta:number}>, dropped:Map<string,number>, container:number[], shapeHist:Object}}
 */
function assemble() {
  const nbt = readBlueprint();
  const sx = nbt.size_x, sy = nbt.size_y, sz = nbt.size_z;
  const pal = nbt.palette || [];
  const idx = [];
  for (const v of nbt.blocks || []) idx.push((v >>> 16) & 0xffff, v & 0xffff);

  const drop = new Set(HEDGE_MAZE_DROP);
  const cells = new Map();
  const dropped = new Map();
  const unmapped = new Set();
  const shapeHist = {};

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        // ☠️ y-major 轴序
        const e = pal[idx[(y * sz + z) * sx + x]];
        if (!e || !e.Name || e.Name === 'minecraft:air') continue;
        if (drop.has(e.Name)) { dropped.set(e.Name, (dropped.get(e.Name) || 0) + 1); continue; }
        const props = e.Properties || null;
        let block, meta = 0;
        if (e.Name === 'minecraft:acacia_fence') {
          block = HEDGE_MAZE_FENCE_BLOCK;
          meta = fenceMaskOf(props);
        } else if (e.Name === 'minecraft:stone_brick_stairs') {
          // ☠️ half 实测全 bottom；非 bottom 时 throw（上游改版会静默错）
          const half = props && props.half;
          if (half !== 'bottom') {
            throw new Error(`[树篱迷宫] 台阶 half="${half}" ≠ bottom @(${x},${y},${z})`
              + ' —— 本仓只烘正置台阶，倒置需新增 stone_brick_step_updown 并改指纹');
          }
          block = HEDGE_MAZE_STAIR_BLOCK;
          meta = stairOrientOf(props);
          const shape = (props && props.shape) || 'straight';
          shapeHist[shape] = (shapeHist[shape] || 0) + 1;
        } else {
          block = HEDGE_MAZE_BLOCK_MAP[e.Name];
          if (!block) { unmapped.add(e.Name); continue; }
        }
        cells.set(`${x},${y},${z}`, { block, meta });
      }
    }
  }
  if (unmapped.size) {
    throw new Error(`[树篱迷宫] 未映射的源方块 ${unmapped.size} 种：${[...unmapped].join(', ')}`
      + '（映射表是唯一权威，新增源方块必须显式登记或加入 DROP）');
  }
  return { cells, dropped, container: [sx, sy, sz], shapeHist };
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
    if (c.block === HEDGE_MAZE_FENCE_BLOCK) {
      const m = (c.meta >> 2) & 0xF;
      fenceMaskCounts[m] = (fenceMaskCounts[m] || 0) + 1;
    }
    if (c.block === HEDGE_MAZE_STAIR_BLOCK) {
      stairOrientCounts[c.meta] = (stairOrientCounts[c.meta] || 0) + 1;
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

/** 把内容格 Map 转成产物形状（供 BFS 复用同一份 walkMaze，红线 1） */
function toDataShape(cells, m) {
  const [, , mny] = m.bbox;
  const cx = Math.floor((m.bbox[0] + m.bbox[1]) / 2);
  const cz = Math.floor((m.bbox[4] + m.bbox[5]) / 2);
  const blocks = [];
  for (const [k, c] of cells) {
    const [x, y, z] = k.split(',').map(Number);
    blocks.push({ x: x - cx, y: y - mny + 1, z: z - cz, type: c.block, direction: c.meta });
  }
  return { blocks };
}

/** 产物契约断言（与 check:data 同口径，这里先自守一道） */
function assertContract(m, cells, dropped, container, walk) {
  const M = HEDGE_MAZE_METRICS.hedgeMaze;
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
  // ☠️ 核心判据：逐掩码计数（只数总 37 格是恒真判据）
  const sortedObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => a[0] - b[0]));
  const gotMask = sortedObj(m.fenceMaskCounts), wantMask = sortedObj(M.fenceMaskCounts);
  if (JSON.stringify(gotMask) !== JSON.stringify(wantMask)) {
    fail.push(`☠️ 栅栏逐掩码格数 ${JSON.stringify(gotMask)} ≠ ${JSON.stringify(wantMask)}`
      + '（连接位没被消费？四朝向直杆方案会在这里红）');
  }
  const gotOrient = sortedObj(m.stairOrientCounts), wantOrient = sortedObj(M.stairOrientCounts);
  if (JSON.stringify(gotOrient) !== JSON.stringify(wantOrient)) {
    fail.push(`☠️ 台阶逐 orient 格数 ${JSON.stringify(gotOrient)} ≠ ${JSON.stringify(wantOrient)}`
      + '（facing 没被消费？写死 orient=0 会在这里红）');
  }
  const gotHist = sortedObj(m.colMinNyHist), wantHist = sortedObj(M.colMinNyHist);
  if (JSON.stringify(gotHist) !== JSON.stringify(wantHist)) {
    fail.push(`colMinNy 分布 ${JSON.stringify(gotHist)} ≠ ${JSON.stringify(wantHist)}`);
  }
  const droppedTotal = [...dropped.values()].reduce((a, b) => a + b, 0);
  if (droppedTotal !== M.droppedCells) fail.push(`丢弃格数 ${droppedTotal} ≠ ${M.droppedCells}`);
  for (const d of HEDGE_MAZE_DROP) {
    const short = d.split(':')[1];
    if (m.counts.has(short)) fail.push(`丢弃项 "${short}" 竟在产物里`);
  }
  if (m.counts.has('air')) fail.push('产物含 air —— ☠️ 写 air 会清掉该格既有内容（spec §3.7）');
  // ☠️ 本地坐标必须落在冻结区间（53 奇数 ⇒ 对称）
  const [mnx, mxx, , , mnz, mxz] = m.bbox;
  const cx = Math.floor((mnx + mxx) / 2), cz = Math.floor((mnz + mxz) / 2);
  if (mnx - cx !== HEDGE_MAZE_LOCAL_MIN || mxx - cx !== HEDGE_MAZE_LOCAL_MAX ||
      mnz - cz !== HEDGE_MAZE_LOCAL_MIN || mxz - cz !== HEDGE_MAZE_LOCAL_MAX) {
    fail.push(`本地坐标 x∈[${mnx - cx},${mxx - cx}] z∈[${mnz - cz},${mxz - cz}]`
      + ` ≠ [${HEDGE_MAZE_LOCAL_MIN},${HEDGE_MAZE_LOCAL_MAX}]（53 奇数 ⇒ 对称，用 ±25 漏 208 列）`);
  }
  // ☠️ 可玩性 BFS（本座特有判据）
  if (walk.total !== M.walkTotal) fail.push(`BFS 可走格 ${walk.total} ≠ ${M.walkTotal}`);
  if (walk.reached !== M.walkReached) fail.push(`BFS 可达格 ${walk.reached} ≠ ${M.walkReached}`);
  if (walk.reached / walk.total < 0.99) {
    fail.push(`☠️ BFS 连通率 ${(walk.reached / walk.total * 100).toFixed(1)}% < 99%（通道被堵）`);
  }
  return fail;
}

function census() {
  const { cells, dropped, container, shapeHist } = assemble();
  const m = measure(cells);
  const walk = walkMaze(toDataShape(cells, m));
  console.log(`容器 ${container.join('×')}，内容 bbox ${m.W}×${m.H}×${m.D}`);
  console.log(`产物 ${cells.size} 格 / ${m.colMinNy.size} 列 / palette ${m.counts.size} 种`);
  console.log('逐目标格数：');
  for (const [k, v] of [...m.counts].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
  console.log(`丢弃 ${dropped.size} 种 / ${[...dropped.values()].reduce((a, b) => a + b, 0)} 格：`);
  for (const [k, v] of dropped) console.log(`  ${k}: ${v}`);
  console.log(`栅栏逐掩码（bit0=north bit1=east bit2=south bit3=west）：${JSON.stringify(m.fenceMaskCounts)}`);
  console.log(`台阶逐 orient：${JSON.stringify(m.stairOrientCounts)}`);
  console.log(`台阶源 shape 分布（outer_* 近似为直台阶，spec N1）：${JSON.stringify(shapeHist)}`);
  console.log(`colMinNy 分布：${JSON.stringify(m.colMinNyHist)}`);
  console.log(`BFS 可玩性：可走 ${walk.total} / 可达 ${walk.reached} = ${(walk.reached / walk.total * 100).toFixed(1)}%`
    + `，未达 ${walk.unreachable.length} 格`);
  const fail = assertContract(m, cells, dropped, container, walk);
  if (fail.length) {
    console.log(`\n✗ ${fail.length} 项与冻结指标不符：`);
    for (const f of fail) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else console.log('\n✓ 全部与 HEDGE_MAZE_METRICS 一致');
  return { cells, m, dropped, container, walk, fail };
}

function bake() {
  const { cells, m, dropped, fail } = census();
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
  const json = { version: 1, stride: STRIDE, floorRow: HEDGE_MAZE_FLOOR_ROW, palette, blocks };
  const fp = hedgeMazeInputFingerprint();
  const meta = {
    version: 1,
    width: m.W, height: m.H, depth: m.D,
    blocks: cells.size,
    columns: m.colMinNy.size,
    floorRow: HEDGE_MAZE_FLOOR_ROW,
    airCells: 0,
    paletteSize: palette.length,
    localRange: [HEDGE_MAZE_LOCAL_MIN, HEDGE_MAZE_LOCAL_MAX],
    targetCounts: Object.fromEntries([...m.counts].sort((a, b) => b[1] - a[1])),
    fenceMaskCounts: m.fenceMaskCounts,
    stairOrientCounts: m.stairOrientCounts,
    colMinNyHist: m.colMinNyHist,
    droppedCells: [...dropped.values()].reduce((a, b) => a + b, 0),
    origin: { minY: mny, centerX: cx, centerZ: cz },
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(HEDGE_MAZE_JSON), { recursive: true });
  fs.writeFileSync(HEDGE_MAZE_JSON, JSON.stringify(json));
  fs.writeFileSync(HEDGE_MAZE_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(HEDGE_MAZE_JSON).size / 1024).toFixed(1);
  console.log(`\n树篱迷宫 JSON ${kb} KB，${cells.size} 格，${m.W}×${m.H}×${m.D}，floorRow ${HEDGE_MAZE_FLOOR_ROW}`);
  console.log(`指纹 ${fp.input}`);
}

if (process.argv.includes('--census')) census();
else bake();