// tools/test-tiers.mjs — 测试分档的**唯一权威**（v3.15）
//
// 设计：docs/superpowers/specs/2026-11-18-test-tiering-and-runtime-design.md
//
// **为什么按文件清单分档，而不是给 423 个 test 逐个打 @tag**：
// `--grep` 对**未打标签**的用例默认全跑 ⇒ 漏标一个文件就静默回到全量。
// 文件清单是**闭合集合**，能做双向门禁（漏归档 / 死引用都当场报错）。
//
// **判据不是文件名，是「它守的失效路径」**（docs/testing-policy.md §1）：
//   core   —— 引擎底座：协议/竞态/物理/编辑/数据契约。改坏了肉眼玩不出来 ⇒ 日常必跑
//   ui     —— 面板/HUD/文案/存档交互。改坏了立刻可见，但接线漏了会静默 ⇒ 改 UI 时跑
//   entity —— 实体玩法与 AI（丧尸/Boss/炮塔/矿车/武器）。改玩法时跑
//   struct —— 地形与结构落地（GEN 正确性）。改 gen/** 时跑
//   pixel  —— Tier 4 GPU 像素实测。改渲染/材质/光影时跑
//   slow   —— 全量 GEN 扫描等重活。**提交前门仍跑**（作为普通 spec 被 playwright 收集）
//
// ⚠️ 一个 spec 只归一档（清单互斥），`npm test` 跑全部 ⇒ 分档只影响「日常跑哪些」，
// 不影响提交前门的覆盖范围。这是「零判别力损失」的实现方式。
//
// ⚠️ **v3.62 的清理不动本清单**（文件级集合不变），只动 spec 内部的用例：
//   · 删掉 12 条表层 E2E（文案/布局/z-index，改坏了肉眼立刻可见）—— 只删用例不删文件；
//   · 给 15 条慢用例加 `@slow`（慢启动 2 条 + 像素负向对照 13 条），
//     `tools/run-spec-tier.mjs` 默认 `--grep-invert @slow`，`npm test` 不受影响。
//   设计取舍见 docs/testing-policy.md §4.3~§4.5。
//   本清单的门禁（check:data 的 [测试分档]）钉的是**文件名双向一致**，与用例数无关，
//   故删用例/加标签都无需改这里 —— 这也是当初选「文件清单」而不是「逐用例打 tag」的理由。

/** 引擎底座：协议 / 竞态 / 物理 / 编辑 / 数据契约 / 浏览器内单测入口 */
const CORE = [
  'harness',            // 浏览器内默认档全量单测
  'harness-slow',       // 浏览器内慢档（全量 GEN 扫描）—— 提交前门仍跑
  'unit-fast',          // 浏览器内轻档单测（日常门）
  'worker-gen',         // GEN p95 冻结断言（计时型，必须串行）
  'worker-pool',        // RPC / 取消 / Transferable 协议
  'render-world',       // BatchedMesh 三通道发布 + 三级兜底
  'webgpu-publish',     // 发布层基准
  'structure-gen',      // 结构 GEN 同构性
  'light-init',         // 光照初值
  'light-mesh-sync',    // 源数据 → 派生网格同步（v1.65 的教训）
  'light-spread',       // 水平 BFS 每格 −1
  'light-arch',
  'light-house',
  'light-structures',
  'atlas',              // 图集契约（关系型断言）
  'm1-acceptance',      // 放挖 p95 / frameMs 冻结
  'm3-budget',          // 顶点预算
  'm3-fullscene',       // gpuVertexBytes < 200MiB
  'giant-tree-budget',  // 通道容量 reserved 冻结
  'interaction',        // DDA 射线交互
  'place-fallback',     // 放置回退（最近优先）
  'm3-2-orientation',   // 朝向映射
  'persistence',        // edits round-trip
  'db-version-heal',    // IndexedDB 版本自愈
  'clear-save',         // 清档（_discardEdits 的位置写盘门）
  'weapons-logic',      // ← 本轮删除（断言是 harness 真子集）
  'world-editor',       // ← 本轮删除（同上）
];

/** UI / HUD / 面板 / 文案 / 存档交互 */
const UI = [
  'gpu-timer',          // 2026-12-11 per-pass GPU 时间戳探针（默认关 / ?dev 开 / 不改产品代码）
  'm3-hud',
  'm3-1-inventory',
  'inventory-tooltip',
  'crosshair',
  'health-hud',
  'damage-flash',       // v3.29 受伤红闪（Tier 4 像素：四周 40px 带 vs 中心区差分）
  'castle-heal',        // v3.56 回城回血：帧循环接线 + HUD 动画 + 真实 GPU 像素（用户 2026-11-28）
  'minimap',
  'settings-resolution',
  'light-tuning',       // v3.51 第三个 Tab「光影微调」（15 滑块接线 / 切风格同步 / 复制文本 / 尺寸不变）
  'loading-overlay',
  'progress',
  'warmup',            // v3.107 启动期渲染预热（管线预热后首次揭示/切枪/核爆零增长 + ?warm=0 对照）
  'teleport',
  'enclave-teleport',   // 2026-12-01 山地飞地瞬移第二行（布局/面板高度/文案不折行）
  'playground',
  'view-bob',
  'player-flight',
  'audio-fx',
  'storm-audio-off',    // v3.30e 关档后两条雨声都停（天气还原）—— 状态机判据，非像素
  'bgm',
  'boss-hint',
  'enemy-counts',      // v3.36 敌人计数行（五项存活数 / 不换行 / 窄屏压缩省略号）
  'enemy-arrows',      // v3.42 屏外敌人方位箭头（五色三角 / 背后左右不镜像 / 屏外计数 / 留尸排除）
  'pad-controls',      // 2026-12-04 Pad 触屏操控层（面板三列 / 真实触摸驱动移动跳挖放召唤 / 布局避让 / 拖动转视角）
];

/** 实体玩法 / AI / 武器 */
const ENTITY = [
  'entities',
  'nuke',              // 2026-12-22 核弹 E2E：三条点燃路径接线 + 分帧破坏三快照 + 空闲零 draw call
  'enemy-roster',
  'enemy-wiring',
  // 批次二（2026-11-29）：被动生物与苦力怕
  'passive-mobs',
  'creeper',
  'soldier',
  'zombies',
  'zombie-nests',
  'zombie-model',
  'turrets',
  'turret-render',
  'minecarts',
  'minecart-render',
  'dragon',
  'dragon-ai',
  'dragon-render',
  'dragon-fireball',
  'fireball-render',
  'ignis',
  'ignis-fx',
  'ignis-spike',
  'guardian',
  'boss-audio',
  'projectiles',
  'turret-muzzle-flash',  // 2026-12-15 炮塔枪口火光（接线 + Tier 4 像素）
  'tnt',
  'explosion-sprite',
  'block-hit-fx',
  'dig-debris',         // v3.46 徒手挖块碎片（走 digBlock 主路径 + 材质取色 Tier 4）
  'weapons',
  'weapons-world-edit',
  'weapons-performance',
  'weapon-assets',
  'weapon-view',
  'sword',
  'storm-lance',
  'cinder-fall',
  'carbine-tracer-origin',  // v3.30c 曳光起点必须从枪口发出（用户实玩报告偏右）
  'carbine-flash-wet',  // v3.30b 火光柔光星芒 + 湿地面反射（用户实玩报告的两个缺陷）
  'carbine',            // v3.30 KV-9：视图模型/换弹/五池/掉血口径/hitstop（含 Tier 4 枪体像素）
  'gun-muzzle-fx',      // v3.74 手枪/加特林枪口火光+火星（接线 + 切枪清池 + Tier 4 像素）
  'gun-foliage-passthrough',  // 2026-11-25 三枪射穿装饰性非实心方块（开关关穿过 / 开关开消除 / MAG7 不变）
  'pickaxe',            // 2026-12-09 镐子（循环落位 / 单击删 / 继承手臂各能力 / 手臂三连挥 / 视图互斥）
  'mace',               // 2026-12-22 战锤（循环落位 / 视图互斥 / 近战 50 伤与剑一致 / 击退 / 射程 5.5 / 反射 hidden）
  'frost-dart',         // 2026-12-23 战锤蓄力大招飞冰（触发时序 / 单体扣 50 / 不破方块 / 像素 / draw call）
  'tracer-water-occlusion',
];

/** 地形 / 结构落地（读真实世界方块，零像素） */
const STRUCT = [
  'arena',
  'burning-arena',
  'ruined-citadel',
  'jungle-fortress',
  'wilden-den',
  'mystical-site',
  'hedge-maze',
  'desert-mesa',        // 2026-12-06 沙漠恶地高山：真实 Worker GEN + 按钮位置 + 瞬移落点 + Tier 4 像素
  'corner-guard',       // 2026-12-07 石砖角楼：真实 Worker GEN + 塔/石墩/山顶树（用户 2026-12-16 只删了按钮，生成保留）
  'end-city',           // 2026-12-16 末地城：真实 Worker GEN + 按钮位置 + 瞬移落点 + 浮空船不补柱
  'palace',             // 2026-12-16 宫殿（方案 2）：真实 Worker GEN + 按钮位置 + 瞬移落点 + 地台/新方块
  'xiuxian',            // 2026-12-21 修仙山庄（1:1 原尺寸）：真实 Worker GEN + 按钮位置 + 瞬移落点
  'giant-pyramid',
  'giant-trees',
  'azalea-trees',
  'medieval-ship',
  'shallow-water-tarns',
  'tarn-zone',
  'tarn-altar',
  'sky-structures',
  'sky-tree-visual',
  'city-visual',
];

/** Tier 4：GPU 像素实测 */
const PIXEL = [
  'rail-render',        // 2026-12-04 轨道薄片：6 档形态在 GPU 上各不相同 + 镂空真生效
  'power-wire-render',  // 2026-12-16 开关引线：引线 off/on 与开关 off/on 的 GPU 像素可区分
  'ambient-fx',
  'ao-visual',
  'ao-corner-visual',
  'daynight-visual',
  'dusk-style',
  'fog-color',
  'hemisphere-ambient',
  'moonlight',
  'night-sky-seam',
  'skybox',
  'sun-directional',
  'sun-shadow',
  'render-terrain',
  'water-visual',
  'water-order',
  'water-reflect',
  'water-fog-continuity', // 2026-12-01 水面与体素水共用一份雾权威：65~110 格剖面不得有亮度台阶
  'lake-ripple',
  'm3-rain',
  'storm-rain-visual',  // v3.31 雨丝上屏 + 主画面不撕碎 + 关闭零回归（旧三条守的层已删）
  'storm-lighting',    // v3.30 雨天光影档：开关/持续雨/室内门/遮挡/高度/湿表面/雨声
  'storm-underwater',  // v3.30g 四项水下排除（v3.31 删颗粒两条：后处理链已整体移除）
  'wet-surface',       // v3.31 按材质分类的湿表面：零光晕/材质分层/不过曝/积水连续/水下门 + 两条负向
  'puddle-reflect',    // v3.33 方案 A 积水真倒影（复用 ocean RT）：内容级空间对应/天空墙面零污染/两级零回归 + 一条负向
  'normal-style',      // v3.44 「普通」风格（ASHLAR 光影移植）：天空第5套/色调映射/直射环境比/四档零回归/面板末位/启动即生效
  'cloud-softness',    // v3.50 云半透光：云底面变亮 ∧ 云顶面逐位不动 ∧ 石头板零回归（三条同时）+ 两条负向
  'nuke-fx',            // 2026-12-22 核爆蘑菇云：闪光/火球/烟三段 GPU 可区分 + 帽粒逐实例属性 + 到期零残留
];

/**
 * spec 分档。键 = 档位名，值 = spec 基名（不含 `.spec.mjs`）。
 * ⚠️ 已删除的两个转发 spec 不在此列（本轮删文件，见设计 §5.5）。
 */
export const SPEC_TIERS = {
  core: CORE.filter((n) => n !== 'weapons-logic' && n !== 'world-editor'),
  ui: UI,
  entity: ENTITY,
  struct: STRUCT,
  pixel: PIXEL,
};

/**
 * 可在 Node 里跑的单测文件白名单（**实测得出，不靠猜**）。
 *
 * 准入条件（2026-11-18 逐文件实测）：
 *   ① 在「fetch 垫片 + three 解析映射、**无 DOM 垫片**」下 `failed === 0`；
 *   ② 不断言 URL 形状 / origin / 同源语义（Node 下 `resourceUrl()` 必为 `file://`，
 *      那类断言通过与失败的原因会与浏览器不同 = 第二套语义）。
 *      已逐文件核实：白名单里出现的 `.origin` 全是 Blockbench `rotation.origin` /
 *      实体锚点 / 射线 `aim.origin`，与 URL 无关。
 *
 * ⚠️ **不加假 DOM 垫片**（实测它只造假绿/假红）：`test-player-place` 23 例仍全红
 * （`window.addEventListener`）、`test-bgm` 17 红（AudioContext）、`test-iso-icon` 4 红
 * （`createImageBitmap`）⇒ 这些文件留浏览器，见 UNIT_BROWSER_ONLY 的派生。
 *
 * 实测规模：100 文件 / 2065 例全绿；其中 6 个重 GEN 文件占 217.7s（执行期），
 * 其余 94 文件 1910 例串行 36.0s。**import 期六个重文件合计仅 209ms**。
 */
export const UNIT_NODE_SAFE = [
  'test-ambient-fx.js',
  'test-carbine.js', 'test-carbine-fx.js', 'test-rain-shelter.js', 'test-storm-rain.js',
  // 炮塔枪口火光（2026-12-15）：池泛化 + Game.fireProjectile 接线 —— 无 DOM ⇒ Node 可跑
  'test-turret-muzzle-fx.js',
  // 手枪/加特林枪口特效（v3.74）：纯函数 + 真实池（无 DOM）⇒ Node 可跑
  'test-gun-muzzle-fx.js',
  // v3.107 启动期渲染预热（three + 假渲染器，Node 可跑）；GPU 真编译由 tests/warmup.spec 钉
  'test-warmup.js',
  'test-rain-shelter-map.js',
  'test-water-surface.js', 'test-wet-surface.js', 'test-puddle-reflect.js',
  'test-arena-gen.js', 'test-arena.js', 'test-azalea-trees-gen.js', 'test-azalea-trees.js',
  'test-block-color.js', 'test-block-hit-fx.js', 'test-block-crack.js', 'test-boss-agent.js', 'test-boss-hit-sound.js',
  'test-boss-map.js', 'test-budget.js', 'test-burning-arena-gen.js', 'test-bush-grass-gen.js',
  'test-bush-grass.js', 'test-caves.js', 'test-chunk-column.js', 'test-cinder-fall.js', 'test-cinder-render.js', 'test-damage-flash.js', 'test-daynight.js',  'test-dragon-bake.js', 'test-dragon-boss-agent.js', 'test-dragon-facing.js', 'test-dragon-render.js',
  'test-dragon-system.js', 'test-entity-manager.js', 'test-explosion-sprite.js', 'test-explosion.js',
  // 非空 section 位图 + 扫描函数（issue #5 修正版）：纯函数 + ChunkColumn/WorldData 写入口 ⇒ Node 可跑
  'test-nonempty-sections.js',
  // mesh 派发双闸门 + 空 section 剪枝（issue #5 修正版）：Scheduler + 假池，无 DOM ⇒ Node 可跑
  'test-scheduler-dispatch.js',
  // 烟花方块（2026-12-06）：同构纯函数（状态位 / 发射与碰撞判定）⇒ Node 可跑
  'test-firework-state.js',
  // 烟花系统（发射节拍 / 火箭升空 / 碰撞即爆）：只碰 world + editor + 回调 ⇒ Node 可跑
  'test-firework-system.js',
  // 烟花粒子池（真实池 + three，无 DOM）⇒ Node 可跑
  'test-firework-fx.js',
  // 烟花两条接线（矿车→TNT 引爆 / TNT→烟花开启）：Game 原型壳，无 DOM ⇒ Node 可跑
  'test-firework-wiring.js',
  // 开关引线通电网络（2026-12-16）：连接掩码 + BFS 网络 + 末端判据纯函数 ⇒ Node 可跑
  'test-power-network.js',
  // 开关引线方块声明 / 掩码几何 / faces-data / 支撑（2026-12-16）⇒ Node 可跑
  'test-power-wire-shape.js',
  // 开关引线 PowerSystem 主线程服务（2026-12-16）⇒ Node 可跑
  'test-power-system.js',
  // 开关引线接线（WorldEditor 掩码传播 / Game._updatePower / findRailCell 互斥）⇒ Node 可跑
  'test-power-wiring.js',
  // 核弹（2026-12-22）：常量 + 同构纯函数（椭球半径 / 破坏前沿 / 滴答表 / 伤害 / 收集清单）⇒ Node 可跑
  'test-nuke.js',
  // 核弹系统（2026-12-22）：引信表 + 分帧破坏游标 + detonateNow 数据层 ⇒ Node 可跑
  'test-nuke-system.js',
  // 核弹接线（2026-12-22）：Game 原型壳 + 真实 NukeSystem / EntityManager ⇒ Node 可跑
  'test-nuke-wiring.js',
  // 核爆特效（2026-12-22）：配置常量 + 真实 NukeFxRenderer（TSL 材质无 canvas/DOM）⇒ Node 可跑
  'test-nuke-fx.js',
  // 核弹引信红闪（2026-12-22）：配置常量 + 真实叠加池（MeshBasicMaterial 无贴图）⇒ Node 可跑
  'test-nuke-fuse-flash.js',
  'test-fireball-render.js', 'test-fireball.js', 'test-fire-ring.js', 'test-flame-sigil.js', 'test-fog-sky-direction.js',
  // 焰魔挥刀轨迹刀光（v3.72）：纯函数 + 真实产物 SkinnedMesh（无 DOM）⇒ Node 可跑
  'test-blade-sweep.js',
  // game.js 拆分的混入契约（只读原型描述符，无 DOM / 无 three ⇒ Node 可跑）
  'test-game-split.js',
  'test-giant-pyramid-gen.js', 'test-giant-pyramid.js', 'test-giant-trees-column.js',
  'test-giant-trees-gen.js', 'test-giant-trees.js', 'test-grass-tint.js',
  'test-guardian-boss-agent.js', 'test-guardian-collision.js', 'test-guardian-config.js',
  'test-guardian-render.js', 'test-guardian-skinning.js', 'test-guardian-system.js',
  'test-cloud-shade.js',
  'test-guardian-uv.js', 'test-health.js', 'test-hemi.js', 'test-ignis-boss-agent.js',
  // v3.56：回城回血（纯函数 + 纯常量，three-free / 无 DOM ⇒ Node 可跑）
  'test-castle-heal.js',
  'test-ignis-collision.js', 'test-ignis-render.js', 'test-ignis-system.js', 'test-inventory.js',
  // 2026-12-31 静默分帧刷写（fake db + 真 WorldData/ChunkColumn，无 DOM ⇒ Node 可跑）
  'test-idle-save-flush.js',
  'test-jungle-fortress-gen.js', 'test-knockback-ease.js', 'test-landmarks.js', 'test-light-writeback.js',
  'test-lighting.js', 'test-load-progress.js', 'test-load-watchdog.js', 'test-medieval-ship.js',
  'test-mesher.js', 'test-minimap.js', 'test-molang.js', 'test-moonlight.js', 'test-storm-lance.js',
  // 2026-12-23：战锤蓄力大招飞冰（纯函数 + controller + 渲染契约）
  'test-frost-dart.js', 'test-frost-dart-render.js',
  // 批次一：native_ biome 斑块场（three-free 纯函数 + Perlin，Node 可跑）
  'test-native-biome.js', 'test-terrain-height-parity.js',
  'test-et-noise.js', 'test-et-terrain.js', 'test-enclave-zone.js', 'test-enclave-terrain.js', 'test-enclave-suppress.js', 'test-enclave-gen.js', 'test-enclave-mask.js', 'test-enclave-teleport.js', 'test-enclave-minimap.js',
  // 飞地植被（原版密度对齐 + 材质带门）—— three-free 纯函数 + 真实高度场，Node 可跑
  'test-enclave-vegetation.js',
  'test-block-support.js', 'test-passive.js', 'test-creeper.js',
  // v3.44：「普通」环境风格（ASHLAR 光影移植）—— 纯数据/纯函数，Node 可跑
  'test-normal-style.js',
  // v3.51：光影微调参数表（three-free 纯数据 + 纯函数，Node 可跑）
  'test-light-tuning.js',
  'test-ocean-mask.js',
  // Pad 触屏操控层（2026-12-04）：几何/键表/视角纯函数 + 设置项 —— three-free 无 DOM，Node 可跑
  'test-pad-controls-config.js',
  // 镐子与手臂三连挥（2026-12-09）：三连挥状态机 —— 纯函数零 IO，Node 可跑
  'test-arm-dig.js',
  'test-orientation.js', 'test-physics.js', 'test-pixel-ratio.js', 'test-place-ray.js',
  'test-playground.js', 'test-progress.js', 'test-projectiles.js', 'test-rain.js', 'test-raycast.js',
  'test-ruined-citadel-gen.js', 'test-runner-tiers.js', 'test-scatter.js', 'test-shadow-manager.js',
  'test-shallow-tarn-gen.js', 'test-shallow-water-bridge.js', 'test-shallow-water-tarns.js',
  'test-sky-structures.js', 'test-smoke.js', 'test-spike-blade.js', 'test-spike-fx.js', 'test-spike-sparks.js', 'test-step-lift.js',
  'test-stone-bricks.js',
  // Wilden Den（Ars Nouveau，2026-12-02）：三个新方块的声明契约 —— 纯数据，Node 可跑
  'test-wilden-den-blocks.js',
  // Wilden Den 产物契约：loadStructure 走 fetch，但 unit-node-shim 已装 file:// 垫片
  // （同 test-giant-pyramid-gen.js 口径）⇒ Node 可跑
  'test-wilden-den-contract.js',
  'test-wilden-den-gen.js',
  'test-wilden-den-piers.js',
  // 神秘祭坛（MineColonies mysticalsite2，2026-12-02）：栅栏几何 + 连接位掩码
  // —— 真实 mesher 发射路径，零 three/DOM ⇒ Node 可跑
  'test-mystical-site-fence.js',
  'test-mystical-site-gen.js',
  'test-mystical-site-teleport.js',
  // 树篱迷宫（MineColonies hedgemaze，2026-12-03）：两个新方块的声明契约 —— 纯数据，Node 可跑
  'test-hedge-maze-blocks.js',
  // 树篱迷宫产物契约 + 可玩性 BFS：loadStructure 走 fetch，unit-node-shim 已装 file:// 垫片
  'test-hedge-maze-contract.js',
  'test-hedge-maze-walk.js',
  'test-hedge-maze-gen.js',
  'test-hedge-maze-piers.js',
  'test-hedge-maze-teleport.js',
  // 沙漠恶地高山（2026-12-06）：几何 / 落点 / 填充 / 压制 / 零回归 / 瞬移 ——
  // 全 three-free 纯函数 + 真实 apply（loadStructure 走 unit-node-shim 的 file:// 垫片）⇒ Node 可跑
  'test-desert-mesa.js',
  // 石砖角楼（MineColonies cornerguard，2026-12-07）：7 个新方块 + 3 样新几何的声明契约
  // + 产物契约（逐掩码/逐 orient/逐 meta）+ 落点/平台/石墩 ——
  // 全 three-free 纯函数 + 真实 mesher 发射（零 DOM）+ loadStructure 走 file:// 垫片 ⇒ Node 可跑
  'test-corner-guard-blocks.js',
  'test-corner-guard-contract.js',
  'test-corner-guard-gen.js',
  // 末地城（2026-12-16）：10 个新方块 + 2 样新几何 + 产物契约 + 落点/地形/石墩/瞬移
  'test-end-city-blocks.js',
  'test-end-city-contract.js',
  'test-end-city-gen.js',
  // 宫殿（2026-12-16，方案 2）：83 新方块 + 6 新几何 + 产物契约 + 落点/地形/瞬移
  'test-palace-blocks.js',
  'test-palace-contract.js',
  'test-palace-gen.js',
  // 修仙山庄（2026-12-21）：43 新方块声明契约 —— 纯数据，Node 可跑
  'test-xiuxian-blocks.js',
  'test-xiuxian-contract.js',
  'test-xiuxian-gen.js',
  'test-xiuxian-terrain.js',
  // 门 / 活板门开关合（2026-12-16）：状态位纯函数 + 真实 mesher 档位 + 碰撞盒 ——
  // 全 three-free 纯函数 + 真实 mesher 发射，零 DOM ⇒ Node 可跑
  'test-door-state.js',
  // 恶地山顶 3 棵矮桦树（2026-12-07）：落点判据 + 真实 apply 逐格保真 ——
  // 全 three-free 纯函数 + 真实 apply（loadStructure 走 unit-node-shim 的 file:// 垫片）⇒ Node 可跑
  'test-mesa-top-trees.js',
  'test-structure-json.js', 'test-structure-layout.js', 'test-sun-shade.js', 'test-tarn-altar.js',
  'test-tarn-terrain.js', 'test-tarn-zone-gen.js', 'test-tarn-zone.js', 'test-terrain.js',
  'test-tnt-chain.js', 'test-turret-top-bake.js', 'test-vegetation-leaves.js', 'test-vegetation.js',
  'test-view-bob.js', 'test-view-bob-wiring.js', 'test-water-reflect.js', 'test-water-reflect-height.js', 'test-weapons.js', 'test-world-editor.js', 'test-zombie-behavior.js',
  // v3.68 近战剑视图缩放：真实剑几何 + 纯矩阵运算（无 DOM/贴图）⇒ Node 可跑
  'test-sword-view-scale.js',
  'test-zombie-model.js', 'test-zombie-pathfinder.js', 'test-zombies.js',
  'test-soldier-config.js', 'test-soldier-shooting.js', 'test-soldier-agent.js', 'test-soldier-system.js', 'test-soldier-render.js',
  // C 键落点的连通空间判据（用户 2026-11-27）—— three-free 纯函数 + 真实地形，Node 可跑
  'test-soldier-spawn-site.js',
  'test-enemy-counts.js',
  'test-enemy-arrows.js',
  'test-enemy-arrow-bearing.js',
  // v3.37：水中脚步声烘焙产物（零 node 依赖的 dsp 模块 + fetch 读 wav ⇒ Node 可跑）
  'test-footstep-water.js',
  // v3.38：跑动脚步声按地表选路（纯函数 + 真实 registry，零 three/DOM）
  'test-footstep-surface.js',
];

/**
 * 单测里的**重 GEN 文件**（执行期成本大头，Node 快档默认排除，`--all` 才跑）。
 * 实测：这 6 个文件 155 例占 217.7s，而其余 94 文件 1910 例只要 36.0s。
 */
export const UNIT_HEAVY = [
  'test-giant-trees-gen.js',
  'test-jungle-fortress-gen.js',
  'test-ruined-citadel-gen.js',
  'test-shallow-tarn-gen.js',
  'test-burning-arena-gen.js',
  'test-scatter.js',
];

/**
 * 浏览器侧不能注册的文件（依赖 node: 协议，加载它会中断整个模块图 ⇒ 整页白屏）。
 *
 * ☠️ 2026-12-02：`test-enclave-minimap.js` 第 5 行 `import fs from 'node:fs'`，
 *   而 index.html 曾 import 它 ⇒ unit-fast / harness 全部超时（PAGE_ERRORS 为空，
 *   只在 console 报 CORS）。经用户授权摘掉 index.html 那行 import。
 *   它仍在 UNIT_NODE_SAFE 里（Node 侧可跑）。
 *
 * ☠️ **只用于浏览器轻档，不得污染 Node 默认档**：run-unit-node.mjs 的默认也读
 *   UNIT_LIGHT，若直接在 UNIT_LIGHT 里排除它，Node 侧会**静默少跑 2 例**
 *   （本轮实测 3007 → 3005，HEAD 对照抄到）。故分两个导出：
 *   UNIT_LIGHT（Node 与浏览器共用的基底，**不**排除）
 *   UNIT_LIGHT_BROWSER（= UNIT_LIGHT − UNIT_BROWSER_UNSAFE，仅 spec 注入给页面）
 */
export const UNIT_BROWSER_UNSAFE = Object.freeze(['test-enclave-minimap.js']);

/** 轻档 = 白名单 − 重 GEN（派生，不写第二份清单）。Node 默认档用它。 */
export const UNIT_LIGHT = UNIT_NODE_SAFE.filter((f) => !UNIT_HEAVY.includes(f));

/** 浏览器轻档 = 轻档 − 浏览器不可加载（spec 的「文件集≡清单」靠它）。 */
export const UNIT_LIGHT_BROWSER = UNIT_LIGHT.filter((f) => !UNIT_BROWSER_UNSAFE.includes(f));

/**
 * 档位名 → 单测文件清单（供 `?only=<档位名>` 展开）。
 * 浏览器侧由 spec 注入 `window.__MC_TEST_GROUPS__`，Node 侧直接传参 —— 两边共用这一份。
 */
export const UNIT_GROUPS = {
  // ☠️ light 给**浏览器**用（spec 注入）⇒ 必须排除浏览器不可加载的文件；
  //   Node 默认档读 UNIT_LIGHT（不排除），两边不互相污染。
  light: UNIT_LIGHT_BROWSER,
  heavy: UNIT_HEAVY,
  nodesafe: UNIT_NODE_SAFE,
};