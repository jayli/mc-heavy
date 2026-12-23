// src/player/weapons/weapon-catalog.js — 武器静态目录（M4 规格 §3/§4.2）
// 只含数字和数组的静态配置：无 three、无 DOM。渲染层只读消费，不得改写（递归冻结）。
// 模型 transform 沿用 mc-lite 归一化模型后的值；所有坐标均为相机局部坐标，cooldown 单位为秒。
//
// 「曳光停留时间」= 各武器 `tracer.lifetime`，**有意偏离 mc-lite 的四分之一**（v1.62）：
// mc-lite 原值 0.10 / 0.15 / 0.08（`Gun.js` 的 tracerLifetime）。曳光起点/终点都冻结在
// 开火瞬间的世界空间（v1.33），玩家奔跑时残影钉在原地不动 → 全长（接近原值）会在身后
// 连成一排射向远方残余的火线。缩短到 1/4 后残影只闪一下即消隐；其余参数（颜色/粗细）不变。

// v3.20 Nova Beam：伤害**派生**自爆炸常量（红线 1）—— 用户裁定「掉血幅度等同被炸弹炸到」。
// 在本文件再写一份 50 就是第二份权威，将来调炸弹伤害时光柱会静默不跟。
import { EXPLOSION_DAMAGE, EXPLOSION_DAMAGE_RADIUS } from '../../voxel/explosion.js';
// v3.30 KV-9 卡宾枪：弹匣/射速/换弹/曳光参数的唯一权威（three-free，上游 weapon.js 移植）
import { CARBINE, CARBINE_COOLDOWN } from './carbine.js';

// 镐子（2026-12-09）：伤害/射程**派生**自手臂口径（红线 1）—— 用户裁定数值继承手臂。
// `entity-types.js` 是 three-free 纯常量（player.js 已在 import），依赖方向合法。
import { ARM_PUNCH } from '../../entities/entity-types.js';

export const WEAPON_IDS = Object.freeze({
  ARM: 'arm', PICKAXE: 'pickaxe', PISTOL: 'pistol', MAG7: 'mag7', MINIGUN: 'minigun', SWORD: 'sword',
  MACE: 'mace', CARBINE: 'carbine',
});

/**
 * 剑体基础朝向（弧度，XYZ 序）。用表达式而不是硬编码小数，是为了让后面的人一眼看出
 * 它是角度换算 —— v2.65 的缺陷就是「度/弧度」混用（直填 -60 被当成 -3437°）。
 *
 * ## 三轮用户反馈与最终目标基（v3.64）
 *
 * · 2026-12-01：「剑刃过于朝前……剑是竖着持握的」
 * · 2026-12-01 同日：「**刃口朝向了玩家自己，感觉像要砍自己似的**……无论如何刀刃的位置
 *   应该朝向前方」（附 `~/ttt/bug/刀刃bug.png`）
 * · 2026-12-01 同日第三轮（实玩）：「**剑刃和剑背反了**，你前后翻转一下就好了」
 *
 * ☠️ **v2.66~v2.70 旧基的缺陷**：目标基写「模型 +X（剑面法线）→ (0, √3/2, 0.5)」，
 * 把面法线放在**屏幕竖直方向** ⇒ 宽面侧对相机（份额仅 **53.6%**）+ 长轴几乎竖直（倾角 **0.81°**）。
 *
 * ☠️☠️ **v3.62 的缺陷（我自己引入的，已推翻）**：为修宽面可见度，我把目标基钉成
 * 「Fz > 0.5（面法线朝镜头）」。但**刃口 E（模型 ±Z）与宽面法线 F（模型 +X）永远垂直**，
 * 把 F 钉向 +Z 就逼着 E 躺进屏幕平面 ⇒ 实测刃口**朝前分量 −0.34**（朝屏幕右下 = 朝玩家）。
 *
 * ☠️☠️☠️ **v3.63 的缺陷（同样是我自己引入的）：把刃口侧定反了**。当时认定刃口 = 模型 −Z，
 * 于是把 −Z 钉向正前 —— 实际钉出去的是**剑背**，真正的刃口（+Z）反而朝向玩家。
 * 数值判据全绿（因为判据里的 E 也用了同一个错侧）—— **两侧共用同一个错误假设的恒真陷阱**。
 *
 * **关键几何事实**：剑在屏幕右侧，指向相机的向量 toCam 实测 = (−0.616, 0.234, 0.752)，
 * **不是纯 +Z**。所以「宽面朝向玩家」的正确度量是 **|F·toCam|**（= 宽面投影份额），
 * 而不是 F.z。刃口精确朝前时 F.z 恒 **0**，但 |F·toCam| ≈ **0.66** ⇒ 宽面仍占投影 ≈ **78%**。
 *
 * ## 刃口侧 = 模型 **+Z**（v3.64 重定；三条独立证据一致）
 * ① **模型自带 display 变换（作者意图，最强证据）**：`firstperson_righthand.rotation
 *    = [7,-176,0]` 下，+Z 侧朝前分量 **+0.990**、−Z 侧 **−0.990**。
 * ② **剑尖收细方向**：el2→el3→el4→el5 的 zMin 恒 **0.344**、zMax
 *    0.594→0.531→0.469→0.406 ⇒ 收缩在 **+Z 侧**；恒定的 −Z 侧是**剑背**。
 * ③ **贴图亚刃线**：el2.east 宽面 uv u∈[0,1]，真实 mesher 口径（**uv/16**）下最亮列在
 *    u **最小**端（115.8 vs 中间 56）；three BoxGeometry 的 +X 面 u=0 顶点 z=+0.5、
 *    u=1 顶点 z=−0.5 ⇒ u 小端 = **模型 +Z**。
 * ☠️ v3.63 误判的两个原因：把「zMin 恒定」读成「尖端在 −Z」（恰好相反）；又把零厚刃光
 * 薄片（el13/el14）的 −Z 偏移当成刃侧（它们是装饰光效，不是几何刃口）。
 *
 * ## 新目标基（相机空间，右手系；相机朝 −Z）
 *
 *   · L = 模型 +Y（柄→尖）：屏幕内倾 a≈22.54° + 朝屏幕纵深前倾 **b=12°**
 *     （b 越小刃口越能接近正前（E ⊥ L），但 b=8° 时剑体窗内占比降到 49% ⇒ 取 12°）
 *   · E = 模型 **+Z**（**刃口**）= 把相机正前 (0,0,−1) 投影到 ⊥L 平面 ⇒ **朝前分量 0.978**
 *   · W = E（模型 +Z），F = L × W（宽面法线）；剑背（−Z）自然朝后
 *
 * 反解：`makeBasis(F, L, W)` → `Euler('XYZ')`，再由「柄端目标屏幕点 (940,983) + 深度 z=−1.07」
 * 闭式反解 `position`；屏幕倾角用**可见段中轴拟合**迭代命中 11.47°。
 *
 * ⚠️ **屏幕倾角 ≠ 模型空间欧拉角**（透视除法，实测差 0.4°）。参考图
 * `~/ttt/bug/持剑姿态.png` 实测中轴倾角 **11.47°** / 可见段宽 **10.22%W**；
 * 本参数实测 **11.47° / 10.39%W**，刃口朝前 **0.978**、朝玩家 **−0.732**（背离自己）。
 *
 * ⚠️ **挥砍不变性的口径**（用户 2026-12-01 选定）：`view-weapon.js` 的挥砍是**叠在静止
 * 基座上的刚体变换**，所以起点姿态一变，中间帧/末帧的屏幕位置必然跟着变，
 * **无法只改起点**。用户选的口径是「相对动作不变」：下方 `swingPivot` / `swingSeconds` /
 * `swing.*` 与 `view-weapon.js` 的曲线**逐位不动**（由 `test-weapons.js` 冻结值守住）。
 *
 * ⚠️ **测量口径（本轮亲历的坑）**：`node = wrapper.clone()`，而 `ViewWeapon.update` 每帧
 * `node.scale.set(catalog.scale)` ⇒ **loader 的归一化 scale 已被覆写**。探针里再乘一次
 * 归一化系数（0.516129）会让所有屏幕读数小一半（柄端读成 y=706 而真值 983），
 * 据此得出的「柄端已在屏内」是测量伪象。节点局部坐标 = 模型坐标 − bbox 中心，
 * 与 `swingPivot` 同口径（不乘归一化系数）。
 */
const SWORD_LENGTH_SCALE = 1.2534;
const SWORD_ROTATION_X = (168.893 * Math.PI) / 180;
const SWORD_ROTATION_Y = (-4.572 * Math.PI) / 180;
const SWORD_ROTATION_Z = (-157.901 * Math.PI) / 180;

/**
 * 剑的挥砍动画时长（秒）—— **剑冷却的唯一权威**。
 *
 * 用户 2026-11-08：「挥刀的时间减少为原来的四分之三」⇒ 0.3 × 3/4 = **0.225**。
 *
 * ## 2026-12-12：冷却必须派生自它（用户实玩裁定）
 *
 * 用户：「剑的挥砍动作，等剑体完全恢复原位后，挥砍动作就结束了，可以马上点击鼠标执行
 * 下一次挥砍了。现在是我连续点击鼠标总感觉剑的挥砍结束后还要等个 10 几或者几十毫秒」
 * + 「参照镐子的挥砍的时间间隔，镐子每次挥砍完了结束后点击鼠标左键马上就可以进行下一次的挥砍」。
 *
 * **根因（用真实 `WeaponController` + 真实 `ViewWeapon` 实测，不是推测）**：修订前
 * `cooldown = 0.5` 是一道**独立于动画**的硬编码门 ⇒ 动画 `swingSeconds = 0.225` 早已回位，
 * 冷却还要再烧 **0.275s**。实测各帧率下「动画结束 → 下一次点击真能挥出去」的空档：
 *
 * | 帧率 | 动画结束 | 可再挥 | 空档 |
 * |---|---|---|---|
 * | 30 | 233.3ms | 533.3ms | **300.0ms** |
 * | 60 | 233.3ms | 516.7ms | **283.3ms** |
 * | 120 | 233.3ms | 500.0ms | **266.7ms** |
 * | 144 | 229.2ms | 506.9ms | **277.8ms** |
 * | 240 | 225.0ms | 504.2ms | **279.2ms** |
 *
 * 用户感知的「10 几或几十毫秒」是这段 270ms 空档里**恰好落在某次点击上**的那一小段 ——
 * 空档本身是 270ms 量级，且它与动画是否回位**无关**（剑体早已静止，点击仍被 `_tryFire`
 * 的 `cooldown > 0` 早退静默吞掉，无任何反馈）。
 *
 * **镐子为何没有这个空档**：它走 `Player.digBlock()` → `pickaxeView.swing()`，
 * **全链路无冷却门** ⇒ `swing()` 直接把 `swingElapsed` 归零重播，所以挥完立刻可再挥。
 *
 * ## 为何是「派生」而不是「再写一个更小的字面量」
 *
 * 红线 1（数据只有一份权威）：动画时长与冷却在语义上是**同一件事**（「这一刀要多久」），
 * 写两份字面量必然漂移成「动画回位了冷却还在烧」—— 正是本缺陷的形态。
 * 改派生后 `cooldown === swingSeconds`，**动画回位的那一帧就是可再挥的那一帧**。
 *
 * ⚠️ **浮点同帧性已实测**：controller 走减法累加（`0.225 − n·dt`）、view-weapon 走加法累加
 * （`0 + n·dt`），两条序列不同但归零帧在 30/60/75/90/120/144/165/240fps 下**全部同帧**；
 * 另用 **2800 次随机 dt（±30% 抖动）** 复测，死区帧 **0**、提前帧 **0**。
 * ⚠️ **不得给冷却判定加 EPS 容差**：实测 120fps 下加 EPS 会让冷却比动画**早一帧**归零
 * （`cd归零=27` vs `动画结束=28`），虽然只是「能挥但剑体还差一帧没回位」，但那不是本轮诉求。
 */
export const SWORD_SWING_SECONDS = 0.225;

/**
 * 战锤（mace）挥砸动画时长（秒）—— **战锤冷却的唯一权威**（2026-12-22）。
 *
 * 与剑同一口径：`cooldown` 与 `swingSeconds` 都派生自它，不写第二个字面量（红线 1）——
 * 写两份必然漂移成「动画回位了冷却还在烧」。
 *
 * 取 **0.42**：比剑的 0.225 慢约 1.9×（重武器定位，一记重砸读得出来）。
 * DPS = `entityDamage(50) / 0.42 ≈ 119`，低于剑的 222 —— 同伤害、更慢节奏。
 */
export const MACE_SWING_SECONDS = 0.42;

/**
 * 近战伤害（战锤）—— **与剑一致**（用户 2026-12-23 裁定：「确保战锤的攻击伤害和剑的攻击伤害一样即可」）。
 *
 * ☠️ **写成共享常量而不是两处字面量 50**（红线 1）：战锤与剑引同一个数，
 * 将来调剑的伤害时不会漂移成「一边改了另一边没改」。
 */
export const MELEE_DAMAGE = 50;

/** 曳光池上限：池满时丢弃最旧的纯视觉曳光，绝不丢弃命中或世界编辑（M4 规格 §4.2） */
export const MAX_ACTIVE_TRACERS = 32;

/**
 * 手枪 / 加特林的**枪口锚点**（相机空间）——
 * 枪口火光与火星的位置、以及曳光起点的**唯一权威**。
 *
 * 用户 2026-12-04：「把这个效果放在枪口的前面」+「曳光起点一起改到实测枪口」。
 *
 * ## 两个值的来源不同，不得混用
 *
 * · **手枪 = 几何实测**。用**真实 `WeaponModelLoader._normalize`** 造模板 +
 *   **真实 `ViewWeapon`**（`select(id)` 后跑 120 帧让举枪走完），取枪管 primitive
 *   最前端面（z ≤ zmin+0.006）196 顶点的质心，中位半径 0.0619。
 * · **加特林 = 用户调定值与枪口圆心的中点**。见下面 `MINIGUN_MUZZLE_ANCHOR` 的注释。
 *
 * ☠️☠️ **`_normalize` 的 `1/maxDim` 在内层 group 上，不在 `node.scale` 上**
 * （`ViewWeapon.update` 每帧把 `node.scale` 覆写成 catalog 的 scale）。
 * 首轮探针漏算它，得手枪枪口 `(0.307,−0.841,−0.436)` ⇒ 屏幕 y=1297（画面外），
 * 据此会误判「枪口在屏幕外、特效看不见」。真值是 z≈−1.51，屏幕 (809,541)。
 * 同一个坑本文件头 `SWORD_*` 注释已记过一次。
 *
 * ⚠️ 改这三个数就是改火光/火星/曳光三者的起点，改完跑
 * `tests/gun-muzzle-fx.spec.mjs` 与 `src/tests/test-weapons.js` 的曳光起点用例。
 */
const PISTOL_MUZZLE_ANCHOR = Object.freeze([0.525, -0.5631, -1.5133]);

/**
 * 加特林枪口锚点 = **用户调定值与枪口圆心的中点**。
 *
 * ## 三轮用户反馈（2026-12-04，逐轮收紧）
 * ① 初版我取实测六管环**圆心** ⇒ 用户：「发射位置应该是圆形的**偏上一点点**，
 *   就是改造之前曳光的位置，那个是我调整正确的原始位置，确保不要动」。
 * ② 改回用户调定值（HEAD 的 `localStart`）⇒ 用户：「曳光位置视觉效果不太好，
 *   调整为**当前位置和加特林枪口圆心位置之间二分之一处**」。
 * ③ 故本值 = 两端点的算术平均（下方表达式）。
 *
 * ## 两个端点（都是已定下的量，不得重推）
 * · `MINIGUN_USER_TUNED`：用户亲自标定的弹道起点（= HEAD 的 `localStart`）。
 * · `MINIGUN_BARREL_AXIS`：真实 GLB 实测的六管环轴心（每簇 ≥25 顶点聚类，
 *   环半径 0.0758）。测量口径同手枪：真实 `_normalize` + 真实 `ViewWeapon`。
 *
 * 屏幕实测（1280×720 / fov 73）：用户值 y **495.14** / 本中点 y **505.06** /
 * 圆心 y **515.42** —— 中点正在两端中间（各差 ~9.9px）。
 *
 * ☠️ **写成表达式而不是三个小数**：两端点的来历保持可见，且不产生第二份权威
 *（红线 1）。将来任一端重标时中点自动跟随。
 * ⚠️ 火光与火星**跟随本值**（三者同源）。
 */
const MINIGUN_USER_TUNED = Object.freeze([0.5, -0.5, -1.8]);
const MINIGUN_BARREL_AXIS = Object.freeze([0.478, -0.5508, -1.7242]);
const MINIGUN_MUZZLE_ANCHOR = Object.freeze(
  MINIGUN_USER_TUNED.map((v, i) => (v + MINIGUN_BARREL_AXIS[i]) / 2),
);

/**
 * 锚点 → `localStart`（曳光起点的相机局部坐标）。
 *
 * ☠️☠️ **三个分量逐位等于锚点，z 不取相反数**（本轮实测定正）。
 * `_makeEffect` 的公式是 `origin + right·x + up·y − forward·z`，而真实相机基的
 * `forward = (0,0,-1)` ⇒ `−forward·z = +z` ⇒ **localStart 就是相机空间坐标本身**。
 *
 * 旧注释（包括 KV-9 条目里那段）写的「z 取正值才能落到前方」**是错的**：
 * 实测 z=+1.5133 时 start=(0.525,−0.5631,**+1.5133**)，沿 forward 分量 **−1.5133**
 * ⇒ 落在相机**后方**；z=−1.5133 时 start 逐位等于锚点，沿 forward **+1.5133**（前方）。
 * 这正是旧手枪 `localStart [0.3,−0.33,−0.98]` 真正把起点放到身后 0.98 格的机制
 * —— 它的 z 符号是对的，错的是 x/y（与枪口不符）。
 *
 * ⚠️ **KV-9 条目的 `localStart` 有同样的符号隐患**（z=+1.01 而锚点是 −1.01），
 * 但它只服务无视图模型的 fixture 路径（真实曳光走 `CARBINE_ANCHORS.muzzle`），
 * 本轮不动它 —— 改它要连单测一起重标，属独立一步。
 *
 * 抽成函数只为一件事：让锚点与曳光起点**同源**，不写第二份数（红线 1）。
 * @param {readonly number[]} anchor
 * @returns {number[]}
 */
function muzzleLocalStart(anchor) {
  return [anchor[0], anchor[1], anchor[2]];
}

/**
 * 加特林的单发伤害与射程（KV-9 卡宾枪**派生**自它们）。
 *
 * ⚠️ **为何抽成常量而不是写 `WEAPONS[MINIGUN].entityDamage`**：`WEAPONS` 正在
 * 本次 `freeze({...})` 调用里构造，对象字面量内部读不到它自己。
 * 两个常量是**唯一权威**：加特林与卡宾枪两个条目都引它们 ⇒ 改一处两把枪同时变
 * （用户裁定「掉血完全一样」，写第二份 35 就是红线 1）。
 */
const MINIGUN_DAMAGE = 35;
const MINIGUN_RANGE = 40;

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export const WEAPONS = freeze({
  /**
   * 镐子（2026-12-09 用户）—— 手持工具，R 键循环里排在**手臂之后、枪之前**。
   *
   * ## `tool: true` 是唯一的分流判据
   * `Player.primaryDown()` 据它走**手臂同一条** `digBlock(mods)` 链路（矿车 / 摸动物 / 打实体 /
   * 引爆 TNT / 切烟花 / 碎片 / 音效全部自动继承），而不是 `weaponController.pointerDown()`。
   *
   * ## 为什么必须进 catalog
   * `WeaponController.select()` 的合法性判据是「`id === 'arm'` 或 `WEAPONS[id]` 存在」
   * ⇒ 只加 `CYCLE_ORDER` 不进 catalog 会让 `select()` 返回 false、切不进去、
   * 且 `viewArm.setWeapon()` 永不调用（静默失效）。
   *
   * ☠️ **不得加 `melee`**（`view-weapon.js` 会去 `modelLoader.load('pickaxe')` 而抛 `no url`）、
   * ☠️ **不得加 `carbine`**（走弹匣门）、☠️ **不得加 `automatic`**（镐子根本不进 pointerDown）。
   * ☠️ **无 `transform`**：姿态由 `pickaxe-view.js` 复用 `armPoseMatrix()` 链，不由 catalog 给。
   *
   * ## 三处刻意不继承（2026-12-09 用户第二轮裁定 / 2026-12-10 更新）
   * ① **徒手单击的互动**（激活矿车 / 后退 / 开关烟花）—— 2026-12-10 用户裁定：
   *    ctrl+单击已废弃并整体迁到**徒手单击**，「仅徒手」⇒ 镐子单击对准矿车仍**拾取**、
   *    对准烟花方块仍**挖掉**，不激活 / 不切换。
   * ② **四连挥** —— 镐子是「点一下删一下」。
   * ③ **手臂的 touch 清单** —— 镐子能 touch 三个 Boss，清单是 `PICKAXE_HITTABLE_TYPES`。
   *
   * ⚠️ **TNT 引爆不是互动**（无修饰键命中即引爆）⇒ 镐子照常继承。
   * ⚠️ **ctrl 现在是死键**：`Player.primaryDown()` 在 `mods.ctrl` 时**无条件早退**
   *    （与武器档无关）⇒ 镐子档也拿不到任何东西。
   */
  [WEAPON_IDS.PICKAXE]: {
    id: 'pickaxe', model: 'pickaxe', tool: true,
    // 派生自手臂口径（红线 1）：用户裁定「顺便能砍实体，数值继承手臂」
    entityDamage: ARM_PUNCH.damage,
    entityRange: ARM_PUNCH.range,
  },
  [WEAPON_IDS.PISTOL]: {
    id: 'pistol', model: 'pistol', cooldown: 0.09, recoil: 0.05, sound: 'gun_fire', volume: 0.09,
    transform: { scale: [0.09, 0.09, 0.09], position: [0.3, -0.85, -0.4], rotation: [0, 0, 0] },
    /** 枪口锚点（唯一权威，实测出处见 `PISTOL_MUZZLE_ANCHOR`）—— 火光/火星/曳光共用 */
    muzzleAnchor: PISTOL_MUZZLE_ANCHOR,
    muzzleOffset: PISTOL_MUZZLE_ANCHOR, localStart: muzzleLocalStart(PISTOL_MUZZLE_ANCHOR),
    tracer: { color: 0xffff00, thickness: 1, lifetime: 0.025 }, automatic: true,
    // M6 增补（M6 规格 §2）：实体伤害与射程。手枪 25 → 四发致死（生命 100）
    entityDamage: 25, entityRange: 40,
  },
  [WEAPON_IDS.MAG7]: {
    id: 'mag7', model: 'mag7', cooldown: 1.5, recoil: 0.15, sound: 'mag7_fire', volume: 0.2,
    transform: { scale: [1.3, 1.3, 1.3], position: [0.44, -0.5, -0.8], rotation: [0, -Math.PI / 2, 0] },
    muzzleOffset: [0.3, -0.82, -0.44], localStart: [0.55, -0.4, -1.8],
    tracer: { color: 0xff6600, thickness: 6, lifetime: 0.0375 }, automatic: false,
    scan: { min: 1, max: 10, step: 0.5, halfWidth: 1, maxBlocks: 40 },
    // M6 增补：实体射程**必须等于** `scan.max`（同一把枪的实体/方块两个射程口径不得漂移）。
    // 999 → 一击致死；MAG7 不是 projectile，实体命中与方块扫描是同一发的两个独立步骤。
    entityDamage: 999, entityRange: 10,
  },
  [WEAPON_IDS.MINIGUN]: {
    id: 'minigun', model: 'minigun', cooldown: 0.07, recoil: 0, sound: 'minigun_fire', volume: 0.15,
    // 加特林视图节点在应用绕局部 x 轴的枪管旋转前必须设 rotation.order='YXZ'，
    // 避免 mc-lite 已修复的欧拉万向锁。
    transform: { scale: [0.5, 0.5, 0.5], position: [0.48, -0.56, 0.6], rotation: [-Math.PI / 2, -Math.PI / 2, -Math.PI], rotationOrder: 'YXZ' },
    /** 枪口锚点 = 用户调定值与枪口圆心的**中点**（出处见 `MINIGUN_MUZZLE_ANCHOR`） */
    muzzleAnchor: MINIGUN_MUZZLE_ANCHOR,
    muzzleOffset: MINIGUN_MUZZLE_ANCHOR, localStart: muzzleLocalStart(MINIGUN_MUZZLE_ANCHOR),
    tracer: { color: 0xffff00, thickness: 0.5, lifetime: 0.02 }, automatic: true,
    spin: { targetRadiansPerSecond: 25, shootingRetentionAt60Hz: 0.9, idleRetentionAt60Hz: 0.85 },
    // M6 增补：35 → 三发致死
    entityDamage: MINIGUN_DAMAGE, entityRange: MINIGUN_RANGE,
  },

  /**
   * KV-9 卡宾枪（v3.30，用户 2026-11-22）—— 从姊妹开源项目
   * `~/jaylli/bj-shooting-game`（NIGHT HERON）移植的第一件武器。
   *
   * 用户原话：「增加那个游戏中的枪，曳光效果，弹丸击中方块、丧尸、boss 等特效等，
   * 都移植过来……换弹匣的动作也迁移过来，不做按键换弹匣的动作，30 发子弹打光后
   * 自动换弹匣，无限子弹……击中时的丧尸或者 boss 掉血和原有的机枪击中时的掉血完全一样。」
   * ⚠️ 用户后来把容量改成 **40**（2026-11-23，见 `CARBINE.mag`）—— 引用原话里的「30」是历史事实。
   *
   * ## 四条载荷性口径
   *
   * ① **伤害/射程派生自加特林**（红线 1）：用户要「掉血完全一样」，写第二份 35
   *    将来调机枪伤害时卡宾枪会静默不跟。
   * ② **弹匣/射速/换弹时长的唯一权威在 `carbine.js`**：本条目只引它，不写字面量。
   *    那一份同时被视图模型（换弹动画）与单测消费，三处必须同源。
   * ③ **`carbine: true` 是渲染/玩法分流的判据**（同 `melee` / `stormLance` 的手法）：
   *    controller 据它走弹匣门与散布抖动，`view-weapon.js` 据它挂 KV-9 视图模型。
   * ④ **`tracer` 走独立渲染器**（`carbine-fx.js` 的曳光池），不进 `TracerRenderer`：
   *    上游曳光是「一段沿线推进的亮条」（有头有尾、速度 320 格/秒），而本仓既有曳光是
   *    「整条瞬现后淡出的圆柱」。两者观感不同，共用池会让其中一方静默退化。
   *    故本条目**无 `tracer` 字段** —— `player._applyWeaponEffect` 判存在才 spawn，
   *    缺席即天然不走旧池（与近战剑同一机制）。
   *
   * ## 无 `muzzleOffset` / `localStart`
   * 上游曳光起点是**枪口世界坐标**（`this.muzzle.getWorldPosition()`），由视图模型
   * 每帧给出，而不是 catalog 里的相机局部常量 —— 枪在换弹/后坐时会动，写死局部偏移
   * 会让曳光从「枪应该在的位置」而不是「枪实际在的位置」射出。
   */
  [WEAPON_IDS.CARBINE]: {
    id: 'carbine', model: 'carbine',
    cooldown: CARBINE_COOLDOWN,
    /** 视图模型后退量由 `carbine-fx` 的 kick 弹簧驱动，不走通用 `_recoil`（故 0） */
    recoil: 0,
    sound: 'carbine_fire', volume: 0.5,
    /**
     * 视图模型摆放：KV-9 是**程序化几何**（上游 `buildGun()` 的盒/柱批次），
     * 尺寸已按真实枪械米制建好 ⇒ scale 恒 1、rotation 恒 0，位置由
     * `carbine-view.js` 的 rig 每帧写（腰射位 + 摆动 + 后坐 + 换弹）。
     * 这里的 position 是**rig 的基准位**（上游 `lerp(0.165,0,ads)` 等三项的 ads=0 端）。
     */
    transform: { scale: [1, 1, 1], position: [0.165, -0.175, -0.31], rotation: [0.03, 0.075, 0] },
    automatic: true,
    carbine: true,
    /**
     * 枪口的**相机空间回落坐标**（不是实际曳光起点）。
     *
     * ⚠️ **必须存在**：`_makeEffect` 把 `localStart` 按相机基底展开成曳光起点的世界坐标，
     * 缺席会让它解构 undefined → **开火即抛 TypeError**（本轮实测踩到）。
     * ⚠️ `localStart` 的 z 取**正值**：`_makeEffect` 的公式是
     * `origin + right·x + up·y − forward·z`，而枪口在相机**前方**（rig 局部 −Z）
     * ⇒ 这里要写正数才能落到前方；`muzzleOffset` 则直接写相机空间的负 z。
     *
     * ⚠️⚠️ **真实曳光起点不在这里**：渲染层的 `CARBINE_ANCHORS.muzzle`
     * （`render/carbine-geometry.js`）才是唯一旋钮 —— `carbine-view.js` 拿它建锚点，
     * `muzzleWorld()` 取世界坐标（含后坐/换弹/摆动）交给特效池。
     * 本字段只服务 **controller 纯逻辑层**（fixture / 无视图模型时仍有合理起点）。
     *
     * ⚠️ **当前两个数对应上游锚点 (0, 0.006, −0.7)，而渲染层已偏离到
     * (0, 0.009, −0.5)**（用户实玩后指定，见 `CARBINE_ANCHORS.muzzle` 注释）。
     * 换算口径：rig 基准位 `[0.165, −0.175, −0.31]` + 锚点 ⇒
     *   x = 0.165 + 锚点x；y = −0.175 + 锚点y；|z| = 0.31 + |锚点z|。
     * 按新锚点应为 `[0.165, −0.166, ∓0.81]`。**本轮有意不动它们**：
     * 它们只影响无视图模型的 fixture 路径，而现有单测钉的是旧值；
     * 要同步得连单测一起重标（属于独立一步，不搐进注释修正）。
     */
    muzzleOffset: [0.165, -0.169, -1.01],
    localStart: [0.165, -0.169, 1.01],
    entityDamage: MINIGUN_DAMAGE, entityRange: MINIGUN_RANGE,
  },

  /**
   * 紫色剑（v2.65，用户 2026-11-06）—— 本仓**第一件近战武器**，故有一组枪没有的字段：
   *
   * - `melee: true` —— controller 据此走 `_fireMelee`（**不写方块、不发曳光**）。
   *   用户明确：「剑不能像枪一样可以破坏方块，但可以伤害敌人」。
   * - `hitSound` / `hitVolume` —— 砍中敌人的音效（`emp_activated.ogg`）。与 `sound`
   *   （挥砍音 `player_swing.ogg`）分开：挥空也响 `sound`，只有命中才响 `hitSound`。
   * - `swingSeconds` —— 视图模型挥砍动画时长（`view-weapon.js` 消费）。
   *
   * ## 数值设计（用户授权「掉血幅度你来设计决定」）
   *
   * `entityDamage = MELEE_DAMAGE`（50）⇒ 各实体的刀数（**刀数只看单刀伤害，与挥砍节奏无关**）：
   *   · 丧尸（health 100）→ **2 刀**（手枪 25 要 4 发，剑更快 —— 近战的回报）；
   *   · 焰魔（health 3500）→ 70 刀；
   *   · 飞龙（health 3000）→ 60 刀（飞龙是飞行 Boss，近战本就难贴身，这是设计意图）。
   * DPS 刻意低于枪（手枪 278 / 加特林 500）：枪是安全距离输出，剑要贴脸挨打。
   *
   * ⚠️ **2026-12-12 起 `cooldown` 派生自 `swingSeconds`（不再是独立的 0.5）** ——
   * 根因、实测空档表与浮点同帧性论证见文件头 `SWORD_SWING_SECONDS` 的注释。
   * 旧值 0.5 让「剑体已回位但点击被吞」的空档长达 **267~300ms**（用户实玩报障）。
   * 现口径 = 「动画回位那一帧就是可再挥那一帧」；实测 2800 次随机 dt 下死区帧 **0**。
   * ⚠️ **派生后 DPS 由 100 升到 50/0.225 ≈ 222**（用户裁定「挥完就能接着砍」的必然结果）。
   */
  /**
   * 战锤（mace，2026-12-22）—— 原版 Minecraft 1.21.1+ 的近战重武器。
   *
   * ## 三条分流判据
   * · `melee: true` —— 走 `WeaponController._fireMelee`（不写方块、不发曳光、单发不连打）；
   * · `mace: true` —— 视图分流：`Player.selectWeapon()` 据它走 `MaceView`，
   *   **不走 `viewWeapon.select('mace')`**（`WEAPON_ASSET_URLS` 无 mace ⇒ 会抛 `no url`）；
   * · 无 `stormLance` / `cinderFall` —— 那两招只挂在剑上；战锤有自己的一招 `frostDart`
   *   （飞冰，2026-12-23，用户裁定「按住同样的时间也会触发一个新的攻击手法」）。
   *
   * ## 数值（用户 2026-12-23 裁定：伤害与剑一致）
   * · `entityDamage: MELEE_DAMAGE`（50）—— 与剑同一个权威常量，丧尸 100 血 2 锤；
   * · `entityRange: 5.5` —— ⚠️ **硬约束**：必须 ≥ 焰魔站定环上界 `standoffRange(5.0)` + 一步余量(0.11)
   *   ⇒ 不得低于 5.11（取 4 会变成「焰魔站在环上、你永远打不到」，数据层看不出因果）；
   * · `cooldown` **派生自 `MACE_SWING_SECONDS`** —— 动画回位那一帧即可再砸（红线 1，
   *   与剑 2026-12-12 修掉的空档同源）；
   * · `knockbackDistance: 1.1` —— 略强于剑的 0.9，⚠️ 必须 < 丧尸排斥半径 1.2
   *   （`ZOMBIE_SEPARATION.minDistance`），跨过会连锁推挤。
   *
   * ## 无 `transform` / `swingPivot`
   * 姿态由 `src/render/mace-view.js` 复用 `armPoseMatrix()` 手臂链（同镐子手法），
   * 不由 catalog 给 —— 写了也没人消费，只会成为第二份权威。
   */
  [WEAPON_IDS.MACE]: {
    id: 'mace', model: 'mace',
    cooldown: MACE_SWING_SECONDS,
    recoil: 0, sound: 'player_swing', volume: 0.6,
    entityDamage: MELEE_DAMAGE, entityRange: 5.5, melee: true,
    mace: true,
    hitSound: 'emp_activated', hitVolume: 0.7,
    swingSeconds: MACE_SWING_SECONDS,
    knockbackDistance: 1.1,
    /**
     * 蓄力大招「飞冰」（2026-12-23）—— 战锤专属，与剑的 `stormLance` 同一套蓄力时序与状态机。
     *
     * 用户裁定（`ask_user_question`）：
     * · 触发时序**与剑一致**：按下 1s 静默（仍普通挥锤、无蓄力视觉）+ 1s 蓄力，进入第 2 秒松手即发；
     * · 命中玩法 = **单体扣 50，不破方块**：沿准心直线飞，碰到最近一个可击中实体或实心方块即停；
     * · 视觉 = 飞冰 + 双螺旋霜带拖尾 + 命中冰爆（去掉上游的起手法阵圈；**2026-12-23 二轮**按用户
     *   「粒子特效少了一些」补上游的碎冰粒子（拖尾冰屑 + 命中飞溅）、微光尘埃与命中地面霜封星盘）。
     *
     * ## 单槽前提（推导，单测钉关系式）
     * 视觉总时长 = 飞行 `range/speed` + 命中冰爆 `burstLifeSeconds` = 24/60 + 1.5 = **1.9s**；
     * 最小施法间隔 = `chargeDelaySeconds` = **1.0s**（进入第 2 秒即可松手）⇒ `cooldown 2.0 > 1.9`
     * ⇒ 两发飞冰的视觉在时间上不可能重叠 ⇒ 渲染器只需一个槽位。
     * ⚠️ `burstLifeSeconds` 从 0.8 提到 1.5 是为了让地面霜封星盘能完整展开并淡出（上限 = 2.0 − 0.4）。
     *
     * 伤害派生自 `EXPLOSION_DAMAGE`（红线 1，不写第二份 50）。音效全部复用既有素材。
     */
    frostDart: {
      /** 按下后的静默期（秒）—— 与剑一致：这段时间只挥锤、零蓄力视觉 */
      chargeDelaySeconds: 1.0,
      /** 蓄力时长（秒）—— 静默期之后再蓄 1 秒，总计按下 2 秒即蓄满（进入第 2 秒即可松手） */
      chargeSeconds: 1.0,
      /** 最远射程（格）—— 与 Storm Lance 同档 */
      range: 24,
      /** 飞冰飞行速度（格/秒）—— 满射程 0.4s */
      speed: 60,
      /** 施法冷却（秒）—— 推导见上 */
      cooldown: 2.0,
      /** 单体伤害 = 一颗炸弹（红线 1：派生不复制） */
      damage: EXPLOSION_DAMAGE,
      /** 出射点相对相机的偏移 `[right, up, forward]`（格）—— 与剑同一个手点 */
      handOffset: [0.28, -0.22, 0.55],
      /** 命中碎冰数（复用 blockHitFx 碎块池，不新开池） */
      debrisCount: 16,
      /** 命中冰爆视觉时长（秒）—— 计入单槽关系式（0.4 + 1.5 = 1.9 < 2.0） */
      burstLifeSeconds: 1.5,
      /** 蓄力起手音（既有素材） */
      chargeSound: 'emp_activated', chargeVolume: 0.3,
      /** 蓄满提示音（既有素材） */
      readySound: 'gun_load', readyVolume: 0.4,
      /** 释放音（既有素材） */
      fireSound: 'dragon_fire', fireVolume: 0.5,
      /** 落点音（既有素材，与 TNT 爆炸同一条） */
      impactSound: 'explosion', impactVolume: 0.35,
    },
  },
  [WEAPON_IDS.SWORD]: {
    id: 'sword', model: 'sword',
    /**
     * 挥砍冷却（秒）—— **派生自 `SWORD_SWING_SECONDS`，不写第二个字面量**（红线 1）。
     * 动画时长与冷却是同一件事（「这一刀要多久」）：写两份必然漂移成
     * 「剑体已回位、冷却还在烧」—— 那正是 2026-12-12 修掉的缺陷形态。
     */
    cooldown: SWORD_SWING_SECONDS,
    recoil: 0, sound: 'player_swing', volume: 0.5,
    /**
     * 第一人称摆放（v3.64 重推目标基，实测定标 —— 勿凭手感改）。
     *
     * **欧拉角不是拍脑袋的**：先定「相机空间目标基」，再反解欧拉角。完整推导、
     * 三轮缺陷的根因与刃口侧的三条证据，见文件头 `SWORD_ROTATION_*` 常量注释。摘要：
     *   · 模型 **+Z**（**刃口**）→ 朝相机正前：朝前分量 **0.978**、朝玩家分量 **−0.732**
     *   · 模型 +Y（柄→尖）  → 屏幕右上 + 朝纵深 12° ⇒ 剑身斜倾且微微后仰
     *   · 模型 +X（宽面法线）→ F.z ≈ 0 但 |F·toCam| ≈ 0.66 ⇒ 宽面仍占投影 **78.3%**
     * 三个基向量正交（F = L × W）、det = +1。反解结果 **168.893° / −4.572° / −157.901°（XYZ 序）**。
     *
     * 实测（1280×720，fov 73）：柄端屏 (940, 983) 藏屏下 / 尖 (1137, 233)，
     * el0→el5 跨度 775px = 对角线 52.8%，窗内占比 58.9%，无顶点在相机背后；
     * 可见剑身中轴倾角 11.47°（参考图 11.47°）、可见段宽 10.39%W（参考 10.22%）。
     *
     * ⚠️ **catalog 的 `rotation` 单位是弧度**（与枪同一口径：MAG7 写的是 `-Math.PI / 2`）。
     * 曾经把度数（-60）直接填进来，实测被当成 **-60 弧度 = -3437°** ⇒ 剑体变成无从预期的朝向。
     * 这种错在任何「模型加载成功 / 非黑像素」类判据下都不会报，只有量相机空间坐标才现形。
     *
     * ⚠️ **v2.65 的 `[0.25, -0.35, -0.5]` 是错的**（实测：剑尖 z=-0.362 比剑柄 z=-0.738
     * 更靠近相机 ⇒ 剑体前后颠倒，柄朝前、尖朝脸），且屏幕包围盒 x[575..2162] y[-277..1357]
     * 对 1280×720 视口只有 **19.6%** 落在窗内。两个缺陷同源。
     * 自我约束：改这三个数后必须重跑 `tests/sword.spec.mjs` 的「剑体朝向」「剑体大部分在视窗内」
     * 与「静止姿态：刃口朝前 + 宽面可见 + 剑身斜倾」三条 —— 它们判的是**相机空间坐标、
     * 屏幕包围盒、刃口方向与宽面投影份额**，不是目视。
     * ☠️ **切勿把「宽面朝向玩家」写成 `faceN.z > …`**：那会因 E ⊥ F 而逼着刃口躺进屏幕平面
     *（v3.62 的实际缺陷，用户报「要砍自己」）。正确度量是宽面投影份额（|F·toCam| 加权）。
     * ☠️☠️ **刃口是模型 +Z，不是 −Z**（v3.63 定反了，用户报「剑刃和剑背反了」）。
     * 误判时数值判据会全绿 —— 因为判据里的 E 也用了同一个错侧（恒真陷阱）。
     */
    transform: {
      scale: [SWORD_LENGTH_SCALE, SWORD_LENGTH_SCALE, SWORD_LENGTH_SCALE],
      position: [1.11041, -0.28466, -1.19222],
      rotation: [SWORD_ROTATION_X, SWORD_ROTATION_Y, SWORD_ROTATION_Z],
      rotationOrder: 'XYZ',
    },
    /**
     * 挥砍支点（**节点局部坐标**，未乘 scale）= 剑柄末端在节点里的位置。
     *
     * 实测值 = 柄末端**节点局部**坐标 `(0, -0.9375, 0.0996)`，**不乘 scale**：
     * 挥砍矩阵 `M = ΔR · baseM · T(c)` 作用在节点局部点上，而 baseM 已含节点 scale，
     * 再乘一次 scale 等于把支点推远一倍（v2.69 实测握点漂移 166px 的根因）。
     * 不乘 scale 还有个好处：改 `SWORD_LENGTH_SCALE` 时支点不用跟着重标。
     * 挥砍时绕它转，则**握点（手）在相机空间里不动**、剑身在支点外侧扫弧 —— 这才是挥砍。
     * 绕模型中心转的形态是「螺旋桨」，用户 2026-11-06 已明确否掉。
     */
    swingPivot: [0, -0.9375, 0.29958],
    /**
     * ## `entityRange = 6` 的可达性（2026-12-20 用户裁定：射程在 3 的基础上增加一倍）
     *
     * 三类敌人都够得着，且都留了余量：
     *   · 丧尸贴身追击，玩家能到 ≈0.6 格（半宽 0.3 + 0.3）；
     *   · 焰魔**站定环 4.25~5.0 格**（`IGNIS_AI.standoffRange`，用户裁定「不动如山」），
     *     6 格 > 环上界 5.0 ⇒ 站定不动也能砍到（原射程 3 时需主动贴近到 ≈1.36 格）；
     *   · 飞龙俯冲（`diveOffset`）与飞跃（`flyoverDistance` 6）时会进到 6 格内。
     * ⚠️ **改这个值前先核对焰魔的 `standoffRange`**：若剑射程 < 焰魔站定环下界，
     * 形态是「焰魔站在环上砍你、你永远砍不到它」，而数据层看不出因果。
     */
    // 近战：无 muzzleOffset / localStart / tracer / automatic / scan（枪专属字段）
    entityDamage: MELEE_DAMAGE, entityRange: 6, melee: true,
    hitSound: 'emp_activated', hitVolume: 0.6,
    /**
     * 视图模型挥砍动画时长（秒）。**唯一权威**：文件头 `SWORD_SWING_SECONDS`
     * （`view-weapon.js` 的 `_swingDuration` 由 `onShot()` 从这里读）。
     *
     * 用户 2026-11-08：「挥刀的时间减少为原来的四分之三」⇒ 0.3 × 3/4 = **0.225**。
     * 只改时长，`strikeEnd`（两段时间分配比例）与 `SWORD_SWING_CURVES`（缓动形状）不变 ——
     * 与 v2.74 定的口径一致：「调手感只动幅度/时间，不顺手改缓动」。
     */
    swingSeconds: SWORD_SWING_SECONDS,
    /**
     * 挥砍：**向前劈劈砍**（用户 2026-11-06：「你要向前挥刀，不是向左摆刀」）。
     *
     * 轴 = **相机 X（屏幕水平轴）**，支点 = `swingPivot`（剑柄）：
     *   · 负向旋转 = 剑尖**向前下方**砍出（实测剑尖相机 z 从 −1.87 推到 −2.99，即远离相机）
     *   · 剑柄在相机空间钉死不动（始终在屏幕下方外）
     *   · **不绕剑身长轴自转**（没有 wrist 项）——用户澄清「剑体不绕着剑柄的方向的轴旋转」
     *
     * ⚠️ 方向不能弄反：正向旋转会把剑尖朝**镜头**翻过来（tipZ 从 −0.77 到 +0.72，穿过相机平面），
     * 屏幕坐标会炸到 (3127, −220) 这种离谱值。只有负向是「向前砍」。
     *
     * **只有两段**：前 `strikeEnd` 劈出，之后沿原路收回。
     * `arc` 标定：`-0.9` 时剑尖 (864,434) 距准心 236px 且整把剑在屏内；更深会让剑尖甩出屏底。
     */
    swing: {
      /** 挥砍段占比：前 65% 劈下去，后 35% 沿原路收回 */
      strikeEnd: 0.25,
      /**
       * 向前劈砍幅度（弧度，绕相机 X 轴，负 = 剑尖向前下方砍出）。
       *
       * 用户 2026-11-06：「批砍的幅度想加大一些……我想做到更使劲砍一些」，随即明确裁定：
       * **「你只改幅度……时间、缓动、其他啥都别改」** —— 所以只动这个数，
       * `strikeEnd` / `swingSeconds` / 曲线形状（`view-weapon.js` 的 SWORD_SWING_CURVES）全部保持不变。
       *
       * 标定：−1.15（劈到约 60°）→ **−1.55**（劈到约 90°），等比放大 1.35×。
       * 实测最远点剑尖 y 从 478 压到 **~630**、tipZ −2.687 → −2.78，即「劈得更深」；
       * 再深（1.75× ≈ −2.01）剑尖会甩到 y=783 并逼近屏底，且距准心恶化到 445px。
       */
      arc: -2.95,
      /**
       * 挥扫幅度（弧度，绕**相机 Y 轴** = 垂直轴，正 = 剑尖向左扫）。
       *
       * 用户 2026-11-06：「挥剑的时候，剑头有一个向左挥的效果，而不是纯纯向前劈，
       * 挥刀过程中有一个向左挥扫的动作，然后挥刀到最远处再返回」。
       *
       * ⚠️ 这是**旋转**而不是平移（上一版 `shift` 是纯平移，剑身姿态不变，
       * 看起来就是「整把剑横着挪过去」）。绕垂直轴偏航才是真正的挥扫：
       * 剑尖划弧、剑柄几乎不动，且剑身在空间里真的掉转了方向。
       *
       * 与 `arc` 共用同一条 `amount` 曲线，合成 `dR = R_y(amount·yaw) · R_x(amount·arc)`：
       * 先按 amount 向前劈，同时按 amount 向左扫 —— 即「边向前边向左划弧」。
       * 实测（`arc=-1.35`、`yaw=0.8`）剑尖：(1058,174) → 距准心最近 **81px** → (580,574)，
       * 横向左移 478px、向前推进 1.47 格（tipZ −1.331 → −2.799），剑柄只漂 66px。
       */
      yaw: 0.4,
      /**
       * 劈砍过程中的**左移量**（格，相机空间 x，负 = 屏幕左）。
       *
       * 用户 2026-11-06 第二轮问「为什么把 shift 去掉了」，并指出这就是左移参数：
       * 它和 `yaw` 并不互斥 —— `yaw` 负责让剑尖**划弧扫过去**（旋转，剑身真掉方向），
       * `shift` 负责把整个挥扫区域**递向左**（平移），包括剑柄一起左移。
       * 两者叠加才是「先左移到位、再向左挥扫」。
       *
       * 与 `arc`/`yaw` 共用同一条 `amount` 曲线：静止 0 → 劈到最深处最大 → 收回归 0。
       * 装配顺序（view-weapon.js）：`M = T(shift·amount) · R_y(·) · R_x(·) · baseM · T(c)`
       * —— 平移在**最外层**，所以是在相机空间直接左移，不改变旋转支点的行为。
       */
      shift: -1.5,
    },
    /**
     * 击退距离（格）。用户：「挨了一剑后，如果没死的话，就往后退一小步」。
     *
     * 0.4 格的标定依据：丧尸追击速度 1.2 格/秒 ⇒ 0.4 格 = 它 0.33 秒的行程，
     * 看得见「被推开」又不会像瞬移；且小于丧尸排斥半径 `ZOMBIE_SEPARATION.minDistance`(1.2)，
     * 不会把两只丧尸一次击退到互相排斥的阈值外造成连锁推挤。
     */
    knockbackDistance: 0.9,
    /**
     * 蓄力大招 Storm Lance（v3.20，用户 2026-11-19）。
     *
     * 用户原话：「长按鼠标后松开时触发这个特效，短按鼠标就是普通的挥剑攻击……掉血的幅度
     * 等同于被炸弹炸到的效果。」实玩 Nova Beam 后改口径：「干脆改成 storm lance 算了，
     * 这个是最简单的特效……我们从最简单的开始实现。」
     * 视觉来自上游 `ThunderAbility.js` + `LightningMaterial.js`（**2 个 pass**，零贴图）。
     *
     * ## 五条用户裁定
     * ① 伤害 = **每个实体扣一次 50** ⇒ `damage` 派生自 `EXPLOSION_DAMAGE`（红线 1）；
     * ② **不破坏方块**（与剑一致，遇墙按 DDA 截断）；
     * ③ 不做调参坞，只加准心蓄力环；
     * ④ **按下 1 秒后才开始蓄力，蓄力 1 秒**（总 2s）—— 静默期零蓄力视觉，
     *    否则「我只需要挥刀的时候也会触发蓄力的动画，画面就太乱了」；
     * ⑤ **碰到实体立即在该处爆炸**，不穿身炸到后面的方块上。
     *
     * ## `cooldown = 2.0` 是推导出来的，不是拍的
     * 释放后总视觉时长 = travel(`range/speed`) + hold + fade
     *   = 24/105 + 0.45 + 0.5 = **1.179s**
     * 两次施法最少间隔 = `chargeDelaySeconds + chargeSeconds` = **2.0s**。
     * `2.0 > 1.179` ⇒ **两道闪电在时间上不可能重叠** ⇒ 渲染器只需 **1 个槽位**。
     * ⚠️ 这条推导是**载荷性的**：抬 `range` 或 `holdSeconds` 会让总时长超过 2.0s，
     * 必须同时抬冷却或改多槽位。`test-storm-lance.js` 用关系式钉住它。
     *
     * ## 单发伤害与剑相同，价值在射程与范围
     * 50 伤害 / 24 格 / 一次打多个；蓄力 2s + 冷却 2s ⇒ 4 秒一发 = 12.5 DPS，
     * 远低于剑的 100 DPS。它是「安全距离的范围清场」，不是「更强的单体输出」。
     */
    stormLance: {
      /**
       * 按下后的**静默期**（秒）。这段时间只挥刀，**零蓄力视觉**。
       * 用户：「按下一秒后开始启动蓄力……不然我只需要挥刀的时候也会触发蓄力的动画」。
       */
      chargeDelaySeconds: 1.0,
      /** 蓄力时长（秒）—— 静默期之后再蓄 1 秒，总计按下 2 秒 */
      chargeSeconds: 1.0,
      /** 最远射程（格）—— 上游 `settings.thunder.range` */
      range: 24,
      /**  strike 前沿推进速度（格/秒）—— 上游 `speed` */
      speed: 105,
      /** 命中后保持（秒）—— 上游 `lifetime` */
      holdSeconds: 0.45,
      /** 熄灭（秒）—— 上游 `fadeTime` */
      fadeSeconds: 0.5,
      /** 施法冷却（秒）—— 推导见上 */
      cooldown: 2.0,
      /** 每个实体的伤害 = 一颗炸弹（红线 1：派生不复制） */
      damage: EXPLOSION_DAMAGE,
      /** 远端束半宽（格）—— 上游 `spread`；同时是十字射线的偏移量 */
      radius: 0.75,
      /**
       * 出射点相对相机的偏移 `[right, up, forward]`（格）。
       * ⚠️ 不用上游的 `handHeight/endHeight`（那是离地板的绝对米数，本仓地形起伏）。
       */
      handOffset: [0.28, -0.22, 0.55],
      /** 蓄力起手音（既有素材，零新增） */
      chargeSound: 'emp_activated', chargeVolume: 0.3,
      /** 蓄满提示音（既有素材）—— 玩家不看环也能知道 2 秒到了 */
      readySound: 'gun_load', readyVolume: 0.4,
      /** 释放音（既有素材） */
      fireSound: 'dragon_fire', fireVolume: 0.5,
      /** 落点音（既有素材，与 TNT 爆炸同一条） */
      impactSound: 'explosion', impactVolume: 0.4,
    },
    /**
     * 第三秒大招 Cinder Fall（v3.21，用户 2026-11-19）。
     *
     * 用户原话：「按住第一秒时只计时不蓄力，按到第二秒时松开是发送 storm lance 动作，
     * 按到第三秒时发出时，执行 cinder fall 的攻击动作，**蓄力球跟 storm lance 一样**」
     * 「扔出去的球只要碰到实体方块（和 storm lance 一样）或者碰到丧尸或者 boss 都爆炸」。
     *
     * 视觉来自上游 `MeteorAbility.js` + `MeteorMaterial.js`（`ELEMENT_META.meteor.label`
     * = 'Cinder Fall'）。**只移植身份三件**：程序化岩石 + 火焰光晕（照火球贴图手法）
     * + 落点爆壳/冲击环/碎块。上游的体积火焰 raymarch（35 步/像素）、熔岩裂缝网络、
     * 焦痕贴花、动态光、震屏闪白**全部不做**（用户既有裁定「从最简单的开始」）。
     *
     * ## 阶段门：「进入那一秒就能发」（用户在两个读法里明确选了它）
     * 1~2s 松手 → Storm Lance；≥2s 松手 → Cinder Fall。**不必蓄满**。
     * ⇒ Storm Lance 最快 1 秒就能发（v3.20 必须蓄满 2s），这是用户裁定的新手感。
     *
     * ## 与 Storm Lance 的分工（三者不重叠）
     * 剑 = 贴身单体 100 DPS；Storm Lance = 直线穿透多个；Cinder Fall = **范围清场**
     * （落点半径 4 格内全部实体各扣 50）。8.3 DPS 单体，价值在范围与抛物线的越过掩体。
     */
    cinderFall: {
      /** 第二段蓄力时长（秒）—— 第三秒。第一段（静默 1s + 蓄力 1s）沿用 stormLance */
      chargeSeconds: 1.0,
      /** 最远射程（格）—— 上游 `settings.meteor.range` */
      range: 20,
      /**
       * 飞行速度（格/秒）。上游 21，本仓取 18：地形起伏 + 逐步判定的步长更稳
       * （18 × 0.2s 尖峰 = 3.6 格，判定线段取本步实际穿越段故仍不穿墙）。
       */
      speed: 18,
      /**
       * 中段拱起（格）。上游 `arc` 2.6 是**平地沙盒**（地板恒 y=0）的量；
       * 本仓地形起伏，取 1.5 让抛物线读得出来又不至于飞过山头。
       * ⚠️ 它是**叠加在 origin→target 直线上的拱起**，不是独立弹道 ——
       * 故仰视/俯视时末端仍落在准心瞄准点（瞄准手感不变）。
       */
      arc: 1.5,
      /** 拱起形状指数（上游 `arcCurve`，<1 压平顶部） */
      arcCurve: 0.85,
      /** 岩石半径 = 命中盒半边长（格）。上游 0.8，本仓略小 */
      radius: 0.5,
      /** 自旋速率（弧度/秒）—— 上游 `spin` */
      spin: 3.4,
      /**
       * 飞满瞄准点后的**重力下落**（格/秒²）。
       *
       * ⚠️⚠️ **用户 2026-11-19：「火球要求碰到地面才爆炸，而不是空中爆炸」**。
       * 旧口径在瞄准点 `end-of-flight` 自爆，实测离地 **4.76 格**（平视）/
       * **10.39 格**（仰视）—— 准心没指到方块时就在半空炸了。
       * ⇒ 抵达瞄准点后转自由落体（水平速度保留），**碰撞判定完全不变**
       * （方块/丧尸/Boss 照旧），故落地自然就是 `reason='block'`。
       *
       * 取 24（比玩家重力略重）：岩石是「扔出去的重物」，不是飘的叶子。
       * ⚠️ **不得复用 `block-hit-fx` 的 `DEBRIS_GRAVITY=18`**：那是碎块观感常量
       * （枪击/死亡爆散/砸击共享），改它会连带改三处手感。
       */
      fallGravity: 24,
      /**
       * 下落段的**最长时长**（秒）—— 兜底，防「未加载列 / 掉出世界底」时岩石永不回收。
       *
       * ⚠️ 它**不是**「到点就在空中炸」：超时给 `void`（静默消失，无爆炸）。
       * 世界总高 128 格，从 y=96 自由落体到底 ≈ 3.3s ⇒ 取 5s 足够覆盖任何真实地形，
       * 正常玩法永远走不到它（落地只需 0.3~1.5s）。
       */
      fallTimeoutSeconds: 5,
      /**
       * 施法冷却（秒）—— **推导出来的，不是拍的**：
       *   飞行 range/speed = 20/18 = 1.111s；落点余烬保守取 1.5s
       *   ⇒ 单次最长视觉 ≈ 2.611s
       *   最小施法间隔 = chargeDelay(1) + charge(1) + charge2(1) = 3.0s
       *   3.0 > 2.611 ⇒ **落点特效单槽成立**（岩石本体是实体，另用实例池）。
       * ⚠️ 载荷性：抬 range / 降 speed / 抬余烬寿命必须同步抬冷却或改多槽。
       * `test-cinder-fall.js` 用关系式钉住它。
       */
      cooldown: 3.0,
      /** 每个实体的伤害 = 一颗炸弹（红线 1：派生不复制） */
      damage: EXPLOSION_DAMAGE,
      /** 落点溅射半径（格）= 炸弹的伤害半径（红线 1：派生不复制） */
      blastRadius: EXPLOSION_DAMAGE_RADIUS,
      /**
       * 岩石渲染池容量。冷却 3.0s、单发最长飞 1.111s ⇒ 理论同时最多 1 发；
       * 取 4 = 4 倍余量（照 `FIREBALL.poolSize` 对理论峰值留 3 倍余量的手法）。
       * 装不下时回收最早 slot，形态是「岩石半路消失」（静默），故留足。
       */
      poolSize: 4,
      /**
       * 落点碎块数（上游 `chunkCount` 18）。**复用 `block-hit-fx` 碎块池**，不新开池。
       * ⚠️ 池账（容量 `IMPACT_FX.debris.maxActive` = 128）：
       *   Cinder 18 + 焰魔死亡爆散 32 + 焰魔砸击圆环 42 = **92 ≤ 128** ✓
       * 抬这个数必须重算该账 —— 超池会 FIFO 绕回，观感「只炸出半边」且静默。
       */
      debrisCount: 18,
      /**
       * 出射点相对相机的偏移 `[right, up, forward]`（格）。
       * **与 stormLance 同一个手点** —— 两招共用蓄力球，出射点分裂会让球在手里
       * 而岩石从别处飞出。⚠️ 不用上游 `handHeight/endHeight`（离地板绝对米数）。
       */
      handOffset: [0.28, -0.22, 0.55],
      /** 第二段起手音（既有素材，零新增） */
      chargeSound: 'emp_activated', chargeVolume: 0.3,
      /** 第二段蓄满提示音（既有素材） */
      readySound: 'gun_load', readyVolume: 0.4,
      /** 抛出音（既有素材，与飞龙喷火球同一条） */
      fireSound: 'dragon_fire', fireVolume: 0.5,
      /** 落点音（既有素材，与 TNT 爆炸同一条） */
      impactSound: 'explosion', impactVolume: 0.4,
    },
  },
});
