# 持剑初始姿态对齐原版 实施计划（v3.62）

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（本会话内实施）。
> 步骤用 `- [ ]` 复选框跟踪。

**Goal:** 把剑的静止姿态从「竖直贴右缘、窄边朝玩家」改成「剑身斜倾 11.5°、宽面朝向玩家、微微后仰」，挥砍动画逐位不变。

**Architecture:** 只改 `weapon-catalog.js` 的三个旋转常量与 `transform.position`（重推相机空间目标基后闭式反解），
`view-weapon.js` / loader / 挥砍参数一行不动。新判据落在**相机空间基向量 + 屏幕投影几何**上（Tier 4 像素只作辅助）。

**Tech Stack:** three r185.1（vendor，import map）/ Playwright / Node 单测 runner。

**Spec:** `docs/superpowers/specs/2026-12-01-sword-idle-pose-design.md`

## Global Constraints

- catalog 的 `rotation` 单位是**弧度**，用 `(deg * Math.PI) / 180` 表达式写（禁硬编码小数）。
- `SWORD_LENGTH_SCALE = 1.2534` 不变；`swingPivot` / `swing.*` / `swingSeconds` 不变。
- 冻结值**重标而不是放宽**：只改期望数字，判据语义与上下界一个不动。
- 不碰枪（pistol/mag7/minigun/carbine）与 `view-arm.js`。
- 负向验证注入用 `edit`，还原用 `cp` 副本（禁 `git checkout`）。
- 测量口径：节点局部坐标 = 模型坐标 − bbox 中心，**不乘 loader 归一化系数**（`node.scale` 已被 catalog scale 覆写）。

## Review Focus

1. **宽面朝向反转**：面法线朝**背离**相机（`faceCos` 取绝对值时仍绿）⇒ 判据要钉 `faceN.z > 0`（朝相机），不只钉 `|cos|`。
2. **剑尖翻向镜头**：`rotation` 符号弄反会让 tipZ > hiltZ ⇒ 既有「刃朝前」判据必须仍绿。
3. **度/弧度混用**：直填度数 ⇒ 既有「`|rotation| ≤ π`」判据必须仍绿。
4. **挥砍被连带改歪**：新姿态下 9 条轨迹判据（前进量 / 单调 / 峰数 / 柄藏屏下 / 左移）必须全绿。
5. **剑体出屏**：倾角加大后 bbox 右移 ⇒ 既有「窗内 > 55%」「尖在右半屏且在上半屏」必须仍绿。

---

### Task 1: 新判据先红 —— 宽面朝向 + 剑身倾角

**Files:**
- Modify: `tests/sword.spec.mjs`（在「剑体朝向与视窗内占比」用例之后插入新 test）
- Test: 自身

**Interfaces:**
- Consumes: `window.__MC_GAME__.player.viewWeapon.node`、`g.camera`、`mesh.geometry.attributes.position`（每盒 24 顶点，el2 = 主剑身）
- Produces: 新 test 名 `'静止姿态：剑面朝向玩家 + 剑身斜倾（v3.62）'`

- [ ] **Step 1: 写失败测试**

新增 test，量三个量并断言：
- `faceN.z > 0.5`（宽面法线朝相机；当前实测 −0.387 ⇒ 红）
- `wideShare > 0.75`（宽面投影份额 = `WIDE_AREA·|F·toCam| / (WIDE_AREA·|F·toCam| + EDGE_AREA·|W·toCam|)`，
  `WIDE_AREA = 0.875×0.25`、`EDGE_AREA = 0.875×0.0625`，来自 `sword.json` el2 的 `size`；当前 0.536 ⇒ 红）
- `bladeTiltDeg` ∈ `[8, 16]`（可见剑身中轴相对屏幕竖直的倾角，参考图 11.47°；当前 0.81° ⇒ 红）

倾角量法：沿 el2 局部长轴取 61 个截面（每截面 4 角），投影后取落在 `0 ≤ y ≤ 720` 的截面，
对 `(ymid, xmid)` 最小二乘拟合斜率 m，`tilt = atan(−m)`。

- [ ] **Step 2: 跑它确认真红**

Run: `npx playwright test tests/sword.spec.mjs -g "静止姿态" --reporter=list`
Expected: FAIL，报文里 `faceN.z=-0.387`、`wideShare=0.536`、`tilt=0.81`

- [ ] **Step 3: 备份 catalog 供负向还原**

Run: `cp src/player/weapons/weapon-catalog.js /tmp/weapon-catalog.v361.bak.js`

---

### Task 2: 重推目标基并反解 transform

**Files:**
- Modify: `src/player/weapons/weapon-catalog.js`（`SWORD_ROTATION_X/Y/Z` 常量 + `WEAPONS[SWORD].transform.position` + 目标基注释）
- Test: `tests/sword.spec.mjs`（Task 1 的新判据 + 既有 12 条）

**Interfaces:**
- Consumes: Task 1 的判据
- Produces: `SWORD_ROTATION_X = (-133.145 * Math.PI) / 180`、`_Y = (-60.190 * Math.PI) / 180`、`_Z = (-107.793 * Math.PI) / 180`；
  `position = [1.32431, -0.46158, -1.42946]`

- [ ] **Step 1: 改三个旋转常量与 position**

值取 Spec §5（候选 K）。注释重写：旧注释的目标基「+X → (0, √3/2, 0.5)」是缺陷根因，
新基写清 L / F / W 三个向量与「屏幕倾角由可见段中轴拟合迭代命中」的口径。

- [ ] **Step 2: 跑新判据确认转绿**

Run: `npx playwright test tests/sword.spec.mjs -g "静止姿态" --reporter=list`
Expected: PASS，实测 `faceN.z≈0.876`、`wideShare≈0.90`、`tilt≈11.5`

- [ ] **Step 3: 跑整个 sword.spec 确认挥砍与几何未被改歪**

Run: `npx playwright test tests/sword.spec.mjs --reporter=list`
Expected: 14 passed（原 13 + 新 1）

---

### Task 3: 冻结值重标 + Node 轻档

**Files:**
- Modify: `src/tests/test-weapons.js`（`'weapon catalog: 剑的第一人称摆放冻结值'` 的期望值与注释）
- Test: 自身

- [ ] **Step 1: 先跑确认它真红**

Run: `node tools/run-unit-node.mjs --only=test-weapons.js`
Expected: FAIL，`deg.join(',')` 期望 `'163.64,20.65,-168.68'` 实得 `'-133.15,-60.19,-107.79'`

- [ ] **Step 2: 重标期望值（只改数字与实测注释）**

`deg.join(',')` → `'-133.15,-60.19,-107.79'`；`position.map(toFixed(3)).join(',')` → `'1.324,-0.462,-1.429'`；
`scale` 期望 `1.253` 不变。注释里的实测屏幕读数同步为本轮实测（柄 (940,983) / 尖 (1120,327) / 跨度 46.3% / 窗内 60.7%）。
`swing.shift >= -1.5` 的下界注释同步（新姿态下柄左移 630px 仍在屏幕右侧）。

- [ ] **Step 3: 跑 Node 轻档确认绿**

Run: `node tools/run-unit-node.mjs --only=test-weapons.js,test-view-bob-wiring.js,test-view-bob.js`
Expected: 0 失败

---

### Task 4: 负向验证 + 门禁 + 文档

**Files:**
- Modify: `docs/roadmap.md`（v3.62 行）、`docs/pitfalls.md`（测量坑一条）
- Test: 负向注入（临时，必须还原）

- [ ] **Step 1: 负向验证 —— 把 rotation 改回旧值，新判据必须真 FAIL**

用 `edit` 把三个常量改回 `163.639 / 20.654 / -168.683`，读回源码确认注入落地，
跑 `npx playwright test tests/sword.spec.mjs -g "静止姿态"` ⇒ 必须 FAIL；
再用 `cp /tmp/weapon-catalog.v361.bak.js src/player/weapons/weapon-catalog.js` 还原并复跑 ⇒ PASS。

- [ ] **Step 2: 门禁**

Run: `npm run check`
Expected: arch ✓ / data ✓ / lint 0 error（warning 数不高于既有基线）

- [ ] **Step 3: 消费方 spec 复核**

Run: `npx playwright test tests/sword.spec.mjs tests/unit-fast.spec.mjs --reporter=list`
Expected: 全绿（`unit-fast` 覆盖浏览器内 `test-weapons.js`）

- [ ] **Step 4: 文档**

`docs/roadmap.md` 加 v3.62 行（用户诉求 / 根因 / 实测前后对照表 / 验证证据）；
`docs/pitfalls.md` 记「loader 归一化 scale 被 catalog scale 覆写 ⇒ 探针多乘一次会让屏幕读数小一半」。