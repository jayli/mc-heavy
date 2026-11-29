# Desert Camp 蓝图烘焙 Implementation Plan (P2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans（Native 内联 + 分支 `feat/desert-camp`，不用 worktree）。Steps use checkbox (`- [ ]`).

**Goal:** 把方案 A 的 8 件 MineColonies `.blueprint` 烘焙成 `assets/structures/camp_*.json`（stride 5 带朝向），并加 `check:data` 契约钉住过期。

**Architecture:** 分 4 批：① 蓝图入库 + 指纹模块骨架 → ② 分类映射（60 种源方块全覆盖，含占位块角色分流 / 台阶 half+facing / 栏杆邻居派生）→ ③ 烘焙器 + 8 件产物 → ④ `check:data` 契约 + 负向验证。照 `bake-town.mjs`（已删分支的唯一先例）与 `bake-ruined-citadel.mjs` 的结构，映射目标全部是 P1 已声明的 212 项。

**Tech Stack:** Node 26 + `tools/nbt-reader.mjs`（既有）+ `gunzipSync`。无新依赖。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md`（§2.3 八件清单 / §2.5 占位块语义 / §2.6 灯塔基座 / §4.4 替换表 / §4.6 有意偏离）
**前序:** P0 贴图 34 张（`10e5b66`）、P1 方块 212 项 + 10 样几何（`e7a9435`）

## Global Constraints

- **烘焙 = 数据格式转换**：不产生新贴图、不产生新几何。映射目标必须全在 `BLOCKS`（212 项）内。
- **源蓝图格式**（survey §1.2 实测 9515/9515 自证）：gzip + 未压缩大端 NBT；`blocks` 是 `int[]`，**每 int 打包 2 个 15 位下标**（高 16 位在前）；轴序 **`(y*sz+z)*sx+x`**（y-major）；体积校验 `ceil(sx·sy·sz/2) === blocks.length`。
- **未知源方块一律 throw**，不许静默丢弃 —— `makeColumnSetter` 对未注册名静默 return，那格变 air，**方块层面完全看不出是映射错了**（只表现为「墙上有个洞」）。
- **占位块按角色分流**（实测：`blocksubstitution` 平均暴露 0.75~1.26 面 = 墙体；`blocksolidsubstitution` 0.12~0.46 = 地基）。
- **倒置台阶用 `planks_step_updown`**（只上下颠倒），不用 `cobblestone_step_updown`（含水平镜像）。
- **`FACING_TO_ORIENT`**：`west:0 / south:1 / east:2 / north:3`（与 `giant-pyramid-fingerprint.mjs:47` 逐值相同，**import 而非另写一份**）。
- **栏杆/墙按邻居连接派生 orient**（用户裁定：转角件 vs 直段件，不得直查映射表丢朝向）。
- **产物格式**：`{version, stride:5, floorRow, palette:[name...], blocks:[x,y,z,idx,meta...]}`，x/z 相对包围盒中心，y 归一化到 1（`rasterizeStructure` 按 `y + b.y - 1` 落位）。
- **不做孤立格剔除**（与 `bake-medieval-ship` 不同）：建筑自带独立装饰件（火把/雕像），按邻域剔会删掉它们。`[结构 JSON]` 门禁另有「孤立列 + 超次高 5 格」判据兜住真异常。
- **素材入库** `assets/desert-camp/src/blueprints/`，**不放 `assets/structures/`**（那是产物目录，`check:data` 会当结构 JSON 解析）。
- 每批跑 `npm run check`；**不跑全套**。浏览器轻档的 12 例 `node:fs` 失败是 HEAD 既有问题，判据看「failed 仍 12 且分布不变」。
- 提交按具体文件名 stage。

## Review Focus

1. **未知源方块被静默丢弃** —— 建筑出现看不见的洞。判据：Task 2 的「未知一律 throw」+ Task 3 的 `sourceNonAir` 与产物格数对账。
2. **占位块被平铺成一种材质** —— 地基与墙体同色，建筑失去层次（实测两者暴露面数差 3 倍）。判据：Task 2 的角色分流单测（合成蓝图喂四种邻居形态）。
3. **倒置台阶朝向错** —— `half=top` 用了镜像几何。判据：Task 2 的 half 分流断言 + Task 3 的逐 orient 高侧核验。
4. **栏杆丢朝向** —— 直段与转角件都用同一 orient，护栏变成一排断杆。判据：Task 2 的邻居派生单测（四种连接形态）。
5. **蓝图换了但没重烘** —— 产物过期而格数可能还合理。判据：Task 1 指纹含源 sha + 全部映射参数，Task 4 门禁比指纹。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `assets/desert-camp/src/blueprints/*.blueprint` | 8 件源蓝图入库 |
| `tools/camp-fingerprint.mjs` | **唯一权威**：8 件定义 / 映射表 / 替换表 / 冻结指标 / 输入指纹 |
| `tools/camp-classify.mjs` | **纯函数**：源方块 → `{block, meta}`（零 `node:` 依赖，浏览器可 import） |
| `tools/bake-desert-camp.mjs` | 烘焙器：读蓝图 → 分类 → 居中 → 写产物 + meta |
| `assets/structures/camp_*.json` | 8 件产物 |
| `assets/structures/camp.meta.json` | 伴生 meta |
| `src/tests/test-camp-bake.js` | 分类纯函数单测（喂合成蓝图） |
| `tools/check-data.mjs` | 新增 `[兵营蓝图]` 环节 |
| `package.json` | `camp` 脚本 |

---

### Task 1: 蓝图入库 + 指纹模块骨架

**Files:**
- Create: `assets/desert-camp/src/blueprints/`（8 件）
- Create: `tools/camp-fingerprint.mjs`

**Interfaces:**
- Produces:
  - `CAMP_SRC_DIR` / `CAMP_OUT_DIR` / `CAMP_META`（绝对路径）
  - `CAMP_STRIDE = 5`
  - `CAMP_BUILDINGS`：`{ [key]: { source, style, out, role } }`，8 项
  - `campSourcePath(key)` / `campOutputPath(key)` / `campTileName(key)`
  - `campInputFingerprint()` → `{ input, sources }`
  - re-export `FACING_TO_ORIENT`（从 `giant-pyramid-fingerprint.mjs`）

- [x] **Step 1: 确认 8 件源文件与体积**

Run:
```bash
B=~/jaylli/minecolonies/src/main/resources/blueprints/minecolonies
for p in ancientathens/military/lighthouse1 medievaloak/military/guardtower2 cavern/military/default/barracks1 cavern/military/default/archery1 cavern/military/default/combatacademy1 pagoda/military/barrackstower1 ancientathens/military/gatehouse1 fortress/military/stable2; do ls -l "$B/$p.blueprint"; done
```
Expected: 8 行，全部存在（1053~1991 bytes）

- [x] **Step 2: 复制入库（先打印目标路径再执行）**

8 件按 `<key>.blueprint` 平铺入库（key 见下表），避免深目录：

| key | 源路径（相对 blueprints/minecolonies/） | role |
|---|---|---|
| `campLighthouse` | `ancientathens/military/lighthouse1` | center |
| `campGuardTower` | `medievaloak/military/guardtower2` | corner |
| `campBarracks` | `cavern/military/default/barracks1` | ring |
| `campArchery` | `cavern/military/default/archery1` | ring |
| `campCombatAcademy` | `cavern/military/default/combatacademy1` | ring |
| `campBarracksTower` | `pagoda/military/barrackstower1` | ring |
| `campGatehouse` | `ancientathens/military/gatehouse1` | ring |
| `campStable` | `fortress/military/stable2` | ring |

- [x] **Step 3: 写指纹模块骨架**

Create `tools/camp-fingerprint.mjs`：`CAMP_BUILDINGS` 8 项（含 `source` 原路径供 README 溯源）+ 路径函数 + `campInputFingerprint()`（此批只含源 sha + stride + 8 件定义；Task 2 补映射参数）。
文件头注明：依赖 `node:fs`/`node:crypto`，**`src/**` 与浏览器单测不得 import**；纯函数在 `camp-classify.mjs`。

- [x] **Step 4: 验证入库完整性与格式自证**

Run:
```bash
node --input-type=module -e "
const F=await import('./tools/camp-fingerprint.mjs');
const fs=await import('node:fs');const {gunzipSync}=await import('node:zlib');
const {NbtReader}=await import('./tools/nbt-reader.mjs');
for(const [k,def] of Object.entries(F.CAMP_BUILDINGS)){
  const raw=gunzipSync(fs.readFileSync(F.campSourcePath(k)));
  const r=new NbtReader(raw);r.u1();r.str();const n=r.payload(10);
  const vol=n.size_x*n.size_y*n.size_z;
  const ok=Math.ceil(vol/2)===n.blocks.length;
  console.log(k, n.size_x+'×'+n.size_y+'×'+n.size_z, '体积校验', ok?'✓':'✗');
}
"
```
Expected: 8 行全部 `✓`（这是「格式已正确解析」的第一道自证）

- [x] **Step 5: Commit**

```bash
git add assets/desert-camp/src/blueprints tools/camp-fingerprint.mjs
git commit -m "chore(desert-camp): 8 件 military 蓝图入库 + 指纹模块骨架"
```

---

### Task 2: 分类映射（60 种源方块全覆盖）

**Files:**
- Create: `tools/camp-classify.mjs`
- Modify: `tools/camp-fingerprint.mjs`（映射表 + 替换表进指纹）
- Create: `src/tests/test-camp-bake.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 1 的 `CAMP_BUILDINGS`
- Produces:
  - `classify(bp, x, y, z) -> {block: string, meta: number} | null`（null = 丢弃）
  - `substitutionRole(bp, x, y, z) -> 'floor'|'wall'|'roof'|'fallback'`
  - `railOrient(props) -> number`（栏杆/墙按邻居连接派生）
  - 从指纹模块 import：`CAMP_BLOCK_MAP` / `CAMP_STAIR_MAP` / `CAMP_SLAB_MAP` / `CAMP_DOUBLE_SLAB_FULL` / `CAMP_DOMUM_MAP` / `CAMP_SUBSTITUTION` / `CAMP_DROP_NAMESPACES` / `CAMP_DROP_NAMES` / `CAMP_FLOOR_MAX_Y`

⚠️ **`camp-classify.mjs` 必须零 `node:` 依赖**，但它要读映射表 —— 故映射表放**独立的纯数据模块** `tools/camp-map-data.mjs`（零依赖），指纹模块与 classify 都从它 import（红线 1：一份权威）。

- [x] **Step 1: 写失败测试（喂合成蓝图，不读真实文件）**

Create `src/tests/test-camp-bake.js`。合成蓝图助手：
```js
function mkBp(sx, sy, sz, cells) {
  // cells: Map<"x,y,z", {Name, Properties?}>
  return { sx, sy, sz, at: (x, y, z) => cells.get(`${x},${y},${z}`) ?? null };
}
```

必须有的用例：
```js
test('camp classify: 空气与 cave_air/void_air 都返回 null', ...);
test('camp classify: 未知源方块必须 throw（不许静默丢弃）', () => {
  const bp = mkBp(1,1,1, new Map([['0,0,0', {Name:'minecraft:__no_such__'}]]));
  assertThrows(() => classify(bp, 0, 0, 0));
});
test('camp classify: minecolonies 命名空间整批丢弃（hut 逻辑桩）', ...);
test('camp classify: 台阶 half=bottom → 正置，half=top → _updown', () => {
  // stone_brick_stairs + facing=west + half=bottom → stone_brick_stairs, meta=0
  // half=top → stone_brick_stairs_updown, meta=(0+2)&3=2
});
test('camp classify: 台阶 facing 缺失必须 throw', ...);
test('camp classify: 半砖 type=double → 整块', ...);
test('camp classify: 半砖 type 未知必须 throw', ...);
test('camp substitutionRole: y<=2 → floor', ...);
test('camp substitutionRole: 上方空气 → roof', ...);
test('camp substitutionRole: 水平>=2 邻居 → wall', ...);
test('camp substitutionRole: 其余 → fallback', ...);
test('camp classify: solid 占位 → sandstone，fluid → water', ...);
test('camp railOrient: 南北直段 → orient 1，东西直段 → orient 0', ...);
test('camp railOrient: 单侧连接（转角件）与无连接都给出确定值', ...);
test('camp classify: 床 part=head/tail → bed_head/bed_tail 且带 facing orient', ...);
test('camp classify: 门按 half 分流（本仓单方块整门 ⇒ 直接 oak_door）', ...);
```

⚠️ **每条断言的期望值必须先在真实数据上跑一次打印实际值**（CLAUDE.md 最高频坑第 1 条）。
`railOrient` 的具体取值由 Step 3 的实测决定，测试里写实测值。

- [x] **Step 2: 注册单测两处 + 跑 RED**

Run: `node tools/run-unit-node.mjs` → FAIL（模块不存在）

- [x] **Step 3: 实测栏杆连接的 orient 语义**

⚠️ **不能从 `orientation.js` 或 MC 定义推**（用户裁定：只能用真实 mesher 实测定）。
本仓 `fence`/`wall`/`bars` 都是「沿 X 的一排」语义（`handrailA` 同款）：
- orient 0 = 沿 X（东西向直段）
- orient 1 = 沿 Z（南北向直段）

Run（打印真实几何在四个 orient 下的延展轴）:
```bash
node --input-type=module -e "
const {TEMPLATES, rotateOffset}=await import('./src/mesh/mesher.js');
for(const g of ['fence','wall','bars']){
  for(const o of [0,1,2,3]){
    const qs=TEMPLATES[g];
    let lo=[9,9,9],hi=[-9,-9,-9];
    for(const q of qs) for(const v of q.v){
      const [rx,ry,rz]=rotateOffset(v[0]-0.5,v[1],v[2]-0.5,o);
      const p=[rx+0.5,ry,rz+0.5];
      for(let i=0;i<3;i++){if(p[i]<lo[i])lo[i]=p[i];if(p[i]>hi[i])hi[i]=p[i];}
    }
    console.log(g,'orient',o,'x跨度',(hi[0]-lo[0]).toFixed(3),'z跨度',(hi[2]-lo[2]).toFixed(3));
  }
}
"
```
Expected: orient 0/2 的 x 跨度 = 1（沿 X），orient 1/3 的 z 跨度 = 1（沿 Z）。
**按实测结果**定 `railOrient`：南北连接（north/south）→ 沿 Z → orient 1；东西 → orient 0。

- [x] **Step 4: 写映射表（纯数据模块）**

Create `tools/camp-map-data.mjs`（零 `node:` 依赖），含：

**`CAMP_BLOCK_MAP`**（直查，60 种普查里的非台阶/半砖/门/床项）：
同名直用：`cobblestone` `stone` `stone_bricks` `oak_planks` `stone_brick_wall` `torch` `dark_oak_fence` `oak_fence` `wall_torch` `stone_brick_slab`? (走半砖分支) `ladder` `cobblestone_wall` `coarse_dirt` `iron_bars` `barrel` `oak_button` `chest` `oak_trapdoor` `pumpkin` `crafting_table` `polished_andesite` `target` `dark_oak_fence_gate` `dirt_path` `campfire` `oak_fence_gate` `furnace` `oak_wall_sign` `spruce_door`? (走门分支)
语义近邻（**survey RENAME 已有口径**）：`diorite→stone_diorite` `dark_oak_planks→dark_planks` `oak_log→wood` `dark_oak_log→dark_oak` `hay_block→hay_bale`
丢弃（空串）：无 —— 本期 60 种全部有落点（P1 已补齐功能方块）

**`CAMP_STAIR_MAP`**（`源名 → [正置, 倒置]`）：
`oak_stairs→['planks_step','planks_step_updown']`（本仓无 oak_stairs，用既有木台阶）
`cobblestone_stairs→['cobblestone_step','planks_step_updown']`
`stone_brick_stairs→['stone_brick_stairs','stone_brick_stairs_updown']`
`diorite_stairs→['diorite_stairs','diorite_stairs_updown']`
`dark_oak_stairs→['dark_oak_stairs','dark_oak_stairs_updown']`

**`CAMP_SLAB_MAP`**：`oak_slab` `stone_brick_slab` `dark_oak_slab`（各 `[正置, 倒置]`，P1 已声明）
**`CAMP_DOUBLE_SLAB_FULL`**：`oak_slab→oak_planks` `stone_brick_slab→stone_bricks` `dark_oak_slab→dark_planks`
**`CAMP_DOMUM_MAP`**：`panel→stone_brick_slab`（**48 格全在 cavern 三大件里，各 16 格**，实测；
cavern 是石构风格 ⇒ 墙板用石砖半砖而不是 town 的 oak_slab）`blockbarreldeco_onside→barrel`（1 格，在灯塔）
`double_crossed→flower`（1 格，在兵营）；`vanilla_stairs_compat` 走台阶分支（8 格，全在灯塔）
⚠️ **`vanilla_stairs_compat` 的 props 实测**：`half=bottom/top` × `facing=north/south` 各 2 格，
`shape=straight`。它是「原版台阶的替身」但**不带材质信息** ⇒ 按灯塔主材还原成
`stone_brick_stairs(_updown)`（灯塔已知材质里 stone_bricks 42 格 + cobblestone 120 格）。
**`CAMP_DROP_NAMESPACES`**：`['minecolonies','multipiston']`（13 格 hut 逻辑桩）
**`CAMP_DROP_NAMES`**：`['jigsaw','redstone_wire','structure_void','barrier']`
**`CAMP_SUBSTITUTION`**：`{floor:'cobblestone', wall:'stone_bricks', roof:'cobblestone', fallback:'stone_bricks', solid:'sandstone', fluid:'water'}`
**`CAMP_FLOOR_MAX_Y = 2`**

⚠️ **`vanilla_stairs_compat` 的 Properties 已实测**（见上方 `CAMP_DOMUM_MAP`）：只有 half 与 facing，
无材质信息 ⇒ 按宿主建筑主材还原。`CAMP_STAIR_MAP` 需为它登一条。

- [x] **Step 5: 实现 classify + 跑 GREEN**

Create `tools/camp-classify.mjs`，分支顺序照 `bake-town.mjs:122`：
空气 → 丢弃命名空间/名字 → structurize 占位（角色分流）→ domum（台阶分支 or 近似表）→ 非 minecraft throw → 台阶 → 半砖 → 门 → 床 → 栏杆/墙（邻居派生）→ 直查表 → **throw**。

Run: `node tools/run-unit-node.mjs` → PASS

- [x] **Step 6: 映射参数进指纹**

Modify `tools/camp-fingerprint.mjs`：`campInputFingerprint()` 的 parts 加入全部映射表与替换表的 `JSON.stringify`（照 town 的「参数进指纹」口径）。

- [x] **Step 7: 负向验证（未知方块必须真 throw）**

用 `edit` 把 classify 末尾的 `throw` 改成 `return null`（读回确认），跑单测 → 「未知源方块必须 throw」必须 FAIL → `cp` 还原。

- [x] **Step 8: Commit**

```bash
git add tools/camp-map-data.mjs tools/camp-classify.mjs tools/camp-fingerprint.mjs src/tests/test-camp-bake.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(desert-camp): 蓝图分类映射（60 种源方块全覆盖 + 占位块角色分流）"
```

---

### Task 3: 烘焙器 + 8 件产物

**Files:**
- Create: `tools/bake-desert-camp.mjs`
- Modify: `package.json`, `tools/camp-fingerprint.mjs`（冻结指标）

**Interfaces:**
- Consumes: Task 2 的 `classify`
- Produces: `assets/structures/camp_*.json` ×8 + `camp.meta.json`；`CAMP_METRICS`（逐件格数/尺寸/palette 大小的冻结表）

- [x] **Step 1: 实现烘焙器**

Create `tools/bake-desert-camp.mjs`，照 `bake-town.mjs` 的 `bakeBase`：
读蓝图 → 扫非空气 bbox → 逐格 `classify` → 居中（x/z 减半宽中点，y 归一化到 1）→ palette 按首次出现顺序 → stride 5 写出。
**本期不做旋转变体**（8 件各一个基准朝向；布局期由 `desert-camp.js` 决定朝向，旋转在 P3 做）。
`--census` 只打印普查不写文件。
自检：`sourceNonAir === cells + dropped`（对账，Review Focus #1）。

- [x] **Step 2: 加 npm 脚本 + 跑烘焙**

Run: `npm run camp`
Expected: exit 0，8 件逐件输出（格数 / 尺寸 / palette 大小 / 丢弃数）

- [x] **Step 3: 冻结指标进指纹**

Modify `tools/camp-fingerprint.mjs`：加 `CAMP_METRICS`（逐件 `cells / width / height / depth / paletteSize / dropped`，值取 Step 2 实测），进指纹。
烘焙器断言产物与 `CAMP_METRICS` 逐项相等（不等 throw）。

- [x] **Step 4: 验证产物可被真实管线解析**

Run:
```bash
node --input-type=module -e "
const fs=await import('node:fs');
const {BLOCKS}=await import('./src/voxel/blocks-data.js');
const have=new Set(BLOCKS.map(b=>b.name));
const F=await import('./tools/camp-fingerprint.mjs');
for(const k of Object.keys(F.CAMP_BUILDINGS)){
  const d=JSON.parse(fs.readFileSync(F.campOutputPath(k),'utf8'));
  const bad=d.palette.filter(n=>!have.has(n));
  console.log(k,'stride',d.stride,'格数',d.blocks.length/5,'palette',d.palette.length,'未注册',bad.length?bad.join(','):'无');
}
"
```
Expected: 8 行，全部「未注册 无」，格数与 `CAMP_METRICS` 一致

- [x] **Step 5: 负向验证（格数对账必须真红）**

`cp` 备份烘焙器 → `edit` 让某件的 `classify` 结果被无条件丢弃一格 → 重跑必须 throw 在指标断言 → `cp` 还原。

- [x] **Step 6: Commit**

```bash
git add tools/bake-desert-camp.mjs package.json tools/camp-fingerprint.mjs assets/structures/camp_*.json assets/structures/camp.meta.json
git commit -m "feat(desert-camp): 蓝图烘焙器 + 8 件结构产物"
```

---

### Task 4: check:data 契约 + 全链路验证

**Files:**
- Modify: `tools/check-data.mjs`

- [x] **Step 1: 加 import 与检查函数**

`const CAMP_BP = await import('./camp-fingerprint.mjs');`
`checkCampBlueprints()` 判据：meta 存在且合法 → 指纹匹配 → 逐件产物存在 → `stride===5` → 格数/尺寸/palette 与 `CAMP_METRICS` 相等 → palette 全在 registry → `blocks.length % 5 === 0` → 逐格 meta ∈ [0,3]。
成功行涵盖全部判据。

- [x] **Step 2: 加调用点 + 跑 GREEN**

Run: `npm run check` → exit 0，含 `✓ [兵营蓝图] 8 件 …`

- [x] **Step 3: 负向验证（三条）**

1. 改 `CAMP_SUBSTITUTION.wall` 一个字 → 指纹不匹配必须报
2. 改 `CAMP_METRICS` 某件格数 +1 → 格数不符必须报
3. 手改产物 palette 塞一个未注册名 → 「palette 全在 registry」必须报
每条 `edit` 注入 + 读回确认 + `cp` 还原。

- [x] **Step 4: 最小充分集**

Run: `npm run check` → exit 0
Run: `node tools/run-unit-node.mjs` → PASS
Run: `npx playwright test tests/unit-fast.spec.mjs` → failed 仍 12（既有），新增用例全通过

- [x] **Step 5: 补执行记录 + Commit**

```bash
git add tools/check-data.mjs docs/superpowers/plans/2026-11-29-desert-camp-bake.md
git commit -m "feat(desert-camp): check:data 兵营蓝图契约 + P2 执行记录"
```

---

## 完成判据

- 8 件产物在 `assets/structures/`，palette 全在 registry（212 项），格数与冻结指标一致
- `npm run check` exit 0，含 `✓ [兵营蓝图]`
- Node 单测全通过；浏览器轻档 failed 仍 12（既有）
- 四处负向验证真红后还原（Task 2 一处 / Task 3 一处 / Task 4 三处）
- 4 批提交

## 后续（P3~P6）

锚点搜索 + 台地整形 + 11 座布局 → GEN 接线 → 容量与 genP95 实测 → Tier 4 像素。
---

## 执行记录（2026-11-29，分支 feat/desert-camp）

4 个任务全部完成，分 4 批提交。

### 两个缺陷靠真实蓝图抓到（合成单测拓不到）

计划里我写了「每条断言的期望值必须先在真实数据上跑一次」，实施时正是这条救了两次：

| 缺陷 | 我的假设 | 真实数据 | 后果 |
|---|---|---|---|
| **domum panel 的分流字段** | 按半砖的 `type`（bottom/top/double） | props 是 `{half:'top', type:'vertically_striped'}` —— **`type` 是花纹样式** | 照 type 分流会恒 throw（48 格全炸） |
| **`_wall` 后缀漏映射** | 实测 wall 几何四向对称 ⇒ 不需要 orient 派生 | 判「不需要 orient」时**连映射本身也漏了** | 171 格城墙全变空气 |

两条都已补回归单测（`test-camp-bake.js` 末尾「真实蓝图跑出来的两条回归」段）。
第二条特别值得记：**「这个字段不需要处理」不等于「这个方块不需要映射」**。

### 栏杆 orient 的实测标定

用真实 mesher 的 `rotateOffset` 量四个 orient 的延展轴：

| 几何 | orient 0/2 | orient 1/3 |
|---|---|---|
| `fence` | x 跨度 1.000（沿 X） | z 跨度 1.000（沿 Z） |
| `bars` | x 跨度 1.000 | z 跨度 1.000 |
| **`wall`** | **x/z 都 0.500** | **x/z 都 0.500** |

⇒ `fence`/`bars` 按邻居连接派生（南北→1，东西→0，多轴取连接数多的轴）；
**`wall` 四向对称，orient 对它零判别力，恒 0**。这与「栏杆必须按邻居派生」的用户裁定不冲突——
那条裁定的目的是「转角件 vs 直段件要区分」，而本仓 wall 几何本身就没有朝向差异。

### 实测证据

| 检查 | 结果 |
|---|---|
| 蓝图体积校验 | **8/8 ✓**（`ceil(vol/2) === blocks.length`，格式解析自证） |
| 入库逐字节核对 | 8/8 与上游 sha256 一致 |
| 真实蓝图分类 | 源 **10251** 格 → 产出 **10238** + 丢弃 **13**，对账 ✓，**零错误** |
| 丢弃的 13 格 | 全是 `minecolonies:blockhut*` / `blockminecoloniesrack` 逻辑桩 |
| 目标方块种类 | **52 种**，全部在 registry（212 项）内 |
| 产物校验 | 8 件 stride=5、格数/palette 与冻结值逐项相等、meta 全在 [0,3]、下标无越界 |
| `npm run check` | exit 0；`✓ [兵营蓝图] 8 件产物 / 10238 格（丢弃 13 格 hut 逻辑桩）…` |
| `[结构 JSON]` | 85 → **93** 个结构，8 件新产物无孤立悬空块 |
| Node 单测 | 132 文件 / **2822 例全通过**（P2 新增 34 例） |

### 逐件产物

| key | 尺寸 | 格数 | 丢弃 | palette | role |
|---|---|---:|---:|---:|---|
| campLighthouse | 13×28×18 | 1547 | 1 | 23 | center |
| campGuardTower | 7×27×7 | 553 | 1 | 15 | corner |
| campBarracks | 26×14×12 | 2234 | 3 | 13 | ring |
| campArchery | 26×14×12 | 2034 | 1 | 21 | ring |
| campCombatAcademy | 26×14×12 | 2046 | 1 | 19 | ring |
| campBarracksTower | 11×19×11 | 637 | 2 | 16 | ring |
| campGatehouse | 18×19×6 | 675 | 1 | 19 | ring |
| campStable | 16×20×16 | 512 | 3 | 15 | ring |

⚠️ **bbox 不对称是正常的**：偶数跳度居中后必然偏一格（width=26 ⇒ loX=-12, hiX=13）。
P3 的布局要用精确 bbox，不能只存半宽。

### 五处负向验证（全部精确命中后 cp 还原）

1. classify 末尾 `throw` → `return null`：单测「未知源方块必须 throw」真红
2. 烘焙器少产一格：`campStable.cells: 0 ≠ 冻结 512`
3. 对账断言 `+1`：`campLighthouse: 对账失败 源 1548 ≠ 产出 1547 + 丢弃 1`
4. 改 `CAMP_SUBSTITUTION.wall` 一个字：指纹 `e185d5f1…` → `6031f425…`，门禁报过期
5. 改 `CAMP_METRICS.campStable.cells` 512→513：**同时**报格数不符与 meta 指标不符
6. 产物 palette 塞 `__not_registered__`：报「palette 含未注册方块」

（计划列 4 处，实际做了 6 处 —— Task 3 的指标与对账分别验了一次。）

### 两份 FACING_TO_ORIENT 的一致性自检

浏览器单测不能 import 依赖 `node:fs` 的指纹模块，故建了零依赖副本 `camp-orient-data.mjs`。
`campInputFingerprint()` 开头断言两份 `JSON.stringify` 相等，不等则 throw ——
防止「单测全绿而真实烘焙朝向错」的漂移。

### 浏览器轻档

`tests/unit-fast.spec.mjs`：**total 2822 / passed 2810 / failed 12**。
failed 仍是那 12 例 HEAD 既有的 `node:fs` 问题（P0 已用 page.route 对照证明），
分布未变 ⇒ P2 新增 34 例两侧都通过（Node 侧 2822 全绿）。
