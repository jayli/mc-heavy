// tests/normal-style.spec.mjs — Tier 4：「普通」环境风格（v3.44，ASHLAR 光影移植）像素级验收
//
// 设计文档：docs/superpowers/specs/2026-11-27-normal-env-style-ashlar-port-design.md
//
// ## 被测内容
//
// 第 5 档手动风格 `normal`：离线烘焙的 ASHLAR 大气立方图 + 上游 AgX+punch 色调映射
// + per-style 的直射/环境比（v3.53 用户实调：shadowFloor 0.399 / hemiGround 0.12 / sunIntensity 1.282）。
//
// ## 判据为什么这样定（都是实测口径，不是想象）
//
// ① **天空真的换成第 5 套**：`uNormalBlend=1` 且天空色与正午可区分。
//    ⚠️ 不用绝对色阈值 —— 大气天空的色随方位/仰角差很大，绝对阈值只会变成「重烘就红」。
// ② **色调映射真的生效**：同一机位同一几何，normal vs noon 的读数必须不同。
//    ⚠️ 这条不能只看「天空变了」—— 天空换了贴图本来就会变。必须**关掉天空盒**
//    （`?skybox=0`）做单变量对照，那时唯一变量就是 toneMapping + 三个光影参数。
// ③ **直射/环境比真的拉开**：顶面/背光面亮度比显著高于正午。
//    这是上游照片感的主因（实测上游 4.26 vs 本仓正午 1.63），也是本档的核心价值。
// ④ **零回归**：其余四档与自动循环，`uNormalBlend` 恒 0、三个 uniform 恒全局常量、
//    toneMapping 恒 ACES ⇒ 天空与着色逐位不变。
// ⑤ **接缝**：立方图 12 条共享边的 RMS 与面内噪声底同量级（照 night-sky-seam 口径）。
// ⑥ **面板落位**：「普通」在末位，点了真的切过去（既有「傍晚紧挨正午」不受影响）。
//
// ## 反例注入（负向验证）
//
// - `VISUAL_STYLES.normal.normalBlend` 改 0 → 用例 ① 真 FAIL（天空回落白天/夜混合）
// - `_apply` 里三个 uniform 恒写全局常量 → 用例 ③ 真 FAIL（对比回到正午水平）
// - `toneMapping` 字段删掉 → 用例 ② 真 FAIL（读数回到 ACES）
//
// ⚠️ HUD 必须隐藏：perf HUD 的半透明黑底会压暗左上象限（sun-shadow.spec 的既有教训）。
// ⚠️ 采样关阴影：uShadowStrength 会让整屏亮度随影区面积浮动（既有 spec 同款隔离）。
// ⚠️ 「世界稳定」不能只看队列归零 —— 要等 sections 停止增长（既有 waitWorldSettled 口径）。

import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/**
 * 立方体六面的 12 条共享边（OpenGL 约定，v 向下为 +）。最后一项 = 对面是否需翻转。
 * **与 `night-sky-seam.spec.mjs` 逐字同源**（那条口径已实测验证）。
 */
const SEAM_PAIRS = [
  ['posx', 'right', 'negz', 'left', false],
  ['posx', 'left', 'posz', 'right', false],
  ['negx', 'right', 'posz', 'left', false],
  ['negx', 'left', 'negz', 'right', false],
  ['posy', 'bottom', 'posz', 'top', false],
  ['posy', 'top', 'negz', 'top', true],
  ['posy', 'left', 'negx', 'top', false],
  ['posy', 'right', 'posx', 'top', true],
  ['negy', 'top', 'posz', 'bottom', false],
  ['negy', 'bottom', 'negz', 'bottom', true],
  ['negy', 'left', 'negx', 'bottom', true],
  ['negy', 'right', 'posx', 'bottom', false],
];

/** 屏幕相对区域的统计（0..1 坐标） */
function region(png, fx0, fy0, fx1, fy1) {
  const x0 = Math.round(png.width * fx0), x1 = Math.round(png.width * fx1);
  const y0 = Math.round(png.height * fy0), y1 = Math.round(png.height * fy1);
  let sr = 0, sg = 0, sb = 0, n = 0;
  const lums = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * png.width + x) * 4;
      sr += png.data[o]; sg += png.data[o + 1]; sb += png.data[o + 2];
      lums.push(0.2126 * png.data[o] + 0.7152 * png.data[o + 1] + 0.0722 * png.data[o + 2]);
      n++;
    }
  }
  lums.sort((a, b) => a - b);
  return {
    r: sr / n, g: sg / n, b: sb / n,
    warm: (sr - sb) / n,
    lum: lums.reduce((a, b) => a + b, 0) / n,
    p5: lums[Math.floor(n * 0.05)],
    p95: lums[Math.floor(n * 0.95)],
  };
}

/** 等世界真稳（照既有 spec：sections 连续两次不变 + 全队列归零） */
async function waitWorldSettled(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const s = g.scheduler.stats();
    const sections = g.renderStats().sections;
    const prev = window.__MC_STABLE_PREV__;
    window.__MC_STABLE_PREV__ = sections;
    return prev === sections
      && s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0
      && s.pendingMesh === 0 && s.lightInflight === 0 && s.lightQueued === 0 && s.uploadQueue === 0;
  }, null, { timeout: 120_000, polling: 500 });
}

/** 起页 + 隐藏 HUD（阴影按需关，见各用例） */
async function boot(page, url) {
  await page.goto(url);
  await waitWorldSettled(page);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('#hud-root > *, #crosshair, #settings-btn')) {
      el.style.display = 'none';
    }
  });
}

/** 抬到高空朝指定方位平视（视野内主要是天空） */
async function lookSky(page, azimDeg, elevDeg = 12, height = 260) {
  await page.evaluate(({ azim, elev, h }) => {
    const g = window.__MC_GAME__;
    if (!g.__tier4Modal) { g.pushModal('tier4-normal'); g.__tier4Modal = true; }
    g.camera.up.set(0, 1, 0);
    const px = g.player.physics.pos.x, pz = g.player.physics.pos.z;
    const a = azim * Math.PI / 180, e = elev * Math.PI / 180;
    g.camera.position.set(px, h, pz);
    g.camera.lookAt(px + Math.sin(a) * 100, h + 100 * Math.tan(e), pz + Math.cos(a) * 100);
    g.camera.updateMatrixWorld();
  }, { azim: azimDeg, elev: elevDeg, h: height });
  await page.waitForTimeout(500);
}

/** 读本档全部相关 uniform / renderer 状态（判据的接线证据） */
async function readState(page) {
  return page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const u = g.renderWorld.materials.dayNight;
    // v3.53：punch 两参数 per-style 化 ⇒ 读**真实运行时 uniform**（GPU 侧接线证据）。
    // 模块顶层单例，dynamic import 拿到的就是 DayNight._apply 写的那一份。
    const tm = await import('/src/render/ashlar-tonemap.js');
    return {
      normalBlend: g.sky?.uNormalBlend?.value ?? null,
      duskBlend: g.sky?.uDuskBlend?.value ?? null,
      nightBlend: g.sky?.uNightBlend?.value ?? null,
      shadowFloor: u.uShadowFloor.value,
      hemiGround: u.uHemiGround.value,
      sunIntensity: u.uSunIntensity.value,
      shadowStrength: u.uShadowStrength.value,
      skyDim: u.uSkyDim.value,
      toneMapping: g.renderer.toneMapping,
      exposure: g.renderer.toneMappingExposure,
      style: g.dayNight._styleOverride,
      punchGamma: tm.ASHLAR_PUNCH_UNIFORMS.uPunchGamma.value,
      punchSat: tm.ASHLAR_PUNCH_UNIFORMS.uPunchSat.value,
    };
  });
}

test('普通①：天空真的换成第 5 套立方图（uNormalBlend=1），且与正午可区分', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, '/?vd=2&seed=12345&weather=clear&ambient=0');
  await page.evaluate(() => window.__MC_GAME__.setShadowsEnabled(false));

  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('noon'));
  await lookSky(page, 70);
  const noon = region(PNG.sync.read(await page.screenshot()), 0.2, 0.12, 0.8, 0.38);
  const noonState = await readState(page);

  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('normal'));
  await lookSky(page, 70);
  const normal = region(PNG.sync.read(await page.screenshot()), 0.2, 0.12, 0.8, 0.38);
  const normalState = await readState(page);

  console.log('NORMAL-SKY:', JSON.stringify({
    noon: { warm: +noon.warm.toFixed(1), lum: +noon.lum.toFixed(1) },
    normal: { warm: +normal.warm.toFixed(1), lum: +normal.lum.toFixed(1) },
    noonState, normalState,
  }));

  // ① 混合因子：normal 必须是纯第 5 套，且不叠星空/黄昏
  expect(normalState.normalBlend, '普通档 uNormalBlend 必须为 1（贴图接上）').toBeCloseTo(1, 6);
  expect(normalState.nightBlend, '普通档不得叠星空').toBe(0);
  expect(normalState.duskBlend, '普通档不得叠黄昏').toBe(0);
  // ② 零回归：正午档 normalBlend 必须是 0
  expect(noonState.normalBlend, '正午档 uNormalBlend 必须为 0（零回归）').toBe(0);
  // ③ 天空真的不同（换了贴图 + 换了色调映射）
  const skyDelta = Math.abs(normal.lum - noon.lum);
  expect(skyDelta, `普通与正午的天空亮度须可区分：normal=${normal.lum.toFixed(1)} noon=${noon.lum.toFixed(1)}`)
    .toBeGreaterThan(3);
  // sanity floor：两边都真读到天空（不是黑屏/白屏）
  expect(noon.lum, '正午天空亮度异常（判据基准失效）').toBeGreaterThan(60);
  expect(normal.lum, '普通天空亮度异常').toBeGreaterThan(40);
  expect(normal.lum, '普通天空不得过曝成白屏').toBeLessThan(250);
});

test('普通②：色调映射与光影参数真的生效（关天空盒做单变量对照）', async ({ page }) => {
  test.setTimeout(300_000);
  // ⚠️ ?skybox=0：去掉「换贴图」这个变量，剩下的差异只来自 toneMapping + 三个光影参数
  await boot(page, '/?vd=2&seed=12345&weather=clear&ambient=0&skybox=0');
  await page.evaluate(() => window.__MC_GAME__.setShadowsEnabled(false));

  // 俯视一个受光平台（同 sun-shadow.spec 的手法，但这里只要「同一机位同一几何」）
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const px = g.player.physics.pos.x, pz = g.player.physics.pos.z;
    g.camera.up.set(0, 1, 0);
    g.camera.position.set(px + 3, 120, pz + 0.5);
    g.camera.lookAt(px + 0.5, 20, pz + 0.5);
    g.camera.updateMatrixWorld();
  });
  await page.waitForTimeout(600);

  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('noon'));
  await page.waitForTimeout(600);
  const noon = region(PNG.sync.read(await page.screenshot()), 0.25, 0.35, 0.75, 0.75);
  const noonState = await readState(page);

  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('normal'));
  await page.waitForTimeout(600);
  const normal = region(PNG.sync.read(await page.screenshot()), 0.25, 0.35, 0.75, 0.75);
  const normalState = await readState(page);

  const { ASHLAR_TONE_MAPPING, ACES_FILMIC_TONE_MAPPING } = await page.evaluate(async () => {
    const m = await import('/src/render/ashlar-tonemap-config.js');
    return { ASHLAR_TONE_MAPPING: m.ASHLAR_TONE_MAPPING, ACES_FILMIC_TONE_MAPPING: m.ACES_FILMIC_TONE_MAPPING };
  });

  console.log('NORMAL-GRADE:', JSON.stringify({
    noon: { lum: +noon.lum.toFixed(1), p5: +noon.p5.toFixed(1), p95: +noon.p95.toFixed(1) },
    normal: { lum: +normal.lum.toFixed(1), p5: +normal.p5.toFixed(1), p95: +normal.p95.toFixed(1) },
    noonState, normalState,
  }));

  // ① toneMapping 真的切了（这是「注册 + 写入」两步都成功的证据）
  expect(normalState.toneMapping, '普通档须用自定义 AgX id').toBe(ASHLAR_TONE_MAPPING);
  expect(noonState.toneMapping, '正午档须回落 ACES（零回归）').toBe(ACES_FILMIC_TONE_MAPPING);
  // ② 三个光影参数真的写了本档值（v3.53 用户实调）
  expect(normalState.shadowFloor, '普通档地板须为 0.399').toBeCloseTo(0.399, 6);
  expect(normalState.hemiGround, '普通档半球须为 0.12').toBeCloseTo(0.12, 6);
  expect(normalState.sunIntensity, '普通档太阳强度须为 1.282').toBeCloseTo(1.282, 6);
  expect(noonState.shadowFloor, '正午地板须回落 0.38').toBeCloseTo(0.38, 6);
  expect(noonState.hemiGround, '正午半球须回落 0.6').toBeCloseTo(0.6, 6);
  // ③ skyDim 耦合：本档取 1.2（v3.57 用户指定，v3.53 的 0.95 作废）。
  // ⚠️ **不能在本用例里钉 shadowStrength === skyDim**：本 spec 开头已
  // `setShadowsEnabled(false)` 隔离阴影这个变量（既有口径）⇒ shadowStrength 恒 0，
  // 那是**正确的关阴影行为**，不是耦合被拆。耦合判据另开一条开阴影的用例（下方⑧）。
  expect(normalState.skyDim, '普通档 skyDim 须为 1.2').toBeCloseTo(1.2, 6);
  expect(normalState.shadowStrength, '关阴影时浓度须为 0（既有隔离口径）').toBe(0);
  // ③b v3.53：punch 两参数 per-style 化，真的写到运行时 uniform
  expect(normalState.punchGamma, '普通档对比度须为 1.34').toBeCloseTo(1.34, 6);
  expect(normalState.punchSat, '普通档饱和度须为 0.94').toBeCloseTo(0.94, 6);
  expect(noonState.punchGamma, '正午回落全局常量 1.28（per-style 不残留）').toBeCloseTo(1.28, 6);
  expect(noonState.punchSat, '正午回落全局常量 1.17').toBeCloseTo(1.17, 6);
  // ④ 画面真的不同（关天空盒后唯一变量就是色调映射 + 光影参数）
  const delta = Math.abs(normal.lum - noon.lum);
  expect(delta, `关天空盒后两档画面仍须可区分（证明色调映射/光影参数生效）：Δ=${delta.toFixed(2)}`)
    .toBeGreaterThan(2);
  // ⑤ 动态范围：两档的亮度分布必须真的不同（
  //   ⚠️⚠️ **v3.57 作废了旧断言「暗部仍比正午黑」** —— 它不是回归，是旧论断的前提没了：
  //   v3.53 时 normal p5 **35.9** vs noon **36**，注释自己已经写了「只差 0.1 灰阶、
  //   判别力已接近零」；v3.57 用户把 skyDim 0.95 → 1.2（提亮天光）后实测
  //   normal p5 **44.7**、noon 36 ⇒ 方向翻转，而 p95 仍然压缩（见 ⑤b）。
  //   这不是放宽门禁，而是**把一条已失效又写错方向的判据换掉**：skyDim 是用户直控的
  //   亮度旋钮，用它论证「暗部一定更黑」本来就与「可调」矛盾。
  //   新判据落在仍然守恒的不变式上：两档 p5 必须真的分开（哪怕 normal 更亮），
  //   否则说明天空/色调映射根本没切。
  expect(Math.abs(normal.p5 - noon.p5),
    `两档暗部须真的分开（证明色调映射与光影参数生效）：normal p5=${normal.p5.toFixed(1)} noon=${noon.p5.toFixed(1)}`)
    .toBeGreaterThan(3);
  // ⑤b **强判别量：亮端被压缩**（v3.53 补，v3.57 仍成立）—— 同机位 p95 实测
  // **163.8 vs 200.5**（skyDim 1.2 后不变，因为 p95 落在受光面上，天光没变）。
  // 差 **36.7 灰阶**。这才是本档「对比更柔」的可观测形态：AgX 肩部 + 低曝光把亮端拉下来。
  // 下界 10 灰阶：远低于实测差，但足以拓「两档曲线没真的切换」（那时 p95 会趋同）。
  expect(normal.p95, `普通档亮端须明显低于正午（曲线真的切了）：normal p95=${normal.p95.toFixed(1)} noon p95=${noon.p95.toFixed(1)}`)
    .toBeLessThan(noon.p95 - 10);
});

test('普通③：其余四档与自动循环逐位零回归', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, '/?vd=2&seed=12345&weather=clear&ambient=0');
  await page.evaluate(() => window.__MC_GAME__.setShadowsEnabled(false));
  await lookSky(page, 70);

  const { ACES_FILMIC_TONE_MAPPING } = await page.evaluate(async () => {
    const m = await import('/src/render/ashlar-tonemap-config.js');
    return { ACES_FILMIC_TONE_MAPPING: m.ACES_FILMIC_TONE_MAPPING };
  });

  // 基准：正午先拍一张，最后再切回正午拍一张 —— 必须逐位相同（证明 normal 不残留）
  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('noon'));
  await page.waitForTimeout(600);
  const before = PNG.sync.read(await page.screenshot());

  const states = {};
  for (const style of ['morning', 'noon', 'dusk', 'night', 'normal']) {
    await page.evaluate((s) => window.__MC_GAME__.setVisualStyle(s), style);
    await page.waitForTimeout(500);
    states[style] = await readState(page);
  }
  console.log('NORMAL-ZEROREG:', JSON.stringify(states));

  for (const style of ['morning', 'noon', 'dusk', 'night']) {
    expect(states[style].normalBlend, `${style} 的 uNormalBlend 必须为 0`).toBe(0);
    expect(states[style].shadowFloor, `${style} 地板须回落全局 0.38`).toBeCloseTo(0.38, 6);
    expect(states[style].hemiGround, `${style} 半球须回落全局 0.6`).toBeCloseTo(0.6, 6);
    expect(states[style].sunIntensity, `${style} 强度须回落全局 0.775`).toBeCloseTo(0.775, 6);
    expect(states[style].toneMapping, `${style} 色调映射须回落 ACES`).toBe(ACES_FILMIC_TONE_MAPPING);
  }

  // 自动循环（setStyle(null)）同样零回归
  await page.evaluate(() => window.__MC_GAME__.setVisualStyle(null));
  await page.waitForTimeout(500);
  const auto = await readState(page);
  expect(auto.normalBlend, '自动循环 uNormalBlend 必须为 0').toBe(0);
  expect(auto.shadowFloor, '自动循环地板须为全局常量').toBeCloseTo(0.38, 6);
  expect(auto.toneMapping, '自动循环色调映射须为 ACES').toBe(ACES_FILMIC_TONE_MAPPING);

  // 切回正午：与基准逐位相同（normal 档不留任何残留）
  await page.evaluate(() => window.__MC_GAME__.setVisualStyle('noon'));
  await lookSky(page, 70);
  await page.waitForTimeout(700);
  const after = PNG.sync.read(await page.screenshot());
  let diffBytes = 0;
  for (let i = 0; i < before.data.length; i++) {
    if (before.data[i] !== after.data[i]) diffBytes++;
  }
  console.log('NORMAL-ZEROREG-DIFF:', diffBytes);
  expect(diffBytes, '切到普通再切回正午，画面必须逐位回到基准（无残留）').toBe(0);
});

test('普通④：面板「普通」在末位，点了真的切过去', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, '/?vd=2&seed=12345&weather=clear');
  await page.evaluate(() => document.getElementById('settings-btn').click());
  await page.waitForTimeout(400);

  const labels = await page.evaluate(() => {
    const items = [...document.querySelectorAll('#settings-modal .mc-item')];
    const row = items.find((i) => i.textContent.includes('环境风格'));
    return [...row.querySelectorAll('button')].map((b) => b.textContent);
  });
  console.log('NORMAL-PANEL:', JSON.stringify(labels));

  expect(labels[0], '「自动」仍在首位').toBe('自动');
  expect(labels.at(-1), '「普通」在末位（用户裁定）').toBe('普通');
  const noonIdx = labels.indexOf('正午');
  expect(labels[noonIdx + 1], '「傍晚」仍紧挨「正午」右边（既有关系式不变）').toBe('傍晚');

  // 文案不折行（面板有「不得出现纵向滚动条」的冻结断言）
  const rowMetrics = await page.evaluate(() => {
    const items = [...document.querySelectorAll('#settings-modal .mc-item')];
    const row = items.find((i) => i.textContent.includes('环境风格'));
    const btns = [...row.querySelectorAll('button')];
    return btns.map((b) => ({ text: b.textContent, h: b.getBoundingClientRect().height }));
  });
  const heights = rowMetrics.map((b) => b.h);
  const maxH = Math.max(...heights), minH = Math.min(...heights);
  console.log('NORMAL-PANEL-BTN:', JSON.stringify(rowMetrics));
  expect(maxH - minH, `六个按钮高度须一致（不一致说明有文案折行）：${JSON.stringify(heights)}`)
    .toBeLessThan(1.5);

  await page.locator('#settings-modal .mc-item', { hasText: '环境风格' })
    .locator('button', { hasText: '普通' }).click();
  await page.waitForTimeout(500);
  const state = await page.evaluate(() => ({
    normalBlend: window.__MC_GAME__.sky.uNormalBlend.value,
    style: window.__MC_GAME__.dayNight._styleOverride,
    stored: JSON.parse(localStorage.getItem('mc_heavy_settings_v1') || '{}').visualStyle,
  }));
  expect(state.normalBlend, '点「普通」后 uNormalBlend 须为 1').toBeCloseTo(1, 6);
  expect(state.style, '引擎侧须切到 normal').toBe('normal');
  expect(state.stored, '选择须持久化').toBe('normal');
});

test('普通⑥：立方图 12 条共享边无缝（绝对接缝 ≤ 白天基准 + 量化残差上界）', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');

  // ⚠️ 判据口径照搬 `night-sky-seam.spec.mjs`：**相对比值**而不是裸 RMS。
  // 理由（那边已实测）：用户认可的白天基准裸 RMS 是 1.90 而不是 0（JPEG 量化残差），
  // 看不见是因为它不比面内普通相邻像素落差更大。裸 RMS 会给出错误结论。
  const measure = async (dir) => page.evaluate(async ({ dir, pairs }) => {
    const NAMES = ['posx', 'negx', 'posy', 'negy', 'posz', 'negz'];
    const faces = {};
    for (const n of NAMES) {
      const img = new Image();
      img.src = `${dir}/${n}.jpg`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      faces[n] = { w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
    }
    const pix = (f, x, y) => {
      const a = faces[f]; const i = ((y * a.w) + x) * 4;
      return [a.data[i], a.data[i + 1], a.data[i + 2]];
    };
    const edge = (f, side) => {
      const a = faces[f]; const out = [];
      if (side === 'top') for (let x = 0; x < a.w; x++) out.push(pix(f, x, 0));
      else if (side === 'bottom') for (let x = 0; x < a.w; x++) out.push(pix(f, x, a.h - 1));
      else if (side === 'left') for (let y = 0; y < a.h; y++) out.push(pix(f, 0, y));
      else for (let y = 0; y < a.h; y++) out.push(pix(f, a.w - 1, y));
      return out;
    };
    const rms = (A, B) => {
      let s = 0;
      for (let i = 0; i < A.length; i++) for (let c = 0; c < 3; c++) { const d = A[i][c] - B[i][c]; s += d * d; }
      return Math.sqrt(s / (A.length * 3));
    };
    const seams = [];
    for (const [fa, sa, fb, sb, flip] of pairs) {
      const A = edge(fa, sa);
      let B = edge(fb, sb);
      if (flip) B = B.slice().reverse();
      seams.push(rms(A, B));
    }
    const inner = [];
    for (const n of NAMES) {
      const a = faces[n];
      for (const t of [0.15, 0.3, 0.45, 0.6, 0.75]) {
        const x = Math.floor(a.w * t);
        const c1 = [], c2 = [];
        for (let y = 0; y < a.h; y++) { c1.push(pix(n, x, y)); c2.push(pix(n, x + 1, y)); }
        inner.push(rms(c1, c2));
      }
    }
    const seamMean = seams.reduce((s, x) => s + x, 0) / seams.length;
    const innerMean = inner.reduce((s, x) => s + x, 0) / inner.length;
    return { seamMean, seamMax: Math.max(...seams), innerMean, ratio: seamMean / innerMean };
  }, { dir, pairs: SEAM_PAIRS });

  const normal = await measure('/assets/sky/normal');
  const day = await measure('/assets/sky/day');
  console.log('NORMAL-SKY-SEAM:', JSON.stringify({
    normal: { seam: +normal.seamMean.toFixed(3), max: +normal.seamMax.toFixed(3), inner: +normal.innerMean.toFixed(3), ratio: +normal.ratio.toFixed(3) },
    day: { seam: +day.seamMean.toFixed(3), inner: +day.innerMean.toFixed(3), ratio: +day.ratio.toFixed(3) },
  }));

  // 主判据：**绝对接缝 RMS 不得比白天基准更差**。
  //
  // ⚠️⚠️ **为何不用 night-sky-seam 那套「接缝/面内噪声底」比值**（本轮实测否定）：
  // 那套口径的前提是「贴图有照片级高频内容」，噪声底与 JPEG 残差同量级。
  // 本档是**程序化平滑天空**：面内噪声底只 **0.144**（day 是 1.075，小 7.5 倍），
  // 而 JPEG 量化残差是**固定的 ±1~2**（不随内容平滑而变小）
  // ⇒ 比值 = 0.353/0.144 = **2.459**，反而比 day 的 1.765 「差」—— 但它的
  // **绝对接缝比 day 小 5.4 倍**（0.353 vs 1.897）。比值在这里是**错的仪器**。
  //
  // 判决性实测（编码前真值，一次性探针）：posy.bottom 与 posz.top 是同一批方向，
  // 方向差 **0.00e+0**、编码前接缝 RMS **0.000000**、最大单点差 **0.000000**
  // ⇒ 几何上精确无缝，磁盘上那 ±1~2 **全部**来自 JPEG 量化。
  // （四条 negy 共享边在磁盘上就是 **0**，也佐证方向数学正确。）
  //
  // 故判据改成：绝对接缝 ≤ 白天基准（用户认可的「看不到边角」样本）。
  // 它问的是「有没有比那张更差」，而不是被自身平滑度惩罚。
  expect(normal.seamMean,
    `普通天空绝对接缝 ${normal.seamMean.toFixed(3)} 比白天基准 ${day.seamMean.toFixed(3)} 更差`)
    .toBeLessThanOrEqual(day.seamMean);
  // 量化残差上界：平滑图的 JPEG 残差应在亚灰阶量级（实测 max 0.769）。
  // 这条才能拓「真的出了几何接缝」：方向数学写错时接缝会是几到几十个灰阶（参考
  // mc-lite 原夜空 41.09），与 1.5 差一个数量级以上，不贴线。
  expect(normal.seamMax,
    `单条边最大接缝 ${normal.seamMax.toFixed(3)} 超出 JPEG 量化残差量级（几何接缝？）`)
    .toBeLessThan(1.5);
  // sanity floor：噪声底不得为 0（否则贴图可能是纯色/全黑，什么都没测到）
  expect(normal.innerMean, '普通天空噪声底过低（贴图可能是纯色）').toBeGreaterThan(0.05);
  expect(day.innerMean, '白天噪声底异常（判据基准失效）').toBeGreaterThan(0.3);
});

test('普通⑤：启动即普通档时首帧就是目标状态（不等外部补 setStyle）', async ({ page }) => {
  test.setTimeout(300_000);
  // 走 URL（等价于面板持久化：两者都经 resolveSettings → settings.visualStyle）
  await boot(page, '/?vd=2&seed=12345&weather=clear&ambient=0&style=normal');
  const state = await readState(page);
  const { ASHLAR_TONE_MAPPING } = await page.evaluate(async () => {
    const m = await import('/src/render/ashlar-tonemap-config.js');
    return { ASHLAR_TONE_MAPPING: m.ASHLAR_TONE_MAPPING };
  });
  console.log('NORMAL-BOOT:', JSON.stringify(state));
  expect(state.style, 'URL style=normal 须进 override').toBe('normal');
  expect(state.normalBlend, '首帧天空就是第 5 套').toBeCloseTo(1, 6);
  expect(state.shadowFloor, '首帧地板就是本档值').toBeCloseTo(0.399, 6);
  expect(state.toneMapping, '首帧色调映射就是自定义 AgX').toBe(ASHLAR_TONE_MAPPING);
  expect(state.exposure, '首帧曝光就是本档值').toBeCloseTo(1.63, 6);
  // v3.53：punch 两参数也必须首帧就位（不得等外部补 setTuning）
  expect(state.punchGamma, '首帧对比度就是本档值').toBeCloseTo(1.34, 6);
  expect(state.punchSat, '首帧饱和度就是本档值').toBeCloseTo(0.94, 6);
  expect(state.skyDim, '首帧天空亮度就是本档值').toBeCloseTo(1.2, 6);
  // ☠️ **耦合判据必须开阴影量**（v3.53）：其余用例都 `setShadowsEnabled(false)`
  // 隔离阴影变量 ⇒ 在那里 shadowStrength 恒 0，钉「等于 skyDim」会假红。
  // 本用例没关阴影（boot 后未调 setShadowsEnabled）⇒ 这里才能验同源。
  expect(state.shadowStrength, '开阴影时浓度须等于本档 skyDim（耦合不得被拆）')
    .toBeCloseTo(state.skyDim, 6);
  expect(state.shadowStrength, '前提：阴影真的开着（否则上一条恒真）').toBeGreaterThan(0);
});
// ---------------------------------------------------------------------------
// v3.58：地平线雾色（用户 2026-12-09「天地相接处的雾色太脏，雾色改成 rgb(164 181 201)，
// 下半球也都用这个颜色」）
//
// ⚠️ **判据全部落在交付物文件上**，不碰实现细节（雾色怎么算的是烘焙期的自由）。
//
// ## 判据钉的两条不变式
//
// ① **下半球 + 0~3° 全域逐位同色**（无渐变）—— 用户第二轮的教训：下半球过渡带
//    会让「天空中有雾地表没雾」。
// ② **不得回到暖灰** —— 原图脏灰带实测 B−R = −3.3（el 0°）。
//
// ⚠️ **采样必须量化到面像素栅格**（见 ring 的注释）：产物的分界 `dir.y = horizonHazeTop`
// 不一定落在像素边界上，任意仰角的 `Math.round` 可能跨到另一侧。
// ---------------------------------------------------------------------------
test('普通⑧：下半球与 0~3° 逐位同色（无渐变），且不得回到暖灰', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');

  const measure = await page.evaluate(async (dir) => {
    const NAMES = ['posx', 'negx', 'posy', 'negy', 'posz', 'negz'];
    const faces = {};
    for (const n of NAMES) {
      const img = new Image();
      img.src = `${dir}/${n}.jpg`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      faces[n] = { w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
    }
    const pix = (f, x, y) => {
      const a = faces[f]; const i = ((y * a.w) + x) * 4;
      return [a.data[i], a.data[i + 1], a.data[i + 2]];
    };
    /** 世界方向 → 立方图面 + 面内像素 */
    const sample = (d) => {
      const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
      let f, u, v;
      if (ax >= ay && ax >= az) {
        if (d[0] > 0) { f = 'posx'; u = (-d[2] / ax + 1) / 2; v = (1 - d[1] / ax) / 2; }
        else { f = 'negx'; u = (d[2] / ax + 1) / 2; v = (1 - d[1] / ax) / 2; }
      } else if (ay >= ax && ay >= az) {
        if (d[1] > 0) { f = 'posy'; u = (d[0] / ay + 1) / 2; v = (d[2] / ay + 1) / 2; }
        else { f = 'negy'; u = (d[0] / ay + 1) / 2; v = (1 - d[2] / ay) / 2; }
      } else if (d[2] > 0) { f = 'posz'; u = (d[0] / az + 1) / 2; v = (1 - d[1] / az) / 2; }
      else { f = 'negz'; u = (1 - d[0] / az) / 2; v = (1 - d[1] / az) / 2; }
      const a = faces[f];
      return pix(f, Math.min(a.w - 1, Math.max(0, Math.round(u * (a.w - 1)))),
        Math.min(a.h - 1, Math.max(0, Math.round(v * (a.h - 1)))));
    };
    /**
     * 一圈（360°）采样：均值 + 逐通道极值。
     *
     * ⚠️ **把请求仰角量化到面像素栅格**（`vq = round((1-dir.y)/2*1023)/1023`，再反推 `dir.y`）。
     *
     * 为什么必须量化：产物的雾色分界在 `dir.y = horizonHazeTop`（= sin 3° = 0.05234），
     * **不一定落在面的像素边界上**；任意仰角经 `Math.round` 取整后可能落到分界的**另一侧**
     * ⇒ 量到的是天空而不是雾色。（v3.58 前一轮的实测教训：el=0.05° 跨到了 `dir.y > 0` 的
     * 天空侧，读数差 74 灰阶 ⇒ 判据假红。）
     */
    const ring = (elDeg) => {
      const acc = [0, 0, 0]; let n = 0;
      const mn = [255, 255, 255], mx = [0, 0, 0];
      for (let az = 0; az < 360; az += 5) {
        const a = az * Math.PI / 180, e = elDeg * Math.PI / 180;
        const d0 = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
        const vq = Math.round((1 - d0[1]) / 2 * 1023) / 1023;
        const yq = 1 - 2 * vq;
        const h = Math.sqrt(Math.max(0, 1 - yq * yq));
        const p = sample([Math.sin(a) * h, yq, Math.cos(a) * h]);
        for (let c = 0; c < 3; c++) {
          acc[c] += p[c]; mn[c] = Math.min(mn[c], p[c]); mx[c] = Math.max(mx[c], p[c]);
        }
        n++;
      }
      const m = acc.map((v) => v / n);
      return { mean: m, mn, mx, br: m[2] - m[0] };
    };
    // 雾色区内部（0~3°）：-0.5 / -2 / -45 / -85 / 2.5
    // 渐变区与天空区：4.5 / 6 / 9 / 20
    return {
      horizon: ring(-0.5), below2: ring(-2), below45: ring(-45), below85: ring(-85),
      above2: ring(2.5), fade45: ring(4.5), fade6: ring(6), sky9: ring(9), sky20: ring(20),
    };
  }, '/assets/sky/normal');

  const fmt = (m) => `(${m.mean.map((v) => v.toFixed(0)).join(',')}) 极差[${m.mx.map((v, i) => v - m.mn[i]).join(',')}] B−R ${m.br.toFixed(1)}`;
  console.log('NORMAL-HAZE:', JSON.stringify({
    horizon: fmt(measure.horizon), below2: fmt(measure.below2), below45: fmt(measure.below45),
    below85: fmt(measure.below85), above2: fmt(measure.above2),
    fade45: fmt(measure.fade45), fade6: fmt(measure.fade6), sky9: fmt(measure.sky9), sky20: fmt(measure.sky20),
  }));

  // ① **主判据：雾色区全域逐位同色**（下半球 + 0~3°，无渐变）。
  //    拿地平线那一圈的均值做基准，四个深度都必须**逐位相等**。
  //    ⚠️ 用**均值**而不是单点：JPEG 量化残差是 ±1~2；真渐变在 −45°/−85° 上会差十几到几十灰阶。
  const base = measure.horizon.mean;
  for (const [name, m] of [['−2°', measure.below2], ['−45°', measure.below45],
    ['−85°', measure.below85], ['+2.5°', measure.above2]]) {
    const diff = m.mean.map((v, i) => Math.abs(v - base[i]));
    expect(Math.max(...diff),
      `地平线与 el=${name} 不同色：地平线 (${base.map((v) => v.toFixed(0)).join(',')}) `
      + `vs ${name} (${m.mean.map((v) => v.toFixed(0)).join(',')}) —— 雾色区存在渐变（用户明确不要）`)
      .toBeLessThanOrEqual(2);
  }

  // ② **全方向一致**：雾色区不得有任何方位偏离（转一圈不能看到一条带）。
  //    逐通道极差 ≤ 3（JPEG 量化残差量级）；真渐变/方位相关会是十几灰阶。
  for (const [name, m] of [['地平线', measure.horizon], ['−45°', measure.below45]]) {
    expect(Math.max(...m.mx.map((v, i) => v - m.mn[i])),
      `${name} 逐通道极差 ${m.mx.map((v, i) => v - m.mn[i]).join(',')} —— 某个方位偏离了雾色`)
      .toBeLessThanOrEqual(3);
  }

  // ③ **不得回到暖灰**（原始缺陷）。
  //    原图脏灰带实测 B−R = −3.3（el 0°）；下界 40 远高于它。
  expect(measure.horizon.br,
    `地平线 B−R=${measure.horizon.br.toFixed(1)} 仍偏灰/偏暖（原脏灰图是 −3.3）`)
    .toBeGreaterThan(40);

  // ④ **渐变区真的在渐变**（用户裁定「向上渐变回天空」）：
  //    3°~8° 内必须单调从雾色走向天空 —— 两个中间点的色都必须**严格介于**两者之间。
  //    这条抓的是「渐变带被误删」（那会让 3° 处变成硬分界）或「渐变带盖太高」。
  const d45 = Math.max(...measure.fade45.mean.map((v, i) => Math.abs(v - base[i])));
  const d6 = Math.max(...measure.fade6.mean.map((v, i) => Math.abs(v - base[i])));
  const d9 = Math.max(...measure.sky9.mean.map((v, i) => Math.abs(v - base[i])));
  expect(d45, `el=4.5° 与雾色差 ${d45.toFixed(1)} —— 渐变带起点没动（3°~8° 的过渡被删了？）`)
    .toBeGreaterThan(2);
  expect(d6, `el=6° 与雾色差 ${d6.toFixed(1)} —— 渐变带中点仍在雾色上（过渡太窄？）`)
    .toBeGreaterThan(d45);
  expect(d9, `el=9° 与雾色差 ${d9.toFixed(1)} —— 9° 已完全交回天空（过渡带盖太高了？）`)
    .toBeGreaterThan(d6);
});

// ---------------------------------------------------------------------------
// v3.48：立方图里真的有云
//
// ⚠️ **判据全部落在交付物文件上**，不碰实现细节（云怎么算的是烘焙期的自由）。
// 用户 2026-11-27 指出 v3.47 的天空「完全没有云」，而截图里大片积云是最显眼的元素。
// ---------------------------------------------------------------------------
test('普通⑦：立方图里有体积云，且形态正确（覆盖率/亮度/结构/梯度）', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');

  const measure = async (dir) => page.evaluate(async (dir) => {
    const NAMES = ['posx', 'negx', 'posy', 'negy', 'posz', 'negz'];
    const faces = {};
    for (const n of NAMES) {
      const img = new Image();
      img.src = `${dir}/${n}.jpg`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      faces[n] = { w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
    }
    const pix = (f, x, y) => {
      const a = faces[f]; const i = ((y * a.w) + x) * 4;
      return [a.data[i], a.data[i + 1], a.data[i + 2]];
    };
    const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];

    // 只看**天空那一半**：posy/negy/posx/negx/posz/negz 的上半（v < 0.5）
    // ⚠️ 只取每面**上半的 0~35% 行**，**不要取到 50%**。
    // 实测教训（负向验证打出）：旧的无云图在 y≈480 处（地平面过渡带）有大量「亮且不偏蓝」
    // 的像素 —— 那是天空→地面色的过渡，不是云。取到 50% 会把地面算成云，
    // 使旧图凭空获得 17.1% 的「覆盖率」、块 SD 33.1（几乎追上新图），判据几乎失效。
    const SKY_ROWS = 0.35;
    let cloudN = 0, skyN = 0, cloudLum = 0, skyLum = 0, clipped = 0, total = 0;
    const blocks = [];
    const grads = [];
    for (const n of NAMES) {
      const a = faces[n];
      for (let by = 0; by < a.h * SKY_ROWS; by += 16) {
        let bs = 0, bn = 0;
        for (let x = 0; x < a.w; x += 4) {
          for (let y = by; y < Math.min(by + 16, a.h * SKY_ROWS); y += 4) {
            const q = pix(n, x, y), L = lum(q);
            total++;
            if (L >= 254) clipped++;
            // 云 = 亮 且 不偏蓝（天空的 B 明显大于 R；云接近中性/暖）
            if (L > 130 && (q[2] - q[0]) < 22) { cloudN++; cloudLum += L; }
            else { skyN++; skyLum += L; }
            bs += L; bn++;
          }
        }
        if (bn > 0) blocks.push(bs / bn);
      }
      // 局部梯度：相邻像素亮度差（云边缘是高梯度，纯渐变是低梯度）
      for (let y = 2; y < a.h * SKY_ROWS; y += 2) {
        for (let x = 2; x < a.w - 2; x += 2) {
          grads.push(Math.abs(lum(pix(n, x, y)) - lum(pix(n, x + 1, y))));
        }
      }
    }
    grads.sort((p, q) => p - q);
    // 高梯度像素占比（|∇| > 3 灰阶）。用**占比**而不是分位比值：
    // 平坦天空区在 JPEG 里会被压成相邻同值 ⇒ p50 可能恰好是 0，比值退化。
    const hiGradPct = (grads.filter((v) => v > 3).length / grads.length) * 100;
    const avg = blocks.reduce((s, v) => s + v, 0) / blocks.length;
    const sd = Math.sqrt(blocks.reduce((s, v) => s + (v - avg) ** 2, 0) / blocks.length);
    return {
      cloudPct: (cloudN / (cloudN + skyN)) * 100,
      cloudLum: cloudLum / Math.max(cloudN, 1),
      skyLum: skyLum / Math.max(skyN, 1),
      blockSd: sd,
      hiGradPct,
      gradP50: grads[(grads.length * 0.5) | 0],
      gradP99: grads[(grads.length * 0.99) | 0],
      clippedPct: (clipped / total) * 100,
    };
  }, dir);

  const now = await measure('/assets/sky/normal');
  const day = await measure('/assets/sky/day');
  console.log('NORMAL-CLOUD:', JSON.stringify({
    normal: {
      cloudPct: +now.cloudPct.toFixed(1), cloudLum: +now.cloudLum.toFixed(1),
      skyLum: +now.skyLum.toFixed(1), blockSd: +now.blockSd.toFixed(1),
      hiGradPct: +now.hiGradPct.toFixed(2),
      gradP50: +now.gradP50.toFixed(2), gradP99: +now.gradP99.toFixed(2),
      clipped: +now.clippedPct.toFixed(2),
    },
    day: { cloudPct: +day.cloudPct.toFixed(1), blockSd: +day.blockSd.toFixed(1), hiGradPct: +day.hiGradPct.toFixed(2) },
  }));

  // ① 有云，但没糊死天空。
  //    下限 25：实测新图 **40.5%**、旧的无云图 **16.8%**（那个 16.8 是渐变+日晕被误判，
  //    不是云）。取 25 使旧图真红。上限 75 挡「整片白」。
  expect(now.cloudPct, `云覆盖率 ${now.cloudPct.toFixed(1)}% 过低（没烘出云？）`).toBeGreaterThan(25);
  expect(now.cloudPct, `云覆盖率 ${now.cloudPct.toFixed(1)}% 过高（天空被糊死）`).toBeLessThan(75);

  // ② 云比天空亮 —— 这是「云」与「一块灰」的区别。
  //    ⚠️ 判别力**弱**：旧的无云图因日晕也有 ~60 的差。保留它作为 sanity，
  //    但不能当作「有云」的证据。
  const contrast = now.cloudLum - now.skyLum;
  expect(contrast, `云(${now.cloudLum.toFixed(1)}) 必须比天空(${now.skyLum.toFixed(1)}) 亮，实测差 ${contrast.toFixed(1)}`)
    .toBeGreaterThan(18);

  // ③ 结构性：云是斑块 ⇒ 块均值标准差高于纯渐变。
  //    ⚠️ 判别力也弱（旧图实测 27.2、新图 35.5，只因渐变本身跨很大亮度范围）。
  expect(now.blockSd, `块均值标准差 ${now.blockSd.toFixed(1)} 过低（像纯渐变，不像云）`).toBeGreaterThan(28);

  // ④ ☠️ **主判别判据**：高梯度像素的占比。
  //
  // 这是负向验证打出来的结论 —— 实测（取 0~35% 行）：
  //   新（有云）**0.77%** / 旧（v3.47 无云）**0.04%** / day（照片云）1.26%
  // ⇒ 新旧差 **19 倍**，而 ①②③ 的差只有 1.2~2.4 倍，几乎分不开。
  // 机理：体积云的**边缘**是真正的高空间频率；而渐变天空（哪怕加日晕）在相邻像素上
  // 几乎不变。旧图被压成相邻同值 ⇒ 高梯度几乎为 0。
  //
  // ⚠️ 原来写的是「p99/p50 比值」，在本档**已实测退化**：平坦天空区在 JPEG 里被压成
  // 相邻像素完全相同 ⇒ p25/p50 都是 **0** ⇒ 除数恒 0，判据变成恒真（实测报 257）。
  expect(now.hiGradPct,
    `高梯度像素占比 ${now.hiGradPct.toFixed(2)}% 过低（云的边缘被磨平了 / 根本没云？）`)
    .toBeGreaterThan(0.25);

  // ⑤ **不得削顶成死白**：v3.48 第一版实测云像素 lum 251.1、整片纯白。
  //    这条是那个缺陷的直接回归守卫。
  expect(now.clippedPct, `削顶像素 ${now.clippedPct.toFixed(2)}% —— 云过曝成死白（丢掉顶亮底灰的层次）`)
    .toBeLessThan(3);
});

// ---------------------------------------------------------------------------
// 普通⑨：正午↔普通 反复切换后输出 pass 重建仍正常（v3.94 回归守卫）
//
// 根因（2026-12-15 实测）：`ashlarAgxToneMapping` 是 `Fn()`，three 按 backend 永久缓存
// 它生成的 WGSL 函数体（`_functionNodeCache`）。函数体里直接引用模块级 uniform 单例
// `uPunchGamma`/`uPunchSat` ⇒ 首次构建时把 `object.nodeUniform0/1` 这种**按 builder
// 计数器分配的名字**烘死在缓存代码里。切到正午（ACES）再切回普通时，输出 pass 由新
// builder 重建：punch uniform 不再经过注册（该 builder 的名字已分给纹理/屏幕尺寸），
// `objectStruct` 缺成员 ⇒ WGSL 解析失败 `struct member nodeUniform0 not found` ⇒ 整屏黑
// （实测平均亮度 7.2，正常 ≈103）。
//
// 判据分三层（缺一不可）：
//   ① 第二次进普通档不得黑屏（主判据）；② 与第一次普通档亮度同量级；
//   ③ 过程无 WebGPU 校验/WGSL 报错 + 重建后的 punch uniform 仍真的接线（防假修复）。
// ---------------------------------------------------------------------------
test('普通⑨：正午↔普通 反复切换后输出 pass 重建仍正常（不黑屏、无 WGSL 报错）', async ({ page }) => {
  test.setTimeout(300_000);
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await boot(page, '/?vd=2&seed=12345&weather=clear&ambient=0&style=noon');

  const meanLuma = async () => {
    const png = PNG.sync.read(await page.screenshot());
    let sum = 0;
    const n = png.width * png.height;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      sum += 0.2126 * png.data[o] + 0.7152 * png.data[o + 1] + 0.0722 * png.data[o + 2];
    }
    return sum / n;
  };
  const switchTo = async (style) => {
    await page.evaluate((s) => window.__MC_GAME__.setVisualStyle(s), style);
    await page.waitForTimeout(900);
    return meanLuma();
  };

  const noon1 = await switchTo('noon');
  const normal1 = await switchTo('normal');
  const noon2 = await switchTo('noon');
  const normal2 = await switchTo('normal');

  console.log('NORMAL-TOGGLE:', JSON.stringify({
    noon1: +noon1.toFixed(1), normal1: +normal1.toFixed(1),
    noon2: +noon2.toFixed(1), normal2: +normal2.toFixed(1), consoleErrors: consoleErrors.length,
  }));

  // sanity：两个正午读数与第一次普通档都须读到正常画面（不是黑屏/白屏）
  expect(noon1).toBeGreaterThan(40);
  expect(noon2).toBeGreaterThan(40);
  expect(normal1).toBeGreaterThan(40);
  // ① 主判据：第二次切回普通档不得黑屏（缺陷实测 7.2）
  expect(normal2, `第二次切回普通档须正常渲染（黑屏 = 输出 pass 的 WGSL 重建失败）：${normal2.toFixed(1)}`)
    .toBeGreaterThan(40);
  // ② 与第一次普通档同量级（同风格同机位）
  expect(Math.abs(normal2 - normal1) / normal1,
    `第二次普通档亮度须与第一次同量级：normal1=${normal1.toFixed(1)} normal2=${normal2.toFixed(1)}`)
    .toBeLessThan(0.25);
  // ③a 切换全程不得有 WebGPU 校验/WGSL 错误
  const bad = consoleErrors.filter((t) => /GPUValidationError|WGSL|Invalid ShaderModule|outputColorTransform/.test(t));
  expect(bad, `切换过程不得出现 WebGPU 校验/WGSL 错误：\n${bad.slice(0, 2).join('\n')}`).toEqual([]);
  // ③b 重建后的新 shader 仍须真的接上 punch uniform（防「编译通过但参数写死」的假修复）
  const beforeTune = PNG.sync.read(await page.screenshot());
  await page.evaluate(() => window.__MC_GAME__.setLightTuning('punchSat', 2.4));
  await page.waitForTimeout(700);
  const afterTune = PNG.sync.read(await page.screenshot());
  let changed = 0;
  for (let i = 0; i < beforeTune.data.length; i += 4) {
    if (Math.abs(beforeTune.data[i] - afterTune.data[i]) > 6
      || Math.abs(beforeTune.data[i + 1] - afterTune.data[i + 1]) > 6
      || Math.abs(beforeTune.data[i + 2] - afterTune.data[i + 2]) > 6) changed++;
  }
  const changedPct = (changed / (beforeTune.width * beforeTune.height)) * 100;
  console.log('NORMAL-TOGGLE-TUNE:', JSON.stringify({ changedPct: +changedPct.toFixed(1) }));
  expect(changedPct, `重建后的 punch uniform 仍须生效（punchSat 0.94→2.4 应改变画面）：changed=${changedPct.toFixed(1)}%`)
    .toBeGreaterThan(5);
});
