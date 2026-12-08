# mesh 派发时间预算 + 空 section 剪枝设计

> **日期**：2026-12-07
> **来源**：GitHub issue [#5](https://github.com/jayli/mc-heavy/issues/5)（`性能：mesh 派发突发的长帧（64% 的 >16.7ms 帧）+ 66.7% section 全空气的无效派发`）
> **性质**：issue #5 的**修正版设计**。原文含 1 处被实测推翻的前提、1 处会静默漏画的遗漏、1 条恒真判据、2 处数字标定偏差 —— 本文件逐条订正并给出最终口径。
> **范围**：只做**派发段**。水面反射降频 / 准心异步回读 / BatchedMesh 容量不随视距缩放（#4 遗留）**本轮不动代码**。
> **状态**：**已实施**（commit `aa3e952`，roadmap v3.81）。实施计划见 `docs/superpowers/plans/2026-12-07-mesh-dispatch-time-budget.md`。
> ⚠️ **2026-12-08 x86 真机复测（两轮）**：首版结论「标定值 3/6ms 在 x86 上破门」**已被同日第二轮推翻** ——
> 根因是探针用错了档位（跑了 `?budget=high`，而 60Hz 机器 `auto` 落 `low`）。**默认档位下不破门**：
> `T_mesh` 仅 +6.6%，而派发段最坏帧 **23.5 → 8.2ms（−65%）**（去掉闸门会打穿 60Hz 帧）⇒
> **3/6ms 一字未改，不建议上调**。详见 §11.3。
> 另：旧吞吐判据（`uploadQueue` 收敛时间）零判别力，**判据已改为 `T_mesh`**（§7 第 4b）。

---

## 0. 一句话结论

**把 `scheduler.update` 的 mesh 派发闸门从「只有个数」改成「时间预算优先 + 个数兜底」，与已有的上传段闸门同口径；
并用 GEN 回包携带的 8 字节非空位图跳过零几何 section 的 `getSectionView` + IPC（实测剪掉 44~47%）。
不改变任何最终收敛状态，不改任何渲染/玩法参数。**

**本机（M5 Pro / arm64）已实测（真实实施后）：填充墙钟 −12~15%（不变慢）、单帧派发峰值 64 → 58、派发总数 −11%。**
即「削尖刺不损吞吐」在本机成立（详见 §3.5 / §3.5b）。x86 那侧待真机复测。

🟡 **2026-12-08 已在 x86（Intel i7-9750H）完成两轮复测**：**默认 `low` 档位下不破门**
（`T_mesh` +6.6%，派发段最坏帧 **23.5 → 8.2ms，−65%**）⇒ **3/6ms 不建议动**。
首版「破门」结论源于探针跑 `?budget=high`（60Hz 机器默认走不到）—— 详见 §11.3 的订正。

---

## 1. 目标 / 非目标 / 反目标

### 目标
1. 消除派发段单帧突发把 60Hz 的 16.7ms 帧预算打穿（issue 实测：108 个 >16.67ms 的帧里 **81 个（64%）**由派发引起，稳态段占 72%）。
2. 跳过零几何 section 的无效派发（issue 估 45~66%，**本文件实测修正为 44~47%**）。
3. 不劣化 Apple Silicon（issue 的硬约束）：机制是「按机器自适应」而非「为 x86 改参数」。
   ✅ **本机已实测达成**：真实实施后填充墙钟 −12~15%（不慢）、单帧峰值 64 → 58、派发总数 −11% —— 见 §3.5b。

### 非目标
- 不改 `meshDispatchPerFrame` 冻结值（64/128）—— 被 `src/tests/test-budget.js` 4 处 + `tests/m3-budget.spec.mjs:31,55` 逐字钉住。
- 不改 `meshUploadBudgetMs`（3/6）、不改 `CAPACITY`、不改任何渲染/玩法参数。
- 不动 `_processUploadQueue` 的语义（只加回归断言）。

### 反目标（做成了也算失败）
- **位图漏维护某个写入口** ⇒ 往原本空的 section 写方块**永远画不出来**（数值判据全绿、画面缺块）。
- **打点无条件 push** ⇒ T4 的 p95 判据被零样本压成恒真。
- 把 `_meshedSections` 的语义从「至少上传过一次」改成「至少处理过一次」。

---

## 2. 问题（全部来自 issue 的 trace 实测，本节数字未做修正）

| 指标 | issue 实测值 |
|---|---|
| 时长 / 帧数 | 38.3s / 2201 帧（平均 57.8fps） |
| 主线程 JS p50 / p90 / p95 / p99 / max | 4.08 / 10.70 / 16.23 / 29.33 / 104.7 ms |
| > 16.67ms 的帧 | 108 个（4.9%），超出量合计 1149ms（占墙钟 3.0%） |
| worker 5 线程占用 | 46~51%（≈2.4 核） |

**长帧归因（108 个）**：mesh 派发/上传 **81（64%）** · V8 native 13（12%）· 水面反射 4（10%）· 准心回读 1（7%）· 主渲染 6（6%）· 其它 3（1%）。

**派发是突发的**：1489 帧（68%）一次都不派发，但 `_handleColumnReady` 每来一列就入队 8 个 section + 4 邻列的边界重 mesh（最多再 32 个），GEN 回包成批到达 ⇒ 单帧几十上百个（实测最高 103）。

| 单帧派发数 | 帧数 | 帧时 p50 | p90 | max |
|---|---|---|---|---|
| 0 | 1489 | 3.4ms | 5.8 | 95 |
| 1–8 | 434 | 5.7 | 15.4 | 94 |
| 9–32 | 219 | 7.1 | 17.0 | 73 |
| 33–64 | 45 | **15.1** | 22.2 | 34 |
| 65–96 | 13 | **20.4** | 41.5 | 105 |
| >96 | 1 | **91.5** | — | 91 |

### 2.1 根因（已逐字核实）

`src/core/scheduler.js:190-198` 的派发闸门**只有个数、没有时间**：

```js
let dispatched = 0;
while (this._meshQueue.length && dispatched < this.budget.meshDispatchPerFrame) { ... }
```

而 60Hz 档 `meshDispatchPerFrame = 128`（`src/core/budget.js:10`，注释标为「帧间隔翻倍，预算等比放宽」）。

**不对称**：同一个管线的上传段 `_processUploadQueue` **有**时间闸门（`performance.now() - t0 < this.budget.meshUploadBudgetMs`），派发段没有。

### 2.2 与 #4 的关系（避免重复调研）

`#4` 已定性并修复 `BatchedMesh.optimize()` 的 updateRange 碎片（`52dea4f`）。issue #5 的 trace 是 `52dea4f` **之后**抓的：主线程 `writeBuffer` 事件数 **0**，profiler 样本全 trace 仅 348ms / 0.9%。**两者无因果关系**。

`#4` 结尾留的未修项「容量不随视距缩放」在本次 trace 里仍存在（4 次 `optimize()` 尖峰：t=13.7s ~53ms / t=22.2s ~28ms / t=27.9s ~37ms / t=32.2s ~28ms），**本 issue 不动它**（要动冻结常量，需单独立项）。

---

## 3. 对 issue #5 的订正（本文件的核心）

### 3.1 🔴 ⑤（meta 惰性化）的前提被实测推翻 —— 整条砍掉

**issue 原文**：「实测事实：GEN 产出的 392 个 section 里 **392 个的 meta 全零（100%）**。原因是 GEN 期没有任何代码写 meta（`makeColumnSetter` 只在 meta 参数非 0 时写，而结构产物里 meta 全是 0）。」

**实测（真实 GEN，seed 12345，169 列 = 1352 section）**：

| 项 | 实测 |
|---|---|
| meta 非零的列 | **27 / 169（16.0%）** |
| 非零 meta 格总数 | **316** |
| 涉及方块 | `handrail` / `handrailA` / `cobblestone_step_updown` / `stone_diorite_step` / `water` / `planks_step` |

**来源不是结构 JSON**（issue 那部分说对了：扫了 `assets/structures/` 全部 83 个产物，`direction` 字段确实全 0），而是三条 issue 没看到的路径：

1. `src/gen/structures/structure-json.js:264` —— `setBlock(..., b.direction || 0)`，stride:5 产物逐格带朝向
2. `src/gen/structures/tarn-altar.js:135-137` —— 祭坛四向台阶硬编码 `meta: 2 / 1 / 3`
3. `src/gen/structures/arena.js:174-181` —— `railPlacementFor(arms)` 反查出的栏杆 `orient`

⇒ **`hasMeta` 标记在真实世界里必然被置位**，issue ⑤ 的「共享零填充 buffer」分支基本不命中，**收益趋近于零**；而它要求的 `hasMeta` 全路径覆盖负担与「静默画错朝向」的风险是实打实的。

**处置：砍掉 ⑤。** 不是「风险/收益不划算」（issue 给的退路口径），是**收益不存在**。

### 3.2 🟡 ③ 的写入口清单漏了 `WorldData.setBlocks()` —— 会静默漏画

**issue 原文**：「在**唯一三个写入口**维护（保守方向：只会「误报非空」，永不「误报空」）：`set()` / `restoreEdits()` / `applyEdits()`」。

**实际是四个**。`src/voxel/world-data.js:199-214` 的批量写入口**直接写 `column.blocks[entry.index]`，不经过 `col.set()`**：

```js
for (const { column, entries } of byColumn.values()) {
  for (const entry of entries) {
    column.blocks[entry.index] = entry.newId;   // ← 不走 ChunkColumn.set
    column.meta[entry.index] = entry.newMeta;
    ...
    column.markDirty(entry.sy);
  }
  column.version++;
}
```

消费方（全部经 `WorldEditor.setBlocks`）：`player/weapons/weapon-controller.js:755`（MAG7 / TNT）· `entities/turrets/turret-service.js:133,137` · `entities/zombie-nests/zombie-nest-service.js:125,129` · `entities/playground/playground-service.js:150,160,201,312` · `core/game.js:4446`。

**漏了这条 ⇒ 「只会误报非空」的保守性不成立**：TNT 炸出一个原本空的 section 里的方块 / 炮塔落在空 section，位图仍为 0 ⇒ **永远画不出来**。

### 3.3 🟡 T4 的判据是恒真的（打点必须条件化）

**issue 原文**：`if (this.perf) this.perf.mark('dispatch-ms', performance.now() - tDisp);`（循环外无条件）+ T4「p95 ≤ `meshDispatchBudgetMs × 1.5`」。

`src/core/perf.js` 的 `RingBuffer` 容量 = `windowSize`（默认 600 帧），`mark()` 每帧 push 一次。**68% 的帧派发数为 0** ⇒ 600 帧窗口里约 400 个样本是 ~0.001ms ⇒ p95 被零样本压到几乎恒满足。

⇒ 打点必须挪进 `dispatched > 0` 分支。

### 3.4 🟡 数字标定偏差

| issue 值 | 实测 | 说明 |
|---|---|---|
| 空 section **66.7%** | **44.3%**（跨 region 169 列 / 1352 section）<br>**47.1%**（vd=8 满盘 289 列 / 2312 section） | issue 的 66.7% 是「13×13 窄半径、无天空岛」样本。vd=8 各 sy 非空分布 `289 289 263 106 125 110 40 1` 与 issue 形态一致，但剪枝收益按 **45~47%** 算 |
| `getSectionView` **0.13ms**（占派发 45%） | **0.0357ms**（Node 本机实测）<br>`world-data.js:230` 注释记的实测是 **0.028ms** | issue 的「getSectionView 45% / postMessage 45%」拆分**不成立**（差 4.6 倍）。0.275ms/次 的总单价可能仍对（x86 + postMessage），但成本模型要重算 |
| `scanNonEmptySections` u32 快 **2.1 倍** | **2.0 倍**（12.29µs → 6.14µs/column），两种实现逐位一致 | 可用 |

### 3.5 🟢 ① 的 arm 侧推算已实测 —— issue 的结论对，但推算数字错了

**issue 原文**：「arm 上帧时本来就够用 ⇒ 每帧能派发的个数**不低于现在**，行为几乎不变」。

issue 的**结论正确**，但它给的推算数字错得离谱（§3.4：`getSectionView` 0.13ms、§3.5：2ms ≈ 10~30 个/帧）。**本机（M5 Pro，arm64）真实游戏页实测**：

**arm 真实派发单价 = 0.0536 ms/次**（2048 次取均值，含 `getSectionView` + `postMessage` 全链路；比 issue 记的 x86 0.275ms **快 5.1 倍**）。
**真实实施后（2026-12-07）降到 0.02939 ms/次**（2038 次均值）—— 空 section 早退省掉了 `getSectionView` + IPC。

| 档 | 单价 | 预算 | 可派发数 | vs `meshDispatchPerFrame` |
|---|---|---|---|---|
| high（arm，120Hz） | 0.0536ms | 3ms | **~56 个/帧** | 64 ⇒ **闸门几乎不触发** |
| low（x86，issue trace） | 0.275ms | 4ms | ~15 个/帧 | 128 ⇒ **确实会收紧** |

**填充墙钟实测**（`?vd=8&seed=12345`，瞬移到全新区域 → 队列完全收敛，4 档 × 3 轮交替对照）：

| 档位 | 墙钟 (3 轮) | 均值 | 单帧派发峰值 | vs 无闸门 |
|---|---|---|---|---|
| 无闸门（现状） | 3126 / 2481 / 2502 ms | 2703 | 64 | — |
| **high 3ms** | 2579 / 2506 / 2510 ms | 2532 | **59** | **−6.3%** |
| **low 6ms** | 2496 / 2488 / 2497 ms | 2494 | 64 | −7.7% |
| 2ms | 2515 / 2489 / 2488 ms | 2497 | **36** | −7.6% |

⇒ **arm 上填充不变慢，实测略快 6~8%**（噪声范围内；首轮 3126ms 是预热离群值）。

**根因**：arm 上填充的瓶颈**不是主线程派发**，而是 worker GEN/MESH 吞吐。主线程每帧能发 59 个而 worker 一帧根本消化不完 —— 派发段本来就有大量空闲。闸门只把少数几帧的峰值（64 → 59）削平，**不改变总量**。

### 3.5b ✅ 真实实施后复测（2026-12-07，代码已落地）

上表是**探针模拟**（在探针内 patch `scheduler`）。实施后用同一口径复测：

| 档位 | 墙钟 (3 轮) | 均值 | 单帧派发峰值 | 派发总数 | vs 无闸门 |
|---|---|---|---|---|---|
| 无闸门 | 1963 / 1081 / 1197 ms | 1414 | 64 | 1207 | — |
| **high 3ms** | 1314 / 1188 / 1230 ms | 1244 | **58** | 1073 | **−12.0%** |
| low 6ms | 1205 / 1181 / 1231 ms | 1206 | 64 | 1067 | −14.7% |
| 2ms | 1223 / 1189 / 1250 ms | 1221 | 39 | 1079 | −13.7% |

**比预测更好**：填充 −12~15%（预测 −6~8%），且**派发总数 1207 → 1073（−11%）** =
空 section 剪枝的真实收益（探针模拟阶段无剪枝，两档 `sent` 相同）。

⇒ 标定值 **3/6ms 在 arm 上确认定档**，**不需上调**。

⚠️ **x86 那侧（issue 的 0.275ms）本机无法复现**，文档中标为「issue 实测、本机未验证」。若 0.275ms 成立，low 档 4ms ≈ 15 个/帧 **确实会慢**，需真机复测确认。

⇒ 标定值 **3/6ms（与上传预算同值）** 在 arm 上已实测可直接定档，**不需上调**。

### 3.6 🟢 ②c 的 `_meshedSections.add`：不加

`_meshedSections` 的**唯一**消费方是 `_handleColumnReady:552`（邻列到达时，重入队**邻列**中已 mesh 过的 section）。

- 加了**不会漏画**：空 section 进集合，只会让邻列到达时多走一次 O(1) 早退。
- 但**收益为零**，且把语义从「至少上传过一次」改成「至少处理过一次」，污染 `stats().sections`（`scheduler.js:718`）的口径。

⇒ 早退但**不加**集合。

---

## 4. 设计

### 4.1 原则

1. **不削峰值单价，只摊突发。** 时间预算回答「这一帧还有没有钱」，不是「这一帧有多少个名额」。
2. **闸门放在成本真正发生的那一点** —— 在 `_sendMeshTask` 的调用循环加闸门，不另加一层调度（照 `shadowScheduler` 的教训）。
3. **判据单一权威。** 非空位图由 GEN 产出（worker 本来就扫过整个 column），主线程只消费，**不新增第二份体素缓存**（红线 1）。
4. **零游戏功能变化。** 空 section 本来不产生任何几何；时间预算只改变「早一帧还是晚一帧出现」。

### 4.2 ① `src/core/budget.js` — 新增派发时间预算

```js
export const BUDGET_PROFILES = {
  high: { meshUploadBudgetMs: 3, meshDispatchPerFrame: 64,  meshDispatchBudgetMs: 3 },
  low:  { meshUploadBudgetMs: 6, meshDispatchPerFrame: 128, meshDispatchBudgetMs: 6 },
};
```

`_apply()` 同步赋值，`snapshot()` 加该字段。

⚠️ **不动 `meshDispatchPerFrame`**：它是「防跑飞」的兜底，冻结值被 `test-budget.js` 与 `m3-budget.spec.mjs` 逐字钉住。

⚠️ **标定值 3/6ms 在 arm 上已实测可直接定档**（§3.5：填充 −6.3% / −7.7%，不需上调）。
⚠️ **x86 侧未验证**：若真机复测 `uploadQueue` 收敛时间增长 >20% 才上调，**不放宽 T4 阈值**。

### 4.3 ② `src/core/scheduler.js` — 双闸门 + 位图入队 + 空 section 早退

**(a) 3c 循环**（替换 190-198）：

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
// ⚠️ 只在有派发的帧打点：68% 的帧派发数为 0，无条件 push 会让 p95 被零样本压到恒满足（§3.3）
if (this.perf && dispatched > 0) this.perf.mark('dispatch-ms', performance.now() - tDisp);
```

**(b) `_handleColumnReady` 本列按位图入队**（`:546`）：

```js
const mask = column.nonEmptySections;
for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) {
  if (mask[sy]) this._enqueueMesh(cx, sy, cz);
}
```

邻列重 mesh 那段（`:549-556`）**不动**，由 (c) 兜底。

**(c) `_sendMeshTask` 空 section 早退**（`:587-604`）：

```js
if (!column.nonEmptySections[sy]) return;   // 空 section 零几何：省掉 getSectionView + IPC
```

- **不加 `_meshedSections.add`**（§3.6）。
- **顺序**：早退必须在 `getColumn` / `state === 'ready'` 检查**之后**。
- **何时命中**：位图不降级（§4.4），所以「编辑后变空」不命中；真正命中的是三条绕过 `_handleColumnReady` 的路径 —— `_markDirtyByMask`（light 写回走 `col.markDirty(sy)`，**不置位图**）、`_pendingMesh` 重查（`:186-189`）、`remeshSections({fastPath:false})`（`:695`）。

### 4.4 ③ `src/voxel/chunk-column.js` — 位图 + 扫描函数

```js
/** 非空 section 位图（派生标记，只用于跳过零收益的派发；不参与任何渲染/玩法判据） */
this.nonEmptySections = new Uint8Array(SECTIONS_PER_COLUMN);
```

**四个写入口**（issue 只列了三个，见 §3.2）：

| 入口 | 位置 | 备注 |
|---|---|---|
| `ChunkColumn.set()` | `chunk-column.js:53-70` | `this.nonEmptySections[sectionOf(y)] = 1` |
| `ChunkColumn.applyEdits()` | `chunk-column.js:114-119` | Worker 侧；随后被 GEN 回包位图覆盖 |
| `ChunkColumn.restoreEdits()` | `chunk-column.js:135-146` | **新增行为**：该方法刻意不 bump version、不置脏（`test-chunk-column.js:53` 钉住「不 bump version」），加位图置位不破坏既有断言 |
| **`WorldData.setBlocks()`** | **`world-data.js:199-214`** | **issue 漏了**。直接写 `column.blocks[]` 不经 `col.set()` |

**不实现降级**（变空后位图仍为 1）：那需要反向扫描，收益不抵复杂度；清空靠 column 卸载重建。代价只是多派发一次零几何。

**Worker 侧的 GEN 路径不需要维护位图**：`src/gen/*` 直接写 `column.blocks[]`（`terrain.js:79-103` / `caves.js:82,91` / `tarn-terrain.js` / `apply.js`），但位图由 `gen()` 返回前的一次扫描统一产出（§4.5）。

**扫描函数**（Worker / 主线程 / 单测三处共用一份，红线 8）：

```js
/**
 * 扫描 column 的 8 个 section，返回非空位图。
 * ⚠️ 用 Uint32Array 视图 4 格一判：实测 6.14µs vs 逐 u16 的 12.29µs（2.0 倍，8 个 section 合计）。
 * ⚠️ Uint32Array 视图要求 byteOffset 是 4 的倍数 —— blocks 若是未对齐的 subarray 会抛 RangeError。
 *    GEN 回包与 ChunkColumn 构造都是全新 buffer（offset 0）⇒ 当前安全；加断言防止将来误用。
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

### 4.5 ④ `src/workers/world-worker.js` — GEN 回包带位图

`gen()`（`:96-105`）return 追加：

```js
nonEmpty: scanNonEmptySections(column.blocks).buffer,
```

8 字节，走 `postMessage` 的结构化克隆（`installRpcHandler` 的回包无 transfer 参数），**不必进 transfer 列表**。

`Scheduler._onGenResult` 里，**在 `restoreEdits` 之前**：

```js
column.nonEmptySections.set(new Uint8Array(r.nonEmpty));
```

顺序理由：worker 的位图在 `applyEdits` **之后**扫描 ⇒ 已含 edits；主线程 `restoreEdits` 再 OR 进位图是**防御性冗余**（同一份 `getEdits` 来源，值相同），方向单调「误报非空」= 安全。

### 4.6 ⑤ ~~meta 惰性化~~ — 砍掉（§3.1）

---

## 5. 影响面（对原有功能零变化的依据）

| 改动 | 有无功能变化 | 依据 |
|---|---|---|
| ① 新增 `meshDispatchBudgetMs` | **无** | 纯新增字段；`meshDispatchPerFrame`(64/128) 与 `meshUploadBudgetMs`(3/6) 一字不动 |
| ① 标定值 3/6ms | **arm：无**（实测填充 −6~8%，单帧峰值 64→59）<br>**x86：待复测** | arm 上瓶颈是 worker 吞吐不是主线程派发（§3.5）；x86 若 0.275ms 成立则 4ms ≈ 15/帧，会慢 | x86 真机复测 `uploadQueue` 收敛时间增长 ≤20%；超了上调标定值，**不放宽 T4 阈值** |
| ②(a) `do/while` + 时间闸门 | **无画面/玩法变化** | 只改「早一帧还是晚一帧出现」，最终收敛状态不变 |
| ②(a) 条件化打点 | **无** | 纯观测 |
| ②(b) 位图入队 | **无画面变化** | 位图为 0 的 section 本来就产 0 顶点：mesher 迭代域是**中心 16³**（`mesher.js:980-987`，`vx = lx + 1`），`uploadSection` 对 `vertexCount === 0` 只删 slot 无 GPU 成本（`render-world.js:461-469`） |
| ②(c) 空 section 早退 | **无** | 同上 |
| ③ 位图 | **无** | 派生标记，不参与任何渲染/玩法判据，不新增第二份体素缓存（红线 1） |
| ③ `restoreEdits` 置位 | **无** | 位图与 `dirtySections` 是两个独立数组，无交叉 |
| ③ 不降级 | **无** | 只会多派发一次零几何 |
| ④ GEN 回包 +8 字节 | **无** | 结构化克隆 |
| ⑤ 砍掉 | **无** | 不做 |

**唯一可能有感知的变化**：x86 机器上的世界填充速度（arm 上实测无变化，§3.5）。

---

## 6. 测试

| 编号 | 文件 | 判据 |
|---|---|---|
| **T1** | 新 `src/tests/test-scheduler-dispatch.js`（Node，Tier 1） | ① 预算耗尽后仍至少派发 1 个（`do/while` 语义）；② 总数 ≤ `meshDispatchPerFrame`；③ `_handleColumnReady` 不把位图为 0 的 section 入队；④ `_sendMeshTask` 对位图为 0 的 section 早退且**不**进 `_meshedSections`；⑤ `_processUploadQueue` 行为逐位不变（回归） |
| **T2** | `src/tests/test-budget.js` | 双档 `meshDispatchBudgetMs` 值 + `snapshot()` 含该字段；**既有两档数值断言一字不改** |
| **T3** | 新 `src/tests/test-nonempty-sections.js`（Node，Tier 1） | ① `scanNonEmptySections` 与逐 section u16 扫描逐位一致（全空 / 全实心 / 单格 / 边界 section）；② 未 4 字节对齐时抛错；③ `set()` / `restoreEdits()` / `applyEdits()` / **`WorldData.setBlocks()`** 四条写入口都置位图；④ 真实 GEN 一把 column → 位图与逐 section 扫描一致 |
| **T4** | `tests/m3-budget.spec.mjs` | 跑动 8s 后 `perf.snapshot().marks['dispatch-ms']` 存在且 p95 ≤ `meshDispatchBudgetMs × 1.5`（**依赖 §4.3(a) 的条件化打点**） |

**T1 / T3 是 Tier 1（协议/调度/纯函数）⇒ 必须 TDD**（RED→GREEN→REFACTOR）。

**新文件必须同时登记两处**（`tools/check-data.mjs` 的 [7] 与 [7b] 双向门会抓）：
- `src/tests/index.html` 的 `import './test-xxx.js'`
- `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`

---

## 7. 验证口径（必须给数字，不许目视）

1. `npm run check`（5.4~6.1s）必须绿
2. `node tools/run-unit-node.mjs --only=test-scheduler-dispatch.js,test-budget.js,test-nonempty-sections.js,test-light-writeback.js,test-chunk-column.js`
3. **负向验证（必需环节）**——注入后**读回源码确认落地**（用 `edit`），还原用 `cp` 副本（**禁 `git checkout` / 禁 `sed -i`**）：
   - 注释掉 §4.3(a) 的时间闸门那行 → T1① FAIL
   - 去掉 §4.3(b) 的位图门 → T1③ FAIL
   - **去掉 `WorldData.setBlocks` 的位图置位 → T3③ FAIL**（issue 没这条，但它才是漏画的实际入口）
   - 去掉 `restoreEdits` 的位图置位 → T3③ FAIL
4. **真机复测**（`?vd=8&budget=high`，与 issue trace 同配置，**需在 x86 机器上跑**）：
   - 基线：长帧 108 个 / 派发段最坏单帧约 26.6ms
   - 目标：**`>16.67ms` 帧数下降 ≥50%**；吞吐不能塌 —— 判据见下面第 4b 条（**不是** `uploadQueue` 收敛时间）
   - 若填充明显变慢 → 回 §4.2 上调标定值，**不擅自放宽 T4 阈值**
   - ⚠️ **arm 上已实测填充不慢（§3.5）**，此项主要验证 x86 侧

   **4b. 吞吐判据 = `T_mesh`，不是 `uploadQueue` 收敛时间**（2026-12-08 实测订正）。
   旧版本文写的是「`uploadQueue` 收敛时间增长 ≤20%」—— **该指标零判别力**：上传段自己有
   每帧 `meshUploadBudgetMs`（3/6ms）的时间闸门，端到端耗时被它钉成**固定节拍**（实测
   12 轮极差仅 **2ms**：2698~2701ms），mesh 管线翻倍也读不出变化。

   | 判据 | 定义 | 阈值 |
   |---|---|---|
   | **`T_mesh`（主判据）** | 整区标脏 → `inflight / meshInflight / meshQueued / pendingMesh` 全归零（**不等 `uploadQueue`**） | **增长 ≤20%** |
   | `T_e2e`（辅，仅存档） | 整区标脏 → 含 `uploadQueue` 也归零 | 无阈值（见上，无判别力） |
   | 派发段最坏帧 | 有派发的帧里 `scheduler.update` 全段耗时 max | 报告用 |
   | 每帧派发数 | `sent / dispFrames` | 报告用（反推闸门是否生效） |

   ⚠️ **测法必须是配对 A/B，不能用「瞬移填新区」**：
   - 「瞬移填新区」每轮要求起点干净，而**重访同一点时区域已加载 ⇒ 两臂跑的不是同一份工作**
     （实测同一点首访 7473ms / 重访 16ms）。
   - 正解：在**已加载完毕**的点上把全区非空 section 全部 `markDirty`，两臂工作量严格相同
     （实测每轮 `dirty === sent === 1285`）、可重复、可配对。
   - 对照臂的实现：把 `budget.meshDispatchBudgetMs` 设为 `1e9` ⇒ `do/while` 的时间条件恒真
     ⇒ **逐字等价于 `aa3e952^` 的 `while (queue && dispatched < 64)`**。等价性要交叉验证：
     实测对照臂 21 帧 = `ceil(1285/64)`，闸门臂 22.2 个/帧 ≈ `3ms / 0.1327ms`。
   - 采样设计用 **ABBA**（A,B,B,A × N 批），同时抵消时间漂移与地形难度两类系统偏差。
     ⚠️ 本机 `load average` 3~7，单臂 3 样本的极差可达 1.8 倍，**样本不足会得出相反结论**。
5. 碰热路径（scheduler）⇒ `npm run bench -- --check`（~5min），确认 frameP95 未回退 >10%

---

## 8. 明确不做

- **⑤ meta 惰性化**（§3.1：收益不存在）
- **水面反射降频**（`water-reflect-config.js` 的 `ReflectScheduler` 负载自适应）：占长帧超出量 10%，要动反射节流语义
- **准心异步回读**：单次 78ms 是 GPU 全流水线同步 stall，要改 `copyTextureToBuffer + mapAsync`，而 three r185.1 的 WebGPU backend 无该公开 API
- **`BatchedMesh` 容量不随视距缩放**（#4 遗留，§2.2）：要动冻结常量，需单独立项

---

## 9. 后续独立项（本轮不动，仅记录）

**GEN 回包接收侧的结构化克隆成本**：`installRpcHandler` 的回包 `self.postMessage({__rpc, id, ok, result})` **无 transfer 参数**，所以 GEN 回包的 `blocks` / `meta` / `light` 三个 buffer（65536 + 32768 + 32768 = **131KB/列**）走结构化克隆而非 transfer。vd=8 的 289 列合计约 **38MB** 主线程接收侧拷贝。

issue 的 trace 提到「GEN 回包成批到达 ⇒ 单帧几十上百个派发」，但没把接收侧克隆作为独立成本项。属共享基础设施（要改 `installRpcHandler` 的回包 transfer），**本 issue 不动**。

---

## 10. 复现命令

```bash
npm run check
node tools/run-unit-node.mjs --only=test-scheduler-dispatch.js,test-budget.js,test-nonempty-sections.js,test-light-writeback.js,test-chunk-column.js
npx playwright test tests/m3-budget.spec.mjs
npm run bench -- --check
```

---

## 11. 附：实测脚本口径（本文件所有「实测」数字的来源）

### 11.1 Node 探针（GEN 数据面）

一次性探针（Node，`tools/three-resolver.mjs` + `tools/unit-node-shim.mjs` 垫片），跑真实 GEN 链
（`fillColumn` → `carveCaves` → `applyStructuresToColumn` → `computeSkylightColumn`）：

| 数字 | 采样 |
|---|---|
| meta 非零 27/169 列、316 格 | seed 12345，169 列（cx,cz ∈ [−6,6]） |
| 空 section 44.3% | 同上，1352 section |
| 空 section 47.1% | seed 12345，vd=8 满盘 289 列，2312 section |
| `getSectionView` 0.0357ms | 同上，20000 次取均值 |
| `scanNonEmptySections` 12.29 → 6.14µs | 同上，20000 次取均值，两实现逐位一致 |

⚠️ **这些是 Node 下的数字，不是浏览器主线程的数字**（不含 `postMessage`）。

### 11.2 浏览器探针（派发单价 + 填充墙钟）

真实游戏页 `?vd=8&seed=12345&stats=0`（M5 Pro / arm64，Playwright `chromium` channel）。

| 数字 | 采样 |
|---|---|
| arm 派发单价 **0.0536 ms/次** | 包住 `scheduler._sendMeshTask` 计时（`getSectionView` + `pool.call` / `postMessage` 全链路），2048 次取均值 |
| 填充墙钟（§3.5 表格） | `g._teleportTo(farX, 80, 0)` 跳到全新未加载区域 → 等 `inflight / meshInflight / uploadQueue / meshQueued` 全归零；**4 档 × 3 轮交替对照** |

⚠️ **「瞬移填新区」这个口径 2026-12-08 已被废除**（见 §11.3）：它每轮要求起点干净，
而重访同一点时区域已加载 ⇒ 两臂跑的不是同一份工作（实测首访 7473ms / 重访 16ms）。
现行口径 = 在已加载点上强制整区重 mesh 的配对 A/B，判据 `T_mesh`（§7 第 4b 条）。

**闸门模拟口径**（代码尚未实施，探针内 patch，**不改仓库代码**）：每帧重置计时；预算耗尽后把
section `unshift` 回 `_meshQueue` 队首并补回 `_meshQueuedSet`（保持 FIFO 序），保证下一帧继续；
第一帧不设门（对应 spec §4.3(a) 的 `do/while` 「至少派发 1 个」）。

⚠️ **它是模拟，不是真实实施后的数字** —— 真实实施后需按 §7 重测（**§11.3 已重测**）。
⚠️ **上面两句 2026-12-08 已被部分推翻**：「测的是真实 `_sendMeshTask` 成本」成立，但
「填充墙钟的可信度较高」**不成立** —— 瞬移填新区的起点干净性无法保证（首访 7473ms / 重访 16ms），
且端到端被上传预算钉成固定节拍。现以 §11.3 的配对 `T_mesh` 为准。

### 11.3 🟡 x86 真机复测（2026-12-08）—— 两轮：首版结论已被同日第二轮推翻

**机器**：Intel i7-9750H（x86 macOS 15.8.3），Chromium `channel:'chromium'` + Metal。

#### 11.3a 第一轮：标定值在 `high` 档下破门（结论正确，但**测错了档位**）

真实游戏页 `?vd=8&seed=12345&budget=high&stats=0`，配对 ABBA × 4 批 = 8 样本/臂。

**派发单价差 4.5 倍**（这个事实两轮都成立）：

| | 派发单价 | `64 × 单价` | vs 3ms 预算 |
|---|---|---|---|
| M5 Pro / arm64（§3.5） | 0.0294~0.0536 ms/次 | 1.88~3.43 ms | **闸门几乎/从不触发** |
| i7-9750H / x86 | **0.1327~0.151 ms/次** | **8.49~9.66 ms** | **降额到 1/2.8** |

**实测（`budget=high`，工作量严格相同：每轮 `dirty = sent = 1285`）**：

| 指标 | 无时间闸门（`1e9`，≡ `aa3e952^`） | 3ms 闸门 | 变化 |
|---|---|---|---|
| **`T_mesh`** | **461.8 ms** | **981.6 ms** | **+112.6%** |
| `T_e2e` | 2699.5 ms | 2699.5 ms | +0.0%（上传预算钉成固定节拍，**无判别力**） |
| 每帧派发数 | 61.2 | 22.2 | −64% |
| 派发段最坏帧 | 14.9 ms | 5.7 ms | **−62%** ✅ |
| 派发段总 CPU | 178.1 ms | 219.0 ms | +23% |

两臂分布零重叠（415~516ms vs 919~1066ms）—— **数据本身是真的**。

#### 11.3b ☠️ 第二轮：首版结论「3/6ms 在 x86 上破门」**不成立**

**根因 = 探针用错了档位**：第一轮全部跑 `?budget=high`（3ms / 64），而本机是 **60Hz**
（实测帧间隔 p50 **16.65 ms**）⇒ `auto` 判档落 **`low`（6ms / 128）**
（探针实测 `budget.snapshot()` = `{profile:'auto', resolved:'low', meshDispatchBudgetMs:6, meshDispatchPerFrame:128}`）。
**`high` 是 120Hz 档位，60Hz 机器默认走不到它** ⇒ 第一轮量的是一个非默认形态。

**默认档位（low 6ms/128）下重测**（配对两轮，工作量同样 `dirty = sent = 1285`）：

| 臂 | `T_mesh` | `T_e2e` | 派发段最坏帧 | 每帧派发上限 | 在途峰值 |
|---|---|---|---|---|---|
| **`low` 6ms/128（真实默认）** | **642 ms** | **2701 ms** | **8.2 ms** | 55 | 203~217 |
| `low` 去掉时间闸门 | 600 ms | 2783 ms | **23.5 ms** | 128 | 722~808 |
| `high` 3ms/64（非默认，仅参照） | 934 ms | 2700 ms | 4.5 ms | 27~30 | 29~30 |

**结论（与第一轮相反）**：
1. **时间闸门在默认档位是无害的**：`T_mesh` +6.6%（642 vs 600），不是 +112.6%。
2. **它做的正是 issue #5 要的事**：派发段最坏帧 **23.5 → 8.2ms（−65%）**。
   而 **23.5ms > 16.7ms 帧预算** ⇒ **去掉时间闸门会打穿 60Hz 帧**。
3. `T_e2e` 闸门侧反而**快 3%**（2701 vs 2783ms）。
4. ⇒ **「上调标定值 / 按机器自适应」这个方向应当放弃** —— 那是拿 6.6% 的 mesh 吞吐
   去换派发段重新打穿帧预算，**净损失**。**3/6ms 一字未改**。

⚠️ **教训（已被实测推翻的写法）**：「在某档位下破门」不能直接归因到默认行为 ——
**必须先打印 `budget.snapshot()` 与实测帧间隔，确认量的是 `auto` 真会走的档位**。
本轮首版结论一度被写进 roadmap / `budget.js` 注释，随后被同日第二轮推翻并订正。

⚠️ **本项未改任何代码/常量**。roadmap v3.81 与 `budget.js` 的注释**已同步订正**。

### 11.4 探针处置

两个探针均跑完即删（未入库，无 `tests/tmp-*` 残留）。
