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

- [ ] **Step 1: 写失败测试**

```js
test('desert-camp world: 空地长沙漠植被（按周边 biome 密度，不是光秃秃）', async () => {
  // 扫建筑占地外的格，统计 cactus/dead_bush 数量
  // 断言 > 0 且密度与营地外同 biome 区域同量级（0.5%~3%）
});
test('desert-camp world: 建筑占地内仍零植被（逐格判占位不能漏）', ...);  // 既有判据仍须绿
test('desert-camp world: 建筑 bbox 外一格允许长草（不是列级禁写）', ...);
```
⚠️ **断言前先跑一次打印实际值**（当前应为 0 株）。

- [ ] **Step 2: RED**

Run: `node tools/run-unit-node.mjs --only=test-desert-camp-world.js` → 空地植被那条 FAIL（0 株）

- [ ] **Step 3: 导出逐格占位判据**

Modify `desert-camp-layout.js`：加 `inDesertCampBuilding(wx, wz, placements)`，
用精确 bbox 逐格判（`wx >= p.loX && wx <= p.hiX && ...`）。
⚠️ 注释写明这是**用户裁定的逐格口径**，列级判据会把矮墙上方的空气也禁写。

- [ ] **Step 4: pointContext 带出 placements + 阶段 3 消费**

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

- [ ] **Step 5: GREEN + 密度对照**

Run: `node tools/run-unit-node.mjs --only=test-desert-camp-world.js` → PASS
打印实测：空地株数 / 空地格数 = 密度，与营地外同 biome 对照。

- [ ] **Step 6: 负向验证（列级判据必须真红）**

`cp` 备份 → 把逐格判据改成「列级」（只要该 (x,z) 列有任何建筑就禁写）→
「bbox 外一格允许长草」必须 FAIL → 还原。
⚠️ 若列级与逐格在本布局下等价（建筑都是落地的），改注入方向：把 `inDesertCampBuilding`
恒返回 true（等于全禁）→ 空地植被那条必须 FAIL。

- [ ] **Step 7: check + Commit**

---

### Task 2: 容量与性能实测

**Files:**
- Create: `tools/camp-capacity-probe.mjs`（一次性探针，**不入库**）或加进 bake 脚本的 `--census-capacity`
- Modify: `docs/superpowers/plans/2026-11-29-desert-camp-capacity.md`（实测记录）

- [ ] **Step 1: Node 侧真实 mesher 算 11 座的通道顶点**

照 `bake-ruined-citadel.mjs:530` 的 `censusOrient` 手法：造 18³ view，
把产物逐格填进去，`buildSectionMesh` 取 opaque/cutout/transparent 的 positions.length / 3。
⚠️ **必须 ×1.25 换成 reserved** 再与容量比。

- [ ] **Step 2: 与冻结容量比**

`cutout.active=550 × avgVerts 3200 × 1.25 = 2.20M`。
营地 cutout reserved 增量 / 2.20M = 占比。
⚠️ 既有峰值 38.3%（`render-world.js:38`）⇒ 加营地后是否仍在余量内。

- [ ] **Step 3: 跑既有容量门**

Run: `npx playwright test tests/m3-fullscene.spec.mjs`
Expected: PASS（`gpuVertexBytes < 200MiB`）
⚠️ 若红**停下来报告**，不改阈值。

- [ ] **Step 4: GEN 耗时门**

Run: `npx playwright test tests/structure-gen.spec.mjs`
Expected: PASS（genP95 < 10ms）
⚠️ P4 已过，本批复核（Task 1 加了阶段 3 分支，可能影响）。

- [ ] **Step 5: bench（可选，不与回归并发）**

⚠️ `npm run bench` 不带 `--check` 会重写 `docs/m3-baseline.*` ⇒ 若跑了必须 `git checkout` 恢复。
本批**优先用 Node 侧探针 + 既有 spec**，避免动冻结基线。

- [ ] **Step 6: 记录实测 + Commit**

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