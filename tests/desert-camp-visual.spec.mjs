import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/**
 * tests/desert-camp-visual.spec.mjs — 沙漠兵营地带 Tier 4 像素实测（P6）
 *
 * 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.11 / §5
 * 计划：docs/superpowers/plans/2026-11-29-desert-camp-visual.md
 *
 * ## 三条主判据
 *   ① **台地在画面上可辨** —— ⚠️ 必须量**纹理方差**而不是均值差：实测
 *      `chiseled_sandstone` 与 desert `sand` 的均值色距**仅 9**（几乎同色），
 *      均值判据在这个色距下零判别力（「有差异」恒真）。判别力来自雕花图案 ≠ 沙粒噪声。
 *   ② **11 座建筑上屏** —— 逐件用真实 camera.project 算屏幕位置，验非天空像素。
 *   ③ **夜里火把亮** —— emissive 生效（漏 emissive 会让夜里营地全黑，而格数判据全绿）。
 *
 * ## 夹具口径（照 tests/cloud-softness.spec.mjs，逐条都是实测教训）
 *   · 取样点由**真实 camera.project** 算，不写死屏幕坐标（wet-surface 那轮写死取到了天空）；
 *   · **隐藏全部 HUD**（perf-hud 半透明黑底会造跟随屏幕的假暗区）；
 *   · **pushModal 停帧循环**后再手动 renderer.render（否则相机被帧循环覆盖）；
 *   · **避开 lookAt 退化**：俯/仰视 up=(0,0,-1)，水平视线 up=(0,1,0)；
 *   · `?style=noon&weather=clear` 冻昼夜与天气；相机手动摆位 ⇒ viewBob/stepLift/玩家下落不参与。
 */

const URL = '/?vd=4&seed=12345&style=noon&weather=clear&skybox=0';
/** 天空纯色（skybox=0）：0x87ceeb */
const SKY = [135, 206, 235];
const SKY_TOL = 30;

function isSky(png, x, y) {
  const o = (y * png.width + x) * 4;
  return Math.abs(png.data[o] - SKY[0]) <= SKY_TOL
    && Math.abs(png.data[o + 1] - SKY[1]) <= SKY_TOL
    && Math.abs(png.data[o + 2] - SKY[2]) <= SKY_TOL;
}

/** 区域三通道均值亮度 */
function regionLuma(png, cx, cy, r) {
  let sum = 0, n = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue;
      const o = (y * png.width + x) * 4;
      sum += (png.data[o] + png.data[o + 1] + png.data[o + 2]) / 3;
      n++;
    }
  }
  return n ? sum / n : NaN;
}

/**
 * 区域亮度**标准差**（纹理判别力的核心）。
 * ⚠️ 台地与沙地均值几乎相同（色距 9），但雕花图案的**明暗起伏**与沙粒噪声不同。
 */
function regionStdDev(png, cx, cy, r) {
  const vals = [];
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue;
      const o = (y * png.width + x) * 4;
      vals.push((png.data[o] + png.data[o + 1] + png.data[o + 2]) / 3);
    }
  }
  if (!vals.length) return NaN;
  const m = vals.reduce((a, b) => a + b, 0) / vals.length;
  return Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length);
}

async function waitWorldSettled(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const s = g.scheduler.stats();
    const sections = g.renderStats().sections;
    const prev = window.__MC_CAMP_PREV__;
    window.__MC_CAMP_PREV__ = sections;
    return prev === sections && s.genInflight === 0 && s.meshInflight === 0
      && s.meshQueued === 0 && s.pendingMesh === 0 && s.uploadQueue === 0;
  }, null, { timeout: 120_000, polling: 500 });
}

/** 取营地锚点 + 11 座落位（浏览器侧算，与 GEN 同一份纯函数） */
async function campInfo(page) {
  return page.evaluate(async () => {
    const M = await import('/src/gen/structures/desert-camp.js');
    const L = await import('/src/gen/structures/desert-camp-layout.js');
    const D = await import('/src/gen/structures/desert-camp-data.js');
    const g = window.__MC_GAME__;
    const a = M.computeDesertCampAnchor(g.seed);
    return { anchor: a, placements: L.computeDesertCampPlacements(a), HALF: D.DESERT_CAMP_HALF };
  });
}

/** 摆相机 + 停帧循环 + 隐藏 HUD + 手动渲染，返回截图与取样点换算函数所需的投影 */
async function shoot(page, cam) {
  await page.evaluate((cam) => {
    const g = window.__MC_GAME__;
    g.pushModal('tier4-desert-camp');
    for (const el of document.querySelectorAll('#hud-root > *, #crosshair, #settings-btn')) {
      el.style.display = 'none';
    }
    g.camera.up.set(cam.up[0], cam.up[1], cam.up[2]);
    g.camera.position.set(cam.pos[0], cam.pos[1], cam.pos[2]);
    g.camera.lookAt(cam.at[0], cam.at[1], cam.at[2]);
    g.camera.updateMatrixWorld();
    g.camera.updateProjectionMatrix();
    g.renderer.render(g.scene, g.camera);
  }, cam);
  await page.waitForTimeout(400);
  const png = PNG.sync.read(await page.screenshot());
  return png;
}

/** 世界点 → 屏幕像素（真实 camera.project，不写死坐标） */
async function project(page, wx, wy, wz) {
  return page.evaluate(([wx, wy, wz]) => {
    const g = window.__MC_GAME__;
    const v = new (g.camera.position.constructor)(wx, wy, wz);
    v.project(g.camera);
    return {
      x: Math.round((v.x * 0.5 + 0.5) * window.innerWidth),
      y: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight),
      z: v.z,
    };
  }, [wx, wy, wz]);
}

test('沙漠兵营 Tier 4：台地纹理可辨 + 11 座上屏 + 夜里火把亮', async ({ page }) => {
  test.setTimeout(500_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.__MC_BOOT__?.rendererReady === true, null, { timeout: 60_000 });
  await waitWorldSettled(page);

  const info = await campInfo(page);
  expect(info.anchor, 'seed 12345 应有营地锚点').not.toBeNull();
  const a = info.anchor;
  // 传送玩家到营地（让 column 加载 + 阴影相机覆盖）
  await page.evaluate(([x, y, z]) => window.__MC_GAME__._teleportTo(x, y, z),
    [a.wx + 0.5, a.floorY + 2, a.wz + 0.5]);
  await waitWorldSettled(page);
  await page.waitForTimeout(1500);

  // ── 判据①：台地纹理可辨（方差比，不是均值差）──
  //
  // ⚠️ **两个取样区必须在同一机位、同一张截图里**（实测踩过）：
  //    初版把外景取样点放在营地外 75 格，而 vd=4 视距只 64 格
  //    ⇒ 那片 column 未加载，渲染为空（纯色）⇒ stdDev=0，比值变成 1.5e13 的假数据。
  //    改为一个斜俯视机位同时看到【内圈铺地】与【缓坡外自然沙地】。
  //
  // ⚠️ **相机高度受 far 裁剪面限制**（实测踩过）：far = (vd+2)×16×1.5 = **144**（vd=4），
  //    h=130 的俯视机位加上水平偏移后超出 far ⇒ 画面全空（stdDev=0 / luma=天空色）。
  //    实测 h=20/40/70 都有内容（std 38~50），h=130 为空。故取 **h=70**。
  // ⚠️ 两个取样区相距不能太远（否则需抬高相机 → 撞 far）：
  //    内圈 (-40,0) 与缓坡外 (+HALF+8,0) 相距 93 格，h=70 的 70° FOV 刚好容得下。
  const innerTarget = [a.wx - 40, a.floorY + 1, a.wz];
  const outerTarget = [a.wx + info.HALF + 8, a.floorY + 1, a.wz];
  const topCam = {
    pos: [a.wx + 5 + 0.5, a.floorY + 70, a.wz + 0.5],
    at: [a.wx + 5 + 0.5, a.floorY, a.wz + 0.5],
    up: [0, 0, -1],
  };
  const pngTop = await shoot(page, topCam);
  const pInner = await project(page, ...innerTarget);
  const pOuter = await project(page, ...outerTarget);
  const stdInner = regionStdDev(pngTop, pInner.x, pInner.y, 8);
  const lumaInner = regionLuma(pngTop, pInner.x, pInner.y, 8);
  const stdOuter = regionStdDev(pngTop, pOuter.x, pOuter.y, 8);
  const lumaOuter = regionLuma(pngTop, pOuter.x, pOuter.y, 8);

  console.log('CAMP TEXTURE', JSON.stringify({
    inner: { std: +stdInner.toFixed(2), luma: +lumaInner.toFixed(2), pt: pInner },
    outer: { std: +stdOuter.toFixed(2), luma: +lumaOuter.toFixed(2), pt: pOuter },
    stdRatio: +(stdInner / stdOuter).toFixed(3),
    lumaDiff: +Math.abs(lumaInner - lumaOuter).toFixed(2),
  }));

  // ── 判据②：11 座上屏（远景斜上方机位）──
  const farCam = {
    pos: [a.wx - 90, a.floorY + 70, a.wz - 90],
    at: [a.wx + 0.5, a.floorY + 10, a.wz + 0.5],
    up: [0, 1, 0],
  };
  const pngFar = await shoot(page, farCam);
  const onScreen = [];
  for (const p of info.placements) {
    // 取该件 bbox 中心、半高处（建筑实体内）
    const wx = (p.loX + p.hiX) / 2, wz = (p.loZ + p.hiZ) / 2;
    const wy = p.floorY + 3;
    const pt = await project(page, wx, wy, wz);
    if (pt.x < 8 || pt.y < 8 || pt.x >= pngFar.width - 8 || pt.y >= pngFar.height - 8) {
      onScreen.push({ type: p.type, visible: false, why: 'offscreen', pt });
      continue;
    }
    // 邻域 5×5 里非天空像素占比
    let solid = 0, n = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        n++;
        if (!isSky(pngFar, pt.x + dx, pt.y + dy)) solid++;
      }
    }
    onScreen.push({ type: p.type, visible: solid / n > 0.5, ratio: +(solid / n).toFixed(2), pt });
  }
  console.log('CAMP ONSCREEN', JSON.stringify(onScreen));

  // ── 判据③：夜里火把亮 ──
  // 找一个火把世界坐标（从产物里读，不猜）
  const torchPt = await page.evaluate(async ([ax, az, fy]) => {
    const { loadStructure } = await import('/src/gen/structures/structure-json.js');
    const L = await import('/src/gen/structures/desert-camp-layout.js');
    const M = await import('/src/gen/structures/desert-camp.js');
    const g = window.__MC_GAME__;
    const a = M.computeDesertCampAnchor(g.seed);
    for (const p of L.computeDesertCampPlacements(a)) {
      const d = await loadStructure(p.type);
      for (const b of d.blocks) {
        if (b.type !== 'torch' && b.type !== 'wall_torch') continue;
        return { x: p.wx + b.x, y: p.floorY + b.y - 1, z: p.wz + b.z, type: p.type };
      }
    }
    return null;
  }, [a.wx, a.wz, a.floorY]);
  console.log('CAMP TORCH', JSON.stringify(torchPt));
  expect(torchPt, '产物里应有火把').not.toBeNull();

  // 夜景：切 night 档（dayNight 的 style 参数），取火把处与对照处亮度。
  // ⚠️ 相机贴近火把（3 格外水平视线），up=(0,1,0) 避 lookAt 退化。
  const nightCam = {
    pos: [torchPt.x + 3.5, torchPt.y + 0.5, torchPt.z + 0.5],
    at: [torchPt.x + 0.5, torchPt.y + 0.5, torchPt.z + 0.5],
    up: [0, 1, 0],
  };
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    // 切夜景：直接设 dayNight 的时间参数（style=night 的等效运行期入口）
    if (typeof g.setVisualStyle === 'function') g.setVisualStyle('night');
    else if (g.dayNight?.setStyle) g.dayNight.setStyle('night');
  });
  await page.waitForTimeout(1200);
  const pngNight = await shoot(page, nightCam);
  const pTorch = await project(page, torchPt.x + 0.5, torchPt.y + 0.5, torchPt.z + 0.5);
  const lumaTorch = regionLuma(pngNight, pTorch.x, pTorch.y, 4);

  // ⚠️ **对照必须是「同一点藏掉 emissive 后再量」**（A/B），不是「火把 vs 远处」：
  //    实测踩过 —— 藏掉火把那一格后亮度 207.63 → 136.38（周围火把仍照亮），
  //    藏掉 12 格内全部 emissive 后仍 35.68（远处仍贡献）⇒ 与「远处对照 5.42」比恒 >5，
  //    判据**零判别力**（memory 记的「发光判据被宿主淹没」）。
  //    改为同点 A/B：藏掉取样点周围 12 格内全部 emissive，量同一屏幕点。
  const hidden = await page.evaluate((t) => {
    const g = window.__MC_GAME__;
    const em = new Set(['torch', 'wall_torch', 'lantern', 'campfire', 'glowstone',
      'hanging_lamp', 'ochre_froglight']);
    const changes = [];
    for (let dx = -12; dx <= 12; dx++) {
      for (let dy = -6; dy <= 8; dy++) {
        for (let dz = -12; dz <= 12; dz++) {
          const x = t.x + dx, y = t.y + dy, z = t.z + dz;
          const id = g.world.getBlockId(x, y, z);
          if (id && em.has(g.registry.nameOf(id))) changes.push({ x, y, z, id: 0 });
        }
      }
    }
    g.editor.setBlocks(changes);
    return changes.length;
  }, torchPt);
  await page.waitForTimeout(1200);
  const pngDark = await shoot(page, nightCam);
  const lumaDark = regionLuma(pngDark, pTorch.x, pTorch.y, 4);
  console.log('CAMP NIGHT', JSON.stringify({
    withEmissive: +lumaTorch.toFixed(2),
    withoutEmissive: +lumaDark.toFixed(2),
    hidden,
    drop: +(lumaTorch - lumaDark).toFixed(2),
    pt: pTorch,
  }));

  // ── 断言①：台地纹理可辨 ──
  // 实测（seed 12345，h=70 俯视）：内圈 std 8.08 / 外景 std 5.07 ⇒ 比值 1.596，
  // 而**均值差只有 0.17**（201.91 vs 201.75）—— 这正是「均值判据零判别力」的实证。
  // 阈值取 1.25（实测 1.596 的 78%，留噪声余量；不是拍的）。
  expect(stdOuter, '外景取样必须有内容（std=0 说明相机超出 far 或 column 未加载）').toBeGreaterThan(1);
  expect(stdInner / stdOuter, '台地雕花图案的纹理方差应显著高于自然沙地').toBeGreaterThan(1.25);

  // ── 断言②：11 座全部上屏 ──
  const missing = onScreen.filter((o) => !o.visible);
  expect(missing.map((m) => `${m.type}(${m.why ?? m.ratio})`).join(','), '11 座应全部上屏').toBe('');
  expect(onScreen.length).toBe(11);

  // ── 断言③：夜里 emissive 真的在照亮（同点 A/B）──
  // 实测：有 emissive 207.63 / 藏掉 12 格内全部 emissive 后 35.68 ⇒ 降 171.95。
  // 阈值取 60（实测降幅的 35%，留远处光源余量；不是拍的）。
  expect(hidden, 'A/B 必须真的藏掉了 emissive 体').toBeGreaterThan(0);
  expect(lumaTorch - lumaDark,
    '藏掉 emissive 后同点应显著变暗（漏 emissive 会让夜里营地全黑，而格数判据全绿）').toBeGreaterThan(60);

  expect(errors).toEqual([]);
});