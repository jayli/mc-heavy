# 引线通电「模拟一次手臂击打」 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 开关打开（断电→通电上升沿）时，对引线六邻的核弹 / 门 / 矿车模拟一次徒手单击（点燃核弹、开合门、发车矿车），不播挥臂动画。

**Architecture:** `src/voxel/power-network.js` 的 `isDrivenTarget(id, registry)` 新增 `'arm'` 末端（`nuke` + 门族按 `geometry`）；`src/core/power-system.js` 沿用 `_lastPowered` 上升沿记忆（首次只记不触发），入队 `pendingArmHits`（门归一到最底格去重、矿车经注入的 `getCartIdAt` 查全部引线六邻）；`Game._updatePower()`（`src/core/game/nuke-fx.js`）消费队列落到既有服务入口（`igniteNuke` / `toggleDoor` / `minecarts.activate`）。

**Tech Stack:** 浏览器 ESM、Node 26 单测 runner（`tools/run-unit-node.mjs`）、纯同构模块（无 three / DOM）。

**Spec:** `docs/superpowers/specs/2026-12-27-power-arm-hit-design.md`

## Global Constraints

- **不 commit**（未收到用户明确指令）。
- 同构层 `src/voxel/**` 不得 import three / 碰 DOM（`check:arch` 守）；`power-network.js` 只允许同层 `voxel` import（`door-state.js` / `nuke.js`）。
- 世界写入唯一入口 `WorldEditor.setBlock`（红线 1）；本次不新增写入路径。
- 末端只认**六邻引线**（与 TNT / 烟花同判据）；开关本身不驱动对象。
- 烟花方块保持 `level` 电平语义、TNT 保持 `edge` 上升沿语义；不改 `player.js` 交互与挥臂动画。
- 首次结算（`_lastPowered` 无记忆项）**只记状态不触发**（读档不得误发车 / 误开合门 / 误点燃核弹）。
- 时间基准 `performance.now()`（本次无新计时点）。
- 不新增测试文件：沿用现有 `test-power-network.js` / `test-power-system.js` / `test-power-wiring.js` / `test-nuke.js`（`tools/test-tiers.mjs` 已收录，无需改分档清单）。
- 负向验证与还原一律用 `cp` 副本，不用 `git checkout`。

## Review Focus

1. **读档首次结算不得误触发** —— 停在通电引线旁的矿车 / 已存在的门和核弹只记记忆不动作（与 TNT 同口径）。
2. **断电必须写回记忆 false** —— 矿车断电时仍要扫 `net.wires` 全部引线的六邻（只扫 `poweredWires` 会永远卡在 true、开关第二次再也发不动车）。
3. **两格高平开门不得被切两次** —— 平开门上下两截各是 `'arm'` 末端，归一到同一「最底格」键后只切一次（切两次 = 净零）。
4. **隔格不触发 / 开关不直接驱动** —— 对象放两格外或只贴着开关（无引线）不得触发。
5. **非门族不得被误切** —— 只有 `geometry` 为 `door` / `trapdoor` 的方块算 `'arm'` 门末端（`stone` / `power_switch_on` 不命中）。

---

### Task 1: 末端判据扩展到 `'arm'`（nuke / 门族）+ 调用方适配

**Files:**
- Modify: `src/voxel/power-network.js`（`isDrivenTarget` 与 import；`computeNetwork` 内调用）
- Modify: `src/core/power-system.js:85,156`（两处 `isDrivenTarget` 调用改签名）
- Test: `src/tests/test-power-network.js`
- Test: `src/tests/test-nuke.js:242-244`

**Interfaces:**
- Consumes: `isDoorBlock(id, registry)`（`src/voxel/door-state.js`）、`NUKE_BLOCK_NAME`（`src/voxel/nuke.js`）
- Produces: `isDrivenTarget(id: number, registry) → 'level' | 'edge' | 'arm' | null`；`computeNetwork(...).targets[].kind` 可为 `'arm'`（`targets[]` 形状 `{x,y,z,kind,powered}` 不变）。

- [ ] **Step 1: 写失败测试（改 `test-power-network.js` 的 `isDrivenTarget` 用例，并加 arm 末端收集用例）**

```js
test('isDrivenTarget: level / edge / arm（nuke 与门族）', () => {
  const { registry: R } = makeFixture();
  assertEqual(isDrivenTarget(R.idOf('firework_block'), R), 'level');
  assertEqual(isDrivenTarget(R.idOf('tnt'), R), 'edge');
  assertEqual(isDrivenTarget(R.idOf('nuke'), R), 'arm', '核弹 = arm 末端');
  assertEqual(isDrivenTarget(R.idOf('oak_door'), R), 'arm', '平开门 = arm 末端');
  assertEqual(isDrivenTarget(R.idOf('iron_trapdoor'), R), 'arm', '活板门 = arm 末端');
  assertEqual(isDrivenTarget(R.idOf('stone'), R), null);
  assertEqual(isDrivenTarget(R.idOf('power_switch_on'), R), null);
  assertEqual(isDrivenTarget(0, R), null, 'air → null');
});

test('computeNetwork: 六邻 nuke / 门收集为 arm 末端', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  f.world.setBlock(5, 4, 5, wire);
  f.world.setBlock(6, 4, 5, f.registry.idOf('nuke'));          // 东邻
  f.world.setBlock(4, 4, 5, f.registry.idOf('oak_door'), 0);   // 西邻（门底）
  f.world.setBlock(4, 5, 5, f.registry.idOf('oak_door'), 0);   // 与 wire 斜对，不算六邻
  const net = computeNetwork(f.world, f.registry, 5, 4, 5);
  const byKey = new Map(net.targets.map((t) => [cellKey([t.x, t.y, t.z]), t.kind]));
  assertEqual(byKey.get('6,4,5'), 'arm', 'nuke = arm');
  assertEqual(byKey.get('4,4,5'), 'arm', '门底 = arm');
  assertEqual(byKey.has('4,5,5'), false, '斜对的另一截门不收（只认六邻）');
});
```

同文件删掉旧的 `isDrivenTarget: firework_block → level / tnt → edge / stone → null` 用例（被上面取代）。

- [ ] **Step 1b: 改 `test-nuke.js:242-244` 的旧断言（反过来：nuke 现在接电网为 `'arm'`）**

`test-nuke.js` 的夹具不返回 `registry` 对象名（它叫 `makeFixture` 返回 `{ registry, world, cols }` —— 已核实），所以用返回的 `registry`：

```js
test('power-network: 核弹接入电网为 arm 末端（isDrivenTarget → "arm"）', () => {
  const f = makeFixture();
  assertEqual(isDrivenTarget(f.registry.idOf(NUKE_BLOCK_NAME), f.registry), 'arm', '核弹接电网（通电上升沿点燃）');
});
```

同文件确认 import 仍为 `import { isDrivenTarget } from '../voxel/power-network.js';`（已在 :19）。

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-power-network.js,test-nuke.js`
Expected: FAIL（`isDrivenTarget` 现在只认名字，传 id 得到 `null`）。

- [ ] **Step 3: 实现**

`src/voxel/power-network.js` 顶部加同层 import：
```js
import { isDoorBlock } from './door-state.js';
import { NUKE_BLOCK_NAME } from './nuke.js';
```
把 `isDrivenTarget` 换成：
```js
/**
 * 末端类型判据（按方块 id + registry；门族按 geometry 判，不按名字白名单）。
 *   'level' 电平驱动（firework_block）
 *   'edge'  上升沿入队 TNT
 *   'arm'   上升沿「模拟一次手臂击打」（nuke / 门·活板门）
 * @returns {'level'|'edge'|'arm'|null}
 */
export function isDrivenTarget(id, registry) {
  if (!id || !registry) return null;
  const name = registry.nameOf(id);
  if (name === 'firework_block') return 'level';
  if (name === 'tnt') return 'edge';
  if (name === NUKE_BLOCK_NAME) return 'arm';
  if (isDoorBlock(id, registry)) return 'arm';
  return null;
}
```
`computeNetwork` 里的 `const kind = isDrivenTarget(registry.nameOf(id));` 改成 `const kind = isDrivenTarget(id, registry);`。
`src/core/power-system.js` 两处（`_isRelevant` 与 `scanColumnInputs`）改成 `isDrivenTarget(id, this.registry)` / `isDrivenTarget(id, reg)`。
同步更新 `computeNetwork` JSDoc 里 `targets[].kind` 的类型为 `'level'|'edge'|'arm'`。

- [ ] **Step 4: 跑测试确认通过 + 架构门**

Run: `node tools/run-unit-node.mjs --only=test-power-network.js,test-power-system.js,test-nuke.js`
Expected: PASS（旧 TNT / 烟花行为零回归）。
Run: `npm run check:arch`
Expected: exit 0（同层 voxel import 不违反红线）。

---

### Task 2: `PowerSystem` 上升沿「手臂击打」队列（nuke / 门去重 / 矿车注入）

**Files:**
- Modify: `src/core/power-system.js`
- Test: `src/tests/test-power-system.js`

**Interfaces:**
- Consumes: `isDrivenTarget(id, registry) === 'arm'`（Task 1）；`isDoorBlock` / `doorTogglePlan(world, registry, x, y, z)`（`src/voxel/door-state.js`）
- Produces:
  - 构造参数新增可选 `getCartIdAt: (x, y, z) => string | null`（缺省 `null`，测试可不传）。
  - `power.pendingArmHits: Array<{kind:'nuke', x:number, y:number, z:number} | {kind:'door', x:number, y:number, z:number} | {kind:'minecart', id:string}>`（初始 `[]`，`dispose()` 清空）。
  - `_lastPowered` 新增键：`nuke:x,y,z`、`door:x,y,z`（门最底格）、`cart:<id>`（TNT 的旧键 `x,y,z` 不变）。
  - 说明：矿车记忆项的「断电写回 false」必须扫 `net.wires`（**全部**引线，含未通电）的六邻——只扫 `poweredWires` 会让记忆卡在 true。

- [ ] **Step 1: 写失败测试（`test-power-system.js`）**

先把 `makeFixture()` 改成接受注入：`function makeFixture(opts = {})`，`new PowerSystem({ world, registry, editor, fireworks, ...opts })`。然后追加用例：

```js
test('核弹 arm 末端：上升沿入队一次；断电不触发；断电再通电第二次入队', () => {
  const f = makeFixture();
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_WIRE_NAMES.off));
  f.world.setBlock(6, 4, 5, f.registry.idOf('nuke'));   // 东邻
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算（未通电）不入队');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '上升沿入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'nuke');
  assertEqual([f.power.pendingArmHits[0].x, f.power.pendingArmHits[0].y, f.power.pendingArmHits[0].z].join(','), '6,4,5');
  f.power.pendingArmHits.length = 0;
  f.power.resolveDirty();
  assertEqual(f.power.pendingArmHits.length, 0, '再 resolve 不入队');
  f.power.toggleSwitch(4, 4, 5);   // 关
  assertEqual(f.power.pendingArmHits.length, 0, '断电不触发');
  f.power.toggleSwitch(4, 4, 5);   // 再开
  assertEqual(f.power.pendingArmHits.length, 1, '第二次上升沿再入队');
});

test('nuke 首次结算已通电：无记忆项只记状态、不点燃', () => {
  const f = makeFixture();
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_WIRE_NAMES.on));
  f.world.setBlock(6, 4, 5, f.registry.idOf('nuke'));
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.on));
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算不得触发核弹');
  f.power.toggleSwitch(4, 4, 5);   // 关
  f.power.pendingArmHits.length = 0;
  f.power.toggleSwitch(4, 4, 5);   // 开
  assertEqual(f.power.pendingArmHits.length, 1, '之后真变化才入队');
});

test('门 arm 末端：两格高平开门上下半共享同一记忆，整扇门只入队一次', () => {
  const f = makeFixture();
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  const sw = f.registry.idOf(POWER_SWITCH_NAMES.off);
  const doorId = f.registry.idOf('oak_door');
  f.world.setBlock(4, 4, 5, doorId, 0);   // 门底
  f.world.setBlock(4, 5, 5, doorId, 0);   // 门顶
  // 网络 A：wire (5,4,5) 邻门底 + 开关 (5,4,4)
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, wire);
  f.floor(5, 4, 4); f.world.setBlock(5, 4, 4, sw);
  // 网络 B：wire (4,5,6) 邻门顶 + 开关 (5,5,6)
  f.floor(4, 5, 6); f.world.setBlock(4, 5, 6, wire);
  f.floor(5, 5, 6); f.world.setBlock(5, 5, 6, sw);
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算不触发');
  f.power.toggleSwitch(5, 4, 4);          // 开网络 A
  assertEqual(f.power.pendingArmHits.length, 1, '上升沿入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'door');
  assertEqual([f.power.pendingArmHits[0].x, f.power.pendingArmHits[0].y, f.power.pendingArmHits[0].z].join(','), '4,4,5', '规范化到门最底格');
  f.power.pendingArmHits.length = 0;
  f.power.toggleSwitch(5, 5, 6);          // 开网络 B：同一扇门，不得重复入队
  assertEqual(f.power.pendingArmHits.length, 0, '同一扇门的另一半不得重复入队');
  f.power.toggleSwitch(5, 4, 4);          // 关 A → 记忆 false
  f.power.toggleSwitch(5, 4, 4);          // 再开
  assertEqual(f.power.pendingArmHits.length, 1, '断电再通电第二次触发');
});

test('矿车 arm 末端：通电上升沿入队一次；首次不触发；断电不触发；断电再通电第二次入队', () => {
  const carts = new Map([['6,4,5', 'minecart-1']]);
  const f = makeFixture({ getCartIdAt: (x, y, z) => carts.get(`${x},${y},${z}`) ?? null });
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_WIRE_NAMES.off));
  f.floor(4, 4, 5); f.world.setBlock(4, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  assertEqual(f.power.pendingArmHits.length, 0, '首次结算不触发');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '上升沿入队一次');
  assertEqual(f.power.pendingArmHits[0].kind, 'minecart');
  assertEqual(f.power.pendingArmHits[0].id, 'minecart-1');
  f.power.pendingArmHits.length = 0;
  f.power.resolveDirty();
  assertEqual(f.power.pendingArmHits.length, 0, '再 resolve 不入队');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 0, '断电不触发');
  f.power.toggleSwitch(4, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '断电再通电第二次入队');
});

test('矿车：同一辆车邻两条通电引线只入队一次', () => {
  const carts = new Map([['5,4,5', 'minecart-1']]);
  const f = makeFixture({ getCartIdAt: (x, y, z) => carts.get(`${x},${y},${z}`) ?? null });
  const wire = f.registry.idOf(POWER_WIRE_NAMES.off);
  // L 形三格引线，车在 (5,4,5) 同时邻 (4,4,5) 与 (5,4,6)
  for (const [x, z] of [[4, 5], [4, 6], [5, 6]]) {
    f.floor(x, 4, z); f.world.setBlock(x, 4, z, wire);
  }
  f.floor(3, 4, 5); f.world.setBlock(3, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  f.power.toggleSwitch(3, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 1, '同车邻多通电引线只排一次');
  assertEqual(f.power.pendingArmHits[0].id, 'minecart-1');
});

test('隔离：车仅贴开关不触发；nuke 隔两格不触发；非门方块不是 arm', () => {
  // ① 车贴开关但无引线
  const carts = new Map([['6,4,5', 'minecart-1']]);
  const f = makeFixture({ getCartIdAt: (x, y, z) => carts.get(`${x},${y},${z}`) ?? null });
  f.floor(5, 4, 5); f.world.setBlock(5, 4, 5, f.registry.idOf(POWER_SWITCH_NAMES.off));
  f.power.scanColumnInputs(f.column);
  f.power.toggleSwitch(5, 4, 5);
  assertEqual(f.power.pendingArmHits.length, 0, '开关不直接驱车（只认六邻引线）');

  // ② 引线 (5,4,5) + 开关 (4,4,5)，nuke 在 (7,4,5)（隔两格）；另在 (5,4,6) 放一扇门作正对照
  const f2 = makeFixture();
  f2.floor(5, 4, 5); f2.world.setBlock(5, 4, 5, f2.registry.idOf(POWER_WIRE_NAMES.off));
  f2.floor(4, 4, 5); f2.world.setBlock(4, 4, 5, f2.registry.idOf(POWER_SWITCH_NAMES.off));
  f2.world.setBlock(7, 4, 5, f2.registry.idOf('nuke'));
  f2.world.setBlock(5, 4, 6, f2.registry.idOf('oak_door'), 0);   // 南邻 = 六邻，门作为正对照
  f2.power.scanColumnInputs(f2.column);
  f2.power.toggleSwitch(4, 4, 5);
  assertEqual(f2.power.pendingArmHits.length, 1, '只入队六邻的门，隔两格的 nuke 不入队');
  assertEqual(f2.power.pendingArmHits[0].kind, 'door');

  // ③ 无引线的 nuke 也不触发（且它与引线 (5,4,5) 隔两格）
  assertEqual(f2.power.pendingArmHits.some((h) => h.kind === 'nuke'), false, '隔两格的 nuke 不触发');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-power-system.js`
Expected: FAIL（`pendingArmHits` 为 `undefined`）。

- [ ] **Step 3: 实现 `PowerSystem`**

`src/core/power-system.js`：
1. 顶部 import 加 `import { isDoorBlock, doorTogglePlan } from '../voxel/door-state.js';`
2. 构造函数签名改为 `constructor({ world, registry, editor, fireworks, getCartIdAt = null })`，字段 `this.getCartIdAt = getCartIdAt;` 与 `this.pendingArmHits = [];`。
3. `_applyNetwork(net)` 在既有 `for (const t of net.targets)`（level / edge）之后追加 arm 处理：
```js
    // arm 末端（nuke / 门 / 矿车）：上升沿触发一次「模拟手臂击打」
    // 同一记忆键聚合（门两截 → 最底格；矿车多邻格 → 车 id），避免同次结算重复入队。
    const armTargets = new Map();   // 记忆键 → { hit, powered }
    const addArm = (key, hit, powered) => {
      const cur = armTargets.get(key);
      if (!cur) armTargets.set(key, { hit, powered });
      else if (powered) cur.powered = true;
    };
    for (const t of net.targets) {
      if (t.kind !== 'arm') continue;
      const id = this.world.getBlockId(t.x, t.y, t.z);
      const tp = t.powered ?? net.powered;
      if (isDoorBlock(id, reg)) {
        const plan = doorTogglePlan(this.world, reg, t.x, t.y, t.z);
        const cells = plan ? plan.cells : [{ x: t.x, y: t.y, z: t.z }];
        let base = cells[0];
        for (const c of cells) if (c.y < base.y) base = c;
        addArm(`door:${base.x},${base.y},${base.z}`,
          { kind: 'door', x: base.x, y: base.y, z: base.z }, tp);
      } else {
        addArm(`nuke:${t.x},${t.y},${t.z}`, { kind: 'nuke', x: t.x, y: t.y, z: t.z }, tp);
      }
    }
    // 矿车：实体不是方块 ⇒ 扫**全部 wires**（含未通电）的六邻，断电时也要写回记忆 false
    // （只扫 poweredWires 会让记忆卡 true，开关第二次再也发不动车）。
    if (typeof this.getCartIdAt === 'function') {
      const cartPowered = new Map();
      for (const [wx, wy, wz] of net.wires) {
        const p = poweredSet.has(keyOf(wx, wy, wz));
        for (const [dx, dy, dz] of SIX_DIRS) {
          const cid = this.getCartIdAt(wx + dx, wy + dy, wz + dz);
          if (!cid) continue;
          if (p) cartPowered.set(cid, true);
          else if (!cartPowered.has(cid)) cartPowered.set(cid, false);
        }
      }
      for (const [cid, p] of cartPowered) addArm(`cart:${cid}`, { kind: 'minecart', id: cid }, p);
    }
    for (const [key, { hit, powered }] of armTargets) {
      if (this._lastPowered.has(key)) {
        const was = this._lastPowered.get(key);
        if (powered && !was) this.pendingArmHits.push(hit);
      }
      this._lastPowered.set(key, powered);
    }
```
4. `dispose()` 补 `this.pendingArmHits.length = 0;`。
5. 更新文件头职责注释（新增 arm 队列一句）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-power-system.js`
Expected: PASS（含全部既有 TNT / 烟花 / 跨列用例）。

---

### Task 3: `Game` 消费 `pendingArmHits` + 注入 `getCartIdAt`

**Files:**
- Modify: `src/core/game/nuke-fx.js`（import `toggleDoor`；`_updatePower`）
- Modify: `src/core/game/init-fx.js`（`new PowerSystem({...})` 注入）
- Test: `src/tests/test-power-wiring.js`

**Interfaces:**
- Consumes: `power.pendingArmHits`（Task 2）；`this.igniteNuke(x,y,z)`（现有）；`this.minecarts.activate(id, backward)`（现有）；`toggleDoor(world, registry, editor, x, y, z)`（`src/voxel/door-state.js`）
- Produces: `Game._updatePower()` 消费并清空 `pendingArmHits`；`PowerSystem` 收到 `getCartIdAt` 闭包。

- [ ] **Step 1: 写失败测试（`test-power-wiring.js`）**

顶部加 `import { isDoorOpen } from '../voxel/door-state.js';`，追加：

```js
test('Game._updatePower: 消费 pendingArmHits —— nuke 点燃 / 门切换 / 矿车激活并清空', () => {
  const f = makeFixture();
  const doorId = f.registry.idOf('oak_door');
  f.world.setBlock(4, 4, 5, doorId, 0);
  const game = Object.create(Game.prototype);
  game.world = f.world;
  game.registry = f.registry;
  game.editor = f.editor;
  const ignited = [];
  const activated = [];
  game.igniteNuke = (x, y, z) => { ignited.push([x, y, z]); return true; };
  game.minecarts = { activate: (id, backward) => { activated.push([id, backward]); return true; } };
  game.power = {
    pendingTntDetonations: [],
    pendingArmHits: [
      { kind: 'nuke', x: 6, y: 4, z: 5 },
      { kind: 'door', x: 4, y: 4, z: 5 },
      { kind: 'minecart', id: 'minecart-1' },
    ],
    resolveDirty() {},
  };
  game._updatePower();
  assertEqual(ignited.length, 1, 'nuke 点燃一次');
  assertEqual(ignited[0].join(','), '6,4,5');
  assertEqual(activated.length, 1, '矿车 activate 一次');
  assertEqual(activated[0][0], 'minecart-1');
  assertEqual(activated[0][1], false, '前进方向（backward=false）');
  assertEqual(isDoorOpen(f.world.getBlockMeta(4, 4, 5)), true, '门被切到开');
  assertEqual(game.power.pendingArmHits.length, 0, '消费后清空');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-power-wiring.js`
Expected: FAIL（`ignited.length` 0）。

- [ ] **Step 3: 实现**

`src/core/game/nuke-fx.js`：
- import 区加 `import { toggleDoor } from '../../voxel/door-state.js';`
- `_updatePower()` 在 `pendingTntDetonations` 消费循环之后追加：
```js
  const armHits = this.power.pendingArmHits;
  if (armHits) {
    for (const hit of armHits) {
      if (hit.kind === 'nuke') this.igniteNuke(hit.x, hit.y, hit.z);
      else if (hit.kind === 'door') toggleDoor(this.world, this.registry, this.editor, hit.x, hit.y, hit.z);
      else if (hit.kind === 'minecart') this.minecarts?.activate(hit.id, false);
    }
    armHits.length = 0;
  }
```
（`if (armHits)` 守卫保留：既有 fixture 用只含 `pendingTntDetonations` 的壳调 `_updatePower`。）

`src/core/game/init-fx.js` 的 `new PowerSystem({ ... })` 增：
```js
      getCartIdAt: (x, y, z) => this.minecarts?.carAt(x, y, z)?.id ?? null,
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-power-wiring.js`
Expected: PASS（含既有「`Game._updatePower` 消费 `pendingTntDetonations`」用例）。

---

### Task 4: 文档与最小充分验证

**Files:**
- Modify: `docs/roadmap.md`（v3.108 行之后追加 v3.109 行）

- [ ] **Step 1: 跑最小充分 Node 单测集**

Run: `node tools/run-unit-node.mjs --only=test-power-network.js,test-power-system.js,test-power-wiring.js,test-nuke.js,test-door-state.js`
Expected: 全绿（记录实际通过与总数）。

- [ ] **Step 2: 跑日常最小门**

Run: `npm run check`
Expected: exit 0（0 error；warnings 与当前基线对照）。

- [ ] **Step 3: 写 roadmap 行（v3.109）**

在 `docs/roadmap.md` 的 v3.108 行后追加一行，写清：开关引线通电上升沿新增 `'arm'` 末端（nuke / 门族按 geometry / 矿车实体经 `getCartIdAt` 查六邻引线），首次结算只记不触发，门按最底格归一去重，`Game._updatePower` 消费 `pendingArmHits` 落到 `igniteNuke` / `toggleDoor` / `minecarts.activate` 且不播挥臂；设计稿 `docs/superpowers/specs/2026-12-27-power-arm-hit-design.md` + 本计划路径；验证读数为 Step 1 / Step 2 的实测结果。

- [ ] **Step 4: 收尾检查**

Run: `git status --short`
Expected: 只含本次改动的文件（无临时文件、无未预期产物）。
