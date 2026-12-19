# 镐子（手持工具）与手臂挖掘节奏改造 · 设计

- 日期：2026-12-09
- 状态：设计已定（用户 2026-12-09 逐条裁定），待实施
- 素材来源：`~/jaylli/mc/minecraft-assets-1/data/26.1/items/iron_pickaxe.png`（16×16，实测不透明像素 **68**，bbox `x[2,14] y[2,14]`）

---

## 1. 用户诉求（原话拆解）

> 你把 镐子 迁移过来，放在手臂的后面，即手臂按 R 切换的是镐子，再按 R 切换的才是枪。

> 镐子的技能很简单，继承目前手臂的一切能力，可以放置方块，按一下删除可以删除方块。
> 但手臂的能力复制到镐子上之后，把手臂的交互能力做一个变更，手臂可以用单击左键继续放置方块，
> 但删除方块必须按住左键让手臂挥动三次才能删除方块，不再通过点击一次左键让手臂挥动一次就删除方块，
> 这种快捷删除方块的动作移植到镐子上。

拆成五条硬要求：

| # | 要求 | 落点 |
|---|---|---|
| R1 | 镐子作为新的手持档位，插在**手臂之后、枪之前** | `CYCLE_ORDER` = `[arm, pickaxe, pistol, …]` |
| R2 | 镐子继承手臂的**主要行为**：放方块（右键）、删方块（**单击左键**）、touch 实体 | 复用 `digBlock()` 链路 |
| R3 | 手臂删除方块改为**按住左键挥满三次**才删；单击只挥不删 | 新增 `armDig` 状态机 |
| R4 | 手臂其余交互（打实体 / 摸动物 / 拾矿车 / 引爆 TNT / ctrl 类）**保持单击立即生效** | 不动 |
| R5 | 镐子能 touch 实体，含**三个 Boss**；数值继承手臂口径（1 血 / 10 格 / 退 1 格） | 新增 `PICKAXE_HITTABLE_TYPES` |

### 1.2 用户逐条裁定（2026-12-09 `ask_user_question`，三轮）

| 议题 | 裁定 |
|---|---|
| 放置是否改键 | **不变**。放置仍是右键。手臂「单击左键」只是挥手、不删方块 |
| 镐子外观 | **原版像素挤出 3D**（16×16 贴图按不透明像素挤出 1 像素厚） |
| 三次节奏 | **连挥三次 0.3s**（沿用现有单次挥动 0.1s，第三次挥完的瞬间删除） |
| 镐子伤害 | **继承手臂口径**（1 血 / 10 格 / 退 1 格），不是剑的 50/3 |
| 手臂其他动作 | **只有删方块要三次**；打实体 / 摸动物 / ctrl 类仍单击立即生效 |
| 按住连删 | **不连删**。按住左键只挥一次（回一次），松开再按才再挥。镐子同理「点一下删一下」 |
| 拿镐子时的手臂 | **隐藏**，只显镐子（与持枪/持剑同口径） |
| 镐子时序 | **点一下：挥一次即删** |
| **镐子 + ctrl+左键** | **完全无反应**（不删、不 touch、不激活矿车）。ctrl 动作**只保留在手臂上** |
| **镐子的矿车 / TNT** | **继承**（普通左键的拾矿车 / 引爆 TNT，不是 ctrl 动作） |
| **镐子 touch 范围** | 手臂那四类 **+ 飞龙 / 焰魔 / 末影守卫三个 Boss** |

### 1.3 用户第二轮澄清（2026-12-09，本轮新增）

> 手臂目前在文档里的设计是，直接单次挥动手臂不再删除方块（除了ctrl+左键有一些逻辑，
> 以及一些实体被touch的动作），只有按住左键挥动手臂三次才会触发一次方块删除。
> 如果这时按住左键依然没释放，则挥动三次后就停止，不再继续挥动了。

> 然后就是镐子迁移过来后，继承当前手臂的主要行为，即放方块（单击右键），和删除方块，
> 单击左键删除方块。其他的行为还有touch实体（丧尸、动物、士兵、苦力怕等等），
> **ctrl+左键的动作不做迁移，ctrl+左键的动作只保留在手臂上。**

☠️ **与初稿的冲突（已修）**：初稿写的是「镐子**继承手臂的一切能力**（含 ctrl+左键的
激活矿车 / 开关烟花）」。**用户本轮明确否决** —— ctrl 动作不迁移。
初稿的 `primaryDown` 形态（`if (isArm && !mods.ctrl) _armDigBegin else digBlock`）
在镐子档下会**把 ctrl+左键当普通左键执行**（删方块 / touch 实体），
而用户要的是**完全无反应** ⇒ 必须给镐子单开一道 ctrl 早退。

### 1.4 手臂「挥满三次就停」的精确语义

| 输入 | 行为 |
|---|---|
| 单击左键（按下即松开） | 手臂挥一次，**什么都不删** |
| 按住左键 ≥ 0.3s | 手臂连挥三次，第 3 次挥完的瞬间删一格 |
| 删完后**继续按住** | **手臂不再挥动**（动画也停），不删第二格。必须松开再按 |
| 半途松开（< 3 次） | 进度清零，零删除 |
| ctrl+左键 | **立即**走 `digBlock(mods)`（不走三连挥） |
| 命中实体 / 矿车 / TNT | **立即**处理（不走三连挥） |

☠️ **「挥完就停」包含动画**：`armDigAdvance` 在 `completed` 时置 `holding = false`
⇒ 后续帧不再返回 `swingStarted` ⇒ **不再调 `viewArm.swing()`** ⇒ 手臂静止在回位姿态。
不能只停「删除」而让动画继续（那就是按住连挥，用户明确否决）。

---

## 2. 现状与约束（实测读码，不是推测）

### 2.1 切换链路（`player/weapons/weapon-controller.js`）

```js
const CYCLE_ORDER = [ARM, PISTOL, MAG7, MINIGUN, SWORD, CARBINE];   // :24
select(id) { if (id !== WEAPON_IDS.ARM && !WEAPONS[id]) return false; … }  // :132
cycle()    { const next = CYCLE_ORDER[(indexOf(selectedId)+1) % len]; … }  // :151
```

☠️ **`select()` 的合法性判据是「`id === 'arm'` 或 `WEAPONS[id]` 存在」**。
若镐子只加进 `CYCLE_ORDER` 而不进 `WEAPONS`，`select()` 返回 **false**，`Player.selectWeapon()` 早退
⇒ 切不进去、且 `viewArm.setWeapon()` 永不调用。**必须进 catalog**（或改判据，见 §3.2）。

### 2.2 视图模型互斥（`player/player.js` `selectWeapon()` :967-1006）

```js
const isCarbine = !!WEAPONS[id]?.carbine;
if (isCarbine) { await viewWeapon.select(ARM); carbineView?.mount(); }
else { carbineView?.unmount(); await viewWeapon.select(id); }
…
if (this.viewArm) this.viewArm.setWeapon(id);        // :999
if (id !== ARM && !weapon?.melee && !weapon?.carbine) audioManager.play('gun_load', 0.4);
```

`ViewArm.setWeapon(id)`（`render/view-arm.js` :359）：`isArm = id === VIEW_ARM.weaponId`（`'arm'`）
⇒ 显示手臂 + 重播「举起」；其余隐藏。

**结论**：镐子必须让 `viewArm.setWeapon('pickaxe')` 走「隐藏手臂」分支（新模型由另一个渲染器挂），
同时**不得**让 `viewWeapon.select('pickaxe')` 去加载不存在的 GLB（那会像 KV-9 那样报错）——
照 KV-9 的分流手法处理（`viewWeapon.select(ARM)` 摸掉旧节点）。

### 2.3 手臂左键的完整分流（`player/player.js` `digBlock()` :1265 起）

**入口** `primaryDown(mods)` :1116 —— 鼠标 `onMouseDown` 与 Pad「挖」按钮**共用这一条**（2026-12-04 口径，不得拆）。

`digBlock(mods)` 的顺序（**每一处早退都载荷性**）：

```
1. viewArm.swing()                       ← 最前，「试图挖就挥手」
2. ctrl/矿车分支（activate / pickUp → return）
3. 摸小动物（!ctrl；命中 → return）
4. 打实体 ARM_HITTABLE_TYPES（!ctrl；命中 → return）
5. ctrl+烟花方块切换（→ return）
6. tnt → igniteTnt（→ return）
7. registry.isIndestructible → return
8. recordRemovedBlock → editor.setBlock → delete 音 → blockDigFx.spawnDigBurst
```

⇒ **R3 的「三次才删」只能包住第 7~8 步**（真删），第 1~6 步必须**保持单击立即生效**（R4）。
但第 1 步的 `swing()` 现在**无条件在最前**，改成三连挥后第 1 步要拆开（见 §4.2）。

### 2.4 现有测试与判据的冲突面（**必须同步更新，不是放宽**）

| 位置 | 现状断言 | 改动后 |
|---|---|---|
| `src/tests/test-weapons.js:279-284` | `cycle()` 六跳 → 回 `arm` | 中间插入 `pickaxe`，**七跳** |
| `src/tests/test-pad-controls.js:264` | `primaryDown({})` 徒手 ⇒ 方块立即变 0 | 改为**按住三连挥**后才变 0（另加一条「单击只挥不删」） |
| `src/tests/test-view-bob.js:445` | `arm.setWeapon('pistol')` → 手臂隐藏 | 追加 `arm.setWeapon('pickaxe')` → 手臂隐藏 |
| `tests/dig-debris.spec.mjs` / `audio-fx.spec.mjs` / `m3-2-orientation` / `tnt.spec` / `playground.spec` / `passive-mobs.spec` / `minecarts.spec` | 直接调 `player.digBlock({})` 期望立即删 | **直接调 `digBlock` 是 API 路径**——本设计保留 `digBlock(mods)` 为「立即删」的**内部原语**（见 §4.3），故这些 spec **逐字不变** |
| `tests/weapons-performance.spec.mjs:69` | minigun drawCalls ≤ 徒手 +2 | 徒手基线不变；镐子档另测（同口径） |

☠️ **决策**：`digBlock(mods)` **保持「立即删」语义不变**，三连挥门控加在**新的** `primaryDown` 分支里。
理由：19 处 spec / 单测直接调 `digBlock()`，改它的语义要连带改 19 个文件；
而玩家真实入口是 `primaryDown()`（鼠标 + Pad 共用）。把门控放在入口 ⇒ 玩家路径真受限、API 路径零回归。

### 2.5 门禁（实测确认）

- `tools/check-architecture.mjs`：只禁 mc-lite 类名与 `Raycaster`/`intersectObjects`；`player/` 不参与分层方向检查；
  `src/**` 禁站点根绝对路径（`'/assets/` 等）⇒ 镐子贴图必须走 `resourceUrl()`。
- `tools/check-data.mjs`：`src/tests/test-*.js` 必须全在 `src/tests/index.html` 注册；
  `tests/*.spec.mjs`（非 `tmp-`）必须全部归档进 `tools/test-tiers.mjs` 的某一档 ⇒ **新 spec 必归档**。
- `tools/validate-weapon-assets.mjs`：只校验 `MANIFEST` 里的三件 GLB ⇒ 镐子不进这个 manifest。
- 镐子贴图是**源素材直接入库**（不是烘焙产物）⇒ **无指纹环节**（同剑的 `sword.json/png` 口径）。
  ⚠️ `assets/textures/` 被递归扫描（AGENTS.md）⇒ 贴图**不得**放那儿，放 `assets/models/weapons/pickaxe/`。

---

## 3. 方案取舍

### 3.1 镐子怎么进 catalog（三条路）

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A（选定）** | `WEAPON_IDS.PICKAXE` + `WEAPONS[pickaxe]` 条目，带 `tool: true` 标记；controller 据 `tool` 走「手臂同款交互」 | 复用 `select()` 现有合法性判据，零改判据；`CYCLE_ORDER` 插一项即可 |
| B | 只加 `CYCLE_ORDER` + 放宽 `select()` 判据 | 判据变成「`WEAPONS[id]` 或 `id === 'arm'` 或 `id === 'pickaxe'`」——第二份白名单，红线 1 |
| C | 镐子作为 `arm` 的子状态（`selectedId` 仍是 `arm` + 一个 `armTool` 标志） | R 键循环与 `debugState().selectedId` 都不是它的真实来源 ⇒ 「切换成功」类判据全部恒真 |

**选 A**。`tool: true` 是分流判据（同 `melee` / `carbine` / `stormLance` 的既有手法）。

### 3.2 镐子的交互走哪条路

| 方案 | 取舍 |
|---|---|
| **A（选定）**：镐子左键 = `digBlock(mods)`（与手臂同一条链路，只是不经三连挥门控） | 「继承手臂主要行为」逐字成立：放方块 / 删方块 / 拾矿车 / 引爆 TNT / 摸动物 / 碎片 / 音效**全部自动继承**，无第二份分流 |
| B：镐子走 `weaponController._tryFire()` 另写一条工具分支 | 要重写一遍矿车/摸/打/引爆分流 ⇒ 必然与 `digBlock` 漂移（M7 巢穴踩过同型） |

**选 A**。`primaryDown` 的判据从 `selectedId === ARM` 改为
**「`ARM` 或 `WEAPONS[id].tool`」**，命中即调 `digBlock(mods)`；否则走 `weaponController.pointerDown(aim)`。

### 3.2b 镐子的三处**刻意不继承**（用户 2026-12-09 第二轮裁定）

| # | 不继承的 | 理由 | 实现点 |
|---|---|---|---|
| 1 | **ctrl+左键的全部动作**（激活矿车 / 后退 / 开关烟花） | 用户：「ctrl+左键的动作不做迁移，只保留在手臂上」 | `primaryDown` 里镐子档遇 `mods.ctrl` **直接 return**（完全无反应） |
| 2 | **三连挥** | 镐子是「点一下删一下」 | 镐子不走 `_armDigBegin` |
| 3 | **手臂的 touch 类型清单**（`ARM_HITTABLE_TYPES` 只三类） | 用户：「等等」包括三个 Boss | 新增 `PICKAXE_HITTABLE_TYPES`（见 §4.8b） |

☠️☠️ **第 1 条是初稿的功能回退点**：初稿的 `primaryDown` 形态是
`if (isArm && !mods.ctrl) this._armDigBegin(mods); else this.digBlock(mods);`
⇒ **镐子档 + ctrl 会落进 `else` 分支当普通左键执行**（删方块 / touch 实体），
而用户要的是**完全无反应**。必须给镐子单开一道早退。

⚠️ **第 1 条的连带影响**：`digBlock()` 里的 ctrl 分支（矿车 activate / 烟花 toggle）
在镐子档**永不被触发**（早退在 `digBlock` 之前）⇒ 不需要改 `digBlock` 本身。
⚠️ **但 TNT 引爆不是 ctrl 动作**（普通左键命中 TNT 即引爆，`player.js:1391`）
⇒ 用户裁定「继承」⇒ 镐子对准 TNT 仍会引爆。**不得**把它归进「不迁移」。

### 3.2c 镐子 touch Boss 的两个现成条件（实测已具备）

| 条件 | 实测 |
|---|---|
| `Game.damageEntity()` 已支持三个 Boss | `dragon` / `ignis` / `guardian` 三条分支都在（`game.js:4204-4225`），契约同形状（红闪 + 死亡 despawn） |
| `Game.knockbackEntity()` 已支持三个 Boss | `ignis` / `dragon` / `guardian` 三条都在（`game.js:4052-4060`），守卫那条注释明说「与焰魔同口径：挨了一剑没死就往后退一小步」 |

⇒ **不需要新写 Boss 伤害/击退代码**，只需加一份类型清单 + 放行装配层那道硬门。

☠️ **射程可行性**：`ARM_PUNCH.range = 10` 格；焰魔 `hitRange = 6.5`（`ignis-config.js:139`）、
站定环 4.25~5.0 格 ⇒ **10 格内打得到**（与剑的 3 格相比宽裕得多）。
⚠️ **改 `range` 前先核对三个 Boss 的站位**（同剑 catalog 那条提醒）。

### 3.3 三连挥的门控放哪

| 方案 | 取舍 |
|---|---|
| **A（选定）**：新增 `Player._armDig` 纯状态机（three-free，可 Node 单测），由 `primaryDown` 启动、`update(dt)` 推进、`primaryUp` 清零 | 玩家真实入口受限；`digBlock()` API 逐字不变（19 处 spec 零回归）；节奏可单测 |
| B：改 `digBlock()` 内部加计数 | 19 处 spec 全部要改；且 `digBlock` 无 `dt`，节奏只能靠时间戳，测试不可控 |
| C：放在 `ViewArm` 里（渲染层） | 玩法状态进渲染层；`ViewArm` 在 fixture 里常为 null ⇒ 静默失效 |

**选 A**。

### 3.4 镐子模型：三条路

| 方案 | 取舍 |
|---|---|
| **A（选定）** 原版像素挤出：读 16×16 PNG，**每个不透明像素挤出成一个 1×1×1 像素的盒**，只生成可见面，合并成 1 个 Mesh | 原版 MC 手持物的真实做法；68 个像素 ⇒ 约 68×(4~6) 面，1 个 draw call |
| B | 逐像素建独立 Mesh | 68 个 draw call（`weapons-performance` 的 +2 门直接红） |
| C | 贴图贴在 quad 上 | 用户已否决（转动时看得出是纸片） |

**选 A**。挤出几何必须是**纯函数 + three-free**（`render/pickaxe-geometry.js`），
这样 Node 侧可对账（红线 8 同构口径）；three 装配在 `render/pickaxe-view.js`。

---

## 4. 实现设计

### 4.1 素材入库

```
assets/models/weapons/pickaxe/pickaxe.png    ← 源素材原样复制（16×16，68 不透明像素）
```

- 复制自 `~/jaylli/mc/minecraft-assets-1/data/26.1/items/iron_pickaxe.png`，**不改一个字节**。
- 不进 `assets/textures/`（那里被 atlas 递归扫描）。
- 无 JSON 指纹（非烘焙产物，同剑口径）。
- 运行时经 `resourceUrl('assets/models/weapons/pickaxe/pickaxe.png')` 加载。

### 4.2 新文件

| 文件 | 职责 | three-free |
|---|---|---|
| `src/player/weapons/arm-dig.js` | 三连挥状态机：`ARM_DIG_SWINGS = 3`、`ARM_DIG_SWING_SECONDS`（派生自 `ARM_SWING_DURATION`）、`createArmDig()` | ✅ |
| `src/render/pickaxe-geometry.js` | 纯函数：PNG RGBA 像素 → 挤出网格的 position / uv / index / normal 数组 + 包围盒 | ✅ |
| `src/render/pickaxe-view.js` | three 装配：加载贴图、建 Mesh、挂 camera、挥动姿态、dispose | ❌ |
| `src/tests/test-arm-dig.js` | 三连挥状态机纯逻辑单测（Node 白名单） | ✅ |
| `src/tests/test-pickaxe-geometry.js` | 挤出几何单测（Node 白名单，读真实 PNG） | ✅ |
| `tests/pickaxe.spec.mjs` | 真游戏页：切换落位 / 单击删 / 继承手臂各能力 / 手臂三连挥 / 视图模型互斥 | — |

### 4.3 `arm-dig.js`（three-free 状态机）

```js
import { ARM_SWING_DURATION } from '../../render/view-arm-data.js';

/** 手臂删除方块需要的连续挥动次数（用户 2026-12-09 裁定 3） */
export const ARM_DIG_SWINGS = 3;
/** 单次挥动时长 —— **派生自 view-arm-data.js**，不写第二份 0.1（红线 1） */
export const ARM_DIG_SWING_SECONDS = ARM_SWING_DURATION;

export function createArmDig() {
  return {
    holding: false,     // 左键是否按着
    swingsDone: 0,      // 本轮已完成的挥动数（0..ARM_DIG_SWINGS）
    elapsed: 0,         // 本轮已过秒数
  };
}

/** 启动一轮（primaryDown 时调） */
export function armDigStart(s) { s.holding = true; s.swingsDone = 0; s.elapsed = 0; }

/**
 * 每帧推进。返回本帧**新完成的挥动次数**（0 或 1）与「本轮是否已满」。
 * @returns {{swingStarted: boolean, completed: boolean}}
 */
export function armDigAdvance(s, dt) { … }

/** 松开/切走时清零（primaryUp / 切武器 / 模态 / dispose） */
export function armDigReset(s) { s.holding = false; s.swingsDone = 0; s.elapsed = 0; }
```

**语义（用户裁定）**：

- `primaryDown` 手臂态 ⇒ `armDigStart()`。**单击（按下后立刻松开）** ⇒ `armDigReset()`，
  挥动动画已经播过（见下），但 `swingsDone` 归零 ⇒ **什么都不删**（R3「单击只挥不删」）。
- 按住 ⇒ `update(dt)` 每帧 `armDigAdvance`，每满 `ARM_DIG_SWING_SECONDS` 记一次挥动；
  满 `ARM_DIG_SWINGS` 次 ⇒ **该帧调 `digBlock(mods)`**（立即删）⇒ 随后 `armDigReset()`，
  **且 `holding` 置 false**（不连删：按住不放不会开第二轮，必须松开再按）。
- ☠️ **`holding` 置 false 而不是 `armDigReset()` 后仍 holding**：这是「按住只回一次」的实现点，
  若保留 holding 就变成按住连删（用户明确否决）。
- ⚠️ **挥动动画由 `_armDig.swing()` 触发，不复用 `digBlock()` 开头那次**：
  `digBlock()` 里的 `viewArm.swing()` 仍然存在（API 路径 / 镐子路径靠它），
  手臂三连挥的**前两次**挥动由 `armDigAdvance` 回调触发、**第三次**由 `digBlock()` 自己触发。
  ⚠️ 但 `digBlock()` 开头那次 `swing()` 会让**已经挥到第 2 次**的手臂**从 0 重播**
  ⇒ 必须让第 3 次挥动**与前两次视觉上连成一气**：方案 = 第 3 次挥动的动画由 `digBlock()` 触发
  （它就是「这一挥真的挖掉了」），前两次由状态机触发。三次都是 `viewArm.swing()`，视觉一致。
  **判据**：手臂 `swingProgress` 在按住期间出现 **3 次归零再起**，且删除发生在第 3 次起点。
- **mods 快照**：`primaryDown({ctrl, shift})` 的修饰键必须**存下来**，
  0.3s 后那一帧用存下的快照调 `digBlock(mods)`。☠️ 若在 `update` 里重新读 `e.ctrlKey`
  —— 0.3s 内玩家可能已松开 ctrl ⇒ 语义漂移；且 `update` 没有事件对象可读。
  ⚠️ **ctrl+左键不做三连挥**（用户裁定「ctrl 类保持立即生效」）⇒ `mods.ctrl` 时**立即**走 `digBlock(mods)`，
  不启动状态机。

### 4.4 `primaryDown` / `primaryUp` 的新形态

☠️☠️ **审阅更正（2026-12-09）：初稿的 `primaryDown` 会把「打实体 / 摸动物 / 引爆 TNT / 切烟花」
全部变成三连挥 —— 违反用户裁定 R4「只有删方块要三次」。**
根因：这五个分支全在 `digBlock()` **内部**，而初稿把整个 `digBlock` 推到 0.3s 之后。

**修法 = 拆 `digBlock` 为两半（不复制逻辑，红线 1）**：

```js
digBlock(mods)  =  viewArm.swing() + pickaxeView.swing()
                 +  if (_digInteract(mods)) return;      // 矿车/摸/打/烟花/TNT
                 +  _digRemove();                          // 真删一格
```

手臂路径：`_armDigBegin(mods)` **先同步跑一遗 `_digInteract(mods)`**
（命中即 `return`，立即生效）⇒ 未命中才启动三连挥；
0.3s 后 `completed` 时调**全链路** `digBlock(this._armDigMods)`（重跑交互判定，
因为 0.3s 内矿车/实体位置可能已变）。

```js
primaryDown(mods = {}) {
  if (this.audioManager) void this.audioManager.unlock();
  const id = this.weaponController.debugState().selectedId;
  const isArm = id === WEAPON_IDS.ARM;
  const isTool = !!WEAPONS[id]?.tool;
  if (isTool) {
    // ☠️☠️ 镐子：**ctrl+左键完全无反应**（用户 2026-12-09：ctrl 动作只保留在手臂上）。
    // 早退必须在 digBlock 之前 —— digBlock 里的 ctrl 分支（矿车 activate / 烟花 toggle）
    // 若被走到就是「迁移了 ctrl 动作」，正是用户否决的。
    // ⚠️ TNT 引爆**不是** ctrl 动作（普通左键命中即引爆）⇒ 镐子照常继承。
    if (mods.ctrl) return;
    this.digBlock(mods);
  } else if (isArm) {
    // ☠️ ctrl+左键**不走三连挥**（TNT / 矿车 / 烟花保持单击立即生效）
    if (!mods.ctrl) this._armDigBegin(mods);
    else this.digBlock(mods);
  } else this.weaponController.pointerDown(this._buildAim());
}

_armDigBegin(mods) {
  if (this.viewArm) this.viewArm.swing();
  if (this._digInteract(mods)) return;   // ☠️ 没有这行 = 打丧尸也要按住三下
  this._armDigMods = mods;
  armDigStart(this._armDig);
}
```

⚠️ **`primaryUp` 里的 `pointerUp` 保持不动**（剑的 Storm Lance 蓄力靠它）——
只是手臂态下它本来也无副作用（`triggerHeld` 已是 false）。

☠️ **切武器 / 模态 / dispose 必须 `armDigReset()`**，否则「按住挥了两次 → 按 R 切枪 → 切回手臂」
会在下次 `primaryDown` 之前残留 `swingsDone`（形态：切回来后单击就删）。
`selectWeapon()` 里加一次 `armDigReset()`。

☠️☠️ **模态（面板/背包）期间必须清零**（2026-12-09 第二轮补充）：
面板打开时主循环跳过 `player.update` ⇒ `_armDigUpdate` 不跑 ⇒ `holding` 冻结在 true。
若玩家「按住左键 → 按 Z 开背包 → 松开左键 → 关背包」，`primaryUp` 因模态守卫可能收不到
⇒ **松开没有清零**。形态：关背包后手臂仍处于 holding 状态，再按一下只补 1 次就删。
⇒ 在 `Player` 的模态门（`_isModal()` 已有）与 `dispose()` 里都调 `armDigReset()`。

### 4.5 `ViewArm` 与镐子视图的互斥

**判据**：`ViewArm.setWeapon(id)` 的 `isArm` 保持 `id === 'arm'` 不变 ⇒ 拿镐子时手臂**自动隐藏**
（用户裁定「只显镐子」）。`test-view-bob.js:445` 那条用例追加 `setWeapon('pickaxe') → 隐藏`。

**镐子视图** `PickaxeView`（`render/pickaxe-view.js`）：

- 单个 Mesh 挂 camera（与 `ViewArm` 同口径，**只增 1 个 draw call**）。
- `setWeapon(id)`：`id === 'pickaxe'` 时显示 + 重播「举起」；其余隐藏。
- `swing()` / `update(dt, bobState)` / `dispose()` 与 `ViewArm` 同签名。
- 姿态：复用 `armPoseMatrix()` 的变换链（镐子作为「手臂的延伸」握在手里）——
  ⚠️ **不新标定一套姿态**。镐子网格的**握点**（柄的末端像素）先归一化到与手臂盒手端同位置，
  再走同一条链 ⇒ 挥动/步态/视图缩放全部自动继承（`ARM_VIEW_SCALE = 0.35` 也一并适用）。
  ⚠️ **视图缩放必须一并适用**：镐子最长端比手臂长（16 像素 vs 12 像素），
  若不缩放则贴墙穿模比手臂更严重。缩放后屏幕逐像素不变（已验证的恒等式），
  故**不需要**重跑近平面扫描——除非改了链本身。
- `Game._updateReflection` 的 `hidden` 数组追加 `this.pickaxeView?.mesh`
  （否则水里会出现一把巨大的镐子——同手臂那条注释）。
- `Player.dispose()` 追加 `this.pickaxeView?.dispose()`。

**`selectWeapon()` 的分流**（照 KV-9 手法）：

```js
const weapon = WEAPONS[id];
const isTool = !!weapon?.tool;
if (isTool) {
  if (this.viewWeapon) await this.viewWeapon.select(WEAPON_IDS.ARM);  // 摸掉旧枪/剑节点
  this.pickaxeView?.setWeapon(id);
} else if (weapon?.carbine) { … 既有 … } else { this.pickaxeView?.setWeapon(ARM); … 既有 … }
```

⚠️ **`viewWeapon.select('pickaxe')` 绝不能调**：`WEAPON_ASSET_URLS` 没有 `pickaxe`
⇒ `WeaponModelLoader.load()` 抛 `weapon asset pickaxe failed: no url`（同 KV-9 注释记的坑）。
⚠️ **切到任何非镐子档位时必须 `pickaxeView.setWeapon(ARM)` 隐藏它**，否则「拿镐子 → 切枪」镐子还挂在画面上
（KV-9 已记的「只 unmount 不 mount / 只 mount 不 unmount」双坑）。

### 4.6 `pickaxe-geometry.js`（three-free 纯函数）

```js
/**
 * @param {{width:number, height:number, data:Uint8Array}} rgba PNG 像素（每像素 4 字节）
 * @param {{thickness?: number}} [opts] 挤出厚度（像素），缺省 1
 * @returns {{position:number[], normal:number[], uv:number[], index:number[], bbox:{min:number[],max:number[]},
 *            opaquePixels:number, quadCount:number}}
 */
export function extrudeItemPixels(rgba, opts = {})
```

规则：

- **不透明判据**：`alpha > 127`（与 `view-arm.js` 的 `alphaTest: 0.5` 同口径）。
- 每个不透明像素 `(x, y)` 产生一个盒，范围 `x..x+1` / `y..y+1` / `z ∈ [-t/2, +t/2]`（像素单位）。
- **只生成可见面**：与相邻不透明像素共享的侧面**不生成**；正反两面恒生成。
  ⇒ `quadCount` = 2 × 68 + 边界侧面数（实测待填，判据钉住）。
- UV：正反两面取该像素的整格 `[x/W, 1-(y+1)/H, (x+1)/W, 1-y/H]`（three `flipY=true` 口径，
  ⚠️ **v 轴必须翻**——同手臂皮肤那条「袖口跑到手上」的陷阱）；侧面取该像素同一个 texel
  （单像素厚度，侧面取整格会拉出条纹）。
- **不生成颜色属性**（贴图自带色），**不烘焙面间亮度**（v1：本轮不做，等 Tier 4 像素实测后决定）。
- ☠️ **绕序由 `index` 显式给**，不依赖 three 的 `BoxGeometry`（这里不是盒，是任意形状）。
  ⚠️ 曾手写绕序实测 6 面里 4 面法线朝内（`blockbench-geometry.js` 文件头已记）
  ⇒ **必须配一条「所有三角形法线朝外」的判据**（见 §5）。
- **归一化**：返回的 `bbox` 供 `PickaxeView` 把网格平移/缩放到「握点对齐手臂手端、长度与手臂同量级」。
  ☠️ **`1/maxDim` 必须由 `PickaxeView` 显式施加**（KV-9 与手枪枪口锚点已两次踩过
  「漏算 `1/maxDim` ⇒ 得屏幕外的假坐标」）。

### 4.7 镐子的挥动与放置

- **放置方块**（右键 → `placeBlock()`）：现状 `placeBlock()` 末尾 `this.viewArm.swing()`（:1592）。
  拿镐子时手臂已隐藏 ⇒ **追加 `this.pickaxeView?.swing()`**（两者都调，各自判断可见性）。
  ⚠️ `ViewArm.swing()` 与 `PickaxeView.swing()` 都无副作用地重播自己（隐藏时不渲染），故**两个都调**即可。
- **删除方块**：镐子单击 → `digBlock(mods)` → 开头 `viewArm.swing()`（隐藏态无效）
  ⇒ 同样在 `digBlock()` 开头追加 `this.pickaxeView?.swing()`。
  ⚠️ **`digBlock()` 开头**（不是 `editor.setBlock` 旁边）——v1.49 的教训：
  放在 `setBlock` 旁会被上面 6 个早退分支吞掉。

### 4.8 `WEAPONS[pickaxe]` 条目

```js
[WEAPON_IDS.PICKAXE]: {
  id: 'pickaxe', model: 'pickaxe',
  /** 走手臂同款交互（digBlock 全链路），不是 hitscan */
  tool: true,
  /** 无 cooldown / recoil / tracer / muzzleOffset / automatic / scan / melee —— 都不是它的语义 */
  entityDamage: ARM_PUNCH.damage,          // 派生，红线 1（不写第二份 1）
  entityRange: ARM_PUNCH.range,            // 派生
},
```

☠️ **不得加 `melee: true`**：那会让 `usesGunPassThrough()` 返回 false（无害），
但更危险的是 `view-weapon.js` 的近战分支会拿它去 `modelLoader.load('pickaxe')`。
☠️ **不得加 `carbine: true`**：会走弹匣门。
☠️ **不得加 `automatic`**：`controller.update()` 的 `!weapon.automatic` 早退会跳过连发——
  但镐子根本不进 `pointerDown`（§4.4），这个字段对它无意义，写了只会误导后来人。

☠️☠️ **catalog 是 three-free 的**（`weapon-catalog.js` 文件头「无 three、无 DOM」）
⇒ 实测 `entity-types.js` 只 import `voxel/constants.js`（three-free 纯常量），
`player.js` 已在 import 它 ⇒ 依赖方向合法（`player/` 内部）。
**本轮在 catalog 里写 `import { ARM_PUNCH } from '../../entities/entity-types.js'`**。

### 4.8b `PICKAXE_HITTABLE_TYPES`（新增清单，2026-12-09 第二轮裁定）

用户：「镐子……其他的行为还有touch实体（丧尸、动物、士兵、苦力怕等等）」，
追问后裁定「**再加上三个 Boss**」。

**与 `ARM_HITTABLE_TYPES` 的关系**：同样是**独立清单**，不是它的超集声明式派生
（红线 1 精神：两件不同的事各自持有权威）：

```js
// src/entities/entity-types.js
/**
 * 「镐子能 touch 到哪些实体类型」的**唯一权威**（2026-12-09 用户第二轮裁定）。
 *
 * ## 与 `ARM_HITTABLE_TYPES` / `WEAPON_HITTABLE_TYPES` 的关系
 * 三张表答三个不同的问题：
 *   · `WEAPON_HITTABLE_TYPES` —— 哪些类型**可以被武器/炮塔/TNT 击中**；
 *   · `ARM_HITTABLE_TYPES` —— **徒手左键**打得到谁（丧尸/苦力怕/士兵，刻意不含 Boss）；
 *   · 本表 —— **镐子左键** touch 得到谁（手臂那三类 + 飞龙/焰魔/末影守卫）。
 *
 * ☠️ **不得写成 `[...ARM_HITTABLE_TYPES, 'dragon', 'ignis', 'guardian']`**：
 * 那样会把「手臂能打谁」与「镐子能打谁」绑成一份，改一处两处都变
 * —— 而用户对两者的裁定是分开的（手臂不打 Boss、镐子打）。
 * 写成字面量数组，与另两张表并列。
 *
 * ☠️ **`passive` 刻意不在本表**（同 `ARM_HITTABLE_TYPES` 的理由）：命中它是**摸**
 * （推 1 格、不扣血、不逃跑），不是打；混进同一张表必然要写「如果是 passive 就跳过伤害」。
 */
export const PICKAXE_HITTABLE_TYPES = Object.freeze([
  'zombie', 'creeper', 'soldier', 'dragon', 'ignis', 'guardian',
]);
```

**三处接线**（缺任一处都是静默失效）：

| # | 位置 | 改什么 |
|---|---|---|
| 1 | `Player._raycastArmPunch()`（`player.js:1291`） | predicate 改成**按当前武器取表**：手臂读 `ARM_HITTABLE_TYPES`，镐子读 `PICKAXE_HITTABLE_TYPES` |
| 2 | `Game.punchEntity()`（`game.js:4181`） | 那道硬门 `if (!entity \|\| !ARM_HITTABLE_TYPES.includes(entity.type)) return false;` 必须放行镐子的表 |
| 3 | `Player._digInteract()` 里摸/打择优 | 不变（`passive` 不在两张表里，择优逻辑与表无关） |

☠️☠️ **第 2 处是静默失效点**：`punchEntity` 的注释明说「装配层入口不能假定调用方
（Player 射线）已经过滤过 —— 未来任何新调用点直接传 id 就能打到 Boss / 小动物」。
⇒ 若只改第 1 处（射线放行 Boss），`punchEntity` 仍会 `return false`
⇒ **射线命中了、伤害没扣、无声无息**。判据必须钉「Boss 血量真的 −1」而不是「射线命中」。

⚠️ **`Game.punchEntity` 需要知道「当前是手臂还是镐子」**：它是 `onPunchEntity: (id) => this.punchEntity(id)`
的回调（`game.js:1506`），而 `Game` 能读 `this.player.weaponController.selectedId`
⇒ 两种做法：
  · **A（推荐）**：`punchEntity(id, hittableTypes)` 加第二个参数，`Player` 传当前表；
    `game.js:1506` 的回调改成 `(id) => this.punchEntity(id, this.player.currentTouchTypes())`。
  · B：`Game` 自己读 `selectedId` 判表 —— 把「当前武器」的知识散到装配层，不好。
  ⚠️ **选 A**：但 `punchEntity` 的现有 4 个调用点（`game.js:1506` + 单测/spec）要核对：
  实测 `grep punchEntity src/ tests/` = `game.js:1506`（Player 注入）+ `game.js:4177`（定义）
  + `src/tests/test-arm-punch.js` 多处 ⇒ **单测直接调 `punchEntity(id)` 的要补第二个参数或给缺省**。
  缺省值取 `ARM_HITTABLE_TYPES`（不传 = 手臂口径，逐位不变）。

⚠️ **Boss 受击音**：`damageEntity` 里三个 Boss 分支各自播 `BOSS_HIT_SOUND`（`game.js:4211-4224`），
而 `punchEntity` 统一播 `ARM_HIT_SOUND`（`touch.mp3`）。
⇒ 镐子打 Boss 会响 **两声**（BOSS_HIT_SOUND + touch.mp3）。
**用户未裁定** —— 实施时按 `punchEntity` 的 `muteHitSound` 手法静音 Boss 分支
（与 soldier 那条同口径），并在验收报告里记为「实施方判断」。

### 4.9 循环顺序与文案

```js
const CYCLE_ORDER = [ARM, PICKAXE, PISTOL, MAG7, MINIGUN, SWORD, CARBINE];
```

`src/ui/settings-panel.js` 的 `ABOUT_HOWTO_LINES`（:111）更新两行：

- `'左键：挖方块 / 开枪 | 右键：放方块'`
  → `'左键：徒手按住三下挖方块 / 持镐点一下挖 / 开枪 | 右键：放方块'`
- `'R：换武器 | 持剑长按 2 秒放闪电、3 秒放燃烧岩石'` 保持（R 仍是换武器）

`settings-panel.js:104` 注释里的「六件武器」→ **七件**。

### 4.10 刻意不做

- 不做镐子的**材质耐久 / 挖掘速度分级**（本仓无物品损耗系统）。
- 不做镐子的**专属音效**（复用 `delete` / `put` / `player_swing` / `touch.mp3`——**零新增素材**）。
- 不做镐子的**面间明暗**（v1；等 Tier 4 实测后决定是否照手臂补灰阶顶点色）。
- 不改**放置键位**（仍是右键）。
- 不改手臂的**打实体 / 摸动物 / ctrl 类**节奏（R4）。
- 不改 `digBlock()` 的语义（19 处消费方零回归）。
- 不新增烘焙产物（贴图是源素材原样入库，无指纹）。
- 不改任何既有 `pointerLockElement` 守卫。
- **不把 ctrl 动作迁到镐子**（激活矿车 / 后退 / 开关烟花）—— 用户 2026-12-09 明确否决。
- **不改手臂的 touch 范围**（手臂仍不打 Boss）—— 镐子打 Boss 是独立清单。

---

## 5. 判据（怎么证明它真的能用）

### 5.1 纯逻辑（Node 白名单）

| 文件 | 判据 | 为什么这样选 |
|---|---|---|
| `test-arm-dig.js`（**Node 白名单**） | 单击（`start` 后立刻 `reset`）⇒ 零完成、零删除；按住 0.1s ⇒ 1 次、0.2s ⇒ 2 次、**0.3s ⇒ 3 次且 `completed`**；`completed` 后 `holding === false`（不连删）；`ARM_DIG_SWING_SECONDS === ARM_SWING_DURATION`（派生不复制）；粗步长 `dt=0.3` 一步到位与细步长三步结果一致（帧率无关） | 「删没删」若不钉 `completed` 就是恒真；「不连删」若不钉 `holding` 就会退化成按住连挖 |
| `test-pickaxe-geometry.js`（**浏览器档，不进 Node 白名单**） | 真实 `pickaxe.png` ⇒ `opaquePixels === 68`、`bbox` 落在 `x[2,14] y[2,14]`；**每个三角形的法线朝外**（绕序判据）；`quadCount === 2*68 + 边界侧面数`；UV 全部落在 `[0,1]`；厚度方向跨度 = `thickness` | 绕序错是静默的（模型能看见，只是背面剔除下现形）；像素数错说明 PNG 读错通道 |

☠️ **审阅更正（2026-12-09）**：初稿把 `test-pickaxe-geometry.js` 也放进 Node 白名单 ——
**做不到**。`tools/unit-node-shim.mjs` 刻意不加 DOM / Canvas / `createImageBitmap` 垫片，
而读 PNG 像素的既有先例 `test-ignis-bake.js:276-282` 用的正是那三个；
`src/tests/**` 里零 `node:fs` / `pngjs` 的 import 先例。
⇒ 它留浏览器档，由 `tests/unit-fast.spec.mjs` 覆盖。
| `test-weapons.js` | `cycle()` **七跳**回 `arm`，第 2 跳是 `pickaxe`；`select('pickaxe')` 返回 true；`WEAPONS.pickaxe.entityDamage === ARM_PUNCH.damage`（派生）；`WEAPONS.pickaxe` 无 `melee` / `carbine` / `automatic` | 循环顺序错 = 用户按 R 得到错误顺序（肉眼可见但 API 判据抓不到） |

### 5.2 浏览器单测

| 文件 | 判据 |
|---|---|
| `test-view-bob.js` | 追加：`arm.setWeapon('pickaxe')` → 手臂 `visible === false` |
| `test-pad-controls.js` | 追加：`primaryDown({})` 手臂态**单击** ⇒ 方块**仍在**；按住并推进 `_armDigUpdate(dt)` 累计 0.3s ⇒ 方块变 0；`primaryDown({ctrl:true})` 手臂 ⇒ 立即；**镐子 + ctrl ⇒ 完全无反应**（方块仍在、未 touch）；镐子单击 ⇒ 立即删 |
| `test-arm-punch.js` | **既有 4 处断言要按新事实更新**（不是放宽）：`ARM_HITTABLE_TYPES` 仍钉三类；新增 `PICKAXE_HITTABLE_TYPES` 钉七类；`Game.punchEntity` 拒收非**当前表**的类型 |

⚠️ **驱动方式**（审阅更正）：单测调 `player._armDigUpdate(dt)` 而**不是** `player.update(dt)`
—— 后者会跑 30 步真实物理（玩家下坠/走动），`aimFrom()` 的朝向虽写进 `yaw/pitch` 不会丢，
但 `this.target` 每帧重算，视线可能因位移离开目标格。`_armDigUpdate` 与 `primaryDown`
走的是**同一个方法**，不是绕过路径。

⚠️ **“按住不连删”那条的夹具风险**：第二块 stone 的位置必须先实测确认视线真的能打到
（AGENTS.md：“断言前先在真实数据上跑一次打印实际值”）—— 否则判据恒真。

### 5.3 真游戏页 E2E（`tests/pickaxe.spec.mjs`）

☠️ **必须走玩家真实入口**（M7 教训：只调 API 的用例全绿而玩家路径零覆盖）：
经 `window.__MC_GAME__` 调 `player.primaryDown/primaryUp`（与鼠标、Pad 同一条），
**不得**直调 `digBlock()` 验三连挥（那是 API 路径，恒立即删）。

| # | 判据 |
|---|---|
| 1 | R 键循环：`arm → pickaxe → pistol → … → arm`（经 `cycleWeapon()` 逐跳读 `debugState().selectedId`） |
| 2 | 拿镐子：手臂 `visible === false`、镐子 `visible === true`；切到手枪后镐子 `visible === false`（**双向互斥**） |
| 3 | 镐子单击 ⇒ 命中的方块变 0 **且** 镐子 `swingProgress` 归零再起（挥了一次） |
| 4 | 镐子右键 ⇒ 方块 +1 且镐子挥一次 |
| 5 | 镐子单击摸动物 ⇒ 动物位移 1 格、零方块写入（继承） |
| 6 | 镐子单击打丧尸 ⇒ 血 −1 + 退 1 格（继承 `ARM_PUNCH`） |
| 7 | 镐子**普通左键**对准矿车 ⇒ 拾取（继承，非 ctrl） |
| 8 | 镐子**普通左键**对准 TNT ⇒ 引爆（继承，非 ctrl） |
| 9 | **镐子 ctrl+左键对准矿车 ⇒ 完全无反应**（矿车不动、沿途轨道零误挖、方块不删） |
| 10 | **镐子 ctrl+左键对准烟花方块 ⇒ 不切开关**（ctrl 动作只保留在手臂上） |
| 11 | **镐子单击打飞龙 / 焰魔 / 末影守卫 ⇒ 各自血量真的 −1**（☠️ 钉血量而非“射线命中”—— `punchEntity` 那道硬门是静默失效点） |
| 12 | 手臂单击 ⇒ 方块**仍在**、手臂挥了一次 |
| 13 | 手臂按住 0.3s ⇒ 方块变 0，且期间手臂挥动 **3 次**（`swingProgress` 三次归零再起） |
| 14 | 手臂按住 0.3s 删完**继续按住 1s** ⇒ **不再删第二格、且手臂不再挥动**（`swingProgress` 恒 1） |
| 15 | 手臂连点 5 次 ⇒ **零删除**（单击不累计） |
| 16 | 手臂挥 2 次 → 切镐 → 切回手臂 → 按一下推进 0.15s ⇒ **不得删**（`selectWeapon` 清零守卫） |
| 17 | 手臂按住 → 开背包（模态）→ 松开 → 关背包 ⇒ 再按一下**不得**删（模态清零守卫） |
| 18 | **手臂仍打不到 Boss**（镐子的 Boss 能力不反向污染手臂） |
| 19 | draw call：镐子档 ≤ 徒手 +1（单 Mesh 口径） |
| 20 | 水面反射 pass：镐子 `mesh` 在 `hidden` 列表里（否则水里出现一把巨大的镐子） |
| 21 | 浏览器侧解码的 `opaquePixels === 68` |

### 5.4 负向验证（注入后断言必须真 FAIL）

注入用 `edit` + **读回确认落地**，还原用 `cp` 副本 + `shasum -c`（**不用 `git checkout`**，AGENTS.md）：

| # | 注入 | 期望红 |
|---|---|---|
| 1 | 摘 `primaryDown` 的 `isTool` 分支 | 1 / 3 |
| 2 | 摘 `armDigAdvance` 的 `s.holding = false` | 14（退化成按住连删） |
| 3 | `ARM_DIG_SWINGS` 改 2 | 13（挥 3 次） |
| 4 | 摘非 tool 分支的 `pickaxeView.setWeapon(ARM)` | 2（双向） |
| 5 | 翻转 `extrudeItemPixels` 的一组三角形绕序 | 几何单测「法线朝外」 |
| 6 | `pickaxe-geometry.js` 漏翻 UV 的 v 轴 | UV 判据 |
| 7 | 摘 `selectWeapon()` 里的 `armDigReset` | 16 |
| 8 | **摘镐子档的 `if (mods.ctrl) return`** | **9 / 10**（ctrl 动作被迁移） |
| 9 | **摘 `punchEntity` 的清单放行**（只改射线不改装配层） | **11**（射线命中但血量不变） |
| 10 | **把 `PICKAXE_HITTABLE_TYPES` 改成 `[...ARM_HITTABLE_TYPES, ...]`** | 18（手臂被污染） |
| 11 | **摘模态路径的 `armDigReset`** | 17 |

### 5.5 门禁与测试范围

- **每次改动**：`npm run check`（arch + data + lint，实测 5.4~6.1s）。
- **新增的 Node 单测**进 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`（只有 `test-arm-dig.js`）；
  新 spec 归档进 `entity` 档。
- **最小充分集**（AGENTS.md 硬规则）：
  `npm run test:unit`（改了纯函数/协议/数据模型，跑得到 `test-arm-dig.js`）
  + `npx playwright test tests/unit-fast.spec.mjs`（浏览器轻档，覆盖 `test-pickaxe-geometry.js`
  与 `test-pad-controls.js` 这两个跑不到 Node 的文件）
  + `npx playwright test tests/pickaxe.spec.mjs tests/sword.spec.mjs tests/weapons.spec.mjs tests/dig-debris.spec.mjs tests/audio-fx.spec.mjs tests/passive-mobs.spec.mjs tests/view-bob.spec.mjs tests/pad-controls.spec.mjs tests/minecarts.spec.mjs tests/tnt.spec.mjs tests/m3-2-orientation.spec.mjs tests/playground.spec.mjs tests/weapons-performance.spec.mjs`
  （这些是消费 `primaryDown` / `digBlock` / `ViewArm` / `CYCLE_ORDER` 的消费方）。
- **不跑 `npm test` 全套**：不是全局基础设施改动；`tools/test-tiers.mjs` 的改动只加清单项
  （消费方是「全部」但只加名字不删名字 ⇒ 最小集在结构上成立）。
  ⚠️ 严格说 `tools/test-tiers.mjs` 属 AGENTS.md「全局基础设施」清单（改动本身要跑全套）——
  **本轮计划在 Task 0 一次性把两个新文件登记进去**，故全套的触发点落在那一步。
- **不跑 `npm run bench -- --check`**：不碰 mesher / materials / render-world / scheduler / physics。

☠️ **审阅更正（2026-12-09）—— 既有 spec 里有一条会红**：
`tests/pad-controls.spec.mjs:279`「Pad 真实触摸：点「挖」真的挖掉方块」用
`page.touchscreen.tap`（按下即抬起 = 单击）⇒ 新口径下**不删**。
**这是判据要按新事实更新，不是放宽阈值**：改为 hold（CDP touch 按住 400ms 后抬起）。
⚠️ `touchscreen.tap` 无 hold 变体 —— 实测确定具体 API（可能需要 `page.mouse.down/up` 或 CDP `Input.dispatchTouchEvent`）。

---

## 6. 风险与已知坑

| # | 坑 | 形态 |
|---|---|---|
| 1 | `select()` 的合法性判据 | 只加 `CYCLE_ORDER` 不进 `WEAPONS` ⇒ 切不进去且 `setWeapon` 永不调用（静默） |
| 2 | `viewWeapon.select('pickaxe')` | `WEAPON_ASSET_URLS` 无此 id ⇒ 抛 `no url` |
| 3 | 切枪不隐藏镐子 | 镐子与枪两个节点重叠（KV-9 记过同型） |
| 4 | 镐子网格漏算 `1/maxDim` | 屏幕外的假坐标（KV-9 / 手枪枪口两次踩过） |
| 5 | 挤出几何绕序 | 手写绕序实测 6 面里 4 面朝内（blockbench 文件头已记）⇒ 必须有法线朝外判据 |
| 6 | UV 的 v 轴 | 不翻 ⇒ 贴图上下颠倒（手臂皮肤同陷阱） |
| 7 | 反射 pass 不隐镐子 | 水里出现一把巨大的镐子 |
| 8 | `holding` 不置 false | 按住连删（用户明确否决） |
| 9 | 切武器/模态不 `armDigReset` | 切回手臂后单击就删 |
| 10 | `mods` 快照 | 0.3s 后重新读 ctrl 状态 ⇒ 语义漂移 |
| 11 | 贴图放 `assets/textures/` | 被 atlas 递归扫描 ⇒ tile 坐标重排 |
| 12 | `digBlock` 开头 `swing()` | v1.49 教训：放在 `setBlock` 旁会被 6 个早退分支吞掉 |
| 13 | 站点根绝对路径 | `'/assets/...'` ⇒ 子路径部署 404（本机 dev server 测不出来） |
| 14 | **镐子 + ctrl 未早退** | ctrl+左键落进 `digBlock` 当普通左键执行 ⇒ **ctrl 动作被迁移**（用户 2026-12-09 否决） |
| 15 | **只改射线不改装配层 `punchEntity`** | 射线命中 Boss 但那道 `ARM_HITTABLE_TYPES` 硬门 `return false` ⇒ **血量不变、无声无息** |
| 16 | **`PICKAXE_HITTABLE_TYPES` 写成派生** | `[...ARM_HITTABLE_TYPES, ...]` ⇒ 改一处两处都变，手臂被污染 |
| 17 | **模态期间不 `armDigReset`** | 按住 → 开背包 → 松开（`primaryUp` 被模态守卫拦）→ 关背包 ⇒ `holding` 冻在 true，再按一下只补 1 次就删 |
| 18 | **镐子打 Boss 响两声** | `damageEntity` 的 Boss 分支播 `BOSS_HIT_SOUND`，`punchEntity` 再播 `touch.mp3` |
| 19 | **挥完只停删除不停动画** | `completed` 后仍返回 `swingStarted` ⇒ 按住连挥（用户否决的是「连挥」） |
| 20 | **`punchEntity` 缺省参数** | 改成 `(id, hittableTypes)` 后，`src/tests/test-arm-punch.js` 的直接调用会漏传 ⇒ 缺省必须是 `ARM_HITTABLE_TYPES` |

---

## 7. 交付验证清单（实施时填实测值）

| 门 | 目标 |
|---|---|
| `npm run check` | exit 0 |
| `npm run test:unit` | 全绿（新增 `test-arm-dig.js` 计入） |
| `npx playwright test tests/unit-fast.spec.mjs` | 全绿（`test-pickaxe-geometry.js` / `test-pad-controls.js` / `test-arm-punch.js` 在此档） |
| 最小 spec 集 | 全绿；新增 `tests/pickaxe.spec.mjs` **21 条** |
| 负向验证 | **11/11 真红** |
| 关键实测值 | 镐子 `opaquePixels=68` / `quadCount` / 手臂挥动 3 次 / 0.3s 删一格 / 不连删且不连挥 / 镐子 ctrl 无反应 / 三个 Boss 各 −1 血 |

---

## 8. 修订（2026-12-10 用户实玩）

> **用户 2026-12-10**：「现在是挥动手臂的速度极快（这个没有问题），按住鼠标左键希望徒手消除方块的时候，
> 因为手臂挥动的非常快，所以会连续快速的挥动手臂，这个效果不太好，我希望按住鼠标的时候，
> 每两次挥动手臂之间有一个时间间隔……单击鼠标左键的时候因为很快就释放了左键，我的意图就是『打一下』，
> 不应该触发连续挥动，这时就应该挥动一次……同时我也不希望连续挥动手臂的时候间隔太短，容易误触。」

### 8.1 根因（用真实 `arm-dig.js` + 真实接线复现，非推测）

修订前实测（按住 N ms 后松开的完整玩家路径）：

| 按住时长 | `swing()` 实际调用次数 | 删除 |
|---|---|---|
| 40ms（单击） | **2 次** | 无 |
| 80ms（单击） | **2 次** | 无 |
| 120ms | **3 次** | 无 |
| 200ms | **4 次** | 无 |
| 300ms | **5 次** | 283ms |

**两条根因叠加**：

1. `_armDigBegin()` **同步调一次** `viewArm.swing()`，紧接着 `armDigStart()`；而 `armDigAdvance`
   的 `first` 分支（`s.elapsed === 0 && s.swingsDone === 0`）**在下一帧又返回一次 `swingStarted: true`**
   ⇒ **一次点击至少挥两次**，与按多久无关。
2. `completed` 那一帧调 `digBlock()`，而 `digBlock()` 开头**无条件** `viewArm.swing()`
   （v1.49 教训注释要求它在所有早退之前）⇒ **第 3 挥被触发了两次**，
   所以一整轮实测是 **5 次** `swing()`，不是本设计稿 §1.4 写的 3 次。

**§1.4 从未定义「挥动之间要有停顿」** —— 这就是「间隔太短、容易误触」的来源。

### 8.2 用户裁定

| 议题 | 裁定 |
|---|---|
| 两次挥动之间的停顿 | **0.15s**（单次挥动动画仍 0.1s ⇒ 周期 0.25s） |
| 删方块所需次数 | **保持三次**（沿用 2026-12-09 裁定） |

### 8.3 新时序（提案状态机实跑验证）

挥动起点 `0 / 250 / 500 ms`，相邻间隔恒 **250ms**，第 3 挥挥完的瞬间（≈600ms）删一格；
按住 < 250ms 一律只挥 **1** 次。

| 按住时长 | 挥动次数 | 删除 |
|---|---|---|
| 30 / 60 / 100 / 150 / 200ms（单击） | **1** | 无 |
| 240 / 300 / 400ms | 2 | 无 |
| 500ms | 3 | 无 |
| ≥ 590ms | 3 | **583ms**（60fps 帧量化后的 0.6s） |

一整轮 `swing()` 调用从 **5 次降到 3 次**，`completed` 帧不再多挥第 4 次。

### 8.4 实现要点

| 位置 | 改什么 |
|---|---|
| `arm-dig.js` | 新增 `ARM_DIG_GAP_SECONDS = 0.15`（唯一权威）+ `ARM_DIG_CYCLE_SECONDS`（**派生**）；状态加 `swingsStarted`（起挥数，驱动动画）与 `swingsDone`（挥完数，驱动删除）—— 有停顿时两者不同步；`armDigAdvance` 改为周期模型，`armDigAdvance(s, 0)` 立刻起第 1 挥 |
| `player.js` `_armDigBegin` | **不再自己 `swing()`**：命中交互 ⇒ 补挥一次就 return；未命中 ⇒ `armDigStart` + `_armDigUpdate(0)`（零步长同步起第 1 挥） |
| `player.js` `_armDigUpdate` | `completed` 帧改调 `digBlock(mods, { swing: false })` |
| `player.js` `digBlock` | 新增**可选**第二参 `opts.swing`（缺省 `true` ⇒ 19 处直调零回归） |

### 8.5 为什么停顿取 0.15s

停顿是挥动时长的 **1.5 倍** ⇒ 肉眼能看出「挥—停—挥」的节奏；周期 0.25s 也让「单击」
（普通鼠标按键时长 60~150ms，最长一般 < 230ms）稳定落在「只挥 1 次」区间内，
同时按住挖一格的代价（0.3s → 0.6s）仍在可接受范围。

### 8.6 判据同步更新（更新，不是放宽）

`src/tests/test-arm-dig.js`（10 例）/ `src/tests/test-pad-controls.js` /
`tests/pickaxe.spec.mjs` 判据 12/13/14/16/17 / `tests/pad-controls.spec.mjs`
全部按新时序改写，并新增三条钉死本次诉求的判据：

- **单击（按住 30~230ms）恰好起 1 次挥动**；
- **相邻两次挥动的起点间隔恒 = 周期**；
- **`completed` 帧 `swingStarted === false`**（整轮恰好 3 次，不得出现第 4 次）。

## 9. 修订（2026-12-10 用户裁定：ctrl+单击整体迁到徒手单击）

### 9.1 诉求

> 「我已经把徒手删除方块的动作从单击变为了按住不放删除方块，这样就把单击动作释放出来了，
> 所以接下来我希望把 ctrl + 单击的这个动作彻底转移到徒手单击的动作上……原本的 ctrl+单击的
> 动作就可以废弃掉了，从整体上降低游戏操作难度。」

### 9.2 四条裁定（`ask_user_question`）

| # | 岔路 | 裁定 |
|---|---|---|
| ① | 矿车拾取放哪（单击原先是拾取） | **按住三连挥拾取**，单击 = 激活 |
| ② | 烟花方块还能不能按住拆 | **仍可按住拆除**，单击 = 切换开关 |
| ③ | 镐子要不要也触发这些互动 | **仅徒手**（镐子单击仍删方块 / 拾取矿车 / 引爆 TNT） |
| ④ | 按着 ctrl 点、Pad 的 Ctrl 按钮 | **ctrl 完全无反应**；Pad 的 Ctrl 按钮删除 |

### 9.3 迁移后语义表

| 对象 | 单击（松手且未满三挥） | 按住满三挥 | 镐子单击 |
|---|---|---|---|
| 矿车 | **激活**（Shift = 后退） | **拾取** | 拾取 |
| 烟花方块 | **切换开关** | **拆除** | 挖掉 |
| TNT | **引爆**（按下即生效，不延迟） | — | 引爆 |
| 摸动物 / 打实体 | 摸 / 打（按下即生效，不延迟） | — | 摸 / 打（镐子表含 Boss） |
| 普通方块 | 只挥不删 | 删一格 | 删一格 |
| ctrl+左键 | **完全无反应** | — | 完全无反应 |

### 9.4 实现要点

| 位置 | 改什么 |
|---|---|
| `player.js` `_armTap` | 新增字段：按下时命中的**延迟判定**对象快照（`{kind:'minecart',id}` / `{kind:'firework',cell}`） |
| `player.js` `_armDigBegin` | 扫描一次 → 延迟判定类只起挥并记快照；按下即生效类（摸/打/TNT）补挥一次就 return；否则普通挖块 |
| `player.js` `primaryUp` | **松手那一帧**触发 `_armTapInteract`（互动）；`completed` 帧已把 `_armTap` 清成 null ⇒ 不重复 |
| `player.js` `_armDigUpdate` | `completed` 帧：有快照 ⇒ `_armHoldInteract`（拾取 / 拆除）；否则照旧 `digBlock(mods, {swing:false})` |
| `player.js` `_scanInteractTarget` | **优先级链唯一权威**（矿车 > 实体 > 烟花 > TNT），两条路径共用 |
| `player.js` `primaryDown` | `mods.ctrl` ⇒ **先 `_armDigReset()` 再早退**；镐子/持枪分支也先清零（防 `_armTap` 跨档残留） |
| `player.js` `_digRemove(cell)` | 新增可选显式格（拆烟花按快照删，**先复核那一格仍是烟花**） |
| `pad-controls-config.js` | 删 Ctrl 键 ⇒ `PAD_KEYS` 四个全点按型（右上角 5 键 → 4 键） |
| `pad-controls.js` | 「挖」不再透传修饰键 |
| `settings-panel.js` | 玩法文案改「徒手单击：互动」 |

### 9.5 判据

- `tests/minecarts.spec.mjs`：徒手单击激活（且**按下那一刻不激活**）/ 按住三挥拾取 / ctrl 死键 / 单击不误挖沿途轨道
- `tests/pickaxe.spec.mjs`：判据 9/10（ctrl 死键）/ 10b（镐子单击烟花 = 挖掉）/ 10c（徒手单击切换、按住拆除）
- `src/tests/test-pad-controls.js`：徒手单击矿车激活 + Shift 后退 / 按住拾取 / 烟花单击切换 + 按住拆除 / 清零后松手零互动
- `src/tests/test-pad-controls-config.js`：`PAD_KEYS` ≡ Z/X/C/V 且无 `ControlLeft`
- `tests/pad-controls.spec.mjs`：12 个按钮

## 10. 修订（2026-12-20 用户裁定：每一挥的敲击音）

> **用户 2026-12-20**：「玩家在用手臂徒手消除方块的时候，会连续挥动三次才删除，
> 前两次挥动没有音效，请加上一个音效，只有瞄准一个方块挥动手臂，
> 当存在某个方块正在被删除（还没有删除），挥动一次伴随一次音效：
> assets/sounds/single-touch.mp3」

### 10.1 裁定

| 议题 | 裁定 |
|---|---|
| 素材 | `assets/sounds/single-touch.mp3`（用户放入，零烘焙、零转码） |
| 节奏 | **每起一挥播一次**（一整轮三挥 = 3 声），不是「整轮只响一声」 |
| 触发条件 | 只播给**正在被删的方块**（准心真有可破坏方块 / 延迟判定目标真会被拆） |

### 10.2 实现要点

| 位置 | 改什么 |
|---|---|
| `audio-config.js` | 新增 `ARM_DIG_SWING_SOUND = 'single-touch'`（唯一权威）+ 进 `SOUND_IDS` + `SOUND_VOLUMES` 取 0.6（实测均值 −31.9 dB / 峰值 −13.0 dB，与 `delete` 的 −33.0 / −13.5 同档） |
| `player.js` `_armDigUpdate` | `swingStarted` 分支调 `_playArmDigSwingSound()` |
| `player.js` `_playArmDigSwingSound` | 判 `_armDigSwingHitsBlock()` 才播；音量取 `SOUND_VOLUMES` |
| `player.js` `_armDigSwingHitsBlock` | 敲击音的**唯一判据**：延迟判定目标走 `_armHoldRemoveCell()`；普通挖块看准心格非空气 ∧ 可破坏 |
| `player.js` `_armHoldRemoveCell` | 从 `_armHoldInteract` 抽出的**唯一复核权威**（真拆与敲击音共用，避免两份复核漂移） |

### 10.3 四条硬约束

☠️ **挂在 `swingStarted`（起挥）而不是 `completed`**：第 3 挥起挥时方块还没删
（它在挥完那一帧才被 `_digRemove()` 删掉并响 `delete`）—— 挂在 `completed` 上就退化成
「整轮只响一声」，而用户要的是「每挥一次一声」。

☠️ **不得复用裂痕的判据**（`_syncArmDigCrack`）：裂痕按 2026-12-15 用户裁定只给
**完整六面体**显示，而台阶 / 栏杆 / 花草同样会被三连挥删掉 —— 照裂痕判据会让
「挖一朵花全程无声」（方块照样被删，静默失效）。

☠️ **不得与 `ARM_HIT_SOUND`（touch.mp3）合并成一个 id**：两件事（挖方块 / 击中实体）
各有权威，写成同一个 id 的形态是两者听不出区别，而「响了几个音」的计数判据照样全绿。

☠️ **对准矿车 / 挖空气 / 瞄基岩 / 引爆 TNT ⇒ 零声**：矿车按住是**拾取**不是删方块；
TNT 与实体交互在 `_armDigBegin` 里已 return，根本不进三连挥。

### 10.4 判据

- `src/tests/test-arm-dig.js`（Node 可跑）：素材契约 —— 在 `SOUND_IDS` 里、文件名 `.mp3`、
  正音量、单声道、与 `ARM_HIT_SOUND` 不同 id
- `src/tests/test-pad-controls.js`（浏览器档，真实 Player 入口）：一整轮恰好 3 声 / 单击恰好 1 声 /
  挖空气·基岩零声 / 异形方块照常 3 声 / 矿车零声 / 烟花拆除 3 声 / TNT 零声 / 镐子零声

### 10.5 负向验证（注入后必须真 FAIL，已实测）

| # | 注入 | 期望红（实测） |
|---|---|---|
| A | 摘 `_armDigUpdate` 里的 `_playArmDigSwingSound()` | 4 条「该响」判据 |
| B | `_playArmDigSwingSound` 不判 `_armDigSwingHitsBlock()` | 2 条「不该响」判据（挖空气/基岩、矿车） |
| C | 从 `SOUND_IDS` 摘掉 `ARM_DIG_SWING_SOUND` | Node 契约用例 |

