// src/tests/test-enclave-teleport.js — 瞬移「山地」落点（山地飞地 Task 8）
//
// ☠️ Review Focus 5：**落点 y 必须与地形生成同源**（enclaveSurfaceY + 1），
// 另写一份会让玩家悬空或埋进土里（红线 1）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { computeEnclaveZone, inEnclaveRadius, enclaveTeleportPoint } from '../gen/structures/enclave-zone.js';
import { enclaveSurfaceY } from '../gen/structures/enclave-terrain.js';
import { SEA_Y } from '../voxel/constants.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];

test('enclave-teleport: 10 seed 全部有落点', () => {
  for (const seed of SEEDS) {
    const p = enclaveTeleportPoint(seed);
    assertTrue(p !== null, `seed ${seed} 必须有落点`);
    assertTrue(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
      `seed ${seed} 落点坐标必须是有限数`);
  }
});

test('enclave-teleport: 落点 y 与地形生成同源（enclaveSurfaceY + 1）', () => {
  for (const seed of SEEDS) {
    const p = enclaveTeleportPoint(seed);
    const z = computeEnclaveZone(seed);
    assertEqual(p.y, enclaveSurfaceY(p.x, p.z, seed, z) + 1,
      `seed ${seed} 落点 y 必须 === enclaveSurfaceY+1（另写一份会让玩家悬空/埋土）`);
  }
});

test('enclave-teleport: 落点干燥（地表 >= SEA_Y）', () => {
  for (const seed of SEEDS) {
    const p = enclaveTeleportPoint(seed);
    const z = computeEnclaveZone(seed);
    const surf = enclaveSurfaceY(p.x, p.z, seed, z);
    assertTrue(surf >= SEA_Y,
      `seed ${seed} 落点地表 ${surf} 必须 >= SEA_Y(${SEA_Y}) —— 否则玩家落进水里`);
  }
});

test('enclave-teleport: 落点在飞地内', () => {
  for (const seed of SEEDS) {
    const p = enclaveTeleportPoint(seed);
    const z = computeEnclaveZone(seed);
    assertTrue(inEnclaveRadius(p.x, p.z, z),
      `seed ${seed} 落点 (${p.x},${p.z}) 必须在飞地圆内`);
  }
});

test('enclave-teleport: 同 seed 逐位可复现', () => {
  for (const seed of SEEDS) {
    assertEqual(JSON.stringify(enclaveTeleportPoint(seed)), JSON.stringify(enclaveTeleportPoint(seed)),
      `seed ${seed} 两次调用必须逐位相同`);
  }
});

test('enclave-teleport: 落点在飞地靠 City 那一侧（玩家面朝飞地中心）', () => {
  // 与既有「堡垒/要塞落点在东缘靠 City 一侧」同口径：玩家一落地就能看到整片地形
  for (const seed of SEEDS) {
    const p = enclaveTeleportPoint(seed);
    const z = computeEnclaveZone(seed);
    const dPoint = Math.hypot(p.x, p.z);          // 落点距 City
    const dCenter = Math.hypot(z.cx, z.cz);       // 圆心距 City
    assertTrue(dPoint < dCenter,
      `seed ${seed} 落点距 City ${dPoint.toFixed(0)} 应 < 圆心距 City ${dCenter.toFixed(0)}（靠 City 一侧）`);
  }
});