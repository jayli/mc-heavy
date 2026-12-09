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

// ============ 生成入口 Epic（2026-11-30）============

test('苦力怕: 上限 20 且渲染池同步扩容（防「计数对但看不见」）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { CREEPER } = await import('/src/entities/creeper/creeper-config.js');
    const THREE = await import('three');
    // 直接沿玩家周围扫格刷满（不走按键，只验容量链路）
    const pp = g.player.physics.pos;
    let ok = 0;
    for (let dx = -8; dx <= 8 && ok < CREEPER.maxAlive; dx++) {
      for (let dz = -8; dz <= 8 && ok < CREEPER.maxAlive; dz++) {
        if (g.creepers.spawn([Math.floor(pp.x) + dx + 0.5, Math.floor(pp.y), Math.floor(pp.z) + dz + 0.5])) ok++;
      }
    }
    g.creeperRenderer.sync(g.creepers.activeEntities(), performance.now(), 1 / 60);
    // 逐部件池容量与已用槽位数
    const caps = Object.values(g.creeperRenderer.meshes).map((m) => m.instanceMatrix.count);
    const slots = g.creepers.activeEntities().map((e) => g.creeperRenderer.slotOf(e.id));
    void THREE;
    return {
      maxAlive: CREEPER.maxAlive, spawned: ok,
      rendererMax: g.creeperRenderer.maxActive,
      minCap: Math.min(...caps),
      distinctSlots: new Set(slots).size,
      badSlots: slots.filter((s) => s < 0 || s >= CREEPER.maxAlive).length,
      overCap: g.creepers.spawn([Math.floor(pp.x) + 20.5, Math.floor(pp.y), Math.floor(pp.z) + 20.5]),
    };
  });
  expect(r.maxAlive, '用户裁定上限 20').toBe(20);
  expect(r.spawned, '必须能刷满 20 只').toBe(20);
  expect(r.rendererMax, '渲染池容量必须 = CREEPER.maxAlive').toBe(r.maxAlive);
  expect(r.minCap, '每个部件的 InstancedMesh 容量都须 ≥ 20').toBeGreaterThanOrEqual(20);
  expect(r.distinctSlots, '20 只必须拿到 20 个不同槽位（否则互相覆盖）').toBe(20);
  expect(r.badSlots, '不得有越界/无效槽位').toBe(0);
  expect(r.overCap, '第 21 只必须被拒').toBe(null);
});

test('苦力怕: 按 V 真实生成一只（走玩家入口，不只走测试 API）', async ({ page }) => {
  await boot(page);
  const before = await page.evaluate(() => window.__MC_GAME__.creepers.count());
  await page.keyboard.press('KeyV');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const list = g.creepers.activeEntities();
    const last = list[list.length - 1];
    const p = g.player.physics.pos;
    return {
      count: g.creepers.count(),
      source: last?.state?.source ?? null,
      dy: last ? +(last.state.position[1] - p.y).toFixed(2) : null,
    };
  });
  expect(after.count, '按 V 必须多出一只').toBe(before + 1);
  expect(after.source, 'source 须标 debug-key').toBe('debug-key');
  // 连通洪泛的高度带 ±3（relaxed 更宽）—— 关键是**不得掉进深层矿洞**
  expect(Math.abs(after.dy), `落点与玩家高差不得过大（实测 ${after.dy}）`).toBeLessThanOrEqual(8);
});

test('苦力怕: 剑砍未死 ⇒ 红闪 + 后退 0.9 格；枪击未死 ⇒ 只红闪不退', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { WEAPONS } = await import('/src/player/weapons/weapon-catalog.js');
    const pp = g.player.physics.pos;
    let id = null;
    for (let dx = -3; dx <= 3 && !id; dx++) {
      for (let dz = -3; dz <= 3 && !id; dz++) {
        id = g.creepers.spawn([Math.floor(pp.x) + dx + 0.5, Math.floor(pp.y), Math.floor(pp.z) + dz + 0.5]);
      }
    }
    if (!id) return { skip: true };
    const st0 = g.creepers.get(id).state;
    const p0 = [...st0.position];
    const t0 = performance.now();
    // ① 枪击路径（damageEntity）—— 只红闪，不该位移
    g.damageEntity(id, 1, t0);
    const stGun = g.creepers.get(id).state;
    const gun = {
      flashed: stGun.flashedUntil > t0,
      moved: Math.hypot(stGun.position[0] - p0[0], stGun.position[2] - p0[2]),
    };
    // ② 剑击退路径（knockbackEntity，距离取 catalog 单一权威）
    const dist = WEAPONS.sword.knockbackDistance;
    const p1 = [...g.creepers.get(id).state.position];
    const okKb = g.knockbackEntity(id, dist);
    const stSword = g.creepers.get(id).state;
    const moved = Math.hypot(stSword.position[0] - p1[0], stSword.position[2] - p1[2]);
    // 方向必须是「背离玩家」
    const away = (stSword.position[0] - p1[0]) * (p1[0] - pp.x)
      + (stSword.position[2] - p1[2]) * (p1[2] - pp.z);
    return { skip: false, gun, dist, okKb, moved, away, alive: !!g.creepers.get(id) };
  });
  if (r.skip) test.skip();
  expect(r.alive, '前置：1 点伤害不该致死').toBe(true);
  expect(r.gun.flashed, '枪击未死必须置红闪').toBe(true);
  expect(r.gun.moved, '枪击不得位移（与丧尸/小动物同口径）').toBeLessThan(1e-9);
  expect(r.okKb, 'knockbackEntity 必须受理 creeper').toBe(true);
  expect(r.dist, '剑击退距离单一权威 = 0.9').toBeCloseTo(0.9, 6);
  expect(r.moved, '剑砍必须后退 0.9 格').toBeCloseTo(0.9, 6);
  expect(r.away, '位移方向必须背离玩家').toBeGreaterThan(0);
});

test('苦力怕: 徒手锤一下 ⇒ 击退是**缓动**（渲染位置滞后于物理位置），不是瞬移', async ({ page }) => {
  // 用户 2026-12-09：「苦力怕被手臂锤一下后有一个后退的动作，现在苦力怕的后退动作是闪移，
  // 要像 soldier 一样和小动物一样，要有一个缓动的动画，移动过去一格，而不是瞬移」。
  //
  // ☠️ **本用例守的是 `game.js` 那一行装配**（`onKnockback` 钩子）：Node 单测夹具自己接钩子，
  //    接线断掉时它们**不会红**（M7 教训：只测 API 的用例全绿却漏主路径）。
  //    判据落在**真实实例矩阵**（`getMatrixAt` 的平移分量）—— 只断言内部 offset
  //    会漏掉「算对了但没写进矩阵」，而那正是「闪移」的形态。
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');     // ⚠️ 必须在击打之前 import 完
    const { CREEPER } = await import('/src/entities/creeper/creeper-config.js');
    const { ARM_PUNCH } = await import('/src/entities/entity-types.js');
    const pp = g.player.physics.pos;
    // 找一个退避通道全空的落点（击退走 displaceGroundEntity，撞墙只退一部分 = 既有语义）
    const air2 = (x, y, z) => g.world.getBlockId(x, y, z) === 0 && g.world.getBlockId(x, y + 1, z) === 0;
    let spot = null;
    for (let rr = 0; rr < 40 && !spot; rr++) {
      for (let dx = -rr; dx <= rr && !spot; dx++) {
        for (let dz = -rr; dz <= rr && !spot; dz++) {
          const bx = Math.floor(pp.x) + dx, by = Math.floor(pp.y), bz = Math.floor(pp.z) + dz;
          if (!g.world.isSolid(bx, by - 1, bz)) continue;
          let ok = true;
          for (let k = -5; k <= 3 && ok; k++) ok = air2(bx, by, bz + k);
          if (ok && g.world.hasColumn(Math.floor(bx / 16), Math.floor(bz / 16))) spot = [bx, by, bz];
        }
      }
    }
    if (!spot) return { skip: true };
    const [bx, by, bz] = spot;
    const id = g.creepers.spawn([bx + 0.5, by, bz + 0.5]);
    if (!id) return { skip: true };
    // 冻住 AI/物理推进：实体自己会走，取样必须同步且位置稳定
    const origUpdate = g.entities.update.bind(g.entities);
    g.entities.update = () => {};
    // ☠️ **必须先 sync 一帧让渲染器分配 slot**：`noteKnockback` 对未渲染的 id 返回 false
    // （真实游戏里玩家只能锤一只**已经在画面上**的苦力怕，生成与击打不同帧）。
    // 同一 tick 里生成后立刻锤 ⇒ offset 恒 0，本用例会因夹具错而假红。
    g.creeperRenderer.sync(g.creepers.activeEntities(), performance.now(), 1 / 60);
    const slotBefore = g.creeperRenderer.slotOf(id);
    g.player.physics.pos.x = bx + 0.5;
    g.player.physics.pos.y = by;
    g.player.physics.pos.z = bz + 0.5 - 4;
    g.player.physics.vel.x = g.player.physics.vel.y = g.player.physics.vel.z = 0;
    g.player.setTestAim([0, CREEPER.height / 2 - 1.62, 4]);
    const rayHit = g.player._raycastArmPunch()?.id ?? null;
    const now = performance.now();
    g.player.digBlock({});                       // 徒手锤一下
    const st = g.creepers.get(id).state;
    const physZ = st.position[2];
    const hpDrop = CREEPER.health - st.health;
    // 同步立刻 sync + 读矩阵（补间首帧；任何 await 都会让后续帧追平）
    g.creeperRenderer.sync(g.creepers.activeEntities(), now, 1 / 60);
    const m = new THREE.Matrix4();
    g.creeperRenderer.meshes.body.getMatrixAt(g.creeperRenderer.slotOf(id), m);
    const renderZAt0 = m.elements[14];
    const offsetAt0 = g.creeperRenderer.knockOffsetZOf(id);
    // 再推进 0.5s（真实时间；帧循环每帧都在 sync）
    await new Promise((res) => setTimeout(res, 500));
    const st2 = g.creepers.get(id).state;
    g.creeperRenderer.sync(g.creepers.activeEntities(), performance.now(), 1 / 60);
    g.creeperRenderer.meshes.body.getMatrixAt(g.creeperRenderer.slotOf(id), m);
    const renderZLater = m.elements[14];
    const offsetLater = g.creeperRenderer.knockOffsetZOf(id);
    g.entities.update = origUpdate;
    return {
      skip: false, rayHitOk: rayHit === id, hpDrop,
      slotBefore,
      physZ, renderZAt0, offsetAt0, renderZLater, physZLater: st2.position[2], offsetLater,
      knockbackDistance: ARM_PUNCH.knockbackDistance,
    };
  });
  if (r.skip) test.skip(true, '找不到退避通道全空的落点');
  expect(r.rayHitOk, '前提：击打射线必须命中它').toBe(true);
  expect(r.slotBefore, '前提：击打前渲染器须已分配 slot（否则 noteKnockback 拒收）').toBeGreaterThanOrEqual(0);
  expect(r.hpDrop, '扣 1 血（既有行为不变）').toBe(1);
  // ☠️ 瞬移的形态是首帧渲染位置就等于物理位置 —— 这条拆的就是它
  expect(r.offsetAt0, '触发当帧须欠下补间（否则是瞬移）').toBeGreaterThan(0.5);
  expect(r.renderZAt0, `触发帧渲染 z 须滞后于物理（渲染 ${r.renderZAt0} / 物理 ${r.physZ}）`)
    .toBeLessThan(r.physZ - 0.5);
  expect(Math.abs(r.offsetLater), '0.5s 后 offset 须归零').toBeLessThan(0.01);
  expect(Math.abs(r.renderZLater - r.physZLater), '0.5s 后渲染位置须追平物理位置').toBeLessThan(0.05);
});
// ============ 方向判断复用丧尸 Epic（v3.61，2026-11-30）============
//
// 分工：纯函数与接线在 `src/tests/test-creeper.js`（探针同方向 / needsPath / navDir 消费 /
// 引信期站定 / 速度上限 / 转身限速）。这里只测**真游戏页**才成立的部分 ——
// 真实地形 + 真实列调度 + `game.js` 帧序里那一行 `creepers.stepNavigation`。
//
// ☠️ 夹具照 `zombies.spec.mjs:896` 的「3 格高 5 格宽短墙」同口径（宽度取 5 而非 3：
//   1.2 格步长的探针要让开 5 格宽需要连续 2~3 次偏移，未接线与已接线两侧读数才拉得开）。
// ⚠️ **先造墙后 spawn**：spawn 校验脚/头格必须 air，反过来会把方块写进身体。

/** 在玩家附近找合法落点（照 zombies.spec 的 legalSpawnNear，向下扫真实地面） */
async function installCreeperHelpers(page) {
  await page.evaluate(() => {
    window.__CT__ = {
      legalSpawnNear(distance) {
        const g = window.__MC_GAME__;
        const p = g.player.physics.pos;
        for (let r = distance; r <= distance + 12; r++) {
          for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
            const x = Math.floor(p.x) + dx, z = Math.floor(p.z) + dz;
            for (let y = Math.floor(p.y); y >= Math.floor(p.y) - 64; y--) {
              if (g.world.getBlockId(x, y, z) === 0
                && g.world.getBlockId(x, y + 1, z) === 0
                && g.world.isSolid(x, y - 1, z)) return [x + .5, y, z + .5];
            }
          }
        }
        throw new Error('no legal creeper fixture position');
      },
    };
  });
}

test('苦力怕 AI: 绕开 3 格高短墙追上玩家（真游戏页，钉 game.js 帧序接线）', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=4&seed=12345&stats=0');
  await page.waitForFunction(() => window.__MC_GAME__ && window.__MC_BOOT__?.rendererReady, null, { timeout: 120_000 });
  await installCreeperHelpers(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const pos = window.__CT__.legalSpawnNear(8);
    const p = g.player.physics.pos;
    const stone = g.registry.idOf('stone');
    const mx = Math.floor((p.x + pos[0]) / 2), mz = Math.floor((p.z + pos[2]) / 2);
    const y0 = Math.floor(pos[1]);
    const alongX = Math.abs(pos[0] - p.x) >= Math.abs(pos[2] - p.z);
    for (let k = -2; k <= 2; k++) {
      for (let dy = 0; dy < 3; dy++) {
        g.editor.setBlock({ x: alongX ? mx : mx + k, y: y0 + dy, z: alongX ? mz + k : mz, id: stone });
      }
    }
    const id = g.creepers.spawn(pos, { source: 'test' });
    if (!id) return { error: 'spawn rejected', pos };
    const startDist = Math.hypot(pos[0] - p.x, pos[2] - p.z);
    // ☠️☠️ **判据必须在「跨过墙」那一刻立即结算，不能等固定窗口跑完**（本轮实测）：
    //   苦力怕 2.4 格/秒 × 8s = 19.2 格行程，而落点只 8 格 ⇒ 它绕完墙后继续追到玩家
    //   身边、起引信、**自爆 despawn** ⇒ 固定窗口末尾读到 null，报 "despawned"。
    //   那不是实现缺陷 —— 首轮读数 `sawNav=true / maxSpeed=2.3999944` 已证明导航正常。
    //   ⇒ 改为事件驱动：每 100ms 采样，一旦 crossed 就当场快照并退出。
    let sawNav = false, maxSpeed = 0, crossedAt = -1, snapshot = null;
    for (let i = 0; i < 120; i++) {
      await new Promise((res) => setTimeout(res, 100));
      const st = g.creepers.get(id)?.state;
      if (!st) break;
      if (st.navDir) sawNav = true;
      maxSpeed = Math.max(maxSpeed, Math.hypot(st.velocity[0], st.velocity[2]));
      const now = st.position;
      const crossed = alongX ? (now[0] - mx) * (p.x - mx) > 0 : (now[2] - mz) * (p.z - mz) > 0;
      if (crossed) {
        crossedAt = i;
        snapshot = {
          endDist: Math.hypot(now[0] - p.x, now[2] - p.z),
          trace: [pos.map((v) => +v.toFixed(2)), now.map((v) => +v.toFixed(2))],
        };
        break;
      }
    }
    return {
      startDist, sawNav, maxSpeed, crossedAt,
      crossed: crossedAt >= 0,
      endDist: snapshot?.endDist ?? null,
      trace: snapshot?.trace ?? null,
      nav: g.creepers.debugNavigator(),
    };
  });
  expect(r.error, JSON.stringify(r)).toBeUndefined();
  expect(r.sawNav, '导航必须真的写出 navDir（漏 game.js 那行时恒 false）').toBe(true);
  expect(r.nav.decisions, 'A* 必须真的跑过').toBeGreaterThan(0);
  expect(r.crossed, `须绕到墙的玩家这一侧（trace=${JSON.stringify(r.trace)}）`).toBe(true);
  expect(r.endDist).toBeLessThan(r.startDist - 2);
  expect(r.maxSpeed, '速度上限仍是 2.4（用户：速度不变）').toBeLessThanOrEqual(2.4 + 1e-6);
});

test('苦力怕 AI: 四面围死时原地站住（navMode=blocked），不消失', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?vd=4&seed=12345&stats=0');
  await page.waitForFunction(() => window.__MC_GAME__ && window.__MC_BOOT__?.rendererReady, null, { timeout: 120_000 });
  await installCreeperHelpers(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const pos = window.__CT__.legalSpawnNear(8);
    const stone = g.registry.idOf('stone');
    const x0 = Math.floor(pos[0]), y0 = Math.floor(pos[1]), z0 = Math.floor(pos[2]);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = 0; dy < 3; dy++) {
          if (dx === 0 && dz === 0) continue;
          g.editor.setBlock({ x: x0 + dx, y: y0 + dy, z: z0 + dz, id: stone });
        }
        g.editor.setBlock({ x: x0 + dx, y: y0 + 3, z: z0 + dz, id: stone });
      }
    }
    const id = g.creepers.spawn(pos, { source: 'test' });
    if (!id) return { error: 'spawn rejected', pos };
    const before = [...g.creepers.get(id).state.position];
    await new Promise((res) => setTimeout(res, 6000));
    const st = g.creepers.get(id)?.state;
    if (!st) return { error: 'despawned' };
    return {
      moved: Math.hypot(st.position[0] - before[0], st.position[2] - before[2]),
      dy: Math.abs(st.position[1] - before[1]),
      navMode: st.navMode,
      count: g.creepers.count(),
    };
  });
  expect(r.error, JSON.stringify(r)).toBeUndefined();
  expect(r.moved, '围死时水平位移须为 0').toBeLessThan(0.05);
  expect(r.dy).toBeLessThan(0.05);
  expect(r.navMode).toBe('blocked');
  expect(r.count).toBe(1);
});

test('苦力怕渲染: 真实台阶上渲染 y 滞后于物理 y（Tier 4 读实例矩阵）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const pp = g.player.physics.pos;
    const stone = g.registry.idOf('stone');
    // 在玩家附近找可站格，然后沿 +X 造一整段高台（顶面 +1）
    let id = null, base = null;
    for (let dx = -3; dx <= 3 && !id; dx++) {
      for (let dz = -3; dz <= 3 && !id; dz++) {
        const p = [Math.floor(pp.x) + dx + 0.5, Math.floor(pp.y), Math.floor(pp.z) + dz + 0.5];
        id = g.creepers.spawn(p);
        if (id) base = p;
      }
    }
    if (!id) return { skip: true };
    const bx = Math.floor(base[0]), by = Math.floor(base[1]), bz = Math.floor(base[2]);
    for (let x = bx + 2; x < bx + 12; x++) g.editor.setBlock({ x, y: by, z: bz, id: stone });
    // 直接下令往 +X（yaw 约定：前向 = (-sin yaw, -cos yaw) ⇒ +X 对应 yaw = −π/2）
    const THREE = await import('three');
    const m = new THREE.Matrix4();
    const matrixY = () => {
      g.creeperRenderer.meshes.body.getMatrixAt(g.creeperRenderer.slotOf(id), m);
      return m.elements[13];
    };
    let nowMs = performance.now();
    g.creeperRenderer.sync(g.creepers.activeEntities(), nowMs, 1 / 120);
    const y0 = g.creepers.get(id).state.position[1];
    let stepped = -1, physAtStep = 0, renderAtStep = 0, matrixWithLift = 0;
    for (let i = 0; i < 900 && stepped < 0; i++) {
      const e = g.creepers.get(id);
      if (!e) break;
      // 每帧钉住意图（agent 会按索敌重算方向）；玩家挪远以免起引信
      g.player.physics.pos.x = base[0] - 30;
      e.state = { ...e.state, yaw: -Math.PI / 2, fuse: 0, swell: 0,
        velocity: [2.4, e.state.velocity[1], 0] };
      g.entities.update(1 / 120, { world: g.world, registry: g.registry, nowMs,
        player: { position: [base[0] + 10, base[1], base[2]] } });
      nowMs += 1000 / 120;
      g.creeperRenderer.sync(g.creepers.activeEntities(), nowMs, 1 / 120);
      const st = g.creepers.get(id).state;
      if (st.position[1] > y0 + 0.5) {
        stepped = i; physAtStep = st.position[1];
        renderAtStep = g.creeperRenderer.renderYOf(id);
        matrixWithLift = matrixY();
      }
    }
    if (stepped < 0) return { skip: true, reason: 'never stepped' };
    // 无 lift 基准：清零后重写同一 slot
    const slot = g.creeperRenderer.slotOf(id);
    g.creeperRenderer._poses[slot].lift.offset = 0;
    g.creeperRenderer._writeSlot(slot, g.creeperRenderer._poses[slot],
      g.creepers.get(id).state, nowMs, 1 / 120);
    const matrixNoLift = matrixY();
    return { skip: false, stepped, y0, physAtStep, renderAtStep, matrixWithLift, matrixNoLift };
  });
  if (r.skip) test.skip();
  expect(r.renderAtStep, '抬升帧渲染 y 须滞后于物理 y').toBeLessThan(r.physAtStep - 0.05);
  expect(r.renderAtStep, '渲染 y 不得落回旧高度以下').toBeGreaterThanOrEqual(r.y0 - 1e-6);
  expect(r.matrixWithLift, '实例矩阵 y 必须含 lift 偏移').toBeLessThan(r.matrixNoLift - 0.05);
});
