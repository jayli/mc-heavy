# 积水表面凹凸与柔化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 main 上给雨天地面水汪的镜面反射加「静态表面凹凸 + 柔化」，不改镜面高度、不加 render pass。

**Architecture:** 只改采样端：世界坐标双层 perlin 斜率场扰动 `screenUV.flipX()`，mip 随距离渐增，可选 4 抽头圆核柔化。常量与 CPU 同构纯函数落在新的 three-free 模块，TSL 侧消费同一份常量（红线 1）。强度经三个新 uniform 暴露到既有水面调参坞，用户实玩拨定。

**Tech Stack:** three r185.1 本地 `vendor/three/`（TSL / WebGPU 唯一后端）、原生 ES module、Playwright（Tier 4 像素）、仓库自研浏览器内单测 runner（Tier 1）。

**Spec:** `docs/superpowers/specs/2026-12-22-puddle-surface-relief-design.md`

**执行状态（2026-12-22）**：Task 1~5 已内联执行完毕（Native，本 session 自己实施，未派 subagent）。
实测读数与设计稿 §9 汇总表一致。两处与计划的偏差（均已记入设计稿 / pitfalls）：
① 抽头半径由初值 1.0 改为 **4.0**（GPU 扇描定档，1 texel 效应被 8bit 量化吞掉）；
② 柔化判据由「高频能量单调下降」改为「**水汪掩码内位级差分计数单调增**」（hf 差只 0.0013，被量化噪声淹掉）；
取样区由塔基窄带改为**近处大片地面**（窄带里几乎没有水汪 ⇒ 恒真判据）。

## Global Constraints

- 依赖方向单向 `voxel ← gen ← mesh ← render`；`src/render/` 不得被 `voxel/gen/mesh` 反向 import。
- 新常量模块 **three-free**（不 import three / three/tsl），Node 单测直接求值。
- TSL 七条口径（`wet-surface.js` 文件头）：① 节点不与裸 JS 数字算术，一律 `.mul()/.add()/.sub()/.div()`；② 常量色显式拆分量；③ 多层 mix 嵌套不链式；④ 径向量全在片元算；⑤ **不用 `.toVar()/.assign()`**（`createPuddleReflectNode` 在 `makeMaterial` 里直接调，不在 `Fn()` 体内 ⇒ 无 stack）；⑥ 反向 smoothstep 写 `oneMinus(smoothstep(lo,hi,x))`；⑦ 噪声用 `mx_noise_*`，不用 `hash(floor(...))`。
- **抽头必须用 `reflectTexture.sample(uv)`，禁止 `reflectTexture.clone()`**（`ReflectorNode.clone()` 的 `value` 独立 ⇒ 停在占位 RT ⇒ 采到空图）。
- `.flipX()` 必须保留（去掉倒影上下颠倒，且「颠倒的倒影看起来也有点像倒影」）。
- 镜面高度、`ocean.js`、替身材质 / multi-draw 守卫 / 阴影刷新权隔离、`WET_PUDDLE_MIRROR=0.44` / `WET_PUDDLE_CLOUD=0.125` / `PUDDLE_REFLECT_STRENGTH=0.55` / `PUDDLE_REFLECT_EDGE_FADE=0.06`、水面自己的 `REFLECT_*`：**一律不动**。
- 零新增 render pass / 零新增顶点属性 / 零新增贴图 / 零方块改动 / 零烘焙 / 零时钟。
- 时间基准若需要一律 `performance.now()`（本计划不需要时间）。
- 测试命令**不接管道**；>1 分钟的命令用 `run_in_background`。
- 不提交、不切分支、不 push，除非用户明确指令（AGENTS.md）。
- 中文注释与中文报告。

## Review Focus

1. **抽头采到占位 RT（黑）** —— 水汪倒影变暗/发黑而所有 uniform 值正常。判据：Tier 1 源码守卫（`.sample(` 存在、`.clone()` 不存在）+ Tier 4 位级差分。
2. **凹凸幅度为 0 时不是逐位恒等** —— 零回归锚点静默失效（例如 `amt=0` 仍走了 soft 支或 UV 加法引入了浮点扰动）。判据：Tier 4「双关 = 改动前 main」连拍。
3. **柔化只是变暗的副产物** —— mean luma 下降被误读成「柔化生效」。判据：Tier 4 高频能量（相邻像素 luma 差）单调下降，且与 relief 单独变化的量级分离。
4. **偷偷引入时钟** —— 静止画面逐帧变化，既有全部像素用例变成 flaky。判据：Tier 4 完全静止连拍 5 帧 dMean=0/max=0。
5. **噪声边界与水汪边界重合** —— 每摊水自带一块歪图（观感缺陷，数值全绿）。判据：z 偏移常量与积水（0）/云影（7.3）互异，Tier 1 钉常量关系。
6. **面板显示与生效不一致** —— setter 钳制后滑块不回写。判据：Tier 1 钉「三个 key ↔ 三个 setter」一一对应 + 钳制边界纯函数。

---

### Task 1: three-free 常量与 CPU 同构纯函数

**Files:**
- Create: `src/render/puddle-relief-config.js`
- Test: `src/tests/test-puddle-reflect.js`（追加用例；文件已在 `tools/test-tiers.mjs` 的 `UNIT_NODE_SAFE` 与 `src/tests/index.html` 注册，**无需改清单**）

**Interfaces:**
- Consumes: `REFLECT_MIP_LEVEL` from `src/render/water-reflect-config.js`
- Produces:
  - 常量 `PUDDLE_RELIEF_AMT=0.018`、`PUDDLE_RELIEF_SCALE_WIDE=0.40`、`PUDDLE_RELIEF_SCALE_FINE=1.45`、`PUDDLE_RELIEF_FINE_K=0.55`、`PUDDLE_RELIEF_NEAR=14`、`PUDDLE_RELIEF_FAR=46`、`PUDDLE_RELIEF_Z_WIDE=3.1`、`PUDDLE_RELIEF_Z_FINE=9.7`、`PUDDLE_SOFT_K=0.6`、`PUDDLE_SOFT_RADIUS=1.0`、`PUDDLE_BLUR_FAR_ADD=1.5`、`PUDDLE_RELIEF_MAX=0.06`
  - `puddleReliefAt(dist, amt = PUDDLE_RELIEF_AMT): number`
  - `puddleBlurLevelAt(dist, base, farAdd = PUDDLE_BLUR_FAR_ADD): number`
  - `puddleSoftWeightAt(k): number`（`clamp01`）
  - `puddleReliefClamp(v): number`（非法回落 `PUDDLE_RELIEF_AMT`，范围 `0..PUDDLE_RELIEF_MAX`）
  - `puddleBlurClamp(v): number`（`Math.round`，非法回落 `REFLECT_MIP_LEVEL`，范围 `0..4`）

- [ ] **Step 1: 写失败测试**

在 `src/tests/test-puddle-reflect.js` 末尾追加（import 放文件头，与既有 import 合并）：

```js
import {
  PUDDLE_RELIEF_AMT, PUDDLE_RELIEF_NEAR, PUDDLE_RELIEF_FAR, PUDDLE_RELIEF_MAX,
  PUDDLE_RELIEF_SCALE_WIDE, PUDDLE_RELIEF_SCALE_FINE, PUDDLE_RELIEF_FINE_K,
  PUDDLE_RELIEF_Z_WIDE, PUDDLE_RELIEF_Z_FINE,
  PUDDLE_SOFT_K, PUDDLE_SOFT_RADIUS, PUDDLE_BLUR_FAR_ADD,
  puddleReliefAt, puddleBlurLevelAt, puddleSoftWeightAt,
  puddleReliefClamp, puddleBlurClamp,
} from '../render/puddle-relief-config.js';

test('puddle relief: 常量合法且噪声层与水汪/云影不相关', () => {
  assertTrue(PUDDLE_RELIEF_AMT > 0 && PUDDLE_RELIEF_AMT <= PUDDLE_RELIEF_MAX, '幅度须 ∈(0,MAX]');
  assertTrue(PUDDLE_RELIEF_NEAR > 0 && PUDDLE_RELIEF_FAR > PUDDLE_RELIEF_NEAR, 'NEAR<FAR');
  assertTrue(PUDDLE_RELIEF_SCALE_WIDE > 0 && PUDDLE_RELIEF_SCALE_FINE > PUDDLE_RELIEF_SCALE_WIDE, '细层尺度须更大（λ更小）');
  assertTrue(PUDDLE_RELIEF_FINE_K > 0 && PUDDLE_RELIEF_FINE_K < 1, '细层权重须 ∈(0,1)');
  assertTrue(PUDDLE_SOFT_K >= 0 && PUDDLE_SOFT_K <= 1, 'soft 须 ∈[0,1]');
  assertTrue(PUDDLE_SOFT_RADIUS > 0 && PUDDLE_BLUR_FAR_ADD > 0, '半径与远处增量须 >0');
  // 与积水噪声（z=0）、云影（z=7.3）互异 ⇒ 边界不重合（否则每摊水自带一块歪图）
  for (const z of [PUDDLE_RELIEF_Z_WIDE, PUDDLE_RELIEF_Z_FINE]) {
    assertTrue(z !== 0 && z !== 7.3, `噪声 z=${z} 不得与积水/云影同层`);
  }
  assertTrue(PUDDLE_RELIEF_Z_WIDE !== PUDDLE_RELIEF_Z_FINE, '两层噪声不得同层');
});

test('puddle relief: 幅度按距离衰减（近全额/远归零/严格单调）', () => {
  assertClose(puddleReliefAt(0), PUDDLE_RELIEF_AMT, 1e-12, '近处全额');
  assertClose(puddleReliefAt(PUDDLE_RELIEF_NEAR), PUDDLE_RELIEF_AMT, 1e-12, 'NEAR 处仍全额');
  assertClose(puddleReliefAt(PUDDLE_RELIEF_FAR), 0, 1e-12, 'FAR 处归零');
  assertClose(puddleReliefAt(PUDDLE_RELIEF_FAR + 50), 0, 1e-12, '更远仍归零');
  let prev = Infinity;
  for (let d = PUDDLE_RELIEF_NEAR; d <= PUDDLE_RELIEF_FAR; d += 0.5) {
    const v = puddleReliefAt(d);
    assertTrue(v <= prev + 1e-12, `d=${d} 处非单调`);
    prev = v;
  }
  assertTrue(puddleReliefAt((PUDDLE_RELIEF_NEAR + PUDDLE_RELIEF_FAR) / 2) > 0, '中间须仍有值（否则判据恒真）');
  assertClose(puddleReliefAt(NaN), 0, 1e-12, '非法 dist 安全回落 0');
  assertClose(puddleReliefAt(5, 0), 0, 1e-12, 'amt=0 ⇒ 恒 0（零回归锚点）');
});

test('puddle relief: mip 随距离升高（近=base/远=base+add/单调）', () => {
  assertClose(puddleBlurLevelAt(0, 2), 2, 1e-12, '近处 = base');
  assertClose(puddleBlurLevelAt(PUDDLE_RELIEF_FAR + 10, 2), 2 + PUDDLE_BLUR_FAR_ADD, 1e-12, '远处 = base+add');
  assertClose(puddleBlurLevelAt(0, 0), 0, 1e-12, 'base=0 近处逐位 0');
  let prev = -Infinity;
  for (let d = 0; d <= PUDDLE_RELIEF_FAR + 10; d += 1) {
    const v = puddleBlurLevelAt(d, 2);
    assertTrue(v >= prev - 1e-12, `d=${d} 处非单调递增`);
    prev = v;
  }
});

test('puddle relief: soft 权重钳制且 0 是恒等锚点', () => {
  assertEqual(puddleSoftWeightAt(0), 0, 'k=0 ⇒ 恒等（零回归锚点）');
  assertEqual(puddleSoftWeightAt(1), 1, 'k=1 ⇒ 全柔化');
  assertEqual(puddleSoftWeightAt(-3), 0, '负值钳 0');
  assertEqual(puddleSoftWeightAt(9), 1, '超界钳 1');
  assertEqual(puddleSoftWeightAt(NaN), 0, '非法钳 0');
});

test('puddle relief: 面板钳制（非法回落默认，范围钉死）', () => {
  assertEqual(puddleReliefClamp(0), 0, '0 合法（平镜）');
  assertEqual(puddleReliefClamp(PUDDLE_RELIEF_MAX), PUDDLE_RELIEF_MAX, '上界可达');
  assertEqual(puddleReliefClamp(99), PUDDLE_RELIEF_MAX, '超界钳上界');
  assertEqual(puddleReliefClamp(-1), 0, '负值钳 0');
  assertEqual(puddleReliefClamp('abc'), PUDDLE_RELIEF_AMT, '非法回落默认');
  assertEqual(puddleBlurClamp(3), 3, '整数档合法');
  assertEqual(puddleBlurClamp(2.6), 3, '四舍五入');
  assertEqual(puddleBlurClamp(99), 4, '上界 4');
  assertEqual(puddleBlurClamp(-2), 0, '下界 0');
  assertEqual(puddleBlurClamp('x'), REFLECT_MIP_LEVEL, '非法回落 ocean 同源默认');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js`
Expected: FAIL —— `Cannot find module .../puddle-relief-config.js`

- [ ] **Step 3: 实现模块**

创建 `src/render/puddle-relief-config.js`：文件头注释写明「three-free / 与 TSL 逐项同构 / 初值待用户拨定 / 不引入时钟（用户 2026-12-22 口径）」，导出上列常量与五个纯函数。`puddleReliefAt` 与 `reflectDistortAt`（`water-reflect-config.js`）同定义（`smoothstep(FAR, NEAR, dist)`，早退方向一致）；`puddleBlurLevelAt` 的 `farT = smoothstep(NEAR, FAR, dist)`（方向相反：远处更糊）。`clamp01`/`smoothstep` 在本文件内私有实现（不 import TSL）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js`
Expected: PASS（既有用例 + 新增 5 例全绿）

---

### Task 2: 采样端 TSL 改造（凹凸 + 距离 mip + 4 抽头柔化）

**Files:**
- Modify: `src/render/puddle-reflect.js`
- Test: `src/tests/test-puddle-reflect.js`（追加源码结构守卫与 uniform 初值用例）

**Interfaces:**
- Consumes: Task 1 的全部常量与纯函数；`REFLECT_MIP_LEVEL`
- Produces:
  - `PUDDLE_RELIEF_UNIFORMS = { uPuddleRelief, uPuddleBlur, uPuddleSoft }`（模块级单例，初值分别 `PUDDLE_RELIEF_AMT` / `REFLECT_MIP_LEVEL` / `PUDDLE_SOFT_K`）
  - `createPuddleReflectNode({ reflectTexture, puddleW, uStrength })` → `{ rgb, k }`（**签名与返回形状不变**，唯一消费方 `wet-surface.js:344` 无需改）

- [ ] **Step 1: 写失败测试**

追加到 `src/tests/test-puddle-reflect.js`（`readSource` 已存在，直接用）：

```js
test('puddle relief: 三个 uniform 初值 = 表默认，既有四级锚点不变', async () => {
  const { PUDDLE_RELIEF_UNIFORMS: R } = await import('../render/puddle-reflect.js');
  assertClose(R.uPuddleRelief.value, PUDDLE_RELIEF_AMT, 1e-12, '凹凸默认');
  assertClose(R.uPuddleBlur.value, REFLECT_MIP_LEVEL, 1e-12, '朦胧默认与 ocean 同源');
  assertClose(R.uPuddleSoft.value, PUDDLE_SOFT_K, 1e-12, '柔化默认');
  const { WET_SURFACE_UNIFORMS: U } = await import('../render/wet-surface.js');
  assertEqual(U.uWet.value, 0, '第一级锚点');
  assertEqual(U.uWetPuddleRefl.value, 1, '第二级锚点');
  assertEqual(U.uPuddleReflect.value, 1, '第三级锚点');
  assertEqual(U.uWetShelter.value, 1, '第四级锚点');
});

test('puddle relief: 采样端结构守卫（flipX / sample 而非 clone / 显式拆分量 / 无时钟）', async () => {
  const src = await readSource('../render/puddle-reflect.js');
  const code = src.split('\n')
    .filter((l) => { const t = l.trim(); return t && !t.startsWith('*') && !t.startsWith('//') && !t.startsWith('/*'); })
    .join('\n');
  assertTrue(code.includes('.flipX()'), '必须保留 flipX（否则倒影上下颠倒且极易误判为正确）');
  assertTrue(/\.sample\(/.test(code), '抽头必须走 sample（共享 base 与 value）');
  assertTrue(!/reflectTexture\.clone\(\)/.test(code), '禁止 clone（value 独立 ⇒ 停在占位 RT ⇒ 采到空图）');
  assertTrue(/vec3\(\s*\w+\.r\s*,\s*\w+\.g\s*,\s*\w+\.b\s*\)/.test(code), '必须显式拆分量（vec3(node) 在 WebGPU 静默输出黑）');
  assertTrue(!/\btime\b|uTime|performance\.now|Date\.now/.test(code), '不得引入时钟（用户口径：静态凹凸）');
  assertTrue(!/\.toVar\(\)|\.assign\(/.test(code), '不得用 toVar/assign（本函数不在 Fn 体内 ⇒ 无 stack）');
  assertTrue(code.includes('mx_noise_vec3') || code.includes('perlinVec'), '噪声须用连续 perlin（不用 hash(floor)）');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js`
Expected: FAIL —— `PUDDLE_RELIEF_UNIFORMS` 不存在 / 结构守卫不命中

- [ ] **Step 3: 改采样端**

在 `src/render/puddle-reflect.js`：

1. import 补 `vec2, uniform, positionWorld, cameraPosition, length, smoothstep, int, textureSize, mx_noise_vec3 as perlinVec`（来自 `three/tsl`）与 Task 1 常量。
2. 导出 `PUDDLE_RELIEF_UNIFORMS`（三个 uniform，初值见 Interfaces；**不 freeze**，Tier 4 要能单变量写）。
3. `createPuddleReflectNode` 内按 spec §5.2 的 7 步顺序构造。关键算法（签名与测试不能确定的部分）：

```js
const wp = positionWorld;
const dist = length(vec2(wp.x.sub(cameraPosition.x), wp.z.sub(cameraPosition.z)));
const reliefNear = oneMinus(smoothstep(float(PUDDLE_RELIEF_NEAR), float(PUDDLE_RELIEF_FAR), dist));
const farT = smoothstep(float(PUDDLE_RELIEF_NEAR), float(PUDDLE_RELIEF_FAR), dist);
const detailMask = oneMinus(smoothstep(float(PUDDLE_RELIEF_NEAR), float(PUDDLE_RELIEF_FAR), dist));
const wide = perlinVec(vec3(wp.x.mul(PUDDLE_RELIEF_SCALE_WIDE), wp.z.mul(PUDDLE_RELIEF_SCALE_WIDE), float(PUDDLE_RELIEF_Z_WIDE)));
const fine = perlinVec(vec3(wp.x.mul(PUDDLE_RELIEF_SCALE_FINE), wp.z.mul(PUDDLE_RELIEF_SCALE_FINE), float(PUDDLE_RELIEF_Z_FINE)));
const slopeX = wide.x.add(fine.x.mul(PUDDLE_RELIEF_FINE_K).mul(detailMask));
const slopeY = wide.y.add(fine.y.mul(PUDDLE_RELIEF_FINE_K).mul(detailMask));
const amt = U.uPuddleRelief.mul(reliefNear);
const uv = screenUV.flipX().add(vec2(slopeX, slopeY).mul(amt));
const level = U.uPuddleBlur.add(farT.mul(PUDDLE_BLUR_FAR_ADD));
reflectTexture.uvNode = uv;
reflectTexture.levelNode = level;
const center = vec3(reflectTexture.r, reflectTexture.g, reflectTexture.b);
// 4 抽头：半径 = 当前 mip 的 texel × PUDDLE_SOFT_RADIUS（对角四向）
const texel = vec2(float(1), float(1)).div(vec2(textureSize(reflectTexture, int(level))));
const rad = texel.mul(PUDDLE_SOFT_RADIUS);
const tap = (dx, dy) => {
  const s = reflectTexture.sample(uv.add(vec2(rad.x.mul(dx), rad.y.mul(dy)))).level(level);
  return vec3(s.r, s.g, s.b);
};
const blur4 = tap(1, 1).add(tap(1, -1)).add(tap(-1, 1)).add(tap(-1, -1)).mul(0.25);
const rgb = mix(center, blur4, U.uPuddleSoft);
```

⚠️ `textureSize` 返回 `uvec2` ⇒ 必须显式 `vec2(...)` 或逐分量 `.x/.y` 转 float 后再 `div`（节点不与裸数字算术）。若 `vec2(uvec2)` 在 WebGPU 后端报类型错，改用 `vec2(ts.x, ts.y)` 逐分量构造（口径②同手法）。
⚠️ `edge` 与 `k` 两行**逐字不动**（仍用 `uv` 算边缘淡出）。
⚠️ 文件头注释更新：写明本轮只改采样端、不动高度、不引入时钟，并记「抽头用 sample 不用 clone」的根因。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js`
Expected: PASS

- [ ] **Step 5: 静态门**

Run: `npm run check`
Expected: exit 0，0 error（warnings 在基线内）

---

### Task 3: 三个 setter + 调参坞滑块 + 预设同步

**Files:**
- Modify: `src/core/game.js`（在 `setReflectBlur` 之后追加三个 setter）
- Modify: `src/ui/water-reflect-dock.js`（`REFLECT_SLIDERS` 追加 3 项、`_apply` 追加 3 分支、`cyclePreset` 三档带上三项）
- Test: `src/tests/test-puddle-reflect.js`（追加接线守卫）

**Interfaces:**
- Consumes: Task 1 的 `puddleReliefClamp` / `puddleBlurClamp` / `puddleSoftWeightAt`；Task 2 的 `PUDDLE_RELIEF_UNIFORMS`
- Produces: `Game.prototype.setPuddleRelief(v): number`、`setPuddleBlur(v): number`、`setPuddleSoft(v): number`（钳制 + 写 uniform + 返回生效值，与 `setReflectDistort` 同手法）

- [ ] **Step 1: 写失败测试**

```js
test('puddle relief: 面板三项与 setter 一一对应（接线守卫）', async () => {
  const dock = await readSource('../ui/water-reflect-dock.js');
  const game = await readSource('../core/game.js');
  for (const [key, setter] of [['puddleRelief', 'setPuddleRelief'], ['puddleBlur', 'setPuddleBlur'], ['puddleSoft', 'setPuddleSoft']]) {
    assertTrue(dock.includes(`key: '${key}'`), `面板缺滑块 ${key}`);
    assertTrue(dock.includes(`g.${setter}(v)`), `面板 ${key} 未接 ${setter}`);
    assertTrue(new RegExp(`${setter}\\(v\\)\\s*\\{`).test(game), `Game 缺 ${setter}`);
  }
  // 预设三档都必须带上三项（否则「换档」把水汪留在上一档 ⇒ 静默不一致）
  const presetSeg = dock.slice(dock.indexOf('cyclePreset()'), dock.indexOf('toggleFold()'));
  for (const key of ['puddleRelief', 'puddleBlur', 'puddleSoft']) {
    const hits = presetSeg.split(key).length - 1;
    assertTrue(hits >= 3, `预设里 ${key} 只出现 ${hits} 次（须三档都有）`);
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js`
Expected: FAIL（面板缺滑块 / Game 缺 setter）

- [ ] **Step 3: 实现 setter 与面板**

`game.js`：import Task 1 的三个钳制函数与 Task 2 的 `PUDDLE_RELIEF_UNIFORMS`；三个 setter 分别写 `uPuddleRelief` / `uPuddleBlur` / `uPuddleSoft` 的 `.value` 并返回钳制后的值。句柄存在性守卫：`if (PUDDLE_RELIEF_UNIFORMS.uPuddleRelief)` 恒真，但沿用既有 `this.ocean?.uReflectX` 的防御风格写成直接写（uniform 是模块级单例，恒创建）。

`water-reflect-dock.js`：`REFLECT_SLIDERS` 末尾追加三项（label / min / max / step / value / fmt / hint 见 spec §5.3 表）；`_apply` 追加三个 `else if`；`cyclePreset` 三档各加三项（静镜 `puddleRelief: 0, puddleBlur: 0, puddleSoft: 0`；微漾 = 三个默认常量；涌浪 `puddleRelief: 0.034, puddleBlur: 3, puddleSoft: 0.85`）。
⚠️ 三项 hint 必须写明「地面水汪」，与海面项区分。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js`
Expected: PASS

- [ ] **Step 5: 静态门 + 浏览器轻档**

Run: `npm run check`
Expected: exit 0

---

### Task 4: Tier 4 像素判据（凹凸 / 柔化 / 双关零回归 / 静止不闪）

**Files:**
- Modify: `tests/puddle-reflect.spec.mjs`（追加 4 条用例；既有 5 条不动）

**Interfaces:**
- Consumes: 既有 `BOOT` / `waitWorldStable` / `buildTwinTowers` / `stat` / `diffBytes` / `reflectAB`（**照抄既有已验证夹具，不重写** —— 复盘 §4.1 的教训）
- Produces: 无（测试文件）

- [ ] **Step 1: 写四条用例**

新增辅助（放在既有辅助之后）：

```js
/** 区内高频能量：相邻像素 luma 差的均值（柔化的判别力量，mean luma 对它零判别力） */
function hfEnergy(png, r) { /* 横向 + 纵向相邻差的绝对值均值 */ }

/** 单变量写一个 relief uniform 并重渲（反射 pass 与主 render 同产品顺序） */
async function reliefGrab(page, key, value) { /* 写 PUDDLE_RELIEF_UNIFORMS[key].value → _renderWaterReflection() → render() → screenshot */ }
```

⚠️ uniform 句柄的取法：`g.renderWorld.materials.wet` 只有 `WET_SURFACE_UNIFORMS`。relief 的三个 uniform 在 `puddle-reflect.js` 模块级 ⇒ 经 `await import('/src/render/puddle-reflect.js')` 取 `PUDDLE_RELIEF_UNIFORMS`（同源静态服务，与既有 spec 的 `import` 手法一致）。**必须在页面里 import 同一 URL**，否则拿到第二份模块实例 ⇒ 写了不生效（静默）。

四条用例：

1. `凹凸真生效：uPuddleRelief 0↔默认 水汪区位级差分>0，天空/墙面=0`
   —— 复用 `buildTwinTowers` 的 `regions.reflL/reflR/wall/sky`；断言 `diffBytes(on, off, reflL).diff > 0`、`sky.diff === 0`、`wall.diff === 0`；无 GPU 验证错误。
2. `柔化真生效：uPuddleSoft 0→1 高频能量单调下降`
   —— 三档 `0 / 0.5 / 1`，断言 `hf(on1) < hf(on0.5) < hf(on0)`，且 `hf(on0) - hf(on1)` 显著大于同区 mean luma 的变化量（证明不是「变暗」的副产物）。
3. `双关零回归：uPuddleRelief=0 ∧ uPuddleSoft=0 与改动前逐位相同`
   —— 同状态连拍两次（不经过 0↔1 往返，避免反射节流帧差），断言全图 `diffBytes === 0`。**基线取法**：先在 main 原始代码上拍一张存为 fixture 不现实（跨版本）⇒ 改为「双关状态下连拍两次逐位相同 + 双关 vs 只关 relief 的差分 = 0」，即证明两个新旋钮各自独立可关且关掉后不残留状态。
4. `静止不闪：完全静止连拍 5 帧水汪区 dMean=0/max=0`
   —— 停 rAF + 固定相机 + `physics.step = () => {}` + bob/lift 归零（照 `tmp-puddle-freeze-probe` 的冻结手法），手动 render 5 次，逐帧比较水汪区。

- [ ] **Step 2: 跑新用例确认通过**

Run: `MC_PORT=8091 npx playwright test tests/puddle-reflect.spec.mjs`（端口须与静态服务同源；先确认 8091 归属本仓）
Expected: 既有 5 条 + 新增 4 条全绿

- [ ] **Step 3: 负向验证（本仓硬规则）**

用 `page.route` 注入「`amt` 乘 0」⇒ 用例 1 的差分必须归 0（真 FAIL）；注入后读回源码确认落地，还原用 `cp` 副本而非 `git checkout`。
Run: `MC_ALLOW_TMP=1 MC_PORT=8091 npx playwright test tests/tmp-puddle-relief-neg.spec.mjs`
Expected: 注入后用例 1 真红；还原后全绿

---

### Task 5: 成本实测 + 消费方回归 + 文档

**Files:**
- Modify: `docs/roadmap.md`（新版本行）
- Modify: `docs/pitfalls.md`（若本轮踩到新的静默失效形态）

- [ ] **Step 1: 片元成本实测（多抽头 = 每片元多 4 次纹理采样）**

用 `?dev` 的 per-pass GPU 时间戳探针（`tests/gpu-timer.mjs`）对照 `uPuddleSoft` 0 ↔ 默认，看主 pass 增量。
Run: `MC_PORT=8091 npx playwright test tests/gpu-timer.spec.mjs`
Expected: 主 pass 增量在噪声内（约 0.1ms 量级以下）；若显著超预算 ⇒ 降 `PUDDLE_SOFT_K` 默认或改 2 抽头，并在 spec 记实测数字。
⚠️ 开着 `?dev` 的数字**不能与 `docs/m3-baseline.md` 比**（那份基线不带计时）。

- [ ] **Step 2: 消费方回归**

Run: `node tools/run-unit-node.mjs --only=test-puddle-reflect.js,test-wet-surface.js`
Run: `MC_PORT=8091 npx playwright test tests/puddle-reflect.spec.mjs tests/wet-surface.spec.mjs tests/water-fog-continuity.spec.mjs`
Expected: 全绿。`wet-surface.spec` 的既有量测已把 `uPuddleReflect` 置 0 ⇒ 本轮改动对它无影响；若红先怀疑判据。

- [ ] **Step 3: 静态门**

Run: `npm run check`
Expected: exit 0，0 error

- [ ] **Step 4: 文档**

`docs/roadmap.md` 加新版本行（用户原话、两条口径、方案 A 的三层、零新增 pass、实测成本与判据读数、明确「高度未改」）。
`docs/pitfalls.md` 追加本轮实测教训（若有新形态）。
⚠️ 不提交（等用户明确指令）。

- [ ] **Step 5: 交付报告 + 请用户拨定**

报告列出：改了哪些文件、跑了哪些门与读数、三个滑块的默认值与预设档、请用户实玩拨定后把数值告诉我（照值落地并重标判据）。