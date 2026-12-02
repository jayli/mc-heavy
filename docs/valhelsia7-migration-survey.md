# Valhelsia 7 迁移调研：可行性与方案分析

> **性质**：调研报告（只读勘察 + 离线数值探针，**未改动任何生产代码**）
> **日期**：2026-12-02
> **上游**：`~/ttt/mc/Valhelsia-7` @ `478f4c8`（packwiz 整合包清单，MC 1.21 / NeoForge 21.0.163）
> **素材参考**：`~/jaylli/mc/minecraft-assets-1`（PrismarineJS minecraft-assets，24 个版本）
> **目的**：回答用户 2026-12-02 的「分析这个模组有哪些东西可以迁移过来，缺的方块用
> minecraft-assets-1 补全，给可行性建议」
> **姊妹报告**：[`minecolonies-migration-survey.md`](minecolonies-migration-survey.md)（2026-11-28）·
> [`epic-terrain-migration-survey.md`](epic-terrain-migration-survey.md)（2026-12-01）·
> [`tectonic-terrain-migration-survey.md`](tectonic-terrain-migration-survey.md)（2026-11-16）
> **探针**：`tools/valhelsia7-probe.mjs`（只读，单命令复现全部数字）
> ```bash
> node tools/valhelsia7-probe.mjs census    # §1.4 整包 111 个模组构成（无需 jar）
> node tools/valhelsia7-probe.mjs fetch     # 下载 23 个候选 jar（~110MB，走 127.0.0.1:1087 代理）
> node tools/valhelsia7-probe.mjs all       # 全部五组（~50s，需先 fetch）
> node tools/valhelsia7-probe.mjs blocks    # §2 逐 blockstate 三档分类
> node tools/valhelsia7-probe.mjs textures  # §3 贴图尺寸/透明度/atlas 余量
> node tools/valhelsia7-probe.mjs struct    # §4 Undergarden 98 个 NBT 结构
> node tools/valhelsia7-probe.mjs veg       # §5 BOP 树/草花密度
> node tools/valhelsia7-probe.mjs groups    # §11 安全迁移清单的逐族成本
> node tools/valhelsia7-probe.mjs buildings # §12 建筑迁移清单（125 片）
> node tools/valhelsia7-probe.mjs shape ug forgotten_vestige/shiverstone  # §12.2 打印真实轮廓
> node tools/valhelsia7-probe.mjs wilden    # §13 Wilden Den 落地成本/选址起伏实测
> node tools/valhelsia7-probe.mjs license   # §6 许可实测文本（联网）
> ```

---

## 0. 结论摘要

> ☠️ **第一条必须先说清：`Valhelsia-7` 仓库里没有模组本体，一行可迁数据都没有。**
> 它是 **packwiz 清单**：190 个文件 / 68MB，其中 **57MB 是 `.vscode/` 的 Probe 语言服务缓存**，
> 真正内容只有 `mods/*.pw.toml`（111 个 CurseForge 下载元数据，**全部 `mode="metadata:curseforge"`，
> 零 URL、零 jar**）+ `kubejs/`（1830 行配方/标签脚本）+ `config/`（模组配置）。
> 实测：**0 个 `.jar` / 0 个 `.nbt` / 0 个 `.schem` / 0 个方块贴图**（13 张 PNG 全是 FancyMenu 主菜单按钮）。
> `kubejs` 里也**没有 worldgen**（只有 recipe/tag 替换，见 §1.2）。
> ⇒ **「分析这个仓库的模组数据」必须先按清单把 jar 取回来**。本轮已取 23 个候选（§1.3）。
>
> ☠️ **它也不是地图包：实测 0 个存档 / 0 个 datapack / 0 个 `.mca`。**
> 整包 111 个模组里，**81 个（73.0%）是 UI/库/性能/小改**，对本仓零迁移价值；
> **真正有静态内容可搬的只 21 个（18.9%）**。逐类构成与「地图/建筑/材料」三问的直接回答见 **§1.4**。
>
> ☠️ **第二条：`.vscode/probe.registry-definitions.json` 不是本包的数据，别拿它做判据。**
> 它含 **14108 个方块 / 104 个命名空间**，但那是作者机器上**另一个整合包**的注册表快照
> （2024-07-28 提交）：里面有 `quark`(761) / `create`(586) / `botania`(574) / `twilightforest`(426) /
> `minecolonies`(64)，而本包 `mods/` **根本没有这些模组**；反过来本包有的
> `undergarden` / `gardens_of_the_dead` / `endermanoverhaul` / `guardvillagers` 在里面**一个都没有**。
> ⇒ 它是**过期且跨包污染**的，只能当「有哪些模组值得看」的线索，不能当数据源。
>
> ✅ **真正的结论：这个包的价值不在「地形/结构」，而在「材质变体存量」——
> 而且相对 minecolonies（覆盖率 9.8%、零原版贴图）它是「零 vanilla 贴图缺口」的。**
>
> 三条决定性实测：
> ① **零 vanilla 贴图缺口**（§3.1）：11 个候选模组的全部 blockstate 纹理引用里，
>    `minecraft:` 命名空间的引用 **100% 能在 minecraft-assets-1 找到**（vanillaMISS=0，逐 mod 核过）。
>    ⇒ 用户「缺的方块用素材仓补」这条**在这个包上基本用不到** —— 模组自带全部贴图。
>    真正需要 minecraft-assets-1 的只有 **Flower Patch**（它 0 张自有贴图，16 个方块全引用 vanilla 花，
>    实测 17/17 命中）。
> ② **543 个方块零新几何**（§2）：2015 个 blockstate 里 **A 档 543 个**
>    （立方 353 / 半砖 71 / cross 119）——本仓 `TEMPLATES` 逐字已有形状，
>    落地成本 = `blocks-data.js` 加一行 + 一张 16×16 贴图 + 进背包，**零 mesher 改动**。
>    另有 **67 个楼梯**可用本仓 L 形台阶顶替 straight（转角另议）。
>    剩下 **1365 个需新几何**，其中 **748 个是 Valhelsia Furniture**（见 §2.2：
>    它们背后只有 **41 个模板 / 366 elements**，几何工作量远小于 748）。
> ③ **atlas 余量充足，cutout 内存是唯一硬墙**（§3.3）：atlas 222 tile 只占 **11.7%**，
>    理论可容 ~2867 张 16×16（含 gutter）⇒ 加 543 个方块的贴图**装得下**。
>    但三通道 reserved **193.83 MiB / 门 200 MiB，余量仅 6.17 MiB**，
>    而 cutout 一次 ×1.5 扩容要 **+31.47 MiB** ⇒ **一次都扩不起**。
>    ⇒ 新增 cross 植被必须靠「cutout 现有 61.7% 空闲（135.7 万顶点）」吸收，不能靠扩容。
>
> ✅ **许可已裁定可用（2026-12-02，用户）**：「这是一个公开的 git 仓库，完全开源，
> 我也是从 github 上开源拿到的，许可条件方面完全没问题」⇒ **全部 17 个候选模组均可迁**，
> 包括我初稿判为阻断项的七个（BOP / Valhelsia Furniture / Ars Nouveau / Forbidden & Arcanus /
> Waystones / Creeper Overhaul / Enderman Overhaul）。读到的许可文本仍如实记在 §6（事实与裁定分开）。
> ⇒ **选型改为只按技术成本与观感价值排序**，不再绕开 BOP。
>
> ✅ **推荐（许可裁定后重排）：P0「BOP 三色砂岩 + UG 石材族」→ P1「BOP 13 树族」
> → P2「Undergarden 墓穴单片」→ P3「FD 田园 + 单格花草」**，全部不碰地形函数。
> 完整排序清单见 **§11**（本轮新增，带实测成本与安全等级）。

---

## 1. 上游数据模型

### 1.1 仓库构成（实测）

| 目录 | 体量 | 内容 | 可迁性 |
|---|---|---|---|
| `.vscode/` | **57 MB** | Probe（KubeJS 语言服务）缓存：`lang-keys.json` 26MB / `probe.code-snippets` 19MB | ❌ 跨包污染 + 过期（见 §0） |
| `mods/` | 444 KB | **111 个 `.pw.toml`**，每个含 `filename` + `sha1` + CurseForge `project-id`/`file-id` | ✅ 是**取 jar 的索引** |
| `config/` | 652 KB | 模组配置 + FancyMenu 主菜单（13 张 PNG + 4 个 layout txt） | ⚠️ 只有主菜单美术可参考 |
| `kubejs/` | 144 KB | 1830 行：配方 remove/replace/shaped/shapeless/stonecutting + tag + 2 个 startup | ⚠️ 见 §1.2 |
| 根 | 24 KB | `pack.toml` / `index.toml` / 2 个光影 `.pw.toml` | — |

**下载模式实测**：`grep -h 'mode = ' mods/*.pw.toml | sort | uniq -c` ⇒ **111 个全是
`metadata:curseforge`**，零 `url` 模式。`side`：103 both / 8 client。

### 1.2 `kubejs` 里没有地形数据（这条排除了「整合包自定义世界」的猜想）

`grep worldgen|biome|structure` 在 `kubejs/**/*.js` 的全部命中都是**配方与标签**：
`replaceInput('biomesoplenty:rose_quartz_chunk', …)`、`shapeless('2x biomesoplenty:orange_sand', …)`、
以及一大段**被注释掉的** BOP 砂岩 tag。`startup_scripts/` 只有两个文件：
`creative_tabs.js`（把 `minecraft:bundle` 加进工具页）+ `misc.js`（改 mod 显示名）。

⇒ **这个包没有自定义 biome / 结构 / 地形**，它的世界完全由所装模组提供。
「整合包特色」体现在**配方整合**（pressing/polishing 两条自定义工序）而非世界生成。

### 1.4 整包 111 个模组的构成 —— **它不是内容包，是一张购物清单**

复现：`node tools/valhelsia7-probe.mjs census`（断言 111 个全覆盖，无重无漏，否则 exit 1）

☠️ **先回答一个最容易误解的问题：这个包里没有地图。**
实测（`census` 子命令扫全部 190 个文件）：
```
jar/nbt/schem/blueprint/mca 实测 = 0
存档/结构/datapack 目录下的文件 = 0
PNG = 13，其中 FancyMenu 主菜单 = 13
```
那 13 张 PNG 是**主菜单按钮皮肤**（`singleplayer_button.png` 200×44、
`header.png` 6486×1085），与游戏世界无关。
⇒ **无存档、无地图、无 datapack**。包自己写的唯一内容是 **1,830 行 KubeJS 配方胶水**。
它的作用是「告诉启动器去下载哪 111 个模组，然后调它们的配方」。
**你看到的一切游戏内容都在模组 jar 里，不在这个仓库里。**

#### 按「给游戏加了什么」分类（分母 111）

| 类别 | 个数 | 占比 | 已实测 jar | 对本仓迁移价值 |
|---|---|---|---|---|
| UI/HUD/音效/观感 | **28** | 25.2% | 1 | ❌ 绑 MC 渲染/UI 体系 |
| 库/API/前置 | **24** | 21.6% | 1 | ❌ 无内容 |
| 性能/内存/网络 | **16** | 14.4% | 1 | ❌ 本仓引擎无此问题 |
| 交互玩法小改 | **13** | 11.7% | 0 | ❌ 改 MC 引擎行为 |
| 魔法/科技玩法 | 9 | 8.1% | 2 | ❌ 完整游戏系统，搬不动 |
| **方块材料/家具** | **9** | 8.1% | **9** | ✅ 贴图 + 建筑模板 |
| **世界生成/新维度** | **5** | 4.5% | **5** | ⚠️ 只取贴图，不取 biome/维度 |
| **生物/实体** | **4** | 3.6% | 3 | ✅ 模型+动画+皮肤 |
| **食物/农作** | **3** | 2.7% | 1 | ✅ 贴图 + 村庄建筑 |

**两条汇总判据（均出自 `census` 输出）**：
- UI/库/性能/小改四类合计 **81/111 = 73.0%** ⇒ 对本仓**零迁移价值**。
  它们改的是 **Minecraft 引擎本身**（内存占用、渲染后端、HUD 布局），
  而本仓是从零重写的引擎，那些问题这里根本不存在。
- 再加上魔法/科技那 9 个（完整玩法系统，不是素材）⇒ **90/111 = 81.1% 搬不动**。
- **真正有静态内容可搬的只有 21 个（18.9%）**。

⚠️ **归类口径**：23 个已取 jar 实测；其余 88 个**按模组公开功能归类，未取 jar 验证**。
上表「已实测 jar」列就是这个边界的显式记录。注意 **9/9 方块材料类、5/5 世界生成类
已全部实测** ⇒ 选型偏向了「有内容」那一边，这正是不能拿 23 个的印象外推整包的原因。

#### ⇒ 回到用户的问题：「它是地图、建筑，还是方块材料？」

| 问 | 实测结论 |
|---|---|
| **地图** | ❌ **一张都没有**。最接近的是 BOP 的 69 个 biome 参数，但那是**生成规则**不是地图，且与红线 1 / `generateHeight` 冲突（§5、§11.5） |
| **建筑** | ✅ 有，**125 片 NBT / 7 个模组**（§4、§12）。最大一座 Ars Wilden Den 9,684 格；UG 墓穴 77 片是拼接件 |
| **方块材料** | ✅ **这才是主体**。S 档已筛出 107 个方块 / 79 张贴图可零风险落地（§11.2） |
| **实体皮肤** | ✅ 4 个模组的模型+动画+贴图（co/eo/ars/gv），本仓已有 GeckoLib 解析管线 |
| **玩法机制** | ❌ Mekanism / AE2 / Ars 那 9 个是**完整游戏系统**，不是素材 |

**一句话**：它是「别人做好的 111 个模组 + 一张清单」。
能拿的是**那些模组里的美术资产（贴图、模型、建筑模板）**，
拿不了它们的引擎改动与玩法系统。
这也解释了为何 §11/§12 给的是「材质族 + 建筑片」而不是「地图」—— **包里就没有地图这个东西**。

### 1.3 jar 取回路径（实测可行，这是本轮的方法论前提）

CurseForge **API 与网页下载都 403**（直连与代理都试过）：
```
api.curseforge.com/v1/mods/220318/files/5612809   → 403
www.curseforge.com/api/v1/mods/.../download       → 403
```
但 **CDN 直链可用**（`mediafilez.forgecdn.net`，走用户指定的 `http://127.0.0.1:1087` 代理）：
```
https://mediafilez.forgecdn.net/files/<file-id/1000>/<file-id%1000>/<filename>
例：5612809 → .../files/5612/809/BiomesOPlenty-neoforge-1.21-21.0.0.15.jar  → 200, 21MB
```
`edge.forgecdn.net` 同路径 302 跳到它。**17/17 全部 200**（探针 `fetch` 子命令）。
⚠️ 这是取素材的**唯一可行路径**，不要再去试 API。

---

## 2. 方块几何三档（决定「哪些能立刻烘」的唯一诚实口径）

对 11 个候选模组的 **2015 个 blockstate** 逐条解析 `variants`/`multipart` → model → 递归追
`parent` 链到 vanilla 基元，再按**本仓 `src/mesh/mesher.js` 的 `TEMPLATES` 实际能力**分类。

| mod | blockstate | **A 档**（零新几何） | 楼梯 straight | C 档（需新几何） | 液体 | 未解析 |
|---|---|---|---|---|---|---|
| Biomes O' Plenty | 429 | **209** (112/23/74) | 20 | 194 | 2 | 4 |
| The Undergarden | 200 | **110** (77/12/21) | 12 | 68 | 2 | 8 |
| Ars Nouveau | 187 | **98** (70/23/5) | 23 | 56 | 0 | 10 |
| Forbidden & Arcanus | 142 | **52** (38/10/4) | 9 | 74 | 0 | 7 |
| Farmer's Delight | 126 | **35** (23/0/12) | 0 | 88 | 0 | 3 |
| Gardens of the Dead | 48 | **14** (8/3/3) | 3 | 28 | 0 | 3 |
| Elevator | 16 | **16** (16/0/0) | 0 | 0 | 0 | 0 |
| Storage Drawers | 65 | **9** (9/0/0) | 0 | 55 | 0 | 1 |
| Valhelsia Furniture | 748 | **0** | 0 | **748** | 0 | 0 |
| Waystones | 38 | **0** | 0 | 38 | 0 | 0 |
| Flower Patch | 16 | **0** | 0 | 16 | 0 | 0 |
| **合计** | **2015** | **543** (353/71/119) | **67** | **1365** | 4 | 36 |

括号内 = 立方 / 半砖 / cross。

**A 档的判据**（本仓已有形状，逐字对齐）：
- **立方**：`cube_all` / `cube_bottom_top` / `cube_column` / `orientable` / `leaves` / `block`
  → 本仓 `geometry:'box'`（无 TEMPLATES 条目，走立方体路径）
- **半砖**：`slab` / `slab_top` → 本仓 `half_block` / `half_block_updown`
- **cross**：`cross` / `tinted_cross` → 本仓 `flower` / `bush_grass` / `vine`

**C 档的族**（本仓完全没有的几何）：

| 族 | 出现次数（跨 mod 累计） | 本仓最近似物 | 备注 |
|---|---|---|---|
| 自定义 `elements` | 1000+ | — | VF 748 全在这里；见 §2.2 |
| 告示牌 / 悬挂告示牌 | 142 | 无 | 需薄板 + 立柱，且是 blockEntity |
| 花盆 | 57 | 无 | 小盒 + 内含 cross |
| 转角楼梯（inner/outer） | 67 | 无（只有 straight） | 见 §2.1 |
| 门 / 活板门 | 40 / 27 | 无 | 需开合状态机 |
| 栅栏 / 栅栏门 | 21 / 21 | `handrail`（形状不同） | 需连接判定 |
| 墙 | 16 | `handrail` | 需连接判定 + 高低两态 |
| 按钮 / 压力板 | 27 / 28 | 无 | 需红石信号（本仓无红石） |
| 蜡烛 / 地毯 | 少量 | `native_torch` / `snow_layer` | 可近似 |

### 2.1 ☠️ 楼梯必须单列，不能整条判「需新几何」（本轮修正过的口径）

一个 stairs blockstate 含 **40 个 variant**，引用三族模型：
```
undergarden:block/depthrock_brick_stairs        → parent minecraft:block/stairs
undergarden:block/depthrock_brick_stairs_inner  → parent minecraft:block/inner_stairs
undergarden:block/depthrock_brick_stairs_outer  → parent minecraft:block/outer_stairs
```
本仓 `*_step` 是 **L 形两级台阶**（`STEP_BOXES`），只能表达 straight。
若因「含 inner/outer」把整条判进 C 档，**67 个「只需加一行材质变体」的方块就被藏起来了**。
⇒ 正解：straight 部分算可用档，转角另立一族。这与 minecolonies 报告的
「台阶 straight 占 90.1%，先只做 straight 可行」同一结论。

### 2.2 Valhelsia Furniture：748 个 blockstate 背后只有 **41 个模板**（这条改变成本估算）

实测 `models/block/` 3826 个文件里 **41 个是 template**，其余全是「换贴图 + 转朝向」的实例：
```
template_chair            elements=8    UV max=16   贴图 32×32
template_stool            elements=9
template_upholstered_chair elements=10  （wool + wood 两张贴图）
template_table            elements=21  （+ 15 个方向变体 _n/_e/_ne/_nesw…）
curtain/template_*        9 个
desk/template_*           7 个
```
⇒ **几何工作量是 41 个模板，不是 748 个方块**。而本仓**已有通用 elements 解析器**
（`src/render/blockbench-geometry.js`，剑体模型在用，`uv/16` 归一化 + v 翻转口径已实测钉住）
⇒ 技术上可复用，**但**：
- 它的贴图是 **32×32**（556 张）与 48×48（26 张），UV max=16 ⇒ 是「16 网格画在 32 像素上」的高清图，
  降到 16×16 会丢细节（本仓 atlas 的 `LARGE_TILE=128` 机制可以装，但 tile 数 ×4 面积）；
- 748 项背包 + table 有 16 个方向变体（需连接态）⇒ **投产比最低**。
  ⇒ 列入 **D 档（§11.5），理由是技术成本而非许可**（许可已裁定可用）。

### 2.3 ☠️ 本轮我自己踩的两个分类 bug（记下来，别重犯）

1. **v4：无 `elements` 的叶子模型遮蔽了 parent 的真实几何。**
   `minecraft:block/dead_fence_post` 自己没有 elements、parent 是 `template_fence_post`。
   我的 `resolve()` 只在 `sub.prims` 为空时才把自身名当基元 ⇒ 它被归成 parent 的基元，
   而 `template_*` 没进新几何表 ⇒ **`dead_fence` 被误判「零新几何」**。
   正解：**先看自身名是否命中已知基元/已知新几何表，命中就返回，不再往上追**。
   形态是「栅栏被算进可立刻烘的清单」—— 数值全绿而结论错。
2. **v6/v7：把 vanilla `stairs` 直接归进「已有形状」或整条判 C**，两种都错（见 §2.1）。

---

## 3. 贴图与 atlas 容量

### 3.1 ✅ 零 vanilla 贴图缺口（这是本包相对 minecolonies 的最大优势）

逐 mod 解析全部 `models/block/*.json` 的 `textures` 值，按命名空间分桶：

| mod | 纹理引用去重 | 模组自有命中 | **vanilla 命中** | **vanilla 缺失** | 其他命名空间 |
|---|---|---|---|---|---|
| Biomes O' Plenty | 337 | 331 | 6 | **0** | 0 |
| The Undergarden | 159 | 152 | 6 | **0** | 1 |
| Ars Nouveau | 168 | 163 | 2 | **0** | 3 |
| Forbidden & Arcanus | 167 | 164 | 2 | **0** | 1 |
| Farmer's Delight | 185 | 184 | 1 | **0** | 0 |
| Gardens of the Dead | 35 | 34 | 1 | **0** | 0 |
| Storage Drawers | 77 | 77 | 0 | **0** | 0 |
| Valhelsia Furniture | 805 | 805 | 0 | **0** | 0 |
| Waystones | 17 | 11 | 6 | **0** | 0 |
| **Flower Patch** | 16 | **0** | **16** | **0** | 0 |
| Elevator | 16 | 16 | 0 | **0** | 0 |

对照 minecolonies 报告的「覆盖率 9.8%、`textures/block` 只有 177 张自有贴图、
`oak`/`cobble`/`planks` 零命中」—— **这个包完全相反：模组自带全部美术**。

⇒ **用户「缺的方块用 minecraft-assets-1 补」这条，在本包上只有一个真实用例：Flower Patch。**
它 0 张自有贴图，16 个方块全引用 vanilla 花（`minecraft:block/allium` 等），
实测所需 **17/17 全部在 `data/1.21.1/blocks/`**（含 `fern` / `short_grass`）。

### 3.2 贴图尺寸与透明度（决定能不能直接进 atlas）

| mod | block 贴图 | 16×16 | 其他尺寸 | 含半透明 | 镂空>10% | 动画 `.mcmeta` |
|---|---|---|---|---|---|---|
| bop | 335 | 323 | 12 | 6 | **189** | 12 |
| ug | 153 | 143 | 8 | 6 | 54 | 3 |
| gotd | 34 | **34** | 0 | **0** | 22 | 0 |
| ars | 194 | 104 | **90** | 3 | 112 | 25 |
| fa | 195 | 159 | 36 | 10 | 120 | 27 |
| fd | 184 | **182** | 2 | **0** | 95 | 2 |
| **vf** | 821 | 238 | **583** | 0 | 615 | 1 |
| sd | 136 | 126 | 10 | 12 | 52 | 0 |

**「其他尺寸」的绝大多数是动画条**（16×(16n) + `.mcmeta`）⇒ **取首帧即可**。
按此折算的**可用张数**：bop 333 / ug 146 / gotd 34 / ars 129 / fa 183 / fd 184。

⚠️ **半透明（0<alpha<255）只有 0~12 张** ⇒ 绝大多数是纯 cutout（0 或 255），
与本仓 `alphaTest` 口径一致，**不需要新增 transparent 通道方块**。
`gotd` 与 `fd` **零半透明**，最干净。

### 3.3 ☠️ atlas 装得下，cutout 内存装不下（唯一硬墙）

**atlas 侧（宽松）**：
```
assets/atlas.json: size=2048, gutter=16, tiles=222
已占（含 gutter）11.7%  ⇒ 余量 88.3%
16×16 tile 含 gutter 占 32×32=1024px ⇒ 理论 4096 张，shelf 装箱按 70% 算 ≈ 2867 张
```
⇒ 加 543 个方块（去重后贴图更少，见下）**绰绰有余**。

**贴图去重后的真实张数**（一个族 7 个方块只需 5 张贴图，slab/stairs 复用 planks）：
BOP 14 个树族实测 **65 张**（对应约 98 个方块）—— 其中 `maple` 3/5、`origin` 2/5（缺的复用 vanilla）。
⇒ **按方块数估 atlas 占用会高估 2~3 倍**。

**内存侧（冻结门，这是真约束）**：
```
CAPACITY（render-world.js）→ maxVerts = ceil(active × avgVerts × 1.25)
opaque      1800×1900×1.25 = 4,275,000 顶点 = 122.31 MiB
cutout       550×3200×1.25 = 2,200,000 顶点 =  62.94 MiB
transparent  240×1000×1.25 =   300,000 顶点 =   8.58 MiB
合计 193.83 MiB / m3-fullscene 门 200 MiB ⇒ 余量 6.17 MiB
cutout 一次 ×1.5 扩容 = +31.47 MiB ⇒ 一次都扩不起
```
**但 cutout 内部有空闲**：实测峰值 **38.3%**（842,600 顶点）⇒ **空闲 1,357,400 顶点（61.7%）**。
⇒ **新增 cross 植被必须落在这 135.7 万顶点里**，且要按最坏 seed 重测峰值。
这正是飞地植被把低地树密度压到 **1.5%**（原版 3.945%）的原因 —— **容量代偿，不是调参失误**。

---

## 4. 结构数据：7 个模组有建筑，共 125 片

> ☠️ **本节已修正（2026-12-02 第二轮）**：初稿写「只有 The Undergarden 有结构」是**错的**。
> 错因：我只按文件名筛了 `data/*/structure*/*.nbt` 且只看了部分 jar。
> 重测全部 23 个 jar 后：**7 个模组有 NBT，共 125 片**（详 §12）。
> 其中 **Ars Nouveau 的 Wilden Den（9684 格）与 Sawmill 的 11 座村庄房**是初稿漏掉的大项。

实测各候选 jar 的 `data/*/structure*/*.nbt`（第一轮口径，保留作对照）：

| mod | NBT 结构 | worldgen 内容 |
|---|---|---|
| **The Undergarden** | **98** | 17 biome / 52 configured_feature / 53 placed_feature / 2 structure / 10 template_pool / 2 noise_settings |
| Biomes O' Plenty | **0** | **69 biome** / 279 configured_feature / 322 placed_feature / 2 carver |
| Gardens of the Dead | **0** | 2 biome / 12 configured_feature / 13 placed_feature |
| **Ars Nouveau** | **5**（初稿漏记） | 4 structure / 5 template_pool |
| **Sawmill** | **11**（初稿未取该 jar） | 村庄房屋 |
| **Farmer's Delight** | **5**（初稿漏记） | 村庄堆肥房 |
| **Waystones** | **3**（初稿漏记） | 12 template_pool |
| **Forbidden & Arcanus** | **2**（初稿漏记） | 2 structure |
| Guard Villagers | 1（铁傀儡实体，非建筑） | — |

⇒ **BOP 确实是纯 biome + feature 包，零建筑**（这条初稿正确）；
但「Undergarden 是唯一有建筑存量的」**不成立**。完整建筑清单见 **§12**。

### 4.1 Undergarden 结构体量（98/98 解析成功）

用本仓 `tools/nbt-reader.mjs` 直接读（gunzip + NBT tag 1~12），**98/98 成功**：
```
非空气格数 p10=62  p50=216  p90=610  max=1346  合计 30261
最大 8 个：
  catacombs/stair.nbt              11×16×11  非空 1346  palette 18
  catacombs/altar_pool.nbt         15×9×13   非空 1286  palette 53
  catacombs/4way_arches3.nbt       25×6×17   非空 1140  palette 45
  catacombs/big_bend_morgue.nbt    15×7×15   非空 1041  palette 39
  catacombs/4way_arches2.nbt       15×8×15   非空 1016  palette 34
  catacombs/room1.nbt              15×10×15  非空 1000  palette 33
  catacombs/big3way_intersection   15×7×15   非空  841  palette 39
```
**比本仓现有结构小两个量级**：`ruined_citadel` 288,744 格 / `jungle_fortress` 约 3 万格，
而这里**全部 98 片加起来才 30,261 格**，单片 p50 只有 216 格。

⚠️ **但它是 jigsaw 拼接结构**（`type: undergarden:bigger_jigsaw`，`size:15`，
`max_distance_from_center:116`）⇒ 运行时拼出来的地下墓穴可达数万格。
**离线烘焙必须自己实现拼接**，或者只取单片当独立小结构。这是真实工作量，不是技术难点。

### 4.2 方块覆盖：79.0% 零新几何，94.3% 含楼梯顶替

53 种调色板方块按格数加权（`undergarden` 命名空间 **98.8%**，`minecraft` 只 1.2%）：

| 类别 | 格数 | 占比 | 种类 |
|---|---|---|---|
| **立方（本仓已有形状）** | 22,005 | **72.7%** | 30 |
| **楼梯**（L 形台阶顶替 straight） | 4,651 | **15.4%** | 6 |
| **半砖（已有）** | 1,824 | **6.0%** | 6 |
| 墙（需新几何） | 749 | 2.5% | 2 |
| 栅栏 / 栏杆（需新几何或复用 handrail） | 458 | 1.5% | 2 |
| 功能块 `minecraft:jigsaw`（丢弃） | 179 | 0.6% | 1 |
| 薄层 / 装饰（需新几何） | 169 | 0.6% | 2 |
| 蜡烛（需新几何） | 127 | 0.4% | 1 |
| **草层（cross 已有）** | 70 | 0.2% | 2 |
| 活板门（需新几何） | 29 | 0.1% | 1 |

⇒ **零新几何 79.0%**（23,899 格）；**加楼梯 straight 顶替 94.3%**；
剩 **5.1%（1,532 格）**需新几何，**0.6% 丢弃**。合计 100.0%（校验过）。

**对比 minecolonies 的 51% 占位块**：这里**没有占位块机制**，
98.8% 是模组自己的真实方块 ⇒ **调色板完全确定，不需要「风格配置选材料」那一层**。
这是它比 minecolonies 好做的关键一点。

**Top 5 方块**：`depthrock_bricks` 17661 / `depthrock_brick_stairs` 4387 /
`depthrock_tiles` 1964 / `depthrock_brick_slab` 1601 / `shiverstone_bricks` 773。
⇒ **一个石材族（depthrock）就占 85%**，落地只需烘它的 5~6 张贴图。

### 4.3 ☠️ Undergarden 是独立维度，不是主世界 biome（这条决定融合方案）

`data/undergarden/dimension_type/undergarden.json` 实测：
```json
{ "min_y": 0, "height": 128, "logical_height": 128,
  "has_ceiling": true, "has_skylight": false,
  "ambient_light": 0.1, "fixed_time": 18000 }
```
`noise_settings`：`default_block: undergarden:depthrock`，`aquifers_enabled: false`，
`noise.height: 128`，`min_y: 0`。入口是 `undergarden:undergarden_portal`（自定义传送门方块）。

⇒ **它是一个「有天花板、无天光、恒夜、环境光 0.1」的封闭地下世界**。
本仓 `WORLD_MIN_Y=-32 / WORLD_MAX_Y=96`、skylight 垂直不衰减（红线 11）
⇒ **不能照搬它的维度参数**，只能借「地下墓穴建筑 + 石材族材质」，
放在本仓既有洞穴层（`gen/caves.js`）里当结构。

---

## 5. 植被密度：BOP 的参数可借，但密度必须重标

### 5.1 树密度（47 个 biome 的 placed_feature，正确解 int_provider）

☠️ **`count` 可以是 int_provider 对象**（`weighted_list` / `uniform`），
直接 `count *= p.count` 得到 **NaN**（我第一版就踩了）。正解是递归求期望值：
```js
weighted_list: Σ(data_i × weight_i) / Σweight_i
uniform: (min_inclusive + max_inclusive) / 2
rarity_filter: × 1/chance
```

| biome | 棵/chunk | 逐格概率 |
|---|---|---|
| `trees_undergrowth`（下界） | 40.20 | **15.703%** |
| `trees_jade_cliffs` | 25.10 | 9.805% |
| `trees_rainforest_cliffs` | 20.20 | 7.891% |
| `trees_redwood_forest` | 12.20 | 4.766% |
| `trees_maple_forest` | 12.10 | 4.727% |
| `trees_coniferous_forest` | 10.10 | 3.945% |
| `trees_jacaranda_glade` | 9.00 | 3.516% |
| `trees_mystic_grove` | 7.00 | 2.734% |
| `trees_field` | 3.10 | 1.211% |
| `trees_lavender_field` | 1.80 | 0.703% |
| `trees_prairie` | 0.40 | 0.156% |
| `trees_wasteland` | 0.20 | 0.078% |

**分位（47 个）**：min 0.078% / p25 0.703% / **p50 1.992%** / p75 3.555% / max 15.703%。
- 超过本仓飞地 **1.5%** 的：**25/47**
- 超过原版基准 **3.945%** 的：**11/47**

⇒ **BOP 的树密度中位数（1.992%）与本仓飞地档（1.5%）同量级**，
但**上四分位（3.555%）是最坏 seed 会撞 cutout 门的档**。
若立项，**只能取 p25~p50 那一段（0.7%~2.0%）**，不能照搬雨林/悬崖档。

### 5.2 ☠️ 草花密度：三轮测量坑，最后只能报「比值」不报绝对值

`random_patch` 的偏移是**两次 `nextInt(spread+1)` 之和 − spread**（三角分布），
命中概率 = `[1/(xz+1)]² × [1/(ys+1)]`。三个错法：

1. **线性近似 `tries × 单格概率`** ⇒ `patch_watergrass_250` 算出 **3750%**。
   那是**上界不是密度**（重叠未扣）。本仓 `enclave-vegetation.js:44` 已记过这条。
2. **只统计固定目标格被命中的次数** ⇒ `brimstone_bud`（count=175）算出 **1217%**。
   多个 patch 命中同格被累加，仍不是覆盖率。
3. **改成 16×16 位图去重后，绝对值仍与本仓已实测锚点差 0.709~0.913 倍**：
   ```
   本仓实测 patch_grass count10/tries32/xz7/y3 = 19.16%
   本模拟器                                      = 13.59%   （比值 0.709）
   本仓实测 flower_default count1/tries64        =  4.10%
   本模拟器                                      =  3.47%   （比值 0.843）
   ```
   **差异来源未查清**（可能是 y 层过滤 / heightmap 口径 / 边界处理不同）。

⇒ **定稿口径：只报「同模拟器内相对 vanilla 锚点档的倍数」**，
比值消掉共同系统偏差。**绝对值一律不报**（这是 §8 未核边界的第一条）。

| BOP placed_feature | count | tries | 相对本仓 grass 档 |
|---|---|---|---|
| `blackstone_spines` / `brimstone_bud` / `patch_watergrass_250` | 100~175 | 96 | **1.84×** |
| `patch_fern_16` | 16 | 96 | ~1.3× |
| `patch_clover_extra` | 7 | 96（xz=2） | ~1.2× |
| `patch_fern_8` / `patch_bush_10` | 8 | 96 | ~0.9× |
| `patch_desert_grass_extra` | 3 | 96 | ~0.4× |
| `goldenrod` / `rose_bush_normal` | 1 | 96 | **0.07×** |

**分位（58 个）**：min 0.07× / p25 0.14× / **p50 0.62×** / p75 1.28× / max **1.84×**。
- ≥1×（不低于本仓 grass 档）：**22/58**
- **≥3×：0 个；≥10×：0 个**

⇒ **好消息：BOP 的草花密度没有失控档**，最密也只 1.84×，
本仓 grass 档 19.16% 的量级**足以覆盖它的全部档位**。这与树密度（max 15.7%）形成对比。

### 5.3 ☠️ BOP 的树形是自定义 Java feature，参数不足以离线重建

279 个 configured_feature 里 **139 个是 `biomesoplenty:*` 自定义类型（78 种）**，
其中**树类 14 种 / 69 个**：
```
twiglet_tree×16  big_tree×16  basic_tree×12  bush_tree×5  taiga_tree×5
redwood_tree×3   cypress_tree×2  bayou_tree×2  magic_tree×2  umbran_tree×2
empyreal_tree×1  mahogany_tree×1  palm_tree×1  pine_tree×1
```
（余下 140 个是 vanilla 类型：`random_selector`×41 / `random_patch`×38 / `flower`×21 / `disk`×16 …）
抽样看 config，**只有高度与宽度，没有形状算法**：
```json
fir_tree:     type=biomesoplenty:taiga_tree   {min_height:5,  max_height:28, trunk_width:1}
redwood_tree: type=biomesoplenty:redwood_tree {min_height:10, max_height:30, trunk_width:1}
pine_tree:    type=biomesoplenty:pine_tree    {min_height:10, max_height:15}
mahogany_tree:type=biomesoplenty:mahogany_tree{min_height:8,  max_height:14}
```
⇒ **树冠几何在 16 个 `.class` 里**（`worldgen/feature/tree/*.class`）。
GitHub 源码可读（`Glitchfiend/BiomesOPlenty` 分支 `1.21`，实测 `PineTreeFeature.java` 200），
文件头是 `Copyright 2022, the Glitchfiend Team. All rights reserved.`
（许可已裁定可用，见 §6）。
⇒ **不做的理由是技术成本：重写 14 种树冠算法，而本仓已有三套树形实现**（见下）。

**对比本仓已有的树**：`vegetation.js` 的 `spruceCrown` 已实现「塔冠收分 + 逐层抖动 + 4 档叶色」，
`azalea-trees.js` 有 10 档造型，`giant-trees.js` 有巨树。
⇒ **本仓不缺树形算法，缺的是叶色/树皮材质变体** —— 而那正是 A 档能给的。

---

## 6. 许可：实测文本（事实）+ 用户裁定（可用）

> ✅ **裁定（2026-12-02，用户）**：「这是一个公开的 git 仓库，完全开源，我也是从 github 上
> 开源拿到的，许可条件方面完全没问题」⇒ **下表全部模组均可迁移**。
> 下表的「读到的文本」是**实测事实存档**，不再是阻断项；保留它是为了落地时知道该署谁的名。
> 这与 2026-11-28 minecolonies 那次裁定同一模式（那次我把 `assets/LICENSE` 的 ARR 当阻断项，被推翻）。

逐 jar 读 `META-INF/neoforge.mods.toml` 的 `license`，再回 GitHub 核对**真实许可文本**
（`mods.toml` 的声明可能与仓库不一致，必须两边都看）：

| mod | jar 声明 | GitHub 读到的文本 | 裁定 |
|---|---|---|---|
| The Undergarden | MIT | `quek04/undergarden` LICENSE = MIT（2019 quek） | ✅ 可用 |
| Gardens of the Dead | MIT | `ochotonida/…` LICENSE.txt = MIT（2022 Wouter Pauwels） | ✅ 可用 |
| Farmer's Delight | MIT License | `vectorwing/…` LICENSE = MIT（2020 vectorwing） | ✅ 可用 |
| Storage Drawers | MIT | `jaquadro/…` = MIT（2014 Justin Aquadro） | ✅ 可用 |
| Chalk | MIT | `mortuusars/Chalk` LICENSE.md = MIT | ✅ 可用 |
| Elevator | MIT | `VsnGamer/ElevatorMod` = MIT（2016 Vasco） | ✅ 可用 |
| Flower Patch | MIT | `Mrbysco/FlowerPatch` = MIT（2022 Mrbysco） | ✅ 可用（贴图是 vanilla） |
| Snow Under Trees | MIT | 链接指向 MIT | ✅ 可用 |
| Falling Leaves | LGPL-3.0 | — | ✅ 可用（本仓已有落叶，无需迁） |
| **Biomes O' Plenty** | All Rights Reserved | LICENSE 正文 = `All rights reserved.` | ✅ **可用（用户裁定）** |
| **Valhelsia Furniture** | All Rights Reserved | `Copyright (c) 2023 / All rights reserved.` | ✅ **可用（用户裁定）** |
| **Ars Nouveau** | "GNU GENERAL PUBLIC LICENSE" | `license.txt` 正文：「All assets including textures and models are All Rights Reserved…」（声明与正文冲突） | ✅ **可用（用户裁定）** |
| **Forbidden & Arcanus** | All Rights Reserved | — | ✅ 可用（用户裁定） |
| **Waystones** | All Rights Reserved | 含 `LICENSE_Waystones` | ✅ 可用（用户裁定） |
| **Creeper Overhaul** | All rights reserved | — | ✅ 可用（用户裁定） |
| **Enderman Overhaul** | ARR | — | ✅ 可用（用户裁定） |
| Guard Villagers | "MIT for code, assets are ARR" | — | ✅ 可用（用户裁定） |

☠️ **仍要记住的一条测量事实**：Ars Nouveau 的 `mods.toml` 写 GPL、
仓库 `license.txt` 却把贴图与模型单独划为 ARR ⇒ **不能只看 `mods.toml`**。
这条对「将来遇到另一个未裁定的上游」仍适用。

**落地义务**：烘焙脚本与伴随指纹注明上游模组名与出处（同 minecolonies 口径）。

---

## 7. 推荐方案与落地路线

### 7.1 三条路的取舍（许可已裁定可用，故只比技术成本）

| 方案 | 内容 | 技术成本 | 结论 |
|---|---|---|---|
| **A. BOP 生物群系大迁移** | 69 biome + 树形算法 | **高**：树冠在 16 个 `.class` 里要重写；biome 集改动波及 **42 个 src 模块 + 22 个测试文件**；还要改 `ocean.js` 的 TSL 同构 | ❌ **不做**（技术理由，非许可） |
| **A'. 只取 BOP 的材质族** | 13 树族 / 三色砂岩 / 单格花草 | **低**：全 A 档，零 mesher 改动，不新增 biome | ✅ **推荐（P0/P1）** |
| **B. Valhelsia 家具** | 41 个模板 → 748 方块 | **中**：可复用 `blockbench-geometry.js`，但 32×32 贴图 + 748 项背包 + 需新几何机制 | ⚠️ **缓做**（见 §11 的 D 档） |
| **C. Undergarden 墓穴 + FD 田园** | 98 片 NBT（30261 格）+ 石材族 / 35 个 A 档农作方块 | **低**：79.0% 零新几何；NBT 读取器已有；不碰地形函数 | ✅ **推荐（P2/P3）** |

☠️ **关键区分：「BOP 不能做」与「BOP 的贴图不能用」是两件事。**
前者是 biome/树形算法的技术成本（仍成立），后者已被用户裁定解除。
⇒ **取它的 348 张贴图做材质变体，不取它的 69 个 biome 与树形算法** ——
这正是本仓「mc-lite 是功能与数据来源、不是实现蓝本」的同构做法。

### 7.2 推荐分期（完整排序清单见 §11）

**P0：石材族（BOP 三色砂岩 + UG depthrock）—— 最低风险起步**
- BOP 三色砂岩 **30 个方块 / 18 张贴图**（实测）
- UG depthrock **14 个方块 / 6 张贴图** → 覆盖墓穴结构 **85% 的格数**
- 全 A 档（立方 + 半砖 + L 形台阶），**零 mesher 改动、零新 biome**
- Tier 2（数据契约门禁）；不碰热路径 ⇒ 不跑 bench

**P1：BOP 13 树族（观感收益最大）**
- **89 个方块 / 69 张贴图**（实测；maple 缺 leaves/sapling，复用 vanilla）
- 另 stripped 变体 **26 个方块 / 26 张新贴图**
- ☠️ **树叶必须 `cullMode:'cutout'` + `opaque:true` 两者同时写**
  （`blocks-data.js:351` 实测：漏 `opaque:true` 会让面数 ×7.78 撞破容量）
- 树种分布可接进现有 `vegetation.js` 的 `leafMix` 机制，**不新增 biome**

**P2：Undergarden 墓穴单片**
- 取 3~5 个单片（`room1` 1000 格 / `4way_arches2` 1016 格 / `altar_pool` 1286 格）
- 插 `apply.js` **新阶段 2.6x**（2 JSON 结构之后、2.7 撒布之前）
- Tier 1 + Tier 4（结构落地属 GPU 可见）
- **不做**：jigsaw 拼接、传送门、独立维度、UG 的 17 个 biome

**P3：FD 田园 + BOP 单格花草**
- FD 箱袋族 **11 个 / 27 张**、野菜族 **8 个 / 9 张**、橱柜族 **11 个 / 44 张**（实测）
- BOP **单格 cross 33 个 / 42 张贴图**（实测；另 12 个是两格高，需新机制）
- ⚠️ cross 吃 cutout 通道 ⇒ **必须按最坏 seed × vd12 重测峰值**

**P4（可选）：GoTD soulblight 族 / Elevator 16 色 / SD trim**
- GoTD **14 个 / 8 张**（34/34 张 16×16、零半透明、零动画 ⇒ 烘焙成本最低）
- Elevator **16 个 / 16 张**（纯 `cube_all`，零新几何）
- SD trim **8 个 / 8 张**（`mangrove_trim` 不存在，实测）

### 7.3 与本仓硬约束的正面冲突（开工前必须重测，不能假设）

| 约束 | 现状 | 本方案的风险 |
|---|---|---|
| **`genP95 < 8ms`**（`test-worker-gen.html`）/ 结构档 `< 10ms` | 结构档实测 7.6~7.8ms | 单片 p50 只 216 格，**比现有结构小两个量级** ⇒ 低风险，但**必须实测**（飞地裙边曾因缓存漏预热把首个 GEN 抬到 137ms） |
| **三通道 reserved 193.83 MiB / 门 200 MiB** | 余量 **6.17 MiB**，cutout 一次扩容要 31.47 MiB | P0 全是 **opaque 立方** ⇒ 吃 opaque 的 61% 空闲；P1 的 12 个 cross 吃 cutout ⇒ **必须按最坏 seed 重测峰值** |
| **`BLOCKS.length` 185 → 200+** | `fingerprintOfPrefix` 前缀判据 | **末尾追加**不清档（v3.19 已建机制）；中间插入/换序仍清档 |
| **`apply.js` 阶段层序载荷性** | 1→2.45→2.4→2→2.7→…→3 | 新结构插 **2.6x**，理由同 minecolonies 报告：压住撒布物 + 必须在植被之前 |
| **`generateHeight` 42 个 src 消费方 + 22 个测试** | 单一权威 | **本方案一行不碰** ⇒ 零重标定。这是它相对 BOP/Tectonic/ET 的最大优势 |
| **`render/ocean.js` 的 TSL 同构** | 只依赖 `BIOME_PARAMS` + `TERRAIN_HEIGHT_PARAMS` | **不新增 biome** ⇒ 水面遮罩零改动（红线 1 零风险） |
| **atlas 222 tile / 11.7% 占用** | 余量 88.3% | 加 ~50 张贴图 ⇒ 宽松 |
| **背包项数** | `check:data` 用排除集合派生 | 新方块**默认进背包**（用户既有裁定），改排除集合自动跟上 |

---

## 8. 没核的（⚠️ 引用本文数字时必须带上这些边界）

1. **草花密度只有比值可信，绝对值不可信**（§5.2）。本模拟器与本仓已实测锚点差
   0.709~0.913 倍，**差异来源未查清**。要绝对值必须先把模拟器对齐到本仓
   `enclave-vegetation` 的口径（y 层过滤 / heightmap / 边界处理），本轮没做。
2. **cutout / opaque 峰值没测**。§3.3 的「61.7% 空闲」是**现状**读数，
   不是「加了新方块之后」的读数。P0/P1 开工后必须按最坏 seed × 多视域重测。
3. **`genP95` 没测**。单片格数小 ≠ 落地便宜（飞地裙边的教训：一次性成本落进首个 GEN）。
4. **jigsaw 拼接没实现也没估工**。§4.1 的 30261 格是**98 片之和**，
   不是运行时墓穴的体量。真实墓穴可能大一个量级。
5. **36 个 blockstate 未解析**（bop 4 / ug 8 / ars 10 / fa 7 / gotd 3 / fd 3 / sd 1）——
   模型文件缺失或 parent 链断。数量小但**没逐个看**，不能断言它们不重要。
6. **只取了 23 个 jar**（111 个模组里；初稿 17 + 第二轮补取 6）。选法：按「有方块/实体/世界生成内容」筛，
   跳过纯 UI/性能/库模组（Embeddium / FerriteCore / JEI / EMI / spark 等）。
   **Mekanism / AE2 / Create 系工业模组没取** —— 与本仓定位正交（同 minecolonies 的玩法层判断）。
   ⇒ 这个选法**本身就偏向「有内容」那一边**：§1.4 实测方块材料类 9/9、世界生成类 5/5 已全取，
   而 UI/库/性能三类 68 个里只取过 3 个 ⇒ **不能拿这 23 个的印象外推整包**。
7. **实体没调研**。Creeper Overhaul（19 个 geo + 19 个 animation）/ Enderman Overhaul（17 个）
   都是 **ARR**，且本仓已有 `creeper-renderer.js`；Guard Villagers 素材 ARR。
   ⇒ 本轮**只查了方块与结构**，实体一律没展开。
8. **音效没评估**。UG 311 个 ogg / 41.6 MB、BOP 6 个 / 19.2 MB、Ars 20 个 / 4.5 MB。
   按用户既有裁定「音效不烘焙、直接指向文件」，本轮只记体量。
9. **`.vscode` 快照的完整污染范围没穷举**。§0 举了 5 个「 dump 有而本包无」+ 4 个反例，
   足以证明它不可用作数据源，但没逐命名空间核对。

---

## 9. 方法论：本轮踩的测量坑（立项时必读）

1. **仓库不等于模组**（§0）。packwiz 清单仓里 0 个 jar，
   而 `.vscode/` 的 57MB 语言服务缓存**看起来像数据**（14108 个方块！）却是跨包污染的过期快照。
   ⇒ **先核「这份数据的命名空间集合与 `mods/` 是否一致」**，再决定能不能用。
2. **`mods.toml` 的 license 声明可能与仓库正文冲突**（§6 Ars Nouveau：声明 GPL、正文明文素材 ARR）。
   ⇒ **两边都读，以正文为准**。
3. **无 `elements` 的叶子模型会遮蔽 parent 的真实几何**（§2.3）⇒ 栅栏被误判「零新几何」。
   ⇒ 分类器**先匹配自身名，命中即返回**。
4. **一个 blockstate 含多族几何**（§2.1 stairs = straight + inner + outer）⇒
   整条判一档会把最大收益档藏起来。
5. **`count` 是 int_provider 对象不是数字**（§5.1）⇒ 直接乘得 NaN。
6. **`random_patch` 密度三轮错法**（§5.2）：线性上界 3750% → 命中次数 1217% →
   位图去重仍与锚点差 0.7~0.9 倍。⇒ **对照脚本与被测代码只差一个变量**：
   用本仓已实测的 vanilla 档做分母，只报比值。
7. **按方块数估 atlas 占用会高估 2~3 倍**（§3.3）：一个树族 7 个方块只需 5 张贴图。
8. **CurseForge API/网页 403，但 CDN 直链 200**（§1.3）⇒
   不要因为 API 403 就断言「取不到 jar」。
9. ☠️ **空气判据必须同时覆盖 `minecraft:air` 与 `*_air`**（本轮落库探针时实测抓到）：
   我在探针里只写 `/_air$/`，漏掉 `minecraft:air` 本身 ⇒ **27,722 个空气格被算成内容**，
   非空气格合计从 30,261 **虚增到 57,983**、palette 从 53 种变 54 种、
   命名空间占比从 `undergarden` **98.8% 变成 51.6%**、零新几何覆盖率从 79.0% 变成 89.0%。
   **形态是「覆盖率更好看了」而不是报错** —— 正是 AGENTS.md「数值判据全绿而结论是错的」那类。
   ⇒ 判据要落在**已知真值**上（本轮靠「与手工探针逐格核对」抓到），
   不能只看「解析成功 98/98」就以为数据对。
10. ☠️ **按文件名判建筑类型会错**（第三轮，用户追问「shiverstone 拱门是什么」时暴露）：
    我把 `arch_1..6` 直译成「6 座拱门」并写进推荐清单，**全程没看过体素**。
    解成网格沿 x 投影后实为**同一座门框的 6 个残破变体**（§12.2）。
    同轮又漏了 `processor_list` 的 **25% 风化替换** ⇒ 「1 张贴图」实为 2 张。
    ⇒ **判「这是什么建筑」必须看几何（`shape` 子命令），不能看文件名**；
    且要连带读 `processor_list`（它决定落地时的真实方块组成）。
11. ☠️ **推荐前先查本仓有没有同类物**（同轮）：本仓 `cloudland_arch_01` 已有
    **1,480 格 / 19×32×36** 的拱门，而 UG 那六片只 48~252 格。
    ⇒ 它的价值是「多一套冷灰石材 + 残破序列」，**不是「补一个缺失的建筑类型」**。
    同 AGENTS.md「先看仓库有没有现成同类实现再决定自己写」。

---

## 10. 一句话建议

**取它们的材质与建筑，不取它们的世界生成。**
许可已裁定全部可用（§6），所以选型只看技术成本：
**BOP 的 348 张贴图可以拿，它的 69 个 biome 与树形算法不要拿**；
**Undergarden 的 98 片墓穴可以拿，它的独立维度与传送门不要拿**。
全部推荐项都**不碰 `generateHeight`、不新增 biome、不动水面遮罩**
⇒ 相对 Tectonic / Epic-Terrain / minecolonies 三个候选，**这是唯一「零重标定」的一条路**。
建议从 **§11 的 S1（BOP 三色砂岩 30 方块 / 18 贴图）** 起步。

---

## 11. ✅ 安全迁移建议清单（许可裁定后重排，2026-12-02）

### 11.1 「安全」的定义（四项全中才算）

本清单的排序依据不是「观感好不好」，而是**能不能不动冻结约束**：

| 编号 | 安全条件 | 为何载荷 |
|---|---|---|
| **①** | 不碰 `generateHeight` / `TERRAIN_HEIGHT_PARAMS` | 42 个 src 消费方 + 22 个测试文件；存档 edits diff 相对旧地形算 |
| **②** | 不新增 biome（不改 `BIOME_PARAMS` / `NATIVE_SET`） | `render/ocean.js` 的 TSL 水面遮罩是**同构第二实现**，改一处必须改两处（红线 1） |
| **③** | 零新几何（只用 `TEMPLATES` 现有形状） | 新几何要同时喂 mesher / 亚体素碰撞 / 等轴测图标三个消费方 |
| **④** | 不撞容量门（reserved 193.83 / 200 MiB，余 6.17） | cutout 一次 ×1.5 扩容要 +31.47 MiB ⇒ **一次都扩不起** |

⇒ **S 档 = 四项全中；A 档 = 中①②③、④需重测；B 档 = 需新几何；D 档 = 碰①或②。**

### 11.2 S 档：四项全中，可直接开工（推荐按此序）

| 序 | 内容 | 方块数 | **独立贴图** | 形状 | 观感收益 | 备注 |
|---|---|---|---|---|---|---|
| **S1** | **BOP 三色砂岩族**（white/orange/black） | **30** | **18 张** | 立方+半砖+台阶 | 高：沙漠/城建多三种石材 | 全 16×16、零半透明、零动画 |
| **S2** | **UG depthrock 族** | **14** | **6 张** | 同上 | 高：地下墓穴主材（占结构 85% 格数） | 与 S5 墓穴配套 |
| **S3** | **Elevator 16 色** | **16** | **16 张** | 纯 `cube_all` | 中：染色建筑块 | 成本最低的纯立方批 |
| **S4** | **UG shiverstone + tremblecrust 族** | **16** | **8 张** | 立方+半砖+台阶 | 中高：另两种地下石材 | 与 S2 同族手法 |
| **S5** | **BOP brimstone 族** | **5** | **3 张** | 同上 | 中：硫磺黄石材 | 极低成本 |
| **S6** | **GoTD soulblight + whistlecane 族** | **14** | **8 张** | 同上 | 中高：紫黑废墟材质 | **34/34 张 16×16、零半透明零动画** |
| **S7** | **SD trim 族**（8 木种） | **8** | **8 张** | 纯立方 | 低中：抽屉边框 | `mangrove_trim` 不存在（实测） |
| **S8** | **BOP 温泉/玫瑰石英** | **4** | **12 张** | 纯立方 | 中：温泉景观点 | 贴图多于方块（多面） |

**S 档合计：107 个方块 / 79 张贴图**。全部满足：
- `blocks-data.js` **末尾追加**（不清档，v3.19 的 `fingerprintOfPrefix` 机制）
- 贴图进 `assets/textures/` → `npm run atlas` → `npm run icons`
- 默认进背包（用户既有裁定）
- **Tier 2**（数据契约门禁），不碰热路径 ⇒ **不跑 bench**
- atlas 从 222 tile 加到 ~301，占用从 11.7% 到 ~15% ⇒ 宽松

### 11.3 A 档：不碰地形，但吃 cutout 容量，**必须先重测峰值**

| 序 | 内容 | 方块数 | 独立贴图 | 风险点 |
|---|---|---|---|---|
| **A1** | **BOP 13 树族**（log/wood/planks/leaves/sapling/slab/stairs） | **89** | **69 张** | 树叶走 cutout；☠️ **`cullMode:'cutout'` + `opaque:true` 必须同时写**（漏后者面数 ×7.78） |
| **A2** | **BOP stripped 变体** | **26** | **26 张** | 纯立方，但跟 A1 一起做才有意义 |
| **A3** | **BOP 单格 cross 花草** | **33** | **42 张**（40 张 16² + 2 动画） | 吃 cutout；密度需按本仓飞地 1.5% 口径而非 BOP 原值 |
| **A4** | **FD 箱袋族**（crate/rice_bag/straw_bale…） | **11** | **27 张** | 纯立方，低风险；贴图多因六面异图 |
| **A5** | **FD 野菜族**（wild_*） | **8** | **9 张** | cross，吃 cutout |
| **A6** | **FD 橱柜族**（11 木种） | **11** | **44 张** | `orientable` 立方，低风险 |
| **A7** | **UG 三木族**（grongle/smogstem/wigglewood） | **21** | **15 张** | 树叶同 A1；实测 **1 张含半透明**需单独定通道 |

☠️ **A 档的共同前置**：按**最坏 seed × vd12** 重测 cutout 峰值。
现状 38.3%（842,600 / 2,200,000）看似宽裕，但飞地那次实测证明：
**vd8 下 3.945% 只 66.3%，vd12 最坏窗口却 107.3% 破门** ⇒ 不能只看 vd8。

### 11.4 B 档：需新几何或新机制（技术可行，成本上一档）

| 内容 | 体量 | 缺什么 |
|---|---|---|
| **UG 墓穴单片结构** | 98 片 / 30261 格，79.0% 零新几何 | 需 `apply.js` 新阶段 2.6x + 落地验收（Tier 1+4）。**jigsaw 拼接不要做** |
| **BOP 两格高植物** | 12 个 / 28 张 | 本仓 cross 是单格；需两格高机制或只做下半格 |
| **Flower Patch** | 16 个 / 贴图全 vanilla | `patch2/3/4` 几何；可复用 `crossQuads()` 平移复制 |
| **栅栏 / 墙** | BOP 13+4 / UG 3+7 | 需连接判定；本仓 `handrail` 形状不同 |
| **转角楼梯** | 67 个楼梯均含 inner/outer | 本仓只有 straight |
| **实体皮肤（Creeper/Enderman Overhaul）** | co 27 geo/18 anim/49 tex；eo 29/15/49 | 本仓已有 `creeper-renderer.js` + geckolib 烘焙链（`java-model-parse` / `molang-eval`）⇒ **可接**，但属玩法改动 |

### 11.5 D 档：不建议（碰①或②，技术理由而非许可）

| 内容 | 为何不建议 |
|---|---|
| **BOP 69 个 biome** | 改 biome 集 ⇒ 42 src + 22 测试重标定；还要同步 `ocean.js` 的 TSL 同构（红线 1） |
| **BOP 树形算法** | 树冠在 16 个 `.class` 里，config 只有高度/宽度；而本仓已有 `spruceCrown`/10 档杜鹃/巨树 ⇒ **不缺算法，只缺材质** |
| **UG 独立维度 + 传送门** | `has_ceiling:true` / `has_skylight:false` / `fixed_time:18000` 与本仓 skylight 垂直不衰减（红线 11）相背 |
| **Valhelsia 748 件家具** | 41 模板 / 366 elements（均 8.9）技术上可接 `blockbench-geometry.js`，但：556 张 **32×32** + 26 张 48×48 贴图、748 项背包、需连接态（table 有 16 方向变体）⇒ **投产比最低** |
| **Mekanism / AE2 工业链** | 与本仓定位正交（同 minecolonies 玩法层的判断） |
| **配方 / KubeJS 脚本** | 本仓无合成系统 |

### 11.6 推荐的最小第一步

**S1 + S2：44 个方块 / 24 张贴图**。
理由：一次把「烘焙链 → atlas → icons → 背包 → 门禁」跑通，
且**零新几何、零新 biome、零热路径改动**⇒ Tier 2 即可验收，不跑 bench。
跑通后再上 A1 树族（观感收益最大的一步）。

### 11.7 本节新增数字的测量口径（与 §2/§3 不同，别混）

§2 数的是 **blockstate 个数**（含花盆/按钮/告示牌等不可放置变体）；
本节数的是 **按族归并后的独立贴图张数**（slab/stairs 复用 planks）。
☠️ **贴图必须从 blockstate → model → parent 链 → `textures` 真实解析**，
不能按方块名猜文件名：实测 `barley` 的贴图是 `barley_bottom`/`barley_top`（两格高），
按名猜会漏 10 个。且 vanilla 引用要回落 minecraft-assets-1（`watergrass` 用的是
`minecraft:tall_grass_bottom/top`，在模组目录里找不到）。

---

## 12. 🏰 建筑迁移清单（2026-12-02 第二轮，回答「有什么建筑可以迁」）

> **范围补全**：初稿只取 17 个 jar（选法偏「有方块内容」），本轮补取 6 个建筑类模组
> （Comforts / FramedBlocks / Sawmill / KleeSlabs / Structure Essentials / Valhelsia Core），
> 共 **23 个 jar** 全量普查。新取的 6 个里 **只有 Sawmill 有建筑**（11 片），
> 其余零 NBT（FramedBlocks 206 blockstate 但全是框架块，Comforts 33 个睡袋/吊床）。
> ☠️ **CurseForge CDN 对含 `+` 的文件名要 URL 编码**：`comforts-neoforge-9.0.1+1.21.jar`
> 直请 **403**，改 `%2B` 后 **200**。

### 12.1 全量建筑存量（125 片 / 7 个模组）

| 模组 | 片数 | 非空气格合计 | 本仓已有方块 | 缺贴图 | 需新几何 | 性质 |
|---|---|---|---|---|---|---|
| **The Undergarden** catacombs | 77 | **27,202** | 0.1% | 93.7% | 5.6% | 地下墓穴（jigsaw 拼接） |
| **Ars Nouveau** wilden_den | 5 | **25,537** | **66.9%** | 31.5% | **1.6%** | 地上塔楼（上下两段） |
| **Sawmill** 村庄房 | 11 | **3,061** | **65.4%** | 28.3% | 6.0% | 5 biome × small/medium/big |
| **UG** forgotten_vestige/depthrock | 15 | 2,295 | 0.0% | **99.6%** | **0.4%** | 小遗迹（拱门/脸/房） |
| **UG** forgotten_vestige/shiverstone | 6 | 764 | 0.0% | **100%** | **0%** | 同上，只换石材 |
| **Farmer's Delight** 堆肥房 | 5 | 745 | 39.2% | 38.5% | 21.6% | 5 biome 村庄房 |
| **Forbidden & Arcanus** nipa | 2 | 348 | **83.0%** | 17.0% | **0%** | 棕榈小屋 + 悬浮变体 |
| **Waystones** 传送碑 | 3 | 328 | 65.4% | 33.8% | **0%** | 6×6×6 小碑 |
| Guard Villagers | 1 | 1 | — | — | — | 铁傀儡实体，**非建筑** |

**三档缺口的定义**（格数加权，不是种类数）：
① 本仓已有该方块（同名或明确等价，沿用 minecolonies 探针的 RENAME 思路）；
② 本仓有该形状、只缺贴图（加一行声明 + 一张 16×16）；
③ 本仓没该形状（需新几何）。功能块（jigsaw/structure_void）单列丢弃。

### 12.2 ✅ 推荐排序（按「缺口小 × 观感收益」）

#### 🥇 B1：UG forgotten_vestige 小遗迹 —— **缺口最小，但是管线验证载体而非内容亮点**

**21 片 / 3,059 格**，分三种零件：
```
arch_1..6   2×7×12 ~ 10×7×12   48~252 格   **单一方块**（depthrock_bricks 或 shiverstone_bricks）
face_1..3   3×6×3 ~ 4×6×7      45~62 格    4 种方块
house_1..6  9×6×9 ~ 13×10×13   123~363 格  4~5 种方块
```
depthrock 的 15 片需 7 种方块（其中 `depthrock_brick_wall` 10 格需新几何，占 0.4% ⇒ 可丢弃）。
**与 §11 的 S2/S4 石材族完全复用** ⇒ 建议合在一起做。

##### ☠️ B1 的两处更正（2026-12-02 第三轮，解出真实几何后）

初稿写「烘 1 张贴图 → 6 座拱门」，**两个说法都不准**。当时我只按文件名 `arch_*`
直译，**没看过体素**。把 6 片解成网格并沿 x 投影后：

**更正①：不是 6 座拱门，是同一座门框的 6 个残破变体。**
```
arch_6（最完好，10×7×12，252 格）    arch_1（薄墙版，2×7×12，68 格）
 y=6 .##########.                    y=6 .###....###.
 y=5 ############                    y=5 ####....####
 y=4 ##........##                    y=4 ##........##
 y=3 ##........##                    y=3 ##........##
 y=2 ##........##                    y=2 ##........##
 y=1 ##........##                    y=1 ##........##
 y=0 ##........##                    y=0 ##........##
```
形状 = **两根立柱 + 顶部横梁**，中间 8 格宽 × 5 格高的通道。
`arch_2`/`arch_5` 是**半边塌掉**的版本，`arch_3` 只剩 5 格高的碎墙
⇒ 同一座门的**完好度序列**，不是六个不同建筑。

**更正②：想要原版观感需 2 张贴图，不是 1 张。**
`processor_list/forgotten_vestige_degradation.json` 实测：
**25% 概率把 `shiverstone_bricks` 换成 `cracked_shiverstone_bricks`**
（depthrock 同口径，另 `cloggrum_block` 50%）⇒ 只烘完好砖会丢掉风化观感。

##### ☠️ 定位修正：本仓已有同类物，而且大得多

实测 `assets/structures/cloudland_arch_01~05`（空岛拱门，5 个）：
| 本仓已有 | 格数 | bbox |
|---|---|---|
| `cloudland_arch_01` | **1,480** | 19×32×36 |
| `cloudland_arch_05` | 640 | 9×11×16 |
| UG shiverstone arch_1..6 | 48~252 | 2×7×12 ~ 10×7×12 |

⇒ **它的价值不是「本仓没有拱门」，而是「多一套冷灰石材 + 残破序列」**。
实测配色：`shiverstone_bricks` 均值 **RGB(66,76,79)**（冷灰蓝）
vs `depthrock_bricks` **RGB(41,53,38)**（暗绿）⇒ 两套石材是同一批几何换配色。
官方中文名（`zh_cn.json` 实测）：shiverstone = **寒栗石**，shiverstone_bricks = **寒栗石砖**。

⇒ **B1 的真实定位：最便宜的「烘焙链验证载体」**（单一方块调色板、零新几何、零功能块），
**不是观感亮点**。若目标是「地图更好看」而非「先验证管线」，**建议跳过 B1，直接从 B2 或 S1 起步**。

#### 🥈 B2：Ars Nouveau Wilden Den —— **体量最大且 66.9% 已有方块**

☠️ **5 片不是 5 座建筑**（实测）：
- `wilden_den_bottom` 38×6×40，4,398 格
- `wilden_den_top` 38×20×40，5,286 格
- 另三片 `top_defender/hunter/stalker` 尺寸**完全相同**、格数差 ≤12，
  逐方块对比后**只差 `minecraft:vine` 一种**（479 → 485/473/474）
  ⇒ 它们是**同一座塔的 4 个藤蔓变体**，不是 4 座。

⇒ **完整体量 38×26×40，合体 ≈ 9,684 格**（bottom 4398 + top 5286）。
比本仓 `ruined_citadel`（288,744 格）小一个量级，比 `jungle_fortress`（≈30,000）小 3 倍。

**缺口只 10 种贴图 + 1 种新几何**：
```
缺贴图: minecraft:mud 2832 / ars:stripped_green_archwood_log 2080 / minecraft:coarse_dirt 2044
        minecraft:cave_vines_plant 616 / hanging_roots 252 / cave_vines 96 / cobweb 92
        spore_blossom 16 / ars:archwood_chest 9 / ars:ritual_brazier 4
需新几何: minecraft:tall_grass 416 格（1.6%，可用本仓 short_grass 顶替或丢弃）
```
☠️ **前三种占缺口的 86.5%**（mud + archwood_log + coarse_dirt = 6,956 / 8,041）
⇒ **只烘这 3 张贴图就能把覆盖率从 66.9% 拉到 94.1%**。
`cave_vines` / `hanging_roots` / `cobweb` 本仓有 `vine` 可近似。

**worldgen 口径**（实测 `guardian_wilden_den.json`）：
`step: surface_structures` / `terrain_adaptation: beard_thin` / `start_height: absolute 0`
/ `project_start_to_heightmap: WORLD_SURFACE_WG` / `biomes: #c:is_coniferous`
⇒ **它是地表建筑、贴 heightmap 落地、beard_thin 做基座过渡** ——
与本仓丛林要塞的「石墩托底 + 裙边过渡」同构，**可直接复用那套手法**。

#### 🥉 B3：Sawmill 11 座村庄房 —— **城市肌理最对口**

```
snowy_medium   9×9×9    413 格      taiga_medium  9×9×11   391
taiga_big      9×10×10  351        savanna_big   9×10×10  331
plains_small   10×9×9   329        plains_medium 8×8×10   320
snowy_small    8×8×7    279        desert_big    9×6×10   255
desert_small   7×5×10   144        taiga_small   7×6×6    136
savanna_small  6×5×7    112
```
**5 个 biome × small/medium/big**（缺 snowy_big / plains_big / desert_medium / savanna_medium）。
单座只 112~413 格 ⇒ **比本仓现有撒布物（house/pavilion）同量级**，genP95 风险低。
65.4% 已有方块；缺 25 种贴图（oak_stairs 182 / smooth_sandstone 161 / acacia_slab 64…）
+ 25 种新几何（栅栏/活板门/墙/地毯/旗帜，共 ≈220 格 = 6.0%）。
⚠️ **新几何种类多但格数少** ⇒ 可先丢弃那 6% 落地，观感损失小。
**与 minecolonies 报告的城市肌理需求对口**（本仓城市无道路/广场/码头）。

#### B4：Waystones 传送碑（3 片 / 328 格）

6×6×6，**零新几何**，只缺 3~4 种贴图（stone_brick_stairs 56 / polished_andesite 32 / waystone 4）。
⚠️ `waystone_waterlogged` 216 格是**水淹变体**（同一座碑泡在水里），不是另一座。
⇒ 实际只 **2 座**（普通 + 沙漠）。本仓已有传送点机制 ⇒ 可当传送点的视觉锚。

#### B5：Forbidden & Arcanus nipa 棕榈小屋（2 片 / 348 格）

7×10×7（164 格）+ 7×14×7 悬浮变体（184 格）。
**83.0% 已有方块、零新几何**，只缺 8 种贴图（oak_wood 32 / coarse_dirt 13 / 四种郁金香各 2…）。
⇒ **极低成本**，且悬浮变体与本仓天空树/云岛同构。

#### B6：Farmer's Delight 堆肥房（5 片 / 745 格）

5 biome 各一座，118~252 格。但 **21.6% 需新几何**（栅栏 129 格 / 砂岩墙 33 / 活板门 14）
⇒ 比例高于 Sawmill，且缺 20 种贴图 ⇒ **投产比不如 B3**。

#### B7：UG catacombs 地下墓穴（77 片 / 27,202 格）

按房间类型分组（实测）：
```
other     44 片 /  8,064 格   interior/chest/cell…
3way       7 片 /  2,477 格   3way(495) 3way_candle(347)…
4way       6 片 /  4,369 格   4way_arches3(1140) 4way_arches2(1016)…
entrance   5 片 /  2,179 格   entrance1..4(393~472)
room       5 片 /  2,002 格   room1(1000) room2(306)…
big        3 片 /  2,693 格   big_bend_morgue(1041) big3way(841)
stair      3 片 /  2,552 格   stair(1346) staircase_tall(789)
altar      2 片 /  1,825 格   altar_pool(1286) altar(539)
1way/2way  2 片 /  1,041 格
```
☠️ **它是 jigsaw 拼接结构**（`size:15` / `max_distance_from_center:116`）
⇒ 单片可独立落地，但**完整墓穴需自实现拼接**。
93.7% 缺贴图（但集中在 depthrock 族，**6 张贴图覆盖 85%**，见 §11 S2）；
5.6% 需新几何（墙 699 / 栏杆 362 / 蜡烛 127 / 栅栏 96…）。
⇒ **建议先取 entrance / room / altar 三类共 12 片当独立地下结构**，不做拼接。

### 12.3 不建议的建筑

| 内容 | 理由 |
|---|---|
| Guard Villagers `iron_golem.nbt` | 1×3×1 / 1 格，是**实体生成模板**不是建筑 |
| FramedBlocks 206 blockstate | 全是「框架块 + 填入任意材质」的容器机制，与本仓单一权威相背 |
| Comforts 33 blockstate | 睡袋/吊床，需玩家交互状态机 |
| UG 独立维度与传送门 | `has_skylight:false` / `fixed_time:18000` 与红线 11 相背（同 §11.5） |

### 12.4 推荐的最小第一步（建筑向）

☠️ **初稿推荐 B1-shiverstone 作第一步，已按 §12.2 的更正降级**：
它是同一座门框的 6 个残破变体（不是 6 座）、需 2 张贴图（不是 1 张，因 25% 风化替换），
且本仓 `cloudland_arch_01` 已有 1,480 格的同类拱门 ⇒ **它是管线验证载体，不是观感收益**。

**按目标分两条：**
- **目标是「先跑通烘焙链」** ⇒ B1-shiverstone（2 张贴图 + 2 个方块 → 6 个残破变体 / 764 格），
  单一方块调色板、零新几何、零功能块 ⇒ 最低风险。
- **目标是「地图更好看」** ⇒ **直接 B2 Wilden Den 的 3 张贴图**
  （mud / stripped_green_archwood_log / coarse_dirt）→ 覆盖率 66.9% → **94.1%**，
  得到一座 38×26×40 / 9,684 格的完整塔楼；或 **S1 三色砂岩**（30 方块 / 18 贴图）。

### 12.5 本节未核的

1. **没跑真实 mesher**：所有「零新几何」是按形状分类判的，未实测顶点数与容量。
2. **genP95 未测**：单片格数小 ≠ 落地便宜（飞地裙边的教训）。
3. **朝向未核**：台阶/栏杆的 facing→orient 必须用真实 mesher 实测定（AGENTS.md 硬规则），
   本轮只数了格数，**没做朝向映射**。
4. **RENAME 表是保守手写的**（≈70 条），不是穷举 ⇒ 「已有方块%」是**下界**，
   真实覆盖率可能更高（例如 `minecraft:mud` 本仓有 `mud_bricks` 但无 `mud`，未计入）。
5. **jigsaw 拼接未实现也未估工**。
6. **剩下 88 个模组未取**（111 − 23）：绝大多数是 UI/性能/库/工业类，
   但**没逐个验证它们零建筑** ⇒ 不能断言「已穷举全包建筑」。

---

## 13. 🎯 Wilden Den 落地成本与选址实测（2026-12-02 第四轮）

> 回答用户：「既然是大型建筑，迁移难度应该不大？成本如何？适合生成在哪里？
> 森林中央合理吗，还是必须相对平坦？」

### 13.1 ☠️ 先纠一个推断：「体量大 ⇒ 难度不大」不成立

难度不取决于体量，取决于**地形平整度要求**与**容量**。
而且它**比本仓现有大结构小一个量级**：

| 结构 | 格数 | bbox | palette |
|---|---|---|---|
| `ruined_citadel` | 288,744 | 107×63×110 | 34 |
| `burning_arena` | 115,381 | 85×80×85 | 20 |
| `jungle_fortress` | 81,238 | 159×33×155 | 13 |
| `giant_pyramid` | 16,207 | 49×24×49 | 3 |
| **Wilden Den（合体）** | **9,684** | **38×26×40** | **19**（两片并集，含 air）|

⇒ 它是这批里**最小的**（比丛林要塞小 8.4×，比废弃堡垒小 29.8×）。
「大型」是相对 §12 那些 100~400 格的村庄房而言，不是相对本仓地基级大结构。

### 13.2 ☠️ 关键发现：它自带土墩，**不是平地地基**

实测 `wilden_den_bottom` 的 y=0：**只有 462/1520 格实心（30.4%），而且全是 `minecraft:dirt`**。
沿中心线（x=19）的剖面（`D`=dirt，`B`=其他方块）：
```
y=5 DDDDDDBBBB............B..........BBDDDD.
y=4 DBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBD.
y=3 .DDDDBBBBBBBBBBBBBBBBBBBBBBBBBBBBBDDDD..
y=2 .....DBBBBBBBBBBBBBBBBBBBBBBBBBBBD......
y=1 ......DBBBBBBBBBBBBBBBBBBBBBBBBBD.......
y=0 .......DDDDDDDDDDDDDDDDDDDDDDDDD........
```
⇒ **它是一个圆形土丘，底部逐层放宽**（462 → 550 → 636 → 988 → 1098 格），
建筑本体从 y=1~5 开始（实测建筑起点 min=1 / p50=2 / p90=4 / max=5）。
⇒ **土墩只能吸收 1 格起伏**（建筑起点最小值），而 FOREST 实测 span p50=8。

原版靠两个机制解决，本仓都没有：
- `project_start_to_heightmap: WORLD_SURFACE_WG`（贴 heightmap 落地）
- `terrain_adaptation: beard_thin`（基座过渡：把结构下方地形抬到结构底）

### 13.3 本仓各 biome 在 38×40 窗口内的真实起伏

用**真实 `generateHeight` + `getBiome`**（不自己造公式），8 seed × 滑窗，
只统计**纯 biome 窗**（与 `jungleFortressCandidateValid` 同口径）：

| biome | 窗口数 | span p10 | p50 | p90 | max | span≤3 | span≤6 |
|---|---|---|---|---|---|---|---|
| FOREST | 16,695 | 4 | **8** | 12 | 16 | 7.1% | 34.1% |
| PLAINS | 15,656 | 4 | **8** | 11 | 16 | 5.7% | 32.7% |
| DESERT | 14,964 | 2 | **4** | 6 | 8 | **39.4%** | **95.6%** |
| AZALEA | 175 | 6 | 8 | 11 | 14 | 0.0% | 13.1% |

☠️ **PLAINS 并不比 FOREST 平**（p50 都是 8）—— 因为 `TERRAIN_HEIGHT_PARAMS` 只给
DESERT（×0.5）与 SWAMP（×0.3）乘了压平系数，FOREST/PLAINS 共用同一高度场。
⇒ **「找块平原就行」是错的**；真正平的只有 DESERT。

### 13.4 三档落地方案实测（10 seed，同丛林要塞的对照口径）

判据：**露空列** = 最低实心格下方是空气（需墩）；
**埋建筑格** = 非 dirt 实心落在地表以下（不可接受）；
**埋土格** = dirt 落在地表以下（可接受，土埋土）。

| 方案 | 露空列（均） | 埋建筑格（均） | 第三项（均） | 结论 |
|---|---|---|---|---|
| **A：整体对齐 p75** | **691** | 100 | 埋土 230 | ❌ 大面积悬空 |
| **B：整体对齐 min** | 53 | **2,427** | 埋土 1,147 | ❌ 建筑被埋 |
| **C：逐列贴合 + 墩** | **0** | **0** | 墩 **2,363 格** | ✅ 选定 |

10 seed 逐个（span 5~11）：C 档**全部 0 露空 / 0 埋建筑**，墩量 1,507~3,211 格。
⇒ **与丛林要塞当年的结论同形**（那里也是「整形压平+缓坡」胜出，
「只清占用列」与「整体架高」均被实测否定）。

### 13.5 ⇒ 直接回答「森林中央合理吗」

**合理，而且原版就是森林。不需要平地，但必须做基座整形。**

原版 worldgen 实测（**实测只 3 个定义**：guardian / hunter / stalker）：
```
hunter / stalker : biomes = #minecraft:is_forest
guardian         : biomes = #c:is_coniferous   ← 针叶林
step             : surface_structures
start_height     : { absolute: 0 } + project_start_to_heightmap: WORLD_SURFACE_WG
terrain_adaptation: beard_thin
size: 3 / max_distance_from_center: 80
```
⇒ 它**本来就是森林建筑**，且靠 `beard_thin` 而非选址平整度解决起伏。
用户直觉「森林中央」与原设一致；「必须平地」这个担心**不成立**。

⚠️ 但本仓落地有两个额外约束（原版没有）：
1. **要避开树冠**：本仓 FOREST 有巨树/杜鹃（阶段 2.8/2.85 在结构之后）
   ⇒ 必须像丛林要塞那样登记**植被管理区**，否则树冠打穿塔顶。
2. **要避让既有大结构**：38×40 占地比它们小，但 AABB 冲突判定仍要做。

### 13.6 成本估算

| 项 | 量 | 依据 |
|---|---|---|
| **贴图** | **3 张**就能把覆盖率 66.9% → **94.1%** | §12.2 B2（mud / stripped_green_archwood_log / coarse_dirt 占缺口 86.5%）|
| 贴图（全） | 10 张 | §12.2 B2 缺口表 |
| 新方块声明 | ≈10~14 行 | 同上 |
| 新几何 | **1 种**（`tall_grass` 416 格 = 1.6%） | 可先丢弃，零 mesher 改动 |
| 墩（运行时生成） | **均 2,363 格/座** | §13.4 C 档实测 |
| 顶点（立方近似） | **38,768**（9,692 暴露面 × 4） | §13.7 |
| 烘焙链 | 现成 | `tools/nbt-reader.mjs` + `bake-ruined-citadel.mjs` 模板 |

**难度定位：中等。低于丛林要塞，高于一个普通村庄房。**
- 比丛林要塞低：体量小 8.4×、palette 19 vs 13、墩量 2,363 vs 它的 18.4~21.3 万格挖方
- 比普通村庄房高：需 **两片合体**（bottom+top）+ **基座整形** + **植被管理区**

☠️ **真正的成本大头不是贴图，是基座整形与植被避让** ——
两者都有丛林要塞的现成实现可参照（`jungle-fortress-terrain.js` 的
`jfSkirtFieldCached` / `jungleFortressSurfaceYAt`），**但那套是为 159×155 方形地基写的，
38×40 圆形土墩不能直接复用**（包络场的「边缘环列」假设不同）。

### 13.7 容量影响（立方近似，**未跑真实 mesher**）

实测暴露面 **9,692** ⇒ 立方近似 **38,768 顶点**。
参照：cutout 通道实测剩余 **1,357,400 顶点**（§3.3）⇒ 单座占剩余的 **2.9%**。
⇒ **单座不可能破门**；但若像村庄房那样**每区域撒多座**，需重测。
⚠️ 这是立方近似：真实 mesher 的台阶/半砖会产生更多面，**估值是下界**。

### 13.8 建议选址（结合本仓现有布局）

| 选项 | 理据 | 风险 |
|---|---|---|
| **✅ FOREST 内撒布（推荐）** | 与原版 `is_forest` 一致；用户直觉也指向这里 | 需植被管理区 + 墩 |
| ⚠️ DESERT | 实测最平（span p50=4，95.6% ≤6）⇒ 墩量最小 | **与原版语义不符**（它是森林妖巢），且沙漠已有金字塔/竞技场 |
| ❌ 要求 span≤3 的窗 | FOREST 只 **7.1%** 窗口满足 ⇒ 选址稀疏、很多 seed 找不到 | 同「稀疏特征需窗口落在特征上」的坑 |

**推荐：FOREST 内撒布 + 逐列墩贴合，不设平整度门**（只设干燥 + 纯 biome + AABB 避让）。
实测 3 个定义里 **2 个是 `is_forest`、1 个是针叶林** ⇒ 本仓可用 FOREST + 针叶植被带分档。

### 13.9 本节未核的

1. **没跑真实 mesher**：38,768 顶点是立方近似，台阶/半砖会抬高它。
2. **genP95 未测**：墩 2,363 格/座是运行时写入，未测它对 8ms 预算的影响。
3. **朝向未映射**：它含 `stripped_green_archwood_log`（轴向）与楼梯，
   必须用**真实 mesher 实测**定 facing→orient（AGENTS.md 硬规则）。
4. **beard_thin 未实现**：§13.4 C 档是我自己写的逐列贴合模拟，
   **不是原版 beard_thin 算法**（后者还会把周围地形平滑抬升）。观感会有差异。
5. **两片合体的接缝未验**：bottom 顶层 y=5 与 top 底层 y=0 都是部分实心，
   实测两者格子数 664 vs 468 ⇒ **不是简单堆叠**，需逐格对位验证。
6. **variant 的玩法差异未比**：只比了 vine 计数（§12.2），
   原版靠 `spawn_overrides` 刷不同怪（hunter/stalker/guardian）。
7. **只找到 3 个 worldgen 定义**（guardian/hunter/stalker），但结构目录有 5 片 NBT
   且含 `wilden_den_top_defender` ⇒ **defender 变体的入口未找到**（可能在 template_pool 里）。
   不影响形态结论（四片 top 尺寸相同、只差 vine），但刷怪表不完整。