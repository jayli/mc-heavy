# 阴影分辨率 1024 → 2560

用户 2026-12-11 裁定：把阴影分辨率改为 2560。用户先问「正午、傍晚、普通这三个光影配置中」，被问语义后选定「全局改一处」——即阴影分辨率保持**全局项**（切风格不变），只改权威常量。

## 改什么

**唯一改动点**：`src/render/shade-params.js` 的 `export const SHADOW_MAP_SIZE = 1024` → `2560`。

它是单一权威，装配链全部从它派生，不存在需要同步的第二份字面量：

- `src/core/game.js:513` 装配 `sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, …)`（自动跟随）
- `src/render/light-tuning-config.js:139` → `GLOBAL_TUNING_DEFAULTS`（面板滑块初值，自动跟随）
- `DayNight._applyGlobals()` → `game.js` 的 `onShadowMapSize` 回调（`mapSize.set` + 重算纹素吸附 + 置 `needsUpdate`，三步齐全，自动跟随）
- `_updateSunPosition()` 的 `texelSize` 从 `(right−left)/mapSize.width` 现读，**纹素吸附网格自动重算**（不写字面量）

**不改**：`shadow.radius`（2.6）、阴影相机覆盖（±96）、`SUN_LIGHT_OFFSET`(140)、`SHADOW_CAMERA_FAR`(400)、滑块区间 `[512,4096]`/step 256。2560 落在 step 网格上（512+8×256）且在区间内，滑块仍可拖。

## 连带要改的（钉死 1024 的断言与注释）

| 文件 | 位置 | 改法 |
|---|---|---|
| `src/render/shade-params.js` | `SHADOW_MAP_SIZE` 的取值依据注释块 | 保留 1024 的 v3.39 实测历史，追加本次裁定与新纹素值 |
| `src/render/light-tuning-config.js` | :136 注释「缺省是…1024（纹素 0.188 格）」 | 改 2560 / 0.075 |
| `src/core/game.js` | :468 / :491-492 / :496 / :500 / :529 / :534-535 / :689 / :2601 的 1024² 与「纹素 0.188 格」注释 | 同步为 2560² / 0.075 格 |
| `src/tests/test-light-tuning.js` | :87 `assertEqual(SHADOW_MAP_SIZE, 1024)`、:241 复制文本行 `: 1024`、:414 用例标题 | 改 2560 |
| `tests/light-tuning.spec.mjs` | :139 / :251 / :392 三处 `1024` 断言；用例⑪ 注释里「反射替身保持 1024」 | 改 2560 |
| `tests/sun-shadow.spec.mjs` | :191 `expect(s.mapSize).toEqual([1024,1024])` | 改 2560 |
| `docs/roadmap.md` | 版本表 | 加一行本次记录（简短） |

历史设计文档（`docs/superpowers/specs/2026-12-11-shadow-stale-after-streaming-design.md` 等）里提到的 1024 是当时的记录，**不动**。

## 已知后果（预期行为，不是回归）

1. **影子明显变锐利/变硬**：`radius` 是**纹素**单位，2.6 × 0.075 ≈ **0.195 格**（原 2.6 × 0.188 ≈ 0.49 格），半影宽度窄一半多。影区**有多暗**不变（由 `SHADOW_FLOOR` / `skyDim` 管）。这正是 2026-12-11 裁定的语义（分辨率滑块只改半影软硬）。
2. **显存约 21MB → 约 130MB**（VSM 三张 RT + depthTexture；按面板 hint 的「4096≈335MB」按像素数线性外推，**未实测**）。
3. **阴影刷新帧变贵**：VSM 的两次全屏模糊 pass 像素数 ×6.25。刷新被 `ShadowScheduler` 节流到 5Hz，摊到每帧是小量；实测数据（256²→1024² 刷新帧 0.2→1.3ms）提示 2560² 刷新帧会到几 ms 量级。**不改节流阈值**。
4. `tests/sun-shadow.spec.mjs` 的纹素对齐用例按 `TEXEL/5 × 24 步` 走，总行程从 0.9 格降到 0.36 格，其 sanity floor `targetTravel > 0.2` 余量缩小（预计 0.30~0.375，仍过线）—— **实跑确认，不放宽阈值**。

## 验证（最小充分集，不跑全套）

```bash
npm run check                                              # 每次都跑（≈6.5s）
node tools/run-unit-node.mjs --only=test-light-tuning.js   # 钉 SHADOW_MAP_SIZE 的单测
npx playwright test tests/light-tuning.spec.mjs            # 钉 mapSize / 复制文本 / 用例⑪像素
npx playwright test tests/sun-shadow.spec.mjs              # 钉接线 + 纹素对齐 + recall
```

两个 spec 都是阴影分辨率的直接消费方（`grep` 确认无其它 spec 断言 `mapSize`）。**不跑** `npm test` 全套：不改 `tools/test-tiers.mjs` / runner / 注册序等全局基础设施，最小集在结构上成立。

若 `sun-shadow` 的 `targetTravel` 真因余量不足红，**停下来报告**，不擅自放宽阈值。

## 不做

- 不加独立阴影浓度旋钮（2026-12-11 已裁定「先不加」）。
- 不动 `radius` / 覆盖范围 / `far` / `offset`。
- 不提交（等明确指令）。
