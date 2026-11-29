// src/tests/test-camp-bake.js — 沙漠兵营蓝图分类映射的纯函数（P2）
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.5 / §4.4 / §4.6
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-bake.md Task 2
//
// 本文件只测**纯函数**（`tools/camp-classify.mjs` + `tools/camp-map-data.mjs`），
// 喂**合成蓝图**，不读真实 `.blueprint`（浏览器无 gunzip 的 fs 入口）。
// 真实素材的判据落在 node 烘焙器自检与 `check:data` 的 `[兵营蓝图]`（Tier 2）。
//
// ⚠️ **绝不能 import `tools/camp-fingerprint.mjs`** —— 它依赖 node:fs/node:crypto，
// 浏览器解析失败 → 模块不加载 → Worker 起不来 → 白屏，而 check:arch 抓不到。
//
// 钉的静默失效：
//   ① 未知源方块被静默丢弃 ⇒ 建筑出现看不见的洞（makeColumnSetter 对未注册名静默 return）；
//   ② 占位块平铺成一种材质 ⇒ 地基与墙体同色（实测两者暴露面数差 3 倍）；
//   ③ half=top 用了镜像几何 ⇒ 与正置共用 orient 表时朝向全错；
//   ④ 栏杆丢朝向 ⇒ 护栏变成一排断杆。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertThrows, assertNotNull } from './assert.js';
import { classify, substitutionRole, railOrient } from '../../tools/camp-classify.mjs';
import {
  CAMP_SUBSTITUTION, CAMP_FLOOR_MAX_Y, CAMP_BLOCK_MAP, CAMP_STAIR_MAP,
} from '../../tools/camp-map-data.mjs';
import { FACING_TO_ORIENT } from '../../tools/camp-orient-data.mjs';

/** 合成蓝图：cells 是 Map<"x,y,z", {Name, Properties?}> */
function mkBp(sx, sy, sz, cells) {
  return { sx, sy, sz, at: (x, y, z) => cells.get(`${x},${y},${z}`) ?? null };
}
/** 单格蓝图助手 */
function one(name, props) {
  return mkBp(1, 1, 1, new Map([['0,0,0', { Name: name, Properties: props }]]));
}

// ==================== 空气与丢弃 ====================

test('camp classify: 空气 / cave_air / void_air 都返回 null', () => {
  for (const n of ['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']) {
    assertEqual(classify(one(n), 0, 0, 0), null, `${n} 应当空气`);
  }
  assertEqual(classify(mkBp(1, 1, 1, new Map()), 0, 0, 0), null, '空格应当空气');
});

test('camp classify: minecolonies 命名空间整批丢弃（hut 逻辑桩）', () => {
  for (const n of ['minecolonies:blockhutguardtower', 'minecolonies:blockminecoloniesrack',
    'minecolonies:blockhutbarracks']) {
    assertEqual(classify(one(n), 0, 0, 0), null, `${n} 是殖民地逻辑方块，必须丢弃`);
  }
});

test('camp classify: 未知源方块必须 throw（不许静默丢弃）', () => {
  // ⚠️ 这是本文件最重要的一条：静默 return null 会让那格变 air，
  //    而格数判据可能仍然「合理」（少一格看不出来）。
  assertThrows(() => classify(one('minecraft:__no_such_block__'), 0, 0, 0));
  assertThrows(() => classify(one('someothermod:thing'), 0, 0, 0));
});

// ==================== 台阶：half + facing ====================

test('camp classify: 台阶 half=bottom → 正置，half=top → _updown', () => {
  const b = classify(one('minecraft:stone_brick_stairs',
    { half: 'bottom', facing: 'west', shape: 'straight' }), 0, 0, 0);
  assertEqual(b.block, 'stone_brick_stairs');
  assertEqual(b.meta, FACING_TO_ORIENT.west);
  const t = classify(one('minecraft:stone_brick_stairs',
    { half: 'top', facing: 'west', shape: 'straight' }), 0, 0, 0);
  assertEqual(t.block, 'stone_brick_stairs_updown', 'half=top 必须用倒置方块');
  assertEqual(t.meta, (FACING_TO_ORIENT.west + 2) & 3, '倒置 orient +2 mod 4');
});

test('camp classify: 倒置台阶目标必须是 planks_step_updown 系（非镜像）', () => {
  // 映射表里的倒置项不得指向 cobblestone_step_updown（那是上下颠倒+水平镜像）
  for (const [src, pair] of Object.entries(CAMP_STAIR_MAP)) {
    assertTrue(pair[1] !== 'cobblestone_step_updown',
      `${src} 的倒置目标用了镜像几何 cobblestone_step_updown`);
  }
});

test('camp classify: 台阶 facing 缺失必须 throw', () => {
  assertThrows(() => classify(one('minecraft:stone_brick_stairs', { half: 'bottom' }), 0, 0, 0));
});

test('camp classify: 台阶 half 未知必须 throw', () => {
  assertThrows(() => classify(one('minecraft:stone_brick_stairs', { facing: 'west' }), 0, 0, 0));
});

test('camp classify: 转角台阶（shape=inner_left）按直台阶近似', () => {
  const r = classify(one('minecraft:oak_stairs',
    { half: 'bottom', facing: 'north', shape: 'inner_left' }), 0, 0, 0);
  assertNotNull(r, '转角台阶不得丢弃（会破缺屋顶轮廓）');
  assertEqual(r.meta, FACING_TO_ORIENT.north, 'shape 不影响 orient（本仓只有直台阶）');
});

// ==================== 半砖 ====================

test('camp classify: 半砖 type=bottom/top 分流', () => {
  const b = classify(one('minecraft:oak_slab', { type: 'bottom' }), 0, 0, 0);
  assertEqual(b.block, 'oak_slab');
  const t = classify(one('minecraft:oak_slab', { type: 'top' }), 0, 0, 0);
  assertEqual(t.block, 'oak_slab_updown');
});

test('camp classify: 半砖 type=double → 整块', () => {
  assertEqual(classify(one('minecraft:oak_slab', { type: 'double' }), 0, 0, 0).block, 'oak_planks');
  assertEqual(classify(one('minecraft:stone_brick_slab', { type: 'double' }), 0, 0, 0).block, 'stone_bricks');
});

test('camp classify: 半砖 type 未知必须 throw', () => {
  assertThrows(() => classify(one('minecraft:oak_slab', {}), 0, 0, 0));
});

// ==================== 占位块角色分流 ====================

test('camp substitutionRole: y<=CAMP_FLOOR_MAX_Y → floor', () => {
  const cells = new Map();
  for (let y = 0; y <= CAMP_FLOOR_MAX_Y; y++) cells.set(`0,${y},0`, { Name: 'structurize:blocksubstitution' });
  const bp = mkBp(1, 5, 1, cells);
  for (let y = 0; y <= CAMP_FLOOR_MAX_Y; y++) {
    assertEqual(substitutionRole(bp, 0, y, 0), 'floor', `y=${y} 应是地基`);
  }
});

test('camp substitutionRole: 上方是空气 → roof', () => {
  // y=4 有块，y=5 空 ⇒ roof（y 必须 > FLOOR_MAX_Y 才走到这条）
  const bp = mkBp(1, 6, 1, new Map([['0,4,0', { Name: 'structurize:blocksubstitution' }]]));
  assertEqual(substitutionRole(bp, 0, 4, 0), 'roof');
});

test('camp substitutionRole: 水平>=2 非空气邻居 → wall', () => {
  // 中心 (1,4,1)，上下都有块（不是 roof），左右有块 ⇒ wall
  const cells = new Map([
    ['1,4,1', { Name: 'structurize:blocksubstitution' }],
    ['1,5,1', { Name: 'minecraft:stone' }],   // 上方非空 ⇒ 不是 roof
    ['0,4,1', { Name: 'minecraft:stone' }],
    ['2,4,1', { Name: 'minecraft:stone' }],
  ]);
  assertEqual(substitutionRole(mkBp(3, 6, 3, cells), 1, 4, 1), 'wall');
});

test('camp substitutionRole: 其余 → fallback', () => {
  // 上方非空、水平只 1 个邻居 ⇒ fallback
  const cells = new Map([
    ['1,4,1', { Name: 'structurize:blocksubstitution' }],
    ['1,5,1', { Name: 'minecraft:stone' }],
    ['0,4,1', { Name: 'minecraft:stone' }],
  ]);
  assertEqual(substitutionRole(mkBp(3, 6, 3, cells), 1, 4, 1), 'fallback');
});

test('camp classify: solid 占位 → sandstone，fluid → water', () => {
  assertEqual(classify(one('structurize:blocksolidsubstitution'), 0, 0, 0).block,
    CAMP_SUBSTITUTION.solid);
  assertEqual(CAMP_SUBSTITUTION.solid, 'sandstone', '沙漠地基用新增砂岩');
  assertEqual(classify(one('structurize:blockfluidsubstitution'), 0, 0, 0).block, 'water');
});

test('camp classify: 未知 structurize 占位块必须 throw', () => {
  assertThrows(() => classify(one('structurize:__unknown_substitution__'), 0, 0, 0));
});

// ==================== 栏杆 orient（实测标定）====================

test('camp railOrient: 东西连接 → orient 0（沿 X），南北 → orient 1（沿 Z）', () => {
  // 实测：fence/bars 的 orient 0/2 的 x 跨度=1，orient 1/3 的 z 跨度=1
  assertEqual(railOrient({ east: 'true', west: 'true' }), 0);
  assertEqual(railOrient({ north: 'true', south: 'true' }), 1);
});

test('camp railOrient: 单侧连接按该侧的轴取向', () => {
  assertEqual(railOrient({ north: 'true' }), 1, '单北 → 沿 Z');
  assertEqual(railOrient({ south: 'true' }), 1, '单南 → 沿 Z');
  assertEqual(railOrient({ east: 'true' }), 0, '单东 → 沿 X');
  assertEqual(railOrient({ west: 'true' }), 0, '单西 → 沿 X');
});

test('camp railOrient: 墙的 low/tall 与栅栏的 true 同等对待', () => {
  assertEqual(railOrient({ north: 'low', south: 'tall' }), 1);
  assertEqual(railOrient({ east: 'low', west: 'low' }), 0);
  assertEqual(railOrient({ north: 'none', south: 'none', east: 'none', west: 'none' }), 0);
});

test('camp railOrient: 多轴连接取连接数多的轴，相同取 X', () => {
  // T 形：east+north+west ⇒ X 轴 2 个 > Z 轴 1 个 ⇒ orient 0
  assertEqual(railOrient({ east: 'true', north: 'true', west: 'true' }), 0);
  // 十字：2 vs 2 ⇒ 取 X
  assertEqual(railOrient({ east: 'true', west: 'true', north: 'true', south: 'true' }), 0);
  // Z 轴更多
  assertEqual(railOrient({ north: 'true', south: 'true', east: 'true' }), 1);
});

test('camp railOrient: 无 props 回落 orient 0（不 throw）', () => {
  assertEqual(railOrient(undefined), 0);
  assertEqual(railOrient({}), 0);
});

test('camp classify: 栅栏与铁栏杆带邻居派生的 orient', () => {
  const f = classify(one('minecraft:oak_fence', { north: 'true', south: 'true' }), 0, 0, 0);
  assertEqual(f.block, 'oak_fence');
  assertEqual(f.meta, 1, '南北栅栏必须 orient 1（否则横杆断开）');
  const b = classify(one('minecraft:iron_bars', { east: 'true', west: 'true' }), 0, 0, 0);
  assertEqual(b.meta, 0);
});

// ==================== 门 / 床 / domum ====================

test('camp classify: 门 → 本仓单方块整门（不按 half 分上下）', () => {
  for (const half of ['lower', 'upper']) {
    const r = classify(one('minecraft:oak_door', { half, facing: 'east' }), 0, 0, 0);
    assertEqual(r.block, 'oak_door', '本仓无方块状态机 ⇒ 单方块整门（§4.6）');
  }
  assertEqual(classify(one('minecraft:spruce_door', { half: 'lower', facing: 'west' }), 0, 0, 0).block,
    'spruce_door');
});

test('camp classify: 床 part=head/tail → bed_head/bed_tail 且带 facing orient', () => {
  const h = classify(one('minecraft:white_bed', { part: 'head', facing: 'south' }), 0, 0, 0);
  assertEqual(h.block, 'bed_head');
  assertEqual(h.meta, FACING_TO_ORIENT.south);
  const t = classify(one('minecraft:gray_bed', { part: 'tail', facing: 'north' }), 0, 0, 0);
  assertEqual(t.block, 'bed_tail');
  assertEqual(t.meta, FACING_TO_ORIENT.north);
});

test('camp classify: 床 facing 缺失必须 throw', () => {
  assertThrows(() => classify(one('minecraft:white_bed', { part: 'head' }), 0, 0, 0));
});

test('camp classify: domum panel → 石砖半砖（cavern 是石构风格）', () => {
  const r = classify(one('domum_ornamentum:panel', { half: 'top', facing: 'north' }), 0, 0, 0);
  assertEqual(r.block, 'stone_brick_slab_updown', 'panel 48 格全在 cavern 三大件 ⇒ 石砖不是橡木');
});

test('camp classify: domum vanilla_stairs_compat 走台阶分支（按灯塔主材）', () => {
  const b = classify(one('domum_ornamentum:vanilla_stairs_compat',
    { half: 'bottom', facing: 'north', shape: 'straight' }), 0, 0, 0);
  assertEqual(b.block, 'stone_brick_stairs', '灯塔主材是石砖 ⇒ 还原成石砖台阶');
  const t = classify(one('domum_ornamentum:vanilla_stairs_compat',
    { half: 'top', facing: 'south', shape: 'straight' }), 0, 0, 0);
  assertEqual(t.block, 'stone_brick_stairs_updown');
});

test('camp classify: domum 装饰桶 → barrel，交叉植被 → flower', () => {
  assertEqual(classify(one('domum_ornamentum:blockbarreldeco_onside', { facing: 'east' }), 0, 0, 0).block, 'barrel');
  assertEqual(classify(one('domum_ornamentum:double_crossed', { facing: 'east' }), 0, 0, 0).block, 'flower');
});

test('camp classify: 未知 domum 方块必须 throw', () => {
  assertThrows(() => classify(one('domum_ornamentum:__unknown__'), 0, 0, 0));
});

// ==================== 直查表与语义近邻 ====================

test('camp classify: 语义近邻映射（survey RENAME 已有口径）', () => {
  const want = {
    'minecraft:diorite': 'stone_diorite',
    'minecraft:dark_oak_planks': 'dark_planks',
    'minecraft:oak_log': 'wood',
    'minecraft:dark_oak_log': 'dark_oak',
    'minecraft:hay_block': 'hay_bale',
  };
  for (const [src, dst] of Object.entries(want)) {
    assertEqual(classify(one(src, { axis: 'y' }), 0, 0, 0).block, dst, `${src} → ${dst}`);
  }
});

test('camp classify: 同名直用项', () => {
  for (const n of ['cobblestone', 'stone', 'stone_bricks', 'oak_planks', 'torch',
    'ladder', 'coarse_dirt', 'barrel', 'chest', 'pumpkin', 'gravel']) {
    if (!Object.prototype.hasOwnProperty.call(CAMP_BLOCK_MAP, n)) continue;
    assertEqual(classify(one(`minecraft:${n}`), 0, 0, 0).block, CAMP_BLOCK_MAP[n]);
  }
});

// ==================== 真实蓝图跑出来的两条回归 ====================
//
// 下面两条都是**单测的合成图拓不到、只有真实蓝图能抓**的缺陷（实施时踩到）：

test('camp classify: 城墙必须有映射（真实蓝图 171 格，漏了全变空气）', () => {
  // 实测：本仓 wall 几何四向对称 ⇒ orient 恒 0，但**映射本身不能漏**。
  for (const n of ['stone_brick_wall', 'cobblestone_wall']) {
    const r = classify(one(`minecraft:${n}`, { north: 'low', south: 'low' }), 0, 0, 0);
    assertNotNull(r, `${n} 不得丢弃`);
    assertEqual(r.block, n);
    assertEqual(r.meta, 0, 'wall 四向对称，orient 恒 0');
  }
});

test('camp classify: domum panel 用 half 而不是半砖的 type（type 是花纹样式）', () => {
  // 实测 props：{half:'top', type:'vertically_striped', facing, open}
  // 照半砖的 type 分流会恒 throw（type 不是 bottom/top/double）。
  const t = classify(one('domum_ornamentum:panel',
    { half: 'top', type: 'vertically_striped', facing: 'north', open: 'false' }), 0, 0, 0);
  assertEqual(t.block, 'stone_brick_slab_updown');
  const b = classify(one('domum_ornamentum:panel',
    { half: 'bottom', type: 'vertically_striped' }), 0, 0, 0);
  assertEqual(b.block, 'stone_brick_slab');
  assertThrows(() => classify(one('domum_ornamentum:panel', { type: 'vertically_striped' }), 0, 0, 0),
    'half 未知', 'half 缺失必须 throw');
});