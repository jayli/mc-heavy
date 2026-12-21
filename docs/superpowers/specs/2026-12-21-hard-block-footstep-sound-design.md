# 硬质地表跑动脚步声（石头 / 木头 / 金属 / 冰）

日期：2026-12-21 · 状态：已批准实施（用户 2026-12-21 明确要求「请你实现」）

## 1. 意图与为什么

用户 2026-12-21：「我想增加一个 玩家跑步携带的音效，一种是草地、沙漠上跑步的音效，就是现在的音效，
新增一种在木头和石头这类方块上跑步的音效，因为这类材质较硬，所以音效不应当在和在草地沙块等软材质上的
音效……音效文件在：`/Users/bachi/jaylli/mc-heavy/assets/sounds/running-on-hard-block.mp3`」。

现有三档（v3.38）：`water`（入水）→ `wet`（雨天湿地）→ `land`（其余，`running_land.mp3`）。
新增 `hard` 档：站在硬质方块（石头/木头/金属/冰等致密材质）上跑动播 `running-on-hard-block.mp3`，
不再与草地/沙等软质共用 `running_land.mp3`。

## 2. 现状（读代码确认）

- 唯一权威 `src/player/footstep-surface.js`：`footstepSurfaceOf({inWater, onRainWetGround})`
  返回三档枚举；`FOOTSTEP_LOOPS` 表给出 `{id, volume}`；`otherFootstepId(surface)` 给互斥 id。
- 消费方 `Player._updateFootsteps()`（`src/player/player.js`）：每帧读 `viewBob.walking`、
  `physics.inWater`、注入的 `_isRainWetGround()` → 选档 → 停其它路 → `playLoop`。
- 方块材质分类已有唯一权威：`src/voxel/wet-material-data.js` 的 `WET_CLASS`（9 类，按**表面物理**：
  致密度/吸水性）+ `registry.wetClassTable`。`render/rain-shelter.js` 的 `rainWetGround` 就是
  用它判「脚下会不会湿」，并已有「脚底格 ∪ 下一格」两点取样（亚体素碰撞后站在半砖/薄雪上也要取到支撑块）。
- 素材 `running-on-hard-block.mp3`（5.930s / 44.1kHz / 单声道，**零烘焙、零转码**）已在磁盘；
  实测单声道 RMS 0.00999（`running_land` 降混 0.01780，低约 5.0 dB）；步频 ~0.29s/步与
  `running_land` 的 0.30s/步同档；首尾都是低噪（接缝落差 0）⇒ 可直接循环。

## 3. 方案取舍（Approaches）

- **A（选定）硬/软判据复用 `wet-material-data` 的材质分类表**：
  硬质 = `POLISHED / STONE / WOOD / METAL / ICE`；软质 = `SOIL / FABRIC / PLANT`；
  `NONE`（云/玻璃/发光体/装置占位/轨道/引线，混合桶无材质归属）**保底算软质**，保持既有行为。
  优点：零新方块名单（红线 1），新增方块按既有分类自动归位；缺点：`NONE` 里的玻璃按软质处理
  —— 属可接受（用户要的是「木头和石头这类」）。
- B 另立一张「硬质方块名清单」：否决 —— 与 `wet-material-data` 并行的第二份权威，
  新增方块必然漂移（历史上多次踩过「新加方块漏进名单」）。
- C 在 `blocks-data.js` 给每个方块加 `hard:true` 字段：否决 —— 改声明侧、碰方块清单指纹
  的风险面，收益与 A 相同；且分类表本来就是同一根轴。

## 4. 设计

| 项 | 值 / 做法 | 理由 |
|---|---|---|
| 档位 | `FOOTSTEP_SURFACE` 新增 `HARD: 'hard'` | 与既有三档同构 |
| 优先级 | 入水 > 雨天湿地 > 硬质 > 软质陆地 | 用户 2026-11-24 裁定「雨天档开着踩湿地就用 `running_wet`」不得被新档盖掉 |
| 音效 id | `running-on-hard-block`（文件名带连字符，与 `firework-fire` / `single-touch` 同款）| 用户提供文件名，不得改下划线（改了 404 被 preload 的 catch 吞成静默） |
| 音量 | **0.36** | 响度对齐：0.2 × 0.01780 / 0.00999 ≈ 0.356（不沿用 0.2 会比陆地小一半） |
| 硬质判据 | `isHardFootstepBlock(id, registry)` 读 `registry.wetClassTable` + 脚步声专用特例 `HARD_FOOTSTEP_EXCEPTIONS` | 分类表单一权威；特例只影响声音 |
| 脚步声特例 | `HARD_FOOTSTEP_EXCEPTIONS = ['mossy_stone_bricks', 'light_gray_cloth', 'clay']`（用户 2026-12-21） | 这三块湿表面分类不变（雨天外观原样），仅跑步时按硬石块播 |
| 脚下取样 | `footstepHardGround(world, registry, x, y, z)`：脚底格 ∪ 下一格 | 亚体素碰撞（半砖/薄雪）后仍取到支撑块，同 `rainWetGround` 口径 |
| 互斥 | `otherFootstepIds(surface)` 返回**数组**；`FOOTSTEP_LOOP_IDS` 去重清单供停下时全停 | 三路不同素材（wet/hard/land），单个 id 会漏停两路（串音） |
| 预载 | `audio-config.js` 的 `SOUND_IDS` 加 `'running-on-hard-block'` | 漏了 = 不预载 = 静默无声（`check:data` 也钉着文件存在） |
| 注入 | `Player` 不新增构造参数，直接 `this.world` + `this.registry` 调 `footstepHardGround` | Player 已持有两者；不必像 `_isRainWetGround` 那样跨层注入（那条是 render/ 层判据） |
| 缓存 | **不缓存**，每帧两次 `getBlockId` | 按格缓存需要编辑事件清缓存，而 Player 不持有 editor；不做缓存则零失效面 |

**刻意不做**：不烘焙/不转码素材；不改 `running_land` / `running_wet` 的音量与归属；
不改雨天湿地判据；不做「按木材/石料分更多音色」的分化；不动 `check:data` 的既有环节
（素材在 `SOUND_IDS` 里，`[音效]` 环节自动核对磁盘文件）。

## 5. 验证

- Node 单测 `src/tests/test-footstep-surface.js`（21 例）：四档优先级、缺省/非布尔安全失败、
  四音量、互斥 id 列表、`FOOTSTEP_LOOP_IDS`、硬质判据与材质表全集对齐（不写名字白名单）、
  两点取样（半砖/薄雪）、既有 `rainWetGround` 全集不回归。
- E2E `tests/audio-fx.spec.mjs` 新用例「硬质地表」：造 64 格走廊，依次铺 `stone` →
  `grass` → `oak_planks`，真实帧循环跑 40 帧/窗：石头/木板播 `running-on-hard-block`
  （target 0.36、`running_land` 0 帧），草地播 `running_land`（hard 0 帧），停下三路全收。
- 既有「雨天湿地」用例的地面从 `stone` 改 `grass`：旧铺路是硬质，会让「未开档恒 land」
  变成在测「石头该不该响 land」（断言与目的错位，不是放宽阈值）。
- 负向验证（`cp` 副本还原，未用 `git checkout`）：N1 硬质判定恒 true ⇒ 单测 3 红；
  N2 硬质音量改 0.2 ⇒ 单测 1 红；N3 优先级把 hard 提到 wet 之前 ⇒ 优先级例 1 红；
  N4 `player.js` 的 `hardGround` 恒 false ⇒ E2E 真红（石头/木板全回 land）。
