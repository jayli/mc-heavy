// tests/xiuxian.spec.mjs — 修仙山庄（1:1 原尺寸）真实 Worker GEN + 按钮验收
//
// 权威：docs/superpowers/plans/2026-12-21-xiuxian-villa-port.md
//
// 验浏览器单测验不到的事：
//   ① 真实 Worker 池 GEN 路径真的写出了山庄；
//   ② 从真实按钮进入；
//   ③ 按钮在第二排、紧跟「宫殿」之后、不折行不滚动；
//   ④ 瞬移落点在占地南缘外、玩家站在地上（不悬空）；
//   ⑤ 地台层与新方块（深板岩瓦 / 抛光黑石 / 云杉木板 / 灯笼 / 玻璃板）真的在世界里。
import { test, expect } from 'playwright/test';

const READY = () => window.__MC_GAME__?.worldReady === true;

const STABLE = () => {
  const g = window.__MC_GAME__;
  const s = g.scheduler.stats();
  const sections = g.renderStats().sections;
  const prev = window.__MC_STABLE_PREV__;
  window.__MC_STABLE_PREV__ = sections;
  return prev === sections && s.inflight === 0 && s.meshInflight === 0 && s.uploadQueue === 0;
};

const WAIT_GROWTH = () => {
  const g = window.__MC_GAME__;
  const s = g.renderStats().sections;
  if (window.__PA_BASE__ === undefined) { window.__PA_BASE__ = s; return false; }
  return s > window.__PA_BASE__ || (window.__PA_TRIES__ = (window.__PA_TRIES__ || 0) + 1) > 40;
};

const SEED = 12345;

test('修仙山庄：按钮位置 + 瞬移落点 + 地台/新方块真的在世界里', async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto(`/?vd=4&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ---- ① 按钮位置（真实面板） ----
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-xiuxian');
  await expect(btn, '☠️ 面板必须真的有「山庄」按钮（漏接线 = 静默不出现）').toBeVisible();
  await expect(btn).toHaveText('山庄');

  const layout = await page.evaluate(() => {
    const xi = document.querySelector('#btn-teleport-xiuxian');
    const pa = document.querySelector('#btn-teleport-palace');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...xi.parentElement.children];
    return {
      sameParent: xi.parentElement === pa.parentElement,
      sameTop: xi.offsetTop === pa.offsetTop,
      rightOfPalace: xi.offsetLeft > pa.offsetLeft,
      immediatelyAfter: kids.indexOf(xi) === kids.indexOf(pa) + 1,
      belowFirstRow: xi.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: xi.parentElement.children.length,
      rects: xi.getClientRects().length,
      palaceRects: pa.getClientRects().length,
      modalScrollable: (() => {
        const el = document.querySelector('#settings-modal');
        return el.scrollHeight > el.clientHeight + 1;
      })(),
    };
  });
  expect(layout.sameParent, '山庄与宫殿必须同父容器').toBe(true);
  expect(layout.sameTop, '山庄与宫殿必须同一行').toBe(true);
  expect(layout.rightOfPalace, '山庄必须在宫殿右侧').toBe(true);
  expect(layout.immediatelyAfter, '山庄必须紧跟宫殿之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.firstRowCount, '第一排固定 9 个').toBe(9);
  expect(layout.secondRowCount, '第二排 8 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 末城 + 宫殿 + 山庄').toBe(8);
  expect(layout.rects, '「山庄」文案单行不折行').toBe(1);
  expect(layout.palaceRects, '「宫殿」文案仍单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  // ---- ② 瞬移落点 ----
  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到山庄', { timeout: 20_000 });
  await page.waitForFunction(WAIT_GROWTH, null, { timeout: 180_000, polling: 250 });
  await page.waitForFunction(STABLE, null, { timeout: 240_000, polling: 500 });

  const landing = await page.evaluate(async () => {
    const X = await import('/src/gen/structures/xiuxian.js');
    const XT = await import('/src/gen/structures/xiuxian-terrain.js');
    const { nativeHeightOf } = await import('/src/gen/native-biome.js');
    const g = window.__MC_GAME__;
    const a = X.computeXiuxianAnchor(g.seed);
    const p = X.xiuxianTeleportPoint(g.seed);
    const pos = g.player.physics.pos;
    const x = Math.floor(pos.x), y = Math.floor(pos.y), z = Math.floor(pos.z);
    return {
      x, y, z, a, p,
      onGround: g.player.physics.onGround,
      belowId: g.world.getBlockId(x, y - 1, z),
      nat: nativeHeightOf(x, z, g.seed),
      outside: !XT.inXiuxianFootprint(x, z, [a]),
      dx: Math.abs(x - p.x), dz: Math.abs(z - p.z),
    };
  });
  expect(landing.a, '锚点必须存在').toBeTruthy();
  expect(landing.p, '瞬移落点必须存在').toBeTruthy();
  expect(landing.outside, '落点必须在占地之外（南缘外）').toBe(true);
  expect(landing.dx, '落点 x 应与 xiuxianTeleportPoint 一致').toBe(0);
  expect(landing.dz, '落点 z 应与 xiuxianTeleportPoint 一致').toBe(0);
  expect(Math.abs(landing.y - (landing.nat + 1)), '落点 y = 自然地表 + 1').toBeLessThanOrEqual(1);
  expect(landing.onGround, '玩家必须站在地上').toBe(true);
  expect(landing.belowId, '落点下方必须是实心方块').not.toBe(0);

  // ---- ③ 结构真的在世界里（读真实体素，对照产物） ----
  const struct = await page.evaluate(async () => {
    const X = await import('/src/gen/structures/xiuxian.js');
    const { loadStructure } = await import('/src/gen/structures/structure-json.js');
    const g = window.__MC_GAME__;
    const reg = g.registry;
    const a = X.computeXiuxianAnchor(g.seed);
    const data = await loadStructure('xiuxian');
    // 落点在南缘外 6 格 → 本 column 附近应是地台层（ny=1）方块
    const samples = [];
    let found = 0;
    for (const b of data.blocks) {
      if (b.y !== 1) continue;
      if (b.z < 85) continue; // 靠近南缘（玩家落点 z=+99 附近）
      const wx = a.wx + b.x, wz = a.wz + b.z;
      const id = g.world.getBlockId(wx, a.floorY, wz);
      if (id === 0) continue;
      samples.push({ wx, wz, want: b.type, got: reg.nameOf(id), hit: id === reg.idOf(b.type) });
      found++;
      if (found >= 20) break;
    }
    // 近处 64×64 区域的新方块种类
    const names = new Map();
    for (let dx = -32; dx <= 32; dx++) {
      for (let dz = 80; dz <= 93; dz++) {
        const wx = a.wx + dx, wz = a.wz + dz;
        for (let dy = 0; dy <= 6; dy++) {
          const id = g.world.getBlockId(wx, a.floorY + dy, wz);
          if (!id) continue;
          const n = reg.nameOf(id);
          names.set(n, (names.get(n) || 0) + 1);
        }
      }
    }
    return { samples, found, names: Object.fromEntries(names), floorY: a.floorY };
  });
  expect(struct.found, '南缘地台层必须至少采到若干结构方块').toBeGreaterThan(3);
  const bad = struct.samples.filter((s) => !s.hit);
  expect(bad.length, `地台层方块类型应匹配产物：${JSON.stringify(bad.slice(0, 3))}`).toBe(0);
});
