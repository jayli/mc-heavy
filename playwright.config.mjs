import { defineConfig } from 'playwright/test';

/**
 * 端口（默认 8081，与历史行为逐位相同）。
 *
 * ⚠️ **为什么可配**：`reuseExistingServer: true` + 固定 8081 在 worktree 里会
 *    **静默连到主仓或别的 worktree 的服务**（AGENTS.md 已记：形态是「该结构的用例数 0」
 *    而零报错）。用 `MC_PORT=8082` 同时切 baseURL 与 webServer.port，两侧必须同源。
 */
const PORT = Number(process.env.MC_PORT) || 8081;

export default defineConfig({
  testDir: './tests',
  // ⚠️ **`tmp-*` 探针不进正式门**（v3.15）。`.gitignore` 只忽略**入库**，不影响 playwright
  // 收集 ⇒ 实测 `tests/tmp-*.spec.mjs` 一度有 7 个且**全部 `goto('/src/tests/index.html')`**，
  // 其中一个窗口 420s ⇒ `npm test` 里藏着 7 次额外的整页重跑（每次 150s+）。
  // 文件**一个不删**（用户裁定本轮不清 tmp）。
  // ⚠️ **必须留显式单跑的逗口**：实测 `testIgnore: 'tmp-*'` 会让
  // `npx playwright test tests/tmp-x.spec.mjs` 也变成 0 tests（位置参数**不**优先于它）
  // ⇒ 探针彻底跑不了，与「文件不动、仍可单跑」的承诺相背。
  // 故用环境变量开门：`MC_ALLOW_TMP=1 npx playwright test tests/tmp-x.spec.mjs`。
  testIgnore: process.env.MC_ALLOW_TMP ? undefined : 'tmp-*',
  // ⚠️ **全局超时必须 ≥ 最长的那个 spec 自身的 `setTimeout` / `waitForFunction` 超时**。
  // v2.7 把 `harness.spec` 的等待窗口从 30s 提到 **90s**（因浏览器内全量单测实测已 43.9s），
  // 却漏了同步这里 → 全局 60s **先触发**，spec 内的 90s 永远没机会生效，
  // 而报错文案是「Test timeout of 60000ms exceeded」，看起来像用例真的卡住。
  // 2026-11-03 实测（v2.23 后 1150 例）：整页稳定 **63.6 / 63.7s** ⇒ 60s 必然红。
  // 2026-11-09（v2.85 大竞技场后 1836 例）：整页实测 **75.9s** ⇒ harness 窗口重标到 150s，
  // 全局值同步提到 **200s**（必须 ≥ 150s，否则全局先触发、报错像用例卡死）。
  // 取 200s：容得下 75.9s × ~2.6 的负载波动，又不至于让真卡死的用例长跑。
  // （需要更长的 spec 各自 `test.setTimeout(...)`，那不受本值限制。）
  // 2026-12-02（145 文件）：Node 侧执行实测 ~401s ⇒ unit-fast 窗口重标到 600s，
  // 全局值同步提到 **660s**。☠️ 上面那句「各自 setTimeout 不受本值限制」实测不成立：
  // 当时 spec 内写 200s、全局也 200s，报错文案是「Test timeout of 200000ms exceeded」
  // ⇒ 全局确实会先触发。改长窗口必须两处同步（用户 2026-12-02 授权）。
  timeout: 660_000,
  // 串行执行：worker-gen 的 GEN p95<8ms 是计时型冻结断言，
  // 并行 spec 会争抢 CPU 导致 flaky（实测隔离 4ms / 并行偶发 >8ms）。
  // suite 很小（6 spec ~4s），串行化消除整类计时抖动。
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: 'chromium',
    headless: true,
    // channel: 'chromium' 是必需项：默认的 headless shell 在零 flag 下拿不到 WebGPU
    // adapter，而完整 Chromium 新无头模式在本机（macOS ARM）零 flag 走 Metal。
    channel: 'chromium',
    launchOptions: {
      // 实测矩阵（macOS ARM + Chromium 151 + playwright 1.62.1，2026-08-19）：
      //   headless shell + 零 flag            → no-adapter
      //   headless shell + SwiftShader 组合   → vendor=google, arch=swiftshader
      //   channel:'chromium' + 零 flag        → vendor=apple, arch=metal-3（本机默认走这条）
      //   channel:'chromium' + SwiftShader 组 → vendor=google, arch=swiftshader（Linux CI）
      // 本地用真 GPU 性能数字才有代表性；Linux CI 无 Metal，用 SwiftShader 组合。
      // `--enable-features=Vulkan` 在 macOS 上无作用，已删除。
      args: process.env.CI
        ? ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-dawn-features=allow_unsafe_apis']
        : [],
    },
  },
  webServer: {
    command: 'npm start',
    port: PORT,
    reuseExistingServer: true,
    timeout: 30_000,
    env: { MC_PORT: String(PORT) },
  },
});
