# 阴影破碎修复：几何流式加载后阴影贴图陈旧（设计）

日期：2026-12-11 ｜ 状态：✅ **已批准并实施**（用户 2026-12-11 批准「只修陈旧」）｜ 规模：小改动（2 个生产文件）

## 意图

用户 2026-12-11 报障：在空中俯瞰沙漠恶地高台时，影子残破成碎片（seed 6409090，
`251.9 / 43.9 / -558.9`，面朝西俯视）。用户自诊断为「阴影作用范围有限」，并给了两条原则：
① 性能可控，不要过度增加阴影范围；② 巨物的投影要尽可能完整。

实测证明**主因不是范围，是阴影贴图陈旧**。本设计只修陈旧，覆盖范围一个字不动。

## 根因（实测）

`ShadowScheduler` 只有三个刷新请求源：玩家编辑 / 玩家移动超 5 格 / 太阳方向过 0.5° 门控。
**没有「新几何加载完成」这一源**。玩家飞过去时第一帧触发一次重定位 + 刷新，那一刻世界还是
空的；之后地形流式长出来，贴图永久停在那个半空状态 ⇒ 透射出来的只有「刷新那一刻已存在的
方块」的影子。

| 臂 | 做法 | recall | precision |
|---|---|---|---|
| stale | 世界稳定后不碰（用户看到的现状） | **0.233** | 0.981 |
| fresh | 世界稳定后强制重渲一次 | **0.918** | ~0.95 |
| fresh192 | 覆盖 ±96→±192 再强制重渲 | 0.842 | 0.933 |

判据 = CPU 真值（体素 DDA：屏幕像素 → 命中面 → 朝太阳再走一条 DDA 判「本该在影里」）
对照 GPU 实测（`uShadowStrength` 1↔0 同帧 A/B 的亮度差）。

**范围不是主因的三条反证**：
- 该机位下应有阴影的取样点只有 **0.1%** 落在阴影相机 ±96 方盒外（`RANGE U: out96.either=0.001`）；
- 覆盖翻倍到 ±192 后 recall **反而降**（0.879 → 0.842）—— 纹素从 0.188 糊到 0.375 格，VSM 半影吃掉细影；
- stale 臂的 `sections` 读数：加载中途 1050 → 稳定 1371，**新长出的 321 个 section 全程无人触发刷新**。

**剩余缺口不是缺陷**：强制重渲后仍缺的 ~8% 按投影体分类 —— 实心投影体 recall **0.953**，
镂空投影体（树叶族）recall **0.889**（CPU 真值按整格判、GPU 按 alphaTest 逐片元镂空，是口径差）。
投影体被近 / 远平面裁掉的：**0 个**。故 0.918 就是这条判据的上限。

## 目标 / 反目标

- **目标**：世界加载收敛后，阴影贴图补渲一次，巨物投影完整。
- **反目标 ①**：不扩大阴影相机覆盖（用户原则 ①）。
- **反目标 ②**：不把 streaming 变成每帧刷新请求（v3.40 已实测回退，见下）。

## 约束：为什么不能「每次 section 发布就 request」

`docs/pitfalls.md` v3.40 已记：「streaming 是高频持续事件，不能直接挂按需刷新的 request」。
当时给 `Scheduler` 加「新 section 发布 → 通知」并挂 `shadowScheduler.request()`，实测同一
200 帧冲刺的 request 次数 **18 → 134（7.4×）**，节流器满频放行。结论是「要覆盖新几何发布，
得先把它降频（如只在玩家静止且队列收敛时补一次），而不是逐帧通知」—— **那一步当时没实现**。

本设计实现的就是那句「只在队列收敛时补一次」。

## 方案（唯一）

### 改动 1：`src/core/scheduler.js` —— 暴露「队列从忙到闲」的边沿

- 新增 `_wasBusy = false` 与 `_settledListeners = []`。
- 新增 `onSettled(cb)`（与既有 `onColumnReady` / `onColumnWillRemove` 同一订阅手法）。
- 在 `update()` 末尾判边沿：全部队列（`_inflightGen` / `_inflightMesh` / `_meshQueue` /
  `_pendingMesh` / `_uploadQueue` / `_lightQueue` / `_inflightLight`）的 `size`/`length`
  从「有任一非空」变为「全空」的那一帧，同步调一次回调。

**零分配**：只读 `Map.size` / `Array.length`，**不调 `stats()`**（它每帧返回新对象）。
边沿而非电平 ⇒ 持续 streaming 期间恒 busy、不触发；真正收敛时只触发一次。

### 改动 2：`src/core/game.js` —— 挂接

`new Scheduler(...)` 之后：

```js
this.scheduler.onSettled(() => { if (this.sunLight.castShadow) this.shadowScheduler.request(); });
```

与既有三个请求源同一 `castShadow` 门控（关阴影时零请求）。

### 明确不动的东西

阴影相机 ±96、`SHADOW_MAP_SIZE` 1024、`radius` 2.6、`near` 0.1 / `far` 300、
`ShadowScheduler` 的 200ms 最小间隔、`SUN_DIR_GATE_DEG` 0.5°、`autoUpdate=false`、
`SHADOW_NORMAL_OFFSET` 0.45 —— 全部一字不动。

## 验证判据

1. **复现用例**（新增 Tier 4 到 `tests/sun-shadow.spec.mjs`）：用户机位
   （seed 6409090 / `251.9,43.9,-558.9` / 面朝西俯视 / `style=normal`）下，
   世界稳定后**不碰**阴影，量 recall。判据 `recall ≥ 0.85`
   （stale 实测 0.233、fresh 上限 0.918 ⇒ 两侧余量都 >3×）。
2. **负向验证**：注掉 `onSettled` 接线（用 `edit` 注入 + 读回确认落地）⇒ recall 掉回 ~0.23；
   用 `cp` 副本还原（不用 `git checkout`）。
3. **成本对照**（v3.40 口径）：200 帧冲刺的 `shadowScheduler.request()` 次数与 HEAD 对照，
   确认没有退化成满频（HEAD 18）。
4. **既有回归**：`sun-shadow` + `puddle-reflect` + `water-reflect` 三个 spec
   （v3.41 阴影刷新权隔离的回归门就在这几个里）+ `npm run check`。

## 已知残余（不在本次范围）

玩家**持续飞行不停**时阴影仍会残破 —— 边沿只在队列收敛时触发，而持续移动时目标集合每帧
都在变、队列恒 busy。这符合 v3.40 的降频要求，且用户的 case 是「停下来俯瞰」。若实玩觉得
飞行中也需要完整阴影，处置是加一条「连续 busy 超过 N 秒补一次」的兜底，届时单独评估成本。

## 实施记录（2026-12-11）

| 文件 | 改动 |
|---|---|
| `src/core/scheduler.js` | `_wasBusy` / `_settledListeners` 字段 + `onSettled(cb)`（含退订）+ `update()` 末尾的边沿判定（+54 行） |
| `src/core/game.js` | `scheduler.onSettled(() => { if (castShadow) shadowScheduler.request(); })` + 根因注释（+15 行） |
| `src/tests/test-scheduler-dispatch.js` | +5 例（空闲不触发 / 忙→闲恰好一次 / 持续忙恒不触发 / 七队列逐一 / 退订） |
| `tests/sun-shadow.spec.mjs` | +1 个 Tier 4 回归门用例（用户机位，全程不碰 `needsUpdate`，判据 `recall ≥ 0.85`） |
| `docs/pitfalls.md` | +3 节（范围 vs 陈旧 / CPU 真值探针的命中点符号 / 单测夹具里会被 `update()` 自己消费的队列） |
| `docs/roadmap.md` | v3.89 行 |

### 验证结果

- 新增 Tier 4 用例：**recall 0.918**（stale 态 0.233 / 阈值 0.85）。
- `test-scheduler-dispatch.js`：**11/11** 全绿。
- `sun-shadow` + `puddle-reflect` + `water-reflect`：**21 passed**（2.7m）。
- Node 侧 5 文件（`test-shadow-manager` / `test-light-writeback` / `test-puddle-reflect` /
  `test-scheduler-dispatch` / `test-light-tuning`）：**89 例**全绿。
- `npm run check`：exit 0（arch ✓ / data ✓ / lint 0 error / 334 warnings = 既有基线）。

### 负向验证（两条真红）

① 注掉 `game.js` 的 `onSettled` 接线（`edit` 注入 + 读回确认）⇒ recall **0.000**
   （GPU 影内 0 个），主判据 FAIL；`cp` 副本还原后逐字节一致。
② 把 `scheduler.js` 的边沿改成电平（v3.40 回退的那个形态）⇒ 「空闲态启动不触发」与
   「持续空闲不得重复触发」两例红；`cp` 副本还原后逐字节一致。

### 成本实测（v3.40 口径的对照）

| 场景 | 无接线 | 有 `onSettled` |
|---|---|---|
| 每次流式加载周期（传送 → 收敛） | 1 / 1 / 1 次 | **2 / 3 / 2** 次 |
| 持续飞行 300 帧（每帧往未加载区推 1 格） | 1 / 0 次 | **1 / 0** 次（同档） |

对照 v3.40 回退的「每次 section 发布就 request」：200 帧冲刺 **134** 次。
⇒ 没有退化成满频：边沿在持续 busy 期间恒不触发。

### 实测成本（覆盖 / mapSize 各组合，供对照，本次不改）

各（覆盖, mapSize）组合的阴影刷新帧 `renderer.render` 提交耗时：中位 0.4~0.6ms、max 1.7ms，
全在噪声内 —— 与既有结论「扩范围几乎不花性能」一致。
