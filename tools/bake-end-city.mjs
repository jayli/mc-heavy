// tools/bake-end-city.mjs — 末地城（用户提供 `.schem`）→ 结构 JSON
//
// 用法：npm run endcity                 烘焙 → assets/structures/end_city.json + .meta.json
//       npm run endcity -- --census     只解析 + 普查 + 对照冻结指标，不写产物
//
// ## 源格式
// Sponge Schematic v3（gzip + NBT）：
//   · `Blocks.Palette` 是 compound（blockstate 串 → 索引），不是数组；
//   · `Blocks.Data` 是 1 字节/格（palette 27 项 < 128）的 varint 流；
//   · 轴序 y-major：`index = (y * Length + z) * Width + x`（写反会让整座建筑螺旋错位）。
//
// ## 映射裁定（用户 2026-12-16）
//   · 缺的方块从 `~/jaylli/mc/minecraft-assets-1` 取原版贴图（`npm run endcitytextures`）；
//   · 龙头 1 格丢弃；
//   · 台阶按 `half` 分流正/倒置 + `facing` 算 orient；玻璃板逐连接位掩码；
//     梯子 `facing=west` → meta 0（角楼实测表）。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { NbtReader } from './nbt-reader.mjs';
import {
  END_CITY_SOURCE_DIR, END_CITY_SOURCE_FILE, END_CITY_JSON, END_CITY_META,
  END_CITY_ORIGIN_X, END_CITY_ORIGIN_Z,
  END_CITY_LOCAL_MIN_X, END_CITY_LOCAL_MAX_X, END_CITY_LOCAL_MIN_Z, END_CITY_LOCAL_MAX_Z,
  END_CITY_FLOOR_ROW, END_CITY_HEIGHT, END_CITY_BLOCK_MAP,
  END_CITY_STAIR_TARGETS, END_CITY_SLAB_TARGET, END_CITY_SLAB_DOUBLE_TARGET,
  END_CITY_PANE_BLOCK, END_CITY_DROP, END_CITY_METRICS,
  paneMaskOf, stairMetaOf, ladderMetaOf, endCityInputFingerprint, readEndCityUserFix,
} from './end-city-fingerprint.mjs';

const CENSUS = process.argv.includes('--census');
const STRIDE = 5;

function parseState(raw) {
  const m = /^([^\[]+)(?:\[(.*)\])?$/.exec(raw);
  if (!m) throw new Error(`[末地城] 无法解析 palette 条目：${raw}`);
  const props = {};
  if (m[2]) {
    for (const kv of m[2].split(',')) {
      const [k, v] = kv.split('=');
      props[k] = v;
    }
  }
  return { name: m[1], props };
}

function readSchem() {
  const file = `${END_CITY_SOURCE_DIR}/${END_CITY_SOURCE_FILE}`;
  const raw = gunzipSync(fs.readFileSync(file));
  const r = new NbtReader(raw);
  r.u1();
  r.str();
  return r.payload(10).Schematic;
}

function classify(name, props) {
  if (END_CITY_DROP.includes(name)) return null;
  if (Object.prototype.hasOwnProperty.call(END_CITY_BLOCK_MAP, name)) {
    // 固件方块由表直通；特殊项（梯子/末地烛）的属性另行校验
    if (name === 'minecraft:ladder') {
      return { block: 'native_ladder', meta: ladderMetaOf(props) };
    }
    if (name === 'minecraft:end_rod') {
      if (props.facing !== 'up') throw new Error(`[末地城] end_rod facing=${props.facing} 未处理`);
      return { block: 'end_rod', meta: 0 };
    }
    if (name === 'minecraft:purpur_pillar') {
      if (props.axis !== undefined && props.axis !== 'y') {
        throw new Error(`[末地城] purpur_pillar axis=${props.axis} 未处理（源应全 y）`);
      }
      return { block: 'purpur_pillar', meta: 0 };
    }
    return { block: END_CITY_BLOCK_MAP[name], meta: 0 };
  }
  if (name === 'minecraft:purpur_stairs') {
    if (props.shape !== 'straight' && props.shape !== undefined) {
      throw new Error(`[末地城] purpur_stairs shape=${props.shape} 未处理（源应全 straight）`);
    }
    const half = props.half === 'top' ? 'top' : 'bottom';
    return { block: END_CITY_STAIR_TARGETS[half], meta: stairMetaOf(props, half) };
  }
  if (name === 'minecraft:purpur_slab') {
    if (props.type === 'bottom') return { block: END_CITY_SLAB_TARGET, meta: 0 };
    if (props.type === 'double') return { block: END_CITY_SLAB_DOUBLE_TARGET, meta: 0 };
    throw new Error(`[末地城] purpur_slab type=${props.type} 未处理（源应全 bottom）`);
  }
  if (name === 'minecraft:purple_stained_glass_pane') {
    return { block: END_CITY_PANE_BLOCK, meta: paneMaskOf(props) };
  }
  throw new Error(`[末地城] 未映射的源方块：${name}（补映射表或分类分支后重跑）`);
}

function build() {
  const s = readSchem();
  const W = s.Width, H = s.Height, L = s.Length;
  const P = s.Blocks.Palette, D = s.Blocks.Data;
  if (s.Version !== 3) throw new Error(`[末地城] Sponge 版本 ${s.Version} ≠ 3`);
  if (!P || !D) throw new Error('[末地城] 缺少 Blocks.Palette 或 Blocks.Data');
  if (D.length !== W * H * L) {
    throw new Error(`[末地城] Data 长度 ${D.length} ≠ ${W}×${H}×${L}=${W * H * L}`);
  }
  const paletteByIndex = new Map();
  for (const [k, v] of Object.entries(P)) {
    paletteByIndex.set(v, parseState(k));
  }

  const cells = [];
  let minY = Infinity, maxY = -Infinity;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let dropped = 0;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        const idx = D[(y * L + z) * W + x];
        if (idx === 0) continue; // palette[0] = air
        const entry = paletteByIndex.get(idx);
        if (!entry) throw new Error(`[末地城] Data 含未知 palette 索引 ${idx}`);
        if (entry.name === 'minecraft:air') continue;
        let target;
        try {
          target = classify(entry.name, entry.props);
        } catch (e) {
          throw new Error(`${e.message} @ (${x},${y},${z})`);
        }
        if (target === null) { dropped++; continue; }
        const lx = x - END_CITY_ORIGIN_X, lz = z - END_CITY_ORIGIN_Z;
        if (lx < minX) minX = lx; if (lx > maxX) maxX = lx;
        if (lz < minZ) minZ = lz; if (lz > maxZ) maxZ = lz;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        cells.push({ x: lx, y, z: lz, block: target.block, meta: target.meta });
      }
    }
  }
  if (!cells.length) throw new Error('[末地城] 解析后内容为 0 格');

  // y 归一化：最低内容层 = 1（与既有结构 JSON 同口径）
  let normalized = cells.map((c) => ({ ...c, y: c.y - minY + 1 }));
  const height = maxY - minY + 1;
  // 实际 bbox 与冻结指标对账（写产物前就抓错位）
  const M = END_CITY_METRICS.endCity;

  // ---- 用户修复叠加层（`user-fix.json`，2026-12-16 通道）：施加在 schem 单元格归一化之后 ----
  //
  // 2026-12-16 用户进度包（seed 6409090）在末城基础上建了塔楼顶层 ↔ 浮空船之间的通道，
  // 要求「把这个通道也放到地形原始数据里」。同中世纪船 `user-fix-o0.json` 先例：
  // 叠加层是烘焙输入的一部分，进指纹（见 endCityInputFingerprint）。
  const overlay = readEndCityUserFix();
  const cellIndex = new Map();
  normalized.forEach((c, i) => cellIndex.set(`${c.x},${c.y},${c.z}`, i));
  let overlaySet = 0, overlayAdded = 0;
  for (const [x, y, z, block, meta] of overlay.set) {
    const key = `${x},${y},${z}`;
    const hit = cellIndex.get(key);
    if (hit === undefined) {
      normalized.push({ x, y, z, block, meta });
      cellIndex.set(key, normalized.length - 1);
      overlayAdded++;
    } else {
      normalized[hit].block = block;
      normalized[hit].meta = meta;
    }
    overlaySet++;
  }
  let overlayRemoved = 0;
  for (const [x, y, z] of overlay.remove) {
    const key = `${x},${y},${z}`;
    const hit = cellIndex.get(key);
    // ⚠️ 删除目标必须存在（同船口径）：找不到 = 坐标空间算错或叠加层与素材不同步。
    if (hit === undefined) {
      throw new Error(`[末地城] 用户修复叠加层要删除 (${x},${y},${z})，但 schem 里没有这一格 —— 坐标空间不同步`);
    }
    cellIndex.delete(key);
    normalized[hit] = null;
    overlayRemoved++;
  }
  normalized = normalized.filter(Boolean);
  // 恢复确定性顺序（与 schem 遍历序一致：y → z → x，叠加层新增格不会漂到末尾）
  normalized.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  cells.length = 0;
  cells.push(...normalized);
  if (overlaySet !== M.userFixSetCells) {
    throw new Error(`[末地城] 叠加层 set ${overlaySet} 条 ≠ END_CITY_METRICS.userFixSetCells ${M.userFixSetCells}`);
  }
  if (overlayRemoved !== M.userFixRemoveCells) {
    throw new Error(`[末地城] 叠加层 remove ${overlayRemoved} 条 ≠ END_CITY_METRICS.userFixRemoveCells ${M.userFixRemoveCells}`);
  }
  const gotW = maxX - minX + 1, gotD = maxZ - minZ + 1;
  const problems = [];
  if (gotW !== M.width || gotD !== M.depth || height !== M.height) {
    problems.push(`bbox ${gotW}×${height}×${gotD} ≠ 冻结 ${M.width}×${M.height}×${M.depth}`);
  }
  if (minX !== END_CITY_LOCAL_MIN_X || maxX !== END_CITY_LOCAL_MAX_X
      || minZ !== END_CITY_LOCAL_MIN_Z || maxZ !== END_CITY_LOCAL_MAX_Z) {
    problems.push(`本地区间 x[${minX},${maxX}] z[${minZ},${maxZ}] ≠ 冻结`);
  }
  if (cells.length !== M.contentCells) problems.push(`格数 ${cells.length} ≠ 冻结 ${M.contentCells}`);
  if (dropped !== M.droppedCells) problems.push(`丢弃 ${dropped} ≠ 冻结 ${M.droppedCells}`);
  // 台阶朝向样本（抓 half=top 忘了 +2：四向分布对称，只看直方图抓不到）
  {
    const byKey = new Map(cells.map((c) => [`${c.x},${c.y},${c.z}`, c]));
    for (const s of M.stairSamples) {
      const got = byKey.get(`${s.x},${s.y},${s.z}`);
      if (!got || got.block !== s.block || got.meta !== s.meta) {
        problems.push(`台阶样本 (${s.x},${s.y},${s.z}) 期望 ${s.block} meta=${s.meta}，实得 ${got ? `${got.block} meta=${got.meta}` : '缺失'}`);
      }
    }
  }

  // 逐目标格数 / 掩码 / 台阶 / 梯子统计
  const byType = new Map();
  const maskCounts = new Map();
  const stairCounts = new Map();
  const stairUpCounts = new Map();
  const ladderCounts = new Map();
  const colMinNy = new Map();
  const colMaxNy = new Map();
  for (const c of cells) {
    byType.set(c.block, (byType.get(c.block) || 0) + 1);
    if (c.block === END_CITY_PANE_BLOCK) maskCounts.set((c.meta >> 2) & 15, (maskCounts.get((c.meta >> 2) & 15) || 0) + 1);
    if (c.block === END_CITY_STAIR_TARGETS.bottom) stairCounts.set(c.meta, (stairCounts.get(c.meta) || 0) + 1);
    if (c.block === END_CITY_STAIR_TARGETS.top) stairUpCounts.set(c.meta, (stairUpCounts.get(c.meta) || 0) + 1);
    if (c.block === 'native_ladder') ladderCounts.set(c.meta, (ladderCounts.get(c.meta) || 0) + 1);
    const ck = `${c.x},${c.z}`;
    if (!colMinNy.has(ck) || c.y < colMinNy.get(ck)) colMinNy.set(ck, c.y);
    if (!colMaxNy.has(ck) || c.y > colMaxNy.get(ck)) colMaxNy.set(ck, c.y);
  }
  const countObj = (m) => Object.fromEntries([...m.entries()].sort((a, b) => a[0] - b[0]));
  const gotCounts = countObj(byType);
  const gotMasks = countObj(maskCounts);
  const gotStair = countObj(stairCounts);
  const gotStairUp = countObj(stairUpCounts);
  const gotLadder = countObj(ladderCounts);
  const gotColMinHist = countObj(
    [...colMinNy.values()].reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map()));

  const canon = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))));
  const eqJson = (a, b) => canon(a) === canon(b);
  if (!eqJson(gotCounts, M.targetCounts)) {
    problems.push(`targetCounts 不一致：\n  got ${JSON.stringify(gotCounts)}\n  want ${JSON.stringify(M.targetCounts)}`);
  }
  if (!eqJson(gotMasks, M.paneMaskCounts)) problems.push(`paneMaskCounts ${JSON.stringify(gotMasks)} ≠ ${JSON.stringify(M.paneMaskCounts)}`);
  if (!eqJson(gotStair, M.stairOrientCounts)) problems.push(`stairOrientCounts ${JSON.stringify(gotStair)} ≠ ${JSON.stringify(M.stairOrientCounts)}`);
  if (!eqJson(gotStairUp, M.stairUpdownOrientCounts)) problems.push(`stairUpdownOrientCounts ${JSON.stringify(gotStairUp)} ≠ ${JSON.stringify(M.stairUpdownOrientCounts)}`);
  if (!eqJson(gotLadder, M.ladderMetaCounts)) problems.push(`ladderMetaCounts ${JSON.stringify(gotLadder)} ≠ ${JSON.stringify(M.ladderMetaCounts)}`);
  if (!eqJson(gotColMinHist, M.colMinNyHist)) {
    problems.push(`colMinNyHist ${JSON.stringify(gotColMinHist)} ≠ ${JSON.stringify(M.colMinNyHist)}`);
  }
  if (colMinNy.size !== M.columns) problems.push(`列数 ${colMinNy.size} ≠ 冻结 ${M.columns}`);
  const floorRow = 17 - minY + 1;
  if (floorRow !== END_CITY_FLOOR_ROW) problems.push(`floorRow ${floorRow} ≠ ${END_CITY_FLOOR_ROW}`);

  console.log(`[末地城] 源 ${W}×${H}×${L} / palette ${paletteByIndex.size} 项`);
  console.log(`  内容 ${cells.length} 格 / ${colMinNy.size} 列 / bbox ${gotW}×${height}×${gotD}`
    + ` / 本地区间 x[${minX},${maxX}] z[${minZ},${maxZ}] / floorRow ${floorRow} / 丢弃 ${dropped}`);
  console.log('  目标格数:', JSON.stringify(gotCounts));
  console.log('  玻璃板掩码:', JSON.stringify(gotMasks));
  console.log('  正置台阶:', JSON.stringify(gotStair), ' 倒置台阶:', JSON.stringify(gotStairUp),
    ' 梯子:', JSON.stringify(gotLadder));
  console.log(`  用户修复叠加层：写入 ${overlaySet} 格（其中新增 ${overlayAdded}）/ 删除 ${overlayRemoved} 格`);
  if (problems.length) {
    throw new Error(`[末地城] 产物与冻结指标不一致：\n - ${problems.join('\n - ')}`);
  }
  if (CENSUS) {
    console.log('\n（--census：未写盘）');
    return;
  }

  // 构建 palette（首次出现顺序）+ 扁平 blocks 数组
  const palette = [];
  const palIdx = new Map();
  for (const c of cells) {
    if (!palIdx.has(c.block)) { palIdx.set(c.block, palette.length); palette.push(c.block); }
  }
  const blocks = [];
  for (const c of cells) {
    blocks.push(c.x, c.y, c.z, palIdx.get(c.block), c.meta);
  }
  const json = { version: 1, stride: STRIDE, floorRow: END_CITY_FLOOR_ROW, palette, blocks };
  const fp = endCityInputFingerprint();
  const meta = {
    version: 1,
    source: END_CITY_SOURCE_FILE,
    containerSize: [W, H, L],
    contentCells: cells.length,
    columns: colMinNy.size,
    paletteSize: palette.length,
    droppedCells: dropped,
    floorRow: END_CITY_FLOOR_ROW,
    height: END_CITY_HEIGHT,
    localRange: { minX, maxX, minZ, maxZ },
    targetCounts: gotCounts,
    paneMaskCounts: gotMasks,
    stairOrientCounts: gotStair,
    stairUpdownOrientCounts: gotStairUp,
    ladderMetaCounts: gotLadder,
    colMinNyHist: gotColMinHist,
    userFix: {
      set: overlaySet, added: overlayAdded, removed: overlayRemoved,
      source: 'assets/end-city/src/user-fix.json',
    },
    fingerprints: fp,
  };
  fs.mkdirSync(path.dirname(END_CITY_JSON), { recursive: true });
  fs.writeFileSync(END_CITY_JSON, JSON.stringify(json));
  fs.writeFileSync(END_CITY_META, `${JSON.stringify(meta, null, 2)}\n`);
  const kb = (fs.statSync(END_CITY_JSON).size / 1024).toFixed(1);
  console.log(`\n✓ 末地城 JSON ${kb} KB，${cells.length} 格，${gotW}×${height}×${gotD}，floorRow ${END_CITY_FLOOR_ROW}`
    + `（指纹 ${fp.input}）`);
}

build();
