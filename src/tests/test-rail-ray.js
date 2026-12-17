// src/tests/test-rail-ray.js — 轨道/引线沿视线找命中面，按命中面落格（2026-12-04；2026-12-17 改跟面）
//
// 用户原话（2026-12-04）：「和梯子一样，十字准心对准轨道方块的空白位置，穿过了轨道方块……
// 一直达到十字准心对准的实心方块，在那个实心方块上面放置轨道方块，这个逻辑从梯子中移植到轨道里。」
// 用户原话（2026-12-17）：「导电线还是不能放置到方块的侧面」→ 按原版「跟面走」（落点 = 命中面外侧格）。
//
// **根因**：主射线判据「非空气且非水即命中」⇒ 铺长轨时视线掠过**已铺好的轨道**就当场命中，
// `_placeNearest` 取 `target.prevPos` 把新轨道放到那格轨道的**上方**（悬空 ⇒ 支撑规则掉落）。
//
// ⚠️ **与梯子 attach-ray 的关键差异**：梯子要**侧面**（`attachmentMeta` 拒顶/底面），
//   轨道/引线按命中面跟面走（顶面 / 侧面 / 底面均可，只要落点下方是实心）——
//   但**共用同一条 DDA**（红线 6）。
//
// 判据分两层（缺一层都有静默盲区）：
//   ① 纯函数 `findRailCell`：穿透一切非实心，止于第一个实心格的命中面，落点 = 命中格 + 法线，
//      落点下方必须是实心；
//   ② **玩家真实路径** `placeBlock()`：target 由真实 DDA 算出（不手塞），走背包选中槽。
//
// ☠️ 「穿透」必须用**沿途真有轨道**的布局验证：空世界里「落在实心顶面」是恒真的
//   （主射线本来也能命中那个实心格）—— 那样断言无判别力。
//
// ⚠️ 本文件需要 DOM（`Player._bindInput` 挂 window 监听）⇒ 只在浏览器里跑，
//   不进 `UNIT_NODE_SAFE`（与 `test-ladder-place.js` 同档）。
import { test } from './runner.js';
import { assertTrue, assertEqual } from './assert.js';
import { Player } from '../player/player.js';
import { WorldData } from '../voxel/world-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { raycastVoxel } from '../player/raycast.js';
import { findRailCell } from '../player/rail-ray.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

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

function makeFixture(item = 'sand_train_track') {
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

/** 脚底 (3.5,1,8.5) ⇒ 眼 (3.5,2.62,8.5) */
const FEET = [3.5, 1, 8.5];
const EYE = [3.5, 2.62, 8.5];

function aimAndPlace(player, editor, dir, feet = FEET) {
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

/** 在 y 层按 x 摆方块（z=8） */
function put(world, reg, x, y, name, meta = 0) { world.setBlock(x, y, 8, reg.idOf(name), meta); }

// ---------------------------------------------------------------------------
// ① 纯函数：穿透非实心，止于第一个实心格的顶面
// ---------------------------------------------------------------------------

test('rail-ray: 干净实心地面 —— 落点是命中格正上方', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 1, 'stone');
  // 从眼睛朝下前方看，命中 (8,1,8) 顶面
  const r = findRailCell(world, registry, EYE, [5, -0.62, 0], registry.idOf('sand_train_track'));
  assertTrue(r.hit, '应命中实心顶面');
  assertEqual(r.placeCell.join(','), '8,2,8', '落点 = 命中格正上方');
  assertEqual(r.support.join(','), '8,1,8', '支撑 = 命中格本身');
  assertEqual(r.normal.join(','), '0,1,0', '法线必须是顶面');
});

test('rail-ray: ☠️ 沿途有已铺轨道 —— 穿透它，落到远处实心顶面（本 Epic 的核心判据）', () => {
  const { world, registry } = makeFixture();
  // 地面 stone 在 x=5..9（y=1）；轨道已铺在 x=5,6,7（y=2）
  for (let x = 5; x <= 9; x++) put(world, registry, x, 1, 'stone');
  for (let x = 5; x <= 7; x++) put(world, registry, x, 2, 'sand_train_track');
  // 视线掠过轨道层，指向 x=9 的地面顶面
  const dir = [6, -0.62, 0];
  const r = findRailCell(world, registry, EYE, dir, registry.idOf('sand_train_track'));
  assertTrue(r.hit, '必须穿过沿途轨道');
  assertEqual(r.placeCell[1], 2, '落点仍在轨道层（y=2）');
  assertEqual(r.placeCell.join(','), '9,2,8', '落点 = 远处 stone 顶面之上');
  // 对照：主射线会命中沿途轨道（证明本用例有判别力）
  const len = Math.hypot(...dir);
  const main = raycastVoxel(world, EYE, dir.map((v) => v / len), 40);
  assertTrue(main.hit, '前提：主射线有命中');
  assertEqual(registry.nameOf(world.getBlockId(...main.blockPos)), 'sand_train_track',
    '前提：主射线确实命中沿途轨道（否则本用例恒真）');
});

test('rail-ray: 藤蔓/花草也穿透（与梯子同口径）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 9, 1, 'stone');
  put(world, registry, 6, 2, 'vine');
  put(world, registry, 7, 2, 'short_grass');
  const r = findRailCell(world, registry, EYE, [6, -0.62, 0], registry.idOf('sand_train_track'));
  assertTrue(r.hit, '非实心装饰不得终止扫描');
  assertEqual(r.placeCell.join(','), '9,2,8');
});

test('rail-ray: 侧面命中 —— 落点是墙脚旁那一格（落点下方有实心支撑时）', () => {
  const { world, registry } = makeFixture();
  // 一堵竖直墙在 x=9，y=2..4；底部有地面 y=1（x=8 也铺实心，墙脚旁有支撑）
  for (let x = 7; x <= 9; x++) put(world, registry, x, 1, 'stone');
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  // 平视 ⇒ 命中墙的 -X 面（法线 -1,0,0）；落点 = (9,2,8) + (-1,0,0) = (8,2,8)，下方 (8,1,8) 有 stone
  const r = findRailCell(world, registry, EYE, [1, 0, 0], registry.idOf('sand_train_track'));
  assertTrue(r.hit, '点侧面但墙脚旁有地面 ⇒ 可以放（跟面走）');
  assertEqual(r.placeCell.join(','), '8,2,8', '落点 = 命中面外侧那一格');
  assertEqual(r.normal.join(','), '-1,0,0', '法线保持命中面法线');
});

test('rail-ray: 侧面命中但墙脚旁悬空 ⇒ 拒放（落点下方无支撑）', () => {
  const { world, registry } = makeFixture();
  // 墙浮在 y=2..4，y=1 和 x=8 的 y=1 都无支撑
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  const r = findRailCell(world, registry, EYE, [1, 0, 0], registry.idOf('sand_train_track'));
  assertEqual(r.hit, false, '落点 (8,2,8) 下方是空气 ⇒ 拒放（支撑规则要求实心）');
});

test('rail-ray: 底面命中且落点下方有支撑 ⇒ 可以放（跟面走）', () => {
  const { world, registry } = makeFixture();
  // 悬挑块 (6,6,8)，其下方 (6,4,8) 给实心支撑；眼斜上打得到 (6,6,8) 底面（法线 0,-1,0）
  // 落点 = (6,5,8)，下方 (6,4,8) 实心 ⇒ 可以放
  put(world, registry, 6, 6, 'stone');
  put(world, registry, 6, 4, 'stone');
  const r = findRailCell(world, registry, EYE, [3, 3, 0], registry.idOf('sand_train_track'));
  assertTrue(r.hit, '底面命中也跟面走（落点在命中格下方）');
  assertEqual(r.placeCell.join(','), '6,5,8', '落点 = 命中格 + 法线 (0,-1,0)');
  assertEqual(r.normal.join(','), '0,-1,0', '法线保持底面');
});

test('rail-ray: 底面命中但落点下方悬空 ⇒ 拒放', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 6, 6, 'stone');
  const r = findRailCell(world, registry, EYE, [3, 3, 0], registry.idOf('sand_train_track'));
  assertEqual(r.hit, false, '落点 (6,5,8) 下方是空气 ⇒ 拒放');
});

test('rail-ray: 水平引线瞄准侧面 ⇒ 落点是贴墙引线（wall=true + wallId，不需下方支撑）', () => {
  const { world, registry } = makeFixture();
  const wireId = registry.idOf('power_wire');
  // 竖墙在 x=9，y=2..4（悬空也无所谓：贴墙引线只要墙本身实心）
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  const r = findRailCell(world, registry, EYE, [1, 0, 0], wireId);
  assertTrue(r.hit, '瞄准侧面 ⇒ 可放贴墙引线');
  assertEqual(r.placeCell.join(','), '8,2,8', '落点 = 命中面外侧那一格（梯子同口径）');
  assertEqual(r.wall, true, '标记为贴墙引线');
  assertEqual(r.wallId, registry.idOf('power_wire_wall'), '改为放贴墙引线方块');
  assertEqual(r.normal.join(','), '-1,0,0', '法线保持命中面法线（attachmentMeta 据此算墙方向 meta）');
});

test('rail-ray: 水平引线瞄准顶面 ⇒ 仍是水平引线（wall 未置位）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 1, 'stone');
  const r = findRailCell(world, registry, EYE, [5, -0.62, 0], registry.idOf('power_wire'));
  assertTrue(r.hit, '顶面可放');
  assertEqual(r.placeCell.join(','), '8,2,8', '落点 = 命中格正上方（水平引线）');
  assertEqual(r.wall, undefined, '顶面不走贴墙分支');
});

test('rail-ray: 贴墙引线落点已有引线 ⇒ 拒放（互斥）', () => {
  const { world, registry } = makeFixture();
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  world.setBlock(8, 2, 8, registry.idOf('power_wire_wall'));
  const r = findRailCell(world, registry, EYE, [1, 0, 0], registry.idOf('power_wire'));
  assertEqual(r.hit, false, '落点已有引线 ⇒ 拒放');
});

test('rail-ray: 落点是相机头格 ⇒ 拒放', () => {
  const { world, registry } = makeFixture();
  // 实心格在相机头格正下方：落点就是头格 (3,2,8)
  put(world, registry, 3, 1, 'stone');
  const r = findRailCell(world, registry, EYE, [0, -1, 0], registry.idOf('sand_train_track'));
  assertEqual(r.hit, false, '不得把轨道放进玩家自己的头格');
});

test('rail-ray: 落点已有轨道 ⇒ 拒放（不重写）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 1, 'stone');
  put(world, registry, 8, 2, 'sand_train_track');
  const r = findRailCell(world, registry, EYE, [5, -0.62, 0], registry.idOf('sand_train_track'));
  assertEqual(r.hit, false, '同种轨道已在该格 ⇒ 不重复写');
});

test('rail-ray: 落点已有弯轨 ⇒ 也拒放（两个方块名都算轨道）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 1, 'stone');
  put(world, registry, 8, 2, 'sand_train_track_corner');
  const r = findRailCell(world, registry, EYE, [5, -0.62, 0], registry.idOf('sand_train_track'));
  assertEqual(r.hit, false, '弯轨也是轨道 ⇒ 不重写');
});

test('rail-ray: 落点被草占着 ⇒ 覆盖它（与梯子/炮塔同口径）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 1, 'stone');
  put(world, registry, 8, 2, 'short_grass');
  const r = findRailCell(world, registry, EYE, [5, -0.62, 0], registry.idOf('sand_train_track'));
  assertTrue(r.hit, '草不应把轨道顶到空中');
  assertEqual(r.placeCell.join(','), '8,2,8');
});

test('rail-ray: 全空世界 ⇒ 不命中（无实心面）', () => {
  const { world, registry } = makeFixture();
  const r = findRailCell(world, registry, EYE, [1, -0.3, 0], registry.idOf('sand_train_track'));
  assertEqual(r.hit, false);
});

test('rail-ray: 玻璃与台阶算实心（solidTable=1）—— 可铺轨（判据不是 solid&&opaque）', () => {
  const { world, registry } = makeFixture();
  put(world, registry, 8, 1, 'glass_block');
  const r = findRailCell(world, registry, EYE, [5, -0.62, 0], registry.idOf('sand_train_track'));
  assertTrue(r.hit, '玻璃 solid=true ⇒ 是合法支撑');
  assertEqual(r.placeCell.join(','), '8,2,8');
  // ☠️ 台阶 solid=true 但 opaque=false —— 若判据误用 isProjectileOccluding 会穿透它
  const w2 = makeFixture().world;
  const r2reg = makeFixture().registry;
  w2.setBlock(8, 1, 8, r2reg.idOf('sand_slab'));
  const r2 = findRailCell(w2, r2reg, EYE, [5, -0.62, 0], r2reg.idOf('sand_train_track'));
  assertTrue(r2.hit, '台阶 solid=true/opaque=false ⇒ 仍是合法支撑（不得用 solid&&opaque）');
});

// ---------------------------------------------------------------------------
// ② 玩家真实路径：placeBlock() 走背包选中槽 + 真实 DDA
// ---------------------------------------------------------------------------

test('rail-ray 真实路径: 准心掠过已铺轨道 ⇒ 新轨道落在远处实心顶面，不悬空', () => {
  const { player, editor, world, registry } = makeFixture();
  for (let x = 5; x <= 9; x++) put(world, registry, x, 1, 'stone');
  for (let x = 5; x <= 7; x++) put(world, registry, x, 2, 'sand_train_track');
  editor.calls.length = 0;
  const { placed, target } = aimAndPlace(player, editor, [6, -0.62, 0]);
  // 前提：主射线确实命中沿途轨道（否则本用例恒真）
  assertTrue(target && target.hit, '前提：主射线有命中');
  assertEqual(registry.nameOf(world.getBlockId(...target.blockPos)), 'sand_train_track',
    '前提：主射线命中沿途轨道');
  assertTrue(placed.length > 0, '必须真的放下一块');
  const c = placed[placed.length - 1];
  assertEqual(c.id, registry.idOf('sand_train_track'), '放的是轨道');
  assertEqual(c.x, 9, '落点必须越过已铺轨道，落在 x=9');
  assertEqual(c.y, 2, '落在轨道层');
  // 支撑必须成立（否则放下去就掉落 —— 反目标）
  assertTrue(world.isSolid(c.x, c.y - 1, c.z), '落点下方必须是实心支撑');
});

test('rail-ray 真实路径: 准心对实心墙侧面且墙脚旁有地面 ⇒ 落在墙脚旁那一格', () => {
  const { player, editor, world, registry } = makeFixture();
  for (let x = 7; x <= 9; x++) put(world, registry, x, 1, 'stone');
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  editor.calls.length = 0;
  const { placed } = aimAndPlace(player, editor, [1, 0, 0]);
  assertTrue(placed.length > 0, '侧面跟面走：墙脚旁有支撑则放得下');
  const c = placed[placed.length - 1];
  assertEqual(c.x, 8, '落点 = 命中面外侧那一格');
  assertEqual(c.z, 8, 'z 不变');
  assertEqual(c.y, 2, 'y = 命中格高度');
});

test('rail-ray 真实路径: 准心对实心墙侧面但墙脚旁悬空 ⇒ 不铺轨', () => {
  const { player, editor, world, registry } = makeFixture();
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  editor.calls.length = 0;
  const { placed } = aimAndPlace(player, editor, [1, 0, 0]);
  assertEqual(placed.length, 0, '落点下方无支撑 ⇒ 拒放');
});

test('rail-ray 真实路径: 背包选水平引线瞄准侧面 ⇒ 放下贴墙引线（meta=墙方向 + 墙面掩码）', () => {
  const { player, editor, world, registry } = makeFixture('power_wire');
  // 竖墙在 x=9，y=2..4；玩家在 x=3.5 朝 +x 看 ⇒ 命中墙的西侧面（法线 −1,0,0）
  for (let y = 2; y <= 4; y++) put(world, registry, 9, y, 'stone');
  editor.calls.length = 0;
  const { placed } = aimAndPlace(player, editor, [1, 0, 0]);
  assertTrue(placed.length > 0, '侧面可放贴墙引线');
  const c = placed[placed.length - 1];
  assertEqual(c.id, registry.idOf('power_wire_wall'), '放下的是贴墙引线（不是水平线）');
  assertEqual(c.x, 8, '落点 = 命中面外侧那一格');
  assertEqual(c.y, 2, 'y = 命中格高度');
  assertEqual(c.meta & 3, 0, 'meta 低 2 位 = 墙方向（墙在 +x ⇒ 0）');
});

test('rail-ray 真实路径: 背包选水平引线瞄准顶面 ⇒ 仍是水平引线', () => {
  const { player, editor, world, registry } = makeFixture('power_wire');
  put(world, registry, 8, 1, 'stone');
  editor.calls.length = 0;
  const { placed } = aimAndPlace(player, editor, [5, -0.62, 0]);
  assertTrue(placed.length > 0, '顶面可放');
  const c = placed[placed.length - 1];
  assertEqual(c.id, registry.idOf('power_wire'), '顶面放水平引线');
  assertEqual(c.x, 8); assertEqual(c.y, 2);
});