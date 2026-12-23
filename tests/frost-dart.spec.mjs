// tests/frost-dart.spec.mjs — 战锤蓄力大招「飞冰」的 E2E + Tier 4 像素实测（2026-12-23）
//
// 设计：docs/superpowers/specs/2026-12-23-mace-frost-dart-design.md
//
// ## 为什么必须像素实测（AGENTS.md Tier 4）
// 冰晶/拖尾/尖刺冠/星芒全在 GPU 求值。数据层（`frostDartDebugState().phase`、`meshes[i].visible`）
// 对，画面仍可能全错（`vec3(Color)` 纯黑零报错 / vertexNode 漏设 / 忘记 fog:false /
// 星芒贴图没接上）。这些缺陷下所有计数类判据全绿。
//
// ## 三条既有教训
//   · 量 draw call 必须 `?shadows=0&reflect=0`；
//   · 两侧先藏 HUD/蓄力环/战锤视图模型（宿主噪声源）；
//   · 阈值在 1280×720（Playwright 默认 viewport）下标定。
import { test, expect } from 'playwright/test';
import { PNG } from 'pngjs';

const SEED = 12345;
/** 第二秒内松手 ⇒ 飞冰（进入第 2 秒即可发） */
const HOLD_MS = 1500;
/** 飞行 24/60=0.4s + 冰爆 1.5s ⇒ 2.2s 后应回 idle */
const SETTLE_MS = 2200;

async function waitWorldReady(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
}

/** 开阔地（远离城市） + 等 world-ready 队列收敛（传送后 column 加载会让 draw call 自然波动） */
async function gotoOpenField(page, { ox = 1200, oz = 1200 } = {}) {
  await page.evaluate(async ([dx, dz]) => {
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    g._teleportTo(Math.floor(p.x) + dx, 45, Math.floor(p.z) + dz);
    await new Promise((r) => setTimeout(r, 3000));
  }, [ox, oz]);
  await page.waitForFunction(() => {
    const s = window.__MC_GAME__.scheduler.stats();
    return s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0
      && s.pendingMesh === 0 && s.lightInflight === 0 && s.lightQueued === 0 && s.uploadQueue === 0;
  }, null, { timeout: 90_000 });
  // 传送后镜头继续下坠/地形列补齐时 draw call 会变，等它稳定到相邻 300ms 不变
  await page.waitForFunction(() => {
    const now = window.__MC_GAME__.renderStats().drawCalls;
    const prev = window.__DC_PREV__;
    window.__DC_PREV__ = now;
    if (prev === now) { window.__DC_STABLE__ = (window.__DC_STABLE__ || 0) + 1; } else { window.__DC_STABLE__ = 0; }
    return window.__DC_STABLE__ >= 3;
  }, null, { timeout: 60_000, polling: 100 });
}

/** 选战锤 + 平视 + 藏 HUD/战锤视图模型 + 冻住场景动态（像素用例前置） */
async function setupVisual(page) {
  await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    await g.selectWeapon('mace');
    await new Promise((r) => setTimeout(r, 800));
    g.player.setTestAim([0, -0.08, -1]);
    for (const el of document.querySelectorAll('#hud-root > *')) el.style.display = 'none';
    const sb = document.getElementById('settings-btn'); if (sb) sb.style.display = 'none';
    const ch = document.getElementById('crosshair'); if (ch) ch.style.display = 'none';
    const ring = document.getElementById('mc-charge-ring'); if (ring) ring.style.display = 'none';
    if (g.maceView?.mesh) g.maceView.mesh.visible = false;
    g.ocean.update = () => {};
    g.dayNight.update = () => {};
    if (g.sky) { g.sky.sunSprite.visible = false; g.sky.moonSprite.visible = false; }
    await new Promise((r) => setTimeout(r, 500));
  });
}

/** 差分统计：总差分数 / 冷蓝簇（冰是冷色：db > dr）/ 近白数 */
function diffStats(before, after) {
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  let diff = 0, blue = 0, nearWhite = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const dr = b.data[i] - a.data[i];
    const dg = b.data[i + 1] - a.data[i + 1];
    const db = b.data[i + 2] - a.data[i + 2];
    if (Math.abs(dr) + Math.abs(dg) + Math.abs(db) > 12) {
      diff++;
      if (db > dr + 20 && db > 60) blue++;
    }
    if (b.data[i] > 245 && b.data[i + 1] > 245 && b.data[i + 2] > 245) nearWhite++;
  }
  return { diff, blue, nearWhite, total: a.width * a.height };
}

test.describe('飞冰（frost-dart，2026-12-23）', () => {
  test('判据 1：1.5s 松手发 frost-dart，命中最近实体扣 50，不破方块、不击退', async ({ page }) => {
    await page.goto(`/?seed=${SEED}&vd=4`);
    await waitWorldReady(page);
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      // 朝前方放一只丧尸，瞄准它躯干
      const p = g.player.physics.pos;
      const aim0 = g.player._buildAim();
      const pos = [p.x + aim0.forward[0] * 8, p.y, p.z + aim0.forward[2] * 8];
      const id = g.zombies.spawn(pos, { source: 'test' });
      g.zombies.update = () => {};
      const cam = g.camera.position;
      g.player.setTestAim([pos[0] - cam.x, pos[1] + 0.9 - cam.y, pos[2] - cam.z]);
      await new Promise((res) => setTimeout(res, 100));
      const h0 = g.zombies.get(id).health;
      const zpos0 = [...g.zombies.get(id).position];
      // 真实 controller 路径：按住 1.5s 松手
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 1500));
      const effects = g.player.weaponController.pointerUp(g.player._buildAim());
      const dart = effects.find((e) => e.type === 'frost-dart') ?? null;
      const justAfter = g.zombies.get(id)?.health ?? null;
      await new Promise((res) => setTimeout(res, 300));
      const later = g.zombies.get(id)?.health ?? null;
      const zpos1 = [...g.zombies.get(id).position];
      return {
        h0, justAfter, later, zpos0, zpos1,
        fired: !!dart,
        hits: dart?.hits?.length ?? 0,
        kind: dart?.impactKind ?? null,
        len: dart?.length ?? 0,
        range: 24,
      };
    });
    expect(r.fired, '1.5s 松手必须发 frost-dart').toBe(true);
    expect(r.hits, '单体：命中 1 个').toBe(1);
    expect(r.justAfter, '扣 50 血').toBe(r.h0 - 50);
    expect(r.later, '只扣一次').toBe(r.justAfter);
    expect(r.kind, '命中实体').toBe('entity');
    expect(r.len, '截到实体表面（< 射程）').toBeLessThan(r.range);
    // 不击退：位置不变
    const moved = Math.hypot(r.zpos1[0] - r.zpos0[0], r.zpos1[1] - r.zpos0[1], r.zpos1[2] - r.zpos0[2]);
    expect(moved, '飞冰不击退').toBeLessThan(0.01);
  });

  test('判据 2：短按（0.3s）只挥锤，不发飞冰；静默期无蓄力视觉', async ({ page }) => {
    await page.goto(`/?seed=${SEED}&vd=4`);
    await waitWorldReady(page);
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      const downEffects = g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 300));
      const ring = document.getElementById('mc-charge-ring');
      const ringOnDuringSilent = ring.classList.contains('mc-nc-on');
      const orbVisibleSilent = g.stormLance.orbMesh.visible;
      const upEffects = g.player.weaponController.pointerUp(g.player._buildAim());
      return {
        types: [...downEffects, ...upEffects].map((e) => e.type),
        ringOnDuringSilent, orbVisibleSilent,
      };
    });
    expect(r.types.includes('frost-dart'), '短按不得发飞冰').toBe(false);
    expect(r.types.includes('melee'), '短按仍挥锤').toBe(true);
    expect(r.ringOnDuringSilent, '静默期蓄力环不得出现').toBe(false);
    expect(r.orbVisibleSilent, '静默期蓄力球不得出现').toBe(false);
  });

  test('判据 3：蓄力期（1.3s）蓄力环出现、蓄力球可见；松手后蓄力球熄灭', async ({ page }) => {
    await page.goto(`/?seed=${SEED}&vd=4`);
    await waitWorldReady(page);
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 1300));
      const ring = document.getElementById('mc-charge-ring');
      const on = ring.classList.contains('mc-nc-on');
      const off = Number(ring.querySelector('.mc-nc-arc').getAttribute('stroke-dashoffset'));
      const orbVisible = g.stormLance.orbMesh.visible;
      const haloVisible = g.stormLance.haloMesh.visible;
      g.player.weaponController.pointerUp(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 200));
      return { on, off, orbVisible, haloVisible, afterOn: ring.classList.contains('mc-nc-on') };
    });
    expect(r.on, '1.3s 蓄力环必须出现').toBe(true);
    expect(r.off, '蓄力环应有进度（dashoffset < 周长）').toBeLessThan(2 * Math.PI * 18 - 1);
    expect(r.orbVisible, '蓄力球必须可见').toBe(true);
    expect(r.haloVisible, '蓄力光晕必须可见').toBe(true);
    expect(r.afterOn, '松手后蓄力环必须消失').toBe(false);
  });

  test('判据 4：飞冰不破坏方块（即使 gunBlockDamage 开着）且被墙截断', async ({ page }) => {
    await page.goto(`/?seed=${SEED}&vd=4`);
    await waitWorldReady(page);
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      g.setGunBlockDamage(true);
      g.player.setTestAim([0, -0.3, -1]);
      await new Promise((res) => setTimeout(res, 100));
      const p = g.player.physics.pos;
      const cells = [];
      for (let d = 2; d <= 20; d++) {
        for (let dy = -3; dy <= 1; dy++) {
          const x = Math.floor(p.x), y = Math.floor(p.y) + dy, z = Math.floor(p.z) - d;
          cells.push([x, y, z, g.world.getBlockId(x, y, z)]);
        }
      }
      const h0 = g.frostDartDebugState().impacts;
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 1500));
      const effects = g.player.weaponController.pointerUp(g.player._buildAim());
      const dart = effects.find((e) => e.type === 'frost-dart');
      await new Promise((res) => setTimeout(res, 2000));
      const changed = cells.filter(([x, y, z, id]) => g.world.getBlockId(x, y, z) !== id);
      return {
        fired: !!dart, changed: changed.length, sampled: cells.length,
        kind: dart?.impactKind ?? null, len: dart?.length ?? 0,
        impactsAfter: g.frostDartDebugState().impacts - h0,
      };
    });
    expect(r.fired).toBe(true);
    expect(r.sampled, '必须真采样了方块').toBeGreaterThan(50);
    expect(r.changed, '飞冰绝不能改任何方块').toBe(0);
    expect(r.kind, '撞到地面/方块').toBe('block');
    expect(r.impactsAfter, '到达落点触发一次撞击回调').toBe(1);
  });

  test('判据 5：命中回调接线（碎冰/落点音）—— 渲染器到达落点触发 onImpact', async ({ page }) => {
    await page.goto(`/?seed=${SEED}&vd=4`);
    await waitWorldReady(page);
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      g.player.setTestAim([0, 0.4, -1]);   // 仰视 → 打空气 ⇒ 不发碎冰不应有音
      await new Promise((res) => setTimeout(res, 100));
      const before = g.frostDartDebugState().impacts;
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 1500));
      g.player.weaponController.pointerUp(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 60));
      const during = g.frostDartDebugState();
      await new Promise((res) => setTimeout(res, 2200));
      const after = g.frostDartDebugState();
      return { before, during, after };
    });
    expect(['flying', 'burst'], '松手后应在飞行或冰爆阶段').toContain(r.during.phase);
    expect(r.after.impacts - r.before, '到达落点回调一次').toBe(1);
    expect(r.after.phase, '结束后回 idle').toBe('idle');
    expect(r.after.meshes, 'mesh 数恒定 7').toBe(7);
  });

  test('判据 6：Tier 4 像素 —— 飞冰真的上屏且是冷蓝白簇', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/?seed=${SEED}&vd=6&shadows=0&reflect=0&ambient=0`);
    await waitWorldReady(page);
    await gotoOpenField(page);
    await setupVisual(page);

    // 噪声底
    const n1 = await page.screenshot();
    await page.waitForTimeout(400);
    const n2 = await page.screenshot();
    const noise = diffStats(n1, n2);

    // 松手前基线（满蓄力态，藏掉蓄力球避免混进差分）
    await page.evaluate(async (holdMs) => {
      const g = window.__MC_GAME__;
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((r) => setTimeout(r, holdMs));
      // 松手同帧藏蓄力球，只留飞冰
      g.stormLance.orbMesh.visible = false;
      g.stormLance.haloMesh.visible = false;
      g.player.weaponController.pointerUp(g.player._buildAim());
    }, HOLD_MS);
    // 松手后 0.12s：飞冰正在半空
    await page.waitForTimeout(120);
    const shot = await page.screenshot();
    const st = await page.evaluate(() => ({
      phase: window.__MC_GAME__.frostDartDebugState().phase,
      active: window.__MC_GAME__.frostDartDebugState().active,
    }));
    // 基线：因为蓄力态截图之前没拍，这里用松手前的空场重拍会与画面不符 ⇒ 用「蓄力前」截的 n2 作基线？
    // n2 是选锤后的静息态（无特效），直接拿它作基线（与松手后 0.12s 同机位同视角）
    const s = diffStats(n2, shot);

    expect(st.phase, '截图时必须在飞行/冰爆阶段').not.toBe('idle');
    expect(noise.diff, `噪声底必须接近 0，实测 ${noise.diff}`).toBeLessThan(50);
    expect(s.diff, `飞冰必须占一块屏幕，实测 ${s.diff}`).toBeGreaterThan(800);
    expect(s.blue, `冷蓝白簇必须存在，实测 ${s.blue}`).toBeGreaterThan(200);
    expect(s.nearWhite / s.total, '近白像素占比不得失控').toBeLessThan(0.1);
  });

  test('判据 7：draw call —— 空闲基线 / 飞行中增加 / 结束后回基线', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`/?seed=${SEED}&vd=6&shadows=0&reflect=0`);
    await waitWorldReady(page);
    await gotoOpenField(page);
    const r = await page.evaluate(async ([holdMs, settleMs]) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 800));
      g.player.setTestAim([0, -0.08, -1]);
      await new Promise((res) => setTimeout(res, 600));
      const idle = g.renderStats().drawCalls;
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, holdMs));
      g.player.weaponController.pointerUp(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 120));
      const firing = g.renderStats().drawCalls;
      const lit = g.frostDart.meshes.filter((m) => m.visible).length;
      await new Promise((res) => setTimeout(res, settleMs));
      const after = g.renderStats().drawCalls;
      const litAfter = g.frostDart.meshes.filter((m) => m.visible).length;
      return { idle, firing, after, lit, litAfter, phase: g.frostDartDebugState().phase };
    }, [HOLD_MS, SETTLE_MS]);
    expect(r.litAfter, '结束后全部 mesh 必须隐藏').toBe(0);
    expect(r.phase, '结束后回 idle').toBe('idle');
    expect(r.lit, '飞行中应有多个 mesh 可见').toBeGreaterThanOrEqual(2);
    expect(r.firing, `飞行中 draw call 必须增加（idle ${r.idle} → firing ${r.firing}）`)
      .toBeGreaterThan(r.idle);
    expect(r.firing - r.idle, `飞冰自身增量不得失控（实测 ${r.firing - r.idle}）`)
      .toBeLessThanOrEqual(24);
    expect(Math.abs(r.after - r.idle), `结束后必须回基线（idle ${r.idle} / after ${r.after}）`)
      .toBeLessThanOrEqual(2);
  });

  test('判据 8：连续 3 次施法无泄漏（mesh 数恒定 7、scene 节点不增、draw call 回基线）', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`/?seed=${SEED}&vd=6&shadows=0&reflect=0`);
    await waitWorldReady(page);
    await gotoOpenField(page);
    const r = await page.evaluate(async ([holdMs, settleMs]) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 800));
      g.player.setTestAim([0, -0.08, -1]);
      await new Promise((res) => setTimeout(res, 600));
      const sceneCount0 = g.scene.children.length;
      const idle0 = g.renderStats().drawCalls;
      const rounds = [];
      for (let k = 0; k < 3; k++) {
        g.player.weaponController.pointerDown(g.player._buildAim());
        await new Promise((res) => setTimeout(res, holdMs));
        g.player.weaponController.pointerUp(g.player._buildAim());
        await new Promise((res) => setTimeout(res, settleMs));
        rounds.push({
          phase: g.frostDartDebugState().phase,
          dc: g.renderStats().drawCalls,
          lit: g.frostDart.meshes.filter((m) => m.visible).length,
          meshes: g.frostDart.meshes.length,
        });
      }
      return { sceneCount0, sceneCount1: g.scene.children.length, idle0, rounds };
    }, [HOLD_MS, SETTLE_MS]);
    expect(r.sceneCount1, '不得逐次新增 scene 节点').toBe(r.sceneCount0);
    for (const [i, rd] of r.rounds.entries()) {
      expect(rd.phase, `第 ${i + 1} 次必须回 idle`).toBe('idle');
      expect(rd.lit, `第 ${i + 1} 次结束后不得有可见 mesh`).toBe(0);
      expect(rd.meshes, 'mesh 数恒为 7').toBe(7);
      // ⚠️ 用「相邻两次静止间隔」做基线而不是固定 idle0：传送后远景列补齐会让 draw call 缓慢爬升
      // （实测无施法也会 +6）。稳定后的相邻轮次应当无增量。
      if (i > 0) {
        expect(Math.abs(rd.dc - r.rounds[i - 1].dc),
          `第 ${i + 1} 次 draw call 必须回基线（相邻轮次差）`).toBeLessThanOrEqual(2);
      }
    }
  });

  test('判据 9：施法后战锤视图仍在屏上（防 onShot 收到无 recoil 事件写出 NaN）', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`/?seed=${SEED}&vd=6&shadows=0`);
    await waitWorldReady(page);
    await gotoOpenField(page);
    const r = await page.evaluate(async (holdMs) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 900));
      g.player.setTestAim([0, -0.08, -1]);
      const mesh = g.maceView.mesh;
      const posBefore = mesh.position.toArray();
      g.player.weaponController.pointerDown(g.player._buildAim());
      await new Promise((res) => setTimeout(res, holdMs));
      g.player.weaponController.pointerUp(g.player._buildAim());
      await new Promise((res) => setTimeout(res, 600));
      return { posBefore, posAfter: mesh.position.toArray(), scaleAfter: mesh.scale.toArray(), visible: mesh.visible };
    }, HOLD_MS);
    for (const v of [...r.posAfter, ...r.scaleAfter]) {
      expect(Number.isFinite(v), `战锤变换出现非有限数：${v}`).toBe(true);
    }
    expect(r.visible, '战锤必须仍可见').toBe(true);
    const drift = Math.hypot(
      r.posAfter[0] - r.posBefore[0], r.posAfter[1] - r.posBefore[1], r.posAfter[2] - r.posBefore[2],
    );
    expect(drift, `战锤位置漂移过大（${drift}）`).toBeLessThan(0.3);
  });
});
