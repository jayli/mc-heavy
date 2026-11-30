# FOV 视场角滑块（默认固定 73）设计

日期：2026-11-29 · 分支 `feat/native-biome-and-mobs`
上游：`~/ttt/mc/Minecraft-by-fable-5`（MineJS，MIT）Options 里的 `FOV`

## 1. 需求与用户裁定

用户原话：「在控制面板的第二个 Tab 光影微调里，增加一个滑块，设置玩家视口的角度，
在 Minecraft-by-fable-5 中的 options 里叫 FOV」

追加裁定（同日，打断了我的三问）：**「把本仓的 FOV 改成 73，固定默认 73」**。
⇒ 默认值 **73**（不是上游的 75、也不是本仓原有的 70），且**固定**（不做动态 FOV）。

## 2. 现状（实测，非推断）

| 事实 | 出处 |
|---|---|
| `camera.fov` 写死 **70** | `core/game.js:341` |
| 全仓**没有任何地方改过 fov** | grep `camera.fov =` 零命中；只有 `_onResize` 调 `updateProjectionMatrix()` |
| 「光影微调」Tab 现有 **15 项全是逐风格光照 override** | `render/light-tuning-config.js` 的 `LIGHT_TUNING_PARAMS` |
| 值按风格分桶存 `Map<风格键, {...}>` | `DayNight._styleOverride` |
| 「复制参数」出 16 行光照标定文本 | `formatTuningText` |
| 「恢复默认」清**当前风格**的 override | `resetLightTuning` |
| 本仓**无 sprint 态**（Shift 是飞行下降） | `render/carbine-view.js:26` 明确记着 |
| 上游规格 **60–100 / step 1 / 默认 75** | 上游 `index.html:193` + `screens.js:5` |

## 3. 方案取舍

### 3.1 FOV 的存储归属（关键决策）

**选定：独立持久化设置项**（`settings.js` 的 `DEFAULT_SETTINGS.fov` + `?fov=` URL）。

**否决：并入现有 15 项光照表。** 理由是三条连带后果，都与 FOV 语义冲突：
1. 换风格档（正午→黄昏）时 FOV 被**分桶重置** —— 玩家调好的视角莫名变回去；
2. 「复制参数」文本混进 FOV，而那段文本用途是**光照标定**；
3. 「恢复默认」会把 FOV 一起复位。

⇒ UI **放在该 Tab 内**（满足用户「第二个 Tab」的要求），但**不进 `LIGHT_TUNING_PARAMS`**。
它是该页的一个独立行，与光照 15 项并列显示、互不干扰。

### 3.2 动态 FOV

**不做。** 用户说「固定默认 73」，且本仓无 sprint 态。飞行 ×1.08 会让
「滑块读数」与「实际视场角」不等，增加解释成本而无收益。

### 3.3 默认值 70 → 73 的代价（必须实测处理）

`tests/wet-surface.spec.mjs:125` 的机位注释写明是按 **fov=70（半角 35°）** 几何算出的；
`sword.spec.mjs` / `view-bob.spec.mjs` 也读 `cam.fov` 算屏幕投影。

⇒ 改默认会动到 **Tier 4 像素基线**。按仓库铁律：**实测后重标基线，不放宽阈值**。
若某条判据因 73 而结构性失效（取样窗口不再覆盖目标），停下报告，不擅自改断言。

## 4. 设计

### 4.1 唯一权威与写入收口

- 常量 `DEFAULT_FOV = 73`、`FOV_MIN = 60`、`FOV_MAX = 100`、`clampFov()`
  放 **`src/ui/settings.js`**（与 `clampVD` / `clampVolume` 同处，纯函数无 DOM）。
- `DEFAULT_SETTINGS.fov = DEFAULT_FOV`；`resolveSettings` 加存储与 `?fov=` 两条分支
  （优先级 URL > 存储 > 默认，与既有项一字不差）。
- **不需要 `settingsVersion` 迁移**：旧存档根本没有 `fov` 字段，缺字段自然回落新默认
  （与 `ambientFx` / `pixelRatio` / `chunkPace` 同理）。
- `Game` 新增 **`setFov(v)` 唯一写入口**：钳制 → 写 `camera.fov` → `updateProjectionMatrix()`
  → 返回实际生效值（照 `setPixelRatioMode` 的形状）。
  ⚠️ 构造相机时读 `settings.fov`，**不写字面量 70/73**（红线 1）。

### 4.2 面板

在 `_panelLightTuning()` 的滚动区**顶部**加一行 FOV（在两列之上，独占整行）：
- id `fov-slider` / `fov-val`，范围/步长从常量派生；
- 读数显示 **整数 + `°`**（上游 `v + '°'` 同口径，不是光照那种 `toFixed(3)`）；
- `input` 事件 → `game.setFov()` → `settings.fov = 实际值` → `_save()`；
- **`_syncTuning()` 不动它**（它不属于光照表）；进本页时单独同步一次。

### 4.3 目标 / 非目标 / 反目标

- 目标：滑块拖动即时改视场角；刷新后保持；`?fov=` 可覆盖；默认 73。
- 非目标：动态 FOV、上游的 sprint/flight 加成、把 FOV 写进光照复制文本。
- 反目标：FOV 随风格档重置；两处写 `camera.fov` 互相覆盖；为让基线过而放宽阈值。

## 5. 验证

1. **Tier 1 RED→GREEN**：`clampFov` 边界/非法值、`resolveSettings` 三级优先级、
   `DEFAULT_SETTINGS.fov === 73`。
2. **相机真生效**：`setFov` 后 `camera.fov` 与 `projectionMatrix` 都变（只改 fov 不调
   `updateProjectionMatrix` 是典型静默失效 ⇒ 判据必须查矩阵元素）。
3. **负向验证**：去掉 `updateProjectionMatrix()` / 把默认改回 70 ⇒ 断言必须真 FAIL。
4. **最小充分集**：`npm run check` + settings/面板消费方 spec + 读 `cam.fov` 的三个 spec。
5. **Tier 4**：`wet-surface` / `sword` / `view-bob` 实测，必要时重标冻结基线并记录实测值。
