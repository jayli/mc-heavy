// tests/rail-render.spec.mjs — 轨道薄片 Tier 4 像素实测（2026-12-04）
//
// 权威：docs/superpowers/specs/2026-12-04-rail-attach-simplified-design.md §2.4 / §8
//
// **为什么必须像素实测**：轨道的 6 档形态差异**全在 UV 随 orient 转**——
// 满格水平片的几何旋转不变（bbox 6 档全同），Node 单测能验顶点+UV 反算，
// 但证明不了「GPU 真按 orient 采到了对应的贴图区域」。
//
// ☠️ **判据选型（三条实测教训）**：
// ① **不能只数「有像素」**：直轨与转角的贴图都有铁轨灰，数量判据零判别力。
//    有效判据 = **同一格内不同 orient 的逐像素差**（贴图内容不同 ⇒ 屏幕必须不同）。
// ② **必须冻 noon + 限定取样框**：地形受光、海面波纹每帧推进 ⇒ 不冻则背景基准漂。
// ③ **取样框由 camera.project 算**，不写死屏幕坐标（pitfalls 已记 v3.31 同类坑）。
//
// ⚠️ **本片是零厚度水平片**：从正上方俯视才能看清贴图图案；斜视角会把它压成一条线。
//   故相机取**正上方俯视**（与矿车 spec 的斜对角不同 —— 被测物形态不同）。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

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

/** 区域内「铁轨灰」像素数（灰判定：三通道接近且中等亮度）。 */
function railPixels(png, box) {
  let n = 0;
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const o = (y * png.width + x) * 4;
    const r = png.data[o], g = png.data[o + 1], b = png.data[o + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx - mn < 26 && mx > 40 && mx < 225) n++;
  }
  return n;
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

test('轨道 Tier 4：薄片贴顶面 + 6 档形态在 GPU 上各不相同 + 镂空真生效', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=2&seed=12345');
  await waitWorldSettled(page);

  // ---- 搭隔离场景：清空一片 → 铺 stone 支撑 → 正上方俯视 ----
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
    // 清空 gy+1..gy+8（相机与薄片的空间）
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      for (let dy = 1; dy <= 8; dy++) g.editor.setBlock({ x: ox + dx, y: gy + dy, z: oz + dz, id: 0 });
    }
    // 5×5 全铺 stone 支撑（薄片 solid:false，必须有支撑）
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      g.editor.setBlock({ x: ox + dx, y: gy, z: oz + dz, id: stoneId });
    }
    // 冻结动态源：日夜 / 玩家 / 海面 / 手臂 / viewBob+stepLift
    g.setVisualStyle?.('noon');
    g.pushModal('rail-tier4');
    if (g.dayNight) g.dayNight.update = () => {};
    if (g.ocean?.update) { const o = g.ocean.update.bind(g.ocean); g.ocean.update = (c) => o(c, 0); }
    if (g.player?.viewArm?.mesh) g.player.viewArm.mesh.visible = false;
    if (g.player?.viewWeapon?.node) g.player.viewWeapon.node.visible = false;
    if (g.player?.viewBob) g.player.viewBob.update = () => {};
    if (g.player?._stepLift) g.player._stepLift.update = () => {};
    // ☠️ 准心在**画面正中** = 取样框中心 ⇒ 必须藏（否则 6 档都叠同一个十字，
    //   差分被它稀释）。其余 HUD 在边缘，取样框 ±48px 不碰。
    for (const id of ['crosshair', 'hud', 'hotbar', 'minimap', 'perf-hud', 'coords']) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
    const ch = document.getElementById('crosshair');
    if (ch) ch.style.display = 'none';
    // 正上方俯视被测格（零厚度水平片，斜视会压成线）
    const railY = gy + 1;
    g.camera.position.set(ox + 0.5, railY + 4.0, oz + 0.5);
    g.camera.up.set(0, 0, -1);          // 俯视时 up 取 −Z，屏幕上方 = 世界 −Z（北）
    g.camera.lookAt(ox + 0.5, railY, oz + 0.5);
    g.camera.updateMatrixWorld();
    g.camera.updateProjectionMatrix();
    return { failed: false, ox, oz, gy, railY };
  });
  expect(setup.failed, '须找到可隔离的地面').toBe(false);
  await waitWorldSettled(page);

  /**
   * 铺出指定 shape 的轨道。
   *
   * ☠️ **不能强写 meta**（实测）：`_propagateRailShape` 会按邻居**自动推导**并覆盖它
   *   ⇒ 孤立格无论强写哪档都变 NS ⇒ 6 档渲染全同、两两差 0（判据恒真）。
   *   这是**正确的生产行为**（用户要的自动连接），探针必须顺从它：
   *   **摆出真实邻居布局**让推导自然产出目标档 —— 这样连「连接逻辑」一起验了。
   *
   * 邻居布局（被测格在原点，只铺同层）：
   *   NS: 北+南   EW: 东+西   SE: 东+南   NE: 东+北   NW: 北+西   SW: 南+西
   */
  const NEIGHBORS = {
    NS: [[0, -1], [0, 1]],
    EW: [[1, 0], [-1, 0]],
    SE: [[1, 0], [0, 1]],
    NE: [[1, 0], [0, -1]],
    NW: [[0, -1], [-1, 0]],
    SW: [[0, 1], [-1, 0]],
  };

  async function shootShape(shapeName) {
    const info = await page.evaluate(async ({ name, nbrs }) => {
      const g = window.__MC_GAME__;
      const { ox, oz, gy, railY } = window.__RAIL_S;
      const mod = await import('/src/voxel/rail-shape.js');
      const stoneId = g.registry.idOf('stone');
      const straightId = g.registry.idOf('sand_train_track');
      // 清掉 5×5 内的所有轨道（上一档的邻居会污染本档推导）
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
        const id = g.world.getBlockId(ox + dx, railY, oz + dz);
        if (id !== 0) g.editor.setBlock({ x: ox + dx, y: railY, z: oz + dz, id: 0 });
      }
      // 先铺邻居（各带支撑），再铺被测格 —— 被测格的推导此时能看到全部邻居
      for (const [dx, dz] of nbrs) {
        if (!g.world.isSolid(ox + dx, gy, oz + dz)) {
          g.editor.setBlock({ x: ox + dx, y: gy, z: oz + dz, id: stoneId });
        }
        g.editor.setBlock({ x: ox + dx, y: railY, z: oz + dz, id: straightId, meta: 0 });
      }
      g.editor.setBlock({ x: ox, y: railY, z: oz, id: straightId, meta: 0 });
      const shape = mod.shapeOfMeta(g.world.getBlockMeta(ox, railY, oz));
      const shapeNameOf = Object.entries(mod.RAIL_SHAPE).find(([, v]) => v === shape)?.[0];
      return { want: name, got: shapeNameOf, block: g.registry.nameOf(g.world.getBlockId(ox, railY, oz)) };
    }, { name: shapeName, nbrs: NEIGHBORS[shapeName] });
    // 等 remesh 收敛（否则截到旧几何）
    await page.evaluate(() => new Promise((r) => {
      let n = 0;
      const tick = () => { if (++n > 12) return r(); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }));
    await waitWorldSettled(page);
    const png = PNG.sync.read(await page.screenshot());
    return { png, info };
  }

  // 把 setup 存到 window 供 evaluate 用
  await page.evaluate((s) => { window.__RAIL_S = s; }, setup);

  // ☠️ **取样框按真实截图尺寸算，不写死分辨率**（实测视口 1280×720，
  //   写死 640×480 会把框落在画面左上角的地形上 ⇒ 6 档读数全同、判据恒真）。
  //   被测格在屏幕正中（相机正对它），取中心 ±48px 覆盖整格且不碰 HUD。
  const probe = PNG.sync.read(await page.screenshot());
  const W = probe.width, H = probe.height;
  // ☠️ **框由 camera.project 实测格边界算**，不拍脑袋 ±48：
  //   邻居轨道也在画面里，框若越出中心格就会把邻居的变化算进差分（判别力被稀释）。
  const cellBox = await page.evaluate(({ w, h }) => {
    const g = window.__MC_GAME__;
    const { ox, oz, railY } = window.__RAIL_S;
    const proj = (x, y, z) => {
      const v = new (g.camera.position.constructor)(x, y, z);
      v.project(g.camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
    };
    const a = proj(ox, railY + 1 / 16, oz);
    const b = proj(ox + 1, railY + 1 / 16, oz + 1);
    return { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  }, { w: W, h: H });
  // 内缩 3px 避开格边界（相邻格的像素不进来）
  const box = {
    x0: Math.ceil(Math.min(cellBox.ax, cellBox.bx)) + 3,
    x1: Math.floor(Math.max(cellBox.ax, cellBox.bx)) - 3,
    y0: Math.ceil(Math.min(cellBox.ay, cellBox.by)) + 3,
    y1: Math.floor(Math.max(cellBox.ay, cellBox.by)) - 3,
  };
  console.log('[rail-tier4] 取样框（camera.project 实测）:', JSON.stringify(box),
    '格屏幕尺寸', Math.abs(cellBox.bx - cellBox.ax).toFixed(1) + 'px');

  // ---- 基线：无轨道（只有 stone 支撑面）----
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const { ox, oz, railY } = window.__RAIL_S;
    g.editor.setBlock({ x: ox, y: railY, z: oz, id: 0 });
  });
  await waitWorldSettled(page);
  const bare = PNG.sync.read(await page.screenshot());
  const bareRail = railPixels(bare, box);

  const shots = {};
  for (const name of ['NS', 'EW', 'SE', 'NE', 'NW', 'SW']) {
    shots[name] = await shootShape(name);
  }

  // ☠️ 前置：自动推导必须真的产出了目标档（否则 6 档全同、下面判据恒真）
  for (const [k, v] of Object.entries(shots)) {
    expect(v.info.got, `${k} 档的邻居布局必须推导出 ${k}（实测 got=${v.info.got}）`).toBe(k);
  }

  const counts = {};
  for (const [k, v] of Object.entries(shots)) counts[k] = railPixels(v.png, box);
  const vsBare = {};
  for (const [k, v] of Object.entries(shots)) vsBare[k] = diffPng(bare, v.png, 6, box);
  // 6 档两两差
  const pairs = {};
  const names = Object.keys(shots);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      pairs[`${names[i]}-${names[j]}`] = diffPng(shots[names[i]].png, shots[names[j]].png, 6, box);
    }
  }
  console.log('[rail-tier4] 铁轨灰像素:', JSON.stringify(counts), '基线', bareRail);
  console.log('[rail-tier4] 各档 vs 无轨道:', JSON.stringify(vsBare));
  console.log('[rail-tier4] 两两差:', JSON.stringify(pairs));

  // ① 每档都必须真的画出来了（相对无轨道基线有显著差异）
  //    ⚠️ 这条抓「薄片没上屏」；只数灰像素会被 stone 背景蒙混。
  for (const [k, d] of Object.entries(vsBare)) {
    expect(d, `${k} 档必须相对无轨道基线有像素差（薄片真上屏）`).toBeGreaterThan(50);
  }

  // ② 直轨两档必须不同（NS vs EW = 贴图转 90°）
  expect(pairs['NS-EW'], 'NS 与 EW 必须不同（orient 真的转了 UV）').toBeGreaterThan(50);

  // ③ 四个转角档两两必须不同（这是「6 档映射」的核心判据）
  //    ☠️ 若 orient 映射错（如照抄原版 y 值把 SW/NE 弄反），
  //    某两档会渲染成同一图案 ⇒ 该对差为 0 ⇒ 本条红。
  for (const k of ['SE-NE', 'SE-NW', 'SE-SW', 'NE-NW', 'NE-SW', 'NW-SW']) {
    expect(pairs[k], `转角 ${k} 必须渲染成不同图案`).toBeGreaterThan(50);
  }

  // ④ 直轨 vs 转角必须不同（两张贴图内容不同）
  for (const k of ['NS-SE', 'EW-SE']) {
    expect(pairs[k], `${k} 直轨与转角贴图不同`).toBeGreaterThan(50);
  }

  // ⑤ 镂空真生效：轨道格的灰像素数必须**少于**满格 stone 基线
  //    （贴图 112/256 全透明 ⇒ 透明处露出下方 stone，但铁轨灰只占一部分）
  //    ⚠️ 这条是「cullMode 退回 opaque」的防线：那时整片不透明 ⇒ 灰像素暴涨。
  const bareArea = (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);
  for (const [k, n] of Object.entries(counts)) {
    expect(n, `${k} 档铁轨灰不得占满取样框（镂空须生效）`).toBeLessThan(bareArea * 0.92);
  }
});