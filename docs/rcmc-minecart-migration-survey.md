# RCMC（Rails & Coasters: Minecraft）矿车/轨道迁移调研

> **性质**：调研报告（只读勘察 + 独立编译上游纯核心跑真实探针，**未改动本仓任何生产代码、未跑本仓测试**）
> **上游**：`~/ttt/mc/RCMC`（`github.com/mica-technologies/RCMC`，Minecraft **1.12.2 Forge** mod，mod id `rcmc`）
> **上游基线**：`dc580c1`（2026-11-13，`Give coaster cars depth shading and the fittings of a real car`），228 次提交
> **上游体量**：`src/main/java` **299 文件 / 58379 行** + `src/test` **141 文件 / 18964 行**（137 个 `*Test`）
> **本仓核对基线**：`40a25ac`（2026-12-04），`blocks-data.js` **191** 方块 / `assets/structures` **79** 个结构 JSON + 11 个 meta
> **许可**：**LGPL 2.1**（`LICENSE`）—— 比本仓已用的 MIT / GPL 素材更宽松，代码可移植，需保留声明
> **姊妹报告**：[`minejs`](minejs-migration-survey.md) · [`minicraft`](minicraft-migration-survey.md) ·
> [`minecolonies`](minecolonies-migration-survey.md) · [`valhelsia7`](valhelsia7-migration-survey.md)
> **本仓现有矿车规格**：[`2026-09-30-minecart-design.md`](superpowers/specs/2026-09-30-minecart-design.md)（v1.x 已交付）

---

## 0. 结论摘要（先说最重要的四条）

### ① 上游**没有矿车**，也没有方块轨道 —— 它是另一套东西 ☠️

全仓 grep `EntityMinecart|BlockRail|golden_rail|detector_rail|activator_rail` **零命中**
（`minecart` 只出现 2 次：创造栏图标 `Items.MINECART`、和一句注释拿 vanilla 做对比）。
`README` 与 `docs/index.md` 都明确把自己定位成「**不是换了贴图的矿车**」：

| | vanilla / 本仓现状 | RCMC |
|---|---|---|
| 轨道形态 | 方块对齐、45° 量化 | **任意 3D 样条**，穿过玩家放的节点 |
| 轨道载体 | 方块（`sand_train_track`） | **完全不是方块** —— 存在 `WorldSavedData`，客户端自建 mesh |
| 车运动 | 格到格跳 | 沿弧长参数化曲线的**连续距离 s** |
| 物理 | 恒速 + 推一下 | **能量守恒仿真**：重力 / 阻力 / 爬坡链 / 弹射 / 制动 |
| 乘坐 | 坐上车 | 相机锁死在车上（含**翻滚**）；地铁可**在行驶车厢里走动** |
| 列车 | 单车 + 相邻同向连挂 | **刚性多节**，共享一个 `TrainState` |

⇒ **不存在「把上游矿车逻辑搬过来」这件事**。可迁移的是它的**轨道几何 + 一维物理内核**，
而「轨道附着」在上游根本不存在 —— 轨道不是方块，所以没有「附着到哪个方块面」这个问题。
**这是本次调研最需要先说清的一条**：用户提的三项（行走 / 附着 / 载具）里，
**行走与载大有可迁移的成熟实现，附着这一项上游是空集**（它的等价物是「节点吸附到既有轨道自由端」，
见 §3.3，语义完全不同）。

### ② 真正值得搬的是 **一维物理内核**，而且它**已经被上游证明可独立运行**

上游有一条载荷性架构约束（`CLAUDE.md` 规则 1）：`track.math` / `physics` / `builder`
**永不 import Minecraft 类型**。我实测验证了这条不是文档吹牛：

```
把 track/ + physics/ + builder/ + rating/ 拷进空目录（删掉 track/storage）
只补一个 3 行的 RcmcConstants 替身（唯一被用到的常量是 SECONDS_PER_TICK = 0.05）
⇒ javac 127 文件 / 21436 行 全部编译通过，199 个 class，零 Minecraft 依赖
```

**这与本仓红线 8（主线程/Worker 同构纯函数）天然同构** —— 上游为了「裸 JVM 可单测」而做的隔离，
正好就是本仓为了「gen/mesh 核心无 DOM 无 three」而要求的隔离。移植时**不需要重构它的分层**。

| 优先 | 能力 | 本仓现状（已 grep 核对） | 上游实现质量 |
|---|---|---|---|
| **P0** | **一维沿轨物理**（重力沿轨分量 / 线性滚阻 / 二次空气阻力 / 辛欧拉 / 子步） | `minecart-config.js` 只有 `speed: 2.0` 恒速，**无加速度概念** | ⭐⭐⭐ 133 行 `PhysicsIntegrator` + 434 行 `Train`，能量守恒有断言 |
| **P0** | **沿轨距离 s 作为唯一自由度** | `position[3]` + `orientation 0-3` + `lastTrack` + `pendingTargetCell` + 双索引（floor/round） | ⭐⭐⭐ `TrainState` = `(distance, velocity)` 两个数 |
| **P1** | **样条轨道 + 弧长表 + 平行传输 frame** | 零（轨道是方块，朝向 4 档） | ⭐⭐⭐ 951 行 `track/math`，四个不变式有单测 |
| **P1** | **多节刚性列车**（共享 state + 沿 s 偏移 + 全列平均重力） | `findLinked` 相邻同向连挂，**每辆独立跑自己的 update** | ⭐⭐⭐ `TrainSpec.offsetOfCar` + `Train.averageGravityAlongTrack` |
| **P1** | **轨道侧硬件**（爬坡链 / 弹射 / 制动段 / 驱动轮 / 站台） | 零 | ⭐⭐⭐ 1545 行 `physics/element`，13 个类 |
| **P2** | **地铁 ATO**（牵引曲线 / jerk 限制 / 停车曲线 / 站台门循环 / 闭塞信号） | 零 | ⭐⭐⭐ 5708 行 `physics/transit`，28 个类 |
| **P2** | **行驶车厢内走动 + 门洞上下车 + 缺口板** | 坐车顶跟随（`_updateMinecartRiding`） | ⭐⭐ `CarSeating` 262 行 + `TrainFloors` 302 行（**含 MC 类型，需重写**） |
| 🔴 | 相机翻滚 / G 力 HUD / greyout / 游乐评分 | 零 | ⭐⭐ 但**本仓用户已裁定「不要歪头」**（见 §5.A） |

### ③ 上游有三处「文档说有、实际有边界」—— 别按 README 去找

| README / 文档宣称 | 实测 |
|---|---|
| 「a car cannot leave the rails through numerical error」 | 属实，但**代价是轨道必须预先存在**：`ArcLengthTable.paramAtDistance` 对 s **钳位而非环绕**，跑出轨端 = `DEAD_END` 停车（实测 §4.⑮） |
| 「Fixed block sections for multi-train operation, with real crashes」 | 属实，但 `TrainCollisions` **只查 coaster，metro 交给 `LineSignals`**；且 `MIN_OVERLAP = 0.5` 格以下不算撞 |
| 「`LineSignals` shipped complete and entirely unreachable」（上游自己在 TRANSIT.md 里留的警示） | 这是**上游自曝的历史缺陷**，已修。它给的规则值得本仓抄：**合并后 grep 公共入口，无调用者就是没接线，测试再绿也不算** |

### ④ 最大的落地障碍不是代码，是**轨道载体与本仓红线冲突**

上游轨道**不是方块**（实测：`world/` 全包只有 `PlatformBuilder` / `SignalHeadPlacer` / `MetroFabric`
调 `setBlockState`，**没有一处写轨道方块**）。直接照搬会同时撞三条红线：

- **红线 1**（数据只有一份权威）：轨道几何成了 `blocks` typed array 之外的**第二份世界权威**；
- **红线 2**（删除预生成，存档只存 edits diff）：轨道要新的持久 store，而本仓只有 `meta` / `edits` / `entities` 三个；
- **红线 4/5**（单一 meshing 管线 / section 粒度 BatchedMesh）：上游 `TrackRenderer` 是独立的
  自建 mesh + 32 格 cell 剔除，**平行于本仓的三通道发布**。

⇒ **§6 给的三条路线全部绕开了这一点**：轨道继续是本仓的方块，只把**中心线**抽成派生几何。

---

## 1. 上游全貌（58379 行都是什么）

### 1.1 分层与「零 MC 依赖」边界（实测编译验证）

| 包 | 行数 | 内容 | 零 MC 依赖 | 与本仓的关系 |
|---|---|---|---|---|
| `track/math/` | **951** | `Vec3` / `CatmullRomSpline`（向心 α=0.5）/ `ArcLengthTable` / `TrackFrame` / `ParallelTransportFrames` | ✅ 实测 | **可直接对应本仓 `src/mesh/` 或新 `src/track/`** |
| `track/`（顶层） | **3702** | `TrackSection` 654 / `TrackNetwork` 610 / `SectionSurgery` 407 / `TrackAttachment` 253 / `TrackPicker` 224 / `TrackClearance` / `ClearanceSweep` / `TrackWalk` | ✅ 实测 | 轨道图 + 编辑 + 拾取 |
| `track/validation/` | 767 | `TrackValidator` 406 + 阈值（**自认「admitted guesses」**） | ✅ | 建造期警告，非物理 |
| `track/element/` | 1961 | 9 种预制弯道（`Curve` / `Helix` / `VerticalLoop` / `Corkscrew` / `AirtimeHill` / `Slope`）+ `HeartlineShaper` + `InversionPath` | ✅ | **本仓不需要**（见 §5.B） |
| `physics/`（顶层） | **1998** | `Train` 434 / `TrainSpec` 316 / `CarSeating` 262 / `PhysicsIntegrator` 133 / `GForces` / `Heartline` / `TrainState` 39 | ✅ 实测 | **P0 移植目标** |
| `physics/element/` | 1545 | `StationPlatform` 408 / `RideElementSet` 245 / `ChainLift` / `LaunchTrack` / `BrakeRun` / `DriveTyres` / `TransferTrack` / `VelocityServo` | ✅ | 轨道侧硬件 |
| `physics/transit/` | **5708** | `TransitSystem` 1045 / `LineService` 652 / `TransitStopController` 355 / `TrainDriver` 230 / `TractionProfile` 98 / `JerkLimiter` 62 | ✅ 实测 | 地铁全套 |
| `physics/block/` | 1274 | `BlockSystem` 771（coaster 闭塞） | ✅ | 多车安全 |
| `physics/ride/` | 1064 | `RideController` 281 / `RideTuning` 299 / `TrainCollisions` 84 | ✅ | 游乐运营 |
| `builder/` | 1125 | `TrackBuildSession` 223 / `PieceBuildSession` 245 / `PiecePalette` 243 / `SegmentElements` 199 | ✅ 实测 | 建造会话（**纯 Java，可搬**） |
| `rating/` | 1335 | 兴奋度 / 强度 / 恶心度 | ✅ | **本仓不需要** |
| `track/storage/` | ~1500 | 7 个 NBT codec | ❌ | 需重写成本仓 JSON |
| `world/` | **6268** | `RcmcWorldState` 822 / `TrackSupports` 390 / `MetroFabric` 399 / `TrainFloors` 302 / `PlatformBuilder` 210 | ❌ | **需重写**（Forge 事件 / `AxisAlignedBB`） |
| `entity/` | 937 | `EntityCoasterCar` 881 | ❌ | **需重写**（Forge Entity） |
| `client/render/` | 3920 | `MetroCarModel` 1396 / `RenderCoasterCar` 475 / `CarModel` 394 | ❌ | 本仓复用现有矿车造型 |
| `client/render/track/` | 2126 | `TrackMeshBuilder` **923（零 MC！）** / `TrackRenderer` 632（Forge） / `TrackMeshCells` 178 | 部分 ✅ | mesh 生成器可搬，发布层要接本仓 |
| `item/` `block/` `command/` `net/` `sound/` `mixin/` | 余下 | Forge 界面 | ❌ | 全部重写 |

**可移植纯核心合计 ≈ 21436 行**（127 文件，实测独立编译通过）。
其中**真正对本仓有用的**是 `track/math`(951) + `physics` 顶层(1998) + `physics/element`(1545) ≈ **4500 行**，
`transit`(5708) 视是否要做地铁而定，`track/element`(1961) + `rating`(1335) 基本不需要。

### 1.2 核心设计决策：**一个自由度**

上游 `CLAUDE.md` 原话：

> A train on a track has exactly one degree of freedom: distance along the track.
> Everything else — world position, orientation, rider camera — is a pure function of that scalar
> and the track geometry.

买到的三件事（`docs/design/PHYSICS.md`）：
1. **精确能量守恒** —— 没有约束求解器在偷偷注入/吸收能量；
2. **数值误差不可能脱轨** —— 「脱轨」不是一个可表示的状态；
3. **便宜** —— 每列车每 tick 一次标量积分。

**这与本仓现状的对比是本次调研最有价值的一条**：本仓 `minecart-system.js` **920 行**里，
**实测 320 行是「格坐标 + 朝向」这套表示专属的函数体**（不含 JSDoc）：

| 函数 | 行号 | 行数 |
|---|---|---|
| `planMinecartStep` | L237-452 | **216** |
| `findLinked` | L121-145 | 25 |
| `canActivateStatic` | L98-112 | 15 |
| `alignToTrack` | L40-52 | 13 |
| `checkTurn` | L60-72 | 13 |
| `carInFront` | L181-190 | 10 |
| `availableTrackDirections` | L26-34 | 9 |
| `isHeadOn` | L85-92 | 8 |
| `frameView` | L170-174 | 5 |
| `cellKey` / `roundKey` | L17-19 / L153-155 | 3 + 3 |
| **合计** | | **320** |

另加 service 侧的双索引 / 帧前快照 / 预占位 / 排队：`syncIndex` 12 + `carAtRound` 10 +
`beginFrame` 10 + `applyDeferred` 17 + `carAt` 6 + `ridingCarFor` 12 = **67 行**（部分可复用）。
⇒ **「约 400 行」的量级成立**（320 函数体 + 部分 service），但**不是全部能删** ——
`applyDeferred` 的排队机制与 `beginFrame` 的帧前快照在一维下**仍然需要**（上游 `BlockSystem` 也做帧前快照）。

这些函数处理的具体麻烦：

| 本仓的麻烦 | 上游为什么没有 |
|---|---|
| `cellKey`（floor 基）与 `roundKey`（round 基）**两份索引** | 只有一个 `s`，没有格 |
| `isHeadOn` 必须用 round 而 `frontX` 也用 round，否则**两车互等死锁**（注释记了实测） | 相向 = 两个 s 区间重叠，一次减法 |
| 偶数间距对称接近时 round 格距 **2 直接跳 0** ⇒ 两车互相穿过（注释记了实测 + 补丁） | s 是连续的，不存在跳格 |
| `pendingTargetCell` 跨帧声明 + `frameReservations` 同帧预占位 | 沿轨占用 = 区间，`TrainCollisions.overlap` 84 行搞定 |
| `_frameView` 帧前快照（否则行为依赖遍历顺序，注释记了 `[a,b]❌/[b,a]✅`） | 同样需要（上游 `BlockSystem` 也做帧前快照），但**只有一维** |
| 相向碰撞回弹到 `lastTrack`（否则都吸附到同一格重叠） | 沿 s 退开即可 |

⇒ **这些补丁不是本仓实现得差，是「格 + 朝向」表示的固有代价**。换成 s 之后它们**整类消失**。

---

## 2. 实测：一维物理内核（用上游真实类跑，不是替身）

全部探针在 `/tmp/rcmc-clean-8OG9LL`，`javac` + `java`（JDK 17），
**编译的是上游原文件**（只补 `RcmcConstants.SECONDS_PER_TICK`）。

### 2.1 能量守恒与 √(2gh)（③）

山谷形轨道（两端 y=20、中间 y=1，60 节点），从最高点静止释放，**零摩擦零阻力**：

| 判据 | 实测 | 理论 | 相对误差 |
|---|---|---|---|
| 峰值速度 | **19.3073** 格/秒 | √(2·9.81·19) = 19.3075 | **0.001%** |
| 100 秒（2000 tick × 4 substep）能量最大相对漂移 | **3.417e-03** | 0 | 0.34% |

⇒ 辛欧拉 + 4 子步在 100 秒尺度上漂移 0.34%，**上游的「精确守恒」是工程意义上的，不是逐位**。
引用时必须带上「100 秒 / 4 substep」这个边界。

### 2.2 重力常数：本仓 24 vs 上游 9.81（㉔）

**本仓 `player/physics.js` 的 `GRAVITY = -24.0`**，上游 `RcmcConfig.gravity = 9.81`
（它自己的注释说「真实 9.81 在 MC 的一格一米尺度下读起来太飘」—— 但**它用的是 9.81，本仓用 24**）。

同一 24 格落差：

| g | 峰值速度 | √(2gh) |
|---|---|---|
| 9.81（上游） | 20.603 | 21.700 |
| **24.0（本仓）** | **32.170** | 33.941 |

⇒ **移植时 gravity 必须取本仓的 24**，否则玩家会觉得「车下坡比人掉落慢一半」。
这是一条**必须显式裁定的偏离**，不能默认照搬上游数值。

### 2.3 平轨无动力会自己停下来（㉗）

12 格直角弯，初速 2.0（= 本仓矿车恒速），只给重力 + 滚阻 0.01 + 空气阻力 0.0015：

```
6.30 秒后 v = 0.0000，停在 s = 12.043（正好轨端）status = DEAD_END
```

对照本仓：恒速 2.0 走完 12.043 格用 **6.02 秒**，且**永远不停**（撞到轨端才 `stopped()`）。

⇒ **这是玩法语义的根本变化**：移植后「激活一下车就一路走到头」变成「推一下车会滑一段然后停」。
**必须配动力**（爬坡链 / 驱动轮 / 地铁牵引）才有持续运行，否则玩家会觉得「车坏了」。

### 2.4 制动段真能停住（⑰）

`BrakeRun(sectionId, start=23.1, end=38.4, targetSpeed=0, decel=3.0, Mode.BLOCK)`：

```
峰值 v = 14.698 → 终态 v = 0.00000，s = 38.419（轨端）
```

⇒ 轨道侧硬件是**可用**的，不是半成品。`VelocityServo` 的 deadbeat 律保证不会过零倒车。

### 2.5 成本（⑱⑲，红线 3 判据）

| 规模 | 弧长 | `TrackSection` 构造 | `frameAtDistance` |
|---|---|---|---|
| 13 节点 | 10.9 格 | **1.11 ms** | 1.540 µs/次 |
| 100 节点 | 90.0 格 | **1.83 ms** | 0.368 µs/次 |
| 1000 节点 | 908.1 格 | **14.89 ms** | 0.480 µs/次 |
| 5000 节点 | 4544.0 格 | **28.18 ms** | 0.691 µs/次 |

**`Train.tick`（含 4 substep）= 0.649 µs/次 ⇒ 50 辆/帧 = 0.032 ms。**

两条结论：
1. **物理可以留主线程**（50 辆 0.032 ms，本仓 bench 冻结 frameP95 是 9~16.7 ms 量级）——
   与现有矿车「全部主线程」的口径一致，**不需要新 Worker**（红线 3 不受影响）；
2. **建表必须离开主线程**：1000 节点 14.89 ms 已经吃掉一帧。上游自己也写
   「Build sections when track is created or edited, **never per tick**」。
   ⇒ 若走样条路线，建表要么进 Worker（新 RPC，红线 7 的版本协议要覆盖），
   要么只在「玩家提交一段轨道」时同步跑一次（**13 节点 1.11 ms 可接受**）。

⚠️ **13 节点那行的 1.540 µs 是 JIT 未预热的首轮**，后续三行稳定在 0.37~0.69 µs。
引用时取 **0.4~0.7 µs/次**，不要拿 1.54 当稳态。

---

## 3. 实测：轨道几何（决定「能不能保留方块轨道」）

### 3.1 关键发现：**逐格放节点时，样条几乎不切角**（⑥⑳）

这是本次调研**最有落地价值的一条**。判据：曲线到「节点折线」的最短距离。

| 铺法 | 节点数 | 弧长 | 偏离折线最大 |
|---|---|---|---|
| 90° 直角弯，**每格一节点** | 13 | 12.04 | **0.0741 格** |
| 45° 斜（楼梯），每格一节点 | 11 | 12.51 | **0.0677 格** |
| 半径 8 格缓弯，每格一节点 | 25 | 12.57 | **0.0043 格** |
| 90° 直角弯，**只拐点放节点** | 3 | 12.26 | **0.4444 格** ☠️ |
| 45° 斜，只拐点放节点 | 3 | 12.59 | 0.3619 格 |
| 锯齿（连续直角），只拐点 | 6 | 20.62 | **0.5000 格** ☠️ |

**更强的判据**（⑳）：逐段检查曲线是否越出「该段两格的并集盒」：

```
每格一节点直角弯：越出 0.0000 格
```

⇒ **只要每个轨道格放一个节点，中心线就严格待在轨道格内**。
「样条会切内角导致车跑出方块轨道」这个直觉性反对意见，**在逐格节点下不成立**（实测 0.074 格，
且逐段并集判据为 0）。**只拐点放节点才会出问题**（0.44~0.50 格）。

### 3.2 但**车体四角会出格**（⑩㉑）

中心线在格内 ≠ 车体在格内。1.0 格宽车体沿直角弯走，四角越出「该段两格并集」：

| 车宽/长 | 越出 |
|---|---|
| **1.00（本仓现状）** | **0.2172 格** |
| 0.90 | 0.1475 格 |
| 0.80 | 0.0780 格 |
| 0.70 | 0.0089 格 |
| **0.62** | 0.0000 格 |

⇒ **本仓 1.0 格矿车在直角弯上会压到旁边方块 0.22 格**。三个选项：
(a) 接受（MC 原版矿车转弯也压格，视觉可接受）；
(b) 车体收窄到 0.7（越出 0.009 格，肉眼不可见）；
(c) 只在弯道上按曲率收窄。**这是观感取舍，属于必须问用户的那类**（§7）。

⚠️ 本表的车宽与车长取同一值（方形足迹），而本仓矿车确实是 1.0×1.0；
上游 coaster 的 `BODY_HALF_WIDTH = 0.62`（宽 1.24 格）**比本仓还宽**，但它跑的是
半径几格的缓弯，不是直角弯 ⇒ **不能拿上游车宽当「上游已解决这问题」的依据**。

### 3.3 曲率半径与侧向 G：**直角弯不能高速坐人**（⑫㉕㉘㉙）

| 轨道形态 | R_min | v=2 侧向 | v=8 侧向 |
|---|---|---|---|
| **90° 直角弯（逐格节点）** | **0.179 格** | **2.28 g** | **36.43 g** ☠️ |
| 45° 楼梯（MC 真实斜轨） | 0.66 格 | 0.62 g | 9.89 g |
| 半径 4 格缓弯 | 2.13 格 | 0.19 g | 3.06 g |
| 半径 8 格缓弯 | 4.12 格 | 0.10 g | **1.58 g** |
| 半径 16 格缓弯 | 8.11 格 | 0.05 g | 0.80 g |

上游的 greyout 阈值是 **4.5 g**（`docs/guide/riding.md`）。

⇒ **两条硬结论**：
1. **本仓现有速度 2.0 格/秒下，直角弯 2.28 g 已经超舒适**，但因为本仓**没有 G 力系统**，
   玩家只会看到「车瞬间转 90°」—— 与现状**完全一样**，不算退步；
2. **一旦引入物理加速（下坡能到 30 格/秒），直角弯会给出 80+ g** ⇒
   **要么限速（`CurveSpeed` 上游有现成的 215 行）**，**要么只允许缓弯**。
   这是「移植物理」与「保留方块轨道」之间的**真实张力**，必须在设计里解决。

### 3.4 坡度：45° 是玩家上不去的极限（⑦⑧㉚）

| 铺法 | 最大坡度 | 偏离折线 |
|---|---|---|
| 每格抬 1 格（MC 上坡轨） | **45.0°** | 0.0000 |
| 每 2 格抬 1 格 | 26.6° | 0.0000 |
| 每 4 格抬 1 格 | 14.0° | 0.0000 |
| 「台阶式」（平台-跳升-平台） | **57.7°** | 0.1155 |
| 突然一格垂直落差 | **57.7°** | — |

本仓 `MAX_STEP = 1.0`（红线 12）⇒ 玩家能上 45°，**上不去 57.7°**。
⇒ 若允许「台阶式铺轨」，会出现**车能过、人走上去跟不上**的情形。MC 原版轨道不允许垂直落差，
本仓 `sand_train_track` 是**整格实心 box**（实测 `geometry:'box'`），玩家本来就是一格一格走上去的，
所以**沿轨铺方块时按「每格抬 ≤1 格」约束即可**，与现有物理天然一致。

### 3.5 平行传输 frame：直线零 twist，闭环有残余（②⑤）

| 判据 | 实测 |
|---|---|
| 20 格直线，最大 roll | **0.000e+00 度**（逐位零） |
| 平面闭环（半径 20），首尾 up 夹角 | **0.0000°** |
| 倾斜闭环（y = 1+8sin a） | **0.0000°** |
| 螺旋状闭环（y 含 2a 与 3a 谐波） | **1.3361°** 残余 |

⇒ 上游 `TrackSection` 的「闭环残余线性摊掉」是**真的需要**（1.34° 可见），
但**只在非平面闭环上**。本仓若只做地面/坡道轨道（平面或单向坡），**残余恒 0，这一段可以不搬**。

### 3.6 s 与格序号的映射（㉒㉓）

| 判据 | 实测 |
|---|---|
| 直线上 `nodeDistance(i)` 与 i 的最大偏差 | **0.000e+00**（逐位相等） |
| 直角弯 `nodeDistance` | 0,1,2,3,4,5,**6.021**,7.043,…,12.043 |
| `TrackPicker.pick` 成本（13 节点） | **2.11 µs/次** |
| 查询点=节点时返回 s 的误差 | **0.0029 格** |

⇒ **直轨上 s 就是格序号**，弯道上差 0.043 格。这意味着：
- 「车在第几格」可以从 s 反查（`nodeDistance` 二分），**现有按格的位置索引可以保留为派生数据**；
- 放车 / 点击轨道用 `TrackPicker`，2.11 µs 可忽略。

---

## 4. 实测：地铁 ATO（若要做「载具功能」的完整形态）

### 4.1 完整站台循环真能跑，停准精度 **0.005~0.037 格**（Probe14）

用上游真实 `TransitDrives.metro(cruise, 0.05)`（含 `TractionProfile` + `TrainDriver` + `JerkLimiter`
+ `TransitStopController`），2 节标准地铁（`carLength 14.3`、总长 34.8 格），400 格直线，站台在 s=300。
**探针在首次进入 `DOORS_OPENING` 那一 tick 停下**（真实运行此刻 `LineService` 切下一站）：

| cruise | 峰值 v | 峰值 \|a\| | 到站用时 | 停准误差 | 到站时 v |
|---|---|---|---|---|---|
| 8 | 8.23 | 1.28 | 45.8 秒 | **+0.0048 格** | 0.0222 |
| 12 | 12.22 | 1.34 | 41.0 秒 | **+0.0178 格** | −0.00002 |
| 16 | 16.21 | 1.39 | 40.4 秒 | **+0.0369 格** | 0.0248 |

⇒ **三档全部远优于 `berthTolerance = 0.75` 格**，停准是这套控制律的强项。
峰值加速度 1.28~1.39 格/秒²，与 `METRO_DECELERATION = 1.2` 同量级 ⇒ jerk 限制生效。

⚠️ ** berth 判据无下界**（`TransitStopController` 注释明写「including having overshot it」）：
过冲只要 ≤ tolerance 且已静止就算到站，**不会倒车回站**（那正是真车不许做的）。
停在站前超容差则靠牵引「爬进去」（`CATCH_UP_FRACTION = 0.7` + `creepSpeed`）。

⚠️ **本条数字是修正后的第二版**。第一版探针跑满 4000 tick 不停，车到站后继续被
「remaining 恒负 ⇒ 立刻判到站」的循环反复触发，读出 +1.7~2.0 格的假过冲。
**那是夹具错误（单站台 + 不切站），不是上游缺陷** —— 详见 §9。

### 4.2 牵引曲线的形状（Probe8）

`TractionProfile(a=1.2, P=12, vmax=20)` ⇒ `baseSpeed = P/a = 10`：

```
tick 0: v=0 → a=0.045（jerk 限制 0.9/s³ × 0.05s = 0.045 每 tick）
tick 19: v=0.4275 → a=0.900（还在爬 jerk 斜坡）
```

⇒ **从静止到全力要 ~1.3 秒**（1.2 / 0.9）。这是「地铁不像过山车那样猛推」的来源。
上游 `TransitDrives` 实际用 **jerk = 2.0**（不是探针里的 0.9），⇒ 实际 ~0.6 秒。

### 4.3 `VALLEYED` 陷阱（Probe9 实测踩到）

**平轨上 v=0 的车会被 `Train` 判成 `VALLEYED`（卡死故障）并停止推进**，
必须先 `setHeld(true)`。上游 `TransitSystem` 在 ATO 接管时置 held。

⇒ **移植时这是个静默失效坑**：新建的车放在平轨上、v=0、没有 held ⇒ 第一 tick 就 VALLEYED，
表现为「车放了但激活不动」，**与现有矿车 `alignToTrack` 返回 null 的症状一模一样**。
必须写进 pitfalls。

---

## 5. 与本仓硬约束的正面冲突

### A. 相机翻滚：**用户已明确裁定「不要歪头」** ☠️

`src/player/view-bob.js:86-93` 原文：

> 相机 roll 幅度（弧度，绕 Z 轴）。**v1.51 置 0**：用户明确要求「不要歪头」——
> roll 会让地平线变斜，跑动时镜头必须始终水平。

上游 `RiderCamera` 的**全部价值就是 roll**（倾斜弯道 / 翻滚）。
⇒ **`RiderCamera` 不搬**。若将来要做倾斜轨道，需要**重新问用户**（那是新裁定，不是补齐缺失）。
⚠️ 本仓 `camera.rotateZ(this.viewBob.roll)` 通路**已经存在**（值恒 0），
所以技术上开回来只改数值 —— 但**这不构成授权**。

### B. 游乐设施语义：本仓不需要

`track/element/`（1961 行：竖直回环 / 螺旋 / 心形线整形 / 反转路径积分）+ `rating/`（1335 行）
+ `physics/ride/`（1064 行运营控制）+ G 力 HUD / greyout / redout / FOV kick
—— 合计 **~4400 行，全部不移植**。本仓是体素生存/创造，不是过山车乐园。
用户要的三项（行走 / 附着 / 载具）都不需要它们。

### C. 轨道载体（§0.④ 已述）

上游轨道不是方块 ⇒ 撞红线 1/2/4/5。**§6 的三条路线都保留方块轨道**。

### D. 存档兼容（红线 2）

本仓 `persistence.js` 只有三个 store：`meta` / `edits` / `entities`（`DB_VERSION = 2`）。
- 走「方块轨道 + 派生中心线」⇒ **零新 store**：轨道就是 `edits` 里的方块，中心线是派生数据（红线 1 允许）；
- 走「独立轨道网络」⇒ 要第四个 store + `DB_VERSION` 3，而 `persistence.js` 的自愈逻辑
  **遇到更高版本会删库重建**（注释记了 RedCity 那次实测）⇒ **切分支会清档**。

⇒ **这一条几乎单独决定了选型**：派生路线零存档风险，独立网络路线有清档风险。

### E. 实体持久化口径

本仓 `entitiesForColumn` 按 `state.position` 所属 column 过滤恢复。
若列车的 state 变成 `(sectionId, distance, velocity)`，**`position` 不再是一等字段** ⇒
`entitiesForColumn` / `columnKeyOfPosition` / `_migrateColumn` **全部失效**。

两个选项：
- **(a) state 保留 `position` 作为派生字段**（每帧从 s 算出，写进 state 供索引用）——
  违反「派生数据不进权威」的精神，但**改动面最小**，且本仓已有先例（`lastTrack` 就是派生性质的缓存）；
- **(b) 列车按「跨 column 实体」处理**，恢复口径改成「任一 column ready 就恢复全部列车」——
  更正确，但要改 `EntityManager` 的通用协议（影响炮塔/巢穴/龙等全部持久实体）。

⚠️ **这是数据形状 / 模块边界的改动，按 AGENTS.md 属于必须进计划并裁定的那类**，不能默默选。

### F. Worker 同构层（红线 8/10）

`src/entities/**` 不得 import three。上游纯核心零 MC 依赖 ⇒ **翻译成 JS 后天然满足**。
但 `src/entities/` **目前没有任何文件 import `src/mesh/`**（实测 grep 为空），
而 `check-architecture.mjs` 的 `LAYER_ORDER = ['voxel','gen','mesh','render']` **不含 `entities`** ⇒
`entities → mesh` 不受方向检查约束（`player/physics.js` 已经这么干：import `collisionBoxesOf`）。
⇒ 若中心线几何放 `src/mesh/`，`entities` 可以 import，**不触门**。

---

## 6. 三条落地路线（含取舍与推荐）

### 路线 A：**保留方块轨道 + 派生中心线 + 一维物理**（推荐）

**做法**：
1. 轨道仍是 `sand_train_track` / `sand_train_track_corner` 方块（**零烘焙、零新贴图、零存档改动**）；
2. 从轨道方块的**连通图**派生一条中心线：每个轨道格一个节点（格中心 + 0.5），
   走 `CatmullRomSpline` + `ArcLengthTable`（**搬上游 `track/math` 951 行**）；
3. 矿车 state 从 `(position, orientation, movementState, lastTrack)` 换成 `(trackId, s, v)`；
4. 移动走 `PhysicsIntegrator`（**搬 133 行**）+ `Train`（**搬 434 行，去掉 metro 分支**）；
5. 相向/追尾/占用改成**沿 s 的区间重叠**（搬 `TrainCollisions` 84 行）⇒
   **删掉本仓 `roundKey` / `pendingTargetCell` / `frameReservations` / 偶数间距补丁**
   （实测 320 行格坐标专属函数体中的大部分，见 §1.2；帧前快照与排队机制保留）；
6. 渲染复用现有 `MinecartRenderer` 的 2 个 InstancedMesh，只把矩阵来源从
   `position + 0.5, orientation × π/2` 换成 `frameAtDistance(s)` 的 position + forward；
7. 乘坐从「锁 y = 车Y + 0.9」换成「沿 frame.up 偏移」（**无 roll，遵守 §5.A**）。

**买到**：能量守恒物理（下坡加速 / 上坡减速 / 惯性滑行）、连续转弯（不再一帧转 90°）、
多节刚性列车、轨道侧硬件（爬坡链 / 制动段）、**删掉格坐标补丁的大部分（§1.2 实测 320 行函数体）**。

**代价**：
- 中心线是**派生数据**，轨道方块被挖 ⇒ 要重建（可增量：只重建受影响的连通分量）；
- 建表成本：13 节点 1.11 ms（可主线程），长轨道要进 Worker 或分帧；
- **直角弯 R=0.18 格** ⇒ 高速会给出 80 g，**必须限速**（搬 `CurveSpeed` 或简单按曲率钳速）；
- 车体在直角弯越出 0.22 格（§3.2，观感取舍）；
- **state 形状变了** ⇒ §5.E 的持久化口径必须裁定；
- 现有 **54 条浏览器单测 + 13 条 E2E** 大部分要重写（判据从「格」变成「s」）。

**改动面估计**：新增 `src/track/`（~1200 行 JS，译自 951 行 Java）+ 重写
`minecart-system.js`（919 → ~500 行）+ `minecart-config.js` 加物理常量 +
`minecart-renderer.js` 矩阵来源 + `player.js` 乘坐段 + `physics.js` 的 `_minecartHit`
（从 cell-based 改成 AABB）+ `game.js` 装配。**约 8 个生产文件**。

### 路线 B：**只搬物理，不搬样条**（最小改动）

保留现有格坐标 + 朝向 + 全部补丁，只把 `MINECART.speed` 恒速换成
`velocity` + 沿轨加速度（重力沿轨分量从**相邻格高差**算，不用样条）。

**买到**：下坡加速 / 上坡减速 / 惯性滑行（**用户要的「行走逻辑」的核心**）。
**代价**：转弯仍是一帧 90°；320 行格坐标函数体全部保留；多节列车仍是各自独立跑。
**改动面**：`minecart-config.js` + `minecart-system.js` 的位移段 + 测试。**约 2 个生产文件**。

⚠️ **但这条路有一个隐藏问题**：格坐标下「重力沿轨分量」只能从**离散高差**算，
而车在格内是匀速的 ⇒ 加速度只在跨格时跳变 ⇒ **坡道上是阶梯式加速，不是平滑的**。
实测本仓 `sand_train_track` 是整格 box，所以坡道本来就是阶梯 —— 视觉上可能可接受，
但「能量守恒」这条不变式在离散化下**不成立**，无法用上游的断言保护。

### 路线 C：**完整样条轨道网络（照搬上游）**

轨道不再是方块，走独立 store + 自建 mesh + 节点建造工具。

**买到**：上游全部能力（任意曲线 / 倾斜 / 地铁 / 信号 / 站台）。
**代价**：撞红线 1/2/4/5（§0.④）+ 存档版本升级有清档风险（§5.D）+
玩家现有铺轨玩法作废 + 需要全新的建造 UI（上游 4 个工具 1125 行 + `item/` 1700 行）。
**改动面**：新增一整个子系统，**~15000 行**。**不推荐**（本仓不是过山车游戏）。

### 推荐：**路线 A**，但分两步交付

- **第一步（可独立验收）**：搬 `track/math` + `PhysicsIntegrator` + `Train`，
  矿车换成 `(trackId, s, v)`，**只做单车 + 重力/阻力 + 曲率限速**。
  验收判据：能量守恒（上游断言可直译）、下坡峰值速度对 √(2gh)、直角弯不脱轨、
  现有 13 条 E2E 的**玩法语义**全部保持（放置/激活/拾取/乘坐/爆炸/reload）。
- **第二步**：多节刚性列车 + 轨道侧硬件（爬坡链 / 制动段）+ 沿 s 的占用取代 400 行补丁。
- **地铁 ATO（`physics/transit` 5708 行）单独立项**，不在本次范围 ——
  它需要站台 / 线路 / 信号 / 门，是**另一个 Epic**，而且需要新车厢造型（用户说复用现有造型 ⇒
  1.0 格矿车做不了「车厢内走动」，那需要上游 19.9 格长的车厢）。

---

## 7. 必须先裁定的四个岔口（不是我能默默选的）

| # | 岔口 | 选项与代价 |
|---|---|---|
| **1** | **动力从哪来** | 移植物理后平轨车会自己停（实测 §2.3）。(a) 保留「激活 = 恒速巡航」（物理只管坡道与惯性，平轨由「巡航力」维持）—— 最贴现有手感；(b) 照搬上游「推一下滑行」+ 铺爬坡链/驱动轮 —— 更真实但玩家要多铺硬件；(c) 地铁牵引（要 §6 第二步之后） |
| **2** | **直角弯怎么办** | R=0.18 格，v=8 时 36 g。(a) 按曲率限速（弯道自动减速，**推荐**，上游 `CurveSpeed` 有现成实现）；(b) 只允许缓弯（铺轨时拒绝直角，**改变现有玩法**）；(c) 不管（本仓无 G 力系统，但相机会瞬转） |
| **3** | **车体宽度** | 1.0 格在直角弯越出 0.22 格。(a) 接受（MC 原版也压格）；(b) 收窄到 0.7（越出 0.009 格）；(c) 弯道动态收窄。**属观感取舍** |
| **4** | **列车 state 的持久化口径**（§5.E） | (a) state 保留派生 `position` 供现有 column 索引用（改动最小）；(b) 改 `EntityManager` 支持跨 column 持久实体（更正确，影响全部持久实体）。**属数据形状 / 模块边界** |

另外**两条我已按现有裁定处理、不再问**：
- **相机 roll 不做**（用户 v1.51 已裁定「不要歪头」，§5.A）；
- **车厢造型复用现有矿车**（用户本次明确要求）⇒ 不做「车厢内走动」（1.0 格车装不下人走动）。

---

## 8. 可直接搬的测试不变式（Tier 1，TDD 用）

上游 137 个测试里，**这些是纯核心、可直译成 `src/tests/test-track-*.js`**：

| 上游测试 | 不变式 | 本仓价值 |
|---|---|---|
| `PhysicsIntegratorTest.conservesEnergyWithoutFriction` | 无摩擦守恒（容差 2%） | **移植物理的唯一硬判据** |
| `.dropSpeedMatchesTextbookValue` | 峰值 = √(2gh)（容差 3%） | 钉住闭式解，不是钉自己的上一次输出 |
| `.dragDecelerates` | 阻力减速且**不倒车** | 防「阻力把车推回去」 |
| `ArcLengthTableTest.constantDistanceMeansConstantSpeed` | 等 s 增量 ⇒ 等空间位移 | **防「拿 u 当距离」**（上游规则 3） |
| `.straightLineLength` / `.monotonicAndClamped` | 直线弧长 = 折线长；单调 + 钳位 | 建表正确性 |
| `CatmullRomSplineTest.interpolatesControlPoints` | 曲线穿过每个节点 | **§3.1 的 0.074 格结论的基础** |
| `.coincidentPointsDoNotProduceNaN` | 重合节点不产 NaN | 玩家乱铺轨的兜底 |
| `ParallelTransportFramesTest.straightTrackAcquiresNoTwist` | 直线零 twist | 实测 0.000e+00 |
| `.framesStayOrthonormal` | frame 正交归一 | 防长轨道浮点漂移剪切车模型 |
| `JerkLimiterTest.boundsTheRateOfChange` | 输出变化率 ≤ maxJerk | 若做地铁 |
| `TrainDriverTest.staysWithinTractionAndBrakeLimits` | 命令不超牵引/制动上限 | 若做地铁 |

⚠️ **上游自曝的教训值得抄进本仓 pitfalls**（`docs/design/TRANSIT.md`）：
> `LineSignals` shipped complete, well-tested and **entirely unreachable**：`setSignals` 在
> `src/main` 里没有调用者 ⇒ 测试全绿而游戏里根本到不了。
> 规则：**合并后 grep 公共入口，无命中就是没接线**。

这与本仓已有的「已交付但不可达」缺口（`minejs-migration-survey.md` §2 的苦力怕/FOV/小麦）**同一类**。

---

## 9. 方法论与未核边界

### 怎么核的（可复现）

```bash
# 1. 把上游纯核心拷进空目录（删 track/storage），补一个 RcmcConstants 替身
#    实测：127 文件 / 21436 行 javac 通过，199 class，零 Minecraft 依赖
# 2. 探针 Probe5~14 编译进同一 classpath，跑真实 TrackSection / Train / TransitStopController
JAVA_HOME=/Library/Java/JavaVirtualMachines/jdk-17.jdk/Contents/Home
$JAVA_HOME/bin/javac -d out $(find . -name '*.java')
$JAVA_HOME/bin/java -cp out Probe13
$JAVA_HOME/bin/java -cp out Probe14   # 地铁停准（修正版）
```

**探针纪律**：全部只读上游文件，产物在 `/tmp`，**未改动上游或本仓任何生产文件**。
⚠️ **探针目录已在本轮结束时删除**（`/tmp/rcmc-probe-n8Tb8p`、`/tmp/rcmc-clean-8OG9LL`）——
上面的命令足以重建：拷 `track/`（删 `storage/`）+ `physics/` + `builder/` + `rating/`，
补 `RcmcConstants.SECONDS_PER_TICK = 0.05`，探针源码未保留（结论已全部写进本文表格）。

### 踩到并修正的四处测量错误（⚠️ 引用数字时必读）

1. **Probe1 的能量守恒判据被端点钳位污染**：初版用「山峰」形轨道，车冲到端点后
   `paramAtDistance` 钳位 ⇒ 位置不动而速度继续积分 ⇒ 报出「相对漂移 183 倍」的荒谬值。
   **改用山谷形（两端高、中间低）后漂移 3.4e-03**。⇒ 「机制上不可能的数值先怀疑测量方法」。
2. **Probe1 的闭环残余 roll 取到钳位端**：`frameAtDistance(totalLength())` 与
   `frameAtDistance(0)` 都被钳到同一端 ⇒ 报「残余 0.000°」的假结论。
   **改用 `totalLength()×(1−1e-9)` 后测出螺旋闭环 1.3361°**。
3. **µs 换算错 1000 倍**：初版 `(t3-t2)/1e5*1000` 把 ns 当 µs ⇒ 报「230432 µs/次」。
   正确是 `(t3-t2)/1e3/Q` ⇒ **0.2~0.7 µs/次**。
4. **地铁停准探针跑过了站不切站**（Probe11/12）⇒ 读出 +1.7~2.0 格的假过冲。
   **Probe14 在首次 `DOORS_OPENING` 停下后，三档均 ≤ 0.037 格**（详 §4.1）。

另外 **Probe11/12 的地铁停准夹具只有一个站台、且跑满 4000 tick 不切站**，过站后
`stationRemaining` 恒负 ⇒ 相位循环「到站→开门→关门→出发→立刻又到站」，读出 +1.7~2.0 格的假过冲。
**Probe14 在首次 `DOORS_OPENING` 那一 tick 停下后，三档误差均 ≤ 0.037 格**。
§4.1 用的是修正后的读数；第一版已作废。⇒ **「到站后不切下一站」本身就是夹具缺陷**，
不是上游控制律的问题。

### 没核的（⚠️ 引用本文时必须带上这些边界）

- **没有跑上游的 Gradle 构建 / 游戏实例**（需 JDK 17–22 + Forge 反编译，`-Xmx3G`）⇒
  「上游游戏里实际手感如何」**未实测**，全部结论来自纯核心探针 + 读源；
- **没有把任何 Java 译成 JS**⇒ §6 的行数估计是**按 Java 行数折算的估值**，不是实测；
- **没有在真实 GPU 上验证车体沿曲线渲染**（本仓 Tier 4 要求像素实测）⇒
  §3.2 的「越出 0.22 格」是**几何计算**，不是像素实测；
- **没有跑本仓任何测试**（本报告是只读调研，`npm run check` 都未跑）；
- **`physics/block`（1274 行闭塞）与 `physics/ride`（1064 行运营）只读了接口**，未跑探针；
- **上游 `TrackSupports`（390 行自动支柱）含 MC 类型**，其「地形探测」逻辑未核 ⇒
  若要做高架轨道，这部分要重写且需重新量成本；
- **`client/render/track/TrackMeshBuilder`（923 行）确认零 MC 依赖但编译未通过**
  （缺 `ThirdRailPlan` 与 `world.TrackSupports.HALF_WIDTH` 两个符号）⇒
  它可搬但**要连带 2 个依赖**，不是单文件可摘。

### 上游许可

**LGPL 2.1**（`LICENSE` 首段）。代码可移植/修改/分发，需保留许可与来源声明。
上游 `README` 的素材政策：「RCMC recreates everything from scratch，
参考素材只用来学比例/尺度/配色，**不复制/移植/提取/再分发任何第三方素材**，
每个音效都由 checked-in 生成脚本合成」——**与本仓「烘焙 = 数据格式转换，不产生新美术资源」口径一致**。
⇒ 本次移植**零素材需求**（轨道复用现有贴图，车复用现有几何）。