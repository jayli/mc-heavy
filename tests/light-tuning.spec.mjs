// tests/light-tuning.spec.mjs — 「光影微调」Tab（v3.51）接线与布局验收
//
// 设计文档：docs/superpowers/specs/2026-11-27-light-tuning-tab-design.md
//
// ## 为什么必须有这条 E2E（Tier 1 单测证不了的四件事）
//
// ① **拖滑块真的改到 uniform**：单测用的是 stub 句柄，写成什么方法都能过；
//    真实页面里 `uShadowFloor` 是 `uniform()` 实例，接线漏了只有真浏览器能抓。
// ② **18 行两列在 448px 内不溢出**：布局契约只有真浏览器能算（既有三处面板高度冻结断言）。
// ③ **剪贴板两条路径**：`navigator.clipboard` 在无头/非安全上下文会抛，回落路径必须真的能用；
//    两条都失败时必须给失败 toast（静默失败 = 玩家看到「点了没反应」）。
// ④ **切风格后面板同步**：滑块显示上一档的值而实际生效本档值，是典型静默漂移。
//
// ## 判据选型（都是实测口径）
//
// - 拖滑块用 `input.value = ... + dispatchEvent(new Event('input'))`：Playwright 的
//   `fill()` 不支持 range，`click()` 只能点到某个位置算出的值（不可控）。
// - **零回归锚点**：打开面板不动任何滑块时，18 个滑块值必须逐项等于 `lightTuningValues`，
//   且 `uShadowFloor` 仍是 normal 档的 0.399。
// - **shadowFloor 拖到上界**：断言 `1 − floor > 0`（`materials.js` 的 shadowKill 分母），
//   这是「整屏 NaN」的唯一结构性防线。
// - 剪贴板记录器必须在 **goto 之前** 用 `addInitScript` 注入（既有教训：page.route 同理）。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

const READY = () => window.__MC_GAME__?.worldReady === true;

/** 参数表（浏览器侧直接 import 真实模块，不在 spec 里写第二份清单） */
async function loadDefs(page) {
  return page.evaluate(async () => {
    const m = await import('/src/render/light-tuning-config.js');
    return m.LIGHT_TUNING_PARAMS.map((d) => ({
      key: d.key, label: d.label, varName: d.varName,
      min: d.min, max: d.max, step: d.step, col: d.col, agxOnly: d.agxOnly === true,
      decimals: d.decimals ?? 3,
      domKey: d.key.replace(/[[\]]/g, '-'),
    }));
  });
}

/**
 * 阴影贴图边长的权威值（红线 1：不写字面量 —— Tier 1 的 `test-light-tuning.js` 已钉住它等于 2560）。
 * ⚠️ 本 spec 的三处 mapSize 断言都从这里读，**不写 `1024` / `2560` 字面量** ——
 * 改了权威值后 spec 自动跟随（照 `sun-shadow.spec.mjs` 的 `expectedFar` 既有手法）。
 */
async function loadShadowMapSize(page) {
  return page.evaluate(async () => (await import('/src/render/shade-params.js')).SHADOW_MAP_SIZE);
}

async function openPanel(page) {
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
}

async function openTuning(page) {
  await page.locator('#settings-tab-tuning').click();
  await expect(page.locator('#settings-panel-tuning')).toBeVisible();
}

/**
 * 拖一个滑块到指定值（真实 input 事件，与玩家拖动同一条路径）。
 * ⚠️ **入参是完整 domKey**（`sunColor[0]` → `sunColor-0-`，**两个**方括号各换一个 `-`）。
 * 实测踩过：写成 `sunColor-0` 漏尾 ⇒ getElementById 返 null。
 */
async function slide(page, domKey, value) {
  await page.evaluate(({ id, v }) => {
    const el = document.getElementById(id);
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, { id: `lt-${domKey}`, v: value });
}

/** 读引擎侧全部相关状态 */
const STATE = () => {
  const g = window.__MC_GAME__;
  const u = g.renderWorld.materials.dayNight;
  return {
    shadowFloor: u.uShadowFloor.value,
    sunIntensity: u.uSunIntensity.value,
    hemiGround: u.uHemiGround.value,
    skyDim: u.uSkyDim.value,
    skySat: g.sky?.uSkySat?.value ?? null,
    skyBright: g.sky?.uSkyBright?.value ?? null,
    sunColorR: u.uSunColor.value.x,
    waterTint: [g.ocean.uWaterTint.value.x, g.ocean.uWaterTint.value.y, g.ocean.uWaterTint.value.z],
    toneMapping: g.renderer.toneMapping,
    exposure: g.renderer.toneMappingExposure,
    hour: g.dayNight.hour,
    style: g.dayNight._styleOverride,
    mapSize: [g.sunLight.shadow.mapSize.width, g.sunLight.shadow.mapSize.height],
    values: g.lightTuningValues,
  };
};

test('光影微调②：18 个滑块两列 9/9、无滚动条、初值等于当前风格值', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);
  const defs = await loadDefs(page);

  const layout = await page.evaluate(() => {
    const panel = document.getElementById('settings-panel-tuning');
    const rows = (id) => [...document.getElementById(id).querySelectorAll('.mc-tuning-row')];
    const inputs = [...panel.querySelectorAll('input[type=range]')];
    return {
      count: inputs.length,
      left: rows('lt-col-left').length,
      right: rows('lt-col-right').length,
      scroll: [panel.scrollHeight, panel.clientHeight],
      inner: (() => {
        const s = panel.querySelector('.mc-tuning-scroll');
        return [s.scrollHeight, s.clientHeight];
      })(),
      vals: inputs.map((el) => ({ id: el.id, value: Number(el.value) })),
      texts: [...panel.querySelectorAll('.mc-tuning-val')].map((el) => el.textContent),
      footerOutsideScroll: !document.getElementById('lt-copy')
        .closest('.mc-tuning-scroll'),
    };
  });
  expect(layout.count, '18 个滑块').toBe(18);
  expect(layout.left, '左列 9 行').toBe(9);
  expect(layout.right, '右列 9 行').toBe(9);
  expect(layout.scroll[0], '调参页不得出现纵向滚动条')
    .toBeLessThanOrEqual(layout.scroll[1] + 1);
  expect(layout.inner[0], '滑块区自身也不得溢出（两列必须真的放得下）')
    .toBeLessThanOrEqual(layout.inner[1] + 1);
  expect(layout.footerOutsideScroll, '复制/复位按钮必须在滚动区之外').toBe(true);
  for (const t of layout.texts) {
    // 整数项（shadowMapSize）不带小数位，其余一律三位
    expect(t, '每行读数必须是三位小数或整数').toMatch(/^-?\d+(\.\d{3})?$/);
  }

  // 零回归锚点：不动滑块时，滑块值逐项等于生效值，且 uniform 仍是 normal 档原值。
  // ☠️ **比较必须容 step 量化**（实测）：HTML range 把 value 吸到 step 网格。
  // v3.53 后 normal 档 ambientColor 改成三位小数（0.854 / 0.975 / 1.170）⇒ 15 项偏差均应为 0；
  // 但容差断言**不改** —— 它守的是控件固有行为（将来又出现四位小数参数时不该被当成接线错）。
  // 真的接线错（读了别的档的值）差的是 0.1 量级，远超此容差。
  const st = await page.evaluate(STATE);
  for (const d of defs) {
    const got = layout.vals.find((v) => v.id === `lt-${d.domKey}`);
    expect(got, `缺滑块 lt-${d.domKey}`).toBeTruthy();
    expect(Math.abs(got.value - st.values[d.key]),
      `${d.key} 滑块初值须等于生效值（容 step/2 量化）`)
      .toBeLessThanOrEqual(d.step / 2 + 1e-9);
  }
  expect(st.shadowFloor, '未调整时 normal 档地板仍是 0.399').toBeCloseTo(0.399, 6);
  expect(st.exposure, '未调整时曝光仍是 1.63').toBeCloseTo(1.63, 6);
  const MAP = await loadShadowMapSize(page);
  expect(st.mapSize, `未调整时阴影贴图须等于权威常量 ${MAP}²`).toEqual([MAP, MAP]);
});

test('光影微调③：拖滑块真改 uniform，拖到上界分母仍为正', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);
  const defs = await loadDefs(page);
  const floorDef = defs.find((d) => d.key === 'shadowFloor');

  await slide(page, 'shadowFloor', 0.3);
  let st = await page.evaluate(STATE);
  expect(st.shadowFloor, '拖到 0.3 后 uniform 必须真的变').toBeCloseTo(0.3, 6);
  let text = await page.locator('#lt-val-shadowFloor').textContent();
  expect(text, '读数须同步').toBe('0.300');

  // 拖到上界：分母 1 − floor 必须仍为正（否则 shadowKill 除零 → 整屏 NaN）
  await slide(page, 'shadowFloor', floorDef.max);
  st = await page.evaluate(STATE);
  expect(st.shadowFloor, '上界生效').toBeCloseTo(floorDef.max, 6);
  expect(1 - st.shadowFloor, '1 − floor 必须为正（shadowKill 分母）').toBeGreaterThan(0);

  // 色温与水面：vec3 句柄走 .value.set，接线漏了单测抓不到
  await slide(page, 'sunColor-0-', 1.8);
  await slide(page, 'waterTint', 0.2);
  st = await page.evaluate(STATE);
  expect(st.sunColorR, '直射色红分量真的写进 vec3 uniform').toBeCloseTo(1.8, 6);
  expect(st.waterTint[0], '水面亮度写进 ocean 的 uWaterTint').toBeCloseTo(0.2, 6);
  expect(st.waterTint[1], '三通道必须相等（只改亮度不改色相）').toBeCloseTo(st.waterTint[0], 9);
  expect(st.waterTint[2]).toBeCloseTo(st.waterTint[0], 9);

  // 曝光走 renderer 属性，不是 uniform
  await slide(page, 'toneMappingExposure', 3.1);
  st = await page.evaluate(STATE);
  expect(st.exposure, '曝光真的写到 renderer').toBeCloseTo(3.1, 6);

  // v3.94：天空盒饱和度/亮度写进 sky.js 的 uniform
  await slide(page, 'skySat', 0.4);
  await slide(page, 'skyBright', 1.5);
  st = await page.evaluate(STATE);
  expect(st.skySat, '天空饱和度真的写进 sky.js 的 uniform').toBeCloseTo(0.4, 6);
  expect(st.skyBright, '天空亮度真的写进 sky.js 的 uniform').toBeCloseTo(1.5, 6);
});

test('光影微调④：切风格互不污染，切回来还记得；面板滑块跟着同步', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);
  await slide(page, 'shadowFloor', 0.3);

  // 切风格必须走玩家真实入口（第一个 Tab 的「环境风格」按钮），不是测试 API
  await page.locator('#settings-tab-settings').click();
  await page.locator('#settings-panel-main .mc-item', { hasText: '环境风格' })
    .locator('button', { hasText: '正午' }).click();
  let st = await page.evaluate(STATE);
  expect(st.style).toBe('noon');
  expect(st.shadowFloor, '正午回落全局 0.38（不被 normal 的 override 污染）').toBeCloseTo(0.38, 6);

  await page.locator('#settings-tab-tuning').click();
  let slider = await page.locator('#lt-shadowFloor').inputValue();
  expect(Number(slider), '切档后滑块必须同步到本档值').toBeCloseTo(0.38, 6);

  await page.locator('#settings-tab-settings').click();
  await page.locator('#settings-panel-main .mc-item', { hasText: '环境风格' })
    .locator('button', { hasText: '普通' }).click();
  st = await page.evaluate(STATE);
  expect(st.shadowFloor, '切回普通仍是调过的 0.3').toBeCloseTo(0.3, 6);
  await page.locator('#settings-tab-tuning').click();
  slider = await page.locator('#lt-shadowFloor').inputValue();
  expect(Number(slider)).toBeCloseTo(0.3, 6);
});

test('光影微调⑤：非法输入不写 NaN；恢复默认回到风格缺省', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);
  await slide(page, 'shadowFloor', 0.3);

  const bad = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return {
      nan: g.setLightTuning('shadowFloor', NaN),
      str: g.setLightTuning('shadowFloor', '0.5'),
      unknown: g.setLightTuning('nope', 1),
      after: g.renderWorld.materials.dayNight.uShadowFloor.value,
    };
  });
  expect(bad.nan, 'NaN 拒绝').toBeNull();
  expect(bad.str, '字符串拒绝').toBeNull();
  expect(bad.unknown, '未知 key 拒绝').toBeNull();
  expect(bad.after, '非法输入后 uniform 保持上一次的值').toBeCloseTo(0.3, 6);

  await page.locator('#lt-reset').click();
  const st = await page.evaluate(STATE);
  const defs = await loadDefs(page);
  expect(st.shadowFloor, '恢复默认后回 normal 档 0.399').toBeCloseTo(0.399, 6);
  expect(st.exposure).toBeCloseTo(1.63, 6);
  for (const d of defs) {
    const v = await page.locator(`#lt-${d.domKey}`).inputValue();
    expect(Math.abs(Number(v) - st.values[d.key]),
      `${d.key} 滑块须回到缺省（容 step/2 量化）`)
      .toBeLessThanOrEqual(d.step / 2 + 1e-9);
  }
});

test('光影微调⑨：阴影分辨率拖动真改 shadow.mapSize，且切风格/恢复默认都不抹掉', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);

  const before = await page.evaluate(STATE);
  const MAP = await loadShadowMapSize(page);
  expect(before.mapSize, `起点须是缺省 ${MAP}²`).toEqual([MAP, MAP]);

  // ① 拖动真改 mapSize（接线断言；像素级生效由 sun-shadow.spec 的专项用例拓）
  await slide(page, 'shadowMapSize', 2048);
  let st = await page.evaluate(STATE);
  expect(st.mapSize, '拖到 2048 后 mapSize 必须真的变（宽高同值）').toEqual([2048, 2048]);
  expect(st.values.shadowMapSize, 'tuningValues 同步').toBe(2048);
  expect(await page.locator('#lt-val-shadowMapSize').textContent(),
    '整数项读数不带小数位').toBe('2048');

  // ② 拖到上界：仍是整数且落在 step 网格上
  await slide(page, 'shadowMapSize', 4096);
  st = await page.evaluate(STATE);
  expect(st.mapSize, '上界 4096').toEqual([4096, 4096]);

  // ③ 切风格：全局项不得跟着变（它是引擎资源，不是风格参数）
  await page.locator('#settings-tab-settings').click();
  await page.locator('#settings-panel-main .mc-item', { hasText: '环境风格' })
    .locator('button', { hasText: '正午' }).click();
  st = await page.evaluate(STATE);
  expect(st.style).toBe('noon');
  expect(st.mapSize, '切风格不得改阴影分辨率').toEqual([4096, 4096]);
  await page.locator('#settings-tab-tuning').click();
  expect(Number(await page.locator('#lt-shadowMapSize').inputValue()),
    '切档后滑块仍显示 4096').toBe(4096);

  // ④ 恢复默认：只清 per-style 桶，全局项保留
  // ⚠️ **前提**：③ 步已切到正午档，故 per-style 项复位后是全局 0.38（不是 normal 档的 0.399）
  await slide(page, 'shadowFloor', 0.3);
  let mid = await page.evaluate(STATE);
  expect(mid.shadowFloor, '前提：拖动已生效（0.3）').toBeCloseTo(0.3, 6);
  await page.locator('#lt-reset').click();
  st = await page.evaluate(STATE);
  expect(st.shadowFloor, 'per-style 项照常复位（正午档回落全局 0.38）').toBeCloseTo(0.38, 6);
  expect(st.mapSize, '恢复默认不得抹掉阴影分辨率').toEqual([4096, 4096]);

  // ⑤ 非法值不写
  const bad = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return {
      nan: g.setLightTuning('shadowMapSize', NaN),
      str: g.setLightTuning('shadowMapSize', '2048'),
      after: g.sunLight.shadow.mapSize.width,
    };
  });
  expect(bad.nan, 'NaN 拒绝').toBeNull();
  expect(bad.str, '字符串拒绝').toBeNull();
  expect(bad.after, '非法输入后 mapSize 保持上一次的值').toBe(4096);
});

test('光影微调⑩：拖阴影分辨率不冻结日夜推进（全局项与风格解耦）', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');   // 不带 style = 自动日夜循环
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);

  // ☠️ 先量「不动滑块时同窗口会走多少」作对照（否则「hour 变了」可能恒真）
  const a0 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  await page.waitForTimeout(600);
  const a1 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  expect(a1, '前提：未调参时 600ms 内日夜必须真的在走').toBeGreaterThan(a0);

  // 拖全局项 → 日夜**必须继续**（与 per-style 项相反）
  await slide(page, 'shadowMapSize', 2048);
  await page.waitForTimeout(100);
  const h1 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  await page.waitForTimeout(600);
  const after = await page.evaluate(STATE);
  expect(after.style, '仍是自动循环').toBeNull();
  expect(after.hour, `拖全局项不得冻结日夜：${h1} → ${after.hour}`).toBeGreaterThan(h1);
  expect(after.mapSize, '同时 mapSize 真的变了').toEqual([2048, 2048]);

  // 对照：拖 per-style 项确实冻结（证明上一条不是恒真）
  await slide(page, 'skyDim', 0.5);
  await page.waitForTimeout(100);
  const h2 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  await page.waitForTimeout(600);
  const frozen = await page.evaluate(STATE);
  expect(frozen.hour, '对照：per-style 项冻结日夜').toBe(h2);
});

test('光影微调⑥：自动循环下拖动冻结日夜，恢复默认解冻', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');   // 不带 style = 自动日夜循环
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);

  // ☠️ **先量「不冻结时同窗口会走多少」作对照**：没有这条，「hour 不变」在
  // 主循环恰好没跑的环境下是恒真判据（本仓 pitfalls：判据必须能区分两种世界）。
  const a0 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  await page.waitForTimeout(600);
  const a1 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  expect(a1, '前提：未调参时 600ms 内日夜必须真的在走（否则下面的冻结判据恒真）')
    .toBeGreaterThan(a0);

  // ☠️ **基准必须在拖动落地之后取**（实测踩过）：旧写法先读 h0 再拖，
  // 而读 h0 到 input 事件落地之间主循环还在跑 ⇒ 实测差 **0.000166 小时 ≈ 一帧**
  // （0.02s × 24/1200 = 0.0004 同量级）—— 那是测量方法错，不是冻结失效。
  await slide(page, 'skyDim', 0.5);
  await page.waitForTimeout(100);
  const h1 = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  await page.waitForTimeout(600);
  const frozen = await page.evaluate(STATE);
  expect(frozen.style, '仍是自动循环').toBeNull();
  expect(frozen.hour, '冻结后 hour 逐位不变（否则滑块值被每帧插值抹掉）').toBe(h1);
  expect(frozen.skyDim, 'override 值稳得住').toBeCloseTo(0.5, 6);

  await page.locator('#lt-reset').click();
  // 面板是模态，主循环跳过 player.update 但 dayNight.update 仍在跑（game.js:1620 只对 player 门控）
  await page.waitForTimeout(600);
  const resumed = await page.evaluate(() => window.__MC_GAME__.dayNight.hour);
  expect(resumed, '恢复默认后日夜必须继续走').toBeGreaterThan(h1);
});

test('光影微调⑦：复制参数文本格式正确；剪贴板失败时给失败提示（不静默）', async ({ page }) => {
  test.setTimeout(180_000);
  // ⚠️ 必须在 goto 之前注入（既有教训：page.route / addInitScript 都得先注册）
  await page.addInitScript(() => {
    window.__CLIP__ = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (t) => { window.__CLIP__.push(t); } },
    });
  });
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);
  await page.locator('#lt-copy').click();
  await page.waitForFunction(() => window.__CLIP__.length > 0, null, { timeout: 10_000 });

  const text = await page.evaluate(() => window.__CLIP__[0]);
  const lines = text.split('\n');
  expect(lines.length, '首行风格 + 18 项').toBe(19);
  expect(lines[0]).toBe('风格，visualStyle: normal');
  expect(lines, '须含用户举例的那一行').toContain('强光，sunIntensity: 1.282');
  for (const line of lines.slice(1)) {
    expect(line, '每行格式「参数名，变量名:值」').toMatch(/^.+，[A-Za-z][\w[\]]*: -?\d+(\.\d{3})?$/);
  }
  const MAP = await loadShadowMapSize(page);
  expect(lines, '整数项不带小数位').toContain(`阴影分辨率，shadowMapSize: ${MAP}`);
  await expect(page.locator('#mc-toast')).toContainText('已复制');

  // 两条路径都失败 ⇒ 必须给失败 toast，不得静默
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('denied'); } },
    });
    document.execCommand = () => false;
  });
  await page.locator('#lt-copy').click();
  await expect(page.locator('#mc-toast')).toContainText('复制失败', { timeout: 10_000 });
});

test('光影微调⑧：对比度/饱和度只在普通档可调，且真的改到 punch uniform', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345&style=normal');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await openPanel(page);
  await openTuning(page);

  expect(await page.locator('#lt-punchGamma').isDisabled(), '普通档下对比度可调').toBe(false);
  expect(await page.locator('#lt-punchSat').isDisabled()).toBe(false);

  // v3.53：未拖滑块时两项须是**本档实调值** 1.34 / 0.94（不是全局常量 1.28 / 1.17）。
  // 这条是 per-style 接线的直接证据：只验「拖了能变」拓不到「初值读错档」。
  const init = await page.evaluate(async () => {
    const m = await import('/src/render/ashlar-tonemap.js');
    return {
      gamma: m.ASHLAR_PUNCH_UNIFORMS.uPunchGamma.value,
      sat: m.ASHLAR_PUNCH_UNIFORMS.uPunchSat.value,
    };
  });
  expect(init.gamma, '普通档初值对比度须为 1.34').toBeCloseTo(1.34, 6);
  expect(init.sat, '普通档初值饱和度须为 0.94').toBeCloseTo(0.94, 6);

  await slide(page, 'punchGamma', 1.6);
  const punch = await page.evaluate(async () => {
    const m = await import('/src/render/ashlar-tonemap.js');
    return {
      gamma: m.ASHLAR_PUNCH_UNIFORMS.uPunchGamma.value,
      sat: m.ASHLAR_PUNCH_UNIFORMS.uPunchSat.value,
    };
  });
  expect(punch.gamma, '拖对比度真的改到运行时 uniform').toBeCloseTo(1.6, 6);

  await page.locator('#settings-tab-settings').click();
  await page.locator('#settings-panel-main .mc-item', { hasText: '环境风格' })
    .locator('button', { hasText: '正午' }).click();
  await page.locator('#settings-tab-tuning').click();
  expect(await page.locator('#lt-punchGamma').isDisabled(), '正午走 ACES ⇒ 对比度置灰').toBe(true);
  expect(await page.locator('#lt-punchSat').isDisabled()).toBe(true);
  const back = await page.evaluate(async () => {
    const m = await import('/src/render/ashlar-tonemap.js');
    return m.ASHLAR_PUNCH_UNIFORMS.uPunchGamma.value;
  });
  expect(back, '切走后 punch 回落常量 1.28（零回归）').toBeCloseTo(1.28, 6);
});
/**
 * 用例 ⑪（Tier 4 像素）：**运行时改阴影分辨率真的改变影子**（不只是 JS 字段变了）。
 *
 * ## 为什么必须像素实测
 *
 * `shadow.mapSize` 是个 JS 字段。改它之后贴图真的按新尺寸重建、VSM 模糊真的按新纹素
 * 采样 —— 这条链在 three r185.1 的节点路径上没有任何断言能证明（读源码也不能：
 * `renderShadow` 每帧 `shadowMap.setSize(mapSize)`，但 `depthTexture` 不在 `textures`
 * 数组里、靠后端「尺寸不匹配时重建」⇒ 只能实测）。
 *
 * ## 判据（实测，2026-12-11，seed 12345 / vd=2 / noon / 640×480，3 格石柱俯视平台）
 *
 * 影区/开阔区亮度比（同屏对照，不碰任何 uniform）：
 *
 * | mapSize | 纹素（格） | 实测比值 | 读法 |
 * |---|---|---|---|
 * | 1024²（**当时**的缺省） | 0.1875 | **0.567** | 有影（v3.39 的 0.544 同量级） |
 * | 2048² | 0.0938 | **0.548** | 有影且**更实**（半影窄一半） |
 * | 512² | 0.375 | **0.985** | **无影** —— 半影 2.6×0.375 ≈ 0.98 格比 3 格柱影还宽 |
 * | 回到 1024² | 0.1875 | **0.561** | 可逆（不残留） |
 *
 * ⚠️ **2026-12-11 用户裁定缺省改为 2560²**（`SHADOW_MAP_SIZE`，纹素 0.075 格）。本用例的
 * 「缺省档」臂**从权威常量读**（不写 1024 字面量）；它的实测比值**尚未单独标定**，由本用例
 * 跑出的 `LIGHT-TUNING MAPSIZE:` 日志给出。**阈值一律不动**（见下）。
 *
 * 阈值：缺省/2048 须 < 0.72（有影）；512 须 > 0.90（无影，**这条是负向对照** ——
 * 它证明「分辨率真的进了着色器」，而不是「改了字段但贴图没变所以读数不变」）。
 * 2048 与 1024 的差（0.548 vs 0.567）只有 0.019 ⇒ **不断言两者谁更暗**
 * （贴图噪声 + VSM 半影形状足以盖过这个量级），只断言两者都有影。
 *
 * ## RT 重建的独立证据
 *
 * 同时读 three 内部 `vsmShadowMapHorizontal.width` / `shadowMap.depthTexture.image`：
 * 三档分别是 缺省 / 2048 / 512，且**主 node 之外的另外两个 node（反射替身）保持启动缺省**
 * —— 替身的贴图按设计长期陈旧（v3.41 的刷新权隔离），不改它的尺寸是预期行为。
 *
 * ## 零 GPU 错误
 *
 * 整段过程中不得出现 `GPUValidationError`（depthTexture 重建是这条路径唯一的结构性风险）。
 */
test('光影微调⑪：拖阴影分辨率真的改变影子（像素 + RT 重建 + 零 GPU 错误）', async ({ page }) => {
  test.setTimeout(300_000);
  const errs = [];
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /GPUValidationError|validation error/i.test(t)) errs.push(t.slice(0, 300));
  });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + String(e).slice(0, 300)));

  await page.setViewportSize({ width: 640, height: 480 });
  await page.goto('/?vd=2&seed=12345&style=noon&weather=clear');
  await page.waitForFunction(READY, null, { timeout: 90_000 });

  // 搭俯视平台（照 tests/sun-shadow.spec.mjs 的 setupShadowPlatform 手法：清上空 → 全 stone
  // 平台 → 3 格石柱 → 手动摆光源（平台在玩家头顶约 58 格，光源跟随覆盖不到）→ 冻结玩家 → 藏 HUD）
  const P = 80;
  const { ox, oz } = await page.evaluate((P) => {
    const g = window.__MC_GAME__;
    const ox = Math.floor(g.player.physics.pos.x), oz = Math.floor(g.player.physics.pos.z);
    const stone = g.registry.idOf('stone');
    for (let y = P + 1; y <= 95; y++) {
      for (let dx = -14; dx <= 14; dx++) for (let dz = -14; dz <= 14; dz++) {
        const x = ox + dx, z = oz + dz;
        if (g.world.getBlockId(x, y, z) !== 0) g.editor.setBlock({ x, y, z, id: 0 });
      }
    }
    for (let dx = -14; dx <= 14; dx++) for (let dz = -14; dz <= 14; dz++) {
      g.editor.setBlock({ x: ox + dx, y: P, z: oz + dz, id: stone });
    }
    for (let dy = 1; dy <= 3; dy++) g.editor.setBlock({ x: ox, y: P + dy, z: oz, id: stone });
    const dir = g.dayNight.params.sunDirection;
    g.sunLight.position.set(ox + 0.5 + dir[0] * 60, P + dir[1] * 60, oz + 0.5 + dir[2] * 60);
    g.sunLight.target.position.set(ox + 0.5, P, oz + 0.5);
    g.sunLight.target.updateMatrixWorld();
    g.pushModal('tier4-mapsize');
    for (const el of document.querySelectorAll('#hud-root > *, #crosshair, #settings-btn')) {
      el.style.display = 'none';
    }
    g.camera.up.set(0, 1, 0);
    g.camera.position.set(ox + 3, P + 22, oz + 0.5);
    g.camera.lookAt(ox + 0.5, P + 1, oz + 0.5);
    g.camera.updateMatrixWorld();
    g.camera.updateProjectionMatrix();
    return { ox, oz };
  }, P);

  // 等清场 + 立柱的 remesh 收敛（sections 两次采样不变 + 全队列归零）
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const s = g.scheduler.stats();
    const sections = g.renderStats().sections;
    const prev = window.__MC_STABLE_PREV__;
    window.__MC_STABLE_PREV__ = sections;
    return prev === sections &&
      s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0 &&
      s.pendingMesh === 0 && s.lightInflight === 0 && s.lightQueued === 0 && s.uploadQueue === 0;
  }, null, { timeout: 90_000, polling: 500 });
  await page.waitForTimeout(1500);

  // 区 A = 柱 -Z 侧影区；区 B = 柱 +Z 侧开阔区（同平台同材质）
  const sampleWorld = { A: [ox + 0.5, P + 1.02, oz - 1], B: [ox + 0.5, P + 1.02, oz + 3] };

  /** 走玩家真实入口改分辨率 + 等渲染 + 同屏量 A/B + 读 RT 真实尺寸 */
  const measure = async (size) => {
    await page.evaluate((s) => { window.__MC_GAME__.setLightTuning('shadowMapSize', s); }, size);
    await page.waitForTimeout(1200);
    const px = await page.evaluate((pts) => {
      const g = window.__MC_GAME__;
      const out = {};
      for (const [k, p] of Object.entries(pts)) {
        const v = new g.camera.position.constructor(p[0], p[1], p[2]);
        v.project(g.camera);
        out[k] = { x: Math.round((v.x * 0.5 + 0.5) * window.innerWidth), y: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight) };
      }
      return out;
    }, sampleWorld);
    const png = PNG.sync.read(await page.screenshot());
    const region = (c) => {
      let s = 0, n = 0;
      for (let y = c.y - 5; y <= c.y + 5; y++) for (let x = c.x - 5; x <= c.x + 5; x++) {
        const o = (y * png.width + x) * 4;
        s += (png.data[o] + png.data[o + 1] + png.data[o + 2]) / 3; n++;
      }
      return s / n;
    };
    const A = region(px.A), B = region(px.B);
    const rt = await page.evaluate(() => {
      const g = window.__MC_GAME__;
      const r = g.renderer;
      const found = [];
      const seen = new Set();
      for (const st of (r._nodes.nodeBuilderCache?.values?.() || [])) {
        for (const n of (st.updateBeforeNodes || [])) {
          if (n.isShadowNode && n.vsmShadowMapHorizontal && !seen.has(n)) { seen.add(n); found.push(n); }
        }
      }
      return {
        mapSize: g.sunLight.shadow.mapSize.width,
        sizes: found.map((n) => n.vsmShadowMapHorizontal.width),
        depthSizes: found.map((n) => n.shadowMap?.depthTexture?.image?.width),
      };
    });
    return { A, B, ratioAB: A / B, rt };
  };

  // 缺省档从权威常量读（红线 1：不写 1024 / 2560 字面量）
  const MAP = await loadShadowMapSize(page);
  const sDef = await measure(MAP);
  const s2048 = await measure(2048);
  const s512 = await measure(512);
  const sBack = await measure(MAP);
  console.log('LIGHT-TUNING MAPSIZE:', JSON.stringify({
    default: MAP,
    rDef: +sDef.ratioAB.toFixed(3), r2048: +s2048.ratioAB.toFixed(3),
    r512: +s512.ratioAB.toFixed(3), rBack: +sBack.ratioAB.toFixed(3),
    rtSizes: { def: sDef.rt.sizes, 2048: s2048.rt.sizes, 512: s512.rt.sizes },
    depthSizes: { def: sDef.rt.depthSizes, 2048: s2048.rt.depthSizes, 512: s512.rt.depthSizes },
    errs,
  }));

  // ① RT 真的按新尺寸重建（depthTexture 也在内 —— 它不在 textures 数组里，靠后端重建）
  expect(sDef.rt.sizes, `缺省档 ${MAP} 的 VSM RT 须是 ${MAP}`).toContain(MAP);
  expect(sDef.rt.depthSizes, `缺省档 ${MAP} 的 depthTexture 须是 ${MAP}`).toContain(MAP);
  expect(s2048.rt.sizes, '2048 档的 VSM RT 须重建到 2048').toContain(2048);
  expect(s2048.rt.depthSizes, '2048 档的 depthTexture 须重建到 2048').toContain(2048);
  expect(s512.rt.sizes, '512 档的 VSM RT 须重建到 512').toContain(512);
  expect(s512.rt.depthSizes, '512 档的 depthTexture 须重建到 512').toContain(512);

  // ② sanity：各档两区都须正常照亮（否则测的是黑屏，比值断言恒真）
  for (const [name, s] of [[`缺省 ${MAP}`, sDef], ['2048', s2048], ['512', s512]]) {
    expect(s.A, `${name}: 影区须正常照亮：${s.A.toFixed(1)}`).toBeGreaterThan(40);
    expect(s.B, `${name}: 开阔区须正常照亮：${s.B.toFixed(1)}`).toBeGreaterThan(40);
  }

  // ③ 缺省 / 2048 都有影（1024/2048 实测 0.567 / 0.548，阈值 0.72 留 21% 余量；阈值不动）
  expect(sDef.ratioAB, `缺省 ${MAP}² 须有影：${sDef.ratioAB.toFixed(3)}`).toBeLessThan(0.72);
  expect(s2048.ratioAB, `2048² 档须有影：${s2048.ratioAB.toFixed(3)}`).toBeLessThan(0.72);
  // ③b 影区不得归零（同 sun-shadow.spec 的①b：只有上界时「影区纯黑」也能全绿）
  expect(sDef.ratioAB, `缺省 ${MAP}² 影区不得归零（地板生效）：${sDef.ratioAB.toFixed(3)}`).toBeGreaterThan(0.40);
  expect(s2048.ratioAB, `2048² 影区不得归零（地板生效）：${s2048.ratioAB.toFixed(3)}`).toBeGreaterThan(0.40);

  // ④ **负向对照**：512² 的半影（2.6 纹素 × 0.375 格 ≈ 0.98 格）比 3 格柱影还宽 ⇒ 影子被糊掉。
  //    实测 0.985。这条证明「分辨率真的进了着色器」—— 若只改了 JS 字段而贴图没变，
  //    512 档的读数会与缺省档相同（都 < 0.72），本断言就会 FAIL。
  expect(s512.ratioAB, `512² 档须测不到影子（半影比柱影宽）：${s512.ratioAB.toFixed(3)}`).toBeGreaterThan(0.90);

  // ⑤ 可逆：改回缺省读数回到缺省档量级（不残留旧贴图）
  expect(sBack.ratioAB, `改回缺省 ${MAP}² 须恢复有影：${sBack.ratioAB.toFixed(3)}`).toBeLessThan(0.72);
  expect(Math.abs(sBack.ratioAB - sDef.ratioAB),
    `改回缺省 ${MAP}² 须回到缺省档读数（实测差 ${(sBack.ratioAB - sDef.ratioAB).toFixed(3)}）`).toBeLessThan(0.05);

  // ⑥ 零 GPU 错误（depthTexture 重建是这条路径唯一的结构性风险）
  expect(errs, `改分辨率全程不得出现 GPU 错误：${JSON.stringify(errs.slice(0, 5))}`).toEqual([]);

  await page.evaluate(() => window.__MC_GAME__.popModal('tier4-mapsize'));
});

/** 屏幕相对区域的平均亮度与平均饱和度 */
function skyStat(png, fx0, fy0, fx1, fy1) {
  const x0 = Math.round(png.width * fx0), x1 = Math.round(png.width * fx1);
  const y0 = Math.round(png.height * fy0), y1 = Math.round(png.height * fy1);
  let lum = 0, sat = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * png.width + x) * 4;
      const r = png.data[o], g = png.data[o + 1], b = png.data[o + 2];
      lum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      sat += mx > 0 ? (mx - mn) / mx : 0;
      n++;
    }
  }
  return { lum: lum / n, sat: sat / n };
}

/** 两图同窗口的平均绝对差与变化像素占比 */
function diffRegion(a, b, fx0, fy0, fx1, fy1) {
  const x0 = Math.round(a.width * fx0), x1 = Math.round(a.width * fx1);
  const y0 = Math.round(a.height * fy0), y1 = Math.round(a.height * fy1);
  let sum = 0, changed = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * a.width + x) * 4;
      const d = Math.abs(a.data[o] - b.data[o])
        + Math.abs(a.data[o + 1] - b.data[o + 1])
        + Math.abs(a.data[o + 2] - b.data[o + 2]);
      sum += d / 3;
      if (d > 12) changed++;
      n++;
    }
  }
  return { mean: sum / n, changedPct: (changed / n) * 100 };
}

/**
 * 用例 ⑫（Tier 4 像素）：**天空饱和度 / 天空亮度只改天空盒，不碰世界**。
 *
 * 为何必须像素实测：两个 uniform 是 sky.js TSL 节点里的新分支 —— 只验 JS 侧
 * `uSkySat.value` 变了（用例③）拓不到「它真的进了着色器且只影响天空」。
 *
 * 判据：
 *   ① 朝上看天空：skySat=0 → 天空区饱和度塌到 <0.05（灰度）；
 *   ② skyBright=0.4 → 天空区亮度明显变暗（<0.85 × 基准），且改回 1 回到基准；
 *   ③ 朝下看地面：改 skySat/skyBright → 中心区域像素逐位不变（世界不吃这两个 uniform）。
 */
test('光影微调⑫：天空饱和度/亮度真的改天空盒、不碰世界', async ({ page }) => {
  test.setTimeout(300_000);
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + String(e).slice(0, 300)));

  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?vd=2&seed=12345&style=normal&weather=clear&ambient=0');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await page.waitForTimeout(1500);

  // 隐 HUD + 冻结玩家 + 摆相机（照 normal-style.spec 的 lookSky 手法：用 pushModal 冻物理）
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.pushModal('tier4-skytune');
    for (const el of document.querySelectorAll('#hud-root > *, #crosshair, #settings-btn')) {
      el.style.display = 'none';
    }
  });
  const aim = async (up) => {
    await page.evaluate((up) => {
      const g = window.__MC_GAME__;
      const p = g.player.physics.pos;
      const eye = p.y + 1.6;
      g.camera.position.set(p.x, eye, p.z);
      if (up) g.camera.lookAt(p.x + 0.2, eye + 40, p.z - 0.2);
      else g.camera.lookAt(p.x + 0.01, eye - 40, p.z - 0.01);
      g.camera.updateMatrixWorld();
      g.camera.updateProjectionMatrix();
      document.body.offsetHeight; // 同一个 tick 内不等待，下一帧由下面的 wait 接住
    }, up);
    await page.waitForTimeout(700);
  };
  const tune = async (params) => {
    await page.evaluate((ps) => {
      for (const [k, v] of Object.entries(ps)) window.__MC_GAME__.setLightTuning(k, v);
    }, params);
    await page.waitForTimeout(500);
  };
  const shot = async () => PNG.sync.read(await page.screenshot());

  // ---- ① 朝上看天空 ----
  await aim(true);
  const skyBase = await shot();
  const baseStat = skyStat(skyBase, 0.25, 0.05, 0.75, 0.35);
  expect(baseStat.sat, `基准天空须有颜色（不是黑屏/灰屏）：sat=${baseStat.sat.toFixed(3)}`).toBeGreaterThan(0.1);
  expect(baseStat.lum, `基准天空须正常照亮：lum=${baseStat.lum.toFixed(1)}`).toBeGreaterThan(60);

  await tune({ skySat: 0 });
  const gray = await shot();
  const grayStat = skyStat(gray, 0.25, 0.05, 0.75, 0.35);
  expect(grayStat.sat, `skySat=0 须把天空压成灰度：sat=${grayStat.sat.toFixed(3)}`).toBeLessThan(0.05);

  await tune({ skySat: 1, skyBright: 0.4 });
  const dim = await shot();
  const dimStat = skyStat(dim, 0.25, 0.05, 0.75, 0.35);
  expect(dimStat.lum, `skyBright=0.4 须让天空明显变暗：base=${baseStat.lum.toFixed(1)} dim=${dimStat.lum.toFixed(1)}`)
    .toBeLessThan(baseStat.lum * 0.85);

  await tune({ skySat: 1, skyBright: 1 });
  const back = await shot();
  const backStat = skyStat(back, 0.25, 0.05, 0.75, 0.35);
  expect(Math.abs(backStat.lum - baseStat.lum), `改回 1/1 须回到基准亮度：${backStat.lum.toFixed(1)} vs ${baseStat.lum.toFixed(1)}`)
    .toBeLessThan(baseStat.lum * 0.03);
  expect(Math.abs(backStat.sat - baseStat.sat), `改回 1/1 须回到基准饱和度：${backStat.sat.toFixed(3)} vs ${baseStat.sat.toFixed(3)}`)
    .toBeLessThan(0.02);

  // ---- ② 朝下看地面：只改天空参数 ⇒ 世界像素逐位不变 ----
  await aim(false);
  const groundBase = await shot();
  await tune({ skySat: 0, skyBright: 0.35 });
  const groundAfter = await shot();
  const d = diffRegion(groundBase, groundAfter, 0.25, 0.25, 0.75, 0.75);
  expect(d.mean, `天空参数不得影响世界像素：平均差 ${d.mean.toFixed(3)}，变化 ${d.changedPct.toFixed(2)}%`)
    .toBeLessThan(1.0);
  expect(d.changedPct, `天空参数不得影响世界像素（变化像素占比 ${d.changedPct.toFixed(2)}%）`).toBeLessThan(1);

  expect(errs, `全程不得出现浏览器/GPU 错误：${JSON.stringify(errs.slice(0, 5))}`).toEqual([]);
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.resetLightTuning();
    g.popModal('tier4-skytune');
  });
});
