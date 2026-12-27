# 开关引线：通电瞬间「模拟一次手臂击打」设计（2026-12-27）

## 背景与目标

用户需求：「引线一段如果相邻一些方块，方块的状态可以类似火药方块一样有开关状态，就都在引线对端的开关方块打开的时候，模拟一次手臂击打的动作。比如，如果引线一端是开关，一端挨着矿车，当开关打开的时候，矿车就相当于被徒手击打一次，击打一次之后矿车就会开始行驶。诸如此类的还有核弹方块等。」

经 `ask_user_question` 四条裁定：

1. **触发语义 = 只在通电瞬间一次（上升沿）**。断电不做任何事；反复拨动开关可再次触发。
2. **覆盖对象 = 矿车、核弹、门 / 活板门**（新增）；烟花方块保持现有**电平**语义、TNT 保持现有**上升沿**语义。
3. **不播第一人称挥臂动画** —— 只执行「徒手单击该对象」的结果（玩家可能在远处拨开关）。
4. **相邻判据 = 只认六邻引线**（与现有 TNT / 烟花末端完全一致）；开关自身不直接驱动对象。
5. **实现方案 = 方案 A**：扩展电网末端判据 + 上升沿「手臂击打」队列，由 `Game._updatePower()` 消费。

## 非目标

- 不改 `player.js` 的徒手单击交互（`_armTapInteract` / `_digInteract` / 优先级链 / 四挥拆除）—— 各动作已有唯一服务入口，本次直接调用同一批入口。
- 不改烟花方块（电平）与 TNT（上升沿）的既有语义。
- 不新增方块 / 贴图 / 烘焙产物。
- 不改 `nuke` 在 `WEAPON_ONLY_IMMUNE` 的既有口径。

## 现状（调研结论）

- 末端判据唯一权威：`src/voxel/power-network.js` 的 `isDrivenTarget(name)` → `'level'`（`firework_block`）| `'edge'`（`tnt`）| `null`。`computeNetwork` 在引线六邻收集 `targets: {x,y,z,kind,powered,adj}`。
- 结算唯一入口：`src/core/power-system.js` 的 `_applyNetwork(net)`；`_lastPowered: Map<cellKey, boolean>` 做上升沿记忆（**加载首次无记忆项时只记状态不触发**，防读档误炸 TNT）。
- `PowerSystem._isRelevant(id)` / `_changeMatters(c)` / `scanColumnInputs(column)` 都以 `isDrivenTarget(name) !== null` 判「电力相关方块」。
- `Game._updatePower()`（`src/core/game/nuke-fx.js`）每帧 `power.resolveDirty()` 后消费 `power.pendingTntDetonations` → `explodeTnt(...)`。
- 徒手单击对应的服务入口：矿车 `minecarts.activate(id, false)`（`MinecartService.carAt(x,y,z)` 按格位查实体）；核弹 `game.igniteNuke(x,y,z)`（`NukeSystem.ignite` 内去重）；门 `toggleDoor(world, registry, editor, x,y,z)`（`voxel/door-state.js`，两格高平开门经 `doorTogglePlan` 联动）。
- 会翻的既有断言：`src/tests/test-nuke.js` 的 `power-network: nuke 不是受驱动末端（isDrivenTarget("nuke") === null）`；`src/tests/test-power-network.js` 的 `isDrivenTarget` 用例。

## 设计

### 1. 末端判据（`src/voxel/power-network.js`）

`isDrivenTarget` 签名由 `(name)` 改为 `(id, registry)`（同构层，registry 已在手边）：

| 方块 | 判据 | kind | 语义 |
|---|---|---|---|
| `firework_block` | 名字 | `'level'` | 既有：通电开 / 断电关 |
| `tnt` | 名字 | `'edge'` | 既有：上升沿入队 `pendingTntDetonations` |
| `nuke`（`NUKE_BLOCK_NAME`） | 名字 | `'arm'` | 上升沿入队 `pendingArmHits`（方形） |
| 门 / 活板门 | `isDoorBlock(id, registry)`（按 `geometry`，13 种，不按名字白名单） | `'arm'` | 同上 |

- `'arm'` 类末端的 `targets[]` 项形如 `{x,y,z,kind:'arm',powered,adj}`；门的两格高上下半在六邻收集里天然是两条 target，需按门联动去重（见 §3）。
- `computeNetwork` 里 `isDrivenTarget(registry.nameOf(id))` → `isDrivenTarget(id, registry)`。
- **引入 `power-network.js` → `door-state.js` / `nuke.js` 的同层 import**（都在 `src/voxel/`，同构、无 three / 无 DOM；`check:arch` 依赖方向不受影响）。

### 2. 相邻判据与矿车实体

矿车是**实体**不是方块，`computeNetwork`（同构纯函数）读不到实体表。做法：`PowerSystem` 构造时接收可选注入

```
getCartIdAt: (x, y, z) => id | null     // Game 注入 (x,y,z) => this.minecarts?.carAt(x,y,z)?.id ?? null
```

`_applyNetwork` 对每条通电引线格 `(wx,wy,wz)` 查**六邻** `getCartIdAt`（含上下）。候选格必须 **只认六邻引线**：即只有作为「网络内通电引线六邻」的格才查车。去重 `armHitKeys`：同格同车只排一次（同引线网格邻多格）。

⚠️ 不做「六邻开关」分支（用户裁定 4）。

### 3. 上升沿记忆与去重（`src/core/power-system.js`）

`_lastPowered` 的键目前是末端格键。`'arm'` 类沿用同一机制：

- **方块型 arm 末端**（nuke / 门）：键 = `x,y,z`（门）或 `x,y,z`（nuke）；`_lastPowered.has(tk)` 有记忆才判上升沿；`tp && !was` 入队。
- **门去重**：一扇 2 格高平开门上下两截各是 `'arm'` 末端，`toggleDoor` 已自带 `doorTogglePlan` 联动；若两截同帧各排一次会切换两次 = 回到原状（净零）。做法：入队前按 `doorTogglePlan` 的格子集合归一到「该扇门的最底格」作键；或 `pendingArmHits` 消费时对 `doorTogglePlan.cells` 的已处理格集合去重。**选择**：在 `_applyNetwork` 收尾统一去重 —— `pendingArmHits` 队列项形状 `{kind:'nuke'|'door'|'minecart', ...}`；方块型（nuke / door）用 `_lastPowered` 各自的键判上升沿后用 `doorTogglePlan` 规范化目标格再入队（`pendingArmHitKeys` Set 去重）。
- **矿车型 arm 末端**：不在方块六邻，是「通电引线格六邻」查到的车 id。记忆键用 `cart:<id>`（车 id 稳定），值 = 该车是否已被通电网络触达。去重：同一次结算里同一车只入队一次；上升沿判据 = `!was && powered`（首次无记忆只记不触发，与 TNT 同口径，避免读档瞬间车自己跑起来）。
- **首次结算（无记忆项）只记状态不触发** —— 覆盖矿车（读档时停在通电引线旁的车不自行发车）、门、核弹（读档不误点燃）。

### 4. 消费（`src/core/game/nuke-fx.js` 的 `_updatePower`）

```
this.power.resolveDirty();
... pendingTntDetonations → explodeTnt ...
for (const hit of this.power.pendingArmHits) {
  if (hit.kind === 'minecart') this.minecarts?.activate(hit.id, false);
  else if (hit.kind === 'nuke') this.igniteNuke(hit.x, hit.y, hit.z);
  else if (hit.kind === 'door') toggleDoor(this.world, this.registry, this.editor, hit.x, hit.y, hit.z);
}
this.power.pendingArmHits.length = 0;
```

- 门走 `voxel/door-state.js` 的 `toggleDoor`（与 `player.js` 同一入口，两格联动自带）；`core/game` 已在用 `this.editor`。
- 核弹走已有 `this.igniteNuke()`（薄路由，去重权威在 `NukeSystem.ignite`）。
- 矿车走 `this.minecarts.activate(id, false)`（与徒手单击同口径：无邻轨自然返回 false 拒绝）。
- **不播挥臂**（`viewArm.swing()` 不调）。

### 5. 装配（`src/core/game/init-fx.js`）

`new PowerSystem({...})` 增注入 `getCartIdAt: (x,y,z) => this.minecarts?.carAt(x,y,z)?.id ?? null`。

**装配顺序（已核实）**：`Game.start()` 的顺序是 `_initWorldStream` → `_initEntityServices`（`init-world.js:478` 创建 `this.minecarts`）→ `_initFxPools`（`init-fx.js:90` 创建 `PowerSystem`）⇒ 构造 `PowerSystem` 时 `this.minecarts` 已存在。仍用闭包延迟读 + `?? null`（首次 `resolveDirty` 在 column ready 时，远晚于装配）。

### 6. 会翻的既有测试

- `src/tests/test-power-network.js`：`isDrivenTarget` 用例改为传 `(id, registry)`；补 `nuke → 'arm'`、`oak_door → 'arm'`、`iron_trapdoor → 'arm'`、`stone → null`。
- `src/tests/test-nuke.js:242`：由「nuke 不接电网」改为「nuke 接电网为 `'arm'` 末端」。

### 7. 新增测试（最小充分集）

- `test-power-network.js`：`computeNetwork` 在引线六邻收集 `nuke` / 门为 `'arm'` 末端；门上下两格各为一条 target。
- `test-power-system.js`：
  - 核弹：首次结算不点燃；断→通入队一次，再 resolve 不入队；断→通→断→通第二次入队。
  - 门：断→通入队一次且**一扇两格门只入队一次**（去重）；再次通电第二次触发。
  - 矿车（注入 `getCartIdAt` 假实现）：上升沿触发一次 `activate(id,false)`；首次结算不触发；断电不触发；同车邻多条通电引线只排一次。
  - `pendingArmHits` 消费（`Game._updatePower` 壳）：`activate` / `igniteNuke` / `toggleDoor` 三路由；清空队列。
- `src/tests/test-nuke.js:242` 改「nuke 不接电网」为「`'arm'` 末端」。
- `tests/nuke.spec.mjs:310`（**计划落地时自审发现的遗漏**）：旧断言「引线开关不点燃 nuke（核弹不接电网）」把 
  新行为反转 ⇒ 改为「引线开关点燃 nuke（核弹是 arm 末端）」，且改为等 `_updatePower` 消费后
  （`waitForFunction(fuses >= 1)`）再断言（原实现同帧同步读 `fuses` 会成为假绿）。
- 回归：`node tools/run-unit-node.mjs --only=test-power-network.js,test-power-system.js,test-power-wiring.js,test-nuke.js,test-door-state.js`；`npm run check`。

## 待确认（无阻塞，按默认）

- 门的 `pendingArmHits` 规范化用 `doorTogglePlan.cells` 中的**最底格**作 `_lastPowered` 键（上下两截共享同一记忆项）。
- 矿车记忆键用 `cart:<id>`；车被拾取 / 销毁后记忆项残留（Map 很小，可随网络重建清理；首版不专门 GC —— 可在 `_applyNetwork` 后按当前 `getCartIdAt` 结果保留集合清理）。
