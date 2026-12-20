// tests/pad-controls.spec.mjs — Pad 触屏操控层（2026-12-04）
//
// 设计稿：docs/superpowers/specs/2026-12-04-pad-touch-controls-design.md
//
// ## 为什么必须有这条 E2E（单测证明不了的部分）
//
// `test-pad-controls-config.js`（纯函数）与 `test-pad-controls.js`（DOM + 真实 Player）
// 都跑在**自建 fixture** 上。它们证明不了：
//   ① 面板「Pad 操作」按钮真的接进了 `game.setPadControlsEnabled`（漏接 = 点了没反应）；
//   ② 开关持久化 + reload 后自动显示（漏 = 这次有效、下次回到关闭）；
//   ③ **真实触摸事件**（CDP `Input.dispatchTouchEvent`）能驱动真实世界的移动/跳/挖/放/召唤；
//   ④ 与既有 HUD（迷你地图 / 倒影调参坞 / 快捷栏 / ⚙）在真实布局下不重叠。
//
// ⚠️ **判据必须走玩家真实入口**（M7 教训 / testing-policy §2.7 第 12 类）：
// 全部动作都用 `page.touchscreen.tap()` 或 CDP 真实 touch 序列，**不调 PadControls 的方法**。
// 断言落在**最终产物**上：`physics.pos` 真的变了 / 世界方块真的变 0 或真的多一块 /
// 实体计数真的 +1 / 背包 modal 真的可见。
//
// ⚠️ **必须 `hasTouch: true` 的独立上下文**：默认上下文无触摸能力，
// `page.touchscreen` 会抛「Touchscreen is not supported」；且 `pointerType` 不会是 'touch'
// ⇒ 拖动转视角那条路径零覆盖。
import { test, expect } from 'playwright/test';

const READY = () => window.__MC_GAME__?.worldReady === true;

/** 等世界稳定：sections 连续两次采样不变 + 队列归零（照 tnt.spec 口径，队列归零是瞬时态） */
const STABLE = () => {
  const g = window.__MC_GAME__;
  const s = g.scheduler.stats();
  const sections = g.renderStats().sections;
  const prev = window.__MC_STABLE_PREV__;
  window.__MC_STABLE_PREV__ = sections;
  return prev === sections && s.inflight === 0 && s.meshInflight === 0 && s.uploadQueue === 0;
};

/**
 * 起一个**有触摸能力**的上下文（iPad 横屏尺寸）。
 * ⚠️ `hasTouch` 不可省：没有它 `page.touchscreen` 直接抛，且 pointerType 不是 'touch'。
 */
async function touchContext(browser, { width = 1180, height = 820 } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height }, hasTouch: true, isMobile: false, deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  return { ctx, page };
}

async function boot(page, query = '') {
  await page.goto(`/?vd=2&seed=12345${query}`);
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await page.waitForFunction(STABLE, null, { timeout: 60_000, polling: 500 });
  // 等玩家落定（出生点加载期物理未收敛，自由落体会混进「跳起高度」的差值）
  await page.waitForFunction(() => window.__MC_GAME__.player.physics.onGround === true,
    null, { timeout: 30_000, polling: 100 });
}

/** 打开面板并点某个组里的某个按钮（按组标题作用域 —— 「关闭/开启」在面板里有多组重复） */
async function pickGroup(page, title, label) {
  await page.evaluate(({ title, label }) => {
    const row = [...document.querySelectorAll('#settings-modal .mc-combined-col')]
      .find((r) => r.querySelector('.mc-title')?.textContent === title);
    [...row.querySelectorAll('button')].find((b) => b.textContent === label).click();
  }, { title, label });
}

/** 按钮中心坐标（真实触摸要打在这里） */
async function centerOf(page, id) {
  const box = await page.locator(`#${id}`).boundingBox();
  if (!box) throw new Error(`按钮 #${id} 无 boundingBox（不可见？）`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * 真实按住：CDP `Input.dispatchTouchEvent` 的 touchStart → 等 → touchEnd。
 * ⚠️ **不能用 `page.touchscreen.tap()` 测按住型按钮**：tap 是 down+up 同一帧，
 * 而移动/跳靠 `keys` 在物理步里被读到 ⇒ 同帧按下抬起可能一步都没跑到（判据恒假）。
 */
async function holdTouch(page, id, ms) {
  const cdp = await page.context().newCDPSession(page);
  const p = await centerOf(page, id);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }],
  });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('Pad 面板：盒① 三列（TNT | 枪械 | Pad 操作）、六按钮、同一行、面板无纵向滚动条', async ({ browser }) => {
  test.setTimeout(200_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page);
    await page.locator('#settings-btn').click();
    await expect(page.locator('#settings-modal')).toBeVisible();

    const r = await page.evaluate(() => {
      const main = document.getElementById('settings-panel-main');
      const titleOf = (t) => [...main.querySelectorAll('.mc-title')].find((x) => x.textContent === t);
      const tntCol = titleOf('TNT 破坏')?.closest('.mc-combined-col');
      const gunCol = titleOf('枪械破坏')?.closest('.mc-combined-col');
      const padCol = titleOf('Pad 操作')?.closest('.mc-combined-col');
      const box = tntCol?.closest('.mc-combined');
      const grid = box?.querySelector('.mc-combined-box');
      const rect = (el) => el.getBoundingClientRect();
      const [a, b, c] = [rect(tntCol), rect(gunCol), rect(padCol)];
      const lines = (el) => {
        const rg = document.createRange();
        rg.selectNodeContents(el);
        return new Set([...rg.getClientRects()].map((x) => Math.round(x.top))).size;
      };
      const content = document.querySelector('#settings-modal .mc-content');
      return {
        sameBox: tntCol.parentElement === grid && gunCol.parentElement === grid && padCol.parentElement === grid,
        cols: grid.querySelectorAll('.mc-combined-col').length,
        buttons: box.querySelectorAll('button').length,
        padLabels: [...padCol.querySelectorAll('button')].map((x) => x.textContent),
        sameRow: Math.round(a.top) === Math.round(b.top) && Math.round(b.top) === Math.round(c.top),
        leftOrder: a.left < b.left && b.left < c.left,
        // 两道竖线（三列盒的 first-child 与中间列各一道）
        dividers: [tntCol, gunCol].map((el) => getComputedStyle(el).borderRightWidth),
        noWrap: [tntCol, gunCol, padCol].every((g) => lines(g.querySelector('.mc-title')) === 1
          && [...g.querySelectorAll('button')].every((x) => lines(x) === 1)),
        scroll: { h: content.scrollHeight, c: content.clientHeight },
        active: padCol.querySelector('button.active')?.textContent ?? null,
        inLeftColumn: !!tntCol.closest('.mc-column')
          && tntCol.closest('.mc-column') === main.querySelectorAll('.mc-columns > .mc-column')[0],
      };
    });
    console.log('PAD PANEL:', JSON.stringify(r));
    expect(r.sameBox, 'Pad 操作必须与 TNT/枪械同盒（用户「右侧」）').toBe(true);
    expect(r.cols, '该盒必须恰好三列').toBe(3);
    expect(r.buttons, '三组各两按钮 = 六个').toBe(6);
    expect(r.padLabels).toEqual(['关闭', '开启']);
    expect(r.sameRow, '三列必须同一行').toBe(true);
    expect(r.leftOrder, '列序必须是 TNT | 枪械 | Pad').toBe(true);
    expect(r.dividers, '两道竖线').toEqual(['1px', '1px']);
    expect(r.noWrap, '标题与六个按钮均不得折行').toBe(true);
    expect(r.scroll.h, '面板内容不得溢出（出现纵向滚动条 = 高度涨了一档）')
      .toBeLessThanOrEqual(r.scroll.c + 1);
    expect(r.active, '默认关 ⇒ 高亮「关闭」').toBe('关闭');
    expect(r.inLeftColumn, '盒① 仍在左列首位').toBe(true);
  } finally {
    await ctx.close();
  }
});

test('Pad 开关：默认不显示 → 点开启后 12 个按钮可见 → 持久化 → reload 仍显示 → 点关闭隐藏', async ({ browser }) => {
  test.setTimeout(240_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page);
    // 默认关：根节点在 DOM 里但不可见（不是没建）
    const before = await page.evaluate(() => ({
      exists: !!document.getElementById('mc-pad'),
      display: document.getElementById('mc-pad').style.display,
      enabled: window.__MC_GAME__.padControls.enabled,
      setting: window.__MC_GAME__.settings.padControls,
    }));
    expect(before.exists, '组件必须已构造（关态只是隐藏）').toBe(true);
    expect(before.display).toBe('none');
    expect(before.enabled).toBe(false);
    expect(before.setting).toBe(false);
    await expect(page.locator('#mc-pad-jump')).toBeHidden();

    // 真实点面板按钮开启
    await page.locator('#settings-btn').click();
    await pickGroup(page, 'Pad 操作', '开启');
    await page.waitForFunction(() => window.__MC_GAME__.padControls.enabled === true,
      null, { timeout: 5_000 });
    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mc_heavy_settings_v1') || '{}').padControls);
    expect(stored, '必须落 localStorage（否则重进游戏回到关闭）').toBe(true);
    await page.locator('#settings-close').click();

    // 12 个按钮全部可见且文案非空（2026-12-10：Ctrl 键已删）
    const shown = await page.evaluate(() => {
      const root = document.getElementById('mc-pad');
      const bs = [...root.querySelectorAll('button')];
      return {
        n: bs.length,
        allVisible: bs.every((b) => b.getBoundingClientRect().width > 0),
        allLabeled: bs.every((b) => b.textContent.length > 0),
        ids: bs.map((b) => b.id.replace('mc-pad-', '')),
        z: getComputedStyle(root).zIndex,
      };
    });
    expect(shown.n, '4 方向 + 1 跳 + 3 动作 + 4 功能键').toBe(12);
    expect(shown.allVisible).toBe(true);
    expect(shown.allLabeled).toBe(true);
    expect(shown.z, 'z-index 58：高于红闪 56、低于 ⚙ 60').toBe('58');
    await expect(page.locator('#mc-pad-jump')).toBeVisible();

    // reload → 启动自动应用持久化值
    await page.reload();
    await page.waitForFunction(READY, null, { timeout: 90_000 });
    const after = await page.evaluate(() => ({
      enabled: window.__MC_GAME__.padControls.enabled,
      setting: window.__MC_GAME__.settings.padControls,
    }));
    expect(after.setting, 'reload 后设置仍是开启').toBe(true);
    expect(after.enabled, 'reload 后必须自动显示（启动应用持久化值）').toBe(true);
    await expect(page.locator('#mc-pad-jump')).toBeVisible();

    // 关闭：两态都要可达（单态开关是常见回归）
    await page.locator('#settings-btn').click();
    await pickGroup(page, 'Pad 操作', '关闭');
    await page.waitForFunction(() => window.__MC_GAME__.padControls.enabled === false,
      null, { timeout: 5_000 });
    await page.locator('#settings-close').click();
    await expect(page.locator('#mc-pad-jump')).toBeHidden();
    expect(await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mc_heavy_settings_v1') || '{}').padControls)).toBe(false);
  } finally {
    await ctx.close();
  }
});

test('Pad 真实触摸：按住方向键玩家真的移动，松开真的停下', async ({ browser }) => {
  test.setTimeout(240_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page, '&pad=1');
    const p0 = await page.evaluate(() => ({ ...window.__MC_GAME__.player.physics.pos }));
    // 记下朝向：「上」必须沿**玩家前向**走，而不是「随便动了就算」。
    // ☠️ 只断言「位移 > 1」**零判别力**（本轮负向验证实测）：把 up 映射错成 KeyA 后
    // 玩家改成横向走，位移仍是 4.93 ⇒ 用例照样绿。故判据必须落在**方向**上。
    const yaw = await page.evaluate(() => window.__MC_GAME__.player.yaw);
    // 前向 = (sin(−yaw), −cos(yaw))（player.js 文件头的实测坐标语义）
    const fx = Math.sin(-yaw), fz = -Math.cos(yaw);
    // 按住「上」600ms（≈36 个物理步，SPEED=8 ⇒ 约 4.8 格）
    await holdTouch(page, 'mc-pad-up', 600);
    const p1 = await page.evaluate(() => ({ ...window.__MC_GAME__.player.physics.pos }));
    const dx = p1.x - p0.x, dz = p1.z - p0.z;
    const moved = Math.hypot(dx, dz);
    // 沿前向的投影份额（归一化点积）：1 = 完全向前，0 = 纯横向，−1 = 倒退
    const along = moved > 0 ? (dx * fx + dz * fz) / moved : 0;
    console.log('PAD MOVE:', JSON.stringify({ p0, p1, moved, yaw, along }));
    expect(moved, `按住方向键必须真的走动，实测位移 ${moved.toFixed(3)}`).toBeGreaterThan(1);
    expect(along, `「上」必须沿玩家前向走（投影份额 ${along.toFixed(3)}，横向/倒退都不得给过）`)
      .toBeGreaterThan(0.95);
    // 松开后再等 600ms：必须停下（否则是键粘滞 —— 玩家会一直走）
    await page.waitForTimeout(600);
    const p2 = await page.evaluate(() => ({ ...window.__MC_GAME__.player.physics.pos }));
    const drift = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    expect(drift, `松开后必须停下，实测继续漂移 ${drift.toFixed(3)}`).toBeLessThan(0.05);
    expect(await page.evaluate(() => window.__MC_GAME__.player.keys.has('KeyW')),
      '松开后 keys 里不得残留 KeyW').toBe(false);
  } finally {
    await ctx.close();
  }
});

test('Pad 真实触摸：点跳按钮玩家真的跳起来（y 上升后落回）', async ({ browser }) => {
  test.setTimeout(240_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page, '&pad=1');
    const y0 = await page.evaluate(() => window.__MC_GAME__.player.physics.pos.y);
    // 按住跳 250ms：JUMP_FORCE=10 / GRAVITY=-24 ⇒ 峰值约 2 格
    const cdp = await page.context().newCDPSession(page);
    const p = await centerOf(page, 'mc-pad-jump');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
    // 上升途中取样（不能等松开后再量 —— 那时可能已落地）
    await page.waitForTimeout(180);
    const yUp = await page.evaluate(() => window.__MC_GAME__.player.physics.pos.y);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    console.log('PAD JUMP:', JSON.stringify({ y0, yUp }));
    expect(yUp - y0, `点跳必须真的离地，实测 Δy=${(yUp - y0).toFixed(3)}`).toBeGreaterThan(0.5);
    // 必须落回地面（不是飞走了）
    await page.waitForFunction(() => window.__MC_GAME__.player.physics.onGround === true,
      null, { timeout: 10_000, polling: 50 });
  } finally {
    await ctx.close();
  }
});

test('Pad 真实触摸：单击「挖」不删、按住四连挥才删、点「放」真的放下一块', async ({ browser }) => {
  test.setTimeout(240_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page, '&pad=1');
    // 在玩家前方搭一块 stone 并瞄它（用真实 setTestAim 摆朝向 + 重算 DDA）
    const setup = await page.evaluate(() => {
      const g = window.__MC_GAME__;
      const p = g.player.physics.pos;
      const bx = Math.floor(p.x), bz = Math.floor(p.z) + 3, by = Math.floor(p.y);
      g.editor.setBlock({ x: bx, y: by, z: bz, id: g.registry.idOf('stone') });
      const cam = g.camera.position.toArray();
      g.player.setTestAim([bx + 0.5 - cam[0], by + 0.5 - cam[1], bz + 0.5 - cam[2]]);
      const t = g.player.target;
      return { bx, by, bz, hit: !!t, blockPos: t?.blockPos ?? null, prevPos: t?.prevPos ?? null,
        id: g.world.getBlockId(bx, by, bz) };
    });
    expect(setup.hit, '前提：射线须命中搭好的那块').toBe(true);
    expect(setup.id, '前提：那块 stone 真的在').toBeGreaterThan(0);
    expect(setup.blockPos).toEqual([setup.bx, setup.by, setup.bz]);

    // ☠️ **判据按新事实更新（2026-12-09 用户裁定 / 2026-12-10 节奏修订）**：
    // `tap` = 按下即抬起 = **单击** ⇒ 手臂**恰好挥一次**、**不删方块**。
    // 2026-12-10 修订前实测单击会挥 **2** 次（`_armDigBegin` 同步挥 + 状态机再挥）。
    await page.touchscreen.tap(...Object.values(await centerOf(page, 'mc-pad-dig')));
    const tapSwings = await page.evaluate(() => {
      const g = window.__MC_GAME__;
      // ☠️ **计数口径**：不能采 `swingProgress === 0`（紧接着的 update 已把它推离 0）——
      // 直接给 `swing` 装计数器，且必须在 tap **之后**装（tap 已同步起完第 1 挥）。
      let n = 0;
      const orig = g.viewArm.swing.bind(g.viewArm);
      g.viewArm.swing = () => { n++; orig(); };
      // 再等一整轮，确认没有延迟的第 2 次挥动
      for (let i = 0; i < 60; i++) g.player._armDigUpdate(1 / 60);
      const late = n;
      g.viewArm.swing = orig;
      return { late };
    });
    await page.waitForTimeout(300);
    const afterTap = await page.evaluate(({ bx, by, bz }) =>
      window.__MC_GAME__.world.getBlockId(bx, by, bz), setup);
    expect(afterTap, '单击「挖」不得删方块（只挥一次）').toBeGreaterThan(0);
    expect(tapSwings.late, '单击后不得再补第 2 次挥动').toBe(0);

    // **按住 1000ms（> 0.85s：挥 0.1 + 停 0.15，周期 0.25 × 4）** ⇒ 真的挖掉
    // （与鼠标同一条 `primaryDown` 路径）。☠️ 400ms 在四连挥周期（0.85s）下不够一整轮。
    await holdTouch(page, 'mc-pad-dig', 1000);
    await page.waitForTimeout(300);
    const dug = await page.evaluate(({ bx, by, bz }) =>
      window.__MC_GAME__.world.getBlockId(bx, by, bz), setup);
    expect(dug, '按住四连挥必须把那格真的变空气').toBe(0);

    // 放：重新瞄地面（挖掉那块后视线会打到更远处），取真实 prevPos 作落点
    const place = await page.evaluate(() => {
      const g = window.__MC_GAME__;
      const p = g.player.physics.pos;
      const cam = g.camera.position.toArray();
      g.player.setTestAim([0, -1.2, 2]);
      const t = g.player.target;
      return { hit: !!t, prevPos: t?.prevPos ?? null,
        item: g.player.inventory.getSelected().item,
        before: t ? g.world.getBlockId(...t.prevPos) : -1, camY: cam[1], py: p.y };
    });
    expect(place.hit, '前提：放之前射线须命中').toBe(true);
    expect(place.before, '前提：落点本来是空气').toBe(0);
    await page.touchscreen.tap(...Object.values(await centerOf(page, 'mc-pad-place')));
    const placed = await page.evaluate((pos) => window.__MC_GAME__.world.getBlockId(...pos), place.prevPos);
    expect(placed, `点「放」必须真的放下一块（选中物品 ${place.item}）`).toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test('Pad 真实触摸：X/C/V 真的召唤丧尸/士兵/苦力怕，Z 真的开背包', async ({ browser }) => {
  test.setTimeout(240_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page, '&pad=1');
    const counts = () => page.evaluate(() => {
      const g = window.__MC_GAME__;
      return {
        zombie: g.entities.count('zombie'),
        soldier: g.soldiers.activeEntities().filter((e) => e.state?.dead !== true).length,
        creeper: g.creepers.activeEntities().filter((e) => e.state?.exploded !== true).length,
      };
    });
    const c0 = await counts();
    for (const [id, key] of [['x', 'zombie'], ['c', 'soldier'], ['v', 'creeper']]) {
      const p = await centerOf(page, `mc-pad-${id}`);
      await page.touchscreen.tap(p.x, p.y);
      await page.waitForFunction(({ key, n }) => {
        const g = window.__MC_GAME__;
        const now = key === 'zombie' ? g.entities.count('zombie')
          : key === 'soldier' ? g.soldiers.activeEntities().filter((e) => e.state?.dead !== true).length
            : g.creepers.activeEntities().filter((e) => e.state?.exploded !== true).length;
        return now > n;
      }, { key, n: c0[key] }, { timeout: 10_000 });
    }
    const c1 = await counts();
    console.log('PAD SPAWN:', JSON.stringify({ c0, c1 }));
    expect(c1.zombie).toBeGreaterThan(c0.zombie);
    expect(c1.soldier).toBeGreaterThan(c0.soldier);
    expect(c1.creeper).toBeGreaterThan(c0.creeper);
    // 点按型不得残留键（残留会污染 keys 判据）
    expect(await page.evaluate(() => {
      const k = window.__MC_GAME__.player.keys;
      return ['KeyX', 'KeyC', 'KeyV'].some((c) => k.has(c));
    }), '点按型不得留在 keys 里').toBe(false);

    // Z：背包 modal 真的可见（不是只看 uiModal 标志）
    const z = await centerOf(page, 'mc-pad-z');
    await page.touchscreen.tap(z.x, z.y);
    await expect(page.locator('#inventory-modal')).toBeVisible();
    expect(await page.evaluate(() => window.__MC_GAME__.uiModal)).toBe(true);
    // 再点 Z 关掉（toggle 两态都要可达）
    await page.touchscreen.tap(z.x, z.y);
    await expect(page.locator('#inventory-modal')).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test('Pad 布局：跳最大、⚙ 仍可点、与迷你地图/调参坞/快捷栏零重叠（1180×820）', async ({ browser }) => {
  test.setTimeout(200_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page, '&pad=1');
    const r = await page.evaluate(() => {
      const rect = (id) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom };
      };
      const overlap = (a, b) => !!a && !!b
        && a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
      const pad = [...document.querySelectorAll('#mc-pad button')].map((el) => {
        const b = el.getBoundingClientRect();
        return { id: el.id, x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom };
      });
      const jump = rect('mc-pad-jump');
      const others = ['mc-minimap', 'mc-reflect-dock', 'mc-hotbar', 'settings-btn', 'mc-coords'];
      const hosts = Object.fromEntries(others.map((id) => [id, rect(id)]));
      return {
        jumpSize: jump.w,
        maxOther: Math.max(...pad.filter((p) => p.id !== 'mc-pad-jump').map((p) => p.w)),
        minSize: Math.min(...pad.map((p) => p.w)),
        overlaps: Object.fromEntries(others.map((id) =>
          [id, pad.some((p) => overlap(p, hosts[id]))])),
        // ⚙ 必须仍是最高层的可点元素（它是关掉 Pad 的唯一入口）
        gearTopMost: (() => {
          const g = document.getElementById('settings-btn').getBoundingClientRect();
          const el = document.elementFromPoint(g.x + g.width / 2, g.y + g.height / 2);
          return el?.id === 'settings-btn';
        })(),
        jumpTopMost: (() => {
          const el = document.elementFromPoint(jump.x + jump.w / 2, jump.y + jump.h / 2);
          return el?.id === 'mc-pad-jump';
        })(),
        vw: window.innerWidth, vh: window.innerHeight,
        inViewport: pad.every((p) => p.x >= 0 && p.y >= 0 && p.r <= window.innerWidth && p.b <= window.innerHeight),
      };
    });
    console.log('PAD LAYOUT:', JSON.stringify(r));
    expect(r.jumpSize, '跳必须是屏上最大的按钮（用户明确要求）').toBeGreaterThan(r.maxOther);
    expect(r.minSize, '触屏最小可点边长 44px').toBeGreaterThanOrEqual(44);
    expect(r.inViewport, '全部按钮必须在视口内').toBe(true);
    for (const [id, hit] of Object.entries(r.overlaps)) {
      expect(hit, `Pad 按钮不得与 #${id} 重叠`).toBe(false);
    }
    expect(r.gearTopMost, '⚙ 必须仍在最上层（否则关不掉 Pad）').toBe(true);
    expect(r.jumpTopMost, '跳按钮中心必须真的可点（不是被别的层盖住）').toBe(true);

    // 关闭后两个被让位的 HUD 必须逐值还原。
    // ⚠️ **调参坞本来就默认折起**（用户 2026-11-18 裁定，构造末尾 `setFolded(true)`）
    // ⇒ 不能断言「关闭后展开」—— 那描述的是想象中的世界（本轮实测踩到）。
    // 真正的不变式是「**关闭后回到开启前的那个状态**」，故先快照再比。
    const disp = await page.evaluate(() => {
      const m = document.getElementById('mc-minimap');
      const d = document.getElementById('mc-reflect-dock');
      return { mLeft: m.style.left, mTop: m.style.top, mBottom: m.style.bottom,
        dBottom: d.style.bottom, folded: d.classList.contains('rd-folded'),
        dockState: window.__MC_GAME__._reflectDock._folded };
    });
    expect(disp.folded, '开启期间调参坞应折叠').toBe(true);
    expect(disp.dockState, '组件自己的 _folded 必须与 class 同步（否则标题条图标与行为反向）').toBe(true);
    // 先把坞手动展开（模拟玩家自己打开过），再验「开→关」不吞掉玩家的选择。
    // ⚠️ **必须先关 Pad 再展开**：本页 boot 带 `&pad=1`，开启态下展开会被下一次
    // setEnabled(true) 的快照当成「开启前就是折叠的」（本轮实测踩到：快照时机错）。
    await page.evaluate(() => window.__MC_GAME__.setPadControlsEnabled(false));
    await page.evaluate(() => window.__MC_GAME__._reflectDock.setFolded(false));
    await page.evaluate(() => window.__MC_GAME__.setPadControlsEnabled(true));
    expect(await page.evaluate(() => window.__MC_GAME__._reflectDock._folded),
      '玩家展开过 ⇒ 开 Pad 时必须折起（否则压住按钮）').toBe(true);
    await page.evaluate(() => window.__MC_GAME__.setPadControlsEnabled(false));
    expect(await page.evaluate(() => window.__MC_GAME__._reflectDock._folded),
      '关闭必须还原成玩家开启前的展开态').toBe(false);
    // 再置回默认折起态，量迷你地图的还原
    await page.evaluate(() => window.__MC_GAME__._reflectDock.setFolded(true));
    const back = await page.evaluate(() => {
      const m = document.getElementById('mc-minimap');
      const d = document.getElementById('mc-reflect-dock');
      const mb = m.getBoundingClientRect();
      return { mLeft: m.style.left, mTop: m.style.top, mBottom: m.style.bottom,
        dBottom: d.style.bottom, folded: d.classList.contains('rd-folded'),
        // 迷你地图回到左下（bottom 12）
        minimapAtBottom: Math.abs(window.innerHeight - mb.bottom - 12) < 1 };
    });
    expect(back.mBottom, '关闭后迷你地图回到底部定位').toBe('12px');
    expect(back.mTop, '关闭后 top 必须还原为空（不是留着 168px）').toBe('');
    expect(back.minimapAtBottom, '迷你地图必须真的回到左下').toBe(true);
    expect(back.dBottom, '关闭后调参坞回到底部 12px').toBe('');
    expect(back.folded, '关闭后调参坞回到开启前的折叠态').toBe(true);
  } finally {
    await ctx.close();
  }
});

test('Pad 拖动转视角：手指在画面上拖动真的改变 yaw/pitch（iPad 无 pointer lock）', async ({ browser }) => {
  test.setTimeout(200_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page, '&pad=1');
    const a0 = await page.evaluate(() => ({
      yaw: window.__MC_GAME__.player.yaw, pitch: window.__MC_GAME__.player.pitch,
      lock: document.pointerLockElement !== null,
    }));
    expect(a0.lock, '前提：iPad 口径下没有 pointer lock（否则本用例测的是鼠标路径）').toBe(false);
    // 在画面中央空白处拖 200px（避开所有按钮：中央是准心区，pointer-events:none）
    const cdp = await page.context().newCDPSession(page);
    const cx = 590, cy = 300;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
    for (let i = 1; i <= 4; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: cx + i * 50, y: cy + i * 20, id: 1 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    const a1 = await page.evaluate(() => ({
      yaw: window.__MC_GAME__.player.yaw, pitch: window.__MC_GAME__.player.pitch,
    }));
    console.log('PAD LOOK:', JSON.stringify({ a0, a1 }));
    // 200px × 0.002 = 0.4 rad（yaw 减小）；80px × 0.002 = 0.16 rad（pitch 减小）
    expect(a0.yaw - a1.yaw, 'yaw 必须 -= dx·0.002').toBeCloseTo(0.4, 5);
    expect(a0.pitch - a1.pitch, 'pitch 必须 -= dy·0.002').toBeCloseTo(0.16, 5);
  } finally {
    await ctx.close();
  }
});

test('Pad 关闭态零回归：关态下 canvas 无 touch 监听残留、拖动不转视角', async ({ browser }) => {
  test.setTimeout(200_000);
  const { ctx, page } = await touchContext(browser);
  try {
    await boot(page);   // 默认关
    const a0 = await page.evaluate(() => ({
      yaw: window.__MC_GAME__.player.yaw, pitch: window.__MC_GAME__.player.pitch,
      touchAction: document.getElementById('app-canvas').style.touchAction,
    }));
    expect(a0.touchAction, '关态不得改 canvas 的 touch-action').toBe('');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 590, y: 300, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 790, y: 380, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    const a1 = await page.evaluate(() => ({
      yaw: window.__MC_GAME__.player.yaw, pitch: window.__MC_GAME__.player.pitch,
    }));
    expect(a1.yaw, '关态拖动不得转视角').toBe(a0.yaw);
    expect(a1.pitch).toBe(a0.pitch);

    // 开→关必须把 canvas 的 touch-action 还原（否则关了 Pad 后页面仍不能滚动）
    await page.evaluate(() => window.__MC_GAME__.setPadControlsEnabled(true));
    expect(await page.evaluate(() => document.getElementById('app-canvas').style.touchAction)).toBe('none');
    await page.evaluate(() => window.__MC_GAME__.setPadControlsEnabled(false));
    expect(await page.evaluate(() => document.getElementById('app-canvas').style.touchAction),
      '关闭必须还原 canvas 的 touch-action').toBe('');
  } finally {
    await ctx.close();
  }
});