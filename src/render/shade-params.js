// src/render/shade-params.js — 光影地板/强度/半球的**标定常量权威**（three-free 纯数据）
//
// ## 为什么单独成模块（v3.44）
//
// 这三个常量原本住在 `sun-shade.js`（floor/intensity）与 `hemi-shade.js`（ground）。
// v3.44 把它们做成 per-style uniform 后，`daynight.js` 的 `_apply` 需要读它们做**缺省回落**。
// 但 `sun-shade.js` 在模块顶层就要读 `VISUAL_STYLES.noon.sunDirection` 来派生 `NOON_SUN_DIR`
// ⇒ 若 `daynight.js` 反过来 import `sun-shade.js`，就是**循环初始化**：
//
//   ReferenceError: Cannot access 'VISUAL_STYLES' before initialization
//
// （已实测，不是推断。）
//
// 处置：把三个**纯数值**搬到本模块，两边都从这里读 ⇒ 依赖变成单向
//   shade-params ← sun-shade / hemi-shade / daynight
// 权威仍只有一份（红线 1），且本模块不 import 任何东西 ⇒ 不可能成环。
//
// ⚠️ `sun-shade.js` / `hemi-shade.js` 继续 **re-export** 这三个常量：
// 既有 16 处调用方（含单测与 materials.js）的 import 路径一字不动。

/**
 * 影区 / 背光面的环境地板。同时是太阳项的环境地板（`SUN_AMBIENT`）。
 *
 * **取值 0.38（v1.70，用户拍板的实测标定值）**。
 *
 * 历史：v1.58 取 0.5，依据是 mc-lite 的 `ambient/(ambient + sun·NdotL)`
 * = 2.3/(2.3 + 3.2×0.8) = 0.4733 → 四舍五入 0.5。但那个推导回答的是「mc-lite 的影区
 * 有多亮」，而不是「本仓该有多亮」—— mc-lite 的材质是受光的 `MeshStandardNodeMaterial`，
 * 而本仓是 unlit 管线，两边暗部基准不同（同 v1.45 的 `shadow.radius` 教训）。
 *
 * 0.38 的实测依据（960×540，`style=noon`，真实世界，16 组扫描）：
 *   · 暗部 p5：52（地板 0.5）→ **29**（地板 0.38）→ 22（地板 0.28，已发闷）
 *   · 对比跨度 p95−p5：163 → **183**
 *   · 迎光/背光比：1.302 → **1.46**
 * 0.28 的暗部更黑但影区内都会发闷，0.38 是「拉开动态范围」与「暗部不死黑」的交点。
 *
 * ⚠️ v3.44 起它是**缺省值**：「普通」档用 per-style 的 `shadowFloor`（v3.53 实调为 0.399），
 * 其余四档与自动循环回落到这里 ⇒ 逐位零回归。
 */
export const SHADOW_FLOOR = 0.38;

/** 太阳项的环境地板 —— **恒等于 SHADOW_FLOOR**（同一语义）。 */
export const SUN_AMBIENT = SHADOW_FLOOR;

/**
 * 正午太阳方向的 y 分量（归一化后 = 0.8）。
 *
 * ⚠️ **为什么在这里写 0.8 而不是从 VISUAL_STYLES 派生**：那正是造成循环初始化的那条边。
 * 这个值不是「第二份权威」——它是 `VISUAL_STYLES.noon.sunDirection = [0, 0.8, 0.6]`
 * 归一化后的 y 分量，而 `sun-shade.js` 仍从风格表派生 `NOON_SUN_DIR` 并**断言两者相等**
 * （`test-sun-shade.js` 的既有派生断言 + 本模块的一致性断言）。
 * 改风格表太阳方向时那条断言会立刻真红，不会静默漂移。
 */
export const NOON_SUN_Y_FOR_INTENSITY = 0.8;

/**
 * 太阳强度。取 `(1 − SUN_AMBIENT) / noonSunY` 是**唯一**能让
 * `SUN_AMBIENT + SUN_INTENSITY × noonSunY ≡ 1.0` 成立的取值 —— 也就是
 * **正午顶面亮度恒等于 v1.57 的 1.0**（零回归不变式）。
 *
 * 落地值（地板 0.38 → 强度 0.775；noon，strength=1，无阴影）：
 * 顶面 1.000（**不变**）/ +Z 0.845 / ±X 0.380 / −Z、−X 0.380。
 *
 * ⚠️ v3.44 起它是**缺省值**：「普通」档用 per-style 的 `sunIntensity`（v3.53 实调为 1.282）。
 */
export const SUN_INTENSITY = (1 - SUN_AMBIENT) / NOON_SUN_Y_FOR_INTENSITY;

/**
 * 朝下面收到的环境光相对朝上面的比例。0 = 底面全黑，1 = 关闭半球光。
 *
 * 取值 0.6 的依据：实测 ground=0.2 时朝下面亮度 −56%（97.1 → 42.8）而朝上面逐位不变。
 * 0.6 是「明显但不夸张」的中档 —— 底面 60% 天空光，符合室外地面反照率
 * （草地/石地约 0.2~0.4 反射率叠加多次弹射后的经验量级）。
 *
 * ⚠️ v3.44 起它是**缺省值**：「普通」档用 per-style 的 `hemiGround`（0.12）。
 */
export const HEMI_GROUND = 0.6;

/**
 * 阴影接收端沿**面法线**的偏移量（格）—— 消除 VSM 在深度不连续处的假阴影。
 *
 * ## 为什么需要它（2026-12-10 用户实玩：沙漠台阶立面底部的「鱼鳞黑影」）
 *
 * 实测复现（seed 6409090，`346.9/4.0/-555.8` 后退 8 格、面朝西）：一步台阶的 +X 立面
 * 底部出现一条本不该有的暗带，立面底部/上部亮度比 **0.552~0.558**（无暗带时 0.853~0.888）。
 * 判定为 **VSM 阴影贴图的假阴影**（不是 AO）：
 *   · 位置不动，只 `shadow.needsUpdate = true` 重渲阴影贴图 ⇒ 暗带立刻出现（0.867 → 0.546）
 *   · 后退 0~5 格无暗带、≥6 格出现 —— 正是 `game.js` 的「移动超 5 格才重定位光源」阈值
 *   · `uShadowStrength=0` / 关阴影 / `uSunStrength=0` / `radius=0` 四种关法都让暗带消失
 *
 * 「普通」档显形、「正午」免疫不是色调映射问题：阴影只作用在直射项，该立面法线 +X，
 *   · 正午太阳 `(0,0.8,0.6)` → N·L = **0** ⇒ 直射项恒 0 ⇒ `shadowKill` 乘什么都一样
 *     （CPU 复算影内/受光 = **1.000**）
 *   · 普通太阳 `(0.776,0.536,0.332)` → N·L = 0.776 ⇒ 影内/受光 = **0.220**
 *   已验证因果链：正午档只把太阳方向换成普通那组，暗带立刻出现（0.559）。
 *
 * ## 为什么不能用 three 内置的 `shadow.normalBias`
 *
 * 本仓体素几何只有 `position / uv / packed` 三个属性，**没有 `normal`**。three 的
 * `normalLocal` 在缺属性时**静默返回常量 `vec3(0,1,0)`** 并 warn
 * （`vendor/three/three.webgpu.js:15277`）⇒ `normalWorld × normalBias` 恒为**世界向上**偏移，
 * 对 +X 立面零作用。实测内置扫描：0 → 0.558 / 0.048（mc-lite 原值）→ 0.641 / 0.5 → 0.865 ——
 * 数值上「有效」，但靠的是把整个采样点**往上抬 0.5 格**（地面阴影整体平移），不是法线偏移。
 *
 * 补 `normal` 属性这条路堵死：pitfalls 已记「新增 float 属性会撞 200MiB 的 gpuVertexBytes 门
 * （实测 193.83 → 219.68）」（v3.89 容量 ×3 后 581.50 → 659.04，仍破 600 MiB 门，结论不变）。
 *
 * ## 实现
 *
 * 消费方是 `materials.js` 的 `material.receivedShadowPositionNode`（three 官方接收端覆盖入口，
 * `three.webgpu.js:44202`），偏移方向用**已有的** `faceNormalNode`（packed bit10-12）——
 * **不新增顶点属性**（uniform 走 uniform buffer，gpuVertexBytes 零增量）。
 *
 * ## 取值 **0.45**（2026-12-10 实测标定）
 *
 * 复现点扫描（seed 6409090，`346.9/4.0/-555.8` 后退 8 格、面朝西、2412×1108，
 * 立面底部 0.2 格 ÷ 上部 0.4 格的亮度比；无暗带基线 0.853~0.888）：
 *
 * | offset | 0 | 0.02 | 0.05 | 0.08 | 0.1 | 0.15 | 0.2 | 0.3 | 0.35 | 0.4 | **0.45** | 0.5 | 0.6 |
 * |---|---|---|---|---|---|---|---|---|---|---|---|---|---|
 * | ratio | 0.558 | 0.598 | 0.644 | 0.684 | 0.709 | 0.760 | 0.793 | 0.833 | 0.847 | 0.856 | **0.865** | 0.865 | 0.865 |
 *
 * **0.45 已饱和**（0.5 / 0.6 逐位相同）⇒ 再往上无收益。实图确认：offset=0 时立面底部
 * 有明显鱼鳞暗带，0.3 起已基本消失。
 *
 * ### 真实阴影的缩进代价（实测，方案 2 固有）
 *
 * 高空平台 + 3 格石柱（照 `tests/sun-shadow.spec.mjs` 的 `setupShadowPlatform`），
 * normal 太阳 tan(elev) = 0.536/0.844 = 0.635 ⇒ 理论影长 (3 − offset)/0.635：
 *
 * | offset | 0 | 0.15 | 0.3 | **0.45** | 0.6 |
 * |---|---|---|---|---|---|
 * | 实测影长（格） | 6.25 | 6.25 | 5.2 | **4.85** | 4.85 |
 * | 理论影长（格） | 4.72 | 4.49 | 4.25 | **4.02** | 3.78 |
 *
 * 影长随 offset 缩进并在 0.45 饱和（与假阴影同一饱和点）。实测比理论长约 0.8~1.5 格
 * （VSM 半影 + stone 贴图噪声使半深边界偏外），但**缩进趋势与理论一致**。
 * ⚠️ 上述影长剖面在影区内有 84~116 的抖动（stone 贴图噪声污染半深判据），
 * 绝对值精度有限，**只能当趋势看**；判据的有效性靠「offset=0 复现假阴影」这一负向对照。
 *
 * ### 已知风险
 *
 * ⚠️ `receivedShadowPositionNode` 会关掉 three 的 highPrecision 分支
 * （`three.webgpu.js:45144` 的条件含它）⇒ 阴影坐标 64-bit → 32-bit。
 * 由五个像素档 spec 兜（见 `.pi/plans/2026-12-10-shadow-normal-offset-fix.md`）。
 */
export const SHADOW_NORMAL_OFFSET = 0.45;