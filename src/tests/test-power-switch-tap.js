// src/tests/test-power-switch-tap.js — 开关方块徒手单击 / 四连挥拆除（浏览器档，需 DOM）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §6
//
// ⚠️ 本文件构造真实 `Player`（`_bindInput` 挂 window 监听）⇒ 不在 `UNIT_NODE_SAFE`，
//    只在 `index.html` 注册（与 test-pad-controls.js / test-rail-ray.js 同档）。
//
// 判据（与 test-pad-controls.js 的烟花方块同款、走真实 primaryDown/primaryUp 入口）：
//   ① 单击开关 ⇒ 切换（方块仍在，回调被调）；
//   ② 按住四连挥开关 ⇒ 拆除（不再切换）；
//   ③ 开关档在烟花方块之前：同一格不可能同时两者，但链顺序靠「开关优先级」验证。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { Player } from '../player/player.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { raycastVoxel } from '../player/raycast.js';
import { POWER_SWITCH_NAMES } from '../voxel/power-network.js';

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

function makeFixture() {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const Y = WORLD_MIN_Y + 8;
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      col.state = 'ready';
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) col.blocks[blockIndex(lx, Y, lz)] = reg.idOf('grass');
      }
      world.add(col);
    }
  }
  const floorY = Y + 1;
  const editor = makeEditor(world);
  const player = new Player({
    world, registry: reg, editor,
    canvas: { addEventListener: () => {}, removeEventListener: () => {}, requestPointerLock: () => {} },
    camera: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0 }, getWorldDirection: () => ({ x: 0, y: 0, z: -1 }) },
    scheduler: null,
  });
  player.physics.pos.x = 8.5;
  player.physics.pos.y = floorY;
  player.physics.pos.z = 8.5;
  return { player, world, reg, editor, floorY, Y };
}

/** 摆位 + 朝向 + 同帧重算真实 DDA target（照 test-pad-controls.js 的 aimFrom） */
function aimFrom(f, dir) {
  const { player, world } = f;
  const p = player.physics.pos;
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  player.yaw = Math.atan2(-dir[0], -dir[2]);
  player.pitch = Math.asin(dir[1] / len);
  player.camera.position = { x: p.x, y: p.y + 1.62, z: p.z };
  player.camera.rotation = { x: -player.pitch, y: -player.yaw };
  const nd = dir.map((v) => v / len);
  const r = raycastVoxel(world, [p.x, p.y + 1.62, p.z], nd, 12);
  player.target = r.hit ? r : null;
  return player.target;
}

test('player 徒手单击开关 ⇒ 切换（真实 primaryDown/primaryUp）；不拆掉方块', () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  const swId = reg.idOf(POWER_SWITCH_NAMES.off);
  world.setBlock(8, floorY, 11, swId);
  const toggled = [];
  player._onTogglePowerSwitch = (x, y, z) => { toggled.push([x, y, z]); return true; };
  const t = aimFrom(f, [0, -0.35, 1]);
  assertNotNull(t, '前提：射线须命中开关');
  assertEqual(t.blockPos.join(','), `8,${floorY},11`, '前提：命中的就是开关');

  player.primaryDown({});
  // 按下不得立即切换（延迟判定：松手且未满四挥才互动）
  assertEqual(toggled.length, 0, '按下不得立即切换');
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);
  player.primaryUp();
  assertEqual(toggled.length, 1, '单击必须切换开关');
  assertEqual(world.getBlockId(8, floorY, 11), swId, '单击不得拆掉它');
  player.dispose();
});

test('player 按住四连挥开关 ⇒ 拆除（不再切换）', () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  const swId = reg.idOf(POWER_SWITCH_NAMES.on);   // 用开态验证拆除也归一
  world.setBlock(8, floorY, 11, swId);
  const toggled = [];
  player._onTogglePowerSwitch = (x, y, z) => { toggled.push([x, y, z]); return true; };
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);   // 1.0s > 0.85s 整轮
  player.primaryUp();
  assertEqual(toggled.length, 0, '按满四挥不得切换');
  assertEqual(world.getBlockId(8, floorY, 11), 0, '按满四挥必须真的拆掉');
  player.dispose();
});

test('player 单击烟花方块仍工作（开关档插在烟花前，不掉既有行为）', () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  const fwId = reg.idOf('firework_block');
  world.setBlock(8, floorY, 11, fwId);
  const toggled = [];
  player._onToggleFirework = (x, y, z) => { toggled.push([x, y, z]); return true; };
  // 开关回调也注入，确认没有抢走烟花（同格不是开关，_switchCellAtTarget 返回 null）
  player._onTogglePowerSwitch = () => { throw new Error('不应调用开关回调'); };
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);
  player.primaryUp();
  assertEqual(toggled.length, 1, '烟花方块单击必须仍切换');
  assertTrue(world.getBlockId(8, floorY, 11) === fwId, '烟花方块不得被拆');
  player.dispose();
});
