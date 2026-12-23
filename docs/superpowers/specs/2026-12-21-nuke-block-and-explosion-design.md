# 核弹方块与核爆特效设计（2026-12-21）

## 背景与目标

用户需求：「我想增加一个核弹方块，方块你来设计样式并烘焙，不要异形方块，你主要设计贴图，是一个实心方块，然后设计一个核弹爆炸的特效和周围方块大面积被炸消失的特效逻辑」；随后确认「要过程感，参数你看着定，要有蘑菇云的过程」并选定三条方案（A/A/A）：
- 蘑菇云特效：**A 现有渲染管线程序化生成**（零新增贴图）。
- 大面积方块消失：**A 按球壳分帧删除**（过程感、不卡帧）。
- 引爆方式：**A 5 秒引信**（点燃后有逃跑 + 回望的窗口）。

要交付的三件事：
1. 一个不可异形的实心 `box` 方块 `nuke`，六面贴图由烘焙脚本程序化绘制并入库（不是外部素材转换）。
2. 5 秒引信 → 引爆 → 椭球范围方块在约 1.6 秒内按球壳由内向外逐帧消失。
3. 约 8 秒的蘑菇云过程特效：白热闪光 → 火球 + 地面冲击环 → 烟柱上升 + 顶部摊开成蘑菇帽 → 冷却、消散。

## 非目标

- 不做核辐射残留 / 辐射伤害 / 永久焦土 / 方块烧焦状态（无新方块、无持久化状态）。
- 不接入通电网络（`power-switch-wire` 的末端类型仍只有 `firework_block` / `tnt`；核弹不响应引线开关）。
- 不改 `tntDamage` 开关的语义，也不给核弹加设置项（见 §5「不受 tntDamage 门控」）。
- 不做玩家死亡界面 / 重生（当前阶段血量到 0 即停在 0，核弹只是新的伤害源）。
- 不销毁未加载（非 ready）column 里的方块 —— 爆心附近未加载列保持原样（见 §4.4）。
- 不做音效烘焙（沿用库内现成音效，零新增素材）。

## 现状与约束

- 唯一世界写入口是 `WorldEditor.setBlock` / `setBlocks`（红线 1）；`setBlocks` 已有批量事务 + 支撑/轨道/引线传播 + 异步入 light 队列 + 异步 REMESH（不阻塞主线程 mesh）。
- 统一不可破坏门控是 `registry.isIndestructible(id)`（基岩、`playground_block`/`playground_center_block`）；`WorldEditor` 自身只额外拒写基岩。
- 新方块必须**末尾追加**到 `BLOCKS`（当前 346 项 → 347；插中间/删除会让既有 id 前移 ⇒ 旧存档玩家建造被清空，见 `docs/pitfalls.md` 末尾追加方块节）。
- 贴图放进 `assets/textures/` 后被 `build-atlas` 递归扫描；新增方块的图标由 `npm run icons` 按 `faces-data` 派生，`check:data` 用指纹抓过期。
- 粒子池 / 特效渲染器的硬约束（多次实测）：空闲 `visible=false` 回归 draw call 基线、不进透明排序（水 0 < 海面 1 < 曳光 2 < 特效 3）、每帧零分配、时间基准 `performance.now()`、`vec3(new THREE.Color())` 在 WebGPU 输出纯黑要用 `vec3(r,g,b)`、逐实例属性 ≤7 个（+position = 8 上限）、暖色壳/烟用 `NormalBlending`（additive 会把橙洗成白）。
- `tests/enemy-wiring.spec.mjs` 的「溅射中心」门锁定 `_cinderBlast` 里按实体类型取中心高度的三元链（第五处同构链，见 `docs/pitfalls.md`）。

## 方案选择

| 维度 | 采用 | 否决的方案与理由 |
|---|---|---|
| 蘑菇云 | **A 程序化 TSL + 现有渲染管线**：闪光球 + 爆壳 + 地面冲击环 + 一个 billboard 烟粒池（柱 + 帽），零新增贴图 | B 烘焙 2D 序列帧：任何角度都是平面，没有烟团立体层次，还要新美术。C 体积烟模拟：成本与现有架构都不合适 |
| 破坏方式 | **A 球壳分帧**：引爆帧收集候选格并按归一化半径排序，1.6s 内按 `outQuad` 前沿逐帧 `editor.setBlocks` | B 单帧一次删完：实测 R=24 约 **39,005 格**单帧 **≈ 88ms**（另一次 58~90ms 区间），卡顿且无过程感 |
| 引爆 | **A 5 秒引信 + 变密滴答声**，徒手单击 / 枪击命中 / 被爆炸波及（TNT・苦力怕火球等 `_applyExplosion` 路径）点燃 | B 按下即炸（同 TNT）：站得近只看得到白闪，看不到蘑菇云 |

## 设计

### 1. 新方块 `nuke` 与贴图

**声明（`src/voxel/blocks-data.js` 末尾追加）**

```json
{"name":"nuke","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"}
```

- `geometry:'box'` 整格实心（用户明确「不要异形方块」），`orientationModes:0`（无朝向，同 `tnt` / `firework_block`）。
- `faces-data.js`：面序 `0:+X 1:-X 2:+Y 3:-Y 4:+Z 5:-Z` ⇒
  `nuke: ['nuke_side','nuke_side','nuke_top','nuke_side','nuke_side','nuke_side']`（只有 `+Y` 那一位是 `nuke_top`，`-Y` 与四面都是 `nuke_side`）。
- `wet-material-data.js`：`nuke: WET_CLASS.METAL`（钢壳，与 `iron/gold_block` 同类）。
- 进背包：`buildItemNames` 按注册序自动带入（跟 `firework_block` 一样，不需改 `HOTBAR_ITEMS`）。

**贴图（16×16，程序化像素画，零外部素材）**

仓库没有对应上游素材（不是转换原版贴图），走 `tools/power-textures.mjs` 程序化画 `power_switch` 扳手的先例。

- `assets/textures/nuke_side.png`：深灰钢壳底（分层灰阶 `#2f343a`~`#6a717a`），四周 1px 深色轮廓 + 板缝与 4 颗铆钉高光；正中直径 10px 圆形辐射三叶标志（黄底 `#f2c21a` + 黑叶 + 黑圆环），上下沿各一条 2px 黄黑警示斜纹带。
- `assets/textures/nuke_top.png`：钢灰法兰外圈 + 4 颗铆钉；中间 4px 红色引信盖（`#b02020`，带 1px 暗红描边与左上高光）；盖心 2px 黑色引信孔。
- 烘焙脚本 `tools/nuke-textures.mjs` + `tools/nuke-textures-fingerprint.mjs`（照 `power-textures*.mjs` 手法）：确定性像素表绘制（无随机），产出两张 PNG + `assets/textures/nuke_textures.meta.json`（尺寸 / 不透明像素数 / 每图 RGB 均值 / 产物 sha256 / 参数指纹）。`npm` 脚本名 `nuketextures`。
- 之后必须 `npm run atlas` + `npm run icons`；`check:data` 新增 `[核弹贴图]` 环节（文件存在、16×16、256 全不透明、指纹与 meta 一致、`nuke_side` / `nuke_top` 已在 `atlas.json`）。

### 2. 常量与纯函数（`src/voxel/nuke.js`，同构纯函数，无 three / DOM）

**唯一权威常量**（渲染/游戏/测试共用，禁止另写字面量）：

| 常量 | 值 | 含义 |
|---|---|---|
| `radius` | 24 | 水平破坏半径（格） |
| `upRatio` / `downRatio` | 0.8 / 0.55 | 竖向半径 = `radius × ratio` ⇒ 向上 19.2、向下 13.2（碗形坑） |
| `fuseMs` | 5000 | 引信时长 |
| `blastDurationMs` | 1600 | 破坏前沿扩张总时长 |
| `damageMax` / `damageInner` / `damageRadius` | 150 / 6 / 24 | 伤害：`d ≤ 6` 满 150，`6 < d < 24` 线性衰减到 0，`d ≥ 24` 为 0 |
| `shakeRadius` | 64 | 镜头震动影响半径（`amount = clamp(1 − d/64, 0, 1)`，中心 = 1） |

`damageMax = 150` 的取值依据：普通单位血量 100（丧尸 / 士兵）/ 20（苦力怕）/ 8~10（被动生物） ⇒ 中心伤害 ≥100 才能在地面中心清掉它们；Boss（2000~3500）只受重创；玩家满血 40 被中心命中即归 0（不死亡，只红闪）。

**纯函数**：

- `ellipsoidRadius(dx, dy, dz)` → 归一化半径 `r`：`(dx²+dz²)/R² + dy²/Ry²` 开方（`Ry = dy ≥ 0 ? up : down`）。`r ≤ 1` 在破坏范围内；`r > 1` 越界。
- `blastFront(progress)` → `1 − (1 − t)²`（outQuad，`t` 钳在 `[0,1]`）：前 20% 时间冲掉 **36%** 半径（`1−0.8²=0.36`），前 50% 冲掉 75%（「冲击力」来自向外加速的扩张曲线；不是 outQuint 的 67%，那是 cinder 爆壳用的）。
- `fuseTickSchedule(fuseMs)` → 滴答时刻数组（毫秒）：`elapsed < 0.6 × fuseMs` 每 1000ms 一次；之后间隔 `max(80, (fuseMs − elapsed) × 0.25)`，严格递增且全部 `< fuseMs`。
- `damageAt(distance)` → `damageMax` / 线性 / 0，同上表。
- `collectBlastCells({ world, registry, center })` → `{ cells, chained }`：
  - 按 **column 边界循环**（`cx = floor((x−R)/16)..floor((x+R)/16)` 同理 z），只处理 `state === 'ready'` 的列，直接读 `col.blocks` typed array（不逐格 `getBlockId`，省掉 `columnKey` 字符串拼接与 Map 查找）；y 范围 `[cy−down, cy+up]` 再钳到 `[WORLD_MIN_Y, WORLD_MAX_Y)`。
  - 过滤：`id === 0`（空气）跳过；`registry.isIndestructible(id)` 跳过（基岩 / 创造台等保留）；`water` / `swamp_water` 跳过（不炸水：避免海岸炸穿后与海面平面错位）；`id === nuke` **不入删除列表**，进 `chained`（被引爆的核弹）。⚠️ `lava` **不跳过** —— 它是 `solid:true` 的自发光方块（id 93，不是流体），核弹会把它炸掉（有意；它只出现在结构里，不会因炸掉而与水体平面错位）。
  - 产物 `cells` 按 `r` 升序（桶排序：64 个等宽桶，O(n)），每项 `{x, y, z, r}`。
  - 实测（满石头世界、R=24、含列边界循环）：**39,005 格**（解析体积 ≈ 39,086，与实现一致）；收集 + 桶排 **≈ 1.1ms 预热后**（collect 0.58 + sort 0.53，30 轮均值；冷启动首次约 14.8ms）。
  - 破坏清单是**引爆帧的快照**：之后在球壳内新放置的方块不在清单里，不会被删；分帧期间某列被卸载（玩家跑远）时 `editor.setBlocks` 对那格返回 `column-missing` 跳过（不报错、不重试）。
  - **引信到期不重验方块是否仍是 nuke**（与 TNT 同口径，见 `docs/pitfalls.md` TNT 节）：引信期间该格被别人删掉，引爆照常发生（中心格已是空气，仍做破坏/伤害/特效）。

### 3. 引信与引爆（`src/core/nuke-system.js` + `player.js` / `game.js` 接线）

**`NukeSystem`（主线程服务，依赖注入 world / registry / editor + 回调）**

- `ignite(x, y, z, nowMs)`：该格是 `nuke` 且未在引信中 → 记入 `_fuses: Map<'x,y,z', {x,y,z,dueAt: nowMs + fuseMs, tickIndex}>` 并返回 `true`；否则 `false`（重复点燃不重置计时）。
- `update(nowMs)`（由 `Game._updateNuke` 每帧调用）：
  1. 推进引信：按 `fuseTickSchedule` 到点触发 `onTick(x,y,z,progress)`；`nowMs ≥ dueAt` 的项触发 `onDetonate(x,y,z,nowMs)` 并移出引信表。
  2. 推进进行中的爆炸：对每个 `active blasts` 项算 `t = (nowMs − startMs) / blastDurationMs`，`front = blastFront(t)`，从游标起把 `r ≤ front` 的格合成一批 `{x, y, z, id: 0}` 交给 `editor.setBlocks`；游标走完（或 `t ≥ 1` 时清空剩余）后移除该项。
     - 同一时刻允许多个爆炸并发（多个核弹/连锁），各自独立游标；`t ≥ 1` 的帧把余数一次性提交（保证一定删完）。
     - 每帧每爆炸只提交一次 `setBlocks`（已有批量事务 + 异步 REMESH，帧内不再另做 remesh）。
  - 实测（满石头世界 R=24、`outQuad`、60fps ≈ 96 帧）：77 帧有提交（实测另一次 95 帧有提交），总 CPU **≈ 81~86ms**，**单帧峰值 ≈ 2.0~4.3ms、p95 ≈ 1.6~2.9ms**；类地形量级（约 9,700 格）峰值 0.72ms。（两组数字来自不同实验，取值范围以「峰值 ≤ 5ms」为门。）
- `reset()` / `dispose()`：清空引信表与进行中爆炸（关卡切换/释放用）。引信与爆炸进度是**纯运行时瞬态，不落盘**（同 TNT 连锁队列：重进游戏不会续爆）。
- `debugState()` → `{ fuses, activeBlasts, cellsRemaining, detonated }`（只读测试钩子，同 `tntChainDebugState` 口径）。

**引爆数据层 vs 装配层（职责单向）**：`NukeSystem.detonateNow(x,y,z,nowMs)` 只做数据层（若该格仍是 nuke 则 `editor.setBlock` 清成空气 + `collectBlastCells` + `registerBlast` + `chained` 逐个 `ignite`，返回 `{center, cells, chained}`）；装配层 `Game._detonateNuke` 调它之后再做特效/伤害/音效/震屏。`Game.igniteNuke(x,y,z)` 是唯一公开点燃入口（返回 boolean 透传去重结果）。

**三条点燃路径**（与 TNT 同入口优先级链，`_scanInteractTarget` 在 `tnt` 之后加 `kind:'nuke'`）：

1. **徒手单击**（`Player._armDigBegin` 的 `hit.kind === 'nuke'` 分支，与 TNT 一样按下即点燃；`_digInteract` 也返回 true）→ `player.igniteNuke()` → `game.igniteNuke()`。
2. **枪击命中**（`weapon-controller._fireHitscan`：在 `hitId === registry.idOf('tnt')` 分支之后检查 `nuke`，命中即调注入的 `onIgniteNuke` 并直接返回，不走破坏分支；不受 `gunBlockDamage` 门控，同 TNT 口径）。`isWeaponDestructible` 对 `nuke` 返回 false（防止 MAG7 扫描把它直接删掉而不是点燃）。
3. **被爆炸波及**（`Game._applyExplosion`）：现有 5×5×5 连锁半径里再扫一遍 `nuke` → 逐个 `igniteNuke`；同时把 `destroy` 列表中的 `nuke` 过滤掉（`tntDamage` 开启时 TNT 也不该直接把核弹删掉，而是点燃它）。TNT、苦力怕、飞龙火球等所有走 `_applyExplosion` 的爆炸自动同口径。

**引信反馈**：`onTick` 播 `single-touch` 音效（库内现成素材，单声道、素材约 101ms），音量从 0.35 按进度升到 0.6；滴答声由疏变密（§2 的 `fuseTickSchedule`）。末段间隔 80ms 短于素材时长，`AudioManager` 的单声道 `cap===1` 路径会 `stop` 后重播（剪掉约 21ms）—— 听感是急促哒哒，刻意接受。方块本体不换贴图/不写 meta（无持久化状态）。

### 4. 蘑菇云特效（`src/render/nuke-fx*.js`）

**四个 mesh（全部空闲 `visible=false`、`renderOrder: 3`、加入 `_renderWaterReflection` 的 hidden 列表、`dispose()` 释放，零新增贴图、零新音频素材）**

| mesh | 手法 | 时间线（从引爆帧起） |
|---|---|---|
| **闪光球** `flash` | 球体 + TSL 白热自发光（`NormalBlending`，白→透明） | 0~380ms：半径 2 → 10 快速膨胀，前 80ms 保持白热，末段淡出 |
| **火球壳** `shell` | 复用 `cinder-fall-material.js` 已过像素实测的爆壳结构（噪声位移 + 硬阈值电弧 + fresnel rim，`NormalBlending` 保橙红色相） | 0~1300ms：半径 2.5 → 8.5，中心缓慢上浮 4 格，末段冷却变暗淡出 |
| **地面冲击环** `shock` | 水平朝上的圆环面片（`PlaneGeometry(2,2)` 缩放，`renderOrder` 同档），TSL 亮带随年龄外扩；**参数经世界半径归一** | 0~1000ms：世界半径 1.2 → **28 格**（`scale=30`，`vR∈[0,1.414]` ⇒ 归一化 front 从 `0.04` 走到 `0.933`，带宽 `0.04` ≈ 1.2 格），抬离地面 0.03 格（不得为 0，否则与地面共面被完全遮住） |
| **烟粒池** `smoke` | 单个 `InstancedBufferGeometry` 环形缓冲（容量 1600），billboard quad，5 个逐实例属性（aOrigin 3 / aVel 3 / aTime 2 / aSize 2 / aMisc 4，+position = 6 ≤ 8 上限），运动在 shader 里按时间解析求解；`NormalBlending` + `depthWrite:false` + `depthTest:true` + 噪声侵蚀边缘 | 见下 |
| **烟柱 stem** | 烟粒池的一种发射模式：0~1400ms 持续从爆心周围半径 ≤2.2 的柱底发射，初速向上 8~14 格/s、**阻力 drag 0.9**、**`rise = 0`**（无额外线性爬升；靠初速+阻力衰减上升，停高 = `v/k` = 8.9~15.6 格） | 寿命 4.5~6.5s，形成连接地面与帽顶的柱体 |
| **蘑菇帽 cap** | 烟粒池的另一种发射模式：0~350ms 一次性从爆心发射约 420 粒，竖直初速 14~26 格/s、**drag 0.9**、**`rise = 0`**（停高 `v/k` = 15.6~28.9 格），同时每粒带随机方位角的**径向扩张项** `spread × smoothstep(0.15, 0.6, k)`（终值 7~14 格），使顶部粒子边升边向外翻卷、摊成蘑菇帽 | 寿命 5.5~8s，末段缓慢回落/飘散淡出 |

⚠️ 三条必须写进 `NUKE_FX` 的数值（旧稿只给了 stem 的 drag）：**cap 的 drag = 0.9、cap 发射数 = 420、stem 发射率 = 45 粒/s（0~1400ms 共约 63 粒）**；**stem 与 cap 的 `aMisc.y`（rise）均取 0**（否则粒子永远在爬，不存在停高；`rise>0` 是 cinder 烟团的写法，本特效不取）。帽停高 = `v/k`（drag 0.9 下 14~26 ⇒ 15.6~28.9 格，与旧稿「16~30 格」一致，不得改 drag 或 rise 而不重算）。冲击环 pass 不复用 `makeShockPass` 的归一化常量（它的 `front 0.15→0.95` / `shockWidth 0.07` 是给 `scale=6` 的 cinder 用的）：本环用 `scale=30` 与上表归一化值 `start=0.04 / end=0.933 / band=0.04`。

- **颜色演化**（按寿命进度 k 四停靠，全部在 shader 内插值）：0~0.15 白热 `(1.0, 0.96, 0.84)` → 0.35 橙红 `(1.0, 0.45, 0.18)` → 0.55 暗褐 `(0.28, 0.24, 0.21)` → 1 灰烟 `(0.55, 0.53, 0.52)`；alpha：0~0.02 快速淡入、0.6 之后淡出到 0。噪声明暗让烟团读作烟而不是实心球。
- **总时长**：`totalMs = 8400`（帽粒最晚 350ms 发射 + 8s 寿命 = 8.35s ⇒ 留 50ms 余量）；`update` 超过 8400ms 后把全部 mesh 置 `visible=false`，draw call 回基线。整体观感：0~0.4s 白闪火球 → 0.4~1.6s 冲击环扫过、破坏前沿向外推进、柱体升起 → 1.6~5s 顶部摊开成帽、颜色由橙转灰 → 5~8.4s 冷却飘散。
- 配置常量集中在 `src/render/nuke-fx-config.js`（three-free）：`NUKE_FX` 冻结对象 + 从 `voxel/nuke.js` 派生半径（红线 1）。`nuke-fx-material.js` 遵循已踩坑清单：`vec3(r,g,b)` 显式分量、`Fn` 不返回多键、嵌套 `mix` 不链式、常量 `.mul(float())`。
- 渲染器 `NukeFxRenderer`：`detonate(center, nowMs)`（单槽驱动四层；若上一发未结束则重启时间线，核弹不会同时两发）、`update(nowMs, dt)`、`reset()`、`meshes`、`dispose()`。

### 5. 伤害、震屏、音效、矿车

全部在引爆帧（`onDetonate` 装配层回调）一次性结算，无遮挡判定（与 TNT 同口径）：

- **玩家**：身体中心取 `this.player.physics.aabb()` 的 `(minY + maxY) / 2`（`physics.aabb()` 已存在，不另写字面量高度）；`d` = 爆心到该中心的欧氏距离，`dmg = damageAt(d)`；`dmg > 0` 时 `_damagePlayer(dmg, nowMs)`（自带红闪 + 受击音）。中心命中 150 ≥ 满血 40 → 血量归 0（停在 0，不弹死亡界面）。
- **实体**：遍历 `[...this.entities.entities()]`（**必须快照** —— `entities()` 返回活迭代器，`damageEntity` 致死会 despawn 改底层 Map；既有 `_cinderBlast` / `_damageEntitiesInRadius` 等四处都是 `[...entities()]`），按 `WEAPON_HITTABLE_TYPES` 过滤（zombie / dragon / ignis / guardian / soldier / passive / creeper，**含 Boss**），按实体**身体中心**到爆心的距离算 `damageAt(d)`，`> 0` 时 `this.damageEntity(id, dmg, nowMs)`（红闪/伤害数字/死亡音/死亡爆散自动跟上）。**不写第六份「类型 → 中心高度」三元链**：`game.js` 把 `_cinderBlast` 里那段 inline 三元气抽成 `entityBodyCenter(entity)`，`_cinderBlast` 与核弹共用（`tests/enemy-wiring.spec.mjs` 的溅射中心门跑的是 6 个 `feet` 类型：zombie / ignis / guardian / soldier / passive(pig) / creeper —— 抽完这 6 个全绿；passive 在名册里的高度是 **pig 的 0.9**，逐 species 的 cow(1.4) 不在名册门里，实现与单测都要按 `PASSIVE_SPECIES[state.species].height` 逐 species 取，不得拿名册当 passive 全部真值）。
- **Node 单测的壳须注入**：`entities`（`damageEntity` 读 `this.entities.get(id)`）与 `blockHitFx: { spawnDeathBurst() {} }`（`_onEntityDeath` 直接调 `this.blockHitFx.spawnDeathBurst(...)`，非可选链）—— 否则「半径内实体致死」用例会 TypeError。
- **矿车**：`this.minecarts.destroyInRadius(center, NUKE.radius)`（不掉落）。
- **震屏**：`this.shake(Math.max(0, Math.min(1, 1 − d/64)))`（`d` = 爆心到相机距离，中心 trauma=1；仓库没有导出的 `clamp01`，直接内联）。
- **音效**（现有素材，零烘焙）：**一声** `audioManager.play(NUKE_AUDIO.explosion, NUKE_AUDIO.explosionVolume)` ⇒ 即用户 2026-12-23 指定的 `nuke-exp`（`assets/sounds/nuke-exp.mp3`，8.10s / 44.1kHz 立体声 / 259KB，**零烘焙、零转码**）。
  ⚠️ **2026-12-23 修订（替换首版的两层叠加）**：首版是 `explosion`（1.93s）+ `rain_thunder`（6.4s 远雷底噪），因为旧素材太短。新素材自带 8.1s 低频长尾（ebur128 实测 **−9.6 LUFS** / 真峰值 −0.4 dB，120Hz 以下能量占绝对主体）⇒ 一层就替代原来的两层，**不再叠 `rain_thunder`**（否则多一份 6.4s 远雷，且 `NUKE_AUDIO.rumble` 已删除）。
  Id 唯一权威 `voxel/nuke.js` 的 `NUKE_AUDIO.explosion = 'nuke-exp'`；`audio-config.js` 的 `SOUND_IDS` 展开该值（**不另写一份字面量** —— 红线 1：两边都写时改了 `voxel/nuke.js` 而忘改清单，`preload()` 不加载 ⇒ 静默无声而计数判据全绿）。文件名带连字符 ⇒ 不得改名成下划线（404 被 `preload` 的 catch 吞掉）。音量常量放 `voxel/nuke.js` 的 `NUKE_AUDIO`（`SOUND_VOLUMES` 不含它）。素材契约由 `src/tests/test-nuke.js` 的「爆炸音契约」用例钉住。
- **不受 `tntDamage` 门控**：该开关管 TNT 是否破坏地形且默认关；核弹本体若也受它门控则默认下「只炸人不炸地形」，与需求直接冲突。故核弹破坏恒开；开关只管 TNT。

### 6. 接线点与文件清单

| 文件 | 改动 |
|---|---|
| `src/voxel/blocks-data.js` | 末尾追加 `nuke`（346 → 347） |
| `src/voxel/faces-data.js` | `nuke: [...]` 六面映射 |
| `src/voxel/wet-material-data.js` | `nuke: WET_CLASS.METAL` |
| `src/voxel/nuke.js`（新） | 常量 + 纯函数（§2） |
| `src/player/weapons/weapon-target-policy.js` | `WEAPON_ONLY_IMMUNE` 加 `'nuke'`（文件内注释的扩展点）⇒ `isWeaponDestructible` / `isMag7Candidate` 对 `nuke` 返回 false（MAG7 体积扫描不扫它 —— 否则会被直接删掉而不是点燃） |
| `src/core/nuke-system.js`（新） | `NukeSystem`（§3） |
| `src/core/game.js` | 装配 `NukeSystem` + `NukeFxRenderer`；`igniteNuke()`；帧循环 `_updateNuke(nowMs)`（放在 `_updatePower()` 之后、`scheduler.update` 之前）；`_applyExplosion` 过滤 nuke + 5×5×5 点燃；`_renderWaterReflection` hidden 列表 + `dispose()`；`entityBodyCenter()` 助手 |
| `src/player/player.js` | 构造参数 `onIgniteNuke`；`igniteNuke()`；`_scanInteractTarget` 加 `nuke`；`_digInteract` 处理；weaponController 注入 `onIgniteNuke` |
| `src/player/weapons/weapon-controller.js` | `_fireHitscan` 命中 `nuke` → `onIgniteNuke` 并早退 |
| `src/render/nuke-fx-config.js` / `nuke-fx-material.js` / `nuke-fx.js`（新） | §4 特效 |
| `tools/nuke-textures.mjs` + `tools/nuke-textures-fingerprint.mjs`（新） | §1 贴图烘焙 |
| `assets/textures/nuke_side.png` / `nuke_top.png` / `nuke_textures.meta.json`（新，烘焙产物） | 之后重跑 `npm run atlas`、`npm run icons` |
| `tools/check-data.mjs` | `[核弹贴图]` 门 |
| `package.json` | 脚本 `"nuketextures": "node tools/nuke-textures.mjs"` |
| `src/tests/index.html` | 注册 `test-nuke.js`、`test-nuke-fx.js` |
| `tools/test-tiers.mjs` | 两个新单测进 `UNIT_NODE_SAFE`；`nuke.spec` 进 `entity` 档；`nuke-fx.spec` 进 `pixel` 档 |
| 计数冻结单测 rebaseline | `test-inventory.js`（346→347、333→334、324→325、`inv.slots[333]`→`inv.slots[334]`）、`test-inventory-ui.js`（333→334、末槽清空下标 332→333）、`test-block-registry.js`（346→347 ×3）、`test-orientation.js`（346→347）、`test-bush-grass.js`、`test-stone-bricks.js`、`test-power-wire-shape.js`（346→347）、`test-palace-blocks.js`（+1）、`test-wet-surface.js`（324→325） |

**修正的既有行为**：
- `_applyExplosion`（TNT / 苦力怕 / 火球）遇到 nuke：不删除而是点燃（新增行为，不影响无核弹场景）。
- `entityBodyCenter` 替换 `_cinderBlast` 的内联三元链（机械替换，cinder 既有用例须全绿）。
- `tests/test-inventory.js` 等计数冻结断言随新方块同步（改的是事实计数，不是放宽阈值）。

### 7. 测试与验证

按 `docs/testing-policy.md` 分级：

- **Tier 1（Node 单测，`test-nuke.js` + `test-nuke-system.js` + `test-nuke-fx.js`）**：`test-nuke.js` — `ellipsoidRadius` 上下不对称与边界、`blastFront` 单调且 outQuad、`fuseTickSchedule` 严格递增/末项 < fuseMs、`damageAt` 三段、`collectBlastCells` 跳过空气/基岩/水、nuke 进 `chained` 不入删除、未加载列跳过；`test-nuke-system.js` — 引信去重与 5 秒到期、分帧提交按 `blastFront` 游标推进且终帧删完、链式核弹排期、引信到期不重验、`debugState`；`test-nuke-fx.js` — 配置常量关系（寿命/容量/半径派生自 `voxel/nuke.js`）、空闲 `visible=false`、`detonate`→`update` 生命周期、`update(8401)` 后全部隐藏、`dispose` 释放；`isDrivenTarget('nuke') === null`（`test-nuke.js`）、`isWeaponDestructible(nuke) === false` 与 `isMag7Candidate(nuke) === false`（`test-weapons.js`）。三块都走 Node 可跑路径 ⇒ **特效材质不得依赖 canvas 贴图 / DOM**（闪光与烟全 TSL，与 `firework-fx` 同口径）。
- **Tier 2（`check:data`）**：`nuke` 声明 / faces / 湿分类 / atlas tile / 图标指纹 / `[核弹贴图]` 门；`npm run atlas && npm run icons` 后 `npm run check` 全绿。
- **Tier 4（像素，`tests/nuke-fx.spec.mjs` + fixture）**：用真实 `NukeFxRenderer` 渲染：① 引爆后 100ms vs 500ms vs 2000ms 三帧像素内容显著不同（区分闪光/火球冲击/烟）；② 帽顶高度/宽度随年龄增长（读烟池几何的 `aOrigin/aVel` 与 `debugState().smokeCursor`，**不**读 `getMatrixAt` —— 烟池不是 InstancedMesh）；③ 8.4s 后 `visible=false` 且无残留像素；④ 负向：把烟池 `visible` 恒 false 时判据真红。
- **E2E（`tests/nuke.spec.mjs`，entity 档）**：真实玩家路径——放 nuke、徒手单击点燃（进入引信态，5s 前世界未变）、到点后世界按帧减少（引爆帧后 0ms/800ms/2000ms 三快照单调递减且 2000ms 后全部删完）、基岩/水保留、nuke 自身消失、**显式 `setTntBlockDamage(true)` 后**被 TNT 引爆走 5s 引信（不开破坏事务则 `destroy` 列表根本不会被消费，负向验证无判别力）、玩家受伤掉血红闪、镜头 shake 生效、引线开关不点燃 nuke、`tntDamage` 关闭时仍破坏地形；空闲 drawCall 做同帧 A/B（见下）。
- **负向验证**（`cp` 副本还原，不用 `git checkout`）：① 去掉 `_applyExplosion` 的 nuke 过滤 ⇒ TNT 直接把核弹删了（E2E 红）；② 分帧游标错位（一次删完）⇒ E2E 三快照相等（红）；③ 烟池不 hidden ⇒ 像素判据红（`nuke-fx.spec`）；④ 把烟池 `visible` 恒 false ⇒ `nuke-fx.spec` ① 红（与 ③ 是不同注入点：一个是不隐反射、一个是永不可见）。
- **E2E 空闲 draw call 回归**：`tests/nuke.spec.mjs` 用**同场景同帧 A/B**（不能跨帧比 `drawCalls` 严格相等 —— 核弹把坑炸空后 section 变化本来就会改 drawCalls）：读基线 → 临时把 `nukeFx.meshes` 全置 `visible=true` 再读（应 `>` 基线）→ 恢复隐藏后回读（应 `===` 基线），并断言 `meshes.every(m => !m.visible)`；不跑 `npm run bench`。
- **性能**：引爆帧收集+桶排 ≈ 1.1ms 预热后（冷启动首次约 14.8ms）；分帧阶段单帧峰值 ≤ 5ms（R=24 实测 2.0~4.3ms）；空闲零 draw call（四 mesh `visible=false` + `nuke.spec` 的 drawCalls 同帧 A/B 断言；本改动不碰 mesher/materials/scheduler，按 `docs/testing-policy.md` 不必跑 `npm run bench -- --check`）。

## 待确认

无阻塞项。参数（`R=24 / 上下 0.8·0.55 / 引信 5s / 破坏 1.6s / 伤害 150 / 特效总时长 8.4s`）若实玩后需要调，全部集中在 `voxel/nuke.js` 与 `render/nuke-fx-config.js` 两份常量表，改数不动结构。
