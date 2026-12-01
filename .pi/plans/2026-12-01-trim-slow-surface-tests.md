# 测试用例清理：删表层 E2E、慢用例挪档、修 zombies 假超时

> 状态：已批准，待实施
> 日期：2026-12-01
> slug：trim-slow-surface-tests

## 一、要解决的问题

回归太慢、用例太琐碎。但**本次实测推翻了「文案测试是耗时大头」这个直觉**：

| 项 | 本次实测（本机，2026-12-01） |
|---|---|
| spec 文件 / 用例 | 127 个 / 643 例；浏览器内单测 159 文件 ≈ 3500 例 |
| `test:ui` 档 137 例 | **11 分 41 秒** |
| `test:entity` 档 302 例 | **1 小时 7 分**（285 绿 / 22 红） |
| 筛出的 15 条「文案/布局/z-index」E2E 全跑 | **32.5 秒**（全绿） |
| 真正的耗时怪物 | `loading-overlay` 慢网络+卡死两条 **198 秒**；`zombies` 六条整档下各自超时 180 秒 = **18 分钟纯等待**；像素负向对照 9 条 **76 秒** |

所以「删文案用例」的实际收益约 **26 秒**，不是分钟级。用户选的三项（删表层 E2E + 挪档 + 修 zombies 假超时）一起做。

## 二、删表层 E2E（12 条，实测省 25.9 秒）

Tier 3（`docs/testing-policy.md` §4.1）：改坏了肉眼立刻可见，且无静默失效路径。

| 文件:行 | 用例 | 实测 |
|---|---|---|
| `crosshair.spec.mjs:3` | 屏幕正中 20×20 十字 | 2.0s |
| `teleport.spec.mjs:39` | 九个按钮同一行不换行 | 2.8s |
| `progress.spec.mjs:288` | 创造台/进度管理方块各行、五按钮不折行 | 3.5s |
| `settings-resolution.spec.mjs:202` | 三列同一大方块、六按钮不折行 | 1.8s |
| `light-tuning.spec.mjs:81` | 三个页签等宽等高、切 Tab 尺寸不变 | 1.8s |
| `enemy-counts.spec.mjs:44` | 六项都在一行（不换行） | 1.8s |
| `enemy-counts.spec.mjs:198` | 窄视口压缩给省略号 | 1.8s |
| `enemy-counts.spec.mjs:283` | 宽视口不缺省 | 1.7s |
| `boss-hint.spec.mjs:298` | 窄屏不换行、不压快捷栏 | 2.8s |
| `player-flight.spec.mjs:129` | 操作说明不撑宽面板 | 2.0s |
| `damage-flash.spec.mjs:184` | z-index = 56 落在 55 与 60 之间 | 2.0s |
| `castle-heal.spec.mjs:332` | 绿边 z-index = 56 | 1.8s |
| `loading-overlay.spec.mjs:82` | favicon 指向 assets/ui/icon.png | 0.23s |

**只删用例，不删文件**（文件级分档清单 `tools/test-tiers.mjs` 保持 127 项，`check:data` 的 `[测试分档]` 双向门不用动）。

### 保留的 3 条（未点名但删了会丢真判据）

| 用例 | 为什么留 |
|---|---|
| `m3-hud.spec.mjs:11` HUD 元素可见 | 「坐标/快捷栏/设置按钮/perf 面板都在」是功能不是文案 |
| `inventory-tooltip.spec.mjs:113` 浮层画在背包之上 | 纯像素判据，`toBeVisible()` 结构上拓不到（v1.93 实测缺陷态全绿） |
| `enemy-arrows.spec.mjs:118` 装配与层级 | 同文件其余 13 条依赖这五个槽位存在 |

## 三、删 Node 单测里「钉字面值」的断言（4 条）

`src/tests/test-ui.js`：按 policy §4.2「钉值 vs 钉不变式」分两类，只删钉值。

**删**
- `创造台按钮文案是导出的单一口径常量`
- `瞬移行的标题与八个按钮文案`
- `环境特效行：标题与两个按钮文案`
- `创造台行/进度管理行标题与进度按钮文案`

**保留（不是文案，是契约）**
- `分辨率行…且与档位值逐项对齐`：删字面值，**保留** `RESOLUTION_LABELS.length === PIXEL_RATIO_MODE_OPTIONS.length`（少一条文案 → 面板按钮显示 `undefined`，静默漂移）
- `浮层的 z-index` / `toast 的 z-index` / `生命系统显示层`：层级不等式是 AGENTS.md「改任一层必须重核」项
- `背包 hover 浮层不拦截鼠标事件`：`pointer-events:none` 载荷性（缺了会 hover 循环闪烁）

净效果：`test:unit` 例数 −4，耗时基本不变（Node 全量 36 秒）。这项是减用例数，不是省时间。

## 四、慢用例挪出日常档（13 类，约省 4.5 分钟）

给用例名加 `@slow`，`run-spec-tier.mjs` 默认传 `--grep-invert @slow`，`npm test` 不传（全跑）。断言一字不改。

| 文件 | 用例 | 实测 |
|---|---|---|
| `loading-overlay.spec.mjs:111` | 慢网络 250KB/s 下必须启动成功 | **138 秒** |
| `loading-overlay.spec.mjs:155` | 真卡住时给诊断与自救按钮 | **60 秒** |
| `ambient-fx.spec.mjs:590/634/657/696/727` | 负向对照 ①②③④⑤ | 9.4s × 5 |
| `cloud-softness.spec.mjs:340/380/588/621` | 负向对照 ①②③④ | 8.6s × 4 |
| `wet-surface.spec.mjs:820/862/886` | 负向对照 ①②③ | ~9s × 3 |
| `puddle-reflect.spec.mjs:246` | 负向：去掉朝向门 | ~9s |

打 `@slow` 的只有负向对照（注入缺陷验证判据有牙齿）这类「开发时该跑、日常回归可缓」的，**不删**。`npm test` 与 `npm run test:pixel` 仍全跑。

**实施落地（与本文原方案不同，更简）**：不新增 `test:pixel:fast`，而是让 `test:X` **默认就是 fast**
（`run-spec-tier.mjs` 自动加 `--grep-invert @slow`），新增 `test:X:all` 恢复全量。
这样「fast / all」只有一处定义，不会出现两个入口语义重叠。

## 五、修 zombies 六条的假超时（根因）

**现象**：`test:entity` 整档里 6 条各超时 180 秒（合计 18 分钟）；其中 2 条单独跑 **38.9 秒全绿**（14.7s / 22.6s）。

**根因**（读代码确认）：六条都用固定墙钟等待推进 AI——
- `zombies.spec.mjs:921` `await new Promise(r => setTimeout(r, 12000))`
- `:1078` / `:1218` `while (performance.now() - t0 < 12000)`
- `:1142` 附近 `while (performance.now() - t0 < 14000)`

丧尸 AI 由 `renderer.setAnimationLoop((nowMs) => …)`（`game.js:1673`）的 `nowMs` 驱动，`ZombieService.update` 里 `_navAccum` 累计到 `aiPeriod = 0.05s` 才跑一拍。整档跑到第 300 例时 Chrome 已累积状态，`setTimeout`/`performance.now` 推进被拖慢，固定 12 秒窗口被拉长过 180 秒 test 超时。而这些 12 秒本可以提前退出：判据 `crossed` 一旦为真就没有理由继续睡。

**改法**：睡满 → 每 100ms 轮询判据，达成即返回，12 秒仍为上限。

```js
const deadline = performance.now() + 12000;
while (performance.now() < deadline) {
  await new Promise((r) => setTimeout(r, 100));
  if (crossedOf(g.zombies.get(id).position)) break;
}
```

**断言一字不改**（`crossed === true` / `endDist < startDist - 2` / `count === 1`）。

六条都改：`:896`、`:1007`、`:1095`、`:1142`、`:1197`、`:1236`。

## 六、改哪些文件

| 文件 | 改动 |
|---|---|
| `tests/crosshair.spec.mjs` 等 11 个 spec | 删 12 条用例（第二节表格） |
| `src/tests/test-ui.js` | 删 4 条钉字面值用例；`分辨率行` 删字面值留长度等式 |
| `tests/loading-overlay.spec.mjs` 等 6 个 spec | 13 类用例名加 `@slow` 前缀（第四节） |
| `tests/zombies.spec.mjs` | 六条的等待改轮询早退（第五节） |
| `tools/run-spec-tier.mjs` | 默认附加 `--grep-invert @slow`；`--all` 开关跳过过滤 |
| `package.json` | 五个档位各加 `test:X:all`（`:X` 默认走 fast） |
| `docs/testing-policy.md` | §4.2 补一节：本次删除的判据（钉值 vs 钉不变式），防后人照直觉加回来 |
| `tools/test-tiers.mjs` | 只改注释，清单不变（文件级 127 项未动） |

`check:data` 的 `[测试分档]` 与 `[测试注册]` 门都钉**文件级**集合，不受影响。

## 七、验证计划

1. **`npm run check`**（5.4s）—— 确认分档门与注册门仍绿。
2. **删掉的 12 条**：跑它们所在的 11 个 spec，确认剩余用例全绿、无残留 helper 引用。
   预期：12 条消失，`enemy-counts` 剩 5 条、`loading-overlay` 剩 5 条。
3. **Node 侧删的 4 条**：`npm run test:unit` 例数 −4 且 `failed === 0`；`npx playwright test tests/unit-fast.spec.mjs` 同样 0 失败。
4. **`@slow` 过滤**：`npm run test:pixel` 不含任何「负向」用例名（实测 94 例）；`npm run test:pixel:all` 含全部负向（实测 107 例）。差额 13 与打标数一致。
5. **zombies 六条**：单跑预期 6 条全绿、总耗时 < 60 秒。**必须做负向验证**：注入关掉绕行，六条必须真红 —— 证明轮询早退没有把判据改松。
6. **不跑 `npm test`**（1 小时以上；用户选的是「只跑相关的几个 spec」）。

## 八、预期收益（按实测折算）

| 场景 | 改前 | 改后 |
|---|---|---|
| `test:ui` 档 | 11m41s | 约 **11m15s**（删 12 条省 26s） |
| `test:pixel`（现为 fast） | 107 例 | **94 例，省约 2 分钟**（`:all` 仍 107） |
| `test:entity` 档 | 1h07m（含 18 分钟超时空等） | 约 **50 分钟**，六条不再假红 |
| 实际回归（grep 几个 spec 单跑） | — | 省下「不用再判断哪些红是真缺陷」 |

**诚实说明**：删文案用例本身只省 26 秒。真正让回归变快的是第五节（去掉 18 分钟假超时）和第四节（慢用例不阻塞日常档）。若想在「用例数」上显著下降，需动 `ignis.spec`(24) / `zombies.spec`(19) 里的重复压力用例，但那些是 Tier 1/4 判据，删了要逐个论证判别力 —— 需单独授权。