# 轨道贴面化 + 矿车附着改造（简化版）

日期：2026-12-04
状态：**已实施并验证**（2026-12-04）。用户裁定：四个岔口全取 A；坡道不做；orient 映射以实测为准。
取代：同日 `2026-12-04-rail-and-minecart-redesign.md` 的 §5/§6（样条与一维物理整块作废）
素材来源：`~/jaylli/mc/minecraft-assets-1/data/1.21.4/blocks/`（用户指定）

---

## 0. 你的简化把方案砍掉了一大半

上一版设计要新建 `src/track/`（样条 + 弧长表 + 一维积分 + 中心线缓存），约 1200 行新代码。
**你这次的四条简化把它们全部删掉了**：

| 你的要求 | 直接后果 |
|---|---|
| **转弯不要动画，硬转** | ⇒ **不需要样条、不需要弧长表、不需要中心线**。硬转就是「改朝向 + 本帧不推进」，格坐标足够 |
| **速度参考原来的矿车** | ⇒ 恒速 `2.0` 格/秒不变 ⇒ **不需要 PhysicsIntegrator、不需要重力/阻力/子步/能量守恒** |
| **不要碰撞反弹，遇障就停** | ⇒ 删掉相向回弹、激活静止车、追尾等待、连挂 ⇒ **不需要一维区间占用** |
| **模型复用现有矿车** | ⇒ 渲染器几何/材质/纹理一行不动 |

☠️ **而且我实测发现：你要的「硬转」和「遇障就停」，现有代码已经是这样了。**

| 你要的行为 | 现有实现 | 位置 |
|---|---|---|
| 恒速 2.0 格/秒 | ✅ 已有 | `minecart-config.js` `speed: 2.0` |
| 硬转（无动画） | ✅ 已有，注释原文「可转弯：更新朝向，**本帧不推进**」 | `minecart-system.js:300` |
| 前方实心 → 停 | ✅ 已有（分支⑦） | `:399-402` |
| 前方无轨且无可转 → 停并吸附格中心 | ✅ 已有 | `:306-308` |
| 车只在 XZ 移动，y 从不改变 | ✅ 已有（全部位移都是 `[newX, state.position[1], newZ]`） | `:422` / `:445` |

⇒ **本次真正要做的只有一件事：把「轨道 = 车下方一格的实心方块」改成「轨道 = 车所在格的贴面薄片」，
外加自动连接。** 其余全部留用。

---

## 1. 唯一的实质改动：附着口径

### 1.1 现状 vs 目标

```
现状：轨道是整格实心方块，车在它【上方一格】
      y=11  [矿车]        ← carY
      y=10  [轨道方块]    ← trackY = carY - 1，solid:true 所以车站在它顶上

目标：轨道是贴在方块顶面的薄片，车与轨道【同格】
      y=11  [矿车 + 轨道薄片]   ← carY == trackY
      y=10  [实心方块]          ← 支撑，车站在它顶上
```

**为什么同格**：薄片 `solid:false` 不产生碰撞 ⇒ 车站的是**下面那格实心方块**的顶面，
而那个顶面正是 y=11 的底 ⇒ 车与薄片共处 y=11 这一格。原版就是这个口径。

### 1.2 要改的判据点（实测穷尽，共 6 处）

| 位置 | 现在 | 改成 |
|---|---|---|
| `minecart-system.js:27` | `trackY = carY - 1` | `trackY = carY` |
| `:64` | `trackY = trackPos.y - 1` | `trackY = trackPos.y` |
| `:104` | `railY = trackY - 1` | `railY = trackY` |
| `:254` | `trackY = currentY - 1` | `trackY = currentY` |
| `:714` 放置预检 | `getBlockId(x, y-1, z)` | `getBlockId(x, y, z)` |
| `:721` 朝向取值 | `getBlockMeta(x, y-1, z)` | `getBlockMeta(x, y, z)` |

⚠️ **`:102` 的 `trackY` 是 `canActivateStatic` 里的局部变量，那个函数整体要删**（见 §3）。

☠️ **这 6 处必须一次改完**：改一半会出现「移动系统认为轨道在同格、放置预检认为在下方一格」
⇒ 车放得出来但激活即拒（`alignToTrack` 返回 null），肉眼只见「车不动」。
这正是 `check:data` 矿车契约注释里记的那种静默失效。

### 1.3 车格实心判据要跟着改

`player/physics.js` 的 `_minecartHit()` 把**矿车占据格**当实心（玩家走进车被挡 + step-up 上车）。
矿车格从 y=11 变成……**其实没变**（车本来就在 y=11）。
⇒ **`_minecartHit` 与乘坐绑定判据一行不用改**。

⚠️ 但**轨道格本身从 solid 变 non-solid** ⇒ 玩家以前站在轨道方块顶上（y=11），
现在站在支撑方块顶上（**也是 y=11**）⇒ **玩家脚底高度不变，零回归**。
这是「薄片贴在顶面」这个几何选择带来的意外好处。

---

## 2. 轨道方块设计

### 2.1 声明（复用现有两个名字）

```js
{"name":"sand_train_track","solid":false,"opaque":false,"cullMode":"cutout",
 "orientationModes":0,"geometry":"rail","shadowCast":false}
{"name":"sand_train_track_corner","solid":false,"opaque":false,"cullMode":"cutout",
 "orientationModes":0,"geometry":"rail_corner","shadowCast":false}
```

| 字段 | 值 | 理由（全部有本仓实测出处） |
|---|---|---|
| `solid` | false | 原版 rail 无碰撞。连带四项后果（面剔除/AO/blocklight/炮塔 LOS 与弹丸阻挡）全按非实心走 |
| `opaque` | false | ☠️ 非 box 几何**必须显式**声明（`blocks-data.js:384`），否则被误判占满整格去剔邻居面 |
| `cullMode` | cutout | 原版 `rail.png` 实测 **112/256 全透明**、`rail_corner.png` **148/256** ⇒ 必须 alphaTest |
| `orientationModes` | **0** | ☠️ 朝向由 meta 的 shape 位表达；设 4 会让放置期写低 2 位 ⇒ 与 shape 位打架（栅栏同坑，`:391`） |
| `shadowCast` | false | 零厚度片投影会在地面留硬边（lilypad/ladder 同口径） |

**为什么复用名字**：玩家已铺的轨道**原地变形态**，存档零迁移、零新 store、零 DB_VERSION 升级。

### 2.2 简化：**只做 6 档，砍掉 4 个坡道档**

原版 rail 有 10 档（2 直 + 4 转角 + 4 坡道）。**本次只做 6 档**：

```
直轨 2：NS（南北）/ EW（东西）
转角 4：NE / NW / SE / SW
```

☠️ **砍坡道的依据是实测**：现有矿车**全部位移都是 `[newX, state.position[1], newZ]`，y 从不改变**
（`:422` / `:445` 逐行确认）⇒ **矿车本来就不会上下坡**。
做坡道档需要同时改矿车的 y 推进逻辑，那是新增玩法，不在你要的范围内。

⇒ 轨道只能铺在**同一 y 层**。铺到高低差处会怎样：车走到那格发现前方不是轨道 → 停（既有分支）。
**这与现状行为一致**（现状轨道也是玩家一格一格平铺的）。

### 2.3 shape 位布局

```js
// src/voxel/rail-shape.js —— 唯一权威，Worker 同构（无 DOM 无 three）
export const RAIL_SHAPE = Object.freeze({ NS:0, EW:1, NE:2, NW:3, SE:4, SW:5 });
export const RAIL_SHAPE_SHIFT = 2;   // 存 meta 的 bit2~4（6 档需 3 位）
```

☠️ **必须避开低 2 位**：那是全仓既有 orient 语义（台阶/梯子/床/栏杆），占它会让那些方块静默旋转。
栅栏 `FENCE_CONN` 用 bit2~5 就是这条（`mesher.js:491`）。

### 2.4 几何：两个模板 + 既有旋转路径

**直轨**（`rail`）：零厚度水平片，y = 1/16
```js
TEMPLATES.rail = [{ v:[[0,1/16,0],[1,1/16,0],[1,1/16,1],[0,1/16,1]], face:2, ds:true }]
```

**转角**（`rail_corner`）：**同一张片几何**，只是贴图不同（原版 `rail_curved` 与 `rail_flat`
的 elements 逐位相同，实测确认）⇒ **几何可以完全共用，只换 UV 指向的 tile**。

⚠️ **顶点序照 `FACE_VERTICES[2]`（+Y 面）**，否则贴图横躺（ladder 注释记的同坑）。
⚠️ `ds:true` 双面。

**6 档 → orient 映射**（实测 `rotateOffset` 四档：`+X→[+X,-Z,-X,+Z]`）：

| shape | 用哪个 geometry | orient | 依据 |
|---|---|---|---|
| NS | rail | 0 | 原版 `north_south` → `rail` y=0 |
| EW | rail | 1 | 原版 `east_west` → `rail` y=90 |
| SE | rail_corner | 0 | 原版 `south_east` → `rail_corner` y=0 |
| SW | rail_corner | 1 | 原版 `south_west` y=90 |
| NW | rail_corner | 2 | 原版 `north_west` y=180 |
| NE | rail_corner | 3 | 原版 `north_east` y=270 |

☠️ **这张表必须用真实 `buildSectionMesh` 逐档实测反解验证，不能照抄原版 y 值**。
理由：原版 y 旋转方向与本仓 `rotateOffset` 可能相反（本仓 `WALL_DIRS` 与 `rotateOffset`
顺序不同已经踩过一次，梯子那次实测 meta1 的片面跑到 z 而非 x）。
**上表是待验证的初值，不是结论。**

### 2.5 贴图

从 `~/jaylli/mc/minecraft-assets-1/data/1.21.4/blocks/` 取 `rail.png` + `rail_corner.png`（各 16×16）。
放进 `assets/textures/` → `npm run atlas` → `npm run icons`。

⚠️ **烘焙 = 格式转换，不产生新美术资源**：把原版 PNG 转进本仓 atlas。
⚠️ 新增 textures 会重排 tile 坐标 ⇒ atlas + icons 都要重跑，`check:data` 指纹门会抓过期。
⚠️ 现有 `sand_train_track.png` / `sand_train_track_conner.png` 是**整格沙地图**，
新贴图是**透明底轨道图** ⇒ 是替换而非新增，文件名可沿用（避免动 faces-data 的键）。

---

## 3. 自动连接（你这次的核心要求）

### 3.1 你的两条规则

> ① 在一节轨道旁放置另一节轨道，要自动确保能链接上
> ② 如果原来的轨道已经连接到其他轨道上，就不用再改变已连接好的轨道贴图

**规则②是关键约束**，它把「每次重算全部邻居」变成「**只动没连上的**」⇒ 已成型的路网不会被新铺的支线改写。

### 3.2 推导算法（`rail-shape.js` 纯函数）

```
放置新轨道格 P：
  1. 扫 P 的四邻，收集邻居轨道方向集合 N
  2. 定 P 自己的 shape：
       |N|=0 → NS（默认，原版孤立 rail 也是 NS）
       |N|=1 → 与该方向共线的直轨（如邻居在东 → EW）
       |N|=2 共线 → 对应直轨
       |N|=2 垂直 → 对应转角
       |N|≥3 → 取「与 P 当前 shape 最接近的那对」（避免抖动）
  3. 对每个邻居 Q（规则②）：
       若 Q 已有 ≥1 个连接（除 P 外还有别的轨道邻居）→ 【跳过，不动 Q】
       否则（Q 此前是孤立的）→ 重算 Q 的 shape，让它朝向 P
```

☠️ **规则②的判据是「除新格之外还有没有别的轨道邻居」**，不是「Q 的 shape 是不是默认值」。
理由：孤立的 Q 恰好也是 NS 档，用「是不是默认值」判会漏掉「NS 孤立轨在南北向被接上」的情形。

### 3.3 一层，不递归

shape 只依赖邻居的**存在性**，不依赖邻居的 shape ⇒ **改 Q 不会引发 Q 的邻居再变** ⇒ 一层足够。

这与既有 `_propagateSupport`（支撑失效会连锁掉落，必须递归 + `SUPPORT_MAX_DEPTH`）**本质不同**，
不要照抄它的递归结构。

### 3.4 挖除时

挖掉轨道格 P ⇒ 四邻的轨道各自重算 shape（此时**规则②不适用** —— 连接已经断了，必须重算）。
⚠️ 这是与放置**不对称**的一条，必须显式分开写，否则会出现「挖掉中间一节，两端还指着断口」。

### 3.5 接线位置

`world-editor.js` 的 `setBlock` / `setBlocks` 两条路径都要挂（与 `_propagateSupport` 同口径）。

☠️ **必须同口径的理由**：那个函数的注释记着「徒手挖墙与 MAG7 炸墙两条路径语义撕裂」是已犯过的错。
只挂 `setBlock` ⇒ 徒手铺轨会连接、TNT 炸轨不会重算 ⇒ 静默不一致。

**写入方式**：只改 meta 不改 id ⇒ `world.setBlock(x,y,z, sameId, newMeta)`
⇒ 天然进 edits + version bump + remesh，不需要新持久化路径。

### 3.6 旧存档的 meta 纠正

复用名字后，旧存档轨道格的 meta 低 2 位是**旧 orient 值**，新语义下会被读成 shape 位。
⇒ **column ready 时对该 column 的轨道格跑一次推导**（GEN 后），旧档自动纠正，**不写迁移代码**。

⚠️ 时序要确认：是在 `onColumnReady` 回调里，还是在 GEN 的 edits 叠加之后。
实施时先打印实际值确认（本仓硬规则：断言前先在真实数据上跑一次）。

---

## 4. 矿车侧：删掉碰撞，保留其余

### 4.1 你要求的唯一碰撞场景

> 遇到障碍物后就停止，包括碰撞后就停止

⇒ 保留两个「停」：
- 前方实心方块 → 停（既有分支⑦，**一行不改**）
- 前方有车 → **停**（新行为，替代原来的相向回弹/激活/等待三分支）

### 4.2 可整块删除的（实测行数）

| 函数 | 行号 | 行数 | 删除理由 |
|---|---|---|---|
| `isHeadOn` | L85-92 | 8 | 不再判相向 |
| `canActivateStatic` | L98-112 | 15 | 不再激活静止车 |
| `findLinked` | L121-145 | 25 | 不做连挂列车 |
| `roundKey` | L153-155 | 3 | 双索引只为相向判据存在 |
| `frameView` | L170-174 | 5 | 跨车读取只为相向/激活 |
| `carInFront` | L181-190 | 10 | 改成简单的「前方格有没有车」 |
| **合计** | | **66** | |

外加 `planMinecartStep` 里的分支④（跨帧声明）、⑤的三个子分支（相向/激活/等待）、
⑨（同帧预占位）、以及 service 的 `_roundIndex` / `_frameView` / `carsView` / `carAtRound` /
`applyDeferred` / `queueDeferred` / `breakLinks` / `activate` 的连挂段。

⚠️ **`pendingTargetCell` 与 `reservations` 也可删**：它们防的是「两车并发入同格穿模」，
现在前方有车就停 ⇒ 天然不会并发入格。

### 4.3 保留不动的

- 恒速 2.0、`maxMinecarts: 50`、`interactRange: 15`、AABB、爆炸半径 4；
- 硬转（左优先、后退时左右互换）；
- 停车吸附格中心；
- 乘坐全段（绑定容差 0.3 / 跟随 / 空格下车边沿触发 / 0.25s 重绑冷却 / `syncRideBaseline`）；
- 拾取、放置、爆炸摧毁、reload 恢复；
- 渲染器**全部**（几何/材质/纹理/2 个 InstancedMesh）。

☠️ **乘坐跟随不得加位移阈值钳制**（既有裁定，实测钳制会甩下乘客）。
简化后没有回弹了，但这条约束仍要写在注释里防后人「优化」。

### 4.4 放置落点口径变更

现状：`mine_cart` 右键 → 落在 `target.prevPos`（轨道**上方**一格）
新设计：轨道薄片与车同格 ⇒ **落在轨道格本身**

⚠️ 但玩家准心对着轨道薄片时，DDA 命中的是**轨道格**（薄片 non-solid 但 DDA 判据是「非空气非水即命中」）
⇒ `target.prevPos` 会是轨道格**再往前一格**，错。
⇒ **放置分支要改成用 `target` 命中格本身**，不用 `prevPos`。

☠️ 这与梯子/附着类的 `attach-ray.js` 是**不同语义**，不要复用那个函数
（它找的是「第一个实心方块的侧面」，轨道要的是「命中格就是轨道格」）。

---

## 5. 与上一版设计的差异汇总

| 项 | 上一版 | 本版 | 省掉 |
|---|---|---|---|
| 样条 + 弧长表 | 新建 `src/track/spline.js` | **不做** | ~400 行 |
| 一维物理积分 | 新建 `track-physics.js` | **不做** | ~300 行 |
| 中心线缓存/重建 | 新建 `track-line.js` | **不做** | ~300 行 |
| state 形状 | `(lineId, s, v)` | **保持 `(position, orientation, movementState)`** | 持久化口径不用改 |
| 坡道 4 档 | 做 | **不做**（车本来不改 y） | 4 档几何 + y 推进逻辑 |
| 弯道限速 | 按曲率钳速 | **不做**（恒速 2.0 + 硬转，无曲率概念） | — |
| 多节刚性列车 | 做 | **不做** | — |
| 碰撞反弹 | 一维区间占用 | **前方有车就停** | ~66 行反而删掉 |
| 新增文件 | 4 个 | **1 个**（`rail-shape.js`） | |

**净效果：新增约 100 行（shape 推导）+ 改 6 处判据 + 删 66 行碰撞 + 2 个几何模板 + 贴图烘焙。**

---

## 5.1 实施期实测发现（三处，全部已修 + 已加回归防线）

### ① orient 映射：设计稿初值把 SW/NE 弄反了

用真实 `buildSectionMesh` 逐档发射 + 读顶点 UV 反算贴图角 + 比对贴图连接边（像素 alpha）
反解出的**实测表**：

| shape | 实测 orient | 设计稿初值 | |
|---|---|---|---|
| NS | 0 | 0 | ✅ |
| EW | 1 | 1 | ✅ |
| SE | 0 | 0 | ✅ |
| **NE** | **1** | 3 | ☠️ 反了 |
| NW | 2 | 2 | ✅ |
| **SW** | **3** | 1 | ☠️ 反了 |

根因：原版 `north_east` → y=270、`south_west` → y=90，而本仓 `rotateOffset` 的
orient1 把 +X→**−Z**（与原版 y=90 转向相反）。⇒ **照抄原版 y 值必错**，
这正是「映射表以实测为准」那条要求的价值。已固化进 `test-rail-shape.js` 的 `EXPECT_ORIENT`。

### ② 悬空轨道：薄片不再托住车与玩家（真实生产缺陷）

浏览器实测 `playerY=16` 而 `carTopY=18.9`，绑定永不发生。剖面显示轨道在 y=18
而 y=17/16 是空气、真正地面在 y=15 —— **旧口径轨道 `solid:true` 自己就是支撑，
所以这个缺陷从未暴露**。

修法（走既有单一权威，不新造机制）：
- `block-support.js` 加 `rail` 规则（下方 `isSolid`）⇒ 挖支撑时轨道自动掉落
  （`_propagateSupport` 已接线，零新增传播路径）；
- `place()` 加 `no-support` 预检（判据走 `supportSatisfied`，与掉落同源）。

### ③ 停车吸附重叠：删回弹时丢了「分开」的保证

Node 实测两车相向接近，a 在 6.7→round 7、b 在 7.3→round 7 ⇒ **都吸附到 7、重叠同格**。
旧代码靠 `lastTrack` 回弹分开，我删回弹时把「吸附到 round 格」保留了却没保留分离保证。

修法：**就近三级吸附** round → floor（本车实际占据格，更近）→ lastTrack（兜底），
三级都避开他车。实测两车停在 6 / 7（相邻不重叠），**两种遍历顺序读数相同**。
⚠️ floor 必须优先于 lastTrack：后者会让车从 6.7 退到 5（跳 1.7 格），观感更差。

---

## 6. 两点裁定（用户 2026-12-04 已确认）

1. **坡道不做**（§2.2）—— 依据是现有矿车 y 从不改变。若你其实想要矿车能上下坡，那是新增玩法，要另说。
2. **转角贴图靠旋转产出**（§2.4）—— 只烘 `rail.png` + `rail_corner.png` 两张，6 档由 orient 转出来。
   ⚠️ 映射表要用真实 mesher 实测反解，**可能与我列的初值不同**，实施时以实测为准。

---

## 6.1 负向验证（3/3 真 FAIL，已实测）

全部用 `edit` 注入 + `grep` 读回确认落地 + `cp` 副本还原 + `shasum -a 256 -c` 逐位核对
（**不用 git checkout** —— 工作树有本轮未提交改动）。

| # | 注入 | 判据 | 实测 |
|---|---|---|---|
| N1 | `_propagateRailShape` 邻居循环加 `if (true) continue` | 连接规则① | 既有那节 shape 仍 0（NS），期望 1（EW）⇒ **真红** |
| N2 | `RAIL_SHAPE_TABLE[NE].orient` 改 3（照抄原版 y=270 的错值） | 6 档世界连接方向 | NE 实际连 **S,W** 而非 E,N ⇒ **真红** |
| N3 | 停车吸附的 `if (occupied(...))` 改 `if (false)` | 吸附不重叠 | a.x=7, b.x=7 **重叠** ⇒ **真红** |

---

## 6.2 自审（实测，非推理）

| 项 | 判据 | 实测 |
|---|---|---|
| 传播有界（防递归爆炸） | 12 格直线逐格铺的 changes 总数 | **14**（每格最多改自己 + 2 邻居），remesh 12 次 ⇒ 有界 |
| T 形（3+ 邻居）不抖动 | 中心格 meta 二次读取 | 5 → 5 **稳定** |
| 换 id 不丢 blockEntity | 轨道声明有无 entity | 两项均无 `blockEntity`（不是装置锚点）⇒ 直轨↔转角换 id 安全 |
| 规则②真的排除本次变更格 | `others` 过滤 `(nx+dx===x && nz+dz===z)` | 已核，见 `_propagateRailShape` |

---

## 7. 实施步骤

> 每步末尾都有可验证的产出；step 1~3 必须一起上线（见 §8 风险）。

### Step 1 — 轨道贴图烘焙
1. 从 `~/jaylli/mc/minecraft-assets-1/data/1.21.4/blocks/` 取 `rail.png` / `rail_corner.png`；
2. 替换 `assets/textures/sand_train_track.png` / `sand_train_track_conner.png`（沿用文件名，避免动 faces-data 键）；
3. `npm run atlas` → `npm run icons`；
4. **验证**：`npm run check` 的指纹门通过；`assets/atlas.json` 里两个 tile 存在。

### Step 2 — 轨道几何与声明
1. `mesher.js` 加 `TEMPLATES.rail` / `TEMPLATES.rail_corner`（零厚度片，y=1/16，顶点序照 `FACE_VERTICES[2]`，`ds:true`）；
2. **写探针实测 6 档的世界坐标**，反解 shape→(geometry, orient) 映射表，与 §2.4 初值比对；
3. `blocks-data.js` 改两项声明（`solid:false` / `opaque:false` / `cutout` / `orientationModes:0` / `geometry`）；
4. **验证**：Node 单测断言 6 档 quad 的 y 恒 1/16、spanX/spanZ 符合各档；`npm run check` 通过。

### Step 3 — 矿车附着口径（6 处判据）
1. 改 §1.2 表里的 6 处 `y-1` → `y`；
2. 改放置分支用命中格本身（§4.4）；
3. 同步 `minecart-config.js:182` 的注释（「铁轨在车下方一格」已作废）；
4. **验证**：`tests/minecarts.spec.mjs` 的放置/激活/移动/拾取四条**玩法语义**通过
   （用例里铺轨的坐标要跟着改，那是判据口径变更不是放宽）。

### Step 4 — shape 推导与自动连接
1. 新建 `src/voxel/rail-shape.js`（6 档常量 + 位布局 + 推导纯函数）；
2. `world-editor.js` 加 `_propagateRailShape`，挂 `setBlock` / `setBlocks` 两条路径；
3. 放置走规则②（已连接的邻居不动），挖除全量重算（§3.4 不对称）；
4. column ready 时跑一次推导纠正旧 meta；
5. **验证**：新增 Node 单测 —— 铺一格邻居自动接上、已连接的不被改写、挖中间一节两端重算、
   3+ 连接不抖动、shape 位避开低 2 位。

### Step 5 — 删碰撞分支
1. 删 §4.2 表里的 6 个函数 + `planMinecartStep` 的④⑤⑨分支 + service 的双索引/快照/排队/连挂；
2. 前方有车 → 停（新分支）；
3. **验证**：`test-minecarts.js` 里相向/激活/连挂相关用例**删除或改写**（那是玩法裁定变更，
   按既有裁定「删琐碎测试要按钉值 vs 钉不变式判」，这些是钉值的、随玩法作废）；
   新增「前方有车就停」用例。

### Step 6 — 收尾验证
1. `npm run check`；
2. `npm run test:unit`（改了纯函数与数据模型）；
3. `npx playwright test tests/minecarts.spec.mjs tests/minecart-render.spec.mjs`；
4. **Tier 4 像素实测**：6 档轨道形态（尤其 4 个转角档的朝向）+ 车在轨道上的位置；
5. **负向验证**（`edit` 注入 + 读回确认 + `cp` 还原）：
   - 摘掉 shape 传播 → 自动连接用例真红；
   - 6 处判据改回 `y-1` 一处 → 放置/激活用例真红；
   - 转角 orient 映射错一档 → 像素用例真红；
6. ☠️ **本改动动了 `blocks-data.js` 方块声明** ⇒ 属全局基础设施 ⇒ **收尾跑一次全套**（AGENTS.md 明列情形）；
7. 碰了 mesher ⇒ 加 `npm run bench -- --check`（cutout 净增量实测，§2.1 的容量风险）。

---

## 7.1 实施结果（实测，2026-12-04）

| 门 | 结果 |
|---|---|
| `npm run check` | **exit 0**（0 lint error；187 测试文件 / 134 spec 全注册） |
| `minecarts` + `minecart-render` spec | **13/13 passed** |
| **Tier 4** `rail-render.spec.mjs` | **1 passed** |
| **`bench --check`** | **通过（无显著回退）**，fps 120 / p95 9.0~9.2ms，冻结基线未被改写 |
| 负向验证 | **4/4 真 FAIL**（见 §6.1 + 契约门禁），全部 cp 还原 + sha256 核对 |

### Tier 4 实测读数（这是「6 档映射正确」的 GPU 级证据）

取样框由 `camera.project` 实测：格屏幕尺寸 **123.6px** ⇒ 框 116×116（内缩 3px，邻居不入框）。

| 判据 | 实测 |
|---|---|
| NS-EW（直轨转 90°） | **11620** px |
| 四转角两两差 | SE-NE 10127 / SE-NW 9876 / SE-SW 10071 / NE-NW 10132 / NE-SW 9820 / NW-SW 10132 —— **全 >0** |
| 直轨 vs 转角 | 10306~10865 |
| 各档 vs 无轨道基线 | 6350~9312（薄片真上屏） |
| 铁轨灰像素 | 7977~9844 < 基线 13689（**镂空真生效**，未退回 opaque） |

☠️ **若沿用设计稿 §2.4 那个 SW/NE 弄反的初值，某一对差会是 0** ⇒ 本判据正是它的防线。

### Tier 4 夹具踩的三处坑（都是测量错误，不是生产缺陷）

1. **写死 640×480 而实际视口 1280×720** ⇒ 取样框落在左上角地形上 ⇒ 6 档读数全同、判据恒真。
   修法：框由真实截图尺寸 + `camera.project` 算。
2. **准心在画面正中 = 取样框中心** ⇒ 必须藏（否则 6 档都叠同一个十字，差分被稀释）。
3. ☠️ **强写 meta 被自动连接正确覆盖**：`_propagateRailShape` 按邻居推导 ⇒ 孤立格无论强写哪档都变 NS。
   **这是用户要的自动连接在正确工作**，探针不该对抗它 ⇒ 改成**摆真实邻居布局**
   （NS 摆北+南、SE 摆东+南…），并加前置断言「推导结果必须等于目标档」防再次退化成恒真。

---

## 8. 风险与未核边界

1. ☠️ **Step 1~3 必须一起上线**：轨道变 `solid:false` 后，旧矿车的「下方一格是铁轨」判据当场失效
   ⇒ 单独上 Step 1/2 会让矿车玩法坏掉。
2. **cutout 净增量未测**：轨道从 opaque 搬 cutout，但每格顶点从 box 的 24 降到单片 4
   ⇒ 方向上应下降；但 cutout 扩容是**离散 ×1.5 跳增**，必须实测算 reserved 峰值。
3. **6 档 orient 映射表是待验证初值**（§2.4），必须真实 mesher 反解。
4. **旧 meta 纠正的时序**（§3.6）未确认，实施时先打印实际值。
5. **3+ 连接的择对规则**原版行为未核，本设计自定为「与当前 shape 最接近」。
6. **原版矿车移动算法无源码**：本次不碰移动算法（恒速留用），所以这条风险**本次不适用**。

---

## 9. 素材与许可

贴图取自 `minecraft-assets-1`（PrismarineJS 从原版 jar 抽取），沿用本仓既有真烘口径。
**零新增美术资源创作**，矿车模型/材质/纹理全部复用现有。
本次**不引入 RCMC 代码** ⇒ 无 LGPL 义务。