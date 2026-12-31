// src/tests/test-idle-save-flush.js — 静默分帧刷写（2026-12-31-idle-save-flush-design）
// Node 可跑：fake db 模拟 IndexedDB 事务（oncomplete 走 microtask），不碰真库。
// 契约：静默 ≥3s 才写 / 每帧 ≤2 列 / 恢复编辑让路 / 失败保留脏标记 / flushNow 与 cancel 复位游标 / 卸载列跳过。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { WORLD_MIN_Y } from '../voxel/constants.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { Persistence, IDLE_FLUSH_DELAY_MS, IDLE_FLUSH_COLUMNS_PER_TICK } from '../save/persistence.js';

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** fake db：put 记录调用；oncomplete 下一 microtask 触发。failKeys 里的列 put 同步 throw。 */
function makeFakeDb(calls, { failKeys = new Set(), rejectKeys = new Set() } = {}) {
  return {
    transaction(store, mode) {
      let putValue = null;
      const tx = {
        objectStore() {
          return {
            put(v) {
              if (failKeys.has(v.columnKey)) throw new Error('fake put failure');
              putValue = v;
              calls.push(v);
            },
          };
        },
        set oncomplete(fn) {
          queueMicrotask(() => {
            if (putValue && rejectKeys.has(putValue.columnKey)) {
              if (tx.onerror) tx.onerror();
            } else fn();
          });
        },
        set onerror(fn) { tx._onerror = fn; },
        get onerror() { return tx._onerror; },
      };
      return tx;
    },
  };
}

function makeWorldWithDirtyColumns(n) {
  const world = new WorldData(makeRegistry());
  const cols = [];
  for (let i = 0; i < n; i++) {
    const col = new ChunkColumn(i, 0);
    col.state = 'ready';
    world.add(col);
    col.set(1, WORLD_MIN_Y + 5, 1, 5);
    cols.push(col);
  }
  return { world, cols };
}

function makePersistence(calls, opts) {
  const p = new Persistence();
  p.db = makeFakeDb(calls, opts);
  return p;
}

const drain = () => new Promise((r) => setTimeout(r, 0));

test('常量：静默 3s、每帧 2 列（用户拍板值）', () => {
  assertEqual(IDLE_FLUSH_DELAY_MS, 3000);
  assertEqual(IDLE_FLUSH_COLUMNS_PER_TICK, 2);
});

test('静默 3s 后才写：2999ms 零事务、3000ms 开写', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const { world, cols } = makeWorldWithDirtyColumns(1);
  const t0 = cols[0].lastEditAt;
  p.tickIdleFlush(world, t0 + 2999);
  await drain();
  assertEqual(calls.length, 0, '施工中不写');
  p.tickIdleFlush(world, t0 + 3000);
  await drain();
  assertEqual(calls.length, 1, '静默到期开写');
  assertEqual(cols[0].saveDirty, false, '写成功清脏标记');
});

test('无脏列零事务', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const world = new WorldData(makeRegistry());
  const col = new ChunkColumn(0, 0); col.state = 'ready'; world.add(col);
  p.tickIdleFlush(world, 100000);
  await drain();
  assertEqual(calls.length, 0);
});

test('每帧最多 2 列：5 脏列按 2/2/1/0 写完', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const { world, cols } = makeWorldWithDirtyColumns(5);
  const now = Math.max(...cols.map((c) => c.lastEditAt)) + 3000;
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 2);
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 4);
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 5);
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 5, '写完一轮后零写入');
  assertTrue(cols.every((c) => c.saveDirty === false));
});

test('施工中恢复编辑立即让路：已写 2 列后第 3 列再编辑 → 下一 tick 零写入', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const { world, cols } = makeWorldWithDirtyColumns(5);
  const now = Math.max(...cols.map((c) => c.lastEditAt)) + 3000;
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 2);
  cols[2].set(2, WORLD_MIN_Y + 5, 2, 6); // 玩家恢复编辑
  p.tickIdleFlush(world, cols[2].lastEditAt + 16); await drain();
  assertEqual(calls.length, 2, '恢复编辑当帧让路');
  // 再次静默后从剩余脏列继续
  const later = cols[2].lastEditAt + 3000;
  p.tickIdleFlush(world, later); await drain();
  p.tickIdleFlush(world, later); await drain();
  assertEqual(calls.length, 5, '静默后剩余 3 列写完');
});

test('写失败保留脏标记：同步 throw 与异步 reject 都不中断其余列', async () => {
  const calls = [];
  const { world, cols } = makeWorldWithDirtyColumns(3);
  const p = makePersistence(calls, {
    failKeys: new Set([`${cols[0].cx},${cols[0].cz}`]),
    rejectKeys: new Set([`${cols[1].cx},${cols[1].cz}`]),
  });
  const now = Math.max(...cols.map((c) => c.lastEditAt)) + 3000;
  p.tickIdleFlush(world, now); await drain();
  assertEqual(cols[0].saveDirty, true, '同步 throw 保留脏标记');
  assertEqual(cols[1].saveDirty, true, '异步 reject 保留脏标记');
  p.tickIdleFlush(world, now); await drain();
  assertEqual(cols[2].saveDirty, false, '第 3 列不受前两列失败影响');
  assertEqual(calls.filter((c) => c.columnKey === '2,0').length, 1);
});

test('flushNow 复位分片游标并全量写（契约不变）', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const { world, cols } = makeWorldWithDirtyColumns(5);
  const now = Math.max(...cols.map((c) => c.lastEditAt)) + 3000;
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 2);
  await p.flushNow(world);
  assertEqual(calls.length, 7, '2（分片）+ 5（全量）');
  assertTrue(cols.every((c) => c.saveDirty === false));
  p.tickIdleFlush(world, now + 100); await drain();
  assertEqual(calls.length, 7, 'flushNow 后无脏列可写');
});

test('cancelPendingFlush 作废分片：游标清零重新起算', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const { world, cols } = makeWorldWithDirtyColumns(5);
  const now = Math.max(...cols.map((c) => c.lastEditAt)) + 3000;
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 2);
  p.cancelPendingFlush();
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 4, 'cancel 后从头再写 2 列（游标已复位）');
});

test('在途事务未 settle 时 cancel + 清档：旧 edits 不得写回刚清空的 store', async () => {
  // 复现清档竞态：分片已 put（事务在飞）→ cancelPendingFlush + edits.clear + clearAllEdits
  // → 事务此后才 oncomplete。saveColumnEdits 在 put 前已写 editsCache ⇒ 预热源残留旧行。
  const calls = [];
  const pendingTxs = [];
  const p = new Persistence();
  p.db = {
    transaction() {
      const tx = {
        objectStore() { return { put(v) { calls.push(v); } }; },
        set oncomplete(fn) { pendingTxs.push(fn); }, // 不自动 settle，由测试逐个放行
        set onerror(fn) { tx._onerror = fn; },
        get onerror() { return tx._onerror; },
      };
      return tx;
    },
  };
  const { world, cols } = makeWorldWithDirtyColumns(1);
  const now = cols[0].lastEditAt + 3000;
  p.tickIdleFlush(world, now); // put 已发生，事务在飞（缓存写入在 settle 时）
  assertEqual(calls.length, 1);
  assertEqual(p.editsCache.size, 0, '前提：事务未 settle，缓存尚未写入');
  // 清档三步（_discardEdits 同口径）
  p.cancelPendingFlush();
  for (const [, col] of world.columns) { col.edits.clear(); col.saveDirty = false; }
  p.editsCache.clear(); // clearAllEdits 的内存侧效果
  // 清档后新世界写入同 key 的新行（直接 set 缓存，模拟 importProgress 已落库）
  p.editsCache.set('0,0', [{ index: 99, id: 9, meta: 0 }]);
  for (const fn of pendingTxs) fn(); // 旧世界的在途事务此刻才 settle
  await drain();
  assertEqual(p.editsCache.get('0,0')[0].index, 99, '旧世界在途事务不得把旧行写回新世界的预热缓存');
});

test('卸载列跳过：分片间隙 world.remove 的列不写', async () => {
  const calls = [];
  const p = makePersistence(calls);
  const { world, cols } = makeWorldWithDirtyColumns(3);
  const now = Math.max(...cols.map((c) => c.lastEditAt)) + 3000;
  world.remove('1,0'); // 第 2 列卸载
  p.tickIdleFlush(world, now); await drain();
  p.tickIdleFlush(world, now); await drain();
  assertEqual(calls.length, 2);
  assertTrue(calls.every((c) => c.columnKey !== '1,0'), '卸载列不写');
});