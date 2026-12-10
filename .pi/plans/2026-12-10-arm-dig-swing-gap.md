# 手臂挥动节奏：单击只挥一次 + 挥动之间加停顿

- 日期：2026-12-10
- 状态：方案已定（用户 2026-12-10 拍板），待实施
- 关联：`docs/superpowers/specs/2026-12-09-pickaxe-and-arm-dig-design.md`（v3.86 手臂三连挥）

---

## 1. 问题与根因（已用真实 `arm-dig.js` 复现，非推测）

现状 `src/player/weapons/arm-dig.js` 的 `armDigAdvance` **没有任何「停顿」概念**：
`ARM_DIG_SWING_SECONDS = ARM_SWING_DURATION = 0.1s`，每跨过一个 0.1s 边界就立刻起下一挥
（`if (after <= before) return …; s.swingsDone = after; return { swingStarted: true }`）。

用当前代码跑「按住 N 毫秒后松开」的完整玩家路径（`primaryDown → _armDigBegin → 每帧 _armDigUpdate`），实测：

| 按住时长 | `swing()` 实际调用次数 | 删除 |
|---|---|---|
| 40ms（单击） | **2 次** | 无 |
| 80ms（单击） | **2 次** | 无 |
| 120ms | **3 次** | 无 |
| 200ms | **4 次** | 无 |
| 300ms | **5 次** | 283ms |

**单击挥多次的根因有两条，叠加起来**：

1. `_armDigBegin()`（`player.js:1211`）**同步调一次** `viewArm.swing()`，紧接着 `armDigStart()`；
   而 `armDigAdvance` 的 `first` 分支（`s.elapsed === 0 && s.swingsDone === 0`）**在下一帧又返回一次
   `swingStarted: true`** ⇒ 按下后的第一帧就挥了第 2 次。**一次点击 = 至少 2 次挥动**，与按多久无关。
2. `completed` 那一帧调 `digBlock()`，而 `digBlock()` 开头**无条件** `viewArm.swing()`（v1.49 教训注释要求它在所有早退之前）
   ⇒ **第 3 挥被触发了两次**（状态机 183ms 起一次、283ms 完成时 `digBlock` 再起一次），
   所以一整轮实测是 **5 次** `swing()`，不是设计稿写的 3 次。

设计稿 `docs/superpowers/specs/2026-12-09-pickaxe-and-arm-dig-design.md` §1.4 写的是「连挥三次 0.3s」，
**从未定义「挥动之间要有停顿」** —— 这就是「间隔太短、容易误触」的来源。

## 2. 用户已拍板的口径（2026-12-10）

| 议题 | 裁定 |
|---|---|
| 两次挥动之间的停顿 | **0.15s**（单次挥动动画仍 0.1s ⇒ 周期 0.25s） |
| 删方块所需次数 | **保持三次**（沿用 2026-12-09 裁定） |

**新时序**（已用提案状态机实跑验证）：挥动起点 `0 / 250 / 500 ms`，相邻间隔恒 **250ms**，
第 3 挥挥完的瞬间（≈600ms）删一格；按住 < 250ms 一律只挥 **1** 次。

| 按住时长 | 挥动次数 | 删除 |
|---|---|---|
| 30 / 60 / 100 / 150 / 200ms（单击） | **1** | 无 |
| 240 / 300 / 400ms | 2 | 无 |
| 500ms | 3 | 无 |
| ≥ 590ms | 3 | **583ms（帧量化后的 0.6s）** |

一整轮 `swing()` 调用从 **5 次降到 3 次**，`completed` 帧不再多挥第 4 次。

## 3. 改动清单

### 3.1 `src/player/weapons/arm-dig.js`（状态机，three-free 纯函数）

- 新增常量 `ARM_DIG_GAP_SECONDS = 0.15`（用户裁定值，唯一权威写在这里）；
  `ARM_DIG_CYCLE_SECONDS = ARM_DIG_SWING_SECONDS + ARM_DIG_GAP_SECONDS`（**派生**，不写第二份 0.25）；
  `ARM_DIG_SWING_SECONDS` 保持派生自 `ARM_SWING_DURATION`（红线 1 不动）。
- 状态从 `{holding, swingsDone, elapsed}` 扩成 `{holding, swingsStarted, swingsDone, elapsed}`：
  `swingsStarted` = 已起挥数（驱动动画），`swingsDone` = 已挥完数（驱动删除）。
- `armDigAdvance(s, dt)` 改为周期模型（保留 `EPS = 1e-9` 帧率无关修正）：
  ```
  elapsed += dt; e = elapsed + EPS
  started = min(N, floor(e / CYCLE) + 1)          // 第 k 挥在 (k-1)·CYCLE 起
  done    = min(N, floor((e - SWING) / CYCLE) + 1) // 第 k 挥在 (k-1)·CYCLE + SWING 挥完
  done >= N            → holding=false, completed=true, **swingStarted=false**
  started > swingsStarted → swingsStarted=started, swingStarted=true
  ```
  `armDigAdvance(s, 0)` 在 start 后**立刻**返回 `swingStarted: true`（零步长也起第 1 挥，不白等一帧）。
- `armDigStart` / `armDigReset` 同步清 `swingsStarted`。
- `completed` 帧语义不变：仍置 `holding = false`（按住不放不开第二轮、不连删、不连挥）。

### 3.2 `src/player/player.js`（接线，只改手臂路径）

- `digBlock(mods = {}, opts = {})`：新增**可选**第二参，`opts.swing === false` 时跳过开头那两次
  `viewArm.swing()` / `pickaxeView.swing()`。**缺省行为逐字不变** ⇒ 19 处直调 `digBlock()` 的
  spec / 单测零回归（设计稿 §2.4 的「门控放入口、API 路径不动」决策保持）。
- `_armDigBegin(mods)`：改成「**先判交互，命中才挥一次**；未命中才 `armDigStart` + `_armDigUpdate(0)`」：
  ```
  if (this._digInteract(mods)) { if (this.viewArm) this.viewArm.swing(); return; }  // 打/摸/矿车/TNT/烟花：单击立即生效 + 挥一次
  this._armDigMods = mods;
  armDigStart(this._armDig);
  this._armDigUpdate(0);      // 零步长推进 ⇒ 同步起第 1 挥（消除「按下就挥两次」）
  ```
  ☠️ 保留 `_digInteract` 在 `armDigStart` **之前**（否则打丧尸也要按住三下 —— 用户 2026-12-09 裁定 R4）。
- `_armDigUpdate(dt)`：`completed` 那一帧改调 `this.digBlock(this._armDigMods, { swing: false })`
  —— 第 3 挥的动画已在 500ms 由状态机起过，完成帧**不得**再挥第 4 次。
- 其余接线（`primaryUp` / 模态 / 切武器 / `dispose` 的 `armDigReset`、`pushModal`/`popModal`）**一字不动**。

### 3.3 判据按新事实更新（是更新，不是放宽）

| 文件 | 改什么 |
|---|---|
| `src/tests/test-arm-dig.js` | 常量用例加 `ARM_DIG_GAP_SECONDS === 0.15` 与 `CYCLE === SWING + GAP`（派生）；「0.1/0.2/0.3s」时序用例改为 **0.25/0.5/0.6s**；帧率无关用例改为「粗步长 `dt=0.6` 一步 vs 36 步细推进」双侧 `completed`（原 `dt=0.3` 在新时序下两侧必然不一致）；新增 **「单击（按住 30~240ms）恰好起 1 次挥动」**、**「相邻挥动起点间隔恒 = CYCLE」**、**「completed 帧 `swingStarted === false`（整轮恰好 3 次）」** 三条 |
| `src/tests/test-pad-controls.js` | 「按住三连挥 ⇒ 真的挖掉」推进帧数 `30 → 42`（0.7s > 0.6s）；「按住不连删」第一轮 `30 → 42`；新增「单击 100ms ⇒ 恰好挥 1 次且零删除」（用 `viewArm.swingElapsed` 被打回的次数计数，不用 `swingProgress === 0` —— 该采样点实测恒不可见） |
| `tests/pickaxe.spec.mjs` | 判据 12 扩成「单击 ⇒ 挥动次数 **恰好 1**」；判据 13 改 `0.3s → 0.6s`、循环 40→48 帧、`starts === 3`；判据 14 第一轮 30→42 帧；判据 16/17 的「挥 2 次」前提改为「挥 1 次（推进 0.2s）」并同步 `swingsDone` 期望值 |
| `tests/pad-controls.spec.mjs` | `holdTouch('mc-pad-dig', 400)` → **700ms**（> 0.6s）；「单击不删」那条保留并加「只挥一次」 |

### 3.4 文档

- `docs/superpowers/specs/2026-12-09-pickaxe-and-arm-dig-design.md` 追加「## 8. 修订（2026-12-10 用户实玩）」：
  记三条根因（`first` 分支双挥 / `digBlock` 开头再挥 / 无停顿概念）+ 新时序表 + 「为什么停顿取 0.15s」。
- `docs/roadmap.md` 加一行 v3.87（手臂挥动节奏：单击只挥一次 + 挥间停顿 0.15s）。
- `src/ui/settings-panel.js` 的「左键：徒手按住三下挖方块」**文案仍准确，不改**。

## 4. 验证（AGENTS.md 最小充分集，不跑全套）

1. `npm run check`（arch + data + lint，~6s）。
2. `node tools/run-unit-node.mjs --only=test-arm-dig.js`（Node 白名单，秒级）。
3. 浏览器侧：`npx playwright test tests/pickaxe.spec.mjs tests/pad-controls.spec.mjs`
   + 一个 `tests/tmp-*.spec.mjs` 探针跑 `/src/tests/index.html?only=test-pad-controls.js`
   （该文件需 DOM，不在 Node 白名单；`unit-fast` 整档在 BASE 上就超时，不拿它当门）。
4. **负向验证**（`edit` 注入 + 读回确认落地，`cp` 副本还原，不用 `git checkout`）：
   - 把 `ARM_DIG_GAP_SECONDS` 改 0 ⇒ 「单击只挥一次」「间隔 = 0.25s」必须真红；
   - 摘掉 `completed` 帧的 `{ swing: false }` ⇒ 「整轮恰好 3 次」必须真红；
   - 摘掉 `_armDigBegin` 的 `_armDigUpdate(0)` 且保留同步 `swing()` ⇒ 「单击恰好 1 次」必须真红。
5. 关键实测值写进报告：单击 100ms ⇒ 挥 1 次；按住 700ms ⇒ 挥 3 次、583ms 删一格；
   相邻挥动起点间隔 250ms；按住不放不连删不连挥。

## 5. 风险与不做

- **不做**：不改 `ARM_SWING_DURATION`（用户：挥动速度没问题）；不改镐子（点一下删一下）；不改 ctrl 类与打/摸/矿车/TNT 的单击立即生效；不动任何 `pointerLockElement` 守卫；不加新文件（故 `tools/test-tiers.mjs` 零改动，不触发全套）。
- **已知代价**：按住删一格从 0.3s 变 0.6s（用户已接受「保持三次 + 停 0.15s」）。
- **风险点**：`digBlock` 加可选第二参是唯一的公共签名变化 —— 缺省 `{}` 保证 19 处直调零回归，负向验证第 2 条专门钉它。
