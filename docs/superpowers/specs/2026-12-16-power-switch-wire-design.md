# 开关与引线（通电网络）设计（2026-12-16）

## 背景与目标

用户需求：「我的世界原版模组里有开关方块，开关模块通过连续的引线来触发远处的某个方块的状态改变……相当于在尽头用鼠标左键点击这个方块，起到用十字准心对准这个方块点击鼠标左键一样的功效」；「引线应该是类似铁轨一样，可以铺设到实心的方块表面，然后像铁轨一样，可以链接起来」。

经澄清确认两条口径：
- **默认断电，拨动拉杆通电**（电平驱动，不是一次性脉冲）。
- **方案 A：分型对接** —— 状态型方块由电平驱动（烟花方块随通电 / 断电开 / 关），一次性事件型方块由上升沿触发一次（TNT 等价于徒手单击引爆一次）。

素材：`~/jaylli/mc/minecraft-assets-1/data/26.1/blocks/` 有 `redstone_dust_dot.png`、`redstone_dust_line0.png`、`redstone_dust_line1.png`、`redstone_dust_overlay.png`（后者实测整张透明）、`lever.png`（早期版本用手柄细杆；2026-12-16 用户后续改为程序化像素扳手，不再用 lever.png）。原版红石粉按连接方向用 `redstone_dust_dot`（中心点）+ 四向半格线（`redstone_dust_side*` 模型采样 `line0/line1` 的半张 UV）叠加成形状，本仓照这个语义在自有 mesher 里实现。贴图源是灰度图，原版运行时染色；本仓无运行时染色通道 ⇒ 烘焙成暗红（off）/ 亮红（on）两套。

## 非目标

- 不做原版完整红石逻辑（中继器 / 比较器 / 信号衰减 / 逻辑门）。
- 不改矿车实体（不是方块、没有格位，不进电网）。
- 不改 TNT 爆炸、烟花发射节拍、火把 / 梯子 / 轨道的既有行为。

> 2026-12-16 第二轮（用户：「原版的我的世界里引线是可以上下台阶的吗？」→ 「做吧，按原版规则实现引线爬台阶与上下传信号」）：
> 原首版把「不做垂直引线与爬坡」列为非目标；现已按原版 1.21.4 `RedStoneWireBlock` 规则补齐
> （连接掩码改为每方向 2 位三态 NONE/SIDE/UP，共 8 位占 meta 全字节；斜向一格连通 + 有向取信号；
> UP 竖片几何）。详见文末「垂直爬台阶补（2026-12-16 第二轮，对齐原版 1.21.4）」节（下文 §2 / §3 描述的是首版水平四邻实现，已被该节取代）。

## 方案选择

- **方案 A（采用）分型对接**：末端方块按类型分两种语义 —— 电平型（烟花方块）随网络通电状态开 / 关；上升沿型（TNT）只在网络从断电变为通电的那一瞬间触发一次。理由：烟花方块是切换式状态方块，拨一次开关开启、拨回去关闭，与「默认断电」的心智一致；TNT 是销毁性事件，电平驱动会在通电期间反复引爆。
- **方案 B（否）全按「边沿模拟一次左键」**：TNT 行为对，但烟花方块是切换式，拨两次开关会把它又切回关闭，与「默认断电」冲突。
- **方案 C（否）全按电平**：TNT 在通电期间反复引爆，排除。

## 设计

### 1. 新方块（`src/voxel/blocks-data.js` 末尾追加）

四个方块，**必须追加在数组末尾**（id = 注册下标；插中间会让后面所有方块 id 前移 ⇒ 旧存档玩家建造清空，与 `firework_block` 同一规则）。当前总数 215 → 219。

| 方块名 | 角色 | 声明 |
|---|---|---|
| `power_wire` | 引线（断电） | `solid:false, opaque:false, cullMode:'cutout', orientationModes:0, geometry:'power_wire', shadowCast:false` |
| `power_wire_on` | 引线（通电） | 同上 |
| `power_switch` | 开关（关） | `solid:true, opaque:false, cullMode:'opaque', orientationModes:4, geometry:'power_switch_off'` |
| `power_switch_on` | 开关（开） | 同上（`geometry:'power_switch_on'`） |

- 引线 = 贴顶面 1/16 格的零厚度水平片（同轨道）：`solid:false` 可穿过、`opaque:false` 非 box 不得参与面剔除 / AO / blocklight / 炮塔 LOS、`cullMode:'cutout'` 让 alphaTest 0.3 生效、`orientationModes:0` 因为连接掩码存在 meta bit2~5（同栅栏）。`shadowCast:false`（零厚度薄片投影是硬边，同轨道；`check-data` 的 `EXPECTED_NO_CAST` 要同步加这两项）。
- 开关 = 整格方块，可站。
- **2026-12-19 修订（用户要求）**：`power_switch` / `power_switch_on` 的 `orientationModes` 由 `0` 改为 `4` —— 立体把手是有方向的（基准朝 +Z），开启朝向才能让原位挖放写低 2 位 `orient`，把手随方块重放旋转；`PowerSystem.toggleSwitch()` 换方块名时必须保留原 `meta`（写死 0 会把朝向抹掉）。
- **开 / 关为什么用两个方块名**：mesher 按 `blockName` 查 `FACES_DATA` 贴图（`getFaceTile(blockName, face)`），不看 meta 位选贴图。要区分贴图只能换方块名。引线同理。
- 背包：四个都按 `buildItemNames` 派生；再把 `power_wire_on`、`power_switch_on` 加入 `HIDDEN_FROM_INVENTORY`（玩家只从背包拿到 `power_wire` / `power_switch`）。HIDDEN 7 → 9 项，物品集合 204 → 206。
- 挖除物品归一：挖 `power_wire_on` 的 `lastRemovedBlock.id` 记 `power_wire`、挖 `power_switch_on` 记 `power_switch`（同 `RAIL_DROP_ITEM` 的手法，让原位重放匹配）。

### 2. 引线连接掩码（meta bit2~5，复用 `FENCE_CONN` 位定义）

连接位在 meta bit2~5，避开低 2 位 orient 语义（同 `FENCE_CONN`：bit2=north(−z)、bit3=east(+x)、bit4=south(+z)、bit5=west(−x)）。

- 连接关系 = **同一 y 层水平四邻也是引线**（`power_wire` 或 `power_wire_on`）。不跨 y、不连向下方的实心块（不像栅栏连墙）。
- 掩码写入：`metaWithConn(meta, mask)` 保留低 2 位，写 `((meta & 3) | (mask << 2))`。**无论断电 / 通电，掩码都按当前邻居全量重算**（幂等；邻居不变则掩码不变，无「已连接不动」规则 —— 那会留下断口）。
- 重算时机：`WorldEditor.setBlock` / `setBlocks` 两条路径各调一次 `_propagatePowerWireShape`（照 `_propagateRailShape` 的挂法，在 remesh 之前）；另有 `Game._fixPowerWireMasksInColumn`（column ready 钩子，照 `_fixRailShapesInColumn` 同手法：只写 column 本地 typed array、不换方块名）扫该列引线按邻居重算一次（旧存档 / 跨列加载收敛）。⚠️ **邻居列未加载的方向暂不算**（`wireNeighborMask` 读不到非 ready 列的引线）；邻列 ready 时各自纠正自己那侧 ⇒ 最终收敛（与轨道同口径，非对称）。重算只改 meta、不改方块名（断电 / 通电态归 `PowerSystem` 管）。
- 支撑：`SUPPORT_RULES` 追加 `power_wire: 'rail'`、`power_wire_on: 'rail'`（下方实心即可，玻璃算；复用既有 `rail` 规则分支）。
- 放置射线：复用 `findRailCell`（`src/player/rail-ray.js`，`SUPPORT_RULES[name]==='rail'` 已自动分流）。`findRailCell` 的「落点已有轨道 ⇒ 拒放」判据扩为 **已有轨道或引线 ⇒ 拒放**（`isTrackBlock || isPowerWireBlock`）；反向：轨道放置也要拒放在已有引线上。两种薄片不能叠在同一格。

### 3. 引线几何与贴图

**几何**：新增模板块 `power_wire`（`TEMPLATES.power_wire` 为 mask=0 兜底档），并进 `CONN_QUADS`（与 fence / wall / bars / pane 同一机制：`CONN_QUADS.power_wire[(rawMeta>>2)&0xF]` 按掩码取 16 档之一；进了 `CONN_QUADS` 自动跳过 orient 旋转）。每档由 `powerWireQuads(mask)` 造（盒/面都走 `boxQuads` 或显式顶点+`q.uv`，双面 `ds:true`，y 恒 1/16）：

- **中心点**：每档都有一块中心方片（x,z ∈ [4/16,12/16]），`q.uv` 采合并贴图中心 [0.25,0.75]²。
- **四条臂**（仅掩码置位那几侧）：**从格边伸到中心片边缘、不与中心片重叠** —— 北臂 z∈[0,4/16]、南臂 z∈[12/16,1]、西臂 x∈[0,4/16]、东臂 x∈[12/16,1]，各宽 1（铺满另一轴）。每条臂用 `q.uv` 采样贴图**外带**（避开中心斑）：南北臂 `uv = (x, 1−z)`（北 → v∈[0.75,1]，南 → v∈[0,0.25]）；东西臂转置 `uv = (z, x)`（西 → v∈[0,0.25]，东 → v∈[0.75,1]）。竖线列在贴图 u∈[0.25,0.75] 附近，转过 90° 后东西臂同样呈现居中的线。
- 实现：`mesher.js` 的 `powerWireQuads(mask)` / `flatPowerQuad` —— 中心片与各臂都是**零厚度双面水平 quad**（`ds:true`、y 恒 1/16、`face:2`），顶点序按 `FACE_VERTICES[2]` 的 (x,z) 序 `[0,1,1],[1,1,1],[1,1,0],[0,1,0]`。

**合并贴图**（烘焙产物，16×16；以下源图事实均为实测，且已固化进 `POWER_TEX_FROZEN`）：
- 源图事实：`redstone_dust_line0.png` 不透明像素在**列 6..9**（列 10 全透明）、行 0..15 有跨度但**不是贯穿**（每行 1~2 个不透明像素，第 1 行整行透明），共 20 个不透明像素、纯灰 217~254；`redstone_dust_dot.png` 在列 5..11 × 行 5..11（7×7 中心斑，29 个不透明像素）。
- `power_wire_off.png` / `power_wire_on.png`：底 = `line0`，再把 `dot` 的非透明像素盖到中心（[5,12)²）上形成更宽的结点斑 → 共 41 个不透明像素。两者形状逐位同源，只差乘法 tint（RGB 乘、alpha 保留；tint 值记在 `POWER_TEXTURES` 里）：
  - off tint `[0.32, 0.02, 0.02]` → 均值 ≈ 77/5/5（暗红）
  - on tint `[1.0, 0.10, 0.08]` → 均值 ≈ 240/24/19（亮红）
- 开关（2026-12-16 用户第二轮修订：**立体凸出的扳手把手**，不是贴图）：`power_switch` / `power_switch_on` 不再是 box 几何 —— 改用模板几何 `power_switch_off` / `power_switch_on`（mesher.js 的 `powerSwitchQuads`）：
  - 底座 = `boxQuads(0,0,0,1,1,1)` 六面圆石（faces-data = `'Cobblestone'`，单字符串；非 box 几何必须显式 `opaque:false`）。
  - 把手 = 4 个盒子的**立体杆**（杆身 + 扳手头 + 左右两爪 U 形开口），`q.tile` 部件级覆盖贴图（`power_switch_off` 钢灰 / `power_switch_on` 染红）。杆在局部坐标 z∈[0.50, 1.42]（**根埋入方块内**）、轴心 (y=0.5, z=0.72) 绕 X 轴旋转：**关态 −35°（斜向上）/ 开态 +35°（斜向下）**。实测包围盒：关态 y∈[0.32,0.95] z≤1.33，开态 y∈[0.05,0.68] —— 头尾不出 y∈[0,1]，+Z 方向凸出方块 0.33~0.42 格。
  - mesher 模板分支新增可选 `q.tile`（quad 级贴图覆盖，`q.tile ?? getFaceTile(blockName, q.face)`）；iso-icon 的 `renderIsoIcon` 采样回调透传 `p.tile`（第 4 参）供背包图标按部件采图；`icon-fingerprint` 的 `fingerprint()` 把 `q.tile` + `texHash` 写进指纹。
  - 贴图 `power_switch_off.png` / `power_switch_on.png`：**纯金属柄纹理**（16×16 全不透明，程序化 `WRENCH_HANDLE`；不再叠圆石底——底座由几何渲）。关态 tint [1,1,1]、开态 [1.0, 0.25, 0.20]（压暗 G/B 染红）。实测均值：off 165.4297/165.4297/177.5、on 165.4297/41.5078/35.4805。
  - 像素测试：相机移到南侧平视（`power_switch` 在 (ox, wireY, oz+1)）；+Z 取样框 off/on 变化 + 红度 R−G 抬升；**另加凸出区（z 方块外 [1.0,1.42]）取样框 off/on 差异 > 10** 验证立体把手真的凸出（把手退回贴图则无差异）。原「俯视零差异」断言删除（立体把手俯视可见凸起）。

**烘焙脚本** `tools/power-textures.mjs` + `tools/power-textures-fingerprint.mjs`（照 `badlands-textures*.mjs` 手法）：读源图（`redstone_dust_line0.png`、`redstone_dust_dot.png` 来自 `~/jaylli/mc/minecraft-assets-1/data/26.1/blocks/`；开关底座用 faces-data 的 Cobblestone tile；把手柄由脚本程序化绘制），按上述规则产出 4 张 PNG + `assets/textures/power_textures.meta.json`（含源 sha256、每项冻结均值 / 不透明像素数 / 源字节 sha256、参数哈希）。`check:data` 新增 `[引线贴图]` 环节比对指纹与产物。之后 `npm run atlas && npm run icons`。

⚠️ **源图在仓外**：`powerTexturesFingerprint()` 用 `ROOT/../mc/minecraft-assets-1/...` 拼路径（`ROOT` = `tools/..`）。主仓下 `ROOT/..` 是 `~/jaylli`，恰能解析到 `~/jaylli/mc/...`；**在 worktree 下 `ROOT/..` 是 `.worktrees/feat`，必须手工建软链** `ln -s /Users/bachi/jaylli/mc .worktrees/feat/mc`（不入库，随 worktree 目录删除）。源图缺失时 `powerTexturesFingerprint()` 抛 `[引线贴图] 源图缺失：<路径>`，`npm run check` 会直接失败而不是静默放过。

### 4. 电网络模型（`src/voxel/power-network.js`，同构纯函数）

无 DOM / 无 three（`check:arch` 守）。`isPowerWireBlock(id, registry)` 与掩码工具（`wireNeighborMask(world, x, y, z)`、`metaWithConn`、`connOfMeta`）也在此模块（同构，落在 `src/voxel/power-network.js`，未另建 `power-wire-shape.js`）。

**网络定义**：
- 引线连通 = 同一 y 层水平四邻引线（BFS）。
- 电源 = 与网络内任一引线格**六邻**（上/下/东/西/南/北任一相邻面）的 `power_switch` / `power_switch_on`；任一开关为 `power_switch_on` ⇒ 整个网络 **powered = true**。
- 末端 = 与网络内任一引线格**六邻**的「可驱动方块」：`firework_block`（电平型）、`tnt`（上升沿型）；其它方块不是末端。

**纯函数**：

```
computeNetwork(world, registry, seedX, seedY, seedZ)
  → { wires: Array<[x,y,z]>, powered: boolean, switches: Array<{x,y,z,on:boolean}>,
      targets: Array<{x,y,z,kind:'level'|'edge'}>, incomplete: boolean }
```
从 seed 引线做 BFS（水平四邻只走引线），收集相邻开关与末端，`powered = switches.some(s => s.on)`。不写世界。空 seed / 非引线 → 空返回（`incomplete: false`）。

☠️ **`incomplete`**：BFS 过程中任一步的六邻或水平四邻落在**未加载 / 非 ready 的 column**（`world.getColumn(...)?.state !== 'ready'`）时置 `true` —— 此时网络看到的开关 / 末端可能不完整。消费方（`PowerSystem.resolveDirty`）见 `incomplete` 必须**跳过结算**（不写引线 id、不写末端记忆、不触发 TNT），等邻列加载后由 `scanColumnInputs` 重新入队再算。理由：引线列先于开关列 ready 时，先加载那半网会被算成未通电并给 TNT 记 `false`，开关列 ready 后变成假「上升沿」把读档的旧 TNT 炸掉（2026-12-16 自审发现并复现）。

```
isDrivenTarget(name) → 'level' | 'edge' | null
```
按方块**名**（调用方传 `registry.nameOf(id)`）：`firework_block` → `'level'`；`tnt` → `'edge'`；其余 null。

### 5. 运行期结算（`src/core/power-system.js`，主线程服务）

- **订阅**：构造时 `editor.subscribe(event => this._onChanged(event))`，把涉及 `power_wire` / `power_wire_on` / `power_switch` / `power_switch_on` / `tnt` / `firework_block` 的变更格记进 `dirty` 集合（每格连同**六邻**的引线一起入队，保证网络能覆盖 —— 开关 / 末端是六邻判据，只扩散水平四邻会漏正上方 / 正下方的开关与末端）。
- **结算入口 `resolveDirty()`**（由 `Game` 帧循环 `_updatePower()` 调用；`toggleSwitch` 与 column ready 路径也会同步调一次）：
  1. 对 `dirty` 中每个格（及其邻居）扫到的引线做 BFS 去重（记已访问格避免重复算同一网络）。
  2. 每个网络：**先判 `incomplete`**（触及未加载列，见 §4）⇒ 跳过本网络、不写任何状态；否则 ① 写引线 id（`powered` → 全部 `power_wire_on`，否则 `power_wire`；走 `editor.setBlock`，**meta 原样透传**保留掩码位，无变化不写 —— 幂等靠这个终止）；② 对末端按类型处理：
     - `'level'`（烟花方块）：`powered` 且当前未开 → `fireworks.turnOn(x,y,z)`；`!powered` 且当前开 → `fireworks.turnOff(x,y,z)`（新增方法，写 meta 关 + 注销登记，不影响已升空火箭）。
     - `'edge'`（TNT）：读瞬态记忆 `_lastPowered.get(targetKey)`；若 `powered && !last` ⇒ **上升沿** 入队 `this.pendingTntDetonations.push([x,y,z])`；随后写 `_lastPowered.set(targetKey, powered)`。不入队直接 `explodeTnt`（避免嵌套编辑）。
  3. 写世界期间置 `_applying` 标志，自订阅事件被忽略；结束后若 `dirty` 又有新项再跑一轮（有界 8 轮，直到收敛；超限 console.warn）。
- **上升沿记忆的初始化**：`_lastPowered` 是 `Map<"x,y,z", boolean>` 瞬态（不落盘）。column ready 首次扫描 / 第一次结算时若该末端没有记忆项：**只记录当前 powered 状态、不触发**（避免加载存档 / 传送后瞬间炸掉旧 TNT）。此后只有真变化才触发。
- **跨列加载顺序**：引线列先于开关列 ready 时，先加载那次网络必为 `incomplete` ⇒ 跳过结算、**不记末端记忆**；开关列 ready 后 `scanColumnInputs` 重新入队，此时网络完整、首次见到该 TNT ⇒ 仍按「无记忆项只记状态不触发」处理 ⇒ 读档不会误炸 TNT（`test-power-system.js` 的「TNT 加载跨列顺序」用例钉住）。若最后 ready 的列只含末端编辑，`scanColumnInputs` 仍扫描末端入 dirty ⇒ 完整结算、只记状态不触发。
- **`toggleSwitch(x,y,z)`**：该格是 `power_switch` ↔ `power_switch_on` 则切换名字（`editor.setBlock`，id 换），并把该格与**六邻**入 `dirty` 后同步 `resolveDirty()`。返回新状态或 null（非开关零写入）。
- **`scanColumnInputs(column)`**（column ready 钩子）：扫该列 edits，凡引线 / 开关 / **末端（`tnt`、`firework_block`）格**入 `dirty` 并调用 `resolveDirty()`（不产生 TNT 上升沿，见上条初始化规则）。☠️ 末端也得扫：跨列加载时，最后 ready 的那列可能只含 TNT / 烟花方块编辑（无引线 / 开关）—— 不扫它就永远不重新结算，TNT 的记忆项种不下，后续第一次拨开关会被当成「无记忆」而漏触发。
- **TNT 消费**：`Game` 帧循环 `_updatePower()` 里，先 `power.resolveDirty()`，再消费 `power.pendingTntDetonations` 逐项调 `this.explodeTnt(x,y,z)`（放在既有 `_updateTntChain` 与矿车 `pendingTntDetonations` 消费点同一段；`explodeTnt` 自带去重）。

**引线状态的持久性**：引线 off/on 与开关 off/on 都是方块 id，写进 edits 自然落盘；重新加载后由 `scanColumnInputs` + 邻居 BFS 重新结算收敛（不依赖存任何网络拓扑）。

### 6. 与「徒手单击」的对接（`src/player/player.js`）

现有优先级链（`_scanInteractTarget`）：**矿车 > 实体（摸 / 打）> 烟花方块 > TNT**。新增开关一档，排在烟花方块前：

```
矿车 > 实体 > 开关方块 > 烟花方块 > TNT
```

- `_scanInteractTarget` 加 `_switchCellAtTarget()` → `{ kind: 'power-switch', cell }`（判 `power_switch` / `power_switch_on`）。
- `_armDigBegin` 延迟判定分支：`hit.kind === 'power-switch'`（且 `this._onTogglePowerSwitch` 已注入）→ 记 `_armTap`。
- `_armTapInteract` 新增分支：`this._onTogglePowerSwitch(x, y, z)`（`Game` 注入 `(x,y,z) => this.power?.toggleSwitch(x,y,z) ?? null`）。
- `_armHoldInteract` 新增分支：复核该格仍是开关后 `_digRemove([x,y,z])`（同烟花方块）。
- 裂痕：`_armTap` 非 null 时 `_syncArmDigCrack` 自动清裂痕（既有逻辑，无需改）。

### 7. 其它接线

- `src/voxel/faces-data.js`：`power_wire: 'power_wire_off'`、`power_wire_on: 'power_wire_on'`（单字符串六面同 tile；模板 quad 用 `q.uv` 直接采样）、`power_switch: 'power_switch_off'`、`power_switch_on: 'power_switch_on'`。
- `src/voxel/wet-material-data.js`：`power_wire` / `power_wire_on` → `NONE`；`power_switch` / `power_switch_on` → `STONE`。
- `tools/icon-fingerprint.mjs`：`FLAT_BLOCKS` 加 `power_wire`（零厚度薄片走平面图标，与轨道同口径）；`power_wire_on` / `power_switch_on` 不进背包无需图标（与 `sand_train_track_corner` 同口径）。
- `tools/check-data.mjs`：`EXPECTED_NO_CAST` 加 `power_wire`、`power_wire_on`；新增 `[引线贴图]` 指纹环节；如新增的几何 / 图标断言需要补，按 `check:data` 实际报错补对应清单。
- 硬编码总数同步：`src/tests/test-inventory.js`（`all.length` 215→219；`buildItemNames` 204→206；`createCreativeInventory` 204→206 且首个空槽 204→206；`HIDDEN_FROM_INVENTORY` 清单加两项、7→9）、`test-orientation.js`（`all.length` 215→219、`disabled.length` 161→165）、`test-stone-bricks.js`（215→219）、`test-bush-grass.js`（215→219）、`test-wet-surface.js`（204→208）、`test-inventory-ui.js`（浏览器档：非空槽 180→206 两条 + 清空末槽下标 179→205 / 178→204）、`test-power-wire-shape.js`（`BLOCKS.length === 219`，**不是 `>=`**）。
- `src/core/game.js`：构造 `this.power = new PowerSystem({ world, registry, editor, fireworks: this.fireworks })`（在 `this.fireworks` 之后）；Player 注入 `onTogglePowerSwitch`；column ready 回调调 `scanColumnInputs`（并在 `_fixRailShapesInColumn` 旁加 `_fixPowerWireMasksInColumn` 掩码收敛）；帧循环加 `_updatePower()`（在 `_updateTntChain` 之后）；`dispose()` 调 `this.power?.dispose()`。

### 8. 独立验证清单

- **同构单测（Node）**：
  - `power-network.js`：BFS 只连水平四邻、不跨 y；任一开关开 ⇒ powered；开关 / 末端六邻判据；末端类型；空输入；**触及未加载 column ⇒ `incomplete: true`，邻列加载后 false**。
  - 掩码工具：五档（0 / 单邻 / 对向双邻 / 垂直双邻 / 四邻）掩码值与 meta 往返（保留低 2 位）。
  - 几何：`CONN_QUADS.power_wire` 16 档存在；mask=0 只有中心片；单邻档只有该侧臂；四邻档四臂齐全；每条臂的 bbox 落在**格边到中心片边缘**（[0,4/16] / [12/16,1]）；臂的 `q.uv` 采外带（北臂 v∈[0.75,1]）。
  - `PowerSystem`：拨开关 → 引线 id 切换且幂等零重写；断电 → 烟花 `turnOff`；通电 → 烟花 `turnOn`；TNT 只有上升沿入队一次，断再通再入队一次；加载首次结算不触发 TNT；**跨列加载顺序（引线列先于开关列 ready）不误炸 TNT**；非引线 / 非开关零写入。
  - 放置：`findRailCell` 穿透引线落下方实心顶面；已有引线 / 轨道拒放（双向互斥）；开关徒手单击切换、按满三挥拆除（浏览器档 `test-power-switch-tap.js`）；引线悬空掉落（挖掉支撑后支撑传播删引线）；`Game._fixPowerWireMasksInColumn` column ready 掩码重算。
- **像素（Tier 4）**：引线 off 暗红 vs on 亮红在 GPU 上可区分（变化像素 + 变化像素的 R 均值抬升）；开关 off vs on 可区分（变化像素的**红度 R−G** 抬升）（复用 `rail-render.spec.mjs` 的冻结五动态源手法）。
- **最小充分检查**：`npm run check`；Node 档单测 `node tools/run-unit-node.mjs --only=test-power-network.js,test-power-wire-shape.js,test-power-system.js,test-power-wiring.js,test-inventory.js,test-orientation.js,test-stone-bricks.js,test-bush-grass.js,test-wet-surface.js,test-firework-system.js,test-block-support.js`（实测 11 文件 / 188 例）；浏览器档单测（`test-power-switch-tap.js` / `test-inventory-ui.js` / `test-rail-ray.js` / `test-block-registry.js`）用浏览器 harness 跑（`?only=<文件名,…>` 指定这几个文件，或整页 `npm test`。⚠️ `tests/unit-fast.spec.mjs` 走 `?only=light`，**跑不到** `test-power-switch-tap.js` / `test-rail-ray.js` —— 它们不在 `UNIT_LIGHT_BROWSER`；worktree 下 `MC_PORT=<自己的端口>` 并核对端口 cwd）；像素 spec `npx playwright test tests/power-wire-render.spec.mjs`。

## 垂直爬台阶补（2026-12-16 第二轮，对齐原版 1.21.4）

**用户**：「原版的我的世界里引线是可以上下台阶的吗？」→ 「做吧，按原版规则实现引线爬台阶与上下传信号」。

**依据**：Mojang 官方 1.21.4 映射（server.txt）反汇编 `RedStoneWireBlock.getConnectingSide` 与
`RedstoneWireEvaluator.getIncomingWireSignal`：
- 掩码改为**每水平方向 2 位三态**（`WIRE_STATE`：0 NONE / 1 SIDE / 2 UP）占 meta 全字节（`POWER_WIRE_SHIFT`
  north=0/east=2/south=4/west=6）；`orientationModes:0` 所以低 2 位不再保留。
- `wireNeighborMask`：`canConnectUp = !正上方导电块`；canConnectUp 且邻格顶面坚固（`registry.isTopSturdy`）
  且邻格上方是线 → 邻格整面坚固（`isFullSturdy`）→ UP 竖片，否则 SIDE；同层线 → SIDE；
  邻格非导电且其下方是线 → SIDE。
- 连通分量：同层水平四邻 + 斜上（本格正上方非导电）/ 斜下（邻格非导电）。
- **通电方向不对称**（`computeNetwork` 返回 `poweredWires`）：从开态开关六邻线出发，沿有向读边 BFS——
  同层；邻格导电 + 本格上方非导电 + 邻格上方线（爬升）；邻格非导电 + 邻格下方线（只向上不向下）。
  `PowerSystem._applyNetwork` 按 `poweredWires` 逐格写 on/off；`targets[i].powered` 表示六邻中有通电线。
- 注册表新增派生表：`redstoneConductorTable`（solid+opaque 通道+整格 box）、
  `topSturdyTable`（整格 box + 倒置半砖/倒置台阶/活板门）、`fullSturdyTable`（solid+整格 box）。
- 几何：`CONN_QUADS.power_wire` 256 档（8 位）；UP = 水平臂 + 格边竖片（y∈[0,1]，原版 `redstone_dust_up`）。
- 传播：`POWER_WIRE_SHAPE_OFFSETS` 14 格（含上下层对角）；`PowerSystem._changeMatters` 与 dirty 同步扩到 14 格，
  且非相关方块（如石头）变更若邻域有引线也入 dirty（导电块放/挖会改变爬升）。

**验证**：新增垂直三态单测（爬台阶 UP/SIDE、导电块挡线、半砖/台阶不爬、非导电只向上、导电双向、压顶导电块断）。

## 待确认

无阻塞项。引线形状按原版 dot + 四向臂 + UP 竖片的简化版（不画原版那 8 种非直线形态以外的附属细节），若观感有偏好可在实玩后调贴图亮度。

## 贴墙引线补（2026-12-17）

**用户**：「我正在研究修复方块侧面无法放置引线的问题……如果我在紧挨着这个火药引线方块的侧面继续点击（假设侧面也有一个实心方块），在侧面放置引线的话……这个方块已经被一个底面显示引线贴图的方块占据了，所以放置不成功」。

**方案（不新增方块，复用 2 位状态空间的空阀值 3）**：
- `WIRE_STATE` 增 `WALL = 3`（原 3 为空阀）：该方向表示「贴墙态」—— 引线格在朝墙那一侧多画一张贴墙竖片（底面 + 侧面同时渲染）。
- `wireNeighborMask(world, x, y, z, prevMeta = 0)` 增第四参：`prevMeta` 该方向是 WALL 且邻格仍为实心（`solidTable=1`）⇒ 保留 WALL（优先于邻居推导）；墙拆掉后邻居不再实心 ⇒ 自动清掉。四个调用方 `world-editor._propagatePowerWireShape` / `game._fixPowerWireMasksInColumn` 都改为传当前 meta 作 `prevMeta`（否则每次邻居重算会冲掉 WALL）。
- 新增纯函数 `wireStateOfMeta` / `wireMetaWithState`（读写单方向 2 位）/ `wireWallDirOfNormal`（命中面法线取反得到墙方向键）。
- `rail-ray.findRailCell`：放的是引线且命中**侧面**（`hitNormal[1]===0`）时走贴墙分支——落点格已有引线 ⇒ 不拒放，返回 `placeId=已有 id` + `meta=置 WALL 后的 meta`；落点为空/花草 ⇒ 新引线直接带 WALL 位；落点已有轨道仍拒放。`player.js` `_placeSingle` 增可选 `metaOverride` 透传扫描器算好的 meta。
- `mesher.powerWireQuads`：`WALL` 态与 `UP` 用同一几何（水平臂 + 格边竖片）。
- 未改：`computeNetwork`（电连通只读方块 id 与位置，WALL 只是渲染态，邻格本就是墙不是线）；`block-support`（引线支撑仍要求下方实心，这次不要求侧墙也能托住）。
- **测试**：`test-power-network`（WALL 常量/读写往返/法线→方向/prevMeta 保留与墙拆清除/WALL 优先于推导）；`test-power-wire-shape`（WALL 与 UP 同几何、全 256 档双面）；`test-power-wiring`（findRailCell 侧面 + 落点已有引线/空位/轨道互斥，editor 重算不冲掉 WALL）；`test-rail-ray` 真实玩家路径（瞄墙侧面 + 墙脚已有引线 ⇒ 改 meta 不拒放；空位 ⇒ 新引线带 WALL）。
