// tests/water-fog-continuity.spec.mjs — 水面与体素水的**雾连续性**（Tier 4 像素实测）
//
// 钉的形态（用户 2026-12-01 实玩截图）：「水面的边缘的位置呈现一种亮蓝色……
// 这个一圈颜色压制很奇怪」。
//
// ## 根因（已用单变量对照锁死）
// 水面平面曾自带一套雾（`fogNear/far = 20/70`、色 `0x6b9cc0`，屏幕 luma 173），
// 而体素水吃 `setupFog` 的场景雾（vd=8 时 `96/152`、色 `0x87ceeb`，luma 205）。
// 两套参数互不知情 ⇒ 交接处必然出现亮度台阶：
//   · **76 格暗坑**：平面 alpha 在 65→80 带淡向 0，露出下面**还没进雾**（96 格才起）的体素水；
//   · **108 格亮峰**：平面已完全消失，只剩体素水，此时它刚开始上雾、且雾色比平面亮 32。
// 实测缺陷态剖面：48格 156 / 60格 161 / **76格 131** / 84格 144 / 96格 140 / **108格 176**。
//
// ## 为什么判据钉「不变式」而不是某个 luma
// 具体亮度会被下一次配色调整推翻（本仓水色已标定五轮）。真正的不变式是：
// **同一份雾权威 ⇒ 剖面沿距离连续，不得有台阶**。它对任何配色都成立。
//
// ## 为什么必须按「世界距离」分桶而不是屏幕行
// 屏幕行对应的距离随俯角漂移（pitch −0.30 时 yf 0.51 ≈ 90 格，平视时 ≈ 211 格）
// ⇒ 按行分桶量不到固定距离的机制，换机位就失效。故逐像素反投影到水面 y=−1.5。
//
// ## 测量口径（照抄本轮已验证的探针，勿重造）
// 五变量冻结：日夜（style=noon）/ 阴影（off）/ HUD（藏）/ 物理（step 停摆 + 定时写回）/
// 波纹（`ocean.update` 停摆，**必须在传送之后**，否则平面留在旧位置）。
// 噪声底实测**逐位相同**（差 0）—— 非 0 说明变量没冻干净，先修夹具再谈阈值。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

const SEED = 11726175;
const PX = -2049.5, PZ = -14.2;
const YAW = Math.PI / 2;      // 前向 (sin(−yaw), −cos(yaw)) = (−1, 0) ⇒ 朝 −X 看开阔水域
const PITCH = -0.30;
const FOOT_Y = 4;             // 相机 5.62，水面 −1.5 ⇒ 高差 7.12
const WATER_Y = -1.5;

/** 队列收敛（与 water-reflect.spec 同一份口径） */
const queueConverged = () => {
  const s = window.__MC_GAME__.scheduler;
  return s._inflightGen.size === 0 && s._meshQueue.length === 0 && s._inflightMesh.size === 0
    && s._uploadQueue.length === 0 && s._pendingMesh.size === 0 && s._lightQueue.size === 0
    && s._inflightLight.size === 0;
};

const shot = async (page) => PNG.sync.read(await page.screenshot());

/**
 * 逐像素反投影到水面平面，按**世界水平距离**分桶取平均色。
 *
 * 相机基向量与 `player.js` 的 `rotateY(yaw)` 后 `rotateX(pitch)` 同源：
 *   fwd   = [−sin(yaw)cos(pitch),  sin(pitch), −cos(yaw)cos(pitch)]
 *   right = [ cos(yaw),            0,          −sin(yaw)]
 *   up    = [ sin(yaw)sin(pitch),  cos(pitch),  cos(yaw)sin(pitch)]
 * ⚠️ 只取水面以下的像素（射线 dy<0 且交点距离为正），天空与陆地不进桶。
 * ⚠️ `xf` 取画面中线：两侧有岸与植被，中线是开阔水域（本轮探针实测）。
 */
function profileByDistance(png, camY, yaw, pitch, fovDeg, { x0f = 0.40, x1f = 0.60, maxD = 300 } = {}) {
  const fov = fovDeg * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const fwd = [-sy * cp, sp, -cy * cp];
  const right = [cy, 0, -sy];
  const up = [sy * sp, cp, cy * sp];
  const tanH = Math.tan(fov / 2);
  const x0 = Math.floor(png.width * x0f), x1 = Math.floor(png.width * x1f);
  const out = [];
  for (let y = 0; y < png.height; y++) {
    const ndcY = 1 - 2 * (y + 0.5) / png.height;
    const k = ndcY * tanH;
    const dy = fwd[1] + right[1] * k + up[1] * k;
    if (dy >= -1e-6) continue;
    const t = (WATER_Y - camY) / dy;
    const dx = fwd[0] + right[0] * k + up[0] * k;
    const dz = fwd[2] + right[2] * k + up[2] * k;
    const d = Math.hypot(dx * t, dz * t);
    if (!(d > 0 && d < maxD)) continue;
    // 横向平均（同一屏幕行 = 同一世界距离）—— 把波纹花纹平掉，只留雾/cutoff 信号
    let r = 0, g = 0, b = 0, n = 0;
    for (let x = x0; x < x1; x++) {
      const o = (y * png.width + x) * 4;
      r += png.data[o]; g += png.data[o + 1]; b += png.data[o + 2]; n++;
    }
    out.push({
      d, n,
      rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
      L: +(0.2126 * r / n + 0.7152 * g / n + 0.0722 * b / n).toFixed(2),
    });
  }
  return out;
}

/**
 * 按**距离区间**聚合（每段加权均值）。
 *
 * ⚠️ **不用小桶相邻差**：pitch −0.30 / fov 73 / 720p 下，70~112 格只覆盖 **19 个屏幕行**
 * ⇒ 4 格分桶每桶只 1~3 像素，量到的是**波纹花纹的单像素噪声**（实测假跳变 31.71）。
 * 故先把每行**横向平均**（mid20 窗口），再按 8 格区间聚合 ⇒ 每段上千像素。
 */
const SEGS = [[56, 64], [64, 72], [72, 80], [80, 88], [88, 96], [96, 104], [104, 112], [112, 128], [128, 152]];
function segments(prof) {
  return SEGS.map(([lo, hi]) => {
    const q = prof.filter((r) => r.d >= lo && r.d < hi);
    if (!q.length) return { seg: `${lo}-${hi}`, L: null, px: 0 };
    const w = q.reduce((s, r) => s + r.n, 0);
    return { seg: `${lo}-${hi}`, px: w, L: +(q.reduce((s, r) => s + r.L * r.n, 0) / w).toFixed(2) };
  });
}

/**
 * **凹陷深度** = min(左段, 右段) − 本段的最大值（局部极小）。
 *
 * ⚠️ **为何不钉「剖面绝对连续」**：远景本就该随雾**单调变亮**（实测 56 格 145 → 152 格 209），
 * 那是正确的物理。缺陷是叠加在单调背景上的**局部凹陷**（平面 cutoff 处）。
 * 钉绝对连续会被正常的雾梯度永久假红。
 */
function dipOf(segs) {
  let dip = 0, at = null;
  for (let i = 1; i < segs.length - 1; i++) {
    if (segs[i].L == null || segs[i - 1].L == null || segs[i + 1].L == null) continue;
    const depth = Math.min(segs[i - 1].L, segs[i + 1].L) - segs[i].L;
    if (depth > dip) { dip = depth; at = segs[i].seg; }
  }
  return { dip: +dip.toFixed(2), at };
}

/** 装配 + 五变量冻结。`query` 允许各用例切降级路径。 */
async function boot(page, query = '') {
  await page.goto(`/?seed=${SEED}&vd=8&style=noon&ambient=0${query}`);
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 150_000 });
  await page.evaluate(() => window.__MC_GAME__.setShadowsEnabled(false));
  await page.evaluate(([x, z]) => window.__MC_GAME__._teleportTo(x, 30, z), [PX, PZ]);
  await page.waitForFunction(() => {
    const g = window.__MC_GAME__;
    const cx = Math.floor(-2049.5 / 16), cz = Math.floor(-14.2 / 16);
    for (let dx = -8; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
      if (!g.world.hasColumn(cx + dx, cz + dz)) return false;
    }
    return true;
  }, null, { timeout: 180_000 });
  await page.waitForFunction(queueConverged, null, { timeout: 180_000 });
  await page.evaluate(([x, z, y, yaw, pitch]) => {
    const g = window.__MC_GAME__;
    const ph = g.player.physics;
    g.player.physics.step = () => {};
    clearInterval(window.__PIN__);
    const put = () => {
      ph.pos.x = x; ph.pos.z = z; ph.pos.y = y;
      ph.vel.x = ph.vel.y = ph.vel.z = 0;
      g.player.yaw = yaw; g.player.pitch = pitch;
    };
    put();
    window.__PIN__ = setInterval(put, 30);
    for (const el of document.querySelectorAll('#hud-root > *, #crosshair, #settings-btn, #water-reflect-dock')) {
      el.style.display = 'none';
    }
    if (g.viewArm?.mesh) g.viewArm.mesh.visible = false;
  }, [PX, PZ, FOOT_Y, YAW, PITCH]);
  await page.waitForTimeout(2500);
  // ⚠️ 冻波纹必须在传送之后（否则平面留在旧位置，画面里根本没有那片水）
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.__origOceanUpdate = g.ocean.update.bind(g.ocean);
    g.ocean.update = () => {};
  });
  await page.waitForTimeout(800);
  return page.evaluate(() => {
    const g = window.__MC_GAME__;
    return { camY: g.camera.position.y, fov: g.camera.fov, fogNear: g.fog.fogNear.value, fogFar: g.fog.fogFar.value };
  });
}

const profOf = (png, geo) => profileByDistance(png, geo.camY, YAW, PITCH, geo.fov);

test('水面雾连续性：平面 cutoff 处不得出现亮度凹陷（两层共用一份雾权威）', async ({ page }) => {
  test.setTimeout(600_000);
  const geo = await boot(page);
  console.log('GEO', JSON.stringify(geo));

  const a = profOf(await shot(page), geo);
  await page.waitForTimeout(500);
  const b = profOf(await shot(page), geo);
  const sa = segments(a), sb = segments(b);
  console.log('SEGMENTS', JSON.stringify(sa));

  // ① 噪声底：同状态连拍两张，同段均值差必须极小（横向平均后仍有亚像素抖动）
  const noise = Math.max(...sa.map((s, i) => (s.L == null || sb[i].L == null ? 0 : Math.abs(s.L - sb[i].L))));
  expect(noise, `噪声底必须 ≤ 0.5（五变量已冻 + 横向平均），实测 ${noise}`).toBeLessThanOrEqual(0.5);

  // ② 判别力下限：每段必须真的采到足量像素（否则判据是空的）
  const core = sa.filter((s) => s.L != null);
  expect(core.length, `必须采到 ≥7 个距离段，实得 ${core.length}`).toBeGreaterThanOrEqual(7);
  for (const s of core) {
    expect(s.px, `段 ${s.seg} 必须有 ≥100 像素（小样本量的是波纹噪声），实得 ${s.px}`).toBeGreaterThanOrEqual(100);
  }

  // ③ 凹陷（主判据）：平面 cutoff 处不得比两侧都暗。
  // 实测：缺陷态（可见距离 80 写死）**7.80** @ 72-80；
  // 淡出带锚到场景雾 far 后 **0.01**（噪声）。取 2 —— 距缺陷态 3.9×、距正常态 200×。
  const { dip, at } = dipOf(sa);
  console.log('DIP', JSON.stringify({ dip, at }));
  expect(dip,
    `水面剖面不得有局部凹陷（平面 cutoff 落在雾未主导处）。实测凹陷 ${dip} @ ${at}；`
    + `缺陷态实测 7.80（可见距离 80 写死，而场景雾 far=152）`)
    .toBeLessThanOrEqual(2);
});
/** 区间加权 luma（用于风格带比较） */
function segLuma(prof, lo, hi) {
  const q = prof.filter((r) => r.d >= lo && r.d < hi);
  if (!q.length) return null;
  const w = q.reduce((s, r) => s + r.n, 0);
  return +(q.reduce((s, r) => s + r.L * r.n, 0) / w).toFixed(2);
}

/**
 * 第二条：**雾色端不得再乘 uWaterTint**（Review Focus #3）。
 *
 * 场景雾色本身已是 per-style（`DayNight._apply` 写 `p.fogColor`：night = 0x050b1e）。
 * 再乘 waterTint 0.39 就是双重压暗 —— 解析核对：night 雾色在 exposure 1.6 下屏幕 luma 6，
 * 再乘 0.39 → 2（几乎全黑）。与 v3.17 倒影支「不能乘两次 tint」同一形态。
 *
 * 判据：夜/傍晚的远景必须**明显暗于**正午（风格语义仍在），且**判别力由单变量对照承担**。
 *
 * ⚠️ **不能拿「远景 luma > 45」当死水下界**（我第一版这么写，假红）：
 * 夜里**雾本身就是暗的**（`fogColor 0x050b1e` 在 exposure 1.6 下屏幕 luma 仅 **6**），
 * 且 96~128 格的 `fogFactor = smoothstep(96,152,d)` 只有 0~0.60
 * ⇒ 那一带大部分仍是**反射 RT（夜景，uSkyDim 0.25）**，不是雾色。
 * 实测 night 96~128：base **37.17** / 关倒影 **58.38** / 反射率拉满 45.47
 * ⇒ 暗的主因是 RT 是夜景，**与 tint 乘不乘雾色无关**。
 *
 * ⇒ 判别力改钉**机制**：关掉倒影后 night 远景必须显著变亮（证明暗来自 RT 而非双重压暗），
 * 并钉住「夜 < 正午」的方向。绝对下界只用来拓「整片压黑」。
 */
test('水面雾色不双重压暗：夜/傍晚远景变暗但不成死水（晨午零回归）', async ({ page }) => {
  test.setTimeout(600_000);
  const geo = await boot(page);
  const readings = {};
  for (const st of ['morning', 'noon', 'dusk', 'night']) {
    await page.evaluate((k) => window.__MC_GAME__.setVisualStyle(k), st);
    await page.waitForTimeout(1600);
    const prof = profOf(await shot(page), geo);
    readings[st] = { near: segLuma(prof, 8, 20), far: segLuma(prof, 96, 128) };
  }
  console.log('STYLES', JSON.stringify(readings));

  for (const st of ['morning', 'noon', 'dusk', 'night']) {
    expect(readings[st].far, `${st} 远景带必须采到样本`).not.toBeNull();
  }
  // ① 风格语义仍在：夜/傍晚远景明显暗于正午（沿用 water-visual 第八条口径）
  expect(readings.night.far, `夜晚远景必须明显暗于正午，实测 night=${readings.night.far} noon=${readings.noon.far}`)
    .toBeLessThan(readings.noon.far - 12);
  expect(readings.dusk.far, `傍晚远景必须暗于正午，实测 dusk=${readings.dusk.far} noon=${readings.noon.far}`)
    .toBeLessThan(readings.noon.far - 12);
  // ② 不得整片压黑（绝对下界，只拓「全黑」那一侧）。
  // 实测 night 37.17 / dusk 109.15；夜里雾色本身 luma 仅 6 ⇒ 下界不能按白昼口径取。
  expect(readings.night.far, `夜晚远景不得整片压黑，实测 ${readings.night.far}（现行 37.17）`)
    .toBeGreaterThan(25);
  expect(readings.dusk.far, `傍晚远景不得整片压黑，实测 ${readings.dusk.far}（现行 109.15）`)
    .toBeGreaterThan(80);

  // ③ **判别力：单变量证「暗来自夜景 RT，而不是雾色被乘两次 tint」**。
  // 关掉倒影后 night 远景必须显著变亮（实测 37.17 → 58.38，+21.2）。
  // 若雾色仍被乘 tint，关倒影不会让它变亮这么多 —— 那条缺陷正是本用例要拓的。
  await page.evaluate(() => window.__MC_GAME__.setReflectEnabled(false));
  await page.waitForTimeout(1500);
  const noReflFar = segLuma(profOf(await shot(page), geo), 96, 128);
  console.log('NIGHT noReflect far', noReflFar);
  expect(noReflFar,
    `关掉倒影后夜晚远景必须显著变亮（证明暗来自夜景 RT，而非雾色双重压暗）。`
    + `实测 ${readings.night.far} → ${noReflFar}（本轮实测 37.17 → 58.38）`)
    .toBeGreaterThan(readings.night.far + 10);
});

/**
 * 第三条：**`?fog=1`（雾色融入天空）下水面与方块必须同雾色**（Review Focus #1）。
 *
 * 只接 `fogColor` 固定色 uniform 而非 `fogColorNode` 时：方块淡入按视线采样的天空地平线色，
 * 水面淡入 0x87ceeb ⇒ 远处水面与远处的山不是一个颜色（同一缺陷换位置复发）。
 *
 * 判据：远景水面与远景陆地的 R 通道差必须小（同一雾色 ⇒ 应当接近）。
 */
test('?fog=1：远景水面与远景方块同雾色（fogColorNode 而非固定色）', async ({ page }) => {
  test.setTimeout(600_000);
  const geo = await boot(page, '&fog=1');
  expect(await page.evaluate(() => window.__MC_GAME__.fogColorEnabled),
    '`?fog=1` 必须让雾色融入天空真的开启').toBe(true);

  const png = await shot(page);
  // 远景水面：按距离取 96~152 格（雾已主导）；远景方块：同一屏幕行带的两侧（岸上）
  const prof = profOf(png, geo);
  const waterRows = prof.filter((r) => r.d >= 96 && r.d < 152);
  expect(waterRows.length, '远景水区必须有样本').toBeGreaterThan(2);
  const wR = waterRows.reduce((s, r) => s + r.rgb[0] * r.n, 0) / waterRows.reduce((s, r) => s + r.n, 0);

  // 同一批屏幕行的**远景方块侧**。
  // ⚠️ **不能用 x<0.10 / x>0.90**（我第一版这么写，假红 ΔR=60.1）：
  // 实测那两侧是**近岸暗植被**（R 52.1 / L 52.5），不是远景方块。
  // 真正的远景方块在 0.25~0.40 与 0.75~0.90（实测 R 181.1 / 163.3，L 190.0 / 179.6），
  // 与水区（R 173.2 / L 185.4）ΔR 只有 8~10 ⇒ 同雾色，符合预期。
  const ys = new Set();
  for (const r of waterRows) {
    const fov = geo.fov * Math.PI / 180;
    const cp = Math.cos(PITCH), sp = Math.sin(PITCH);
    // 反解该距离对应的屏幕行
    for (let y = 0; y < png.height; y++) {
      const k = (1 - 2 * (y + 0.5) / png.height) * Math.tan(fov / 2);
      const dy = sp + cp * k;
      if (dy >= -1e-6) continue;
      const t = (WATER_Y - geo.camY) / dy;
      const dx = -Math.sin(YAW) * cp + Math.sin(YAW) * sp * k;
      const dz = -Math.cos(YAW) * cp + Math.cos(YAW) * sp * k;
      const d = Math.hypot(dx * t, dz * t);
      if (Math.abs(d - r.d) < 1.5) { ys.add(y); break; }
    }
  }
  let lR = 0, ln = 0;
  for (const y of ys) {
    for (const [a, b] of [[0.25, 0.40], [0.75, 0.90]]) {
      for (let x = Math.floor(png.width * a); x < Math.floor(png.width * b); x++) {
        const o = (y * png.width + x) * 4;
        lR += png.data[o]; ln++;
      }
    }
  }
  expect(ln, '远景方块侧必须有样本').toBeGreaterThan(100);
  const landR = lR / ln;
  const dR = Math.abs(wR - landR);
  console.log('FOG1', JSON.stringify({ waterR: +wR.toFixed(1), landR: +landR.toFixed(1), dR: +dR.toFixed(1) }));
  // 同一雾色 ⇒ R 通道应当接近。实测同雾色时 ΔR **8~10**；
  // 只接 fogColor 固定色时两侧差 32 以上（0x87ceeb R=134 vs 地平线 R≈188）。
  // 取 20 —— 距正常态 2×、距缺陷态 1.6×，两侧都不贴线。
  expect(dR, `远景水面与远景方块必须同雾色，实测 ΔR=${dR.toFixed(1)}（水 ${wR.toFixed(1)} / 陆 ${landR.toFixed(1)}）`)
    .toBeLessThanOrEqual(20);
});

/**
 * 第四条：**`?skybox=0` 降级路径**（Review Focus #2）。
 *
 * `setupFog(scene, vd, null)` 时 `colorNode` 就是 `fogColor` uniform 本身。
 * 水面必须照样跟随，且**不得读未绑定的立方图**（会采到全黑）。
 */
test('?skybox=0：降级路径下水面仍有雾、不出现近黑（不读未绑定立方图）', async ({ page }) => {
  test.setTimeout(600_000);
  const geo = await boot(page, '&skybox=0');
  const png = await shot(page);
  const prof = profOf(png, geo);
  const far = prof.filter((r) => r.d >= 96 && r.d < 152);
  expect(far.length, '远景水区必须有样本').toBeGreaterThan(2);

  let dark = 0, tot = 0;
  for (const r of far) { tot += r.n; if (r.L < 40) dark += r.n; }
  const share = dark / tot;
  const farL = segLuma(prof, 96, 152);
  console.log('SKYBOX0', JSON.stringify({ farL, darkShare: +share.toFixed(4) }));
  expect(share, `降级路径远景水区近黑占比必须 ≤0.5%（读未绑定立方图会全黑），实测 ${(share * 100).toFixed(2)}%`)
    .toBeLessThanOrEqual(0.005);
  expect(farL, `降级路径远景仍须有雾（不得死黑），实测 ${farL}`).toBeGreaterThan(80);
});
