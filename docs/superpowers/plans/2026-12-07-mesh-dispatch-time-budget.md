# mesh 派发时间预算 + 空 section 剪枝 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `scheduler.update` 的 mesh 派发闸门从「只有个数」改成「时间预算优先 + 个数兜底」，并用 GEN 回包携带的 8 字节非空位图跳过零几何 section 的 `getSectionView` + IPC（实测剪掉 44~47%）。消除派发段单帧突发把 60Hz 的 16.7ms 帧预算打穿。

**Architecture:** 判据单一权威 —— 非空位图由 GEN 产出（worker 本来就扫过整个 column），主线程只消费，不新增第二份体素缓存（红线 1）。闸门放在成本真正发生的那一点（`_sendMeshTask` 的调用循环），不另加一层调度。扫描函数是纯函数，Worker / 主线程 / 单测三处共用一份（红线 8）。

**Tech Stack:** 原生 ES module + three r185.1（WebGPU）；单测 = 自研 runner（`src/tests/`），E2E = Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-mesh-dispatch-time-budget-design.md`

**来源:** GitHub issue [#5](https://github.com/jayli/mc-heavy/issues/5)。**issue 原文已被订正 6 处**（spec §3），实施时以 spec 为准，**不要照 issue 原文做**。

## Global Constraints

- **不改冻结值**：`meshDispatchPerFrame`（64/128）· `meshUploadBudgetMs`（3/6）· `CAPACITY` · 任何渲染/玩法参数。被 `src/tests/test-budget.js`（4 处）与 `tests/m3-budget.spec.mjs:31,55` 逐字钉住。
- **不动 `_processUploadQueue` 的语义**（只加回归断言 T1⑤）。
- **位图必须覆盖全部四个写入口**（`ChunkColumn.set` / `applyEdits` / `restoreEdits` / **`WorldData.setBlocks`**）。漏一个 = 往原本空的 section 写方块永远画不出来（spec §3.2）。
- **位图不实现降级**：变空后仍为 1，代价只是多派发一次零几何。
- **早退不加 `_meshedSections`**（spec §3.6）：该集合语义是「至少上传过一次」，唯一消费方 `_handleColumnReady:552`。
- **打点必须条件化**（`dispatched > 0`）：无条件 push 会让 T4 的 p95 判据被 68% 的零样本压成恒真（spec §3.3）。
- 时间基准一律 `performance.now()`，**禁 `Date.now()`**。
- `src/voxel/` `src/gen/` `src/mesh/` `src/workers/` 属 Worker 同构层：**不得 import three、不得自建 Worker**（红线 8/10）。
- `scanNonEmptySections` 是纯函数，**不 import 任何 DOM / three**。
- 中文注释；不新增无关文案。
- 每个 Task 结束跑 `npm run check`；**不跑 `npm test` 全套**（spec §7 第 2 项的 5 文件集合就是最小充分集）。碰热路径的 Task 5 结束补 `npm run bench -- --check`。
- 负向验证用 `edit` 注入 + **读回源码确认落地** + `cp` 副本还原（**禁 `git checkout`、禁 `sed -i`**）。注入期间只跑 Node 单测，浏览器批次必须等还原后再起。
- **新单测文件必须同时登记两处**（`tools/check-data.mjs` 的 [7] 与 [7b] 双向门会抓）：`src/tests/index.html` 的 import + `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`。

## Review Focus

1. **TNT / MAG7 / 炮塔 / 巢穴 / 创造台往空 section 写方块** —— 位图若漏 `WorldData.setBlocks` 则永远画不出来，而方块数/顶点数/指纹全绿。→ Task 2 Step 2 的 `setBlocks` 用例 + Task 2 Step 4 的负向验证。
2. **玩家编辑把 section 填满后，邻列到达时的边界重 mesh** —— 早退不加 `_meshedSections` 后语义仍为「至少上传过一次」，不得因此漏掉邻列精修。→ Task 3 Step 1 的 ④ 用例。
3. **极慢机器上队列不收敛** —— 时间预算耗尽后若 0 派发，`_meshQueue` 永不消。→ Task 3 Step 1 的 ① 用例（`do/while` 语义）。
4. **T4 的 p95 判据被零样本压成恒真** —— 打点若无条件 push，600 帧窗口约 400 个零样本。→ Task 3 Step 1 的条件打点用例 + Task 5。
5. **world 填充速度回退** —— 时间闸门在 x86 上会降低每秒派发数（issue 的 0.275ms/次 ⇒ low 档 4ms ≈ 15 个/帧）。
   **arm 上已实测不慢（spec §3.5：填充 −6~8%，单帧峰值 64→59）**，但 x86 未验证。
   若 x86 真机复测 `uploadQueue` 收敛时间增长 >20% 要停下报告，**不擅自放宽 T4 阈值**。→ Task 5 Step 2。

---

### Task 1: 扫描函数 + 位图字段（Tier 1，TDD）

**Files:**
- Modify: `src/voxel/chunk-column.js`（构造器加字段 + 导出 `scanNonEmptySections`）
- Test: 新 `src/tests/test-nonempty-sections.js`
- Modify: `src/tests/index.html`（注册 import）
- Modify: `tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 追加 `'test-nonempty-sections.js'`）

**Interfaces:**
- Consumes: `SECTIONS_PER_COLUMN` / `sectionOf` / `blockIndex` from `./constants.js`（`chunk-column.js` 顶部已 import）
- Produces:
  - `ChunkColumn#nonEmptySections: Uint8Array`（长度 `SECTIONS_PER_COLUMN`，构造时全 0）
  - `scanNonEmptySections(blocks: Uint16Array): Uint8Array`（纯函数，Worker / 主线程 / 单测共用）

- [ ] **Step 1: 写失败测试**

新建 `src/tests/test-nonempty-sections.js`。⚠️ `sectionOf(y)` 的口径是 `(y - WORLD_MIN_Y) >> 4`；`BLOCKS_PER_COLUMN = 32768`，每个 section 是**连续的 4096 格**（`blockIndex` 的 y 维在高位）。

```js
// test-nonempty-sections.js — 非空 section 位图 + 扫描函数（issue #5 修正版）
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { ChunkColumn, scanNonEmptySections } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { SECTIONS_PER_COLUMN, WORLD_MIN_Y, blockIndex } from '../voxel/constants.js';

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
    let nz = 0;
    for (let i = sy * 4096; i < (sy + 1) * 4096; i++) if (blocks[i] !== 0) { nz = 1; break; }
    out[sy] = nz;
  }
  return out;
}

test('scanNonEmptySections: 全空 column → 全 0', () => {
  const blocks = new Uint16Array(32768);
  assertEqual([...scanNonEmptySections(blocks)].join(''), '00000000', '全空必须全 0');
});

test('scanNonEmptySections: 全实心 column → 全 1', () => {
  const blocks = new Uint16Array(32768).fill(7);
  assertEqual([...scanNonEmptySections(blocks)].join(''), '11111111', '全实心必须全 1');
});

test('scanNonEmptySections: 与逐 u16 参照实现逐位一致（单格 / 边界格 / 每 section 各一格）', () => {
  const blocks = new Uint16Array(32768);
  // 每 section 的第一格与最后一格各放一个方块（边界判据）
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) {
    blocks[sy * 4096] = 1;            // section 首格
    blocks[(sy + 1) * 4096 - 1] = 1;  // section 末格
  }
  const got = scanNonEmptySections(blocks);
  const ref = referenceScan(blocks);
  assertEqual([...got].join(''), [...ref].join(''), 'u32 视图与逐 u16 必须逐位一致');
  // 只放首格：同样必须逐位一致（u32 视图跨格的边界情形）
  const onlyFirst = new Uint16Array(32768);
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) onlyFirst[sy * 4096] = 1;
  assertEqual([...scanNonEmptySections(onlyFirst)].join(''),
    [...referenceScan(onlyFirst)].join(''), '只放每 section 首格也必须一致');
});

test('scanNonEmptySections: 未 4 字节对齐的 subarray 抛错（防将来误用）', () => {
  const buf = new ArrayBuffer(32768 * 2 + 2);
  const odd = new Uint16Array(buf, 2, 32768);   // byteOffset = 2 → 未对齐
  let threw = false;
  try { scanNonEmptySections(odd); } catch { threw = true; }
  assertTrue(threw, '未 4 字节对齐必须抛错（否则 Uint32Array 视图会抛 RangeError，来源难辨）');
});

test('ChunkColumn: nonEmptySections 构造时全 0 且长度 = SECTIONS_PER_COLUMN', () => {
  const col = new ChunkColumn(0, 0);
  assertEqual(col.nonEmptySections.length, SECTIONS_PER_COLUMN, '长度必须是 section 数');
  assertEqual([...col.nonEmptySections].join(''), '00000000', '构造时全 0');
});

test('ChunkColumn.set(): 置位图对应 section（y 跨 section 边界都要对）', () => {
  const col = new ChunkColumn(0, 0);
  const stone = 1;
  col.set(5, WORLD_MIN_Y + 0, 5, stone);    // sy=0
  col.set(5, WORLD_MIN_Y + 16, 5, stone);   // sy=1
  col.set(5, WORLD_MIN_Y + 127, 5, stone);  // sy=7（最后一格）
  assertEqual([...col.nonEmptySections].join(''), '11000001',
    `set() 必须置位图（实际 ${[...col.nonEmptySections].join('')}）`);
});

test('ChunkColumn.restoreEdits(): 置位图，且不 bump version / 不置脏', () => {
  const col = new ChunkColumn(0, 0);
  col.restoreEdits([
    { index: blockIndex(3, WORLD_MIN_Y + 20, 3), id: 7, meta: 0 },
    { index: blockIndex(3, WORLD_MIN_Y + 100, 3), id: 7, meta: 0 },
  ]);
  assertEqual([...col.nonEmptySections].join(''), '00100010', 'restoreEdits 必须置位图');
  assertEqual(col.version, 0, 'restoreEdits 不得 bump version（既有断言 test-chunk-column.js:53）');
  assertEqual(col.takeDirty().length, 0, 'restoreEdits 不得置脏');
});

test('ChunkColumn.applyEdits(): 置位图', () => {
  const col = new ChunkColumn(0, 0);
  col.applyEdits([{ index: blockIndex(3, WORLD_MIN_Y + 33, 3), id: 7, meta: 1 }]);
  assertEqual([...col.nonEmptySections].join(''), '00100000', 'applyEdits 必须置位图');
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
```

同时登记两处（否则 `check:data` 的 [7]/[7b] 会红）：
- `src/tests/index.html`：加 `import './test-nonempty-sections.js';`
- `tools/test-tiers.mjs`：`UNIT_NODE_SAFE` 数组里加 `'test-nonempty-sections.js',`

- [ ] **Step 2: 跑测试确认 FAIL（RED）**

```bash
node tools/run-unit-node.mjs --only=test-nonempty-sections.js
```
预期：import 成功但全部断言 FAIL（`scanNonEmptySections is not a function` / `nonEmptySections` 为 undefined）。

- [ ] **Step 3: 实现**

`src/voxel/chunk-column.js`：

1. 构造器末尾（`dirtySections` 之后）加：

```js
    /**
     * 非空 section 位图（派生标记，issue #5 修正版）。
     * 只用于跳过零收益的派发；**不参与任何渲染/玩法判据**，不是第二份体素缓存（红线 1）。
     * ⚠️ **不实现降级**：section 变空后仍为 1，代价只是多派发一次零几何。
     * ⚠️ **四个写入口必须全维护**（漏一个 = 往原本空的 section 写方块永远画不出来）：
     *    `set()` / `applyEdits()` / `restoreEdits()` / `WorldData.setBlocks()`。
     */
    this.nonEmptySections = new Uint8Array(SECTIONS_PER_COLUMN);
```

2. `set()` 里 `this.dirtySections[sectionOf(y)] = 1;` 之后加：
```js
    this.nonEmptySections[sectionOf(y)] = 1;
```

3. `applyEdits()` 与 `restoreEdits()` 循环体内加：
```js
      this.nonEmptySections[sectionOf(decodeBlockIndex(e.index).y)] = 1;
```
⚠️ 这两个方法只拿到 `e.index`（无 y）。**用 `constants.js` 已有的 `decodeBlockIndex(index)`**
（`blockIndex` 的逆，返回 `{lx, y, lz}`）再过 `sectionOf(y)` —— **不要另写位运算反解**
（`decodeBlockIndex` 的注释明写「编码与其逆写两处就会漂移」）。
需在 `chunk-column.js` 顶部 import 里补 `decodeBlockIndex`。

4. 文件末尾导出扫描函数：

```js
/**
 * 扫描 column 的 8 个 section，返回非空位图。
 * ⚠️ 用 Uint32Array 视图 4 格一判：实测 6.14µs vs 逐 u16 的 12.29µs（2.0 倍，8 个 section 合计，
 *    相对 GEN 的 ms 级成本可忽略）。
 * ⚠️ Uint32Array 视图要求 byteOffset 是 4 的倍数 —— blocks 若是未对齐的 subarray 会抛
 *    RangeError。GEN 回包与 ChunkColumn 构造都是全新 buffer（offset 0）⇒ 当前安全；
 *    显式抛错是为了让将来误用时的来源一眼可辨。
 * @param {Uint16Array} blocks
 * @returns {Uint8Array} 长度 SECTIONS_PER_COLUMN
 */
export function scanNonEmptySections(blocks) {
  if ((blocks.byteOffset & 3) !== 0 || (blocks.length & 1) !== 0) {
    throw new Error('scanNonEmptySections: blocks 未 4 字节对齐');
  }
  const out = new Uint8Array(SECTIONS_PER_COLUMN);
  const u32 = new Uint32Array(blocks.buffer, blocks.byteOffset, blocks.length >> 1);
  const per32 = (16 * 16 * 16) >> 1;
  for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) {
    const base = sy * per32;
    let nz = 0;
    for (let i = base; i < base + per32; i++) nz += u32[i] !== 0 ? 1 : 0;
    out[sy] = nz > 0 ? 1 : 0;
  }
  return out;
}
```

5. `src/voxel/world-data.js` 的 `setBlocks`（`:199-214`）循环体内，`column.markDirty(entry.sy);` 之后加：
```js
        column.nonEmptySections[entry.sy] = 1;
```

- [ ] **Step 4: 跑测试确认 GREEN**

```bash
node tools/run-unit-node.mjs --only=test-nonempty-sections.js,test-chunk-column.js
npm run check
```
预期：全绿。`test-chunk-column.js` 必须**一字未改**仍绿（`restoreEdits` 的「不 bump version」断言不受影响）。

- [ ] **Step 5: 负向验证（必需）**

逐条注入（**用 `edit`，注入后 `read` 读回源码确认落地**；还原用 `cp` 副本，**禁 `git checkout`**）：

| 注入 | 预期 FAIL |
|---|---|
| `cp src/voxel/world-data.js /tmp/world-data.bak` → 删掉 `setBlocks` 的 `column.nonEmptySections[entry.sy] = 1;` | `WorldData.setBlocks(): 置位图` FAIL（实得 0） |
| 还原后 → 删掉 `restoreEdits` 的置位行 | `ChunkColumn.restoreEdits()` FAIL |
| 还原后 → 删掉 `applyEdits` 的置位行 | `ChunkColumn.applyEdits()` FAIL |

```bash
node tools/run-unit-node.mjs --only=test-nonempty-sections.js
```
每次还原后重跑必须全绿。**全部还原后**再跑一次 `npm run check`。

- [ ] **Step 6: 提交检查点**

不提交（等明确指令）。跑 `npm run check` 确认绿，记下结果。

---

### Task 2: 预算字段（Tier 1/2）

**Files:**
- Modify: `src/core/budget.js`（`BUDGET_PROFILES` + `_apply()` + `snapshot()`）
- Test: `src/tests/test-budget.js`（文件末尾追加）

**Interfaces:**
- Produces: `BUDGET_PROFILES.high.meshDispatchBudgetMs: number = 3` / `BUDGET_PROFILES.low.meshDispatchBudgetMs: number = 6`；`BudgetConfig#meshDispatchBudgetMs`；`BudgetConfig#snapshot().meshDispatchBudgetMs`

- [ ] **Step 1: 写失败测试**

`src/tests/test-budget.js` **末尾追加**（既有两档数值断言**一字不改**）：

```js
test('budget: meshDispatchBudgetMs 双档（issue #5 修正版；3/6 = 与上传预算同值）', () => {
  assertEqual(BUDGET_PROFILES.high.meshDispatchBudgetMs, 3);
  assertEqual(BUDGET_PROFILES.low.meshDispatchBudgetMs, 6);
});

test('budget: meshDispatchBudgetMs 随 profile 生效，snapshot 含该字段', () => {
  const low = new BudgetConfig({ profile: 'low' });
  assertEqual(low.meshDispatchBudgetMs, 6);
  assertEqual(low.snapshot().meshDispatchBudgetMs, 6);
  low.setProfile('high');
  assertEqual(low.meshDispatchBudgetMs, 3);
  assertEqual(low.snapshot().meshDispatchBudgetMs, 3);
  const pending = new BudgetConfig({ profile: 'auto', hint: null });
  assertEqual(pending.meshDispatchBudgetMs, 3, '未定档按 high 口径');
});
```

- [ ] **Step 2: 跑测试确认 FAIL（RED）**

```bash
node tools/run-unit-node.mjs --only=test-budget.js
```

- [ ] **Step 3: 实现**

`src/core/budget.js`：

```js
export const BUDGET_PROFILES = {
  high: { meshUploadBudgetMs: 3, meshDispatchPerFrame: 64, meshDispatchBudgetMs: 3 },
  low:  { meshUploadBudgetMs: 6, meshDispatchPerFrame: 128, meshDispatchBudgetMs: 6 },
};
```

`_apply()` 里 `this.meshDispatchPerFrame = p.meshDispatchPerFrame;` 之后加：
```js
    this.meshDispatchBudgetMs = p.meshDispatchBudgetMs;
```

`snapshot()` 的 return 对象里加：
```js
      meshDispatchBudgetMs: this.meshDispatchBudgetMs,
```

⚠️ **文件头注释要同步**：现有注释写「120Hz：上传预算 3ms、每帧 mesh 下发 64；60Hz：上传预算 6ms、每帧 mesh 下发 128」，需补一句派发时间预算。
✅ **3/6 不是待定起始值** —— arm 上已实测填充 −6~8%、单帧峰值 64→59（spec §3.5），**不需上调**。
⚠️ **x86 侧未验证**：若真机复测 `uploadQueue` 收敛时间增长 >20% 才上调，**不放宽 T4 阈值**。

- [ ] **Step 4: 跑测试确认 GREEN**

```bash
node tools/run-unit-node.mjs --only=test-budget.js
npm run check
```
⚠️ `tests/m3-budget.spec.mjs:31,55` 的 `meshDispatchPerFrame` 断言**必须仍绿**（没动那个字段）。

---

### Task 3: Scheduler 双闸门 + 位图入队 + 空 section 早退（Tier 1，TDD）

**Files:**
- Modify: `src/core/scheduler.js`（3c 循环 / `_handleColumnReady` / `_sendMeshTask` / `_onGenResult`）
- Modify: `src/workers/world-worker.js`（`gen()` return）
- Test: 新 `src/tests/test-scheduler-dispatch.js`
- Modify: `src/tests/index.html` + `tools/test-tiers.mjs`（登记）

**Interfaces:**
- Consumes: `BudgetConfig#meshDispatchBudgetMs`（Task 2）、`ChunkColumn#nonEmptySections` / `scanNonEmptySections`（Task 1）
- Produces: `perf` 打点 `'dispatch-ms'`（**仅在 `dispatched > 0` 的帧**）

- [ ] **Step 1: 写失败测试**

新建 `src/tests/test-scheduler-dispatch.js`。⚠️ fake pool 的 `call()` **必须返回 `{id, promise}`**（不是裸 promise）；`test-light-writeback.js` 的 `makeCapturingPool` 是可参考的现成形状。

```js
// test-scheduler-dispatch.js — mesh 派发双闸门 + 空 section 剪枝（issue #5 修正版）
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

/** 记录 mesh 调用的假池；形状与真实 WorkerPool 一致（`{id, promise}`） */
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

/** 3×3 全就绪世界；`fill(cx,cz,sy)` 返回 true 则往该 section 放一格石头 */
function buildWorld(reg, fill = () => true) {
  const world = new WorldData(reg);
  const stone = reg.idOf('stone');
  for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) {
    const col = new ChunkColumn(cx, cz);
    for (let sy = 0; sy < 8; sy++) {
      if (fill(cx, cz, sy)) col.blocks[blockIndex(8, WORLD_MIN_Y + sy * 16 + 8, 8)] = stone;
    }
    col.nonEmptySections.set(scanOf(col.blocks));
    col.state = 'ready';
    world.add(col);
  }
  return world;
}

/** 参照实现（逐 u16），与 scanNonEmptySections 互为独立口径 */
function scanOf(blocks) {
  const out = new Uint8Array(8);
  for (let sy = 0; sy < 8; sy++) {
    for (let i = sy * 4096; i < (sy + 1) * 4096; i++) if (blocks[i] !== 0) { out[sy] = 1; break; }
  }
  return out;
}

test('派发：队列非空时即使时间预算为 0 也至少派发 1 个（do/while 语义）', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg);
  const { pool, calls } = makePool();
  const budget = new BudgetConfig({ profile: 'low' });
  budget.meshDispatchBudgetMs = 0;          // 预算立即耗尽
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8, budget,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  scheduler._handleColumnReady(world.getColumn(0, 0));
  scheduler._meshQueue.length = 0; scheduler._meshQueuedSet.clear();
  scheduler._meshQueue.push({ cx: 0, sy: 2, cz: 0 });
  scheduler._meshQueuedSet.add('0,2,0');
  scheduler._sendMeshTask = function (cx, sy, cz) { calls.push({ method: 'mesh', payload: { cx, sy, cz } }); };
  scheduler.update(0, 0);
  assertTrue(calls.length >= 1, `预算为 0 时仍必须派发 1 个（实际 ${calls.length}）——` +
    '否则极慢机器上 _meshQueue 永不收敛');
});

test('派发：单帧派发数 ≤ meshDispatchPerFrame（个数上限仍生效）', () => {
  const reg = makeRegistry();
  const world = buildWorld(reg);
  const { pool } = makePool();
  const budget = new BudgetConfig({ profile: 'high' });
  budget.meshDispatchBudgetMs = 1e9;        // 时间预算放开，只让个数上限生效
  const scheduler = new Scheduler({ world, pool, registry: reg, seed: 1, viewDistance: 8, budget,
    renderWorld: { uploadSection() {}, removeColumn() {} } });
  let sent = 0;
  scheduler._sendMeshTask = function () { sent++; };
  for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) {
    scheduler._handleColumnReady(world.getColumn(cx, cz));
  }
  sent = 0;
  scheduler.update(0, 0);
  assertTrue(sent <= 64, `单帧派发数必须 ≤ meshDispatchPerFrame=64（实际 ${sent}）`);
  assertTrue(sent > 0, '前置：队列非空');
});

test('派发：_handleColumnReady 不把位图为 0 的 section 入队', () => {
  const reg = makeRegistry();
  // 只填 sy=2，其余 section 全空
  const world = buildWorld(reg, (cx, cz, sy) => sy === 2);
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
  scheduler._sendMeshTask(0, 0, 0);         // sy=0 位图为 0
  assertEqual(calls.length, 0, '空 section 不得下发 worker（省掉 getSectionView + IPC）');
  assertTrue(!scheduler._meshedSections.has('0,0,0'),
    '早退**不得**进 _meshedSections（该集合语义是「至少上传过一次」）');
  scheduler._sendMeshTask(0, 2, 0);         // sy=2 位图为 1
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
  scheduler._onMeshResult('0,2,0', { cx: 0, sy: 2, cz: 0, version: 6,
    channels: { opaque: empty(), cutout: empty(), transparent: empty() }, stats: null });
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
  scheduler.update(0, 0);                   // 队列空 → 0 派发
  assertTrue(!marks.some(([n]) => n === 'dispatch-ms'),
    '0 派发的帧不得打点（68% 的帧属此类，会把 p95 压成恒真）');
  scheduler._handleColumnReady(world.getColumn(0, 0));
  scheduler.update(0, 0);                   // 队列非空 → 有派发
  assertTrue(marks.some(([n]) => n === 'dispatch-ms'), '有派发的帧必须打点');
});
```

登记两处：`src/tests/index.html` + `tools/test-tiers.mjs`。

- [ ] **Step 2: 跑测试确认 FAIL（RED）**

```bash
node tools/run-unit-node.mjs --only=test-scheduler-dispatch.js
```

- [ ] **Step 3: 实现 scheduler 侧**

**3a. 3c 循环**（`src/core/scheduler.js:190-198`，整段替换）：

```js
      // 3c. 下发 mesh 任务：时间预算优先（照 _processUploadQueue 同口径），个数上限兜底
      // ⚠️ 至少派发 1 个：队列非空时预算已耗尽也要发一个，否则极慢机器上队列永不收敛
      //    （与 _processUploadQueue 的「无效项退还配额」是同一类防御）。
      const tDisp = performance.now();
      let dispatched = 0;
      do {
        const { cx, sy, cz } = this._meshQueue.shift();
        const skey = sectionKey(cx, sy, cz);
        this._meshQueuedSet.delete(skey);
        this._sendMeshTask(cx, sy, cz);
        dispatched++;
      } while (
        this._meshQueue.length
        && dispatched < this.budget.meshDispatchPerFrame
        && performance.now() - tDisp < this.budget.meshDispatchBudgetMs
      );
      // ⚠️ 只在有派发的帧打点：68% 的帧派发数为 0，无条件 push 会让 p95 被零样本压到恒满足
      if (this.perf && dispatched > 0) this.perf.mark('dispatch-ms', performance.now() - tDisp);
```

**3b. `_handleColumnReady`**（`:546`）：`for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) this._enqueueMesh(cx, sy, cz);` 替换为：

```js
    const mask = column.nonEmptySections;
    for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) {
      if (mask[sy]) this._enqueueMesh(cx, sy, cz);
    }
```

⚠️ **邻列重 mesh 那段（`:549-556`）不动** —— 由 3c 兜底。

**3c. `_sendMeshTask`**（`:587-604`）：在 `if (!col || col.state !== 'ready') return;` **之后**、`getSectionView` **之前**加：

```js
    // 空 section 零几何：省掉 getSectionView（18³ halo 拼装）+ IPC。
    // ⚠️ **不加 `_meshedSections`**：该集合语义是「至少上传过一次」，唯一消费方是
    //    `_handleColumnReady` 的邻列重入队（加了只会多走一次本早退，收益为零）。
    if (!col.nonEmptySections[sy]) return;
```

**3d. `_onGenResult`**（`:220` 附近）：在 `const column = new ChunkColumn(cx, cz);` 之后、赋值 typed array 之后加：

```js
    column.nonEmptySections.set(new Uint8Array(r.nonEmpty));
```

⚠️ **位置在 `restoreEdits` 之前**：worker 侧位图在 `applyEdits` 之后扫描 ⇒ 已含 edits；主线程 `restoreEdits` 再 OR 一遍是防御性冗余（同源、方向单调「误报非空」= 安全）。

- [ ] **Step 4: 实现 worker 侧**

`src/workers/world-worker.js` 顶部 import 加：
```js
import { ChunkColumn, scanNonEmptySections } from '../voxel/chunk-column.js';
```

`gen()` 的 return（`:107-113`）加 `nonEmpty`：

```js
    return {
      cx: p.cx, cz: p.cz,
      blocks: column.blocks.buffer,
      meta: column.meta.buffer,
      light: column.light.buffer,
      nonEmpty: scanNonEmptySections(column.blocks).buffer,
    };
```

（8 字节走结构化克隆，**不进 transfer 列表** —— `installRpcHandler` 的回包无 transfer 参数。）

- [ ] **Step 5: 跑测试确认 GREEN**

```bash
node tools/run-unit-node.mjs --only=test-scheduler-dispatch.js,test-budget.js,test-nonempty-sections.js,test-light-writeback.js,test-chunk-column.js
npm run check
```

⚠️ `test-light-writeback.js` 是既有回归集（mesh 丢弃重发 / light 写回脏标记），必须**一字未改**仍绿。

- [ ] **Step 6: 负向验证（必需）**

| 注入（`edit` + `read` 读回确认落地） | 预期 FAIL |
|---|---|
| 注释掉 3a 的 `&& performance.now() - tDisp < this.budget.meshDispatchBudgetMs` | `预算为 0 时仍必须派发 1 个` — ⚠️ **这条注入不会让它 FAIL**（`do/while` 本身保证至少 1 个）。改为：把 `do {}` 改回 `while` 头判（预算为 0 时 0 派发）→ FAIL |
| 去掉 3b 的 `if (mask[sy])` | `_handleColumnReady 不把位图为 0 的 section 入队` FAIL（入队 8 个） |
| 去掉 3c 的早退行 | `_sendMeshTask 对位图为 0 的 section 早退` FAIL |
| 3c 早退里**加** `this._meshedSections.add(skey);` | `不进 _meshedSections` FAIL |
| 把 3a 的打点改回无条件（去掉 `&& dispatched > 0`） | `0 派发的帧不得打点` FAIL |

每次还原用 `cp` 副本，**禁 `git checkout` / 禁 `sed -i`**。全部还原后重跑 Step 5 的命令确认全绿。

- [ ] **Step 7: 检查点**

`npm run check` 绿。不提交。

---

### Task 4: T4 E2E 判据（Tier 4）

**Files:**
- Modify: `tests/m3-budget.spec.mjs`（末尾追加一个 test）

- [ ] **Step 1: 追加用例**

```js
test('M3-2 追补：dispatch-ms p95 ≤ meshDispatchBudgetMs × 1.5（issue #5）', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?vd=8&budget=low&seed=12345');
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await page.waitForFunction(() => window.__MC_GAME__.world.columns.size >= 289, null, { timeout: 90_000 });
  await page.evaluate(() => { window.__MC_GAME__.player.keys.add('KeyW'); });
  await new Promise((r) => setTimeout(r, 8_000));
  await page.evaluate(() => { window.__MC_GAME__.player.keys.delete('KeyW'); });

  const snap = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return { budget: g.budget.snapshot(), perf: g.perfSnapshot() };
  });
  const mark = snap.perf.marks['dispatch-ms'];
  console.log('DISPATCH:', JSON.stringify({ budget: snap.budget, mark }));
  // ⚠️ 判据依赖「只在 dispatched > 0 的帧打点」—— 无条件 push 会让 p95 被零样本压成恒真
  expect(mark, 'dispatch-ms 必须存在（跑动 8s 内必然有派发）').toBeTruthy();
  expect(mark.count).toBeGreaterThan(0);
  expect(mark.p95Ms).toBeLessThanOrEqual(snap.budget.meshDispatchBudgetMs * 1.5);
});
```

- [ ] **Step 2: 跑**

```bash
MC_PORT=<自己的端口> npx playwright test tests/m3-budget.spec.mjs
```
⚠️ 若在 worktree 里跑，**必须核端口归属**（`lsof -ti:<port>` → `lsof -p <pid>` 看 cwd），否则会对着主仓代码跑。

⚠️ **既有两条用例（`auto 判 high` / `budget=low`）的 `meshDispatchPerFrame` / `meshUploadBudgetMs` 断言必须仍绿。**

---

### Task 5: x86 真机复测 + bench（验收门）

**Files:** 无代码改动（除标定值可能上调）

✅ **arm 上已实测达标**（spec §3.5）：填充墙钟 −6~8%（不慢）、单帧派发峰值 64 → 59。
本 Task 只需验证 **x86 侧**（issue 的 trace 机器）与跑 bench。

- [ ] **Step 1: x86 真机 trace 复测**

在用户机器上（`?vd=8&budget=low`，与 issue trace 同配置）抓同一条 Chrome trace，对比：

| 指标 | issue 基线 | 目标 |
|---|---|---|
| `>16.67ms` 帧数 | 108 | **下降 ≥50%** |
| 派发段最坏单帧 | 约 26.6ms | ≤ `meshDispatchBudgetMs × 1.5` |
| `uploadQueue` 收敛时间 | 基线 | **增长 ≤20%**（吞吐不能塌） |

⚠️ **arm 上的对应数字（供对照）**：单价 0.0536ms/次、填充 −6~8%、单帧峰值 64→59。
x86 若 issue 的 0.275ms 成立，low 档 4ms ≈ 15 个/帧 ⇒ **预期会慢**，需实测确认。

- [ ] **Step 2: 判定**

- **达标** → 标定值 3/6 定档（arm 已实测支持），写进 `docs/roadmap.md` 版本表。
- **`uploadQueue` 收敛时间增长 >20%** → 回 Task 2 上调 `meshDispatchBudgetMs`（候选 4/8），**重跑 Task 2/3/4**。
  ⚠️ **不擅自放宽 T4 阈值**（`× 1.5` 是判据不是旋钮）。
- **`>16.67ms` 帧数下降 <50%** → **停下报告**，不调参数掩盖（说明派发不是唯一长帧源，或成本模型与实测不符）。

- [ ] **Step 3: bench 门**

碰了热路径（scheduler）⇒ 必跑：

```bash
npm run bench -- --check
```
（~5min）确认 `frameP95` 未回退 >10%。

⚠️ 已知 flaky：bench `frameP95` 会被 vsync 量子化噪声误报回退 —— **看交替对照的分布，不看单次红绿**，且**不改阈值**。

- [ ] **Step 4: 文档收尾**

- `docs/roadmap.md` 版本表加一行（改了什么 + 实测数字）
- spec §4.2 的标定状态改为「arm 已标定 + x86 已复测」并补实测出处
- **不提交**（等明确指令）

---

## 附：与 issue #5 原文的 6 处差异（实施时以本计划为准）

| # | issue 原文 | 本计划 |
|---|---|---|
| 1 | ⑤ meta 惰性化（GEN 392/392 meta 全零） | **砍掉**。实测 27/169 列 meta 非零、316 格（`structure-json.js:264` 的 `b.direction` / `tarn-altar.js:135-137` 的 `meta:2/1/3` / `railPlacementFor` 的 orient）⇒ 收益不存在（spec §3.1） |
| 2 | ③「唯一三个写入口」 | **四个**，漏了 `WorldData.setBlocks()`（`world-data.js:199-214`）⇒ 会静默漏画（spec §3.2） |
| 3 | T4 无条件打点 | **条件化**（`dispatched > 0`）⇒ 否则 p95 判据恒真（spec §3.3） |
| 4 | 空 section 66.7% / `getSectionView` 0.13ms | **44~47%** / **0.0357ms**（Node）/ **0.0536ms**（浏览器全链路，spec §3.4/§3.5） |
| 5 | ① 2ms/4ms + 「arm 上行为几乎不变」 | **3ms/6ms**。issue 的**结论对、数字错**：arm 实测单价 0.0536ms ⇒ 3ms ≈ 56 个/帧（闸门几乎不触发），填充 −6~8%、单帧峰值 64→59 ⇒ **arm 不需上调**；x86 待复测（spec §3.5） |
| 6 | ②c 早退 + `_meshedSections.add` | 早退但**不加**集合（spec §3.6） |
