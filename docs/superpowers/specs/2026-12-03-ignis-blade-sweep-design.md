# 焰魔挥刀轨迹特效（刀光扫掠面）

## 1. 意图与由来

用户 2026-12-03：「我想给焰魔的刀批砍的动作的刀的挥动的轨迹加一个特效，加一个挥刀轨迹的
特效，增加炫酷的效果」。

「批砍」是用户对 `swing`（蓄力 → 挥刀）的既有俗称（roadmap v2.75 用户原话「焰魔的批砍动作
只有一个，就是蓄力→挥刀」）。本轮 `ask_user_question` 三项裁定：

| 问 | 用户选定 |
|---|---|
| 覆盖哪些招 | **`swing` + `spin`**；`spikeSlash` 剑阵下劈**不加** |
| 形态 | **A 剑身扫掠面**（逐帧取剑根/剑尖连成条带，按年龄淡出） |
| 配色 | **金橙火焰**（直接引 `fire-ring` / `cinder-fall` 已标定的火焰色阶） |

这正是 v3.04 那轮明确列入「本轮不做」的 **C 剑尖拖焰**
（`2026-11-15-ignis-attack-fx-design.md` §8），本轮补上，但**形态改为整片扫掠面**而不是
一条剑尖拖尾 —— 用户选了 A。

## 2. 目标 / 非目标 / 反目标

**目标**
- `swing` 与 `spin` 挥刀期间，剑身扫过的空间留下一片金橙刀光，随时间淡出。
- 刀光**贴合真实刀路**（含挥砍期间自己移动约 1.7 格的剑柄），不是固定圆心的扇形。
- 两招都**不受命中判定的新鲜视线复查（`freshLos`）影响** —— 刀光是动作的视觉，
  与「有没有打中玩家」无关。玩家侧移出锥 / 隔墙时仍看得到。

**非目标**
- 不给 `spikeSlash` / `spikeSlash2` / `shieldSmash` / `shieldBash` 加（用户明确排除剑阵；
  盾两招用的是盾不是刀）。
- 不改任何招式数值（射程 / 锥角 / 命中帧 / 时长 / 权重 / 伤害一律不动）。
- 不碰相机（沿用 2026-11-15「不做震屏」裁定）。
- 不新增贴图 / 不新增方块 / 不重烘任何产物 / 不加音效 / 不加设置面板开关
  （与既有法阵 / 火圈 / 尖刺同口径：默认开）。
- 不加粒子（用户只要轨迹本身；`vfx-particle-burst-then-trickle-no-smoke` 那条裁定是
  「给既有特效加粒子装饰时」的口径，本轮不主动加）。

**反目标（做成了也算失败）**
- 刀光在待机 / 举刀 / 收势期间也亮 → 读作「剑一直在发光」而不是「挥刀留下的轨迹」。
- 刀光从侧面看几乎消失（薄面掠射）→ 一半视角下看不见。
- 常驻 draw call 增长（零活跃必须 `visible=false`）。
- 新开第二套「剑几何」或第二份动画采样（红线 1 / 自检第 4 问）。

## 3. 现状与约束（全部已实测核实）

### 3.1 剑的真实几何与运动（本轮探针实测，`/tmp` 一次性脚本，已删）

用真实产物 `assets/ignis/ignis.json` + 真实 `sampleIgnisAttack` + 真实
`SkinnedMesh.applyBoneTransform`（与 `IgnisRenderer._syncOne` 逐条同口径）复算：

| 量 | 实测值 |
|---|---|
| 剑身两盒（`sword` z 跨度最大盒 + `sword_blade` 唯一盒）bind bbox | x[−1.3438,−1.2813] y[0.5688,1.0063] z[−2.9681,−0.3125] |
| 剑根 → 剑尖长度（全程恒定） | **2.6556 格** |
| bind 下 `applyBoneTransform` 与 raw 顶点最大差 | **3.331e-16**（⇒ 产物顶点已是绝对模型坐标） |
| `swing` 剑尖峰值速度 | **117 格/秒** @t≈1.13s |
| `swing` 剑柄（剑根）自身最大单帧位移 | **1.719 格** |
| `spin` 剑尖峰值速度 | **183 格/秒** @t≈0.80s |
| `spin` 剑根最大单帧位移 | **3.153 格** |

⚠️⚠️ **两个端点各用自己盒的 `skinIndex`**（稳健写法）。`sword_blade` 是 `sword` 的**子骨骼**，
bind 相对旋转 −45°（`bindQuat = [−0.3827,0,0,0.9239]`）。

☠️☠️ **本节初稿的一条假设已被实测推翻（保留结论留档）**：初稿写「用同一根骨骼变换两个端点，
剑尖会偏 **2.2354 格**」—— **错**。那个 2.2354 出自一个**手写四元数骨骼链**的临时探针，
它漏了 `−R·pivot` 项与原点口径（与 roadmap v3.01 记过的同一个探针错误同类）。
用**真实 `SkinnedMesh.applyBoneTransform`** 重测：两根骨骼的 skinning 矩阵
（`boneWorld × boneInverse`）在全部 5 条动画全程**恒等**（最大差 **1.110e-16**）——
因为 `sword_blade` 从不被任何动画驱动，它相对父骨骼恒保持 bind 关系，而 skinning 矩阵
已含 `boneInverse` ⇒ bind 关系被约掉。**故「用错骨骼」在真实路径下偏差为 0，不是缺陷。**

各用自己盒的下标仍然是正确写法（语义清晰、将来若烘焙器改成驱动 `sword_blade` 也不会错），
但**它不是本轮要修的缺陷**，判据不得声称它是。

**真实存在的三个偏差形态（实测，spin t=1.0 的剑尖）**：

| 写法 | 剑尖世界坐标 | 与正确值偏差 |
|---|---|---|
| **A 正确**：`applyBoneTransform` + `matrixWorld` | (0.0153, 1.6787, −5.6075) | — |
| B 漏乘 `mesh.matrixWorld` | (0.0153, 1.7268, −5.6075) | **0.0481 格** |
| C 再乘一次手写骨骼链 | (−0.2648, −0.3755, −5.7297) | **2.0768 格** |
| D 完全不做 skinning（raw 当世界） | (−1.3125, 0.7875, −2.9681) | **3.0861 格** |

⇒ 判据钉 **C 与 D**（大偏差、有判别力），B 的 0.0481 格来自 `metrics.feetOffsetY`
（−0.048090）—— 它恰好等于脚底补偿量，可作精确锚点。

⚠️ **bind 姿态下整体 skinning 是恒等变换**（实测 48 顶点最大差 **3.331e-16**）
⇒ **绝不能手写骨骼链再乘一次**（`spike-blade-geometry.js` 文件头记的镜像坑，即上表 C）。
正解：`mesh.applyBoneTransform(顶点下标, 端点)` 再 `.applyMatrix4(mesh.matrixWorld)`。

⚠️ **选盒复用既有唯一权威** `selectBladeBoxes()`（`render/spike-blade-geometry.js`）：
`sword` 名下 z 跨度最大盒（2.5000，次名 0.7500，差 3.3 倍）+ `sword_blade` 唯一盒。
**不在本文件重写选盒逻辑**（红线 1）。

### 3.2 为什么不是「固定圆心扇形」（方案 C 被否的实测依据）

剑根在 `swing` 期间自己移动 1.719 格、`spin` 期间 3.153 格 ⇒ 任何固定圆心的扇形都与真实
刀路错开。用户选了 A，这条只是把否掉 C 的理由留档。

### 3.3 为什么条带要「朝相机展开」而不是用扫掠面自身法线

同一批探针对比两种取向（相机在焰魔前方 5 格、眼高 1.62，只统计面积 > 0.4 格² 的 quad）：

| 取向 | `swing` 平均朝向因子 | 最差 | `spin` 平均 | 最差 |
|---|---|---|---|---|
| 扫掠面自身法线（几何真实法线） | 0.292 | **0.006** | 0.214 | **0.018** |
| **朝相机展开**（`cross(剑轴, toCam)`） | **0.525** | **0.215** | **0.607** | **0.119** |

自身法线在掠射帧几乎为 0 ⇒ 那些帧的刀光**在画面上消失**，而顶点数 / 面积 / 计数判据全绿。
朝相机展开与本仓既有 ribbon（`storm-lance` / `cinder-fall` 的 `binormal`）同一手法，
**任何视角都保持表观宽度**。这是本轮选它的实测理由，不是风格偏好。

### 3.4 发射窗口：必须按速度门控，否则「剑一直发光」

`swing` 全长 2.767s 里有**三段**剑在动（剑尖单帧步长 > 0.5 格）：

| 段 | 时间 | 语义 | 剑尖峰值速度 |
|---|---|---|---|
| ① | 0.03~0.60s | 举刀（缓起） | ~26 格/s |
| ② | **1.03~1.27s** | **真正的挥砍** | **117 格/s** |
| ③ | 2.03~2.70s | 收势回位 | ~10 格/s |

`spin`：举刀 0.03~0.50s、**旋转 0.63~1.40s（峰值 183）**、收势 1.47~1.87s。

速度门取 **15 格/秒** 时（三档帧率 30/60/120fps 逐一实测）：
- `swing` 只剩 ①②（③ 被完全滤掉）；
- `spin` 只剩 ②（举刀与收势都被滤掉）。

⚠️ **门必须按「剑尖世界速度」而不是按 quad 面积**：面积 ∝ dt，120fps 下每片面积只有
30fps 的 1/4（实测 `swing` 峰值面积 3.86 → 1.17 格²）⇒ 面积阈会让高帧率下刀光变淡甚至消失。
速度是帧率无关量（实测三档下发射窗口边界差 ≤ 0.02s）。

⚠️ **举刀段①保留是有意的**：它也是「刀在动」，且用户要的是「挥动的轨迹」。
若实玩觉得举刀期间的刀光多余，改 `IGNIS_BLADE_SWEEP.minTipSpeed` 一个数即可
（26 格/s 以上就只剩挥砍段）—— 列入 §7 留给实玩的旋钮。

### 3.5 可复用的基建（零新造轮子）

| 要的东西 | 复用谁 | 口径 |
|---|---|---|
| 火焰色阶 | `CINDER_FX.colorFlameEdge / colorFlameMid / colorHot` | 与 `fire-ring-config.js` 同样**直接引**，不另写一套橙 |
| 火舌噪声侵蚀 + 域扭曲 + 量化闪烁 | `fire-ring-material.js:makeRingPass` 的结构 | 逐条照搬（`bandGain > 1` 才能真吃掉边缘） |
| 暖色混合模式 | 同上：**`NormalBlending`，不是 additive** | 实测：暖橙 r≈1.0，additive 在亮背景上钳成白（g > r），读作白弧 |
| 朝相机展开的 ribbon | `cinder-fall-material.js:makeFlamePass` 的 `binormal` | `cross(axis, normalize(cameraPosition − center))` |
| 选剑身两盒 | `spike-blade-geometry.js:selectBladeBoxes` | 唯一权威 |
| 池化三硬约束 | `flame-sigil` / `fire-ring` / `spike-fx` | 空闲 `visible=false`、每帧零分配、`performance.now()` |

### 3.6 其它硬约束

- 新渲染器归属 `src/render/`（不在 `ISOMORPHIC_DIRS`）⇒ 可 import three。
  **不得**在 `src/entities/` 侧 import three。
- 六条 TSL 口径（`fire-ring-material.js` 文件头逐条有实测依据）：`vertexNode` 摆世界坐标、
  `varyingProperty` 传值、`oneMinus(smoothstep(...))`、**常量色显式拆分量**
  `vec3(c.r,c.g,c.b)`、**嵌套 `mix` 不链式**、**节点不与裸数字算术**（一律 `.mul(x)`）。
- uniform **按调用闭包捕获**，不用模块级 `let U`（本渲染器逐焰魔一组）。
- `renderOrder = 3`（体素水 0 < 海面 1 < 曳光 2 < 特效 3），空闲 `visible=false`
  ⇒ 水面顺序不变式不受影响。
- 反射 pass 要把它加进 `hidden` 列表（与 `fireRing` / `spikeFx` 同手法，省 draw call）。
- 新 `src/tests/test-*.js` 必须同时注册进 `src/tests/index.html` **和**
  `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`（漏一处 = 静默不跑）。

## 4. 方案取舍（Approaches）

三条路已在对话里给用户选过，用户选 **A**。留档：

1. **A 剑身扫掠面（选中）**：逐帧取剑根/剑尖两点，与上一帧连成四边形，按年龄淡出。
   几何精确贴合真实刀路（含移动的剑柄），读作「一整片刀光」。
   代价：要维护上一帧端点 + 一个短命 quad 池。
2. **B 剑尖拖尾一条线**：照 `cinder-fall` 的 tail→head ribbon，只跟剑尖。
   最省，但读作「一条火线」不是刀光扇面。**用户否**。
3. **C 命中帧一次性扇形 quad**：照 `fire-ring` 把「半径外扩」换成「角度扫过」。
   零历史缓冲，但圆心固定 ⇒ 与真实刀路错开（§3.2 实测剑柄自己移动 1.7~3.2 格）。**用户否**。

**A 内部还有两个子选择，我按实测定，不占用户一轮**：

- **取向**：朝相机展开（§3.3 实测：最差朝向因子 0.006 → 0.119，掠射帧不再消失）。
- **带宽起点**：从剑身 **35%** 处到剑尖，不是整根剑。
  理由：护手附近那 35% 在挥砍时几乎不平移（绕握点转），扫出的面窄而亮，会读作
  「剑柄糊了一团光」。实测 35% 起点让峰值同屏投影从 12.5 → 9.7 格²（`swing`）、
  20.3 → 14.8（`spin`），观感更集中在刀身外侧。列入 §7 旋钮。

## 5. 设计

### 5.1 新文件 `src/render/blade-sweep-config.js`（three-free）

常量 `IGNIS_BLADE_SWEEP`（冻结）+ 纯函数，Tier 1 可直接 import：

| 字段 | 值 | 依据 |
|---|---|---|
| `renderOrder` | 3 | 与闪电 / Cinder / 火圈同档 |
| `maxActive` | `IGNIS.maxAlive`（派生，不硬编码 2） | 两只焰魔各一条 |
| `quadsPerTrail` | 32 | 120fps 最坏档同时存活 **22 片**（实测）⇒ 留 45% 余量，见下方池账 |
| `lifeMs` | 180 | 峰值同屏 **6 / 11 / 22 片**（30/60/120fps 实测），淡出干净不拖尾成「一整圈糊」 |
| `bandFrom` | 0.35 | §4 子选择 |
| `minTipSpeed` | 15（格/秒） | §3.4 实测：滤掉收势段，保留举刀 + 挥砍 |
| `fadeFrom` | 0.35 | 前 35% 满亮，之后线性到 0 |
| `tongueScale` / `turbulence` / `bandGain` / `flowSpeed` / `flicker` | 引 `FIRE_RING` 同名字段 | 同一套火舌，不另标一遍 |
| `coreSharp` | 4.0 | 引 `FIRE_RING.coreSharp`（白热区必须窄，否则整片白） |
| `gain` | 1.0 | 由 Tier 4 像素实测标定 |
| `colorEdge/Mid/Hot` | 引 `CINDER_FX` 三项 | 红线 1 |

⚠️ **池账（`quadsPerTrail` 的推导，不是拍的）**：最坏是 `spin` 在 120fps 下
0.80s 窗口 = 96 帧发射，但 `lifeMs 180` ⇒ 同时存活只有 **22 片**（实测）。
取 **32** 留 45% 余量。环形缓冲绕回时覆盖最旧片（纯视觉，丢弃无副作用）。
单测钉「峰值同屏片数 ≤ `quadsPerTrail`」这条关系式。

纯函数（无 three、可单测）：
- `bladeSweepAlphaAt(ageMs, cfg)` → `{alpha, visible, done}`：`age < 0` 或 `≥ lifeMs` ⇒ 不可见；
  `age/life < fadeFrom` ⇒ 满亮；之后线性到 0。
- `bladeSweepEmits(prev, cur, dtSeconds, cfg)` → `boolean`：
  **速度门** `|cur.tip − prev.tip| / dt > minTipSpeed`。`dt ≤ 0` / 非有限 ⇒ false。
- `bladeSweepQuad(prev, cur, cfg)` → `{a0,a1,b0,b1}`：
  `a0 = lerp(prev.root, prev.tip, bandFrom)`、`a1 = prev.tip`、`b0/b1` 同理取 cur。
  **纯数组进出**，不构造 three 对象。

### 5.2 新文件 `src/render/blade-sweep-material.js`

一个 pass（`createBladeSweepMaterial(uniforms)`），结构照 `fire-ring-material.js:makeRingPass`：

- 几何：**每片一个 quad**，但**不用 InstancedMesh** —— 顶点由 CPU 每帧写进一个
  `BufferGeometry`（4 顶点/片 × 32 片 = 128 顶点），逐顶点携带：
  `aInner`（该端在剑身 `bandFrom` 处的世界点）/ `aOuter`（该端的剑尖）/
  `aSide`（±1，**时间方向的两侧**：上一帧 / 本帧）/ `aAge`（亮度包络 0..1）/
  `aAlong`（0=内侧 / 1=剑尖）。`position` 仍存在（three 用它定顶点数）但**不参与摆放**。
  ⚠️ **为什么不用 InstancedMesh**：本特效的每片是**任意四边形**（两端点各自独立移动），
  不是「同一个单位 quad 摆不同 matrix」能表达的。直接写顶点最简，且 128 顶点的上传成本可忽略。
- **朝相机展开在顶点着色器里做**：带宽方向 =
  `cross(normalize(aOuter−aInner), normalize(cameraPosition − center))`，展开一个**恒定世界宽度**
  `sweepWidth`（0.22 格，观感旋钮）× 剖面 `0.55 + 0.45×aAlong` × `aAge`。
  ⚠️ **叉积退化必须兜底**（剑轴正指相机时 `|cross| → 0`）：用
  `mix(fallback, binormal, smoothstep(1e-4, 1e-2, bl))`，fallback = `normalize(cross(axis, (0,1,0)))`
  —— 不兜底会让 normalize 出 NaN ⇒ 整片 quad 不上屏（storm-lance 同一守卫）。
  ⚠️ 这样 CPU 只写「剑轴上的两点」，宽度朝向全在 GPU ⇒ 相机转动时刀光自动跟着转，
  不需要重算历史片（与 `storm-lance` / `cinder-fall` 同一分工）。
- 片元：`vSide` 算带内剖面 → 火舌噪声侵蚀（引 `FIRE_RING` 常量）→ 嵌套 `mix` 三段色
  （外缘暗红 → 带体炽橙 → 窄白热核）→ 量化闪烁 → `alpha = mask × aAge包络 × gain`。
- `NormalBlending` + `depthWrite:false` + `depthTest:true` + `DoubleSide` + `fog:false`。

### 5.3 新文件 `src/render/blade-sweep.js`

`BladeSweepRenderer`：
- 构造：`{scene, asset, maxActive = IGNIS.maxAlive}`。用 `selectBladeBoxes(asset)` 拿两盒
  起始下标，算出 bind 的 ROOT / TIP 两个模型空间点（各盒自己的 `skinIndex`）。
- `sync(ignisRenderer, entities, nowMs)`：**读已发布的渲染实例**（`inst.mesh` +
  `inst.bones`），不自己采样动画（红线 1：姿态只有一份权威）。
  - 只对 `state.attackKind ∈ {'swing','spin'}` 且 `attackAnimT > 0` 的实体发射；
  - 用 `mesh.applyBoneTransform(盒内任一顶点下标, ROOT/TIP)` 再
    `.applyMatrix4(mesh.matrixWorld)` 得世界端点；
  - ⚠️ **必须在 `ignisRenderer.sync()` 之后调**（那时骨骼矩阵才是本帧的）；
  - ⚠️ **实例复用给新实体时清历史**（`inst.entityId` 变了 ⇒ 上一只的端点不能当 prev，
    否则会连出一条横跨地图的巨型 quad —— 与 `prevY` / `knock` / `transition` 同一类坑）；
  - 速度门过 ⇒ 写一片 quad 进环形缓冲；不过 ⇒ **仍要更新 prev**（否则慢帧累积成大跳）。
- `update(nowMs)`：逐片算年龄包络写 `aAge`，全死 ⇒ `mesh.visible = false`。
- `meshes` getter（供反射 hidden 列表）、`activeCount` / `active` 测试钩子、`dispose()`。

### 5.4 接线（`src/core/game.js`，四处）

1. 焰魔装配段（`this.ignisRenderer` 之后）：`this.bladeSweep = new BladeSweepRenderer({scene, asset: ignisAsset})`，
   在同一个 `try` 里（产物加载失败 ⇒ 与渲染器一起退 null，不阻断启动）。
2. 帧循环 `ignisRenderer.sync(...)` **之后**：`this.bladeSweep?.sync(this.ignisRenderer, this.ignises.activeEntities(), nowMs)`
   + `this.bladeSweep?.update(nowMs)`。
   ⚠️ **常态零分配门控**：`entities.count(IGNIS_TYPE) === 0` 直接返回（同既有三个 `_consume*`）。
3. 反射 hidden 列表：`if (this.bladeSweep) hidden.push(...this.bladeSweep.meshes)`。
4. `dispose()`：`this.bladeSweep?.dispose()`。

**Agent / state 零改动**：刀光读的是渲染层已发布的骨骼姿态 + 既有 `attackKind` /
`attackAnimT`，不需要新的瞬态字段（与法阵/火圈走 `attackFxRequest` 不同 —— 那是
「命中帧一次性事件」，本特效是「逐帧连续」）。⇒ `src/entities/` 一个字不改。

## 6. 验证

**Tier 1（必须 TDD，RED→GREEN）** —— 新增 `src/tests/test-blade-sweep.js`：
- 常量冻结、`maxActive === IGNIS.maxAlive`、配色三项 `=== CINDER_FX` 对应项、
  火舌常量 `=== FIRE_RING` 对应项（跨模块等式，防漂移）；
- 剑根/剑尖长度 **2.6556**（真实产物算，不是硬编码期望值 —— 用 48 顶点 bbox 复算）；
- **端点必须经真实 skinning + `matrixWorld`**：再乘一次手写骨骼链 ⇒ 偏 **2.0768 格**；
  完全不做 skinning ⇒ 偏 **3.0861 格**；漏乘 `matrixWorld` ⇒ 偏 **0.0481 格**（= 脚底补偿量）。
  ⚠️ **不写「用错骨骼会偏 2.2 格」** —— 实测两骨 skinning 矩阵恒等，那条恒真（见 §3.1 更正）；
- 速度门：`swing` 收势段（t≈2.4s）**不发射**、挥砍段（t≈1.13s）发射；
  `spin` 旋转段发射、举刀段（t≈0.3s）不发射；
- **帧率无关**：30/60/120fps 三档下发射窗口的起止时刻差 ≤ 0.05s
  （面积会差 4 倍，但窗口不能差 —— 这是「门用速度不用面积」的守卫）；
- 年龄包络：`age<0` / `≥lifeMs` 不可见、`fadeFrom` 前满亮、之后单调降到 0；
- 峰值同屏片数 ≤ `quadsPerTrail`（池账关系式）；
- 实例复用清历史：换 `entityId` 后第一帧不发射（不得连出跨地图 quad）；
- 零活跃 `mesh.visible === false`；
- 只认两招：`spikeSlash` / `shieldBash` / `shieldSmash` / `idle` 都不发射。
- 注册进 `src/tests/index.html` + `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`。

**Tier 4（像素实测，不得目视宣称）** —— 扩 `tests/ignis-fx.spec.mjs`：
- 复用该文件既有夹具（开阔地 / 焰魔钉到玩家同高 / **藏掉焰魔本体**）——
  焰魔自己是火焰橙皮肤，不藏它判据零判别力（该文件头已有实测分解）；
- 判据用**差分暖色**（`Δr>25 && Δr>Δg+12 && Δr>Δb+12`，该文件既有 `redderCount`），
  不用绝对色（additive/NormalBlending 叠在蓝天空上仍偏蓝，已记）；
- 单变量：同帧取基线 + 注入，只差刀光一个变量；先测同状态重复截图的噪声底；
- **上下界都钉**（只钉「变亮」抓不到「烧成白团」）；另量刀光像素自身 `r > g`
  （证「是火不是白弧」，`fire-ring` 那轮实测缺陷态 g>r）；
- **朝向判据不用像素**：读真实几何算屏幕投影面积（`warm-vfx-hue-criterion-not-diff-count`
  与尖刺那轮的教训：像素对「朝向对不对」往往零判别力）。

### 6.1 实测后的两条修正（本轮真实数据，不是设计期预测）

**① 色相阀值按两侧实测取中（原拟 +12 太松）**。一次性探针实测：

| 态 | 暖色像素 n | r | g | b | **r−g** |
|---|---|---|---|---|---|
| 正确（coreSharp 4.0） | 1683 | 220.1 | 169.1 | 110.2 | **51.0** |
| 白热核放宽（coreSharp 0.2） | 120 | 164.8 | 149.0 | 127.1 | **15.8** |

⇒ 阀取 **32**（缺陷态落线下、正确态余量 19）；r−b 阀取 **40**。

**② ☠️ 「additive 会让 g>r」这条预期被实测推翻**。同帧单变量 A/B（只切 blending）：
additive 态 r−g = **50.7**、NormalBlending **52.0** —— 几乎相同。
原因：火圈那轮是**大片贴地面**（叠在亮草地上），而刀光是**窄带**且多在天空/远景前
⇒ 加法混合抬升的背景不同。**混合模式由 `blending` 前提断言守，色相这条守白热核宽度**，
两者各管一件事。设计稿 §5.2 选 NormalBlending 的理由仍成立（与火圈同一套火的口径），
但**不得声称色相判据能抓 additive 退化**。
- 负向验证（注入后**读回源码确认落地**，还原用 `cp` 副本不用 `git checkout`）：
  N1 速度门归零 ⇒ 收势段也发光（Tier 1 红）；
  N2 端点再乘一次骨骼链 ⇒ 剑尖偏 2.08 格（Tier 1 红）；
  N3 取向退回扫掠面自身法线 ⇒ Tier 1 红（☠️ **首版判据无判别力，已修严**，见下）；
  N4 `visible` 强制 false ⇒ 像素零增量（Tier 4 红）；
  N5 配色改 additive ⇒ **只被 `blending` 前提断言抓住**（色相判据对它无判别力，见 §6.1②）；
  N6 白热核放宽（coreSharp 4.0 → 0.2）⇒ 暖色像素 974 → 69、r−g 55.8 → 19.6（Tier 4 红）。

☠️☠️ **N3 暴露的判据盲区（本轮实测拓到并修严）**：首版只查顶点节点里有无
`cameraPosition` 字样。把宽度方向退回 `cross(axis, vec3(0,1,0))` 但保留一行 `void toCam;`
⇒ 字样仍在、**Node 27 例全绿**而画面已退化。改成钉 **`cross(axis, toCam)` 这个调用形态**
（再加一条「不得用固定世界轴作主宽度方向」）后才真红。

**门禁**：`npm run check` + `node tools/run-unit-node.mjs --only test-blade-sweep.js,…`
+ `npx playwright test tests/ignis-fx.spec.mjs tests/ignis.spec.mjs tests/water-order.spec.mjs`。
不碰 mesher / materials / render-world / scheduler / physics ⇒ 按 testing-policy
**不需要** `bench --check`。

## 7. 留给实玩的旋钮（都是观感量，不是语义）

- `minTipSpeed`（15）：调到 26 以上 ⇒ 举刀段不再发光，只剩真正的挥砍。
- `bandFrom`（0.35）：调大 ⇒ 刀光更集中在剑尖；调 0 ⇒ 整根剑都拖光。
- `lifeMs`（180）：调大 ⇒ 尾巴更长（`spin` 会接近一整圈）；调小 ⇒ 更利落。
- `sweepWidth`（0.22 格）：刀光的表观厚度。
- `gain`（1.0）：过曝时调它。⚠️ **不要改混合模式** —— 但理由不是「additive 会钳白」
  （本轮同帧 A/B 实测两者 r−g 几乎相同，见 §6.1②），而是**与火圈/法阵保持同一套火的口径**。

## 8. 本轮明确不做

`spikeSlash` / `spikeSlash2` / 盾两招的刀光、任何粒子装饰、震屏、音效、设置面板开关、
任何招式数值改动、任何相机改动、新增贴图 / 方块 / 烘焙产物。