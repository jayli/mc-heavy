# 大竞技场双焰魔 Boss + 同伴避让（2026-12-15）

## 背景与目标

用户需求：「在竞技场增加一个boss，增加一个焰魔的boss，也就是说，在竞技场可以召唤出两个
boss，两个都是焰魔。」

术语约定（用户 2026-11-09 裁定）：**竞技场** = 城东沙漠 `burning_arena`（`BURNING_ARENA`），
**围场** = 城南门外 `arena.js`（`ARENA`）。

现状：`BOSS_ROSTER.BURNING_ARENA` 只有 1 个槽位（slot 0 = 焰魔），按 B 召一次即提示
「Boss 都在了」。目标：该图名册改成两个焰魔槽位（slot 0 / slot 1），按 B 第一次召 Boss1、
第二次召 Boss2、第三次提示「Boss 都在了」；提示条（`BossHintHUD`）与 toast 沿用现有
名册驱动逻辑（`slot + 1`），不改流程。

## 关键约束与发现

- **`IGNIS.maxAlive` 必须 ≥ 3**：高台地带（TARN）名册 1 只焰魔 + 大竞技场 2 只 ⇒ 全球
  同时最多 3 只。若维持 2，玩家先在高台地带召出焰魔、再来竞技场按 B，第二只就会命中
  `limit`（「Boss 数量已达上限」）。与 `GUARDIAN.maxAlive = 2`（废弃堡垒 + 围场各一只）
  同一口径。`IgnisRenderer` / `BladeSweepRenderer` / `FireRing` 池容量均派生自
  `IGNIS.maxAlive`，改常量自动扩容（渲染池 2→3 实例）。
- **同点召唤会完全重叠（实测）**：两只焰魔从同一坐标生成时，AI 走位完全相同（同一
  `_ringIntent` 直线追同一个玩家、同一物理步长），Node 实测 8 秒内水平距恒为 0.000，
  画面里看起来只有一只。旧设计（v2.62 spec §6.4）把「多焰魔分离力」列为非目标，本轮
  用户裁定（`ask_user_question`）：**加同伴避让**，照丧尸 `ZOMBIE_SEPARATION` 的思路
  在 AI 层叠加排斥力，单只在场时行为完全不变。
- 召唤点不变：仍为 `bossMapAt('BURNING_ARENA')` 的 `summonY`（室内顶层中心，用户
  2026-11-09 裁定「房顶下面那一层」）；slot 0 的落点/断言不变。

## 方案选择

**候选 A（采用）：名册加槽位 + `IGNIS.maxAlive` 3 + Agent 层同伴分离力。**
- 分离力走 AI 意图（同丧尸 `separationForce` 口径），经既有物理推进，不新增绕过物理层的
  位置改写路径；纯函数可单测。
- 参数独立成 `IGNIS_SEPARATION`（焰魔体型/追击速度与丧尸不同，不共享丧尸参数）。

**候选 B：只错开第二只的召唤点（不改 AI）。**
只解决召唤瞬间，追击时两只仍沿同一条线收敛到站定环同一点，实测会重合。

**候选 C：完全照现状（不做分离）。**
两只永远重叠，看起来像一只，与「两个 Boss」的意图不符（用户已否决）。

## 设计细节

### 1. 名册（`src/entities/bosses/boss-registry.js`）

`BURNING_ARENA` 增加 slot 1（参数与 slot 0 相同，`entityId: ignisEntityIdFor`，
`maxAlive: IGNIS.maxAlive`）。实体 id 自动派生为
`ignis:burningarena:0:0` 与 `ignis:burningarena:0:1`，互不冲突、与高台地带不互抢。
`BOSS_SLOTS_PER_MAP = 2` 不变。

### 2. 上限（`src/entities/ignis/ignis-config.js`）

`IGNIS.maxAlive: 2 → 3`；注释改「TARN 1 + 大竞技场 2 = 3」。渲染池/刀光/火圈均派生。

### 3. 同伴分离力

- `ignis-config.js` 新增 `IGNIS_SEPARATION = { minDistance: 3.0, repulsionStrength: 5.0 }`
  （格 / 格每秒，单位同 `chaseSpeed`）。`minDistance = 3.0` 大于两只视觉躯干相接距离
  （约 1.66），且小于站定环直径（10）。
- `ignis-boss-agent.js` 新增导出纯函数 `ignisSeparationForce(px, pz, selfId, peers)`：
  - 距离 < `minDistance` 时按 `(minDistance − d) / minDistance × strength` 线性排斥；
  - 距离 ≤ 0.001 时必须用**排序 id 对 + 黄金角**派生确定性 tie-break，且两只反向
    （照丧尸死锁教训：同点同速会永远同步移动）；
  - 跳过自身 id。
- `IgnisBossAgent.update(state, dt, ctx, selfId)` 增加第 4 参 `selfId`（测试直调不传也安全）。
  在寻路方向确定之后、卡住/跳劈触发之前，对 `idle` 与 `chase` 模式叠加分离力：
  - 合计向量钳在 `IGNIS_AI.chaseSpeed`（不加速、不弹飞）；
  - 过一遍 `steerIntentAabb`（贴墙不会顶进方块）；
  - 分离前的朝向意图另存 `faceVx/faceVz`：死区站定被推开时朝向仍对着玩家；
  - `attack` 站定挥砍与 `leap` 抛物线向量不叠加分离。
- `IgnisService.agentContext()`（新增，形状同 `SoldierService.agentContext`）：
  从既有 `_ignisIds` 热路径集合取当前存活焰魔，≥2 只才返回 `ignisPeers` 数组，
  否则 `null`（单只零分配、零行为变化）。`game.js` 的 `entities.update` ctx 通过
  spread `...this.ignises.agentContext()` 注入。

### 4. 测试与验证（最小充分集）

- `src/tests/test-boss-map.js`：大竞技场名册断言改为 2 个槽位（slot 0/1 均 ignis）。
- `src/tests/test-ignis-boss-agent.js`：分离力纯函数（距离门、排斥方向、同点 tie-break
  反向、跳过自身）+ Agent 同点两只在 idle/chase 下真的分开。
- `src/tests/test-ignis-system.js`：同图两槽召唤成功且 id 不同；`agentContext` 单只 null /
  两只返回 2 条 peers。
- `tests/ignis.spec.mjs`：大竞技场 E2E 扩展为按 B 两次召出两只焰魔（id 分别带 slot 0/1），
  并在若干秒后断言两者水平距 > 0（真的错开）。
- 验证：`npm run check`；`node tools/run-unit-node.mjs --only=test-boss-map.js,test-ignis-boss-agent.js,test-ignis-system.js`；
  浏览器单测 `test-boss-hint.js`；`npx playwright test tests/ignis.spec.mjs -g "大竞技场"`。
