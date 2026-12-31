# 静默存档分帧刷写 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 游玩帧内零写盘：玩家静默 3s 后每帧最多 2 列地把脏列增量刷进 IndexedDB，退出/导出仍全量落库，消除每 ~6s 一次的 0.9s 主线程冻结。

**Architecture:** 脏标记与编辑时间戳记在 `ChunkColumn` 记账层（`saveDirty` / `lastEditAt`，派生调度标记，红线 1 安全）；`Persistence` 新增 `tickIdleFlush(world, nowMs)` 由帧循环每帧调用（替代 `scheduleFlush`），静默 ≥3s 才启动分片刷写、每帧 ≤2 列、玩家恢复编辑立即让路；`flushNow` / 退出兜底 / `_discardEdits` 契约原样保留。

**Tech Stack:** 原生 ES modules + IndexedDB；测试 = 浏览器内单测（runner.js）+ Playwright spec。

**Spec:** `docs/superpowers/specs/2026-12-31-idle-save-flush-design.md`

## Global Constraints

- 静默阈值 **3000ms**、分帧预算 **每帧 2 列**（用户拍板，不做 60s 上限）。
- 时间基准一律 `performance.now()`（禁 `Date.now()`）。
- `src/voxel/**` 不得新增 import（Worker 同构层）；`performance` 是全局，Node/Worker 均可用。
- `flushNow(world)` 返回时全部已落库（导出 / turrets.hydrate / 测试 reload 契约，`progress.spec` 负向验证钉住）。
- `_discardEdits` 三步顺序不变；新增状态必须在同一入口作废。
- `restoreEdits()` / `applyEdits()` 不标脏（重放存档不是新编辑）。
- 不改 PerfMonitor / bench 口径 / 存档格式 / 读侧。
- 中文注释；不加版权头；提交必须等用户明确指令（本计划的 commit 步骤仅在用户授权提交后执行）。
- 测试命令不接管道；>1min 用 run_in_background。

## Review Focus

- 旁路写入（`nests-turrets.js` 轨道/引线 meta 收敛走 `column.set()`）必须标脏 → Task 1 测试钉住。
- 刷写中途玩家恢复编辑：当帧立即停、已提交列不回滚、未写列留到下轮 → Task 2 测试钉住。
- 刷写中途列被卸载：不写已移除列、脏标记随列消失不泄漏 → Task 2 测试钉住。
- `flushNow` 与在途分片并发：不得双写竞态丢新值（flushNow 全量覆盖语义天然幂等，但分片指针必须复位）→ Task 2 测试钉住。
- 清档/新世界后旧脏列不得写回（`_discardEdits` 作废分片状态）→ Task 3 测试 + `clear-save.spec` 回归。

---

### Task 1: ChunkColumn / WorldData 记账层标脏

**Files:**
- Modify: `src/voxel/chunk-column.js`（ctor + `set()` + `setBlockEntity()`）
- Modify: `src/voxel/world-data.js:200-215`（`setBlocks` 直写循环）
- Test: `src/tests/test-chunk-column.js`（追加用例；已在 index.html 注册 + UNIT_NODE_SAFE）

**Interfaces:**
- Produces: `col.saveDirty: boolean`（初始 false）、`col.lastEditAt: number`（初始 -1，`performance.now()` 毫秒）。Task 2 的 `tickIdleFlush` 只读这两个字段 + `col.edits`。

- [ ] **Step 1: 写失败测试**（追加到 `src/tests/test-chunk-column.js` 末尾）

```js
test('saveDirty: set/setBlockEntity/WorldData.setBlocks 标脏，restoreEdits/applyEdits 不标脏', () => {
  const col = new ChunkColumn(0, 0);
  assertEqual(col.saveDirty, false);
  assertEqual(col.lastEditAt, -1);
  col.set(1, WORLD_MIN_Y + 5, 1, 5);
  assertEqual(col.saveDirty, true);
  assertTrue(col.lastEditAt > 0, 'lastEditAt 取 performance.now()');
  col.saveDirty = false;
  col.restoreEdits([{ index: blockIndex(2, WORLD_MIN_Y + 5, 2), id: 7, meta: 0 }]);
  assertEqual(col.saveDirty, false, '重放存档不标脏');
  col.applyEdits([{ index: blockIndex(3, WORLD_MIN_Y + 5, 3), id: 8, meta: 0 }]);
  assertEqual(col.saveDirty, false, 'Worker 叠 edits 不标脏');
  col.setBlockEntity(1, WORLD_MIN_Y + 5, 1, { kind: 'zombie-nest', id: 'n1' });
  assertEqual(col.saveDirty, true, '纯 entity 写（原地改 entry）也标脏');
  col.saveDirty = false;
  const world = new WorldData(makeRegistry());
  const col2 = new ChunkColumn(0, 0); col2.state = 'ready'; world.add(col2);
  world.setBlocks([{ x: 2, y: WORLD_MIN_Y + 5, z: 2, id: 9 }]);
  assertEqual(col2.saveDirty, true, 'WorldData.setBlocks 直写路径标脏');
});
```

- [ ] **Step 2: 跑测试确认 FAIL**

Run: `node tools/run-unit-node.mjs --only=test-chunk-column.js`
Expected: 新用例 FAIL（`saveDirty` undefined ≠ false）。

- [ ] **Step 3: 实现**

`chunk-column.js` ctor 加两个字段（带中文注释：派生调度标记，同 dirtySections 性质，不是第二份权威）：
`this.saveDirty = false; this.lastEditAt = -1;`
`set()` 末尾（`nonEmptySections` 置位后）与 `setBlockEntity()` 的两个写分支（原地改 entry / 新建 entry）各加：
`this.saveDirty = true; this.lastEditAt = performance.now();`
（`setBlockEntity` 的 `value=null 且无 entry` 分支不标——无东西可写。）
`world-data.js` `setBlocks` 的 `column.edits.set(entry.index, editEntry)` 之后加同样两行。
`restoreEdits` / `applyEdits` 不动。

- [ ] **Step 4: 跑测试确认 PASS**

Run: `node tools/run-unit-node.mjs --only=test-chunk-column.js,test-world-editor.js,test-zombie-nests.js`
Expected: 全 PASS（后两个文件消费同一记账层，防回归）。

- [ ] **Step 5: Commit（待用户授权后）**

```bash
git add src/voxel/chunk-column.js src/voxel/world-data.js src/tests/test-chunk-column.js
git commit -m "feat(save): edits 记账层标脏 saveDirty/lastEditAt（静默刷写前置）"
```

---

### Task 2: Persistence.tickIdleFlush 静默分片刷写

**Files:**
- Modify: `src/save/persistence.js`（新增常量 + `tickIdleFlush` + `cancelPendingFlush` 扩展 + `flushNow` 复位分片状态）
- Create: `src/tests/test-idle-save-flush.js`（Node 可跑：fake db 对象，无真 IndexedDB）
- Modify: `src/tests/index.html`（注册新文件）+ `tools/test-tiers.mjs`（UNIT_NODE_SAFE 追加 `'test-idle-save-flush.js'`）

**Interfaces:**
- Consumes: Task 1 的 `col.saveDirty` / `col.lastEditAt` / `col.edits`；既有 `saveColumnEdits(key, arr)`。
- Produces: `persistence.tickIdleFlush(world, nowMs): void`（帧循环每帧调，同步返回；内部异步写盘不 await）；常量 `IDLE_FLUSH_DELAY_MS = 3000`、`IDLE_FLUSH_COLUMNS_PER_TICK = 2`（导出，测试与帧循环共用）。`scheduleFlush` / `_flushTimer` 保留不动（`setBlockEntity` 路径仍调它，Task 3 统一切换后由 Task 4 清理——见 Task 4）。

**行为契约（测试逐条钉）：**
1. 无脏列 → 零事务。
2. 有脏列但 `nowMs - max(lastEditAt) < 3000` → 零事务（施工期间攒着）。
3. 静默 ≥3000 → 每次 tick 最多写 2 列（按 `world.columns` 迭代序取脏列），写成功清该列 `saveDirty`。
4. 分片进行中任一列 `lastEditAt` 刷新（玩家恢复编辑）→ 当帧立即停，剩余脏列等下一轮静默。
5. 写失败的列保留 `saveDirty`（下轮重试），不中断其余列。失败分两种：`saveColumnEdits` 同步 throw（transaction 创建失败）用 try/catch 接；异步 reject（onerror/onabort）用 `.catch` 接——两者都只保留脏标记，不得让异常冒到帧循环。
6. `flushNow` 调用时复位分片游标并全量写（契约不变）；`cancelPendingFlush` 同时复位分片状态。
7. 列在分片间隙被卸载（`world.columns` 已无该 key）→ 跳过，不写。

- [ ] **Step 1: 写失败测试** `src/tests/test-idle-save-flush.js`

fake db：`{ transaction: (store, mode) => ({ objectStore: () => ({ put: (v) => { calls.push(v); } }), set oncomplete(fn) { queueMicrotask(fn); } }) }`（oncomplete 用 microtask 模拟异步提交；失败用例让 put throw 或 onerror 触发）。
`world` 用真 `WorldData` + `ChunkColumn`（`col.set` 造脏），`persistence.db = fakeDb` 直接赋值（不走 open）。
用例名与断言：
- `'静默 3s 后才写：2999ms 零事务、3000ms 开写'`：col.set 后 `tickIdleFlush(world, col.lastEditAt + 2999)` → calls 0；`+3000` → calls >0。
- `'每帧最多 2 列'`：造 5 个脏列，连续 tick（同一 nowMs）→ 第 1 次 2 列、第 2 次 2 列、第 3 次 1 列、第 4 次 0。
- `'施工中恢复编辑立即让路'`：5 脏列 tick 一次（写了 2）后对第 3 列再 `col.set`（lastEditAt 刷新），下一 tick 零写入。
- `'写失败保留脏标记'`：fake 让第 1 列 put throw → 该列 saveDirty 仍 true，第 2 列正常写。
- `'flushNow 复位分片游标'`：tick 写 2 列后 `await flushNow(world)` → 全部 5 列都在 calls 里且所有 saveDirty=false；再 tick 零写入。
- `'cancelPendingFlush 作废分片'`：tick 一次后 cancel → 静默条件重新起算（游标清零）。
- `'卸载列跳过'`：tick 前 `world.remove(key)` → 该列不出现在 calls。
注意：`tickIdleFlush` 的「写成功清标记」发生在 oncomplete 回调里，测试断言前 `await Promise.resolve()` 若干轮或 `await new Promise(r => setTimeout(r, 0))` 让 microtask 排空。

- [ ] **Step 2: 注册 + 跑测试确认 FAIL**

`src/tests/index.html` import 区追加 `import './test-idle-save-flush.js';`；`tools/test-tiers.mjs` UNIT_NODE_SAFE 追加文件名（保持字母序附近即可）。
Run: `node tools/run-unit-node.mjs --only=test-idle-save-flush.js`
Expected: FAIL（tickIdleFlush 不存在）。

- [ ] **Step 3: 实现 `tickIdleFlush`**

签名与状态（persistence.js）：
```js
export const IDLE_FLUSH_DELAY_MS = 3000;
export const IDLE_FLUSH_COLUMNS_PER_TICK = 2;
// ctor 追加：this._idleCursor = 0; this._idleActive = false;
tickIdleFlush(world, nowMs) { /* 同步，内部不 await */ }
```
算法（签名与测试已定，实现者写体）：收集 `world.columns` 数组快照 → 找脏列与最大 `lastEditAt`；无脏列则复位游标返回；`nowMs - maxLastEditAt < IDLE_FLUSH_DELAY_MS` 则复位游标返回（让路语义 = 每帧重新判静默，无需显式暂停态）；否则从游标起取 ≤2 个脏列，逐列复用 `flushNow` 里既有的 arr 构造逻辑（抽成私有 `_serializeColumnEdits(col)` 供两处共用，DRY），调 `saveColumnEdits`，`.then` 清 `saveDirty`、`.catch` 保留；游标推进，写完一轮复位。`flushNow` 开头与 `cancelPendingFlush` 里复位 `_idleCursor`。
⚠️ 静默判据用「全部脏列的最大 lastEditAt」而非全局时钟：任何一列刚被编辑都算施工中。

- [ ] **Step 4: 跑测试确认 PASS + check**

Run: `node tools/run-unit-node.mjs --only=test-idle-save-flush.js,test-chunk-column.js`
Run: `npm run check`
Expected: 全 PASS；check exit 0（新文件已双向注册）。

- [ ] **Step 5: Commit（待用户授权后）**

```bash
git add src/save/persistence.js src/tests/test-idle-save-flush.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(save): tickIdleFlush 静默 3s 分帧刷写脏列（每帧 2 列）"
```

---

### Task 3: 帧循环接线 + _discardEdits 作废 + setBlockEntity 切换

**Files:**
- Modify: `src/core/game.js:422`（换调用）+ `src/core/game.js:842-853`（`_discardEdits` 清脏标记）
- Modify: `src/core/world-editor.js:280`（`setBlockEntity` 不再调 `scheduleFlush`——记账层已标脏，帧循环统一驱动）
- Test: `tests/tmp-idle-save-probe.spec.mjs`（一次性探针，MC_ALLOW_TMP=1，不提交）；回归 `tests/persistence.spec.mjs` / `tests/clear-save.spec.mjs` / `tests/progress.spec.mjs`

**Interfaces:**
- Consumes: Task 2 的 `tickIdleFlush(world, nowMs)`。
- Produces: 无新接口（纯接线）。

- [ ] **Step 1: 接线**

`game.js:422`：`this.persistence.scheduleFlush(this.world);` → `this.persistence.tickIdleFlush(this.world, nowMs);`（注释改为「静默 3s 分帧刷写：施工期间零写盘，见 2026-12-31-idle-save-flush-design」）。
`world-editor.js:280`：删 `if (this.persistence) this.persistence.scheduleFlush(this.world);`（`col.setBlockEntity` 已标脏；persistence 依赖保留给未来，注释说明）。
`game.js` `_discardEdits`：`for (const [, col] of this.world.columns) col.edits.clear();` 同一循环里追加 `col.saveDirty = false;`（防卸载 flush 写回的同一理由）。

- [ ] **Step 2: 同步既有单测 fixture**

`src/tests/test-zombie-nests.js:155` 断言 `calls.filter(c => c.flush).length === 1`（setBlockEntity 调 scheduleFlush）→ 改为断言 `col.saveDirty === true`（新语义：标脏替代调度）。其余三处 `persistence: { scheduleFlush: () => {} }` fake 保留无害（WorldEditor 不再调它，但 fixture 不删字段）。
Run: `node tools/run-unit-node.mjs --only=test-zombie-nests.js,test-world-editor.js`
Expected: PASS。

- [ ] **Step 3: 一次性探针 spec**（`tests/tmp-idle-save-probe.spec.mjs`，验证后删除）

真实 IndexedDB + 真游戏页（`?vd=2&seed=12345`）：
① 包装 `persistence.saveColumnEdits` 计数 → `editor.setBlock` 放一块 → 等 2s 断言计数 0（施工中不写）→ 再等 2s 断言计数 ≥1（静默后写了）且该列 `saveDirty === false`。
② 连续编辑 6s（每 500ms setBlock 一次）→ 期间计数恒 0。
③ `page.reload()` 前 `flushNow` → reload 后 `getBlockId` 恢复（退出兜底回归）。
Run: `MC_ALLOW_TMP=1 npx playwright test tests/tmp-idle-save-probe.spec.mjs`
Expected: 3 用例 PASS。跑完删除该文件。

- [ ] **Step 4: 消费 spec 回归**

Run: `npx playwright test tests/persistence.spec.mjs tests/clear-save.spec.mjs tests/progress.spec.mjs`（>1min，run_in_background）
Expected: 全 PASS（flushNow/清档/导出契约未破）。

- [ ] **Step 5: Commit（待用户授权后）**

```bash
git add src/core/game.js src/core/world-editor.js src/tests/test-zombie-nests.js
git commit -m "perf(save): 帧循环改静默分帧刷写，施工期间零写盘（消除 0.9s 周期冻结）"
```

---

### Task 4: 清理 scheduleFlush 死代码 + 文档同步

**Files:**
- Modify: `src/save/persistence.js`（删 `scheduleFlush` / `_flushTimer`；`cancelPendingFlush` 只复位分片状态）
- Modify: `src/core/game.js:826` 注释、`src/core/game/teleport.js:42` 注释（「5s 防抖」措辞改「静默 3s 分帧」）
- Modify: `docs/roadmap.md`（版本表追加一行）

**Interfaces:**
- Consumes: Task 3 完成后 `scheduleFlush` 零调用方（grep 验证）。

- [ ] **Step 1: 确认零调用方**

Run: `grep -rn "scheduleFlush" src/ tests/ src/tests/`
Expected: 只剩 persistence.js 定义、test-zombie-nests.js 的 fake 字段、注释。若仍有真调用 → 停下报告，不删。

- [ ] **Step 2: 删除 + 改注释**

删 `scheduleFlush` 方法与 `_flushTimer` 字段；`cancelPendingFlush` 改为复位 `_idleCursor`（保留方法名与调用方）。test-zombie-nests.js 四处 fake 的 `scheduleFlush` 字段删除。teleport.js / game.js 注释里的「5s 防抖」改「静默 3s 分帧刷写」。`init-player.js:494` 注释「主保障是帧循环的 5s 节流」指 playerPos，不动。

- [ ] **Step 3: 全量验证**

Run: `npm run check`
Run: `node tools/run-unit-node.mjs --only=test-chunk-column.js,test-world-editor.js,test-zombie-nests.js,test-idle-save-flush.js`
Run: `npx playwright test tests/persistence.spec.mjs tests/clear-save.spec.mjs tests/progress.spec.mjs tests/zombie-nests.spec.mjs tests/turrets.spec.mjs`（run_in_background；后两个消费 setBlockEntity/hydrate 路径）
Expected: 全绿。

- [ ] **Step 4: roadmap 追加版本行**（当前版本号 +1，一行：改动 + 实测 trace 数据 0.9s×3 → 0）

- [ ] **Step 5: Commit（待用户授权后）**

```bash
git add src/save/persistence.js src/core/game.js src/core/game/teleport.js src/tests/test-zombie-nests.js docs/roadmap.md
git commit -m "chore(save): 移除 scheduleFlush 死代码，文档同步静默刷写语义"
```