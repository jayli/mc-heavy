# 苦力怕生成入口 + 巢穴 5:1 产出 + UI 名单（设计稿）

日期：2026-11-30 · 分支 `feat/native-biome-and-mobs` · 基线 commit **`c65ea93`**
上游：`~/ttt/mc/Minecraft-by-fable-5`（MineJS，MIT）
关联调研：[`docs/minejs-migration-survey.md`](../../minejs-migration-survey.md) §2.1（本 Epic 闭合那条缺口）

> **执行时机（用户 2026-11-30）**：本文档先出，**等用户那边「梯子放置 bug 修复」任务结束后再开工**。
> 开工信号由**用户明确告知**，不由我观察工作树未提交文件消失来推断（避免误判中间状态）。

---

## 1. 意图与理由

苦力怕的玩法层（索敌 / 引信 1.5s / 膨胀 / 自爆走 TNT 同口径爆炸）、渲染器、皮肤、
五条伤害接线**全部齐备且测试通过**，但 `creepers.spawn` 在 `src/` **生产路径零调用**
（只有 `tests/creeper.spec.mjs` 三处）⇒ **玩家在游戏里永远遇不到它**。

用户裁定（2026-11-30，两条入口都要）：

> 「按 V 生成苦力怕，同时丧尸巢穴里，平均每生成五个丧尸，就生成一个苦力怕。
> UI 名单（计数行 + 屏外箭头）这轮一起加，箭头用深绿色。」

追加裁定（同日）：

> 「增加一个苦力怕的数量上限限制，最多 20 个。」

⇒ `CREEPER.maxAlive` **6 → 20**（与丧尸 `ZOMBIE.maxActive = 20` 同口径）。

追加需求：

> 「丧尸和小动物被攻击的时候，如果没死的话，是会变红一下，并后退一格的……
> 请让苦力怕也有这个特效。」

---

## 2. 现状核实（读实现得出，非推断）

### 2.1 生成入口确实为零

| 检查项 | 结果 |
|---|---|
| `creepers.spawn` 在 `src/` 的调用 | **0 处**（`tests/creeper.spec.mjs` 3 处） |
| `_updatePassives` 是否含 creeper 分支 | 否，只管 passive |
| `NEST.spawnOrder` | `['soldier', 'zombie']`（`nest-config.js`） |
| 调试键 | `KeyX` 丧尸 / `KeyC` 士兵 / `KeyB` Boss / `KeyR` 切枪 / `KeyF` 飞行 / `KeyZ` 背包 |
| `CREEPER.maxAlive` | **6**（本轮改 20） |
| `maxAlive` 的消费方 | `creeper-system.js` 构造默认值 + `_freeSlots` 初始化；`creeper-renderer.js` 构造默认值 `maxActive` + 逐部件 `InstancedMesh` 容量 + `_poses` 数组。**全部从它派生，无第二份字面量** |
| 硬编码 6 的断言 | **零命中**（`test-creeper.js` / `creeper.spec.mjs` / `enemy-roster.mjs` / `enemy-wiring.spec.mjs` 均无）⇒ 改上限不需同步任何既有断言 |
| 面板 / URL / `main.js` 里的 creeper | 零命中 |

**空闲键**：`V` `G` `H` `J` `K` `L` `P` `T` `Y` `U` `I` `O` `M` `N` `Q`。用户选 **`V`**。

### 2.2 ⚠️ 受击反馈**已经实现且已接线**（本 Epic 不重写它）

用户记忆需要一处修正 —— 现状不是「所有攻击都变红+后退」，而是**分两条路**：

| 反馈 | 触发条件 | 苦力怕现状 | 证据 |
|---|---|---|---|
| **变红 200ms** | **任何**伤害路径（枪/剑/炮塔/TNT），走 `damage()` 置 `flashedUntil` | ✅ 已实现已接线 | `creeper-system.js` `damage()` 置 `now + CREEPER.flashMs`（200）；`creeper-renderer.js` `if (nowMs < state.flashedUntil) hex = CREEPER_FLASH_COLOR`（`0xff0000`） |
| **后退一小步** | **只有近战剑**（`_fireMelee` 是唯一调 `knockback` 的地方） | ✅ 已实现已接线 | `weapon-controller.js` `_fireMelee` → `entityQuery.knockback(id, weapon.knockbackDistance ?? 0.4)`；`game.js` `knockbackEntity` 已有 `CREEPER_TYPE` 分支 → `creepers.knockback()` 做位置位移 |

**距离是 `sword.knockbackDistance = 0.9` 格**（不是 1 格），与丧尸/小动物共用同一份权威。
**枪打不退**（丧尸/小动物同样如此）。

⇒ **本轮不为此写任何生产代码**，只**补判据把它钉住**：当前没有任何测试验证苦力怕的
红闪/击退，它属「碰巧接对了」，下次改动可能静默失效。

### 2.3 UI 两处名单都没有苦力怕

- `ui/enemy-counts.js` 的 `ENEMY_COUNT_ROWS`：五项（尸/兵/龙/守/焰）
- `ui/enemy-arrows.js` 的 `ENEMY_ARROW_ROWS`：五项，同上

⇒ 即使刷出来，**屏外箭头不指它、敌人计数不数它**。

### 2.4 既有硬断言（改名单必然动到，须同步）

| 位置 | 断言 |
|---|---|
| `src/tests/test-enemy-counts.js:26` | `ENEMY_COUNT_ROWS.length === 5` |
| `src/tests/test-enemy-counts.js:52` | `assertDeepEqual(allZero, ['尸 0','兵 0','龙 0','守 0','焰 0'])` |
| `src/tests/test-enemy-arrows.js:58` | `ENEMY_ARROW_ROWS.length === 5` |
| `tests/enemy-counts.spec.mjs` | 多处 `toBe(5)` / 「五项」文案；`read()[4]` 取焰魔（**索引取项**） |

⚠️ **新增项一律追加到末尾**，使既有 `read()[4]`（焰魔）索引不变。

---

## 3. 目标 / 非目标 / 反目标

**目标**
1. 按 `V` 在玩家附近生成一只苦力怕（连通落点，不塞进矿洞）。
2. 巢穴平均每产出 5 只丧尸后，产出 1 只苦力怕。
3. 敌人计数行与屏外箭头纳入苦力怕，箭头 **`#166534`**（深绿）。
4. 用判据钉住既有红闪 + 剑击退（含负向验证）。
5. 存活上限 **20**（用户 2026-11-30 追加）。

**非目标**
- 不做夜间自然刷怪器（调研 §6 的 P2，依赖 skylight 遮挡，本仓恒 15 零判别力）。
- 不改丧尸/士兵/被动生物的上限（只改苦力怕）。
- 不改「枪打也后退」——那会改所有实体行为，属另一个 Epic。
- 不改红闪时长 / 击退距离（沿用 `CREEPER.flashMs = 200` / `sword.knockbackDistance = 0.9`）。
- 不做嘶嘶声（`creeper-config.js` 已记：无素材，按「音效不烘焙」裁定不新增）。

**反目标（做出来即算失败）**
- 稀释士兵/丧尸的既有刷怪节律（`spawnOrder` 顺序是载荷性的）。
- 计数行在窄视口退化成「每项压碎成省略号」（已被实测推翻过一次的形态）。
- 苦力怕满额时把巢穴产出「吃掉」（既不产苦力怕也不产丧尸）。
- 为让既有断言过而放宽阈值或删断言。

---

## 4. 方案取舍（Approaches）

| 方案 | 内容 | 取舍 | 结论 |
|---|---|---|---|
| **A 仅调试键** | 只加 `V` | 最省，但本质是「测试能驱动」换成「按键能驱动」，**离「玩家能遇到」还差一步** | 部分采纳（作为入口之一） |
| **B 改 `spawnOrder` 为三项轮转** | `['soldier','zombie','creeper']` | 代码最少，但**动冻结口径**：注释明写「顺序是载荷性的」，士兵/丧尸节律被稀释成 2/3，既有 spec 大概率红；且**语义拧巴**（丧尸巢穴出苦力怕，上游苦力怕不由任何装置产出） | **否决** |
| **C 独立夜间自然刷怪器** | 照 `_updatePassives` 建 creeper-spawner | 真正的「自然遇到」，但工作量最大且引入本仓没有的机制（上游依赖 light≤7，本仓 skylight 恒 15） | **本轮不做**（留 P2） |
| **D 调试键 + 巢穴计数器**（采纳） | `V` 键 + 巢穴内独立计数器，**不动 `spawnOrder`** | 两条入口都成立；士兵产出完全不受影响；不碰冻结口径 | **用户选定** |

**为什么计数器优于改 `spawnOrder`**：`spawnOrder` 是**严格轮转**，加第三项会把士兵与丧尸
各自的产出频率降到 2/3；而计数器只在「第 6 次产出」这一个点替换类型，
**士兵的每一次产出都逐位不变**。

---

## 5. 设计

### 5.1 `V` 键生成

**注入链**（照 `onSpawnZombie` / `onSpawnSoldier` 既有手法，Player 不反向依赖 core）：

- `player.js` 构造参数加 `onSpawnCreeper = null`，存 `this._onSpawnCreeper`；
- `onKeyDown` 加 `if (e.code === 'KeyV' && !e.repeat && this._onSpawnCreeper) this._onSpawnCreeper();`
  - **必须判 `!e.repeat`**：按住会以键盘重复率（约 30Hz）连续生成，瞬间填满 6 只上限（`KeyX` 注释记过这个坑）；
  - **不 `preventDefault`**：`V` 不是浏览器功能键（与 `KeyF`/`KeyX` 同口径）；
  - 位置在既有 `KeyB` 分支之后，`_isModal()` 守卫**已在函数顶部**，无需重复。
- `game.js` 装配处（`onSpawnSoldier` 邻位）加 `onSpawnCreeper: () => this.spawnCreeperNearPlayer()`。

**`Game.spawnCreeperNearPlayer()`**：

```
落点 = findSoldierSpawnSite(this.world, [p.x, p.y, p.z])
无落点 → _bossToast('附近没有可站的地方') + 返回 {spawned:null, position:null, attempts:0, count}
有落点 → id = this.creepers.spawn(site.position, {source:'debug-key'})
        id 为 null（满额）→ toast 提示已满
返回 {spawned, position, attempts: site.stage, count: this.creepers.count(), dy: site.dy, stage: site.stage}
```

⚠️ **落点必须走连通洪泛，不照 `spawnZombieNearPlayer`**：后者「随机角度 2~10 格 + 向下扫 64 格」
已被用户 2026-11-27 实玩推翻（把怪塞进地下矿洞，实测最深 −39 格）。
`findSoldierSpawnSite` 的可达性由构造保证，云与矿洞结构性到不了。

⚠️ **`this.creepers` 可能为 null**（装配顺序/未建服务）⇒ 照既有 `?? 0` / 可选链口径兜底，不抛错。

### 5.2 巢穴 5:1 产出

**唯一权威**：`nest-config.js` 新增 `creeperEveryNZombies: 5`（不写字面量，红线 1）。

**`ZombieNestController`**：
- 构造参数加 `creepers = null`（**可选**，照 `soldiers` 手法 —— 既有 20 余条单测的 fake
  只有 `zombies`，不传必须**逐位回到旧行为**）；
- 新增派生字段 `this._zombieSinceCreeper = 0`（**不入 blockEntity**，照 `_spawnIndex` 口径：
  column 卸载后从 0 重开可接受，写进存档会让 anchor 多字段且要迁移旧档）；
- `_spawnAlternating` 改为：

```
若 creepers 可用 且 _zombieSinceCreeper >= N：
    先试 creepers.spawn(position, {source: this.id})
    成功 → _zombieSinceCreeper = 0，return true
    失败（满额/落点被拒）→ 不清零，继续走既有交替逻辑
走既有 order 交替（逐字不变）
    产出成功且 kind === 'zombie' → _zombieSinceCreeper++
    产出成功且 kind === 'soldier' → 计数不变
```

**三条边界（用户 2026-11-30 认可）**：
1. **苦力怕满额（20 只）时回落产丧尸，计数不清零** —— 照 `_spawnIndex` 的「只在真产出后推进」口径，下次再试；
2. **计数不持久化** —— 与 `_spawnIndex` 同口径；
3. **`creepers` 未注入时逐位回到旧行为** —— 既有 fixture 零回归。

⚠️ **`spawnOrder` 与 `_spawnIndex` 的推进逻辑一字不改**。计数器是**旁路**，不是第三项轮转。

**装配**：`game.js` 的 `new ZombieNestController({...})` 加 `creepers: this.creepers`。

### 5.3 UI 名单

**`ui/enemy-counts.js`**
- `ENEMY_COUNT_ROWS` **末尾追加** `{key:'creeper', label:'苦', type:CREEPER_TYPE}`；
- `readEnemyCounts` 加 `creeper: count(CREEPER_TYPE)`；
  - ⚠️ 苦力怕**致死立即 despawn**（`deadLingerSeconds: 0`）⇒ `entities.count(type)` 就是存活数，
    **不需要**像 soldier 那样过滤 `state.dead`；
  - 但 `state.exploded` 的实体在 `update()` 消费前仍在集合里 ⇒ **须过滤 `state.exploded`**，
    否则自爆瞬间计数不掉（与 soldier 过滤 dead 同类的坑）。
- `type` 从 `creeper-config.js` import `CREEPER_TYPE`，**不写字面量**（文件头已明写这条）。

**`ui/enemy-arrows.js`**
- `ARROW_COLORS` 加 `creeper: '#166534'`（深绿，与丧尸 `#4ade80` 亮绿区分）；
- `ENEMY_ARROW_ROWS` **末尾追加** `{key:'creeper', type:CREEPER_TYPE, color:ARROW_COLORS.creeper, height:CREEPER.height}`。

**既有断言同步**（改 5 → 6，**不放宽任何阈值**）：
- `test-enemy-counts.js`：`length === 6`、`allZero` 数组追加 `'苦 0'`；
- `test-enemy-arrows.js`：`length === 6`；
- `tests/enemy-counts.spec.mjs`：`toBe(5)` → `toBe(6)`、「五项」文案 → 「六项」；
  **`read()[4]` 取焰魔的索引不动**（因为追加在末尾）。

⚠️ **窄视口降级形态必须重测**：`tests/enemy-counts.spec.mjs` 有一条核心判据
「每项自身盒宽仍容得下文字」（`squeezed` 全 false），640px 视口下实测临界点是 700px（五项 176px）。
**加第六项会让内容更宽** ⇒ 该用例的 `scrollWidth > clientWidth` 仍成立，但
**必须实测确认 `squeezed` 仍全 false**（整行截断而非逐项压缩）。若结构失效，**停下报告**。

### 5.4 受击反馈判据（零生产代码）

新增断言（`src/tests/test-creeper.js` 或 `tests/creeper.spec.mjs`）：

1. **剑砍未死** → `state.flashedUntil > nowMs` **且**位置沿「背离玩家」方向位移 ≈0.9 格；
2. **枪击未死** → 只置 `flashedUntil`，**位置不变**；
3. **无敌帧** → 200ms 内第二次 `damage` 不扣血（`creeper-system.js` 已有该分支）；
4. **致死** → 立即 despawn，不留尸。

**负向验证（必需）**：注掉 `game.js` `knockbackEntity` 里的 `CREEPER_TYPE` 分支
⇒ 第 1 条的位移断言**必须真 FAIL**。
⚠️ 注入用 `edit` 不用 `sed`，注入后**读回源码确认落地**，还原用 `cp` 副本**不用 `git checkout`**。

---

## 6. 文件清单

| 文件 | 改动 |
|---|---|
| **Modify** `src/entities/creeper/creeper-config.js` | `maxAlive` 6 → **20**（渲染池容量自动跟上） |
| **Modify** `src/entities/zombie-nests/nest-config.js` | 新增 `creeperEveryNZombies: 5` |
| **Modify** `src/entities/zombie-nests/zombie-nest-controller.js` | 构造加 `creepers = null`；`_zombieSinceCreeper` 计数器；`_spawnAlternating` 旁路 |
| **Modify** `src/player/player.js` | 构造加 `onSpawnCreeper`；`KeyV` 分支 |
| **Modify** `src/core/game.js` | `spawnCreeperNearPlayer()`；装配注入 `onSpawnCreeper` + 巢穴 `creepers` |
| **Modify** `src/ui/enemy-counts.js` | 第六行 + `readEnemyCounts`（过滤 `exploded`） |
| **Modify** `src/ui/enemy-arrows.js` | `ARROW_COLORS.creeper` + 第六行 |
| **Modify** `src/tests/test-enemy-counts.js` `src/tests/test-enemy-arrows.js` | 5 → 6 同步 |
| **Modify** `tests/enemy-counts.spec.mjs` | 5 → 6 同步（索引取项不动） |
| **Modify** `src/tests/test-creeper.js` 或 `tests/creeper.spec.mjs` | 受击反馈四条判据 + 巢穴 5:1 判据 |
| **Modify** `tests/zombie-nests.spec.mjs` | 5:1 产出实测（若单测已足则只补单测） |

**零新增文件、零新增方块/贴图/几何/音效/烘焙产物。**

---

## 7. 约束（项目级硬规则，每条都隐含适用）

- **红线 1**：`5` 只在 `nest-config.js`；`CREEPER_TYPE` 从 config import；色值只在 `ARROW_COLORS`。
- **红线 2**：生成路径禁 `Math.random()` —— 落点走 `findSoldierSpawnSite`（其 `rng` 缺省是
  `Math.random`，但那是**运行期按键**不是世界生成路径，与 `spawnSoldierNearPlayer` 既有口径一致）。
- **红线 3**：不新增主线程重计算；计数器是 O(1)。
- **红线 8**：`entities/` 属 Worker 同构层，**不得 import three**。
- **时间基准 `performance.now()`**，禁 `Date.now()`。
- **冻结门**：编辑快路径 <2ms · `gpuVertexBytes` <200 MiB · bench 回退 >10% 阻断。
  本改动不碰热路径（无新几何/材质）⇒ **预期不需 bench**，若箭头池扩容则须实测。
- **测试最小充分集**，**不跑 `npm test`**（本改动不是全局基础设施）。
- **负向验证必需**；测试命令**不接管道**。

---

## 8. 验证计划

1. `npm run check`（每次改动）
2. `npm run test:unit`（改了纯函数/协议）
3. 消费方 spec：
   `tests/creeper.spec.mjs` · `tests/zombie-nests.spec.mjs` · `tests/enemy-counts.spec.mjs` ·
   `tests/enemy-arrows.spec.mjs` · `tests/enemy-wiring.spec.mjs` · `tests/passive-mobs.spec.mjs`
4. **窄视口降级形态实测**（§5.3 的 `squeezed` 判据）
5. **箭头颜色像素实测**（`#166534` 真的上屏，不是只改了常量）
6. **负向验证**：注掉击退分支 ⇒ 位移断言真 FAIL
7. **上限 20 的判据**：连续 spawn 到 20 只成功、第 21 只返回 null；且
   `creeperRenderer.maxActive === CREEPER.maxAlive`（**渲染池必须同步扩容** ——
   只改 service 上限会让第 7~20 只拿不到渲染槽位，形态是「计数对但看不见」）

⚠️ `tests/enemy-wiring.spec.mjs` 有「名册 ↔ 已注册可击中类型集合相等」的双向门。
`ENEMY_ROSTER` 已含 creeper ⇒ **本改动不影响它**，但它会验证新入口没破坏既有接线。

---

## 9. 我的决定（非用户裁定，可推翻）

| 项 | 决定 | 理由 |
|---|---|---|
| 计数行标签 | **「苦」** | 与既有单字标签（尸/兵/龙/守/焰）同口径 |
| 新项位置 | **一律追加末尾** | 保住 `enemy-counts.spec` 里 `read()[4]` 取焰魔的索引 |
| `readEnemyCounts` 过滤 | 过滤 **`state.exploded`** | 自爆后 `update()` 消费前实体仍在集合，不过滤则计数不掉 |
| 满额 toast | 复用 `_bossToast` | 照 `spawnSoldierNearPlayer` / `summonBoss` 既有裁定：静默失败会让玩家以为按键坏了 |
| 受击反馈 | **不写生产代码，只补判据** | §2.2 已核实实现与接线都在 |
| 上限实现手法 | **只改 `CREEPER.maxAlive` 一处** | 已核实 service 与 renderer 均从它派生（无第二份字面量、无硬编码 6 的断言），符合红线 1 |

---

## 9.1 实施期发现的两条额外事实（2026-11-30）

### a) `createCreeperState` 丢弃 `source` —— 既有缺口，已修

V 键判据报 `source: null`。根因：`spawn()` 一直在传 `{source}`，但
`createCreeperState` 的**解构里没有 `source`** ⇒ 静默丢弃。
丧尸（`zombie-system.js` 的 `createState`）与士兵都保留了它，只有苦力怕漏。
已按丧尸口径补上（含「重建时保留」—— `damage`/`knockback`/agent 都经它重建 state）。

⇒ **这是「从玩家真实入口写判据」直接换来的收益**：只走测试 API 的话永远发现不了。

### b) 两条测量方法错误（均已纠正，记下来防重犯）

1. **`__MC_TEST_RESULTS__` 的用例字段是 `status === 'passed'`，不是 `t.passed`**。
   用 `t.passed` 会把**全部用例误判为失败**（undefined）—— 当时看到「既有交替用例全红但
   `err: null`」才起疑。属「机制上不可能的数值先怀疑测量方法」。
2. **`?only=` 传的是文件名，不是档位名**；档位是 `?tier=fast|slow|all`。
   写 `?only=light` 会得到 `selectionError` 且 `total=1`（测试根本没跑）。
3. **旁路满额时 `creeperCalls` 记的是「尝试」不是「产出」**：第一版用 calls 判产出类型，
   把回落拍误读成 creeper（假红）。已拆成 `creeperCalls` / `creeperSpawned` 两个数组。
   同时修正了一条**写错的期望值**：满额回落应产 **soldier**（交替轮到它），不是丧尸。

---

## 9.2 验证结果（2026-11-30 实测）

| 检查 | 结果 |
|---|---|
| `npm run check` | **exit 0**（0 error / 239 warnings = 既有基线） |
| Node 轻档 4 文件（creeper / enemy-counts / enemy-arrows / arrow-bearing） | **68/68** |
| 整页单测（test-zombie-nests + test-creeper，`?tier=all`） | **60/60** |
| `tests/creeper.spec.mjs` | **7/7**（含上限 20 + 渲染池同步、V 键真实按键、剑退 0.9 / 枪不退） |
| 消费方 spec（counts / arrows / nests / wiring / passive） | 首轮 5 failed → 定性后复跑全绿（见下） |
| **负向验证①** 注掉 `knockbackEntity` 的 CREEPER 分支 | **真 FAIL**（`knockbackEntity 必须受理 creeper` → false） |
| **负向验证②** 注掉 `if (kind === 'zombie') _zombieSinceCreeper++` | **真 FAIL 2 条** |

两处注入均用 `edit` + **读回确认落地**，还原用 `cp` 副本（**不用 git checkout**），还原后复验 60/60 + check exit 0。

### 首轮 5 条失败的逐条定性

| 失败 | 定性 | 依据 |
|---|---|---|
| counts「0 也常显」 | **我漏改的断言** | 正则字符类 `[尸兵龙守焰]` 缺「苦」⇒ 已补 |
| counts「窄视口降级形态」 | **我漏改的断言** | `Array(5)` 应为 6 ⇒ 已改成从 `ENEMY_COUNT_ROWS.length` 派生 |
| wiring「Boss BGM」 | 偶发（丧尸落点） | 复跑绿 |
| passive「自然刷怪」 | 偶发（`rendererReady` 超时） | 复跑绿 |
| nests「8 秒后刷怪」 | **既有失败**（v3.58 已定性） | 该 spec `git diff` 为空；断言等丧尸而 `spawnOrder` 首项是 soldier；旁路门 `>=5` 在第 1 拍恒不触发 |

另有一条「炮塔索敌」在第二轮出现，**单跑 1 passed** ⇒ flaky（用例自带「必须等丧尸站稳」
与「LOS 要有余量」两处抖动记录）；该 spec 与 `src/entities/turrets/` 本轮 `git diff` 均为空。

### ⭐ 设计稿 §5.3 担心的结构失效**未发生**

加第六项后，640px 窄视口下 `squeezed` **6 项全 false** ⇒ 降级形态仍是「整行截断」
而不是「逐项压碎」。（这条是实测得出，不是假设。）

### ⚠️ 本轮踩到的测量坑：管道掩盖退出码

两次批次的 wrapper 报 `exit 0` 但日志里写着 `5 failed` / `1 failed` ——
因为命令末尾接了 `tail` / `echo`，**退出码来自管道末端而不是 playwright**。
后续批次改成 `> log 2>&1; echo "PLAYWRIGHT_EXIT=$?" >> log`，退出码才可信。
这正是 AGENTS.md「测试命令不要接管道」那条坑。

---

## 10. 待用户确认的残留项

无。两处边界（满额回落不清零 / 不持久化）、色值 `#166534`、上限 20 均已获用户认可。

**开工前置已满足**：梯子任务已提交于 **`4973712`**（`fix(player): 梯子只贴实心方块的侧面，已有梯子不再放`），
且用户 2026-11-30 明确说「把这个限制加进去，然后继续」。