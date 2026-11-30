# 被动生物/苦力怕上台阶缓动 + 苦力怕复用丧尸方向判断（设计稿）

日期：2026-11-30　范围：`src/render/passive-renderer.js`、`src/render/creeper-renderer.js`、
`src/player/step-lift.js`（只加一个导出）、`src/entities/creeper/*`、`src/core/game.js`（一行帧序）

## 1. 用户诉求

1. **猪牛羊与苦力怕上台阶是瞬移，下台阶是缓动** ⇒ 改成上台阶也缓动。
2. **苦力怕 AI 太傻（只朝玩家直线走）** ⇒ 方向判断复用丧尸那一套，**行动速度仍与现在的苦力怕一样**。

两项裁定（`ask_user_question`，2026-11-30）：
- 复用范围 = **只搬方向判断三层**（A\* 绕墙 / 8 向贴墙滑行 / 1.2 格局部避让 + 转身限速）。
  **不搬行为层**（犹豫 / 后退 / 重规划 / 徘徊）。
- **不搬实体排斥力**，苦力怕挤在一起保持现状。

## 2. 现状与根因（读代码实测，非推断）

### 2.1 上台阶瞬移

物理层 `physicsStepAabb → tryStepUpAabb`（`entities/zombies/zombie-navigation.js`）把脚底
**一帧**抬到上一格整数面 —— 这是必须的（AABB / 实体射线 / 台阶净空全读 `state.position`）。
下台阶靠重力天然逐帧下落（丧尸侧实测 19 帧 / 283ms），所以观感上「下台阶有动画」。

丧尸（v2.39）/ 士兵（v3.44）/ 焰魔（v2.62）/ 守卫四个渲染器各有一份
`StepLift` + `_advanceLift` 三分支，只把**渲染 y** 滞后 ~190ms 追平：

| 分支 | 条件 | 动作 |
|---|---|---|
| ① | `prevY === null`（首帧 / slot 刚分配） | `offset = 0`（对齐，不触发） |
| ② | `dy > epsilon` | `lift.trigger(dy)` 欠下负偏移 |
| ③ | `dy < 0`（下落） | `offset = 0` 立即清零 |

`render/passive-renderer.js` 与 `render/creeper-renderer.js` **完全没有这一层**，
`_root.position.set(x, state.position[1], z)` 直接发布物理 y ⇒ 上台阶瞬移。
**与丧尸 v2.39 是同一个缺陷，修法也同一份。**

### 2.2 苦力怕 AI

`creeper-agent.js` 的移动段只有 12 行：`dist < aggroDist` ⇒ `yaw` 朝玩家、`speed = 2.4`，
无任何避障 / 寻路 ⇒ 撞墙就贴着不动。

丧尸 AI 五层，其中**三层早已参数化**（`box` + `steering` 可注入），士兵 / 焰魔 / 守卫都在共用：

```
① zombie-pathfinder.js  PathCache + 有界 A*（24 格）      ← 共用，box 可注入
② zombie-navigator.js   decideStep：地标 → 8 向可走一步    ← 共用，box + steering 可注入
③ zombie-behavior.js    犹豫/后退/重规划/徘徊              ← 丧尸专属，本次不搬
④ zombie-navigation.js  steerIntentAabb：最后 1.2 格避让   ← 共用，box + steering 可注入
⑤ zombie-system.js      60Hz 物理                        ← 苦力怕已在用 physicsStepAabb
```

**不搬 ③ 的两条硬理由**（不是省事）：
- 它输出的是**速度倍率**（巡航 0.92~1.0 / 后退 0.55 / 徘徊 0.45），搬过来速度就不再是恒定 2.4，
  直接违背用户「速度还是跟现在一样」；
- 它的卡住判据是「1.5s 窗口净位移 < 0.35 格」，而苦力怕**起引信后必须站定 1.5s**
  （`fuseTriggerDist` 2.6 > `arriveDistance` 1.5，到达门挡不住）⇒ 会被判「卡住」而后退，
  引信随之衰减 ⇒ **自爆机制被破坏**。

### 2.3 体型对照（决定「同方向」是否成立）

| | 半宽 | 高 | maxStep |
|---|---|---|---|
| 丧尸 | 0.3 | 1.8 | 1.0 |
| 苦力怕 | **0.3** | **1.6** | 1.0 |

半宽与台阶能力**逐位相同**，只有高度差 0.2 ⇒ 绝大多数地形上两者方向判断结果一致，
差异只出现在净空 1.6~1.8 的矮洞（苦力怕能过、丧尸不能）。这正是参数化 `box` 该表达的差别。

## 3. 方案

### 3.1 上台阶缓动（两个渲染器，纯视觉层）

- `player/step-lift.js` **新增一个导出 `STEP_LIFT_EPSILON = 1e-4`**（上升判定噪声门）。
  该文件已是 `DECAY_RATE` / `CUTOFF` / `MAX_LAG` 的唯一权威，噪声门属同一件事实。
  ⚠️ **既有四个消费方（zombie/ignis/guardian config 的 `*_STEP_LIFT.epsilon`、soldier 的
  模块级 `LIFT_EPSILON`）本次一字不动** —— 重构它们属 scope 扩张。新代码不再新增第 5、6 份副本。
- 两个渲染器逐 slot 加 `lift: new StepLift(PASSIVE.maxStep / CREEPER.maxStep)` + `prevY: null`，
  `_writeSlot` 里跑三分支，`_root.position.y = 物理 y + lift.offset`（passive 还要叠已有的 `drop`）。
- **slot 复用必须重置** `prevY = null` / `lift.offset = 0`（creeper 的 pose 现在连 `entityId` 都没有，
  要补上）。漏了会继承上一只的缓动。
- 加只读测试钩子 `liftOffsetOf(slot)` / `renderYOf(slot)`（与丧尸/士兵同形）。
- **物理 / 射线 / 存档 / 步态相位一律不动**：步态读 `state.velocity`，不读渲染位置。

### 3.2 苦力怕方向判断（照士兵的 Agent + Service 双层）

| 文件 | 改动 |
|---|---|
| `creeper-config.js` | 新增 `CREEPER_STEERING`（与 `ZOMBIE_STEERING` 同值：1.2 / [22.5,45,67.5,90]）、`CREEPER_AI`（`navPeriod 0.05`、`pathDeviationDeg 5`）；`turnRate: 0.25`（rad/步，**帧率相关**）换成 `turnRateDegPerSec: 540`（与丧尸同值，乘 dt） |
| `creeper-system.js` | `createCreeperState` 加 `navDir` / `navMode` / `needsPath` 三字段（**必须在解构里保留**，否则每次受伤抹掉）；`CreeperService` 加 `PathCache` + `_navMemory` + `stepNavigation()`；`_releaseSlot` 同步清记忆与缓存 |
| `creeper-agent.js` | 移动段：直线意图 → `steerIntentAabb` → 偏差 > 5° 或 blocked ⇒ `needsPath = true` → `needsPath && navDir` 时用 navDir。**引信段与加速度平滑一字不动** |
| `game.js` | 帧循环 `entities.update` **之前**加一行 `creepers.stepNavigation(...)`（与丧尸/士兵/焰魔/守卫同帧序） |

**保持不变**：`speed 2.4` / `aggroDist 16` / `accelGround 8` / `accelAir 2` / 引信 1.5s /
`fuseTriggerDist 2.6` / 衰减倍率 2 / 膨胀 / 闪白 / 自爆走 `computeExplosion` / 击退 0.9 格 / 上限 20。

**`stepNavigation` 与 `update` 分开**（不像士兵那样合成一个 `update`）：
`creepers.update` 消费 `exploded` ⇒ 爆炸 + 回收，它现在在 `entities.update` **之后**，
挪到前面会让自爆晚一帧且用 pre-physics 位置。导航必须在前、爆炸消费必须在后 ⇒ 两个方法。

**yaw 约定保持苦力怕现有的 `atan2(-dx,-dz)`**（前向 = `(-sin yaw, -cos yaw)`），
与丧尸的 `atan2(vx,vz)` 差 π。改约定会把苦力怕贴图朝向整体翻转 —— 只复用 `steerYawLimited`
这个纯函数做限速，不改约定。

**已知取舍（记录，不是缺陷）**：`probeDistance` 与丧尸同为 1.2 格，而苦力怕速度 2.4
⇒ 前瞻时间是 0.5s（丧尸 1s）。几何路径一致、拐点一致，只是反应更早半秒。
用户要的是「方向判断完全按丧尸」，故取同值不缩放。

## 4. 验证（最小充分集）

**Tier 1，TDD（RED → GREEN → 负向验证）**：

- `src/tests/test-passive.js` / `test-creeper.js` 追加渲染缓动用例（走真实
  `service.spawn → entities.update → renderer.sync` 链路，读**实例矩阵**的 y，不只读内部量）：
  抬升帧滞后 / 单调上升 / ~240ms 追平 85% / 下落立即清零 / 首帧不缓动 / 多实例互不干扰 /
  slot 复用不继承。
- `test-creeper.js` 追加 AI 用例：无障碍逐位零回归 / 正前墙被修偏 / `needsPath` 真置位 /
  Service 写出 navDir 且 agent 下一拍消费 / 引信期站定且不进导航 / 速度恒 ≤ 2.4 /
  单帧 yaw ≤ 540°/s×dt / **同夹具下 creeper 与 zombie 的 steer 方向一致**（单变量只差 box）/
  `_releaseSlot` 清记忆。
- `tests/creeper.spec.mjs` 追加两条真游戏页：绕开 3 格高 5 格宽短墙追上玩家（照
  `zombies.spec.mjs:896` 同夹具）、四面围死原地站住。这两条钉的是 **game.js 帧序接线**。
- `tests/passive-mobs.spec.mjs` 追加一条真游戏页上台阶缓动（真实 `editor.setBlock` 造台阶）。

**命令**：`npm run check`；
`node tools/run-unit-node.mjs --only=test-passive.js,test-creeper.js,test-step-lift.js,test-zombies.js`；
`npx playwright test tests/creeper.spec.mjs tests/passive-mobs.spec.mjs tests/enemy-wiring.spec.mjs`。

**不跑全套 / 不跑 bench**：不碰 mesher / materials / render-world / scheduler / physics 热路径；
共用导航层（pathfinder / navigator / navigation）**一行不改**，只新增消费方。

**负向验证**（`edit` 注入 + 读回确认 + `cp` 副本还原，不用 `git checkout`）：
① 去掉 `_root.y` 的 lift 项 ⇒ 缓动用例真红；② 下落不清零 ⇒ 真红；
③ 拆掉 `stepNavigation` 接线 ⇒ 绕墙 E2E 真红；④ agent 不消费 navDir ⇒ 真红。

## 5. 实施结果（2026-11-30）

### 5.1 落地文件

生产 7 个：`player/step-lift.js`（+1 导出）、`render/passive-renderer.js`、`render/creeper-renderer.js`、
`entities/creeper/creeper-config.js`、`creeper-agent.js`、`creeper-system.js`、`core/game.js`（+1 行帧序）。
测试 5 个：`test-step-lift.js`、`test-passive.js`、`test-creeper.js`、`tests/creeper.spec.mjs`、`tests/passive-mobs.spec.mjs`。

**共用导航层（pathfinder / navigator / navigation）一行未改**，只新增消费方 ⇒ 丧尸/士兵/焰魔/守卫零回归。

### 5.2 与设计的两处偏差（都是实施中发现的必要修正）

① **渲染器归还 slot 时补 `sort` 保持低位优先**（原代码只 `push`）。不排序时空闲栈行为与
`Service._releaseSlot` 不一致，「slot 复用不继承缓动」用例的前提不可预测。

② **`creeperSteerIntent` 导出**（设计里没写）：让单测能直接验「与丧尸同方向」这条判据，
而不必经 agent 的加速度平滑与 yaw 弧线（那两层会掩盖探针本身的方向）。

### 5.3 四条夹具坑（全部实测踩到，已写进 pitfalls）

- **只写 `velocity` 不写 `wanderTarget` ⇒ 动物永远走不到台阶**：agent 每帧按 `wanderTarget`
  重算 `moveYaw` 并覆写速度，`null` 时 45% 概率站定。实测 400 帧 x 恒 10.5、速度恒 0。
- **`slotOf(id)` 必须在首次 `sync` 之后取**（差集驱动，spawn 当刻读 −1）。
- **回收必须走 `svc.despawnColumn`**，`entities.despawn` 绕过服务层 ⇒ slot 不归还 ⇒ 复用不发生。
- **转身限速夹具不能把玩家放正后方**：需 180° 时 `atan2(sin π, cos π)` 最短弧恰为 0 ⇒ 不转。

### 5.4 ☠️ 本轮的测量错误（必须记住）

**负向注入与浏览器批次并发**：注入改的是 `src/` 源码，dev server 直接服务它 ⇒ 同时跑的
Playwright 批次会读到被注入的版本。第一批 22 条因此**作废重跑**。
⇒ 注入期间只能跑 Node 单测（独立进程、import 瞬时完成），浏览器批次必须等还原后再起。

### 5.5 「绕墙」E2E 的判据必须事件驱动

首版用固定 8 秒窗口，实测报 `despawned` —— 但同一份读数是 `sawNav=true`、
`maxSpeed=2.3999944`，**证明导航完全正常**：苦力怕 2.4 格/秒 × 8s = 19.2 格行程 > 8 格落点距离
⇒ 它绕完墙继续追到玩家身边、起引信、自爆 despawn，窗口末尾自然读到 null。
⇒ 改成「跨过墙那一刻立即快照并退出」。**不是放宽阈值，是把判据落在它真正要证的事件上。**

### 5.6 验证读数

- `npm run check` **exit 0**（0 error / 239 warnings = 既有基线）。
- Node 最小充分集 **10 文件 / 329 例全绿**（passive / creeper / step-lift / zombies /
  zombie-behavior / zombie-pathfinder / soldier-render / soldier-system / ignis-collision / guardian-render）。
- **负向验证 4/4 真红**（`edit` 注入 + 读回确认 + `cp` 副本还原，不用 `git checkout`）：
  | 注入 | 结果 |
  |---|---|
  | N1 `_root.y` 去掉 lift 项 | 矩阵级判据真红（两侧同为 −21.4375） |
  | N2 下落不清零 | 真红（残差 −0.8187 格） |
  | N3 agent 不消费 navDir | 真红（x 卡在 11.13，绕不过墙） |
  | N4 限速退回 0.25 rad/步 | 真红（单帧 0.25 > 上限 0.0785） |

## 6. 非目标

- 不做猪牛羊的寻路 / 避障（它们仍只有 wander + flee + 悬崖探针）。
- 不做苦力怕的犹豫 / 后退 / 徘徊 / 排斥力（用户明确否决）。
- 不改丧尸 / 士兵 / 焰魔 / 守卫的任何行为。
- 不新增方块 / 贴图 / 音效 / 烘焙产物。