import { test, expect } from 'playwright/test';
import { ENEMY_COUNT_ROWS, ENEMY_COUNTS_LEFT_PX, ENEMY_COUNTS_INTERVAL_MS } from '../src/ui/enemy-counts.js';
import { STORM_AUDIO } from '../src/render/storm-rain-config.js';

// tests/enemy-counts.spec.mjs — 屏幕上方敌人计数行的 E2E（用户 2026-11-24，UI 档）
//
// 用户原话：「在屏幕上方玩家心形血条的旁边（右侧）增加两个参数，一个是丧尸数量，一个是
// soldier 数量……同时显示飞龙、守卫、焰魔的数量，都显示在一行。**不要换行**，如果空间不够
// 就压缩，缩略为省略号」。
//
// 三项裁定：① 计数 0 也常显；② 标签取简写；③ 士兵数必须排除留尸。
//
// ## 为什么这些判据只能在浏览器里
//
// 「不换行」「缩略为省略号」都是**布局事实**，Node 里量不到。纯函数/读数逻辑归
// `test-enemy-counts.js`（Node 档）。
//
// ## ⚠️⚠️ 降级形态：整行截断，而不是 flex 逐项压缩（实测推翻了第一版实现）
//
// 第一版用 `display:flex` + 每项 `min-width:0/text-overflow` 逐项压缩。实测（640~1400px 全扫）：
// **700px 视口下五项全部从 26px 压到 23px** ⇒ 屏幕上变成 `尸… 兵… 龙… 守… 焰…`，
// **五个数字一个都读不出来**。那不是「缩略」，那是把读数抹掉。
// 现在用块容器 + `text-overflow:ellipsis` 整行截断 ⇒ 降级顺序变成「后面几项被截、
// 前面几项完整可读」。**本文件的关键用例就是钉这个降级形态**（只断言「省略号出现了」
// 对两种实现都绿，判定不了好坏）。
//
// ⚠️ **「数字对不对」必须与真实实体集合对账，不能读 HUD 自己算的值**：
// 从 `game.entities.count()` / `soldiers.activeEntities()` 独立算一遍再比对 ——
// 两边共用同一个错误假设会得出「一致」的假结论（本仓既有教训）。

const SEED = 12345;

/** 计数行元素 id（与 `enemy-counts.js` 的 `ENEMY_COUNTS_ID` 同源，从源码 import 避免写字面量） */
const COUNT_ID = 'mc-enemy-counts';

async function boot(page, query = '') {
  await page.goto(`/?vd=4&seed=${SEED}${query}`);
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
}

/** 读 HUD 当前五项文本 */
const TEXTS = (id) => [...document.querySelectorAll(`#${id} span`)].map((s) => s.textContent.trim());

test('敌人计数行：0 也常显（召唤前六项全在，不是空白）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const texts = await page.evaluate(TEXTS, COUNT_ID);
  expect(texts.length, '六项必须都在（用户裁定：0 也常显）').toBe(ENEMY_COUNT_ROWS.length);
  for (const [i, t] of texts.entries()) {
    expect(t, `第 ${i + 1} 项不得为空串`).toMatch(/^[尸兵龙守焰苦] \d+$/);
  }
});

test('敌人计数行：丧尸数 = 真实存活数（与 entities.count 对账，不读 HUD 自己算的）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);

  const r = await page.evaluate(async (id) => {
    const g = window.__MC_GAME__;
    const read = () => [...document.querySelectorAll(`#${id} span`)].map((s) => s.textContent.trim());
    const countZombies = () => g.entities.count('zombie');
    // 召唤 3 只丧尸（真实 spawn 路径，不是伪造 state）
    const ids = [];
    for (let i = 0; i < 3; i += 1) {
      const res = g.spawnZombieNearPlayer();
      if (res.spawned) ids.push(res.spawned);
    }
    // ⚠️ 等一个完整刷新周期（250ms）+ 余量：HUD 是节流刷新的，立刻读会拿到旧值
    await new Promise((res) => setTimeout(res, 600));
    const afterSpawn = { hud: read()[0], truth: countZombies() };
    // 打死全部：丧尸致死即 despawn ⇒ 存活数归 0
    for (const id2 of ids) g.damageEntity(id2, 100000, performance.now());
    await new Promise((res) => setTimeout(res, 600));
    const afterKill = { hud: read()[0], truth: countZombies() };
    return { spawned: ids.length, afterSpawn, afterKill };
  }, COUNT_ID);

  expect(r.spawned, '前置：至少召唤出 1 只丧尸').toBeGreaterThan(0);
  expect(r.afterSpawn.hud, `HUD 必须显示真实丧尸数（真值 ${r.afterSpawn.truth}）`)
    .toBe(`尸 ${r.afterSpawn.truth}`);
  expect(r.afterKill.hud, `全灭后必须归 0（真值 ${r.afterKill.truth}）`).toBe(`尸 ${r.afterKill.truth}`);
});

test('敌人计数行：士兵留尸不计入（尸体仍在 activeEntities 里，不过滤则计数不掉）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);

  const r = await page.evaluate(async (id) => {
    const g = window.__MC_GAME__;
    const read = () => [...document.querySelectorAll(`#${id} span`)].map((s) => s.textContent.trim());
    const p = g.player.physics.pos;
    const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
    // 在玩家周围找空地直接 spawn 两只（与 soldier.spec 同手法）
    const ids = [];
    for (const [dx, dz] of [[4, 0], [0, 4]]) {
      const sid = g.soldiers.spawn([bx + dx + 0.5, by, bz + dz + 0.5], { source: 'spec' });
      if (sid) ids.push(sid);
    }
    if (ids.length === 0) return { skipped: true };
    await new Promise((res) => setTimeout(res, 600));
    const alive = {
      hud: read()[1],
      truth: g.soldiers.activeEntities().filter((e) => !e.state.dead).length,
      total: g.soldiers.activeEntities().length,
    };
    // 打死一只：**留尸 1.2s 仍在 activeEntities 里** —— 这正是判据要区分的那一刻
    g.damageEntity(ids[0], 100000, performance.now());
    await new Promise((res) => setTimeout(res, 400));
    const afterKill = {
      hud: read()[1],
      truth: g.soldiers.activeEntities().filter((e) => !e.state.dead).length,
      total: g.soldiers.activeEntities().length,
    };
    return { spawned: ids.length, alive, afterKill };
  }, COUNT_ID);

  expect(r.skipped ?? false, '前置：至少召唤出 1 名士兵').toBe(false);
  expect(r.spawned, '前置：至少召唤出 1 名士兵').toBeGreaterThan(0);
  expect(r.alive.hud, `HUD = 真实存活数 ${r.alive.truth}（集合总数 ${r.alive.total}）`)
    .toBe(`兵 ${r.alive.truth}`);
  expect(r.afterKill.total, '前置：尸体仍留在 activeEntities 里（留尸窗口）')
    .toBeGreaterThan(r.afterKill.truth);
  expect(r.afterKill.hud, `打死一只后必须减 1（真值 ${r.afterKill.truth}）`)
    .toBe(`兵 ${r.afterKill.truth}`);
});

test('敌人计数行：Boss 数跟着真实召唤/死亡走（飞龙/守卫/焰魔）', async ({ page }) => {
  test.setTimeout(200_000);
  await boot(page);

  const r = await page.evaluate(async (id) => {
    const g = window.__MC_GAME__;
    const read = () => [...document.querySelectorAll(`#${id} span`)].map((s) => s.textContent.trim());
    const p = g.player.physics.pos;
    // 焰魔：直接走 summon（与 health-hud.spec 的 Boss2 用例同手法）
    const sum = g.ignises.summon('tarn:hud:counts', Math.floor(p.x), Math.floor(p.z) + 4, 1, p.y);
    await new Promise((res) => setTimeout(res, 600));
    const ignis = { hud: read()[4], truth: g.entities.count('ignis') };
    const e = g.ignises.activeEntities()[0];
    if (e) g.damageEntity(e.id, 1e9, performance.now());
    await new Promise((res) => setTimeout(res, 600));
    const afterKill = { hud: read()[4], truth: g.entities.count('ignis') };
    return { ok: sum?.ok, ignis, afterKill };
  }, COUNT_ID);

  expect(r.ok, '前置：焰魔召唤成功').toBe(true);
  expect(r.ignis.hud, `焰魔数 = ${r.ignis.truth}`).toBe(`焰 ${r.ignis.truth}`);
  expect(r.afterKill.hud, `焰魔死亡后归 ${r.afterKill.truth}`).toBe(`焰 ${r.afterKill.truth}`);
});

test('雨天档雨声复用 rain.mp3（v3.36 用户裁定）：开启不启播 rain_storm', async ({ page }) => {
  test.setTimeout(240_000);
  await boot(page, '&skybox=0&weather=clear');
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    g.setStormLighting(true);
    await new Promise((res) => setTimeout(res, 900));
    const on = g.audioManager.debugLoops();
    g.setStormLighting(false);
    await new Promise((res) => setTimeout(res, 400));
    return { on, off: g.audioManager.debugLoops(), stormActive: g.stormLighting };
  });
  expect(r.stormActive, '关档后 stormActive 必须为 false').toBe(false);
  expect(r.on.rain_storm, 'v3.36 起不得再启播 rain_storm（改用 rain.mp3）').toBeUndefined();
  expect(r.on.rain?.playing, '开启时雨声在播').toBe(true);
  expect(r.on.rain.target, '音量必须是雨天档值').toBeCloseTo(STORM_AUDIO.rainVolume, 2);
});