// src/tests/test-enclave-gen.js — 飞地真实 GEN 与植被跳过（山地飞地 Task 6）
//
// 走真实管线：fillColumn → carveCaves → applyStructuresToColumn（与 world-worker 同口径）。
// ☠️ 核心是**飞地外逐格不变**：那是「存档 edits 不漂移」的实现保证（红线 1/2）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { blockIndex, SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y } from '../voxel/constants.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import { computeEnclaveZone, inEnclaveRadius } from '../gen/structures/enclave-zone.js';
import { enclaveSurfaceY } from '../gen/structures/enclave-terrain.js';
import { ENCLAVE_RADIUS } from '../gen/structures/enclave-config.js';

const SEED = 12345;
const _regPromise = buildDefaultRegistry();
const _layoutCache = new Map();

function layoutsFor(cx, cz, seed) {
  return neighborRegionKeys(cx, cz).map((key) => {
    const k = `${seed}|${key}`;
    if (!_layoutCache.has(k)) {
      const [rx, rz] = key.split(',').map(Number);
      _layoutCache.set(k, computeRegionLayout(rx, rz, seed));
    }
    return _layoutCache.get(k);
  });
}

async function genColumn(cx, cz, seed) {
  const reg = await _regPromise;
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, seed, reg);
  carveCaves(col, seed);
  await applyStructuresToColumn(col, seed, reg, layoutsFor(cx, cz, seed));
  return col;
}

/**
 * 飞地内某 column 的**地表**顶格 y（从上往下找首个非空非水非云）。
 * ⚠️ **必须跳过 cloud**：云是天空内容（y=55），按既有口径飞地只清空岛不清云
 *（structure-layout 的 `cloudClusters 两种情况都必须保留`，与 tarn 同口径）。
 * 不跳云会把 y=55 当成地表 —— 那是判据取样错，不是生成错。
 */
function topSolid(col, wx, wz, reg) {
  const waterId = reg.idOf('water');
  const cloudId = reg.idOf('cloud');
  for (let y = WORLD_MAX_Y - 1; y > WORLD_MIN_Y; y--) {
    const id = col.blocks[blockIndex(wx - col.cx * 16, y, wz - col.cz * 16)];
    if (id !== 0 && id !== waterId && id !== cloudId) return y;
  }
  return WORLD_MIN_Y;
}

test('enclave-gen: 飞地内顶格 == enclaveSurfaceY', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  // 圆心附近取 4 个 column（含山体与海）
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  let checked = 0;
  for (const [dx, dz] of [[0, 0], [3, 0], [0, 3], [-3, -3]]) {
    const cx = ccx + dx, cz = ccz + dz;
    const col = await genColumn(cx, cz, SEED);
    for (let lx = 0; lx < 16; lx += 5) {
      for (let lz = 0; lz < 16; lz += 5) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        if (!inEnclaveRadius(wx, wz, z)) continue;
        const expect = enclaveSurfaceY(wx, wz, SEED, z);
        const got = topSolid(col, wx, wz, reg);
        assertEqual(got, expect, `飞地内 (${wx},${wz}) 顶格必须 == enclaveSurfaceY(${expect})`);
        checked++;
      }
    }
  }
  assertTrue(checked > 20, `必须至少检 20 格（实测 ${checked}）`);
});

test('enclave-gen: 飞地内无沼泽方块（用户裁定：圆内不生成既有 biome）', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const swampGrass = reg.idOf('swamp_grass'), swampWater = reg.idOf('swamp_water');
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  for (const [dx, dz] of [[0, 0], [5, 5], [-5, 5], [5, -5], [-5, -5]]) {
    const col = await genColumn(ccx + dx, ccz + dz, SEED);
    for (let i = 0; i < col.blocks.length; i++) {
      const id = col.blocks[i];
      assertTrue(id !== swampGrass && id !== swampWater,
        `飞地内 column(${ccx + dx},${ccz + dz}) 出现沼泽方块（idx ${i}）`);
    }
  }
});

test('enclave-gen: 飞地内无循环地标特征方块', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  // 雪原用 snow_grass 作地表，但飞地的雪顶也用它 ⇒ 改判「冰封山/金字塔的专有方块」
  const forbidden = ['sandstone', 'native_sandstone', 'chiseled_stone_bricks'].map((n) => {
    try { return reg.idOf(n); } catch { return -1; }
  }).filter((v) => v > 0);
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  for (const [dx, dz] of [[0, 0], [6, 0], [0, 6]]) {
    const col = await genColumn(ccx + dx, ccz + dz, SEED);
    for (let i = 0; i < col.blocks.length; i++) {
      assertTrue(!forbidden.includes(col.blocks[i]),
        `飞地内 column(${ccx + dx},${ccz + dz}) 出现地标特征方块（idx ${i}）`);
    }
  }
});

test('enclave-gen: 飞地外 column 与「无飞地」GEN 逐字节相同', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  // 取飞地外远处的 column（City 周边，那里有丰富结构）
  let checked = 0;
  for (const [cx, cz] of [[0, 0], [2, 2], [-2, 3], [5, -4], [10, 10]]) {
    // 前提：该 column 完全在飞地外
    const wx0 = cx * 16, wz0 = cz * 16;
    assertTrue(Math.hypot(wx0 - z.cx, wz0 - z.cz) > ENCLAVE_RADIUS + 32,
      `夹具前提：column(${cx},${cz}) 必须完全在飞地外`);
    const withEnclave = await genColumn(cx, cz, SEED);
    // 对照：把 layouts 里的 enclave 抹掉（模拟「无飞地」），其余不变
    const layouts = layoutsFor(cx, cz, SEED).map((l) => ({ ...l, enclave: null }));
    const col = new ChunkColumn(cx, cz);
    fillColumn(col, SEED, reg);
    carveCaves(col, SEED);
    await applyStructuresToColumn(col, SEED, reg, layouts);
    assertEqual(withEnclave.blocks.length, col.blocks.length, '长度必须相同');
    let diff = 0;
    for (let i = 0; i < col.blocks.length; i++) if (withEnclave.blocks[i] !== col.blocks[i]) diff++;
    assertEqual(diff, 0, `飞地外 column(${cx},${cz}) 必须逐字节相同（实测 ${diff} 格不同）`);
    checked++;
  }
  assertTrue(checked === 5, '应检 5 个飞地外 column');
});

test('enclave-gen: 飞地内海平面以下填水、以上清空', async () => {
  const reg = await _regPromise;
  const z = computeEnclaveZone(SEED);
  const waterId = reg.idOf('water');
  const ccx = Math.floor(z.cx / 16), ccz = Math.floor(z.cz / 16);
  const col = await genColumn(ccx, ccz, SEED);
  let sawWater = false, sawAir = false;
  for (let lx = 0; lx < 16; lx += 3) {
    for (let lz = 0; lz < 16; lz += 3) {
      const wx = ccx * 16 + lx, wz = ccz * 16 + lz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const y = enclaveSurfaceY(wx, wz, SEED, z);
      if (y < SEA_Y) {
        // 地表之上到海平面必须是水
        assertEqual(col.blocks[blockIndex(lx, SEA_Y, wz - ccz * 16)], waterId,
          `(${wx},${wz}) 海平面那格必须是水`);
        sawWater = true;
      }
      // 地表之上高于海平面的格必须是空气（原山体已削平）
      // ⚠️ 跳过云：云是天空内容，按既有口径不得被飞地清掉
      if (y + 1 < WORLD_MAX_Y && y + 1 > SEA_Y) {
        const above = col.blocks[blockIndex(lx, y + 1, wz - ccz * 16)];
        assertTrue(above === 0 || above === reg.idOf('cloud'),
          `(${wx},${wz}) 地表上方必须是空气或云（原地形已清空），实测 id=${above}`);
        sawAir = true;
      }
    }
  }
  assertTrue(sawWater || sawAir, '必须至少检到一种情形（否则本例恒真）');
});