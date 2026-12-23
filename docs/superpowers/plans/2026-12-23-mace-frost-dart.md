# 战锤蓄力大招「飞冰」（Frost Dart）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 手持战锤长按（1s 静默 + 1s 蓄力，进入第 2 秒后松手）发射直线飞冰：飞行冰晶 + 双螺旋霜带拖尾 + 命中冰爆，命中单个实体扣 50，不破方块。

**Architecture:** 复用剑的蓄力状态机（`weapon-controller.js` 泛化为「带 `stormLance` 或 `frostDart` 的武器」）；松手帧用纯函数 `frostDartSweep`（唯一 DDA + 实体 raycastAll）算直线落点并只结算最近一个实体；渲染器 `FrostDartRenderer`（单槽、TSL）让冰晶从手点沿直线飞到落点并播命中冰爆（含 `onImpact` 一次性回调给 Game 撒碎冰 + 落点音）。

**Tech Stack:** ES modules、three r185 TSL `MeshBasicNodeMaterial`、浏览器单测 runner（Node 轻档 shim）、Playwright + WebGPU。

**Spec:** `docs/superpowers/specs/2026-12-23-mace-frost-dart-design.md`

## Global Constraints

- 中文注释；代码注释只写必要事实。
- 红线：数据唯一权威（伤害派生 `EXPLOSION_DAMAGE`，不再写 50）；无 three/DOM 的模块（`player/weapons/*`、`entities/*`）不得 import three；`render/*` 为 TSL `MeshBasicNodeMaterial`（不得 ShaderMaterial）；`vec3(c.r,c.g,c.b)` 显式拆分量；`Loop({start,end,type})` 不写裸数字；多层 `mix` 嵌套不链式；节点不与裸 JS 数字做算术（用 `.mul()`）；`Fn` 不返回多键对象。
- 时间基准 `performance.now()`，禁 `Date.now()`。
- 像素判据阈值在 1280×720 下标定；两侧藏 HUD / 蓄力环 / 武器视图模型；draw call 计数用 `?shadows=0&reflect=0`。
- 不跑 `npm test` 全套（非全局基础设施）。负向验证用 `cp` 副本还原，禁 `git checkout`。
- 不提交（未获提交指令）。

## Review Focus

- 蓄力静默期（<1s）不得有任何蓄力视觉/事件（剑的 R1 同款）。
- 短按（<1s）只挥锤，不发飞冰、不扣血。
- 飞冰不破坏方块、不击退、不破坏既有剑的 Storm Lance / Cinder Fall 行为与事件名。
- 遮挡：墙后实体不得掉血，`length` 截到方块；命中实体时截到实体表面。
- 渲染器 `onImpact` 只回调一次；重复施法无泄漏（mesh 数恒定、draw call 回基线）。

---

### Task 1: catalog 配置 + 纯函数 `frost-dart.js`

**Files:**
- Modify: `src/player/weapons/weapon-catalog.js`（`WEAPONS[MACE].frostDart`）
- Create: `src/player/weapons/frost-dart.js`
- Test: `src/tests/test-frost-dart.js`（含 catalog / sweep / controller）

**Interfaces:**
- `WEAPONS.mace.frostDart = { chargeDelaySeconds: 1.0, chargeSeconds: 1.0, range: 24, speed: 60, cooldown: 2.0, damage: EXPLOSION_DAMAGE, handOffset: [0.28,-0.22,0.55], debrisCount: 16, burstLifeSeconds: 0.8, chargeSound/readySound/fireSound/impactSound 及 volume }`
- `frostDartAxis(aim, cfg) -> { origin:number[3], target:number[3], length:number }`
- `frostDartSweep({world, entities, isHittable, aim, cfg}) -> { origin, target, length, impactKind:'entity'|'block'|'air', hits:[{id,type,dist}], normal:number[3]|null }`

- [ ] 写失败测试（catalog 值 / 派生 / 单槽关系式 / axis 手点 / sweep 四态：空、命中实体截断、墙挡实体、墙截断）
- [ ] 实现 catalog + `frost-dart.js`
- [ ] 跑 `node tools/run-unit-node.mjs --only=test-frost-dart.js` 通过

### Task 2: controller 泛化 + player/game 接线

**Files:**
- Modify: `src/player/weapons/weapon-controller.js`、`src/player/player.js`、`src/core/game.js`
- Test: `src/tests/test-frost-dart.js` 的 controller 段

- [ ] `chargeConfigOf(weapon)` = `weapon?.stormLance ?? weapon?.frostDart`；`pointerDown/select/update/_chargeStage/debugState` 全部经它取配置
- [ ] 起手/蓄满事件：剑 `storm-charge-*`（不变），战锤 `frost-charge-start/ready`
- [ ] `pointerUp`：`weapon.frostDart` 且阶段为 `'lance'`（越过静默期）→ `_fireFrostDart(aim, weapon)`（`entityQuery.sweepFrostDart`，未注入回落 `frostDartSweep` 的轴 + `hits: []`）
- [ ] `player._applyWeaponEffect`：`frost-charge-*` 播声音 return；`frost-dart` 播 fireSound + `frostDartRenderer.fire(effect, performance.now())`
- [ ] `game.js`：构造 `FrostDartRenderer`、注入 `weaponRuntime.frostDartRenderer`、`entityQuery.sweepFrostDart = (aim,cfg)=>this._frostDartSweep(aim,cfg)`、`_frostDartSweep` 调纯函数 + `damageEntity` 最近一个、帧循环蓄力段泛化（剑不变 / 战锤用 `frostDart` 的 cfg 与 `chargeOrigin`）、`_reflectHidden` 加 `frostDart.meshes`、`dispose`、`frostDartDebugState()`
- [ ] 测试：controller 段（静默期零事件、短按只挥锤、1.5s 松手发 `frost-dart` 且恰扣最近实体 50、不写方块不击退、切武器清蓄力、冷却门、recoil=0）

### Task 3: 渲染器（config / geometry / material / renderer）

**Files:**
- Create: `src/render/frost-dart-config.js`（three-free）、`frost-dart-geometry.js`、`frost-dart-material.js`、`frost-dart-renderer.js`
- Test: `src/tests/test-frost-dart-render.js`

- [ ] config：玩法量派生 catalog + 观感常量（配色、dartScale、卷转速度、拖尾长度/宽度、尖刺冠数量/尺度、星芒尺度/寿命、renderOrder 3）
- [ ] geometry：参数化冰晶本体（主冰枪 + 4 伴随 + 3 尾翼）、双螺旋 ribbon（10 条）、18 尖刺冠（aMeta delay）、星芒 quad
- [ ] material：TSL 三套（crystal / trail additive / spire emission），守全部 TSL 口径
- [ ] renderer：`FrostDartRenderer`（单槽；`fire(effect, nowMs)` 冻结 origin/dir/length/impactKind/normal/seed；`update(nowMs, dt, cameraQuat)` 推进飞行 → 到达帧 `_onImpact` 一次回调 `onImpact` → 播尖刺冠/星芒/碎冰 → 结束后全隐藏；`active`/`phase`/`meshes`；`dispose`）
- [ ] 单测：常量派生 / 单槽关系式 / mesh 空闲全隐藏 / dispose 清空 / 飞行中点 / 到达只回调一次 / 结束后全隐藏
- [ ] 注册：`src/tests/index.html` 加两条 import；`tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE` 加两个文件

### Task 4: E2E（logic + Tier 4 像素）+ 文档

**Files:**
- Create: `tests/frost-dart.spec.mjs`；Modify：`tools/test-tiers.mjs` ENTITY 档、`src/ui/settings-panel.js` 玩法文案、`docs/roadmap.md`、`src/tests/test-weapons.js`（mace 那条更新）

- [ ] logic：1.5s 松手发飞冰并扣 50；0.3s 短按不扣；墙挡；不破方块；命中帧事件接线
- [ ] Tier 4：藏 HUD/环/战锤视图模型，发光差（冷蓝白簇）+ draw call 回基线 + 连续三次无泄漏
- [ ] 验证：`npm run check`；Node 最小集；`npx playwright test tests/frost-dart.spec.mjs`；消费方 `test-storm-lance.js` / `test-cinder-fall.js` / `test-weapons.js`；负向注入 3 条真红；更新 roadmap。
