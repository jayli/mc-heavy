# 树篱迷宫迁移实施计划（城北沙漠最平窗 · 逐列 sand 墩）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 City 北方第一块沙漠的最平 53×53 窗生成一座树篱迷宫（4848 格产物），玩家能从入口走到中心喷泉（BFS 连通率 ≥99%），并配设置面板「迷宫」瞬移按钮。

**Architecture:** 照神秘祭坛（`mystical-site.js`）的三层分工：`hedge-maze.js` 只做锚点发现纯函数（沙漠斑块 + 斑块内 5 点估平）、`hedge-maze-terrain.js` 做地表权威与逐列 sand 墩、`apply.js` 阶段 2.98 光栅化后补墩。上游单片 `.blueprint` 离线烘成 palette+stride5 产物。新增 2 个方块（`stone_brick_step` / `acacia_fence`），**零新几何、零新贴图**（复用 `cobblestone_step` / `fence` 模板与 `Stone_Bricks` / `Acacia_Planks` tile）。

**Tech Stack:** Node v26（烘焙 + 指纹）、原生 ES module（无构建）、three r185.1 WebGPU（渲染，本计划不改）、Playwright（E2E）、pngjs（像素）。

**Spec:** [`docs/superpowers/specs/2026-12-03-hedge-maze-design.md`](../specs/2026-12-03-hedge-maze-design.md)

## Global Constraints

- **红线 1**：数据只有一份权威。墩/瞬移/植被/单测共用 `hedgeMazeSurfaceYAt`；台阶 facing→orient 用 `tools/giant-pyramid-fingerprint.mjs` 的 `FACING_TO_ORIENT`；栅栏位值用 `src/mesh/mesher.js` 的 `FENCE_CONN`。不得第二份。
- **红线 2**：确定性。锚点 tie-break 用坐标字典序；跨机/跨 Worker 恒一致。
- **红线 8 / 10**：`src/gen/**` 是 Worker 同构层 —— **不得 import three、不得自建 Worker、不得 fetch**（`loadStructure` 是唯一例外入口）。
- **☠️ 不得 import `tools/*-fingerprint.mjs` 到 `src/**`**：它依赖 `node:fs`，浏览器/Worker 解析失败 ⇒ **游戏白屏**，`check:arch` 抓不到。运行期纯数据放 `hedge-maze-data.js`。
- **不改地形公式**：`generateHeight` / `TERRAIN_HEIGHT_PARAMS` 逐位不变（`DESERT_FACTOR=0.5` 是本座平坦的机制来源，只读不改）。
- **末尾追加方块**：`BLOCKS` 当前 **189** 个，新方块只能追加在末尾。`fingerprintOfPrefix(189)` 必须仍 **`6fd0bc24`**；`air` 保持 index 0。
- **本地坐标对称**：53 奇数 ⇒ `HEDGE_MAZE_LOCAL_MIN = -26`、`HEDGE_MAZE_LOCAL_MAX = 26`、`HALF_X = HALF_Z = 26`。☠️ **不得照抄祭坛的 `[−7,8]` 不对称写法**；用 ±25 会漏 208 列。
- **不改冻结阈值**：genP95 < 8ms（含结构 < 10ms）、`gpuVertexBytes` < 200MiB、cutout `maxVertexCount` 1.8M。数字不符**停下报告**，不放宽断言。
- **`docs/m3-baseline.{md,json}` 不得触碰**（`npm run bench` 不带 `--check` 会重写它）。
- **测试最小充分集**：每 Task 只跑消费本改动的 spec + `npm run check`。**不跑 `npm test`**（AGENTS.md 硬规则）。
  ☠️ **Node 单测的唯一正确调用形式是 `--only=<文件名>`**（逗号分隔、**不带目录前缀**）：
  `node tools/run-unit-node.mjs --only=test-hedge-maze-gen.js`。
  直接传路径（`run-unit-node.mjs src/tests/x.js`）**会被忽略并静默跑整个轻档**（本轮实测超时 120s）。
  文件必须先在 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE` 里，否则 `--only` 硬失败。
- **提交**：Conventional Commits，逐 Task 提交，**只 `git add` 本 Task 明确列出的路径**（工作树可能有另一会话的改动，禁止 `git add -A`）。
- **临时探针**：`tests/tmp-*.spec.mjs`（已 gitignore），单跑需 `MC_ALLOW_TMP=1`，收尾即删。
- **许可**：产物与脚本注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。

## Review Focus

spec 蕴含但各 Task 的测试不直接覆盖、最可能咬到实玩用户的五类：

1. **榕树打穿叶墙** ⇒ `giant-trees.js` 的 banyan 路径在 PLAINS/DESERT 交界 ±32 生成，且在**阶段 2.8** 自己写方块（实测 6/8 seed 触及交界）。只加阶段 3 的管理区拦不住。Task 6 断言 `giantAllowedAtFor` 在管理区内返 false。
2. **迷宫看着对但走不通** ⇒ 台阶/栅栏映射错会把通道堵死，而方块计数全绿。Task 2 的纯产物 BFS + Task 8 的真实世界 BFS 双钉。
3. **瞬移落地悬空** ⇒ 落点比台面低 2~3 格，用 `baseY+1` 会让玩家浮在沙地上方。Task 7 断言落点 y == `hedgeMazeSurfaceYAt + 1` 且 `onGround`。
4. **旧存档清档** ⇒ 方块插进中间而非末尾。Task 1 断言 `fingerprintOfPrefix(189) === '6fd0bc24'`。
5. **沙地上出现棕土台** ⇒ 墩材质照抄祭坛的 `dirt`。Task 5 断言墩格全是 `sand`（`SURFACE_BY_BIOME.DESERT` 是 `[sand, sand]`）。

---

### Task 1: 素材入库 + 两个方块声明（零新贴图）

**Files:**
- Create: `assets/hedge-maze/src/hedgemaze.blueprint`（从上游复制，入库）
- Create: `assets/hedge-maze/src/README.md`
- Modify: `src/voxel/blocks-data.js`（末尾追加 2 行）
- Modify: `src/voxel/faces-data.js`（追加 2 条面映射）
- Modify: `src/voxel/wet-material-data.js`（追加 2 条分类）
- Test: `src/tests/test-hedge-maze-blocks.js`
- Modify: `src/tests/index.html`（注册新单测）

**Interfaces:**
- Produces: 方块名 `stone_brick_step`（`geometry:'cobblestone_step'`, `orientationModes:4`）/ `acacia_fence`（`geometry:'fence'`, `orientationModes:0`）；`BLOCKS.length === 191`

- [ ] **Step 1: 原件入库**

```bash
mkdir -p assets/hedge-maze/src
cp ~/jaylli/minecolonies/src/main/resources/blueprints/minecolonies/original/infrastructure/parks/hedgemaze.blueprint \
   assets/hedge-maze/src/hedgemaze.blueprint
```
`README.md` 写：来源路径、GPL-3.0、sha256 前 12 位、`mcversion 3465`、取回办法（上游仓路径）。
☠️ **指纹不得依赖仓库外文件** —— 原件必须入库。

- [ ] **Step 2: 写失败测试**

`src/tests/test-hedge-maze-blocks.js`（断言名用本仓真实的 `assertTrue`/`assertEqual`，**无裸 `assert`**）：
```js
import { test } from './runner.js';
import { assertTrue, assertEqual } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';

const step = BLOCKS.find((b) => b.name === 'stone_brick_step');
assertTrue(step, 'stone_brick_step 未声明');
assertEqual(step.geometry, 'cobblestone_step', '台阶复用既有几何（零新几何）');
assertEqual(step.orientationModes, 4);
assertEqual(step.opaque, false, '非 box 几何必须显式 opaque:false');
assertEqual(step.cullMode, 'cutout');
const fence = BLOCKS.find((b) => b.name === 'acacia_fence');
assertTrue(fence, 'acacia_fence 未声明');
assertEqual(fence.geometry, 'fence');
assertEqual(fence.orientationModes, 0,
  '☠️ 栅栏必须 0：形态由 meta bit2~5 掩码表达，设 4 会与放置期低位打架');
assertEqual(fence.opaque, false);
assertEqual(fence.cullMode, 'cutout');
assertTrue(BLOCKS.indexOf(step) >= 189 && BLOCKS.indexOf(fence) >= 189, '必须末尾追加');
assertEqual(BLOCKS.length, 191);
assertEqual(BLOCKS[0].name, 'air', 'air 必须保持 index 0');
assertEqual(FACES_DATA.stone_brick_step, 'Stone_Bricks', '零新美术');
assertEqual(FACES_DATA.acacia_fence, 'Acacia_Planks');
const reg = await buildDefaultRegistry();
assertEqual(reg.fingerprintOfPrefix(189), '6fd0bc24', '☠️ 前缀指纹不变，否则旧存档清档');
```

- [ ] **Step 3: 跑测试确认 FAIL**

浏览器打开 `/src/tests/index.html?only=light`，读 `window.__MC_TEST_RESULTS__`
（用例要 `suites.flatMap(s => s.tests)`）。
Expected: FAIL —— `stone_brick_step 未声明`。

- [ ] **Step 4: 追加两个方块声明**

`src/voxel/blocks-data.js` 末尾追加（逐字段照 `end_stone_brick_step` / `dark_oak_fence`）：
```js
{"name":"stone_brick_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
{"name":"acacia_fence","solid":true,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"fence"},
```
`faces-data.js`：`stone_brick_step: 'Stone_Bricks'`、`acacia_fence: 'Acacia_Planks'`。
`wet-material-data.js`：`stone_brick_step: WET_CLASS.STONE`、`acacia_fence: WET_CLASS.WOOD`。

- [ ] **Step 5: 重烘图集与图标**

```bash
npm run atlas && npm run icons
```
☠️ 零新贴图 ⇒ tile 数仍 **226**，但新方块要进图集索引与背包图标 ⇒ 两步都必跑。

- [ ] **Step 6: 跑测试确认 PASS + 背包回归**

```bash
npm run check
npx playwright test tests/unit-fast.spec.mjs
```
Expected: check exit 0；`unit-fast` PASS（改方块数后必跑，`test-inventory-ui.js` 需 DOM）。
新方块默认进背包（既有约定）。

- [ ] **Step 7: 提交**

```bash
git add assets/hedge-maze/src/hedgemaze.blueprint assets/hedge-maze/src/README.md \
  src/voxel/blocks-data.js src/voxel/faces-data.js src/voxel/wet-material-data.js \
  src/tests/test-hedge-maze-blocks.js src/tests/index.html \
  assets/atlas.png assets/atlas.json assets/icons-atlas.png assets/icons.json
git commit -m "feat: 新增石砖台阶与金合欢栅栏两个方块（树篱迷宫用，零新几何零新贴图）"
```

---

### Task 2: 烘焙脚本 + 指纹模块 + 产物契约 + 纯产物 BFS

**Files:**
- Create: `tools/hedge-maze-fingerprint.mjs`
- Create: `tools/bake-hedge-maze.mjs`
- Create: `src/gen/structures/hedge-maze-data.js`
- Modify: `package.json`（加 `"hedgemaze"` 脚本）
- Test: `src/tests/test-hedge-maze-contract.js`、`src/tests/test-hedge-maze-walk.js`
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`（Node 白名单 + spec 归档）

**Interfaces:**
- Consumes: Task 1 的 `stone_brick_step` / `acacia_fence`
- Produces:
  - `hedge-maze-data.js`：`HEDGE_MAZE_VARIANTS = ['hedgeMaze']`、`HEDGE_MAZE_HALF_X = HEDGE_MAZE_HALF_Z = 26`、`HEDGE_MAZE_LOCAL_MIN = -26`、`HEDGE_MAZE_LOCAL_MAX = 26`、`HEDGE_MAZE_FLOOR_ROW = 1`、`HEDGE_MAZE_HEIGHT = 11`
  - `hedge-maze-fingerprint.mjs`：`HEDGE_MAZE_SOURCE_DIR/FILE`、`HEDGE_MAZE_JSON/META`、`HEDGE_MAZE_BLOCK_MAP`、`HEDGE_MAZE_DROP`、`HEDGE_MAZE_FENCE_SHIFT`、`HEDGE_MAZE_METRICS`、`fenceMaskOf(props)`、`stairOrientOf(props)`、`hedgeMazeInputFingerprint()`
  - 产物 `assets/structures/hedge_maze.{json,meta.json}`（stride 5、floorRow 1、palette 12）

- [ ] **Step 1: 写失败的契约测试**

`src/tests/test-hedge-maze-contract.js`（照 `test-wilden-den-contract.js`：走 `loadStructure`，
冻结值在此逐字复制一份是**契约测试的正当重复** —— 它要钉的正是「两侧一致」；
☠️ **不 import `tools/*-fingerprint.mjs`**）：
```js
// 冻结指标全部来自 spec §3.2 / §3.5 / §3.6，逐值钉
assertEqual(meta.blocks, 4848); assertEqual(meta.columns, 2809); assertEqual(meta.paletteSize, 12);
assertEqual(meta.width, 53); assertEqual(meta.height, 11); assertEqual(meta.depth, 53);
assertEqual(meta.floorRow, 1); assertEqual(meta.airCells, 0);
assertDeepEqual(meta.localRange, [-26, 26]);
assertDeepEqual(meta.colMinNyHist, { 1: 2809 });
assertDeepEqual(meta.targetCounts, {
  grass: 2207, leaves: 1503, native_log_spruce: 537, native_leaves_spruce_deep: 324,
  dirt: 65, stone_brick_step: 64, polished_diorite: 40, acacia_fence: 37,
  native_torch: 31, water: 29, stone_bricks: 8, cobblestone: 3,
});
// ☠️ 核心判据：逐掩码（只数 37 格是恒真判据，四朝向直杆也是 37）
assertDeepEqual(meta.fenceMaskCounts, { 0:10, 1:7, 2:4, 4:7, 5:1, 8:4, 15:4 });
assertDeepEqual(meta.stairOrientCounts, { 'stone_brick_step:0':15, 'stone_brick_step:1':17,
  'stone_brick_step:2':15, 'stone_brick_step:3':17 });
assertEqual(meta.droppedCells, 2);
assertEqual(STRUCTURE_FILES.hedgeMaze, 'hedge_maze.json');
// ☠️ mesher 侧 FENCE_CONN 必须避开低 2 位（烘焙侧位值由 check:data 对账，见 Task 3）
for (const dir of ['north','east','south','west']) {
  assertEqual(FENCE_CONN[dir] & 3, 0, `${dir} 落在低 2 位 —— 那是既有 orient 语义`);
}
```

- [ ] **Step 2: 写失败的 BFS 测试**

`src/tests/test-hedge-maze-walk.js`（纯产物 BFS，零 GEN 依赖）：
```js
// 可走 = ny=2 与 ny=3 都属 {air, native_torch, water, stone_brick_step, acacia_fence}
// ☠️ 坐标是归一化 ny（= 源 y + 1），不是源 y
// ☠️ 起点取外侧草地 (-15,-25)（源 (11,1)），不能取台阶格（会得「可达 1 格」假阴性）
const { total, reached } = walkMaze(data);   // 被测函数，见 Step 5
assertEqual(total, 2275, '可走格总数');
assertEqual(reached, 2267, '从外侧草地可达格数');
assertTrue(reached / total >= 0.99, '连通率必须 ≥99%');
// 未可达 8 格全是中心喷泉池内圈（本地 (−1..1, −1..1) 的水面）
```

☠️ **`walkMaze` 必须放在 `src/gen/structures/hedge-maze-data.js`**（零 node 依赖的纯函数），
不能放 `tools/` —— 否则浏览器单测 import 它会白屏（Global Constraints）。
烘焙侧也从它 import（红线 1：不得两仺）。

- [ ] **Step 3: 跑两个测试确认 FAIL**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-contract.js,test-hedge-maze-walk.js
```
Expected: FAIL —— 产物文件不存在 / `walkMaze` 未定义。
☠️ 若报「不在 Node 白名单内」，先把两个文件加进 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`（Step 8 的登记提前做）。

- [ ] **Step 4: 写指纹模块与纯数据模块**

`tools/hedge-maze-fingerprint.mjs` 照 `mystical-site-fingerprint.mjs` 同构，差异：
- `HEDGE_MAZE_BLOCK_MAP` 10 条（spec §3.5 的 ✅ 行，**不含 stairs/fence** —— 它们逐格分流）
- **无 `STAIR_MAP`**：`half` 全 `bottom` ⇒ 只映 `stone_brick_step`；☠️ 但**仍要读 `half` 并在非 bottom 时 throw**（上游若改版会静默错）
- `HEDGE_MAZE_DROP = ['minecraft:oak_wall_sign', 'structurize:blocksubstitution']`
- `HEDGE_MAZE_FENCE_SHIFT = {north:2, east:3, south:4, west:5}`
- `HEDGE_MAZE_METRICS.hedgeMaze` 用 Step 1 的全部冻结值
- `FACING_TO_ORIENT` 从 `./giant-pyramid-fingerprint.mjs` re-export（不抄第二份）

`src/gen/structures/hedge-maze-data.js`：Interfaces 列的 7 个常量，**零 node 依赖**。
文件头写明「53 奇数 ⇒ 本地对称，与祭坛 `[−7,8]` 刻意不同」。

- [ ] **Step 5: 写烘焙脚本**

`tools/bake-hedge-maze.mjs` 照 `bake-mystical-site.mjs` 同构（`parseNbt` / `readBlueprint` 自证 /
`assemble` / `measure` / `assertContract` / `census` / `bake`），差异：
- 轴序仍 **y-major** `(y*sz+z)*sx+x`；自证 `consumed === total` + `ceil(vol/2) === ints`
- 归一化 `ny = y − minY + 1`、`cx = cz = 26`
- `measure` 额外算 `stairOrientCounts`（键 `${block}:${meta}`）
- ☠️ **`airCells` 恒 0，不写显式 air**（spec §3.7：写 air 会清掉既有内容）
- 导出 `walkMaze(data)` 供 BFS 单测复用（**实现放 `hedge-maze-data.js`**，烘焙侧 import 它）：
  签名 `walkMaze(data) -> {total:number, reached:number, unreachable:Array<[number,number]>}`

`package.json` 加 `"hedgemaze": "node tools/bake-hedge-maze.mjs"`。

- [ ] **Step 6: 烘焙并跑测试确认 PASS**

```bash
npm run hedgemaze -- --census   # 只解析 + 断言，不写盘
npm run hedgemaze               # 写产物
node tools/run-unit-node.mjs --only=test-hedge-maze-contract.js,test-hedge-maze-walk.js
npm run check
```
Expected: census 打印「✓ 全部与 HEDGE_MAZE_METRICS 一致」；两个测试 PASS；check exit 0。

- [ ] **Step 7: 负向验证（注入后必须真 FAIL）**

用 `edit`（**不用 `sed`**，后者静默不匹配）把 `fenceMaskOf` 改成 `return 0`，
**读回源码确认注入落地**，重跑 census ⇒ 必须报「栅栏逐掩码不符」。
还原用 `cp` 副本（**不用 `git checkout`**）。
同样注入 `LOCAL_MIN/MAX = ±25` ⇒ 契约必须报「本地坐标区间不符」。

- [ ] **Step 8: 登记分档 + 提交**

`tools/test-tiers.mjs`：Node 白名单加 `test-hedge-maze-contract.js` / `test-hedge-maze-walk.js`；
spec 归档清单加 `'hedge-maze'`。`src/tests/index.html` 逐条 import。

```bash
git add tools/hedge-maze-fingerprint.mjs tools/bake-hedge-maze.mjs \
  src/gen/structures/hedge-maze-data.js assets/structures/hedge_maze.json \
  assets/structures/hedge_maze.meta.json package.json \
  src/tests/test-hedge-maze-contract.js src/tests/test-hedge-maze-walk.js \
  src/tests/index.html tools/test-tiers.mjs
git commit -m "feat: 树篱迷宫烘焙链与产物契约（4848 格 / 栅栏 7 形态 / BFS 99.6%）"
```

---

### Task 3: 指纹门禁接线（check:data）

**Files:**
- Modify: `tools/check-data.mjs`（新增「树篱迷宫」段，照 5029~5180 行的神秘祭坛段）
- Test: 门禁自身（`npm run check:data`）

**Interfaces:**
- Consumes: Task 2 的 `hedge-maze-fingerprint.mjs` 与 `hedge-maze-data.js`

- [ ] **Step 1: 写门禁段**

照神秘祭坛段的 8 项，逐项换成迷宫常量：
① 输入与产物存在性 ② 指纹新鲜度 ③ `VARIANTS` 两侧一致 + `STRUCTURE_FILES.hedgeMaze === 'hedge_maze.json'`
④ `floorRow` 三处一致 + `HEIGHT`/本地区间与 bbox 同源
⑤ `stride === 5` ⑥ 逐目标格数 + **逐掩码** + **逐 orient** + `colMinNyHist`
⑦ `FENCE_SHIFT` vs `FENCE_CONN` 逐位 ⑧ 丢弃项不得出现 + `airCells === 0`

☠️ **本地区间判据写成「跨度 = width」**（`LOCAL_MAX − LOCAL_MIN + 1 === 53`），
不写 `HALF×2 === width`（本座恰好相等，但判据要与祭坛同形以便将来复用）。

- [ ] **Step 2: 验证门禁能抓过期**

```bash
npm run check:data
```
Expected: exit 0，打印 `[树篱迷宫] 4848 格 / 53×11×53 / 2809 列`。

- [ ] **Step 3: 负向验证**

用 `edit` 改 `HEDGE_MAZE_METRICS` 里一个冻结值（如 `grass: 2207` → `2206`），
重跑 `npm run check:data` ⇒ 必须报「产物已过期：指纹不匹配」。用 `cp` 副本还原。

- [ ] **Step 4: 提交**

```bash
git add tools/check-data.mjs
git commit -m "feat: check:data 接入树篱迷宫产物契约与指纹门禁"
```

---

### Task 4: 锚点发现（城北沙漠斑块 + 斑块内最平窗）

**Files:**
- Create: `src/gen/structures/hedge-maze.js`
- Test: `src/tests/test-hedge-maze-gen.js`
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 2 的 `hedge-maze-data.js` 常量
- Produces:
  - `computeHedgeMazeAnchor(seed, geo = null) -> {wx, wz, floorY:number|null, minH, span}|null`
  - `hedgeMazeCandidateValid(wx, wz, seed) -> {ok:true, minH, maxH, span}|{ok:false, why:string}`
  - `hedgeMazeBaseY(wx, wz, seed, geo) -> number`
  - `hedgeMazeOverlapsRegion(anchor, regionX, regionZ) -> boolean`
  - `inHedgeMazeFootprint(wx, wz, anchors) -> boolean`
  - `clearHedgeMazeCache() -> void`
  - 常量 `HEDGE_MAZE_MAX_GAP = 2400`、`HEDGE_MAZE_SEARCH_HALF_X = 900`、`HEDGE_MAZE_MIN_PATCH_CELLS = 100`、`HEDGE_MAZE_FLAT_SPAN = 3`、`HEDGE_MAZE_EXACT_BUDGET = 40`

- [ ] **Step 1: 写失败测试（8 seed 冻结表 + 方向 + 冲突）**

`src/tests/test-hedge-maze-gen.js`：
```js
// spec §4.3 冻结表，逐 seed 钉锚点
const FROZEN = [
  [12345, -57, -665], [31337, 615, -235], [777, 209, -403], [2026, 215, -396],
  [99999, 265, -348], [424242, -393, -379], [1, 535, -315], [88888, 66, -545],
];
for (const [seed, wx, wz] of FROZEN) {
  clearHedgeMazeCache();
  const a = computeHedgeMazeAnchor(seed);
  assertNotNull(a, `seed ${seed} 必须有解`);
  assertEqual(a.wx, wx, `seed ${seed} 锚点 x`);
  assertEqual(a.wz, wz, `seed ${seed} 锚点 z`);
  // ☠️ 方向：占地南缘必须在 city.minZ 之北，且净距 > 32（严格）
  const city = getCityBoundsForSeed(seed);
  assertTrue(a.wz + HEDGE_MAZE_LOCAL_MAX < city.minZ - CITY_TRANSITION_SIZE,
    '☠️ 净距判据方向抄反会让 8/8 seed 返回 null（结构永不生成、无报错）');
  // 占地逐格全 DESERT + 干燥
  for (let dz = -26; dz <= 26; dz++) for (let dx = -26; dx <= 26; dx++) {
    assertEqual(getBiome(a.wx + dx, a.wz + dz, seed), 'DESERT');
    assertTrue(generateHeight(a.wx + dx, a.wz + dz, seed) > SEA_Y);
  }
}
// 八类冲突：两轴 AND 判不重叠（☠️ 不是 max 当「净距」读）
// 确定性：同 seed 两次调用结果恒等
```

- [ ] **Step 2: 跑测试确认 FAIL**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-gen.js
```
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现锚点发现**

`src/gen/structures/hedge-maze.js` 照 `mystical-site.js` 同构，**四处刻意不同**：

1. **参照物是 City 不是丛林要塞**：`getCityBoundsForSeed(seed)`，纬度带取 `cityCx ± 900`（x 方向）
2. **方向是城北（−z）**：搜索窗 `zHi = city.minZ − HALF − CITY_TRANSITION_SIZE − 1`
   ☠️ **`−1` 是载荷性的**：既有判据是严格不等式（`jungle-fortress.js:126` 用 `>=` 即拒），
   含等号的窗会放进净距 == 32 的点（seed 31337 实测命中）
3. **biome 是 DESERT**，粗筛与精检都用它
4. **斑块内按 5 点极差排序**（中心 + 四角 `nativeHeightOf`），精检预算 40，`span ≤ 3` 即停
   ☠️ **单变量对照实测：不排序 6/8 seed 无解**（spec §4.2）

斑块排序：**最南缘降序** → `|x − cityCx|` 升序 → x 升序，取前 2 块。
`fixedBlockerAt` 八类：city / jungleFortress / wildenDen / ruinedCitadel / burningArena / arena / shallowTarn / **mysticalSite** / tarn（扫占地触及的全部 region）。
`hedgeMazeBaseY` 用通式 `max(nat + 1 − colMinNy + FLOOR_ROW)`（本座退化为 `max(nat)+1`，**仍保留通式**）。
坐标 memo 与 baseY 分开缓存（照妖巢/祭坛）。

- [ ] **Step 4: 跑测试确认 PASS**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-gen.js
npm run check
```
Expected: PASS；check exit 0。

- [ ] **Step 5: 负向验证**

用 `edit` 把方向改成城南（`zLo = city.maxZ + HALF + GAP`），读回确认，重跑 ⇒ 8/8 seed 必须返回 null。
再把 `−1` 去掉 ⇒ seed 31337 锚点必须漂移（`(615,−235)` → `(439,−234)`）。`cp` 还原。

- [ ] **Step 6: 提交**

```bash
git add src/gen/structures/hedge-maze.js src/tests/test-hedge-maze-gen.js \
  src/tests/index.html tools/test-tiers.mjs
git commit -m "feat: 树篱迷宫选址（城北第一块沙漠的最平 53×53 窗，8/8 seed 有解）"
```

---

### Task 5: 地表权威 + 逐列 sand 墩

**Files:**
- Create: `src/gen/structures/hedge-maze-terrain.js`
- Test: `src/tests/test-hedge-maze-piers.js`
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 4 的 `hedgeMazeBaseY`
- Produces:
  - `hedgeMazeGeometry(data) -> {colMinNy:Map, colMaxNy:Map, solid:Set, air:Set}`（WeakMap 缓存）
  - `noteHedgeMazeData(data) -> void`
  - `hedgeMazeSurfaceYAt(wx, wz, seed, anchor) -> number`（本座恒等 `nativeHeightOf`，无裙边）
  - `fillHedgeMazePiers(column, anchor, seed, registry, data) -> void`
  - `inHedgeMazeVegZone(wx, wz, anchors) -> boolean`
  - `HEDGE_MAZE_VEG_BAND = 8`

- [ ] **Step 1: 写失败测试**

`src/tests/test-hedge-maze-piers.js`（照 `test-mystical-site-gen.js:180-230` 的多 column 手法）：
```js
// 53×53 跨最多 5×5 = 25 个 column（☠️ column 是 16 格，不是 region 的 400）
// 手工 GEN：fillColumn + carveCaves + rasterizeStructure + fillHedgeMazePiers
// ☠️ 判据必须落在 fillHedgeMazePiers **之后**（写入前判会把正确实现判成 FAIL）
let floating = 0, wrongMat = 0;
for (const [ck, minNy] of geo.colMinNy) {
  // 从产物最低实心的下一格到自然地表之上，逐格必须实心且是 sand
  for (let wy = baseWy - 1; wy > nat; wy--) {
    if (col.blocks[idx] === 0) floating++;
    else if (col.blocks[idx] !== sandId) wrongMat++;
  }
}
assertEqual(floating, 0, '补墩后不得有露空格');
assertEqual(wrongMat, 0, '☠️ 墩材质必须是 sand（沙漠地表是 [sand,sand]），不是祭坛的 dirt');
// 墩永不覆盖产物格
// 地表权威与 nativeHeightOf 逐格相等（无裙边）
// 管理区 = 占地 + 8 格（用 LOCAL_MIN/MAX 而不是 ±HALF，与占地判据同口径）
```

- [ ] **Step 2: 跑测试确认 FAIL**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-piers.js
```
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现地形耦合**

`src/gen/structures/hedge-maze-terrain.js` 照 `mystical-site-terrain.js` 同构，**两处不同**：
1. 墩材质 **`sand`**（`registry.idOf('sand')`），理由：`SURFACE_BY_BIOME.DESERT = ['sand','sand']`
2. `VEG_BAND = 8` 的注释要写「用真实 `treeBox` 实测最大外伸 8（cherry/0 的 17×17）」

`fillHedgeMazePiers` 逐格守 `blocks[idx] === 0`；产物已以中心为原点 ⇒ **直接相加，不再减 HALF**。
`hedgeMazeSurfaceYAt` 恒返 `nativeHeightOf`（无裙边），**仍必须导出这一个权威函数**（红线 1）。

- [ ] **Step 4: 跑测试确认 PASS**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-piers.js
npm run check
```
Expected: PASS（25 个 column 的手工 GEN 实测 ~15ms）。

- [ ] **Step 5: 负向验证**

用 `edit` 把 `sandId` 改成 `dirtId` ⇒ `wrongMat` 必须 > 0。
再把守 `blocks[idx]===0` 去掉 ⇒ 「墩不覆盖产物」必须 FAIL。`cp` 还原。

- [ ] **Step 6: 提交**

```bash
git add src/gen/structures/hedge-maze-terrain.js src/tests/test-hedge-maze-piers.js \
  src/tests/index.html tools/test-tiers.mjs
git commit -m "feat: 树篱迷宫逐列 sand 墩与地表权威（零露空、零覆盖产物）"
```

---

### Task 6: GEN 装配（阶段 2.98）+ 植被避让（两处）

**Files:**
- Modify: `src/gen/structures/structure-json.js`（`STRUCTURE_FILES` 从 `HEDGE_MAZE_VARIANTS` 派生）
- Modify: `src/gen/structures/structure-layout.js`（layout 携带 `hedgeMaze`）
- Modify: `src/gen/structures/apply.js`（阶段 2.98 + 撒布剔除 + 阶段 3 让路 + **`giantAllowedAtFor`**）
- Test: `src/tests/test-hedge-maze-gen.js`（追加装配用例）
- Modify: `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 4 的锚点函数、Task 5 的墩与几何
- Produces: `layout.hedgeMaze`；`applyStructuresToColumn` 在阶段 2.98 写出迷宫

- [ ] **Step 1: 写失败的装配测试**

追加到 `test-hedge-maze-gen.js`：
```js
// ① STRUCTURE_FILES 注册（漏注册 ⇒ rasterizeStructure 静默 0 格）
assertEqual(STRUCTURE_FILES.hedgeMaze, 'hedge_maze.json');
// ② layout 跨 region 携带：占地触及的每个 region 都要有 hedgeMaze
// ③ ☠️ giantAllowedAtFor 在管理区内返 false（榕树在阶段 2.8 自己写方块）
const allowed = giantAllowedAtFor(layouts, cityLayout, seed);
assertFalse(allowed(anchor.wx, anchor.wz),
  '☠️ 只加阶段 3 的管理区拦不住榕树 —— 巨树在阶段 2.8 自己写方块');
assertFalse(allowed(anchor.wx + 26 + 8, anchor.wz), '管理区边界内也要拦');
assertTrue(allowed(anchor.wx + 26 + 9, anchor.wz), '管理区外不得误拦');
// ④ 真实 applyStructuresToColumn 后占地内逐名计数与产物一致
// ⑤ 撒布剔除：inHedgeMazeFootprint 内不撒布
```

- [ ] **Step 2: 跑测试确认 FAIL**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-gen.js
```
Expected: FAIL —— `STRUCTURE_FILES.hedgeMaze` undefined。

- [ ] **Step 3: 接线三处**

`structure-json.js`：照 `MYSTICAL_SITE_VARIANTS` 那段，从 `HEDGE_MAZE_VARIANTS` 派生。
`structure-layout.js`：`computeHedgeMazeAnchor(seed, hedgeMazeGeoOrNull())` + `hedgeMazeOverlapsRegion` 裁剪，
加进返回对象；`hedgeMazeGeoOrNull()` 用 `peekStructure('hedgeMaze')`。

`apply.js` **四处**：
1. **阶段 2.98**（祭坛 2.97 之后、空中 2.5 之前）：`await loadStructure('hedgeMaze')` → `noteHedgeMazeData` →
   `placementIntersects(HALF + VEG_BAND = 34)` → `baseY` 在此算（**不在 layout 层**）→
   `rasterizeStructure(..., baseY - (FLOOR_ROW - 1), ..., false)` → `fillHedgeMazePiers`
2. 阶段 2.7 撒布剔除：`if (inHedgeMazeFootprint(x, z, hmAnchors)) continue;`
3. 阶段 3 植被让路：`inHedgeMazeVegZone`（只抑制树/仙人掌，不抑制单格植物）
4. ☠️ **`giantAllowedAtFor`**：`if (inHedgeMazeVegZone(wx, wz, hmAnchorsForGiant)) return false;`

- [ ] **Step 4: 跑测试确认 PASS**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-gen.js
npm run check
npx playwright test tests/structure-gen.spec.mjs tests/mystical-site.spec.mjs
```
Expected: PASS；check exit 0（`check:arch` 会验 Worker 同构层无 three/fetch）。
☠️ **共享装配段的邻居 spec 必跑**：本 Task 改了 `apply.js` / `structure-layout.js`，
`structure-gen`（结构 GEN 同构性）与 `mystical-site`（紧邻的 2.97 阶段）都消费它。

- [ ] **Step 5: 负向验证**

用 `edit` 删掉 `giantAllowedAtFor` 里那行 ⇒ 测试 ③ 必须 FAIL。
再把阶段 2.98 整段移到阶段 3 之后 ⇒ 装配计数必须 FAIL（植被覆盖产物）。`cp` 还原。

- [ ] **Step 6: 提交**

```bash
git add src/gen/structures/structure-json.js src/gen/structures/structure-layout.js \
  src/gen/structures/apply.js src/tests/test-hedge-maze-gen.js tools/test-tiers.mjs
git commit -m "feat: 树篱迷宫 GEN 装配（阶段 2.98）与巨树/植被两处避让"
```

---

### Task 7: 瞬移落点 + 设置面板按钮

**Files:**
- Modify: `src/gen/structures/hedge-maze.js`（加 `HEDGE_MAZE_TELEPORT_GAP = 6` + `hedgeMazeTeleportPoint`）
- Modify: `src/core/game.js`（`teleportToHedgeMaze()`）
- Modify: `src/ui/settings-panel.js`（`TELEPORT_HEDGE_MAZE_LABEL = '迷宫'` + `_rowTeleport2` 追加 + reason 文案）
- Test: `src/tests/test-hedge-maze-teleport.js`
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 4 的锚点、Task 5 的 `hedgeMazeSurfaceYAt`
- Produces: `hedgeMazeTeleportPoint(seed) -> {x,y,z}|null`；`Game.teleportToHedgeMaze()`；DOM `#btn-teleport-hedge-maze`

- [ ] **Step 1: 写失败测试**

`src/tests/test-hedge-maze-teleport.js`：
```js
// 落点 = 占地**南缘**外 6 格（结构在城北 ⇒ 落点靠城那一侧），x 取锚点中线
const p = hedgeMazeTeleportPoint(seed);
assertEqual(p.x, a.wx && p.z === a.wz + HEDGE_MAZE_LOCAL_MAX + 6);
// ☠️ y 必须是地表权威+1，不是 baseY+1（落点比台面低 2~3 格，用 baseY 会悬空）
assertEqual(p.y, hedgeMazeSurfaceYAt(p.x, p.z, seed, a) + 1);
assertNotEqual(p.y, a.floorY + 1, '☠️ 不得用 baseY+1');
// 8 seed 普查：落点全 DESERT、5×5 邻域全干燥
// 没有迷宫的 seed 返回 null（不抛）
```

- [ ] **Step 2: 跑测试确认 FAIL**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-teleport.js
```
Expected: FAIL —— `hedgeMazeTeleportPoint` 未定义。

- [ ] **Step 3: 实现落点与按钮**

`hedge-maze.js` 加 `HEDGE_MAZE_TELEPORT_GAP = 6` 与 `hedgeMazeTeleportPoint(seed)`（照 `mysticalSiteTeleportPoint`，
方向换成 **南缘** `a.wz + LOCAL_MAX + GAP`）。

`game.js` 加 `teleportToHedgeMaze()`：消费落点唯一权威，**不复算**；失败 reason `'no-hedge-maze'`。

`settings-panel.js`：
- `export const TELEPORT_HEDGE_MAZE_LABEL = '迷宫';`（2 字，同第二排既有口径）
- `_rowTeleport2()` 里 **紧跟祭坛之后** `mk2(TELEPORT_HEDGE_MAZE_LABEL, 'btn-teleport-hedge-maze', ...)`
- reason 文案 `case 'no-hedge-maze': return '这个世界里没有生成迷宫';`

☠️ **不得塞进第一排**：`_rowTeleport` 固定 9 个，第 10 个无论几字都折行（用户 2026-12-01 裁定）。

- [ ] **Step 4: 跑测试确认 PASS**

```bash
node tools/run-unit-node.mjs --only=test-hedge-maze-teleport.js
npm run check
```
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/gen/structures/hedge-maze.js src/core/game.js src/ui/settings-panel.js \
  src/tests/test-hedge-maze-teleport.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat: 树篱迷宫瞬移落点与设置面板「迷宫」按钮（祭坛右侧）"
```

---

### Task 8: E2E 验收（真实 Worker + 真实按钮 + 像素 + 真实世界 BFS）

**Files:**
- Create: `tests/hedge-maze.spec.mjs`
- Modify: `tools/test-tiers.mjs`（spec 归档）
- Modify: `docs/roadmap.md`（版本行）、`docs/pitfalls.md`（三条新坑）

**Interfaces:**
- Consumes: 全部前序 Task

- [ ] **Step 1: 写 spec（三个用例）**

`tests/hedge-maze.spec.mjs` 照 `tests/mystical-site.spec.mjs` 同构（`READY` / `STABLE` / `gotoAndLoad`）：

**用例①「真实 Worker GEN 写出 4848 格 + 栅栏 7 形态 + 台阶 4 朝向保真」**
- `?vd=8&seed=12345&skybox=0&ambient=0`，`gotoAndLoad` 到锚点
- 读真实 column 的方块 + meta，逐名计数对 spec §3.5 的 12 项
- **逐掩码**对 `{0:10,1:7,2:4,4:7,5:1,8:4,15:4}`、**逐 orient** 对 `{0:15,1:17,2:15,3:17}`
- 墩格全是 `sand`

**用例②「真实世界 BFS：从占地外走到中心喷泉外圈」**
- 在真实 column 上跑 BFS（判据与 `physics.js` 同源：脚 ny、头 ny+1，`PLAYER_HEIGHT=1.8`）
- 起点取占地南缘外 6 格（瞬移落点），断言可达中心喷泉外圈
- 连通率 ≥99%

**用例③「「迷宫」按钮在祭坛右侧，瞬移后玩家站在地上」**
- 从**真实按钮**点击进入（`page.click('#btn-teleport-hedge-maze')`）
- 断言：同父容器、`offsetTop` 与祭坛相同、`offsetLeft` 大于祭坛、DOM 顺序紧随
- 第二排 4 个按钮**不折行**（`getClientRects().length === 1`）、面板无纵向滚动
- 瞬移后 `player.physics.onGround === true`，脚 y == `hedgeMazeSurfaceYAt + 1`

**Tier 4 像素**（用例①内）：占地内 **g>r 像素占比**（沙地 r>g、迷宫 g>r，spec §3.8）。
冻五个动态源；先藏掉自带同色的宿主实体。

- [ ] **Step 2: 跑 spec**

```bash
npx playwright test tests/hedge-maze.spec.mjs
```
Expected: 3 用例 PASS。☠️ 计时型断言若红，用 **HEAD 副本 + 交替对照**定性，**不改阈值**。

- [ ] **Step 3: 容量与性能实测（spec §8.2 的未核项）**

```bash
npm run bench -- --check
```
Expected: 无回退 >10%。☠️ **`docs/m3-baseline.*` 若被改动必须 `git checkout` 恢复**（不带 `--check` 才会重写，但仍要核对）。
记录实测 `genP95` / cutout 峰值 / `gpuVertexBytes` 到 roadmap。
☠️ **数字与 spec 冻结值不符时停下报告**，不擅自改断言。

- [ ] **Step 4: 文档落库**

`docs/roadmap.md` 加版本行（照祭坛那行的格式：改了什么 + 实测数据 + 未核项）。
`docs/pitfalls.md` 加三条：
1. **入口误判**：64 格 stairs 是小水池围边不是入口；BFS 起点取台阶格会得「可达 1 格」假阴性
2. **净距严格性**：既有判据是 `>=` 即拒 ⇒ 搜索窗上界要 `−1`，含等号会放进边界点
3. **几何外伸判据**：必须走真实 `treeBox`，手工扫 `blocks[i]` 取 max 会漏减 anchor / 漏走 `rotateCell`（本轮实测错得 32 vs 真值 8）

- [ ] **Step 5: 提交**

```bash
git add tests/hedge-maze.spec.mjs tools/test-tiers.mjs docs/roadmap.md docs/pitfalls.md
git commit -m "test: 树篱迷宫 E2E 验收（真实 GEN + 真实世界 BFS + 按钮 + 像素）"
```

---

## 交付后的观感裁定（交用户）

落地后请用户实玩裁定三条（spec §8.2 的未核项，**数值达标不等于观感达标**）：

1. **沙墩土台**：跨界落差 max 3（祭坛是 4，已验收）。若觉得陡，加 3 格裙边只多 160~180 格（spec §4.1 的 D 案）。
2. **台阶转角近似**：八个小水池围边四角没有凹口（32 格 / 50%）。若觉得假，新造转角几何属 Tier 1 新几何，成本上一档。
3. **云杉塔冠色档**：本座取 `native_leaves_spruce_deep`（均色 `[28,84,41]`）。若觉得太暗可换 `warm`/`pale`（`[46,88,69]`/`[39,113,54]`），属可逆参数。

☠️ **用户说「现在的样子已经很好了」时**，把对应条目从「已知未修」改成「用户验收形态」，
用例名/注释/pitfalls/commit 四处同步，**只改措辞不改断言数值**。