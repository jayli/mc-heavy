# 战锤（Mace）引入方案

> 日期：2026-12-22 · 状态：计划已批准，待实施
> 素材来源：`~/jaylli/mc/minecraft-assets-1/data/26.1/items/mace.png`

## 1. 目标

把原版 Minecraft 1.21.1+ 的**战锤（mace）** 作为**近战重武器**引入 mc-heavy，
落在 R 键武器循环的**剑之后**（用户 `ask_user_question` 已确认）。

参照本仓已有两条手持物引入路径：

| 已有路径 | 代表 | 怎么做的 |
|---|---|---|
| **像素挤出**（原版 16×16 贴图） | **镐子**（2026-12-09） | 源 PNG 原样入库 `assets/models/weapons/pickaxe/pickaxe.png` → `extrudeItemPixels()` 挤出成网格（three-free）→ `pickaxe-view.js` 复用 `armPoseMatrix` 手臂姿态链 → 进 `WEAPON_IDS` / `WEAPONS` / `CYCLE_ORDER` |
| Blockbench 逐面 UV | 剑 | `sword.json` + `sword.png` → `blockbench-model-loader.js` → `ViewWeapon` 的 `melee` 分支 |

**战锤走第一条（像素挤出）**：原版素材只有一张 16×16 的 item 贴图，没有 Blockbench 模型。

## 2. 素材（已实测）

- 源：`~/jaylli/mc/minecraft-assets-1/data/26.1/items/mace.png`
  （sha256 `57efb952565d65c8935ed68ed8839b20f6f93704`，与 1.21.8 逐位相同；1.21.1/1.21.4/1.21.5 是旧版贴图 `41f0d493…`、不透明像素布局相同）
- **16×16，99 个不透明像素，bbox `x[0,15] y[0,15]`（满幅）**
- `extrudeItemPixels` 实测 `quadCount = 274`，挤出 bbox `z ∈ [-0.5, 0.5]`
- 形态：**45° 对角线**（柄在左下 `(2,14)` 一带，锤头在右上 `(11~15, 1~6)`），与镐子同样的对角线问题
  → 需要像镐子那样做一次局部姿态修正（`_hold`）
- 落点：复制到 `assets/models/weapons/mace/mace.png`（**原样字节，零修改**）
  - 与镐子同口径：源素材入库，**无烘焙、无指纹**
  - **不进 `assets/textures/`**（那里被 atlas 递归扫描，会重排 tile 坐标）

### 像素布局（实测）

```
 0 .........++.....
 1 ........+##+.++.
 2 .......+#+##+++.
 3 ......+#++###+..
 4 .....+#++###+++.
 5 .....++####+++++
 6 ......++##++++++
 7 .......++++++++.
 8 ......+#++++++..
 9 .....+#+.++++...
10 ....+#+...++....
11 ...+#+..........
12 ..+#+...........
13 ++#+............
14 +++.............
15 +++.............
```

## 3. 玩法（已确认：近战重武器）

走 catalog 里现成的 **`melee: true`** 分支（`WeaponController._fireMelee`）：

- 左键单击 = 一次挥砸（**不写方块、不发曳光**）
- 命中实体走 `_queryEntityHit`（DDA 方块遮挡 + `entityRange` 裁剪 + `WEAPON_HITTABLE_TYPES`），命中后 `entityQuery.knockback(...)` 击退
- 无 `automatic` → 按住不连打（同剑、MAG7 语义）
- **无 `stormLance` / `cinderFall`** ⇒ 不会触发蓄力大招（只挂在 `WEAPONS[SWORD]` 上）

### 3.1 数值（建议值，均写成常量注释说明依据）

| 字段 | 值 | 依据 |
|---|---|---|
| `entityDamage` | **70** | 比剑 50 更重（重武器定位）。丧尸 100 血 → 2 刀 |
| `entityRange` | **5.5** | 短于剑的 6（重兵器够得近）。⚠️ 硬约束：必须 ≥ 焰魔站定环上界 `standoffRange(5.0) + 一步余量(0.11)` ⇒ **不得低于 5.11**，取 5.5（否则形态是「焰魔站在环上、永远砍不到」，`ignis-config.js` 已有这条约束） |
| `cooldown` | **= `swingSeconds`**（派生） | 红线 1：动画时长与冷却是同一件事，**不写第二份字面量**（同剑 2026-12-12 修掉的「动画回位了冷却还在烧」缺陷） |
| `swingSeconds` | **0.42** | 比剑 0.225 慢约 1.9×，读作「重砸」。DPS = 70/0.42 ≈ 167（剑 222）⇒ 更重单发、更低 DPS |
| `knockbackDistance` | **1.1** | 重锤击退更远（剑 0.9）。⚠️ 必须 < 丧尸排斥半径 `ZOMBIE_SEPARATION.minDistance`(1.2)，否则一次击退跨过排斥阈值造成连锁推挤（剑的注释已记过；故取 1.1 不取 1.5） |
| `sound` / `volume` | `player_swing` / 0.6 | 复用既有素材（**零新增音效**） |
| `hitSound` / `hitVolume` | `emp_activated` / 0.7 | 同剑的命中音（挥空响 `sound`、只有命中才响 `hitSound`） |
| `swingPivot` | 握点（锤柄末端）节点局部坐标，**实测后填** | 见 §5 标定 |
| `swing` | `{ strikeEnd, arc, yaw, shift }` | 与剑共用 `SWORD_SWING_CURVES`；战锤应更「下砸」（`arc` 更深、`yaw`/`shift` 更小） |

### 3.2 为什么走 melee 而不是 tool

- `melee: true` ⇒ `useGunPassThrough()` 自动为 false（`!weapon.melee` 判据），不用改
- `pointerDown` / `primaryUp` 的 `isArm` / `isTool` 都不含 mace ⇒ 自然落进 `weaponController.pointerDown()` → `_fireMelee`
- `gun_load` 出场音被 `!weapon?.melee` 排除 ⇒ 切战锤不播上膛音 ✓

## 4. 实现方式（方案 A，推荐）

### 4.1 新增 `src/render/mace-view.js`（仿 `pickaxe-view.js`）

同 `pickaxe-view.js` 的做法：`extrudeItemPixels(mace.png)` → 单 Mesh → 复用
`armPoseMatrix(swing, equip, m)` 姿态链 → 挂 camera。

- 组件：`setWeapon` / `swing` / `update(dt, bobState)` / `dispose` / `state` getter
- 步态：`VIEW_ARM.bobX/bobY/bobRoll` 同源（`VIEW_BOB` 派生）
- 视图缩放：`VIEW_ARM.viewScale`（0.35）在相机空间最外层，与 position 同乘
- `DoubleSide` + `alphaTest: 0.5`（同镐子：挤出面凹形处可能露内壁）
- **与镐子的差异**：无 `PICKAXE_SINK` / `PICKAXE_LIFT` 那一套用户手调落位（默认取握点在手臂手端、
  不外推），战锤姿态标定独自一套
- **`_hold` 修正**：同样 45° 对角线 ⇒ 同样需要「从目标反解、不写死四元数」的局部修正
  （照 `pickaxe-view.js:_hold` 的手法：模块加载时由当前长轴/法线在相机空间的值与目标值算出）
- 握点像素：实测最左下的不透明像素（柄末端）；长轴：PCA 实测 -45.0°

### 4.2 为什么不让它走 `ViewWeapon` 的 melee 分支（方案 B 被否）

`ViewWeapon` 的 melee 分支专为剑的纯平移+绕相机 X/Y 公式设计。让 mace 走它需要：
给 `WeaponModelLoader` 加 mace 加载分支 + 把 `test-sword-view-scale.js` 的「缩放只作用于近战（剑）」
语义扩张（「近战 = 剑」的单一对象被打破，要重标多条断言）；且剑的那套挥砍公式未必适合「下砸」。
⇒ **方案 A**（独立 `mace-view.js`，不触碰 `MELEE_VIEW_SCALE` 与既有 15 条剑扫描判据）。

### 4.3 分流判据

战锤是 `melee: true`（玩法）+ **新标志 `mace: true`**（视图分流：走 `maceView` 而不是 `viewWeapon`）。

`selectWeapon()` 的现有三分支（isTool / isCarbine / else）需扩为四支：
`isMace` 分支同 `isTool` 手法（**不调 `viewWeapon.select('mace')`** —— `WEAPON_ASSET_URLS` 无 mace 会抛
`no url`；改调 `viewWeapon.select(ARM)` 清旧节点 + `maceView.setWeapon(id)`），其余分支隐 mace。

### 4.4 落点清单

#### 新增

| 文件 | 内容 |
|---|---|
| `assets/models/weapons/mace/mace.png` | 源 PNG 原样复制（99 不透明像素，sha256 `57efb952…`） |
| `src/render/mace-view.js` | `MaceView`（单 Mesh、像素挤出、`armPoseMatrix`、`_hold` 修正、`VIEW_ARM` 步态/缩放） |
| `src/tests/test-mace-geometry.js`（**浏览器档**） | 同 `test-pickaxe-geometry.js`：`extrudeItemPixels` 对 mace.png 的 `opaquePixels=99`、`quadCount=274`、bbox、法线朝外、UV v 轴（**首个不透明像素的正面 UV 逐值钉住**） |
| `tests/mace.spec.mjs`（归 `entity` 档） | E2E：R 循环落位（剑之后）、视图互斥（双向）、单击命中扣血/击退、射程 5.5 可打到焰魔站定环、挥空不扣血、draw call ≤ 徒手+1、反射 `hidden` 含 mace mesh、opaquePixels === 99 |
| `docs/superpowers/specs/2026-12-22-mace-weapon-design.md` | 设计稿（含实测值、负向验证表） |

#### 修改

| 文件 | 改什么 |
|---|---|
| `src/player/weapons/weapon-catalog.js` | 新增 `MACE_SWING_SECONDS = 0.42`（唯一权威）+ `WEAPON_IDS.MACE = 'mace'` + `WEAPONS[MACE]` 条目（`melee: true`、`mace: true`、`swingSeconds`、`cooldown` 派生、`transform`、`swingPivot`、`swing`、`entityDamage/Range`、`knockbackDistance`、`sound/hitSound/hitVolume/volume`） |
| `src/player/weapons/weapon-controller.js` | `CYCLE_ORDER` 在 `SWORD` 之后插入 `MACE`（**8 项循环**：arm → pickaxe → pistol → mag7 → minigun → sword → **mace** → carbine → arm） |
| `src/player/player.js` | `weaponRuntime` 注入 `maceView`；`selectWeapon` 加 `isMace` 分支 + 其余分支隐 mace（与镐子同构）；`update` 调 `maceView.update(dt, bobState)`；`dispose` 调 `maceView.dispose()` |
| `src/core/game.js` | 构造 `MaceView` + `load()`（`resourceUrl('assets/models/weapons/mace/mace.png')`）+ 注入 `weaponRuntime.maceView`；反射 `hidden` 加 `maceView.mesh` |
| `src/tests/test-weapons.js` | 循环断言 **7 跳 → 8 跳**、插入 `mace`；新增 catalog 条目断言（`melee`、派生、无 `carbine`/`automatic`/`tracer`/`muzzleAnchor`）；剑冷却冻结用例同步 |
| `tests/pickaxe.spec.mjs` | 判据 1 循环字符串加 `mace`（`…,sword,mace,carbine,arm`，八跳） |
| `tests/soldier.spec.mjs` | 「全部现有武器都能击伤士兵」的遍历列表加 `mace`（连带更新） |
| `tools/test-tiers.mjs` | 新 spec `mace` 归 `entity` 档；**Node 白名单不加 `test-mace-geometry.js`**（同镐子是浏览器档） |
| `src/tests/index.html` | 注册 `test-mace-geometry.js` |
| `src/ui/settings-panel.js` | 注释「七件武器」→ 八件；`ABOUT_HOWTO_LINES` 文案（可留/可加） |
| `docs/roadmap.md` | 新增版本行（如 v3.105） |
| `docs/pitfalls.md` | 若踩到新坑补一节 |

## 5. 关键设计点与已知坑（实施时逐条核对）

1. **`selectWeapon()` 四分支**：必须同时做「显 mace」与「隐 mace」，漏任何一边是
   「两个视图重叠」/「拿战锤没画面」（KV-9 记过的双坑）。
2. **`viewWeapon.select('mace')` 绝不能调**：`WEAPON_ASSET_URLS` 无 mace ⇒ 抛
   `weapon asset mace failed: no url`。
3. **`_applyWeaponEffect` 走 melee 路径自动 OK**：effect 无 `tracer` ⇒ 无曳光；
   无 `muzzleAnchor` ⇒ 无枪口特效；`effect.hitSound` 响命中音；`effect.sound` 响挥砍音。
   `viewWeapon.onShot(effect)` 此时 node 为 null 无副作用（但需实测确认）。
4. **`currentTouchTypes()` 不受影响**：只看 `WEAPONS[id]?.tool`，mace 不是 tool ⇒ 徒手/镐子表不变。
5. **射程硬约束**：`entityRange ≥ 5.11`（焰魔站定环 5.0 + 一步余量）。改成 4 会出现
   「焰魔站环上、你永远打不到」，而数据层看不出因果。
6. **`cooldown` 派生自 `swingSeconds`**（红线 1）：不写第二份字面量；否则会复现剑 v3.63 的
   「动画已回位、点击被冷却门吞掉 270ms」缺陷。
7. **击退 < 1.2**（丧尸排斥半径）：跨过会造成连锁推挤。
8. **像素挤出四坑（镐子已实测记过，照抄防再踩）**：
   - `+Y` 面的邻格检查方向（`y+1` 不是 `y-1`）—— 写反时 `quadCount` 恰好一致（数字判据全绿而几何错）
   - UV 的 v 轴必须翻（不翻贴图上下颠倒）
   - 绕序必须显式 + 一条「所有三角形法线朝外」判据
   - 「UV 都落在 [0,1]」对 v 轴颠倒无判别力 ⇒ 补首个不透明像素的正面 UV 逐值
9. **握点/轴朝向**（`_hold`）：从目标反解、不写死四元数（同镐子，改 `ARM_POSE` 后仍成立）
   - 静止姿态下长轴（局部 `(1,1,0)` 方向）在相机空间须朝上（`y > 0.9`）、不朝前（`|z| < 0.3`）
   - 宽面法线绕相机 y 轴偏航（朝玩家偏左，照镐子 30°）
10. **`swingPivot` 不乘 scale**（剑的 `swingPivot` 注释已记：挥砍矩阵作用在节点局部点、
    baseM 已含 scale，再乘一次支点被推远一倍）。
11. **反射 `hidden`**：漏了的话水里会出现一把巨大的战锤（同镐子/剑）。
12. **测试分档**：`test-mace-geometry.js` 是浏览器档（读 PNG 要 canvas/`createImageBitmap`，
    `unit-node-shim` 刻意不加 DOM 垫片）；进 `src/tests/index.html`，由 harness/unit-fast 覆盖。
    `tests/mace.spec.mjs` 进 `tools/test-tiers.mjs` 的 `entity` 档。

## 6. 视图姿态标定（离线实测，不靠目测）

实施时用与镐子/剑同口径的离线探针（真实像素挤出几何 + 真实 `armPoseMatrix` + 相机投影）：

- 握点：锤柄末端像素（最左下不透明像素，实测约 `(2,14)` / 轴 PCA -45.0°）
- 目标长轴（相机空间）+ 宽面法线目标 → 反解 `_hold`
- 屏幕实测：可见中轴倾角、可见段宽、视锥内顶点数、贴墙穿模深度（同剑的档位表口径）
- 判据（写进 `test-view-bob.js` 的 `mace-view` 段或独立单测）：
  - 静止长轴朝上（`y > 0.9`、`|z| < 0.3`）
  - 单 Mesh（+1 draw call）
  - 帧率无关（粗/细步长同姿态）
  - 缩放 = `VIEW_SCALE × baseScale`（缩放只在姿态层）
  - 挥动 `swing()` 从 0 起、推进后严格回位

## 7. 验证计划（最小充分集）

按 `docs/testing-policy.md` 与 AGENTS.md 的「改了什么跑什么」：

1. **`npm run check`**（arch + data + lint）→ exit 0
2. **Node 单测**：`node tools/run-unit-node.mjs --only=test-weapons.js`
   （循环 8 拍 + 新 catalog 断言）；如姿态判据加进 `test-view-bob.js` 则也跑它
3. **浏览器单测**：`test-mace-geometry.js`（新）—— 走 `tests/unit-fast.spec.mjs`
   ⚠️ unit-fast 入口历史上有整档超时（v3.86 记录），若超时改跑 `harness` 或单独验证；
   必要时把纯姿态判据写成 Node 可跑（注入像素数组），只把「读真实 PNG」留浏览器档
4. **E2E**：`npx playwright test tests/mace.spec.mjs tests/pickaxe.spec.mjs tests/sword.spec.mjs`
   （消费 `CYCLE_ORDER` / 视图互斥的 spec）；`tests/soldier.spec.mjs` 的遍历列表若更新也跑
5. **不跑 `npm test` 全套**：非全局基础设施改动（`test-tiers.mjs` 只加清单项）
6. **不跑 `bench --check`**：不碰 mesher/materials/render-world/scheduler/physics 热路径

### 负向验证（注入后必须真红，还原用 `cp` 副本 + sha256 核对，**禁 `git checkout`**）

| # | 注入 | 期望红 |
|---|---|---|
| 1 | 摘 `selectWeapon` 的 `isMace` 分支 | 视图互斥 / 拿战锤无画面 |
| 2 | `selectWeapon` 非 mace 分支漏隐 mace | 视图互斥（双向） |
| 3 | `entityRange` 改 4 | 焰魔站定环用例 |
| 4 | `cooldown` 不派生（写独立字面量） | catalog 断言 |
| 5 | `extrudeItemPixels` 对 mace.png 的 `opaquePixels` 判据改 | 几何单测 |
| 6 | 翻转 `extrudeItemPixels` 的绕序 | 法线朝外 |
| 7 | `mace-view.js` 漏翻 UV 的 v 轴 | UV 判据 |
| 8 | 摘反射 `hidden` 的 mace mesh | 反射用例 |
| 9 | 改 `knockbackDistance` 到 ≥ 1.2 | 击退边界断言（若写） |

## 8. 待确认的开放项（默认已给，实施时按此做）

- **数值**：damage 70 / range 5.5 / swingSeconds 0.42 / knockback 1.1 —— 无异议照此实现；有偏好值可改。
- **姿势参数**：transform / swingPivot / swing.* / `_hold` —— 用 §6 的离线几何实测标定，不靠目测。
- **不做提取**：`mace-view.js` 与 `pickaxe-view.js` 各自独立（不抽公共基类）—— 两把武器各自
  ~60 行更清晰、互不影响。
- **不加背包物品**：战锤是 R 键武器档，不是可放置物（同剑/枪）。
- **不加新音效**：复用 `player_swing` + `emp_activated`（零新增素材）。
