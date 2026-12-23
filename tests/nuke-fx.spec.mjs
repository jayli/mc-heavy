// tests/nuke-fx.spec.mjs — 核爆蘑菇云 Tier 4 像素实测（2026-12-22）
//
// 移植来源：用户手写实现 `~/jaylli/hanhan/nuke.html`。
//
// **为什么必须像素实测**：五个粒子层 + 壳 + 凝结环全部在 GPU 求值。
// TSL 节点构造类缺陷（`vec3(new THREE.Color())` 输出纯黑、`Fn` 返回多键对象全 undefined、
// 链式 `.mix()` 让暖色像素从 78620 崩到 88、`float(x)*1.4` 生成 `NaN.0` 废掉整条管线）
// 在 Node 单测与**全部数值判据**（visible / age / draw call / 实例数）下全绿。
//
// ☠️ **判据选型**：
//   ① 主判据 = **三个年龄（100 / 500 / 2000ms）两两逐像素差显著** —— 证明时间线真的在走；
//   ② 100ms 白热（实测 lum 239.8）→ 2000ms 橙红（实测 80.9）→ 8000ms 暗烟（实测 40.2）；
//   ③ **暖色主导**：R > G > B（火球与余烬的物理色序）；
//   ④ 8.4s 后 `visibleMeshes===0` 且截图与黑背景基线差 < 阈值；
//   ⑤ 粒子层判据读**静态种子几何 + 零上传 version**（新架构没有按粒属性）。
//
// ⚠️ **对照只差一个变量 = ageMs**（fixture 每次 `reset()` 后重新 `detonate`，
//    走真实 `detonate()` / `update()` 路径，不自算 uniform）。
// ⚠️ **取样点按解析帽高算**（`nukeCapCenterY`）—— 新实现帽中心终态 60 格，
//    写死 y=14 会采到云柱中段或画外空气 ⇒ 判据恒假。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/** 以 (cx,cy) 为中心、半径 r 的方形区域平均 RGB（同 explosion-sprite.spec.mjs 手法） */
function regionRGB(png, cx, cy, r) {
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      const o = (y * png.width + x) * 4;
      sr += png.data[o]; sg += png.data[o + 1]; sb += png.data[o + 2]; n++;
    }
  }
  return { r: sr / n, g: sg / n, b: sb / n };
}

const lum = (c) => (c.r + c.g + c.b) / 3;

/** 两图逐像素差（三通道和 > tol 计 1） */
function diffPng(a, b, tol = 12) {
  let count = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1])
            + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > tol) count++;
  }
  return count;
}

/** 非黑像素数（三通道任一 > thr）—— 黑背景下就是「特效上屏的像素」 */
function litPixels(png, thr = 20) {
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    if (png.data[i] > thr || png.data[i + 1] > thr || png.data[i + 2] > thr) n++;
  }
  return n;
}

async function bootFixture(page) {
  await page.setViewportSize({ width: 400, height: 300 });
  await page.goto('/src/tests/test-nuke-fx.html');
  await page.waitForFunction(
    () => window.__NUKE_READY__ === true || window.__NUKE_ERROR__, null, { timeout: 60_000 },
  );
  const err = await page.evaluate(() => window.__NUKE_ERROR__);
  expect(err, 'fixture 不应报错').toBeUndefined();
}

test('核爆蘑菇云 Tier 4：白热→橙红→暗烟三段在 GPU 上各不相同，且暖色主导', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  // ---- 前提断言（排除「材质没建起来 → 特效静默禁用」造成的假绿）----
  const info = await page.evaluate(() => window.__NUKE_INFO__);
  expect(info.meshCount, '必须是 7 个 mesh（五粒子层 + 壳 + 凝结环）').toBe(7);
  expect(info.allHidden, '初始全部 visible=false（draw call 基线）').toBe(true);
  expect(info.names, 'mesh 名字须受控').toEqual([
    'nuke:skirt', 'nuke:ring', 'nuke:stem', 'nuke:cap', 'nuke:spark', 'nuke:shell', 'nuke:wilson',
  ]);
  // 层间 renderOrder 严格递增（同档会让 three 按距离排序 ⇒ 层间穿插）
  for (let i = 1; i < info.renderOrder.length; i++) {
    expect(info.renderOrder[i], `层 ${i} 的 renderOrder 须递增`).toBeGreaterThan(info.renderOrder[i - 1]);
  }
  expect(info.renderOrder.every((o) => o > 2 && o < 4), '全部落在特效档 3 内').toBe(true);
  expect(info.mapsNull, '零新增美术资源：材质不得带 map').toBe(true);
  expect(info.particleCount, '粒子总数（用户裁定 demo 的 1/4）').toBe(7250);
  expect(info.totalMs, '总时长').toBe(8400);

  // ---- 三帧取样 ----
  const f100 = await page.evaluate(() => window.__NUKE_FRAME__(100));
  const shot100 = PNG.sync.read(await page.screenshot());
  const f500 = await page.evaluate(() => window.__NUKE_FRAME__(500));
  const shot500 = PNG.sync.read(await page.screenshot());
  const f2000 = await page.evaluate(() => window.__NUKE_FRAME__(2000));
  const shot2000 = PNG.sync.read(await page.screenshot());
  const f8000 = await page.evaluate(() => window.__NUKE_FRAME__(8000));
  const shot8000 = PNG.sync.read(await page.screenshot());

  const c100 = regionRGB(shot100, f100.point.x, f100.point.y, 4);
  const c500 = regionRGB(shot500, f500.point.x, f500.point.y, 4);
  const c2000 = regionRGB(shot2000, f2000.point.x, f2000.point.y, 4);
  const c8000 = regionRGB(shot8000, f8000.point.x, f8000.point.y, 4);
  const cap2000 = regionRGB(shot2000, f2000.above.x, f2000.above.y, 4);
  const stem2000 = regionRGB(shot2000, f2000.stem.x, f2000.stem.y, 4);

  const lit100 = litPixels(shot100);
  const lit500 = litPixels(shot500);
  const lit2000 = litPixels(shot2000);
  const lit8000 = litPixels(shot8000);
  const d100_500 = diffPng(shot100, shot500);
  const d500_2000 = diffPng(shot500, shot2000);
  const d100_2000 = diffPng(shot100, shot2000);
  const d2000_8000 = diffPng(shot2000, shot8000);

  console.log('[nuke-tier4] 100ms 爆心', JSON.stringify(c100), 'lit', lit100);
  console.log('[nuke-tier4] 500ms 爆心', JSON.stringify(c500), 'lit', lit500);
  console.log('[nuke-tier4] 2000ms 爆心', JSON.stringify(c2000),
    '帽', JSON.stringify(cap2000), '柱', JSON.stringify(stem2000), 'lit', lit2000);
  console.log('[nuke-tier4] 8000ms 爆心', JSON.stringify(c8000), 'lit', lit8000);
  console.log('[nuke-tier4] 差分 100↔500', d100_500, '500↔2000', d500_2000,
    '100↔2000', d100_2000, '2000↔8000', d2000_8000);

  // ① 四帧都必须真的有像素上屏（黑背景下 lit > 0）
  // 实测：1636 / 8076 / 16325 / 26159 —— 云在长大，覆盖面积单调增
  expect(lit100, '100ms 必须有像素上屏（火球）').toBeGreaterThan(500);
  expect(lit500, '500ms 必须有像素上屏').toBeGreaterThan(2000);
  expect(lit2000, '2000ms 必须有像素上屏（云柱 + 帽）').toBeGreaterThan(8000);
  expect(lit8000, '8000ms 云须铺得更大').toBeGreaterThan(lit2000);

  // ② 主判据：四帧两两显著不同（时间线真的在走）
  // 实测：8386 / 19096 / 17527 / 23109
  expect(d100_500, '100ms 与 500ms 必须显著不同').toBeGreaterThan(3000);
  expect(d500_2000, '500ms 与 2000ms 必须显著不同（火球 → 烟）').toBeGreaterThan(8000);
  expect(d100_2000, '100ms 与 2000ms 必须显著不同').toBeGreaterThan(8000);
  expect(d2000_8000, '2000ms 与 8000ms 必须显著不同（云在翻滚）').toBeGreaterThan(8000);

  // ③ 亮度单调下降：白热 → 橙红 → 暗烟（实测 239.8 / 210.7 / 80.9 / 40.2）
  expect(lum(c100), `100ms 爆心须白热：${JSON.stringify(c100)}`).toBeGreaterThan(180);
  expect(lum(c100) - lum(c2000),
    `100ms 须显著亮于 2000ms：c100=${JSON.stringify(c100)} c2000=${JSON.stringify(c2000)}`)
    .toBeGreaterThan(100);
  expect(lum(c2000) - lum(c8000),
    `2000ms 须亮于 8000ms（余烬在冷却）：${JSON.stringify(c2000)} → ${JSON.stringify(c8000)}`)
    .toBeGreaterThan(20);

  // ④ **暖色主导**：R > G > B（火球与余烬的物理色序）
  // 实测 2000ms {129, 66.7, 46.9} —— 注入「颜色变绿/变蓝」当场红
  for (const [name, c] of [['500ms', c500], ['2000ms', c2000], ['8000ms', c8000]]) {
    expect(c.r - c.g, `${name} 须 R > G：${JSON.stringify(c)}`).toBeGreaterThan(5);
    expect(c.g - c.b, `${name} 须 G > B：${JSON.stringify(c)}`).toBeGreaterThan(0);
  }

  // ⑤ 2000ms 时**帽与柱**都必须有烟（蘑菇云的纵剖面）
  // 实测帽 75.1 / 柱 68.0
  expect(lum(cap2000), `2000ms 帽顶须有烟：${JSON.stringify(cap2000)}`).toBeGreaterThan(30);
  expect(lum(stem2000), `2000ms 云柱须有烟：${JSON.stringify(stem2000)}`).toBeGreaterThan(30);
});

test('核爆蘑菇云 Tier 4：粒子层的静态种子几何与零上传（读几何，不读 getMatrixAt）', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  // 推到 4000ms（云已成形、凝结环已出现过），再读几何
  await page.evaluate(() => window.__NUKE_FRAME__(4000));
  const s = await page.evaluate(() => window.__NUKE_LAYERS__());
  console.log('[nuke-tier4] 粒子层', JSON.stringify(s.layers));

  const byName = Object.fromEntries(s.layers.map((l) => [l.name, l]));
  // 逐层实例数（用户裁定 demo 29000 的 1/4）
  expect(byName.cap.instanceCount, '帽粒数').toBe(3000);
  expect(byName.stem.instanceCount, '柱粒数').toBe(1250);
  expect(byName.skirt.instanceCount, '尘裙粒数').toBe(1750);
  expect(byName.ring.instanceCount, '冲击扬尘粒数').toBe(750);
  expect(byName.spark.instanceCount, '火花粒数').toBe(500);

  for (const l of s.layers) {
    // ☠️ 属性数 ≤7（WebGPU maxVertexBuffers=8）—— 超了管线创建失败、整层零像素
    expect(l.attrCount, `${l.name} 属性数须为 4（position+uv+两组种子）`).toBe(4);
    // 种子值域 [0,1)：shader 的 fract/sqrt 依赖它
    expect(l.seedMin, `${l.name} 种子下界`).toBeGreaterThanOrEqual(0);
    expect(l.seedMax, `${l.name} 种子上界`).toBeLessThan(1);
    // ☠️ **零上传**：推到 4000ms 后 version 仍须为 0（位置全在 shader 解析算出）。
    // 旧写法每帧上传 87.5 KiB；注入「每帧 needsUpdate=true」⇒ version 递增 ⇒ 真红。
    expect(l.versionA, `${l.name} aSeed 不得上传（version 须 0）`).toBe(0);
    expect(l.versionB, `${l.name} aSeed2 不得上传（version 须 0）`).toBe(0);
    expect(l.visible, `${l.name} 4000ms 时应可见`).toBe(true);
  }

  // 层间次序严格递增
  const orders = s.layers.map((l) => l.renderOrder);
  for (let i = 1; i < orders.length; i++) {
    expect(orders[i], `层 ${i} 次序须递增`).toBeGreaterThan(orders[i - 1]);
  }
  expect(s.state.particleCount, '总粒子数').toBe(7250);
});

test('核爆蘑菇云 Tier 4：8.4s 后全部隐藏且与黑背景基线一致（draw call 回基线）', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  // ⚠️ **必须先渲染再截图**：首次 render 之前画布未初始化（透明），与渲染后的黑背景
  // 逐像素不同 ⇒ 差分恒为全屏（实测 120000 = 400×300），判据恒假。
  const idleInfo = await page.evaluate(() => window.__NUKE_IDLE__());
  expect(idleInfo.visibleMeshes, '空闲时 0 个可见 mesh').toBe(0);
  const idle = PNG.sync.read(await page.screenshot());

  const exp = await page.evaluate(() => window.__NUKE_EXPIRE__());
  const after = PNG.sync.read(await page.screenshot());
  expect(exp.visibleMeshes, '8.4s 后全部 mesh 必须隐藏').toBe(0);
  expect(exp.active, '时间线必须已结束').toBe(false);
  expect(diffPng(idle, after), '到期后截图须与黑背景基线一致（无残留像素）').toBe(0);
});

test('核爆蘑菇云 Tier 4：多发引爆不重播旧云（用户 2026-12-22 报障）', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  // ☠️ **用户实玩报障**：「我引爆了一个核弹爆炸了，我再引爆一个核弹爆炸了，
  // 第一个已经被引爆了的核弹还会爆炸一次」。
  //
  // 旧根因：烟粒池跨引爆共享，而 detonate() 把 uTime 归零却不清旧粒子。
  // **新架构下该缺陷在结构上不可能**：位置 = uCenter + 解析位置，换爆心就等于
  // 整朵云搬走，旧位置不存在残留粒子。本用例钉住这个结构性保证。
  //
  // 判据：两发水平分开（x=−60 / +60，> 2×帽半径），第二发引爆后
  // **第一发的屏幕区域不得再有烟**。实测：旧区 lum 0 / 新区 lum 106。
  const gapMs = 2000;   // 第一发已长到 2s（云正在高处）
  const ageMs = 1200;   // 第二发长到 1.2s
  const m = await page.evaluate(
    ([g, a]) => window.__NUKE_MULTISHOT__(g, a), [gapMs, ageMs],
  );
  const shot = PNG.sync.read(await page.screenshot());
  const oldRegion = regionRGB(shot, m.oldRegion.x, m.oldRegion.y, 6);
  const newRegion = regionRGB(shot, m.newRegion.x, m.newRegion.y, 6);
  console.log('[nuke-tier4] 多发：旧区', JSON.stringify(oldRegion),
    '新区', JSON.stringify(newRegion), 'state', JSON.stringify(m.state));

  // 前提：第一发在第二发之前确实有云（否则判据恒真）
  expect(m.firstShot.state.active, '第一发必须已引爆').toBe(true);
  expect(m.firstShot.state.capCenterY, '第一发的帽必须已长高').toBeGreaterThan(20);

  // ① 新区必须有烟（第二发真的上屏）
  expect(lum(newRegion), `第二发的云必须上屏：${JSON.stringify(newRegion)}`).toBeGreaterThan(30);
  // ② 旧区必须已清空（旧云不得重播）
  expect(lum(oldRegion),
    `第一发的旧云必须已被清除（不得重播）：${JSON.stringify(oldRegion)}`).toBeLessThan(6);
  // ③ 时间轴已归零重走（新云从头长）
  expect(m.state.ageMs, '第二发的年龄').toBe(ageMs);
  expect(m.state.explosions, '引爆计数须累加').toBeGreaterThan(1);
});

test('核弹引信红闪 Tier 4：亮半周期真的把方块染红，暗半周期回到宿主灰', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  const info = await page.evaluate(() => window.__NUKE_FLASH_INFO__);
  expect(info.slots, '槽位数').toBe(16);
  expect(info.allHidden, '初始全部 visible=false').toBe(true);
  expect(info.renderOrder.every((v) => v === 3), 'renderOrder 全为 3').toBe(true);

  // 宿主基线（灰方块，无叠加）
  const idle = await page.evaluate(() => window.__NUKE_FLASH_IDLE__());
  expect(idle.visible, '无引信时 0 个可见槽').toBe(0);
  const shotIdle = PNG.sync.read(await page.screenshot());

  // 亮半周期起点（elapsed=0）与暗半周期（elapsed=500）
  const on = await page.evaluate(() => window.__NUKE_FLASH__(0));
  const shotOn = PNG.sync.read(await page.screenshot());
  const off = await page.evaluate(() => window.__NUKE_FLASH__(500));
  const shotOff = PNG.sync.read(await page.screenshot());

  const p = on.point;
  const cIdle = regionRGB(shotIdle, p.x, p.y, 4);
  const cOn = regionRGB(shotOn, p.x, p.y, 4);
  const cOff = regionRGB(shotOff, p.x, p.y, 4);
  console.log('[nuke-tier4] 红闪 宿主', JSON.stringify(cIdle),
    '亮', JSON.stringify(cOn), '暗', JSON.stringify(cOff),
    'visible on/off', on.visible, off.visible);

  expect(on.visible, '亮半周期必须有 1 个可见槽').toBe(1);
  expect(off.visible, '暗半周期必须 0 个可见槽').toBe(0);

  // ① 亮半周期必须显著偏红（R 明显高于 G/B）——「红色闪烁」的像素判据
  expect(cOn.r - cOn.g, `亮时 R 须显著高于 G：${JSON.stringify(cOn)}`).toBeGreaterThan(30);
  expect(cOn.r - cOn.b, `亮时 R 须显著高于 B：${JSON.stringify(cOn)}`).toBeGreaterThan(30);
  // ② 亮半周期相对宿主必须真的变红（不是宿主自己就红）
  expect(cOn.r - cIdle.r, `亮时 R 须高于宿主：on=${JSON.stringify(cOn)} idle=${JSON.stringify(cIdle)}`)
    .toBeGreaterThan(20);
  // ③ 暗半周期必须回到宿主灰（逐像素与基线一致）
  expect(diffPng(shotIdle, shotOff), '暗半周期须与宿主基线逐像素一致（无残留）').toBe(0);
  // ④ 亮/暗两帧必须显著不同（真的在闪，不是常亮）
  expect(diffPng(shotOn, shotOff), '亮暗两帧须显著不同').toBeGreaterThan(200);
});
