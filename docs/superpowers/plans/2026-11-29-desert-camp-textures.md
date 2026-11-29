# Desert Camp 贴图补全 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task（用户已指定 Native 内联 + 新分支，不用 worktree）。Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把沙漠兵营地带（Desert Camp）需要的 29 张原版方块贴图从本地 minecraft-assets 烘焙进本仓，并加门禁钉住过期。

**Architecture:** 照 `stone-bricks` / `grass-textures` 的既有三段式：`assets/desert-camp/src/` 存源图（不进 atlas）→ `tools/bake-camp-textures.mjs` 产出 `assets/textures/` 下 29 张 16×16 + meta → `tools/camp-textures-fingerprint.mjs` 是参数与指纹的唯一权威，`check:data` 从它 import 判过期。纯函数（切帧 / 均值）单独放 `camp-textures-parse.mjs`（无 `node:` 依赖）供浏览器单测 import。

**Tech Stack:** Node 26 + pngjs（仓库唯一图像库）；无新依赖。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md`（§2.9 贴图来源核验 / §2.10 需求规模 / §4.1 烘焙设计 / §4.6 有意偏离）

## Global Constraints

- 上游素材根：`/Users/bachi/jaylli/mc/minecraft-assets-1/data/1.20.2/blocks/`，**版本钉死 1.20.2**（蓝图 `mcversion=3465` = MC 1.20.1，最接近）。版本号进指纹。
- 源图入库路径 `assets/desert-camp/src/textures/`，**绝不能放 `assets/textures/`** —— `build-atlas` 递归扫描后者，非 16×16 源图会变成被降到 128×128 的巨型 tile，且 `tests/atlas.spec.mjs:50` 断言「tile 数 ≡ PNG 数」。
- 产物 tile 边长 **16**（`CAMP_TILE_SIZE = 16`）。
- 均值口径：**alpha ≥ 8 的像素**，逐通道容差 **0.05**（照 `stone-bricks` 的 `assertMean`）。
- 动画条取**第 0 帧**（顶部 16×16）：`campfire_log_lit` 源 16×64（4 帧）、`campfire_fire` 源 16×128（8 帧）。其余 27 张源已是 16×16。
- 烘焙 = **数据格式转换**，不产生新美术资源、不改配色（用户裁定「沙岩不要改色」）。
- 本计划**只做贴图**。方块声明 / 几何 / 蓝图烘焙 / GEN 接线是后续计划（spec §6 的 P1~P6）。
- 每次改动跑 `npm run check`；**不跑全套 `npm test`**（CLAUDE.md 测试执行策略）。
- 依赖方向：`tools/*-fingerprint.mjs` 依赖 `node:fs`/`node:crypto` ⇒ **`src/**` 与浏览器单测绝不能 import 它**（会解析失败 → 白屏，`check:arch` 抓不到）。浏览器单测只 import `camp-textures-parse.mjs`。
- 提交用 Conventional Commits，**按具体文件名 stage**，不用 `git add -A`。

## Review Focus

以下五类失效是本 spec 隐含、但常规 happy-path 测试拓不到的，按咬人概率排序。每条都在对应 Task 里有判据：

1. **动画条被整张当 16×16 用** —— `campfire_fire` 源 16×128，若不切帧直接写产物，atlas 会把它当大图降到 128×128，画面上营火是一条竖直彩带。判据：Task 2 的切帧函数 + Task 4 的产物尺寸断言。
2. **源图换了但没重烘** —— 换 minecraft-assets 版本或改切帧参数后产物过期，而尺寸/均值可能都还合理。判据：Task 3 指纹含版本号与帧号 + Task 5 门禁比指纹。
3. **透明像素被算进均值** —— `pumpkin_stem` 只有 35/256 格不透明、`oak_door_top` 208/256。若按全部 256 格算均值，数字会偏而且换图后拓不到。判据：Task 2 的 `meanRgb` alpha≥8 口径 + Task 3 冻结值来自实测。
4. **源图误入 `assets/textures/`** —— 16×64 的动画条若直接放那个目录，atlas tile 数与 PNG 数的关系断言会红，但更隐蔽的是它静默变成 128×128 tile。判据：Task 1 的目录断言 + Task 6 的 `atlas.spec.mjs` 实跑。
5. **`camp-textures-fingerprint.mjs` 被浏览器侧 import** —— 它依赖 `node:fs`，Worker 解析失败 ⇒ 整页白屏，而 `check:arch` 与 Node 单测全绿。判据：Task 2 的纯函数模块零 `node:` 依赖 + Task 6 的 `check:arch` 实跑。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `assets/desert-camp/src/textures/*.png` | 29 张源图入库（**烘焙输入，不是渲染资源**） |
| `assets/desert-camp/src/README.md` | 两条来源链注明（MineColonies 蓝图 GPLv3 / minecraft-assets 是 MC 本体资产） |
| `tools/camp-textures-parse.mjs` | **纯函数**：`frameAt`（切帧）、`meanRgb`（alpha≥8 均值）。零 `node:` 依赖，浏览器可 import |
| `tools/camp-textures-fingerprint.mjs` | **唯一权威**：29 张定义表 / 冻结均值 / 路径函数 / 输入指纹。依赖 `node:fs`+`node:crypto` |
| `tools/bake-camp-textures.mjs` | 烘焙器：读源图 → 切帧 → 断言均值 → 写产物 + meta |
| `assets/textures/<29 张>.png` | 产物（atlas 扫这里） |
| `assets/textures/desert_camp_textures.meta.json` | 伴生 meta：尺寸 / 均值 / 帧号 / 源 sha / 指纹 |
| `src/tests/test-camp-textures.js` | 浏览器/Node 双跑单测：纯函数喂合成图（不读真实 PNG） |
| `tools/check-data.mjs` | 新增 `[兵营贴图]` 环节（import 指纹模块 + 调用点） |
| `tools/test-tiers.mjs` | Node 白名单加 `test-camp-textures.js` |
| `src/tests/index.html` | 注册 `./test-camp-textures.js` |
| `package.json` | 新增 `camptextures` 脚本 |

---

### Task 1: 源图入库 + 来源说明

**Files:**
- Create: `assets/desert-camp/src/textures/`（29 张 PNG，从上游复制）
- Create: `assets/desert-camp/src/README.md`

**Interfaces:**
- Consumes: 无（首个任务）
- Produces: 目录常量将被 Task 3 引用为 `CAMP_SRC_DIR = <root>/assets/desert-camp/src/textures`；29 个文件名 = Task 3 定义表的 `source` 字段值。

- [x] **Step 1: 确认 29 张源图存在且尺寸已知**

Run:
```bash
node -e "
const fs=require('fs');const {PNG}=require('pngjs');
const A='/Users/bachi/jaylli/mc/minecraft-assets-1/data/1.20.2/blocks/';
const names=['sandstone','sandstone_top','sandstone_bottom','cut_sandstone','chiseled_sandstone','oak_door_top','oak_door_bottom','spruce_door_top','spruce_door_bottom','oak_trapdoor','barrel_top','barrel_bottom','barrel_side','barrel_top_open','crafting_table_top','crafting_table_side','crafting_table_front','furnace_top','furnace_side','furnace_front','furnace_front_on','campfire_log','campfire_log_lit','campfire_fire','target_top','target_side','pumpkin_top','pumpkin_side','pumpkin_stem'];
let bad=0;
for(const n of names){const f=A+n+'.png';if(!fs.existsSync(f)){console.log('缺',n);bad++;continue;}
const p=PNG.sync.read(fs.readFileSync(f));if(p.width!==16||(p.height!==16&&p.height%16!==0)){console.log('异常尺寸',n,p.width+'x'+p.height);bad++;}}
console.log('总数',names.length,'异常',bad);
"
```
Expected: `总数 29 异常 0`

- [x] **Step 2: 复制 29 张到入库目录**

Run（`cp` 逐个字面路径，不用通配符；目标目录先建）:
```bash
mkdir -p assets/desert-camp/src/textures
```
然后对 Step 1 那 29 个名字逐个 `cp <上游>/blocks/<name>.png assets/desert-camp/src/textures/<name>.png`。
用一条 `node` 脚本做复制也可以，但**必须先打印全部 29 个目标路径再执行复制**（AGENTS.md 破坏性动作规则 4 的同款谨慎：写入前确认目标）。

- [x] **Step 3: 写 README.md**

内容必须含（照 `assets/stone-bricks/src/README.md` 的口径）：
- 本目录是**烘焙输入，不是渲染资源**；产物落 `assets/textures/`，由 `npm run camptextures` 生成，之后必须 `npm run atlas` + `npm run icons`。
- ⚠️ 绝不能把这些文件放进 `assets/textures/`（`build-atlas` 递归扫描，16×64 / 16×128 的动画条会各变成一个被降到 128×128 的巨型 tile）。
- **来源**：`PrismarineJS/minecraft-assets`（本地 `~/jaylli/mc/minecraft-assets-1`），版本 **1.20.2**，路径 `data/1.20.2/blocks/`。这是 **MC 本体资产的提取**，与 MineColonies 是两条独立来源链。
- **为什么取 1.20.2**：MineColonies 蓝图 `mcversion=3465` = MC 1.20.1，1.20.2 是本地可得的最接近版本。实测与 26.1 的关键贴图逐字节不同但均值色距 ≤1（同美术微调）。
- **两张动画条**：`campfire_log_lit`（16×64 / 4 帧）、`campfire_fire`（16×128 / 8 帧），烘焙取**第 0 帧**。
- 关联设计稿：`docs/superpowers/specs/2026-11-29-desert-camp-design.md` §4.1。

- [x] **Step 4: 验证入库完整性与目录隔离**

Run:
```bash
node -e "
const fs=require('fs');
const src=fs.readdirSync('assets/desert-camp/src/textures').filter(f=>f.endsWith('.png'));
console.log('入库',src.length,'张');
const tex=fs.readdirSync('assets/textures').filter(f=>f.endsWith('.png'));
const leak=src.filter(f=>tex.includes(f));
console.log('误入 assets/textures 的同名文件:',leak.length?leak.join(','):'无');
"
```
Expected: `入库 29 张` + `误入 assets/textures 的同名文件: 无`
⚠️ **这条只在烘焙前成立**：Task 4 会在 `assets/textures/` 产出同名产物，那之后同名是正常的。
本步的目的是确认**复制阶段没把源图写错目录**（特别是 16×64 / 16×128 那两张）。

- [x] **Step 5: Commit**

```bash
git add assets/desert-camp/src/textures assets/desert-camp/src/README.md
git commit -m "chore(desert-camp): 29 张原版贴图素材入库（minecraft-assets 1.20.2）"
```

---

### Task 2: 纯函数模块（切帧 + 均值）

**Files:**
- Create: `tools/camp-textures-parse.mjs`
- Create: `src/tests/test-camp-textures.js`
- Modify: `src/tests/index.html`（注册新单测）
- Modify: `tools/test-tiers.mjs`（Node 白名单）

**Interfaces:**
- Consumes: 无（纯函数，不读文件）
- Produces:
  - `frameAt(img, frame, size) -> {width, height, data}` — 从动画条切第 `frame` 帧；`img` 是 `{width,height,data}`（pngjs 形状）；非动画条（`height === size`）时 `frame` 必须为 0，否则 throw。
  - `meanRgb(img) -> [number, number, number]` — alpha ≥ 8 的像素逐通道均值；零不透明像素时 throw。

- [x] **Step 1: 写失败测试**

Create `src/tests/test-camp-textures.js`，import `{ frameAt, meanRgb }` from `'../../tools/camp-textures-parse.mjs'`，用 `runner.js` 的 `test` 与 `assert.js` 的断言。**喂合成图，不读真实 PNG**（浏览器无 pngjs）。

必须有的用例（名字与断言写死）：

```js
// 造图助手：w×h，每格 [r,g,b,a]
function img(w, h, cells) { /* Uint8ClampedArray(w*h*4) */ }

test('frameAt: 非动画条 frame=0 原样返回', () => {
  const src = img(16, 16, new Array(256).fill([10, 20, 30, 255]));
  const out = frameAt(src, 0, 16);
  assertEqual(out.width, 16); assertEqual(out.height, 16);
  assertEqual(out.data[0], 10);
});

test('frameAt: 非动画条 frame>0 必须 throw', () => {
  const src = img(16, 16, new Array(256).fill([1, 2, 3, 255]));
  assertThrows(() => frameAt(src, 1, 16));
});

test('frameAt: 4 帧动画条取第 2 帧', () => {
  // 16×64，每帧整帧一个颜色：帧 i 的 r = i*10
  const cells = [];
  for (let f = 0; f < 4; f++) for (let k = 0; k < 256; k++) cells.push([f * 10, 0, 0, 255]);
  const out = frameAt(img(16, 64, cells), 2, 16);
  assertEqual(out.height, 16);
  assertEqual(out.data[0], 20);   // 第 2 帧 r=20
});

test('frameAt: 帧号越界必须 throw', () => {
  const cells = new Array(16 * 64).fill([0, 0, 0, 255]);
  assertThrows(() => frameAt(img(16, 64, cells), 4, 16));
});

test('frameAt: 高度非 16 整数倍必须 throw', () => {
  const cells = new Array(16 * 20).fill([0, 0, 0, 255]);
  assertThrows(() => frameAt(img(16, 20, cells), 0, 16));
});

test('meanRgb: 只算 alpha>=8 的像素', () => {
  // 4 格：两格不透明 [100,0,0] / [200,0,0]，两格全透明 [255,255,255,0]
  const src = img(2, 2, [[100,0,0,255],[200,0,0,255],[255,255,255,0],[255,255,255,0]]);
  assertDeepEqual(meanRgb(src), [150, 0, 0]);
});

test('meanRgb: alpha=8 计入、alpha=7 排除（边界）', () => {
  const src = img(2, 1, [[100,0,0,8],[200,0,0,7]]);
  assertDeepEqual(meanRgb(src), [100, 0, 0]);
});

test('meanRgb: 零不透明像素必须 throw', () => {
  const src = img(2, 2, new Array(4).fill([0,0,0,0]));
  assertThrows(() => meanRgb(src));
});
```

- [x] **Step 2: 注册单测（两处，漏一处会静默丢覆盖）**

Modify `src/tests/index.html`：在 `import './test-stone-bricks.js';` 后加 `import './test-camp-textures.js';`
Modify `tools/test-tiers.mjs`：`UNIT_NODE_SAFE` 数组里 `'test-stone-bricks.js',` 后加 `'test-camp-textures.js',`

- [x] **Step 3: 跑测试确认 RED**

Run: `npx playwright test tests/unit-fast.spec.mjs`
Expected: FAIL —— `tools/camp-textures-parse.mjs` 不存在（模块解析失败）。
⚠️ `UNIT_LIGHT = UNIT_NODE_SAFE − UNIT_HEAVY`（`test-tiers.mjs:261`），所以 Step 2 加了白名单后
新单测**自动进轻档**；该 spec 还断言「实际跑到的文件集合 ≡ 轻档清单」，漏注册 `index.html` 也会红。

- [x] **Step 4: 实现纯函数模块**

Create `tools/camp-textures-parse.mjs`，导出 `frameAt(img, frame, size)` 与 `meanRgb(img)`。
**零 `node:` 依赖**（浏览器要 import）。文件头注释说明：这是纯函数模块，`camp-textures-fingerprint.mjs` 从它 re-export；`src/**` 只能 import 本文件，不能 import 指纹模块（后者依赖 `node:fs` → Worker 白屏）。

`frameAt` 的校验顺序（测试已钉）：`img.width !== size` throw → `img.height % size !== 0` throw → `frame` 越界 throw → 非动画条且 `frame > 0` throw → 拷贝 `frame * size * width` 起的 `size * width * 4` 字节。

- [x] **Step 5: 跑测试确认 GREEN**

Run: `npx playwright test tests/unit-fast.spec.mjs`
Expected: PASS（0 failed）

- [x] **Step 6: 负向验证（注入缺陷必须真红）**

用 `edit` 把 `meanRgb` 的 `alpha >= 8` 改成 `alpha >= 0`（把透明像素算进去），**读回源码确认注入落地**，重跑 Step 5 的命令 → 必须 FAIL 在 `meanRgb: 只算 alpha>=8` 与 `alpha=8 计入` 两条。
还原：先 `cp tools/camp-textures-parse.mjs /tmp/camp-parse-backup.mjs` 再注入，还原用 `cp` 回来（**不用 `git checkout`**）。

- [x] **Step 7: Commit**

```bash
git add tools/camp-textures-parse.mjs src/tests/test-camp-textures.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(desert-camp): 贴图切帧与均值纯函数 + 8 条单测"
```

---

### Task 3: 指纹模块（29 张定义 + 冻结均值）

**Files:**
- Create: `tools/camp-textures-fingerprint.mjs`

**Interfaces:**
- Consumes: Task 1 的 29 张源图；Task 2 的 `frameAt` / `meanRgb`（re-export）
- Produces:
  - `CAMP_TILE_SIZE = 16`
  - `CAMP_ASSETS_VERSION = '1.20.2'`
  - `CAMP_SRC_DIR` / `CAMP_OUT_DIR` / `CAMP_META`（绝对路径）
  - `CAMP_TEXTURES`：`{ [name]: { source, out, frame } }`，29 项，`name` = 产物 tile 名（无扩展名）
  - `CAMP_TARGET_MEAN`：`{ [name]: [r,g,b] }`，29 项冻结均值
  - `CAMP_OPAQUE_CELLS`：`{ [name]: number }`，29 项不透明格数（alpha≥8）
  - `campSourcePath(name)` / `campOutputPath(name)` / `campTileName(name)` → string
  - `fileSha256(file)` → string
  - `campTexturesInputFingerprint()` → `{ input: string, sources: {[key]: string} }`
  - re-export `frameAt` / `meanRgb`

- [x] **Step 1: 写定义表与冻结值**

Create `tools/camp-textures-fingerprint.mjs`。29 项的 `frame` 除 `campfire_log_lit` / `campfire_fire` 为 **0**（取第 0 帧，源分别是 4 帧 / 8 帧条）外全部 0；`source` 与 `out` 同名 `<name>.png`。

**冻结均值与不透明格数**（本轮实测，alpha≥8 口径，逐值写死）：

| name | mean | opaque |
|---|---|---:|
| sandstone | 216.4336, 203.2578, 155.8359 | 256 |
| sandstone_top | 223.8398, 214.1992, 170.3359 | 256 |
| sandstone_bottom | 215.6836, 202.0508, 154.1914 | 256 |
| cut_sandstone | 217.8086, 206.4453, 159.8125 | 256 |
| chiseled_sandstone | 216.2227, 202.9844, 155.4180 | 256 |
| oak_door_top | 140.6442, 110.8173, 66.0625 | 208 |
| oak_door_bottom | 138.7266, 108.1406, 62.3828 | 256 |
| spruce_door_top | 106.4766, 80.4531, 48.6563 | 256 |
| spruce_door_bottom | 105.8672, 80.3828, 48.8633 | 256 |
| oak_trapdoor | 124.9045, 99.4455, 56.7182 | 220 |
| barrel_top | 134.5156, 100.5391, 58.4961 | 256 |
| barrel_bottom | 115.5781, 85.4219, 48.8477 | 256 |
| barrel_side | 107.8750, 81.3125, 50.1641 | 256 |
| barrel_top_open | 92.5156, 67.5625, 34.2344 | 256 |
| crafting_table_top | 119.7813, 73.2422, 42.4453 | 256 |
| crafting_table_side | 128.5781, 102.6172, 63.1992 | 256 |
| crafting_table_front | 129.2344, 105.5586, 70.3359 | 256 |
| furnace_top | 110.3711, 109.7305, 109.7305 | 256 |
| furnace_side | 120.6172, 120.0781, 120.0781 | 256 |
| furnace_front | 91.7305, 91.2461, 91.2461 | 256 |
| furnace_front_on | 121.0664, 112.8555, 93.6758 | 256 |
| campfire_log | 79.4471, 74.5433, 67.6538 | 208 |
| campfire_log_lit | 108.3477, 85.1250, 52.4180 | 256 |
| campfire_fire | 222.6115, 166.1655, 65.9640 | 139 |
| target_top | 226.3828, 170.3164, 157.8047 | 256 |
| target_side | 229.2109, 176.2266, 168.0625 | 256 |
| pumpkin_top | 198.1016, 118.7344, 24.4609 | 256 |
| pumpkin_side | 195.5391, 114.8242, 24.1758 | 256 |
| pumpkin_stem | 154.1143, 154.1714, 154.1143 | 35 |

⚠️ **`campfire_log_lit` / `campfire_fire` 的均值是「第 0 帧」的，不是整条的**（整条均值分别是 110.8594/88.4482/54.4355 与 219.2693/158.0480/58.0440 —— 用错会让门禁恒红）。

`campTexturesInputFingerprint()` 的 parts 必须含：`tile:16`、`version:1.20.2`、逐张 `<name>:<source>:<out>:frame=<n>:<sha256>:mean=<r,g,b>:opaque=<n>`。
文件头注释写明已知盲区（照 `stone-bricks-fingerprint.mjs`）：只改**算法实现**而不动参数/素材时指纹不变，那类回归靠尺寸/均值/不透明格数三条内容级判据兜住。

- [x] **Step 2: 验证冻结值与真实源图一致（这是「断言前先在真实数据上跑一次」）**

Run:
```bash
node -e "
const F=await import('./tools/camp-textures-fingerprint.mjs');
const {PNG}=await import('pngjs');const fs=await import('node:fs');
let bad=0;
for(const [n,def] of Object.entries(F.CAMP_TEXTURES)){
  const src=PNG.sync.read(fs.readFileSync(F.campSourcePath(n)));
  const out=F.frameAt(src,def.frame,F.CAMP_TILE_SIZE);
  const got=F.meanRgb(out);
  const want=F.CAMP_TARGET_MEAN[n];
  const dev=got.map((v,i)=>Math.abs(v-want[i]));
  let opaque=0;for(let i=3;i<out.data.length;i+=4)if(out.data[i]>=8)opaque++;
  if(dev.some(d=>d>0.05)||opaque!==F.CAMP_OPAQUE_CELLS[n]){console.log('不符',n,got,want,opaque,F.CAMP_OPAQUE_CELLS[n]);bad++;}
}
console.log('29 张核对，不符',bad);
" --input-type=module
```
Expected: `29 张核对，不符 0`

- [x] **Step 3: 验证指纹对参数敏感**

Run: 临时把 `CAMP_ASSETS_VERSION` 改成 `'1.21.1'`（用 `edit`，读回确认），算指纹 → 必须与改前不同；还原后指纹回到原值。
Expected: 两次指纹不同，还原后一致。

- [x] **Step 4: Commit**

```bash
git add tools/camp-textures-fingerprint.mjs
git commit -m "feat(desert-camp): 29 张贴图的定义表、冻结均值与输入指纹"
```

---

### Task 4: 烘焙器

**Files:**
- Create: `tools/bake-camp-textures.mjs`
- Modify: `package.json`（新增 `camptextures` 脚本）

**Interfaces:**
- Consumes: Task 3 的全部导出
- Produces: `assets/textures/<29 张>.png` + `assets/textures/desert_camp_textures.meta.json`，meta 形状：
  `{ version: 1, tileSize: 16, assetsVersion: '1.20.2', textures: { [name]: { source, sourceSha256, out, frame, srcSize: [w,h], outSize: 16, outMean: [r,g,b], targetMean: [r,g,b], opaqueCells: number } }, fingerprints: { input, sources } }`

- [x] **Step 1: 实现烘焙器**

Create `tools/bake-camp-textures.mjs`，照 `tools/bake-stone-bricks.mjs` 的结构：
读源图（缺失 throw，提示「素材入库，缺失 = 仓库损坏」）→ `frameAt` 切帧 → `meanRgb` 断言（容差 0.05/通道，偏离 throw 并打印 got/want/dev）→ **不透明格数断言**（与 `CAMP_OPAQUE_CELLS` 不等则 throw）→ 写 PNG → 收集 record。
末尾写 meta（含 `assetsVersion`）+ 打印指纹 + 打印 `⚠️ 接着必须跑：npm run atlas && npm run icons`。
`invokedDirectly` 守卫照抄 `bake-stone-bricks.mjs:130`。

- [x] **Step 2: 加 npm 脚本**

Modify `package.json`：在 `"stonebricks"` 行附近加 `"camptextures": "node tools/bake-camp-textures.mjs",`

- [x] **Step 3: 跑烘焙**

Run: `npm run camptextures`
Expected: exit 0，29 行逐张输出（`<name> 16×16 → 16×16 均值 … 不透明 …`），末尾打印指纹与 atlas/icons 提示。

- [x] **Step 4: 验证产物尺寸全部 16×16（Review Focus 第 1 条）**

Run:
```bash
node -e "
const F=await import('./tools/camp-textures-fingerprint.mjs');
const {PNG}=await import('pngjs');const fs=await import('node:fs');
let bad=0;
for(const n of Object.keys(F.CAMP_TEXTURES)){
  const p=PNG.sync.read(fs.readFileSync(F.campOutputPath(n)));
  if(p.width!==16||p.height!==16){console.log('尺寸错',n,p.width+'x'+p.height);bad++;}
}
console.log('产物尺寸核对，异常',bad);
" --input-type=module
```
Expected: `产物尺寸核对，异常 0`
⚠️ 特别确认 `campfire_fire` 与 `campfire_log_lit` 是 16×16（源是 16×128 / 16×64）。

- [x] **Step 5: 负向验证（切帧被绕过必须真红）**

先 `cp tools/bake-camp-textures.mjs /tmp/bake-camp-backup.mjs`。
用 `edit` 把烘焙器里的 `frameAt(src, def.frame, SIZE)` 改成直接用 `src`（绕过切帧），**读回确认注入落地**，重跑 `npm run camptextures` → 必须 throw 在 `campfire_log_lit` 的尺寸或均值断言上。
还原用 `cp /tmp/bake-camp-backup.mjs tools/bake-camp-textures.mjs`，重跑烘焙确认 exit 0。

- [x] **Step 6: Commit**

```bash
git add tools/bake-camp-textures.mjs package.json assets/textures/desert_camp_textures.meta.json
git add assets/textures/sandstone.png assets/textures/sandstone_top.png assets/textures/sandstone_bottom.png assets/textures/cut_sandstone.png assets/textures/chiseled_sandstone.png
```
（其余 24 张产物同样**逐个文件名** add，不用 `git add assets/textures`——那会扫进别人的未提交改动）
```bash
git commit -m "feat(desert-camp): 贴图烘焙器 + 29 张 16x16 产物"
```

---

### Task 5: check:data 门禁环节

**Files:**
- Modify: `tools/check-data.mjs`（import + 新函数 + 调用点）

**Interfaces:**
- Consumes: Task 3 的指纹模块（动态 import，照 `STONE_TEX` 的写法）、Task 4 的 meta
- Produces: `[兵营贴图]` 检查环节，失败进 `failures`，成功进 `infos`

- [x] **Step 1: 加 import**

Modify `tools/check-data.mjs`：在 `const STONE_TEX = await import('./stone-bricks-fingerprint.mjs');`（第 113 行附近）后加
`const CAMP_TEX = await import('./camp-textures-fingerprint.mjs');`

- [x] **Step 2: 写检查函数**

在 `checkStoneBrickTextures()` 之后加 `checkCampTextures()`，判据（照石砖环节的结构）：
1. meta 存在且是合法 JSON（缺 → `fail('缺 meta（跑 npm run camptextures）')` 并 return）
2. `meta.fingerprints.input === campTexturesInputFingerprint().input`（不等 → 报「产物已过期」并给出两个指纹前 12 位）
3. `meta.assetsVersion === CAMP_ASSETS_VERSION`
4. 逐张：产物存在 → 尺寸 16×16 → meta 有该项记录 → 均值偏差 ≤0.05/通道 → **不透明格数与 `CAMP_OPAQUE_CELLS` 相等** → `rec.sourceSha256 === fileSha256(campSourcePath(name))` → `rec.frame === def.frame`
5. 成功行 `infos.push` 必须涵盖全部判据（照石砖环节的 ⚠️ 注释），格式：
   `[兵营贴图] 29 张 16² 产物 / 均值与不透明格数全部命中 / 源指纹匹配（minecraft-assets 1.20.2，含 2 张动画取第 0 帧）`

- [x] **Step 3: 加调用点（漏这行门禁永不执行）**

Modify `tools/check-data.mjs`：在 `checkStoneBrickTextures();`（第 4609 行附近）后加
`checkCampTextures();          // 兵营贴图：29 张 16×16 + 指纹 + 均值 + 不透明格数（⚠️ 漏了本行则门禁永不执行）`

- [x] **Step 4: 跑门禁确认 GREEN**

Run: `npm run check`
Expected: exit 0，输出含 `✓ [兵营贴图] 29 张 16² 产物 …`

- [x] **Step 5: 负向验证（三条判据各注入一次）**

先 `cp tools/check-data.mjs /tmp/check-data-backup.mjs`。逐条注入 → 跑 `npm run check` 必须 FAIL → `cp` 还原：
1. 把 `CAMP_TARGET_MEAN.sandstone` 的第一个值 +1（在指纹模块里改，读回确认）→ 必须报均值偏离 **且** 报指纹不匹配
2. 把 `CAMP_OPAQUE_CELLS.pumpkin_stem` 从 35 改成 36 → 必须报不透明格数不符
3. 把 meta 里 `campfire_fire` 的 `frame` 从 0 改成 1 → 必须报帧号不符

⚠️ 每条注入后都要**读回源码确认落地**（用 `edit` 不用 `sed`），还原一律 `cp` 副本。

- [x] **Step 6: Commit**

```bash
git add tools/check-data.mjs
git commit -m "feat(desert-camp): check:data 新增兵营贴图契约（指纹/均值/不透明格数/帧号）"
```

---

### Task 6: 入图集与图标 + 全链路验证

**Files:**
- Modify: `assets/atlas.png` / `assets/atlas.json`（烘焙产物）
- Modify: `assets/icons-atlas.png` / `assets/icons.json`（烘焙产物）

**Interfaces:**
- Consumes: Task 4 的 29 张产物
- Produces: atlas tile 数 178 → 207；`check:data` 的 `[引用完整性]` 与 `[图标 manifest]` 仍绿

- [x] **Step 1: 跑 atlas**

Run: `npm run atlas`
Expected: exit 0，tile 数 207（178 + 29）

- [x] **Step 2: 跑 icons**

Run: `npm run icons`
Expected: exit 0
⚠️ 本轮**不加方块声明**，故背包集合不变、图标数应不变。若图标数变了说明误改了 `blocks-data.js`。

- [x] **Step 3: 跑 atlas 契约 spec（Review Focus 第 4 条）**

Run: `npx playwright test tests/atlas.spec.mjs`
Expected: PASS —— 它断言 `report.count === pngCount('.') + pngCount('procedural') + pngCount('inventory-icons') + pngCount('bed')`，能抓到「源图误入 assets/textures」。

- [x] **Step 4: 跑最小充分集**

Run: `npm run check`
Expected: exit 0，`[兵营贴图]` / `[引用完整性]` / `[图标 manifest]` / `[图标过期]` 全绿

Run: `npx playwright test tests/unit-fast.spec.mjs tests/atlas.spec.mjs`
Expected: PASS（0 failed）

- [x] **Step 5: 确认架构红线（Review Focus 第 5 条）**

Run: `npm run check:arch`
Expected: exit 0 —— 若 `src/tests/test-camp-textures.js` 误 import 了指纹模块（依赖 `node:fs`），这里或浏览器单测会抓到。
补充确认：`grep -n "camp-textures" src/tests/test-camp-textures.js` 只应出现 `camp-textures-parse.mjs`，不含 `camp-textures-fingerprint.mjs`。

- [x] **Step 6: Commit**

```bash
git add assets/atlas.png assets/atlas.json assets/icons-atlas.png assets/icons.json
git commit -m "chore(desert-camp): 29 张新贴图入世界图集与背包图标"
```

---

## 完成判据

- `npm run check` exit 0，含 `✓ [兵营贴图] 29 张 16² 产物 …`
- `npx playwright test tests/unit-fast.spec.mjs tests/atlas.spec.mjs` 全绿
- `assets/textures/` 下 29 张新 PNG 全部 16×16（含两张动画取帧）
- atlas tile 数 207
- 五处负向验证都真的红过（Task 2 一处 / Task 4 一处 / Task 5 三处）
- **未跑全套 `npm test`**（本改动不属三种例外情形）

## 后续计划（不在本计划范围）

spec §6 的 P1~P6：方块声明 ~50 项 + 4 样几何 cherry-pick + 6 样新几何 → 蓝图烘焙 → 锚点/台地/布局 → GEN 接线 → 容量与 genP95 实测 → Tier 4 像素。
每期单独立计划，因为它们各自有独立的验收门与冻结预算。
---

## 执行记录（2026-11-29，分支 feat/desert-camp）

6 个任务全部完成，34 个步骤已勾选。与计划的偏差：

- **单测 12 条而非 8 条**：Task 2 实施时补了 4 条边界（8 帧条取第 0 帧 / 负帧号 / 宽度不符 /
  meanRgb 三通道独立），都是既有判据的自然延伸，不改动设计。
- **Task 6 的 icons 无 diff**：本轮不加方块声明 ⇒ 背包集合不变（149 项），
  `npm run icons` 跑过但产物逐字节相同。计划 Step 2 的预期正是「图标数应不变」，符合。
- **atlas tile 数 178 → 207**，与计划预测一致。

### 实测证据

| 检查 | 结果 |
|---|---|
| `npm run check` | exit 0；`✓ [兵营贴图] 29 张 16² 产物 / 均值与不透明格数全部命中 / 源指纹匹配（minecraft-assets 1.20.2，含 2 张动画取第 0 帧）` |
| `npm run camptextures` | exit 0，29 张逐张输出，指纹 `257ed9392403a85e…` |
| `npm run atlas` | exit 0，`207 tiles → assets/atlas.png (2048x2048)` |
| `npm run icons` | exit 0，149 项不变 |
| Node 单测轻档 | 130 文件 / **2754 例全通过**（含新增 12 例） |
| `tests/atlas.spec.mjs` | 3 passed |
| `tests/unit-fast.spec.mjs`（浏览器侧） | **12 failed —— HEAD 既有问题，非本改动**，见下 |
| 产物尺寸核对 | 29 张全 16×16（含 `campfire_fire` / `campfire_log_lit`） |
| 源图逐字节核对 | 29 张与上游 sha256 一致 |

### 五处负向验证（全部真红后 cp 还原）

1. `meanRgb` 的 `alpha>=8` → `>=0`：3 例真红（只算 alpha≥8 / 边界 / 零不透明 throw）
2. 指纹模块版本号 `1.20.2` → `1.21.1`：指纹从 `257ed939…` 变 `696cdaa9…`，还原后回基准
3. 烘焙器绕过 `frameAt`：`campfire_log_lit` 报整条均值 `110.8594/88.4482/54.4355`
   ≠ 第 0 帧标定 `108.3477/85.125/52.418`（正是计划预判的失效）
4. `CAMP_TARGET_MEAN.sandstone` +1：**同时**报均值偏离与指纹不匹配
5. `CAMP_OPAQUE_CELLS.pumpkin_stem` 35→36：报「不透明格数 35 ≠ 标定 36（透明区形状变了）」
6. meta 里 `campfire_fire.frame` 0→1：报「meta 帧号 1 ≠ 定义表 0（改了取帧参数要重烘）」

（计划列了 5 处，实际做了 6 处 —— Task 3 的版本号敏感性单独验了一次。）

### ⚠️ 浏览器轻档的 12 例失败是 HEAD 既有问题（已用对照证明）

`tests/unit-fast.spec.mjs` 报 12 failed，但**全部不在本改动的文件里**：

| 文件 | 失败例数 | 错误 |
|---|---:|---|
| `test-wet-surface.js` | 1 | `TypeError: Failed to fetch dynamically imported module: node:fs` |
| `test-puddle-reflect.js` | 2 | 同上 |
| `test-cloud-shade.js` | 9 | 同上 |

**根因**：这三个文件在 `UNIT_NODE_SAFE` 白名单里（Node 侧跑正常），但它们的 `codeOf()`
用 `await import('node:fs')` 读源码做接线断言 —— 浏览器无法解析 `node:` 协议。
它们同时注册在 `src/tests/index.html`，所以浏览器轻档会跑到并失败。

**对照证据**（`page.route` 在浏览器侧换回 main 版 `index.html` + 去掉 camp 文件的档位清单，
不动工作区）：

| 装配 | total | failed | 分布 |
|---|---:|---:|---|
| main 版 | 2742 | **12** | wet-surface 1 / puddle-reflect 2 / cloud-shade 9 |
| 本分支 | 2754 | **12** | 完全相同 |

⇒ 新增 12 例（2754−2742）**全部通过**，failed 数与分布逐位不变。
三个文件与 main **逐字节相同**（`git diff --quiet main..HEAD -- <file>` 全部通过）。

按 CLAUDE.md「不修无关 bug，在最终消息里提」的口径，**本改动不修它**。
建议另立项：把这三个文件的 `codeOf` 断言拆成 Node-only spec，或从 `index.html` 注册里移除
（它们本就是「Node 侧读源码」类判据，浏览器侧无意义）。
