// tests/warmup.spec.mjs — 启动期渲染预热（v3.107，2026-12-24）
//
// 用户报告：游戏进行中第一次核爆 / 第一次切枪 / 第一次造矿车或炮塔都会卡一下，第二次就好
// （x86 上更明显）。根因：three 的 WebGPURenderer 首次真实渲染某条管线组合时走**同步**
// `device.createRenderPipeline()`，而本仓全部空闲特效池 / 实体池按 draw-call 铁律约定
// `visible=false` ⇒ 不进 render list ⇒ 直到第一次被使用才编译。
//
// 本 spec 钉的是**预热真的生效**（不是「预热跑了」）：
//   ① `warmupStats` 有值且 `hidden > 0`、`pipelines` 从预热前到预热后显著增长；
//   ② 预热后逐对象揭示 + 切全部武器 + 核爆都不再新建管线（`_pipelines.caches.size` 不增长）；
//   ③ 预热后场景恢复原状（隐藏对象仍隐藏、draw call 回基线）；
//   ④ `?warm=0` 跳过预热（对照），且不阻断启动。
//
// ⚠️ **管线计数口径**：只读 `renderer._pipelines.caches.size`（three 的私有字段，r185.1 实测）。
//   这不是玩法 API，属探针用 —— 同 `tests/compiled-*` 一类「读真实 GPU 状态」的既有口径。
import { test, expect } from 'playwright/test';

const URL = '/?vd=2&seed=12345';

/** 等世界可玩 + 调度安静 */
async function boot(page, query = '') {
  await page.goto(URL + query);
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const s = g.scheduler.stats();
    return s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0;
  }, null, { timeout: 90_000 });
}

test('预热：启动期已把隐藏池的管线编完，预热后首次揭示/切枪/核爆不再新建管线', async ({ page }) => {
  test.setTimeout(240_000);
  await boot(page);

  // ---- ① 预热已完成且有实际工作量 ----
  const stats = await page.evaluate(() => window.__MC_GAME__.warmupStats());
  expect(stats, 'warmupStats 必须有值（预热真的跑了）').not.toBeNull();
  expect(stats.error, `预热不得报错（实际 error=${stats.error}）`).toBeNull();
  expect(stats.hidden, '必须临时解除了隐藏对象（否则什么都编不到）').toBeGreaterThan(0);
  expect(stats.culled, '必须关闭了 frustumCulled（世界坐标特效会被剔除）').toBeGreaterThan(0);
  expect(stats.templates, '必须预加载了武器模型模板').toBeGreaterThanOrEqual(4);

  // ---- ② 管线基线：预热后已编入大量管线 ----
  const before = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return { pipelines: g.renderer._pipelines.caches.size };
  });
  expect(before.pipelines, '预热后管线缓存必须远多于首帧的一小撮（实测 ≥ 100）').toBeGreaterThan(100);

  // ---- ③ 预热后首次使用不再新建管线 ----
  // 逐对象揭示（隐藏池全都亮一次）+ 切全部武器 + 核爆，全程对比管线数
  const after = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const r = g.renderer;
    const p0 = r._pipelines.caches.size;

    // (a) 逐隐藏对象揭示并渲染一帧（真实渲染路径，含透明双面两趟）
    const restore = [];
    const visibleGrowth = [];
    const hiddenList = [];
    g.scene.traverse((o) => {
      if ((o.isMesh || o.isSprite || o.isLine || o.isPoints) && !o.visible) hiddenList.push(o);
    });
    for (const obj of hiddenList) {
      obj.visible = true;
      const pb = r._pipelines.caches.size;
      r.render(g.scene, g.camera);
      if (r._pipelines.caches.size > pb) visibleGrowth.push(obj.name || '(unnamed)');
      obj.visible = false;
      restore.push(obj);
    }

    // (b) 切全部武器
    const switchGrowth = [];
    for (const id of ['pistol', 'mag7', 'minigun', 'sword', 'pickaxe', 'mace', 'carbine', 'arm']) {
      const pb = r._pipelines.caches.size;
      await g.selectWeapon(id);
      r.render(g.scene, g.camera);
      if (r._pipelines.caches.size > pb) switchGrowth.push(id);
    }
    await g.selectWeapon('arm');

    // (c) 核爆（蘑菇云七层）
    const pbN = r._pipelines.caches.size;
    g.nukeFx.detonate([g.player.physics.pos.x + 30, 40, g.player.physics.pos.z], performance.now());
    r.render(g.scene, g.camera);
    const nukeGrew = r._pipelines.caches.size - pbN;
    for (const m of g.nukeFx.meshes) m.visible = false;

    const p1 = r._pipelines.caches.size;
    return {
      p0, p1, totalGrew: p1 - p0, visibleGrowth, switchGrowth, nukeGrew,
      revealed: restore.length,
    };
  });
  expect(after.revealed, '必须有隐藏对象被揭示过').toBeGreaterThan(0);
  expect(after.visibleGrowth, `首次揭示隐藏对象不得新建管线，实际：${after.visibleGrowth.join(', ')}`).toEqual([]);
  expect(after.switchGrowth, `切武器不得新建管线，实际：${after.switchGrowth.join(', ')}`).toEqual([]);
  expect(after.nukeGrew, '核爆首次触发不得新建管线').toBe(0);
  expect(after.totalGrew, '预热后全部首次使用路径的管线净增长必须为 0').toBe(0);

  // ---- ④ 预热后场景恢复原状：隐藏对象仍隐藏、draw call 回基线 ----
  const restored = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    g.setShadowsEnabled(false);         // 隔离阴影刷新，避免 draw call 尖峰干扰
    g.setReflectEnabled(false);
    await new Promise((res) => setTimeout(res, 400));
    // 等帧循环跑几帧让 _lastRenderInfo 更新
    await new Promise((res) => setTimeout(res, 300));
    let hidden = 0, visible = 0;
    g.scene.traverse((o) => {
      if (!(o.isMesh || o.isSprite || o.isLine || o.isPoints)) return;
      if (o.visible) visible++; else hidden++;
    });
    return { drawCalls: g.renderStats().drawCalls, hidden, visible, worldReady: g.worldReady };
  });
  expect(restored.worldReady).toBe(true);
  expect(restored.hidden, '隐藏池必须恢复成隐藏（预热不得留下常驻可见对象）').toBeGreaterThan(50);
  expect(restored.drawCalls, 'draw call 必须回基线（不得因预热残留而暴涨）').toBeLessThan(200);
});

test('预热：?warm=0 跳过预热且不阻断启动（对照）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page, '&warm=0');
  const r = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return {
      stats: g.warmupStats(),
      worldReady: g.worldReady,
      pipelines: g.renderer._pipelines.caches.size,
    };
  });
  expect(r.worldReady, '?warm=0 不得阻断启动').toBe(true);
  expect(r.stats, '?warm=0 时不得跑预热').toEqual({ skipped: true });
  // 对照：没有预热时管线缓存只有首帧用到的那一小撮
  expect(r.pipelines, '未预热时管线必须远少于预热后（否则判据无判别力）').toBeLessThan(100);
});
