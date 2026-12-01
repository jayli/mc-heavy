# 水面边缘亮蓝环：统一雾参数 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让水面平面与体素水共用同一份雾权威（距离 + 颜色），消除 65~110 格处的亮度台阶。

**Architecture:** `setupFog` 额外产出它真正上屏的 `fogColorNode`（含「雾色融入天空」那一档）；`setupOcean(scene, fog)` 接收该句柄与 `fogNear/fogFar`，删掉自带的 `WATER_FOG_COLOR / uFogNear / uFogFar`。`fog` 缺省时回落到今天的三个值，保证 fixture 与未装配路径逐位不变。零新增 pass、零性能成本。

**Tech Stack:** three r185.1 本地 `vendor/three/`（WebGPU 唯一后端）、TSL 节点、Playwright（Tier 4 像素）、Node 单测。

**Spec:** `docs/superpowers/specs/2026-12-01-water-edge-fog-unification-design.md`

## Global Constraints

- 红线 1：**一份权威**。水面不得再持第二套雾常量或第二条距离曲线；必须读 `setupFog` 交出的 **uniform 实例本身**（不是它的值的拷贝）。
- 红线 3/4：不新增 pass、不新增缓存层、不在主线程做可后台化计算。
- 依赖方向 `voxel ← gen ← mesh ← render`；`core/` 是装配层。`ocean.js` 属 `render/`，可 import three。
- **未接线容错口径**（照 `uWaterTint` / `uLakeCircle` 既有手法）：`fog` 缺省 → 回落 `WATER_FOG_COLOR=0x6b9cc0` / near `20.0` / far `70.0`。**不得取 0 或 null** —— 那会让「忘接线」静默退化成「水面无雾」而计数判据全绿。
- **本轮不动**：`WATER_VISIBLE_DISTANCE = 80`、`WATER_EDGE_FADE_BAND = 15`、`WATER_OPACITY = 0.92`、`REFLECT_*` 全部常量、体素水贴图。动它们会污染单变量 A/B。
- **冻结阈值纪律**：越线时**重标为新实测值并附单变量对照表**，禁止放宽容差百分比（用户 2026-11-29 两次如此裁定）。
- 测试执行：默认最小充分集。`npm run check` 每次跑；本改动是 TSL 接线 ⇒ **必须 Tier 4 像素实测**，不得宣称目视。
- 长跑命令用 `run_in_background`，**测试命令不接管道**（`| tail` 会把退出码换成管道末端工具的）。
- 提交必须等用户明确指令。Conventional Commits。`AGENTS.md` 是 `CLAUDE.md` 的符号链接（本计划不改规范文件，无需处理）。

## Review Focus

以下五类是 spec 蕴含、但没有任何任务的测试直接覆盖的失效形态，按咬人概率排序：

1. **`?fog=1`（雾色融入天空）下水面与周边方块又撕开** —— 只接 `fogColor` 固定色 uniform 而非 `fogColorNode` 时必然发生：方块淡入天空地平线色、水面淡入 `0x87ceeb`。用户会看到「远处水面和远处的山不是一个颜色」。→ Task 1 Step 1 的 `fogColorNode` 存在性断言 + Task 3 Step 6 的 `?fog=1` 一致性像素判据。
2. **`?skybox=0` / 天空盒加载失败降级路径** —— `setupFog(scene, vd, null)` 时 `colorNode` 就是 `fogColor` uniform 本身。水面必须照样跟随，不得读未绑定的立方图（会采到全黑）。→ Task 3 Step 7。
3. **夜/傍晚远景双重压暗** —— 场景雾色已 per-style（`DayNight._apply` 写 `p.fogColor`），再乘 `uWaterTint` 就是压两次。形态与 v3.17 倒影支「不能乘两次 tint」完全相同：所有近处判据全绿，只有夜里远处发黑。→ Task 3 Step 5 的四风格远景带实测。
4. **未接线 / fixture 路径静默变样** —— `setupOcean(scene)` 单参调用（旧调用方、单测）必须逐位回到今天。取 0 回落会让水面无雾、远处一片死蓝。→ Task 2 Step 1 的双参/单参等价断言。
5. **`DayNight` 改 fogScale 后水面不跟随** —— 若接的是值的快照而非 uniform 实例，切风格/日夜循环时水面雾距停在旧值。数值判据（uniform 值对不对）全绿，画面错。→ Task 2 Step 4 的实例同一性断言（`===`，不是值相等）。

---

### Task 1: `setupFog` 交出真正上屏的雾色节点

**Files:**
- Modify: `src/render/materials.js:466`（`setupFog` 的 return）
- Test: `src/tests/test-fog-sky-direction.js`（既有文件，追加一条；它在 `UNIT_NODE_SAFE` 白名单内，Node 可跑）

**Interfaces:**
- Consumes: 无（本任务是源头）
- Produces: `setupFog(scene, viewDistance, sky?)` 返回对象新增字段 **`fogColorNode`** —— TSL 节点（`sky` 存在时为 `mix(fogColor, skyColor, uFogColorMix)`，否则为 `fogColor` uniform 本身）。既有四个字段 `fogNear / fogFar / fogColor / uFogColorMix` **签名与语义一字不改**。

- [ ] **Step 1: 写失败测试**

在 `src/tests/test-fog-sky-direction.js` 末尾追加。`materials.js` 依赖 three 与 TSL，Node 侧不能 import 它 ⇒ 断言**源码契约**（该仓既有手法）。

⚠️ **读源码必须用「两侧读法」**：照抄 `src/tests/test-cloud-shade.js:206-215` 的 `codeOf()`（Node 走 `fs`、浏览器走 `fetch`，并滤掉注释行）。**无条件 `await import('node:fs')` 会让本文件在 `unit-fast.spec` 里全红** —— 提交 `255467b` 刚修过这个坑（12 例），不要重犯。

```js
// 照抄 test-cloud-shade.js 的 codeOf（两侧读法 + 滤注释行），不要自创第三种读法
test('setupFog 必须交出 fogColorNode（水面统一雾权威的消费入口）', async () => {
  const code = await codeOf('../render/materials.js');
  const body = code.slice(code.indexOf('export function setupFog'));
  assertTrue(/return\s*\{[^}]*\bfogColorNode\b/.test(body),
    'setupFog 的返回对象必须含 fogColorNode —— 只给 fogColor 会让水面在 ?fog=1 下与方块撕开');
});
```

⚠️ 断言只匹配 `return { … }` 内的字段名，**不匹配整行、不用固定字符窗口**（pitfalls：注释长度变化会误伤既有守卫）。

- [ ] **Step 2: 跑测试确认它失败**

Run: `node tools/run-unit-node.mjs --only=test-fog-sky-direction.js`
（`--only=` 是等号形式，见 `tools/run-unit-node.mjs:37`；文件须在 `UNIT_NODE_SAFE` 白名单内 —— `test-fog-sky-direction.js` 已在）
Expected: FAIL，报「setupFog 的返回对象必须含 fogColorNode」

- [ ] **Step 3: 改 `setupFog` 的 return**

`src/render/materials.js:466`：

```js
return { fogNear, fogFar, fogColor, uFogColorMix, fogColorNode: colorNode };
```

`colorNode` 是该函数内已有的局部变量（`sky` 分支里被赋成 `mix(fogColor, skyColor, uFogColorMix)`，无 `sky` 时保持 `fogColor`）。**不要新建节点、不要复制一份混合逻辑** —— 那正是红线 1 要防的第二份权威。

在 return 上方加一段中文注释，说明：为什么必须交出 `colorNode` 而不是 `fogColor`（水面若只拿固定色，`?fog=1` 时方块淡入天空地平线色而水面淡入 `0x87ceeb`，同一缺陷换位置复发）；以及消费方是 `render/ocean.js`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs`
Expected: PASS，`failed === 0`

- [ ] **Step 5: 跑最小门**

Run: `npm run check`
Expected: exit 0（arch + data + lint）

- [ ] **Step 6: 提交**

```bash
git add src/render/materials.js src/tests/test-fog-sky-direction.js
git commit -m "feat(fog): setupFog 交出 fogColorNode，供水面统一雾权威"
```

---

### Task 2: `setupOcean` 接收雾句柄，删掉自带的三个 uniform

**Files:**
- Modify: `src/render/ocean.js:91`（`WATER_FOG_COLOR` 注释）、`:132`（签名）、`:140-142`（三个 uniform）、`:425`（fogFactor）、`:431`（过期注释）、`:446-447`（两处 mix）
- Modify: `src/render/daynight.js:183-184`（过期注释）
- Modify: `src/tests/test-daynight.js:646-648`（过期注释）
- Test: `src/tests/test-ocean-mask.js`（既有文件，追加两条；在 `UNIT_NODE_SAFE` 内）

**Interfaces:**
- Consumes: Task 1 的 `fogColorNode`；`setupFog` 返回的 `fogNear / fogFar`（`uniform(number)`，`.value` 可读写）
- Produces: **`setupOcean(scene, fog?)`** —— 第二参可选，形状 `{ fogNear, fogFar, fogColorNode }`。返回对象的所有既有字段（`plane / uWaterTint / uLakeCircle / uReflect* / renderReflection / update / setSeed / setCityBounds / setLakeCircle / …`）**一字不改**。新增导出 **`OCEAN_FOG_FALLBACK`**（`Object.freeze({ color: 0x6b9cc0, near: 20.0, far: 70.0 })`），供单测与将来排查读同一份回落值。

- [ ] **Step 1: 写失败测试**

在 `src/tests/test-ocean-mask.js` 末尾追加。该文件 import 的是 three-free 的 `ocean-mask.js`；`ocean.js` 依赖 three 与 TSL，**Node 侧不能 import 它**（会拉进 `three/tsl`）。故断言**源码契约 + 回落常量**。

⚠️ 读源码同样用 Task 1 的 `codeOf()` **两侧读法**（照抄 `test-cloud-shade.js:206-215`），不得无条件 `import('node:fs')`。

```js
test('ocean: 雾参数有单一回落权威，且 setupOcean 接收雾句柄', async () => {
  const src = await codeOf('../render/ocean.js');
  assertTrue(/export function setupOcean\(\s*scene\s*,\s*fog/.test(src),
    'setupOcean 必须接收第二参 fog（统一雾权威的接线入口）');
  assertTrue(/export const OCEAN_FOG_FALLBACK/.test(src),
    '回落值必须导出成常量 —— 单测与排查读同一份，不各写一遍 20/70/0x6b9cc0');
  // 负向：自带的三个 uniform 必须已删除（它们是第二份权威）
  assertFalse(/const uFogNear = uniform\(/.test(src),
    'uFogNear 必须删除 —— 水面不得再持自己的雾距');
  assertFalse(/const uFogFar = uniform\(/.test(src),
    'uFogFar 必须删除');
});

test('ocean: 回落值等于改动前的实测口径（未接线时逐位零回归）', () => {
  // 这三个数字是 v2.3 标定时的口径，改它们等于偷偷改变未装配路径的表现
  assertEqual(OCEAN_FOG_FALLBACK.near, 20.0);
  assertEqual(OCEAN_FOG_FALLBACK.far, 70.0);
  assertEqual(OCEAN_FOG_FALLBACK.color, 0x6b9cc0);
});
```

⚠️ 第二条要 import `OCEAN_FOG_FALLBACK`，而它来自依赖 three 的 `ocean.js` ⇒ **把这三个数字的权威放到 three-free 的 `ocean-mask.js`**，由 `ocean.js` re-export（与 `TERRAIN_HEIGHT_PARAMS` 从 `terrain-params.js` 提级、`terrain.js` re-export 完全同一手法，红线 1 的既有先例）。于是：
- `ocean-mask.js` 新增 `export const OCEAN_FOG_FALLBACK = Object.freeze({ color: 0x6b9cc0, near: 20.0, far: 70.0 })`；
- `ocean.js` `export { OCEAN_FOG_FALLBACK }`（re-export，不写第二份字面量）；
- 测试从 `ocean-mask.js` import 它。

- [ ] **Step 2: 跑测试确认它失败**

Run: `node tools/run-unit-node.mjs`
Expected: FAIL，报「setupOcean 必须接收第二参 fog」

- [ ] **Step 3: 实现 —— `ocean-mask.js` 加回落常量**

在 `src/render/ocean-mask.js` 的 `OCEAN_MASK_NO_LAKE` 之后加 `OCEAN_FOG_FALLBACK`，附中文注释说明：这是**未接线时的回落**（fixture / 单测 / 尚未装配），不是水面的雾权威；真实权威在 `setupFog`。为什么放本文件：本文件 three-free，Node 单测可直接断言这三个数字。

- [ ] **Step 4: 实现 —— `ocean.js` 改签名与雾段**

1. 删 `const WATER_FOG_COLOR = 0x6b9cc0;`（`:91`）及其上方那段五版本屏幕值注释里**关于「远距离雾色」的部分**改为指向 `setupFog`（保留标定历史，但注明「已不再是水面自有常量」）。
2. 从 `./ocean-mask.js` 的既有 import 里加上 `OCEAN_FOG_FALLBACK`，并 `export { OCEAN_FOG_FALLBACK };`
3. 签名（`:132`）：`export function setupOcean(scene, fog = null) {`
4. 删 `:140-142` 三行 uniform，替换为：

```js
const fogNearNode = fog?.fogNear ?? uniform(OCEAN_FOG_FALLBACK.near);
const fogFarNode = fog?.fogFar ?? uniform(OCEAN_FOG_FALLBACK.far);
const fogColorNode = fog?.fogColorNode ?? uniform(new THREE.Color(OCEAN_FOG_FALLBACK.color));
```

⚠️ **必须接实例本身**（`fog.fogNear` 直接引用），不得 `uniform(fog.fogNear.value)` —— 后者是快照，`DayNight` 改 fogScale 时水面不跟随（Review Focus 第 5 条）。
⚠️ 这里用 `??` 是**未接线回落**，不是删除目标的 fallback，与 Global Constraints 的容错口径一致。

5. `:425`：`const fogFactor = smoothstep(fogNearNode, fogFarNode, depth);`
6. `:446-447`：两处 `uFogColor` → `fogColorNode`。**嵌套顺序与 `.mul(uWaterTint)` 的位置一字不动**（那是 v2.2/v2.3 两轮标定的载荷性顺序，注释已写明）。
7. 更新 `:431` 那段过期注释（「`WATER_FOG_COLOR` 是正午口径常量、fogNear=20/far=70」已不成立）。

- [ ] **Step 5: 加一条实例同一性断言（Review Focus 第 5 条）**

在 Task 2 的测试文件里追加源码契约断言：`ocean.js` 中**不得**出现 `uniform(fog.fogNear.value)` 这类快照写法。

```js
// src 由上一条的 codeOf('../render/ocean.js') 取得（已滤注释行）
assertFalse(/uniform\(\s*fog\.\w+\.value\s*\)/.test(src),
  '雾句柄必须接 uniform 实例本身，取 .value 快照会让 DayNight 改 fogScale 时水面不跟随');
```

⚠️ `assertFalse` 须在该文件的既有 assert import 里（`test-ocean-mask.js` 已 import `assertFalse`，无需新增）。

- [ ] **Step 6: 同步两处过期注释**

- `src/render/daynight.js:183-184`：把「`WATER_FOG_COLOR` 是固定常量、`fogNear/far = 20/70`」改为「当时水面自带一套雾（已统一到 `setupFog`）」，**保留 v2.1 作废的标定历史**（它是下一轮排查的入口）。
- `src/tests/test-daynight.js:646-648`：同上口径。**只改注释，断言一字不动**（那条测的是 tint 档位区间，与本改动无关）。

- [ ] **Step 7: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs`
Expected: PASS，`failed === 0`

- [ ] **Step 8: 跑最小门**

Run: `npm run check`
Expected: exit 0

- [ ] **Step 9: 提交**

```bash
git add src/render/ocean.js src/render/ocean-mask.js src/render/daynight.js src/tests/test-ocean-mask.js src/tests/test-daynight.js
git commit -m "refactor(ocean): 水面雾改读 setupFog 权威，删自带雾常量"
```

---

### Task 3: 装配接线 + Tier 4 不变式判据 + 冻结带重标

**Files:**
- Modify: `src/core/game.js:574`（`setupOcean` 调用）
- Create: `tests/water-fog-continuity.spec.mjs`（新 Tier 4 判据）
- Modify: `tools/test-tiers.mjs`（`PIXEL` 数组加 `'water-fog-continuity'`）
- Modify: `tests/water-visual.spec.mjs`（冻结带按实测重标 + 附对照表注释）

**Interfaces:**
- Consumes: Task 1 的 `fogColorNode`、Task 2 的 `setupOcean(scene, fog)`
- Produces: 无（终端任务）

- [ ] **Step 1: 接线**

`src/core/game.js:574`：`this.ocean = setupOcean(this.scene, fogUniforms);`

`fogUniforms` 在 `:570` 刚由 `setupFog` 产出，顺序天然满足，**不要调整装配序**（`ocean` 必须先于 `DayNight`，那是 `uWaterTint` 的既有约束）。

- [ ] **Step 2: 写新的 Tier 4 判据（RED）**

Create `tests/water-fog-continuity.spec.mjs`。判据钉**不变式**而非具体 luma（后者会被下一次配色调整推翻）：

> **65~110 格的水面亮度剖面，相邻距离桶之间不得出现超过噪声底的台阶。**

夹具照抄本轮探针已验证的口径（**不要重造**）：
- `page.goto('/?seed=11726175&vd=8&style=noon&ambient=0')`，等 `worldReady`；
- `setShadowsEnabled(false)`；`_teleportTo(-2049.5, 30, -14.2)`；等 9×9 column 齐 + `queueConverged`（照 `tests/water-reflect.spec.mjs` 的 `converged` 谓词逐字抄）；
- 钉 `physics.step = () => {}` + `setInterval` 每 30ms 写回 `pos = (-2049.5, 4, -14.2)`、`yaw = π/2`、`pitch = -0.30`；
- 藏 `#hud-root > *, #crosshair, #settings-btn, #water-reflect-dock` 与 `viewArm.mesh`；
- 冻 `ocean.update = () => {}`（**必须在传送之后**，否则平面留在旧位置）；
- 逐像素按相机基向量反投影到 `y = -1.5`，得世界水平距离后按 4 格分桶。基向量口径：`fwd = [-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)]`、`right = [cos(yaw), 0, -sin(yaw)]`、`up = [sin(yaw)sin(pitch), cos(pitch), cos(yaw)sin(pitch)]`（与 `player.js` 的 `rotateY(yaw)` 后 `rotateX(pitch)` 同源）。

断言（双侧，不贴线）：
1. **噪声底**：同状态连拍两张，同桶 luma 差必须为 **0**（本轮实测逐位相同）；非 0 说明变量没冻干净，先修夹具再谈阈值。
2. **连续性**：65~110 格范围内，相邻桶 luma 差的绝对值 ≤ **6**（本轮实测缺陷态最大跳变 **36**（131→167 跨桶）、修后平坦段最大 **4**；取 6 距两侧各 2 以上）。
3. **判别力下限**：该范围内必须至少采到 **8** 个桶且每桶 ≥ 1 像素（否则判据是空的）。

⚠️ 阈值 **6** 是本轮实测取值，实施时**先打印实际分布再定**（AGENTS.md 首条坑：断言前先在真实数据上跑一次）。若实测平坦段最大差 > 6，停下来报告，不擅自放宽。

- [ ] **Step 3: 注册分档（与 Step 2 同一次提交，不得拆开）**

`tools/test-tiers.mjs` 的 `PIXEL` 数组加 `'water-fog-continuity'`（放在 `'water-reflect'` 之后，与同类相邻）。

⚠️ **必须紧跟 Step 2**：`check:data` 的 `[测试分档]` 环节扫 `tests/*.spec.mjs`（排除 `tmp-`）与归档清单**双向**比对（`tools/check-data.mjs:371-378`）。文件建了而未归档 ⇒ `npm run check` 立即报「spec 漏归档」。

- [ ] **Step 4: 跑新判据 + 负向验证**

Run（后台，>1min）：`npx playwright test tests/water-fog-continuity.spec.mjs`
Expected: PASS

**负向验证（必需环节）**：用 `edit` 把 `ocean.js` 的 `fogNearNode/fogFarNode/fogColorNode` 三行改回自带 uniform（`uniform(20.0)` / `uniform(70.0)` / `uniform(new THREE.Color(0x6b9cc0))`），**读回源码确认注入落地**（不用 `sed`，它静默不匹配），再跑该 spec：
Expected: **真 FAIL**，报相邻桶跳变超阈值。
还原：先 `cp src/render/ocean.js /tmp/ocean-restore.js` 做副本，注入前就备份，还原用 `cp` 副本 —— **禁止 `git checkout`**（工作树有未提交改动，已发生过真实数据丢失）。

- [ ] **Step 5: 四风格远景带实测（Review Focus 第 3 条）**

在同一 spec 里加第二条用例：切 `morning / noon / dusk / night`，各量**远景带**（65~110 格）与**近处带**（<20 格）的 luma。

断言：`night` 远景必须显著暗于 `noon` 远景（差 ≥ 12，沿用 `water-visual` 第八条的既有口径），且 `night` 远景不得压成死水（下界按实测取）。

⚠️ 若 night 出带（双重压暗，Review Focus 第 3 条）：按 v3.17 倒影支的**既有口径**处理 —— 远景雾色支**不再乘 `uWaterTint`**（场景雾色已 per-style）。这是有先例的修法，不是新发明。**改前先量、改后附单变量对照表**。

- [ ] **Step 6: `?fog=1` 一致性判据（Review Focus 第 1 条）**

加第三条用例：`?fog=1`（雾色融入天空开启）下，量**远景水面**与**远景陆地/方块**的色相差。

断言：两者的 R 通道差 ≤ **12**（同一雾色 ⇒ 应当接近；只接 `fogColor` 固定色时实测差 32 以上）。
⚠️ 阈值先打印实际值再定。取样区要避开天空与近景（照 `tests/fog-color.spec.mjs` 的 `bands` 分区口径）。

- [ ] **Step 7: 降级路径判据（Review Focus 第 2 条）**

加第四条用例：`?skybox=0`（`setupFog(scene, vd, null)` 路径）下，水面与周边方块仍须同雾色（同 Step 6 的判据），且**不得出现近黑像素**（读未绑定立方图会采到全黑）。

断言：远景水区近黑（luma < 40）占比 ≤ **0.5%**。

- [ ] **Step 8: 跑消费方 spec**

Run（后台，**不接管道**）：
```
npx playwright test tests/water-fog-continuity.spec.mjs tests/water-visual.spec.mjs tests/water-reflect.spec.mjs tests/water-order.spec.mjs tests/lake-ripple.spec.mjs tests/fog-color.spec.mjs tests/tracer-water-occlusion.spec.mjs
```

Expected: 除 `water-visual` 的冻结带外全绿。
⚠️ **不跑全套** —— 本改动只碰水面雾段，上述 7 个 spec 是 grep 出的真实消费方（含共享装配段的邻居）。
⚠️ `water-visual` 的主用例与第二、八条都含远景/风格带，预期会越线 —— **那是预期代价，不是缺陷**，Step 9 重标。若其他 spec 也红，停下来查根因，不顺手改它们的阈值。

- [ ] **Step 9: 重标 `water-visual` 冻结带**

对每条越线的断言：
1. 用**固定掩膜**（同一批像素，两侧都先过 `isWater` 再取交集）做单变量对照，记录改前/改后逐风格读数；
2. 把新实测值与对照表写进那条用例的注释（照 v3.57 那次的格式）；
3. 新带取实测 ±7，**同时钉上下界**；
4. **禁止放宽容差百分比**。判别力仍由既有的 B−G 双侧承担。

⚠️ 若某条断言的**判别力本身**被本改动抹掉（如远景夜间与正午拉不开），停下来报告，不擅自改判据形态。

- [ ] **Step 10: 重跑确认全绿**

Run（后台）：Step 8 的同一条命令
Expected: 全部 PASS

- [ ] **Step 11: 最小门 + 交付截图**

Run: `npm run check`
Expected: exit 0

截现状/改后并排图给用户判观感（用 `page.route` 在浏览器侧换模块做 A/B，**不改仓库代码、不用 `git stash`** —— 并发会话仓库里那两者都有竞态）。

- [ ] **Step 12: 提交**

```bash
git add src/core/game.js tests/water-fog-continuity.spec.mjs tools/test-tiers.mjs tests/water-visual.spec.mjs
git commit -m "feat(ocean): 统一水面与场景雾，消除远岸亮度台阶"
```

---

## 附：本轮已实测的关键数字（实施时可直接引用，不必重测）

| 项 | 值 | 口径 |
|---|---|---|
| 缺陷态剖面 | 48格 156 / 60格 161 / **76格 131** / 84格 144 / 96格 140 / **108格 176** | seed 11726175、机位 (-2049.5, 4, -14.2)、yaw 90°、pitch −0.30、noon、五变量冻结 |
| 统一后剖面 | 48格 196 / 60格 205 / 76格 207 / 96格 207 / 108格 208 | 同上，只把场景雾 near/far 改 20/70 |
| 噪声底 | 逐位相同（差 0） | 同状态连拍两张 |
| 两个雾色屏幕值 | `0x6b9cc0` → 126/183/208（L173）；`0x87ceeb` → 162/215/226（L205） | sRGB→线性→ACES→sRGB |
| 场景雾距（vd=8） | near 96 / far 152 | `vd*16*0.75` / `(vd+2)*16*0.95` |
| 浅水 vs 深水 | 1层透沙 115/154/183（L148）；≥3层 70/138/182（L127） | 贴图 alpha 0.90，**物理正确，本轮不动** |
---

## 实施结果（2026-12-01，已合入 main：merge `d3f1fd5`）

本计划的 Task 1/2 按原文落地；**Task 3 的判据与 spec §5.2 的一条判断被实测推翻**，
下面是落地时的真实修法与证据。原文保留作历史记录。

### 与本计划的偏差（全部有单变量对照支撑）

| 项 | 计划原文 | 实际落地 | 为什么 |
|---|---|---|---|
| 判据形态 | 「65~110 格相邻桶亮度差 ≤ 6」 | **横向平均 + 局部凹陷深度 ≤ 2** | pitch −0.30 / fov 73 / 720p 下 70~112 格只覆盖 **19 个屏幕行**，4 格分桶每桶 1~3 像素 ⇒ 量到的是波纹花纹噪声（假跳变 31.71）。且远景本就随雾**单调变亮**，「绝对连续」是错的不变式 |
| 可见距离 | 「本轮不动 80」 | **淡出带端点锚到 `fogFar` 节点，片元求值** | spec §2.3 的对照两侧都被雾饱和（205~208 = 纯雾色），掩盖了 cutoff。真根因是「平面 80 格淡出、场景雾 152 格才吃掉差异」 |
| 雾色与 tint | 未提 | **雾色端不再乘 `uWaterTint`** | 场景雾色已 per-style（night `0x050b1e` 屏幕 luma 仅 6），再乘 0.39 是双重压暗。同 v3.17 倒影支已确立的口径 |

### 决定性单变量对照（`page.route` 换 `ocean.js`，mid20 窗口加权均值）

| `WATER_VISIBLE_DISTANCE` | 64-72 | 72-80 | 80-88 | 凹陷深度 |
|---|---|---|---|---|
| 80（原） | 143.50 | **135.70** | 148.84 | **7.80** |
| 112 | 145.87 | 148.55 | 151.35 | **0.01** |
| 152 | 145.87 | 148.55 | 151.35 | **0.01** |
| 80（复原） | 143.50 | **135.70** | 148.84 | **7.80** 逐位复原 |

### 验证证据

- `npm run check` exit 0；Node 单测 **2899/2899**
- 新 `tests/water-fog-continuity.spec.mjs` **4 例全绿**（凹陷 0；`?fog=1` ΔR **4.1**；`?skybox=0` 近黑 **0%**）
- 负向验证：`edit` 注入回写死 80、读回源码确认落地 → **真 FAIL**；`cp` 副本还原，sha256 逐位核对
- 性能交替对照 3 轮（连续同步 render 压测，绕开 vsync）：新旧 median 均 **0.3ms**、p95 均 0.4ms，**delta 0.000**
- 合并结果上重验：7-spec 批次 **21 passed / 1 failed**

### 遗留红灯（均非本改动引入，已单变量定性）

| 红灯 | 定性 | 证据 |
|---|---|---|
| `water-visual` morning B−G=20 vs `>20` | **既有基线漂移** | A/B 逐位相同 99/114/134 |
| `water-visual` 主用例 B−G=18（首轮） | 同上，随机位相位 | 固定掩膜 89186 像素 Δluma 0.28；合并后重跑通过 |
| `lake-ripple` changed 0.0%（首轮） | **既有计时 flaky** | 单跑 2 passed、邻批 9 passed；该 spec 文件头已记同形态陷阱；合并后重跑通过 |

### 自审补修（Native 无新鲜 reviewer）

`fadeEnd` 原取构造期 `.value` 快照，与 Task 2 自己立的「必须接实例」不变式冲突，
而那条断言的正则查不到 `const fadeEnd = fog.X.value` ⇒ **判据有盲区**。
已扩断言 RED→GREEN 并改为片元求值（commit `c26a0dc`）。
