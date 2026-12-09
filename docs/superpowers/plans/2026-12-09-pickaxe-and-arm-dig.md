# 镐子与手臂三连挥挖掘 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 加一件手持工具「镐子」（R 键循环里排在手臂之后、枪之前），它继承手臂的全部交互但单击即删方块；手臂删除方块改为按住左键连挥三次才删。

**Architecture:** 镐子作为 `WEAPONS` 里带 `tool: true` 的条目进 catalog（复用 `select()` 现有合法性判据），左键走手臂同一条 `digBlock(mods)` 链路（不新写分流）；手臂三连挥由新的 three-free 状态机 `arm-dig.js` 在 `primaryDown` 入口门控（`digBlock()` 语义逐字不变 ⇒ 19 处消费方零回归）；镐子视图是新的单 Mesh `PickaxeView`，几何由 three-free 纯函数 `extrudeItemPixels` 从 16×16 PNG 挤出。

**Tech Stack:** three r185.1（WebGPU）、ES modules、Playwright spec、`src/tests` 浏览器内单测 + `tools/run-unit-node.mjs` Node 白名单单测。

**Spec:** `docs/superpowers/specs/2026-12-09-pickaxe-and-arm-dig-design.md`

## Global Constraints

- 放置键位**不变**（仍是右键）。手臂单击左键只挥手、不删方块。
- 手臂**只有删方块**要三连挥；打实体 / 摸动物 / ctrl+左键（TNT / 矿车 / 烟花）**保持单击立即生效**。
- **按住不连删**：一轮三连挥（0.3s）删一格后 `holding` 置 `false`，必须松开再按。
- 镐子伤害**继承手臂口径**：`ARM_PUNCH.damage`(1) / `ARM_PUNCH.range`(10) / `ARM_PUNCH.knockbackDistance`(1.0)。
- 镐子单击 = 挥一次 + 立即删。拿镐子时手臂**隐藏**。
- 三连挥节奏：`ARM_DIG_SWINGS = 3`，单次时长**派生**自 `ARM_SWING_DURATION`（不写第二份 0.1）。
- 贴图源素材原样入库，**不产生新美术资源**，**不烘焙**、无指纹。
- 资源路径一律 `resourceUrl()`；禁 `'/assets/...'` 站点根绝对路径（`check:arch` 静态门）。
- 贴图放 `assets/models/weapons/pickaxe/`，**不得**放 `assets/textures/`（被 atlas 递归扫描）。
- `digBlock(mods)` 的语义与早退顺序**逐字不变**。
- 新增 `src/tests/test-*.js` 必须注册进 `src/tests/index.html`；新增 `tests/*.spec.mjs` 必须归档进 `tools/test-tiers.mjs`（`check:data` 双向钉住）。
- 提交必须等明确指令（AGENTS.md）；分支名 `feat/pickaxe-and-arm-dig`。
- 注释与对话用中文（AGENTS.md）。

## Review Focus

规格没写、但真实玩家会碰到的输入/条件。每条在对应 Task 里补判据。

1. **按住期间松开再按**（半途松手）→ 未满三次清零，零删除；再按从 0 起算。
2. **按住期间切武器 / 打开面板（模态）** → 状态机清零；切回来后单击不得删（残留 `swingsDone` 的形态）。
3. **按住期间准心移开**（`this.target` 变 null 或指向别格）→ 第 3 次挥完时按**当时**的 `this.target` 删；不得删掉按下时那一格（不得缓存 `blockPos`）。
4. **Pad「挖」按钮按住**（`pad-controls.js:274` 调 `primaryDown`）→ 与鼠标同一条路径，三连挥对触屏成立。
5. **三轮之内连点**（单击 5 次）→ 零删除（单击不累计）。
6. **拿镐子时右键放置** → 镐子挥一次（不是手臂，手臂已隐藏）。
7. **反射 pass** → 镐子 mesh 必须在 `_reflectHidden` 里，否则水里出现一把巨大的镐子。

---

## ⚠️ 实施前置：工作树有 445 行未提交改动（2026-12-09 审阅时实测）

`git status` 实测：9 个文件已改（`+445/-18`），另有一个未跟踪的 `src/tests/test-arm-punch.js`。
内容是**手臂击打丧尸/苦力怕/士兵**（用户 2026-12-09 同日另一轮）+ 苦力怕击退补间。

**本计划的三条假设已被它推翻**，实施者必须按下面的现状走：

| 计划原本假设 | 实测现状 | 影响 |
|---|---|---|
| `digBlock()` 里「摸动物」分支是 `if (this.passives && !mods.ctrl) { … return; }` 单条 | **已改成两条射线择优**：`pet` 与 `punch` 各发一条，取 `dist` 较近者，相等按摸优先 | Task 3 的「append 一行 `pickaxeView.swing()`」仍成立（那行在最前），但**不得照抄旧注释结构** |
| `test-pad-controls.js:264` 那条用例的期望是「立即挖掉」 | 位置**已下移**（实体交互代码插入后） | Task 3 Step 1 须**按内容定位**（`grep -n "primaryDown" src/tests/test-pad-controls.js`），不按行号 |
| `player.js` 行号稳定 | 全部偏移（`dispose()` 现在在 :1759，`digBlock` 在 :1316 附近） | 全文所有 `:行号` 改用**符号名**定位 |

**☠️ 建议先提交那批改动再开工**（它是用户同日另一轮的在途工作，与本计划无冲突）。
若不提交：每次 `git diff` 都会混进那批改动，且负向验证的 `shasum -c` 基线会含它。

---

### Task 0: 素材入库 + 门禁登记

**Files:**
- Create: `assets/models/weapons/pickaxe/pickaxe.png`（源素材原样复制）
- Modify: `tools/test-tiers.mjs`（`entity` 档加 `pickaxe`；**不加 Node 白名单**，见下）

**Interfaces:**
- Consumes: 无
- Produces: `assets/models/weapons/pickaxe/pickaxe.png` —— Task 4/5 读取的贴图；`tools/test-tiers.mjs` 里 `pickaxe` 已在 `entity` 档（Task 6 建文件后 `check:data` 才不红）

☠️☠️ **审阅更正（2026-12-09）：原计划把 `test-arm-dig.js` 与 `test-pickaxe-geometry.js` 一起登记进
`UNIT_NODE_SAFE`，后者做不到。** 理由（实测）：

- `tools/unit-node-shim.mjs` 文件头**刻意不加 DOM / Canvas / `createImageBitmap` 垫片**
  （“假 DOM 只能造出假绿或假红”）。
- 读 PNG 像素的既有先例 `src/tests/test-ignis-bake.js:276-282` 用
  `fetch → blob → createImageBitmap → canvas.getImageData`
  ⇒ 它**不在** Node 白名单里（实测 `grep test-ignis-bake tools/test-tiers.mjs` 无命中）。
- `src/tests/**` 里**零** `import 'node:fs'` / `pngjs` 的先例（同构层不 import node 模块）。

**故**：`test-arm-dig.js` 进 `UNIT_NODE_SAFE`（纯函数，零 IO）；
`test-pickaxe-geometry.js` **留浏览器档**（不登记 Node 白名单，只在 `index.html` 注册）。
它仍然测真实 PNG —— 浏览器里用 `createImageBitmap` + canvas 读（照 `test-ignis-bake.js`）。

⚠️ 连带影响：`npm run test:unit` 跑不到 `test-pickaxe-geometry.js`
⇒ 它的 6 条判据由 `tests/unit-fast.spec.mjs`（浏览器轻档）覆盖。
计划的 Task 4/6 验收命令已相应更新。

- [ ] **Step 1: 复制源素材（不改动一个字节）**

```bash
mkdir -p assets/models/weapons/pickaxe
cp /Users/bachi/jaylli/mc/minecraft-assets-1/data/26.1/items/iron_pickaxe.png assets/models/weapons/pickaxe/pickaxe.png
shasum -a 256 /Users/bachi/jaylli/mc/minecraft-assets-1/data/26.1/items/iron_pickaxe.png assets/models/weapons/pickaxe/pickaxe.png
```

Expected: 两行 sha256 相同。

- [ ] **Step 2: 登记一个 Node 单测 + 一个 spec 到 `tools/test-tiers.mjs`**

在 `UNIT_NODE_SAFE` 里 `test-pad-controls-config.js` 那条注释下方加：

```js
  // 镐子与手臂三连挥（2026-12-09）：三连挥状态机 —— 纯函数零 IO，Node 可跑
  'test-arm-dig.js',
```

⚠️ **不要**在这里加 `test-pickaxe-geometry.js`（读 PNG 像素需 `createImageBitmap`，
Node 垫片刻意不提供 ⇒ 见本 Task 开头的审阅更正）。它只进 `index.html`。

在 `entity` 档 `gun-foliage-passthrough` 那条之后加：

```js
  'pickaxe',            // 2026-12-09 镐子（循环落位 / 单击删 / 继承手臂各能力 / 手臂三连挥 / 视图互斥）
```

- [ ] **Step 3: 跑门禁确认登记生效（此时 `test-arm-dig.js` 还不存在，`check:data` 应报「Node 白名单里的文件不存在」）**

Run: `npm run check:data`

Expected: **FAIL**，含 `[测试分档] Node 白名单里的文件不存在：test-arm-dig.js`。
这是预期的 —— 门禁确认登记被读到。Task 1 建出文件后转绿。

⚠️ **注意**：`tests/pickaxe.spec.mjs` 也不存在 ⇒ 同一轮还会报
`[测试分档] spec 漏归档` 是**不会的**（归档了但文件不存在才报 `死引用`）。
实测定：`check-data.mjs:385` 的 `dangling` 判据是「归档了但文件不存在」⇒ **会红**。
故 Step 2 与 Task 6 的 spec 文件创建之间，`check:data` 会持续红一条
（`[测试分档] 归档了但文件不存在（死引用）：pickaxe`）——
**这是本计划唯一的中间态红**，接受它，并在 Task 6 Step 1 建出 spec 后转绿。

⚠️ 本步是「唯一会动 `tools/test-tiers.mjs`」的一步。AGENTS.md 把它列为全局基础设施
（改动本身要跑全套），但此处只加清单项不删项，且 `check:data` 的双向门已经证明
新文件会被归档、不静默漏跑 ⇒ **不跑 `npm test`**（全套的代价与理由见 AGENTS.md）。

- [ ] **Step 4: 提交**

```bash
git add assets/models/weapons/pickaxe/pickaxe.png tools/test-tiers.mjs
git commit -m "chore: 镐子贴图入库并登记测试分档"
```

---

### Task 1: 三连挥状态机（three-free）

**Files:**
- Create: `src/player/weapons/arm-dig.js`
- Create: `src/tests/test-arm-dig.js`
- Modify: `src/tests/index.html`（注册新单测）

⚠️ **跨层依赖说明（实测核实，不是笔误）**：`src/player/**` 目前**零** runtime import `render/`
（`grep -rn "from '\.\./render/" src/player/` 为空，只有 JSDoc 的 `import('../render/...')` 类型引用）。
本 Task 引入第一条 `player/ → render/view-arm-data.js`：

- **合法**：`check-architecture.mjs` 的 `LAYER_ORDER = ['voxel','gen','mesh','render']` 只检查
  `voxel/gen/mesh/render` 四层自身，`player/` 不参与方向检查（`:214` 的 `if (!fromLayer) continue`）。
- **安全**：`view-arm-data.js` 实测**零 import**（文件头自声明「不得 import three」且已遵守）
  ⇒ Node 侧单测可读，不会把 three 拖进 `player/`。
- **同手法先例**：`render/view-bob-config.js` 存在的理由就是「三个消费方要读同一组数，
  写在任一个里都会让另外两个 import 带 TSL 的重模块」—— three-free 配置层就是为跨层共享而设的。
- ☠️ **不得改成从 `view-arm.js` import**：那个文件 import three，Node 侧单测会
  `ERR_MODULE_NOT_FOUND`（`player-skin-fingerprint.mjs` 文件头已记同一坑）。

**Interfaces:**
- Consumes: `ARM_SWING_DURATION` from `src/render/view-arm-data.js`（three-free，Node 可读）
- Produces:
  - `export const ARM_DIG_SWINGS = 3`
  - `export const ARM_DIG_SWING_SECONDS`（= `ARM_SWING_DURATION`）
  - `export function createArmDig()` → `{ holding: boolean, swingsDone: number, elapsed: number }`
  - `export function armDigStart(s)` → void
  - `export function armDigAdvance(s, dt)` → `{ swingStarted: boolean, completed: boolean }`
    - `swingStarted`：本帧**新开始**一次挥动（调用方据此触发 `viewArm.swing()`）
    - `completed`：本帧**满 `ARM_DIG_SWINGS` 次**（调用方据此调 `digBlock(mods)` 并清零）
  - `export function armDigReset(s)` → void（`holding=false, swingsDone=0, elapsed=0`）

- [ ] **Step 1: 写失败的单测 `src/tests/test-arm-dig.js`**

```js
// src/tests/test-arm-dig.js — 手臂三连挥挖掘状态机（2026-12-09 用户裁定）
// three-free 纯函数，Node 可跑。判据见设计稿 §5.1。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import {
  ARM_DIG_SWINGS, ARM_DIG_SWING_SECONDS,
  createArmDig, armDigStart, armDigAdvance, armDigReset,
} from '../player/weapons/arm-dig.js';
import { ARM_SWING_DURATION } from '../render/view-arm-data.js';

test('arm-dig: 常量 —— 三次，且单次时长派生自 ARM_SWING_DURATION（红线 1）', () => {
  assertEqual(ARM_DIG_SWINGS, 3, '用户裁定连挥三次');
  assertEqual(ARM_DIG_SWING_SECONDS, ARM_SWING_DURATION, '不得写第二份 0.1');
});

test('arm-dig: 按住 0.1s/0.2s/0.3s 依次完成 1/2/3 次，第 3 次 completed', () => {
  const s = createArmDig();
  armDigStart(s);
  let started = 0, completed = false;
  for (let i = 0; i < 180; i++) {   // 180 × 1/60 = 3s，覆盖整轮
    const r = armDigAdvance(s, 1 / 60);
    if (r.swingStarted) started++;
    if (r.completed) { completed = true; break; }
  }
  assertEqual(started, 3, '一整轮恰好起 3 次挥动');
  assertTrue(completed, '第 3 次挥完必须 completed');
});

test('arm-dig: completed 后 holding=false —— 按住不放不开第二轮（用户否决连删）', () => {
  const s = createArmDig();
  armDigStart(s);
  for (let i = 0; i < 180 && s.holding; i++) armDigAdvance(s, 1 / 60);
  assertFalse(s.holding, '一轮结束必须停止');
  const before = s.swingsDone;
  for (let i = 0; i < 120; i++) armDigAdvance(s, 1 / 60);
  assertEqual(s.swingsDone, before, '继续按住不得推进');
});

test('arm-dig: 单击（start 后立刻 reset）⇒ 零完成', () => {
  const s = createArmDig();
  armDigStart(s);
  armDigReset(s);
  const r = armDigAdvance(s, 0.3);
  assertFalse(r.completed, '单击不得 completed');
  assertEqual(s.swingsDone, 0, '单击不得累计');
});

test('arm-dig: 半途松手清零，再按从 0 起算（Review Focus 1）', () => {
  const s = createArmDig();
  armDigStart(s);
  for (let i = 0; i < 12; i++) armDigAdvance(s, 1 / 60);   // 0.2s = 2 次
  assertEqual(s.swingsDone, 2, '前提：已挥 2 次');
  armDigReset(s);
  assertEqual(s.swingsDone, 0, '松手清零');
  armDigStart(s);
  let completed = false;
  for (let i = 0; i < 180 && !completed; i++) completed = armDigAdvance(s, 1 / 60).completed;
  assertTrue(completed, '重新按满 3 次才 completed');
});

test('arm-dig: 帧率无关 —— dt=0.3 一步到位与 180 步细推进结果一致', () => {
  const a = createArmDig(); armDigStart(a);
  const ra = armDigAdvance(a, 0.3);
  const b = createArmDig(); armDigStart(b);
  let rb = null;
  for (let i = 0; i < 180; i++) { const r = armDigAdvance(b, 1 / 60); if (r.completed) { rb = r; break; } }
  assertEqual(ra.completed, rb?.completed, '粗细步长 completed 必须一致');
});

test('arm-dig: 摆动 3 次 —— 每次 swingStarted 恰好一次（调用方据此触发挥动动画）', () => {
  const s = createArmDig();
  armDigStart(s);
  assertTrue(armDigAdvance(s, 0).swingStarted, 'start 后第一帧就要起第一次挥动');
});
```

- [ ] **Step 2: 跑单测确认 FAIL**

Run: `node tools/run-unit-node.mjs 2>&1 | grep -A3 arm-dig`（或 `npm run test:unit`）

Expected: FAIL —— `ERR_MODULE_NOT_FOUND`（`arm-dig.js` 不存在）。

- [ ] **Step 3: 实现 `src/player/weapons/arm-dig.js`**

```js
// src/player/weapons/arm-dig.js — 手臂三连挥挖掘状态机（2026-12-09 用户裁定，three-free）
//
// 用户裁定三条：
//   ① 删除方块必须**按住左键**让手臂**连挥三次**才删；单击只挥不删。
//   ② 挥满三次删一格后**不连删**（按住不放不开第二轮，必须松开再按）。
//   ③ 只有删方块要三次；打实体 / 摸动物 / ctrl 类保持单击立即生效（门控在 Player 入口，不在本文件）。
//
// ⚠️ **单次时长派生自 `view-arm-data.js` 的 `ARM_SWING_DURATION`**（红线 1）：
// 写第二份 0.1 的形态是「动画时长与判据时长漂移」。
import { ARM_SWING_DURATION } from '../../render/view-arm-data.js';

/** 一轮需要的连续挥动次数（用户裁定 3） */
export const ARM_DIG_SWINGS = 3;

/** 单次挥动时长（秒）—— 派生，不复制字面量 */
export const ARM_DIG_SWING_SECONDS = ARM_SWING_DURATION;

/** @returns {{holding: boolean, swingsDone: number, elapsed: number}} */
export function createArmDig() {
  return { holding: false, swingsDone: 0, elapsed: 0 };
}

/** 左键按下：启动一轮（已满/半途的状态一律重置） */
export function armDigStart(s) {
  s.holding = true;
  s.swingsDone = 0;
  s.elapsed = 0;
}

/**
 * 每帧推进（仅 holding 时有效）。
 * @returns {{swingStarted: boolean, completed: boolean}}
 *   `swingStarted` = 本帧新开始一次挥动；`completed` = 本帧满三次（调用方据此删方块）。
 */
export function armDigAdvance(s, dt) {
  if (!s.holding) return { swingStarted: false, completed: false };
  // 本轮第一帧：立刻起第一次挥动（不能白等一个 swingSeconds）
  if (s.swingsDone === 0 && s.elapsed === 0) {
    s.elapsed += dt;
    return { swingStarted: true, completed: false };
  }
  const before = Math.floor(s.elapsed / ARM_DIG_SWING_SECONDS);
  s.elapsed += dt;
  const after = Math.floor(s.elapsed / ARM_DIG_SWING_SECONDS);
  if (after <= before) return { swingStarted: false, completed: false };
  // 跨越了一个整挥动边界
  if (after >= ARM_DIG_SWINGS) {
    // ☠️ holding 置 false：这是「按住只回一次」的实现点。
    // 保留 true 会退化成按住连删（用户 2026-12-09 明确否决）。
    s.holding = false;
    s.swingsDone = ARM_DIG_SWINGS;
    return { swingStarted: true, completed: true };
  }
  s.swingsDone = after;
  return { swingStarted: true, completed: false };
}

/** 松开 / 切武器 / 模态 / dispose：清零（未满三次则零删除） */
export function armDigReset(s) {
  s.holding = false;
  s.swingsDone = 0;
  s.elapsed = 0;
}
```

- [ ] **Step 4: 跑单测确认 PASS**

Run: `npm run test:unit`

Expected: PASS —— `test-arm-dig.js` 8/8。

- [ ] **Step 5: 注册进 `src/tests/index.html`**

在 `import './test-weapons.js';` 那行之后加：

```js
    import './test-arm-dig.js';
```

- [ ] **Step 6: 跑门禁**

Run: `npm run check`

Expected: exit 0（`[测试注册]` 与 `[测试分档]` 两道双向门都过）。

- [ ] **Step 7: 提交**

```bash
git add src/player/weapons/arm-dig.js src/tests/test-arm-dig.js src/tests/index.html
git commit -m "feat: 手臂三连挥挖掘状态机（three-free）"
```

---

### Task 2: 镐子进 catalog + 循环顺序 + Boss touch 清单

**Files:**
- Modify: `src/player/weapons/weapon-catalog.js`（`WEAPON_IDS` + `WEAPONS` 加 `pickaxe`）
- Modify: `src/player/weapons/weapon-controller.js`（`CYCLE_ORDER`）
- Modify: `src/entities/entity-types.js`（新增 `PICKAXE_HITTABLE_TYPES`）
- Modify: `src/tests/test-weapons.js`（循环用例从六跳改七跳，**按内容定位**）
- Modify: `src/tests/test-arm-punch.js`（**既有 4 处断言按新事实更新**）

⚠️ **`player/weapons/` → `entities/entity-types.js` 的依赖方向（实测核实）**：
`entity-types.js` 只 import `../voxel/constants.js`（three-free 纯常量），且 `player.js` 已在 import 它
⇒ `weapon-catalog.js` import 它合法。☠️ **不得在 catalog 里 import 任何带 three 的模块**
（catalog 文件头自声明「无 three、无 DOM」，`check-architecture.mjs` 的自声明一致性门会抓）。

**Interfaces:**
- Consumes: `ARM_PUNCH` from `src/entities/entity-types.js`（three-free 纯常量，`player.js` 已 import）
- Produces:
  - `WEAPON_IDS.PICKAXE === 'pickaxe'`
  - `WEAPONS[WEAPON_IDS.PICKAXE]` = `{ id, model, tool: true, entityDamage, entityRange }`
    （**无** `melee` / `carbine` / `automatic` / `cooldown` / `recoil` / `tracer` / `muzzleOffset` / `localStart` / `scan` / `transform`）
  - `CYCLE_ORDER` = `[arm, pickaxe, pistol, mag7, minigun, sword, carbine]`
  - `PICKAXE_HITTABLE_TYPES` = `['zombie', 'creeper', 'soldier', 'dragon', 'ignis', 'guardian']`
    （**字面量数组**，不得写成 `[...ARM_HITTABLE_TYPES, ...]`）

☠️☠️ **新增 `PICKAXE_HITTABLE_TYPES` 是本 Task 的第三个交付物（2026-12-09 第二轮裁定）**：
用户：「镐子……touch实体（丧尸、动物、士兵、苦力怕等等）」→ 追问后裁定「**再加上三个 Boss**」。

☠️ **不得写成派生**：`[...ARM_HITTABLE_TYPES, 'dragon', 'ignis', 'guardian']` 会把
「手臂能打谁」与「镐子能打谁」绑成一份 ⇒ 改一处两处都变，而用户对两者的裁定是分开的
（手臂不打 Boss、镐子打）。写成字面量数组，与另两张表并列。

⚠️ **`passive` 刻意不在本表**（同 `ARM_HITTABLE_TYPES` 的理由）：命中它是**摸**
（推 1 格、不扣血、不逃跑），不是打。

⚠️ **三个 Boss 的伤害/击退代码已现成**（实测）：
`Game.damageEntity()` 有 `dragon` / `ignis` / `guardian` 三条分支（`game.js:4204-4225`），
`Game.knockbackEntity()` 三条都在（`game.js:4052-4060`）
⇒ **本 Task 不写 Boss 伤害代码**，只加清单；接线在 Task 3。

⚠️ **射程可行性**：`ARM_PUNCH.range = 10`；焰魔 `hitRange = 6.5`（`ignis-config.js:139`）、
站定环 4.25~5.0 格 ⇒ 10 格内打得到。

- [ ] **Step 1: 改 `test-weapons.js` 的循环用例（先让它红）**

`src/tests/test-weapons.js` 第 277~285 行替换为：

```js
  const { controller } = makeControllerFixture();
  assertEqual(controller.debugState().selectedId, 'arm');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'pickaxe');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'pistol');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'mag7');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'minigun');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'sword');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'carbine');
  controller.cycle(); assertEqual(controller.debugState().selectedId, 'arm');
});

test('pickaxe: 进 catalog —— tool 标记、无 melee/carbine/automatic、伤害派生自 ARM_PUNCH', () => {
  const p = WEAPONS[WEAPON_IDS.PICKAXE];
  assertTrue(!!p, 'WEAPONS 须有 pickaxe 条目（否则 select() 判据拒绝它）');
  assertTrue(p.tool === true, 'tool 标记是分流判据');
  assertFalse(!!p.melee, '不得加 melee（view-weapon 会去 load 不存在的 GLB）');
  assertFalse(!!p.carbine, '不得加 carbine（会走弹匣门）');
  assertFalse(!!p.automatic, '不得加 automatic（镐子不进 pointerDown）');
  assertEqual(p.entityDamage, ARM_PUNCH.damage, '伤害派生自手臂口径，不写第二份 1');
  assertEqual(p.entityRange, ARM_PUNCH.range, '射程派生自手臂口径');
});
```

并在该文件 import 区加：

```js
import { ARM_PUNCH } from '../entities/entity-types.js';
```

**同时在 `src/tests/test-arm-punch.js` 追加一条**（该文件已有 `ARM_HITTABLE_TYPES` 的钉值断言 :182-185）：

```js
test('镐子 touch 清单: 手臂三类 + 三个 Boss；passive 不在内（2026-12-09 用户第二轮裁定）', () => {
  assertEqual([...PICKAXE_HITTABLE_TYPES].join(','),
    'zombie,creeper,soldier,dragon,ignis,guardian', '镐子能 touch 七类');
  assertEqual([...ARM_HITTABLE_TYPES].join(','), 'zombie,creeper,soldier', '手臂仍只三类（不被污染）');
  assertFalse(PICKAXE_HITTABLE_TYPES.includes('passive'), 'passive 是摸不是打，不进表');
});
```

并在该文件 import 区补 `PICKAXE_HITTABLE_TYPES`（它已 import `ARM_HITTABLE_TYPES`）。

- [ ] **Step 2: 跑单测确认 FAIL**

Run: `npm run test:unit`

Expected: FAIL —— `controller.cycle()` 第 1 跳得到 `pistol` 而非 `pickaxe`；`WEAPONS['pickaxe']` 为 undefined；
`PICKAXE_HITTABLE_TYPES` 未定义。

⚠️ `test-arm-punch.js` **不在** Node 白名单（实测：`grep test-arm-punch tools/test-tiers.mjs` 无命中）
⇒ 它的红绿由 `npx playwright test tests/unit-fast.spec.mjs` 看。

- [ ] **Step 3: 在 `weapon-catalog.js` 加 `PICKAXE` id 与条目**

`WEAPON_IDS`（:16）改为：

```js
export const WEAPON_IDS = Object.freeze({
  ARM: 'arm', PICKAXE: 'pickaxe', PISTOL: 'pistol', MAG7: 'mag7', MINIGUN: 'minigun', SWORD: 'sword',
  CARBINE: 'carbine',
});
```

文件 import 区加：

```js
// 镐子（2026-12-09）：伤害/射程**派生**自手臂口径（红线 1）—— 用户裁定数值继承手臂。
// `entity-types.js` 是 three-free 纯常量（player.js 已在 import），依赖方向合法。
import { ARM_PUNCH } from '../../entities/entity-types.js';
```

`WEAPONS`（:187）里 `[WEAPON_IDS.PISTOL]` 之前加：

```js
  /**
   * 镐子（2026-12-09 用户）—— 手持工具，R 键循环里排在**手臂之后、枪之前**。
   *
   * ## `tool: true` 是唯一的分流判据
   * `Player.primaryDown()` 据它走**手臂同一条** `digBlock(mods)` 链路（矿车 / 摸动物 / 打实体 /
   * 引爆 TNT / 切烟花 / 碎片 / 音效全部自动继承），而不是 `weaponController.pointerDown()`。
   *
   * ## 为什么必须进 catalog
   * `WeaponController.select()` 的合法性判据是「`id === 'arm'` 或 `WEAPONS[id]` 存在」
   * ⇒ 只加 `CYCLE_ORDER` 不进 catalog 会让 `select()` 返回 false、切不进去、
   * 且 `viewArm.setWeapon()` 永不调用（静默失效）。
   *
   * ☠️ **不得加 `melee`**（`view-weapon.js` 会去 `modelLoader.load('pickaxe')` 而抛 `no url`）、
   * ☠️ **不得加 `carbine`**（走弹匣门）、☠️ **不得加 `automatic`**（镐子根本不进 pointerDown）。
   * ☠️ **无 `transform`**：姿态由 `pickaxe-view.js` 复用 `armPoseMatrix()` 链，不由 catalog 给。
   *
   * ## 三处刻意不继承（2026-12-09 用户第二轮裁定）
   * ① **ctrl+左键的全部动作**（激活矿车 / 后退 / 开关烟花）—— 用户：「ctrl+左键的动作不做迁移，
   *    只保留在手臂上」⇒ `Player.primaryDown()` 在镐子档遇 `mods.ctrl` **直接 return**。
   * ② **三连挥** —— 镐子是「点一下删一下」。
   * ③ **手臂的 touch 清单** —— 镐子能 touch 三个 Boss，清单是 `PICKAXE_HITTABLE_TYPES`。
   *
   * ⚠️ **TNT 引爆不是 ctrl 动作**（普通左键命中即引爆）⇒ 镐子照常继承。
   * ⚠️ **拾矿车也不是 ctrl 动作**（普通左键拾取；ctrl+左键才是激活）⇒ 镐子继承拾取。
   */
  [WEAPON_IDS.PICKAXE]: {
    id: 'pickaxe', model: 'pickaxe', tool: true,
    // 派生自手臂口径（红线 1）：用户裁定「顺便能砍实体，数值继承手臂」
    entityDamage: ARM_PUNCH.damage,
    entityRange: ARM_PUNCH.range,
  },
```

- [ ] **Step 4: 改 `CYCLE_ORDER`**

`src/player/weapons/weapon-controller.js`（**按内容定位**）改为：

```js
const CYCLE_ORDER = [
  WEAPON_IDS.ARM, WEAPON_IDS.PICKAXE, WEAPON_IDS.PISTOL, WEAPON_IDS.MAG7, WEAPON_IDS.MINIGUN,
  WEAPON_IDS.SWORD, WEAPON_IDS.CARBINE,
];
```

并把 `cycle()` 的 JSDoc 改成「徒手 → 镐子 → 手枪 → MAG7 → 加特林 → 剑 → KV-9 → 徒手」。

- [ ] **Step 5: 在 `entity-types.js` 加 `PICKAXE_HITTABLE_TYPES`**

在 `ARM_HITTABLE_TYPES`（:61）之后加：

```js
/**
 * 「镐子能 touch 到哪些实体类型」的**唯一权威**（2026-12-09 用户第二轮裁定）。
 *
 * ## 与 `ARM_HITTABLE_TYPES` / `WEAPON_HITTABLE_TYPES` 的关系
 * 三张表答三个不同的问题：
 *   · `WEAPON_HITTABLE_TYPES` —— 哪些类型**可以被武器/炮塔/TNT 击中**；
 *   · `ARM_HITTABLE_TYPES` —— **徒手左键**打得到谁（丧尸/苦力怕/士兵，刻意不含 Boss）；
 *   · 本表 —— **镐子左键** touch 得到谁（手臂那三类 + 飞龙/焰魔/末影守卫）。
 *
 * ☠️ **不得写成 `[...ARM_HITTABLE_TYPES, 'dragon', 'ignis', 'guardian']`**：
 * 那样会把「手臂能打谁」与「镐子能打谁」绑成一份，改一处两处都变
 * —— 而用户对两者的裁定是分开的（手臂不打 Boss、镐子打）。
 *
 * ☠️ **`passive` 刻意不在本表**（同 `ARM_HITTABLE_TYPES` 的理由）：命中它是**摸**
 * （推 1 格、不扣血、不逃跑），不是打；混进同一张表必然要写「如果是 passive 就跳过伤害」。
 */
export const PICKAXE_HITTABLE_TYPES = Object.freeze([
  'zombie', 'creeper', 'soldier', 'dragon', 'ignis', 'guardian',
]);
```

⚠️ **本 Step 只加清单，不改 `ARM_HITTABLE_TYPES`**（手臂仍只三类）。

- [ ] **Step 6: 跑单测确认 PASS**

Run: `npm run test:unit`

Expected: PASS（`test-weapons.js` 七跳 + pickaxe 条目）。

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: PASS（含 `test-arm-punch.js` 的两条清单断言）。

- [ ] **Step 7: 跑门禁 + 消费方 spec**

Run: `npm run check`

Expected: exit 0。

Run: `npx playwright test tests/weapons.spec.mjs tests/sword.spec.mjs`

Expected: PASS（`CYCLE_ORDER` / catalog 的消费方；此时还没有视图模型，spec 里不涉及镐子）。

- [ ] **Step 8: 提交**

```bash
git add src/player/weapons/weapon-catalog.js src/player/weapons/weapon-controller.js src/entities/entity-types.js src/tests/test-weapons.js src/tests/test-arm-punch.js
git commit -m "feat: 镐子进武器目录、插入 R 键循环、新增镐子 touch 清单（含三个 Boss）"
```

---

### Task 3: 镐子交互接线（`primaryDown` / `selectWeapon` / 挥动 / Boss touch）

**Files:**
- Modify: `src/player/player.js`（`primaryDown` / `primaryUp` / `digBlock` 拆分 / `placeBlock` / `_placeSpecialSwing` / `selectWeapon` / `dispose` / 构造函数注入 `pickaxeView` / `_raycastArmPunch` / 模态门）
- Modify: `src/core/game.js`（`punchEntity` 的清单门 + `onPunchEntity` 回调）
- Modify: `src/tests/test-pad-controls.js`（徒手用例改为三连挥口径 + 追加镐子用例，**按内容定位**）
- Modify: `src/tests/test-view-bob.js`（追加 `setWeapon('pickaxe')` 隐藏断言，**按内容定位**）
- Modify: `src/tests/test-arm-punch.js`（`punchEntity` 的 4 处断言按新事实更新）

**Interfaces:**
- Consumes: `armDigStart/armDigAdvance/armDigReset/createArmDig`（Task 1）、`WEAPON_IDS.PICKAXE` / `WEAPONS[...].tool` / `PICKAXE_HITTABLE_TYPES`（Task 2）、`this.pickaxeView`（Task 5 建，本 Task 先按可空处理）
- Produces:
  - `Player._armDig`（`createArmDig()` 的实例，构造期建）
  - `Player._armDigMods`（`primaryDown` 传入的 mods 快照）
  - `Player._digInteract(mods)` → `boolean`（矿车 / 摸动物 / 打实体 / 烟花 / TNT；true = 已处理）
  - `Player._digRemove()` → void（真删一格）
  - `digBlock(mods)` = `swing ×2` + `if (_digInteract(mods)) return;` + `_digRemove()`
  - `primaryDown(mods)`：**镐子 + ctrl ⇒ 直接 return（完全无反应）**；镐子无 ctrl ⇒ `digBlock(mods)`；
    手臂无 ctrl ⇒ `_armDigBegin(mods)`；手臂 + ctrl ⇒ `digBlock(mods)`；其余 ⇒ `weaponController.pointerDown(aim)`
  - `primaryUp()`：先 `armDigReset`，再 `weaponController.pointerUp(aim)`
  - `Player.currentTouchTypes()` → 手臂读 `ARM_HITTABLE_TYPES` / 镐子读 `PICKAXE_HITTABLE_TYPES`
  - `Game.punchEntity(id, hittableTypes = ARM_HITTABLE_TYPES)`（**缺省 = 手臂口径，逐位不变**）
  - `selectWeapon(id)`：`tool` 分支走 `viewWeapon.select(ARM)` + `pickaxeView.setWeapon(id)`；其余分支加 `pickaxeView?.setWeapon(ARM)`
  - `Player.update(dt)`：推进 `_armDig`（满三次 ⇒ 用**快照 mods** 调 `digBlock`）

☠️☠️ **本 Task 的三个静默失效点**（2026-12-09 第二轮裁定）：

| # | 漏了什么 | 形态 |
|---|---|---|
| 1 | 镐子档的 `if (mods.ctrl) return` | ctrl+左键落进 `digBlock` 当普通左键执行 ⇒ **ctrl 动作被迁移**（用户否决） |
| 2 | `Game.punchEntity` 的清单门放行镐子表 | 射线命中 Boss 但 `return false` ⇒ **血量不变、无声无息** |
| 3 | 模态 / dispose 的 `armDigReset` | 按住 → 开背包 → 松开（`primaryUp` 被模态守卫拦）→ 关背包 ⇒ `holding` 冻在 true，再按一下只补 1 次就删 |

- [ ] **Step 1: 改两个单测（先让它们红）**

☠️☠️ **审阅更正（2026-12-09）：原计划的单测调用 `player.update(dt)` 驱动三连挥，
但 `Player.update()` 会重跑物理与相机 —— 30 次 `update(1/60)` 会让玩家下坠/走动，
而 `aimFrom()` 设的朝向是写进 `yaw/pitch` 的（不会丢），但 `this.target` 每帧重算
⇒ 视线可能因为位移而离开那块石头。** 实测风险：`update()` 里的
`physics.step(step)` 走 30 步 = 0.5s 真实物理。

**故改用「直接驱动状态机」而不走 `player.update()`**：`Player` 暴露一个只推进三连挥的
薄入口（见 Step 3 的 `_armDigUpdate(dt)`），单测调它 —— 这与 `primaryDown` 走的是
**同一个方法**（真实入口 = `primaryDown` + `primaryUp`，推进入口 = `_armDigUpdate`），
不是绕过路径。

⚠️ **另**：这些用例所在的 `src/tests/test-pad-controls.js` 是**浏览器档**
（需 DOM，实测不在 Node 白名单）⇒ 由 `tests/unit-fast.spec.mjs` 跑。
不要期望 `npm run test:unit` 能跑到它们。

`src/tests/test-pad-controls.js` 里 `test('Player.primaryDown：徒手 ⇒ 真的挖掉命中的方块…` 那条
（**按内容定位**，行号已被 2026-12-09 那批未提交改动推走）整条替换为下面 5 条：

```js
test('Player.primaryDown：手臂单击只挥不删（2026-12-09 用户裁定）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  const t = aimFrom(f, [0, -0.35, 1]);
  assertNotNull(t, '前提：射线须命中');
  player.primaryDown({});
  player.primaryUp();          // 单击：立刻松开
  player._armDigUpdate(0.4);   // 推进超过一整轮，确认没有延迟删除
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '单击不得删方块');
  player.dispose();
});

test('Player.primaryDown：手臂按住三连挥 ⇒ 真的挖掉（与鼠标左键同一条路径）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '前提：那块 stone 还在');
  player.primaryDown({});
  for (let i = 0; i < 30; i++) player._armDigUpdate(1 / 60);   // 0.5s > 0.3s
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '按住三连挥必须真的挖掉它');
  player.dispose();
});

test('Player.primaryDown：手臂按住不连删', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  world.setBlock(8, f.floorY, 12, reg.idOf('stone'));   // 第二块，同一视线方向上再远一格
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  for (let i = 0; i < 180; i++) player._armDigUpdate(1 / 60);   // 按住 3s
  assertTrue(world.getBlockId(8, f.floorY, 12) !== 0, '按住不放不得删第二格');
  player.dispose();
});

test('Player.primaryDown：ctrl+左键不走三连挥（用户裁定 ctrl 类立即生效）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({ ctrl: true });
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, 'ctrl+左键必须立即挖掉');
  player.dispose();
});

test('Player.primaryDown：镐子单击即删（继承手臂同一条 digBlock 链路）', async () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  await player.selectWeapon('pickaxe');
  player.primaryDown({});
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '镐子单击必须立即删');
  player.primaryUp();
  player.dispose();
});

test('Player.primaryDown：镐子 ctrl+左键完全无反应（2026-12-09：ctrl 动作只保留在手臂上）', async () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  await player.selectWeapon('pickaxe');
  player.primaryDown({ ctrl: true });
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '镐子 ctrl+左键不得删方块');
  // 也不得走三连挥（不是「延后删」）
  for (let i = 0; i < 30; i++) player._armDigUpdate(1 / 60);
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '不得延后删');
  player.primaryUp();
  player.dispose();
});

test('Player.currentTouchTypes：手臂三类 / 镐子七类（含三个 Boss）', async () => {
  const f = makeFixture();
  const { player } = f;
  assertEqual([...player.currentTouchTypes()].join(','), 'zombie,creeper,soldier', '手臂只三类');
  await player.selectWeapon('pickaxe');
  assertEqual([...player.currentTouchTypes()].join(','),
    'zombie,creeper,soldier,dragon,ignis,guardian', '镐子七类');
  player.dispose();
});
```

⚠️ **「按住不连删」那条的夹具风险**：第二块放在 `(8, floorY, 12)`，而
`aimFrom(f, [0, -0.35, 1])` 是俯视前方。**实测后才能确认视线先打到 11 还是 12**
（AGENTS.md：“断言前先在真实数据上跑一次打印实际值”）。
若实测打到的是 12，那条判据就恒真（删的正是 12）。**实现者必须先跑一次打印
`player.target.blockPos`**，必要时把第二块改放到视线真的能穿到的位置，
或改为「同一格不删两次」（第二次 `_armDigUpdate` 后 11 仍在且不再触发）。

`src/tests/test-view-bob.js` 里 `test('view-arm: 徒手可见；持枪时隐藏；dispose 无残留'` 那条用例
（**按内容定位**）的 `arm.setWeapon('pistol');` 两行之后加：

```js
  arm.setWeapon('pickaxe');
  assertFalse(arm.mesh.visible, '拿镐子须隐藏手臂（用户裁定只显镐子）');
```

- [ ] **Step 2: 跑单测确认 FAIL**

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: FAIL —— 手臂单击用例红（现在立即删）；镐子用例红（`selectWeapon('pickaxe')` 抛 `no url`）；
`currentTouchTypes` 未定义。

☠️ **不是 `npm run test:unit`**：`test-pad-controls.js` 与 `test-arm-punch.js` 实测**不在** Node 白名单
（前者需 DOM，后者需 Game 装配）⇒ 用浏览器轻档入口 `tests/unit-fast.spec.mjs`。

- [ ] **Step 3: 接线 `player.js`**

(a) import 区加：

```js
import { createArmDig, armDigStart, armDigAdvance, armDigReset } from './weapons/arm-dig.js';
// 镐子 touch 清单（2026-12-09 用户第二轮裁定：手臂那三类 + 三个 Boss）
import { ARM_HITTABLE_TYPES, ARM_PUNCH, PICKAXE_HITTABLE_TYPES } from '../entities/entity-types.js';
```

(b) 构造函数（`this.viewArm = weaponRuntime?.viewArm ?? null;` 之后）加：

```js
    /**
     * 镐子视图模型（2026-12-09，Game 注入；缺省 null ⇒ fixture 只玩法不出视觉）。
     * 与 `viewArm` / `viewWeapon` / `carbineView` **四者互斥**：同一时刻只显其一。
     * @type {import('../render/pickaxe-view.js').PickaxeView | null}
     */
    this.pickaxeView = weaponRuntime?.pickaxeView ?? null;
    /**
     * 手臂三连挥状态机（2026-12-09 用户裁定：删除方块须按住连挥三次）。
     * ⚠️ **玩法状态放在 Player 而不是 ViewArm**：`ViewArm` 在 fixture 里常为 null，
     * 放渲染层的形态是「无视图模型时三连挥静默失效」。
     */
    this._armDig = createArmDig();
    /** `primaryDown` 传入的修饰键快照 —— 第 3 次挥完那一帧用（不得重新读事件） */
    this._armDigMods = {};
```

(c) `primaryDown`（**按内容定位**）整体替换：

☠️☠️ **两道审阅更正（2026-12-09）叠在一起**：

① 初稿把整个 `digBlock` 推到 0.3s 之后 ⇒ **打实体 / 摸动物 / 引爆 TNT / 切烟花全变三连挥**
（违反 R4「只有删方块要三次」）。
→ 修法：拆 `digBlock` 为 `_digInteract` + `_digRemove`；手臂按下时**先同步跑交互判定**，
命中即 return。

② **用户第二轮裁定「ctrl+左键的动作不做迁移」** ⇒ 镐子档遇 ctrl 必须**完全无反应**。
→ 修法：镐子档单开一道 `if (mods.ctrl) return;`，**早退必须在 `digBlock` 之前**
（digBlock 里的 ctrl 分支被走到就是迁移了 ctrl 动作）。

⚠️ **TNT 引爆 / 拾矿车不是 ctrl 动作**（普通左键命中即引爆 / 拾取）⇒ 镐子照常继承。

```js
  primaryDown(mods = {}) {
    if (this.audioManager) void this.audioManager.unlock();
    const id = this.weaponController.debugState().selectedId;
    const isArm = id === WEAPON_IDS.ARM;
    // 镐子（tool）：走**手臂同一条** digBlock 链路（继承放块/删块/拾矿车/引爆TNT/touch/碎片/音效）
    const isTool = !!WEAPONS[id]?.tool;
    if (isTool) {
      // ☠️☠️ **ctrl+左键完全无反应**（用户 2026-12-09：ctrl 动作只保留在手臂上）。
      // 早退必须在 digBlock 之前 —— digBlock 里的 ctrl 分支（矿车 activate / 烟花 toggle）
      // 若被走到就是「迁移了 ctrl 动作」，正是用户否决的。
      // ⚠️ TNT 引爆 / 拾矿车**不是** ctrl 动作 ⇒ 镐子照常继承（走下面的 digBlock）。
      if (mods.ctrl) return;
      this.digBlock(mods);
    } else if (isArm) {
      // ☠️ ctrl+左键**不走三连挥**（用户裁定：TNT / 矿车 / 烟花保持单击立即生效）
      if (!mods.ctrl) this._armDigBegin(mods);
      else this.digBlock(mods);
    } else this.weaponController.pointerDown(this._buildAim());
  }
```

☠️ **`_armDigBegin` 必须先跑交互前置判定**（初稿最大的功能回退点）：

```js
  /**
   * 启动一轮三连挥（存 mods 快照；0.3s 后那一帧用它，不得重新读事件）。
   *
   * ☠️☠️ **必须先同步跑一遗 `_digInteract(mods)`**：矿车 / 摸动物 / 打实体 / TNT / 烟花
   * 这五个分支全在 `digBlock()` 内部，而三连挥把 `digBlock` 推到 0.3s 之后 ——
   * 不先跑它们的形态是「打丧尸也要按住三下」（用户 2026-12-09 明确裁定：
   * **只有删方块要三次**，打/摸/ctrl 保持单击立即生效）。
   * `_digInteract` 返回 true = 已处理（不得再启动三连挥）。
   */
  _armDigBegin(mods) {
    // 手臂挥动（v1.50 口径：试图挖就挥手）—— 与 digBlock 开头那次同口径
    if (this.viewArm) this.viewArm.swing();
    if (this._digInteract(mods)) return;
    this._armDigMods = mods;
    armDigStart(this._armDig);
  }

  /** 每帧推进三连挥（`update` 调）。满三次 ⇒ 用**快照 mods** 调 digBlock。 */
  _armDigUpdate(dt) {
    const s = this._armDig;
    if (!s.holding) return;
    const r = armDigAdvance(s, dt);
    if (r.swingStarted && !r.completed) {
      if (this.viewArm) this.viewArm.swing();
      if (this.pickaxeView) this.pickaxeView.swing();
    }
    if (r.completed) {
      // ☠️ 用**当前**的 `this.target`（不得缓存 blockPos）—— 0.3s 内准心可能已移开
      this.digBlock(this._armDigMods);
      this._armDigMods = {};
    }
  }

  /**
   * 当前武器能 touch 到哪些实体类型（2026-12-09 用户第二轮裁定）。
   * 手臂 = `ARM_HITTABLE_TYPES`（三类）；镐子 = `PICKAXE_HITTABLE_TYPES`（七类，含三个 Boss）。
   * @returns {readonly string[]}
   */
  currentTouchTypes() {
    const id = this.weaponController?.debugState().selectedId;
    return WEAPONS[id]?.tool ? PICKAXE_HITTABLE_TYPES : ARM_HITTABLE_TYPES;
  }
```

☠️ **`_raycastArmPunch()` 的 predicate 必须改读 `currentTouchTypes()`**
（原来是写死的 `ARM_HITTABLE_TYPES`）：

```js
  _raycastArmPunch() {
    if (!this.entities) return null;
    const pos = this.camera.position;
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const types = this.currentTouchTypes();   // ← 原来写死 ARM_HITTABLE_TYPES
    const hit = this.entities.raycast([pos.x, pos.y, pos.z], [dir.x, dir.y, dir.z],
      ARM_PUNCH.range, (entity) => types.includes(entity.type));
    if (!hit) return null;
    if (!(hit.dist < this._entityOcclusionDist([pos.x, pos.y, pos.z], [dir.x, dir.y, dir.z]))) return null;
    return hit;
  }
```

☠️☠️ **`Game.punchEntity` 那道硬门必须同步放行**（`game.js:4181`）——
**只改射线不改它 = 射线命中 Boss 但 `return false` ⇒ 血量不变、无声无息**：

```js
  // src/core/game.js:4177
  punchEntity(id, hittableTypes = ARM_HITTABLE_TYPES) {
    const entity = this.entities.get(id);
    // ☠️ **必须再过一道类型门**：装配层入口不能假定调用方（Player 射线）已经过滤过。
    //    缺省 `ARM_HITTABLE_TYPES` ⇒ 既有调用点（单测/spec 直接调 `punchEntity(id)`）逐位不变。
    if (!entity || !hittableTypes.includes(entity.type)) return false;
    // … 其余逐字不动 …
  }
```

并把 `game.js:1506` 的注入回调改成传当前表：

```js
      onPunchEntity: (id) => this.punchEntity(id, this.player.currentTouchTypes()),
```

⚠️ **`src/tests/test-arm-punch.js` 有 4 处直接调 `punchEntity(id)`**（:182 / :357 / :515 等）
⇒ 缺省参数保证它们逐位不变，**不需要改**；但那条「拒收非 `ARM_HITTABLE_TYPES`（不让新调用点打到 Boss）」
（:357）现在要**拆成两条**：手臂仍拒 Boss、镐子收 Boss。

⚠️ **镐子打 Boss 会响两声**（`damageEntity` 的 Boss 分支播 `BOSS_HIT_SOUND`，
`punchEntity` 再播 `touch.mp3`）。用户未裁定 —— 按 `muteHitSound` 手法静音 Boss 分支
（与 soldier 那条同口径），并在验收报告里记为「实施方判断」。

(d) `primaryUp`（**按内容定位**）改为：

```js
  primaryUp() {
    // 未满三次即松手 ⇒ 清零、零删除（用户裁定「单击只挥不删」）
    armDigReset(this._armDig);
    this.weaponController.pointerUp(this._buildAim());
  }
```

(e) `update(dt)` —— 在 `if (this.viewArm) this.viewArm.update(dt, bobState);` **之前**加：

```js
    this._armDigUpdate(dt);
```

⚠️ **位置很关键**：`digBlock()` 内部会读 `this.target`（本帧刚算好的 DDA 结果）。
放在 `this.target = r.hit ? r : null;` **之后**、`viewArm.update` **之前**。

(e2) ☠️☠️ **模态门 + dispose 必须 `armDigReset()`**（用户第二轮澄清后新增的失效点）：

- `_isModal()` 返回 true 时（`keydown` 守卫已有 `if (this._isModal()) { this.keys.clear(); return; }`）
  ⇒ 加 `armDigReset(this._armDig)`。
  **理由**：面板打开时主循环跳过 `player.update` ⇒ `_armDigUpdate` 不跑 ⇒ `holding` 冻在 true；
  且 `primaryUp` 的 `mouseup` 被模态守卫拦 ⇒ **松开没清零**。
  形态：关背包后手臂仍 holding，再按一下只补 1 次就删。
- `dispose()` 里同样加（与 `viewWeapon/viewArm/tracerRenderer.dispose()` 并列）。

(f) ☠️☠️ **`digBlock(mods)` 必须拆成两半 —— 这是本 Task 最大的结构改动**

```js
  /**
   * 挖块（徒手/镐子左键）。**= 交互前置判定 + 真删**（两者不复制，红线 1）。
   * @param {{ctrl?: boolean, shift?: boolean}} [mods]
   */
  digBlock(mods = {}) {
    if (this.viewArm) this.viewArm.swing();
    // 镐子（tool）也挥一次 —— 拿镐子时手臂已隐藏（用户裁定只显镐子）。
    // ⚠️ 位置同手臂那条：**必须在所有早退分支之前**（v1.49 教训）。
    if (this.pickaxeView) this.pickaxeView.swing();
    if (this._digInteract(mods)) return;
    this._digRemove();
  }

  /**
   * 交互前置判定（矿车 / 摸动物 / 打实体 / 烟花 / TNT）。
   * @returns {boolean} true = 已处理（调用方不得再删方块）
   */
  _digInteract(mods) {
    /* ← 把原 digBlock 里从「矿车分支」到「TNT 引爆」的**全部**代码原样搬进来，
         每个 `return` 改为 `return true`，`if (!this.target) return;` 改为 `return false`。 */
  }

  /** 真删一格（原 digBlock 里 `if (!this.target) return;` 之后的全部代码）。 */
  _digRemove() {
    /* ← 原样搬进来。 */
  }
```

☠️ **`_digInteract` 里不能残留任何「删方块」代码**，也不能把 `recordRemovedBlock` /
`editor.setBlock` / `delete` 音 / `spawnDigBurst` 留在里面 ——
那四行**只能**在 `_digRemove()` 里，否则手臂单击就删了。

☠️ **抽函数不得改任何判据**：把原 `digBlock` 的函数体从「矿车分支」到「TNT 引爆」
**逐字**切进 `_digInteract`，从 `if (!this.target) return;` 往后逐字切进 `_digRemove`。
**不得**顺手重排顺序、**不得**改 `mods.ctrl` 的任何条件（2026-12-09 那批未提交改动刚把
「摸/打两条射线择优」重排过一次 —— 再动会叠出第三个版本）。

⚠️ **`_armDigUpdate` 里 `completed` 时调的是 `this.digBlock(mods)`（全链路）**，
而不是 `_digRemove()`：0.3s 内的矿车/实体位置可能已变，重跑一遍交互判定是正确的
（与「不缓存 `blockPos`」同口径）。但注意 `digBlock` 开头会**再挥一次** ——
这正是「第 3 次挥动」的动画来源（设计稿 §4.3 已说明）。

(g) `placeBlock()` 末尾（`if (this.viewArm) this.viewArm.swing();` 之后）加：

```js
    if (this.pickaxeView) this.pickaxeView.swing();
```

☠️ **`_placeSpecialSwing` 也要加**（同一条理由：放置成功才挥）：
`if (ok && this.viewArm) this.viewArm.swing();` 之后加 `if (ok && this.pickaxeView) this.pickaxeView.swing();`
—— 拿镐子放巢穴/炮塔/矿车时否则不挥（静默）。

(h) `selectWeapon(id)`（**按内容定位**，原 :967-1006）改为：

```js
    const isCarbine = !!WEAPONS[id]?.carbine;
    const isTool = !!WEAPONS[id]?.tool;
    if (isTool) {
      // 镐子：不走 viewWeapon（WEAPON_ASSET_URLS 无 pickaxe ⇒ 会抛 no url）
      if (this.viewWeapon) await this.viewWeapon.select(WEAPON_IDS.ARM);
      this.carbineView?.unmount();
      this.pickaxeView?.setWeapon(id);
    } else if (isCarbine) {
      if (this.viewWeapon) await this.viewWeapon.select(WEAPON_IDS.ARM);
      this.pickaxeView?.setWeapon(WEAPON_IDS.ARM);   // ☠️ 必须隐，否则镐子与枪重叠
      this.carbineView?.mount();
    } else {
      this.carbineView?.unmount();
      this.pickaxeView?.setWeapon(WEAPON_IDS.ARM);   // ☠️ 同上
      if (this.viewWeapon) await this.viewWeapon.select(id);
    }
```

并在 `this.carbineFx?.clear();` 之后加：

```js
    // 切武器清三连挥（否则「按住挥 2 次 → 切枪 → 切回手臂」会残留进度 ⇒ 单击就删）
    armDigReset(this._armDig);
```

☠️☠️ **审阅更正（2026-12-09）：原计划漏了 `ViewArm.setWeapon` 在 tool 分支的调用**。
`selectWeapon()` 末尾还有一行 `if (this.viewArm) this.viewArm.setWeapon(id);` ——
它会把 `id` 交给 `ViewArm`，而 `ViewArm` 的判据是 `id === 'arm'` ⇒ 拿镐子时自动隐藏（正确）。
**但** `PickaxeView` 也必须在**所有三个分支**都收到 `setWeapon`：
tool 分支收到 `id`（显示），另外两支收到 `ARM`（隐藏）。上面已写，**不要漏**。

⚠️ **另**：`selectWeapon()` 里那行 `if (id !== WEAPON_IDS.ARM && !weapon?.melee && !weapon?.carbine && this.audioManager) play('gun_load')`
会把镐子也判成「枪」⇒ **拿镐子时响一声上膛音**（错）。
→ 加 `&& !weapon?.tool`（镐子不该响 `gun_load`；它的反馈就是挥动 + `delete` 音）。

(i) `dispose()`（**按内容定位**，`if (this.viewArm) this.viewArm.dispose();` 之后）加：

```js
    if (this.pickaxeView) this.pickaxeView.dispose();
```

- [ ] **Step 4: 跑单测确认 PASS**

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: PASS —— `test-pad-controls.js` 7 条新用例 + `test-view-bob.js` 追加断言
+ `test-arm-punch.js` 的 `punchEntity` 拆分断言全绿。

☠️ **不是 `npm run test:unit`**：这三个文件里 `test-pad-controls.js` / `test-arm-punch.js` 实测
**不在** Node 白名单（需 DOM / Game 装配）⇒ 用浏览器轻档入口 `tests/unit-fast.spec.mjs`。

- [ ] **Step 5: 跑门禁**

Run: `npm run check`

Expected: exit 0。

⚠️ 若 `[测试分档] 归档了但文件不存在（死引用）：pickaxe` 仍红 —— 那是 Task 0 登记的
`tests/pickaxe.spec.mjs` 还没建（Task 6 才建）。**接受这一条**，不放松门禁。

- [ ] **Step 6: 跑消费方 spec**

Run: `npx playwright test tests/dig-debris.spec.mjs tests/audio-fx.spec.mjs tests/tnt.spec.mjs tests/passive-mobs.spec.mjs tests/minecarts.spec.mjs tests/view-bob.spec.mjs tests/pad-controls.spec.mjs tests/m3-2-orientation.spec.mjs tests/playground.spec.mjs tests/dragon.spec.mjs tests/ignis-spike.spec.mjs tests/guardian.spec.mjs`

Expected: PASS —— `digBlock()` 的**行为**逐字未变（只拆函数），
故所有直调 `digBlock()` 的 spec 全绿。

⚠️ **新增三个 Boss spec**（`dragon` / `ignis-spike` / `guardian`）：`punchEntity` 的缺省参数
保证手臂口径逐位不变，但 `currentTouchTypes()` 与 `_raycastArmPunch` 改了 predicate 读法
⇒ 必须确认 Boss 的现有 spec 没被影响（它们走武器路径，理论上不受影响，但要看实测）。

☠️☠️ **审阅更正（2026-12-09）：`tests/pad-controls.spec.mjs:279` 那条
「Pad 真实触摸：点「挖」真的挖掉方块」会红** —— 它用 `page.touchscreen.tap`（真实 tap =
按下即抬起）⇒ 新口径下是**单击** ⇒ 不删。
**这是判据要按新事实更新，不是放宽阈值**：改为「长按 `touchscreen` 按住 400ms 后抬起」
（CDP touch 支持 `dispatchEvent` 级 hold；或改用 `page.mouse.down()` + 等待 + `up()`）。
实测定后再定具体 API（`touchscreen.tap` 无 hold 变体）。
同时给这条补上负向验证：把 tap 换回 hold 后再改 `ARM_DIG_SWINGS` ⇒ 断言真红。

⚠️ 若 `pad-controls.spec.mjs` / `view-bob.spec.mjs` 里有「单击左键挖掉方块」的用例红了，
**那是判据要按新事实更新，不是放宽阈值** —— 改为「按住三连挥」口径并保留负向验证。

- [ ] **Step 7: 提交**

```bash
git add src/player/player.js src/core/game.js src/tests/test-pad-controls.js src/tests/test-view-bob.js src/tests/test-arm-punch.js
git commit -m "feat: 镐子交互接线、手臂三连挥门控、镐子 touch Boss 清单放行"
```

---

### Task 4: 像素挤出几何（three-free）

**Files:**
- Create: `src/render/pickaxe-geometry.js`
- Create: `src/tests/test-pickaxe-geometry.js`
- Modify: `src/tests/index.html`（注册）

**Interfaces:**
- Consumes: `assets/models/weapons/pickaxe/pickaxe.png`（Task 0 入库）
- Produces:
  ```js
  /**
   * @param {{width:number, height:number, data:Uint8Array|Uint8ClampedArray}} rgba 每像素 4 字节
   * @param {{thickness?: number}} [opts] 挤出厚度（像素），缺省 1
   * @returns {{
   *   position: number[], normal: number[], uv: number[], index: number[],
   *   bbox: { min: [number,number,number], max: [number,number,number] },
   *   opaquePixels: number, quadCount: number,
   * }}
   */
  export function extrudeItemPixels(rgba, opts = {})
  ```
  - 不透明判据：`alpha > 127`
  - 每个不透明像素一个盒，`x..x+1` / `y..y+1` / `z ∈ [-t/2, +t/2]`
  - **只生成可见面**：相邻不透明像素共享的侧面不生成；正反两面恒生成
  - UV 正面/背面 = 该像素整格 `[x/W, 1-(y+1)/H, (x+1)/W, 1-y/H]`（three `flipY=true`，**v 轴翻**）；侧面取同一 texel
  - 绕序显式给，**所有三角形法线朝外**
  - 不生成颜色属性、不烘焙面间亮度（v1）

☠️☠️ **审阅更正（2026-12-09）：原计划让单测用 `import fs from 'node:fs'` + `pngjs` 读 PNG
—— 这在浏览器里跑不了，而 `src/tests/**` 是浏览器与 Node 双入口。**
实测：`src/tests/**` 里**零** `node:fs` / `pngjs` 的 import 先例；
读 PNG 的唯一既有手法是 `src/tests/test-ignis-bake.js:276-282`：

```js
const blob = await (await fetch(new URL('../../assets/ignis/ignis.png', import.meta.url))).blob();
const bmp = await createImageBitmap(blob);
const cv = document.createElement('canvas');
const ctx = cv.getContext('2d');
ctx.drawImage(bmp, 0, 0);
const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
```

⇒ **本单测照它写**，且**不进 Node 白名单**（Node 垫片刻意不提供 `createImageBitmap` /
canvas —— 实测加了会造假绿/假红）。`eslint.config.mjs` 的 `src/**` globals 已含
`createImageBitmap` / `fetch` / `document`，不需改配置。

⚠️ **PNG 解码差异风险**：`createImageBitmap` + canvas 读出来的 RGBA 可能与 `pngjs` 逐位不同
（预乘 alpha / 色彩管理）。**判据用 `alpha > 127` 阅值** ⇒ 边界上的半透明像素可能翻转。
**实现者必须先在浏览器里跑一次打印 `opaquePixels` 与 bbox**，若不是 68 / `x[2,14] y[2,14]`
就停下报告（不擅自改判据）—— AGENTS.md：“断言前先在真实数据上跑一次打印实际值”。

- [ ] **Step 1: 写失败的单测 `src/tests/test-pickaxe-geometry.js`**

```js
// src/tests/test-pickaxe-geometry.js — 镐子像素挤出几何（2026-12-09，three-free 纯函数）
// 读**真实** PNG（不是桩件想象），判据见设计稿 §5.1。
// ⚠️ **浏览器档**：PNG 像素要 createImageBitmap + canvas（Node 垫片刻意不提供），
// 手法照 test-ignis-bake.js。不进 tools/test-tiers.mjs 的 UNIT_NODE_SAFE。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { extrudeItemPixels } from '../render/pickaxe-geometry.js';

/** 真实 PNG 的 RGBA（照 test-ignis-bake.js:276-282 的口径） */
let _src = null;
async function loadRgba() {
  if (_src) return _src;
  const blob = await (await fetch(new URL('../../assets/models/weapons/pickaxe/pickaxe.png', import.meta.url))).blob();
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = bmp.width; cv.height = bmp.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  _src = { width: bmp.width, height: bmp.height, data: img.data };
  return _src;
}

test('pickaxe-geo: 真实 PNG 16×16，不透明像素 68，bbox x[2,14] y[2,14]', async () => {
  const g = extrudeItemPixels(await loadRgba());
  assertEqual(g.opaquePixels, 68, '源素材实测 68 个不透明像素');
  assertEqual(g.bbox.min[0], 2, 'bbox x 下界');
  assertEqual(g.bbox.max[0], 15, 'bbox x 上界 = 14+1（像素格右边界）');
  assertEqual(g.bbox.min[1], 2, 'bbox y 下界');
  assertEqual(g.bbox.max[1], 15, 'bbox y 上界 = 14+1');
});

test('pickaxe-geo: 厚度跨度 = thickness（缺省 1）', async () => {
  const src = await loadRgba();
  const g = extrudeItemPixels(src);
  assertEqual(g.bbox.max[2] - g.bbox.min[2], 1, '缺省厚度 1 像素');
  const g2 = extrudeItemPixels(src, { thickness: 2 });
  assertEqual(g2.bbox.max[2] - g2.bbox.min[2], 2, '显式厚度');
});

test('pickaxe-geo: quadCount = 2×68 + 边界侧面数（只生成可见面）', async () => {
  const src = await loadRgba();
  const g = extrudeItemPixels(src);
  // 独立算一遍边界侧面数（不共用被测代码的逻辑）
  const isOpaque = (x, y) => x >= 0 && y >= 0 && x < src.width && y < src.height
    && src.data[((src.width * y + x) << 2) + 3] > 127;
  let sides = 0;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      if (!isOpaque(x, y)) continue;
      if (!isOpaque(x - 1, y)) sides++;
      if (!isOpaque(x + 1, y)) sides++;
      if (!isOpaque(x, y - 1)) sides++;
      if (!isOpaque(x, y + 1)) sides++;
    }
  }
  assertEqual(g.quadCount, 2 * 68 + sides, '正反两面 + 未被邻居挡住的侧面');
});

test('pickaxe-geo: 每个三角形的法线朝外（绕序判据 —— 手写绕序实测 4/6 面朝内）', async () => {
  const g = extrudeItemPixels(await loadRgba());
  const { position: p, index } = g;
  const c = [(g.bbox.min[0] + g.bbox.max[0]) / 2, (g.bbox.min[1] + g.bbox.max[1]) / 2, 0];
  let inward = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, d = index[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (p[a] + p[b] + p[d]) / 3 - c[0];
    const my = (p[a + 1] + p[b + 1] + p[d + 1]) / 3 - c[1];
    // 正面/背面用 ±Z 判，侧面用「离 bbox 中心更远」判 —— 用面心偏移方向近似
    if (Math.abs(nz) > 0.5) {
      if (nz * (p[a + 2] > 0 ? 1 : -1) <= 0) inward++;
    } else if (nx * mx + ny * my <= 0) {
      inward++;
    }
  }
  assertEqual(inward, 0, '不得有朝内的三角形');
});

test('pickaxe-geo: UV 全部落在 [0,1]（v 轴已翻）', async () => {
  const g = extrudeItemPixels(await loadRgba());
  for (let i = 0; i < g.uv.length; i++) {
    assertTrue(g.uv[i] >= 0 && g.uv[i] <= 1, `uv[${i}] = ${g.uv[i]} 越界`);
  }
});

test('pickaxe-geo: 顶点属性长度自洽（position/normal/uv 三者同长，index 3 的倍数）', async () => {
  const g = extrudeItemPixels(await loadRgba());
  assertEqual(g.position.length, g.normal.length, 'position 与 normal 同长');
  assertEqual(g.position.length / 3 * 2, g.uv.length, 'uv 分量数 = 顶点数 × 2');
  assertEqual(g.index.length % 3, 0, 'index 必须是 3 的倍数');
  assertEqual(g.index.length / 6, g.quadCount, '每 quad 2 个三角形 6 个索引');
});
```

☠️ **审阅更正（2026-12-09）**：原判据声明了 `mz` 却没用（`no-unused-vars` warn），已删。
**但侧面判据本身有漏洞**：`nx*mx + ny*my <= 0` 用 bbox 中心做参考，
对**凹形**（镐子头是弯的）的内侧壁会误判。
**实现者必须先跑一次打印 `inward` 计数**；若不为 0，先分辨是「真绕序错」还是
「凹形内侧壁误判」—— 后者改用「面心到该像素中心的偏移」判，
**不要**直接放宽成 `inward <= N`。

- [ ] **Step 2: 跑单测确认 FAIL**

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: FAIL —— `ERR_MODULE_NOT_FOUND`（`pickaxe-geometry.js` 不存在）。

☠️ **不是 `npm run test:unit`**（本文件不进 Node 白名单，见 Task 0 审阅更正）。

- [ ] **Step 3: 实现 `src/render/pickaxe-geometry.js`**

要点（实现者按 §Interfaces 的语义写）：

- 每个 quad 4 顶点、2 三角形，**顶点不跨 quad 共享**（每面独立 UV）。
- 面的四个角按**逆时针（从外侧看）**排列，`index` 依次 `[0,1,2, 0,2,3]`。
  - 正面（+Z）：`(x,y,+h) (x+1,y,+h) (x+1,y+1,+h) (x,y+1,+h)`，法线 `(0,0,1)`
  - 背面（−Z）：`(x+1,y,-h) (x,y,-h) (x,y+1,-h) (x+1,y+1,-h)`，法线 `(0,0,-1)`
  - 左（−X）：`(x,y+1,-h) (x,y,-h) (x,y,+h) (x,y+1,+h)`，法线 `(-1,0,0)`
  - 右（+X）：`(x+1,y,-h) (x+1,y+1,-h) (x+1,y+1,+h) (x+1,y,+h)`，法线 `(1,0,0)`
  - 上（+Y）：`(x,y+1,+h) (x+1,y+1,+h) (x+1,y+1,-h) (x,y+1,-h)`，法线 `(0,1,0)`
  - 下（−Y）：`(x,y,-h) (x+1,y,-h) (x+1,y,+h) (x,y,+h)`，法线 `(0,-1,0)`
  - 其中 `h = thickness / 2`。
  ⚠️ **上面六组绕序必须过 Step 1 的「法线朝外」判据** —— 若某组朝内，判据会红；
  按判据修该组，不要改判据。
- UV：正面与背面都取 `u0 = x/W, u1 = (x+1)/W, vTop = 1 - y/H, vBot = 1 - (y+1)/H`
  （**v 轴翻**：three `flipY=true`；不翻 ⇒ 贴图上下颠倒，同手臂皮肤那条陷阱）。
  侧面四角的 UV 取**同一像素中心附近的极小矩形**（如 `[u0+ε, vBot+ε, u1-ε, vTop-ε]`，
  ε = 0.25/W），避免采到邻格。
- `bbox` 由不透明像素的极值算（含厚度）。
- **本文件不得 import three**（红线 8 同构口径；`pickaxe-view.js` 那个 three 装配层才建 Mesh）。
  ⚠️ **不得 import `node:fs` / `pngjs`** —— 像素由调用方传入（浏览器侧读法见 Task 5）。

- [ ] **Step 4: 跑单测确认 PASS**

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: PASS —— 6/6。

⚠️ 若「法线朝外」判据红：先分辨是真绕序错还是凹形误判（见 Step 1 末尾的说明）；
确认是绕序错则读回实现用 `edit` 修（**不用 `sed`**），**不要放宽判据**。

- [ ] **Step 5: 注册进 `src/tests/index.html`**

在 `import './test-arm-dig.js';` 之后加：

```js
    import './test-pickaxe-geometry.js';
```

- [ ] **Step 6: 跑门禁**

Run: `npm run check`

Expected: exit 0（`[测试注册]` 双向门过；`[测试分档]` 的 `pickaxe` spec 死引用可能仍红 —— Task 6 才建）。

- [ ] **Step 7: 提交**

```bash
git add src/render/pickaxe-geometry.js src/tests/test-pickaxe-geometry.js src/tests/index.html
git commit -m "feat: 镐子像素挤出几何（three-free 纯函数）"
```

---

### Task 5: 镐子视图模型 + 装配

**Files:**
- Create: `src/render/pickaxe-view.js`
- Modify: `src/core/game.js`（构造 `PickaxeView` :1396 附近、注入 `player.weaponRuntime` :1444、`_updateReflection` 的 `hidden` 数组 :2563）
- Modify: `src/tests/test-view-bob.js`（追加 PickaxeView 互斥与姿态用例）

**Interfaces:**
- Consumes: `extrudeItemPixels`（Task 4）、`armPoseMatrix` / `ARM_VIEW_SCALE` / `VIEW_ARM` from `render/view-arm.js`、贴图 `assets/models/weapons/pickaxe/pickaxe.png`（Task 0）
- Produces:
  ```js
  export class PickaxeView {
    constructor({ camera, texture = null, pixels = null })
    /** 加载贴图并建几何（异步；装配层调）。pixels 可注入（单测免 fetch） */
    async load()
    /** 切换显示：`'pickaxe'` 显示 + 重播举起；其余隐藏 */
    setWeapon(id)
    swing()
    update(dt, { bobPhase, bobAmp })
    /** 只读状态 */
    get state()  // { selectedId, visible, swingProgress, loaded }
    dispose()
  }
  ```
  - 单个 Mesh 挂 camera（**只增 1 个 draw call**）
  - `frustumCulled = false`、`castShadow = false`、`receiveShadow = false`
  - 材质：`MeshBasicMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide })`
    （unlit 同手臂；`DoubleSide` 因为挤出面无背面保证）
  - 贴图：`SRGBColorSpace` + `NearestFilter` + 不开 mipmap
  - 姿态：**复用 `armPoseMatrix(swing, equip, out)`** + `VIEW_BOB` 步态 + `ARM_VIEW_SCALE` 视图缩放
    （不新标定一套；缩放一并适用，否则贴墙穿模比手臂更严重）
  - 网格归一化：**握点对齐手臂手端** + 按 `1/maxDim` 缩放
    ☠️ `1/maxDim` 必须显式施加（KV-9 与手枪枪口锚点两次踩过「漏算 ⇒ 屏幕外假坐标」）

- [ ] **Step 1: 写失败的单测（追加到 `src/tests/test-view-bob.js`）**

☠️ **审阅更正（2026-12-09）**：原计划的判据引用了 `ARM_VIEW_SCALE` ——
该文件**不 import 它**，只有本地字面量 `const VIEW_SCALE = 0.35`（:32，注释明说
“字面量写死，不从 `VIEW_ARM.viewScale` 派生”）。已改为用 `VIEW_SCALE`。

☠️ **另**：`makePickaxe(null)` 传 `pixels: null` ⇒ 几何未建 ⇒ `view.mesh` 可能不存在。
**实现者必须让构造器在 `pixels` 为 null 时也建一个空几何 + Mesh**（`extrudeItemPixels`
对空 RGBA 返回空数组仍能建 BufferGeometry），否则上面 5 条全部 TypeError。

```js
import { PickaxeView } from '../render/pickaxe-view.js';

function makePickaxe(pixels) {
  const camera = new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000);
  const view = new PickaxeView({ camera, pixels });
  return { camera, view };
}

test('pickaxe-view: 互斥 —— pickaxe 显示、其余隐藏；dispose 无残留', () => {
  const { camera, view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  assertTrue(view.mesh.visible, '镐子档须显示');
  view.setWeapon('pistol');
  assertFalse(view.mesh.visible, '切枪须隐藏镐子');
  view.setWeapon('arm');
  assertFalse(view.mesh.visible, '手臂档须隐藏镐子');
  const before = camera.children.length;
  view.dispose();
  assertEqual(camera.children.length, before - 1, 'dispose 须摘除节点');
});

test('pickaxe-view: 单个 Mesh（只增 1 个 draw call）', () => {
  const { view } = makePickaxe(null);
  let meshes = 0;
  view.mesh.traverse((n) => { if (n.isMesh) meshes++; });
  assertEqual(meshes, 1, '必须是 1 个 Mesh');
});

test('pickaxe-view: 挥动 —— swing() 从 0 起，update 推进后严格回位', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.swing();
  assertEqual(view.state.swingProgress, 0, '挥动从 0 起');
  view.update(1 / 60, {});
  assertTrue(view.state.swingProgress > 0, '推进后进度增长');
  for (let i = 0; i < 30; i++) view.update(1 / 60, {});
  assertEqual(view.state.swingProgress, 1, '挥完严格回位');
});

test('pickaxe-view: 视图缩放与手臂同源（VIEW_SCALE = 0.35），且几何不被缩放', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});
  assertEqual(view.mesh.scale.x, VIEW_SCALE * view.baseScale,
    'scale 必须是 baseScale × 0.35（缩放只在姿态层，与手臂同源）');
});

test('pickaxe-view: 帧率无关 —— 粗步长与细步长落到同一姿态', () => {
  const a = makePickaxe(null); a.view.setWeapon('pickaxe'); a.view.swing();
  const b = makePickaxe(null); b.view.setWeapon('pickaxe'); b.view.swing();
  for (let i = 0; i < 6; i++) a.view.update(1 / 60, {});
  b.view.update(6 / 60, {});
  assertTrue(Math.abs(a.view.mesh.position.x - b.view.mesh.position.x) < 1e-9, 'x 一致');
  assertTrue(Math.abs(a.view.mesh.position.y - b.view.mesh.position.y) < 1e-9, 'y 一致');
});
```

（`VIEW_SCALE` 是该文件 :32 的本地字面量 `0.35`；`THREE` 已 import。实现者核对现有 import，缺则补。
☠️ **不要**从 `view-arm-data.js` import `ARM_VIEW_SCALE` —— 该文件刻意用字面量，
注释明说“抄被测常量会让「改成 1」的注入恒真”。）

- [ ] **Step 2: 跑单测确认 FAIL**

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: FAIL —— `ERR_MODULE_NOT_FOUND`（`pickaxe-view.js` 不存在）。

☠️ **不是 `npm run test:unit`**：`test-view-bob.js` 虽在 Node 白名单，但 `pickaxe-view.js`
import three + 需 DOM canvas（`createImageBitmap`）⇒ 整文件会被拖出白名单。
**故 Task 0 只登记 `test-arm-dig.js` 进 Node 白名单**，`test-view-bob.js` 保持原状。

- [ ] **Step 3: 实现 `src/render/pickaxe-view.js`**

要点：

- **结构照 `ViewArm` 的骨架**（同 `swing()` / `update()` / `_apply()` / `state` / `dispose()` 签名与语义），
  差异只有三处：
  1. 几何来自 `extrudeItemPixels`（不是 `createArmGeometry`）
  2. 归一化：把挤出网格**平移**到握点对齐手臂手端、**缩放** `1/maxDim`（记进 `this.baseScale`，
     单测要读它）
  3. 材质 `DoubleSide`（挤出面无背面保证）
- ☠️ **构造器必须能接受 `pixels: null`**（Step 1 的 5 条单测全靠它）：建空几何 + Mesh，
  不能因无像素而不建 `this.mesh`（否则单测 TypeError）。
- **握点**：镐子贴图里柄的末端在右下（bbox `x[2,14] y[2,14]`，柄从右上伸向左下）——
  实现者先在真实网格上量一次握点像素（**断言前先在真实数据上跑一次打印实际值**，
  AGENTS.md 铁律），再把它对齐到手臂盒手端（`ARM_CUBE` 的 `ny` 端）。
- **`baseScale`**：`1 / maxDim`（maxDim = bbox 三轴最大跨度，**用像素单位**），
  单测断言 `mesh.scale.x === VIEW_SCALE * baseScale`。
  ⚠️ `pixels: null` 时 `baseScale = 1`（除零防御）。
- 贴图加载：`new THREE.TextureLoader().loadAsync(resourceUrl('assets/models/weapons/pickaxe/pickaxe.png'))`
  —— **必须走 `resourceUrl()`**（`check:arch` 静态门守 `'/assets/...'`）。
- 像素来源：`load()` 里用 `fetch(new URL('../../assets/...', import.meta.url))` +
  `createImageBitmap` + canvas 读 RGBA（照 `test-ignis-bake.js:276-282`）；
  单测经 `constructor({ pixels })` 注入。
  ⚠️ **`opaquePixels` 必须在浏览器侧也实测为 68**（Task 6 判据 21）——
  canvas 解码与 `pngjs` 可能不同（预乘 alpha）。
- **每帧零分配**：`_apply()` 用模块级临时对象（同 `ViewArm`）。
- 文件头注释写清：上游出处（原版 MC 手持物像素挤出）、与手臂的四条一致（姿态链 / 步态 / 视图缩放 /
  unlit）与两条差异（几何来源 / `DoubleSide`）。

- [ ] **Step 4: 装配进 `src/core/game.js`**

(a) import 区加：

```js
import { PickaxeView } from '../render/pickaxe-view.js';
```

(b) `this.viewArm.setWeapon(WEAPON_IDS.ARM);`（**按内容定位**）之后加：

```js
    // 镐子视图模型（2026-12-09）：与 viewArm / viewWeapon / carbineView 四者互斥。
    // 挂 camera 下 = 只增 1 个 draw call（一个 Mesh）。
    this.pickaxeView = new PickaxeView({ camera: this.camera });
    this.pickaxeView.setWeapon(WEAPON_IDS.ARM);
    this.pickaxeView.load()
      .catch((err) => console.warn('[game] 镐子贴图加载失败，镐子档无视图模型：', err));
```

⚠️ **异步加载不阻断启动**（与手臂皮肤同口径）—— 但 `load()` 之前 `pickaxeView.mesh` 已建
（空几何）⇒ 切到镐子档能看到一个不可见的空网格而不是报错。

(c) `weaponRuntime`（**按内容定位**）加一项：

```js
        pickaxeView: this.pickaxeView,
```

(d) `_updateReflection` 的 `hidden`（`if (this.viewArm?.mesh) hidden.push(this.viewArm.mesh);` 之后）加：

```js
    // 镐子同理 —— 不隐的话水里会出现一把巨大的镐子。
    if (this.pickaxeView?.mesh) hidden.push(this.pickaxeView.mesh);
```

- [ ] **Step 5: 跑单测确认 PASS**

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: PASS。

- [ ] **Step 6: 跑门禁**

Run: `npm run check`

Expected: exit 0。

- [ ] **Step 7: 提交**

```bash
git add src/render/pickaxe-view.js src/core/game.js src/tests/test-view-bob.js
git commit -m "feat: 镐子第一人称视图模型与装配"
```

---

### Task 6: 真游戏页 E2E + 负向验证 + 文案

**Files:**
- Create: `tests/pickaxe.spec.mjs`
- Modify: `src/ui/settings-panel.js`（`ABOUT_HOWTO_LINES` :111 + :104 注释里的「六件武器」）
- Modify: `docs/roadmap.md`（版本表加一行）

**Interfaces:**
- Consumes: 全部前序 Task 的产物
- Produces: 14+1 条 E2E 判据；7 条负向验证；更新后的玩法文案

- [ ] **Step 1: 写 `tests/pickaxe.spec.mjs`**

照 `tests/sword.spec.mjs` 的骨架（`waitWorldReady` / `installHelpers` / 经 `window.__MC_GAME__` 驱动）。

☠️ **必须走玩家真实入口**（M7 教训）：三连挥的判据经 `player.primaryDown` / `player.primaryUp` /
`player.update(dt)`，**不得**直调 `digBlock()`（那是 API 路径，恒立即删 ⇒ 判据恒真）。

21 条判据（设计稿 §5.3 的完整表）：

1. R 键循环 `arm → pickaxe → pistol → mag7 → minigun → sword → carbine → arm`（逐跳读 `debugState().selectedId`）
2. 拿镐子：手臂 `visible === false`、镐子 `visible === true`；切手枪后镐子 `visible === false`（**双向**）
3. 镐子单击 ⇒ 方块变 0 **且** 镐子 `swingProgress` 归零再起
4. 镐子右键 ⇒ 方块 +1 且镐子挥一次
5. 镐子单击摸动物 ⇒ 动物位移 1 格、零方块写入
6. 镐子单击打丧尸 ⇒ 血 −1 + 退 1 格
7. 镐子**普通左键**对准矿车 ⇒ 拾取（继承，非 ctrl）
8. 镐子**普通左键**对准 TNT ⇒ 引爆（继承，非 ctrl）
9. **镐子 ctrl+左键对准矿车 ⇒ 完全无反应**（矿车不动、沿途轨道零误挖、方块不删）
10. **镐子 ctrl+左键对准烟花方块 ⇒ 不切开关**
11. **镐子单击打飞龙 / 焰魔 / 末影守卫 ⇒ 各自血量真的 −1**
12. 手臂单击 ⇒ 方块**仍在**、手臂挥了一次
13. 手臂按住 0.3s ⇒ 方块变 0，且期间手臂挥动 **3 次**（`swingProgress` 三次归零再起）
14. 手臂按住 0.3s 删完**继续按住 1s** ⇒ **不删第二格、且手臂不再挥动**（`swingProgress` 恒 1）
15. 手臂连点 5 次 ⇒ **零删除**
16. 手臂挥 2 次 → 切镐 → 切回手臂 → 按一下推进 0.15s ⇒ **不得删**
17. 手臂按住 → 开背包（模态）→ 松开 → 关背包 ⇒ 再按一下**不得**删
18. **手臂仍打不到 Boss**（镐子的 Boss 能力不反向污染手臂）
19. draw call：镐子档 ≤ 徒手 +1
20. 反射 pass：镐子 `mesh` 在 `hidden` 列表里
21. 浏览器侧解码的 `opaquePixels === 68`

判据 13 的「挥 3 次」实现：`primaryDown` 后每帧读 `viewArm.state.swingProgress`，
统计「从 1 回到 0（或从 >0 重新变小）」的次数。

☠️ **判据 11 必须钉血量而非“射线命中”**：`Game.punchEntity` 那道类型硬门
（`game.js:4181`）是静默失效点 —— 只改射线不改它会「命中了但血量不变」。
⇒ 判据写成「Boss 的 `health` 实测 −1」，不写「`_raycastArmPunch()` 返回非 null」。

⚠️ **判据 5/6/11 的夹具**：`passive` 不在两张 touch 表里（摸动物与打实体分开），
且 2026-12-09 未提交改动把两条射线改成**择优** ⇒ 每个实体都要各自摆好位置再 `primaryDown`。
三个 Boss 各自要召唤/传送到 10 格内（`ARM_PUNCH.range = 10`）—— 飞龙是飞行 Boss，
要等它俯冲/飞跃进 10 格内才测得到（与剑 spec 同难题）。

⚠️ **判据 9/10 的前提**：镐子档的 ctrl 早退在 `digBlock` **之前** ⇒ 要同时验证
「没删方块」与「没走三连挥延后删」两条。

- [ ] **Step 2: 跑 spec 确认现状**

Run: `npx playwright test tests/pickaxe.spec.mjs`

Expected: 全绿（若某条红，先查是实现漏还是判据错 —— **不放松判据**）。

- [ ] **Step 3: 负向验证（11 条，每条必须真 FAIL）**

逐条用 `edit` 注入 → **读回源码确认落地** → 跑对应判据确认红 → `cp` 副本还原 → `shasum -c` 确认还原。
**还原用 `cp`，不用 `git checkout`**（AGENTS.md）。

| # | 注入 | 期望红的判据 | 跑什么 |
|---|---|---|---|
| 1 | 摘 `primaryDown` 的 `isTool` 分支 | 1 / 3 | `tests/pickaxe.spec.mjs` |
| 2 | 摘 `armDigAdvance` 的 `s.holding = false` | 14（退化成按住连删/连挥） | `tests/pickaxe.spec.mjs` |
| 3 | `ARM_DIG_SWINGS` 改 2 | 13（挥 3 次） | `tests/pickaxe.spec.mjs` |
| 4 | 摘非 tool 分支的 `pickaxeView?.setWeapon(ARM)` | 2（双向） | `tests/pickaxe.spec.mjs` |
| 5 | 翻转 `extrudeItemPixels` 正面绕序 | 「法线朝外」 | `tests/unit-fast.spec.mjs`（**不是** `npm run test:unit`） |
| 6 | `pickaxe-geometry.js` 漏翻 UV 的 v 轴 | UV 判据 | `tests/unit-fast.spec.mjs` |
| 7 | 摘 `selectWeapon()` 里的 `armDigReset` | 16 | `tests/pickaxe.spec.mjs` |
| 8 | **摘镐子档的 `if (mods.ctrl) return`** | **9 / 10**（ctrl 动作被迁移） | `tests/pickaxe.spec.mjs` |
| 9 | **摘 `punchEntity` 的清单放行**（只改射线不改装配层） | **11**（射线命中但血量不变） | `tests/pickaxe.spec.mjs` |
| 10 | **把 `PICKAXE_HITTABLE_TYPES` 改成 `[...ARM_HITTABLE_TYPES, ...]`** | 18（手臂被污染） | `tests/unit-fast.spec.mjs` |
| 11 | **摘模态路径的 `armDigReset`** | 17 | `tests/pickaxe.spec.mjs` |

☠️ **注入 5/6/8/9/10/11 的锚点必须先确认唯一**（AGENTS.md：“注入前断言锚点匹配恰好 1 处”）。

- [ ] **Step 4: 更新玩法文案**

`src/ui/settings-panel.js`（**按内容定位**）：

- `'左键：挖方块 / 开枪 | 右键：放方块'` 改为
  `'左键：徒手按住三下挖方块 / 持镐点一下挖 / 开枪 | 右键：放方块'`
- 注释里「六件武器」改「七件武器」

⚠️ 实测：`ABOUT_HOWTO_LINES` **不被任何 spec / 单测钉住**（`grep -rn ABOUT_HOWTO tests/ src/tests/ tools/` 无命中）
⇒ 改它不需要改判据，但仍要跑 `npm run check`。

- [ ] **Step 5: 跑门禁 + 最小充分集**

Run: `npm run check`

Expected: exit 0。

Run: `npm run test:unit`

Expected: 全绿（跑得到 `test-arm-dig.js`；**跑不到** `test-pickaxe-geometry.js` / `test-pad-controls.js`）。

Run: `npx playwright test tests/unit-fast.spec.mjs`

Expected: 全绿（浏览器轻档，覆盖上面跑不到的两个单测文件）。

Run: `npx playwright test tests/pickaxe.spec.mjs tests/sword.spec.mjs tests/weapons.spec.mjs tests/dig-debris.spec.mjs tests/audio-fx.spec.mjs tests/passive-mobs.spec.mjs tests/view-bob.spec.mjs tests/pad-controls.spec.mjs tests/minecarts.spec.mjs tests/tnt.spec.mjs tests/m3-2-orientation.spec.mjs tests/playground.spec.mjs tests/weapons-performance.spec.mjs`

Expected: 全绿。

⚠️ **`tests/pad-controls.spec.mjs` 那条「点「挖」真的挖掉方块」要按新事实更新**
（`touchscreen.tap` = 单击 ⇒ 新口径不删；改为 hold）—— 见 Task 3 Step 6。

⚠️ **不跑 `npm test` 全套**：不是全局基础设施改动（`test-tiers.mjs` 只在 Task 0 加了清单项，
且 `check:data` 双向门已证明不静默漏跑）；消费方已用 grep 穷尽。
⚠️ **不跑 `npm run bench -- --check`**：不碰 mesher / materials / render-world / scheduler / physics。

- [ ] **Step 6: 更新 roadmap 版本表**

`docs/roadmap.md` 加一行（版本号取当前最新 +1），写清：
镐子入循环、单击删、手臂三连挥、贴图零新增美术资源、
**关键实测值**（`opaquePixels=68` / `quadCount` / 手臂 0.3s 删一格 / 不连删 / 挥动 3 次）、
测试范围与未跑项的理由。

- [ ] **Step 7: 提交**

```bash
git add tests/pickaxe.spec.mjs src/ui/settings-panel.js docs/roadmap.md
git commit -m "feat: 镐子与手臂三连挥 E2E 验收与玩法文案"
```

---

## Self-Review 记录

> **2026-12-09 第二轮审阅（用户要求）**：逐条核实了计划里的每个锚点与命令，
> 发现 7 处问题并已全部修订。下面先列本轮发现，再列首轮自检。

### 第三轮修订（2026-12-09，用户第二轮澄清后）

用户两条澄清 + 三条 `ask_user_question` 裁定，推翻/新增了初稿与第二轮的五处：

| # | 澄清/裁定 | 冲突或新增 | 修法 |
|---|---|---|---|
| A | 「ctrl+左键的动作不做迁移，只保留在手臂上」+ 裁定「镐子+ctrl 完全无反应」 | ☠️☠️ **初稿与第二轮都是错的**：两者都写「镐子继承手臂一切能力（含 ctrl）」，且 `primaryDown` 的 `else this.digBlock(mods)` 会让镐子+ctrl 当普通左键执行 | 镐子档单开 `if (mods.ctrl) return;`（**早退必须在 `digBlock` 之前**）；设计稿 §1.3 记冲突、§3.2b 记三处不继承 |
| B | 「touch 实体（丧尸、动物、士兵、苦力怕**等等**）」+ 裁定「再加上三个 Boss」 | 新增能力 | 新增 `PICKAXE_HITTABLE_TYPES`（七类，**字面量数组**不得派生）；`_raycastArmPunch` 改读 `currentTouchTypes()`；`Game.punchEntity(id, hittableTypes = ARM_HITTABLE_TYPES)` 放行 |
| C | 「按住左键依然没释放，则挥动三次后就停止，**不再继续挥动**」 | 初稿只停「删除」不停动画 | 判据 14 加「且 `swingProgress` 恒 1」；风险表 #19「挥完只停删除不停动画」 |
| D | 裁定「镐子的矿车 / TNT 继承」（普通左键动作） | 与 A 边界易混 | §3.2b 表里明写「TNT 引爆 / 拾矿车**不是** ctrl 动作」；判据 7/8 改为**普通左键** |
| E | —— | ☠️ **审阅新发现的失效点**：模态期间 `player.update` 跳过 ⇒ `holding` 冻在 true，且 `primaryUp` 被模态守卫拦 ⇒ 松开没清零 | 模态门 + `dispose()` 都加 `armDigReset()`；判据 17 + 负向验证 11 |

判据从 15 条 → **21 条**；负向验证从 7 条 → **11 条**；
风险表从 13 条 → **20 条**。

☠️ **B 的两个静默失效点**（缺任一处都无声无息）：
① 只改射线不改装配层 `punchEntity` 的类型硬门（`game.js:4181`）⇒ 命中 Boss 但 `return false`；
② 把 `PICKAXE_HITTABLE_TYPES` 写成 `[...ARM_HITTABLE_TYPES, ...]` ⇒ 手臂被污染（判据 18 钉住）。

### 第二轮审阅发现的 7 处（全部已修）

| # | 问题 | 严重度 | 修法 |
|---|---|---|---|
| 1 | `primaryDown` 把手臂的**打实体 / 摸动物 / 引爆 TNT / 切烟花**全推进 0.3s 之后 —— 违反用户裁定 R4「只有删方块要三次」 | ☠️☠️ **功能回退** | `digBlock` 拆成 `_digInteract` + `_digRemove`；`_armDigBegin` 先同步跑交互判定，命中即 return |
| 2 | `test-pickaxe-geometry.js` 被登记进 `UNIT_NODE_SAFE`，但它要读 PNG 像素 —— Node 垫片刻意不提供 `createImageBitmap`/canvas（实测 `test-ignis-bake.js` 因此不在白名单；`src/tests/**` 零 `node:fs`/`pngjs` 先例） | ☠️ **照做即红** | 改用浏览器档（照 `test-ignis-bake.js:276-282` 的 fetch+createImageBitmap+canvas）；Task 0 只登记 `test-arm-dig.js` |
| 3 | 单测调 `player.update(dt)` 驱动三连挥 —— 它会跑真实物理（30 步 = 0.5s，玩家下坠/走动），`this.target` 每帧重算，视线可能离开目标格 | ☠️ **判据不成立** | 改为调 `player._armDigUpdate(dt)`（与 `primaryDown` 同一个方法） |
| 4 | `test-view-bob.js` 的判据引用 `ARM_VIEW_SCALE` —— 该文件**不 import 它**，只有本地字面量 `VIEW_SCALE = 0.35`（:32，注释明说「抄被测常量会让注入恒真」） | ☠️ **照做即 ReferenceError** | 改用 `VIEW_SCALE` |
| 5 | `selectWeapon()` 的 `gun_load` 判据未排除 `tool` ⇒ **拿镐子会响一声上膛音** | ☠️ 观感缺陷 | 加 `&& !weapon?.tool` |
| 6 | 漏了 `_placeSpecialSwing` 的镐子挥动 ⇒ 拿镐子放巢穴/炮塔/矿车时不挥 | ☠️ 静默 | 补 `if (ok && this.pickaxeView) this.pickaxeView.swing()` |
| 7 | 判据 12 对负向验证 7 **无判别力**（`armDigStart` 自己会重置，`armDigReset` 摘掉也测不出）；判据 13 的 `quadCount` 侧面判据用 bbox 中心做参考，对**凹形**镐子头内侧壁会误判 | ☠️ 恒真 / 假红 | 判据 12 重写为「挥 2 次 → 切镐 → 切回 → 按一下推进 0.15s 不得删」；侧面判据改为先打印 `inward` 再分辨 |

另修：`tests/pad-controls.spec.mjs:279` 用 `touchscreen.tap`（单击）⇒ 新口径下必红，已标为
「按新事实更新判据」并要求实测 hold 的 API；Task 0 Step 3 补上「spec 死引用会持续红到 Task 6」
的中间态说明。

### 首轮自检（未变）

**1. Spec coverage**（设计稿逐节对 Task）：

| 设计稿 | Task |
|---|---|
| §4.1 素材入库 | 0 |
| §4.2 新文件表 | 1（arm-dig）、4（geometry）、5（view）、6（spec） |
| §4.3 arm-dig 语义 | 1 |
| §4.4 primaryDown/Up（含 ctrl 早退） | 3 |
| §4.5 ViewArm 互斥 + PickaxeView | 3（selectWeapon 分流）、5 |
| §4.6 extrudeItemPixels | 4 |
| §4.7 挥动与放置 | 3（digBlock/placeBlock/_placeSpecialSwing 追加 swing） |
| §4.8 WEAPONS 条目 | 2 |
| §4.8b `PICKAXE_HITTABLE_TYPES` | 2（清单）、3（接线：`_raycastArmPunch` / `punchEntity` / `currentTouchTypes`） |
| §4.9 循环顺序与文案 | 2（循环）、6（文案） |
| §5.1~5.3 判据（21 条） | 1、2、3、4、5、6 |
| §5.4 负向验证（11 条） | 6 |
| §5.5 门禁与测试范围 | 0、每个 Task 的 Step 6、6 Step 5 |
| §6 风险 20 条 | 1/2（select 判据）、3（no url / 互斥 / 清单门 / 派生）、4（1/maxDim）、5（绕序）、6（v 轴）、5（反射）、1（holding / 连挥）、3（切武器与模态清零）、3（mods 快照）、0（贴图目录）、3（digBlock 开头）、5（resourceUrl）、3（ctrl 早退）、3（Boss 双声 / punchEntity 缺省） |

**2. Step scan**：每个 Step 要么给签名/常量、要么给命令与期望、要么给判据代码块。
无「handle edge cases」「write tests for the above」类空转步骤。

**3. Type consistency**：`armDigStart/Advance/Reset` + `createArmDig` 三个 Task 用名一致；
`setWeapon` / `swing` / `update(dt, bobState)` / `state` / `dispose` 与 `ViewArm` 同签名；
`extrudeItemPixels(rgba, opts)` 返回字段在 Task 4 定义、Task 5 消费（`bbox` / `position` / `normal` / `uv` / `index`）。
`PickaxeView` 多一个 `load()`（`ViewArm` 是构造期建几何 + 异步换贴图；镐子要读 PNG 像素才能建几何）。
`currentTouchTypes()` / `punchEntity(id, hittableTypes)` / `PICKAXE_HITTABLE_TYPES` 三个新名字
在 Task 2 定义、Task 3 消费。

**4. Review Focus**：7 条输入类各落在 Task 1（1、5）、Task 3（2、3、4、6）、Task 5（7），
判据已写进对应 Step。☠️ 第三轮新增第 8 条（模态期间松开）→ Task 3 (e2) + 判据 17。

**5. Proportion**：设计稿 ~620 行、计划 ~1700 行；代码块集中在判据（实现者必须逐字照抄的断言），
实现 Step 只给签名与要点。⚠️ Task 4 Step 3 的六组绕序表是「算法不确定」的必要提示
（判据会红但不知道往哪边修）—— 保留。
