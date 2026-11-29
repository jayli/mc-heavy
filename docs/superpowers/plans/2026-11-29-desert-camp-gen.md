# Desert Camp GEN 接线 Implementation Plan (P4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans（Native 内联 + 分支 `feat/desert-camp`）。Steps use checkbox (`- [ ]`).

**Goal:** 让沙漠兵营地带真正出现在世界里：layout 携带锚点 → 台地整形（阶段 2.46）→ 11 座光栅化（阶段 2.96）→ 撒布/植被/地标全让路。

**Architecture:** 分三批：① 产物注册 + layout 携带 + 地标压制 → ② `apply.js` 两个新阶段（台地 2.46 / 建筑 2.96）→ ③ 让路三处（撒布剔除 / pointContext 植被 / 空地植被）+ 真实 GEN 验收。照 `ruinedCitadel` / `jungleFortress` 的既有接线，逐处对齐。

**Tech Stack:** 无新依赖。改动集中在 `structure-json.js` / `structure-layout.js` / `apply.js` / `desert-camp.js`。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md` §4.5
**前序:** P3 锚点/台地/布局（`2b3b951`），8 件产物 10238 格

## Global Constraints

- **`apply.js` 阶段层序载荷性**（红线）：调换会让「树冠打穿屋顶」「祭坛被广场材质盖回」这类**方块层面看不出因果**的缺陷复活。新阶段位置必须写明理由。
- **台地阶段 2.46**：在 2.45 浅水高台**之后**、2.4 高台地带**之前**。理由：三者都是地基级内容且锚点层已互斥；浅水高台整形半径 133 更大，先让它定型。
- **建筑阶段 2.96**：在 2.95 丛林要塞**之后**、2.5 空中结构**之前**。保持「地面级先于空中级」既有层序。
- ⚠️ **台地必须在建筑之前**（2.46 < 2.96）：建筑要落在整平后的地面上。反序会把建筑底部削掉。
- **产物注册从 `DESERT_CAMP_KEYS` 派生**，不手写 8 行（红线 1：漏一行会让那件**静默不出现** —— `rasterizeStructure` 拿到空 blocks 直接 return）。
- **key → 文件名映射**：`campLighthouse` → `camp_lighthouse.json`（camelCase → snake_case，照 `ARENA_VARIANTS` 的手法）。
- **光栅化落位**：`y = anchor.floorY - (floorRow - 1)`，产物 `floorRow=1` ⇒ `y = floorY`（贴地层 y=1 落在 floorY）。
- **不补 groundSupport**：台地已向下填实到 WORLD_MIN_Y+1，补柱是重复写。
- **压制函数必须有廉价距离门**（`ruined-citadel.js:490` 记的实测教训：不加门让 `computeRegionLayout` 从 7.81 → 8.57ms/region，而它在 GEN 计时路径上被 9 个邻域各调一次）。
- **压制用「圆↔矩形相交」而不是「中心在占地内」**（大竞技场实测：plainLand 中心在占地外 1 格但半径 15 伸进来 ⇒ 中心判据漏压，16 格植被穿模）。
- **让路判据转调唯一权威**（`inDesertCampFootprint` / `inDesertCampPlateau`），不在 apply.js 重写 `Math.abs(dx) <= 45`。
- 每批跑 `npm run check`；**不跑全套**。浏览器轻档 12 例 `node:fs` 失败是既有问题。
- ⚠️ **改了 apply.js / structure-layout.js 属全局基础设施**：它们的消费方是**全部** GEN spec ⇒ 最小集要含 `tests/structure-gen.spec.mjs` + 既有大结构 GEN spec（`ruined-citadel` / `burning-arena` / `jungle-fortress` / `shallow-tarn`）。

## Review Focus

1. **产物漏注册** —— 那件静默不出现，方块层面看不出（`rasterizeStructure` 空 blocks 直接 return）。判据：Task 1 的「8 个 key 全在 STRUCTURE_FILES 且磁盘文件存在」。
2. **台地与建筑反序** —— 建筑底部被削掉。判据：Task 2 的真实 GEN 后「11 座逐件格数与产物一致」。
3. **压制函数无距离门** —— layout 耗时涨，GEN 计时窗口被占满。判据：Task 1 的 layout 耗时对照 + Task 3 的 `structure-gen` p95。
4. **让路漏一处** —— 撒布/树/巨树长进营地（穿模）。判据：Task 3 的「占地内零撒布、零植被」逐格扫。
5. **缓坡带被误让路** —— 缓坡是自然地表，该长草却什么都不长。判据：Task 3 的「缓坡带允许植被」+ 用户裁定「空地要按周边 biome 密度植树植草」。

---

## File Structure

| 文件 | 改动 |
|---|---|
| `src/gen/structures/structure-json.js` | `STRUCTURE_FILES` 从 `DESERT_CAMP_KEYS` 派生 8 项 |
| `src/gen/structures/desert-camp.js` | 加 `desertCampSuppressedLandmarks`（带廉价距离门） |
| `src/gen/structures/structure-layout.js` | 携带 `desertCamp` 字段 + 压制接线 |
| `src/gen/structures/apply.js` | 阶段 2.46 台地 / 2.96 建筑 / 撒布剔除 / pointContext |
| `src/tests/test-desert-camp-gen.js` | 真实 Worker GEN 验收（Tier 1） |
| `tests/desert-camp.spec.mjs` | Playwright 真实 GEN（Tier 1，含 genP95） |
| `tools/test-tiers.mjs` | 归档新 spec |

---

### Task 1: 旋转变体 + 产物注册 + layout 携带 + 地标压制

**Files:**
- Modify: `tools/bake-desert-camp.mjs`（加 `campGatehouseO1` 变体）
- Modify: `tools/camp-fingerprint.mjs`（第 9 件定义 + 指标）
- Modify: `src/gen/structures/desert-camp-data.js`（KEYS 9 项 + BBOX 第 9 项 + 槽位改指）
- Modify: `src/gen/structures/desert-camp-layout.js`（gatehouse 槽位 orient 改 0）
- Modify: `src/gen/structures/structure-json.js`
- Modify: `src/gen/structures/desert-camp.js`
- Modify: `src/gen/structures/structure-layout.js`
- Create: `src/tests/test-desert-camp-gen.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: P3 的 `computeDesertCampAnchor` / `desertCampOverlapsRegion` / `DESERT_CAMP_KEYS`
- Produces:
  - `STRUCTURE_FILES.campLighthouse` … 8 项
  - `desertCampSuppressedLandmarks(anchor, regionX, regionZ, seed) -> {pyramid, frozenMountain, plainLand, island, snowLand, giantPyramid, skyIslands}`
  - `layout.desertCamp`（`{wx, wz, floorY, span} | null`）

- [ ] **Step 1: 写失败测试**

Create `src/tests/test-desert-camp-gen.js`：
```js
test('desert-camp gen: 8 个 key 全在 STRUCTURE_FILES 且磁盘文件存在', ...);
test('desert-camp gen: key→文件名映射是 camelCase→snake_case', () => {
  assertEqual(STRUCTURE_FILES.campLighthouse, 'camp_lighthouse.json');
  assertEqual(STRUCTURE_FILES.campCombatAcademy, 'camp_combat_academy.json');
});
test('desert-camp gen: layout 携带 desertCamp（占地触及的 region 才有）', ...);
test('desert-camp gen: 压制函数对远处 region 走廉价门（全 false）', ...);
test('desert-camp gen: 压制用圆↔矩形相交（中心在外但半径伸进来也要压）', ...);
```
⚠️ 磁盘检查是 Node-only（浏览器无 fs）⇒ 那部分放 `check:data`，单测只验映射表。

- [ ] **Step 2: RED**

Run: `node tools/run-unit-node.mjs` → FAIL

- [ ] **Step 3: 烘焙旋转变体（先做，后面都依赖它）**

Modify `bake-desert-camp.mjs`：加 `variantOf(base, o)`（照 `bake-town.mjs`）——
逐格 `rotateOffset(x,0,z,o)` + `meta=(meta+o)&3` + 重新居中。
只为 `campGatehouseO1` 烘一个变体（源同 `campGatehouse`，o=1）。
重烘 → 冻结指标加第 9 件 → `desert-camp-data.js` 的 KEYS/BBOX 同步 →
槽位 `campGatehouse` 改指 `campGatehouseO1` 且 orient 改 0。

⚠️ **验证旋转正确性**：变体的 bbox 必等于 `rotatedBBox('campGatehouse', 1)`
（实测 x[-2,3] z[-9,8]），且格数与原件相等（旋转不增删格）。

- [ ] **Step 4: 产物注册（从 KEYS 派生）**

Modify `structure-json.js`：import `DESERT_CAMP_KEYS`，在 `STRUCTURE_FILES` 定稿前加循环：
```js
for (const key of DESERT_CAMP_KEYS) {
  BASE_STRUCTURE_FILES[key] = `${key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}.json`;
}
```
注释写明：手写 8 行会漏，漏一件静默不出现（照 ARENA_VARIANTS 的理由）。

- [ ] **Step 5: 压制函数（带廉价距离门）**

Modify `desert-camp.js`：加 `desertCampSuppressedLandmarks`，照 `ruinedCitadelSuppressedLandmarks:482` 的结构：
廉价门（region AABB 到营地矩形最近距离 > MAX_REACH 则全 false）→ `hits(cx,cz,r)` 圆↔矩形 → 逐个地标判。
⚠️ 营地方形对称（HALF_X = HALF_Z = 45），gapX/gapZ 用同一个 HALF。

- [ ] **Step 6: layout 携带**

Modify `structure-layout.js`：
- import `computeDesertCampAnchor` / `desertCampOverlapsRegion` / `desertCampSuppressedLandmarks`
- 在 `jungleFortress` 之后加 `desertCampAll` / `desertCamp` / `dcSuppress`
- 把 `dcSuppress` 接进既有的地标压制链（照 `rcSuppress` 的用法）
- return 加 `desertCamp`
- JSDoc 的 layout 形状加一行

- [ ] **Step 7: GREEN + check**

Run: `node tools/run-unit-node.mjs` → PASS
Run: `npm run check` → exit 0

- [ ] **Step 8: layout 耗时对照（Review Focus #3）**

Run（交替对照，看分布不看单次）:
```bash
node --input-type=module -e "
const {computeRegionLayout}=await import('./src/gen/structures/structure-layout.js');
for(let round=0;round<3;round++){
  const t=performance.now();
  for(let rx=-3;rx<=3;rx++)for(let rz=-3;rz<=3;rz++)computeRegionLayout(rx,rz,12345);
  console.log('round',round,(performance.now()-t).toFixed(1),'ms / 49 region');
}
"
```
记录实测值进注释。⚠️ 若比 P3 前显著变慢，检查廉价门是否生效。

- [ ] **Step 9: Commit**

```bash
git add tools/bake-desert-camp.mjs tools/camp-fingerprint.mjs assets/structures/camp_gatehouse_o1.json assets/structures/camp.meta.json src/gen/structures/desert-camp-data.js src/gen/structures/desert-camp-layout.js src/gen/structures/structure-json.js src/gen/structures/desert-camp.js src/gen/structures/structure-layout.js src/tests/test-desert-camp-gen.js src/tests/test-desert-camp-layout.js src/tests/index.html tools/test-tiers.mjs tools/check-data.mjs
git commit -m "feat(desert-camp): 城门楼旋转变体 + 产物注册 + layout 携带 + 地标压制"
```

---

### Task 2: apply.js 两个新阶段

**Files:**
- Modify: `src/gen/structures/apply.js`
- Modify: `src/tests/test-desert-camp-gen.js`

**Interfaces:**
- Consumes: Task 1 的 `layout.desertCamp`；P3 的 `fillDesertCampPlateau` / `computeDesertCampPlacements`
- Produces: 真实 GEN 后营地台地 + 11 座建筑出现在世界里

- [ ] **Step 1: 追加失败测试（真实 GEN）**

```js
test('desert-camp gen: 真实 GEN 后台地内圈是雕花砂岩', async () => {
  // 用 applyStructuresToColumn 跑营地中心所在 column
  // 断言 floorY 那层是 chiseled_sandstone
});
test('desert-camp gen: 11 座逐件格数与产物一致（防台地削掉建筑）', async () => {
  // 扫营地全部 column，逐件统计属于该件的方块数
});
test('desert-camp gen: 台地在建筑之前（建筑底部不被削）', async () => {
  // 断言每座产物 y=1 层的方块都在世界里
});
```
⚠️ GEN 单测要 `await applyStructuresToColumn`，照 `test-burning-arena-gen.js:51` 的 `genColumn` 助手。

- [ ] **Step 2: RED**

- [ ] **Step 3: 阶段 2.46 台地整形**

Modify `apply.js`：在阶段 2.45 循环**之后**、阶段 2.4 **之前**插入：
```js
// ---- 阶段 2.46：沙漠兵营台地（Desert Camp，2026-11-29）----
// 层序理由：① 在 2.45 浅水高台之后（它整形半径 133 更大，先定型）；
//          ② 在 2.4 高台地带之前（三者地基级且锚点层互斥）；
//          ③ **必须在阶段 2.96 建筑光栅化之前** —— 建筑要落在整平后的地面上。
for (const layout of layouts) {
  const dc = layout.desertCamp;
  if (!dc) continue;
  fillDesertCampPlateau(column, dc, seed, registry);
}
```
⚠️ `fillDesertCampPlateau` 内部已做「只扫本 column 与整形区交集」，故此处不需 AABB 早退（但加一个更省）。

- [ ] **Step 4: 阶段 2.96 建筑光栅化**

在阶段 2.95 **之后**、2.5 **之前**插入：
```js
// ---- 阶段 2.96：沙漠兵营 11 座建筑 ----
// 层序：在丛林要塞（2.95）之后、空中结构（2.5）之前（地面级先于空中级）。
// ⚠️ 台地已在 2.46 整平 ⇒ 这里只光栅化，不再削平（反序会削掉建筑底部）。
// ⚠️ 不补 groundSupport：台地已向下填实到 WORLD_MIN_Y+1。
const dcAnchors = layouts.map((l) => l.desertCamp).filter(Boolean);
if (dcAnchors.length) await preloadStructures(DESERT_CAMP_KEYS);
for (const dc of dcAnchors) {
  for (const p of computeDesertCampPlacements(dc)) {
    // 件级 AABB 裁剪（用精确 bbox，不用半宽）
    if (!bboxIntersectsColumn(p, column)) continue;
    const fr = floorRowOf(p.type);
    rasterizeStructure(p.type, p.wx, p.floorY - (fr - 1), p.wz, setBlock, column, registry, seed, false);
  }
}
```
⚠️ **朝向问题（必须先解决）**：`campGatehouse` 槽位要 o=1，而 P2 只烘了基准朝向。

**实测定案：烘焙期出旋转变体**（照 `medieval-ship` 的 `medieval_ship_o0..o3` 先例）。
理由：
- 红线 3「重计算全部离开主线程」—— 运行期逐格旋转是 GEN 热路径上的额外计算；
- `rasterizeStructure` 加 orient 参数会动既有 8 个调用点（风险大）；
- 既有先例（medieval-ship / arena）都是烘焙期定版，运行期零旋转逻辑。

**但只烘需要的朝向**：11 个槽位里只有 `campGatehouse` 用 o=1，其余全部 o=0
⇒ 只需为它多烘 **1 个变体**（`camp_gatehouse_o1.json`），不是 8×4=32 个。
新增 key `campGatehouseO1`，槽位改指它、orient 改 0（旋转已在产物里）。
⚠️ 产物内部的 `meta`（台阶/栏杆自身朝向）必须同步 `(meta + o) & 3`，
否则建筑转了而台阶没转 ⇒ 朝向错乱（照 `bake-town.mjs` 的 `variantOf`）。

- [ ] **Step 5: GREEN + check**

- [ ] **Step 6: 负向验证（反序必须真红）**

`cp` 备份 apply.js → `edit` 把台地循环移到建筑之后 → 「11 座格数一致」必须 FAIL → 还原。

- [ ] **Step 7: Commit**

```bash
git add src/gen/structures/apply.js src/tests/test-desert-camp-gen.js
git commit -m "feat(desert-camp): GEN 接线（台地阶段 2.46 + 11 座建筑阶段 2.96）"
```

---

### Task 3: 让路三处 + 真实 GEN 验收

**Files:**
- Modify: `src/gen/structures/apply.js`（撒布剔除 / pointContext）
- Create: `tests/desert-camp.spec.mjs`
- Modify: `tools/test-tiers.mjs`, `src/tests/test-desert-camp-gen.js`

- [ ] **Step 1: 追加失败测试**

```js
test('desert-camp gen: 占地内零撒布结构（逐格扫）', ...);
test('desert-camp gen: 占地内零植被（树/草/花）', ...);
test('desert-camp gen: 缓坡带允许植被（不是 kind:none）', ...);
test('desert-camp gen: 空地按沙漠 biome 密度长 dead_bush/cactus', ...);
```

- [ ] **Step 2: 撒布剔除**

在 `apply.js:851` 附近加一行：
```js
if (inDesertCampFootprint(x, z, desertCampAnchors)) continue;
```

- [ ] **Step 3: pointContext 让路**

在 `inRuinedCitadelFootprint` 分支之后加：
```js
// 沙漠兵营：占地整片让路（kind:'none'），缓坡带用专属 kind（保留长沙的扩展位）
if (inDesertCampFootprint(wx, wz, layouts.map((l) => l.desertCamp))) return { kind: 'none' };
for (const layout of layouts) {
  const dc = layout.desertCamp;
  if (dc && inDesertCampPlateau(wx, wz, dc)) return { kind: 'desertCamp', dc };
}
```
⚠️ 顺序：占地判据在前（更严），缓坡在后。

- [ ] **Step 4: 空地植被（用户裁定：不能光秃秃）**

⚠️ 用户裁定「移植新建筑时空地与过渡带都要按周边 biome 密度植树植草」。
营地内圈是人工铺地（不该长草），但**11 座之间的空地**与**缓坡带**要长沙漠植被。
实施时先实测：`kind:'none'` 会不会把空地也禁掉？若会，改为逐格判「建筑真占那一格」
（用户裁定：**逐格判占位，不是列级**）。

- [ ] **Step 5: Playwright 真实 GEN spec**

Create `tests/desert-camp.spec.mjs`：真实 Worker GEN 后验锚点/11 座/台地/让路，
照 `tests/town.spec.mjs`（已删分支）的 `READY`/`STABLE` 等待口径。

- [ ] **Step 6: 最小充分集（改全局基础设施 ⇒ 含既有大结构 GEN）**

Run: `npm run check`
Run: `node tools/run-unit-node.mjs`
Run: `npx playwright test tests/structure-gen.spec.mjs tests/desert-camp.spec.mjs`
⚠️ `structure-gen` 含 **genP95 < 10ms** 冻结门 —— 若撞门**停下来报告**，不擅自放宽。

- [ ] **Step 7: 负向验证（漏让路必须真红）**

`cp` 备份 → 注掉撒布剔除那行 → 「占地内零撒布」必须 FAIL → 还原。

- [ ] **Step 8: Commit**

```bash
git add src/gen/structures/apply.js tests/desert-camp.spec.mjs tools/test-tiers.mjs src/tests/test-desert-camp-gen.js
git commit -m "feat(desert-camp): 撒布/植被/地标全让路 + 真实 GEN 验收"
```

---

## 完成判据

- 8 件产物注册且 layout 携带；地标压制带廉价门
- 真实 GEN 后：台地内圈雕花砂岩、11 座格数与产物一致、占地内零撒布零植被
- 缓坡带与空地按沙漠 biome 长植被（用户裁定）
- `npm run check` exit 0；`structure-gen` 的 genP95 < 10ms **不撞门**
- 三处负向验证真红后还原
- 3 批提交

## 后续（P5~P6）

容量与 genP95 实测（cutout 峰值 / m3-fullscene 200MiB）→ Tier 4 像素实测。