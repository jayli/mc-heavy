# 修黑影：阴影接收端按面法线偏移（方案 2）

## 一、要解决什么

真实坐标复现（seed 6409090，`346.9/4.0/-555.8` 后退 8 格，面朝西）确认：台阶立面底部那条黑影是 **VSM 阴影贴图算出的假阴影**，不是 AO。立面底部/上部亮度比：

| 条件 | 比值 |
|---|---|
| 阴影相机未重定位（后退 0~5 格） | 0.853~0.888（无暗带） |
| 后退 ≥6 格（光源重定位） | **0.552~0.558** |
| 原地只 `shadow.needsUpdate=true` | 0.867 → **0.546** |
| `uShadowStrength=0` / 关阴影 / `uSunStrength=0` / `radius=0` | 0.855~0.874（暗带消失） |

「普通」档显形、「正午」免疫的原因：阴影只作用在直射项，`sunTerm = floor×环境色 + sunIntensity × N·L × shadowKill × 直射色`。该立面法线 +X：

- 正午太阳 `(0,0.8,0.6)` → N·L = 0 ⇒ 直射项恒 0 ⇒ `shadowKill` 乘什么都一样（CPU 复算影内/受光 = **1.000**）
- 普通太阳 `(0.776,0.536,0.332)` → N·L = 0.776 ⇒ 影内/受光 = **0.220**

已验证因果链：正午档只把太阳方向换成普通的那组，暗带立刻出现（0.559）。

## 二、为什么不能照搬 mc-lite 的 `shadow.normalBias`

原方案 2 写的是「加法线偏移（mc-lite 原值 0.048）」。实测**这条在本仓无效**：

本仓体素几何只有 `position / uv / packed` 三个属性，**没有 `normal`**（实测三通道属性名）。three 的 `normalLocal` 在缺属性时**静默返回常量 `vec3(0,1,0)`** 并 warn（`vendor/three/three.webgpu.js:15277`；探针里那句 `Vertex attribute "normal" not found` 就是它）。于是 `shadowNormalBias = normalWorld × normalBias` 恒为**世界向上**偏移，对 +X 立面零作用。

实测印证（内置 `normalBias` 扫描）：

| `shadow.normalBias` | 立面暗带比值 |
|---|---|
| 0（现状） | 0.558 |
| 0.048（mc-lite 原值） | 0.641 |
| 0.5 | 0.865 |

数值上「有效」，但它靠的是把**整个采样点往上抬 0.5 格**——地面阴影会整体平移，不是法线偏移。

补 `normal` 属性这条路也堵死：pitfalls 已记「新增 float 属性会撞 200MiB 的 gpuVertexBytes 门（实测 193.83 → 219.68）」。

## 三、改法

用 three 官方提供的接收端覆盖入口 `material.receivedShadowPositionNode`（`three.webgpu.js:44202` 的 `setupShadowPosition`），偏移方向用我们**已有的面法线** `faceNormalNode`（packed bit10-12，`materials.js` 已解码，`FACE_NORMALS` 同序）。

```
shadowPosition = shadowMatrix.mul(receivedShadowPositionNode)
```

`shadow.bias` / `shadow.normalBias` **保持 0 不动**。

### 改动清单

**`src/render/shade-params.js`** — 新增常量（权威，不写字面量）：

```js
export const SHADOW_NORMAL_OFFSET = <实测标定值>;
```

`check-data.mjs` 不 import 本模块（已核），无指纹牵连。

**`src/render/materials.js`**：

1. import 补 `positionWorld`（当前未引）与 `SHADOW_NORMAL_OFFSET`
2. 模块顶层加 uniform（走 uniform buffer，**不占顶点属性** ⇒ gpuVertexBytes 零增量）：
   ```js
   const uShadowNormalOffset = uniform(SHADOW_NORMAL_OFFSET);
   ```
3. `makeMaterial` 里，仅 `receivesShadow` 为真的通道（opaque / cutout）挂：
   ```js
   if (sunLight && receivesShadow) {
     mat.receivedShadowPositionNode = positionWorld.add(mul(faceNormalNode, uShadowNormalOffset));
   }
   ```
   `transparent` 通道不挂（它本就不参与阴影，`shadeUnlit`）。
4. `dayNight` 句柄里导出 `uShadowNormalOffset` —— 供探针/测试做单变量 A/B（本仓既有做法：`uSunStrength` / `uCloudSoften` 同款）。**不做成设置面板项**。

**`tests/sun-shadow.spec.mjs:190`** — 那条注释写「不吃 bias/normalBias（mc-lite 的 0.00008 / 0.048 不移植）」。断言本身不动（`bias` / `normalBias` 确实仍是 0），只把注释补一句「接收端偏移改走 `receivedShadowPositionNode` + packed 面法线，理由：几何无 `normal` 属性」。

### 不动的东西

- `sunLight.shadow.bias` / `normalBias` / `radius=2.6` / `blurSamples=8` / `mapSize=1024` / 相机 `±96` / `far=300` —— 全部保持
- `VISUAL_STYLES` 风格表、`uShadowFloor` / `uSunIntensity` / `uHemiGround` 全部不动
- 不加顶点属性、不改 mesher、不改 Worker 协议

## 四、标定与验证

### 标定（先跑探针定值，再写进常量）

在复现点扫 `uShadowNormalOffset`，取「假阴影消失且真实阴影不缩进」的最小值：

| 候选 | 期望 |
|---|---|
| 0 | 0.558（暗带在，负向对照） |
| 0.05 / 0.1 / 0.15 / 0.2 / 0.3 | 逐档量比值 |

参考量级：阴影纹素 = 192/1024 = **0.1875 格**；VSM 半影 = radius 2.6 纹素 ≈ 0.49 格。mapSize 扫描显示假阴影在 1024 时最强（0.563）、2048 时 0.622、512 时 0.658，所以偏移量应在纹素量级。

### 验证（按 AGENTS.md 最小充分集）

1. **复现点**（临时探针，不入库）：seed 6409090、`(346.9,4.0,-555.8)` 后退 8 格、面朝西、2412×1108 —— 立面暗带比值须回到 ≈0.87
2. **负向验证**（必需）：`uShadowNormalOffset = 0` 时暗带**必须回来**（0.558）。不成立就说明判据无判别力，方案不算成立
3. **既有阴影不坏**（同属像素档，一次跑完）：
   ```
   npx playwright test tests/sun-shadow.spec.mjs tests/normal-style.spec.mjs \
     tests/dusk-style.spec.mjs tests/hemisphere-ambient.spec.mjs tests/cloud-softness.spec.mjs
   ```
   重点看 `sun-shadow.spec` 的影区/开阔比值（v3.39 实测 0.544，阈值 0.40~0.72）与「阴影刷新不得让视锥外几何整帧消失」
4. `npm run check`（arch + data + lint）
5. 不跑全套（改动只碰渲染接收端，未碰 gen/mesh/entities）

### 已知风险（必须实测，不能推断）

- **`receivedShadowPositionNode` 会关掉 three 的 highPrecision 分支**（`three.webgpu.js:45144` 的条件含它）⇒ 阴影坐标从 GPU 64-bit 降到 32-bit。v3.39 那批标定（±96 / far=300 / 远端 90 格仍有影）是在 highPrecision 下测的，精度变化对远处阴影的影响**未知**，靠上面第 3 步的像素判据兜。若实测显示远处阴影劣化，处置是把 `renderer.highPrecision` 的影响单独量出来再定，不擅自回退方案
- **全局偏移会让真实阴影边缘缩进约 offset** —— 这是方案 2 的固有代价（止血而非治 VSM）。标定时一并量「石柱影长」是否明显变短

## 五、另外那个 bug（不在本次范围）

运行时「正午」→「普通」整屏黑（meanRGB 124.3 → 7.9），WGSL 报 `struct member nodeUniform0 not found`（输出 pass 重建后 punch uniform 没进 uniform buffer）。启动带 `?style=normal` 不受影响。本次**不修**，等另行指示。
