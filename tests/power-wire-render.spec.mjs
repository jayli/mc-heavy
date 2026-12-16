// tests/power-wire-render.spec.mjs — 开关 / 引线 Tier 4 像素实测（2026-12-16）
//
// 权威：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §3 / §8
//
// **为什么必须像素实测**：引线 off（暗红 #4c0505 级）与 on（亮红 #f01814 级）的差别，
// 以及开关 off/on 手柄的差别，**全在贴图内容**里 —— Node 单测能验「faces-data 指向了
// 不同的 tile」「烘焙均值冻结」，但证明不了「GPU 真的把两张图采到了屏幕上」。
//
// ☠️ 判据选型（照 rail-render.spec.mjs 的三条实测教训）：
//   ① 不能只数「有红色像素」：暗红与亮红都有红色 ⇒ 无判别力。有效判据 = **同一格
//      off 与 on 两次截图的逐像素差** + 变化像素上 R 通道的均值差。
//   ② 必须冻 noon + 藏 HUD/准心 + 限定取样框（同 rail-render 手法）。
//   ③ 取样框由 camera.project 实测格边界算，不写死屏幕坐标。
//
// ⚠️ 引线是零厚度水平片（贴顶面 y=1/16），必须**正上方俯视**才看得清贴图。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/** 区域内「红主导像素」（R 比 G/B 都高且差 > 阈值）的均色与计数 */
function redStats(png, box) {
  let n = 0, r = 0, g = 0, b = 0;
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const o = (y * png.width + x) * 4;
    const R = png.data[o], G = png.data[o + 1], B = png.data[o + 2];
    if (R - G > 14 && R - B > 14) { n++; r += R; g += G; b += B; }
  }
  if (n === 0) return { n: 0, r: 0, g: 0, b: 0 };
  return { n, r: r / n, g: g / n, b: b / n };
}

/** 区域内两图逐像素差（三通道和 > tol 计 1） */
function diffPng(a, b, tol = 6, box = null) {
  const x0 = box ? box.x0 : 0, x1 = box ? box.x1 : a.width - 1;
  const y0 = box ? box.y0 : 0, y1 = box ? box.y1 : a.height - 1;
  let count = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const o = (y * a.width + x) * 4;
    const d = Math.abs(a.data[o] - b.data[o]) + Math.abs(a.data[o + 1] - b.data[o + 1])
            + Math.abs(a.data[o + 2] - b.data[o + 2]);
    if (d > tol) count++;
  }
  return count;
}

/** 变化像素（两图差 > tol）上的 R 通道与红光均值的比较（只看变了的那批像素） */
function changedMeanRedness(a, b, tol = 20, box) {
  let n = 0, ra = 0, rb = 0, redA = 0, redB = 0;
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const o = (y * a.width + x) * 4;
    const d = Math.abs(a.data[o] - b.data[o]) + Math.abs(a.data[o + 1] - b.data[o + 1])
            + Math.abs(a.data[o + 2] - b.data[o + 2]);
    if (d > tol) {
      n++;
      ra += a.data[o]; rb += b.data[o];
      redA += a.data[o] - a.data[o + 1]; redB += b.data[o] - b.data[o + 1];
    }
  }
  if (n === 0) return { n: 0, ra: 0, rb: 0, redA: 0, redB: 0 };
  return { n, ra: ra / n, rb: rb / n, redA: redA / n, redB: redB / n };
}

/** 变化像素（两图差 > tol）上的 R 通道均值（只看变了的那批像素） */
function changedMeanR(a, b, tol = 20, box) {
  let n = 0, ra = 0, rb = 0;
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const o = (y * a.width + x) * 4;
    const d = Math.abs(a.data[o] - b.data[o]) + Math.abs(a.data[o + 1] - b.data[o + 1])
            + Math.abs(a.data[o + 2] - b.data[o + 2]);
    if (d > tol) { n++; ra += a.data[o]; rb += b.data[o]; }
  }
  if (n === 0) return { n: 0, ra: 0, rb: 0 };
  return { n, ra: ra / n, rb: rb / n };
}

async function waitWorldSettled(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const s = g.scheduler.stats();
    const sections = g.renderStats().sections;
    const prev = window.__MC_STABLE_PREV__;
    window.__MC_STABLE_PREV__ = sections;
    return prev === sections &&
      s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0 &&
      s.pendingMesh === 0 && s.lightInflight === 0 && s.lightQueued === 0 && s.uploadQueue === 0;
  }, null, { timeout: 90_000, polling: 500 });
}

/** 按 camera.project 实测某格在屏幕上的取样框（内缩 pad px） */
async function cellBoxOf(page, w, h, cell, pad = 3) {
  const cb = await page.evaluate(({ w, h, cell }) => {
    const g = window.__MC_GAME__;
    const proj = (x, y, z) => {
      const v = new (g.camera.position.constructor)(x, y, z);
      v.project(g.camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
    };
    const a = proj(cell.x, cell.y, cell.z);
    const b = proj(cell.x + 1, cell.y, cell.z + 1);
    return { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  }, { w, h, cell });
  return {
    x0: Math.ceil(Math.min(cb.ax, cb.bx)) + pad,
    x1: Math.floor(Math.max(cb.ax, cb.bx)) - pad,
    y0: Math.ceil(Math.min(cb.ay, cb.by)) + pad,
    y1: Math.floor(Math.max(cb.ay, cb.by)) - pad,
  };
}

test('开关引线 Tier 4：引线 off 暗红 vs on 亮红在 GPU 上可区分；开关 off vs on 可区分', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');
  await waitWorldSettled(page);

  // ---- 搭隔离场景（同 rail-render.spec.mjs 手法）----
  const setup = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const px = Math.floor(g.player.physics.pos.x), pz = Math.floor(g.player.physics.pos.z);
    let spot = null;
    for (let ox = px + 2; ox <= px + 20 && !spot; ox++) {
      for (let oz = pz - 12; oz <= pz + 12 && !spot; oz++) {
        let gy = null;
        for (let y = 90; y > -32; y--) { if (g.world.getBlockId(ox, y, oz) !== 0) { gy = y; break; } }
        if (gy === null || !g.world.isSolid(ox, gy, oz)) continue;
        let okAll = true;
        for (let dx = -2; dx <= 2 && okAll; dx++) for (let dz = -2; dz <= 2 && okAll; dz++) {
          if (!g.world.hasColumn(Math.floor((ox + dx) / 16), Math.floor((oz + dz) / 16))) okAll = false;
        }
        if (okAll) spot = { ox, oz, gy };
      }
    }
    if (!spot) return { failed: true };
    const { ox, oz, gy } = spot;
    const stoneId = g.registry.idOf('stone');
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      for (let dy = 1; dy <= 8; dy++) g.editor.setBlock({ x: ox + dx, y: gy + dy, z: oz + dz, id: 0 });
    }
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      g.editor.setBlock({ x: ox + dx, y: gy, z: oz + dz, id: stoneId });
    }
    // 冻动态源（照 rail-render.spec.mjs）
    g.setVisualStyle?.('noon');
    g.pushModal('power-tier4');
    if (g.dayNight) g.dayNight.update = () => {};
    if (g.ocean?.update) { const o = g.ocean.update.bind(g.ocean); g.ocean.update = (c) => o(c, 0); }
    if (g.player?.viewArm?.mesh) g.player.viewArm.mesh.visible = false;
    if (g.player?.viewWeapon?.node) g.player.viewWeapon.node.visible = false;
    if (g.player?.viewBob) g.player.viewBob.update = () => {};
    if (g.player?._stepLift) g.player._stepLift.update = () => {};
    for (const id of ['crosshair', 'hud', 'hotbar', 'minimap', 'perf-hud', 'coords']) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
    // 正上方俯视被测区：引线在 wireY，开关在 switch 格（wire 格南侧一格）
    const wireY = gy + 1;
    // 相机对 (ox+0.5, oz+1.0)，覆盖 3 格宽（西/中/东引线 + 南侧开关）
    g.camera.position.set(ox + 0.5, wireY + 4.2, oz + 1.0);
    g.camera.up.set(0, 0, -1);
    g.camera.lookAt(ox + 0.5, wireY, oz + 1.0);
    g.camera.updateMatrixWorld();
    g.camera.updateProjectionMatrix();
    return { failed: false, ox, oz, gy, wireY };
  });
  expect(setup.failed, '须找到可隔离的地面').toBe(false);
  await waitWorldSettled(page);
  await page.evaluate((s) => { window.__POWER_S = s; }, setup);

  /**
   * 摆布局：三格引线（西/中/东）+ 南侧一个关态开关，然后按需拨开开关。
   * ☠️ **不能直接写 power_wire_on**：PowerSystem 会在下一帧按「没有开着的开关」
   *   把它结算回 off（实测：两次截图逐像素全同）。必须走真实开关路径。
   */
  async function placeLayout(powered) {
    await page.evaluate(async ({ powered }) => {
      const g = window.__MC_GAME__;
      const { ox, oz, wireY } = window.__POWER_S;
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
        const y = wireY;
        if (g.world.getBlockId(ox + dx, y, oz + dz) !== 0) g.editor.setBlock({ x: ox + dx, y, z: oz + dz, id: 0 });
      }
      const wireId = g.registry.idOf('power_wire');
      const swId = g.registry.idOf('power_switch');
      for (const dx of [-1, 0, 1]) g.editor.setBlock({ x: ox + dx, y: wireY, z: oz, id: wireId });
      g.editor.setBlock({ x: ox, y: wireY, z: oz + 1, id: swId });
      // 先结算一次（掩码 / 引线状态）
      g.power?.resolveDirty?.();
      if (powered) {
        // 真实拨开关：off → on（同时切开关贴图与引线 on/off）
        g.power.toggleSwitch(ox, wireY, oz + 1);
      }
    }, { powered });
    // 等 remesh 收敛
    await page.evaluate(() => new Promise((r) => {
      let n = 0;
      const tick = () => { if (++n > 12) return r(); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }));
    await waitWorldSettled(page);
    return PNG.sync.read(await page.screenshot());
  }

  // ============ ① 引线 off vs on（同一开关拨动前后） ============
  const offWire = await placeLayout(false);
  const onWire = await placeLayout(true);

  const W = offWire.width, H = offWire.height;
  const wireBox = await cellBoxOf(page, W, H, { x: setup.ox, y: setup.wireY, z: setup.oz });
  console.log('[power-tier4] 引线取样框:', JSON.stringify(wireBox));

  const wireDiff = diffPng(offWire, onWire, 20, wireBox);
  const ch = changedMeanR(offWire, onWire, 20, wireBox);
  const offRed = redStats(offWire, wireBox);
  const onRed = redStats(onWire, wireBox);
  console.log('[power-tier4] 引线 off/on 变化像素:', wireDiff,
    '变化均值 R:', ch.ra.toFixed(1), '→', ch.rb.toFixed(1),
    'off 红像素:', JSON.stringify(offRed), 'on 红像素:', JSON.stringify(onRed));

  // ① 引线 on/off 在 GPU 上真的不同（贴图换对了）
  expect(wireDiff, '引线 off 与 on 必须相对点击有显著像素变化（贴图真的换了）').toBeGreaterThan(40);
  // ② on 比 off 更亮红（变化像素的 R 均值显著抬升）
  expect(ch.n, '有变化像素可测 R 均值').toBeGreaterThan(40);
  expect(ch.rb - ch.ra, 'on 的 R 通道必须显著高于 off（亮红 vs 暗红）').toBeGreaterThan(40);
  // ③ off 是暗红不是灰（红主导、且三通道差明显）
  expect(offRed.n, 'off 应有红主导像素（暗红不是灰）').toBeGreaterThan(10);
  expect(offRed.r - offRed.g, 'off 红主导（R−G 明显）').toBeGreaterThan(14);

  // ============ ② 开关 off vs on（南侧看：立体把手凸出在 +Z 方向）============
  // 2026-12-16 用户第二轮：把手是**立体几何**（斜置杆，凸出方块 +Z 面）→
  // 相机拿到南侧平视，既看方块本体也看凸出部分。
  await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    const { ox, oz, wireY } = s;
    g.camera.position.set(ox + 0.5, wireY + 0.55, oz + 1 + 2.2);
    g.camera.up.set(0, 1, 0);
    g.camera.lookAt(ox + 0.5, wireY + 0.5, oz + 1);
    g.camera.updateMatrixWorld();
    g.camera.updateProjectionMatrix();
  }, setup);
  const offSide = await placeLayout(false);
  const onSide = await placeLayout(true);

  // +Z 面四角投影的取样框（相机从南看，面离相机最近，用四角实测）
  const switchBox = await page.evaluate(({ w, h, s }) => {
    const g = window.__MC_GAME__;
    const { ox, oz, wireY } = s;
    const V = g.camera.position.constructor;
    const pts = [];
    for (const dx of [0, 1]) for (const dy of [0, 1]) {
      const v = new V(ox + dx, wireY + dy, oz + 1 + 1);
      v.project(g.camera);
      pts.push({ x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h });
    }
    const pad = 2;
    return {
      x0: Math.ceil(Math.min(...pts.map((p) => p.x))) + pad,
      x1: Math.floor(Math.max(...pts.map((p) => p.x))) - pad,
      y0: Math.ceil(Math.min(...pts.map((p) => p.y))) + pad,
      y1: Math.floor(Math.max(...pts.map((p) => p.y))) - pad,
    };
  }, { w: offSide.width, h: offSide.height, s: setup });
  console.log('[power-tier4] 开关取样框（+Z 面）:', JSON.stringify(switchBox));

  const swDiff = diffPng(offSide, onSide, 20, switchBox);
  const swCh = changedMeanRedness(offSide, onSide, 20, switchBox);
  console.log('[power-tier4] 开关 off/on 变化像素:', swDiff,
    '变化均值 R:', swCh.ra.toFixed(1), '→', swCh.rb.toFixed(1),
    '红度 R−G:', swCh.redA.toFixed(1), '→', swCh.redB.toFixed(1));

  // ④ 开关 on/off 在 GPU 上真的不同，且 on 态红度（R−G）显著抬升（扳手翻转 + 染红）
  expect(swDiff, '开关 off 与 on 必须相对点击有显著像素变化（扳手翻转 + 染红）').toBeGreaterThan(20);
  expect(swCh.n, '开关有变化像素可测红度').toBeGreaterThan(20);
  expect(swCh.redB - swCh.redA, '开关 on 的红度（R−G）必须显著高于 off').toBeGreaterThan(20);

  // ⑤ 立体把手凸出方块外：取「凸出区」（z ∈ 方块 +Z 面到 +0.42）的取样框，off/on 必有差异
  //    （若把手退回成贴图贴合在面上，这个区域无几何 → off/on 无差异 → 红）
  const protrudeBox = await page.evaluate(({ w, h, s }) => {
    const g = window.__MC_GAME__;
    const { ox, oz, wireY } = s;
    const V = g.camera.position.constructor;
    const pts = [];
    for (const dx of [0.3, 0.7]) for (const dy of [0, 1]) for (const dz of [1.0, 1.42]) {
      // 世界坐标：x = ox+dx, y = wireY+dy, z = (oz+1) + dz  ⇒ 方块南面在 dz=1（即 oz+2）
      const v = new V(ox + dx, wireY + dy, oz + 1 + dz);
      v.project(g.camera);
      pts.push({ x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h });
    }
    const pad = 0;
    return {
      x0: Math.ceil(Math.min(...pts.map((p) => p.x))) + pad,
      x1: Math.floor(Math.max(...pts.map((p) => p.x))) - pad,
      y0: Math.ceil(Math.min(...pts.map((p) => p.y))) + pad,
      y1: Math.floor(Math.max(...pts.map((p) => p.y))) - pad,
    };
  }, { w: offSide.width, h: offSide.height, s: setup });
  const protrudeDiff = diffPng(offSide, onSide, 20, protrudeBox);
  console.log('[power-tier4] 凸出区(z 方块外) off/on 变化像素:', protrudeDiff, JSON.stringify(protrudeBox));
  expect(protrudeDiff, '立体把手必须凸出方块外（凸出区 off/on 应有像素差异）').toBeGreaterThan(10);
});
