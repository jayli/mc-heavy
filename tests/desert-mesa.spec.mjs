import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

// 沙漠恶地高山（Badlands Mesas，2026-12-06）真实 Worker GEN + 真实按钮验收。
//
// 权威：docs/superpowers/specs/2026-11-17-desert-badlands-mesa-design.md
//       docs/superpowers/plans/2026-11-17-desert-badlands-mesa.md Task 7
//       用户 2026-12-06 裁定（落点改为全局唯一一处 + City 北方第一块沙漠 + 「恶地」按钮在迷宫右侧）
//
// 验浏览器单测（test-desert-mesa.js）验不到的事：
//   ① 真实 Worker 池 GEN 路径（不是本地 applyStructuresToColumn）真的写出了山；
//   ② 锚点经 Worker 'layout' RPC 往返后仍在，且在 **City 北侧**、与迷宫错开；
//   ③ 从**真实按钮**进入（M7 教训：只测 Game API 会漏掉「面板根本没接线」）；
//   ④ 按钮在**迷宫右侧**（用户 2026-12-06 明确要求）；
//   ⑤ 瞬移后玩家**站在地上**（不悬空、不埋土）；
//   ⑥ Tier 4：崖壁**陶土条带**在真实 GPU 像素上成立（带**无山沙漠对照组**校准，上下界都钉）。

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
/** 占地半径（与 `desert-mesa.js` 的 `MESA_REACH` 同值；spec 里不便动态 import 时用） */
const MESA_REACH = 82;

test('恶地高山：真实 Worker GEN 写出山体 + 锚点在 City 北侧且与迷宫错开', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-mesa.js');
    const H = await import('/src/gen/structures/hedge-maze.js');
    const C = await import('/src/gen/structures/city-layout.js');
    const g = window.__MC_GAME__;
    const a = M.computeDesertMesaAnchor(g.seed);
    const hm = H.computeHedgeMazeAnchor(g.seed);
    const city = C.getCityBoundsForSeed(g.seed);
    const p = g.player.physics.pos;
    // 把玩家挪到圆心并等该处 column 加载
    g.player.physics.pos.x = a.cx;
    g.player.physics.pos.y = a.topY + 2;
    g.player.physics.pos.z = a.cz;
    g.player.physics.vel.x = g.player.physics.vel.y = g.player.physics.vel.z = 0;
    return {
      a: { cx: a.cx, cz: a.cz, topY: a.topY },
      mazeGap: Math.max(Math.abs(a.cx - hm.wx), Math.abs(a.cz - hm.wz)),
      cityMinZ: city.minZ,
      reach: M.MESA_REACH,
    };
  });
  expect(r.a, '必须有锚点（用户口径：只生成一处）').toBeTruthy();
  // ☠️ 方向判据：山在 City **北侧**（z 更小）。抄反会让所有候选被拒、结构永不生成且无报错。
  expect(r.a.cz + r.reach, '占地北缘必须在 City 北界之北').toBeLessThanOrEqual(r.cityMinZ);
  expect(r.mazeGap, '与迷宫错开（> REACH + 迷宫半宽）').toBeGreaterThan(r.reach + 26);

  // ☠️ **必须先等 sections 增长过再等稳定**（与像素用例同一条坑）：
  //   刚瞬移的那一帧 sections 还没开始涨，`STABLE` 可能立即为真
  //   ⇒ `getBlockId` 全部返回 0（hits=0），本用例读到的不是山。
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const s = g.renderStats().sections;
    if (window.__MESA_BASE__ === undefined) { window.__MESA_BASE__ = s; return false; }
    return s > window.__MESA_BASE__ || (window.__MESA_TRIES__ = (window.__MESA_TRIES__ || 0) + 1) > 40;
  }, null, { timeout: 120_000, polling: 250 });
  await page.waitForFunction(STABLE, null, { timeout: 180_000, polling: 500 });

  // 真实世界方块：圆心处从顶向下首个非 air 必须等于 mesaSurfaceY（= 自然高 + 36）
  //
  // ⚠️ **2026-12-07：采样窗必须避开山顶上的新增内容**（角楼塔身 + 4 棵矮桦树的树冠）。
  //   它们盖在顶面上 ⇒ 那些格从顶向下的首个非 air 是塔身/树叶而不是 sand。
  //   实测两个数字（都与 `wrong` 逐一对应）：
  //     · 只跳过塔：wrong = 64 = 8×8（采样点 −6..8 step 2 全部落在塔占地里）；
  //     · 跳过塔但**不跳树**：wrong = 10 —— 4 棵树的树冠（5×5）覆盖了 10 个采样点。
  //   ☠️ **不是放宽阈值**：而是把采样窗移到「塔与树冠之外」，
  //      这样判据仍然是「顶面逐格等于 mesaSurfaceY」，一条都不减。
  const blocks = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-mesa.js');
    const CG = await import('/src/gen/structures/corner-guard.js');
    const T = await import('/src/gen/structures/mesa-top-trees.js');
    const { generateHeight } = await import('/src/gen/terrain.js');
    const g = window.__MC_GAME__;
    const a = M.computeDesertMesaAnchor(g.seed);
    const cg = CG.computeCornerGuardAnchor(g.seed);
    // ☠️ 树冠半径必须从模块常量读（`default` 型实测冠 5×5 ⇒ 2），
    //   写死会在改树型时静默漏跳 ⇒ wrong 假红。
    const crownR = T.MESA_TOP_TREE_CROWN_R;
    const trees = T.computeMesaTopTrees(g.seed, cg);
    let hits = 0, wrong = 0, sand = 0, rock = 0, skipped = 0, skippedByTree = 0;
    for (let dz = -12; dz <= 12; dz += 2) {
      for (let dx = -12; dx <= 12; dx += 2) {
        const wx = a.cx + dx, wz = a.cz + dz;
        // 塔占地（含 1 格余量）内的采样点跳过
        if (cg && Math.abs(wx - cg.wx) <= 9 && Math.abs(wz - cg.wz) <= 9) { skipped++; continue; }
        // 树冠内的采样点跳过（实测不跳会 wrong=10）
        if (trees.some((t) => Math.abs(wx - t.wx) <= crownR && Math.abs(wz - t.wz) <= crownR)) {
          skipped++; skippedByTree++; continue;
        }
        const want = M.mesaSurfaceY(a.cx, a.cz, g.seed, wx, wz);
        let got = null;
        for (let y = 90; y > -32; y--) {
          const id = g.world.getBlockId(wx, y, wz);
          if (id !== 0) { got = { y, id }; break; }
        }
        if (!got) { wrong++; continue; }
        hits++;
        if (got.y !== want) wrong++;
        const name = g.registry.nameOf(got.id);
        if (name === 'sand') sand++; else rock++;
      }
    }
    return { hits, wrong, sand, rock, skipped, skippedByTree, nat: generateHeight(a.cx, a.cz, g.seed) };
  });
  expect(blocks.hits, '必须真的采到方块（防恒真）').toBeGreaterThan(60);
  expect(blocks.skipped, '塔/树占地内的采样点必须被跳过（否则误判为地表错）').toBeGreaterThan(0);
  expect(blocks.skippedByTree, '☠️ 树冠内的采样点必须被跳过（实测不跳会 wrong=10）').toBeGreaterThan(0);
  expect(blocks.wrong, '真实世界地表必须等于 mesaSurfaceY').toBe(0);
  expect(blocks.sand, '顶面是 sand').toBeGreaterThan(blocks.hits * 0.9);
});

test('恶地：「恶地」按钮在迷宫右侧，瞬移后玩家站在地上', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-desert-mesa');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText('恶地');

  // ☠️ 用户裁定（2026-12-06）：「按钮就叫恶地，放在迷宫按钮右侧」。
  //   钉同父容器 + 同一 offsetTop + **offsetLeft 更大** + DOM 顺序紧随其后（只钉 id 不够）。
  const layout = await page.evaluate(() => {
    const d = document.querySelector('#btn-teleport-desert-mesa');
    const s = document.querySelector('#btn-teleport-hedge-maze');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...d.parentElement.children];
    const modal = document.querySelector('#settings-modal');
    return {
      sameParent: d.parentElement === s.parentElement,
      sameTop: d.offsetTop === s.offsetTop,
      rightOfMaze: d.offsetLeft > s.offsetLeft,
      immediatelyAfter: kids.indexOf(d) === kids.indexOf(s) + 1,
      belowFirstRow: d.offsetTop > first.offsetTop,
      rects: d.getClientRects().length,
      mazeRects: s.getClientRects().length,
      modalScrollable: modal.scrollHeight > modal.clientHeight + 1,
    };
  });
  expect(layout.sameParent, '恶地与迷宫必须同父容器').toBe(true);
  expect(layout.sameTop, '恶地与迷宫必须同一行').toBe(true);
  expect(layout.rightOfMaze, '☠️ 恶地必须在迷宫**右侧**（offsetLeft 更大）').toBe(true);
  expect(layout.immediatelyAfter, '恶地必须紧跟迷宫之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.rects, '「恶地」文案单行不折行').toBe(1);
  expect(layout.mazeRects, '「迷宫」文案仍单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到恶地', { timeout: 20_000 });
  await page.waitForFunction(STABLE, null, { timeout: 180_000, polling: 500 });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-mesa.js');
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const pt = M.desertMesaTeleportPoint(g.seed);
    // ☠️ 按 AABB 足迹判，不能只采中心那一格（玩家宽 0.6，足迹可跨四格）
    const box = g.player.physics.aabb();
    const feetY = Math.floor(box.minY);
    let supportSolid = 0, bodyBlocked = 0;
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = Math.floor(box.minX + 0.3 + dx * 0.3), z = Math.floor(box.minZ + 0.3 + dz * 0.3);
      if (g.world.getBlockId(x, feetY - 1, z) !== 0) supportSolid++;
      if (g.world.getBlockId(x, feetY, z) !== 0) bodyBlocked++;
    }
    return {
      at: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) },
      pt, supportSolid, bodyBlocked, feetY,
    };
  });
  expect(r.supportSolid, '☠️ 玩家脚下必须有实心方块（不得悬空）').toBeGreaterThan(0);
  expect(r.bodyBlocked, '☠️ 玩家身体不得埋进方块').toBe(0);
  // 落点 = 占地南缘外 6 格
  expect(r.at.z, '落点 z = 南缘外 6 格').toBe(r.pt.z);
});

test('恶地：Tier 4 崖壁陶土条带像素实测（带无山沙漠对照组，上下界都钉）', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0&shadows=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ☠️ **机位必须走「玩家物理位置 + yaw/pitch」，让主帧循环自己跑**（ignis-fx.spec 同口径）：
  //   · 手写 `camera.position/rotation` 会被 `player.update` 每帧全量 `set` 覆盖
  //     （`player.js:530-544`）⇒ 截图永远是出生点天空；
  //   · 手动 `renderer.render` 后 `toDataURL` 在 WebGPU canvas 上取不到有效画面
  //     ⇒ 必须用 `page.screenshot()` + pngjs（ao-visual.spec 同口径）。
  // ☠️ **`physics.flying = true` 必需**：否则物理把 y 拉回地面，相机钻进沙里 / 水里。
  //
  // ☠️ **`STABLE` 必须先「增长过」再等稳定**（实测踩到，两次都是同一个坑）：
  //   刚瞬移的那一帧 sections 还没开始涨，`prev === sections && 队列归零` 可能**立即为真**
  //   ⇒ 截图抓到的是「山还没加载完」的画面（实测岩石占比 3.5%，正确值 31.8%）。
  //   做法：先等 sections 至少涨一次（或超时），再等它停止增长。
  const GROW = () => {
    const g = window.__MC_GAME__;
    const s = g.renderStats().sections;
    if (!window.__MESA_BASE__) { window.__MESA_BASE__ = s; return false; }
    return s > window.__MESA_BASE__ || window.__MESA_GROW_TRIES__++ > 40;
  };
  const place = async (o) => {
    await page.evaluate(async (o) => {
      const M = await import('/src/gen/structures/desert-mesa.js');
      const { generateHeight } = await import('/src/gen/terrain.js');
      const g = window.__MC_GAME__;
      const a = M.computeDesertMesaAnchor(g.seed);
      const p = g.player.physics.pos;
      const x = a.cx + o.dx, z = a.cz + o.dz;
      p.x = x; p.z = z;
      p.y = generateHeight(x, z, g.seed) + o.dy;
      g.player.physics.vel.x = g.player.physics.vel.y = g.player.physics.vel.z = 0;
      g.player.physics.flying = true;
      g.player.yaw = o.yaw;
      g.player.pitch = o.pitch;
      // 复位探针：每个机位重新量「sections 是否涨过」
      window.__MESA_BASE__ = null;
      window.__MESA_GROW_TRIES__ = 0;
    }, o);
    await page.waitForFunction(GROW, null, { timeout: 120_000, polling: 250 });
    await page.waitForFunction(STABLE, null, { timeout: 180_000, polling: 500 });
    await page.waitForTimeout(800);
    return PNG.sync.read(await page.screenshot());
  };

  // ☠️ **2026-12-08：判据从「中性灰岩」改为「陶土暖色」**。
  //
  // 旧实现把 `spread <= 16 && 55 <= r <= 205`（中性灰）数成 `rock` —— 因为崖壁当时是
  // `stone / cobblestone / stone_diorite`（贴图均值 126/125/189 全中性灰）。
  // 2026-12-08 改成原版陶土条带后，**中性灰像素会归零** ⇒ 旧判据变零判别力（永红或放宽后永绿）。
  //
  // 新判据直接量**陶土身份**：暖且偏红/黄（`r-b >= 25 && r-g >= 15`）。
  // 实测陶土 7 色 r-b：素色 84 / 橙 124 / 黄 151 / 棕 41 / 红 96 / 白 48 / 浅灰 38
  // ⇒ 全部 >= 38，阈值 25 有 1.5× 余量；灰岩三色 r-b = 0 / -0.1 / 0.3 ⇒ 零命中。
  // 对照组（纯沙漠黄沙 `219/207/163`）r-b = 56 但 **r-g = 12 < 15** ⇒ 靠 r-g 分开。
  const stat = (png) => {
    let terracotta = 0, sand = 0, n = 0;
    // 只看画面中段（避开顶部 HUD / 底部快捷栏 / 左下小地图）
    for (let y = 120; y < 440; y++) {
      for (let x = 60; x < 640; x++) {
        const o = (y * png.width + x) * 4;
        const r = png.data[o], g = png.data[o + 1], b = png.data[o + 2];
        if (r + g + b < 30) continue;
        n++;
        if (r - b >= 25 && r - g >= 15) terracotta++;
        else if (r > g && g > b && r - b >= 25 && r - g < 15) sand++;
      }
    }
    return { terracotta: terracotta / n, sand: sand / n, n };
  };

  // ① 山体机位：南缘外 14 格、抬高 10 格、微仰视 —— 崖壁三色条带与顶面沙色同时入画
  const mesa = stat(await place({ dx: 0, dz: 96, dy: 10, yaw: 0, pitch: 0.12 }));
  // ② 对照组：同高度同朝向，挪到占地外 60 格的纯沙漠
  const ctrl = stat(await place({ dx: 0, dz: 96 + MESA_REACH + 60, dy: 10, yaw: 0, pitch: 0.12 }));

  console.log('MESA PIXEL', JSON.stringify({ mesa, ctrl }));
  // ☠️ **上下界都钉**：只钉「有陶土」抓不到「满屏陶土」；只钉上界抓不到「山没渲染」。
  expect(mesa.n, '必须真的采到像素（防恒真）').toBeGreaterThan(100_000);
  // 崖壁陶土：主测色占比。山在画面里左中右都占，实测（见下方日志）远高于下界。
  expect(mesa.terracotta, `崖壁陶土像素占比 ${(mesa.terracotta * 100).toFixed(1)}% 必须 >= 15%`)
    .toBeGreaterThan(0.15);
  expect(mesa.terracotta, `崖壁陶土像素占比 ${(mesa.terracotta * 100).toFixed(1)}% 必须 <= 75%`)
    .toBeLessThan(0.75);
  expect(mesa.sand, `沙色像素占比 ${(mesa.sand * 100).toFixed(1)}% 必须 >= 5%（顶面 + 缓坡）`)
    .toBeGreaterThan(0.05);
  // ☠️ **对照组必须不命中**：否则「只是沙漠」也能过。
  expect(ctrl.terracotta, `无山对照组陶土占比 ${(ctrl.terracotta * 100).toFixed(1)}% 必须 < 5%`)
    .toBeLessThan(0.05);
  expect(mesa.terracotta - ctrl.terracotta, '山与对照组的陶土占比差必须显著').toBeGreaterThan(0.12);
});
