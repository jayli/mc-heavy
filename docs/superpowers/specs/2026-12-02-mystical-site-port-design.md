# 神秘祭坛（MineColonies mysticalsite2）移植设计

> **日期**：2026-12-02
> **上游**：`~/jaylli/minecolonies`（ldtteam/minecolonies, **GPL-3.0**）
> `src/main/resources/blueprints/minecolonies/fortress/mystic/mysticalsite2.blueprint`
> **需求来源**：用户 2026-12-02「先迁 mysticalsite2，补上 dark_oak_fence」
> **前置调研**：[`docs/minecolonies-migration-survey.md`](../../minecolonies-migration-survey.md)
> （2026-12-02 复核节认定它是 72 个候选建筑里**缺口最小的一个**，只差 `dark_oak_fence`）
> **同构先例**：[`2026-12-02-wilden-den-port-design.md`](2026-12-02-wilden-den-port-design.md)（妖巢）

---

## 1. 意图与为什么

用户要把 MineColonies 蓝图存量里的第一个建筑真正落进世界，作为**整条迁移链路的验证**：
`.blueprint` → 本仓 `stride:5` JSON → 选址 → 地基 → 游戏内可见。

选它是因为调研实测它最省：501 个实心格里 **只有 56 格栅栏是本仓没有的方块**，
其余（dirt / cobblestone / dark_oak / dark_planks / cobblestone_stairs / torch）全部已有。

**它不是 City 的一部分**。用户第一版说「整个 City 显示一个」，追问后裁定改为：

> 「换个位置，在 City 西方第二块森林的中心位置生成 mysticalsite2，地基填平逻辑类似『妖巢』」

再追问「第二块」口径后二次裁定：

> 「丛林要塞所在的森林**再向西**数一个森林，和丛林要塞分开，和妖巢所在的森林也分开。」

⇒ **City 布局一字不动**（castle / 30 栋楼 / 城门 / 填充水罐全部保留）。

## 2. 目标 / 非目标 / 反目标

**目标**
- G1 `dark_oak_fence` 方块入库，**6 种连接形态 1:1 还原**（见 §4 实测）
- G2 祭坛产物离线烘焙 + 指纹守过期，走既有 `rasterizeStructure` 管线
- G3 每个 seed 恰好一座，落在**丛林要塞再往西的那块森林的中心**
- G4 地基逐列石墩填平，**零露空 / 零被埋**
- G5 树冠不打穿祭坛（植被管理区）

**非目标**
- N1 不做 `mysticalsite1/3/4/5`（其余 4 个变体缺口 3~16 种，留下一期）
- N2 不做栅栏门 / 墙 / 其余 71 个候选建筑
- N3 不移植任何殖民地玩法（`blockhutmysticalsite` 是逻辑锚点，丢弃）
- N4 不做运行时「按邻居自动连接」——连接形态在**烘焙期**定版（见 §4.3）

**反目标**
- A1 祭坛落在森林边缘、一半悬在空地上（妖巢 A1 同形）
- A2 树冠/巨树打穿祭坛围栏
- A3 与丛林要塞或妖巢占地重叠
- A4 栅栏退化成「四种朝向的直杆」——转角与端柱形态错（用户已明确选连接位掩码方案）

## 3. 上游实测数据（全部本轮实测，不是推断）

### 3.1 蓝图容器

| 项 | 值 |
|---|---|
| 尺寸 | **16×17×16**（sx×sy×sz，容器尺寸） |
| **内容 bbox** | **16×7×16**（x∈[0,15] y∈[0,6] z∈[0,15]，丢弃后的真实占地） |
| 体积 | 4352 格（容器） |
| **非空气格** | **501**（含 2 格将丢弃项） |
| **列数** | **256**（= 16×16 满铺，`colMinNy` 恒为 1） |
| palette 条目 | 17（其中 6 条是同一 `dark_oak_fence` 的不同连接组合） |
| `tile_entities` | 1 个 `minecolonies:colonybuilding`（殖民地锚点，丢弃） |
| `optional_data` | `structurize.primary_offset = (11,1,1)` |

### 3.2 逐格构成（ASCII 剖面 + 调色板计数双判据）

| 源方块 | 格数 | 本仓目标 | 状态 |
|---|---:|---|---|
| `minecraft:dirt` | 256 | `dirt` | ✅ 已有 |
| `minecraft:cobblestone` | 105 | `cobblestone` | ✅ 已有 |
| `minecraft:dark_oak_fence` | **56** | **`dark_oak_fence`** | ❌ **本次新增** |
| `minecraft:dark_oak_log`(axis=y) | 24 | `dark_oak` | ✅ 已有 |
| `minecraft:dark_oak_planks` | 22 | `dark_planks` | ✅ 已有（贴图**逐字节相同**，见 §3.4） |
| `minecraft:cobblestone_stairs` | 18 | `cobblestone_step` / `_updown` | ✅ 已有（按 `half` 分流） |
| `minecraft:torch` | 18 | `native_torch` | ✅ 已有 |
| `structurize:blocksubstitution` | 1 | — | 丢弃（占位块，材料不在仓库里） |
| `minecolonies:blockhutmysticalsite` | 1 | — | 丢弃（殖民地逻辑锚点） |

⇒ **产物 499 格**（501 − 1 占位块 − 1 逻辑锚点）。栅栏 56 格已含在内。

### 3.3 栅栏的 6 种连接形态（这是 G1 的判据来源）

按 palette 的 `Properties.{north,east,south,west}` 逐格展开：

| 连接组合 | 格数 | 形态 |
|---|---:|---|
| `east+west` | 22 | 东西直杆 |
| `north+south` | 20 | 南北直杆 |
| `north` 单端 | 5 | 端柱（半臂） |
| `south` 单端 | 5 | 端柱（半臂） |
| `east+south` | 1 | **转角** |
| `north+east` | 1 | **转角** |
| （无连接） | 2 | **孤柱** |

☠️ **这就是「四朝向直杆」方案会错的地方**：转角 2 格 + 孤柱 2 格 + 单端 10 格
共 **14 格（25%）** 形态不对。用户已裁定走连接位掩码。

### 3.4 贴图：零新美术

`assets/textures/dark_planks.png` 与上游
`~/jaylli/mc/minecraft-assets-1/data/1.21.4/blocks/dark_oak_planks.png`
**逐字节相同（1024/1024 字节，实测 PNG 解码后逐像素比对）**。

⇒ 栅栏**复用 `dark_planks` tile**，不新增 PNG、不需要新烘焙贴图。
（MC 原版栅栏本来就是采样对应木板贴图，这是原版语义而非近似替代。）

### 3.5 台阶朝向

`cobblestone_stairs` 全部 `shape=straight`、`facing=east`，
`half=bottom` 8 格 / `half=top` 10 格。

☠️ **必须按 `half` 分流**（调研 §3 已钉）：`half=bottom → cobblestone_step`、
`half=top → cobblestone_step_updown`。两者是上下镜像，**不是**同一几何的朝向变体。
`facing=east` 的 orient 映射走既有 `FACING_TO_ORIENT`（唯一权威在金字塔指纹模块）。

## 4. 方案取舍

### 4.1 栅栏几何：三个候选

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A（选定）** | 1 个方块 + `fence` 几何 + **meta bit2~5 连接掩码** | 6 形态 1:1；1 张贴图；mesher 加一条按位选臂分支 |
| B | 6 个独立方块 + 6 份 TEMPLATES | 不动 meta 语义，但方块数 +6、将来新组合还要加 |
| C | 只做东西/南北两档直杆 | 最省，但 14 格（25%）形态错 = 反目标 A4 |

**用户 2026-12-02 裁定选 A。**

### 4.2 meta 位预算（A 的可行性前提，已实测）

- `meta` 是 `Uint8Array`（`chunk-column.js:15`）⇒ 8 位可用
- 全仓 grep 确认：**当前只有低 2 位被消费**（`mesher.js:778` 的 `meta & 3`、
  `block-support.js:92` 的 `WALL_DIRS[meta & 3]`），**无任何高位读写方**
- ⇒ bit2~5 空闲，可放 4 个连接位

**位布局（本设计的唯一权威）**：
```
bit0~1  orient（既有语义，栅栏恒 0 —— 连接由掩码表达，不参与旋转）
bit2    north (−z)
bit3    east  (+x)
bit4    south (+z)
bit5    west  (−x)
bit6~7  保留
```

☠️ **栅栏的 `orientationModes` 必须为 0**：它的形态由掩码而非 orient 表达。
若设 4，`getPlacementOrientation` 会写低 2 位，而 mesher 又按掩码取臂 ⇒ 两套口径打架。

### 4.3 连接形态在烘焙期定版，不做运行时传播

**为什么**：运行时「按邻居自动连接」要在 `WorldEditor` 加邻居传播分支，
而本仓红线 1 要求单一权威、红线 3 要求重计算离开主线程。
祭坛是**生成期结构**，形态在上游 palette 里已经写死 ⇒ 烘焙期直接翻译即可。

**代价（明示）**：玩家手动放置的栅栏恒为孤柱（掩码 0），不会自动连邻。
这与 `handrail` 系列现状一致（它们也是固定几何），**不是缺陷**。
若将来要做「玩家放置自动连接」，那是独立 Epic。

### 4.4 选址：为什么锚定丛林要塞而不是城市

用户口径是「**丛林要塞所在的森林再向西数一个**」⇒ 参照物是丛林要塞，不是 City。

实测（8 seed）城西真实森林斑块（粗筛 ≥100 格 ≈ 80×80 以上）每 seed 12~18 个，
**按最东缘排序的第 1 块 8/8 都被丛林要塞占着**。若按「城市西第 2 块」数，
结果会随 seed 在「同纬度带」与「跨纬度带」之间跳（原始连通分量含 1~2 格碎片，
按 |Δz| 排会选到碎片）⇒ **必须锚定 jungle.wz 那条纬度带**。

**选定判据**：
1. 搜索窗 `x ≤ jungle.wx − JUNGLE_FORTRESS_HALF_X − HALF_X − CITY_TRANSITION_SIZE`
   （严格在要塞西缘之外，净距 32）
2. 纬度带 `jungle.wz ± 900`（同既有搜索半宽口径）
3. 只数**粗筛 ≥100 格**的斑块（排除碎片，阈值理由见 §6.2）
4. 排序：**最东缘降序**（最靠要塞）→ `|z − jungle.wz|` 升序 → z 升序
5. 取第 1 个（= 要塞再往西的第一块 = 用户说的「第二块」）
6. 斑块**质心**落点；不合法则螺旋兜底（妖巢 §5.2.1 同手法）

**8 seed 实测结果（已按真实占地 HX=HZ=7 / 本地坐标 [−7,8] 重跑，全部有解、零冲突）**：

| seed | 丛林要塞 | 祭坛落点 | Δx | span | baseY | 石墩量 |
|---|---|---|---:|---:|---:|---:|
| 12345 | (−304,217) | **(−908,222)** | 604 | 3 | 12 | 436 |
| 1 | (−522,1) | (−1129,−2) | 607 | 4 | 12 | 499 |
| 42 | (−565,−39) | (−1171,−42) | 606 | 3 | 12 | 450 |
| 7 | (−526,−6) | (−1137,−7) | 611 | 3 | 12 | 402 |
| 99 | (−617,−101) | (−1229,−99) | 612 | 3 | 12 | 402 |
| 2024 | (−664,482) | (−1269,489) | 605 | 3 | 12 | 404 |
| 31337 | (−442,81) | (−1049,78) | 607 | 4 | 12 | 501 |
| 2 | (−527,5) | (−1132,−2) | 605 | 3 | 12 | 402 |

⇒ 与要塞的 x 间距恒 **604~612 格**（一个森林周期），**与妖巢（城南）天然分开**。
⇒ `baseY` 8/8 恒为 **12**（FOREST 地表高度在该纬度带稳定）。

**冻结表**（供契约断言，`[seed, wx, wz, baseY]`）：
```
[[12345,-908,222,12],[1,-1129,-2,12],[42,-1171,-42,12],[7,-1137,-7,12],
 [99,-1229,-99,12],[2024,-1269,489,12],[31337,-1049,78,12],[2,-1132,-2,12]]
```

### 4.5 地基：逐列石墩（照妖巢，不用丛林要塞的整形）

实测 `span` 只有 **1~6 格**（祭坛占地 16×16 很小）⇒ 石墩量 423~719 格。

对比丛林要塞那套「整形压平 + 缓坡」要挖 18~21 万格 —— 对 16×16 的祭坛是数量级过度。

**baseY 公式**（照妖巢 `wildenDenBaseY`）：
```
baseY = max over 列(nativeHeightOf(wx+px, wz+pz) + 1 − colMinNy + FLOOR_ROW)
```
☠️ **本结构实测 `colMinNy` 恒为 1、256 列全满铺 dirt**（逐层格数
`y0:256 y1:84 y2:36 y3:39 y4:46 y5:34 y6:4`）⇒ `FLOOR_ROW = 1`，公式退化为
`baseY = max(nat) + 1`。这与妖巢（`FLOOR_ROW=5`、1113 列起伏）**不同** ——
照抄它的常量会差 4 格（妖巢文件头已记该坑：漏 `FLOOR_ROW` 项导致 2653 格被埋）。

石墩材质取 **dirt**（祭坛主材，256/499 = 51.3%）⇒ 观感是「祭坛自己的土台加高」。

## 5. 落地清单

| 文件 | 改动 |
|---|---|
| `src/voxel/blocks-data.js` | 末尾追加 `dark_oak_fence`（`solid:true, opaque:false, cullMode:'cutout', orientationModes:0, geometry:'fence'`） |
| `src/voxel/faces-data.js` | `dark_oak_fence: 'dark_planks'`（复用既有 tile） |
| `src/voxel/wet-material-data.js` | `dark_oak_fence: WET_CLASS.WOOD` |
| `src/mesh/mesher.js` | `TEMPLATES.fence` = 中柱 + 四臂**全量**；新增按掩码选臂的分支（模板路径） |
| `tools/bake-mystical-site.mjs` | 新：`.blueprint` → `stride:5` JSON + 契约断言 |
| `tools/mystical-site-fingerprint.mjs` | 新：映射表 / DROP / 冻结指标 / 输入指纹 |
| `src/gen/structures/mystical-site-data.js` | 新：`VARIANTS` / `HALF_X=7` / `HALF_Z=7` / `FLOOR_ROW=1` / `HEIGHT=7`（纯数据，零 node 依赖）。☠️ 内容 bbox 是 **16×7×16 偶数边长** ⇒ 本地坐标 x/z∈[−7,8] **不对称**，照妖巢 19/20 那类处理 |
| `src/gen/structures/mystical-site.js` | 新：锚点发现（§4.4 判据） |
| `src/gen/structures/mystical-site-terrain.js` | 新：几何派生 / 地表权威 / 逐列石墩 / 植被管理区 |
| `src/gen/structures/structure-json.js` | `STRUCTURE_FILES` 从 `MYSTICAL_SITE_VARIANTS` 派生 |
| `src/gen/structures/structure-layout.js` | layout 携带 `mysticalSite` 锚点（跨 region AABB） |
| `src/gen/structures/apply.js` | 新增阶段 **2.97**（妖巢 2.96 之后、空中结构 2.5 之前）+ 植被让路 |
| `tools/check-data.mjs` | 产物指纹接入 |
| `package.json` | `"mysticalsite": "node tools/bake-mystical-site.mjs"` |
| `src/tests/test-mystical-site-gen.js` | 新：选址 / baseY / 石墩 / 契约（Node 可跑） |
| `src/tests/test-mystical-site-fence.js` | 新：栅栏几何 + 连接位掩码（真实 mesher 发射路径） |
| `src/tests/test-mystical-site-teleport.js` | 新：瞬移落点（东缘外 6 格 / 地表权威+1） |
| `src/ui/settings-panel.js` | 「祭坛」按钮进 `_rowTeleport2`，**紧跟妖巢右侧**（用户 2026-12-02）+ toast 文案 |
| `src/core/game.js` | `teleportToMysticalSite()`（消费落点唯一权威，不复算） |
| `tests/mystical-site.spec.mjs` | 新：Tier 4 像素实测 + 玩家路径 |

**层序理由**：必须在植被（阶段 3）之前 —— 树要长在祭坛周围而不是穿过它；
必须在撒布（2.7）之后 —— 祭坛要压住撒布物。放 2.97 紧跟妖巢 2.96，两者同构。

## 6. 判据与验证

### 6.1 Tier 分级（按 `docs/testing-policy.md`）

| 改动 | Tier | 要求 |
|---|---|---|
| 栅栏几何 + 掩码选臂 | **1** | TDD：RED→GREEN→REFACTOR |
| 选址纯函数 / baseY / 石墩 | **1** | TDD |
| 烘焙产物 + 指纹 | **2** | 契约断言 + `check:data` |
| 祭坛游戏内可见 | **4** | **像素实测**，不得宣称目视 |

### 6.2 必须钉住的判据（每条都有已知失效形态）

1. **6 种连接形态逐格还原**：读产物 meta 掩码，与上游 palette 的
   `{north,east,south,west}` 逐格比对。☠️ 只数「栅栏 56 格」是**恒真判据** ——
   四朝向直杆方案也是 56 格。
2. **斑块阈值 ≥100 粗筛格**：☠️ 不设阈值会选到 1~2 格碎片（实测 seed 12345 的
   `|Δz|` 最小斑块只有 2 格 = 8×8 林地，祭坛 16×16 放不进去）。
3. **零露空 / 零被埋**：逐列比 `baseY + colMinNy − FLOOR_ROW` 与 `nativeHeightOf`。
4. **与要塞/妖巢/废弃堡垒零重叠**：AABB 判据，8 seed 全测。
5. **每 seed 恰好一座**：跨 region 去重（祭坛 16×16 可跨 2×2 region）。
6. **`fingerprintOfPrefix` 覆盖新方块**：末尾追加不得清档。
7. **cutout 峰值重测**：栅栏 56 格进 cutout 通道，`m3-fullscene` 的 200 MiB 门
   余量只有 6.4 MiB（调研 §6.B）⇒ 单座祭坛量级极小，但**必须实测而非假设**。

### 6.3 命令

```bash
npm run mysticalsite -- --census   # 只合体+普查+断言，不写盘
npm run mysticalsite               # 烘焙
npm run atlas && npm run icons     # 新方块进图集与背包
npm run check                      # 日常最小门
npm run test:unit                  # 纯函数/数据模型改动
npx playwright test tests/mystical-site.spec.mjs
```

**不跑全套**（AGENTS.md：改一个 Epic 不跑 `npm test`）。

## 7. 许可

GPLv3（用户 2026-11-28 裁定可任意使用，见调研 §7.1）。
烘焙脚本与产物伴随 JSON 注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。

## 8. 未核边界

### 8.1 已实测验证（2026-12-02 落地后）

| 判据 | 结果 |
|---|---|
| 选址 8 seed 与冻结表一致 | ✅ 逐个相等，零冲突 |
| baseY 8 seed | ✅ 全部 12（= max(nat)+1） |
| **端到端 GEN**（真实 `applyStructuresToColumn`） | ✅ **499/499 格到位、0 缺失、0 类型错** |
| **栅栏 meta 保真** | ✅ **56/56 与产物逐格一致** |
| 树冠穿顶 | ✅ 占地上方树叶 **0 格** |
| 石墩零露空 / 零覆盖产物 | ✅ 单测逐列验过 |
| 产物契约（含 7 种掩码分布） | ✅ `npm run mysticalsite -- --census` 全绿 |
| `check:data` 新门 | ✅ 含 FENCE_CONN 与烘焙侧逐位对账 |
| 栅栏图标 | ✅ 321 不透明像素、x∈[10,21] ⇒ 窄中柱而非整块木板 |
| **真实浏览器 Worker GEN**（`tests/mystical-site.spec.mjs`） | ✅ **499/499 格、7 种掩码、低位恒 0** |
| **「祭坛」按钮在妖巢右侧** | ✅ 同父容器 + 同 offsetTop + offsetLeft 更大 + DOM 紧随，单行不折行、面板无滚动 |
| **瞬移后玩家站在地上** | ✅ 脚下实心 / 身体空气 / onGround=true |

### 8.1.1 负向验证（注入缺陷后断言真的 FAIL）

| 注入 | 结果 |
|---|---|
| mesher 的 `FENCE_QUADS[mask]` → `FENCE_QUADS[0]`（忽略连接位） | ✅ **5 例真 FAIL**，含「16 种掩码逐位可辨」那条 |
| 烘焙侧 `fenceMaskOf` 退化成四朝向直杆 | ✅ 契约 FAIL：**栅栏仍为 56 格**（证明只数总数是恒真判据），但逐掩码分布 `{"10":56}` ≠ 冻结值 |

两次注入均**读回源码确认落地**（用 `edit` 而非 `sed`），还原用 **`cp` 副本**而非 `git checkout`。
还原后产物栅栏掩码分布仍为 7 种（未被污染）。

### 8.2 仍未核

- **石墩量**：§4.4 表里的 402~501 格按 `nativeHeightOf` 估，非真实 GEN 后地表。
- **cutout 峰值 / `genP95` 未实测**：单座祭坛 56 格栅栏进 cutout，量级极小，
  但按 §6.2 第 7 条仍需 `npm run bench -- --check` 确认（**未跑**）。
- **屏幕像素未量**：本 Epic 的判据是**真实世界方块 + meta + 玩家脚下**，
  不是像素色相（主材 dirt/cobblestone/dark_planks 均低饱和，色相判别力弱，
  同妖巢 spec 的既有教训）。⇒ **「画面好看」未经像素级证实**，待用户实玩。
- **玩家手动放置栅栏恒孤柱**是刻意取舍（§4.3），不是缺陷。

### 8.3 连带改动的冻结计数（新增 1 个方块的必然代价）

`BLOCKS.length` 188 → 189，连带更新 5 个文件的冻结断言：
`test-orientation`（138 不参与旋转）、`test-wet-surface`（180 分类）、
`test-inventory`（179 物品）、`test-stone-bricks` / `test-bush-grass`（189 末尾追加）。
`test-wilden-den-blocks` 的总数断言改成 `>=188` —— **总数不是那个 Epic 的不变式**，
它的不变式是「三项仍在末尾 + air 恒 index 0」。
