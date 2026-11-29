# Desert Camp Tier 4 像素实测 Implementation Plan (P6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans（Native 内联 + 分支 `feat/desert-camp`）。Steps use checkbox (`- [ ]`).

**Goal:** 用真实 GPU 像素证明营地三件事：① 台地在画面上可辨（不是「数值全绿而看不出」）；② 11 座建筑上屏；③ 夜里火把/营火发光。**完成后切回 main 只提交实施报告，不合并实现代码。**

**Architecture:** 一个 `tests/desert-camp-visual.spec.mjs`，照 `cloud-softness.spec.mjs` 的夹具口径（真实 `camera.project` 算取样点 / 隐藏 HUD / `pushModal` 停帧循环 / `waitWorldSettled`）。三条主判据 + 两条负向验证。

**Tech Stack:** Playwright + pngjs（既有）。无新依赖。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md` §2.11 台地判别力 / §5 Tier 4
**前序:** P5（`6b16a9d`），营地已在世界里，容量与 GEN 门均通过

## Global Constraints

- ⚠️ **台地判别力不能量均值差**：实测 `chiseled_sandstone` 与 `sand` 均值色距**仅 9**（几乎同色）⇒ 必须量**纹理方差 / 图案分区**，均值判据零判别力（设计稿 §2.11）。
- ⚠️ **取样点由真实 `camera.project` 算**，不写死屏幕坐标（`wet-surface` 那轮实测过写死会取到天空）。
- ⚠️ **必须隐藏全部 HUD**（`#hud-root > *` / `#crosshair` / `#settings-btn`）：perf-hud 半透明黑底会造假暗区。
- ⚠️ **`pushModal` 停帧循环**后再手动 `renderer.render`（照 cloud-softness），否则相机被帧循环覆盖。
- ⚠️ **避开 lookAt 退化**：俯视/仰视用 `up=(0,0,-1)`，水平视线用 `up=(0,1,0)`。
- ⚠️ **冻动态源**：`?style=noon&weather=clear` 固定昼夜与天气；相机手动摆位后停帧循环 ⇒ viewBob/stepLift/玩家下落不参与。
- ⚠️ **发光判据必须先藏同色宿主**（memory 的焰魔法阵教训）：营地里火把本身是被测物，量它时不能有其他 emissive 体干扰。
- **URL**：`/?vd=4&seed=12345&style=noon&weather=clear&skybox=0`（纯色天空便于区分建筑轮廓）。
- 每步跑 `npm run check`；spec 要归档进 `tools/test-tiers.mjs` 的 `PIXEL`。
- ⚠️ **收尾纪律（用户明确指令）**：P6 提交到 `feat/desert-camp` → `git checkout main` → **只写实施报告并提交** → **不合并任何实现代码**。

## Review Focus

1. **均值判据零判别力** —— 色距 9 时「有差异」恒真。判据：Task 1 用方差比 + 负向验证（换成 sand 铺地必须红）。
2. **取样点落在天空** —— 写死屏幕坐标的经典坑。判据：所有取样走 `camera.project`。
3. **建筑被 HUD 遮挡误判** —— 判据：隐藏 HUD 后再截图。
4. **发光判据被宿主淹没** —— 判据：夜景取样先确认周围无其他 emissive。
5. **报告夹带实现代码** —— 用户明确禁止。判据：收尾时 `git diff main..feat/desert-camp --stat` 确认 main 只多一个报告文件。

---

### Task 1: 像素 spec（三条主判据 + 两条负向）

**Files:**
- Create: `tests/desert-camp-visual.spec.mjs`
- Modify: `tools/test-tiers.mjs`（PIXEL 归档）

- [ ] **Step 1: 写 spec 骨架 + 夹具**

照 `cloud-softness.spec.mjs`：`waitWorldSettled` / `regionLuma` / `camera.project` 取样。
新增 `regionStdDev(png, cx, cy, r)`（纹理方差，台地判别力的核心）。
传送玩家到营地：`g._teleportTo(a.wx, a.floorY + 2, a.wz)` 或直接摆相机。

- [ ] **Step 2: 判据①台地可辨（方差比）**

俯视机位在台地上方，取两个采样区：**内圈铺地**（chiseled_sandstone）与**营地外自然沙地**（sand）。
断言 `stdDev(内圈) / stdDev(沙地) > 阈值`（阈值由实测标定，不拍脑袋）。
⚠️ **先跑一次打印两个 stdDev 的实际值**再定阈值。

- [ ] **Step 3: 判据②11 座上屏**

远景机位（营地斜上方），逐件用 `camera.project` 算屏幕位置，
断言该点邻域**非天空像素**（建筑轮廓存在）。
⚠️ 灯塔最高（28 格）⇒ 用它验「最高点未被削」。

- [ ] **Step 4: 判据③夜里火把亮**

切 `style=night`（或 `g.dayNight` 设夜），取火把位置邻域亮度，
与「同位置白天」或「相邻无火把处」对照。
⚠️ 先确认取样区无其他 emissive 体。

- [ ] **Step 5: 负向验证两条**

1. 把台地铺地临时改成 `sand`（`g.editor.setBlocks`）→ 方差比判据必须 FAIL
2. 把火把 `emissive` 临时置 0（或藏掉火把）→ 夜景判据必须 FAIL
⚠️ 用**运行期改世界**而不是改源码（像素探针的标准手法，不动仓库文件）。

- [ ] **Step 6: 归档 + check + Commit**

```bash
git add tests/desert-camp-visual.spec.mjs tools/test-tiers.mjs
git commit -m "test(desert-camp): Tier 4 像素实测（台地纹理判别力 / 11 座上屏 / 夜里火把亮）"
```

---

### Task 2: 切回 main 写实施报告（不带实现代码）

- [ ] **Step 1: 确认分支状态干净**

Run: `git status --short --branch`（应无未提交改动）

- [ ] **Step 2: 切回 main**

Run: `git checkout main`
⚠️ **不做任何 merge / cherry-pick / rebase**。

- [ ] **Step 3: 写实施报告**

Create `docs/desert-camp-implementation-report.md`：
- 六个阶段（P0~P6）各做了什么、提交哈希、实测证据
- 关键设计决策与裁定出处
- **十几个靠真实数据抓到的缺陷**（这是报告的核心价值）
- 冻结门实测值
- 未完成项与后续建议
- ⚠️ 明确写「实现代码在 `feat/desert-camp` 分支，未合并主干」

- [ ] **Step 4: 验证 main 只多报告文件**

Run: `git status --short`（应只有报告一个新文件）
Run: `npm run check` → exit 0（main 的实现未被改动）

- [ ] **Step 5: 提交报告到 main**

```bash
git add docs/desert-camp-implementation-report.md
git commit -m "docs(desert-camp): 沙漠兵营地带实施报告（实现在 feat/desert-camp，未合并）"
```

- [ ] **Step 6: 确认实现代码未进 main**

Run: `git log --oneline -3`（main 只多一个 docs 提交）
Run: `ls src/gen/structures/desert-camp*.js`（应不存在）

---

## 完成判据

- 三条像素判据 + 两条负向验证全部真跑
- spec 归档进 PIXEL 档
- `npm run check` exit 0
- **main 只多一个报告文件**，实现代码仍在 `feat/desert-camp`