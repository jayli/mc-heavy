// tests/turret-muzzle-flash.spec.mjs — 炮塔枪口火光（2026-12-15）
//
// 分工（docs/testing-policy.md §2.4）：
//   · 常量 / 池生命周期 / Game.fireProjectile 原型壳 → `src/tests/test-turret-muzzle-fx.js`（Tier 1）；
//   · 本 spec 只验**真游戏页接线**与 **Tier 4 GPU 像素**：
//     ① 真实炮塔开火 → 火光池被点亮（bornAt 持久保留，轮询不会漏 45ms），停火后到期回全隐藏；
//     ② g.fireProjectile 同步点亮且位置逐位等于 controller.muzzle() 的炮口；
//     ③ 反射 pass hidden 名单包含炮塔火光 meshes（不画进水面倒影）；
//     ④ Tier 4：星芒是柔光不是白方块；
//     ⑤ Tier 4：fire 当场就上屏（不写任何 uniform，不靠下一帧 update）。
//
// ⚠️ **短命特效**：火光 45ms ⇒ 同步评估内**不得插任何 await**；轮询用 `bornAt > -1e8`
// （到期后 bornAt 仍保留）。
// ⚠️ 仓内**没有** `startGame(page)` / 共享 helper —— 以下 helper 本地复制。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

/** 等世界真正稳定（同 tests/projectiles.spec.mjs）。 */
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

// 钉 seed（地形确定性）；weather=clear 让像素用例不受雷雨干扰。
const URL = '/?vd=2&seed=12345&weather=clear';

async function boot(page) {
  await page.goto(URL);
  await waitWorldSettled(page);
}

/**
 * 在出生点 column 内找一个合法落点并放炮塔（照 projectiles.spec.mjs 的探测逻辑）。
 * 返回 `{ turretId, pivot }`；失败返回 null。
 */
async function placeTurretInSpawnColumn(page) {
  return page.evaluate(() => {
    const g = window.__MC_GAME__;
    const px = Math.floor(g.player.physics.pos.x), pz = Math.floor(g.player.physics.pos.z);
    const cx = Math.floor(px / 16), cz = Math.floor(pz / 16);
    let origin = null;
    for (let ox = cx * 16 + 1; ox <= cx * 16 + 14 && !origin; ox++) {
      for (let oz = cz * 16 + 1; oz <= cz * 16 + 14 && !origin; oz++) {
        let gy = null;
        for (let y = 90; y > -32; y--) { if (g.world.getBlockId(ox, y, oz) !== 0) { gy = y; break; } }
        if (gy === null || !g.world.isSolid(ox, gy, oz)) continue;
        let clear = true;
        for (let dx = -1; dx <= 1 && clear; dx++) {
          for (let dz = -1; dz <= 1 && clear; dz++) {
            for (let dy = 1; dy <= 4; dy++) {
              if (g.world.getBlockId(ox + dx, gy + dy, oz + dz) !== 0) clear = false;
            }
          }
        }
        if (clear) origin = [ox, gy, oz];
      }
    }
    if (!origin) return null;
    const r = g.placeTurret(origin);
    const c = g.turrets.controllers().get(r.id);
    if (!c) return null;
    return { turretId: r.id, pivot: c.pivot() };
  });
}

/** 在炮塔 +X 方向生成丧尸（照 projectiles.spec.mjs）。返回 zid（失败 null）。 */
async function spawnZombieAhead(page, pivot) {
  return page.evaluate((p) => {
    const g = window.__MC_GAME__;
    const zx = Math.floor(p[0]) + 4, zz = Math.floor(p[2]);
    const zy = Math.floor(p[1]) - 2;
    g.editor.setBlock({ x: zx, y: zy - 1, z: zz, id: g.registry.idOf('stone') });
    g.editor.setBlock({ x: zx, y: zy, z: zz, id: 0 });
    g.editor.setBlock({ x: zx, y: zy + 1, z: zz, id: 0 });
    return g.zombies.spawn([zx + 0.5, zy, zz + 0.5], { source: 'turret-muzzle-flash-spec' });
  }, pivot);
}

test('真实炮塔开火 → 火光池被点亮，停火后到期回全隐藏', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const placed = await placeTurretInSpawnColumn(page);
  expect(placed).not.toBe(null);

  // 开火前：20 个 group 常驻 scene，必须全部隐藏（空载 draw call 基线）；容量派生自 maxTurrets
  const idle = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { TURRET } = await import('/src/entities/turrets/turret-config.js');
    const fx = g.turretMuzzleFx;
    return {
      capacity: fx.capacity, maxTurrets: TURRET.maxTurrets, slots: fx._slots.length,
      allHidden: fx.meshes.every((m) => !m.visible),
      active: fx.activeCount(),
      anyBorn: fx._slots.some((s) => s.bornAt > -1e8),
    };
  });
  expect(idle.capacity, '容量须派生自 TURRET.maxTurrets').toBe(idle.maxTurrets);
  expect(idle.slots).toBe(idle.maxTurrets);
  expect(idle.allHidden, '空载须全部隐藏').toBe(true);
  expect(idle.active).toBe(0);
  expect(idle.anyBorn, '放置后尚未开火（尚未生成丧尸）').toBe(false);

  const zid = await spawnZombieAhead(page, placed.pivot);
  expect(zid).not.toBe(null);

  // 真实炮塔路径：controller.update → onFire → fireProjectile → turretMuzzleFx.fire
  // ⚠️ 用 bornAt 轮询（到期后仍保留）—— 45ms 的可见窗口不会漏掉
  await page.waitForFunction(
    () => window.__MC_GAME__.turretMuzzleFx._slots.some((s) => s.bornAt > -1e8),
    null, { timeout: 20_000, polling: 100 },
  );
  const fired = await page.evaluate(() => {
    const fx = window.__MC_GAME__.turretMuzzleFx;
    const slot = fx._slots.find((s) => s.bornAt > -1e8);
    return {
      children: slot.group.children.length,
      depthTest: slot.material.depthTest,
      bornAt: slot.bornAt,
    };
  });
  expect(fired.children, '只有一片星芒（无 blade）').toBe(1);
  expect(fired.depthTest, '须被炮管遮挡').toBe(true);
  expect(fired.bornAt).toBeGreaterThan(0);

  // 停火：拆掉炮塔（关键 obsidian → controller 注销），等最后一片火光 45ms 到期
  await page.evaluate((turretId) => {
    const g = window.__MC_GAME__;
    const a = g.turrets.anchorOf(turretId);
    if (a) g.editor.setBlock({ x: a[0], y: a[1], z: a[2], id: 0 });
  }, placed.turretId);
  await page.waitForFunction(() => {
    const fx = window.__MC_GAME__.turretMuzzleFx;
    return fx.activeCount() === 0 && fx.meshes.every((m) => !m.visible);
  }, null, { timeout: 20_000, polling: 100 });
});

test('fireProjectile 同步点亮且位置逐位等于炮口（真实页同步 evaluate）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const placed = await placeTurretInSpawnColumn(page);
  expect(placed).not.toBe(null);
  const r = await page.evaluate(async (turretId) => {
    const g = window.__MC_GAME__;
    const { TURRET_MUZZLE_FX } = await import('/src/entities/turrets/turret-config.js');
    const c = g.turrets.controllers().get(turretId);
    if (!c) return null;
    const m = c.muzzle();
    // ☠️ 夹具闩门：默认相机朝向恰好与炮管平行（投影≈零）⇒ 对齐断言会进回退分支而恒真。
    // 显式给一个斜向相机（yaw 0.7 / pitch 0.15），并把相机放到炮口斜后上方：
    // 炮口须在相机前方（q>0，否则进后景回退分支）且偏离屏幕中心（透视切线与正射式有差异）。
    const { Euler, Vector3 } = await import('three');
    g.camera.quaternion.setFromEuler(new Euler(0.15, 0.7, 0, 'YXZ'));
    const fwd = new Vector3(0, 0, -1).applyQuaternion(g.camera.quaternion);
    const right = new Vector3(1, 0, 0).applyQuaternion(g.camera.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(g.camera.quaternion);
    g.camera.position.set(
      m.position[0] - fwd.x * 8 + right.x * 4 + up.x * 1.5,
      m.position[1] - fwd.y * 8 + right.y * 4 + up.y * 1.5,
      m.position[2] - fwd.z * 8 + right.z * 4 + up.z * 1.5);
    g.camera.updateMatrixWorld(true);
    const fx = g.turretMuzzleFx;
    fx.update(1e12);   // 清空历史火光（走真实 update 路径；⚠️ ⚠️ 该池无 clear()）
    const before = fx.activeCount();
    g.fireProjectile(m.position, m.direction, turretId, 5000);
    // ⚠️ 同步立刻取样（45ms 短命，不得插任何 await）
    const active = fx.activeCount();
    const slot = fx._slots.find((s) => s.active);
    const star = slot.group.children[0];
    // 四元数旋转（开火后不得再 await）
    const rot = (q, v) => {
      const x = q.x, y = q.y, z = q.z, w = q.w;
      const ix = w * v[0] + y * v[2] - z * v[1];
      const iy = w * v[1] + z * v[0] - x * v[2];
      const iz = w * v[2] + x * v[1] - y * v[0];
      const iw = -x * v[0] - y * v[1] - z * v[2];
      return [
        ix * w + iw * -x + iy * -z - iz * -y,
        iy * w + iw * -y + iz * -x - ix * -z,
        iz * w + iw * -z + ix * -y - iy * -x,
      ];
    };
    const qc = g.camera.quaternion;
    // 期望：真实透视投影两点（炮口 / 炮口+0.5·方向）的 NDC 位移方向，再转回世界
    const a = new Vector3(m.position[0], m.position[1], m.position[2]).project(g.camera);
    const b = new Vector3(m.position[0], m.position[1], m.position[2])
      .addScaledVector(new Vector3(m.direction[0], m.direction[1], m.direction[2]), 0.5)
      .project(g.camera);
    // ⚠️ project() 返回 NDC（X 已乘 1/aspect）；乘回 aspect 才是相机平面内等比例方向
    const pdx = (b.x - a.x) * g.camera.aspect;
    const pdy = b.y - a.y;
    const projLen = Math.hypot(pdx, pdy);
    const expectY = projLen > 1e-6
      ? rot(qc, [pdx / projLen, pdy / projLen, 0])
      : rot(qc, [0, 1, 0]);
    const actualY = rot(slot.group.quaternion, [0, 1, 0]);
    return {
      before, active,
      power: slot.uniforms.uPower.value,
      visible: slot.group.visible,
      children: slot.group.children.length,
      depthTest: slot.material.depthTest,
      stretch: star.scale.y,
      shift: star.position.y,
      cfgStretch: TURRET_MUZZLE_FX.stretch,
      cfgShift: TURRET_MUZZLE_FX.forwardShift,
      projLen,
      expectY, actualY,
      dx: slot.group.position.x - m.position[0],
      dy: slot.group.position.y - m.position[1],
      dz: slot.group.position.z - m.position[2],
    };
  }, placed.turretId);
  console.log('TURRET FLASH CASE2:', JSON.stringify({
    stretch: r?.stretch, shift: r?.shift, projLen: r?.projLen,
    expectY: r?.expectY, actualY: r?.actualY,
  }));
  expect(r).not.toBe(null);
  expect(r.projLen, '夹具闩门：炮管在屏幕平面上的投影须非零（否则对齐断言零判别力）').toBeGreaterThan(0.01);
  expect(r.before).toBe(0);
  expect(r.active).toBe(1);
  expect(r.power).toBe(1);
  expect(r.visible).toBe(true);
  expect(r.children).toBe(1);
  expect(r.depthTest).toBe(true);
  expect(r.stretch, '星芒须沿长轴拉长（stretch 来自 TURRET_MUZZLE_FX）').toBe(r.cfgStretch);
  expect(r.shift).toBe(r.cfgShift);
  expect(Math.hypot(r.dx, r.dy, r.dz), '火光位置须逐位等于控制器的炮口').toBeLessThan(1e-9);
  const d = Math.hypot(
    r.actualY[0] - r.expectY[0], r.actualY[1] - r.expectY[1], r.actualY[2] - r.expectY[2]);
  expect(d, '星芒长轴（local +Y）须对齐炮管方向在屏幕上的投影').toBeLessThan(1e-6);
});

test('反射 pass hidden 名单包含炮塔火光 meshes', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    // 照 pickaxe.spec.mjs 判据 20 的触发方式：等跨过一次反射 tick
    await new Promise((res) => setTimeout(res, 500));
    const hidden = g._reflectHidden || [];
    return {
      has: hidden.includes(g.turretMuzzleFx.meshes[0]),
      len: hidden.length,
      enabled: g._reflectEnabled,
      hasOcean: !!g.ocean?.plane,
    };
  });
  console.log('TURRET FLASH REFLECT:', JSON.stringify(r));
  expect(r.enabled).toBe(true);
  expect(r.has, '火光 meshes 必须在反射 hidden 里（否则水里出现火光 + 多付 draw call）').toBe(true);
});

/** 矩形内亮像素统计（同 gun-muzzle-fx.spec 的口径）。 */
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

/** 相对基线的**增量**统计（火光真足迹；理由见 pitfalls「量火光面积不能用绝对 luma 阈值」）。 */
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

/** 增量足迹的屏幕包围盒（用于判「拉长」的宽高比）。 */
function deltaBBox(on, off, x0, y0, x1, y1) {
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity; let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * on.width + x) * 4;
      const d = (on.data[o] - off.data[o])
        + (on.data[o + 1] - off.data[o + 1])
        + (on.data[o + 2] - off.data[o + 2]);
      if (d > 24) {
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return { count, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** 停帧循环 + 藏宿主（HUD / 海面 / 弹丸拖尾）+ 相机仰望天空的干净像素环境。 */
async function preparePixelScene(page) {
  await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    g.dayNight.setStyle('noon');
    g.renderer.setAnimationLoop(null);
    document.getElementById('hud-root').style.display = 'none';
    if (g.ocean?.plane) g.ocean.plane.visible = false;
    // ☠️ 炮弹拖尾与火光同点：不藏会污染火光像素（同 gun-muzzle「先藏掉自带同色的宿主」）
    g.projectileRenderer.mesh.visible = false;
  });
  // 等 setStyle 的 uniform 落定（已停帧 ⇒ 先让出一次事件循环再由下一步渲染）
  await page.waitForTimeout(50);
}

test('炮塔火光：是柔光星芒而不是白方块（Tier 4 像素）', async ({ page }) => {
  test.setTimeout(200_000);
  await boot(page);
  await preparePixelScene(page);
  const box = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    // 抬头看天（背景干净），把火光放在视野前方 6 格（相机空间前方空中）
    g.camera.quaternion.setFromEuler(new THREE.Euler(0.5, 0, 0, 'YXZ'));
    g.camera.updateMatrixWorld(true);
    const dir = new THREE.Vector3();
    g.camera.getWorldDirection(dir);
    const pos = [
      g.camera.position.x + dir.x * 6,
      g.camera.position.y + dir.y * 6 + 0.6,
      g.camera.position.z + dir.z * 6,
    ];
    const fx = g.turretMuzzleFx;
    fx.update(1e12);   // 清空（该池无 clear()）
    // 炮管方向 = 相机屏幕右方（world）⇒ 火光应沿屏幕水平方向拉长（2026-12-15 用户：「像枪口向前喷射」）
    const muzzleDir = new THREE.Vector3().setFromMatrixColumn(g.camera.matrixWorld, 0);
    g.fireProjectile(pos, [muzzleDir.x, muzzleDir.y, muzzleDir.z], 'px', 1000);
    const slot = fx._slots.find((s) => s.bornAt === 1000);
    // ☠️ 钉死随机源（uSeed 随机改星芒角向形状）⇒ 包围盒/阈值才稳定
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
      blending: slot.material.blending,
      lights: slot.material.lights,
      depthTest: slot.material.depthTest,
    };
  });
  /** 同机位只改功率拍一张（对照只差这一个变量） */
  const shot = async (power) => {
    await page.evaluate((p) => {
      const g = window.__MC_GAME__;
      const slot = g.turretMuzzleFx._slots.find((s) => s.bornAt === 1000);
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
  const bbox = deltaBBox(full, base, box.x0, box.y0, box.x1, box.y1);
  const boxArea = (box.x1 - box.x0) * (box.y1 - box.y0);
  console.log('TURRET FLASH PIXELS:', JSON.stringify({ box, boxArea, ...s, midDelta: sMid.delta, absFill: abs.fill, bbox }));
  expect(box.x1 - box.x0, '火光包围盒须有宽度').toBeGreaterThan(10);
  expect(box.y1 - box.y0, '火光包围盒须有高度').toBeGreaterThan(10);
  expect(s.delta, '火光须有可见足迹').toBeGreaterThan(200);
  expect(s.delta / boxArea, '火光不得填满包围盒（白方块态 ≈ 1.0）').toBeLessThan(0.85);
  expect(bbox.w, '沿炮管投影方向拉长：增量足迹须明显宽于高（方向 = 屏幕右方）')
    .toBeGreaterThan(bbox.h * 1.3);
  expect(s.rowMax, '火光须有可见宽度').toBeGreaterThan(8);
  expect(s.rowMin / s.rowMax, '逐行宽度须有变化（星芒 vs 方块）').toBeLessThan(0.8);
  expect(s.warm, '火光须有暖橙像素（弱阈，主判据是共用材质实测结论）').toBeGreaterThan(0);
  expect(sMid.delta, '功率 0.4 的足迹须小于满功率').toBeLessThan(s.delta);
  expect(sMid.delta).toBeGreaterThan(0);
  expect(box.blending, 'NormalBlending（additive 在亮天空必钳白）').toBe(1);
  expect(box.lights).toBe(false);
  expect(box.depthTest, '须被炮管/地形遮挡（同手枪实测口径）').toBe(true);
});

test('炮塔火光：fire 当场就上屏，不靠下一帧 update（Tier 4 像素）', async ({ page }) => {
  test.setTimeout(200_000);
  await boot(page);
  await preparePixelScene(page);
  /**
   * ☠️ 上一条像素用例自己写 `uPower`，会把「fire 不当场点亮」这个缺陷掩盖
   * （gun-muzzle 已实测记录）。故另立一条：**不碰任何 uniform / visible**，
   * 只走真实 `g.fireProjectile(...)` 路径，同步 render 后立刻拍。
   */
  const geo = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    g.camera.quaternion.setFromEuler(new THREE.Euler(0.5, 0, 0, 'YXZ'));
    g.camera.updateMatrixWorld(true);
    const dir = new THREE.Vector3();
    g.camera.getWorldDirection(dir);
    const pos = [
      g.camera.position.x + dir.x * 6,
      g.camera.position.y + dir.y * 6 + 0.6,
      g.camera.position.z + dir.z * 6,
    ];
    // 用相机 right/up 轴投影采样盒：右/左 ±0.6；上 −0.65 / +1.65（方向 ≈ 相机前向 ⇒ 回退相机朝向，
    // 星光沿相机 up 拉长（scale.y=stretch × flashSize 0.9，再前移 0.5）⇒ 盒须覆盖拉长后的焰尾）
    const right = new THREE.Vector3().setFromMatrixColumn(g.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(g.camera.matrixWorld, 1);
    const pts = [];
    for (const sx of [-0.6, 0.6]) for (const sy of [-0.65, 1.65]) {
      const p = new THREE.Vector3(
        pos[0] + right.x * sx + up.x * sy,
        pos[1] + right.y * sx + up.y * sy,
        pos[2] + right.z * sx + up.z * sy,
      ).project(g.camera);
      pts.push([(p.x * 0.5 + 0.5) * window.innerWidth, (-p.y * 0.5 + 0.5) * window.innerHeight]);
    }
    return {
      pos, dir: [dir.x, dir.y, dir.z],
      x0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))),
      y0: Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))),
      x1: Math.min(window.innerWidth, Math.ceil(Math.max(...pts.map((p) => p[0])))),
      y1: Math.min(window.innerHeight, Math.ceil(Math.max(...pts.map((p) => p[1])))),
    };
  });
  const shot = async (fire) => {
    await page.evaluate(({ doFire, pos, dir }) => {
      const g = window.__MC_GAME__;
      g.turretMuzzleFx.update(1e12);   // 清空（该池无 clear()）
      if (doFire) {
        // ☠️ 只走真实接线路径，**不写任何 uniform / visible**
        g.fireProjectile(pos, dir, 'px', performance.now());
      }
      g.renderer.render(g.scene, g.camera);
    }, { doFire: fire, pos: geo.pos, dir: geo.dir });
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
  console.log('TURRET FLASH IMMEDIATE:', JSON.stringify({ geo, delta }));
  expect(geo.x1 - geo.x0, '采样盒须有宽度').toBeGreaterThan(20);
  expect(geo.y1 - geo.y0, '采样盒须有高度').toBeGreaterThan(20);
  expect(delta, 'fire 后未跑 update 就必须有火光上屏').toBeGreaterThan(200);
});
