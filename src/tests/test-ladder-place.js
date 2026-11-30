// src/tests/test-ladder-place.js — 梯子只能贴**实心**方块的侧面（2026-11-30，用户实玩报告）
//
// 用户原话：「放置 native_ladder 梯子的时候，会让梯子附着在方块表面，这里的方块要求是实心方块，
// 非实心方块（比如干草、藤蔓等）的表面是不应该附着梯子的，梯子方块本身也是非实心方块，所以，
// 十字准心方向放置梯子方块的时候，要计算射线击中的第一个（可放置距离范围内）实心方块的面，
// 如果这个面已经有了梯子，则就不要放置梯子了。」
//
// **实测根因（真实游戏页 seed 12345，玩家 (283.5,60,117.5) 朝 +X，墙在 x+5）**：
//   主射线的命中判据是「非空气且非水即命中」（`raycast.js` 缺省 `occludes`）⇒ 墙前长藤蔓时
//   命中的是**藤蔓格**，`_placeNearest` 取 `target.prevPos` 把梯子放到藤蔓**再前一格**：
//     · 墙 stone(x+5) + vine(x+4) → 梯子落在 x+3（离墙 2 格，悬空）；
//     · 墙 stone(x+5) + ladder(x+4) → 又放一架在 x+3（用户说的「已有梯子还放」）；
//     · 只有 vine 没有墙 → 梯子落在 x+3，四周全空。
//   三种情形 `supportSatisfied` 都是 false，但**放置路径从来不问它** ⇒ 放下去悬着不掉。
//
// 判据分三层（缺一层都有静默盲区）：
//   ① 纯函数 `findAttachmentCell`：沿视线第一个**实心**方块的侧面（非实心不终止扫描）；
//   ② `supportSatisfied` 的 wall 档改 `isSolid`（玻璃算墙，火把的 opaque 档不动）；
//   ③ **玩家真实路径** `placeBlock()`：target 由真实 DDA 算出（不手塞），走背包选中槽。
//
// ☠️ **两侧判据的漂移只能靠「成对用例」抓**：同一批 13 种材质分别问
//   `findAttachmentCell`（能不能贴）与 `supportSatisfied`（放下去有没有支撑），逐项同真值。
//   在 `findAttachmentCell` 里再调一次 `supportSatisfied` 复核是**冗余**的（墙就是那个
//   实心命中格）—— 实测注掉那行全部用例全绿，已删；本文件那条成对用例才是真守卫。
//
// ⚠️ 本文件需要 DOM（`Player._bindInput` 挂 window 监听）⇒ 只在浏览器里跑，
//   不进 `UNIT_NODE_SAFE`（与 `test-player-place.js` 同档）。
import { test } from './runner.js';
import { assertTrue, assertEqual } from './assert.js';
import { Player } from '../player/player.js';
import { WorldData } from '../voxel/world-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { raycastVoxel } from '../player/raycast.js';
import { findAttachmentCell } from '../player/attach-ray.js';
import { supportSatisfied } from '../voxel/block-support.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 记录调用的 fake editor（同时真写 world，两条判据都成立） */
function makeEditor(world) {
  return {
    calls: [],
    setBlock(c) {
      this.calls.push(c);
      world.setBlock(c.x, c.y, c.z, c.id, c.meta ?? 0);
      return { changes: [c] };
    },
    setBlocks(cs) { this.calls.push(...cs); return { changes: cs }; },
    setBlockEntity(r) { this.calls.push(r); },
    subscribe: () => () => {},
  };
}

/** Player fixture：单 column（x,z ∈ [0,16)）+ fake canvas；相机在眼睛处 */
function makeFixture(item = 'native_ladder') {
  const registry = makeRegistry();
  const world = new WorldData(registry);
  world.add(new ChunkColumn(0, 0));
  const editor = makeEditor(world);
  const player = new Player({
    world, registry, editor,
    canvas: { addEventListener: () => {}, removeEventListener: () => {}, requestPointerLock: () => {} },
    camera: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0 }, getWorldDirection: () => ({ x: 0, y: 0, z: -1 }) },
    scheduler: null,
  });
  const idx = player.inventory.slots.findIndex((s) => s.item === item);
  assertTrue(idx >= 0, `前提：${item} 在背包里`);
  player.inventory.selectSlot(idx);
  return { player, editor, world, registry };
}

/** 脚底 (3.5,1,8.5) ⇒ 眼 (3.5,2.62,8.5)，视线沿 +X 平视 y=2 行 */
const FEET = [3.5, 1, 8.5];
const EYE = [3.5, 2.62, 8.5];
const J = JSON.stringify;

/**
 * 摆真实相机姿态 → **真实 DDA** 算 target → 真实 `placeBlock()`（与右键同一路径）。
 * ⚠️ 不手塞 target：那会绕过本缺陷的落点（`_placeNearest` 的命中分支）。
 */
function aimAndPlace(player, editor, dir = [1, 0, 0], feet = FEET) {
  player.physics.pos = { x: feet[0], y: feet[1], z: feet[2] };
  player.physics.vel = { x: 0, y: 0, z: 0 };
  const eye = [feet[0], feet[1] + 1.62, feet[2]];
  const len = Math.hypot(...dir);
  const d = dir.map((v) => v / len);
  player.camera.position = { x: eye[0], y: eye[1], z: eye[2] };
  player.camera.getWorldDirection = (t) => { t.x = d[0]; t.y = d[1]; t.z = d[2]; return t; };
  const r = raycastVoxel(player.world, eye, d, 40);
  player.target = r.hit ? r : null;
  const before = editor.calls.length;
  player.placeBlock();
  return { placed: editor.calls.slice(before), target: player.target };
}

/** y=2 行上按 dx 摆方块 */
function put(world, reg, x, name, meta = 0) { world.setBlock(x, 2, 8, reg.idOf(name), meta); }

// ---------------------------------------------------------------------------
// ① 纯函数：沿视线找第一个实心方块的侧面
// ---------------------------------------------------------------------------

test('attach-ray: 干净实心墙 —— 落点是命中面外侧那一格', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  const r = findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'));
  assertTrue(r.hit);
  assertEqual(r.placeCell.join(','), '7,2,8');
  assertEqual(r.wall.join(','), '8,2,8');
  assertEqual(r.normal.join(','), '-1,0,0', '法线指向玩家（墙在反方向）');
});

test('attach-ray: 藤蔓/花草挡在墙前不终止扫描 —— 穿过去贴背后的实心墙', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  put(world, registry, 6, 'vine');
  put(world, registry, 7, 'short_grass');
  const r = findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'));
  assertTrue(r.hit);
  assertEqual(r.placeCell.join(','), '7,2,8');
  assertEqual(r.wall.join(','), '8,2,8', '被贴的是石头，不是藤蔓/草');
});

test('attach-ray: 沿途只有非实心方块（无实心墙）⇒ 不命中', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 6, 'vine');
  put(world, registry, 7, 'native_ladder');
  assertEqual(findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder')).hit, false);
});

test('attach-ray: 墙前那一格已有同种方块 ⇒ 不命中（用户：已有梯子就不再放）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  put(world, registry, 7, 'native_ladder');
  assertEqual(findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder')).hit, false);
});

test('attach-ray: 玻璃是实心 ⇒ 可贴（与 supportSatisfied 同口径，不是 opaque）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 'glass_block');
  const r = findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'));
  assertTrue(r.hit, '玻璃 solid=true ⇒ 是墙');
  assertEqual(r.wall.join(','), '8,2,8');
});

test('attach-ray: 台阶/薄雪层是实心 ⇒ 可贴（solid 口径，不看 opaque）', () => {
  const { world, registry } = makeFixture();
  for (const n of ['sand_step', 'native_snow_layer', 'half_block_updown']) {
    assertTrue(registry.solidTable[registry.idOf(n)] === 1, `前提：${n} 是实心`);
    assertEqual(registry.opaqueTable[registry.idOf(n)], 0, `前提：${n} 不 opaque（旧判据会拒它）`);
    put(world, registry, 8, n);
    const r = findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'));
    assertTrue(r.hit, `${n} 是实心 ⇒ 梯子贴得上去`);
    put(world, registry, 8, 'air');
  }
});

test('attach-ray: 竖直视线（纯 ±Y）命中面恒为顶/底 ⇒ 不命中', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 3, 'air');
  world.setBlock(3, 8, 8, registry.idOf('stone'), 0);
  assertEqual(findAttachmentCell(world, registry, EYE, [0, 1, 0], registry.idOf('native_ladder')).hit, false);
});

test('attach-ray: 射程截断（默认 PLACE_RAY_MAX_DIST = 15 格）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 14, 'stone');                 // 距眼 10.5 格
  assertTrue(findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder')).hit);
  assertEqual(findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'), { maxDist: 5 }).hit, false);
});

test('attach-ray: 相机在实心格内 ⇒ 无落点（不得把梯子放进墙里）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 3, 'stone');
  put(world, registry, 8, 'stone');
  assertEqual(findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder')).hit, false);
});

// ⚠️ 下面两条的几何是**真实 DDA 跑出来的**，不是推的：眼 (0.5,2.2,8.5) 朝 (1,1,0)，
//   逐格序 (0,2,8)→(1,2,8)→(1,3,8)→(2,3,8)→(2,4,8)→(3,4,8)…
//   ⇒ (1,3,8) 的入射面是 **−Y 底面**（从 (1,2,8) 向上进），(3,4,8) 的才是 −X 侧面。
//   初版写成「眼 2.5 / dir(1,0.2,0) / 块(5,3,8)」，实测那是 −X 侧面 ⇒ 用例零判别力。
const DIAG_EYE = [0.5, 2.2, 8.5];
const DIAG_DIR = [1, 1, 0];

test('attach-ray: 斜视线只认**第一个**实心面 —— 它是顶/底面就拒放，不退到更远的侧面', () => {
  const { world, registry } = makeFixture();
  world.setBlock(1, 3, 8, registry.idOf('stone'), 0);   // 先命中，入射面 = −Y 底面
  world.setBlock(3, 4, 8, registry.idOf('stone'), 0);   // 更远的 −X 侧面（不得退到它）
  const r = findAttachmentCell(world, registry, DIAG_EYE, DIAG_DIR, registry.idOf('native_ladder'));
  assertEqual(r.hit, false, '第一个实心面是底面 ⇒ 拒放（用户：第一个实心方块的面）');
});

test('attach-ray: 斜视线第一个实心面就是侧面 ⇒ 取它（与上一条只差一个变量）', () => {
  const { world, registry } = makeFixture();
  world.setBlock(3, 4, 8, registry.idOf('stone'), 0);   // 去掉近处那格底面
  const r = findAttachmentCell(world, registry, DIAG_EYE, DIAG_DIR, registry.idOf('native_ladder'));
  assertTrue(r.hit);
  assertEqual(r.normal.join(','), '-1,0,0');
  assertEqual(r.wall.join(','), '3,4,8');
  assertEqual(r.placeCell.join(','), '2,4,8');
});

// ---------------------------------------------------------------------------
// ② 支撑判据：wall 档改实心（玻璃算墙；火把 opaque 档不动）
// ---------------------------------------------------------------------------

test('支撑: 梯子的墙判据是**实心**（玻璃算，藤蔓/梯子自己不算）', () => {
  const { world, registry } = makeFixture();
  const lid = registry.idOf('native_ladder');
  for (const [name, want] of [['stone', true], ['glass_block', true], ['sand_step', true],
    ['vine', false], ['short_grass', false], ['native_ladder', false], ['native_torch', false], ['water', false]]) {
    put(world, registry, 8, name);
    assertEqual(supportSatisfied(world, registry, 7, 2, 8, lid, 0), want, `墙是 ${name}`);
  }
});

// ☠️ **这条才是「两侧判据不漂移」的真守卫**：同一批材质分别问「扫描能不能贴」与
//   「放下去有没有支撑」。只写其中一侧时，另一侧静默改回 opaque 也拓不到。
//   （实测：在 findAttachmentCell 里再调一次 supportSatisfied 是冗余的 —— 注掉它 67 例全绿，
//   因为墙就是那个实心命中格；真正能抓漂移的是本用例。）
test('一致性: 同一批材质上「扫描可贴」与「放下去有支撑」逐项同真值', () => {
  const { world, registry } = makeFixture();
  const lid = registry.idOf('native_ladder');
  const names = ['stone', 'glass_block', 'sand_step', 'native_snow_layer', 'half_block_updown',
    'cloud', 'leaves', 'vine', 'short_grass', 'native_ladder', 'native_torch', 'water', 'air'];
  for (const name of names) {
    put(world, registry, 8, name);
    const scan = findAttachmentCell(world, registry, EYE, [1, 0, 0], lid);
    // 扫描命中时用它自己算出的 meta 问支撑（不手写 0 —— 那会引入第二份朝向假设）
    const supported = scan.hit
      ? supportSatisfied(world, registry, scan.placeCell[0], scan.placeCell[1], scan.placeCell[2], lid, scan.meta)
      : false;
    assertEqual(scan.hit, supported, `${name}：扫描命中(${scan.hit}) 必须等于有支撑(${supported})`);
    assertEqual(scan.hit, registry.solidTable[registry.idOf(name)] === 1, `${name}：可贴 ⟺ 实心`);
    put(world, registry, 8, 'air');
  }
});

test('支撑: 火把贴墙档仍要 opaque（玻璃不算）—— 与梯子刻意不同', () => {
  const { world, registry } = makeFixture();
  const torch = registry.idOf('native_torch');
  put(world, registry, 8, 'glass_block');
  assertEqual(supportSatisfied(world, registry, 7, 2, 8, torch, 1), false, '火把贴玻璃仍失支撑');
  put(world, registry, 8, 'stone');
  assertEqual(supportSatisfied(world, registry, 7, 2, 8, torch, 1), true);
});

// ---------------------------------------------------------------------------
// ③ 玩家真实路径（本缺陷的落点）
// ---------------------------------------------------------------------------

test('玩家路径: 墙前有藤蔓 —— 梯子贴到**墙**上（不是藤蔓前面那一格）', () => {
  const { player, editor, world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  put(world, registry, 7, 'vine');
  const r = aimAndPlace(player, editor);
  assertEqual(r.target.blockPos.join(','), '7,2,8', '前提：主射线命中的是藤蔓（缺陷成因）');
  assertEqual(J(r.placed.map((c) => [c.x, c.y, c.z])), '[[7,2,8]]', '梯子落在墙前那一格（覆盖藤蔓）');
  assertEqual(r.placed[0].meta, 0, '墙在 +X ⇒ meta 0');
  assertEqual(world.getBlockId(8, 2, 8), registry.idOf('stone'), '墙未被改动');
  assertEqual(supportSatisfied(world, registry, 7, 2, 8, registry.idOf('native_ladder'), 0), true,
    '放下去必须真有支撑（否则悬空）');
  player.dispose();
});

test('玩家路径: 墙前有花草 —— 同样穿过去贴墙（与藤蔓同一判据，不是名字白名单）', () => {
  const { player, editor, world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  put(world, registry, 7, 'short_grass');
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed.map((c) => [c.x, c.y, c.z])), '[[7,2,8]]');
  assertEqual(world.getBlockId(7, 2, 8), registry.idOf('native_ladder'), '草被梯子取代');
  player.dispose();
});

test('玩家路径: 墙前已有梯子 —— 零写入（用户明确要求）', () => {
  const { player, editor, world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  put(world, registry, 7, 'native_ladder', 0);
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed), '[]', '已有梯子 ⇒ 本次右键什么都不做');
  assertEqual(world.getBlockId(6, 2, 8), 0, '不得在更前一格再叠一架');
  player.dispose();
});

test('玩家路径: 只有藤蔓没有墙 —— 零写入（旧实现在空中放一架）', () => {
  const { player, editor, world, registry } = makeFixture();
  put(world, registry, 7, 'vine');
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed), '[]', '没有实心墙 ⇒ 不放');
  assertEqual(world.getBlockId(6, 2, 8), 0);
  player.dispose();
});

test('玩家路径: 干净墙面 —— 与改前逐位相同（正向对照，门控不是恒拒）', () => {
  const { player, editor, world, registry } = makeFixture();
  put(world, registry, 8, 'stone');
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed.map((c) => [c.x, c.y, c.z, c.meta])), '[[7,2,8,0]]');
  assertEqual(world.getBlockId(7, 2, 8), registry.idOf('native_ladder'));
  player.dispose();
});

test('玩家路径: 玻璃墙 —— 现在放得下（旧 opaque 判据会让它放下去就掉）', () => {
  const { player, editor, world, registry } = makeFixture();
  put(world, registry, 8, 'glass_block');
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed.map((c) => [c.x, c.y, c.z])), '[[7,2,8]]');
  assertEqual(supportSatisfied(world, registry, 7, 2, 8, registry.idOf('native_ladder'), 0), true);
  player.dispose();
});

test('玩家路径: 俯视地面顶面 —— 梯子拒放（顶/底面无处可贴，与改前一致）', () => {
  const { player, editor, world, registry } = makeFixture();
  world.setBlock(8, 0, 8, registry.idOf('stone'), 0);
  const r = aimAndPlace(player, editor, [0, -1, 0], [8.5, 1, 8.5]);
  assertTrue(r.target !== null, '前提：主射线命中地面');
  assertEqual(J(r.placed), '[]', '顶面不能贴梯子');
  player.dispose();
});

test('玩家路径: 打空（视线无实心方块）—— 梯子零写入，不走普通贴面兜底', () => {
  const { player, editor, world, registry } = makeFixture();
  // 头顶一排天花板：普通方块会走 scanPlaceCells 贴其底面，梯子必须拒绝（底面不可贴）
  for (let x = 1; x <= 13; x++) world.setBlock(x, 3, 8, registry.idOf('stone'), 0);
  const r = aimAndPlace(player, editor);
  assertEqual(r.target, null, '前提：打空');
  assertEqual(J(r.placed), '[]', '梯子不得贴天花板底面');
  player.dispose();
});

test('玩家路径: 身体守卫仍生效 —— 墙面紧贴玩家时零写入', () => {
  const { player, editor, world, registry } = makeFixture();
  // 墙在 (4,2,8)，落点 (3,2,8) 正是玩家上半身所在格。梯子非实心 ⇒ AABB 守卫放行（既有口径），
  // 但**头格**不得成为落点：相机在 (3.5,2.62,8.5)，梯子放进自己脑袋里没有意义。
  put(world, registry, 4, 'stone');
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed), '[]', '头格出局（与 place-ray 同口径）');
  player.dispose();
});

test('attach-ray: 落点恰是头格 ⇒ 拒放（纯函数层也要拦，不能只靠 player 路径）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 4, 'stone');            // 眼 (3.5,2.62,8.5) 朝 +X ⇒ 落点 (3,2,8) = 头格
  const r = findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'));
  assertEqual(r.hit, false);
});

test('attach-ray: 相机就在实心格内 ⇒ 拒放（不得拿自己那格当墙）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 3, 'stone');            // 头格自己就是实心
  put(world, registry, 8, 'stone');
  const r = findAttachmentCell(world, registry, EYE, [1, 0, 0], registry.idOf('native_ladder'));
  assertEqual(r.hit, false);
});

test('玩家路径: 普通方块不受影响 —— 命中藤蔓仍放命中面前（既有语义零回归）', () => {
  const { player, editor, world, registry } = makeFixture('stone');
  put(world, registry, 8, 'stone');
  put(world, registry, 7, 'vine');
  const r = aimAndPlace(player, editor);
  assertEqual(J(r.placed.map((c) => [c.x, c.y, c.z])), '[[6,2,8]]', '石头仍走 target.prevPos（v2.54 命中优先）');
  player.dispose();
});

test('玩家路径: 火把不受影响 —— 墙前有藤蔓时仍走既有 A 路径（本轮只改梯子）', () => {
  const { player, editor, world, registry } = makeFixture('native_torch');
  put(world, registry, 8, 'stone');
  put(world, registry, 7, 'vine');
  const r = aimAndPlace(player, editor);
  // 既有语义：主射线命中藤蔓 ⇒ 放 prevPos（藤蔓前一格）。本轮**不动火把**，
  // 哪怕它同样没支撑 —— 用户只点名了梯子，改火把属 scope 扩张。
  assertEqual(J(r.placed.map((c) => [c.x, c.y, c.z])), '[[6,2,8]]', '火把逐位保持改前行为');
  player.dispose();
});