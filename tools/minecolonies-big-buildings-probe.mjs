// tools/minecolonies-big-buildings-probe.mjs — 「MineColonies 里还有哪些巨大建筑可迁移」的离线探针
//
// 配套文档：docs/minecolonies-big-buildings-survey.md
// 姊妹探针：tools/minecolonies-blueprint-probe.mjs（全库构成普查，口径不同：那份按「文件」分档，
//   本份按「建筑」排体量并算逐座缺口）
// 上游：~/jaylli/minecolonies（ldtteam/minecolonies, GPL-3.0）
//
// ⚠️ **这是调研探针，不是生产实现，也不是冻结基线**：
//   · 只读 `.blueprint`（gzip + 未压缩 NBT）与 `data/**.nbt`（vanilla structure），不写任何文件；
//   · 「本仓可表达」= blocks-data.js 名字 ∪ RENAME ∪ 剥 `native_` 前缀 ∪ EQ 语义等价表，
//     后两者是**人工核对的近似**，不是形式化等价；
//   · 占位块（`structurize:*`）的最终材料由上游建筑配置决定，**不在仓库里** ⇒ 本文的
//     「占位%」只是量，不含「它该变成什么」；
//   ⇒ 输出的绝对数值是**数量级依据**。落地实现须重测并按 Tier 2/Tier 4 钉住。
//
// ☠️ **三条已被实测推翻的写法（本探针刻意避开，改动前先读）**：
//   ① **NBT tag 7/11 必须推进游标**：`case 7` 要 `p += 4 + n`、`case 11` 每次读后要 `p += 4`。
//      漏了会让解析在第一个 blocks 数组处提前结束 —— 9515 个文件里 **1231 个** 因此静默返回
//      `size_x === undefined`，体量榜全是 0 格（本探针第一版就是这么错的）。
//      自证判据：`consumed === total`（解压后逐字节读尽）+ `ceil(vol/2) === ints`。
//   ② **palette 里同一个 Name 有多个条目**（不同 Properties）：`minecraft:stone_brick_stairs`
//      在 townhall3 里有 **35 个条目 / 1338 格**。按 Name 做 `map.set(name, count)` 会**只留最后
//      一个条目的格数**（1 格）⇒ 缺口被低估三个数量级。必须 `+=`。
//   ③ **`content` 含水**：船 / 沉船 / 护城河类蓝图的水占 30~71%，直接按非空格排体量会把
//      「一箱水」排到建筑榜前列（caledonia 大船 6821 格里 4820 格是水，干体只有 1349）。
//      故本探针另算 `dry`（扣水/占位/domum/colony/无玩法装饰）。
//
// 用法：
//   node tools/minecolonies-big-buildings-probe.mjs                 # 体量榜 + 材料写死档 + .nbt 榜
//   node tools/minecolonies-big-buildings-probe.mjs --gap <rel...>   # 逐座缺口明细（三口径）
//   node tools/minecolonies-big-buildings-probe.mjs --json           # 机器可读
//   node tools/minecolonies-big-buildings-probe.mjs --ascii <rel> [y,y,...]   # 逐层剖面（认真有建筑）
// 只读：不写任何文件、不改世界、不依赖 three / DOM。

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { gunzipSync } from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const UPSTREAM = path.join(os.homedir(), 'jaylli/minecolonies/src/main/resources');
const BP = path.join(UPSTREAM, 'blueprints/minecolonies');
const NBT_DIR = path.join(UPSTREAM, 'data/minecolonies/structures');

// ---------------------------------------------------------------- NBT（tag 1~12）

/** 解析已解压的 NBT。☠️ tag 7/11 的游标推进见文件头 ①。 */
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
      default: throw new Error(`未知 NBT tag ${t} @ ${p}`);
    }
  }
  buf[p++]; str();
  const root = pl(10);
  return { root, consumed: p, total: buf.length };
}

function readFile(file) {
  const raw0 = fs.readFileSync(file);
  const raw = raw0[0] === 0x1f && raw0[1] === 0x8b ? gunzipSync(raw0) : raw0;
  const { root, consumed, total } = parseNbt(raw);
  if (consumed !== total) throw new Error(`NBT 未读尽 ${consumed}/${total}：${file}`);
  return root;
}

function walk(dir, ext, base = dir, out = []) {
  for (const e of fs.readdirSync(dir)) {
    const q = path.join(dir, e);
    if (fs.statSync(q).isDirectory()) walk(q, ext, base, out);
    else if (e.endsWith(ext)) out.push(q.slice(base.length + 1));
  }
  return out;
}

// ---------------------------------------------------------------- 本仓可表达集合

/** 本仓短名 → 原版名（沿用 minecolonies-blueprint-probe.mjs 的人工近似映射） */
const RENAME = Object.freeze({
  planks: 'oak_planks', wood: 'oak_log', grass: 'grass_block', sand_step: 'sandstone_stairs',
  sand_slab: 'sandstone_slab', marble: 'quartz_block', planks_step: 'oak_stairs',
  planks_step_updown: 'oak_stairs', cobblestone_step: 'cobblestone_stairs',
  cobblestone_step_updown: 'cobblestone_stairs', smooth_stone_1: 'smooth_stone',
  oak_planks_1: 'oak_planks', dark_planks: 'dark_oak_planks', dark_oak: 'dark_oak_log',
  leaves: 'oak_leaves', swamp_leaves: 'oak_leaves', snow_leaves: 'spruce_leaves',
  flower: 'poppy', bush_grass: 'short_grass', glass_block: 'glass',
  emerald: 'emerald_block', amethyst: 'amethyst_block', debris: 'ancient_debris',
  iron: 'iron_block', diamond: 'diamond_block', moss: 'moss_block',
  hay_bale: 'hay_block', bookbox: 'bookshelf', swamp_grass: 'grass_block',
  stone_diorite: 'diorite', mossy_stone: 'mossy_cobblestone', block_of_quartz: 'quartz_block',
  light_gray_cloth: 'light_gray_wool', nether_bricks_1: 'nether_bricks',
  lilypad: 'lily_pad', white_planks: 'white_wool', blue_planks: 'blue_wool',
  green_planks: 'green_wool',
});

/**
 * 语义等价：本仓 `native_*` 已入库的同一原版方块（**贴图不同源，语义同一**）。
 * ⚠️ 只表达「本仓有一个语义对应的方块可用」，不声称贴图逐字节相同 ——
 * 实测 `native_planks_spruce` 与上游 `spruce_planks.png` sha256 不同（程序化重着色产物）。
 */
const EQ = Object.freeze({
  spruce_log: 'native_log_spruce', spruce_planks: 'native_planks_spruce',
  birch_planks: 'native_planks_birch', spruce_leaves: 'native_leaves_spruce_deep',
  grass: 'short_grass', tall_grass: 'short_grass', fern: 'native_fern', large_fern: 'native_fern',
  farmland: 'native_farmland', dandelion: 'native_dandelion', poppy: 'native_poppy',
  gravel: 'native_gravel', sandstone: 'native_sandstone', pumpkin: 'native_pumpkin',
  carved_pumpkin: 'native_jack_o_lantern', coal_ore: 'native_coal_ore', torch: 'native_torch',
  ladder: 'native_ladder', furnace: 'native_furnace', crafting_table: 'native_crafting_table',
  brown_mushroom: 'native_brown_mushroom', snow: 'native_snow_layer',
});

/**
 * 无玩法装饰件（可丢弃，与 bake-mystical-site 的 DROP 同思路）。
 * 判据是「本仓无对应玩法概念」：牌/旗帜/地毯/蜡烛/花盆/红石/头颅/功能性工作方块。
 */
const DROP = /(potted_|flower_pot|_carpet|_candle|_banner|_sign|redstone|^repeater$|^comparator$|tripwire|_pressure_plate|_button|^lever$|^cake$|^fire$|^cobweb$|_sapling$|^rail$|powered_rail|detector_rail|activator_rail|^hopper$|^dispenser$|^dropper$|^observer$|^sticky_piston$|^piston$|^spawner$|^jigsaw$|glow_lichen|^bell$|^lectern$|^loom$|^composter$|^smoker$|^brewing_stand$|cauldron|^enchanting_table$|^ender_chest$|^cartography_table$|^target$|^scaffolding$|_coral|^end_rod$|^spore_blossom$|^hanging_roots$|^bamboo$|^sugar_cane$|^nether_wart$|^mycelium$|^rose_bush$|^lilac$|^blue_orchid$|^cornflower$|^wither_rose$|^sea_pickle$|^seagrass$|^kelp$|^coal_block$|^lapis_block$|^raw_gold_block$|^netherite_block$|^honey_block$|^honeycomb_block$|^dried_kelp_block$|^beehive$|^beacon$|^jukebox$|^grindstone$|^smithing_table$|^fletching_table$|^stonecutter$|^blast_furnace$|amethyst_cluster|^anvil$|damaged_anvil|chipped_anvil|sculk|^white_tulip$|^red_tulip$|^pink_tulip$|^orange_tulip$|^peony$|^azure_bluet$|^oxeye_daisy$|^allium$|^lily_of_the_valley$|^flowering_azalea|^note_block$|^daylight_detector$|^dragon_head$|^dragon_wall_head$|^sweet_berry_bush$|^decorated_pot$|^wither_skeleton_skull$|^skeleton_skull$|^zombie_head$|^creeper_head$)/;

/**
 * 从 `blocks-data.js` 源码取方块名。
 *
 * ☠️ **字符类必须含大写**：`handrailA` / `handrailB` 两项带大写字母，
 *    用 `[a-z0-9_]` 会漏掉它们 ⇒ 方块数被低估 2（187 vs 真实 189）。
 *    本轮实测抓到：`BLOCKS.length` 是权威，正则只是它的近似。
 */
const namesOf = (src) => [...src.matchAll(/"name":"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);

function expressible(names) {
  const S = new Set();
  for (const n of names) {
    S.add(RENAME[n] || n);
    if (n.startsWith('native_')) S.add(n.slice(7));
  }
  return S;
}
const have = (n, S) => S.has(n) || (EQ[n] && (S.has(EQ[n]) || S.has(EQ[n].replace(/^native_/, ''))));

/** 几何族（决定「补一族 = 一次几何工作 + N 张贴图」的粒度） */
function familyOf(n) {
  for (const [suf, fam] of [
    ['_stairs', '楼梯'], ['_slab', '半砖'], ['_wall', '墙'], ['_fence_gate', '栅栏门'],
    ['_fence', '栅栏'], ['_pane', '玻璃板'], ['_trapdoor', '活板门'], ['_door', '门'],
    ['_bed', '床'], ['_torch', '火把'], ['_leaves', '树叶'], ['_log', '原木'], ['_wood', '原木'],
    ['_planks', '木板'], ['_terracotta', '陶瓦'], ['_concrete_powder', '混凝土粉'],
    ['_concrete', '混凝土'], ['_stained_glass', '彩色玻璃'], ['_wool', '羊毛'],
    ['_bars', '铁栏杆'], ['lantern', '灯'], ['chain', '铁链'], ['campfire', '营火'], ['barrel', '木桶'],
  ]) if (n === suf.replace(/^_/, '') || n.endsWith(suf)) return fam;
  return `单件:${n}`;
}

// ---------------------------------------------------------------- 逐文件统计

/** 蓝图 → 逐 Name 格数（☠️ 必须 +=，见文件头 ②）+ 内容 bbox + 分类格数 */
function censusBlueprint(root) {
  const sx = root.size_x, sy = root.size_y, sz = root.size_z;
  const vol = sx * sy * sz;
  const ints = root.blocks || [];
  if (ints.length !== Math.ceil(vol / 2)) throw new Error(`体积校验失败 ints=${ints.length} vol=${vol}`);
  const pal = root.palette || [];
  const idx = new Array(ints.length * 2);
  for (let i = 0; i < ints.length; i++) { idx[i * 2] = (ints[i] >>> 16) & 0xffff; idx[i * 2 + 1] = ints[i] & 0xffff; }
  const bag = new Map();
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, minZ = Infinity, maxZ = -1;
  // ☠️ y-major 轴序（调研 §1.2 用 tile_entity 落格判据实测 100.0%）
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const e = pal[idx[(y * sz + z) * sx + x]];
    if (!e || !e.Name || e.Name === 'minecraft:air') continue;
    bag.set(e.Name, (bag.get(e.Name) || 0) + 1);
    if (e.Name.startsWith('minecraft:') && e.Name !== 'minecraft:water' && e.Name !== 'minecraft:lava') {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  return { size: [sx, sy, sz], bbox: maxX < 0 ? [0, 0, 0] : [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1], bag };
}

/** vanilla structure `.nbt` → 同一形状（pos 是显式三元组，无轴序问题） */
function censusNbt(root) {
  const size = root.size || [0, 0, 0];
  const pal = root.palette || [];
  const bag = new Map();
  for (const b of root.blocks || []) {
    const e = pal[b.state];
    if (!e || !e.Name || e.Name === 'minecraft:air') continue;
    bag.set(e.Name, (bag.get(e.Name) || 0) + 1);
  }
  return { size, bbox: size, bag };
}

function summarize(rel, { size, bbox, bag }) {
  const sum = (pred) => [...bag].filter(([n]) => pred(n)).reduce((a, [, c]) => a + c, 0);
  const cells = sum(() => true);
  const water = sum((n) => n === 'minecraft:water' || n === 'minecraft:lava');
  const subst = sum((n) => n.startsWith('structurize:'));
  const domum = sum((n) => n.startsWith('domum_ornamentum:'));
  const colony = sum((n) => n.startsWith('minecolonies:') || n.startsWith('multipiston:'));
  const other = sum((n) => !n.startsWith('minecraft:') && !n.startsWith('structurize:')
    && !n.startsWith('domum_ornamentum:') && !n.startsWith('minecolonies:') && !n.startsWith('multipiston:'));
  const decor = sum((n) => n.startsWith('minecraft:') && DROP.test(n.slice(10)));
  const vanilla = [...bag].filter(([n]) => n.startsWith('minecraft:'))
    .map(([n, c]) => [n.slice(10), c])
    .filter(([n]) => n !== 'water' && n !== 'lava');
  const parts = rel.split('/');
  return {
    rel, style: parts[0], cat: parts.slice(1, -1).join('/'), name: parts.at(-1).replace(/\.(blueprint|nbt)$/, ''),
    size, bbox, cells, water, subst, domum, colony, other, decor,
    dry: cells - water - subst - domum - colony - other - decor,
    vanillaTypes: vanilla.length, vanilla,
  };
}

function gapsOf(row, S) {
  const g = row.vanilla.filter(([n]) => !DROP.test(n) && !have(n, S)).sort((a, b) => b[1] - a[1]);
  return { n: g.length, cells: g.reduce((a, [, c]) => a + c, 0), list: g };
}

// ---------------------------------------------------------------- 主流程

const argv = process.argv.slice(2);
const AS_JSON = argv.includes('--json');
const ASCII = argv.indexOf('--ascii');
const GAP = argv.indexOf('--gap');

if (!fs.existsSync(BP)) { console.error(`找不到上游蓝图目录：${BP}`); process.exit(1); }

// ---- 剖面模式：确认候选里真有建筑（不是空壳）----
if (ASCII >= 0) {
  const rel = argv[ASCII + 1];
  const layers = (argv[ASCII + 2] || '').split(',').filter(Boolean).map(Number);
  const root = readFile(path.join(BP, rel));
  const { size, bag } = censusBlueprint(root);
  const [sx, sy, sz] = size;
  const pal = root.palette;
  const idx = []; for (const v of root.blocks) idx.push((v >>> 16) & 0xffff, v & 0xffff);
  const at = (x, y, z) => pal[idx[(y * sz + z) * sx + x]];
  console.log(`${rel}  容器 ${size.join('×')}`);
  for (let y = 0; y < sy; y++) {
    const b = new Map();
    for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
      const e = at(x, y, z); if (!e || !e.Name || e.Name === 'minecraft:air') continue;
      b.set(e.Name, (b.get(e.Name) || 0) + 1);
    }
    const n = [...b.values()].reduce((a, c) => a + c, 0);
    console.log(`y=${String(y).padStart(2)} 非空${String(n).padStart(5)}  `
      + [...b.entries()].sort((a, c) => c[1] - a[1]).slice(0, 4).map(([k, c]) => `${k.replace('minecraft:', '')}:${c}`).join(' '));
  }
  for (const y of layers) {
    console.log(`\n--- y=${y} 剖面（x→右, z→下；#=原版 .=占位 o=domum C=colony 空=空气）---`);
    for (let z = 0; z < sz; z++) {
      let line = '';
      for (let x = 0; x < sx; x++) {
        const nm = at(x, y, z)?.Name || 'minecraft:air';
        line += nm === 'minecraft:air' ? ' ' : nm.startsWith('structurize:') ? '.'
          : nm.startsWith('domum_ornamentum:') ? 'o' : nm.startsWith('minecolonies:') ? 'C' : '#';
      }
      console.log(line);
    }
  }
  process.exit(0);
}

// ---- 方块集：main（当前主干）+ 两个未合并分支（可选，存在才读）----
const mainNames = namesOf(fs.readFileSync(path.join(ROOT, 'src/voxel/blocks-data.js'), 'utf8'));
const SETS = { main: expressible(mainNames) };
const BRANCH_FILES = { camp: '/tmp/bd-desert-camp.js', town: '/tmp/bd-town.js' };
const branchCounts = {};
for (const [k, f] of Object.entries(BRANCH_FILES)) {
  if (!fs.existsSync(f)) continue;
  const ns = namesOf(fs.readFileSync(f, 'utf8'));
  SETS[k] = expressible(ns);
  branchCounts[k] = ns.length;
}
// 合并口径 = main ∪ 所有可读到的分支（回答「先合并 desert-camp 再迁」这条路）
if (SETS.camp) {
  const merged = new Set([...mainNames, ...namesOf(fs.readFileSync(BRANCH_FILES.camp, 'utf8'))]);
  SETS.merged = expressible([...merged]);
  branchCounts.merged = merged.size;
}

const files = walk(BP, '.blueprint').sort();
const rows = [];
let bad = 0;
for (const rel of files) {
  try { rows.push(summarize(rel, censusBlueprint(readFile(path.join(BP, rel))))); }
  catch { bad++; }
}
const nbtRows = fs.existsSync(NBT_DIR)
  ? walk(NBT_DIR, '.nbt').sort().map((rel) => summarize(rel, censusNbt(readFile(path.join(NBT_DIR, rel)))))
  : [];

// ---- 逐座缺口模式 ----
if (GAP >= 0) {
  const list = argv.slice(GAP + 1).filter((a) => !a.startsWith('--'));
  const keys = Object.keys(SETS);
  for (const rel of list) {
    const row = rows.find((r) => r.rel === rel) || nbtRows.find((r) => r.rel === rel);
    if (!row) { console.log(`找不到：${rel}`); continue; }
    console.log(`\n## ${rel}  容器 ${row.size.join('×')}  内容 bbox ${row.bbox.join('×')}`);
    console.log(`   非空 ${row.cells}  干建筑体 ${row.dry}  水 ${row.water}  占位 ${row.subst}  domum ${row.domum}  colony ${row.colony}  装饰 ${row.decor}`);
    for (const k of keys) {
      const g = gapsOf(row, SETS[k]);
      console.log(`   ${k} 缺 ${g.n} 种 / ${g.cells} 格：${g.list.map(([n, c]) => `${n}:${c}`).join(' ') || '（零缺口）'}`);
    }
  }
  process.exit(0);
}

const pct = (a, b) => `${(b ? a / b * 100 : 0).toFixed(0)}%`;
const fmt = (r) => `${String(r.dry).padStart(6)}干 ${String(r.cells).padStart(6)}非空 `
  + `${r.bbox.join('×').padEnd(12)} 水${pct(r.water, r.cells).padStart(4)} 占位${pct(r.subst, r.cells).padStart(4)} `
  + `domum${pct(r.domum, r.cells).padStart(4)} `
  + Object.keys(SETS).map((k) => { const g = gapsOf(r, SETS[k]); return `${k}缺${String(g.n).padStart(3)}种/${String(g.cells).padStart(5)}格`; }).join(' ')
  + `  ${r.rel}`;

if (AS_JSON) {
  console.log(JSON.stringify({
    files: rows.length, bad, blockCounts: { main: mainNames.length, ...branchCounts },
    rows: rows.map((r) => ({ ...r, gaps: Object.fromEntries(Object.keys(SETS).map((k) => [k, gapsOf(r, SETS[k])])) })),
    nbtRows: nbtRows.map((r) => ({ ...r, gaps: Object.fromEntries(Object.keys(SETS).map((k) => [k, gapsOf(r, SETS[k])])) })),
  }, null, 1));
  process.exit(0);
}

const L = [];
const P = (s = '') => L.push(s);
P(`MineColonies 巨大建筑普查（上游 ${BP}）`);
P(`蓝图 ${rows.length}（解析失败 ${bad}）  原版 .nbt ${nbtRows.length}`);
P(`方块数：main=${mainNames.length}${Object.entries(branchCounts).map(([k, v]) => `  ${k}=${v}`).join('')}`);
P();
P('=== A. 全库干建筑体 Top 30（扣水/占位/domum/colony/装饰）===');
for (const r of [...rows].sort((a, b) => b.dry - a.dry).slice(0, 30)) P('  ' + fmt(r));
P();
P('=== B. 材料写死档：占位<3% ∧ domum<10% ∧ 干体≥2500 ===');
const solid = rows.filter((r) => r.subst / r.cells < 0.03 && r.domum / r.cells < 0.10 && r.dry >= 2500);
for (const r of solid.sort((a, b) => b.dry - a.dry)) P('  ' + fmt(r));
P(`  共 ${solid.length}`);
P();
P('=== C. cavern 石构大厅族（infrastructure/megahalls）全清单 ===');
for (const r of rows.filter((r) => r.cat.includes('megahalls')).sort((a, b) => b.dry - a.dry)) P('  ' + fmt(r));
P();
P('=== D. 原版 .nbt 结构按干体 Top 15 ===');
for (const r of [...nbtRows].sort((a, b) => b.dry - a.dry).slice(0, 15)) P('  ' + fmt(r));
P();
P('=== E. 族解锁曲线（干体≥2500 的候选，贪心：每步补一族看累计可烘座数）===');
for (const k of Object.keys(SETS)) {
  const cand = rows.filter((r) => r.dry >= 2500).map((r) => {
    const g = gapsOf(r, SETS[k]);
    return { rel: r.rel, dry: r.dry, fams: [...new Set(g.list.map(([n]) => familyOf(n)))] };
  });
  const cnt = new Map();
  for (const c of cand) for (const f of c.fams) cnt.set(f, (cnt.get(f) || 0) + 1);
  const order = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);
  P(`  ---- 口径 ${k}（候选 ${cand.length} 座）----`);
  const picked = [];
  for (let step = 0; step < 12; step++) {
    let best = null;
    for (const f of order.filter((x) => !picked.includes(x))) {
      const set = new Set([...picked, f]);
      const ok = cand.filter((c) => c.fams.every((x) => set.has(x)));
      const cells = ok.reduce((a, c) => a + c.dry, 0);
      if (!best || ok.length > best.n || (ok.length === best.n && cells > best.cells)) best = { f, n: ok.length, cells };
    }
    if (!best) break;
    picked.push(best.f);
    P(`    +${best.f.padEnd(10)} ⇒ ${String(best.n).padStart(3)}/${cand.length} 座，${String(best.cells).padStart(7)} 干格`);
  }
}
console.log(L.join('\n'));