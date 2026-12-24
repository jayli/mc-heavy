# CLAUDE.md

本文件为 mc-heavy 仓库（`~/jaylli/mc-heavy`）的协作规范。所有解释、说明、对话用中文，代码注释尽量用中文。

**本文件只是索引 + 铁律。** 细节都在下面这几份文档里，冲突时以它们为准：

| 文档 | 内容 |
|---|---|
| `docs/testing-policy.md` | 测试分级判据（Tier 1~4）与门禁映射 —— **唯一权威** |
| `docs/pitfalls.md` | 静默失效坑目录（42 节 / 551 条实测教训，按子系统分节）。动某子系统前先读它那节 |
| `docs/roadmap.md` | 进度、每版改了什么、实测数据与冻结常量 |
| `docs/phase-1-engine-design.md` | 架构细节 |
| `tools/test-tiers.mjs` | 测试分档清单 —— **唯一权威**，`check:data` 双向钉住 |

**怎么读这份文件**（三类信息，重量递减）：**红线**（12 条，不可违反）→ **测试执行策略**
（改了什么跑什么）→ **代码地图 / 路由表 / 高频坑**（按需查，用到再翻）。

## 项目定位

从零重写的 Minecraft 风格体素引擎，功能对标姊妹仓库 [mc-lite](/Users/bachi/jaylli/mc-lite)，
但架构完全不同。**mc-lite 的地位是「功能与数据来源」，不是「实现蓝本」**：只提取功能语义、算法、
数据、视觉风格，禁止照搬它的架构组织方式（`FaceCullingSystem` / `ChunkConsolidation` /
`RegionCache` 等多层容器是它的病根，见 `tools/check-architecture.mjs` 的 `FORBIDDEN_NAMES`）。

现状与每版改动一律查 `docs/roadmap.md` 的版本表（当前到 v3.88；文档头「最后更新」字段已陈旧）。
下阶段 TODO：丰富地图的多样性 —— 动地形生成前先读 `docs/tectonic-terrain-migration-survey.md`
（genP95 冻结预算、红线 1 的水面遮罩 TSL 同构、`generateHeight` 消费方重标定三条硬冲突）。

## 测试执行策略（先读这一节，再动手）

> ⚠️ **硬规则，不是建议。** 历史错误形态：改一个模块却跑全套，把 20 分钟花在根本不 import
> 被改模块的 spec 上。**默认最小充分集，全套要理由。**

### 改了什么 → 跑什么

`npm run check` **每次都跑**（≈6.5s）。下面按改动类型追加：

| 改动 | 追加跑 | 耗时 |
|---|---|---|
| 文案 / 贴图地址 / alias / 单个参数 | 无 —— 只 `check` | — |
| 纯函数 / 协议 / 数据模型 | `npm run test:unit` | ≈6.7min |
| 某个 Epic 的玩法或特效 | 消费它的 1~3 个 spec（`grep` 出谁 import 被改模块） | 秒~分钟 |
| 改动横跨一个区域 | `npm run test:core` / `:ui` / `:entity` / `:struct` / `:pixel` | 分钟级 |
| `gen/**` 重 GEN 对象 | `npm run test:unit:all` | ≈10min |
| 热路径（mesher / materials / render-world / scheduler / physics） | `npm run bench -- --check` | ~5min |
| GPU 渲染结果（TSL） | `npm run test:pixel`（像素实测，不得宣称目视） | 分钟级 |

判据细节（Tier 1~4 / 门禁映射 / 断言落点）唯一权威在 `docs/testing-policy.md`，本文不重复。

### 什么时候跑全套（`npm test`）

**只有这三种情形**，且报告里要写明理由：① 用户明确要求；② 里程碑收尾 / 发版前的最终门；
③ 改动本身是全局基础设施（`tools/test-tiers.mjs` / runner / `playwright.config.mjs` /
`check-*.mjs` / `src/tests/index.html` 注册 / 方块注册序 / `resource-url.js`）——
这类改动的消费方是全部 spec，最小集在结构上不成立。

其余一律不跑全套。「每个 Task 完成后 / 每次 commit 前 / 合并后」都不是时机；
为了「确认没弄坏别的」而跑全套是错的（用 grep 证明别的 spec 不 import 被改模块便宜得多）；
排查 flaky 也不靠反复跑全套（用 HEAD 副本 + 交替对照定性一次）。

### 分档清单（`tools/test-tiers.mjs` 是唯一权威，`check:data` 双向钉住）

| 档 | spec 数 | 覆盖 |
|---|---|---|
| `test:core` | 25 | 协议 / 竞态 / 物理 / 编辑 / 数据契约（含 `harness` 整页 + `harness-slow` 慢档） |
| `test:ui` | 25 | 面板 / HUD / 文案 / 存档交互 |
| `test:entity` | 44 | 实体玩法 / AI / 武器 |
| `test:struct` | 20 | 地形与结构落地 |
| `test:pixel` | 27 | Tier 4 GPU 像素 |

五档合计 141 = 仓库里全部非 `tmp-` 的 spec（互斥穷尽）。另有 `test:slow`（只跑 `harness-slow`）
与 `test:fast`（`check` + Node 轻档 + `unit-fast`）。

☠️ **`test:<档>` 默认排除 `@slow` 用例**（慢启动 + 负向对照，当前 5 个 spec 有），
**`test:<档>:all` 才含**；`npm test` 走裸 playwright 不受影响。档位名拼错 / 空集合 / 清单里
的 spec 不存在都**硬失败**（不静默少跑）。`test:core` 含整页与慢档，**不是**日常最小门。

### 长跑纪律

- >1 分钟的命令用 `run_in_background`，不要前台阻塞；**测试命令不接管道**（`| tail` 会把退出码
  换成管道末端的，测试没跑也显示 exit 0）。`test:unit` 的 runner 只在跑完后打汇总，中途零输出
  是正常的，别判「卡住」。
- 改长任何 spec 的等待窗口必须**两处同步**（`playwright.config.mjs` 全局 `timeout` + spec 内
  `test.setTimeout`）：实测全局会先触发，报错文案是「Test timeout of 660000ms exceeded」，
  看起来像用例卡死。
- ⚠️ `npm run bench` 的端口**硬编码 8081，不认 `MC_PORT`**（`src/bench/baseline.mjs`）；
  worktree 里跑会静默对着主仓代码跑。playwright 侧吃 `MC_PORT`。
- 计时型 flaky（`m1-acceptance` 放挖 p95、`m3-rain` 截图差分、bench frameP95）看**交替对照的
  分布**，不看单次红绿，且不改阈值。计划里标「冻结」的数字不符时**停下来报告**。
- worktree 里跑浏览器验证必须 `MC_PORT=<自己的端口>` 两侧同源，并核对端口归属
  （`lsof -ti:<port>` → `lsof -p <pid>` 看 cwd）。

## 常用命令

全部在仓库根目录执行。前置：Node v26、`npm install`（只装 playwright / eslint / pngjs 三个 devDependency）。

```bash
npm start                       # 静态服务 http://localhost:8081（MC_PORT 可改，无构建步骤）
npm run check                   # 日常最小门 = check:arch + check:data + lint（实测 ≈6.5s）
npm run lint                    # eslint src tools tests（基线 0 error / 334 warnings）
npm test                        # 全套：Node 白名单全量单测 + 全部 141 spec —— 见上节，需理由
npx playwright test tests/dragon.spec.mjs          # 只跑一个 spec
npx playwright test tests/dragon.spec.mjs -g "血量" # 只跑一个用例
MC_ALLOW_TMP=1 npx playwright test tests/tmp-x.spec.mjs   # 一次性探针（默认被 testIgnore）
node tools/run-unit-node.mjs --only=test-mesher.js        # Node 单跑指定单测文件（免浏览器）
npm run bench                   # 4 场景性能基线 → docs/m3-baseline.{md,json}（端口硬编码 8081）
npm run bench -- --check        # 回归门禁（回退 >10% 退出码 1）
npm run survey:minecolonies | survey:minecolonies-big      # MineColonies 蓝图只读探针
```

**烘焙命令**（离线产物，改了输入不重跑 = 静默渲染旧内容，`check:data` 用指纹抓）。
**烘焙 = 数据格式转换，不产生新美术资源** —— 用户对此敏感，提烘焙方案时第一句要说清它只换格式：

```bash
npm run atlas          # 世界图集 assets/atlas.{png,json}（新增 textures 子目录会重排 tile 坐标）
npm run icons          # 背包图标（改背包内方块贴图/几何后必跑）
npm run water          # 水体贴图（改 ocean.js 水面配色后必须重算并重跑）
npm run leaftextures | gianttextures | grasstextures   # 贴图压缩（之后要 atlas + icons）
npm run stonebricks | nativeblocks | cornertextures | badlandsterracotta   # 贴图入库（之后要 atlas + icons）
npm run tarn | pyramid | arena | burningarena | ruinedcitadel | junglefortress
npm run shallowtarns | ship | azaleatrees | gianttrees
npm run hedgemaze | mysticalsite | wilden | cornerguard   # MineColonies / Ars Nouveau 地标
npm run endcity | endcitytextures                       # 末地城（用户 .schem + 原版贴图入库）
npm run turretop | zombieskin | mobskins | dragon | ignis | guardian
npm run nightsky | normalsky   # 天空盒（改 sky 竖图或烘焙参数后必跑）
npm run playerskin     # 第一人称手臂皮肤（改 view-arm-data.js 的 UV 或指纹参数后必跑）
npm run carbineaudio   # KV-9 / 雨声（改 src/render/carbine-audio-recipes.js 后必跑）
npm run footstepwater  # 水中跑动脚步声（循环拼接，判据见 pitfalls 循环脚步声节）
npm run validate:weapon-assets
```

结构类烘焙支持 `-- --census`（干格 / bbox / palette / 朝向普查，与 `check:data` 同口径）；
`pyramid` `ship` `burningarena` `ruinedcitadel` `junglefortress` 另有 `-- --census-orient`
（用真实 mesher 重测台阶朝向映射）。

☠️ `npm run footstepwater` 在干净检出里**必然硬失败**（源素材 `assets/sounds/src/` 被 gitignore，
用户裁定只提交产物）⇒ 脚本 throw 并打印取回办法；产物完整性由 `check:data` 钉 sha256。

## 代码地图

依赖方向单向 `voxel ← gen ← mesh ← render`（`check:arch` 只扫这四层）；`core/` 是装配层。
`voxel/gen/mesh/workers/entities` 是 Worker 同构层：不得 import three、不得自建 Worker、不得碰 DOM。
`new Worker` 唯一落点 `core/worker-pool.js`；three 白名单唯一例外 `mesh/atlas-loader.js`；
反向依赖白名单 `DEP_WHITELIST` 当前仅 1 条（`voxel/world-data.js → mesh/lighting.js`），新增须注明理由。
`FORBIDDEN_NAMES` / `FORBIDDEN_RAYCAST` 把 mc-lite 补丁类名与 `Raycaster` / `intersectObjects`
在**非注释行**直接判死（注释里的算法出处引用放行）。

| 目录 | 职责（**加粗** = 唯一权威所在） |
|---|---|
| `src/core/` | `game.js` 装配全部子系统（最大文件）/ `scheduler.js` 任务编排与版本协议 / `worker-pool.js`（含 worker 侧 `installRpcHandler`）/ `world-editor.js`（**所有方块写入**）/ `resource-url.js`（**资源 URL**）/ `budget.js` / `perf*.js` / `firework-system.js` |
| `src/voxel/` | `blocks-data.js` 方块声明（→ `block-registry.js` 派生各 table）/ `faces-data.js` 贴图与几何形状映射 / `block-support.js` 悬空支撑判据 / `chunk-column.js` / `world-data.js`（**主线程体素**）/ `constants.js` / `explosion.js` / `rail-shape.js` / `firework-state.js` / `rain-occlusion-data.js` + `wet-material-data.js` |
| `src/gen/` | `terrain.js`（`generateHeight` / `fillColumn`）+ `terrain-params.js`（**`TERRAIN_HEIGHT_PARAMS`**）/ `caves.js` / `noise.js`（biome、`seededRandom`）/ `native-biome.js` / `et-*.js`（山地飞地）/ `structure-index.js` / `structures/*`（`apply.js` = **结构层序**，`scatter.js` = **撒布**；其余按地标一文件 + `*-data.js` 产物表 + `*-terrain.js` 地形耦合） |
| `src/mesh/` | `mesher.js`（**形状与 UV**：`TEMPLATES`/`FACE_VERTICES`/`FACE_UVS`）/ `lighting.js` / `iso-icon.js` / `atlas-loader.js` |
| `src/render/` | `render-world.js`（**BatchedMesh 三通道发布**）/ `materials.js`（TSL）+ `shade-params.js` / `sun-shade.js` + `hemi-shade.js`（**光照标定常数**）/ `ocean*.js`（含 `getTerrainHeight` 的 TSL 同构实现）/ `shadow-manager.js` / `wet-surface*.js` / `puddle-reflect.js` / 各实体渲染器 / `audio-config.js` + `audio-manager.js` |
| `src/entities/` | `entity-manager.js`（**动态实体** + AABB raycast）/ `zombies` `turrets` `minecarts` `zombie-nests` `dragons` `ignis` `guardian` `bosses` `cinder` `soldiers` `passive` `creeper` `playground` |
| `src/player/` | `player.js` / `physics.js` / `raycast.js`（**体素 DDA**）/ `place-ray.js` / `attach-ray.js`（梯子）/ `rail-ray.js`（轨道）/ `view-bob.js` / `step-lift.js` / `orientation.js` / `inventory.js` / `weapons/*` |
| `src/ui/` `src/save/` | HUD / 背包 / 设置面板（瞬移按钮 9+6）/ 迷你地图 / Pad 触屏层；IndexedDB edits + entities + 进度包编解码 |
| `src/workers/` | `world-worker.js`（唯一 worker 入口；GEN / MESH / LIGHT / AI 全部 RPC） |
| `src/tests/` `tests/` | 浏览器内单测（209 个 `test-*.js`，入口 `index.html` 逐条 import）/ Playwright spec（141 个 + `tmp-*` 探针） |
| `tools/` | 烘焙脚本 + 指纹共享模块（`*-fingerprint.mjs`）+ 两道静态门 + 分档 runner（`test-tiers.mjs` / `run-unit-node.mjs` / `run-spec-tier.mjs`）+ `unit-node-shim.mjs` / `three-resolver.mjs` |

**一次列加载（GEN）**：`Scheduler` 派 `gen` RPC（带 `edits` + `layouts`）→ `world-worker` 里
`fillColumn → carveCaves → applyStructuresToColumn → applyEdits → computeSkylight/Blocklight` →
回传 typed array buffer（gen 4 个 / mesh 12 / light 1，均走 transfer）→ 主线程建 column →
`mesh` RPC 逐 section（`buildSectionMesh`，带时间预算闸门 + 全空 section 剪枝）→
三通道 packed 顶点入 `RenderWorld` 的 BatchedMesh。

**一次方块编辑**：`Player` → `WorldEditor.setBlock()`（唯一写入口，含 no-change / 基岩 / 边界过滤）
→ `WorldData.setBlock`（同步重算单列 skylight）→ `scheduler.remeshSections`（玩家挖放走主线程
快速路径，批量走 Worker）→ `enqueueLight` 异步收敛跨列光照 → `_emit` 发 `block-changed` 给装置 controller。

**`apply.js` 的阶段层序是载荷性的**（`applyStructuresToColumn` 内）：
1 地形整形 → 2.3 沙漠恶地高山 → 2.31 石砖角楼 → 2.32 恶地山顶矮桦树 → 2.45 浅水高台 →
2.46 山地飞地 → 2.4 高台地带 → 2 JSON 结构 → 2.7 撒布 → 2.75 高台 / 2.76 金字塔 /
2.8 巨树 / 2.85 杜鹃 / 2.9 竞技场 / 2.93 大竞技场 / 2.94 废弃堡垒 / 2.95 丛林要塞 /
2.96 Wilden Den / 2.97 神秘祭坛 / 2.98 树篱迷宫 → 2.5 空中结构（先云后岛）→ 3 植被。

调换会让「树冠打穿屋顶」「祭坛被广场材质盖回」这类**方块层面看不出因果**的缺陷复活。
后写的胜：角楼（2.31）必须读 2.3 写出的 `mesaSurfaceY`；晚于撒布的结构靠**层序 + 撒布剔除**
双重防御，不只靠后写胜。

## 不可违反的重构红线

**这 12 条是硬约束：违反了在 `npm run check:arch` 里当场失败，且多数是「代码能跑但架构已死」。**

1. **数据只有一份权威** —— 主线程 typed array 体素（`blocks`+`meta`+`blockEntities`）。网格/AO/光照缓存
   全是可重建的派生数据，禁止第二份逻辑副本或「渲染态与逻辑态分离」。
2. **删除预生成** —— 世界无边界，地形+结构由 seed 确定性生成，存档只存玩家 edits diff。
3. **重计算全部离开主线程** —— GEN/MESH/LIGHT 在 Worker 池；主线程只做输入、物理、调度、上传、渲染。
4. **单一 meshing 管线** —— 面剔除是 meshing 的内部步骤；禁止独立 FaceCulling、consolidation 中间态、
   地形 InstancedMesh、动态↔合并双状态。
5. **发布粒度 section(16³)** —— BatchedMesh 通道级合批（opaque/cutout/transparent 各一个），
   缓冲耗尽走三级兜底（`unusedVertexCount` → `optimize()` → `setGeometrySize()`）。
6. **体素 DDA 射线**（Amanatides-Woo）—— 禁止对地形 mesh 用 `THREE.Raycaster`。
7. **Worker 池 + 版本协议** —— 任务带 `(columnKey, version)`，版本不符即丢弃并重新派发；
   禁止为竞态打 epoch/防抖/staging 补丁。
8. **主线程/Worker 同构纯函数** —— gen/mesh 核心算法无 DOM 无 three，两条路径共用同一份代码。
9. **WebGPU 唯一后端** —— three r185.1 本地 `vendor/three/`（import map），不做 WebGL2 降级。
10. **module worker 不继承 import map** —— 一律相对路径 import，禁止 import three。
11. **光照口径** —— skylight 垂直不衰减 + 水平 BFS 每格 −1；编辑快路径只升不降（防黑闪）；
    AO/light 的 shade 必须在顶点阶段算成 float 经 float varying 传片元（int varying 被强制 flat）。
12. **玩家物理手感** —— onGround 自动上台阶（MAX_STEP=1.0，物理瞬时、相机 StepLift 缓动）。

自检四问（任一「是」就停下找统一入口）：引入了第二份权威或新缓存层？把生成期问题推到运行期？
在主线程做了可后台化的重计算？绕过统一管线新开了专属 Worker/子系统？

## 最高频的十几条坑（其余见 `docs/pitfalls.md`，42 节 / 551 条）

**静默失效的通用形态**：数值判据（格数/顶点数/指纹/draw call/帧时）全绿，而画面或玩法是错的。
所以判据选型比断言数量重要，每条坑都附了已被实测推翻的写法。

- **断言前先在真实数据上跑一次打印实际值** —— 多数踩坑都是「断言描述想象中的世界」。
- **对照脚本与被测代码只差一个变量** —— 两侧共用同一个错误假设会得出「两者一致」的假结论。
- **负向验证是必需环节** —— 注入缺陷后断言必须真 FAIL；注入后要读回源码确认落地（用 `edit` 而非
  `sed`，后者静默不匹配），还原用 `cp` 副本而非 `git checkout`。
- 时间基准统一 `performance.now()`，禁止 `Date.now()`（到期判定会恒真/恒假）。
- `WorkerPool.call()` 返回 `{id, promise}` 而不是 promise，fake pool 必须同形状。
- **TSL 节点构造类缺陷只能靠真实 GPU 像素探针抓** —— `vec3(new THREE.Color())` 输出纯黑、
  `Fn` 返回多键对象全 undefined、`Loop(5, …)` 拿不到 `i`、`maxVertexBuffers=8` ⇒ 逐实例属性最多 7 个。
  这些在 Node 单测与全部数值判据下全绿。
- **像素对照的基线必须冻住五个动态源** —— 玩家下落 / 海面 / 第一人称手臂 / 昼夜 / viewBob+stepLift，
  只钉 `physics.pos` 远远不够；且要先藏掉自带同色的宿主实体。
- **「粒子往上飘」「朝向对不对」这类观感判据，屏幕像素往往零判别力** —— 改读真实 GPU 属性算相对
  位移、或读 `getMatrixAt` 算几何投影面积。
- `opaqueTable=1` 有四项后果（面剔除 / AO / blocklight / 炮塔 LOS 与弹丸阻挡，最后一项改玩法）：
  只要面剔除就用 `cloud` 手法，非 box 几何必须显式 `"opaque":false`。
- 台阶/栏杆的 facing→orient 只能用真实 mesher 实测定，不能从 `orientation.js` 或 MC 定义推。
- **资源路径只能走 `resourceUrl()`** —— 禁止 `'/assets/` 这类站点根绝对路径（子路径部署全 404，
  而本机 dev server 恒为根路径所以测不出来）；`assets/textures/` 被递归扫描，源图别放进去。
- **末尾追加方块不得清档**（`fingerprintOfPrefix`）；追加后必须同步改钉硬编码总数的单测 ——
  `check:data` 是关系型断言、抓不到（实测：v3.82 的 198→205 后 `npm run check` 仍 exit 0，
  `test:unit` 5 例红）。钉总数的至少 `test-inventory.js` / `test-orientation.js` /
  `test-stone-bricks.js` / `test-bush-grass.js`（Node 可跑）与 `test-inventory-ui.js`（需 DOM）。
- **短命特效（曳光 0.02s / 火光 0.045s / hitstop 0.022s）的断言必须开火后同步立刻取样** ——
  任何 `await`（含 dynamic import）都会让它们自然过期 ⇒ 断言变成在测「过期后不可见」。
  同理：`mount()` 要当场写一次姿态、`onShot()` 要当场点亮火光、切枪两个分支都要清特效池。
- **雨的挡雨判据不是 `isSolid`** —— 云与树叶族都 solid=true 都会拦雨。唯一权威在
  `render/rain-shelter.js`：实心 ∧ 非 cutout ∧ 非 cloud，上界 = 云簇高度−1（派生）。
- **`AGENTS.md` 是 `CLAUDE.md` 的符号链接** —— 改规范一律 `git add CLAUDE.md`，
  并用 `git show --stat` 核对它真的在提交里。
- **UI 层级不等式**（改任一层必须重核）：hotbar 40 < 迷你地图 45 < 坐标/性能面板 50 = 血心 50 <
  屏外敌人方位箭头 52 < 伤害数字 55 < 受伤红闪 56 < Pad 触屏操控 58 < 设置按钮 60 < 设置面板 70 <
  背包 80 < 背包 hover 浮层 85 < toast 90 < 启动 loading 95 < 启动错误遮罩 100。不得取 100+。
  toast 与浮层 `pointer-events:none` ⇒ 判「在最上层」只能走像素；「点了没反应」先查这条。
  Pad 取 58 两头都是硬约束：高于红闪 56（否则受伤时按钮被染红盖住），低于 ⚙ 60（⚙ 是关掉 Pad
  的唯一入口，被盖住就再也关不掉）。

## 子系统路由表 —— 动手前先读

每个 Epic 都有几十条「实测标定的常量 + 反向验证教训」只存在文档里。**不要凭直觉改它们，
也不要凭直觉「补齐」看起来缺失的分支**（多数「缺失」是刻意的）。
路径前缀：`specs/` = `docs/superpowers/specs/`，`plans/` = `docs/superpowers/plans/`。
右列只写「去哪读」+ 一句最容易踩的硬约束；完整判据与实测数字在指向的文档里。

| 要动的东西 | 先读（☠️ = 那条约束在 `pitfalls.md` 或该 spec 里有完整实测） |
|---|---|
| 地形高度公式 / biome / 地图多样性 | `docs/tectonic-terrain-migration-survey.md` + `src/gen/terrain.js` 的 `TERRAIN_HEIGHT_PARAMS` 注释 + `src/render/ocean.js` 的 `getTerrainHeight` TSL 同构实现（☠️ 三条硬冲突：genP95 预算 / 水面遮罩同构 / `generateHeight` 消费方重标定） |
| 山地飞地（Epic-Terrain）与植被 | `specs/2026-12-01-mountain-enclave-design.md`（§11 植被）+ `docs/epic-terrain-migration-survey.md` §13/§14 + `pitfalls.md` 山地飞地节。☠️ 植被按**地表材质带**定档，不得按 biome（`nativeBiomeOf` 在飞地内仍返回周边 biome） |
| 地形 / 高台 / 浅水高台 / 祭坛 / 竞技场 / 大竞技场 / 废弃堡垒 / 金字塔 / 中世纪船 / 丛林要塞 | 各自 `specs/<日期>-*design.md` + roadmap 同版本行 + `pitfalls.md` 的丛林要塞三节 |
| 新地标移植（MineColonies / Ars Nouveau / 灾变模组） | 各自 `specs/*-port-design.md`（wilden-den / mystical-site / hedge-maze / corner-guard / desert-badlands-mesa）+ `pitfalls.md` 对应节。☠️ 不改 City 布局、另选址、必须配瞬移按钮（新按钮进第二行 `_rowTeleport2`，第一行已 9 个）；新方块末尾追加；先跑 `survey:minecolonies[-big]` |
| 光照 / 阴影 / 天空 / 雾 / 水面 / 色温 | `specs/2026-10-13-sun-shadow-map-design.md`、`2026-10-20-sun-shading-and-skybox-design.md`、`2026-10-24-lighting-realism-design.md`。☠️ 阴影只能 VSM；体素几何无 `normal` 属性 ⇒ three 内置 `shadow.normalBias` 静默退化成恒定向上偏移，要法线偏移得用 `receivedShadowPositionNode`（权威 `render/shade-params.js`）。先读 `docs/shadow-root-cause-2026-11-25.md`（上一轮失败的调研，源码已回退） |
| 结构撒布 / 巨树 / 杜鹃 / 植被 | roadmap「结构撒布」「巨树」「树叶与镂空遮挡体」段 + `specs/2026-10-23-giant-trees-design.md` |
| 龙 / Boss / 火球 / 实体伤害 | `specs/2026-11-03-altar-dragon-design.md` + `2026-11-03-dragon-boss-ai-design.md` + roadmap v2.41~v2.48 |
| 末影守卫（废弃堡垒 Boss） | `specs/2026-11-11-ender-guardian-boss-design.md` + `plans/2026-11-11-ender-guardian-boss.md` + roadmap v2.91 + `pitfalls.md` 坐标与旋转节 |
| 焰魔 / 尖刺剑阵 / 武器特效 | roadmap v3.20~v3.27 + `pitfalls.md` 渲染与 GPU 节；原版 Java 源码在 `~/jaylli/cataclysm1.19.2modding` |
| 持剑 Storm Lance / Cinder Fall、战锤飞冰（长按蓄力大招） | `specs/2026-11-19-storm-lance-sword-charge-design.md`、`specs/2026-11-19-cinder-fall-staged-charge-design.md`、`specs/2026-12-23-mace-frost-dart-design.md` + roadmap v3.20/v3.21/v3.106。☠️ 蓄力状态机由 `chargeConfigOf(weapon)`（`stormLance ?? frostDart`）驱动、不能只认 `stormLance`；战锤短按仍只挥锤、静默期无蓄力视觉 |
| 丧尸 AI / 寻路 | `plans/2026-11-04-zombie-pathfinding.md`、`specs/2026-11-02-zombie-obstacle-avoidance-design.md`、`2026-11-04-zombie-model-rebuild-design.md` |
| 丧尸行为层（犹豫/后退/徘徊/包络/限速） | `specs/2026-11-16-zombie-behavior-realism-design.md` + roadmap v3.11 + `pitfalls.md` 丧尸行为层节 |
| 矿车 / 装置（巢穴、炮塔、创造台） | `specs/2026-09-30-minecart-design.md`、M7/M8/M9 spec + roadmap「方块锚定装置」段 |
| 放置 / 交互 / 玩家物理 | `specs/2026-10-30-place-nearest-first-design.md`、`2026-10-25-player-flight-design.md` |
| 梯子 / 轨道等附着类放置 | `pitfalls.md`「附着类方块的放置」节 + roadmap v3.58 + `src/player/attach-ray.js`（梯子）/ `rail-ray.js`（轨道）文件头。☠️ 两者都是「沿视线第一个实心方块的面」，**都不能复用主射线 `target.prevPos`**（会命中藤蔓）；墙判据梯子 `isSolid`、火把仍 `isOpaque`、轨道只要顶面（共用 `raycastVoxel`，不是第二份射线） |
| 轨道 / 矿车（薄片 + 穿透 + 背包单项） | `specs/2026-12-04-rail-and-minecart-redesign.md` + `2026-12-04-rail-attach-simplified-design.md` + `2026-12-04-rail-passthrough-and-single-item-design.md` + roadmap v3.75。☠️ 不删方块声明（排中间位，删会让后面 id 前移 ⇒ 旧存档建造被清空）；弯轨进 `HIDDEN_FROM_INVENTORY`、挖弯轨归一为直轨 |
| 镐子 / 徒手四连挥 / 徒手单击互动 | `specs/2026-12-09-pickaxe-and-arm-dig-design.md` + `plans/2026-12-09-pickaxe-and-arm-dig.md` + `pitfalls.md`「徒手单击互动」节。☠️ 徒手删方块 2026-12-20 改**四连挥**（第 1 挥不出裂痕 / 第 2 挥轻 / 第 3 挥重 / 第 4 挥删，一整轮 0.85s）。☠️ ctrl 已彻底废弃（2026-12-10）：矿车激活 / 烟花开关迁到徒手单击 ⇒ 必须**延迟判定**（按下只记快照，松手且未满四挥才算）；ctrl 早退要先 `_armDigReset()` 再 return |
| KV-9 卡宾枪 / 曳光 / 换弹 / 弹壳 | `specs/2026-11-22-kv9-carbine-and-storm-lighting-design.md` + `pitfalls.md` 短命特效节 + 上游 `~/jaylli/bj-shooting-game/night-heron-src/src/game/weapon.js` |
| 手枪 / 加特林枪口火光与火星 | `specs/2026-12-04-gun-muzzle-fx-design.md` + `pitfalls.md`「手枪/加特林枪口特效」节 + 上游 `~/ttt/a/effect.html`。☠️ 锚点必须含 `_normalize` 的 `1/maxDim`；`localStart` 三分量逐位等于相机空间锚点（z 不取反）；锚点不加 `_recoil`；火光必须传 `depthTest:true` |
| 第一人称手臂 / 挖块碎片 / 奔跑晃动 | `specs/2026-11-27-opuscraft-dig-fx-and-view-arm-design.md` + `pitfalls.md`「第一人称视图模型」节 + 上游 `~/jaylli/OpusCraft`。步态幅度唯一权威在 `render/view-bob-config.js`；手臂几何/UV 在 three-free 的 `render/view-arm-data.js` |
| 视图模型穿模（手臂 / 剑的视图缩放） | `specs/2026-11-30-view-arm-scale-design.md`（手臂 s=0.35）+ `2026-12-02-sword-view-scale-design.md`（剑 s=0.15）。☠️ 档位必须扫**挥砍×举剑中途×bob** 三维；「屏幕逐像素不变」的 A/B 背景必须无遮挡 |
| 地形多样性（OpusCraft 候选） | `docs/opuscraft-terrain-migration-survey.md`（2026-11-27）—— 与 Tectonic 那份是同一 Epic 的两个候选上游 |
| 雨天光影档 / 持续雨 / 湿地面 / 后处理 | `specs/2026-11-22-kv9-carbine-and-storm-lighting-design.md` §10~§11 + `pitfalls.md` 雨相关四节 + `src/render/rain-shelter.js`（遮挡权威）+ `wet-surface*.js` + `puddle-reflect.js`（积水真倒影只能复用 ocean 的 reflector RT，复盘见 `docs/retro-2026-11-23-puddle-mirror-reflection.md`）。☠️ 远景雨幕已整层移除，不要凭直觉补齐 |
| RPC 回包 transfer / mesh 派发预算 | `specs/2026-12-09-rpc-reply-transfer-design.md` + `plans/2026-12-09-rpc-reply-transfer.md` + `2026-12-07-mesh-dispatch-time-budget-design.md` + `2026-12-08-section-view-hoist-bounds-design.md`。☠️ `getSectionView` 曾被误当慢帧根因（v3.83 已被 x86 trace 推翻） |
| 面板 / HUD / 小地图 / 音效 | roadmap「面板与 UI」「渲染分辨率档位」段 + `plans/2026-10-29-minimap.md` |
| Pad 触屏操控（iPad 按钮层） | `specs/2026-12-04-pad-touch-controls-design.md` + `pitfalls.md`「触屏操控层」节 + `src/ui/pad-controls-config.js`（几何/键表唯一权威）。☠️ 触屏 tap 补发的 `click` 会把刚开的模态当场关掉；挖/放必须走 `Player.primaryDown/primaryUp`，不得拆 pointer-lock 守卫 |
| 屏外敌人方位箭头 / 敌人计数行 | `specs/2026-11-26-enemy-arrow-intuitive-bearing-design.md`（v3.43，现行）+ `src/ui/enemy-arrows.js` 文件头。☠️ v3.42 的 `\|cz\|` 相机空间方案已被用户实玩推翻：方位只吃 yaw，可见性才用含 pitch 的相机空间 |

## 调试入口

- 浏览器内单测 `/src/tests/index.html`，结果在 `window.__MC_TEST_RESULTS__`
  （`{suites, passed, failed, total, duration, files, registered, passRate, selection}`，
  用例要 `suites.flatMap(s => s.tests)`）。分档参数见下方「浏览器内单测页」节。
  `test-enclave-minimap.js` 刻意不在 index.html 注册（它 `import fs from 'node:fs'` ⇒ 整页白屏），
  只在 Node 白名单里。
- 基准页 `/src/bench/webgpu-publish.html`（`window.__BENCH__`）；游戏页暴露 `window.__MC_GAME__`
  与 `window.__MC_BOOT__`，Playwright 经此编程驱动（无头无键鼠）。
- 一次性探针 spec 放 `tests/tmp-*.spec.mjs`（已 gitignore + `testIgnore`，勿提交；单跑要 `MC_ALLOW_TMP=1`）。

## URL 开关

### 游戏页 `/`

**两类，读点不同、是否落盘不同 —— 分类以 `src/main.js` 的实际读点为准。**

#### A. 走 `resolveSettings`（`src/ui/settings.js`）—— URL > localStorage > 默认

这 14 个是**设置项**：URL 值只覆盖本次启动的生效值，**不会自动写盘**；但面板一点任一开关就把
**整个设置对象**落盘（`settings-panel.js` 的 `_save()` → `saveStoredSettings`），所以它们会随存档留存。

| 参数 | 取值 | 含义 / 生效方式 |
|---|---|---|
| `vd` | 2~16 整数 | 视距（`clampVD`，越界钳制）。面板只有 8/12/16 三档，**2/4 是测试与调试专用**。改它要重载（BatchedMesh 容量构造期固定） |
| `seed` | 正整数 | 世界 seed。**仅在无存档时生效**（有存档时 `game.js` 的 `if (hadMeta) this.seed = meta.seed` 恒读存档里的 seed，红线 2）；`newWorld` 会把新 seed 写回 URL |
| `style` | `morning` / `noon` / `dusk` / `night` / `normal` | 视觉风格；非法值回落 `null`（日夜循环自动）。`null` 只能靠面板选，URL 写不出 |
| `budget` | `high` / `low` | 帧预算档（M3-2）；其它值（含缺省）回落 `auto` |
| `chunkpace` | 0~16 整数 | 每帧最多发布几个 section（0 = 不限）。**观感旋钮不是性能旋钮** |
| `res` | `sharp` / `performance`（简写 `perf`） | 分辨率档：`sharp` = `devicePixelRatio` 原值，`performance` = dpr × 0.5。换算权威在 `render/pixel-ratio.js` |
| `weather` | `rain` / `clear` | 启动即强制天气；其它值 → 自动随机周期。**只在启动时消费一次** |
| `volume` | 0~1 | 音量（目前无音频消费方，面板未接线） |
| `blur` | `1` / 其它 | 画质档：`1` = atlas 三线性 mipmap + anisotropy 8 消远处莫尔纹；默认像素风。改它要重载（mip 链创建期固定） |
| `guns` | `1` / 其它 | 普通枪是否破坏方块（默认关，只有显式 `1` 开） |
| `tntDamage` | `1` / 其它 | TNT 是否破坏地形（默认关） |
| `bgm` | `1` / 其它 | 背景音乐（默认开） |
| `pad` | `1` / 其它 | Pad 触屏操控层（默认关） |
| `fog` | `1` / 其它 | 雾色融入天空（默认开）。**只走设置、不走构造选项**；`?skybox=0` 时恒关（没有立方图可采样） |

⚠️ **`?fog=` 属于这一类**（旧文档把它归到「不持久化的构造选项」是错的 —— 它在 `resolveSettings` 里）。

#### B. 构造选项（`src/main.js` 直接读，不经 `resolveSettings`）—— 永不落盘

Tier 4 做**单变量 A/B** 用：改了不污染玩家存档。

| 参数 | 口径 | 含义 |
|---|---|---|
| `shadows` | 只有 `0` 关 | 太阳阴影总开关（默认开）。**只关阴影 pass，不关太阳方向推进** |
| `skybox` | 只有 `0` 关 | 天空盒（默认开）。关掉完全不加载、退回纯色天空 |
| `reflect` | 只有 `0` 关 | 水面倒影（默认开）。关掉不跑反射 pass 且混合强度恒 0（逐位回到无倒影的原式） |
| `ambient` | 只有 `0` 关 | 环境特效（森林落叶 / 草地萤火虫）的代码级隔离。**同时也是 A 类设置项**（`ambientFx`），生效值 = 两者 **AND** |
| `storm` | 只有 `0` 关 | 雨天光影档的代码级隔离。**同时也是 A 类设置项**（`stormLighting`），生效值 = 两者 **AND** |
| `stats` | `0` / `1` | 世界数据看板统计（`DEBUG_FLAGS.worldStats`，默认开）。`0` 关 / `1` 强制开 |
| `log` | `0` / `1` | 世界数据看板控制台日志（`DEBUG_FLAGS.statsLog`，默认关） |
| `dev` | 有且非 `0` | **per-pass GPU 时间戳探针**（`tests/gpu-timer.mjs`，见下节）。默认关 |
| `warm` | 只有 `0` 关 | **启动期渲染预热**（v3.107，默认开）。关掉不做预热（`?warm=0` 对照/排查用） |

⚠️ **`?ambient` / `?storm` 同时在 A、B 两类里** —— A 类是玩家意图（要落盘），B 类是代码级隔离
（不落盘，供 spec 不改存档就关掉）。**只改一处会让另一处失效**（生效值取 AND）。

#### 通用陷阱

- **URL 重复键静默取第一个**：`?vd=4&…&vd=12` 里的 12 被忽略。
- **B 类「只有 `0` 关」**：`?shadows=1`、`?shadows=true`、缺省都是**开**（与 A 类的 `=== '1'` 反向口径）。
- **`?shadows=0` 只关阴影 pass，不关太阳方向推进**。

### per-pass GPU 时间戳探针（`?dev`）

`tests/gpu-timer.mjs`（515 行，浏览器侧 init script）+ `tests/gpu-timer.spec.mjs`（三条自检，归 `ui` 档）。
**产品代码零改动** —— `src/` 下无任何文件 import 它，靠 `page.addInitScript({ path })` 注入。

- **开**：URL 带 `?dev`（`?dev=0` 与不带参数都是关）。关着时只挂一个 `window.__MC_GPU_TIMER__`
  句柄，**不碰任何 WebGPU 原型**。
- **做什么**：给每个 `beginRenderPass` / `beginComputePass` 插一对 timestamp query，`encoder.finish()`
  里 resolve + copy，`queue.submit()` 后 `mapAsync` 异步读回；顺带按 buffer label 统计
  `queue.writeBuffer` 的字节与次数；**每 2 秒 `console.log` 一份窗口增量报表**。
- **报表形状**：`<encoder.label> | <pipeline.label 或 ?>`，附 `[color×N]` / `[+depth]` 后缀。
  ⚠️ **必须带 `encoder.label`** —— 只用 pipeline label 会撞名（倒影 pass 与主画面 pass 都以天空盒
  `renderPipeline_Background.material_*` 开头，会被加在一起，而「倒影占多少」正是探针存在的理由）。
  `renderContext_<id>` 的 id 在会话内稳定 ⇒ 用 `?shadows=0` / `?reflect=0` 做单变量对照即可认出谁是谁。
- **已知限制**：① 需要 device 启用 `timestamp-query`（three 在 `init()` 里把 adapter 支持的全部特性
  都请求了，通常已开；真没开时降级为只统计上传，不报错）；② Chrome 压时间戳精度（约 0.1ms 量级）
  ⇒ **只看大头排序**，不能判断 0.05ms 级改动；③ **开着它测的数字不能与 `docs/m3-baseline.md` 比**
  （那份基线不带计时）；④ `writeBuffer` 包装在 optimize 尖刺帧（v3.81 实测单帧 8798~10521 次调用）
  有约 0.1~0.3ms 开销（**按调用次数估的，未实测**）—— 这正是它默认关闭的理由。
- **看报表**：跑 `npx playwright test tests/gpu-timer.spec.mjs`（spec 把 `console` 事件接到输出），
  或浏览器开 `http://localhost:8081/?dev&vd=4` 看 DevTools 控制台。

### 浏览器内单测页 `/src/tests/index.html`

| 参数 | 取值 | 含义 |
|---|---|---|
| `only` | 逗号分隔的**文件名**或**档位名** | 只跑指定文件 / 档位。档位名 `light` / `heavy` / `nodesafe` 由 spec 经 `window.__MC_TEST_GROUPS__` 注入（清单权威 `tools/test-tiers.mjs` 的 `UNIT_GROUPS`） |
| `tier` | `fast` / `slow` / `all` | 浏览器缺省 `fast`（Node 侧缺省 `all`） |

⚠️ **失配一律硬失败**：未知文件名 / 未知档位名 / 未知 tier 值 / 过滤后为空 / `only` 指定的文件在该
tier 下一个都没跑到 —— 五种都抛错并把 `selectionError` 写进 `window.__MC_TEST_RESULTS__`
（否则 spec 只看到「等 RESULTS 超时」，把配置拼错伪装成用例卡死）。

## 生成物（不要手改）

`assets/` 下除了 `*/src/`（烘焙源）与 `assets/textures/` 下的原版贴图，其余几乎都是烘焙产物：
`assets/atlas.{png,json}`、`assets/icons-atlas.png` + `icons.json`、`assets/structures/*`（92 个 JSON，
其中 12 个是伴随 `*.meta.json`）、`assets/{zombie,dragon,turret,ignis,guardian,player,mobs}/` 的模型/皮肤、
`assets/{giant-trees,azalea-trees}/{trees.json,trees.meta.json}`、
`assets/sky/{day,dusk,night,rainy,normal}/` 六面立方图（`assets/sky/night-src/` 是源）、
`assets/textures/procedural/*` 与四个 `*.meta.json`（stone_bricks / badlands_textures /
corner_guard_textures / native_blocks），以及 `docs/m3-baseline.*`。

☠️ `docs/m3-baseline.*` 是冻结基线：`npm run bench` 不带 `--check` 会自动重写它，诊断后要
`git checkout` 恢复，提交它等于静默放宽门禁。`assets/textures/` 会被 atlas 构建递归扫描，源图别放进去。

每个烘焙产物都有伴随 JSON 指纹 + `check:data` 守住过期。**已知盲区：只改烘焙算法而不动参数时
指纹不变** → 靠产物契约测试与 Tier 4 兜住。

## 沟通与提交

- 设计取舍引用设计文档章节号；改动后附验证证据（命令输出、帧时、draw call），不凭感觉宣称通过。
- **提交必须等明确指令**，Conventional Commits（`feat:`/`test:`/`chore:`/`perf:`/`docs:`）。
- `origin` 配了**双 push**（GitHub + 内部 GitLab），串行推送，任一失败整体报错而另一个可能已推成功
  → 重跑即可，不要改 remote 配置绕开；fetch/pull 只走 GitHub。
- 诊断 bug 不猜：先复现、读实际数据定位根因再改。出现机制上不可能的数值时先怀疑测量方法。
- 沙箱禁止 `rm` 时用 `mv` 清理；临时脚本放 `/tmp` 或项目内并即时删除，不要用通配符批量删。