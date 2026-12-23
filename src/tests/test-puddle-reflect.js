// src/tests/test-puddle-reflect.js — 积水真倒影（方案 A：复用 ocean reflector RT）Tier 1
//
// 设计稿/复盘：docs/retro-2026-11-23-puddle-mirror-reflection.md
//
// ⚠️ 本文件只守**常量关系与门控**；「是不是真倒影」由 Tier 4 的**内容级判据**承担
// （改变场景内容 ⇒ 倒影跟着变）。亮度类判据对那个缺陷零判别力（用户两次退回的教训）。
import { readGameSource } from './read-game-source.js';
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  PUDDLE_REFLECT_STRENGTH, PUDDLE_REFLECT_EDGE_FADE,
} from '../render/puddle-reflect.js';
import { REFLECT_MIP_LEVEL } from '../render/water-reflect-config.js';
// 2026-12-22：水汪表面凹凸 + 柔化（设计稿 docs/superpowers/specs/2026-12-22-puddle-surface-relief-design.md）
import {
  PUDDLE_RELIEF_AMT, PUDDLE_RELIEF_NEAR, PUDDLE_RELIEF_FAR, PUDDLE_RELIEF_MAX,
  PUDDLE_RELIEF_SCALE_WIDE, PUDDLE_RELIEF_SCALE_FINE, PUDDLE_RELIEF_FINE_K,
  PUDDLE_RELIEF_Z_WIDE, PUDDLE_RELIEF_Z_FINE,
  PUDDLE_SOFT_K, PUDDLE_SOFT_RADIUS, PUDDLE_BLUR_FAR_ADD, PUDDLE_BLUR_LEVEL,
  puddleReliefAt, puddleBlurLevelAt, puddleSoftWeightAt,
  puddleReliefClamp, puddleBlurClamp,
} from '../render/puddle-relief-config.js';

function assertClose(a, b, eps = 1e-9, msg = '') {
  if (!(Math.abs(a - b) <= eps)) throw new Error(`${msg ? msg + ': ' : ''}期望 ${b}±${eps}，实际 ${a}`);
}

/**
 * 读源码文本：Node 走 `fs`，浏览器走 `fetch`（同源静态服务，200 + text/javascript）。
 *
 * ⚠️ **不得写成无条件的 `await import('node:fs')`**：`node:` 协议在浏览器里必然
 * `Failed to fetch dynamically imported module` ⇒ 该用例在 `unit-fast.spec`（**日常门**）
 * 里长期红，而 Node 侧（`npm run test:unit`）一直是绿的 —— 假绿掩盖了真红。
 * 本仓先例：`test-carbine-fx.js:329` / `test-enemy-arrows.js:351` 同手法。
 *
 * @param {string} rel 相对本文件的路径，如 `'../core/game.js'`
 * @returns {Promise<string>}
 */
async function readSource(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window === 'undefined') return (await import('node:fs')).readFileSync(url, 'utf8');
  return (await fetch(url)).text();
}

test('puddle reflect: 强度有界（mix 不钳白）', () => {
  assertTrue(PUDDLE_REFLECT_STRENGTH > 0 && PUDDLE_REFLECT_STRENGTH < 1,
    `强度 ${PUDDLE_REFLECT_STRENGTH} 须 ∈(0,1)`);
});

test('puddle reflect: 边缘淡出带合法（贴边淡出，避免取垃圾像素）', () => {
  assertTrue(PUDDLE_REFLECT_EDGE_FADE > 0 && PUDDLE_REFLECT_EDGE_FADE < 0.5,
    `淡出带 ${PUDDLE_REFLECT_EDGE_FADE} 须 ∈(0,0.5)`);
});

test('puddle relief: 用户拨定的三个默认值（凹凸 0.019 / 朦胧 1 级 / 柔化 25%）', () => {
  // 用户 2026-12-22 实玩拨定：钉**绝对值**而不是只钉关系式
  // （关系式对「默认值被静默改回初值」零判别力）。
  assertEqual(PUDDLE_RELIEF_AMT, 0.019, '凹凸默认 = 用户拨定 0.019');
  assertEqual(PUDDLE_BLUR_LEVEL, 1, '朦胧默认 = 用户拨定 1 级');
  assertEqual(PUDDLE_SOFT_K, 0.25, '柔化默认 = 用户拨定 25%');
  // ☠️ 水汪朦胧与海面已分岔（用户拨 1、海面仍 2）⇒ 不得再读同一份
  assertTrue(PUDDLE_BLUR_LEVEL !== REFLECT_MIP_LEVEL,
    '水汪朦胧须与海面独立（否则用户的 1 级会被静默改回海面的 2 级）');
  assertTrue(Number.isFinite(PUDDLE_BLUR_LEVEL) && PUDDLE_BLUR_LEVEL >= 1,
    'mip 须 ≥1 才提供用户要的「模糊一些」');
});

test('puddle reflect: uPuddleReflect 初值 1，且既有两级锚点不变', async () => {
  const { WET_SURFACE_UNIFORMS: U } = await import('../render/wet-surface.js');
  assertTrue(!!U.uPuddleReflect, '必须有 uPuddleReflect 句柄（第三级零回归锚点）');
  assertEqual(U.uPuddleReflect.value, 1, '真倒影默认开');
  assertEqual(U.uWetPuddleRefl.value, 1, '既有积水开关不变');
  assertEqual(U.uWet.value, 0, '总强度默认仍 0（第一级锚点）');
});

test('puddle reflect: 权重恒有界（全组合扫描）', async () => {
  // CPU 同构：k = STRENGTH × puddleW × uStrength × edge，钳 ≤ STRENGTH
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const edgeAt = (u, v) => {
    const d = Math.min(u, 1 - u, v, 1 - v);
    return clamp01(d / PUDDLE_REFLECT_EDGE_FADE);
  };
  let maxK = 0;
  for (const puddleW of [0, 0.2, 0.5, 0.7682, 1]) {
    for (const strength of [0, 0.5, 1]) {
      for (const u of [0, 0.03, 0.5, 0.97, 1]) {
        const k = Math.min(
          PUDDLE_REFLECT_STRENGTH * puddleW * strength * edgeAt(u, 0.5),
          PUDDLE_REFLECT_STRENGTH,
        );
        assertTrue(k >= 0 && k <= PUDDLE_REFLECT_STRENGTH + 1e-12, `k=${k} 越界`);
        maxK = Math.max(maxK, k);
      }
    }
  }
  assertClose(maxK, PUDDLE_REFLECT_STRENGTH, 1e-9, '上界须真的可达（否则判据恒真）');
});

test('puddle reflect: 三条归零门（关档 / 无积水 / 强度 0）', () => {
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const k = (puddleW, strength) => Math.min(
    PUDDLE_REFLECT_STRENGTH * clamp01(puddleW) * clamp01(strength) * 1, PUDDLE_REFLECT_STRENGTH);
  assertEqual(k(0, 1), 0, '无积水（含墙面：topGate 已乘进 puddleW）');
  assertEqual(k(0.7682, 0), 0, '强度 0 ⇒ 逐位回到 v3.32b');
  assertTrue(k(0.7682, 1) > 0, '正常条件须有倒影');
});

test('puddle reflect: 反射替身材质与主材质同构（只差 RT 采样）', async () => {
  // 守卫：替身必须由同一个 createVoxelMaterials 造，且不传 reflectTexture
  // ⚠️ 两侧读源码（Node 走 fs / 浏览器走 fetch）—— 见 test-wet-surface.js 同名字段的注释：
  // 无条件 `import('node:fs')` 会让浏览器侧（unit-fast.spec，日常门）长期红。
  const src = await readSource('../render/render-world.js');
  const code = src.split('\n')
    .filter((l) => { const t = l.trim(); return t && !t.startsWith('*') && !t.startsWith('//') && !t.startsWith('/*'); })
    .join('\n');
  assertTrue(/createVoxelMaterials\(this\.atlasTexture,\s*this\._sunLight\s*\|\|\s*null,\s*null\)/.test(code),
    '替身材质须用同一个 createVoxelMaterials 且第三参为 null（保证除 RT 外着色完全一致）');
  assertTrue(/beginReflectMaterialSwap\(\)/.test(code), '必须提供材质替身入口');
});

test('puddle reflect: 装配层在反射 pass 前后成对调用守卫与替身', async () => {
  const src = await readGameSource();
  const i = src.indexOf('beginReflectGuard()');
  // ⚠️ **窗口按「到 endReflectGuard() 为止」取，不用固定字符数**（v3.41 实测踩坑）：
  // 原写法 `slice(i, i + 900)` 在本段插入阴影刷新权隔离的注释后，`endReflectGuard()`
  // 落到 900 字符之外（实测跨度 1388）⇒ 判据对**正确的代码**真红。
  // 固定窗口会把「注释变长」误报成「守卫漏调」——判据须锚在结构上，不锚在字节数上。
  const end = src.indexOf('endReflectGuard()', i);
  assertTrue(end > i, 'beginReflectGuard() 之后必须能找到 endReflectGuard()');
  const seg = src.slice(i, end + 'endReflectGuard()'.length);
  assertTrue(seg.includes('beginReflectMaterialSwap()'), '守卫后必须换替身材质');
  assertTrue(/finally\s*\{[\s\S]*?swap\(\)[\s\S]*?endReflectGuard\(\)/.test(seg),
    '必须在 finally 里先恢复材质再结束守卫（异常时不留永久替身）');
  // v3.41：反射期必须冻结阴影刷新权并在 finally 里写回（否则替身 ShadowNode 抢走主贴图刷新）
  assertTrue(/needsUpdate\s*=\s*false[\s\S]*?finally\s*\{[\s\S]*?needsUpdate\s*=\s*\w+/.test(seg),
    '反射期须冻结 shadow.needsUpdate 并在 finally 写回（v3.41 阴影刷新权隔离）');
});

// ---------------- 2026-12-22 水汪表面凹凸 + 柔化（只改采样端，不动镜面高度）----------------
//
// 设计稿：docs/superpowers/specs/2026-12-22-puddle-surface-relief-design.md
// ⚠️ 本节只守**常量关系 / 纯函数序与边界 / 接线结构**；「凹凸与柔化真的上屏」由 Tier 4
// 的位级差分与高频能量承担（mean luma 对柔化零判别力）。

test('puddle relief: 常量合法且噪声层与水汪/云影不相关', () => {
  assertTrue(PUDDLE_RELIEF_AMT > 0 && PUDDLE_RELIEF_AMT <= PUDDLE_RELIEF_MAX, '幅度须 ∈(0,MAX]');
  assertTrue(PUDDLE_RELIEF_NEAR > 0 && PUDDLE_RELIEF_FAR > PUDDLE_RELIEF_NEAR, 'NEAR<FAR');
  assertTrue(PUDDLE_RELIEF_SCALE_WIDE > 0 && PUDDLE_RELIEF_SCALE_FINE > PUDDLE_RELIEF_SCALE_WIDE,
    '细层尺度须更大（λ 更小）');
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
  assertTrue(puddleReliefAt((PUDDLE_RELIEF_NEAR + PUDDLE_RELIEF_FAR) / 2) > 0,
    '中间须仍有值（否则判据恒真）');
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
  assertEqual(puddleBlurClamp('x'), PUDDLE_BLUR_LEVEL, '非法回落水汪自己的默认（1 级，不是海面的 2）');
});

test('puddle relief: 三个 uniform 初值 = 表默认，既有四级锚点不变', async () => {
  const { PUDDLE_RELIEF_UNIFORMS: R } = await import('../render/puddle-reflect.js');
  assertClose(R.uPuddleRelief.value, PUDDLE_RELIEF_AMT, 1e-12, '凹凸默认');
  assertClose(R.uPuddleBlur.value, PUDDLE_BLUR_LEVEL, 1e-12, '朦胧默认 = 水汪自己的 1 级');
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
  assertTrue(!/reflectTexture\.clone\(\)/.test(code),
    '禁止 clone（value 独立 ⇒ 停在占位 RT ⇒ 采到空图）');
  assertTrue(/vec3\(\s*\w+\.r\s*,\s*\w+\.g\s*,\s*\w+\.b\s*\)/.test(code),
    '必须显式拆分量（vec3(node) 在 WebGPU 静默输出黑）');
  assertTrue(!/\buTime\b|performance\.now|Date\.now|\btime\(/.test(code),
    '不得引入时钟（用户口径：静态凹凸）');
  assertTrue(!/\.toVar\(\)|\.assign\(/.test(code),
    '不得用 toVar/assign（本函数不在 Fn 体内 ⇒ 无 stack）');
  assertTrue(code.includes('mx_noise_vec3') || code.includes('perlinVec'),
    '噪声须用连续 perlin（不用 hash(floor)）');
});

test('puddle relief: 面板三项与 setter 一一对应（接线守卫）', async () => {
  const dock = await readSource('../ui/water-reflect-dock.js');
  const game = await readGameSource();
  for (const [key, setter] of [
    ['puddleRelief', 'setPuddleRelief'],
    ['puddleBlur', 'setPuddleBlur'],
    ['puddleSoft', 'setPuddleSoft'],
  ]) {
    assertTrue(dock.includes(`key: '${key}'`), `面板缺滑块 ${key}`);
    assertTrue(dock.includes(`g.${setter}(v)`), `面板 ${key} 未接 ${setter}`);
    assertTrue(new RegExp(`${setter}\\(v\\)\\s*\\{`).test(game), `Game 缺 ${setter}`);
  }
  // 预设三档都必须带上三项（否则「换档」把水汪留在上一档 ⇒ 静默不一致）
  // ⚠️ 窗口锚在**函数体**上（从 `const presets = [` 到 `this._presetIndex`），
  //    不用「cyclePreset() 到 toggleFold()」—— 那会把 JSDoc 里的同名词也算进去（恒真风险）。
  const pStart = dock.indexOf('const presets = [');
  const pEnd = dock.indexOf('this._presetIndex', pStart);
  assertTrue(pStart > 0 && pEnd > pStart, '预设数组须存在');
  const presetSeg = dock.slice(pStart, pEnd);
  for (const key of ['puddleRelief', 'puddleBlur', 'puddleSoft']) {
    const hits = presetSeg.split(`${key}:`).length - 1;
    assertTrue(hits >= 3, `预设里 ${key} 只出现 ${hits} 次（须三档都有）`);
  }
});