# BatchedMesh 通道容量 ×3（消除 optimize() 尖刺）

> 批准：2026-12-11 ｜ 用户裁定：只做纯底层渲染架构优化，**不碰飞地树密度等上层内容**

## 先回答三个疑问

**① 容量为什么和树密度有关**：`src/gen/structures/enclave-vegetation.js:49` 的注释写明「低地树密度 1.5% 是**容量代偿**，不是原版值」—— 当年为不撑爆 200 MiB，主动把飞地森林调稀 2.6 倍（原版 3.945% 在 vd12 下 cutout 107.3% 破门）。容量 ×3 后那个理由消失，森林**可以**调回原版。

**这是已做取舍的可撤销，不是冲突。本方案不碰它 —— 保持 1.5%。**

**② 百分比断言分母变 3 倍**：`giant-tree-budget.spec.mjs` 的 `snapshot()` 算的是 `reservedV ÷ 容量 × 100`。容量 ×3 → 实测 82.1% 变 27.4% → 断言 `≤ 90` 恒真 → **「容量快满」这层保护被关掉**。绝对顶点数断言（`HEAD_BASE.views[name].total`）不受影响。修法：百分比基线 ÷3 重标。

**③ 验证范围**：改动碰 6 个文件的硬编码副本，其中 3 个是 Tier 4 真实页面 spec（单个 5~15 分钟）。

## 目标与代价

| | 现在 | ×3 后 |
|---|---|---|
| opaque `active` | 1800 | **5400**（maxVerts 4.275M → 12.825M） |
| cutout `active` | 550 | **1650**（2.2M → 6.6M） |
| transparent `active` | 240 | **720**（0.3M → 0.9M） |
| 静态显存 | 193.83 MiB | **581.50 MiB**（48 GB 的 1.2%） |
| 最大单块（opaque position） | 48.9 MiB | **146.8 MiB** |
| ×1.5 兜底扩容后 | 73.4 MiB | **220.2 MiB**（WebGPU `maxBufferSize` 默认 256 MiB ✓） |
| opaque 峰值占比 | 82.1% | **27.4%** |
| cutout 峰值占比 | 38.3% | **12.8%** |
| transparent 峰值占比 | 10.6% | **3.5%** |

**×3 是 `_ensureCapacity` 的 ×1.5 兜底仍跑得动的上限**（×4 起兜底一触发就撞 256 MiB，`createBuffer` 抛错、渲染挂掉）。

**治什么**：`optimize()` 触发**频率**。空洞要累积到活跃数据量的 2.7 倍才撞墙（实测峰值 82.1% → 27.4%），实际等于不再触发。

**不治**：单次成本。`optimize()` 搬 JS 侧 `BufferAttribute.array`（`three.core.js:26833`），成本 ∝ 已上传数据量，与容量无关 —— 万一触发仍是 20~47 ms。

**根因不动**：空洞来自 delete/add churn（`deleteGeometry` 不回缩 `_nextVertexStart`，`three.core.js:26271`）。调 `reservedV` 倍率（现 ×1.25）才是治本，本轮不做。

## 改动清单

### 1. 源头（1 处）

`src/render/render-world.js:36` `CAPACITY`：

- `opaque.active` 1800 → 5400
- `cutout.active` 550 → 1650
- `transparent.active` 240 → 720
- `avgVerts` 三个全不动（保持 ×1.25 预留口径）

### 2. 硬编码副本（4 处，注释明确警告过漏改会恒红）

| 文件 | 改什么 |
|---|---|
| `tests/giant-tree-budget.spec.mjs:33` | `INIT` 三项 ×3 |
| `tests/giant-pyramid.spec.mjs:29` | `INIT` 三项 ×3 |
| `src/tests/test-native-biome.js:234` | `CAP` 副本 ×3 |
| `src/tests/test-enclave-vegetation.js:268` | `CUT_MAX` 2200000 → 6600000 |

### 3. 百分比基线 ÷3 重标（恢复判别力）

`tests/giant-tree-budget.spec.mjs`：

- `OPAQUE_MAX` 90 → **30**
- `HEAD_BASE.views[*].transparent`：38.3 / 100.3 / 11.2 / 20.5 / 85.8 → **12.8 / 33.4 / 3.7 / 6.8 / 28.6**
- `HEAD_BASE.sprints[*].cutout`：129.3 / 145.4 / 57.1 → **43.1 / 48.5 / 19.0**
- `HEAD_BASE.sprints[*].transparent`：128.7 / 140.8 / 114.3 → **42.9 / 46.9 / 38.1**
- `HEAD_BASE.views[*].total`（绝对顶点）**一字不动** —— 那是与通道归属无关的几何量护栏

`tests/giant-pyramid.spec.mjs:314-315`：`inFootprint` 阈值 `< 0.15` → **`< 0.05`**

### 4. 容量门（2 处）

- `tests/m3-fullscene.spec.mjs:98`：`< 200 MiB` → **`< 600 MiB`**
- `src/tests/test-native-biome.js:245`：`mib < 200` → **`< 600`**

### 5. 注释同步（不改逻辑，只改失效的论据）

- `src/tests/test-vegetation.js:329`：「cutout 容量余量仅 6.17 MiB」→ 新余量（**断言 `mean < 60/70` 保留** —— 它是「叶量不涨」的绝对护栏，与容量无关）
- `src/tests/test-cloud-shade.js:591` / `src/mesh/mesher.js:900` / `src/voxel/wet-material-data.js:15` / `src/voxel/block-registry.js:52`：把「会撞 200 MiB 门」改成新门值
- `src/gen/structures/enclave-vegetation.js:49`：**保留**「1.5% 是容量代偿」注释（本轮不动密度，注释仍成立）
- `docs/phase-1-engine-design.md` §4.10：补一条修订说明（容量 ×3，预算 193.83 → 581.50 MiB）

### 6. 不改的东西（明确）

- **飞地树密度 1.5%** —— 上层内容，本轮不碰
- `reservedV` 倍率 ×1.25 —— 治本但独立，另立项
- `check-architecture.mjs` 红线 5 检查 —— 它查的是 `unusedVertexCount` / `optimize(` / `setGeometrySize(` / `_ensureCapacity` 四个字符串存在，**不受容量数值影响**
- `docs/m3-baseline.json` —— 已核实 `gpuVertexBytes` **不在** `LOWER_IS_BETTER` 里（`baseline.mjs:405`），涨 3× **不会阻断** `--check`；且 baseline 里的 `capacity` 块早已过期（记的是 cutout 1800000 / transparent 125000，源码是 2200000 / 300000），不参与门禁

## 验证

按 `AGENTS.md`「默认最小充分集」，只跑消费本改动的：

1. `npm run check`（arch + data + lint，6s）
2. `npm run test:unit`（改了 4 个单测文件：test-native-biome / test-enclave-vegetation / test-vegetation / test-render-world）
3. `npx playwright test tests/render-world.spec.mjs tests/m3-fullscene.spec.mjs tests/giant-tree-budget.spec.mjs tests/giant-pyramid.spec.mjs`（Tier 4 真实页面）

**关键观测**：`giant-tree-budget` 的 `BUDGET VIEWS` / `BUDGET SPRINT` 输出里，`maxVertexCount` 必须始终等于新标定值（**零扩容**），峰值百分比应落在重标后的基线内。

**不跑**：全套 `npm test`（本次只碰发布层容量常量 + 测试副本，不是全局基础设施）。

## 已知不确定

- **那 6 个尖刺只在 x86 测过**（v3.83 trace）。arm 基准（`docs/m3-baseline.md`：fps 120 / upload p95 0.6ms）看起来从未触发过 —— 若属实，×3 在 arm 上是纯内存换确定性。**方案在 arm 上无法直接验证尖刺消除**，只能在 x86 上按 v3.83 的真实节奏（`?vd=8&seed=12345&stats=0` 飞行）复测。
- `giant-tree-budget` 是计时型 spec（冲刺峰值依赖加载时序），高负载下贴线 —— 按 `AGENTS.md` 口径看交替对照的分布，不看单次红绿，**不改阈值**。
