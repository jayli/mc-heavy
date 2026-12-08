// test-scheduler-dispatch.js — mesh 派发双闸门 + 空 section 剪枝（issue #5 修正版）
//
// ① 时间预算优先 + 个数上限兜底（照 _processUploadQueue 同口径）
// ② 位图为 0 的 section 不入队、不下发（省掉 getSectionView + IPC）
// ③ 打点只在有派发的帧出现（无条件 push 会让 p95 判据被 68% 的零样本压成恒真）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { Scheduler } from '../core/scheduler.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { BudgetConfig } from '../core/budget.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { WORLD_MIN_Y, blockIndex } from '../voxel/constants.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 记录调用的假池；形状与真实 WorkerPool 一致（`{id, promise}`，不是裸 promise） */
function makePool() {
  const calls = [];
  return {
    calls,
    pool: {
      call(method, payload) {
        let resolve;
        const promise = new Promise((r) => { resolve = r; });
        calls.push({ method, payload, resolve });
        return { id: calls.length, promise };
      },
      cancel() {},
      broadcast() {},
    },
  };
}

/** 参照实现（逐 u16），与 `scanNonEmptySections` 互为独立口径 */
function scanOf(blocks) {
  const out = new Uint8Array(8);
  for (let sy = 0; sy < 8; sy++) {
    for (let i = sy * 4096; i < (sy + 1) * 4096; i++) {
      if (blocks[i] !== 0) { out[sy] = 1; break; }
    }
  }
  return out;
}

/** 3×3 全就绪世界；`fill(cx,cz,sy)` 返回 true 则往该 section 放一格石头 */
function buildWorld(reg, fill = () => true) {
  const world = new WorldData(reg);
  const stone = reg.idOf('stone');
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      for (let sy = 0; sy < 8; sy++) {
        if (fill(cx, cz, sy)) col.blocks[blockIndex(8, WORLD_MIN_Y + sy * 16 + 8, 8)] = stone;
      }
      col.nonEmptySections.set(scanOf(col.blocks));
      col.state = 'ready';
      world.add(col);
    }
  }
  return world;
}

/** 只保留这一个 section 的队列（清掉 _handleColumnReady 带来的其余项） */
function onlySection(scheduler, cx, sy, cz) {
  scheduler._meshQueue.length = 0;
  scheduler._meshQueuedSet.clear();
  scheduler._meshQueue.push({ cx, sy, cz });
  scheduler._meshQueuedSet.add(`${cx},${sy},${cz}`);
}

test('派发：队列非空时即使时间预算为 0 也至少派发 1 个（do/while 语义）', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg);
  const { pool } = makePool();
  const budget = new BudgetConfig({ profile: 'low' });
  budget.meshDispatchBudgetMs = 0; // 预算立即耗尽
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8, budget,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  scheduler._handleColumnReady(world.getColumn(0, 0));
  onlySection(scheduler, 0, 2, 0);
  let sent = 0;
  scheduler._sendMeshTask = function () { sent++; };
  scheduler.update(0, 0);
  assertTrue(sent >= 1,
    `预算为 0 时仍必须派发 1 个（实际 ${sent}）—— 否则极慢机器上 _meshQueue 永不收敛`);
});

test('派发：单帧派发数 ≤ meshDispatchPerFrame（个数上限仍生效）', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg);
  const { pool } = makePool();
  const budget = new BudgetConfig({ profile: 'high' });
  budget.meshDispatchBudgetMs = 1e9; // 时间预算放开，只让个数上限生效
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8, budget,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) scheduler._handleColumnReady(world.getColumn(cx, cz));
  }
  let sent = 0;
  scheduler._sendMeshTask = function () { sent++; };
  scheduler.update(0, 0);
  assertTrue(sent > 0, '前置：队列非空');
  assertTrue(sent <= 64, `单帧派发数必须 ≤ meshDispatchPerFrame=64（实际 ${sent}）`);
});

test('派发：_handleColumnReady 不把位图为 0 的 section 入队', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg, (cx, cz, sy) => sy === 2); // 只填 sy=2
  const { pool } = makePool();
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  scheduler._handleColumnReady(world.getColumn(0, 0));
  const queued = scheduler._meshQueue.map((q) => q.sy).sort();
  assertEqual(queued.join(','), '2',
    `位图为 0 的 section 不得入队（实际入队 sy=[${queued.join(',')}]）`);
});

test('派发：_sendMeshTask 对位图为 0 的 section 早退，且不进 _meshedSections', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg, (cx, cz, sy) => sy === 2);
  const { pool, calls } = makePool();
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  scheduler._sendMeshTask(0, 0, 0); // sy=0 位图为 0
  assertEqual(calls.length, 0, '空 section 不得下发 worker（省掉 getSectionView + IPC）');
  assertTrue(!scheduler._meshedSections.has('0,0,0'),
    '早退**不得**进 _meshedSections（该集合语义是「至少上传过一次」）');
  scheduler._sendMeshTask(0, 2, 0); // sy=2 位图为 1
  assertEqual(calls.length, 1, '非空 section 必须正常下发');
});

test('派发：_processUploadQueue 行为逐位不变（回归）', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg);
  const { pool } = makePool();
  const uploads = [];
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8,
    renderWorld: { uploadSection: (...a) => uploads.push(a), removeColumn() {} } });
  const empty = () => ({
    positions: new Float32Array(0).buffer, uvs: new Float32Array(0).buffer,
    packed: new Uint32Array(0).buffer, indices: new Uint32Array(0).buffer,
    vertexCount: 0, indexCount: 0,
  });
  const col = world.getColumn(0, 0);
  col.version = 6;
  scheduler._onMeshResult('0,2,0', {
    cx: 0, sy: 2, cz: 0, version: 6,
    channels: { opaque: empty(), cutout: empty(), transparent: empty() }, stats: null,
  });
  scheduler._processUploadQueue();
  assertEqual(uploads.length, 3, '三个通道各上传一次（既有语义）');
  assertTrue(scheduler._meshedSections.has('0,2,0'), '上传后进 _meshedSections（既有语义）');
});

test('打点：dispatch-ms 只在有派发的帧出现（无条件 push 会让 p95 判据恒真）', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg);
  const { pool } = makePool();
  const marks = [];
  const perf = { mark: (n, v) => marks.push([n, v]) };
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8, perf,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  scheduler.update(0, 0); // 队列空 → 0 派发
  assertTrue(!marks.some(([n]) => n === 'dispatch-ms'),
    '0 派发的帧不得打点（68% 的帧属此类，会把 p95 压成恒真）');
  scheduler._handleColumnReady(world.getColumn(0, 0));
  scheduler.update(0, 0); // 队列非空 → 有派发
  assertTrue(marks.some(([n]) => n === 'dispatch-ms'), '有派发的帧必须打点');
});
