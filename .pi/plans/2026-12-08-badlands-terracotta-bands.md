# 恶地高台崖壁改为原版陶土条带（clay_bands）

- 日期：2026-12-08
- 触发：用户「恶地的高台的生成的本体的方块大部分都是灰色的岩石方块，我记得恶地的方块大部分都是褐色、黄色、等等这些风化的偏红褐色的方块，方块风格尽量匹配原版」
- 用户裁定（2026-12-08，两问）：**顶面保留黄沙 `sand`**（不做红沙）；**崖壁取完整 7 种陶土色**

## 1. 问题

`src/gen/structures/desert-mesa.js` 的崖壁配色是

```js
export const MESA_ROCK_BANDS = Object.freeze(['stone', 'cobblestone', 'stone_diorite']);
```

贴图均值实测 `stone 126 / cobblestone 125 / stone_diorite 189` —— **全是中性灰**，所以整座山看起来是灰岩，与用户要的「褐 / 黄 / 偏红褐的风化陶土」完全不符。

## 2. 原版实际规则（已查证，非凭印象）

来源：`coreSwap` 对 1.20.1 `SurfaceBuilder` 的逐行复刻（`surface.h` 的 `clay_bands` 预生成）+ Minecraft Wiki `Badlands` / `Terrain features` 条目。

**崖壁** = 一条 **192 高的硬编码陶土色表**（Y 索引，`clay_bands_offset` 2D 噪声给每列 ±4 的纵向偏移）：

| 步骤 | 内容 |
|---|---|
| 底色 | 全表初始化为 `terracotta`；然后每 `nextInt(5)+1` 格插一格 **`orange_terracotta`**（橙占比最高） |
| 叠加带 | `addBand(yellow, minSize=1)` × 1 次、`addBand(brown, 2)` × 1 次、`addBand(red, 1)` × 1 次（每次 6~15 条，每条宽 minSize + 0..2） |
| 白/浅灰 | 9~15 条 `white_terracotta`（起点步长 `nextInt(16)+4`），相邻格按 50% 概率变 `light_gray_terracotta` |

**顶面** = `red_sand` 一层（本仓按用户裁定保留 `sand`）；**水面以下** = `white_terracotta`。

即「条带沿 **y** 走、**每列带随机纵向偏移**」，不是按半径分环 —— 现状的 `[lvl % 3]` 是错的手法。

## 3. 现状与约束

- 全仓 **零个陶土方块**：`blocks-data.js` 198 项里只有 `clay` 一张陶土票，实测均值 **160/166/179（灰蓝）**，不是陶土黄。
- `fillDesertMesa` 的结构：② 只在 `targetY` **那一格**写地表方块；③ 向下全填 `stone` ⇒ 从不可能是条带。
- 实测（seed 12345，锚点 `(63,−681)`，占地内被改写 12382 格）：地表 `sand 7465 / cobblestone 1831 / stone 1765 / stone_diorite 1321`，崖壁阶梯带仅 **4917 格**、顶面 1984、缓坡 5481。
- 阶梯带每级 `riser=3` ⇒ 每级崖壁垂直跨度 3 格；条带周期 192 与崖高 36 无关，玩家看到的是「色块」而非「每级一条」，与原版一致（原版条带也是随机错位）。

## 4. 改动清单

### 4.1 素材入库：`npm run badlandsterracotta`（新脚本）

照 `tools/corner-guard-textures.mjs` 口径（新批次，不动旧批次）：

- 新增 `tools/badlands-textures-fingerprint.mjs`：源目录 `~/jaylli/mc/minecraft-assets-1/data/1.20.2/blocks/`，定义表 7 项，`FROZEN` 记录尺寸/均值/不透明像素数。
- 新增 `tools/badlands-textures.mjs`：逐字节复制 16×16 源图到 `assets/textures/`，写 `assets/textures/badlands_textures.meta.json` + 指纹。
- **烘焙 = 格式转换，不产生新美术**（只做字节拷贝）。
- 版本已核对：`1.20.2` 与 `1.21.4` 的 7 张源图 **sha256 逐位相同**；1.20.2 与角楼同一版本口径。

7 张源图实测均值（只算不透明像素，15 位小数四舍五入）：

| tile | mean r/g/b | 备注 |
|---|---|---|
| `terracotta` | 152.1 / 94.0 / 67.7 | 素色陶土（褐） |
| `orange_terracotta` | 161.6 / 83.9 / 37.7 | 橙，底色 |
| `yellow_terracotta` | 186.3 / 133.1 / 35.4 | 黄 |
| `brown_terracotta` | 77.2 / 51.2 / 35.7 | 棕（最暗） |
| `red_terracotta` | 143.1 / 61.0 / 46.9 | 红 |
| `white_terracotta` | 209.6 / 178.0 / 161.3 | 白（最亮） |
| `light_gray_terracotta` | 135.3 / 106.9 / 97.5 | 浅灰 |

对比现状灰色族：`stone 125.5/125.5/125.5`、`cobblestone 125.2/124.8/125.1`、`stone_diorite 188.7/188.5/189.0` ⇒ **`r − b` 从 0 变成 30~125**，这正是用户要的暖色。

### 4.2 七个新方块（**末尾追加**，198 → 205）

`terracotta` / `orange_terracotta` / `yellow_terracotta` / `brown_terracotta` / `red_terracotta` / `white_terracotta` / `light_gray_terracotta`，全部 `box` + `cullMode:'opaque'` + `orientationModes:0`，`opaque` 走缺省（`opaqueTable=1`）。

- **不吃 cutout 顶点预算**（spec §5.4 的既有约束：全部走 opaque 通道）。
- 配套：`faces-data.js` 各一条单 tile 字符串；`wet-material-data.js` 归 `WET_CLASS.STONE`（不留默认 `NONE`，否则雨天整座山是干的）。
- `buildItemNames` 自动入背包 ⇒ **必须重跑 `npm run icons`**（`check:data` 的图标 manifest 双向一致会抓漏）。

### 4.3 配色权威：`desert-mesa.js` 改为 y 索引条带

```js
/** 条带色表长度（原版 clay_bands 表长）。 */
export const MESA_BAND_TABLE_LEN = 192;
/** 条带调色板（原版用到的全部 7 色）。 */
export const MESA_CLAY_PALETTE = Object.freeze([...]);
/** 每列纵向偏移的噪声尺度（原版 clay_bands_offset 的语义等价物）。 */
export const MESA_BAND_OFFSET_SCALE = ...;
/** 崖壁体层厚度（地表以下多少格仍写条带）。 */
export const MESA_BAND_DEPTH = 4;

export function mesaClayBands(seed)                 // 按 seed 确定性生成 192 项色表（缓存）
export function mesaBandOffset(seed, wx, wz)        // 逐列纵向偏移（∈ [−4, 4]）
export function mesaBandBlockAt(seed, wx, wz, y)    // 唯一权威：某格的崖壁方块名
```

- 色表**按 seed 确定性生成**：用既有 `seededRandom`（`src/gen/noise.js`，纯函数、Worker 同构、零 `Math.random`），按 seed 缓存（照 `anchorMemo` 口径，上限 64）。
- 纵向偏移用既有 `blobNoise`（`tarn-terrain.js` 导出，已在 desert-mesa 里 import）逐列采样 × `MESA_BAND_OFFSET` 四舍五入 —— 与 `sampleRunDepth` / `clay_bands_offset` 同一手法。
- `MESA_ROCK_BANDS` **保留导出**（单测与文档引用它），语义改为「条带调色板」的别名，避免既有引用断链。
- `mesaSurfaceBlock` 保持「地表那一格」语义：顶面 / 缓坡仍 `sand`（用户裁定），崖壁带内改为 `mesaBandBlockAt(seed, wx, wz, targetY)`。

### 4.4 崖壁**体层**也换陶土（否则只是贴皮）

`fillDesertMesa` ③ 现在是「向下全填 `stone`」。改成：

- 崖壁阶梯带内（`mesaLevelAt(...) >= 0`）：`targetY` 以下 `MESA_BAND_DEPTH` 格写 `mesaBandBlockAt(seed, wx, wz, y)`，再往下 `stone`；
- 顶面 / 缓坡（`lvl < 0`）：保持 `stone` 填充不变。

这样侧面剖开、玩家挖进去都是陶土条带（原版整片是 terracotta，不是贴皮）。

### 4.5 测试与判据

**Tier 1（TDD，先 RED 后 GREEN）** —— `src/tests/test-desert-mesa.js`：

1. `MESA_CLAY_PALETTE` 恰含 7 色且与 `blocks-data.js` 里声明的方块名逐位对上；
2. 色表 `mesaClayBands(seed)` 长度 192、**7 色全部出现**、`orange_terracotta` 是最高频（原版「橙底色最多」）、无连续两格同色（原版每次叠加都换色）；
3. `mesaBandOffset(seed, wx, wz)` 逐列不同（同 y 不同 x 的条带必须错开），值域 ∈ [−4, 4]；
4. `mesaBandBlockAt` 的 **y 单调平移**语义：同列 `y` 与 `y + 192` 同色；
5. `fillDesertMesa` 后崖壁**竖直剖面逐格**等于 `mesaBandBlockAt`，且地表以下 `MESA_BAND_DEPTH` 格全是陶土族（不是 `stone`）；
6. 负向判别力自检：把色表改成单色 `terracotta` 时第 2 条必须红。

**Tier 2** —— `npm run check`（arch + data + lint）。

**消费方 spec** —— `tests/desert-mesa.spec.mjs`：

- ⚠️ **Tier 4 的 `stat()` 必须重写**：它现在把「中性灰（`spread ≤ 16`）」判为 `rock`，陶土后 `rock` 会归零 ⇒ 判据变成零判别力。改成：
  - **(a)** 陶土暖色像素（`r − b ≥ 25 && r − g ≥ 20`，覆盖橙/红/黄档）占比 **上下界都钉**；
  - **(b)** 无山沙漠对照组必须**不命中陶土色**（对照组黄沙 `219/207/163` ⇒ `r−g=12`，与阈值天然分离）；
  - **(c)** `hits / sand / wrong` 三条逐格判据**一字不动**（顶面仍是 `sand`）。
- 其余用例（Worker GEN / 按钮位置 / 瞬移落地）一字不动。

**负向验证（四条，逐条注入 → 确认真红 → `cp` 副本还原，不用 `git checkout`）**：

| # | 注入 | 预期红 |
|---|---|---|
| ① | 色表退回单一 `terracotta` | 单测「7 色全出现 + 橙最高频」 |
| ② | 只改地表不改体层 | 单测「剖面 4 格陶土」 |
| ③ | 顶面误改红沙 | spec「顶面 sand > 90%」 |
| ④ | 漏跑 `npm run icons` | `check:data` 图标 manifest 缺项 |

### 4.6 烘焙顺序

```
npm run badlandsterracotta   # 7 张源图入库 + meta/指纹
npm run atlas                # 新 tile 入图集
npm run icons                # 7 个新方块入背包（check:data 会抓漏）
```

## 5. 明确不做

- **不做红沙顶面**（用户 2026-12-08 裁定：顶面保留黄沙，与周围沙漠无缝）。
- **不动任何几何常量**（`MESA_RTOP / LEVELS / RISER / TREAD / SLOPE / WOBBLE / BLOB_SCALE`）—— 本轮只改配色；条带查表是 O(1)，`genP95` 冻结预算不受影响。
- **不做原版「水面下一层白陶土」**：`purityAndDryOk` 保证占地内 `generateHeight > SEA_Y`，该分支在本仓无触发路径。
- **不补角楼那批贴图缺失的 `[角楼贴图]` check 环节**（既有缺口，scope 外；只在最终报告里提一句）。

## 6. 验证计划

1. `npm run check`（实测 5.4~6.1s）
2. `node tools/run-unit-node.mjs --only=test-desert-mesa.js,test-block-registry.js,test-wet-surface.js`
3. `npx playwright test tests/desert-mesa.spec.mjs`（含 Tier 4 像素判据）
4. 负向验证四条（见 §4.5），每条确认注入落地（`edit` 后读回）与真红，`cp` 副本还原
5. **不跑 `bench --check`**：无 mesher / materials / render-world / scheduler / physics 改动
6. 不跑 `npm test`：改动不触及全局基础设施（`test-tiers.mjs` / runner / `playwright.config.mjs` / 注册序 / `resource-url.js`）