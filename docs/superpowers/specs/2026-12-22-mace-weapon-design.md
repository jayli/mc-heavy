# 战锤（Mace）引入设计（2026-12-22）

- 日期：2026-12-22
- 素材来源：`~/jaylli/mc/minecraft-assets-1/data/26.1/items/mace.png`（PrismarineJS 抽的原版 MC 资产）
- 计划文档：`.pi/plans/2026-12-22-mace-weapon-intro.md`（commit `72ffa89`）

## 1. 诉求与定位

用户：「你调研这里的素材中，有哪些攻击武器，魔杖之类的有没有」→ 查清 `minecraft-assets-1`
里没有魔杖/法杖类物品，攻击武器都是原版近战/远程 → 用户：「你看下战锤，把战锤引入进来，
你看下其他从这个仓库引入的手持物品的方法，把战锤引入进来。」

两条用户裁定（`ask_user_question`）：
- 玩法定位 = **近战重武器**（同剑的 `melee` 链路，不破坏方块）；
- R 键循环落位 = **剑之后**（`sword → mace → carbine`）。

## 2. 素材（实测）

- 源：`data/26.1/items/mace.png`，sha256 `57efb952565d65c8935ed68ed8839b20f6f93704`
  （与 1.21.8 逐位相同；1.21.1/1.21.4/1.21.5 是旧版贴图 `41f0d493…`，不透明像素布局相同）。
- **16×16，99 个不透明像素，bbox `x[0,15] y[0,15]`（满幅）**；`extrudeItemPixels` 实测
  `quadCount = 274`；挤出 bbox `z ∈ [−0.5, 0.5]`。
- 形态：**45° 对角线**（柄末端 `(0,15)`，锤头在上右），与镐子同型。
- 入库：`assets/models/weapons/mace/mace.png`（**原样字节**，sha256 与源一致）。
  与镐子同口径：源素材入库，**无烘焙、无指纹**；不进 `assets/textures/`（那里被 atlas 扫描）。

## 3. 实现（方案 A：像素挤出 + `armPoseMatrix` 链）

### 3.1 新增

| 文件 | 内容 |
|---|---|
| `assets/models/weapons/mace/mace.png` | 源 PNG 原样复制（99 不透明像素） |
| `src/render/mace-view.js` | `MaceView`：像素挤出单 Mesh、`armPoseMatrix` 姿态链、`_hold` 局部修正、`VIEW_ARM` 步态/缩放、挥砸时长 = `MACE_SWING_SECONDS` |
| `src/tests/test-mace-geometry.js` | 浏览器档几何单测（7 例；同 `test-pickaxe-geometry.js` 口径） |
| `tests/mace.spec.mjs` | entity 档 E2E 9 条 |

### 3.2 修改

| 文件 | 改什么 |
|---|---|
| `src/player/weapons/weapon-catalog.js` | `MACE_SWING_SECONDS = 0.42` + `MELEE_DAMAGE = 50`（与剑共享的唯一权威）+ `WEAPON_IDS.MACE` + `WEAPONS[MACE]`：`melee: true`、`mace: true`（视图分流）、`entityDamage: MELEE_DAMAGE`、`entityRange: 5.5`、`cooldown` 派生自 `swingSeconds`、`knockbackDistance: 1.1`、`sound/hitSound/volume` |
| `src/player/weapons/weapon-controller.js` | `CYCLE_ORDER` 在 `SWORD` 之后插 `MACE`（**8 项**） |
| `src/player/player.js` | `maceView` 注入；`selectWeapon()` 第 4 分支 `isMace` + 其余三分支隐 mace；`update` 调 `maceView.update(dt, bobState)`；`_applyWeaponEffect` 按 `WEAPONS[effect.weaponId]?.mace` 触发 `maceView.swing()`；`dispose` |
| `src/core/game.js` | 构造 `MaceView` + 异步 `load()` + 注入 `weaponRuntime.maceView`；反射 `_reflectHidden` 加 `maceView.mesh` |
| `src/tests/test-weapons.js` | 循环 7 跳 → 8 跳；新增两条 mace catalog 断言（含射程硬约束 ≥5.11、击退 <1.2、冷却派生） |
| `tests/pickaxe.spec.mjs` | 判据 1 循环字符串 → 八跳 `…,sword,mace,carbine,arm` |
| `tests/soldier.spec.mjs` | 遍历列表加 `mace` |
| `tools/test-tiers.mjs` | `mace` 归 entity 档 |
| `src/tests/index.html` | 注册 `test-mace-geometry.js` |
| `src/ui/settings-panel.js` | 注释「七件武器」→ 八件 |

### 3.3 数值依据

- `entityDamage: MELEE_DAMAGE`（50，**与剑一致** —— 用户 2026-12-23 裁定「确保战锤的攻击伤害和剑的攻击伤害一样即可」；共享常量，红线 1）
- `entityRange: 5.5` —— ⚠️ 硬约束 ≥ 焰魔站定环 `standoffRange(5.0) + 一步余量(0.11)` = 5.11
  （`ignis-config.js` 已记：低于它 → 「焰魔站环上永远打不到」）。
- `cooldown = swingSeconds = 0.42`（派生，不写第二份字面量，红线 1）
- `knockbackDistance: 1.1` —— ⚠️ 必须 < 丧尸排斥半径 `ZOMBIE_SEPARATION.minDistance`(1.2)
- 音效复用既有 `player_swing` / `emp_activated`（零新增素材）

### 3.4 视图姿态（实测标定，§6）

- 握点像素 `(0,15)`（最左列最下不透明像素）；长轴 `(0,15) → (14,1)`（45° 对角，PCA −45°）
- `_hold`：目标基同镐子（长轴基本朝上 + 宽面法线偏航 30° + 绕竖直轴自转 30°），从目标反解
  不写死四元数；摘掉注入实测轴回到 `(0.025, −0.100, −0.995)`（与镐子缺陷读数逐位一致）
- **`MACE_LIFT = 0.7` / `MACE_SINK = −0.13`**：`lift=0` 时几何越过近平面
  （zmax +0.0345 > −0.1，62 顶点在近平面后；NDC x 炸到 [0.35, 2.46]，视锥内 332/1096）⇒
  确实需要抬升。扫描后取与镐子同档：静止 NDC y [−1.15, 0.53]、视锥内 1040/1096、
  全挥周期最坏 z −0.261（无近平面越界）。⚠️ 这与计划初稿「不外推抬升」的默认不同，
  由 §6 的离线实测推翻并订正。

## 4. 验证

- `npm run check`：**exit 0**（0 error / 651 warnings = 既有基线；`[测试注册] 229 个文件全部已注册`、
  `[测试分档] spec 147 个分 5 档（core:25 ui:25 entity:46 struct:22 pixel:29）`）
- Node 单测（最小集）：`--only=test-weapons.js,test-view-bob.js,test-view-bob-wiring.js,test-sword-view-scale.js,test-carbine.js,test-gun-muzzle-fx.js,test-storm-lance.js,test-cinder-fall.js` → **303/303 全绿**
- 浏览器轻档几何单测：`test-mace-geometry.js` **7/7**（经临时 spec 跑，跑完删除）
- E2E：`tests/mace.spec.mjs` **9/9**；消费方 `pickaxe + sword + weapon-view + weapons` **46/46**（8.6m）
- 负向验证（注入 + 读回见失败，`cp` 副本还原 + sha256 核对，**禁 git checkout**）：

| 注入 | 结果 |
|---|---|
| `cooldown` 写独立字面量 0.5 | 失败：`冷却必须派生自 MACE_SWING_SECONDS：Expected 0.42, got 0.5` |
| `entityRange` → 4 | 失败：`射程 5.5（必须 ≥ …）: Expected 5.5, got 4` |
| `knockbackDistance` → 1.5 | 失败：`击退 1.1（略强于剑 0.9）: Expected 1.1, got 1.5` |
| 摘 `_hold`（不乘） | 失败（2 例）：轴 `(0.025, −0.100, −0.995)` / 法线 `(0.868, −0.491, 0.072)` |
| `MACE_LIFT = 0` | 离线实测 NDC x 2.462、zmax −0.076、视锥内 332/1096（证明抬升必需） |
| `isMace = false`（摘分流） | 失败：抛 `weapon asset mace failed: no url` |
| carbine 分支漏隐 mace | 初版**假绿** → 给判据 2 补「切 KV-9」跳后**失败** |
| else 分支漏隐 mace | 失败：`切剑：战锤必须隐藏` |
| 反射 `hidden` 漏加 mace mesh | 失败：`战锤 mesh 必须在反射 hidden 里` |

## 5. 第二阶段剩余项（2026-12-23 完成）

### 5.1 §6 屏幕实测（已写进 `test-view-bob.js` 的 mace 段，4 条新判据）

实测（fov 73 / 1280×720，静止姿态，真实 mace.png 像素）：

| 指标 | 实测值 | 判据阀 |
|---|---|---|
| 近平面最小余量 | **0.1614** 格（bbox 8 角点口径 **0.0507**） | > 0.01 |
| 贴墙穿模（静止） | **0.1669** 格（同全挥周期） | < 0.3（全程 < 0.5） |
| 视锥内顶点数 | **1040/1096 = 94.9%** | > 85% |
| 可见中轴倾角（像素投影 PCA） | **13.25°** | [3°, 25°] |
| 可见段宽 | **24.54 %W** | [15, 40] %W |

☠️ 负向对照：摘 `_hold` 后倾角 **148.14°** / 宽 **9.77%W** ⇒ 倾角与宽度两条真红。
（判据里的勾点字面量见 `test-view-bob.js`；`MACE_OPAQUE_BITMAP` 内嵌位图避免 `node:fs`
——该文件在浏览器单测页 import 图里，`node:fs` 会让整页白屏，同 `test-enclave-minimap.js` 教训。）

### 5.2 几何类负向验证 #5/#6/#7（均已跑，真红）

| # | 注入 | 失败用例数 |
|---|---|---|
| 5 | `extrudeItemPixels` 跳过 `y=0` 行（少 10 像素）| **3/7 红**（opaquePixels/quadCount/UV首像素）|
| 6 | 翻转 `index` 绕序（`[0,1,2]` → `[0,2,1]`）| **1/7 红**（法线朝外）|
| 7 | 漏翻 UV 的 v 轴（`vTop/vBot` 不取 1−）| **2/7 红**（v 轴判据）|

### 5.3 其他遗留

- 本轮只交付**像素挤出视图 + 玩法/循环/单测/E2E**（第一阶段）。用户实玩验收后若需要
  战锤专属姿态（`HOLD_AXIS` / `HOLD_YAW_DEG` / `HOLD_SPIN_DEG` / LIFT / SINK 手调），
  按 `user-hand-tunes-viewmodel-params-apply-verbatim` 照值落地并重标判据。
- 原版「下落攻击加成（fall damage bonus）」**未做**（用户选「近战重武器」，不含下砸加成）。
- 战锤无 `transform` / `swingPivot` 字段（姿态由 `mace-view.js` 给，catalog 写了没人消费）。
- 未跑 `bench --check`（不碰 mesher / materials / render-world / scheduler / physics 热路径）。
- 未跑 `npm test` 全套（非全局基础设施改动）。
