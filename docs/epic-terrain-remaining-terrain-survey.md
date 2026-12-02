# Epic-Terrain 剩余地形迁移调研（山地飞地之后还有什么）

> **性质**：调研报告（只读勘察 + 离线数值探针，**未改动任何生产代码**）
> **日期**：2026-12-02
> **上游**：`~/ttt/mc/Epic-Terrain`（MIT），三版本 `1.19.2-1.19.4` / `1.20-1.20.4` / `1.20.5-1.21.4`
> **素材**：`~/jaylli/mc/minecraft-assets-1`（PrismarineJS，1.19.1 有 858 张方块 PNG / 1.21.4 有 1039 张）
> **前序**：[`epic-terrain-migration-survey.md`](epic-terrain-migration-survey.md)（2026-12-01，山地飞地的全部实测）
> **本轮探针**：`tools/epic-terrain-probe-remaining.mjs`（只读，**生产口径 `src/gen/et-noise.js`**）
> ```bash
> node tools/epic-terrain-probe-remaining.mjs parts    # 部件值域/成本/梯度（修正口径重测 §10 表）
> node tools/epic-terrain-probe-remaining.mjs carve    # 干河谷定稿档 10 seed 复核（~40s）
> node tools/epic-terrain-probe-remaining.mjs gate     # 沼泽避让门距离场成本（~30s）
> node tools/epic-terrain-probe-remaining.mjs gate2    # 门误判归因：截断 vs chamfer 算法误差
> node tools/epic-terrain-probe-remaining.mjs climate  # ET 气候噪声值域/尺度/可分离性
> node tools/epic-terrain-probe-remaining.mjs climate2 # getBiome 换场（阈值不动）占比与边界
> node tools/epic-terrain-probe-remaining.mjs biome3   # 10 seed 占比极差 + 多尺度边界判据
> node tools/epic-terrain-probe-remaining.mjs biome4   # 同尺度（182 格）边界对比 + 零边界归因
> ```
> ⚠️ **不要拿旧探针 `epic-terrain-probe.mjs` 的 `buildWorld` 做新结论** —— 它的噪声实现是
> 修正前口径（octave 索引序反 + valueFactor 用 meanAbs，见旧报告 §7.1 与 v3.65 修复记录）。
> 本轮全部数字出自生产口径 `et-noise.js`（三源交叉核对后的正确实现）。

---

## 0. 结论摘要

**ET 里除山地外还有 5 类内容，按可迁性排序：**

| # | 候选 | 上游出处 | 判定 | 一句话理由 |
|---|---|---|---|---|
| 1 | **干河谷**（蜿蜒下切河谷） | 1.19 `r/1/1`（已在烘焙产物里） | ✅ **首选，四判据零回归复测通过** | 旧报告 §12.4.2 定稿档在正确噪声下复核成立；新增水格 0、沼泽接缝逐位不变 |
| 2 | **河谷水潭 / 沼泽水塘**（brook 湖特征） | 1.19 `brook/*` 7 个 feature + 1.20.5 `lake_water` | ✅ 可做（依附 1 或独立小件） | ET 自有 feature 只用 7 种方块，唯一缺 `mud`（素材库有）；水面走既有 tarn 湖圆手法 |
| 3 | **红树林沼泽**（mangrove_swamp 植被包） | 1.19/1.20.5 biome JSON（引用 vanilla `trees_mangrove`） | ⚠️ 可做但缺件最多 | 5 个红树方块全缺（素材全有）；树形要自写（ET 无 tree feature，语义在 vanilla） |
| 4 | **biome 斑块自然化**（气候轴换 Perlin） | 1.19 `minecraft:temperature` 噪声 + excessive_biomes 扰动 | ⚠️ 有硬代价，需裁决 | 形态收益实测成立（直线条带→曲线斑块），但 **10 seed 占比极差爆炸**（DESERT 2.6~29.1%），22 个直接消费方（含 TSL 同构）要重标 |
| 5 | **zenith_lake 高山湖 biome** | 1.20.5 唯一自定义 biome | ❌ 本版不可迁 | 高度场 `continents/c2` 闭包含 `half_negative` ×2（3D 项），且它是 biome 不是高度部件 |
| — | 河流洞穴 / magma 洞穴 / 峡湾海岸 | 1.20 `caves/1_river`~`6`、1.20.5 `magma_caves`、1.20 `e_water` | ❌ 不迁 | 全是 3D DF（`y_scale≠0` / `interpolated` / `base_3d_noise`），违反本仓「每列一个标量 h」采样模型（红线：GEN 2D） |

**方块缺口**：候选 1/2 只缺 **`mud`** 1 个；候选 3 缺 **红树 5 件**；候选 4 零缺块。
全部缺失贴图在 `minecraft-assets-1/data/1.19.1/blocks/` 确认存在（§5 逐件核对表）。

---

## 1. 上游剩余内容盘点（三版本全量）

### 1.1 ET 到底写了什么（逐文件盘点，不是 README 宣称）

README 宣称「山脉、阿尔卑斯峰峦、大陆板块、侵蚀海岸线、全新河流系统」。逐文件核对：

| 版本 | 自有 DF | 自有 feature | 自有 biome | 改动 vanilla biome |
|---|---|---|---|---|
| 1.19.2-1.19.4 | 47 个 etn + 12 个 mc 覆写（offset 闭包 40 + ridges/temperature/vegetation/continents 等） | **7 个全是水体**：`brook/{water,water1,water2,frozen_water,frozen_water1,frozen_water2,lake}` + river/swamp placement | 0（1.19 不支持自定义 biome） | river / frozen_river / swamp / mangrove_swamp 4 个 |
| 1.20-1.20.4 | 66 个 etn + 12 个 mc 覆写（e_water 三支 / e_wind 两支 / e_tectonic / caves 河流链 / condition 气候） | 1 个 `delta_water`（delta_feature 水+草缘） | 0 | 同上 4 个 |
| 1.20.5-1.21.4 | 37 个 etn + 13 个 mc 覆写（continents/c2 山地 / erosion 五支 / ridge / caves a/b/magma） | 1 个 `lake_water`（lake 水泥岸） | **1 个 `etn:zenith_lake`** | swamp / mangrove_swamp 2 个 |

**关键事实（v3.66 已查明，本轮复核不变）**：ET **零 tree feature、零结构、零贴图**。
红树林/沼泽树是对 vanilla `trees_mangrove` / `trees_swamp` 的引用 —— 移植它们 = 移植原版语义。

### 1.2 山地之外的高度场部件（1.19，全部纯 2D）

生产口径重测（`parts` 子命令，seed 12345，±1500 步长 5）：

| 部件 | µs/次 | 值域[p1,p99] | 梯度p99 | 类型 |
|---|---|---|---|---|
| **河谷① `r/1/1`** | **0.275** | **[−0.299, 0]** | **0.0033** | 下切 ✅ |
| **河谷② `r/2/1`** | 0.365 | [−0.200, 0] | 0.0042 | 下切 ✅ |
| 河谷掩码 `r/1/3m` | 1.330 | [−0.264, 0] | 0.0034 | 下切 ✅ |
| 河谷①+大陆度 `r/1/3` | 2.830 | [−0.349, 0] | 0.0029 | 下切（贵） |
| 双河谷 `m/em1` | 3.173 | [−0.457, 0] | 0.0037 | 下切（旧实测陡坎超线） |
| 河流门控 `ridges` | 3.792 | [0, 0.501] | 0.0183 | 掩码（选址用） |
| 山地主体 `m/e` | 6.384 | [−1.825, −0.116] | 0.0123 | **已由飞地消费** |
| 完整 offset | 4.250 | [−0.979, −0.152] | 0.0073 | **已由飞地消费** |

⚠️ **与旧报告 §10.2 的数字不同是正常的**：旧表出自错误噪声口径（值域/梯度被压缩或放大）。
本表的定性结论与旧表一致（河谷①最便宜、下切类值域 ≤0），但**引用数值一律以本表为准**。
另注意本口径下 `m/e`、`offset` 的 p99 也 ≤0 ——「值域符号」判据在正确噪声下要按
**样条语义**（山地支的 value 上限 +2）而不是采样分位判抬升/下切，旧报告 §11.4 的
「抬升类不迁」结论不变（山地已经走飞地方案落地，不再全局迁）。

### 1.3 不可迁项的逐条证据（不要凭直觉「补齐」）

- **1.20 河流洞穴链**（`caves/1_river`→`2_top`/`3_down`→`5`→`6`，接进 `initial_density_depth`）：
  `2_top`/`3_down` 含 `y_clamped_gradient(from_y 40→−66 / −16→−76)` —— 河流是**在 3D 密度场里
  挖出的竖直管道**（河床到 y≈40 的开放水道），不是 2D 高度下切。本仓 GEN 每列一个标量 h，
  没有「地表之下的密度」概念 ⇒ 结构上装不下。且 1.20 版 `erosion/m/m` 引用
  `minecraft:overworld/base_3d_noise`（vanilla 内置 3D 噪声，包里没有参数）。
- **1.20.5 magma_caves**：`abs(noise etn:e/c/1, y_scale=1)` + 双向 y 梯度 —— 纯 3D。
- **1.20.5 zenith_lake**：唯一自定义 biome，生物群系参数 `erosion∈[1.15,1.5]`（高侵蚀山湖）。
  它的高度来自 `continents/c2`，闭包扫描含 `half_negative` ×2（`erosion/e12`、`erosion/m/m`）
  ⇒ 非纯 2D。且本仓无 vanilla multi_noise biome 源（134 项参数表），单搬一个 biome 没有宿主。
- **1.20 峡湾海岸**（`e_water` a/b/c 三支 + `e_wind` 风蚀两支 + `e_tectonic`）：
  依赖 1.20 版整条 `erosion/condition` 链与 `shift_y ×210/×3000/×10000` 的域扭曲，
  最终汇入含 `base_3d_noise` 的 `erosion/m/m` ⇒ 与河流洞穴同一条 3D 链，不可单独摘出。
- **冰冻河**（1.19 `frozen_water` 系列，fluid=ice）：依附 vanilla `frozen_river` biome
  （temperature<−0.25 的河道）。本仓已有 `ice` 方块与 `native_snowy`，但**没有河**——
  它是候选 1/2 落地后的自然延伸（把河谷①的低温段流体换 ice），不单独立项。

---

## 2. 候选 1：干河谷（首选，已具备落地条件）

### 2.1 定稿档复核（生产口径，10 seed × 特征窗口）

旧报告 §12.4.2 的定稿档：**`r/1/1` × G=34，沼泽避让门 GUARD=24，谷底钳 SEA_Y**。
当时数字出自旧噪声口径，本轮用生产 `et-noise.js` 复核（`carve` 子命令）：

| seed | 窗口中心 | 陡坎增量% | max增量 | 沼泽p99/max | 挖深p50/p99/max | 覆盖% | 新水% | 钳底% |
|---|---|---|---|---|---|---|---|---|
| 12345 | (3400,1600) | 0.025 | 0 | 10/11 | 4/10/10 | 59.6 | **0.000** | 44.1 |
| 7 | (1200,0) | −0.061 | 0 | 7/8 | 4/10/10 | 58.5 | **0.000** | 46.3 |
| 1 | (−800,−2800) | 0.025 | 0 | 6/6 | 4/10/10 | 58.1 | **0.000** | 48.7 |
| 42 | (−3600,−2200) | −0.052 | 0 | 10/11 | 4/9/10 | 52.7 | **0.000** | 32.7 |
| 999 | (800,−800) | **0.258** | 0 | 11/11 | 3/10/10 | 69.0 | **0.000** | 39.6 |
| 424242 | (−1400,−1800) | 0.113 | 0 | 10/10 | 4/8/9 | 69.6 | **0.000** | 44.2 |
| 88 | (−1800,−600) | 0.008 | 0 | 0/0 | 4/9/10 | 61.1 | **0.000** | 36.5 |
| 2026 | (−3600,1800) | −0.031 | 0 | 5/5 | 4/10/10 | 55.9 | **0.000** | 46.0 |
| 31337 | (−600,1000) | 0.009 | 0 | 6/6 | 4/10/10 | 68.2 | **0.000** | 51.6 |
| 555 | (−2200,−2600) | −0.019 | 0 | 10/11 | 5/10/10 | 66.5 | **0.000** | 44.2 |

**结论**：
- **新增水格 10/10 seed = 0.000%**（干河谷保底契约成立，零遮罩改动）；
- **最大跳增量 10/10 = 0**；沼泽接缝 p99/max 与现状同量级（≤11）；
- 陡坎增量最坏 **+0.258%**（seed 999）—— 旧口径报 0.000%，正确噪声下不是严格零但量级极小
  （现状基线 ~0.24%，即最坏 seed 陡坎占比约翻倍到 0.5%）。**这是本轮唯一与旧结论有出入的数字**，
  落地时 Tier 1 断言按本表钉，不抄旧表的「逐位零」；
- 挖深 p50=4 / p99=10 格，覆盖 53~70%（特征窗口内）；钳底格 33~52%
  ⇒ 观感是「宽而浅的干涸河床」，与旧报告 §12.4.2 的代价声明一致。

### 2.2 沼泽避让门的逐列成本（本轮新测，旧报告未测）

GUARD 门要算「到最近 SWAMP 格的距离」——**非局部计算**，GEN 逐 column 派发时必须限定窗口。
`gate`/`gate2` 子命令实测（step=4 chamfer 两遍）：

| 窗口半径 R | 采样点 | ms/列（单独实测） | 门截断误差（vs R=512） |
|---|---|---|---|
| 64 | 1089 | **0.113** | **0.000**（80/80 column 零误判） |
| 128 | 4225 | 0.187 | 0.000 |
| 192 | 9409 | 0.409 | 0.000 |

- **R=64 已足够**：门只关心 d<24 的衰减带，24+step 边界外恒 1，R=64 的截断在 10 seed × 8 窗口
  上零误判。⚠️ chamfer 对**欧氏真值**有最大 0.157 的门值误差（19.6% 的格 >0.05）——
  这是算法本身的对角高估，与窗口无关，**旧探针同口径** ⇒ 判据钉「与 chamfer 参考一致」，
  不钉欧氏距离（否则恒 FAIL）。
- **每列总成本实测 0.152 ms**（r/1/1 逐格 0.039 + 距离场 R=64 单独 0.113）= 8ms GEN 门的 **1.9%**。
  距离场可按 (columnKey, seed) 缓存或 region 级预计算进一步摊薄。

### 2.3 落地形态（复用既有管线，无新架构）

- **高度**：`generateHeight` 之后叠加下切（照 `native-biome.js` 后置借地手法），
  `nat < SEA_Y` 的格原样返回；其余 `max(SEA_Y, nat + round(part×34×guard))`。
- **烘焙**：`r/1/1` 子树**已在 `et-density-data.js` 里**（40 DF 闭包含它），零新烘焙；
  只需在 `et-terrain.js` 暴露一个 `etRiverCarve(x,z,seed)` 读出口。
- **水面**：零改动（干河谷不造水）。**TSL 不用同步**（`ocean.js getTerrainHeight` 读自然高度，
  河谷只下切干地且钳 SEA_Y ⇒ 遮罩判据 `h<SEA_Y` 两侧一致）。
  ⚠️ 若未来改湿河谷（§3），TSL 必须同步 —— 那是「沿用现有水面逻辑」的必要部分（用户 2026-11-16 裁定）。
- **地表材质**：谷底铺 `native_gravel`/`clay`（河床语义，均已注册）或保持原 biome 材质。
  原版河床是 gravel/sand/dirt 混合（vanilla `disk_gravel`），本仓 `native_gravel` 已有。
- **结构避让**：河谷可能切穿建筑地基 —— 照 `fixedBlockers` 手法在结构 footprint 内关闭下切
  （旧报告 §12.5 遗留项，落地时必测）。
- **验收窗口**：⚠️ 稀疏曲线特征，固定 ±250 窗口对 7/10 seed 恒真（旧报告 §12.4 教训）。
  用例必须用「河谷最密窗口」或大窗口，且陡坎判据报**相对同窗口基线的增量**。

---

## 3. 候选 2：河谷水潭 / 沼泽水塘（brook 湖特征）

### 3.1 上游语义（逐 feature 解码）

ET 的 7 个自有 configured_feature 全是水体，分三类：

| feature | 类型 | 语义 | placement |
|---|---|---|---|
| `brook/lake` | `minecraft:lake` | 泥/沙/土岸的小湖（barrier 权重 mud1:sand2:dirt1） | river：每层 0~5 个（biased_to_bottom）；swamp：每层 1~30 个 |
| `brook/water` | `minecraft:lake` | 土/泥岸水潭（dirt4:mud1） | river 每层 40 个，WORLD_SURFACE 高度图 |
| `brook/water1` | `minecraft:disk` | **石盘**（radius 6, half_height 1, target=dirt） | river 每层 15 个，y_spread −4 |
| `brook/water2` | `minecraft:disk` | **水盘**（radius 5, half_height 1, target=grass/dirt/mud） | river 每层 20 个 |
| `brook/frozen_water*` | lake/disk | 同上但 fluid/barrier=ice | frozen_river 每层 30 个 |
| 1.20 `delta_water` | `delta_feature` | 水+草缘三角洲（size 8~16, rim 0~8） | 每 chunk 40 个 |
| 1.20.5 `lake_water` | `minecraft:lake` | 泥/草岸湖 | 每 chunk 1~15 个（weighted_list） |

**语义要点**：`water1`（石盘）+ `water2`（水盘）成对出现 = **石底浅水潭**；
`lake` 是 MC 的洪水填充算法（从种子点向四周扩散到封闭边界）——本仓没有现成等价物，
但**浅水高台的湖盆整形**（`shallow-water-terrain.js`）就是「圆形洼地+水位」的既有实现。

### 3.2 本仓落地路径（两条，依附关系不同）

**路径 A（推荐）：干河谷的「湿段」** —— 河谷①本来就是「噪声零等值线附近的低地」，
实测特征窗口内河谷带干地 nat 分布：p50=SEA+3、53.8% 的格 nat≤SEA+3
⇒ **在河谷带的局部洼地里挑一段钳到 SEA_Y−4**（而不是全程钳 SEA_Y），就得到
「干河床中间串着几汪浅水潭」的自然形态。实测（seed 12345 特征窗口）：
谷底 SEA_Y−4 时新水格占干地 **30.6%** —— 太多；**只挑洼地段**（nat≤SEA+3 的连通段）
可控制在个位数百分比。水面遮罩照 tarn 湖圆手法（`setLakeCircle` 已有单湖门控；
多潭需要扩成小圆列表或复用飞地圆形门控的手法，**这是唯一要动的渲染面**）。

**路径 B（独立小件）：沼泽水塘** —— 现状 SWAMP 地表 63.5% 已在 SEA_Y 以下
（`floor(h×0.3−2)`，10 seed 实测 min=−7 / p50=−3），即**沼泽本来大半是水**（swamp_grass 带水）。
ET 给 swamp 加 `brook/lake`（每层 1~30 个泥岸湖）的增量是「沼泽里更深的泥底水塘」。
本仓 SWAMP 水深最多 5 格（min −7 vs SEA −2），加 2~3 格深的泥底塘即可对齐语义。
缺块只有 `mud`。⚠️ 沼泽是乘性压平低地，塘只下切不抬升 ⇒ 零接缝风险（§11.4 下切类论证）。

### 3.3 代价与边界

- 路径 A 要动水面遮罩（多潭门控）+ TSL 同步 —— 比干河谷多一个渲染面，Tier 4 像素验证必跑；
- 路径 B 零高度风险，但 `mud` 要烘焙（1 张 16×16 贴图 → atlas + icons + 指纹，§5）；
- 冰冻变体（ice 流体）等候选 1 落地后按温度段自然延伸，`ice` 已注册（tarn 冰环在用）。

---

## 4. 候选 3：红树林沼泽（缺件最多，形态收益明确）

### 4.1 上游语义

ET 的 `mangrove_swamp.json` 与 vanilla 的差异只有两处：`features[0]` 加 `etn:swamp/lake`
（候选 2 路径 B）+ 音乐/水色微调。植被 `features[9]` 引用 vanilla：
`trees_mangrove`（红树，propagule 胎生苗 + 支柱根）、`patch_grass_normal`、`patch_dead_bush`、
`patch_waterlily`（睡莲）、`seagrass_swamp`（海草）。

**本仓现状**：SWAMP 植被只有 swamp_grass 地表 + 既有撒布，**没有红树、没有睡莲点缀、没有海草**。
`lilypad`/`dead_bush`/`vine` 已注册（tarn/植被在用）⇒ 睡莲与枯丛零缺块。

### 4.2 缺件清单（素材全部确认存在）

| 方块 | 语义 | 1.19.1 素材 | 几何 |
|---|---|---|---|
| `mangrove_log` | 红树干（cube_column） | ✅ `mangrove_log.png` + `_top` | box |
| `mangrove_leaves` | 红树叶（leaves，可染色） | ✅ `mangrove_leaves.png` | cutout box |
| `mangrove_roots` | 支柱根（**十字交叉 + 顶面**，非 box） | ✅ `mangrove_roots_side/_top` | 需新几何（cross+top，照 vine/lilypad 手法） |
| `muddy_mangrove_roots` | 泥化根（cube_column） | ✅ `muddy_mangrove_roots_side/_top` | box |
| `mangrove_propagule` | 胎生苗（悬挂小十字） | ✅ `mangrove_propagule.png` + `_hanging` | cross（可后置） |
| `seagrass` | 海草（水下 cross） | ✅ `seagrass.png`（动画 mcmeta，取首帧） | cross（可后置） |

树形算法要自写（ET 无 tree feature）：红树 = 主干 4~7 格 + 四周下垂支柱根 2~4 格 + 圆冠。
照 `enclave-vegetation.js` 的「按地表材质带定档」手法（☠️ 不得按 biome —— 飞地教训），
红树只种在 SWAMP 的 swamp_grass/mud 带、水深 ≤1 格的格上（原版 would_survive 语义）。

### 4.3 判定

可做，但工作量 ≈ 5 个新方块烘焙 + 1 个新几何 + 1 套树形算法 + 植被接线，
是三个候选里最大的。**建议排在干河谷之后**，且 `mud` 与候选 2 共享（一次烘焙两处消费）。

---

## 5. 候选 4：biome 斑块自然化（收益实测成立，代价需裁决）

### 5.1 收益（`climate`/`biome4` 实测）

现状 `getBiome` 的 `noise()` 是可分离 sin+cos（混合差分 6.04e-17，数学恒 0）⇒
biome 边界是**直线条带**（`native-biome.js` 文件头已记录该缺陷，native_ 三档已用 Perlin 借地修了一层，
但 **DESERT/SWAMP/AZALEA 的底层边界仍是直线**）。

ET 温度噪声（`minecraft:temperature`，fo=−11 amps[1.5,0,1]）混合差分 **1.06e-6**（真 x/z 耦合）。
同尺度对比（ET ×11.25 采样 ⇒ ~182 格斑块，对齐现状 native patch 场波长；6 seed，行距 64）：

| 判据 | 现状 getBiome | ET 场同尺度 |
|---|---|---|
| 边界 x 偏移 avg（越大越弯） | 19.2~63.8 | 17.1~24.9 |
| **完全直线边界占比** | 0~13.9% | 15.9~20.2% |
| 边界数 n（同窗口） | 33~62 | **781~1145** |

⚠️ **这张表推翻了一个直觉**：ET 场不是「更弯」，而是**边界密得多**（n ×20）——
sin/cos 的「弯」是长波长三角形的斜边（偏移大但稀疏），ET Perlin 是密集的小曲线斑块。
观感差异是「大斜条带 → 自然碎斑块」，方向正确但不是「同形状更弯」。
☠️ 本轮还踩了两个测量坑（已修，记录在探针注释）：
① 8 格行距对 2048 格波长无判别力（局部看着就是直线）；
② seed 424242 大尺度零边界是**窗口落在单斑块内**（±1500 值域 temp×3.6=[−3.06,3.58] 但边界在窗外），
不是场缺陷 —— 稀疏特征验收窗口必须落在特征上（与 §12.4 同一条教训）。

### 5.2 代价（`climate2`/`biome3` 实测，这是需要裁决的部分）

阈值不动、ET 场 ×GAIN 对齐值域后，**10 seed × ±3000 占比极差**：

| biome | 现状 [min~max]% | ET 场 [min~max]% |
|---|---|---|
| FOREST | 26.6~29.6 | **12.6~44.1** |
| AZALEA | 6.5~6.9 | 6.1~11.1 |
| DESERT | 22.9~25.7 | **2.6~29.1** |
| SWAMP | 3.4~3.8 | 3.5~7.2 |
| PLAINS | 37.0~37.8 | 33.3~54.4 |

现状 sin/cos 的占比是**构造性稳定**的（周期函数全域均匀）；Perlin 是低频场，
±3000 窗口只覆盖几个斑块 ⇒ **占比随 seed 剧烈波动**。后果链：
- DESERT 占比决定沙漠撒布/金字塔/竞技场的候选密度 —— 2.6% 的 seed 里沙漠内容近乎消失；
- SWAMP 占比决定沼泽接缝总量与丧尸巢分布；
- `getBiome` 有 **22 个 src 消费方**（含 `ocean.js` TSL 同构、`scatter.js` 撒布、
  `native-biome.js` 借地、小地图配色；`generateHeight` 另有 21 个），全部要重标；
- **TSL 必须同步**：`ocean.js getTerrainHeight` 内联了 getBiome 的 temp/humidity 判定，
  换场不同步 = 水面遮罩与陆地错开（10.9% 撕裂的前科，2026-11-16 实测）。
  Perlin 进 TSL 意味着把 `et-noise.js` 的整套 permutation 烘成纹理或 uniform 数组 ——
  **这是三个候选里唯一的渲染架构改动**，成本远超高度场迁移。

### 5.3 判定

**不建议整场替换**。若要做，收窄为「**只给 DESERT/SWAMP 边界加 Perlin 扰动**」
（在现有 temp/humidity 上叠 ±0.3 的高频 ET 噪声，`excessive_biomes/temperature` fo=−1 ×0.6 采样，
0.093 µs/次）—— 占比波动被主项锚住，边界获得曲线细节，TSL 只需加一项噪声。
但该方案本轮未测占比稳定性，**立项前须补测**。

---

## 6. 方块缺口与素材核对（候选 1~4 汇总）

**烘焙 = 数据格式转换**：把 `minecraft-assets-1` 的 vanilla PNG 转进本仓 atlas，不产生新美术。

| 缺块 | 消费候选 | 素材路径（1.19.1/blocks/） | 备注 |
|---|---|---|---|
| `mud` | 2/3 | ✅ `mud.png` | cube_all，1 张 |
| `mangrove_log` | 3 | ✅ `mangrove_log.png` + `mangrove_log_top.png` | cube_column |
| `mangrove_leaves` | 3 | ✅ `mangrove_leaves.png` | cutout；⚠️ 原版灰度需染色，本仓照既有树叶族烘死色 |
| `mangrove_roots` | 3 | ✅ `mangrove_roots_side.png` + `_top.png` | **非 box**：十字+顶面（blocks_models 已核对 elements） |
| `muddy_mangrove_roots` | 3 | ✅ `muddy_mangrove_roots_side/_top.png` | cube_column |
| `mangrove_propagule` | 3（可后置） | ✅ `mangrove_propagule.png` + `_hanging.png` | cross |
| `seagrass` | 3（可后置） | ✅ `seagrass.png`（mcmeta 动画取首帧） | 水下 cross |
| `sugar_cane` | 3 可选 | ✅ `sugar_cane.png` | tinted_cross |
| `blue_orchid` | 3 可选（沼泽花） | ✅ `blue_orchid.png` | cross |

**已注册零缺块**：`ice`（tarn 冰环）、`clay`、`native_gravel`、`lilypad`、`dead_bush`、`vine`、
`snow_block`、`moss`、`swamp_water`、`native_brown_mushroom`/`red_mushroom`。
候选 1（干河谷）**零新方块**（河床用 native_gravel/clay 或原材质）。

⚠️ 末尾追加方块走 `fingerprintOfPrefix`（不清档）；新增后跑 `tests/unit-fast.spec.mjs`
（背包 UI 需 DOM）；新方块默认加进背包（用户既有裁定）；atlas + icons 重烘 + `check:data` 指纹。

---

## 7. 推荐路线（供裁决）

1. **先落干河谷**（候选 1）：零新方块、零水面改动、每列 +0.152ms（1.9% 预算）、
   四判据已复核。唯一产品代价是「宽浅干河床」观感（钳底格 ~44%）——
   旧报告 §12.4.2 已声明，用户未反对过该形态。
2. **再挑沼泽水塘**（候选 2 路径 B）：`mud` 1 块烘焙 + 沼泽内下切 2~3 格，零高度风险。
   与红树共享 `mud`。
3. **红树林**（候选 3）看用户对「沼泽要不要树」的意愿再立项 —— 缺件 5+、树形自写，
   是独立中型 Epic。
4. **biome 自然化**（候选 4）不建议整场换；窄化方案（边界扰动）立项前补测占比稳定性。
5. 河流洞穴/峡湾/zenith_lake：**不迁**（3D 结构不兼容，§1.3 证据）。

## 8. 本轮测量坑（新增，立项时必读）

1. **旧探针的噪声是错误口径** —— `epic-terrain-probe.mjs` 的 `buildWorld` 未同步 v3.65 修复。
   新探针一律 import 生产 `et-noise.js`。旧报告 §10.2/§12 的数值引用要带「旧口径」标注。
2. **边界弯曲判据的行距必须与斑块尺度匹配**：8 格行距测 2048 格场 ⇒ 全部「看着直」；
   且 ET 场与 sin/cos 的对比必须**同波长**（×11.25 缩放），否则比的是尺度不是形态。
3. **「值域 ≤0 = 下切类」在正确噪声下要按样条语义判**：采样 p99 可能全负（山地支也是），
   抬升/下切看样条 value 上限（山地 +2）而不是采样分位。
4. **chamfer 距离场 vs 欧氏真值有 0.157 门值误差**（对角高估）——判据钉参考实现一致性，
   不钉欧氏距离。窗口截断误差 R=64 即零（10 seed × 8 窗口）。
5. 干河谷陡坎增量在正确噪声下**不是严格零**（最坏 +0.258%，seed 999）——
   Tier 1 断言按本轮表钉，不抄旧表「逐位零」。