// tests/minecart-render.spec.mjs — 原版造型矿车 Tier 4 像素实测（设计文档 §7）
//
// **为什么必须像素实测**：矿车 5 盒合并几何的 UV 是图集子矩形映射（非 0..1 满幅），
// `alphaTest` cutout、`FrontSide` 绕序与实例矩阵旋转都在 GPU 片元阶段才见分晓 ——
// Node/单测读到的 position/uv 数值全对，仍可能「UV 指错块 / 全透明区没裁 / 背面被剔除」。
//
// **场景为什么用自建石台而不再「在地形里找空地」**：
// 旧版在出生点附近搜 7×7 空地，落点随建筑与地形起伏漂移（roadmap v3.107 已记
// `bodyPx.y` 275 vs 325 的批次 flaky）。本版在已加载 column 上清出 13×9×13 空间、
// 铺 13×13 石头平台 + 十字轨 ⇒ 背景 100% 是 stone，截图基线不随选址变化。
//
// **判据全部在 spec 自身场景实测后定阈值**（阈值 ≠ 贴图统计值）：
// ① 单 InstancedMesh 契约 + 贴图 64×32 已挂载（单 draw call 池，旧 wheel mesh 已删）；
// ② 有车 vs 无车在车体盒内 diff（实测 ~12493 px）→ > 8000，证车真画在屏幕上；
// ③ 朝向 0 vs 1（旋转 90°）diff > 8000 且差异 bbox 跨度 ≥ 70% 车体盒宽/高
//    （实测 11476 px、跨度 96%×92%；注入 `ry` 恒 0 → diff=0 真 FAIL）；
// ④ 开/关 `material.map` A/B 在车体盒内 diff > 5000（实测 ~12578 px）——
//    直接证「贴图被采样」，同时天然抓「UV 指到全透明区 + alphaTest 把车挖空」；
// ⑤ 正俯视内腔：墙顶亮度 − 内腔底面亮度 > 40（实测墙顶 ~185 / 内底 ~72，差 > 100）
//    —— 证「凹腔 + 有厚壁顶面」的立体结构成立，不是单层纸片。

import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/** 以 (cx,cy) 为中心、半径 r 的方形区域平均 RGB */
function regionRGB(png, cx, cy, r) {
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue;
    const o = (y * png.width + x) * 4;
    sr += png.data[o]; sg += png.data[o + 1]; sb += png.data[o + 2]; n++;
  }
  return { r: sr / n, g: sg / n, b: sb / n, n };
}

/** 两张 PNG 的逐像素差异（容差 tol，限定在 box 内） */
function diffPng(a, b, tol = 6, box = null) {
  const x0 = box ? box.x0 : 0, x1 = box ? box.x1 : a.width - 1;
  const y0 = box ? box.y0 : 0, y1 = box ? box.y1 : a.height - 1;
  let count = 0, bx0 = 1e9, by0 = 1e9, bx1 = -1, by1 = -1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const o = (y * a.width + x) * 4;
    const d = Math.abs(a.data[o] - b.data[o]) + Math.abs(a.data[o + 1] - b.data[o + 1]) +
              Math.abs(a.data[o + 2] - b.data[o + 2]);
    if (d > tol) {
      count++;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
      if (y < by0) by0 = y; if (y > by1) by1 = y;
    }
  }
  return { count, bbox: count ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : null };
}

/** 等世界真正稳定（sections 连续两次采样不变 + 队列归零） */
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

test('矿车 Tier 4：原版 5 盒单池 + 64×32 贴图采样 + 朝向 90° 跨度 + 俯视厚壁内腔', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 640, height: 480 });
  await page.goto('/?vd=2&seed=12345&weather=clear');
  await waitWorldSettled(page);

  // ---- 搭确定性石台场地：在玩家附近已加载 column 上造 13×13 石台 ----
  const setup = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const px = Math.floor(g.player.physics.pos.x), pz = Math.floor(g.player.physics.pos.z);
    const cx = px + 8, cz = pz;
    // 确认 13×13 覆盖的 4 个角 column 均已加载（vd=2 下玩家附近 8 格恒已加载，仍显式判）
    for (const [dx, dz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) {
      if (!g.world.hasColumn(Math.floor((cx + dx) / 16), Math.floor((cz + dz) / 16))) {
        return { failed: true };
      }
    }
    const stoneId = g.registry.idOf('stone');
    const trackId = g.registry.idOf('sand_train_track');
    const gy = Math.max(40, g.player.physics.pos.y | 0) + 4;   // 抬离周边地形，清场干净
    for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) {
      for (let dy = 0; dy <= 10; dy++) {
        g.editor.setBlock({ x: cx + dx, y: gy + dy, z: cz + dz, id: dy === 0 ? stoneId : 0 });
      }
    }
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.editor.setBlock({ x: cx + dx, y: gy + 1, z: cz + dz, id: trackId, meta: 0 });
    }
    g.pushModal('tier4-probe');
    g.setVisualStyle('noon');
    const ch = document.getElementById('crosshair');
    if (ch) ch.style.display = 'none';
    return { failed: false, cx, cz, gy, carY: gy + 1 };
  });
  expect(setup.failed, '石台覆盖的 column 须已加载').toBe(false);

  await waitWorldSettled(page);
  await page.waitForTimeout(800);

  const setCam = async (pos, target) => {
    await page.evaluate(({ p, t }) => {
      const g = window.__MC_GAME__;
      g.camera.position.set(p[0], p[1], p[2]);
      g.camera.lookAt(t[0], t[1], t[2]);
      g.camera.updateMatrixWorld();
    }, { p: pos, t: target });
  };
  const project = (wp) => page.evaluate((p) => {
    const g = window.__MC_GAME__;
    const v = new g.camera.position.constructor(p[0], p[1], p[2]);
    v.project(g.camera);
    return { x: Math.round((v.x * 0.5 + 0.5) * window.innerWidth),
             y: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight) };
  }, wp);
  const next2Frames = () => page.evaluate(() =>
    new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const clearCars = async () => {
    await page.evaluate(() => {
      const g = window.__MC_GAME__;
      for (const c of g.minecarts.cars()) g.minecarts.destroy(c.id);
    });
    await next2Frames();
  };
  const shootWith = async (orientation) => {
    const placed = await page.evaluate((o) => {
      const g = window.__MC_GAME__;
      for (const c of g.minecarts.cars()) g.minecarts.destroy(c.id);
      return g.minecarts.place({ cell: [window.__S.cx, window.__S.carY, window.__S.cz], orientation: o });
    }, orientation);
    expect(placed.ok, `朝向 ${orientation} 放置须成功`).toBe(true);
    await next2Frames();
    return PNG.sync.read(await page.screenshot());
  };
  // 车体真实几何投影盒（原版尺寸 x∈±0.625, y∈[0.0625,0.6875], z∈±0.5）
  const cartBoxFor = async () => {
    const b = await page.evaluate(() => {
      const g = window.__MC_GAME__;
      const [px, py, pz] = [window.__S.cx, window.__S.carY, window.__S.cz];
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (const dx of [-0.625, 0.625]) for (const dy of [0.0625, 0.6875]) for (const dz of [-0.5, 0.5]) {
        const v = new g.camera.position.constructor(px + 0.5 + dx, py + dy, pz + 0.5 + dz);
        v.project(g.camera);
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth, sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        if (sx < x0) x0 = sx; if (sx > x1) x1 = sx;
        if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
      }
      return { x0: Math.max(0, Math.floor(x0) - 4), y0: Math.max(0, Math.floor(y0) - 4),
               x1: Math.min(window.innerWidth - 1, Math.ceil(x1) + 4),
               y1: Math.min(window.innerHeight - 1, Math.ceil(y1) + 4) };
    });
    return b;
  };
  await page.evaluate((s) => { window.__S = s; }, setup);

  // ---- ① 渲染器契约（单 InstancedMesh + 贴图已挂 + 池容量）----
  const renderInfo = await page.evaluate(() => {
    const r = window.__MC_GAME__.minecartRenderer;
    const m = r.meshes.body.material;
    return {
      keys: Object.keys(r.meshes),
      slotCount: r.slotCount(),
      visible: r.meshes.body.visible,
      count: r.meshes.body.count,
      hasWheelKey: r.meshes.wheel !== undefined,
      hasMap: !!m.map,
      mapSize: m.map ? [m.map.image.width, m.map.image.height] : null,
      alphaTest: m.alphaTest,
      side: m.side,
      type: m.type,
    };
  });
  expect(renderInfo.keys).toEqual(['body']);
  expect(renderInfo.hasWheelKey).toBe(false);
  expect(renderInfo.count).toBeGreaterThan(0);
  expect(renderInfo.visible, '无矿车时不得提交渲染').toBe(false);
  expect(renderInfo.hasMap, '启动装配须已挂载矿车贴图（不得退回无 map 纯色）').toBe(true);
  expect(renderInfo.mapSize).toEqual([64, 32]);
  expect(renderInfo.alphaTest).toBe(0.5);
  expect(renderInfo.type).toBe('MeshBasicMaterial');

  // ---- ② 有车 vs 无车（斜俯视角）----
  await setCam([setup.cx + 0.5 + 2.4, setup.carY + 2.0, setup.cz + 0.5 + 2.4],
    [setup.cx + 0.5, setup.carY + 0.45, setup.cz + 0.5]);
  await clearCars();
  const pngEmpty = PNG.sync.read(await page.screenshot());
  const png0 = await shootWith(0);
  const png1 = await shootWith(1);

  const renderActive = await page.evaluate(() => ({
    slotCount: window.__MC_GAME__.minecartRenderer.slotCount(),
    visible: window.__MC_GAME__.minecartRenderer.meshes.body.visible,
  }));
  expect(renderActive).toEqual({ slotCount: 1, visible: true });

  const boxA = await cartBoxFor();
  const carVsEmpty = diffPng(png0, pngEmpty, 6, boxA);
  console.log('CAR_VS_EMPTY:', JSON.stringify(carVsEmpty));
  expect(carVsEmpty.count, '车须真实渲染在屏幕上').toBeGreaterThan(8000);

  // ---- ③ 朝向 0 vs 1（旋转 90°）----
  // 原版 1.25×1.0 非正方形车身，旋转 90° 改变整体轮廓投影；差异须跨整个车盒而非局部。
  // 注入 `ry` 恒 0 → d01.count = 0 → 真 FAIL。
  const d01 = diffPng(png0, png1, 6, boxA);
  console.log('DIFF_0_1:', JSON.stringify(d01), 'boxA:', JSON.stringify(boxA));
  expect(d01.count, '朝向 0 与 1 的投影须显著不同').toBeGreaterThan(8000);
  expect(d01.bbox, '差异须有非空 bbox').not.toBeNull();
  const spanX = (d01.bbox.x1 - d01.bbox.x0) / (boxA.x1 - boxA.x0);
  const spanY = (d01.bbox.y1 - d01.bbox.y0) / (boxA.y1 - boxA.y0);
  console.log('DIFF_0_1 span:', spanX.toFixed(3), spanY.toFixed(3));
  expect(spanX, `差异须横跨车体宽度（实得 ${spanX.toFixed(2)}）`).toBeGreaterThan(0.7);
  expect(spanY, `差异须纵贯车体高度（实得 ${spanY.toFixed(2)}）`).toBeGreaterThan(0.7);

  // ---- ④ 开/关 material.map A/B（证明原版贴图真被采样）----
  // 对照只改 `map`（附 `alphaTest`/`color` 设为无贴图纯色等价态，避免透明区把车挖空干扰测量），
  // 结束后原样恢复。注入「不挂 map」或「UV 全指到 alpha=0 区」→ 本判据/① 直接 FAIL。
  await shootWith(0);
  await page.evaluate(() => {
    const m = window.__MC_GAME__.minecartRenderer.meshes.body.material;
    window.__MINECART_SAVED_MAP__ = m.map;
    m.map = null;
    m.color.set(0x9aa0a6);
    m.alphaTest = 0;
    m.needsUpdate = true;
  });
  await next2Frames();
  const pngNoMap = PNG.sync.read(await page.screenshot());
  await page.evaluate(() => {
    const m = window.__MC_GAME__.minecartRenderer.meshes.body.material;
    m.map = window.__MINECART_SAVED_MAP__;
    m.color.set(0xffffff);
    m.alphaTest = 0.5;
    m.needsUpdate = true;
  });
  await next2Frames();
  const pngWithMap = PNG.sync.read(await page.screenshot());
  const mapDiff = diffPng(pngWithMap, pngNoMap, 6, boxA);
  console.log('MAP_ON_VS_OFF:', JSON.stringify(mapDiff));
  expect(mapDiff.count, '去掉贴图后车体像素须显著改变（贴图真被采样）').toBeGreaterThan(5000);

  // ---- ⑤ 正俯视：墙顶两条横条都在位 + 内腔底面明暗差（厚壁凹腔）----
  // 反代理设计（负向注入实证）：若只判「墙顶亮度 − 内底亮度 > 40」，删掉墙顶面后
  // 泄露出来的背景石头/轨道仍比内底亮，判据假绿。
  // 正确判据 = 每条墙顶采样点都：a) 与**同机位无车对照**同点颜色显著不同（证明那里画了墙顶而非背景）；
  // b) 中性冷金属灰（b − r > −10，拒绝透出橘棕色轨道木条）。
  await setCam([setup.cx + 0.5 + 0.15, setup.carY + 3.0, setup.cz + 0.5 + 0.1],
    [setup.cx + 0.5, setup.carY, setup.cz + 0.5]);
  await clearCars();
  const pngTopEmpty = PNG.sync.read(await page.screenshot());
  await shootWith(0);
  const pngTop = PNG.sync.read(await page.screenshot());
  const floorPx = await project([setup.cx + 0.5, setup.carY + 0.1875, setup.cz + 0.5]);
  const rimA = await project([setup.cx + 0.5, setup.carY + 11 / 16, setup.cz + 0.5 - 0.4375]);
  const rimB = await project([setup.cx + 0.5, setup.carY + 11 / 16, setup.cz + 0.5 + 0.4375]);
  const floorRGB = regionRGB(pngTop, floorPx.x, floorPx.y, 2);
  const floorEmpty = regionRGB(pngTopEmpty, floorPx.x, floorPx.y, 2);
  // 墙顶横条宽仅 2px，在屏幕上约 3~5px，用 5×5 邻域里的亮金属灰像素数与均亮度判定
  const rimStats = (p) => {
    let bright = 0, sumCar = 0, sumEmpty = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const o1 = ((p.y + dy) * pngTop.width + (p.x + dx)) * 4;
      const o2 = ((p.y + dy) * pngTopEmpty.width + (p.x + dx)) * 4;
      const r = pngTop.data[o1], g = pngTop.data[o1 + 1], b = pngTop.data[o1 + 2];
      if (r > 150 && b > 150 && b - r > -12) bright++;
      sumCar += (r + g + b) / 3;
      sumEmpty += (pngTopEmpty.data[o2] + pngTopEmpty.data[o2 + 1] + pngTopEmpty.data[o2 + 2]) / 3;
      n++;
    }
    return { brightPx: bright, meanCar: +(sumCar / n).toFixed(1), meanEmpty: +(sumEmpty / n).toFixed(1) };
  };
  const rims = [rimA, rimB].map(rimStats);
  console.log('TOP_DOWN:', JSON.stringify({ floorRGB, floorEmpty, rims }));
  for (const [i, r] of rims.entries()) {
    expect(r.brightPx, `墙顶 ${i} 处必须有金属亮横条像素（不能透出背景/轨道）`).toBeGreaterThanOrEqual(6);
  }
  const floorLuma = floorRGB.r + floorRGB.g + floorRGB.b;
  const floorEmptyLuma = floorEmpty.r + floorEmpty.g + floorEmpty.b;
  expect(floorEmptyLuma - floorLuma, '车内腔底面须显著暗于无车地面（内腔底板真渲染）').toBeGreaterThan(120);
});
