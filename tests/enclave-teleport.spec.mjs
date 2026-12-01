import { test, expect } from 'playwright/test';

// 山地飞地瞬移验收（2026-12-01）：设置面板瞬移区**第二行**的「山地」按钮。
//
// ⚠️ **必须走真实按钮点击**（M7 巢穴教训）：只调 Game API 时「面板根本没接线」全绿通过。
// ⚠️ 三条布局判据是本轮新增的载荷性检查：
//   ① 第二行不与第一行同行（第一行已 9 按钮，第 10 个无论几字都折行）
//   ② 面板不得出现纵向滚动条（既有冻结项）
//   ③ 按钮文案不折行 —— 用 getClientRects().length，**不用 scrollWidth<=clientWidth**
//      （既有注释实测：折行时两者依然相等，那个判据零判别力）

const READY = () => window.__MC_GAME__?.worldReady === true;

const STABLE = () => {
  const g = window.__MC_GAME__;
  const s = g.scheduler.stats();
  const sections = g.renderStats().sections;
  const prev = window.__MC_STABLE_PREV__;
  window.__MC_STABLE_PREV__ = sections;
  return prev === sections && s.inflight === 0 && s.meshInflight === 0 && s.uploadQueue === 0;
};

async function openPanel(page) {
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
}

test('山地瞬移：第二行布局 + 面板无滚动条 + 文案不折行', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?vd=2&seed=12345');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await page.waitForFunction(STABLE, null, { timeout: 60_000, polling: 500 });
  await openPanel(page);

  const btn = page.locator('#btn-teleport-mountain');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText('山地');

  const layout = await page.evaluate(() => {
    const m = document.querySelector('#btn-teleport-mountain');
    const last = document.querySelector('#btn-teleport-jungle-fortress');
    const modal = document.querySelector('#settings-modal');
    return {
      mountainTop: m.offsetTop,
      lastTop: last.offsetTop,
      rects: m.getClientRects().length,
      scrollH: modal.scrollHeight,
      clientH: modal.clientHeight,
    };
  });
  // ① 第二行必须在第一行下方
  expect(layout.mountainTop).toBeGreaterThan(layout.lastTop);
  // ② 面板不得有纵向滚动条
  expect(layout.scrollH).toBeLessThanOrEqual(layout.clientH);
  // ③ 文案单行（折行会产生 2 个 client rect）
  expect(layout.rects).toBe(1);
});

test('山地瞬移：点击后玩家落在飞地内且 toast 正确', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?vd=2&seed=12345');
  await page.waitForFunction(READY, null, { timeout: 90_000 });
  await page.waitForFunction(STABLE, null, { timeout: 60_000, polling: 500 });
  await openPanel(page);
  await page.locator('#btn-teleport-mountain').click();

  // toast 文案
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到山地', { timeout: 15_000 });

  // 玩家坐标落在飞地内（用页面内的唯一权威判据，不在 spec 里另写半径）
  const inside = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const Z = await import('/src/gen/structures/enclave-zone.js');
    const z = Z.computeEnclaveZone(g.seed);
    const p = g.player.physics.pos;
    return { ok: Z.inEnclaveRadius(Math.round(p.x), Math.round(p.z), z), x: p.x, z: p.z, cx: z.cx, cz: z.cz };
  });
  expect(inside.ok).toBe(true);
});