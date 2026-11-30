# 玩家碰撞按方块真实占据空间（亚体素碰撞）设计稿

日期：2026-11-30 · 分支 `feat/native-biome-and-mobs` · 参照上游 `~/ttt/mc/Minecraft-by-fable-5`（MineJS，MIT）

状态：**设计稿已交付，等用户批准后实施**。开工前置条件已满足 ——
并发会话的「梯子贴墙 + 攀爬」Epic 已于 2026-11-30 10:36 提交（`9c07bfc`），工作区干净。

---

## 1. 用户请求

> 「玩家前行遇到实心方块会自然上台阶，但有的方块虽然 solid，真正建模出来的内容并没有占满整个
> 立方体，比如台阶方块（`sand_step`）有一个凹角其实是空气，另外 `native_snow_layer` 只占很小的
> 一层空间，玩家遇到它还是会抬升一个方块的高度……我希望碰撞以实际占据实心空间的部分为准：
> 站到 `native_snow_layer` 上时脚底应在它的实际上沿；`sand_step` 应先上半格，再前进才上一格。
> 参照 Minecraft-by-fable-5 的实现。**枪械子弹的弹道碰撞逻辑不变，只改玩家的碰撞逻辑。**」

（用户写的 `native_show_layer` 实为 `native_snow_layer` —— 全仓 grep `show_layer` 零命中，
`blocks-data.js` 里薄雪层的声明名是 `native_snow_layer`，几何 `snow_layer`，1/8 高。）

## 2. 现状与根因（实测，非推断）

### 2.1 碰撞完全不看几何

`src/player/physics.js` 的 `_collides()` / `collidesAt()` 逐格问 `world.isSolid(x,y,z)`，
而 `WorldData.isSolid` 只读 `registry.solidTable[id]` —— **整格二值**。
`_tryStepUp()` 的落点是 `Math.floor(oldY + 0.01) + 1`，即**恒抬到上一格整数面**。

后果（本轮实测的几何 bbox，取自 `TEMPLATES` 真实顶点）：

| 方块 | 几何 | 实际占据 y | 玩家现在被抬到 |
|---|---|---|---|
| `native_snow_layer` | `snow_layer` | `[0, 0.125]` | +1.0 格 |
| `sand_slab` / `bed_head` / `bed_tail` / `obsidian_brick_slab` / `end_stone_brick_slab` | `half_block` | `[0, 0.5]` | +1.0 格 |
| `half_block_updown` | `half_block_updown` | `[0.5, 1]` | +1.0 格 |
| `sand_step` / `planks_step` | `planks_step` | 下半全幅 `[0,0.5]` + 上半 −X 半幅 | +1.0 格（不管从哪侧进） |
| `cobblestone_step` / `stone_diorite_step` / `obsidian_brick_step` / `end_stone_brick_step` | `cobblestone_step` | 同上 | +1.0 格 |
| `cobblestone_step_updown` / `obsidian_brick_step_updown` / `end_stone_brick_step_updown` | `cobblestone_step_updown` | 上半全幅 + 下半 **+X** 半幅 | +1.0 格 |
| `planks_step_updown` | `planks_step_updown` | 上半全幅 + 下半 **−X** 半幅 | +1.0 格 |
| `vertical_pillar` | `vertical_pillar` | x/z `[0.35,0.65]`、y `[0,1]` | +1.0 格 |
| `horizontal_pillar` | `horizontal_pillar` | y `[0.35,0.65]` | +1.0 格 |
| `handrail` / `handrailA` / `handrailB` | 同名 | 中柱 + 把手，最高 1.0 | +1.0 格 |
| `chimney` | `chimney` | r=0.15、y `[−0.5, 1.5]` | +1.0 格 |
| `cactus` | `cactus` | 主干 0.65² + 四侧枝 | +1.0 格 |

合计 **24 个 solid 且非满格**的方块（另有 135 个 solid 满格方块走单位立方体路径）。

### 2.2 上游 MineJS 怎么做（可提取的语义）

- `js/blocks.js:60`：方块声明里一个 `box` 字段，`null` = 「solid 就用整格」。
  实测全仓**只有一处**声明了它：`SNOW_LAYER` 的 `box: [0,0,0,1,0.125,1]`（`js/blocks.js:146`）。
  **上游没有台阶/半砖方块**（grep `SLAB|STAIR` 零命中）—— 台阶语义要本仓自己定。
- `js/world.js:326 getCollisions(minX..maxZ, out)`：扫 AABB 覆盖的格，
  每格产出一个**世界坐标盒**：有 `box` 用 `box`，否则 solid 用整格。
- `js/player.js:252 moveCollide(dx,dy,dz)`：把本步位移按 **0.4 格**切子步；每子步
  **Y → X → Z** 依次推进，撞到就**贴面钳位**（向下 `pos.y = box.maxY`、向上 `pos.y = box.minY − h`、
  水平 `pos.x = box.minX − w` 等），然后**重算玩家盒继续遍历剩余盒**。
- **上游没有 auto step-up**（grep `step` 只有脚步声）—— 它靠「薄盒挡不住人」自然通过。
  本仓的 `MAX_STEP = 1.0` 自动上台阶是既有手感（红线 12），**必须保留**。

⇒ 可提取的是「**每格一个真实碰撞盒 + 贴面钳位**」；不可照搬的是「无 step-up」与
「box 是第二份手写声明」（本仓形状权威在 mesher，见 §4.1）。

## 3. 目标 / 非目标

**目标**
1. 玩家 AABB 与方块的碰撞以该方块**渲染几何真实占据的子盒**为准（24 个全部，用户选定）。
2. 站上薄雪层脚底 = `blockY + 0.125`；站上半砖 = `blockY + 0.5`。
3. 走向 `sand_step`：从低半侧进 → 先抬 0.5 站上低半，继续前进撞到上半高侧 → 再抬 0.5。
4. 台阶朝向（`meta & 3`）必须参与 —— 高半在哪一侧由真实 mesher 旋转口径定。
5. 既有 1 格自动上台阶、飞行、乘坐矿车、Boss「不动如山」与推出自愈、传送解卡**逐条零回归**。

**非目标（用户明确划定或本轮刻意不动）**
- **子弹 / 弹道 / 炮塔 LOS / 火球 / 爆炸**：一律不改。它们走 `raycastVoxel` +
  `isProjectileOccluding`（`player/raycast.js`）与 `world.isSolid`，与本改动**无共用判据**。
- **丧尸 / 士兵 / 焰魔 / 守卫的物理**：走 `entities/zombies/zombie-navigation.js` 的
  `aabbCollidesAt`（另一份 `isSolid` 消费方），本轮不动。
- **`world.isSolid` 语义**：不改。它还有面剔除 / AO / blocklight / 雨遮挡 / 结构探地等
  十余个消费方（`blocks-data.js` 文件头列了 6 项），改它等于全局行为变更。
- **放置守卫 `physics.overlapsBlock`**：用户 2026-11-30 裁定**保持整格 AABB**。
  ⇒ 站在半砖上时同一格仍放不进方块（比碰撞更保守）。这是**有意的口径差**，记入偏离表。
- **AO / 面剔除 / 阴影 / 图集 / 图标**：几何一个数不动 ⇒ 不重烘任何产物（见 §7）。

## 4. 方案选择

### 4.1 形状权威放哪（三条路，选 C）

| 方案 | 做法 | 取舍 |
|---|---|---|
| A 照上游：`blocks-data` 加 `box` 声明 | 24 个方块各写一份盒 | ❌ 与 mesher 的 `TEMPLATES` 构成**第二份几何权威**（红线 1）。改几何忘改 box ⇒ 看到的与撞到的不一致，且所有数值判据全绿 |
| B 物理里按几何名写盒表 | physics 内 `switch(geom)` | ❌ 同样是第二份；且 physics 属主线程层，Worker 侧将来复用不了 |
| **C 从 mesher 现有几何派生（选定）** | mesher 导出 `collisionBoxesOf(geometry)`，physics 只消费 | ✅ 单一权威：台阶族**直接复用既有 `STEP_BOXES`**（它已经喂着 quad 与亚体素 AO 掩码两个消费者），其余几何从 `TEMPLATES` 的 quad 顶点取 bbox |

C 的代价：`player/physics.js` 要 import `mesh/mesher.js`。**这是允许的** ——
`player/` 不参与 `check-architecture.mjs` 的分层方向检查（`LAYER_ORDER` 只含 voxel/gen/mesh/render），
且 mesher 是 three-free 同构模块，physics 也是（实测 `grep -c three src/player/physics.js` = 0）。
Node 单测已能直接 import mesher（`test-mesher.js` 在 `UNIT_NODE_SAFE` 白名单里）。

### 4.2 碰撞算法（两条路，选 B）

| 方案 | 做法 | 取舍 |
|---|---|---|
| A 保留「整格采样 + 二分回退」，只把 `isSolid` 换成「AABB 与子盒相交」 | 改动最小 | ❌ 二分回退只能**停在碰撞前**，做不到「脚底落在 0.125 上沿」；`_tryStepUp` 的 `floor(y)+1` 落点也仍是整格 ⇒ 用户要的两个观感都实现不了 |
| **B 上游口径：真实盒 + 贴面钳位（选定）** | `_collides` 改「取盒 + 相交」，`_moveAxis` 改「钳到接触面」，`_tryStepUp` 改「候选面 = 真实盒顶面」 | ✅ 薄层站得准、台阶分两级；与上游同构，便于对照 |

### 4.3 分级抬升的落点取法（2026-11-30 探针实测定稿）

`_tryStepUp` 不再算 `floor(y+0.01)+1`，而是：收集**本步水平意图位置上与 AABB 相交的那些盒**
的顶面 `maxY`，取**高于当前脚底、抬升量 ≤ `MAX_STEP`** 的**最小**一个作候选；
把脚底放到该候选后要求**整个 AABB 无碰撞**才接受（保住「2 格墙抬不上」「头顶净空不足抬不上」）。

#### 实测：两级抬升只在**从高半侧进入**时出现

探针 `/tmp/mc-collision-probe4.mjs`（单格 `planks_step` orient 0，低半全幅 + 上半在 −X 半幅；
玩家宽 0.6、每步 0.1333 格），**只差一个变量**（整格盒+`floor(y)+1` vs 真实盒+盒顶面）：

| 进入方向 | HEAD y 序列 | 真实盒 y 序列 |
|---|---|---|
| **+X**（先遇低半，上半在远侧） | `1 → 2` | `1 → 2`（**逐位相同**） |
| **−X**（先遇高半） | `1 → 2` | **`1 → 1.5 → 2`** ✅ |

−X 侧前 10 步实测：`x=11.2 → y=1.5` 保持 4 步（x 11.2→10.8），`x=10.667 → y=2`。

**为什么 +X 侧没有两级**：那一侧上半格在远侧，玩家 AABB（宽 0.6）一跨进格就同时
压到上下两半 ⇒ 抬到 1.5 后 AABB 仍与上半盒相交 ⇒ 候选被否 ⇒ 直接抬到 2.0。
**这是几何必然，不是实现缺陷**（MC 原版同行为）。

⇒ **用户说的「先上半格再上一格」在 `sand_step` 上确实能实现，但只在高半侧进入时**；
薄雪层（`native_snow_layer`）与下半砖（`half_block`）**任何方向都是两级**（上方整格是空气）。

#### 其余落点

- 薄雪层：候选 = `blockY + 0.125` ⇒ 抬 0.125（或自由落下时直接钳到该面）。
- 下半砖：候选 = `blockY + 0.5`。
- 倒置半砖 `half_block_updown`（y∈[0.5,1]）：顶面仍是 `blockY+1` ⇒ 与今天一致；
  但玩家现在能从它**下方穿过**（y∈[0,0.5] 是空气）—— 新行为，正确。
- 矿车：`carAt` 仍按整格视为实心（**不改**，见 §6），候选仍是 `carY+1` ⇒ 乘坐绑定容差 0.3 照旧咬合。

`stepLiftAccum` 累加真实抬升量（0.125 / 0.5 也走相机缓动）。`StepLift` 的 `MAX_LAG=1.0` 不变。

## 5. 打算改哪些文件

| 文件 | 改什么 |
|---|---|
| `src/mesh/mesher.js` | **新增导出** `collisionBoxesOf(geometry)`：台阶族返回 `STEP_BOXES[geom]`（既有常量，一个数不改）；其余模板几何按 quad 顶点分组取 bbox（`boxQuads` 产出的每 6 个 quad 是一个子盒，按此切分；`prismQuads`/`crossQuads` 取整体 bbox）。**满格方块返回 null**（调用方走整格快路径）。⚠️ 不改 `TEMPLATES` / `STEP_BOXES` / `rotateOffset` / `FACE_*` 任何数值 ⇒ 图标与图集指纹不变 |
| `src/player/physics.js` | `_collides` / `collidesAt` 改走新增的 `_collectBoxes`（逐格取盒 → 与 AABB 严格不等式相交）；`_moveAxis` 改贴面钳位 + 子步；`_tryStepUp` 改 §4.3 的候选面取法。**二分回退保留给矿车/Boss**（它们不在盒集里、没有可钳的面）。`resolveStuck` **保持整数扫描不动**（传送落点是整数，见 §6）。Boss 盒 / 矿车 / 云 / 飞行分支逐字不动 |
| `src/render/rain-shelter.js` | `rainWetGround` 改两点取样（风险 1 实测为真缺陷，见 §8）—— 设计时未列入，实测后补 |
| `src/tests/test-physics.js` | 新增亚体素碰撞用例组（见 §7）+ 6 处护栏断言容差修正。**不碰并发会话新增的梯子组** |
| `src/tests/test-mesher.js` | 新增 `collisionBoxesOf` 与 `TEMPLATES` 的同源断言（形状权威只有一份） |
| `src/tests/test-footstep-surface.js` | 新增 4 例雨湿地支撑格回归（风险 1） |

**不改**：`player.js`（眼高 / viewBob / 脚步声接线与碰撞无关）、`player/player.js` 的放置守卫、
`raycast.js`、`world-data.js`、`block-registry.js`、`blocks-data.js`、任何 `tools/*` 烘焙脚本。

⚠️ **开工前置条件已满足**：并发会话的梯子 Epic 已提交（`9c07bfc`），
工作区开工时干净，无需逐 hunk 隔离。若将来又遇并发，仍适用
 memory `concurrent-session-stage-per-hunk-not-whole-file`（只 `git add` 自己的 hunk）。

## 6. 必须保住的既有语义（零回归清单）

| 语义 | 为什么不受影响 / 怎么保 |
|---|---|
| 云可站立不可穿（v1.96） | `cloud` 是 `geometry:'box'` ⇒ `collisionBoxesOf` 返回 null ⇒ 整格路径逐位不变。`supportsPlayer` 分支原样保留 |
| 矿车视为实心 + 抬到 `carY+1` + 乘坐容差 0.3 | `carAt` 分支不动，矿车不是方块、没有几何 ⇒ 仍产整格盒 |
| Boss「不动如山」+ `_ejectFromBoss` | 两个 `overlapsAabb` 仍在 `_collides` **顶部**；推出出口校验走 `collidesAt`（改后更精确，不会把玩家推进半砖里） |
| 斜蹭台阶边沿不中断奔跑（v1.72） | `_tryStepUp` 的门控仍是「地面 或 下落中」，**不改成 `onGround`** |
| 2 格墙抬不上 / 头顶净空不足抬不上 | 候选面接受前仍要求整个 AABB 无碰撞 |
| 飞行不自动上台阶 / 悬停不误退出 | `_tryStepUp` 的 `flying` 早退与 `_stepFlying` 的 `onGround` 清零顺序不动 |
| 传送解卡抬到整数 y（v1.92 三条理由） | `resolveStuck` **保持整数扫描**：传送落点 (`tarnSurfaceYAt+1` / `floorY+1`) 都是整数，改成盒顶面会让 `teleport.spec.mjs` 的 `expect(pos.y).toBe(anchor.floorY+1)` 失败。被埋在半砖里时整数面同样能解卡 |
| 子弹弹道 | 完全独立的判据链（`raycastVoxel` + `isProjectileOccluding`），本改动不触碰 |
| 雨 / 湿地面 / 脚步声 | `rainWetGround` 用 `floor(y)-1` 找支撑块。站在半砖上时 `pos.y = blockY+0.5` ⇒ `floor(y)-1 = blockY-1` ⇒ **支撑块查错一格**。⚠️ **这是本改动唯一的跨模块副作用**，见 §8 待验证项 |

## 7. 验证计划（Tier 1 必须 TDD）

按 `docs/testing-policy.md`：碰撞算法属 **Tier 1**（纯函数 / 热路径）⇒ RED → GREEN → REFACTOR + 负向验证。

**RED 先行**（在真实数据上先打印实际值，再写断言）：
1. `native_snow_layer` 平台：从上方落下 → 断言 `pos.y ≈ blockY + 0.125`（HEAD 下实测应为 `blockY+1`）。
2. `sand_slab` 平台：同上，期望 `+0.5`。
3. `sand_step` **从高半侧进**：逐帧记录 `(x,y)`，断言 y 序列 = **`1 → 1.5 → 2`**
   （HEAD 实测 `1 → 2`，真实盒实测 `1 → 1.5 → 2`，见 §4.3 表）。
   ⚠️ **判据不能只写「最终 y = 2」** —— 两侧都成立（零判别力）；
   也不能写「存在 y≈1.5 的平台期」而不钉进入侧 —— **+X 侧进入永远不会出现 1.5**。
4. `sand_step` **从低半侧（+X）进**：y 序列仍 `1 → 2`（对照，证明分级不是恒真，
   且与 HEAD 逐位相同 —— 这是几何必然而非缺陷）。
5. 四个 orient 各测一遍低半侧方向 —— **朝向映射用真实 mesher 实测定**，不从 `orientation.js` 推
   （AGENTS.md 红线 + memory `rail-blocks-need-derived-orientation`）。
6. `collisionBoxesOf` 与 `TEMPLATES` 同源：逐几何断言盒并集的 bbox ≡ quad 顶点 bbox。
7. 零回归对照组：满格石头 1 格台阶 / 2 格墙 / 云 / 矿车 / Boss / 飞行 —— 复用既有用例，**不改阈值**。

**负向验证**（注入缺陷后断言必须真 FAIL，用 `edit` 注入并读回确认，还原用 `cp` 副本）：
- 把 `collisionBoxesOf` 退化成「恒返回 null」⇒ 用例 1/2/3 必须红。
- 把台阶候选面取法退回 `floor(y)+1` ⇒ 用例 3 必须红、用例 4 仍绿。

**命令（最小充分集）与实测结果**：
```bash
npm run check                    # ✓ exit 0（图标指纹 172 项全匹配 ⇒ 几何未动）
node tools/run-unit-node.mjs --only=test-physics.js,test-mesher.js,test-guardian-collision.js,...
                                 # ✓ 10 文件 / 419 例
npm run test:unit                # 133 文件 2844 例，2 例既有失败（HEAD 副本已确证）
npx playwright test tests/unit-fast.spec.mjs tests/guardian.spec.mjs \
                    tests/minecarts.spec.mjs tests/player-flight.spec.mjs
                                 # 27 passed / 2 failed（均已定性为既有，见 §9）
npx playwright test tests/interaction.spec.mjs tests/place-fallback.spec.mjs \
                    tests/teleport.spec.mjs      # 放置/传送消费方
npm run bench -- --check         # 碰了物理热路径 ⇒ 必跑（~5min）
```
**不跑 `npm test`**（本改动不是全局基础设施，不属三种全套情形）。
bench 前已核对端口归属：8081 的 cwd = 本仓（memory `bench-port-hardcoded-reuses-main-repo`）。

## 8. 风险项实测结果（2026-11-30 实施时先量后改，已全部完成）

### 风险 1 —— `rainWetGround` 支撑格：**真缺陷，已修**

初测用 grass 基底没判别力（grass 与 slab 的 wetClass 都非 0，两种口径都 true）。
换成能区分的材质后实测：**30 组组合中 6 组翻转** ——
基底 `glowstone` / `cloud` / `glass_block`（wetClass=NONE）上放 `sand_slab` 或
`native_snow_layer` 时，旧口径 true（读到半砖）→ 新口径 false（读到基底）。

修法：`rainWetGround` 改**脚底格 ∪ 下一格两点取样**（与梯子 `climbing` 同手法）。
修后重测：**翻转 0 组**。`blocksRain` / `isUnderRoof` 一字未改。
回归用例：`test-footstep-surface.js` 新增 4 例（含注入 6 验证真红）。

### 风险 2 —— 静止抖动：**无问题**

HEAD 基线实测：stone / cloud 站稳后 300 步 **抖动 = 0，不同 y 值数 = 1**。
改后三种（薄雪层/半砖/石头）同样 300 步抖动 <0.01（新增用例钉住）。

### 风险 3 —— 跨格几何：**确认 3 个，扫描余量取 ±1**

实测越格方块：`cactus` x∈[−0.025,1.025] y到1.05、`handrail` x/z到1.125、
`chimney` y∈[−0.5,1.5]。最大越界 0.5 < 1 ⇒ `CELL_PAD = 1`。
烟囱落点用例钉住 y=2.5（跨格盒顶面），注入 1 下真红。

### 风险 4 —— 悬空横柱可穿过：**新行为正确，无 spec 受影响**

grep 定性：`tests/arena.spec.mjs` **零次**调用玩家物理（只 pin 位置）⇒ 不受影响。
新增用例钉住「头顶之上的横柱不挡人」。

### 风险 5 —— 金字塔可达率：**判据与本改动无关，不需重标**

grep 定性：`tests/giant-pyramid.spec.mjs` **零次**调用 `physics.move/step` ——
它的 `standable` 是纯 `world.isSolid` 扫描，而 **`isSolid` 语义本轮一字未改**。
⇒ 该 spec 的冻结阈值（cells>1500 / ratio≥0.95）**不受影响，未动**。
文件头那句「台阶在碰撞上就是整格」现在只对**它自己的扫描口径**成立，不再描述玩家物理。

**真跑玩家物理的只有 8 个 spec**（grep 得出）：guardian / ignis / minecarts /
player-flight / teleport / view-bob / audio-fx / m1-acceptance。
guardian 基线已取：11 passed、可达性 `minDist=3.219` `pathLen=66` `finalY=-7`。

## 9. 实施结果（2026-11-30）

### 改动文件（6 个）

| 文件 | 改动 |
|---|---|
| `src/mesh/mesher.js` | +114：导出 `collisionBoxesOf` / `rotateCollisionBoxes`，台阶族复用 `STEP_BOXES`，其余按 `boxQuads` 的 6-quad 分组派生。**几何数值零改动** |
| `src/player/physics.js` | +301/−60：`_collectBoxes` 唯一碰撞实现、`_moveAxis` 贴面钳位+子步、`_tryStepUp` 真实盒顶面候选 |
| `src/render/rain-shelter.js` | +24/−8：`rainWetGround` 两点取样（风险 1） |
| `src/tests/test-physics.js` | +246：16 例亚体素用例 + 6 处护栏断言容差修正 |
| `src/tests/test-mesher.js` | +103：5 例形状同源断言 |
| `src/tests/test-footstep-surface.js` | +50：4 例雨湿地支撑格回归 |

### 护栏断言的容差修正（不是放宽阈值）

既有 6 处写 `x < 墙面 − 0.3`（严格小于），而旧二分回退停在 9.69992 才勉强通过。
贴面钳位精确落在 **9.7 = 10 − 0.3**（正确解）⇒ 改成 `x <= 墙面 − 0.3 + EPS`。
**判别力不变**：穿墙会超出 0.3 很多，EPS=0.001 只吸收浮点残渣。

### 负向验证（6 次注入，每次读回确认 + cp 副本还原）

| 注入 | 内容 | 结果 |
|---|---|---|
| 1 | `collisionBoxesOf` 恒返 null | **7 例真红** ✓ |
| 2 | 不取真实盒顶面（只留整数面） | **2 例真红**（step-up 组）✓ |
| 3/3b | 拆掉钳位前的重叠重判 | **全绿** ⇒ 该行冗余，**已删** |
| 4/4b | 拆掉子步 | **全绿** ⇒ 竖直轴不隧穿（AABB 高 1.8 > 单步 1.08），用例已改名为「落点精度」 |
| 5 | 只钳第一个盒 | **全绿** ⇒ 多盒用例恒真，已降级为冗余守护并注明 |
| 6 | `rainWetGround` 退回单点取样 | **2 例真红** ✓ |

☠️ **三次「注入后全绿」是本轮最有价值的产出**：它们证明我最初写的三条判据
（重叠重判 / 隧穿 / 多盒钳位）**没有判别力**。已分别删代码 / 改判据名 / 降级注明，
不留假保证。子步保留（水平轴与将来更薄几何仍需要），但不再宣称它防竖直隧穿。

### 验证命令与结果

```bash
npm run check                    # ✓ exit 0（图标指纹 172 项全匹配 ⇒ 几何未动、不需重烘）
node tools/run-unit-node.mjs --only=test-physics.js,test-mesher.js,...  # ✓ 10 文件 419 例
npm run test:unit                # 133 文件 2844 例，2 例失败（既有，见下）
npx playwright test unit-fast guardian minecarts player-flight   # 27 passed / 2 failed
npx playwright test interaction place-fallback teleport          # ✓ 19 passed（放置守卫/传送解卡零回归）
npm run bench -- --check         # ✓ exit 0：四场景 fps 120 / p95 9.0~9.1ms / draw 541~617
                                 #   docs/m3-baseline.* 未被改写（git status 对它们为空）
```

**浏览器侧 2 条红均已定性为既有**：
- `unit-fast` **14 例** = 12 例 `node:fs` 动态 import（roadmap v3.55 已记：cloud-shade 9 /
  puddle-reflect 2 / wet-surface 1）+ 2 例下述既有失败 ⇒ **零新增失败**，新增 25 例全绿
  （浏览器 total **2844** = Node 侧同数）。明细由一次性探针读出。
- `guardian` 「围场」那条是**批次 flaky**：单独重跑 passed，含 minecarts 前置的
  **交替对照两轮均 8 passed**，读数 `y=-1, x=280.5, z=463.5` 与基线**逐位相同**
  （draw call 基线受世界收敛影响）。**未改任何阈值**。

**2 例既有失败，非本改动引入**（已用 HEAD 干净 worktree 确证，读数逐字相同）：
- `test-weapons.js` `WEAPON_HITTABLE_TYPES` 期望 5 类、实际 7 类（creeper/passive 已注册但断言未更新）
- `test-azalea-trees-gen.js` 杜鹃树最低方块 y=5 应贴地表 2

两个文件与 HEAD 逐字节相同、且不 import 本改动任何模块 ⇒ 按规矩不修、只报告。

### 子弹判据零改动（用户硬约束）

`git diff --name-only` 确认：`raycast.js` / `projectile-system.js` / `turret-system.js` /
`weapon-target-policy.js` / `fireball-system.js` / `explosion.js` / `world-data.js` **全部未改动**。
`isProjectileOccluding` 读 `solidTable && opaqueTable`，与玩家碰撞的 `_collectBoxes`
**无共用路径**。新增用例钉住 `world.isSolid` 对台阶仍为 true。

## 10. 用户已裁定事项

| 日期 | 裁定 |
|---|---|
| 2026-11-30 | 覆盖范围 = **全部 24 个非满格实心方块**（不是只做台阶+半砖+薄雪层） |
| 2026-11-30 | 放置守卫 `overlapsBlock` **保持整格 AABB**，不跟着改 |
| 2026-11-30 | **等并发会话的「梯子贴墙 + 攀爬」Epic 提交后再动代码**（两者都要改 `physics.js` / `mesher.js` / `block-registry.js`） |

## 11. 留给实施者的决定（已定）

- `collisionBoxesOf` 返回 `number[][]`（盒列表）+ `Map` 按几何名缓存 + `Object.freeze`。
  热路径不分配：三个独立盒池（`_hitPool` / `_stepPool` / `_tmpPool`）复用对象。
  ☠️ **三池不得合并**：`_moveAxis` 持着命中盒调 `_tryStepUp`，后者内部又调 `_collides`。
- 子盒切分按 `boxQuads` 的 **6-quad / face 序 0..5** 模式识别，非该模式（棱柱/cross/单片）
  整体取一个 bbox。**不新增任何声明**。

## 12. 交付时向用户说明的一个语义限制

用户原话是「前进到 `sand_step` 时先上半格，然后再前进才上一格」。实测（§4.3）：
**这只在从高半侧进入时成立**；从低半侧进入时玩家 AABB 一跨进格就同时压到上下两半，
抬到 0.5 仍与上半盒相交 ⇒ 只能一次抬到 1.0。**MC 原版同行为**，不是实现偷懒。
薄雪层与下半砖则任何方向都是两级。若用户要「任何方向都先半格」，需改成
**按 AABB 实际覆盖的 XZ 子区域逐列判占位**（而非整格取盒），那是更大的改动，本轮不做。