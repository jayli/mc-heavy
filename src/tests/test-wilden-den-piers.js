// src/tests/test-wilden-den-piers.js — Wilden Den Task 5：地表权威 + 逐列 mud 石墩
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md §5.2.1 / §5.5
//       docs/superpowers/plans/2026-12-02-wilden-den-port.md Task 5
//
// ☠️ **判据必须落在 fillWildenDenPiers 之后的 column 上**（Review Focus #5）：
//    「露空列」在写入前是 1,057~1,109（那就是需要墩的列），写入后必须是 0。
//    在写入前判会把正确实现判成 FAIL。
//
// 钉的是这几类静默缺陷：
//   · 墩少填几格 ⇒ 塔悬空（玩家从下面看穿）
//   · 墩覆盖了产物格 ⇒ 塔身被 mud 糊掉（必须逐格守 blocks[idx]===0）
//   · 墩材质用 stone/dirt ⇒ 观感是「外来土墩」而非「自己的基座加高」（反目标 A3）
//   · 地表权威有第二份 ⇒ 瞬移落点与真实地表差几格（浅水高台踩过同形坑）
//
// ⚠️ 本 Task 只测函数本身：GEN 装配（阶段 2.96）是 Task 6，故这里手工光栅化后再补墩。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  wildenDenGeometry, wildenDenSurfaceYAt, fillWildenDenPiers,
  inWildenDenVegZone, WILDEN_DEN_VEG_BAND,
} from '../gen/structures/wilden-den-terrain.js';
import {
  computeWildenDenAnchor, wildenDenBaseY,
} from '../gen/structures/wilden-den.js';
import {
  WILDEN_DEN_HALF_X, WILDEN_DEN_HALF_Z, WILDEN_DEN_FLOOR_ROW,
} from '../gen/structures/wilden-den-data.js';
import { loadStructure, rasterizeStructure } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { blockIndex, WORLD_MIN_Y, WORLD_MAX_Y } from '../voxel/constants.js';

const SEED = 1;

/** 取 seed 1 的锚点（带 geo ⇒ floorY 是真实 baseY） */
async function anchorWithBaseY() {
  const data = await loadStructure('wildenDen');
  const geo = wildenDenGeometry(data);
  const bare = computeWildenDenAnchor(SEED);
  return { data, geo, anchor: { wx: bare.wx, wz: bare.wz, floorY: wildenDenBaseY(bare.wx, bare.wz, SEED, geo) } };
}

/** 手工 GEN + 光栅化 + 补墩（Task 6 前的等价路径） */
async function genWithPiers(reg, cx, cz, ctx) {
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, SEED, reg);
  carveCaves(col, SEED);
  const { anchor, data } = ctx;
  rasterizeStructure('wildenDen', anchor.wx, anchor.floorY - (WILDEN_DEN_FLOOR_ROW - 1), anchor.wz,
    (wx, wy, wz, name, meta) => {
      const lx = wx - cx * 16, lz = wz - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) return;
      const id = reg.idOf(name);
      if (!id) return;
      col.blocks[blockIndex(lx, wy, lz)] = id;
      if (meta) col.meta[blockIndex(lx, wy, lz)] = meta;
    }, col, reg, SEED, false);
  fillWildenDenPiers(col, anchor, SEED, reg, data);
  return col;
}

test('wilden-den 地表权威: 恒返回数值，且与 nativeHeightOf 同口径（本结构不做裙边）', () => {
  assertTrue(Number.isFinite(wildenDenSurfaceYAt(0, 0, SEED, null)), '产物未加载时也必须返回数值');
  const a = computeWildenDenAnchor(SEED);
  for (const [dx, dz] of [[0, 0], [-WILDEN_DEN_HALF_X, -WILDEN_DEN_HALF_Z], [30, 30]]) {
    const x = a.wx + dx, z = a.wz + dz;
    assertEqual(wildenDenSurfaceYAt(x, z, SEED, a), nativeHeightOf(x, z, SEED),
      `(${x},${z}) 地表权威必须与 fillColumn 同口径（spec N1：不做 beard_thin/裙边）`);
  }
});

test('wilden-den 石墩: 写入后逐列连续实心到地表（零露空）', async () => {
  const reg = await buildDefaultRegistry();
  const ctx = await anchorWithBaseY();
  const { anchor, geo } = ctx;
  // 取塔心所在 column
  const cx = Math.floor(anchor.wx / 16), cz = Math.floor(anchor.wz / 16);
  const col = await genWithPiers(reg, cx, cz, ctx);
  let checked = 0;
  for (const [ck, minNy] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const lx = wx - cx * 16, lz = wz - cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const nat = nativeHeightOf(wx, wz, SEED);
    const baseWy = anchor.floorY + (minNy - WILDEN_DEN_FLOOR_ROW);
    for (let wy = baseWy - 1; wy > nat; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      assertTrue(col.blocks[blockIndex(lx, wy, lz)] !== 0,
        `(${wx},${wy},${wz}) 墩漏空 —— 塔会悬空`);
      checked++;
    }
  }
  assertTrue(checked > 0, '必须真的检查到墩格（否则判据恒真）');
});

test('wilden-den 石墩: 零建筑被埋 —— 产物实心格世界 y 高于该列地表', async () => {
  const ctx = await anchorWithBaseY();
  const { anchor, data } = ctx;
  for (const b of data.blocks) {
    const wx = anchor.wx + b.x, wz = anchor.wz + b.z;
    const wy = anchor.floorY + (b.y - WILDEN_DEN_FLOOR_ROW);
    const nat = nativeHeightOf(wx, wz, SEED);
    assertTrue(wy > nat, `产物格 (${wx},${wy},${wz}) 被埋（nat=${nat}）—— baseY 公式错了`);
  }
});

test('wilden-den 石墩: 材质是 mud（塔身主材，观感是自己的基座加高）', async () => {
  const reg = await buildDefaultRegistry();
  const ctx = await anchorWithBaseY();
  const { anchor, geo } = ctx;
  const cx = Math.floor(anchor.wx / 16), cz = Math.floor(anchor.wz / 16);
  const col = await genWithPiers(reg, cx, cz, ctx);
  const mudId = reg.idOf('mud');
  let pierCells = 0;
  for (const [ck, minNy] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const lx = wx - cx * 16, lz = wz - cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const nat = nativeHeightOf(wx, wz, SEED);
    const baseWy = anchor.floorY + (minNy - WILDEN_DEN_FLOOR_ROW);
    for (let wy = baseWy - 1; wy > nat; wy--) {
      if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
      assertEqual(col.blocks[blockIndex(lx, wy, lz)], mudId,
        `(${wx},${wy},${wz}) 墩必须是 mud，不是外来土墩`);
      pierCells++;
    }
  }
  assertTrue(pierCells > 0, '必须真的写到墩格');
});

test('wilden-den 石墩: 不覆盖产物格（逐格守 blocks[idx]===0）', async () => {
  const reg = await buildDefaultRegistry();
  const ctx = await anchorWithBaseY();
  const { anchor, data } = ctx;
  const cx = Math.floor(anchor.wx / 16), cz = Math.floor(anchor.wz / 16);
  const col = await genWithPiers(reg, cx, cz, ctx);
  // 产物每一格都必须是它自己的方块，没被 mud 糊掉
  let checked = 0;
  for (const b of data.blocks) {
    const wx = anchor.wx + b.x, wz = anchor.wz + b.z;
    const lx = wx - cx * 16, lz = wz - cz * 16;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
    const wy = anchor.floorY + (b.y - WILDEN_DEN_FLOOR_ROW);
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
    assertEqual(col.blocks[blockIndex(lx, wy, lz)], reg.idOf(b.type),
      `产物格 (${wx},${wy},${wz}) 被墩覆盖了`);
    checked++;
  }
  assertTrue(checked > 0, '必须真的检查到产物格');
});

test('wilden-den 植被管理区: 占地 + 8 格外延，区内区外判定正确', () => {
  const a = computeWildenDenAnchor(SEED);
  const anchors = [a];
  assertTrue(inWildenDenVegZone(a.wx, a.wz, anchors), '塔心在管理区内');
  const bx = WILDEN_DEN_HALF_X + WILDEN_DEN_VEG_BAND;
  const bz = WILDEN_DEN_HALF_Z + WILDEN_DEN_VEG_BAND;
  assertTrue(inWildenDenVegZone(a.wx + bx, a.wz + bz, anchors), '管理区边界上算区内');
  assertTrue(!inWildenDenVegZone(a.wx + bx + 1, a.wz, anchors), '超出东界 1 格算区外');
  assertTrue(!inWildenDenVegZone(a.wx, a.wz + bz + 1, anchors), '超出南界 1 格算区外');
  assertTrue(!inWildenDenVegZone(a.wx, a.wz, null), 'anchors 为 null 时恒 false');
  assertTrue(!inWildenDenVegZone(a.wx, a.wz, [null]), 'anchors 全 null 时恒 false');
  assertEqual(WILDEN_DEN_VEG_BAND, 8, '外延宽度冻结 8（占地小，不用丛林要塞的 16）');
});