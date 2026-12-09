# RPC 回包零拷贝（`installRpcHandler` 加 transfer）设计

> **日期**：2026-12-09
> **来源**：2026-12-09 x86 真实游戏 trace（`Trace-20261209T000158.json`）的 **P1** 项 ——
> 见 [`2026-12-08-section-view-hoist-bounds-design.md`](2026-12-08-section-view-hoist-bounds-design.md) 的 **§11.4**。
> **性质**：补齐 RPC 层一处**早该做而未做**的能力 —— 回包方向的 `transfer`。
> **状态**：**设计已定，尚未实施**。本文件只记录方案与实测，**未改任何生产代码**。
> **实施计划**：[`docs/superpowers/plans/2026-12-09-rpc-reply-transfer.md`](../plans/2026-12-09-rpc-reply-transfer.md)
> **关联**：v3.81 的 [`2026-12-07-mesh-dispatch-time-budget-design.md`](2026-12-07-mesh-dispatch-time-budget-design.md) **§9** 记录了同一缺陷
> （「属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**」）；本设计是**兑现那个被挂起的项**。

---

## 0. 一句话结论

**给 `installRpcHandler` 的回包加 `transfer` 列表，让 worker → 主线程的 `ArrayBuffer` 走零拷贝移交而非结构化克隆。**

**这不是「优化」，是补齐一个早该有的能力**（定性见 §2）：同一套 RPC 里**派发侧已经用了 transfer**（`scheduler.js:466` / `:627`），
回包侧漏了；而 worker 侧的 `packGeom()`（`world-worker.js:76`）**本就是为了 transfer 而写的**，
只是 `installRpcHandler` 这个唯一出口没传第二个参数 ⇒ 那层打包白做，退化成克隆。

x86 trace 实测成本：worker 侧 `postMessage` **876ms / 5032 条（174µs/条）** + 主线程接收 `HandlePostMessage` **722ms / 5032 次**
（p95 821µs / max 1250µs）—— **合计约 1.6s / 38s**，是同 trace 里方案 C（`getSectionView`）收益的 **~15 倍**。

⚠️ **全部实测数字来自 x86 / Intel i7-9750H / 60Hz**；arm / 120Hz 上未验证（§7）。

---

## 1. 起因：x86 trace 的 P1

2026-12-09 的 x86 真实游戏 trace（38.2s / 2242 帧 / 58.7fps / 5 worker）里，mesh 派发段**不是**瓶颈
（派发只发生在 341/2245 帧，单帧峰值 19 个 ≪ 闸门上限 128），真正的常驻开销在 IPC 接收侧：

| 组成 | 实测 | 口径 |
|---|---:|---|
| worker 侧 `postMessage` self | **876ms / 5032 条 = 174µs/条** | 5 线程合计 |
| 主线程 `HandlePostMessage` | **722ms / 5032 次**，p95 821µs / max 1250µs | 主线程 `dur` 求和 |
| 消息总数 | **5032** | 按 `traceId` **去重**后（原始事件数 15036 是 3 倍假象，§8） |

**主线程 idle 59.1%** ⇒ 这 722ms 不在「等 CPU」，而是实打实花在反序列化上。

---

## 2. 定性：是「早该做而漏掉」，不是「设计错误」

**三条证据指向同一个结论 —— 这是架构级的遗漏，且原设计意图就是 transfer。**

### 2.1 同一套 RPC 里，派发侧用了 transfer，回包侧没有

| 方向 | 代码位置 | transfer |
|---|---|---|
| 主线程 → worker（GEN/LIGHT） | `scheduler.js:466` `{ transfer: columns.map(c => c.blocks) }` | ✅ 有 |
| 主线程 → worker（MESH） | `scheduler.js:627` `{ transfer: [view.data.buffer, view.light.buffer, view.meta.buffer] }` | ✅ 有 |
| **worker → 主线程（全部 7 个 handler）** | `worker-pool.js:113` `self.postMessage({ __rpc: true, id: msg.id, ok: true, result })` | ❌ **没有第二个参数** |

`installRpcHandler` 是**唯一**出参出口 —— 已核实 `world-worker.js` 与 `worker-pool.js` 全库只有一处
`self.onmessage =`（`worker-pool.js:103`），无第二个 message listener ⇒ **所有 handler 都受这一个出口约束**。

### 2.2 `packGeom()` 的存在本身就是「本该 transfer」的证据

`world-worker.js:76`：

```js
/** SectionGeomData → 可 transfer 的 buffer 形式 */
function packGeom(g) {
  return {
    positions: g.positions.buffer, uvs: g.uvs.buffer,
    packed: g.packed.buffer, indices: g.indices.buffer,
    vertexCount: g.vertexCount, indexCount: g.indexCount,
  };
}
```

**函数名与注释都写着「可 transfer 的 buffer 形式」** —— 若不打算 transfer，直接返回 typed array 即可，
取 `.buffer` 是多余的。**这层打包是白做的**：打包成 `ArrayBuffer` 之后仍然走结构化克隆。

### 2.3 M1 计划里明确记录了「这是当时的权宜决定」

`docs/superpowers/plans/2026-08-19-m1-voxel-core-loop.md:1119`（原文）：

> 注意：`gen` 返回的 buffer 经 structured clone 传回；调用方用 `{ transfer: [r.blocks, r.meta, r.light] }`
> 无法在响应侧 transfer（M0 RPC 响应未实现 transfer 回传——structured clone 3×128KB 约 1-2ms，M1 接受；
> **M3 调优时如需零拷贝再给 installRpcHandler 加 transfer 支持，本任务不改 worker-pool.js**）。

⇒ **这是 2026-08-19 写下的「先欠着，M3 调优时再补」**。

#### 2.3a ☠️ **M3 这个里程碑从未作为独立计划存在 —— 该承诺从一开始就没有承接方**

⚠️ **不是「过期」，是「从未被排期」**（2026-12-09 核实）：

- `docs/superpowers/plans/` 共 **80 个计划文件**，其中只有 **M0 / M1 / M2 / M4 ~ M9** —— **没有 M3**。
- 所以 M1 写下的「M3 调优时再给 `installRpcHandler` 加 transfer 支持」**没有承接者**：
  没有任何计划文件会在某个时刻提醒「该做了」。
- 之后 v3.81（`2026-12-07-mesh-dispatch-time-budget-design.md` §9）**第二次**记下同一缺陷并写明
  「属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**」。

⇒ **这笔欠账被挂起两次、均未兑现**，直到 2026-12-09 的 trace 把它量成了 1.6s / 38s。

> **这解释了它为何能潜伏 3 个多月**：它被写成一个「未来某里程碑会处理」的待办，
> 而那个里程碑不存在 ⇒ **没有任何机制会在某个时刻提醒你「该做了」**。
> ⚠️ **教训**：把待办挂在「未来的 M3」上时，若 M3 不存在，欠账就是永久的。

#### 2.3b 代码基本没变 —— 是**证据**变了，不是代码退化了

| 时间 | 事件 | GEN 回包字节量 |
|---|---|---|
| 2026-08-19 | M1 落地 GEN 回包（3 buffer：blocks/meta/light） | 131,072 B/列 |
| 2026-12-07 | v3.81（`aa3e952`）加 `nonEmpty` | +8 B/列（**+0.006%**） |

⇒ **M1 至今 GEN 回包字节量只变了 0.006%**；MESH 回包一直走克隆、从没「变差」过。
**真正变的是测量手段**：M1 时期只有 M0 的微基准（`m0-bench-report.md`），
**没有「38 秒真实游玩」这种能暴露每次调用固定开销的证据**。

> ⚠️ **所以不要把本项理解为「代码过时了需要跟上」** ——
> 准确的说法是：**M1 基于一个偏乐观的估算做了取舍，而真实 trace 显示那个估算低估了一个数量级。**

#### 2.3c ☠️ 该段原文有一句对 Web API 的误解（结论正确但理由不准）

原文写「调用方用 `{ transfer: [r.blocks, r.meta, r.light] }` **无法在响应侧 transfer**」。

**准确的说法是**：`postMessage(msg, transferList)` 的第二参数是**发送方**的 transfer 列表，
与「谁调用」无关 —— **worker 回包时 worker 自己就能传**。
M1 当时真正想说的事实是：**主线程**无法为 **worker 的回包**指定 transfer（那要在 worker 侧的
`installRpcHandler` 里传），而 M0 的 `installRpcHandler` 没这个参数。

⇒ **结论（要改 `installRpcHandler`）与本设计一致**；**理由（“无法在响应侧 transfer”）不准**。
**该误解没有留下错误代码** —— 它已被同一句里的「M3 调优时再给 installRpcHandler 加 transfer 支持」覆盖。

#### 2.3d ☠️ 该段的成本估算已被实测推翻

原文估「structured clone 3×128KB 约 **1-2ms**」；
2026-12-09 trace 实测 **worker 侧 876ms / 5032 条 = 174µs/条 + 主线程 722ms**（合计约 1.6s / 38s）。

**差异来源**（两条）：

1. 估算只算**单次字节拷贝**，**没算 5032 次调用的固定开销**（消息路由、任务投递、事件循环唤醒）——
   真实游戏节奏下固定开销占主导；
2. 当时**没有真实游戏节奏的 trace**，只有微基准。

⇒ **M1 当时判「M1 接受」不是判断失误，而是证据不足**；现在有证据了，所以该补上。

### 2.4 「作者知道但误判了影响范围」的旁证

`world-worker.js:113` 的注释：

```js
// 非空 section 位图（issue #5 修正版）：8 字节，走结构化克隆（回包无 transfer 参数）。
```

这句话**说明作者知道回包无 transfer**，但把它当成「8 字节无所谓」的局部事实 ——
没有意识到**同一句话对 GEN 的 131KB/列 与 MESH 的几何 buffer 同样成立**。

### 2.5 定性结论

| 说法 | 判断 |
|---|---|
| 「设计缺陷」 | ❌ 太重 —— 设计意图（transfer）在 `packGeom()` 与派发侧都体现了 |
| 「实现 bug」 | ❌ 太轻 —— 不是某处写错，是**架构出口层缺一个能力**，导致 7 个 handler 全部受影响 |
| 「文档过时 / 代码退化」 | ❌ 不准确 —— GEN 回包字节量自 M1 只变 **0.006%**（§2.3b）；变的是**证据**，不是代码 |
| **「早该做而未做的挂起欠账」** | ✅ **准确** —— M1 明写「M3 再补」，而 **M3 从未作为独立计划存在**（§2.3a），此后 v3.81 第二次「不动」 |

⇒ **所以它是「本来就该做掉的」**。用户 2026-12-09 的判断成立。

> ⚠️ **定性口径（写给后续读者）**：本项**不是**「老代码跟不上新现状」——
> 是 **M1 基于一个偏乐观的成本估算做了取舍，并把它挂在一个不存在的里程碑（M3）上**；
> 代码基本没变，但真实 trace 显示那个估算低估了一个数量级（§2.3d）。

---

## 3. 通行做法与方案选型

Web Worker 传二进制数据的标准做法就是 **transfer + `ArrayBuffer`**（零拷贝移交所有权）。本仓已在派发侧用这一套。

### 3.1 三种实现形态

| 形态 | 做法 | 评价 |
|---|---|---|
| **A. handler 显式声明** | handler 返回 `{ result, transfer }`，`installRpcHandler` 取 `transfer` 传给 `postMessage` | ✅ **采纳** |
| B. 递归扫描 | `installRpcHandler` 深度遍历 `result`，收集所有 `ArrayBuffer` | ❌ 隐式且危险 |
| C. 约定顶层字段 | 规定 `result` 的 `ArrayBuffer` 一律 transfer | ❌ 与 B 同类问题 |

### 3.2 为什么选 A

**B/C 的致命问题：无法表达「这个 buffer 我还要用，别 transfer」。**

worker 侧未来若出现模块级 buffer 复用（性能优化里很常见的想法），B/C 会**静默 detach 掉它** ——
表现为 worker 自己读到一个 `byteLength === 0` 的 buffer，**不报任何错**。

形态 A 让所有权语义**在产出点显式声明**，评审时看得见。**这是选 A 的唯一理由，也是核心理由。**

### 3.3 形态 A 的三个硬约束（已核实源码）

**① 回包形状不统一，声明必须 per-handler**

| handler | 回包形状 | buffer 字段 |
|---|---|---|
| `gen` | `{cx, cz, blocks, meta, light, nonEmpty}` | 4 个，**全在顶层** |
| `mesh` | `{cx, sy, cz, version, channels: {opaque/cutout/transparent: {positions, uvs, packed, indices}}, stats}` | 12 个，**两层嵌套** |
| `light` | `{cx, cz, light, version, inputs}` | 1 个，**可为 `null`** |
| `layout` / `atlas-meta` / `debug-flags` / `ai` | 无 buffer | 0 个 |

⇒ **不能写死字段名**，也不能用 B/C 的通用扫描。

**② `light` 的 `light` 字段有 `null` 分支**

`world-worker.js:171`：`light: center ? center.light.buffer : null`

若 transfer 列表含 `null`，`postMessage` 抛 `DataCloneError`。**必须 `.filter(Boolean)`**。
⚠️ **这个分支只在异常路径触发**（中心列不在送来的列里），平时不跑 ⇒ **不处理就是「看起来能跑、只在特定分支炸」**。

**③ `nonEmpty` 只有 8 字节**

transfer 它省不了什么，但同列表一起传没有坏处 —— 且它**本来就是 `ArrayBuffer`**（`scanNonEmptySections(...).buffer`），
留作克隆反而形状不一致。**建议一起 transfer**（`world-worker.js:113` 的注释需同步更新）。

---

## 4. 架构影响评估

**影响面小，且不触碰任何红线。** 逐条核对：

| 红线 | 是否触碰 | 依据 |
|---|---|---|
| 1 数据单一权威 | ❌ 不碰 | 主线程仍是唯一权威。`_onGenResult`（`scheduler.js:236`）已写 `new Uint16Array(r.blocks)` —— **本来就是零拷贝包装**，transfer 后语义不变，只省掉克隆 |
| 3 重计算离开主线程 | ❌ 不碰 | 反而**减轻**主线程（`HandlePostMessage` 722ms） |
| 7 Worker 池 + 版本协议 | ⚠️ **边缘** | 改的是 RPC **出参的传输方式**，**不是** `(columnKey, version)` 协议本身；`_onMeshResult` / `_onLightResult` 的版本校验一字不动 |
| 8 主线程/Worker 同构纯函数 | ❌ 不碰 | `world-worker.js` 本就**不得 import three**，transfer 不涉及 |
| 10 module worker 不继承 import map | ❌ 不碰 | 不新增任何 import |
| 4 单一 meshing 管线 | ❌ 不碰 | 不动 mesher |
| 5 发布粒度 section(16³) | ❌ 不碰 | 不动 BatchedMesh / 上传路径 |

**改动范围**：

- `src/core/worker-pool.js` 的 `installRpcHandler`（约 5 行）
- `src/workers/world-worker.js` 的 3 个 handler（`gen` / `mesh` / `light`）的 `return` 形状
- **主线程消费方零改动** —— `_onGenResult` / `_onMeshResult` / `_onLightResult` / `unpackGeom` 读的字段**一个不动**

**无新文件、无新依赖、无协议变更**（回包字段形状不变，只多一个伴随的 transfer 列表）。

---

## 5. 副作用清单

### 5.1 transfer 后 worker 侧 buffer 立即 detach（`byteLength === 0`）

**这是 transfer 的语义，不是缺陷。** 已核实当前 worker 侧**没有复用这些 buffer**：

| handler | 产出方式 | 是否复用 |
|---|---|---|
| `mesh` | `mesher.js:1192` 每次 `new Float32Array(ch.pos)` | ❌ 用完即弃 |
| `gen` | `new ChunkColumn(cx, cz)` 每次新建；`world` 是**函数内局部变量**（`world-worker.js:105`） | ❌ 无模块级持有 |
| `light` | 同上，局部 `world` | ❌ |

⚠️ **但这构成一个未来的隐性约束**：若将来有人给 worker 侧加模块级 buffer 复用，
**transfer 会静默 detach 掉它** —— 表现为 worker 读到 0 长度 buffer，**不报错**。

⇒ **形态 A（显式声明）把这个约束变成可评审的**：复用 buffer 的 handler 必须在 `transfer` 列表里**不写**它，
评审时能看见。**这是 §3.2 选 A 的落地价值。**

### 5.2 `light: null` 分支会抛 `DataCloneError`

见 §3.3②。**必须在构造 transfer 列表时 `.filter(Boolean)`。**

### 5.2b ☠️ transfer 列表含**重复** buffer 会抛 `DataCloneError`（形态 A 特有）

**规范要求**：`postMessage` 的 transfer 列表里同一个 `ArrayBuffer` **出现两次**即抛
`DataCloneError`（`ArrayBuffer at index N is a duplicate`）—— **不是实现怪癖**。

**为什么这是形态 A 的特有风险**：形态 A 的 transfer 列表是**人工手写**的，人工就会写重。
典型误写：`transfer: [buf, buf]`，或**同一对象取两次 `.buffer` 后误以为不同**。

⚠️ **不得为了“容错”做静默去重**（如 `[...new Set(transfer)]`）：静默去重会**掩盖**「同一个 buffer 被两处引用」的
逻辑错误 —— 那种错误本来就是 bug，应当抛出来。

⇒ **判据（§6 新增）**：transfer 列表含重复 buffer 时**必须抛错**。

### 5.2c ☠️ `result` 与 `transfer` 必须引用**同一个** buffer 对象

`postMessage` 要求 transfer 列表里的 buffer **必须出现在消息中**（反之不要求）。
若 `result.nonEmpty` 与 `transfer` 里的 `nonEmpty` **不是同一个对象** ⇒ 抛 `DataCloneError`。

**本仓的三个 handler 里只有 `gen` 的 `nonEmpty` 有这个陷阱**：

| 字段 | 多次取 `.buffer` 是否同对象 | 是否需局部变量 |
|---|---|---|
| `column.blocks.buffer` / `.meta.buffer` / `.light.buffer` | ✅ **同一个**（`.buffer` 不新建） | 不必须（推荐） |
| `scanNonEmptySections(column.blocks).buffer` | ❌ **每次调用都新建** | **必须** |

☠️ **误写形态**：
```js
result:    { nonEmpty: scanNonEmptySections(column.blocks).buffer },
transfer: [..., scanNonEmptySections(column.blocks).buffer],   // ← 另一个 buffer ⇒ 抛错
```
✔ **正确形态**：`const nonEmpty = scanNonEmptySections(column.blocks).buffer;` 后两处复用同一个。

⇒ **判据（§6 新增 / 负向 N6）**：故意写成两次调用时**必须抛 `DataCloneError`**。

### 5.2d ✔ 已核实：`scanNonEmptySections` 的 4 字节对齐约束**不受 transfer 影响**

`chunk-column.js:176` 有硬约束：

```js
if ((blocks.byteOffset & 3) !== 0 || (blocks.length & 1) !== 0) {
  throw new Error('scanNonEmptySections: blocks 未 4 字节对齐');
}
const u32 = new Uint32Array(blocks.buffer, blocks.byteOffset, blocks.length >> 1);
```

该函数注释（`chunk-column.js:167-169`）写：「GEN 回包与 ChunkColumn 构造都是全新 buffer（offset 0）⇒ 当前安全」。

**transfer 不改变 buffer 的对齐性**（移交的是同一块内存，`byteOffset` 仍为 0）⇒
**transfer 之后该约束依然满足**，无需额外处理。**本条是核实结论，不是待办。**

### 5.3 不是副作用：并发安全语义**完全等价**

transfer 之后主线程拿到的 `ArrayBuffer` 与 worker 侧**脱离**，不存在「worker 与主线程共享同一块内存」的并发风险。

⇒ **transfer 只改变「谁付拷贝的钱」，不改变隔离性。** 与结构化克隆在并发安全上等价。

### 5.4 错误路径不受影响

`installRpcHandler` 的 `catch` 分支（`worker-pool.js:114`）回的是 `{ ok: false, error }` —— **无 buffer、无 transfer**，
路径不变。

---

## 6. 验证判据

### Tier 1（协议 / 数据契约 ⇒ **必须 TDD**：RED → GREEN → REFACTOR）

1. **`src/tests/test-worker-pool.html` 既有 6 项全绿**（不改动其断言）：
   `echo roundtrip` / `parallel dispatch` / `error propagation` / `transfer result` / `buffer detached` / `cancelled call dropped` / `pool healthy after cancel`
   （`worker-pool` 已在 `tools/test-tiers.mjs:34` 登记）
2. **新增：回包 transfer 生效**（核心判据）—— handler 返回 `{ result, transfer }` ⇒
   主线程拿到的 buffer 内容正确 **且 worker 侧原 buffer 已 detach**（`byteLength === 0`）。
3. **新增：无 transfer 的 handler 不受影响** —— 返回裸 `result`（非 `{result, transfer}` 形状）
   的 handler 仍正常工作（**向后兼容判据**：7 个 handler 里 4 个不含 buffer，**必须**继续能跑）。
4. **新增：`null` 不进 transfer 列表** —— handler 返回 `{ result: { light: null }, transfer: [null] }` 或
   transfer 列表含 `null` 时**不得抛 `DataCloneError`**。
5. **新增：真实 worker 回包** —— `gen` / `mesh` / `light` 三个 handler 经 `WorkerPool` 往返后，
   主线程拿到的 `blocks` / `meta` / `light` / `nonEmpty` / `channels.*.{positions,uvs,packed,indices}`
   **内容与 transfer 前逐位相同**（`src/tests/test-worker-gen.html` 已有 GEN 往返用例可扩展）。
6. **新增：重复 buffer 必须抛错** —— transfer 列表含同一个 `ArrayBuffer` 两次时**必须抛 `DataCloneError`**
   （**不得静默去重**，见 §5.2b）。
7. **新增：`result` 与 `transfer` 引用不同 buffer 时必须抛错** —— 见 §5.2c（`gen` 的 `nonEmpty` 陷阱）。

### Tier 2 / 4

8. `npm run check`（arch + data + lint）
9. **`npm run bench -- --check`（热路径必跑，~5min）** —— 见 §7.3
10. 消费方 spec：`render-terrain`（`drawCalls < 100` 冻结门）、`m3-fullscene`、`sun-shadow`、`water-reflect`
11. **性能复测（§7.2 的 M5）** —— 关 profiler 重测 worker 侧 `postMessage` + 主线程 `HandlePostMessage`

> ☠️ **冻结断言纪律**：`src/tests/test-worker-gen.html` 有 **`gen p95 < 8ms`** 这条**冻结断言**。
> transfer **应该让它变快**；但**若实测反而变慢而变红 ⇒ 停下报告，不擅自改断言、不放宽阈值**
> （项目规则：计划里标「冻结」的数字不符时停下来报告）。

### 负向验证（必需环节）

注入后**读回源码确认落地**（用 `edit`，**禁 `sed -i`**），还原用 `cp` 副本（**禁 `git checkout`**）：

| # | 注入 | 必须真 FAIL |
|---|---|---|
| N1 | transfer 列表**不** `.filter(Boolean)`（`light: null` 分支） | 判据 4（`DataCloneError`） |
| N2 | 把 `installRpcHandler` 的 transfer 参数**去掉**（退回克隆） | 判据 2（worker 侧 buffer 未 detach） |
| N3 | `mesh` 的 transfer 列表**漏掉 `cutout` 通道** | 判据 5（`channels.cutout.*` 内容不符 / 未 detach） |
| N4 | 把裸 `result` 也当 `{result, transfer}` 解析（破坏向后兼容） | 判据 3（4 个无 buffer 的 handler 全挂） |
| N5 | `gen` 的 transfer 列表漏 `nonEmpty` | 判据 5（`nonEmpty` 未 detach） |
| **N6** | `gen` 把 `nonEmpty` 写成**两次** `scanNonEmptySections(...)` 调用（§5.2c） | **判据 7**（`DataCloneError`：`result` 与 `transfer` 不是同一个 buffer） |
| **N7** | transfer 列表里把同一个 buffer 写**两次**（§5.2b） | **判据 6**（`DataCloneError`：duplicate） |

---

## 7. arm / 120Hz 影响面

### 7.1 语义层：零影响（架构无关）

transfer 是 **Web 标准语义**，行为在 x86 与 arm 上**逐位相同** —— detach 语义、所有权移交、
`DataCloneError` 触发条件都是规范定义的，与 CPU 架构无关。

⇒ **不存在「arm 上 transfer 行为不同」这回事。** 这一层可以放心。

### 7.2 性能层：方向为正，量级未验证

transfer 消除的是**结构化克隆的字节拷贝 + 序列化**，这部分与架构关系较弱 ——
无论 x86 还是 arm，拷贝 131KB 都比移交指针贵。**方向大概率同向为正。**

**但两个 arm 特有的不确定点**：

| 不确定点 | 说明 | 后果 |
|---|---|---|
| **`postMessage` 的固定开销占比** | transfer 消除**按字节计**的部分，消除不了**每次调用的固定成本**（消息路由、任务投递、事件循环唤醒）。x86 实测 174µs/条，**arm 未测** | 若 arm 固定成本占比更高 ⇒ 相对收益**缩小**（但不会变负） |
| **arm 统一内存架构** | Apple Silicon 是统一内存，`ArrayBuffer` 移交理论上比 x86 更便宜（无跨 NUMA 拷贝） | **可能让 arm 收益更大** —— ⚠️ **这是推断，未实测** |

### 7.3 arm 侧纪律（与既有规则一致）

- **「~15× 于方案 C」这个量级比是 x86 结论，arm 上未验证**（§11.8 of 前序设计稿已写明）
- 实施时 **arm 侧必须单独跑 `npm run bench -- --check`**（`docs/m3-baseline.json` 生成于 2026-09-02 的 `apple/metal-3`）
- **回退 >10% 即停下报告，不改阈值、不改基线文件**
- ⚠️ **120Hz 帧预算只有 8.33ms**：若 arm 上 `HandlePostMessage` 也是 0.19ms/帧量级，占 2.3%；
  **真正要盯的不是本项，而是 P2 的 `optimize()` 尖刺（20~47ms）** —— 后者在 120Hz 上会直接打穿

### 7.4 本项在 arm 上的风险等级

**低。** 理由：① 语义层零风险（§7.1）；② 消除的是与架构弱相关的字节拷贝（§7.2）；
③ 不动渲染发布路径、不动 mesher、不动任何冻结常量。
⇒ **本项是 P1~P5 里 arm 风险最低的一项**，也是「本来就该做」的补齐。

---

## 8. 归因方法（复现 §1 数字时必须照做）

⚠️ **本设计的实测数字来自一份有陷阱的 trace，直接求和会得出错误结论：**

1. **`SchedulePostMessage` 的原始事件数是真实消息数的 3 倍**（主线程 15036 vs 去重后 **5032**）。
   **必须按 `args.data.traceId` 去重** —— 否则消息数、单价全部算错 3 倍。
2. **`ProfileChunk` 的 `timeDeltas` 有 7994 个负值（累计 −1842ms）**，且 `chunk.ts` 语义是
   **块内最后一个样本**的时间（不是第一个）⇒ 按「`ts + 累加 delta`」重建会得到 37157 个非单调样本。
   ⇒ **函数级耗时一律用「样本计数 × 平均权重」归因**（对 delta 歧义免疫）。
   校验：样本计数口径总量 **38213ms** vs 主线程 `RunTask` 墙钟跨度 **38222ms**，差 **0.02%**。
3. **本 trace 的 profiler chunk 在主线程有 1505 个「时间重叠」**（按 `ts` 判）—— 这是 `chunk.ts` 语义造成的假象，
   **不是重复计时**（总量与墙钟吻合已排除）。
4. **profiler 全程开会放大同步 stall** ⇒ §1 的 174µs/条 与 722ms **需按 M5 关 profiler 重测**才能采信为绝对值
   （但「回包缺 transfer」这个**事实**与 profiler 无关）。

---

## 9. 明确不做

- **不做形态 B/C（递归扫描 / 约定顶层字段）**：见 §3.2 —— 无法表达「这个 buffer 我还要用」。
- **不改派发侧**：`scheduler.js:466` / `:627` 的 transfer 已经在用，**一字不动**。
- **不改版本协议**：`(columnKey, version)` 语义、版本校验逻辑**一字不动**（红线 7）。
- **不改主线程消费方**：`_onGenResult` / `_onMeshResult` / `_onLightResult` / `unpackGeom` **零改动**。
- **不动 mesher / BatchedMesh / 任何冻结常量**。
- **不给 `layout` / `atlas-meta` / `debug-flags` / `ai` 加 transfer**：它们无 buffer（§3.3①），
  但**必须保持能跑**（判据 3 的向后兼容）。

---

## 10. 工作量与范围

- `src/core/worker-pool.js` 的 `installRpcHandler`：**约 5 行**（取 `transfer` + `.filter(Boolean)` + 传参）
- `src/workers/world-worker.js` 的 3 个 handler：`gen` / `mesh` / `light` 的 `return` 形状改为 `{ result, transfer }`
- 判据新增：`src/tests/test-worker-pool.html`（+ `tools/test-tiers.mjs` 已在 `worker-pool` 登记）+ `src/tests/test-worker-gen.html`
- **无新文件、无新依赖、无协议变更**
- 预计：TDD 判据 → 实现 → 负向验证 N1~N5 → `npm run check` → 消费方 spec → `npm run bench -- --check` → **M5 关 profiler 复测**

---

## 11. 与前序工作的关系

| 前序 | 关系 |
|---|---|
| **v3.81**（`2026-12-07-mesh-dispatch-time-budget-design.md`）**§9** | 该文记录了同一缺陷并写明「属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**」⇒ **本设计是兑现那个被挂起的项**，不与 v3.81 的闸门结论冲突 |
| **M1 计划**（`2026-08-19-m1-voxel-core-loop.md:1119`） | 该文写明「M3 调优时如需零拷贝再给 `installRpcHandler` 加 transfer 支持」，而 **M3 从未作为独立计划存在**（80 个计划文件里只有 M0/M1/M2/M4~M9，§2.3a）⇒ **本设计是兑现那笔从未被排期的欠账** |
| **v3.83**（`2026-12-08-section-view-hoist-bounds-design.md`）**§11.4** | 该文把本项排为 **P1**，并把方案 C（`getSectionView`）下调为 **P4** ⇒ **本设计是 P1 的落地**，与方案 C 正交、互不依赖 |
| **方案 C 的 G0**（IPC 单价定性） | **正交且互补**：G0 要定性「`postMessage` 单价是否随派发节奏变化」；本设计直接消除按字节计的克隆成本。**两者都做完才能完整解释 174µs/条 的构成** |

⚠️ **v3.81 的结论一字不改**：`meshDispatchBudgetMs` 3/6ms 在默认 `low` 档不破门、不建议上调 ——
本设计降低的是**回包接收**成本，与**派发闸门**正交。
