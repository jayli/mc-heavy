# iPad 触屏操控层（Pad 操作）设计

- 日期：2026-12-04
- 分支：`feat/pad-touch-controls`（用户指定新分支、**不用 git worktree**）
- 状态：设计 + 实现同轮交付（用户「你来给我设计方案并实现掉」）

---

## 1. 用户诉求（原话拆解）

> 我希望给这个游戏增加在 iPad 里玩的一些操控界面，左下角是上下左右的按钮，右侧是跳的按钮（最大），
> 在右上方是 Ctrl、z、x、c，v 5 个按钮。
> 在控制面板中的 TNT破坏、枪械破坏 的右侧增加一个 Pad操作 的开关，有关闭和开启两个按钮，
> 开启后就显示 iPad 里的这些操控按钮，关闭就不显示这些操控按钮。
> 这些按钮的样式就可以用设置按钮的样式外观，pad 里的按钮大小可以适当的大一些，
> 你帮我调整到合适的大小和位置。

拆成六条硬要求：

| # | 要求 | 落点 |
|---|---|---|
| R1 | 左下角上下左右四个方向按钮 | `PAD_GEOM.dpad`（3×3 十字，中心空） |
| R2 | 右侧跳按钮，**最大** | `PAD_GEOM.jump`（圆形，直径最大） |
| R3 | 右上 Ctrl / Z / X / C / V 五个 | `PAD_KEYS`（顺序即用户给的顺序） |
| R4 | 面板「TNT 破坏 \| 枪械破坏」**右侧**加「Pad 操作」开关（关闭/开启） | 盒① 由两列变**三列** |
| R5 | 开关控制这批按钮的显示/隐藏 | `settings.padControls` + `Game.setPadControlsEnabled` |
| R6 | 按钮外观沿用**设置按钮**（⚙）的样式，尺寸适当放大，位置由我定 | `rgba(0,0,0,.6)` + `2px #555` + `radius 4` + 白字 |

## 2. 现状与约束（实测读码，不是推测）

### 2.1 输入现状：**全部绑在 pointer lock 上**

`src/player/player.js` `_bindInput()`：

- `onMouseMove` / `onMouseDown` / `onMouseUp` 三个都有
  `if (document.pointerLockElement !== this.canvas) return;` 守卫（注释明确「不得为自动化移除」）。
- iPad Safari **没有 pointer lock**，也不会产生 `movementX/Y`。
- ⇒ 只加按钮而不加「视角」与「挖/放」入口，Pad 上仍然**不能转头、不能挖、不能放、不能开枪**。
  这不是可选项，是 R1~R3 能成立的前提。

### 2.2 键位语义（`player.js` 实证，不靠记忆）

| 键 | 语义 | 触发形态 |
|---|---|---|
| `KeyW/A/S/D` + `ArrowUp/Left/Down/Right` | 移动（两套等价，同按取 1 不叠加） | **按住**（`keys` Set，`_applyInput` 每步读） |
| `Space` | 地面 `jump()` / 飞行 `moveVertical(+1)` / 梯子 `climbInput=1` | **按住** |
| `ControlLeft` | 只作修饰键：`digBlock({ctrl:true})` ⇒ 激活矿车 / 引爆 TNT | **按住**（本身不产生动作） |
| `KeyZ` | 背包 toggle（`ui/inventory.js` 的 window 监听） | 点一下 |
| `KeyX` | 生成丧尸 | 点一下（`!e.repeat`） |
| `KeyC` | 召唤士兵 | 点一下 |
| `KeyV` | 生成苦力怕 | 点一下 |

⇒ **方向 / 跳 / Ctrl 必须走 `player.keys`**（与键盘同一个 Set，红线 1：不引入第二份移动状态）；
**Z/X/C/V 走真实 `KeyboardEvent` 派发**（与 `tests/player-flight.spec.mjs` 同手法），
这样既不复制业务逻辑，也不绕过 `!e.repeat`、模态守卫等既有门。

### 2.3 UI 层级与占位（既有元素实测坐标）

| 元素 | 位置 | z-index |
|---|---|---|
| 性能看板 | top 8 / left 8，330×~150 | 50 |
| 血心 / 敌人计数行 | top 8 / left 346、534 | 50 |
| 坐标面板 | top 8 / right 8 | 50 |
| **设置按钮 ⚙** | **top 66 / right 8，33×33** | 60 |
| 迷你地图 | **left 12 / bottom 12，153×153** | 45 |
| 快捷栏 | bottom 12，居中，10 格 ≈ 460 宽 | 40 |
| 倒影调参坞 | right 12 / bottom 12，232 宽 | 50 |

⇒ 两处必然冲突，必须让位（见 §4.3）：**左下方向键 vs 迷你地图**、**右下跳 vs 调参坞**。

### 2.4 面板盒①现状

`_combinedTntGun()` = `_makeCombined([TNT, 枪械])`，两列 grid、各两按钮、共 4 按钮。
右列已有**三列盒先例**（`mc-combined-triple`：分辨率 | 画质 | 雨天光影，`gap:4px`）。
`tests/tnt.spec.mjs` 冻结了 `tntBoxButtons === 4` 与 `tntGroups.length === 2`。

## 3. 方案取舍

### 3.1 输入怎么接进 Player（三条路）

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A（选定）** | Player 新增 `primaryDown/primaryUp/placeFromPad/applyLook` 四个公开入口；`onMouseDown/Up` 改为**调用同一对入口** | 只有一条左键语义（红线 1）；键盘鼠标路径逐位不变；Pad 不需要 pointer lock |
| B | Pad 侧派发合成 `MouseEvent` | 被 `pointerLockElement` 守卫拦死；要放行就得拆守卫（注释明确禁止） |
| C | Pad 侧自己写一套 dig/place 逻辑 | 第二份权威，必然漂移（M7 巢穴踩过同型） |

**选 A**。`onMouseDown` 里那段「徒手 dig / 持枪 pointerDown」原样搬进 `primaryDown(mods)`，
鼠标路径只是换了个调用点，判据（`weaponController.debugState().selectedId === ARM`）逐字不动。

### 3.2 视角怎么转

| 方案 | 取舍 |
|---|---|
| **拖拽空白画面（选定）** | 手指按住画面拖动即转头，灵敏度与鼠标同源（0.002 rad/px）。不占屏幕面积、不需要额外按钮 |
| 右半屏虚拟摇杆 | 与「跳」按钮抢右下角；且用户没要求 |
| 屏幕边缘滑动条 | 观感差、发现成本高 |

实现：canvas 上 `pointerdown/move/up`（`pointerType==='touch'` 才生效，鼠标路径一字不动），
增量写 `player.yaw/pitch`，钳制表达式与 `onMouseMove` **逐字一致**。

### 3.3 挖 / 放 / 换枪怎么给

用户只点名了 4 方向 + 跳 + 5 键，但 Pad 上没有左右键与 R 键 ⇒ 必须补三个动作按钮。
**这是我的判断，不是用户要求**，故：

- 放在**跳按钮左侧竖排**（挖 / 放 / 换），尺寸明显小于跳（保证 R2「跳最大」）；
- 文案用中文单字「挖」「放」「换」，与 ⚙ 同款外观；
- 「挖」按住持续挖（与鼠标按住左键同语义：每帧调 `primaryDown` 会被 cooldown 挡住？——
  **不**：徒手 dig 无 cooldown，故按住会连挖，与鼠标按住行为一致）；持枪时按住连射由
  `weaponController.triggerHeld` 驱动，也与鼠标一致。

### 3.4 开关落位

盒① 两列 → **三列**（复用 `mc-combined-triple`，与右列盒③ 同一套 CSS，不新开样式）。
`tests/tnt.spec.mjs` 的两条冻结值按新事实更新（4→6 按钮、2→3 列），**不是放宽判据**：
同时新增「第三列必须是 Pad 操作」「三列同一行」「面板不得出现纵向滚动条」三条。

## 4. 实现设计

### 4.1 新文件

| 文件 | 职责 |
|---|---|
| `src/ui/pad-controls-config.js` | **three-free / DOM-free 纯数据 + 纯函数**：几何常量、按键表、`padKeyCodeOf`、`padLookDelta`、`padDpadKeys`。Node 可跑单测 |
| `src/ui/pad-controls.js` | DOM 层：建按钮、绑 pointer 事件、显示/隐藏、dispose。挂 `#hud-root` |
| `src/tests/test-pad-controls.js` | 纯函数 + DOM 契约单测（浏览器档，含 DOM） |
| `src/tests/test-pad-controls-config.js` | 纯数据/纯函数单测（Node 白名单） |
| `tests/pad-controls.spec.mjs` | 真游戏页：开关三列落位、显示/隐藏、**真实触摸**驱动移动/跳/挖/放/召唤、持久化、reload |

### 4.2 几何（1280×720 与 iPad 1024×768 都要放得下）

```
PAD_GEOM = {
  dpad:  { size: 74, gap: 6, left: 16, bottom: 16 },   // 3×3 十字，占 234×234
  jump:  { size: 132, right: 20, bottom: 24 },          // 圆形，最大
  action:{ size: 66, gap: 8, right: 168, bottom: 24 },  // 挖/放/换 竖排，在跳左侧
  keys:  { size: 60, gap: 8, right: 12, top: 112 },     // Ctrl Z X C V 竖排，⚙ 下方
}
```

- **方向键左下**：`left 16 / bottom 16`，3×3 网格（74×3 + 6×2 = 234）。
  上 = 第 2 列第 1 行，左/右 = 第 1/3 列第 2 行，下 = 第 2 列第 3 行，四角与中心空。
- **跳右下**：直径 132 的圆（`border-radius:50%`），是屏上最大的按钮（132 > 74 > 66 > 60）。
- **五个功能键右上**：`top 112`（⚙ 底边 66+33=99，留 13px）、`right 12`，竖排 5×60+4×8 = 332。
  ⇒ 底边 112+332 = 444，在 720 高上与跳（顶边 720−24−132 = 564）留 120px 间隙。
- **z-index = 58**：> 红闪/绿边 56，< 设置按钮 60（⚙ 必须永远可点）。
  嵌进既有不等式：`… 伤害数字 55 < 红闪 56 < **Pad 58** < 设置按钮 60 < 面板 70 …`，不取 100+。

### 4.3 与既有 HUD 的避让（开启时才让位）

| 冲突 | 处理 |
|---|---|
| 迷你地图（left 12 / bottom 12，153²）与方向键完全重叠 | 开启 Pad ⇒ 迷你地图搬到 **left 12 / top 168**（性能看板下方）；关闭 ⇒ 原位还原 |
| 调参坞（right 12 / bottom 12，**232 宽**）与右下按钮重叠 | 开启 Pad ⇒ 坞**折叠**并上移到 `bottom = 动作键竖排顶边 + 16 = 254`；关闭 ⇒ 还原 |

☠️ **实测修正（初稿写错）**：初稿把坞的下界取成「跳顶边 156 + 16 = 172」—— **错**。
坞宽 232 比跳（132）宽得多，它的左半会横向跨到**动作键竖排**上；实测 1180×820 下
坞占 y 615~648、而「挖」占 582~648 ⇒ 真重叠。正确下界是**动作键竖排顶边**
（= bottom 24 + 3×66 + 2×8 = **238**）+ 16 = **254**。上界校验：折叠态坞高实测 **33px**
⇒ 顶边距底 287；右上功能键底边在 720 高时距底 **276** ⇒ 留 11px 缝，三个视口均不撞。

⚠️ **折叠要走组件自己的 `setFolded()`**（同时同步 `_folded` / class / 图标三处），
且它**本来就默认折起**（用户 2026-11-18 裁定）⇒ 常态下是 no-op，只在玩家自己展开过时才真的折起；
关闭时按**开启前的快照**还原（不强关玩家的展开）。

两者都改**既有元素的 style**，不改那两个组件自己的默认值（不新增第二份布局权威）。

### 4.4 事件语义（防静默失效）

- **`touch-action: none`** 必须写在按钮与 canvas 上：否则 iPad 会把拖动读成页面滚动/双击缩放。
- **`setPointerCapture`**：手指滑出按钮范围仍要收到 `pointerup`，
  否则「按住方向键滑出去」= 键永远留在 `keys` 里 ⇒ 玩家一直走（粘滞）。
- **`pointercancel` 与 `pointerup` 同一处理**：iPad 上来电/手势会发 cancel。
- ☠️☠️ **合成 `click` 必须在按钮上 `preventDefault` + `stopPropagation`**（本轮实测定位）：
  触屏 tap 在 pointerup 后补发一个 `click`，而 Z 的 keydown 已把背包开成 `inset:0` 全屏遮罩
  ⇒ 那个 click **命中的已经是遮罩本体**，`inventory.js:149` 的「点空白处关闭」当场把它关掉。
  实测调用链：`toggle→open`（keydown）→ `close`（遮罩 click），一次 tap 后 `isOpen` 恒 false。
  **`pointerdown` 里的 `preventDefault()` 拦不住它**（触屏 click 由 touch 序列合成，不听 pointer 的 cancel）；
  只 `preventDefault` 不 `stopPropagation` 仍红（已实测）。
- **关闭时清空自己按下的键**：否则关开关的瞬间玩家还在走。
  ⚠️ **不能 `keys.clear()`** —— 那会把玩家真按着的 W 也清掉，故本层自记一份 `_held`。
- **模态期不响应**：面板/背包开着时 `game.uiModal === true` ⇒ 直接 return（与 Player 的
  keydown 守卫同口径）。⚠️ 但 **Z 键要能关背包** ⇒ Z 走真实 keydown 派发，
  `inventory.js` 的监听器自己处理开/关，不受本层模态门影响。

### 4.5 设置项

`settings.padControls`（boolean，默认 **false**）：

- 默认关的理由：桌面玩家不该看到一屏按钮；且既有 Tier 4 像素基线全在无 Pad 下标定。
- **不需要 `settingsVersion` 迁移**（旧存档没有该字段，缺字段自然回落新默认，
  与 `pixelRatio` / `ambientFx` 同理）。
- URL 入口 `?pad=0|1`（与 `?guns` / `?tntDamage` 同口径：`=== '1'` 才开）。
- `Game.setPadControlsEnabled(v)` 是唯一生效入口，面板与启动都调它。

## 5. 判据（怎么证明它真的能用）

| 层 | 判据 | 为什么这样选 |
|---|---|---|
| 纯函数（Node） | 键表顺序 ≡ 用户给的 Ctrl/Z/X/C/V；方向键映射到 `KeyW/S/A/D`；`padLookDelta` 与鼠标灵敏度同源；跳直径 > 其余全部按钮 | 顺序/映射错了是静默的（按钮在、按了没反应） |
| DOM 单测（浏览器） | 关闭时 `display:none`、开启时可见；z-index 58 落在 56 与 60 之间；`touch-action:none`；关闭清空 keys；dispose 摘干净；**合成 click 不得冒到全屏遮罩** | 「肉眼可见」但漏接线是静默的 |
| 真游戏页 E2E | **真实 CDP touch** 按住方向键 ⇒ `physics.pos` 真的移动且**沿玩家前向的投影份额 > 0.95**；点跳 ⇒ y 上升后落回；点挖 ⇒ 世界方块真的变 0；点放 ⇒ 真的多一块；点 X/C/V ⇒ 对应实体数 +1；点 Z ⇒ 背包真开且再点真关；开关持久化 + reload 后仍显示 | **M7 教训**：只调 API 的用例全绿而玩家路径零覆盖 |
| 面板 | 盒① 三列同一行、6 按钮、两道竖线、无纵向滚动条 | 既有冻结项，按新事实更新 |

☠️ **实测修正（初稿判据零判别力）**：初稿的移动判据只写「位移 > 1」。
负向验证把「上」错配成 `KeyA` 后，玩家改成横向走而**位移仍是 4.93 格** ⇒ E2E 照样绿。
现已改成**沿前向投影份额**（正确态 1.0 / 错配态 −1.2e-16）。

**负向验证（已全部实测真红，6/6）**：① 摘 `primaryDown` 徒手分支；② 方向键 up/left 错配；
③ 摘关闭时的 `_releaseAll`；④ 只留 preventDefault 去 stopPropagation；⑤ 面板不接 `setPadControlsEnabled`；
⑥ 摘 `pointercancel`。注入用 `edit` + 读回确认，还原用 `cp` 副本 + `shasum -c`（**不用 `git checkout`**）。

## 6. 刻意不做

- 不做窄屏/缩放响应式（用户 2026-11-18、2026-12-02 两次裁定豁免）。
- 不做虚拟摇杆、不做双指缩放、不做陀螺仪。
- 不改任何键鼠路径的判据与守卫（`pointerLockElement` 三处守卫一字不动）。
- 不改既有玩法数值（跳跃力、移速、召唤上限）。
- 不新增贴图/音效/烘焙产物（纯 CSS 按钮）。

---

## 7. 交付验证（实测读数）

| 门 | 结果 |
|---|---|
| `npm run check` | **exit 0**（`[测试注册] 190 文件全已注册`、`[测试分档] spec 135 / 单测 190` 双向钉住；lint **0 error / 284 warnings = 既有基线**） |
| Node 单测 | `test-pad-controls-config.js` **10/10**；加 weapons/inventory/physics/view-bob/orientation 共 **210/210** |
| 浏览器单测 | 本 Epic 两文件 **22/22**；消费方（test-ui / player-input / player-place / passive-touch / ladder-place / rail-ray / turret-plant-place / inventory-ui）**168/168** |
| `tests/pad-controls.spec.mjs` | **9 passed** |
| 消费方 spec 批跑 | **62/63**（唯一失败 = minimap fps，已交替对照定性为负载型 flaky，见下） |
| 负向验证 | **6/6 真红**（`edit` 注入 + 读回确认 + `cp` 还原 + `shasum -c`） |

**关键实测值**：按住方向键 600ms 位移 **4.93 格**、沿前向投影份额 **1.0**；
点跳 **Δy 1.48** 后落回；X/C/V 三类实体各 **+1**；拖动 200px → yaw 减 **0.4** / pitch 减 **0.16**；
面板内容高 **600 = 600**（无纵向滚动）；跳 132 > 次大 74，最小 60 ≥ 44；与五个既有 HUD 零重叠。

**既有失败（非本轮引入，已定性、未改阈值）**：`minimap.spec` 的 `fps > 110`。
单跑三轮改动侧 **110.69 / 109.91 / 107.73**（1 绿 2 红）；`git stash` 掉本改动后
HEAD 侧 **107.75 / 110.44 / 109.95**（同样 1 绿 2 红）⇒ 分布完全重叠（load average 11~19）。

**未跑**：`npm test` 全套（不是全局基础设施，消费方已 grep 穷尽）；
`bench --check`（不碰热路径，关态 `display:none` 零 draw call）。

---

## 8. 修订（2026-12-10 用户裁定：Ctrl 按钮删除）

**用户诉求**：「把 ctrl + 单击的这个动作彻底转移到徒手单击的动作上……原本的 ctrl+单击的动作
就可以废弃掉了」⇒ **ctrl 变成死键**，本层的 Ctrl 按钮随之删除。

| 位置 | 改什么 |
|---|---|
| `PAD_KEYS` | 删 `ctrl` 项 ⇒ 只剩 `Z / X / C / V` 四个，**全部 `hold: false`**（不再有按住型功能键） |
| `pad-controls.js` `_buildActions` | 「挖」不再透传修饰键：直接 `primaryDown({})`（`primaryDown` 已在 `mods.ctrl` 时早退） |
| `PAD_GEOM.keys` 竖排 | 总高自动变 **4 格 + 3 缝 = 264**（由 `padKeysColumnHeight()` 派生，无硬编码） |
| 判据 | `test-pad-controls-config.js` 键表 ≡ Z/X/C/V **且不得含 `ControlLeft`**；`test-pad-controls.js` 12 个按钮 + `btn('ctrl') === null`；`tests/pad-controls.spec.mjs` 12 个按钮 |

☠️ **删按钮而不是留着**：留着一个什么都不做的按钮是**静默失效**（玩家按了以为坏了），
而 `PAD_KEYS` 里留着 `ControlLeft` 还会让「挖」继续透传 `ctrl` 修饰键
（虽然 `primaryDown` 已早退，但那是不靠调用方自觉的隐式依赖）。

**实测**：面板 12 个按钮全部可见且文案非空、跳 132 > 次大 74、最小 60 ≥ 44、
与五个既有 HUD 零重叠、⚙ 仍是最上层（`tests/pad-controls.spec.mjs` 全绿）。
