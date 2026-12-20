// src/tests/test-door-tap.js — 徒手单击门的**接线**（2026-12-16）
//
// ⚠️ **为什么是浏览器档**：本文件构造真实 `Player`（`_bindInput` 挂 window 监听）
// ⇒ 需要 DOM，**不在 `UNIT_NODE_SAFE` 白名单里**，只在 `index.html` 注册（与
// `test-passive-touch.js` / `test-pad-controls.js` 同档）。
//
// 判据必须走玩家真实入口 `primaryDown → _armDigUpdate → primaryUp`（M7 教训：只测
// `toggleDoor` 纯函数会漏掉「没接线」这种静默缺陷）。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import { Player } from '../player/player.js';
import { raycastVoxel } from '../player/raycast.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { isDoorOpen } from '../voxel/door-state.js';

const EYE_HEIGHT = 1.62;

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 记录调用的 fake editor（同时写 world，与真实编辑器同）。照 test-pad-controls.js */
function makeEditor(world) {
  return {
    calls: [],
    setBlock(c) {
      this.calls.push({ x: c.x, y: c.y, z: c.z, id: c.id, meta: c.meta ?? 0 });
      world.setBlock(c.x, c.y, c.z, c.id, c.meta ?? 0);
      return { changes: [c] };
    },
    setBlocks(cs) { this.calls.push(...cs); return { changes: cs }; },
    setBlockEntity(r) { this.calls.push(r); },
    subscribe: () => () => {},
  };
}

/** 平坦草地世界 + 真实 Player（地面在 y=Y，脚底 floorY=Y+1） */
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
  const canvas = document.createElement('canvas');
  canvas.requestPointerLock = () => Promise.resolve();
  const player = new Player({
    world, registry: reg, editor, canvas,
    camera: new THREE.PerspectiveCamera(), scheduler: null,
  });
  player.physics.pos.x = 8.5;
  player.physics.pos.y = floorY;
  player.physics.pos.z = 8.5;
  return { player, world, reg, editor, floorY, Y };
}

/** 摆位 + 真实 DDA target（照 test-pad-controls.js 的 aimFrom） */
function aimFrom(f, dir) {
  const { player, world, floorY } = f;
  const p = player.physics.pos;
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  player.yaw = Math.atan2(-dir[0], -dir[2]);
  player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, Math.asin(dir[1] / len)));
  const camY = floorY + EYE_HEIGHT;
  player.camera.position.set(p.x, camY, p.z);
  player.camera.rotation.set(0, 0, 0);
  player.camera.rotateY(player.yaw);
  player.camera.rotateX(player.pitch);
  const fwd = new THREE.Vector3(0, 0, -1).applyEuler(player.camera.rotation);
  const r = raycastVoxel(world, [p.x, camY, p.z], [fwd.x, fwd.y, fwd.z], 40);
  player.target = r.hit ? r : null;
  return player.target;
}

/** 徒手单击（按下 + 几帧 + 松手） */
function tap(player, frames = 6) {
  player.primaryDown({});
  for (let i = 0; i < frames; i++) player._armDigUpdate(1 / 60);
  player.primaryUp();
}

/** 徒手按满四连挥（不松手，完整一轮 0.85s+） */
function holdFull(player) {
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
  player.primaryUp();
}

test('徒手单击门：关 → 开 → 关（原版方块仍在、只写 meta bit2）', () => {
  const f = makeFixture();
  const { player, world, reg, editor, floorY } = f;
  const doorId = reg.idOf('oak_door');
  world.setBlock(8, floorY, 11, doorId, 1);
  const t = aimFrom(f, [0, -0.35, 1]);
  assertEqual(t?.blockPos?.join(','), `8,${floorY},11`, '前提：真实 DDA 命中门格');

  tap(player);
  let meta = world.getBlockMeta(8, floorY, 11);
  assertTrue(isDoorOpen(meta), '第一次单击 ⇒ 开');
  assertEqual(meta, 1 | 4, 'orient=1 保留 + open 位');
  assertEqual(world.getBlockId(8, floorY, 11), doorId, '开门不得拆掉方块');
  assertEqual(editor.calls.filter((c) => c.id === doorId).length, 1, '只写了一格（单格门）');

  tap(player);
  assertFalse(isDoorOpen(world.getBlockMeta(8, floorY, 11)), '第二次单击 ⇒ 关回');
  assertEqual(world.getBlockMeta(8, floorY, 11), 1, 'orient 原样保留');
  player.dispose();
});

test('徒手按满四连挥门：拆除（不再切换开关）', () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  world.setBlock(8, floorY, 11, reg.idOf('oak_door'), 0);
  aimFrom(f, [0, -0.35, 1]);
  holdFull(player);
  assertEqual(world.getBlockId(8, floorY, 11), 0, '按满四挥必须拆掉门');
  assertEqual(world.getBlockMeta(8, floorY, 11), 0, '拆除后 meta 清空');
  player.dispose();
});

test('两格高平开门：点任意一半 → 上下两格一起开 / 一起关', () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  const doorId = reg.idOf('oak_door');
  world.setBlock(8, floorY, 11, doorId, 2);
  world.setBlock(8, floorY + 1, 11, doorId, 2);
  aimFrom(f, [0, -0.35, 1]);
  assertEqual(player.target?.blockPos?.join(','), `8,${floorY},11`, '前提：命中下半格');
  tap(player);
  assertTrue(isDoorOpen(world.getBlockMeta(8, floorY, 11)), '下半格开');
  assertTrue(isDoorOpen(world.getBlockMeta(8, floorY + 1, 11)), '上半格联动一起开');
  tap(player);
  assertFalse(isDoorOpen(world.getBlockMeta(8, floorY, 11)), '再点一起关');
  assertFalse(isDoorOpen(world.getBlockMeta(8, floorY + 1, 11)), '上半格联动一起关');
  player.dispose();
});

test('活板门：单击切换开合，按满四挥拆除', () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  const id = reg.idOf('birch_trapdoor');
  world.setBlock(8, floorY, 11, id, 8);   // half=top 关态
  aimFrom(f, [0, -0.35, 1]);
  assertEqual(player.target?.blockPos?.join(','), `8,${floorY},11`, '前提：命中活板门');
  tap(player);
  const meta = world.getBlockMeta(8, floorY, 11);
  assertTrue(isDoorOpen(meta), '单击 ⇒ 开');
  assertEqual(meta, 8 | 4, 'half=top（bit3）保留 + open 位');
  assertEqual(world.getBlockId(8, floorY, 11), id, '仍是同一门方块');
  holdFull(player);
  assertEqual(world.getBlockId(8, floorY, 11), 0, '按满四挥拆除');
  player.dispose();
});

test('门优先于 TNT 之后（非门的相邻方块不受影响）；镐子单击仍直删（不继承门开关）', async () => {
  const f = makeFixture();
  const { player, world, reg, floorY } = f;
  // 门旁边放一块石头：点门只动门
  world.setBlock(8, floorY, 11, reg.idOf('oak_door'), 0);
  world.setBlock(9, floorY, 11, reg.idOf('stone'), 0);
  aimFrom(f, [0, -0.35, 1]);
  tap(player);
  assertTrue(isDoorOpen(world.getBlockMeta(8, floorY, 11)));
  assertEqual(world.getBlockMeta(9, floorY, 11), 0, '旁边的石头未被写 meta');
  assertEqual(world.getBlockId(9, floorY, 11), reg.idOf('stone'), '旁边的石头仍在');

  // 镐子：单击直接删（沿用「仅徒手互动」口径）
  world.setBlock(8, floorY, 11, reg.idOf('oak_door'), 0);
  await player.selectWeapon('pickaxe');
  aimFrom(f, [0, -0.35, 1]);
  const before = player.target?.blockPos?.join(',');
  assertEqual(before, `8,${floorY},11`, '前提：镐子档命中门');
  player.primaryDown({});
  player.primaryUp();
  assertEqual(world.getBlockId(8, floorY, 11), 0, '镐子单击直接删门（不切换开关）');
  player.dispose();
});
