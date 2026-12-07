// tests/corner-guard.spec.mjs — 石砖角楼（MineColonies cornerguard）真实 Worker GEN + 按钮验收
//
// 权威：docs/superpowers/specs/2026-12-07-corner-guard-port-design.md §7
//
// 验浏览器单测（test-corner-guard-*.js）验不到的事：
//   ① 真实 Worker 池 GEN 路径（不是本地 applyStructuresToColumn）真的写出了塔；
//   ② 从**真实按钮**进入（M7 教训：只测 Game API 会漏掉「面板根本没接线」）；
//   ③ 按钮在**恶地右侧**、第二排 6 个、**不折行不滚动**；
//   ④ 瞬移落点在**山顶平台**上（不是山脚），玩家站在地上（不悬空、不埋土）；
//   ⑤ 塔基到山顶之间**无空洞**（石墩真的补齐了 —— 用户 2026-12-07 的核心要求）；
//   ⑥ 7 个新方块真的在世界里（含 167 格倒置台阶 —— 静默变正置是本 Epic 最大的静默失效）。
import { test, expect } from 'playwright/test';

const READY = () => window.__MC_GAME__?.worldReady === true;

/** 等世界稳定：sections 连续两次采样不变 + 三条队列归零 */
const STABLE = () => {
  const g = window.__MC_GAME__;
  const s = g.scheduler.stats();
  const sections = g.renderStats().sections;
  const prev = window.__MC_STABLE_PREV__;
  window.__MC_STABLE_PREV__ = sections;
  return prev === sections && s.inflight === 0 && s.meshInflight === 0 && s.uploadQueue === 0;
};

/** 瞬移后必须等 sections **增长过**再等稳定（否则读到的是瞬移前的世界） */
const WAIT_GROWTH = () => {
  const g = window.__MC_GAME__;
  const s = g.renderStats().sections;
  if (window.__CG_BASE__ === undefined) { window.__CG_BASE__ = s; return false; }
  return s > window.__CG_BASE__ || (window.__CG_TRIES__ = (window.__CG_TRIES__ || 0) + 1) > 40;
};

const SEED = 12345;

test('石砖角楼：按钮位置 + 瞬移落点在山顶 + 塔与石墩真的在世界里', async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ---- ① 按钮位置（从真实面板进入，不测 Game API）----
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-corner-guard');
  await expect(btn, '☠️ 面板必须真的有「角楼」按钮（漏接线 = 静默不出现）').toBeVisible();
  await expect(btn).toHaveText('角楼');

  // ☠️ 判据照 hedge-maze.spec 的口径：同父容器 + 同一 offsetTop + **offsetLeft 更大**
  //   + DOM 顺序紧随其后（只钉 id 不够 —— 按钮可能在别的行）。
  const layout = await page.evaluate(() => {
    const cg = document.querySelector('#btn-teleport-corner-guard');
    const mesa = document.querySelector('#btn-teleport-desert-mesa');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...cg.parentElement.children];
    return {
      sameParent: cg.parentElement === mesa.parentElement,
      sameTop: cg.offsetTop === mesa.offsetTop,
      rightOfMesa: cg.offsetLeft > mesa.offsetLeft,
      immediatelyAfter: kids.indexOf(cg) === kids.indexOf(mesa) + 1,
      belowFirstRow: cg.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: cg.parentElement.children.length,
      rects: cg.getClientRects().length,
      mesaRects: mesa.getClientRects().length,
      modalScrollable: (() => {
        const el = document.querySelector('#settings-modal');
        return el.scrollHeight > el.clientHeight + 1;
      })(),
    };
  });
  expect(layout.sameParent, '角楼与恶地必须同父容器').toBe(true);
  expect(layout.sameTop, '角楼与恶地必须同一行').toBe(true);
  expect(layout.rightOfMesa, '☠️ 角楼必须在恶地**右侧**（offsetLeft 更大）').toBe(true);
  expect(layout.immediatelyAfter, '角楼必须紧跟恶地之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.firstRowCount, '第一排固定 9 个（第 10 个会折行）').toBe(9);
  // ⚠️ 2026-12-07 由 5 改为 6：石砖角楼紧跟「恶地」之后。
  //    这是「加按钮」的直接后果，不是阈值放宽 —— 但**折行 / 滚动两条断言一字未改**，
  //    它们才是布局是否被撑破的真判据。
  expect(layout.secondRowCount, '第二排 6 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 角楼').toBe(6);
  expect(layout.rects, '「角楼」文案单行不折行').toBe(1);
  expect(layout.mesaRects, '「恶地」文案仍单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  // ---- ② 瞬移落点 ----
  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到角楼', { timeout: 20_000 });
  await page.waitForFunction(WAIT_GROWTH, null, { timeout: 120_000, polling: 250 });
  await page.waitForFunction(STABLE, null, { timeout: 180_000, polling: 500 });

  const landing = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-mesa.js');
    const { nativeHeightOf } = await import('/src/gen/native-biome.js');
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const x = Math.floor(p.x), y = Math.floor(p.y), z = Math.floor(p.z);
    return {
      x, y, z,
      onGround: g.player.physics.onGround,
      belowId: g.world.getBlockId(x, y - 1, z),
      nat: nativeHeightOf(x, z, g.seed),
      top: M.mesaSurfaceY(M.computeDesertMesaAnchor(g.seed).cx,
        M.computeDesertMesaAnchor(g.seed).cz, g.seed, x, z),
    };
  });
  // ☠️ **落点必须在山顶**：山脚自然地表 y ≈ 0~7，山顶平台 y ≈ 37~42。
  //    判据 = 落点 y 远高于该列的**自然地表**（用 nativeHeightOf 读山脚基准）。
  expect(landing.y - landing.nat, '☠️ 落点必须在山顶平台上（比山脚自然地表高 ~36 格）')
    .toBeGreaterThan(30);
  expect(landing.belowId, '落点下方必须是实心方块（不能悬空）').not.toBe(0);

  // ---- ③ 塔与石墩真的在世界里（读真实体素，不目视）----
  //
  // ☠️ **必须传 geo**：`computeCornerGuardAnchor(seed)` 不传 geo 时 `floorY` 是 **null**
  //   （坐标与 baseY 分开缓存 —— 照妖巢/祭坛/迷宫的口径，apply 阶段才 await loadStructure）。
  //   拿 null 当 y 基准会从 y=0 开始扫 ⇒ 扫到的是**山体内部**（实测每层 256 格全实心），
  //   看起来像「塔不在世界里」而其实是探针口径错。
  //   这里与 apply 同口径：await loadStructure → cornerGuardGeometry → 传 geo。
  const tower = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-mesa.js');
    const CG = await import('/src/gen/structures/corner-guard.js');
    const T = await import('/src/gen/structures/corner-guard-terrain.js');
    const { loadStructure } = await import('/src/gen/structures/structure-json.js');
    const g = window.__MC_GAME__;
    const reg = g.registry;
    const data = await loadStructure('cornerGuard');
    const geo = T.cornerGuardGeometry(data);
    const a = CG.computeCornerGuardAnchor(g.seed, geo);
    if (!Number.isFinite(a.floorY)) return { cells: -1, gaps: -1, names: {}, anchor: a, err: 'floorY 非有限' };
    const names = new Map();
    let cells = 0, gaps = 0;
    for (let dx = -7; dx <= 8; dx++) {
      for (let dz = -7; dz <= 8; dz++) {
        const wx = a.wx + dx, wz = a.wz + dz;
        // 塔身 20 格
        for (let dy = 0; dy < 20; dy++) {
          const id = g.world.getBlockId(wx, a.floorY + dy, wz);
          if (!id) continue;
          cells++;
          const n = reg.nameOf(id);
          names.set(n, (names.get(n) || 0) + 1);
        }
        // ☠️ 塔基到山顶之间必须逐格实心（用户要求「露出就在下方补齐」）
        const top = M.mesaSurfaceY(a.mesa.cx, a.mesa.cz, g.seed, wx, wz);
        for (let y = top + 1; y < a.floorY; y++) {
          if (g.world.getBlockId(wx, y, wz) === 0) { gaps++; break; }
        }
      }
    }
    return {
      cells, gaps,
      names: Object.fromEntries(names),
      anchor: { wx: a.wx, wz: a.wz, floorY: a.floorY },
    };
  });

  expect(tower.err, '☠️ floorY 必须是有限数（传 geo 后 baseY 才算得出来）').toBeUndefined();
  expect(tower.cells, '☠️ 塔必须真的写出方块（0 格 = 漏接线）').toBeGreaterThan(1500);  // 1690 格
  // ☠️ **倒置台阶是本 Epic 最大的静默失效点**：167 格 half=top 若静默变正置，
  //    格数/bbox/指纹全不变，只有逐方块计数抓得住。
  expect(tower.names.stone_brick_step_updown, '☠️ 167 格倒置台阶必须真的在世界里').toBe(167);
  expect(tower.names.stone_brick_step, '8 格正置台阶').toBe(8);
  expect(tower.names.stone_bricks, '石砖塔身 + 占位地基层').toBe(1167);
  expect(tower.names.iron_bars, '铁栏杆雉堞').toBe(58);
  expect(tower.names.stone_brick_wall, '石砖墙').toBe(30);
  expect(tower.names.native_ladder, '梯子').toBe(27);
  expect(tower.names.native_torch, '火把 35 格（18 立地 + 17 贴墙）').toBe(35);
  expect(tower.names.dark_oak_leaves, '深色橡树叶').toBe(20);
  expect(tower.names.dark_oak_door, '深色橡木门').toBe(4);
  expect(tower.names.sea_lantern, '海晶灯').toBe(4);
  // ☠️ lantern 已按用户 2026-12-07 裁定删除（复用 hanging_lamp 几何时 UV 分区不跟新贴图走）

  // ---- ④ 恶地山顶的 4 棵矮桦树（用户 2026-12-07 追加）----
  const trees = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-mesa.js');
    const T = await import('/src/gen/structures/mesa-top-trees.js');
    const g = window.__MC_GAME__;
    const mesa = M.computeDesertMesaAnchor(g.seed);
    const pts = T.computeMesaTopTrees(g.seed, null);
    const out = [];
    for (const p of pts) {
      const top = M.mesaSurfaceY(mesa.cx, mesa.cz, g.seed, p.wx, p.wz);
      // ☠️ **扫整棵树 5×5×5，不只扫树干列**：
      //   `default` 型的树冠在 `y+2..y+4`，且**顶层（y+4）收窄 —— 树干正上方那格是空的**
      //   （实测：y+0..y+3 是 4 格树干，y+4 那一层 13 格全是叶但不含树干列）。
      //   只扫树干列会误判「树顶没叶」。
      let log = 0, leaf = 0, minY = Infinity, maxY = -Infinity;
      for (let dy = 0; dy <= 5; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const id = g.world.getBlockId(p.wx + dx, top + 1 + dy, p.wz + dz);
            if (!id) continue;
            const n = g.registry.nameOf(id);
            if (n === 'birch_log') log++;
            else if (n === 'giant_birch_leaves') leaf++;
            else continue;
            if (dy < minY) minY = dy;
            if (dy > maxY) maxY = dy;
          }
        }
      }
      out.push({ wx: p.wx, wz: p.wz, top, log, leaf, height: maxY - minY + 1 });
    }
    return out;
  });
  expect(trees.length, '☠️ 必须恰好 4 棵（用户 2026-12-07 追加：「渲染处四棵树吧，相互之间错开就可以」）').toBe(4);
  for (const t of trees) {
    // ☠️ 树干必须 4 格（`default` 型 `for (let i = 0; i < 4; i++)`）
    expect(t.log, `树 (${t.wx},${t.wz}) 树干必须 4 格`).toBe(4);
    // ☠️ 整棵树必须 5 格高（birchCrown 是 6~13 格会与塔抢视线）
    expect(t.height, `树 (${t.wx},${t.wz}) 树高必须 5 格`).toBe(5);
    // 实测单棵 47~60 片叶
    expect(t.leaf, `树 (${t.wx},${t.wz}) 叶量应在 47~60`).toBeGreaterThanOrEqual(47);
    expect(t.leaf, `树 (${t.wx},${t.wz}) 叶量应在 47~60`).toBeLessThanOrEqual(60);
    // ☠️ 树必须站在山顶上（y ≈ 37~42），不是山脚（0~7）
    expect(t.top, `树 (${t.wx},${t.wz}) 必须站在山顶平台`).toBeGreaterThan(30);
  }
  expect(tower.names.acacia_fence, '橡木栅栏（映 acacia_fence）').toBe(6);
  // ☠️ **石墩**：塔基到山顶之间不得有空洞（用户 2026-12-07 的核心要求）
  expect(tower.gaps, '☠️ 塔基到山顶之间必须逐格实心（露出部分由石墩补齐）').toBe(0);
});
