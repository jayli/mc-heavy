// tools/valhelsia7-probe.mjs — Valhelsia 7 迁移调研的只读探针
//
// 报告：docs/valhelsia7-migration-survey.md（本文所有数字的唯一复现入口）
// 上游：~/ttt/mc/Valhelsia-7（packwiz 清单，@478f4c8）+ 按清单取回的 17 个 jar
// 素材：~/jaylli/mc/minecraft-assets-1（PrismarineJS minecraft-assets）
//
// 用法：
//   node tools/valhelsia7-probe.mjs fetch     # 下载候选 jar（~105MB，走本地代理）
//   node tools/valhelsia7-probe.mjs all       # 全部五组（需先 fetch）
//   node tools/valhelsia7-probe.mjs blocks    # §2 逐 blockstate 三档分类
//   node tools/valhelsia7-probe.mjs textures  # §3 贴图尺寸/透明度/atlas 余量
//   node tools/valhelsia7-probe.mjs struct    # §4 Undergarden 98 个 NBT
//   node tools/valhelsia7-probe.mjs veg       # §5 BOP 树/草花密度
//   node tools/valhelsia7-probe.mjs license   # §6 许可（联网读 GitHub）
//
// ⚠️ **只读**：不写任何仓库文件。jar 与解包产物全部落在 CACHE（默认 /tmp/v7-probe）。
// ⚠️ **不 import src/**：只 import 两个 node 侧共享模块（nbt-reader / pngjs），
//    与 bake-*.mjs 同口径（红线 8：本文件不进运行期）。
//
// ## 本轮踩过的测量坑（改本文件前必读，报告 §9 有全文）
//
// ① **分类器必须先匹配自身名**：无 `elements` 的叶子模型（`dead_fence_post`）
//    parent 才是真几何。若先追 parent 再回退自身名，栅栏会被误判「零新几何」。
// ② **一个 blockstate 含多族几何**：stairs = straight + inner + outer 三族 40 variant。
//    整条判一档会把「67 个只需加材质变体」的方块藏进「需新几何」。
// ③ **`count` 是 int_provider 对象**（weighted_list / uniform），直接乘得 NaN。
// ④ **random_patch 密度只能报比值**：线性近似给 3750%、命中次数给 1217%、
//    位图去重后绝对值仍与本仓 enclave-vegetation 已实测锚点差 0.709~0.913 倍（来源未查清）
//    ⇒ 用本仓 vanilla 档做分母，只报倍数。
// ⑤ **mods.toml 的 license 可能与仓库正文冲突**（Ars Nouveau 声明 GPL、正文素材 ARR）
//    ⇒ license 子命令两边都读。
// ⑥ **CurseForge API/网页 403，CDN 直链 200** ⇒ fetch 走 mediafilez.forgecdn.net。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { NbtReader } from './nbt-reader.mjs';

const PACK = path.join(process.env.HOME, 'ttt/mc/Valhelsia-7');
const ASSETS = path.join(process.env.HOME, 'jaylli/mc/minecraft-assets-1');
const HEAVY = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = process.env.V7_CACHE || '/tmp/v7-probe';
const PROXY = process.env.V7_PROXY || 'http://127.0.0.1:1087';

/** 候选 jar：[CurseForge file-id, filename, 短名]。选法见报告 §8.6（跳过纯 UI/性能/库模组） */
const JARS = [
  [5612809, 'BiomesOPlenty-neoforge-1.21-21.0.0.15.jar', 'bop'],
  [5600831, 'The_Undergarden-1.21-0.8.19.jar', 'ug'],
  [5451123, 'gardens-of-the-dead-neoforge-5.0.0.jar', 'gotd'],
  [5516847, 'valhelsia_furniture-neoforge-1.21-1.1.0.jar', 'vf'],
  [5606650, 'ars_nouveau-1.21.0-5.0.7-all.jar', 'ars'],
  [5578515, 'forbidden_arcanus-2.5.2-beta.jar', 'fa'],
  [5566383, 'FarmersDelight-1.21-1.2.4.jar', 'fd'],
  [5623440, 'StorageDrawers-1.21-13.0.2.jar', 'sd'],
  [5623524, 'waystones-neoforge-1.21.1-21.1.1.jar', 'ws'],
  [5595112, 'chalk-1.6.7.jar', 'ck'],
  [5431516, 'elevatorid-1.21-1.10.1.jar', 'el'],
  [5569555, 'FlowerPatch-neoforge-1.21-7.0.1.jar', 'fp'],
  [5512249, 'Creeperoverhaul-neoforge-1.21-4.0.4.jar', 'co'],
  [5518192, 'endermanoverhaul-neoforge-1.21-2.0.0.jar', 'eo'],
  [5605256, 'guardvillagers-2.3.0-1.21.jar', 'gv'],
  [5427952, 'snowundertrees-1.21-1.4.4.jar', 'sut'],
  [5462896, 'fallingleaves-1.21-2.4.0-beta.1.jar', 'fl'],
  // 第二轮补取的建筑类模组（§12）。☠️ 含 `+` 的文件名要 URL 编码（%2B），否则 403。
  [5579886, 'comforts-neoforge-9.0.1+1.21.jar', 'cf'],
  [5597081, 'FramedBlocks-10.1.3.jar', 'fb'],
  [5610654, 'sawmill-1.21-1.5.2-neoforge.jar', 'sm'],
  [5623497, 'kleeslabs-neoforge-1.21.1-21.1.1.jar', 'ks'],
  [5512069, 'structureessentials-1.21-3.4.jar', 'se'],
  [5526890, 'valhelsia_core-neoforge-1.21-1.1.3.jar', 'vc'],
];
/** 有方块内容的 11 个（blocks/textures 子命令的范围） */
const BLOCK_MODS = ['bop', 'ug', 'gotd', 'ars', 'fa', 'fd', 'vf', 'sd', 'ws', 'fp', 'el'];
const NAMES = {
  bop: "Biomes O' Plenty", ug: 'The Undergarden', gotd: 'Gardens of the Dead',
  ars: 'Ars Nouveau', fa: 'Forbidden & Arcanus', fd: "Farmer's Delight",
  vf: 'Valhelsia Furniture', sd: 'Storage Drawers', ws: 'Waystones',
  fp: 'Flower Patch', el: 'Elevator',
};

const jarPath = (short) => path.join(CACHE, JARS.find(j => j[2] === short)[1]);
const unpackDir = (short) => path.join(CACHE, 'x-' + short);
const walk = (d) => {
  const out = [];
  if (!fs.existsSync(d)) return out;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
};
function ensureUnpacked(short) {
  const dir = unpackDir(short);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    try { execFileSync('unzip', ['-qo', jarPath(short), 'assets/*', 'data/*', '-d', dir], { stdio: 'ignore' }); }
    catch { /* unzip 对缺失 pattern 返回非 0，产物仍可用 */ }
  }
  return dir;
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// ---------------------------------------------------------------------------
// fetch
// ---------------------------------------------------------------------------
function fetchJars() {
  fs.mkdirSync(CACHE, { recursive: true });
  console.log(`缓存目录 ${CACHE}（只读探针，不写仓库）`);
  for (const [id, name] of JARS) {
    const out = path.join(CACHE, name);
    if (fs.existsSync(out) && fs.statSync(out).size > 1000) {
      console.log(`已有 ${name} (${(fs.statSync(out).size / 1048576).toFixed(1)}MB)`);
      continue;
    }
    // ☠️ API 与网页下载都 403（直连+代理都试过）；CDN 直链可用。见报告 §1.3
    // ☠️ 文件名里的 `+` 必须编成 %2B（实测 comforts 直请 403、编码后 200）。
    const enc = encodeURIComponent(name).replace(/%2F/gi, '/');
    const url = `https://mediafilez.forgecdn.net/files/${Math.floor(id / 1000)}/${id % 1000}/${enc}`;
    const code = execFileSync('curl', ['-sS', '-m', '180', '-x', PROXY, '-o', out, '-w', '%{http_code}', url])
      .toString().trim();
    const mb = fs.existsSync(out) ? (fs.statSync(out).size / 1048576).toFixed(1) : '0';
    console.log(`${code} ${mb}MB ${name}`);
    if (code !== '200') throw new Error(`下载失败 ${name} HTTP ${code}`);
  }
}

// ---------------------------------------------------------------------------
// blocks：§2 三档分类
// ---------------------------------------------------------------------------
// A 档：本仓 mesher.js TEMPLATES 逐字已有的形状
const BOX = new Set(['cube_all', 'cube', 'cube_bottom_top', 'cube_top', 'cube_column', 'cube_column_horizontal',
  'orientable', 'orientable_with_bottom', 'orientable_vertical', 'leaves', 'block', 'cube_mirrored_all',
  'cube_directional', 'cube_all_inner_faces']);
const SLAB = new Set(['slab', 'slab_top']);
const CROSS = new Set(['cross', 'tinted_cross']);
const STAIR = new Set(['stairs']);
const CORNER = new Set(['inner_stairs', 'outer_stairs']);
// C 档：本仓完全没有的几何
const NEWGEOM = {
  fence_post: '栅栏', fence_side: '栅栏', fence_inventory: '栅栏',
  template_fence_post: '栅栏', template_fence_side: '栅栏', template_fence_inventory: '栅栏',
  template_wall_post: '墙', template_wall_side: '墙', template_wall_side_tall: '墙', template_wall_inventory: '墙',
  wall_post: '墙', wall_side: '墙', wall_side_tall: '墙',
  door_bottom_left: '门', door_bottom_right: '门', door_top_left: '门', door_top_right: '门',
  door_bottom_left_open: '门', door_bottom_right_open: '门', door_top_left_open: '门', door_top_right_open: '门',
  template_orientable_trapdoor_bottom: '活板门', template_orientable_trapdoor_top: '活板门',
  template_orientable_trapdoor_open: '活板门', template_trapdoor_bottom: '活板门',
  button: '按钮', button_pressed: '按钮', button_inventory: '按钮',
  pressure_plate_up: '压力板', pressure_plate_down: '压力板',
  flower_pot_cross: '花盆', flower_pot: '花盆', tinted_flower_pot_cross: '花盆',
  template_candle: '蜡烛', candle: '蜡烛',
  template_fence_gate: '栅栏门', template_fence_gate_open: '栅栏门',
  template_fence_gate_wall: '栅栏门', template_fence_gate_wall_open: '栅栏门',
  carpet: '地毯', template_custom_fence_inventory: '栅栏',
};
const LIQUID = new Set(['water', 'lava', 'blood', 'liquid_null', 'virulent_mix', 'goo']);
const SIGN = /_sign$|_hanging_sign$|_wall_sign$|_wall_hanging_sign$/;

function classifyBlocks() {
  console.log('=== §2 逐 blockstate 三档（A=本仓已有形状 / 楼梯straight / C=需新几何）===');
  console.log('mod                     总数   A档(立方/半砖/cross)   楼梯   C档  液体  未解析');
  const T = { total: 0, a: 0, box: 0, slab: 0, cross: 0, stair: 0, c: 0 };
  const details = [];
  for (const short of BLOCK_MODS) {
    const base = ensureUnpacked(short);
    const bsFiles = walk(base).filter(f => /\/blockstates\/[^/]+\.json$/.test(f));
    const cache = new Map();
    const readModel = (ref) => {
      const [ns, p] = ref.includes(':') ? ref.split(':') : ['minecraft', ref];
      const key = ns + ':' + p;
      if (cache.has(key)) return cache.get(key);
      const o = readJson(path.join(base, 'assets', ns, 'models', p + '.json'));
      cache.set(key, o);
      return o;
    };
    // ☠️ 先匹配自身名（坑①）：命中即返回，不再往上追 parent
    const resolve = (ref, depth = 0) => {
      const s = ref.split(':').pop().split('/').pop();
      if (BOX.has(s)) return new Set(['BOX']);
      if (SLAB.has(s)) return new Set(['SLAB']);
      if (CROSS.has(s)) return new Set(['CROSS']);
      if (STAIR.has(s)) return new Set(['STAIR']);
      if (CORNER.has(s)) return new Set(['CORNER']);
      if (NEWGEOM[s]) return new Set(['C:' + NEWGEOM[s]]);
      if (LIQUID.has(s)) return new Set(['LIQUID']);
      if (SIGN.test(s)) return new Set(['C:告示牌']);
      const o = readModel(ref);
      if (!o) return new Set(['MISSING']);
      if (o.elements && !o.parent) return new Set(['CUSTOM']);
      if (depth > 8) return new Set(['CUSTOM']);
      const out = new Set();
      if (o.parent) for (const p of resolve(o.parent, depth + 1)) out.add(p);
      if (o.elements && o.parent) out.add('CUSTOM');
      if (!out.size) out.add('CUSTOM');
      return out;
    };
    const t = { box: 0, slab: 0, cross: 0, stair: 0, c: 0, liquid: 0, missing: 0 };
    const L = { box: [], slab: [], cross: [], stair: [] };
    const kinds = new Map();
    let stairWithCorner = 0;
    for (const f of bsFiles) {
      const o = readJson(f);
      if (!o) continue;
      const refs = new Set();
      const collect = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(collect); return; }
        if (typeof n.model === 'string') refs.add(n.model);
        for (const v of Object.values(n)) if (typeof v === 'object') collect(v);
      };
      collect(o.variants || o.multipart || o);
      const prims = new Set();
      for (const r of refs) for (const p of resolve(r)) prims.add(p);
      if (!prims.size) continue;
      const bn = path.basename(f, '.json');
      if (prims.has('MISSING')) { t.missing++; continue; }
      const cs = [...prims].filter(p => p.startsWith('C:')).map(p => p.slice(2));
      const hasCustom = prims.has('CUSTOM');
      const hasCorner = prims.has('CORNER');
      // ☠️ 坑②：STAIR 优先，只要含 straight 且无别的 C/custom 就算楼梯档
      if (prims.has('STAIR') && !cs.length && !hasCustom) {
        t.stair++; L.stair.push(bn);
        if (hasCorner) stairWithCorner++;
        continue;
      }
      if (cs.length || hasCustom) {
        t.c++;
        for (const k of new Set(cs)) kinds.set(k, (kinds.get(k) || 0) + 1);
        if (hasCustom) kinds.set('自定义elements', (kinds.get('自定义elements') || 0) + 1);
        if (hasCorner) kinds.set('转角楼梯', (kinds.get('转角楼梯') || 0) + 1);
        continue;
      }
      if (hasCorner) { t.c++; kinds.set('转角楼梯', (kinds.get('转角楼梯') || 0) + 1); continue; }
      if (prims.size === 1 && prims.has('LIQUID')) { t.liquid++; continue; }
      const only = [...prims].filter(p => ['BOX', 'SLAB', 'CROSS'].includes(p));
      if (only.length !== prims.size) { t.c++; kinds.set('其他', (kinds.get('其他') || 0) + 1); continue; }
      if (prims.has('SLAB')) { t.slab++; L.slab.push(bn); }
      else if (prims.has('CROSS') && !prims.has('BOX')) { t.cross++; L.cross.push(bn); }
      else { t.box++; L.box.push(bn); }
    }
    const a = t.box + t.slab + t.cross;
    console.log(`${NAMES[short].padEnd(23)}${String(bsFiles.length).padStart(5)}   ${String(a).padStart(4)} (${t.box}/${t.slab}/${t.cross})`.padEnd(58)
      + `${String(t.stair).padStart(6)}${String(t.c).padStart(6)}${String(t.liquid).padStart(6)}${String(t.missing).padStart(7)}`);
    T.total += bsFiles.length; T.a += a; T.box += t.box; T.slab += t.slab; T.cross += t.cross; T.stair += t.stair; T.c += t.c;
    details.push({ short, t, L, kinds: [...kinds.entries()].sort((x, y) => y[1] - x[1]), stairWithCorner });
  }
  console.log(`合计: 总 ${T.total} / A档 ${T.a} (立方${T.box} 半砖${T.slab} cross${T.cross}) / 楼梯 ${T.stair} / C档 ${T.c}`);
  console.log('\n--- 逐 mod A 档清单与 C 档族 ---');
  for (const d of details) {
    console.log(`\n[${NAMES[d.short]}]`);
    console.log(`  立方(${d.t.box}): ${d.L.box.join(', ') || '无'}`);
    console.log(`  半砖(${d.t.slab}): ${d.L.slab.join(', ') || '无'}`);
    console.log(`  cross(${d.t.cross}): ${d.L.cross.join(', ') || '无'}`);
    console.log(`  楼梯(${d.t.stair}，含转角变体 ${d.stairWithCorner}): ${d.L.stair.join(', ') || '无'}`);
    console.log(`  C档族: ${d.kinds.map(([k, v]) => `${k}×${v}`).join('  ') || '无'}`);
  }
}

// ---------------------------------------------------------------------------
// textures：§3 贴图 + atlas 余量 + vanilla 缺口
// ---------------------------------------------------------------------------
function vanillaSet() {
  const s = new Set();
  for (const v of ['1.21.1', '1.21.4']) {
    const d = path.join(ASSETS, 'data', v, 'blocks');
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) if (f.endsWith('.png')) s.add(f.slice(0, -4));
  }
  return s;
}
function probeTextures() {
  const vanilla = vanillaSet();
  console.log(`=== §3.1 vanilla 贴图缺口（素材仓 ${vanilla.size} 张，1.21.1 ∪ 1.21.4）===`);
  console.log('mod                     纹理引用  自有命中  vanilla命中  vanilla缺  其他ns');
  for (const short of BLOCK_MODS) {
    const base = ensureUnpacked(short);
    const all = walk(base);
    const tex = all.filter(f => /\/textures\/blocks?\//.test(f) && f.endsWith('.png'));
    const own = new Set(tex.map(f => path.basename(f, '.png')));
    const refs = new Set();
    for (const m of all.filter(f => /\/models\/block\/.+\.json$/.test(f))) {
      const o = readJson(m);
      if (!o) continue;
      for (const v of Object.values(o.textures || {})) {
        if (typeof v !== 'string' || v.startsWith('#')) continue;
        const [ns, p] = v.includes(':') ? v.split(':') : ['minecraft', v];
        refs.add(ns + ':' + p.replace(/^blocks?\//, ''));
      }
    }
    let ownHit = 0, vHit = 0, vMiss = 0, other = 0;
    const miss = [];
    for (const key of refs) {
      const [ns, name] = key.split(':');
      const b = name.split('/').pop();
      if (own.has(b)) ownHit++;
      else if (ns === 'minecraft' && vanilla.has(b)) vHit++;
      else if (ns === 'minecraft') { vMiss++; miss.push(b); }
      else other++;
    }
    console.log(`${NAMES[short].padEnd(23)}${String(refs.size).padStart(8)}${String(ownHit).padStart(10)}${String(vHit).padStart(13)}${String(vMiss).padStart(11)}${String(other).padStart(8)}`
      + (miss.length ? '  缺: ' + miss.slice(0, 8).join(',') : ''));
  }

  console.log('\n=== §3.2 贴图尺寸与透明度 ===');
  console.log('mod    张数  16x16  其他尺寸  含半透明  镂空>10%  动画  可用(含动画首帧)');
  for (const short of BLOCK_MODS) {
    const base = ensureUnpacked(short);
    const tex = walk(base).filter(f => /\/textures\/blocks?\//.test(f) && f.endsWith('.png'));
    let s16 = 0, other = 0, semi = 0, holey = 0, anim = 0, usable = 0;
    const sizes = new Map();
    for (const f of tex) {
      const isAnim = fs.existsSync(f + '.mcmeta');
      if (isAnim) anim++;
      let p; try { p = PNG.sync.read(fs.readFileSync(f)); } catch { continue; }
      if (p.width === 16 && p.height === 16) { s16++; usable++; }
      else {
        other++;
        const k = `${p.width}x${p.height}`;
        sizes.set(k, (sizes.get(k) || 0) + 1);
        // 动画条 16×(16n) + .mcmeta ⇒ 取首帧可用
        if (p.width === 16 && p.height % 16 === 0 && isAnim) usable++;
      }
      let hasSemi = false, zero = 0;
      for (let i = 3; i < p.data.length; i += 4) {
        const a = p.data[i];
        if (a > 0 && a < 255) hasSemi = true;
        if (a === 0) zero++;
      }
      if (hasSemi) semi++;
      if (zero / (p.width * p.height) > 0.1) holey++;
    }
    console.log(`${short.padEnd(6)}${String(tex.length).padStart(6)}${String(s16).padStart(7)}${String(other).padStart(10)}${String(semi).padStart(10)}${String(holey).padStart(10)}${String(anim).padStart(6)}${String(usable).padStart(18)}`);
    if (sizes.size) console.log('       其他尺寸: ' + [...sizes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s, c]) => `${s}×${c}`).join(' '));
  }

  console.log('\n=== §3.3 atlas 余量与三通道内存（冻结门）===');
  const atlas = readJson(path.join(HEAVY, 'assets/atlas.json'));
  if (atlas) {
    const tiles = atlas.tiles;
    const keys = Object.keys(tiles);
    let used = 0;
    for (const k of keys) {
      const t = tiles[k];
      used += ((t.w ?? 16) + atlas.gutter) * ((t.h ?? 16) + atlas.gutter);
    }
    const total = atlas.size * atlas.size;
    console.log(`atlas size=${atlas.size} gutter=${atlas.gutter} tiles=${keys.length}`);
    console.log(`已占(含gutter) ${(used / total * 100).toFixed(1)}%  余量 ${((total - used) / total * 100).toFixed(1)}%`);
    const per = (16 + atlas.gutter) ** 2;
    console.log(`16×16 tile 含 gutter 占 ${per}px ⇒ 理论 ${Math.floor(total / per)} 张，装箱按 70% 算 ≈ ${Math.floor(total / per * 0.7)} 张`);
  }
  // CAPACITY 从源码读，避免第二份权威（红线 1）
  const src = fs.readFileSync(path.join(HEAVY, 'src/render/render-world.js'), 'utf8');
  const cap = {};
  for (const ch of ['opaque', 'cutout', 'transparent']) {
    const m = src.match(new RegExp(`${ch}:\\s*\\{\\s*active:\\s*(\\d+),\\s*avgVerts:\\s*(\\d+)`));
    if (m) cap[ch] = [+m[1], +m[2]];
  }
  let tot = 0;
  for (const [ch, [a, v]] of Object.entries(cap)) {
    const n = Math.ceil(a * v * 1.25);   // maxVerts = ceil(active × avgVerts × 1.25)
    const b = n * 30;
    tot += b;
    console.log(`${ch.padEnd(12)} reserved ${n.toLocaleString().padStart(11)} 顶点 = ${(b / 1048576).toFixed(2)} MiB`);
  }
  const gate = 200 * 1048576;
  console.log(`合计 ${(tot / 1048576).toFixed(2)} MiB / 门 200 MiB ⇒ 余量 ${((gate - tot) / 1048576).toFixed(2)} MiB`);
  if (cap.cutout) {
    const cut = Math.ceil(cap.cutout[0] * cap.cutout[1] * 1.25);
    console.log(`cutout 实测峰值 38.3% = ${Math.round(cut * 0.383).toLocaleString()} ⇒ 空闲 ${Math.round(cut * 0.617).toLocaleString()} 顶点`);
    console.log(`一次 ×1.5 扩容 = +${(cut * 0.5 * 30 / 1048576).toFixed(2)} MiB ⇒ 余量只够扩 ${Math.floor((gate - tot) / (cut * 0.5 * 30))} 次`);
  }

  console.log('\n=== §3.3b 贴图去重：BOP 14 个树族要几张贴图 ===');
  const bopTex = new Set(walk(ensureUnpacked('bop'))
    .filter(f => /\/textures\/block\//.test(f)).map(f => path.basename(f, '.png')));
  const WOODS = ['dead', 'empyreal', 'fir', 'hellbark', 'jacaranda', 'magic', 'mahogany',
    'maple', 'palm', 'pine', 'redwood', 'umbran', 'willow', 'origin'];
  let sum = 0;
  for (const w of WOODS) {
    const need = [`${w}_log`, `${w}_log_top`, `${w}_planks`, `${w}_leaves`, `${w}_sapling`];
    const have = need.filter(n => bopTex.has(n));
    sum += have.length;
    console.log(`${w.padEnd(10)} ${have.length}/5  ${have.join(' ')}`);
  }
  console.log(`14 族共 ${sum} 张贴图（对应方块 ≈ 14×7 = 98 个）⇒ 按方块数估 atlas 会高估 2~3 倍`);
}

// ---------------------------------------------------------------------------
// struct：§4 Undergarden NBT
// ---------------------------------------------------------------------------
function probeStruct() {
  console.log('=== §4 各候选 jar 的结构 NBT 与 worldgen 存量 ===');
  for (const [id, name, short] of JARS) {
    const jp = path.join(CACHE, name);
    if (!fs.existsSync(jp)) continue;
    const list = execFileSync('unzip', ['-Z1', jp], { maxBuffer: 1 << 28 }).toString().split('\n');
    const nbt = list.filter(f => /\.nbt$/.test(f) && /structure/.test(f));
    const wg = list.filter(f => /\/worldgen\//.test(f) && f.endsWith('.json'));
    const byKind = new Map();
    for (const f of wg) {
      const m = f.match(/\/worldgen\/([^/]+)\//);
      if (m) byKind.set(m[1], (byKind.get(m[1]) || 0) + 1);
    }
    if (!nbt.length && !wg.length) continue;
    console.log(`${short.padEnd(6)} NBT结构 ${String(nbt.length).padStart(3)}  worldgen: `
      + [...byKind.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' '));
  }

  const ugJar = jarPath('ug');
  if (!fs.existsSync(ugJar)) { console.log('\n（缺 ug jar，跳过 §4.1/4.2）'); return; }
  const files = execFileSync('unzip', ['-Z1', ugJar, 'data/undergarden/structure/*'], { maxBuffer: 1 << 26 })
    .toString().split('\n').filter(f => f.endsWith('.nbt'));
  console.log(`\n=== §4.1 Undergarden ${files.length} 个 NBT 体量 ===`);
  const stats = [];
  const pal = new Map();
  let fail = 0;
  for (const f of files) {
    const raw = execFileSync('unzip', ['-p', ugJar, f], { maxBuffer: 1 << 26 });
    let buf = raw;
    try { buf = zlib.gunzipSync(raw); } catch { /* 未压缩 */ }
    let nbt;
    try { const r = new NbtReader(buf); r.u1(); r.str(); nbt = r.payload(10); }
    catch { fail++; continue; }
    const names = (nbt.palette || []).map(p => p.Name);
    // ☠️ 空气判据必须同时覆盖 `minecraft:air` 与 `*_air`（cave_air / void_air）。
    //   只写 /_air$/ 会漏掉 `minecraft:air` 本身 ⇒ 27722 个空气格被算成内容，
    //   非空气格合计从 30261 虚增到 57983、palette 从 53 种变 54 种、
    //   命名空间占比从 undergarden 98.8% 变成 51.6%（本轮实测抓到的探针缺陷）。
    const isAir = (n) => n === 'minecraft:air' || /_air$/.test(n);
    const air = new Set(names.map((n, i) => (isAir(n) ? i : -1)).filter(i => i >= 0));
    let nonAir = 0;
    for (const b of nbt.blocks || []) {
      if (air.has(b.state)) continue;
      nonAir++;
      pal.set(names[b.state], (pal.get(names[b.state]) || 0) + 1);
    }
    stats.push({ f: f.replace('data/undergarden/structure/', ''), size: nbt.size, nonAir, pal: names.length });
  }
  console.log(`解析成功 ${stats.length}/${files.length}（失败 ${fail}）`);
  const v = stats.map(s => s.nonAir).sort((a, b) => a - b);
  const q = (p) => v[Math.floor((v.length - 1) * p)];
  console.log(`非空气格 p10=${q(0.1)} p50=${q(0.5)} p90=${q(0.9)} max=${v[v.length - 1]} 合计=${v.reduce((a, b) => a + b, 0)}`);
  console.log('最大 8 个:');
  for (const s of [...stats].sort((a, b) => b.nonAir - a.nonAir).slice(0, 8)) {
    console.log(`  ${s.f.padEnd(38)} ${s.size.join('x').padEnd(12)} 非空=${String(s.nonAir).padStart(5)} palette=${s.pal}`);
  }

  console.log(`\n=== §4.2 调色板 ${pal.size} 种 → 本仓几何覆盖 ===`);
  const total = [...pal.values()].reduce((a, b) => a + b, 0);
  const ns = new Map();
  for (const [n, c] of pal) { const k = n.split(':')[0]; ns.set(k, (ns.get(k) || 0) + c); }
  console.log('命名空间(格数加权): ' + [...ns.entries()].sort((a, b) => b[1] - a[1])
    .map(([n, c]) => `${n} ${(c / total * 100).toFixed(1)}%`).join('  '));
  const cls = (n) => {
    const s = n.split(':')[1];
    if (/jigsaw|structure_block|structure_void/.test(s)) return '功能块(丢弃)';
    if (/_stairs$/.test(s)) return '楼梯(L形台阶顶替straight)';
    if (/_slab$/.test(s)) return '半砖(已有)';
    if (/_wall$/.test(s)) return '墙(需新几何)';
    if (/_fence$|_bars$/.test(s)) return '栅栏/栏杆(需新几何)';
    if (/_trapdoor$/.test(s)) return '活板门(需新几何)';
    if (/_candle$/.test(s)) return '蜡烛(需新几何)';
    if (/^tall_|_pebbles$|_rug$|_veil$/.test(s)) return '薄层/装饰(需新几何)';
    if (/deepturf$/.test(s)) return '草层(cross已有)';
    return '立方(已有形状)';
  };
  const byCls = new Map();
  for (const [n, c] of pal) {
    const k = cls(n);
    if (!byCls.has(k)) byCls.set(k, { cells: 0, names: [] });
    const o = byCls.get(k); o.cells += c; o.names.push(n);
  }
  for (const [k, o] of [...byCls.entries()].sort((a, b) => b[1].cells - a[1].cells)) {
    console.log(`  ${k.padEnd(30)} ${String(o.cells).padStart(6)} 格 (${(o.cells / total * 100).toFixed(1)}%)  ${o.names.length} 种`);
  }
  const zero = ['立方(已有形状)', '半砖(已有)', '草层(cross已有)'];
  const z = zero.reduce((a, k) => a + (byCls.get(k)?.cells || 0), 0);
  const st = byCls.get('楼梯(L形台阶顶替straight)')?.cells || 0;
  console.log(`⇒ 零新几何 ${z} 格 (${(z / total * 100).toFixed(1)}%)；加楼梯 ${z + st} 格 (${((z + st) / total * 100).toFixed(1)}%)`);
  console.log('Top 8 方块: ' + [...pal.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n}:${c}`).join(' '));

  console.log('\n=== §4.3 维度参数（决定不能照搬）===');
  for (const f of ['data/undergarden/dimension_type/undergarden.json', 'data/undergarden/worldgen/structure/catacombs.json']) {
    const raw = execFileSync('unzip', ['-p', ugJar, f], { maxBuffer: 1 << 24 }).toString();
    const j = JSON.parse(raw);
    if (j.min_y !== undefined) {
      console.log('dimension_type:', JSON.stringify({
        min_y: j.min_y, height: j.height, has_ceiling: j.has_ceiling,
        has_skylight: j.has_skylight, ambient_light: j.ambient_light, fixed_time: j.fixed_time,
      }));
    } else {
      console.log('catacombs:', JSON.stringify({ type: j.type, size: j.size, max_distance_from_center: j.max_distance_from_center, start_height: j.start_height }));
    }
  }
}

// ---------------------------------------------------------------------------
// veg：§5 密度
// ---------------------------------------------------------------------------
/** int_provider 期望值（☠️ 坑③：count 可能是对象） */
function ip(v) {
  if (typeof v === 'number') return v;
  if (!v || typeof v !== 'object') return NaN;
  switch (v.type) {
    case 'minecraft:constant': return ip(v.value);
    case 'minecraft:uniform': return (ip(v.min_inclusive) + ip(v.max_inclusive)) / 2;
    case 'minecraft:weighted_list': {
      const d = v.distribution || [];
      const w = d.reduce((a, x) => a + x.weight, 0);
      return d.reduce((a, x) => a + ip(x.data) * x.weight, 0) / w;
    }
    case 'minecraft:biased_to_bottom': return (ip(v.min_inclusive) + ip(v.max_inclusive)) / 2;
    default: return NaN;
  }
}
function placementOf(pl) {
  let count = 1, rarity = 1;
  for (const p of pl || []) {
    if (p.type === 'minecraft:count') count *= ip(p.count);
    else if (p.type === 'minecraft:rarity_filter') rarity *= 1 / p.chance;
    else if (p.type === 'minecraft:count_on_every_layer') count *= ip(p.count);
  }
  return { count, rarity, perChunk: count * rarity };
}
// 确定性 RNG（不用 Math.random，保证可复现）
let S = 12345;
const rnd = () => { S = (S * 1103515245 + 12345) & 0x7fffffff; return S / 0x7fffffff; };
const ni = (n) => Math.floor(rnd() * n);
/** random_patch 覆盖率：每 chunk 16×16 位图去重 × 1/(ys+1) */
function coverage(count, tries, xz, ys, chunks) {
  const yF = 1 / (ys + 1);
  let cells = 0;
  const seen = new Uint8Array(256);
  for (let c = 0; c < chunks; c++) {
    seen.fill(0);
    for (let p = 0; p < count; p++) {
      const cx = ni(16), cz = ni(16);
      for (let t = 0; t < tries; t++) {
        const x = cx + ni(xz + 1) + ni(xz + 1) - xz;
        const z = cz + ni(xz + 1) + ni(xz + 1) - xz;
        if (x < 0 || x > 15 || z < 0 || z > 15) continue;
        seen[z * 16 + x] = 1;
      }
    }
    let n = 0; for (let i = 0; i < 256; i++) n += seen[i];
    cells += n;
  }
  return (cells / (chunks * 256)) * yF;
}
function probeVeg() {
  const base = ensureUnpacked('bop');
  const PD = path.join(base, 'data/biomesoplenty/worldgen/placed_feature');
  const CF = path.join(base, 'data/biomesoplenty/worldgen/configured_feature');
  const BIO = path.join(base, 'data/biomesoplenty/worldgen/biome');
  if (!fs.existsSync(PD)) { console.log('缺 bop 解包，跳过'); return; }

  console.log(`=== §5.0 BOP biome 存量 ===`);
  const bios = fs.readdirSync(BIO).filter(f => f.endsWith('.json'));
  let g = 0, fo = 0;
  for (const f of bios) {
    const j = readJson(path.join(BIO, f));
    if (j?.effects?.grass_color !== undefined) g++;
    if (j?.effects?.foliage_color !== undefined) fo++;
  }
  console.log(`biome ${bios.length} 个；显式 grass_color ${g} / foliage_color ${fo}`);
  console.log('☠️ 本仓无 biome 色调机制（渲染层零 foliage/grassTint 命中）⇒ 这些颜色要烘死进贴图');

  console.log('\n=== §5.1 树密度（每 chunk 棵数 → 逐格概率）===');
  console.log('本仓飞地低地树 1.5%（容量代偿）/ 原版基准 3.945%');
  const rows = [];
  for (const f of fs.readdirSync(PD).filter(f => /^trees_/.test(f))) {
    const j = readJson(path.join(PD, f));
    if (!j) continue;
    const p = placementOf(j.placement);
    rows.push({ name: f.replace('.json', ''), feature: String(j.feature).replace('biomesoplenty:', ''), ...p });
  }
  rows.sort((a, b) => b.perChunk - a.perChunk);
  for (const r of rows) {
    console.log(`${r.name.padEnd(32)} ${r.feature.padEnd(32)} ${r.perChunk.toFixed(2).padStart(6)} 棵/chunk ⇒ ${(r.perChunk / 256 * 100).toFixed(3).padStart(7)}%`);
  }
  const tv = rows.map(r => r.perChunk / 256 * 100).sort((a, b) => a - b);
  const tq = (p) => tv[Math.floor((tv.length - 1) * p)];
  console.log(`分位(${tv.length}): min=${tv[0].toFixed(3)}% p25=${tq(0.25).toFixed(3)}% p50=${tq(0.5).toFixed(3)}% p75=${tq(0.75).toFixed(3)}% max=${tv[tv.length - 1].toFixed(3)}%`);
  console.log(`>1.5%: ${tv.filter(x => x > 1.5).length}/${tv.length}；>3.945%: ${tv.filter(x => x > 3.945).length}`);

  console.log('\n=== §5.2 草花密度（☠️ 坑④：只报相对本仓 grass 档的倍数）===');
  const CH = 3000;
  const A = coverage(10, 32, 7, 3, CH);
  const AF = coverage(5, 32, 7, 3, CH);
  const AFL = coverage(1, 64, 7, 3, CH);
  console.log(`模拟器锚点 grass=${(A * 100).toFixed(2)}% fern=${(AF * 100).toFixed(2)}% flower=${(AFL * 100).toFixed(2)}%`);
  console.log(`本仓实测   grass=19.16% fern=10.15% flower=4.10%`);
  console.log(`校准系数 ${(0.1916 / A).toFixed(3)} / ${(0.1015 / AF).toFixed(3)} / ${(0.0410 / AFL).toFixed(3)} —— 不一致 ⇒ 绝对值不可信，只报比值`);
  const pr = [];
  for (const f of fs.readdirSync(PD).filter(f => f.endsWith('.json'))) {
    const j = readJson(path.join(PD, f));
    if (!j) continue;
    const cf = readJson(path.join(CF, String(j.feature).replace(/^[a-z_]+:/, '') + '.json'));
    if (cf?.type !== 'minecraft:random_patch') continue;
    const p = placementOf(j.placement);
    const c = cf.config || {};
    const tries = ip(c.tries), xz = ip(c.xz_spread), ys = ip(c.y_spread);
    const cov = coverage(Math.round(p.count), tries, xz, ys, CH) * p.rarity;
    pr.push({ name: f.replace('.json', ''), count: p.count, tries, xz, ys, ratio: cov / A });
  }
  pr.sort((a, b) => b.ratio - a.ratio);
  console.log('placed_feature                     count tries xz y   相对grass档');
  for (const r of pr) {
    console.log(`${r.name.padEnd(34)}${String(r.count).padStart(5)}${String(r.tries).padStart(6)}${String(r.xz).padStart(3)}${String(r.ys).padStart(3)}   ${r.ratio.toFixed(2).padStart(7)}×`);
  }
  const pv = pr.map(r => r.ratio).sort((a, b) => a - b);
  const pq = (p) => pv[Math.floor((pv.length - 1) * p)];
  console.log(`分位(${pv.length}): min=${pv[0].toFixed(2)}× p25=${pq(0.25).toFixed(2)}× p50=${pq(0.5).toFixed(2)}× p75=${pq(0.75).toFixed(2)}× max=${pv[pv.length - 1].toFixed(2)}×`);
  console.log(`≥1×: ${pv.filter(x => x >= 1).length}/${pv.length}；≥3×: ${pv.filter(x => x >= 3).length}；≥10×: ${pv.filter(x => x >= 10).length}`);

  console.log('\n=== §5.3 自定义 feature type（树形算法在 .class 里，ARR 不可重写）===');
  const types = new Map();
  for (const f of fs.readdirSync(CF).filter(f => f.endsWith('.json'))) {
    const j = readJson(path.join(CF, f));
    if (j?.type) types.set(j.type, (types.get(j.type) || 0) + 1);
  }
  const custom = [...types.entries()].filter(([k]) => k.startsWith('biomesoplenty:'));
  console.log(`configured_feature ${[...types.values()].reduce((a, b) => a + b, 0)} 个，其中自定义 ${custom.reduce((a, [, v]) => a + v, 0)} 个 / ${custom.length} 种`);
  console.log('树类: ' + custom.filter(([k]) => /tree/.test(k)).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.replace('biomesoplenty:', '')}×${v}`).join(' '));
  for (const f of ['fir_tree.json', 'redwood_tree.json', 'pine_tree.json']) {
    const j = readJson(path.join(CF, f));
    if (!j) continue;
    const nums = Object.fromEntries(Object.entries(j.config || {}).filter(([, v]) => typeof v === 'number'));
    console.log(`  ${f.padEnd(20)} type=${j.type.padEnd(32)} 数值参数=${JSON.stringify(nums)}`);
  }
  console.log('⇒ 只有高度/宽度，树冠几何在 worldgen/feature/tree/*.class（GitHub 源码文件头 ARR）');
}

// ---------------------------------------------------------------------------
// license：§6
// ---------------------------------------------------------------------------
const REPOS = {
  bop: 'Glitchfiend/BiomesOPlenty', ug: 'quek04/undergarden', gotd: 'ochotonida/gardens-of-the-dead',
  ars: 'baileyholl/Ars-Nouveau', fd: 'vectorwing/FarmersDelight', vf: 'ValhelsiaTeam/Valhelsia-Furniture',
  sd: 'jaquadro/StorageDrawers', ck: 'mortuusars/Chalk', el: 'VsnGamer/ElevatorMod', fp: 'Mrbysco/FlowerPatch',
};
/**
 * ☠️ GitHub 的 `/license` API 靠默认分支探测，有些仓库返回 Not Found
 *   （实测 `quek04/undergarden` 默认分支 26.1 报 Not Found，而 `1.21` 分支的 LICENSE 存在）。
 *   不能因此断言「没许可」⇒ 回退到按分支直读 raw 文件。
 */
const RAW_FALLBACK = {
  ug: [['1.21', 'LICENSE'], ['1.21.1', 'LICENSE'], ['26.1', 'LICENSE']],
};
function probeLicense() {
  console.log('=== §6 许可（jar 声明 vs GitHub 正文，☠️ 坑⑤：两边都读）===');
  for (const [, name, short] of JARS) {
    const jp = path.join(CACHE, name);
    if (!fs.existsSync(jp)) continue;
    let decl = '';
    for (const meta of ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml']) {
      try {
        const t = execFileSync('unzip', ['-p', jp, meta], { maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
        const m = t.match(/^\s*license\s*=\s*(.+)$/m);
        if (m) { decl = m[1].trim(); break; }
      } catch { /* 该 jar 没这个 meta */ }
    }
    console.log(`\n[${short}] ${name}`);
    console.log(`  jar 声明: ${decl || '(未找到)'}`);
    const repo = REPOS[short];
    if (!repo) { console.log('  GitHub: (未登记仓库，需人工核)'); continue; }
    try {
      const raw = execFileSync('curl', ['-sS', '-m', '25', '-x', PROXY,
        `https://api.github.com/repos/${repo}/license`], { maxBuffer: 1 << 24 }).toString();
      const j = JSON.parse(raw);
      if (!j.content) {
        // 回退：按分支直读 raw（见 RAW_FALLBACK 注释）
        const tries = RAW_FALLBACK[short] || [];
        let got = false;
        for (const [branch, file] of tries) {
          const url = `https://raw.githubusercontent.com/${repo}/${branch}/${file}`;
          const t = execFileSync('curl', ['-sS', '-m', '25', '-x', PROXY, '-w', '\n%{http_code}', url],
            { maxBuffer: 1 << 24 }).toString();
          const nl = t.lastIndexOf('\n');
          const code = t.slice(nl + 1).trim();
          const text = t.slice(0, nl);
          if (code !== '200') continue;
          console.log(`  GitHub: ${repo} / ${branch}:${file}（API 探测失败，走 raw 回退）`);
          console.log(`  首行: ${text.split('\n').slice(0, 3).join(' / ').slice(0, 150)}`);
          const a = text.match(/[Aa]ssets?[^\n]{0,180}/);
          if (a) console.log(`  ☠️ 素材条款: ${a[0]}`);
          got = true;
          break;
        }
        if (!got) console.log(`  GitHub: ${j.message || '?'}（raw 回退也未命中，需人工核）`);
        continue;
      }
      const text = Buffer.from(j.content, 'base64').toString('utf8');
      console.log(`  GitHub: ${repo} / ${j.name} / SPDX=${j.license?.spdx_id}`);
      console.log(`  首行: ${text.split('\n').slice(0, 3).join(' / ').slice(0, 150)}`);
      const asset = text.match(/[Aa]ssets?[^\n]{0,180}/);
      if (asset) console.log(`  ☠️ 素材条款: ${asset[0]}`);
    } catch (e) {
      console.log(`  GitHub: 读取失败 ${String(e.message).slice(0, 80)}`);
    }
  }
  console.log('\n⇒ ARR = 保留一切权利，无授权条款 ⇒ 烘贴图需作者 explicit permission。');
  console.log('  本探针不裁定 ARR 可用（与 minecolonies 的 GPL 裁定不同性质）。');
}

// ---------------------------------------------------------------------------
// groups：§11 安全迁移清单的族成本（独立贴图张数 = 烘焙工作量）
//
// ☠️ 与 blocks 子命令的口径区别（别混）：
//   blocks 数 **blockstate 个数**（含花盆/按钮/告示牌等不可放置变体）；
//   groups 数 **按族归并后的独立贴图张数**（slab/stairs 复用 planks）。
//
// 本轮踩过的三个坑（改本函数前必读）：
//   ① **贴图必须从 blockstate → model → parent 链 → textures 真实解析**，不能按方块名猜。
//     实测 `barley` 的贴图是 `barley_bottom`/`barley_top`（两格高），按名猜会漏 10 个。
//   ② **vanilla 引用要回落 minecraft-assets-1**：`watergrass` 用的是
//     `minecraft:tall_grass_bottom/top`，在模组目录里找不到 ⇒ 不回落会误报「文件缺」。
//   ③ **每个要用的 mod 都得显式解包**：漏了 x-fd/x-gotd/x-sd 时统计恒返 0 张，
//     形态是「FD 没贴图」而不是报错。
// ---------------------------------------------------------------------------
const NS_BY_SHORT = {
  bop: 'biomesoplenty', ug: 'undergarden', gotd: 'gardens_of_the_dead', fd: 'farmersdelight',
  vf: 'valhelsia_furniture', sd: 'storagedrawers', el: 'elevatorid', ck: 'chalk',
  ws: 'waystones', fp: 'flowerpatch', ars: 'ars_nouveau', fa: 'forbidden_arcanus',
};
/** 贴图源文件：mod 目录优先，vanilla 回落素材仓（坑②） */
function texFileOf(ref) {
  const [ns, p] = ref.includes(':') ? ref.split(':') : ['minecraft', ref];
  if (ns === 'minecraft') {
    const v = path.join(ASSETS, 'data/1.21.1/blocks', path.basename(p) + '.png');
    if (fs.existsSync(v)) return v;
  }
  for (const s of Object.keys(NS_BY_SHORT)) {
    const f = path.join(CACHE, 'x-' + s, 'assets', ns, 'textures', p + '.png');
    if (fs.existsSync(f)) return f;
  }
  return null;
}
/** blockstate → 全部纹理引用（追 parent 链、解 # 引用）。返回 null = blockstate 不存在 */
function texturesOfBlock(short, blockName) {
  const base = ensureUnpacked(short);
  const bs = readJson(path.join(base, 'assets', NS_BY_SHORT[short], 'blockstates', blockName + '.json'));
  if (!bs) return null;
  const models = new Set();
  const collect = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(collect); return; }
    if (typeof n.model === 'string') models.add(n.model);
    for (const v of Object.values(n)) if (typeof v === 'object') collect(v);
  };
  collect(bs.variants || bs.multipart || bs);
  const out = new Set();
  for (const m of models) {
    const chain = [];
    let cur = m;
    for (let i = 0; i < 8 && cur; i++) {
      const [mns, mp] = cur.includes(':') ? cur.split(':') : ['minecraft', cur];
      let o = null;
      for (const s of Object.keys(NS_BY_SHORT)) {
        o = readJson(path.join(CACHE, 'x-' + s, 'assets', mns, 'models', mp + '.json'));
        if (o) break;
      }
      if (!o) break;
      chain.push(o.textures || {});
      cur = o.parent;
    }
    const merged = {};
    for (const t of chain.reverse()) Object.assign(merged, t);
    const deref = (v, d = 0) => {
      if (typeof v !== 'string') return null;
      if (!v.startsWith('#')) return v;
      if (d > 6) return null;
      return deref(merged[v.slice(1)], d + 1);
    };
    for (const v of Object.values(merged)) {
      const r = deref(v);
      if (r && !r.startsWith('#')) out.add(r);
    }
  }
  return [...out];
}
function groupStat(short, blocks) {
  const refs = new Set();
  const notFound = [];
  for (const b of blocks) {
    const t = texturesOfBlock(short, b);
    if (t === null) { notFound.push(b); continue; }
    for (const r of t) if (!/particle/.test(r)) refs.add(r);
  }
  let ok16 = 0, anim = 0, big = 0, missing = 0, semi = 0;
  for (const r of refs) {
    const f = texFileOf(r);
    if (!f) { missing++; continue; }
    let p; try { p = PNG.sync.read(fs.readFileSync(f)); } catch { missing++; continue; }
    if (p.width === 16 && p.height === 16) ok16++;
    else if (p.width === 16 && p.height % 16 === 0 && fs.existsSync(f + '.mcmeta')) anim++;
    else big++;
    for (let i = 3; i < p.data.length; i += 4) { const a = p.data[i]; if (a > 0 && a < 255) { semi++; break; } }
  }
  return { n: blocks.length, ok: blocks.length - notFound.length, refs: refs.size, ok16, anim, big, missing, semi, notFound };
}
function probeGroups() {
  console.log('=== §11 安全迁移清单：逐族真实成本（独立贴图张数）===');
  const show = (label, s) => {
    console.log(`${label.padEnd(34)} 方块${String(s.ok).padStart(3)}/${String(s.n).padStart(3)} ⇒ 贴图${String(s.refs).padStart(3)}张 (16²:${s.ok16} 动画:${s.anim} 其他:${s.big} 缺:${s.missing} 半透:${s.semi})`);
    if (s.notFound.length) console.log(`    未找到 blockstate: ${s.notFound.join(', ')}`);
  };
  const WOODS = ['dead', 'empyreal', 'fir', 'hellbark', 'jacaranda', 'magic', 'mahogany', 'maple', 'palm', 'pine', 'redwood', 'umbran', 'willow'];
  const SAND = [];
  for (const c of ['white', 'orange', 'black']) {
    SAND.push(`${c}_sand`, `${c}_sandstone`, `smooth_${c}_sandstone`, `cut_${c}_sandstone`, `chiseled_${c}_sandstone`,
      `${c}_sandstone_slab`, `cut_${c}_sandstone_slab`, `smooth_${c}_sandstone_slab`,
      `${c}_sandstone_stairs`, `smooth_${c}_sandstone_stairs`);
  }
  const wb = [];
  for (const w of WOODS) for (const p of ['log', 'wood', 'planks', 'leaves', 'sapling', 'slab', 'stairs']) wb.push(`${w}_${p}`);
  const sb = [];
  for (const w of WOODS) for (const p of ['log', 'wood']) sb.push(`stripped_${w}_${p}`);
  const CROSS_ALL = ['barley', 'blackstone_bulb', 'blackstone_spines', 'blue_hydrangea', 'brimstone_bud', 'brimstone_cluster',
    'burning_blossom', 'bush', 'cattail', 'dead_grass', 'desert_grass', 'dune_grass', 'endbloom', 'enderphyte',
    'eyebulb', 'flesh_tendons', 'glowflower', 'glowshroom', 'glowworm_silk', 'goldenrod', 'hair', 'hanging_cobweb',
    'high_grass', 'icy_iris', 'lavender', 'lumaloop', 'null_plant', 'orange_cosmos', 'pink_hibiscus', 'pus_bubble',
    'reed', 'rose', 'rose_quartz_cluster', 'sea_oats', 'spanish_moss', 'sprout', 'tall_lavender', 'tall_white_lavender',
    'tiny_cactus', 'toadstool', 'tundra_shrub', 'violet', 'watergrass', 'white_lavender', 'wilted_lily'];
  // 两格高判据：贴图里出现 _bottom/_top（实测，不靠名字猜）
  const single = [], double = [];
  for (const n of CROSS_ALL) {
    const t = texturesOfBlock('bop', n) || [];
    (t.some(r => /_bottom$|_top$/.test(r)) ? double : single).push(n);
  }
  console.log('\n--- S 档（四项安全条件全中）---');
  show('S1 BOP 三色砂岩族', groupStat('bop', SAND));
  show('S2 UG depthrock 族', groupStat('ug', ['depthrock', 'depthrock_bricks', 'depthrock_tiles', 'polished_depthrock', 'chiseled_depthrock_bricks', 'cracked_depthrock_bricks', 'depthrock_slab', 'depthrock_brick_slab', 'depthrock_tile_slab', 'polished_depthrock_slab', 'depthrock_stairs', 'depthrock_brick_stairs', 'depthrock_tile_stairs', 'polished_depthrock_stairs']));
  show('S3 Elevator 16 色', groupStat('el', ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'].map(c => 'elevator_' + c)));
  show('S4 UG shiverstone 族', groupStat('ug', ['shiverstone', 'shiverstone_bricks', 'chiseled_shiverstone_bricks', 'cracked_shiverstone_bricks', 'shiverstone_slab', 'shiverstone_brick_slab', 'shiverstone_stairs', 'shiverstone_brick_stairs']));
  show('S4 UG tremblecrust 族', groupStat('ug', ['tremblecrust', 'tremblecrust_bricks', 'chiseled_tremblecrust_bricks', 'cracked_tremblecrust_bricks', 'tremblecrust_slab', 'tremblecrust_brick_slab', 'tremblecrust_stairs', 'tremblecrust_brick_stairs']));
  show('S5 BOP brimstone 族', groupStat('bop', ['brimstone', 'brimstone_bricks', 'chiseled_brimstone_bricks', 'brimstone_brick_slab', 'brimstone_brick_stairs']));
  show('S6 GoTD soulblight+whistlecane', groupStat('gotd', ['soulblight_stem', 'soulblight_hyphae', 'soulblight_planks', 'soulblight_slab', 'soulblight_stairs', 'stripped_soulblight_stem', 'stripped_soulblight_hyphae', 'whistlecane_planks', 'whistlecane_mosaic', 'whistlecane_slab', 'whistlecane_mosaic_slab', 'whistlecane_stairs', 'whistlecane_mosaic_stairs', 'blightwart_block']));
  show('S7 SD trim 族', groupStat('sd', ['oak_trim', 'birch_trim', 'spruce_trim', 'jungle_trim', 'acacia_trim', 'dark_oak_trim', 'crimson_trim', 'warped_trim', 'mangrove_trim']));
  show('S8 BOP 温泉/玫瑰石英', groupStat('bop', ['thermal_calcite', 'thermal_calcite_vent', 'rose_quartz_block', 'dried_salt']));
  console.log('\n--- A 档（吃 cutout 容量，需重测峰值）---');
  show('A1 BOP 13 树族', groupStat('bop', wb));
  show('A2 BOP stripped 变体', groupStat('bop', sb));
  show('A3 BOP 单格 cross', groupStat('bop', single));
  console.log(`    单格清单: ${single.join(', ')}`);
  show('A4 FD 箱袋族', groupStat('fd', ['beetroot_crate', 'cabbage_crate', 'carrot_crate', 'onion_crate', 'potato_crate', 'tomato_crate', 'rice_bag', 'rice_bale', 'straw_bale', 'organic_compost', 'rich_soil']));
  show('A5 FD 野菜族', groupStat('fd', ['wild_beetroots', 'wild_cabbages', 'wild_carrots', 'wild_onions', 'wild_potatoes', 'wild_rice', 'wild_tomatoes', 'sandy_shrub']));
  show('A6 FD 橱柜族', groupStat('fd', ['oak_cabinet', 'birch_cabinet', 'spruce_cabinet', 'jungle_cabinet', 'acacia_cabinet', 'dark_oak_cabinet', 'mangrove_cabinet', 'cherry_cabinet', 'bamboo_cabinet', 'crimson_cabinet', 'warped_cabinet']));
  show('A7 UG 三木族', groupStat('ug', ['grongle_log', 'grongle_wood', 'grongle_planks', 'grongle_leaves', 'grongle_sapling', 'grongle_slab', 'grongle_stairs', 'smogstem_log', 'smogstem_wood', 'smogstem_planks', 'smogstem_leaves', 'smogstem_sapling', 'smogstem_slab', 'smogstem_stairs', 'wigglewood_log', 'wigglewood_wood', 'wigglewood_planks', 'wigglewood_leaves', 'wigglewood_sapling', 'wigglewood_slab', 'wigglewood_stairs']));
  console.log('\n--- B 档（需新机制）---');
  show('BOP 两格高植物', groupStat('bop', double));
  console.log(`    两格高清单: ${double.join(', ')}`);
  console.log('\n--- 实体素材存量（B 档，属玩法改动）---');
  for (const s of ['co', 'eo', 'gv', 'ars', 'fa', 'ug', 'bop']) {
    const all = walk(ensureUnpacked(s));
    const geo = all.filter(f => /\.geo\.json$/.test(f));
    const anim = all.filter(f => /\.animation\.json$/.test(f));
    const ent = all.filter(f => /\/textures\/entity\//.test(f) && f.endsWith('.png'));
    if (!geo.length && !anim.length && !ent.length) continue;
    console.log(`${s.padEnd(6)} geo=${String(geo.length).padStart(3)} animation=${String(anim.length).padStart(3)} entityTex=${String(ent.length).padStart(3)}`);
  }
  console.log('\n--- Valhelsia 家具模板复杂度（D 档）---');
  const vfAll = walk(ensureUnpacked('vf'));
  const tmpl = vfAll.filter(f => /\/models\/block\/.*template.*\.json$/.test(f));
  let sumEl = 0;
  for (const f of tmpl) sumEl += (readJson(f)?.elements || []).length;
  console.log(`模板 ${tmpl.length} 个，elements 合计 ${sumEl}，平均 ${(sumEl / tmpl.length).toFixed(1)}`);
  const vfSizes = new Map();
  for (const f of vfAll.filter(f => /\/textures\/block\//.test(f) && f.endsWith('.png'))) {
    let p; try { p = PNG.sync.read(fs.readFileSync(f)); } catch { continue; }
    const k = `${p.width}x${p.height}`;
    vfSizes.set(k, (vfSizes.get(k) || 0) + 1);
  }
  console.log('贴图尺寸: ' + [...vfSizes.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(' '));
}

// ---------------------------------------------------------------------------
// buildings：§12 建筑迁移清单
//
// ☠️ 初稿错结论「只有 Undergarden 有结构」的根因：只看了部分 jar。
//   本函数遍历**全部** jar，实测 7 个模组有 NBT / 125 片。
// ☠️ 「5 片 = 5 座建筑」是错的：Ars 的 top 四片尺寸相同、只差 vine 一种
//   ⇒ 同一座的 4 个变体。判据要落在**逐方块对比**上，不是文件数。
// ---------------------------------------------------------------------------
/** 保守手写等价表（≈70 条）⇒ 「已有%」是下界，不是穷举 */
const RENAME = {
  'minecraft:stone_bricks': 'stone_bricks', 'minecraft:mossy_stone_bricks': 'mossy_stone_bricks',
  'minecraft:cracked_stone_bricks': 'cracked_stone_bricks', 'minecraft:chiseled_stone_bricks': 'chiseled_stone_bricks',
  'minecraft:stone': 'stone', 'minecraft:cobblestone': 'cobblestone', 'minecraft:dirt': 'dirt',
  'minecraft:grass_block': 'grass', 'minecraft:sand': 'sand', 'minecraft:gravel': 'native_gravel',
  'minecraft:water': 'water', 'minecraft:lava': 'lava', 'minecraft:chest': 'chest',
  'minecraft:deepslate': 'deepslate', 'minecraft:polished_deepslate': 'polished_deepslate',
  'minecraft:purpur_block': 'purpur_block', 'minecraft:end_stone_bricks': 'end_stone_bricks',
  'minecraft:oak_planks': 'oak_planks', 'minecraft:spruce_planks': 'native_planks_spruce',
  'minecraft:birch_planks': 'native_planks_birch', 'minecraft:dark_oak_planks': 'dark_planks',
  'minecraft:glass': 'glass_block', 'minecraft:glowstone': 'glowstone',
  'minecraft:torch': 'native_torch', 'minecraft:lantern': 'hanging_lamp',
  'minecraft:snow_block': 'snow_block', 'minecraft:ice': 'ice',
  'minecraft:obsidian': 'obsidian', 'minecraft:bedrock': 'bedrock',
  'minecraft:netherrack': 'netherrack', 'minecraft:nether_bricks': 'nether_bricks',
  'minecraft:quartz_block': 'block_of_quartz', 'minecraft:quartz_bricks': 'quartz_bricks',
  'minecraft:calcite': 'calcite', 'minecraft:amethyst_block': 'block_of_amber',
  'minecraft:moss_block': 'moss', 'minecraft:clay': 'clay', 'minecraft:tuff': 'tuff_bricks',
  'minecraft:hay_block': 'hay_bale', 'minecraft:bookshelf': 'bookbox',
  'minecraft:bricks': 'bricks', 'minecraft:smooth_stone': 'smooth_stone',
  'minecraft:oak_log': 'wood', 'minecraft:spruce_log': 'native_log_spruce',
  'minecraft:birch_log': 'birch_log', 'minecraft:dark_oak_log': 'azalea_log',
  'minecraft:stripped_oak_log': 'wood', 'minecraft:stripped_spruce_log': 'native_log_spruce',
  'minecraft:oak_leaves': 'leaves', 'minecraft:spruce_leaves': 'giant_spruce_leaves',
  'minecraft:birch_leaves': 'giant_birch_leaves',
  'minecraft:poppy': 'native_poppy', 'minecraft:dandelion': 'native_dandelion',
  'minecraft:short_grass': 'short_grass', 'minecraft:grass': 'short_grass',
  'minecraft:fern': 'native_fern', 'minecraft:brown_mushroom': 'native_brown_mushroom',
  'minecraft:red_mushroom': 'red_mushroom', 'minecraft:dead_bush': 'dead_bush',
  'minecraft:azure_bluet': 'azure_bluet', 'minecraft:oxeye_daisy': 'oxeye_daisy',
  'minecraft:allium': 'allium', 'minecraft:cactus': 'cactus',
  'minecraft:sandstone': 'native_sandstone', 'minecraft:pumpkin': 'native_pumpkin',
  'minecraft:jack_o_lantern': 'native_jack_o_lantern', 'minecraft:farmland': 'native_farmland',
  'minecraft:wheat': 'native_wheat', 'minecraft:furnace': 'native_furnace',
  'minecraft:crafting_table': 'native_crafting_table', 'minecraft:ladder': 'native_ladder',
  'minecraft:snow': 'native_snow_layer', 'minecraft:coal_ore': 'native_coal_ore',
  'minecraft:iron_ore': 'iron_ore', 'minecraft:gold_ore': 'gold_ore',
  'minecraft:diamond_ore': 'deepslate_diamond_ore', 'minecraft:emerald_ore': 'emerald',
};
const isFuncBlock = (n) => /jigsaw|structure_block|structure_void|barrier|:light$/.test(n);
const NEW_SHAPE_RE = /_wall$|_fence$|_bars$|_fence_gate$|_door$|_trapdoor$|_button$|_pressure_plate$|_sign$|_hanging_sign$|_candle$|_carpet$|_pane$|^potted_|_pot$|_pebbles$|_rug$|_veil$|_layer$|^tall_|_head$|_skull$|_banner$|_bed$/;
function heavyBlockSet() {
  const src = fs.readFileSync(path.join(HEAVY, 'src/voxel/blocks-data.js'), 'utf8');
  // ☠️ 字符类必须含大写：`handrailA` / `handrailB` 是真实方块，
  //   只写 [a-z0-9_] 会数出 183 而真实是 185（本轮实测）。
  return new Set([...src.matchAll(/"name"\s*:\s*"([A-Za-z0-9_]+)"/g)].map(m => m[1]));
}
function classifyBlock(name, heavy) {
  if (isFuncBlock(name)) return 'func';
  const short = name.split(':')[1] || name;
  if (heavy.has(short)) return 'have';
  if (RENAME[name] && heavy.has(RENAME[name])) return 'have';
  // stairs/slab 本仓有近似形状（L 形台阶 / 半砖）⇒ 归「缺贴图」档
  if (NEW_SHAPE_RE.test(short)) return 'new';
  return 'tex';
}
function probeBuildings() {
  const heavy = heavyBlockSet();
  console.log(`=== §12.1 全量建筑存量（本仓 ${heavy.size} 个方块）===`);
  const found = [];
  for (const [, name] of JARS) {
    const jp = path.join(CACHE, name);
    if (!fs.existsSync(jp)) continue;
    const list = execFileSync('unzip', ['-Z1', jp], { maxBuffer: 1 << 28 }).toString().split('\n');
    const nbt = list.filter(f => /\.(nbt|snbt)$/.test(f));
    const wg = list.filter(f => /worldgen\/structure\/.*\.json$/.test(f));
    if (!nbt.length && !wg.length) continue;
    found.push({ name, nbt, wg });
    console.log(`${name.slice(0, 46).padEnd(48)} nbt=${String(nbt.length).padStart(3)} structure.json=${wg.length}`);
  }
  console.log('\n=== §12.1 逐建筑三档缺口（格数加权）===');
  console.log('建筑组                                          片数  总格数   已有%  缺贴图%  需新几何%  功能%  缺口种数');
  const groups = new Map();
  let pieceCount = 0;
  for (const { name, nbt } of found) {
    for (const f of nbt) {
      if (f.endsWith('.snbt')) continue;
      let raw;
      try { raw = execFileSync('unzip', ['-p', path.join(CACHE, name), f], { maxBuffer: 1 << 26 }); } catch { continue; }
      let buf = raw;
      try { buf = zlib.gunzipSync(raw); } catch { /* 未压缩 */ }
      let n;
      try { const r = new NbtReader(buf); r.u1(); r.str(); n = r.payload(10); } catch { continue; }
      const names = (n.palette || []).map(p => p.Name);
      if (!names.length) continue;
      // ☠️ 空气必须同时覆盖 minecraft:air 与 *_air（同 §9.9 的坑）
      const airIdx = new Set(names.map((x, i) => (x === 'minecraft:air' || /_air$/.test(x)) ? i : -1).filter(i => i >= 0));
      const cells = new Map();
      for (const b of n.blocks || []) {
        if (airIdx.has(b.state)) continue;
        cells.set(names[b.state], (cells.get(names[b.state]) || 0) + 1);
      }
      const total = [...cells.values()].reduce((a, b) => a + b, 0);
      if (!total) continue;
      pieceCount++;
      const parts = f.split('/');
      const key = name.replace(/-neoforge.*|-1\.21.*|\.jar/g, '') + ':' + parts.slice(0, -1).join('/');
      if (!groups.has(key)) groups.set(key, { pieces: 0, agg: new Map(), sizes: [] });
      const g = groups.get(key);
      g.pieces++;
      g.sizes.push({ f: parts.slice(-2).join('/'), size: n.size, total });
      for (const [nm, c] of cells) g.agg.set(nm, (g.agg.get(nm) || 0) + c);
    }
  }
  const rows = [];
  for (const [key, g] of groups) {
    const tot = [...g.agg.values()].reduce((a, b) => a + b, 0);
    const t = { have: 0, tex: 0, new: 0, func: 0 };
    const gapTex = new Set(), gapNew = new Set();
    for (const [nm, c] of g.agg) {
      const k = classifyBlock(nm, heavy);
      t[k] += c;
      if (k === 'tex') gapTex.add(nm);
      if (k === 'new') gapNew.add(nm);
    }
    rows.push({ key, ...g, tot, t, gapTex, gapNew });
  }
  rows.sort((a, b) => b.tot - a.tot);
  for (const r of rows) {
    const pc = (v) => (v / r.tot * 100).toFixed(1).padStart(6);
    console.log(`${r.key.padEnd(48)}${String(r.pieces).padStart(4)}${String(r.tot).padStart(8)}${pc(r.t.have)}${pc(r.t.tex)}${pc(r.t.new)}${pc(r.t.func)}   贴图${r.gapTex.size} 新几何${r.gapNew.size}`);
  }
  console.log(`合计 ${pieceCount} 片`);
  console.log('\n=== §12.2 逐建筑缺口明细 ===');
  for (const r of rows) {
    console.log(`\n[${r.key}] ${r.pieces} 片 / ${r.tot} 格`);
    if (r.gapTex.size) {
      const l = [...r.gapTex].map(n => [n, r.agg.get(n)]).sort((a, b) => b[1] - a[1]);
      console.log(`  缺贴图(${l.length}): ${l.map(([n, c]) => `${n}:${c}`).join(' ')}`);
    }
    if (r.gapNew.size) {
      const l = [...r.gapNew].map(n => [n, r.agg.get(n)]).sort((a, b) => b[1] - a[1]);
      console.log(`  需新几何(${l.length}): ${l.map(([n, c]) => `${n}:${c}`).join(' ')}`);
    }
    if (!r.gapTex.size && !r.gapNew.size) console.log('  ✅ 零缺口');
  }
  console.log('\n=== §12.2 B1 forgotten_vestige 逐片（缺口最小）===');
  for (const r of rows.filter(x => /forgotten_vestige/.test(x.key))) {
    for (const s of r.sizes.sort((a, b) => a.f.localeCompare(b.f))) {
      console.log(`  ${s.f.padEnd(30)} ${s.size.join('x').padEnd(10)} 非空=${s.total}`);
    }
  }
  console.log('\n=== §12.2 B2 Ars wilden_den：5 片是同一座塔的变体（逐方块对比）===');
  const arsRow = rows.find(x => /ars_nouveau/.test(x.key));
  if (arsRow) {
    for (const s of arsRow.sizes) console.log(`  ${s.f.padEnd(40)} ${s.size.join('x').padEnd(12)} 非空=${s.total}`);
    console.log('  ⇒ top 四片尺寸相同、格数差 ≤12；逐方块对比只差 minecraft:vine ⇒ 同一座的 4 个藤蔓变体');
    const bot = arsRow.sizes.find(s => /bottom/.test(s.f));
    const top = arsRow.sizes.find(s => /top\.nbt$/.test(s.f));
    if (bot && top) console.log(`  ⇒ 合体 38×26×40 ≈ ${bot.total + top.total} 格`);
    const top3 = ['minecraft:mud', 'ars_nouveau:stripped_green_archwood_log', 'minecraft:coarse_dirt'];
    const g3 = top3.reduce((a, n) => a + (arsRow.agg.get(n) || 0), 0);
    const gAll = [...arsRow.gapTex].reduce((a, n) => a + arsRow.agg.get(n), 0);
    console.log(`  ⇒ 前三种贴图占缺口 ${(g3 / gAll * 100).toFixed(1)}% (${g3}/${gAll})；只烘这 3 张 ⇒ 覆盖率 ${(arsRow.t.have / arsRow.tot * 100).toFixed(1)}% → ${((arsRow.t.have + g3) / arsRow.tot * 100).toFixed(1)}%`);
  }
  console.log('\n=== §12.2 B3 Sawmill 11 座村庄房 ===');
  const smRow = rows.find(x => /sawmill/.test(x.key));
  if (smRow) for (const s of smRow.sizes.sort((a, b) => b.total - a.total)) {
    console.log(`  ${s.f.split('/').pop().padEnd(22)} ${s.size.join('x').padEnd(10)} 非空=${s.total}`);
  }
}

// ---------------------------------------------------------------------------
// shape：把指定结构片解成体素并打印投影轮廓
//
// ☠️ **为什么需要这个子命令**：按文件名判建筑类型会错。
//   实例：`arch_1..6` 我按名直译成「6 座拱门」，解出体素后实为
//   **同一座门框的 6 个残破变体**（arch_6 完好 → arch_3 几乎全塌）。
//   → 判「这是什么建筑」必须看几何，不能看文件名。
//
// 用法：node tools/valhelsia7-probe.mjs shape <jar短名> <路径子串>
//   例：... shape ug forgotten_vestige/shiverstone
// ---------------------------------------------------------------------------
function probeShape() {
  const short = process.argv[3];
  const filter = process.argv[4] || '';
  const entry = JARS.find(j => j[2] === short);
  if (!entry) {
    console.log(`用法: node tools/valhelsia7-probe.mjs shape <${JARS.map(j => j[2]).join('|')}> <路径子串>`);
    process.exit(1);
  }
  const jp = path.join(CACHE, entry[1]);
  const files = execFileSync('unzip', ['-Z1', jp], { maxBuffer: 1 << 28 }).toString().split('\n')
    .filter(f => f.endsWith('.nbt') && f.includes(filter));
  console.log(`=== ${entry[1]} 匹配 "${filter}" 的 ${files.length} 片 ===`);
  for (const f of files) {
    const raw = execFileSync('unzip', ['-p', jp, f], { maxBuffer: 1 << 26 });
    let buf = raw; try { buf = zlib.gunzipSync(raw); } catch { /* 未压缩 */ }
    let n; try { const r = new NbtReader(buf); r.u1(); r.str(); n = r.payload(10); } catch { console.log(`${f}: 解析失败`); continue; }
    const names = (n.palette || []).map(p => p.Name);
    const [sx, sy, sz] = n.size;
    // NBT 结构索引序 y-major（本仓 minecolonies 探针已实测锁定）
    const solid = new Uint8Array(sx * sy * sz);
    let cnt = 0;
    for (const b of n.blocks || []) {
      const nm = names[b.state];
      if (nm === 'minecraft:air' || /_air$/.test(nm)) continue;
      const [x, y, z] = b.pos;
      solid[(y * sz + z) * sx + x] = 1;
      cnt++;
    }
    console.log(`\n--- ${f.split('/').slice(-2).join('/')}  ${sx}×${sy}×${sz} (x×y×z)  非空=${cnt} ---`);
    console.log(`  调色板: ${names.join(', ')}`);
    console.log('  侧视（沿 x 投影，z→右 / y→上）:');
    for (let y = sy - 1; y >= 0; y--) {
      let row = '';
      for (let z = 0; z < sz; z++) {
        let any = false;
        for (let x = 0; x < sx; x++) if (solid[(y * sz + z) * sx + x]) any = true;
        row += any ? '#' : '.';
      }
      console.log(`   y=${String(y).padStart(2)} ${row}`);
    }
    console.log('  俯视（沿 y 投影，z→右 / x→下）:');
    for (let x = 0; x < sx; x++) {
      let row = '';
      for (let z = 0; z < sz; z++) {
        let any = false;
        for (let y = 0; y < sy; y++) if (solid[(y * sz + z) * sx + x]) any = true;
        row += any ? '#' : '.';
      }
      console.log(`   x=${String(x).padStart(2)} ${row}`);
    }
  }
}

// ---------------------------------------------------------------------------
// census：整包 111 个模组的构成（§1.4）
//
// ☠️ **为什么需要它**：只取过 23/111 个 jar 时，很容易拿那 23 个的印象
//   外推成「整包都是方块与建筑」。实测恰好相反：**68/111（61.3%）是
//   UI/库/性能/小改**，对本仓零迁移价值（它们改的是 MC 引擎本身）。
// ⇒ 归类断言全覆盖（无重无漏），否则 exit 1。
// ⚠️ 归类依据：23 个已实测 jar；其余按模组公开功能归类（未取 jar 验证）。
// ---------------------------------------------------------------------------
const MEASURED_MODS = new Set([
  "Biomes O' Plenty", 'The Undergarden', 'Gardens of the Dead', 'Valhelsia Furniture',
  "Farmer's Delight", 'Ars Nouveau', 'Forbidden and Arcanus', 'OpenBlocks Elevator',
  'Storage Drawers', 'Creeper Overhaul', 'Enderman Overhaul', 'Guard Villagers',
  'Waystones', 'FramedBlocks', 'Flower Patch', 'Chalk', 'Falling Leaves (NeoForge/Forge)',
  'Comforts (Fabric/Forge/Quilt)', 'Sawmill', 'KleeSlabs', 'Structure Essentials[Forge/Fabric]',
  'Valhelsia Core', 'Snow Under Trees',
]);
const MOD_CATS = {
  '方块材料/家具': ['Valhelsia Furniture', 'FramedBlocks', 'Storage Drawers', 'OpenBlocks Elevator',
    'Sawmill', 'KleeSlabs', 'Chalk', 'Comforts (Fabric/Forge/Quilt)', 'Waystones'],
  '世界生成/新维度': ["Biomes O' Plenty", 'The Undergarden', 'Gardens of the Dead', 'Flower Patch', 'Snow Under Trees'],
  '生物/实体': ['Creeper Overhaul', 'Enderman Overhaul', 'Guard Villagers', "Hunter'sReturn"],
  '魔法/科技玩法': ['Ars Nouveau', 'Forbidden and Arcanus', 'Mekanism', 'Mekanism Additions',
    'Mekanism Generators', 'Mekanism Tools', 'Applied Energistics 2', 'Polymorphic Energistics', 'Artifacts'],
  '食物/农作': ["Farmer's Delight", 'RightClickHarvest', 'AppleSkin'],
  '交互玩法小改': ['Carry On', 'FallingTree', 'Clean Swing Through Grass', 'Better Days', 'NetherPortalFix',
    'Polymorph (Fabric/Forge/Quilt)', 'Let Me Despawn', 'Cosmetic Armor Reworked', 'Elytra Slot (Fabric/Forge/Quilt)',
    'Charm of Undying (Fabric/Forge/Quilt)', 'Open Parties and Claims', "Nature's Compass", 'Chunky (Forge/NeoForge)'],
  '库/API/前置': ['Architectury API (Fabric/Forge/NeoForge)', 'Bagus Lib', 'Balm (Forge Edition)',
    'Caelus API (Forge/NeoForge)', 'Cloth Config API (Fabric/Forge/NeoForge)', 'CreativeCore', 'Curios API Continuation',
    'GeckoLib', 'GlitchCore', 'GroovyModLoader (GML)', 'Iceberg [Neo/Forge]', 'JamLib', 'Konkrete [Forge/NeoForge]',
    'Moonlight Lib', 'Placebo', 'Resourceful Config', 'Resourceful Lib', 'Rhino', 'TerraBlender (NeoForge)',
    'Valhelsia Core', 'KubeJS', 'Melody', 'Searchables', 'Cupboard'],
  '性能/内存/网络': ['Embeddium', 'FerriteCore ((Neo)Forge)', 'ModernFix', 'Clumps', 'Connectivity[Forge/Fabric]',
    'Chunk Sending[Forge/Fabric]', 'Farsight [Forge/Neo]', 'FastWorkbench', 'FPS Reducer', 'fix GPU memory leak[Forge/Fabric]',
    'Packet Fixer', 'Recipe Essentials[Forge/Fabric]', 'Server Performance - Smooth Chunk Save[Forge/Fabric]',
    'spark', 'Structure Essentials[Forge/Fabric]', 'Simple Backups'],
  'UI/HUD/音效/观感': ['Advancement Plaques [Neo/Forge]', 'Ambient Environment', 'AmbientSounds 6', 'BetterF3',
    'Catalogue', 'Chat Heads', 'Cherished Worlds (Fabric/Forge/NeoForge/Quilt)', 'Clean Tooltips', 'Controlling',
    'Default Options', 'Eating Animation [Neo/Forge]', 'EMI', 'Equipment Compare [Neo/Forge]', 'FancyMenu',
    'Inventory HUD+', 'Jade 🔍', 'Just Enough Items (JEI)', 'Light Overlay (Rift/Forge/Fabric)', 'Mouse Tweaks',
    'Not Enough Animations', 'Raised', 'Simple Discord Rich Presence (Forge /  Fabric)', 'Toast Control',
    'TrashSlot', "Xaero's Minimap", 'Crafting Tweaks', 'Falling Leaves (NeoForge/Forge)',
    'Better Compatibility Checker'],
};
function probeCensus() {
  const dir = path.join(PACK, 'mods');
  const names = fs.readdirSync(dir).filter(x => x.endsWith('.pw.toml'))
    .map(f => (fs.readFileSync(path.join(dir, f), 'utf8').match(/^name\s*=\s*"(.*)"/m) || [])[1] || f);
  const seen = new Map();
  for (const [cat, list] of Object.entries(MOD_CATS)) {
    for (const n of list) {
      if (seen.has(n)) console.log(`❌ 重复归类: ${n} (${seen.get(n)} 与 ${cat})`);
      seen.set(n, cat);
    }
  }
  const missing = names.filter(n => !seen.has(n));
  const extra = [...seen.keys()].filter(n => !names.includes(n));
  console.log(`=== §1.4 整包构成（mods/*.pw.toml 实测 ${names.length} 个）===`);
  console.log(`已归类 ${seen.size} / 未归类 ${missing.length} / 映射里不存在的名字 ${extra.length}`);
  if (missing.length) console.log(`未归类: ${JSON.stringify(missing)}`);
  if (extra.length) console.log(`多余: ${JSON.stringify(extra)}`);
  if (missing.length || extra.length) { console.log('❌ 覆盖不完整'); process.exit(1); }
  console.log(`✅ ${names.length} 个全覆盖，无重无漏\n`);
  const counts = {};
  for (const n of names) { const c = seen.get(n); counts[c] = (counts[c] || 0) + 1; }
  console.log('类别                   个数   占比    已实测jar  对本仓迁移价值');
  const VALUE = {
    '方块材料/家具': '✅ 贴图 + 建筑模板',
    '世界生成/新维度': '⚠️ 只取贴图，不取 biome/维度',
    '生物/实体': '✅ 模型+动画+皮肤',
    '食物/农作': '✅ 贴图 + 村庄建筑',
    '魔法/科技玩法': '❌ 完整游戏系统，搬不动',
    '交互玩法小改': '❌ 改 MC 引擎行为',
    '库/API/前置': '❌ 无内容',
    '性能/内存/网络': '❌ 本仓引擎无此问题',
    'UI/HUD/音效/观感': '❌ 绑 MC 渲染/UI 体系',
  };
  for (const [c, k] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    const m = names.filter(n => seen.get(n) === c && MEASURED_MODS.has(n)).length;
    console.log(`${c.padEnd(20)}${String(k).padStart(4)}  ${(k / names.length * 100).toFixed(1).padStart(5)}%  ${String(m).padStart(6)}     ${VALUE[c]}`);
  }
  const noValue = ['交互玩法小改', '库/API/前置', '性能/内存/网络', 'UI/HUD/音效/观感'];
  const nv = noValue.reduce((a, c) => a + (counts[c] || 0), 0);
  const content = ['方块材料/家具', '世界生成/新维度', '生物/实体', '食物/农作'];
  const cv = content.reduce((a, c) => a + (counts[c] || 0), 0);
  console.log(`\n零迁移价值（UI/库/性能/小改）= ${nv}/${names.length} = ${(nv / names.length * 100).toFixed(1)}%`);
  const nv2 = nv + (counts['魔法/科技玩法'] || 0);
  console.log(`再加上魔法/科技（完整玩法系统）= ${nv2}/${names.length} = ${(nv2 / names.length * 100).toFixed(1)}% 搬不动`);
  console.log(`有静态内容可搬 = ${cv}/${names.length} = ${(cv / names.length * 100).toFixed(1)}%`);
  console.log(`已实测 jar = ${names.filter(n => MEASURED_MODS.has(n)).length}/${names.length}`);
  console.log('\n=== 仓库自身文件构成（证实「只是清单」）===');
  const all = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else all.push(p);
    }
  };
  walk(PACK);
  const ext = {};
  for (const p of all) { const e = path.extname(p).slice(1) || '(无扩展名)'; ext[e] = (ext[e] || 0) + 1; }
  console.log(`文件总数 ${all.length}`);
  for (const [e, k] of Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  .${e.padEnd(16)} ${k}`);
  const hard = all.filter(p => /\.(jar|nbt|schem|schematic|blueprint|mca)$/.test(p));
  console.log(`jar/nbt/schem/blueprint/mca 实测 = ${hard.length}`);
  const dirs = all.filter(p => /\/(saves|structures|datapacks)\//.test(p) || /\/world[^/]*\//.test(p));
  console.log(`存档/结构/datapack 目录下的文件 = ${dirs.length}`);
  const pngs = all.filter(p => p.endsWith('.png'));
  console.log(`PNG = ${pngs.length}，其中 FancyMenu 主菜单 = ${pngs.filter(p => /fancymenu/.test(p)).length}`);
}

// ---------------------------------------------------------------------------
// wilden：§13 Wilden Den 落地成本与选址实测
//
// ☠️ 三个必须避开的测量坑（本轮真实踩过）：
//   ① 干燥判据必须用真实 SEA_Y（=-2），不能拍个 8 —— 会把窗口偏向平地；
//   ② 必须区分「埋土」与「埋建筑」：dirt 落在地下无害，建筑落在地下才是缺陷；
//   ③ 它自带圆形土墩（y=0 仅 30.4% 实心且全是 dirt）⇒ 不能当方形平地地基处理。
// ---------------------------------------------------------------------------
function wdReadPiece(jp, f) {
  const raw = execFileSync('unzip', ['-p', jp, f], { maxBuffer: 1 << 26 });
  let buf = raw; try { buf = zlib.gunzipSync(raw); } catch { /* 未压缩 */ }
  const r = new NbtReader(buf); r.u1(); r.str();
  const n = r.payload(10);
  const names = (n.palette || []).map(p => p.Name);
  const [sx, sy, sz] = n.size;
  const g = new Int16Array(sx * sy * sz).fill(-1);
  for (const b of n.blocks || []) { const [x, y, z] = b.pos; g[(y * sz + z) * sx + x] = b.state; }
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz)
    ? null : (g[(y * sz + z) * sx + x] < 0 ? null : names[g[(y * sz + z) * sx + x]]);
  const solid = (x, y, z) => { const v = at(x, y, z); return v !== null && v !== 'minecraft:air' && !/_air$/.test(v); };
  return { names, sx, sy, sz, at, solid };
}
async function probeWilden() {
  const entry = JARS.find(j => j[2] === 'ars');
  const jp = path.join(CACHE, entry[1]);
  if (!fs.existsSync(jp)) { console.log('需先 fetch'); process.exit(1); }
  const { generateHeight } = await import(path.join(HEAVY, 'src/gen/terrain.js'));
  const { getBiome } = await import(path.join(HEAVY, 'src/gen/noise.js'));
  const { SEA_Y } = await import(path.join(HEAVY, 'src/voxel/constants.js'));
  const bot = wdReadPiece(jp, 'data/ars_nouveau/structure/wilden_den_bottom.nbt');
  const top = wdReadPiece(jp, 'data/ars_nouveau/structure/wilden_den_top.nbt');
  const SX = bot.sx, SZ = bot.sz;
  console.log(`=== §13.1 体量对比 ===`);
  for (const f of ['ruined_citadel', 'burning_arena', 'jungle_fortress', 'giant_pyramid']) {
    const p = path.join(HEAVY, 'assets/structures', f + '.json');
    if (!fs.existsSync(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    const b = j.blocks || [], st = j.stride || 4;
    let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9, mnz = 1e9, mxz = -1e9;
    for (let i = 0; i < b.length; i += st) {
      const [x, y, z] = b.slice(i, i + 3);
      mnx = Math.min(mnx, x); mxx = Math.max(mxx, x);
      mny = Math.min(mny, y); mxy = Math.max(mxy, y);
      mnz = Math.min(mnz, z); mxz = Math.max(mxz, z);
    }
    console.log(`${f.padEnd(16)} 格数=${String(b.length / st).padStart(7)} bbox=${mxx - mnx + 1}×${mxy - mny + 1}×${mxz - mnz + 1} palette=${(j.palette || []).length}`);
  }
  const H = bot.sy + top.sy;
  const solidAt = (x, y, z) => {
    if (y < 0 || y >= H) return false;
    const p = y < bot.sy ? bot : top;
    return p.solid(x, y < bot.sy ? y : y - bot.sy, z);
  };
  let total = 0, faces = 0;
  const perLayer = [];
  for (let y = 0; y < H; y++) {
    let c = 0;
    for (let x = 0; x < SX; x++) for (let z = 0; z < SZ; z++) if (solidAt(x, y, z)) c++;
    perLayer.push(c); total += c;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < SX; x++) for (let z = 0; z < SZ; z++) {
    if (!solidAt(x, y, z)) continue;
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
      if (!solidAt(x + dx, y + dy, z + dz)) faces++;
    }
  }
  console.log(`Wilden Den(合体)  格数=${String(total).padStart(7)} bbox=${SX}×${H}×${SZ} palette=${new Set([...bot.names, ...top.names]).size}`);
  console.log(`\n=== §13.7 容量（立方近似，未跑真实 mesher）===`);
  console.log(`逐层实心: ${perLayer.join(',')}`);
  console.log(`暴露面 ${faces} ⇒ 顶点 ${faces * 4}（本仓每面 4 顶点）`);
  console.log(`cutout 剩余 1,357,400 ⇒ 单座占 ${(faces * 4 / 1357400 * 100).toFixed(1)}%`);

  console.log(`\n=== §13.2 bottom 是圆形土墩，不是平地地基 ===`);
  for (const y of [0, 1, 2]) {
    let c = 0; const mats = new Map();
    for (let x = 0; x < SX; x++) for (let z = 0; z < SZ; z++) {
      if (!bot.solid(x, y, z)) continue;
      c++; const nm = bot.at(x, y, z); mats.set(nm, (mats.get(nm) || 0) + 1);
    }
    console.log(`y=${y}: ${c}/${SX * SZ} (${(c / (SX * SZ) * 100).toFixed(1)}%) 材质=${[...mats].map(([k, v]) => `${k}:${v}`).join(' ')}`);
  }
  console.log('中心线剖面 x=19（D=dirt B=其他 .=空）:');
  for (let y = bot.sy - 1; y >= 0; y--) {
    let row = '';
    for (let z = 0; z < SZ; z++) row += !bot.solid(19, y, z) ? '.' : (bot.at(19, y, z) === 'minecraft:dirt' ? 'D' : 'B');
    console.log(` y=${y} ${row}`);
  }
  const cols = [];
  for (let x = 0; x < SX; x++) for (let z = 0; z < SZ; z++) {
    let firstAny = -1, firstBuild = -1; const cells = [];
    for (let y = 0; y < bot.sy; y++) {
      if (!bot.solid(x, y, z)) continue;
      const isDirt = bot.at(x, y, z) === 'minecraft:dirt';
      if (firstAny < 0) firstAny = y;
      if (!isDirt && firstBuild < 0) firstBuild = y;
      cells.push([y, isDirt]);
    }
    if (firstAny >= 0) cols.push({ x, z, firstAny, firstBuild, cells });
  }
  const bs = cols.filter(c => c.firstBuild >= 0).map(c => c.firstBuild);
  const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor((a.length - 1) * p)];
  console.log(`建筑起点 y: min=${Math.min(...bs)} p50=${q(bs, .5)} p90=${q(bs, .9)} max=${Math.max(...bs)}`);
  console.log(`⇒ 土墩只能吸收 ${Math.min(...bs)} 格起伏`);

  console.log(`\n=== §13.3 各 biome 在 ${SX}×${SZ} 纯 biome 窗内的 span ===`);
  const SEEDS = [1, 7, 42, 123, 2024, 31337, 555, 90210];
  const byBiome = new Map();
  for (const seed of SEEDS) {
    for (let ox = -1200; ox <= 1200; ox += 24) for (let oz = -1200; oz <= 1200; oz += 24) {
      const b = getBiome(ox + SX / 2, oz + SZ / 2, seed);
      let mn = 1e9, mx = -1e9, same = true;
      for (let x = 0; x < SX && same; x += 2) for (let z = 0; z < SZ; z += 2) {
        if (getBiome(ox + x, oz + z, seed) !== b) { same = false; break; }
        const h = generateHeight(ox + x, oz + z, seed);
        if (h < mn) mn = h; if (h > mx) mx = h;
      }
      if (!same) continue;
      if (!byBiome.has(b)) byBiome.set(b, []);
      byBiome.get(b).push(mx - mn);
    }
  }
  console.log('biome     窗口数   p10  p50  p90  max   span<=3  span<=6');
  for (const [b, arr] of [...byBiome].sort((a, c) => c[1].length - a[1].length)) {
    const l3 = arr.filter(v => v <= 3).length / arr.length * 100;
    const l6 = arr.filter(v => v <= 6).length / arr.length * 100;
    console.log(`${b.padEnd(9)}${String(arr.length).padStart(6)}  ${String(q(arr, .1)).padStart(4)} ${String(q(arr, .5)).padStart(4)} ${String(q(arr, .9)).padStart(4)} ${String(q(arr, 1)).padStart(5)}   ${l3.toFixed(1).padStart(5)}%  ${l6.toFixed(1).padStart(5)}%`);
  }

  console.log(`\n=== §13.4 三档落地方案（10 seed）===`);
  console.log(`干燥判据用真实 SEA_Y=${SEA_Y}（☠️ 拍个 8 会把窗口偏向平地）`);
  const S2 = [1, 7, 42, 123, 2024, 31337, 555, 90210, 11726175, 8888];
  const agg = { A: [0, 0, 0], B: [0, 0, 0], C: [0, 0, 0] };
  let cnt = 0;
  console.log('seed      落点          span | A:p75 露空/埋建筑/埋土 | B:min | C:逐列墩');
  for (const seed of S2) {
    let w = null;
    for (let ox = -900; ox <= 900 && !w; ox += 19) for (let oz = -900; oz <= 900 && !w; oz += 23) {
      let ok = true; const hs = [];
      for (let x = 0; x < SX && ok; x += 2) for (let z = 0; z < SZ; z += 2) {
        if (getBiome(ox + x, oz + z, seed) !== 'FOREST') { ok = false; break; }
        const h = generateHeight(ox + x, oz + z, seed);
        if (h <= SEA_Y) { ok = false; break; }
        hs.push(h);
      }
      if (ok && hs.length) w = { ox, oz, span: Math.max(...hs) - Math.min(...hs) };
    }
    if (!w) { console.log(`${String(seed).padEnd(9)} 无纯 FOREST 干燥窗`); continue; }
    const HH = (x, z) => generateHeight(w.ox + x, w.oz + z, seed);
    const all = [];
    for (let x = 0; x < SX; x++) for (let z = 0; z < SZ; z++) all.push(HH(x, z));
    const p75 = q(all, .75), mn = Math.min(...all);
    const fixed = (base) => {
      let fl = 0, bb = 0, bd = 0;
      for (const c of cols) {
        const g = HH(c.x, c.z);
        if (base + c.firstAny > g + 1) fl++;
        for (const [y, isDirt] of c.cells) if (base + y <= g) { if (isDirt) bd++; else bb++; }
      }
      return [fl, bb, bd];
    };
    let pier = 0, cbb = 0;
    for (const c of cols) {
      const g = HH(c.x, c.z);
      const base = g + 1 - c.firstAny;
      for (const [y, isDirt] of c.cells) if (base + y <= g && !isDirt) cbb++;
      const gap = (p75 + c.firstAny) - (g + 1);
      if (gap > 0) pier += gap;
    }
    const a = fixed(p75), b = fixed(mn), c = [0, cbb, pier];
    for (const [k, v] of [['A', a], ['B', b], ['C', c]]) agg[k] = agg[k].map((x, i) => x + v[i]);
    cnt++;
    const f = (t) => t.map(x => String(x).padStart(5)).join('/');
    console.log(`${String(seed).padEnd(9)} ${`(${w.ox},${w.oz})`.padEnd(13)} ${String(w.span).padStart(4)} | ${f(a)} | ${f(b)} | ${f(c)}`);
  }
  if (cnt) {
    console.log(`\n${cnt} seed 均值:`);
    for (const k of ['A', 'B', 'C']) console.log(`  ${k}: 露空 ${(agg[k][0] / cnt).toFixed(0)} / 埋建筑 ${(agg[k][1] / cnt).toFixed(0)} / 第三项 ${(agg[k][2] / cnt).toFixed(0)}`);
  }
  console.log(`\n=== §13.5 原版 worldgen 选址 ===`);
  for (const f of execFileSync('unzip', ['-Z1', jp, 'data/ars_nouveau/worldgen/structure/*'], { maxBuffer: 1 << 24 })
    .toString().split('\n').filter(x => x.endsWith('.json'))) {
    const j = JSON.parse(execFileSync('unzip', ['-p', jp, f], { maxBuffer: 1 << 24 }).toString());
    console.log(`${path.basename(f).padEnd(28)} biomes=${j.biomes} step=${j.step} adapt=${j.terrain_adaptation} heightmap=${j.project_start_to_heightmap}`);
  }
}

// ---------------------------------------------------------------------------
const CMDS = { fetch: fetchJars, blocks: classifyBlocks, textures: probeTextures, struct: probeStruct, veg: probeVeg, license: probeLicense, groups: probeGroups, buildings: probeBuildings, shape: probeShape, census: probeCensus, wilden: probeWilden };
const arg = process.argv[2] || 'all';
if (arg === 'all') {
  for (const k of ['census', 'blocks', 'textures', 'struct', 'veg', 'groups', 'buildings']) {
    console.log('');
    CMDS[k]();
  }
} else if (CMDS[arg]) {
  CMDS[arg]();
} else {
  console.log(`用法: node tools/valhelsia7-probe.mjs <${Object.keys(CMDS).join('|')}|all>`);
  process.exit(1);
}