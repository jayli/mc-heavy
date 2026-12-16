# 开关与引线（通电网络）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增开关方块与引线方块：铺在实心方块顶面的引线互相连通成网络，拨动拉杆使整个网络通电（引线变亮红），相邻末端按类型响应（烟花方块通电开 / 断电关，TNT 只在上升沿触发一次）。

**Architecture:** 纯逻辑全在 `src/voxel/`（连接掩码、BFS 求网络、末端类型判据，无 DOM / three）；主线程服务 `src/core/power-system.js` 订阅 `block-changed`、结算网络并用 `WorldEditor` 写世界（引线 off/on、开关 off/on、烟花 turnOn/turnOff、TNT 入队由 `Game` 消费）；引线几何走 mesher 既有的 `CONN_QUADS` 掩码机制（与 fence / wall / bars 同构），贴图由 `tools/power-textures.mjs` 从原版素材烘焙。

**Tech Stack:** 浏览器 ESM、Node 26（单测）、pngjs（离线烘焙）、Playwright（Tier 4 像素）。

**Spec:** `docs/superpowers/specs/2026-12-16-power-switch-wire-design.md`

## Global Constraints

- **不 commit**（AGENTS.md：提交必须等明确指令）。
- 新方块**追加在 `src/voxel/blocks-data.js` 末尾**，顺序固定为 `power_wire` → `power_wire_on` → `power_switch` → `power_switch_on`（id = 注册下标，插中间会让旧存档清空）。当前总数 215 → 219。
- 同构层（`src/voxel/` / `src/mesh/`）不得 import three、不得碰 DOM（`check:arch` 守）。
- 世界写入只走 `WorldEditor.setBlock / setBlocks`（红线 1）。
- 引线方块声明四条缺一不可：`solid:false, opaque:false, cullMode:'cutout', orientationModes:0`，`geometry:'power_wire'`，`shadowCast:false`。
- 掩码在 meta **bit2~5**（复用 `FENCE_CONN` 位布局），低 2 位不得被破坏。
- 时间基准 `performance.now()`，禁 `Date.now()`。
- 注释用中文；新单测文件同时注册 `src/tests/index.html` 与 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`；新 spec 若加则归档到 `tools/test-tiers.mjs` 的 `SPEC_TIERS`。
- 不跑 `npm test` 全套、不跑 `npm run bench`。
- 禁用 `git checkout` 还原；负向验证用 `cp` 副本。

## Review Focus

1. **引线 id 写回自触发死循环**：`PowerSystem` 写引线 off/on 会再发 `block-changed` —— 必须用 `_applying` 标志忽略自身事件 + 无变化不写（幂等），否则无限循环。
2. **加载 / 传送瞬间的 TNT 上升沿误触发**：首次结算一个已通电网络不得炸 TNT（`_lastPowered` 无记忆项时只记状态不触发）；**且跨列加载顺序也不得杀**（引线列先于开关列 ready 时该网络必须判 `incomplete` 并跳过结算，不记末端记忆 —— 否则开关列就绪后会出现假「上升沿」）。
3. **断电时烟花方块必须真的停**：`FireworkSystem` 新增的 `turnOff` 要写 meta 关且注销登记，已升空火箭不得被打断也不得复活下一发。
4. **引线与轨道不能叠在同一格**：`findRailCell` 的落点占用判据扩为「轨道或引线都拒放」（两个方向都要拒）。
5. **开关 / 引线的 on 态方块没进背包**：`HIDDEN_FROM_INVENTORY` 必须含 `power_wire_on` / `power_switch_on`；硬编码总数同步改（~~215 / 204 / 7 / 204~~ 实际清单：`test-inventory.js` all 219 / names 206 / filled 206 / slots[206] / HIDDEN 9；`test-orientation.js` all 219 + disabled 165；`test-stone-bricks.js` 219；`test-bush-grass.js` 219；`test-wet-surface.js` 208；**`test-inventory-ui.js`（浏览器档）206 与清空末槽 205/204**；`test-power-wire-shape.js` `BLOCKS.length === 219`），否则 `npm run check` 或浏览器档红。

---

### Task 1: 引线网络纯逻辑（连接掩码 + BFS 网络 + 末端判据）

**Files:**
- Create: `src/voxel/power-network.js`
- Create: `src/tests/test-power-network.js`
- Modify: `src/tests/index.html`（import `./test-power-network.js`）
- Modify: `tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 追加 `'test-power-network.js'`，放在 `'test-firework-system.js'` 附近）

**Interfaces:**
- Consumes: `FENCE_CONN`（`src/mesh/mesher.js` 导出：`{north:1<<2, east:1<<3, south:1<<4, west:1<<5}`）—— ⚠️ 同构层 `voxel/` 不得 import `mesh/`（依赖方向 `voxel ← gen ← mesh ← render`）。**因此本模块不自 import mesher**：位值以本模块导出常量 `POWER_WIRE_CONN` 为准，**值必须与 `FENCE_CONN` 逐位相同**（Task 2 在 mesher 侧用一条断言钉住两者相等，而不是反向 import）。
- Produces:
  - `export const POWER_WIRE_CONN = Object.freeze({ north: 1<<2, east: 1<<3, south: 1<<4, west: 1<<5 })`
  - `export const POWER_WIRE_NAMES = Object.freeze({ off: 'power_wire', on: 'power_wire_on' })`
  - `export const POWER_SWITCH_NAMES = Object.freeze({ off: 'power_switch', on: 'power_switch_on' })`
  - `export function isPowerWireBlock(id, registry)` / `isPowerSwitchBlock(id, registry)`
  - `export function connOfMeta(meta)` → 0..15（`((meta||0) >> 2) & 0xF`）
  - `export function metaWithConn(meta, mask)` → `((meta||0) & 3) | ((mask & 0xF) << 2)`
  - `export function wireNeighborMask(world, x, y, z)` → **nibble 0..15**（与 `connOfMeta` / `metaWithConn` / `CONN_QUADS.power_wire` 下标同口径；四水平邻是 `power_wire` / `power_wire_on` 则置 `(d.bit >> 2)`）
  - `export function computeNetwork(world, registry, seedX, seedY, seedZ)` → `{ wires: Array<[number,number,number]>, powered: boolean, switches: Array<{x:number,y:number,z:number,on:boolean}>, targets: Array<{x:number,y:number,z:number,kind:'level'|'edge'}>, incomplete: boolean }`（seed 非引线 → 空返回 `{wires:[], powered:false, switches:[], targets:[], incomplete:false}`）
  - `export function isDrivenTarget(name)` → `'level'`（`firework_block`）| `'edge'`（`tnt`）| `null`（按方块**名**，调用方传 `registry.nameOf(id)`）

**`incomplete` 语义（必须实现，2026-12-16 自审补入）**：BFS 中任一步的六邻或水平四邻落在**未加载 / 非 ready 的 column**（`world.getColumn(Math.floor(x/16), Math.floor(z/16))?.state !== 'ready'`）时置 `true` 并跳过该方向（不把它当空气、不收开关 / 末端）。消费方（Task 4）见 `incomplete` 必须跳过整个网络的结算。漏掉它的后果实测：读档时引线列比开关列先 ready → 先加载那半网被算成未通电、给 TNT 记 `false` → 开关列 ready 后变假「上升沿」把旧 TNT 炸掉。

**Steps:**

- [ ] Step 1: 写 `src/voxel/power-network.js` 的常量与掩码纯函数（`POWER_WIRE_CONN` / 名字表 / `isPowerWireBlock` / `isPowerSwitchBlock` / `connOfMeta` / `metaWithConn` / `wireNeighborMask`），文件头注释写明「位值与 mesher 的 `FENCE_CONN` 逐位相同，由 Task 2 的 test-mesher 断言钉住；本模块不 import mesher（依赖方向）」。
- [ ] Step 2: 写 `computeNetwork(world, registry, seedX, seedY, seedZ)` —— BFS 只走**同一 y 层的水平四邻引线**（`readCell` 读 id）；对每个引线格查**六邻**（含上下）收集开关（`power_switch`/`power_switch_on`）与末端（`isDrivenTarget(registry.nameOf(id))` 非 null）；`powered = switches.some(s => s.on)`；已访问引线格集合去重。
- [ ] Step 3: 写失败测试 `src/tests/test-power-network.js`（Node 可跑；夹具用 `createRegistry` + `BLOCKS` + `ChunkColumn` + `WorldData`，`world.setBlock` 直接摆格）：
  - `'POWER_WIRE_CONN 位值 = bit2..5（north/east/south/west）'` — 逐项 `=== 1<<2 / 1<<3 / 1<<4 / 1<<5`。
  - `'connOfMeta / metaWithConn 往返并保留低 2 位'` — 对 `meta` ∈ `[0,1,2,3, 0b1011]` × `mask` ∈ 0..15 往返相等，且 `(out & 3) === (meta & 3)`。
  - `'wireNeighborMask: 0/单邻/对向双邻/垂直双邻/四邻'` — 在 `(5,4,5)` 摆 `power_wire`，逐布局断言掩码值；`power_wire_on` 邻居也算连（不区分 on/off）。
  - `'computeNetwork: 不跨 y 层'` — 引线 `(5,4,5)` 与 `(5,5,5)` 同 x,y 不同 y ⇒ 两个独立网络。
  - `'computeNetwork: 链式连通 + 任一开关开 ⇒ 整网 powered'` — 引线 L 形 5 格 + 末端 `power_switch_on` 挨其中一端的六邻；另一网络只有 `power_switch`（关）⇒ powered=false。
  - `'computeNetwork: 末端类型 level/edge 且只收六邻'` — `firework_block` 挨引线（上下左右任一）→ `kind:'level'`；`tnt` → `'edge'`；隔两格不被收。
  - `'computeNetwork: seed 非引线 ⇒ 空返回'`。
  - `'computeNetwork: 触及未加载 column ⇒ incomplete=true（跨列加载判据）'` — 引线在 `(15,4,5)`（列 (0,0) 东边界），东邻列 (1,0) 未 add ⇒ `incomplete: true`；add 列 (1,0)（state='ready'）后再算 ⇒ `incomplete: false`。
  - `'isDrivenTarget: firework_block → level / tnt → edge / stone → null'`。
- [ ] Step 4: 注册 `test-power-network.js` 进 `src/tests/index.html` 与 `tools/test-tiers.mjs`（`UNIT_NODE_SAFE`）。
- [ ] Step 5: 跑 `node tools/run-unit-node.mjs --only=test-power-network.js`，期望 `passed` 全绿；再跑 `npm run check:arch` 确认新模块没有反向 import。

### Task 2: 新方块声明 + 掩码几何 + faces-data + 支撑 + 测试总数同步

**Files:**
- Modify: `src/voxel/blocks-data.js`（末尾追加 4 个方块）
- Modify: `src/mesh/mesher.js`（`TEMPLATES.power_wire` / `powerWireQuads(mask)` / `CONN_QUADS.power_wire`）
- Modify: `src/voxel/faces-data.js`（4 个方块条目）
- Modify: `src/voxel/block-support.js`（`SUPPORT_RULES` 加两行）
- Modify: `src/voxel/wet-material-data.js`（4 个新方块 → 分类）
- Modify: `src/tests/test-inventory.js` / `test-orientation.js` / `test-stone-bricks.js` / `test-bush-grass.js` / `test-wet-surface.js` / `test-inventory-ui.js`（总数同步）
- Create: `src/tests/test-power-wire-shape.js`（掩码几何 + 声明契约）
- Modify: `src/tests/index.html` + `tools/test-tiers.mjs`（注册新单测）

**Interfaces:**
- Consumes: Task 1 的 `POWER_WIRE_CONN`（位值须与 `FENCE_CONN` 一致）、`POWER_WIRE_NAMES`、`POWER_SWITCH_NAMES`
- Produces:
  - `TEMPLATES.power_wire`（mask=0 兜底，import 自 mesher 的 `CONN_QUADS.power_wire[0]`）
  - `CONN_QUADS.power_wire`（16 档 `Array<quad>`；`mesher.js` 的 `CONN_QUADS` 是内部常量，**导出** `POWER_WIRE_QUADS` 或把 `CONN_QUADS` 导出供测试读 —— 取**导出 `CONN_QUADS`**，`test-power-wire-shape.js` 直接 `CONN_QUADS.power_wire[mask]`）

**Steps:**

- [ ] Step 1: 写失败测试 `src/tests/test-power-wire-shape.js`（Node 可跑）：
  - `'新方块声明: 引线四项缺一不可'` — 对 `power_wire` / `power_wire_on`：`solid===false`、`opaque===false`、`cullMode==='cutout'`、`orientationModes===0`、`geometry==='power_wire'`、`shadowCast===false`；对 `power_switch` / `power_switch_on`：`solid===true`、`cullMode==='opaque'`、`orientationModes===0`、`geometry==='box'`。
  - `'新方块顺序: 追加在末尾且顺序固定'` — `BLOCKS.slice(-4).map(b=>b.name)` deepEqual `['power_wire','power_wire_on','power_switch','power_switch_on']`；`BLOCKS.length === 219`。
  - `'位值一致: POWER_WIRE_CONN 与 mesher 的 FENCE_CONN 逐位相等'` — 逐键 `assertEqual`。
  - `'掩码几何: 16 档齐全；mask=0 只有中心片；单邻只有该侧臂；四邻四臂齐全'` — 读 `CONN_QUADS.power_wire[index]` 的 quad 数 / bbox（index 是裸 nibble：north=1 / east=2 / south=4 / west=8，`POWER_WIRE_CONN.xxx >> 2`）：mask=0 的 quad 的 x/z 都在 `[4/16,12/16]`（中心方片）；北臂 bbox `z∈[0,4/16]`、南臂 `z∈[12/16,1]`、西臂 `x∈[0,4/16]`、东臂 `x∈[12/16,1]`（**从格边到中心片边缘，不与中心片重叠**），且 y 极值都在 `1/16`；每档全局展宽不超 [0,1]；双面（`ds:true`）。
  - `'掩码几何: 每条臂的 uv 把贴图竖线列映射到臂中轴'` — 北臂（index=1 `slice(1)[0]`）的 `q.uv`：因 `uv=(x,1−z)` 且 x 铺满整格，**u 实测 0..1（覆盖中心线列，不是被限制在 [0.25,0.75] 内）**，断言取 `min(u) <= 0.26 && max(u) >= 0.74`；v 在 `[0.75,1]`（外带，避开中心斑）。
  - `'faces-data: 引线与开关四名各有 tile 且 tile 在 FACES_DATA'`。
  - `'支撑: SUPPORT_RULES 引线两项 = rail；开关不在表中'`。
- [ ] Step 2: 跑测试确认真红（`node tools/run-unit-node.mjs --only=test-power-wire-shape.js`）。
- [ ] Step 3: `blocks-data.js` 末尾追加 4 行（顺序固定，字段按 Interfaces / 约束）。注释写清四项声明与开/关双名理由。
- [ ] Step 4: `mesher.js`：
  - `powerWireQuads(mask)`：**全是零厚度双面水平 quad**（`ds:true`、`face:2`、y 恒 1/16，顶点序按 `FACE_VERTICES[2]` 的 (x,z) 序 `[0,1,1],[1,1,1],[1,1,0],[0,1,0]`）——**不要用 `boxQuads`**（会出 6 面立体）。中心 = 1 个 quad `[4/16,12/16]²`，`uv=(x,1−z)`（采中心 [0.25,0.75]²）；每条臂 = 1 个 quad，**从格边到中心片边缘**（北 `z∈[0,4/16]`、南 `z∈[12/16,1]`、西 `x∈[0,4/16]`、东 `x∈[12/16,1]`，另一轴铺满 [0,1]）：南北臂 `uv=(x,1−z)`，东西臂 `uv=(z,x)`（转置）。
  - `const POWER_WIRE_QUADS = Array.from({length:16}, (_,m)=> powerWireQuads(m << 2))`（与 `FENCE_QUADS` 同构造：下标是 nibble 0..15，构造时 `<<2` 成 bit2~5 掩码）。
  - 把 `power_wire: POWER_WIRE_QUADS` 加进 `CONN_QUADS`，`TEMPLATES.power_wire = POWER_WIRE_QUADS[0]`，并 `export const CONN_QUADS`（若原本未导出则改 `const CONN_QUADS` 为 `export const`）。
  - ⚠️ `CONN_QUADS` 的模板分支在 `buildSectionMesh` 里自动跳过 orient 旋转，并且会走 `getFaceTile(blockName, q.face)` —— 所以 `faces-data` 的单字符串条目给 `power_wire` 一个 tile 即可。
- [ ] Step 5: `faces-data.js` 加 4 行：`power_wire: 'power_wire_off'`、`power_wire_on: 'power_wire_on'`、`power_switch: 'power_switch_off'`、`power_switch_on: 'power_switch_on'`。
- [ ] Step 6: `block-support.js` `SUPPORT_RULES` 加 `power_wire: 'rail'`、`power_wire_on: 'rail'`（`rail` 分支已判 `world.isSolid(x, y-1, z)`，零改动复用）。
- [ ] Step 7: `wet-material-data.js` 加 4 行：引线两 → `WET_CLASS.NONE`、开关两 → `WET_CLASS.STONE`。
- [ ] Step 8: 总数同步 + 清单同步：
  - `test-inventory.js`：`all.length` 215→219；注释补 `+ 开关引线 4（2026-12-16）`；`names.length` 204→206（`215-4-7` → `219-4-9` 的表达式同步改）；`createCreativeInventory` 的 `filled.length` 204→206、`slots[204].isEmpty()` → `slots[206].isEmpty()`；`HIDDEN_FROM_INVENTORY` 清单 deepEqual 加 `power_wire_on`, `power_switch_on`（7→9 项）。
  - `test-orientation.js`：`all.length` 215→219；`disabled.length` 161→165；注释补。
  - `test-stone-bricks.js`：`BLOCKS.length` 215→219。
  - `test-bush-grass.js`：`BLOCKS.length` 215→219。
  - `test-wet-surface.js`：opaque+cutout 总数 204→208（opaque +2 开关、cutout +2 引线）；`WET_CLASS_DATA` 覆盖含 4 新名由关系式自动通过，仅在总数断言处改数。
  - `test-inventory-ui.js`（**浏览器档**，最容易漏）：非空槽 180→206（两条断言：slots.length 与 `.mc-slot` 数量）；清空末槽下标 179→205、178→204 同改（共 3 处，第 143/161/413~420 行附近）。
  - `player/inventory.js` 的 `HIDDEN_FROM_INVENTORY` 追加两行（`power_wire_on`, `power_switch_on`）并注释。
- [ ] Step 9: 跑 `node tools/run-unit-node.mjs --only=test-power-wire-shape.js,test-inventory.js,test-orientation.js,test-stone-bricks.js,test-bush-grass.js,test-wet-surface.js,test-block-support.js`，期望全绿。**不要写 `test-block-registry.js`**：它不在 `UNIT_NODE_SAFE`（Node 白名单）里，列进去会 exit 1；它的 `TEMPLATES` 存在性断言靠浏览器档（`index.html`）跑。

### Task 3: 贴图烘焙（`tools/power-textures.mjs` + 指纹 + `check:data` 环节 + atlas/icons）

**Files:**
- Create: `tools/power-textures-fingerprint.mjs`
- Create: `tools/power-textures.mjs`
- Modify: `package.json`（scripts 加 `"powertextures": "node tools/power-textures.mjs"`）
- Modify: `tools/check-data.mjs`（新增 `[引线贴图]` 校验环节；`EXPECTED_NO_CAST` 加 `power_wire` / `power_wire_on`）
- Modify: `tools/icon-fingerprint.mjs`（`FLAT_BLOCKS` 加 `power_wire`）
- 产物：`assets/textures/power_wire_off.png`、`power_wire_on.png`、`power_switch_off.png`、`power_switch_on.png`、`assets/textures/power_textures.meta.json`（再由 `npm run atlas && npm run icons` 生成 atlas/icons 产物）

**Interfaces:**
- Consumes: 源图 `~/jaylli/mc/minecraft-assets-1/data/26.1/blocks/{redstone_dust_line0.png, redstone_dust_dot.png}`；仓内 `assets/textures/Cobblestone.png`；扳手由脚本程序化绘制（`WRENCH_UP`）。⚠️ **worktree 下须补软链**：`power-textures-fingerprint.mjs` 用 `ROOT/../mc/...` 拼源目录，worktree 里 `ROOT/..` 是 `.worktrees/feat` ⇒ 建 `ln -s /Users/bachi/jaylli/mc .worktrees/feat/mc`（不入库）。缺源时 `powerTexturesFingerprint()` 抛 `[引线贴图] 源图缺失：<路径>`，`npm run check` 硬失败。
- Produces: `power_textures.meta.json` 含 `textures[name] = { source, size, opaque, mean, sourceSha256, bytes }` 与 `fingerprints.input`（照 `badlands_textures.meta.json` 的形状）；`powerTexturesFingerprint()` 供 `check-data.mjs` 对比

**Steps:**

- [ ] Step 1: 写 `tools/power-textures-fingerprint.mjs`（照 `badlands-textures-fingerprint.mjs`）：定义 `POWER_TEX_SRC_DIR`（`ROOT/../mc/minecraft-assets-1/data/26.1/blocks`）、`POWER_ASSETS_VERSION = '26.1'`、`POWER_TEXTURES`（4 个产物 → 源描述 + tint）、`POWER_TEX_FROZEN`（烘焙后实测填入的尺寸 / 不透明像素 / 均值，先填占位再按 `--census` 实测写入）、`powerSourcePath(name)`（`Cobblestone` 走仓内，其余走素材目录）、`powerOutputPath(name)`、`powerTexturesFingerprint()`（源 sha256 + 参数哈希）、`fileSha256`。
- [ ] Step 2: 写 `tools/power-textures.mjs`（照 `badlands-textures.mjs` 骨架，支持 `--census`）：
  - **源图实测事实**（写代码前先打印确认，别凭印象）：`redstone_dust_line0.png` 不透明像素在**列 6..9**（列 10 全透明）、行 0..15 有跨度但**不贯穿**（每行 1~2 个不透明像素，第 1 行整行透明），共 20 个；`redstone_dust_dot.png` 在列 5..11 × 行 5..11（29 个）；扳手不用外部图（程序化 `WRENCH_UP` 16×16）。
  - 引线合成：`out = line0`（用 `PNG.bitblt(src, dst, 0, 0, w, h, 0, 0)`，⚠️ pngjs 的 bitblt 是静态方法且 **dst 在第二个参数**，不是实例方法）；再把 `dot` 的非透明像素覆写到中心 → 41 个不透明像素；再按两种 tint 出 `power_wire_off.png`（乘 `[0.32,0.02,0.02]`）与 `power_wire_on.png`（乘 `[1.0,0.10,0.08]`），只染 RGB、保留 alpha。
  - 开关（2026-12-16 用户第二轮：立体凸出的扳手把手，非贴图）：`power_switch` / `power_switch_on` 声明改 `geometry:'power_switch_off'|'power_switch_on'` + `opaque:false`（非 box 几何）；mesher.js 新增 `powerSwitchQuads(angle, tile)`（底座 boxQuads + 4 盒立体杆：杆身/头座/两爪，q.tile 覆盖把手贴图；轴心 (y=0.5,z=0.72) 绕 X 轴旋转；关态 −35° 朝上 / 开态 +35° 朝下；局部 z∈[0.50,1.42] 端埋入方块）。mesher 模板分支加 `q.tile` 覆盖；iso-icon 采样回调透传 `p.tile`；icon-fingerprint 指纹加 `q.tile`+`texHash`。faces-data 开关改 `'Cobblestone'`（底座）。贴图改纯金属柄（`WRENCH_HANDLE`，frozen off 165.4297/165.4297/177.5、on 165.4297/41.5078/35.4805）。像素测试：南侧平视 + 凸出区（z∈[1.0,1.42]）off/on 差异 > 10（验证真凸出）；删掉旧的「俯视零差异」。
  - 度量并 assert 冻结值（照 `assertFrozen`；`--census` 时跳过）；写 4 张 PNG + `power_textures.meta.json`（含指纹）。
- [ ] Step 3: 跑 `node tools/power-textures.mjs --census` 取实测均值，把冻结值（四舍五入到 4 位小数）写进 fingerprint 文件；再跑 `node tools/power-textures.mjs` 落盘。实测冻结值：off 77/5/5、on 240/24/19（引线，opaque 41）；开关 off 124/122/120、on 124/117/116（opaque 256）。
- [ ] Step 4: `package.json` 加 script；`tools/check-data.mjs` 新增 `[引线贴图]` 环节（照 `[恶地贴图]`：meta 存在、`assetsVersion` 对、`fingerprints.input` 对、4 个产物存在且均值 / 尺寸 / 不透明数对、`sourceSha256` 对；tile 名 → 方块名的映射：`power_wire_off→power_wire`、`power_switch_off→power_switch`）；在该文件调用清单处挂上本环节。
- [ ] Step 5: `tools/icon-fingerprint.mjs` `FLAT_BLOCKS` 加 `'power_wire'`；`tools/check-data.mjs` 的 `EXPECTED_NO_CAST` 加 `'power_wire'`, `'power_wire_on'`。
- [ ] Step 6: 跑 `npm run atlas && npm run icons`；再跑 `npm run check` 期望 `check:arch` / `check:data` / `lint` 全绿（若 `check:data` 报图标过期 / 缺项，按报错补图标侧清单后重跑 icons）。

### Task 4: `PowerSystem` 主线程服务（结算 / 引线写回 / 烟花电平 / TNT 上升沿）

**Files:**
- Create: `src/core/power-system.js`
- Create: `src/tests/test-power-system.js`
- Modify: `src/core/firework-system.js`（新增 `turnOff`）
- Modify: `src/tests/index.html` + `tools/test-tiers.mjs`（注册 `test-power-system.js`）

**Interfaces:**
- Consumes: Task 1 的 `computeNetwork`（**含 `incomplete` 字段**）/ `isPowerWireBlock` / `isPowerSwitchBlock` / `POWER_WIRE_NAMES` / `POWER_SWITCH_NAMES` / `isDrivenTarget`；`FireworkSystem.turnOn` / `toggle`（现有）；`editor.setBlock`
- Produces:
  - `class PowerSystem`：`constructor({ world, registry, editor, fireworks })`；`toggleSwitch(x, y, z)` → `boolean|null`；`resolveDirty()`；`scanColumnInputs(column)`；`pendingTntDetonations: number[][]`；`dispose()`；只读诊断 `get dirtyCount()` / `get networkCount()`
  - `FireworkSystem.prototype.turnOff(x, y, z)` → `boolean`（写入是否发生）

**Steps:**

- [ ] Step 1: 写失败测试 `src/tests/test-power-system.js`（夹具同 `test-firework-system.js`：`createRegistry` + `BLOCKS` + `WorldData` + `ChunkColumn` + `WorldEditor`（scheduler 桩）+ `FireworkSystem` + `PowerSystem`；⚠️ 引线 / 开关格下方要铺 `stone` 地板 —— 支撑规则 `rail` 判下方实心，不铺则 `toggleSwitch` 触发的支撑传播会把悬空引线删掉）：
  - `'turnOff: 写 meta 关并注销登记；非烟花零写入'`。
  - `'toggleSwitch: 换方块名（off↔on）并返回新状态；非开关 null 零写入'`。
  - `'resolveDirty: 开关开 ⇒ 全部引线格变 power_wire_on（只换 id、meta 不变）'` — 用 `editor.setBlock` 布 L 形引线（会触发掩码传播），先 `resolveDirty()` 一次记下切换前 meta，`toggleSwitch` 后断言所有引线 id = `power_wire_on` 且 meta 逐格不变。
  - `'resolveDirty: 开关关 ⇒ 引线回 power_wire；幂等零重写'` — `editor.setBlock` 调用计数在第二次 `resolveDirty()` 后不增。
  - `'烟花方块: 通电 turnOn（meta 开位写 + 登记）；断电 turnOff（关 + 注销）'` — 断言 `isFireworkOn(meta)` 与 `fireworks.registeredCount`。
  - `'TNT 上升沿: 只在 false→true 入队一次；再次 resolve 不入队；断电再通电入队第二次'` — 首次结算用 `scanColumnInputs(column)` 种子化记忆（世界直写不走订阅，`_dirty` 为空）。
  - `'TNT 首次结算（无记忆项）: 已通电也不入队，只记状态'` — 摆好开开关 + 引线 + TNT，调 `scanColumnInputs(column)` ⇒ `pendingTntDetonations.length === 0`；之后真实拨动（关→开）才入队一次。
  - `'TNT 加载跨列顺序：开关列后加载也不得误触发（读档不炸 TNT）'` — 列 (0,0) 有引线+TNT（先只写该列并 `scanColumnInputs`），列 (1,0) 有开态开关且**后加入 world** + `scanColumnInputs` ⇒ 仍不得入队；跨列连通后引线应变 `on`；之后真实拨动才入队。这条钉 `incomplete` 跳过结算的语义。
  - `'scanColumnInputs: 从 edits 里找引线 / 开关并入 dirty'` — 用 `column.set` 在 edits 里放引线 / 开关，`scanColumnInputs(column)` 后引线被结算。
  - `'垂直相邻（正上方）的开关 / 烟花方块 / TNT 也按六邻驱动'` — 开关在引线正上方（非水平四邻）：`toggleSwitch` 后引线变 on；通电引线正上方放烟花方块 ⇒ `isFireworkOn` 为 true；正上方 TNT 在真上升沿入队。☠️ 这三条钉 `PowerSystem` 的 `SIX_DIRS`（dirty 扩散 / seed 查找 / 未扩散）必须含上下。
  - `'scanColumnInputs: 最后加载的列只有 TNT 编辑时也要重新结算（三列跨列顺序）'` — 列 (0,0) 引线+开关先扫（incomplete 跳过）→ 列 (1,0) 只有 TNT 编辑后加载 → 加载后首次拨开关必须触发 TNT（记忆须在加载结算时种下）。
  - `'非相关方块变更不入 dirty（石头挖掉不触发结算）'`。
- [ ] Step 2: `firework-system.js` 加 `turnOff(x, y, z)`：读 id 非烟花 → false；读 meta 关 → 只 `unregister`、返回 false；开 → `editor.setBlock({x,y,z,id, meta:setFireworkOn(meta,false)})` + `unregister` + 返回 true。
- [ ] Step 3: 写 `src/core/power-system.js`：
  - 构造：`this._dirty = new Set()`（键 `"x,y,z"`）；`this._lastPowered = new Map()`（键 `"x,y,z"` → bool，只记末端）；`this.pendingTntDetonations = []`；`this._applying = false`；`editor.subscribe((e) => this._onChanged(e))`（保存 unsubscribe）。
  - `_onChanged(event)`：`if (this._applying) return`；对每个 change 的格（及是否相关）：若 `change` 涉及引线 / 开关 / `tnt` / `firework_block`（按 `newId` 或 `oldId` 的名字）⇒ 把该格与**六邻**（含上下）入 `_dirty`（开关 / 末端是六邻判据，只扩散水平四邻会漏正上方 / 正下方的开关与末端）。
  - `resolveDirty()`：置 `_applying = true`，遍历 `_dirty`（取快照并清空），对每格若是引线（或它邻居里找引线）且未访问过 → `computeNetwork` → **若 `net.incomplete` 则 `continue`（跳过本网络：不写引线 id、不记末端记忆、不触发 TNT；等邻列加载后 `scanColumnInputs` 重新入队）** → 写引线 id（仅当不同才 `editor.setBlock`，**meta 原样透传**保留掩码位，即只换 id）→ 处理 targets：level 用 `fireworks.turnOn/turnOff`（仅在状态变化时调）；edge 用 `_lastPowered` 判上升沿入队 `pendingTntDetonations`、更新记忆；对没有记忆项的 edge：只写记忆，不触发。`finally` 恢复 `_applying`；若期间 `_dirty` 又有新项 → 再跑一轮（上限 8 轮防死循环，超限 console.warn）。
  - `toggleSwitch(x,y,z)`：读 id 是 `power_switch`/`power_switch_on`，换名字走 `editor.setBlock`（meta 传 0），把该格与**六邻**入 dirty，同步 `resolveDirty()`，返回新 `on` 布尔；否则返回 null。
  - `scanColumnInputs(column)`：扫 `column.edits`（`decodeBlockIndex`），凡 id 是引线 / 开关 / **末端（`tnt`、`firework_block`）** → 入 dirty（含六邻）；再 `resolveDirty()`。
  - `dispose()`：unsubscribe、清 `_dirty` / `_lastPowered` / `pendingTntDetonations`。
- [ ] Step 4: 跑 `node tools/run-unit-node.mjs --only=test-power-system.js,test-firework-system.js,test-power-network.js`，期望全绿（`test-firework-system.js` 零回归）。
- [ ] Step 5: 注册 `test-power-system.js` 进 `index.html` 与 `UNIT_NODE_SAFE`。

### Task 5: `Game` 装配 + 引线形状传播 + `findRailCell` 互斥 + `player` 开关单击

**Files:**
- Modify: `src/core/game.js`（构造 `this.power`、注入 `onTogglePowerSwitch`、column ready 调 `scanColumnInputs` + **`_fixPowerWireMasksInColumn` 掩码收敛**、帧循环 `_updatePower`、dispose）
- Modify: `src/core/world-editor.js`（`_propagatePowerWireShape` 挂 `setBlock` / `setBlocks`）
- Modify: `src/player/rail-ray.js`（落点占用判据加引线互斥）
- Modify: `src/player/player.js`（`_scanInteractTarget` + `_armDigBegin` + `_armTapInteract` + `_armHoldInteract` + `onTogglePowerSwitch` 形参）
- Create: `src/tests/test-power-wiring.js`（**Node 可跑**：WorldEditor 掩码传播 / Game 原型壳 / findRailCell 互斥 / 悬空掉落 / `_fixPowerWireMasksInColumn`）
- Create: `src/tests/test-power-switch-tap.js`（**浏览器档**，需 DOM：真实 `Player` 单击开关 / 三挥拆除 / 烟花方块回归 —— 因为 `Player` 构造调 `window.addEventListener`，Node 无 DOM，`unit-node-shim` 刻意不垫）
- （⚠️ `src/tests/test-rail-ray.js` **不改**：它的互斥断言归入 `test-power-wiring.js`；它是浏览器档，不要拿它当 `--only` 的 Node 参数）

**Interfaces:**
- Consumes: Task 4 的 `PowerSystem`；Task 1 的 `connOfMeta` / `metaWithConn` / `wireNeighborMask` / `isPowerWireBlock`
- Produces: `Game.power`（`PowerSystem`）；`Game.prototype._updatePower()`；`Game.prototype._fixPowerWireMasksInColumn(key, column)`；`Player` 构造参数 `onTogglePowerSwitch = null`（在 `onToggleFirework` 旁）

**Steps:**

- [ ] Step 1: 写失败测试（两块）：
  - `src/tests/test-power-wiring.js`（Node 档）：
    - `'world-editor: 放引线后邻居掩码重算（东西并排）'` — 左端掩码 = 东、右端 = 西；`connOfMeta` 是 nibble（`POWER_WIRE_CONN.xxx >> 2`）。
    - `'world-editor: 挖中间格后两端掩码归零'`。
    - `'world-editor: T 形中间格掩码 = 三向（west|east|south）'`。
    - `'world-editor: 引线悬空掉落（挖掉下方支撑 ⇒ 支撑传播把引线删掉）'` — 先铺地板+引线，再挖地板 ⇒ 引线变空气；不铺地板时引线保留。
    - `'Game._updatePower: 消费 power.pendingTntDetonations 调 explodeTnt 并清空'`（`Object.create(Game.prototype)` 壳，`game.explodeTnt` 记录）。
    - `'Game._fixPowerWireMasksInColumn: column ready 按邻居重算引线掩码（跨列收敛）'` — 列 (0,0) 的 (15,4,5) 与列 (1,0)（先 add 进 world）的 (16,4,5) 都是引线，旧 meta=0；调 `_fixPowerWireMasksInColumn` 后 `column.meta[blockIndex(15,4,5)]` 的 nibble = `POWER_WIRE_CONN.east >> 2`。
    - `'findRailCell: 已有引线拒放引线；已有轨道拒放引线；已有引线拒放轨道'`；`'findRailCell: 落点为空 ⇒ 可放'`；`'findRailCell: 穿透已铺引线落到下方实心顶面'`。
  - `src/tests/test-power-switch-tap.js`（**浏览器档**，需要 `index.html` 注册；夹具同 `test-pad-controls.js` 的 `makeFixture`/`aimFrom`）：
    - `'player 徒手单击开关 ⇒ 切换（真实 primaryDown/primaryUp）；不拆掉方块'`。
    - `'player 按住三连挥开关 ⇒ 拆除（不再切换）'`。
    - `'player 单击烟花方块仍工作（开关档插在烟花前，不掉既有行为）'`。
- [ ] Step 2: `rail-ray.js` 的 ⑤（已有轨道拒放）扩为 `isTrackBlock(occupant, registry) || isPowerWireBlock(occupant, registry)` —— 需要 import `isPowerWireBlock` 从 `../voxel/power-network.js`（`rail-ray.js` 已在 `player/`，可 import voxel 没问题）。
- [ ] Step 3: `world-editor.js` 加 `_propagatePowerWireShape(x, y, z, newId, report)`：本次变更格或其水平四邻中是引线 ⇒ 对每格引线（含自身，若自身是引线）用 `wireNeighborMask` 算 mask → `metaWithConn(cell.meta, mask)` → 若与当前 meta 不同则 `world.setBlock(x, y, z, cell.id, nextMeta)`（**保留 id**：on/off 归 `PowerSystem`）+ 记入 report。挂到 `setBlock`（`_propagateRailShape` 之后、remesh 之前）与 `setBlocks`（`for (const c of report.changes)` 循环里同位置）。
  - ⚠️ 走 `world.setBlock` 是否触发 `_emit`？`_propagateRailShape` 的同款写法是 `world.setBlock` + 手工 push report.changes（不 `_emit` 单独事件）—— 照抄它的结构（`_writeRailShape`）。
  - ⚠️ 不要 import 用不到的 `POWER_WIRE_CONN`（lint `no-unused-vars` warning）。
- [ ] Step 4: `game.js` 接线：
  - import `PowerSystem`；在 `this.fireworks` 构造之后：`this.power = new PowerSystem({ world: this.world, registry: this.registry, editor: this.editor, fireworks: this.fireworks })`。
  - `onColumnReady` 回调里：在 `_fixRailShapesInColumn(key, column)` 旁加 `this._fixPowerWireMasksInColumn(key, column)`；在 `fireworks.scanColumnEdits` 之后加 `if (this.power) this.power.scanColumnInputs(column);`。
  - 新增 `_fixPowerWireMasksInColumn(key, column)`（照 `_fixRailShapesInColumn`：只写 column 本地 typed array，不换方块名；`wireNeighborMask` 算 nibble，`metaWithConn` 写回）。
  - Player 构造注入 `onTogglePowerSwitch: (x, y, z) => this.power?.toggleSwitch(x, y, z) ?? null`。
  - 帧循环加 `this._updatePower()`（放在 `_updateTntChain(nowMs)` 之后、`_updateFireworks` 之前）；`_updatePower()` 实现：`if (!this.power) return; this.power.resolveDirty(); for (const [tx,ty,tz] of this.power.pendingTntDetonations) this.explodeTnt(tx,ty,tz); this.power.pendingTntDetonations.length = 0;`。
  - `dispose()` 里 `this.power?.dispose()`。
- [ ] Step 5: `player.js` 接线（按设计 §6）：
  - 构造签名加 `onTogglePowerSwitch = null`；`this._onTogglePowerSwitch = onTogglePowerSwitch;`。
  - 新方法 `_switchCellAtTarget()`（判 `isPowerSwitchBlock(id, this.registry)` → `[x,y,z]`）。
  - `_scanInteractTarget` 里在 `fw` 之前加 `const sw = this._switchCellAtTarget(); if (sw) return { kind: 'power-switch', cell: sw };`（矿车 > 实体 > 开关 > 烟花 > TNT）。
  - `_armDigBegin`：条件里加 `|| (hit.kind === 'power-switch' && this._onTogglePowerSwitch)`。
  - `_armTapInteract`：加 `if (tap.kind === 'power-switch') { const [x,y,z] = tap.cell; if (this._onTogglePowerSwitch) this._onTogglePowerSwitch(x,y,z); return; }`。
  - `_armHoldInteract`：加 `if (tap.kind === 'power-switch') { const [x,y,z] = tap.cell; if (!isPowerSwitchBlock(this.world.getBlockId(x,y,z), this.registry)) return; this._digRemove([x,y,z]); return; }`。
  - `RAIL_DROP_ITEM` 式归一：`_digRemove` 里 `removedName` 若是 `power_wire_on` 记 `power_wire`、`power_switch_on` 记 `power_switch`（用一个 `POWER_DROP_ITEM` 字面量对象，**不要**把两张表合进 `RAIL_DROP_ITEM` 免得语义混）。
- [ ] Step 6: 注册：`test-power-wiring.js` 进 `index.html` 与 `UNIT_NODE_SAFE`（Node 可跑）；`test-power-switch-tap.js` 只进 `index.html`（浏览器档，**不进** `UNIT_NODE_SAFE`）。
- [ ] Step 7: 跑验证：
  - Node：`node tools/run-unit-node.mjs --only=test-power-wiring.js,test-power-system.js,test-power-network.js`（**不要写 `test-rail-ray.js`** —— 它不在 Node 白名单，列进去 exit 1）。
  - 浏览器档（需 DOM 的那两个）：用 `?only=test-power-switch-tap.js,test-rail-ray.js` 在浏览器 harness 跑（临时 spec 导航 `/src/tests/index.html?only=…`，或整页。⚠️ `tests/unit-fast.spec.mjs` 走 `?only=light`，**跑不到**这两个文件；worktree 下 `MC_PORT=<自己的端口>` 并先核端口 cwd）。
  - 再跑 `npm run check`。

### Task 6: 像素验证（Tier 4）+ 最终门

**Files:**
- Create: `tests/power-wire-render.spec.mjs`
- Modify: `tools/test-tiers.mjs`（`SPEC_TIERS.pixel` 加 `'power-wire-render'`）

**Interfaces:**
- Consumes: 现有 Tier 4 探针冻结手法（`tests/rail-render.spec.mjs` 为模板：冻五动态源、固定 seed、读 GPU 像素）

**Steps:**

- [ ] Step 1: 照 `tests/rail-render.spec.mjs` 写 `tests/power-wire-render.spec.mjs`（冻 noon / 藏 HUD 与准心 / 取样框由 `camera.project` 算 / 正上方俯视 —— 引线是零厚度水平片）：
  - ☠️ **不能直接写 `power_wire_on`**：`PowerSystem` 会在下一帧按「没有开着的开关」把它结算回 off（实测：两次截图逐像素全同）。必须走真实开关路径：摆三格引线 + 南侧一个 `power_switch` → 截屏（off）→ `g.power.toggleSwitch(ox, wireY, oz+1)` 拨开 → 截屏（on）。
  - 引线判据：off vs on 在引线格取样框内逐像素差 > 40（变化像素数），且变化像素上 **R 通道均值** on 显著高于 off（实测 24.1 → 165.0）；off 红主导（R−G > 14）。
  - 开关判据：off vs on 在开关格取样框内逐像素差 > 20，且变化像素上**红度 R−G** on 显著高于 off（实测 13.1 → 62.3，差 > 20）。☠️ **不要写 `on 的 R 均值高于 off`**：开关 on 态只压暗 G/B、R 不变（实测 R 均值 71.1 → 62.3 反而降）。
- [ ] Step 2: 跑 `npx playwright test tests/power-wire-render.spec.mjs`（worktree 下 `MC_PORT=<自己的端口>`，先核端口 cwd），期望通过。
- [ ] Step 3: 归入 `tools/test-tiers.mjs` 的 `PIXEL` 数组（`'power-wire-render'`）。
- [ ] Step 4: 最终门 `npm run check` + 本轮改动的 Node 单测文件（Task 1~5 列出的 `--only` 合并）+ 新增 spec；全部绿后报告。

---

## Self-Review

- **Spec coverage**：§1 新方块 → Task 2；§2 掩码 → Task 1/5；§3 几何与贴图 → Task 2/3；§4 网络模型 → Task 1；§5 PowerSystem → Task 4；§6 徒手单击 → Task 5；§7 其它接线 → Task 2/5；§8 验证 → Task 6 + 各 Task 单测。无遗漏。
- **Step scan**：每个 Step 都有可执行命令或产物；无「适当处理」「视情况」类空行。
- **Type consistency**：`computeNetwork` 返回字段在 Task 1 定义、Task 4 消费；`pendingTntDetonations` 为 `number[][]`，Task 4 产生、Task 5 消费；`PowerSystem` 方法与 `Game` 接线名一致。
- **Review Focus**：五条各在 Task 4（1/2/3）、Task 5（4）、Task 2 Step 8（5）有对应测试或断言；第 2 条的跨列加载变体在 Task 4 Step 1 的「TNT 加载跨列顺序」用例。
- **Proportion**：计划 ~与 spec 同量级，无逐行代码搬运。
