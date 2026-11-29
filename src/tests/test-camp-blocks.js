// src/tests/test-camp-blocks.js — 沙漠兵营地带的方块声明与几何契约（P1）
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.12 / §4.2 / §4.3
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-blocks.md
//
// 本文件钉的都是**静默失效**（数值全绿而画面/玩法错）：
//   ① 前缀指纹位移：中间插入一项会让 159 之后的 id 全错位 ⇒ 玩家手工建造被清档；
//   ② 非 box 几何漏写 `opaque:false`：默认 opaqueTable=1 会剔邻居面 + 挡炮塔 LOS
//      ⇒ 画面出空洞且玩法变（四项后果见 CLAUDE.md）；
//   ③ 倒置台阶用了 `cobblestone_step_updown`（上下颠倒 **+ 水平镜像**）而不是
//      `planks_step_updown`（只上下颠倒）⇒ 与正置共用 orient 表时朝向全错；
//   ④ 火把整根吃 emissive ⇒ 看起来是一根发光棒而不是火把（逐部件 em 才对）。
//
// ⚠️ 不 import `tools/icon-fingerprint.mjs`（依赖 node:fs，浏览器解析失败 → 白屏）。
//    FLAT_BLOCKS 的完整性由 `check:data` 的 `[形状权威]` 环节守（Tier 2）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { TEMPLATES } from '../mesh/mesher.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { createRegistry } from '../voxel/block-registry.js';

/** 取声明（找不到直接 throw，避免后续断言在 undefined 上假绿） */
function defOf(name) {
  const d = BLOCKS.find((b) => b.name === name);
  assertNotNull(d, `${name} 未声明`);
  return d;
}

/** 几何在某个轴上的跨度（读真实顶点，不写死魔数） */
function spanOf(quads, axis) {
  const i = { x: 0, y: 1, z: 2 }[axis];
  let lo = Infinity, hi = -Infinity;
  for (const q of quads) for (const v of q.v) { if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
  return hi - lo;
}

/** 本期新增的全部方块名（分批追加，Task 5 核总数） */
const BATCH1 = ['oak_fence', 'dark_oak_fence', 'stone_brick_wall', 'cobblestone_wall',
  'iron_bars', 'torch', 'wall_torch', 'oak_fence_gate', 'dark_oak_fence_gate'];
const BATCH2 = ['ladder', 'oak_door', 'spruce_door', 'oak_trapdoor', 'oak_button',
  'campfire', 'oak_wall_sign'];
// Task 3：砂岩整块 4 + 台阶 5 种×2 + 半砖 6 种×2 + 砂岩墙 1 = 27
const SANDSTONE_FULL = ['sandstone', 'cut_sandstone', 'chiseled_sandstone', 'smooth_sandstone'];
const STAIR_BASES = ['sandstone_stairs', 'smooth_sandstone_stairs', 'stone_brick_stairs',
  'diorite_stairs', 'dark_oak_stairs'];
const SLAB_BASES = ['sandstone_slab', 'cut_sandstone_slab', 'smooth_sandstone_slab',
  'stone_brick_slab', 'oak_slab', 'dark_oak_slab'];
const BATCH3 = [...SANDSTONE_FULL,
  ...STAIR_BASES.flatMap((n) => [n, `${n}_updown`]),
  ...SLAB_BASES.flatMap((n) => [n, `${n}_updown`]),
  'sandstone_wall'];
// Task 4：整块杂项 10 项
const BATCH4 = ['barrel', 'crafting_table', 'furnace', 'target', 'pumpkin',
  'coarse_dirt', 'polished_andesite', 'dirt_path', 'gravel', 'spruce_planks'];

// ==================== Task 1：4 样 cherry-pick 几何 + 9 项 ====================

test('camp: 4 样 cherry-pick 几何都在 TEMPLATES 里', () => {
  for (const g of ['fence', 'wall', 'bars', 'torch']) {
    assertNotNull(TEMPLATES[g], `TEMPLATES.${g} 缺失`);
    assertTrue(TEMPLATES[g].length > 0, `TEMPLATES.${g} 是空数组`);
  }
});

test('camp: 9 项声明存在且 geometry 指向真实模板', () => {
  for (const n of BATCH1) {
    const d = defOf(n);
    assertNotNull(TEMPLATES[d.geometry], `${n} 的 geometry "${d.geometry}" 无 TEMPLATES 条目`);
  }
});

test('camp: 实心石墙 opaque:true，其余非 box 一律显式 opaque:false', () => {
  for (const n of ['stone_brick_wall', 'cobblestone_wall']) {
    assertEqual(defOf(n).opaque, true, `${n} 要挡视线与弹丸（opaqueTable=1）`);
  }
  for (const n of ['oak_fence', 'dark_oak_fence', 'iron_bars', 'torch', 'wall_torch',
    'oak_fence_gate', 'dark_oak_fence_gate']) {
    assertEqual(defOf(n).opaque, false, `${n} 必须显式 opaque:false（漏写会剔邻居面 + 挡 LOS）`);
  }
});

test('camp: 火把 emissive=14 且 solid=false；栅栏/墙/铁栏杆 solid=true', () => {
  for (const n of ['torch', 'wall_torch']) {
    assertEqual(defOf(n).emissive, 14, `${n} 的 emissive 必须是 MC 原版值 14`);
    assertEqual(defOf(n).solid, false, `${n} 无碰撞箱（照 hanging_lamp）`);
  }
  for (const n of ['oak_fence', 'dark_oak_fence', 'stone_brick_wall', 'cobblestone_wall', 'iron_bars']) {
    assertEqual(defOf(n).solid, true, `${n} 必须实心`);
  }
});

test('camp: 新方块一律不标 shadowCast:false（排除集合是封闭集）', () => {
  for (const n of BATCH1) {
    assertTrue(defOf(n).shadowCast !== false,
      `${n} 多标了 shadowCast:false —— 那 14 项清单对齐 mc-lite 上游，多标会让地形不投影`);
  }
});

test('camp: 火把几何逐部件自发光（头 em:true / 杆 em:false）', () => {
  const qs = TEMPLATES.torch;
  assertTrue(qs.some((q) => q.em === true), '火炬头必须 em:true');
  assertTrue(qs.some((q) => q.em === false),
    '木杆必须 em:false —— 整根都吃 emissive 会变成一根发光棒');
});

test('camp: 栅栏横杆沿 X 贯通整格（否则相邻栅栏之间有缝）', () => {
  assertTrue(Math.abs(spanOf(TEMPLATES.fence, 'x') - 1) < 1e-6,
    'fence 的 x 跨度必须是 1（贯通整格）');
  assertTrue(Math.abs(spanOf(TEMPLATES.bars, 'x') - 1) < 1e-6,
    'bars 的 x 跨度必须是 1（相邻铁栏杆要连上）');
});

test('camp: 墙的压顶宽于立柱（否则只是个柱子不是墙）', () => {
  const qs = TEMPLATES.wall;
  // 压顶是 y≥0.75 的那批 quad，它的 x 跨度必须 > 立柱的 0.3
  const cap = qs.filter((q) => q.v.every((v) => v[1] >= 0.75 - 1e-6));
  assertTrue(cap.length > 0, 'wall 必须有压顶部件');
  assertTrue(spanOf(cap, 'x') > 0.3 + 1e-6, '压顶必须宽于立柱 0.3');
});

test('camp: 9 项都有贴图映射', () => {
  for (const n of BATCH1) assertNotNull(FACES_DATA[n], `${n} 缺 FACES_DATA 映射`);
});

// ==================== Task 2：6 样新几何 + 7 项 ====================

test('camp: 6 样新几何都在 TEMPLATES 里', () => {
  for (const g of ['ladder', 'door', 'trapdoor', 'button', 'campfire', 'sign']) {
    assertNotNull(TEMPLATES[g], `TEMPLATES.${g} 缺失`);
    assertTrue(TEMPLATES[g].length > 0, `TEMPLATES.${g} 是空数组`);
  }
});

test('camp: 梯子是零厚度双面薄片（ds:true，否则背面看不见）', () => {
  const qs = TEMPLATES.ladder;
  assertTrue(qs.every((q) => q.ds === true), '梯子所有 quad 必须 ds:true');
  assertTrue(spanOf(qs, 'z') < 1e-6, '梯子必须是零厚度（z 跳度 0）');
});

test('camp: 门厚 3/16、活板门厚 3/16（MC elements 实测）', () => {
  // MC door_bottom_left = [0,0,0]→[3,16,16]；template_trapdoor_bottom = [0,0,0]→[16,3,16]
  assertTrue(Math.abs(spanOf(TEMPLATES.door, 'x') - 3 / 16) < 1e-6, '门厚必须 3/16');
  assertTrue(Math.abs(spanOf(TEMPLATES.trapdoor, 'y') - 3 / 16) < 1e-6, '活板门厚必须 3/16');
});

test('camp: 按钮是小凸块（6/16 × 2/16 × 4/16，MC button elements）', () => {
  const qs = TEMPLATES.button;
  assertTrue(Math.abs(spanOf(qs, 'x') - 6 / 16) < 1e-6, '按钮宽 6/16');
  assertTrue(Math.abs(spanOf(qs, 'y') - 2 / 16) < 1e-6, '按钮高 2/16');
  assertTrue(Math.abs(spanOf(qs, 'z') - 4 / 16) < 1e-6, '按钮深 4/16');
});

test('camp: 营火 5 个部件（4 根木条 + 中央底板）', () => {
  // MC campfire_off 有 5 个 elements，每个 boxQuads 出 6 面 ⇒ 30 quad
  assertEqual(TEMPLATES.campfire.length, 30, '5 部件 × 6 面');
});

test('camp: 营火 emissive=15 且 solid=false；门/活板门/梯子 solid=true', () => {
  const c = defOf('campfire');
  assertEqual(c.emissive, 15, '营火 emissive=15（照 glowstone/hanging_lamp）');
  assertEqual(c.solid, false, '营火无碰撞箱');
  for (const n of ['oak_door', 'spruce_door', 'oak_trapdoor', 'ladder']) {
    assertEqual(defOf(n).solid, true, `${n} 必须实心`);
  }
});

test('camp: 7 项新声明的非 box 几何都显式 opaque:false', () => {
  for (const n of BATCH2) {
    assertEqual(defOf(n).opaque, false, `${n} 必须显式 opaque:false`);
    assertNotNull(TEMPLATES[defOf(n).geometry], `${n} 的 geometry 无模板`);
  }
});

test('camp: 7 项都有贴图映射且不标 shadowCast:false', () => {
  for (const n of BATCH2) {
    assertNotNull(FACES_DATA[n], `${n} 缺 FACES_DATA 映射`);
    assertTrue(defOf(n).shadowCast !== false, `${n} 多标了 shadowCast:false`);
  }
});

// ==================== Task 3：砂岩系与台阶半砖 27 项 ====================

test('camp: 砂岩整块 4 项用 P0 烘焙的砂岩贴图（不是 sand）', () => {
  // MC 模型实测：sandstone=cube_bottom_top、cut/chiseled=cube_column、smooth=cube_all(sandstone_top)
  const wantTop = {
    sandstone: 'sandstone_top',
    cut_sandstone: 'sandstone_top',
    chiseled_sandstone: 'sandstone_top',
    smooth_sandstone: 'sandstone_top',
  };
  for (const [n, top] of Object.entries(wantTop)) {
    const d = defOf(n);
    assertEqual(d.geometry, 'box');
    assertEqual(d.cullMode, 'opaque');
    const f = FACES_DATA[n];
    assertNotNull(f, `${n} 缺贴图映射`);
    const topTile = Array.isArray(f) ? f[2] : f;
    assertEqual(topTile, top, `${n} 顶面必须是 ${top}（不是松散沙粒 sand）`);
  }
});

test('camp: sandstone 底面用 sandstone_bottom、侧面用 sandstone（MC cube_bottom_top）', () => {
  const f = FACES_DATA.sandstone;
  assertTrue(Array.isArray(f), 'sandstone 必须是六面数组');
  assertEqual(f[2], 'sandstone_top', '顶面');
  assertEqual(f[3], 'sandstone_bottom', '底面');
  assertEqual(f[0], 'sandstone', '侧面');
});

test('camp: 倒置台阶用 planks_step_updown 而非 cobblestone_step_updown（镜像陷阱）', () => {
  // cobblestone_step_updown 是「上下颠倒 + 水平镜像」，planks_step_updown 只上下颠倒。
  // 用前者会让 top/bottom 两种台阶的 orient 表差一个镜像 ⇒ 朝向全错。
  for (const base of STAIR_BASES) {
    assertEqual(defOf(base).geometry, 'cobblestone_step', `${base} 正置用 cobblestone_step`);
    assertEqual(defOf(`${base}_updown`).geometry, 'planks_step_updown',
      `${base}_updown 用了镜像几何会让 orient 表错`);
  }
});

test('camp: 半砖 om=0，台阶 om=4（照既有 sand_slab / sand_step 口径）', () => {
  for (const base of SLAB_BASES) {
    for (const n of [base, `${base}_updown`]) {
      assertEqual(defOf(n).orientationModes, 0, `${n} 半砖不参与旋转`);
    }
  }
  for (const base of STAIR_BASES) {
    for (const n of [base, `${base}_updown`]) {
      assertEqual(defOf(n).orientationModes, 4, `${n} 台阶靠 orient 转向`);
    }
  }
});

test('camp: 半砖正置 half_block / 倒置 half_block_updown', () => {
  for (const base of SLAB_BASES) {
    assertEqual(defOf(base).geometry, 'half_block');
    assertEqual(defOf(`${base}_updown`).geometry, 'half_block_updown');
  }
});

test('camp: 台阶与半砖全部显式 opaque:false（非 box 几何）', () => {
  for (const base of [...STAIR_BASES, ...SLAB_BASES]) {
    for (const n of [base, `${base}_updown`]) {
      assertEqual(defOf(n).opaque, false, `${n} 漏写 opaque:false 会剔邻居面 + 挡 LOS`);
      assertEqual(defOf(n).cullMode, 'cutout', `${n} 必须走 cutout 通道`);
    }
  }
});

test('camp: sandstone_wall 是 opaque:true 且用侧面贴图（不是 top）', () => {
  const d = defOf('sandstone_wall');
  assertEqual(d.opaque, true, '实心砂岩墙要挡视线与弹丸');
  assertEqual(d.geometry, 'wall');
  // MC template_wall_post 的 wall 键 = minecraft:block/sandstone（侧面）
  assertEqual(FACES_DATA.sandstone_wall, 'sandstone', '墙用侧面图，不是 sandstone_top');
});

test('camp: 27 项都有贴图映射且不标 shadowCast:false', () => {
  assertEqual(BATCH3.length, 27);
  for (const n of BATCH3) {
    assertNotNull(FACES_DATA[n], `${n} 缺 FACES_DATA 映射`);
    assertTrue(defOf(n).shadowCast !== false, `${n} 多标了 shadowCast:false`);
  }
});

// ==================== Task 4：整块杂项 10 项 ====================

test('camp: 10 项整块都是 box + solid + opaque', () => {
  for (const n of BATCH4) {
    const d = defOf(n);
    assertEqual(d.geometry, 'box', `${n} 必须是单位立方体`);
    assertEqual(d.solid, true, `${n} 必须实心`);
    assertEqual(d.cullMode, 'opaque', `${n} 走 opaque 通道`);
  }
});

test('camp: 有朝向的多面方块 om=4（barrel/furnace/crafting_table/pumpkin）', () => {
  for (const n of ['barrel', 'furnace', 'crafting_table', 'pumpkin']) {
    assertEqual(defOf(n).orientationModes, 4, `${n} 有正面，必须可旋转`);
  }
});

test('camp: 熔炉/工作台/桶 的六面含各自的功能面图（不是六面同图）', () => {
  const want = {
    furnace: 'furnace_front',
    crafting_table: 'crafting_table_front',
    barrel: 'barrel_top',
  };
  for (const [n, face] of Object.entries(want)) {
    const f = FACES_DATA[n];
    assertTrue(Array.isArray(f), `${n} 必须是六面数组`);
    assertEqual(f.length, 6, `${n} 六面齐全`);
    assertTrue(f.includes(face), `${n} 必须含 ${face}`);
  }
});

test('camp: 土路顶底异图（顶 dirt_path_top / 底 dirt）', () => {
  const f = FACES_DATA.dirt_path;
  assertTrue(Array.isArray(f), 'dirt_path 必须是六面数组');
  assertEqual(f[2], 'dirt_path_top', '顶面是踩实的土路');
  assertEqual(f[3], 'dirt', '底面是普通土');
  assertEqual(f[0], 'dirt_path_side', '侧面是草沿过渡');
});

test('camp: 10 项都有贴图映射且不标 shadowCast:false', () => {
  for (const n of BATCH4) {
    assertNotNull(FACES_DATA[n], `${n} 缺 FACES_DATA 映射`);
    assertTrue(defOf(n).shadowCast !== false, `${n} 多标了 shadowCast:false`);
  }
});

// ==================== 前缀指纹（每批都跑）====================

test('camp: 前 159 项前缀指纹仍为 16d99151（末尾追加不清档）', () => {
  const reg = createRegistry();
  for (const d of BLOCKS) reg.register(d.name, d);
  reg.freeze();
  assertEqual(reg.fingerprintOfPrefix(159), '16d99151',
    '前 159 项 id 语义必须未变 —— 中间插入/删除/换序会清掉玩家手工建造');
});

// ==================== Task 5：终局总数 ====================

test('camp: P1 共新增 53 项（BLOCKS 212）且无重名', () => {
  assertEqual(BLOCKS.length, 212, '159 既有 + 53 新增（9+7+27+10）');
  const all = [...BATCH1, ...BATCH2, ...BATCH3, ...BATCH4];
  assertEqual(all.length, 53, '四批清单合计 53');
  assertEqual(new Set(all).size, 53, '四批之间无重名');
  // 新增项必须恰好是 BLOCKS 的 159 之后部分（逐项按序）
  assertEqual(BLOCKS.slice(159).map((b) => b.name).join(','), all.join(','),
    '新增 53 项必须按批次顺序追加在末尾');
});

test('camp: 53 项的 geometry 全部有对应模板（无静默 fallback 立方体）', () => {
  for (const n of [...BATCH1, ...BATCH2, ...BATCH3, ...BATCH4]) {
    const g = defOf(n).geometry;
    if (g === 'box' || g === undefined) continue;
    assertNotNull(TEMPLATES[g], `${n} 的 geometry "${g}" 无 TEMPLATES 条目`);
  }
});

test('camp: 10 样新几何全在 TEMPLATES（4 cherry-pick + 6 新建）', () => {
  for (const g of ['fence', 'wall', 'bars', 'torch', 'ladder', 'door', 'trapdoor', 'button', 'campfire', 'sign']) {
    assertNotNull(TEMPLATES[g], `TEMPLATES.${g} 缺失`);
  }
});