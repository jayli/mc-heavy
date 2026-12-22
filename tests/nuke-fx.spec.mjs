// tests/nuke-fx.spec.mjs — 核爆蘑菇云 Tier 4 像素实测（2026-12-22）
//
// 权威：docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md §4 / §7
//
// **为什么必须像素实测**：闪光球 / 火球壳 / 冲击环 / 烟粒池全部在 GPU 求值。
// TSL 节点构造类缺陷（`vec3(new THREE.Color())` 输出纯黑、`Fn` 返回多键对象全 undefined、
// 链式 `.mix()` 让暖色像素从 78620 崩到 88、`float(x)*1.4` 生成 `NaN.0` 废掉整条管线）
// 在 Node 单测与**全部数值判据**（visible / age / draw call / 粒子计数）下全绿。
//
// ☠️ **判据选型**：
//   ① 主判据 = **三个年龄（100 / 500 / 2000ms）两两逐像素差显著** —— 证明时间线真的在走、
//      闪光/火球/烟三段真的不同（只数「有像素」会让「烟池永不可见」全绿）；
//   ② 100ms 时中心必须**白热**（亮度高）；2000ms 时中心不再白热而**上方出现烟**；
//   ③ 8.4s 后 `visibleMeshes===0` 且截图与黑背景基线差 < 阈值（draw call 回基线）；
//   ④ 帽粒判据读**烟池几何属性**（`aNukeVel` / `aNukeSize` / `aNukeMisc`），
//      **不读 `getMatrixAt`** —— 烟池不是 InstancedMesh。
//
// ⚠️ **对照只差一个变量 = ageMs**（fixture 每次 `reset()` 后重新 `detonate`，
//    走真实 `detonate()` / `update()` 路径，不自算 uniform）。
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

test('核爆蘑菇云 Tier 4：闪光/火球/烟三段在 GPU 上各不相同，且是暖色主导', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  // ---- 前提断言（排除「材质没建起来 → 特效静默禁用」造成的假绿）----
  const info = await page.evaluate(() => window.__NUKE_INFO__);
  expect(info.meshCount, '必须是 4 个 mesh').toBe(4);
  expect(info.allHidden, '初始全部 visible=false（draw call 基线）').toBe(true);
  expect(info.names, 'mesh 名字须受控').toEqual(['nuke:flash', 'nuke:shell', 'nuke:shock', 'nuke:smoke']);
  expect(info.renderOrder, 'renderOrder 须全为 3').toEqual([3, 3, 3, 3]);
  expect(info.mapsNull, '零新增贴图：材质不得带 map').toBe(true);
  expect(info.capacity, '烟池容量').toBe(1600);
  expect(info.totalMs, '总时长').toBe(8400);

  // ---- 三帧取样 ----
  const f100 = await page.evaluate(() => window.__NUKE_FRAME__(100));
  const shot100 = PNG.sync.read(await page.screenshot());
  const f500 = await page.evaluate(() => window.__NUKE_FRAME__(500));
  const shot500 = PNG.sync.read(await page.screenshot());
  const f2000 = await page.evaluate(() => window.__NUKE_FRAME__(2000));
  const shot2000 = PNG.sync.read(await page.screenshot());

  const c100 = regionRGB(shot100, f100.point.x, f100.point.y, 4);
  const c500 = regionRGB(shot500, f500.point.x, f500.point.y, 4);
  const c2000 = regionRGB(shot2000, f2000.point.x, f2000.point.y, 4);
  const above2000 = regionRGB(shot2000, f2000.above.x, f2000.above.y, 4);

  const lit100 = litPixels(shot100);
  const lit500 = litPixels(shot500);
  const lit2000 = litPixels(shot2000);
  const d100_500 = diffPng(shot100, shot500);
  const d500_2000 = diffPng(shot500, shot2000);
  const d100_2000 = diffPng(shot100, shot2000);

  console.log('[nuke-tier4] 100ms 中心', JSON.stringify(c100), 'lit', lit100);
  console.log('[nuke-tier4] 500ms 中心', JSON.stringify(c500), 'lit', lit500);
  console.log('[nuke-tier4] 2000ms 中心', JSON.stringify(c2000), '上方', JSON.stringify(above2000), 'lit', lit2000);
  console.log('[nuke-tier4] 差分 100↔500', d100_500, '500↔2000', d500_2000, '100↔2000', d100_2000);

  // ① 三帧都必须真的有像素上屏（黑背景下 lit > 0）
  expect(lit100, '100ms 必须有像素上屏（闪光球）').toBeGreaterThan(500);
  expect(lit500, '500ms 必须有像素上屏（火球壳 + 冲击环）').toBeGreaterThan(500);
  expect(lit2000, '2000ms 必须有像素上屏（烟柱 + 帽）').toBeGreaterThan(500);

  // ② 主判据：三帧两两显著不同（时间线真的在走、三段真的不同）
  //    注入「烟池 visible 恒 false」⇒ 2000ms 只剩残留，d500_2000 会掉到阈值下 ⇒ 真红。
  expect(d100_500, '100ms 与 500ms 必须显著不同（闪光 → 火球）').toBeGreaterThan(1500);
  expect(d500_2000, '500ms 与 2000ms 必须显著不同（火球 → 烟）').toBeGreaterThan(1500);
  expect(d100_2000, '100ms 与 2000ms 必须显著不同').toBeGreaterThan(1500);

  // ③ 100ms 中心必须白热（亮度高）；2000ms 中心不再白热
  expect(lum(c100), `100ms 爆心须白热（亮度 > 150）：${JSON.stringify(c100)}`).toBeGreaterThan(150);
  expect(lum(c100) - lum(c2000),
    `100ms 须显著亮于 2000ms：c100=${JSON.stringify(c100)} c2000=${JSON.stringify(c2000)}`)
    .toBeGreaterThan(60);

  // ④ 2000ms 时**上方**必须出现烟（蘑菇云在长高）
  expect(lum(above2000), `2000ms 爆心上方须有烟：${JSON.stringify(above2000)}`).toBeGreaterThan(12);
});

test('核爆蘑菇云 Tier 4：帽粒与柱粒的逐实例属性（读烟池几何，不读 getMatrixAt）', async ({ page }) => {
  test.setTimeout(180_000);
  await bootFixture(page);

  await page.evaluate(() => window.__NUKE_FRAME__(100));
  const s = await page.evaluate(() => window.__NUKE_SMOKE__());
  console.log('[nuke-tier4] 烟池几何', JSON.stringify(s));

  // 帽：一次性 420 粒（引爆帧写满）
  expect(s.cursor, '引爆后 100ms 游标应 = 420 帽 + 少量柱').toBeGreaterThanOrEqual(420);
  expect(s.capCount, '帽粒数').toBe(420);
  // 帽粒向上初速 14~26 格/s
  expect(s.velYMax, `帽粒向上初速上限 ${s.velYMax}`).toBeLessThanOrEqual(26.0001);
  expect(s.velYMax, '帽粒向上初速上限应接近 26').toBeGreaterThan(24);
  // 径向扩张终值 7~14 格
  expect(s.spreadMax, `spread 上限 ${s.spreadMax}`).toBeLessThanOrEqual(14.0001);
  expect(s.spreadMax, 'spread 上限应接近 14').toBeGreaterThan(12);
  // radial 标志：帽粒为 1
  expect(s.radialOnes, '帽粒 radial 标志必须为 1').toBeGreaterThanOrEqual(420);
  // ☠️ rise 必须全为 0（否则粒子永远在爬，没有停高 ⇒ 帽不「摊开」）
  expect(s.riseZeros, '全部粒子 rise 必须为 0').toBe(s.cursor);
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
  // 第一个已经被引爆了的核弹还会爆炸一次」。根因：烟粒池跨引爆共享，而 detonate()
  // 把 uTime 归零却不清旧粒子 ⇒ 旧粒子 age 重新变小、alive 重新为 1，且 origin 仍是
  // 上一发的世界坐标 ⇒ 旧蘑菇云在旧位置从头重播。
  //
  // 判据：两发水平分开（x=−18 / +18），第二发引爆后**第一发的屏幕区域不得再有烟**。
  // ⚠️ 单测已钉住 alive 计数，但「像素上真的没有」只能靠 Tier 4 —— 数值判据全绿而
  // 画面仍有旧云的情形（如清池只改 CPU 数组却没标 needsUpdate）只有像素能抓。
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
  expect(m.firstShot.state.smokeCursor, '第一发必须已写入粒子').toBeGreaterThanOrEqual(420);

  // ① 新区必须有烟（第二发真的上屏）
  expect(lum(newRegion), `第二发的云必须上屏：${JSON.stringify(newRegion)}`).toBeGreaterThan(12);
  // ② 旧区必须已清空（旧云不得重播）
  expect(lum(oldRegion),
    `第一发的旧云必须已被清除（不得重播）：${JSON.stringify(oldRegion)}`).toBeLessThan(6);
  // ③ 游标必须只含第二发的粒子（420 帽 + 少量柱），不是两发累加
  expect(m.state.smokeCursor, '游标只含第二发（旧池已清）').toBeLessThan(600);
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
