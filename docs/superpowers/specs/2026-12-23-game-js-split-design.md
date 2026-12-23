# game.js 拆分设计稿（纯架构搬移）

日期：2026-12-23
状态：**v4 —— 已可执行**（三轮审核结论全部落地；基线已刷新到 `3190945`，所有数字在该 HEAD 影子树实测得出）
分支：未切分支（待批准后实施）

---

## 0. 基线与前置条件（**先读这一节，第 0 步有破坏性风险**）

**基线 = `3190945`（`feat(frost-dart): 战锤长按蓄力大招「飞冰」`）的 `src/core/game.js`，6922 行 / 174 个类成员。**
本文全部行号、方法数、指纹口径都锚在这个基线上，**已实测复核**。

☠️ **不得 `git stash` / `git add -A`。** 本仓多会话并发，`git stash` 与整目录暂存**不区分作者**，
会把对方正在做的工作一起卷走（AGENTS.md 与既有三次实测损害）。

**当前状态（v4 实测）**：frost-dart Epic **已提交**（`3190945`），`src/core/game.js` 工作区与 HEAD
**逐字节一致**（`git diff` 为空）⇒ **可以直接在当前工作区实施**，无需 stash、无需 worktree。
实施前仍要 `git status --porcelain` 确认：若届时又出现别人的 `game.js` 改动，回到下面三选一。

**第 0 步（三选一，按优先级）：**

1. ~~等并发会话提交~~ **已完成**：frost-dart 已进 `3190945`，本文行号已按该 HEAD 全量重测。
   若实施前 HEAD 又变，重跑 §6.1 指纹脚本拿新 `count`，并用附录 E 的测量脚本重新导出行号表。
   ℹ️ **新 HEAD 只多 3 个方法，不改文件拆分结构** ⇒ §2.4 的 `readGameSource` 清单仍是 14 项
   （`game.js` + 9 领域 + 4 init），**不需要改**；但 3 个新方法要归进 `bosses` 组，
   `game-surface-fingerprint` 基线会在新 HEAD 上变成 173 个。
2. **在隔离 worktree 里基于当前 HEAD 实施**（`worktree` 工具，先于任何读写调用）。
   ⚠️ 此时 `npm run bench` **必须跳过或改端口** —— bench 端口硬编码 8081 且复用已有服务，
   在 worktree 里跑会静默对着主仓代码测（见 §6.2）。
3. 若用户明确要求就在当前工作区做：**只 `git add` 自己的具体路径**，混有他人 hunk 的文件用
   `git add -p` 逐块选；**永不 stash、永不 `add -A`**。

**本文行号一律指 `3190945`。** 若 HEAD 再变，用附录 E 的测量脚本重新导出行号表，不要照抄本文数字。

---

## 1. 目标与非目标

**要**：把 `src/core/game.js`（6922 行）拆成 13 个 `src/core/game/*.js` + 一个 ≈1080 行的
`game.js`，**只做方法体逐字搬移**。

**不要**（用户裁定的三条硬约束，优先级最高）：
1. **不影响性能 / FPS** —— 不新增每帧调用、不改实例形状（hidden class）、不改 GC 行为。
2. **不影响现有功能** —— 公开方法名、签名、返回语义、`this` 字段名与形状、**原型属性描述符**
   全部保持不变；调用顺序逐字不变。
3. **只调架构** —— 不顺手改名、不改逻辑、不重构渲染层、不引入新抽象层（不写基类、不写 DI
   容器、不做帧步骤表）。

**不是**这次要解决的：`check-architecture.mjs` 的深层 import 门禁漏洞、渲染层特效基类、
`check-data.mjs` 拆分。

---

## 2. 方案选型与硬约束

### 2.1 硬约束（HEAD 实测）

| 约束 | 实测证据 | 结论 |
|---|---|---|
| `window.__MC_GAME__` 是测试面 | **148 个非 tmp spec**；**111/148** 个直接调用可搬方法（debug 66 / toggles 60 / teleport 28 / frame-hud 19 / combat 17 / nests 15 / storm 12 / bosses 10 / nuke 1，去重后 111） | 方法名、`_` 字段名一个字都不能改 |
| 外部模块也吃 `game` | `src/ui/*.js` **10 个**构造器接 `game`；全 `src`（除 game.js）裸 `game.<name>` 去重 **117 个** | `Game` 是共享协作对象，不能变成「只转发」的壳 |
| 12 个单测用 `Object.create(Game.prototype)` 造壳 | `test-nuke-wiring` `test-firework-wiring` `test-spike-fx` `test-flame-sigil` `test-tnt-chain` `test-passive-touch` `test-arm-punch` `test-power-wiring` `test-boss-hint` `test-boss-hit-sound` `test-fire-ring` `test-turret-muzzle-fx`（与全仓 grep 结果逐个一致） | 被调方法必须留在 `Game.prototype` 上。**审核在影子树真搬 6 个方法后实跑：9 个 Node 可跑的造壳文件 189 例全绿、零改动** |
| 造壳覆盖面只有 **21/153** 个可搬方法 | teleport / storm-reflect / frame-hud / toggles / debug **五组一个造壳用例都没有** | 「造壳零改动」是**弱证据**；主判据必须是 §6.1 的体指纹 |
| **4 个单测读 `game.js` 源码文本做断言** | 见 §2.4 表 | **必须同步改这 4 处「读哪些文件」**（断言一字不改），属本次范围 |
| 没有 `instanceof Game`，也没有代码枚举 `game` | 全仓 grep 0 命中（`Object.keys(game)` / `for..in game` / `getOwnPropertyNames(game)` / `JSON.stringify(game)` / `{...game}` / `setPrototypeOf` / `extends Game`） | 不破坏功能 —— **但 `Object.assign` 会改原型可枚举性**，见 §2.2 |
| 动态服务字段访问 | `game.js:4761` `this[slotDef.service]`、`test-boss-hint.js:117` `game[s.service]`（`dragons`/`guardians`/`ignises`） | 这些是 `start()` 里赋的**实例字段**，不是方法 —— 原样保留 |
| 174 个成员名无重复、无实例字段遮蔽方法名 | AST 核对：0 重复、0 处 `this.<方法名> =` | 混入不会与实例字段冲突 |

### 2.2 方案 A（采纳）：原型混入 + **保留描述符**

方法按领域搬到 `src/core/game/*.js`，每个文件导出一个**纯方法对象**（键=方法名，值=函数），
`game.js` 末尾混入 `Game.prototype`。

☠️ **混入必须用 `Object.defineProperty` 循环，不得用 `Object.assign`**（两条实测理由）：

- `Object.assign` 把方法变 **enumerable**（类体方法默认 `enumerable:false`）。实测：
  `Object.keys(Game.prototype)` 0→153、`for..in` 壳实例 1→154。本仓当前无消费方，
  但**改了描述符就违背「不影响现有功能」的字面要求**，且 §6.1 指纹会抓到（负向 N4 实跑真红）。
- `Object.assign` 会**求值源对象的 getter** —— `get uiModal()` 在 `Game.prototype` 上取不到
  `_modals` ⇒ **模块加载即 `TypeError`**（实测复现）。

**混入辅助函数（放 `game.js` 末尾，12 行；审核已在影子树实跑验证描述符逐位复刻类体、
拒 getter 且在写入前抛错无部分残留）：**

```js
function mixinClassMethods(target, methods) {
  for (const key of Object.getOwnPropertyNames(methods)) {
    const d = Object.getOwnPropertyDescriptor(methods, key);
    if (d.get || d.set) throw new Error(`mixin 不允许 getter/setter：${key}`);
    Object.defineProperty(target, key, {
      value: d.value, writable: true, enumerable: false, configurable: true,
    });
  }
}
```

**为什么不是方案 B（类组合/委托）**：方法体里的 `this` 要逐处改成 `this._svc.xxx`；12 个造壳
单测全部要改造；每帧多一层转调。方案 A 逐字搬移、造壳零改动、无间接层。

### 2.3 否决的其他形状

- **帧步骤表 `FRAME_STEPS`**：帧循环实测 **102 次调用**（25 次 `this.x()` + 77 次 `this.svc.y()`）、
  **45 行**顺序约束注释。改循环 = 行为可观察变化，超出范围。**本次不碰帧循环。**
- **把字段搬到领域对象**（`this.teleport = new TeleportController(this)`）：造壳会缺字段 → TypeError。**不做**。
- **拆成继承链**：改原型链深度。**不做**。

### 2.4 ☠️ 4 个源码文本断言的配套改法（**本次范围，不是可省项**）

既有 5 个单测读 `core/game.js` 的**源码文本**做正则/位置断言。拆分后锚点会散落到别的文件。
审核在影子树**真改了 4 个文件并两侧实跑**：Node 125 例全绿、浏览器 120 例全绿。

| 单测:行 | 断言锚点 | 拆分后锚点落在 | 要不要改 |
|---|---|---|---|
| `test-enclave-minimap.js:78` | `/biomeAt\(x, z\) \{[\s\S]*?\n  \}/` + 体内 `inEnclaveRadius` 先于 `nativeBiomeOf` | `game/teleport.js` | **改**（该文件只在 Node 跑，`index.html:52` 刻意未注册） |
| `test-puddle-reflect.js:121` | `beginReflectGuard()`→`endReflectGuard()` 窗口内须有替身/`finally`/`needsUpdate` | `game/storm-reflect.js` | **改** |
| `test-puddle-reflect.js:242` | `setPuddleRelief(v) {` 等 3 个 setter 正则 | `game/storm-reflect.js` | **改**（同文件第二处） |
| `test-enclave-mask.js:141` | `setEnclaveCircle` 后 220 字符内须含 `shore` | `game/init-fx.js`（D2 段） | **改**，且**第 136 行的无条件 `await import('node:fs')` 也要一起改**（见下） |
| `test-enemy-arrows.js:359` | `new EnemyArrows(` + `matrixWorldInverse` + update 在 render 之后 | `game/init-player.js`（F2 段） | **改** |
| `test-storm-lance.js:936` | `this.camera.quaternion` | **帧循环留在 `game.js`**（2259/2263/2380/2394/2399） | **不改**（实测拆分后仍 PASS） |

☠️ **`test-enclave-mask.js` 在 HEAD 的浏览器侧已经是红的**（既有缺陷，与拆分无关）：
第 136 行无条件 `await import('node:fs')` ⇒ 浏览器 reject。真浏览器探针实测
`only=test-enclave-mask.js` → **10 例 9 过 1 红**，错误
`TypeError: Failed to fetch dynamically imported module: node:fs`。
该文件在 `UNIT_LIGHT_BROWSER` 里且已在 `index.html:44` 注册 ⇒ **`unit-fast` / `harness`
（core 档）当前就红**。本次改 `readGameSource` 会顺带修好它（实测改后浏览器 120 例全绿）。
**必须把第 136 行的 `fs` 获取也换成条件式**，只改第 141 行是不够的。

**新增 helper `src/tests/read-game-source.js`**（文件名不以 `test-` 开头 ⇒ 不进 `check:data`
的测试注册门、不进分档清单）。审核已写出并在影子树验证：

```js
const GAME_SOURCE_FILES = Object.freeze([
  '../core/game.js',            // ☠️ 必须第一，见下
  '../core/game/bosses.js',
  '../core/game/combat.js',
  '../core/game/teleport.js',
  '../core/game/nests-turrets.js',
  '../core/game/storm-reflect.js',
  '../core/game/frame-hud.js',
  '../core/game/nuke-fx.js',
  '../core/game/toggles.js',
  '../core/game/debug.js',
  '../core/game/init-render.js',
  '../core/game/init-world.js',
  '../core/game/init-fx.js',
  '../core/game/init-player.js',
]);
```

三条硬口径（每条都有实测依据）：

1. ☠️ **`game.js` 必须排第一。** `test-enemy-arrows` 的
   `src.includes('matrixWorldInverse', ctor)` 是「ctor 之后还要出现该字样」的位置判据。
   init 文件排前面时，帧循环注释里的 `camera.matrixWorldInverse`（2429/2433）会落在
   ctor 之后 ⇒ **即使注入的 cameraSpaceFn 根本没用该矩阵也 PASS**（实测复现的假绿）。
2. ☠️ **清单必须含 4 个 `init-*.js`。** 只列 9 个领域文件时实测 3 条断言 FAIL
   （`enclave-mask shore`、`enemy-arrows ctor`、`enemy-arrows mwi`）；补进 init 文件后 8 条全 PASS。
3. ☠️ **两侧都能跑**：Node 走 `node:fs`（**必须先 `existsSync` 判存在** —— `readFileSync`
   对缺失文件抛 ENOENT 而不是返回空串，实测踩过）、浏览器走 `fetch`。
   不得无条件 `import('node:fs')`。

**完整性门**：`readGameSource()` 默认对「清单里读不到内容」的文件**硬抛错**（少读一个文件会让
断言静默失效）。**拆分尚未落地的阶段**传 `{ allowMissing: true }` 只拼已存在的文件 ——
审核实测：未拆分时 `readGameSource({allowMissing:true})` 的拼接结果与 `game.js` 原文
**逐字节相同**，8 条断言全 PASS ⇒ **「改判据先行」这一步是安全的**。
拆分收尾时把 4 处调用改回无参 `readGameSource()`，让完整性门生效。

**已知弱点（既有，不在本次修）**：`matrixWorldInverse` 那条是全文位置判据，注释即可满足 ——
审核注入「arrowVec 回调改用 `matrixWorld`」后**仍 PASS**，且**原 `readSource` 单文件读法表现
相同**（都假绿）⇒ `readGameSource` 未削弱判别力，弱点是既有断言的。本次只搬路径，不动断言。
（另两条断言有真判别力：注入「删 `shore`」/「破坏 `beginReflectMaterialSwap()` 调用」，实测各自真红。）

---

## 3. 拆分表（`3190945` 6922 行实测，13 个新文件）

**结构**：import 区 **1–222 行（183 条声明）**；头部 helper 区 **223–330 行（108 行，其中代码 26 行）**；
类体 **331–6922 行（6592 行）**。类成员 **174 个 = 163 方法 + 10 getter + 1 constructor**。
`async start()` **452–2443（1992 行）**、`constructor` 92 行、`dispose` 99 行、`teleportTo*` **17 个**。

**留 21 个（11 方法 + 10 getter），搬 153 个。** 下表「行数」= 方法体 + 附着 JSDoc/空行；
「文件≈」= 行数 + 该组需要的 import 条数 + 4 行脚手架（实测估算）。

### 3.1 领域文件（9 个，153 个方法）

| 文件 | 方法数 | 行数(含JSDoc) | 纯体 | import | 文件≈ | 搬移单元行区间（HEAD，JSDoc+体） |
|---|---:|---:|---:|---:|---:|---|
| `game/bosses.js` | 23 | 882 | 606 | 44 | 930 | 4728-4807, 4999-5308, 5557-5696, 6157-6443, 6558-6603, 6665-6683 |
| `game/combat.js` | 10 | 717 | 448 | 38 | 759 | 4304-4727, 4808-4998, 5309-5355, 6444-6498 |
| `game/teleport.js` | 25 | 595 | 253 | 25 | 624 | 3131-3725 |
| `game/nests-turrets.js` | 26 | 535 | 338 | 17 | 556 | 5697-5714, 5731-5735, 5783-6156, 6684-6821 |
| `game/storm-reflect.js` | 20 | 498 | 339 | 22 | 524 | 2827-3066, 3947-4044, 4048-4207 |
| `game/frame-hud.js` | 18 | 415 | 177 | 17 | 436 | 2502-2529, 2562-2628, 2658-2685, 2743-2826, 4208-4287, 5549-5556, 6499-6557, 6604-6664 |
| `game/nuke-fx.js` | 9 | 193 | 99 | 8 | 205 | 5356-5548 |
| `game/toggles.js` | 16 | 198 | 59 | 1 | 203 | 2530-2558, 2629-2642, 2688-2702, 3067-3084, 3088-3110, 3114-3127, 3726-3751, 4292-4300, 5715-5730, 5736-5769 |
| `game/debug.js` | 6 | 73 | 48 | 0 | 77 | 2686-2687, 3892-3946, 4301-4303, 5770-5782 |
| **合计** | **153** | **4106** | **2367** | — | **≈4314** | |

**组成员清单**（脚本核对：153 个可搬方法全部覆盖、无遗漏、无重复）：

- **bosses(23)**：`summonBoss` `_bossToast` `_syncBossAudio` `launchCinder` `_updateCinders`
  `_cinderBlast` `_consumeDragonFireRequests` `_consumeIgnisAttackRequests` `_consumeIgnisFxRequests`
  `_consumeSoldierShots` `_consumeGuardianAttackRequests` `_updateFireballs` `_updateProjectiles`
  `_stormLanceSweep` **`_frostDartSweep`** **`_onFrostDartImpact`** `_findSigilGroundY` `entityBodyCenter`
  `stormLanceDebugState` **`frostDartDebugState`** `cinderDebugState` `fireballsDebugState` `projectilesDebugState`
  （粗体三个是 `3190945` 新增的 frost-dart 方法，已在本基线内。）
- **combat(10)**：`damageEntity` `knockbackEntity` `touchPassive` `punchEntity` `_onEntityDeath`
  `_emitDamageNumber` `_damageEntitiesInRadius` `_damagePlayer` `explodeTnt` `_applyExplosion`
- **teleport(25)**：17 个 `teleportTo*` + `_teleportTo` `markPosition` `markedPosition`
  `_resolvePlayerStuck` `_savePlayerPos` `_maybeSavePlayerPos` `cityLayout` `biomeAt`
- **nests-turrets(26)**：`_createNestController` `_createNestControllers` `_destroyNestControllers`
  `_updateNestControllers` `_invalidateNest` `_fixRailShapesInColumn` `_fixPowerWireMasksInColumn`
  `_createTurretController` `_createTurretControllers` `_destroyTurretControllers`
  `_updateTurretControllers` `_runTurretAi` `_invalidateTurret` `placeTurret` `fireProjectile`
  `fireFireball` `_updateTntChain` `createPlayground` `closePlayground` `playgroundDebugState`
  `spawnZombieNearPlayer` `spawnSoldierNearPlayer` `spawnCreeperNearPlayer` `turretsDebugState`
  `soldiersDebugState` `tntChainDebugState`
- **storm-reflect(20)**：`setStormLighting` `_updateStorm` `_isOnRainWetGround`
  `_restoreWeatherBeforeStorm` `_syncStormAudio` `_maybeThunder` `_renderWaterReflection`
  + 13 个 `setReflect*` / `setPuddle*`
- **frame-hud(18)**：`_onResize` `_applyPixelRatio` `_rebuildRain` `rainParticleCount`
  `_rebuildAmbientFx` `pushModal` `popModal` `_updateSunPosition` `_updateCelestial` `hitstop`
  `shake` `_applyCarbineShake` `_updateCastleHeal` `isInCastleHealZone` `_updatePassives`
  `_creeperExplode` `_syncRainSound` `_carbineGroundAt`
- **nuke-fx(9)**：`igniteNuke` `_updateNuke` `_syncNukeFuseFlash` `_onNukeTick` `_detonateNuke`
  `_updateFireworks` `_onFireworkLaunch` `_onFireworkBurst` `_updatePower`
- **toggles(16)**：`setShadowsEnabled` `setFogColorEnabled` `setMusicEnabled` `setTntBlockDamage`
  `setPadControlsEnabled` `setGunBlockDamage` `selectWeapon` `selectPlaceable` `setAmbientFxEnabled`
  `setPixelRatioMode` `applyViewDistance` `setBlurQuality` `setVisualStyle` `setLightTuning`
  `resetLightTuning` `fireWeaponOnce`
- **debug(6)**：`memoryStats` `renderStats` `worldStats` `perfSnapshot` `audioDebugState` `weaponDebugState`

### 3.2 装配段文件（4 个，8 个新 `_initXxx` 方法）—— §4 拆 `start()` 的产物

| 文件 | 新方法 | 段 | 语句行数 | import | 文件≈ |
|---|---|---|---:|---:|---:|
| `game/init-render.js` | `_initRenderStack` | A | 343 | 19 | 371 |
| `game/init-world.js` | `_initWorldStream` `_initEntityServices` | B+C | 526 | 48 | 586 |
| `game/init-fx.js` | `_initFxPools` `_initSpecialSystems` | D1+D2 | 178 | 22 | 212 |
| `game/init-player.js` | `_initPlayerStart` `_initPlayerAndWeapons` `_initWeatherAndHud` | E+F1+F2 | 437 | 42 | 494 |
| **合计** | **8** | | **1484** | — | **≈1663** |

### 3.3 `game.js` 留下什么（≈1080 行）

| 内容 | 行数 |
|---|---:|
| 11 个方法（`constructor` 92 / `_waitForColumn` / `_waitForColumnOrTimeout` / `newWorld` / `clearSave` / `_discardEdits` / `exportProgress` / `importProgress` / `copyLightTuningText` / `dispose` 99）+ 10 getter，含 JSDoc | 491 |
| **帧循环**（1982–2442，内联留在 `start()` 里不拆） | 461 |
| `start()` 躯干（8 个 `await this._initXxx()` + 段间传值 + 注释） | ≈50 |
| import（实测只需 **18** 条：帧循环 + 10 个留下的方法所用） | 18 |
| 头部 helper `validPlayerPos` / `randomSeed` + JSDoc | ≈40 |
| `mixinClassMethods` + 13 次混入调用 | ≈12 |
| 类声明脚手架 | ≈6 |
| **合计** | **≈1078** |

**10 个 getter 全部留在类体**（`pixelRatio` `ambientFxEnabled` `uiModal` `lightTuningValues`
`lightTuningStyleKey` `shadowsEnabled` `fogColorEnabled` `musicEnabled` `stormLighting` `carbineFeel`）
—— ☠️ **getter 不得进混入对象**（§2.2 第二条：`Object.assign` 会求值它；即便用
`mixinClassMethods` 也会主动抛错）。

### 3.4 ☠️ 头部 helper 归属表（**阻断级：留错位置 = 必然 TDZ 崩溃**）

`SHALLOW_TARN_TELEPORT_OFFSET` 是**模块求值期计算**的常量
（`= BEACH_WIDTH + Math.round(SLOPE_WIDTH / 2)`），不是函数。若留在 `game.js` 而
`game/teleport.js` 反向 import 它 ⇒ **`ReferenceError: Cannot access ... before initialization`**
（审核最小复现，两种入口顺序各一例）。

| 头部定义（HEAD 搬移单元） | 消费方 | 归属 | 要跟着走的 import |
|---|---|---|---|
| `MARK_KEY`（223–231） | `markPosition` `markedPosition` | → `teleport.js` | — |
| `PLAYER_POS_SAVE_INTERVAL_MS`（232–241） | `_maybeSavePlayerPos` | → `teleport.js` | — |
| `PLAYER_POS_SAVE_MIN_MOVE`（242–243） | `_maybeSavePlayerPos` | → `teleport.js` | — |
| `TARN_TELEPORT_MARGIN`（299–306） | `teleportToTarnZone` | → `teleport.js` | — |
| `SHALLOW_TARN_TELEPORT_OFFSET`（307–315） | `teleportToShallowTarn` | → `teleport.js` | `BEACH_WIDTH` `SLOPE_WIDTH`（import@215） |
| `SHALLOW_TARN_SHORE_STEP`（316–323） | `teleportToShallowTarn` | → `teleport.js` | — |
| `SHALLOW_TARN_SHORE_PROBES`（324–324） | `teleportToShallowTarn` | → `teleport.js` | — |
| `entityBodyHalf`（261–298） | `entityBodyCenter` `_cinderBlast` | → `bosses.js` | `ZOMBIE`(107) `PASSIVE_SPECIES`/`PASSIVE_TYPE`(116) `CREEPER`/`CREEPER_TYPE`(120) `SOLDIER`/`SOLDIER_TYPE`(124) `IGNIS`/`IGNIS_TYPE`(145) `GUARDIAN`/`GUARDIAN_TYPE`(150) |
| `validPlayerPos`（244–260） | `start` | **留 `game.js`** | `WORLD_MIN_Y` `WORLD_MAX_Y`(220) |
| `randomSeed`（325–329，**导出**） | `start` `newWorld` | **留 `game.js`** | — |

**禁 `game/*.js` import `game.js`**（任何形式）。`randomSeed` 虽是 `export`，但全仓无外部
importer（实测），留在 `game.js` 安全。
`entityBodyHalf` 的 JSDoc 里「与 `validPlayerPos` 同处」这句搬移后变 stale，**一并改注释**。

### 3.5 跨文件兄弟调用（25 处，混入下全部照常工作）

原型混入后 `this.foo()` 仍命中同一个 `Game.prototype`，跨文件调用无需转发。实测 25 处：

```
toggles.setPixelRatioMode → frame-hud._applyPixelRatio / _rebuildRain / _rebuildAmbientFx
frame-hud._rebuildAmbientFx → toggles.setAmbientFxEnabled
storm-reflect._syncStormAudio → frame-hud._syncRainSound
combat._applyExplosion → nuke-fx.igniteNuke
bosses._stormLanceSweep / _frostDartSweep / _cinderBlast / _updateProjectiles → combat.damageEntity
bosses._consumeSoldierShots / _consumeIgnisAttackRequests / _consumeIgnisFxRequests / _consumeGuardianAttackRequests → combat._damagePlayer
bosses._updateFireballs → combat._applyExplosion
bosses._consumeDragonFireRequests → nests-turrets.fireFireball
nuke-fx._detonateNuke → combat._damagePlayer / combat.damageEntity / bosses.entityBodyCenter / frame-hud.shake
nuke-fx._updatePower → combat.explodeTnt
nests-turrets._updateTntChain → combat.explodeTnt
nests-turrets.spawnSoldierNearPlayer / spawnCreeperNearPlayer → bosses._bossToast
frame-hud._creeperExplode → combat._applyExplosion
```

**这张表是「分组可以任意切」的依据** —— 不需要为跨组调用做任何额外接线。

---

## 4. `start()` 拆段（`3190945` 行号，**已逐条验证零语句切断**）

`start()` **452–2443（1992 行）**，体内 **40 个 await**（分布在 30 条顶层语句里，其余在
`try`/`if` 内），**27 个局部变量**，**80 个内层闭包**，**254 条顶层语句**。

### 4.1 段边界（**语句边界，实测 straddle=0；段间空隙全是注释**）

| 段 | 行范围（体内语句） | 语句数 | await | 内容 | 新方法 | 落在 |
|---|---|---:|---:|---|---|---|
| A | **453–795** | 56 | 11 | renderer/tone/sky/fog/ocean/renderWorld/dayNight/shadow | `_initRenderStack` | `init-render.js` |
| B | **796–974** | 24 | 7 | 存档+seed+scheduler+editor+entities+column 回调 | `_initWorldStream` | `init-world.js` |
| C | **984–1330** | 55 | 14 | 实体服务（丧尸…炮塔/创造台） | `_initEntityServices` | `init-world.js` |
| D1 | **1337–1415** | 14 | 0 | TNT/核弹/烟花/开关/爆炸/裂痕/法阵/尖刺/火环/陨石 FX 池 | `_initFxPools` | `init-fx.js` |
| D2 | **1429–1527** | 20 | 4 | `blockColorResolver` + 命中特效 + 湖圆/飞地门控 + City 出生点 | `_initSpecialSystems` | `init-fx.js` |
| E | **1531–1629** | 27 | 3 | 出生位置/edit 预热/等列/武器视图/音频（含 carbineView/carbineFx） | `_initPlayerStart` | `init-player.js` |
| F1 | **1638–1813** | 14 | 0 | `new Player` + 武器运行时 + 落叶/萤火虫 + 实体查询注入 | `_initPlayerAndWeapons` | `init-player.js` |
| F2 | **1819–1980** | 43 | 1 | 天气/雨 + 全部 HUD/面板/准心/小地图/pad + 设置应用 + 三个 window 监听 | `_initWeatherAndHud` | `init-player.js` |
| G | **1982–2442** | 1 | 0 | **帧循环**（`setAnimationLoop` 回调，461 行） | **不拆，内联留在 `start()`** | `game.js` |

**段间空隙（纯注释，随相邻段一起搬或留在 `start()` 均可）**：
B→C 975–983｜C→D1 1331–1336｜D1→D2 1416–1428｜D2→E 1528–1530｜E→F1 1630–1637｜F1→F2 1814–1818｜F2→G 1981。
（A→B 无空隙：795 与 796 相邻。）

☠️ **254 条语句全部被上表覆盖、零遗漏零重叠**（1524 行有两条同行语句，故按区间去重后计 253）。
**E 段必须含到 1629**（`carbineView` 1619 与 `carbineFx` 1620–1629 属武器/音频装配）；
**F1 段必须含到 1813**（`setEntityQuery` 跨 1793–1813，切在 1798 会腰斩它）。

☠️ **历史教训（两轮都踩过）**：v2 稿的 1527/1531/1638/1982 切断语句；v3 稿沿用旧 HEAD 行号后
在新 HEAD 上又有 5 段切断（C/D1/F1/F2/G）。上表是在 `3190945` 上**用 AST 逐条验证 straddle=0**
的结果。搬移脚本必须按**语句边界**切，不得按注释行号切；HEAD 一变必须重跑附录 E 的测量脚本。

☠️ **A 段开头的顺序是载荷性的，不得重排**：`start()` 的 453/458/459 是「`renderer.setSize` →
`_applyPixelRatio(this.settings.pixelRatio)` → `await renderer.init()`」这个**固定顺序**
（`_applyPixelRatio` 不调 `setPixelRatioMode`，因为那时 `rain`/`scene` 还没创建——注释里写明了）。
拆成 `_initRenderStack()` 后这三句**逐字原序搬进去**，不得为了「看起来更像初始化」而把
`renderer.init()` 提到 `_applyPixelRatio` 前面。

### 4.2 跨段局部变量（实测 **7 个**，全部用返回值传递）

| 变量 | 声明 | 消费 | 传递方式 |
|---|---|---|---|
| `atlasMeta` | A@496（`const`） | B（`scheduler._atlasMeta`） | `_initRenderStack()` 返回 |
| `hadMeta` | B@839（`const`） | D2（`saveMeta` 门控） | `_initWorldStream()` 返回 |
| `resumedPos` | B@849（`const`） | E（edit 预热 / 出生回落） | `_initWorldStream()` 返回 |
| `blockColorResolver` | D2@1429（`let`，try 内 1431 赋值，catch 兜底 null） | F1（落叶/萤火虫取色） | `_initSpecialSystems()` 返回（**null 兜底必须保留**） |
| `startX` | E@1531（`let`，1565 catch 内重赋值） | F1 | `_initPlayerStart()` 返回 |
| `startY` | E@1532（`let`，1554 + 1565 重赋值） | F1 | 同上 |
| `startZ` | E@1533（`let`，1565 重赋值） | F1 | 同上 |

☠️ **`startX/Y/Z` 的重赋值全在 E 段内**（1554 的 `if (!resumedPos)` 与 1565 的 catch 分支，
都是**直线代码，不是回调**），F1 段只读 ⇒ **普通 `const {startX, startY, startZ} = await
this._initPlayerStart()` 就够**，不需要可变容器、不需要提升为 `this._` 字段。

**其余 20 个局部变量都是单段内**（实测）：
A: `texture` `turretTop` `sunLight` `fogUniforms`｜B: `meta` `blockFp` `blockCount`｜
C: `passiveSkins` `passiveManifest` `nestBlueprint`｜D2: `regionLayout` `shallowTarn`
`enclaveZone` `citySpawn`｜E: `rcx` `rcz`｜F1: `voxelDayNight`｜F2: `projVec` `arrowVec` `iconManifest`。
⚠️ `sunLight` 局部只在 A 段用（636/637/693/734），A 段内已写 `this.sunLight = sunLight`（638）
⇒ 后续段与帧循环读的都是 `this.sunLight`，无需传递。

### 4.3 ☠️ 两个闭包捕获约束（唯一静默失效点）

- **`projVec`（F2@1860）与它的闭包（1861–1870 `new DamageNumbers`）必须同段**；
  **`arrowVec`（F2@1878）与它的闭包（1879–1882 `new EnemyArrows`）必须同段**。
  两者都被存进 `this._damageNumbers` / `this._enemyArrows`，**帧循环才消费**
  （2431/2435）。把声明留在 `start()` 而闭包搬进 `_initWeatherAndHud()` ⇒ `ReferenceError`。
  上表把两者都放在 F2 ⇒ 约束天然满足。
- **6 个顶层 `try/catch`**（1098–1109 / 1156–1163 / 1178–1195 / 1209–1216 / 1245–1249 /
  1430–1436）**没有一个被段边界切开**（实测）⇒ 搬段时 `await` 仍在 `try` 内，容错语义不变。

### 4.4 `start()` 躯干形态

```js
async start() {
  const { atlasMeta } = await this._initRenderStack();
  const { hadMeta, resumedPos } = await this._initWorldStream(atlasMeta);
  await this._initEntityServices();
  await this._initFxPools();
  const { blockColorResolver } = await this._initSpecialSystems(hadMeta);
  const { startX, startY, startZ } = await this._initPlayerStart(resumedPos);
  await this._initPlayerAndWeapons(blockColorResolver, startX, startY, startZ);
  await this._initWeatherAndHud();
  this.renderer.setAnimationLoop((nowMs) => { /* 461 行帧循环，逐字不动 */ });
}
```

⚠️ **顺序逐字不变**（红线：装配层序是载荷性的）。上面是形状示意；实施时按 §4.2 表逐个核对
参数名与消费点。**8 个方法的 async 标记按实测 await 分布定**：A/B/C/D2/E/F2 有 await ⇒ `async`；
**D1/F1 无 await ⇒ 可不加 `async`**（加了也不改变语义，但指纹会记 `async:true`，故新方法的
async 标记一经定下不要再改）。

---

## 5. 施工纪律（每条都可机械检查）

1. **方法体逐字搬移**。搬移单元 = **附着 JSDoc + 方法体**（§3.1 行区间）。
   **唯一允许的语法改动**：对象字面量属性之间**补逗号**、缩进从类体 4 空格变对象属性 2 空格。
   ☠️ 审核真搬 6 个方法时**漏补逗号直接 `SyntaxError`**（实测）—— 搬移脚本必须处理。
2. **判据 = 逐方法体指纹**（§6.1），**不用** `git diff --word-diff` / `--color-moved`
   （git 的移动检测是文件内的，跨文件搬移只会显示成整段删+整段加）。
3. **`this` 不改**；**不新增 `this._xxx` 字段**（段间值走返回值）。
4. **不改调用站**：帧循环 102 次调用、UI `game.xxx`、spec `__MC_GAME__.xxx` 一行不改。
5. **不改方法名 / 签名 / 返回值 / async 标记 / `fn.length`**（指纹全部钉住）。
6. **混入只用 `mixinClassMethods`**（§2.2）；**getter/setter 一律留类体**；8 个 `_initXxx`
   也走同一混入。
7. **不改 import 语义**：`game/*.js` 各自 import 它用到的模块；`game.js` 只留自己用到的
   （18 条）。**`game/*.js` 不得 import `game.js`**（§3.4 TDZ）。
8. **合并顺序不得有重名键**：写一条单测钉住 13 个导出对象的键两两不重叠
   （`Object.assign`/`defineProperty` 对重名都是**静默后者胜**，实测）。
9. **新文件头部注释纪律**：☠️ **不得出现「不得 import three」「无 DOM、无 three」这类
   同构自声明字样** —— `check-architecture.mjs` 的 `ISOMORPHIC_DECLARED` 正则**扫全文**，
   命中即把该文件判成自声明同构模块，而 `frame-hud.js` 的 `_onResize`/`_applyPixelRatio`
   真的用 `window` ⇒ 架构门误报。`game.js:5578` 已有一条注释专门记录这个踩过的坑，
   搬移时把它带进新文件的头部纪律说明（**用别的措辞，不要写原字样**）。

---

## 6. 验证方案

### 6.1 主判据：逐方法体指纹（**审核已写出脚本并在影子树跑通 + 4 条负向真红**）

新增 `tools/game-surface-fingerprint.mjs`。名字集合快照**零行为判别力**（实测：同名换体后
`getOwnPropertyNames` 集合完全不变），故改用体指纹。

**三条口径（缺一条就假红或漏判，全部实测）**：
1. 用 `Function.prototype.toString()` 取体源码 —— 它**含体内注释**、**不含方法外 JSDoc**。
2. **规范化 = 逐行 `trim()` + 丢空行 + `'\n'` 连接**。类体缩进 4 空格 vs 对象属性 2 空格，
   不 trim 则 173 个指纹全部不等（假红）；trim 后「只改缩进」的搬移逐位相等（实测）。
3. **accessor 必须取 `descriptor.get` / `descriptor.set` 的 `toString()`** —— `d.value` 是
   `undefined`，直接哈希会把 10 个 getter 判成同一个空指纹（漏判）。

**指纹同时钉住**：`kind`（method/get/set）、`hash`、`async`、`fn.length`、`enumerable`。
**比对是集合式的**：存量方法消失 → 报「漏搬/漏混入」；未申报的新增 → 报「未申报的新增」
（8 个 `_initXxx` 用 `--allow-new=` 申报）。

☠️☠️ **实测发现的判据盲区（v4 首版有，已修）**：`missing` 只查 `before.names`，而 8 个 `_initXxx`
是**新增**的、不在拆分前基线里；`--allow-new` 又只豁免 `extra` ⇒ **漏混入一个 init 组时
两边都查不到**，指纹只把「新增 8 个」静默变成「新增 7 个」而 exit 0。
实测：注释掉 4 个 init 混入中的任何一个，首版脚本全部「竟然全绿」。
**修法**：新增一条断言「`--allow-new` 申报的名字必须全部真的出现在 after 里」
（`declaredButAbsent`），报「[申报的新增未出现]」。修后 4 条 init 负向全部真红。

☠️ **`start` 自身的体指纹必然变化**（拆段就是改它的体）。脚本提供 **`--allow-changed=start`**：
**只豁免 `hash` 一项**，`kind`/`async`/`length`/`enumerable` 仍钉死；被豁免项会**逐条打印
新旧 hash** 供人工核对。三条负向实测：① 改 `start` 的 `fn.length`（加参数）→ 真红；
② 申报 `start` 却改 `dispose` 的体 → 真红；③ 不申报直接改 `biomeAt` 的体 → 真红。
**人工核对清单**（豁免 `start` 时必须逐条确认）：新体只由「8 次 `await this._initXxx()`
+ 段间解构 + 原 461 行帧循环逐字」组成，帧循环内一个字符都没动。

**命令**：
```bash
node tools/game-surface-fingerprint.mjs > /tmp/surface-before.json     # 拆分前（基线）
node tools/game-surface-fingerprint.mjs > /tmp/surface-after.json      # 每批搬完
# Task 3/4/5（只搬方法，不动 start）：
node tools/game-surface-fingerprint.mjs --diff=/tmp/surface-before.json,/tmp/surface-after.json
# Task 6（拆 start）：
node tools/game-surface-fingerprint.mjs \
  --diff=/tmp/surface-before.json,/tmp/surface-after.json \
  --allow-new=_initRenderStack,_initWorldStream,_initEntityServices,_initFxPools,_initSpecialSystems,_initPlayerStart,_initPlayerAndWeapons,_initWeatherAndHud \
  --allow-changed=start
```

**基线实测（`3190945`）**：`count=173`（163 method + 10 get，`constructor` 排除），
全部 `enumerable:false`。
**Task 6 的预期输出**（已实跑）：`✓ 172 个存量方法…逐位一致；新增 8 个已申报；豁免体变化 1 个`，
随后打印 `[已豁免] start.hash: a80a542d12744ab8 → <新 hash>`。

**审核已跑的 4 条负向对照（全部真红，exit 1）**：
| 注入 | 结果 |
|---|---|
| N1 改 `biomeAt` 体（`this.seed` → `this.seed + 1`） | `[体/签名变化] biomeAt.hash: 6deded1f… → 03547c56…` |
| N2 **真搬 6 个 debug 方法进 `game/debug.js` + `mixinClassMethods`** | **✓ 173 个指纹逐位一致**（正向证据：搬移方案本身成立；新 HEAD 上重跑仍全等，造壳 189 例全绿） |
| N3 注释掉 `mixinClassMethods(Game.prototype, debugMethods)` | `[漏搬/漏混入] 6 个存量方法消失`；**同时 9 个造壳文件 189 例仍全绿** ⇒ 证明指纹是 debug 组的唯一防线 |
| N4 用 `Object.assign` 替代 `mixinClassMethods` | 6 处 `enumerable: false → true` |

**已知盲区（必须写明）**：`toString()` 不含方法外 JSDoc ⇒ **1739 行附着 JSDoc 的「逐字搬移」
无指纹覆盖**。补一条机械检查：搬移脚本导出「方法名 → 新文件 → JSDoc 首行文本」清单，
人工抽查每组首尾两个方法的 JSDoc 是否完整跟着走（或按 §3.1 行区间做文本级 diff）。

### 6.2 验证清单

| 判据 | 命令 | 通过标准 |
|---|---|---|
| **体指纹** | §6.1 | 存量 173 个指纹/签名/描述符 diff 为空（Task 6 允许 `start` 的 hash 豁免）；新增只有 8 个已申报的 `_initXxx` |
| 静态门 | `npm run check` | exit 0。⚠️ **lint 基线是 0 error / 649 warning（HEAD `src` 实测）**，「全绿」= 0 error 且 warning 数不增加，**不是 0 warning**。⚠️ `check:arch` 的**层方向**豁免 `core/`，但 `checkThreeIsolation`/`checkWorkerCreation`/`checkForbiddenNames`/`checkResourceUrls` **四条仍递归扫 `game/*.js`**（§5.9） |
| Node 单测 | `node tools/run-unit-node.mjs` | 全绿（**轻档 197 文件**；收尾加 `test-game-split.js` 后 **198**）。含 4 个改后的源码门 + `test-enclave-minimap` |
| 造壳单测（Node 9 个） | `node tools/run-unit-node.mjs --only=test-nuke-wiring.js,test-firework-wiring.js,test-spike-fx.js,test-flame-sigil.js,test-tnt-chain.js,test-power-wiring.js,test-boss-hit-sound.js,test-fire-ring.js,test-turret-muzzle-fx.js` | **189 例全绿、零改动**（审核实跑）。⚠️ `test-passive-touch.js`/`test-arm-punch.js`/`test-boss-hint.js` **不在 `UNIT_NODE_SAFE`**，列进 `--only` 会 **exit 1**（实跑证实） |
| 造壳单测（浏览器 3 个） | `npx playwright test tests/unit-fast.spec.mjs`（`only=light` 含这 3 个）或 `tests/harness.spec.mjs` | 全绿（**轻档 196 文件**；收尾 **197**）。⚠️ **基线已红**（§2.4 的 `node:fs`），改完 `readGameSource` 后转绿 —— 实测 4 文件 120 例全绿。⚠️ **`-g` 改不了 `only`**：`unit-fast.spec` 内部硬编码 `?only=light`，要定向必须自写探针 spec |
| 源码门 4 处 | Node：`--only=`那 5 个文件；浏览器：**自写探针** `?only=test-enclave-mask.js,test-puddle-reflect.js,test-enemy-arrows.js,test-storm-lance.js` | Node **125 例** / 浏览器 **120 例**全绿（两侧实跑）。☠️ **浏览器 `only` 不得列 `test-enclave-minimap.js`** —— 它未在 `index.html` 注册，实测会 `selectionError` 硬失败（`total=1 failed=1`） |
| 帧时 / draw call | `npm run bench -- --check` | ⚠️ **弱门**：纯搬移不改 drawCalls/sections/voxelBytes/gpuVertexBytes（结构类 2% 容差），几乎必过，**不能当唯一证据**。⚠️ **端口硬编码 8081 且复用已有服务** —— 先 `lsof -ti:8081` + `lsof -p <pid> \| grep cwd` 确认归属；worktree 里跑会静默测主仓代码。⚠️ frameP95 在 120Hz vsync 下量子化（8.33ms 一档），阻断时做**交替对照看分布**，不改阈值、不改基线文件 |
| spec 回归 | **全套** `npm test` | 理由：`game.js` 是全部 spec 的装配层，**111/148** 个非 tmp spec 直接调可搬方法 ⇒ 属 CLAUDE.md「全局基础设施」情形③，最小集在结构上不成立。报告里写明理由 |

### 6.3 逐分支负向对照（**必需，落点已指定**）

删掉一个 `mixinClassMethods(...)` 调用，确认**至少一个判据真 FAIL**，再还原（用 `cp` 副本，
**禁 `git checkout`**）。实测：**teleport / storm-reflect / frame-hud / toggles / debug
五组删掉后 12 个造壳单测全绿**（只覆盖 21/153 方法）⇒ 落点必须逐组指定：

| 组 | 造壳覆盖 | 负向落点（删该组混入后必须真红的判据） |
|---|---:|---|
| bosses | 4/23 | 体指纹 + `test-nuke-wiring`(`entityBodyCenter`) / `test-spike-fx`(`_consumeIgnisFxRequests`) |
| combat | 6/10 | 体指纹 + `test-arm-punch`(`damageEntity`/`punchEntity`) / `test-tnt-chain`(`explodeTnt`) |
| teleport | **0/25** | 体指纹 + `tests/teleport.spec.mjs`（ui 档）/ `tests/persistence.spec.mjs`（core 档，`teleportToShallowTarn`） |
| nests-turrets | 3/26 | 体指纹 + `test-power-wiring`(`_fixPowerWireMasksInColumn`) / `tests/projectiles.spec.mjs`（`placeTurret`） |
| storm-reflect | **0/20** | 体指纹 + `tests/puddle-reflect.spec.mjs`（pixel 档，`_renderWaterReflection`）/ `tests/audio-fx.spec.mjs`（`setStormLighting`） |
| frame-hud | **0/18** | 体指纹 + `tests/castle-heal.spec.mjs`（ui 档，`isInCastleHealZone`）/ `tests/light-tuning.spec.mjs`（`popModal`） |
| nuke-fx | 8/9 | 体指纹 + `test-nuke-wiring`（8 个方法）/ `tests/nuke.spec.mjs`（entity 档） |
| toggles | **0/16** | 体指纹 + `tests/ambient-fx.spec.mjs`（pixel 档，`setShadowsEnabled`/`setVisualStyle`）/ `tests/carbine.spec.mjs`（`selectWeapon`） |
| debug | **0/6** | 体指纹 + `tests/city-visual.spec.mjs`（`perfSnapshot`）/ `tests/audio-fx.spec.mjs`（`audioDebugState`）。**审核 N3 实测：造壳单测对此组完全静默** |
| 4 个 init 文件 | — | 体指纹（**`[申报的新增未出现]`** —— 靠 `declaredButAbsent` 断言，不是 `missing`）+ 启动路径 spec：`tests/loading-overlay.spec.mjs` / `persistence` / `clear-save` / `progress` |

### 6.4 性能不变的论证（**正确依据**）

- **实例形状不变**：不新增字段；**11 个「懒建字段」仍在原来的方法里首次创建**
  （`_reflectForward` `_reflectHidden` `_markCache` `rainShelterMap` `stormRain`
  `_stormPrevWeather` `_stormForward` `_nextThunderMs` `_bossToastInstance`
  `_cinderSpawnFailed` `_cinderBlasts`）⇒ 调用顺序不变则首次写入时机不变 ⇒ hidden class
  演化路径不变。**这是「性能不变」真正需要写出来的那一句。**
- **方法仍在同一个 `Game.prototype`**，描述符逐位相同（§2.2）⇒ 调用站 IC 仍命中。
- **不新增间接层** ⇒ 帧循环 102 次调用没有多跳。
- **模块求值期无新增跨模块依赖**：☠️ 不要用「纯函数模块无顶层副作用」当依据 ——
  实测 183 个 import specifier 中 182 个是本地模块，其中 **116 个有顶层调用/新建对象**（`materials.js` 建几十个 TSL
  uniform 单例、`rain-shelter-texture.js` 顶层 `new THREE.DataTexture`、`ashlar-tonemap.js`
  顶层两条 `throw` 守卫）。正确依据是：**已核实没有任何模块在求值期读另一个模块的可变状态**，
  且拆出去的都是方法定义，`mixinClassMethods` 只在 `game.js` 求值时执行一次，早于任何 `new Game()`。
- **微基准（审核交替对照 5 轮 ABBA，25 次自有方法 + 77 次 service 调用/帧）**：
  class-body 中位 0.844 µs/帧 vs 混入侧 0.640 µs/帧，**比值 0.758，混入侧不慢** ⇒ 无退化机制。
- **启动成本**：现有 **559 个 `src` 模块**，+13 个 ≈ +2.3% 请求数；无构建步骤、无 bundler
  （`package.json` 只有 playwright/eslint/pngjs，import map 直供 vendor three）⇒ 不存在
  打包体积/分包问题。

---

## 7. 风险与对策

| 风险 | 概率 | 对策 |
|---|---|---|
| **`git stash` 卷走并发会话工作** | **必然（若用 stash）** | §0：当前工作区 `game.js` 与 HEAD 一致，可直接做；**永不 stash / 永不 `add -A`** |
| 头部 helper 留 `game.js` → TDZ 崩溃 | **必然（若留错）** | §3.4 归属表；禁反向 import |
| getter 进混入对象 → 加载即 TypeError | 潜伏必炸 | `mixinClassMethods` 主动拒；10 getter 全留类体 |
| `Object.assign` 改可枚举性 | 潜伏 | 用 `defineProperty`；指纹钉 `enumerable`（N4 实测真红） |
| **4 个源码门会红** | **100%** | §2.4 `readGameSource`（14 项清单、game.js 第一、两侧条件读、完整性门） |
| **`unit-fast`/`harness` 基线已红** | **已发生** | §2.4：`test-enclave-mask.js:136` 的无条件 `node:fs` 一并改条件式 |
| 搬移漏补逗号 → SyntaxError | **必然（若脚本不处理）** | §5.1：对象属性间补逗号（审核真搬时实测踩到） |
| 搬移漏/重方法 | 中 | 体指纹集合比对 + 13 个导出对象键两两不重叠单测 |
| 段边界切断语句 | 中 | §4.1 已在 `3190945` 上用 AST 验证 straddle=0；按语句边界切，不按注释行号。**HEAD 一变必须重测**（v3→v4 就是因为这个错了 5 段） |
| 闭包捕获断掉（projVec/arrowVec） | 中 | §4.3：声明与闭包同在 F2 |
| JSDoc 搬移丢失（指纹盲区） | 中 | §6.1 盲区补检：行区间文本 diff + 首尾抽查 |
| `check:arch` 同构自声明误报 | 低 | §5.9 头部注释纪律 |
| 模块加载顺序 | 低 | 已核实无求值期跨模块依赖（§6.4） |
| bench 测错代码 / vsync 误报 | 中 | §6.2：先核端口归属；阻断时交替对照看分布 |

---

## 8. 实施顺序（分批，每批绿了再下一批）

**第 0 步**：`git status --porcelain` + `git diff --stat src/core/game.js` 确认基线。
当前（`3190945`）工作区 `game.js` 与 HEAD 一致 ⇒ **可直接在当前工作区做**。若届时又有别人的
`game.js` 改动，按 §0 三选一。**永不 stash / 永不 `add -A`。**

1. **判据先行**（不动产品代码）：
   - 落 `tools/game-surface-fingerprint.mjs`，导出 `/tmp/surface-before.json`（**173 个**）。
   - 落 `src/tests/read-game-source.js`，改 §2.4 的 4 个文件（含 `test-enclave-mask.js:136`），
     全部先用 `{ allowMissing: true }`。
   - **验证**：Node `--only=`那 5 个 → 125 例全绿；浏览器 `only=`那 4 个 → 120 例全绿
     （审核两侧实跑过，这一步应当直接绿）。
2. **落 helper/import**（先不搬方法）：按 §3.4 把 8 个 helper + 其 import 放到目标文件，
   `game.js` 临时 import 这些常量。此时 `game.js → game/*.js` 是**单向**边（领域文件还不
   import `game.js`）⇒ 无环、无 TDZ。跑 `npm run check` + 体指纹（应全等）。
3. **批 1**：`debug.js`(6) → `toggles.js`(16) → `nuke-fx.js`(9)。
   每批：体指纹 diff 空 + `npm run check` + 该批造壳/spec 落点（§6.3）。
   ⚠️ debug/toggles 无造壳覆盖 ⇒ **体指纹是唯一防线**，必须每批跑。
4. **批 2**：`frame-hud.js`(18) → `nests-turrets.js`(26) → `combat.js`(10) → `bosses.js`(23)。
5. **批 3**：`teleport.js`(25) → `storm-reflect.js`(20)。**依赖第 1 步已改好的源码门。**
6. **批 4（最后拆 `start()`）**：按 §4.1 的 A→F2 顺序逐段搬进 4 个 init 文件，
   段间值按 §4.2 返回值传递，G 段帧循环内联留下。
   ⚠️ **每搬一段就要把该 init 文件加进 `readGameSource` 清单**（清单已预列 14 项，
   文件不存在时 `allowMissing` 会跳过 ⇒ 无需中途改清单）。
   跑：体指纹（`--allow-new=`8 个 **+ `--allow-changed=start`**）+ `tests/loading-overlay.spec.mjs` + `persistence` +
   `clear-save` + `progress` + `test-enclave-mask` + `test-enemy-arrows`。
7. **收尾**：把 4 处 `readGameSource({allowMissing:true})` 改回无参（完整性门生效）；
   `npm run check` + `npm test` 全套（理由见 §6.2）+ bench（先核端口）+ §6.3 逐分支负向。

---

## 9. 完成判据（Definition of Done）

- [ ] `wc -l src/core/game.js` **≤ 1400**（实测预估 ≈1078；给 JSDoc 保留与注释留余量），
      新增 **13 个** `src/core/game/*.js`（9 领域 + 4 init）。
- [ ] **体指纹**：173 个存量成员的 `kind`/`async`/`length`/`enumerable` 与基线**逐位一致**，
      `hash` 除 `start`（`--allow-changed` 豁免 + 人工核对）外全部一致；新增只有 8 个已申报的 `_initXxx`。
- [ ] JSDoc 盲区补检：按 §3.1 行区间做文本 diff，附着 JSDoc 无丢失。
- [ ] 13 个导出对象的键**两两不重叠**（单测钉住）。
- [ ] `npm run check` exit 0（0 error，warning ≤ 649 基线）。
- [ ] `node tools/run-unit-node.mjs` 全绿（198 文件）；9 个 Node 造壳文件 **189 例零改动全绿**。
- [ ] 浏览器侧 `unit-fast`（197 文件）+ `harness` 全绿（含 3 个非 SAFE 造壳文件、4 个改后的源码门；
      **基线红已被 §2.4 修好**）。
- [ ] `npm test` 全套绿（理由：装配层全局改动，111/148 spec 直接消费）。
- [ ] `npm run bench -- --check` exit 0（**先确认 8081 归属**；阻断时交替对照定性，不改阈值）。
- [ ] §6.3 **逐分支负向对照 13 条**全部真红后还原（`cp` 副本，禁 `git checkout`）。
- [ ] `git status` 逐个核对归属；并发会话的改动一字未动。
- [ ] ☠️ **本次不提交**（未获提交指令）：每个 Task 末尾只做 **seam 报告**（列改动文件 + 判据输出）
      然后停下。若用户后续授权，只 `git add` 该 Task 的具体路径 + `git diff --cached --stat` 复核，
      **不得 `git add -A`**、**不得用 `2>/dev/null || true` 吞错**。

---

## 10. 明确不做（非目标）

- 不改 `check-architecture.mjs`、不抽渲染层特效基类、不拆 `check-data.mjs`、不做帧步骤表。
- 不改任何 `this._` 字段名、不改 `__MC_GAME__` 调用面、**不改任何断言文本**。
- 不改 public 字段读写语义（`game._tntChain` 等原样）。
- 不修 `test-enemy-arrows` 那条 `matrixWorldInverse` 全文位置判据的既有弱点（§2.4 末）。
- **唯一允许的测试改动**：新增 `src/tests/read-game-source.js`；4 个文件共 5 处读取调用
  改成 `readGameSource()`（含 `test-enclave-mask.js:136` 的 `fs` 获取改条件式）。断言一字不改。

---

## 附录 A：本文数字的实测出处

全部在 `git archive 3190945` 影子树（`/tmp/head2`，独立端口 8097/8098，主仓 8081 未动）实测：

| 数字 | 测法 | 结果 |
|---|---|---|
| 6922 行 / 174 成员 / 163 方法 / 10 getter / 1 ctor | acorn 解析 `ExportNamedDeclaration.declaration` | ✓ |
| import 183 条占 1–222 行；helper 区 223–330（108 行 / 26 行代码）；类体 331–6922（6592 行） | acorn top-level 节点行号 | ✓ |
| `start` 452–2443（1992）；帧循环 1982–2442（461）；40 await；27 局部；7 跨段；80 闭包；254 语句 | acorn + eslint-scope 引用归属 | ✓ |
| **9 段边界 straddle=0、254 语句全覆盖零重叠、段间空隙全是注释** | 逐段比对顶层语句区间（含 1524 行两条同行语句） | ✓ |
| 各段 await 分布 A11/B7/C14/**D1=0**/D2=4/E3/**F1=0**/F2=1/G0 | 按段区间统计 AwaitExpression | ✓ |
| 帧循环 102 次调用（25 own + 77 svc）、45 行顺序注释 | 去注释后正则计数 | ✓ |
| 153 可搬 / 21 留；各组行数 4106；25 处跨文件兄弟调用；11 个懒建字段 | acorn + eslint-scope free-var 分析 | ✓ |
| 造壳覆盖 21/153；5 组零覆盖 | 12 个造壳文件里被调方法名 ∩ 各组 | ✓ |
| 111/148 spec 直接调可搬方法 | 逐 spec 正则 `(?:__MC_GAME__|game|g)\.<name>` | ✓ |
| 117 个裸 `game.<name>`；10 个 UI 构造器接 game | 全 src grep 去重 | ✓ |
| 档数：SPEC_TIERS 148（core25/ui25/entity47/struct22/pixel29）；NODE_SAFE 203 / LIGHT 197 / LIGHT_BROWSER 196 | import `tools/test-tiers.mjs` | ✓ |
| 体指纹 173 个、全 `enumerable:false` | 影子树真跑脚本 | ✓ |
| **真搬 6 个 debug 方法后 173 指纹全等 + 造壳 189 例全绿** | 影子树真搬 + `run-unit-node` | ✓ |
| **真建 4 个 init 文件 + start 换躯干后：172 全等 + 8 新增 + start 豁免** | 影子树真搬 + `--allow-new` + `--allow-changed=start` | ✓ |
| 7 条负向真红：改体 / 漏混入 / `Object.assign` / start 改 length / 申报 start 却改 dispose / 删 shore / 破坏守卫调用 | `edit` 注入 + 读回确认 + `cp` 还原 | ✓ |
| `readGameSource` 未拆分时拼接 === 原文；8 条断言全 PASS | 影子树真跑 helper | ✓ |
| 改判据后 Node **125 例** / 浏览器 **120 例**全绿；lint 这 5 个文件 0 问题 | 影子树 8097 + playwright | ✓ |
| `test-enclave-mask` 浏览器基线红（10 例 9 过 1 红，`node:fs`） | 主仓 8081 定向探针 | ✓ |
| 计划的 `only` 含未注册的 minimap ⇒ `selectionError`（total=1 failed=1） | 影子树 8098 定向探针 | ✓ |
| 9 文件清单漏 init ⇒ 3 条 FAIL；init 排前 ⇒ mwi 假绿 | 拼接顺序矩阵模拟 | ✓ |
| lint 基线 **0 error / 649 warning**（`src`） | 影子树 `npx eslint src` | ✓ |
| 116/182 本地模块有顶层副作用；无求值期跨模块依赖 | acorn 扫 top-level 语句 | ✓ |
| 559 个 `src` .js 文件 | 递归计数 | ✓ |
| 可搬方法附着 JSDoc/空行 1739 行 | block − span 求和 | ✓ |
| 混入微基准比值 0.758（不慢） | 交替对照 5 轮 ABBA（旧 HEAD 上测，结论与成员数无关） | ✓ |
| `Object.assign` 可枚举性翻转、getter 求值 TypeError、反向 import TDZ ReferenceError | Node 最小复现 | ✓ |

**未取回的证据（如实标注）**：`unit-fast` **整档**未跑完（一次在主仓 420s 超时）。
「该档基线红」是由**定向探针（10 例 9 过 1 红）+ 清单包含关系**推定；改判据后的浏览器验证是
`only=`那 4 个文件（120 例全绿），**未跑整档 light**。实施 Task 1 时应补跑整档确认。

## 附录 B：`tools/game-surface-fingerprint.mjs` 完整实现（**已在 `3190945` 影子树跑通 + 7 条负向真红**，可直接复制）

含 `--allow-new`（申报新增）与 `--allow-changed`（只豁免 hash，供 `start` 拆段用）。

```js
// tools/game-surface-fingerprint.mjs — Game.prototype 逐方法体指纹（拆分搬移的唯一主判据）
//
// 为什么不用名字集合快照：同名换体后 Object.getOwnPropertyNames 集合完全不变（实测），
// 名字快照对「搬错体 / 搬串位」零判别力。体指纹才能钉住「逐字搬移」。
//
// 用法：
//   node tools/game-surface-fingerprint.mjs > /tmp/surface-before.json   # 拆分前
//   node tools/game-surface-fingerprint.mjs > /tmp/surface-after.json    # 拆分后
//   node tools/game-surface-fingerprint.mjs --diff=/tmp/surface-before.json,/tmp/surface-after.json \
//     [--allow-new=_initXxx,…] [--allow-changed=start]
//
// 口径（三条都必须遵守，否则指纹必然全变或漏判）：
//   ① 用 Function.prototype.toString() 取体源码 —— 它含**体内注释**、不含方法外 JSDoc。
//   ② 规范化 = 逐行 trim + 丢空行 + '\n' 连接。类体缩进 4 空格 vs 混入对象属性缩进 2 空格，
//      不 trim 则 173 个指纹全部不等（假红）。trim 后「只改缩进」的搬移逐位相等。
//   ③ accessor 必须取 descriptor.get / descriptor.set 的 toString —— d.value 是 undefined，
//      直接哈希会把 10 个 getter 全判成同一个空指纹（漏判）。
//
// 输出形状：{ names: [...], methods: { name: {kind, hash, async, length} }, count }
//   kind ∈ 'method' | 'get' | 'set'；async/length 一并钉住（签名变了也要红）。

import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
register('./three-resolver.mjs', pathToFileURL(path.join(ROOT, 'tools') + path.sep));
const { installShim } = await import('./unit-node-shim.mjs');
installShim();

const { Game } = await import(pathToFileURL(path.join(ROOT, 'src/core/game.js')).href);

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const normalize = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

const proto = Game.prototype;
const names = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort();
const methods = {};
for (const name of names) {
  const d = Object.getOwnPropertyDescriptor(proto, name);
  const fn = d.get ?? d.set ?? d.value;
  if (typeof fn !== 'function') {
    throw new Error(`[指纹] ${name} 不是函数/accessor（descriptor.value=${typeof d.value}）—— 口径失效`);
  }
  const kind = d.get ? 'get' : d.set ? 'set' : 'method';
  methods[name] = {
    kind,
    hash: sha(normalize(fn.toString())),
    async: !!fn.constructor && fn.constructor.name === 'AsyncFunction',
    length: fn.length,
    enumerable: d.enumerable,
  };
}

const argv = process.argv.slice(2);
const diffArg = argv.find((a) => a.startsWith('--diff='));
if (diffArg) {
  const [beforePath, afterPath] = diffArg.slice('--diff='.length).split(',');
  const before = JSON.parse(fs.readFileSync(beforePath, 'utf8'));
  const after = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
  const allowedNew = new Set(argv.filter((a) => a.startsWith('--allow-new=')).flatMap((a) => a.slice('--allow-new='.length).split(',')));
  // --allow-changed：只豁免 hash（体变了），kind/async/length/enumerable 仍钉死。
  // 唯一合法用途 = start()（拆段必然改体）。豁免项会逐条打印，便于人工核对。
  const allowedChanged = new Set(argv.filter((a) => a.startsWith('--allow-changed=')).flatMap((a) => a.slice('--allow-changed='.length).split(',')));
  const problems = [];
  const waived = [];
  const missing = before.names.filter((n) => !after.names.includes(n));
  const extra = after.names.filter((n) => !before.names.includes(n) && !allowedNew.has(n));
  // ☠️ 申报的新增必须**全部真的出现**：--allow-new 只豁免 extra，而 missing 只查 before.names，
  // 新增方法不在拆分前基线里 ⇒ 漏混入一个 _initXxx 时两边都查不到（实测静默放过，
  // 只把「新增 8 个」变成「新增 7 个」）。这条补上那个盲区。
  const declaredButAbsent = [...allowedNew].filter((n) => !after.names.includes(n));
  if (missing.length) problems.push(`[漏搬/漏混入] ${missing.length} 个存量方法消失：${missing.join(', ')}`);
  if (declaredButAbsent.length) problems.push(`[申报的新增未出现] ${declaredButAbsent.length} 个：${declaredButAbsent.join(', ')}（漏混入或漏搬）`);
  if (extra.length) problems.push(`[未申报的新增] ${extra.length} 个：${extra.join(', ')}（_initXxx 须用 --allow-new= 申报）`);
  for (const n of before.names) {
    if (!after.methods[n]) continue;
    const b = before.methods[n], a = after.methods[n];
    for (const k of ['kind', 'hash', 'async', 'length', 'enumerable']) {
      if (b[k] === a[k]) continue;
      if (k === 'hash' && allowedChanged.has(n)) { waived.push(`${n}.hash: ${b[k]} → ${a[k]}`); continue; }
      problems.push(`[体/签名变化] ${n}.${k}: ${b[k]} → ${a[k]}`);
    }
  }
  if (problems.length) {
    console.error(`[指纹] ✗ ${problems.length} 处不符：`);
    for (const p of problems) console.error('  ' + p);
    process.exit(1);
  }
  console.log(`[指纹] ✓ ${before.names.length - waived.length} 个存量方法体指纹/签名/描述符逐位一致`
    + (allowedNew.size ? `；新增 ${[...allowedNew].filter((n) => after.names.includes(n)).length} 个已申报` : '')
    + (waived.length ? `；豁免体变化 ${waived.length} 个（须人工核对）：` : ''));
  for (const w of waived) console.log('  [已豁免] ' + w);
  process.exit(0);
}

console.log(JSON.stringify({ names, methods, count: names.length }, null, 1));
```

---

## 附录 C：`src/tests/read-game-source.js` 完整实现（**已在影子树两侧跑通**，可直接复制）

```js
// src/tests/read-game-source.js — 读「装配层全部源码」的拼接文本（供源码级接线断言用）
//
// **为什么需要它**：`core/game.js` 拆分后，方法体分散在 `core/game/*.js`。既有 5 处
// 源码级断言（biomeAt 实现 / 反射守卫对 / 水汪 setter / setEnclaveCircle+shore /
// EnemyArrows 接线与帧序）原来只读 `game.js` 一个文件，拆分后会找不到锚点而真红。
// 本 helper 把装配层全部文件按**固定顺序**拼起来，断言本身一字不改。
//
// ☠️ **顺序是载荷性的，不得改**：`game.js` 必须排第一。
//   `test-enemy-arrows.js` 的 `src.includes('matrixWorldInverse', ctor)` 是「ctor 之后
//   还要出现该字样」的位置判据。若 init 文件排在前面，帧循环注释里的
//   `camera.matrixWorldInverse`（game.js 尾部）会落在 ctor 之后 ⇒ **即使注入的
//   cameraSpaceFn 根本没用该矩阵，断言也 PASS**（实测复现的假绿）。game.js 在前时，
//   那些注释位于 ctor 之前，判据恢复判别力。
//
// ☠️ **清单必须含 init-*.js**：`setEnclaveCircle`（D2 段）与 `new EnemyArrows`（F2 段）
//   拆段后落在 init 文件里。只列 9 个领域文件会让 3 条断言 FAIL（实测）。
//
// ☠️ **两侧都能跑**：Node 走 `node:fs`、浏览器走 `fetch`。不得写成无条件
//   `await import('node:fs')` —— `node:` 协议在浏览器里必然 reject，会让
//   unit-fast / harness 长期红（`test-enclave-mask.js` 已实测踩到）。
//
// ⚠️ 本文件名不以 `test-` 开头 ⇒ 不进 `check:data` 的测试注册门，也不进分档清单。

/** 装配层文件清单 —— **顺序即拼接顺序，game.js 必须第一**。新增 game/*.js 必须同步加进来。 */
const GAME_SOURCE_FILES = Object.freeze([
  '../core/game.js',
  '../core/game/bosses.js',
  '../core/game/combat.js',
  '../core/game/teleport.js',
  '../core/game/nests-turrets.js',
  '../core/game/storm-reflect.js',
  '../core/game/frame-hud.js',
  '../core/game/nuke-fx.js',
  '../core/game/toggles.js',
  '../core/game/debug.js',
  '../core/game/init-render.js',
  '../core/game/init-world.js',
  '../core/game/init-fx.js',
  '../core/game/init-player.js',
]);

/** 读单个源码文件（Node 走 fs / 浏览器走 fetch）。缺失文件返回 ''，由下面的完整性门抓。 */
async function readOne(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window === 'undefined') {
    const fs = await import('node:fs');
    // ⚠️ 必须 existsSync 先判：readFileSync 对缺失文件**抛 ENOENT**，不是返回空串
    // （实测：不判会让 allowMissing 阶段直接崩，而不是「跳过尚未创建的文件」）。
    if (!fs.existsSync(url)) return '';
    return fs.readFileSync(url, 'utf8');
  }
  const res = await fetch(url);
  if (!res.ok) return '';
  return res.text();
}

/**
 * 读装配层全部源码并拼接。
 *
 * ⚠️ **完整性门**：拆分完成后每个清单文件都必须读到非空内容 —— 少读一个文件会让
 * 依赖它的断言静默变成「找不到锚点」或更糟的恒真。故这里对空内容硬抛错。
 * **拆分尚未落地时**（清单里的 game/*.js 还不存在）传 `{ allowMissing: true }`，
 * 此时只拼已存在的文件，供「改判据先行」阶段验证断言仍绿。
 *
 * @param {{allowMissing?: boolean}} [opts]
 * @returns {Promise<string>}
 */
export async function readGameSource({ allowMissing = false } = {}) {
  const parts = [];
  const missing = [];
  for (const rel of GAME_SOURCE_FILES) {
    const text = await readOne(rel);
    if (!text) { missing.push(rel); continue; }
    parts.push(text);
  }
  if (missing.length && !allowMissing) {
    throw new Error(`[readGameSource] ${missing.length} 个装配层文件读不到内容：${missing.join(', ')}`
      + ' —— 清单与实际文件不符（新增 game/*.js 未同步进清单，或文件被删）');
  }
  if (!parts.length) throw new Error('[readGameSource] 一个文件都没读到 —— 判据会恒真，硬失败');
  return parts.join('\n');
}

export { GAME_SOURCE_FILES };
```

---

## 附录 D：4 个测试文件的精确改法（**断言一字不改**，已在影子树两侧验证）

### D.1 `src/tests/test-enclave-minimap.js`（Node-only）

1. 第 10 行后加 import：`import { readGameSource } from './read-game-source.js';`
2. 第 73 行的 `test(..., () => {` 改成 `test(..., async () => {`（因为要 await）。
3. 第 78 行
   `const src = fs.readFileSync(new URL('../core/game.js', import.meta.url), 'utf8');`
   → `const src = await readGameSource({ allowMissing: true });`
4. ☠️ **第 5 行的 `import fs from 'node:fs'` 改完后就只剩这一个用途**（实测：全文件只有第 78 行用 `fs.`）
   ⇒ **改完要把它删掉**，否则 lint 报 unused。删后该文件变成 browser-safe，
   但**本次不动 `index.html:52` 的注册状态**（恢复浏览器注册需同步改
   `UNIT_BROWSER_UNSAFE` 与 `check:data`，超出本次范围）。

### D.2 `src/tests/test-enclave-mask.js`（Node + 浏览器）

1. 第 14 行后加 import 与一个条件式读文件 helper：
   ```js
   import { readGameSource } from './read-game-source.js';

   /** 读单个源码文件（Node 走 fs / 浏览器走 fetch）—— 不得无条件 import('node:fs')，浏览器必红。 */
   async function readSourceFile(rel) {
     const url = new URL(rel, import.meta.url);
     if (typeof window === 'undefined') return (await import('node:fs')).readFileSync(url, 'utf8');
     return (await fetch(url)).text();
   }
   ```
2. ☠️ **第 136 行 `const fs = await import('node:fs'); ` 删掉**（这是 HEAD 浏览器侧红的根因）。
3. 第 137 行 `const src = fs.readFileSync(new URL('../render/ocean.js', import.meta.url), 'utf8');`
   → `const src = await readSourceFile('../render/ocean.js');`
4. 第 141 行 `const g = fs.readFileSync(new URL('../core/game.js', import.meta.url), 'utf8');`
   → `const g = await readGameSource({ allowMissing: true });`

### D.3 `src/tests/test-puddle-reflect.js`（Node + 浏览器，**两处**）

1. 第 7 行后加 `import { readGameSource } from './read-game-source.js';`
2. **两处** `readSource('../core/game.js')`（第 121、242 行）
   → `readGameSource({ allowMissing: true })`。
3. 该文件已有的 `readSource` helper（第 38 行）**必须保留** —— 它还有 3 个调用方
   （实测：第 111 行 `render-world.js`、222 行 `puddle-reflect.js`、241 行 `water-reflect-dock.js`），那些不拆。

### D.4 `src/tests/test-enemy-arrows.js`（Node + 浏览器）

1. 第 17 行后加 `import { readGameSource } from './read-game-source.js';`
2. 第 359 行 `readSource('../core/game.js')` → `readGameSource({ allowMissing: true })`。
3. ☠️ 该文件的 `readSource` helper（第 349 行）**改完后就无调用方了**（实测：全文件只有第 359 行一处调用）
   ⇒ **一并删掉 helper**，否则 lint 报 unused。

### D.5 `src/tests/test-storm-lance.js` —— **不改**

第 936 行读 `game.js` 找 `this.camera.quaternion`；该锚点在**留下的帧循环**里
（2259/2263/2380/2394/2399）⇒ 拆分后仍 PASS（实测）。

### D.6 收尾（§8 第 7 步）

把 D.1–D.4 里 **5 处** `readGameSource({ allowMissing: true })` 全改回 `readGameSource()`，
让完整性门生效（14 个文件都必须读到内容）。

---

## 附录 E：行号测量脚本（**HEAD 一变必须重跑**，不要照抄本文数字）

v3→v4 的返工全部源于「HEAD 变了而行号没重测」。把下面脚本存成 `/tmp/measure.mjs` 后
`node /tmp/measure.mjs`，它会打印本文 §3/§4 的全部数字。**只读，不改任何文件。**

```js
// 用法：node /tmp/measure.mjs <仓库根>  （默认当前目录）
import fs from 'node:fs';
import path from 'node:path';
const ROOT = process.argv[2] ?? process.cwd();
const R = path.join(ROOT, 'node_modules') + path.sep;
const acorn = await import(R + 'acorn/dist/acorn.mjs');
const scopeMod = await import(R + 'eslint-scope/lib/index.js');
const eslintScope = scopeMod.default ?? scopeMod;
const P = path.join(ROOT, 'src/core/game.js');
const src = fs.readFileSync(P, 'utf8');
const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', ranges: true, locations: true });
const line = (p) => src.slice(0, p).split('\n').length;
const cls = ast.body.find((n) => n.type === 'ExportNamedDeclaration' && n.declaration?.type === 'ClassDeclaration').declaration;
const rows = cls.body.body.map((m) => ({ name: m.key.name, kind: m.kind, start: line(m.start), end: line(m.end), span: line(m.end) - line(m.start) + 1, node: m })).sort((a, b) => a.start - b.start);
const imports = ast.body.filter((n) => n.type === 'ImportDeclaration');
console.log('lines', src.split('\n').length - 1, 'members', rows.length,
  'method', rows.filter((r) => r.kind === 'method').length, 'get', rows.filter((r) => r.kind === 'get').length);
console.log('import decls', imports.length, 'region 1-' + line(imports.at(-1).end));
console.log('class', line(cls.start) + '-' + line(cls.end));
const st = rows.find((r) => r.name === 'start');
console.log('start', st.start + '-' + st.end, 'span', st.span);
const stmts = st.node.value.body.body.map((s) => ({ a: line(s.start), b: line(s.end), txt: src.slice(s.start, s.start + 50).replace(/\n/g, ' ') }));
const loop = stmts.find((s) => s.txt.includes('setAnimationLoop'));
console.log('frameLoop', loop.a + '-' + loop.b, 'span', loop.b - loop.a + 1);
// ☠️ 段边界必须按【语句边界】取：下面打印每条顶层语句，人工/脚本据此定边界，
//    再验证 straddle=0（任何 (s.a < a && s.b >= a) || (s.a <= b && s.b > b) 都是切断）。
console.log('--- start 顶层语句（定段边界用）---');
for (const s of stmts) console.log('  ' + s.a + '-' + s.b + '  ' + s.txt.slice(0, 56));
// 跨段局部变量：把定好的 SECS 填进来后重跑这一段
const SECS = []; // 例：[['A',453,795],['B',796,974],…]
if (SECS.length) {
  const sm = eslintScope.analyze(ast, { ecmaVersion: 2024, sourceType: 'module', optimistic: true, directive: true, ignoreEval: true });
  const ms = sm.globalScope.childScopes.find((s) => s.type === 'module');
  const find = (b) => { let f = null; (function w(s) { if (s.block === b) f = s; for (const c of s.childScopes) w(c); })(ms); return f; };
  const ss = find(st.node.value);
  const sec = (l) => SECS.find(([n, a, b]) => l >= a && l <= b)?.[0] ?? '?';
  const all = []; (function w(s) { all.push(...s.references); for (const c of s.childScopes) w(c); })(ss);
  for (const v of ss.variables) {
    if (v.name === 'arguments') continue;
    const d = sec(line(v.defs[0].name.start)); const uses = new Set(); const writes = [];
    for (const r of all) if (r.resolved === v) { uses.add(sec(line(r.identifier.start))); if (r.isWrite()) writes.push(line(r.identifier.start)); }
    const cross = [...uses].filter((x) => x !== d);
    if (cross.length) console.log('CROSS', v.name, v.defs[0].type, d + '@' + line(v.defs[0].name.start), '→', cross.join(','), 'writes@' + writes.join(','));
  }
  for (const [n, a, b] of SECS) {
    const straddle = stmts.filter((s) => (s.a < a && s.b >= a) || (s.a <= b && s.b > b));
    console.log('SEC', n, a + '-' + b, 'stmts=' + stmts.filter((s) => s.a >= a && s.b <= b).length, straddle.length ? '✗ 切断 ' + JSON.stringify(straddle.map((s) => s.a + '-' + s.b)) : '✓');
  }
}
// 各组搬移区间：把组名单填进 GROUPS 后重跑（区间 = 前一个成员 end+1 .. 本成员 end）
const GROUPS = {}; // 例：{ debug:['memoryStats','renderStats',…] }
const blocks = rows.map((r, i) => ({ ...r, block: r.end - (i ? rows[i - 1].end : line(cls.start)) }));
for (const [gname, names] of Object.entries(GROUPS)) {
  const ms2 = blocks.filter((b) => names.includes(b.name)).sort((a, b) => a.start - b.start);
  const units = ms2.map((m) => { const i = blocks.findIndex((b) => b.name === m.name); const prev = i ? blocks[i - 1].end : line(cls.start); return [prev + 1, m.end]; });
  const ranges = []; for (const [a, b] of units) { if (ranges.length && a <= ranges.at(-1)[1] + 1) ranges.at(-1)[1] = b; else ranges.push([a, b]); }
  console.log('GROUP', gname, 'n=' + ms2.length, 'block=' + ms2.reduce((a, r) => a + r.block, 0), '区间:', ranges.map(([a, b]) => a + '-' + b).join(', '));
}
```

**重测流程**：① 跑脚本拿新的成员数/行号/语句表 → ② 按语句边界重定 9 段并验证 straddle=0
→ ③ 填 `SECS` 重跑拿跨段变量 → ④ 填 `GROUPS` 重跑拿搬移区间 → ⑤ 跑指纹脚本拿新 `count`
→ ⑥ 用新值更新本文 §3/§4 与实施计划。**跳过任何一步都会让计划在新 HEAD 上切断语句。**
