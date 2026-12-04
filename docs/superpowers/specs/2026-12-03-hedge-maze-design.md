# 树篱迷宫移植设计（MineColonies hedgemaze）

- **日期**：2026-12-03
- **状态**：设计已与用户逐项裁定，待批准后进入实施计划
- **上游**：`~/jaylli/minecolonies`（ldtteam/minecolonies，**GPL-3.0**，用户 2026-11-28 裁定可任意使用）
- **前置调研**：[`docs/minecolonies-big-buildings-survey.md`](../../minecolonies-big-buildings-survey.md) §11（树篱迷宫移植就绪度）
- **同构先例**：[`2026-12-02-mystical-site-port-design.md`](2026-12-02-mystical-site-port-design.md)（神秘祭坛）、[`2026-12-02-wilden-den-port-design.md`](2026-12-02-wilden-den-port-design.md)（妖巢）

---

## 1. 意图与为什么

用户 2026-12-03 从 344 座 MineColonies 大建筑候选里选定**树篱迷宫**作为下一座移植地标。

它是本仓**第一个「可玩」的结构**：既有 8 个地标（城/围场/大竞技场/废弃堡垒/丛林要塞/妖巢/祭坛/山地飞地）都是「看」或「打」型，而迷宫有入口、有通道、有中心目标 —— 玩家要**走进去找路**。实测 BFS 连通率 **2267/2275 = 99.6%**（未达 8 格全是中心喷泉池内圈，不是断路）。

**为什么选它而不是更大的**（调研 §1 结论）：全库最大的 `townhall5` 也只 11723 干格（妖巢的 1.32 倍），而它需要 `shingle`/`panel` 整套新几何系统。迷宫 **4819 干格 / 只需 2 个新方块 / 零新几何 / 零新贴图**，是「形态互补 × 成本最低」的交点。

**用户裁定的三条**（2026-12-03，本轮问答）：
1. **地基**：A 案只填不挖 + 平坦选址；**选址改为「City 北方第一块沙漠」**（用户原话：「在 City 北方的第一个沙漠地形（沙漠地形相对平坦）中生成，不要和其他实体建筑重合」）
2. **台阶转角**：接受直台阶近似（32 格 / 50%），写进「有意偏离」清单
3. **瞬移按钮**：「迷宫」放**祭坛右侧**（第二排变成 山地 / 妖巢 / 祭坛 / 迷宫）

---

## 2. 目标 / 非目标 / 反目标

### 目标

| # | 目标 | 判据 |
|---|---|---|
| G1 | 4848 格产物 1:1 落地，12 种目标方块逐格数保真 | 产物契约 + 真实 Worker GEN 后逐名计数 |
| G2 | **栅栏 37 格的 7 种连接形态保真**（含 4 格四向全连 mask 15） | 逐掩码计数（只数 37 格是恒真判据） |
| G3 | **台阶 64 格逐 orient 保真**（`{0:15, 1:17, 2:15, 3:17}`） | 逐 orient 计数 |
| G4 | 每个 seed 恰好一座，落在**城北第一块沙漠**的最平 53×53 窗 | 8 seed 冻结表（§4.3） |
| G5 | 不与城 / 7 个既有地标 / 高台地带重叠 | 八类分离度 > 0（§4.3） |
| G6 | **迷宫可玩**：从占地外走到中心喷泉外圈全连通 | BFS 连通率 ≥ 99%（本座特有判据） |
| G7 | 「迷宫」瞬移按钮在祭坛右侧，瞬移后玩家站在地上 | 同父容器 + offsetTop/offsetLeft + DOM 顺序；落点 y = 地表权威+1 |
| G8 | 周围沙地有原生植被（仙人掌 / 枯枝），不是裸沙 | 管理区外环密度对齐 DESERT 原生 1.5% |
| G9 | 旧存档不清档 | `fingerprintOfPrefix(189)` 仍 `6fd0bc24` |
| G10 | **巨树/榕树不打穿叶墙** | `giantAllowedAtFor` 里加 `inHedgeMazeVegZone`（§4.5） |

### 非目标

- **N1 不做转角台阶几何**（用户裁定）：`outer_left/outer_right` 32 格近似为直台阶。实测代价 = 每格多 0.125 格³（20% 体积偏大），32 格共 **4 格³ = 产物的 0.08%**，cutout 顶点零增加。观感差异 = 「3×3 水池围边的四角没有凹口、上半连成完整环」。
- **N2 不做裙边 / 缓坡**：A 案只填不挖。实测跨界落差 max **3**（祭坛是 4，用户已验收）。
- **N3 不挖方**：零挖方是 A 案定义。B 案（削平到中位）虽省 60% 改动但要挖自然地形，妖巢/祭坛都没有这个先例。
- **N4 不做入口引道**：落点比台面低 3~5 格，玩家仰视叶墙 —— 这**正是迷宫该有的观感**（走进去才知道路）。补引道要 63 格 + 一个新机制，不值。
- **N5 不改 City 布局**（用户 2026-12-02 裁定，本座沿用）。
- **N6 不做 `oak_wall_sign`**（1 格）与 `structurize:blocksubstitution`（1 格）：无玩法挂牌 / 占位块，同祭坛 DROP 口径。
- **N7 不新增美术资源**：两个新方块的贴图都指既有 tile（`Stone_Bricks` / `Acacia_Planks`）。

### 反目标（技术上跑通也算失败）

| # | 反目标 | 已知失效形态 |
|---|---|---|
| A1 | 迷宫永不生成且无报错 | 净距判据方向抄成城南 / 城东 ⇒ 每个候选被拒，8/8 seed 返回 null，搜索几毫秒退出 |
| A2 | 树冠打穿叶墙 | 忘了植被管理区；☠️ **只加阶段 3 的 `inVegZone` 不够** —— 巨树/榕树在阶段 2.8 自己写方块，必须同时在 `giantAllowedAtFor` 里拦（§4.5） |
| A3 | 栅栏全变孤柱 / 四朝向直杆 | 只读 `TEMPLATES.fence` 常量（孤柱兜底档）⇒ 37 格全错，方块层面看不出 |
| A4 | 台阶朝向错 | `FACING_TO_ORIENT` 自己写一份而不用 `giant-pyramid-fingerprint.mjs` 的权威 |
| A5 | 迷宫缺一整条边 | 本地坐标用 ±25 而不是 ±26 ⇒ 漏最外一圈 **208 列** |
| A6 | 玩家瞬移后悬空 / 埋土 | 落点 y 用 `baseY+1` 而不是 `surfaceYAt+1` |
| A7 | 迷宫被沙墩糊掉 | 墩在光栅化之前调，或没守 `blocks[idx]===0` |
| A8 | 旧存档清档 | 方块插进中间而不是末尾追加 |
| A9 |  Worker 起不来 / 游戏白屏 | `-data.js` import 了 `tools/*-fingerprint.mjs`（依赖 `node:fs`） |
| A10 | 沙地上一座绿迷宫却判「颜色对」 | 像素判据只数差异像素而不量色相（本座色相判别力强，见 §6.4） |

---

## 3. 上游实测数据（全部本轮实测）

### 3.1 蓝图容器与来源核实

| 项 | 实测 |
|---|---|
| 文件 | `original/infrastructure/parks/hedgemaze.blueprint`（2931 字节） |
| 副本 | `birch/decorations/parks/hedgemaze.blueprint` **sha256 相同**（`8dae5c472374…`）⇒ 同一座，不是两座 |
| 容器 | **53×11×53**，`ints=15450 = ceil(29783/2)` ✓ |
| 自证 | `name:"hedgemaze"`、`mcversion:3465`（MC 1.20.1）、**`required_mods: []`** |
| 非原版依赖 | 仅 **1 格** `structurize:blocksubstitution` |
| `primary_offset` | `{x:26, y:0, z:26}`（正好 53×53 中心） |
| 玩法语义 | `src/main/java` grep `parks`/`hedgemaze` **零命中** ⇒ 纯装饰件，无 hut 逻辑 |
| git 溯源 | 2019-01-20 `427b51d` Raycoms「Schematics (#3284)」首次入库 → 2019-03-24 转 blueprint → 2022-08-22 迁目录 → 2025-11-16 升 1.20.1 |
| 未核实 | 游戏内原始搭建者署名（仓内只记提交者） |

### 3.2 逐层构成

非空 4850 = 干体 **4819** + 水 29 + 占位 1 + 挂牌 1。**2809 列 `colMinNy` 恒 0** ⇒ 归一化后 `FLOOR_ROW = 1`、`HEIGHT = 11`。

| 层 | 非空 | 构成 |
|---|---:|---|
| y=0 | **2809**（满铺） | `grass_block` 2207 + `spruce_log` **501**（叶墙木芯）+ `dirt` 65 + `polished_diorite` 25 + `stone_bricks` 8 + `cobblestone` 3 |
| y=1 | 606 | `oak_leaves` **501** + `stone_brick_stairs` 64 + `water` 16 + `polished_diorite` 13 + `acacia_fence` 8 + `spruce_log` 4 |
| y=2 | 542 | `oak_leaves` 501 + `spruce_leaves` 16 + `torch` 10 + `acacia_fence` 6 + … |
| y=3 | 614 | `oak_leaves` 501 + `spruce_leaves` 80 + `acacia_fence` 23 + … |
| y=4~10 | 46/84/20/84/20/4/21 | 四角云杉塔叶冠 |

**四个结构要素**：

1. **迷宫本体 49×49**（源 x/z ∈ [2,50]），外套 2 格草边框（容器 53×53）。501 格 `spruce_log` 木芯（y=0）与 501 格/层 `oak_leaves`（y=1..3）**逐格一一对应**（实测 501/501）⇒ **墙总高 4 格**。
2. **中心喷泉**（源 x/z ∈ [24,28]，5×5 `polished_diorite` 底座）：y=1 是 3×3 水池 + 中心柱，y=2~4 向上收束的水柱，y=4 顶 5 格水。**水柱悬在石柱上，不是自然水体**。
3. **四角云杉塔**（(4,4)/(48,4)/(4,48)/(48,48)）：基座 3 `cobblestone` + 1 `dirt`（☠️ **上游数据原样不一致**，不是解析错），9 格 `spruce_log` 柱 + 叶冠 y=2..8 交替 4/20 格 + y=10 顶 5 格。
4. **四角门柱 + 八个小水池**：37 格 `acacia_fence` **全在外边框**（x/z ∈ {0,1,2,50,51,52}），四角各 3 格高柱 + y=4 火把。八个 3×3 小水池在 (11,3)/(41,3)/(3,11)/(49,11)/(3,41)/(49,41)/(11,49)/(41,49)，每处 **中心 1 格水 + 8 格 `stone_brick_stairs` 围边**，底下 `dirt` 3×3 + 中心 `stone_bricks`。

### 3.3 ☠️ 入口不是 stairs（先错后正的一条）

初判把 64 格 stairs 当「8 处入口」—— **错了**。逐格剖面实测：它们分布在上述八处，每处 8 格围成 3×3 的边、中心 1 格水 ⇒ **stairs 是小水池围边，与入口无关**。

**真入口是叶墙圈上的开口**。叶墙最外圈在 x/z ∈ [2,50]，逐边实测 y=1 空气段：

| 边 | 开口段（源坐标） | 含正中 26？ |
|---|---|---|
| 北 z=2 | 2..9(8) / 13..21(9) / 31..39(9) / 43..50(8) | ✗ |
| 南 z=50 | 同上 | ✗ |
| 西 x=2 | 同上 **+ 26..26(1)** | ✓ |
| 东 x=50 | 同上 | ✗ |

⇒ **每边 4 段 8~9 格宽开口，西边额外多一处正中 1 格窄门**（四边不对称，上游原样）。

**BFS 判据的起点必须取外侧草地**（如源 (11,1)），不能取 stairs 格 —— 后者在水池围边上，取它作起点会得出「可达 1 格」的**假阴性**（本轮真实踩过）。

### 3.4 可玩性 BFS（判据与 `physics.js` 同源）

`PLAYER_HEIGHT = 1.8` ⇒ 脚 y=1 时头 y=2.8，占 y=1/2 两格（y=3 不占）。可走 = y=1 与 y=2 都属 {air, torch, water, stairs, fence}。

| 项 | 实测 |
|---|---|
| 可走格总数 | **2275** |
| 从外侧 (11,1) BFS 可达 | **2267 = 99.6%** |
| 未可达 8 格 | 全是中心喷泉 y=1 的 3×3 水池内圈（被 `polished_diorite` 围住）⇒ 不是断路 |
| 墙可翻越 | **不可** —— 墙 4 格高，`MAX_STEP = 1.0` |

### 3.5 方块映射：12 种目标，只需 2 个新方块

| 源方块 | 格数 | 目标 | 状态 |
|---|---:|---|---|
| `grass_block` | 2207 | `grass` | ✅ id 69 |
| `oak_leaves` | 1503 | `leaves` | ✅ id 7（`procedural/leaf_leaves`） |
| `spruce_log` | 537 | `native_log_spruce` | ✅ id 176 |
| `spruce_leaves` | 324 | `native_leaves_spruce_deep` | ✅ id 179 |
| `dirt` | 65 | `dirt` | ✅ id 65 |
| **`stone_brick_stairs`** | **64** | **`stone_brick_step`（新）** | ☠️ 本仓无石砖台阶 |
| `polished_diorite` | 40 | `polished_diorite` | ✅ id 116 |
| **`acacia_fence`** | **37** | **`acacia_fence`（新）** | ☠️ 本仓只有 `dark_oak_fence` |
| `torch` | 31 | `native_torch` | ✅ id 159（**31/31 下方实心 ⇒ 全是地面火把，无壁挂**） |
| `water` | 29 | `water` | ✅ id 2 |
| `stone_bricks` | 8 | `stone_bricks` | ✅ id 103 |
| `cobblestone` | 3 | `cobblestone` | ✅ id 53 |
| `oak_wall_sign` | 1 | — | DROP（N6） |
| `structurize:blocksubstitution` | 1 | — | DROP（N6） |

**产物 4848 格 / 2809 列 / palette 12 种**。`BLOCKS.length` **189 → 191**。

**两个新方块零新几何、零新贴图**（照既有同族逐字段复制）：

```js
// 照 end_stone_brick_step（blocks-data.js:267）
{"name":"stone_brick_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"}
// 照 dark_oak_fence（blocks-data.js:385）
{"name":"acacia_fence","solid":true,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"fence"}
```

- `faces-data.js`：`stone_brick_step: 'Stone_Bricks'`、`acacia_fence: 'Acacia_Planks'`（两张 tile 都已在图集，实测均色 `[122,122,122]` / `[169,92,51]`）
- `wet-material-data.js`：`STONE` / `WOOD`
- ☠️ `acacia_fence` 的 `orientationModes` **必须 0**：形态由 meta bit2~5 掩码表达，设 4 会让放置期写低 2 位、与掩码打架

### 3.6 ☠️ 三条载荷性陷阱（本座特有，照抄祭坛会错）

**① 台阶转角占 50%，不是全库的 9.9%**

`shape` 分布：`straight` **32** / `outer_left` **30** / `outer_right` **2**（`half` 全 `bottom`）。
**32 格转角逐格实测全在八个小水池的 3×3 围边四角**（32/32，零例外）。
用户裁定接受直台阶近似（N1）。

**② 本地坐标对称，与祭坛相反**

53 是**奇数** ⇒ 中心 `floor((0+52)/2) = 26` ⇒ 本地 **x/z ∈ [−26, 26] 对称**。
祭坛是 16（偶数）⇒ `[−7, 8]` 不对称。**照抄祭坛的 `LOCAL_MIN=-7 / LOCAL_MAX=8` 写法会错**；
这里 `HALF_X = HALF_Z = 26` 且 `±HALF` 就是精确窗口。用 ±25 会漏 **208 列**（51²=2601 vs 53²=2809）。

**③ 栅栏掩码有 4 格四向全连（mask 15），祭坛没这一档**

实测 37 格逐掩码（bit0=north bit1=east bit2=south bit3=west）：
`{0:10, 1:7, 2:4, 4:7, 5:1, 8:4, 15:4}`
（祭坛是 `{0:2, 1:5, 3:1, 4:5, 5:20, 6:1, 10:22}` —— 无 mask 15，且直杆占多数）

台阶逐 orient：`{0:15, 1:17, 2:15, 3:17}`（`FACING_TO_ORIENT = {west:0, south:1, east:2, north:3}`，权威在 `tools/giant-pyramid-fingerprint.mjs`）。

### 3.7 ☠️ 内腔格：333 个，但 **不写显式 air**

产物逐列扫「最低实心与最高实心之间的空格」得 **333** 个（祭坛是 0）。它们分两类：
- **288 个**在四角云杉塔旁（塔冠树叶悬在邻列上方，下方是空气）
- **45 个**在四角门柱栅栏下方（栅栏只占中柱 4/16 宽，y=1/2 是空气）

**为何不写 air**（C17）：
1. `makeColumnSetter` 对 `air` 会写 `id=0` ⇒ **清掉该格既有内容**（含墩/地形）
2. 这些格全在 `baseY` 之上（产物 ny≥2），而 `fillColumn` 只写到 `nat < baseY` ⇒ **本来就是空气**
3. 三个可能往那里写的阶段都已堵住：墩（只写 `baseWy-1` 往下）、植被（管理区抑制）、撒布（2.7 在 2.98 之前且占地剔除）

⇒ **`airCells = 0`**，照祭坛口径；`check:data` 的「产物不含 air」断言可直接沿用。
☠️ **本轮测量错误**：第一版把「上方有任何实心」当屋顶，得出 333 个全是「室内」；
但栅栏 `solid=true` 却不占满格 ⇒ 把栅栏当屋顶是错的。按「屋顶必须是整格实心」重判得 288/45。
**两者都不影响结论**（都不写 air），但判据描述要准。

### 3.8 贴图：零新美术，且色相判别力强

顶面均色实测（`assets/atlas.png` 逐 tile 采样，跳过 alpha<128）：

| 方块 | tile | 均色 | g−r |
|---|---|---|---:|
| `sand`（周围沙漠） | `sand` | `[219,207,163]` | **−12**（暖黄） |
| `grass`（迷宫地面） | `grass_carried` | `[69,108,59]` | **+39**（绿） |
| `leaves`（叶墙） | `procedural/leaf_leaves` | `[28,109,47]` | **+81**（绿） |
| `native_leaves_spruce_deep`（塔冠） | 同名 procedural | `[28,84,41]` | **+56**（绿） |
| `stone_bricks` / 新台阶 | `Stone_Bricks` | `[122,122,122]` | 0 |
| `acacia_planks` / 新栅栏 | `Acacia_Planks` | `[169,92,51]` | −77 |

⇒ **沙地 r>g、迷宫 g>r**，亮度差 110~119。与祭坛（dirt/cobblestone 都低饱和、色相判别力弱）**相反**：
本座 Tier 4 可以用「占地内 g>r 像素占比」作主判据（§6.4）。

### 3.9 迷你地图：按 biome 画沙色是**既有口径**，不是本座缺陷

`minimap-regions.js` 文件头明确：地图不读方块、不读 column（红线 2：区域类型全是 seed 的纯函数）。
实测它只认 CITY / TARN / SNOW / WATER / 5 种 biome + 山地飞地，
**既有 7 个地标（丛林要塞 159×155 / 妖巢 38×40 / 祭坛 16×16 …）零命中** ⇒ 都不单独标色。

⇒ 迷宫 53×53 同样不标，占地在迷你地图上画沙色而实际是绿迷宫 —— **与既有一致**，
不在本座范围（若要改那是另一个 Epic：「迷你地图标地标」）。

---

## 4. 方案取舍

### 4.1 地基：五案实测，用户选 A

调研 §11.7 报的「墩 7387 格 = 产物 152%」是**森林选址**下的数字。本轮把选址改成沙漠后重测，问题自然消失。

**机制来源**：`TERRAIN_HEIGHT_PARAMS.DESERT_FACTOR = 0.5`（`terrain-params.js:31`）⇒ 沙漠高度振幅减半 ⇒ 实测 span **1~3**（森林是 8~9）。

| 案 | 做法 | 森林选址（旧） | **沙漠选址（新，实测）** |
|---|---|---|---|
| **A ✅** | 只填不挖，`baseY = max(nat)+1` | 墩 6513~8665（134~179%），跨界 max 9 | **墩 942~3788（19~78%），跨界 max 3** |
| B | 削高填低到中位 | 总改动 4509，跨界 max 7 | 总改动 ~1400，跨界 max 2~3 |
| D | A + 3 格裙边 | 填 10083，跨界 max 1 | 填 +160~180，跨界 max 1 |
| C | 逐列贴自然地表（零墩） | 8.5% 相邻叶墙错位 1 格 | 同比例错位，且水景不齐 |
| F | 只挖不填到 minNat | 挖 17894 | — |

**选 A 的理由**：
- 沙漠选址下墩量 **19~78%**、跨界 max **3** —— 都**优于**用户已验收的神秘祭坛（87~100%、max 4）
- 零新机制（照妖巢/祭坛的 `fill*Piers` 逐列补）、零挖方
- C 案虽零成本但会让 8.5% 相邻叶墙竖向错位、且九处水景水面不齐（实测小水池 3×3 自然极差 1）
- D 案只多 160~180 格就能把跨界降到 1，但要新写裙边函数；**A 的 max 3 已在验收范围内，不值**（可逆选择，将来用户实玩觉得陡再加）

**墩材质取 `sand`**（不是祭坛的 `dirt`）：沙漠地表是 `sand/sand`（`terrain.js:31` `SURFACE_BY_BIOME.DESERT`），
墩用 sand ⇒ 观感是「沙丘自己托起迷宫」，而不是外来土台。

**baseY 公式**（照妖巢/祭坛通式，本座退化）：
```
baseY = max over 列(nativeHeightOf(wx+px, wz+pz) + 1 − colMinNy + FLOOR_ROW)
```
本座 `colMinNy` 恒 1、`FLOOR_ROW = 1` ⇒ 退化为 `max(nat) + 1`。**仍保留通式**（将来产物改底座只改产物）。

☠️ **`nativeHeightOf` 与 `generateHeight` 在 DESERT 里逐位相等**（11236 格实测零差异）——
选址粗筛用 `generateHeight`、墩/baseY 用 `nativeHeightOf`，两者不会漂移。

### 4.2 选址：城北第一块沙漠 + 斑块内最平窗

**用户裁定**：「在 City 北方的第一个沙漠地形中生成，不要和其他实体建筑重合」。

**判据**（照 `burning-arena.js` / `jungle-fortress.js` 同构，方向换成城北）：
1. 整个 53×53 占地都是 **DESERT** biome
2. 占地逐格 `generateHeight > SEA_Y`（干燥，堵体素水与海面遮罩两处）
3. 在 **City 北侧**（−z），占地**南缘**到 `city.minZ` 净距 **> `CITY_TRANSITION_SIZE`(32)**
4. 不与高台地带 / 浅水高台 / 围场 / 大竞技场 / 废弃堡垒 / 丛林要塞 / 妖巢 / **神秘祭坛**重叠（八类）
4b. ☠️ **也不与阶段 1 地形整形地标重叠**（雪原 / 冰封山 / 平地 / 海岛）——
   本轮自审实测：seed 88888 原址 (66,−545) 落在冰封山内 **1325 格**，
   阶段 1 写的 snow_grass 会留在产物未覆盖的格上（实测 9~14 格外来物）。
   妖巢/祭坛靠 FOREST biome 间接避开这四类，**DESERT 与冰封山不互斥** ⇒ 本座必须显式拦。
5. 纬度带 = `cityCx ± 900`（x 方向），向北最多 2400 格
6. 只数 **≥100 粗筛格**的斑块（排除碎片）
7. 斑块排序：**最南缘降序**（最靠城）→ `|x − cityCx|` 升序 → x 升序，取前 2 块
8. **斑块内按「5 点极差」升序**排候选（中心 + 四角），精检 ≤40 次，取 span 最小者，span ≤3 即停

☠️ **第 8 条是本座新增的、载荷性的**：单变量对照实测（精检上限都是 40，只差排序是否按 est）：

| seed | 平坦筛选 span/墩 | 不筛选 span/墩 |
|---|---|---|
| 12345 | 2 / 3591 | **无解** |
| 31337 | 3 / 3280 | 3 / 3460（精检 40 次） |
| 777 | 1 / 996 | **无解** |
| 2026 | 1 / 995 | **无解** |
| 99999 | 2 / 1155 | **无解** |
| 424242 | 2 / 1151 | **无解** |
| 1 | 2 / 3789 | 6 / 10111（精检 40 次） |
| 88888 | 2 / 3754 | **无解** |

⇒ **不筛选 6/8 seed 无解**（沙漠斑块虽多，但「最南的粗筛点」逐格全检往往跨 biome 边界）。
5 点估平让精检次数从 40 降到 **1~2**，且 8/8 有解。

☠️ **净距必须严格 > 32**：既有判据是 `wx + HALF >= city.minX - CLEARANCE` 即拒（`jungle-fortress.js:126`）
⇒ 搜索窗上界必须是 `city.minZ - HALF - GAP - 1`。**含等号的窗会放进净距 == 32 的点**（seed 31337 实测命中，
修正后锚点从 (439,−234) 移到 (615,−235)）。

### 4.3 选址冻结表（8/8 seed 有解，全部本轮实测）

| seed | 锚点 | minH/maxH/span | baseY | sand 墩 | 墩/4848 | 跨界 max | 城净距 | 精检 |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 12345 | (−57, −665) | 4/6/2 | 7 | 3788 | 78% | 3 | 473 | 2 |
| 31337 | (615, −235) | 0/3/3 | 4 | 3758 | 78% | 3 | 33 | 1 |
| 777 | (209, −403) | 4/5/1 | 6 | 943 | 19% | 1 | 281 | 2 |
| 2026 | (215, −396) | 4/5/1 | 6 | 942 | 19% | 1 | 233 | 1 |
| 99999 | (265, −348) | 3/5/2 | 6 | 1085 | 22% | 2 | 249 | 1 |
| 424242 | (−393, −379) | 3/5/2 | 6 | 1050 | 22% | 2 | 153 | 1 |
| 1 | (535, −315) | 0/3/3 | 4 | 3764 | 78% | 3 | 145 | 1 |
| 88888 | (290, −553) | 0/1/1 | 2 | 1126 | 23% | 1 | 361 | 1 |

**八类冲突分离度**（>0 = 不重叠；数值 = 切比雪夫分离格数）：

| seed | 城 | 丛林 | 妖巢 | 堡垒 | 大竞技 | 围场 | 浅水 | 祭坛 | 高台 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 12345 | 473 | 779 | 1460 | 514 | 757 | 1063 | 940 | 853 | 无 |
| 31337 | 33 | 951 | 897 | 703 | 520 | 620 | 218 | 1630 | 无 |
| 777 | 281 | 775 | 875 | 527 | 567 | 836 | 518 | 1453 | 无 |
| 2026 | 233 | 770 | 838 | 471 | 570 | 778 | 563 | 1450 | 无 |
| 99999 | 249 | 780 | 835 | 524 | **124** | 766 | 439 | 1458 | 无 |
| 424242 | 333 | **157** | 835 | 468 | 1191 | 788 | 1081 | 821 | 无 |
| 1 | 145 | 951 | 897 | 532 | 520 | 685 | 308 | 1630 | 无 |
| 88888 | 361 | 771 | 1469 | 573 | 470 | 943 | 597 | 1052 | 无 |

☠️ **分离度的语义**：`max(|dx| − hx − HALF, |dz| − hz − HALF)`。**>0 即不重叠**，数值是「两轴中分得更开的那一轴」的余量。
本轮曾把它误读成「最近净距」而以为 seed 99999 的大竞技场只离 124 格很危险 —— 逐轴核对：
`dx=192 > 68`（超阈值）、`dz=32 ≤ 68` ⇒ **AABB 不重叠**（一个轴超了就够）。判据必须写成两轴 **AND**。

**搜索成本**：粗筛 3~4ms（一次性，按 seed 缓存）+ 精检 1~2 次 × 0.2ms ⇒ 占 `genP95` 8ms 门的 **<1%**。

### 4.4 瞬移落点

结构在城北 ⇒ 落点在占地**南缘**外 6 格（靠城那一侧），玩家面朝北看到迷宫。

- x = `anchor.wx`（中线），z = `anchor.wz + HALF + 6`
- y = `hedgeMazeSurfaceYAt(x, z, seed, anchor) + 1`（**地表权威**，不是 baseY）
- 8 seed 普查：落点全 DESERT、5×5 邻域全干燥、nat 比台面低 **3~5** 格
  （逐 seed：−3/−5/−3/−3/−3/−3/−5/−4，**Task 7 落地后实测**）

☠️ **本节初稿写「低 2~3 格」是错的**：那批数字量的是**净距窗未 −1 时的旧锚点**。
§4.2 的 −1 修正后锚点移动（如 seed 31337 从 (439,−234) 到 (615,−235)），
落地后重测得 **−3~−5**。Task 7 的断言已按实测写 `[−5,0]`。

**为什么不做引道**（N4）：落点低 3~5 格 ⇒ 玩家仰视 3~4 格高叶墙。这**正是迷宫该有的观感**。
祭坛同形（落点 nat=7 vs 台面 12，低 5 格），用户已验收。

**为什么落点取中线而不对准开口**：南缘正中（本地 x=0）是**实心叶墙**，最近的宽开口中心在本地 x=±9。
对准它要引入「魔法偏移 −9」（上游开口段的派生值）。取中线零魔法数、与既有 7 个地标同构，
玩家落地后横向走 ≤13 格找门 —— 这是**可逆的参数选择**，按 AGENTS.md 自行决定取中线。

### 4.5 植被：沙漠原生 1.5%，不是森林那套

`rollVegetation` 的 DESERT 分支（`vegetation.js:350`）：仙人掌 1% + 枯枝 0.5%，**零树**。

实测管理区外环（占地 + 8 格外延，扣掉占地）1952 列 ⇒ 仙人掌 17~25 + 枯枝 4~13，密度 **1.08~1.84%**。

⇒ 用户裁定「新建筑不能只有建筑没有树」（2026-11-18）在沙漠要按**原生 biome** 解读：
沙漠本来就没树，而**迷宫本体自带 1827 格树叶 + 2207 格草 ⇒ 它自己就是绿洲**。
周围沙地稀疏仙人掌是原生形态，不是「光秃秃」。

**管理区仍要做**（A2）：仙人掌/枯枝会写进占地 ⇒ 必须 `inHedgeMazeVegZone` 抑制。
`VEG_BAND = 8`（照妖巢/祭坛）。

☠️ **本轮 builder check 抓到的最重要一条：DESERT 不是「无树」的**。
`giant-trees.js:127` 的 **榕树带（banyan）** 判据是 `isBiomeEdge(wx, wz, seed, 32)`
—— **PLAINS/DESERT 交界 ±32 格内**就生成，且它在**阶段 2.8**自己写方块。
实测 **6/8 seed** 的迷宫外扩 32 格内触及 PLAINS（12345 / 777 / 2026 / 99999 / 424242 / 88888）
⇒ 榕树可能命中占地。

⇒ **必须两处都加**（照妖巢/祭坛，`apply.js:562` 注释已明确写了这条）：
1. `giantAllowedAtFor` 里加 `if (inHedgeMazeVegZone(wx, wz, hmAnchors)) return false;`
2. 阶段 3 的 `inHedgeMazeVegZone`（挡仙人掌/枯枝）

**`VEG_BAND = 8` 的推导已复核**：用真实 `treeBox(v, rot, 0, 0)` 扫全部 6 族 × 全变体 × 4 朝向，
最大水平外伸 = **8**（`cherry/0` 的 17×17 AABB）⇒ 8 格刚好挡住树干在占地外的巨树。
☠️ **本轮曾手工扫 `blocks[i]` 取 max(|x|,|z|) 得出 32** —— 那是**测量错误**（漏减 anchor、漏走 `rotateCell`）。
几何外伸判据必须走真实 AABB 函数，不能手工扫坐标（写进 `docs/pitfalls.md`）。

---

## 5. 落地清单

| 文件 | 改动 |
|---|---|
| `assets/hedge-maze/src/hedgemaze.blueprint` | 新：上游原件入库（2931 字节） |
| `assets/hedge-maze/src/README.md` | 新：来源 / 许可 / 取回办法 |
| `src/voxel/blocks-data.js` | **末尾追加** `stone_brick_step` + `acacia_fence`（§3.5 草案） |
| `src/voxel/faces-data.js` | `stone_brick_step: 'Stone_Bricks'`、`acacia_fence: 'Acacia_Planks'` |
| `src/voxel/wet-material-data.js` | `STONE` / `WOOD` |
| `tools/hedge-maze-fingerprint.mjs` | 新：映射表 / STAIR_MAP / DROP / FENCE_SHIFT / 冻结指标 / 输入指纹 |
| `tools/bake-hedge-maze.mjs` | 新：`.blueprint` → `stride:5` JSON + 契约断言（`--census` 只校验不写盘） |
| `src/gen/structures/hedge-maze-data.js` | 新：`VARIANTS` / `HALF=26` / `LOCAL_MIN=-26` / `LOCAL_MAX=26` / `FLOOR_ROW=1` / `HEIGHT=11`（纯数据，**零 node 依赖**） |
| `src/gen/structures/hedge-maze.js` | 新：锚点发现（§4.2 八条判据）+ `hedgeMazeBaseY` + `inHedgeMazeFootprint` + `hedgeMazeTeleportPoint` |
| `src/gen/structures/hedge-maze-terrain.js` | 新：几何派生 / 地表权威 / 逐列 **sand** 墩 / 植被管理区 |
| `src/gen/structures/structure-json.js` | `STRUCTURE_FILES` 从 `HEDGE_MAZE_VARIANTS` 派生 |
| `src/gen/structures/structure-layout.js` | layout 携带 `hedgeMaze` 锚点（跨 region AABB，最多 2×2） |
| `src/gen/structures/apply.js` | 新增阶段 **2.98**（祭坛 2.97 之后、空中 2.5 与植被 3 之前）+ 撒布剔除 + 植被让路 + ☠️ **`giantAllowedAtFor` 里加 `inHedgeMazeVegZone`**（§4.5） |
| `tools/check-data.mjs` | 产物契约段（指纹 / VARIANTS 两侧 / STRUCTURE_FILES / floorRow 三处 / 逐掩码 / 逐 orient / 本地区间） |
| `tools/test-tiers.mjs` | 登记新 spec 与 3 个浏览器单测 |
| `package.json` | `"hedgemaze": "node tools/bake-hedge-maze.mjs"` |
| `src/tests/test-hedge-maze-gen.js` | 新：选址 / baseY / sand 墩 / 契约（Node 可跑） |
| `src/tests/test-hedge-maze-fence.js` | 新：栅栏 + 台阶几何（真实 mesher 发射路径） |
| `src/tests/test-hedge-maze-walk.js` | 新：**BFS 可玩性**（本座特有，纯函数） |
| `src/tests/test-hedge-maze-teleport.js` | 新：瞬移落点（南缘外 6 格 / 地表权威+1） |
| `src/tests/index.html` | 逐条 import 上述 4 个 |
| `src/ui/settings-panel.js` | 「迷宫」按钮进 `_rowTeleport2`，**紧跟祭坛右侧** + `TELEPORT_HEDGE_MAZE_LABEL` |
| `src/core/game.js` | `teleportToHedgeMaze()`（消费落点唯一权威，不复算） |
| `tests/hedge-maze.spec.mjs` | 新：真实 Worker GEN + 真实按钮 + Tier 4 像素（色相判据） |
| `docs/roadmap.md` | 版本行 |
| `docs/pitfalls.md` | 新坑（入口误判 / 净距严格性 / 分离度语义） |

**层序理由**（阶段 2.98）：必须在植被（阶段 3）之前 —— 仙人掌要长在迷宫周围而不是穿过它；
必须在撒布（2.7）之后 —— 迷宫要压住撒布物。紧跟祭坛 2.97，三者同构。

☠️ **baseY 在 apply 里算，不在 layout 层**：layout 是同步纯函数、跑在 preload 之前，拿不到产物几何（`colMinNy`）。
☠️ **墩必须在光栅化之后**，逐格守 `blocks[idx]===0`。
☠️ **不补 groundSupport**（`rasterizeStructure` 第 9 参 `false`）：那套是「贴地层向下探 ≤5 格」，语义不同。

---

## 6. 判据与验证

### 6.1 Tier 分级（按 `docs/testing-policy.md`）

| 改动 | Tier | 要求 |
|---|---|---|
| 锚点纯函数 / baseY / 墩 / BFS 可玩性 | **1** | TDD（RED→GREEN→REFACTOR）+ 门禁 |
| 2 个新方块声明 / 烘焙产物 / 映射表 | **2** | 门禁断言，免 TDD |
| 按钮文案 / 贴图指向 | **3** | 只 `npm run check` |
| 落地观感（绿洲对比 / 叶墙形态） | **4** | 真实 GPU 像素实测 |

### 6.2 必须钉住的判据（每条都有已知失效形态）

| # | 判据 | 失效形态 |
|---|---|---|
| C1 | 产物 4848 格 / 2809 列 / palette 12 / bbox 53×11×53 | 轴序写错 ⇒ 螺旋错位 |
| C2 | **栅栏逐掩码** `{0:10,1:7,2:4,4:7,5:1,8:4,15:4}` | 只数 37 格是恒真判据（四朝向直杆也是 37） |
| C3 | **台阶逐 orient** `{0:15,1:17,2:15,3:17}` | 写死 orient=0 ⇒ 64 格全朝西 |
| C4 | 本地坐标 x/z ∈ **[−26,26]** | ±25 ⇒ 漏 208 列 |
| C5 | `colMinNyHist = {1: 2809}` | 归一化 minY 错 ⇒ baseY 差几格 |
| C6 | `FENCE_SHIFT`（烘焙）与 `FENCE_CONN`（mesher）逐位一致，且避开低 2 位 | 掩码用低位 ⇒ 与既有 orient 打架 |
| C7 | 8 seed 锚点冻结表（§4.3） | 方向抄反 ⇒ 8/8 null |
| C8 | 八类分离度全 > 0，**两轴 AND** | 用 max 当「净距」读 ⇒ 误判重叠 |
| C9 | 城净距 **> 32**（严格） | 含等号 ⇒ 放进 == 32 的点 |
| C10 | **BFS 连通率 ≥ 99%**，起点取外侧草地 | 起点取 stairs 格 ⇒ 假阴性「可达 1 格」 |
| C11 | 墩后「露空列」= 0（判据落在 `fillHedgeMazePiers` **之后**） | 写入前判 ⇒ 把正确实现判 FAIL |
| C12 | 墩材质是 `sand` 不是 `dirt` | 沙地上出现棕土台 |
| C13 | `fingerprintOfPrefix(189) === '6fd0bc24'` | 中间插入 ⇒ 清档 |
| C14 | 按钮同父容器 + offsetTop 相同 + offsetLeft 大于祭坛 + DOM 顺序紧随 | 只钉 id ⇒ 折行/换排看不出 |
| C15 | 瞬移后玩家 `onGround`，脚 y = `surfaceYAt+1` | 用 baseY+1 ⇒ 悬空 3~5 格 |
| C16 | **`giantAllowedAtFor` 在管理区内返 false** | 只加阶段 3 ⇒ 榕树（阶段 2.8）打穿叶墙 |
| C17 | 产物 **`airCells = 0`**（不写显式 air） | 写 air 会清掉该格既有内容（§3.8） |

### 6.3 BFS 可玩性判据的两条路径（本座特有）

| 路径 | 做法 | Tier | 能抓什么 |
|---|---|---|---|
| **① 纯产物 BFS** | 读 `hedge_maze.json` 的 blocks，在产物坐标系跑 | **1**（Node 可跑、零 GEN 依赖、确定性） | 映射错 / 丢弃错 / 坐标错 |
| **② 真实 GEN 后 BFS** | 拼 25 个 column（`fillColumn`+`carveCaves`+光栅化+墩）后跑 | **1**（实测 15ms） | A2（植被堵通道）/ A7（墩糊通道） |

**两条都要**：①快且确定，②能抓装配层缺陷。

☠️ **坐标口径**：产物归一化 `ny = y − minY + 1 = y + 1` ⇒ 判据要写「**ny=2/3**」而不是源 y=1/2。
可走 = ny=2 与 ny=3 都属 {air, torch, water, stone_brick_step, acacia_fence}（本仓名）。
起点取**外侧草地**（源 (11,1) ⇒ 本地 (−15,−25)、ny=2），不能取台阶格。

### 6.4 Tier 4 像素判据（本座色相判别力强）

**主判据**：迷宫占地内 **g>r 像素占比**（沙地 r>g、迷宫 g>r，§3.8 实测）。
- 基线：同一相机位、`?seed=` 固定、藏掉自带同色的宿主实体
- 冻五个动态源（玩家下落 / 海面 / 第一人称手臂 / 昼夜 / viewBob+stepLift）
- 对照：注入「栅栏全孤柱」缺陷后该占比必须变化（负向验证）

**辅判据**：真实 column 的方块 + meta 计数（C1~C3），比像素强且无噪声底问题。

### 6.5 负向验证（注入后断言必须真 FAIL，还原用 `cp` 副本不用 `git checkout`）

| 注入 | 应红的判据 |
|---|---|
| 栅栏只数格数不数掩码 | C2 |
| `LOCAL_MIN/MAX` 用 ±25 | C4（漏 208 列） |
| 阶段插到植被 3 之后 | A2（仙人掌穿墙） |
| **只在阶段 3 加管理区、不动 `giantAllowedAtFor`** | **C16**（榕树阶段 2.8 穿墙） |
| 净距判据改城南 | C7（8/8 null） |
| 净距窗含等号（不 −1） | C9（seed 31337 锚点漂移） |
| 墩材质改 dirt | C12 |
| 落点 y 用 baseY+1 | C15 |
| BFS 起点取台阶格 | C10（假阴性） |
| 产物写显式 air | C17（清掉既有内容） |

☠️ 注入后要**读回源码确认注入落地**（用 `edit` 而非 `sed`，后者静默不匹配）。

### 6.6 命令（最小充分集）

```bash
npm run check                                  # 每次改动
npm run hedgemaze -- --census                  # 只解析 + 断言，不写盘
npm run hedgemaze                              # 烘焙
npm run atlas && npm run icons                 # 加了 2 个方块 ⇒ 必跑
node tools/run-unit-node.mjs src/tests/test-hedge-maze-*.js
npx playwright test tests/hedge-maze.spec.mjs tests/unit-fast.spec.mjs
```

**碰了热路径才加** `npm run bench -- --check`（本座只在 GEN 加一个阶段，不改 mesher/materials ⇒ 默认不跑）。

### 6.7 容量与性能（离线估算，落地必须重测）

| 项 | 估算 | 依据 |
|---|---|---|
| cutout 顶点**上界** | **50472** = 容量 1.8M 的 **2.80%** | 叶 1827×24 + 栅栏 702 quad×4 + 台阶 64×48 + 火把 31×24（**无面剔除**的上界） |
| 栅栏真实 quad | 702（按 7 种掩码逐档算，mask 15 是 54 quad/格） | 只数「37×6」会低估 4.7 倍 |
| 跨 region | 最多 **2×2 = 4** | 53 < `REGION_SIZE = 400`（实测 8 seed：1/1/2/2/1/4/1/1） |
| 跨 **column** | 最多 **5×5 = 25** | ☠️ column 是 **16** 格不是 400！实测 8 seed：25/20/16/20/20/20/20/16。单测拼 25 个 column 实测 **15ms** |
| GEN 总写入 | 4848 + 墩 942~3788 = **5843~8637 格** | 分摊到最多 4 个 region |
| 选址成本 | 粗筛 3~4ms（按 seed 缓存）+ 精检 1~2 次 | `genP95` 门 8ms 的 <1% |

⚠️ 调研 §11.8 的「22148」是**只算树叶暴露面**的估算，与此处的**全几何上界**口径不同。两者都不是 GPU 实测。
⚠️ 树叶 1827 格沿用既有 `cutout + opaque:true`（镂空遮挡体，四项后果见 AGENTS.md）；
台阶/栅栏/火把**必须显式 `opaque:false`**。

---

## 7. 许可

GPLv3（用户 2026-11-28 裁定 `~/jaylli/minecolonies` 全仓可任意使用）。
烘焙产物同样 GPLv3，脚本与伴随指纹注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。
原件入库 `assets/hedge-maze/src/` ⇒ 指纹不依赖仓库外文件。

---

## 8. 未核边界

### 8.1 已实测（本轮）

- 蓝图解析自证（`consumed === total`、`ceil(vol/2) === ints`）
- 逐层构成 / 四要素 / 入口开口段 / BFS 连通率（两条路径均验）
- 12 种映射 + 2 个新方块的既有同族声明
- 8 seed 选址冻结表 + 八类分离度 + 净距严格性
- 地基五案成本对照 + 单变量对照（平坦筛选 vs 不筛选）
- 贴图均色与色相判别力
- `nativeHeightOf` 与 `generateHeight` 在 DESERT 逐位相等
- cutout / opaque / transparent 三通道顶点上界
- **333 个内腔格分类（288 塔旁 + 45 栅栏下）与不写 air 的三条理由**
- **榕树带 6/8 seed 触及交界；`treeBox` 实测最大外伸 8 ⇒ VEG_BAND=8 正确**
- **column 粒度 25 个（15ms）vs region 粒度 1~4 个**
- 迷你地图不标地标是既有口径（7 个地标零命中）

### 8.2 仍未核（落地时必须补）

- **没在游戏里加载过这座迷宫** ⇒ `genP95` / cutout 峰值 / `gpuVertexBytes` / 像素观感全部未实测
- 台阶转角近似的观感差异未做像素对照（N1 的代价只有体积估算）
- 沙墩土台的观感未做像素对照（跨界 max 3 是数值，不是观感）
- 上游原始搭建者署名（仓内无记录）
- `spruce_leaves` 取 deep 档是本轮选择（本仓有 deep/warm/pale 三档，均色 `[28,84,41]`/`[46,88,69]`/`[39,113,54]`）—— 若用户实玩觉得塔冠太暗可换档，属可逆参数

### 8.3 连带改动的冻结计数

| 项 | 现值 | 加 2 方块后 |
|---|---|---|
| `BLOCKS.length` | 189 | **191** |
| `registry.fingerprint()` | `6fd0bc24` | 变（预期） |
| `fingerprintOfPrefix(189)` | `6fd0bc24` | **必须仍 `6fd0bc24`** |
| 图集 tile 数 | 226 | **226**（零新贴图） |
| 背包图标 | — | 要重烘（`npm run icons`） |

⚠️ 改方块数后要跑一次 `tests/unit-fast.spec.mjs`（`test-inventory-ui.js` 需 DOM，不在 Node 白名单）。