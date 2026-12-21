import { test, expect } from 'playwright/test';

// Wilden Den（Ars Nouveau，2026-12-02）Tier 1 真实 Worker GEN + 真实按钮 + 落点验收。
//
// 权威：docs/superpowers/specs/2026-12-02-wilden-den-port-design.md
//       docs/superpowers/plans/2026-12-02-wilden-den-port.md Task 8
//
// 验浏览器单测（test-wilden-den-*.js）验不到的事：
//   ① 真实 Worker 池 GEN 路径（不是本地 applyStructuresToColumn）真的写出了塔；
//   ② 锚点经 Worker 'layout' RPC 往返后仍在，且落点是**城南森林斑块中心**；
//   ③ 从**真实按钮**进入（M7 教训：只测 Game API 会漏掉「面板根本没接线」）；
//   ④ 瞬移后玩家**站在地上**（不悬空、不埋土）—— 反目标 A4。
//
// ⚠️ 不做像素判据：本结构主材 mud/dirt/coarse_dirt 三者都是低饱和褐土，
//    像素色相判别力弱（同「观感判据屏幕像素往往零判别力」的既有教训）
//    ⇒ 改钉**真实世界方块**与**玩家脚下方块**，判别力更强且无噪声底问题。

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

const SEED = 1;

/**
 * 把玩家移到指定位置并等周边 column 加载。
 *
 * ☠️ **vd 只加载玩家周围**：seed 1 的锚点距出生点 **544 格**（实测），
 *    直接从出生点读世界会得到 tower=0（塔根本未加载）。
 *    同丛林要塞 spec 的 gotoAndView 手法。
 * ⚠️ 等的是**玩家所在** column 邻域（±3），不是锚点邻域。
 */
async function gotoAndLoad(page, pos) {
  const pin = (p) => {
    const g = window.__MC_GAME__;
    g.player.physics.pos.x = p.x;
    g.player.physics.pos.y = p.y;
    g.player.physics.pos.z = p.z;
    g.player.physics.vel.x = g.player.physics.vel.y = g.player.physics.vel.z = 0;
  };
  await page.evaluate(pin, pos);
  await page.waitForFunction((p) => {
    const g = window.__MC_GAME__;
    const ccx = Math.floor(p.x / 16), ccz = Math.floor(p.z / 16);
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        if (!g.world.hasColumn(ccx + dx, ccz + dz)) return false;
      }
    }
    return true;
  }, pos, { timeout: 180_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });
  // 等加载期间物理已在跑，玩家可能坠落 ⇒ 重新钉一次
  await page.evaluate(pin, pos);
}

test('Wilden Den：真实 Worker GEN 写出塔身 + 锚点是城南森林中心', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=8&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ☠️ 先把玩家移到锚点上方（vd 只加载玩家周围，锚点距出生点 544 格）
  const anchorPos = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/wilden-den.js');
    const a = M.computeWildenDenAnchor(window.__MC_GAME__.seed);
    return { x: a.wx, y: 60, z: a.wz };
  });
  await gotoAndLoad(page, anchorPos);

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/wilden-den.js');
    const D = await import('/src/gen/structures/wilden-den-data.js');
    const T = await import('/src/gen/structures/wilden-den-terrain.js');
    const SJ = await import('/src/gen/structures/structure-json.js');
    const L = await import('/src/gen/structures/structure-layout.js');
    const RC = await import('/src/gen/structures/region-config.js');
    const CL = await import('/src/gen/structures/city-layout.js');
    const NB = await import('/src/gen/native-biome.js');
    const g = window.__MC_GAME__;
    const seed = g.seed;
    const data = await SJ.loadStructure('wildenDen');
    const geo = T.wildenDenGeometry(data);
    const bare = M.computeWildenDenAnchor(seed);
    const baseY = M.wildenDenBaseY(bare.wx, bare.wz, seed, geo);
    const rx = Math.floor(bare.wx / RC.REGION_SIZE), rz = Math.floor(bare.wz / RC.REGION_SIZE);
    const lay = L.computeRegionLayout(rx, rz, seed);
    const city = CL.getCityBoundsForSeed(seed);

    // 真实世界方块（Worker GEN 写出的，不是本地 apply）
    let tower = 0, buried = 0, floatCols = 0;
    for (const b of data.blocks) {
      const wx = bare.wx + b.x, wz = bare.wz + b.z;
      const wy = baseY + (b.y - D.WILDEN_DEN_FLOOR_ROW);
      const id = g.world.getBlockId(wx, wy, wz);
      if (id === g.registry.idOf(b.type)) tower++;
      if (wy <= NB.nativeHeightOf(wx, wz, seed)) buried++;
    }
    for (const [ck, minNy] of geo.colMinNy) {
      const [px, pz] = ck.split(',').map(Number);
      const wx = bare.wx + px, wz = bare.wz + pz;
      const nat = NB.nativeHeightOf(wx, wz, seed);
      const lo = baseY + (minNy - D.WILDEN_DEN_FLOOR_ROW);
      let gap = 0;
      for (let wy = lo - 1; wy > nat; wy--) if (g.world.getBlockId(wx, wy, wz) === 0) gap++;
      if (gap > 0) floatCols++;
    }
    // 斑块中点核对
    let zEnd = bare.wz;
    const { getBiome } = await import('/src/gen/noise.js');
    while (zEnd < bare.wz + 3000 && getBiome(bare.wx, zEnd, seed) === 'FOREST') zEnd++;
    let zStart = bare.wz;
    while (zStart > bare.wz - 3000 && getBiome(bare.wx, zStart - 1, seed) === 'FOREST') zStart--;
    return {
      wx: bare.wx, wz: bare.wz, baseY,
      layoutCarries: !!lay.wildenDen, layoutWx: lay.wildenDen?.wx ?? null,
      cityMaxZ: city.maxZ, clearance: RC.CITY_TRANSITION_SIZE, halfZ: D.WILDEN_DEN_HALF_Z,
      tower, buried, floatCols, total: data.blocks.length,
      patchMid: Math.round((zStart + zEnd) / 2), centerR: M.WILDEN_DEN_CENTER_SEARCH_R,
    };
  });

  expect(r.layoutCarries, 'layout 必须携带锚点（否则 GEN 永不光栅化）').toBe(true);
  expect(r.layoutWx, 'layout 锚点与纯函数同源（红线 1）').toBe(r.wx);
  // 城南口径：占地北缘必须出城南界 + 净空
  expect(r.wz - r.halfZ, '整个占地必须在 City 南方且净距达标')
    .toBeGreaterThanOrEqual(r.cityMaxZ + r.clearance);
  // 中心 ≠ 北缘
  expect(Math.abs(r.wz - r.patchMid), '落点必须是斑块纵深中点（不是第一个合法点）')
    .toBeLessThanOrEqual(r.centerR);
  // 真实 Worker 写出的塔身
  expect(r.tower, `真实 GEN 应写出 >8000 格塔身（共 ${r.total}）`).toBeGreaterThan(8000);
  expect(r.buried, '零建筑被埋').toBe(0);
  expect(r.floatCols, '零露空列（石墩已填满）').toBe(0);
});

test('Wilden Den：从真实「妖巢」按钮瞬移，玩家站在地上', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // 打开设置面板（真实入口，不直调 Game API）
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-wilden-den');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText('妖巢');
  // ☠️ 用户裁定（2026-12-02）：妖巢必须在**第二排与「山地」并列**。
  //   第一排固定 9 个（第 10 个会折行）⇒ 钉同父容器 + 同一 offsetTop，
  //   防以后被挪回第一排。只钉 id 不够 —— 挑位置改了 id 不变。
  const sameRow = await page.evaluate(() => {
    const w = document.querySelector('#btn-teleport-wilden-den');
    const m = document.querySelector('#btn-teleport-mountain');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    return {
      sameParent: w.parentElement === m.parentElement,
      sameTop: w.offsetTop === m.offsetTop,
      belowFirstRow: w.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: m.parentElement.children.length,
      rects: w.getClientRects().length,
    };
  });
  expect(sameRow.sameParent, '妖巢与山地必须同父容器').toBe(true);
  expect(sameRow.sameTop, '妖巢与山地必须同一行（offsetTop 相等）').toBe(true);
  expect(sameRow.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(sameRow.firstRowCount, '第一排固定 9 个（第 10 个会折行）').toBe(9);
  // ⚠️ 树篱迷宫（2026-12-03）：第二排加「迷宫」⇒ 3 → 4
  // ⚠️ 沙漠恶地（2026-12-06）：用户要求加「恶地」在迷宫右侧 ⇒ 4 → 5
  //    （加按钮的直接后果，不是阈值放宽；折行 / 滚动两条断言一字未改）
  expect(sameRow.secondRowCount, '第二排 8 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 末城 + 宫殿 + 山庄').toBe(8);
  expect(sameRow.rects, '文案单行不折行').toBe(1);
  await btn.click();

  await expect(page.locator('#mc-toast')).toContainText('已瞬移到妖巢', { timeout: 20_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/wilden-den.js');
    const D = await import('/src/gen/structures/wilden-den-data.js');
    const T = await import('/src/gen/structures/wilden-den-terrain.js');
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const pt = M.wildenDenTeleportPoint(g.seed);
    const a = M.computeWildenDenAnchor(g.seed);
    // ☠️ **必须按 AABB 足迹判，不能只采中心那一格**：玩家宽 0.6，
    //    x=70.0 时足迹跨 x∈{69,70}、z∈{627,628} 四格。实测玩家站在屋顶边缘：
    //    x=69 那两格是 dark_planks、x=70 那两格是空气 ⇒ 只采中心会误判「悬空」。
    const box = g.player.physics.aabb();
    const feetY = Math.floor(box.minY);
    let supportSolid = 0, bodyBlocked = 0;
    for (let x = Math.floor(box.minX); x <= Math.floor(box.maxX); x++) {
      for (let z = Math.floor(box.minZ); z <= Math.floor(box.maxZ); z++) {
        if (g.world.getBlockId(x, feetY - 1, z) !== 0) supportSolid++;
        if (g.world.getBlockId(x, feetY, z) !== 0) bodyBlocked++;
      }
    }
    const below = supportSolid;
    const at = bodyBlocked;
    return {
      px: p.x, py: p.y, pz: p.z, pt,
      below, at,
      surfaceY: T.wildenDenSurfaceYAt(pt.x, pt.z, g.seed, a),
      halfX: D.WILDEN_DEN_HALF_X, gap: M.WILDEN_DEN_TELEPORT_GAP,
      anchorWx: a.wx, anchorWz: a.wz,
      onGround: g.player.physics.onGround,
    };
  });

  // 落点 x/z 与唯一权威一致（容 1 格：物理落地会微调）
  expect(Math.abs(r.px - r.pt.x), 'x 落在权威落点附近').toBeLessThanOrEqual(1.5);
  expect(Math.abs(r.pz - r.pt.z), 'z 落在权威落点附近').toBeLessThanOrEqual(1.5);
  // ☠️ 反目标 A4：不悬空、不埋土。
  // ⚠️ **不能断言「y == 地表权威+1」**：落点处可能有**撒布村庄房**（seed 1 实测就有一座：
  //    y=12 stone / 13 planks / 14 glass_block / 15 planks / 16 dark_planks），
  //    玩家会稳稳站在它屋顶上（实测 y=18、onGround=true）—— 那是**正确行为**。
  //    真判据是「脚下实心 + 身体空气 + onGround」，与脚下是地形还是建筑无关。
  expect(r.below, '脚下必须是实心（不悬空）').not.toBe(0);
  expect(r.at, '身体所在格必须是空气（不埋土）').toBe(0);
  expect(r.onGround, '必须已落地').toBe(true);
  // 落点 y 不得低于地表权威+1（那才是埋土）；高于它 = 站在建筑上，合法。
  expect(r.py, 'y 不得低于地表权威+1（低于就是埋进土里）')
    .toBeGreaterThanOrEqual(r.surfaceY + 1);
});