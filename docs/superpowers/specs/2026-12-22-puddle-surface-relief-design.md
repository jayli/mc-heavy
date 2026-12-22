# 积水镜面反射的「表面凹凸 + 柔化」设计稿（main）

日期：2026-12-22
状态：**已实施并验证**（待用户实玩拨定强度）；本轮**未提交**，在 main 工作区
分支：本轮未切分支（用户未要求）；**不合并** `fix/puddle-mirror-height-and-flicker`

---

## 1. 用户要什么（原话与语义）

> 「`fix/puddle-mirror-height-and-flicker` 这个分支实现了对雨天地面水洼镜面反射的优化，
> 但我觉得带来了更多的卡顿，所以我先放到了这个分支里，没有合并 main 主干，我希望在 main 上
> 参考这个优化，对现在 main 里的现状进行一个优化，就是我想干脆把现在水洼镜面反射的特效，
> 加上一个模糊的特效，现在是直接反射的效果就像一面镜子，没有水面凹凸不平的感觉，
> 水汪毕竟还是要有一些表面凹凸感，不要完全像镜子一样，**镜面反射高度就不调整了，
> 只调整一下镜面的凹凸感即可**。」

语义拆解：

- **要**：水汪表面有凹凸不平的质感 —— 倒影被不规则地揉开 + 整体柔化，不再是一块贴地的镜子。
- **不要**：改镜面反射的高度基准（那是分支的主题，也是卡顿的来源）。
- **两条已确认口径**（`ask_user_question`，2026-12-22）：
  1. **静态凹凸，不随时间流动** —— 不给湿表面引入时钟；
  2. **强度交给用户拨** —— 加滑块（不持久化），我给建议默认值 + 预设档，用户实玩拨定后照值落地。

## 2. 现状（main，代码取证）

`src/render/puddle-reflect.js`（v3.33 方案 A）：

```js
const uv = screenUV.flipX();
reflectTexture.uvNode = uv;
reflectTexture.levelNode = float(REFLECT_MIP_LEVEL);   // 固定 2
const rgb = vec3(reflectTexture.r, reflectTexture.g, reflectTexture.b);
```

三条决定观感的事实：

| # | 事实 | 后果 |
|---|---|---|
| ① | 采样 UV 是**屏幕同位置**（`screenUV.flipX()`），无任何空间扰动 | 水汪里是「该屏幕位置的画面」的平直拷贝 ⇒ 读作镜子 |
| ② | mip 固定 `REFLECT_MIP_LEVEL = 2` | 糊度是常量，不随距离/表面变化，没有「水面」的层次 |
| ③ | **无时钟**（`wet-surface.js` 全静态） | 画面静止时倒影完全静止 |

对照 `ocean.js`：水面有 `waveField()` 的二维斜率场，**同一份斜率同时喂法线与倒影 UV 扰动**
（`REFLECT_DISTORT = 0.024`，实测「扰动是免费的」：开/关三轮 `0 / −0.02 / +0.008 ms`，噪声内）。
水汪缺的正是这一层 —— 但水汪不能直接复用 ocean 的斜率：那是**海面**的波场（含 `uTime` 漂移），
而水汪要静态、且尺度是「一摊水」而不是「一片海」。

## 3. 分支的教训：只取一条，不搬多 RT

`fix/puddle-mirror-height-and-flicker`（commit `1e97092`）+ 其调研文档
`docs/puddle-mirror-height-basis-2026-12-22.md` 的结论：

- **单张 reflector RT 的内容只对应一个镜面高度 M** ⇒ 逐水洼严格必须多 RT（方案层面，不是参数问题）。
- 它为此上了 ≤4 档 RT + 逐档投影矩阵 + 采样滞回。**每档一条反射 pass，体素三通道各重渲一遍**
  ⇒ draw call 随档数线性增（实测 N=0→4：679 → 5920 calls/帧）。这就是用户感到的「更多卡顿」。
- 本轮**不动高度、不加 pass、不加 RT**：只在**采样端**做凹凸与柔化。成本是片元里几次噪声 +
  几次纹理采样，与 ocean 已实测免费的扰动同类。

**明确不做**：多高度档、逐片元投影矩阵、`uFootIndex` / 滞回 / `puddleBandLayout`。
高度错位仍是已知近似（用户本轮明确接受：「镜面反射高度就不调整了」）。

## 4. 方案选型（Approaches）

### 方案 A（采纳）：世界坐标静态斜率场扰动 UV + 距离渐增 mip + 可选多抽头柔化

三层，各自独立可关：

1. **凹凸（relief）**：用 `mx_noise_vec3`（连续 perlin，口径⑦：不用 `hash(floor)`）在
   **世界 xz** 上取二维斜率向量，按幅度加到采样 UV 上。
   - 两个 octave：宽层（λ≈2.5 格，主导起伏）+ 细层（λ≈0.7 格，只近处，给「水面颗粒」）。
   - **无时间项**（用户口径①）⇒ 相机与世界静止时画面逐位静止，既有 Tier 4 判据不需要冻相位。
   - 远景衰减：`smoothstep(FAR, NEAR, dist)`（与 ocean 的 `reflectDistortAt` 同手法）——
     远处倒影已被雾吃掉，那里再扰只会变成高频噪声。
2. **柔化（blur）**：mip 级别 = `基础档 + 远处增量 × farT`，用 **uniform** 而不是写死
   （改档不重建材质节点树 ⇒ 不重编译着色器 ⇒ 不卡帧，ocean 已记这条）。
   基础档取**水汪自己的** `PUDDLE_BLUR_LEVEL = 1`（用户 2026-12-22 拨定）。
   ⚠️ 初版曾沿用 ocean 的 `REFLECT_MIP_LEVEL = 2`，但用户把水汪拨到 1 级后两个事实已分岔
   ⇒ 各有一份权威（红线 1 指的是「同一个事实只有一份」，不是「两个不同事实共用一份」）。
3. **多抽头柔化（soft，可选第三层）**：在已扰动的 UV 周围取 4 个对角抽头做加权平均，
   半径按 mip 的 texel 尺寸算。它给的是**各向同性的柔**（mip 是盒式降采样，抽头是圆核），
   让「凹凸」读作水面而不是「一张被推歪的图」。默认开、强度可拨到 0（逐位回到只有前两层）。

**为什么不是别的**：

- **只抬 mip（方案 C）**：最省最稳，但得到的是「模糊的镜子」—— 没有凹凸形变，用户明确不要。
- **法线扰动 + 重新算反射方向**：体素 quad 只有 4 顶点，径向量必须在片元算（口径④），
  而水汪的反射本来就是屏幕空间近似（高度错位），改法线只会让错位更乱，且要新增 varying。
- **后处理模糊 pass**：违反「不新增 render pass」，且会把 HUD/手臂一起糊（v3.31 已整条删掉后处理链）。
- **时间流动（方案 B）**：观感更活，但要推翻 `2026-11-22-wet-surface-rebuild-design.md` §3
  的非目标「湿表面无动画」，并给所有量水汪的像素用例加冻相位步骤 —— 用户已选静态。

### 方案 B（否决）：给湿表面加 `uWetTime`，噪声相位随时间漂移
### 方案 C（否决）：只提高 mip，不做形变

## 5. 详细设计

### 5.1 新模块 `src/render/puddle-relief-config.js`（**three-free**）

与 `water-reflect-config.js` / `wet-surface-config.js` 同手法：常量 + CPU 同构纯函数，
可在 Node 单测里求值（TSL 节点只有 GPU 能求值 ⇒ 关系式判据落 CPU，像素判据落 Tier 4）。

| 常量 | 值 | 语义 |
|---|---|---|
| `PUDDLE_RELIEF_AMT` | **0.019**（用户拨定） | 凹凸幅度（UV 空间）。ocean 的 0.024 是「明显随波晃动」档；水汪要「凹凸」不要「晃」⇒ 略小 |
| `PUDDLE_BLUR_LEVEL` | **1**（用户拨定） | 水汪**自己的**基础 mip 档。☠️ 不再复用 ocean 的 `REFLECT_MIP_LEVEL`（=2）—— 两个事实已分岔 |
| `PUDDLE_SOFT_K` | **0.25**（用户拨定 25%） | 多抽头柔化强度（0 ⇒ 逐位回到「只有凹凸 + mip」） |
| `PUDDLE_RELIEF_SCALE_WIDE` | 0.40 | 宽层噪声尺度（⇒ λ≈2.5 格，与水汪斑块 ≈3 格同量级） |
| `PUDDLE_RELIEF_SCALE_FINE` | 1.45 | 细层尺度（⇒ λ≈0.7 格） |
| `PUDDLE_RELIEF_FINE_K` | 0.55 | 细层相对宽层的权重 |
| `PUDDLE_RELIEF_NEAR` | 14 | 满幅度距离（格，水平） |
| `PUDDLE_RELIEF_FAR` | 46 | 归零距离（格） |
| `PUDDLE_SOFT_RADIUS` | 4.0 | 抽头半径（以当前 mip 的 texel 为单位）。**GPU 扇描定档**：1→491 字节 / 4→2235 / 16→5144（水汪掩码内 39k px，soft 0↔1）；1 texel 被 8bit 量化吞掉，16 糊掉形体 |
| `PUDDLE_BLUR_FAR_ADD` | 1.5 | 远处额外 mip（`farT=1` 时 level = 基础 + 1.5 ⇒ 远端 ≈2.5） |

⚠️ **三个面板默认值是用户 2026-12-22 实玩手调定档**（凹凸 0.019 / 朦胧 1 级 / 柔化 25%），
照值落地，判据钉**绝对值**而不只是关系式（关系式对「默认被静默改回初值」零判别力）。
其余常量是实现侧标定，不随用户拨动。
⚠️ `PUDDLE_SOFT_RADIUS` 是**空间尺度**、不在面板上，已按 GPU 扇描定档 4.0。

纯函数（全部与 TSL 逐项同构，红线 1）：

- `puddleReliefAt(dist, amt = PUDDLE_RELIEF_AMT)` → 幅度按距离衰减（`smoothstep(FAR, NEAR, dist)`，
  与 `reflectDistortAt` 同定义；边界：`dist ≤ NEAR` 全额、`dist ≥ FAR` 归零、中间单调递减）。
- `puddleBlurLevelAt(dist, base, farAdd = PUDDLE_BLUR_FAR_ADD)` → `base + farAdd × farT`，
  `farT = smoothstep(NEAR, FAR, dist)`（注意方向与上一项相反：远处更糊）。
- `puddleSoftWeightAt(k)` → `clamp01(k)`；`k = 0` 时必须**恒等**返回原采样（零回归锚点）。
- `puddleReliefClamp(amt)` → 面板钳制 `0..0.06`（与 ocean 的 `setReflectDistort` 上界 0.08 同量级但更紧：
  水汪斑块小，幅度过大倒影会揉成色块）。

### 5.2 `puddle-reflect.js` 的采样端改造

`createPuddleReflectNode({ reflectTexture, puddleW, uStrength })` 签名**不变**
（唯一消费方 `wet-surface.js:344`），新增三个 uniform 句柄从模块级单例读：

```js
export const PUDDLE_RELIEF_UNIFORMS = {
  uPuddleRelief: uniform(PUDDLE_RELIEF_AMT),   // 0 ⇒ 无凹凸（第五级零回归锚点）
  uPuddleBlur:   uniform(PUDDLE_BLUR_LEVEL),   // 基础 mip（水汪自己的 1 级，不读海面的 2）
  uPuddleSoft:   uniform(PUDDLE_SOFT_K),       // 0 ⇒ 无多抽头（第六级零回归锚点）
};
```

节点构造顺序（**载荷性**，不得交换）：

1. `dist` = 片元到相机的**水平**距离（`length(vec2(wp.x - cam.x, wp.z - cam.z))`，与遮挡门同口径）。
2. `slope` = 宽层 + 细层 × `FINE_K` × `detailMask`，两层都用 `mx_noise_vec3(vec3(x·s, z·s, zOffset))`
   的 `.x/.y`（**两个独立分量** ⇒ 揉动而不是沿对角线整体平移，ocean 已记这条）。
   ⚠️ z 偏移取非零常量（宽层 3.1 / 细层 9.7），且**与积水噪声（z=0）、云影（z=7.3）都不相关** ——
   否则水汪边界与凹凸边界重合，看起来像「每摊水自带一块歪图」。
3. `uv = screenUV.flipX().add(vec2(slope.x, slope.y).mul(amt))`，`amt = uPuddleRelief × reliefNear`。
   ⚠️ **`.flipX()` 必须保留**（去掉倒影上下颠倒，而「颠倒的倒影看起来也有点像倒影」，极易误判）。
4. `level = uPuddleBlur + farAdd × farT`（uniform ⇒ 改档不重编译）。
5. `soft`：`uPuddleSoft > 0` 时取 4 个对角抽头（半径 = `texel × PUDDLE_SOFT_RADIUS`，
   texel 由 `textureSize(reflectTexture, int(level))` 派生）与中心采样加权平均。
   ⚠️ 抽头必须用 **`reflectTexture.sample(uv)`**（`TextureNode.sample` 会 clone 并设
   `referenceNode = this.getBase()`）——**不得用 `reflectTexture.clone()`**：
   `ReflectorNode.clone()` 只共享 base、`value` 独立 ⇒ 新 clone 停在从未渲染的占位 RT
   ⇒ 抽头采到空图（分支文档已记这条坑，ocean.js:691 也记过）。
   ⚠️ 中心采样仍走 `reflectTexture` 本体（`uvNode`/`levelNode` 赋一次，后写覆盖前写是静默的）。
6. `rgb = vec3(r, g, b)` **显式拆分量**（`vec3(node)` 在 WebGPU 静默输出黑，本仓已记两次）。
7. `edge` / `k` 逐字不动（边缘淡出 + 强度门 + 上界钳制）。

**零回归链**（新增两级，既有四级不动）：
`uWet=0` → `uWetPuddleRefl=0` → `uPuddleReflect=0` → `uWetShelter=0` → **`uPuddleRelief=0`** → **`uPuddleSoft=0`**。
后两级各自独立可关，且 `uPuddleRelief=0 ∧ uPuddleSoft=0` 时**逐位回到改动前的 main**
（这是本轮的回归锚点，Tier 4 必须钉）。

### 5.3 面板：`water-reflect-dock.js` 加三个滑块

沿用既有 `REFLECT_SLIDERS` 手法（单一权威：DOM / 初值 / 复位 / 读数全从表派生），
在既有 9 项后追加 3 项（面板 `rd-body` 已有 `overflow-y:auto` + `max-height`，加行不裁切）：

| key | label | 范围 | 默认 | hint |
|---|---|---|---|---|
| `puddleRelief` | 水汪凹凸 | 0~0.06 step 0.001 | **0.019**（`PUDDLE_RELIEF_AMT`） | 水汪表面起伏把倒影揉开的幅度（0 = 平镜） |
| `puddleBlur` | 水汪朦胧 | 0~4 step 1 | **1**（`PUDDLE_BLUR_LEVEL`，不再读海面的 2） | 水汪倒影的 mip 级别，越高越糊 |
| `puddleSoft` | 水汪柔化 | 0~1 step 0.01 | **0.25**（`PUDDLE_SOFT_K`） | 倒影边缘的柔和程度（0 = 只靠 mip） |

⚠️ 标题条文案仍是「水面倒影」，但这三项管的是**地面水汪** —— 在 hint 里写明，
并把三项排在表尾（与水面项分开），避免用户以为拨的是海面。
**不持久化**（沿用该 dock 既有口径：只在本次会话有效）。

`Game` 侧三个 setter（与 `setReflectDistort` / `setReflectBlur` 同手法：钳制 + 写 uniform + 返回生效值）：
`setPuddleRelief(v)` / `setPuddleBlur(v)` / `setPuddleSoft(v)`。

预设档 `cyclePreset()` 的三档同步带上这三项（静镜档 relief 0 / blur 0 / soft 0；微漾档 = 设计默认；
涌浪档 relief 0.034 / blur 3 / soft 0.85），否则「换档」会把水汪留在上一档 ⇒ 静默不一致。

### 5.4 不改的东西（明确列出，防超范围）

- 镜面高度、`ocean.js` 的 reflector / RT / 节流 / 替身材质 / multi-draw 守卫 / 阴影刷新权隔离。
- `WET_PUDDLE_MIRROR = 0.44` / `WET_PUDDLE_CLOUD = 0.125` / `PUDDLE_REFLECT_STRENGTH = 0.55`
  / `PUDDLE_REFLECT_EDGE_FADE = 0.06`（用户标定的观感参数，本轮不动）。
- 水面自己的 `REFLECT_DISTORT` / `REFLECT_MIP_LEVEL` / `REFLECT_TINT`（那是海面，不是水汪）。
- 玩法、生成、方块、烘焙：**零改动**（本轮纯渲染采样端）。

## 6. 判据（Tier 映射依 `docs/testing-policy.md`）

### Tier 1（Node 可跑，`src/tests/test-puddle-reflect.js` 追加）

- 常量合法性：幅度 ∈(0, 0.06]、NEAR < FAR、尺度 > 0、`FINE_K` ∈(0,1)、soft ∈[0,1]。
- `puddleReliefAt`：近处全额 / 远处归零 / 中间**严格单调递减** / 非法 dist 安全回落。
- `puddleBlurLevelAt`：近处 = base / 远处 = base + farAdd / 单调递增 / base=0 时近处逐位 0。
- `puddleSoftWeightAt(0) === 0`（零回归锚点，**必须可达上界**否则判据恒真）。
- 三个 uniform 初值 = 表里的默认值；既有四级锚点初值不变。
- **源码结构守卫**（沿用该文件既有 `readSource` 手法，Node 走 fs / 浏览器走 fetch）：
  `puddle-reflect.js` 必须保留 `.flipX()`、必须用 `.sample(` 而不是 `.clone()` 造抽头、
  必须显式拆 `vec3(r,g,b)`；`water-reflect-dock.js` 的三项 key 与 setter 一一对应。

### Tier 4（GPU 像素，`tests/puddle-reflect.spec.mjs` 追加）

⚠️ 判据选型是本仓最容易翻车的地方（复盘 `retro-2026-11-23` §9：亮度类判据对「是不是真倒影」
零判别力）。本轮新增的四条都必须是**内容级 / 位级**：

1. **凹凸真生效（空间形变）**：同一冻结机位，`uPuddleRelief` 0 ↔ 默认，近处大片地面**逐字节差分 > 0**
   且天空 / 墙面**逐字节 = 0**。实测：ground **9002** 字节、sky **0**/377856、wall **0**/48204。
   负向：把 `amt` 乘 0 注入 ⇒ 差分必须归 0（证明判据有判别力）。
2. **柔化真生效（位级差分 + 水汪掩码）**：柔化是**亚 8bit 量级**效应（radius 1 时实测掩码内 meanAbs 0.0079
   而 hf 差只 0.0013）⇒ **不用高频能量单调**（会被量化噪声淹掉），改用掩码内
   「逐字节有变化的像素计数」：soft 0→0.5→1 单调增。实测（radius 4）：掩码 38444 px，
   差分 **0 → 1530 → 2235**。负向：抽头全走中心 UV ⇒ 差分归 **0**（已实测）。
3. **双关零回归**：`uPuddleRelief=0 ∧ uPuddleSoft=0` 时两个新旋钮各自独立可关且无状态残留
   （同状态连拍两次逐位相同，不经过 0↔1 往返，避免反射节流帧差 —— memory `puddle-mirror-height-basis-multi-rt`）。
4. **静止不闪**：完全静止（停 rAF + 手动 render + 固定相机 + bob/lift 归零）连拍 5 帧，
   **近处大片地面区** dMean = 0、max = 0（证明没偷偷引入时钟）。

⚠️ **取样区口径（本轮实测修正）**：三条新判据一律用**近处大片地面**（`ground`，n≈176976），
柔化那条再叠**水汪掩码**（`uWetPuddleRefl` 0↔1 造，只 39k px）。塔基窄带 `reflL/reflR`
只留给既有「内容级空间对应」用例（它量的是两侧**比值**，与「旋钮有没有生效」是两件事）。

既有 5 条用例（内容级空间对应 / 天空墙面零污染 / 两级零回归 / 负向 topGate）**必须仍全绿**：
本轮不改强度与朝向门，它们不该受影响；若红了先怀疑判据而不是放宽阈值。

### 门禁执行（依 AGENTS.md 测试执行策略）

- `npm run check` 每次都跑。
- 改动是渲染采样端 + UI 滑块 ⇒ 追加 `npm run test:pixel`（Tier 4 是本轮唯一有判别力的门）
  与消费被改模块的 spec：`puddle-reflect` / `wet-surface` / `water-fog-continuity`（它调 `setReflectEnabled`）。
- Node 轻档：`node tools/run-unit-node.mjs --only=test-puddle-reflect.js`（+ `test-wet-surface.js`）。
- **不跑全套**（改动不是全局基础设施，消费方可 grep 证明）。
- 热路径未改（mesher / materials 的顶点布局 / render-world / scheduler / physics 均不动）
  ⇒ 不需要 `bench -- --check`；但**必须实测一次片元成本**（多抽头 = 每片元多 4 次纹理采样）。
  实测结果见 §7 风险表：**噪声底（±0.35ms）大于效应量 ⇒ 无法分辨增量**，不宣称「零成本」。

## 7. 风险与已知近似

| 风险 | 处置 |
|---|---|
| 多抽头增加片元成本（4 次额外采样 × 水汪像素） | **已实测，但噪声底大于效应量**：`?dev` per-pass timestamp、固定 pass 组成、交替 4 轮（每轮 60 帧）—— base 3.10~3.15 ms/帧，dBoth = −0.275 / +0.067 / −0.356 / −0.073 ms（正负交替）⇒ **无法分辨增量**，不宣称「零成本」。与 ocean 已实测的「扰动免费」同类；若用户实玩觉得卡，处置是降 `PUDDLE_SOFT_K` 默认或改成 2 抽头 |
| 凹凸幅度过大 ⇒ 倒影揉成色块、看不出映的是什么 | 面板上界 0.06；既有「内容级空间对应」用例守住「真倒影仍可辨」 |
| 抽头采到占位 RT（黑） | 必须用 `.sample()`（共享 base 与 value），Tier 1 源码守卫 + Tier 4 位级差分双防 |
| 噪声边界与水汪边界重合 ⇒ 「每摊水自带歪图」 | z 偏移取 3.1 / 9.7，与积水（0）、云影（7.3）不相关 |
| 高度错位仍在（分支修的那条） | 用户本轮明确接受；柔化与凹凸恰好掩盖部分偏差，但**不宣称修好了高度** |

## 8. 交付物

- `src/render/puddle-relief-config.js`（新，three-free）
- `src/render/puddle-reflect.js`（改采样端）
- `src/ui/water-reflect-dock.js`（+3 滑块 + 预设同步）
- `src/core/game.js`（+3 setter）
- `src/tests/test-puddle-reflect.js`（+Tier 1 判据）
- `tests/puddle-reflect.spec.mjs`（+Tier 4 判据）
- `docs/roadmap.md`（v3.104 行）+ `docs/pitfalls.md`（新增「水汪表面凹凸与柔化」节，5 条实测教训）

## 9. 实测读数汇总（2026-12-22）

| 门 | 结果 |
|---|---|
| `npm run check` | exit 0，0 error / 649 warnings（清理临时探针后） |
| Node `test-puddle-reflect.js` | **16/16**（新增 8 例，含「用户拨定三值」钉绝对值） |
| 负向：三值逐个改回旧初值 | **3/3 真红**（0.019→0.018 / 1→2 / 0.25→0.6 各自报错），`cp` 副本还原后 sha256 逐位一致 |
| Node `test-wet-surface.js` | **43/43**（零回归） |
| `tests/puddle-reflect.spec.mjs` | **9/9**（既有 5 + 新增 4） |
| 凹凸① ground 差分 | **8934** 字节（amt 0.019）；sky 0/377856、wall 0/48204 |
| 柔化② 掩码内差分 | 掩码 38444 px；soft 0/0.5/1 → **0 / 796 / 1016**（朝胧 1 级下） |
| 零回归③ 双关 | diffBytes **0** |
| 静止④ 连拍 5 帧 | 地面区差分 **0**（4 帧全 0） |
| 既有内容级对应 ratio | **4.78**（阈 2.5） |
| 既有负向 topGate | 墙面 **31823** 字节真红 |
| 抽头半径扇描 | 1/4/16 → **491 / 2235 / 5144** 字节；缺陷态 **0** |
| GPU 成本（4 轮×60 帧） | base 3.10~3.15 ms/帧；dBoth −0.275/+0.067/−0.356/−0.073 ⇒ **测不出增量** |
| 消费方 `wet-surface.spec` | **12/12**（含 3 条 @slow 负向真红） |
| 消费方 `water-fog-continuity.spec` | 4 条：3 绿（?fog=1 / ?skybox=0 / 平面 cutoff dip 0.35）；「夜/傍晚不双重压暗」红（night far 60.99 → 关倒影 70.29，gain **9.3** < 阈 10）⇒ **HEAD 副本对照 gain 也是 9.3（逐位相同）⇒ 既有失败，与本轮无关**（本轮只动水汪采样端，夜档远景是海面）。首跑另两条的 `worldReady` 150s 超时也是负载偶发（HEAD 交替四轮全 ready：8651/7802/8226/8255 ms；当时 load 5.7，10 个别的会话 runner 抢 CPU/GPU） |