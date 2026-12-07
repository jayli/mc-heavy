# 用手摸小动物（touch passive mobs）设计稿

日期：2026-12-03 · 状态：**用户已批准**（射程取 10 格）

## 1. 意图与由来

用户 2026-12-03 原话：「玩家可以用手 touch 小动物（猪、羊之类的），当十字准心对准小动物、
且小动物距离玩家 10 个方格以内时，玩家就可以 touch 到它。效果是小动物身体变红，然后朝向
十字准心的方向移动 1 个格的位置 —— 和丧尸被击中（没有死亡）时身体变红 + 退避动作一样。」

目的是**给玩家与小动物的互动加趣味性**：现在徒手对着猪点左键只会挖掉它身后的方块，
动物毫无反应。摸一下要有明确的、看得见的回应，但不伤害它。

## 2. 目标 / 非目标 / 反目标

**目标**
- 徒手（`WEAPON_IDS.ARM`）左键，准心对准 passive（猪/牛/羊）且距离 ≤ **10 格** ⇒ 摸到。
- 摸到 = 整只动物变红 **200ms**（复用 `PASSIVE.flashMs` 与既有红闪渲染路径）
  + 沿视线前向的**水平分量**被推开 **1.0 格**。
- 推开动作与丧尸受击退避**同一套观感**：权威位置瞬时、渲染位置 ~0.2s ease-out 追平。

**非目标（本轮刻意不做）**
- 不扣血、不致死、不弹伤害数字、**v3.79 起改播 `touch.mp3`**（原 v3.63 口径为「不播音效」——
  理由是当时「猪牛羊无音效素材，延续音效不烘焙裁定」；2026-12-07 用户提供了 `touch.mp3` 素材
  并明确要求「玩家徒手推动物的时候，增加一个音效」，该限制已解除。
  口径为**摸到就响**（含贴墙推不动那一次），实现与判据见 roadmap v3.79）。
- 不做抚摸计数 / 好感度 / 掉落物 / 爱心粒子 / 新贴图 / 新方块 / 任何烘焙。
- 持枪与持剑时左键语义一字不变（仍是开火 / 挥砍）。
- 不给苦力怕、丧尸、士兵、Boss 加 touch（用户只说小动物）。
- 不改 `PASSIVE` 既有玩法数值（`fleeSeconds` / `maxAlive` / `flashMs` / 速度等）。

**反目标（做成了也算失败）**
- 摸一下把动物推进方块里、或让它在画面上瞬移 1 格。
- 摸一下让动物逃跑 4.5 秒（用户明确选「只推一下，不逃跑」）。
- 为了加这个功能把矿车拾取 / TNT 引爆 / 挖块的既有优先级改坏。

## 3. 现状（读码实测，不是推测）

| 事实 | 位置 |
|---|---|
| 红闪已具备：`PASSIVE.flashMs = 200`、`PASSIVE_FLASH_COLOR = 0xff0000`，渲染器逐实例 `setColorAt` 乘红 | `passive-config.js` / `passive-renderer.js:197,221` |
| `PassiveService.knockback(id,dx,dz)` 存在，但**只加位移**：无碰撞检查、无 `reindexColumn`、`onKnockback` 钩子在装配层**没接** | `passive-system.js` / `game.js:925` |
| `PassiveRenderer` **没有 `KnockbackEase`**（丧尸/士兵/龙/焰魔/守卫都有）⇒ 现状接上去就是瞬移 | `passive-renderer.js` |
| 丧尸的正确形状：`displaceGroundEntity()`（与物理共用 `aabbCollidesAt`，撞墙 8 次二分回退）+ `reindexColumn` + `onKnockback` 上报**实际**位移 | `zombie-system.js:452-467` |
| 徒手左键唯一入口 `Player.digBlock(mods)`；矿车分流在最前，命中即 `return`；`viewArm.swing()` 在所有早退之前 | `player.js:1103-1131` |
| 矿车交互射线是现成先例：`EntityManager.raycast` + 与 `this.target` 比最近距离（隔墙点不到） | `player.js:1083-1096` |
| 击退方向的既有口径：装配层用 `normalize(entity.pos − player.pos)` 的水平分量，退化（水平重合）时**不猜方向**直接 false | `game.js:3887-3924` |
| `damage()` 有 200ms 无敌帧，判据是 `now < state.flashedUntil` | `passive-system.js` |

⇒ 三处补齐（碰撞 / 索引 / 渲染缓动）是本功能的**前置**，不是可选装饰。
顺带修好动物被剑砍时的同类缺陷（它今天同样会瞬移、可能进墙）。

## 4. 方案取舍（Approaches）

**A（采纳）：`digBlock` 里加一段 passive 分流 + `PassiveService.touch()` + 渲染补间**
与矿车拾取完全同一手法（注入服务、实体射线唯一入口、命中即早退）。红闪与位移复用既有权威。
代价：徒手想挖动物身后 10 格内的方块会被吞掉一次点击 —— 用户已知并选定。

**B（否决）：把 touch 做成第七把「武器」进 catalog**
要改 `WEAPON_HITTABLE_TYPES`、`CYCLE_ORDER`、视图模型与音频链，且 touch 不是武器
（无伤害无冷却无曳光），会把「可击中集合」这条被三份清单钉住的语义搅浑。

**C（否决）：复用 `damage(id, 0, now)` + `knockback()`**
`damage` 会进 flee 态（违反裁定）、会弹伤害数字（`_emitDamageNumber` 在 `result` 非空时无条件调），
且 `knockback` 自己又写一次 flee ⇒ 要加两处「如果是 touch 就跳过」的分支，等于在既有玩法路径上
开第二条语义。新方法只读同一份常量、不碰 `damage`，反而更小。

## 5. 定稿行为

**触发链**：徒手左键 → `Player.digBlock()` → `_raycastPassive()` → `Game.touchPassive(id)`
→ `PassiveService.touch(id, dx, dz, nowMs)` → `onKnockback` → `PassiveRenderer.noteKnockback()`。

- **射程 10 格**（用户裁定）：`PASSIVE.touchRange = 10`，唯一权威在 `passive-config.js`。
  由 `EntityManager.raycast(..., touchRange, e => e.type === PASSIVE_TYPE)` 裁剪 ——
  超距实体根本不返回，不是「返回了再判距离」。
- **遮挡**：仅当 `hit.dist < this.target.dist` 才算命中（与矿车/武器同口径，相等按方块优先）
  ⇒ 动物在墙后摸不到。留尸期 `raycastAabb` 已返回 null ⇒ 尸体摸不到。
- **优先级**：矿车分支之后、`if (!this.target) return` 之前，且门控 `!mods.ctrl`（ctrl+左键是引爆/激活意图，不得被摸吞掉）。矿车命中仍先走矿车；
  未命中动物时**继续**走既有挖块 / TNT 逻辑（不得 `return`）。
- **方向**：装配层算 `normalize(entity.pos − player.pos)` 的水平分量 × `touchDistance`
  —— 与 `knockbackEntity` 同一口径（准心对着它时两者同向）。水平重合（d ≤ 1e-6）⇒ 不推，返回 false。
- **位移**：`PASSIVE.touchDistance = 1.0` 格，走 `displaceGroundEntity`（撞墙二分回退，**不做 step-up**）。
  完全走不动 ⇒ 返回 false，但**红闪仍已置上**（玩家看到了回应）。
- **状态**：只写 `position` + `flashedUntil = now + PASSIVE.flashMs`；
  **不写** `mode` / `fleeUntil` / `fleeDir` / `health`。位移后 `entities.reindexColumn(id)`。
- **时间基准** `performance.now()`（禁 `Date.now()` —— 会让红闪恒真永不消退）。

**已知副作用（复用红闪的必然结果，判定为可接受）**
1. 摸完 200ms 内动物处于既有无敌帧，这期间挨枪不掉血。
2. 同一只动物 200ms 内连摸两次不会重新闪（第一次的红还没退）。位移仍每次都发生。

## 6. 文件与接口

| 文件 | 改动 |
|---|---|
| `src/entities/passive/passive-config.js` | 新增 `touchRange: 10` / `touchDistance: 1.0` |
| `src/entities/passive/passive-system.js` | 新增 `touch(id,dx,dz,nowMs)`；`knockback()` 改走共用位移助手（碰撞 + reindex + 实际位移上报），flee 语义不变 |
| `src/render/passive-renderer.js` | 逐 slot `knock: new KnockbackEase()`、`noteKnockback()`、`_writeSlot` 水平减 offset、slot 复用重置、只读 `knockOffsetXOf/ZOf` |
| `src/player/player.js` | 注入 `passives`；新增 `_raycastPassive()`；`digBlock` 加分流 |
| `src/core/game.js` | 装配 `passives` 到 Player、`onKnockback` 钩子到 renderer；新增 `touchPassive(id)` |
| `src/core/perf-hud.js` | 操作说明加一行 `徒手左键对准猪牛羊：摸一下` |
| `src/tests/test-passive.js` | 新增 touch / 碰撞 / 索引 / 渲染补间用例（Node 可跑） |
| `src/tests/test-passive-touch.js`（新） | Player + Game 接线用例（需 DOM ⇒ 留浏览器档，注册进 `index.html`，**不进** `UNIT_NODE_SAFE`） |
| `src/tests/test-perf.js` | 操作说明新行的文案断言 |
| `tests/passive-mobs.spec.mjs` | 真游戏页：走 `digBlock` 主路径的红闪 / 位移 / 渲染滞后 / 超距 / 遮挡 / 不逃跑 |

依赖方向不变：`player/` 与 `entities/` 不 import `render/`、不反向依赖 `core/`（全部注入）。

## 7. 验证口径

- `npm run check`（arch + data + lint，含新测试文件注册与分档双向门）。
- Node 最小集：`node tools/run-unit-node.mjs --only=test-passive.js`。
- 浏览器单测：`/src/tests/index.html?only=test-passive-touch.js,test-perf.js`。
- 真游戏页：`npx playwright test tests/passive-mobs.spec.mjs tests/enemy-wiring.spec.mjs`
  （后者是动物被剑砍那条路径的回归门）。
- **判据选型**：红闪只有 200ms ⇒ 摸完**同步立刻**取 `instanceColor`（任何 `await` 都会让它过期）；
  「退避是缓动不是瞬移」必须读**真实实例矩阵**的平移分量，只断言内部 offset 会漏掉「算对了但没写进矩阵」。
- 负向验证（注入后必须真 FAIL，`edit` 注入 + 读回确认 + `cp` 副本还原）：
  ① 去掉渲染层 offset ⇒ 矩阵级判据红；② 去掉碰撞检查 ⇒ 撞墙用例红；
  ③ touch 里写 flee ⇒「不逃跑」用例红；④ 摘掉 `digBlock` 的分流 ⇒ 接线用例红。
- **不跑全套**（本改动不是全局基础设施），**不跑 bench**（不碰 mesher/materials/render-world/scheduler/physics）。

## 8. 留给实施者的决定

- 共用位移助手的具体形状（私有方法或模块内函数），只要 touch 与 knockback 共用一份碰撞 + 索引 + 上报逻辑。
- 新测试文件的用例切分与命名。
- HUD 那一行的措辞微调（须实测行宽 < 310px 内容区，见 `perf-hud.js` 的 `PANEL_WIDTH_PX` 注释）。