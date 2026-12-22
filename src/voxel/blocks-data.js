// src/voxel/blocks-data.js — 126 方块声明数据
// 来源：mc-lite src/constants/BlockData.js（BLOCK_DATA，124 键）+
//       src/core/LightSourceManager.js（LIGHT_CONFIGS，4 个发光方块 → emissive: 15）
// 转换日期：2026-08-19。转换规则见 docs/superpowers/plans/2026-08-19-m0-engine-skeleton.md Task 5：
//   isSolid → solid；isTransparent && !isRendered → cullMode 'none'；
//   geometryType ∈ {flower,vine,lilypad,cactus} 或名字含 leaves → 'cutout'（8 个树叶族，
//   其中 sky_leaves 已于天空树 Epic 改回 'opaque' —— mc-lite 材质无 alphaTest，见该行注释）；
//   其余 isTransparent → 'transparent'；其余 → 'opaque'。
//   orientationEnabled → orientationModes 4/0；geometryType → geometry 原样保留。
// 阴影勘误（§4.4.4）：`shadowCast:false` 对齐 mc-lite `BlockData.isShadowEnabled:false`
// （实测解析其 124 键：102 项投影 / 20 项不投影）。mc-lite 那 20 项里 air/collider/water/
// swamp_water/realistic_trunk_collider 在 mc-heavy 走 cullMode 'none'/'transparent'（通道级
// 已排除投影），bed_alias_block/mine_cart 不是方块 → **只需给落在 opaque/cutout 通道的 13 项
// 声明本字段**。消费方：registry.shadowCastTable → mesher 写 packed bit14 → materials.js
// 的 `maskShadowNode` 在阴影 pass 逐片元 discard（主 pass 不受影响）。
// M2 勘误（cullMode 语义）：cullMode 是渲染通道选择，须对齐 mc-lite 的**材质**透明度
// （MaterialManager 注册），而非 BlockData.isTransparent（面剔除语义）。12 个不透明材质
// 方块（4 台阶 + 3 栏杆 + 2 柱子 + chest + azalea_flowers + hanging_lamp）由
// 'transparent' 改 'cutout'——blended 通道 depthWrite=false 致 L 形台阶凹角透视穿帮。
// 剔除语义由 opaqueTable 独立承担（这些方块仍不剔除邻居面）。详见设计文档 §4.1 勘误。
// v1.96 勘误：`cloud` 由 `solid:false` 改 `solid:true`（云不可穿越）——与 mc-lite 的
// `isSolid:false` 相反，**有意偏离**，理由与六个消费方见下面 cloud 行注释。
// 注意：air 必须是第一个元素（ID 0）。faces 纹理映射在 faces-data.js（对齐 MaterialManager）。

export const BLOCKS = [
  {"name":"air","solid":false,"cullMode":"none","orientationModes":4,"geometry":"box"},
  {"name":"collider","solid":true,"cullMode":"none","orientationModes":4,"geometry":"box"},
  {"name":"water","solid":false,"cullMode":"transparent","orientationModes":4,"geometry":"box"},
  {"name":"swamp_water","solid":false,"cullMode":"transparent","orientationModes":4,"geometry":"box"},
  // M2-7 通道勘误（§4.1 口径）：mc-lite 云材质 mkMat('#FFFFFF',1) opacity=1 不透明；
  // 原 'transparent' 通道 depthWrite=false 使云块侧面混叠成方格缝。opaqueTable 仍 0（不遮光）。
  //
  // v1.96：**cloud 改 solid:true（用户裁定：云不可穿越）**。此前 `isSolid:false` 是有意偏离
  // mc-lite（M2-7 只给了「向下可站立」），但实玩上「能穿过云」是被否掉的体验。
  // `solid` 是 registry 的单一权威表 → 六个消费方**零代码改动**跟着变：
  //   ① 玩家物理 `_collides`（水平撞云墙 / 向上撞云底 / step-up）
  //   ② 丧尸物理与站立判据（`zombie-system.js`）
  //   ③ 炮塔 LOS + 弹丸阻挡（`isProjectileOccluding = solid && opaque`，云两项都是 1）
  //   ④ 矿车「前方实心不能穿」与「玩家头顶净空」
  //   ⑤ 雨滴地面截停（`rain.js`）⑥ 放置兜底遮挡 / 结构 ground-support 探地
  // ⚠️ **`supportsPlayer:true` 保留**：它与 `solid` 是**叠加**关系而非替代 —— 可站立语义
  // 原样不动（`isSolid` 先命中，该表成为冗余但无害的第二道门）。删掉它会改动「向下碰撞」
  // 的分支组合，属无收益的行为变更。`opaque` / `shadowCast` 两项也**未动**。
  {"name":"cloud","solid":true,"supportsPlayer":true,"cullMode":"opaque","orientationModes":4,"geometry":"box","shadowCast":false},
  {"name":"glass_block","solid":true,"cullMode":"transparent","orientationModes":4,"geometry":"box"},
  {"name":"glass_blink","solid":true,"cullMode":"transparent","orientationModes":4,"geometry":"box"},
  // ---- 树叶类：全部 `cutout` 通道 + `opaque:true`（2026-10-23 用户裁定，对齐巨树叶）----
  // `cutout` = 拿到 alphaTest 0.3（镂空生效）；`opaque:true` = opaqueTable 1（叶-叶共享面互剔）。
  // 实测单棵普通树（树干 + 5³ 叶团）总顶点 3068 → **664（−78.4%）**。
  // ⚠️ `opaqueTable=1` 的其余三项后果是**用户明确接受的有意变更**：
  //   ① AO 遮挡（树叶让邻居方块变暗）② blocklight 阻断（火把光透不过树冠）
  //   ③ 炮塔 LOS / 弹丸阻挡 —— **这项改变了玩法**：树叶现在会挡住炮塔视线、弹丸被树叶拦截
  //      （mc-lite 口径是「实心且不透明」，树叶可穿透）。巨树叶自 Epic 起已是这个语义。
  //   四个消费方共用 opaqueTable，故无需改任何消费者代码。
  // ⚠️ **v1.70 新增反方向规则**（mesher 面剔除）：镂空体（本组）不再能当邻居面剔除的遮挡依据——
  //   `hollowOccluderTable` 由 cutout + opaqueTable=1 派生，命中时**不剔**邻居方块朝向它的那一面
  //   （否则玩家透过叶孔看穿背后的空气）。代价 = 每条「实心↔树叶」接触面 +1 面。
  //   叶-叶共享面不受影响（双方都是镂空体，走 cullMode/SAME_TYPE_CULL 分支）。
  {"name":"leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  {"name":"birch_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"wood","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"dark_oak","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"sky_wood","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"azalea_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"azalea_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  {"name":"azalea_flowers","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  {"name":"yellow_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  // 通道勘误（方案 C，spec §2.6）：mc-lite 材质是 mkMat('#FF69B4', 0.9) =
  // transparent+opacity，**无 alphaTest** → 不是镂空。原 'cutout' 是 M2-7 按
  // 「名字含 leaves」归类的偏差；cutout 通道 alphaTest=0.3 且无 transparent →
  // 贴图 alpha 0.902 全保留不混合，实际渲染本就是**不透明纯粉**（atlas 实测印证）。
  // 改 opaque 后叶-叶相邻面开始互剔（mesher.js:464 判据 opaqueTable[neighbor]===1），
  // 面数 735,576→700,064；连带效应（AO 遮挡 / blocklight 阻断 / 炮塔 LOS 阻挡）
  // 见 spec §2.6.3，均为有意偏离 mc-lite。
  {"name":"sky_leaves","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"realistic_yellow_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  {"name":"flower","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"short_grass","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"allium","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"azure_bluet","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"dead_bush","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"oxeye_daisy","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"red_mushroom","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"vine","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"vine","shadowCast":false},
  {"name":"lilypad","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"lilypad","shadowCast":false},
  {"name":"cactus","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"cactus"},
  {"name":"handrail","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"handrail"},
  {"name":"handrailA","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"handrailA"},
  {"name":"handrailB","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"handrailB"},
  {"name":"vertical_pillar","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"vertical_pillar"},
  {"name":"horizontal_pillar","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"horizontal_pillar"},
  // 剔除语义勘误（2026-09-30）：显式 `opaque:false` → opaqueTable=0（不剔除邻居面），
  // cullMode 仍 'opaque'（留在 opaque 通道，材质不透明 mkMat('#7f5b37') 无 alphaTest）。
  //
  // **根因是转换规则漏网**：registry 按 `cullMode === 'opaque'` 推 opaqueTable，而
  // cullMode 是**渲染通道**语义、opaqueTable 是**面剔除**语义（两套口径，见文件头 M2 勘误）。
  // 实测本仓库**全部非 box 几何的方块 opaqueTable 都是 0**（flower/vine/台阶/柱子/吊灯…
  // 因为它们 cullMode 都是 cutout）—— 唯二的例外是 chimney 与 bed_head/bed_tail：
  // 它们因材质不透明被归进 opaque 通道，连带被误判成「占满整格、可剔除邻居面」。
  //
  // 后果（用户报告）：mesher 剔掉烟囱下方屋顶块的顶面 → 「烟囱底部接触的方块面是透明的」。
  // 几何上 chimney 是 r=0.15 的细圆柱（`prismQuads`，y∈[-0.5,1.5]），本就不占满整格，
  // 拿它当遮挡体去剔邻居面在任何口径下都错。mc-lite 侧是实例级渲染
  // （`CylinderGeometry(0.15,0.15,2,8)`，ChunkConsolidation.js:98），根本没有面剔除这一步。
  //
  // 修法 = cloud 同款手法（cullMode 与 opaque 解耦）。连带效应：不再遮挡 AO /
  // 不阻断 blocklight（lighting.js 读 opaqueTable）/ 不挡炮塔 LOS（turret-system.js:31）——
  // 细圆柱本来就不该完全遮光挡视线，这三项都是修正而非回退。
  // ⚠️ bed_head/bed_tail（half_block）是同类漏网，但已从背包移除、实际不会被放置，暂不修。
  {"name":"chimney","solid":true,"opaque":false,"cullMode":"opaque","orientationModes":0,"geometry":"chimney"},
  {"name":"swamp_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  {"name":"snow_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":4,"geometry":"box"},
  {"name":"calcite","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"end_stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"iron","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"diamond","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"obsidian","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"moss","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chest","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"box"},
  {"name":"realistic_trunk_collider","solid":true,"cullMode":"none","orientationModes":4,"geometry":"box"},
  {"name":"playground_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box","indestructible":true,"shadowCast":false},
  {"name":"playground_center_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box","indestructible":true,"shadowCast":false},
  {"name":"sand","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 巨型金字塔（Giant Pyramid Epic）：沙子系台阶/半砖。**几何零新增** —— 复用既有
  // `planks_step`（L 形 2 箱体）/ `half_block`（1 箱体）模板，形状与 UV 的唯一权威仍在 mesher.js。
  // ⚠️ 必须**显式** `opaque:false`：cutout 通道的默认推导已是 0，但 AGENTS.md 要求非 box 几何
  // 显式声明 —— 否则将来有人把 cullMode 改成 opaque 就会静默误推 opaqueTable=1
  // → mesher 剔掉邻居方块朝向台阶的那一面 → 塔身出现洞。
  // ⚠️ 两者都进背包（玩家挖下来能拿起），故改贴图或几何后须跑 `npm run icons`。
  {"name":"sand_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"planks_step"},
  {"name":"sand_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  // 倒置半砖（中世纪船 Epic）：1×0.5×1 顶贴块顶，几何 half_block_updown 在 mesher.js。
  // 承载 Minecraft slab[type=top] / trapdoor[half=top]。同 sand_slab 口径：显式 opaque:false、进背包。
  {"name":"half_block_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block_updown"},
  {"name":"stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"stone_diorite","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"mossy_stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"cobblestone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"planks_step","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"planks_step"},
  // 倒置木台阶（中世纪船 Epic）：`planks_step` 的精确上下颠倒，几何在 mesher.js。
  // ⚠️ 非 box 几何必须显式 `opaque:false`（同 sand_step 注释），否则将来 cullMode 被改成
  // opaque 会静默误推 opaqueTable=1 → mesher 剔邻居面。进背包，改贴图/几何后须 `npm run icons`。
  {"name":"planks_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"planks_step_updown"},
  {"name":"cobblestone_step","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"cobblestone_step_updown","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"stone_diorite_step","solid":true,"cullMode":"cutout","orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"white_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"oak_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"gold_ore","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"marble","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"dirt","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"snow","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"snow_grass","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"ice","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"grass","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 浅水高台（v2.11）：深/浅两种草方块，**六面同一张贴图**（用户 2026-11-01 要求）。
  // 声明与 `grass` / `snow_grass` 完全同档（solid + opaque + box）——
  // 不新增非 box 几何，故不触发「非 box 必须显式 opaque:false」那条约束。
  // 贴图 = procedural/dark_grass、procedural/light_grass（`npm run grasstextures` 烘焙）。
  {"name":"dark_grass","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"light_grass","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"dark_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"blue_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"green_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"hay_bale","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"swamp_grass","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"bookbox","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"gold_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"emerald","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"amethyst","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"iron_ore","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"debris","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"tnt","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"turret_alias_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"zombie_nest_alias_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"deepslate","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"deepslate_diamond_ore","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"polished_deepslate","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"glowstone","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":0,"geometry":"box"},
  {"name":"ochre_froglight","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":0,"geometry":"box"},
  {"name":"oxidized_cut_copper","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"weathered_cut_copper","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"lava","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":0,"geometry":"box"},
  {"name":"block_of_quartz","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"quartz_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"brain_coral_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"block_of_amber","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"floatato","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"clay","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"end_stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"smooth_stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"smooth_stone_1","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"tuff_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"snow_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"light_gray_cloth","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"pink_wool","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"nether_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"nether_bricks_1","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"nether_gold_ore","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"netherrack","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"polished_blackstone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"oak_planks_1","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"acacia_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"bedrock","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box","indestructible":true},
  {"name":"polished_diorite","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"polished_granite","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"piston","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"piston_head","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"mud_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"orange_shulker_box","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"bed_head","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"half_block"},
  {"name":"bed_tail","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"half_block"},
  {"name":"bed_alias_block","solid":false,"cullMode":"none","orientationModes":0,"geometry":"box"},
  // 轨道（2026-12-04）：**零厚度水平片贴方块顶面**，不是整格实心沙地。
  // ☠️ 四项声明缺一不可（每条都有本仓实测出处）：
  //   · solid:false —— 原版 rail 无碰撞；车站的是**下面那格支撑方块**的顶面
  //     ⇒ 车与轨道薄片**同格**（旧口径是车在轨道上方一格）。
  //   · opaque:false —— 非 box 几何必须显式声明，否则面剔除/AO/blocklight/LOS 四项后果。
  //   · cullMode:'cutout' —— 原版 rail.png 实测 112/256 全透明、corner 148/256
  //     ⇒ opaque 通道 alphaTest=0 会让镂空变实心块。
  //   · orientationModes:0 —— 形态由 meta 的 shape 位表达（rail-shape.js）；
  //     设 4 会让放置期写低 2 位 ⇒ 与 shape 位打架（栅欄同一条坑）。
  // ☠️ **只做 6 档（2 直 + 4 转角），不做原版那 4 个坡道档**：实测现有矿车全部位移
  //   都是 `[newX, state.position[1], newZ]`，y 从不改变 ⇒ 矿车本来就不会上下坡（用户裁定）。
  {"name":"sand_train_track","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"rail","shadowCast":false},
  {"name":"sand_train_track_corner","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"rail_corner","shadowCast":false},
  {"name":"mine_cart","solid":false,"cullMode":"none","orientationModes":0,"geometry":"box"},
  {"name":"hanging_lamp","solid":false,"cullMode":"cutout","emissive":15,"orientationModes":0,"geometry":"hanging_lamp","shadowCast":false},
  // M2-7 空岛岛体（mc-lite Island.js：sky_stone 岛身 + sky_grass 顶层）
  {"name":"sky_stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"sky_grass","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // ---- 巨树景观（Giant Trees Epic）----
  // 全部 geometry:"box"、orientationModes:0 —— 无新几何模板（mesher 零改动）。
  // ⚠️ 树叶口径（2026-10-23 修订）：**cullMode:"cutout" + 显式 "opaque":true**。
  //    · 为什么是 cutout：opaque 通道的材质 alphaTest=0（materials.js 只有 cutout 挂 alphaTest 0.3）
  //      → 贴图的镂空 alpha 被完全忽略，树叶渲染成完全不透光的实心块（用户实玩反馈）。
  //    · 为什么还要 opaque:true：cutout 通道本身配 opaqueTable=0（看 leaves 方块），见下。
  //    两者是**两套口径**：cullMode 选渲染通道（决定 alphaTest / 镂空），
  //    opaque 决定 opaqueTable（面剔除/AO/blocklight/炮塔 LOS）。**必须同时写，缺一不可**。
  // ⚠️ opaqueTable 必须为 1（即不得写 opaque:false）：mesher.js 判据 opaqueTable[neighbor]===1
  //    决定叶-叶共享面互剔。实测同一片 8³ 叶团（18³ halo，真实 atlas）的总顶点：
  //      opaque + opaqueTable=1         → 1584
  //      cutout + opaqueTable=1（本行）  → 1584（**零增长**，只是分布从 opaque 转到 cutout）
  //      cutout + opaqueTable=0         → 12316（**×7.78**，密林视域会撞破 cutout 容量）
  // ⚠️ 树叶**投影**（不写 shadowCast:false）：cutout 通道 castShadow=true；与既有 leaves 同口径；
  //    `[阴影投射]` 门禁的 13 项清单也要求 leaves 仍须投影。
  // ⚠️ palette[0] 恒为树干（tools/giant-trees-fingerprint.mjs 的 FAMILY_PALETTES）。
  {"name":"giant_oak_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"giant_mangrove_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"giant_oak_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"giant_birch_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"giant_spruce_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"giant_cherry_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"giant_palm_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"giant_banyan_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  // ---- 废弃堡垒（Ruined Citadel Epic，2026-11-10）----
  // 照 Cataclysm mod 自带 16×16 贴图烘焙的方块（贴图在 assets/textures/，`npm run atlas` 入图）。
  // 9 个整块/柱（geometry:box、orientationModes:0）+ 4 个台阶 + 2 个半砖。
  // ⚠️ end_stone_pillar 是**完整正六面体**（cube_column：顶/底 _top + 四侧 side），不是细柱；
  //    面序 0:+X 1:-X 2:+Y 3:-Y 4:+Z 5:-Z，六面数组见 faces-data.js。
  // ⚠️ 台阶/半砖几何**零新增**：复用既有 cobblestone_step / cobblestone_step_updown / half_block
  //    模板（形状与 UV 唯一权威仍在 mesher.js）；非 box 几何必须显式 opaque:false（同 sand_step 口径）。
  // ⚠️ 全部进背包（物品集合派生自 registry − 排除集合，自动进入；改贴图/几何后须 `npm run icons`）。
  {"name":"obsidian_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"end_stone_pillar","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_end_stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"polished_end_stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_purpur_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chorus_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_obsidian_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"void_stone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"void_infused_end_stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"obsidian_brick_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"obsidian_brick_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"end_stone_brick_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"end_stone_brick_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"obsidian_brick_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"end_stone_brick_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  // 矮草丛（v3.12，用户 2026-11-17：「样子类似 short_grass，只是稍微比 short_grass 更大一些」）。
  // 逐项与 short_grass 同口径（非实心 / cutout / 4 向朝向 / 不投影），只有 geometry 指向
  // 自己的稍大模板。`opaque` 不写 ⇒ opaqueTable=0（不遮光、不剔邻居面、不挡炮塔 LOS）。
  //
  // ⚠️ **必须追加在数组末尾，不能插在 short_grass 旁边**（final review 实测）：
  // 方块 id = 本数组下标，而 **IndexedDB 的 edits 存的是数字 id**
  // （`persistence.js` 的 `{index,id,meta}`）。插在中间会把它之后所有方块的 id 整体 +1
  // ⇒ **旧存档里的方块被静默重新解释成别的方块**（插在下标 20 时影响 134 个方块）。
  // 历次 Epic（巨树/金字塔/废弃堡垒 15 个）均追加在末尾，此处沿用同一口径。
  {"name":"bush_grass","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"bush_grass","shadowCast":false},
  // ---- 原版石砖三变体 + 紫珀方块（v3.19，2026-11-19）----
  // 用户：「除了台阶方块之外，其他的方块都用原版里提供的方块重新烘焙出来，并加到背包里」
  // + 「末日地堡里的 deepslate 方块都替换成紫色方块 Purpur Block……六个面都用这个图」。
  //
  // 四项与 `stone` 逐项同口径（solid + opaque + box + orientationModes:0）——
  // **零新增几何、零 mesher 改动**，只是四张新贴图（`npm run stonebricks` 烘焙）。
  // ⚠️ 必须追加在数组末尾（同 bush_grass 行的理由：id = 下标，旧存档存数字 id）。
  // ⚠️ 全部进背包（物品集合派生自 registry − 排除集合，自动进入；改贴图后须 `npm run icons`）。
  //
  // 前三项替掉丛林要塞石砖族的三个替身（mossy_stone / cobblestone / tuff_bricks）；
  // purpur_block 替掉废弃堡垒紫珀族的 deepslate（4210 格）。
  // ⚠️ **其他结构的 deepslate / mossy_stone / cobblestone / tuff_bricks 一律不动**
  //    （用户只点名这两个结构；高台/拱洞/大竞技场那批是另一套语义）。
  {"name":"mossy_stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"cracked_stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_stone_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"purpur_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},

  // ==========================================================================
  // native_ 原版方块 20 项（批次一，2026-11-29）—— **末尾追加，不得插中间**
  //
  // 上游：~/ttt/mc/Minecraft-by-fable-5（MineJS，MIT）。贴图由 `npm run nativeblocks`
  // 从上游的程序化绘制语义烘成 PNG（38 张 16×16）。
  //
  // ⚠️ **用户裁定：只做方块本体 + 进背包**。熔炉/工作台/耕地是**装饰方块**：
  //   小麦不生长、熔炉不能熔炼、工作台不能合成。不要凭直觉「补齐」这些玩法。
  // ⚠️ **树叶复用既有 13 种**（用户 2026-11-29 明确例外）：原 22 项去掉
  //   leaves_birch / leaves_spruce，只新增树干与木板。原始理由：cutout 内存余量只 6.17 MiB，
  //   一次离散 ×1.5 扩容会跳到 225.31 MiB 直接破 200 MiB 门。
  //   ⚠️ **v3.89 容量 ×3（2026-12-11）后余量 18.50 MiB、扩容到 675.92 MiB 仍破 600 MiB 门** ——
  //   该取舍保持不变（复用树叶 = 不新增贴图/几何，与容量无关）。
  // ⚠️ **非 box 几何必须显式 `opaque:false`**（否则被误判占满整格去剔邻居面 ——
  //   chimney 踩过这个坑，见本文件上方 chimney 行的长注释）。
  // ⚠️ **火把/梯子的 meta 语义**（批次二的支撑检查与放置接线消费它）：
  //   torch：meta 0 = 立在地上，1..4 = 贴墙，方向表 [[1,0],[-1,0],[0,1],[0,-1]]
  //   ladder：meta &3 索引同一张表（0..3，无「地上」档）
  //   两者 `orientationModes:0` —— 不由玩家朝向派生，而由命中面法线定。
  {"name":"native_torch","solid":false,"opaque":false,"cullMode":"cutout","emissive":14,"orientationModes":0,"geometry":"torch","shadowCast":false},
  // ⚠️ **geometry 是 `ladder` 不是 `vine`**（用户 2026-11-29：「实现成类似枯草方块」）：
  //   vine 是居中交叉双片（像草），ladder 是距墙 1/16 的单片。支撑规则 'wall' 本就对。
  // ⚠️ **`solid:false` 保持不变**：梯子本就该非实心（玩家要能站进去）——
  //   用户抱怨的是「几何形状像草」，不是 solid 标志位。上游也是 solid:false + climb:true。
  // ⚠️ **`climb:true`**：物理侧的唯一攀爬权威（registry 派生 climbTable）。
  //   既有 `vine` 本轮**不动**（用户裁定只做梯子）。
  {"name":"native_ladder","solid":false,"opaque":false,"climb":true,"cullMode":"cutout","orientationModes":0,"geometry":"ladder","shadowCast":false},
  {"name":"native_furnace","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"native_furnace_lit","solid":true,"cullMode":"opaque","emissive":13,"orientationModes":4,"geometry":"box"},
  {"name":"native_crafting_table","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"native_farmland","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"native_wheat","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_sapling_oak","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_sapling_birch","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_sapling_spruce","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_gravel","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"native_sandstone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"native_pumpkin","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"native_jack_o_lantern","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":4,"geometry":"box"},
  {"name":"native_coal_ore","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 薄雪层：1/8 高。走 **opaque 通道 + opaque:false**（照 chimney 手法解耦）——
  // 它不透明但只占 1/8 格，不得当邻居面剔除的遮挡依据，也不应吃 cutout 预算。
  {"name":"native_snow_layer","solid":true,"supportsPlayer":true,"opaque":false,"cullMode":"opaque","orientationModes":0,"geometry":"snow_layer"},
  {"name":"native_brown_mushroom","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_log_spruce","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"native_planks_spruce","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"native_planks_birch","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // ---- 针叶林云杉变体叶色 3 档（2026-11-29，末尾追加）----
  //
  // 用户：「针叶林里的树叶的颜色也稍微有个变化，别颜色千篇一律，
  //   只要不是粉红色和杜鹃花树叶即可」。
  // ⚠️ 这**推翻了同日早前的「树叶全复用既有 13 种」裁定**（那条只对桦木仍生效）。
  // ⚠️ 三张图由 `npm run gianttextures` 从既有 `leaves_original.png` 重着色，
  //   **alpha 与既有云杉叶逐字节相同**（同 holeRatio 0.15）⇒ 镂空形状不变、不新增美术资源。
  // ⚠️ 口径照既有树叶：**cutout 通道 + opaque:true 两者必须同时写**
  //   （cullMode 选渲染通道决定 alphaTest；opaque 决定 opaqueTable 的面剔除/AO/blocklight/炮塔 LOS）。
  //   只写 cutout 而漏 opaque:true 会让面数 ×7.78 撞破容量（见上方 leaves 行实测）。
  // ⚠️ 不写 shadowCast:false：与既有树叶同口径，cutout 通道仍投影。
  {"name":"native_leaves_spruce_deep","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"native_leaves_spruce_warm","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  {"name":"native_leaves_spruce_pale","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  // ---- 飞地植被三件套（2026-12-02，末尾追加）----
  //
  // 原版 placed_feature 引用但本仓缺的三种地表植物（蕨 / 虞美人 / 蒲公英）。
  // 贴图由 `npm run grasstextures` 从 minecraft-assets-1 的 vanilla 16×16 源图转来：
  // fern 是灰度图走 GRASS_TINT（与 short_grass 同一套），另两张本身彩色走 copy。
  // ⚠️ **三项都走 cutout + `opaque:false`**（照既有 flower/short_grass 口径）：
  //   它们是 cross 双片几何，不占满整格 ⇒ 不得当邻居面剔除的遮挡依据。
  //   漏写 opaque:false 不会报错（cullMode=cutout 时 registry 本就推 opaqueTable=0），
  //   但显式写出来是为了与 native_torch/native_wheat 那批同口径、可读。
  // ⚠️ **shadowCast:false**：与既有单格植物同口径（草花不投影）。
  {"name":"native_fern","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_poppy","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  {"name":"native_dandelion","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"flower","shadowCast":false},
  // Wilden Den（Ars Nouveau，2026-12-02）塔身三材 —— spec §3.4。
  // ☠️ **orientationModes:0 是刻意的**：上游 stripped_green_archwood_log 有 axis=x/y/z
  //   三向（565 格中 55.6% 水平），但本仓 `rotateOffset` 只绕 Y 转，4 朝向永远转不出 Y 轴；
  //   而 box 是**立方**，任何 axis 下观感相同 ⇒ 端面差异靠 faces-data 六面贴图表达，
  //   不是几何旋转。不要为它新增 orientationModes>4（本仓当前零个这样的方块）。
  // ☠️ **cullMode 必须 opaque**：cutout 会白吃该通道容量（实测只剩 1,357,400 顶点）。
  {"name":"mud","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"coarse_dirt","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"stripped_green_archwood_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 神秘祭坛（MineColonies mysticalsite2，2026-12-02）的深色橡木栅栏 —— spec §4.1/§4.2。
  // 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
  // ☠️ **orientationModes 必须 0**：形态由 meta 的 bit2~5 连接掩码表达（FENCE_CONN），
  //   设 4 会让放置期写低 2 位 ⇒ 与掩码两套口径打架。
  // ☠️ **非 box 几何必须显式 opaque:false**（否则面剔除/AO/blocklight/LOS 四项后果）。
  {"name":"dark_oak_fence","solid":true,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"fence"},
  // 树篱迷宫（MineColonies hedgemaze，2026-12-03）的台阶与栅栏 —— spec §3.5。
  // 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
  // ☠️ **零新几何、零新贴图**：台阶复用 cobblestone_step 模板（照 end_stone_brick_step），
  //   栅栏复用 fence 模板（照 dark_oak_fence）；贴图分别指既有 Stone_Bricks / Acacia_Planks。
  // ☠️ **非 box 几何必须显式 opaque:false**（否则面剔除/AO/blocklight/炮塔 LOS 四项后果）。
  // ☠️ **栅栏 orientationModes 必须 0**：形态由 meta 的 bit2~5 连接掩码表达（FENCE_CONN），
  //   设 4 会让放置期写低 2 位 ⇒ 与掩码两套口径打架。
  {"name":"stone_brick_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"acacia_fence","solid":true,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"fence"},
  // 烟花方块（2026-12-06 用户）：默认关闭态，徒手单击切换（2026-12-10 起，原 ctrl+左键）；被 TNT 炸到则开启。
  // ☠️ **必须末尾追加**：id = 注册顺序，插中间会让后面所有方块 id 前移
  //   ⇒ `fingerprintOfPrefix` 判据不成立 ⇒ 旧存档玩家建造被清空。
  // ☠️ **`orientationModes` 必须 0**：烟花开关态存在 meta 的高位（见 `voxel/firework-state.js`），
  //   开 4 会让放置期往低 2 位写朝向 ⇒ 与状态位两套口径打架（与 acacia_fence 同一条教训）。
  {"name":"firework_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // ---- 石砖角楼（MineColonies cornerguard，2026-12-07）----
  // 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)；贴图取 PrismarineJS/minecraft-assets 1.20.2。
  //
  // ☠️ **全部必须末尾追加**：id = 注册顺序，插中间会让后面所有方块 id 前移
  //   ⇒ `fingerprintOfPrefix` 判据不成立 ⇒ 旧存档玩家建造被清空（与 firework_block 同一条）。
  //
  // ☠️ **非 box 几何必须显式 opaque:false**（否则面剔除/AO/blocklight/炮塔 LOS 四项后果）。
  // ☠️ **连接掩码族 orientationModes 必须 0**：形态由 meta 的 bit2~5 表达（FENCE_CONN），
  //   设 4 会让放置期写低 2 位 ⇒ 与掩码两套口径打架（同 acacia_fence）。
  //
  // 倒置石砖台阶：cornerguard 的 175 格台阶里 **71 格（41%）是 `half=top`**，
  // 祭坛/迷宫的台阶实测全 `bottom` 所以从未暴露。几何复用既有 `cobblestone_step_updown`
  // （「上下颠倒 + 水平镜像」，与 planks_step_updown 刻意不同），贴图复用 `Stone_Bricks`
  // ⇒ **零新几何、零新贴图**。
  {"name":"stone_brick_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  // 石砖墙：30 格，9 种连接变体。几何 `wall`（中柱 8/16 + 臂 6/16 宽 14/16 高，
  // 照原版 `template_wall_post/_side` 实测）。贴图复用 `Stone_Bricks`（原版墙复用母材质）
  // ⇒ **零新贴图**。`cullMode:"opaque"` 但 `opaque:false` —— 非 box 几何不得参与面剔除。
  {"name":"stone_brick_wall","solid":true,"cullMode":"opaque","opaque":false,"orientationModes":0,"geometry":"wall"},
  // 铁栏杆：58 格，11 种连接变体。几何 `bars`（中柱 2/16 + 竖条 2/16 宽，照原版
  // `iron_bars_post/_side`），贴图 `iron_bars`（新入库）。
  {"name":"iron_bars","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"bars"},
  // 深色橡树叶：20 格。box 几何 + cutout 通道 + opaqueTable=1（叶-叶共享面互剔，
  // 与既有 14 个树叶族同口径）。贴图 `dark_oak_leaves`（新入库）。
  {"name":"dark_oak_leaves","solid":true,"cullMode":"cutout","opaque":true,"orientationModes":0,"geometry":"box"},
  // 海晶灯：4 格（y=1 地基里的隐藏灯）。box + emissive，贴图 `sea_lantern`（新入库）。
  {"name":"sea_lantern","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":0,"geometry":"box"},
  // ☠️ **灯笼（lantern）已按用户 2026-12-07 裁定删除**：
  //   它复用 `hanging_lamp` 几何，而那个模板的 `uvRegion` 是**按 64×64 的
  //   `procedural/hanging_lamp` 贴图布局算的常量**（绳 x[31,34) y[1,20) / 灯体 x[19,46) y[21,48)），
  //   套到 16×16 的原版 `lantern.png` 上实测：绳区 **x[8,8) 零宽**（退化成一个纹素）、
  //   灯体区 **7/42 不透明** ⇒ 渲染出来基本是空的（用户实看：「感觉没有皮肤的样子」）。
  //   根因 = **复用几何时 UV 分区不会自动跟着新贴图走**（几何与贴图分区是两套耦合常量）。
  //   源蓝图的 1 格 `minecraft:lantern` 改入烘焙 DROP（见 tools/corner-guard-fingerprint.mjs）。
  // 深色橡木门：4 格（2 扇 × 上下两半）。几何 `door`（3/16 厚板贴 -X 侧），
  // 贴图 `dark_oak_door_top/_bottom`（新入库）。
  // ⚠️ **单方块整门**（不分上下半、无开合）是有意偏离：本仓无方块状态机。
  {"name":"dark_oak_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  // ---- 恶地陶土 7 色（Badlands clay bands，2026-12-08）----
  // 来源：原版恶地崖壁是**陶土条带**（`SurfaceBuilder` 的 192 项 `clay_bands` 色表），
  //       本仓此前零个陶土方块 ⇒ 恶地高台只能拿 stone/cobblestone/stone_diorite 顶替，
  //       贴图均值实测 126/125/189 **全中性灰**（用户 2026-12-08：「大部分都是灰色的岩石方块」）。
  //       贴图取 PrismarineJS/minecraft-assets 1.20.2（`npm run badlandsterracotta`）。
  //
  // ☠️ **全部必须末尾追加**：id = 注册顺序，插中间会让后面所有方块 id 前移
  //   ⇒ `fingerprintOfPrefix` 判据不成立 ⇒ 旧存档玩家建造被清空（与 firework_block 同一条）。
  // ☠️ **全部 box + `cullMode:'opaque'`**：原版陶土是实心满块 ⇒ 必须参与面剔除 / AO / blocklight，
  //   而且**不吃紧张的 cutout 顶点预算**（恶地崖壁暴露面多，spec §5.4 明确要求全 opaque）。
  {"name":"terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"orange_terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"yellow_terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"brown_terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"red_terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"white_terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"light_gray_terracotta","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // ---- 末地城（End City，2026-12-16）----
  // 来源：用户提供的 `末地城.schem`（Sponge v3）。贴图取 PrismarineJS/minecraft-assets
  //       1.20.2（`npm run endcitytextures`）；台阶/半砖复用既有 `purpur_block` tile。
  //
  // ☠️ **全部必须末尾追加**：id = 注册顺序，插中间会让后面所有方块 id 前移
  //   ⇒ `fingerprintOfPrefix` 判据不成立 ⇒ 旧存档玩家建造被清空。
  // ☠️ **非 box 几何必须显式 opaque:false**（否则面剔除/AO/blocklight/炮塔 LOS 四项后果）。
  // ☠️ **连接掩码族 orientationModes 必须 0**：形态由 meta 的 bit2~5 表达。
  {"name":"purpur_pillar","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 台阶：源 1,152 格里 1,142 格是 `half=top` ⇒ 必须正/倒置两档（同角楼口径）。
  {"name":"purpur_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"purpur_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"purpur_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  // 紫色染色玻璃板：`pane` 几何（2/16 厚薄板 + 连接掩码），transparent 通道。
  {"name":"purple_stained_glass_pane","solid":true,"cullMode":"transparent","opaque":false,"orientationModes":0,"geometry":"pane"},
  {"name":"magenta_stained_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"magenta_wool","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 末地烛：细杆 + 底座（`end_rod` 几何），自发光 14。
  {"name":"end_rod","solid":true,"cullMode":"cutout","opaque":false,"emissive":14,"orientationModes":0,"geometry":"end_rod"},
  // 紫颂植物：细柱（复用 vertical_pillar 几何）；紫颂花：box。
  {"name":"chorus_plant","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"vertical_pillar"},
  {"name":"chorus_flower","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // ---- 宫殿（Palace，2026-12-16，方案 2）----
  // 来源：用户提供的 `宫殿.schem`（Sponge v3，MC 1.21.1）。贴图由 `npm run palacetextures`
  // 从 ~/jaylli/mc/minecraft-assets-1（1.21.1）入库。全部末尾追加，id 不前移。
  {"name":"black_concrete","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"black_wool","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"bookshelf","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"brown_wool","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"budding_amethyst","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"cherry_planks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_quartz_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"light_gray_stained_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"lime_wool","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"pearlescent_froglight","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":0,"geometry":"box"},
  {"name":"pink_concrete","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"pink_stained_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"quartz_pillar","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"smooth_quartz","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"stripped_cherry_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"tinted_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"verdant_froglight","solid":true,"cullMode":"opaque","emissive":15,"orientationModes":0,"geometry":"box"},
  {"name":"white_concrete","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"white_wool","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"birch_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"cherry_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"quartz_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"smooth_quartz_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"birch_slab_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block_updown"},
  {"name":"quartz_slab_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block_updown"},
  {"name":"smooth_quartz_slab_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block_updown"},
  {"name":"birch_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"cherry_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"quartz_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"smooth_quartz_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"spruce_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"cherry_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"quartz_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"smooth_quartz_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"spruce_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"brown_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"lime_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"pink_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"red_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"white_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"brick_wall","solid":true,"cullMode":"opaque","opaque":false,"orientationModes":0,"geometry":"wall"},
  {"name":"diorite_wall","solid":true,"cullMode":"opaque","opaque":false,"orientationModes":0,"geometry":"wall"},
  {"name":"birch_fence","solid":true,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"fence"},
  {"name":"cherry_fence","solid":true,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"fence"},
  {"name":"acacia_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  {"name":"birch_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  {"name":"iron_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  {"name":"jungle_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  {"name":"oak_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  {"name":"spruce_door","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"door"},
  {"name":"acacia_trapdoor","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"trapdoor"},
  {"name":"birch_trapdoor","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"trapdoor"},
  {"name":"cherry_trapdoor","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"trapdoor"},
  {"name":"iron_trapdoor","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"trapdoor"},
  {"name":"jungle_trapdoor","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"trapdoor"},
  {"name":"spruce_trapdoor","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"trapdoor"},
  {"name":"black_stained_glass_pane","solid":true,"cullMode":"transparent","opaque":false,"orientationModes":0,"geometry":"pane"},
  {"name":"glass_pane","solid":true,"cullMode":"transparent","opaque":false,"orientationModes":0,"geometry":"pane"},
  {"name":"pink_stained_glass_pane","solid":true,"cullMode":"transparent","opaque":false,"orientationModes":0,"geometry":"pane"},
  {"name":"white_stained_glass_pane","solid":true,"cullMode":"transparent","opaque":false,"orientationModes":0,"geometry":"pane"},
  {"name":"lantern","solid":false,"opaque":false,"cullMode":"cutout","emissive":15,"orientationModes":0,"geometry":"lantern","shadowCast":false},
  {"name":"chain","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"chain"},
  {"name":"amethyst_cluster","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"brain_coral_fan","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"bubble_coral_fan","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"dead_brain_coral_fan","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"fire_coral_fan","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"horn_coral_fan","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"sea_pickle","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"tube_coral","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"kelp","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"vine","shadowCast":false},
  {"name":"kelp_plant","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"vine","shadowCast":false},
  {"name":"seagrass","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"vine","shadowCast":false},
  {"name":"lilac","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"bush_grass","shadowCast":false},
  {"name":"peony","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"bush_grass","shadowCast":false},
  {"name":"rose_bush","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"bush_grass","shadowCast":false},
  {"name":"flower_pot","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"flower_pot"},
  {"name":"potted_azure_bluet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  {"name":"potted_bamboo","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  {"name":"potted_blue_orchid","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  {"name":"potted_cherry_sapling","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  {"name":"potted_flowering_azalea_bush","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  {"name":"potted_red_tulip","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  // ---- 开关与引线（2026-12-16）----
  // 来源：原版红石粉 / lever 素材（~/jaylli/mc/minecraft-assets-1/data/26.1/blocks，
  // `npm run powertextures` 烘成 4 张 16×16 贴图）。
  //
  // ☠️ **全部必须末尾追加**：id = 注册下标，插中间会让后面方块 id 前移 ⇒ 旧存档清空。
  // ☠️ **引线四项缺一不可**（同轨道）：
  //   · solid:false —— 零厚度水平片，玩家可穿过；
  //   · opaque:false —— 非 box 几何不得参与面剔除 / AO / blocklight / 炮塔 LOS；
  //   · cullMode:'cutout' —— alphaTest 0.3 让镂空贴图生效；
  //   · orientationModes:0 —— 连接掩码占 meta bit2~5（同 FENCE_CONN），开 4 会写低 2 位打架。
  // ☠️ **开 / 关用两个方块名**：mesher 按 blockName 查 faces-data 贴图（getFaceTile），
  //   不看 meta 位选贴图 ⇒ 只能换方块名。引线 on/off 与开关 on/off 各两名字。
  // ☠️ 引线 shadowCast:false（零厚度薄片投影是硬边，同轨道）。
  {"name":"power_wire","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"power_wire","shadowCast":false},
  {"name":"power_wire_on","solid":false,"opaque":false,"cullMode":"cutout","orientationModes":0,"geometry":"power_wire","shadowCast":false},
  // ☠️ 开关的 orientationModes 必须是 4：立体把手是有方向的（基准朝 +Z），
  //    开 4 才能让原位挖放写低 2 位 orient，把手跟着方块重放旋转（2026-12-19 用户要求）。
  //    底座是裸 box 没关系，orient 转的是整个模板（底座 + 把手）。
  {"name":"power_switch","solid":true,"opaque":false,"cullMode":"opaque","orientationModes":4,"geometry":"power_switch_off"},
  {"name":"power_switch_on","solid":true,"opaque":false,"cullMode":"opaque","orientationModes":4,"geometry":"power_switch_on"},

  // ---- 修仙山庄（Villa，2026-12-21）----
  // 来源：用户提供 `修仙山庄.schem`（Sponge v3，MC 1.20.2）。贴图由 `npm run xiuxiantextures`
  // 从 ~/jaylli/mc/minecraft-assets-1（1.21.1）入库。全部末尾追加，id 不前移。
  // ☠️ 非 box 几何必须显式 opaque:false；连接掩码族 orientationModes 必须 0。
  // box（整块/柱）
  {"name":"andesite","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"tuff","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"polished_andesite","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"deepslate_tiles","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"polished_blackstone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"moss_block","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"deepslate_bricks","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_polished_blackstone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"chiseled_deepslate","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"light_blue_stained_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"gray_stained_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"white_stained_glass","solid":true,"cullMode":"transparent","orientationModes":0,"geometry":"box"},
  {"name":"stripped_dark_oak_log","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"spruce_wood","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"mossy_cobblestone","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"bamboo","solid":false,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"vertical_pillar","shadowCast":false},
  {"name":"barrel","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"smoker","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"brewing_stand","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"box"},
  {"name":"lectern","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"cartography_table","solid":true,"cullMode":"opaque","orientationModes":4,"geometry":"box"},
  {"name":"target","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"decorated_pot","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  {"name":"water_cauldron","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
  // 花 / 草
  {"name":"fern","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"azalea","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"flowering_azalea","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  {"name":"blue_orchid","solid":false,"cullMode":"cutout","orientationModes":4,"geometry":"flower","shadowCast":false},
  // 盆栽
  {"name":"potted_fern","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"potted"},
  // 玻璃板
  {"name":"light_gray_stained_glass_pane","solid":true,"cullMode":"transparent","opaque":false,"orientationModes":0,"geometry":"pane"},
  // 台阶 / 半砖
  {"name":"deepslate_tile_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"deepslate_tile_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"polished_blackstone_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"polished_blackstone_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"dark_oak_step","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step"},
  {"name":"dark_oak_step_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":4,"geometry":"cobblestone_step_updown"},
  {"name":"deepslate_brick_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"deepslate_brick_slab_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block_updown"},
  {"name":"deepslate_tile_slab","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block"},
  {"name":"spruce_slab_updown","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"half_block_updown"},
  // 地毯 / 墙
  {"name":"gray_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"light_gray_carpet","solid":true,"cullMode":"cutout","opaque":false,"orientationModes":0,"geometry":"carpet"},
  {"name":"deepslate_brick_wall","solid":true,"cullMode":"opaque","opaque":false,"orientationModes":0,"geometry":"wall"},
  {"name":"deepslate_tile_wall","solid":true,"cullMode":"opaque","opaque":false,"orientationModes":0,"geometry":"wall"},
  // ---- 核弹（2026-12-22）----
  // ⚠️ **必须末尾追加**：插中间 / 删前面会让既有 id 前移 ⇒ 旧存档玩家建造被清空
  // （见 `docs/pitfalls.md` 末尾追加方块节）。
  // 用户要求「不要异形方块」⇒ `geometry:'box'` 整格实心；`orientationModes:0` 无朝向（同 tnt）。
  // 贴图由 `npm run nuketextures` 程序化绘制（`tools/nuke-textures.mjs`），六面里只有 +Y 是 `nuke_top`。
  {"name":"nuke","solid":true,"cullMode":"opaque","orientationModes":0,"geometry":"box"},
];
