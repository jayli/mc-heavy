# 手枪 / 加特林枪口特效（复用 effect.html 的火星 + 星芒）

日期：2026-12-04 · 状态：待用户实玩验收

## 1. 意图与为什么

用户给了 `~/ttt/a/effect.html`（Three.js WebGL 的 FPS 机枪演示），要求把其中的**枪口粒子特效**
复用到本仓的**手枪**上，放在枪口前面，融进现有的机枪发射特效。

澄清后的三条裁定（`ask_user_question`，2026-12-04）：

| 问题 | 用户选择 |
|---|---|
| 覆盖哪些枪 | **手枪 + 加特林**（MAG7 与 KV-9 一字不动） |
| 枪口出现什么 | **火星 + 枪口星芒火光**（不做屏幕橙闪） |
| 手枪曳光起点在相机后方 0.98 格 | **一起改到实测枪口**（曳光与火星同源） |
| 加特林六管旋转，火光放哪 | **固定不跟枪管转**；具体位置经三轮用户标定，现为「用户调定值与圆心的中点」—— 见 §6b⑤ |
| 火星数量 | **减半**（每发 4~6 颗，不补弹道火星） |

## 2. 现状（实测，不是推断）

- 手枪 / 加特林 / MAG7 开火走 `player._applyWeaponEffect` 的通用分支：
  `tracerRenderer.spawn` + `blockHitFx.spawnFromEffect`，**没有枪口火光、没有枪口火星**。
- KV-9 与士兵已有这两个池，且都过了像素实测：
  - `render/carbine-fx.js` 火花池：条状拉伸（沿速度方向）+ CPU 重力/落地反弹 + additive；
  - `render/muzzle-flash-material.js`：星芒 TSL，**NormalBlending + alpha = gain**
    （亮天空下 additive 必钳白，见 `pitfalls.md`「视图模型 quad 的 uv 口径」）。
- ☠️ **枪口坐标必须含归一化系数**（本轮亲历，`weapon-catalog.js` 文件头已记同一个坑）：
  `WeaponModelLoader._normalize` 在内层 group 上留 `1/maxDim`，而 `ViewWeapon.update`
  每帧把 `node.scale` 覆写成 catalog 的 scale。漏算它会让所有读数小一个数量级
  （首轮误得手枪枪口 `(0.307,-0.841,-0.436)`，屏幕外 y=1297）。

**用真实 `_normalize` + 真实 `ViewWeapon`（举枪走完 120 帧）实测的枪口**（相机空间，1280×720 / fov 73）：

| 枪 | 枪口锚点 | 屏幕 | 依据 |
|---|---|---|---|
| 手枪 | `(0.5250, -0.5631, -1.5133)` | (809, 541) | prim1 最前端面 196 顶点质心，中位半径 0.0619 |
| 加特林 | `(0.489, -0.5254, -1.7621)` | (775, 505) | **用户调定值与枪口圆心的中点**（三轮标定）—— 见 §6b⑤ |
| KV-9（参照） | `(0.1275, -0.1510, -0.8081)` | (717, 451) | `CARBINE_ANCHORS.muzzle` 经 rig 变换 |

三把枪的枪口都在屏幕右下同一块区域 ⇒ 特效可见。

## 3. 方案取舍（Approaches）

### 3.1 火星与星芒从哪来

- **A（选定）复用既有两个池**：火星走 `carbine-fx.js` 的火花池（新增公开薄方法已有
  `spawnSparksAt`），星芒走共用的 `createMuzzleFlashMaterial()`。
  代价：火花池要加一个 `drag` 项（demo 有阻力，KV-9 没有）。
- B 把 demo 的 GLSL 逐字搬成新池：否决 —— 本仓已有等价且过像素实测的实现，
  第二份 shader 就是红线 1 的第二份权威，且 additive 在亮天空必钳白（已实测）。
- C 只加火星不加火光：用户否决（要星芒）。

### 3.2 火星模拟放哪

- **A（选定）新建 `render/gun-muzzle-fx.js` 自持一个小火星池**，与星芒同属一个类。
  理由：demo 的火星有**阻力**（`vel *= 1 - dt*1.7`）而 KV-9 火花池没有；
  给共用池加 per-particle drag 会改动 KV-9/士兵已冻结的 CPU 路径。
  新池复用 `carbine-fx-material.js` 的 `createCarbineSparkMaterial()`（同一份 TSL），
  只是模拟参数不同 ⇒ **材质仍只有一份**。
- B 给 `carbine-fx-config.js` 的火花池加 drag 字段：否决 —— 会让 KV-9/士兵的
  火花轨迹跟着变（它们的实测基线是按无阻力标定的）。

### 3.3 曳光起点

用户选「一起改」。做法：catalog 新增 `muzzleAnchor`（相机空间，实测值），
`localStart` **由它派生**（三分量逐位相等，见 §6b① 的实测修正）⇒ 一份权威。
`muzzleOffset` 同步为锚点本身（它当前无人消费，留着保持字段语义一致）。

## 4. 文件清单

**新增 3 个**

| 文件 | 内容 |
|---|---|
| `src/render/gun-muzzle-fx-config.js` | three-free：`GUN_MUZZLE_FX`（火星 4~6 颗 / 寿命 0.12~0.47s / 重力 7 / 阻力 1.7 / 橙黄 HDR / 星芒尺寸与寿命）+ `gunMuzzleSparkSeeds()` 纯函数 |
| `src/render/gun-muzzle-fx.js` | `GunMuzzleFx`：星芒 quad 池（复用共用材质）+ 火星池（复用共用火花材质，自持带阻力的 CPU 模拟）。空载 `visible=false`、每帧零分配、`clear()` 同时归零计数与 GPU 属性 |
| `src/tests/test-gun-muzzle-fx.js` | Tier 1：常量关系式 / 种子纯函数（注入 rand 可复现）/ 池生命周期 / clear / dispose |

**改 5 个**

| 文件 | 改什么 |
|---|---|
| `src/player/weapons/weapon-catalog.js` | pistol / minigun 各加 `muzzleAnchor`（实测值 + 出处注释），`localStart` 与 `muzzleOffset` 由它派生 |
| `src/player/player.js` | `_applyWeaponEffect` 通用分支：有 `muzzleAnchor` 的枪调 `gunMuzzleFx.fire(...)`；`selectWeapon` **两个分支**都清池 |
| `src/core/game.js` | import / 装配 / 注入 weaponRuntime / 帧循环 update / 反射 hidden / dispose |
| `src/tests/test-weapons.js` | 手枪曳光起点的三个冻结值按新锚点重标（0.98/-0.33/0.3 → 派生值） |
| `tools/test-tiers.mjs` + `src/tests/index.html` | 新单测注册 + 新 spec 归档（`check:data` 双向门） |

**新增 spec**：`tests/gun-muzzle-fx.spec.mjs`（归 entity 档，**7 例**）——
接线（开火即出火光与火星、锚点逐位、曳光同源、切枪两个方向清池、MAG7/KV-9 零命中、
空载回基线）+ Tier 4 像素（星芒是柔光不是白方块、fire 当场上屏、火星可见增量）
+ **GPU 色相身份**（`aCol` 逐颗 r>g>b，不依赖背景 —— 理由见 §6b③）。

**文档**：`docs/pitfalls.md` 新增「手枪/加特林枪口特效」节（八条实测教训）；
`docs/roadmap.md` v3.74 行；`CLAUDE.md` 子系统路由表新增一行（它是 `AGENTS.md` 的符号链接源）。

## 5. 刻意不做

MAG7 与 KV-9 的任何改动；屏幕橙闪 overlay；抛壳；枪口动态点光源（本仓 unlit）；
新增贴图/音效/烘焙产物；加特林火光跟随枪管旋转。

## 6. 验证口径

1. TDD：先写 `test-gun-muzzle-fx.js` 判断言真红，再实现；
2. `npm run check`（arch + data + lint）；
3. Node 轻档 `--only=test-gun-muzzle-fx.js,test-weapons.js,test-carbine-fx.js`；
4. 消费方 spec：`gun-muzzle-fx` / `weapons` / `weapon-view` / `weapons-performance` /
   `carbine` / `carbine-tracer-origin` / `tracer-water-occlusion`；
5. 负向注入逐条验真红（`edit` 注入 + 读回确认 + `cp` 还原，不用 `git checkout`）；
6. **不跑 `npm test` 全套**（不是全局基础设施）；**不跑 bench**（不碰热路径，空载 draw call 回基线）。

## 6b. 实施后的实测修正（三条设计假设被推翻）

① **`localStart` 的 z 不取相反数**。本文§3.3 原写「`[x, y, -z]`」是错的 ——
真实相机基 `forward=(0,0,-1)` 使 `−forward·z = +z`，故 **localStart 三分量逐位等于锚点**。
实测：取相反数时曳光起点落在相机后方，spec 差 **3.0266 = 2×1.5133**。

② **锚点不加后坐**。初版把 `viewWeapon._recoil` 加进锚点，但 `_applyWeaponEffect` 开头已调
`onShot`（它写入本发 recoil），而曳光起点在那之前就算好 ⇒ 加 kick 会偏后 **0.05 格**，
违反「同源」。现口径：两者都取**开火那一刻**的枪口。

③ **火星的暖色判据改读 GPU 颜色属性**。初版想用屏幕像素色比（含「按背景亮度分档」），
实测均零判别力（additive + ACES 使色比随背景飘，r/g 在 1.04~2.19）。
现口径：色相钉 `aCol`（逐颗 r=9 / g∈[2.41,7.64] / b=0.18），像素侧只守可见增量。
详见 `docs/pitfalls.md`「手枪/加特林枪口特效」节。

④ **火光必须开深度测试（v3.74b，用户实玩报告）**。初版直接复用共用材质的
`depthTest = false`，而那是 **KV-9 的口径**（它的火光锚点在枪管后方，需要盖在枪上）。
手枪/加特林的锚点是整把枪最前端 ⇒ 火光压在枪口上（用户截图）。
修法：共用工厂加**可选**参数（缺省 false 逐位不变），只有新特效传 `true`。
**卡宾枪与士兵零改动**（用户明确要求）。像素 A/B：藏枪体 3755 / 修后 1124 / 缺陷态 3894。

⑤ ☠️☠️ **加特林锚点经三轮用户标定，现值 = 用户值与圆心的中点（v3.74c）**。
本文 §2 初版取实测六管环圆心 `(0.478,−0.5508,−1.7242)`（屏幕 y 515.42），
用户指出应为「圆形偏上一点点」= HEAD 里他调定的 `[0.5,−0.5,−1.8]`（y 495.14）；
改回后用户再要求「两者之间二分之一处」⇒ 现值 **`[0.489,−0.5254,−1.7621]`**（y 505.06）。
实现：两端点各写成具名常量，锚点用**表达式**取中点（无第二份权威）。
火光/火星自动跟随（三者同源）。
**通用教训**：凡 HEAD 里已有的位置/姿态常量，先问「推导量还是用户标定量」；
用户给「两者之间」这类相对指令时，把两端都写成具名常量再取中点，判据也写成关系式。

## 7. 留给实施者

- 星芒尺寸初值取 **0.24**（与 KV-9 同尺寸；实测投影半径手枪 38.6px / 加特林 33.9px），
  实玩觉得大再调 —— 这是观感旋钮，不是冻结值。
- 火星初速沿相机 forward，量级取 demo 的 `2~3` 减半后仍保「前冲」观感；
  重力 7 / 阻力 1.7 逐字取 demo（它们是轨迹形状的身份）。