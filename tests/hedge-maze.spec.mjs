import { test, expect } from 'playwright/test';

// 树篱迷宫（MineColonies hedgemaze，2026-12-03）真实 Worker GEN + 真实世界 BFS + 真实按钮验收。
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §6
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// 验浏览器单测（test-hedge-maze-*.js）验不到的事：
//   ① 真实 Worker 池 GEN 路径（不是本地 applyStructuresToColumn）真的写出了迷宫；
//   ② 锚点经 Worker 'layout' RPC 往返后仍在，且在 **City 北侧**；
//   ③ ☠️ **真实世界 BFS 可玩性** —— 产物 BFS 全绿而墩/植被把通道堵死，只有走进去才发现；
//   ④ 从**真实按钮**进入（M7 教训：只测 Game API 会漏掉「面板根本没接线」）；
//   ⑤ 按钮在**祭坛右侧**（用户 2026-12-03 明确要求）；
//   ⑥ 瞬移后玩家**站在地上**（不悬空、不埋土）。
//
// ⚠️ 主判据是**真实世界方块 + meta**，不是屏幕像素：逐掩码/逐 orient 比像素强且无噪声底问题。
//    像素辅判据用**色相**（沙地 r>g、迷宫 g>r，spec §3.8 实测均色差 110~119）。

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

const SEED = 12345;

/** 把玩家移到指定位置并等周边 column 加载（vd 只加载玩家周围） */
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
  await page.evaluate(pin, pos);
}

test('树篱迷宫：真实 Worker GEN 写出 4848 格 + 栅栏 7 形态 + 台阶 4 朝向保真', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=8&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });

  const target = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/hedge-maze.js');
    const T = await import('/src/gen/structures/hedge-maze-terrain.js');
    const g = window.__MC_GAME__;
    const a = M.computeHedgeMazeAnchor(g.seed);
    const pt = M.hedgeMazeTeleportPoint(g.seed);
    return { a: { wx: a.wx, wz: a.wz, span: a.span }, pt, surface: T.hedgeMazeSurfaceYAt(a.wx, a.wz, g.seed, a) };
  });
  expect(target.a, '该 seed 必须有迷宫锚点').not.toBeNull();
  await gotoAndLoad(page, { x: target.a.wx, y: target.surface + 20, z: target.a.wz });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/hedge-maze.js');
    const D = await import('/src/gen/structures/hedge-maze-data.js');
    const S = await import('/src/gen/structures/structure-json.js');
    const C = await import('/src/gen/structures/city-layout.js');
    const g = window.__MC_GAME__;
    const a = M.computeHedgeMazeAnchor(g.seed);
    const data = await S.loadStructure('hedgeMaze');
    const reg = g.registry;
    const sandId = reg.idOf('sand');
    // 逐名计数 + 逐掩码 + 逐 orient（读**真实 column**，不是产物）
    const counts = {}, maskCounts = {}, orientCounts = {};
    let fenceLowBits = 0, present = 0, mismatch = 0;
    const baseY = a.floorY ?? M.hedgeMazeBaseY(a.wx, a.wz, g.seed, {
      colMinNy: (() => {
        const m = new Map();
        for (const b of data.blocks) {
          const k = `${b.x},${b.z}`;
          const lo = m.get(k);
          if (lo === undefined || b.y < lo) m.set(k, b.y);
        }
        return m;
      })(),
    });
    for (const b of data.blocks) {
      const wx = a.wx + b.x, wz = a.wz + b.z;
      const wy = baseY + (b.y - D.HEDGE_MAZE_FLOOR_ROW);
      const id = g.world.getBlockId(wx, wy, wz);
      const meta = g.world.getBlockMeta?.(wx, wy, wz) ?? 0;
      const name = reg.nameOf(id);
      counts[name] = (counts[name] || 0) + 1;
      present++;
      if (name !== b.type) mismatch++;
      if (b.type === 'acacia_fence') {
        maskCounts[(meta >> 2) & 0xF] = (maskCounts[(meta >> 2) & 0xF] || 0) + 1;
        fenceLowBits |= (meta & 3);
      }
      if (b.type === 'stone_brick_step') {
        orientCounts[meta] = (orientCounts[meta] || 0) + 1;
      }
    }
    // 墩材质：逐列从产物最低实心的下一格到自然地表之上
    const nb = await import('/src/gen/native-biome.js');
    let pierCells = 0, pierWrong = 0, pierFloat = 0;
    const colMin = new Map();
    for (const b of data.blocks) {
      const k = `${b.x},${b.z}`;
      const lo = colMin.get(k);
      if (lo === undefined || b.y < lo) colMin.set(k, b.y);
    }
    for (const [ck, lo] of colMin) {
      const [px, pz] = ck.split(',').map(Number);
      const wx = a.wx + px, wz = a.wz + pz;
      const baseWy = baseY + (lo - D.HEDGE_MAZE_FLOOR_ROW);
      const nat = nb.nativeHeightOf(wx, wz, g.seed);
      for (let wy = baseWy - 1; wy > nat; wy--) {
        pierCells++;
        const id = g.world.getBlockId(wx, wy, wz);
        if (id === 0) pierFloat++;
        else if (id !== sandId) pierWrong++;
      }
    }
    const city = C.getCityBoundsForSeed(g.seed);
    return {
      counts, maskCounts, orientCounts, fenceLowBits, present, mismatch,
      pierCells, pierWrong, pierFloat, baseY,
      anchor: { wx: a.wx, wz: a.wz }, cityMinZ: city.minZ,
      localMax: D.HEDGE_MAZE_LOCAL_MAX,
      sections: g.renderStats().sections,
    };
  });

  expect(r.present, '必须逐格采到产物格').toBe(4848);
  expect(r.mismatch, '☠️ 真实 Worker GEN 必须逐格写出产物（漏接线 ⇒ 静默 0 格）').toBe(0);
  // 逐目标格数（spec §3.5）
  const WANT = {
    grass: 2207, leaves: 1503, native_log_spruce: 537, native_leaves_spruce_deep: 324,
    dirt: 65, stone_brick_step: 64, polished_diorite: 40, acacia_fence: 37,
    native_torch: 31, water: 29, stone_bricks: 8, cobblestone: 3,
  };
  for (const [name, want] of Object.entries(WANT)) {
    expect(r.counts[name] ?? 0, `"${name}" 格数`).toBe(want);
  }
  // ☠️ 逐掩码（只数 37 格是恒真判据）
  expect(r.maskCounts, '☠️ 栅栏 7 种连接形态保真（含 4 格四向全连 mask 15）')
    .toEqual({ 0: 10, 1: 7, 2: 4, 4: 7, 5: 1, 8: 4, 15: 4 });
  expect(r.fenceLowBits, '栅栏 meta 低 2 位必须恒 0').toBe(0);
  expect(r.orientCounts, '台阶 4 朝向保真').toEqual({ 0: 15, 1: 17, 2: 15, 3: 17 });
  // 墩
  expect(r.pierCells, '必须真的有需要墩的格').toBeGreaterThan(0);
  expect(r.pierFloat, '补墩后零露空').toBe(0);
  expect(r.pierWrong, '☠️ 墩材质必须是 sand（不是祭坛的 dirt）').toBe(0);
  // 方向：城北
  expect(r.anchor.wz + r.localMax, '☠️ 占地南缘必须在 City 北界之北').toBeLessThan(r.cityMinZ);
});

test('树篱迷宫：真实世界 BFS —— 从瞬移落点走到中心喷泉外圈', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=8&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  const t = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/hedge-maze.js');
    const T = await import('/src/gen/structures/hedge-maze-terrain.js');
    const g = window.__MC_GAME__;
    const a = M.computeHedgeMazeAnchor(g.seed);
    return { wx: a.wx, wz: a.wz, surface: T.hedgeMazeSurfaceYAt(a.wx, a.wz, g.seed, a) };
  });
  await gotoAndLoad(page, { x: t.wx, y: t.surface + 20, z: t.wz });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/hedge-maze.js');
    const D = await import('/src/gen/structures/hedge-maze-data.js');
    const S = await import('/src/gen/structures/structure-json.js');
    const g = window.__MC_GAME__;
    const a = M.computeHedgeMazeAnchor(g.seed);
    const data = await S.loadStructure('hedgeMaze');
    const reg = g.registry;
    const colMin = new Map();
    for (const b of data.blocks) {
      const k = `${b.x},${b.z}`;
      const lo = colMin.get(k);
      if (lo === undefined || b.y < lo) colMin.set(k, b.y);
    }
    const baseY = a.floorY ?? M.hedgeMazeBaseY(a.wx, a.wz, g.seed, { colMinNy: colMin });
    // ☠️ 判据与 physics.js 同源：PLAYER_HEIGHT=1.8 ⇒ 脚占 1 格、头占下一格
    //    可走 = 该格与上一格都是「非实心 or 半格装饰」
    const PASS = new Set(['air', 'native_torch', 'water', 'stone_brick_step', 'acacia_fence']);
    const nameAt = (wx, wy, wz) => reg.nameOf(g.world.getBlockId(wx, wy, wz)) ?? 'air';
    const walkable = (wx, wz, footY) =>
      PASS.has(nameAt(wx, footY, wz)) && PASS.has(nameAt(wx, footY + 1, wz));
    // 产物地板世界 y = baseY（FLOOR_ROW=1）⇒ 脚在 baseY+1
    const footY = baseY + 1;
    const lo = D.HEDGE_MAZE_LOCAL_MIN, hi = D.HEDGE_MAZE_LOCAL_MAX;
    // 起点：瞬移落点（占地南缘外 6 格）—— 那里是自然沙地，脚 y 用地表权威
    const pt = M.hedgeMazeTeleportPoint(g.seed);
    // 从落点沿 −z 走进占地：先找占地南缘那一列的可走格作 BFS 种子
    const seeds = [];
    for (let dx = lo; dx <= hi; dx++) {
      const wx = a.wx + dx, wz = a.wz + hi;
      if (walkable(wx, wz, footY)) seeds.push([wx, wz]);
    }
    const seen = new Set(seeds.map(([x, z]) => `${x},${z}`));
    const q = [...seeds];
    for (let h = 0; h < q.length; h++) {
      const [x, z] = q[h];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < a.wx + lo || nx > a.wx + hi || nz < a.wz + lo || nz > a.wz + hi) continue;
        const k = `${nx},${nz}`;
        if (seen.has(k) || !walkable(nx, nz, footY)) continue;
        seen.add(k); q.push([nx, nz]);
      }
    }
    let total = 0;
    for (let dz = lo; dz <= hi; dz++) {
      for (let dx = lo; dx <= hi; dx++) {
        if (walkable(a.wx + dx, a.wz + dz, footY)) total++;
      }
    }
    // 中心喷泉外圈（半径 3，实测 21 格可达）
    const ringReach = ['0,-3', '0,3', '-3,0', '3,0']
      .map((k) => { const [dx, dz] = k.split(',').map(Number); return seen.has(`${a.wx + dx},${a.wz + dz}`); });
    return { total, reached: seen.size, seeds: seeds.length, ringReach, pt, footY };
  });

  expect(r.seeds, '占地南缘必须有可走格作 BFS 种子（入口开口）').toBeGreaterThan(0);
  expect(r.total, '真实世界可走格总数').toBeGreaterThan(2000);
  expect(r.reached / r.total, '☠️ 真实世界连通率必须 ≥99%（墩/植被不得堵通道）')
    .toBeGreaterThanOrEqual(0.99);
  expect(r.ringReach.every(Boolean), '中心喷泉四个正向外圈都必须可达').toBe(true);
});

test('树篱迷宫：「迷宫」按钮在祭坛右侧，瞬移后玩家站在地上', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-hedge-maze');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText('迷宫');

  // ☠️ 用户裁定（2026-12-03）：「祭坛右侧」。
  //   钉同父容器 + 同一 offsetTop + **offsetLeft 更大** + DOM 顺序紧随其后。
  const layout = await page.evaluate(() => {
    const s = document.querySelector('#btn-teleport-hedge-maze');
    const m = document.querySelector('#btn-teleport-mystical-site');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...s.parentElement.children];
    return {
      sameParent: s.parentElement === m.parentElement,
      sameTop: s.offsetTop === m.offsetTop,
      rightOfMystical: s.offsetLeft > m.offsetLeft,
      immediatelyAfter: kids.indexOf(s) === kids.indexOf(m) + 1,
      belowFirstRow: s.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: s.parentElement.children.length,
      rects: s.getClientRects().length,
      modalScrollable: (() => {
        const el = document.querySelector('#settings-modal');
        return el.scrollHeight > el.clientHeight + 1;
      })(),
    };
  });
  expect(layout.sameParent, '迷宫与祭坛必须同父容器').toBe(true);
  expect(layout.sameTop, '迷宫与祭坛必须同一行').toBe(true);
  expect(layout.rightOfMystical, '☠️ 迷宫必须在祭坛**右侧**（offsetLeft 更大）').toBe(true);
  expect(layout.immediatelyAfter, '迷宫必须紧跟祭坛之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.firstRowCount, '第一排固定 9 个（第 10 个会折行）').toBe(9);
  // ⚠️ 2026-12-06 由 4 改为 5：用户要求新增「恶地」按钮放在迷宫右侧。
  //    这是「加按钮」的直接后果，不是阈值放宽 —— 但**折行/滚动两条断言一字未改**，
  //    它们才是布局是否被撑破的真判据。
  // ⚠️ 2026-12-07 由 5 改为 6：石砖角楼（方案 A）紧跟「恶地」之后。
  //    同样是「加按钮」的直接后果；折行 / 滚动两条断言一字未改（它们才是布局真判据）。
  expect(layout.secondRowCount, '第二排 8 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 末城 + 宫殿 + 山庄').toBe(8);
  expect(layout.rects, '文案单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到迷宫', { timeout: 20_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/hedge-maze.js');
    const D = await import('/src/gen/structures/hedge-maze-data.js');
    const T = await import('/src/gen/structures/hedge-maze-terrain.js');
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const pt = M.hedgeMazeTeleportPoint(g.seed);
    const a = M.computeHedgeMazeAnchor(g.seed);
    // ☠️ 按 AABB 足迹判，不能只采中心那一格（玩家宽 0.6，足迹可跨四格）
    const box = g.player.physics.aabb();
    const feetY = Math.floor(box.minY);
    let supportSolid = 0, bodyBlocked = 0;
    for (let x = Math.floor(box.minX); x <= Math.floor(box.maxX); x++) {
      for (let z = Math.floor(box.minZ); z <= Math.floor(box.maxZ); z++) {
        if (g.world.getBlockId(x, feetY - 1, z) !== 0) supportSolid++;
        if (g.world.getBlockId(x, feetY, z) !== 0) bodyBlocked++;
      }
    }
    return {
      px: p.x, py: p.y, pz: p.z, pt,
      below: supportSolid, at: bodyBlocked,
      surfaceY: T.hedgeMazeSurfaceYAt(pt.x, pt.z, g.seed, a),
      anchorWz: a.wz, localMax: D.HEDGE_MAZE_LOCAL_MAX,
      onGround: g.player.physics.onGround,
    };
  });

  expect(Math.abs(r.px - r.pt.x), 'x 落在权威落点附近').toBeLessThanOrEqual(1.5);
  expect(Math.abs(r.pz - r.pt.z), 'z 落在权威落点附近').toBeLessThanOrEqual(1.5);
  expect(r.pz, '落点必须在占地南缘之外（不会传进迷宫内部）')
    .toBeGreaterThan(r.anchorWz + r.localMax);
  expect(r.below, '脚下必须是实心（不悬空）').not.toBe(0);
  expect(r.at, '身体所在格必须是空气（不埋土）').toBe(0);
  expect(r.onGround, '必须已落地').toBe(true);
  expect(r.py, 'y 不得低于地表权威+1（低于就是埋进土里）')
    .toBeGreaterThanOrEqual(r.surfaceY + 1);
});