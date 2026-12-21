// tests/palace.spec.mjs — 宫殿（Palace）真实 Worker GEN + 按钮验收
//
// 权威：docs/superpowers/specs/2026-12-16-palace-port-design.md
//
// 用户 2026-12-16 裁定：
//   · 引入 `宫殿.schem`，放在 City 北方第一个沙漠地带（迷宫也在这里），与金字塔/迷宫等错开；
//   · 缺的方块贴图从 ~/jaylli/mc/minecraft-assets-1 取；
//   · 方案 2：主体材质 + 常见装饰真烘，冷门机关丢弃/映射。
//
// 验浏览器单测验不到的事：
//   ① 真实 Worker 池 GEN 路径真的写出了宫殿；
//   ② 从**真实按钮**进入；
//   ③ 按钮在第二排、紧跟「末城」之后、不折行不滚动；
//   ④ 瞬移落点在占地南缘外、玩家站在地上（不悬空）；
//   ⑤ 地台层与新方块（平滑石英/白混凝土/灯笼/活板门）真的在世界里。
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

test('宫殿：按钮位置 + 瞬移落点 + 地台/新方块真的在世界里', async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ---- ① 按钮位置（真实面板） ----
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-palace');
  await expect(btn, '☠️ 面板必须真的有「宫殿」按钮（漏接线 = 静默不出现）').toBeVisible();
  await expect(btn).toHaveText('宫殿');

  const layout = await page.evaluate(() => {
    const pa = document.querySelector('#btn-teleport-palace');
    const ec = document.querySelector('#btn-teleport-end-city');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...pa.parentElement.children];
    return {
      sameParent: pa.parentElement === ec.parentElement,
      sameTop: pa.offsetTop === ec.offsetTop,
      rightOfEndCity: pa.offsetLeft > ec.offsetLeft,
      immediatelyAfter: kids.indexOf(pa) === kids.indexOf(ec) + 1,
      belowFirstRow: pa.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: pa.parentElement.children.length,
      rects: pa.getClientRects().length,
      endCityRects: ec.getClientRects().length,
      modalScrollable: (() => {
        const el = document.querySelector('#settings-modal');
        return el.scrollHeight > el.clientHeight + 1;
      })(),
    };
  });
  expect(layout.sameParent, '宫殿与末城必须同父容器').toBe(true);
  expect(layout.sameTop, '宫殿与末城必须同一行').toBe(true);
  expect(layout.rightOfEndCity, '宫殿必须在末城右侧').toBe(true);
  expect(layout.immediatelyAfter, '宫殿必须紧跟末城之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.firstRowCount, '第一排固定 9 个').toBe(9);
  expect(layout.secondRowCount, '第二排 8 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 末城 + 宫殿 + 山庄').toBe(8);
  expect(layout.rects, '「宫殿」文案单行不折行').toBe(1);
  expect(layout.endCityRects, '「末城」文案仍单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  // ---- ② 瞬移落点 ----
  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到宫殿', { timeout: 20_000 });
  await page.waitForFunction(WAIT_GROWTH, null, { timeout: 120_000, polling: 250 });
  await page.waitForFunction(STABLE, null, { timeout: 180_000, polling: 500 });

  const landing = await page.evaluate(async () => {
    const P = await import('/src/gen/structures/palace.js');
    const T = await import('/src/gen/structures/palace-terrain.js');
    const { nativeHeightOf } = await import('/src/gen/native-biome.js');
    const g = window.__MC_GAME__;
    const a = P.computePalaceAnchor(g.seed);
    const p = P.palaceTeleportPoint(g.seed);
    const pos = g.player.physics.pos;
    const x = Math.floor(pos.x), y = Math.floor(pos.y), z = Math.floor(pos.z);
    return {
      x, y, z, a, p,
      onGround: g.player.physics.onGround,
      belowId: g.world.getBlockId(x, y - 1, z),
      nat: nativeHeightOf(x, z, g.seed),
      outside: !T.inPalaceFootprint(x, z, [a]),
      dx: Math.abs(x - p.x), dz: Math.abs(z - p.z),
    };
  });
  expect(landing.a, '锚点必须存在').toBeTruthy();
  expect(landing.p, '瞬移落点必须存在').toBeTruthy();
  expect(landing.outside, '落点必须在占地之外（南缘外）').toBe(true);
  expect(landing.dx, '落点 x 应与 palaceTeleportPoint 一致').toBe(0);
  expect(landing.dz, '落点 z 应与 palaceTeleportPoint 一致').toBe(0);
  expect(Math.abs(landing.y - (landing.nat + 1)), '落点 y = 自然地表 + 1').toBeLessThanOrEqual(1);
  expect(landing.onGround, '玩家必须站在地上').toBe(true);
  expect(landing.belowId, '落点下方必须是实心方块').not.toBe(0);

  // ---- ③ 结构真的在世界里（读真实体素） ----
  const struct = await page.evaluate(async () => {
    const P = await import('/src/gen/structures/palace.js');
    const { loadStructure } = await import('/src/gen/structures/structure-json.js');
    const g = window.__MC_GAME__;
    const reg = g.registry;
    const a = P.computePalaceAnchor(g.seed);
    const data = await loadStructure('palace');
    // 在产物里找几个靠近落点（南缘）的地台层方块，避免未加载的远处 column
    const samples = [];
    let found = 0;
    for (const b of data.blocks) {
      if (b.y !== 1) continue; // FLOOR_ROW
      if (b.z < 30 || b.z > 35) continue; // 靠近南缘，玩家刚瞬移到 z=+41
      const wx = a.wx + b.x, wz = a.wz + b.z;
      const id = g.world.getBlockId(wx, a.floorY, wz);
      if (id === 0) continue;
      samples.push({ wx, wz, want: b.type, got: reg.nameOf(id), hit: id === reg.idOf(b.type) });
      found++;
      if (found >= 20) break;
    }
    // 统计一个近处 32×32 区域内的新方块种类（平滑石英/白混凝土/灯笼/活板门等）
    const names = new Map();
    for (let dx = -32; dx <= 32; dx++) {
      for (let dz = 20; dz <= 35; dz++) {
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
  expect(struct.found, '南缘地台层必须至少采到若干结构方块（可能区块未加载）').toBeGreaterThan(3);
  const bad = struct.samples.filter((s) => !s.hit);
  expect(bad.length, `地台层方块类型应匹配产物：${JSON.stringify(bad.slice(0, 3))}`).toBe(0);
  const anyNew = ['smooth_quartz', 'white_concrete', 'brick_wall', 'smooth_quartz_slab', 'brown_carpet']
    .filter((n) => (struct.names[n] || 0) > 0);
  expect(anyNew.length, `近处应看到宫殿方块（实测种类：${Object.keys(struct.names).join(',')}）`).toBeGreaterThan(0);
});
