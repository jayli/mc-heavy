# MineColonies 巨大建筑调研：还有哪些能迁进 mc-heavy

> **性质**：调研报告（只读勘察 + 离线数值探针，**未改动任何引擎代码 / 未烘焙任何产物**）
> **日期**：2026-12-03
> **上游**：`~/jaylli/minecolonies`（`ldtteam/minecolonies`，MC 1.20.1 Forge，**GPL-3.0，用户已裁定可任意使用**）
> **目的**：回答用户 2026-12-03 的「minecolonies 里还有哪些**巨大的建筑**可以迁移过来的」
> **首座已选定**：用户 2026-12-03 裁定先迁 **树篱迷宫**（`original/parks/hedgemaze`）——
> 逐座就绪度、缺口、选址实测与待裁决项见 **§11**（下一个任务的直接输入）
> **前置报告**：[`minecolonies-migration-survey.md`](minecolonies-migration-survey.md)（2026-11-28 全库普查 + 2026-12-02 按建筑复核）
> **姊妹报告**：[`valhelsia7-migration-survey.md`](valhelsia7-migration-survey.md)、[`desert-camp-implementation-report.md`](desert-camp-implementation-report.md)
> **可复现**：`npm run survey:minecolonies-big`（= [`tools/minecolonies-big-buildings-probe.mjs`](../tools/minecolonies-big-buildings-probe.mjs)，只读、不依赖 three/DOM）

---

## 0. 一句话结论

**全库最大的建筑是 `fortress/fundamentals/townhall5`（32×32 占地、47 格高、11723 干格），
但它仍比本仓最小的地标「妖巢」（8864 格）只大 32%，比巨型金字塔（16207 格）小 ——
MineColonies 没有「比现有地标更大」的建筑，它的价值是「同样量级、但形态完全不同的 82 种建筑」。**

按「干建筑体 ≥2500 格」筛出 **344 座 / 82 个建筑类型**。其中：

| 口径 | 零缺口 | 缺口 ≤300 格 |
|---|---:|---:|
| **当前主干**（189 方块） | 2 座 | **19 座** |
| **合并 `feat/desert-camp` 后**（240 方块） | **5 座** | **71 座** |

⇒ **最省的一步不是继续补方块，而是先把 `feat/desert-camp` 分支合并进主干** ——
它已声明的 51 个方块（石砖楼梯/半砖/墙、栅栏门、门、活板门、铁栏杆、壁火把、砂岩系）
直接把「可烘的大建筑」从 19 座抬到 71 座，**零新增美术、零新几何**。

**推荐的 13 座**（§2，14 行 —— townhall 三个等级）合计 **82658 干格**，合并分支后缺口并集只有 **46 种 / 1565 格**，
需要 **32 张母贴图（本仓已有 13、需新入库 19，其中床可复用既有红床 ⇒ 实际 18）+ 2 样新几何（玻璃板、铁链）**。

---

## 1. 口径：为什么必须重新定义「巨大」

前置报告 §4.4 用「非空气格数」排体量（p50 3135 / max 90112）。**这个口径在「巨大建筑」这个问题上会给出错误答案**，本轮实测 three 处：

### 1.1 水会把船撑成「最大建筑」

| 蓝图 | 非空气格 | 其中水 | 干建筑体 |
|---|---:|---:|---:|
| `caledonia/decorations/supplies/ship` | 6821 | **4820（71%）** | **1145** |
| `original/decorations/ships/big_sunk_ship` | 20706 | 6291（30%）+ 占位 12939（62%） | **1325** |
| `spacewars/decorations/supplies/ship` | 3045 | 1713（56%） | **1304** |

⇒ 按非空格排，`big_sunk_ship` 会排到全库第 7；按干体它只有 1325 格，**比一座住宅还小**。
船类蓝图的容器是「一整片海」，船体本身很小。

### 1.2 占位块会把矿场竖井撑成「最大建筑」

`shire/infrastructure/mineshafts/mediumquarryshaft1` 非空 54632 格（全库第一），
其中 **79% 是 `structurize:blocksubstitution`** —— 那是「用建筑配置选的材料填充」的空洞标记，
最终材料**不在仓库里**。它是一个 30×42 占地、63 格深的**竖井外壳**，不是建筑。

### 1.3 本报告的「干建筑体」定义

```
dry = 非空气格 − 水/岩浆 − structurize 占位 − domum_ornamentum − minecolonies/multipiston − 无玩法装饰
```

「无玩法装饰」= 牌 / 旗帜 / 地毯 / 蜡烛 / 花盆 / 红石 / 头颅 / 功能性工作方块（漏斗/发射器/唱片机…），
判据与 `bake-mystical-site.mjs` 的 `DROP` 同思路（本仓无对应玩法概念）。
**domum 也扣掉**是因为它的 `shingle`/`panel` 几何本仓没有（前置报告 §4.1 的第 ③ 档），
要它就得先做一套新几何系统 —— 那是另一个 Epic。

### 1.4 与本仓既有地标的量级对照（全部读 `*.meta.json`）

| 本仓地标 | 占地×高 | 产物格数 |
|---|---|---:|
| 丛林要塞 | 159×155×33 | 81238 |
| 废弃堡垒（末日地堡） | 107×110×63 | 288744 |
| 灾变竞技场 | 85×85×80 | 115381 |
| 巨型金字塔 | 49×49×24 | 16207 |
| **妖巢（Wilden Den）** | 38×40×25 | **8864** |
| 神秘祭坛 | 16×16×7 | 499 |

| MineColonies 干体档位 | 座数 |
|---|---:|
| ≥16207（≥巨型金字塔） | **0** |
| ≥8864（≥妖巢） | **16** |
| ≥4000 | 124 |
| ≥2500（本报告候选池） | **344**（82 个建筑类型） |

⇒ **「巨大」在本仓语境下的诚实说法是「与妖巢同量级」**。最大的 townhall5 高 47 格，
比妖巢（25 格高）高一倍，但占地只有 32×32（妖巢 38×40）。

---

## 2. 推荐清单：13 座 / 14 行（合计 82658 干格）

选法：干体 ≥2500 ∧（合并 camp 后缺口 ≤300 格 ∨ 材料写死），再按「形态互补 + 逐层剖面确认真有建筑」收敛。
**缺口两列的口径**：`主干` = 当前 `blocks-data.js` **189** 项；`合并后` = main ∪ `feat/desert-camp`（**240** 项）。
两者都已剥 `native_` 前缀、计入语义等价（`spruce_log → native_log_spruce` 等）、扣除无玩法装饰。

| 建筑（上游路径） | 占地×高 | 干格 | 占位% | 主干缺口 | 合并后缺口 |
|---|---|---:|---:|---|---|
| `fortress/fundamentals/townhall5` | 32×32×**47** | **11723** | 0% | 46种/3011格 | 32种/428格 |
| `fortress/fundamentals/townhall4` | 32×32×28 | **10150** | 0% | 25种/2450格 | **15种/152格** |
| `fortress/fundamentals/townhall3` | 32×32×23 | 7702 | 0% | 12种/1603格 | **5种/28格** |
| `spacewars/education/university3` | 39×39×38 | 9027 | 18% | 19种/4872格 | 7种/214格 |
| `spacewars/education/university2` | 39×39×30 | 8148 | 19% | 14种/4016格 | **6种/106格** |
| `spacewars/education/university1` | 39×39×12 | 4253 | 64% | 3种/137格 | **0种/0格** |
| `cavern/infrastructure/megahalls/herderhallsand` | 43×28×15 | 5601 | 20% | 10种/549格 | 6种/271格 |
| `cavern/infrastructure/megahalls/militaryhall` | 41×28×15 | 5155 | 24% | 11种/626格 | 6种/172格 |
| `cavern/infrastructure/megahalls/forestryhallsandstone` | 41×28×15 | 2752 | 27% | 3种/34格 | **2种/32格** |
| `original/infrastructure/parks/hedgemaze` | **53×53**×11 | 4819 | 0% | 2种/101格 | **1种/37格** |
| `fortress/military/barracks4` | **48×16**×19 | 4243 | 19% | 10种/812格 | 5种/46格 |
| `fortress/military/barracks2` | 48×16×13 | 2664 | 25% | 4种/353格 | **0种/0格** |
| `fortress/fundamentals/althospital2` | 32×32×13 | 2519 | 0% | 6种/159格 | **2种/11格** |
| `truedwarven/craftsmanship/storage/warehouse4` | 32×32×16 | 3902 | 62% | 5种/1092格 | **1种/68格** |

（14 行 —— `townhall3/4/5` 是同一建筑的三个等级，可按需只取一级。）

### 2.1 逐座形态（全部用 `--ascii` 逐层剖面实测确认，不是空壳）

- **`fortress/townhall3/4/5` —— 石砖市政厅，三级递进**（下列逐层数字取 **townhall4**）。
  y=0 是 32×32 满铺石砖地基（1024 格），y=1~8 一层（回廊 + 楼梯），y=9~10 楼板（1020/1018 格），
  y=11~18 二层，y=19 是 661 格的挑空大厅（`white_wool` 183 格做屋顶衬里），
  y=20~26 塔身（y=21 实测 `iron_bars` 80 + `stone_brick_wall` 64 做雉堞）。
  **townhall3 只到 y=22**（y=19 是 403 格、y=20 是 105 格、y=22 仅 2 格）；
  **townhall5 多出 y=27~46 的 20 层尖塔**（`domum:shingle` 屋顶瓦 82 格/层递减）——
  那 777 格 domum 是它 47 格高的来源，**扣掉后仍有 11723 干格**。
  ⚠️ 三级的容器都是 32×47×32（上游按最高等级留容器），**内容 bbox 分别是 23/28/47 格高**。
- **`spacewars/university1/2/3` —— 砂岩学院，39×39 占地**（逐层数字取 **university2**）。
  y=0 满铺 1521 格（砂岩 1083 + 占位 429），y=1~4 是四塔基座（每层 365 格占位块 = 塔芯），
  y=5 楼板 1509 格（砂岩 1316），y=6~15 主体（`smooth_sandstone` + `smooth_sandstone_stairs` 大量），
  y=16~29 中央塔（每层 20~40 格）。**university1 只到 y=12（12 格高）**，是三级里最矮的。
- **`cavern/megahalls/*` —— 23 个文件（22 座大厅 + 1 个入口件），同一 41×28 占地模板**。
  `militaryhall` y=4 剖面实测：外圈 43×28 石墙、内部十字走廊、中央 9×9 议事台、
  四角 4×4 侧室，y=14 是 1204 格整体顶板。**这是「地下大厅」形态**，
  与本仓任何既有结构都不同（本仓没有大跨度室内空间）。
  22 座里 21 座干体 ≥2700，合计 90014 干格（含 812 格的 `townhallentrance` 入口件）
  —— **一族一次接线可以铺 21 座**。
- **`original/parks/hedgemaze` —— 53×53 树篱迷宫**。
  y=0 是 2207 格草地方 + 501 格云杉原木边界，y=1~3 是 501 格/层的橡树叶墙（迷宫壁），
  y=3 剖面实测是**完整的同心环形迷宫**（中心 5×5 庭院 + 四层环廊 + 四角树丛）。
  **占地 2809 格是全库最大**，且**合并 camp 后只缺 `acacia_fence` 37 格**。
- **`fortress/military/barracks2/4` —— 48×16 长条兵营**。
  y=5 剖面实测：左右两个对称营房（各含四个小间 + 中央走廊），中间 4 格宽通道，
  通道内有 5 格 `minecolonies:colonybuilding` 逻辑锚点（丢弃）。
  **48 格长边是本库最长的单体建筑边**（本仓最长的建筑边是妖巢 40）。
- **`truedwarven/warehouse4` —— 32×32 矮仓库**，62% 占位块（矮墙族），
  合并 camp 后**只缺 `soul_lantern` 68 格**。

### 2.2 缺口并集：46 种 / 1565 格（合并 camp 后）

| 族 | 种数 | 格数 | 明细 |
|---|---:|---:|---|
| 玻璃板 | 5 | 382 | `white_stained:182` `red_stained:88` `yellow_stained:64` `glass:44` `light_blue_stained:4` |
| 灯 | 3 | 272 | `lantern:196` `soul_lantern:68` `sea_lantern:8` |
| 楼梯 | 7 | 220 | `brick:79` `spruce:60` `birch:44` `quartz:19` `granite:8` `purpur:6` `jungle:4` |
| 栅栏 | 3 | 169 | `spruce:120` `acacia:37` `birch:12` |
| 半砖 | 6 | 146 | `polished_diorite:56` `cobblestone:33` `spruce:24` `brick:22` `quartz:8` `smooth_stone:3` |
| 铁链 | 1 | 79 | `chain:79` |
| 床 | 5 | 50 | `red:30` `white:14` `blue/purple/pink:各2` |
| 门 | 2 | 48 | `dark_oak:32` `iron:16` |
| 陶瓦 | 1 | 44 | `red_terracotta:44` |
| 活板门 | 4 | 39 | `jungle:16` `spruce:11` `dark_oak:10` `iron:2` |
| 羊毛 | 2 | 27 | `gray:24` `yellow:3` |
| 安山岩 | 1 | 25 | `andesite:25` |
| 墙 | 1 | 24 | `andesite_wall:24` |
| 发光块 | 1 | 16 | `shroomlight:16` |
| 栅栏门 | 1 | 12 | `spruce_fence_gate:12` |
| 其他 | 3 | 12 | `dark_oak_leaves:8` `chiseled_quartz_block:2` `red_stained_glass:2` |

### 2.3 几何成本：只有 2 样真新几何

对照 `src/mesh/mesher.js` 的 `TEMPLATES`（主干 18 样）与 `feat/desert-camp` 的 28 样：

| 需要的族 | 几何现状 |
|---|---|
| 楼梯 / 半砖 | `planks_step` / `cobblestone_step` / `half_block` **已有**，新材质 = 加一行 + 一张贴图 |
| 墙 / 栅栏 / 铁栏杆 / 门 / 活板门 / 火把 | camp 分支的 `wall` / `fence` / `bars` / `door` / `trapdoor` / `torch` **已有** |
| 栅栏门 | camp 用 `geometry:"fence"` 近似（`oak_fence_gate` 实测声明），**沿用即可** |
| 床 | `bed_head` / `bed_tail` **已有**（三色床全映既有红床，同 camp 的 §4.6 裁定） |
| 灯（lantern/soul_lantern） | `hanging_lamp` **已有**，可复用几何 + 换贴图 |
| 陶瓦 / 羊毛 / 安山岩 / 石英 / 彩色玻璃 / 发光块 | `box`，**零新几何** |
| **玻璃板** | ☠️ **两个分支都没有** —— 需新几何（薄片 + 连接位，可照 `fence` 手法） |
| **铁链** | ☠️ **两个分支都没有** —— 需新几何（细柱，可照 `torch` 手法） |

### 2.4 贴图成本：32 张母贴图，19 张需新入库（床可复用 ⇒ 实际 18）

楼梯/半砖/墙/栅栏复用母材质贴图（同 camp 的做法）。32 张里 **13 张本仓已有**
（`acacia_planks` / `andesite`(=`stone_andesite`) / `birch_planks`(=`native_planks_birch`) /
`bricks` / `cobblestone` / `dark_oak_planks`(=`dark_planks`) / `glass` / `granite`(=`polished_granite`) /
`polished_diorite` / `purpur_block` / `quartz_block_side`(=`block_of_quartz`) /
`smooth_stone` / `spruce_planks`(=`native_planks_spruce`)）。

**19 张需从 `~/jaylli/mc/minecraft-assets-1/data/1.20.2/blocks/` 入库**（逐张核对存在性）：
`chain` `chiseled_quartz_block` `dark_oak_door` `dark_oak_leaves` `gray_wool` `iron_block`
`iron_door` `jungle_planks` `lantern` `light_blue_stained_glass` `red_stained_glass` `red_terracotta`
`sea_lantern` `shroomlight` `soul_lantern` `white_stained_glass` `yellow_stained_glass` `yellow_wool`
（**18 张，上游全部存在**），外加床（上游在 `entity/bed/{red,white,blue,purple,pink}.png`，
本仓 `assets/textures/bed/` 已有 6 张 Wiki 面图，**按 camp 的裁定五色床全映既有红床即可，零新贴图**）。

⚠️ **烘焙 = 数据格式转换，不产生新美术资源**。这里的「入库」是把上游原版 16×16 PNG 复制进
`assets/textures/` 并重跑 `npm run atlas` + `npm run icons`，与 `bake-camp-textures.mjs` 同手法。

---

## 3. 不合并分支也能立刻烘的：19 座 / 17 行（主干口径缺口 ≤300 格）

（`hedgemaze` 与 `workshopfields` 各有两个同物文件，各合为一行。）

| 建筑 | 占地×高 | 干格 | 占位% | 缺口 |
|---|---|---:|---:|---|
| `original/parks/hedgemaze`（`birch/` 同物） | 53×53×11 | 4819 | 0% | `stone_brick_stairs:64` `acacia_fence:37` |
| `spacewars/education/university1` | 39×39×12 | 4253 | 64% | `wall_torch:84` `sandstone_wall:52` `campfire:1` |
| `cavern/megahalls/scorchedhall` | 41×28×15 | 3842 | 26% | 7种/250格（深板岩楼梯/墙 + 下界砖栅栏） |
| `cavern/military/megahall/barracks2` | 41×26×14 | 2924 | 69% | 9种/257格 |
| `cavern/military/megahall/barracks1` | 41×26×14 | 2897 | 69% | 8种/237格 |
| `fortress/education/altuniversity2` | 32×32×14 | 2883 | 76% | 12种/265格 |
| `cavern/megahalls/forestryhallstone` | 41×28×15 | 2848 | 27% | 6种/232格 |
| `jungle/craftsmanship/luxury/dyer1` | 28×24×21 | 2809 | 41% | 9种/298格（丛林木族） |
| `cavern/player_spaces/workshopfields`（`fields/` 同物） | 36×42×6 | 2768 | 35% | `lantern:20` `wall_torch:8` |
| `cavern/megahalls/forestryhalldeepslate` | 41×28×15 | 2752 | 27% | 4种/136格 |
| **`cavern/megahalls/forestryhallsandstone`** | 41×28×15 | 2752 | 27% | **`lantern:16` `chain:16` `wall_torch:2`** |
| **`cavern/player_spaces/workshopdiorite`** | 36×42×6 | 2752 | 35% | **0种/0格** |
| **`cavern/player_spaces/workshopoak`** | 36×42×6 | 2752 | 35% | **0种/0格** |
| `cavern/megahalls/forestryhallbeigestone` | 41×28×15 | 2744 | 27% | 5种/130格 |
| `truedwarven/warehouse1` | 32×32×11 | 2656 | 73% | 3种/202格 |
| `spacewars/warehouse3` | 23×21×16 | 2568 | 31% | 14种/251格 |
| `fortress/fundamentals/althospital2` | 32×32×13 | 2519 | 0% | 6种/159格 |

⚠️ **两座零缺口的 `workshop*` 是 6 格高的作坊平台**（`--ascii` 实测：36×42 外框 + 内部柱列 + 中央空场），
**不是「大建筑」**，但是**转换器正确性的最廉价验证集**（同前置报告 §4.3 对 58 个零缺口文件的定位）。

---

## 4. 材料写死档：13 座 / 12 行（占位 <3%，不需要「风格调色板」这个设计决策）

占位块的最终材料由上游建筑配置决定、**不在仓库里** ⇒ 迁它必须先做「该填什么」的设计裁定
（camp 分支的 `CAMP_SUBSTITUTION` 就是这么一份裁定）。**占位 <3% 的建筑绕开了这个决策**：

| 建筑 | 干格 | 占位% | domum% | 合并后缺口 |
|---|---:|---:|---:|---|
| `fortress/fundamentals/townhall5` | 11723 | 0% | 6% | 32种/428格 |
| `fortress/fundamentals/townhall4` | 10150 | 0% | 0% | 15种/152格 |
| `spacewars/mystic/enchanter5` | 8284 | 0% | 1% | ☠️ 10种/**8119格** |
| `fortress/fundamentals/townhall3` | 7702 | 0% | 0% | 5种/28格 |
| `fortress/fundamentals/althospital5` | 6516 | 0% | 1% | ☠️ 21种/**2705格** |
| `fortress/fundamentals/althospital4` | 5804 | 0% | 1% | ☠️ 19种/2453格 |
| `original/parks/hedgemaze`（`birch/` 同物） | 4819 | 0% | 0% | 1种/37格 |
| `fortress/fundamentals/althospital3` | 3832 | 0% | 0% | 13种/1099格 |
| `fortress/fundamentals/tavern3` | 2781 | 0% | 16% | 31种/1002格 |
| `spacewars/mineshafts/mediumquarry1` | 2564 | 2% | 5% | **0种/0格** |
| `fortress/fundamentals/tavern2` | 2556 | 0% | 14% | 20种/522格 |
| `fortress/fundamentals/althospital2` | 2519 | 0% | 6% | 2种/11格 |

☠️ **三座「材料写死但缺口巨大」的反直觉案例**（这是本节最有价值的实测）：

- `spacewars/mystic/enchanter5`（8284 干格、占位 0%）：缺口 **8119 格 = 干体的 98%**，
  因为它是 **`black_concrete` 6116 + `light_gray_concrete` 942 + `red_stained_glass` 578** 堆出来的
  —— spacewars 是科幻风格，整栋楼用混凝土与彩色玻璃。**「材料写死」≠「材料我们有」**。
- `fortress/althospital5/4`（6516 / 5804 干格）：缺口主体是 **`white_concrete` 1777 格**
  + `white_stained_glass_pane` 277 —— 医院是白色混凝土建筑。
- ⇒ **`fortress` 风格的「材料写死」只对石砖系成立**（townhall / barracks / tavern），
  它的医院与 spacewars 的附魔塔都是混凝土系。**前置报告 §修正2 的「fortress 是唯一材料写死风格」
  在「建筑类型」这个粒度上不成立**，必须逐座看缺口格数而不是只看占位%。

---

## 5. 原版 `.nbt` 结构：326 个里最大的三座

`data/minecolonies/structures/` 是 vanilla structure 格式（比 `.blueprint` 更好解，pos 是显式三元组）。
**干体最大的三座**：

| 结构 | 占地×高 | 干格 | 占位% | 合并后缺口 |
|---|---|---:|---:|---|
| **`camps/big_amazon_pyramid`** | 35×35×23 | **6766** | **0%** | 7种/1466格 |
| `ships/large_pirate_ship` | 17×45×48 | 2006 | 68% | 19种/890格 |
| `camps/large_barbarian_camp` | 29×23×20 | 1495 | 31% | 6种/370格 |

**`big_amazon_pyramid` 是 .nbt 里唯一「材料写死的大建筑」**（占位 0%、domum 0%）：
逐层剖面实测 y=0 是 1216 格苔石砖/石砖地基（含 155 格红石线 + 36 格中继器 = 原版陷阱机关），
y=1 是 1197 格实心层（`green_terracotta` 91 格做装饰带），y=2~22 是逐级收缩的金字塔身
（四角 5×5 塔 + 中央阶梯），y=19 有 1 个 `spawner`。
缺口主体：`jungle_fence:439` `mossy_stone_brick_stairs:330` `green_terracotta:243`
`mossy_stone_brick_slab:228` `orange_terracotta:113` `red_terracotta:92` `yellow_terracotta:21`。

⚠️ **它与本仓「巨型金字塔」（49×49×24、16207 格）形态重叠**（都是阶梯金字塔），
且干体只有它的 42% ⇒ **迁移价值低于 §2 的 13 座**，除非用户想要「丛林苔石版金字塔」这个变体。

⚠️ **`ships/large_pirate_ship` 的 48 格高是桅杆**，船体干格只有 2006 ——
本仓已有「中世纪船」（37×11×37、1263 格 × 4 朝向），**这艘是它的 1.59 倍，形态互补但缺口 19 种**。

---

## 6. 族解锁曲线（merged 口径，344 座候选，贪心）

| 累计补的族 | 可烘座数 | 累计干格 |
|---|---:|---:|
| 灯 | 9 | 28334 |
| +半砖 | 13 | 41525 |
| +玻璃板 | 17 | 51730 |
| +铁链 | 20 | 66662 |
| +楼梯 | 24 | 77355 |
| **+栅栏** | **38** | **131329** |
| +床 | 48 | 169201 |
| +栅栏门 | 56 | 202327 |
| +墙 | 64 | 230544 |
| +安山岩 | 69 | 253159 |
| +原木 | 75 | 275983 |
| +活板门 | 81 | 294006 |

**族频次**（344 座里出现次数）：楼梯 289 / 半砖 269 / 灯 243 / 玻璃板 197 / 栅栏 194 /
活板门 160 / 门 136 / 床 127 / 原木 124 / 墙 109 / 安山岩 103 / 树叶 90 / 铁链 89。

⇒ **「灯 + 玻璃板 + 铁链」三族是最高杠杆的下一步**（灯 243 座、玻璃板 197 座、铁链 89 座），
其中**玻璃板与铁链是唯二需要新几何的**。补这三族后可烘 20 座 / 66662 干格。

---

## 7. 与既有硬约束的冲突（沿用前置报告 §6，本轮无新增实测）

⚠️ **本轮是纯离线数据勘察，没有在游戏里加载过任何蓝图** ⇒ 下列风险全部**未实测**：

| 约束 | 风险 | 已知参照 |
|---|---|---|
| `genP95 < 8ms`（含结构档 10ms） | 单体比 `ruined_citadel`(288744) 小一个量级，但**数量**是风险 | camp 分支实测：11 座 / 10913 格，`structure-gen` 通过，营地中心 column apply 中位 1.69ms |
| cutout 容量（`active=550`，2.20M） | §2 的楼梯/半砖/栅栏/玻璃板/活板门**全部非 box ⇒ 必须 `opaque:false` 走 cutout** | camp 分支实测 cutout reserved 增量 59555（2.71%），既有峰值 38.3% ⇒ 约 41% |
| `gpuVertexBytes < 200 MiB` | 余量仅 6.17 MiB | camp 分支实测 193.83 MiB |
| `apply.js` 阶段层序 | 新建筑插 **2.6x**（2 JSON 结构后、2.7 撒布前） | 前置报告 §6.C |
| `fingerprintOfPrefix` | 加方块改 `BLOCKS.length` ⇒ 必须确认前缀指纹覆盖 | camp 分支实测 `fingerprintOfPrefix(159)` 仍 `16d99151` |
| 新地标必须配瞬移按钮 | 用户 2026-12-02 裁定（见 `new-landmark-needs-own-anchor-and-teleport-button` 记忆） | 神秘祭坛 Epic |

⚠️ **`docs/m3-baseline.{md,json}` 是冻结基线** —— 本轮未跑 bench，未触碰它。

---

## 8. 方法论：本轮修掉的三个测量错误（探针文件头已钉住）

这三条都属「数值判据全绿而结论是错的」，**引用本报告数字前必须先确认探针没退回旧写法**：

### 8.1 NBT tag 7/11 漏推进游标 ⇒ 1231 个文件静默返回空

第一版探针的 `case 7` 写成 `p += 4`（漏 `+ n`）、`case 11` 的循环里漏 `p += 4`。
后果：解析在第一个 `blocks` 数组处提前结束，`size_x === undefined`、体量榜全是 0 格。
**9515 个文件里 1231 个中招**（其余文件的 `blocks` 恰好在根复合标签末尾，读不读尽都一样）。
自证判据：`consumed === total` + `ceil(vol/2) === ints`。
⇒ 修好后 **9515/9515 全部读尽、零解析失败**。

### 8.2 palette 同名多条目 ⇒ 缺口被低估三个数量级

`minecraft:stone_brick_stairs` 在 `townhall3` 的 palette 里有 **35 个条目**（不同 `facing`/`half`/`shape`），
合计 **1338 格**。按 Name 做 `map.set(name, count)` 会**只留最后一个条目的格数（1 格）**。
第一版据此得出「townhall3 只缺 131 格」，**真实是 1603 格**（12 倍）。
⇒ 必须 `map.set(name, (map.get(name) || 0) + c)`。

### 8.3 `content` 含水 ⇒ 船类排到建筑榜前列

见 §1.1。`big_sunk_ship` 按非空格是全库第 7（20706 格），按干体只有 1325 格。
⇒ 体量榜必须用 `dry`，且**水/占位/domum/colony/装饰五项分别列出**，让读者能自己判断口径。

### 8.4 方块名正则漏大写 ⇒ 方块数低估 2

探针用 `"name":"([a-z0-9_]+)"` 取方块名，而 `handrailA` / `handrailB` 两项**带大写字母**
⇒ 主干被读成 **187**（真实 `BLOCKS.length = 189`）、camp 212→210、town 179→177、merged 240→238。
已改成 `[A-Za-z0-9_]`。**对缺口结论无影响**（那两项不是原版方块名），但方块数本身错了。
⇒ **`BLOCKS.length` 是唯一权威，正则只是它的近似**；引用方块数时要 `import { BLOCKS }` 核对。

### 8.5 已验证 / 未验证

- **已验证**：13 座推荐全部用 `--ascii` 逐层剖面打印确认**真有建筑**（地基/楼板/墙体/楼梯/塔身俱全），
  不是前置报告 §修正2 警告的「占位块 100% 的空壳」。
- **已验证**：32 张母贴图在上游 `1.20.2/blocks/` 的存在性逐张核对（床在 `entity/bed/`）。
- **已验证**：`feat/desert-camp` 的 51 个新增方块与 9 样新几何逐个读声明确认（不是猜的）。
- **未验证**：**没有在游戏里加载过任何蓝图**，`genP95` / cutout 峰值 / 像素观感全部未实测。
- **未验证**：`RENAME` 与 `EQ` 是人工核对的**语义近似**，不是形式化等价 ——
  实测 `native_planks_spruce` 与上游 `spruce_planks.png` 的 sha256 **不同**（程序化重着色产物），
  「本仓有语义对应方块」不等于「贴图一致」。

---

## 9. 建议的下一步（用户 2026-12-03 已选定：先迁树篱迷宫）

☑️ **用户裁定：首座迁 `original/infrastructure/parks/hedgemaze`**。
逐座落地口径、缺口、选址实测与风险见 **§11 树篱迷宫移植就绪度**（本轮新增）。

其余候选的优先级（待后续 Epic）：

1. **合并 `feat/desert-camp`**（33 提交 / 138 文件，报告已在 main，实现代码未合并）——
   零新增成本把可烘大建筑从 19 座抬到 71 座。**对树篱迷宫不是前置**（它只需 2 个新方块）。
2. **补「灯 + 玻璃板 + 铁链」三族**（2 样新几何 + 约 8 张贴图）⇒ 20 座 / 66662 干格可烘。
3. **`fortress/fundamentals/townhall3`**（7702 干格、占位 0%、合并后只缺 5 种 28 格）。
4. **cavern 石构大厅族**（22 座同模板 + 1 入口件）适合做「地下大厅」这个本仓完全缺失的形态，
   但需要先裁定占位块材料（20~29%）。

⚠️ 按用户 2026-12-02 裁定：新地标**不改 City 布局**、另立锚点、**交付清单默认含设置面板瞬移按钮**。

---

## 10. 复现命令

```bash
npm run survey:minecolonies-big                       # 体量榜 + 材料写死档 + cavern 族 + .nbt 榜 + 族曲线
node tools/minecolonies-big-buildings-probe.mjs --json # 机器可读（含逐座三口径缺口）
node tools/minecolonies-big-buildings-probe.mjs --gap fortress/fundamentals/townhall3.blueprint
node tools/minecolonies-big-buildings-probe.mjs --ascii original/infrastructure/parks/hedgemaze.blueprint 3
```

**分支口径的开启方式**：探针会读 `/tmp/bd-desert-camp.js` 与 `/tmp/bd-town.js`（若存在），
它们由 `git show <branch>:src/voxel/blocks-data.js > /tmp/bd-<name>.js` 生成。
不存在时只输出 `main` 口径 —— **这是有意的**：探针不依赖仓库外的分支状态，
报告里的 `merged` 列必须在生成过这两个文件后复现。

**许可**：GPLv3（用户 2026-11-28 裁定可任意使用）。落地时烘焙产物同样 GPLv3，
脚本与伴随指纹注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。

---

## 11. 树篱迷宫移植就绪度（用户 2026-12-03 选定的首座）

> **本节是下一个任务的直接输入**。全部数字本轮实测，未写任何引擎代码 / 未烘焙任何产物。
> 上游文件：`src/main/resources/blueprints/minecolonies/original/infrastructure/parks/hedgemaze.blueprint`（2931 字节）

### 11.1 来源核实（确认是 MineColonies 本仓，非第三方模组）

| 项 | 实测 |
|---|---|
| 两个风格包里的副本 | `original/infrastructure/parks/` 与 `birch/decorations/parks/` **sha256 完全相同**（`8dae5c472374…`）⇒ **同一座迷宫，不是两座** |
| 蓝图内部自证 | `name:"hedgemaze"`、`mcversion:3465`（MC 1.20.1）、**`required_mods: []` 空数组** |
| 非原版依赖 | palette 里只有 **1 格 `structurize:blocksubstitution`**（ldtteam 自家前置库） |
| `optional_data` | 只有 `structurize.primary_offset = {x:26, y:0, z:26}`（正好是 53×53 的中心） |
| 玩法语义 | `src/main/java` grep `parks` / `hedgemaze` **零命中** ⇒ 不是殖民地建筑（无 hut 逻辑 / 无工人 AI），纯装饰件 |
| 许可 | 仓库根 `LICENSE` = GPLv3；`blueprints/` 目录下**无任何独立 LICENSE 或第三方署名** |

**git 历史（仓内可追到 2019 年）**：

| 时间 | 提交 | 路径 |
|---|---|---|
| 2019-01-20 | `427b51d` Raycoms「Schematics (#3284)」 | 首次入库 `assets/minecolonies/schematics/Parks/HedgeMaze.nbt` |
| 2019-03-24 | `1530401` | 转 `.blueprint` + 重排 decorations |
| 2022-08-22 | `a4f49a5` | 迁到 `blueprints/minecolonies/…/parks/` |
| 2025-11-16 | `548cd06`「Update schematics to 1.20.1」 | 升到 1.20.1（那次共动 5987 个蓝图） |

⚠️ **未核实**：仓库只记录提交者（Raycoms，MineColonies 维护者），
没有记录「谁在游戏里搭的这座迷宫」—— 可能有外部投稿者，但仓内无署名可查。

### 11.2 形态：逐层剖面实测（`--ascii` 可复现）

容器 **53×11×53**，内容 bbox 同容器，非空 4850 格，干建筑体 **4819**。
**逐列最低非空 y 恒 0（2809 列全部）** ⇒ 照既有烘焙口径 `ny = y − minY + 1` 得 **`FLOOR_ROW = 1`**、`HEIGHT = 11`。

| 层 | 非空 | 构成 |
|---|---:|---|
| y=0 | **2809**（满铺） | `grass_block` 2207 + `spruce_log` **501**（迷宫壁木芯）+ `dirt` 65 + `polished_diorite` 25 + `stone_bricks` 8 + `cobblestone` 3 |
| y=1 | 606 | `oak_leaves` **501** + `stone_brick_stairs` 64 + `water` 16 + `polished_diorite` 13 + `acacia_fence` 8 + `spruce_log` 4 |
| y=2 | 542 | `oak_leaves` 501 + `spruce_leaves` 16 + `torch` 10 + `acacia_fence` 6 + … |
| y=3 | 614 | `oak_leaves` 501 + `spruce_leaves` 80 + `acacia_fence` 23 + … |
| y=4~10 | 46/84/20/84/20/4/21 | 四角云杉塔的叶冠（`spruce_leaves` + `spruce_log`） |

**四个结构要素**：

1. **迷宫本体 49×49**（x/z ∈ [2,50]），外套 2 格草地边框（容器 53×53）。
   **501 格 `spruce_log` 是壁的木芯（y=0），501 格/层 `oak_leaves` 是 y=1..3 的叶墙外皮**
   —— 实测 501/501 逐格一一对应。**墙总高 4 格**（木芯 1 + 叶 3）。
2. **中心喷泉**（x/z ∈ [24,28]，5×5 `polished_diorite` 底座）：
   y=1 是 3×3 水池 + 中心柱，y=2~4 是向上收束的水柱（`level` 9→9→1/0），y=4 顶 5 格水。
   **水柱悬在石柱上，不是自然水体**。
3. **四角云杉塔**（(4,4) / (48,4) / (4,48) / (48,48)）：基座 3 个 `cobblestone` + 1 个 `dirt`（上游不一致），
   9 格 `spruce_log` 柱（y=1..9）+ 叶冠 y=2..8 交替 4/20 格 + y=10 顶 5 格。
   ⚠️ **四角塔基材质不一致是上游数据原样**（3 cobblestone + 1 dirt），不是解析错。
4. **四角门柱 + 八个小水池**：37 格 `acacia_fence` **全在外边框**（x/z ∈ {0,1,2,50,51,52}），
   四角各 3 格高柱 + y=4 火把；**八个 3×3 小水池**在
   (11,3)/(41,3)/(3,11)/(49,11)/(3,41)/(49,41)/(11,49)/(41,49)
   （每处中心 1 格水 + 8 格 `stone_brick_stairs` 围边，底下是 `dirt` 3×3 + 中心 `stone_bricks`）
   —— 实测 `stone_bricks` 8 格正好是这八处的底心，`dirt` 65 格是它们的 3×3 底。

### 11.3 可玩性：BFS 实测全连通

判据与 `physics.js` 同源：**`PLAYER_HEIGHT = 1.8`** ⇒ 脚 y=1 时头 y=2.8，占 y=1/2 两格（y=3 不占）。
可走 = y=1 与 y=2 都属于 {air, torch, water, stairs, fence}。

| 项 | 实测 |
|---|---|
| 可走格总数 | **2275** |
| 从外侧 (11,1) BFS 可达 | **2267 = 99.6%** |
| 未可达 8 格 | 全是中心喷泉 y=1 的 3×3 水池内圈（被 `polished_diorite` 围住）⇒ **不是断路** |
| 中心喷泉外圈 | 可达（玩家能走到喷泉边） |
| 墙可翻越吗 | **不可** —— 墙 4 格高，`MAX_STEP = 1.0` 只能上 1 格 |

☠️ **入口不是 stairs！本轮先错后正的一条**：
我最初把 64 格 `stone_brick_stairs` 当成「8 处入口」—— **错了**。
逐格剖面实测：它们分布在 (11,3)/(41,3)/(3,11)/(49,11)/(3,41)/(49,41)/(11,49)/(41,49)
八处，每处 **8 格围成 3×3 的边、中心 1 格水** ⇒ **stairs 是小水池的围边，与入口无关**。

**真正的入口是叶墙圈上的开口**：叶墙最外圈在 x/z ∈ [2,50]，
实测 x=2 列上 y=1 为空气的 z 段是 **[2..9] [13..21] [26] [31..39] [43..50]**
⇒ **每边 5 处开口**（四边对称），其中 **[26] 是正中的 1 格宽入口**，另 4 处是 8~9 格宽的开口。
从 (1,26) → (2,26) → (3,26) 逐格可走（实测）。

⇒ **这是本仓第一个「可玩」的结构**（有入口、有通道、有中心目标），
而既有地标都是「看/打」型。Tier 4 像素判据之外应加一条 **BFS 连通率**判据。
⚠️ BFS 判据的起点要取**外侧草地**（如 (11,1) 本地 (-15,-25)），不能取 stairs 格 ——
后者在水池围边上，取它作起点会得出「可达 1 格」的假阴性（本轮真实踩过）。

### 11.4 方块映射：12 种目标，只需 **2 个新方块**

| 源方块 | 格数 | 目标 | 状态 |
|---|---:|---|---|
| `grass_block` | 2207 | `grass` | ✅ 已有 |
| `oak_leaves` | 1503 | `leaves` | ✅ 已有（`procedural/leaf_leaves`） |
| `spruce_log` | 537 | `native_log_spruce` | ✅ 已有 |
| `spruce_leaves` | 324 | `native_leaves_spruce_deep` | ✅ 已有（3 档色之一） |
| `dirt` | 65 | `dirt` | ✅ 已有 |
| **`stone_brick_stairs`** | **64** | **`stone_brick_step`（新）** | ☠️ 本仓无石砖台阶 |
| `polished_diorite` | 40 | `polished_diorite` | ✅ 已有 |
| **`acacia_fence`** | **37** | **`acacia_fence`（新）** | ☠️ 本仓只有 `dark_oak_fence` |
| `torch` | 31 | `native_torch` | ✅ 已有（**31/31 下方实心 ⇒ 全是地面火把，无壁挂**） |
| `water` | 29 | `water` | ✅ 已有 |
| `stone_bricks` | 8 | `stone_bricks` | ✅ 已有 |
| `cobblestone` | 3 | `cobblestone` | ✅ 已有 |
| `oak_wall_sign` | 1 | — | **丢弃**（无玩法挂牌，同祭坛口径） |
| `structurize:blocksubstitution` | 1 | — | **丢弃**（y=10 塔顶占位，不影响形态） |

**产物 4848 格 / 2809 列 / palette 12 种**。
`BLOCKS.length` **189 → 191**（末尾追加 2 项，`fingerprintOfPrefix(189) = bc34eb54` 必须不变）。

⚠️ **两个新方块都零新几何、零新贴图**：
- `stone_brick_step` → `geometry:"cobblestone_step"`（照 `end_stone_brick_step` 手法）+ 贴图指 `Stone_Bricks`（已有）
- `acacia_fence` → `geometry:"fence"`（照 `dark_oak_fence`）+ 贴图指 `Acacia_Planks`（已有）

### 11.5 ☠️ 三条载荷性陷阱（本座特有，照抄祭坛会错）

**① 台阶转角占 50%，不是全库的 9.9%**

实测 `shape` 分布：`straight` **32** / `outer_left` **30** / `outer_right` **2**（`half` 全 `bottom`）。
本仓 `STEP_BOXES` 只有 L 形直台阶 ⇒ **32 格（50%）转角会被近似成直台阶**。
中世纪船与巨型金字塔都做过这个取舍（那两座只有 8 格 / 少量转角），
**但这座是 50%** —— 转角落在**八个小水池的 3×3 围边四角**上（每处 4 角 × 8 处 = 32），
形态差异是「水池围边拐角缺了一块」。
⇒ **要么接受近似并写进「有意偏离」清单，要么新造转角几何**（后者属 Tier 1 新几何，成本上一档）。

**② 本地坐标对称，与祭坛相反**

53 是**奇数** ⇒ 中心 `floor((0+52)/2) = 26` ⇒ 本地 **x/z ∈ [−26, 26] 对称**。
祭坛是 16（偶数）⇒ `[−7, 8]` 不对称，它的文件头专门钉了这条。
**照抄祭坛的 `LOCAL_MIN=-7 / LOCAL_MAX=8` 写法会错**；这里 `HALF_X = HALF_Z = 26` 且 `±HALF` 就是精确窗口。

**③ 栅栏掩码分布与祭坛不同**

实测 37 格逐掩码（bit0=north bit1=east bit2=south bit3=west）：
`{0:10, 1:7, 2:4, 4:7, 5:1, 8:4, 15:4}` —— **有 4 格四向全连（mask 15）**，祭坛没有这一档。
只数「栅栏 37 格」是恒真判据（四朝向直杆方案也是 37 格）⇒ **必须逐掩码钉**。
台阶逐 orient：`{0:15, 1:17, 2:15, 3:17}`（`FACING_TO_ORIENT = {west:0, south:1, east:2, north:3}`）。

### 11.6 选址：8/8 seed 有解（锚定神秘祭坛西侧下一块森林）

**方案**（照祭坛 `mystical-site.js` 同构，参照物换成祭坛）：
纬度带取 `mysticalSite.wz ± 900`，x 上界 = `祭坛西缘 − 26 − CITY_TRANSITION_SIZE(32)`，
向西最多 2400 格；8 格粗筛 + 4-邻连通分量，只数 ≥100 粗筛格的斑块；
排序「最东缘降序 → |Δz| 升序 → z 升序」取第 1 块，落**质心**，逐格全检 53×53 全 FOREST + 干燥。

| seed | 祭坛锚点 | 迷宫锚点 | 东缘净距 | minH | maxH | span |
|---|---|---|---:|---:|---:|---:|
| 12345 | (-908, 222) | **(-1012, 221)** | 71 | 3 | 12 | 9 |
| 31337 | (-1049, 78) | **(-1154, 80)** | 72 | 3 | 12 | 9 |
| 777 | (-1278, 480) | **(-1382, 479)** | 71 | 3 | 12 | 9 |
| 2026 | (-1269, -141) | **(-1374, -141)** | 72 | 3 | 12 | 9 |
| 99999 | (-1227, -96) | **(-1331, -96)** | 71 | 3 | 12 | 9 |
| 424242 | (-1248, -135) | **(-1356, -127)** | 75 | 4 | 12 | 8 |
| 1 | (-1129, -2) | **(-1233, 0)** | 71 | 3 | 12 | 9 |
| 88888 | (-796, 333) | **(-900, 334)** | 71 | 3 | 12 | 9 |

**8/8 有解，质心直接合法（无需螺旋兜底）**；净距 71~75 ≫ 32；span **8~9**。
与其他地标的切比雪夫距离：丛林要塞 695~713、妖巢 690~1557、废弃堡垒 538~1172、
大竞技场 1607~2228、围场 1014~1648、浅水高台 1510~2085 ⇒ **全部远超各自 HALF 之和，零冲突**。

**搜索成本实测**：单候选 53×53 逐格全检（`getBiome` + `generateHeight`）= **0.203 ms**
（200 候选 40.6 ms）⇒ 占 `genP95` 8ms 门的 **2.5%**；粗筛后实际只检 1~3 个候选。

⚠️ **53×53 全 FOREST 的自然命中率只有 28~32%**（300 个 FOREST 粗筛点逐格全检实测）
⇒ 必须有斑块筛选 + 质心 + 螺旋兜底，不能「随机撒点试」。

### 11.7 ☠️ 最大的成本项：石墩比建筑本体还多（152%）

迷宫是**平面结构**（叶墙只 3 格高），而 FOREST 占地 span 8~9 ⇒ 按祭坛的「只填不挖」口径：

| 方案 | baseY | 填方 | 挖方 | 总改动 |
|---|---:|---:|---:|---:|
| **A 只填不挖**（祭坛/妖巢口径） | `maxNat+1 = 13` | **7387** | 0 | 7387 |
| B 削高填低到中位 | 10 | 3139 | 1370 | 4509 |
| C 削高填低到 p75 | 11 | — | — | 5360 |

（seed 12345 实测；31337 / 88888 分别 7288 / 7368，量级相同）

**对照既有地标**：祭坛 16×16 span 1~6 ⇒ 墩 402~501 格；丛林要塞墩 13601 + 裙边 2972。
**迷宫墩 7387 格 = 产物 4848 格的 152%**，GEN 写入总量 ≈ **12235 格**（分摊到最多 4 个 region）。

⇒ **观感后果**：迷宫会坐在一个最高 9 格的土台上，边缘是垂直土壁。
用户 2026-12-02 对祭坛的裁定是「地基填平逻辑类似妖巢」（= 方案 A），
**但那是 16×16 / span 1~6 的情形；这座 53×53 / span 8~9 是数量级不同的场景**。
⇒ **开工前必须让用户在三条里选一条**：
  (a) 照 A（土台迷宫，与祭坛一致，墩 7387）；
  (b) 走 B/C 削平（改动少 39%，但会挖掉自然地形 —— 浅水高台/CITY 有先例，妖巢/祭坛没有）；
  (c) 加裙边缓坡（照丛林要塞 `beard`/裙边，成本再上一档，但边缘不陡）。

### 11.8 容量与性能（离线估算，**未实测**）

| 项 | 估算 | 依据 |
|---|---|---|
| cutout 顶点 | **≈22148**（1827 格树叶的 5537 个暴露面 × 4） | 树叶 `opaque:true` ⇒ 同族相邻互剔；逐面扫描实测 |
| 占 cutout 余量 | **1.63%** | 容量 2.20M、既有峰值 38.3% ⇒ 余量约 1.357M |
| 跨 region 数 | 最多 **2×2 = 4** | 53 < `REGION_SIZE = 400` |
| 占地占单 region | **1.76%** | 2809 / 160000 列 |

⚠️ **这是离线粗算，不是 GPU 实测**。落地必须按真实 mesher 重测 cutout 峰值 + `genP95` + `gpuVertexBytes`。
⚠️ 树叶 1827 格 + 栅栏 37 + 台阶 64 + 火把 31 **全部非 box ⇒ 必须显式 `opaque:false`**（台阶/栅栏/火把），
树叶族沿用既有 `cutout + opaque:true`（镂空遮挡体，四项后果见 AGENTS.md）。

### 11.9 落地清单（照神秘祭坛 Epic 的同构，逐项已有先例）

| 项 | 参照 |
|---|---|
| 原件入库 `assets/hedge-maze/src/hedgemaze.blueprint` + README | `assets/mystical-site/src/` |
| `tools/hedge-maze-fingerprint.mjs`（映射表 + 冻结指标 + 输入指纹） | `tools/mystical-site-fingerprint.mjs` |
| `tools/bake-hedge-maze.mjs`（`--census` 只断言不写盘） | `tools/bake-mystical-site.mjs` |
| `src/gen/structures/hedge-maze-data.js`（纯数据，零 node 依赖） | `mystical-site-data.js` |
| `src/gen/structures/hedge-maze.js`（锚点纯函数） | `mystical-site.js` |
| `src/gen/structures/hedge-maze-terrain.js`（石墩 + 地表权威 + 植被管理区） | `mystical-site-terrain.js` |
| `apply.js` **新增阶段 2.98**（祭坛 2.97 之后、空中 2.5 与植被 3 之前） | 阶段 2.97 |
| 撒布候选层剔除 + 植被让路（`inHedgeMazeFootprint`） | `inMysticalSiteFootprint` |
| `structure-json.js` 的 `STRUCTURE_FILES` 从 `-data.js` 派生 | 同 |
| `check:data` 产物契约（指纹 + 逐掩码 + 逐 orient + 列数 + bbox） | `check-data.mjs` 神秘祭坛段 |
| 瞬移按钮（**位置待用户指定**） | `settings-panel.js` `_rowTeleport2` |
| `tools/test-tiers.mjs` 归档新 spec / 浏览器单测 | 同 |

**Tier 定档**：新方块声明 = Tier 2；烘焙器与锚点纯函数 = Tier 1（TDD）；
落地观感 = Tier 4 像素；**可玩性 BFS 连通率 = Tier 1**（纯函数，本座特有）。

☠️ **三条必须做负向验证**（注入后断言要真 FAIL，还原用 `cp` 副本不用 `git checkout`）：
① 栅栏只数格数不数掩码 ⇒ 四朝向直杆方案应被抓；
② `LOCAL_MIN/MAX` 用 ±25 ⇒ 漏最外一圈 **208 列**（51×51=2601 vs 53×53=2809）；
③ 阶段插到植被 3 之后 ⇒ 树穿迷宫叶墙。

### 11.10 未验证 / 待用户裁决

**未验证**（本轮纯离线）：
- 没在游戏里加载过这座迷宫 ⇒ `genP95` / cutout 峰值 / `gpuVertexBytes` / 像素观感全部未实测
- 台阶转角近似的观感差异未做像素对照
- 石墩土台的观感未做像素对照

**待用户裁决（开工前）**：
1. **地基方案 A/B/C**（§11.7）—— 墩 7387 格 = 产物 152%，这是本座最大的成本与观感变量
2. **台阶转角**：接受直台阶近似（32 格 / 50%）还是新造转角几何
3. **瞬移按钮位置**（祭坛那次用户指定「妖巢右侧」）
4. **选址参照物**：本节按「祭坛再向西一块森林」实测 8/8 有解；若用户要别的位置需重测
5. **`spruce_leaves` 取哪一档色**（本仓有 deep/warm/pale 三档，本节按 deep 算）