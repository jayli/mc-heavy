# 末地城（End City）移植设计

> **日期**：2026-12-16
> **上游**：用户提供 `/Users/bachi/Downloads/末地城.schem`（Sponge Schematic v3，MC 1.20.1，AI generated）
> **贴图来源**：`~/jaylli/mc/minecraft-assets-1/data/1.20.2/blocks/`（PrismarineJS/minecraft-assets）
> **性质**：实施后的设计记录；全部数字为实测

## 0. 一句话结论

**主世界城北第二块沙漠带里生成一座 134×87×91 的末地城（70,030 格 / 8,610 列，含 2026-12-16
用户通道叠加层 75 格），新增 10 个方块、2 样几何、8 张原版贴图；面板上的角楼按钮替换为「末城」（**角楼仅去掉瞬移按钮，生成保留**）。**

## 1. 用户裁定（2026-12-16）

1. 按主世界新地标接入；选址由实现自行决定，要求沙漠地带、相对平坦、不与既有地标重叠（例如城北正北方第二块沙漠地带）。
2. 缺的方块贴图从 `~/jaylli/mc/minecraft-assets-1` 取。
3. 龙头（`dragon_head` 1 格）丢弃。
4. 角楼与恶地地标重叠 ⇒ 把面板上的「角楼」瞬移按钮换成「末城」；**2026-12-16 随后澄清：只去掉角楼瞬移按钮，角楼的生成仍需要保留**。

## 2. 上游普查（实测）

- 容器 **153×105×109**，Data 长度 1,751,085（1 字节/格，y-major：`(y*Length+z)*Width+x`），palette 27 项。
- 非空气 **69,956 格**；丢弃龙头 1 格 ⇒ 产物 **69,955 格**；再加 2026-12-16 用户通道叠加层 75 格（见 §5.2）⇒ **70,030 格**。
- 用户修复（2026-12-16 进度包 `mc-heavy-progress-6409090-2026-12-15T17-58-29.json`）：
  在末城基础上建了塔楼顶层 ↔ 浮空船通道（75 格：`purpur_block` 42 + `white_terracotta` 33），
  已通过 `assets/end-city/src/user-fix.json` 叠加层并入原始数据（见 §5.2）。
- 内容 bbox：x∈[3,136]（134）、y∈[4,94]（91）、z∈[11,97]（87）；本地平移 x−70 → [−67,66]、z−54 → [−43,43]。
- 平台顶面源 y=17（7,939 格，覆盖主岛 98.8% 列）；岛底源 y=4 ⇒ 归一化 `floorRow = 14`、`HEIGHT = 91`。
- 7 个连通分量：主体岛 67,553 格 + 浮空船组件 1,935 格（x 124..136，y 60..85）+ 5 块末地石小岩 468 格。
- 方块构成（源）：`end_stone` 52,512 / `purpur_block` 6,601 / `end_stone_bricks` 5,741 /
  `purpur_pillar` 1,792 / `purple_stained_glass_pane` 1,282 / `purpur_stairs` 1,152（1,142 倒置）/
  `purpur_slab` 409 / `ladder` 215（全 facing=west）/ `end_rod` 151 / `chorus_plant` 48 /
  `chorus_flower` 24 / `magenta_wool` 16 / `magenta_stained_glass` 12 / `dragon_head` 1（丢弃）。

## 3. 方块与几何

**新增 10 个方块（全部末尾追加，id 不前移）**：

| 方块 | 几何 | 通道 | 贴图 |
|---|---|---|---|
| `purpur_pillar` | `box` | opaque | `purpur_pillar` + `purpur_pillar_top` |
| `purpur_step` / `purpur_step_updown` | `cobblestone_step` / `cobblestone_step_updown`（复用） | cutout | 既有 `purpur_block` |
| `purpur_slab` | `half_block`（复用） | cutout | 既有 `purpur_block` |
| `purple_stained_glass_pane` | **`pane`**（新；与 `bars` 同构的连接掩码族，2/16 厚薄板） | transparent | `purple_stained_glass` |
| `magenta_stained_glass` | `box` | transparent | `magenta_stained_glass` |
| `magenta_wool` | `box` | opaque | `magenta_wool` |
| `end_rod` | **`end_rod`**（新；底座 + 2/16 细杆） | cutout + emissive 14 | `end_rod` |
| `chorus_plant` | `vertical_pillar`（复用） | cutout | `chorus_plant` |
| `chorus_flower` | `box` | opaque | `chorus_flower` |

- 台阶朝向沿用 `FACING_TO_ORIENT`（巨型金字塔权威，四向实测）；倒置 meta = `(orient + 2) % 4`。
- 玻璃板连接掩码 = `FENCE_CONN` 的 bit2~5（north=1<<2, east=1<<3, south=1<<4, west=1<<5）。
- 梯子 `facing=west → meta 0`（角楼实测表）。
- 8 张新贴图由 `npm run endcitytextures` 逐字节复制 1.20.2 原版图并写指纹；
  之后 `npm run atlas`（220↔248 tile）与 `npm run icons`（204 项）。

## 4. 选址（`src/gen/structures/end-city.js`）

- 复用树篱迷宫 / 恶地高山的 8 格粗筛沙漠斑块（`DESERT ∧ generateHeight > SEA_Y`）；
  按 z 区间重叠合并为「沙漠带」，取**从南数第二带**中离 `cityCx` 最近且容得下 134×87 的大斑块。
- 斑块内 9 点估平排序 → 精检预算 24 次 → 全 134×87 逐格验证：
  `DESERT`、干燥、`nativeHeightOf ≤ 17`（世界高度硬约束：顶层 = floorY+77 < 96）。
- `floorY = 占地内 nativeHeightOf 最高 + 1`；`topY = floorY + 77`。
- 避让：City 32 净空、树篱迷宫、恶地高山、浅水高台、围场、大竞技场、废弃堡垒、丛林要塞、
  妖巢、祭坛、巨型金字塔、金字塔地标、高台地带、山地飞地、雪原/冰封山/平地/海岛。
  空岛在该占地上方**逐岛剔除**（`filterSkyIslandsForEndCity`，水平相交且 bottomY ≤ topY）；
  云在 apply 阶段 2.5 走 `skipAt` 门控。
- 实测 12 seed：全部有解、第二带、span 6~8、floorY 6~10、topY 83~87。
  冻结锚点（seed 12345）：`wx=154, wz=-1367, floorY=6, topY=83`。

## 5. 层序与地形

- `apply.js` **阶段 2.99**（树篱迷宫 2.98 之后、空中结构 2.5 之前）：
  ① 光栅化 `rasterizeStructure('endCity', wx, floorY − (FLOOR_ROW−1), wz, …)` →
  ② `fillEndCityPiers` 逐列补 `sand` 到自然地表 →
  ③ `fillEndCitySkirt` 边缘随机台阶裙边（见 §5.1）。
- 岛底允许沉入地下（高度约束）；浮空船列（`colMinNy > FLOOR_ROW`，实测 minNy 57..68）**不补石墩**，
  否则会灌出 40+ 格高沙柱。
- 植被管理区 = 占地 + 20（裙边）+ 8 格（`inEndCityVegZone`）：`pointContext` 地形整形区（占地+20）
  返回 `kind:'none'`，`giantAllowedAtFor` 与阶段 3 单格植物/树均让路。
- 撒布剔除 = 整形区（占地 + 20）内中心或真实足迹相交。

### 5.1 边缘随机台阶裙边（用户 2026-12-16 追加）

用户实玩反馈：「末城在一个小台子上，台子相对平坦，但边缘就有了“悬崖”三到五个方块高度，
我想边缘做上一些自然随机的台阶，可以和悬崖底部地面衔接起来」。

- 平台轮廓 = 产物 `y = FLOOR_ROW`（源平台层）有方块的列（`endCityPlatformCols`，浮空船列不算）。
- **8 邻 Chebyshev 整数距离场** `d`（BFS，缓存一次；在 `world-worker.js` 的 layout 入口预热，建场 5~15ms）。
- `lvl = floor((d − 0.5) / 1.5 + blobNoise(wx, wz, seed + 1090, 0.12) / 4 × 0.7)`，
  高度 `top = floorY − 1 − lvl`；`lvl ≤ d − 1` 硬钳制 ⇒ 相邻高差 ≤1（玩家 `MAX_STEP=1.0` 可逐级登台）。
- **只抬不削**：`top ≤ nat` 跳过；`nat ≤ SEA_Y` / 非 DESERT / 任一 8 邻非 DESERT 的列不抬
  （防在天然 biome 崖壁上垒沙）；材质 `sand`（与沙漠同色）。
- 外延 `END_CITY_SKIRT_BAND = 20`（实测最陡侧 18.4 格；外圈抬升 0）。
- 瞬移落点 gap 由 6 改为 **22（= band + 2）**：必须落在裙边带外，否则主线程拿不到产物、
  `y = nativeHeightOf + 1` 会埋进沙台阶。
- 实测 8 seed：抬升 1,785~3,120 格、5~7 级；相邻高差违例 0（seed 5 的 5 格违例位于
  沙漠/SWAMP 自然边界，属既有地形）。

### 5.2 用户通道叠加层（用户 2026-12-16 追加）

用户给出 `mc-heavy-progress-6409090-2026-12-15T17-58-29.json`（seed 6409090，末城锚点
`wx=141, wz=-1154, floorY=10`）：「在末城的造型基础上做了一些修补，主要是把船和塔楼之间建了一条通道，
请你把这个通道也放到地形原始数据里」。

- **固化方式 = 叠加层**（同中世纪船 `user-fix-o0.json` 先例）：`assets/end-city/src/user-fix.json`
  （`set` 75 条 / `remove` 0 条；坐标 = 产物归一化本地坐标，`ny = worldY − floorY + 14`），
  烘焙时 `bake-end-city.mjs` 在 schem 单元格归一化之后、指标校验之前施加，并按 (y,z,x) 重排。
- 叠加层**内容进输入指纹**（`endCityInputFingerprint` 的 `paramsSha256`）：改一格就报产物过期；
  `check:data` 额外查叠加层存在性、条数对账、不得含 air、目标方块已注册。
- 通道形状：宽 3 格（`lz ∈ [2,4]`），紫珀平台 `y=56, lx 36..46`（11×3）→ 紫珀台阶
  `y=57 (lx 46..47)` / `y=58 (lx 47)` → 白色陶土台阶 `y=58..62, lx 48..53` 逐级接到浮空船甲板
  （`lx=54, y=62` 为 `end_stone_bricks`）；另一端接塔楼顶层（`lx=35, y=56` 为 `purpur_block`）。
- 格数变化：69,955 → **70,030**（+75）；palette 14 → **15**（添 `white_terracotta`）；
  `purpur_block` 6,601 → 6,643；列数/主岛列数/colMinNy 分布/玻璃板掩码/台阶 orient/梯子均不变
  （通道只落在已有列的 y≥56，不改变任何列的 colMinNy，不影响裙边/石墩判断）。
- 用户进度包里另有 3 格玻璃板拆除（`(-37,42,5/6)`、`(-40,42,8)`）与 10 格沙地挖空（裙边/自然地形），
  不属于通道，未并入结构数据。

### 5.3 云让路按实体格逐层（用户 2026-12-16 修复缺口）

用户报告：seed 3970626，坐标 `(154, 2, −1116)` 面朝北抬头看到末城上方天空一块矩形大缺口
（「巨型云被末地切割出一个巨大的缺口」）。

- **根因**：阶段 2.5 的 `skipAt` 用整个 134×87 占地矩形 `inEndCityFootprint` 同时删
y=55 单云层与 y=35 云簇。云层只 1 格厚，而末城在该两层上的实体只有塔身/船体少数列
（实测 seed 3970626：y=55 层占地内噪声云 3198 格，仅 **51** 格真与实体重合；
y=35 层 3198 中仅 120 格），整块矩形剔除就把天空挖出 134×87 的矩形洞。
- **修法**：`end-city-terrain.js` 新增 `endCityLayerCols(data, ny)`（按层列集合缓存）
与 `endCityBlocksAt(wx, wz, wy, anchors, data)`（**云让路唯一判据**：
`ny = wy − floorY + FLOOR_ROW`，只剔同层有末地城实体的格）。
`sky-structures.js` 的 `skipAt(wx, wz, wy)` 加第三参 `wy`（`writeSingleCloudLayer` 传
`SINGLE_CLOUD_Y`、`writeCloudClusters` 传 `CLOUD_CLUSTER_Y`，向后兼容旧两参回调）。
`apply.js` 阶段 2.5 改为 `inMesaFootprint ‖ endCityBlocksAt`（`ecData` 缺失时保守退回占地）。
- 实测修复后 seed 3970626 占地内 y=55 云 **0 → 3147 格**（3198 − 51）。
- 单测 `test-end-city-gen.js` 新增 1 例：噪声空列保留 / 实体格让路 / 全占地 3147 格 / 云簇传 y。

## 6. 瞬移与 UI

- `endCityTeleportPoint(seed)`：占地南缘外 `END_CITY_TELEPORT_GAP = 22` 格（= 裙边带 20 + 2）、
  沿中线 ±96 格扫描干燥 DESERT 点，`y = nativeHeightOf + 1`。
- 设置面板第二行第 6 个按钮（紧跟「恶地」之后）：id `btn-teleport-end-city`，文案「末城」。
- 原「角楼」面板按钮替换为「末城」；`Game.teleportToCornerGuard` 方法、`structure-layout` 的 `cornerGuard` 字段、`apply.js` 阶段 2.31（角楼光栅化 + `fillCornerGuardPiers` 石墩）**全部保留**，角楼照旧生成
  （用户 2026-12-16 澄清：只去按钮，不去生成）；山顶 4 棵矮桦树仍读塔位避让。

## 7. 测试与门禁

- 单测：`test-end-city-blocks.js` / `test-end-city-contract.js` / `test-end-city-gen.js`
  （注册进 `src/tests/index.html` 与 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`）。
- `check:data` 新增 `[末地城]` 契约：指纹、格数、palette、玻璃板逐掩码、台阶逐 orient、梯子 meta、
  10 新方块注册 + faces + 几何 + 8 张贴图指纹与冻结均值 + 用户通道叠加层（条数/无 air/方块已注册）。
- E2E：`tests/end-city.spec.mjs`（真实 Worker GEN + 按钮位置 + 瞬移落点 + 平台方块）；
  `tests/corner-guard.spec.mjs` 已恢复为验角楼生成（不再验按钮，改调 `Game.teleportToCornerGuard` API）。
