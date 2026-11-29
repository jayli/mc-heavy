// src/tests/test-desert-camp-terrain.js — 沙漠兵营台地整形（P3 Task 2，Tier 1）
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §3.4 / §2.11
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-site.md Task 2
//
// 钉的静默失效（都是既有整形代码踩过的真坑）：
//   ① 不向下填实 ⇒ 玩家挖开地面掉进 carveCaves 的洞（fillShallowTarnBasin 记的实测坑）；
//   ② 天然水不换成石头 ⇒ 「湖底下面还有一层水」（同上，实测 492 列）；
//   ③ 缓坡带把地表材质刷成草 ⇒ 沙漠里冒出一圈绿（v2.15 实测坑）；
//   ④ 整形区外被改动 ⇒ 影响无关地形（性能 + 正确性）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  desertCampSurfaceYAt, desertCampSurfaceBlock, fillDesertCampPlateau, inDesertCampPlateau,
} from '../gen/structures/desert-camp-terrain.js';
import { DESERT_CAMP_HALF, DESERT_CAMP_SLOPE, DESERT_CAMP_RIM } from '../gen/structures/desert-camp-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { blockIndex, SEA_Y, WORLD_MIN_Y, WORLD_MAX_Y } from '../voxel/constants.js';
import { generateHeight } from '../gen/terrain.js';

const REG = createRegistry();
for (const b of BLOCKS) REG.register(b.name, b);
REG.freeze();

const SEED = 12345;
const ANCHOR = Object.freeze({ wx: 0, wz: 0, floorY: 4, span: 5 });
const OUTER = DESERT_CAMP_HALF + DESERT_CAMP_SLOPE;

/** 造一个「按自然地形填过」的 column（模拟 fillColumn 之后、carveCaves 之前的状态） */
function mkColumn(cx, cz, { caves = false, water = false } = {}) {
  const col = new ChunkColumn(cx, cz);
  const sandId = REG.idOf('sand');
  const dirtId = REG.idOf('dirt');
  const waterId = REG.idOf('water');
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = cx * 16 + lx, wz = cz * 16 + lz;
      const h = generateHeight(wx, wz, SEED);
      for (let y = WORLD_MIN_Y + 1; y <= h; y++) {
        col.blocks[blockIndex(lx, y, lz)] = y === h ? sandId : dirtId;
      }
      if (water) {
        for (let y = WORLD_MIN_Y + 1; y <= SEA_Y; y++) {
          if (col.blocks[blockIndex(lx, y, lz)] === 0) col.blocks[blockIndex(lx, y, lz)] = waterId;
        }
      }
      // 模拟洞穴：在地下挖一段空气
      if (caves) {
        for (let y = WORLD_MIN_Y + 2; y <= WORLD_MIN_Y + 6; y++) {
          col.blocks[blockIndex(lx, y, lz)] = 0;
        }
      }
    }
  }
  return col;
}

// ==================== 目标高度 ====================

test('desert-camp terrain: 内圈 targetY 恒等 anchor.floorY', () => {
  for (const [dx, dz] of [[0, 0], [10, -10], [DESERT_CAMP_HALF, 0], [-DESERT_CAMP_HALF, DESERT_CAMP_HALF]]) {
    assertEqual(desertCampSurfaceYAt(dx, dz, ANCHOR, SEED), ANCHOR.floorY,
      `(${dx},${dz}) 内圈应恒 ${ANCHOR.floorY}`);
  }
});

test('desert-camp terrain: 缓坡带单调过渡到自然高度', () => {
  // 沿 +X 轴从 HALF 走到 OUTER，targetY 应从 floorY 单调趋向自然高度
  const nat = generateHeight(OUTER + 1, 0, SEED);
  let prev = desertCampSurfaceYAt(DESERT_CAMP_HALF, 0, ANCHOR, SEED);
  assertEqual(prev, ANCHOR.floorY, '缓坡起点应是 floorY');
  const last = desertCampSurfaceYAt(OUTER, 0, ANCHOR, SEED);
  // 终点应接近自然高度（线性过渡的末端）
  assertTrue(Math.abs(last - nat) <= 2, `缓坡末端 ${last} 应接近自然高度 ${nat}`);
  // 单调性（自然高度更高时递增，更低时递减）
  const dir = nat >= ANCHOR.floorY ? 1 : -1;
  for (let d = DESERT_CAMP_HALF + 1; d <= OUTER; d++) {
    const y = desertCampSurfaceYAt(d, 0, ANCHOR, SEED);
    assertTrue(dir > 0 ? y >= prev : y <= prev, `d=${d} 单调性破了：${prev} → ${y}`);
    prev = y;
  }
});

test('desert-camp terrain: inDesertCampPlateau 边界（含 OUTER，外一格 false）', () => {
  assertTrue(inDesertCampPlateau(0, 0, ANCHOR), '中心在内');
  assertTrue(inDesertCampPlateau(OUTER, 0, ANCHOR), 'OUTER 边界在内');
  assertTrue(inDesertCampPlateau(OUTER, OUTER, ANCHOR), '方角在内（方形不是圆形）');
  assertTrue(!inDesertCampPlateau(OUTER + 1, 0, ANCHOR), '外一格必须在外');
  assertTrue(!inDesertCampPlateau(0, OUTER + 1, ANCHOR), 'z 外一格必须在外');
});

// ==================== 地表材质 ====================

test('desert-camp terrain: 内圈铺 chiseled_sandstone，边缘 RIM 圈 cut_sandstone', () => {
  assertEqual(desertCampSurfaceBlock(0, 0, ANCHOR), 'chiseled_sandstone', '中心是雕花砂岩');
  // 轮廓带是 d ∈ (HALF-RIM, HALF]，故取 HALF-RIM+1（HALF-RIM 那一格仍属内圈）
  assertEqual(desertCampSurfaceBlock(DESERT_CAMP_HALF - DESERT_CAMP_RIM + 1, 0, ANCHOR),
    'cut_sandstone', '边缘轮廓带是切制砂岩');
  assertEqual(desertCampSurfaceBlock(DESERT_CAMP_HALF - DESERT_CAMP_RIM, 0, ANCHOR),
    'chiseled_sandstone', '轮廓带内侧一格仍是雕花');
  assertEqual(desertCampSurfaceBlock(DESERT_CAMP_HALF, 0, ANCHOR),
    'cut_sandstone', '占地边缘也是轮廓带');
});

test('desert-camp terrain: 缓坡带保持 sand（不刷成草 —— v2.15 实测坑）', () => {
  for (let d = DESERT_CAMP_HALF + 1; d <= OUTER; d++) {
    assertEqual(desertCampSurfaceBlock(d, 0, ANCHOR), 'sand', `缓坡 d=${d} 必须是 sand`);
    assertEqual(desertCampSurfaceBlock(0, -d, ANCHOR), 'sand', `缓坡 z=-${d} 必须是 sand`);
  }
});

// ==================== 整形三步 ====================

test('desert-camp terrain: targetY 以上全部清空', () => {
  const col = mkColumn(0, 0);
  fillDesertCampPlateau(col, ANCHOR, SEED, REG);
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      const wx = lx, wz = lz;
      if (!inDesertCampPlateau(wx, wz, ANCHOR)) continue;
      const ty = desertCampSurfaceYAt(wx, wz, ANCHOR, SEED);
      for (let y = ty + 1; y < WORLD_MAX_Y; y++) {
        assertEqual(col.blocks[blockIndex(lx, y, lz)], 0, `(${wx},${wz}) y=${y} 应被清空`);
      }
    }
  }
});

test('desert-camp terrain: targetY 以下无空气（防掉进洞穴）', () => {
  const col = mkColumn(0, 0, { caves: true });
  fillDesertCampPlateau(col, ANCHOR, SEED, REG);
  let holes = 0;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      if (!inDesertCampPlateau(lx, lz, ANCHOR)) continue;
      const ty = desertCampSurfaceYAt(lx, lz, ANCHOR, SEED);
      for (let y = WORLD_MIN_Y + 1; y < ty; y++) {
        if (col.blocks[blockIndex(lx, y, lz)] === 0) holes++;
      }
    }
  }
  assertEqual(holes, 0, '整形区内 targetY 以下不得有空气（玩家会掉进洞穴）');
});

test('desert-camp terrain: targetY 以下无天然水（也要换成石头）', () => {
  const lowAnchor = Object.freeze({ wx: 0, wz: 0, floorY: SEA_Y + 3, span: 5 });
  const col = mkColumn(0, 0);
  const waterId = REG.idOf('water');
  // ⚠️ **必须显式塞水**：本仓 (0,0) 的自然高度 5 > SEA_Y=-2，
  //    mkColumn 的填水循环（只填 h 以下的空格）**一格也不会写**
  //    ⇒ 不显式塞的话本判据恒真（零判别力，实测踩过）。
  //    真实场景里水是 carveCaves 挖穿含水层或地形低洼带来的，这里直接模拟。
  let seeded = 0;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      for (let y = WORLD_MIN_Y + 2; y <= WORLD_MIN_Y + 5; y++) {
        col.blocks[blockIndex(lx, y, lz)] = waterId;
        seeded++;
      }
    }
  }
  assertTrue(seeded > 0, '夹具必须真的塞了水（否则本用例无判别力）');
  fillDesertCampPlateau(col, lowAnchor, SEED, REG);
  let left = 0;
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      if (!inDesertCampPlateau(lx, lz, lowAnchor)) continue;
      const ty = desertCampSurfaceYAt(lx, lz, lowAnchor, SEED);
      for (let y = WORLD_MIN_Y + 1; y < ty; y++) {
        if (col.blocks[blockIndex(lx, y, lz)] === waterId) left++;
      }
    }
  }
  assertEqual(left, 0, '整形区内 targetY 以下不得留天然水（否则地面下还有一层水）');
});

test('desert-camp terrain: 地表格恰好是 surfaceBlock 指定的方块', () => {
  const col = mkColumn(0, 0);
  fillDesertCampPlateau(col, ANCHOR, SEED, REG);
  for (let lx = 0; lx < 16; lx++) {
    for (let lz = 0; lz < 16; lz++) {
      if (!inDesertCampPlateau(lx, lz, ANCHOR)) continue;
      const ty = desertCampSurfaceYAt(lx, lz, ANCHOR, SEED);
      const want = REG.idOf(desertCampSurfaceBlock(lx, lz, ANCHOR));
      assertEqual(col.blocks[blockIndex(lx, ty, lz)], want, `(${lx},${lz}) 地表材质错`);
    }
  }
});

test('desert-camp terrain: 整形区外一格都不碰（零改动）', () => {
  // 取一个远离营地的 column（anchor 在 0,0，OUTER=53 ⇒ column cx=10 完全在外）
  const col = mkColumn(10, 10);
  const before = Uint16Array.from(col.blocks);
  fillDesertCampPlateau(col, ANCHOR, SEED, REG);
  let diff = 0;
  for (let i = 0; i < before.length; i++) if (before[i] !== col.blocks[i]) diff++;
  assertEqual(diff, 0, '整形区外的 column 必须逐字节不变');
});