# 用手摸小动物（touch passive mobs）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 徒手左键对准 10 格内的猪/牛/羊时，摸它一下 —— 整只变红 200ms + 沿视线水平方向被推开 1 格（渲染 ~0.2s ease-out 追平），不扣血、不逃跑。

**Architecture:** 与矿车拾取完全同一手法：`Player.digBlock()` 里加一段 passive 分流（`EntityManager.raycast` + 与主射线比最近距离），装配层 `Game.touchPassive()` 算方向，`PassiveService.touch()` 只写 `position` + `flashedUntil`。位移与丧尸击退共用 `displaceGroundEntity`（碰撞二分回退）+ `reindexColumn` + `onKnockback` → 渲染层 `KnockbackEase`。

**Tech Stack:** 原生 ES module + three r185.1（WebGPU）；单测 = 自研 runner（`src/tests/`），E2E = Playwright。

**Spec:** `docs/superpowers/specs/2026-12-03-passive-mob-touch-design.md`

## Global Constraints

- 射程 `PASSIVE.touchRange = 10`（格）；位移 `PASSIVE.touchDistance = 1.0`（格）；红闪复用 `PASSIVE.flashMs = 200`（ms）。三个数字唯一权威在 `src/entities/passive/passive-config.js`。
- 时间基准一律 `performance.now()`，**禁 `Date.now()`**（两个基准差约 17 亿毫秒 ⇒ 红闪判定恒真、永不消退）。
- 依赖方向：`src/player/` 与 `src/entities/` **不得** import `src/render/` 或 `src/core/`；服务与回调全部由 `game.js` 注入。`src/entities/**` 是 Worker 同构层：无 DOM、无 three。
- 实体命中唯一入口 `EntityManager.raycast()`（红线 6，禁 `THREE.Raycaster`）；地形命中唯一入口 `player/raycast.js` 的 `raycastVoxel()`。
- touch **不写** `mode` / `fleeUntil` / `fleeDir` / `health`；不播音效、不弹伤害数字、不新增任何烘焙产物。
- 持枪 / 持剑左键语义、矿车拾取优先级、TNT 引爆分支、挖块逻辑一字不改。
- 中文注释；不新增无关文案。HUD 操作说明加字必须实测行宽 < 310px（面板固定 330px − 20 padding）。
- 每个 Task 结束跑 `npm run check`；**不跑 `npm test` 全套**、**不跑 bench**（不碰热路径）。
- 负向验证用 `edit` 注入 + 读回源码确认落地 + `cp` 副本还原（**禁 `git checkout`、禁 `sed -i`**）。注入期间只跑 Node 单测，浏览器批次必须等还原后再起。

## Review Focus

1. **动物贴墙 / 站在 1 格凹角里被摸** —— 不得被推进方块（应少走或不动），不得因为「走不动」而抛错或吞掉红闪。→ Task 1 Step 1 的撞墙用例 + Task 4 的凹角用例。
2. **动物被摸过 16 格 column 边界** —— 派生索引必须跟着迁移，否则旧列卸载时它在玩家眼前消失。→ Task 1 Step 1 的跨列用例。
3. **准心正对动物但它身后就是方块 / 动物在墙后** —— 墙后摸不到；命中动物时不得顺带挖掉它身后的方块。→ Task 3 Step 1 的遮挡与零写入用例、Task 4 的对应 E2E。
4. **同一只动物连摸两次、以及摸完立刻挨枪** —— 位移每次都发生；200ms 无敌帧是既有语义（复用红闪的必然结果），不得因此让第二次摸「毫无反应」。→ Task 1 Step 1 的连摸用例。
5. **多只动物同屏，只摸准心那只** —— 其余动物的渲染偏移必须恒 0（共享一份 `KnockbackEase` 会互相打断）。→ Task 2 Step 1 的多实例用例。

---

### Task 1: 服务层 touch + 位移三件套（碰撞 / 索引 / 上报）

**Files:**
- Modify: `src/entities/passive/passive-config.js`（`PASSIVE` 表末尾追加两项）
- Modify: `src/entities/passive/passive-system.js`（`knockback()` 与新增 `touch()`）
- Test: `src/tests/test-passive.js`（文件末尾追加）

**Interfaces:**
- Consumes: `displaceGroundEntity(world, position, dx, dz, halfWidth, height)` from `../zombies/zombie-navigation.js`（已 import `physicsStepAabb`，同一模块）；`PASSIVE_AABB_BY_SPECIES` / `PASSIVE_SPECIES`（本文件已有）。
- Produces:
  - `PASSIVE.touchRange: number = 10`、`PASSIVE.touchDistance: number = 1.0`
  - `PassiveService.touch(id: string, dx: number, dz: number, nowMs: number): boolean`
  - `PassiveService.knockback(id, dx, dz): boolean`（签名不变，行为补齐碰撞 / reindex / 实际位移上报）
  - 构造器已支持的 `onKnockback?: (id, dx, dz) => void` 现在对 **touch 与 knockback 两条路径**都上报**实际**位移

- [ ] **Step 1: 写失败测试**

在 `src/tests/test-passive.js` 末尾追加（`makeService` / `assertClose` 已在文件内）。
⚠️ 撞墙用例的墙必须**紧贴动物前进方向**且高度覆盖身体：`floorY` 是脚底，墙占 `floorY` 与 `floorY+1` 两层。

```js
test('被动生物 touch: 只置红闪 + 位移，不进逃跑态、不扣血', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  const before = svc.get(id).state;
  assertEqual(svc.touch(id, 1, 0, 5000), true, '开阔地必须推得动');
  const after = svc.get(id).state;
  assertClose(after.position[0], before.position[0] + 1, 1e-9, 'x 位移 1 格');
  assertClose(after.position[2], before.position[2], 1e-9, 'z 不动');
  assertEqual(after.flashedUntil, 5000 + PASSIVE.flashMs, '红闪截止时刻');
  assertEqual(after.health, before.health, 'touch 不扣血');
  assertEqual(after.mode, 'wander', 'touch 不得进逃跑态');
  assertEqual(after.fleeUntil, before.fleeUntil, 'touch 不得写 fleeUntil');
});

test('被动生物 touch: 撞墙二分回退（不进方块），完全走不动仍置红闪', () => {
  const { svc, world, reg, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  // 墙紧贴 +X 侧：x=9 起两层实心（猪半宽 0.45 ⇒ 最多走到 8.55）
  for (let x = 9; x < 12; x++) {
    for (let y = floorY; y <= floorY + 1; y++) world.setBlock(x, y, 8, reg.idOf('stone'));
  }
  assertEqual(svc.touch(id, 1, 0, 1000), true, '二分回退后仍有微小位移');
  const p = svc.get(id).state.position;
  // 实测值（直跑 displaceGroundEntity 核实）：8 次二分 ⇒ x=8.546875（位移 0.046875）。
  // 不钉公式只钉区间：改二分数会改变具体值，但「不进墙 + 确实少走」是语义。
  assertTrue(p[0] < 8.56, `不得进墙，实测 x=${p[0]}`);
  assertTrue(p[0] > 8.5, `前提：应少走而不是零位移，实测 x=${p[0]}`);
  // 完全走不动 ⇒ false，但红闪仍置上（玩家看到了回应）。
  // ☠️ **动物必须预先贴死墙**（已实测）：二分回退总能找到「能走的最远处」，
  //    四面围住但中心留缝时仍会走 0.047 格（返回 true）。取 x=8.549：
  //    静止时 8.549+0.45=8.999 不撞，而最小步长 1/256 已撞 ⇒ lo 恒 0 ⇒ 位置逐位未变。
  const flush = svc.spawn([8.549, floorY, 12.5], { species: 'pig' });
  for (let y = floorY; y <= floorY + 1; y++) world.setBlock(9, y, 12, reg.idOf('stone'));
  assertEqual(svc.touch(flush, 1, 0, 2000), false, '完全走不动 ⇒ false');
  assertClose(svc.get(flush).state.position[0], 8.549, 1e-12, '位置逐位未变');
  assertEqual(svc.get(flush).state.flashedUntil, 2000 + PASSIVE.flashMs, '走不动也要红闪');
});

test('被动生物 touch: 跨 column 后派生索引迁移（旧列不留残影）', () => {
  const { svc, entities, floorY } = makeService();
  const id = svc.spawn([15.5, floorY, 8.5], { species: 'pig' });
  assertEqual([...entities.entitiesInColumn('0,0')].length, 1, '前提：出生挂在 0,0');
  assertEqual(svc.touch(id, 1, 0, 1000), true);
  assertTrue(svc.get(id).state.position[0] >= 16, '前提：确实跨过边界');
  assertEqual([...entities.entitiesInColumn('0,0')].length, 0, '旧 column 索引须清');
  assertEqual([...entities.entitiesInColumn('1,0')].length, 1, '新 column 索引须建');
});

test('被动生物 touch: 连摸两次位移累加；摸完 200ms 内挨枪走既有无敌帧；留尸期不可摸', () => {
  const { svc, floorY } = makeService();
  const id = svc.spawn([4.5, floorY, 4.5], { species: 'sheep' });
  const hp0 = svc.get(id).state.health;
  svc.touch(id, 1, 0, 1000);
  const mid = svc.get(id).state.position[0];
  svc.touch(id, 1, 0, 1050);   // 红闪未退（无敌帧内），位移仍须发生
  assertClose(svc.get(id).state.position[0], mid + 1, 1e-9, '第二次仍推 1 格');
  // 已知副作用（复用红闪的必然结果，设计稿 §5 已判定可接受）：
  assertEqual(svc.damage(id, 3, 1100).health, hp0, '摸完 200ms 内挨枪不扣血');
  // ☠️ 参系是**第二次** touch（1050）的 flashedUntil=1250，不是第一次的 1200
  assertEqual(svc.damage(id, 3, 1050 + PASSIVE.flashMs + 1).health, hp0 - 3, '帧外正常扣血');
  svc.damage(id, 999, 3000);
  assertEqual(svc.touch(id, 1, 0, 4000), false, '留尸期不可摸');
});

test('被动生物 knockback: 与 touch 共用碰撞与索引（剑砍不再进墙）', () => {
  const { svc, entities, world, reg, floorY } = makeService();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'cow' });
  for (let x = 9; x < 12; x++) {
    for (let y = floorY; y <= floorY + 1; y++) world.setBlock(x, y, 8, reg.idOf('stone'));
  }
  svc.knockback(id, 0.9, 0);
  assertTrue(svc.get(id).state.position[0] < 8.56, '剑击退也不得进墙');
  assertEqual(svc.get(id).state.mode, 'flee', '剑击退的逃跑语义不变');
  const far = svc.spawn([15.5, floorY, 12.5], { species: 'cow' });
  svc.knockback(far, 1, 0);
  assertEqual([...entities.entitiesInColumn('1,0')].length, 1, '剑击退跨列也要迁移索引');
});

test('被动生物: onKnockback 上报的是实际位移（撞墙时小于请求值）', () => {
  const seen = [];
  const { svc, world, reg, floorY } = makeService({ onKnockback: (id, dx, dz) => seen.push([id, dx, dz]) });
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  for (let x = 9; x < 12; x++) {
    for (let y = floorY; y <= floorY + 1; y++) world.setBlock(x, y, 8, reg.idOf('stone'));
  }
  svc.touch(id, 1, 0, 1000);
  assertEqual(seen.length, 1, '必须上报一次');
  // 实测（displaceGroundEntity 直跑核实）：请求 1.0 格、实际上报 0.046875 格
  assertTrue(seen[0][1] > 0 && seen[0][1] < 0.1, `上报实际位移，实测 ${seen[0][1]}`);
});
```

- [ ] **Step 2: 跑测试确认它红**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: FAIL —— `svc.touch is not a function`（6 条新用例），且 knockback 撞墙那条报 `不得进墙`。

- [ ] **Step 3: 实现**

`passive-config.js` 的 `PASSIVE` 表追加两项（注释写清用户裁定与射程语义）：
`touchRange: 10`、`touchDistance: 1.0`。

`passive-system.js`：
- import 追加 `displaceGroundEntity`（与 `physicsStepAabb` 同一模块 `../zombies/zombie-navigation.js`）。
- 新增私有方法 `_displace(id, dx, dz)`：查实体（类型须 passive、非 dead）→ `displaceGroundEntity(this.world, st.position, dx, dz, spec.width, spec.height)`（`spec = PASSIVE_SPECIES[st.species]`）→ 位置未变返回 `{ok:false, st}`；否则返回 `{ok:true, st, next, adx, adz}`（`adx/adz` = 实际位移）。**不写 state**，由两个调用方各自决定还写什么。
- `touch(id, dx, dz, nowMs)`：`now = Number.isFinite(nowMs) ? nowMs : 0`；先取实体与 state（未知 id / 类型不符 / dead ⇒ false）；**先置红闪**（`flashedUntil = now + PASSIVE.flashMs`）再算位移，走 `_displace`；成功则 `entity.state = createPassiveState({...st, position: next, flashedUntil})` + `entities.reindexColumn(id)` + `_onKnockback?.(id, adx, adz)` 并返回 true；走不动则只写 `flashedUntil` 并返回 false。**不写** `mode/fleeUntil/fleeDir/health`。
- `knockback(id, dx, dz)`：改走同一个 `_displace`，保留既有 flee 语义（`fleeDir: [dx,dz]`、`mode:'flee'`、`fleeUntil = this._nowMs + PASSIVE.fleeSeconds*1000`），新增 `reindexColumn` 与「上报**实际**位移」。
- ⚠️ 红闪与位移必须经 `createPassiveState` 重建（不原地改）—— 原地改会让跨列迁移判据的 before/after 同源。

- [ ] **Step 4: 跑测试确认它绿**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: PASS（原有用例 + 6 条新用例，`failed=0`）

- [ ] **Step 5: 静态门**

Run: `npm run check`
Expected: exit 0（lint 0 error；warnings 与基线同级）

- [ ] **Step 6: 负向验证（两条，逐条注入 → 跑 → 还原）**

① 把 `_displace` 里的 `displaceGroundEntity(...)` 换成裸加法 `[st.position[0]+dx, st.position[1], st.position[2]+dz]` ⇒ 撞墙两条必须真红。
② 删掉 `touch` 里的 `this.entities.reindexColumn(id)` ⇒ 跨列那条必须真红。
每次用 `edit` 注入、`read` 读回确认落地、`cp` 副本还原后复跑至绿。

---

### Task 2: 渲染层退避补间（KnockbackEase）

**Files:**
- Modify: `src/render/passive-renderer.js`
- Test: `src/tests/test-passive.js`（继续追加）

**Interfaces:**
- Consumes: `KnockbackEase` from `./knockback-ease.js`（`trigger(dx,dz)` / `update(dt)` / `offsetX` / `offsetZ`）；Task 1 的 `PassiveService.touch`。
- Produces:
  - `PassiveRenderer.noteKnockback(id: string, dx: number, dz: number): boolean`（无 slot ⇒ false）
  - `PassiveRenderer.knockOffsetXOf(id: string): number` / `knockOffsetZOf(id: string): number`（只读诊断，与既有 `liftOffsetOf(id)` 同按 **id** 取，不是 slot）

- [ ] **Step 1: 写失败测试**

追加到 `src/tests/test-passive.js`（`makeLiftFixture` / `matrixYOf` 已在文件内；本 Task 需要一个读 x 的同构助手）。
⚠️ 判据必须落在**实例矩阵**上：只断言内部 offset 时，「算对了但 `_writeSlot` 不减 offset」仍全绿（v3.61 上台阶缓动踩过）。
⚠️ `slotOf(id)` 必须在**首次 `sync` 之后**取（差集驱动，spawn 当刻读 −1）。

```js
/** 取某 id 的 body 部件实例矩阵 x（真实发布值） */
function matrixXOf(renderer, id, species = 'pig') {
  const slot = renderer.slotOf(id);
  const m = new THREE.Matrix4();
  renderer.meshesBySpecies[species].body.getMatrixAt(slot, m);
  return m.elements[12];
}

test('被动生物渲染: 摸一下那帧渲染 x 滞后于物理 x（不是瞬移）', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  const x0 = svc.get(id).state.position[0];
  const dx = 1.0;
  svc.touch(id, dx, 0, 1000);
  // 装配层在这里做的事：把实际位移喂给渲染器
  renderer.noteKnockback(id, dx, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  const physX = svc.get(id).state.position[0];
  assertClose(physX, x0 + dx, 1e-9, '前提：权威位置瞬时到位');
  const renderX = matrixXOf(renderer, id);
  assertTrue(renderX < physX - 0.5, `渲染 x 须滞后（渲染 ${renderX} / 物理 ${physX}）`);
  assertTrue(renderX >= x0 - 1e-6, `渲染 x 不得退到旧位置之前（${renderX} < ${x0}）`);
});

test('被动生物渲染: 退避单调追平并最终精确收敛到物理位置', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const id = svc.spawn([8.5, floorY, 8.5], { species: 'cow' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  svc.touch(id, 1, 0, 1000);
  renderer.noteKnockback(id, 1, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  let prev = -Infinity;
  // ⚠️ 60 帧 @120Hz = 500ms，不是 250ms（已数值核实）：DECAY_RATE=12 且 CUTOFF=0.004 格
  //    ⇒ 250ms 残差 0.0498、460ms 残差 0.0040（未归零）、逐帧衰减到第 56 帧（466.7ms）才归零。
  for (let i = 1; i <= 60; i++) {
    renderer.sync(svc.activeEntities(), 1000 + i * 1000 / 120, 1 / 120);
    const x = matrixXOf(renderer, id, 'cow');
    assertTrue(x >= prev - 1e-9, `须单调追平，第 ${i} 帧 ${x} < ${prev}`);
    prev = x;
  }
  assertClose(renderer.knockOffsetXOf(id), 0, 1e-9, '收敛后 offset 精确归零');
  assertClose(prev, svc.get(id).state.position[0], 1e-6, '收敛后渲染 x == 物理 x');
});

test('被动生物渲染: 多只动物互不干扰（逐 slot 独立 KnockbackEase）', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  const b = svc.spawn([4.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  svc.touch(a, 1, 0, 1000);
  renderer.noteKnockback(a, 1, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  assertTrue(renderer.knockOffsetXOf(a) !== 0, 'A 被摸须有滞后');
  assertEqual(renderer.knockOffsetXOf(b), 0, 'B 未被摸，offset 恒 0');
  assertClose(matrixXOf(renderer, b), 4.5, 1e-9, 'B 渲染 x 恒等于物理 x');
});

test('被动生物渲染: slot 复用不继承上一只的退避偏移', () => {
  const { svc, floorY, renderer } = makeLiftFixture();
  const a = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 0, 1 / 120);
  const slot = renderer.slotOf(a);
  svc.touch(a, 1, 0, 1000);
  renderer.noteKnockback(a, 1, 0);
  renderer.sync(svc.activeEntities(), 1000, 1 / 120);
  assertTrue(renderer.knockOffsetXOf(a) !== 0, '前提：旧实例留有滞后');
  svc.despawnColumn('0,0');                              // 必须走 service（entities.despawn 不归还 slot）
  renderer.sync(svc.activeEntities(), 1050, 1 / 120);
  const b = svc.spawn([8.5, floorY, 8.5], { species: 'pig' });
  renderer.sync(svc.activeEntities(), 1100, 1 / 120);
  assertEqual(renderer.slotOf(b), slot, '前提：slot 被复用');
  assertEqual(renderer.knockOffsetXOf(b), 0, '新实例不得继承上一只的 knock offset');
});

test('被动生物渲染: noteKnockback 对未渲染 id 返回 false（不抛错）', () => {
  const { renderer } = makeLiftFixture();
  assertEqual(renderer.noteKnockback('never', 1, 0), false);
});
```

- [ ] **Step 2: 跑测试确认它红**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: FAIL —— `renderer.noteKnockback is not a function`（5 条）。

- [ ] **Step 3: 实现**

`passive-renderer.js`（照 `soldier-renderer.js:151-156,194,215-217,290-295` 逐条同形）：
- import `KnockbackEase` from `./knockback-ease.js`。
- `_poses` 每项加 `knock: new KnockbackEase()`（逐 slot 一份，注释写清共享会互相打断）。
- `sync()` 的「实例复用给新实体」分支里加 `pose.knock.offsetX = 0; pose.knock.offsetZ = 0;`。
- `_writeSlot()` 里 `pose.knock.update(dt)`，并把 `_root.position.set(...)` 的 x/z 改成
  `state.position[0] - pose.knock.offsetX` / `state.position[2] - pose.knock.offsetZ`（y 项与既有 `lift.offset + drop` 一字不动）。
- 新增 `noteKnockback(id, dx, dz)`（无 slot ⇒ false，否则 `pose.knock.trigger(dx,dz)` 返回 true）与
  `knockOffsetXOf(id)` / `knockOffsetZOf(id)`（无 slot ⇒ 0）。

- [ ] **Step 4: 跑测试确认它绿**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Expected: PASS（`failed=0`）

- [ ] **Step 5: 负向验证**

把 `_writeSlot` 的 x 改回 `state.position[0]`（不减 offset）⇒「摸一下那帧渲染 x 滞后」与「单调追平」必须真红，而 `knockOffsetXOf` 那条仍绿（证明矩阵级判据有独立判别力）。`edit` 注入 + 读回 + `cp` 还原。

---

### Task 3: 玩家入口 + 装配层接线

**Files:**
- Modify: `src/player/player.js`（构造器参数与字段、`_raycastPassive()`、`digBlock()`）
- Modify: `src/core/game.js`（`PassiveService` 的 `onKnockback`、Player 注入 `passives`、新增 `touchPassive()`）
- Create: `src/tests/test-passive-touch.js`
- Modify: `src/tests/index.html`（注册新测试文件）

**Interfaces:**
- Consumes: Task 1 的 `PASSIVE.touchRange` / `PASSIVE.touchDistance` / `PassiveService.touch`；Task 2 的 `PassiveRenderer.noteKnockback`。
- Produces:
  - `new Player({ ..., passives, onTouchPassive })`；`player.passives`（缺省 null ⇒ 摸不了，fixture 安全）
  - `Player._raycastPassive(): {id:string, dist:number}|null`
  - `Player.touchPassive(id: string): boolean`（透传注入的 `onTouchPassive`，未注入 ⇒ false）
  - `Game.touchPassive(id: string): boolean`

- [ ] **Step 1: 写失败测试**

新建 `src/tests/test-passive-touch.js`。**它需要 DOM**（`Player._bindInput` 挂 `window` 监听）⇒ **不进** `UNIT_NODE_SAFE`，只注册 `index.html`（`check:data` 的注册门会要求这一步）。
夹具照 `test-player-place.js` 的 `makeFixture`（真实 `WorldData` + 记录调用的 fake editor），另加真实 `EntityManager` + `PassiveService`；Game 侧用 `Object.create(Game.prototype)` 造壳（照 `test-tnt-chain.js`，只注入 `entities` / `passives` / `player`）。
**Player 夹具必须把两条注入都接上**：`passives: svc` 与 `onTouchPassive: (id) => game.touchPassive(id)`
—— 只接前者会让 `Player.touchPassive` 恒返回 false，用例 1 因错误原因红。
相机姿态用真实 three 对象（本文件可 import three，与 `test-passive.js` 同）。

用例清单（每条都要有「前提」断言，防恒真）：
1. `徒手左键命中 10 格内动物 ⇒ 摸到且不挖它身后的方块`：`player.passives = svc`；动物在 5 格外、身后 6 格放 stone；`player.target` 由真实 `raycastVoxel` 算出（照 `setTestAim` 的姿态流程）；调 `player.digBlock({})` ⇒ 动物 `flashedUntil > now`、位置 +1 格、`editor.calls.length === 0`、那格 stone 仍在。
2. `超出 10 格 ⇒ 摸不到，照常挖块`：动物在 12 格外 ⇒ `flashedUntil === 0`，`editor.calls.length === 1`（前提：射线确实命中了方块）。
3. `动物在墙后 ⇒ 摸不到`：动物 5 格外、墙在 3 格外 ⇒ `flashedUntil === 0` 且挖掉的是墙。
4. `ctrl+左键不被 touch 吞掉（TNT 引爆优先）`：`player.minecarts = null`、target 为 TNT 格、动物在视线上更近 ⇒ `digBlock({ctrl:true})` 仍触发 `igniteTnt`（注入的 `_onIgniteTnt` 计数 +1）且动物 `flashedUntil === 0`。
   **这是定稿选择不是二选**：passive 分流门控 `!mods.ctrl` —— ctrl 是明确的「引爆/激活」修饰意图，不得被摸吞掉（同矿车分支那条「ctrl 未命中不得 return」的理由）。
5. `Game.touchPassive: 方向背离玩家、距离取 PASSIVE.touchDistance`：造壳 + 真实 svc，玩家 `physics.pos` 在动物 −Z 侧 3 格 ⇒ 位移沿 +Z、长度 ≈ `touchDistance`。
6. `Game.touchPassive: 水平重合 ⇒ false 不猜方向`；`未知 id / 非 passive 类型 ⇒ false`。
7. `未注入 passives（fixture）⇒ digBlock 行为与改动前一致`：`player.passives = null`，命中方块照常挖掉。

- [ ] **Step 2: 注册并跑测试确认它红**

在 `src/tests/index.html` 的 `import './test-passive.js';` 之后加 `import './test-passive-touch.js';`。
Run: `npm run check`（注册门先绿）

浏览器侧单文件验证用一次性探针（`tests/unit-fast.spec.mjs` 跑整个轻档 600s、`harness` 跑整页，都太重）。
新建 `tests/tmp-unit-one.spec.mjs`，内容如下（`?only=` 支持文件名，见 `src/tests/runner.js` 的 `selectSuites`）：

```js
import { test, expect } from 'playwright/test';
const FILE = process.env.MC_UNIT_FILE || 'test-passive-touch.js';
test(`浏览器单测单文件：${FILE}`, async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`/src/tests/index.html?only=${FILE}`);
  await page.waitForFunction(() => window.__MC_TEST_RESULTS__ !== undefined, null, { timeout: 150_000 });
  const r = await page.evaluate(() => window.__MC_TEST_RESULTS__);
  const cases = r.suites.flatMap((s) => s.tests);
  console.log(JSON.stringify(cases.filter((t) => t.status === 'failed'), null, 2));
  expect(r.selectionError ?? null).toBeNull();
  expect(cases.length).toBeGreaterThan(0);
  expect(r.failed).toBe(0);
});
```

Run: `MC_ALLOW_TMP=1 npx playwright test tests/tmp-unit-one.spec.mjs`
Expected: FAIL —— `player.passives` 未注入 / `Game.touchPassive` 未定义 ⇒ 用例 1/5/6 红。
⚠️ 该探针**不提交**（`tmp-*` 已 gitignore + testIgnore），Task 5 收尾时按 literal 路径删除。

- [ ] **Step 3: 实现 player 侧**

- 构造器参数列表追加 `passives = null`，字段 `this.passives = passives`（注释照 `minecarts` 那条：注入而非反向依赖）。
- import 追加 `PASSIVE_TYPE` 与 `PASSIVE`（from `../entities/passive/passive-config.js`，与既有 `MINECART_*` 同手法 —— config 是纯数据，不违反同构层约束）。
- 新增 `_raycastPassive()`：形状逐条照 `_raycastMinecart()`，射程换 `PASSIVE.touchRange`、predicate 换 `entity.type === PASSIVE_TYPE`，遮挡判据同样是 `if (this.target && this.target.hit && !(hit.dist < this.target.dist)) return null`。
- `digBlock()`：在矿车分支之后、`if (!this.target) return;` **之前**插入
  ```js
  // ctrl+左键是「引爆/激活」修饰意图，不得被摸吞掉（同矿车分支的理由）
  if (this.passives && !mods.ctrl) {
    const pet = this._raycastPassive();
    if (pet) { this.touchPassive(pet.id); return; }
  }
  ```
  ⚠️ 未命中时**不得 return**（要继续走 TNT / 挖块）。`viewArm.swing()` 已在最前 ⇒ 摸的时候照样挥手，不新增挥动调用。
- 新增 `Player.touchPassive(id)`：`return this._onTouchPassive ? this._onTouchPassive(id) : false;`
  —— 与 `igniteTnt` 同手法（注入回调 `onTouchPassive`，Player 不 import core）。构造器同时加 `onTouchPassive = null` 参数与 `this._onTouchPassive` 字段。

- [ ] **Step 4: 实现装配层**

`game.js`：
- `new PassiveService({...})` 追加 `onKnockback: (id, dx, dz) => this.passiveRenderer?.noteKnockback(id, dx, dz)`（闭包延迟取值 —— 本行早于 renderer 创建，击退发生时它必已就位；照龙/焰魔那两行）。
- `new Player({...})` 追加 `passives: this.passives` 与 `onTouchPassive: (id) => this.touchPassive(id)`。
- 新增 `touchPassive(id)`：查实体（未知 / 非 `PASSIVE_TYPE` ⇒ false）→ 取 `this.player?.physics?.pos`（缺 ⇒ false）→ 水平距 `d = Math.hypot(ex-p.x, ez-p.z)`，`d <= 1e-6` ⇒ false（不猜方向，注释指向 `knockbackEntity` 的同款理由）→ `dx = (ex-p.x)/d * PASSIVE.touchDistance`、`dz` 同理 → `return this.passives.touch(id, dx, dz, performance.now())`。
  ⚠️ **不复用 `knockbackEntity`**：它按 catalog 距离推且不带红闪；touch 的方向口径与它相同但语义不同（不逃跑），注释写明这一点。

- [ ] **Step 5: 跑测试确认它绿**

Run: `node tools/run-unit-node.mjs --only=test-passive.js`（服务层零回归）
Run: `MC_ALLOW_TMP=1 npx playwright test tests/tmp-unit-one.spec.mjs`
Expected: PASS（新文件全部用例 passed）。探针留到 Task 5 复用（Task 5 用 `MC_UNIT_FILE=test-perf.js`）。

- [ ] **Step 6: 静态门**

Run: `npm run check`
Expected: exit 0，含 `[测试注册] N 个测试文件全部已注册`（新文件已在内）

- [ ] **Step 7: 负向验证**

摘掉 `digBlock` 里那段 passive 分流 ⇒ 用例 1 必须真红（动物无红闪、方块被挖掉）。`edit` 注入 + 读回 + `cp` 还原。

---

### Task 4: 真游戏页 E2E（Tier 4 判据）

**Files:**
- Modify: `tests/passive-mobs.spec.mjs`（追加用例）

**Interfaces:**
- Consumes: 前三 Task 的全部生产改动；既有 `boot(page)` / `spawnOne(page, species)` 助手。
- Produces: 无（纯测试）

- [ ] **Step 1: 写失败测试**

追加到 `tests/passive-mobs.spec.mjs`。共用夹具：`boot` → 用 `findPassiveSpawnPosition` 刷一只 → **把玩家挪到动物附近**（否则帧循环 >60 格 despawn 会在取样间隙回收它，既有注释已记）→ `pl.setTestAim([...])` 对准动物。
武器前提用**断言**而不是切武器：`expect(g.player.weaponController.debugState().selectedId).toBe('arm')`（开局默认就是徒手，`WeaponController` 构造器 `selectedId = WEAPON_IDS.ARM`）—— 避开 `selectWeapon` 的异步形状。

⚠️ **红闪只有 200ms ⇒ `digBlock()` 之后同步立刻 `passiveRenderer.sync(...)` 并读 `instanceColor`**，任何 `await`（含 dynamic import）都会让它过期。three 的 import 必须在 `digBlock` **之前**完成。
⚠️ 「退避是缓动」判据读**真实 `getMatrixAt`** 的平移分量，不读内部 offset。
⚠️ 位移判据要在 `digBlock` 后**同步**读权威位置（让出帧会被 agent 自己的移动污染）。

用例：
1. `摸一下：走 digBlock 主路径 ⇒ 纯红 + 权威位移 1 格 + 不逃跑 + 零方块写入`
   —— 读 `instanceColor` 三通道 ≈ (1,0,0)；`state.position` 沿视线水平方向 ≈ `PASSIVE.touchDistance`；`mode === 'wander'`、`health` 未变；摸前后 `world.getBlockId` 对动物身后那格相同。
2. `摸一下的退避是补间：那帧渲染 x/z 滞后于物理，~0.5s 内追平`
   —— `digBlock` 后同步 sync 一次读矩阵（滞后 > 0.5 格），再 `await` 约 500ms 真实时间后读矩阵（与物理位置差 < 0.01）。
   ⚠️ **不要写 250ms**（已数值核实）：`DECAY_RATE=12` ⇒ 250ms 残差 0.0498 格；逐帧衰减到 **466.7ms** 才低于 CUTOFF 归零。
   ⚠️ 等真实时间而不是手工调 `sync`：帧循环每帧都在 sync，手工写的 offset 下一帧就被真实 dt 推进（v3.61 踩过）。
3. `超出 10 格摸不到`：玩家挪到 12 格外对准 ⇒ `flashedUntil` 仍 0、位置未变。
4. `动物在墙后摸不到`：在玩家与动物之间 `editor.setBlock` 立一堵 2 格高 stone ⇒ `flashedUntil` 仍 0。
5. `凹角里被摸不进方块`（Review Focus 1）：用 `editor.setBlock` 在动物前进侧立墙 ⇒ 摸后动物 AABB 覆盖的格上 `world.isSolid` 恒 false（不要求位移为 0 —— 二分回退允许少走）。

- [ ] **Step 2: 跑测试确认它红/绿**

Run: `npx playwright test tests/passive-mobs.spec.mjs`
Expected: 新增 5 条 PASS（生产改动已在 Task 1~3 落地）。若某条红，先按 `systematic-debugging` 读实际值定位是夹具错还是实现错 —— **不得先改断言**。
⚠️ 既有「死亡倒地 + 缩零」用例是**已知 yaw 依赖型 flaky**（`pitfalls.md` 记：`Euler.setFromQuaternion` 在 yaw∈(90°,270°) 返回等价表示）。它若红，**只报告不修**（与本改动无关）。

- [ ] **Step 3: 回归剑砍那条路径**

Run: `npx playwright test tests/enemy-wiring.spec.mjs`
Expected: PASS —— 其中 `passive` 行的 `kbDist > 0` 与 `killDead` 必须仍成立（Task 1 改了 `knockback` 的实现）。

- [ ] **Step 4: 负向验证（浏览器侧，不碰工作树）**

用 `page.route` 把 `passive-renderer.js` 的 `state.position[0] - pose.knock.offsetX` 改回 `state.position[0]` ⇒ 用例 2 必须真红。
⚠️ route 必须**在 `goto` 之前**注册，且自带「替换计数 + 命中数」双守卫（替换数 0 或命中 0 就抛错），否则会静默未注入、把「判据无判别力」读成假结论。探针 spec 放 `tests/tmp-*.spec.mjs`，验完删除。

---

### Task 5: HUD 操作说明 + 文档

**Files:**
- Modify: `src/core/perf-hud.js`（`HELP_LINES`）
- Modify: `src/tests/test-perf.js`（既有「操作说明四行入面板」用例加一条断言）
- Modify: `docs/roadmap.md`（版本表追加 v3.71 行）
- Modify: `docs/pitfalls.md`（若有本轮实测新坑则记；无则不动）

**Interfaces:**
- Consumes: 前四 Task 的实测结论（写进 roadmap 行的证据）。
- Produces: 无

- [ ] **Step 1: 写失败测试**

`src/tests/test-perf.js` 的「PerfHUD: 面板宽度固定 + 操作说明四行入面板」用例里追加：
```js
assertTrue(hud.helpEl.textContent.includes('摸'), '摸小动物的操作说明须在面板里');
```
并加一条**行宽守卫**（既有面板宽度断言只看 `style.width`，抓不到内容溢出）：
```js
// 内容区可用 310px（330 − 20 padding）；white-space:pre 不换行 ⇒ 超宽直接溢出底色
for (const line of hud.helpEl.textContent.split('\n')) {
  assertTrue(line.length <= 30, `操作说明行过长（须实测 <310px）：${line}`);
}
```
⚠️ 字符数只是廉价代理；**真实像素宽必须实测**（Step 3）。

- [ ] **Step 2: 跑测试确认它红**

Run: `MC_ALLOW_TMP=1 MC_UNIT_FILE=test-perf.js npx playwright test tests/tmp-unit-one.spec.mjs`
Expected: FAIL —— `摸小动物的操作说明须在面板里`。

- [ ] **Step 3: 实现 + 实测行宽**

`HELP_LINES` 追加一行（放在 `'Ctrl+鼠标左键：点燃TNT，矿车启动'` 之后）：
`'徒手左键对准猪牛羊：摸一下'`
实测行宽：在真实页面读 `helpEl` 每行的 `Range.getBoundingClientRect().width`（12px monospace），确认 **< 310px**；超了就缩措辞（如 `'徒手左键对猪牛羊：摸一下'`），**不改 `PANEL_WIDTH_PX`**。把实测值写进该行注释。

- [ ] **Step 4: 跑测试确认它绿**

Run: `MC_ALLOW_TMP=1 MC_UNIT_FILE=test-perf.js npx playwright test tests/tmp-unit-one.spec.mjs` ⇒ PASS
Run: `npm run check` ⇒ exit 0

- [ ] **Step 5: 文档**

`docs/roadmap.md` 版本表顶部追加 **v3.71** 行：用户原话与两项裁定（徒手左键 / 只推不逃跑 / 射程 10）、三处补齐的根因（碰撞 / 索引 / 渲染缓动）、实测证据（各命令与结果）、两条已知副作用（200ms 无敌帧、连摸不重闪）、刻意不做清单、负向验证结果。
本轮若踩到新的测量坑，按子系统追加到 `docs/pitfalls.md` 对应节。

- [ ] **Step 6: 最终最小充分集**

Run: `npm run check`
Run: `node tools/run-unit-node.mjs --only=test-passive.js`
Run: `npx playwright test tests/passive-mobs.spec.mjs tests/enemy-wiring.spec.mjs`
Expected: 全绿（既有 flaky 若出现，按交替对照定性并报告，**不改阈值**）。
**不跑 `npm test`、不跑 bench** —— 理由写进最终报告。

- [ ] **Step 7: 清理临时探针**

`rm tests/tmp-unit-one.spec.mjs`（literal 路径，本会话创建；`tmp-*` 本就不入库）。
Run: `npm run check` ⇒ exit 0（确认没有死引用）。