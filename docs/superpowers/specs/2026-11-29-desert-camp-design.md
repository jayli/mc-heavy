# MineColonies 移植：Desert Camp（沙漠兵营地带，91×91，废弃堡垒西侧）

> **日期**：2026-11-29
> **上游建筑**：`~/jaylli/minecolonies`（`ldtteam/minecolonies` @ `0c4e28253f`，MC 1.20.1 Forge，GPL-3.0）
> **上游贴图**：`~/jaylli/mc/minecraft-assets-1`（PrismarineJS/minecraft-assets，本地 60601 张 PNG / 25 个 MC 版本）
> **性质**：设计稿（含逐项实测数据、有意偏离表）
> **配套调研**：[`docs/minecolonies-migration-survey.md`](../../minecolonies-migration-survey.md)
> **可复用的前序实现**：`minecolonies-town-done` 分支（已删的 town Epic，4 样几何 + 烘焙管线可 cherry-pick）

---

## 0. 意图与裁定

用户 2026-11-29 的指令：

> 「我把兵营建筑里的所有建筑都摘出来，在沙漠地带里，末日地堡的地面的旁边的相对空的位置处，
> 建设一个兵营，即让这些建筑随机生成在一片相对集中的区域，类似于形成一个新的沙漠地带内部的小地形，
> 这个地形中，灯塔在中心位置，四周的角有四个守卫塔，其他的建筑各一个，以合理的间隔生成在兵营地带里。
> 如果有缺少的方块，就重新烘焙出来。」

后续裁定（按时间顺序）：

| 项 | 裁定 | 来源 |
|---|---|---|
| 建筑组合 | **方案 A 混合最省** | 用户 2026-11-29「就按 A」 |
| 材质观感 | **保留原色，不做整体改色** | 用户「沙岩不要改色」 |
| 砂岩方块 | **新增砂岩系**（sandstone / cut / chiseled / smooth + stairs/slab/wall） | 用户选项「新增砂岩系」 |
| 功能方块 | **全部补齐**（9 种 27 格，不丢弃） | 用户选项「全部补齐」 |
| 台地铺地 | **雕花砂岩 chiseled_sandstone + 边缘 cut_sandstone** | 用户选项「雕花砂岩铺地」 |
| 地形形态 | **平整台地**（削平 + 向下填实 + 缓坡接回自然地形） | 用户「平整台地」 |
| 执行方式 | **新建分支，不用 git worktree** | 用户「执行阶段要新建新分支（但不要在 gitworktree）里执行」 |
| 本轮范围 | **先补全贴图** | 用户「先补全贴图」 |

### 上游定位

MineColonies 是 MC 城镇经营模组。本仓**只取它的建筑蓝图数据**（`.blueprint` = gzip + NBT），
不迁殖民地 / 工人 / 请求系统 / 寻路四层架构（313,819 行 Java，与本仓定位正交）。
与 CLAUDE.md 对 mc-lite 的定位一致：**功能与数据来源，不是实现蓝本**。

**许可**：
- 建筑蓝图 GPLv3，用户 2026-11-28 已裁定可任意使用（survey §7.1）。
- 贴图来自 PrismarineJS/minecraft-assets（MC 本体资产的提取），**与 MineColonies 是两条独立来源链**，
  产物 README 必须分开注明。本仓 `assets/stone-bricks/src/README.md` 已有同类先例（blockrender.dev）。

---

## 1. 目标 / 非目标 / 反目标

### 目标

1. 废弃堡垒（末日地堡）**西侧沙漠**出现一座 **91×91** 的兵营地带，全世界一个，seed 确定性。
2. **中心灯塔**（ancientathens，13×18×28），**四角各一座守卫塔**（medievaloak，7×7×27）。
3. 其余 **6 类建筑各一座**，沿四条边以 ≥6 格间隔排布：兵营 / 箭术场 / 武学院 / 兵营塔 / 城门楼 / 马厩。
4. 地面**削平为单一高度**，铺 **chiseled_sandstone**（雕花砂岩），边缘一圈 **cut_sandstone**，
   外缘 8 格缓坡接回自然沙漠。
5. **新增砂岩系方块**（10 项）与 **9 种功能方块**，贴图从 minecraft-assets 烘焙。
6. 火把 / 营火**发光**（`emissive`），夜里营地有光。

### 非目标

- ❌ 殖民地模拟（居民 / 职业 / 请求系统 / 建筑等级升级）
- ❌ 整体改色（用户明确「沙岩不要改色」—— 灰石建筑保留灰石原色）
- ❌ jigsaw 随机拼装（本设计是**确定性布局 + seed 抖动**，不是上游权重池）
- ❌ 逐 region 撒布（用户「只生成一次」的同类口径：全世界一个）
- ❌ 袭击者 / 战鼓音效 / 研究树（survey §5.3/§5.5 的另外几条线）

### 反目标（技术上成功也算失败）

- ❌ **台地看不见**：铺地与周围 sand 同色同纹理 ⇒ 数值全绿但玩家分辨不出这是一片新地形。
  ⚠️ 实测 `chiseled_sandstone` 与 `sand` **均值色距仅 9** ⇒ 判别力必须来自**图案纹理 + 台地高差**，
  不能只靠色差。Tier 4 判据要量「纹理方差」而不是均值差。
- ❌ **建筑悬空 / 半埋**：削平后地面与建筑底层不齐。
- ❌ **假水**：台地低于 `SEA_Y` 而 ocean 门控没扩 ⇒ 挖两格见水（town Epic 实测 8/8 seed 会踩）。
- ❌ **genP95 撞门**：`test-structure-gen.html` 的 **10ms** 冻结断言（不是 8ms，2026-09-29 用户已放宽）。
- ❌ **树穿屋顶**：阶段层序错，植被长进建筑（红线：`apply.js` 层序载荷性）。
- ❌ **cutout 容量撞门**：台阶/半砖/栅栏/火把全走 cutout，余量只有 11MiB。

---

## 2. 现状实测（决定设计的关键数字）

### 2.1 military 只有 8 类建筑（945 个文件是等级 × 风格放大）

归并同义命名后实测（探针遍历全 23 风格）：

| 建筑 | 件数 | 风格 | 平均格数 | 最大格数 |
|---|---:|---:|---:|---:|
| 守卫塔 guardtower | 210 | 23 | 819 | 4864 |
| 兵营塔 barrackstower | 170 | 23 | 535 | 2269 |
| 兵营 barracks | 155 | 23 | 5907 | 14635 |
| 武学院 combatacademy | 150 | 23 | 2405 | 5851 |
| 箭术场 archery | 140 | 23 | 2728 | 11123 |
| 城门楼 gatehouse | 60 | 20 | 1536 | 4375 |
| 马厩 stable | 55 | 11 | 1684 | 3374 |
| **灯塔 lighthouse** | **5** | **1** | 1633 | 1738 |

⚠️ **灯塔只有 ancientathens 一个风格有** ⇒ 中心件锁定，无选型自由度。
⚠️ **25 个文件是 1×1×1 逻辑桩**（acacia/jungle/lostcity/shire/spacewars 的 `barrackstower1..5`
只含一个 `minecolonies:blockhutbarrackstower`）—— 这五风格的兵营塔上游没做。

### 2.2 五方案定量对比（选型依据）

每类取该风格「缺口格 / 非空气格」最小的一件：

| 方案 | 非空气 | 占位块% | 缺口% | **已知材质%** | 缺口种类 | 地基面积和 |
|---|---:|---:|---:|---:|---:|---:|
| **A 混合最省（选定）** | **10251** | **29.4** | **8.4** | **62.2** | **37** | **1704** |
| E cavern 全套 | 9436 | 26.8 | 9.9 | 63.3 | 36 | 1623 |
| D medievaloak 全套 | 12563 | 78.2 | 5.8 | 16.1 | 34 | 1738 |
| O original 全套 | 15401 | 77.1 | 6.8 | 16.1 | 36 | 2370 |
| S sandstone 全套 | 15058 | 38.2 | **56.1** | 5.7 | 83 | 2681 |

**「已知材质%」= 蓝图写死的、本仓能表达或能补的格子占比。**
A 有六成是真实建筑细节；D/O 近八成是占位块（等于我们自己设计建筑）；
S 看着是沙岩风格但 56% 格子是 `cut_sandstone` + `domum_ornamentum` 缺口，要补 83 种方块。

⚠️ **survey §3.2 的「逐风格覆盖率」按种类数排，掩盖了格数权重**（town 设计稿 §9.2 已记）：
nordic 种类数最少（352）但缺口格% 高达 80.9%。**选风格必须按格数加权。**

### 2.3 方案 A 的 8 件（选定清单）

| 用途 | 来源 | 地基 W×D | 高 | 非空气 | 缺口格 | 占位块 |
|---|---|---:|---:|---:|---:|---:|
| **中心灯塔** | `ancientathens/military/lighthouse1` | 13×18 | 28 | 1548 | 93 | 1224 |
| **四角守卫塔** ×4 | `medievaloak/military/guardtower2` | 7×7 | 27 | 554 | 27 | 378 |
| 兵营 | `cavern/military/default/barracks1` | 26×12 | 14 | 2237 | 96 | 527 |
| 箭术场 | `cavern/military/default/archery1` | 26×12 | 14 | 2035 | 186 | 212 |
| 武学院 | `cavern/military/default/combatacademy1` | 26×12 | 14 | 2047 | 191 | 212 |
| 兵营塔 | `pagoda/military/barrackstower1` | 11×11 | 19 | 639 | 59 | 246 |
| 城门楼 | `ancientathens/military/gatehouse1` | 18×6 | 19 | 676 | 103 | 86 |
| 马厩 | `fortress/military/stable2` | 16×16 | 20 | 515 | 110 | 125 |

**11 座落地总量**（守卫塔 ×4）：`10251 + 3×554 = 11913` 非空气格。
对照 `ruined_citadel` 288,744 格 ⇒ **小两个量级**，单体不撞预算。

⚠️ **等级 1 不是「最差」**：`cavern/default/barracks1` 缺口 4.7%（2237 格），
而 `barracks5` 是 12.4%（2943 格）。等级高只是加装饰件，缺口反而涨。

### 2.4 已知材质是灰石（用户裁定保留原色）

方案 A 的 6376 已知材质格里：

| 材质 | 格数 | 与 desert sand 色距 |
|---|---:|---:|
| cobblestone | 2591 | 130 |
| stone | 1356 | 129 |
| stone_bricks | 998 | 135 |
| diorite | 682 | 44 |
| oak_log / oak_stairs / planks 等木构 | ~600 | — |

⇒ **灰石占已知材质 88%**。用户裁定保留原色 ⇒ 营地是「沙漠里一片灰石军营」，
靠**台地铺地（雕花砂岩）+ 高差**与自然沙漠分界，而不是靠建筑改色。

### 2.5 占位块的语义（决定替换表怎么裁）

按格数细分（方案 A 的 3010 占位格）：

| 占位块 | 格数 | 平均暴露面数 | 上方空气% | 语义 |
|---|---:|---:|---:|---|
| `blocksubstitution` | 2274 | **0.75~1.26** | 9~15% | **墙体 / 外壳主材** |
| `blocksolidsubstitution` | 338 | **0.12~0.46** | 0~4% | **地基 / 填充** |
| `blockfluidsubstitution` | 398 | — | — | 灯塔基座水池 |

⚠️ **暴露面数是实测判据，不是猜的**：对每个占位格数 6 邻居里的空气数。
sub 平均 0.75~1.26 面暴露（墙体特征），solid 只 0.12~0.46（被埋在地基里）。
⇒ 替换表必须**按角色分流**，不能一张表平铺。

**上游的 solid 兜底答案**（`worldgen/processor_list/<风格>/placeholder_replacement.json`，13 份）：
`medieval_oak` / `shire` → `dirt`，`colonial` / `incan` → `grass_block`，`desertoasis` → `sand`。
⚠️ **`blocksubstitution` 的最终材料不在仓库里**（运行期从建筑配置读）⇒ 必须人工裁表。

**可复用先例**：`minecolonies-town-done` 分支的 `substitutionRole()` 已实现四路分流
（`y≤2→floor` / `上方空气→roof` / `水平≥2邻居→wall` / `fallback`），直接 cherry-pick。

### 2.6 灯塔基座是「实心台 + 水池」（逐层剖面实测）

`ancientathens/lighthouse1` 13×28×18，y0~y4 每层 **234 格满铺**（13×18=234）：

```
y=0:  WWSSSSSSSSSWW    W = blockfluidsubstitution（水）
      WWSSSSSSSSSWW    S = blocksolidsubstitution（实心）
      WSSSSSSSSSSSW
      SSSSSSSSSSSSS    ⇒ 基座是 5 层实心台，四角有水池
      ...
y=4:  WWWWWWWWWWWWW    ⇒ 顶层几乎全水（护城河观感）
      WWWWWWSSWWWWW
      WWWWSSSSSWWWW
y=5:  ·············    ⇒ 塔身从 y=5 开始（74 格）
      ······SS·····
```

⇒ **fluid 398 格必须映成 water**（不是丢弃），否则灯塔基座变成一圈空洞。
⇒ 灯塔自带 5 层高基座 ⇒ 落地时 `anchorY` 要按 **y=5 为地面层**算，不是 y=0。

### 2.7 选址实测：91×91 在 8/8 seed 有解

废弃堡垒在**城西**（`computeRuinedCitadelAnchor` 的搜索窗是 `city.minX - HALF_X - CLEARANCE` 向西）。
实测 6 seed 的堡垒锚点：

| seed | 堡垒 (wx,wz) | floorY | span |
|---|---|---:|---:|
| 12345 | (-469,-71) | -1 | 5 |
| 99999 | (-338,197) | 4 | 5 |
| 1 | (-71,297) | -1 | 5 |
| 7 | (-251,282) | 4 | 5 |
| 2026 | (-202,155) | -1 | 5 |
| 31337 | (-167,361) | 4 | 5 |

**营地窗口扫描**（全沙漠 + 干燥 `h > SEA_Y` + 高差 ≤ span，避让城市/大竞技场/围场/浅水高台）：

| 营地尺寸 | 8 seed 有解数 | 最优 span | 距堡垒中心 |
|---|---:|---:|---:|
| 121×121（半宽 60） | **5/8** | 7~8 | 121~137 |
| **91×91（半宽 45）** | **8/8** | **7~8** | **106~114** |
| 71×71（半宽 35） | 8/8 | 5~6 | 96 |

⇒ **选 91×91**：8/8 seed 有解，且比 71×71 多 65% 面积（放得下 11 座）。
⚠️ 121×121 有 3/8 seed 无解 ⇒ **不能选**（用户要「必须生成」的隐含口径，同废弃堡垒）。

**方向**：堡垒西侧是连续沙漠（实测 seed 12345 西向 260 格全 DESERT，高度 2~8）；
南侧 80 格后就低于海平面（`h=-2`），北侧 100 格后 likewise ⇒ **西侧是唯一可行方向**。

### 2.8 布局可行性验算（11 座放得下）

```
                    91 格
    ┌───────────────────────────────────┐
    │ [塔]   兵营26  ┆  箭术场26   [塔] │  ← 北边：26+6+26=58 ≤ 66
    │                                   │
    │  兵营塔11    ┌────────┐  城门楼18 │  ← 东西边
    │              │ 灯塔   │           │
    │              │ 13×18  │           │
    │              └────────┘           │
    │                                   │
    │ [塔]  武学院26 ┆ 马厩16      [塔] │  ← 南边：26+6+16=48 ≤ 66
    └───────────────────────────────────┘
```

- 四角塔中心在 `±37`（退线 4 + 塔半宽 3.5），塔占 `[33.5, 40.5]`
- 每边可用中段 `[-33, 33]` = **66 格**
- 环带进深 `41 - 12 = 29` 格 ≥ 最大件进深 16 ✓
- 中心广场 24×24（灯塔 13×18 + 退线）
- **最小间隔 6 格**

### 2.9 贴图来源核验：86/86 种全可补

`~/jaylli/mc/minecraft-assets-1` = PrismarineJS/minecraft-assets，60601 张 PNG / 25 个版本。
取 **1.20.2**（蓝图 `mcversion=3465` 是 1.20.1，最接近）。

**核验方法**：解析 `blocks_models.json` 的 parent 链 + **multipart 变体**
（wall/fence 本体无模型，贴图在 `_post`/`_side`/`_inventory` 上）。

| 集合 | 数量 | 可补全 |
|---|---:|---|
| 方案 A 原版缺口 | 33 | **33/33** |
| 五方案并集 | 86 | **86/86** |

其中 78 种从 `blocks/` 取，8 种（7 色床 + 挂牌）在 `entity/bed/*.png` / `entity/signs/oak.png`
—— **本仓已有这个手法**：`assets/textures/bed/` 那 6 张就是从实体床图切出来的面。

⚠️ **第一版核验漏了 multipart**，得出 29/33 的错误结论。修正后 33/33。
这是「判据描述想象中的世界」的又一例（CLAUDE.md 最高频坑第 1 条）。

**与本仓现有贴图的一致性**（均值色距）：

| 贴图 | 源 | 本仓 | 色距 |
|---|---|---|---:|
| dark_oak_planks | 67,43,20 | 67,43,20 | **0.0** |
| diorite | 189,188,189 | 189,188,189 | **0.0** |
| sand | 219,207,163 | 219,207,163 | **0.0** |
| stone_bricks | 122,122,122 | 122,122,122 | 1.0 |
| oak_planks | 162,131,79 | 163,130,79 | 1.3 |
| cobblestone | 128,127,128 | 125,125,125 | 4.4 |

⇒ 新增贴图不与既有风格撕裂。`sand`/`diorite` 逐字节相同（sha256 一致）。

⚠️ **版本口径**：本仓石砖烘焙用 blockrender 的 26.2，本设计取 1.20.2。
实测两版关键贴图**逐字节不同但均值色距 ≤1**（同美术微调）。**统一取 1.20.2 并把版本号钉进指纹**。

### 2.10 贴图需求的真实规模（关键省事发现）

方案 A 的 865 缺口格里：

| 类别 | 方块数 | 格数 | 贴图 |
|---|---:|---:|---|
| **可复用本仓现有贴图** | **20** | **765（88%）** | 零新 PNG |
| 功能方块（用户裁定全补） | 9 | 27 | 24 张新 PNG |
| 床 3 色 + 挂牌 | 4 | 15 | **零**（映射到既有 bed_head/tail 与 vertical_pillar，§4.1） |
| 新增砂岩系 | 10 | — | 5 张新 PNG |

**为什么 20 种只需加声明不需新图**：MC 里台阶/半砖/墙/栅栏**复用主材贴图** ——
`stone_brick_stairs` → `stone_bricks.png`，`oak_slab` → `oak_planks.png`，
`stone_brick_wall_post` → `stone_bricks.png`，`oak_fence_post` → `oak_planks.png`。

**新增 PNG 合计 29 张**（原计 33，床/挂牌 4 张已取消，见下表）：

| 组 | 张数 | 清单 |
|---|---:|---|
| 砂岩系 | 5 | `sandstone` / `sandstone_top` / `sandstone_bottom` / `cut_sandstone` / `chiseled_sandstone` |
| 门 | 4 | `oak_door_{top,bottom}` / `spruce_door_{top,bottom}` |
| 桶 | 4 | `barrel_{top,bottom,side,top_open}` |
| 工作台 | 3 | `crafting_table_{top,side,front}` |
| 熔炉 | 4 | `furnace_{top,side,front,front_on}` |
| 营火 | 3 | `campfire_{log,log_lit,fire}` |
| 靶子 | 2 | `target_{top,side}` |
| 南瓜 | 3 | `pumpkin_{top,side,stem}` |
| 活板门 | 1 | `oak_trapdoor` |
| ~~床（entity 切面）~~ | ~~3~~ | **取消**：映射到既有 `bed_head`/`bed_tail`（§4.1 实测推翻切面复用） |
| ~~挂牌（entity）~~ | ~~1~~ | **取消**：映射到既有 `vertical_pillar` |
| **合计** | **29** | 全部来自 `blocks/`，零 entity 切面 |

**多面方块的六面口径**（照既有 `chest` / `hay_bale` 的写法，`orientationModes:4`）：

| 方块 | 六面 [+X,-X,+Y,-Y,+Z,-Z] | MC 模型依据 |
|---|---|---|
| `sandstone` | `[sandstone, sandstone, sandstone_top, sandstone_bottom, sandstone, sandstone]` | `cube_bottom_top` |
| `cut_sandstone` | `[cut_sandstone ×4, sandstone_top ×2]` | `cube_column` |
| `chiseled_sandstone` | `[chiseled_sandstone ×4, sandstone_top ×2]` | `cube_column` |
| `smooth_sandstone` | `sandstone_top`（六面同图） | `cube_all` |
| `sandstone_wall` | `sandstone`（**侧面，不是 top**） | `template_wall_post` 的 `wall` 键 |
| `barrel` | `[barrel_side ×4, barrel_top, barrel_bottom]` | `cube_bottom_top` |
| `furnace` | `[furnace_side ×3, furnace_top, furnace_front, furnace_side]` | `orientable` |
| `crafting_table` | `[crafting_table_side ×2, crafting_table_top, oak_planks, crafting_table_front, crafting_table_side]` | `cube` |
| `pumpkin` | `[pumpkin_side ×4, pumpkin_top, pumpkin_top]` | `cube_column` |
| `target` | `[target_side ×4, target_top ×2]` | `cube_column` |

⚠️ `smooth_sandstone` **没有独立 PNG** —— MC 里它就是 `sandstone_top`（模型链已确认）。

### 2.11 砂岩与沙漠几乎同色（台地判别力的来源）

| 材质 | 均值 | 与 sand 色距 |
|---|---|---:|
| 本仓 sand（沙漠地面） | 219,207,163 | — |
| `cut_sandstone` | 218,206,160 | **4** |
| `sandstone` | 216,203,156 | **9** |
| `chiseled_sandstone` | 216,203,155 | **9** |
| `sandstone_top` | 224,214,170 | 11 |
| `white_terracotta` | 210,178,161 | 31 |
| `red_sandstone` | 187,99,29 | 175 |

⇒ **用户选雕花砂岩铺地**：均值色距只 9，但**雕花图案 ≠ 沙粒噪声**。
⚠️ **Tier 4 判据必须量纹理方差 / 图案分区签名，不能量均值差** ——
后者在这个色距下零判别力（同 `docs/pitfalls.md`「屏幕像素零判别力」那一类）。

### 2.12 几何需求

| 来源 | 几何 | 说明 |
|---|---|---|
| **cherry-pick town 分支** | `fence` / `wall` / `torch` / `bars` | 4 样已实现且已验（34 行 mesher） |
| 复用本仓既有 | `box` / `half_block(_updown)` / `planks_step(_updown)` / `cobblestone_step` / `vertical_pillar` / `bed_head`+`bed_tail` / `flower` | 零新几何 |
| **需新建** | `ladder` / `door` / `trapdoor` / `button` / `campfire` / `sign` | 6 样 |

**新几何的真实尺寸**（从 `blocks_models.json` 的 `elements` 读，不凭直觉）：

| 几何 | MC elements（1/16 格） | 本仓归一化 |
|---|---|---|
| `ladder` | `[0,0,15.2] → [16,16,15.2]` | 零厚度薄片，贴 z=0.95 面 |
| `door` | `[0,0,0] → [3,16,16]` | 3/16 厚板，贴一侧 |
| `trapdoor` | `[0,0,0] → [16,3,16]` | 3/16 横板，贴底 |
| `button` | `[5,0,6] → [11,2,10]` | 6/16×2/16×4/16 小凸块 |
| `campfire` | 4 根木条 `[1,0,0]→[5,4,16]` 等 | 4 根 boxQuads |
| `wall`（已有） | `[4,0,4] → [12,16,12]` | town 版是 0.35~0.65（8/16），**与 MC 一致** ✓ |
| `fence`（已有） | `[6,0,6] → [10,16,10]` | town 版 0.35~0.65，**比 MC 的 4/16 宽** ⇒ 有意偏离，记入 §4.6 |

### 2.13 容量与性能预算（估算，未实测）

**新增方块声明约 50 项**（`BLOCKS.length` 159 → ~209）：

| 组 | 项数 |
|---|---:|
| 台阶 5 种 × 2（含 `_updown`） | 10 |
| 半砖 6 种 × 2 | 12 |
| 整块（砂岩 4 + coarse_dirt + polished_andesite + dirt_path + barrel + crafting_table + furnace + target + pumpkin） | 12 |
| 新几何件（栅栏 2 / 墙 3 / 火把 2 / 铁栏杆 / 梯子 / 门 2 / 活板门 / 按钮 / 营火） | 14 |
| ~~床 3 色 × 2（head/tail）~~ | **0** —— 映射到既有 `bed_head`/`bed_tail`（§4.1） |
| ~~挂牌~~ | **0** —— 映射到既有 `vertical_pillar` |
| 栅栏门 2 | 2 |
| **合计** | **50** |

**cutout 通道增量估算**：台阶 125 + 半砖 116 + 栅栏 113 + 火把 151 + 铁栏杆 10 + 梯子 30 ≈ **545 格**
走 cutout（`opaque:false`）。11 座建筑总 11913 格，其中 cutout 约 545 + 树叶若干。

⚠️ **这是估算不是测量**。当前冻结值 `cutout.active=550`（maxVerts 2.20M，峰值 38.3%），
三通道静态 188.83MiB / 门 200MiB ⇒ **余量 11MiB**。
扩容是**离散 ×1.5 跳增、粘性不回缩**（`render-world.js:204` 口径 `reserved = 1.25 × 已用`）。
⇒ **P3 必须用真实 mesher 实测 cutout 峰值**，不能假设「格子少就没问题」。

**genP95**：门是 `test-structure-gen.html:107` 的 `genP95 < 10`（不是 8）。
11 座 × 平均 1083 格，跨 ~36 个 column（91² / 16² ≈ 32，加边缘）⇒ 每 column 增量约 370 格。
对照 `desertVillage` 1181 格 / `uglyHouse` 719 格的既有撒布密度 ⇒ 量级相当，但**必须实测**。

---

## 3. 方案取舍（Approaches）

### 3.1 建筑组合：五选一（已定 A）

见 §2.2 的定量表。**A 混合最省**胜出理由：已知材质 62.2%（真实建筑细节最多）、
缺口 37 种（工作量可控）、地基面积和 1704（91×91 放得下）。

被否的：
- **D/O 风格统一**：78% 占位块 ⇒ 建筑外观几乎完全由我们的替换表决定，等于自己设计而非移植。
- **S sandstone**：56% 缺口 + 83 种方块（含 domum 新几何），工作量 2~3 倍。
- **E cavern 全套**：与 A 接近，但守卫塔只有 5×5×14（230 格），**不像塔**；
  A 取 medievaloak 的 7×7×27 更符合要求。

### 3.2 材质观感：改色 vs 保留（已定保留）

用户明确「沙岩不要改色」。灰石建筑保留原色，靠台地铺地与高差建立边界。
被否的「整体改色成砂岩」：虽然与沙漠更协调，但会把 88% 的建筑材质刷平，丢失 cavern 风格的石构层次。

### 3.3 台地铺地：三选一（已定雕花砂岩）

| 选项 | 与 sand 色距 | 判别力来源 | 裁定 |
|---|---:|---|---|
| **chiseled_sandstone + cut 边缘** | 9 | **图案纹理 + 台地高差** | ✅ 选定 |
| red_sandstone | 175 | 色差（橙红） | ❌ 与黄沙强对比，不是「沙漠内部」 |
| 保留 sand | 0 | 只有高差 | ❌ 画面上几乎看不出 |

### 3.4 地形形态：平整台地（已定）

复用 `fillTarnPlateau` / `fillShallowTarnBasin` 的三步手法：
① 削平（targetY 以上清空）② 铺地表 ③ 向下填实（防掉进 `carveCaves` 的洞）。
外缘 8 格缓坡线性过渡到自然高度。

被否的「只整平不铺地」：高差 7~8 格会让部分建筑半埋或悬空，需逐件算 anchorY，
且「新小地形」在画面上不成立。

### 3.5 功能方块：丢弃 vs 全补（已定全补）

town 先例是丢弃（`campfire/furnace/crafting_table/target` → 空串，`barrel` → `chest`）。
用户裁定**全部补齐** ⇒ 需 24 张新 PNG + 6 样新几何（door/trapdoor/button/campfire/sign/ladder）。
代价：为了 27 格做这些工作，性价比低但用户已裁定。

---

## 4. 实现设计

### 4.1 贴图烘焙（本轮范围）

**新增脚本** `tools/bake-camp-textures.mjs` + `tools/camp-textures-fingerprint.mjs`。

**输入入库**：`assets/desert-camp/src/textures/`（29 张 PNG，从 minecraft-assets 1.20.2 复制）
+ `README.md`（注明两条来源链）。
⚠️ **绝不能放 `assets/textures/`** —— `build-atlas` 递归扫描那个目录（同 `assets/stone-bricks/src/` 的处置）。

**产物**：`assets/textures/` 下 29 张 16×16 + `desert_camp_textures.meta.json`（尺寸 / 均值 / 指纹）。

**床与挂牌：不切面，直接映射到既有 bed（本轮裁定）**。

⚠️ **实测推翻了「复用既有切法」的设想**：本仓 `assets/textures/bed/` 那 6 张
（`Bed_(top_texture)_JE1_BE1.png` 等，均 16×16）**不是从 `entity/bed/*.png` 切的** ——
它们是 Minecraft Wiki 的独立面图（文件名 `_JE1_BE1` / `_JE2_BE2` 就是 Wiki 命名）。
实测把 MC `entity/bed/red.png`（64×64）全图滑窗找与本仓顶面最匹配的 16×16 区块，
最佳平均逐通道差 **156**（极大）⇒ 两者不是同一套图，**无法复用切面 UV**。

⇒ **床的处置改为**：`white_bed` / `gray_bed` / `red_bed` 全部映射到既有
`bed_head` / `bed_tail`（本仓红床，顶面均值 173,114,114）。
共 14 格（占非空气 0.12%），色差在建筑内部不可见。
**不新增床贴图、不新增床方块** ⇒ 贴图需求从 33 张降到 **30 张**，方块声明减 6 项（下一步挂牌再减 1 张）。

挂牌 `oak_wall_sign`（1 格）同理映射到 `vertical_pillar`（本仓既有木杆），不新增贴图。
⇒ 贴图需求进一步降到 **29 张**（全部来自 `blocks/`，零 entity 切面）。

⚠️ 这是**有意偏离**（记入 §4.6），不是遗漏：用户裁定「功能方块全部补齐」指的是
那 9 种有独立几何的（门/桶/工作台/熔炉/篝火/靶子/南瓜/活板门），
床与挂牌是**已有语义载体**的方块，映射比新造更符合红线 1。

**烘焙 = 数据格式转换**：不产生新美术资源，只是把 MC 原版 PNG 复制 + 必要的切面/降采样。

**之后必须**：`npm run atlas`（入世界图集）+ `npm run icons`（背包图标）。

**指纹**：源文件 sha256 + **版本号 1.20.2** + 切面参数 + 目标均值。
改任一参数就变指纹 ⇒ `check:data` 抓「改了参数忘重烘」。

### 4.2 新增方块声明（约 50 项）

**末尾追加**（前 159 项的 `fingerprintOfPrefix` 必须仍为 `16d99151`，旧存档按数字 id 读）。

关键口径（照 town 分支与既有 `sand_slab`/`sand_step`）：
- 半砖 `orientationModes:0`，台阶 `orientationModes:4`
- 上下翻由**两个方块**表达（`*_updown`），不靠 orient
- 非 box 几何必须显式 `"opaque":false`（走 cutout）
- **例外**：`stone_brick_wall` / `cobblestone_wall` / `sandstone_wall` 是实心石墙，
  要挡视线与弹丸 ⇒ `opaque:true`（`opaqueTable=1` 的四项后果：面剔除 / AO / blocklight / 炮塔 LOS）
- 火把 `emissive:14`（MC 原版值）、营火 `emissive:15`、`solid:false`（无碰撞箱，同 `hanging_lamp`）
- **不标 `shadowCast:false`**：那个排除清单是 mc-lite 上游口径的封闭集（`check:data` 契约钉住）

### 4.3 几何：4 样 cherry-pick + 6 样新建

`fence` / `wall` / `torch` / `bars` 从 `minecolonies-town-done` 分支取（34 行，已验）。
新建 6 样按 §2.12 的 MC elements 实测尺寸，用既有 `boxQuads` 拼。

⚠️ **`ladder` 是零厚度薄片** ⇒ 必须 `ds:true`（双面），否则从背面看不见。
⚠️ **`door` / `trapdoor` 需要 orient**（4 向），且门有上下两半 ⇒ 两个方块（`oak_door_bottom`/`_top`）
或单方块 + meta。本设计取**单方块整门**（简化，记入 §4.6 有意偏离）。

### 4.4 占位块替换表

复用 town 的 `substitutionRole()` 四路分流，值改为沙漠营地口径：

| 角色 | 判据 | 目标方块 |
|---|---|---|
| `floor` | `y ≤ 2` | `cobblestone` |
| `wall` | 水平 ≥2 非空气邻居 | `stone_bricks` |
| `roof` | 上方是 air | `cobblestone` |
| `fallback` | 其余 | `stone_bricks` |
| `solid` | `blocksolidsubstitution` | `sandstone`（**新增方块，沙漠地基**） |
| `fluid` | `blockfluidsubstitution` | `water` |

⚠️ **保留原色裁定 ⇒ 墙体不刷砂岩**，只有地基（solid）用砂岩。
⚠️ **替换表进指纹**（town 先例）：改一个字就变指纹。

### 4.5 布局与接线

**新增** `src/gen/structures/desert-camp.js`（锚点搜索）+ `desert-camp-data.js`（纯数据）
+ `desert-camp-terrain.js`（台地整形）+ `tools/bake-desert-camp.mjs`（蓝图 → JSON）。

**锚点搜索**：照 `computeRuinedCitadelAnchor` 的粗筛+精检两级结构，
搜索窗 = 堡垒西缘 − 半宽 − 净距，向西最多 `MAX_GAP`。
⚠️ **粗筛必须用 `floor` 不是 `ceil`**（`ruined-citadel.js:305` 记的实测坑）；
⚠️ **网格必须向四周外扩 `gi` 格**（同上，否则窗边缘候选被静默误杀）。

**避让**：城市 / 大竞技场 / 围场 / 浅水高台 / 高台地带 / **废弃堡垒本身**。

**台地整形**：新增 `apply.js` 阶段 **2.46**（在 2.45 浅水高台之后、2.4 高台地带之前？）
—— ⚠️ **层序需重新定**：营地是「地基级」内容，与浅水高台同级。
锚点层已保证互不重叠 ⇒ 放在 **2.44**（浅水高台之前）或 **2.46**（之后）都可，
本设计取 **2.46**，理由：浅水高台的整形区半径 133 更大，先让它定型。

**建筑光栅化**：新增阶段 **2.96**（在 2.94 废弃堡垒之后、2.5 空中结构之前），
走既有 `rasterizeStructure` + `preloadStructures`。

**植被让路**：`inDesertCampFootprint` 判据接入阶段 2.7 撒布剔除 / 2.8 巨树 allowedAt / 阶段 3 植被。
⚠️ **逐格判占位，不是列级**（用户裁定：只在建筑真占那一格让位）。
⚠️ **空地与过渡带要按周边 biome 密度植树植草**（用户裁定：不能光秃秃）——
沙漠 biome 的植被是 `dead_bush` / `cactus`，按既有 `rollVegetation` 口径。

### 4.6 有意偏离上游

| 项 | 上游 | 本设计 | 理由 |
|---|---|---|---|
| 栅栏宽度 | 4/16（`[6,0,6]→[10,16,10]`） | 8/16（town 版 0.35~0.65） | cherry-pick 已验实现，视觉更结实 |
| 门 | 上下两半 + 6 种开合状态 | 单方块整门，4 向 | 本仓无方块状态机 |
| 台阶转角件 | `inner_left` 等 8 种 shape | 统一直台阶 | 同 pyramid/arena 裁定（90.1% 是 straight） |
| 活板门 | 上下 + 开合 4 态 | 贴底单态 | 同上 |
| 营火 | 点燃/熄灭 + 烟粒子 | 静态点燃态 | 本仓无粒子系统接入点 |
| **床颜色** | white / gray / red 分色 | 全映到既有红床 `bed_head`/`bed_tail` | 本仓床图是 Wiki 独立面图，与 entity 床图不同源（实测最佳区块差 156）；共 14 格在建筑内部 |
| **挂牌** | 独立牌面几何 | 映到 `vertical_pillar` | 1 格，新造几何不划算 |
| 建筑等级 | 1~5 级成长 | 固定取 1 级 | 缺口最小（实测等级高反而缺口涨） |
| `domum_ornamentum` | shingle/panel 专用几何 | 映射到既有台阶/半砖 | 只 66 格（0.6%），几何近似可接受 |

---

## 5. 测试策略

### Tier 1（必须 TDD：RED → GREEN → REFACTOR）

- `test-desert-camp-layout.js`：锚点确定性 / 11 座落位不重叠 / 最小间隔 ≥6 / 四角对称 / 灯塔居中
- `test-desert-camp-terrain.js`：削平后单一高度 / 向下填实无空洞 / 缓坡单调 / 圆外零改动
- `test-desert-camp-gen.js`：真实 Worker GEN 后 11 座都在 / 逐件方块数与产物一致
- `test-camp-textures.js`：29 张产物尺寸 / 均值 / 指纹（Node-only，烘焙核心）

### Tier 2（门禁断言，免 TDD）

- `check:data` 新增 `[沙漠兵营]` 环节：产物契约 + 指纹 + 双向钉住（`desert-camp-data.js` ↔ `camp-fingerprint.mjs`）
- `[沙漠兵营贴图]`：29 张尺寸 / 均值 / 源指纹
- 背包集合自动跟上（新方块进包，跑 `npm run icons`）
- `fingerprintOfPrefix` 覆盖新前缀（前 159 项不变）

### Tier 4（像素实测，不得宣称目视）

- `tests/desert-camp-visual.spec.mjs`：
  - **台地可辨识**：量 `chiseled_sandstone` 铺地区与周围 sand 的**纹理方差比**（不是均值差，§2.11）
  - **11 座上屏**：逐件取样区非空 + 轮廓高度符合
  - **夜里火把亮**：`emissive` 生效（藏掉同色宿主后取样）
  - ⚠️ **基线必须冻五个动态源**（玩家下落 / 海面 / 手臂 / 昼夜 / viewBob+stepLift）

### 负向验证（每条主判据都要真红）

注入缺陷后断言必须 FAIL，**用 `edit` 注入并读回确认落地**，还原用 `cp` 副本（不用 `git checkout`）。

### 门禁

- 每次改动：`npm run check`（5.4s）
- 纯函数/数据模型：`npm run test:unit`
- 消费本改动的 spec：`tests/desert-camp*.spec.mjs` + 共享装配段的邻居
- 碰热路径（mesher / materials / render-world）：`npm run bench -- --check`
- ⚠️ **不跑全套**（CLAUDE.md：只有用户要求 / 里程碑发版 / 改全局基础设施三种情形）

---

## 6. 交付顺序

| 期 | 内容 | 前置 |
|---|---|---|
| **P0（本轮）** | **贴图烘焙**：29 张入库 + 烘焙脚本 + 指纹 + `check:data` 环节 | 无 |
| P1 | 方块声明 ~50 项 + 4 样几何 cherry-pick + 6 样新几何 | P0 |
| P2 | 蓝图入库 + `bake-desert-camp.mjs`（8 件 → JSON）+ 替换表 | P1 |
| P3 | 锚点搜索 + 台地整形 + 布局（Tier 1 TDD） | P2 |
| P4 | GEN 接线（阶段 2.46 / 2.96）+ 植被让路 | P3 |
| P5 | 容量与 genP95 实测（cutout 峰值 / m3-fullscene 200MiB） | P4 |
| P6 | Tier 4 像素实测 + 负向验证 | P5 |

**执行方式**：新建分支 `feat/desert-camp`（**不用 git worktree**，用户裁定），
Native 内联执行（不派 subagent）。

---

## 7. 未核边界（引用本文数字时必须带上）

- **cutout 峰值与 genP95 未实测**：§2.13 是估算。P5 必须用真实 mesher + `structure-gen` 重测。
- **床/挂牌切面 UV 未验**：§4.1 说复用既有 bed 口径，但 `entity/bed/*.png` 是 64×64 整张床，
  与本仓 `assets/textures/bed/` 那 6 张的切法**是否一致未核**。P0 实施时必须先比对。
- **`chiseled_sandstone` 的纹理判别力未实测**：§2.11 只测了均值色距 9。
  「图案方差足够区分」是**推断**，P6 必须实测（可能需要改用 `cut_sandstone` 或加边缘 contrast）。
- **11 座布局是纸面验算**：§2.8 的尺寸算术成立，但**真实产物 bbox 含空气外延**，
  实际占地可能比地基 bbox 大 1~2 格 ⇒ P3 必须按产物重算。
- **阶段层序 2.46 / 2.96 是设计选择**：未在真实 GEN 里验过与既有 12 个阶段的交互。
- **床与挂牌映射是本轮新裁定**（§4.1）：实测推翻了「复用 entity 切面」的设想（最佳区块逐通道差 156）。
  若后续要求床分色，需重新立项（从 Wiki 取对应颜色的 6 面图，而不是从 entity 切）。
- **`RENAME` 是人工近似映射**（survey §9）：`grass_block → swamp_grass` 这类只是「本仓有语义接近的方块」。
- **占位块替换表是设计选择，不是上游事实**（§4.4）。
- **没有在浏览器里加载过营地**：本文全部是离线读字节 + Node 侧纯函数探针。

---

## 8. 可复现探针

本轮数字来自这些一次性探针（**未入库**，逻辑已在本文写明）：

| 探针 | 算什么 |
|---|---|
| 遍历 23 风格 military + 归并同义基名 | §2.1 的 8 类建筑 |
| `.blueprint` gunzip + NBT + 15 位解包 + 按格加权 | §2.2/2.3 五方案对比 |
| 占位格 6 邻居空气数统计 | §2.5 的暴露面数（sub 0.75~1.26 / solid 0.12~0.46） |
| 灯塔逐层平面打印 | §2.6 的基座剖面 |
| `computeRuinedCitadelAnchor` + 环形窗口扫描 | §2.7 的 8/8 seed 有解 |
| `blocks_models.json` parent 链 + multipart 变体解析 | §2.9 的 86/86 可补全 |
| 本仓贴图 sha256 / 均值对撞 | §2.9 的一致性表 |

**既有可复现命令**：`npm run survey:minecolonies`（survey 探针，口径见其 §9）。