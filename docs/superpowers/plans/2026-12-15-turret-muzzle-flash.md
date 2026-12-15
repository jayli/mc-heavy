# 炮塔枪口火光 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 炮塔每次发射炮弹时在炮口闪一个 45ms 的星芒火光（复用共用材质，世界空间 billboard）。

**Architecture:** 泛化 `SoldierMuzzleFx` 池的可选参数（尺寸 / 深度测试 / 绘制序 / 是否带 blade，缺省逐位不变），`game.js` 为炮塔另建一个容量 20 的实例并在 `fireProjectile` 里触发；不写新 shader、不新建渲染类。

**Tech Stack:** three.js r185（TSL）、Playwright（WebGPU 像素）、Node 单测 runner。

**Spec:** `docs/superpowers/specs/2026-12-15-turret-muzzle-flash-design.md`

## Global Constraints

- 本轮**不 commit**（AGENTS.md：提交必须等明确指令）。
- 单一材质权威：复用 `render/muzzle-flash-material.js` 的 `createMuzzleFlashMaterial()`；**不改它的缺省值**（KV-9 / 士兵零回归）。
- `src/entities/turrets/turret-config.js` 属同构层（无 DOM、无 three，`check:arch` 守）。
- 短命特效 45ms：断言一律在开火调用后**同步立即取样**，取样前不得插 `await` 或 `waitForTimeout`。
- 时间基准只用 `performance.now()`，禁止 `Date.now()`。
- 不新增烘焙产物 / 贴图 / 音效；不改士兵、手枪/加特林、KV-9 的既有行为。
- 不跑 `npm test` 全套、不跑 `npm run bench`。
- 注释用中文；新单测文件同时注册 `src/tests/index.html` 与 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`，新 spec 归档到 `ENTITY`（`npm run check` 的 `check:data` 双向钉住）。
- 禁止用 `git checkout` 还原；负向验证的还原用 `cp` 副本。

## Review Focus

1. **空载 draw call**：20 个火光 group 常驻 scene —— 不开火时必须全部 `visible=false`。
2. **低帧率下火光一帧也不上屏**：`fire()` 必须当场写 `visible=true` + `uPower=1`，不能等下一帧 `update`。
3. **onFire 回调仍传 3 参**：`Game.fireProjectile` 不传 `nowMs` 的路径不得产生 NaN 时钟（默认 `performance.now()`）。
4. **水面倒影泄漏**：反射 pass 的 hidden 名单须包含 `turretMuzzleFx.meshes`。
5. **士兵缺省零回归**：泛化参数的缺省值必须保持 3 片（star + 2 blade）/ 0.24 / `depthTest:false` / `renderOrder:0`。

---

### Task 1: 泛化 `SoldierMuzzleFx` 池 + `TURRET_MUZZLE_FX` 常量

**Files:**
- Modify: `src/render/soldier-muzzle-fx.js`
- Modify: `src/entities/turrets/turret-config.js`（文件末尾追加导出）
- Modify: `src/tests/test-carbine-fx.js`（追加 2 条）
- Create: `src/tests/test-turret-muzzle-fx.js`
- Modify: `src/tests/index.html`（`test-turrets.js` 附近追加 import）
- Modify: `tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 里 `'test-carbine-fx.js'` 后追加 `'test-turret-muzzle-fx.js'`）

**Interfaces:**
- Consumes: `createMuzzleFlashMaterial({ depthTest })`（现有）、`CARBINE_FLASH_QUADS.star[0]`（0.24，现有）、`TURRET.maxTurrets`（20，现有）
- Produces:
  - `new SoldierMuzzleFx({ scene, capacity = 4, flashSize = CARBINE_FLASH_QUADS.star[0], depthTest = false, renderOrder = 0, withBlades = true })`
  - `export const TURRET_MUZZLE_FX = Object.freeze({ flashSize: 0.8, depthTest: true, renderOrder: 31, withBlades: false })`

**Steps:**

- [ ] Step 1: 写失败测试（`src/tests/test-carbine-fx.js` 追加两条）
  - `'士兵火光池: 缺省构造逐位不变（3 片 / 0.24 / depthTest false / renderOrder 0）'` —
    `new SoldierMuzzleFx({ scene })`：`_slots[0].group.children.length === 3`、
    `_slots[0].geometries.length === 3`、`material.depthTest === false`、
    `children[0].renderOrder === 0`、`children[0].geometry.parameters.width === 0.24`。
  - `'士兵火光池: 可选参数（炮塔泛化）生效'` —
    `new SoldierMuzzleFx({ scene, capacity: 20, flashSize: 0.8, depthTest: true, renderOrder: 31, withBlades: false })`：
    `capacity === 20`、`_slots.length === 20`、`_slots[0].group.children.length === 1`、
    `material.depthTest === true`、`children[0].renderOrder === 31`、
    `children[0].geometry.parameters.width === 0.8`、`fire([0,1,0], 1000)` → `activeCount() === 1`、
    `update(1060)` → `activeCount() === 0`。
- [ ] Step 2: 跑测试确认真红
  Run: `node tools/run-unit-node.mjs --only=test-carbine-fx.js`
  Expected: FAIL —— 第二条的 `children.length` 期望 1 实际 3（可选参数当前被解构丢弃）。
- [ ] Step 3: 实现可选参数（`src/render/soldier-muzzle-fx.js`）
  - 构造签名按 Interfaces；`createMuzzleFlashMaterial({ depthTest })`；star 几何边长为 `flashSize`；
    每个 mesh 设 `renderOrder`；`withBlades` 为 true 时才建 b1/b2 并把它们的几何 push 进 `geometries`。
  - 文件头注释注明：自 2026-12-15 起该池同时服务炮塔（炮塔实例 `withBlades:false`、`depthTest:true`、
    `capacity = TURRET.maxTurrets`）。
- [ ] Step 4: 追加 `TURRET_MUZZLE_FX`（`src/entities/turrets/turret-config.js` 末尾）
  值见 Interfaces（只写数字/布尔，不 import three）。
- [ ] Step 5: 新建 `src/tests/test-turret-muzzle-fx.js`（Tier 1，真实构造池）
  - `'TURRET_MUZZLE_FX: 星芒 / 深度测试 / 无 blade（用户 2026-12-15 裁定）'` —
    `depthTest === true`、`withBlades === false`、`renderOrder === 31`、
    `flashSize > 0.56`（炮管截面宽）、`flashSize > CARBINE_FLASH_QUADS.star[0]`。
  - `'炮塔火光池: 容量 = TURRET.maxTurrets，每 slot 只有一片星芒'` —
    `new SoldierMuzzleFx({ scene, capacity: TURRET.maxTurrets, ...TURRET_MUZZLE_FX })`：
    `capacity === TURRET.maxTurrets`、`_slots.length === TURRET.maxTurrets`、
    每 slot `group.children.length === 1`、`material.depthTest === true`、
    `children[0].renderOrder === TURRET_MUZZLE_FX.renderOrder`、
    `children[0].geometry.parameters.width === TURRET_MUZZLE_FX.flashSize`。
  - `'炮塔火光池: 开火当场点亮并写满功率（同步取样，不等 update）'` —
    `fx.fire([3, 4, 5], 1000, quat)` 后同步断言 `group.position` 逐位 `[3,4,5]`、
    `group.quaternion` 逐分量等于 quat（1e-9）、`group.visible === true`、
    `uniforms.uPower.value === 1`、`activeCount() === 1`。
  - `'炮塔火光池: 45ms 到期回收，空载全部隐藏'` —
    空载 `meshes.every(m => !m.visible)`；`fire` → `update(1060)` → `activeCount() === 0` 且全隐藏。
  - `'炮塔火光池: 各发独立 uniform；20 发满池后 FIFO 绕回不越界'` —
    连打 `TURRET.maxTurrets` 发（时间递增）→ `activeCount() === TURRET.maxTurrets`；
    `update` 到中间某时刻 → 各 slot `uPower` 不全相等；再打第 21 发 → `activeCount() === TURRET.maxTurrets`。
  - `'炮塔火光池: dispose 从 scene 摘干净'` — dispose 后 `scene.children.length === 0`。
  - `'炮塔火光材质: 复用共用火光工厂（不另写 shader）'` —
    `soldier-muzzle-fx.js` 源码含 `createMuzzleFlashMaterial`（Node `fs` / 浏览器 `fetch` 双路，同 `test-gun-muzzle-fx.js` 写法）。
- [ ] Step 6: 注册
  - `src/tests/index.html` 追加 `import './test-turret-muzzle-fx.js';`
  - `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE` 追加 `'test-turret-muzzle-fx.js'`
- [ ] Step 7: 跑测试与静态门
  Run: `node tools/run-unit-node.mjs --only=test-carbine-fx.js,test-turret-muzzle-fx.js`
  Expected: 退出码 0，末行 `[test:unit] ✓ 全部通过（passed=…）`
  Run: `npm run check`
  Expected: 退出码 0（check:arch / check:data / lint 均通过）

### Task 2: `game.js` 接线（装配 / 触发 / 更新 / 反射隐藏 / dispose）

**Files:**
- Modify: `src/core/game.js`（import / 装配 / `fireProjectile` / 帧循环 / 反射 hidden / dispose）
- Modify: `src/tests/test-turret-muzzle-fx.js`（追加 2 条 Game 原型壳测试）

**Interfaces:**
- Consumes: `TURRET_MUZZLE_FX`、`TURRET.maxTurrets`、`SoldierMuzzleFx`（Task 1）、`SOLDIER_FIRE_SOUND`
- Produces: `Game.turretMuzzleFx`（`SoldierMuzzleFx` 实例，容量 20）；
  `Game.prototype.fireProjectile(position, direction, turretId, nowMs = performance.now())`

**Steps:**

- [ ] Step 1: 写失败测试（`src/tests/test-turret-muzzle-fx.js` 追加）
  夹具：`Object.create(Game.prototype)` +
  `{ _projectileSeq: 0, entities: { spawn: (e) => { spawned.push(e); return e; } },
    audioManager: { play: (id, vol) => plays.push([id, vol]) },
    camera: Three PerspectiveCamera（设非恒等四元数并归一化）,
    turretMuzzleFx: 真实炮塔池 }`
  - `'Game.fireProjectile: 开火同步点亮炮塔枪口火光（位置/时间/四元数同源，弹丸与音效照旧）'` —
    调 `game.fireProjectile([3.5,4.2,-1.25], [0.6,0,0.8], 'turret-7', 5000)`；同步断言
    `activeCount() === 1`、active slot `group.position` 逐位等于传入 pos、`uPower === 1`、
    `visible === true`、`group.quaternion` 逐分量等于 `camera.quaternion`、
    `spawned.length === 1`（`type === 'projectile'`、`state.position` 同源）、`plays.length === 1`；
    `fx.update(5060)` 后 `activeCount() === 0`。
  - `'Game.fireProjectile: 不传 nowMs 时默认 performance.now()（onFire 仍传 3 参）'` —
    三参调用后 `activeCount() === 1`、`slot.bornAt` 有限且 `Math.abs(bornAt - performance.now()) < 1000`。
- [ ] Step 2: 跑测试确认真红
  Run: `node tools/run-unit-node.mjs --only=test-turret-muzzle-fx.js`
  Expected: FAIL —— `activeCount()` 期望 1 实际 0（`fireProjectile` 尚未接池）。
- [ ] Step 3: 改 `src/core/game.js`
  1. import：`import { TURRET, TURRET_MUZZLE_FX } from '../entities/turrets/turret-config.js';`
  2. `this.soldierMuzzleFx = new SoldierMuzzleFx({ scene: this.scene });` 之后：
     `this.turretMuzzleFx = new SoldierMuzzleFx({ scene: this.scene, capacity: TURRET.maxTurrets, ...TURRET_MUZZLE_FX });`
  3. `fireProjectile(position, direction, turretId, nowMs = performance.now())`：spawn 后
     `this.turretMuzzleFx?.fire(position, nowMs, this.camera.quaternion);`（与开火音效同级、
     **不受 `spawned === null` 门控**）；同步更新 JSDoc 第 4 参。
  4. 帧循环 `this.soldierMuzzleFx?.update(nowMs);` 之后：`this.turretMuzzleFx?.update(nowMs);`
  5. `_renderWaterReflection` hidden 名单 `if (this.gunMuzzleFx) ...` 附近：
     `if (this.turretMuzzleFx) hidden.push(...this.turretMuzzleFx.meshes);`
  6. dispose：`this.soldierMuzzleFx?.dispose();` 附近：`this.turretMuzzleFx?.dispose();`
- [ ] Step 4: 跑测试
  Run: `node tools/run-unit-node.mjs --only=test-carbine-fx.js,test-turret-muzzle-fx.js`
  Expected: 退出码 0，`✓ 全部通过`
  Run: `npm run check`
  Expected: 退出码 0

### Task 3: 真实页 spec（接线 + Tier 4 像素）+ 分档 + 文档

**Files:**
- Create: `tests/turret-muzzle-flash.spec.mjs`
- Modify: `tools/test-tiers.mjs`：`ENTITY` 加入 `'turret-muzzle-flash'`（放 `'projectiles'` 后）
- Modify: `docs/pitfalls.md`：末尾新增小节「## 炮塔枪口火光（2026-12-15）」
- Modify: `docs/roadmap.md`：版本表顶部新增 `v3.92` 行

**Interfaces:**
- Consumes: `window.__MC_GAME__.turretMuzzleFx`、`window.__MC_GAME__.fireProjectile(pos, dir, id, nowMs)`、
  `g.turrets.controllers()`、`g.placeTurret(origin)`、`g.zombies.spawn(...)`
- Produces: `tests/turret-muzzle-flash.spec.mjs`（5 条用例，ENTITY 档）

**Steps:**

- [ ] Step 1: 写 spec 骨架：本地复制 `waitWorldSettled`（同 `tests/projectiles.spec.mjs`）、
  `boot`（`/?vd=2&seed=12345`）、`findOriginInSpawnColumn` + `placeTurret` + spawn zombie 的
  setup 片段（照 `projectiles.spec.mjs` 的 `setupTurretAndZombie`；仓内无共享 helper）。
- [ ] Step 2: 用例 1 `真实炮塔开火 → 火光池被点亮，停火后到期回全隐藏`
  - setup 炮塔 + 丧尸 → `page.waitForFunction(() => window.__MC_GAME__.turretMuzzleFx._slots.some((s) => s.bornAt > -1e8), null, { timeout: 20_000, polling: 100 })`
    （`bornAt` 到期后仍保留 ⇒ 轮询不会漏掉 45ms 闪光）。
  - 断言：`fx.capacity === 20`（用页面内 `import('/src/entities/turrets/turret-config.js')` 取 `TURRET.maxTurrets` 对账，不写字面量）；
    被点亮的 slot `group.children.length === 1`、`material.depthTest === true`。
  - 销毁炮塔（`g.editor.setBlock({ x: anchor[0], y: anchor[1], z: anchor[2], id: 0 })`）并清除丧尸 →
    `waitForFunction(() => { const fx = g.turretMuzzleFx; return fx.activeCount() === 0 && fx.meshes.every((m) => !m.visible); })`（20s）。
- [ ] Step 3: 用例 2 `fireProjectile 同步点亮且位置逐位等于炮口`（同步 evaluate，短命特效）
  - evaluate：取任一 controller `c` → `const m = c.muzzle()`；`fx.clear()`；
    `g.fireProjectile(m.position, m.direction, id, 5000)`；同步读 `activeCount()`、
    active slot `group.position` 与 `m.position` 的逐分量差、`uPower`、`visible`、
    `group.children.length`、`material.depthTest`。
  - 断言：active=1、位置差 < 1e-9、power=1、visible=true、children=1、depthTest=true。
- [ ] Step 4: 用例 3 `反射 pass hidden 名单包含炮塔火光 meshes`
  - 照 `tests/pickaxe.spec.mjs` 判据 20 的触发方式：evaluate 内等 500ms 后读 `g._reflectHidden || []`
    是否包含 `g.turretMuzzleFx.meshes[0]`。若为 false，先打印 `_reflectEnabled` / hidden.length /
    `g.ocean?.plane` 状态再调整触发（朝向水平、等待跨过一次反射 tick），不得放宽为读源码。
- [ ] Step 5: 用例 4 `炮塔火光：是柔光星芒而不是白方块（Tier 4 像素）`
  - boot → 停帧循环 `g.renderer.setAnimationLoop(null)`；藏 HUD（`#hud-root` display none）、
    `g.ocean.plane.visible = false`、`g.projectileRenderer.mesh.visible = false`
    （炮弹拖尾与火光同点，不藏会污染像素 —— 同 gun-muzzle「先藏掉自带同色的宿主」）。
  - 相机固定：取相机位置前方的点 `pos`（距 6 格 + 上 0.6 格）作为炮口；`camera.updateMatrixWorld(true)`。
  - `g.fireProjectile(pos, dir, 'px', 1000)`；取 active slot，钉 `slot.uniforms.uSeed.value = 0.5`
    （星芒无随机 rotation/scale）；从 star mesh `Box3` 的角点投影得屏幕盒 `box`。
  - `shot(power)`：evaluate 写 `slot.uniforms.uPower.value = p; slot.group.visible = true;
    g.renderer.render(g.scene, g.camera);` → `waitForTimeout(200)` → PNG 截图；
    拍 `base = 0`、`full = 1.0`、`mid = 0.4`。
  - 用 `deltaStat`（照 `tests/gun-muzzle-fx.spec.mjs` 的增量统计：`d > 24` 计足迹、含 warm 增量）断言：
    - `box` 宽高 > 10px；
    - `delta > 200`、`delta / boxArea < 0.85`、`rowMax > 8`、`rowMin / rowMax < 0.8`、`warm > 0`；
    - `mid.delta < full.delta && mid.delta > 0`；
    - `blending === 1`（NormalBlending）、`lights === false`、`depthTest === true`。
  - 先 `console.log('TURRET FLASH PIXELS:', ...)` 打印实测再定阈值。
- [ ] Step 6: 用例 5 `炮塔火光：fire 当场就上屏，不靠下一帧 update（Tier 4 像素）`
  - boot → 停帧循环、藏 HUD / 海面 / 弹丸拖尾；相机固定朝前；用相机 right/up 轴与 `pos ± 0.45`
    投影得 `geo` 屏幕盒（照 gun-muzzle 的 `half` 投影法）。
  - `shot(fire)`：evaluate 内 `fx.clear()`；若 fire 则
    `g.fireProjectile(pos, dir, 'px', performance.now())`（**不写任何 uniform / visible**）；
    `g.renderer.render(g.scene, g.camera)` → wait 200 → screenshot。
  - 逐像素与 base 比较（阈值 24），断言 `geo` 宽高 > 20px、`delta > 200`。
- [ ] Step 7: 注册分档：`tools/test-tiers.mjs` 的 `ENTITY` 数组加 `'turret-muzzle-flash'`。
- [ ] Step 8: 跑 spec 与静态门
  Run: `npx playwright test tests/turret-muzzle-flash.spec.mjs`
  Expected: 5 passed，打印 `TURRET FLASH PIXELS` / `TURRET FLASH IMMEDIATE` 实测值。
  Run: `npm run check`
  Expected: 退出码 0（`[测试分档]` 计入新 spec）。
- [ ] Step 9: 负向验证（逐条注入 → 读回确认 → 对应断言必须 FAIL → `cp` 副本还原）
  - N1：注释掉 `fireProjectile` 的 `turretMuzzleFx?.fire(...)` → 用例 1 / 2 / 4 / 5 真红。
  - N2：把 `TURRET_MUZZLE_FX.depthTest` 改 false → 单测 + spec 的 depthTest 断言真红。
  - N3：注释掉帧循环 `this.turretMuzzleFx?.update(nowMs)` → 用例 1 的「到期回全隐藏」真红。
  - N4：去掉 `TURRET_MUZZLE_FX.withBlades = false`（或改 true）→ 单测 `children.length` 真红。
  - 还原后重跑 `node tools/run-unit-node.mjs --only=test-turret-muzzle-fx.js` 与 spec 确认全绿。
- [ ] Step 10: 文档
  - `docs/pitfalls.md` 末尾追加「## 炮塔枪口火光（2026-12-15）」小节：至少写「泛化池缺省零回归
    必须逐项钉死」、「炮弹拖尾与火光同点、像素用例须先藏 `projectileRenderer.mesh`」、
    「45ms 短命 + `bornAt` 到期后保留，可轮询不丢」；本轮实测的新坑一并写。
  - `docs/roadmap.md` 版本表顶部加 v3.92 行：用户 2026-12-15 请求、裁定「星芒火光」、
    复用共用材质、容量 20、depthTest true、无火星无 blade、验证命令结果。
