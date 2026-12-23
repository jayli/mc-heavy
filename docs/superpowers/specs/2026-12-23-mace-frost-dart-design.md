# 战锤蓄力大招「飞冰」（Frost Dart）设计（2026-12-23）

- 日期：2026-12-23
- 上游素材：用户给的 00GameDevs «霜晶飛矢 / Frostcrystal Dart»（Three.js r187 + 原生 GLSL，MIT）
- 计划文档：`docs/superpowers/plans/2026-12-23-mace-frost-dart.md`

## 1. 诉求

用户：「给战锤增加一个攻击特效，类似持剑的时候长按后，会触发闪电攻击一样，手持战锤的时候，
按住同样的时间也会触发一个新的攻击手法『飞冰』……只把飞冰射出即可……重点是冰块飞出去。」

三条裁定（`ask_user_question`）：
1. **触发时序 = 与剑一致**：按下后 1s 静默（仍然普通挥锤、无蓄力视觉）+ 1s 蓄力，
   进入第 2 秒后松手即发飞冰；静默期短按只挥锤。
2. **命中玩法 = 单体扣 50，不破方块**：沿准心直线飞行，碰到第一个可击中实体或第一个
   实心方块即停；命中的那个实体扣 50（与既有爆炸伤害常量同一权威），不写方块、不击退。
3. **视觉范围 = 飞冰 + 拖尾 + 命中冰爆**：去掉上游第一幕的「起手法阵圈」（用户：
   「有一个攻击开始时的圆圈特效，这个圆圈特效可以不需要」）与地面霜痕贴花；
   保留冰晶本体（主冰枪 + 4 根伴随冰簇 + 3 片尾翼）、双螺旋霜带拖尾、
   命中时的冰爆（星芒核心 + 冰晶尖刺冠 + 碎冰飞溅）。

## 2. 现状与约束

- **剑的蓄力链路可整套复用**：`weapon-catalog.js` 的 `stormLance` / `cinderFall` 配置 →
  `weapon-controller.js` 的 `novaChargeElapsed` 状态机（静默期 / 起手事件 / 蓄满事件 /
  松手分流 / 冷却门）→ `player.js` `_applyWeaponEffect` 分流 → `game.js` 每帧驱动
  准心蓄力环（`ui/charge-ring.js`）与手里蓄力球（`StormLanceRenderer.setCharge`）。
  目前这些代码只认 `weapon.stormLance`，要泛化成「任何带蓄力配置的武器」。
- **上游 shader 不能用**：上游是原生 GLSL `ShaderMaterial`，本仓是 WebGPU 唯一后端
  （three r185 NodeMaterial 不注册 ShaderMaterial，v3.20 实测回落空材质、画面全空）
  ⇒ 全部用 **TSL `MeshBasicNodeMaterial`** 重写；零新增贴图（光晕用运行时 canvas 径向渐变，
  照火球 / Storm Lance 的既有手法）；零新增音效素材（复用既有 `emp_activated` /
  `gun_load` / `dragon_fire` / `explosion`）；零烘焙产物。
- **不新增实体类型**（方案 A 的要点）：飞冰是「松手即结算 + 纯视觉飞行」，
  和 Storm Lance 同口径（它也是松手帧结算、闪电视觉 travel 0.23s 后到达）。
- **单槽前提**（照 Storm Lance / Cinder 的推导）：视觉总时长 = 飞行 `range/speed` +
  命中冰爆 `burstLifeSeconds`，必须 < 冷却 `cooldown`；而 `cooldown` ≥ 两次蓄力最短间隔
  （`chargeDelaySeconds`：进入第 2 秒即可松手）。取 `speed: 60`、`range: 24` ⇒ 飞行 0.4s；
  `burstLifeSeconds: 0.8` ⇒ 总 1.2s < `cooldown: 2.0`（且 `2.0 ≥ chargeDelay 1.0`）✓。
  单测用关系式钉住。

## 3. 方案取舍

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A（选定）** | 松手瞬间：体素 DDA + 实体射线算出直线落点与命中者 → 立刻对单个实体扣 50 → 发一个视觉事件，渲染器让飞冰从手点按直线飞到落点（约 0.4s）后播冰爆 | 不新增实体类型 / 逐帧碰撞 / slot 同步；与 Storm Lance 结算口径一致；确定性高。代价：扣血比冰块视觉到达早 ≤0.4s（远距离时） |
| B（否决） | 飞冰做成飞行实体（像 Cinder Fall）：注册类型、逐帧推进 + 线段碰撞、撞到才扣血 | 要多一整套实体类型 + 判定器 + column 卸载回收；对一条 0.4s 直线来说收益小、隐蔽缺陷面大 |

## 4. 定稿的口径

### 4.1 玩法（`weapon-catalog.js` 的 `WEAPONS[MACE].frostDart` 唯一权威）

| 字段 | 值 | 依据 |
|---|---|---|
| `chargeDelaySeconds` | 1.0 | 静默期（与剑一致），期间无蓄力视觉、短按只挥锤 |
| `chargeSeconds` | 1.0 | 蓄力时长；进入第 2 秒松手即可发（同剑的「进入那一秒就能发」） |
| `range` | 24 | 与 Storm Lance 同射程 |
| `speed` | 60 | 飞行视觉速度（格/秒）⇒ 满射程 0.4s |
| `damage` | `EXPLOSION_DAMAGE` | 红线 1：派生自既有常量（=50），不写第二份 50 |
| `cooldown` | 2.0 | 由单槽前提推导（见 §2）；与剑的 stormLance 同值 |
| `handOffset` | `[0.28, -0.22, 0.55]` | 出射点相对相机的 `[right, up, forward]`，与剑同一手点 |
| `debrisCount` | 16 | 命中碎冰复用 `blockHitFx` 的碎块池（池账 18+32+16=66 ≤ 128） |
| 音效 | `emp_activated` 0.3 / `gun_load` 0.4 / `dragon_fire` 0.5 / `explosion` 0.35 | 全部复用既有素材 |
| `burstLifeSeconds`（观感常量） | 0.8 | 计入单槽关系式 |

### 4.2 状态机泛化（`weapon-controller.js`）

- 所有读 `weapon?.stormLance` 的地方改为 `chargeConfigOf(weapon) = weapon?.stormLance ?? weapon?.frostDart`。
- 蓄力起手/蓄满事件按武器前缀：剑 `storm-charge-start/ready`（逐位不变）；
  战锤 `frost-charge-start/ready`。`player._applyWeaponEffect` 把新事件加入「播声音并 return」分支。
- `pointerUp`：先判 `weapon.frostDart` → `_fireFrostDart(aim, weapon)`；否则走原剑路径
  （cinder-fall / storm-lance 逐位不变）。战锤的门 = 越过静默期（`_novaStartFired`，与剑相同）。
- `_fireFrostDart` 走注入的 `entityQuery.sweepFrostDart(aim, cfg)`（Game 侧调纯函数 + 扣血）；
  未注入时回落纯几何（`hits: []`，不扣血不报错，同 storm 的 fixture 兼容）。
- 冷却 / 切武器清蓄力 / 短按只挥锤 / 按住不松不施法：全部沿用现有状态机的既有行为。

### 4.3 纯函数（`player/weapons/frost-dart.js`，three-free）

- `frostDartAxis(aim, cfg)` → `{origin, target, length: cfg.range}`（手点按 `handOffset` 展开）。
- `frostDartSweep({world, entities, isHittable, aim, cfg})` → 
  `{origin, target, length, impactKind: 'entity'|'block'|'air', hits:[{id,type,dist}], normal}`：
  - 用**唯一那条** `raycastVoxel`（缺省遮挡：非空气非水）截方块；
  - 实体走 `entities.raycastAll(origin, forward, reach, hittable)`，只取**最近一个**；
  - 实体严格小于方块距离才按实体命中（相等按方块优先，与武器既有口径一致）；
  - 落点恒在轴线上 `origin + forward·length`；`normal` 只来自方块命中。

### 4.4 渲染（`render/frost-dart-{config,geometry,material,renderer}.js`）

单槽 `FrostDartRenderer`（`frustumCulled=false` / `renderOrder=3` / 空闲全隐藏）：
- `root` Group（位置 = origin，朝向 = `+X → forward`）：内含
  - **冰晶本体**（`crystalMesh`）：程序化几何（主冰枪 + 4 伴随冰簇 + 3 尾翼，合并为一个
    draw call，顶点属性 `position/normal/uv(facetUv)/aCrystal(vec4: ridge,axial,part,mode)`），
    TSL 晶体着色（深蓝→青→白的三段光带 + 脊线高光 + fresnel + 尖端热 + 内部脉络），
    飞行中沿自身长轴缓慢滚转；`dartScale=0.42`，中心从起点后半长推进到落点前半长（不穿相机）。
  - **双螺旋霜带拖尾**（`trailMesh`）：参数化 ribbon 几何（5 组参数 × 2 正交条带 = 10 条），
    顶点 shader 按 `uHead`（已飞距离）/ `uTrailLen` / `uTime` 在 `+X` 局部空间重建双螺旋 +
    中线霜流；片元 additive + 噪声侵蚀；命中后淡出。
  - **命中冰爆**（到达落点时播，持续 `burstLifeSeconds`）：
    - **冰晶尖刺冠**（`spireMesh`）：18 根尖刺簇几何（每顶点的 `aMeta` 带 delay），
      顶点按 `uBurstAge` 从爆点由内向外长出（ease-out + overshoot），结束后隐藏；
      +Y 对齐命中面法线（方块命中）或世界向上（实体/空气）。
    - **星芒核心**（`flashMesh`）：canvas 径向渐变贴图 + additive billboard（照火球手法），
      快速放大 + 淡出。
  - **碎冰飞溅**：到达帧由 Game 的 `onImpact` 回调复用 `blockHitFx.spawnDeathBurst`
    （不新开池），并播放 `impactSound`（仅非 air 命中时）。
- `onImpact({at, kind, normal})` 由 `FrostDartRenderer.update` 在到达帧回调一次（只一次）。
- 时钟：`fire(effect, nowMs)` 用 `performance.now()` 基准；`update(nowMs, dt, cameraQuat)`
  推进；`cameraQuat` 用于星芒 billboard。
- 装配层：`game.js` 构造 renderer + 注入 `weaponRuntime.frostDartRenderer` + 注入
  `entityQuery.sweepFrostDart` + `_reflectHidden` 加入 `frostDart.meshes` + dispose；
  帧循环蓄力段泛化到 `weapon.stormLance ?? weapon.frostDart`（蓄力球手点用通用
  `chargeOrigin(aim, cfg.handOffset)`，与 `stormLanceAxis` 同源）。
- 调试口：`game.frostDartDebugState()` → `{active, phase, meshes, impacts}`。

## 5. 不做

- 不做上游 Act 1 的起手法阵圈 / 聚能流（用户明确不要）、不做地面霜痕贴花、
  不做升华消散的逐像素侵蚀（结束直接隐藏 + 碎冰自然落地）。
- 不新增实体类型、不改方块、不击退、不做震屏 / 闪白。
- 不改剑的任何现有行为与事件名（`storm-charge-*` / `cinder-*` / `storm-lance` / `cinder-fall`
  逐位不变，既有测试零改动应全绿；仅 `test-weapons.js` 那条「战锤不触发蓄力」的标题/断言
  需要按新事实更新为「带 frostDart」）。

## 6. 验证

- `npm run check`（check:arch + check:data + lint）。
- Node 最小集：`test-weapons.js` + `test-storm-lance.js` + `test-cinder-fall.js` +
  新增 `test-frost-dart.js` / `test-frost-dart-render.js`。
- E2E：新增 `tests/frost-dart.spec.mjs`（logic + Tier 4 像素），归 ENTITY 档。
- 负向验证：注入缺陷（如 sweep 截到方块不截实体 / 静默期发事件 / 冷却写小 / 渲染器到达不
  回调 onImpact）→ 对应断言真 FAIL，`cp` 副本还原（禁 `git checkout`）。
- 文档：roadmap 新版本行 + settings-panel 玩法文案更新。

## 7. 修订（2026-12-23 二轮：用户实玩反馈「命中特效单调、粒子少、要有碎冰散落和地面图案」）

用户原话：「击中目标的特效有点单调，粒子特效少了一些，你看下我给你的原始代码，里面应该有一些粒子特效，
比如碎冰片的散落效果，还有地面有图案，你也一并实现掉」。

回合首轮按用户裁定裁掉的上游图层里，正好有这几样，故**按上游原始代码补回三层**（仍是 TSL 重写、
零新增贴图/音效素材/烘焙、仍不做 Act 1 起手法阵圈与飞行期地面霜痕）：

| 新图层 | mesh 名 | 上游出处 | 实现要点 |
|---|---|---|---|
| 碎冰粒子 | `frost:shard` | `createBatchedInstancedShardGeo` + `INSTANCED_SHARD_*` | 实例化 6 边闭合冰棱模板，**拖尾冰屑 48（`aMode 0`，飞行期沿路径撒出并绕轴翻飞）+ 命中飞溅 64（`aMode 1`，落点弹道 + 阻力积分 + 重力 + 地面反弹）**合一 draw call；Rodrigues 逐实例旋转；屏幕尺寸硬钳（`shardMaxScreen 0.06`，防近处满屏大块）；属性总数 6 ≤ 7（WebGPU `maxVertexBuffers=8` 约束） |
| 微光尘埃 | `frost:dust` | `ADDITIVE_BILLBOARD_*` Kind 0（`snowflakeGlitterDust`） | 实例化 additive billboard 210 个，两相（飞行期 `dustTrailShare 0.45` 沿路径螺旋飘散 / 冰爆期 0.55 从落点向外扩散）；六角雪花射线 + 四角星芒两种形状（每实例 `seed.w` 分流）；闪烁相位；屏幕尺寸硬钳 |
| 地面霜封星盘 | `frost:seal` | `GROUND_FROST_*` PART 1（`impactGroundFrostSeal`） | 轮廓贴合 12 边形盘（`buildGroundSealGeometry`，少 17~28% 空白角 overdraw），贴地平铺在落点下方地面（`groundSealLift 0.03` 防共面）；6/12 角星芒冰域展开 + 外缘青蓝光晕 + 6 向主/次裂纹 + 3 道应力环 + 星盘符文（四同心轨 / 刻度 / 六边 / 星芒 / 罗盘轴与倒钩 / 星节点）+ 两道扩散冲击波 + 冻结前沿闪光 + 白核心；末段 30% 淡出。**代价**：上游 512² 程序化 `DataTexture`（三 Voronoi LUT）→ 本仓改用 TSL `perlin` 高度/晶面/裂纹噪声 + 高亮 `colorAccent` 紫色点缀（零贴图） |

**连带改动（必须一起改，否则单槽前提被破）**：
- `burstLifeSeconds` 0.8 → **1.5**（地面星盘要完整展开 + 淡出；视觉总时长 24/60 + 1.5 = **1.9s < cooldown 2.0s**，
  单槽关系式仍成立，`test-frost-dart.js` / `test-frost-dart-render.js` 原关系式断言不改即通过）；
- `frostDartGroundY(world, at, maxDrop=12)`（`player/weapons/frost-dart.js`，three-free）：从落点向下扫到
  第一个非空气非水方块，返回其顶面 y，**扫不到返回 null**（高空/空气命中不画悬空星盘，碎冰/尘埃的地面钳制
  下放到 -1e6 自然下落）；`frostDartSweep` 返回值新增 `groundY`，`_fireFrostDart` 的 effect 带 `groundY`；
- 渲染器 `fire(p, nowMs)` 接 `p.groundY`（缺省 null ⇒ 不画星盘）；`meshes` 从 4 个增到 **7 个**
  （`tests/frost-dart.spec.mjs` 判据 5/8 的「mesh 数恒定 4」同步更新为 7）；
- 新增几何导出：`buildIceShardGeometry` / `buildDustGeometry` / `buildGroundSealGeometry`（`frost-dart-geometry.js`）；
- 新材质 pass：`makeShardPass` / `makeDustPass` / `makeSealPass`（`frost-dart-material.js`）与
  uniform `uFireAt / uFlightDur / uLength / uTarget / uGroundY`。

**验证（二轮）**：
- `npm run check` exit 0（0 error，651 warnings = 既有基线）；
- Node 最小集 3 文件 **100 例**（新增：碎冰实例化几何 2 例、尘埃几何 1 例、星盘几何 1 例、地面扫描 2 例、
  无地面不画星盘 1 例）；
- `tests/frost-dart.spec.mjs` **9/9**（两轮各跑，判据 6 另单跑 3 次全过；判据 6 有一次首跑噪声底偶发超阈，
  重跑即过，属环境噪声非本改动引入）；
- 一次性探针（已删）：落点 7 格外地面（1280×720）实测 —— 飞行中 diff **70959 px / blue 7225**；
  命中 0.25s 后 diff **624131 px / blue 31413**；逐层隔离（隐藏单层再截）`seal` / `shard` / `dust` /
  `spire` / `flash` 均有真实像素贡献；TSL/GPU 报错 **0**；结束后 7 mesh 全隐藏回 idle、draw call 回基线。
