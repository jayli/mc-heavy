# 轨道穿透放置 + 背包单一轨道物品（平面横贴图）

> **日期**：2026-12-04 · **分支**：`feat/rail-attach-and-minecart`
> **前置**：`2026-12-04-rail-attach-simplified-design.md`（轨道贴顶面薄片 + 邻居自动连接，已交付 `b9397f8`）
> **用户原话**：「和梯子一样，十字准心对准轨道方块的空白位置，穿过轨道方块的空间，一直达到
> 十字准心对准的实心方块，在那个实心方块上面放置轨道方块」+「背包里只留一个普通的轨道方块，
> 显示不要用立体方块，就和梯子类似，显示一个轨道的贴图（最好是横着的）」+「挖弯轨掉直轨，按原版口径」

---

## 1. 意图与为什么

铺长轨时，准心视线必然掠过**已铺好的轨道**。当前主射线「非空气即命中」⇒ 命中沿途轨道格
⇒ `prevPos` 把新轨道放到**那格轨道的上方**（悬空，随后被支撑规则掉落），玩家无法连续铺轨。

梯子已在 2026-11-30 解决过同形问题（`attach-ray.js`）。本轮把同一语义延续到轨道。

背包侧：自动连接已能按邻居推导直/弯，玩家**不需要**手动选弯轨 ⇒ 两个物品是冗余入口。

## 2. 现状（实测，非推断）

| 事实 | 证据 |
|---|---|
| 梯子穿透逻辑**已存在**，独立于主射线 | `src/player/attach-ray.js`：`occludes = (bid) => solidTable[bid] === 1`，止于第一个实心格 |
| 分流点 | `player.js:1446` `SUPPORT_RULES[name] === 'wall'` |
| ⚠️ 梯子那条**只认侧面** | `attachmentMeta` 拒顶/底面 ⇒ 轨道要顶面，**不能直接复用同一函数** |
| ☠️ 两个轨道方块**就是现行轨道本体** | `rail-shape.js` 的 `RAIL_SHAPE_TABLE` 6 档全部映射到它们 |
| ☠️ 删它们会**清空旧存档** | 下标 125/126，后面还有 64 个 ⇒ id 前移 ⇒ `game.js:697` 前缀指纹不成立 ⇒ `clearAllEdits()` |
| 背包物品是**派生**的 | `inventory.js:181` `registry.all() − NON_PLACEABLE − HIDDEN_FROM_INVENTORY − front` |
| 平面图标机制**已存在** | `icon-fingerprint.mjs:85` `FLAT_BLOCKS`（含 `native_ladder`）+ `bakeFlatIcon()` |
| 轨道源图是**竖**向 | `sand_train_track.png` alpha 实测：两条竖线在 x=2,3 / x=12,13 ⇒ 横图需转 90° |
| ⚠️ **创造模式无掉落物系统** | 全仓无 `addItem` / `dropItem` / 拾取入包路径 |

## 3. 目标 / 非目标 / 反目标

**目标**
1. 准心穿过沿途轨道（及一切非实心方块），在第一个**实心方块的顶面**上放轨道。
2. 背包只出现**一个**轨道物品（直轨），图标是**平面横贴图**。
3. 挖弯轨后原位重放得到**直轨物品**语义（原版口径，见 §4.3）。

**非目标**
- 不删任何方块声明（会清档，见 §2）。
- 不做坡道 / 不做转弯动画（前置设计已裁定）。
- 不动主射线（挖放方块的权威；上一轮实测「主射线穿透轨道」会让命中点从 1.83 跳到 4.78 格外）。

**反目标（技术上成立也算失败）**
- 铺轨落点悬空（支撑规则会掉落 ⇒ 玩家看到轨道放下去就消失）。
- 自动连接被破坏（6 档推导仍以 `RAIL_SHAPE_TABLE` 为唯一权威）。
- 旧存档玩家建造被清空。

## 4. 方案

### 4.1 采用：新增 `rail-ray.js`，与 `attach-ray.js` 同形但判顶面

**为什么不能直接复用 `findAttachmentCell`**：它的落点判据经 `attachmentMeta` 算 meta，
而后者**拒顶/底面**（梯子是贴墙物）。轨道要的是顶面 ⇒ 语义相反。

**为什么不写第二份 DDA**（红线 6）：仍调同一个 `raycastVoxel`，用 `onCell` 逐格回调
（`attach-ray.js` 与 `place-ray.js` 都是这个手法），只换判面逻辑。

新文件 `src/player/rail-ray.js`：
```
findRailCell(world, registry, origin, dir, opts) →
  { hit, placeCell?, support?, normal? }
```
判据（缺一不可）：
1. 遮挡判据 = **只看实心**（`solidTable[bid] === 1`）⇒ 轨道/藤蔓/花草/梯子/水一律穿透；
2. 命中面必须是**顶面**（法线 `[0,1,0]`）—— 侧面/底面无处铺轨；
3. 落点 = 命中格**正上方**一格；不是相机头格；
4. 落点已有**同种轨道** ⇒ 拒放（避免重写，与梯子 ③ 同口径）；
5. 落点被草/花/藤蔓占着 ⇒ 允许覆盖（与梯子、炮塔 v3.13 同口径）。

⚠️ **只认第一个实心面**，不合法即整次右键作罢，不继续往远处找（v2.54 修过的「就远」缺陷）。

`player.js` 分流：`SUPPORT_RULES[name] === 'rail'` → 走它，把 `a.normal` 传 `_placeSingle`。

### 4.2 背包单一物品 + 平面横图标

- `sand_train_track_corner` 加入 `HIDDEN_FROM_INVENTORY`（`inventory.js:49`，已有 7 项先例）。
  **方块仍存在**，自动连接照旧切换两个方块。
- `sand_train_track` 加入 `FLAT_BLOCKS`（`icon-fingerprint.mjs:85`）。
- **横贴图**：新增 `FLAT_ICON_ROTATE = { sand_train_track: 90 }`，`bakeFlatIcon()` 按它旋转采样。
  ⚠️ 指纹必须同步算旋转（`icon-fingerprint.mjs` 与烘焙脚本**取图口径必须一致**，
  该文件头已记两次实测踩坑：假阳/假阴）。
- 重烘 `npm run icons`（产物 + 指纹）。

### 4.3 「挖弯轨掉直轨」在本仓的落地

☠️ **本仓创造模式没有掉落物/拾取系统**（§2 实测）⇒ 原版「掉落物归一」无处可挂。
本轮把它落在**唯一真实存在的等价语义**上：

**挖弯轨 → `lastRemovedBlock.id` 记为直轨 id** ⇒ 原位重放（`getPlacementOrientation`
分支②：x/y/z/id 四者全等）时，玩家手里选中的直轨物品能匹配上，得到「挖掉再放回去」的连续手感。

⚠️ 这是我的判断而非用户原话的逐字实现，**理由**：无掉落系统时，「掉什么」在本仓唯一可观测的
后果就是原位重放的匹配。若将来做生存模式掉落，映射表 `RAIL_DROP_ITEM` 已是单一权威，直接复用。

新增 `RAIL_DROP_ITEM`（`rail-shape.js`）：两个轨道方块名 → `sand_train_track`。

## 5. 改哪些文件

| 文件 | 改什么 |
|---|---|
| `src/player/rail-ray.js` | **新增**：穿透非实心找第一个实心顶面 |
| `src/player/player.js` | `'rail'` 分流；挖轨道时 `lastRemovedBlock.id` 归一 |
| `src/player/inventory.js` | `HIDDEN_FROM_INVENTORY` += corner |
| `src/voxel/rail-shape.js` | += `RAIL_DROP_ITEM` |
| `tools/icon-fingerprint.mjs` | `FLAT_BLOCKS` += straight；+= `FLAT_ICON_ROTATE` |
| `tools/bake-icon-atlas.mjs` | `bakeFlatIcon()` 支持旋转 |
| `src/tests/test-rail-ray.js` | **新增** Tier 1 单测 |
| `src/tests/index.html` | 注册新单测 |
| `tools/test-tiers.mjs` | 分档登记 |
| `tests/minecarts.spec.mjs` | 穿透铺轨回归（真实右键入口） |
| `assets/icons-atlas.png` + `icons.json` | 重烘产物 |

## 6. 验证

- **Tier 1**（新纯函数）：TDD RED→GREEN；顶面/侧面/底面、穿透轨道、头格、已有轨道、覆盖花草。
- **Tier 2**：`npm run check`（图标指纹 + 物品计数 + 分档双向钉）。
- **消费方 spec**：`minecarts` / `minecart-render` / `interaction` / `place-fallback` / `unit-fast`。
- **Tier 4**：图标是平面横图 —— 读 `icons-atlas.png` 实测像素（铁轨两条**横**线），不宣称目视。
- **负向**：注掉「只认顶面」⇒ 侧面也能铺 ⇒ 断言必须真 FAIL；`cp` 还原 + sha256 核对。
- **存档兼容**：方块数与顺序**逐位不变** ⇒ 前缀指纹不变（`check:data` 已钉）。

## 7. 结果（实测）

### 7.1 门禁与测试

| 项 | 结果 |
|---|---|
| `npm run check` | **exit 0**，0 违规（含三条新门禁：直轨在背包 / 弯轨不在背包 / 归一映射） |
| 新单测 `test-rail-ray.js` | **13/13**；与梯子 27 例同批 **40/40 failed=0**（梯子是对照，证明未回退） |
| 图标像素门禁（m3-1） | **passed**：不透明 56.3%（透明底）、全宽枕木行 8/10、全高列 **0** |
| 消费方回归 7 spec | **36 passed / 1 failed** —— 唯一失败是既有 flaky，见 §7.3 |
| 负向验证 | 注掉「只认顶面」⇒ **3/3 真 FAIL**（侧面/底面/真实路径）；`cp` 还原 + sha256 核对 |
| 存档兼容 | `blocks-data.js` 与 HEAD **逐字节相同**，191 方块 / 下标 125,126 未动 ⇒ 零 id 移位 |

### 7.2 三个实测纠正（都不是靠推断）

1. ☠️ **图标首轮烘成不透明沙子立方体**：轨道 `faces-data` 的 **face0 是 `sand`**，轨道贴图在 face2。
   指纹照样写 `flat` 而数值判据全绿 ⇒ **只有读真实 atlas 像素才抓到**。已显式 `FLAT_ICON_TILE`。
2. ☠️ **方向判据首轮写反**：横轨是**枕木沿 x 贯穿整宽**（全宽行 8 / 全高列 0），
   我最初断言「全高列 > 全宽行」。实测每行/每列占用后纠正 —— 竖轨恰好相反，故本判据对旋转有判别力。
3. ☠️ **测试夹具瞄准向量过陡**：`dy=-1.62` 是**脚底到眼**的差，不是到顶面中心的差。
   实测 DDA 逐格打印发现 x=8 时射线已降到 y=0，从 stone **下方**穿过 ⇒ 6 例假红。
   正确值 `dy=-0.62`（顶面中心 y=2.0 − 眼 2.62）。**是夹具错，不是实现错**。
4. 附带：本仓玻璃叫 `glass_block`（不是 `glass`）；并补 `sand_slab`（solid=true/opaque=false）
   钉住「判据不是 solid&&opaque」。

### 7.3 既有 flaky（不修，只报告）

`tests/m3-2-orientation.spec.mjs` 的「draw 受控」在 216↔299 之间振荡。
**已定性为既有缺陷**：在 `git archive HEAD` 的干净副本上单跑同样 FAIL
（`draws=[297,216,299,216,216,299,216,216]`），该 spec 不 import 本轮任何改动模块，
且其注释已记「全量回归负载下会因此失败」。**未改阈值**。

### 7.4 未做

- **方案 C（按方块形状裁剪射线）**：原版语义，能同时消除轨道与梯子的瞄准干扰。
  本仓梯子实测**也没有**被主射线穿透（真实页面 `targetName=native_ladder`）——
  用户记忆中的是原版行为。属独立 Epic，需动射线核心与 4 类消费者。