# Desert Camp 锚点/台地/布局 Implementation Plan (P3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans（Native 内联 + 分支 `feat/desert-camp`，不用 worktree）。Steps use checkbox (`- [ ]`).

**Goal:** 让沙漠兵营地带在废弃堡垒西侧确定性落位（91×91），地面削平铺雕花砂岩，11 座建筑按「中心灯塔 + 四角守卫塔 + 环上六件」布局。

**Architecture:** 三项依次做、分三批提交：① `desert-camp-data.js`（纯数据）+ `desert-camp.js`（锚点搜索，照 `burning-arena.js` 的粗筛+精检两级）→ ② `desert-camp-terrain.js`（台地整形，照 `fillTarnPlateau` 的削平+填实+缓坡三步）→ ③ `desert-camp-layout.js`（11 座落位，用 P2 产物的精确 bbox + `rotateOffset`）。全部 Worker 同构纯函数（红线 8：无 DOM 无 three）。

**Tech Stack:** 无新依赖。Tier 1 必须 TDD（纯函数算法）。

**Spec:** `docs/superpowers/specs/2026-11-29-desert-camp-design.md`（§2.7 选址 / §2.8 布局 / §3.4 台地 / §4.5 接线）
**前序:** P2 产物 8 件 10238 格（`6d610af`），`camp.meta.json` 有逐件精确 bbox

## Global Constraints

- **Worker 同构**（红线 8）：`src/gen/**` 不得 import three、不得自建 Worker、无 DOM。
- **依赖方向单向**：`voxel ← gen ← mesh ← render`。`desert-camp-layout.js` 可以 import `mesh/mesher.js` 的 `rotateOffset`（既有先例：`bake-town.mjs` 这么做），但**反向不行**。
- ⚠️ **`desert-camp-data.js` 必须零依赖纯数据**（照 `ruined-citadel-data.js`）：node 侧指纹模块与浏览器/Worker 侧都要读它，而指纹模块依赖 `node:fs`。
- **锚点搜索照既有两级结构**：粗筛用 `Math.floor(HALF/COARSE_STEP)`（**不是 ceil** —— 粗筛只能是精检的必要条件，更宽不能更严），网格**向四周外扩 gi 格**（否则窗边缘候选的邻域越界被静默误杀）。两条都是 `ruined-citadel.js:305` 记的实测坑。
- **避让 6 类地基级结构**：城市 / 废弃堡垒 / **丛林要塞** / 大竞技场 / 围场 / 浅水高台 / 高台地带。
  ⚠️ **P0 的选址探针漏了丛林要塞**（它也在城西！`JUNGLE_FORTRESS_HALF_X=80 / HALF_Z=77`）。本轮重测已补，91×91 仍 **8/8 seed 有解**。
- **营地不避让废弃堡垒本身**（用户要求「贴它旁边」），但要保证占地不与它重叠 ⇒ 搜索起点 = 堡垒半宽 + 营地半宽 + gap。
- **台地整形三步**（照 `fillShallowTarnBasin`）：① targetY 以上清空 ② 铺地表 ③ **向下填实到 WORLD_MIN_Y+1**（防玩家挖开地面掉进 `carveCaves` 的洞；天然水也要换成石头）。
- **只扫本 column 与整形区的交集**（圆外/方外一格都不碰，性能 + 零影响）。
- **布局用精确 bbox**（`loX/hiX/loZ/hiZ`），不用半宽 —— 偶数跳度居中后必然不对称（width=26 ⇒ loX=-12, hiX=13）。
- **旋转后的 bbox 必须用 `rotateOffset` 实算**，不能假设「转 90° 就是宽高互换」（实测 gatehouse o=1 是 x[-2,3] z[-9,8]，不是简单的 6×18 对称）。
- 每批跑 `npm run check`；**不跑全套**。浏览器轻档 12 例 `node:fs` 失败是 HEAD 既有问题，判据看「failed 仍 12 且分布不变」。
- 提交按具体文件名 stage。

## Review Focus

1. **粗筛用 ceil 或网格不外扩** —— 合法候选被静默误杀，部分 seed 一个落点都找不到。判据：Task 1 的「粗筛是精检必要条件」单测 + 8 seed 全有解断言。
2. **漏避让丛林要塞** —— 两个大结构静默互相穿插（锚点层各自认为对方不存在，光栅化后写胜）。判据：Task 1 的避让单测（含 jf）+ seed 31337 的实测拒因。
3. **台地不向下填实** —— 玩家挖开地面掉进洞穴。判据：Task 2 的「targetY 以下无空气/无水」单测。
4. **缓坡把地表材质刷错** —— 沙漠里冒出一圈绿草（`fillShallowTarnBasin` 记的 v2.15 实测坑）。判据：Task 2 的「圆外零改动 + 缓坡带材质」单测。
5. **布局用半宽而非精确 bbox** —— 建筑重叠或超出营地边界 1~2 格。判据：Task 3 的「11 座两两不重叠 + 全在营地内」单测（用真实 bbox）。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `src/gen/structures/desert-camp-data.js` | **纯数据零依赖**：HALF / SLOPE / 11 座槽位定义 / 建筑 key 清单 |
| `src/gen/structures/desert-camp.js` | 锚点搜索 + 占地判据 + region 裁剪 + 地标压制 |
| `src/gen/structures/desert-camp-terrain.js` | 台地整形（削平 / 铺地 / 填实 / 缓坡） |
| `src/gen/structures/desert-camp-layout.js` | 11 座落位（精确 bbox + rotateOffset + 间隔校验） |
| `src/tests/test-desert-camp.js` | 锚点 Tier 1 单测 |
| `src/tests/test-desert-camp-terrain.js` | 台地 Tier 1 单测 |
| `src/tests/test-desert-camp-layout.js` | 布局 Tier 1 单测 |

---

### Task 1: 纯数据 + 锚点搜索

**Files:**
- Create: `src/gen/structures/desert-camp-data.js`
- Create: `src/gen/structures/desert-camp.js`
- Create: `src/tests/test-desert-camp.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Produces:
  - `DESERT_CAMP_HALF = 45`（91×91）
  - `DESERT_CAMP_SLOPE = 8`（外缘缓坡宽度）
  - `DESERT_CAMP_SPANS = [5, 6, 7, 8]`（先严后松档）
  - `DESERT_CAMP_MAX_GAP`（向西搜索上限）
  - `DESERT_CAMP_KEYS`（8 个建筑 key，与 `camp.meta.json` 一致）
  - `computeDesertCampAnchor(seed) -> {wx, wz, floorY, span} | null`
  - `desertCampCandidateValid(wx, wz, span, seed) -> {ok:true, minH, maxH, span} | {ok:false, why}`
  - `inDesertCampFootprint(wx, wz, anchors) -> boolean`
  - `desertCampOverlapsRegion(anchor, regionX, regionZ) -> boolean`
  - `desertCampSuppressedLandmarks(anchor, regionX, regionZ, seed)`
  - `clearDesertCampCache()`

- [ ] **Step 1: 写失败测试**

Create `src/tests/test-desert-camp.js`，必须有的用例：
```js
test('desert-camp: 8 个 seed 全部有解（用户要求必须生成）', () => {
  for (const seed of [12345, 99999, 1, 7, 2026, 31337, 42, 8888]) {
    const a = computeDesertCampAnchor(seed);
    assertNotNull(a, `seed ${seed} 无落点`);
    assertTrue(a.span <= 8);
  }
});
test('desert-camp: 锚点确定性（同 seed 两次逐字段相等）', ...);
test('desert-camp: 占地全沙漠 + 全干燥（h > SEA_Y）', ...);
test('desert-camp: 占地不与废弃堡垒重叠（贴它旁边但不穿插）', ...);
test('desert-camp: 占地不与丛林要塞重叠（P0 探针漏了这条）', ...);
test('desert-camp: 占地出城 + 净距 >= CITY_TRANSITION_SIZE', ...);
test('desert-camp: candidateValid 与搜索侧共用同一判据（红线 1）', () => {
  // 锚点自身必须 candidateValid.ok === true
});
test('desert-camp: inDesertCampFootprint 边界（含 ±HALF，外一格 false）', ...);
test('desert-camp: overlapsRegion 对跨 region 的占地为 true', ...);
```

⚠️ **断言前先跑一次打印实际值**：8 seed 的锚点坐标、span、距堡垒距离。

- [ ] **Step 2: 注册单测两处 + RED**

Run: `node tools/run-unit-node.mjs` → FAIL（模块不存在）

- [ ] **Step 3: 写纯数据模块**

Create `desert-camp-data.js`：`HALF=45` / `SLOPE=8` / `SPANS=[5,6,7,8]` / `MAX_GAP` / `DESERT_CAMP_KEYS`（8 个 key）。
文件头注明：零依赖纯数据，node 侧指纹与 Worker 侧共读（照 `ruined-citadel-data.js`）。

- [ ] **Step 4: 实现锚点搜索**

Create `desert-camp.js`，照 `burning-arena.js:248` 的结构：
- 搜索窗：以**废弃堡垒锚点**为中心环形展开（不是从城市边界线性扫）—— 用户要求「贴堡垒旁边」，环形能保证「最近」语义。
  ⚠️ 若堡垒锚点为 null（理论上不会，它有兜底档），本结构返回 null（不阻断 GEN）。
- 粗筛网格：`gi = Math.floor(HALF / COARSE_STEP)`，网格外扩 gi 格，一次算好 biome + height。
- `coarseOk`：邻域全沙漠 + 全干燥 + 高差 ≤ span。
- `fixedBlockerAt`：避让 6 类（**含丛林要塞**），**不避让堡垒本身**但要保证不重叠。
- `exactFootprint`：逐格精检（步进 1，不是 2）。
- 先严后松遍历 `SPANS`，取第一个有解的档。
- `ANCHOR_MEMO` 缓存（照既有，上限 64）。

- [ ] **Step 5: GREEN + 打印实测值**

Run: `node tools/run-unit-node.mjs` → PASS
Run（打印 8 seed 实测，写进注释）:
```bash
node --input-type=module -e "
const M=await import('./src/gen/structures/desert-camp.js');
for(const s of [12345,99999,1,7,2026,31337,42,8888]) console.log(s, JSON.stringify(M.computeDesertCampAnchor(s)));
"
```

- [ ] **Step 6: 负向验证（粗筛用 ceil 必须真红）**

`cp` 备份 → `edit` 把 `Math.floor` 改 `Math.ceil`（读回确认）→ 跑单测，「8 seed 全有解」或「candidateValid 一致」必须 FAIL → `cp` 还原。
⚠️ 若改 ceil 后仍全绿，说明本结构的 HALF/STEP 组合下 ceil 与 floor 恰好等价 ⇒ **换一个能区分的判据**（如断言粗筛覆盖半径 ≤ 精检半径），不能放过。

- [ ] **Step 7: check + Commit**

Run: `npm run check` → exit 0
```bash
git add src/gen/structures/desert-camp-data.js src/gen/structures/desert-camp.js src/tests/test-desert-camp.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(desert-camp): 锚点搜索（91×91，避让 6 类含丛林要塞，8/8 seed 有解）"
```

---

### Task 2: 台地整形

**Files:**
- Create: `src/gen/structures/desert-camp-terrain.js`
- Create: `src/tests/test-desert-camp-terrain.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 1 的 `DESERT_CAMP_HALF` / `DESERT_CAMP_SLOPE` / `computeDesertCampAnchor`
- Produces:
  - `desertCampSurfaceYAt(wx, wz, anchor) -> number`（内圈恒 floorY，缓坡线性过渡到自然高度）
  - `desertCampSurfaceBlock(wx, wz, anchor) -> string`（内圈 `chiseled_sandstone`，边缘一圈 `cut_sandstone`，缓坡 `sand`）
  - `fillDesertCampPlateau(column, anchor, seed, registry) -> void`（削平 + 铺地 + 填实）
  - `inDesertCampPlateau(wx, wz, anchor) -> boolean`

- [ ] **Step 1: 写失败测试**

必须有的用例（用合成 column，不读真实世界）：
```js
test('desert-camp terrain: 内圈 targetY 恒等 anchor.floorY', ...);
test('desert-camp terrain: 缓坡带单调过渡到自然高度', ...);
test('desert-camp terrain: 整形区外一格都不碰（零改动）', ...);
test('desert-camp terrain: targetY 以上全部清空', ...);
test('desert-camp terrain: targetY 以下无空气、无天然水（防掉进洞穴）', ...);
test('desert-camp terrain: 内圈铺 chiseled_sandstone，边缘一圈 cut_sandstone', ...);
test('desert-camp terrain: 缓坡带保持 sand（不刷成草 —— v2.15 实测坑）', ...);
```

⚠️ 合成 column 助手照 `test-shallow-tarn-gen.js` 的既有写法（`{cx, cz, blocks: Uint16Array}`）。

- [ ] **Step 2: RED → 实现 → GREEN**

Create `desert-camp-terrain.js`，照 `fillShallowTarnBasin:299` 的三步 + 只扫交集。
⚠️ **方形而非圆形**（营地是方的）：用 `max(|dx|,|dz|) <= HALF + SLOPE` 判整形区。
⚠️ **边缘一圈的宽度**要定常量（建议 2 格），并写进注释说明它是「台地轮廓的可见边界」。

- [ ] **Step 3: 负向验证（不填实必须真红）**

`cp` 备份 → `edit` 注掉向下填实那段 → 「targetY 以下无空气」必须 FAIL → 还原。

- [ ] **Step 4: check + Commit**

```bash
git add src/gen/structures/desert-camp-terrain.js src/tests/test-desert-camp-terrain.js src/tests/index.html tools/test-tiers.mjs
git commit -m "feat(desert-camp): 台地整形（削平 + 雕花砂岩铺地 + 向下填实 + 8 格缓坡）"
```

---

### Task 3: 11 座布局

**Files:**
- Create: `src/gen/structures/desert-camp-layout.js`
- Create: `src/tests/test-desert-camp-layout.js`
- Modify: `src/tests/index.html`, `tools/test-tiers.mjs`

**Interfaces:**
- Consumes: Task 1 的 HALF、Task 2 的 `desertCampSurfaceYAt`；P2 产物的 bbox（**运行时从哪读？**见下）
- Produces:
  - `DESERT_CAMP_SLOTS`（11 个槽位：`{key, dx, dz, orient, role}`）
  - `computeDesertCampPlacements(anchor) -> [{type, wx, wz, floorY, orient, loX, hiX, loZ, hiZ}]`
  - `desertCampPlacementsValid(placements) -> {ok, problems}`

⚠️ **bbox 的来源**：Worker 侧不能 import `tools/camp-fingerprint.mjs`（依赖 node:fs）。
故把 8 件的 bbox **抄进 `desert-camp-data.js`** 作为纯数据，并加 `check:data` 断言
「data 里的 bbox ≡ camp.meta.json 的实测值」（双向钉住，照 `ruined-citadel-data.js` 的手法）。

- [ ] **Step 1: 写失败测试**

```js
test('desert-camp layout: 11 座（1 灯塔 + 4 守卫塔 + 6 其他）', ...);
test('desert-camp layout: 灯塔在中心（dx=dz=0）', ...);
test('desert-camp layout: 四角守卫塔对称（±37, ±37）', ...);
test('desert-camp layout: 11 座两两不重叠（用真实 bbox + rotateOffset）', ...);
test('desert-camp layout: 11 座全在营地内（bbox 不超 ±HALF）', ...);
test('desert-camp layout: 最小间隔 >= 4 格', ...);
test('desert-camp layout: 其他 6 类各恰好一座', ...);
test('desert-camp layout: 确定性（同 anchor 两次逐字段相等）', ...);
test('desert-camp layout: data 里的 bbox 与 camp.meta.json 一致', ...);  // Node-only，或放 check:data
```

- [ ] **Step 2: RED → 实测槽位 → 实现 → GREEN**

⚠️ **槽位坐标必须验算**（用真实 bbox + `rotateOffset`），不能凭纸面算术。
先写一次性脚本枚举候选槽位并打印两两间距，再定 `DESERT_CAMP_SLOTS`。

参考布局（P2 实测 bbox 验算，需在 Step 2 核准）：
- 灯塔 (0,0) o=0，bbox x[-6,6] z[-8,9]
- 四角塔 (±37,±37) o=0，bbox ±[34,40]
- 北边 z=-28：兵营 x=-14、箭术场 x=+16
- 南边 z=+28：武学院 x=-14、马厩 x=+13
- 东边 x=+32：城门楼 o=1（bbox x[-2,3] z[-9,8] ⇒ 实际 x[30,35] z[19,40]?? 需实算）
- 西边 x=-32：兵营塔 o=0

- [ ] **Step 3: 负向验证（用半宽替代 bbox 必须真红）**

`cp` 备份 → `edit` 把重叠判据改成用 `width/2` 对称半宽 → 「两两不重叠」或「全在营地内」必须 FAIL → 还原。

- [ ] **Step 4: check + Commit**

```bash
git add src/gen/structures/desert-camp-layout.js src/gen/structures/desert-camp-data.js src/tests/test-desert-camp-layout.js src/tests/index.html tools/test-tiers.mjs tools/check-data.mjs
git commit -m "feat(desert-camp): 11 座布局（中心灯塔 + 四角塔 + 环上六件，精确 bbox 校验）"
```

---

## 完成判据

- 三项各自 Tier 1 TDD（RED → GREEN → 负向验证），分三批提交
- 8/8 seed 有解，锚点确定性，避让 6 类（含丛林要塞）
- 台地内圈单一高度、向下无空洞、缓坡不刷错材质
- 11 座两两不重叠、全在 91×91 内、最小间隔 ≥4
- `npm run check` exit 0；Node 单测全通过；浏览器轻档 failed 仍 12
- 三处负向验证真红后还原

## 后续（P4~P6）

GEN 接线（`structure-layout.js` 携带 + `apply.js` 阶段 2.46/2.96 + 植被让路）→ 容量与 genP95 实测 → Tier 4 像素。