# 批次二：支撑检查 + 被动生物 + 苦力怕 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 mc-heavy 增加方块支撑检查（火把贴墙/梯子附着/植物基质）、三种被动生物（猪/牛/羊，含自然刷怪与逃跑）与苦力怕（嘶嘶 + 膨胀 + 自爆），全部可被现有武器/炮塔/TNT 击中。

**Architecture:** 支撑检查挂在 `WorldEditor.setBlock` 之后的邻居传播上（唯一写入口，不开第二条路）。生物走既有 `EntityManager` + 各自 Service（形状对齐 `SoldierService`），渲染用 InstancedMesh 池 + 逐实例矩阵（照 `soldier-renderer` 的倒地手法）。自然刷怪器是新的轻量编排，判据**不依赖 skylight**。

**Tech Stack:** Node v26 / 原生 ESM / three r185.1 WebGPU / TSL / 浏览器内单测 + Playwright

**Spec:** 本文档自带设计。上游 `~/ttt/mc/Minecraft-by-fable-5`（MineJS，MIT）。**依赖批次一**（`docs/superpowers/plans/2026-11-29-native-biome-and-blocks-batch1.md`）已交付。

---

## Global Constraints

**每个 Task 的要求都隐含包含本节。**

- **红线 1**：同一事实只有一份权威。生物玩法常量只在各自 `*-config.js`；支撑判据只在一处。
- **红线 2**：存档只存 edits diff，临时实体 `serialize()` 返回 `null`。**生成路径禁 `Math.random()`**。
- **红线 3**：重计算离开主线程。生物 AI 若需寻路走既有 Worker 池，**不自建 Worker**。
- **红线 6**：实体命中唯一入口 = `EntityManager.raycast`；地形射线用体素 DDA，**禁止 `THREE.Raycaster` 打地形**。
- **红线 8**：`entities/` 属 Worker 同构层，**不得 import three、不得自建 Worker**。渲染器在 `render/`。
- **冻结门（不符时停下报告，不放宽）**：编辑快路径 `< 2ms` · `gpuVertexBytes < 200 MiB` · bench 回退 >10% 阻断。
- **时间基准 `performance.now()`**，禁止 `Date.now()`。
- **测试最小充分集**：`npm run check` 每次跑；只跑消费本改动的 spec。**不跑 `npm test`**。
- **负向验证必需**：注入用 `edit` 不用 `sed`，注入后读回源码确认落地，还原用 `cp` 副本**不用 `git checkout`**。
- **短命特效断言必须开火后同步立刻取样**：任何 `await`（含 dynamic import）会让特效自然过期 ⇒ 断言变成在测「过期后不可见」。
- 测试命令**不要接管道**。

### 用户裁决（不可自行推翻）

| 裁决 | 内容 |
|---|---|
| 光照驱动刷怪 | **不做** ⇒ 刷怪判据**不得用 skylight**（本仓恒 15，零判别力） |
| 生物接入 | 复用 `EntityManager` + 新渲染器 |
| 死亡表现 | **搬侧倒淡出，叠加现有碎块爆散** |
| 刷怪范围 | 照上游：玩家附近自然刷（14~48 格、已加载列、上限 10、远距 despawn） |
| 被动生物可被攻击 | 是，受击特效一并接入 |

### 我的决定（不是用户裁决，可被推翻）

**淡出用「缩零」而非 alpha 透明。** 理由（实测）：`InstancedMesh.instanceColor` 是 **3 通道 Float32（RGB，无 alpha）**，`setColorAt` 结构上给不了逐实例透明度；整池 `transparent:true` 会让 6 个 mesh 进透明排序列表、增 draw call 并撞 bench 门；材质级 opacity 会让**一只死全池 20 只一起变淡**（静默失效）。而 `block-hit-fx.js:334` 已明文裁定本仓手法是「缩零而非透明 —— 不透明网格没有排序问题，也不需要 per-instance opacity」。侧倒照抄 `soldier-renderer.js:201-227`（逐实例矩阵 rotation + 下沉 + 后移），缩零接在倒地末段。**若用户实玩后要求真淡出，再单独改材质。**

### 实测基线

| 判据 | 实测值 | 门 |
|---|---|---|
| 支撑检查（6 邻居 + 跨列 Map 查找） | **0.316 µs/次编辑**（p95 0.654） | 2ms 编辑预算 ⇒ 0.016% |
| 22 只生物逐轴扫掠物理 | **0.038 ms/帧**（p95 0.083） | 8.3ms 帧 ⇒ 0.46% |
| 悬崖检查（向下探 3 格） | **0.439 µs/次** | — |
| 刷怪扫描（8 候选，含从顶找地表） | **10.8 µs**（p95 35.9） | 1Hz 触发 ⇒ 可忽略 |
| 士兵死亡倒地（既有先例） | 0.55s smoothstep → −1.5 rad + 下沉 0.72 + 后移 0.5 | 照抄 |
| 士兵留尸时长 | `deadLingerSeconds: 1.2` | 照抄口径 |

---

## Review Focus

按咬人概率排序。每条已在对应 Task 里落成测试。

1. **支撑检查绕过唯一写入口** —— 若在 `Player.digBlock` 或结构生成里各挂一份邻居更新，玩家挖掉的墙不会让火把掉落，而结构生成的火把却会掉（两条路径语义撕裂）。期望：**所有** `setBlock` 路径都触发支撑检查。→ Task 1 Step 1 的双路径断言。
2. **生物只进一份可击中清单** —— `WEAPON_HITTABLE_TYPES` / 炮塔 `targets` / TNT `_damageEntitiesInRadius` 是三份独立清单，少一份就是「枪打得到而 TNT 炸不到」（`entity-types.js` 注释记着这个实测）。期望：四条伤害路径（枪/剑/炮塔/TNT）都能打到新生物。→ Task 4 Step 1。
3. **刷怪落点用 `isSolid` 而非严格 air** —— 本仓有 15 种非实心非 air 方块（水/花/草/藤蔓/睡莲/吊灯/矿车…），`isSolid` 会选中它们然后被 Service 静默拒收（士兵 Epic 实测 24 次按键只成功 6 次）。期望：落点判据用 `getBlockId === 0`。→ Task 3 Step 1。
4. **留尸占满存活上限导致不再刷怪** —— 士兵踩过：`deadLingerSeconds` 期间实体仍在 `EntityManager` 里，用 `entities.count()` 判上限会把尸体算进去。期望：上限只数**活着的**。→ Task 3 Step 1 + Task 4 Step 1。
5. **苦力怕自爆绕过爆炸去重** —— 本仓 `explodeTnt` 的去重集合是单一权威，苦力怕若直接调底层爆炸函数，连锁 TNT 会永久互爆（`_tntExploded` 无界增长）。期望：自爆走既有爆炸入口，且**炸死自己不留尸**（上游 `e.kill = true`）。→ Task 5 Step 1。

---

## File Structure

| 文件 | 职责 |
|---|---|
| **Create** `src/voxel/block-support.js` | 支撑判据纯函数（火把贴墙/梯子附着/植物基质/仙人掌邻格）。three-free，Worker 同构 |
| **Create** `src/tests/test-block-support.js` | Task 1 的 Tier 1 单测 |
| **Modify** `src/core/world-editor.js` | `setBlock` 后挂邻居支撑传播（唯一写入口） |
| **Modify** `src/player/place-ray.js` `src/player/orientation.js` | torch/ladder 放置时写 meta 朝向（批次一只声明了语义） |
| **Create** `src/entities/passive/passive-config.js` | 猪/牛/羊体型/血量/速度/上限/逃跑参数 |
| **Create** `src/entities/passive/passive-agent.js` | wander + flee + 悬崖检查决策（纯函数） |
| **Create** `src/entities/passive/passive-system.js` | `passiveDefinition` + `PassiveService`（形状对齐 `SoldierService`） |
| **Create** `src/entities/passive/passive-spawner.js` | 自然刷怪落点选取（同构纯函数） |
| **Create** `src/render/passive-geometry.js` | 三种生物的 box 部件几何（照 `soldier-geometry.js`） |
| **Create** `src/render/passive-renderer.js` | InstancedMesh 池 + 逐实例矩阵（照 `soldier-renderer.js`），含倒地 + 缩零 |
| **Create** `src/entities/creeper/creeper-config.js` | 苦力怕参数（嘶嘶/膨胀/引信/爆炸半径） |
| **Create** `src/entities/creeper/creeper-system.js` | `creeperDefinition` + `CreeperService` |
| **Create** `src/render/creeper-renderer.js` | 苦力怕渲染（膨胀 = 逐实例 scale） |
| **Modify** `src/entities/entity-types.js` | `WEAPON_HITTABLE_TYPES` 加两类 |
| **Modify** `src/core/game.js` | 装配 + `damageEntity`/`knockbackEntity`/`_onEntityDeath`/`_damageEntitiesInRadius`/炮塔 `targets` 五处接线 |
| **Modify** `src/render/audio-config.js` | 新增音效 id 与音量（若不烘焙则指向既有素材） |
| **Create** `src/tests/test-passive.js` `src/tests/test-creeper.js` | Tier 1 单测 |
| **Create** `tests/passive-mobs.spec.mjs` `tests/creeper.spec.mjs` | Tier 4 像素与玩法 spec |
| **Modify** `tools/test-tiers.mjs` `src/tests/index.html` | 登记新测试 |

---

## Task 1: 方块支撑判据与邻居传播

**Files:**
- Create: `src/voxel/block-support.js`
- Create: `src/tests/test-block-support.js`
- Modify: `src/core/world-editor.js`
- Modify: `src/player/place-ray.js` / `src/player/orientation.js`（torch/ladder 放置写 meta）
- Modify: `tools/test-tiers.mjs` / `src/tests/index.html`

**Interfaces:**
- Consumes: `registry.idOf()` / `solidTable` / `opaqueTable`；批次一的 `native_torch` / `native_ladder` / `native_sapling_*` / `native_wheat` / `native_brown_mushroom`
- Produces:
  - `SUPPORT_RULES: Readonly<Record<string, 'ground'|'wall'|'plant'|'crop'|'mushroom'|'cactus'>>` — 方块名 → 支撑类型
  - `supportSatisfied(world, registry, x, y, z, id, meta): boolean`
  - `unsupportedNeighbors(world, registry, x, y, z): Array<{x:number,y:number,z:number,id:number,meta:number}>` — 6 邻居中失去支撑的方块

- [ ] **Step 1: 写失败测试**

`src/tests/test-block-support.js`：

```js
// ① 火把：meta=0 需下方 solid（玻璃也算支撑，照上游）；meta=1..4 需对应方向墙 opaque
// ② 梯子：meta&3 指向的墙必须 opaque，否则失支撑
// ③ 植物（sapling/flower）：下方须 grass/dirt/snow_grass/farmland 之一
// ④ native_wheat：下方须 native_farmland（不是任意土）
// ⑤ mushroom：下方须 solid ∧ opaque
// ⑥ cactus：下方须 sand 或 cactus，且四邻无 solid
// ⑦ unsupportedNeighbors 只返回真正失支撑的格（不含仍满足的）
// ⑧ 双路径一致（Review Focus 1）：经 WorldEditor.setBlock 挖掉支撑墙后，
//    火把与梯子都被清除；直接调 world.setBlock 的路径同样触发
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-block-support.js`
Expected: FAIL —— `Cannot find module '../src/voxel/block-support.js'`

- [ ] **Step 3: 实现支撑判据**

`src/voxel/block-support.js`。规则表按上游 `World.blockUpdate` 语义（`js/world.js:180-260`），但**方块名用本仓的**：

| 类型 | 判据 |
|---|---|
| `ground`（火把 meta=0） | 下方 `solid` ∧（`opaque` ∨ 是 `glass_block`） |
| `wall`（火把 meta≥1 / 梯子） | meta 指向方向的邻居 `opaque` |
| `plant` | 下方 ∈ {grass, dirt, snow_grass, native_farmland, dark_grass, light_grass, swamp_grass} |
| `crop` | 下方 === `native_farmland` |
| `mushroom` | 下方 `solid` ∧ `opaque` |
| `cactus` | 下方 ∈ {sand, cactus} ∧ 四邻皆非 `solid` |

⚠️ **meta 方向映射只能用真实 mesher 实测定**，不能从 `orientation.js` 或 MC 定义推（项目铁律）。

**批次一 Task 4 已钉死的语义**（本 Task 直接消费，但仍要用真实 mesher 验一遗）：
- `native_torch`：meta **0 = 立在地上，1..4 = 贴墙**，方向表 `[[1,0],[-1,0],[0,1],[0,-1]]`（+x,−x,+z,−z）
- `native_ladder`：meta `&3` 索引同一张表（0..3，无「地上」档）

**本 Task 还要补放置接线**（批次一只声明语义与渲染，没接放置）：在 `src/player/place-ray.js` / `orientation.js` 里给 torch/ladder 写入正确 meta——火把按命中面法线判「顶面→meta 0 / 侧面→对应墙方向」，梯子只能贴侧面（命中顶/底面时拒放）。放置后必须跑一条真实 mesher 对照，确认渲染朝向与 meta 一致。

- [ ] **Step 4: 接进 WorldEditor**

`src/core/world-editor.js` 的 `setBlock` 成功写入后，调 `unsupportedNeighbors` 并对每个失支撑格递归 `setBlock(id=0)`。

⚠️ **递归深度要有界**（火把掉落后可能让另一个火把失支撑）：上限 8 层，超出则记 warn 并停（防环）。
⚠️ **不得在 `Player.digBlock` 里另挂一份**（Review Focus 1）。

- [ ] **Step 5: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-block-support.js`
Expected: PASS

- [ ] **Step 6: 量编辑预算（实测，不估）**

在测试里加计时断言：1000 次 `setBlock` + 支撑传播的 p95 **< 2ms**。
实测参考：纯 6 邻居查询 0.316µs ⇒ 加递归后应仍在 µs 级。

Run: `node tools/run-unit-node.mjs --only=test-block-support.js`
Expected: PASS。**若超 2ms 停下报告**。

- [ ] **Step 7: 负向验证（两条）**

`cp` 备份 `world-editor.js`。
ⓐ 用 `edit` 注掉支撑传播调用 → 断言 ⑧ **必须 FAIL**（火把不掉）。读回源码确认注入落地。
ⓑ 还原后把 `crop` 判据改成「任意土」→ 断言 ④ **必须 FAIL**。
`cp` 还原。

- [ ] **Step 8: 登记 + 跑门 + Commit**

Run: `npm run check`
Expected: 通过

```bash
git add src/voxel/block-support.js src/tests/test-block-support.js src/core/world-editor.js tools/test-tiers.mjs src/tests/index.html
git commit -m "feat: 方块支撑检查与邻居传播（火把贴墙/梯子附着/植物基质）"
```

---

## Task 2: 被动生物玩法层（config + agent + service）

**Files:**
- Create: `src/entities/passive/passive-config.js` / `passive-agent.js` / `passive-system.js`
- Create: `src/tests/test-passive.js`
- Modify: `tools/test-tiers.mjs` / `src/tests/index.html`

**Interfaces:**
- Consumes: `physicsStepAabb` from `src/entities/zombies/zombie-navigation.js:357`；`raycastAabbSlab` from `src/entities/entity-types.js:75`；`EntityManager.spawn/despawn/get`
- Produces:
  - `PASSIVE: Readonly<{maxAlive:number, deadLingerSeconds:number, despawnDistance:number, species:Record<'pig'|'cow'|'sheep', {width,height,health,speed}>}>`
  - `PASSIVE_AABB_BY_SPECIES` / `passiveDefinition`（`create` / `update` / `raycastAabb` / `serialize` / `deserialize`）
  - `class PassiveService`：`spawn(position, {species, source})` → `string|null` · `get(id)` · `count()`（**只数活的**）· `activeEntities()` · `damage(id, amount, nowMs)` → `{dead,health}|null` · `knockback(id, dx, dz)` · `update(dt, {playerPosition, nowMs})` · `slotOf(id)` · `despawnColumn(columnKey)` · `dispose()`
  - state 形状：`{position, velocity, yaw, health, species, mode:'wander'|'flee', fleeUntil, wanderTarget, flashedUntil, dead, deadT, onGround, _physAccum}`

- [ ] **Step 1: 写失败测试**

`src/tests/test-passive.js`：

```js
// ① 三种 species 的体型/血量按上游：pig 0.45/0.9/10、cow 0.45/1.4/10、sheep 0.45/1.3/8
// ② wander：wanderT 到期后取 3~10 格随机目标，到目标 0.8 格内清空
// ③ flee：damage 后 mode='flee'、fleeUntil = nowMs + 4500（上游 90 tick），
//    方向 = 击退方向的反向，速度 = 1.5×
// ④ 悬崖检查：前方 0.9 格向下探 3 格无 solid ⇒ 不前进（blocked）
// ⑤ 上限只数活的（Review Focus 4）：maxAlive=10，造 10 只后打死 1 只（留尸），
//    count() 仍返 9 ⇒ 还能再 spawn 一只
// ⑥ 无敌帧：连续两次 damage 间隔 < 200ms 时第二次不扣血（上游 hurtT>4 早退）
// ⑦ 留尸期间 raycastAabb 返回 null（不可鞭尸，照 soldierDefinition）
// ⑧ serialize() 返回 null（临时实体，红线 2）
// ⑨ 远距 despawn：距玩家 > despawnDistance 时被回收
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 config 与 agent**

`passive-config.js` 冻结常量（上游标定）：`maxAlive: 10` · `deadLingerSeconds: 1.2`（照士兵）· `despawnDistance: 60` · 三 species 体型见 Step 1 · `fleeSeconds: 4.5` · `fleeSpeedMult: 1.5` · `wanderRadius: [3,10]` · `cliffProbeForward: 0.9` · `cliffProbeDown: 3` · `flashMs: 200`（照 `ZOMBIE_FLASH_MS`）。

`passive-agent.js` 纯函数 `update(state, dt, context)`：wander/flee 状态机 + 悬崖检查。**不 import three**（红线 8）。

- [ ] **Step 4: 实现 definition 与 Service**

`passive-system.js`。形状**逐项对齐 `SoldierService`**（`src/entities/soldiers/soldier-system.js:49-82` 是最新先例）：
- `passiveDefinition.update` 里跑 agent + 60Hz 固定步 accumulator（`n < 5` 防后台切回补跑）
- `raycastAabb` 留尸期返 null
- `damage` 置 `flashedUntil = nowMs + PASSIVE.flashMs`；health ≤ 0 置 `dead=true` + `deadT=0`（**不立即 despawn**，留尸给倒地动画）
- `count()` 过滤 `!state.dead`
- `update` 里推进 `deadT`，超 `deadLingerSeconds` 才 despawn

- [ ] **Step 5: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: PASS

- [ ] **Step 6: 负向验证（三条）**

`cp` 备份。ⓐ `count()` 改成不过滤 dead → 断言 ⑤ **必须 FAIL**。ⓑ 删掉悬崖检查 → 断言 ④ **必须 FAIL**。ⓒ 删掉无敌帧早退 → 断言 ⑥ **必须 FAIL**。全部 `cp` 还原。

- [ ] **Step 7: 登记 + 门 + Commit**

Run: `npm run check`

```bash
git add src/entities/passive/ src/tests/test-passive.js tools/test-tiers.mjs src/tests/index.html
git commit -m "feat: 被动生物玩法层（wander/flee/悬崖检查/留尸）"
```

---

## Task 3: 自然刷怪器

**Files:**
- Create: `src/entities/passive/passive-spawner.js`
- Modify: `src/tests/test-passive.js`
- Modify: `src/core/game.js`（装配刷怪推进）

**Interfaces:**
- Consumes: Task 2 的 `PassiveService.spawn` / `count()`；`WorldData.getBlockId` / `isSolid`；`daynight.hour`
- Produces:
  - `PASSIVE_SPAWN: Readonly<{intervalMs:number, minDist:number, maxDist:number, tries:number, dayHourRange:[number,number], seedPopulateCount:number, seedPopulateRadius:number}>`
  - `findPassiveSpawnPosition(world, registry, playerPos, seed, attempt): number[]|null`
  - `isPassiveSpawnHour(hour: number): boolean`

- [ ] **Step 1: 写失败测试**

```js
// ① 落点判据用严格 air（Review Focus 3）：脚下 solid、脚格与头格 getBlockId===0；
//    构造一格里放 water/flower/vine/lilypad（非实心非 air）⇒ 必须拒绝
// ② 地表须 grass/snow_grass/dark_grass/light_grass 之一（上游要求 GRASS）
// ③ 距离窗：距玩家 < 14 或 > 48 格的候选被拒
// ④ 白天门：isPassiveSpawnHour 在夜间返 false
//    ⚠️ 断言不得读 skylight（恒 15，零判别力）
// ⑤ 确定性：同 (playerPos, seed, attempt) 两次调用返回逐位相同的落点（红线 2）
// ⑥ 出生点预铺：seedPopulateCount=8、半径 60，落点全部满足 ①②
// ⑦ 满额不推进 attempt 计数（照 nest-controller 的 _spawnIndex 教训）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: FAIL —— `findPassiveSpawnPosition` 未定义

- [ ] **Step 3: 实现落点选取**

`passive-spawner.js`（同构纯函数，无 three/DOM）。上游 `spawnerTick` 语义：随机取已加载列 → 列内随机 (lx,lz) → 从顶向下找地表 → 判据。**随机源用 `seededRandom(wx, wz, seed + attempt)`**，不用 `Math.random`。

常量：`intervalMs: 1000`（上游 20 tick）· `minDist: 14` · `maxDist: 48` · `tries: 4` · `dayHourRange: [6, 18]` · `seedPopulateCount: 8` · `seedPopulateRadius: 60`。

⚠️ **空气通路不需要验**（与士兵不同）：自然刷怪不要求与玩家连通，只要求「这一格能站」。但**严格 air 必须验**（Review Focus 3）。

- [ ] **Step 4: 接进 Game 主循环**

`src/core/game.js` 的 update 段加刷怪推进（内部 1Hz 节流，未到期直接 return，照迷你地图手法）。出生点预铺在 `player.spawn` 之后调一次。

- [ ] **Step 5: 跑测试 + 量成本**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: PASS

加计时断言：8 候选扫描 p95 **< 100µs**（实测 35.9µs）。

- [ ] **Step 6: 负向验证（两条）**

ⓐ 把严格 air 改成 `!isSolid` → 断言 ① **必须 FAIL**。ⓑ 把随机源改成 `Math.random()` → 断言 ⑤ **必须 FAIL**。`cp` 还原。

- [ ] **Step 7: Commit**

```bash
git add src/entities/passive/passive-spawner.js src/tests/test-passive.js src/core/game.js
git commit -m "feat: 被动生物自然刷怪（白天/草地/严格 air/玩家附近 14~48 格）"
```

---

## Task 4: 被动生物渲染 + 五处伤害接线

**Files:**
- Create: `src/render/passive-geometry.js` / `passive-renderer.js`
- Modify: `src/entities/entity-types.js`（`WEAPON_HITTABLE_TYPES` 加 `'passive'`）
- Modify: `src/core/game.js`（`damageEntity` / `knockbackEntity` / `_onEntityDeath` / `_damageEntitiesInRadius` / 炮塔 `targets`）
- Create: `tests/passive-mobs.spec.mjs`

**Interfaces:**
- Consumes: Task 2 的 state 形状与 `PassiveService.slotOf`
- Produces: `class PassiveRenderer`：`constructor({scene, maxActive})` · `sync(entities, nowMs)` · `dispose()`；`PASSIVE_PARTS` / `PASSIVE_GEOMETRY_OF` / `PASSIVE_FLASH_COLOR`

⚠️ **`FLASH_COLOR` 不可直接 import**：它是 `src/render/zombie-renderer.js:125` 的**模块私有常量（未导出）**。本 Task 在 `passive-renderer.js` 里自己声明 `PASSIVE_FLASH_COLOR = 0xff0000`（与丧尸同值），**或**先把它提到共享位置再两处 import。选前者（改动面最小）；若选后者必须同时改 `zombie-renderer.js` 并跑它的回归。

- [ ] **Step 1: 写失败测试（四条伤害路径 + 倒地）**

`tests/passive-mobs.spec.mjs`（Tier 4，经 `window.__MC_GAME__` 驱动）：

```js
// ① 四条伤害路径都能打到（Review Focus 2）：
//    枪（weaponController）/ 剑（近战）/ 炮塔弹丸 / TNT 半径 —— 各自都能让猪扣血
// ② 受击红闪：damage 后同步立刻取样，实例颜色 == FLASH_COLOR
//    ⚠️ 不得 await（红闪 200ms，await 会让它过期）
// ③ 倒地：dead 后 deadT 推进，实例矩阵的 rotation.x 单调趋近 −1.5 rad
//    ⚠️ 判据读真实 getMatrixAt 分解，不看屏幕像素（姿态类像素零判别力）
// ④ 缩零：倒地末段实例 scale 单调递减到 0
// ⑤ 碎块爆散：死亡时 blockHitFx 池有新增实例（颜色取该 species 主色）
// ⑥ 伤害数字：头顶弹出剩余血量
// ⑦ 空载 draw call 回到基线（全部 visible=false）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test tests/passive-mobs.spec.mjs`
Expected: FAIL —— `PassiveRenderer` 不存在 / 四条路径中有打不到的

- [ ] **Step 3: 实现几何与渲染器**

`passive-geometry.js`：三 species 的 box 部件（head/body/leg0..3），尺寸照上游 `Tex2.MODELS`（pig head 8×8×8 / body 10×8×14 / leg 4×6×4，单位 px，除 32 得格）。

`passive-renderer.js` 照 `soldier-renderer.js`：
- 每部件一个 `InstancedMesh`，容量 `maxAlive * 2`（含留尸余量）
- 空 slot `visible=false`（否则每帧恒增 draw call）
- 倒地：`deadT / 0.55` smoothstep → rotation.x = −1.5 rad + 下沉 0.72 + 后移 0.5（**照抄士兵**）
- 缩零：倒地完成后（`deadT > 0.55`）到 `deadLingerSeconds` 之间 scale 线性到 0
- 红闪：`setColorAt(slot, nowMs < flashedUntil ? FLASH : base)`
- 每帧零分配（模块级临时矩阵/四元数/向量）

- [ ] **Step 4: 五处接线**

`entity-types.js` 的 `WEAPON_HITTABLE_TYPES` 加 `'passive'`。`game.js` 五处：
1. `damageEntity` 加 `passive` 分支 → `this.passives.damage(...)`
2. `knockbackEntity` 加 `passive` 分支
3. `_onEntityDeath` 加 `passive` 分支（碎块爆散，色取 species 主色；锚点 = 脚底 + height/2）
4. `_damageEntitiesInRadius` 的 group 列表加 passives
5. `_runTurretAi` 的 `targets` 加 passives

⚠️ **五处缺一处就是静默失效**（`entity-types.js` 注释记着三份清单的实测教训，实际是五处）。

- [ ] **Step 5: 跑测试确认通过**

Run: `npx playwright test tests/passive-mobs.spec.mjs`
Expected: PASS

- [ ] **Step 6: 负向验证（两条）**

ⓐ 从 `_damageEntitiesInRadius` 删掉 passives → 断言 ① 的 TNT 路径 **必须 FAIL**。ⓑ 把缩零改成恒定 scale → 断言 ④ **必须 FAIL**。`cp` 还原。

- [ ] **Step 7: 跑容量门 + Commit**

Run: `npx playwright test tests/m3-fullscene.spec.mjs`
Expected: PASS（新 InstancedMesh 池不进 BatchedMesh 三通道，但 draw call 会变，bench 要重测）

```bash
git add src/render/passive-geometry.js src/render/passive-renderer.js src/entities/entity-types.js src/core/game.js tests/passive-mobs.spec.mjs
git commit -m "feat: 被动生物渲染与四条伤害路径接线（倒地+缩零+红闪+爆散）"
```

---

## Task 5: 苦力怕

**Files:**
- Create: `src/entities/creeper/creeper-config.js` / `creeper-system.js`
- Create: `src/render/creeper-renderer.js`
- Create: `src/tests/test-creeper.js` / `tests/creeper.spec.mjs`
- Modify: `src/entities/entity-types.js` / `src/core/game.js` / `tools/test-tiers.mjs` / `src/tests/index.html`

**Interfaces:**
- Consumes: Task 4 的渲染手法；既有 `game.explodeTnt` 的爆炸入口与去重集合
- Produces: `CREEPER` 常量 · `creeperDefinition` · `class CreeperService`（形状同 `PassiveService`，多 `fuse` / `swell` state）· `class CreeperRenderer`

- [ ] **Step 1: 写失败测试**

`src/tests/test-creeper.js`（Tier 1）：

```js
// ① 引信：距玩家 < 2.6 格时 fuse 递增，>= 30 tick（1.5s）时自爆
// ② 离开距离：> 2.6 格时 fuse 每 tick 减 2（不是清零）
// ③ swell = fuse / 30，∈ [0,1]
// ④ 引信期间移动速度 = 0（站定膨胀）
// ⑤ 自爆走既有爆炸入口（Review Focus 5）：断言 game.explodeTnt 或等价入口被调用，
//    且苦力怕自身不留尸（上游 e.kill = true）
// ⑥ 白天不燃烧（苦力怕与丧尸不同，上游 burns 只在 zombie）
// ⑦ 上限：敌对计数与丧尸共享还是独立 —— 按 config 声明断言
```

`tests/creeper.spec.mjs`（Tier 4）：

```js
// ⑧ 膨胀可见：fuse 推进时实例矩阵 scale 单调增（1 → 1.12），读 getMatrixAt 不看像素
// ⑨ 视觉引信：进入引信时 swell 从 0 开始单调增
//    （嘶嘶声本轮不做：assets/sounds/ 无该类素材，用户裁定音效不烘焙）
// ⑩ 闪白：引信期按 (fuse & 4) 交替 setColorAt 白/基色
// ⑪ 爆炸对玩家与实体都造成伤害（走既有 _damageEntitiesInRadius）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-creeper.js`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 config / definition / Service**

常量（上游标定）：`width: 0.3` · `height: 1.6` · `health: 20` · `speed: 2.4` · `fuseTicks: 30` · `fuseTriggerDist: 2.6` · `fuseDecayPerTick: 2` · `swellScale: 0.12` · `explosionPower: 3`。

⚠️ **爆炸半径与既有 TNT 的关系要实测**：本仓 `explosion.js` 是固定 3×3×3 破坏 + 5×5×5 连锁，上游 creeper power=3 略小于 TNT power=4。**先复用既有 TNT 爆炸口径**（最省），若用户实玩觉得太大再单独标定。这是我的决定。

- [ ] **Step 4: 实现渲染器**

照 Task 4 手法。膨胀 = 逐实例 scale `1 + swell * 0.12 + sin(age) * swell * 0.05`（上游 `swellS`）。闪白按 `(fuse & 4)`。

⚠️ **膨胀与死亡缩零共用 scale 通道**：必须分清状态优先级 —— `dead` 时走缩零，忽略 swell（否则死了还在膨胀）。

- [ ] **Step 5: 接线（同 Task 4 五处）+ 音效**

`WEAPON_HITTABLE_TYPES` 加 `'creeper'`；`game.js` 五处。

**音效（已实测查清，不要再查）**：
- 爆炸：`assets/sounds/explosion.mp3` **已有**，直接复用既有 `explosion` id。
- 嘶嘶：`assets/sounds/` 里 **无** hiss/fuse/creeper 类素材（实测 grep 零命中）。按用户「音效不烘焙、优先用现成文件」的裁定，**本 Task 不做嘶嘶声**，只保留视觉引信（膨胀 + 闪白）。若用户后续提供素材文件，只需在 `audio-config.js` 加一行指向它。
- ⇒ Step 1 的断言 ⑨（嘶嘶音）**删掉**，换成「进入引信时 swell 从 0 开始单调增」（视觉引信可听见的那一半本轮不做）。

- [ ] **Step 6: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-creeper.js`
Run: `npx playwright test tests/creeper.spec.mjs`
Expected: PASS

- [ ] **Step 7: 负向验证（三条）**

ⓐ 把 fuse 离开距离改成清零 → 断言 ② **必须 FAIL**。ⓑ 让 `dead` 时仍算 swell → 断言 ④（缩零）与 ⑧ 冲突，**必须 FAIL**。ⓒ 自爆改调底层爆炸函数绕过入口 → 断言 ⑤ **必须 FAIL**。`cp` 还原。

- [ ] **Step 8: 登记 + 门 + Commit**

Run: `npm run check`

```bash
git add src/entities/creeper/ src/render/creeper-renderer.js src/tests/test-creeper.js tests/creeper.spec.mjs src/entities/entity-types.js src/core/game.js src/render/audio-config.js tools/test-tiers.mjs src/tests/index.html
git commit -m "feat: 苦力怕（嘶嘶/膨胀/引信/自爆，走既有爆炸入口）"
```

---

## Task 6: 性能与收尾门

**Files:**
- Modify: `src/tests/test-passive.js`（加性能断言）
- Test: 既有 bench 与容量门

- [ ] **Step 1: 写性能断言**

```js
// ① 22 只生物（10 被动 + 12 敌对）物理 p95 < 0.5ms/帧（实测 0.083ms）
// ② 支撑检查 1000 次编辑 p95 < 2ms
// ③ 空载 draw call == 基线（全部池 visible=false）
```

- [ ] **Step 2: 跑 Node 侧断言**

Run: `node tools/run-unit-node.mjs --only=test-passive.js,test-creeper.js,test-block-support.js`
Expected: PASS

- [ ] **Step 3: 跑消费方 spec**

Run: `npx playwright test tests/passive-mobs.spec.mjs tests/creeper.spec.mjs tests/weapons.spec.mjs tests/turrets.spec.mjs`
Expected: PASS（后两个消费 `WEAPON_HITTABLE_TYPES` 与炮塔 targets）

- [ ] **Step 4: 跑 bench 回归**

用 `run_in_background`：`npm run bench -- --check`
Expected: 退出码 0。draw call 是结构类指标（容差 2%），新池空载必须回到基线。

⚠️ worktree 里跑必须核端口归属。

- [ ] **Step 5: Commit**

```bash
git add src/tests/test-passive.js
git commit -m "test: 生物与支撑检查的性能收尾门"
```

---

## 批次二完成判据

- `npm run check` 通过
- `node tools/run-unit-node.mjs --only=test-block-support.js,test-passive.js,test-creeper.js` 全绿
- `npx playwright test tests/passive-mobs.spec.mjs tests/creeper.spec.mjs tests/weapons.spec.mjs tests/turrets.spec.mjs tests/m3-fullscene.spec.mjs` 全绿
- `npm run bench -- --check` 退出码 0
- 游戏里：挖掉支撑墙火把会掉 · 白天草地上有猪牛羊走动 · 打它们会红闪+逃跑+弹数字 · 打死会倒地缩小并爆散 · 苦力怕靠近会膨胀闪白并炸（无嘶嘶声，见 Task 5）
- **所有负向验证都确认真 FAIL 过**（Task 1×2 / Task 2×3 / Task 3×2 / Task 4×2 / Task 5×3，共 12 条）

## 未做的（明确不在本批）

- 掉落物实体（猪牛羊不掉肉/皮革/羊毛）—— 用户裁定只做方块本体，物品系统另立
- 光照驱动刷怪 —— 用户裁定不做
- 随机 tick（草蔓延/树苗成树/小麦生长）—— 未列入本次范围
- 农业玩法（锄地/播种/收获）—— 同上