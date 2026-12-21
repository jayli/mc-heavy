import { test, expect } from 'playwright/test';

// 神秘祭坛（MineColonies mysticalsite2，2026-12-02）真实 Worker GEN + 真实按钮 + 落点验收。
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §6
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)
//
// 验浏览器单测（test-mystical-site-*.js）验不到的事：
//   ① 真实 Worker 池 GEN 路径（不是本地 applyStructuresToColumn）真的写出了祭坛；
//   ② 锚点经 Worker 'layout' RPC 往返后仍在，且在**丛林要塞西侧**；
//   ③ 从**真实按钮**进入（M7 教训：只测 Game API 会漏掉「面板根本没接线」）；
//   ④ 按钮在**妖巢右侧**（用户 2026-12-02 明确要求）；
//   ⑤ 瞬移后玩家**站在地上**（不悬空、不埋土）；
//   ⑥ **栅栏连接形态在真实 GPU 上传后仍保真**（掩码是本 Epic 的核心判据）。
//
// ⚠️ 主判据是**真实世界方块 + meta**，不是屏幕像素：祭坛主材 dirt/cobblestone/dark_planks
//    都是低饱和色，色相判别力弱（同妖巢 spec 的既有教训）。
//    栅栏形态判据读**真实 column 的 meta**，比像素强且无噪声底问题。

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

test('神秘祭坛：真实 Worker GEN 写出 499 格 + 栅栏 7 种连接形态保真', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=8&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // ☠️ 先把玩家移到锚点上方（vd 只加载玩家周围，祭坛距出生点 ~1000 格）
  const anchor = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/mystical-site.js');
    const T = await import('/src/gen/structures/mystical-site-terrain.js');
    const g = window.__MC_GAME__;
    const a = M.computeMysticalSiteAnchor(g.seed);
    return { wx: a.wx, wz: a.wz, y: T.mysticalSiteSurfaceYAt(a.wx, a.wz, g.seed, a) + 12 };
  });
  await gotoAndLoad(page, { x: anchor.wx, y: anchor.y, z: anchor.wz });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/mystical-site.js');
    const D = await import('/src/gen/structures/mystical-site-data.js');
    const T = await import('/src/gen/structures/mystical-site-terrain.js');
    const J = await import('/src/gen/structures/jungle-fortress.js');
    const g = window.__MC_GAME__;
    const a = M.computeMysticalSiteAnchor(g.seed);
    const j = J.computeJungleFortressAnchor(g.seed);
    // ☠️ **必须只扫祭坛自身的 y 带**：baseY..baseY+(HEIGHT−FLOOR_ROW)。
    //   第一版扫 y=0..40 把**自然地形/洞穴的圆石与泥土**一起数进来
    //   ⇒ cobblestone 得 693 而非 105（实测）。那类判据描述的是想象中的世界。
    const data = await (await fetch('/assets/structures/mystical_site.json')).json();
    const geo = T.mysticalSiteGeometry({ blocks: (() => {
      const out = [];
      for (let i = 0; i < data.blocks.length; i += data.stride) {
        out.push({ x: data.blocks[i], y: data.blocks[i + 1], z: data.blocks[i + 2],
          type: data.palette[data.blocks[i + 3]], direction: data.blocks[i + 4] });
      }
      return out;
    })() });
    const baseY = M.mysticalSiteBaseY(a.wx, a.wz, g.seed, geo);
    const fenceId = g.world.registry.idOf('dark_oak_fence');
    // 逐格扫真实世界：统计祭坛方块 + 栅栏 meta 分布
    const maskCounts = {};
    let site = 0, fence = 0, fenceLowBits = 0;
    const byName = {};
    for (const b of geo.solid) {
      const [px, ny, pz] = b.split(',').map(Number);
      const wx = a.wx + px, wz = a.wz + pz;
      const y = baseY + (ny - D.MYSTICAL_SITE_FLOOR_ROW);
      const id = g.world.getBlockId(wx, y, wz);
      if (!id) continue;
      const nm = g.world.registry.nameOf(id);
      byName[nm] = (byName[nm] || 0) + 1;
      site++;
      if (nm === 'dark_oak_fence') {
        fence++;
        const meta = g.world.getBlockMeta(wx, y, wz);
        const m = (meta >> 2) & 0xF;
        maskCounts[m] = (maskCounts[m] || 0) + 1;
        if ((meta & 3) !== 0) fenceLowBits++;
      }
    }
    return {
      wx: a.wx, wz: a.wz, jx: j?.wx, jwz: j?.wz,
      jHalfX: J.JUNGLE_FORTRESS_HALF_X, localMax: D.MYSTICAL_SITE_LOCAL_MAX,
      site, fence, fenceLowBits, maskCounts, byName, baseY,
      wantCells: geo.solid.size,
      maskKinds: Object.keys(maskCounts).length,
    };
  });

  // 在丛林要塞西侧（方向判据：抄成城东会让结构永不生成）
  expect(r.wx + r.localMax, '祭坛东缘必须在丛林要塞西缘之外')
    .toBeLessThan(r.jx - r.jHalfX);
  // 真实 Worker 写出的祭坛本体：**逐格比产物**，不扫整列（否则混入自然地形）
  expect(r.wantCells, '产物应有 499 实心格').toBe(499);
  expect(r.site, `真实 GEN 应逐格写出 499 格祭坛本体（实得 ${r.site}）`).toBe(499);
  expect(r.byName.dirt, 'dirt 土台 256 格').toBe(256);
  expect(r.byName.cobblestone, '圆石 105 格').toBe(105);
  // ☠️ 核心判据：栅栏 56 格 + **7 种连接形态**（只数 56 是恒真判据）
  expect(r.fence, '栅栏必须恰好 56 格').toBe(56);
  expect(r.maskKinds, '☠️ 必须 7 种连接形态（四朝向直杆方案只有 2~4 种）').toBe(7);
  expect(r.maskCounts[10], '东西直杆 22 格').toBe(22);
  expect(r.maskCounts[5], '南北直杆 20 格').toBe(20);
  expect(r.maskCounts[0], '孤柱 2 格').toBe(2);
  expect(r.maskCounts[3], 'north+east 转角 1 格').toBe(1);
  expect(r.maskCounts[6], 'east+south 转角 1 格').toBe(1);
  expect(r.fenceLowBits, '栅栏 meta 低 2 位必须恒 0（不与既有 orient 语义打架）').toBe(0);
});

test('神秘祭坛：「祭坛」按钮在妖巢右侧，瞬移后玩家站在地上', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto(`/?vd=6&seed=${SEED}&skybox=0&ambient=0`);
  await page.waitForFunction(READY, null, { timeout: 150_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  // 打开设置面板（真实入口，不直调 Game API）
  await page.locator('#settings-btn').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  const btn = page.locator('#btn-teleport-mystical-site');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText('祭坛');

  // ☠️ 用户裁定（2026-12-02）：「就放在妖巢的右侧」。
  //   钉同父容器 + 同一 offsetTop + **offsetLeft 更大** + DOM 顺序紧随其后。
  //   只钉 id 不够 —— 挪位置改了 id 不变。
  const layout = await page.evaluate(() => {
    const s = document.querySelector('#btn-teleport-mystical-site');
    const w = document.querySelector('#btn-teleport-wilden-den');
    const m = document.querySelector('#btn-teleport-mountain');
    const first = document.querySelector('#btn-teleport-jungle-fortress');
    const kids = [...s.parentElement.children];
    return {
      sameParent: s.parentElement === w.parentElement,
      sameTop: s.offsetTop === w.offsetTop,
      rightOfWilden: s.offsetLeft > w.offsetLeft,
      immediatelyAfter: kids.indexOf(s) === kids.indexOf(w) + 1,
      belowFirstRow: s.offsetTop > first.offsetTop,
      firstRowCount: first.parentElement.children.length,
      secondRowCount: s.parentElement.children.length,
      rects: s.getClientRects().length,
      modalScrollable: (() => {
        const el = document.querySelector('#settings-modal');
        return el.scrollHeight > el.clientHeight + 1;
      })(),
      sameTopAsMountain: s.offsetTop === m.offsetTop,
    };
  });
  expect(layout.sameParent, '祭坛与妖巢必须同父容器').toBe(true);
  expect(layout.sameTop, '祭坛与妖巢必须同一行').toBe(true);
  expect(layout.rightOfWilden, '☠️ 祭坛必须在妖巢**右侧**（offsetLeft 更大）').toBe(true);
  expect(layout.immediatelyAfter, '祭坛必须紧跟妖巢之后（DOM 顺序）').toBe(true);
  expect(layout.belowFirstRow, '第二排必须在第一排下方').toBe(true);
  expect(layout.firstRowCount, '第一排固定 9 个（第 10 个会折行）').toBe(9);
  // ⚠️ 树篱迷宫（2026-12-03）：第二排加「迷宫」⇒ 3 → 4（祭坛仍在妖巢右侧，本判据不变）
  // ⚠️ 沙漠恶地（2026-12-06）：用户要求加「恶地」在迷宫右侧 ⇒ 4 → 5
  //    （加按钮的直接后果，不是阈值放宽；折行 / 滚动两条断言一字未改）
  // ⚠️ 2026-12-07 由 5 改为 6：石砖角楼（方案 A）紧跟「恶地」之后。
  //    同样是「加按钮」的直接后果；折行 / 滚动两条断言一字未改（它们才是布局真判据）。
  expect(layout.secondRowCount, '第二排 8 个：山地 + 妖巢 + 祭坛 + 迷宫 + 恶地 + 末城 + 宫殿 + 山庄').toBe(8);
  expect(layout.rects, '文案单行不折行').toBe(1);
  expect(layout.modalScrollable, '面板不得出现纵向滚动').toBe(false);

  await btn.click();
  await expect(page.locator('#mc-toast')).toContainText('已瞬移到祭坛', { timeout: 20_000 });
  await page.waitForFunction(STABLE, null, { timeout: 120_000, polling: 500 });

  const r = await page.evaluate(async () => {
    const M = await import('/src/gen/structures/mystical-site.js');
    const D = await import('/src/gen/structures/mystical-site-data.js');
    const T = await import('/src/gen/structures/mystical-site-terrain.js');
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const pt = M.mysticalSiteTeleportPoint(g.seed);
    const a = M.computeMysticalSiteAnchor(g.seed);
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
      surfaceY: T.mysticalSiteSurfaceYAt(pt.x, pt.z, g.seed, a),
      anchorWx: a.wx, localMax: D.MYSTICAL_SITE_LOCAL_MAX,
      onGround: g.player.physics.onGround,
    };
  });

  expect(Math.abs(r.px - r.pt.x), 'x 落在权威落点附近').toBeLessThanOrEqual(1.5);
  expect(Math.abs(r.pz - r.pt.z), 'z 落在权威落点附近').toBeLessThanOrEqual(1.5);
  expect(r.px, '落点必须在占地东缘之外（不会传进祭坛内部）')
    .toBeGreaterThan(r.anchorWx + r.localMax);
  // 不悬空、不埋土（真判据是脚下实心 + 身体空气 + onGround）
  expect(r.below, '脚下必须是实心（不悬空）').not.toBe(0);
  expect(r.at, '身体所在格必须是空气（不埋土）').toBe(0);
  expect(r.onGround, '必须已落地').toBe(true);
  expect(r.py, 'y 不得低于地表权威+1（低于就是埋进土里）')
    .toBeGreaterThanOrEqual(r.surfaceY + 1);
});
