# MineJS（Minecraft-by-fable-5）迁移调研与进度对照

> **性质**：调研报告（只读勘察 + 逐条 grep/读实现核对，**未改动任何引擎代码**）
> **上游**：`~/ttt/mc/Minecraft-by-fable-5`（MineJS，RobinVico，**MIT**，零依赖原生 WebGL2，16 个 js / 8594 行）
> **首版调研**：2026-11-29（会话产出，当时未落盘）
> **本次复核并入档**：2026-11-30
> **审查基线**：分支 `feat/native-biome-and-mobs` @ **`c65ea93`**（`fov default value 70 -> 73`，2026-11-30 11:44:41 +0800）
> **工作树状态**：核对时另有 4 个文件未提交（`player.js` / `voxel/block-support.js` / `tests/index.html` / `tests/test-block-support.js`）+ 未跟踪 `src/player/attach-ray.js`、`src/tests/test-ladder-place.js`（梯子附着扫描，属另一 Epic）。**下文所有「已迁移 / 未迁移」判定均以 `c65ea93` 的提交内容为准**，未提交部分单独标注。
> **姊妹报告**：[`tectonic-terrain-migration-survey.md`](tectonic-terrain-migration-survey.md)（地形上游）· [`opuscraft-terrain-migration-survey.md`](opuscraft-terrain-migration-survey.md)（地形上游 + 挖块特效）· [`minecolonies-migration-survey.md`](minecolonies-migration-survey.md)（建筑蓝图上游）
> **定位差异**：那三份是「能不能搬」的选型报告；**本份是「搬了没有」的进度对照** —— 上游是完整游戏而非数据包，故按能力清单逐条核对落地状态。

---

## 0. 结论摘要

**上游与本仓互补而非重叠**：它把**原版生存玩法闭环**做全了，本仓把**渲染与引擎架构**做深了。
它没有任何 Worker / 阴影 / 雨 / 反射 / TSL / 后处理（grep 全零），全主线程；
本仓没有生存、合成、掉落物、流体、世界 tick。

**已迁移的是「内容层 + 两条机制」，未迁移的是「生存闭环 + 世界动力学」整块。**

截至 `c65ea93`：

| 分类 | 已迁移 | 未迁移 |
|---|---|---|
| A 引擎 | — | skylight 遮挡（代码在仓库，零调用） |
| B 玩法 | — | 挖掘进度/工具/耐久、掉落物、合成/熔炉/箱子、生存数值、物品消耗 |
| C 世界动力学 | 支撑检查 | 世界 tick / 随机 tick、流体、重力方块、爆炸抗性、TNT 引信 |
| D 内容 | 3 个 native biome、20 方块 + 3 变体叶、猪牛羊、苦力怕玩法层、4 张皮肤 | 矿脉、积雪层生成、光照驱动刷怪、海洋/沙滩 biome |
| E 手感 UI | （F3 等价物已有） | 第三人称、潜行、疾跑、滚轮、Q 丢弃、空间音频、逐材质音效、生成式音乐、成就、多世界存档、暂停/死亡界面 |

**⚠️ 三条「已交付但实际不可达」的缺口**（本次复核发现，详见 §2）：
苦力怕无生成入口 · FOV 滑块只做了默认值 · 小麦 8 阶段贴图只接了第 8 张。

⚠️ **一处上游文档不可信**：README 宣称「洞穴与**峡谷**」，`js/` 里 `ravine|峡谷|canyon`
**零命中** —— 别按它去找峡谷实现。

---

## 1. 已迁移（逐条附证据）

| 调研条目 | 落地情况 | 证据（`c65ea93`） | 提交 |
|---|---|---|---|
| **D. 4 个 native biome** | ✅ **3 个**（雪原 / 针叶林 / 桦木林）。山地按用户 2026-11-29 裁定**整档删除**（悬崖过多） | `src/gen/native-biome.js` 的 `NATIVE_SET` 三项；`gen/terrain.js` 的 `SURFACE_BY_BIOME` 三档；`gen/structures/vegetation.js` 三档独立植被分支 | `d867dff` / `0c1332f` |
| **D. 22 种零对应方块** | ✅ **20 种注册 + 3 档云杉变体叶**（共 **182** 方块 / **172** 背包项）。树叶复用既有 13 种（用户裁定，cutout 余量只 6.17 MiB） | `voxel/blocks-data.js` 23 个 `native_*`；`assets/textures/native_blocks.meta.json` **38 张 tile** | `1f7db62` / `b214229` / `0c1332f` |
| **C. 支撑检查** | ✅ 火把贴墙 / 梯子附着 / 植物基质 / 蘑菇，挂 `WorldEditor.setBlock` 之后的邻居传播（唯一写入口） | `voxel/block-support.js`（`SUPPORT_RULES` / `supportSatisfied` / `unsupportedNeighbors`）+ `core/world-editor.js` 传播 | `226c0ba` |
| **D. 被动生物猪牛羊** | ✅ wander + flee + 悬崖检查 + 自然刷怪（白天 / 草族地表 / 两格严格 air）+ 留尸倒地 + 四条伤害路径 | `entities/passive/{config,agent,system,spawner}.js`、`render/passive-{geometry,renderer}.js`、`core/game.js` 的 `_updatePassives` | `b69bd32` / `2a70c7d` / `9d61499` / `8c06898` |
| **D. 苦力怕** | ⚠️ **玩法层完成，但游戏里出不来**（见 §2.1） | `entities/creeper/{config,agent,system}.js`、`render/creeper-renderer.js`、五条接线齐备 | `0ef9043` / `871f377` / `d8c0807` |
| **E. 生物皮肤素材** | ✅ 4 张（pig / cow / sheep / creeper），从上游 `textures2.js` 的 `paintRegions` 语义烘焙 | `assets/mobs/{pig,cow,sheep,creeper}.png` + `skins.json`、`tools/bake-mob-skins.mjs` + `mob-skin-fingerprint.mjs` | `cffbf92` |

**额外落地（原调研未列，来自后续实玩反馈）**：

| 能力 | 证据 | 提交 |
|---|---|---|
| 梯子贴墙几何 + 上下攀爬 | `blocks-data.js` 的 `native_ladder` `climb:true` + `geometry:"ladder"`；`player/physics.js` 读 `registry.climbTable` | `9c07bfc` |
| 玩家亚体素碰撞（薄雪层 / 台阶按真实占据空间） | `mesh/mesher.js` 的 `collisionBoxesOf` / `rotateCollisionBoxes`，`player/physics.js` 消费 | `005f701` |
| 桦木 / 针叶树冠分档造型 + 云杉 4 档叶色 | `vegetation.js` 的 `spruceCrown` / `birchCrown` + `SPRUCE_LEAF_VARIANTS` | `0c1332f` |
| FOV 默认 70 → 73 | `core/game.js` 相机构造 | `c65ea93`（**滑块未做**，见 §2.2） |

---

## 2. 已交付但实际不可达的三条缺口（优先修）

这三条的共同形态是**数值判据全绿而玩家体验缺失** —— 属 `docs/pitfalls.md` 记的「静默失效」类。

### 2.1 苦力怕没有生成入口 ☠️ → **已闭合（2026-11-30）**

> **状态更新**：本节描述的缺口已由
> [`2026-11-30-creeper-spawn-entry-design.md`](superpowers/specs/2026-11-30-creeper-spawn-entry-design.md)
> 闭合 —— `V` 键生成 + 巢穴每 5 只丧尸插 1 只苦力怕 + 上限 20 + UI 两处名单。
> 下文保留作为**当时的实测记录**（方法论教训见 §7）。

- `creepers.spawn` 在**生产路径零调用**：`src/` 全仓只有 `tests/creeper.spec.mjs` 三处调用它。
- 自然刷怪编排 `_updatePassives` **只管 passive**，没有 creeper 分支。
- 巢穴 `_spawnAlternating` 的 `services` 只有 `{ soldier, zombie }`（权威在 `nest-config.js` 的 `NEST.spawnOrder = ['soldier','zombie']`）。
- 没绑调试键（`player.js` 只有 `KeyX` 丧尸 / `KeyC` 士兵 / `KeyB` Boss / `KeyR` 切枪 / `KeyF` 矿车）。
- 面板 / URL / `main.js` 里 `creeper` 零命中。

⇒ **当时交付的是「能被测试驱动的苦力怕」，不是玩家能遇到的苦力怕。**（已于 2026-11-30 修复）
上游对照：`js/entities.js` 的敌对刷怪 `spawnMob(Math.random() < 0.7 ? 'zombie' : 'creeper', …)`，
即上游苦力怕与丧尸**共用同一个夜间刷怪器**（本仓的丧尸走巢穴，语义不同）。

**两条候选修法**（下一步 Epic，本文档只做登记）：
- **A 绑调试键**（照 `KeyX` / `KeyC` 手法）—— 不碰任何既有冻结口径，最省。
- **B 接进巢穴 `_spawnAlternating`** —— 会改既有刷怪节律（`NEST.spawnOrder` 与 8 秒节流是冻结口径），须先裁定。

### 2.2 FOV 滑块只做了默认值

`c65ea93` 只把相机构造的 `70` 改成 `73`。设计稿
[`2026-11-29-fov-slider-design.md`](superpowers/specs/2026-11-29-fov-slider-design.md) §4 要求的
`DEFAULT_FOV` / `clampFov` / `settings.fov` / `?fov=` / `Game.setFov` / 面板行 **全部零命中**。
且字面量写法违反该设计稿自己写的红线 1（「构造相机时读 `settings.fov`，不写字面量 70/73」）。

### 2.3 小麦 8 阶段贴图只接了第 8 张

`native_blocks.meta.json` 里 `native_wheat_0..7` **8 张全烘了**，
但 `voxel/faces-data.js` 的 `native_wheat` 恒指 `native_wheat_7`
⇒ 其余 7 张永远上不了屏。生长逻辑属世界 tick（§3.C），未做。

---

## 3. 未迁移（按原调研分类，逐条核对）

### A. 引擎层

- **skylight 遮挡** —— `mesh/lighting.js` 的 `computeSkylightColumn` **无条件把整列写成 15**，
  带遮挡的 `computeSkylightColumnOccluded` **全仓（含 tests/tools）零调用**。
  后果：洞穴、室内、树冠下与露天一样亮，立体感全靠 `hemi-shade` / `sun-shade` 事后补。
  上游 `js/lighting.js` 是完整实现：天光垂直遇 opaque 停、**分级 opacity**（水 2 / 树叶 1，
  本仓只有 0/1 二值）、BFS **增/减双向**传播（本仓删光源不做增量降光，靠区域重算兜底）、
  跨列边界交换、爆炸后区域重算。
  ⚠️ 原调研标 🟢 第一位，**至今未动**（用户裁定「本批不做光照驱动刷怪」时一并搁置）。

### B. 玩法层（整块仍缺，grep 确认零命中）

| 能力 | 上游实现 | 本仓现状（`c65ea93`） |
|---|---|---|
| 挖掘进度 / 硬度 / 工具等级 / 耐久 | `player.js` 的 `breakTime()` 全套 MC 公式 + 10 阶段裂纹 overlay | `breakTime` / `hardness` 零命中；`digBlock()` 只在 mousedown 触发一次，一击即删；`blocks-data.js` 无 `hard/tool/tier` 字段 |
| 裂纹动画 | 10 张 crack tile | `crack` 命中的全是 `cracked_stone_bricks` **方块名**，不是挖掘裂纹 |
| 掉落物实体 | `spawnItem/itemTick`：磁吸 2.2 格、同 ID 合并、5min 过期 | 无 `item` 实体类型；猪牛羊被打死只倒地 + 碎块爆散，**不掉肉/皮革/羊毛**（当轮明确裁定） |
| 合成 / 熔炉 / 箱子 | **21 条 shaped + 7 条 shapeless**（含 5 材质 × 5 工具循环生成）、**11 条熔炼**、燃料/进度/lit 态、27 格箱 | `smelt` 零命中；`native_furnace` / `native_crafting_table` 是**装饰方块**（用户裁定「只做方块本体」） |
| 生存数值 | 饥饿/饱和度/氧气/摔落/溺水/岩浆着火/仙人掌/饱食回血/死亡掉落重生 | `hunger` / `oxygen` 零命中；`player/health.js` 仍「只扣血不死亡」（用户 2026-11-05 裁定） |
| 物品消耗 | 真实扣 count | `DEFAULT_INVENTORY_COUNT = 1500` 创造无限 |

### C. 世界动力学（本仓世界仍是**静态**的）

`randomTick` / `fluidUpdate` 在 `src/` **全零**。上游有：

- **20Hz 世界 tick + 随机 tick**（`world.js` 的 `randomTickColumn`）：
  草蔓延 / 树苗成树 / 树叶腐烂 / 小麦 8 阶段 / 仙人掌长高 / 雪融化 / 冰化水。
- **流体**：水 7 格、岩浆 3 格、垂直无限、2 源造水、水遇岩浆→黑曜石/圆石、铁桶取放。
  ⚠️ 本仓 `lava` 至今 **`solid:true`**（实心方块）。
- **重力方块**（沙/沙砾下落实体，沙砾 10% 掉燧石）。本仓 `gravity` 命中的全是**实体物理**，无方块下落。
- **爆炸抗性**：上游逐方块 `resist` + 距离随机衰减；本仓 `resist` 零命中，`voxel/explosion.js` 是固定 3×3×3。
- **TNT 引信实体**（80 tick 抛物线 + 闪白 + 冒烟）；本仓立即炸（`onIgniteTnt → explodeTnt`）。

### D. 内容层

- **矿脉**：`vein` 零命中。`gen/terrain.js` 仍 `r < 0.01 ? goldId : stoneId` **单档散点**。
  上游是煤 16 次 y5-80 / 铁 12 次 y5-54 / 金 2 次 y5-30 / 钻 1 次 y5-15 的随机游走团。
  ⚠️ `native_coal_ore` **只进背包不生成**。
- **积雪层生成 + 冻湖**：`native_snow_layer` 在 `src/gen` **零命中** ——
  雪原只有 `snow_grass` 地表，没有上游那层薄雪（上游 `worldgen.js` 对 cold biome 逐格铺 `SNOW_LAYER`）。
  ⚠️ 方块本身 + 亚体素碰撞都已就绪，**只差 `fillColumn` 里一个判定**。
- **光照驱动刷怪**（light ≤7、敌对上限 12 / 被动 10、白天燃烧、远距 despawn）：
  本仓丧尸靠巢穴定时刷；`passive-spawner.js` 明确注明**判据不得读 skylight**（恒 15 零判别力）。
  被动生物已有 `despawnDistance: 60` 与 `maxAlive: 10`，**这两条算已对齐**。
- **海洋 / 沙滩 biome**：`gen/noise.js` 只 5 档（PLAINS/FOREST/DESERT/AZALEA/SWAMP），无 OCEAN/BEACH。

### E. 手感与 UI

| 能力 | 本仓现状 |
|---|---|
| 第三人称（F5/V + 射线防穿墙） | `thirdPerson` 零命中 |
| 潜行防掉边缘（`hasSupport`） | `sneak` / `crouch` 零命中；Shift 在地面无位移语义（飞行态是下降、攀爬态是悬停） |
| 双击 W 疾跑 | 无 sprint 态，`physics.js` 的 `SPEED = 8.0` 恒定 |
| 滚轮切格 | `player.js` 只有 `Digit` 分支，无 wheel/deltaY |
| Q 丢弃（Ctrl+Q 丢整组） | `KeyQ` 零命中 |
| **空间音频** | `PositionalAudio` 零命中；`render/audio-manager.js` 只有 `AudioListener` + 无位置 `THREE.Audio`。上游是 `1/(1+d*0.13)` 衰减 + StereoPanner 方位 |
| **逐材质音效** | 仍统一 dig/place 音；上游是 8 材质 × dig/break/place/step 的 WebAudio 合成参数表 |
| 生成式五声音阶音乐 + 洞穴环境音 | 本仓是单曲 `bgm.mp3` 循环（v1.63） |
| 成就系统（9 条） | `achievement` 零命中 |
| 多世界存档管理 | `save/persistence.js` 写死 `key:'main'` |
| 暂停 / 死亡 / 标题界面 | 无（设置面板不算暂停） |
| F3 调试 | ✅ **等价物已有**：`ui/coords-hud.js` + `core/perf-hud.js` |

---

## 4. 明确不建议迁（原调研 🔴，本次复核仍成立）

| 项 | 理由（实测） |
|---|---|
| **逐顶点 biome tint** | 上游 `col.tint` 走顶点属性。按本仓真实 `CAPACITY` 与 `memoryStats` 公式实算：现状 **193.83 MiB**，**加 1 字节就到 200.30 MiB**，破 `m3-fullscene` 的 200 MiB 门（+3B RGB = 213.22）。替代路径是多套预烘 tint 贴图（已有 `grasstextures` 管线）。 |
| **真 Perlin 替换 `noise()`** | 本仓是 sin/cos 双层三角噪声。换掉会牵动 **40 个 `generateHeight` 消费方 + `render/ocean.js` 的 TSL 同构 + 全部结构选址重标定** —— 与 tectonic 报告记的是同一堵墙。⚠️ 批次一已用「独立 Perlin 斑块场只驱动后置细分」绕开（既有 `generateHeight` 逐位不变）。 |
| **生存数值全套** | 与用户「只扣血不死亡」裁定直接冲突，要做需**先推翻裁定**。 |

---

## 5. 可直接拿的素材（MIT，且上游是**程序化绘制代码**不是图片）

上游 `js/textures.js` / `textures2.js` 是 canvas 像素画源码，可转成本仓 bake 脚本产 PNG
（已有 `bake-procedural-textures.mjs` / `bake-native-blocks.mjs` 先例）：

| 素材 | 状态 |
|---|---|
| 20 种零对应方块贴图 | ✅ 已烘（`npm run nativeblocks`，38 张 tile） |
| 4 个生物皮肤 pig/cow/sheep/creeper + `boxUV()` MC 标准展开 | ✅ 已烘（`npm run mobskins`）；zombie 本仓早有 |
| **wheat 8 阶段** | ✅ 已烘，**未接线**（§2.3） |
| **crack 10 阶段** | ⬜ 未烘（`assets/textures/procedural/` 无 crack 文件） |
| **25 个工具图标**（5 材质 × 5 类型，ASCII art + 调色板）+ 25 个物品图标 | ⬜ 未取（依赖工具系统，属 §3.B） |
| 9×9 GUI 心 / 食物 / 气泡 | ⬜ 未取（依赖饥饿/氧气） |
| **音频合成配方**（8 材质噪声参数 + 20 种音效 + 五声音阶乐句生成器） | ⬜ 未取 |

⚠️ 上游 atlas 是 512² **无 gutter**、整图降采样 mip（README 说「按 tile 独立 mipmap」与代码不符）；
本仓是 2048² gutter 16 / `SAFE_MAX_MIP=4`。搬贴图时**只取 16×16 源图**，
atlas 排版仍走本仓 `build-atlas.mjs`，否则渗色。

⚠️ **烘焙 = 数据格式转换，不产生新美术资源**。音效类按用户既有裁定
（carbine / soldier 不烘焙、优先用现成文件）处理，新增材质音需单独确认。

---

## 6. 迁移优先级建议（2026-11-30 复核版）

### P0 — 收尾欠账（都是几十行，不新增系统）

1. **苦力怕生成入口**（§2.1）—— 已交付功能实际不可达，属静默失效。**用户已选定为下一步 Epic。**
2. **FOV 滑块补完**（§2.2）—— 设计稿已批准，实现只做了 1/5，顺带消掉字面量。
3. **小麦阶段接线**（§2.3）—— 8 张 tile 已烘，`faces-data` 按 meta 索引即可（生长逻辑属 P2）。

### P1 — 高性价比，独立可交付

4. **skylight 遮挡启用**（§3.A）—— 代码已在仓库，改调用点。
   ⚠️ 代价明确：动**全部 Tier 4 像素基线** + `genP95`，须按「重标基线而非放宽容差」处理；
   它同时是 P2「光照驱动刷怪」的前置。
5. **矿脉 `vein()`**（§3.D）—— 纯 gen 函数，`native_coal_ore` 已注册。须重测 `genP95`。
6. **积雪层生成**（§3.D）—— 方块 + 亚体素碰撞已就绪，只差 `fillColumn` 一个 cold-biome 判定。
   **观感收益/成本比最高的一条。**
7. **空间音频 + 逐材质音效**（§3.E）—— `AudioListener` 已在，换 `PositionalAudio` + 抄衰减/pan 公式。
8. **滚轮切格 / 第三人称 / 潜行防掉**（§3.E）—— 各几十行，无架构影响。

### P2 — 值得立项，需整块设计

9. **挖掘进度 + 裂纹**（§3.B）—— `breakTime` 纯函数 Tier 1 TDD + 10 张 tile 走现成烘焙管线。
   这是「生存感」的地基，也是工具等级/耐久的前置。
10. **掉落物实体**（§3.B）—— 走 `EntityManager`，守红线 1/6。合成/熔炉/农业整条链的前置。
11. **世界 tick + 随机 tick**（§3.C）—— 农业/树苗/草蔓延/树叶腐烂的公共底座。
    须先定「哪些格参与抽签」的成本口径。
12. **光照驱动刷怪**（§3.D）—— 依赖 P1-4。会改丧尸现有巢穴语义，需裁定共存还是替换。

### P3 — 大工程，需先裁定

13. 合成 / 熔炉 / 箱子（`blockEntities` 通道已有，但 UI 是全新面板层级，撞 UI 层级不等式）
14. 流体 + 重力方块（`lava` 要从 solid 改非实心，牵动**面剔除 / AO / blocklight / 炮塔 LOS 与弹丸阻挡**四项后果）
15. 生存数值全套（**先推翻「只扣血不死亡」裁定**）
16. 成就 / 多世界存档 / 暂停界面

**推荐路径**：先清 P0 三条 → P1-4（skylight）→ P1-6（积雪）→ P1-5（矿脉）。
这三条合起来把「新 biome 看起来像原生 Minecraft」补齐，且都不新增架构。
P2-9（挖掘进度）是下一个真正的 Epic 起点。

---

## 7. 方法论与未核边界

**本次复核做了什么**：以 2026-11-29 会话产出的原调研为基准，对 `c65ea93` 逐条
`grep` + 读实现核对。**未跑任何测试、未跑 bench、未做像素实测** —— 所有判定都是
**静态代码事实**（某函数是否存在 / 某调用点是否接线 / 某常量取值）。

**因此下列结论本报告给不出**，需要时另做实测：

- 已迁移部分的**性能与容量现状**（`genP95` / 三通道 MiB / draw call）——
  批次一计划里记的是**当时的**实测值，不代表 `c65ea93`；
- 已迁移部分的**观感正确性**（Tier 4 像素）—— 用户实玩验收状态见 `docs/roadmap.md` 版本表；
- 上游玩法数值的**逐项精度核对**（如 `breakTime` 公式与 MC 原版的偏差）。

**一条方法论教训（本次复核踩到）**：判断「某能力已迁移」不能只看
「模块存在 + 单测全绿」—— 苦力怕三件套（config/agent/system）+ 渲染器 + 皮肤 + 五条伤害接线
**全部齐备且测试通过**，但**没有任何生产调用方**。
**必须额外 grep 一次「谁在生产路径上调用它」**，否则会把「能被测试驱动」误判成「玩家能遇到」。