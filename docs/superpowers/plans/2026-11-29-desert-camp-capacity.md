# Desert Camp 空地植被与容量实测 Implementation Plan (P5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans（Native 内联 + 分支 `feat/desert-camp`）。Steps use checkbox (`- [ ]`).

**Goal:** ① 让 11 座之间的空地按沙漠 biome 密度长植被（用户裁定「不能光秃秃」）；② 用真实 mesher 实测营地的通道容量与 GEN 耗时，确认不撞冻结门。

**Architecture:** 分两批：① 空地植被（`pointContext` 新增专属 kind + 逐格判建筑占位，照用户裁定「只在建筑真占那一格让位」）→ ② 容量与性能实测（Node 侧真实 mesher 算 cutout 顶点 + 既有 bench/spec 门）。

**Tech Stack:** 无新依赖。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md` §2.13 容量预算 / §4.5 植被让路
**前序:** P4 GEN 接线（`f01f143`），营地已在世界里，7 例 GEN 单测全绿

## Global Constraints

- ⚠️ **用户裁定：逐格判占位，不是列级** —— 「生成物避让建筑必须逐格判占位（只在建筑真占那一格让位），列级 (x,z) 判据会把矮墙上方的空气也禁写、把树冠垂直切断」。
- ⚠️ **用户裁定：新建筑的空地与过渡带要按周边 biome 密度植树植草**，否则「光秃秃的很奇怪」。
- **沙漠植被密度权威在 `rollVegetation`**（`vegetation.js:226`）：cactus 1% / dead_bush 0.5%，**不另写一份密度**。
- **实测规模**：营地 8281 格，建筑占地 1851 ⇒ **空地 6430 格（77.6%）**，按 1.5% 密度应长约 **96 株**。
- **容量验收口径是 reserved**（= 1.25 × 已用顶点，`render-world.js:204`），不是「已用」。
- **冻结门**：`cutout.active=550`（maxVerts 2.20M）、三通道静态 188.83MiB / `m3-fullscene` 门 **200MiB**、`genP95 < 10ms`。
- ⚠️ **数字不符时停下来报告**，不擅自改断言或放宽阈值（CLAUDE.md）。
- ⚠️ **bench 不可与回归并发**（既有教训：争 GPU 会互相拖死）；`npm run bench` 不带 `--check` 会**重写冻结基线** ⇒ 诊断后必须 `git checkout` 恢复。
- 每批跑 `npm run check`；浏览器轻档 12 例 `node:fs` 失败是既有问题。

## Review Focus

1. **列级判据把空地上方也禁写** —— 用户明确否掉的写法。判据：Task 1 的「建筑 bbox 外一格允许长草」。
2. **另写一份植被密度** —— 与周边沙漠不一致（用户要「按周边 biome 密度」）。判据：Task 1 的密度对照（营地空地 vs 营地外同 biome）。
3. **草长在建筑里** —— 逐格判占位漏了 y 维度（建筑是多层的）。判据：Task 1 的「建筑占地内零植被」仍绿。
4. **cutout 峰值撞门被漏报** —— 用「已用」而不是 reserved 比。判据：Task 2 显式 ×1.25。
5. **bench 重写冻结基线** —— 提交它等于静默放宽门禁。判据：Task 2 结束时 `git status` 确认 `docs/m3-baseline.*` 无 diff。

---

### Task 1: 空地植被（逐格判建筑占位）

**Files:**
- Modify: `src/gen/structures/apply.js`（`pointContext` 的 desertCamp 分支 + 阶段 3 消费）
- Modify: `src/gen/structures/desert-camp-layout.js`（导出逐格占位判据）
- Modify: `src/tests/test-desert-camp-world.js`

**Interfaces:**
- Produces: `inDesertCampBuilding(wx, wz, placements) -> boolean`（逐格，唯一权威）
- `pointContext` 对营地返回 `{kind:'desertCamp', dc, placements}`（带出 placements 供阶段 3 逐格判）

- [x] **Step 1: 写失败测试**

```js
test('desert-camp world: 空地长沙漠植被（按周边 biome 密度，不是光秃秃）', async () => {
  // 扫建筑占地外的格，统计 cactus/dead_bush 数量
  // 断言 > 0 且密度与营地外同 biome 区域同量级（0.5%~3%）
});
test('desert-camp world: 建筑占地内仍零植被（逐格判占位不能漏）', ...);  // 既有判据仍须绿
test('desert-camp world: 建筑 bbox 外一格允许长草（不是列级禁写）', ...);
```
⚠️ **断言前先跑一次打印实际值**（当前应为 0 株）。

- [x] **Step 2: RED**

Run: `node tools/run-unit-node.mjs --only=test-desert-camp-world.js` → 空地植被那条 FAIL（0 株）

- [x] **Step 3: 导出逐格占位判据**

Modify `desert-camp-layout.js`：加 `inDesertCampBuilding(wx, wz, placements)`，
用精确 bbox 逐格判（`wx >= p.loX && wx <= p.hiX && ...`）。
⚠️ 注释写明这是**用户裁定的逐格口径**，列级判据会把矮墙上方的空气也禁写。

- [x] **Step 4: pointContext 带出 placements + 阶段 3 消费**

`pointContext` 的 desertCamp 分支改为带 `placements`（算一次，避免阶段 3 逐格重算）。
阶段 3 加 `ctx.kind === 'desertCamp'` 分支：
```js
} else if (inColumn && ctx.kind === 'desertCamp') {
  // 空地按沙漠 biome 密度长植被（用户裁定「不能光秃秃」），但**逐格判建筑占位**
  if (inDesertCampBuilding(wx, wz, ctx.placements)) continue;
  const roll = rollVegetation(wx, wz, 'DESERT', seed);
  if (roll.plant) setBlock(wx, desertCampSurfaceYAt(wx, wz, ctx.dc, seed) + 1, wz, roll.plant);
}
```
⚠️ **y 用台地地表高度**（`desertCampSurfaceYAt`）而不是 `ctx.h`（自然高度）——
台地已改地形，用自然高度会把草种在空中或埋进地下。

- [x] **Step 5: GREEN + 密度对照**

Run: `node tools/run-unit-node.mjs --only=test-desert-camp-world.js` → PASS
打印实测：空地株数 / 空地格数 = 密度，与营地外同 biome 对照。

- [x] **Step 6: 负向验证（列级判据必须真红）**

`cp` 备份 → 把逐格判据改成「列级」（只要该 (x,z) 列有任何建筑就禁写）→
「bbox 外一格允许长草」必须 FAIL → 还原。
⚠️ 若列级与逐格在本布局下等价（建筑都是落地的），改注入方向：把 `inDesertCampBuilding`
恒返回 true（等于全禁）→ 空地植被那条必须 FAIL。

- [x] **Step 7: check + Commit**

---

### Task 2: 容量与性能实测

**Files:**
- Create: `tools/camp-capacity-probe.mjs`（一次性探针，**不入库**）或加进 bake 脚本的 `--census-capacity`
- Modify: `docs/superpowers/plans/2026-11-29-desert-camp-capacity.md`（实测记录）

- [x] **Step 1: Node 侧真实 mesher 算 11 座的通道顶点**

照 `bake-ruined-citadel.mjs:530` 的 `censusOrient` 手法：造 18³ view，
把产物逐格填进去，`buildSectionMesh` 取 opaque/cutout/transparent 的 positions.length / 3。
⚠️ **必须 ×1.25 换成 reserved** 再与容量比。

- [x] **Step 2: 与冻结容量比**

`cutout.active=550 × avgVerts 3200 × 1.25 = 2.20M`。
营地 cutout reserved 增量 / 2.20M = 占比。
⚠️ 既有峰值 38.3%（`render-world.js:38`）⇒ 加营地后是否仍在余量内。

- [x] **Step 3: 跑既有容量门**

Run: `npx playwright test tests/m3-fullscene.spec.mjs`
Expected: PASS（`gpuVertexBytes < 200MiB`）
⚠️ 若红**停下来报告**，不改阈值。

- [x] **Step 4: GEN 耗时门**

Run: `npx playwright test tests/structure-gen.spec.mjs`
Expected: PASS（genP95 < 10ms）
⚠️ P4 已过，本批复核（Task 1 加了阶段 3 分支，可能影响）。

- [x] **Step 5: bench（可选，不与回归并发）**

⚠️ `npm run bench` 不带 `--check` 会重写 `docs/m3-baseline.*` ⇒ 若跑了必须 `git checkout` 恢复。
本批**优先用 Node 侧探针 + 既有 spec**，避免动冻结基线。

- [x] **Step 6: 记录实测 + Commit**

把实测数字写进计划文档的执行记录（含 reserved 换算过程）。

---

## 完成判据

- 空地按沙漠密度长植被（实测株数 > 0，密度与周边同量级）
- 建筑占地内仍零植被；bbox 外一格允许长草
- cutout reserved 增量实测，与 2.20M 容量比有明确占比
- `m3-fullscene`（200MiB）与 `structure-gen`（genP95 < 10ms）两道门**均通过**
- `docs/m3-baseline.*` 无 diff（未静默放宽基线）
- 两处负向验证真红后还原
- 2 批提交

## 后续（P6）

Tier 4 像素实测：台地纹理判别力（chiseled_sandstone vs sand 的方差比）、11 座上屏、夜里火把亮。
---

## 执行记录（2026-11-29，分支 feat/desert-camp）

两项完成，分两批提交（`db2b1d0` + 本批）。

### Task 1：空地植被

**根因**：P4 的 `pointContext` 对占地返回 `kind:'none'`（什么都不长），而实测营地
8281 格中建筑只占 1851 ⇒ **空地 6430 格（77.6%）全被禁**，正是用户说的「光秃秃」。

**修法**：整形区（含占地）统一给专属 `kind:'desertCamp'`，阶段 3 **逐格判**
`inDesertCampBuilding` 后决定长不长。y 用**台地地表高度**（`desertCampSurfaceYAt`）
而不是 `ctx.h`（自然高度）—— 台地已改地形，用自然高度会把草种在空中或埋进地下。

**实测**：空地 6430 格 ⇒ cactus **59** + dead_bush **39** = **98 株**，密度 **1.52%**，
与周边沙漠同量级（判据源是同一份 `rollVegetation`，密度一致是构造性的）。

⚠️ **P4 那条「零外来植被」判据要收窄**：cactus/dead_bush 是**合法空地植被**不是穿模，
实测 98 株与 `rollVegetation` 逐值吻合。判据改为只拦非沙漠植被（树/草/花/巨树/杜鹃）。

⚠️ **巨树/杜鹃仍被挡**：三个既有判据只放行 `normal`/`water` ⇒ 专属 kind 自动被挡，
不会有大树长进营地（只允许单格沙漠植物）。

### Task 2：容量与性能实测

**方法**：Node 侧真实 mesher（`buildSectionMesh`），按 16³ 切 section，
验收口径 **reserved = 1.25 × 已用顶点**（`render-world.js:204`）。

| 通道 | 已用顶点 | reserved(×1.25) | 容量 maxVerts | 占比 |
|---|---:|---:|---:|---:|
| opaque | 160,480 | 200,600 | 4,275,000 | **4.69%** |
| **cutout** | **47,644** | **59,555** | **2,200,000** | **2.71%** |
| transparent | 1,236 | 1,545 | 375,000 | 0.41% |

营地 11897 建筑格 + 台地铺地 = 32944 世界格，77 个 section。
既有 cutout 峰值 38.3% ⇒ 加营地约 **41%**，余量充足（不改 CAPACITY）。

**单变量对照复核**：只算 11 座建筑（不含台地）⇒ cutout 仍是 **47644**
⇒ 台地铺地是 opaque 整块不产 cutout，测量可信。

⚠️ **探针自身踩了一个测量坑**：初版自证用「单个 32³ view 塞整座 27 格高的塔」，
得 cutout=0 —— 因为 `buildSectionMesh` **只输出 y∈[1,16] 那一层 section**，上层被丢。
主探针按 16³ 正确切分故未犯此错。**「测量方法错」会伪装成「缺陷不存在」**（CLAUDE.md 那条）。

**两道冻结门（实跑）**：

| 门 | 实测 | 阈值 | 结果 |
|---|---|---|---|
| `m3-fullscene` gpuVertexBytes | **203,250,000 B = 193.83 MiB** | < 200 MiB | ✅ 余量 6.17 MiB |
| `structure-gen` genP95 | 通过 | < 10 ms | ✅ |
| `m3-fullscene` frameMs.p95 | 9.9 ms | < 16.7 ms | ✅ |
| `m3-fullscene` voxelBytes | 40,108,032 B = 38.25 MiB | < 45 MiB | ✅ |

**营地 GEN 耗时**：中心 column 的 `applyStructuresToColumn` 8 次排序
`0.97 / 1.28 / 1.58 / 1.64 / 1.69 / 2.05 / 2.13 / 2.35` ms ⇒ 中位 **1.69 ms**（门 10 ms）。

⚠️ **冻结基线未被动**：`docs/m3-baseline.{md,json}` 全程无 diff（未跑不带 `--check` 的 bench）。

### 负向验证

**逐格判据恒 true（全禁）** → **3 例真红**：空地 0 株 + 「bbox 外一格被误判」×2。
这正是用户否掉的列级写法的症状。`cp` 还原后 10 例全绿。

### 实测证据汇总

| 检查 | 结果 |
|---|---|
| `npm run check` | exit 0 |
| Node 轻档 | 136 文件 / **2866 例全通过** |
| 新 GEN 单测 | **10 例全绿**（含空地密度、bbox 外一格、密度对照） |
| `m3-fullscene` + `structure-gen` | **2 passed**（exit 0） |
| 冻结基线 | 无 diff |

## 后续（P6）

Tier 4 像素实测：台地纹理判别力（chiseled_sandstone vs sand 的**方差比**，不是均值差 ——
两者均值色距仅 9）、11 座上屏、夜里火把亮。
