# RPC 回包零拷贝（`installRpcHandler` 加 transfer）设计

> **日期**：2026-12-09
> **来源**：2026-12-09 x86 真实游戏 trace（`Trace-20261209T000158.json`）的 **P1** 项 ——
> 见 [`2026-12-08-section-view-hoist-bounds-design.md`](2026-12-08-section-view-hoist-bounds-design.md) 的 **§11.4**。
> ⚠️ **该文的 P1 排序依据（「~10× 于方案 C」）已在本文 §0.1 撤回**，需按 §11.9 订正。
> **性质**：补齐 RPC 层一处**早该做而未做**的能力 —— 回包方向的 `transfer`。
> **状态**：✅ **已实施**（2026-12-09，commits `971a22b` / `0113ae8` / `e55916e`）。
> **收益量级**：**arm 实测无可测墙钟收益**（§7.2a）；**x86 待实测** —— **不得预支**。
> **实施计划**：[`docs/superpowers/plans/2026-12-09-rpc-reply-transfer.md`](../plans/2026-12-09-rpc-reply-transfer.md)
> **关联**：v3.81 的 [`2026-12-07-mesh-dispatch-time-budget-design.md`](2026-12-07-mesh-dispatch-time-budget-design.md) **§9** 记录了同一缺陷
> （「属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**」）；本设计是**兑现那个被挂起的项**。

---

## 0. 一句话结论

**给 `installRpcHandler` 的回包加 `transfer` 列表，让 worker → 主线程的 `ArrayBuffer` 走零拷贝移交而非结构化克隆。**

**这不是「优化」，是补齐一个早该有的能力**（定性见 §2）：同一套 RPC 里**派发侧已经用了 transfer**（`scheduler.js:466` / `:627`），
回包侧漏了；而 worker 侧的 `packGeom()`（`world-worker.js:76`）**本就是为了 transfer 而写的**，
只是 `installRpcHandler` 这个唯一出口没传第二个参数 ⇒ 那层打包白做，退化成克隆。

### 0.1 ⚠️ 收益量级：**待实测，不得预支**（2026-12-09 订正）

**旧版本写的「合计约 1.6s / 38s，是方案 C 收益的 ~15 倍」已撤回 —— 那个数字把整条 174µs 都算成了 transfer 的收益。**

**三条否定理由**（均基于 x86 trace 自身，不靠跨平台外推）：

1. **同一份 trace 里已有天然对照**：派发侧 `postMessage`（`scheduler.js:627`）**已经用了 transfer**，
   搬 18³×(2+1+1) = **23.3KB**，实测仍要 **144.6µs/次**（§11.3）。
   ⇒ **一条零拷贝消息在 x86 上就要 144.6µs** —— 这个量级是**每次调用的固定开销**（消息路由、任务投递、
   事件循环唤醒 + 5 worker 竞争），**transfer 消不掉**。回包侧 174µs 与它的差才是候选收益，
   而 131KB 的克隆成本不会超过同 trace 里 `getSectionView` 拼 23.3KB 的 **43.3µs**。
2. **174µs 本身不可采信为绝对值**：§8④ 与 §11.6 的 **M5** 都写明「profiler 全程开会放大同步 stall，
   需关 profiler 重测」—— §1 的表一边用它算收益、一边在 §8 说它不可采信。
3. **分子分母不同源**：174µs 是「5 个 worker 线程的 `postMessage` self 合计」，
   而 5032 是**主线程侧按 `traceId` 去重**的计数（§8①）—— **两侧条数口径不一致**；
   且 5032 条里只有 `gen`（131KB）值得算克隆成本：`mesh` 在多数地表 section 只有 opaque 通道有几何，
   `light` 每帧至多 1 条（`LIGHT_DISPATCH_PER_FRAME = 1`），`ai` 无 buffer。

⇒ **准确的说法**：本项消除**回包方向按字节计的结构化克隆**；**绝对收益必须由 M5
（关 profiler 的「无 transfer / 加 transfer」双向对照）实测给出，不得预支。**

✅ **arm 侧已实测（§7.2a）**：transfer **完全生效**（克隆字节 1,048,640 B → **0 B**，
总字节与条数逐位相同 ⇒ 语义等价），但 **8 个 `gen` 的墙钟无可测收益**（两侧分布重叠）。
**x86 侧仍待实测。**

⚠️ **不得据旧版的 15× 结论重排优先级** —— §11.4 的 P1 排序与 §11.7 的 G7（「P1~P3 应先于方案 C 落地」）
已失去量级依据，见 §11.9 的订正。**同 trace 里最硬的两个数字是 P2（`optimize()` 20~47ms 尖刺，6 个 >35ms 帧）
与 P3（`getBoundingSphereAt` 每帧 682ms）。**

### 0.2 平台口径

⚠️ **x86 部分全部实测数字来自 x86 / Intel i7-9750H / 60Hz**；arm / 120Hz 上未验证（§7）。
**arm 实测（2026-12-09，本机 arm64，零 flag 无 profiler）只用于验证 Web 语义与相对单价，
不得当作 x86 的收益估计，也不得把 x86 的量级外推到 arm。**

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

⚠️ **上表是「回包缺 transfer 这个缺陷存在」的证据，不是「transfer 能省这么多」的证据**（订正见 §0.1）：
174µs 里固定开销占主导（派发侧已零拷贝的 23.3KB 消息实测 144.6µs/次），
且 174µs 含 profiler 放大、876ms 的分母与 5032 不同源。

### 1.1 arm 侧实测（2026-12-09，本机 arm64 / 零 flag / **无 profiler**）

**仅用于验证 Web 语义与相对单价**（不得当作 x86 收益估计）：

| 回包形状 | clone | transfer | 差 |
|---|---:|---:|---:|
| `gen`（4 buffer / 131072 B） | 31.7µs/条 | 12.7µs/条 | **19.0µs/条** |
| `mesh` 三通道全空（12 个零长 buffer） | 4.3µs | 8.5µs | **−4.2µs（变慢 96%）** |
| `mesh` opaque 有几何 + 另两通道空 | 17.2µs | 13.8µs | 3.4µs |
| 同上，只 transfer **非空** buffer | 17.2µs | **11.6µs** | **5.6µs** |
| 8 字节单 buffer（`nonEmpty`） | 2.2µs | 2.2µs | ≈0 |

⇒ **两条与平台无关的结论**：① transfer 的收益**只与字节量相关**（8 字节 ≈ 0，131KB ≈ 19µs）；
② **零长度 buffer 的 transfer 纯亏**（§3.3④）。
⇒ **arm 上的 delta 不能直接乘以 x86 的条数** —— 两边架构、线程调度、profiler 条件都不同。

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

#### 2.3a ☠️ **M3 存在且已完成，但六任务里没有一项接这一项 —— 欠账是「排期了却漏了」**

⚠️ **本节 2026-12-09 实测订正**：旧版本写「M3 从未作为独立计划存在 / 挂给一个不存在的里程碑」**不成立**。

**事实**（已核实）：

- `docs/superpowers/plans/2026-08-20-phase1-remaining-roadmap.md:81` 就是
  `### M3 性能达标与收尾 ✅ 完成并提交（2026-09-02，82da106）`，**M3-1~M3-6 六任务齐全**
  （视距 8 调优 / 预算双档标定 / 雨效 / HUD + 随机种子 / 性能回归基线脚本 / 性能报告）。
- `docs/roadmap.md:160` 有 M3 行并标 ✅；`docs/roadmap.md:11` 写「M0~M3 全部完成并验收达标」。

**准确的欠账性质**：M1 写下的「M3 调优时再给 `installRpcHandler` 加 transfer 支持」
**有承接方（M3 确实排期并完成了），但六任务里没有一项覆盖回包 transfer**
（对该文件 M3 章节 grep `installRpcHandler` = **0 命中**）—— 尤其 M3-2「预算参数标定」
与 M3-5「性能回归基线脚本」都碰了 IPC / 调度，却没把这一项纳进去。

- 之后 v3.81（`2026-12-07-mesh-dispatch-time-budget-design.md` §9）**第二次**记下同一缺陷并写明
  「属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**」。

⇒ **这笔欠账被挂起两次、均未兑现**，直到 2026-12-09 的 trace 把它量成了待修项。

> **这解释了它为何能潜伏 3 个多月**：它被写成一个「未来某里程碑会处理」的待办，
> 而**即便那个里程碑存在并完成了，也没人会回头核对这个待办** ⇒ **没有机制会在某个时刻提醒你「该做了」**。
> ⚠️ **教训（比旧版更准）**：把待办挂在「未来的 M3」上而**不在 M3 的任务表里立项**，
> 欠账就是永久的 —— **里程碑存在不等于待办被排期**。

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

#### 2.3d ☠️ 该段的成本估算已被实测推翻 —— **但推翻它的不是「174µs」，是「真实节奏」**

原文估「structured clone 3×128KB 约 **1-2ms**」（单次字节拷贝口径）；
2026-12-09 x86 trace 实测 **worker 侧 876ms / 5032 条 = 174µs/条 + 主线程 722ms**。

**差异来源**（两条）：

1. 估算只算**单次字节拷贝**，**没算 5032 次调用的固定开销**（消息路由、任务投递、事件循环唤醒）——
   真实游戏节奏下固定开销占主导；
2. 当时**没有真实游戏节奏的 trace**，只有微基准。

⇒ **M1 当时判「M1 接受」不是判断失误，而是证据不足**；现在有证据了，所以该补上。

⚠️ **但不得把 174µs 当作 transfer 的收益上界** —— 两条理由（详见 §0 与 §1 的订正）：
① 174µs 是**带 profiler** 的数（§8④ 已写明不可采信为绝对值）；
② **同一份 x86 trace 里派发侧的 `postMessage` 已经用了 transfer**（`scheduler.js:627`），
   **23.3KB 零拷贝消息实测仍要 144.6µs/次**（§11.3）⇒ **固定开销在 x86 上占主导**，
   transfer 消掉的是两者之差对应的克隆成本，**远小于 174µs**。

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
| **「早该做而未做的挂起欠账」** | ✅ **准确** —— M1 明写「M3 再补」，而 **M3 排期并完成了却没接这一项**（§2.3a），此后 v3.81 第二次「不动」 |

⇒ **所以它是「本来就该做掉的」**。用户 2026-12-09 的判断成立。

> ⚠️ **定性口径（写给后续读者）**：本项**不是**「老代码跟不上新现状」——
> 是 **M1 基于一个偏乐观的成本估算做了取舍，并把它挂在 M3 上却未在 M3 任务表里立项**；
> 代码基本没变，但真实 trace 显示那个估算低估了固定开销（§2.3d）。
> ⚠️ **但「该做」不等于「收益大」** —— 收益量级见 §0 / §1 的订正（**待 M5 实测**，不得预支）。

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
| `gen` | `{cx, cz, blocks, meta, light, nonEmpty}` | 4 个，**全在顶层**（实测 65536+32768+32768+8 = **131080 B**） |
| `mesh` | `{cx, sy, cz, version, channels: {opaque/cutout/transparent: {positions, uvs, packed, indices}}, stats}` | 12 个，**两层嵌套** |
| `light` | `{cx, cz, light, version, inputs}` | 1 个，**可为 `null`** |
| **`layout`** | region 对象（26 个顶层键） | ☠️ **8 个 `Int32Array` 视图，合计 13392 B**（见下方订正） |
| `atlas-meta` / `debug-flags` / `ai` | `true` / `true` / `{updates}` | 0 个 |

⇒ **不能写死字段名**，也不能用 B/C 的通用扫描。

⚠️ **订正（2026-12-09 实测）：旧版写「`layout` 无 buffer」不成立。**
`layout` 回包里带 8 个 `Int32Array`（`sky.skyIslands` 1120 B / `sky.cloudClusters` 2760 B /
`scatter.cityScatter` 5808 B / `scatter.outsideScatter` 432 B / `giantTrees.{forest,beach,banyan}` 560/680/0 B /
`azaleaTrees` 2032 B，合计 **13392 B**）—— **它们是 typed array 视图，不是 `ArrayBuffer`**。

**本设计不给 `layout` 加 transfer**（§9），但必须知道两点：

1. **它们目前走结构化克隆**（typed array 视图会被克隆成新视图，底层的 `ArrayBuffer` 不移交）——
   13392 B / region，量级远小于 `gen` 的 131KB ⇒ **不在本项范围内**（若要优化是另一个独立项）。
2. **`hasEnvelope` 判据不受影响**：实测 `layout` 回包**不含 `result` / `transfer` 键**
   （已核：`atlas-meta` / `debug-flags` 返 `true`，`ai` 返 `{updates}`，三者均无这两个键）⇒
   不会被误判成套封。**但若将来给 `layout` 加 transfer，那 8 个视图里有的（如 `skyBase.cloudClusters`）可能是模块级缓存产物的视图** ——
   transfer 它会**静默 detach 掉缓存**（§5.1 的隐性约束）。**本设计不碰它**。

**② `light` 的 `light` 字段有 `null` 分支**

`world-worker.js:171`：`light: center ? center.light.buffer : null`

若 transfer 列表含 `null`，`postMessage` 抛 **`TypeError`**（实测：`Failed to convert value to 'object'`；
**不是** `DataCloneError`，见 §5.2 订正）。**必须 `.filter(Boolean)`**。
⚠️ **这个分支只在异常路径触发**（中心列不在送来的列里），平时不跑 ⇒ **不处理就是「看起来能跑、只在特定分支炸」**。

**③ `nonEmpty` 只有 8 字节**

transfer 它省不了什么（实测 8 字节单 buffer：clone 2.2µs vs transfer 2.2µs，无差异），
但同列表一起传没有坏处 —— 且它**本来就是 `ArrayBuffer`**（`scanNonEmptySections(...).buffer`），
留作克隆反而形状不一致。**建议一起 transfer**（`world-worker.js:113` 的注释需同步更新）。
⚠️ **但它同时是 §5.2c 唯一的陷阱位**（唯一每次调用都新建的 buffer）⇒ **必须用局部变量**。

**④ ☠️ 零长度 buffer 的 transfer 比克隆贵（2026-12-09 实测新增）**

`mesh` 的 `cutout` / `transparent` 通道在多数地表 section **是空的**（0 顶点 ⇒ 4 个零长度 buffer）。
实测（同机 arm64，3000 条/轮，6 轮交替）：

| 回包形状 | clone | transfer | 相对 |
|---|---:|---:|---|
| 三通道全空（12 个零长 buffer） | 4.3µs | 8.5µs | **慢 96%** |
| opaque 有几何 + 另两通道空 | 17.2µs | 13.8µs | 快 20% |
| 同上，但**只 transfer 非空 buffer** | 17.2µs | **11.6µs** | **快 33%** |

⇒ **零长度 buffer 的 transfer 纯亏**（detach 记账成本 > 克隆 0 字节的成本）。
**建议实现里按 `byteLength > 0` 过滤**（`gen` / `light` 的 buffer 恒非空，不受影响；
只有 `mesh` 的空通道受益）—— 这条**不是**必须（语义等价，只是单价差 3.1µs/条），
但**若实现就写进 `packGeom` 侧或 handler 侧，须在 §6 判据里钉住「空通道仍能正常回包」**。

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

### 5.2 `light: null` 分支会抛 `TypeError`（不是 `DataCloneError`）

见 §3.3②。**必须在构造 transfer 列表时 `.filter(Boolean)`。**

⚠️ **错误类型（2026-12-09 实测订正）**：Chromium 下 transfer 列表含 `null` 抛的是
**`TypeError: Failed to execute 'postMessage' on 'DedicatedWorkerGlobalScope': Failed to convert value to 'object'`**
—— **不是** `DataCloneError`。判据（§6④）用 try/catch 断言「不抛错」，故不受影响；
但**负向验证 N1 与任何按 message 关键字匹配的断言必须按 `TypeError` 写**。

### 5.2b ☠️ transfer 列表含**重复** buffer 会抛 `DataCloneError`（形态 A 特有）

**规范要求**：`postMessage` 的 transfer 列表里同一个 `ArrayBuffer` **出现两次**即抛
`DataCloneError`（`ArrayBuffer at index N is a duplicate`）—— **不是实现怪癖**。

**为什么这是形态 A 的特有风险**：形态 A 的 transfer 列表是**人工手写**的，人工就会写重。
典型误写：`transfer: [buf, buf]`，或**同一对象取两次 `.buffer` 后误以为不同**。

⚠️ **不得为了“容错”做静默去重**（如 `[...new Set(transfer)]`）：静默去重会**掩盖**「同一个 buffer 被两处引用」的
逻辑错误 —— 那种错误本来就是 bug，应当抛出来。

⇒ **判据（§6 新增）**：transfer 列表含重复 buffer 时**必须抛错**。**这是响亮失败**（实测 Chromium：
`DataCloneError: ... ArrayBuffer at index 1 is a duplicate of an earlier ArrayBuffer.`），
**不需要 console 取证**。

### 5.2c ☠️ `result` 与 `transfer` 必须引用**同一个** buffer 对象 —— **不同源是静默失效，不抛错**

⚠️ **本节 2026-12-09 实测订正**：旧版本写「不同源 ⇒ 抛 `DataCloneError`」**不成立**。

**实测（真实 Chromium，arm64）**：

```js
const result = { nonEmpty: mk() };   // 第 1 次调用
self.postMessage({ result }, [mk()]); // 第 2 次调用（另一个对象）
// ⇒ 正常发送、不抛错；transfer 列表里那个 buffer 被 detach（byteLength → 0）
// ⇒ 主线程拿到的是 result 里那个的**克隆**，内容全对
```

**准确的语义是**：transfer 列表里的 buffer **不要求**出现在消息中（规范只要求反之：
消息里的 `Transferable` 必须列进列表才能被移交）。**列表里一个不在消息中的 buffer 会被静默 detach**，
消息里那个同名字段照常克隆。

⇒ **所以「不同源」的后果不是抛错，而是该字段静默退化成结构化克隆** ——
与 §5.1「漏掉某个 buffer」**完全同类**（内容全对、只是不零拷贝）。

**本仓的三个 handler 里只有 `gen` 的 `nonEmpty` 有这个陷阱**：

| 字段 | 多次取 `.buffer` 是否同对象 | 是否需局部变量 |
|---|---|---|
| `column.blocks.buffer` / `.meta.buffer` / `.light.buffer` | ✅ **同一个**（`.buffer` 不新建） | 不必须（推荐） |
| `scanNonEmptySections(column.blocks).buffer` | ❌ **每次调用都新建** | **必须** |

☠️ **误写形态**：
```js
result:    { nonEmpty: scanNonEmptySections(column.blocks).buffer },
transfer: [..., scanNonEmptySections(column.blocks).buffer],   // ← 另一个 buffer ⇒ 静默退化成克隆
```
✔ **正确形态**：`const nonEmpty = scanNonEmptySections(column.blocks).buffer;` 后两处复用同一个。

⇒ **判据（§6 判据 ⑦ / 负向 N6）**：故意写成两次调用时**不得抛错**，
**必须靠 worker 侧 detach 取证**（`nonEmpty` 的 `byteLength` 保持非 0 ⇒ 判据红）。
**N6 因此归入「静默失效」类，与 N5/N3 同类 —— 与 N7（响亮失败）不可互相代替。**

### 5.2e ☠️ **「响亮失败」在生产里不响亮 —— scheduler 静默吞掉所有 reject**

⚠️ **本节是 2026-12-09 新发现的原理级盲区**（旧版把 N1/N2/N4/N7 归为「响亮失败」，那个说法**只在 fixture 里成立**）。

**事实**：`installRpcHandler` 的 `catch` 会把 `DataCloneError` / `TypeError` 转成
`{ ok: false, error }` ⇒ `pool.call` 的 promise **reject**。而**主线程三个消费方全部静默吞掉它**：

| 消费方 | 代码 | 失败后果 |
|---|---|---|
| GEN | `scheduler.js:169` `.catch(() => { this._inflightGen.delete(key); })` | 删在途标记 ⇒ **下帧重新派发** ⇒ 若缺陷是确定性的（重复 buffer / 漏 `filter`），**每帧重试、永久失败**（地形永远不出来） |
| MESH | `scheduler.js:629` `.catch(() => { this._inflightMesh.delete(skey); })` | 同上：**每帧重试**（`takeDirty` 已消费脏标记，靠 `_pendingMesh`/邻居重查补发 ⇒ 永久重试） |
| LIGHT | `scheduler.js:473` `.catch(() => { this._inflightLight.delete(key); })` | 同上 |

**且三个 `catch` 回调都不记 `console`、不记计数器**（已核实：全文件无 `console.warn/error`、无失败计数）。

⇒ **所以 N1 / N2 / N4 / N7 的「响亮」仅在 `test-worker-pool.html` / `test-worker-gen.html` fixture 里成立**
（那里的 `check()` 会把 reject 变成红项）；**在真实游戏里，同样的缺陷表现为**
**「地形/网格永远加载不出来，而控制台一片安静」** —— 既不崩也不报错。

⚠️ **本设计不修改 scheduler 的错误处理**（§9「主线程消费方零改动」；那属于另一个独立项），
但**必须在判据里把这个差异钉住**：

- **N1/N2/N4/N7 的 RED 判据一律跑 fixture**（它们在那里是真的红）；
- **不得**在任何 spec 里用「真实游戏里 RPC 失败会被发现」当作防线 —— **它不会**；
- **实施时必须自查**：三个 handler 的 `transfer` 列表**逐个 buffer 核对**（因为运行期无任何错误信号），
  **这是 §6.1 取证 worker 不可省的第二个理由**（第一个是「主线程数值判据零判别力」）。

⚠️ **另有一条推论**：因为失败是「每帧重试、永久失败」，**确定性缺陷不会被运行期自愈**，
但**同时也不会被任何监控发现** ⇒ 本项的**全部**防线都在测试期（§6 判据 + §6.1 取证），
**运行期零防线**。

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
   ⚠️ **「内容正确」是回归护栏而非 RED 判据**（结构化克隆也给满长度 buffer）——
   **真正的 RED 判据是 worker 侧 detach**，取证手法见 §6.1。
3. **新增：无 transfer 的 handler 不受影响** —— 返回裸 `result`（非 `{result, transfer}` 形状）
   的 handler 仍正常工作（**向后兼容判据**：7 个 handler 里 4 个不含 buffer，**必须**继续能跑）。
4. **新增：`null` 不进 transfer 列表** —— handler 返回 `{ result: { light: null }, transfer: [null] }` 或
   transfer 列表含 `null` 时**不得抛错**（实测抛的是 **`TypeError`**，不是 `DataCloneError`，见 §5.2）。
5. **新增：真实 worker 回包** —— `gen` / `mesh` / `light` 三个 handler 经 `WorkerPool` 往返后，
   主线程拿到的 `blocks` / `meta` / `light` / `nonEmpty` / `channels.*.{positions,uvs,packed,indices}`
   **内容与 transfer 前逐位相同**（`src/tests/test-worker-gen.html` 已有 GEN 往返用例可扩展）。
6. **新增：重复 buffer 必须抛错** —— transfer 列表含同一个 `ArrayBuffer` 两次时**必须抛 `DataCloneError`**
   （**不得静默去重**，见 §5.2b）。**这是响亮失败**，不需取证。
7. **新增：`result` 与 `transfer` 引用不同 buffer 时该字段必须仍是零拷贝** —— 见 §5.2c
   （`gen` 的 `nonEmpty` 陷阱）。⚠️ **它不抛错**（实测），**必须靠 worker 侧 detach 取证**；
   「不同源」与「漏 transfer」是同一类静默失效。
8. **新增：空通道仍能正常回包** —— `mesh` 三通道全空（12 个零长 buffer）时回包仍正常
   （若实现按 §3.3④ 只 transfer 非空 buffer，**空 buffer 不在列表里也不得报错**）。

### 6.1 ☠️ 取证手法：**包装 `self.postMessage`**（非侵入，判别力已实测验证）

⚠️ **不可行的方案（在 `installRpcHandler` 里 `console.log(transfer.map(t => t.byteLength))`）**：

- **测不出「漏掉的 buffer」** —— 漏掉的 buffer 根本不在 `transfer` 数组里，它的 `byteLength` 不会被打印；
- `transfer` 是所有 handler 共用的局部变量，`gen`(4) / `mesh`(12) 混跑时**分不清哪个 0 属于谁**；
- 它是**生产代码里的临时 console.log**，必须事后移除（移除前跑 bench 会污染性能数据）。

✔ **可行方案（2026-12-09 实测验证）**：**在测试 worker 里 import 真实 `world-worker.js` 后，
包装 `self.postMessage`**，逐条记录回包的 transfer 完整性 —— **生产代码零改动**：

```js
import { installRpcHandler } from '<repo>/src/core/worker-pool.js';
import '<repo>/src/workers/world-worker.js';   // 真实 handler 装到 self.onmessage
const realOnMessage = self.onmessage;          // 保存真实入口

const walk = (v, seen, acc) => { /* 递归收集 ArrayBuffer / ArrayBuffer.isView */ };
const realPost = self.postMessage.bind(self);
self.__probe = [];
self.postMessage = (msg, transfer) => {
  if (msg && msg.__rpc === true && msg.ok === true) {
    const inResult = walk(msg.result, new Set(), []);
    const tset = new Set(transfer || []);
    self.__probe.push({
      transferLen: (transfer || []).length,
      resultBufLen: inResult.length,
      missed: inResult.filter((x) => !tset.has(x)).map((x) => x.byteLength),   // 仍走克隆
      orphan: (transfer || []).filter((x) => !inResult.includes(x)).map((x) => x.byteLength), // 静默 detach
      afterLens: (transfer || []).map((x) => x.byteLength),                    // 移交后应全 0
    });
  }
  return realPost(msg, transfer);
};
self.onmessage = (ev) => { /* `__probeRead` 分支用 realPost 回 probe，其余转 realOnMessage */ };
```

**判别力已实测**（真实 `world-worker.js`，未改生产代码）：

- `gen`（现状）：`{transferLen: 0, resultBufLen: 4, missed: [65536, 32768, 32768, 8], orphan: [], afterLens: []}`
  ⇒ **`missed` 非空 = transfer 未生效**，且能**按字节量指出是哪个 buffer**；
- `layout`（现状）：`{transferLen: 0, resultBufLen: 8, missed: [1120, 2760, 5808, 432, 560, 680, 0, 2032], orphan: []}`
  ⇒ **顺带发现了 §3.3① 的事实错误**（`layout` 有 8 个 typed array 视图）。

⇒ **因此 N3 / N5 / N6 三条负向验证都归入「静默失效」类，必须用本节取证**；
N1 / N2 / N4 / N7 是响亮失败（spec 红），不需取证。

⚠️ **包装 worker 的三个前提**（已实测）：① 它是 **module worker**（要 `import` 真实文件）；
② 必须**先 import 再保存 `self.onmessage`**（import 是同步执行 `installRpcHandler`）；
③ 包装 `self.postMessage` 不影响真实 handler 的执行（只拦出参）。

### Tier 2 / 4

9. `npm run check`（arch + data + lint）
10. **`npm run bench -- --check`（热路径必跑，~5min）** —— 见 §7.3
11. 消费方 spec：`render-terrain`（`drawCalls < 100` 冻结门）、`m3-fullscene`、`sun-shadow`、`water-reflect`
    ⚠️ **另需 `structure-gen`**（真实 world-worker 往返 + genP95 10ms 冻结门）——
    `installRpcHandler` 是**全部 worker handler 的唯一出口**，不能只算主线程侧消费方。
12. **性能复测（§7.2 的 M5）** —— 关 profiler 重测 worker 侧 `postMessage` + 主线程 `HandlePostMessage`

> ☠️ **冻结断言纪律**：`src/tests/test-worker-gen.html` 有 **`gen p95 < 8ms`** 这条**冻结断言**。
> transfer **应该让它变快**；但**若实测反而变慢而变红 ⇒ 停下报告，不擅自改断言、不放宽阈值**
> （项目规则：计划里标「冻结」的数字不符时停下来报告）。
> ⚠️ **预期方向**：§1.1 的 arm 实测显示 `gen` 形状 transfer 快 19µs/条，**方向为正**；
> 但 `gen p95 < 8ms` 量的是 **GEN 整体**（含 `fillColumn` / `applyStructures` / 光照），
> IPC 只占其中一小块 ⇒ **不得预期它会明显改善，只不得变慢**。

### 负向验证（必需环节）

注入后**读回源码确认落地**（用 `edit`，**禁 `sed -i`**），还原用 `cp` 副本（**禁 `git checkout`**）：

| # | 注入 | 必须真 FAIL | 类型 |
|---|---|---|---|
| N1 | transfer 列表**不** `.filter(Boolean)`（`light: null` 分支） | 判据 4（抛 **`TypeError`**，不是 `DataCloneError`） | 响亮 |
| N2 | 把 `installRpcHandler` 的 transfer 参数**去掉**（退回克隆） | 判据 2（主线程拿到套封） | 响亮 |
| N3 | `mesh` 的 transfer 列表**漏掉 `cutout` 通道** | 判据 5 + §6.1 取证（stash 里 `cutout` 4 个 buffer 非 0） | ☠️ **静默** |
| N4 | 把裸 `result` 也当 `{result, transfer}` 解析（破坏向后兼容） | 判据 3（4 个无 buffer 的 handler 全挂） | 响亮 |
| N5 | `gen` 的 transfer 列表漏 `nonEmpty` | 判据 5 + §6.1 取证（stash 里 `nonEmpty` 非 0） | ☠️ **静默** |
| **N6** | `gen` 把 `nonEmpty` 写成**两次** `scanNonEmptySections(...)` 调用（§5.2c） | 判据 7 + §6.1 取证（stash 里 `nonEmpty` 非 0）——**不抛错** | ☠️ **静默** |
| **N7** | transfer 列表里把同一个 buffer 写**两次**（§5.2b） | 判据 6（`DataCloneError`：duplicate） | 响亮 |

⚠️ **N6 的类型已订正**：旧版写「N6 是响亮失败、直接抛 `DataCloneError`」**不成立**（§5.2c 实测）——
**N6 与 N5/N3 同类，都是「内容全对、只是不零拷贝」的静默失效**，必须用 §6.1 取证。
**N6 与 N5 也不可互相代替**：N5 验的是「列表写漏」，N6 验的是「同名字段不同源」。

⚠️ **「响亮」只在 fixture 里成立（§5.2e 新发现）**：
生产里 scheduler 的三个 `.catch(() => {...})`（`scheduler.js:169` / `:473` / `:629`）
**静默吞掉所有 reject 且不记 console/计数器** ⇒ N1/N2/N4/N7 在真实游戏里
表现为「地形/网格永远加载不出来、控制台安静」，**不是报错**。
⇒ **它们的 RED 判据一律跑 fixture**；**不得**把「运行期会报错」当防线（它不会）。

---

## 7. arm / 120Hz 影响面

### 7.1 语义层：零影响（架构无关）

transfer 是 **Web 标准语义**，行为在 x86 与 arm 上**逐位相同** —— detach 语义、所有权移交、
`DataCloneError` / `TypeError` 触发条件都是规范定义的，与 CPU 架构无关。

⇒ **不存在「arm 上 transfer 行为不同」这回事。** 这一层可以放心。
**§1.1 / §5.2b / §5.2c / §5.2 / §6.1 的语义实测都是在 arm64 上做的** —— 它们验证的是规范语义，
**与平台无关**，所以这些结论**对 x86 同样成立**。

### 7.2 性能层：方向为正，**量级必须由 M5 实测给出**

transfer 消除的是**结构化克隆的字节拷贝 + 序列化**，这部分与架构关系较弱 ——
无论 x86 还是 arm，拷贝 131KB 都比移交指针贵。**方向为正。**

⚠️ **但收益上界由「每次调用的固定开销」决定，而不是由字节量决定**：

| 不确定点 | 说明 | 后果 |
|---|---|---|
| **`postMessage` 的固定开销占比** | transfer 消除**按字节计**的部分，消除不了**每次调用的固定成本**（消息路由、任务投递、事件循环唤醒）。**x86 实测：已零拷贝的 23.3KB 派发侧消息仍要 144.6µs/次**（§11.3）；arm 实测：零长度 buffer 的 transfer 反而比克隆贵（§3.3④） | 固定开销占比越高 ⇒ 相对收益**越小** |
| **arm 统一内存架构** | Apple Silicon 是统一内存，`ArrayBuffer` 移交理论上比 x86 更便宜（无跨 NUMA 拷贝） | **可能让 arm 收益更大** —— ⚠️ **这是推断，未实测** |

⚠️ **「arm 收益更大」不得反过来推出「x86 收益也大」** —— §0.1 已说明：
x86 上固定开销占主导（144.6µs 基准），所以 **transfer 消掉的比例在 x86 上只会更低、不会更高**。

### 7.2a ✅ 实施后实测（2026-12-09，arm64 / apple-metal-3 / **无 profiler**）

**M5 双向对照**（计划 Task 4 Step 1 口径）：同种子 / 同任务批 / 无 profiler，
**两侧只差「回包是否 transfer」一个变量**；A 侧 = `3223220`（任何生产改动之前），B 侧 = 已实施。交替 3 轮。

| 指标 | A（无 transfer） | B（加 transfer） |
|---|---:|---:|
| 回包条数 | 8 | 8 |
| 回包总字节 | 1,048,640 B | 1,048,640 B |
| **走 transfer** | **0 B** | **1,048,640 B** |
| **走结构化克隆** | **1,048,640 B** | **0 B** |
| 8 个 `gen` 墙钟（3 轮） | 86.5 / 73.9 / 86.2 ms | 85.9 / 87.0 / 94.5 ms |

**两条结论**：

1. **transfer 完全生效**：B 侧结构化克隆字节**归零**，而总字节与条数与 A 侧**逐位相同**
   ⇒ 语义等价（主线程拿到的 buffer 内容/长度不变）。
2. **无可测墙钟收益**：两侧分布**重叠**（A 73.9~86.5ms vs B 85.9~94.5ms）——
   131KB×8 的克隆成本被 GEN 本身的 ms 级计算淹没。**与 §0.1 的判断一致**：
   旧版宣称的「1.6s / 38s」不成立。

⚠️ **本表是 arm 数据，不得当作 x86 结论** —— x86 的 M5 仍需在 x86 机器上跑
（计划 Task 4 Step 1）。**在 x86 实测出结果前，§0.1 的「收益待实测」不得改写为具体数字。**

**arm 门禁（计划 Task 4 Step 3）**：`npm run bench -- --check` → **通过（无显著回退）**，
4 场景 fps 119.99~120.01 / p95 9.1~9.2ms；基线文件 `docs/m3-baseline.*` **未被改写**
（`--check` 分支不写基线）。

### 7.3 arm 侧纪律（与既有规则一致）

- **「~15× 于方案 C」这个量级比已撤回**（§0.1）—— **任何平台都不得引用**
- 实施时 **arm 侧必须单独跑 `npm run bench -- --check`**（`docs/m3-baseline.json` 生成于 2026-09-02 的 `apple/metal-3`）
- **回退 >10% 即停下报告，不改阈值、不改基线文件**
- ⚠️ **120Hz 帧预算只有 8.33ms**：**真正要盯的不是本项，而是 P2 的 `optimize()` 尖刺（20~47ms）** ——
  后者在 120Hz 上会直接打穿（单次尖刺 = 2.4~5.6 帧预算）

### 7.4 本项在 arm 上的风险等级

**低。** 理由：① 语义层零风险（§7.1）；② 消除的是与架构弱相关的字节拷贝（§7.2）；
③ 不动渲染发布路径、不动 mesher、不动任何冻结常量。
⇒ **本项是 P1~P5 里 arm 风险最低的一项**，也是「本来就该做」的补齐。

⚠️ **但「风险低」不等于「收益大」** —— 见 §0.1：收益量级**待 M5 实测**。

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
- **不给 `layout` / `atlas-meta` / `debug-flags` / `ai` 加 transfer**：它们不在本项范围（§3.3①）——
  ⚠️ **但 `layout` 实际带 8 个 `Int32Array` 视图（13392 B，仍走结构化克隆）**，见 §3.3① 订正；
  **另三项实测确实无 buffer**。四者**必须保持能跑**（判据 3 的向后兼容）。

---

## 10. 工作量与范围

- `src/core/worker-pool.js` 的 `installRpcHandler`：**约 5 行**（取 `transfer` + `.filter(Boolean)` + 传参）
- `src/workers/world-worker.js` 的 3 个 handler：`gen` / `mesh` / `light` 的 `return` 形状改为 `{ result, transfer }`
- 判据新增：`src/tests/test-worker-pool.html`（+ `tools/test-tiers.mjs` 已在 `worker-pool` 登记）
  + `src/tests/test-worker-gen.html` + **`tests/worker-gen.spec.mjs`（需加 §6.1 取证所需的 console/第二条 RPC 断言）**
- **无新依赖、无协议变更**（回包字段形状不变，只多一个伴随的 transfer 列表）
- 预计：TDD 判据 → 实现 → 负向验证 **N1~N7** → `npm run check` → 消费方 spec（含 `structure-gen`）
  → `npm run bench -- --check` → **M5 关 profiler 复测（给出收益的实测值）**

⚠️ **收益不得在实施前预支**：本设计的产出是「补齐一个早该有的能力」（§2），
而**不是**「38 秒省 1.6 秒」—— 后者已撤回（§0.1）。**实施后必须用 M5 给出实测收益**，
并据实订正 §0.1 与前序文档的 §11.4 排序。

---

## 11. 与前序工作的关系

| 前序 | 关系 |
|---|---|
| **v3.81**（`2026-12-07-mesh-dispatch-time-budget-design.md`）**§9** | 该文记录了同一缺陷并写明「属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**」⇒ **本设计是兑现那个被挂起的项**，不与 v3.81 的闸门结论冲突 |
| **M1 计划**（`2026-08-19-m1-voxel-core-loop.md:1119`） | 该文写明「M3 调优时如需零拷贝再给 `installRpcHandler` 加 transfer 支持」；**M3 确实排期并完成了（`2026-08-20-phase1-remaining-roadmap.md:81` 六任务），但六任务里没有一项接这一项**（§2.3a 订正）⇒ **本设计是兑现那笔「排期了却漏了」的欠账** |
| **v3.83**（`2026-12-08-section-view-hoist-bounds-design.md`）**§11.4** | 该文把本项排为 **P1**（理由是「量级 ~10× 于方案 C」）；**该量级依据已撤回**（§0.1）⇒ 见下方「⚠️ §11.4 的 P1 排序与 G7 需订正」 |
| **方案 C 的 G0**（IPC 单价定性） | **正交且互补**：G0 要定性「`postMessage` 单价是否随派发节奏变化」；本设计直接消除按字节计的克隆成本。**两者都做完才能完整解释 174µs/条 的构成** |

⚠️ **v3.81 的结论一字不改**：`meshDispatchBudgetMs` 3/6ms 在默认 `low` 档不破门、不建议上调 ——
本设计降低的是**回包接收**成本，与**派发闸门**正交。

### 11.9 ⚠️ 前序文档 §11.4 的 P1 排序与 §11.7 的 G7 需订正

**待办（本设计不擅自改前序文档 —— 但实施前必须先订正，否则优先级决策建立在已撤回的数字上）**：

| 前序文档位置 | 现有内容 | 需订正为 |
|---|---|---|
| `2026-12-08-section-view-hoist-bounds-design.md` §11.4 P1 行 | 「worker 侧 876ms/5032 条 + 主线程 722ms……**量级 ~10× 于方案 C**」 | **量级依据撤回**：876ms/722ms 是「缺陷存在」的证据，**不是 transfer 的收益上界**（§0.1 三条理由）；P1 的排序依据须重定 |
| 同上 §11.7 **G7** | 「P1~P3 应当先于方案 C 落地，否则方案 C 的收益被它们掩盖」 | **G7 失效**：P1 收益量级未知（待 M5），无法断言它「掩盖」方案 C |
| 同上 §11.8 表格 | 「P1 在 arm 上未必仍 > P4」 | 仍成立，但**应补一句**：P1 与 P4 的量级在**两个平台上都未实测**（不只 arm） |

**同 trace 里最硬的两个数字**（优先级决策应基于它们）：

- **P2** `_ensureCapacity` → `optimize()` 尖刺：**单次 20~47ms，6 个 >35ms 帧** —— 在 120Hz（8.33ms 预算）上直接打穿
- **P3** `getBoundingSphereAt`：**每帧 682ms**（占帧脚本 7.1%）—— 每帧稳定开销，非尖刺

⇒ **建议**：实施本项前，先把 §11.4 的 P1 行与 §11.7 的 G7 按上表订正；
本项仍值得做（§2「本来就该做」），但**不得以「P1 收益最大」为理由抢占 P2/P3 的排期**。
