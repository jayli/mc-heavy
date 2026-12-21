// src/tests/test-footstep-surface.js — 跑动脚步声「按地表选哪一路」的契约（Tier 1，v3.38；v3.103 加硬质档）
//
// 用户 2026-11-24：「开启雨天光影的时候，当玩家进入被雨淋的湿地的时候，跑动时的脚步声用
// running_wet.wav……当回到非被淋雨的区域时，才用回 running_land.mp3；当未开启雨天光影的
// 时候，玩家跑动时的音效始终都是 running_land.mp3」。
//
// 用户 2026-12-21：「新增一种在木头和石头这类方块上跑步的音效，因为这类材质较硬，所以
// 音效不应当和在草地沙块等软材质上的音效一样」—— 素材 `running-on-hard-block.mp3`。
//
// 本文件钉三层：
//   ① `player/footstep-surface.js` 的**纯函数契约**（四档优先级、音量表、互斥 id、硬质判据）；
//   ② `render/rain-shelter.js` 的 `rainWetGround`（判据本体：头顶无屋顶 ∧ 材质会湿）——
//      它是脚步声与湿地面着色器**共用的同一份权威**，故放在同一份 spec 里一起钉住，
//      避免「函数改了判据而只有渲染那条路径红」；
//   ③ `footstepHardGround` 的两点取样（亚体素碰撞后站在半砖/薄雪层上仍取到支撑块本身）。
//
// ⚠️ 判据一律跑**真实 registry**（`blocks-data.js` 的声明），不写名字白名单：
//   与 `test-rain-shelter.js` 同一口径（红线 1）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertDeepEqual } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { WET_CLASS, WET_CLASS_DATA } from '../voxel/wet-material-data.js';
import { WORLD_MIN_Y } from '../voxel/constants.js';
import {
  FOOTSTEP_SURFACE, FOOTSTEP_LOOPS, FOOTSTEP_LOOP_IDS, HARD_FOOTSTEP_CLASSES,
  HARD_FOOTSTEP_EXCEPTIONS,
  footstepSurfaceOf, otherFootstepIds, isHardFootstepBlock, footstepHardGround,
} from '../player/footstep-surface.js';
import { rainWetGround, blocksRain } from '../render/rain-shelter.js';
import { SOUND_IDS } from '../render/audio-config.js';

const REG = createRegistry();
for (const def of BLOCKS) REG.register(def.name, def);
REG.freeze();
const id = (n) => REG.idOf(n);

/** 假 world：按 Map<'x,y,z', blockId> 回答，其余 air（与 test-rain-shelter.js 同口径） */
function fakeWorld(cells) {
  return {
    getBlockId(x, y, z) {
      if (y < WORLD_MIN_Y) return id('bedrock');
      return cells.get(`${x},${y},${z}`) ?? 0;
    },
  };
}
function put(cells, x, y, z, name) { cells.set(`${x},${y},${z}`, id(name)); }

// ---------- ① 四档优先级 ----------

test('footstep-surface: 四档优先级 —— 入水 > 雨天湿地 > 硬质 > 软质陆地', () => {
  assertEqual(footstepSurfaceOf({ inWater: true, onRainWetGround: true, onHardGround: true }),
    FOOTSTEP_SURFACE.WATER, '在水里且脚下会湿且硬质：水优先（人已经在水里）');
  assertEqual(footstepSurfaceOf({ inWater: false, onRainWetGround: true, onHardGround: true }),
    FOOTSTEP_SURFACE.WET, '不在水里但雨天湿地：湿档优先于硬质（用户 2026-11-24 裁定）');
  assertEqual(footstepSurfaceOf({ inWater: false, onRainWetGround: false, onHardGround: true }),
    FOOTSTEP_SURFACE.HARD, '不在水里、非湿地、硬质地表：硬质档');
  assertEqual(footstepSurfaceOf({ inWater: true, onRainWetGround: false, onHardGround: false }),
    FOOTSTEP_SURFACE.WATER, '在水里：恒水档');
  assertEqual(footstepSurfaceOf({ inWater: false, onRainWetGround: true, onHardGround: false }),
    FOOTSTEP_SURFACE.WET, '不在水里且踩在被雨淋的湿地：湿档');
  assertEqual(footstepSurfaceOf({ inWater: false, onRainWetGround: false, onHardGround: false }),
    FOOTSTEP_SURFACE.LAND, '其余：软质陆地档');
});

test('footstep-surface: 缺省实参 / 非布尔真值一律回落陆地档（安全失败）', () => {
  assertEqual(footstepSurfaceOf(), FOOTSTEP_SURFACE.LAND, '不传参数 ⇒ 陆地');
  assertEqual(footstepSurfaceOf({}), FOOTSTEP_SURFACE.LAND, '空对象 ⇒ 陆地');
  // ⚠️ 必须要求**严格 true**：装配层谓词返回 undefined/1 时不得静默切水声
  assertEqual(footstepSurfaceOf({ onRainWetGround: 1 }), FOOTSTEP_SURFACE.LAND,
    '非布尔真值不得当成「在湿地上」');
  assertEqual(footstepSurfaceOf({ inWater: 'yes' }), FOOTSTEP_SURFACE.LAND,
    '非布尔真值不得当成「在水里」');
  assertEqual(footstepSurfaceOf({ onHardGround: 1 }), FOOTSTEP_SURFACE.LAND,
    '非布尔真值不得当成「硬质地表」');
});

// ---------- ② 音量/id 表 ----------

test('footstep-surface: 全部 id 都在预载清单里（漏了 = 静默无声）', () => {
  for (const key of Object.keys(FOOTSTEP_LOOPS)) {
    const loop = FOOTSTEP_LOOPS[key];
    assertTrue(SOUND_IDS.includes(loop.id), `${key} 的 id ${loop.id} 必须在 SOUND_IDS 里`);
    assertTrue(loop.volume > 0 && loop.volume <= 1, `${key} 的音量必须在 (0,1]`);
  }
});

test('footstep-surface: 湿地与陆地同档 0.2，入水 0.25，硬质 0.36（响度对齐）', () => {
  assertEqual(FOOTSTEP_LOOPS.land.id, 'running_land');
  assertEqual(FOOTSTEP_LOOPS.wet.id, 'running_wet');
  assertEqual(FOOTSTEP_LOOPS.water.id, 'running_wet');
  assertEqual(FOOTSTEP_LOOPS.hard.id, 'running-on-hard-block');
  // ⚠️ 湿地取 0.2 的理由：running_wet.wav 的 RMS 已对齐 running_land
  // ⇒ 同档时过屋檐只换音色、不跳音量（0.25 会多约 2dB 的台阶）。
  assertEqual(FOOTSTEP_LOOPS.wet.volume, 0.2, '湿地音量与陆地同档');
  assertEqual(FOOTSTEP_LOOPS.land.volume, 0.2);
  assertEqual(FOOTSTEP_LOOPS.water.volume, 0.25, '入水仍 0.25（v3.37 口径不变）');
  // ⚠️ 硬质 0.36 推导：running-on-hard-block 素材实测单声道 RMS 0.00999，
  // running_land 降混单声道 0.01780 ⇒ 0.2 × 0.01780 / 0.00999 ≈ 0.356 → 0.36。
  assertEqual(FOOTSTEP_LOOPS.hard.volume, 0.36, '硬质按素材响度对齐取 0.36');
});

test('footstep-surface: 互斥 id 列表 —— 三路素材互斥，湿/水共用 running_wet', () => {
  assertDeepEqual(otherFootstepIds(FOOTSTEP_SURFACE.WET).sort(), ['running-on-hard-block', 'running_land']);
  assertDeepEqual(otherFootstepIds(FOOTSTEP_SURFACE.WATER).sort(), ['running-on-hard-block', 'running_land']);
  assertDeepEqual(otherFootstepIds(FOOTSTEP_SURFACE.HARD).sort(), ['running_land', 'running_wet']);
  assertDeepEqual(otherFootstepIds(FOOTSTEP_SURFACE.LAND).sort(), ['running-on-hard-block', 'running_wet']);
  assertDeepEqual(otherFootstepIds('bogus'), [], '非法档位返回空数组（调用方不得只凭它停播）');
  // 去重后的循环 id 清单 = 三个不同素材（停下时要全部停）
  assertDeepEqual([...FOOTSTEP_LOOP_IDS].sort(),
    ['running-on-hard-block', 'running_land', 'running_wet']);
});

// ---------- ③ 硬质判据：读 wetClassTable，不是名字白名单 ----------

test('footstep-hard: 材质分类表驱动 —— STONE/POLISHED/WOOD/METAL/ICE 硬，SOIL/FABRIC/PLANT/NONE 软', () => {
  const CLASSES = [WET_CLASS.NONE, WET_CLASS.POLISHED, WET_CLASS.STONE, WET_CLASS.WOOD,
    WET_CLASS.METAL, WET_CLASS.ICE, WET_CLASS.FABRIC, WET_CLASS.PLANT, WET_CLASS.SOIL];
  const byClass = new Map(CLASSES.map((c) => [c, []]));
  for (const b of BLOCKS) {
    const bid = id(b.name);
    byClass.get(REG.wetClassTable[bid])?.push(b.name);
  }
  // 代表方块逐个钉住（真实 blocks-data 声明，不造名字）
  for (const n of ['stone', 'cobblestone', 'stone_bricks', 'mossy_stone_bricks', 'light_gray_cloth',
    'clay', 'smooth_stone', 'planks', 'oak_planks', 'wood', 'birch_log', 'iron', 'iron_bars', 'ice',
    'marble', 'terracotta']) {
    assertTrue(isHardFootstepBlock(id(n), REG), `${n} 必须是硬质地表`);
  }
  for (const n of ['grass', 'dirt', 'sand', 'snow', 'grass_block', 'short_grass', 'leaves',
    'pink_wool', 'hay_bale', 'cloud', 'glass_block', 'glowstone', 'lava']) {
    if (id(n) === undefined) continue;   // 名字不在库里（如 grass_block）跳过
    assertFalse(isHardFootstepBlock(id(n), REG), `${n} 不得算硬质地表`);
  }
  // 判据 = 分类表成员（+ 脚步声专用特例），不是名字白名单：全集逐个对齐
  for (const b of BLOCKS) {
    const bid = id(b.name);
    const expect = HARD_FOOTSTEP_CLASSES.includes(REG.wetClassTable[bid])
      || HARD_FOOTSTEP_EXCEPTIONS.includes(b.name);
    assertEqual(isHardFootstepBlock(bid, REG), expect, `${b.name} 的硬质判定与材质分类表不一致`);
  }
  // ⚠️ 脚步声特例不得改雨天湿表面分类（用户 2026-12-21：只改声音）
  assertEqual(REG.wetClassTable[id('mossy_stone_bricks')], WET_CLASS.SOIL, 'mossy_stone_bricks 湿表面仍 SOIL');
  assertEqual(REG.wetClassTable[id('light_gray_cloth')], WET_CLASS.FABRIC, 'light_gray_cloth 湿表面仍 FABRIC');
  assertEqual(REG.wetClassTable[id('clay')], WET_CLASS.SOIL, 'clay 湿表面仍 SOIL');
  // 空气 / 非法 id / 未知方块安全失败
  assertFalse(isHardFootstepBlock(0, REG), '空气不是硬质');
  assertFalse(isHardFootstepBlock(-1, REG), '负 id 不是硬质');
  assertFalse(isHardFootstepBlock(id('__no_such_block__'), REG), '未知名字返回 undefined ⇒ false');
});

test('footstep-hard: 站在整格顶面（y=21.0）取下面那一格，抬脚也仍命中', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'stone');
  assertTrue(footstepHardGround(fakeWorld(cells), REG, 4.5, 21, 4.5), '顶面站立必须命中支撑块');
  assertTrue(footstepHardGround(fakeWorld(cells), REG, 4.5, 21.42, 4.5), '抬脚 0.42 格仍算站在该块上');
  const soft = new Map();
  put(soft, 4, 20, 4, 'grass');
  assertFalse(footstepHardGround(fakeWorld(soft), REG, 4.5, 21, 4.5), '草方块是软质');
  assertFalse(footstepHardGround(fakeWorld(new Map()), REG, 4.5, 21, 4.5), '空中不硬');
});

test('footstep-hard: 站在半砖/薄雪层上（脚底 = blockY+0.5 / +0.125）取支撑块本身', () => {
  // 石砖台阶 → 硬（材质类 STONE）
  for (const base of ['glowstone', 'cloud', 'glass_block']) {
    const cells = new Map();
    put(cells, 4, 19, 4, base);
    put(cells, 4, 20, 4, 'stone_brick_step');
    assertTrue(footstepHardGround(fakeWorld(cells), REG, 4.5, 20.5, 4.5),
      `${base} 上的石砖台阶：脚底 20.5 时支撑块是台阶自己，必须算硬`);
  }
  // 沙半砖 → 软（SOIL），即使基底是石头也不得误判成硬
  {
    const cells = new Map();
    put(cells, 4, 19, 4, 'glowstone');
    put(cells, 4, 20, 4, 'sand_slab');
    assertFalse(footstepHardGround(fakeWorld(cells), REG, 4.5, 20.5, 4.5),
      '基底 glowstone(NONE) + 沙半砖(SOIL) ⇒ 两点都非硬 ⇒ false');
  }
  // 薄雪层 → 软（SOIL）
  {
    const cells = new Map();
    put(cells, 4, 19, 4, 'glowstone');
    put(cells, 4, 20, 4, 'native_snow_layer');
    assertFalse(footstepHardGround(fakeWorld(cells), REG, 4.5, 20.125, 4.5), '薄雪层不算硬质地表');
  }
  // 异常参数安全失败
  assertFalse(footstepHardGround(null, REG, 0, 0, 0), 'world=null ⇒ false');
  assertFalse(footstepHardGround({ getBlockId: () => id('stone') }, null, 0, 0, 0), 'registry=null ⇒ false');
});

// ---------- ④ 判据本体：rainWetGround ----------

test('rain-wet-ground: 露天草地是湿地', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'grass');
  assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), '露天草地必须算湿地');
});

test('rain-wet-ground: 头顶盖石砖屋顶 ⇒ 不是湿地（进屋即回陆地音）', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'grass');
  put(cells, 4, 24, 4, 'stone_bricks');
  assertTrue(blocksRain(id('stone_bricks'), REG), '前置：石砖确实挡雨');
  assertFalse(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), '屋顶下必须算干地');
});

test('rain-wet-ground: 头顶盖玻璃屋顶也算干地（与雨效「玻璃算屋顶」一致）', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'grass');
  put(cells, 4, 24, 4, 'glass_block');
  assertFalse(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), '玻璃屋顶下算干地');
});

test('rain-wet-ground: 头顶是树叶 ⇒ 仍是湿地（树叶不挡雨，与雨效一致）', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'grass');
  // 用真实的镂空遮挡体（树叶族）里任意一个，避免写死某个名字的假设
  const leaf = BLOCKS.find((b) => REG.hollowOccluderTable[id(b.name)] === 1);
  assertTrue(!!leaf, '前置：至少有一个镂空遮挡体（树叶族）');
  put(cells, 4, 24, 4, leaf.name);
  assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5),
    `${leaf.name} 不挡雨 ⇒ 树下仍是湿地`);
});

test('rain-wet-ground: 云上 / 不可湿材质上不是湿地', () => {
  const cloudCells = new Map();
  put(cloudCells, 4, 20, 4, 'cloud');
  assertEqual(REG.wetClassTable[id('cloud')], WET_CLASS.NONE, '前置：云是 NONE 类');
  assertFalse(rainWetGround(fakeWorld(cloudCells), REG, 4.5, 21, 4.5), '站在云上不会踩出水声');

  for (const n of ['glowstone', 'lava', 'turret_alias_block', 'playground_block']) {
    const cells = new Map();
    put(cells, 4, 20, 4, n);
    assertEqual(REG.wetClassTable[id(n)], WET_CLASS.NONE, `前置：${n} 是 NONE 类`);
    assertFalse(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), `${n} 上不该响踩水声`);
  }
});

test('rain-wet-ground: 判据 = 「材质会湿」∧「头顶无挡雨面」，不是名字白名单', () => {
  // 逐个方块过一遍：站在该方块顶上、头顶露天 ⇒ 结果必须等于 wetClassTable ≠ NONE
  for (const b of BLOCKS) {
    const bid = id(b.name);
    const cells = new Map();
    put(cells, 4, 20, 4, b.name);
    const expect = REG.wetClassTable[bid] !== WET_CLASS.NONE;
    assertEqual(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), expect,
      `${b.name} 的湿地判定与材质分类表不一致`);
  }
});

test('rain-wet-ground: 空气 / 悬空 / 世界底以下不是湿地', () => {
  assertFalse(rainWetGround(fakeWorld(new Map()), REG, 4.5, 21, 4.5), '空中没有支撑块');
  const cells = new Map();
  put(cells, 4, WORLD_MIN_Y - 2, 4, 'stone');
  assertFalse(rainWetGround(fakeWorld(cells), REG, 4.5, WORLD_MIN_Y + 5, 4.5), '下方 7 格内无支撑块 ⇒ 非湿地');
});

test('rain-wet-ground: 脚底恰在方块顶面（y=21.0）时取的是下面那一格', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'stone');
  // y 正好等于支撑块顶面（= 21）—— 站立时的常态。不得因为 floor(21)=21 而取到空气格。
  assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), '顶面站立必须命中支撑块');
  // 同一格内抬脚一点点也仍命中
  assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 21.42, 4.5), '抬脚 0.42 格仍算站在该块上');
});

test('rain-wet-ground: 会湿的材质覆盖了湿地面着色器的全部非 NONE 类（口径同源）', () => {
  // 两条判据必须读同一张表：湿地面着色器用 wetClassTable，脚步声也用 wetClassTable。
  // 这里钉住「非 NONE 的方块数 = 分类表里声明的方块数」，防止将来新增一个类时只改一边。
  const declared = Object.values(WET_CLASS_DATA).filter((c) => c !== WET_CLASS.NONE).length;
  const inRegistry = BLOCKS.filter((b) => REG.wetClassTable[id(b.name)] !== WET_CLASS.NONE).length;
  assertEqual(inRegistry, declared, 'registry 的 wetClassTable 必须与 wet-material-data 一一对应');
  assertTrue(declared > 100, `非 NONE 类应覆盖绝大多数建材，实际 ${declared}`);
});
// ---------- ⑤ 亚体素碰撞后的支撑格取法（2026-11-30）----------
//
// ☠️ **为什么必须有这组**（本轮实测，30 组材质组合中 6 组翻转）：
//   亚体素碰撞后玩家站在半砖/薄雪层上时 `pos.y = blockY + 0.5 / + 0.125`，
//   旧判据 `floor(y) - 1` 会指向支撑块的**下一格**而不是支撑块本身。
//   基底是 glowstone / cloud / glass_block（wetClass = NONE）时，
//   旧口径 true（读到半砖）→ 新口径 false（读到基底）⇒ 雨天脚步声选错路。
//   修法 = 脚底格 ∪ 下一格**两点取样**（与梯子 climbing 的两点取样同手法）。
//
// ⚠️ 判据必须用**真实盒顶面**当脚底 y（0.5 / 0.125），不能写整格 y=21 ——
//   后者在缺陷版下也全绿（零判别力）。

test('rain-wet-ground: 站在半砖上（脚底 = blockY+0.5）仍算湿地，即使基底不湿', () => {
  for (const base of ['glowstone', 'cloud', 'glass_block']) {
    const cells = new Map();
    put(cells, 4, 19, 4, base);
    put(cells, 4, 20, 4, 'sand_slab');
    assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 20.5, 4.5),
      `${base} 上的半砖：脚底 20.5 时支撑块是半砖自己，必须算湿`);
  }
});

test('rain-wet-ground: 站在薄雪层上（脚底 = blockY+0.125）仍算湿地', () => {
  for (const base of ['glowstone', 'glass_block']) {
    const cells = new Map();
    put(cells, 4, 19, 4, base);
    put(cells, 4, 20, 4, 'native_snow_layer');
    assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 20.125, 4.5),
      `${base} 上的薄雪层：脚底 20.125 时必须算湿`);
  }
});

test('rain-wet-ground: 整格顶面口径逐位零回归（脚底恰在 blockY+1）', () => {
  const cells = new Map();
  put(cells, 4, 20, 4, 'grass');
  assertTrue(rainWetGround(fakeWorld(cells), REG, 4.5, 21, 4.5), '露天草地（整格口径）不变');
  const dry = new Map();
  put(dry, 4, 20, 4, 'glowstone');
  assertFalse(rainWetGround(fakeWorld(dry), REG, 4.5, 21, 4.5), 'glowstone 不湿（整格口径）不变');
});

test('rain-wet-ground: 半砖上有屋顶时仍算干地（两点取样不得吃掉室内判据）', () => {
  const cells = new Map();
  put(cells, 4, 19, 4, 'glowstone');
  put(cells, 4, 20, 4, 'sand_slab');
  put(cells, 4, 24, 4, 'stone_bricks');
  assertFalse(rainWetGround(fakeWorld(cells), REG, 4.5, 20.5, 4.5), '屋顶下必须算干');
});
