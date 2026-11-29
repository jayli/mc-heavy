# 批次一：native_ biome 地形 + 20 个原版方块 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 mc-heavy 增加 4 个 `native_` 前缀的原版 biome（雪原/针叶林/桦木林/山地）与 20 个原版方块，全部进背包，且不改动既有 5 档 biome 的高度与判定。

**Architecture:** 新增独立 Perlin 斑块场只驱动「后置细分」——既有 `getBiome` / `generateHeight` 逐位不变，新逻辑在其结果之上借地。方块走末尾追加 + 离线烘焙（从上游 MineJS 的程序化绘制代码转 PNG），树叶复用既有 13 种。

**Tech Stack:** Node v26 / 原生 ESM / three r185.1 WebGPU（本批次不碰渲染代码）/ pngjs 烘焙 / 浏览器内单测 + Playwright

**Spec:** 本文档自带设计（brainstorming 会话结论已并入 §Global Constraints 与 §实测基线）。上游 `~/ttt/mc/Minecraft-by-fable-5`（MineJS，MIT）。

---

## Global Constraints

以下是项目级硬约束，**每个 Task 的要求都隐含包含本节**。

- **红线 1**：同一事实只有一份权威。新 biome 判定只在 `src/gen/native-biome.js`，禁止第二处写字面量。
- **红线 2**：世界由 seed 确定性生成，存档只存 edits diff。**禁止 `Math.random()` 进生成路径**，用 `seededRandom` 或 seed 派生 Perlin。
- **红线 8**：`voxel/gen/mesh/workers/entities` 属 Worker 同构层，**不得 import three、不得自建 Worker**。
- **末尾追加方块不得清档**：新方块只能追加到 `BLOCKS` 数组末尾，`fingerprintOfPrefix(159)` 必须仍等于旧全量指纹。
- **冻结门（不符时停下报告，不擅自放宽）**：
  - 纯地形 GEN `p95 < 8ms`（`src/tests/test-worker-gen.html`）
  - 含结构 GEN `p95 < 10ms`（`src/tests/test-structure-gen.html`）
  - 三通道 `gpuVertexBytes < 200 MiB`（`tests/m3-fullscene.spec.mjs:98`）
  - 编辑快路径 `< 2ms`
- **资源路径只能走 `resourceUrl()`**，禁止 `'/assets/` 站点根绝对路径。
- **烘焙 = 数据格式转换**，不产生新美术资源。改了烘焙输入必须重跑对应命令 + `atlas` + `icons`。
- **测试最小充分集**：`npm run check` 每次跑；`npm run test:unit` 改纯函数/数据模型时跑；只跑消费本改动的 spec。**不跑 `npm test`**（本批次不是全局基础设施改动）。
- **负向验证是必需环节**：注入缺陷后断言必须真 FAIL；注入用 `edit` 不用 `sed`，注入后读回源码确认落地，还原用 `cp` 副本**不用 `git checkout`**。
- **时间基准 `performance.now()`**，禁止 `Date.now()`。
- 测试命令**不要接管道**（`| tail` 会把退出码换成管道末端工具的）。

### 用户裁决（不可自行推翻）

| 裁决 | 内容 |
|---|---|
| 山地抬升 | **+16 格**（不是 +30） |
| 树叶 | **复用既有 `leaves` / `giant_birch_leaves` / `giant_spruce_leaves`**，只新增树干与木板。这是对「缺失方块要真烘焙」裁定的**明确例外**，仅限本批 |
| 方块深度 | **只做方块本体 + 进背包**。熔炉/工作台/耕地是装饰方块，小麦不生长、熔炉不能熔炼 |
| 光照驱动刷怪 | **不做** ⇒ 本批次**不碰 skylight 遮挡**（`computeSkylightColumn` 保持恒 15） |
| 命名 | 4 个新 biome 一律 `native_` 前缀 |
| 分批 | 本批只含 P0~P2；支撑检查与生物在批次二 |

### 实测基线（本计划的数字依据，全部 Node 直跑真实函数得出）

| 判据 | 现状 | 目标（+16） | 来源 |
|---|---|---|---|
| 高度 min/max/mean | −15 / 15 / 0.44 | −15 / **29** / 1.06 | 400×400 格步长 2 |
| 逐格落差 >1 占比 | 0.19% | **0.46%** | 同上 |
| 越界格（顶/底） | 0 / 0 | **0 / 0** | 同上 |
| house 12² span≤3 命中率 | 47.2% | **45.8%** | 600 确定性取样 |
| 竞技场 85² span≤4 命中率 | 0% | **0%（逐位不变）** | 同上 |
| 大竞技场 85² span≤5 命中率 | 1.8% | **1.8%（逐位不变）** | 同上 |
| GEN p95（交替对照 3 轮） | 0.926 / 0.640 / 0.684 ms | 1.067 / 0.781 / 0.820 ms（**+15.2 / +22.0 / +19.9%**） | 每轮 400 列 |
| 每列 opaque 顶点 | 12097 | **12273（+1.5%）** | 24 列真实 mesher |
| cutout 峰值 | 842400 / 2200000 = **38.3%** | 最激进密度 **41.1%**，**不触发扩容** | 289 列视域推算 |
| 三通道内存 | **193.83 MiB** | 不变（不扩容） | `memoryStats` 真实公式 |
| atlas tile | 178（3 行） | +约 48 → **4 行**，2048² 不换图 | 每行 64 tile |
| 方块数 | 159 | **179** | 20 新增 |
| 背包项 | 149 | **169**（容量 1000） | 派生集合 |

**biome 占比目标**（800×800 步长 4，seed 12345）：DESERT 29.8 / PLAINS 25.0 / FOREST 14.7 / **native_mountain 9.2** / **native_taiga 5.5** / AZALEA 5.2 / SWAMP 4.1 / **native_birch 4.1** / **native_snowy 2.4**。

**既有档保留率**：DESERT **100%** · SWAMP **100%** · AZALEA 83.5% · PLAINS 64.5% · FOREST 66.2%。

---

## Review Focus

以下五类输入/失效模式是设计隐含但单个 Task 的测试容易漏掉的，按咬人概率排序。每条都已在对应 Task 里落成测试。

1. **既有世界的高度逐位漂移** —— 玩家已有存档的 edits diff 是相对旧地形算的，`generateHeight` 改一个字节就会让所有既有建筑悬空或埋进土里。期望：既有 5 档 biome 的 `generateHeight` 返回值**逐位相等**。→ Task 1 Step 1 的 `assertEqual` 全量对照。
2. **sin/cos 可分离导致「假斑块」** —— 参数调得再花，只要基底是 `2sin(x·s)+2cos(z·s)`，等值线永远是直线条带，观感上「新地形是一条条的」。期望：混合差分 ∂²f/∂x∂z **非 0**。→ Task 1 Step 1 的斑块判据。
3. **新 biome 落进既有 else 分支导致光秃秃** —— `rollVegetation` 的兜底分支是 PLAINS 口径，新 biome 不加分支就会长成平原（用户明确否过「光秃秃的很奇怪」）。期望：4 档各有自己的植被分布，且**都不是空**。→ Task 6 Step 1。
4. **cutout 通道静默扩容破门** —— 扩容是离散 ×1.5 跳增且粘性不回缩，193.83 → 225.31 MiB 直接破 200 MiB 门，而所有数值判据在扩容前全绿。期望：新方块加入后 `gpuVertexBytes` 仍 < 200 MiB。→ Task 4 Step 5 + Task 7 Step 4。
5. **新方块无 `faces-data` 条目导致背包空槽** —— 注册了但没贴图映射，mesher 无面数据、图标烘不出，表现为背包里一个空格子（`calcite` 就是这个状态）。期望：20 个新方块**全部**有 `FACES_DATA` 条目且 tile 在 atlas 里存在。→ Task 4 Step 1。

---

## File Structure

| 文件 | 职责 |
|---|---|
| **Create** `src/gen/native-biome.js` | Perlin permutation（seed 派生，模块级缓存）+ fbm + `nativeBiomeOf()` 后置细分 + `nativeHeightOf()` 高度叠加。**唯一权威**，three-free |
| **Create** `src/tests/test-native-biome.js` | Task 1/2 的 Tier 1 单测 |
| **Modify** `src/gen/terrain.js` | `SURFACE_BY_BIOME` 加 4 档；`fillColumn` 改读 native 判定；`generateHeight` **签名与既有返回值不变** |
| **Modify** `src/gen/structures/vegetation.js` | `rollVegetation` 加 4 个 biome 分支 |
| **Modify** `src/voxel/blocks-data.js` | 末尾追加 20 项 |
| **Modify** `src/voxel/faces-data.js` | 20 项的 tile 映射 |
| **Modify** `src/mesh/mesher.js` | `TEMPLATES` 加 `torch` / `snow_layer` 两个新几何（ladder 复用 `vine`） |
| **Create** `tools/native-blocks-fingerprint.mjs` | 烘焙输入指纹 + 绘制参数常量（共享模块，`check:data` 与 bake 脚本共用） |
| **Create** `tools/bake-native-blocks.mjs` | 从上游绘制语义产 20 方块的 PNG + meta.json |
| **Modify** `tools/check-data.mjs` | 新增 `[native 方块]` 契约段 |
| **Modify** `tools/test-tiers.mjs` | 登记 `test-native-biome.js` |
| **Modify** `src/tests/index.html` | import 新测试 |
| **Modify** `src/tests/test-block-registry.js` `src/tests/test-bush-grass.js` | 159/155 硬断言 → 179，前缀基准改 159 |
| **Modify** `package.json` | 加 `nativeblocks` 脚本 |

---

## Task 1: Perlin 斑块场与后置细分（纯函数）

**Files:**
- Create: `src/gen/native-biome.js`
- Create: `src/tests/test-native-biome.js`
- Modify: `tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 与 `UNIT_LIGHT` 加 `'test-native-biome.js'`）
- Modify: `src/tests/index.html`（加 `import './test-native-biome.js';`）

**Interfaces:**
- Consumes: `getBiome(x, z, seed)` from `src/gen/noise.js`（返回值域 `'PLAINS'|'FOREST'|'DESERT'|'AZALEA'|'SWAMP'`）
- Produces:
  - `NATIVE_BIOME_PARAMS: Readonly<{PATCH_SCALE:number, KIND_SCALE:number, PATCH_HI:number, PATCH_LO:number, KIND_SNOW:number, KIND_TAIGA:number, MTN_GAIN:number, MTN_RAMP:number, SNOW_FACTOR:number, TAIGA_FACTOR:number, TAIGA_OFFSET:number}>`
  - `nativeBiomeOf(x: number, z: number, seed: number): string` — 返回既有 5 档之一或 4 个 `native_` 档之一
  - `nativePatchAt(x: number, z: number, seed: number): number` — 斑块场原始值（供测试与高度斜坡共用）
  - `isNativeBiome(biome: string): boolean`
  - `nativeHeightOf(x: number, z: number, seed: number): number` — 本 Task 先 stub 为 `return generateHeight(x,z,seed)`，Task 2 才实现叠加

- [ ] **Step 1: 写失败测试**

`src/tests/test-native-biome.js`。用既有 `runner.js` / `assert.js`（照 `test-terrain.js` 的 import 风格）。SEED = 12345。

四条断言，每条对应一个 Review Focus 项：

```js
// ① 既有 5 档的 generateHeight 逐位不变（Review Focus 1）
// 在 400×400 格步长 3 上，对每个 **nativeBiomeOf 仍返回既有档** 的格
// （即未被借地的格），断言 nativeHeightOf(x,z,SEED) === generateHeight(x,z,SEED)
// ⚠️ 判据必须筛 `nativeBiomeOf(...) === getBiome(...)` 而不是光筛 `getBiome`：
//    Task 2 接入高度后，PLAINS 里被借为 native_mountain 的格本就应该不等，
//    光筛 getBiome 会让这条断言在 Task 2 后假红。
// ② 斑块性：混合差分非 0（Review Focus 2）
// d=1，在 x,z ∈ [-400,400) 步长 17 上算
//   f(x+1,z+1) - f(x+1,z) - f(x,z+1) + f(x,z)，f = nativePatchAt
// 断言 meanAbs > 1e-5（实测真 Perlin 1.176e-4；sin/cos 恒 0）
// ③ DESERT / SWAMP 保留 100%
// 对每个 getBiome === 'DESERT'（或 'SWAMP'）的格，断言 nativeBiomeOf 返回同值
// ④ 4 个 native_ 档都出现且占比在标定区间
// 800×800 步长 4：mountain ∈ [7,11]%、taiga ∈ [4,7]%、birch ∈ [3,5]%、snowy ∈ [1.5,3.5]%
```

⚠️ 断言 ④ 的区间取自 §实测基线的实测值 ±20%，**不是猜的**。先跑一次打印实际占比再钉区间（项目铁律：断言前先在真实数据上跑一次打印实际值）。

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-native-biome.js`
Expected: FAIL —— `Cannot find module '../src/gen/native-biome.js'`

- [ ] **Step 3: 实现 `src/gen/native-biome.js`**

导出上面 Interfaces 列的四个符号 + `nativeHeightOf`（Task 2 才实现高度叠加，本 Task 先让它 `return generateHeight(x,z,seed)`）。

冻结常量（**实测标定，不得凭直觉改**）：

```js
export const NATIVE_BIOME_PARAMS = Object.freeze({
  PATCH_SCALE: 0.0055,   // 3 octave fbm
  KIND_SCALE: 0.0031,    // 2 octave fbm
  PATCH_HI: 0.16,        // 实测 p95=0.299，>0.16 占 19.5%
  PATCH_LO: -0.20,       // 实测 p5=-0.309，<-0.20 占 15.1%
  KIND_SNOW: -0.14,
  KIND_TAIGA: 0.06,
  MTN_GAIN: 16,          // 用户裁决：+16（不是 +30）
  MTN_RAMP: 0.18,
  SNOW_FACTOR: 0.94,
  TAIGA_FACTOR: 1.06,
  TAIGA_OFFSET: 1,
});
```

Perlin 实现要点（**唯一必须给算法的地方**，签名与测试定不了它）：

- permutation：256 项 Fisher-Yates，随机源用 LCG `s = (s*1103515245 + 12345) & 0x7fffffff`，种子 `seed ^ 0x5a17`（patch）/ `seed ^ 0x2c93`（kind）；扩成 512 项
- fade `t³(t(6t−15)+10)`；8 个二维梯度 `[[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]]`，按 `hash & 7` 取
- fbm：`oct` 层，振幅 `1 → ×0.5`，频率 `scale → ×2`，**除以振幅总和归一化**
- ⚠️ **permutation 必须按 seed 缓存**（`Map<seed, {patch, kind}>`），不得在每次调用里重建 —— 实测热路径重建会让 GEN p95 从 0.79ms 假涨到 2.645ms

细分逻辑（后置，`getBiome` 结果之上）：

```
base = getBiome(x, z, seed)
p = patch(x,z), k = kind(x,z)
若 base ∈ {PLAINS, FOREST}:
    p > PATCH_HI → k < KIND_SNOW ? native_snowy : k < KIND_TAIGA ? native_taiga : native_birch
    p < PATCH_LO → native_mountain
    否则 base
若 base === AZALEA 且 p > PATCH_HI 且 k < KIND_TAIGA → native_taiga
否则 base   // DESERT / SWAMP 完全不让地
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-native-biome.js`
Expected: PASS，4 例全绿

- [ ] **Step 5: 负向验证（两条，必须真 FAIL）**

先 `cp src/gen/native-biome.js /tmp/native-biome.bak.js`。

ⓐ 用 `edit` 把 `nativePatchAt` 的 fbm 换成 `noise(x,z,seed,0.0055)`（sin/cos 基底）→ 读回源码确认注入落地 → 跑测试，**断言 ② 必须 FAIL**（混合差分变 0）。
ⓑ 还原后，用 `edit` 把 DESERT 也纳入细分（删掉「DESERT/SWAMP 不让地」的早退）→ **断言 ③ 必须 FAIL**。

两次都用 `cp /tmp/native-biome.bak.js src/gen/native-biome.js` 还原，**不用 `git checkout`**。

- [ ] **Step 6: 登记测试并跑最小门**

`tools/test-tiers.mjs` 的两个数组加文件名；`src/tests/index.html` 加 import。

Run: `npm run check`
Expected: 通过（arch + data + lint，实测 5.4s）。`check:data` 会双向钉住分档清单，漏登记会红。

- [ ] **Step 7: Commit**

```bash
git add src/gen/native-biome.js src/tests/test-native-biome.js tools/test-tiers.mjs src/tests/index.html
git commit -m "feat: native_ biome 斑块场与后置细分（既有 biome 判定逐位不变）"
```

---

## Task 2: 高度叠加接入 fillColumn

**Files:**
- Modify: `src/gen/native-biome.js`（实现 `nativeHeightOf`）
- Modify: `src/gen/terrain.js`（`SURFACE_BY_BIOME` 加 4 档、`fillColumn` 改读 native）
- Modify: `src/tests/test-native-biome.js`（加高度与 GEN 预算断言）

**Interfaces:**
- Consumes: Task 1 的 `nativeBiomeOf` / `nativePatchAt` / `NATIVE_BIOME_PARAMS`
- Produces:
  - `nativeHeightOf(x: number, z: number, seed: number): number` — 既有档直调 `generateHeight`；`native_mountain` 叠加 `min(1, max(0, (PATCH_LO − patch) / MTN_RAMP)) * MTN_GAIN`；`native_snowy` 乘 `SNOW_FACTOR`；`native_taiga` 乘 `TAIGA_FACTOR` 加 `TAIGA_OFFSET`
  - `SURFACE_BY_BIOME` 新增 4 键：`native_snowy: ['snow_grass','dirt']` / `native_taiga: ['grass','dirt']` / `native_birch: ['grass','dirt']` / `native_mountain: ['stone','stone']`

- [ ] **Step 1: 写失败测试**

加进 `src/tests/test-native-biome.js`：

```js
// ① 高度分布命中实测标定（400×400 步长 2）
//    max === 29、min === -15、越界格数 === 0（上界 WORLD_MAX_Y-4，下界 WORLD_MIN_Y+2）
// ② 可走性：逐格落差 >1 占比 ∈ [0.35, 0.60]%（实测 0.46%）
// ③ 选址平整度门不退化：house 12² span<=3 命中率 ∈ [44, 49]%（实测 45.8%，现状 47.2%）
//    600 个确定性取样点：cx = (i*137)%1600-800, cz = (i*311)%1600-800
// ④ GEN 预算：400 列 fillColumn+carveCaves 的 p95 < 8ms
// ⑤ surfaceTypeOfBiome('native_snowy') === 'snow_grass'，四档都有映射
```

⚠️ 断言 ③ 的取样必须用**确定性坐标**（上面给的公式），不用 `Math.random` —— 否则每次跑的命中率不同，无法区分 flake 与真失败。

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-native-biome.js`
Expected: FAIL —— 断言 ① 的 max 仍是 15（`nativeHeightOf` 还没叠加）

- [ ] **Step 3: 实现高度叠加与地表接入**

`nativeHeightOf` 按 Interfaces 的公式实现。`src/gen/terrain.js`：
- `SURFACE_BY_BIOME` 加 4 键（值见 Interfaces）
- `fillColumn` 里把 `getBiome(wx,wz,seed)` 换成 `nativeBiomeOf(...)`、`generateHeight(wx,wz,seed)` 换成 `nativeHeightOf(...)`
- ⚠️ **`generateHeight` 与 `generateHeightForBiome` 本体一行不改** —— 它们是 40 个消费方的入口，改了就是 Review Focus 1

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-native-biome.js`
Expected: PASS

- [ ] **Step 5: 跑既有地形/洞穴/撒布单测（消费方回归）**

Run: `node tools/run-unit-node.mjs --only=test-terrain.js,test-caves.js,test-scatter.js,test-vegetation.js,test-landmarks.js`
Expected: PASS。若 `test-scatter` / `test-landmarks` 因选址分布变化而红，**停下报告实测值**，不擅自改断言（项目铁律：冻结数字不符时停下）。

- [ ] **Step 6: 负向验证**

`cp` 备份后，用 `edit` 把 `MTN_GAIN` 改成 30 → 断言 ① 的 `max === 29` **必须 FAIL**（实测 +30 给 43）。`cp` 还原。

- [ ] **Step 7: Commit**

```bash
git add src/gen/native-biome.js src/gen/terrain.js src/tests/test-native-biome.js
git commit -m "feat: native_ biome 高度叠加与地表映射（山地 +16，选址门不退化）"
```

---

## Task 3: 20 个方块的贴图烘焙

**Files:**
- Create: `tools/native-blocks-fingerprint.mjs`
- Create: `tools/bake-native-blocks.mjs`
- Modify: `package.json`（`"nativeblocks": "node tools/bake-native-blocks.mjs"`）

**Interfaces:**
- Consumes: 上游 `~/ttt/mc/Minecraft-by-fable-5/js/textures.js` 的 tile 绘制语义（**只提取参数与算法，不搬架构**）
- Produces:
  - `NATIVE_BLOCK_TEXTURES: ReadonlyArray<{name:string, out:string, kind:'box'|'cross'|'layer'|'torch', faces:string[]}>`
  - `NATIVE_BLOCKS_META: string`（`assets/textures/native_blocks.meta.json` 路径）
  - `nativeBlocksInputFingerprint(): {input:string}` — 输入指纹（绘制参数 + 上游源文件 sha256）
  - 产物：`assets/textures/native_*.png`（16×16）+ `native_blocks.meta.json`

- [ ] **Step 1: 写指纹共享模块**

`tools/native-blocks-fingerprint.mjs`。照 `tools/stone-bricks-fingerprint.mjs` 的结构：常量 + 纯函数 + 路径 helper，**bake 脚本与 `check:data` 共用同一份**（红线 1）。

20 个方块清单（**注意是 20 不是 18**：原 22 去掉 `leaves_birch` / `leaves_spruce` 两项）：

| 方块名 | kind | 贴图数 | 上游 tile 来源 |
|---|---|---|---|
| `native_torch` | torch | 1 | `torch` |
| `native_ladder` | cross | 1 | `ladder` |
| `native_furnace` | box | 3 | `furnace_top` / `furnace_side` / `furnace_front` |
| `native_furnace_lit` | box | 3 | 同上 + `furnace_lit`（front 换） |
| `native_crafting_table` | box | 3 | `table_top` / `table_side` / `table_front` |
| `native_farmland` | box | 2 | `farmland` / `dirt` |
| `native_wheat` | cross | 8 | `wheat_0..7` |
| `native_sapling_oak` | cross | 1 | `sapling_oak` |
| `native_sapling_birch` | cross | 1 | `sapling_birch` |
| `native_sapling_spruce` | cross | 1 | `sapling_spruce` |
| `native_gravel` | box | 1 | `gravel` |
| `native_sandstone` | box | 3 | `sandstone_top` / `sandstone` / `sandstone_bottom` |
| `native_pumpkin` | box | 3 | `pumpkin_top` / `pumpkin_side` / `pumpkin_face` |
| `native_jack_o_lantern` | box | 3 | 同上 + `pumpkin_lit` |
| `native_coal_ore` | box | 1 | `ore_coal` |
| `native_snow_layer` | layer | 1 | `snow` |
| `native_brown_mushroom` | cross | 1 | `mushroom_brown` |
| `native_log_spruce` | box | 2 | `log_spruce` / `log_spruce_top` |
| `native_planks_spruce` | box | 1 | `planks_spruce` |
| `native_planks_birch` | box | 1 | `planks_birch` |

- [ ] **Step 2: 写 bake 脚本**

`tools/bake-native-blocks.mjs`。用 `pngjs` 写 16×16 PNG。绘制算法从上游 `Painter` 提取：`noiseTile(pal, cells, jitter)` 是「cells×cells 随机格点双线性 + jitter → 按值取调色板」，`speckle(c, count)` 是随机撒点。

⚠️ **随机源必须 seed 派生**（上游用 `Util.mulberry32`），否则每次烘出不同像素、指纹永不相等。

meta.json 写 `{fingerprints:{input}, tiles:[{name,size,meanRgb,sha256}]}`。

- [ ] **Step 3: 跑烘焙并核对产物**

Run: `npm run nativeblocks`
Expected: stdout 报 20 项 / 约 40 张 PNG；`assets/textures/native_*.png` 存在

Run: `node -e "const m=require('./assets/textures/native_blocks.meta.json'); console.log(m.tiles.length, m.fingerprints.input.slice(0,12))"`
Expected: 打印 tile 数与指纹前 12 位

- [ ] **Step 4: 负向验证（指纹真能抓过期）**

用 `edit` 改 `native-blocks-fingerprint.mjs` 里任一绘制参数（如 gravel 的调色板一个色值）→ **不重跑烘焙** → 下一步的 `check:data` 必须报「产物已过期」。还原参数。

- [ ] **Step 5: Commit**

```bash
git add tools/native-blocks-fingerprint.mjs tools/bake-native-blocks.mjs package.json assets/textures/native_*.png assets/textures/native_blocks.meta.json
git commit -m "feat: 20 个 native_ 方块贴图烘焙（从上游绘制语义转 PNG）"
```

---

## Task 4: 方块注册 + 两个新几何 + 门禁

**Files:**
- Modify: `src/voxel/blocks-data.js`（末尾追加 20 项）
- Modify: `src/voxel/faces-data.js`（20 项 tile 映射）
- Modify: `src/mesh/mesher.js`（`TEMPLATES` 加 `torch` / `snow_layer`）
- Modify: `tools/check-data.mjs`（新增 `[native 方块]` 段）
- Modify: `src/tests/test-block-registry.js`（159 → 179，前缀基准 155 → 159）
- Modify: `src/tests/test-bush-grass.js`（`BLOCKS.length` 159 → 179）

**Interfaces:**
- Consumes: Task 3 的 `NATIVE_BLOCK_TEXTURES`（tile 名）
- Produces: 20 个方块名可被 `registry.idOf()` 解析；`geometryTable` 新增 `torch` / `snow_layer` 两个枚举值；`TEMPLATES.torch` / `TEMPLATES.snow_layer`

- [ ] **Step 1: 写失败测试**

加进 `src/tests/test-block-registry.js`：

```js
// ① 20 个新方块全部注册且 id 唯一（179 项）
// ② 前缀指纹保不清档：fingerprintOfPrefix(159) === 旧全量指纹
//    旧指纹从 test-block-registry.js 既有断言里取（mk(names.slice(0,159)).fingerprint()）
// ③ 每个新方块都有 FACES_DATA 条目（Review Focus 5：无条目 = 背包空槽）
// ④ 每个 FACES_DATA 引用的 tile 都在 atlas.json 的 tiles 里存在
// ⑤ 20 项全部不在 NON_PLACEABLE_ITEMS / HIDDEN_FROM_INVENTORY 里（进背包）
// ⑥ emissive：native_furnace_lit=13、native_jack_o_lantern=15、native_torch=14
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-block-registry.js`
Expected: FAIL —— `reg.count` 是 159 不是 179

- [ ] **Step 3: 追加方块声明与 tile 映射**

`src/voxel/blocks-data.js` **末尾**追加 20 项。通道归属（实测单价：box 孤立 24 顶点 / 实心堆内 9；cross 8；layer 24）：

- **opaque 通道**（12 项）：`native_furnace` / `native_furnace_lit` / `native_crafting_table` / `native_farmland` / `native_gravel` / `native_sandstone` / `native_pumpkin` / `native_jack_o_lantern` / `native_coal_ore` / `native_log_spruce` / `native_planks_spruce` / `native_planks_birch`
- **cutout 通道**（8 项）：`native_torch` / `native_ladder` / `native_wheat` / `native_sapling_oak` / `native_sapling_birch` / `native_sapling_spruce` / `native_brown_mushroom` / `native_snow_layer`
- ⚠️ **`native_snow_layer` 走 cutout 还是 opaque 要实测**：代理 `sand_slab` 实测走 **cutout**（24 顶点）。薄层若不透明可声明 `cullMode:'opaque'` + `opaque:false`（照 `chimney` 手法解耦），省 cutout 预算。**先按 opaque 试，实测顶点数后定**。
- 非 box 几何必须显式 `"opaque": false`（否则被误判占满整格去剔邻居面 —— `chimney` 踩过）
- `native_ladder` 用 `geometry:'vine'`（复用，实测 8 顶点）；`native_wheat` / `sapling` / `mushroom` 用 `geometry:'flower'`
- `solid`：torch/ladder/wheat/sapling/mushroom `false`；snow_layer `true` + `supportsPlayer:true`；其余 box `true`

**火把/梯子的 meta 朝向语义（批次二的支撑检查依赖它，必须在本 Task 钉死）**：

- `native_torch`：`orientationModes: 0`（不由玩家朝向派生）。meta 语义照上游：**0 = 立在地上，1..4 = 贴墙**，对应支撑墙方向 `[[1,0],[-1,0],[0,1],[0,-1]]`（+x, −x, +z, −z）。
- `native_ladder`：`orientationModes: 0`。meta `&3` 直接索引上面同一张方向表（0..3，**无「地上」档**）。
- 放置时写 meta 的路径在 `src/player/place-ray.js` / `orientation.js`；本 Task 只声明语义与渲染，**放置接线留给批次二 Task 1**（那里要按真实 mesher 实测 facing→orient 映射，项目铁律：不得从 MC 定义推）。
- ⚠️ 两者均 `opaque: false`（非 box 几何不得当邻居面剔除的遮挡依据）。

`src/mesh/mesher.js` 的 `TEMPLATES` 加两项：
- `torch`：细柱 4 侧面 + 顶面 = 5 quad = **20 顶点**（照上游 `mesher.js` 的 `case 'torch'`，x∈[7/16,9/16]、高 10/16）
- `snow_layer`：顶面 + 4 侧条 = **24 顶点**，高 **1/8**（上游 `sh = 0.125`）

- [ ] **Step 4: 跑测试 + 重烘图标**

Run: `node tools/run-unit-node.mjs --only=test-block-registry.js,test-bush-grass.js`
Expected: PASS

Run: `npm run atlas && npm run icons`
Expected: atlas tile 178 → 约 226（4 行，仍 2048²）；icons 报 169 项

- [ ] **Step 5: 加 check:data 契约段并跑门**

`tools/check-data.mjs` 加 `[native 方块]`：meta 存在 → 指纹匹配 → 20 张 PNG 存在 → 每张尺寸 16×16 → tile 已入 atlas。

Run: `npm run check`
Expected: 通过

- [ ] **Step 6: 负向验证（三条）**

`cp` 备份 `blocks-data.js` / `faces-data.js`。
ⓐ 用 `edit` 把某新方块插到数组**中间** → 断言 ② 前缀指纹 **必须 FAIL**。
ⓑ 还原后删掉某项的 `FACES_DATA` 条目 → 断言 ③ **必须 FAIL**。
ⓒ 还原后把 `native_torch` 加进 `HIDDEN_FROM_INVENTORY` → 断言 ⑤ **必须 FAIL**。
全部 `cp` 还原。

- [ ] **Step 7: Commit**

```bash
git add src/voxel/blocks-data.js src/voxel/faces-data.js src/mesh/mesher.js tools/check-data.mjs src/tests/test-block-registry.js src/tests/test-bush-grass.js assets/atlas.png assets/atlas.json assets/icons-atlas.png assets/icons.json
git commit -m "feat: 20 个 native_ 方块注册与 torch/snow_layer 几何（末尾追加不清档）"
```

---

## Task 5: 背包接入验证

**Files:**
- Modify: `src/tests/test-inventory.js`（加 native 项断言）
- Test: `tests/unit-fast.spec.mjs`（`test-inventory-ui.js` 需 DOM，不在 Node 白名单）

**Interfaces:**
- Consumes: Task 4 的 20 个方块名；`buildItemNames()` from `src/player/inventory.js`
- Produces: 无新接口（验证既有派生集合自动包含新方块）

- [ ] **Step 1: 写失败测试**

加进 `src/tests/test-inventory.js`：

```js
// ① buildItemNames() 长度 = 169（149 既有 + 20 新增）
// ② 20 个 native_ 名全部在集合里
// ③ 每个 native_ 项在 icons.json 的 inventory 档里有条目（否则背包空槽）
```

- [ ] **Step 2: 跑测试确认失败或通过**

Run: `node tools/run-unit-node.mjs --only=test-inventory.js`
Expected: 若 Task 4 已正确追加则 ① ② PASS；③ 若 icons 未重烘则 FAIL

⚠️ 本 Task 的「RED」可能不出现（派生集合自动包含）。这是**预期的** —— 派生集合的收益就是零代码改动。此时 Step 1 的断言是**回归护栏**而非 TDD 的 RED，在 commit message 里说明。

- [ ] **Step 3: 跑浏览器侧背包 UI 测试**

Run: `npx playwright test tests/unit-fast.spec.mjs`
Expected: PASS（`test-inventory-ui.js` 需 DOM，只能走这条）

- [ ] **Step 4: Commit**

```bash
git add src/tests/test-inventory.js
git commit -m "test: native_ 方块进背包的派生集合与图标契约"
```

---

## Task 6: 四档植被分支

**Files:**
- Modify: `src/gen/structures/vegetation.js`（`rollVegetation` 加 4 分支）
- Modify: `src/tests/test-vegetation.js`

**Interfaces:**
- Consumes: Task 1 的 `nativeBiomeOf`；Task 4 的 `native_sapling_*` / `native_log_spruce` / `native_planks_*`
- Produces: `rollVegetation(wx, wz, biome, seed)` 对 4 个 `native_` 档返回非空植被（形状与既有分支一致：`{tree?:{type,...}, plant?:string}`）

- [ ] **Step 1: 写失败测试**

加进 `src/tests/test-vegetation.js`：

```js
// ① 四档都不是空分布（Review Focus 3）：在 2000 个确定性取样点上，
//    每档返回 tree 或 plant 的比例 > 0（snowy 可以稀疏但不得为 0）
// ② native_taiga 的树用既有云杉叶（giant_spruce_leaves），不出现 native_leaves_*
// ③ native_birch 的树用既有桦木叶（giant_birch_leaves）
// ④ native_mountain 高海拔裸岩但仍有点状植被（不是全空）
// ⑤ 既有 5 档的 rollVegetation 返回值逐位不变（单变量对照）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-vegetation.js`
Expected: FAIL —— 断言 ① 的 snowy/taiga/mountain 落进 PLAINS 兜底分支，分布与 plains 相同而非各自口径

- [ ] **Step 3: 实现四个分支**

在 `rollVegetation` 的既有 `if (biome === ...)` 链里加 4 档，**放在 PLAINS 兜底之前**。密度按上游语义标定（森林 5~7 棵/列、雪原 0.3 棵/列、山地 0.4 棵/列），但**用 `seededRandom` 不用 `Math.random`**（红线 2）。

树种：taiga → 云杉造型 + `giant_spruce_leaves`；birch → 既有 `birchTree` + `giant_birch_leaves`；snowy → 稀疏云杉；mountain → 点状 `short_grass` + 少量 `native_sapling_spruce`。

⚠️ **既有 `seed + 15` / `seed + 16` 抽签顺序不得动**（`vegetation.js:200` 注释记着：删掉会让桦树占比从 8.5% 升到 10%）。新分支用**新的 salt**，不复用既有编号。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-vegetation.js,test-scatter.js`
Expected: PASS

- [ ] **Step 5: 负向验证**

`cp` 备份后，用 `edit` 删掉 `native_snowy` 分支 → 断言 ① **必须 FAIL**（落回 plains 兜底）。`cp` 还原。

- [ ] **Step 6: Commit**

```bash
git add src/gen/structures/vegetation.js src/tests/test-vegetation.js
git commit -m "feat: 四个 native_ biome 的植被分布（复用既有树叶）"
```

---

## Task 7: 容量与性能收尾门

**Files:**
- Modify: `src/tests/test-native-biome.js`（加容量断言）
- Test: `tests/m3-fullscene.spec.mjs`（既有容量门，不改断言）

**Interfaces:**
- Consumes: 全部前序 Task 的产物
- Produces: 无新接口（验收）

- [ ] **Step 1: 写容量断言**

加进 `src/tests/test-native-biome.js`：

```js
// ① 289 列视域下 cutout 峰值 < maxVerts（2,200,000）
//    实测目标：最激进密度 41.1%，不得触发扩容
// ② 三通道 gpuVertexBytes < 200 MiB（按 memoryStats 公式：V*24 + I*4）
//    实测现状 193.83 MiB，不扩容则不变
```

- [ ] **Step 2: 跑 Node 侧断言**

Run: `node tools/run-unit-node.mjs --only=test-native-biome.js`
Expected: PASS

- [ ] **Step 3: 跑消费方 spec（只跑 import 了被改模块的）**

Run: `npx playwright test tests/minimap.spec.mjs tests/teleport.spec.mjs tests/tarn-zone.spec.mjs`
Expected: PASS。这三个 spec 消费 `generateHeight`；其余 spec 用 grep 证明不 import 被改模块即可，不跑。

- [ ] **Step 4: 跑容量门与 GEN 门**

Run: `npx playwright test tests/m3-fullscene.spec.mjs`
Expected: PASS（`gpuVertexBytes < 200 MiB`）

Run: `npx playwright test tests/worker-gen.spec.mjs tests/structure-gen.spec.mjs`
Expected: PASS。这两个 spec 分别驱动 `src/tests/test-worker-gen.html`（`gen p95 < 8ms`）与 `test-structure-gen.html`（含结构 `< 10ms`）。
⚠️ **`tests/harness.spec.mjs` 不含这两个 fixture** —— 它只跑 `index.html` 注册的浏览器内单测，拿它当 GEN 门是静默失效。

Run: `npx playwright test tests/harness.spec.mjs`
Expected: PASS（整页浏览器内单测 0 失败，含新登记的 `test-native-biome.js`）

⚠️ **若任一冻结门红，停下报告实测值**，不放宽阈值（项目铁律）。

- [ ] **Step 5: 跑 bench 回归（碰了 gen 热路径）**

用 `run_in_background` 跑（约 5min，不要前台阻塞）：`npm run bench -- --check`
Expected: 退出码 0。`frameP95` 若因 vsync 量子化噪声报回退，用**交替对照**判定而非单次红绿，**不改阈值**。

⚠️ worktree 里跑 bench 必须核端口归属（`baseline.mjs` 端口写死 8081 且复用既有服务，exit 0 不是本改动的证据）。

- [ ] **Step 6: Tier 4 像素基线重标（若需要）**

新 biome 改了地表颜色 ⇒ 消费地表的像素 spec 基线会变。按用户既有裁定**重标实测值**，不放宽容差百分比。重标前先确认差异确实来自新 biome（单变量对照），不是别的缺陷。

- [ ] **Step 7: Commit**

```bash
git add src/tests/test-native-biome.js
git commit -m "test: native_ biome 容量与 GEN 预算收尾门"
```

---

## 批次一完成判据

- `npm run check` 通过
- `node tools/run-unit-node.mjs --only=test-native-biome.js,test-terrain.js,test-caves.js,test-block-registry.js,test-bush-grass.js,test-inventory.js,test-vegetation.js,test-scatter.js` 全绿
- `npx playwright test tests/unit-fast.spec.mjs tests/m3-fullscene.spec.mjs tests/harness.spec.mjs tests/worker-gen.spec.mjs tests/structure-gen.spec.mjs` 全绿
- `npm run bench -- --check` 退出码 0
- 游戏里能看到 4 个新 biome 斑块状交替、20 个新方块在背包里可选可放
- **所有负向验证都确认真 FAIL 过**（Task 1×2 / Task 2×1 / Task 3×1 / Task 4×3 / Task 6×1，共 8 条）

## 交给批次二的接口

批次二（支撑检查 + 被动生物 + 苦力怕）会消费：
- `nativeBiomeOf(x,z,seed)` — 判断生物群系（若生物分布要按 biome 分）
- `registry.idOf('native_torch')` / `'native_ladder'` / `'native_sapling_oak'` 等 — 支撑检查的方块判据
- `native_snowy` 等地表名 — 被动生物刷怪的「脚下是草/雪草」判据