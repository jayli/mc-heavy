// test-nonempty-sections.js — 非空 section 位图 + 扫描函数（issue #5 修正版）
//
// 位图是**派生标记**：只用于跳过零收益的 mesh 派发，不参与任何渲染/玩法判据。
// ⚠️ 四个写入口必须全覆盖 —— 漏一个 = 往原本空的 section 写方块永远画不出来
// （`set` / `applyEdits` / `restoreEdits` / `WorldData.setBlocks`）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { ChunkColumn, scanNonEmptySections } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { SECTIONS_PER_COLUMN, BLOCKS_PER_COLUMN, WORLD_MIN_Y, blockIndex } from '../voxel/constants.js';

/** 按 section 索引派生期望位图串（SECTIONS_PER_COLUMN 派生；勿写死 8 位字面量） */
function maskOf(indices) {
  return Array.from({ length: SECTIONS_PER_COLUMN }, (_, i) => (indices.includes(i) ? '1' : '0')).join('');
}

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 参照实现：逐 section 逐 u16 扫（判据的独立第二口径） */
function referenceScan(blocks) {
  const out = new Uint8Array(SECTIONS_PER_COLUMN);
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) {
    for (let i = sy * 4096; i < (sy + 1) * 4096; i++) {
      if (blocks[i] !== 0) { out[sy] = 1; break; }
    }
  }
  return out;
}

test('scanNonEmptySections: 全空 column → 全 0', () => {
  const blocks = new Uint16Array(BLOCKS_PER_COLUMN);
  assertEqual([...scanNonEmptySections(blocks)].join(''), '0'.repeat(SECTIONS_PER_COLUMN), '全空必须全 0');
});

test('scanNonEmptySections: 全实心 column → 全 1', () => {
  const blocks = new Uint16Array(BLOCKS_PER_COLUMN).fill(7);
  assertEqual([...scanNonEmptySections(blocks)].join(''), '1'.repeat(SECTIONS_PER_COLUMN), '全实心必须全 1');
});

test('scanNonEmptySections: 与逐 u16 参照实现逐位一致（首格 / 末格 / 每 section 各一格）', () => {
  // 每 section 的第一格与最后一格各放一个方块（u32 视图跨格边界的判据）
  const both = new Uint16Array(BLOCKS_PER_COLUMN);
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) {
    both[sy * 4096] = 1;
    both[(sy + 1) * 4096 - 1] = 1;
  }
  assertEqual([...scanNonEmptySections(both)].join(''), [...referenceScan(both)].join(''),
    'u32 视图与逐 u16 必须逐位一致（首+末格）');
  // 只放首格：u32 视图的每个字只有低 16 位非零 —— 必须仍判非空
  const onlyFirst = new Uint16Array(BLOCKS_PER_COLUMN);
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) onlyFirst[sy * 4096] = 1;
  assertEqual([...scanNonEmptySections(onlyFirst)].join(''), [...referenceScan(onlyFirst)].join(''),
    '只放每 section 首格也必须一致');
  // 只放末格：只有高 16 位非零
  const onlyLast = new Uint16Array(BLOCKS_PER_COLUMN);
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) onlyLast[(sy + 1) * 4096 - 1] = 1;
  assertEqual([...scanNonEmptySections(onlyLast)].join(''), [...referenceScan(onlyLast)].join(''),
    '只放每 section 末格也必须一致');
});

test('scanNonEmptySections: 未 4 字节对齐的 subarray 抛错（防将来误用）', () => {
  const buf = new ArrayBuffer(BLOCKS_PER_COLUMN * 2 + 2);
  const odd = new Uint16Array(buf, 2, BLOCKS_PER_COLUMN); // byteOffset = 2 → 未对齐
  let threw = false;
  try { scanNonEmptySections(odd); } catch { threw = true; }
  assertTrue(threw, '未 4 字节对齐必须抛错（否则 Uint32Array 视图抛 RangeError，来源难辨）');
});

test('ChunkColumn: nonEmptySections 构造时全 0 且长度 = SECTIONS_PER_COLUMN', () => {
  const col = new ChunkColumn(0, 0);
  assertEqual(col.nonEmptySections.length, SECTIONS_PER_COLUMN, '长度必须是 section 数');
  assertEqual([...col.nonEmptySections].join(''), '0'.repeat(SECTIONS_PER_COLUMN), '构造时全 0');
});

test('ChunkColumn.set(): 置位图对应 section（y 跨 section 边界都要对）', () => {
  const col = new ChunkColumn(0, 0);
  col.set(5, WORLD_MIN_Y + 0, 5, 1);    // sy=0
  col.set(5, WORLD_MIN_Y + 16, 5, 1);   // sy=1
  col.set(5, WORLD_MIN_Y + 127, 5, 1);  // sy=7（最后一格）
  assertEqual([...col.nonEmptySections].join(''), maskOf([0, 1, 7]),
    `set() 必须置位图（实际 ${[...col.nonEmptySections].join('')}）`);
});

test('ChunkColumn.restoreEdits(): 置位图，且不 bump version / 不置脏', () => {
  const col = new ChunkColumn(0, 0);
  col.restoreEdits([
    { index: blockIndex(3, WORLD_MIN_Y + 20, 3), id: 7, meta: 0 },
    { index: blockIndex(3, WORLD_MIN_Y + 100, 3), id: 7, meta: 0 },
  ]);
  assertEqual([...col.nonEmptySections].join(''), maskOf([1, 6]),
    'restoreEdits 必须置位图（y=+20 → sy=1，y=+100 → sy=6）');
  assertEqual(col.version, 0, 'restoreEdits 不得 bump version（既有断言 test-chunk-column.js:53）');
  assertEqual(col.takeDirty().length, 0, 'restoreEdits 不得置脏');
});

test('ChunkColumn.applyEdits(): 置位图', () => {
  const col = new ChunkColumn(0, 0);
  col.applyEdits([{ index: blockIndex(3, WORLD_MIN_Y + 33, 3), id: 7, meta: 1 }]);
  assertEqual([...col.nonEmptySections].join(''), maskOf([2]), 'applyEdits 必须置位图');
});

test('WorldData.setBlocks(): 置位图（issue #5 漏掉的写入口 —— 漏了则空 section 永远画不出来）', () => {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const col = new ChunkColumn(0, 0);
  col.state = 'ready';
  world.add(col);
  const stone = reg.idOf('stone');
  // 往一个**原本全空**的 section 写 11 格（炮塔放置的真实形状）
  const changes = [];
  for (let y = WORLD_MIN_Y + 40; y <= WORLD_MIN_Y + 50; y++) {
    changes.push({ x: 5, y, z: 5, id: stone });
  }
  const report = world.setBlocks(changes);
  assertEqual(report.changes.length, 11, '前置：11 格全部写入');
  assertEqual(col.nonEmptySections[2], 1,
    `setBlocks 必须置位图（sy=2 实得 ${col.nonEmptySections[2]}）——` +
    '漏了这条，位图为 0 的 section 会被 _sendMeshTask 早退，方块永远画不出来');
});
