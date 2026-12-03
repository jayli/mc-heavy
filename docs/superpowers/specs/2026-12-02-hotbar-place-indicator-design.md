# 快捷栏最右「当前放置方块」指示格（v3.69）

日期：2026-12-02　用户诉求原话：「游戏屏幕下方是快捷方块选择区，我想加一个槽位放在最右边，
用黄色方框标识，用以标识当前如果玩家放置方块时放置的是什么方块……当按 z 唤出背包，
选择要放置的方块类型，选中后回到游戏，最右侧的槽位就显示选中的方块缩略图。」

## 1. 意图与为什么

玩家从背包里选了第 10 格以后的方块时，`inventory.selectedSlot ≥ HOTBAR_SIZE(9)`
⇒ **快捷栏 9 格全都没有高亮**（`ui/hotbar.js` 的既有语义，mc-lite 同行为，
`tests/m3-1-inventory.spec.mjs` 钉死了这条）。此时屏幕上**没有任何地方**告诉玩家
「右键会放出来的是什么」。新增一个只读指示格补上这个信息缺口。

## 2. 现状（决定了实现形态）

- 快捷栏**不是独立容器**，是 `inventory.slots[0..8]` 的视图（§4.5.4）。
- **唯一权威**是 `inventory.selectedSlot`；`player.hotbarIndex` 只是它的别名。
- `Player.placeBlock()` 放的正是 `inventory.getSelected().item`
  （特殊物品 `CREATIVE_SPECIALS` 先按物品名分流，但取物品仍是同一个槽）。
- 出生默认 `selectedSlot = 0` ⇒ `HOTBAR_ITEMS[0] = 'stone'`，与用户说的「默认第一个方块」一致。
- 图标走离线烘焙的 CSS 串（`assets/icons.json` 的 `hotbar` 档 40px），
  `check:data` 已钉「manifest ≡ 背包物品集合」⇒ **指示格要显示的方块必然有图标，零烘焙**。

## 3. 目标 / 非目标

**目标**：栏内最右一格、黄框、只显示当前选中槽方块的 40px 缩略图；随数字键与背包点选实时更新。

**非目标**：不做成第 10 个可选槽（点它不选中、数字键 0 不选它）；不显示方块名（用户选定）；
不显示数量；不新增贴图/图标/烘焙产物；不改 `HOTBAR_SIZE`、不改 `placeBlock()` 的任何语义。

**反目标（做成这样即失败）**：引入第二份「当前方块」状态（红线 1）；
让既有「9 格无高亮」判据被黄框污染而静默失效；指示格在首帧空白（要等下一次切换才画）。

## 4. 方案取舍

| 方案 | 取舍 | 结论 |
|---|---|---|
| **A. 栏内第 10 个子元素，`margin-left:8px` 隔缝**（用户选定） | 视觉连成一条、复用同一套原版槽位样式与图标管线；代价是 `#mc-hotbar.children.length` 9→10，两个既有 spec 的「9 格」判据与「全格无高亮」遍历要按新事实更新 | ✅ 采用 |
| B. 栏外独立 HUD 元素，`left = 栏右缘 + 8` | 既有 9 格判据一字不动；但要自己跟着居中栏算定位，窄屏折行时还得重算，等于新增一个会漂移的定位权威 | ❌ |
| C. 栏内无间隔，看起来就是第 10 格 | 与「第 10 个可选槽」混淆，玩家会以为按 0 能选它 | ❌（用户已否） |

黄框取 `#FFFF00` —— 与背包面板 `.mc-slot.selected` 的选中边框同色（同一套 GUI 语义：
黄 = 当前装备），不另调一个黄。

## 5. 实现（`src/ui/hotbar.js` 单文件）

1. 新增常量：`PLACE_CELL_GAP = 8`、`CELL_BORDER_PLACE = '#FFFF00'`，
   以及指示格的浮雕串（白色内描边换成黄，斜面两层不变）。
2. 9 格循环之后追加第 10 个 cell：`id="mc-hotbar-place"`、`marginLeft = 8px`、
   边框恒黄、**不建数字 label**（它没有序号）。图标 DOM 与其余格同规格（40px）。
3. `itemAtPlace()`：有 `inventory` 时读 `getSelected()`（空槽 → null）；
   无 `inventory` 时退回 `items[0]`（纯展示场景与既有单测口径）。
4. **构造期当场画一次**指示格图标（同 `mount()` 那类教训：不能等第一次变化才画）。
5. `update()` 里在既有内容同步之后加一次字符串比较 + 变化才写 background（零分配）。
   高亮分支仍只遍历前 9 格，**指示格不参与选中切换**（它恒黄）。
6. `pointer-events` 继承栏的 `none` ⇒ 天然不可点，无需额外守卫。

**不做的事**：不碰 `player.js` / `inventory.js` / `game.js`（装配段已经把 `inventory` 传进来了，
`update()` 每帧调用已接线）。

## 6. 既有判据的连带更新（按新事实，不放宽）

- `tests/m3-hud.spec.mjs`：`querySelectorAll(':scope > div')` 改成只数可选格
  （`:scope > div:not(#mc-hotbar-place)`）⇒ 仍钉 9；**另加**指示格断言：存在、边框黄、
  图标 background 等于 `inventory.getSelected().item` 对应的 manifest 串。
- `tests/m3-1-inventory.spec.mjs`：`children.length` 改成扣除指示格后仍为 9；
  「全格无高亮」的两处遍历排除指示格（否则恒黄 ⇒ 该用例必红）；
  **另加**「点第 10 格以后的槽 → 指示格图标跟着换」的正向判据（等帧，同既有 flaky 教训）。
- `tests/boss-hint.spec.mjs` / `tests/water-reflect.spec.mjs`：只读栏的 boundingRect，
  栏**高度不变**（仍 44+padding+border）、底边不变 ⇒ 结构上不受影响，跑一遍确认。

## 7. 验证口径（最小充分集）

1. `npm run check`（arch + data + lint）；
2. `npx playwright test tests/m3-hud.spec.mjs tests/m3-1-inventory.spec.mjs`（消费方）；
3. `npx playwright test tests/boss-hint.spec.mjs -g "走进高台地带"`（栏上方间距）；
4. **负向验证**：把指示格的数据源从 `getSelected()` 改成恒 `slots[0]`，
   新增的「点第 10 格以后 → 图标跟着换」必须**真红**；用 `cp` 副本还原，不用 `git checkout`。

不跑 `npm test`（本改动不是全局基础设施）；不跑 bench（未碰热路径，
新增成本 = 每帧一次字符串比较）。

### 7.1 实测结果（2026-12-02）

- `npm run check` **exit 0**（`[测试注册] 174 个文件全部已注册`、`[测试分档]` 双向钉住；
  lint 259 warnings = 既有基线，改过的 3 个文件单独 eslint **exit 0 零 warning**）；
- `m3-hud` + `m3-1-inventory` **9 passed（37.3s）**；
- `boss-hint -g "走进高台地带"` **1 passed**（栏高度与底边未变 ⇒ 间距 ≥10px 仍成立）；
- **负向 2/2 真红**：N1「指示格图标必须是选中方块」值不符
  （Expected `-492px 0px` / Received `0px 0px`）；N2「数字键换格后跟着换」恒假超时。

### 7.2 ☠️ 本轮踩到的测量坑（已实测定性，勿重踏）

初版拿**背包槽的图标**做等待参系 ⇒ 恒假超时。探针读实际值定位：

| 元素 | 尺寸档 | 实测 background 位置 |
|---|---|---|
| 指示格 | hotbar（40px） | `-492px 0px` |
| 背包槽 | inventory（32px） | `-806px -287px` |

`src/tests/test-ui.js` 明写「两套尺寸的 CSS 串必须不同」—— 两档裁剪坐标本就不同，
拿其中一档当另一档的参系是**恒假条件**。同理不能拿快捷栏第 idx 格做参系（只有 9 格，
idx=12 不存在）。正解：参系取 **hotbar 档 manifest 串**，并经浏览器 CSS 解析归一化后比。

## 8. 已知取舍（我的判断，可推翻）

- **窄屏：用户明确豁免**（2026-12-02 批准时：「不用考虑窄屏，全部正常显示即可，
  不要考虑屏幕放大缩小」）⇒ **本轮零响应式处理**，不加 media query、不缩图标。
  栏宽 418 → 470px（9×44 + 8×2 gap + 2×2 padding + 2×2 border = 418，加 8 缝 + 44 格）。
  `display:flex` 无 `nowrap`，390 宽视口下仍会折行（改动前 418 就已折，属既有行为）。
  ⇒ **不跑 `water-reflect` 的四视口布局用例**（它钉的是窄屏不重叠，已被用户豁免）。
- **`selectPlaceable()` 测试通道**（`_selectedPlaceable`）优先级高于背包槽，
  但它不是玩家路径（无 UI 入口）。指示格**只反映背包选中槽**，不为它开分支 ——
  若将来给它做 UI，再让指示格读同一份权威。
- **`selectPlaceable()` 测试通道**（`_selectedPlaceable`）优先级高于背包槽，
  但它不是玩家路径（无 UI 入口）。指示格**只反映背包选中槽**，不为它开分支 ——
  若将来给它做 UI，再让指示格读同一份权威。