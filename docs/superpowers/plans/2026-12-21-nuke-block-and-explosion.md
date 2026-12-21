# 核弹方块与核爆特效 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增实心 `box` 方块 `nuke`（程序化烘焙贴图）+ 5 秒引信 + 椭球范围方块按球壳 1.6 秒逐帧消失 + 8 秒蘑菇云过程特效（闪光球 / 火球壳 / 地面冲击环 / 烟粒池柱体与帽）。

**Architecture:** 常量与纯函数在 `src/voxel/nuke.js`（同构、无 three）；`src/core/nuke-system.js` 管引信表与分帧破坏游标，写世界只走 `WorldEditor.setBlocks`；`src/render/nuke-fx*.js` 四个 mesh 全用 TSL（零 canvas 贴图、零新增素材）；贴图由 `tools/nuke-textures.mjs` 程序化绘制。

**Tech Stack:** 浏览器 ESM、Node 26、pngjs（离线烘焙）、Playwright（Tier 4 像素 + E2E）、TSL（three/webgpu r185）。

**Spec:** `docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md`

## Global Constraints

- **不 commit**（AGENTS.md：提交必须等明确指令）。
- `nuke` 追加在 `src/voxel/blocks-data.js` **末尾**（BLOCKS 346 → 347）；`faces-data.js` 只有 `+Y` 位（index 2）是 `nuke_top`。
- 同构层（`src/voxel/`、`src/mesh/`）不得 import three、不得碰 DOM（`check:arch` 守）；`src/voxel/nuke.js` 与 `src/render/nuke-fx-config.js` 都是 three-free。
- 世界写入只走 `WorldEditor.setBlock / setBlocks`（红线 1）；不另开第二份体素缓存。
- 破坏清单跳过：空气、`registry.isIndestructible(id)`、`water` / `swamp_water`；`nuke` 不入删除列表，进 `chained`。
- 核弹破坏**不受** `canTntDestroyBlocks`（`tntDamage`）门控；核弹不接入通电网络（`isDrivenTarget('nuke') === null`）。
- 时间基准 `performance.now()`，禁 `Date.now()`。
- 所有粒子/特效 mesh 空闲 `visible=false`、`renderOrder: 3`、加入 `_renderWaterReflection` hidden 列表、`dispose()` 释放；TSL 常量色写 `vec3(r,g,b)`（禁 `vec3(new THREE.Color())`）；逐实例属性 ≤7（+position = 8）；`Fn` 不返回多键；暖色壳/烟用 `NormalBlending`。
- 注释用中文；新单测注册 `src/tests/index.html` 与 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE`；新 spec 归档进 `tools/test-tiers.mjs` 的 `SPEC_TIERS`。
- 不跑 `npm test` 全套、不跑 `npm run bench`（本改动不碰 mesher / materials / scheduler 本体；空闲零 draw call 的回归用 `nuke.spec.mjs` 的**同帧 A/B** `renderStats().drawCalls` 断言兼管，按 `docs/testing-policy.md` §6 可免 bench）；负向验证用 `cp` 副本还原，禁 `git checkout`。
- 改 `tools/test-tiers.mjs` 后必须跑 `node tools/test-unit-node-runner.mjs` 与 `node tools/run-unit-node.mjs --only=test-runner-tiers.js`（分档清单自身的契约，policy §6）。
- 新增贴图后 `npm run atlas` / `npm run icons` 必须重跑（否则 `test-mesher.js` 的「faces-data 全部 tile 存在于 atlas」与 `check:data` 会红）；时机：Task 2 声明 `nuke` 之后（Task 2 Step 6）。
- **性能口径（实测，不是估）**：`collectBlastCells` 满石头 R=24 产出 **39,005 格**（解析体积 ≈39,086），预热后 collect+sort ≈ **1.1ms**（collect 0.58 + sort 0.53；冷启动首次约 14.8ms）；60fps 分帧 77~95 帧有提交，总 CPU **81~86ms**，单帧峰值 **2.0~4.3ms**（p95 1.6~2.9ms），类地形（~9,700 格）峰值 0.72ms。验收门：引爆帧收集 ≤ 20ms，分帧单帧峰值 ≤ 5ms。

## Review Focus

1. **TNT 炸到核弹必须点燃而不是删掉**：`_applyExplosion` 的 `destroy` 列表若不过滤 `nuke`，`tntDamage=true` 时 TNT 直接把核弹从世界删了、没有 5 秒引信 —— 必须过滤 + 5×5×5 扫描调 `igniteNuke`。
2. **分帧破坏真的分帧**：引爆后 0ms 与 800ms 快照必须不同（单调递减），且 2000ms 后清零；若游标一次提交完（或 `blastFront` 恒 1），E2E 三快照相等会真红。
3. **引信到期不重验方块**：引信 5 秒内若该格被挖掉/被别的爆炸删掉，到期仍要引爆（中心格已是空气，照做破坏/伤害/特效），与 TNT 同口径。
4. **枪击 / MAG7 不得删核弹**：`isWeaponDestructible(nuke) === false`（`WEAPON_ONLY_IMMUNE` 加 `'nuke'`），`_fireHitscan` 命中 `nuke` 调 `onIgniteNuke` 并早退；漏掉则普通枪开着 `gunBlockDamage` 会把核弹删掉、不点燃。
5. **空闲零开销**：四个特效 mesh + 引信表/爆炸表为空时每帧只是一次长度/布尔判断，全部 mesh `visible=false`；`dispose()` 释放 geometry/material 并从 scene 移除；E2E 做**同帧 A/B**：读基线 → `nukeFx.meshes` 全 `visible=true` 再读（应 `>` 基线）→ 恢复隐藏后回读（应 `===` 基线）并断言全 `!visible`（不能跨帧比 drawCalls 严格相等：坑被炸空后 section 变化本就改 drawCalls）。
6. **跨列/未加载列**：`collectBlastCells` 只读 `state === 'ready'` 的列；分帧期间列被卸载时 `editor.setBlocks` 的 `column-missing` 跳过不报错。
7. **实体遍历必须是快照**：`[...this.entities.entities()]`（活迭代器在 `damageEntity` 致死 despawn 后漏访项，实测只看到 a,d）；Node 壳必须注入 `entities` 与 `blockHitFx: { spawnDeathBurst() {} }`（`_onEntityDeath` 非可选链调它）。
8. **冲击环与烟粒的参数必须是 spec §4 新定的值**：不能用 cinder 的 `makeShockPass` 归一化常量（`front 0.15→0.95` / `shockWidth 0.07` 是给 `scale=6` 的）；本环 `scale=30`、`start=0.04 / end=0.933 / band=0.04`；cap drag=0.9、cap 发射数=420、stem 发射率=45 粒/s。

---

### Task 1: 贴图烘焙（程序化像素表 → PNG + meta + check-data 门）

**Files:**
- Create: `tools/nuke-textures-fingerprint.mjs`
- Create: `tools/nuke-textures.mjs`
- Create: `assets/textures/nuke_side.png` / `assets/textures/nuke_top.png` / `assets/textures/nuke_textures.meta.json`（脚本产物）
- Modify: `package.json`（`"nuketextures": "node tools/nuke-textures.mjs"`）
- Modify: `tools/check-data.mjs`（新增 `[核弹贴图]` 环节，在 `checkPowerTextures()` 调用旁加 `checkNukeTextures()`）

**Interfaces:**
- Produces: `NUKE_TEXTURES`（`{ nuke_side: { source:'procedural_nuke_side' }, nuke_top: { source:'procedural_nuke_top' } }`）、`NUKE_TEX_FROZEN`（`nuke_side: {size:[16,16], mean:[118.9492,103.75,44.5625], opaque:256}`、`nuke_top: {size:[16,16], mean:[88.6719,76.2109,82.1875], opaque:256}`）、`NUKE_TEX_META`（`assets/textures/nuke_textures.meta.json`）、`nukeOutputPath(name)`、`nukeTexturesFingerprint()` → `{input, paramsSha256}`（程序化源无外部文件 ⇒ 指纹 = 像素表 + 冻结均值 + 版本号哈希）。
- 像素表（**逐字写入脚本，这是唯一权威**；`K`=轮廓 `#1b1e22`、`D`=钢壳暗 `#4a5158`、`M`=钢壳中 `#5c646c`、`L`=钢壳亮 `#6e7780`、`H`=铆钉高光 `#c9d1d6`、`Y`=三叶黄 `#f2c21a`、`B`=三叶黑 `#15161a`、`R`=引信红 `#d62828`、`r`=引信暗红 `#9d1c1c`）：

`nuke_side`（16 行，自上而下）：
```
KKKKKKKKKKKKKKKK
KKYKYKYKYKYKYKYK
KKYKYKYKYKYKYKYK
KDHDDYYYYYYDDHDK
KDDDYYYYBBYYLDDK
KDDYYYYYBYYYYDDK
KDLYYYYYYYYYYDDK
KDDYYYYBBYYYYLDK
KDDYBBYBBYBBYDDK
KDDYBBBYYBBBYMDK
KDLYBBYYYYBBYDDK
KDDDYYYYYYYYMLDK
KDHDLYYYYYYDLHDK
KYKYKYKYKYKYKYKK
KYKYKYKYKYKYKYKK
KKKKKKKKKKKKKKKK
```
`nuke_top`（16 行，自上而下）：
```
KKKKKKKKKKKKKKKK
KLLLLLLDMLLLLLLK
KLHLMDLMDDMDLHLK
KLLMDDMDDMDDMLLK
KLMDDMDDMDDMLDLK
KLDDMrrrrrrDDMLK
KLDMLrRRRRrLMDLK
KDMDDrRKKRrMDDMK
KMDLMrRKKRrDDMDK
KLDMDrRRRRrDMLLK
KLMDDrrrrrrMDDLK
KLDDMLDMDDMDLMLK
KLLMDDMDLMDDMLLK
KLHLLMDDMDDMLHLK
KLLLLLLMDLLLLLLK
KKKKKKKKKKKKKKKK
```
（两表均为 16 行 × 16 列；`NUKE_TEX_FROZEN` 的均值 = 按这两张表用 `NUKE_PALETTE` 逐字符算出的值，实测 `nuke_side` = `[118.9492, 103.75, 44.5625]`、`nuke_top` = `[88.6719, 76.2109, 82.1875]`；若实现后脚本算出的值不一致，以脚本实际输出回填。）

- [ ] **Step 1: 写 `tools/nuke-textures-fingerprint.mjs`**（照 `power-textures-fingerprint.mjs` 结构）：导出 `NUKE_PALETTE`、`NUKE_PIXEL_ROWS`（上面两张表的完整 16×16 数组，逐字拷贝）、`NUKE_TEXTURES`、`NUKE_TEX_FROZEN`、`NUKE_TEX_META`、`nukeOutputPath(name)`、`nukeTexturesFingerprint()`（`input = sha256(JSON.stringify({NUKE_PIXEL_ROWS, NUKE_PALETTE, NUKE_TEX_FROZEN, version:'1'})).slice(0,12)`）。
- [ ] **Step 2: 写 `tools/nuke-textures.mjs`**：读 `NUKE_PIXEL_ROWS` → 逐字符查 `NUKE_PALETTE` 写 RGBA（alpha 恒 255）→ 写 `assets/textures/nuke_side.png` / `nuke_top.png` + `nuke_textures.meta.json`（`{ version:1, fingerprints:{input}, textures:{name:{size,mean,opaque}} }`）。确定性（无随机）。
- [ ] **Step 3: 跑 `node tools/nuke-textures.mjs`**，把实际均值回填进 `NUKE_TEX_FROZEN`（若有差异以实测为准，重新跑一次让 meta 与 FROZEN 一致）。
- [ ] **Step 4: `tools/check-data.mjs` 加 `checkNukeTextures()`**（照 `checkPowerTextures` 结构）：① `nuke_textures.meta.json` 存在且合法；② `meta.fingerprints.input === nukeTexturesFingerprint().input`（过期报「跑 npm run nuketextures」）；③ 两张 PNG 存在、16×16、256 全不透明、均值与 `NUKE_TEX_FROZEN` 逐通道差 ≤ 1e-2；④ `nuke_side` / `nuke_top` 已在 `assets/atlas.json` 的 `tiles`；⑤ `FACES_DATA.nuke` 六位引用这两张 tile。调用点放在 `checkPowerTextures()` 之后。
- [ ] **Step 5: 验证（此时 atlas 还没 nuke tile，检查:data 的 ④ 会红 —— 属预期，留到 Task 2 末重跑 atlas 后合）**：`node tools/nuke-textures.mjs` 输出两张 PNG + meta；`node -e "import('./tools/nuke-textures-fingerprint.mjs').then(m=>console.log(m.nukeTexturesFingerprint()))"` 打印 input。
- [ ] **Step 6: 提交**（等用户明确指令，本任务末不 commit）。

### Task 2: `nuke` 方块声明 + 常量与纯函数（`src/voxel/nuke.js`）

**Files:**
- Modify: `src/voxel/blocks-data.js:650-652`（末尾 `deepslate_tile_wall` 之后追加 `nuke`）
- Modify: `src/voxel/faces-data.js`（`nuke: ['nuke_side','nuke_side','nuke_top','nuke_side','nuke_side','nuke_side']`）
- Modify: `src/voxel/wet-material-data.js`（`nuke: WET_CLASS.METAL`）
- Create: `src/voxel/nuke.js`
- Create: `src/tests/test-nuke.js`
- Modify: `src/player/weapons/weapon-target-policy.js`（`WEAPON_ONLY_IMMUNE` 加 `'nuke'`）
- Modify: `src/tests/test-weapons.js`（加两条断言，见 Step 4）
- Modify: `src/tests/index.html`（`import './test-nuke.js';`）
- Modify: `tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 加 `'test-nuke.js'`）
- Modify: 冻结计数单测 rebaseline（见 Step 5）

**Interfaces:**
- Produces（`src/voxel/nuke.js`，全部 `export`；three-free）：
  - `NUKE = Object.freeze({ radius:24, upRatio:0.8, downRatio:0.55, fuseMs:5000, blastDurationMs:1600, damageMax:150, damageInner:6, damageRadius:24, shakeRadius:64 })`
  - `NUKE_AUDIO = Object.freeze({ explosion:'explosion', explosionVolume:0.9, rumble:'rain_thunder', rumbleVolume:0.8, tick:'single-touch', tickVolumeMin:0.35, tickVolumeMax:0.6 })`
  - `NUKE_BLOCK_NAME = 'nuke'`
  - `ellipsoidRadius(dx, dy, dz)` → number（`sqrt((dx²+dz²)/R² + dy²/Ry²)`，`Ry = dy >= 0 ? R*upRatio : R*downRatio`；`N=0` 时 `dx=dz=dy=0` 为 0，避免 0/0 → NaN）
  - `blastFront(t)` → `1 − (1 − clamp01(t))²`
  - `fuseTickSchedule(fuseMs = NUKE.fuseMs)` → number[]（t=0 起；t < 0.6·fuseMs 步长 1000；之后步长 `max(80, (fuseMs−t)·0.25)`；严格 `< fuseMs`；实测 5000 → [0,1000,2000,3000,3500,3875,4156.25,4367.19,4525.39,4644.04,4733.03,4813.03,4893.03,4973.03]，14 项）
  - `damageAt(distance)` → `d <= damageInner ? damageMax : (d >= damageRadius ? 0 : damageMax * (1 − (d − damageInner)/(damageRadius − damageInner)))`
  - `collectBlastCells({ world, registry, center })` → `{ cells: Array<{x,y,z,r}>, chained: Array<{x,y,z}> }`（见 Global Constraints 的过滤；按 column 边界循环读 `col.blocks` typed array + `blockIndex`；`cells` 按 `r` 升序稳定排序（桶排序 64 桶亦可）；只处理 `col.state === 'ready'`）
- Consumes: `WORLD_MIN_Y` / `WORLD_MAX_Y` / `blockIndex`（`voxel/constants.js`）；`registry.idOf('air'|'water'|'swamp_water'|'nuke')` 与 `registry.isIndestructible(id)`。

**Steps:**

- [ ] **Step 1: 写失败测试 `src/tests/test-nuke.js`**（Node 档；夹具 `createRegistry()` + `BLOCKS` + ready 的 `ChunkColumn`（铺满 stone 或按用例摆格）+ `WorldData`），至少含：
  - `'NUKE 常量冻结且派生自指定值'`：`Object.isFrozen(NUKE)`、`radius===24`、`upRatio===0.8`、`downRatio===0.55`、`fuseMs===5000`、`blastDurationMs===1600`、`damageMax===150`、`damageInner===6`、`damageRadius===24`、`shakeRadius===64`。
  - `'ellipsoidRadius: 上下不对称 + 中心为 0 + 边界 1'`：`(0,0,0)===0`；`(24,0,0)===1`；`(0, 24*0.8, 0)===1`；`(0, -24*0.55, 0)===1`；`(0, 24*0.8+0.01, 0)>1`；`(0, -24*0.55-0.01, 0)>1`。
  - `'blastFront: 0→0、1→1、单调、outQuad（0.2→0.36、0.5→0.75）'`；`blastFront(-1)===0`、`blastFront(2)===1`。
  - `'fuseTickSchedule: 严格递增、全部 < fuseMs、14 项、末段间隔最小 80'`：`assertDeepEqual(fuseTickSchedule(5000), [0,1000,2000,3000,3500,3875,4156.25,4367.1875,4525.390625,4644.04296875,4733.0322265625,4813.0322265625,4893.0322265625,4973.0322265625])`（浮点逐位，若 JS 运算有尾数差按实际输出回填，不允许近似放宽）。
  - `'damageAt: 三段（0→150、6→150、15→75、24→0、100→0）'`。
  - `'collectBlastCells: 过滤空气/基岩/水/nuke，nuke 进 chained'`：在半径内放 `stone` / `bedrock` / `water` / `swamp_water` / `nuke` / 空气，断言：stone 在 `cells`；bedrock、water、swamp_water、空气不在；nuke 不在 `cells` 而在 `chained`；`cells` 的 `r` 非递减。
  - `'collectBlastCells: 未 ready 的 column 跳过'`：邻列加进 world 但 `state='generating'`，该列的石头不入 `cells`。
  - `'collectBlastCells: 不越界（y 钳到 [WORLD_MIN_Y, WORLD_MAX_Y)）'`：`center y=-25` 时不抛错且不产生越界坐标。
  - `'power-network: nuke 不是受驱动末端（isDrivenTarget('nuke') === null）'`（import `../voxel/power-network.js`）。⚠️ `isWeaponDestructible` / `isMag7Candidate(nuke)` 的断言归 `test-weapons.js`（Step 4），**不在本文件重复写**。
- [ ] **Step 2: 跑 RED**：`node tools/run-unit-node.mjs --only=test-nuke.js` → 期望 FAIL（模块/导出不存在）。
- [ ] **Step 3: 实现**
  - `blocks-data.js` 末尾追加（含注释：末尾追加纪律 / 核弹原因）：
    `{"name":"nuke","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},`
  - `faces-data.js` 加 `nuke: ['nuke_side','nuke_side','nuke_top','nuke_side','nuke_side','nuke_side'],`（注释：只有 +Y 是 nuke_top）。
  - `wet-material-data.js` 加 `nuke: WET_CLASS.METAL,`。
  - `src/voxel/nuke.js`：按 Interfaces 写常量与全部纯函数（文件头注明「同构纯函数，无 three/DOM；常量唯一权威，渲染/游戏/测试不得另写字面量」）。`collectBlastCells` 用 column 边界循环：`cx` 从 `floor((cx0−R)/16)` 到 `floor((cx0+R)/16)`，`cz` 同理；对每列取 `box = {x0:max(cx0−R,bx0), x1:min(cx0+R,bx0+15), z0:…, z1:…}`；`lx=x−bx0`、`lz=z−bz0`、`idx=blockIndex(lx,y,lz)`、`id=col.blocks[idx]`；`y` 范围 `[max(WORLD_MIN_Y, cy−ceil(R*downRatio)), min(WORLD_MAX_Y−1, cy+ceil(R*upRatio))]`；`r=ellipsoidRadius(dx,dy,dz)`，`r>1` 跳过。
  - `weapon-target-policy.js`：`WEAPON_ONLY_IMMUNE = new Set(['nuke'])`，注释更新（v2.90 起首次启用：核弹只能被点燃，不能被枪/MAG7 删掉）。
- [ ] **Step 4: 加 `test-weapons.js` 用例**：改 `WEAPON_BLOCK_NAMES` 加 `'nuke'`，加一条断言 `isWeaponDestructible(idOf('nuke')) === false` 与 `isMag7Candidate(idOf('nuke')) === false`（`makeRegistryWithWeaponBlocks` 的 `indestructible` 不需要改：nuke 靠 `WEAPON_ONLY_IMMUNE`，不靠 `indestructible`）。这是武器策略断言的**唯一**落点（`test-nuke.js` 不重复写）。
- [ ] **Step 5: 冻结计数单测 rebaseline**（只改事实计数，不改阈值）：`test-inventory.js`（`all.length` 346→347、`names.length` 333→334、`new Set(names).size` 333→334、`rest.length` 324→325、`filled.length` 333→334、`inv.slots[333]` → `inv.slots[334]`）、`test-inventory-ui.js`（`slots.length` 333→334、末槽清空下标 332→333、`idxs.includes(332)`→`333`、`mc-slot` 计数 333→334 与清空后 331→332）、`test-block-registry.js`（3 处 346→347）、`test-orientation.js`（`all.length` 346→347；`enabled` 105 不变、`disabled` 241→242，补注释）、`test-bush-grass.js`、`test-stone-bricks.js`、`test-power-wire-shape.js`（346→347）、`test-palace-blocks.js`（`215+83+4+44+1`，注释加 nuke）、`test-wet-surface.js`（`target.length` 324→325）、`test-xiuxian-blocks.js` 若有 346 字面量一并改（实测只有标题注释含 346，可不动）。`test-firework-state.js` 的「下标 ≥ 191」锚不受影响，不动。
- [ ] **Step 6: 跑 GREEN**：`node tools/run-unit-node.mjs --only=test-nuke.js,test-weapons.js,test-inventory.js,test-orientation.js,test-bush-grass.js,test-stone-bricks.js,test-power-wire-shape.js,test-palace-blocks.js,test-wet-surface.js,test-firework-state.js` → 全绿（⚠️ **不要列 `test-block-registry.js`** —— 它不在 `UNIT_NODE_SAFE`，列了会被 `run-unit-node.mjs` 以 exit 1 拒跑；`test-block-registry.js` 与 `test-inventory-ui.js` 都是浏览器档，在 Task 5 Step 7 的临时 spec 里用 `?only=test-inventory-ui.js,test-block-registry.js` 一起跑）。随后重跑烘焙（新 tile 入 atlas）并验证：`node tools/build-atlas.mjs && node tools/bake-icon-atlas.mjs && npm run check` → 期望 exit 0（此时 `[核弹贴图]` 与 `test-mesher` 的 atlas 断言都具备前提）。⚠️ 在重跑 atlas 前不要跑 `test-mesher.js`（它的「faces-data 全部 tile 存在于 atlas」会红）。

### Task 3: `NukeSystem`（引信 + 分帧破坏 + 引爆结算）

**Files:**
- Create: `src/core/nuke-system.js`
- Create: `src/tests/test-nuke-system.js`
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 加 `'test-nuke-system.js'`）

**Interfaces:**
- Consumes: `src/voxel/nuke.js` 的 `NUKE`、`fuseTickSchedule`、`blastFront`、`collectBlastCells`、`damageAt`；`editor.setBlock` / `setBlocks`；`world.getBlockId` / `readCell`；`registry.idOf('nuke')`。
- Produces:
  - `new NukeSystem({ world, registry, editor, onTick, onDetonate, now = () => performance.now() })`
  - `ignite(x, y, z, nowMs?)` → boolean（该格是 `nuke` 且不在引信表 ⇒ 入表并返回 true；否则 false，**不重置**已有引信计时）
  - `update(nowMs)` → void（① 引信 tick 回调 `onTick(x,y,z,progress)`（progress=已过时刻/dueAt 前窗口，0..1 供音量）；到期回调 `onDetonate(x,y,z,nowMs)` 并移出引信表；② 每个 active blast：`t=(nowMs−startMs)/blastDurationMs`，`front=blastFront(t)`，把 `cells[cursor]` 中 `r <= front` 的连续段切片 `{x,y,z,id:0}` 调一次 `editor.setBlocks`；`t>=1` 或游标走完时提交剩余全部并移除该项）
  - `registerBlast(center, cells, startMs)`（引爆帧由装配层调；把 `chained` 里的核弹逐个 `ignite(x,y,z, nowMs)` 也可放这里或装配层 —— **放这**：`detonateNow(x,y,z,nowMs)` 内部完成 self-removal + collect + registerBlast + chained ignite）
  - `detonateNow(x, y, z, nowMs)` → `{center, cells, chained}`（**只做数据层**：若该格仍是 nuke → `editor.setBlock({id:0})`；`collectBlastCells`；`registerBlast(center, cells, nowMs)`；对 `chained` 每项 `ignite(x,y,z,nowMs)`；返回值给装配层）。**伤害/特效/音效/震屏不在本类**（属装配层 `Game._detonateNuke`，见 Task 4）
  - `fuseCount()` / `activeBlastCount()` / `debugState()` → `{ fuses:number, activeBlasts:number, cellsRemaining:number, detonated:number }`；`reset()` / `dispose()`

**Steps:**

- [ ] **Step 1: 写失败测试 `src/tests/test-nuke-system.js`**（Node 档；夹具 `createRegistry()` + `BLOCKS` + ready 列（铺 stone 或指定格）+ `WorldData` + `WorldEditor`（假 scheduler `{remeshSections(){}, enqueueLight(){}}`））：
  - `'ignite: 只接受 nuke 格；重复 ignite 不重置计时'`：放 nuke → `ignite` true；再 `ignite` false；`fuseCount()===1`。
  - `'update: 5 秒前不引爆、到点引爆并移出引信表'`：`ignite(…, 1000)`；`update(1000+4999)` → `detonated===0`；`update(1000+5000)` → `onDetonate` 被调一次、`detonated===1`、`fuseCount()===0`。
  - `'onTick: 按 fuseTickSchedule 回调（14 次到 5000ms 前）'`：驱动 update 跨 5000ms（分多步）收集 tick 时刻，次数 = `fuseTickSchedule(5000).length`，严格递增。
  - `'detonateNow: 核弹自身被清空 + 登记 blast（cells>0）'`。
  - `'分帧破坏: 0ms 不提交（front=0 仅 r=0 的无）、800ms 快照 < 2000ms 后快照、终帧删完'`：先 `update(now)` 无提交、`update(now+800)` 后 stone 数量下降但未清空、`update(now+2000)` 后半径内全部空气（与水/基岩保留）；`activeBlastCount()===0`。
  - `'分帧破坏: 终帧 t>=1 时把剩余一次性提交（不丢）'`：直接 `update(now + blastDurationMs + 1)` → 一次提交全部剩余。
  - `'链式: chained 里的核弹进引信表（5 秒后各自引爆）'`：放两个 nuke 在半径内 → 引爆第一个 → `fuseCount()===1`（第二个在引信表），`detonated===1`。
  - `'引信到期不重验方块: 引爆前把 nuke 格删成空气，到期仍触发 onDetonate'`。
  - `'reset/dispose: 清空引信与 blast 表'`。
- [ ] **Step 2: 跑 RED**：`node tools/run-unit-node.mjs --only=test-nuke-system.js` → FAIL（模块不存在）。
- [ ] **Step 3: 实现 `src/core/nuke-system.js`**（文件头注释：主线程服务、红线 1（写世界只走 editor）、引信/爆炸进度是瞬态不落盘、单帧提交一次 setBlocks、`chained` 走 5 秒引信不瞬间连环）。
- [ ] **Step 4: 跑 GREEN**：`node tools/run-unit-node.mjs --only=test-nuke-system.js,test-nuke.js`。

### Task 4: `Game` / `Player` / `WeaponController` 接线（三条点燃路径 + 引爆结算 + `_applyExplosion` 过滤 + `entityBodyCenter` 助手）

**Files:**
- Modify: `src/core/game.js`（import；装配 `NukeSystem`；`igniteNuke`；`_updateNuke(nowMs)`；`_applyExplosion` 过滤 + 5×5×5 点燃；`_detonateNuke` 结算；`entityBodyCenter`；`_renderWaterReflection` hidden；`dispose`）
- Modify: `src/player/player.js`（构造参数 `onIgniteNuke`；`igniteNuke()`；`_scanInteractTarget` 加 nuke（在 tnt 之前或之后？**在 `tnt` 之后**，优先级链末尾）；`_digInteract` 处理；`_armDigBegin` 分支；weaponController 注入 `onIgniteNuke`）
- Modify: `src/player/weapons/weapon-controller.js`（构造参数 `onIgniteNuke = null`；`_fireHitscan` 命中 nuke → 调回调并早退）
- Create: `src/tests/test-nuke-wiring.js`（Node 档，`Object.create(Game.prototype)` 壳，照 `test-tnt-chain.js` / `test-firework-wiring.js`）
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 加 `'test-nuke-wiring.js'`）

**Interfaces:**
- Produces:
  - `Game.igniteNuke(x, y, z)` → boolean（`this.nuke.ignite(x,y,z, performance.now())`；`this.nuke` 缺省 ⇒ false）
  - `Game.prototype._updateNuke(nowMs)`（`if (!this.nuke) return; this.nuke.update(nowMs);`；帧循环调用点：`_updatePower()` 之后、`_updateFireworks(nowMs, dt)` 之前）
  - `Game.prototype._detonateNuke(x, y, z, nowMs)`（**装配层**：先 `const res = this.nuke.detonateNow(x, y, z, nowMs)` 做数据层（self-remove/collect/register/chained ignite），再做：④ 特效 `this.nukeFx?.detonate([x+0.5,y+0.5,z+0.5], nowMs)`；⑤ 玩家伤害（`physics.aabb()` 中心）、实体伤害（**`[...this.entities.entities()]` 快照** + `entityBodyCenter` + `damageAt`，`WEAPON_HITTABLE_TYPES` 过滤，`damageEntity`）、矿车 `destroyInRadius([x,y,z], NUKE.radius)`、震屏 `shake(Math.max(0, Math.min(1, 1 − d/64)))`（`d` = 相机到爆心；**仓库没有导出的 `clamp01`**，直接内联）、音效 `explosion` 0.9 + `rain_thunder` 0.8）
  - `Game.prototype.entityBodyCenter(entity)` → `[x, y+half, z]`（把 `_cinderBlast` 里的 inline 三元链搬进来，`_cinderBlast` 改用它）
  - `Player` 构造参数 `onIgniteNuke = null`、方法 `igniteNuke(x,y,z)`（透传给 `_onIgniteNuke`）
  - `WeaponController` 构造参数 `onIgniteNuke = null`；`_fireHitscan` 中 `hitId === registry.idOf('nuke')` 分支在 tnt 分支之后：`if (this.onIgniteNuke) this.onIgniteNuke(bx,by,bz); return this._makeEffect(weapon, aim, end);`
- Consumes: Task 2 的 `NUKE`、`collectBlastCells`、`damageAt`、`NUKE_AUDIO`；Task 3 的 `NukeSystem`。

**Steps:**

- [ ] **Step 1: 写失败测试 `src/tests/test-nuke-wiring.js`**（Node 档，`Object.create(Game.prototype)` 壳；**必须注入**：`world/registry/editor/nuke(真实 NukeSystem)/zombies:{activeEntities:()=>[]}/minecarts:null/audioManager:null/explosionSprite:{spawn(){}}/explosionRenderer:{burst(){}}/nukeFx:null/camera:{position:{toArray:()=>[0,0,0]}}/player:null/entities:{entities:()=>[], get:()=>null}/blockHitFx:{spawnDeathBurst(){}}/canTntDestroyBlocks:true/_tntScheduled:new Set()/_tntChain:[]/_ignitingTnt:new Set()/_tntExploded:0` —— `entities` 与 `blockHitFx` 不可省：`damageEntity` 读 `this.entities.get(id)`，致死走 `_onEntityDeath` → `this.blockHitFx.spawnDeathBurst(...)`（非可选链），漏了会在「半径内实体致死」用例 TypeError；`_applyExplosion` 用例需要 `canTntDestroyBlocks=true` 与四个 `_tnt*` 字段（否则 `_tntExploded++` 得 NaN）：
  - `'Game.igniteNuke: nuke 格 → true 并进 nuke 引信表；非 nuke → false'`。
  - `'Game._applyExplosion: tntDamage=true 且 destroy 含 nuke 格 ⇒ nuke 不被删、被点燃（进引信表）'`（构造 `result = { center:[x,y,z], destroy:[{x:nx,y:ny,z:nz}], chain:[] }`，放一个 nuke 在 destroy 内；调 `_applyExplosion`；断言该格仍是 nuke 且 `nuke.fuseCount()===1`）。
  - `'Game._applyExplosion: 5×5×5 内 nuke（不在 destroy）也点燃'`。
  - `'Game._detonateNuke: 核弹自身清空 + blast 登记 + 链式 ignite + 玩家/实体伤害 + 矿车 destroyInRadius + 震屏 + 音效计数'`（stub 各服务记录调用；玩家 `physics.aabb()` 中心在半径内 ⇒ `_damagePlayer` 被调且血量下降；半径外实体不受伤；半径内实体扣血 `damageAt(d)`）。⚠️ 实体用例必须包含一个**半径内且会被打死的实体**（health ≤ 伤害），用来验证 `[...entities()]` 快照：注入一个会删掉自己之后项的自定义 `entities()` 迭代器（或真实 `EntityManager` + 两三个实体）→ 断言全部存活实体都收到伤害（活迭代器会漏，实测只看到首尾两项）。
  - `'Game.entityBodyCenter: 6 种 feet 类型 + dragon 中心与既有 inline 口径同值'`：`zombie/soldier/ignis/guardian/passive/creeper` 脚底语义 = `y + height/2`（passive 按 `PASSIVE_SPECIES[state.species].height` **逐 species** 取，cow 1.4 ⇒ 0.7；不拿 `tests/enemy-roster.mjs` 当 passive 全量真值 —— 名册只登记了 pig 0.9），`dragon` = `y + 0`。若 Node 单测方便 import `tests/enemy-roster.mjs` 则只对非 passive 类型对照其 `bodyCenterOffset`（注意其 passive 行是 pig），否则在测试内按各 config 常量手算期望值并注释来源，不 import `tests/`。
  - `'WeaponController: 命中 nuke 调 onIgniteNuke 并早退（不走破坏）'`：fixture `blockQuery.getBlockId = () => ids.nuke`（需给 `makeRegistryWithWeaponBlocks` 加 `nuke` 或单独 fixture）；`blockDamageEnabled=true`；`_fireHitscan` → `onIgniteNuke` 被调 1 次、`editor.singleCalls` 不增。
  - `'Player.igniteNuke: 透传回调返回值'`（最小 Player 壳或只测 `igniteTnt` 同款结构）。
- [ ] **Step 2: 跑 RED**：`node tools/run-unit-node.mjs --only=test-nuke-wiring.js` → FAIL。
- [ ] **Step 3: 实现接线**
  - `game.js`：
    - import `NukeSystem` / `NUKE` / `NUKE_AUDIO` / `collectBlastCells` / `damageAt` / `NUKE_BLOCK_NAME`。
    - 构造（`this.power` 之后）：`this.nuke = new NukeSystem({ world:this.world, registry:this.registry, editor:this.editor, onTick:(x,y,z,p)=>this._onNukeTick(x,y,z,p), onDetonate:(x,y,z,now)=>this._detonateNuke(x,y,z,now) })`。`_onNukeTick` 播 `NUKE_AUDIO.tick`，音量 `tickVolumeMin + (tickVolumeMax−tickVolumeMin)*progress`。
    - Player 构造注入 `onIgniteNuke: (x,y,z)=>this.igniteNuke(x,y,z)`。
    - 帧循环 `_updatePower()` 之后加 `this._updateNuke(nowMs);`。
    - `_applyExplosion`：④ 破坏事务过滤里加 `&& this.registry.idOf(NUKE_BLOCK_NAME) !== ...` —— 具体：在 `pending` 之外，`result.destroy.filter((c) => !pending.has(...) && this.world.getBlockId(c.x,c.y,c.z) !== nukeId)`；⑤ 之后加 5×5×5 扫描 nuke 逐个 `this.igniteNuke(...)`（不受 `canTntDestroyBlocks` 门控）。
    - `_detonateNuke` 按 Interfaces 描述的 ④（特效）与 ⑤（伤害/矿车/震屏/音效）实现，数据层交给 `this.nuke.detonateNow(...)`。
    - `entityBodyCenter(entity)` 抽出；`_cinderBlast` 改用它。
    - `_renderWaterReflection` hidden 加 `if (this.nukeFx) hidden.push(...this.nukeFx.meshes);`（Task 5 建 `this.nukeFx` 后再接，或现在 `?.` 安全）。
    - `dispose()`：`this.nukeFx?.dispose(); this.nuke?.dispose();`
  - `player.js`：构造加 `onIgniteNuke = null`；`this._onIgniteNuke = onIgniteNuke;`；`igniteNuke(x,y,z)`；`_scanInteractTarget` 在 `tnt` 之后加 `const nuke = this._nukeCellAtTarget(); if (nuke) return { kind:'nuke', cell: nuke };` + `_nukeCellAtTarget()`（**并同步更新 `_scanInteractTarget` 与 `_digInteract` 的 JSDoc：@returns 联合类型加 `{kind:'nuke', cell:number[]}`、优先级链描述加 nuke**）；`_armDigBegin` 在 `tnt` 分支后加 `else if (hit && hit.kind === 'nuke') { if (this.viewArm) this.viewArm.swing(); this.igniteNuke(...); return; }`；`_digInteract` 加 `if (hit.kind === 'nuke') { this.igniteNuke(...); return true; }`；weaponController 注入 `onIgniteNuke: (x,y,z)=>this.igniteNuke(x,y,z)`。
  - `weapon-controller.js`：构造参数 + `_fireHitscan` nuke 分支。
- [ ] **Step 4: 跑 GREEN/回归**：`node tools/run-unit-node.mjs --only=test-nuke-wiring.js,test-tnt-chain.js,test-firework-wiring.js,test-weapons.js,test-cinder-render.js` 全绿，并跑三个必回归 spec（都直接消费被改的两处）：`npx playwright test tests/enemy-wiring.spec.mjs`（`_cinderBlast` 抽 `entityBodyCenter` 后溅射中心门必须仍绿）、`npx playwright test tests/cinder-fall.spec.mjs`（同源）、`npx playwright test tests/tnt.spec.mjs`（`_applyExplosion` 过滤 + 5×5×5 点燃）。⚠️ `test-cinder-render.js` 若不受影响到可省；另跑 `npm run check`（atlas 已在 Task 2 Step 6 重跑，此时应绿）。

### Task 5: 蘑菇云特效（`nuke-fx-config.js` / `nuke-fx-material.js` / `nuke-fx.js`）+ `Game` 装配与像素/E2E 验证

**Files:**
- Create: `src/render/nuke-fx-config.js`
- Create: `src/render/nuke-fx-material.js`
- Create: `src/render/nuke-fx.js`
- Create: `src/tests/test-nuke-fx.js`（Node 档）
- Create: `src/tests/test-nuke-fx.html`（Tier 4 fixture，照 `test-explosion-sprite.html`）
- Create: `tests/nuke-fx.spec.mjs`（Tier 4 像素）
- Create: `tests/nuke.spec.mjs`（E2E）
- Modify: `src/core/game.js`（`this.nukeFx = new NukeFxRenderer({ scene:this.scene })`；帧循环 `this.nukeFx.update(nowMs, dt)`；hidden；dispose；`_detonateNuke` 调 `this.nukeFx.detonate`）
- Modify: `src/tests/index.html`、`tools/test-tiers.mjs`（`UNIT_NODE_SAFE` 加 `'test-nuke-fx.js'`；`ENTITY` 加 `'nuke'`；`PIXEL` 加 `'nuke-fx'`）

**Interfaces:**
- `NUKE_FX`（three-free；从 `voxel/nuke.js` 派生 `radius`、`blastDurationMs`）：
  - `renderOrder: 3`、`totalMs: 8400`（帽粒最晚 350ms 发射 + 8s 寿命 = 8.35s，留 50ms 余量）
  - `flash`: 寿命 380ms、半径 2→10、前 80ms 白热保持
  - `shell`: 寿命 1300ms、半径 2.5→8.5、中心上浮 4 格
  - `shock`: 寿命 1000ms、`scale = 30`（`PlaneGeometry(2,2)`）、归一化 `start=0.04`、`end=0.933`、`band=0.04`（= 世界 1.2→28 格、带宽 1.2 格）、`yLift=0.03`
  - `smoke`: `capacity: 1600` 环形缓冲；`stem`: 发射 0~1400ms、发射率 **45 粒/s**、半径 ≤2.2、初速向上 8~14 格/s、drag **0.9**、**rise = 0**、寿命 4.5~6.5s；`cap`: 一次性 **420 粒**（0~350ms）、初速 14~26 格/s、drag **0.9**、**rise = 0**、`spread` 终值 7~14 格（径向 `spread × smoothstep(0.15, 0.6, k)`）、寿命 5.5~8s；颜色四停靠 `(1.0,0.96,0.84)@0 → (1.0,0.45,0.18)@0.35 → (0.28,0.24,0.21)@0.55 → (0.55,0.53,0.52)@1`，alpha 0~0.02 淡入、0.6 后淡出。⚠️ `aMisc.y`（rise）取 0 是必须的（否则粒子永远在爬，没有停高）；停高 = `v/k`。
- `createNukeFxMaterials()` → `{ flashMaterial, shellMaterial, shockMaterial, smokeMaterial, uniforms }`（全部 TSL，**无 CanvasTexture / DOM**）
- `new NukeFxRenderer({ scene, rand = Math.random })`：`detonate(center, nowMs)`、`update(nowMs, dt)`、`reset()`、`meshes`（数组）、`visible`、`dispose()`；`debugState()` → `{ active, ageMs, visibleMeshes, smokeCursor }`（Tier 4 读 `smokeCursor` 与烟池几何 `aOrigin/aVel`，**不**读 `getMatrixAt`）
- `test-nuke-fx.js` 断言（Node）：配置常量关系（`capacity` 足够柱+帽、总寿命 ≤ `totalMs`、`renderOrder===3`、`radius` 派生自 `NUKE`）；构造后 4 个 mesh 全部 `visible===false` 且 `meshes.length===4`；`detonate(center, 0)` 后 `update(0)` 开始计时、`update(8399)` 仍可见、`update(8401)` 后全部 `visible===false`；`dispose` 后从 scene 移除；逐实例属性数 ≤7（烟几何 attributes 计数）；无 `CanvasTexture`（如可断言 material 不带 map 或 map 不是 CanvasTexture）。

**Steps:**

- [ ] **Step 1: 写 `src/render/nuke-fx-config.js`、`nuke-fx-material.js`、`nuke-fx.js`**（按 spec §4 的时间线与表格；烟粒池 `InstancedBufferGeometry` 5 属性 `aOrigin(3)/aVel(3)/aTime(2: spawnSec, lifeSec)/aSize(2: size, spread)/aMisc(4: drag, rise, radialFlag, seed)`；顶点 `Fn` 用 `uTime` 解析求位置：`pos = origin + vel*(1−e^(−drag·age))/drag + (0, rise·age, 0)`，帽粒另加径向 `spread·smoothstep(0.15,0.6,k)·(cos az, 0, sin az)`；片元按 k 四停靠色 + 噪声侵蚀 + 淡入淡出；`uTime` 每帧写 `uniforms.uTime.value = (nowMs−detonateAt)/1000`）。⚠️ 顶点里不要用 `attribute()` 之外的东西读 instanced 属性；`Loop` 若用必须写 `{start,end,type}` 对象；常量乘解写 `.mul(float(x))`。
- [ ] **Step 2: 写 `src/tests/test-nuke-fx.js` 并注册**（`index.html` + `UNIT_NODE_SAFE`），跑 `node tools/run-unit-node.mjs --only=test-nuke-fx.js` 期望绿。
- [ ] **Step 3: `game.js` 装配**：`this.nukeFx = new NukeFxRenderer({ scene: this.scene })`（放在 `explosionSprite` 附近）；帧循环（`explosionSprite.update(nowMs)` 旁）`this.nukeFx.update(nowMs, dt)`；hidden 列表；dispose；`_detonateNuke` 调 `this.nukeFx.detonate([x+0.5,y+0.5,z+0.5], nowMs)`。
- [ ] **Step 4: Tier 4 像素 fixture + spec**：`src/tests/test-nuke-fx.html`（照 `test-explosion-sprite.html`；`WebGPURenderer` + 真实 `NukeFxRenderer`，相机在 +Z 看原点，暴露 `__NUKE_FRAME__(ageMs)` 驱动 `detonate([0,0,0], T0)` + `update(T0+ageMs, dt)` 并 `render` 两次）；`tests/nuke-fx.spec.mjs`：
  - 前提：`meshes.length===4`、初始 `visible` 全 false。
  - ① 三帧（100ms / 500ms / 2000ms）屏幕取样区亮度/差分显著不同（100ms 闪光中心亮、2000ms 中心不再白热而上方出现烟）。
  - ② 帽顶：侧视相机或直接读烟池几何（`debugState().smokeCursor` 与 `aOrigin/aVel` 采样）证帽粒 `aVel.y > 0` 且 `aSize.y (spread) > 0`；**不**读 `getMatrixAt`（烟池不是 InstancedMesh）。
  - ③ 8.4s 后 `visibleMeshes===0` 且截图与黑背景基线差 < 阈值。
  - ④ 负向（手动注入，不留在代码里）：烟池 `visible` 恒 false ⇒ ① 红。
- [ ] **Step 5: E2E `tests/nuke.spec.mjs`**（照 `tests/tnt.spec.mjs` 的 `waitWorldSettled` 与 `setupField` 手法；`?vd=2&seed=12345`）：
  - `'徒手单击点燃 → 5s 前世界不变 → 到点分帧破坏 → 2s 后坑清空、水/基岩保留'`：铺 stone 平台 + 一个 water + 一个 bedrock + 放 nuke，**先 `player.setTestAim([dx,dy,dz])` 把准心对到 nuke 格中心**、再走 `player.primaryDown({})/primaryUp()`（真实路径）；`nuke.debugState().fuses===1`；轮询 4900ms 后平台仍在；到 5s 后 0/800/2000ms 三快照 `stoneCount` 单调递减且 2000ms 后半径内空气（水/基岩保留）；`nuke 自身空气`；受伤断言用 `player.health` 下降 + `g._damageFlash.active`（不是 `damageFlash`）。
  - `'空闲 draw call 同帧 A/B'`：同一 spec 在爆炸特效结束后（8.4s 后）读基线 `d0 = g.renderStats().drawCalls`；临时把 `g.nukeFx.meshes` 全置 `visible = true` 后读 `d1`（应 `> d0`）；恢复全 `false` 后读 `d2`（应 `=== d0`）；并断言 `g.nukeFx.meshes.every(m => !m.visible)`。⚠️ **不得跨帧比 `d0 === 炸前 d0`**：核弹把坑炸空后 section 变化本就改 drawCalls，跨帧相等会误报失败。
  - `'被 TNT 引爆走 5 秒引信（不直接删）'`：**先 `g.setTntBlockDamage(true)`**（`canTntDestroyBlocks` 默认 false，不开破坏事务根本不会碰到 destroy 列表 ⇒ 负向验证无判别力）再 `explodeTnt` 旁边一格 → nuke 仍在且 `fuses===1`；5s 后引爆。
  - `'枪击命中 nuke 点燃'`（可选：用 `WeaponController` 路径或直接调 `_fireHitscan` fixture）。
  - `'引线开关不点燃 nuke'`（`power` 网络无 nuke 末端）。
  - `'tntDamage 关闭时核弹仍破坏地形'`。
  - 负向验证落点（手动注入，`cp` 副本还原不用 `git checkout`）：① 去掉 `_applyExplosion` 的 nuke 过滤 ⇒ `'被 TNT 引爆…'` 红（该用例已 `setTntBlockDamage(true)`，nuke 被删而非进引信表）；② 分帧游标一次提交完（或 `blastFront` 恒 1）⇒ 三快照相等红；③ 烟池不 hidden ⇒ `nuke-fx.spec` 像素判据红；④ 烟池永久 `visible=false` ⇒ `nuke-fx.spec` ① 红。
- [ ] **Step 6: 烘焙重跑 + 门**：`npm run atlas && npm run icons` → `npm run check`（`check:arch` + `check:data` 含 `[核弹贴图]` + lint）→ 期望 exit 0；改过 `tools/test-tiers.mjs` 后跑 `node tools/test-unit-node-runner.mjs && node tools/run-unit-node.mjs --only=test-runner-tiers.js`。
- [ ] **Step 7: 浏览器档单测与 spec 跑法**：`npx playwright test tests/nuke-fx.spec.mjs tests/nuke.spec.mjs`；`test-inventory-ui.js` 与 `test-block-registry.js`（**均不在 `UNIT_NODE_SAFE`**）只能用临时 spec：新建 `tests/tmp-nuke-inventory-ui.spec.mjs` 导航 `/src/tests/index.html?only=test-inventory-ui.js,test-block-registry.js` 等 `__MC_TEST_RESULTS__` 断言 `failed===0`（`MC_ALLOW_TMP=1 npx playwright test tests/tmp-nuke-inventory-ui.spec.mjs`），用完删除不提交。`unit-fast.spec.mjs -g` 跑不到它们（该 spec 走 `?only=light`），不要用。

---

## Self-Review

- **Spec coverage**：§1 方块+贴图 → Task 1/2；§2 常量/纯函数 → Task 2；§3 引信与引爆 → Task 3/4；§4 特效 → Task 5；§5 伤害/震屏/音效/矿车 → Task 4（`_detonateNuke`）；§6 接线清单 → Task 2~5；§7 测试与验证 → Task 1~5 各步 + Task 5 Step 4~7。无遗漏。
- **Step scan**：每步都有可运行命令或明确产物/断言；无「适当处理」类空行。Task 1 Step 1 的「像素表」需实施者从 `NUKE_PIXEL_ROWS` 完整数组拷贝（计划里的两段示意已标注以 Step 1 完整数组为准）。
- **Type consistency**：`NUKE` 字段名全任务一致；`collectBlastCells` 返回 `{cells, chained}` 在 Task 2 定义、Task 3/4 消费；`NukeSystem.detonateNow` = 数据层（self-remove + collect + register + chained ignite），`Game._detonateNuke` = 调 `detonateNow` 后再做伤害/特效/音效/震屏（**职责单向后写死，不得两边都做**）；`entityBodyCenter` 返回 `[x,y+half,z]`；`NUKE_AUDIO` 字段名一致。
- **Review Focus**：1（TNT 过滤+点燃）→ Task 4 用例 + Task 5 E2E `'被 TNT 引爆…'`（已 `setTntBlockDamage(true)`）；2（分帧真分帧）→ Task 3 用例 + Task 5 E2E 三快照；3（引信到期不重验）→ Task 3 用例；4（枪击/MAG7 不删核弹）→ Task 2/4 用例；5（空闲零开销/隐藏/dispose）→ Task 5 单测 + 像素 + E2E `'空闲 draw call 同帧 A/B'`；6（未加载列）→ Task 2 `collectBlastCells` 用例；7（实体遍历快照 + 壳注入 entities/blockHitFx）→ Task 4 用例；8（冲击环/烟粒参数）→ Task 5 Interfaces + `test-nuke-fx.js` 常量关系断言。负向验证四条（TNT 过滤/分帧游标/烟池 hidden/烟池永隐）全部落在 Task 5 Step 5 的 E2E 与像素 spec 上。
- **Proportion**：计划长度与 spec 同量级；代码块主要是常量/测试名/断言值，无整段函数体搬运。
