// src/gen/structures/enclave-vegetation.js — 山地飞地植被（原版密度对齐）
//
// 上游：Epic-Terrain（MIT）**没有自己的植被** —— 它只改 4 个 biome JSON，
// `features[9]`（VEGETAL_DECORATION）里 23 项全是对 vanilla placed_feature 的引用，
// 自己写的 9 个 configured_feature 全是 lake / disk / delta_feature 水体类。
// 故本模块移植的是**原版 placement 语义**（count/chunk、random_patch 的偏移几何、
// would_survive 的可种植判据），而不是 ET 的某个文件。
//
// Worker 同构层（红线 8/10）：**无 DOM、无 three、不 fetch、不自建 Worker**。
//
// ## ☠️☠️ 为什么按「地表材质带」而不是按 biome 定档（本模块最重要的设计决定）
//
// 飞地内 `pointContext` 返回 `kind:'enclave'`，但 `nativeBiomeOf` 仍照常返回周边 biome
// —— 飞地只重写了高度与地表材质，没有重写 biome 场（那是 39 个消费方的入口，红线 2）。
// 实测（seed 12345，±250 步长 2）飞地内地表材质带与 biome **完全不相关**：
//
//   | 材质带      | 格数  | 主要 biome 组成 |
//   |------------|------|----------------|
//   | grass      | 37588 | FOREST 29% / PLAINS 25% / DESERT 17% / native_snowy 14% |
//   | stone      |  5892 | PLAINS 28% / DESERT 27% / FOREST 23% |
//   | snow_grass |  6460 | **DESERT 72%** / FOREST 9% |
//   | sand（海床）|  9350 | PLAINS 35% / FOREST 19% |
//
// ⇒ 照 biome 取植被档（`rollVegetation(wx,wz,nativeBiomeOf(...),seed)`）会产出：
//   · 雪顶上的**仙人掌 4621 格**、岩石上的仙人掌 1614 格；
//   · 海床上的树 8173 格、岩石上的树 3885 格。
// 全部违反原版 `would_survive`（树苗要求 grass/dirt/podzol/mycelium/moss，stone/sand 不行）。
// 这不是「数值没调好」，是**判据选错了轴**。故本模块只读材质带。
// ⚠️ 2026-12-20 用户裁定豁免一处：岩石带允许稀疏长树（`ENCLAVE_VEG_STONE_TREE_CHANCE`），
//    这是观感取舍不是原版语义 —— 其余各带仍严格按材质带。
//
// ## 密度口径（全部由原版 placement 推导，实测出处见各行）
//
// **树**：原版 `count` 是**每 chunk**棵数 ⇒ 逐格概率 = count / 256。
//   trees_snowy  = weighted_list[0:9, 1:1]  ⇒ 0.1 棵/chunk  ⇒ 0.0391%
//   trees_grove / trees_taiga / trees_birch_and_oak = [10:9, 11:1] ⇒ 10.1 ⇒ 3.945%
//   trees_plains = [0:19, 1:1]              ⇒ 0.05 棵/chunk ⇒ 0.0195%
//   trees_meadow = rarity_filter(100)       ⇒ 0.01 棵/chunk ⇒ 0.0039%
//
// **草花**：`random_patch` 的偏移是「两次 nextInt(spread+1) 之和 − spread」⇒ 三角分布，
// 命中目标格的概率 = [1/(xz+1)]² × [1/(ys+1)]。按真实 chunk 几何模拟 20000 chunk 实测：
//   patch_grass count10 tries32 xz7 y3 → **19.16%**（patch_grass_plain 的 above_noise 档）
//   patch_grass count5  tries32 xz7 y3 → **10.15%**（patch_grass_normal）
//   flower_default count1 tries64 xz7 y3 → **4.10%**
//   patch_dead_bush count1 tries32 xz7 y3 → **2.12%**
// ⚠️ **不能用 `tries × 单格概率` 的线性近似**：那样算出 46.5%（重叠未扣），偏 +143%。
// ⚠️ 也不能用「一个 patch 只占一格」的近似：那样算出 2.47%，偏 −76%。
// 两个错法都静默（密度断言若照错值写就会全绿）。
//
// ## ☠️ 低地树密度 1.5% 是**容量代偿**，不是原版值（有意偏离）
//
// ⚠️ **v3.89（2026-12-11）容量 ×3 后，「容量代偿」这个原始理由已不成立，但密度保持 1.5% 不变** ——
//   本轮是**纯性能改动，不动任何功能代码**（用户裁定）。下列历史数字按新容量重算，仅供将来参考：
//   cutout 通道容量 2,200,000 → **6,600,000** 顶点（`render-world.js` CAPACITY ×3），
//   三通道静态 193.83 → **581.50 MiB**，`m3-fullscene` 门 200 → **600 MiB**。
//   扩容仍是**离散 ×1.5 跳增** ⇒ cutout 一跳从 581.50 到 675.92 MiB，**仍破 600 MiB 门**
//   （门禁对「意外扩容」的判别力保住了）。
//
// 真实 mesher 实测（最坏 grass 窗口 = 飞地内 grass 占比最高的视域，4 seed）：
//
//   | 低地树密度 | vd8 cutout（旧容量） | vd12 cutout（旧容量） | vd12（×3 新容量） |
//   |-----------|-----------|-------------|------------|
//   | 3.945%（原版密林） | 66.3% | **107.3% ⇒ 旧门破** | 35.8%（新门下不破） |
//   | 2.0%              | 43.1% | 79.7% | 26.6% |
//   | **1.5%（本档）**   | **36.9%** | **66.2%** | 22.1% |
//   | 0.5%              | 22.5% | — | — |
//
// 取 1.5% 的**原始**理由：vd12 最坏 66.2%（余量 34%），且高于原版平原 0.0195% 两个数量级
// ⇒ 观感上是「有林地」而不是「零星几棵」。
// ⚠️ **不要因为「新容量下 3.945% 也不破门」就调回原版** —— 那是上层玩法/观感改动，
//   须先实测 4 seed 峰值并由用户裁定，不在本性能轮范围内。
// ⚠️ vd16（33×33=1089 列）**在旧容量下 HEAD 本身就已破门**（既有世界 opaque 163.7%）——
//   那是既有档的已知边界，不由本模块承担，也不得据此放宽 vd8/12 的判据。
import { seededRandom } from '../noise.js';
import { enclaveSurfaceBlock } from './enclave-terrain.js';

/**
 * 抽签盐（**程序化扫描确认空闲**）。
 *
 * 扫描口径：`src/**` + `tools/**` + `tests/**` 里全部 `seed + N` / `*SALT = N` / `salt: N`。
 * 1041/1042 是树叶混表、1043 是矮草丛（见 vegetation.js），1044~1047 留给既有档扩容，
 * 故本档从 **1048** 起连续取。
 * ⚠️ 用错 salt 是**静默的确定性污染**（不报错，只是分布与另一个系统纠缠）——
 *   新增前必须重跑扫描，不能凭「1043 之后应该空」直接推。
 * ⚠️ **不复用既有 biome 档的 900~933**：那些盐在飞地外仍在用，复用会让
 *   「飞地内某格的树」与「飞地外同坐标的针叶林树」抽签相关联（跨 column 一致性没破，
 *   但两个系统的分布不再独立，将来调任一档会连带改另一档）。
 */
export const ENCLAVE_VEG_SALT = Object.freeze({
  tree: 1048,        // 树的均匀抽签值（**同时也是廉价预门**，见 enclaveVegTreeRoll）
  treeKind: 1049,    // 树种（低地 oak/birch 二选一）
  grass: 1050,       // short_grass
  fern: 1051,        // fern（蕨）
  flower: 1052,      // 花（三种混表）
  flowerKind: 1053,  // 花种
  deadBush: 1054,    // 枯丛
  mushroom: 1055,    // 蘑菇（原版 brown/red_mushroom_normal，rarity 1/256）
  mushroomKind: 1056,// 蘑菇褐/红二选一
  birchLeaf: 1057,   // 桦树叶色档（基色 2/3 + 三档换色各 1/9）
});

/**
 * 低地（grass 带）树密度 —— **容量代偿档，有意偏离原版**（见文件头实测表）。
 *
 * 原版对照：密林 10.1/256 = 3.945%（vd12 实测 cutout 107.3% ⇒ 破门）、
 * 平原 0.05/256 = 0.0195%（观感上等于没树）。本档取两者之间的 1.5%。
 * ⚠️ 改这个数前必须重跑「最坏 grass 窗口 × vd12」的真实 mesher 实测，
 *   不能只看 vd8（vd8 在 3.945% 下仍只有 66.3%，会得出"还有余量"的错误结论）。
 */
export const ENCLAVE_VEG_LOW_TREE_CHANCE = 0.015;

/**
 * 低地树种混表（ oak / birch 各半）。
 *
 * 原版 `trees_birch_and_oak` 是 random_selector：default oak，birch 20%、fancy_oak 10%。
 * 本仓取 **oak(default 造型) / birch(birchCrown 圆冠)** 各半 —— 有意简化：
 *   · 本仓 `default` 已是 oak 语义（wood + leaves，高 4 + 5³ 冠）；
 *   · `birchCrown` 是 2026-11-29 用户要求「不要千篇一律」时做的不规则圆冠
 *     （实测 178/200 种形态），比原版 fancy_oak 的多样性更好；
 *   · 两者叶量均值 49.6 / 51.0，**都低于既有 `big` 的 81** ⇒ cutout 只降不涨。
 * ⚠️ **不引入 `big`**：它是实心 5×5×4 盒、10 个 seed 完全同一形状（用户明确否过）。
 * ⚠️ **树叶复用既有 13 种**（用户 2026-11-29 裁定），不新烘 native_leaves_*。
 */
const LOWLAND_TREES = Object.freeze([
  Object.freeze({ type: 'default', customLog: 'wood', customLeaf: 'leaves' }),
  Object.freeze({ type: 'birchCrown', customLog: 'birch_log', customLeaf: 'giant_birch_leaves' }),
]);

/**
 * 桦树叶色档（2026-12-02 用户：「山地中的桦树的树叶只有一种，显得过于单调，
 * 将另外三分之一的桦树的树叶随机渲染成其他的树叶颜色吧」）。
 *
 * 口径：**2/3 保持基色，1/3 均匀分到三档换色**（各 1/9）。
 *
 * ## 选色依据（真实 atlas 像素实测，不是按名字挑）
 *
 * 基色 `giant_birch_leaves` = rgb(149,206,139) H=111.3° L=181.8（浅黄绿）。
 * 对全部 14 种候选叶算 **Lab ΔE76**（感知色差，比单看 hue 或 lum 可靠）：
 *
 *   | 候选 | ΔE76 vs 基色 | ΔH | 备注 |
 *   |---|---|---|---|
 *   | native_leaves_spruce_warm | **49.7** | 41.1° | 青绿 H152 |
 *   | native_leaves_spruce_deep | 47.2 | 22.1° | 与上者同族，色相偏近 |
 *   | giant_spruce_leaves | 47.0 | 34.9° | 同上 |
 *   | **yellow_leaves** | **38.4** | 46.9° | 黄绿 H64（秋色）|
 *   | leaves / giant_oak_leaves | 38.0 | 22.9° | 与 oak 树同色 ⇒ 辞识度低 |
 *   | **giant_palm_leaves** | **32.4** | 14.2° | 翠绿 H126，亮度居中 L100 |
 *   | giant_banyan_leaves | 27.3 | **3.0°** | ☠️ 色相几乎与基色同 ⇒ 换了也看不出 |
 *
 * 取 **yellow_leaves / giant_palm_leaves / native_leaves_spruce_warm**：
 * 三者色相 64° / 126° / 152° 分散在黄→绿→青绿，且两两 ΔE76 均 ≥ 32
 *（可辨阈约 2.3）—— 避免「换了色但看不出差别」。
 *
 * ⚠️ **排除粉红与杜鹃**（`giant_cherry_leaves` / `azalea_leaves`）——
 *   用户 2026-11-29 针叶林那轮明确否过，本档沿用。
 * ⚠️ **不用 giant_banyan_leaves**：它与基色 ΔH 只 3.0°（柔眼几乎同色），
 *   换上去等于没换 —— 「改了就绿」的典型陷阱。
 * ⚠️ **不用 leaves / giant_oak_leaves**：那正是旁边 oak 树的叶色，
 *   换成它会让桦树与 oak 树冠混同，反而降低辞识度。
 *
 * ## 容量代价（已实测，**不是零**）
 *
 * 四张贴图的 **alpha 逐字节相同**，且固定几何下真实 mesher 顶点 **逐位相同**
 *（实测同一批格 332 顶点，四种叶色均如此）⇒ **镜空形状本身不变**。
 *
 * ☠️ 但整棵树的顶点会涨，根因在 `generateTree` 而不在 mesher：
 * `vegetation.js` 的 `TRANSPARENT_LEAF` 名单（「完全被包围的叶不写」优化）
 * **不含 `giant_birch_leaves`** —— 它展开的 `GIANT_LEAF_SPECIES` 只有
 * oak/spruce/palm/banyan 四种，**没有 birch**；而三个换色档都在名单里。
 * ⇒ 基色多写内部叶（格均 58.2），但那些叶互相剔面（**7.54 顶点/格**）；
 *   换色档少写内部叶（格均 50.0），剩下的叶更暴露（**11.04 顶点/格**）。
 * 净效应：单棵 birchCrown 均值 438.9 → 552.5 顶点（**+25.9%**）。
 *
 * 全场景实测（最坏 grass 窗口，vd8）：
 *   seed 12345   cutout 518080 → **529748**（29.4% → 30.1%）
 *   seed 12824813 cutout 650132 → **664076**（36.9% → 37.7%）
 * ⇒ 只有 1/3 的桦树换色、桦树又只占低地树一半 ⇒ 全局只 **+2.2%**，
 *   距容量 2,200,000 仍有 62% 余量。安全，但**不得宣称「零代价」**。
 * ⚠️ 若将来把换色份额调到 100%，增量会升到 ~+6.6%（仍安全）；
 *   若同时把低地树密度调回原版 3.945%，两者叠加会破 vd12 容量门。
 *
 * ## 粒度：整棵树一档
 *
 * 沿用用户 2026-11-14 的裁定：掷签只吃 `(wx,wz,seed)`，**不吃 y / 不吃叶格坐标**
 *（否则同一棵树会半边一种色）。本档用独立盐 `birchLeaf`，不复用 `treeKind`
 *（复用会让「树种」与「叶色」抽签相关联）。
 */
export const BIRCH_LEAF_BASE = 'giant_birch_leaves';
export const BIRCH_LEAF_VARIANTS = Object.freeze([
  'yellow_leaves',                // 黄绿 H64.4° L117.3
  'giant_palm_leaves',            // 翠绿 H125.5° L100.4
  'native_leaves_spruce_warm',    // 青绿 H152.4° L73.4
]);
/** 换色份额（用户裁定：三分之一）。基色占 1 − 本值 = 2/3。 */
export const BIRCH_LEAF_RECOLOR_SHARE = 1 / 3;

/**
 * 雪顶树种：云杉塔冠（原版 `trees_snowy` = `minecraft:spruce`）。
 * 叶色走既有 `giant_spruce_leaves`（4 档变体是针叶林 biome 的档，雪顶不混色 ——
 * 原版 snowy_plains 的树也是单一 spruce_leaves）。
 */
const SNOW_TREES = Object.freeze([
  Object.freeze({ type: 'spruceCrown', customLog: 'native_log_spruce', customLeaf: 'giant_spruce_leaves' }),
]);

/**
 * 岩石带（stone）稀疏树密度 —— 用户 2026-12-20 裁定：
 * 「岩石地带可以增加一些树，不要数量太多，但也可以增加一些树生长在岩石上」。
 *
 * 原版 `would_survive` 在 stone 上为假（树苗不能种在石头上）⇒ 这不是原版语义，
 * 而是**用户对飞地观感的显式豁免**（与「岩石带零树」的旧口径冲突时用户说了算）。
 * 实测飞地 stone 带约 2.4 万格（11 seed 均），本密度 ≈ 23 棵/飞地（是雪顶 0.1/256 的 2.5 倍）。
 * 树种沿用 `SNOW_TREES`（云杉，针叶林式岩坡的观感）。
 * ⚠️ 不得调得太高：用户明确「不要数量太多」；且 stone 带多陡坡，太密会出悬空树。
 */
export const ENCLAVE_VEG_STONE_TREE_CHANCE = 0.25 / 256;

/**
 * 花混表（原版 `flower_default` = poppy:dandelion = 2:1；`flower_plains` 另有 6 种）。
 *
 * 本仓取 **poppy 2 / dandelion 1 / azure_bluet 1**：前两项是原版 flower_default 的
 * 精确权重（2:1），第三项是本仓既有花（用户既有 PLAINS 档用它），占 1/4 让草地不单调。
 * ⚠️ 三项权重合计 4，改任一档要重算另两档（抽签尾部落空会静默放大最后一项）。
 */
const FLOWERS = Object.freeze(['native_poppy', 'native_poppy', 'native_dandelion', 'azure_bluet']);

/**
 * 逐材质带的植被档（**唯一权威**）。键必须与 `enclaveSurfaceBlock` 的四种返回值一一对应。
 *
 * `tree` = 逐格概率；`grass`/`fern`/`flower`/`deadBush`/`mushroom` 同理。
 * **0 = 该档不产出**（不是"未配置"）—— 原版 would_survive 语义：
 *   · `sand`（海床，水下）：零植被。原版水下是 seagrass/kelp，本仓无这两种方块，
 *     且飞地海床在海平面下 4 格（`ENCLAVE_SEA_FLOOR_OFFSET`），水草会整株没在水里看不见。
 *   · `stone`（中山带）：**仅有稀疏云杉**（用户 2026-12-20 裁定：「岩石地带可以增加
 *     一些树，不要数量太多」），草/蕨/花/枯丛/蘑菇仍为 0（草在石头长不了，原版 grove 也不长）。
 *     这是对 `would_survive` 的显式豁免 —— 旧口径「stone 零树」已按用户裁定改。
 *   · `snow_grass`（雪顶）：只有稀疏云杉（原版 trees_snowy 0.1 棵/chunk），无草花
 *     —— 原版 snowy_plains 的 patch_grass_badlands 在雪覆盖下 would_survive 失败。
 */
export const ENCLAVE_VEG_BANDS = Object.freeze({
  sand: Object.freeze({ tree: 0, grass: 0, fern: 0, flower: 0, deadBush: 0, mushroom: 0 }),
  grass: Object.freeze({
    tree: ENCLAVE_VEG_LOW_TREE_CHANCE,
    grass: 0.1916,     // patch_grass_plain above_noise=10（实测 19.16%）
    fern: 0.1015,      // patch_grass_normal count=5（实测 10.15%）
    flower: 0.0410,    // flower_default（实测 4.10%）
    deadBush: 0.0212,  // patch_dead_bush（实测 2.12%）
    mushroom: 0.0002,  // brown_mushroom_normal rarity 1/256 × random_patch（实测 0.02%）
  }),
  stone: Object.freeze({ tree: ENCLAVE_VEG_STONE_TREE_CHANCE, grass: 0, fern: 0, flower: 0, deadBush: 0, mushroom: 0 }),
  snow_grass: Object.freeze({
    tree: 0.1 / 256,   // 原版 trees_snowy：weighted_list[0:9, 1:1] ⇒ 0.1 棵/chunk
    grass: 0, fern: 0, flower: 0, deadBush: 0, mushroom: 0,
  }),
});

/**
 * 该格所属的植被带 —— **转调 `enclaveSurfaceBlock`，不另写高度阈值**（红线 1）。
 *
 * ☠️ 为什么不自己比 `y < SEA_Y` / `y >= SEA_Y+12`：那会立第二份分带权威。
 * 改了地形分带而这里没跟上时，症状是「树长在岩石上 / 草地上没树」——
 * 方块层面看不出因果（两个判据各自都"对"）。
 *
 * @param {number} wx @param {number} wz @param {number} seed
 * @param {object} zone computeEnclaveZone 结果
 * @returns {'sand'|'grass'|'stone'|'snow_grass'}
 */
export function enclaveVegBandOf(wx, wz, seed, zone) {
  return enclaveSurfaceBlock(wx, wz, seed, zone);
}

/**
 * 树的**均匀抽签值** ∈ [0,1) —— 廉价预门与最终判定共用它（只吃 `(wx,wz,seed)`）。
 *
 * ☠️ 这是性能载荷的：阶段 3 的扫描窗口是 22×22（含树冠外扩 3 格），比 column 多 228 格。
 * 逐格算 `enclaveSurfaceY`（含 ET 噪声求值）实测让植被 pass 从 **1.58ms 涨到 2.81ms**
 * （p95 1.85 → 3.41ms），叠在 base GEN 7.3ms 上就撞 `structure-gen` 的 10ms 门。
 * 外扩带只需要判「有没有树」（单格植物只写本 column），故先过概率门再算高度
 * ⇒ 只有 ~1.5% 的点付高度代价。
 *
 * ☠️☠️ **返回抽签值而不是布尔**（第一版写成 `roll < 低地阈值` 的布尔，实测缺陷）：
 * 各带阈值不同（低地 1.5% / 雪顶 0.039%），布尔预门只能表达**一个**阈值 ——
 * 用低地阈值当预门会把雪顶档**整档挡死**（实测雪顶 2884 格 0 棵树，而应有 ~1 棵）。
 * 改为「预门比全带最大阈值、带内再比自己的阈值」后两档都对，且预门仍不吃高度。
 *
 * @returns {number} [0,1)
 */
export function enclaveVegTreeRoll(wx, wz, seed) {
  return seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.tree);
}

/**
 * 廉价预门：该格**有没有可能**长树（不吃高度）。
 *
 * 阈值取**全带最大值**（低地 1.5%）⇒ 对低地是精确门、对雪顶是宽松门；
 * 带内的精确判定由 `enclaveVegAt` 用**同一个抽签值**再比一次（幂等）。
 * 故预门放宽不改变最终分布，只影响算了多少次高度。
 *
 * @returns {boolean}
 */
export function enclaveVegTreeChance(wx, wz, seed) {
  return enclaveVegTreeRoll(wx, wz, seed) < ENCLAVE_VEG_LOW_TREE_CHANCE;
}

/**
 * 该格的植被产出（纯函数，跨 column 结论恒一致）。
 *
 * 返回 `{tree?, plant?}`，与既有 `rollVegetation` **同形状**（调用方 apply.js 的
 * 阶段 3 用同一套 tree/plant 分流，不另开一条写入路径）。
 *
 * ⚠️ **一个点最多一个产出**（树优先），与 `rollVegetation` 的单一返回语义一致：
 * 树下长草由「树冠写入后目标格已被占用」的既有守卫处理，不在这里叠。
 *
 * @param {number} wx @param {number} wz @param {number} seed
 * @param {object|null} zone
 * @returns {{tree?: {type:string, customLog:string, customLeaf:string}, plant?: string}}
 */
export function enclaveVegAt(wx, wz, seed, zone) {
  if (!zone) return {};
  const band = ENCLAVE_VEG_BANDS[enclaveVegBandOf(wx, wz, seed, zone)];
  if (!band) return {};

  // 树（与 enclaveVegTreeRoll 同一个抽签值 ⇒ 预门幂等）
  if (band.tree > 0 && enclaveVegTreeRoll(wx, wz, seed) < band.tree) {
    const pool = band === ENCLAVE_VEG_BANDS.grass ? LOWLAND_TREES : SNOW_TREES;
    const pick = pool[Math.floor(seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.treeKind) * pool.length)];
    // ☠️ **桦树叶色档只改桦树**（单变量）：oak 仍 `leaves`、雪顶云杉仍
    //   `giant_spruce_leaves`。写成无条件换色会静默改变另两档的观感。
    let leaf = pick.customLeaf;
    if (pick.type === 'birchCrown') {
      const roll = seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.birchLeaf);
      // 2/3 基色；剩 1/3 均匀分三档（各 1/9）。
      // ⚠️ 分档用「减掉基色区间后归一」而不是直接 `roll × 3`：
      //   后者会让三档的份额变成 1/3 各占全体的 1/3（= 全部换色）。
      if (roll >= 1 - BIRCH_LEAF_RECOLOR_SHARE) {
        const t = (roll - (1 - BIRCH_LEAF_RECOLOR_SHARE)) / BIRCH_LEAF_RECOLOR_SHARE;
        leaf = BIRCH_LEAF_VARIANTS[Math.min(
          BIRCH_LEAF_VARIANTS.length - 1, Math.floor(t * BIRCH_LEAF_VARIANTS.length))];
      }
    }
    return { tree: { type: pick.type, customLog: pick.customLog, customLeaf: leaf } };
  }

  if (band.grass > 0 && seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.grass) < band.grass) {
    return { plant: 'short_grass' };
  }
  if (band.fern > 0 && seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.fern) < band.fern) {
    return { plant: 'native_fern' };
  }
  if (band.flower > 0 && seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.flower) < band.flower) {
    const i = Math.floor(seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.flowerKind) * FLOWERS.length);
    return { plant: FLOWERS[i] };
  }
  if (band.deadBush > 0 && seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.deadBush) < band.deadBush) {
    return { plant: 'dead_bush' };
  }
  if (band.mushroom > 0 && seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.mushroom) < band.mushroom) {
    // 原版 brown:red = 1:1（两个 placed_feature 各自 rarity 1/256）；
    // 本仓两种蘑菇都有（native_brown_mushroom / red_mushroom），故用**独立盐**掷签 ——
    // 复用 flowerKind 会让花种与蘑菇种相关联。
    return { plant: seededRandom(wx, wz, seed + ENCLAVE_VEG_SALT.mushroomKind) < 0.5
      ? 'native_brown_mushroom' : 'red_mushroom' };
  }
  return {};
}