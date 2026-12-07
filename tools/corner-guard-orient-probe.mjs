// tools/corner-guard-orient-probe.mjs — 角楼附着类（梯子 / 贴墙火把）facing→meta 表的**三方对账**
//
// 用法：node tools/corner-guard-orient-probe.mjs   （只读，不改任何产物）
//
// ## 为什么需要它
// 贴墙类方块的 `facing → 本仓 meta` 映射**不能靠推理**（AGENTS.md 已钉：只能用真实 mesher 实测定）。
// 本探针用**三个互相独立的权威**对账，任一不符即 exit 1：
//
//   ① **蓝图地面真值**（最硬）：蓝图是在 Minecraft 里真实搭的 ⇒ 每个贴墙方块必然贴着某个实心邻格。
//      真值 = 该 facing 全部格子的实心邻格集合的**交集**。
//      ☠️ 交集为空 / 多元素 ⇒ 该 facing **无地面真值**，不下结论（不是判表错）。
//      ☠️ 初版用「多数侧」得出 `east→+x` 这种反结论：火把常摆在墙角，
//        真正贴的那侧只占 1/3 而塔身内墙占 2/3。**多数侧不是真值**。
//
//   ② **原版 blockstate + 模型推导**（独立于本仓）：读 `minecraft-assets-1/data/1.20.2` 的
//      `blocks_states.json`（facing → y 旋转）+ `blocks_models.json`（基准档的墙侧），
//      按 MC 的 y 旋转语义推出每个 facing 的墙侧。**不读本仓任何代码**。
//
//   ③ **本仓真实 mesher**（判「meta → 几何贴哪一侧」）：打 `buildSectionMesh`，
//      按几何质心偏向判墙侧。☠️ 判据是**质心**不是「贴到格边界」——
//      梯子是零厚度单片（实测 spanX = 0.000 落在 x=0.938 而非 1.0），
//      贴边阈值判据会全假阴。
//
// ## 已知边界
// 蓝图里梯子 `facing=south` / `facing=west` 的交集非单元素（贴着墙角）⇒ ① 对它们无判别力，
// 那两档只由 ② + ③ 覆盖。这是**数据本身的限制**，不是探针缺陷，故打印「无真值」而不算失败。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { gunzipSync } from 'node:zlib';
import { buildSectionMesh } from '../src/mesh/mesher.js';
import { createRegistry } from '../src/voxel/block-registry.js';
import { BLOCKS } from '../src/voxel/blocks-data.js';
import {
  CORNER_GUARD_LADDER_FACING_TO_META, CORNER_GUARD_WALL_TORCH_FACING_TO_META,
} from './corner-guard-fingerprint.mjs';

const MC = path.join(os.homedir(), 'jaylli', 'mc', 'minecraft-assets-1', 'data', '1.20.2');
const BP = path.join(os.homedir(), 'jaylli/minecolonies/src/main/resources/blueprints/minecolonies');
const REL = 'fortress/decorations/misc/cornerguard.blueprint';

// ---------------------------------------------------------------- NBT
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
      default: throw new Error(`未知 NBT tag ${t}`);
    }
  }
  buf[p++]; str();
  return pl(10);
}

const root = parseNbt(gunzipSync(fs.readFileSync(path.join(BP, REL))));
const sx = root.size_x, sy = root.size_y, sz = root.size_z;
const pal = root.palette, ints = root.blocks;
const idx = new Array(ints.length * 2);
for (let i = 0; i < ints.length; i++) { idx[i * 2] = (ints[i] >>> 16) & 0xffff; idx[i * 2 + 1] = ints[i] & 0xffff; }
const at = (x, y, z) => (x < 0 || x >= sx || y < 0 || y >= sy || z < 0 || z >= sz)
  ? null : pal[idx[(y * sz + z) * sx + x]];

/**
 * 原版「可作墙」的实心邻格。
 * ☠️ **台阶算墙**（solid，原版火把/梯子可以贴在台阶侧面）——
 *   初版把它排除，导致 (1,5,*) 那 3 格 `facing=east` 的火把只剩 +x 一侧，得出反结论。
 */
const isWall = (e) => e && e.Name && e.Name !== 'minecraft:air'
  && !/water|lava|torch|ladder|rail|lever|button|banner|fence|iron_bars|door|hay_block|leaves|substitution/.test(e.Name);

const DIRS = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };

// ---------------------------------------------------------------- ① 蓝图地面真值
const truth = { ladder: {}, wall_torch: {} };
for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
  const e = at(x, y, z);
  if (!e || !e.Name) continue;
  const kind = e.Name === 'minecraft:ladder' ? 'ladder'
    : e.Name === 'minecraft:wall_torch' ? 'wall_torch' : null;
  if (!kind) continue;
  const walls = new Set();
  for (const [side, [dx, dz]] of Object.entries(DIRS)) {
    if (isWall(at(x + dx, y, z + dz))) walls.add(side);
  }
  const key = `${(e.Properties || {}).facing}`;
  if (!truth[kind][key]) truth[kind][key] = { cells: 0, inter: null, union: new Set() };
  truth[kind][key].cells++;
  for (const w of walls) truth[kind][key].union.add(w);
  truth[kind][key].inter = truth[kind][key].inter === null
    ? walls : new Set([...truth[kind][key].inter].filter((w) => walls.has(w)));
}
console.log('=== ① 蓝图地面真值（交集 = 真值；空或多元素 = 无真值）===');
for (const kind of ['ladder', 'wall_torch']) {
  console.log(`  ${kind}：`);
  for (const [f, v] of Object.entries(truth[kind]).sort()) {
    const inter = [...v.inter].sort();
    console.log(`    facing=${f.padEnd(6)} ${String(v.cells).padStart(3)} 格  `
      + `并集 ${JSON.stringify([...v.union].sort())}  交集 ${JSON.stringify(inter)}`
      + `${inter.length === 1 ? ` → 真值 ${inter[0]}` : ' → 无真值（贴墙角，数据本身无判别力）'}`);
  }
}

// ---------------------------------------------------------------- ② 原版 blockstate + 模型推导
// 基准档墙侧从**原版模型 elements 实测读出**，不凭直觉：
//   · `ladder`：element `from [0,0,15.2] to [16,16,15.2]` ⇒ 薄片贴在 z=15.2/16 ⇒ **墙在 +z**
//   · `template_torch_wall`：element `from [-1,3.5,7]`，绕 z 轴 −22.5° 绕 origin [0,3.5,8]
//     ⇒ 柄根 x≈0（钉在墙面上）、火焰端向 +x 外伸 ⇒ **墙在 −x**
const states = JSON.parse(fs.readFileSync(path.join(MC, 'blocks_states.json'), 'utf8'));
const models = JSON.parse(fs.readFileSync(path.join(MC, 'blocks_models.json'), 'utf8'));

/** 从模型 elements 读基准档墙侧（只认「薄片贴边」与「斜插柄根」两种形态） */
function baseWallSideOf(modelName, kind) {
  const m = models[modelName];
  if (!m) throw new Error(`模型缺失：${modelName}`);
  const els = m.elements || [];
  if (kind === 'ladder') {
    // 零厚度片：取 z（或 x）坐标最靠近 16 的那个 element 的轴
    const e = els[0];
    const z = e.from[2];
    if (Math.abs(e.from[2] - e.to[2]) < 0.01 && z > 8) return '+z';
    if (Math.abs(e.from[2] - e.to[2]) < 0.01 && z < 8) return '-z';
    if (Math.abs(e.from[0] - e.to[0]) < 0.01 && e.from[0] > 8) return '+x';
    if (Math.abs(e.from[0] - e.to[0]) < 0.01 && e.from[0] < 8) return '-x';
    throw new Error(`ladder 模型形态未识别：${JSON.stringify(e)}`);
  }
  // 贴墙火把：斜插，柄根所在端 = 墙侧。取第一个 element 的 from[0]（−1 表示柄根越过 x=0 嵌进墙）
  const e = els[0];
  if (e.from[0] < 0) return '-x';
  if (e.to[0] > 16) return '+x';
  throw new Error(`wall_torch 模型形态未识别：${JSON.stringify(e)}`);
}

/** MC 的 y 旋转（绕 Y 顺时针，俯视）：x → −z，z → x，每 90° 一次 */
function rotateSide(side, y) {
  let [x, z] = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] }[side];
  for (let i = 0; i < y / 90; i++) { const nx = -z, nz = x; x = nx; z = nz; }
  return x > 0 ? '+x' : x < 0 ? '-x' : z > 0 ? '+z' : '-z';
}

const vanilla = { ladder: {}, wall_torch: {} };
for (const [kind, blockName, modelName] of [
  ['ladder', 'ladder', 'ladder'],
  ['wall_torch', 'wall_torch', 'template_torch_wall'],
]) {
  const base = baseWallSideOf(modelName, kind);
  console.log(`\n=== ② 原版推导：${kind} 基准档（${modelName}）墙在 ${base} ===`);
  for (const [k, v] of Object.entries(states[blockName].variants)) {
    const facing = /facing=(\w+)/.exec(k)[1];
    const y = v.y || 0;
    const side = rotateSide(base, y);
    vanilla[kind][facing] = side;
    console.log(`    facing=${facing.padEnd(6)} y=${String(y).padStart(3)}  → 墙在 ${side}`);
  }
}

// ---------------------------------------------------------------- ③ 本仓真实 mesher
const reg = createRegistry();
for (const d of BLOCKS) reg.register(d.name, d);
reg.freeze();
const VIEW = 18, LX = 10, LY = 10, LZ = 10;
const I = (x, y, z) => x + z * VIEW + y * VIEW * VIEW;
const atlasMeta = { tiles: new Proxy({}, { get: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }) }) };
/**
 * meta → 几何贴墙侧（**质心判据**）。
 * ☠️ 不是「贴到格边界」：梯子是零厚度单片（实测 spanX=0.000 落在 x=0.938 而非 1.0），
 *   贴边阈值会全假阴。火把是斜插（bbox x∈[0.703,1.058]）⇒ 质心同样偏墙侧。
 */
function geomSide(blockName, meta) {
  const data = new Uint16Array(VIEW ** 3), m = new Uint8Array(VIEW ** 3), light = new Uint8Array(VIEW ** 3).fill(0xFF);
  data[I(LX, LY, LZ)] = reg.idOf(blockName); m[I(LX, LY, LZ)] = meta;
  const g = buildSectionMesh({ data, light, meta: m }, reg, atlasMeta, 0, 0, 0).cutout;
  const bx = LX - 1, bz = LZ - 1;
  let cx = 0, cz = 0, n = 0;
  for (let i = 0; i < g.positions.length; i += 3) { cx += g.positions[i] - bx; cz += g.positions[i + 2] - bz; n++; }
  cx /= n; cz /= n;
  if (Math.abs(cx - 0.5) > Math.abs(cz - 0.5)) return cx > 0.5 ? '+x' : '-x';
  return cz > 0.5 ? '+z' : '-z';
}
const WALL_OF_META = { 0: '+x', 1: '-x', 2: '+z', 3: '-z' };       // ladder：meta & 3 → WALL_DIRS
const WALL_OF_TORCH_META = { 1: '+x', 2: '-x', 3: '+z', 4: '-z' };  // torch：meta 1..4 → WALL_DIRS[meta-1]

console.log('\n=== ③ 本仓真实 mesher：meta → 几何贴墙侧（质心判据）===');
let bad = 0;
for (const [name, metas, map] of [
  ['native_ladder', [0, 1, 2, 3], WALL_OF_META],
  ['native_torch', [1, 2, 3, 4], WALL_OF_TORCH_META],
]) {
  for (const meta of metas) {
    const g = geomSide(name, meta);
    const ok = g === map[meta];
    if (!ok) bad++;
    console.log(`  ${name.padEnd(14)} meta=${meta} → 几何贴 ${g.padEnd(4)}  WALL_DIRS 期望 ${map[meta].padEnd(4)} ${ok ? '✓' : '✗'}`);
  }
}

// ---------------------------------------------------------------- ④ 三方汇总
console.log('\n=== ④ 三方汇总 ===');
for (const [kind, table, metaToWall, blockName] of [
  ['ladder', CORNER_GUARD_LADDER_FACING_TO_META, WALL_OF_META, 'native_ladder'],
  ['wall_torch', CORNER_GUARD_WALL_TORCH_FACING_TO_META, WALL_OF_TORCH_META, 'native_torch'],
]) {
  for (const [f, v] of Object.entries(truth[kind]).sort()) {
    const meta = table[f];
    const tableSide = metaToWall[meta];
    const meshSide = geomSide(blockName, meta);
    const van = vanilla[kind][f];
    const inter = [...v.inter].sort();
    const truthSide = inter.length === 1 ? inter[0] : null;
    // 表必须同时满足：原版推导 ② 与 mesher ③（两者都必须成立）；
    // 蓝图真值 ① 存在时也必须成立（不存在时不下结论，不算失败）。
    const okVan = tableSide === van;
    const okMesh = tableSide === meshSide;
    const okTruth = truthSide === null || truthSide === tableSide;
    const ok = okVan && okMesh && okTruth;
    if (!ok) bad++;
    console.log(`  ${kind.padEnd(11)} facing=${f.padEnd(6)} ${String(v.cells).padStart(2)} 格`
      + `  蓝图真值 ${String(truthSide ?? '（无）').padEnd(6)}`
      + `  原版 ${van.padEnd(4)}  表 ${tableSide.padEnd(4)}  mesher ${meshSide.padEnd(4)}`
      + `  ${ok ? '✓' : `✗（原版${okVan ? '✓' : '✗'} mesher${okMesh ? '✓' : '✗'} 蓝图${okTruth ? '✓' : '✗'}）`}`);
  }
}
console.log(bad ? `\n✗ ${bad} 项不符 —— 修正 facing→meta 表` : '\n✓ 三方一致（蓝图真值 / 原版推导 / 本仓 mesher）');
process.exitCode = bad ? 1 : 0;
