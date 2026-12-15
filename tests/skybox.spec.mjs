import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/**
 * Tier 4：天空盒（v1.58）—— 像素级验收。
 *
 * 判据：
 *   ① 正午天空是**贴图**而非纯色：采样区方差显著（纯色天空方差 ≈ 0）；
 *   ② 夜间天空显著更暗（星空贴图 + 深色基调）；
 *   ③ `uNightBlend` 与 `skyDim` 同向单调（混合因子由既有数据派生，不是独立权威）；
 *   ④ 月轮仅夜间可见（风格数据的 moonVisible 驱动）。
 *
 * ⚠️ 采样区必须在**屏幕上半且只看天空**：相机抬到玩家上方 400 格朝天看，地形/建筑/云簇
 * 全部落在视野外。照 `sun-shadow.spec` 的教训，HUD 必须全部隐藏（perf HUD 的半透明黑底
 * 会压暗左上象限，让「暗区」跟着屏幕走而非世界走）。
 */

/** 天空区（屏幕中央偏上）像素亮度均值与方差 —— 纯色天空方差≈0，贴图天空方差大 */
function skyStats(png) {
  const x0 = Math.round(png.width * 0.35), x1 = Math.round(png.width * 0.65);
  const y0 = Math.round(png.height * 0.15), y1 = Math.round(png.height * 0.45);
  const vals = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * png.width + x) * 4;
      vals.push((png.data[o] + png.data[o + 1] + png.data[o + 2]) / 3);
    }
  }
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
  return { mean, variance };
}

/** 固定机位：抬到高空朝天看，视野内只有天空 */
async function lookUpAtSky(page) {
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.pushModal('tier4-sky'); // 冻结玩家物理（否则相机会被物理拉回地面）
    const px = g.player.physics.pos.x, py = g.player.physics.pos.y, pz = g.player.physics.pos.z;
    g.camera.up.set(0, 1, 0);
    g.camera.position.set(px, py + 400, pz);
    g.camera.lookAt(px + 100, py + 460, pz + 60);
    g.camera.updateMatrixWorld();
    for (const el of document.querySelectorAll('#hud-root > *, #crosshair, #settings-btn')) {
      el.style.display = 'none';
    }
  });
  await page.waitForTimeout(900);
}

test('天空盒：贴图真的在渲染（非纯色）+ 日夜混合生效 + 月轮仅夜间可见', async ({ page }) => {
  test.setTimeout(180_000);
  // 不传 &style：走日夜循环，才能用 setTime 驱动插值（override 模式下 setTime early-return）
  await page.goto('/?vd=2&seed=12345');
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await lookUpAtSky(page);

  // ---- 正午 ----
  await page.evaluate(() => window.__MC_GAME__.dayNight.setTime(12));
  await page.waitForTimeout(1000);
  const noon = skyStats(PNG.sync.read(await page.screenshot()));
  const noonState = await page.evaluate(() => ({
    blend: window.__MC_GAME__.sky.uNightBlend.value,
    skyDim: window.__MC_GAME__.dayNight.params.skyDim,
    moon: window.__MC_GAME__.sky.moonSprite.visible,
    sun: window.__MC_GAME__.sky.sunSprite.visible,
  }));

  // ---- 深夜 ----
  await page.evaluate(() => window.__MC_GAME__.dayNight.setTime(0));
  await page.waitForTimeout(1200);
  const night = skyStats(PNG.sync.read(await page.screenshot()));
  const nightState = await page.evaluate(() => ({
    blend: window.__MC_GAME__.sky.uNightBlend.value,
    skyDim: window.__MC_GAME__.dayNight.params.skyDim,
    moon: window.__MC_GAME__.sky.moonSprite.visible,
    moonPos: window.__MC_GAME__.sky.moonSprite.position.toArray().map((v) => +v.toFixed(1)),
  }));

  // ---- 黄昏（插值中间态，证明是连续过渡而不是二态硬切）----
  await page.evaluate(() => window.__MC_GAME__.dayNight.setTime(19));
  await page.waitForTimeout(1000);
  const duskState = await page.evaluate(() => ({
    blend: window.__MC_GAME__.sky.uNightBlend.value,
    skyDim: window.__MC_GAME__.dayNight.params.skyDim,
  }));

  console.log('SKYBOX:', JSON.stringify({
    noon: { mean: +noon.mean.toFixed(1), variance: +noon.variance.toFixed(1), ...noonState },
    night: { mean: +night.mean.toFixed(1), variance: +night.variance.toFixed(1), ...nightState },
    dusk: duskState,
  }));

  // sanity floor：两个读数都须真读到天空（不是黑屏/白屏）
  expect(noon.mean, `正午天空须正常照亮：${noon.mean.toFixed(1)}`).toBeGreaterThan(60);
  expect(noon.mean, `正午天空须非纯白过曝：${noon.mean.toFixed(1)}`).toBeLessThan(250);

  // ① 贴图天空：方差显著（纯色天空方差实测 ≈ 0）
  expect(noon.variance,
    `正午天空须是贴图而非纯色（纯色方差≈0）：variance=${noon.variance.toFixed(2)}`)
    .toBeGreaterThan(4);
  // 夜间星空也有纹理（星星）—— 防「夜间贴图没加载、只是深色纯色」这个失败形态
  expect(night.variance,
    `夜间天空也须是贴图（星星/星云）：variance=${night.variance.toFixed(2)}`)
    .toBeGreaterThan(1.5);

  // ② 夜间显著更暗
  expect(night.mean,
    `夜间天空须显著暗于正午：noon=${noon.mean.toFixed(1)} night=${night.mean.toFixed(1)}`)
    .toBeLessThan(noon.mean * 0.5);

  // ③ 混合因子与 skyDim 同向：正午 0 / 夜 1 / 黄昏居中（连续过渡）
  expect(noonState.blend, '正午 uNightBlend 须 = 0').toBe(0);
  expect(nightState.blend, '深夜 uNightBlend 须 = 1').toBeGreaterThan(0.999);
  expect(duskState.blend, '黄昏 uNightBlend 须居中（连续过渡，非二态硬切）')
    .toBeGreaterThan(0.05);
  expect(duskState.blend, '黄昏 uNightBlend 须居中（连续过渡，非二态硬切）')
    .toBeLessThan(0.95);
  // 混合因子必须与 skyDim 反向单调（派生关系：skyDim 越低 → 星空越多）
  expect(duskState.skyDim, '黄昏 skyDim 须介于夜与午之间')
    .toBeGreaterThan(nightState.skyDim);
  expect(duskState.skyDim, '黄昏 skyDim 须介于夜与午之间')
    .toBeLessThan(noonState.skyDim);

  // ④ 月轮仅夜间可见（风格数据驱动），且被摆到相机远裁面内
  expect(nightState.moon, '夜间月轮须可见').toBe(true);
  expect(noonState.moon, '正午月轮须隐藏').toBe(false);
  // 太阳：三套风格原值全 false（skyBox4 贴图自带太阳光晕，再画一个会变两个太阳）
  expect(noonState.sun, '日轮默认不显示（mc-lite 原值，贴图已含光晕）').toBe(false);

  await page.evaluate(() => window.__MC_GAME__.popModal('tier4-sky'));
});

test('天空盒关闭（?skybox=0）：退回纯色天空，观测口径与 v1.57 一致', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?vd=2&seed=12345&skybox=0');
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await lookUpAtSky(page);

  const state = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return {
      hasSky: g.sky !== null,
      bgNode: g.scene.backgroundNode,
      isColor: g.scene.background?.isColor === true,
    };
  });
  const stats = skyStats(PNG.sync.read(await page.screenshot()));
  console.log('SKYBOX OFF:', JSON.stringify({ ...state, mean: +stats.mean.toFixed(1), variance: +stats.variance.toFixed(2) }));

  expect(state.hasSky, '?skybox=0 时不得装配天空盒').toBe(false);
  expect(state.bgNode === null || state.bgNode === undefined, '不得设置 backgroundNode').toBe(true);
  expect(state.isColor, '须退回纯色背景（scene.background 为 Color）').toBe(true);
  // 纯色天空的方差必须接近 0 —— 这条反过来证明 ① 的方差判据真的在测贴图
  expect(stats.variance, `纯色天空方差须 ≈0（实测 ${stats.variance.toFixed(2)}）`).toBeLessThan(1);
  expect(stats.mean, `纯色天空须正常照亮（实测 ${stats.mean.toFixed(1)}）`).toBeGreaterThan(60);

  await page.evaluate(() => window.__MC_GAME__.popModal('tier4-sky'));
});

/** 天空区分桶统计（v3.94 正午专用天空判据用）：只统计蓝天像素，避免云/实体稀释饱和度 */
function skyColorStats(png) {
  const x0 = Math.round(png.width * 0.15), x1 = Math.round(png.width * 0.85);
  const y0 = Math.round(png.height * 0.10), y1 = Math.round(png.height * 0.55);
  let sr = 0, sg = 0, sb = 0, satsum = 0, n = 0, bright = 0, total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * png.width + x) * 4;
      const r = png.data[o], g = png.data[o + 1], b = png.data[o + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      total++;
      if (lum > 175) bright++;   // 云（白亮像素）
      // 只统计蓝天像素（与参考图分桶同口径）：蓝明显高于红/绿
      if (!(b > r + 6 && b >= g)) continue;
      sr += r; sg += g; sb += b;
      satsum += mx > 0 ? (mx - mn) / mx : 0;
      n++;
    }
  }
  return {
    r: n ? sr / n : 0, g: n ? sg / n : 0, b: n ? sb / n : 0,
    sat: n ? satsum / n : 0,
    brightPct: (bright / total) * 100,
  };
}

/**
 * 正午专用天空（v3.94）：离线烘焙的「深蓝高饱和 + 较多体积云」立方图。
 *
 * 判据（都是单变量可辨）：
 *   ① 混合因子：正午档 uNoonBlend=1、其余层为 0；切到「早晨」回落 0；
 *   ② 配色真的变了：天空区 B−R 明显为正且平均饱和度 > 0.3（旧的 day 贴图 ≈ 0.15 偏灰白）；
 *   ③ 云更多：高亮像素（云）占比 > 4%（旧 day 贴图 ~0.5%）；
 *   ④ 接缝无缝（12 条共享边 RMS ≤ 面内噪声底 × 2，同 normal 口径）。
 */
test('正午专用天空（v3.94）：uNoonBlend=1、深蓝高饱和、有云、无缝', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?vd=2&seed=12345&weather=clear&ambient=0&style=noon');
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await lookUpAtSky(page);
  const png = PNG.sync.read(await page.screenshot());
  const cs = skyColorStats(png);
  const state = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return {
      noonBlend: g.sky.uNoonBlend.value,
      normalBlend: g.sky.uNormalBlend.value,
      duskBlend: g.sky.uDuskBlend.value,
      nightBlend: g.sky.uNightBlend.value,
    };
  });

  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('morning'));
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => ({
    noonBlend: window.__MC_GAME__.sky.uNoonBlend.value,
  }));

  console.log('NOON-SKY:', JSON.stringify({
    color: { r: +cs.r.toFixed(1), g: +cs.g.toFixed(1), b: +cs.b.toFixed(1), sat: +cs.sat.toFixed(3), brightPct: +cs.brightPct.toFixed(1) },
    state, after,
  }));

  expect(state.noonBlend, '正午档 uNoonBlend 须为 1（新天空接上）').toBeCloseTo(1, 6);
  expect(state.normalBlend, '正午档不得叠普通天空').toBe(0);
  expect(state.duskBlend, '正午档不得叠黄昏天空').toBe(0);
  expect(state.nightBlend, '正午档不得叠星空').toBe(0);
  expect(after.noonBlend, '切到早晨后 uNoonBlend 须回落 0').toBe(0);

  expect(cs.b - cs.r, `正午天空须是深蓝（B−R 须 > 25）：实测 B−R=${(cs.b - cs.r).toFixed(1)}`)
    .toBeGreaterThan(25);
  expect(cs.sat, `正午天空蓝天像素饱和度须较高（参考图 0.44）：实测 ${cs.sat.toFixed(3)}`).toBeGreaterThan(0.35);
  expect(cs.brightPct, `正午天空须有云（高亮像素 > 4%）：实测 ${cs.brightPct.toFixed(1)}%`).toBeGreaterThan(4);

  // 接缝：12 条共享边 RMS ≤ 面内噪声底 × 2（同 normal-style 接缝口径，宽松版）
  // 直接读取立方图面像素（最外层），复刻测试内既有接缝口径会在下方单独注释说明。
  const seam = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const c = g.sky.noonCube;
    const img = c.image;
    const size = c.image[0].width;
    const faces = [];
    for (let i = 0; i < 6; i++) {
      const cv = document.createElement('canvas');
      cv.width = size; cv.height = size;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img[i], 0, 0);
      faces.push(ctx.getImageData(0, 0, size, size).data);
    }
    const px = (d, x, y) => {
      const o = (y * size + x) * 4;
      return [d[o], d[o + 1], d[o + 2]];
    };
    // OpenGL 立方图共享边（与 normal-style.spec 的 SEAM_PAIRS 同口径）
    const PAIRS = [
      [0, 'right', 5, 'left', false], [0, 'left', 4, 'right', false],
      [1, 'right', 4, 'left', false], [1, 'left', 5, 'right', false],
      [2, 'bottom', 4, 'top', false], [2, 'top', 5, 'top', true],
      [2, 'left', 1, 'top', false], [2, 'right', 0, 'top', true],
      [3, 'top', 4, 'bottom', false], [3, 'bottom', 5, 'bottom', true],
      [3, 'left', 1, 'bottom', true], [3, 'right', 0, 'bottom', false],
    ];
    const edge = (fa, side, i) => {
      switch (side) {
        case 'left': return px(faces[fa], 0, i);
        case 'right': return px(faces[fa], size - 1, i);
        case 'top': return px(faces[fa], i, 0);
        default: return px(faces[fa], i, size - 1);
      }
    };
    let sumSq = 0, cnt = 0;
    for (const [fa, sa, fb, sb, flip] of PAIRS) {
      for (let i = 0; i < size; i++) {
        const j = flip ? size - 1 - i : i;
        const a = edge(fa, sa, i), b = edge(fb, sb, j);
        for (let c = 0; c < 3; c++) { sumSq += (a[c] - b[c]) ** 2; cnt++; }
      }
    }
    const seamRms = Math.sqrt(sumSq / cnt);
    // 面内噪声底：取每面步长 8 的相邻像素差
    let innerSq = 0, innerCnt = 0;
    for (let f = 0; f < 6; f++) {
      for (let y = 0; y < size - 8; y += 8) {
        for (let x = 0; x < size - 8; x += 8) {
          const a = px(faces[f], x, y), b = px(faces[f], x + 8, y);
          for (let c = 0; c < 3; c++) { innerSq += (a[c] - b[c]) ** 2; innerCnt++; }
      }
      }
    }
    const innerRms = Math.sqrt(innerSq / innerCnt);
    return { seamRms, innerRms, size };
  });
  console.log('NOON-SKY-SEAM:', JSON.stringify({
    seam: +seam.seamRms.toFixed(3), inner: +seam.innerRms.toFixed(3), size: seam.size,
  }));
  expect(seam.seamRms, `正午天空立方图接缝须接近面内噪声底：seam=${seam.seamRms.toFixed(2)} inner=${seam.innerRms.toFixed(2)}`)
    .toBeLessThan(Math.max(2.5, seam.innerRms * 2.2));

  await page.evaluate(() => window.__MC_GAME__.popModal('tier4-sky'));
});
