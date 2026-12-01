# 山地飞地（Epic-Terrain 山地+河谷迁移）设计稿

日期：2026-12-01 · 上游 `~/ttt/mc/Epic-Terrain` @ `08507bd`（MIT）
调研报告：[`../../epic-terrain-migration-survey.md`](../../epic-terrain-migration-survey.md)（§13 飞地 / §14 成分归因与真实代价）
探针：`tools/epic-terrain-probe*.mjs`（16 个，全部只读、单命令可复现）

---

## 1. 意图与用户裁定

**用户 2026-12-01 的原始需求**：把 Epic-Terrain 的地形搬过来，与现有体系融合。

经四轮实测否决「整包搬」「干河谷备选」后，**用户提出并最终批准「海洋空洞飞地」方案**：

> 「在某个方位单独为这些迁移过来的新地形生成一个空地，即只有海洋，没有目前所有的群系生成，
> 这片海洋的大小刚好比要迁移过来的地形要大，把新地形迁移过来刚好放在这片空洞海洋的中心的位置。」

**用户的五条关键裁定（全部已实测确认）**：

| # | 裁定原话（节选） | 实测确认 |
|---|---|---|
| ① | 「水下的悬崖不用管，只管水上的悬崖硬切」 | 判据只算水上相邻对（§13.7） |
| ② | 「简单做一个台阶接壤的坡度入海」 | 仅陆地侧自适应台阶：水上 **0.138% / max11**（§13.7） |
| ③ | 「循环出现的地标不用刻意错开，随着地形潜入海中就自然错开」 | 沼泽侧崖 max **4**、≥8格 **0.0%**（§13.1.1） |
| ④ | 「靠近 City 的全世界唯一地标只要错开就可以」 | 距 City ≥1200 格 **40/40 安全**（§13.1） |
| ⑤ | **「A，批准」**（内部真陡崖 5.080% / max37） | §14.5 三档取舍，用户选 A |

**⑤ 是本设计的产品前提**：飞地内约 **1/20 的相邻格走不过去**，玩家靠飞行/搭方块。
这是明知代价的批准，**不是缺陷**，不得在实施期「顺手优化」掉。

## 2. 迁移对象（明确到支）

ET 的 `minecraft:overworld/offset` 按大陆度分四支，**只迁 ③ 支**：

| 支 | 大陆度 | 内层 | 本设计 |
|---|---|---|---|
| ① 深海 | c < −1.05 | 常量 | ❌ 飞地自己填海床 |
| ② 海洋/海岸 | −1.05 ~ −0.18 | 常量 | ❌ 同上 |
| **③ 山地+河谷** | **−0.18 ~ 0.3** | **`m/em1` 双河谷 + `m/e` 山地主体** | ✅ **迁这一支** |
| ④ 高大陆度 | c ≥ 0.3 | `r/1/3m` 河谷掩码 | ❌ 多数取值在样条平坦段 |

**玩家可见名：「山地」**（瞬移按钮文案，用户指定）。
代码技术名：`enclave`（飞地）/ `mountainEnclave`（山地飞地）。

⚠️ **§10.3 曾把 `m/e`/`m/em` 判为「不要搬」**，理由是原地抬升放大沼泽悬崖（§11）。
**飞地内不生成沼泽 ⇒ 该禁令在飞地内解除**。这是本设计与 §10 的关系，实施时不要误读为矛盾。

## 3. 目标 / 非目标 / 反目标

**目标**
- 世界中出现一处 R=300 的圆形海洋飞地，中心是 ET 山地+河谷（内部落差中位 33 / 最大 47 格）
- 飞地边界水上部分有台阶入海，水下部分保留硬切
- 设置面板瞬移区**第二行**新增「山地」按钮
- 既有世界（飞地外）**逐格不变**

**非目标**
- 不迁 ①②④ 支、不迁 ET 的河流/湖泊 feature（水体一律复用现有实现，用户 2026-11-16 裁定）
- 不新增方块（山地地表复用既有 `grass`/`stone`/`snow_grass`，见 §5.4）
- 不做多个飞地（本期一个）
- 不改 `MAX_STEP`（红线 12）

**反目标（出现即失败）**
- 飞地外任何一格高度变化 ⇒ 存档 edits 漂移、458 条结构断言红
- 飞地内出现沼泽 ⇒ 违反裁定 ③
- 为了「让内部可走」而压低落差 ⇒ 推翻裁定 ⑤，交付一片平地（§14.2 已踩过）
- 把瞬移按钮塞进第一行 ⇒ 该行已 9 按钮、文案上限 2 字（§6.1）

## 4. 冻结常量（全部有实测出处，改动前必须重测）

```js
// src/gen/structures/enclave-config.js（新）
export const ENCLAVE_RADIUS = 300;          // 硬净空半径（含台阶带）
export const ENCLAVE_MIN_CITY_DIST = 1200;  // §13.1 实测 40/40 安全
export const ENCLAVE_INNER_RADIUS = 250;    // 新地形半径（= R − 50 余量）
export const ENCLAVE_FLOOR_Y = SEA_Y - 1;   // −3，照 LAKE_FLOOR_Y 手法
export const ENCLAVE_ET_K = 3;              // 水平缩放（§14.5 A 档）
export const ENCLAVE_ET_GAIN = 0.20;        // 高度系数（§14.5 A 档）
export const ENCLAVE_CONT_LO = -0.18;       // ③ 支下界（含）
export const ENCLAVE_CONT_HI = 0.3;         // ③ 支上界（不含）
export const ENCLAVE_MIN_SPAN = 20;         // 内部落差门（§14.3）
export const ENCLAVE_SMOOTH_RADIUS = 8;     // 台阶用平滑半径（照 tarn）
export const ENCLAVE_SEARCH_HALF = 6000;    // 选址搜索半径
export const ENCLAVE_SEARCH_STEP = 200;     // 选址粗筛步长
```

**验收基线（现状最坏 seed，10 seed × ±200~300 逐格）**：
- 全局陡坎 ≥3格 **0.246%** / max **11**
- 飞地边界水上 ≥3格 **0.138%** / max **11**（本设计目标，已实测达标）
- 飞地内部 ≥3格 **5.080%** / max **37**（**用户批准的代价，不是红线**）

## 5. 架构设计

### 5.1 依赖方向与红线

新增文件全部在 Worker 同构层（`gen/`），**不得 import three、不得自建 Worker、不得 fetch**（红线 8/10）。
ET 噪声与样条是纯函数，主线程/Worker 共用同一份（红线 8）。

### 5.2 新增模块

| 文件 | 职责 | 同构 |
|---|---|---|
| `src/gen/et-noise.js` | MC 口径 `ImprovedNoise`/`PerlinNoise`/`NormalNoise` + Java Random | ✅ |
| `src/gen/et-spline.js` | Hermite 三次样条 + 33 控制点（从 JSON 烘成 JS 常量） | ✅ |
| `src/gen/et-terrain.js` | `offset` 的 40 DF 编译成闭包链 + 闭式解高度 + 重标 | ✅ |
| `src/gen/structures/enclave-config.js` | §4 冻结常量 | ✅ |
| `src/gen/structures/enclave-zone.js` | `isEnclaveZone` / `computeEnclaveZone` / `enclaveTeleportPoint` | ✅ |
| `src/gen/structures/enclave-terrain.js` | 圆内填海床 + 中心 ET 高度 + 边界台阶 | ✅ |

⚠️ **`et-noise.js` 的 permutation 必须按 seed 缓存** —— `native-biome.js` 记过热路径重建让
GEN p95 假涨 221%。
⚠️ **`et-spline.js` 端点按 derivative 线性外插，不是 clamp**（Tectonic 报告 §2.4 的坑）。
⚠️ **`et-noise.js` 的 octave 索引序**：列表索引 j → level = `firstOctave + (len−1−j)`，
输入因子 `2^level`；标定判据 = **输出值域须覆盖 DF 样条断点区间 [−1.2, 1.3]**（写反时地形全错而断言全绿）。

### 5.3 选址（四道门，逐 seed 搜索）

```
candidateCenters(seed): 以 City 为原点，±ENCLAVE_SEARCH_HALF 步长 ENCLAVE_SEARCH_STEP
  ① hypot(cx,cz) >= ENCLAVE_MIN_CITY_DIST
  ② 与 5 个全世界唯一地标净距 > 0（City/城门竞技场/大竞技场/废弃堡垒/丛林要塞/浅水高台）
  ③ ET 大陆度 cont(cx/K, cz/K) ∈ [ENCLAVE_CONT_LO, ENCLAVE_CONT_HI)
  ④ 内部落差（p99−p1，step=8 粗采样）>= ENCLAVE_MIN_SPAN
取字典序第一个合法者；缓存 per seed
```

⚠️ **循环地标（雪原/金字塔/冰封山/海岛/平地/巨型金字塔/高台地带）不参与选址** ——
用户裁定 ③：它们无限重复，压制一次零损失。
⚠️ **不得写死方位**（§14.2 实测：正南 1200 落在常量支，内部落差仅 6 格）。
⚠️ **成本须实测**：3721 候选 × (1 次 cont + ~1000 次 offset) ⇒ 照 `fixedBlockers` 的
「全区一次收集 + 缓存」手法；若超预算，先粗筛 ③ 再算 ④。

### 5.4 高度场与地表

```
enclaveSurfaceY(wx, wz, seed):
  d = hypot(wx − cx, wz − cz)
  d > R                → nativeHeightOf（飞地外，逐格不变）
  d <= R:
    hNat = smoothNative(wx, wz, seed, 8)        // 半径 8 均值，照 tarn
    if hNat < SEA_Y    → ENCLAVE_FLOOR_Y        // 外侧本来是水 ⇒ 不做台阶（裁定 ①）
    W = max(1, ceil(hNat − SEA_Y))
    inner = R − W
    d <= inner         → 飞地内部高度（见下）
    inner < d <= R     → round(SEA_Y + (hNat − SEA_Y) × (d − inner)/W)   // 台阶入海

飞地内部高度（d <= ENCLAVE_INNER_RADIUS）:
  max(ENCLAVE_FLOOR_Y, round(SEA_Y + 1 + (etRawY(wx/K, wz/K) − anchor) × GAIN))
ENCLAVE_INNER_RADIUS < d <= inner: ENCLAVE_FLOOR_Y（海）
```

**anchor**：ET 原生坐标 ±4000 步长 23 的 **p38 全局分位**，per seed 缓存。
⚠️ **不得用局部窗口分位**（§4.3 实测：局部 p38 让水下占比在 0.1%~98.7% 乱跳）。

**地表材质（零新增方块）**：按高度分带，复用既有方块
- `< SEA_Y`：`sand`（海床，照 fillColumn 水底分支）
- `SEA_Y ~ SEA_Y+11`：`grass` / `dirt`
- `SEA_Y+12 ~ SEA_Y+23`：`stone`
- `>= SEA_Y+24`：`snow_grass`（雪顶，照 tarn 的雪盖手法）

### 5.5 压制（照 `isTarnZone` 既有写法）

`structure-layout.js` 中 `enclave ? null : <原表达式>`：
`pyramid` / `frozenMountain` / `island` / `plainLand` / `giantPyramid` / `scatter` / `giantTrees` / `sky`

⚠️ **`snowLand` 不置 null** —— 6 处消费方直接解引用 `.snowLand.cx`，置 null 会抛 TypeError。
走 `apply.js` 阶段 1 跳过门（照 `snowLandSuppressedByTarn`）。
⚠️ **`azaleaTrees` 只剔圆内候选，不整块清空**（v2.3 修过的缺陷：整块清空留 104×91 格纯草地）。
⚠️ **压制一律保留原表达式的求值位置与顺序**（零回归：非飞地 region 逐位不变）。

### 5.6 apply 层序

新增**阶段 2.46**，位于浅水高台（2.45）之后、高台地带（2.4）之前。
理由：三者同属「地基级」内容，锚点层已保证互不重叠；放这里与既有层序注释一致。

⚠️ **飞地内 biome 一律不生成** ⇒ 阶段 3 植被须按 `isEnclaveZone` 跳过（否则草地上长出沼泽树）。

### 5.7 水面遮罩（零高度图纹理）

复用 `ocean.js` 的 `uLakeCircle`「圆内强制渲」路径：新增 `uEnclaveCircle` uniform
（照 `setLakeCircle` 手法加 `setEnclaveCircle`），CPU 侧 `ocean-mask.js` 加同判据纯函数。
⚠️ **两侧必须同源**（红线 1）：`inEnclaveCircle` 一份实现，CPU/GPU 共用常量。

### 5.8 存档兼容（红线 2）

- `saveMeta` 加 `enclave: 1`（与 seed 同列）；`loadMeta`/`saveMeta` 的 merge 缓存一并带上
- `PROGRESS_VERSION` 1 → 2，解码时旧包（version 1）默认无飞地
- ⚠️ **飞地是 seed 的纯函数** ⇒ 同 seed 同位置，旧存档加载后飞地出现在远处，
  玩家已建的 edits 都在飞地外（飞地距 City ≥1200，而既有建筑集中在 City 周边）
  ⇒ **理论上零漂移，但必须实测确认**（Task 7）

## 6. UI：瞬移「山地」按钮

### 6.1 ☠️ 必须放第二行（第一行已满）

`_rowTeleport` 现有 **9 个按钮**，实测宽度账（`settings-panel.js:1148-1156`）：
- 左列 375px，9 按钮 + `gap:4px` ⇒ 每只约 38px、文字可用约 26px
- **8 按钮时上限已降到 2 字**（43.4px / 31.4px，3 字 36px 折行）
- ⇒ **第 10 个按钮无论几字都摆不下**

**用户要求「第二行」正好绕开这个约束**。设计：
- `_rowTeleport()` 保持不变（9 按钮，第一行）
- 新增 `_rowTeleport2()`：`class="mc-item mc-teleport mc-teleport2"`，标题**留空**
  （避免「瞬移」重复），只含「山地」一个按钮
- 落位：`left.appendChild(this._rowTeleport2())` 紧跟 `_rowTeleport()` 之后
- ⚠️ **面板高度会增加一行** ⇒ `teleport.spec` / `storm-lighting.spec` 的落位断言可能红，
  须实测面板是否出现纵向滚动条（既有注释记着「面板无纵向滚动条」是冻结项）

### 6.2 接线（照既有九按钮同构）

| 层 | 新增 |
|---|---|
| `settings-panel.js` | `TELEPORT_MOUNTAIN_LABEL = '山地'`（导出供 test-ui 钉死）；`mk(...)` id `btn-teleport-mountain`；`_teleportThenAutoClose(this.game.teleportToMountain())` |
| `game.js` | `teleportToMountain()`：调 `enclaveTeleportPoint(seed)` → `_teleportTo(x,y,z)`，返回 `{ok:true, kind:'mountain', x,y,z}` 或 `{ok:false, reason:'no-mountain'}` |
| `_teleportMessage` | `case 'mountain': return \`已瞬移到山地：${r.x}, ${r.y}, ${r.z}\`` |
| reason 映射 | `case 'no-mountain': return '这个世界里没有生成山地'` |
| `enclave-zone.js` | `enclaveTeleportPoint(seed)`：落点 = 飞地**靠 City 那一侧**的台阶上（干燥），照 `jungleFortressTeleportPoint` 手法 |

⚠️ **业务逻辑一律在 Game**，面板只做 DOM 与文案（不 import gen 层，依赖方向）。
⚠️ **成功后自动关面板**（`_teleportThenAutoClose`，`TELEPORT_AUTO_CLOSE_MS=100`，用户既有裁定）。
⚠️ **落点 y 必须用 `enclaveSurfaceY(...) + 1`**（与地形生成同一份公式，红线 1），
不得另写一份 —— 否则玩家悬空或埋进土里。

## 7. 小地图

`minimap-regions.js` 加 `ENCLAVE` 色块（照 `TARN` 手法）：
- 色值建议深蓝（海洋）+ 中心山地色，或单色 `ENCLAVE`
- 判据走 `isEnclaveZone` / `enclaveCenter` / `ENCLAVE_RADIUS`（唯一权威）

## 8. 验证策略（Tier 分级）

| 项 | Tier | 手段 |
|---|---|---|
| ET 噪声/样条/高度场 | **1** | TDD：值域覆盖样条断点、octave 索引序、同 seed 逐位可复现 |
| 选址四道门 | **1** | TDD：10 seed 全部有解、飞地外高度逐位不变 |
| 压制零回归 | **1** | 非飞地 region 的 layout 逐字段与 HEAD 相同 |
| 台阶边界 | **1** | 水上 ≥3格 ≤0.138% / max ≤11（只算水上相邻对） |
| 内部形态 | **1** | 落差中位 ≥20（防滑落回平地）；陡坎 5.080% 是**记录值不是红线** |
| 存档兼容 | **1** | 旧包（version 1）加载后 edits 逐格不漂移 |
| 瞬移按钮 | **1+3** | test-ui 钉文案；teleport.spec 加落点与 toast 用例 |
| 水面遮罩 | **4** | 像素实测：飞地内有波纹、飞地外逐位不变 |
| GEN 热路径 | 门禁 | `bench -- --check`（碰 gen） |

**最小充分集**（按 CLAUDE.md）：`npm run check` + `npm run test:unit` +
消费方 spec（`teleport` / `structure-gen` / `worker-gen` / `render-terrain` / `tarn-zone`）+ `bench -- --check`。
**不跑全套**（本改动不是全局基础设施）。

## 9. 已排除的方案（不要重走）

| 方案 | 否决依据 |
|---|---|
| 整包搬（全局替换高度公式） | §6.2：可走与史诗不可兼得；§3.7 seed 7 上 4.124%/max32 |
| 地带式（圆内换地形 + 缓坡） | §4.1.1：核心 13.520% / 缓坡 6.425%（inner 是陡场，缓坡公式只平滑现状侧） |
| 加性混合 | §4.4：形态几乎等于现状，无收益 |
| 幂律/tanh 非均匀重标 | §6.3：21 组全部陡坎超线（值域映射保不住相邻格差） |
| 干河谷（下切类） | §12：可行但 42.7% 钳成平底沟，形态弱；**作为备选保留** |
| 避让循环地标 | §13.1：R=300 通过率 0/60×10seed ⇒ 必须压制 |
| 飞地圆心写死方位 | §14.2：正南 1200 落在常量支，内部落差仅 6 格 |
| 高度图纹理改遮罩 | 本设计用 `uLakeCircle` 路径即可，不需要 |

## 10. 未核边界（实施期必须补测）

1. **选址成本未实测**（3721 候选 × ~1000 次 offset）⇒ Task 2 必须先量，超预算要优化
2. **飞地内新增水格占比未测** ⇒ 内部 `max(FLOOR, …)` 会造水，需确认 `uEnclaveCircle` 覆盖足够
3. **台阶带与飞地内部的接缝未测**（`inner` 处从台阶末端跳到内部高度）
4. **面板加一行后是否出现滚动条未测**（既有冻结项）
5. **旧存档 edits 漂移未实测**（理论零漂移，须验）
6. **ET 解释器保真度**：调研探针是自写 DF 解释器，非上游代码 ⇒ 落地须 TDD 重钉
7. **`shift_x`/`shift_z` 用近似实现**（offset 噪声 ×4），未逐位核对 vanilla