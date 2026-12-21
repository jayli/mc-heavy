// tests/end-city.spec.mjs — 末地城（End City）真实 Worker GEN + 按钮验收
//
// 权威：docs/superpowers/specs/2026-12-16-end-city-port-design.md
//
// 用户 2026-12-16 裁定：
//   · 按主世界新地标接入（城北第二块沙漠带，相对平坦）；
//   · 角楼与恶地重叠 ⇒ 只保留恶地，把角楼按钮换成「末城」；
//   · 龙头丢弃；缺的方块贴图从 ~/jaylli/mc/minecraft-assets-1 取。
//
// 验浏览器单测验不到的事：
//   ① 真实 Worker 池 GEN 路径真的写出了末地城；
//   ② 从**真实按钮**进入；
//   ③ 按钮在第二排、紧跟「恶地」之后、不折行不滚动；角楼按钮已消失；
//   ④ 瞬移落点在占地南缘外、玩家站在地上（不悬空）；
//   ⑤ 平台层与新方块（紫珀/玻璃板/倒置台阶）真的在世界里。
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
  if (window.__EC_BASE__ === undefined) { window.__EC_BASE__ = s; return false; }
  return s > window.__EC_BASE__ || (window.__EC_TRIES__ = (window.__EC_TRIES__ || 0) + 1) > 40;
};

const SEED = 12345;

test('末地城：按钮位置 + 瞬移落点 + 平台/新方块真的在世界里', async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ---- ① 按钮位置（真实面板） ----
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-end-city');
  await expect(btn, '☠️ 面板必须真的有「末城」按钮（漏接线 = 静默不出现）').toBeVisible();
  await expect(btn).toHaveText('末城');
  await expect(page.locator('#btn-teleport-corner-guard'), '☠️ 角楼按钮必须已移除（用户裁定只保留恶地）').toHaveCount(0);

  const layout = await page.evaluate(() => {
    const ec = document.querySelector('#btn-teleport-end-city');
    const mesa = document.querySelector('#btn-teleport-desert-mesa');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...ec.parentElement.children];
    return {
      sameParent: ec.parentElement === mesa.parentElement,
      sameTop: ec.offsetTop === mesa.offsetTop,
      rightOfMesa: ec.offsetLeft > mesa.offsetLeft,
      immediatelyAfter: kids.indexOf(ec) === kids.indexOf(mesa) + 1,
      belowFirstRow: ec.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: ec.parentElement.children.length,
      rects: ec.getClientRects().length,
      mesaRects: mesa.getClientRects().length,
      modalScrollable: (() => {
        const el = document.querySelector('#settings-modal');
        return el.scrollHeight > el.clientHeight + 1;
      })(),
    };
  });
  expect(layout.sameParent, '末城与恶地必须同父容器').toBe(true);
  expect(layout.sameTop, '末城与恶地必须同一行').toBe(true);
  expect(layout.rightOfMesa, '末城必须在恶地右侧（接替原角楼位置）').toBe(true);
  expect(layout.immediatelyAfter, '末城必须紧跟恶地之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.firstRowCount, '第一排固定 9 个').toBe(9);
  expect(layout.secondRowCount, '第二排 8 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 末城 + 宫殿 + 山庄').toBe(8);
  expect(layout.rects, '「末城」文案单行不折行').toBe(1);
  expect(layout.mesaRects, '「恶地」文案仍单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  // ---- ② 瞬移落点 ----
  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到末城', { timeout: 20_000 });
  await page.waitForFunction(WAIT_GROWTH, null, { timeout: 120_000, polling: 250 });
  await page.waitForFunction(STABLE, null, { timeout: 180_000, polling: 500 });

  const landing = await page.evaluate(async () => {
    const E = await import('/src/gen/structures/end-city.js');
    const T = await import('/src/gen/structures/end-city-terrain.js');
    const { nativeHeightOf } = await import('/src/gen/native-biome.js');
    const g = window.__MC_GAME__;
    const a = E.computeEndCityAnchor(g.seed);
    const p = E.endCityTeleportPoint(g.seed);
    const pos = g.player.physics.pos;
    const x = Math.floor(pos.x), y = Math.floor(pos.y), z = Math.floor(pos.z);
    return {
      x, y, z, a, p,
      onGround: g.player.physics.onGround,
      belowId: g.world.getBlockId(x, y - 1, z),
      nat: nativeHeightOf(x, z, g.seed),
      outside: !T.inEndCityFootprint(x, z, [a]),
      dx: Math.abs(x - p.x), dz: Math.abs(z - p.z),
    };
  });
  expect(landing.a, '锚点必须存在').toBeTruthy();
  expect(landing.p, '瞬移落点必须存在').toBeTruthy();
  expect(landing.outside, '落点必须在占地之外（南缘外）').toBe(true);
  expect(landing.dx, '落点 x 应与 endCityTeleportPoint 一致').toBe(0);
  expect(landing.dz, '落点 z 应与 endCityTeleportPoint 一致').toBe(0);
  expect(Math.abs(landing.y - (landing.nat + 1)), '落点 y = 自然地表 + 1').toBeLessThanOrEqual(1);
  expect(landing.onGround, '玩家必须站在地上').toBe(true);
  expect(landing.belowId, '落点下方必须是实心方块').not.toBe(0);

  // ---- ③ 结构真的在世界里（读真实体素） ----
  const struct = await page.evaluate(async () => {
    const E = await import('/src/gen/structures/end-city.js');
    const { loadStructure } = await import('/src/gen/structures/structure-json.js');
    const g = window.__MC_GAME__;
    const reg = g.registry;
    const a = E.computeEndCityAnchor(g.seed);
    const data = await loadStructure('endCity');
    // 在产物里找几个靠近落点（南缘）的平台层方块，避免未加载的远处 column
    const samples = [];
    let found = 0;
    for (const b of data.blocks) {
      if (b.y !== 14) continue; // FLOOR_ROW
      if (b.z < 35 || b.z > 43) continue; // 靠近南缘，玩家刚瞬移到 z=+49
      const wx = a.wx + b.x, wz = a.wz + b.z;
      const id = g.world.getBlockId(wx, a.floorY, wz);
      if (id === 0) continue;
      samples.push({ wx, wz, want: b.type, got: reg.nameOf(id), hit: id === reg.idOf(b.type) });
      found++;
      if (found >= 20) break;
    }
    // 统计一个近处 32×32 区域内的新方块种类（紫珀 / 玻璃板 / 倒置台阶等）
    const names = new Map();
    for (let dx = -32; dx <= 32; dx++) {
      for (let dz = 20; dz <= 43; dz++) {
        const wx = a.wx + dx, wz = a.wz + dz;
        for (let dy = 0; dy <= 8; dy++) {
          const id = g.world.getBlockId(wx, a.floorY + dy, wz);
          if (!id) continue;
          const n = reg.nameOf(id);
          names.set(n, (names.get(n) || 0) + 1);
        }
      }
    }
    return { samples, found, names: Object.fromEntries(names), floorY: a.floorY };
  });
  expect(struct.found, '南缘平台层必须至少采到若干结构方块（可能区块未加载）').toBeGreaterThan(3);
  const bad = struct.samples.filter((s) => !s.hit);
  expect(bad.length, `平台层方块类型应匹配产物：${JSON.stringify(bad.slice(0, 3))}`).toBe(0);
  const anyNew = ['purpur_block', 'purpur_pillar', 'purpur_step_updown', 'purpur_slab', 'end_stone']
    .filter((n) => (struct.names[n] || 0) > 0);
  expect(anyNew.length, `近处应看到末地城方块（实测种类：${Object.keys(struct.names).join(',')}）`).toBeGreaterThan(0);
});
