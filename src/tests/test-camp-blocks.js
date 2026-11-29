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

// ==================== 前缀指纹（每批都跑）====================

test('camp: 前 159 项前缀指纹仍为 16d99151（末尾追加不清档）', () => {
  const reg = createRegistry();
  for (const d of BLOCKS) reg.register(d.name, d);
  reg.freeze();
  assertEqual(reg.fingerprintOfPrefix(159), '16d99151',
    '前 159 项 id 语义必须未变 —— 中间插入/删除/换序会清掉玩家手工建造');
});