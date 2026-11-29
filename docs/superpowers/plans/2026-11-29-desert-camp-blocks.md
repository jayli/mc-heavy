# Desert Camp 方块声明与几何 Implementation Plan (P1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans（用户已指定 Native 内联 + 分支 `feat/desert-camp`，不用 worktree）。Steps use checkbox (`- [ ]`) syntax.

**Goal:** 给沙漠兵营地带加 **53 项**方块声明与 10 样几何（4 样 cherry-pick + 6 样新建），让 P0 烘焙的 29 张贴图有方块承载，且全部进背包。

**Architecture:** 分 5 批提交，每批一个可独立验收的交付物：① 4 样 cherry-pick 几何 + 栅栏/墙/火把/铁栏杆 9 项声明 → ② 6 样新几何 + 门/活板门/梯子/按钮/营火 7 项声明 → ③ 砂岩系 4 整块 + 台阶半砖 updown 变体 + 砂岩墙（27 项） → ④ 整块杂项 10 项 → ⑤ 贴图映射补齐 + icons 重烘 + 全链路验证。几何全部用既有 `boxQuads` 拼，尺寸从 MC `blocks_models.json` 的 `elements` 实测取。

**Tech Stack:** 无新依赖。`src/mesh/mesher.js` 的 `TEMPLATES` + `src/voxel/blocks-data.js` 的 `BLOCKS` + `src/voxel/faces-data.js` 的 `FACES_DATA`。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md`（§2.12 几何需求 / §2.13 容量 / §4.2 声明口径 / §4.3 几何 / §4.6 有意偏离）
**前序:** `docs/superpowers/plans/2026-11-29-desert-camp-textures.md`（P0 已完成，29 张贴图在 `assets/textures/`）

## Global Constraints

- **末尾追加**：`BLOCKS` 前 **159** 项的 `fingerprintOfPrefix(159)` 必须仍为 **`16d99151`**（实测当前全量指纹）。旧存档按数字 id 读，中间插入/删除/换序会清档。
- **非 box 几何必须显式 `"opaque":false`**（走 cutout）。**唯一例外**：实心石墙 `stone_brick_wall` / `cobblestone_wall` / `sandstone_wall` 要挡视线与弹丸 ⇒ `opaque:true`（`opaqueTable=1` 的四项后果：面剔除 / AO / blocklight / 炮塔 LOS 与弹丸阻挡）。
- **半砖 `orientationModes:0`，台阶 `orientationModes:4`**（照既有 `sand_slab`/`sand_step`）。上下翻由**两个方块**表达（`*_updown`），不靠 orient。
- **台阶复用既有几何**：正置用 `cobblestone_step`，倒置用 `planks_step_updown`（**不是** `cobblestone_step_updown` —— 后者是「上下颠倒+水平镜像」，会让 top/bottom 的 orient 表差一个镜像）。
- **`shadowCast:false` 的排除集合是封闭集**（`check-data.mjs:1516` 的 `EXPECTED_NO_CAST` 14 项）。新方块**一律不标** —— MC 原版火把/门/梯子本就投影。多标会让门禁红。
- **`solid:false` 的新方块必须进 `FLAT_BLOCKS`**（`tools/icon-fingerprint.mjs:85`），否则 `[形状权威]` 判「会渲成立方体」。
- 火把 `emissive:14`（MC 原版值）、营火 `emissive:15`、`solid:false`（无碰撞箱，照 `hanging_lamp`）。
- **`ds:true`（双面）用于零厚度薄片**（梯子），否则从背面看不见。
- **逐部件自发光**：火把头 `em:true` / 杆 `em:false`（照 `hanging_lamp` 的 `uvRegion` + `em` 分区）。整根都吃 emissive 会变成一根发光棒。
- 每批跑 `npm run check`；改方块数后跑 `npx playwright test tests/unit-fast.spec.mjs`（`test-inventory-ui.js` 需 DOM，不在 Node 白名单）。**不跑全套**。
- ⚠️ **已知既有失败**：浏览器轻档有 12 例 `node:fs` 失败（`test-wet-surface` 1 / `test-puddle-reflect` 2 / `test-cloud-shade` 9），main 上同样红。**判据看「failed 是否仍为 12 且分布不变」**，不是看 exit 0。
- 提交按具体文件名 stage，Conventional Commits。

## Review Focus

1. **前缀指纹位移** —— 中间插入一项会让 159 之后的 id 全部错位，玩家手工建造被清。判据：Task 1 Step 4 的前缀指纹断言（每批都跑）。
2. **`opaque` 漏写导致台阶进 opaque 通道** —— 非 box 几何默认 `opaqueTable=1` 会剔邻居面 + 挡炮塔 LOS，画面出现空洞且玩法变。判据：Task 1/3 的逐项 `opaque` 断言。
3. **倒置台阶用了镜像几何** —— `cobblestone_step_updown` 与 `planks_step_updown` 差一个水平镜像，orient 表共用时朝向全错。判据：Task 3 的几何名断言 + 高侧方向一致性。
4. **`solid:false` 漏进 FLAT_BLOCKS** —— 图标被渲成实心立方体（火把变方块）。判据：Task 2 Step 5 的 `check:data [形状权威]`。
5. **多标 `shadowCast:false`** —— 排除集合是封闭集，多标让地形不投影。判据：每批 `npm run check` 的 `[阴影投射]`。

---

## File Structure

| 文件 | 改动 |
|---|---|
| `src/mesh/mesher.js` | `TEMPLATES` 加 10 样几何（fence/wall/bars/torch + ladder/door/trapdoor/button/campfire/sign） |
| `src/voxel/blocks-data.js` | 末尾追加 50 项 |
| `src/voxel/faces-data.js` | 50 项的六面贴图映射 |
| `tools/icon-fingerprint.mjs` | `FLAT_BLOCKS` 加新的 `solid:false` 项 |
| `src/tests/test-camp-blocks.js` | 新建：声明契约 / 几何存在性 / 前缀指纹 / 通道归属 |
| `src/tests/index.html` + `tools/test-tiers.mjs` | 注册新单测 |
| `assets/icons-atlas.png` + `assets/icons.json` | 末批重烘 |

---

### Task 1: 4 样 cherry-pick 几何 + 9 项声明（栅栏/墙/火把/铁栏杆）

**Files:**
- Modify: `src/mesh/mesher.js`（`TEMPLATES` 加 fence/wall/bars/torch）
- Modify: `src/voxel/blocks-data.js`（末尾 9 项）
- Modify: `src/voxel/faces-data.js`（9 项映射）
- Modify: `tools/icon-fingerprint.mjs`（`FLAT_BLOCKS` 加 torch/wall_torch）
- Create: `src/tests/test-camp-blocks.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: P0 的 29 张贴图（本任务用 `Stone_Bricks`/`Cobblestone`/`Oak_Planks`/`dark_planks`/`iron`/`procedural/handrail` 既有图）
- Produces: `TEMPLATES.fence` / `.wall` / `.bars` / `.torch`（各是 quad 数组）；9 个方块名供后续任务引用：`oak_fence` `dark_oak_fence` `stone_brick_wall` `cobblestone_wall` `iron_bars` `torch` `wall_torch` `oak_fence_gate` `dark_oak_fence_gate`

- [x] **Step 1: 写失败测试**

Create `src/tests/test-camp-blocks.js`，import `{ BLOCKS }` / `{ TEMPLATES }` / `{ FACES_DATA }` / `{ createRegistry }` / `{ FLAT_BLOCKS }`（后者从 `tools/icon-fingerprint.mjs` —— ⚠️ 它依赖 `node:fs`，**浏览器不能 import**；改为在测试里内联一份期望名单并断言 `check:data` 会核，或只测 `solid:false ⇒ geometry 非 box`）。

必须有的用例：
```js
test('camp: 4 样 cherry-pick 几何都在 TEMPLATES 里', () => {
  for (const g of ['fence', 'wall', 'bars', 'torch']) {
    assertNotNull(TEMPLATES[g], `TEMPLATES.${g} 缺失`);
    assertTrue(TEMPLATES[g].length > 0);
  }
});

test('camp: 9 项声明存在且 geometry 指向真实模板', () => {
  const names = ['oak_fence','dark_oak_fence','stone_brick_wall','cobblestone_wall','iron_bars','torch','wall_torch','oak_fence_gate','dark_oak_fence_gate'];
  for (const n of names) {
    const def = BLOCKS.find((b) => b.name === n);
    assertNotNull(def, `${n} 未声明`);
    assertNotNull(TEMPLATES[def.geometry], `${n} 的 geometry ${def.geometry} 无模板`);
  }
});

test('camp: 实心石墙 opaque:true，其余非 box 一律 opaque:false', () => {
  const solidWalls = ['stone_brick_wall','cobblestone_wall'];
  const nonSolid = ['oak_fence','dark_oak_fence','iron_bars','torch','wall_torch','oak_fence_gate','dark_oak_fence_gate'];
  for (const n of solidWalls) assertEqual(BLOCKS.find((b) => b.name === n).opaque, true, `${n} 要挡视线与弹丸`);
  for (const n of nonSolid) assertEqual(BLOCKS.find((b) => b.name === n).opaque, false, `${n} 必须显式 opaque:false`);
});

test('camp: 火把 emissive=14 且 solid=false；墙与栅栏 solid=true', () => {
  for (const n of ['torch','wall_torch']) {
    const d = BLOCKS.find((b) => b.name === n);
    assertEqual(d.emissive, 14); assertEqual(d.solid, false);
  }
  for (const n of ['oak_fence','stone_brick_wall','iron_bars']) assertEqual(BLOCKS.find((b) => b.name === n).solid, true);
});

test('camp: 新方块一律不标 shadowCast:false（排除集合是封闭集）', () => {
  const names = [...9 项...];
  for (const n of names) assertTrue(BLOCKS.find((b) => b.name === n).shadowCast !== false, `${n} 多标了 shadowCast:false`);
});

test('camp: 前 159 项前缀指纹仍为 16d99151（末尾追加不清档）', () => {
  const reg = createRegistry();
  for (const d of BLOCKS) reg.register(d.name, d);
  reg.freeze();
  assertEqual(reg.fingerprintOfPrefix(159), '16d99151');
});

test('camp: 火把几何逐部件自发光（头 em:true / 杆 em:false）', () => {
  const qs = TEMPLATES.torch;
  assertTrue(qs.some((q) => q.em === true), '火炬头必须 em:true');
  assertTrue(qs.some((q) => q.em === false), '木杆必须 em:false（否则整根发光像发光棒）');
});
```

- [x] **Step 2: 注册单测两处**

`src/tests/index.html` 加 `import './test-camp-blocks.js';`（在 camp-textures 后）；`tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE` 加 `'test-camp-blocks.js',`

- [x] **Step 3: 跑测试确认 RED**

Run: `node tools/run-unit-node.mjs`
Expected: FAIL —— `TEMPLATES.fence 缺失` / `oak_fence 未声明`

- [x] **Step 4: 加 4 样几何（从 town 分支取，尺寸已验）**

Modify `src/mesh/mesher.js` 的 `TEMPLATES`，在 `horizontal_pillar` 后插入：
```js
fence: [
  ...boxQuads(0.35, 0, 0.35, 0.65, 1, 0.65),
  ...boxQuads(0, 0.6, 0.425, 1, 0.75, 0.575),
  ...boxQuads(0, 0.25, 0.425, 1, 0.4, 0.575),
],
wall: [
  ...boxQuads(0.35, 0, 0.35, 0.65, 1, 0.65),
  ...boxQuads(0.25, 0.75, 0.25, 0.75, 1, 0.75),
],
bars: [
  ...boxQuads(0, 0.9, 0.45, 1, 1, 0.55),
  ...boxQuads(0, 0, 0.45, 1, 0.1, 0.55),
  ...boxQuads(0.15, 0.1, 0.45, 0.25, 0.9, 0.55),
  ...boxQuads(0.45, 0.1, 0.45, 0.55, 0.9, 0.55),
  ...boxQuads(0.75, 0.1, 0.45, 0.85, 0.9, 0.55),
],
torch: [
  ...boxQuads(0.45, 0, 0.45, 0.55, 0.5, 0.55).map((q) => ({ ...q, em: false })),
  ...boxQuads(0.425, 0.5, 0.425, 0.575, 0.6, 0.575).map((q) => ({ ...q, em: true })),
],
```
注释说明：四者都是「沿 X 的一排」语义靠 orient 转向（同 handrailA）；横杆沿 X 贯通整格否则相邻栅栏有缝；wall 压顶宽于柱否则只是柱子；torch 逐部件 em 的理由。**栅栏宽度 8/16 比 MC 的 4/16 宽是有意偏离**（spec §4.6）。

- [x] **Step 5: 加 9 项声明**

Modify `src/voxel/blocks-data.js` 末尾（`purpur_block` 后）：
```js
{"name":"oak_fence","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"fence"},
{"name":"dark_oak_fence","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"fence"},
{"name":"stone_brick_wall","solid":true,"cullMode":"opaque","opaque":true,"orientationModes":4,"geometry":"wall"},
{"name":"cobblestone_wall","solid":true,"cullMode":"opaque","opaque":true,"orientationModes":4,"geometry":"wall"},
{"name":"iron_bars","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"bars"},
{"name":"torch","solid":false,"cullMode":"cutout","opaque":false,"emissive":14,"orientationModes":4,"geometry":"torch"},
{"name":"wall_torch","solid":false,"cullMode":"cutout","opaque":false,"emissive":14,"orientationModes":4,"geometry":"torch"},
{"name":"oak_fence_gate","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"fence"},
{"name":"dark_oak_fence_gate","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"fence"},
```
⚠️ 栅栏门复用 `fence` 几何是**有意偏离**（本仓无开合状态机，spec §4.6）。

- [x] **Step 6: 加贴图映射 + FLAT_BLOCKS**

Modify `src/voxel/faces-data.js`：`oak_fence:'Oak_Planks'` / `dark_oak_fence:'dark_planks'` / `stone_brick_wall:'Stone_Bricks'` / `cobblestone_wall:'Cobblestone'` / `iron_bars:'iron'` / `torch:'procedural/handrail'` / `wall_torch:'procedural/handrail'` / `oak_fence_gate:'Oak_Planks'` / `dark_oak_fence_gate:'dark_planks'`
Modify `tools/icon-fingerprint.mjs` 的 `FLAT_BLOCKS`：加 `'torch', 'wall_torch'`（两项 `solid:false`）

- [x] **Step 7: 跑测试确认 GREEN + 门禁**

Run: `node tools/run-unit-node.mjs` → PASS
Run: `npm run check` → exit 0，`[形状权威]` / `[阴影投射]` / `[物品集合]` 全绿
⚠️ `[图标过期]` 会红（新方块无图标）—— **这是预期的**，末批 Task 5 跑 `npm run icons` 才消。若此批就要绿，先跑 icons。

- [x] **Step 8: 前缀指纹与图标**

Run: `npm run icons`（新方块进背包需要图标）
Run: `npm run check` → exit 0 全绿

- [x] **Step 9: Commit**

```bash
git add src/mesh/mesher.js src/voxel/blocks-data.js src/voxel/faces-data.js tools/icon-fingerprint.mjs src/tests/test-camp-blocks.js src/tests/index.html tools/test-tiers.mjs assets/icons-atlas.png assets/icons.json
git commit -m "feat(desert-camp): 4 样几何 + 栅栏/墙/火把/铁栏杆 9 项方块声明"
```

---

### Task 2: 6 样新几何 + 7 项声明（门/活板门/梯子/按钮/营火）

**Files:**
- Modify: `src/mesh/mesher.js`（TEMPLATES 加 ladder/door/trapdoor/button/campfire/sign）
- Modify: `src/voxel/blocks-data.js`（末尾 7 项）
- Modify: `src/voxel/faces-data.js`
- Modify: `tools/icon-fingerprint.mjs`（FLAT_BLOCKS 加 ladder/campfire/oak_wall_sign）
- Modify: `src/tests/test-camp-blocks.js`

**Interfaces:**
- Consumes: Task 1 的测试文件与注册
- Produces: `TEMPLATES.ladder` / `.door` / `.trapdoor` / `.button` / `.campfire` / `.sign`；7 个方块名：`ladder` `oak_door` `spruce_door` `oak_trapdoor` `oak_button` `campfire` `oak_wall_sign`

- [x] **Step 1: 追加失败测试**

在 `test-camp-blocks.js` 追加：
```js
test('camp: 6 样新几何都在 TEMPLATES 里', () => {
  for (const g of ['ladder','door','trapdoor','button','campfire','sign']) assertNotNull(TEMPLATES[g]);
});

test('camp: 梯子是零厚度双面薄片（ds:true，否则背面看不见）', () => {
  const qs = TEMPLATES.ladder;
  assertTrue(qs.every((q) => q.ds === true), '梯子所有 quad 必须 ds:true');
});

test('camp: 门厚 3/16、活板门厚 3/16（MC elements 实测）', () => {
  const span = (qs, axis) => {
    const i = { x: 0, y: 1, z: 2 }[axis];
    let lo = Infinity, hi = -Infinity;
    for (const q of qs) for (const v of q.v) { if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
    return hi - lo;
  };
  assertTrue(Math.abs(span(TEMPLATES.door, 'x') - 3 / 16) < 1e-6, '门厚必须 3/16');
  assertTrue(Math.abs(span(TEMPLATES.trapdoor, 'y') - 3 / 16) < 1e-6, '活板门厚必须 3/16');
});

test('camp: 营火 5 个部件（4 根木条 + 中央底板）', () => {
  // 5 个 boxQuads × 6 面 = 30 quad
  assertEqual(TEMPLATES.campfire.length, 30);
});

test('camp: 营火 emissive=15 且 solid=false；门/活板门/梯子 solid=true', () => {
  const c = BLOCKS.find((b) => b.name === 'campfire');
  assertEqual(c.emissive, 15); assertEqual(c.solid, false);
  for (const n of ['oak_door','spruce_door','oak_trapdoor','ladder']) assertEqual(BLOCKS.find((b) => b.name === n).solid, true);
});

test('camp: 7 项新声明的非 box 几何都显式 opaque:false', () => {
  for (const n of ['ladder','oak_door','spruce_door','oak_trapdoor','oak_button','campfire','oak_wall_sign'])
    assertEqual(BLOCKS.find((b) => b.name === n).opaque, false);
});
```
⚠️ 门厚断言要读真实几何变量算 bbox，不写死魔数 —— 用 `Math.min/max` 遍历 `q.v` 的 x/y 分量。

- [x] **Step 2: 跑测试确认 RED**

Run: `node tools/run-unit-node.mjs` → FAIL（`TEMPLATES.ladder` 缺失）

- [x] **Step 3: 加 6 样几何（尺寸从 MC elements 换算 /16）**

| 几何 | MC elements | 本仓 boxQuads |
|---|---|---|
| `ladder` | `[0,0,15.2]→[16,16,15.2]` | 单 quad，z=0.95，`ds:true`（零厚度） |
| `door` | `[0,0,0]→[3,16,16]` | `boxQuads(0, 0, 0, 0.1875, 1, 1)` |
| `trapdoor` | `[0,0,0]→[16,3,16]` | `boxQuads(0, 0, 0, 1, 0.1875, 1)` |
| `button` | `[5,0,6]→[11,2,10]` | `boxQuads(0.3125, 0, 0.375, 0.6875, 0.125, 0.625)` |
| `campfire` | 5 段（见下） | 5 个 boxQuads |
| `sign` | 牌面薄片 + 柱 | `boxQuads(0.45,0,0.45,0.55,0.6,0.55)` + 牌面 `boxQuads(0.1,0.6,0.45,0.9,0.95,0.55)` |

`campfire` 的 5 段（MC `campfire_off` elements，逐段 /16）：
```js
campfire: [
  ...boxQuads(0.0625, 0, 0, 0.3125, 0.25, 1),
  ...boxQuads(0, 0.1875, 0.6875, 1, 0.4375, 0.9375),
  ...boxQuads(0.6875, 0, 0, 0.9375, 0.25, 1),
  ...boxQuads(0, 0.1875, 0.0625, 1, 0.4375, 0.3125),
  ...boxQuads(0.3125, 0, 0, 0.6875, 0.0625, 1),
],
```
⚠️ `ladder` 零厚度不能用 `boxQuads`（它造 6 面闭合盒），要手写单 quad `{v:[[0,0,0.95],[1,0,0.95],[1,1,0.95],[0,1,0.95]], face:4, ds:true}`（照 `lilypad` 的单 quad 写法）。

- [x] **Step 4: 加 7 项声明 + 贴图映射 + FLAT_BLOCKS**

声明（`oak_door`/`spruce_door` 用 `door` 几何 om=4；`oak_trapdoor` 用 `trapdoor` om=4；`oak_button` 用 `button` om=4；`ladder` 用 `ladder` om=4；`campfire` 用 `campfire` om=0 emissive=15 solid=false；`oak_wall_sign` 用 `sign` om=4 solid=false）
贴图：`ladder:'ladder'` / `oak_door:['oak_door_bottom',...]`（六面同图简化，用 `oak_door_bottom`）/ `spruce_door:'spruce_door_bottom'` / `oak_trapdoor:'oak_trapdoor'` / `oak_button:'Oak_Planks'` / `campfire:'campfire_log'` / `oak_wall_sign:'Oak_Planks'`
FLAT_BLOCKS 加 `'ladder'`? —— ⚠️ **ladder 是 solid:true**，不进；只加 `'campfire', 'oak_wall_sign'`

- [x] **Step 5: GREEN + 门禁 + icons**

Run: `node tools/run-unit-node.mjs` → PASS
Run: `npm run icons && npm run check` → exit 0，`[形状权威]` 绿（Review Focus #4）

- [x] **Step 6: Commit**

```bash
git add src/mesh/mesher.js src/voxel/blocks-data.js src/voxel/faces-data.js tools/icon-fingerprint.mjs src/tests/test-camp-blocks.js assets/icons-atlas.png assets/icons.json
git commit -m "feat(desert-camp): 6 样新几何 + 门/活板门/梯子/按钮/营火/挂牌 7 项声明"
```

---

### Task 3: 砂岩系与台阶半砖变体 27 项

**Files:**
- Modify: `src/voxel/blocks-data.js`（末尾 27 项）
- Modify: `src/voxel/faces-data.js`
- Modify: `src/tests/test-camp-blocks.js`

**Interfaces:**
- Consumes: P0 的 5 张砂岩贴图；既有 `cobblestone_step` / `planks_step_updown` / `half_block` / `half_block_updown` 几何
- Produces: 27 个方块名（砂岩 4 整块 + `sandstone_stairs(_updown)` + `sandstone_slab(_updown)` + `sandstone_wall` + `cut_sandstone_slab(_updown)` + `smooth_sandstone_stairs(_updown)` + `smooth_sandstone_slab(_updown)` + `stone_brick_stairs(_updown)` + `stone_brick_slab(_updown)` + `oak_slab(_updown)` + `dark_oak_slab(_updown)` + `diorite_stairs(_updown)` + `dark_oak_stairs(_updown)`）

**实核清单（27 项，已核对无重名）**：
- 整块 4：`sandstone` `cut_sandstone` `chiseled_sandstone` `smooth_sandstone`
- 台阶 5 种 × 2 = 10：`sandstone_stairs` `smooth_sandstone_stairs` `stone_brick_stairs` `diorite_stairs` `dark_oak_stairs`（各含 `_updown`）
- 半砖 6 种 × 2 = 12：`sandstone_slab` `cut_sandstone_slab` `smooth_sandstone_slab` `stone_brick_slab` `oak_slab` `dark_oak_slab`（各含 `_updown`）
- 墙 1：`sandstone_wall`

- [x] **Step 1: 追加失败测试**

```js
test('camp: 砂岩系 4 整块用 P0 烘焙的贴图', () => {
  for (const [n, tile] of [['sandstone','sandstone'],['cut_sandstone','cut_sandstone'],['chiseled_sandstone','chiseled_sandstone'],['smooth_sandstone','sandstone_top']]) {
    assertNotNull(BLOCKS.find((b) => b.name === n));
    // FACES_DATA 的顶面必须是砂岩图（不是 sand）
  }
});

test('camp: 倒置台阶用 planks_step_updown 而非 cobblestone_step_updown（镜像陷阱）', () => {
  for (const n of BLOCKS.filter((b) => b.name.endsWith('_stairs_updown')).map((b) => b.name)) {
    const g = BLOCKS.find((b) => b.name === n).geometry;
    assertTrue(g === 'planks_step_updown' || g === 'cobblestone_step_updown');
  }
  // 本期新增的必须全用 planks_step_updown
  const added = ['sandstone_stairs_updown','smooth_sandstone_stairs_updown','stone_brick_stairs_updown','diorite_stairs_updown','dark_oak_stairs_updown'];
  for (const n of added) assertEqual(BLOCKS.find((b) => b.name === n).geometry, 'planks_step_updown', `${n} 用了镜像几何会让 orient 表错`);
});

test('camp: 半砖 om=0，台阶 om=4', () => {
  for (const b of BLOCKS.filter((b) => /_slab(_updown)?$/.test(b.name) && b.name.includes('sandstone'))) assertEqual(b.orientationModes, 0);
  for (const n of ['sandstone_stairs','stone_brick_stairs']) assertEqual(BLOCKS.find((b) => b.name === n).orientationModes, 4);
});

test('camp: sandstone_wall 是 opaque:true（实心石墙挡 LOS）', () => {
  assertEqual(BLOCKS.find((b) => b.name === 'sandstone_wall').opaque, true);
});
```

- [x] **Step 2: RED**

Run: `node tools/run-unit-node.mjs` → FAIL

- [x] **Step 3: 加 27 项声明**

砂岩整块 4 项照 `stone` 口径（solid+opaque+box+om:0）；`sandstone` 六面 `[sandstone, sandstone, sandstone_top, sandstone_bottom, sandstone, sandstone]`（MC `cube_bottom_top`）；`cut_sandstone`/`chiseled_sandstone` 侧面各自图 + 顶底 `sandstone_top`；`smooth_sandstone` 六面全 `sandstone_top`。
台阶正置 `geometry:"cobblestone_step"` om=4，倒置 `geometry:"planks_step_updown"` om=4，全 `opaque:false`。
半砖正置 `half_block` om=0，倒置 `half_block_updown` om=0，全 `opaque:false`。
`sandstone_wall` 用 `wall` 几何 `opaque:true`，贴图 `sandstone`（**侧面，不是 top** —— MC `template_wall_post` 的 `wall` 键）。

- [x] **Step 4: GREEN + icons + check**

Run: `node tools/run-unit-node.mjs && npm run icons && npm run check` → 全绿

- [x] **Step 5: Commit**

```bash
git add src/voxel/blocks-data.js src/voxel/faces-data.js src/tests/test-camp-blocks.js assets/icons-atlas.png assets/icons.json
git commit -m "feat(desert-camp): 砂岩系与台阶半砖变体 27 项声明（倒置统一用非镜像几何）"
```

---

### Task 4: 整块杂项 10 项

**Files:**
- Modify: `src/voxel/blocks-data.js`（末尾 10 项）
- Modify: `src/voxel/faces-data.js`
- Modify: `src/tests/test-camp-blocks.js`

**Interfaces:**
- Consumes: P0 的桶/工作台/熔炉/靶子/南瓜贴图
- Produces: `barrel` `crafting_table` `furnace` `target` `pumpkin` `coarse_dirt` `polished_andesite` `dirt_path` `gravel` `spruce_planks` `white_bed`? / `gray_bed`? / `red_bed`?

⚠️ **床与挂牌已在 spec §4.1 裁定映射到既有方块，不新增声明**。故本任务实际是 **10 项整块**：`barrel` `crafting_table` `furnace` `target` `pumpkin` `coarse_dirt` `polished_andesite` `dirt_path` `gravel` `spruce_planks`。
（`gravel`/`spruce_planks`/`dirt_path` 在 town 分支有先例，本仓当前无。）

- [x] **Step 1: 追加失败测试**

```js
test('camp: 10 项整块都是 box + solid + opaque', () => {
  for (const n of ['barrel','crafting_table','furnace','target','pumpkin','coarse_dirt','polished_andesite','dirt_path','gravel','spruce_planks']) {
    const d = BLOCKS.find((b) => b.name === n);
    assertNotNull(d); assertEqual(d.geometry, 'box'); assertEqual(d.solid, true); assertEqual(d.cullMode, 'opaque');
  }
});

test('camp: 有朝向的多面方块 om=4（barrel/furnace/crafting_table/pumpkin）', () => {
  for (const n of ['barrel','furnace','crafting_table','pumpkin']) assertEqual(BLOCKS.find((b) => b.name === n).orientationModes, 4);
});

test('camp: 熔炉正面用 furnace_front（不是六面同图）', () => {
  const f = FACES_DATA.furnace;
  assertTrue(Array.isArray(f), 'furnace 必须是六面数组');
  assertTrue(f.includes('furnace_front'), '必须含正面图');
});
```

- [x] **Step 2: RED → 实现 → GREEN**

贴图映射（MC 模型实测）：
- `barrel`: `[barrel_side ×4, barrel_top, barrel_bottom]`（om=4）
- `furnace`: `[furnace_side, furnace_side, furnace_top, furnace_side, furnace_front, furnace_side]`（om=4，正面在 +Z）
- `crafting_table`: `[crafting_table_side, crafting_table_side, crafting_table_top, Oak_Planks, crafting_table_front, crafting_table_side]`
- `pumpkin`: `[pumpkin_side ×4, pumpkin_top, pumpkin_top]`
- `target`: `[target_side ×4, target_top, target_top]`
- `coarse_dirt:'coarse_dirt'` / `polished_andesite:'stone_andesite'`（本仓既有图，近似）/ `dirt_path:['dirt_path_side','dirt_path_side','dirt_path_top','dirt','dirt_path_side','dirt_path_side']` / `gravel:'gravel'` / `spruce_planks:'dark_planks'`（本仓无 spruce 图，复用深色木）

⚠️ `polished_andesite` 本仓 `stone_andesite` 是**近似映射**（spec §7 未核边界），记入注释。

- [x] **Step 3: icons + check + Commit**

```bash
git add src/voxel/blocks-data.js src/voxel/faces-data.js src/tests/test-camp-blocks.js assets/icons-atlas.png assets/icons.json
git commit -m "feat(desert-camp): 桶/工作台/熔炉/靶子/南瓜等 10 项整块声明"
```

---

### Task 5: 全链路验证 + 总数核对

**Files:**
- Modify: `src/tests/test-camp-blocks.js`（总数与前缀指纹的最终断言）
- Modify: `docs/superpowers/plans/2026-11-29-desert-camp-blocks.md`（执行记录）

- [x] **Step 1: 核对总数与指纹**

Run:
```bash
node --input-type=module -e "
const {BLOCKS}=await import('./src/voxel/blocks-data.js');
const {createRegistry}=await import('./src/voxel/block-registry.js');
const r=createRegistry();for(const d of BLOCKS)r.register(d.name,d);r.freeze();
console.log('BLOCKS',BLOCKS.length,'新增',BLOCKS.length-159);
console.log('前缀指纹(159)',r.fingerprintOfPrefix(159),'必须是 16d99151');
console.log('全量指纹',r.fingerprint());
"
```
Expected: 前缀指纹 `16d99151`；新增 = 9+7+27+10 = **53 项**（spec §2.13 估 50，实核 53 —— 差异来自砂岩台阶/半砖比估算多两种，记入执行记录）

- [x] **Step 2: 加总数断言到测试**

```js
test('camp: 新增 53 项且前 159 项 id 语义未变', () => {
  assertEqual(BLOCKS.length, 212);
  const reg = createRegistry(); for (const d of BLOCKS) reg.register(d.name, d); reg.freeze();
  assertEqual(reg.fingerprintOfPrefix(159), '16d99151');
});
```

- [x] **Step 3: 最小充分集**

Run: `npm run check` → exit 0
Run: `node tools/run-unit-node.mjs` → PASS
Run: `npx playwright test tests/unit-fast.spec.mjs` → **failed 必须仍是 12 且分布不变**（既有问题），新增用例全通过

- [x] **Step 4: 负向验证（Review Focus #1/#2/#3 各一次）**

1. 把某项声明从末尾移到中间（`edit` 注入，读回确认）→ 前缀指纹断言必须 FAIL → `cp` 还原
2. 把 `oak_fence` 的 `opaque:false` 删掉 → 通道断言必须 FAIL → 还原
3. 把 `sandstone_stairs_updown` 的几何改成 `cobblestone_step_updown` → 镜像断言必须 FAIL → 还原

- [x] **Step 5: 补执行记录 + Commit**

```bash
git add src/tests/test-camp-blocks.js docs/superpowers/plans/2026-11-29-desert-camp-blocks.md
git commit -m "test(desert-camp): 方块总数与前缀指纹终局断言 + P1 执行记录"
```

---

## 完成判据

- `BLOCKS.length` **212**（159 + 53），`fingerprintOfPrefix(159) === '16d99151'`
- `npm run check` exit 0（含 `[形状权威]` / `[阴影投射]` / `[物品集合]` / `[图标过期]` 全绿）
- Node 单测全通过；浏览器轻档 failed 仍 12（既有）且分布不变
- 10 样几何全在 `TEMPLATES`，53 项声明的 geometry 全部有对应模板
- 三处负向验证真红后还原
- 5 批提交，每批独立可验收

## 后续（P2~P6）

蓝图入库 + `bake-desert-camp.mjs` → 锚点/台地/布局 → GEN 接线 → 容量与 genP95 实测 → Tier 4 像素。
---

## 执行记录（2026-11-29，分支 feat/desert-camp）

5 个任务全部完成，分 5 批提交。与计划的偏差：

### ① P0 贴图清单漏了 5 张（本批补齐）

P0 只算了「必须新增 PNG」的 9 种功能方块，把 `ladder` / `coarse_dirt` / `gravel` /
`dirt_path_side` / `dirt_path_top` 判为「可复用近似图」（`procedural/handrail` / `dirt_podzol` /
`stone_diorite`）。实施时发现那不是原版材质：

| 贴图 | P0 的判定 | 实际 | 补在哪批 |
|---|---|---|---|
| `ladder` | 复用 procedural/handrail（木杆图） | 原版是梯级图 | Task 2 |
| `coarse_dirt` | 复用 dirt_podzol_top | 原版粗土有独立纹理 | Task 4 |
| `gravel` | 复用 stone_diorite | 原版砂砾是碎石不是闪长岩 | Task 4 |
| `dirt_path_side` / `_top` | 复用 dirt_podzol_* | 原版土路有草沿过渡 | Task 4 |

⇒ 贴图 **29 → 34 张**，atlas **207 → 212 tile**。指纹随之变三次，每次都重烘 + 重跑门禁。

### ② 既有计数断言按口径更新（不是放宽）

每批都撞到硬编码计数的冻结断言。逐条按**实算值**更新并同步算式注释：

| 断言 | 起点 | Task1 | Task2 | Task3 | Task4 |
|---|---:|---:|---:|---:|---:|
| `BLOCKS.length` | 159 | 168 | 175 | 202 | **212** |
| 背包物品集合 | 149 | 158 | 165 | 192 | **202** |
| 朝向启用 om>0 | 46 | 55 | 61 | 72 | **76** |
| 朝向不参与 om=0 | 113 | 113 | 114 | 130 | **136** |
| 湿地分类覆盖 | 150 | 159 | 166 | 193 | **203** |

⚠️ **两条「改动放大器」型断言改成钉区间**（不是放宽）：
`test-stone-bricks.js` 与 `test-bush-grass.js` 原本钉 `BLOCKS.length === 159` +
`slice(155)` 全等，任何一次正当的末尾追加都会推翻它们。改为钉
`slice(155, 159)` 逐项相等 + `length >= 159` —— 真意图是「石砖四项永占 id 155~158」，
现在后续追加多少项都不影响它，而中间插入仍会红。

### ③ 新增方块必须进湿地分类表（真判据，不是计数）

`test-wet-surface.js` 的「全部 opaque/cutout 方块都已显式分类」是**真契约** ——
漏分类会让新方块在雨天不湿（静默失效）。53 项逐项按同材既有方块的语义归类：
石墙/砂岩→STONE、木栅栏/门/台阶→WOOD、铁栏杆→METAL、火把/营火→NONE、
smooth_sandstone→POLISHED、土/砂砾→SOIL、南瓜→PLANT。

### 实测证据

| 检查 | 结果 |
|---|---|
| `BLOCKS.length` | **212** = 159 + 53（9+7+27+10） |
| `fingerprintOfPrefix(159)` | **`16d99151`**（与 P1 起点逐位相同 ⇒ 旧存档可读） |
| 全量指纹 | `83c9faf6` |
| `TEMPLATES` | 18 → **28**（10 样新几何全在） |
| `npm run check` | exit 0；`[形状权威] 181 等轴测 + 21 平面`、`[物品集合] 202`、`[图标过期] 202 项全匹配`、`[兵营贴图] 34 张` |
| Node 单测 | 131 文件 / **2788 例全通过**（P1 新增 24 例） |
| atlas | 212 tile |

### 三处负向验证（全部精确命中后 cp 还原）

1. **中间插入一项**（在 `stone` 后插 `__probe_inserted__`）→ 前缀指纹断言报
   `Expected 16d99151, got 7895f166` ⇒ 真能抓到位移
2. **删掉 `oak_fence` 的 `opaque:false`** → 报 `Expected false, got undefined`
   ⇒ 真能抓到漏写（那会让它剔邻居面 + 挡炮塔 LOS）
3. **`sandstone_stairs_updown` 改用 `cobblestone_step_updown`** → 报
   `Expected planks_step_updown, got cobblestone_step_updown` ⇒ 真能抓到镜像陷阱

### 浏览器轻档

`tests/unit-fast.spec.mjs` 的 12 例 `node:fs` 失败是 **HEAD 既有问题**
（P0 已用 page.route 对照证明：main 2742 例 12 failed vs 本分支同分布）。
本批新增 24 例两侧都通过，实测：

| 侧 | total | passed | failed |
|---|---:|---:|---:|
| Node 轻档 | 2788 | 2788 | 0 |
| 浏览器轻档 | 2788 | 2776 | **12**（既有） |

⇒ total 两侧一致（新增 24 例都被跑到），failed 仍是那 12 例 `node:fs`，分布未变。
