# 山地飞地（Mountain Enclave）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在世界中开一处 R=300 的圆形海洋飞地，中心生成 Epic-Terrain 的「山地+河谷」地形，边界水上做台阶入海，并在设置面板瞬移区第二行加「山地」按钮。

**Architecture:** 飞地是 region 级判定（照 `isTarnZone`），压制圆内全部循环地标与植被；高度场由自写的 MC 口径 Perlin + Hermite 样条求 ET 的 `offset` 闭式解，重标后放在圆心；边界只对陆地侧做自适应台阶。飞地外逐格不变。

**Tech Stack:** 原生 ESM JavaScript（无构建）、Node v26 单测、Playwright spec、three r185.1 TSL（仅水面遮罩 uniform）

**Spec:** `docs/superpowers/specs/2026-12-01-mountain-enclave-design.md`
**调研依据:** `docs/epic-terrain-migration-survey.md` §13/§14（含 16 个可复现探针）

## Global Constraints

- Worker 同构层（`src/gen/**`）**不得 import three、不得自建 Worker、不得 fetch**（红线 8/10）
- **飞地外每一格高度必须与 HEAD 逐位相同**（红线 1/2：存档 edits diff 不漂移）
- 冻结常量（spec §4，改动前必须重测）：`ENCLAVE_RADIUS=300` / `ENCLAVE_MIN_CITY_DIST=1200` / `ENCLAVE_INNER_RADIUS=250` / `ENCLAVE_FLOOR_Y=SEA_Y-1` / `ENCLAVE_ET_K=3` / `ENCLAVE_ET_GAIN=0.20` / `ENCLAVE_CONT_LO=-0.18` / `ENCLAVE_CONT_HI=0.3` / `ENCLAVE_MIN_SPAN=20` / `ENCLAVE_SMOOTH_RADIUS=8` / `ENCLAVE_SEARCH_HALF=6000` / `ENCLAVE_SEARCH_STEP=200`
- 玩家可见文案：**「山地」**（按钮）；技术名 `enclave` / `mountain`
- `MAX_STEP=1.0` 不改（红线 12）。**飞地内部陡坎 5.080%/max37 是用户批准的代价，不是缺陷，不得"优化"**
- `snowLand` 字段**不得置 null**（6 处消费方解引用 `.cx`），走 apply 阶段 1 跳过门
- 业务逻辑在 `core/game.js`，`ui/settings-panel.js` 只做 DOM 与文案
- seed 清单（全部验收用）：`[12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175]`
- 每个 Task 结束跑 `npm run check`；**不跑全套 `npm test`**（本改动非全局基础设施）

## Review Focus

1. **飞地外高度漂移** —— 玩家已建的房子悬空/埋土。Task 3/7 的「飞地外逐格等于 HEAD」用例钉住。
2. **ET 噪声 octave 索引序写反** —— 地形全错而所有数值断言全绿（调研踩过 4 次）。Task 1 的「值域覆盖样条断点区间」用例钉住。
3. **选址滑落回常量支** —— 交付一片平地却测试全绿（§14.2 踩过）。Task 3 的「内部落差 ≥20」用例钉住。
4. **判据把水下悬崖算进水上统计** —— 差点否掉达标方案（§13.7 踩过）。Task 4 的台阶用例必须**只算高端 ≥SEA_Y 的相邻对**。
5. **瞬移落点 y 与地形生成不同源** —— 玩家悬空或埋进土里。Task 8 的「落点 y == enclaveSurfaceY+1」用例钉住。
6. **面板加第二行后出现纵向滚动条** —— 既有冻结项被破。Task 8 的面板高度用例钉住。
7. **飞地内长出沼泽植被** —— 违反用户裁定③。Task 6 的「圆内无 SWAMP biome 植被」用例钉住。

---

### Task 1: ET 噪声原语（MC 口径 Perlin）

**Files:**
- Create: `src/gen/et-noise.js`
- Test: `src/tests/test-et-noise.js`
- Modify: `src/tests/index.html`（加 import）, `tools/test-tiers.mjs`（加 Node 白名单）

**Interfaces:**
- Consumes: 无
- Produces: `makeNormalNoise(seed: number, firstOctave: number, amplitudes: number[]) => (x:number,y:number,z:number)=>number`；`javaRandom(seed:number) => {nextInt(bound:number):number, nextLong():bigint, nextDouble():number}`

- [ ] **Step 1: 写失败测试**

`src/tests/test-et-noise.js`，用 `./runner.js` 的 `test` 与 `./assert.js`：
- `continentalness 值域覆盖样条断点`：`makeNormalNoise(12345, -11, [1,1,2,2,2,1,1])` 在 ±4000 步长 37 采样，断言 `min <= -1.0 && max >= 0.9`（DF 样条断点区间是 [−1.2, 1.3]，值域必须覆盖其主体；写反 octave 序时实测值域是 [−0.04,0.04] 或 [−5.95,5.74]，两者都会 FAIL）
- `同 seed 逐位可复现`：同参数两次构造，同 100 个采样点返回 `===`
- `不同 seed 给不同场`：seed 12345 与 88 在 (0,0,0) 的值不相等
- `permutation 按 seed 缓存`：连续 10000 次调用 `makeNormalNoise` 同 seed，断言返回同一函数引用（`===`）

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-et-noise.js`
Expected: FAIL（模块不存在 / 函数未定义）

- [ ] **Step 3: 实现 `src/gen/et-noise.js`**

从 `tools/epic-terrain-probe.mjs` 搬 `javaRandom` / `makeImproved` / `makePerlinSet` / `samplePerlin` / `makeNormal`（那份已实测标定）。导出签名见 Interfaces。
**octave 索引序**：列表索引 `j` → `level = firstOctave + (len-1-j)`，输入因子 `2^level`，振幅因子 `2^(len-1-j) × 2^(len-1)/(2^len-1)`；`NormalNoise` 两套（seed, seed+1），第一套输入 ×1.0181486317141026，输出 ×`1/(6×mean|amp|)`。
**缓存**：模块级 `Map`，key = `seed|firstOctave|amplitudes.join(',')`。

- [ ] **Step 4: 注册并跑测试**

`src/tests/index.html` 加 `import './test-et-noise.js';`；`tools/test-tiers.mjs` 的 Node 可跑清单加 `'test-et-noise.js'`。
Run: `npm run check && node tools/run-unit-node.mjs --only=test-et-noise.js`
Expected: check exit 0（测试注册/分档双向钉住）；单测 PASS

- [ ] **Step 5: 负向验证**

用 `edit` 把 `level` 改成 `firstOctave + j`（索引序写反），`grep` 读回确认注入落地，重跑 → 值域用例必须 **真 FAIL**；用 `cp` 副本还原（**不用 git checkout**）。

- [ ] **Step 6: Commit**

```bash
git add src/gen/et-noise.js src/tests/test-et-noise.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(gen): ET 口径 Perlin 噪声原语（MC octave 索引序 + seed 缓存）"
```

---

### Task 2: ET 样条与高度场

**Files:**
- Create: `src/gen/et-spline.js`, `src/gen/et-terrain.js`
- Test: `src/tests/test-et-terrain.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 1 的 `makeNormalNoise`
- Produces:
  - `splineAt(points: {location:number,derivative:number,value:number}[], c: number) => number`
  - `etOffset(x: number, z: number, seed: number) => number`（ET 原生坐标）
  - `etRawY(x: number, z: number, seed: number) => number`（闭式解高度，sea 63 口径）
  - `etContinents(x: number, z: number, seed: number) => number`
  - `etAnchor(seed: number) => number`（全局 p38，per seed 缓存）

- [ ] **Step 1: 写失败测试**

`src/tests/test-et-terrain.js`：
- `样条端点按 derivative 线性外插`：`splineAt([{location:0,derivative:2,value:5}], -3) === -1`（**不是 clamp 到 5**）
- `etRawY 值域`：seed 12345，±1200 步长 7，断言 `p99-p1 > 200`（实测 286.8）
- `etContinents 值域`：断言 `min >= -1.25 && max <= 1.0`（实测 [−1.2, 0.911]）
- `etAnchor 稳定性`：10 seed 的 anchor 全部落在 `[100, 120]`（实测 104.6~113.1）
- `同 seed 逐位可复现`：`etRawY` 两次调用 `===`

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-et-terrain.js`
Expected: FAIL

- [ ] **Step 3: 实现两个模块**

`et-spline.js`：Hermite 三次；端点外插 `value + derivative*(c-location)`；段内标准 Hermite。
`et-terrain.js`：把 `offset` 的 DF 链写成闭包（参考 `tools/epic-terrain-probe.mjs` 的 `buildWorld`，但**只保留 offset 子树需要的 7 个噪声原语**，不搬洞穴/3D 项）。噪声参数从 spec §1.4 抄常量。
闭式解：`slope = -3/576`；`etRawY = -64 + (-etOffset - 1.5)/slope`。
`etAnchor`：ET 原生坐标 ±4000 步长 23 取 p38，`Map` 缓存。
**成本门**：本步结束打印 `etOffset` 单价与 `etAnchor` 首次耗时（spec §10 未核项 1）。若 `etAnchor` > 200ms，改步长 47 并重测 anchor 稳定性用例。

- [ ] **Step 4: 注册并跑测试**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-et-terrain.js`
Expected: PASS

- [ ] **Step 5: 负向验证**

把端点外插改成 `return points[0].value`（clamp），重跑 → 外插用例真 FAIL；`cp` 还原。

- [ ] **Step 6: Commit**

```bash
git add src/gen/et-spline.js src/gen/et-terrain.js src/tests/test-et-terrain.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(gen): ET 样条与 offset 高度场闭式解"
```

---

### Task 3: 飞地选址（四道门）

**Files:**
- Create: `src/gen/structures/enclave-config.js`, `src/gen/structures/enclave-zone.js`
- Modify: `src/gen/structures/shallow-water-tarns.js:433`（给 `circleRectGap` 加 `export`，复用而非重写）
- Test: `src/tests/test-enclave-zone.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 2 的 `etContinents` / `etRawY` / `etAnchor`；既有 `getCityBoundsForSeed` / `computeArenaAnchor` / `computeBurningArenaAnchor` / `computeRuinedCitadelAnchor` / `computeJungleFortressAnchor` / `computeShallowTarnAnchor`
- Produces:
  - `isEnclaveZone(regionX: number, regionZ: number, seed: number) => boolean`
  - `computeEnclaveZone(seed: number) => {cx:number, cz:number, radius:number, innerRadius:number, anchor:number} | null`
  - `inEnclaveRadius(wx: number, wz: number, zone: object) => boolean`

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-zone.js`：
- `10 seed 全部有解`：对 seed 清单每个 `computeEnclaveZone(seed) !== null`
- `距 City 门`：`hypot(cx,cz) >= 1200`
- `避唯一地标门`：与 6 个矩形（City + 5 地标）的 `circleRectGap(cx,cz,300,b) > 0`
- `形态门`：`etContinents(cx/3, cz/3, seed)` ∈ `[−0.18, 0.3)`
- `落差门（防滑落回平地）`：圆内 step=8 采样重标高度，`p99-p1 >= 20`
- `同 seed 逐位可复现`：两次 `computeEnclaveZone` 的 JSON 相同
- `isEnclaveZone 与 computeEnclaveZone 同源`：对圆心所在 region 及邻域，`isEnclaveZone` 为真 ⟺ 该 region 的 AABB 与飞地圆相交

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-zone.js`
Expected: FAIL

- [ ] **Step 3: 实现**

`enclave-config.js`：spec §4 全部常量，`ENCLAVE_FLOOR_Y` 从 `SEA_Y` 派生（**不写字面量 −3**）。
`enclave-zone.js`：`candidateCenters` 照 `shallow-water-tarns.js` 手法；四道门顺序 = 距City → 避地标 → 形态 → 落差（**廉价门在前**）；per-seed `Map` 缓存。
`circleRectGap` 在 `shallow-water-tarns.js:433` **当前未导出** ⇒ 本 Task 先给它加 `export`，再在 `enclave-zone.js` import 复用（**不得写第二份**，红线 1）。这会改动一个既有文件，Step 5 的既有单测必须覆盖它。

- [ ] **Step 4: 注册并跑测试**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-enclave-zone.js,test-shallow-water-tarns.js`
Expected: PASS（后者覆盖 `circleRectGap` 的导出改动）

- [ ] **Step 5: 负向验证（两次注入）**

① 去掉落差门 → `落差门` 用例真 FAIL（且打印的落差应掉到 6 左右，证明门有效）；
② 把形态门区间改成 `[-1.05, -0.18)`（常量支）→ 落差门用例真 FAIL。
两次都用 `edit` 注入 + `grep` 读回 + `cp` 还原。

- [ ] **Step 6: Commit**

```bash
git add src/gen/structures/enclave-config.js src/gen/structures/enclave-zone.js src/gen/structures/shallow-water-tarns.js src/tests/test-enclave-zone.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(gen): 山地飞地选址四道门（含落差门防滑落回平地）"
```

---

### Task 4: 飞地高度场与台阶入海

**Files:**
- Create: `src/gen/structures/enclave-terrain.js`
- Test: `src/tests/test-enclave-terrain.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 2 的 `etRawY`；Task 3 的 `computeEnclaveZone` / `inEnclaveRadius`；既有 `nativeHeightOf`
- Produces:
  - `enclaveSurfaceY(wx: number, wz: number, seed: number, zone: object) => number`
  - `enclaveSurfaceBlock(wx: number, wz: number, seed: number, zone: object) => string`
  - `fillEnclave(column, seed, registry, zone) => void`

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-terrain.js`：
- `飞地外逐格等于 nativeHeightOf`：10 seed，圆心外 R+1..R+40 环带 step=1，`enclaveSurfaceY === nativeHeightOf`
- `内部落差 >= 20`：圆内 step=2，`p99-p1 >= 20`
- `内部陡坎记录值`：断言 `>=3格占比` 落在 `[3%, 8%]`（实测 5.080%；**这是记录用户批准的代价，不是红线** —— 若掉到 0.5% 说明滑回平地，用例要 FAIL）
- **`台阶只算水上相邻对`**：边界带 `R-24..R+4`，**只统计 `max(a,b) >= SEA_Y` 的相邻对**，断言 `>=3格 <= 0.20%` 且 `max <= 11`（实测 0.138%/11）
- `水下侧不做台阶`：`hNat < SEA_Y` 的方位，圆内恒 `ENCLAVE_FLOOR_Y`
- `零新增水格在边界`：边界带内 `新高度<SEA_Y && 原高度>=SEA_Y` 的格数 === 0
- `地表分带`：`<SEA_Y → 'sand'`；`>=SEA_Y+24 → 'snow_grass'`

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-terrain.js`
Expected: FAIL

- [ ] **Step 3: 实现**

`enclaveSurfaceY` 按 spec §5.4 的分支表逐条写。平滑用半径 8 **均值**（照 `tarn-terrain.js` 的 `slopeNaturalHeight`，**不得用最小值、不得用本格高度**）。
`fillEnclave` 照 `fillTarnPlateau` 手法：写 `column.blocks`，不记 edits、不 bump version；地层复用 `fillColumn` 的 sand/end_stone/stone/bedrock 规则。

- [ ] **Step 4: 注册并跑测试**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-enclave-terrain.js`
Expected: PASS

- [ ] **Step 5: 负向验证（三次注入）**

① 平滑改成本格高度 → 台阶用例真 FAIL；
② 台阶终点改成 `ENCLAVE_FLOOR_Y` 而非 `SEA_Y` → 「零新增水格」用例真 FAIL；
③ 去掉 `hNat < SEA_Y` 分支（水下也做台阶）→ 「水下侧不做台阶」用例真 FAIL。
均 `edit` + `grep` 读回 + `cp` 还原。

- [ ] **Step 6: Commit**

```bash
git add src/gen/structures/enclave-terrain.js src/tests/test-enclave-terrain.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(gen): 飞地高度场与仅陆地侧台阶入海"
```

---

### Task 5: 压制循环地标（零回归）

**Files:**
- Modify: `src/gen/structures/structure-layout.js`（`computeRegionLayout` 内）
- Modify: `src/gen/structures/enclave-zone.js`（加 `snowLandSuppressedByEnclave`）
- Test: `src/tests/test-enclave-suppress.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 3 的 `isEnclaveZone` / `computeEnclaveZone`
- Produces: `snowLandSuppressedByEnclave(regionX:number, regionZ:number, seed:number) => boolean`；`computeRegionLayout` 返回值新增 `enclave` 字段

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-suppress.js`：
- `非飞地 region 逐字段不变`：取 10 seed × ±6 region 中**不含飞地**的，`computeRegionLayout` 的 JSON 与「忽略 enclave 字段后」的 HEAD 快照相同（快照在 Task 5 开始前用 `git show HEAD:src/...` 生成到 `/tmp`，**不提交**）
- `飞地 region 的循环地标为 null`：`pyramid`/`frozenMountain`/`island`/`plainLand`/`giantPyramid` 全 null
- `snowLand 不置 null`：飞地 region 的 `snowLand` 仍是对象且有 `.cx`（**防 TypeError**）
- `snowLandSuppressedByEnclave 为真`：飞地圆心所在 region
- `azaleaTrees 只剔圆内`：飞地 region 的 `azaleaTrees` 长度 > 0（圆外候选保留）

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-suppress.js`
Expected: FAIL

- [ ] **Step 3: 实现**

`structure-layout.js`：在 `tarn` 判定之后加 `const enclave = isEnclaveZone(regionX, regionZ, seed) ? computeEnclaveZone(seed) : null;`
压制写法一律 `(tarn || enclave) ? null : <原表达式>` —— **保留原表达式求值位置与顺序**。
`azaleaTrees` 传 `enclave` 作第三个抑制参（照它现有的 `tarn` 参手法，只剔圆内）。
返回对象加 `enclave`。

- [ ] **Step 4: 注册并跑测试**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-enclave-suppress.js`
Expected: PASS

- [ ] **Step 5: 跑既有消费方单测**

Run: `node tools/run-unit-node.mjs --only=test-structure-layout.js,test-tarn-zone.js,test-shallow-water-tarns.js,test-landmarks.js`
Expected: 全部 PASS（若有红，**停下来报告，不擅自改断言**）

- [ ] **Step 6: Commit**

```bash
git add src/gen/structures/structure-layout.js src/gen/structures/enclave-zone.js src/tests/test-enclave-suppress.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(gen): 飞地压制循环地标（snowLand 走跳过门，零回归）"
```

---

### Task 6: apply 层序与植被跳过

**Files:**
- Modify: `src/gen/structures/apply.js`（新增阶段 2.46；`pointContext` 加 enclave 分支；阶段 1 加 snowLand 跳过门）
- Test: `src/tests/test-enclave-gen.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 4 的 `fillEnclave` / `enclaveSurfaceY`；Task 5 的 `layout.enclave` / `snowLandSuppressedByEnclave`
- Produces: `pointContext` 新增 `{kind:'enclave', enclave}` 返回值

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-gen.js`（走真实 GEN：`fillColumn → carveCaves → applyStructuresToColumn`）：
- `飞地内方块顶格 == enclaveSurfaceY`：圆心附近 20 个 column 逐格
- `飞地内无 SWAMP 植被`：圆内不得出现 `swamp_grass` / `swamp_water` / 沼泽树
- `飞地内无循环地标方块`：圆内不得出现金字塔/雪原/冰封山的特征方块
- `飞地外 column 逐格等于 HEAD`：取飞地外 20 个 column，与不含 enclave 的 GEN 结果逐字节相同
- `pointContext 返回 enclave`：圆内点

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-gen.js`
Expected: FAIL

- [ ] **Step 3: 实现**

`pointContext`：在 `shallowTarn` 分支之后加 enclave 分支（照 tarn 手法，返回 `{kind:'enclave', enclave}`）——**一个分支覆盖五个下游消费者**，不要为每处各写判据。
阶段 2.46：在 2.45 之后、2.4 之前，对 `layout.enclave` 非空的 column 调 `fillEnclave`。
阶段 1：`snowSuppressed[li]` 的计算并入 `snowLandSuppressedByEnclave`。

- [ ] **Step 4: 注册并跑测试**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-enclave-gen.js`
Expected: PASS

- [ ] **Step 5: 跑地形口径消费方**

Run: `node tools/run-unit-node.mjs --only=test-terrain-height-parity.js,test-vegetation.js,test-tarn-terrain.js`
Expected: PASS（红则停下报告）

- [ ] **Step 6: Commit**

```bash
git add src/gen/structures/apply.js src/tests/test-enclave-gen.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(gen): 飞地 apply 阶段 2.46 与植被跳过门"
```

---

### Task 7: 水面遮罩与存档

**Files:**
- Modify: `src/render/ocean-mask.js`（加 `inEnclaveCircle`）, `src/render/ocean.js`（加 `uEnclaveCircle` + `setEnclaveCircle`）, `src/core/game.js`（接线）
- Modify: `src/save/persistence.js`（saveMeta 带 enclave）, `src/save/progress-codec.js`（PROGRESS_VERSION 2）
- Test: `src/tests/test-enclave-mask.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 3 的 `computeEnclaveZone` / `inEnclaveRadius`
- Produces: `inEnclaveCircle(x:number, z:number, enclave:{cx,cz,radius}|null, margin?:number) => boolean`；`ocean.setEnclaveCircle(e)`；`PROGRESS_VERSION = 2`

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-mask.js`：
- `圆内强制渲`：`inEnclaveCircle(cx, cz, e) === true`
- `圆外不门控`：`inEnclaveCircle(cx+R+10, cz, e) === false`
- `null 哨兵不误伤`：`inEnclaveCircle(0,0,null) === false`
- `CPU 与 GPU 常量同源`：断言 `ocean.js` 读的半径来自 `ENCLAVE_RADIUS`（不写字面量）
- `旧包默认无飞地`：`decodeProgress({version:1, ...})` 成功且不含 enclave 字段
- `飞地外 edits 不漂移`：构造 10 个飞地外的 edit 坐标，编码→解码后逐格相同

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-mask.js`
Expected: FAIL

- [ ] **Step 3: 实现**

`ocean-mask.js` 加 `inEnclaveCircle`（照 `inLakeCircle` 逐字同构）。
`ocean.js` 加 `uEnclaveCircle = uniform(new THREE.Vector4(0,0,0,0))`，在 `oceanMask` 的 `max(...)` 里并上 `select(inEnclave, 1.0, 0.0)`（**照 inLake 的位置：在 mix 之后合并**，否则会被距离淡出压掉）。
`progress-codec.js`：`PROGRESS_VERSION = 2`；解码 version 1 时不注入 enclave。

- [ ] **Step 4: 注册并跑测试**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-enclave-mask.js`
Expected: PASS

- [ ] **Step 5: 跑存档与遮罩消费方**

Run: `node tools/run-unit-node.mjs --only=test-ocean-mask.js,test-progress.js,test-load-progress.js`
Expected: PASS（实际文件名：`test-progress.js` / `test-load-progress.js`）

- [ ] **Step 6: Commit**

```bash
git add src/render/ocean-mask.js src/render/ocean.js src/core/game.js src/save/persistence.js src/save/progress-codec.js src/tests/test-enclave-mask.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat: 飞地水面遮罩复用湖圆门控 + 存档版本 2"
```

---

### Task 8: 瞬移「山地」按钮（第二行）

**Files:**
- Modify: `src/gen/structures/enclave-zone.js`（加 `enclaveTeleportPoint`）
- Modify: `src/core/game.js`（加 `teleportToMountain`）
- Modify: `src/ui/settings-panel.js`（`TELEPORT_MOUNTAIN_LABEL` + `_rowTeleport2` + reason 映射）
- Test: `src/tests/test-enclave-teleport.js`, `tests/enclave-teleport.spec.mjs`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`, `src/tests/test-ui.js`（钉文案）

**Interfaces:**
- Consumes: Task 3 的 `computeEnclaveZone`；Task 4 的 `enclaveSurfaceY`
- Produces: `enclaveTeleportPoint(seed:number) => {x:number,y:number,z:number}|null`；`Game.teleportToMountain() => {ok:true,kind:'mountain',x,y,z}|{ok:false,reason:'no-mountain'}`；`TELEPORT_MOUNTAIN_LABEL = '山地'`

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-teleport.js`：
- `落点 y 与地形同源`：`p.y === enclaveSurfaceY(p.x, p.z, seed, zone) + 1`（**Review Focus 5**）
- `落点干燥`：`enclaveSurfaceY(p.x,p.z,...) >= SEA_Y`
- `落点在飞地内`：`inEnclaveRadius(p.x, p.z, zone)`
- `10 seed 全部有落点`
- `无飞地时返回 null`

`src/tests/test-ui.js` 追加：`assertEqual(TELEPORT_MOUNTAIN_LABEL, '山地')`

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-teleport.js`
Expected: FAIL

- [ ] **Step 3: 实现三处接线**

`enclaveTeleportPoint`：从圆心朝 City 方向的方位开始，在 `R-8` 半径上扫方位取第一个干燥点（照 `game.js` 的 `teleportToShallowTarn` 内联扫方位手法，那份注释记着「死钉正西会落在水下坡」）；y 用 `enclaveSurfaceY + 1`。
`game.js`：`teleportToMountain()` 照 `teleportToJungleFortress`（`game.js:3030`）逐条同构，reason `'no-mountain'`。
`settings-panel.js`：导出 `TELEPORT_MOUNTAIN_LABEL='山地'`；新增 `_rowTeleport2()`（`class="mc-item mc-teleport mc-teleport2"`，**标题留空**，只含 `btn-teleport-mountain`）；在 `left.appendChild(this._rowTeleport())` 之后 append；`_teleportMessage` 加 `case 'mountain'`，reason 表加 `case 'no-mountain': '这个世界里没有山地'`。

- [ ] **Step 4: 注册并跑单测**

Run: `npm run check && node tools/run-unit-node.mjs --only=test-enclave-teleport.js,test-ui.js`
Expected: PASS

- [ ] **Step 5: 写 Playwright spec**

`tests/enclave-teleport.spec.mjs`（照 `tests/teleport.spec.mjs` 结构）：
- 点 `#btn-teleport-mountain` → toast 含「已瞬移到山地」→ 玩家坐标落在飞地内
- **面板无纵向滚动条**：`document.querySelector('#settings-modal').scrollHeight <= clientHeight`（**Review Focus 6**）
- **第二行不与第一行同行**：`btn-teleport-mountain.offsetTop > btn-teleport-jungle-fortress.offsetTop`
- **按钮文案不折行**：`btn.getClientRects().length === 1`（既有注释：`scrollWidth<=clientWidth` 对折行零判别力）

- [ ] **Step 6: 跑 spec**

Run: `npx playwright test tests/enclave-teleport.spec.mjs tests/teleport.spec.mjs`
Expected: PASS（`teleport.spec` 若因面板高度红，**停下报告**，不擅自改冻结断言）

- [ ] **Step 7: Commit**

```bash
git add src/gen/structures/enclave-zone.js src/core/game.js src/ui/settings-panel.js src/tests/test-enclave-teleport.js src/tests/test-ui.js tests/enclave-teleport.spec.mjs src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(ui): 瞬移第二行新增「山地」按钮"
```

---

### Task 9: 小地图与收尾门禁

**Files:**
- Modify: `src/ui/minimap-regions.js`（加 ENCLAVE 色块）
- Modify: `docs/roadmap.md`（版本行）, `docs/pitfalls.md`（新增节）
- Test: `src/tests/test-enclave-minimap.js`

**Interfaces:**
- Consumes: Task 3 的 `isEnclaveZone` / `computeEnclaveZone` / `ENCLAVE_RADIUS`
- Produces: `MINIMAP_KINDS` 新增 `'ENCLAVE'`

- [ ] **Step 1: 写失败测试**

`src/tests/test-enclave-minimap.js`：圆内采样点返回 `'ENCLAVE'`；圆外返回值与 HEAD 相同；色值存在且不与 `WATER` 撞色。

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-enclave-minimap.js`
Expected: FAIL

- [ ] **Step 3: 实现小地图**

照 `TARN` 的 `regionRange` + `isEnclaveZone` 手法；判据走唯一权威，不另写半径。

- [ ] **Step 4: 跑最小充分集**

```bash
npm run check
node tools/run-unit-node.mjs --only=test-et-noise.js,test-et-terrain.js,test-enclave-zone.js,test-enclave-terrain.js,test-enclave-suppress.js,test-enclave-gen.js,test-enclave-mask.js,test-enclave-teleport.js,test-enclave-minimap.js,test-ui.js
npx playwright test tests/enclave-teleport.spec.mjs tests/teleport.spec.mjs tests/structure-gen.spec.mjs tests/worker-gen.spec.mjs tests/render-terrain.spec.mjs
```
Expected: 全部 PASS

- [ ] **Step 5: 热路径门禁**

Run: `npm run bench -- --check`
Expected: exit 0（碰 gen 热路径故必跑）。若 `genP95` 越线，**先做交替对照定性**（MOD/BASE 各 3 轮交错），确认非本改动引入再报告；**不改阈值**。
⚠️ 跑完确认 `docs/m3-baseline.*` **未被改写**（`git status`）。

- [ ] **Step 6: Tier 4 像素实测**

一次性探针 `tests/tmp-enclave-pixel.spec.mjs`（gitignore，不提交，`MC_ALLOW_TMP=1` 单跑）：
飞地内水面有波纹（与飞地外海面同口径）、飞地外像素与 HEAD 逐位相同。
⚠️ 基线须冻五个动态源（玩家下落/海面/手臂/昼夜/viewBob+stepLift）。

- [ ] **Step 7: 文档**

`docs/roadmap.md` 加版本行（含实测数字与用户裁定 A）；`docs/pitfalls.md` 新增「山地飞地」节，记本轮六条测量坑（单 seed 选档 / 均值掩盖零 / 豁免未过滤 / 改门未重测 / 常量支平地 / 水下算进水上）。

- [ ] **Step 8: Commit**

```bash
git add src/ui/minimap-regions.js src/tests/test-enclave-minimap.js src/tests/index.html tools/test-tiers.mjs docs/roadmap.md docs/pitfalls.md
git commit -m "feat(ui): 小地图山地飞地色块 + 文档与坑目录"
```

---

## 自查（写完计划后跑的清单）

**1. Spec 覆盖**：§4 常量→Task 3；§5.2 六模块→Task 1/2/3/4；§5.3 选址→Task 3；§5.4 高度与地表→Task 4；§5.5 压制→Task 5；§5.6 层序→Task 6；§5.7 遮罩→Task 7；§5.8 存档→Task 7；§6 UI→Task 8；§7 小地图→Task 9；§8 验证→各 Task Step + Task 9。**无缺口**。

**2. Step 扫描**：每步一个动作 + 可检结果；算法块只出现在「签名与测试定不下来」处（octave 索引序、台阶分支表）。**无 TBD / 无「适当处理」类空话**。

**3. 类型一致性**：`computeEnclaveZone` 返回 `{cx,cz,radius,innerRadius,anchor}` 在 Task 4/6/7/8 一致；`enclaveSurfaceY(wx,wz,seed,zone)` 四参在 Task 4/8 一致；`inEnclaveRadius(wx,wz,zone)` 三参在 Task 4/8 一致；`inEnclaveCircle(x,z,e,margin)` 与既有 `inLakeCircle` 同形。

**4. Review Focus**：7 条全部有归属用例（1→T3/T4/T6；2→T1；3→T3；4→T4；5→T8；6→T8；7→T6）。

**5. 比例**：计划 ~330 行 vs spec ~230 行，代码块仅在算法与命令处。**不是程序抄本**。

## 未核项（实施期必须补测，spec §10）

1. 选址成本（Task 3 Step 3 打印）
2. 飞地内新增水格占比（Task 4 补一条用例）
3. 台阶带与内部的接缝（Task 4 Step 1 的边界带已含 `inner`，但需单独打印最大跳）
4. 面板滚动条（Task 8 Step 5）
5. 旧存档漂移（Task 7 Step 1）
6. ET 解释器保真度（Task 1/2 的 TDD 即为此）
7. `shift_x/shift_z` 近似实现（Task 2 注释注明来源与偏差）