// src/tests/test-corner-guard-gen.js — 石砖角楼 Task 3：落点 / 平台 / 石墩
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §4 / §5
//
// ☠️ **本结构与祭坛/迷宫的三条结构性差异**（每条都钉一条用例）：
//   ① 地表权威是 `mesaSurfaceY`（山顶）不是 `nativeHeightOf`（山脚），两者差 36 格；
//   ② 墩材质是 `stone_bricks` 不是 sand / dirt；
//   ③ **没有植被管理区**（实测证明恒在 `inMesaFootprint` 内，那一个分支已覆盖五个下游）。
//
// 钉的是这几类静默缺陷：
//   · baseY 底数用 `nativeHeightOf` ⇒ 整座塔埋进山体 36 格（方块层面看不出因果）
//   · 平台取「最低顶面」而不是「最高」⇒ 塔被埋 1~3 格
//   · 墩材质照抄迷宫的 sand ⇒ 裸岩山顶出现沙台
//   · 墩覆盖产物格 ⇒ 塔被糊掉
//   · 占地用 ±8 而不是 [−7,8] ⇒ 石墩写进没有产物的列
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import {
  cornerGuardGeometry, noteCornerGuardData, cornerGuardSurfaceYAt, fillCornerGuardPiers,
} from '../gen/structures/corner-guard-terrain.js';
import {
  computeCornerGuardAnchor, cornerGuardBaseY, clearCornerGuardCache,
  cornerGuardOverlapsRegion, inCornerGuardFootprint,
  cornerGuardTeleportPoint, CORNER_GUARD_TELEPORT_GAP,
} from '../gen/structures/corner-guard.js';
import {
  CORNER_GUARD_FLOOR_ROW, CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX,
} from '../gen/structures/corner-guard-data.js';
import {
  computeDesertMesaAnchor, mesaSurfaceY, mesaTopRadiusAt,
  MESA_STAIR_W, MESA_SLOPE,
} from '../gen/structures/desert-mesa.js';
import { loadStructure, rasterizeStructure } from '../gen/structures/structure-json.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { nativeHeightOf } from '../gen/native-biome.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, blockIndex } from '../voxel/constants.js';

const SEED = 12345;
const SEEDS = [12345, 42, 1234, 7, 99, 20260101, 1, 2, 3, 8, 5, 777, 123, 0, 6, 9];

/** 手工 GEN：真实山体（fillDesertMesa 的等价：直接写 mesaSurfaceY）+ 光栅化 + 补墩 */
async function genFootprint(seed = SEED) {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('cornerGuard');
  noteCornerGuardData(data);
  const geo = cornerGuardGeometry(data);
  clearCornerGuardCache();
  const bare = computeCornerGuardAnchor(seed);
  const anchor = {
    wx: bare.wx, wz: bare.wz,
    floorY: cornerGuardBaseY(bare.wx, bare.wz, seed, geo, bare.mesa),
    mesa: bare.mesa,
  };
  const cxLo = Math.floor((anchor.wx + CORNER_GUARD_LOCAL_MIN) / 16);
  const cxHi = Math.floor((anchor.wx + CORNER_GUARD_LOCAL_MAX) / 16);
  const czLo = Math.floor((anchor.wz + CORNER_GUARD_LOCAL_MIN) / 16);
  const czHi = Math.floor((anchor.wz + CORNER_GUARD_LOCAL_MAX) / 16);
  const cols = new Map();
  const stoneId = reg.idOf('stone');
  const sandId = reg.idOf('sand');
  for (let cx = cxLo; cx <= cxHi; cx++) {
    for (let cz = czLo; cz <= czHi; cz++) {
      const col = new ChunkColumn(cx, cz);
      // 山体等价：逐格写「顶面 y = mesaSurfaceY」+ 下方填 stone（与 fillDesertMesa 同口径）
      for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
        const wx = cx * 16 + lx, wz = cz * 16 + lz;
        const top = mesaSurfaceY(anchor.mesa.cx, anchor.mesa.cz, seed, wx, wz);
        col.blocks[blockIndex(lx, top, lz)] = sandId;
        for (let y = WORLD_MIN_Y + 1; y < top; y++) col.blocks[blockIndex(lx, y, lz)] = stoneId;
      }
      rasterizeStructure('cornerGuard', anchor.wx,
        anchor.floorY - (CORNER_GUARD_FLOOR_ROW - 1), anchor.wz,
        (wx, wy, wz, name, meta) => {
          const lx = wx - cx * 16, lz = wz - cz * 16;
          if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
          if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) return;
          const id = reg.idOf(name);
          if (id === undefined) return;
          col.blocks[blockIndex(lx, wy, lz)] = id;
          col.meta[blockIndex(lx, wy, lz)] = meta;
        }, col, reg, seed, false);
      fillCornerGuardPiers(col, anchor, seed, reg, data, anchor.mesa);
      cols.set(`${cx},${cz}`, col);
    }
  }
  return { reg, data, geo, anchor, cols };
}

test('corner-guard 几何: colMinNy 恒 1 / 256 列（纯派生，不依赖 seed）', async () => {
  const data = await loadStructure('cornerGuard');
  const geo = cornerGuardGeometry(data);
  assertEqual(geo.colMinNy.size, 256, '列数');
  for (const lo of geo.colMinNy.values()) assertEqual(lo, 1, 'colMinNy 恒 1');
  assertTrue(cornerGuardGeometry(data) === geo, '按产物对象缓存（红线 1：派生数据不立第二份）');
  assertEqual(geo.air.size, 0, '产物不含显式 air');
});

test('corner-guard 落点: 每个 seed 都落在恶地山顶内，且四角都在顶面里', () => {
  for (const seed of SEEDS) {
    clearCornerGuardCache();
    const mesa = computeDesertMesaAnchor(seed);
    const a = computeCornerGuardAnchor(seed);
    assertNotNull(mesa, `seed ${seed} 必须有恶地高山`);
    assertNotNull(a, `seed ${seed} 必须有角楼落点`);
    assertTrue(a.mesa.cx === mesa.cx && a.mesa.cz === mesa.cz, '角楼锚点挂在山锚点上');
    // 四角必须在顶面内（d ≤ rt(θ)）
    for (const lx of [CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX]) {
      for (const lz of [CORNER_GUARD_LOCAL_MIN, CORNER_GUARD_LOCAL_MAX]) {
        const X = a.wx + lx - mesa.cx, Z = a.wz + lz - mesa.cz;
        const d = Math.hypot(X, Z);
        const rt = mesaTopRadiusAt(seed, Math.atan2(Z, X));
        assertTrue(d <= rt, `seed ${seed} 角 (${lx},${lz}) 距山心 ${d.toFixed(2)} 必须 ≤ rt ${rt.toFixed(2)}`);
      }
    }
  }
});

test('corner-guard 落点: ☠️ 恒在 inMesaFootprint 内（所以不需要植被管理区）', () => {
  // 实测下界：inMesaFootprint 的最小半径 = min(rt) + STAIR_W + SLOPE = 52.77
  //           角楼离山心最远 = hypot(8,8) + MAX_SHIFT = 21.31
  let minReach = Infinity;
  for (const seed of SEEDS) {
    for (let i = 0; i < 720; i++) {
      const th = (i / 720) * Math.PI * 2;
      const r = mesaTopRadiusAt(seed, th) + MESA_STAIR_W + MESA_SLOPE;
      if (r < minReach) minReach = r;
    }
  }
  const maxDist = Math.hypot(CORNER_GUARD_LOCAL_MAX, CORNER_GUARD_LOCAL_MAX) + 10;
  assertTrue(maxDist < minReach,
    `☠️ 角楼最远 ${maxDist.toFixed(2)} 必须 < 山 footprint 最小半径 ${minReach.toFixed(2)}`
    + '（否则要补植被管理区）');
});

test('corner-guard 平台: ☠️ floorY = 占地内最高顶面 + 1（塔不被埋）', async () => {
  const data = await loadStructure('cornerGuard');
  const geo = cornerGuardGeometry(data);
  for (const seed of SEEDS) {
    clearCornerGuardCache();
    const a = computeCornerGuardAnchor(seed, geo);
    let maxTop = -Infinity, minTop = Infinity;
    for (const [ck] of geo.colMinNy) {
      const [px, pz] = ck.split(',').map(Number);
      const t = mesaSurfaceY(a.mesa.cx, a.mesa.cz, seed, a.wx + px, a.wz + pz);
      if (t > maxTop) maxTop = t;
      if (t < minTop) minTop = t;
    }
    assertEqual(a.floorY, maxTop + 1,
      `seed ${seed} ☠️ floorY 必须是最高顶面+1（顶面 ${minTop}~${maxTop}）`);
  }
});

test('corner-guard 地表权威: ☠️ 是 mesaSurfaceY 不是 nativeHeightOf（差 36 格）', () => {
  clearCornerGuardCache();
  const a = computeCornerGuardAnchor(SEED);
  for (let dz = CORNER_GUARD_LOCAL_MIN; dz <= CORNER_GUARD_LOCAL_MAX; dz += 3) {
    for (let dx = CORNER_GUARD_LOCAL_MIN; dx <= CORNER_GUARD_LOCAL_MAX; dx += 3) {
      const x = a.wx + dx, z = a.wz + dz;
      const top = cornerGuardSurfaceYAt(x, z, SEED, a.mesa);
      assertEqual(top, mesaSurfaceY(a.mesa.cx, a.mesa.cz, SEED, x, z),
        `(${x},${z}) 地表权威必须转调 mesaSurfaceY`);
      assertTrue(top - nativeHeightOf(x, z, SEED) >= 30,
        `(${x},${z}) 山顶地表必须比山脚自然地表高 ~36 格（用错会埋塔）`);
    }
  }
});

test('corner-guard 石墩: ☠️ 补墩后零露空列，且墩材质全是 stone_bricks', async () => {
  const { reg, geo, anchor, cols } = await genFootprint();
  const brickId = reg.idOf('stone_bricks');
  let floating = 0, wrongMat = 0, pierCells = 0;
  for (const [ck, minNy] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    const baseWy = anchor.floorY + (minNy - CORNER_GUARD_FLOOR_ROW);
    const top = mesaSurfaceY(anchor.mesa.cx, anchor.mesa.cz, SEED, wx, wz);
    for (let wy = baseWy - 1; wy > top; wy--) {
      const id = col.blocks[blockIndex(lx, wy, lz)];
      pierCells++;
      if (id === 0) floating++;
      else if (id !== brickId) wrongMat++;
    }
  }
  assertEqual(floating, 0, '☠️ 补墩后不得有露空格（写入前判会把正确实现判成 FAIL）');
  assertEqual(wrongMat, 0, '☠️ 墩材质必须是 stone_bricks（不是迷宫的 sand / 祭坛的 dirt）');
  assertTrue(pierCells > 0, `必须真的有需要墩的格（实得 ${pierCells}）`);
});

test('corner-guard 石墩: 塔基与山顶之间无空洞（玩家不会从缝里掉下去）', async () => {
  const { geo, anchor, cols } = await genFootprint();
  let gaps = 0;
  for (const [ck, minNy] of geo.colMinNy) {
    const [px, pz] = ck.split(',').map(Number);
    const wx = anchor.wx + px, wz = anchor.wz + pz;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    const baseWy = anchor.floorY + (minNy - CORNER_GUARD_FLOOR_ROW);
    const top = mesaSurfaceY(anchor.mesa.cx, anchor.mesa.cz, SEED, wx, wz);
    for (let wy = top + 1; wy < baseWy; wy++) {
      if (col.blocks[blockIndex(lx, wy, lz)] === 0) { gaps++; break; }
    }
  }
  assertEqual(gaps, 0, '☠️ 塔基到山顶之间必须逐格实心');
});

test('corner-guard 石墩: 永不覆盖产物格（塔不被糊掉）', async () => {
  const { reg, data, anchor, cols } = await genFootprint();
  let clobbered = 0;
  for (const b of data.blocks) {
    const wx = anchor.wx + b.x, wz = anchor.wz + b.z;
    const wy = anchor.floorY + (b.y - CORNER_GUARD_FLOOR_ROW);
    if (wy < WORLD_MIN_Y || wy >= WORLD_MAX_Y) continue;
    const col = cols.get(`${Math.floor(wx / 16)},${Math.floor(wz / 16)}`);
    const lx = wx - col.cx * 16, lz = wz - col.cz * 16;
    if (col.blocks[blockIndex(lx, wy, lz)] !== reg.idOf(b.type)) clobbered++;
  }
  assertEqual(clobbered, 0, '☠️ 墩逐格守 blocks[idx]===0 ⇒ 产物格必须逐格保真');
});

test('corner-guard 石墩: 缺 floorY / 空产物 / 缺 mesa 时安全早退（不抛）', async () => {
  const reg = await buildDefaultRegistry();
  const data = await loadStructure('cornerGuard');
  const col = new ChunkColumn(0, 0);
  const before = col.blocks.slice();
  fillCornerGuardPiers(col, { wx: 0, wz: 0, floorY: NaN }, SEED, reg, data, { cx: 0, cz: 0 });
  fillCornerGuardPiers(col, null, SEED, reg, data, { cx: 0, cz: 0 });
  fillCornerGuardPiers(col, { wx: 0, wz: 0, floorY: 10 }, SEED, reg, { blocks: [] }, { cx: 0, cz: 0 });
  assertEqual(col.blocks.join(','), before.join(','), '三种非法入参都不得写入任何格');
});

test('corner-guard 占地判据: 用真实本地区间 [−7,8]（不是 ±8）', () => {
  clearCornerGuardCache();
  const a = computeCornerGuardAnchor(SEED);
  assertTrue(inCornerGuardFootprint(a.wx, a.wz, [a]), '中心在占地内');
  assertTrue(inCornerGuardFootprint(a.wx + CORNER_GUARD_LOCAL_MAX, a.wz, [a]), '+x 边界内');
  assertTrue(inCornerGuardFootprint(a.wx + CORNER_GUARD_LOCAL_MIN, a.wz, [a]), '−x 边界内');
  assertTrue(!inCornerGuardFootprint(a.wx + CORNER_GUARD_LOCAL_MAX + 1, a.wz, [a]), '☠️ +9 不在占地内（±8 会误判）');
  assertTrue(!inCornerGuardFootprint(a.wx + CORNER_GUARD_LOCAL_MIN - 1, a.wz, [a]), '☠️ −8 不在占地内');
  assertEqual(inCornerGuardFootprint(a.wx, a.wz, null), false, 'null anchors 安全返回 false');
  assertEqual(inCornerGuardFootprint(a.wx, a.wz, [null]), false, '[null] 安全返回 false');
});

test('corner-guard 瞬移: ☠️ 落点在山顶平台上（不是山脚），y = mesaSurfaceY + 1', () => {
  assertEqual(CORNER_GUARD_TELEPORT_GAP, 2);
  for (const seed of SEEDS) {
    clearCornerGuardCache();
    const a = computeCornerGuardAnchor(seed);
    const p = cornerGuardTeleportPoint(seed);
    assertNotNull(p, `seed ${seed} 必须有落点`);
    assertEqual(p.x, a.wx, '落点 x 取中线');
    assertEqual(p.z, a.wz + CORNER_GUARD_LOCAL_MAX + CORNER_GUARD_TELEPORT_GAP,
      '落点在南缘外 2 格');
    assertEqual(p.y, mesaSurfaceY(a.mesa.cx, a.mesa.cz, seed, p.x, p.z) + 1,
      '☠️ y 必须转调山顶地表权威 +1（用 baseY 会悬空，用 nativeHeightOf 会掉进山里）');
    assertTrue(p.y - nativeHeightOf(p.x, p.z, seed) >= 30,
      `seed ${seed} 落点必须在山顶（比山脚高 ~36 格），实得 ${p.y}`);
  }
});

test('corner-guard 落点: 没有恶地高山的 seed 返回 null（不抛）', () => {
  clearCornerGuardCache();
  // 找一个真的没有山的 seed；若 16 个测试 seed 都有山，则这条只钉「不抛」
  let found = false;
  for (let seed = 1; seed < 400 && !found; seed++) {
    clearCornerGuardCache();
    if (computeDesertMesaAnchor(seed) === null) {
      found = true;
      assertEqual(computeCornerGuardAnchor(seed), null, `seed ${seed} 无山 ⇒ 无角楼`);
      assertEqual(cornerGuardTeleportPoint(seed), null, `seed ${seed} 无山 ⇒ 无落点`);
    }
  }
  assertTrue(true, '未找到无山 seed 时本条只钉「不抛」');
});

test('corner-guard region 裁剪: 占地跨 region 时两侧都携带', () => {
  clearCornerGuardCache();
  const a = computeCornerGuardAnchor(SEED);
  // 手工造一个跨 region 边界的锚点
  const b = { ...a, wx: 400 + 5, wz: 400 + 5 };
  assertTrue(cornerGuardOverlapsRegion(b, 1, 1), '锚点所在 region 携带');
  assertTrue(cornerGuardOverlapsRegion(b, 0, 1), '☠️ 占地伸进 −x 邻区 ⇒ 邻区也要携带');
  assertTrue(cornerGuardOverlapsRegion(b, 1, 0), '☠️ 占地伸进 −z 邻区 ⇒ 邻区也要携带');
  assertTrue(!cornerGuardOverlapsRegion(b, 2, 1), '不相关的 region 不携带');
  assertEqual(cornerGuardOverlapsRegion(null, 0, 0), false, 'null 安全返回 false');
});
