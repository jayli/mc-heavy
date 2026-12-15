# 炮塔枪口火光（复用星芒材质，一闪 45ms）

日期：2026-12-15 · 状态：待批准

## 1. 意图与为什么

用户 2026-12-15：「我想给炮塔发射炮弹的时候加一个枪口火焰的效果，你设计一下帮我加上」。
问过效果样式，用户选**星芒火光**（不是「星芒 + 火星」、也不是「星芒 + 炮口十字焰」）：
复用士兵同款星芒材质，世界空间 billboard，一闪 45ms，**不加火星**。

## 2. 现状（读代码确认）

- 炮塔开火的唯一路径：`TurretController.update()` 判定开火 → `_onFire(m.position, m.direction, id)`
  → `Game.fireProjectile()`（spawn 弹丸实体 + 播 `carbine_bullet` 音效）。
- 炮口世界坐标与方向来自 `controller.muzzle()`：pivot + 方向 × `TURRET.muzzleOffsetZ`(3.5)，
  正好在炮管最前端；炮管截面约 **0.56 格宽**（烘焙产物 `barrel` bbox x±0.28 / y±0.27 / z 1.59~3.50）。
- 火光材质唯一权威：`render/muzzle-flash-material.js` 的 `createMuzzleFlashMaterial({ depthTest })`
  （KV-9 / 士兵 / 手枪共用一份，已过像素实测）。
- 已有池：
  - `render/soldier-muzzle-fx.js` 的 `SoldierMuzzleFx`：世界空间星芒（star + 2 片 blade），
    寿命 45ms、容量 4、`depthTest` 默认 false；`fire(position, nowMs, cameraQuat)`。
  - `render/gun-muzzle-fx.js` 的 `GunMuzzleFx`：星芒挂在**相机空间**（w/ 火星）——
    不适用：炮塔在世界里，不跟玩家镜头走。
- 炮塔节奏（`TURRET`）：轮内相邻两发 105ms、一轮 2~4 发、轮间 1000~1500ms；
  最多 20 个炮塔（`TURRET.maxTurrets`）。**105ms > 45ms 火光寿命** ⇒ 每个炮塔同时最多
  1 个火光 ⇒ 池容量 = 20。

## 3. 方案取舍（Approaches）

- **A（选定）泛化 `SoldierMuzzleFx` 池**：加可选构造参数（`flashSize` / `depthTest` /
  `renderOrder` / `withBlades`，缺省逐位保持现值），炮塔在 `game.js` 另建一个实例，
  开火时 `fire(position, nowMs, camera.quaternion)`。
  优点：池实现与 shader 只有一份（红线 1），不新建渲染类、不改任何 shader、士兵零回归。
- B 新建独立 `TurretMuzzleFx`：否决 —— 复制池实现 = 第二份权威，两处必漂移。
- C 复用带火星的 `GunMuzzleFx`：否决 —— 星芒锚点是相机空间；且用户明确不要火星。

## 4. 设计（含我自己拿的主意）

| 项 | 值 / 做法 | 理由 |
|---|---|---|
| 常量 | `turret-config.js` 新增 `TURRET_MUZZLE_FX`：`flashSize: 0.8`、`depthTest: true`、`renderOrder: 31` | 与 `TURRET` 同文件（three-free、同构层已有先例），容量派生 `TURRET.maxTurrets` |
| 尺寸 | `flashSize 0.8`（观感旋钮，非冻结） | 炮管宽 0.56 格；手枪 0.24 是枪口量级，炮塔用 0.24 太小 |
| 遮挡 | `depthTest: true` | 同手枪/加特林实测结论（火光锚点在炮管最前端，须被炮管遮挡，不得盖住炮口） |
| 结构 | 只要 1 片星芒（`withBlades: false`） | 用户选「星芒火光」而非「炮口十字焰」 |
| 位置 | `fire(position, ...)` 用 `controller.muzzle().position`（= 弹丸出生点） | 同源，不引入额外偏移；实玩嫌被炮口挡太多再加观感旋钮 |
| 朝向 | `camera.quaternion` billboard（同士兵） | 星芒径向对称，无需按炮管朝向摆 |
| 触发 | `Game.fireProjectile(position, direction, turretId, nowMs = performance.now())` 内调 `this.turretMuzzleFx?.fire(position, nowMs, this.camera.quaternion)` | 与弹丸 spawn、开火音效同处；可选 `nowMs` 参数供单测注入 |
| 实例 | `game.js` 新建 `this.turretMuzzleFx = new SoldierMuzzleFx({ scene, capacity: TURRET.maxTurrets, ...TURRET_MUZZLE_FX })` | 士兵实例（容量 4、缺省参数）逐位不变 |
| 更新 | 帧循环 `this.turretMuzzleFx?.update(nowMs)`（与 `soldierMuzzleFx.update` 同段） | 到期隐藏，空载 20 个 group 全 `visible=false` |
| 反射 | `_renderWaterReflection` 的 hidden 名单加 `turretMuzzleFx.meshes` | 同 `gunMuzzleFx` 先例：省反射 pass draw call、镜像相机观感未标定 |
| 释放 | `game.js` dispose 加 `this.turretMuzzleFx?.dispose()` | 与 `soldierMuzzleFx` 同处 |

**刻意不做**：火星；blade/十字焰；炮口动态点光源（本仓 unlit）；音效（已有 `carbine_bullet`）；
改炮管/弹丸/连发节奏；士兵、手枪、加特林、KV-9 的任何改动；新贴图/烘焙产物。

## 5. 验证口径（往计划里落）

1. 新增单测 `src/tests/test-turret-muzzle-fx.js`（Tier 1）：池容量 20 / 开火当场点亮（同步立刻
   取样，短命特效不许 `await`）/ 位置逐位等于炮口 / 寿命 45ms 到期回收 / 独立 uniform /
   无 blade（只 1 个星芒 mesh）/ depthTest=true / dispose 摘干净 / 士兵缺省零回归 /
   材质复用共用工厂（源码文本断言）。
2. 新增或扩展 spec（entity 档，Tier 4 像素）：真实炮塔开火 → 火光出现在炮口；像素可见增量
   （先藏宿主同色特效）；先写断言真红再实现。
3. `npm run check`；Node 轻档单测；消费方 spec（turrets / turret-render / 像素 spec）。
4. 负向注入逐条验真红（`edit` 注入 + 读回确认 + `cp` 还原，不用 `git checkout`）。
5. 不跑 `npm test` 全套（不是全局基础设施）；不跑 bench（不碰热路径，空载 draw call 回基线）。

## 6. 留给实施者

- `withBlades: false` 时池的 `meshes` 长度 = capacity（每 slot 一个 group）；仍须
  `frustumCulled=false`、`castShadow/receiveShadow=false`、`renderOrder=31`。
- 观感旋钮（实玩可调）：`flashSize`（0.8）、是否加重前移、寿命取 45ms 同档。
