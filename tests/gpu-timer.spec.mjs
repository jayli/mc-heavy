/*
 * tests/gpu-timer.spec.mjs — per-pass GPU 时间戳账本的自检（**开发探针的判据，不是产品功能**）
 *
 * 探针本体在 `tests/gpu-timer.mjs`（浏览器侧 init script）。它**不改产品代码**，
 * 只在 URL 带 `?dev` 时包装 WebGPU 原型，给每个 pass 插 timestamp query。
 *
 * ## 这份 spec 钉什么
 *   ① **默认关闭**：不带 `?dev` / `?dev=0` 时探针不安装 —— `enabled === false`、
 *      零 pass 采样、零上传采样。这是「默认不付计时成本」的唯一硬判据。
 *   ② **开得起**：`?dev` 下能采到样本，且不引入 GPU 校验错误（`errors` 空）。
 *   ③ **不崩游戏**：`?dev` 下 `rendererReady` 照常到 true、世界照常就绪。
 *
 * ## 为什么要 ①（负向判据）
 * 探针是 monkey-patch 原型：一旦写错（比如原地改 three 复用的 descriptor、给未插桩的
 * pass 记账），失败形态是**静默的** —— 采样错位或数字全零，而游戏照跑。所以必须有一条
 * 断言钉住「关着的时候它真的什么都没做」。
 *
 * ## 报表去哪看
 * 探针每 2s `console.log` 一份。本 spec 把 `console` 事件接到 `page.on('console')`，
 * 所以跑它就能在 playwright 输出里看到账本。也可以在浏览器里开
 * `http://localhost:8081/?dev&vd=4` 看 DevTools 控制台。
 */
import { test, expect } from 'playwright/test';
import { fileURLToPath } from 'node:url';

const PROBE = fileURLToPath(new URL('./gpu-timer.mjs', import.meta.url));

/** 探针日志前缀（与 `gpu-timer.mjs` 的报表首行一致） */
const LOG_PREFIX = '[gpu-timer]';

/** 启动并等渲染器就绪。`query` 决定 `?dev` 是否开启。 */
async function boot(page, query) {
  const logs = [];
  page.on('console', (msg) => {
    if (msg.text().startsWith(LOG_PREFIX)) logs.push(msg.text());
  });
  await page.addInitScript({ path: PROBE });
  await page.goto(`/?vd=2&shadows=0${query}`);
  await page.waitForFunction(() => window.__MC_BOOT__?.rendererReady === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 150_000 });
  return logs;
}

const snapshot = (page) => page.evaluate(() => {
  const t = window.__MC_GPU_TIMER__;
  return {
    wanted: t.wanted,
    enabled: t.enabled,
    supported: t.supported,
    reason: t.reason,
    frames: t.frames,
    submits: t.submits,
    dropped: t.dropped,
    errors: t.errors,
    passNames: Object.keys(t.passes),
    passSamples: Object.values(t.passes).reduce((sum, p) => sum + p.count, 0),
    uploadNames: Object.keys(t.uploads),
    uploadCalls: Object.values(t.uploads).reduce((sum, u) => sum + u.calls, 0),
  };
});

test.describe('GPU 计时探针', () => {
  test('默认关闭：不带 ?dev 时探针不安装、零采样', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page, '');
    const s = await snapshot(page);
    expect(s.wanted, '不带 ?dev 时不应请求开启').toBe(false);
    expect(s.enabled, '探针必须默认关闭').toBe(false);
    expect(s.passNames, '关闭时不得有任何 pass 采样').toEqual([]);
    expect(s.uploadNames, '关闭时不得有任何上传采样').toEqual([]);
    expect(s.passSamples).toBe(0);
    expect(s.uploadCalls).toBe(0);
  });

  test('默认关闭：?dev=0 显式关闭同样不安装', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page, '&dev=0');
    const s = await snapshot(page);
    expect(s.wanted, '?dev=0 必须与不带参数等价').toBe(false);
    expect(s.enabled).toBe(false);
    expect(s.passSamples).toBe(0);
    expect(s.uploadCalls).toBe(0);
  });

  test('?dev 开启：采到样本、无 GPU 校验错误、报表进日志', async ({ page }) => {
    test.setTimeout(300_000);
    const logs = await boot(page, '&dev');
    const s = await snapshot(page);
    expect(s.wanted).toBe(true);
    expect(s.enabled, `探针应已安装（reason=${s.reason}）`).toBe(true);
    expect(s.submits, '应观察到 queue.submit').toBeGreaterThan(0);
    expect(s.uploadCalls, '应观察到 queue.writeBuffer').toBeGreaterThan(0);
    expect(s.errors, '探针不得引入 GPU 校验错误或自身异常').toEqual([]);

    // 采样要真的回来：`mapAsync` 是异步的，给它时间走完几轮
    await page.waitForFunction(
      () => Object.values(window.__MC_GPU_TIMER__.passes).reduce((sum, p) => sum + p.count, 0) > 0,
      null,
      { timeout: 30_000 },
    );
    const after = await snapshot(page);
    if (after.supported === false) {
      // adapter 没开 timestamp-query：降级路径，上传统计仍须有效
      console.log(`[gpu-timer.spec] 降级：${after.reason}`);
      expect(after.uploadCalls).toBeGreaterThan(0);
      return;
    }
    expect(after.passSamples, '应采到 GPU pass 样本').toBeGreaterThan(0);
    expect(after.passNames.length, '应有不止一个 pass 名字').toBeGreaterThan(1);

    // 手动出一份报表并确认它进了 console（同时验证 report() 的返回值）
    const text = await page.evaluate(() => window.__MC_GPU_TIMER__.report());
    expect(text).toContain(LOG_PREFIX);
    expect(text).toContain('GPU pass');
    expect(text).toContain('上传 writeBuffer');
    await expect.poll(() => logs.length, { timeout: 15_000 }).toBeGreaterThan(0);
    console.log('\n' + text);
  });
});
