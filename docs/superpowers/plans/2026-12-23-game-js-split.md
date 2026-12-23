# game.js 拆分实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `src/core/game.js`（基线 `3190945`，**6922 行 / 174 成员**）按领域拆成 13 个 `src/core/game/*.js` + 一个 ≤1400 行的 `game.js`（实测预估 ≈1078），**只做方法体逐字搬移**，性能/功能/原型描述符零变化。

**Architecture:** 方案 A「原型混入 + 保留描述符」。每个领域文件导出一个 `export const xxxMethods = { … }` 纯方法对象；`game.js` 末尾用 12 行的 `mixinClassMethods()`（`Object.defineProperty`，`enumerable:false`，拒 getter）把它们挂回 `Game.prototype`。`start()` 按 8 个已验证的语句边界拆成 `_initXxx()`，帧循环内联留在 `start()` 里。

**Tech Stack:** ES modules、acorn / eslint-scope（只用于验证脚本与指纹）、Node 内置 `node:test` 式 runner（`src/tests/runner.js`）、Playwright + WebGPU。

**Spec:** `docs/superpowers/specs/2026-12-23-game-js-split-design.md`（**v4，三轮审核已落地**；本计划的所有行号/数字引用均以它为权威）

☠️ **基线已刷新**：v1 计划锚在旧 HEAD（6833 行），frost-dart 提交后 HEAD 变成 `3190945`（6922 行）。
**本 v2 的全部行号已在 `3190945` 影子树实测重取**（9 段边界 straddle=0、254 语句全覆盖）。
**HEAD 若再变，先跑 spec 附录 E 的测量脚本重取行号，不要照抄本文。**

## Global Constraints

- 中文注释；代码注释只写必要事实。
- **基线 = `3190945` 的 `src/core/game.js`（6922 行 / 174 成员 / 指纹 count=173）**。
  实测当前工作区 `game.js` 与 HEAD **逐字节一致** ⇒ 可直接在当前工作区实施。
  ☠️ **不得 `git stash` / `git add -A`**（本仓多会话并发，二者不区分作者）。
- 方法体逐字搬移；唯一允许的语法改动 = 对象属性间补逗号 + 缩进 4→2 空格。
- 不改方法名 / 签名 / `fn.length` / async 标记 / 返回值；`this` 不改；**不新增 `this._xxx` 字段**。
- `game/*.js` **不得 import `game.js`**；**不得**出现「同构自声明」字样（`check-architecture.mjs` 的 `ISOMORPHIC_DECLARED` 扫全文，命中即误报）。
- getter/setter 一律留类体，**不得进混入对象**。
- 混入只用 `mixinClassMethods`（`defineProperty`，`enumerable:false`），**禁止 `Object.assign`**。
- 时间基准 `performance.now()`，禁 `Date.now()`。
- ☠️ **不提交**（未获提交指令）。每个 Task 末尾只做「**seam 报告**」：列出改了哪些文件 +
  判据输出，然后停下等用户指示。**不得自行 `git commit`**（AGENTS.md：提交必须等明确指令）。
  若用户后续授权提交，只 `git add` 本 Task 的具体路径，**逐个核对归属**。
- 负向验证还原用 `cp` 副本，**禁 `git checkout`**。

## Review Focus

- **跨文件 `this.foo()`**：25 处跨组兄弟调用（§3.5）混入后仍须命中同一 `Game.prototype` —— 少一个混入就会在**运行期**才 TypeError（`this.xxx is not a function`），静态指纹抓不到「调用方所在组还完整」。
- **`start()` 段间传值的漏传**：7 个跨段变量（`atlasMeta` / `hadMeta` / `resumedPos` / `blockColorResolver` / `startX/Y/Z`）任一个没接住 ⇒ `undefined` 进下游，形态是「启动白屏 / 出生点不对」而不是抛错。
- **闭包捕获断掉**：`projVec` / `arrowVec` 被注册进 `_damageNumbers` / `_enemyArrows`、帧循环才消费；把声明与闭包拆到不同段 ⇒ 启动后第一个 `damageNumbers.update()` 就 `ReferenceError`。
- **懒建字段的首次写入时机**：11 个 `this._xxx` 懒建字段必须在原方法里首次创建（hidden class 演化路径不变）—— 搬错文件或改了调用顺序 ⇒ 帧时不稳。
- **4 个源码文本断言测试**：拆完不改成 `readGameSource()` 会真红；改的时候必须顺手改 `test-enclave-mask.js:136` 的无条件 `import('node:fs')`（它**在 HEAD 浏览器侧已经是红的**）。
- **`live` 注入的 `mixinClassMethods` 判据**：`enumerable:false` 与 getter 拒收两条必须被指纹与单测同时钉住（N4 实测 `Object.assign` 会把 6 处 `enumerable` 变 true）。

---

## 文件结构（13 个新文件 + 3 个新工具/测试文件）

| 文件 | 职责 |
|---|---|
| `src/core/game.js`（留） | 22 个成员（11 方法 + 10 getter + ctor）+ 461 行帧循环 + `start()` 躯干 + `mixinClassMethods` + `validPlayerPos`/`randomSeed`；≈1078 行 |
| `src/core/game/bosses.js` | **23** 方法（Boss / 火球 / 弹丸 / 尖刺 / **寒箭 frost-dart**） |
| `src/core/game/combat.js` | 10 方法（伤害 / 爆炸 / 死亡） |
| `src/core/game/teleport.js` | 25 方法 + 7 个头部常量 |
| `src/core/game/nests-turrets.js` | 26 方法（巢穴 / 炮塔 / 创造台） |
| `src/core/game/storm-reflect.js` | 20 方法（雨档 / 倒影 / 水汪） |
| `src/core/game/frame-hud.js` | 18 方法（resize / rain / modal / 阳光 / 城堡治愈 / 被动刷新） |
| `src/core/game/nuke-fx.js` | 9 方法（核弹 / 烟花 / 通电） |
| `src/core/game/toggles.js` | 16 方法（各开关 / 选武器） |
| `src/core/game/debug.js` | 6 方法（各 debugState / stats） |
| `src/core/game/init-render.js` | `_initRenderStack`（A 段） |
| `src/core/game/init-world.js` | `_initWorldStream`（B）+ `_initEntityServices`（C） |
| `src/core/game/init-fx.js` | `_initFxPools`（D1）+ `_initSpecialSystems`（D2） |
| `src/core/game/init-player.js` | `_initPlayerStart`（E）+ `_initPlayerAndWeapons`（F1）+ `_initWeatherAndHud`（F2） |
| `tools/game-surface-fingerprint.mjs` | 新增：逐方法体指纹（主判据，附录 B 已给完整实现） |
| `src/tests/read-game-source.js` | 新增：装配层源码拼接（附录 C 已给完整实现） |
| `src/tests/test-game-split.js` | 新增：混入契约（键两两不重叠 / 原型描述符 / getter 不泄漏） |

---

### Task 1: 判据先行（指纹工具 + readGameSource + 改 4 个源码门）

**Files:**
- Create: `tools/game-surface-fingerprint.mjs`
- Create: `src/tests/read-game-source.js`
- Modify: `src/tests/test-enclave-minimap.js:5,73,78`
- Modify: `src/tests/test-enclave-mask.js:136-141`
- Modify: `src/tests/test-puddle-reflect.js:7,121,242`
- Modify: `src/tests/test-enemy-arrows.js:17,349-359`

**Interfaces:**
- Produces: `tools/game-surface-fingerprint.mjs`（CLI：无参 → 打 JSON 到 stdout；`--diff=a.json,b.json` + `--allow-new=…` → 校验并 exit 0/1）
- Produces: `readGameSource({ allowMissing?: boolean }) -> Promise<string>`、`GAME_SOURCE_FILES: readonly string[]`（14 项，`../core/game.js` 必须第一）
- Produces（内部）：`readSourceFile(rel) -> Promise<string>`（test-enclave-mask 里的条件式读文件）

- [ ] **Step 1: 落 `tools/game-surface-fingerprint.mjs`**

照 spec 附录 B **逐字**创建（`hash`/`kind`/`async`/`length`/`enumerable` 五项；`toString()` → 逐行 trim + 丢空行 + `'\n'`；accessor 取 `descriptor.get`/`set`；**含 `--allow-new` 与 `--allow-changed` 两个开关**）。**不需要改任何字**。
☠️ `--allow-changed` 是 Task 6 的必需项（`start` 拆段必然改体），v1 计划把它留成「实施时再定的开口」，本版已实现并验证。

- [ ] **Step 2: 落基线并验证数量**

Run: `node tools/game-surface-fingerprint.mjs > /tmp/surface-before.json`
Expected: `{"names":[...],"methods":{...},"count":173}`，`count === 173` 且 `Object.values(methods).every(m => m.enumerable === false)`。
（若 `count !== 173` 说明 HEAD 已变 —— **停下来**跑 spec 附录 E 重测行号，不要改脚本。）

- [ ] **Step 3: 落 `src/tests/read-game-source.js`**

照 spec 附录 C **逐字**创建（14 项清单、`game.js` 第一、Node 走 `node:fs` 且先 `existsSync`、浏览器走 `fetch`、空内容硬抛错除非 `allowMissing`）。

- [ ] **Step 4: 改 4 个源码门测试（断言一字不改，只改读哪些文件）**

按 spec 附录 D 逐条：
- `test-enclave-minimap.js`：去掉第 5 行 `import fs from 'node:fs'`（该文件只有第 78 行用 `fs`）；加 `import { readGameSource }`；第 73 行 `() =>` → `async () =>`；第 78 行 → `const src = await readGameSource({ allowMissing: true });`
- `test-enclave-mask.js`：加 `import { readGameSource }` + `readSourceFile(rel)`；**删第 136 行 `const fs = await import('node:fs');`**；第 137 行 → `const src = await readSourceFile('../render/ocean.js')`；第 141 行 → `const g = await readGameSource({ allowMissing: true });`
- `test-puddle-reflect.js`：加 import；第 121、242 两处 `readSource('../core/game.js')` → `readGameSource({ allowMissing: true })`；**保留**原 `readSource` helper（还有 3 个其它调用方：111/222/241）
- `test-enemy-arrows.js`：加 import；第 359 行 → `readGameSource({ allowMissing: true })`；**删第 349-358 的 `readSource` helper**（改完无调用方，会 lint unused）
- `test-storm-lance.js`：**不改**（`this.camera.quaternion` 锚点在留下的帧循环里）

- [ ] **Step 5: 跑两侧验证**

Run: `node tools/run-unit-node.mjs --only=test-enclave-minimap.js,test-enclave-mask.js,test-puddle-reflect.js,test-enemy-arrows.js,test-storm-lance.js`
Expected: `[test:unit] ✓ 全部通过（passed=125）`（5 文件 / 125 例）
☠️ **浏览器侧不能用 `-g`**：`unit-fast.spec.mjs` 内部硬编码 `page.goto('…?only=light')`，`-g` 只筛用例名。
**自写一个临时探针 spec**（`tests/tmp-probe-split-gates.spec.mjs`，已 gitignore + `testIgnore`，单跑要 `MC_ALLOW_TMP=1`）：
```js
import { test, expect } from 'playwright/test';
test('probe: 4 个源码门浏览器侧全绿', async ({ page }) => {
  await page.goto('/src/tests/index.html?only=test-enclave-mask.js,test-puddle-reflect.js,test-enemy-arrows.js,test-storm-lance.js');
  await page.waitForFunction(() => window.__MC_TEST_RESULTS__ !== undefined, null, { timeout: 240000 });
  const r = await page.evaluate(() => window.__MC_TEST_RESULTS__);
  expect(r.selectionError ?? null).toBeNull();
  expect(r.failed).toBe(0);
  expect(r.total).toBe(120);
});
```
Run: `MC_ALLOW_TMP=1 npx playwright test tests/tmp-probe-split-gates.spec.mjs`
Expected: 4 文件 / **120 例**全绿、`selectionError === null`、`failed === 0`（**改完 `node:fs` 后基线红转绿**）
☠️ **`only` 里绝不能列 `test-enclave-minimap.js`** —— 它未在 `index.html` 注册，实测会
`selectionError`（`total=1 failed=1`）。它只走 Node 侧。
⚠️ 在 worktree/影子树里跑要 `MC_PORT=<自己的端口>` 两侧同源，并核对端口归属（`lsof -ti:<port>` → `lsof -p <pid> | grep cwd`）。

- [ ] **Step 6: 跑 `npm run check` 复核**

Run: `npm run check`
Expected: exit 0（0 error；warning 基线 = **649**（HEAD `src`））

- [ ] **Step 7: seam 报告（不提交）**

列出本 Task 改动的 6 个文件 + 三条判据输出（指纹 count=173 / Node 125 例 / 浏览器 120 例 / check exit 0），
然后停下。**不 `git commit`**（未获指令）。若用户授权，建议消息：
`test(game): 加体指纹判据与 readGameSource（拆 game.js 的前置）`

---

### Task 2: 头部 helper 归位（先不搬方法）

**Files:**
- Modify: `src/core/game/teleport.js`（新建，只含 7 个常量 + import）
- Modify: `src/core/game/bosses.js`（新建，只含 `entityBodyHalf` + import）
- Modify: `src/core/game.js`（删已搬常量，改为从新文件 import）

**Interfaces:**
- Produces: `teleport.js` 导出 `MARK_KEY` `PLAYER_POS_SAVE_INTERVAL_MS` `PLAYER_POS_SAVE_MIN_MOVE` `TARN_TELEPORT_MARGIN` `SHALLOW_TARN_TELEPORT_OFFSET` `SHALLOW_TARN_SHORE_STEP` `SHALLOW_TARN_SHORE_PROBES`（并在同文件 import `BEACH_WIDTH` `SLOPE_WIDTH` from `shallow-water-tarns.js`）
- Produces: `bosses.js` 导出 `entityBodyHalf`（并按 spec §3.4 那一列 import `ZOMBIE`/`PASSIVE_SPECIES`/`PASSIVE_TYPE`/`CREEPER`/`CREEPER_TYPE`/`SOLDIER`/`SOLDIER_TYPE`/`IGNIS`/`IGNIS_TYPE`/`GUARDIAN`/`GUARDIAN_TYPE`）

- [ ] **Step 1: 建 `game/teleport.js` 的头部常量区**

照 spec §3.4 表（**行号已按 `3190945` 重取**）：把 `MARK_KEY`(223–231)、
`PLAYER_POS_SAVE_INTERVAL_MS`(232–241)、`PLAYER_POS_SAVE_MIN_MOVE`(242–243)、
`TARN_TELEPORT_MARGIN`(299–306)、`SHALLOW_TARN_TELEPORT_OFFSET`(307–315)、
`SHALLOW_TARN_SHORE_STEP`(316–323)、`SHALLOW_TARN_SHORE_PROBES`(324) **连 JSDoc 逐字**
搬进 `src/core/game/teleport.js`；该文件加
`import { BEACH_WIDTH, SLOPE_WIDTH } from '../../gen/structures/shallow-water-tarns.js';`；全部 `export const …`。

- [ ] **Step 2: 建 `game/bosses.js` 的 `entityBodyHalf`**

把 `entityBodyHalf`（含 JSDoc **261–298**）**逐字**搬进 `src/core/game/bosses.js` + 它用的
11 个 config import（spec §3.4 那一列：`ZOMBIE`@107 / `PASSIVE_SPECIES`,`PASSIVE_TYPE`@116 /
`CREEPER`,`CREEPER_TYPE`@120 / `SOLDIER`,`SOLDIER_TYPE`@124 / `IGNIS`,`IGNIS_TYPE`@145 /
`GUARDIAN`,`GUARDIAN_TYPE`@150）。把 JSDoc 里「与 `validPlayerPos` 同处」改成不误导的措辞。

- [ ] **Step 3: `game.js` 改为 import 这些常量（临时保持单边依赖）**

删掉 `game.js` 里已搬走的定义，加：
`import { MARK_KEY, PLAYER_POS_SAVE_INTERVAL_MS, PLAYER_POS_SAVE_MIN_MOVE, TARN_TELEPORT_MARGIN, SHALLOW_TARN_TELEPORT_OFFSET, SHALLOW_TARN_SHORE_STEP, SHALLOW_TARN_SHORE_PROBES } from './game/teleport.js';`
`import { entityBodyHalf } from './game/bosses.js';`
⚠️ 此时是 `game.js → game/*.js` **单向** ⇒ 无环无 TDZ。

- [ ] **Step 4: 验证**

Run: `node tools/game-surface-fingerprint.mjs > /tmp/surface-after.json && node tools/game-surface-fingerprint.mjs --diff=/tmp/surface-before.json,/tmp/surface-after.json`
Expected: `[指纹] ✓ 173 个存量方法体指纹/签名/描述符逐位一致`
Run: `npm run check`
Expected: exit 0

- [ ] **Step 5: seam 报告（不提交）**

列出 3 个文件 + 指纹/check 输出，停下。若用户授权，建议消息：
`refactor(game): 头部 helper 归位到 game/*.js（拆分前置，单向 import）`

---

### Task 3: 批 1 —— debug.js / toggles.js / nuke-fx.js

**Files:**
- Create: `src/core/game/debug.js`（6 方法，0 import）
- Create: `src/core/game/toggles.js`（16 方法，1 import `normPixelRatioMode`）
- Create: `src/core/game/nuke-fx.js`（9 方法，8 import）
- Modify: `src/core/game.js`（删这 31 个方法体 + 加 `mixinClassMethods` + 3 次混入；删只有这 3 组才用的 import）

**Interfaces:**
- Consumes: Task 1 的 `game-surface-fingerprint`、Task 2 的常量导出
- Produces: `export const debugMethods` / `export const togglesMethods` / `export const nukeFxMethods`（值为方法对象）
- Produces: `game.js` 里 `function mixinClassMethods(target, methods)`（照 spec §2.2 那 12 行逐字）

- [ ] **Step 1: 建 `game/debug.js`**

把 6 个方法**连着 JSDoc** 逐字搬进 `export const debugMethods = { … }` 对象字面量。
**搬移单元区间（`3190945` 实测）**：`2686-2687, 3892-3946, 4301-4303, 5770-5782`
（对应 `perfSnapshot` 2687 / `memoryStats` 3901-3925 / `renderStats` 3926-3928 /
`worldStats` 3935-3946 / `weaponDebugState` 4303 / `audioDebugState` 5777-5782）。
☠️ **补逗号**（对象属性间）—— 漏补直接 `SyntaxError`（实测踩到）。

- [ ] **Step 2: 建 `game/toggles.js`**

16 个方法，区间（`3190945` 实测）：
`2530-2558, 2629-2642, 2688-2702, 3067-3084, 3088-3110, 3114-3127, 3726-3751, 4292-4300, 5715-5730, 5736-5769`。
加 `import { normPixelRatioMode } from '../../render/pixel-ratio.js';`（已核实：`src/render/pixel-ratio.js:53` 导出）。

- [ ] **Step 3: 建 `game/nuke-fx.js`**

9 个方法，区间（`3190945` 实测）：**5356-5548**（单段连续）。
8 个 import：`FIREWORK_BURST_SOUND, FIREWORK_LAUNCH_SOUND, NUKE, NUKE_AUDIO, NUKE_BLOCK_NAME, SOUND_VOLUMES, WEAPON_HITTABLE_TYPES, damageAt`（名单按名字取，已核对与自由变量分析一致）。

- [ ] **Step 4: `game.js` 加 `mixinClassMethods` + 3 次混入**

照 spec §2.2 逐字加 12 行 helper（**拒 getter**、`defineProperty`、`enumerable:false`），然后：
```js
mixinClassMethods(Game.prototype, debugMethods);
mixinClassMethods(Game.prototype, togglesMethods);
mixinClassMethods(Game.prototype, nukeFxMethods);
```
删 `game.js` 里这 31 个方法体 + 只有它们才用的 import（用 acorn 自由变量分析或 `npm run lint` 的 unused 提示核对）。

- [ ] **Step 5: 验收（判据）**

```bash
node tools/game-surface-fingerprint.mjs > /tmp/surface-after.json
node tools/game-surface-fingerprint.mjs --diff=/tmp/surface-before.json,/tmp/surface-after.json
```
Expected: `[指纹] ✓ 173 个存量方法…逐位一致`
```bash
node tools/run-unit-node.mjs --only=test-nuke-wiring.js,test-firework-wiring.js,test-spike-fx.js,test-flame-sigil.js,test-tnt-chain.js,test-power-wiring.js,test-boss-hit-sound.js,test-fire-ring.js,test-turret-muzzle-fx.js
```
Expected: `✓ 全部通过（passed=189）`（9 个 Node 造壳文件；**零改动**）
```bash
npm run check
```
Expected: exit 0

- [ ] **Step 6: seam 报告（不提交）**

列出 4 个文件 + 指纹 173 全等 / 造壳 189 例 / check exit 0，停下。若用户授权，建议消息：
`refactor(game): 批 1 拆 debug/toggles/nuke-fx 到 game/*.js（原型混入，体指纹全等）`
⚠️ debug/toggles **无造壳覆盖** ⇒ 体指纹是唯一防线，报告里必须贴指纹输出。

---

### Task 4: 批 2 —— frame-hud.js / nests-turrets.js / combat.js / bosses.js

**Files:**
- Create: `src/core/game/frame-hud.js`（18 方法，17 import）
- Create: `src/core/game/nests-turrets.js`（26 方法，17 import）
- Create: `src/core/game/combat.js`（10 方法，38 import）
- Modify: `src/core/game/bosses.js`（**追加 23 个方法**；文件已有 `entityBodyHalf`）
- Modify: `src/core/game.js`（删 **77** 个方法体 + 4 次混入 + 清 import）

**Interfaces:**
- Consumes: Task 2 的 `bosses.js`（已有 `entityBodyHalf`）+ Task 3 的 `mixinClassMethods`
- Produces: `export const frameHudMethods` / `nestsTurretsMethods` / `combatMethods` / `bossesMethods`

- [ ] **Step 1: 建 `game/frame-hud.js`**（区间：2502-2529, 2562-2628, 2658-2685, 2743-2826, 4208-4287, 5549-5556, 6499-6557, 6604-6664）
- [ ] **Step 2: 建 `game/nests-turrets.js`**（区间：5697-5714, 5731-5735, 5783-6156, 6684-6821）
- [ ] **Step 3: 建 `game/combat.js`**（区间：4304-4727, 4808-4998, 5309-5355, 6444-6498）
- [ ] **Step 4: `game/bosses.js` 追加 23 方法**（区间：4728-4807, 4999-5308, 5557-5696, 6157-6443, 6558-6603, 6665-6683）+ 在文件末尾加 `export const bossesMethods = { … }`（**保留**已有的 `entityBodyHalf` 导出）
☠️ 本组含 `3190945` 新增的 **`_frostDartSweep` / `_onFrostDartImpact` / `frostDartDebugState`**（v1 计划漏了这三个）。
- [ ] **Step 5: `game.js` 加 4 次混入 + 删已搬方法体与 import**
- [ ] **Step 6: 判据验收**

Run: 体指纹 diff（同 Task 3 命令，无 `--allow-new`）
Expected: `✓ 173 个存量方法…逐位一致`
Run: `node tools/run-unit-node.mjs --only=<Task 3 那 9 个>`
Expected: `passed=189`
Run: `npm run check`
Expected: exit 0
⚠️ 本批含 **跨组兄弟调用**（`bosses._stormLanceSweep / _frostDartSweep → combat.damageEntity` 等 **25 处**，spec §3.5）—— 混入后 `this.foo()` 命中同一原型，必须**全部 4 个混入都加完**才绿。
⚠️ frame-hud **无造壳覆盖** ⇒ 体指纹是唯一防线。

- [ ] **Step 7: seam 报告（不提交）**

列出 5 个文件 + 指纹 173 全等 / 造壳 189 例 / check exit 0，停下。若用户授权，建议消息：
`refactor(game): 批 2 拆 frame-hud/nests-turrets/combat/bosses 到 game/*.js`

---

### Task 5: 批 3 —— teleport.js / storm-reflect.js

**Files:**
- Modify: `src/core/game/teleport.js`（追加 25 个方法；已有 7 个常量）
- Create: `src/core/game/storm-reflect.js`（20 方法，22 import）
- Modify: `src/core/game.js`（删 45 个方法体 + 2 次混入 + 清 import）

**Interfaces:**
- Consumes: Task 2 的常量导出在 `teleport.js` 本文件内；Task 3 的 `mixinClassMethods`
- Produces: `export const teleportMethods` / `export const stormReflectMethods`

- [ ] **Step 1: `game/teleport.js` 追加 25 方法**（区间 **3131-3725**，单段连续）+ 导出 `teleportMethods`
- [ ] **Step 2: 建 `game/storm-reflect.js`**（区间 2827-3066, 3947-4044, 4048-4207）+ 导出 `stormReflectMethods`
- [ ] **Step 3: `game.js` 加 2 次混入 + 删已搬方法体与 import**
- [ ] **Step 4: 判据验收**

Run: 体指纹 diff
Expected: `✓ 173 个存量方法…逐位一致`
Run: `node tools/run-unit-node.mjs --only=<Task 3 那 9 个>`
Expected: `passed=189`
Run: §6.3 负向落点（逐组）：
- 注释掉 `mixinClassMethods(Game.prototype, teleportMethods)` ⇒ 体指纹报 25 个消失，**并** `tests/teleport.spec.mjs` / `tests/persistence.spec.mjs` 红 → `cp` 还原
- 注释掉 `stormReflectMethods` ⇒ 体指纹报 20 个消失，**并** `tests/puddle-reflect.spec.mjs` / `tests/audio-fx.spec.mjs` 红 → `cp` 还原
Run: `npm run check`
Expected: exit 0

- [ ] **Step 5: seam 报告（不提交）**

列出 3 个文件 + 指纹 173 全等 / 造壳 189 例 / 2 条负向真红后还原 / check exit 0，停下。若用户授权，建议消息：
`refactor(game): 批 3 拆 teleport/storm-reflect 到 game/*.js`

---

### Task 6: 批 4 —— 拆 `start()`（4 个 init 文件）

**Files:**
- Create: `src/core/game/init-render.js`（`_initRenderStack`，**A 段 453–795**，11 await，返回 `{ atlasMeta }`；≈371 行 / 19 import）
- Create: `src/core/game/init-world.js`（`_initWorldStream` **B 段 796–974**（7 await），返回 `{ hadMeta, resumedPos }`；`_initEntityServices` **C 段 984–1330**（14 await）；≈586 行 / 48 import）
- Create: `src/core/game/init-fx.js`（`_initFxPools` **D1 段 1337–1415**（**0 await**）；`_initSpecialSystems` **D2 段 1429–1527**（4 await），返回 `{ blockColorResolver }`；≈212 行 / 22 import）
- Create: `src/core/game/init-player.js`（`_initPlayerStart` **E 段 1531–1629**（3 await），返回 `{ startX, startY, startZ }`；`_initPlayerAndWeapons` **F1 段 1638–1813**（**0 await**）；`_initWeatherAndHud` **F2 段 1819–1980**（1 await）；≈494 行 / 42 import）
- Modify: `src/core/game.js`（`start()` 躯干 + **4 次**混入调用（覆盖 8 个方法）+ 保留 461 行帧循环）

☠️ **段边界已按 `3190945` 用 AST 验证 straddle=0**（v1 计划的旧行号在新 HEAD 上有 5 段切断语句）。
**E 段必须含到 1629**（`carbineView` 1619 / `carbineFx` 1620–1629）；
**F1 段必须含到 1813**（`setEntityQuery` 跨 1793–1813）。

**Interfaces:**
- Consumes: 所有领域文件的混入（同实例 `this`）
- Produces: 8 个 `_initXxx`（分装在 **4 个**导出对象里，走 4 次 `mixinClassMethods`；async 标记按实测 await 分布 —— A/B/C/D2/E/F2 有 await ⇒ `async`；**D1/F1 无 await ⇒ 可不加 `async`**）
- `start()` 躯干（**顺序不动**）：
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
  this.renderer.setAnimationLoop((nowMs) => { /* 461 行帧循环（1982–2442）逐字不动 */ });
}
```

- [ ] **Step 1: 建 `init-render.js` + A 段逐字搬**

A 段 **453–795** 逐字进 `_initRenderStack()`（**顺序不动**：`setSize` → `_applyPixelRatio` → `await renderer.init()`），末尾 `return { atlasMeta };`。`atlasMeta` 的声明在原 **496** 行，随段一起搬，**不要另加声明**。

- [ ] **Step 2: 建 `init-world.js` + B/C 段**

B 段 **796–974** 进 `_initWorldStream(atlasMeta)`（参数接住，内部照原样用），末尾 `return { hadMeta, resumedPos };`（原声明 839 / 849）。
C 段 **984–1330** 进 `_initEntityServices()`（无返回值）。

- [ ] **Step 3: 建 `init-fx.js` + D1/D2 段**

D1 段 **1337–1415** 进 `_initFxPools()`（**0 await**，可非 async）。
D2 段 **1429–1527** 进 `_initSpecialSystems(hadMeta)`，末尾 `return { blockColorResolver };`（原声明 1429、try 内 1431 赋值，**catch 兜底 null 必须保留**）。

- [ ] **Step 4: 建 `init-player.js` + E/F1/F2 段**

E 段 **1531–1629** 进 `_initPlayerStart(resumedPos)`，末尾 `return { startX, startY, startZ };`
（原声明 1531/1532/1533；重赋值在 **1554** 与 **1565**，**都在 E 段内的直线代码**，
`const {…} = await …` 接住即可，不需要可变容器，spec §4.2）。
F1 段 **1638–1813** 进 `_initPlayerAndWeapons(blockColorResolver, startX, startY, startZ)`（**0 await**）。
F2 段 **1819–1980** 进 `_initWeatherAndHud()`（**`projVec`@1860 与闭包 1861–1870、
`arrowVec`@1878 与闭包 1879–1882 必须都在本段**；帧循环 2431/2435 才消费，spec §4.3）。

- [ ] **Step 5: `game.js` 改 `start()` 躯干 + 8 次混入**

`start()` 换成上面的 8 次 `await this._initXxx()` + 原 **461 行**帧循环（1982–2442，**逐字不动**，仍在 `start()` 里内联）。
加 **4 次** `mixinClassMethods(Game.prototype, initRenderMethods / initWorldMethods / initFxMethods / initPlayerMethods)`（4 个对象共 8 个方法，全部在 `--allow-new` 名单里）。
⚠️ 段间参数名/顺序以实际消费点为准 —— 实施时按 spec §4.2 表逐个核对（`hadMeta` 在 D2 用、`blockColorResolver` 在 F1 用、`startX/Y/Z` 在 F1/F2 用）。

- [ ] **Step 6: 判据验收**

```bash
node tools/game-surface-fingerprint.mjs > /tmp/surface-after.json
node tools/game-surface-fingerprint.mjs --diff=/tmp/surface-before.json,/tmp/surface-after.json \
  --allow-new=_initRenderStack,_initWorldStream,_initEntityServices,_initFxPools,_initSpecialSystems,_initPlayerStart,_initPlayerAndWeapons,_initWeatherAndHud \
  --allow-changed=start
```
Expected（**已实跑验证**）：`✓ 172 个存量方法体指纹/签名/描述符逐位一致；新增 8 个已申报；豁免体变化 1 个（须人工核对）：`
随后打印 `[已豁免] start.hash: a80a542d12744ab8 → <新 hash>`。

☠️ **`--allow-changed=start` 是必需的**（Task 1 落的脚本已含此开关）：`start()` 从 1992 行变成
~50 行躯干 + 461 行帧循环，体指纹必然变。**不加这个开关直接 diff 会 exit 1**（实测）。
该开关**只豁免 `hash`**，`kind`/`async`/`length`/`enumerable` 仍钉死 —— 三条负向已验证：
改 `start` 的参数个数 → 真红；申报 `start` 却改 `dispose` → 真红；不申报改 `biomeAt` → 真红。

**人工核对清单（豁免 `start` 时必须逐条确认）**：
- [ ] 新 `start()` 体只由「8 次 `await this._initXxx()` + 段间解构 + 原帧循环」组成
- [ ] 帧循环 461 行（1982–2442）**逐字节未动**（用 `git show 3190945:src/core/game.js` 取原区间做 `cmp`）
- [ ] `start` 仍是 `async`、`fn.length === 0`（指纹会自动钉住，红即停）
Run: 4 个启动路径 spec：`tests/loading-overlay.spec.mjs`、`tests/persistence.spec.mjs`、`tests/clear-save.spec.mjs` + `tests/progress.spec.mjs`
Run: `node tools/run-unit-node.mjs`（Node 轻档 **197** 文件）
Run: `npx playwright test tests/unit-fast.spec.mjs`（浏览器轻档 **196** 文件）
Run: `npm run check`

- [ ] **Step 7: seam 报告（不提交）**

列出 5 个文件 + 指纹输出（172 全等 / 8 新增 / start 豁免）+ 人工核对清单 3 条勾选 + 4 个启动 spec 结果，停下。若用户授权，建议消息：
`refactor(game): 拆 start() 成 8 个 _initXxx 段（帧循环内联留在 start）`

---

### Task 7: 收尾（完整性门 + 混入契约单测 + 全套验证 + 逐分支负向）

**Files:**
- Modify: `src/tests/test-enclave-minimap.js` / `test-enclave-mask.js` / `test-puddle-reflect.js` / `test-enemy-arrows.js`（5 处 `{ allowMissing: true }` → 无参）
- Create: `src/tests/test-game-split.js`
- Register: `src/tests/index.html`（加 import）、`tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 加 1 个）

**Interfaces:**
- Consumes: `readGameSource`（完整性门生效）
- Produces: `test-game-split.js` —— 3 条契约断言（键两两不重叠 / 原型描述符 / getter 不泄漏）

- [ ] **Step 1: 完整性门收口**

把 4 个文件里 **5 处** `readGameSource({ allowMissing: true })` 改回无参 `readGameSource()`（spec §2.4 末）。
Run: 同 Task 1 Step 5 的 Node + 浏览器两侧 —— 全绿（14 个文件都必须读到内容）。

- [ ] **Step 2: 写 `test-game-split.js`（3 条契约）**

```js
// 断言 1：13 个混入对象的键两两不重叠（defineProperty 重名是静默后者胜）
// 断言 2：Game.prototype 上全部 173 个存量成员（除 constructor）的 enumerable 都是 false
//         ☠️ 类体 getter 也是 enumerable:false —— 不要写成「getter 可枚举」（实测为假，会造出必红断言）
// 断言 3：10 个 getter 仍是原型上的**访问器**（typeof descriptor.get === 'function'），
//         且不出现在任何混入对象里（mixinClassMethods 会拒收，故这条是双保险）
```
**10 个 getter 名单**：`pixelRatio` `ambientFxEnabled` `uiModal` `lightTuningValues`
`lightTuningStyleKey` `shadowsEnabled` `fogColorEnabled` `musicEnabled` `stormLighting` `carbineFeel`。
**实测依据**：`Object.getOwnPropertyDescriptor(Game.prototype,'uiModal').enumerable === false`，
且全部 173 个成员 `enumerable` 皆为 `false`。
照 `src/tests/runner.js` 的 `test(name, fn)` + `assertTrue/assertEqual` 写法。**实现要点**：直接 `import { Game } from '../core/game.js'`（Node 侧有 `tools/unit-node-shim.mjs`，12 个造壳文件已验证可行）。

- [ ] **Step 3: 注册新单测**

`src/tests/index.html` 加 `import './test-game-split.js';`；`tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE` 加 `'test-game-split.js'`（`--only` 要用）。
Run: `npm run check`（`check:data` 的测试注册门双向钉住）
⚠️ **只加 `UNIT_NODE_SAFE` 就够**：`UNIT_LIGHT` / `UNIT_LIGHT_BROWSER` 都是 `filter` 派生的
（`test-tiers.mjs:407/410`），会自动 +1 ⇒ 轻档 **197→198**、浏览器轻档 **196→197**。
故 Task 6/7 里写的档数在收尾阶段要用新值；**Expected 一律以「集合 ≡ 清单」为准，不写死数字**。

- [ ] **Step 4: 逐分支负向对照（13 条，spec §6.3）**

按 §6.3 的表逐一注释掉一个 `mixinClassMethods(...)` 调用 → 跑对应落点 → 确认**真 FAIL** → `cp` 副本还原。
每条至少：体指纹（`[漏搬/漏混入] N 个存量方法消失`）**或**落点单测/spec 红。
⚠️ teleport / storm-reflect / frame-hud / toggles / debug **5 组无造壳覆盖** —— 体指纹是唯一防线，必须逐条跑。
**13 条 = 9 个领域文件 + 4 个 init 文件**。4 个 init 的落点：体指纹（`--allow-new` 申报的方法消失）
+ 启动路径 spec（`loading-overlay` / `persistence` / `clear-save` / `progress`）。
☠️ **还原一律用 `cp` 副本，禁 `git checkout`**（并发会话 + 既有教训）。

- [ ] **Step 5: 全套收尾**

Run: `npm run check` → exit 0（0 error / warning ≤ **649** 基线）
Run: `node tools/run-unit-node.mjs` → 全绿（**198** 文件，含新增的 `test-game-split.js`）
Run: `npx playwright test tests/unit-fast.spec.mjs` → 全绿（**197** 文件）
Run: `npm test`（**全套**，理由：装配层全局改动，**111/148** 非 tmp spec 直接消费 ⇒ CLAUDE.md 情形③）
Run: `lsof -ti:8081` + `lsof -p <pid> | grep cwd` 确认端口归属后 `npm run bench -- --check` → exit 0
（**弱门**：纯搬移不改结构类指标，几乎必过，不能当唯一证据；frameP95 在 120Hz vsync 下量子化，
阻断时做**交替对照看分布**，不改阈值、不改基线文件）

- [ ] **Step 6: seam 报告（不提交）**

列出本轮改动（4 个源码门去 `allowMissing` + 新增 `test-game-split.js` + `index.html` +
`test-tiers.mjs`）与全套验证输出，停下。**不 `git commit`**。

若用户授权提交，**逐个核对归属后**只 add 自己的路径（☠️ **不得 `git add -A`**、
**不得用 `2>/dev/null || true` 吞错**——v1 计划那条 `git add … src/tools` 路径根本不存在，
吞错会让 `tools/game-surface-fingerprint.mjs` 静默漏提交）：
```bash
git status --porcelain          # 先逐个核对归属
git add src/tests/test-game-split.js src/tests/index.html tools/test-tiers.mjs \
  src/tests/test-enclave-minimap.js src/tests/test-enclave-mask.js \
  src/tests/test-puddle-reflect.js src/tests/test-enemy-arrows.js
git diff --cached --stat        # 复核暂存内容
```
建议消息：`refactor(game): 拆 game.js 收尾（完整性门 + 混入契约单测 + 全套验证）`

---

## Self-Review

**1. Spec coverage**

| spec 章节 | 落在 |
|---|---|
| §2.2 混入辅助函数 + 禁 `Object.assign` | Task 3 Step 4 |
| §2.4 4 个源码门 + `readGameSource` + `test-enclave-mask:136` | Task 1 Step 3–5 |
| §3.1 9 个领域文件（153 方法） | Task 3 / 4 / 5 |
| §3.4 helper 归属表 + 禁反向 import | Task 2 |
| §3.5 25 处跨兄弟调用 | Task 4 Step 6（4 个混入全加完才绿） |
| §4.1 段边界 A–G + A 段开头顺序 | Task 6 Step 1–5 |
| §4.2 7 个跨段变量 | Task 6 Step 1–5（逐个返回值） |
| §4.3 闭包捕获（`projVec`/`arrowVec`） | Task 6 Step 4（F2 段） |
| §5 施工纪律（1–9 条） | Global Constraints + 各 Task |
| §6.1 体指纹 + 7 条负向 + `--allow-changed` | Task 1 Step 1–2 + Task 3 Step 5 + Task 6 Step 6 |
| §6.2 验证清单（check / Node / 浏览器 / 全套 / bench） | Task 7 Step 5 |
| §6.3 13 条逐分支负向（9 领域 + 4 init） | Task 7 Step 4 |
| §6.4 性能论证 | Global Constraints + 各 Task 的指纹验收 |
| §9 完成判据 | Task 7 Step 5（全套） |

**2. Step scan** —— 每个 Step 都能写出唯一一件事（建文件/搬段/跑判据/提交）。没有「TBD / handle edge cases」。

**3. Type consistency** —— 13 个导出对象的命名统一为 `<group>Methods`（`debugMethods` / `togglesMethods` / `nukeFxMethods` / `frameHudMethods` / `nestsTurretsMethods` / `combatMethods` / `bossesMethods` / `teleportMethods` / `stormReflectMethods` / `initRenderMethods` / `initWorldMethods` / `initFxMethods` / `initPlayerMethods`）；`mixinClassMethods(target, methods)` 全程一致；`readGameSource({ allowMissing })` 全程一致。

**4. Review Focus** —— 6 条都在 Task 里有对应测试：跨兄弟调用（Task 4 Step 6）、段间传值（Task 6 Step 6 启动路径 spec）、闭包捕获（Task 6 Step 4 + 启动 spec）、懒建字段（体指纹 + 帧循环逐字不动）、4 个源码门（Task 1 Step 4–5）、混入可枚举性（Task 3 Step 4 的 `mixinClassMethods` + Task 7 Step 2 契约单测）。

**5. Proportion** —— 计划 ≈ spec 的 40%（spec 979 行 / 计划 ~470 行），代码块只给 helper/躯干/单测骨架与探针 spec，未 transcript 方法体。

**开口：0 个**（v1 的两个都已定死）：
- `start` 体指纹变化 → **已实现 `--allow-changed=start`**（Task 1 落的脚本含此开关），
  只豁免 hash、其余四项仍钉死，配 3 条人工核对清单。7 条负向已实跑验证。
- `normPixelRatioMode` import 路径 → 已核实 `src/render/pixel-ratio.js:53` 导出，
  从 `src/core/game/*.js` 写 `'../../render/pixel-ratio.js'`（钉在 Task 3 Step 2）。

**v1→v2 的修正清单（全部实测）**：
1. 基线 6833→**6922**（frost-dart 已提交 `3190945`）；成员 171→**174**、可搬 150→**153**、指纹 170→**173**。
2. **9 段边界全部重取**（v1 行号在新 HEAD 上有 5 段切断语句）；E 段延到 1629、F1 段延到 1813。
3. 各组搬移区间、helper 行号、debug 逐方法行号**全部重取**。
4. bosses 组 20→**23**（补 frost-dart 三方法）。
5. Task 6 判据从「开口」变成**已实现的 `--allow-changed=start`** + 人工核对清单。
6. Task 1 浏览器命令改正：**`-g` 改不了 `only`**（自写探针 spec）；**`only` 不得列未注册的 minimap**。
7. Task 7 断言 2 事实改正：**getter 也是 `enumerable:false`**（v1 写「可枚举」会造出必红断言）。
8. 7 个 `git commit` Step → **seam 报告（不提交）**，与 Global Constraints 一致。
9. Task 7 `git add … src/tools`（路径不存在 + 吞错）→ 逐路径 add + `git diff --cached` 复核。
10. Task 3 空的重复 Step 5 删除；档数改为「集合 ≡ 清单」口径（轻档 197→198 / 浏览器 196→197）。

---

## 附录：各组需要的 import 名单（HEAD 自由变量实测）

实施时可照抄（实现时用 `npm run lint` 的 unused 提示校验无遗漏/无多余）：

| 文件 | import 名称（去重，已含所有组内引用） |
|---|---|
| `debug.js` | ——（0 个） |
| `toggles.js` | `normPixelRatioMode` |
| `nuke-fx.js` | `FIREWORK_BURST_SOUND` `FIREWORK_LAUNCH_SOUND` `NUKE` `NUKE_AUDIO` `NUKE_BLOCK_NAME` `SOUND_VOLUMES` `WEAPON_HITTABLE_TYPES` `damageAt` |
| `frame-hud.js` | `FireflyFxRenderer` `LeafFxRenderer` `PASSIVE_SPAWN` `PASSIVE_SPECIES_NAMES` `RAIN` `RainEffect` `SUN_LIGHT_OFFSET` `ambientParticleCount` `computeExplosion` `findPassiveSpawnPosition` `isInCastleHealZone` `isPassiveSpawnHour` `normPixelRatioMode` `pixelRatioFor` `placeCelestial` `seededRandom` `texelSnapOffset` |
| `nests-turrets.js` | `CREEPER` `FIREBALL_TYPE` `RAIL_DIRS` `SOLDIER_FIRE_SOUND` `SOUND_VOLUMES` `TURRET` `TurretController` `ZombieNestController` `computeTurretUpdates` `decodeBlockIndex` `deriveShape` `findSoldierSpawnSite` `isPowerWireBlock` `metaWithConn` `railWriteFor` `shapeOfMeta` `wireNeighborMask` |
| `combat.js` | `ARM_HITTABLE_TYPES` `ARM_HIT_SOUND` `ARM_PUNCH` `BOSS_HIT_SOUND` `CINDER_DEBRIS_COLOR` `CREEPER` `CREEPER_COLOR` `CREEPER_TYPE` `DRAGON_CORE_OBB` `DRAGON_TYPE` `EXPLOSION_DAMAGE` `EXPLOSION_DAMAGE_RADIUS` `FIREWORK_BLOCK_NAME` `GUARDIAN` `GUARDIAN_DEATH_COLOR` `GUARDIAN_TYPE` `IGNIS` `IGNIS_DEATH_BURST` `IGNIS_DEATH_COLOR` `IGNIS_TYPE` `MINECART` `NUKE_BLOCK_NAME` `PASSIVE` `PASSIVE_MODEL` `PASSIVE_SPECIES` `PASSIVE_TYPE` `SOLDIER` `SOLDIER_COLORS` `SOLDIER_DEATH_SOUND` `SOLDIER_HIT_SOUND` `SOLDIER_TYPE` `SOUND_VOLUMES` `WEAPONS` `WEAPON_IDS` `ZOMBIE` `ZOMBIE_MODEL_DEFS` `applyDamage` `computeExplosion` |
| `bosses.js` | `CINDER_DEBRIS_COLOR` `CINDER_TYPE` `DRAGON_SHOUT` `DRAGON_TYPE` `FIREBALL` `FIREBALL_TYPE` `GUARDIAN` `GUARDIAN_ATTACKS` `GUARDIAN_TYPE` `IGNIS` `IGNIS_AOE` `IGNIS_ATTACKS` `IGNIS_SPIKE` `IGNIS_TYPE` `PLAYER_GUNSHOT_HURT_SOUND` `SOLDIER_FIRE_SOUND` `SOLDIER_SHOT` `SOLDIER_TRACER` `SOLDIER_TYPE` `SOUND_VOLUMES` `TURRET` `Toast` `WEAPONS` `WEAPON_HITTABLE_TYPES` `WEAPON_IDS` `bossMapAt` `bossSlotsFor` `carbineSparkParams` `carbineSparkSeeds` `computeExplosion` `hasLineOfSight` `ignisAttackSound` `judgeCinder` `judgeFireball` `judgeProjectile` `judgeSoldierShot` `shortestAngleDiff` `sigilSpawnPoints` `soldierHitChance` `soldierMissPoint` `spikeSpawnPoints` `stormLanceSweep`（+ Task 2 的 `entityBodyHalf` 那份 config import） |
| `teleport.js` | `SEA_Y` `burningArenaTeleportPoint` `computeArenaAnchor` `computeEnclaveZone` `computeShallowTarnAnchor` `computeTarnZone` `cornerGuardTeleportPoint` `desertMesaTeleportPoint` `enclaveTeleportPoint` `endCityTeleportPoint` `findNearestTarnZone` `getCityInfo` `hedgeMazeTeleportPoint` `inEnclaveRadius` `jungleFortressTeleportPoint` `mysticalSiteTeleportPoint` `nativeBiomeOf` `palaceTeleportPoint` `ruinedCitadelTeleportPoint` `shallowTarnLakeRadiusAt` `shallowTarnShapePhase` `shallowTarnSurfaceYAt` `tarnSurfaceYAt` `wildenDenTeleportPoint` `xiuxianTeleportPoint`（+ 常量用的 `BEACH_WIDTH` `SLOPE_WIDTH`） |
| `storm-reflect.js` | `PUDDLE_RELIEF_UNIFORMS` `REFLECT_DISTORT` `REFLECT_GRAZE` `REFLECT_HEIGHT_FULL` `REFLECT_HEIGHT_ZERO` `REFLECT_MIP_LEVEL` `REFLECT_RESOLUTION_SCALE` `REFLECT_STRENGTH` `REFLECT_TINT` `RainShelterMap` `STORM_AUDIO` `StormRain` `THREE` `WATER_LEVEL_OFFSET` `WET_STRENGTH_MAX` `puddleBlurClamp` `puddleReliefClamp` `puddleSoftWeightAt` `rainWetGround` `reflectHeightFade` `reflectVisible` `uploadShelterTexture` |

**4 个 init 文件的 import**：每个段重新对其实际引用取自由变量（`_initRenderStack` 引 `loadAtlas` 等、`_initPlayerAndWeapons` 引 `new Player` 等）—— 实施时用同样手法算；**不要把 `game.js` 的 180 条 import 原样抄进每个文件**（lint 会报 unused）。

---

## Execution Handoff

计划已保存到 `docs/superpowers/plans/2026-12-23-game-js-split.md`。

**建议执行方式：Native（本 session 内联）** —— 理由：7 个 Task 强顺序耦合（判据 → helper → 批 1/2/3 → 拆 start → 收尾），每一步的验收判据（体指纹 diff）都依赖前一步的产物；派 subagent 会各自重跑一遍判据且上下文共享成本高于收益。且并发会话仍在工作区，内联可控。

用户偏好历史：**Native 内联 + 新分支，不用 worktree**（用户 2026-11-19 指令，`native-inline-execution-on-new-branch-no-worktree` 记忆）。
