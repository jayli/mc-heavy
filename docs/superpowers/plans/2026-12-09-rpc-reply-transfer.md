# RPC 回包零拷贝（`installRpcHandler` 加 transfer）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 worker → 主线程的 RPC 回包走 `transfer` 零拷贝，消除 `installRpcHandler` 唯一出口处的结构化克隆成本。

**Architecture:** 采用**形态 A（handler 显式声明）** —— handler 返回 `{ result, transfer }`，`installRpcHandler` 取 `transfer` 过滤掉假值后作为 `postMessage` 第二个参数。**向后兼容**：返回裸 `result`（无 transfer 需求）的 handler 继续可用。主线程消费方零改动。

**Tech Stack:** 原生 ESM / Web Worker / `Transferable` / `ArrayBuffer`；无构建步骤；测试走 `src/tests/*.html` fixture + Playwright spec。

**Spec:** [`docs/superpowers/specs/2026-12-09-rpc-reply-transfer-design.md`](../specs/2026-12-09-rpc-reply-transfer-design.md)

> ⚠️ **收益量级待 M5 实测（设计稿 §0.1）** —— 本计划**不得预支**收益。
> 实施后的产出是「补齐一个早该有的能力」（设计稿 §2），而**不是**「38 秒省 1.6 秒」（已撤回）。
> **Task 4 Step 1 必须给出实测收益并据实订正设计稿 §0.1 与前序文档 §11.4 的 P1 排序。**

## Global Constraints

- **平台标注**：设计稿 x86 实测数字来自 **x86 / Intel i7-9750H / 60Hz（带 profiler）**；arm / 120Hz 未验证。
  **不得把 x86 的量级外推到 arm，也不得把 arm 的单价外推到 x86。**
  ⚠️ 设计稿 §1.1 / §5.2 / §5.2b / §5.2c / §6.1 的**语义实测在 arm64 上做**（零 flag 无 profiler）——
  它们验证的是 **Web 规范语义**，**与平台无关**，对 x86 同样成立。
- **红线 7（Worker 池 + 版本协议）**：只改 RPC **出参的传输方式**；`(columnKey, version)` 语义与版本校验逻辑**一字不动**。
- **红线 8（主线程/Worker 同构纯函数）**：`worker-pool.js` 与 `world-worker.js` **不得 import three**。
- **红线 10（module worker 不继承 import map）**：不新增任何 import。
- **红线 1（数据单一权威）**：主线程 typed array 仍是唯一权威；`_onGenResult` 的 `new Uint16Array(r.blocks)` 零拷贝包装语义不变。
- **冻结常量不动**：budget / CAPACITY / mesher 参数 / `SAMPLE_INTERVAL_MS` 等**一字不改**。
- **主线程消费方零改动**：`scheduler.js` 的 `_onGenResult` / `_onMeshResult` / `_onLightResult` / `unpackGeom` 读的字段**一个不动**。
- **测试纪律**：只跑消费本改动的 spec —— `worker-pool` / `worker-gen` / **`structure-gen`** / `scheduler-dispatch` /
  `render-terrain` / `m3-fullscene` / `sun-shadow` / `water-reflect`；**不跑 `npm test` 全套**。
  ⚠️ **最小集必须含 `structure-gen`**（真实 world-worker 往返 + genP95 10ms 冻结门）——
  `installRpcHandler` 是**全部 worker handler 的唯一出口**，`layout` / `ai` / `gen` / `mesh` / `light` 全走它，
  不能只算主线程侧消费方。
- **负向验证纪律**：注入用 `edit`（**禁 `sed -i`**），注入后**读回源码确认落地**；还原用 `cp` 副本（**禁 `git checkout`**）。
- **arm 侧纪律**：实施后 **arm 机器须单独跑 `npm run bench -- --check`**（`docs/m3-baseline.json` 生成于 2026-09-02 的 `apple/metal-3`）；回退 >10% **即停下报告，不改阈值、不改基线文件**。

## Review Focus

设计稿没写、但实现时最可能咬人的七类输入（每个都对应下方某个 Task 的测试步骤）：

1. **handler 返回裸 `result`（非 `{result, transfer}`）** —— 7 个 handler 里有 4 个无 buffer（`layout` / `atlas-meta` / `debug-flags` / `ai`），**必须继续能跑**。合理预期：零改动即工作。→ Task 1 Step 1 判据 ③。
2. **`transfer` 列表含 `null`** —— `light` handler 的 `light` 字段在「中心列不在送来的列里」时为 `null`（`world-worker.js:171`），这是**异常路径**，平时不触发。合理预期：**不抛错**。
   ⚠️ **实测抛的是 `TypeError: Failed to convert value to 'object'`，不是 `DataCloneError`**（设计稿 §5.2）——
   判据 ④ 用 try/catch 断言「不抛错」故不受影响；但 **N1 的期望措辞必须按 `TypeError` 写**。→ Task 1 Step 1 判据 ④。
3. **`mesh` 的 `channels` 是两层嵌套** —— 12 个 buffer 分散在 `channels.{opaque,cutout,transparent}.{positions,uvs,packed,indices}`，**漏掉任一个就是静默的部分克隆**（内容仍正确，只是不零拷贝 ⇒ 数值判据全绿）。合理预期：12 个全部 detach。→ Task 3 Step 1 判据 + N3。
4. **worker 侧将来复用 buffer** —— transfer 会静默 detach 掉它（读到 `byteLength === 0`，不报错）。合理预期：形态 A 让这件事**在评审时可见**（handler 不把它写进 `transfer` 列表）。→ Task 1 Step 1 判据 ②（detach 语义本身）+ 设计稿 §5.1。
5. **错误回包路径** —— `installRpcHandler` 的 `catch` 分支回 `{ ok: false, error }`，无 buffer、无 transfer。合理预期：不受影响，`boom` 用例仍 reject。→ Task 1 Step 5（既有 `error propagation` 判据不得红）。
6. **transfer 列表写错（重复 / 与 `result` 不同源）** —— 形态 A 的列表是**人工手写**的，两种误写后果**不同**：
   - **重复 buffer** ⇒ **抛 `DataCloneError`**（实测：`ArrayBuffer at index 1 is a duplicate of an earlier ArrayBuffer.`）——**响亮失败**；
   - **`result` 与 `transfer` 不同源** ⇒ **不抛错**（实测），该字段**静默退化成克隆** —— **☠️ 静默失效**。
   合理预期：重复必须抛错（**不得**静默去重）；不同源**必须靠 §6.1 取证**。
   → Task 1 Step 1 判据 ⑩（重复）+ 判据 ⑪（不同源，改为取证）+ N6（Task 2 Step 5b）/ N7（Task 2 Step 5c）。
7. **冻结断言 `gen p95 < 8ms`** —— transfer 方向为正（设计稿 §1.1：arm 上 `gen` 形状快 19µs/条）。合理预期：**不得变慢**；若变慢则**停下报告**，不改断言、不放宽阈值。
   ⚠️ **不得预期它明显改善** —— 该断言量的是 **GEN 整体**（`fillColumn` / `applyStructures` / 光照），IPC 只占一小块。→ Task 2 Step 4。
8. **零长度 buffer 的 transfer 比克隆贵**（设计稿 §3.3④，实测：三通道全空时 4.3µs → 8.5µs，**慢 96%**）——
   `mesh` 的 `cutout` / `transparent` 在多数地表 section 是空的。合理预期：若实现按 `byteLength > 0` 过滤，
   **空通道仍必须正常回包**（判据 ⑧）。**这条是可选优化，不是必须**。→ Task 3 Step 3 的可选变体。

---

## File Structure

| 文件 | 职责 | 改动 |
|---|---|---|
| `src/core/worker-pool.js` | `installRpcHandler` —— 唯一出参出口 | **改**：取 `transfer` + `.filter(Boolean)` + 传参（约 5 行） |
| `src/workers/world-worker.js` | 3 个含 buffer 的 handler | **改**：`gen` / `mesh` / `light` 的 `return` 改为 `{ result, transfer }` |
| `src/tests/test-worker-pool.html` | RPC 协议 fixture | **改**：新增回包 transfer 判据（含 §6.1 取证用的 stash + 第二条 RPC） |
| `src/tests/test-worker-gen.html` | 真实 worker 往返 fixture | **改**：新增 detach + 内容判据 |
| **`tests/worker-gen.spec.mjs`** | 驱动上面 fixture 的 spec | **改**：若取证走 console / `window.__DETACH_LOG__`，需加 `page.on('console')` 采集（**现文件没有**） |
| `src/core/scheduler.js` | 主线程消费方 | **不动**（设计稿 §4） |

`worker-pool` 已在 `tools/test-tiers.mjs:34` 登记，**无需改分档清单**。

⚠️ **取证一律走设计稿 §6.1 的 stash + 第二条 RPC**（在 fixture 的包装 worker 里做），
**不在生产代码里插 `console.log`** —— 后者测不出「漏掉的 buffer」、gen/mesh 混跑分不清、且必须事后移除。

---

### Task 1: `installRpcHandler` 支持回包 transfer（协议层）

**Files:**
- Modify: `src/core/worker-pool.js:102-118`（`installRpcHandler`）
- Test: `src/tests/test-worker-pool.html`

**Interfaces:**
- Consumes: 无（首个任务）
- Produces: `installRpcHandler(handlers)` 的 handler **新返回契约** —— handler 可返回 `{ result, transfer }`（`transfer: Transferable[]`，可含假值，内部过滤）或**裸 `result`**（向后兼容，视为 `transfer: []`）。主线程 `WorkerPool._onMessage` 收到的 `msg.result` **形状不变**（仍是 handler 的 `result` 本体，不是 `{result, transfer}` 包装）。

- [ ] **Step 1: 写失败测试（新增判据进 `src/tests/test-worker-pool.html`）**

⚠️ **取证方案（设计稿 §6.1）**：**不得**在生产代码 `installRpcHandler` 里插 `console.log` ——
它测不出「漏掉的 buffer」（漏掉的不在 `transfer` 数组里）、`gen`/`mesh` 混跑分不清、且必须事后移除。
改为在 fixture 的 **`workerCode` 里包一层**：递归收集 handler 返回值里**全部** `ArrayBuffer`
（含 handler 漏掉的）挂到 `self.__stash`，发完后用**第二条 RPC** 读 `byteLength`。

在 `workerCode` 顶部（`installRpcHandler` 之前）加：

```js
    const walk = (v, seen, out) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return out;
      seen.add(v);
      if (v instanceof ArrayBuffer) { out.push(v); return out; }
      if (ArrayBuffer.isView(v)) { out.push(v.buffer); return out; }
      for (const k of Object.keys(v)) walk(v[k], seen, out);
      return out;
    };
    // 把真实 handler 包一层：调完挂 stash（发包前），installRpcHandler 发完后第二条 RPC 读长度
    const withStash = (handlers) => {
      const out = {};
      for (const [name, fn] of Object.entries(handlers)) {
        out[name] = async (payload) => {
          const r = await fn(payload);
          self.__stash = walk(r, new Set(), []);
          return r;
        };
      }
      out.readStash = () => ({ lens: (self.__stash || []).map((x) => x.byteLength) });
      return out;
    };
```

然后把 `installRpcHandler({...})` 改成 `installRpcHandler(withStash({ ... }))`（**既有 4 个 handler 一字不动**），
并**追加** 5 个 handler：

```js
      // 回包 transfer：返回 { result, transfer }，主线程拿到 result 本体、worker 侧 buffer 被 detach
      replyTransfer: (payload) => {
        const arr = new Float32Array(payload.n);
        arr.fill(7);
        return { result: { n: payload.n, buf: arr.buffer }, transfer: [arr.buffer] };
      },
      // 裸 result：向后兼容，4 个无 buffer 的真实 handler 走这条
      replyPlain: (payload) => ({ got: payload }),
      // transfer 列表含 null：light handler 的异常分支形态，不得抛错（实测抛 TypeError 非 DataCloneError）
      replyNullTransfer: () => ({ result: { light: null }, transfer: [null] }),
      // transfer 列表含重复 buffer：规范要求必须抛 DataCloneError（§5.2b）—— 响亮失败
      replyDuplicate: () => {
        const buf = new Float32Array(2).buffer;
        return { result: { buf }, transfer: [buf, buf] };
      },
      // result 与 transfer 引用不同 buffer：不抛错，**静默退化成克隆**（§5.2c 实测）—— 必须取证
      replyMismatch: () => {
        const a = new Float32Array(2).buffer;
        const b = new Float32Array(2).buffer;
        return { result: { buf: a }, transfer: [b] };
      },
```

在 `run()` 的 `pool.dispose()` **之前**追加：

```js
    // 7. 回包 transfer：主线程拿到 result 本体（不是套封）+ worker 侧 buffer 已 detach
    const r7 = await pool.call('replyTransfer', { n: 8 }).promise;
    check('reply transfer unwrapped', r7 && r7.n === 8 && r7.buf instanceof ArrayBuffer);
    check('reply transfer content', r7.buf && new Float32Array(r7.buf).every((v) => v === 7));
    check('reply transfer main-side intact', r7.buf && r7.buf.byteLength === 32);
    const s7 = await pool.call('readStash', {}).promise;
    check('reply transfer worker-side detached', s7.lens.length === 1 && s7.lens[0] === 0);

    // 8. 裸 result 向后兼容
    const r8 = await pool.call('replyPlain', { v: 9 }).promise;
    check('plain result still works', r8.got.v === 9);

    // 9. transfer 列表含 null 不抛错（实测抛的是 TypeError，不是 DataCloneError）
    let nullOk = false;
    try {
      const r9 = await pool.call('replyNullTransfer', {}).promise;
      nullOk = r9.light === null;
    } catch (e) { nullOk = false; }
    check('null in transfer list tolerated', nullOk);

    // 10. 重复 buffer 必须抛 DataCloneError（§5.2b，不得静默去重）—— 响亮失败
    let dupThrew = false;
    try { await pool.call('replyDuplicate', {}).promise; } catch (e) { dupThrew = /duplicate|DataClone/i.test(String(e && e.message)); }
    check('duplicate buffer in transfer list throws', dupThrew);

    // 11. result 与 transfer 不同源：**不抛错**（§5.2c 实测），必须靠 worker 侧取证
    let mismatchRes = null;
    try { mismatchRes = await pool.call('replyMismatch', {}).promise; } catch (e) { mismatchRes = null; }
    check('mismatched result/transfer does not throw', mismatchRes !== null);
    const s11 = await pool.call('readStash', {}).promise;
    // stash 含 result.buf(8B) 与 transfer 里那个(8B)：两者都应 detach（stash 顺序 = walk 顺序）
    check('mismatched result/transfer fully detached', s11.lens.length === 2 && s11.lens.every((x) => x === 0));
```

> ⚠️ **判据 ⑩/⑪ 的 RED 状态已按实测重定**：
> - **⑩（重复）**：现状下 `transfer` 列表被忽略 ⇒ 不抛错 ⇒ **RED ✓**；GREEN 后必须抛 `DataCloneError`。
>   **注意**：`installRpcHandler` 的 `catch` 会把它转成 `{ ok: false, error }` ⇒ `pool.call` **reject**，
>   `e.message` 是 `String(err.message)` 里的原文（实测 `Transfer list contains duplicate ArrayBuffer` /
>   Chromium `ArrayBuffer at index 1 is a duplicate of an earlier ArrayBuffer.`）⇒ **正则 `duplicate|DataClone` 能匹配**。
> - **⑪（不同源）**：**旧版写「必须抛错」不成立** —— 实测 `postMessage` **正常发送不抛错**，
>   transfer 列表里那个 buffer 被静默 detach，消息里那个照常克隆。
>   ⇒ **判据改为「不抛错 + 两个 buffer 都 detach」**。现状（RED）下主线程拿到的是套封 ⇒
>   `mismatchRes.buf` 为 `undefined`，但 `mismatchRes !== null` **仍成立** ⇒ **这条在 RED 阶段是绿的**（它是护栏）；
>   真正的 RED 判据是 **`reply transfer worker-side detached`**（现状下 transfer 未生效 ⇒ stash 长度非 0）。
>
> ⚠️ **判据 7 的三个子项分工**（旧版只有两个，且 `content` 是恒真判据）：
> `reply transfer unwrapped` / `reply transfer main-side intact` 钉「主线程拿到 result 本体」，
> `reply transfer worker-side detached` 钉「**真的走了 transfer**」——
> **后者是唯一的真 RED 判据**（旧版的 `new Float32Array(undefined).every()` 恒真，已删）。
>
> ⚠️ **判据 ⑪ 的 `s11.lens.length === 2`**：`walk` 按 `Object.keys` 顺序先遇到 `result.buf`（a），
> 再遇到 `transfer[0]`（b）—— **两者都在 stash 里**。若实测顺序或数量不符，停下核对 `walk` 的遍历序。

- [ ] **Step 2: 跑测试确认 RED**

Run: `npx playwright test tests/worker-pool.spec.mjs`
（该 spec 已存在，`tests/worker-pool.spec.mjs:4` 驱动 `/src/tests/test-worker-pool.html`；
`worker-pool` 已在 `tools/test-tiers.mjs:34` 登记为 CORE 档）
Expected: FAIL —— **至少 5 项红**：
`reply transfer unwrapped`（主线程拿到套封，`r7.n` 为 `undefined`）/ `reply transfer content`（`r7.buf` 为 `undefined` ⇒
`r7.buf &&` 短路 ⇒ **红**；旧版的 `new Float32Array(undefined).every()` 恒真已修）/ `reply transfer main-side intact` /
**`reply transfer worker-side detached`**（现状 transfer 未生效 ⇒ stash 长度非 0）/
`duplicate buffer in transfer list throws`（现状不抛错）/
`mismatched result/transfer fully detached`（现状 stash 长度非 0）。

> ⚠️ **预期绿的项**（护栏，不是 RED 判据）：`plain result still works` / `null in transfer list tolerated` /
> `mismatched result/transfer does not throw`。
>
> ⚠️ **若 `duplicate buffer in transfer list throws` 在 RED 阶段不红** ⇒ 停下核对：
> 现状 `installRpcHandler` 是 `self.postMessage({...})` **无第二参数**，不可能因 transfer 列表抛错
> ⇒ 该判据**应当红**。**若实测不红，说明判据写错了，停下报告。**
>
> ⚠️ **若 `reply transfer worker-side detached` 在 RED 阶段不红** ⇒ 说明 stash 包装没生效
> （如 `withStash` 未包住 / 第二条 RPC 读的是别的 handler 的 stash）⇒ **停下核对，不得直接改判据**。

- [ ] **Step 3: 实现 `installRpcHandler` 的 transfer 支持**

`src/core/worker-pool.js` 的 `installRpcHandler`（现 102~118 行）—— 把成功分支的 `postMessage` 改为带 transfer：

```js
    try {
      const out = await handler(msg.payload);
      // 形态 A：handler 显式声明 { result, transfer }；裸返回值视为「无 transfer」（向后兼容）。
      // `filter(Boolean)` 是载荷性的 —— light handler 的 `light` 字段在异常分支为 null
      // （world-worker.js:171），null 进 transfer 列表会让 postMessage 抛 TypeError
      // （实测：`Failed to convert value to 'object'`，不是 DataCloneError）。
      const hasEnvelope = out && typeof out === 'object' && 'result' in out && 'transfer' in out;
      const result = hasEnvelope ? out.result : out;
      const transfer = hasEnvelope ? (out.transfer || []).filter(Boolean) : [];
      self.postMessage({ __rpc: true, id: msg.id, ok: true, result }, transfer);
    } catch (err) {
```

> **判据 `'result' in out && 'transfer' in out` 是刻意的**：只认**两个键都在**的形状，
> 避免把「恰好有个叫 `result` 字段的普通回包」误判成套封（那会静默吞掉真实 result）。
> 已核实 4 个无 buffer 的真实 handler 返回值（`layout` 的 region 对象 / `ai` 的 `{updates}` /
> `atlas-meta` / `debug-flags` 的 `true`）**均不含 `result` 键**。

- [ ] **Step 4: 跑测试确认 GREEN**

Run: 同 Step 2
Expected: PASS —— 既有 6 项（`echo roundtrip` / `parallel dispatch` / `error propagation` / `transfer result` / `buffer detached` / `cancelled call dropped` / `pool healthy after cancel`）+ 新增 11 项**全绿**。

> ⚠️ **若判据 ⑩（重复）在 GREEN 后仍红** ⇒ 核对 `e.message`：
> `installRpcHandler` 的 `catch` 会把 `DataCloneError` 转成 `{ ok: false, error: String(err.message) }` ⇒
> `pool.call` reject 的是 `new Error(msg.error)`，**message 是原文** ⇒ 正则应能匹配。
> **若确实匹配不上，判据应改为断言「promise reject」而非匹配关键字**（不得放宽成恒真）。
>
> ⚠️ **判据 ⑪ 在 GREEN 后应当绿**（两个 buffer 都 detach）。**若它红** ⇒ 说明「不同源」的
> 实际 detach 行为与 §5.2c 的实测不符 ⇒ **停下报告，不改判据**。

- [ ] **Step 5: 跑 `npm run check` 确认架构与 lint**

Run: `npm run check`
Expected: `check:arch` ✓ / `lint` 0 errors。
（`check:data` 若因外部源图缺失报红 —— `~/jaylli/mc/minecraft-assets-1/.../terracotta.png` —— **与本改动无关**，记录即可。）

- [ ] **Step 6: 负向验证 N2（去掉 transfer 参数必须真 FAIL）**

用 `edit` 把 Step 3 的 `self.postMessage({...}, transfer)` 改回 `self.postMessage({...})`（**去掉第二个参数**），
**读回源码确认落地**（`read` 该行），然后：

Run: 同 Step 2
Expected: **FAIL** —— **`reply transfer worker-side detached` 红**（stash 长度非 0：transfer 未生效）
+ `reply transfer unwrapped` / `content` / `main-side intact` 红（主线程拿到套封）
+ `mismatched result/transfer fully detached` 红。

还原：用 `cp` 副本还原（**禁 `git checkout`**），还原后重跑确认 GREEN。

- [ ] **Step 7: 负向验证 N4（破坏向后兼容必须真 FAIL）**

⚠️ **注入形态已定**（旧版的自我矛盾已解决）：**不得**用「只判 `'result' in out`」——
实测 4 个无 buffer 的真实 handler 返回值（`layout` region 对象 / `ai` `{updates}` / `true`）**均不含 `result` 键**，
所以那个注入**测不出问题**（判据不会红）。

✔ **真实负向形态**：把 `hasEnvelope` 整行**删掉**，改为 `const result = out; const transfer = [];`
（即**完全不支持套封**）—— 这才同时破坏「向后兼容」与「transfer 生效」。

**读回源码确认落地**，然后：

Run: 同 Step 2
Expected: **FAIL** —— `reply transfer unwrapped` / `reply transfer content` /
`reply transfer main-side intact` / **`reply transfer worker-side detached`** 全红。

> ⚠️ **注**：本注入下 `replyDuplicate` 也不再抛错（无 transfer 列表）⇒ `duplicate buffer in transfer list throws` 也红。
> **这是预期内的**（N2 与 N4 是同一类「不支持 transfer」注入，两者的红项集合重叠）。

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
- Test: `src/tests/test-worker-gen.html`（**新增一个取证 worker**，见 Step 1(b)）

**Interfaces:**
- Consumes: Task 1 的 `{ result, transfer }` 契约
- Produces: `gen` 回包**字段形状不变** —— 主线程仍收到 `{ cx, cz, blocks, meta, light, nonEmpty }`（**不是**套封）。

- [ ] **Step 1: 写失败测试（`test-worker-gen.html` 追加判据 + 取证 worker）**

⚠️ **本 Task 的判据不能靠主线程达成**：结构化克隆**也**会给出满长度的 buffer，
所以「主线程 buffer 长度」**无法区分 transfer 与克隆** ⇒ **真正的判据是 worker 侧 transfer 完整性**。

**(a) 在 `test-worker-gen.html` 追加内容判据**（既有断言一字不动，置于 `check('gen returns buffers', ...)` 之后）：

```js
    // 回包 transfer 不改变内容：4 个 buffer 解包后与既有断言同口径（回归护栏，非 RED 判据）
    check('gen reply content intact after transfer',
      new Uint8Array(r.nonEmpty).length === 8 && new Uint16Array(r.blocks).length === 32768
      && new Uint8Array(r.meta).length === 32768 && new Uint8Array(r.light).length === 32768);
```

**(b) 取证 worker（设计稿 §6.1，非侵入；生产代码零改动）**：
在 `test-worker-gen.html` 里新建一个 **module worker**，`import` 真实 `world-worker.js` 后
**包装 `self.postMessage`** 记录每条回包的 transfer 完整性，再发一条 `__probeRead` RPC 读回：

```js
    const probeCode = `
      import { installRpcHandler } from '${resourceUrl('src/core/worker-pool.js')}';
      import '${resourceUrl('src/workers/world-worker.js')}';   // 真实 handler 装到 self.onmessage
      const realOnMessage = self.onmessage;                     // 必须 import 之后再存
      const walk = (v, seen, acc) => {
        if (!v || typeof v !== 'object' || seen.has(v)) return acc;
        seen.add(v);
        if (v instanceof ArrayBuffer) { acc.push(v); return acc; }
        if (ArrayBuffer.isView(v)) { acc.push(v.buffer); return acc; }
        for (const k of Object.keys(v)) walk(v[k], seen, acc);
        return acc;
      };
      const realPost = self.postMessage.bind(self);
      self.__probe = [];
      self.postMessage = (msg, transfer) => {
        if (msg && msg.__rpc === true && msg.ok === true) {
          const inResult = walk(msg.result, new Set(), []);
          const tset = new Set(transfer || []);
          self.__probe.push({
            transferLen: (transfer || []).length,
            resultBufLen: inResult.length,
            missed: inResult.filter((x) => !tset.has(x)).map((x) => x.byteLength),
            orphan: (transfer || []).filter((x) => !inResult.includes(x)).map((x) => x.byteLength),
            afterLens: (transfer || []).map((x) => x.byteLength),
          });
        }
        return realPost(msg, transfer);
      };
      self.onmessage = (ev) => {
        const d = ev.data;
        if (d && d.__rpc === true && d.method === '__probeRead') {
          realPost({ __rpc: true, id: d.id, ok: true, result: { probe: self.__probe } });
          return;
        }
        return realOnMessage(ev);
      };
    `;
    const probeUrl = URL.createObjectURL(new Blob([probeCode], { type: 'text/javascript' }));
    const probePool = new WorkerPool({ workerUrl: probeUrl, size: 1 });
    await probePool.call('gen', { cx: 5, cz: 5, seed: 12345, edits: [] }).promise;
    const probe = (await probePool.call('__probeRead', {}).promise).probe;
    probePool.dispose();
    results.genTransferProbe = probe;
    const last = probe[probe.length - 1];
    check('gen transfer: no missed buffer',
      last.transferLen === 4 && last.resultBufLen === 4 && last.missed.length === 0);
    check('gen transfer: no orphan buffer', last.orphan.length === 0);
    check('gen transfer: all handed off', last.afterLens.every((x) => x === 0));
```

⚠️ **已实测的前置事实**：`gen` 回包里 4 个 buffer 合计 **131080 B**
（`blocks` 65536 / `meta` 32768 / `light` 32768 / `nonEmpty` 8），
现状（无 transfer）下探针读回 `{transferLen: 0, resultBufLen: 4, missed: [65536,32768,32768,8], orphan: [], afterLens: []}`
⇒ **`missed` 非空就是 RED**。
⚠️ **`import.meta.url` 在 blob worker 里不可用** ⇒ 必须用 `resourceUrl()` 拼绝对 URL（已核 `resource-url.js`）。

- [ ] **Step 2: 跑测试确认 RED**

Run: `npx playwright test tests/worker-gen.spec.mjs`（该 spec 已存在，`tests/worker-gen.spec.mjs:4` 驱动 `/src/tests/test-worker-gen.html`）
Expected: FAIL —— **至少 2 项红**：
`gen transfer: no missed buffer`（现状 `missed` 有 4 项）与 `gen transfer: all handed off`
（现状 `transferLen === 0` ⇒ `every` 对空数组返 `true` 恒真 ⇒ 靠 `no missed buffer` 那一项红）。
（`gen reply content intact after transfer` **本应就绿** —— transfer 不改内容，它是回归护栏而非 RED 判据。）

> ⚠️ **若 `gen transfer: no missed buffer` 不红** ⇒ 说明取证 worker 没生效
> （`import` 真实文件失败 / `self.onmessage` 存早了 / 包装没拦住）⇒ **停下核对，不得改判据**。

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
> **不抛错，但该字段静默退化成克隆**（设计稿 §5.2c 实测）—— 判据 `gen transfer: no missed buffer` 会红。
> 同理 `column.blocks.buffer` / `column.meta.buffer` / `column.light.buffer` 多次取 `.buffer` **返回同一个对象**（不新建），
> 故这三个不需要额外局部变量 —— **但写进局部变量更不易错，推荐统一**。

- [ ] **Step 4: 跑测试确认 GREEN**

Run: 同 Step 2
Expected: PASS —— `test-worker-gen.html` 全部判据绿，**且探针读回
`{transferLen: 4, resultBufLen: 4, missed: [], orphan: [], afterLens: [0,0,0,0]}`**。

> ☠️ **冻结断言纪律**：`test-worker-gen.html` 有 **`gen p95 < 8ms`** 这条**冻结断言**（`check('gen p95 < 8ms', results.genP95 < 8)`）。
> ⚠️ **不得预期它明显改善** —— 它量的是 **GEN 整体**（`fillColumn` / `applyStructures` / 光照），
> IPC 只占一小块（设计稿 §1.1：arm 上 `gen` 形状 clone→transfer 差 19µs/条）。
> **若实测反而变慢而变红 ⇒ 停下报告，不擅自改断言、不放宽阈值**
> （项目规则：计划里标「冻结」的数字不符时停下来报告）。
> 同理 `light: no sun shadow` / `light: no gradient` 等**语义断言**也不得因本改动变红。

- [ ] **Step 5: 负向验证 N5（`gen` 漏 `nonEmpty` 必须真 FAIL）**

用 `edit` 把 `transfer` 列表里的 `nonEmpty` 删掉（改成只含前三个），**读回源码确认落地**。

Run: 同 Step 2
Expected: **FAIL** —— 探针读回 `missed: [8]`（**按字节量直接指出是 `nonEmpty`**）
⇒ `gen transfer: no missed buffer` 红。

> ⚠️ **本负向验证完全依赖 Step 1(b) 的取证**：`nonEmpty` 漏 transfer 时主线程内容**仍然全对**
> （它只是改走克隆）⇒ `test-worker-gen.html` 的所有主线程数值判据**全绿**。
> **这正是「漏一个 buffer = 静默失效」的形态。不可省取证。**

还原：`cp` 副本，重跑确认 GREEN。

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
Expected: **FAIL** —— **不抛错**（§5.2c 实测），但探针读回
`missed: [8]`（result 里那个未被移交）**且** `orphan: [8]`（transfer 里那个被静默 detach）
⇒ `gen transfer: no missed buffer` 与 `gen transfer: no orphan buffer` **双红**。

> ⚠️ **N6 的类型已订正**：旧版写「N6 是响亮失败、直接抛 `DataCloneError`」**不成立**（实测）。
> **N6 与 N5 同属静默失效**（内容全对、只是不零拷贝），**必须靠取证**。
> **两者不可互相代替**：N5 验的是「列表写漏」（`missed` 非空、`orphan` 空），
> N6 验的是「同名字段不同源」（`missed` 与 `orphan` **同时**非空）—— **`orphan` 是 N6 独有的指纹**。

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 5c: 负向验证 N7（transfer 列表含重复 buffer 必须真 FAIL）**

**目的**：钉住 §5.2b —— **不得**为了容错做静默去重。

用 `edit` 把 `transfer` 改成含重复项，**读回源码确认落地**：

```js
      transfer: [column.blocks.buffer, column.blocks.buffer, column.meta.buffer, column.light.buffer, nonEmpty],
```

Run: 同 Step 2
Expected: **FAIL** —— `gen` RPC **抛 `DataCloneError`**（实测 Chromium：`ArrayBuffer at index 1 is a duplicate of an earlier ArrayBuffer.`）
⇒ `pool.call('gen', ...)` reject ⇒ `test-worker-gen.html` 的 `run()` 走 `catch`
⇒ `window.__WORKER_GEN_RESULTS__ = { passed: 0, failed: 1, errors: [String(e)] }` ⇒ **spec 红**（响亮失败）。

> ⚠️ **本条验证的是「实现里没有静默去重」**：若实现里写了 `[...new Set(transfer)]`，
> 本负向验证会**仍然绿**（去重后不抛错）⇒ **那就是实现错了** ——
> 静默去重会掩盖「同一 buffer 被两处引用」的逻辑错误。**若本条不红，停下报告。**
>
> ⚠️ **与 N5/N6 的区别**：N7 是**唯一**的响亮失败（直接抛错、spec 红）；
> N5（漏 `nonEmpty`）与 N6（不同源）都是**静默失效**，必须靠 Step 1(b) 的取证。**三者不可互相代替。**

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
  + **`src/tests/test-worker-gen.html`（复用 Task 2 Step 1(b) 的取证 worker，验真实 `mesh`/`light`）**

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
      // 空通道形状（§3.3④）：三通道全空 → 12 个零长度 buffer
      replyNestedEmpty: () => {
        const mk = () => ({ positions: new Float32Array(0).buffer, uvs: new Float32Array(0).buffer,
                            packed: new Uint32Array(0).buffer, indices: new Uint32Array(0).buffer,
                            vertexCount: 0, indexCount: 0 });
        const ch = { opaque: mk(), cutout: mk(), transparent: mk() };
        const transfer = [];
        for (const name of ['opaque', 'cutout', 'transparent']) {
          for (const k of ['positions', 'uvs', 'packed', 'indices']) transfer.push(ch[name][k]);
        }
        return { result: { channels: ch }, transfer };
      },
```

在 `run()` 的 `pool.dispose()` 之前追加：

```js
    // 12. 嵌套 channels 的 transfer：12 个 buffer 全部移交
    const r10 = await pool.call('replyNested', {}).promise;
    check('nested transfer unwrapped', r10 && r10.channels !== undefined && r10.count === 12);
    check('nested transfer intact',
      r10.channels && r10.channels.opaque.positions.byteLength === 12
      && r10.channels.cutout.uvs.byteLength === 8
      && r10.channels.transparent.indices.byteLength === 12);
    const s10 = await pool.call('readStash', {}).promise;
    check('nested transfer worker-side detached', s10.lens.length === 12 && s10.lens.every((x) => x === 0));

    // 13. 空通道（§3.3④）：12 个零长度 buffer 也必须正常回包
    const r13 = await pool.call('replyNestedEmpty', {}).promise;
    check('empty channels still reply',
      r13 && r13.channels && r13.channels.opaque.positions.byteLength === 0
      && r13.channels.transparent.indices.byteLength === 0);
```

⚠️ **判据 13 是护栏**：若实现按 §3.3④ 只 transfer **非空** buffer，空通道的 buffer 就不在列表里 ——
**但回包仍必须正常**（§6 判据 ⑧）。

- [ ] **Step 2: 跑测试确认 RED**

Run: 同 Task 1 Step 2
Expected: FAIL —— `nested transfer unwrapped` / `nested transfer intact` / `nested transfer worker-side detached` 红
（现状下主线程拿到套封 ⇒ `r10.channels` 为 `undefined`；stash 长度非 0）。
`empty channels still reply` 在 RED 阶段也红（同样拿到套封）—— 它是护栏。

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
> N3 专门验这条（**靠取证，不靠主线程数值**）。
>
> ⚠️ **可选优化（§3.3④，测得空 buffer transfer 反而贵 96%）**：把 `transfer.push(...)` 改成
> `if (g.positions.byteLength) transfer.push(g.positions, g.uvs, g.packed, g.indices);`
> （一个通道的 4 个 buffer 同生同死，判一个就够）。**若采用，判据 13 与 N3 仍必须绿**
> （N3 钉的是 `cutout` **有几何**时的情形；空通道不在列表里是**预期**）。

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
      // 这里 lightBuf 为 null 时列表里就是 [null]，被过滤成 [] —— 不抛错
      // （实测：null 进 transfer 列表抛的是 TypeError，不是 DataCloneError，§5.2）。
      transfer: [lightBuf],
    };
```

- [ ] **Step 5: 跑测试确认 GREEN**

Run: 同 Step 2 + Task 2 Step 2 的 spec
Expected: PASS —— 嵌套判据 4 项 + `test-worker-gen.html` 全部判据绿
（`test-worker-gen.html` 的 `light: task settled` / `light: no sun shadow` 等 4 项**必须仍绿** —— 验证 `light` 回包 transfer 不破坏写回）。

- [ ] **Step 6: 负向验证 N3（`mesh` 漏 `cutout` 通道必须真 FAIL）**

用 `edit` 把 Step 3 的循环体改成 `if (name !== 'cutout') transfer.push(g.positions, g.uvs, g.packed, g.indices);`，
**读回源码确认落地**。

Run: 同 Step 2
Expected: **FAIL** —— **靠 Task 2 Step 1(b) 的取证 worker**（不是 console）：发一条真实 `mesh` RPC
（`{cx:5, sy:4, cz:5, data, light, meta, version}`，用 `world.getSectionView` 造 view），
探针读回 **`missed` 非空且字节量对得上 `cutout` 的 4 个 buffer** ⇒ 判据红。

> ⚠️ **取证点**：**只能在包装 `self.postMessage` 的测试 worker 里取**（Task 2 Step 1(b)）——
> **不要**在 `mesh` handler 内部读 `byteLength`：`return` 时 transfer 还没发生，`byteLength` 仍是满的，
> **那样取证会恒为非 0、永远“FAIL”，是假判据**。
> ⚠️ **也不得**用 `installRpcHandler` 里的 `console.log(transfer.map(...))`：它只能证明「列进去的都 detach 了」，
> **漏掉的 buffer 根本不在 `transfer` 数组里** ⇒ 判别力为零。
>
> ⚠️ **本负向验证完全依赖取证**：漏 `cutout` 时主线程拿到的几何**仍然全对**
> （那 4 个 buffer 只是改走克隆）⇒ `render-terrain` 的 `drawCalls` / 顶点判据**全绿**。
> **这是本 Task 的核心防线。**
>
> ⚠️ **若采用 Step 3 的可选优化（只 transfer 非空 buffer）**，N3 的注入必须打在**有几何的 `cutout` 通道**上
> （选一个 `cutout` 非空的 section，如带树叶的）；**空 section 上 N3 测不出东西**（空 buffer 本就不在列表里）。

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 7: 负向验证 N1（去掉 `filter(Boolean)` 必须真 FAIL）**

用 `edit` 把 Task 1 Step 3 的 `.filter(Boolean)` 删掉，**读回源码确认落地**。

Run: 同 Step 2
Expected: **FAIL** —— `null in transfer list tolerated` 红。
⚠️ **抛的是 `TypeError: Failed to convert value to 'object'`，不是 `DataCloneError`**（设计稿 §5.2 实测）——
判据用 try/catch 断言「不抛错」故不受影响；**但不得把正则写成 `/DataClone/` 专项匹配**。

还原：`cp` 副本，重跑确认 GREEN。

- [ ] **Step 8: 跑 `npm run check` + 消费方 spec**

Run:
```bash
npm run check
npx playwright test tests/worker-pool.spec.mjs tests/worker-gen.spec.mjs tests/structure-gen.spec.mjs \
  tests/scheduler-dispatch.spec.mjs tests/render-terrain.spec.mjs tests/m3-fullscene.spec.mjs \
  tests/sun-shadow.spec.mjs tests/water-reflect.spec.mjs
```
Expected: `check:arch` ✓ / `lint` 0 errors；8 个 spec 全绿
（`render-terrain` 的 `drawCalls < 100` 冻结门**不得**因本改动变化 —— transfer 不改几何内容；
`structure-gen` 的 genP95 10ms 冻结门**不得变慢**）。

> ⚠️ **`structure-gen` 是最小集必需项**（Global Constraints）：`installRpcHandler` 是全部 worker handler
> 的唯一出口，`layout` / `gen` / `mesh` / `light` / `ai` 全走它。

- [ ] **Step 9: 提交**

```bash
git add src/workers/world-worker.js src/tests/test-worker-pool.html src/tests/test-worker-gen.html
git commit -m "feat(rpc): mesh/light 回包 transfer（12 + 1 个 buffer，含 null 分支）"
```

---

### Task 4: 性能复测（M5）与 arm 门禁

**Files:**
- 无生产代码改动
- 产出：复测记录（写入设计稿 §7.2 或 roadmap）

**Interfaces:**
- Consumes: Task 1~3 的完整实现
- Produces: 关 profiler 的 worker 侧 `postMessage` + 主线程 `HandlePostMessage` 实测值，
  与设计稿 §1 的 876ms / 722ms 对照 —— **并据实订正设计稿 §0.1 的「收益待实测」与前序文档 §11.4 的 P1 排序**

- [ ] **Step 0: 确认生产代码里没有取证残留**

⚠️ **取证走测试 worker 的包装 `self.postMessage`（Task 2 Step 1(b)）—— 生产代码里本来就该零残留。**
本步是**守卫**（防止有人为了取证往 `installRpcHandler` 里插 `console.log`）：

```bash
grep -rn "rpc-transfer-detach\|__probe\|__stash" src/core/worker-pool.js src/workers/world-worker.js
```

Expected: **零命中**（这些标识只允许出现在 `src/tests/*.html` 的测试 worker 里）。

- [ ] **Step 1: 关 profiler 重测 x86（设计稿 M5）**

在 x86 机器上、**不开 CPU profiler**、默认设置 `?log=0`，跑 30s 以上，量：
- worker 侧 `postMessage` 总耗时 / 条数
- 主线程 `HandlePostMessage` 总耗时 / 次数（p95 / max）

Run: 手动开 DevTools Performance 录制（**不要勾 CPU profiler**），导出后按设计稿 §8 的归因方法处理
（`traceId` 去重；样本计数口径）。

⚠️ **本步必须做双向对照（设计稿 §11.6 的 M5 原文要求）**，不是只量「加 transfer 后」：
① 先在**未改动的 HEAD 副本**上跑同一场景同一时长；② 再在**已实施**的代码上跑。
**两侧只差「回包 transfer」这一个变量**，否则无法归因。

Expected: 「加 transfer」侧的 worker 侧 `postMessage` 与主线程 `HandlePostMessage` **低于「无 transfer」侧**（同口径）。
⚠️ **不得预期「均低于 876ms / 722ms」** —— 那两个数字含 profiler 放大且分母口径与 5032 不同源（设计稿 §0.1），
**与关 profiler 的实测不可直接比**。
⚠️ **若实测无改善**：停下报告 —— 先查是否 12+4+1 个 buffer **全部**进了 transfer 列表
（用 Task 2/3 的取证 worker，验完确认生产代码零残留）。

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
⚠️ **arm 的 arm64 本机已有单向实测**（设计稿 §1.1：`gen` 形状 clone 31.7µs → transfer 12.7µs），
但**那不是同场景双向对照**，不能代替 Step 1 的 M5 口径。

- [ ] **Step 4: 更新文档（必须据实，含撤回旧结论）**

把 Step 1~3 的实测值写进设计稿 §7.2（新增「实测」小节）与 `docs/roadmap.md` 的版本行。**标注平台**（x86 / arm）。

⚠️ **同时必须做三件订正**（否则文档与实测不一致）：
1. 设计稿 **§0.1** 的「收益待实测」→ 换成本次实测值；
2. 设计稿 **§11.9** 与前序文档 `2026-12-08-section-view-hoist-bounds-design.md` 的 **§11.4 P1 行 / §11.7 G7** ——
   按实测收益重新定优先级（**若收益远小于 P2 的 `optimize()` 20~47ms 尖刺 / P3 的每帧 682ms，必须把 P1 下调**）；
3. **不得把 x86 量级外推到 arm，也不得反向**。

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
| §3.3③ `nonEmpty` 8 字节一起 transfer（且是唯一每次新建的 buffer） | Task 2 Step 3 |
| **§3.3① 订正：`layout` 实测带 8 个 `Int32Array`（13392 B），不碰** | **§9「明确不做」+ Task 1 Step 1 判据 `plain result still works`** |
| **§3.3④ 零长度 buffer transfer 反而贵 96%（可选优化）** | **Task 3 Step 1 判据 ⑬（空通道仍能回包）+ Task 3 Step 3 可选变体** |
| §4 主线程消费方零改动 | 全局约束 + Task 3 Step 8 的消费方 spec |
| §5.1 detach 语义 / 未来复用约束 | Task 1 Step 1 判据 ②、Review Focus #4 |
| **§5.2 `null` 抛 `TypeError`（不是 `DataCloneError`）** | **N1（Task 3 Step 7）+ Task 1 Step 1 判据 ④** |
| **§5.2b 重复 buffer 抛错（不得静默去重）** | **Task 1 Step 1 判据 ⑩ + N7（Task 2 Step 5c）—— 响亮失败** |
| **§5.2c `result` 与 `transfer` 必须同源（不同源是静默失效，不抛错）** | **Task 1 Step 1 判据 ⑪ + N6（Task 2 Step 5b）—— 静默，靠取证** |
| **§5.2d `scanNonEmptySections` 4 字节对齐不受 transfer 影响** | **无需测试（核实结论，transfer 不改 `byteOffset`）** |
| §5.3 并发安全等价 | 无需测试（语义等价） |
| §5.4 错误路径不受影响 | Task 1 Step 4（既有 `error propagation` 判据） |
| §6 判据 1（既有 6 项全绿） | Task 1 Step 4 |
| §6 判据 2（回包 transfer 生效） | Task 1 Step 1 + Task 2/3 |
| §6 判据 3（向后兼容） | Task 1 Step 1 判据 `plain result still works` + N4 |
| §6 判据 4（`null` 不抛错） | Task 1 Step 1 + N1 |
| §6 判据 5（真实 worker 逐位相同） | Task 2 Step 2/4 |
| **§6 判据 6（重复 buffer 必须抛错）** | **Task 1 Step 1 判据 ⑩ + N7** |
| **§6 判据 7（不同源不得抛错、但该字段必须仍零拷贝）** | **Task 1 Step 1 判据 ⑪ + N6** |
| **§6 判据 8（空通道仍能正常回包）** | **Task 3 Step 1 判据 ⑬** |
| §6 判据 9~11（check / bench / 消费方 spec 含 `structure-gen`） | Task 1 Step 5、Task 3 Step 8、Task 4 Step 2 |
| §6 判据 12（M5 复测） | Task 4 Step 1 |
| **§6 冻结断言纪律（`gen p95 < 8ms` 不得变慢）** | **Task 2 Step 4** |
| **§6.1 取证手法（包装 `self.postMessage`，生产代码零残留）** | **Task 2 Step 1(b)、Task 3 Step 6、Task 4 Step 0 守卫** |
| §6 负向 N1~N5 | N1（Task 3 Step 7）、N2（Task 1 Step 6）、N3（Task 3 Step 6）、N4（Task 1 Step 7）、N5（Task 2 Step 5） |
| **§6 负向 N6~N7** | **N6（Task 2 Step 5b，静默）、N7（Task 2 Step 5c，响亮）** |
| §7.3 arm 门禁 | Task 4 Step 3 |
| **§0.1 收益待实测（不得预支）** | **Task 4 Step 1 双向对照 + Step 4 三件订正** |
| **§11.9 前序 §11.4 P1 排序 / §11.7 G7 需订正** | **Task 4 Step 4（实施后据实订正）** |

**无缺口。**

**2. Step scan**：每个 Step 都是一个动作 + 可检查结果。**六类判据选型问题在核对时被订正**（均已写进对应 Step，不是留 TBD）：

- Task 2 Step 2：「主线程 buffer 长度」无法区分 transfer 与克隆（结构化克隆也给满长度）⇒ 改用 worker 侧取证
- Task 1 Step 7：注入 `'result' in out` 测不出问题（现有 handler 的裸返回值都不含 `result` 键）⇒ 改为完全移除套封支持
- Task 1 Step 1 判据 ⑩⑪：重复 buffer / 不同源两种误写形态**只在形态 A（人工手写列表）下存在**，初稿漏了
- Task 2 Step 3 的 `nonEmpty` 局部变量：初稿代码块里把 `scanNonEmptySections` 写了两遍
- **（2026-12-09 实测补）判据 ⑪ / N6 的类型**：旧版写「不同源必须抛 `DataCloneError`」**不成立** ——
  实测 `postMessage` 正常发送、不抛错、transfer 列表里那个静默 detach、消息里那个照常克隆
  ⇒ **N6 归入静默失效类**（与 N5/N3 同类），`orphan` 是它独有的指纹
- **（2026-12-09 实测补）§5.2 的错误类型**：`null` 进 transfer 列表抛 **`TypeError`**，不是 `DataCloneError`
- **（2026-12-09 实测补）取证方案本身**：旧版的 `console.log(transfer.map(t => t.byteLength))`
  **测不出漏掉的 buffer**（不在 `transfer` 数组里）⇒ 换成**包装 `self.postMessage`**（设计稿 §6.1，
  已实测能按字节量指出漏掉的是哪个 buffer，且生产代码零残留）

**3. Type consistency**：`{ result, transfer }` 契约在 Task 1 定义，Task 2/3 消费；字段名 `result` / `transfer` 全程一致；`installRpcHandler` 的 `hasEnvelope` 判定在 Task 1 Step 3 与 Task 1 Step 7 引用一致。

**4. Review Focus**：八类输入都有对应测试（#1 → Task 1 判据 ③；#2 → Task 1 判据 ④ + N1；
#3 → Task 3 判据 + N3；#4 → Task 1 判据 ②；#5 → Task 1 Step 4 既有判据；
#6 → Task 1 判据 ⑩⑪ + N6/N7；#7 → Task 2 Step 4；#8 → Task 3 判据 ⑬）。

**5. Proportion**：计划 4 个 Task / 约 50 个 Step，对应生产代码改动**约 30 行**（`worker-pool.js` 5 行 + 3 个 handler 的 return）。测试判据与负向验证占多数篇幅 —— **这是刻意的**：本改动的风险不在「写对」（约 30 行），而在「**漏掉某个 buffer 的静默失效**」（数值判据全绿而性能未改善）。故取证步骤不可省。

> ⚠️ **本计划最关键的三条纪律**：
>
> ① **「buffer 是否真的 transfer 了」无法从主线程观测**，而「漏一个 buffer」的表现是**内容全对、只是不零拷贝** ⇒ 数值判据零判别力。
> **故 N5（Task 2 Step 5）、N6（Task 2 Step 5b）、N3（Task 3 Step 6）必须用设计稿 §6.1 的取证 worker**
> （包装 `self.postMessage`，读 `missed` / `orphan` / `afterLens`），不能只跑 fixture。
> ⚠️ **不得用 `installRpcHandler` 里的 `console.log`** —— 它测不出漏掉的 buffer。
>
> ② **transfer 列表写错分两类**：**重复 buffer ⇒ 抛 `DataCloneError`（N7）**；
> **不同源 ⇒ 不抛错、静默退化成克隆（静默，N6）**。**实现里不得为了容错做静默去重**
> （`[...new Set(transfer)]` 是错的），因为去重会掩盖「同一 buffer 被两处引用」的逻辑错误。
> **N6 与 N7 不可互相代替；N6 与 N5 也不可互相代替（`orphan` 是 N6 独有指纹）。**
>
> ⚠️ **但 N7 的「响亮」只在 fixture 里成立**（设计稿 §5.2e）：生产里 `scheduler.js:169` / `:473` / `:629`
> 的三个 `.catch(() => {...})` **静默吞掉所有 reject、不记 console/计数器** ⇒
> **运行期零防线** —— 确定性缺陷表现为「地形/网格永远加载不出来、控制台安静」。
> ⇒ **全部防线都在测试期**：§6 判据 + §6.1 取证 worker，一个都不能省。
>
> ③ **收益不得预支**（设计稿 §0.1）：本项是「补齐一个早该有的能力」，**不是**「38 秒省 1.6 秒」。
> **Task 4 Step 1 必须做「无 transfer / 加 transfer」双向对照**（两侧只差这一个变量），
> Step 4 必须据实订正 §0.1 与前序文档 §11.4 的 P1 排序 / §11.7 的 G7。
