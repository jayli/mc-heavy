# 矿车与轨道重做设计（原版 rail 语义 + 一维沿轨物理）

日期：2026-12-04
状态：**设计待审（本文档不含任何代码改动）**
上游：`~/ttt/mc/RCMC`（一维物理内核，LGPL-2.1）+ `~/jaylli/mc/minecraft-assets-1/data/1.21.4`（原版 rail 几何/朝向权威）
前置调研：[`rcmc-minecart-migration-survey.md`](../rcmc-minecart-migration-survey.md)
现有实现规格：[`2026-09-30-minecart-design.md`](2026-09-30-minecart-design.md)（本设计**整体取代**它的 §3 移动与 §4.4 乘坐）

---

## 0. 一句话

**轨道做回原版的「贴顶面零厚度薄片 + 邻居推导 10 档 shape」，矿车改用「沿轨距离 s」的一维物理。**
造型复用现有矿车（用户明确要求），轨道贴图用原版 rail 真烘。

---

## 1. 为什么重做（三条实测根因）

### 1.1 轨道形态与原版差三处，不只「不够薄」

本仓现状（`blocks-data.js:217-218`）：

```js
{"name":"sand_train_track",       "solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"}
{"name":"sand_train_track_corner","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"}
```

原版权威（`blocks_models.json` 的 `rail_flat.elements[0]`）：

| | 原版 `rail_flat` | 原版 `ladder`（用户拿来类比的那个） | 本仓现状 |
|---|---|---|---|
| 几何 | `from [0,1,0] to [16,1,16]` | `from [0,0,15.2] to [16,16,15.2]` | 整格 box |
| 面 | 只有 `up`/`down` | 只有 `north`/`south` | 6 面 |
| 形态 | **零厚度水平片，贴顶面上方 1/16 格** | 零厚度**竖直**片贴墙 | 实心格 |
| 朝向档 | **10 个 shape** | 4 个 facing | 4 档 orient |
| 朝向来源 | **邻居轨道自动连接推导** | 玩家朝向 | 放置期 orient |

⚠️ **用户的类比方向对（该做成薄片贴面），但「像梯子一样」的字面形态不对** ——
轨道贴**顶面（水平）**，梯子贴**侧面（竖直）**。照梯子字面搬会做成竖直贴墙片。

原版 10 档 shape（`blocks_states.json` 的 `rail.variants`，实测穷举）：

```
north_south / east_west                      直轨 2 档
north_east / north_west / south_east / south_west   转角 4 档
ascending_north / _south / _east / _west      坡道 4 档
```

坡道模型 `template_rail_raised_ne` 是 `from [0,9,0] to [16,9,16]` + `rotation{axis:x, angle:45, rescale:true}`
⇒ **坡道是 rail 自带的 shape，不靠垫方块**。

### 1.2 恒速 2.0 没有「行走物理」

`minecart-config.js` 只有 `speed: 2.0`，无加速度概念。下坡不加速、上坡不减速、松手不滑行。

### 1.3 格坐标表示自带 320 行补丁（实测函数体行数）

| 函数 | 行号 | 行数 | 它存在的唯一理由 |
|---|---|---|---|
| `planMinecartStep` | L237-452 | **216** | 跨格中心才决策 + 9 个分支 |
| `findLinked` | L121-145 | 25 | 相邻同朝向才算连挂 |
| `canActivateStatic` | L98-112 | 15 | 格邻接判据 |
| `alignToTrack` / `checkTurn` | L40-72 | 26 | 四朝向择向 |
| `carInFront` / `isHeadOn` | L85-190 | 18 | round 基与 floor 基两套索引 |
| `cellKey` / `roundKey` / `frameView` | — | 11 | 双索引 + 帧前快照 |
| **合计** | | **320** | |

这些补丁的注释里记着实测缺陷：两车互等死锁、偶数间距互相穿过、都吸附同一格重叠、
行为依赖遍历顺序（`[a,b]❌/[b,a]✅`）。**它们不是实现得差，是「格 + 朝向」表示的固有代价。**
换成沿轨距离 s 后，相向/追尾/占用都变成**一维区间重叠**，整类消失。

---

## 2. 目标与非目标

### 目标
1. 轨道 = 原版语义的薄片贴顶面，朝向由邻居推导，含自带坡道档；
2. 矿车沿轨道连续行走，有重力/阻力/惯性（下坡加速、上坡减速、无动力滑行至停）；
3. 多节刚性列车（真正连挂，不是各自独立跑）；
4. 互动保留现有全部玩家入口语义（放置/激活/拾取/乘坐/爆炸/reload）；
5. 造型复用现有矿车渲染器。

### 非目标（明确不做）
- ❌ **相机翻滚**：用户 v1.51 已裁定「不要歪头」（`view-bob.js:87`）。上游 `RiderCamera` 全部价值就是 roll，不搬。
- ❌ **车厢内走动 / 门 / 站台 / 地铁 ATO**：1.0 格矿车装不下人走动（上游那是 19.9 格长车厢）。`physics/transit` 5708 行整块不进本次。
- ❌ **过山车语义**：竖直回环/螺旋/心形线/G 力 HUD/游乐评分（上游 ~4400 行）全部不搬。
- ❌ **倾斜（bank）轨道**：原版 rail 无 bank；引入它必然要求相机 roll，与上一条冲突。
- ❌ 不动现有矿车造型/贴图/材质（用户要求复用）。

### 反目标（做成了也算失败）
- 玩家已铺的轨道存档后变成空气或错位；
- 铺轨要学新工具/新 UI 才能玩（原版是「拿轨道右键地面」）；
- 车在弯道视觉脱轨或压进旁边方块；
- 为了「物理真实」让车在平轨上推一下就停、玩家以为坏了（见 §5.1 的动力裁定）。

---

## 3. 架构总览

```
src/voxel/blocks-data.js          改 2 项 + 新增 0~4 项（轨道方块声明）
src/voxel/rail-shape.js     新增  轨道 shape 推导纯函数（邻居 → 10 档）★唯一权威
src/mesh/mesher.js                加 rail TEMPLATES（10 档）+ 亚体素碰撞盒
src/core/world-editor.js          编辑后触发邻居 shape 重算（复用既有传播骨架）
src/track/track-line.js     新增  中心线：轨道格连通图 → 节点 → 样条 → 弧长表（派生）
src/track/spline.js         新增  译自 RCMC track/math（向心 Catmull-Rom + 弧长表）
src/track/track-physics.js  新增  译自 RCMC PhysicsIntegrator + Train（一维）
src/entities/minecarts/           重写 system（state 换 s）、config 加物理常量
src/render/minecart-renderer.js   矩阵来源换成 frameAt(s)，几何/材质不动
src/player/player.js              乘坐段改沿 frame.up；入口键位不变
src/player/physics.js             _minecartHit 从 cell-based 改 AABB
```

**依赖方向**：`track/` 与 `entities/` 同属 Worker 同构层（无 DOM 无 three）。
`track/` 可 import `voxel/`；`entities/minecarts` import `track/`。
⚠️ `check-architecture.mjs` 的 `LAYER_ORDER` 不含 `track`/`entities` ⇒ 不受方向检查约束，
但**必须自我声明同构**（`ISOMORPHIC_DECLARED` 正则会抓「声明了同构却 import three」）。
建议把 `src/track` 加进 `ISOMORPHIC_DIRS`（那是全局基础设施改动，见 §8 测试范围）。

### 3.1 权威与派生（红线 1）

| 数据 | 地位 | 存储 |
|---|---|---|
| 轨道**方块**（id + meta 的 shape 位） | **唯一权威** | 既有 `blocks`/`meta` typed array + `edits` |
| 轨道**中心线**（节点/样条/弧长表） | **派生，可随时重建** | 内存缓存，不写盘 |
| 矿车 state `(lineId, s, v)` | 唯一权威 | 既有 `entities` store |
| 矿车世界 position | **派生**（每帧从 s 算） | 见 §4.4 的持久化裁定 |

⇒ **零新持久 store、零 DB_VERSION 升级**（现有 `meta`/`edits`/`entities` 三个够用）。
这一条几乎单独决定了选型：上一轮调研的「独立轨道网络」路线要第四个 store，
而 `persistence.js` 遇到更高版本会**删库重建**（注释记了 RedCity 那次实测）⇒ 切分支清档。

---

## 4. 轨道设计

### 4.1 方块声明

**方案：复用现有两个名字，改声明；不新增方块。**

```js
// sand_train_track        → 直轨 + 坡道（shape 位区分）
// sand_train_track_corner → 转角（保留名字，语义收窄）
{"name":"sand_train_track","solid":false,"supportsPlayer":false,"opaque":false,
 "cullMode":"cutout","orientationModes":0,"geometry":"rail","shadowCast":false}
```

⚠️ **四个字段各自的后果，逐条都是本仓已记的坑**：

| 字段 | 取值 | 理由 |
|---|---|---|
| `solid` | **false** | 原版 rail 不拦玩家。⚠️ 连带四项后果（面剔除/AO/blocklight/炮塔 LOS 与弹丸阻挡）全部按「非实心」走，正是想要的 |
| `opaque` | **false** | ☠️ 非 box 几何**必须显式** `opaque:false`（`blocks-data.js:384` 原文），否则四项后果 |
| `cullMode` | **cutout** | 原版 rail.png 实测 **112/256 全透明**（rail_corner 148/256）⇒ 必须 alphaTest 镂空，opaque 通道会让它变实心块 |
| `orientationModes` | **0** | ☠️ 形态由 meta 的 shape 位表达，**设 4 会让放置期写低 2 位 ⇒ 与 shape 位打架**（栅栏同一条坑，`blocks-data.js:391`） |
| `shadowCast` | false | 零厚度片投影会在地面留一条硬边（lilypad/ladder 同口径） |

**为什么复用名字而不新增**：`sand_train_track` 已在 `faces-data` / `wet-material-data` /
`atlas.json` / `icons.json` / `check:data` 的矿车契约里。复用 ⇒ 玩家已铺的轨道**原地变形态**，
存档零迁移；新增 ⇒ 旧轨道要么留着实心沙地、要么写迁移代码。

⚠️ **代价（必须让用户知道）**：复用名字后**旧存档里那些轨道格的 meta 低 2 位是旧 orient 值**，
新语义下会被读成 shape 位 ⇒ 首次加载形态可能错。解法见 §4.3 的「meta 重算」。

### 4.2 shape 位布局（避开低 2 位，照栅栏先例）

```js
// src/voxel/rail-shape.js —— 唯一权威
export const RAIL_SHAPE = Object.freeze({
  NS: 0, EW: 1,            // 直轨
  NE: 2, NW: 3, SE: 4, SW: 5,   // 转角
  ASC_N: 6, ASC_S: 7, ASC_E: 8, ASC_W: 9,  // 坡道
});
// 存进 meta 的 bit2~5（4 位够表 10 档），低 2 位留给既有 orient 语义不动
export const RAIL_SHAPE_SHIFT = 2;
```

☠️ **位布局避开低 2 位是硬约束**：低 2 位是全仓既有 orient 语义（台阶/梯子/床/栏杆），
占它会让那些方块静默旋转。栅栏 `FENCE_CONN` 用 bit2~5 就是这个理由（`mesher.js:491`）。
10 档需要 4 位（bit2~5），与栅栏掩码**同一区间但语义不同** —— 两者是不同的 geometry，
不会同格共存，无冲突。

### 4.3 shape 推导与重算时机

**推导规则（`rail-shape.js` 纯函数，Worker 同构）**：

1. 扫四邻（同 y）+ 上下各一格的邻居轨道 → 得连接集合；
2. 恰好 2 个连接且共线 → 直轨档；
3. 恰好 2 个连接且垂直 → 转角档；
4. 有邻居在 y±1 且水平相邻 → 对应 `ascending_*` 档；
5. 0 或 1 个连接 → 默认 NS（原版孤立 rail 也是 NS）；
6. 3+ 个连接 → 原版会选一个，本设计取「与当前 shape 最接近的那对」（避免抖动）。

**重算时机 —— 复用既有传播骨架，不新造机制**：

`world-editor.js` 已有 `_propagateSupport(x,y,z,report,depth)`，在 `setBlock`/`setBlocks`
两条路径上都跑，递归有界（`SUPPORT_MAX_DEPTH`）。本设计**在它旁边加一个同形的
`_propagateRailShape`**：变更格的四邻若有轨道 → 重算它们的 shape → 写 meta → 计入同一份 report。

⚠️ **三条必须注意**：
- **只写 meta 不改 id** ⇒ 走 `world.setBlock(x,y,z, sameId, newMeta)`，天然进 edits + remesh；
- **递归要有界且不回访**：shape 只依赖邻居的**存在性**不依赖邻居的 shape ⇒ **一层就够，不需要递归**（这是与支撑传播的关键区别，支撑会连锁掉落）；
- **首次加载的旧 meta**：GEN 后 / column ready 时对该 column 的轨道格跑一次推导 ⇒ 旧存档自动纠正，**不需要存档迁移代码**。

☠️ **这是本设计唯一新增的「编辑期方块写入」路径**，必须与 `_propagateSupport` 同口径
（同一份 report、同一次 version bump、同一次 remesh），否则会出现「徒手铺轨与 TNT 炸轨语义撕裂」——
那正是 `_propagateSupport` 注释里记的、已经犯过一次的错。

### 4.4 几何与碰撞

**几何**：10 档 TEMPLATES，照 ladder/lilypad 的单片手法：

```js
// 直轨 NS：零厚度水平片，y = 1/16（原版 from[1] to[1]）
TEMPLATES.rail = [{ v:[[0,1/16,0],[1,1/16,0],[1,1/16,1],[0,1/16,1]], face:2, ds:true }]
```

⚠️ **顶点序必须照 `FACE_VERTICES[2]`（+Y 面）**，否则贴图横躺（ladder 注释记的同一条坑）。
⚠️ `ds:true` 双面（从下方看也要可见）。
⚠️ **坡道档不能用既有 `rotateOffset`**：它只绕 Y 转（`mesher.js:69-76` 实测四档全是 Y 轴），
转不出 45° 斜面 ⇒ 坡道 4 档必须**显式写顶点**，不是旋转产出。这是与台阶/栏杆的关键区别。

**碰撞**：`solid:false` ⇒ 不进 `_collectBoxes` 的盒集 ⇒ **玩家直接穿过去，站在下面那格方块上**。
这与原版一致（原版 rail 无碰撞盒），也**不需要动 `player/physics.js` 的碰撞路径**。

☠️ **但要核对一个连带效应**：`solid:false` 后轨道格不再挡雨（`rain-shelter.js` 判据是
实心 ∧ 非 cutout ∧ 非 cloud）—— 轨道本来就是 cutout，改前改后都不挡雨，**零回归**。

### 4.5 贴图

原版 `rail.png` / `rail_corner.png` 真烘（用户既有裁定：缺方块真烘不用近似顶替）。
`powered_rail` 等动力轨**本次不做**（§5.1 若选「巡航力」方案就不需要它们）。

⚠️ **烘焙 = 数据格式转换**：把原版 16×16 PNG 转进本仓 atlas，不产生新美术资源。
流程：放进 `assets/textures/` → `npm run atlas` → `npm run icons`（背包图标要重烘）。
⚠️ **新增 textures 子目录会重排 tile 坐标** ⇒ 必须重跑 atlas + icons，且 `check:data` 的指纹门会抓过期。

### 4.6 容量影响（必须实测，不能假设）

cutout 现容量 `active:550 × avgVerts:3200` = 2.20M 顶点，实测峰值 38.3%（余量 61%）。
轨道从 opaque 搬到 cutout，但**每格顶点从 box 的 24 降到单片的 4**（面剔除后更少）。

⇒ **方向上是 cutout 增加、opaque 减少，净内存大概率下降**。
但 ☠️ **cutout 扩容是离散 ×1.5 跳增**，reserved 峰值超一个顶点就整批跳 ⇒
**必须实测算净增量**（用户既有裁定：动 cutout 前必须实测，不能假设有余量）。
判据 = reserved（1.25 × 已用）相对**初始**容量，跑 `bench --check` 四场景。

---

## 5. 矿车行走设计

### 5.1 动力模型（**这是最需要你裁定的岔口**）

移植物理后，平轨无动力车会自己停（上一轮实测：初速 2.0，**6.3 秒后 v=0**）。
三个选项：

| 方案 | 行为 | 代价 |
|---|---|---|
| **A. 巡航力（推荐）** | 激活后维持目标速度（默认 2.0，与现状同值），物理只管坡道与惯性：下坡超速、上坡掉速、断电滑行 | 与现状手感最接近；「能量守恒」不变式只在**滑行态**成立，需在测试里分态断言 |
| B. 纯滑行 | 照搬上游：推一下滑一段就停，要持续跑必须铺动力轨 | 最真实，但**改变现有玩法**（玩家现在激活一下车就一路走到头），且要新增动力轨方块 + 烘焙 |
| C. 地铁牵引 | 上游 ATO 全套 | 需要站台/线路，是另一个 Epic，本次不做 |

**我推荐 A**，理由：用户要的是「行走逻辑更真实」，而 A 已经给出下坡加速/上坡减速/惯性滑行；
B 会把「激活」从「发车」变成「推一把」，那是玩法退化而非改进。
⚠️ 但这是**观感取舍，我不替你定** —— 见 §9 岔口 1。

### 5.2 state 形状

```js
{
  lineId: string,       // 所在中心线 id（派生自轨道连通分量）
  s: number,            // 沿轨距离（格），唯一位置自由度
  v: number,            // 沿轨速度（格/秒），带符号
  powered: boolean,     // 巡航力开关（方案 A）；替代旧 movementState
  // ---- 派生，不持久 ----
  position: [x,y,z],    // 每帧从 frameAt(s) 算，供既有索引/渲染/乘坐用
}
```

**旧字段全部删除**：`orientation`（由 frame.forward 派生）、`movementState`、
`lastTrack`、`pendingTargetCell`、`linked`（连挂改为 §5.4 的刚性列车）。

### 5.3 一维积分（译自 RCMC，已实测）

```
a = -g · forward.y        // 重力沿轨分量（forward 是单位向量，y 分量就是 sin坡度）
    - c_roll · v          // 线性滚阻
    - c_air · v · |v|     // 二次空气阻力
    + a_cruise            // 方案 A 的巡航力（伺服到目标速度，不是恒加加速度）
v' = v + a·dt             // 辛欧拉：先速度
s' = s + v'·dt            // 再用新速度推位置
```

⚠️ **四条载荷性约束，全部有实测出处**：
1. **必须辛欧拉**（先 v 后 s）。显式欧拉在振荡系统上泵能量 ⇒ 谷底的车会自己爬出来。上游 `PhysicsIntegratorTest` 钉住守恒，实测 100 秒漂移 3.4e-03。
2. **g 取本仓的 24.0**，不是上游 9.81。实测同一 24 格落差：g=9.81 峰值 20.6 格/秒，g=24 峰值 **32.2** ⇒ 取 9.81 会让「车下坡比人掉落慢一半」。
3. **子步 4**（上游默认）。单步 dt 在高速下会切弯内角。
4. **s 钳位到 [0, lineLength]**，跑到端点 = 停车（不是环绕）。上游 `DEAD_END` 同语义。

**成本**：上一轮实测 `Train.tick`（含 4 子步）**0.649 µs** ⇒ 50 辆/帧 **0.032 ms**
⇒ **留主线程**，不新增 Worker（红线 3 不受影响，与现有矿车同口径）。

### 5.4 多节刚性列车

上游语义：**整列共享一个 `(s,v)`**，各节沿 s 偏移 `carPitch`；重力取**全列平均**
（`Train.averageGravityAlongTrack`）—— 这是「长车过坡顶与短车不同」的真实来源。

本仓 `carPitch = 1.0`（车长 1.0 格，紧挨），列车上限沿用 `maxLinked: 10`。
连挂判定从「相邻格 + 同朝向」改成「**同一条中心线上 s 相邻**」—— 一次减法，不需要 `findLinked` 的 25 行递归。

### 5.5 相向/追尾/占用

全部变成**一维区间重叠**（译自 `TrainCollisions`，84 行）：

```
车占 [s - trainLength, s]，两区间重叠 ≥ MIN_OVERLAP(0.5 格) ⇒ 碰撞
```

⇒ **删掉**：`roundKey` 双索引、`pendingTargetCell` 跨帧声明、`frameReservations` 同帧预占位、
偶数间距对称接近补丁、`isHeadOn` 的 round/floor 一致性约束。

⚠️ **保留**：帧前快照（`beginFrame` 捕获）与跨车写入排队（`applyDeferred`）。
上游 `BlockSystem` 也做帧前快照 —— 那是「顺序无关」的必要条件，**不是格坐标的产物**。
本仓注释记的 `[a,b]❌/[b,a]✅` 实测依然适用。

### 5.6 弯道限速（**必须做，否则物理会给出荒谬结果**）

上一轮实测：本仓直角弯逐格节点下 **R_min = 0.18 格**，侧向 G：

| 速度 | 侧向 G |
|---|---|
| 2 格/秒（现状） | 2.28 g |
| 8 格/秒 | **36.4 g** |
| 12 格/秒 | **82.0 g** |

本仓无 G 力系统，玩家看不到数字，但**相机会瞬转**、车体会甩。
⇒ 按曲率钳速：`v_max = sqrt(a_lat_max · R)`，`a_lat_max` 取一个舒适值（建议 0.5g ≈ 4.9）。
R=0.18 时 v_max ≈ 0.94 格/秒（弯道自动减速），R=4.12（半径 8 格缓弯）时 v_max ≈ 4.5。

⚠️ 这会让**直角弯明显慢于直轨** —— 那是真实的（真车也这样），但是观感变化，见 §9 岔口 2。

---

## 6. 中心线（派生几何）

### 6.1 从轨道格到样条

1. 轨道方块按连通性分连通分量（四邻 + 坡道的 y±1）；
2. 每格取一个节点 = **格中心 + 轨面高度**（`x+0.5, y+1/16, z+0.5`）；
3. 走**向心 Catmull-Rom**（α=0.5，上游 `CatmullRomSpline`）+ 弧长表（`ArcLengthTable`）。

**为什么逐格放节点而不是只放拐点**（上一轮实测，这条决定了方案可行性）：

| 铺法 | 偏离节点折线 |
|---|---|
| 直角弯，**逐格节点** | **0.0741 格** |
| 45° 斜，逐格节点 | 0.0677 格 |
| 半径 8 缓弯，逐格节点 | 0.0043 格 |
| 直角弯，**只拐点** | **0.4444 格** ☠️ |
| 锯齿，只拐点 | **0.5000 格** ☠️ |

更强判据：逐格节点时曲线越出「该段两格并集盒」= **0.0000 格**
⇒ **中心线严格待在轨道格内**。「样条会切内角让车跑出轨道」这个直觉反对意见，在逐格节点下不成立。

### 6.2 坡道的节点高度

坡道档的轨面是 45° 斜面 ⇒ 该格节点取**斜面中点高度**（`y + 0.5 + 1/16`），
两端与相邻平轨格中心自然衔接。⚠️ 这条要**用真实 mesher 实测反解**，不能凭几何推
（用户既有裁定：附着/朝向类映射只能用真实 mesher 实测定）。

### 6.3 建表成本与缓存

上一轮实测（真实 `TrackSection` 构造）：

| 节点数 | 构造耗时 |
|---|---|
| 13 | **1.11 ms** |
| 100 | 1.83 ms |
| 1000 | **14.89 ms** ⇒ 吃满一帧 |

⇒ **缓存 + 增量重建**：中心线按连通分量缓存，轨道编辑只重建**受影响的那个分量**。
玩家一次铺一格 ⇒ 分量通常几十格 ⇒ 亚毫秒。
⚠️ 若实测出现超长轨道（1000+ 格）导致卡顿，再考虑进 Worker（新 RPC 要走红线 7 的版本协议）。
**本次先不做 Worker 化**，理由是实测成本在可接受区，且新增 RPC 是全局基础设施改动。

`frameAt(s)` 查询 **0.4~0.7 µs/次**，热路径无压力。

### 6.4 不做平行传输 frame

上一轮实测：平面闭环首尾 up 夹角 **0.0000°**，倾斜闭环 **0.0000°**，
只有螺旋状闭环才有 1.34° 残余。
本设计**无 bank、无翻滚、无螺旋** ⇒ **up 恒取世界上方**，`forward` 从样条切线取，
`right = forward × up`。**不搬 `ParallelTransportFrames`（175 行）与闭环残余摊平逻辑。**

⚠️ 坡道上 up 仍取世界上方（不是斜面法线）⇒ 车体在坡道上保持竖直，与原版矿车一致。

---

## 7. 互动设计（入口语义全部不变）

| 交互 | 现状键位 | 本设计 | 变的是什么 |
|---|---|---|---|
| 铺轨 | 背包选轨道 → 右键地面 | **不变** | 落点判据从「任意格」改成「**下方必须是实心方块顶面**」（原版语义），meta 由邻居推导而非玩家朝向 |
| 放矿车 | 选 `mine_cart` → 右键轨道 | **不变** | 预检从「下方一格是铁轨」改成「**命中格是轨道格**」（薄片贴在方块顶面，车就在轨道那一格，不再是上方一格） |
| 激活 | ctrl+左键（shift 后退） | **不变** | 置 `powered=true` + `v` 目标符号；连挂按 s 相邻 |
| 拾取 | 徒手左键 | **不变** | 命中仍走 `EntityManager.raycast`（红线 6），AABB 从格盒改成沿轨 OBB 的轴对齐包围 |
| 乘坐 | 站上车顶自动绑定 | **不变** | 跟随从「锁 y = 车Y+0.9」改成「沿 frame.up 偏移 0.9」；**无 roll** |
| 下车 | 空格 | **不变** | 边沿触发 + 0.25s 重绑冷却全部保留 |
| 爆炸摧毁 | TNT 半径 4 | **不变** | 距离从车位算，偏移口径不变 |
| reload 恢复 | 自动 | **不变** | 见 §7.2 |

☠️ **放矿车落点口径变了，这是必须注意的破坏性改动**：现状 `target.prevPos`（轨道上方一格），
新设计是**轨道格本身**（薄片不占满格，车与轨道同格）。
`player.js` 的 `CREATIVE_SPECIALS` 分支与 `attach-ray.js` 的注释都记着旧口径，要同步改。

### 7.1 乘坐的两条既有裁定必须保留

- **不得加位移阈值钳制**（`minecart-ride-follow-no-clamp`）：相向回弹是合法单帧位移（实测 1.9986 格），钳制会甩下乘客。新设计里回弹变成沿 s 退开，同样不得钳。
- **模态期刷基线**（`syncRideBaseline`）：模态开着时 `player.update` 被跳过而 `entities.update` 不跳 ⇒ 不刷基线会在解除模态那帧瞬移。新设计仍需要它，只是基线从 `position` 换成 `s`。

### 7.2 持久化（**这是需要你裁定的第二个岔口**）

`entitiesForColumn` 按 `state.position` 所属 column 过滤恢复。新 state 的一等字段是 `(lineId, s, v)`。

| 方案 | 做法 | 代价 |
|---|---|---|
| **A. 保留派生 position（推荐）** | serialize 时把当前 `position` 一起写进 snapshot，恢复时先用它定位 column，再从 s 重算 | 派生数据进 snapshot，**违反「派生不入权威」的精神**；但改动面最小，且 `lastTrack` 已是同性质的先例 |
| B. 跨 column 持久实体 | 改 `EntityManager` 支持「任一 column ready 就恢复全部列车」 | 更正确，但**改通用协议 ⇒ 影响炮塔/巢穴/龙等全部持久实体**，是全局基础设施改动 |

我推荐 A，并在文档里明确登记为**有意偏离**。见 §9 岔口 3。

⚠️ **中心线本身不持久**，reload 后从轨道方块重建 ⇒ 若玩家离线期间轨道没变，s 语义完全一致。
若轨道被改（另一个会话/未来的编辑功能），s 可能落在不同位置 ⇒ **恢复时钳位到 [0, len]**，
不静默丢弃（与上游 `DEAD_END` 同口径）。

---

## 8. 测试策略（Tier 分级）

### Tier 1（必须 TDD，RED→GREEN→REFACTOR）

**可直接译自上游的不变式**（上一轮已核对，全部是纯核心）：

| 不变式 | 来源 | 钉住什么 |
|---|---|---|
| 无摩擦能量守恒（容差 2%） | `PhysicsIntegratorTest` | 积分器没被改坏 |
| 峰值速度 = √(2gh)（容差 3%） | 同上 | 钉闭式解，不是钉自己上次输出 |
| 阻力减速且**不倒车** | 同上 | 防阻力把车推回去 |
| 等 s 增量 ⇒ 等空间位移 | `ArcLengthTableTest` | **防拿 u 当距离**（上游规则 3） |
| 曲线穿过每个节点 | `CatmullRomSplineTest` | §6.1 的 0.074 格结论的基础 |
| 重合节点不产 NaN | 同上 | 玩家乱铺轨的兜底 |
| 直线弧长 = 折线长（逐位） | 同上 | 实测偏差 0.000e+00 |

**本仓新增**：
- `rail-shape.js` 的 10 档推导（邻居集合 → shape，逐档枚举 + 3+ 连接的择对）；
- shape 位避开低 2 位（照 `test-mystical-site-fence.js:85` 的同形断言）；
- 编辑传播：铺一格 ⇒ 邻居 shape 更新；挖一格 ⇒ 邻居 shape 更新且**一层不递归**；
- 一维占用：相向/追尾/同格，**与遍历顺序无关**（保留既有 `[a,b]/[b,a]` 双向用例）。

### Tier 2（门禁断言）
- `check:data` 矿车契约改写：轨道两项仍须在 registry + 背包；`cullMode==='cutout'`、`opaque===false`、`orientationModes===0`、`solid===false` 四项逐条钉；
- 图标指纹（真烘原版贴图后必须重跑 icons）。

### Tier 3（只跑 check）
- 贴图地址 / alias / 文案。

### Tier 4（GPU 像素实测，不得宣称目视）
- 轨道薄片贴顶面（**取样点必须落在真实几何上**，用 `camera.project` 算包围盒，不写死屏幕坐标）；
- 10 档 shape 各自的形态（尤其 4 个坡道档，它们不是旋转产出）；
- 车体沿弯道不脱轨（**像素 + 几何双判据**：§9 岔口 4 的车宽问题）。

⚠️ **像素探针必须冻五个动态源**（玩家下落/海面/手臂/昼夜/viewBob+stepLift），
并**先藏同色宿主**；`page.route` 必须在 `goto` 之前注册。这些都有实测出处，不重复踩。

### 负向验证（每条判据都要做）
注入缺陷后断言必须**真 FAIL**，用 `edit` 注入 + 读回确认落地 + `cp` 副本还原（**不用 git checkout**）。
重点三条：① 积分器改显式欧拉 ⇒ 守恒断言红；② 拿 u 当 s ⇒ 等距断言红；③ shape 传播摘掉 ⇒ 邻居更新断言红。

### 测试范围（按最小充分集）
- 日常：`npm run check` + `test:unit` + grep 出的消费方 spec（`minecarts` / `minecart-render` / `test-physics`）；
- ☠️ **本改动碰了 `blocks-data.js` 的方块声明与 `check-architecture.mjs` 的 ISOMORPHIC_DIRS**
  ⇒ 属「全局基础设施」⇒ **收尾需要一次全套**（这是 AGENTS.md 明列的三种情形之一）；
- 碰了 mesher ⇒ 加 `bench --check`（~5min）。

---

## 9. 需要你裁定的四个岔口

| # | 岔口 | 选项 | 我的建议 |
|---|---|---|---|
| **1** | **动力模型**（§5.1） | A 巡航力（激活维持 2.0，坡道与惯性交给物理）／ B 纯滑行（推一把滑一段，要铺动力轨） | **A** —— B 把「激活=发车」变成「推一把」，是玩法退化 |
| **2** | **弯道限速**（§5.6） | A 按曲率钳速（直角弯自动降到 ~0.94 格/秒）／ B 不限速（相机瞬转、车体甩）／ C 只允许缓弯（拒绝直角铺轨） | **A** —— C 改变现有铺轨玩法，B 在高速下观感崩坏 |
| **3** | **持久化口径**（§7.2） | A 保留派生 position 进 snapshot ／ B 改 EntityManager 支持跨 column 持久实体 | **A** —— B 影响全部持久实体，是另一个 Epic |
| **4** | **车体宽度**（实测：1.0 格车在直角弯越出轨道格 **0.2172 格**） | A 接受（MC 原版也压格）／ B 收窄到 0.7（越出 0.0089 格）／ C 弯道动态收窄 | **A** —— 用户要求复用现有造型，收窄就是改造型 |

另有**两条我按既有裁定直接处理、不再问**：
- 相机 roll 不做（v1.51「不要歪头」）；
- 车厢造型复用现有矿车（本次明确要求）⇒ 不做车厢内走动。

---

## 10. 分步交付（每步可独立验收）

| 步 | 内容 | 验收判据 | 可回退性 |
|---|---|---|---|
| **1** | 轨道方块改声明 + 10 档几何 + shape 推导 + 编辑传播 + 真烘贴图 | Tier 4 十档形态像素实测；旧存档轨道自动纠正；cutout 容量实测不破门 | 独立 commit，可单独 revert（车还在跑旧逻辑，只是轨道变薄片 ⇒ **旧车判据会红，需同 step 2 一起上**） |
| **2** | 中心线 + 一维物理 + 单车 state 换 s | 能量守恒 / √(2gh) / 等距 / 弯道不脱轨；现有 12 条 E2E 的**玩法语义**全过 | 与 step 1 合并成一个可验收单元 |
| **3** | 多节刚性列车 + 一维占用（删 320 行格坐标补丁） | 相向/追尾与遍历顺序无关；10 节列车过坡顶与单车不同 | 独立 commit |
| **4** | 弯道限速 + 乘坐沿 frame.up + 持久化 | 乘坐跟随/空格下车/模态刷基线/相向回弹不甩人 | 独立 commit |

⚠️ **step 1 与 2 必须一起验收**：轨道变薄片后 `solid:false`，旧车的「下方一格是铁轨」
判据与 `_minecartHit` 的 cell-based 碰撞都会失效 ⇒ 单独上 step 1 会让矿车玩法当场坏掉。

---

## 11. 已知风险与未核边界

1. **原版矿车移动算法我没有源码**。磁盘上四个仓库 grep `moveAlongTrack|AbstractMinecart|EntityMinecart` 全部零命中 ⇒ §5 的物理**来自 RCMC（已编译实测）**，不是原版逐位复刻。原版矿车的实际公式（如 `MAX_MINECART_SPEED`、坡道加速系数）**未核**。若你要「与原版逐位一致」，需要另找反编译源码。
2. **坡道节点高度要用真实 mesher 反解**（§6.2），设计阶段没测。
3. **cutout 净增量未测**（§4.6），方向上应下降但必须实测。
4. **`sand_train_track` 复用名字后的旧 meta 纠正**（§4.3）依赖「首次加载跑一次推导」，该路径的时序（GEN 后 vs column ready）需要在实施时确认。
5. **3+ 连接的择对规则**（§4.3 第 6 条）原版行为未核，本设计自定为「与当前 shape 最接近」以避免抖动。
6. **上游行数折算的 JS 行数是估值**，不是实测。

---

## 12. 许可

RCMC **LGPL-2.1**，代码可移植/修改，需保留许可与来源声明。
译自它的三个文件（`spline.js` / `track-physics.js` 及占用判据）在文件头注明
`译自 RCMC (mica-technologies/RCMC, LGPL-2.1)`。
原版 rail 贴图来自 `minecraft-assets-1`（PrismarineJS 抽取），沿用本仓既有真烘口径。
**本次零新增美术资源创作** —— 贴图是原版素材的格式转换，车造型复用现有。