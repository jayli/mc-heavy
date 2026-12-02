# Wilden Den 迁移实施计划（城南森林中心 · 逐列石墩整形）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 City 南方第一个森林斑块的中心生成一座 Wilden Den（9,238 格塔楼），逐列石墩整形做到零露空、零建筑被埋。

**Architecture:** 照丛林要塞（`jungle-fortress.js`）的三层分工：`wilden-den.js` 只做锚点发现的纯函数（斑块+中心）、`wilden-den-terrain.js` 做地表权威与石墩、`apply.js` 阶段 2.96 光栅化后补墩。两片 NBT 离线合体（jigsaw 实测偏移 `(0,5,0)`）烘成 palette+stride5 产物。新增 3 个方块（`mud` / `coarse_dirt` / `stripped_green_archwood_log`），全部 16×16 立方，零 mesher 改动。

**Tech Stack:** Node v26（烘焙 + 指纹）、原生 ES module（无构建）、three r185.1 WebGPU（渲染，本计划不改）、Playwright（E2E）、pngjs（像素）。

**Spec:** [`docs/superpowers/specs/2026-12-02-wilden-den-port-design.md`](../specs/2026-12-02-wilden-den-port-design.md)

## Global Constraints

- **红线 1**：数据只有一份权威。石墩/瞬移/植被/单测共用 `wildenDenSurfaceYAt`，不得第二份。
- **红线 2**：确定性。锚点 tie-break 用坐标字典序；跨机/跨 Worker 恒一致。
- **红线 8 / 10**：`src/gen/**` 是 Worker 同构层 —— **不得 import three、不得自建 Worker、不得 fetch**（`loadStructure` 是唯一例外入口）。
- **☠️ 不得 import `tools/*-fingerprint.mjs` 到 `src/**`**：它依赖 `node:fs`，浏览器/Worker 解析失败 ⇒ **游戏白屏**，`check:arch` 抓不到。运行期纯数据放 `wilden-den-data.js`。
- **不改地形公式**：`generateHeight` / `TERRAIN_HEIGHT_PARAMS` 逐位不变（spec G4）。
- **末尾追加方块**：`BLOCKS` 当前 **185** 个，新方块只能追加在末尾（`fingerprintOfPrefix` 保旧存档）。`air` 必须保持 index 0。
- **不改冻结阈值**：genP95 < 8ms（含结构 < 10ms）、容量 200 MiB 门。数字不符**停下报告**，不放宽断言。
- **测试最小充分集**：每 Task 只跑消费本改动的 spec + `npm run check`。**不跑 `npm test`**（AGENTS.md 硬规则）。
- **提交**：Conventional Commits，逐 Task 提交，**只 `git add` 本 Task 明确列出的路径**（工作树有另一会话的 `epic-terrain-*` 与 `render-world.js` 等改动，禁止 `git add -A`）。
- **临时探针**：`tests/tmp-*.spec.mjs`（已 gitignore），单跑需 `MC_ALLOW_TMP=1`，收尾即删。

## Review Focus

spec 蕴含但各 Task 的测试不直接覆盖、最可能咬到实玩用户的五类：

1. **`minecraft:grass` 被映射成草方块** ⇒ 140 格短草变实心土块，玩家踩上去被顶起。Task 2 的产物契约测试钉 `short_grass` 且 `solid:false`。
2. **中心退化成北缘** ⇒ 塔紧贴森林边、北侧空地（反目标 A1）。Task 4 用「更北的点也合法」反证 + 中心 z 冻结表钉住。
3. **树冠打穿塔顶** ⇒ 本仓 FOREST 巨树/杜鹃阶段在结构之后（反目标 A2）。Task 6 断言塔顶上方无树叶。
4. **瞬移悬空/埋土** ⇒ 用 baseY 而非地表权威（反目标 A4）。Task 7 断言落点 y == `wildenDenSurfaceYAt + 1`。
5. **墩写入后仍露空** ⇒ 判据落在墩写入**前**的世界里会误判；反之漏补则玩家看到悬空塔。Task 5 断言**写入后**逐列下方连续实心到地表。

---

### Task 1: 素材入库 + 三张贴图 + 三个方块声明

**Files:**
- Create: `assets/wilden-den/src/wilden_den_bottom.nbt`（从 Ars jar 解出，入库）
- Create: `assets/wilden-den/src/wilden_den_top.nbt`
- Create: `assets/textures/mud.png`、`assets/textures/coarse_dirt.png`、`assets/textures/stripped_green_archwood_log.png`、`assets/textures/stripped_green_archwood_log_top.png`
- Modify: `src/voxel/blocks-data.js`（末尾追加 3 行）
- Modify: `src/voxel/faces-data.js`（追加 3 条面映射）
- Test: `src/tests/test-wilden-den-blocks.js`
- Modify: `src/tests/index.html`（注册新单测）

**Interfaces:**
- Produces: 方块名 `mud` / `coarse_dirt` / `stripped_green_archwood_log`（`registry.idOf()` 可查）；`BLOCKS.length === 188`

- [ ] **Step 1: 素材入库**

从 jar 解出两片并入库（**指纹不得依赖仓库外文件**）：
```bash
mkdir -p assets/wilden-den/src
unzip -p /tmp/v7-probe/ars_nouveau-1.21.0-5.0.7-all.jar \
  data/ars_nouveau/structure/wilden_den_bottom.nbt > assets/wilden-den/src/wilden_den_bottom.nbt
unzip -p /tmp/v7-probe/ars_nouveau-1.21.0-5.0.7-all.jar \
  data/ars_nouveau/structure/wilden_den_top.nbt > assets/wilden-den/src/wilden_den_top.nbt
```
若 `/tmp/v7-probe` 不在，先 `node tools/valhelsia7-probe.mjs fetch`。

- [ ] **Step 2: 四张贴图入库**

`mud` / `coarse_dirt` 从 `~/jaylli/mc/minecraft-assets-1/data/1.21.5/blocks/` 复制（实测均 16×16）。
`stripped_green_archwood_log` 与 `stripped_green_archwood_log_top` 从 Ars jar 的
`assets/ars_nouveau/textures/block/` 解出（**端面用 `stripped_archwood_log_top.png` 改名为 `stripped_green_archwood_log_top.png`** —— jar 里没有 green 专属端面，实测只有 `archwood_log_top` 与 `stripped_archwood_log_top`）。
四张都是 16×16、无半透明。

- [ ] **Step 3: 写失败测试**

`src/tests/test-wilden-den-blocks.js`：
```js
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
// 三个新方块存在、是立方、不透明、末尾追加
for (const name of ['mud', 'coarse_dirt', 'stripped_green_archwood_log']) {
  const b = BLOCKS.find((x) => x.name === name);
  assert(b, `${name} 未声明`);
  assert(b.geometry === 'box', `${name} 必须是 box（立方 ⇒ axis 三向无观感差异）`);
  assert(b.cullMode === 'opaque' && b.solid === true, `${name} 必须实心不透明`);
  assert(BLOCKS.indexOf(b) >= 185, `${name} 必须末尾追加（旧存档不清）`);
  assert(FACES_DATA[name], `${name} 缺面映射`);
}
assert(BLOCKS.length === 188, `BLOCKS 应为 188，实际 ${BLOCKS.length}`);
assert(BLOCKS[0].name === 'air', 'air 必须保持 index 0');
// 原木六面：顶底用 _top，四侧用主图（同 birch_log 口径）
const f = FACES_DATA.stripped_green_archwood_log;
assert(f[2] === 'stripped_green_archwood_log_top' && f[3] === 'stripped_green_archwood_log_top',
  '原木顶/底面必须用端面贴图');
```

- [ ] **Step 4: 跑测试确认 FAIL**

浏览器打开 `/src/tests/index.html?only=light`，读 `window.__MC_TEST_RESULTS__`
（用例要 `suites.flatMap(s => s.tests)`）。
Expected: FAIL —— `mud 未声明`。

- [ ] **Step 5: 追加三个方块声明**

`src/voxel/blocks-data.js` 末尾追加（照 `birch_log` 那行）：
```js
{"name":"mud","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
{"name":"coarse_dirt","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
{"name":"stripped_green_archwood_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
```
☠️ **`orientationModes:0` 是刻意的**：本仓所有原木都是 `box`（立方），
`rotateOffset` 只绕 Y 转、4 朝向永远转不出 Y 轴（实测），而**立方在任何 axis 下观感相同**
⇒ 上游 565 格原木的 x/y/z 三向（44.4%/31.2%/24.4%）**无需朝向映射**。
不要为它新增 `orientationModes>4`（本仓当前**零个**这样的方块）。

`src/voxel/faces-data.js` 追加：
```js
mud: 'mud',
coarse_dirt: 'coarse_dirt',
stripped_green_archwood_log: ['stripped_green_archwood_log','stripped_green_archwood_log','stripped_green_archwood_log_top','stripped_green_archwood_log_top','stripped_green_archwood_log','stripped_green_archwood_log'],
```

- [ ] **Step 6: 重烘图集与图标**

```bash
npm run atlas && npm run icons
```
新增 textures 会重排 tile 坐标 ⇒ 两步都必跑（AGENTS.md 烘焙节）。

- [ ] **Step 7: 跑测试确认 PASS + 背包回归**

```bash
npm run check
npx playwright test tests/unit-fast.spec.mjs
```
Expected: check exit 0；`unit-fast` PASS（改方块数后必跑，`test-inventory-ui.js` 需 DOM）。
新方块默认进背包（既有约定）。

- [ ] **Step 8: 提交**

```bash
git add assets/wilden-den/src/wilden_den_bottom.nbt assets/wilden-den/src/wilden_den_top.nbt \
  assets/textures/mud.png assets/textures/coarse_dirt.png \
  assets/textures/stripped_green_archwood_log.png assets/textures/stripped_green_archwood_log_top.png \
  src/voxel/blocks-data.js src/voxel/faces-data.js \
  src/tests/test-wilden-den-blocks.js src/tests/index.html \
  assets/atlas.png assets/atlas.json assets/icons-atlas.png assets/icons.json
git commit -m "feat: 新增 mud/coarse_dirt/绿架构原木三个方块与贴图"
```

---

### Task 2: 烘焙脚本 + 指纹模块 + 产物契约

**Files:**
- Create: `tools/wilden-den-fingerprint.mjs`
- Create: `tools/bake-wilden-den.mjs`
- Create: `src/gen/structures/wilden-den-data.js`
- Create: `src/gen/structures/wilden-den-terrain.js`（本 Task 只放 `wildenDenGeometry` + `noteWildenDenData`）
- Create: `assets/structures/wilden_den.json` + `wilden_den.meta.json`（烘焙产物）
- Modify: `package.json`（加 `"wilden": "node tools/bake-wilden-den.mjs"`）
- Modify: `src/gen/structures/structure-json.js`（从 `WILDEN_DEN_VARIANTS` 派生映射）
- Test: `src/tests/test-wilden-den-contract.js`
- Modify: `src/tests/index.html`

**Interfaces:**
- Consumes: Task 1 的三个方块名
- Produces:
  - `WILDEN_DEN_VARIANTS = ['wildenDen']`（两侧同名同值）
  - `WILDEN_DEN_HALF_X = 19`、`WILDEN_DEN_HALF_Z = 20`、`WILDEN_DEN_HEIGHT = 25`、`WILDEN_DEN_FLOOR_ROW`（Step 3 定值）
  - `wildenDenInputFingerprint(): string`
  - `WILDEN_DEN_BLOCK_MAP`、`WILDEN_DEN_DROP`、`WILDEN_DEN_METRICS`
  - `loadStructure('wildenDen')` → `{blocks:[{x,y,z,type,direction}], floorRow}`
  - `wildenDenGeometry(data): {colMinNy: Map<string,number>, colMaxNy: Map<string,number>, solid: Set<string>, air: Set<string>}`
    —— **纯产物派生，不依赖 seed/锚点**，WeakMap 缓存。住在本 Task 建的
    `wilden-den-terrain.js`（先建文件只放这一个函数，Task 5 再往里加其余）。
    ☠️ **必须在 Task 4 之前就绪**：Task 4 的 baseY 公式要读 `colMinNy`。

- [ ] **Step 1: 写指纹模块**

`tools/wilden-den-fingerprint.mjs`，照 `jungle-fortress-fingerprint.mjs` 的导出面：
- `WILDEN_DEN_SOURCE_DIR = <root>/assets/wilden-den/src`
- `WILDEN_DEN_PIECES = ['wilden_den_bottom.nbt', 'wilden_den_top.nbt']`
- `WILDEN_DEN_ASSEMBLE = Object.freeze({ topOffset: [0, 5, 0], overwrite: 'top' })`
  —— ☠️ **偏移来自 jigsaw 实测**：bottom `(10,5,5) up_north` / top `(10,0,5) down_north`。
  **不要改成 [0,6,0]**（那会把共面层拆开，多出一层缝）。
- `WILDEN_DEN_BLOCK_MAP`：spec §3.4 的 18 条穷举表。☠️ **`'minecraft:grass': 'short_grass'`**
  （1.20.3+ 改名；映射成 `grass` 会把 140 格短草变实心土块）。
- `WILDEN_DEN_DROP`：`cave_vines_plant` / `tall_grass` / `hanging_roots` / `cave_vines` /
  `cobweb` / `spore_blossom` / `jigsaw` / `ritual_brazier`（8 种）
- `WILDEN_DEN_METRICS = Object.freeze({ cells: 8864, columns: 1113, height: 25 })`
- `wildenDenInputFingerprint()`：哈希两片 NBT 字节 + `BLOCK_MAP` + `DROP` + `ASSEMBLE`（照既有手法）

- [ ] **Step 2: 写失败测试**

`src/tests/test-wilden-den-contract.js`（浏览器侧，只读产物 JSON，**不 import 指纹模块**）：
```js
const data = await loadStructure('wildenDen');
assert(data.blocks.length === 8864, `产物应 8864 格，实际 ${data.blocks.length}`);
const types = new Set(data.blocks.map((b) => b.type));
assert(!types.has('short_grass') === false, '短草必须在产物里');
// ☠️ 核心：140 格短草不得变成草方块
const shortGrass = data.blocks.filter((b) => b.type === 'short_grass').length;
assert(shortGrass === 140, `short_grass 应 140 格，实际 ${shortGrass}`);
const registry = window.__MC_TEST_REGISTRY__;
assert(registry.solidTable[registry.idOf('short_grass')] === 0, 'short_grass 必须非实心');
// 丢弃的 8 种一个都不许出现
for (const t of ['tall_grass','cave_vines','cave_vines_plant','hanging_roots','cobweb','spore_blossom','jigsaw','ritual_brazier'])
  assert(!types.has(t), `${t} 应被丢弃`);
// 归一化 y ∈ [1,25]
const ys = data.blocks.map((b) => b.y);
assert(Math.min(...ys) === 1 && Math.max(...ys) === 25, 'y 应归一化到 [1,25]');
```
☠️ 若测试环境没有 `__MC_TEST_REGISTRY__`，改用 `BlockRegistry` 直接构造（照既有单测手法）。

- [ ] **Step 3: 跑测试确认 FAIL，并定 FLOOR_ROW**

Expected: FAIL —— `loadStructure('wildenDen')` 返回空 blocks（映射未注册）。

同时用一次性探针打印**合并后逐层实心数**，找出「塔内第一层满铺地板」的 y：
```bash
node tools/bake-wilden-den.mjs -- --census
```
把该层的归一化 y 写进 `WILDEN_DEN_FLOOR_ROW`。
☠️ **不能用 `floorRowOf()` 在运行期读**：它读主线程缓存，产物只在 GEN Worker 加载过
⇒ 主线程恒返兜底 1（废弃堡垒/大竞技场/丛林要塞都踩过）⇒ 必须是派生冻结值。

- [ ] **Step 4: 写烘焙脚本**

`tools/bake-wilden-den.mjs`：读两片 → gunzip → `NbtReader` → 按 `ASSEMBLE` 合并
（top 覆盖 bottom 共面层）→ 按 `BLOCK_MAP` 重映射、`DROP` 丢弃 → y 归一化（最低 = 1）
→ 写 palette + `stride: 4` 产物（**本结构无朝向需求**：三个新方块都是 `orientationModes:0`，
既有 `vine` 的朝向损失见 Step 6）+ meta（含指纹与 metrics）。
`--census` 只拼装 + 普查 + 断言，不写产物。

- [ ] **Step 5: 注册映射并烘焙**

`src/gen/structures/wilden-den-data.js`（纯数据，零 node 依赖）导出四个常量 + `WILDEN_DEN_VARIANTS`。
`structure-json.js` 照既有 7 行手法加：
```js
import { WILDEN_DEN_VARIANTS } from './wilden-den-data.js';
for (const base of WILDEN_DEN_VARIANTS) {
  BASE_STRUCTURE_FILES[base] = `${base.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
```
然后 `npm run wilden`。

- [ ] **Step 6: vine 朝向映射**

上游 491 格 vine 有 25 种面组合，本仓 `vine` 只 `orientationModes:4`。
取第一个 `true` 的面（east/south/north/west）→ 用 `FACING_TO_ORIENT`
（唯一权威在 `tools/giant-pyramid-fingerprint.mjs`，**不要抄第二份**）。
实测单面 414 格（84.3%）无损、多面 77 格退化成单面 —— **spec §5.3 已明示接受**。
产物因此需 `stride: 5`（带 direction）。

- [ ] **Step 7: 派生几何函数（Task 4/5 均依赖它）**

新建 `src/gen/structures/wilden-den-terrain.js`，本 Task 只写两个导出：
```js
export function wildenDenGeometry(data)   // WeakMap 缓存，返回 {colMinNy, colMaxNy, solid, air}
export function noteWildenDenData(data)   // 登记产物，供约查询路径预热
```
照 `jungleFortressGeometry` 的手法（红线 1：这是**可重建的派生数据**，不是第二份体素权威）。
☠️ 放在本 Task 而不是 Task 5：**Task 4 的 baseY 公式要读 `colMinNy`**，
否则 Task 4 依赖 Task 5 而 Task 5 又消费 Task 4 的 anchor ⇒ 循环依赖。

- [ ] **Step 8: 跑测试确认 PASS**

```bash
npm run check
```
Expected: exit 0；浏览器单测 `test-wilden-den-contract` PASS。

- [ ] **Step 9: 提交**

```bash
git add tools/wilden-den-fingerprint.mjs tools/bake-wilden-den.mjs \
  src/gen/structures/wilden-den-data.js src/gen/structures/wilden-den-terrain.js \
  src/gen/structures/structure-json.js \
  assets/structures/wilden_den.json assets/structures/wilden_den.meta.json \
  src/tests/test-wilden-den-contract.js src/tests/index.html package.json
git commit -m "feat: Wilden Den 两片离线合体烘焙与产物契约"
```

---

### Task 3: 指纹门禁接线

**Files:**
- Modify: `tools/check-data.mjs`（加 wildenDen 段，照 4693 行起的 jungleFortress 段）
- Test: 门禁自身（`npm run check:data`）

**Interfaces:**
- Consumes: Task 2 的 `wildenDenInputFingerprint()` / `WILDEN_DEN_METRICS` / `WILDEN_DEN_VARIANTS`
- Produces: `check:data` 能抓「产物过期」「两侧变体名不一致」「格数漂移」

- [ ] **Step 1: 写门禁段**

照 jungleFortress 段的五项：① 素材缺失报错；② 产物缺失报错；③ 指纹不符报「跑 `npm run wilden`」；
④ `tools` 与 `src` 两侧 `VARIANTS` 一致；⑤ `STRUCTURE_FILES.wildenDen === 'wilden_den.json'`。
再加一项：**产物格数 == `WILDEN_DEN_METRICS.cells`**。

- [ ] **Step 2: 负向验证 —— 注入缺陷必须真 FAIL**

用 `edit`（**不用 `sed`**，后者静默不匹配）把产物 JSON 的 `blocks` 截掉一项，
**读回源码确认注入落地**，跑 `npm run check:data`。
Expected: FAIL 且报格数漂移。
还原用 `cp` 副本（**不用 `git checkout`** —— 工作树有另一会话的改动）。

- [ ] **Step 3: 跑门禁确认 PASS**

```bash
npm run check
```
Expected: exit 0。

- [ ] **Step 4: 提交**

```bash
git add tools/check-data.mjs
git commit -m "test: Wilden Den 产物指纹与格数门禁"
```

---

### Task 4: 锚点发现（斑块 + 中心）

**Files:**
- Create: `src/gen/structures/wilden-den.js`
- Test: `src/tests/test-wilden-den-gen.js`
- Modify: `src/tests/index.html`

**Interfaces:**
- Consumes: Task 2 的 `WILDEN_DEN_HALF_X/HALF_Z` 与 `wildenDenGeometry`（算 baseY 要读 `colMinNy`）
- Produces:
  - `computeWildenDenAnchor(seed): {wx, wz, floorY, minH, span} | null`（`floorY` = baseY）
  - `wildenDenCandidateValid(wx, wz, seed): {ok:true, minH, maxH, span} | {ok:false, why:string}`
  - `wildenDenOverlapsRegion(anchor, regionX, regionZ): boolean`
  - `WILDEN_DEN_MAX_GAP = 2400`、`WILDEN_DEN_SEARCH_HALF_X = 900`、`WILDEN_DEN_MAX_PATCH_DEPTH = 3000`、`WILDEN_DEN_CENTER_SEARCH_R = 24`

- [ ] **Step 1: 写失败测试**

`src/tests/test-wilden-den-gen.js`：
```js
// ① 10 seed 冻结表（spec §3.2 ① 实测值）
const EXPECT = { 1:[-537,670], 7:[-617,654], 42:[-646,612], 123:[-89,530],
  2024:[-617,607], 31337:[-457,750], 555:[-463,744], 90210:[-266,938] };
for (const [seed, [wx, wz]] of Object.entries(EXPECT)) {
  const a = computeWildenDenAnchor(+seed);
  assert(a && a.wx === wx && a.wz === wz, `seed ${seed} 落点应 (${wx},${wz})，实际 ${a && `(${a.wx},${a.wz})`}`);
}
// ② 全 FOREST + 全干燥 + 出城净距
const city = getCityBoundsForSeed(1);
const a = computeWildenDenAnchor(1);
assert(a.wz - WILDEN_DEN_HALF_Z >= city.maxZ + CITY_TRANSITION_SIZE, '占地北缘必须出城且净距达标');
// ③ ☠️ 中心 ≠ 北缘：中心必须比「第一个合法点」更深
assert(a.wz > 534 + 40, `seed 1 中心应远深于北缘 534，实际 ${a.wz}`);
// ④ 确定性：连调两次逐位相同
assert(JSON.stringify(computeWildenDenAnchor(7)) === JSON.stringify(computeWildenDenAnchor(7)), '锚点必须确定性');
```
☠️ **冻结表的 8 个坐标来自 spec §5.2.1 实测**（那轮的 x 是 `edge.wx`）。
若实现算出的 x 与表不同，**先核对搜索起点口径**（`cityCx` 的取整方式），不要直接改断言。

- [ ] **Step 2: 跑测试确认 FAIL**

Expected: FAIL —— `computeWildenDenAnchor is not a function`。

- [ ] **Step 3: 实现锚点发现**

照 `jungle-fortress.js` 的骨架，**三个坑照抄它的注释**：
- 粗筛用 `Math.floor` 而非 `ceil`（否则误杀更北的合法候选）
- 网格向四周外扩 `gi` 格（否则窗边缘候选邻域越界 → 静默误杀）
- 方向判据用占地**北缘** `wz - HALF_Z` 对城市**南界** `city.maxZ`
  （照抄城西那行会让每个候选都被拒 ⇒ 结构永不生成且无报错）

排序：**z 升序 → |x−cityCx| 升序 → x 升序**。

新增两步（spec §5.2 ⑤~⑧）：
```
⑤ 沿 seedX 向南单列走，直到 getBiome ≠ 'FOREST' 或达 MAX_PATCH_DEPTH ⇒ zEnd
⑥ centerZ = Math.round((seedZ + zEnd) / 2)
⑦ 在 (seedX, centerZ) 重跑精检；失败则在半径 CENTER_SEARCH_R 内螺旋搜索；
   仍失败则回退到边缘种子（不返回 null —— 那会让结构静默消失）
⑧ baseY = max over 有内容列 of (nat(x,z) + 1 − colMinNy(x,z))
```
☠️ **⑧ 不能用 `percentile75`**：那是被否决的 A 档（691 列露空）。
`colMinNy` 由 Task 2 的 `wildenDenGeometry(data)` 提供（已在那一步建好，无循环依赖）。
产物未加载时返回 `null`，由调用方在 GEN 异步段 `await loadStructure` 后重算
（照 `noteWildenDenData` 手法）。

- [ ] **Step 4: 反证测试 —— 更北的点也合法则中心口径错**

加用例：取 `wz = a.wz - 60`（更北），若 `wildenDenCandidateValid` 返回 ok
**且它属于同一斑块**，则说明「取的是第一个合法点而不是中心」⇒ 断言 FAIL。
这条钉住 Review Focus #2。

- [ ] **Step 5: 避让既有大结构（spec §5.6）—— 先写测试**

照 `fixedBlockerAt` 的六类，**外加丛林要塞作第 7 类**（本结构新增）：
城市 / 浅水高台 / 围场 / 大竞技场 / 废弃堡垒 / 高台地带 / **丛林要塞**。
```js
// 每一项都要能单独拒掉候选（返回 why 字符串）
for (const why of ['city','shallowTarn','arena','burningArena','ruinedCitadel','tarn','jungleFortress'])
  assert(BLOCKER_REASONS.has(why), `缺少避让类型 ${why}`);
// 占地与丛林要塞重叠的候选必须被拒
const jf = computeJungleFortressAnchor(seed);
if (jf) assert(wildenDenCandidateValid(jf.wx, jf.wz, seed).ok === false, '与丛林要塞重叠必须被拒');
```
☠️ **x/z 半宽不同（19/20）⇒ 两个方向分开比**，不得共用一个半径。
☠️ 高台地带要扫占地触及的**全部 region**（38×40 可跨 2×2），
只查锚点所在 region 会漏压。

- [ ] **Step 6: 跑测试确认 PASS**

```bash
npm run check
```
Expected: exit 0；浏览器单测全 PASS。

- [ ] **Step 7: 提交**

```bash
git add src/gen/structures/wilden-den.js src/tests/test-wilden-den-gen.js src/tests/index.html
git commit -m "feat: Wilden Den 城南森林斑块中心锚点发现"
```

---

### Task 5: 地表权威 + 逐列石墩

**Files:**
- Modify: `src/gen/structures/wilden-den-terrain.js`（Task 2 已建，本 Task 加三个导出）
- Test: `src/tests/test-wilden-den-piers.js`
- Modify: `src/tests/index.html`

**Interfaces:**
- Consumes: Task 4 的 anchor（`{wx, wz, floorY}`）；Task 2 已建的 `wildenDenGeometry`
- Produces（往 Task 2 建的 `wilden-den-terrain.js` 里加）:
  - `wildenDenSurfaceYAt(wx, wz, seed, anchor): number`（**恒返回数值**）
  - `fillWildenDenPiers(column, anchor, seed, registry, data): void`
  - `inWildenDenVegZone(wx, wz, anchors): boolean`
  - `WILDEN_DEN_VEG_BAND = 8`

- [ ] **Step 1: 写失败测试**

`src/tests/test-wilden-den-piers.js`：
```js
// ① 墩写入后：逐列从产物最低实心下一格到地表，连续实心（Review Focus #5）
//    ☠️ 判据必须落在 fillWildenDenPiers 之后的 column 上
for (const [ck, minNy] of geo.colMinNy) {
  const [px, pz] = ck.split(',').map(Number);
  const wx = anchor.wx + px, wz = anchor.wz + pz;
  const nat = nativeHeightOf(wx, wz, seed);
  for (let wy = anchor.floorY + minNy - 1; wy > nat; wy--)
    assert(world.getBlockId(wx, wy, wz) !== 0, `(${wx},${wy},${wz}) 墩漏空`);
}
// ② 零建筑被埋：产物每个实心格的世界 y > 该列地表
// ③ 墩材质是 mud（塔身主材，观感是「自己的基座加高」）
assert(pierIds.every((id) => id === registry.idOf('mud')), '墩必须用 mud');
// ④ 墩不覆盖产物：逐格守 blocks[idx] === 0
// ⑤ 地表权威恒返回数值（产物未加载时退化到 nativeHeightOf）
assert(Number.isFinite(wildenDenSurfaceYAt(0, 0, 1, null)), '未加载时也必须返回数值');
```

- [ ] **Step 2: 跑测试确认 FAIL**

Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现三个函数**

照 `jungle-fortress-terrain.js`（`wildenDenGeometry` 已在 Task 2 建好，本步不动它）：
- `fillWildenDenPiers`：逐列从 `baseY + colMinNy - 1` 向下写 `mud` 到 `nativeHeightOf`，
  逐格守 `column.blocks[idx] !== 0 → return`（永不覆盖产物），守世界 y 边界
- `wildenDenSurfaceYAt`：**本结构不做裙边**（spec N1：不做 beard_thin）⇒ 直接返回 `nativeHeightOf`。
  ☠️ 仍必须导出这一个权威函数：墩/瞬移/植被/单测共用它，不得各自直调 `nativeHeightOf`（红线 1）。
- `inWildenDenVegZone`：占地 + `WILDEN_DEN_VEG_BAND`(8) 的外接方形

- [ ] **Step 4: 跑测试确认 PASS**

```bash
npm run check
```
Expected: exit 0。

- [ ] **Step 5: 负向验证**

用 `edit` 把 `fillWildenDenPiers` 的向下循环上界改成 `wy > nat + 2`（少填 2 格），
读回确认注入落地 → 跑测试。
Expected: FAIL 且报墩漏空。用 `cp` 副本还原。

- [ ] **Step 6: 提交**

```bash
git add src/gen/structures/wilden-den-terrain.js src/tests/test-wilden-den-piers.js src/tests/index.html
git commit -m "feat: Wilden Den 地表权威与逐列 mud 石墩"
```

---

### Task 6: GEN 装配（阶段 2.96）+ 植被避让

**Files:**
- Modify: `src/gen/structures/structure-layout.js`（携带 `wildenDen`，照 137~141 行）
- Modify: `src/gen/structures/apply.js`（阶段 2.96 + 阶段 3 植被抑制）
- Test: `src/tests/test-wilden-den-gen.js`（追加用例）

**Interfaces:**
- Consumes: Task 4 anchor、Task 5 piers/vegZone
- Produces: `layout.wildenDen`（邻域 layouts 各自携带）；GEN 后世界里真有塔

- [ ] **Step 1: 写失败测试**

追加到 `test-wilden-den-gen.js`：
```js
// ① 真实 GEN 路径写出塔：applyStructuresToColumn 后塔身方块数 > 8000
// ② ☠️ 树冠不穿塔顶（Review Focus #3）
const topY = anchor.floorY + (WILDEN_DEN_HEIGHT - WILDEN_DEN_FLOOR_ROW);
for (const [ck] of geo.colMaxNy) { /* 塔顶上方 1~6 格不得有树叶族 */ }
// ③ 植被管理区内单格植物仍生成（树下长草合理，同丛林要塞口径）
// ④ 跨 region 不缺半边：占地 38×40 可跨 2×2 region，四个 region 各自携带
```

- [ ] **Step 2: 跑测试确认 FAIL**

Expected: FAIL —— 世界里没有塔。

- [ ] **Step 3: layout 层携带**

`structure-layout.js` 照 jungleFortress 三行加 `wildenDen`（`computeWildenDenAnchor` +
`wildenDenOverlapsRegion` 裁剪），并加进返回对象。
☠️ **不能只在锚点所在 region 携带**：38×40 可跨 2×2 region，只让一个携带会缺半边。

- [ ] **Step 4: apply.js 阶段 2.96**

插在 2.95（丛林要塞）之后、2.5（空中结构）之前：
```
① await loadStructure('wildenDen') → noteWildenDenData(data)
② placementIntersects 裁剪（用占地 + VEG_BAND 半宽）
③ rasterizeStructure('wildenDen', wd.wx, wd.floorY - (WILDEN_DEN_FLOOR_ROW - 1), wd.wz,
     setBlock, column, registry, seed, false)   ← 第 9 参必须 false
④ fillWildenDenPiers(column, wd, seed, registry, data)
```
☠️ **不补 `groundSupport`**：那套是「贴地层向下探 ≤5 格」，与墩的「逐列补到自然地表」
语义不同，叠加会重复写且探不到底（丛林要塞已踩过）。
☠️ **墩必须在光栅化之后**（同 DR-8）：先光栅化才能保护产物格不被墩覆盖。
☠️ `FLOOR_ROW` 用 `-data.js` 的冻结常量，**不用 `floorRowOf()`**（主线程恒返 1）。

- [ ] **Step 5: 阶段 3 植被抑制**

照 `inGiant`/`inAzalea` 的手法加 `inWildenDenVegZone`：区内抑制**树**，保留单格植物。

- [ ] **Step 6: 跑测试 + 热路径门禁**

```bash
npm run check
npx playwright test tests/structure-gen.spec.mjs
```
Expected: 均 PASS。
⚠️ 本 Task 碰了 GEN 热路径 ⇒ 加测 genP95：浏览器 `test-worker-gen.html`，
Expected: < 8ms（含结构 < 10ms）。**不符停下报告，不改阈值。**

- [ ] **Step 7: 提交**

```bash
git add src/gen/structures/structure-layout.js src/gen/structures/apply.js src/tests/test-wilden-den-gen.js
git commit -m "feat: Wilden Den GEN 阶段 2.96 装配与植被避让"
```

---

### Task 7: 瞬移落点 + 设置面板按钮

**Files:**
- Modify: `src/gen/structures/wilden-den.js`（加 `wildenDenTeleportPoint`）
- Modify: `src/core/game.js`（加 `teleportToWildenDen`）
- Modify: `src/ui/settings.js`（加按钮）
- Test: `src/tests/test-wilden-den-gen.js`（追加）

**Interfaces:**
- Consumes: Task 5 的 `wildenDenSurfaceYAt`
- Produces: `wildenDenTeleportPoint(seed): {x,y,z} | null`；`WILDEN_DEN_TELEPORT_GAP = 6`

- [ ] **Step 1: 写失败测试**

```js
const p = wildenDenTeleportPoint(1);
const a = computeWildenDenAnchor(1);
// ☠️ y 必须用地表权威 + 1，不能用 baseY（Review Focus #4）
assert(p.y === wildenDenSurfaceYAt(p.x, p.z, 1, a) + 1, `落点 y 应为地表+1，实际 ${p.y}`);
assert(p.z === a.wz, 'z 取锚点中线');
assert(p.x === a.wx - WILDEN_DEN_HALF_X - WILDEN_DEN_TELEPORT_GAP, '落点在占地北缘再向北 6 格');
```

- [ ] **Step 2: 跑测试确认 FAIL**

Expected: FAIL —— 函数不存在。

- [ ] **Step 3: 实现落点 + 接线**

`wildenDenTeleportPoint`：落点在占地**北缘**再向北 6 格（靠 City 一侧，玩家面朝南看到整座塔）。
y 转调 `wildenDenSurfaceYAt(...) + 1`，**不在此复算**。
`game.js` 的 `teleportToWildenDen` 与面板按钮都消费这一个函数（唯一权威）。

- [ ] **Step 4: 跑测试确认 PASS**

```bash
npm run check
```
Expected: exit 0。

- [ ] **Step 5: 提交**

```bash
git add src/gen/structures/wilden-den.js src/core/game.js src/ui/settings.js src/tests/test-wilden-den-gen.js
git commit -m "feat: Wilden Den 瞬移落点与设置面板入口"
```

---

### Task 8: E2E 验收（真实 Worker + 真实按钮 + 像素）

**Files:**
- Create: `tests/wilden-den.spec.mjs`
- Modify: `tools/test-tiers.mjs`（`STRUCT` 数组加 `'wilden-den'`）

**Interfaces:**
- Consumes: 全部前序 Task
- Produces: Tier 4 像素验收 + 真实入口验收

- [ ] **Step 1: 写 spec**

照 `tests/jungle-fortress.spec.mjs` 的骨架，五条判据：
```
① 真实 Worker 池 GEN 路径真的写出塔（不是本地 applyStructuresToColumn）
② 锚点经 Worker 'layout' RPC 往返后仍在，落点是城南森林中心
③ 从真实按钮进入（☠️ 只测 Game API 会漏掉「面板根本没接线」）
④ 画面上确实是泥砖塔：mud 均值 RGB 与 dirt 可区分（像素判据同时钉上下界 + 对照组校准）
⑤ 墩区零假水面（干燥判据兑现）
```
☠️ 等世界稳定用 `STABLE()`：sections 连续两次采样不变 + 三条队列归零
（`inflight`/`meshInflight`/`uploadQueue`），**不能只等 `worldReady`**。
☠️ 像素基线要冻五个动态源（玩家下落/海面/第一人称手臂/昼夜/viewBob+stepLift）。

- [ ] **Step 2: 登记分档**

`tools/test-tiers.mjs` 的 `STRUCT` 数组加 `'wilden-den'`（`check:data` 双向钉住）。

- [ ] **Step 3: 跑 spec**

```bash
npm run check
npx playwright test tests/wilden-den.spec.mjs
```
Expected: 均 PASS。

- [ ] **Step 4: 容量与热路径门禁**

```bash
npx playwright test tests/m3-fullscene.spec.mjs
npm run bench -- --check
```
Expected: 容量 < 200 MiB；bench 无 >10% 回退。
⚠️ **必须在最坏 seed × vd12 复测**（vd8 单独跑曾给出假「有余量」结论）。
⚠️ `npm run bench` 不带 `--check` 会重写冻结基线 ⇒ 诊断后要 `git checkout docs/m3-baseline.*` 恢复。

- [ ] **Step 5: 提交**

```bash
git add tests/wilden-den.spec.mjs tools/test-tiers.mjs
git commit -m "test: Wilden Den 真实 Worker 与像素验收"
```

---

## 交付后的观感裁定（交用户）

以下三项**技术判据全绿也可能观感不对**，须用户实玩裁定：
1. **5 种装饰丢弃**（372 格 = 4.0%，其中 `cave_vines_plant` 154 格是塔身垂藤主装饰）
2. **vine 77 格多面退化成单面**（0.8%）
3. **单列最大墩高**（baseY 实测 −4~12，但单列墩高未标；太高会像高脚楼）

☠️ 观感类指标不达标**先问用户**，不自行判为缺陷（既有裁定）。