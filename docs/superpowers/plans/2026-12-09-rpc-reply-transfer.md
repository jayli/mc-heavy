# RPC 回包零拷贝（`installRpcHandler` 加 transfer）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 worker → 主线程的 RPC 回包走 `transfer` 零拷贝，消除 `installRpcHandler` 唯一出口处的结构化克隆成本。

**Architecture:** 采用**形态 A（handler 显式声明）** —— handler 返回 `{ result, transfer }`，`installRpcHandler` 取 `transfer` 过滤掉假值后作为 `postMessage` 第二个参数。**向后兼容**：返回裸 `result`（无 transfer 需求）的 handler 继续可用。主线程消费方零改动。

**Tech Stack:** 原生 ESM / Web Worker / `Transferable` / `ArrayBuffer`；无构建步骤；测试走 `src/tests/*.html` fixture + Playwright spec。

**Spec:** [`docs/superpowers/specs/2026-12-09-rpc-reply-transfer-design.md`](../specs/2026-12-09-rpc-reply-transfer-design.md)

## Global Constraints

- **平台标注**：设计稿全部实测数字来自 **x86 / Intel i7-9750H / 60Hz**；arm / 120Hz 未验证。**不得把 x86 的量级比外推到 arm**。
- **红线 7（Worker 池 + 版本协议）**：只改 RPC **出参的传输方式**；`(columnKey, version)` 语义与版本校验逻辑**一字不动**。
- **红线 8（主线程/Worker 同构纯函数）**：`worker-pool.js` 与 `world-worker.js` **不得 import three**。
- **红线 10（module worker 不继承 import map）**：不新增任何 import。
- **红线 1（数据单一权威）**：主线程 typed array 仍是唯一权威；`_onGenResult` 的 `new Uint16Array(r.blocks)` 零拷贝包装语义不变。
- **冻结常量不动**：budget / CAPACITY / mesher 参数 / `SAMPLE_INTERVAL_MS` 等**一字不改**。
- **主线程消费方零改动**：`scheduler.js` 的 `_onGenResult` / `_onMeshResult` / `_onLightResult` / `unpackGeom` 读的字段**一个不动**。
- **测试纪律**：只跑消费本改动的 spec（`worker-pool` / `worker-gen` / `scheduler-dispatch` / `render-terrain` / `m3-fullscene` / `sun-shadow` / `water-reflect`）；**不跑 `npm test` 全套**（改动不属全局基础设施 —— `installRpcHandler` 的消费方是 worker 侧全部 handler，但主线程侧只有 `WorkerPool`，故最小集成立）。
- **负向验证纪律**：注入用 `edit`（**禁 `sed -i`**），注入后**读回源码确认落地**；还原用 `cp` 副本（**禁 `git checkout`**）。
- **arm 侧纪律**：实施后 **arm 机器须单独跑 `npm run bench -- --check`**（`docs/m3-baseline.json` 生成于 2026-09-02 的 `apple/metal-3`）；回退 >10% **即停下报告，不改阈值、不改基线文件**。

## Review Focus

设计稿没写、但实现时最可能咬人的五类输入（每个都对应下方某个 Task 的测试步骤）：

1. **handler 返回裸 `result`（非 `{result, transfer}`）** —— 7 个 handler 里有 4 个无 buffer（`layout` / `atlas-meta` / `debug-flags` / `ai`），**必须继续能跑**。合理预期：零改动即工作。→ Task 1 Step 1 判据 ③。
2. **`transfer` 列表含 `null`** —— `light` handler 的 `light` 字段在「中心列不在送来的列里」时为 `null`（`world-worker.js:171`），这是**异常路径**，平时不触发。合理预期：不抛 `DataCloneError`。→ Task 1 Step 1 判据 ④。
3. **`mesh` 的 `channels` 是两层嵌套** —— 12 个 buffer 分散在 `channels.{opaque,cutout,transparent}.{positions,uvs,packed,indices}`，**漏掉任一个就是静默的部分克隆**（内容仍正确，只是不零拷贝 ⇒ 数值判据全绿）。合理预期：12 个全部 detach。→ Task 3 Step 1 判据 + N3。
4. **worker 侧将来复用 buffer** —— transfer 会静默 detach 掉它（读到 `byteLength === 0`，不报错）。合理预期：形态 A 让这件事**在评审时可见**（handler 不把它写进 `transfer` 列表）。→ Task 1 Step 1 判据 ②（detach 语义本身）+ 设计稿 §5.1。
5. **错误回包路径** —— `installRpcHandler` 的 `catch` 分支回 `{ ok: false, error }`，无 buffer、无 transfer。合理预期：不受影响，`boom` 用例仍 reject。→ Task 1 Step 5（既有 `error propagation` 判据不得红）。
6. **transfer 列表写错（重复 / 与 `result` 不同源）** —— 形态 A 的列表是**人工手写**的，两种误写都会抛 `DataCloneError`。合理预期：**抛错**，**不得**为了容错做静默去重（去重会掩盖「同一 buffer 被两处引用」的逻辑错误）。→ Task 1 Step 1 判据 ⑩⑪ + N6（Task 2 Step 5b）+ N7（Task 2 Step 5c）。
7. **冻结断言 `gen p95 < 8ms`** —— transfer 应让它变快。合理预期：**不得变慢**；若变慢则**停下报告**，不改断言、不放宽阈值。→ Task 2 Step 4。

---

## File Structure

| 文件 | 职责 | 改动 |
|---|---|---|
| `src/core/worker-pool.js` | `installRpcHandler` —— 唯一出参出口 | **改**：取 `transfer` + `.filter(Boolean)` + 传参（约 5 行） |
| `src/workers/world-worker.js` | 3 个含 buffer 的 handler | **改**：`gen` / `mesh` / `light` 的 `return` 改为 `{ result, transfer }` |
| `src/tests/test-worker-pool.html` | RPC 协议 fixture | **改**：新增 6 项回包 transfer 判据 |
| `src/tests/test-worker-gen.html` | 真实 worker 往返 fixture | **改**：新增 detach + 内容判据 |
| `src/core/scheduler.js` | 主线程消费方 | **不动**（设计稿 §4） |

`worker-pool` 已在 `tools/test-tiers.mjs:34` 登记，**无需改分档清单**。

---

### Task 1: `installRpcHandler` 支持回包 transfer（协议层）

**Files:**
- Modify: `src/core/worker-pool.js:102-118`（`installRpcHandler`）
- Test: `src/tests/test-worker-pool.html`

**Interfaces:**
- Consumes: 无（首个任务）
- Produces: `installRpcHandler(handlers)` 的 handler **新返回契约** —— handler 可返回 `{ result, transfer }`（`transfer: Transferable[]`，可含假值，内部过滤）或**裸 `result`**（向后兼容，视为 `transfer: []`）。主线程 `WorkerPool._onMessage` 收到的 `msg.result` **形状不变**（仍是 handler 的 `result` 本体，不是 `{result, transfer}` 包装）。

- [ ] **Step 1: 写失败测试（6 项新判据进 `src/tests/test-worker-pool.html`）**

在 `workerCode` 的 `installRpcHandler({...})` 里**追加** 5 个 handler（既有 4 个一字不动）：

```js
      // 回包 transfer：返回 { result, transfer }，主线程拿到 result 本体、worker 侧 buffer 被 detach
      replyTransfer: (payload) => {
        const arr = new Float32Array(payload.n);
        arr.fill(7);
        return { result: { n: payload.n, buf: arr.buffer }, transfer: [arr.buffer] };
      },
      // 裸 result：向后兼容，4 个无 buffer 的真实 handler 走这条
      replyPlain: (payload) => ({ got: payload }),
      // transfer 列表含 null：light handler 的异常分支形态，不得抛 DataCloneError
      replyNullTransfer: () => ({ result: { light: null }, transfer: [null] }),
      // transfer 列表含重复 buffer：规范要求必须抛 DataCloneError（§5.2b）
      replyDuplicate: () => {
        const buf = new Float32Array(2).buffer;
        return { result: { buf }, transfer: [buf, buf] };
      },
      // result 与 transfer 引用不同 buffer：必须抛 DataCloneError（§5.2c）
      replyMismatch: () => {
        const a = new Float32Array(2).buffer;
        const b = new Float32Array(2).buffer;
        return { result: { buf: a }, transfer: [b] };
      },
```

在 `run()` 的 `pool.dispose()` **之前**追加：

```js
    // 7. 回包 transfer：主线程拿到内容正确 + worker 侧 buffer 已 detach
    const r7 = await pool.call('replyTransfer', { n: 8 }).promise;
    check('reply transfer content', new Float32Array(r7.buf).every((v) => v === 7));
    check('reply transfer detached', r7.n === 8 && r7.buf.byteLength === 32);

    // 8. 裸 result 向后兼容
    const r8 = await pool.call('replyPlain', { v: 9 }).promise;
    check('plain result still works', r8.got.v === 9);

    // 9. transfer 列表含 null 不抛错
    let nullOk = false;
    try {
      const r9 = await pool.call('replyNullTransfer', {}).promise;
      nullOk = r9.light === null;
    } catch (e) { nullOk = false; }
    check('null in transfer list tolerated', nullOk);

    // 10. 重复 buffer 必须抛 DataCloneError（§5.2b，不得静默去重）
    let dupThrew = false;
    try { await pool.call('replyDuplicate', {}).promise; } catch (e) { dupThrew = /duplicate|DataClone/i.test(String(e && e.message)); }
    check('duplicate buffer in transfer list throws', dupThrew);

    // 11. result 与 transfer 不同源必须抛 DataCloneError（§5.2c）
    let mismatchThrew = false;
    try { await pool.call('replyMismatch', {}).promise; } catch (e) { mismatchThrew = /DataClone|clone|transfer/i.test(String(e && e.message)); }
    check('mismatched result/transfer throws', mismatchThrew);
```

> ⚠️ **判据 10/11 的 RED 状态**：这两条在**实现前就应该是绿的** ——
> 现状下 `installRpcHandler` 不传 transfer ⇒ `transfer` 列表被忽略 ⇒ 两个 handler 都**正常返回**（不抛错）
> ⇒ **判据 10/11 在 RED 阶段会红**（因为它们期望抛错，但现状不抛）⇒ **正是 RED**。
>
> ⚠️ **判据 10/11 的 message 匹配用宽松正则**：Chromium 的具体措辞可能变化
> （`ArrayBuffer at index 1 is a duplicate` / `ArrayBuffer at index 0 is not detachable` 等），
> **匹配关键字而非精确串**，避免把「实现正确」误判成「判据红」。
> 若实测发现两个 handler 都不抛错（两者被当作普通回包）⇒ **判据本身需要重新核对浏览器行为**，停下报告。
>
> ⚠️ **`reply transfer detached` 的判据说明**：`r7.buf.byteLength === 32` 证明主线程拿到的是**完整** buffer；
> worker 侧 detach 无法从主线程直接观测，故判据取「**内容正确 + 主线程 buffer 未被提前 detach**」。
> worker 侧 detach 的**直接**证据在 Task 2/3 的真实 worker 判据里取（`test-worker-gen.html` + console 取证）。

- [ ] **Step 2: 跑测试确认 RED**

Run: `npx playwright test tests/worker-pool.spec.mjs`
（该 spec 已存在，`tests/worker-pool.spec.mjs:4` 驱动 `/src/tests/test-worker-pool.html`；
`worker-pool` 已在 `tools/test-tiers.mjs:34` 登记为 CORE 档）
Expected: FAIL —— `reply transfer content` / `reply transfer detached` / `plain result still works` / `null in transfer list tolerated` / `duplicate buffer in transfer list throws` / `mismatched result/transfer throws` 中**至少 5 项红**
（现状下 `replyTransfer` 的 `result` 被 `installRpcHandler` 原样回传 ⇒ 主线程拿到的是 `{result, transfer}` 包装而非 `result` 本体 ⇒ `r7.buf` 为 `undefined` ⇒ `new Float32Array(undefined)` 得空数组 ⇒ `.every` 返回 `true` 但 `r7.buf.byteLength` 为 `undefined` ⇒ 判据红；
判据 10/11 红的原因是**现状下 transfer 列表被忽略 ⇒ 两个 handler 都不抛错**）。

> ⚠️ **若判据 10/11 在 RED 阶段不红（现状下就抛错了）** ⇒ 停下核对：`installRpcHandler` 现状是
> `self.postMessage({...})` **无第二参数**，不可能因 transfer 列表抛错。
> 唯一可能：`replyDuplicate` / `replyMismatch` 的 `transfer` 字段被当成**普通数据**传回主线程，
> 而主线程读到 `r.transfer` 时两个 handler 确实不抛 ⇒ 判据**应当红**。
> **若实测不红，说明判据写错了，停下报告。**

- [ ] **Step 3: 实现 `installRpcHandler` 的 transfer 支持**

`src/core/worker-pool.js` 的 `installRpcHandler`（现 102~118 行）—— 把成功分支的 `postMessage` 改为带 transfer：

```js
    try {
      const out = await handler(msg.payload);
      // 形态 A：handler 显式声明 { result, transfer }；裸返回值视为「无 transfer」（向后兼容）。
      // `filter(Boolean)` 是载荷性的 —— light handler 的 `light` 字段在异常分支为 null
      // （world-worker.js:171），null 进 transfer 列表会让 postMessage 抛 DataCloneError。
      const hasEnvelope = out && typeof out === 'object' && 'result' in out && 'transfer' in out;
      const result = hasEnvelope ? out.result : out;
      const transfer = hasEnvelope ? (out.transfer || []).filter(Boolean) : [];
      self.postMessage({ __rpc: true, id: msg.id, ok: true, result }, transfer);
    } catch (err) {
```

> **判据 `'result' in out && 'transfer' in out` 是刻意的**：只认**两个键都在**的形状，
> 避免把「恰好有个叫 `result` 字段的普通回包」误判成套封（那会静默吞掉真实 result）。

- [ ] **Step 4: 跑测试确认 GREEN**

Run: 同 Step 2
Expected: PASS —— 既有 6 项（`echo roundtrip` / `parallel dispatch` / `error propagation` / `transfer result` / `buffer detached` / `cancelled call dropped` / `pool healthy after cancel`）+ 新增 6 项**全绿**。

> ⚠️ **若判据 10/11 在 GREEN 后仍红**（即 transfer 生效了但浏览器**不**抛错）⇒
> **停下报告，不改判据、不放宽正则** —— 先核对 Chromium 实际行为：
> 可能两个 handler 的错误被 `installRpcHandler` 的 `catch` 转成了 `{ ok: false, error }`（那 `pool.call` 会 reject，
> `catch (e)` 里拿到的就是 `Error('worker task failed')` 之类，**正则可能匹配不上**）。
> **若确实如此，判据应改为断言「promise reject」而非匹配 message 关键字**。

- [ ] **Step 5: 跑 `npm run check` 确认架构与 lint**

Run: `npm run check`
Expected: `check:arch` ✓ / `lint` 0 errors。
（`check:data` 若因外部源图缺失报红 —— `~/jaylli/mc/minecraft-assets-1/.../terracotta.png` —— **与本改动无关**，记录即可。）

- [ ] **Step 6: 负向验证 N2（去掉 transfer 参数必须真 FAIL）**

用 `edit` 把 Step 3 的 `self.postMessage({...}, transfer)` 改回 `self.postMessage({...})`（**去掉第二个参数**），
**读回源码确认落地**（`read` 该行），然后：

Run: 同 Step 2
Expected: **FAIL** —— `reply transfer detached` 红（`r7.buf.byteLength` 不再是 32，因主线程拿到的是套封）。

还原：用 `cp` 副本还原（**禁 `git checkout`**），还原后重跑确认 GREEN。

- [ ] **Step 7: 负向验证 N4（破坏向后兼容必须真 FAIL）**

用 `edit` 把 Step 3 的 `hasEnvelope` 判定改成**只判 `'result' in out`**（去掉 `&& 'transfer' in out`），
**读回源码确认落地**，然后：

Run: 同 Step 2
Expected: **FAIL** —— `echo roundtrip` 红（`echo` handler 返回 `{ got: payload }`，无 `result` 键 ⇒ 不受影响；
但 `replyPlain` 返回 `{ got: payload }` 同样无 `result` 键 ⇒ **本判据不会红**）。

> ⚠️ **本负向验证的设计缺陷**：现有 handler 的裸返回值都**不含 `result` 键**，
> 所以「只判 `'result' in out`」这个注入**测不出问题**。**故 N4 的注入改为**：
> 把 `hasEnvelope` 整行**删掉**、改为 `const result = out; const transfer = [];`
> （即完全不支持套封）⇒ `reply transfer content` 与 `reply transfer detached` **必须红**。
> **这才是「破坏向后兼容 / 不支持 transfer」的真实负向形态。**

Run: 同 Step 2
Expected: **FAIL** —— `reply transfer content` + `reply transfer detached` 红。

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 8: 提交**

```bash
git add src/core/worker-pool.js src/tests/test-worker-pool.html
git commit -m "feat(rpc): installRpcHandler 回包支持 transfer（形态 A 显式声明）"
```

---

### Task 2: `gen` handler 回包 transfer

**Files:**
- Modify: `src/workers/world-worker.js:108-117`（`gen` 的 return）
- Test: `src/tests/test-worker-gen.html`

**Interfaces:**
- Consumes: Task 1 的 `{ result, transfer }` 契约
- Produces: `gen` 回包**字段形状不变** —— 主线程仍收到 `{ cx, cz, blocks, meta, light, nonEmpty }`（**不是**套封）。

- [ ] **Step 1: 写失败测试（`test-worker-gen.html` 追加判据 + 观测 worker 侧 detach）**

⚠️ **本 Task 的判据不能靠主线程达成**：结构化克隆**也**会给出满长度的 buffer，
所以「主线程 buffer 长度」**无法区分 transfer 与克隆** ⇒ **真正的判据是 worker 侧 detach**。

**(a) 在 `test-worker-gen.html` 追加内容判据**（既有断言一字不动，置于 `check('gen returns buffers', ...)` 之后）：

```js
    // 回包 transfer 不改变内容：4 个 buffer 解包后与既有断言同口径
    check('gen reply content intact after transfer',
      new Uint8Array(r.nonEmpty).length === 8 && new Uint16Array(r.blocks).length === 32768
      && new Uint8Array(r.meta).length === 32768 && new Uint8Array(r.light).length === 32768);
```

**(b) 观测 worker 侧 detach（临时改动，不留生产代码）**：在 `world-worker.js` 的 `gen` handler 里
`return` 之后**无法**读到 detach（transfer 发生在 `installRpcHandler` 的 `postMessage`），
**故改为在 `installRpcHandler` 的 `postMessage` 之后插一行观测**：

```js
      // 临时取证：transfer 后这些 buffer 的 byteLength 必须为 0（Task 2/3 用，验完移除）
      console.log('rpc-transfer-detach', JSON.stringify(transfer.map((t) => t.byteLength)));
```

并确认 `tests/worker-gen.spec.mjs` 里有 `page.on('console', ...)` 采集（没有则加），
把采集到的行存进 `window.__DETACH_LOG__` 或直接断言。

- [ ] **Step 2: 跑测试确认 RED**

Run: `npx playwright test tests/worker-gen.spec.mjs`（该 spec 已存在，`tests/worker-gen.spec.mjs:4` 驱动 `/src/tests/test-worker-gen.html`）
Expected: **RED 的判据是 console 行**：现状下 `gen` 返回裸 `result`（无套封）⇒
`installRpcHandler` 的 `transfer` 为 `[]` ⇒ **日志行不会出现或为空数组** ⇒
「gen 的 4 个 buffer 已 detach」**不成立**。
（同时 `gen reply content intact after transfer` **本应就绿** —— transfer 不改内容，它是回归护栏而非 RED 判据。）

- [ ] **Step 3: 实现 `gen` 的套封 return**

`src/workers/world-worker.js` 的 `gen`（现 108~117 行）—— 把现有的 `return {...}` 整段换成：

```js
    const nonEmpty = scanNonEmptySections(column.blocks).buffer;
    return {
      result: {
        cx: p.cx, cz: p.cz,
        blocks: column.blocks.buffer,
        meta: column.meta.buffer,
        light: column.light.buffer,
        // 非空 section 位图（issue #5 修正版）：8 字节，随其余 buffer 一起 transfer。
        // （旧注释写「走结构化克隆（回包无 transfer 参数）」，该前提已被本改动消除。）
        nonEmpty,
      },
      transfer: [column.blocks.buffer, column.meta.buffer, column.light.buffer, nonEmpty],
    };
```

> ☠️ **`nonEmpty` 必须先存进局部变量**：`scanNonEmptySections(...)` 每次调用都新建一个 buffer，
> 若在 `result` 和 `transfer` 里各调一次 ⇒ **两者不是同一个 buffer** ⇒
> `postMessage` 抛 `DataCloneError`（transfer 列表里的 buffer 不在消息中）。
> 同理 `column.blocks.buffer` / `column.meta.buffer` / `column.light.buffer` 多次取 `.buffer` **返回同一个对象**（不新建），
> 故这三个不需要额外局部变量 —— **但写进局部变量更不易错，推荐统一**。

- [ ] **Step 4: 跑测试确认 GREEN**

Run: 同 Step 2
Expected: PASS —— `test-worker-gen.html` 全部判据绿，**且 Step 1(b) 的 console 行显示 4 个 buffer 的 `byteLength` 全为 `0`**。

> ☠️ **冻结断言纪律**：`test-worker-gen.html` 有 **`gen p95 < 8ms`** 这条**冻结断言**（`check('gen p95 < 8ms', results.genP95 < 8)`）。
> transfer **应该让它变快**。**若实测反而变慢而变红 ⇒ 停下报告，不擅自改断言、不放宽阈值**
> （项目规则：计划里标「冻结」的数字不符时停下来报告）。
> 同理 `light: no sun shadow` / `light: no gradient` 等**语义断言**也不得因本改动变红。

- [ ] **Step 5: 负向验证 N5（`gen` 漏 `nonEmpty` 必须真 FAIL）**

用 `edit` 把 `transfer` 列表里的 `nonEmpty` 删掉（改成只含前三个），**读回源码确认落地**。

Run: 同 Step 2
Expected: **FAIL** —— Step 1(b) 的 console 行显示**只有 3 个 `0`**（`nonEmpty` 未 detach）⇒ 判据红。

> ⚠️ **本负向验证完全依赖 console 取证**：`nonEmpty` 漏 transfer 时主线程内容**仍然全对**
> （它只是改走克隆）⇒ `test-worker-gen.html` 的所有数值判据**全绿**。
> **这正是「漏一个 buffer = 静默失效」的形态。不可省取证。**

还原：`cp` 副本（**移除临时 console.log**），重跑确认 GREEN。

- [ ] **Step 5b: 负向验证 N6（`nonEmpty` 写成两次调用必须真 FAIL）**

**目的**：钉住 §5.2c —— `result.nonEmpty` 与 `transfer` 里的 `nonEmpty` **必须是同一个 buffer 对象**。

用 `edit` 把 Step 3 的实现改成**两次调用**（去掉局部变量），**读回源码确认落地**：

```js
    return {
      result: {
        cx: p.cx, cz: p.cz,
        blocks: column.blocks.buffer,
        meta: column.meta.buffer,
        light: column.light.buffer,
        nonEmpty: scanNonEmptySections(column.blocks).buffer,   // ← 第 1 次调用
      },
      transfer: [
        column.blocks.buffer, column.meta.buffer, column.light.buffer,
        scanNonEmptySections(column.blocks).buffer,            // ← 第 2 次调用（不同 buffer）
      ],
    };
```

Run: 同 Step 2
Expected: **FAIL** —— `gen` RPC **抛 `DataCloneError`**（transfer 列表里的 buffer 不在消息中）
⇒ `pool.call('gen', ...)` **reject** ⇒ `test-worker-gen.html` 的 `run()` 走 `catch`
⇒ `window.__WORKER_GEN_RESULTS__ = { passed: 0, failed: 1, errors: [String(e)] }` ⇒ **spec 红**。

> ⚠️ **与 N5 的区别**：N5（漏 `nonEmpty`）是**静默失效** —— 数值判据全绿，必须靠 console 取证；
> **N6 是响亮失败** —— 直接抛错、spec 红。**两者不可互相代替。**

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 5c: 负向验证 N7（transfer 列表含重复 buffer 必须真 FAIL）**

**目的**：钉住 §5.2b —— **不得**为了容错做静默去重。

用 `edit` 把 `transfer` 改成含重复项，**读回源码确认落地**：

```js
      transfer: [column.blocks.buffer, column.blocks.buffer, column.meta.buffer, column.light.buffer, nonEmpty],
```

Run: 同 Step 2
Expected: **FAIL** —— `gen` RPC 抛 `DataCloneError`（`ArrayBuffer at index 1 is a duplicate`）
⇒ spec 红。

> ⚠️ **本条验证的是「实现里没有静默去重」**：若实现里写了 `[...new Set(transfer)]`，
> 本负向验证会**仍然绿**（去重后不抛错）⇒ **那就是实现错了** ——
> 静默去重会掩盖「同一 buffer 被两处引用」的逻辑错误。**若本条不红，停下报告。**

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 6: 提交**

```bash
git add src/workers/world-worker.js src/tests/test-worker-gen.html
git commit -m "feat(rpc): gen 回包 transfer 4 个 buffer（blocks/meta/light/nonEmpty）"
```

---

### Task 3: `mesh` + `light` handler 回包 transfer

**Files:**
- Modify: `src/workers/world-worker.js:124-141`（`mesh`）、`:154-175`（`light`）
- Test: `src/tests/test-worker-pool.html`（补 `mesh` 形状的嵌套 transfer 判据）

**Interfaces:**
- Consumes: Task 1 的 `{ result, transfer }` 契约
- Produces: `mesh` 回包 `{ cx, sy, cz, version, channels: {opaque,cutout,transparent}, stats }` 与 `light` 回包 `{ cx, cz, light, version, inputs }` **字段形状不变**。

- [ ] **Step 1: 写失败测试（嵌套 transfer 判据进 `test-worker-pool.html`）**

在 `workerCode` 里**追加**（模拟 `mesh` 的两层嵌套形状 + `light` 的 null 分支）：

```js
      // mesh 形状：channels 两层嵌套，12 个 buffer
      replyNested: (payload) => {
        const mk = () => ({ positions: new Float32Array(3).buffer, uvs: new Float32Array(2).buffer,
                            packed: new Uint32Array(1).buffer, indices: new Uint32Array(3).buffer });
        const ch = { opaque: mk(), cutout: mk(), transparent: mk() };
        const transfer = [];
        for (const name of ['opaque', 'cutout', 'transparent']) {
          for (const k of ['positions', 'uvs', 'packed', 'indices']) transfer.push(ch[name][k]);
        }
        return { result: { channels: ch, count: transfer.length }, transfer };
      },
```

在 `run()` 的 `pool.dispose()` 之前追加：

```js
    // 10. 嵌套 channels 的 transfer：12 个 buffer 全部移交
    const r10 = await pool.call('replyNested', {}).promise;
    check('nested transfer count', r10.count === 12);
    check('nested transfer intact',
      r10.channels.opaque.positions.byteLength === 12 && r10.channels.cutout.uvs.byteLength === 8
      && r10.channels.transparent.indices.byteLength === 12);
```

- [ ] **Step 2: 跑测试确认 RED**

Run: 同 Task 1 Step 2
Expected: FAIL —— `nested transfer count` / `nested transfer intact` 红（现状下主线程拿到套封 ⇒ `r10.channels` 为 `undefined`）。

- [ ] **Step 3: 实现 `mesh` 的套封 return**

`src/workers/world-worker.js` 的 `mesh`（现 124~141 行）：

```js
    const result = buildSectionMesh(view, registry, _atlasMeta || {}, p.cx, p.sy, p.cz);
    const channels = {
      opaque: packGeom(result.opaque),
      cutout: packGeom(result.cutout),
      transparent: packGeom(result.transparent),
    };
    const transfer = [];
    for (const name of ['opaque', 'cutout', 'transparent']) {
      const g = channels[name];
      transfer.push(g.positions, g.uvs, g.packed, g.indices);
    }
    return {
      result: { cx: p.cx, sy: p.sy, cz: p.cz, version: p.version, channels, stats: result.stats },
      transfer,
    };
```

> ⚠️ **`transfer` 必须是 12 个元素**（3 通道 × 4 buffer）。漏任一个 ⇒ 该 buffer 仍走克隆 ⇒ **静默部分失效**（内容全对）。
> N3 专门验这条。

- [ ] **Step 4: 实现 `light` 的套封 return（含 null 分支）**

`src/workers/world-worker.js` 的 `light`（现 154~175 行）：

```js
    const lightBuf = center ? center.light.buffer : null;
    return {
      result: {
        cx: p.cx, cz: p.cz,
        // 中心列不在送来的列里（调用方漏送）→ light 为 null，主线程按「无结果」处理
        light: lightBuf,
        version: center ? center.version : undefined,
        inputs,
      },
      // `filter(Boolean)` 在 installRpcHandler 里统一做（Task 1 Step 3），
      // 这里 lightBuf 为 null 时列表里就是 [null]，被过滤成 [] —— 不抛 DataCloneError。
      transfer: [lightBuf],
    };
```

- [ ] **Step 5: 跑测试确认 GREEN**

Run: 同 Step 2 + Task 2 Step 2 的 spec
Expected: PASS —— 嵌套判据 2 项 + `test-worker-gen.html` 全部判据绿
（`test-worker-gen.html` 的 `light: task settled` / `light: no sun shadow` 等 4 项**必须仍绿** —— 验证 `light` 回包 transfer 不破坏写回）。

- [ ] **Step 6: 负向验证 N3（`mesh` 漏 `cutout` 通道必须真 FAIL）**

用 `edit` 把 Step 3 的循环体改成 `if (name !== 'cutout') transfer.push(g.positions, g.uvs, g.packed, g.indices);`，
**读回源码确认落地**。

Run: 同 Step 2
Expected: **FAIL** —— Task 2 Step 1(b) 那行 `rpc-transfer-detach` 的 console 输出显示
**只有 8 个 `0`**（`cutout` 的 4 个 buffer 未 detach）⇒ 判据红。

> ⚠️ **取证点与 Task 2 同一处**（`installRpcHandler` 的 `postMessage` 之后那行临时 console.log）——
> **不要**在 `mesh` handler 内部加：`return` 时 transfer 还没发生，`byteLength` 仍是满的，
> **那样取证会恒为非 0、永远“FAIL”，是假判据**。
>
> ⚠️ **本负向验证完全依赖 console 取证**：漏 `cutout` 时主线程拿到的几何**仍然全对**
> （那 4 个 buffer 只是改走克隆）⇒ `render-terrain` 的 `drawCalls` / 顶点判据**全绿**。
> **这是本 Task 的核心防线。**

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 7: 负向验证 N1（去掉 `filter(Boolean)` 必须真 FAIL）**

用 `edit` 把 Task 1 Step 3 的 `.filter(Boolean)` 删掉，**读回源码确认落地**。

Run: 同 Step 2
Expected: **FAIL** —— `null in transfer list tolerated` 红（`replyNullTransfer` 抛 `DataCloneError`）。

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 8: 跑 `npm run check` + 消费方 spec**

Run:
```bash
npm run check
npx playwright test tests/render-terrain.spec.mjs tests/m3-fullscene.spec.mjs tests/sun-shadow.spec.mjs tests/water-reflect.spec.mjs
```
Expected: `check:arch` ✓ / `lint` 0 errors；4 个消费方 spec 全绿
（`render-terrain` 的 `drawCalls < 100` 冻结门**不得**因本改动变化 —— transfer 不改几何内容）。

- [ ] **Step 9: 提交**

```bash
git add src/workers/world-worker.js src/tests/test-worker-pool.html
git commit -m "feat(rpc): mesh/light 回包 transfer（12 + 1 个 buffer，含 null 分支）"
```

---

### Task 4: 性能复测（M5）与 arm 门禁

**Files:**
- 无生产代码改动
- 产出：复测记录（写入设计稿 §7.2 或 roadmap）

**Interfaces:**
- Consumes: Task 1~3 的完整实现
- Produces: 关 profiler 的 worker 侧 `postMessage` + 主线程 `HandlePostMessage` 实测值，与设计稿 §1 的 876ms / 722ms 对照

- [ ] **Step 0: 移除 Task 2 Step 1(b) 的临时取证代码（必须先做）**

⚠️ **临时 `console.log('rpc-transfer-detach', ...)` 是在 `installRpcHandler` 里的生产代码**，
不先移除会让下面的 bench 跑在**每条回包都打一行 console** 的代码上 —— 既污染性能数据，
又违反「不留生产代码」的纪律。

用 `edit` 删掉那一行，**读回源码确认落地**（`read` `worker-pool.js` 的 `installRpcHandler`），
然后确认没有残留：

```bash
grep -n "rpc-transfer-detach" src/core/worker-pool.js src/workers/world-worker.js src/tests/*.html
```

Expected: **零命中**。
（保留在 `tests/` fixture 里的 `replyTransfer` / `replyNested` 判据**不动** —— 那是测试代码。）

- [ ] **Step 1: 关 profiler 重测 x86（设计稿 M5）**

在 x86 机器上、**不开 CPU profiler**、默认设置 `?log=0`，跑 30s 以上，量：
- worker 侧 `postMessage` 总耗时 / 条数
- 主线程 `HandlePostMessage` 总耗时 / 次数（p95 / max）

Run: 手动开 DevTools Performance 录制（**不要勾 CPU profiler**），导出后按设计稿 §8 的归因方法处理
（`traceId` 去重；样本计数口径）。

Expected: 两项**均低于**设计稿 §1 的 876ms / 722ms（同口径下）。
⚠️ **若实测无改善**：停下报告 —— 先查是否 12+4+1 个 buffer **全部**进了 transfer 列表
（用 Task 2/3 的 console.log 取证法，验完记得移除）。

- [ ] **Step 2: 跑 `npm run bench -- --check`（x86）**

Run: `npm run bench -- --check`（~5min，用 `run_in_background`）
Expected: 无回退 >10%。
⚠️ **若报回退**：停下报告，**不改阈值、不改 `docs/m3-baseline.*`**；先用交替对照定性是量化噪声还是真回退。

- [ ] **Step 3: arm 侧门禁（必须单独跑）**

**在 arm 机器上**：
Run: `npm run bench -- --check`
Expected: 无回退 >10%（`docs/m3-baseline.json` 是 `apple/metal-3` 基线，**x86 上跑它测不到 arm 行为**）。

⚠️ **回退 >10% 即停下报告** —— 不改阈值、不改基线文件。
⚠️ **arm 上的绝对收益量级未验证**：设计稿 §7.2 记的两个不确定点（`postMessage` 固定开销占比 / 统一内存）需实测才能定。

- [ ] **Step 4: 更新文档**

把 Step 1~3 的实测值写进设计稿 §7.2（新增「实测」小节）与 `docs/roadmap.md` 的版本行。
**标注平台**（x86 / arm），**不得把 x86 量级比外推到 arm**。

- [ ] **Step 5: 提交**

```bash
git add docs/
git commit -m "docs(perf): RPC 回包 transfer 实施后复测（x86 + arm）"
```

---

## Self-Review

**1. Spec coverage**（逐条对设计稿）：

| 设计稿条目 | 覆盖的 Task |
|---|---|
| §3.2 形态 A（显式声明） | Task 1 Step 3 |
| §3.3① 回包形状不统一 → per-handler | Task 2（gen）、Task 3（mesh/light） |
| §3.3② `light` 的 `null` 分支 | Task 3 Step 4 + Task 1 Step 3（`filter(Boolean)`）+ N1（Task 3 Step 7） |
| §3.3③ `nonEmpty` 8 字节一起 transfer | Task 2 Step 3 |
| §4 主线程消费方零改动 | 全局约束 + Task 3 Step 8 的消费方 spec |
| §5.1 detach 语义 / 未来复用约束 | Task 1 Step 1 判据 ②、Review Focus #4 |
| §5.2 `null` 抛 `DataCloneError` | N1 |
| **§5.2b 重复 buffer 抛错（不得静默去重）** | **Task 1 Step 1 判据 ⑩ + N7（Task 2 Step 5c）** |
| **§5.2c `result` 与 `transfer` 必须同源** | **Task 1 Step 1 判据 ⑪ + N6（Task 2 Step 5b）** |
| **§5.2d `scanNonEmptySections` 4 字节对齐不受 transfer 影响** | **无需测试（核实结论，transfer 不改 `byteOffset`）** |
| §5.3 并发安全等价 | 无需测试（语义等价） |
| §5.4 错误路径不受影响 | Task 1 Step 4（既有 `error propagation` 判据） |
| §6 判据 1（既有 6 项全绿） | Task 1 Step 4 |
| §6 判据 2（回包 transfer 生效） | Task 1 Step 1 + Task 2/3 |
| §6 判据 3（向后兼容） | Task 1 Step 1 判据 `plain result still works` + N4 |
| §6 判据 4（`null` 不抛错） | Task 1 Step 1 + N1 |
| §6 判据 5（真实 worker 逐位相同） | Task 2 Step 2/4 |
| **§6 判据 6（重复 buffer 必须抛错）** | **Task 1 Step 1 判据 ⑩ + N7** |
| **§6 判据 7（不同源必须抛错）** | **Task 1 Step 1 判据 ⑪ + N6** |
| §6 判据 8~10（check / bench / 消费方 spec） | Task 1 Step 5、Task 3 Step 8、Task 4 Step 2 |
| §6 判据 11（M5 复测） | Task 4 Step 1 |
| **§6 冻结断言纪律（`gen p95 < 8ms` 不得变慢）** | **Task 2 Step 4** |
| **临时取证代码不残留**（`rpc-transfer-detach` 不得留在生产代码） | **Task 4 Step 0** |
| §6 负向 N1~N5 | N1（Task 3 Step 7）、N2（Task 1 Step 6）、N3（Task 3 Step 6）、N4（Task 1 Step 7）、N5（Task 2 Step 5） |
| **§6 负向 N6~N7** | **N6（Task 2 Step 5b）、N7（Task 2 Step 5c）** |
| §7.3 arm 门禁 | Task 4 Step 3 |

**无缺口。**

**2. Step scan**：每个 Step 都是一个动作 + 可检查结果。**四处判据选型问题在写计划/核对时被被发现并订正**：

- Task 2 Step 2：「主线程 buffer 长度」无法区分 transfer 与克隆（结构化克隆也给满长度）⇒ 改用 worker 侧 detach console 取证
- Task 1 Step 7：注入 `'result' in out` 测不出问题（现有 handler 的裸返回值都不含 `result` 键）⇒ 改为完全移除套封支持
- **Task 1 Step 1 判据 ⑩⑪**（2026-12-09 补）：重复 buffer / 不同源两种误写形态**只在形态 A（人工手写列表）下存在**，初稿漏了
- **Task 2 Step 3 的 `nonEmpty` 局部变量**（2026-12-09 补）：初稿代码块里把 `scanNonEmptySections` 写了两遍会直接抛错，已改成局部变量形态

**这四个订正已写进对应 Step，不是留 TBD。**

**3. Type consistency**：`{ result, transfer }` 契约在 Task 1 定义，Task 2/3 消费；字段名 `result` / `transfer` 全程一致；`installRpcHandler` 的 `hasEnvelope` 判定在 Task 1 Step 3 与 Task 1 Step 7 引用一致。

**4. Review Focus**：七类输入都有对应测试（#1 → Task 1 判据 ③；#2 → Task 1 判据 ④ + N1；#3 → Task 3 判据 + N3；#4 → Task 1 判据 ②；#5 → Task 1 Step 4 既有判据；**#6 → Task 1 判据 ⑩⑪ + N6/N7**；**#7 → Task 2 Step 4**）。

**5. Proportion**：计划 4 个 Task / 约 45 个 Step，对应生产代码改动**约 30 行**（`worker-pool.js` 5 行 + 3 个 handler 的 return）。测试判据与负向验证占多数篇幅 —— **这是刻意的**：本改动的风险不在「写对」（约 30 行），而在「**漏掉某个 buffer 的静默失效**」（数值判据全绿而性能未改善）。故取证步骤（console.log 观测 detach）不可省。

> ⚠️ **本计划最关键的两条纪律**：
>
> ① **「buffer 是否真的 detach」无法从主线程观测**，而「漏一个 buffer」的表现是**内容全对、只是不零拷贝** ⇒ 数值判据零判别力。
> **故 Task 2 Step 5（N5）与 Task 3 Step 6（N3）必须用 worker 侧 `console.log` 取证**，不能只跑 fixture。
>
> ② **transfer 列表写错（重复 / 与 `result` 不同源）是形态 A 特有的人工误写**，两种都**必须抛错**（N6/N7）——
> **实现里不得为了容错做静默去重**（`[...new Set(transfer)]` 是错的），因为去重会掩盖「同一 buffer 被两处引用」的逻辑错误。
> 与 ① 相反：N6/N7 是**响亮失败**（直接 spec 红），不需要 console 取证。
