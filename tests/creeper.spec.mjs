import { test, expect } from 'playwright/test';

// tests/creeper.spec.mjs — 苦力怕 Tier 4 实测（批次二 Task 5）
//
// ⚠️ 判据：膨胀是**几何**（12% 在静帧里看不出）⇒ 读真实 getMatrixAt 的 scale。
// ⚠️ 自爆走 computeExplosion + _applyExplosion（**不走 explodeTnt**），与火球同口径。
//
// ☠️ **本轮实测修正了一个我先前的断言**：计划里写「走 explodeTnt 会污染去重集合
//   ⇒ 同格 TNT 静默不爆」—— 实测注入后**断言仍绿**。根因：v2.97 已把键改为
//   「每次调用出口**无条件释放**」（game.js:4069），故污染风险已不存在。
//   ⇒ 下面那条用例是**回归护栏**（钉住「自爆后同格 TNT 仍可爆」这个用户可见行为），
//   **不宣称它能区分两条爆炸入口**（实测已证伪）。选 computeExplosion 的真实理由是
//   语义正确（苦力怕的格不是 TNT，不应进 TNT 引爆语义）+ 与火球保持一致。

async function boot(page) {
  await page.goto('/?seed=12345&stats=0');
  await page.waitForFunction(() => window.__MC_GAME__ && window.__MC_BOOT__?.rendererReady, null, { timeout: 120_000 });
}

test('苦力怕: 装配就位 + 可生成 + 四条伤害路径清单齐', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { WEAPON_HITTABLE_TYPES } = await import('/src/entities/entity-types.js');
    const out = {
      hasService: !!g.creepers, hasRenderer: !!g.creeperRenderer,
      hittable: WEAPON_HITTABLE_TYPES.includes('creeper'),
    };
    // 在玩家脚下附近找一个可站格生成
    const pp = g.player.physics.pos;
    let id = null;
    for (let dx = -3; dx <= 3 && !id; dx++) {
      for (let dz = -3; dz <= 3 && !id; dz++) {
        id = g.creepers.spawn([Math.floor(pp.x) + dx + 0.5, Math.floor(pp.y), Math.floor(pp.z) + dz + 0.5]);
      }
    }
    out.spawned = !!id;
    if (id) {
      const t0 = performance.now();
      const before = g.creepers.get(id).state.health;
      const res = g.damageEntity(id, 5, t0);
      out.damageWorks = res !== null && res.health === before - 5;
      // TNT 半径杀伤清单。
      // ⚠️ **时刻必须跳过无敌帧**（200ms）：两次 damage 用同一 nowMs 时
      //    第二次落在无敌帧内不扣血 ⇒ 断言假红（本轮实测到的测试自身缺陷）。
      const st = g.creepers.get(id).state;
      const t1 = t0 + 500;
      // ⚠️ **签名是 (center数组, radius, damage, nowMs)**，不是三个标量坐标！
      //    第一版传 (x,y,z,4,50,t) ⇒ center=x、radius=y ⇒ 静默打不到（本轮实测）。
      g._damageEntitiesInRadius([st.position[0], st.position[1], st.position[2]], 4, 50, t1);
      const after = g.creepers.get(id);
      out.tntWorks = !after || after.state.health < before - 5;
    }
    return out;
  });
  expect(r.hasService).toBe(true);
  expect(r.hasRenderer).toBe(true);
  expect(r.hittable, 'WEAPON_HITTABLE_TYPES 必须含 creeper').toBe(true);
  expect(r.spawned, '必须能生成苦力怕').toBe(true);
  expect(r.damageWorks, 'damageEntity 必须能扣血').toBe(true);
  expect(r.tntWorks, 'TNT 半径杀伤必须能打到 creeper').toBe(true);
});

test('苦力怕: 膨胀随引信单调增（读实例矩阵 scale）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const pp = g.player.physics.pos;
    let id = null, pos = null;
    for (let dx = -3; dx <= 3 && !id; dx++) {
      for (let dz = -3; dz <= 3 && !id; dz++) {
        const p = [Math.floor(pp.x) + dx + 0.5, Math.floor(pp.y), Math.floor(pp.z) + dz + 0.5];
        id = g.creepers.spawn(p);
        if (id) pos = p;
      }
    }
    if (!id) return { skip: true };
    const THREE = await import('three');
    const m = new THREE.Matrix4(), p3 = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    const sample = (fuse) => {
      const e = g.creepers.get(id);
      if (!e) return null;
      e.state = { ...e.state, fuse, swell: Math.min(1, fuse / 1.5) };
      // ⚠️ 用固定 nowMs 消除呼吸抖动项（sin(nowMs*0.02)*swell*0.05），否则读数有噪声
      g.creeperRenderer.sync(g.creepers.activeEntities(), 0, 1 / 60);
      const slot = g.creeperRenderer.slotOf(id);
      g.creeperRenderer.meshes.body.getMatrixAt(slot, m);
      m.decompose(p3, q, s);
      // ⚠️ **几何改真实尺寸后，实例矩阵的 scale 就是纯 swell 因子**（不再含部件尺寸）。
      // 旧版几何是单位盒、尺寸走实例 scale ⇒ 那时才需要除以部件宽度归一。
      // 现在再除一次会把 1 变成 2（本轮实测假红）。实测：fuse 0→0.75→1.49 给 1→1.06→1.119。
      return +s.x.toFixed(4);
    };
    return { at0: sample(0), atHalf: sample(0.75), atFull: sample(1.49) };
  });
  if (r.skip) test.skip();
  expect(r.at0).toBeCloseTo(1, 2);
  expect(r.atHalf).toBeGreaterThan(r.at0);
  expect(r.atFull).toBeGreaterThan(r.atHalf);
  expect(r.atFull).toBeLessThan(1.2);   // 1 + 0.12 上限（+抖动已被固定 nowMs 消除）
});

test('苦力怕: 自爆不污染 TNT 去重集合（先自爆再同格放 TNT 必须能爆）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const pp = g.player.physics.pos;
    // 在玩家附近找一格空气放苦力怕
    let id = null, cell = null;
    for (let dx = -3; dx <= 3 && !id; dx++) {
      for (let dz = -3; dz <= 3 && !id; dz++) {
        const bx = Math.floor(pp.x) + dx, by = Math.floor(pp.y), bz = Math.floor(pp.z) + dz;
        id = g.creepers.spawn([bx + 0.5, by, bz + 0.5]);
        if (id) cell = [bx, by, bz];
      }
    }
    if (!id) return { skip: true };
    // 手动置满引信 ⇒ 编排消费 ⇒ 自爆
    const e = g.creepers.get(id);
    e.state = { ...e.state, fuse: 1.5, exploded: true };
    g.creepers.update(0.05, { playerPosition: [pp.x, pp.y, pp.z], nowMs: performance.now() });
    const gone = g.creepers.get(id) === null;
    // 关键对照：在同一格放 TNT 并引爆 —— 必须成功（若走了 explodeTnt 会静默 false）
    g.editor.setBlock({ x: cell[0], y: cell[1], z: cell[2], id: g.registry.idOf('tnt') });
    const exploded = g.explodeTnt(cell[0], cell[1], cell[2]);
    return { gone, exploded, cell };
  });
  if (r.skip) test.skip();
  expect(r.gone, '自爆后自身必须立即回收（不留尸）').toBe(true);
  expect(r.exploded, '同格 TNT 必须仍能引爆（自爆不得污染去重集合）').toBe(true);
});

test('苦力怕: 空载时全部池 visible=false', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.creepers.dispose();
    g.creeperRenderer.sync([], performance.now(), 1 / 60);
    return Object.values(g.creeperRenderer.meshes).map((m) => m.visible);
  });
  expect(r.every((v) => v === false)).toBe(true);
});