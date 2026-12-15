# 炮塔连发射击与音效调整（2026-12-15）

## 背景与目标

现状：炮塔 `TurretController.update()` 对准目标后每 `TURRET.fireCooldownMs`（500ms）单发一次，
开火音效为 `turret_gun_fire`（音量 0.25）。

用户需求：改为更贴近实战的机枪连发节奏——
- 每轮随机 2 / 3 / 4 连发（均匀随机），例如：啪啪啪，啪啪，啪啪啪啪，啪啪，啪啪啪…
- 每轮连发内部相邻两发间隔 **105ms**（用户确认，与士兵射击 `SOLDIER_SHOT.shotInterval` 同值）
- 两轮连发之间随机间隔 **1000~1500ms**
- 炮塔开火音效改用士兵射击音效 **`carbine_bullet`**（`SOLDIER_FIRE_SOUND`）

## 非目标

- 不改索敌、伤害（`projectileDamage: 34`）、弹速、弹丸判定和炮塔本体渲染/模型。
- 不新增音频素材，不改士兵自身的射击逻辑与音效并发策略。
- 不改世界生成确定性（连发随机属于运行时玩法随机，同士兵命中骰）。

## 追加需求：炮弹外观升级（用户同轮提出）

现状是白色圆柱（半径 0.08 × 长 2.0）模拟炮弹，改为类似卡宾枪发射的曳光弹并带拖尾：

- `src/render/projectile-visual-config.js`（three-free 唯一权威）：颜色/最小半宽沿用
  卡宾枪曳光 `CARBINE_TRACER_FX`；尾长由弹速推导 `TURRET.projectileSpeed × 0.06s = 2.4 格`
  （必须小于 105ms 发间距 4.2 格，否则前后连成一条线）；`renderOrder` 同曳光 2。
- `src/render/projectile-renderer.js`：从白色圆柱 `InstancedMesh` 改为 `InstancedBufferGeometry`
  + TSL additive billboard（同 `carbine-fx-material.js` 的曳光风格）：弹头处最亮、沿
  `−direction` 渐暗；逐帧由实体 position/direction 更新，保留差集驱动 slot、`projectile:pool`
  名称与零弹丸 `visible=false`。⚠️ 尾端不做收窄——实测 5~10 格距离下收窄后尾段半宽低于 1px，
  被光栅化裁掉整段尾巴（只剩头部一小截）。
- `TURRET.projectilePoolSize` 因连发峰值从 64 调为 128（20 炮塔 × 每塔最多 4 发同时在场 = 80，
  向下取 2 的幂 128）。

## 方案选择

**候选 A（采用）：扩展 `TurretController` 为帧驱动连发状态机。**
节奏、门控（有目标 / 已对准 / 未失效）、发射与时钟写回都留在 controller 内；帧循环继续只调
`controller.update(nowMs, dt)`。可注入随机源做确定性单测。

**候选 B：在 `Game._updateTurretControllers` 中排程连发。**
开火门控留在 controller、节奏放到 Game，两处共享目标/对准/冷却状态，单测无法独立覆盖，容易漂移。

**候选 C：`setTimeout` 定时器。**
脱离帧循环与 `nowMs` 时间基准，column 卸载、暂停、测试都不好控；不符合既有纯 `update` 模式。

## 设计细节

### 1. 配置（`src/entities/turrets/turret-config.js`，唯一权威）

新增：

- `burstMinShots: 2`
- `burstMaxShots: 4`（含端点，均匀随机）
- `burstShotIntervalMs: 105`
- `burstGapMinMs: 1000`
- `burstGapMaxMs: 1500`

删除已无消费方的 `fireCooldownMs`（唯一消费点在 controller 与单测，一并更新）。
`projectilePoolSize` 保持 64：新节奏平均射速 ≈ 3 发 / (2×105ms + 1250ms) ≈ 2.05 发/秒，
与旧的 2 发/秒基本持平；峰值超出时渲染池仍按既有语义覆盖最旧（纯视觉），不引入扩容。

### 2. 连发状态机（`src/entities/turrets/turret-controller.js`）

- 构造函数新增可选依赖 `rng = Math.random`（测试注入确定性随机序列）。
- 新增状态：
  - `burstShotsRemaining`：当前轮尚未发射数，0 = 空闲等待下一轮。
  - `nextFireAt`：空闲时 = 下一轮最早开始时间；连发中 = 下一发最早时间。
  - `lastFireAt`：沿用现有 anchor 持久字段，每次实际开火仍写回。
- `update(nowMs, dt)` 保持现有骨架：
  1. 失效早退、朝向插值、无目标门控、yaw/pitch 对准门控全部不变。
  2. 无目标时取消当前轮（`burstShotsRemaining = 0`）并返回 false。
  3. 有目标且对准且 `nowMs >= nextFireAt` 才发射：
     - 空闲开始新一轮：均匀抽取本发数 N ∈ [2,4]，发射首发；剩余 N−1 > 0 时
       `nextFireAt = nowMs + 105`。
     - 连发中：发射一发，剩余数减 1；减到 0 时均匀抽取间隔 G ∈ [1000,1500]，
       `nextFireAt = nowMs + G`；否则 `nextFireAt = nowMs + 105`。
  4. 每次发射继续调 `_onFire(炮口位置, 方向, id)` 与 `writeBackFireClock(nowMs)`。
- 构造时若 `anchor.lastFireAt > 0`，`nextFireAt = lastFireAt + burstGapMinMs`（卸载重载后
  不在旧连发中途续打）；若为 0 则立即可开火。
- 随机抽样对 `rng()` 做 `[0,1)` 钳制与 `Math.floor` 取整（不放宽上界导致越界）。

### 3. 开火音效（`src/core/game.js`）

`Game.fireProjectile()` 中：

```js
this.audioManager?.play(SOLDIER_FIRE_SOUND, SOUND_VOLUMES[SOLDIER_FIRE_SOUND] ?? 0.5);
```

即炮塔开火与士兵开火使用同一个 `carbine_bullet` 音效与同一档音量（0.5）。
`turret_gun_fire` 的素材与 `SOUND_IDS` 条目暂保留，但不再被炮塔播放。
`carbine_bullet` 的既有并发声道上限 6 不变（满了丢弃不排队，遵循既有听感裁定）。

### 4. 测试与验证

- `src/tests/test-turrets.js`：
  - 更新所有依赖 `TURRET.fireCooldownMs` 的旧断言为连发语义。
  - 新增：注入 rng 验证连发发数 ∈ {2,3,4} 的上下边界与抽取；轮内 105ms；轮间
    1000~1500ms 的上下界；多轮连续序列（如 3,2,4）总发数与间隔；无目标/目标消失取消连发；
    既有未对准、失效门控保持。
- `tests/projectiles.spec.mjs`：开火音效请求计数从 `turret_gun_fire` 改为 `carbine_bullet`，
  注释中的 500ms 冷却说明同步更新；其余弹丸命中/回收/无目标不开火断言保持。
- 验证命令（按最小充分集）：`npm run check`、目标单测 `test-turrets.js`、
  `npx playwright test tests/projectiles.spec.mjs`。

## 待确认

无阻塞项；如对音效音量、`turret_gun_fire` 素材去留或连发随机分布有不同偏好，可在实施前调整。
