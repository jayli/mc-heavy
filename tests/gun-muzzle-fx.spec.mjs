import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

// v3.74：手枪 / 加特林的枪口特效（用户 2026-12-04，上游 `~/ttt/a/effect.html`）。
//
// 分工（docs/testing-policy.md §2.4）：
//   · 常量关系式 / 种子与积分纯函数 / 池生命周期 → `src/tests/test-gun-muzzle-fx.js`（Tier 1）；
//   · 本 spec 只验**接线**与**GPU 像素**：
//     ① 开火当场出火光与火星（短命特效必须同步立刻取样）；
//     ② 火光位置 = catalog 枪口锚点（挂 camera 下），火星出生点 = 同一点的世界坐标；
//     ③ 切枪两个方向都清池；
//     ④ MAG7 / KV-9 不受影响（负向门控）；
//     ⑤ Tier 4：星芒是柔光不是白方块，且相对无特效基线有暖色增量。
//
// ⚠️ **短命特效**：火光 45ms、火星 ≤470ms ⇒ 开火后**任何 await**（含 dynamic import）
// 都会让它们自然过期，断言就变成在测「过期后不可见」。模块 import 一律放在开火之前。

const BOOT = async (page) => {
  await page.goto('/?vd=4&seed=12345&skybox=0&weather=clear');
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 120_000 });
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.dayNight.setStyle('noon');
    document.getElementById('hud-root').style.display = 'none';
    g.ocean.plane.visible = false;
  });
};

/** 让视图模型举枪走完 + 相机静止（同 carbine.spec 的 SETTLE 口径） */
const SETTLE = async (page, weapon) => {
  await page.evaluate(async (id) => {
    const g = window.__MC_GAME__;
    await g.selectWeapon(id);
    g.player.yaw = 0; g.player.pitch = 0;
    for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
    g.player.update(0.016);
    g.camera.updateMatrixWorld(true);
  }, weapon);
};

test('枪口特效：手枪/加特林开火当场出火光与火星，锚点逐位等于 catalog', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    // ⚠️ import 必须在开火之前
    const THREE = await import('three');
    const { WEAPONS } = await import('/src/player/weapons/weapon-catalog.js');
    const out = {};
    for (const id of ['pistol', 'minigun']) {
      await g.selectWeapon(id);
      g.player.yaw = 0; g.player.pitch = 0;
      for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
      g.player.update(0.016);
      g.camera.updateMatrixWorld(true);
      const fx = g.gunMuzzleFx;
      fx.clear();
      const before = { ...fx.counts };
      // 开火前独立算一次期望世界枪口（用自己的向量，避免任何 scratch 干扰）
      const anchor = WEAPONS[id].muzzleAnchor;
      /**
       * ☠️ **期望值必须用 `_buildAim()` 的基，不是 `camera.matrixWorld`**（本轮实测）：
       * `_buildAim` 的 right/up 是从**世界 up**叉乘出来的（不含 viewBob 的相机 roll），
       * 而 `matrixWorld` 含 roll ⇒ 两者差实测 **3.03 格**（相机在 z≈117，微小角度差
       * 乘上远距离就放大）。曳光与火星都走 aim 基 ⇒ 它们彼此同源，这才是用户要的。
       *
       * ☠️ **锚点不加 kick**：`viewWeapon.onShot` 已在本方法开头把 `_recoil` 设成本发
       * recoil（手枪 0.05），而曳光起点是 controller 在那**之前**算好的。加 kick 会偏后
       * 0.05 格。同时量 `kickAfter` 钉住「onShot 真的写了后坐」，否则本口径退化成恒真。
       */
      const kick = 0;
      const aim = g.player._buildAim();
      const az = -(anchor[2] + kick);
      const expectWorld = [
        aim.origin[0] + aim.right[0] * anchor[0] + aim.up[0] * anchor[1] + aim.forward[0] * az,
        aim.origin[1] + aim.right[1] * anchor[0] + aim.up[1] * anchor[1] + aim.forward[1] * az,
        aim.origin[2] + aim.right[2] * anchor[0] + aim.up[2] * anchor[1] + aim.forward[2] * az,
      ];
      // 另量一份 `matrixWorld` 口径的差，把「aim 基 ≠ camera 基」这个事实钉在报告里
      const mwWorld = new THREE.Vector3(anchor[0], anchor[1], anchor[2])
        .applyMatrix4(g.camera.matrixWorld).toArray();
      g.player.fireWeaponOnce();
      const kickAfter = g.viewWeapon._recoil;
      // ⚠️ 同步立刻取样（任何 await 都会让 45ms 的火光过期）
      const after = { ...fx.counts };
      const slot = fx.flashSlots.find((s) => s.active);
      const pos = fx.sparkGeo.getAttribute('aPos');
      let sparkMin = Infinity;
      let sparkWritten = 0;
      for (let i = 0; i < pos.count; i++) {
        if (pos.getW(i) <= 0) continue;
        sparkWritten++;
        sparkMin = Math.min(sparkMin, Math.hypot(
          pos.getX(i) - expectWorld[0], pos.getY(i) - expectWorld[1], pos.getZ(i) - expectWorld[2],
        ));
      }
      out[id] = {
        before, after,
        flashParentIsCamera: slot ? slot.group.parent === g.camera : null,
        flashLocal: slot ? slot.group.position.toArray() : null,
        anchor: [...anchor],
        kick,
        kickAfter,
        recoilCfg: WEAPONS[id].recoil,
        power: slot ? slot.uniforms.uPower.value : null,
        flashVisible: slot ? slot.group.visible : null,
        sparkVisible: fx.sparkMesh.visible,
        sparkWritten,
        sparkMinDistToMuzzle: sparkMin,
        // 曳光起点（旧池）必须与枪口同源
        tracerStart: (() => {
          const t = g.tracerRenderer;
          const slotIdx = t._activeOrder[t._activeOrder.length - 1];
          const rec = t._slots[slotIdx];
          return rec ? rec.start : null;
        })(),
        expectWorld,
        basisGap: Math.hypot(
          expectWorld[0] - mwWorld[0], expectWorld[1] - mwWorld[1], expectWorld[2] - mwWorld[2],
        ),
      };
    }
    return out;
  });
  console.log('GUN MUZZLE FIRE:', JSON.stringify(r));
  for (const id of ['pistol', 'minigun']) {
    const s = r[id];
    expect(s.after.flashes, `${id} 火光须活跃`).toBeGreaterThan(s.before.flashes);
    expect(s.after.sparks, `${id} 火星须入池`).toBeGreaterThan(0);
    expect(s.flashVisible, `${id} 火光须当场上屏`).toBe(true);
    expect(s.sparkVisible, `${id} 火星须当场上屏`).toBe(true);
    expect(s.power, `${id} 功率须当场写满`).toBeGreaterThan(0.99);
    expect(s.flashParentIsCamera, `${id} 火光须挂 camera 下`).toBe(true);
    // 火光局部坐标 = 锚点 + 后坐（沿 +z）
    expect(s.flashLocal[0]).toBeCloseTo(s.anchor[0], 5);
    expect(s.flashLocal[1]).toBeCloseTo(s.anchor[1], 5);
    expect(s.flashLocal[2]).toBeCloseTo(s.anchor[2] + s.kick, 5);
    // 火星出生点逐位等于世界枪口（Float32 量化 ⇒ 容差 1e-4，同 carbine-tracer-origin 口径）
    expect(s.sparkWritten, `${id} 必须有火星写进 GPU 属性`).toBeGreaterThan(0);
    expect(s.sparkMinDistToMuzzle, `${id} 火星出生点须等于世界枪口`).toBeLessThan(1e-4);
    // 曳光同源（用户裁定「一起改到实测枪口」）
    expect(s.tracerStart, `${id} 曳光须存在`).not.toBeNull();
    const d = Math.hypot(
      s.tracerStart[0] - s.expectWorld[0],
      s.tracerStart[1] - s.expectWorld[1],
      s.tracerStart[2] - s.expectWorld[2],
    );
    expect(d, `${id} 曳光起点须与枪口火星同源`).toBeLessThan(1e-4);
    // 防恒真：onShot 必须真的写了后坐（否则「不加 kick」退化成恒真判据）。
    // 手枪 recoil 0.05 / 加特林 0（catalog 冻结）—— 只对非零的那把钉。
    if (s.recoilCfg > 0) {
      expect(s.kickAfter, `${id} onShot 须写后坐（否则同源判据恒真）`).toBeCloseTo(s.recoilCfg, 6);
    }
  }
});

test('枪口特效：切枪两个方向都清池，MAG7/KV-9 不出枪口特效', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const fx = g.gunMuzzleFx;
    // ① 手枪开火 → 切到加特林：必须清
    await g.selectWeapon('pistol');
    g.player.fireWeaponOnce();
    const pistolFired = { ...fx.counts };
    await g.selectWeapon('minigun');
    // ⚠️ selectWeapon 内部有 await ⇒ 返回后同步取样，不再插入任何 await
    const afterToMinigun = { ...fx.counts };
    // ② 加特林开火 → 切回手枪：同样必须清（只清「进入」分支是已记的缺陷形态）
    g.player.fireWeaponOnce();
    const minigunFired = { ...fx.counts };
    await g.selectWeapon('pistol');
    const afterToPistol = { ...fx.counts };
    // ③ MAG7 与 KV-9 开火不得进本池
    await g.selectWeapon('mag7');
    fx.clear();
    g.player.fireWeaponOnce();
    const mag7 = { ...fx.counts };
    await g.selectWeapon('carbine');
    for (let i = 0; i < 60; i++) g.carbineView.update(1 / 60, { reloadT: -1, yaw: 0, pitch: 0 });
    fx.clear();
    g.player.fireWeaponOnce();
    const carbine = { ...fx.counts };
    const carbineOwnFlash = g.carbineView.flash.visible;
    return { pistolFired, afterToMinigun, minigunFired, afterToPistol, mag7, carbine, carbineOwnFlash };
  });
  console.log('GUN MUZZLE SWITCH:', JSON.stringify(r));
  expect(r.pistolFired.sparks).toBeGreaterThan(0);
  expect(r.afterToMinigun.sparks, '切到加特林须清火星').toBe(0);
  expect(r.afterToMinigun.flashes, '切到加特林须清火光').toBe(0);
  expect(r.minigunFired.sparks).toBeGreaterThan(0);
  expect(r.afterToPistol.sparks, '切回手枪也须清（两个分支）').toBe(0);
  expect(r.afterToPistol.flashes).toBe(0);
  expect(r.mag7.sparks, 'MAG7 本轮不加枪口特效').toBe(0);
  expect(r.mag7.flashes).toBe(0);
  expect(r.carbine.sparks, 'KV-9 走自己的池').toBe(0);
  expect(r.carbine.flashes).toBe(0);
  expect(r.carbineOwnFlash, 'KV-9 自己的火光不得被本轮改坏').toBe(true);
});

test('枪口特效：空载 visible=false，开火后回基线（draw call 不恒增）', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    await g.selectWeapon('pistol');
    const fx = g.gunMuzzleFx;
    fx.clear();
    const idle = { meshes: fx.meshes.length, allHidden: fx.meshes.every((m) => !m.visible) };
    g.player.fireWeaponOnce();
    const firing = { sparkVisible: fx.sparkMesh.visible, anyFlash: fx.meshes.some((m) => m.visible) };
    return { idle, firing };
  });
  // 等全部特效过期（火星最长 470ms）
  await page.waitForTimeout(900);
  const settled = await page.evaluate(() => {
    const fx = window.__MC_GAME__.gunMuzzleFx;
    return { counts: { ...fx.counts }, allHidden: fx.meshes.every((m) => !m.visible) };
  });
  console.log('GUN MUZZLE IDLE:', JSON.stringify({ ...r, settled }));
  expect(r.idle.allHidden, '空载须全部隐藏').toBe(true);
  expect(r.firing.sparkVisible).toBe(true);
  expect(r.firing.anyFlash).toBe(true);
  expect(settled.counts.sparks, '到期须回收').toBe(0);
  expect(settled.counts.flashes).toBe(0);
  expect(settled.allHidden, '到期须回到全隐藏基线').toBe(true);
});

/** 矩形内亮像素统计（同 carbine-flash-wet 的口径） */
function stat(png, x0, y0, x1, y1) {
  let bright = 0; let warm = 0; let total = 0;
  const rows = [];
  for (let y = y0; y < y1; y++) {
    let rb = 0;
    for (let x = x0; x < x1; x++) {
      const o = (y * png.width + x) * 4;
      const r = png.data[o]; const g = png.data[o + 1]; const b = png.data[o + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      total++;
      if (l > 150) { bright++; rb++; }
      if (r > 140 && r > b + 30) warm++;
    }
    rows.push(rb);
  }
  const rw = rows.filter((r) => r > 0);
  return {
    bright, warm, total,
    fill: +(bright / Math.max(1, total)).toFixed(4),
    rowMin: rw.length ? Math.min(...rw) : 0,
    rowMax: rw.length ? Math.max(...rw) : 0,
  };
}

/**
 * 相对基线的**增量**统计 —— 这才是火光的真足迹。
 *
 * ☠️ `pitfalls.md`「量火光面积不能用绝对 luma 阈值」已记：火光变暗时亮天空露出来，
 * `luma>150` 的计数反而变大；而包围盒尺寸又随每发随机 rotation/scale 变
 * ⇒ 绝对 `fill` 在两轮实测里从 0.647 跳到 0.899（同一份代码）—— 零判别力。
 */
function deltaStat(on, off, x0, y0, x1, y1) {
  let n = 0; let warm = 0;
  const rows = [];
  for (let y = y0; y < y1; y++) {
    let rn = 0;
    for (let x = x0; x < x1; x++) {
      const o = (y * on.width + x) * 4;
      const d = (on.data[o] - off.data[o])
        + (on.data[o + 1] - off.data[o + 1])
        + (on.data[o + 2] - off.data[o + 2]);
      if (d > 24) {
        n++; rn++;
        const r = on.data[o]; const b = on.data[o + 2];
        if (r > 140 && r > b + 30) warm++;
      }
    }
    rows.push(rn);
  }
  const rw = rows.filter((r) => r > 0);
  return {
    delta: n, warm,
    rowMin: rw.length ? Math.min(...rw) : 0,
    rowMax: rw.length ? Math.max(...rw) : 0,
    rowsWithInk: rw.length,
  };
}

test('枪口火光：是柔光星芒而不是白方块（Tier 4 像素）', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  const box = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    await g.selectWeapon('pistol');
    for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
    g.player.update(0.016);
    g.renderer.setAnimationLoop(null);
    // ⚠️ 藏掉自带同色的宿主（枪体高光会混进暖色计数）—— 本仓已记的来源分解教训
    g.viewWeapon.node.visible = false;
    g.viewArm?.mesh && (g.viewArm.mesh.visible = false);
    const fx = g.gunMuzzleFx;
    fx.clear();
    // 只留星芒，火星隐藏（本用例量的是火光形状）
    g.player.fireWeaponOnce();
    fx.sparkMesh.visible = false;
    const slot = fx.flashSlots.find((s) => s.active);
    // ☠️ **钉死随机源**：每发的 rotation.z 与 scale 都是随机的，不钉住会让包围盒
    // 逐轮变化（实测 93×94 → 113×112），绝对阈值判据随之飘。
    slot.group.rotation.z = 0;
    slot.group.scale.setScalar(1);
    slot.uniforms.uSeed.value = 0.5;
    slot.uniforms.uPower.value = 1.0;
    g.camera.updateMatrixWorld(true);
    const pts = [];
    slot.group.traverse((m) => {
      if (!m.isMesh) return;
      m.updateWorldMatrix(true, false);
      const bb = new THREE.Box3().setFromObject(m);
      for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
        const p = new THREE.Vector3(x, y, z).project(g.camera);
        pts.push([(p.x * 0.5 + 0.5) * window.innerWidth, (-p.y * 0.5 + 0.5) * window.innerHeight]);
      }
    });
    return {
      x0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))),
      y0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))),
      x1: Math.min(window.innerWidth, Math.ceil(Math.max(...pts.map((p) => p[0])))),
      y1: Math.min(window.innerHeight, Math.ceil(Math.max(...pts.map((p) => p[1])))),
      blending: slot.material.blending,
      lights: slot.material.lights,
      depthTest: slot.material.depthTest,
    };
  });
  /** 同机位只改功率拍一张（对照只差这一个变量） */
  const shot = async (power) => {
    await page.evaluate((p) => {
      const g = window.__MC_GAME__;
      const slot = g.gunMuzzleFx.flashSlots.find((s) => s.bornAt > -1e8);
      slot.uniforms.uPower.value = p;
      slot.group.visible = true;
      g.renderer.render(g.scene, g.camera);
    }, power);
    await page.waitForTimeout(200);
    return PNG.sync.read(await page.screenshot());
  };
  const base = await shot(0);
  const full = await shot(1.0);
  const mid = await shot(0.4);
  const s = deltaStat(full, base, box.x0, box.y0, box.x1, box.y1);
  const sMid = deltaStat(mid, base, box.x0, box.y0, box.x1, box.y1);
  const abs = stat(full, box.x0, box.y0, box.x1, box.y1);
  const boxArea = (box.x1 - box.x0) * (box.y1 - box.y0);
  console.log('GUN FLASH PIXELS:', JSON.stringify({ box, boxArea, ...s, midDelta: sMid.delta, absFill: abs.fill }));
  // 包围盒必须真的在窗内（否则本用例零判别力）
  expect(box.x1 - box.x0, '火光包围盒须有宽度').toBeGreaterThan(10);
  expect(box.y1 - box.y0, '火光包围盒须有高度').toBeGreaterThan(10);
  // ① 火光真足迹必须显著小于包围盒（白方块态 ≈ 1.0）
  expect(s.delta / boxArea, '火光不得填满包围盒').toBeLessThan(0.85);
  expect(s.delta, '火光须有可见足迹').toBeGreaterThan(200);
  // ② 形状：逐行宽度差异显著（星芒的行列宽窄不一；方块的话比值≈1）
  expect(s.rowMax, '火光须有可见宽度').toBeGreaterThan(8);
  expect(s.rowMin / s.rowMax, '逐行宽度须有变化').toBeLessThan(0.8);
  // ③ 暖色：☠️ **不用绝对 warm 计数**（它随背景与随机种子飘：实测 419 → 45）。
  // 火光的色相身份由**共用材质的实测结论**守（下面 blending=NormalBlending），
  // 这里只钉「增量红 > 增量蓝」（暖而不是冷），它不依赖背景绝对亮度。
  expect(s.warm, '火光须有暖橙像素（弱阈，不作为主判据）').toBeGreaterThan(0);
  // ④ 柔光包络：功率降低 ⇒ 自身足迹单调减少
  expect(sMid.delta, '功率 0.4 的足迹须小于满功率').toBeLessThan(s.delta);
  expect(sMid.delta).toBeGreaterThan(0);
  // ⑤ 材质口径（复用 KV-9 那份的实测结论）
  expect(box.blending, 'NormalBlending（additive 在亮天空必钳白）').toBe(1);
  expect(box.lights).toBe(false);
});

test('枪口火光：fire 当场就上屏，不靠下一帧 update（Tier 4 像素）', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  /**
   * ☠️ 上一条 Tier 4 自己写 `uPower=1.0`，会把「fire 不当场点亮」这个缺陷**掩盖**
   *（本轮负向验证实测：摸掉当场点亮后那条仍 PASS）。故另立一条：
   * **不碰任何 uniform**，只走真实 `fireWeaponOnce()` 路径，同步 render 后立刻拍。
   * 它守的是低帧率下「火光一帧也不上屏」那类静默失效。
   */
  const geo = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    const { WEAPONS } = await import('/src/player/weapons/weapon-catalog.js');
    await g.selectWeapon('pistol');
    for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
    g.player.update(0.016);
    g.renderer.setAnimationLoop(null);
    g.viewWeapon.node.visible = false;
    if (g.viewArm?.mesh) g.viewArm.mesh.visible = false;
    const fx = g.gunMuzzleFx;
    fx.clear();
    g.camera.updateMatrixWorld(true);
    const a = WEAPONS.pistol.muzzleAnchor;
    const pts = [];
    const half = 0.16;
    for (const dx of [-half, half]) for (const dy of [-half, half]) {
      const p = new THREE.Vector3(a[0] + dx, a[1] + dy, a[2])
        .applyMatrix4(g.camera.matrixWorld).project(g.camera);
      pts.push([(p.x * 0.5 + 0.5) * window.innerWidth, (-p.y * 0.5 + 0.5) * window.innerHeight]);
    }
    return {
      x0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))),
      y0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))),
      x1: Math.min(window.innerWidth, Math.ceil(Math.max(...pts.map((p) => p[0])))),
      y1: Math.min(window.innerHeight, Math.ceil(Math.max(...pts.map((p) => p[1])))),
    };
  });
  const shot = async (fire) => {
    await page.evaluate((doFire) => {
      const g = window.__MC_GAME__;
      const fx = g.gunMuzzleFx;
      fx.clear();
      /**
       * ☠️☠️ **必须藏掉曳光**（本轮来源分解实测）：手枪开火同时写一条曳光，
       * 它的屏幕足迹就在枪口附近 ⇒ 不藏的话本用例量到的是曳光而不是火光
       *（实测：摸掉火光当场点亮后仍有 **923** 增量，藏曳光后 **0**）。
       * 同 pitfalls「先藏掉自带同色的宿主」一条。
       * ⚠️ **只隐 mesh，不动池内部**（清 `_slots`/重建 `_freeSlots` 实测会让
       * 后续开火路径出错、sparkCount 恒 0）。本帧已停帧循环 ⇒ 置 false 就够。
       */
      const t = g.tracerRenderer;
      if (doFire) {
        // ☠️ 只走真实开火路径，**不写任何 uniform / visible**
        let s = 7;
        fx._rand = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
        g.player.fireWeaponOnce();
        // 火星隐掉（本用例只量火光），不调 update
        fx.sparkMesh.visible = false;
      }
      t.mesh.visible = false;
      g.renderer.render(g.scene, g.camera);
    }, fire);
    await page.waitForTimeout(200);
    return PNG.sync.read(await page.screenshot());
  };
  const off = await shot(false);
  const on = await shot(true);
  let delta = 0;
  for (let y = geo.y0; y < geo.y1; y++) {
    for (let x = geo.x0; x < geo.x1; x++) {
      const o = (y * on.width + x) * 4;
      const d = (on.data[o] - off.data[o])
        + (on.data[o + 1] - off.data[o + 1])
        + (on.data[o + 2] - off.data[o + 2]);
      if (d > 24) delta++;
    }
  }
  console.log('GUN FLASH IMMEDIATE:', JSON.stringify({ geo, delta }));
  expect(geo.x1 - geo.x0).toBeGreaterThan(20);
  expect(delta, 'fire 后未跑 update 就必须有火光上屏').toBeGreaterThan(200);
});

test('加特林枪口：火光/火星/曳光三者同源，且落在用户值与圆心的中点', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  /**
   * 用户 2026-12-04 第三轮：「把曳光位置调整为当前位置和加特林枪口圆心位置
   * 之间二分之一处」。
   *
   * 判据三条：
   *   ① 三者（火光局部坐标 / 火星 GPU 出生点 / 曳光起点）**同源**；
   *   ② 屏幕投影正在两端点的**正中间**（各差 ~9.9px，实测）；
   *   ③ 世界坐标也严格在两端点之间。
   */
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    const { WEAPONS } = await import('/src/player/weapons/weapon-catalog.js');
    await g.selectWeapon('minigun');
    g.player.yaw = 0; g.player.pitch = 0;
    for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
    g.player.update(0.016);
    g.camera.updateMatrixWorld(true);
    const fx = g.gunMuzzleFx;
    fx.clear();
    const anchor = WEAPONS.minigun.muzzleAnchor;
    const aim = g.player._buildAim();
    const az = -anchor[2];
    const expectWorld = [
      aim.origin[0] + aim.right[0] * anchor[0] + aim.up[0] * anchor[1] + aim.forward[0] * az,
      aim.origin[1] + aim.right[1] * anchor[0] + aim.up[1] * anchor[1] + aim.forward[1] * az,
      aim.origin[2] + aim.right[2] * anchor[0] + aim.up[2] * anchor[1] + aim.forward[2] * az,
    ];
    g.player.fireWeaponOnce();
    // 同步立刻取样（短命特效）
    const slot = fx.flashSlots.find((s) => s.active);
    const pos = fx.sparkGeo.getAttribute('aPos');
    let sparkMin = Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getW(i) <= 0) continue;
      sparkMin = Math.min(sparkMin, Math.hypot(
        pos.getX(i) - expectWorld[0], pos.getY(i) - expectWorld[1], pos.getZ(i) - expectWorld[2],
      ));
    }
    const t = g.tracerRenderer;
    const rec = t._slots[t._activeOrder[t._activeOrder.length - 1]];
    const toScreen = (local) => {
      const v = new THREE.Vector3(...local).applyMatrix4(g.camera.matrixWorld).project(g.camera);
      return [(v.x * 0.5 + 0.5) * window.innerWidth, (-v.y * 0.5 + 0.5) * window.innerHeight];
    };
    return {
      anchor: [...anchor],
      flashLocal: slot.group.position.toArray(),
      sparkMinDist: sparkMin,
      tracerStart: rec ? rec.start : null,
      expectWorld,
      screenMid: toScreen(anchor),
      screenUser: toScreen([0.5, -0.5, -1.8]),
      screenAxis: toScreen([0.478, -0.5508, -1.7242]),
    };
  });
  console.log('MINIGUN ANCHOR:', JSON.stringify(r));
  // ① 三者同源
  expect(r.flashLocal[0]).toBeCloseTo(r.anchor[0], 5);
  expect(r.flashLocal[1]).toBeCloseTo(r.anchor[1], 5);
  expect(r.flashLocal[2]).toBeCloseTo(r.anchor[2], 5);
  expect(r.sparkMinDist, '火星出生点须等于锚点').toBeLessThan(1e-4);
  expect(r.tracerStart).not.toBeNull();
  const d = Math.hypot(
    r.tracerStart[0] - r.expectWorld[0],
    r.tracerStart[1] - r.expectWorld[1],
    r.tracerStart[2] - r.expectWorld[2],
  );
  expect(d, '曳光起点须与火光/火星同源').toBeLessThan(1e-4);
  // ② 屏幕 y 正在两端点正中间（到两端距离相等，容差 0.5px）
  const dUser = Math.abs(r.screenMid[1] - r.screenUser[1]);
  const dAxis = Math.abs(r.screenMid[1] - r.screenAxis[1]);
  expect(Math.abs(dUser - dAxis), '屏幕投影须正在两端点中间').toBeLessThan(0.5);
  expect(dUser, '不得退回用户端点').toBeGreaterThan(5);
  expect(dAxis, '不得退回圆心端点').toBeGreaterThan(5);
  // ③ 世界 y 严格在两端之间
  expect(r.anchor[1]).toBeLessThan(-0.5);
  expect(r.anchor[1]).toBeGreaterThan(-0.5508);
});

test('枪口火光：被枪体遮挡，不盖在枪口上（Tier 4 像素，用户实玩报告）', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  /**
   * 用户 2026-12-04：「火光盖住了枪口，应该在枪口的前方，被枪口遮挡，
   * 跟火星一样被枪口遮挡」（附截图：白色火球压在枪管之上）。
   *
   * 判据 = **单变量 A/B**：同机位、同功率、同随机源，只切 `depthTest`，
   * 量火光在枪体在场时的可见足迹。修后必须显著小于缺陷态。
   * 另拍一张**藏掉枪体**的参照，证明火光本身没被改小（否则「变小」可能是火光没了）。
   */
  const box = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    await g.selectWeapon('pistol');
    for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
    g.player.update(0.016);
    g.renderer.setAnimationLoop(null);
    if (g.viewArm?.mesh) g.viewArm.mesh.visible = false;
    const fx = g.gunMuzzleFx;
    fx.clear();
    let s = 7;
    fx._rand = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    g.player.fireWeaponOnce();
    const slot = fx.flashSlots.find((x) => x.active);
    // 钉死随机源（包围盒不随每发 rotation/scale 飘）
    slot.group.rotation.z = 0;
    slot.group.scale.setScalar(1);
    slot.uniforms.uSeed.value = 0.5;
    g.camera.updateMatrixWorld(true);
    const pts = [];
    slot.group.traverse((m) => {
      if (!m.isMesh) return;
      m.updateWorldMatrix(true, false);
      const bb = new THREE.Box3().setFromObject(m);
      for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
        const p = new THREE.Vector3(x, y, z).project(g.camera);
        pts.push([(p.x * 0.5 + 0.5) * window.innerWidth, (-p.y * 0.5 + 0.5) * window.innerHeight]);
      }
    });
    return {
      x0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))),
      y0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))),
      x1: Math.min(window.innerWidth, Math.ceil(Math.max(...pts.map((p) => p[0])))),
      y1: Math.min(window.innerHeight, Math.ceil(Math.max(...pts.map((p) => p[1])))),
      depthTest: slot.material.depthTest,
    };
  });
  const shot = async ({ power, dt, gun }) => {
    await page.evaluate(({ p, d, gv }) => {
      const g = window.__MC_GAME__;
      const slot = g.gunMuzzleFx.flashSlots.find((x) => x.bornAt > -1e8);
      slot.uniforms.uPower.value = p;
      slot.material.depthTest = d;
      slot.material.needsUpdate = true;
      g.viewWeapon.node.visible = gv;
      // 只量火光：火星与曳光都藏掉（它们的足迹也在枪口附近）
      g.gunMuzzleFx.sparkMesh.visible = false;
      g.tracerRenderer.mesh.visible = false;
      g.renderer.render(g.scene, g.camera);
    }, { p: power, d: dt, gv: gun });
    await page.waitForTimeout(200);
    return PNG.sync.read(await page.screenshot());
  };
  const diff = (a, b) => {
    let n = 0;
    for (let y = box.y0; y < box.y1; y++) {
      for (let x = box.x0; x < box.x1; x++) {
        const o = (y * a.width + x) * 4;
        const d = Math.abs(a.data[o] - b.data[o])
          + Math.abs(a.data[o + 1] - b.data[o + 1])
          + Math.abs(a.data[o + 2] - b.data[o + 2]);
        if (d > 24) n++;
      }
    }
    return n;
  };
  const noGunOff = await shot({ power: 0, dt: true, gun: false });
  const noGunOn = await shot({ power: 1, dt: true, gun: false });
  const gunOff = await shot({ power: 0, dt: true, gun: true });
  const fixed = await shot({ power: 1, dt: true, gun: true });
  const broken = await shot({ power: 1, dt: false, gun: true });
  const r = {
    noGun: diff(noGunOn, noGunOff),
    withGunFixed: diff(fixed, gunOff),
    withGunBroken: diff(broken, gunOff),
  };
  console.log('GUN FLASH OCCLUSION:', JSON.stringify({ box, ...r }));
  expect(box.depthTest, '生产缺省必须是 depthTest=true').toBe(true);
  expect(box.x1 - box.x0).toBeGreaterThan(20);
  // ① 火光本身没被改小（藏枪体时足迹完整）
  expect(r.noGun, '藏掉枪体时火光须有完整足迹').toBeGreaterThan(1000);
  // ② 缺陷态（depthTest=false）必须几乎完整盖在枪上 —— 复现用户报的现象
  expect(r.withGunBroken, '缺陷态应几乎不被遮挡').toBeGreaterThan(r.noGun * 0.8);
  // ③ 修后必须显著被遮（实测 1124 vs 3894，挡掉约 70%）
  expect(r.withGunFixed, '修后火光必须被枪体显著遮挡').toBeLessThan(r.withGunBroken * 0.6);
  // ④ 但不能被完全吃掉（枪口前方那部分仍须可见）
  expect(r.withGunFixed, '火光不得被枪体完全吃掉').toBeGreaterThan(200);
});

test('枪口火星：相对无特效基线有可见增量，且关掉后回基线（Tier 4 像素）', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  const geo = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    const { WEAPONS } = await import('/src/player/weapons/weapon-catalog.js');
    await g.selectWeapon('pistol');
    for (let i = 0; i < 120; i++) g.viewWeapon.update(1 / 60, { shooting: false });
    g.player.update(0.016);
    g.renderer.setAnimationLoop(null);
    g.viewWeapon.node.visible = false;
    g.viewArm?.mesh && (g.viewArm.mesh.visible = false);
    const fx = g.gunMuzzleFx;
    fx.clear();
    g.camera.updateMatrixWorld(true);
    // 火星沿射向前冲 ⇒ 取枪口前方一段的屏幕包围盒
    const a = WEAPONS.pistol.muzzleAnchor;
    const pts = [];
    for (const dz of [0, -0.35, -0.7]) {
      for (const dx of [-0.25, 0.25]) for (const dy of [-0.3, 0.15]) {
        const p = new THREE.Vector3(a[0] + dx, a[1] + dy, a[2] + dz)
          .applyMatrix4(g.camera.matrixWorld).project(g.camera);
        pts.push([(p.x * 0.5 + 0.5) * window.innerWidth, (-p.y * 0.5 + 0.5) * window.innerHeight]);
      }
    }
    return {
      x0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))),
      y0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))),
      x1: Math.min(window.innerWidth, Math.ceil(Math.max(...pts.map((p) => p[0])))),
      y1: Math.min(window.innerHeight, Math.ceil(Math.max(...pts.map((p) => p[1])))),
    };
  });
  /** 拍一张：sparks 开/关（同帧冻结状态，只差这一个变量） */
  const shot = async (on) => {
    await page.evaluate((visible) => {
      const g = window.__MC_GAME__;
      const fx = g.gunMuzzleFx;
      fx.clear();
      /**
       * ☠️☠️ **必须藏掉曳光**（本轮来源分解实测）：手枪开火同时写一条曳光，
       * 它的屏幕足迹就在枪口附近、落在采样框内 ⇒ 不藏的话增量里混了曳光，
       * r/g 比从 2.19 降到 1.04（实测）。
       *
       * ☠️ **只隐 mesh，不动池内部**：曾试过清 `_slots`/`_activeOrder`/重建 `_freeSlots`，
       * 实测那段让后续 `fireWeaponOnce()` 路径出错 ⇒ **sparkCount 恒 0**（静默失效，
       * 看起来像「火星没了」）。本帧已 `setAnimationLoop(null)` ⇒ update 不会再跑，
       * 置 visible=false 就够了。
       */
      const t = g.tracerRenderer;
      if (visible) {
        // ☠️ **钉死随机源**：每发颗数/方向/颜色都是随机的，不钉住会让统计逐轮飘
        let s = 7;
        fx._rand = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
        g.player.fireWeaponOnce();
        // 只留火星（火光与曳光都隐，本用例量的是火星）
        for (const s2 of fx.flashSlots) { s2.active = false; s2.uniforms.uPower.value = 0; s2.group.visible = false; }
        // 推进两帧让火星散开（否则全挤在枪口一点）
        fx.update(performance.now() + 60, 0.06);
      }
      t.mesh.visible = false;
      g.renderer.render(g.scene, g.camera);
    }, on);
    await page.waitForTimeout(200);
    return PNG.sync.read(await page.screenshot());
  };
  const off = await shot(false);
  const on = await shot(true);
  let delta = 0;
  let sumDr = 0; let sumDg = 0; let sumDb = 0;
  for (let y = geo.y0; y < geo.y1; y++) {
    for (let x = geo.x0; x < geo.x1; x++) {
      const o = (y * on.width + x) * 4;
      const dr = on.data[o] - off.data[o];
      const dg = on.data[o + 1] - off.data[o + 1];
      const db = on.data[o + 2] - off.data[o + 2];
      if (Math.abs(dr) + Math.abs(dg) + Math.abs(db) <= 10) continue;
      delta++; sumDr += dr; sumDg += dg; sumDb += db;
    }
  }
  const avg = delta ? [sumDr / delta, sumDg / delta, sumDb / delta] : [0, 0, 0];
  console.log('GUN SPARK PIXELS:', JSON.stringify({
    geo, delta, avgD: avg.map((v) => +v.toFixed(1)),
  }));
  expect(geo.x1 - geo.x0).toBeGreaterThan(20);
  expect(geo.y1 - geo.y0).toBeGreaterThan(20);
  expect(delta, '火星必须贡献可见像素（相对无特效基线）').toBeGreaterThan(80);
  /**
   * ☠️☠️ **像素色相对本特效零判别力，不要拿它当暖色判据**（本轮多次实测定正）：
   * 火星是 additive，同一颗火星叠在不同背景上经 ACES 后的色比完全不同。
   * 实测背景亮度分档（luma 每 20 一档）的增量均值：
   *   20 档 214:165:118（r/g 1.29）/ 40 档 212:162:123（1.31）/
   *   80 档 180:129:108（1.40）/ 140 档 **76:79:50（r/g 0.96，g>r！）**
   * ⇒ 任何固定阈的 r/g 判据都会随「火星落在哪块背景」飘（实测全集均值
   * 在 1.04~2.19 之间跳）。**暖色身份改由 GPU 颜色属性钉**（见下一条用例），
   * 本条只守「火星真的上屏且关掉后回基线」。
   * 仍保留一条弱方向性：红增量均值必须为正且大于蓝增量（实测 81.4 vs 37.9）。
   */
  expect(avg[0], '增量红分量必须为正').toBeGreaterThan(10);
  expect(avg[0], '增量红必须大于蓝（不是蓝火焰）').toBeGreaterThan(avg[2]);
});

test('枪口火星：GPU 颜色属性是 demo 的橙红比例（色相身份，不依赖背景）', async ({ page }) => {
  test.setTimeout(200_000);
  await BOOT(page);
  /**
   * 色相身份的**唯一可靠载体** = 写进 GPU 的 `aCol`（线性 HDR）。
   * 屏幕像素已经过 additive + ACES，色比随背景飘（上一条注释有实测分档表）。
   * demo `sparkColors = (1.0, 0.25+rand*0.6, 0.02)` × colorGain=9
   * ⇒ r 恒 9、g ∈ [2.25, 7.65]、b 恒 0.18。
   */
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { GUN_MUZZLE_FX } = await import('/src/render/gun-muzzle-fx-config.js');
    await g.selectWeapon('pistol');
    g.gunMuzzleFx.clear();
    const fx = g.gunMuzzleFx;
    let s = 7;
    fx._rand = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    g.player.fireWeaponOnce();
    const col = fx.sparkGeo.getAttribute('aCol');
    const pos = fx.sparkGeo.getAttribute('aPos');
    const rows = [];
    for (let i = 0; i < pos.count; i++) {
      if (pos.getW(i) <= 0) continue;
      rows.push([col.getX(i), col.getY(i), col.getZ(i)]);
    }
    return { rows, gain: GUN_MUZZLE_FX.colorGain, base: [...GUN_MUZZLE_FX.color], greenRange: GUN_MUZZLE_FX.colorGreenRange };
  });
  console.log('GUN SPARK GPU COLOR:', JSON.stringify(r));
  expect(r.rows.length, '必须有火星写进 GPU').toBeGreaterThan(0);
  for (const [cr, cg, cb] of r.rows) {
    expect(cr).toBeCloseTo(r.base[0] * r.gain, 4);
    expect(cb).toBeCloseTo(r.base[2] * r.gain, 4);
    expect(cg).toBeGreaterThanOrEqual(r.base[1] * r.gain - 1e-4);
    expect(cg).toBeLessThanOrEqual((r.base[1] + r.greenRange) * r.gain + 1e-4);
    // 橙红身份：r > g > b（逐颗，不依赖背景）
    expect(cr, 'r 必须最大').toBeGreaterThan(cg);
    expect(cg, 'g 必须大于 b').toBeGreaterThan(cb);
  }
});