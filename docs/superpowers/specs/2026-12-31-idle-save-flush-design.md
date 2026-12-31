# 静默存档：把写盘从渲染帧里解耦（短设计）

日期：2026-12-31 ｜ 状态：用户已批准（含参数拍板）

## 意图与为什么

用户实测 trace（`Trace-20261231T205522.json`，21.5s）：非卡顿期 rAF 间隔中位数 16.66ms（满帧 60），
但 `Persistence.flushNow` 每 ~5.9s 在主线程同步卡 870~927ms（3 次，CPU 采样 2123ms 落在
`persistence.js:391` 的 `put` 结构化克隆 + 182ms GC），把 600 帧均值 FPS 拉到 ~50。
根因两条：① `game.js:422` 每帧调 `scheduleFlush`，「5s 防抖」退化成「每 5s 必写」；
② `flushNow` 无脏列过滤，每次全量重写所有含 edits 的列（`col.edits` 只增不减，越玩越大）。

**用户裁定原则**：存档只服务「下次打开能恢复」，不服务「实时镜像内存」。丢最后十几秒操作可接受；
正常游玩的每一帧不得为写盘让路；玩家静默时统一做一轮硬盘刷写即可。

## 目标 / 非目标 / 反目标

- 目标：游玩帧内零写盘；静默 N 秒后分帧写完脏列；退出/导出仍全量落库。
- 非目标：不改存档格式、不 Worker 化序列化、不改读侧（preloadEdits 在加载期，游玩路径无读盘）、
  不动 PerfMonitor / bench 冻结口径。
- 反目标：静默丢档（旁路写入漏标脏）、`flushNow` 返回时未全部落库（导出/hydrate 契约）、
  清档竞态复活（`_discardEdits` 三步顺序）。

## 已拍板的参数（用户 2026-12-31）

- 静默阈值 **N = 3s**（距最后一次编辑 ≥3s 才开始刷写；持续编辑期间一直攒在内存）。
- 分帧预算 **每帧最多 2 列**。
- **不开** 60s 滞留上限（持续施工 + 崩溃丢多少都接受）。

## 方案（选定）与落选

- **选定：静默触发 + 脏列增量 + 每帧 2 列分片**。脏标记与编辑时间戳都记在
  `ChunkColumn` 记账层：`set()` / `setBlockEntity()`（建 entry 分支）置 `saveDirty=true`
  并刷 `lastEditAt = performance.now()`；`WorldData.setBlocks()` 直写 blocks 不经
  `col.set`，在同一循环里补标。覆盖全部旁路写入（含 `nests-turrets.js` 的轨道/引线
  meta 收敛 `column.set()`）。voxel 层零新增 import（`performance.now()` 是全局，
  Worker 同构安全）；`Persistence` 只消费这两个字段。`restoreEdits()` 不标脏
  （重放存档不是新编辑）。刷写期间玩家恢复编辑立即暂停让路，静默后继续。
- 落选 B（只删每帧调度、保留 5s 全量）：大存档仍每 5s 卡 0.9s，治标。
- 落选 C（edits 扁平 typed array + Worker 序列化）：动存档格式全链路，在「丢几秒无所谓」
  原则下过度设计。

## 保持不变的契约

- `flushNow(world)`：同步收集全量 + `Promise.all`，返回时全部已落库（导出进度 /
  turrets.hydrate / 测试 reload 前依赖；`progress.spec` 有负向验证）。退出兜底
  （`visibilitychange`/`beforeunload`，`init-player.js:498/503`）保留原样。
- `_discardEdits` 三步顺序（cancelPendingFlush → 清内存 edits → clearAllEdits）；
  新增的脏列集合 / 在途分片状态必须在同一入口一并作废。
- M7 blockEntity 随 edits 整行覆盖语义；`restoreEdits` 不标脏（重放不是新编辑）。
- 红线 1：脏标记是派生调度标记（同 `dirtySections` 性质），不是第二份体素权威。
- 红线 8/10：voxel 层不新增 import；时间基准 `performance.now()`。

## 验证口径

`npm run check` + Node 单测（chunk-column / world-editor / 新增 save 调度单测）+
消费 spec：`persistence` / `clear-save` / `progress`（core/ui 档）+ 一次性 tmp 探针实测
「编辑后 3s 静默触发、施工期间零写盘、每帧 ≤2 列、退出全量落库」。不跑全套。