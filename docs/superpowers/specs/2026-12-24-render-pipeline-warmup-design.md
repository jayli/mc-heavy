# 启动期渲染预热（2026-12-24）

## 1. 问题

用户报告：游戏进行中**第一次**核爆、第一次切枪、第一次创建矿车/炮塔等都会卡顿一下，
第二次就好；要求把「用到的模型或资源」在游戏开始的 loading 阶段就预热好。
目标平台 x86（WGSL 编译更慢，卡顿更明显）。

## 2. 根因（读源码 + 探针核实）

- `three` 的 `WebGPURenderer` 正常渲染路径 `_renderObjectDirect` 首次遇到某条
  `(材质, 几何, 渲染上下文)` 组合时会走**同步** `device.createRenderPipeline()`
  （`vendor/three/three.webgpu.js:82546`，`promises === null` 分支）。x86 上 WGSL 编译 +
  管线校验耗时就是卡顿源。
- 场景里所有空闲特效池与实体池（核爆 `nukeFx` 7 mesh、`stormLance` 7、`frostDart` 7、
  `cinderFall` 8、`fireRing` 3、`spikeFx` 3、`fireworkRenderer`、`explosion*`、`carbineFx` 五池、
  `gunMuzzleFx`、`blockHitFx`、`blockCrack`、`turretRenderer` 9、`minecartRenderer` 2、
  丧尸/士兵/动物/苦力怕/Boss 池、`bladeSweep`、拖尾……）都约定**空闲 `visible=false`**
  （draw-call 归零铁律）。`visible=false` 的对象不进 render list ⇒ 首次使用时才编译管线。
- 切枪还额外有资源加载：`WeaponModelLoader.load()`（GLB fetch + 解析）、
  `PickaxeView.load()` / `MaceView.load()`（fetch png → 几何重建 + 贴图），这些都在
  `_initPlayerStart()` 里以 fire-and-forget 方式发起，而 loading 结束不等待它们。
- 探针实测（`?vd=2&seed=12345`）：启动可玩后 `renderer._pipelines.caches.size = 18`；
  184 个隐藏可渲染对象；仅 `compileAsync` 后为 132（探针 15：补一次真实 render 后到 178）。

## 3. 方案选型（用户已裁定）

| 方案 | 取舍 |
|---|---|
| **A. 全量异步预热（采用）** | `start()` 尾部、`worldReady` 之前（loading 遮罩仍在）：等武器模板/视图模型异步加载，临时解除全部 `visible=false` + `frustumCulled=false` + 临挂未挂载节点，`compileAsync(scene, camera)`（`createRenderPipelineAsync` + 逐对象 `yieldToMain`，不阻塞主线程），**再补一次真实 `render(scene, camera)`**，最后原样恢复。实测总耗时 ~450ms（Metal；x86 更长，正是要挪走的那笔开销）。 |
| B. 只编译可见场景 | 不解除隐藏 ⇒ 184 个隐藏对象仍走首用同步编译，不解决症状。 |
| C. 分帧懒编译 | 卡顿变小但仍在游戏进行中发生，不符合「loading 阶段预热好」。 |

范围裁定：
- **包含**：所有隐藏特效池/实体池/视图模型（含未挂载的 `carbineView.root`）、武器的模型
  模板（pistol / mag7 / minigun / Blockbench sword）、`pickaxe` / `mace` 视图模型、
  手臂皮肤贴图（`loadPlayerSkinTexture`）。
- **不包含**（用户裁定）：`StormRain` 保持关档惰建、零扫描口径；首次在面板打开雨天档仍可能
  卡一下。
- `?warm=0` 作为代码级隔离开关（B 类构造选项，不落盘），供 Tier 4 单变量对照/排查用。

## 4. 实现

新增 **`src/render/warmup.js`**（three 主线程；归属 render/ 而非 core/game/，因为它直接操作
Mesh/渲染器 / `compileAsync`，属渲染设施）。

导出：
- `WARMUP_WEAPON_IDS` = `WEAPON_ASSET_URLS` 全部键 + `WEAPON_IDS.SWORD`（红线 1：从既有权威派生，
  不写第二份字面量清单）。
- `loadWarmupWeaponTemplates(loader)`：逐个 `loader.load(id)`；单个失败只 warn 并过滤（不整体
  reject）。
- `warmRenderPipelines({ renderer, scene, camera, sunLight, extraNodes })`：核心步骤，见下。
- `warmupGameRenderPipelines(game)`：装配层编排（`?warm=0` 门控、`watchdog.notifyProgress()`、
  await 在飞 promise、挂 extraNodes、写 `game._warmupStats` / `warmupInProgress`）。

### 4.1 `warmRenderPipelines` 步骤

1. `extraNodes`（未挂到 scene 的节点：武器模板、未挂载的 `carbineView.root`）临时 `camera.add`。
2. `scene.traverse`：`visible === false` 的对象设 `true`（记原值）；可渲染对象
   （`isMesh|isSprite|isLine|isPoints`）里 `frustumCulled === true` 的设 `false`
   （否则世界坐标特效被视锥剔除 ⇒ 编不到）。
3. `sunLight.shadow.needsUpdate` 暂存并置 `false`（编译期 `ShadowNode.updateBefore` 会触发完整
   VSM 阴影 pass，不需要在预热里跑）。反射的 `reflectBase.updateBefore` 在 `ocean.js` 已被替换
   成空函数，无此副作用。
4. `scene.updateMatrixWorld(true)` → `await renderer.compileAsync(scene, camera)`（内部用
   `createRenderPipelineAsync`，失败只 warn）→ **`renderer.render(scene, camera)` 一次**。
5. `finally`：恢复 `shadow.needsUpdate`、`frustumCulled`、`visible`、摘掉临挂节点。

### 4.1b ☠️ 为什么必须补一次真实 render（实测推翻「只 compileAsync 就够」）

透明双面材质（`transparent && side===DoubleSide && forceSinglePass===false`，本仓 74 个材质 /
14 个池）在 `Renderer.renderObject` 里会**分两趟** `_handleObjectFunction`（先 BackSide、再
FrontSide）。而 `compileAsync` 的 `_createObjectPipeline` 只把任务对象**排队**、此时材质已复位
为 DoubleSide ⇒ 两趟任务都按 DoubleSide 编出**同一个缓存键**；真实渲染时两趟的 side 分别是
1 / 0，缓存键（含 `material.side`）对不上 ⇒ 管道缓存未命中 ⇒ 同步 `createRenderPipeline`。
实测只做 ①②③④ 的 compileAsync 部分时，逐对象揭示仍有 14 个池各新建 1~2 条管线。补一次
`render` 后：逐对象揭示 0 / 切 8 把武器 0 / 核爆 0。

试过并否掉的替代：`compileAsync` 后再把 DoubleSide 材质克隆成 BackSide / FrontSide 各编一趟
（克隆材质 key 含新 vertexProgram id，仍与真实材质对不上）。

### 4.1c ☠️ 预热必须在帧循环注册之前

探针 15：`compileAsync` 的每个 `await yieldToMain()` 期间 rAF 会插进来渲染已有场景，并可能
把预热临时解锁的可见性提前还原（补的那次 render 就成了 no-op、什么都不编）。本仓
`setAnimationLoop` 在 `_initWeatherAndHud()` 之后、`worldReady` 之前注册 ⇒ 预热放在
`_initWeatherAndHud` 尾部、`worldReady = true` 之前是安全的（此刻 rAF 未注册）。

### 4.2 接线

- `Game` 构造器新增 `warm = true` 选项 + `this._warmOption` + `this._warmupStats = null` +
  `this.warmupInProgress = false`；`main.js` 读 `const warm = params.get('warm') !== '0'`
  （B 类，与 `?shadows`/`?reflect` 同口径：只有 `'0'` 关）。
- `init-player.js`：
  - `_initPlayerStart()`：`pickaxeView.load()` / `maceView.load()` / `loadPlayerSkinTexture()`
    的 promise 存到 `this._pickaxeLoadPromise` / `_maceLoadPromise` / `_playerSkinPromise`
    （原 fire-and-forget 保留，预热 await 同一份，不重复 fetch）。
  - `_initWeatherAndHud()` 尾部（`setStormLighting` 之后、`worldReady = true` 之前）
    `await warmupGameRenderPipelines(this)`。
- `debug.js`：新增 `warmupStats()` 返回 `this._warmupStats`。
- `src/tests/test-game-split.js`：固定方法数 161→162 / 原型 181→182（新增 `warmupStats`）。
- `CLAUDE.md`：B 类构造选项表加 `warm`。
- `tools/test-tiers.mjs`：`ui` 档加 `warmup`；Node 白名单加 `test-warmup.js`；
  `src/tests/index.html` 注册 `test-warmup.js`。

### 4.3 不做 / 边界

- 不改任何池子的 `visible=false` 空闲约定、不改 draw call 基线（预热恢复后 draw call 回基线）。
- 不改 `ViewWeapon` / `Player.selectWeapon()` 的玩法语义。
- 预热失败不得阻断启动（整段 try/catch + console.warn）。
- 不 await `audioManager.preload()`（原本就在跑；不属 GPU 管线，且 28MB 音频会让 loading 明显变长）。

## 5. 验证

- Node 单测 `src/tests/test-warmup.js` **6 例**（模板清单派生 / 单条加载失败不整体 reject /
  可见性·剔除·临挂节点·shadow 恢复不变式 / compileAsync 抛错仍恢复并继续补 render /
  `?warm=0` 跳过并写 stats / 正常路径模板数与 carbine root）。
- E2E `tests/warmup.spec.mjs` **2 例**：
  ① 预热 stats 有值且无错、`hidden>0`、`culled>0`、`templates≥4`、管线数 >100；逐隐藏对象揭示 +
  切全部 8 把武器 + 首次核爆的管线净增长 **0**；恢复后隐藏对象仍隐藏（>50）、draw call <200；
  ② `?warm=0` 跳过（`stats = {skipped:true}`）且不阻断启动、未预热管线 <100。
- 负向验证（`cp` 副本还原 + sha256 核对）：N1 预热整段短路 ⇒ 用例① `hidden Expected > 0,
  Received 0` 真红；N2 去掉补 render ⇒ 用例② 报 38 个对象首次揭示新建管线真红。
- `npm run check` exit 0（0 error / 651 warnings = 既有基线）；`test-game-split.js` 3/3。
