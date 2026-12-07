# 石砖角楼（MineColonies cornerguard）移植设计

> **日期**：2026-12-07
> **上游**：`~/jaylli/minecolonies`（`ldtteam/minecolonies`，MC 1.20.1 Forge，**GPL-3.0，用户已裁定可任意使用**）
> **上游路径**：`src/main/resources/blueprints/minecolonies/fortress/decorations/misc/cornerguard.blueprint`
> **贴图来源**：`~/jaylli/mc/minecraft-assets-1/data/1.20.2/blocks/`（PrismarineJS/minecraft-assets，MC 本体资产）
> **方案**：用户 2026-12-07 批准 **方案 A**（完整形态 + 4 个新方块 + 2 样新几何）
> **性质**：本文件是**实施后的设计记录**（代码先落地，文档追认），所有数字均为实测

---

## 0. 一句话结论

**恶地高山顶面中心立起一座 16×20×16 的石砖角楼（1691 格 / 256 列 / 20 种方块），
塔基坐在山顶平台最高处之上、露出的 2~4 层由逐列 `stone_bricks` 石墩补齐；
新增 7 个方块、3 样新几何（`wall` / `bars` / `door`）、6 张原版贴图。**

---

## 1. 目标 / 非目标 / 反目标

### 目标
1. 完整保留 cornerguard 的形态（**不简化**）：石砖塔身 + 铁栏杆雉堞 + 石砖墙垛口 + 内部梯子 + 火把。
2. 建筑体**整体置于山顶平台之上**；顶面有 1~3 格起伏，露出的部分**在建筑体下方补齐方块**（用户原话）。
3. 缺的方块从 `~/jaylli/mc/minecraft-assets-1` **真烘原版贴图**，不用近似方块顶替（台阶除外 —— 复用母材质）。
4. 配设置面板瞬移按钮，落点**在山顶平台上**（山爬不上去，落山脚玩家永远只能仰视）。

### 非目标
- **不做 `feat/desert-camp` 分支合并**（那是独立 Epic；它会让 51 个方块 / 9 样几何一起进来）。
- 不改 City 布局、不改 `MESA_*` 常量（`H=36` / `riser=3` / `RTOP=26` 是用户已裁定的观感）。
- 不做可爬性（`riser=3` > `MAX_STEP=1.0`，设计稿 §5.3 实测可达顶面 0%，用户已裁定接受）。

### 反目标（做成了也算失败）
- 改了 `generateHeight` / `TERRAIN_HEIGHT_PARAMS` / 山体几何（`mesaLiftAt` / `mesaTopRadiusAt`）。
- baseY 底数用 `nativeHeightOf`（山脚）⇒ 整座塔埋进山体 36 格。
- 倒置台阶没落地 ⇒ 167 格 `half=top` 静默变正置（格数/bbox/指纹全不变）。
- 石墩覆盖产物格 / 塔基到山顶之间留空洞。

---

## 2. 上游普查（实测，非读定义）

容器 **16×20×16**，palette 86 条，非空气 1738 格。

| 源方块 | 格数 | 处置 |
|---|---:|---|
| `stone_bricks` | 911 | → `stone_bricks` |
| `structurize:blocksolidsubstitution` | 256 | **y=0 整层地基占位** → 裁定替换成 `stone_bricks` |
| `stone_brick_stairs` | 175 | 按 `half` 分流：`bottom` 8 → `stone_brick_step`；**`top` 167 → `stone_brick_step_updown`** |
| `grass_block` | 83 | → `grass` |
| `iron_bars` | 58 | → **新方块** `iron_bars`（11 种连接掩码） |
| `stone_brick_wall` | 30 | → **新方块** `stone_brick_wall`（7 种连接掩码，`up` 标志被忽略） |
| `rail` | 29 | **丢弃**（屋顶装饰护栏，不是可跑轨道；烘成真轨道会让矿车在屋顶跑） |
| `ladder` | 27 | → `native_ladder`（4 个 facing） |
| `chiseled_stone_bricks` | 22 | → `chiseled_stone_bricks` |
| `dark_oak_leaves` | 20 | → **新方块** `dark_oak_leaves` |
| `dark_oak_log` | 18 | → `dark_oak`（本仓是**剥皮**版，axis=z 但立方无朝向问题） |
| `torch` 18 / `wall_torch` 17 | 35 | → `native_torch`（meta 0 = 立地，1..4 = 贴墙） |
| `coarse_dirt` 17 / `gravel` 15 | 32 | → `coarse_dirt` / `native_gravel` |
| `oak_fence` | 6 | → `acacia_fence`（复用唯一栅栏几何；**贴图不同源**，树篱迷宫先例） |
| `lever` 6 / `hay_block` 6 / `oak_button` 3 / `red_wall_banner` 2 | 17 | **丢弃**（无玩法概念 / 塔内装饰） |
| `sea_lantern` 4 | 4 | → **新方块** `sea_lantern`（box） |
| `lantern` | 1 | **丢弃**（用户 2026-12-07 裁定，见 §3.3） |
| `dark_oak_door` | 4 | → **新方块** `dark_oak_door`（单方块整门，有意偏离） |
| `carved_pumpkin` 3 / `glowstone` 3 / `cracked_stone_bricks` 3 | 9 | → `native_pumpkin` / `glowstone` / `cracked_stone_bricks` |
| `structurize:blocksubstitution` | 1 | **丢弃**（y=19 塔顶占位，材料不在仓库里） |

**产物**：**1690 格** / 256 列 / palette **19** 种（`lantern` 已按用户裁定丢弃，见 §3.3）。

### 2.1 三条用户裁定（2026-12-07 批准方案 A 时确认）
1. **丢弃 29 格屋顶 `rail`** —— 装饰性护栏，不是可跑的轨道。
2. **y=0 占位层填 `stone_bricks`** —— 与塔身同族（911 格 stone_bricks），观感是「塔从岩石里长出来」；
   与 `feat/desert-camp` 的 `sandstone` 刻意不同（camp 在沙漠地面，本座在恶地山顶裸岩）。
3. **走方案 A，不先合 camp** —— 范围可控、不牵动 138 文件的未合并分支。

### 2.2 `stone_brick_wall` 零新贴图（实测）
1.20.2 的 `blocks/` 目录（977 张）里**没有** `stone_brick_wall*.png` ——
原版墙复用母材质贴图（`blocks_models.json` 的 `stone_brick_wall_post/_side` 的
`textures.wall = "minecraft:block/stone_bricks"`）⇒ 本仓已有 `Stone_Bricks` tile。
同理倒置台阶复用 `Stone_Bricks`、橡木栅栏复用 `Acacia_Planks`。

**实际入库 5 张**（`npm run cornertextures`）：
`iron_bars` / `dark_oak_leaves` / `sea_lantern`（16×80 取第 0 帧）/
`dark_oak_door_top` / `dark_oak_door_bottom`。

⚠️ **`lantern` 已按用户 2026-12-07 裁定删除**（方块 + 贴图 + 源方块 DROP），根因见 §3.3。

---

## 3. 新方块与几何

### 3.1 6 个新方块（**全部末尾追加**，id 不前移）

> ⚠️ 原为 7 个，`lantern` 已按用户 2026-12-07 裁定删除（见 §3.3），故为 6 个。

| 方块 | 几何 | 通道 | 贴图 | 备注 |
|---|---|---|---|---|
| `stone_brick_step_updown` | `cobblestone_step_updown`（**复用**） | cutout | `Stone_Bricks`（**复用**） | 倒置台阶 167 格的载体 |
| `stone_brick_wall` | **`wall`**（新） | opaque + `opaque:false` | `Stone_Bricks`（**复用**） | 连接掩码族 |
| `iron_bars` | **`bars`**（新） | cutout | `iron_bars`（新） | 连接掩码族 |
| `dark_oak_leaves` | `box` | cutout + `opaque:true` | `dark_oak_leaves`（新） | 树叶族第 14 项 |
| `sea_lantern` | `box` | opaque + emissive 15 | `sea_lantern`（新） | — |
| `dark_oak_door` | **`door`**（新） | cutout | `dark_oak_door_bottom` + `dark_planks` | 单方块整门（有意偏离） |

**前缀指纹**：`fingerprintOfPrefix(192) = a9722747`（192 = 追加前总数）⇒ 旧存档不清档。

### 3.2 3 样新几何（尺寸照原版 `blocks_models.json` 实测，不凭直觉）

| 几何 | 基准档 | 原版权威 |
|---|---|---|
| `wall` | 中柱 `[4/16,12/16]²` 全高 + 臂 6/16 宽、**14/16 高**（比柱矮 2/16） | `template_wall_post` = `[4,0,4]→[12,16,12]`；`template_wall_side` = `[5,0,0]→[11,14,8]` |
| `bars` | 中柱 2/16 见方全高 + 4 根 2/16 竖条沿连接方向伸到格边界 | `iron_bars_post`（零厚度十字薄片）→ 本仓取 2/16 实心柱（零厚度 quad 的绕线/UV 极易写反，见 `wall_torch` 教训） |
| `door` | 3/16 厚板贴 −X 侧、整格高宽 | `door_bottom_left` = `[0,0,0]→[3,16,16]` |

**连接掩码族**（`wall` / `bars`）与 `fence` 同构：形态由 meta 的 **bit2~5** 表达，
`orientationModes` 必须 0（设 4 会让放置期写低 2 位，与掩码两套口径打架）。

⚠️ **墙的 `Properties` 是 `none`/`low`/`tall` 三档，不是布尔** ——
只判 `=== 'true'` 会让 30 格墙**全部**变孤柱（实测：掩码全 0，而格数/bbox/指纹全部不变）。
这条只有**逐掩码断言**抓得住。

### 3.3 `lantern` 已删除（用户 2026-12-07 裁定）

**用户实看反馈**：「lantern 是什么，感觉没有皮肤的样子？……你干脆把这个方块去掉把」。

**根因（实测）**：`lantern` 复用既有 `hanging_lamp` 几何（细绳 + 灯体），而那个模板的
`uvRegion` 是**按 64×64 的 `procedural/hanging_lamp` 贴图布局算的常量**
（`LAMP_ROPE_REGION` / `LAMP_BODY_REGION`）。套到 16×16 的原版 `lantern.png` 上：

| 采样区 | 在 `hanging_lamp` 贴图 | 在 `lantern.png` |
|---|---|---|
| 绳 `LAMP_ROPE_REGION` | 57/57 不透明 | **x[8,8) 零宽** ⇒ 退化成一个纹素 |
| 灯体 `LAMP_BODY_REGION` | 729/729 不透明 | **7/42 不透明** ⇒ 大面积透明 |

⇒ 渲染出来基本是空的（用户看到的「没皮肤」）。

**教训**：**复用几何时 UV 分区不会自动跟着新贴图走** —— 几何模板与贴图分区是两套耦合常量，
换贴图必须同时换 `uvRegion`（或新写一份模板）。这不是「零新几何」能省下的。

**处置**：方块声明 / `faces-data` / `wet-material-data` / `icon-fingerprint` 的 `FLAT_BLOCKS` /
`check-data` 的 `EXPECTED_NO_CAST` 与新方块名单 / 贴图文件 `assets/textures/lantern.png` /
贴图定义表 —— **全部删除**；源蓝图的 1 格 `minecraft:lantern` 改入烘焙 `CORNER_GUARD_DROP`。
产物 1691 → **1690 格**、palette 20 → **19**、丢弃 47 → **48 格**。

**连带计数**：`BLOCKS.length` 199 → **198**；物品 188 → **187**；wet-surface 190 → **189**
（opaque 122 + cutout 67）；orientation 不参与 147 → **146**；`shadowCast:false` 27 → **26**；
平面图标 29 → **28** 项。
**前缀指纹不变**（`fingerprintOfPrefix(192) = a9722747`）—— 删的是**末尾**块，旧存档 id 逐位不变。

### 3.4 有意偏离（记下来以免将来误以为漏实现）
- **墙的 `up` 标志被忽略**：原版 `up=false` 时臂更矮（`template_wall_side_tall` 16/16 vs `_side` 14/16），
  本仓取 14/16 一档。代价是 `up=false` 的 12 格臂比原版矮 2/16。
- **铁栏杆不做零厚度面**：改用 2/16 厚 `boxQuads`（观感一致，绕线权威仍只有 `boxQuads` 一份）。
- **门是单方块整门**：本仓无方块状态机，源里 4 格（2 扇 × 上下两半）各映一格 ⇒ 观感是 2 格高的厚门。
- **`dark_oak_log` → `dark_oak`（剥皮版）**：本仓没有带皮深色橡木；源 `axis` 全 `z`，
  但立方在任何 axis 下观感相同（端面差异靠 faces-data 六面贴图）⇒ 零朝向映射。
- **橡木栅栏 → `acacia_fence`**：贴图不同源（金合欢 vs 橡木），6 格 / 1691 = 0.35%，树篱迷宫先例。

---

## 4. 山顶平台与石墩（用户核心要求）

### 4.1 顶面几何（实测 16 seed）
- 顶面半径 `rt(θ)` 实测 14.77~37.37；顶面绝对 y **37~42**；高度 `MESA_HEIGHT = 36`。
- **顶面不是绝对水平**：`mesaSurfaceY = nativeHeightOf + round(MESA_HEIGHT)`，
  而 `nativeHeightOf` 在占地内有 **1~3 格起伏**（实测 16 seed）。
- 占地 16×16（半对角 11.31）**居中放置在 16/16 seed 上都放得下**（实测）。

### 4.2 平台落地方式（**不削平山顶**）
```
floorY = max(占地内顶面 y) + 1
```
塔整体坐在**最高**那一格之上；露出的部分由 `fillCornerGuardPiers` 逐列向下补
`stone_bricks` 直到真实山顶地表。

⚠️ **为什么不用「先削平山顶再放塔」**：那会改 `fillDesertMesa`（阶段 2.3）写出的山体，
而 `mesaSurfaceY` 是山体地表的**唯一权威** ⇒ 削平等于立第二份地形权威（红线 1）。

实测补墩量（`floorY − 1 − min(顶面 y) + 1`）：seed 12345 = 2 层、seed 5 = 4 层、seed 6 = 3 层。

### 4.3 三条与祭坛/迷宫的结构性差异
| 项 | 祭坛 / 迷宫 | 角楼 |
|---|---|---|
| 地表权威 | `nativeHeightOf` | **`mesaSurfaceY`（山顶，差 36 格）** |
| 墩材质 | `dirt` / `sand` | **`stone_bricks`**（与塔身同族） |
| 植被管理区 | 占地 + 8 格 | **无**（实测恒在 `inMesaFootprint` 内） |

**为什么不需要植被管理区**（实测）：
`inMesaFootprint` 的最小半径 = `min(rt(θ)) + STAIR_W + SLOPE` = **52.77**；
角楼离山心最远 = `hypot(8,8) + MAX_SHIFT(10)` = **21.31** ⇒ 恒成立。
`apply.js` 的 `pointContext` 已对山占地返回 `kind:'none'`，那**一个分支**覆盖
撒布 / 巨树 / 城市树 / 普通树 / 单格植物五个下游。再加一道是**永不触发的死代码**。
（若将来调小 `MESA_*` 或调大 `MAX_SHIFT` 使不等式不成立，那时才需要补 —— 判据已记在代码里。）

---

## 5. 层序（apply 阶段 **2.31**）

```
阶段 1     地形整形（fillColumn / carveCaves / 地标）
阶段 2.3   沙漠恶地高山（fillDesertMesa）        ← 写出山顶
阶段 2.31  ★ 石砖角楼（光栅化 + 逐列石墩）        ← 本 Epic
阶段 2.45  浅水高台
阶段 2.4   高台地带
阶段 2.5   空中结构（云 / 空岛；山优先、云让路）
阶段 2.7   撒布
阶段 3     植被
```

**为什么必须在 2.3 之后**：baseY 要读 `mesaSurfaceY`（那个抬升是 2.3 写出来的），
放前面会把塔埋进还没抬升的地表里。
**为什么必须在 2.45 之前**：山的 `inMesaFootprint` 已让后续阶段整片让路，角楼先写不会被覆盖。

---

## 6. 朝向三方对账（`tools/corner-guard-orient-probe.mjs`）

贴墙类（梯子 / 贴墙火把）的 `facing → 本仓 meta` 映射**不能靠推理**，用三个互相独立的权威对账：

1. **蓝图地面真值**：蓝图是真实搭的 ⇒ 每个贴墙方块必然贴着某个实心邻格。
   真值 = 该 facing 全部格子的实心邻格集合的**交集**。
   ☠️ 初版用「多数侧」得出 `east→+x` 这种**反结论**（火把常摆在墙角，真正贴的那侧只占 1/3
   而塔身内墙占 2/3）；又曾把**台阶**排除出「可作墙」集合，导致 (1,5,*) 那 3 格只剩 +x 一侧。
   交集为空 / 多元素 ⇒ 该 facing **无地面真值**，不下结论。
2. **原版 blockstate + 模型推导**（不读本仓任何代码）：
   `ladder` 基准档墙在 **+z**（`from [0,0,15.2]`）；`template_torch_wall` 基准档墙在 **−x**
   （`from [-1,3.5,7]`，柄根 x=0 钉在墙面上）。按 MC 的 y 旋转语义推四档。
3. **本仓真实 mesher**：打 `buildSectionMesh`，按几何**质心**偏向判墙侧。
   ☠️ 判据不是「贴到格边界」—— 梯子是零厚度单片（实测 spanX = 0.000 落在 x=0.938 而非 1.0），
   贴边阈值会全假阴。

**结论**：`CORNER_GUARD_LADDER_FACING_TO_META` 与 `CORNER_GUARD_WALL_TORCH_FACING_TO_META`
两张表**刻意不同**（梯子与火把的「facing ↔ 墙侧」关系相反），三方一致。

---

## 7. 验证

### 7.1 静态门与单测
| 命令 | 结果 |
|---|---|
| `npm run check` | ✅ exit 0 |
| `node tools/run-unit-node.mjs --only=test-corner-guard-{blocks,contract,gen}.js` | ✅ 3 文件 / 34 例全绿 |
| `node tools/corner-guard-orient-probe.mjs` | ✅ 三方一致 |
| `node tools/bake-corner-guard.mjs --census` | ✅ 全部与 `CORNER_GUARD_METRICS` 一致 |

### 7.2 负向验证（注入缺陷 → 断言必须真 FAIL）
| 注入 | 结果 |
|---|---|
| baseY 底数改用 `nativeHeightOf`（山脚） | ✅ FAIL：`floorY 必须是最高顶面+1: Expected 40, got 4` + `必须真的有需要墩的格（实得 0）` |
| 墙连接位只判 `'true'`（漏 `low`/`tall`） | ✅ FAIL：`stone_brick_wall 逐掩码 {0:30} ≠ {3:1,5:12,...}` |
| 墩材质改用 `sand`（照抄迷宫） | ✅ FAIL：`墩材质必须是 stone_bricks: Expected 0, got 80` |

（还原用 `cp` 副本，不用 `git checkout` —— 负向验证的既有教训。）

### 7.3 E2E（`tests/corner-guard.spec.mjs`）
真实 Worker GEN + 真实按钮 + 逐方块计数 + 石墩无空洞。见该文件。

---

## 8. 复现命令

```bash
npm run cornertextures              # 6 张原版贴图入库（之后必须 atlas + icons）
npm run atlas && npm run icons      # 世界图集 + 背包图标
npm run cornerguard -- --census     # 只解析 + 普查 + 契约断言，不写盘
npm run cornerguard                 # 写 assets/structures/corner_guard.{json,meta.json}
node tools/corner-guard-orient-probe.mjs   # 朝向三方对账
```

**许可**：GPLv3（用户 2026-11-28 裁定可任意使用）。烘焙产物同样 GPLv3，
脚本与伴随指纹注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。
贴图是 MC 本体资产（PrismarineJS/minecraft-assets 抽取），随 Mojang 条款 ——
**与蓝图是两条独立来源链**。

## 9. 恶地山顶的 4 棵矮桦树（用户 2026-12-07 追加，第二轮改为 4 棵）

**用户原话**：「恶地山顶空白的地方还是有点多，山顶空白的地方种上两三颗矮桦树吧。」
**第一轮裁定**（`ask_user_question`）：① **矮桦树 5 格高**（复用 `generateTree` 的 `default` 型 + 桦木方块）；
② **固定棵数 + 错开**（确定性选点，不随机撒）—— 当时取 3 棵。

**第二轮（用户追加）**：「恶地高台上现在是三棵树，不好看，渲染处四棵树吧，相互之间错开就可以。」
⇒ `MESA_TOP_TREE_COUNT` 3 → **4**，并把选点算法从「分扇区取最远点」换成**贪心最大化分散度**（见 §9.4）。

### 9.1 为什么必须自己选点（不能走阶段 3 植被）

`apply.js` 的 `pointContext` 对**整片山占地**返回 `kind:'none'`（`inMesaFootprint`，
实测最小半径 52.77），那**一个分支**同时压制撒布 / 巨树 / 城市树 / 普通树 / 单格植物五个下游
⇒ 阶段 3 在山顶**一格植被都不长**。这是设计稿 §5.5 的原意（「山顶不长植被 —— 裸岩 + 沙的
butte 观感」）。

本轮是**用户明确要求破例**：只加 4 棵，**不改 `kind:'none'`** ——
改它会让崖壁/缓坡也长满植被，那不是用户要的。

⇒ 新增独立模块 `src/gen/structures/mesa-top-trees.js`（落点纯函数）+
`apply.js` **阶段 2.32**（紧跟 2.31 角楼之后 —— 落点判据要读塔位）。

### 9.2 树型：为什么用 `default` 而不是 `birchCrown`

实测（`generateTree` 逐棵回调收集）：

| type | 高 | 冠 | 格数 | 结论 |
|---|---|---|---|---|
| `default` + `birch_log`/`giant_birch_leaves` | **5 格** | 5×5 | 51~61 | ✅ 正是「矮」 |
| `birchCrown` | 6~13 格 | 7×7 | 更多 | ❌ 树冠高过塔腰（塔高 20），从「点缀」变成「和塔抢视线」 |

**零新几何 / 零新方块 / 零新贴图**：`birch_log` + `giant_birch_leaves` 都是既有方块，
桦叶复用既有（用户 2026-11-29 裁定，理由是 cutout 余量）。
实测（真实 mesher 逐棵打顶点，6 seed 平均）：单 seed **4 棵 = 2581 顶点**（3 棵时 1946）
= cutout 容量 2.2M 的 **0.117%**。叠加角楼 21396 ⇒ 合计 **23977 顶点 = 1.09%**（0.549 MiB，门余量 6.17 MiB）。

### 9.3 落点判据（全部确定性，红线 2）

① 冠（5×5）四角都在顶面内：到山心距离 ≤ `rt(θ)` − 1（不探出崖沿）；
② 冠不贴塔身：树干到塔占地的**切比雪夫净距** ≥ 冠半径 + 1 = 3；
③ 彼此错开：任意两棵 ≥ 10 格；
④ 方位分散：任意两棵方位角差 ≥ 60°；
⑤ 选点算法：**贪心最大化分散度** —— 起点取「离山心最远」者（靠崖沿那圈），
   之后每步取「与已选集合的**最小方位差最大**」的候选（间距与 60° 都是硬约束）。

实测 16 seed 全部 **4 棵 / 最小方位差 88°~90° / 最小间距 15.6~31.6 格**。

### 9.4 三条实测抓到的问题（第三条是改 4 棵时才暴露的）

**③ 4 棵时「分 N 扇区」算法失效**：把 `MESA_TOP_TREE_COUNT` 改成 4 后，
seed 99 / 777 / 123 **只出 3 棵** —— 扇区宽 90° 而最小方位差要 60°，
扇区内顺延的候选常被相邻扇区的树卡住。
⇒ 换成**贪心最大化分散度**：每步取「与已选集合的最小方位差最大」者。
实测 16 seed 全部 4 棵，最小方位差从 3 棵时的 61° 提到 **88°~90°**。

（另两条见下）

- **间距剔除后必须顺延取替补**：首版「扇区取最远点 → 间距剔除 → 直接丢整个扇区」
  ⇒ seed 777 / 123 只出 **2 棵**。改成每扇区保留候选列表、剔除后顺延 ⇒ 16/16 都是 3 棵。
- **方位差必须是硬判据**：首版只靠「分 3 扇区」的副作用，顺延替补会落到扇区边缘
  ⇒ seed 123 两棵只差 **20°**、seed 99 差 **42°**（观感是「两棵挤在一侧」）。
  加 `MESA_TOP_TREE_MIN_BEARING = 60°` 参与选点后，最小差 61°。

### 9.5 负向验证（3 条）

| 注入 | 结果 |
|---|---|
| 冠四角不查崖沿（`EDGE_MARGIN` 判据去掉） | ✅ **2 例 FAIL**（seed 12345 树 (103,−641) 冠出崖沿）|
| **单独**去掉塔净距判据 | ⚠️ **不红** —— 「取离山心最远」的排序天然让树远离塔 |
| 塔净距 + 排序改「取最近」组合 | ✅ FAIL（净距实测 0）|

⇒ **塔净距判据与排序是联合防御**（排序是观感主防线，净距是硬下限），不是冗余；
该结论已写进 `MESA_TOP_TREE_TOWER_CLEAR` 的注释以免将来误判为「可删」。

### 9.5b 一条判据的判别力缺口（实测后补）

**单独去掉 `MESA_TOP_TREE_MIN_BEARING` 硬约束时断言不红** ——
贪心每步就在取「与已选集合的最小方位差最大」者，约束是它的自然结果。
若把算法换成「取离山心最远的 4 个」或「按扇区取」，方位差会掉到 20°~42°（3 棵时的实测教训），
而**棵数 / 间距 / 崖沿 / 塔净距四条断言全部仍绿**。

⇒ 补一条钉住**分散度这个质量指标**的独立用例（`最小方位差 ≥ 80°`）：
退化注入（贪心改成「不算方位差、按顺序硬取」）后 **2 例红**（棵数 + 分散度）。

### 9.6 `desert-mesa.spec` 必须跳过树冠（连带改动）

`tests/desert-mesa.spec.mjs` 采样山顶地表（`dx,dz ∈ [−12,12] step 2`），判据是
「从顶向下首个非 air 必须等于 `mesaSurfaceY`」。**4 棵树的树冠覆盖了其中 10 个采样点**
（实测：采样 `(-12,-12)` 等 10 处落在树冠 5×5 内，与 `wrong=10` 逐一对应）。

⇒ 跳过判据从「只跳塔占地」扩成「跳塔占地 **或** 树冠」，树冠半径从
`MESA_TOP_TREE_CROWN_R` 常量读（写死会在改树型时静默漏跳 ⇒ 假红）。
新增断言 `skippedByTree > 0` 钉住「树冠跳过真的生效」。

### 9.7 真实 apply 逐格保真

实测 seed 12345（4 棵）：期望 **216 格**（4+48 / 4+52 / 4+47 / 4+53）= 实际 **216 格**，
**缺失 0、多余 0**（跨 column 边界的树冠不漏写）。

⚠️ **验证脚本自身踩过一次坑**：首版只扫「树 ±2 格触及的 column」，读到 160 格
（少 2 格落在未扫的 column 里），误判成接线漏写。改为「按期望集反推 column」后 172/172。
