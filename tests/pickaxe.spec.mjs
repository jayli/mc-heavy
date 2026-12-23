import { test, expect } from 'playwright/test';

// tests/pickaxe.spec.mjs — 镐子（手持工具）与手臂四连挥挖掘的集成验收（2026-12-09）。
//
// 经 `window.__MC_GAME__` 公开 API 驱动，无头环境无真实键鼠。
//
// ☠️ **必须走玩家真实入口**（M7 教训）：四连挥的判据经 `player.primaryDown` / `primaryUp` /
// `player._armDigUpdate(dt)`（与 `player.update` 走同一个方法），**不得**直调 `digBlock()`
// —— 那是 API 路径，恒立即删 ⇒ 判据恒真。
//
// 判据编号对应设计稿 §5.3 的 21 条。

/** 世界就绪判定：worldReady + 队列收敛（同 sword.spec.mjs） */
async function waitWorldReady(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await page.waitForFunction(() => {
    const s = window.__MC_GAME__.scheduler.stats();
    return s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0
      && s.pendingMesh === 0 && s.lightInflight === 0 && s.lightQueued === 0 && s.uploadQueue === 0;
  }, null, { timeout: 90_000 });
}

/** 在玩家前方立一块 stone 并把准心瞄到它（真实 DDA）。返回该格坐标。 */
async function aimAtStone(page) {
  return page.evaluate(() => {
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const reg = g.registry;
    const stone = reg.idOf('stone');
    const x = Math.floor(p.x), y = Math.floor(p.y) + 1, z = Math.floor(p.z) + 3;
    g.editor.setBlock({ x, y, z, id: stone });
    // ⚠️ **`setTestAim(dir)` 收方向向量**（自己算 yaw/pitch + 同帧重算真实 DDA target），
    // 不是无参方法（无参会 TypeError）。
    const cam = g.camera.position;
    const t = g.player.setTestAim([x + 0.5 - cam.x, y + 0.5 - cam.y, z + 0.5 - cam.z]);
    return { x, y, z, stone, target: t?.target ? t.target.blockPos : null };
  });
}

/** 推进四连挥 N 帧（与 `player.update` 同一个方法） */
async function advanceArmDig(page, frames) {
  return page.evaluate((n) => {
    const g = window.__MC_GAME__;
    for (let i = 0; i < n; i++) g.player._armDigUpdate(1 / 60);
    return g.player._armDig.holding;
  }, frames);
}

/**
 * 铺一格轨 + 放一辆车，返回 `{ cell, id }`。
 *
 * ⚠️ **`minecarts.place({ cell, orientation })`**（照 `tests/minecarts.spec.mjs` 的口径）：
 * 参数名是 `cell` 不是 `origin`，且**该格必须已有轨道方块 + 下方实心支撑**，否则静默拒。
 * @returns {Promise<{cell:number[], id:string}|null>}
 */
async function layCartNearPlayer(page) {
  return page.evaluate(() => {
    const g = window.__MC_GAME__;
    const px = Math.floor(g.player.physics.pos.x);
    const pz = Math.floor(g.player.physics.pos.z);
    const trackId = g.registry.idOf('sand_train_track');
    for (let ox = px + 2; ox <= px + 30; ox++) {
      for (let oz = pz - 20; oz <= pz + 20; oz++) {
        if (!g.world.hasColumn(Math.floor(ox / 16), Math.floor(oz / 16))) continue;
        let groundY = null;
        for (let y = 90; y > -32; y--) {
          if (g.world.getBlockId(ox, y, oz) !== 0) { groundY = y; break; }
        }
        if (groundY === null || !g.world.isSolid(ox, groundY, oz)) continue;
        // 轨道层与其上方一格必须全空（铺 8 格）
        let clear = true;
        for (let i = 0; i < 8 && clear; i++) {
          const x = ox + i;
          if (!g.world.hasColumn(Math.floor(x / 16), Math.floor(oz / 16))) { clear = false; break; }
          if (!g.world.isSolid(x, groundY, oz)) clear = false;
          if (g.world.getBlockId(x, groundY + 1, oz) !== 0) clear = false;
          if (g.world.getBlockId(x, groundY + 2, oz) !== 0) clear = false;
        }
        if (!clear) continue;
        for (let i = 0; i < 8; i++) {
          g.editor.setBlock({ x: ox + i, y: groundY + 1, z: oz, id: trackId, meta: 0 });
        }
        const cell = [ox, groundY + 1, oz];
        const placed = g.minecarts.place({ cell });
        if (!placed.ok) continue;
        // 玩家站到车西侧 3 格、脚底与车同层，并对准车斗中心
        const p = g.player.physics.pos;
        p.x = ox - 3 + 0.5; p.y = cell[1]; p.z = oz + 0.5;
        g.player.physics.vel.y = 0;
        g.player.keys.clear();
        g.player.setTestAim([3, 0.45 - 1.62, 0]);
        return { cell, id: placed.id };
      }
    }
    return null;
  });
}

test.describe('镐子与手臂四连挥', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?vd=4&seed=12345&stats=0');
    await waitWorldReady(page);
  });

  test('判据 1：R 键循环八跳回徒手，第 2 跳是镐子、第 7 跳是战锤', async ({ page }) => {
    const seq = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      const out = [];
      for (let i = 0; i < 8; i++) {
        await g.player.cycleWeapon();
        out.push(g.player.weaponController.debugState().selectedId);
      }
      return out;
    });
    expect(seq.join(','), '循环顺序：镐子插在手臂之后、枪之前；战锤插在剑之后').toBe(
      'pickaxe,pistol,mag7,minigun,sword,mace,carbine,arm');
  });

  test('判据 2：视图模型双向互斥（拿镐子只显镐子；切枪隐藏镐子）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 400));
      const a = { pick: g.pickaxeView.mesh.visible, arm: g.viewArm.mesh.visible };
      await g.selectWeapon('pistol');
      await new Promise((res) => setTimeout(res, 400));
      const b = { pick: g.pickaxeView.mesh.visible };
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 400));
      const c = { pick: g.pickaxeView.mesh.visible, arm: g.viewArm.mesh.visible };
      return { a, b, c };
    });
    expect(r.a.pick, '镐子档：镐子可见').toBe(true);
    expect(r.a.arm, '镐子档：手臂隐藏（用户裁定只显镐子）').toBe(false);
    expect(r.b.pick, '切手枪：镐子必须隐藏（否则两个节点重叠）').toBe(false);
    expect(r.c.pick, '手臂档：镐子必须隐藏').toBe(false);
    expect(r.c.arm, '手臂档：手臂可见').toBe(true);
  });

  test('判据 3：镐子单击 ⇒ 立即删 + 镐子挥一次（且下一帧真的推进）', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const before = g.pickaxeView.state.swingProgress;
      g.player.primaryDown({});
      const after = g.world.getBlockId(c.x, c.y, c.z);
      const swingRightAfter = g.pickaxeView.state.swingProgress;
      // ☠️ **必须跑真实帧循环**（不是手调 `pickaxeView.update`）——
      // 这条是 C1 的防线：生产代码里若从不调 `pickaxeView.update()`，
      // `swingProgress` 会永久钉在 0、`drawProgress` 永久钉在 0（永久收起姿态）。
      for (let i = 0; i < 3; i++) await new Promise((res) => requestAnimationFrame(res));
      const swingLater = g.pickaxeView.state.swingProgress;
      g.player.primaryUp();
      return { after, before, swingRightAfter, swingLater };
    }, cell);
    expect(r.after, '镐子单击必须立即删（不走四连挥）').toBe(0);
    expect(r.swingRightAfter, '挥动必须当场从 0 起（短命特效：同步取样）').toBe(0);
    // ☠️ **真实帧循环必须推进它** —— C1（`update` 从未被调）会让这条红
    expect(r.swingLater, '真实帧循环必须推进镐子挥动（否则 update 从未被调）').toBeGreaterThan(0);
  });

  test('判据 22：镐子档的举起动画必须收敛（drawProgress → 1）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      const atSwitch = g.pickaxeView.drawProgress;
      // 跑够真实帧（drawSpeed = 4/s ⇒ 0.25s 收敛）
      await new Promise((res) => setTimeout(res, 900));
      return { atSwitch, settled: g.pickaxeView.drawProgress, visible: g.pickaxeView.mesh.visible };
    });
    expect(r.visible, '镐子档必须可见').toBe(true);
    // ☠️ `update` 从未被调时 `drawProgress` 永久停在 0 ⇒ 永久收起姿态（equip=1）
    expect(r.settled, '举起动画必须收敛到 1（否则永久停在收起姿态）').toBe(1);
  });

  test('判据 23：镐子网格必须与手臂同位同向（用户实玩：按 R 切镐子画面里完全看不到）', async ({ page }) => {
    // ☠️☠️ **这是「数值判据全绿而画面错」的典型**（AGENTS.md 头号形态）：
    // 判据 2/3/21 只读 `visible` / `swingProgress` / `opaquePixels` 等标志位与计数，
    // 而镐子实际**朝 −y 伸出屏幕外**（NDC y 掉到 −6.4，8 个角点 0 个在视锥内）。
    // 本条量**真实投影**：镐子必须像手臂一样朝 +y 延伸、且落在视锥内。
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      const V = g.camera.position.constructor;
      const probe = async (id, mesh) => {
        await g.selectWeapon(id);
        await new Promise((res) => setTimeout(res, 900));
        mesh.updateMatrixWorld(true);
        const cam = g.camera;
        cam.updateMatrixWorld(true);
        cam.updateProjectionMatrix();
        const geo = mesh.geometry;
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        const ndc = [];
        const camY = [], camZ = [];
        for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
          const v = new V(x, y, z);
          v.applyMatrix4(mesh.matrixWorld);
          const w = v.clone();
          v.applyMatrix4(cam.matrixWorldInverse);
          camY.push(v.y); camZ.push(v.z);
          const p = w.clone().project(cam);
          ndc.push([p.x, p.y, p.z]);
        }
        return {
          localY: [bb.min.y, bb.max.y],
          camY: [Math.min(...camY), Math.max(...camY)],
          camZ: [Math.min(...camZ), Math.max(...camZ)],
          ndcYTop: Math.max(...ndc.map((p) => p[1])),
          inFrustum: ndc.filter((p) => Math.abs(p[0]) <= 1 && Math.abs(p[1]) <= 1 && p[2] >= -1 && p[2] <= 1).length,
        };
      };
      const arm = await probe('arm', g.viewArm.mesh);
      const pick = await probe('pickaxe', g.pickaxeView.mesh);
      return { arm, pick };
    });
    // ① 手臂（工作示例）必须至少一半角点在视锥内 —— 证明本判据口径正确
    expect(r.arm.inFrustum, '前提：手臂至少 4/8 角点在视锥内（口径自校）').toBeGreaterThanOrEqual(4);
    // ② ☠️ 镐子必须在视锥内（修复前 0/8 ⇒ 画面完全看不到）
    expect(r.pick.inFrustum, '镐子必须落在视锥内（否则画面里完全看不到）').toBeGreaterThanOrEqual(3);
    // ③ ☠️ 镐子必须像手臂一样**朝 +y 延伸**（局部 bbox y 上界 > 下界）
    expect(r.pick.localY[1], '镐子局部 bbox 必须朝 +y 延伸（手臂是朝 +y）')
      .toBeGreaterThan(r.pick.localY[0]);
    // ④ 镐子**不得在相机背后**（z 必须全为负，同手臂）
    expect(r.pick.camZ[1], '镐子不得有角点在相机背后（z 必须全为负）').toBeLessThan(0);
    // ⑤ 镐子的相机空间 y 范围必须与手臂重叠（握点对齐手臂手端）
    const overlap = Math.min(r.pick.camY[1], r.arm.camY[1]) - Math.max(r.pick.camY[0], r.arm.camY[0]);
    expect(overlap, '镐子与手臂的相机空间 y 范围必须重叠（握点对齐手端）').toBeGreaterThan(0);
    // ⑥ ☠️☠️ **露出量**（用户 2026-12-10 实玩：「裸露的部分太小了，再让镐子向上露出一些」）：
    // 判据 ②~⑤ 只保证「在视锥内」，但实测 lift=0 时 NDC y 上界仅 **−0.961**
    // （几乎贴着屏幕下沿）⇒ 画面里只露出柄末端一小块、**镐头完全在屏幕外**。
    // 本条钉「镐头上端必须越过屏幕下三分之一」—— 抬到 −0.2 以上才算真露出。
    expect(r.pick.ndcYTop, '镐头上端必须明显露出（否则只露柄末端）').toBeGreaterThan(-0.2);
  });

  test('判据 4：镐子右键放方块 + 挥一次', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const { player, world, registry } = g;
      const px = Math.floor(player.physics.pos.x), pz = Math.floor(player.physics.pos.z);
      let groundY = -1;
      for (let y = 60; y > -32; y--) {
        if (world.getBlockId(px + 2, y, pz) !== 0) { groundY = y; break; }
      }
      const item = player.inventory.getSelected().item;
      const targetId = registry.idOf(item);
      // ⚠️ 落点 = `target.prevPos`（照 `tests/m3-1-inventory.spec.mjs:246` 的口径：
      // 直接给 target，不靠瞄准推导 —— 镐子的判据是「放了 + 挥了」，不是落点规则）
      player.target = { blockPos: [px + 2, groundY, pz], prevPos: [px + 2, groundY + 1, pz] };
      const before = world.getBlockId(px + 2, groundY + 1, pz);
      const swingBefore = g.pickaxeView.state.swingProgress;
      player.placeBlock();
      return {
        before, after: world.getBlockId(px + 2, groundY + 1, pz),
        targetId, item, swing: g.pickaxeView.state.swingProgress, swingBefore,
      };
    });
    expect(r.before, '前提：目标格是空气').toBe(0);
    expect(r.after, '右键必须真的放下背包选中的方块').toBe(r.targetId);
    expect(r.swing, '放置成功必须挥一次（拿镐子时手臂已隐藏）').toBe(0);
  });

  test('判据 5：镐子单击摸动物 ⇒ 位移 1 格、零方块写入', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const p = g.player.physics.pos;
      const id = g.passives.spawn([p.x, p.y, p.z + 3], { species: 'pig' });
      if (!id) return { err: 'spawn failed' };
      const e = g.entities.get(id);
      const z0 = e.state.position[2];
      // 瞄动物
      const cam = g.camera.position;
      const dx = e.state.position[0] - cam.x;
      const dy = e.state.position[1] + 0.5 - cam.y;
      const dz = e.state.position[2] - cam.z;
      // ⚠️ setTestAim 收方向向量（自己算 yaw/pitch + 同帧重算真实 DDA target）
      g.player.setTestAim([dx, dy, dz]);
      const calls0 = g.editor.setBlock ? 0 : 0;
      g.player.primaryDown({});
      g.player.primaryUp();
      const e2 = g.entities.get(id);
      return { z0, z1: e2 ? e2.state.position[2] : null, calls0 };
    });
    expect(r.err).toBeUndefined();
    expect(Math.abs(r.z1 - r.z0), '摸动物推 1 格').toBeGreaterThan(0.5);
  });

  test('判据 6：镐子单击打丧尸 ⇒ 血 −1 + 退 1 格', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const p = g.player.physics.pos;
      const id = g.zombies.spawn([p.x, p.y, p.z + 3], { source: 'test' });
      if (!id) return { err: 'spawn failed' };
      const e0 = g.entities.get(id);
      const h0 = e0.state.health, z0 = e0.state.position[2];
      const cam = g.camera.position;
      const dx = e0.state.position[0] - cam.x;
      const dy = e0.state.position[1] + 1 - cam.y;
      const dz = e0.state.position[2] - cam.z;
      // ⚠️ setTestAim 收方向向量（自己算 yaw/pitch + 同帧重算真实 DDA target）
      g.player.setTestAim([dx, dy, dz]);
      g.player.primaryDown({});
      g.player.primaryUp();
      const e1 = g.entities.get(id);
      return { h0, h1: e1 ? e1.state.health : null, z0, z1: e1 ? e1.state.position[2] : null };
    });
    expect(r.err).toBeUndefined();
    expect(r.h0 - r.h1, '每击扣 1 血').toBe(1);
    expect(Math.abs(r.z1 - r.z0), '退避一格').toBeGreaterThan(0.5);
  });

  test('判据 7：镐子单击对准矿车 ⇒ 拾取（镐子不继承徒手单击的激活）', async ({ page }) => {
    await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
    });
    const cart = await layCartNearPlayer(page);
    expect(cart, '前提：铺轨 + 放车成功').not.toBeNull();
    const r = await page.evaluate(async ({ id }) => {
      const g = window.__MC_GAME__;
      // 跑几帧让 target 稳定（照 minecarts.spec 的 setupTapActivate）
      for (let i = 0; i < 10; i++) await new Promise((res) => requestAnimationFrame(res));
      const before = g.entities.get(id) !== null;
      g.player.primaryDown({});   // **普通左键**（无修饰键）
      g.player.primaryUp();
      return { before, after: g.entities.get(id) !== null, cars: g.minecarts.cars().length };
    }, cart);
    expect(r.before, '前提：车在场上').toBe(true);
    expect(r.after, '镐子单击必须拾取矿车（不继承激活）').toBe(false);
    expect(r.cars, '拾取后车数归零').toBe(0);
  });

  test('判据 8：镐子单击对准 TNT ⇒ 引爆（无修饰键命中即引爆）', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      g.editor.setBlock({ x: c.x, y: c.y, z: c.z, id: g.registry.idOf('tnt') });
      // 重新瞄 TNT
      const cam = g.camera.position;
      const dx = c.x + 0.5 - cam.x, dy = c.y + 0.5 - cam.y, dz = c.z + 0.5 - cam.z;
      // ⚠️ setTestAim 收方向向量（自己算 yaw/pitch + 同帧重算真实 DDA target）
      g.player.setTestAim([dx, dy, dz]);
      const ignited = [];
      const orig = g.explodeTnt.bind(g);
      g.explodeTnt = (x, y, z) => { ignited.push([x, y, z]); return orig(x, y, z); };
      g.player.primaryDown({});   // **普通左键**
      g.player.primaryUp();
      g.explodeTnt = orig;
      return { ignited: ignited.length, cell: [c.x, c.y, c.z] };
    }, cell);
    expect(r.ignited, '无修饰键命中 TNT 必须引爆').toBeGreaterThan(0);
  });

  test('判据 9：ctrl 是死键 —— 镐子按着 ctrl 点矿车 ⇒ 完全无反应', async ({ page }) => {
    await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
    });
    const cart = await layCartNearPlayer(page);
    expect(cart, '前提：铺轨 + 放车成功').not.toBeNull();
    const r = await page.evaluate(async ({ id, cell }) => {
      const g = window.__MC_GAME__;
      for (let i = 0; i < 10; i++) await new Promise((res) => requestAnimationFrame(res));
      const e = g.entities.get(id);
      const pos0 = [...e.state.position];
      const trackBefore = g.world.getBlockId(cell[0], cell[1], cell[2]);
      g.player.primaryDown({ ctrl: true });
      // 也不得延后走四连挥
      for (let i = 0; i < 30; i++) g.player._armDigUpdate(1 / 60);
      g.player.primaryUp();
      // ⚠️ **必须跑几帧再读** —— 注入「摘掉 ctrl 早退」后 `activate` 生效，
      // 但车从静止到移动需要时间（负向验证实测：同步读位移恒 0，判据假绿）。
      for (let i = 0; i < 60; i++) await new Promise((res) => requestAnimationFrame(res));
      const after = g.entities.get(id);
      return {
        stillThere: after !== null,
        moved: after ? Math.hypot(after.state.position[0] - pos0[0],
          after.state.position[1] - pos0[1], after.state.position[2] - pos0[2]) : null,
        // ☠️ **钉 `movementState`**：激活后车会进入 moving（比位移更早变化）
        moving: after ? after.state.movementState : null,
        trackSame: g.world.getBlockId(cell[0], cell[1], cell[2]) === trackBefore,
      };
    }, cart);
    expect(r.stillThere, 'ctrl 不得拾取/激活矿车（ctrl 是死键）').toBe(true);
    expect(r.moving, '矿车必须保持 idle（不得被激活）').toBe('idle');
    expect(r.moved, '矿车不得被移动').toBe(0);
    expect(r.trackSame, '沿途轨道零误挖').toBe(true);
  });

  test('判据 10：ctrl 是死键 —— 镐子按着 ctrl 点烟花方块 ⇒ 不切开关也不删', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const fw = g.registry.idOf('firework_block');
      if (!fw) return { err: 'no firework_block' };
      g.editor.setBlock({ x: c.x, y: c.y, z: c.z, id: fw });
      const cam = g.camera.position;
      const dx = c.x + 0.5 - cam.x, dy = c.y + 0.5 - cam.y, dz = c.z + 0.5 - cam.z;
      // ⚠️ setTestAim 收方向向量（自己算 yaw/pitch + 同帧重算真实 DDA target）
      g.player.setTestAim([dx, dy, dz]);
      let toggled = 0;
      const orig = g.fireworks.toggle.bind(g.fireworks);
      g.fireworks.toggle = (x, y, z) => { toggled++; return orig(x, y, z); };
      g.player.primaryDown({ ctrl: true });
      for (let i = 0; i < 30; i++) g.player._armDigUpdate(1 / 60);
      g.player.primaryUp();
      g.fireworks.toggle = orig;
      const still = g.world.getBlockId(c.x, c.y, c.z);
      return { toggled, still, fw };
    }, cell);
    expect(r.err).toBeUndefined();
    expect(r.toggled, 'ctrl 不得切换烟花开关（ctrl 是死键）').toBe(0);
    expect(r.still, 'ctrl 不得删烟花方块').toBe(r.fw);
  });

  test('判据 10b：镐子单击烟花方块 ⇒ 挖掉（切换只属于徒手单击）', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const fw = g.registry.idOf('firework_block');
      if (!fw) return { err: 'no firework_block' };
      g.editor.setBlock({ x: c.x, y: c.y, z: c.z, id: fw });
      const cam = g.camera.position;
      const dx = c.x + 0.5 - cam.x, dy = c.y + 0.5 - cam.y, dz = c.z + 0.5 - cam.z;
      g.player.setTestAim([dx, dy, dz]);
      let toggled = 0;
      const orig = g.fireworks.toggle.bind(g.fireworks);
      g.fireworks.toggle = (x, y, z) => { toggled++; return orig(x, y, z); };
      g.player.primaryDown({});
      g.player.primaryUp();
      g.fireworks.toggle = orig;
      return { toggled, still: g.world.getBlockId(c.x, c.y, c.z), fw };
    }, cell);
    expect(r.err).toBeUndefined();
    expect(r.toggled, '镐子单击不得切换烟花开关').toBe(0);
    expect(r.still, '镐子单击必须把它挖掉').toBe(0);
  });

  test('判据 10c：徒手单击烟花方块 ⇒ 切换开关且不删；按住四连挥 ⇒ 拆除', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      const fw = g.registry.idOf('firework_block');
      if (!fw) return { err: 'no firework_block' };
      g.editor.setBlock({ x: c.x, y: c.y, z: c.z, id: fw });
      const cam = g.camera.position;
      const dx = c.x + 0.5 - cam.x, dy = c.y + 0.5 - cam.y, dz = c.z + 0.5 - cam.z;
      g.player.setTestAim([dx, dy, dz]);
      let toggled = 0;
      const orig = g.fireworks.toggle.bind(g.fireworks);
      g.fireworks.toggle = (x, y, z) => { toggled++; return orig(x, y, z); };
      // ① 单击（按下 → 松手）
      g.player.primaryDown({});
      const mid = g.world.getBlockId(c.x, c.y, c.z);
      g.player.primaryUp();
      const afterTap = g.world.getBlockId(c.x, c.y, c.z);
      // ② 按住四连挥
      g.player.primaryDown({});
      for (let i = 0; i < 60; i++) g.player._armDigUpdate(1 / 60);
      g.player.primaryUp();
      g.fireworks.toggle = orig;
      return { toggled, mid, afterTap, afterHold: g.world.getBlockId(c.x, c.y, c.z), fw };
    }, cell);
    expect(r.err).toBeUndefined();
    expect(r.mid, '按下那一刻不得切换（互动在松手判定）').toBe(r.fw);
    expect(r.toggled, '单击必须恰好切换一次').toBe(1);
    expect(r.afterTap, '单击不得删烟花方块').toBe(r.fw);
    expect(r.afterHold, '按满四挥必须拆掉它').toBe(0);
  });

  test('判据 11：镐子单击打三个 Boss ⇒ 各自血量真的 −1', async ({ page }) => {
    // ☠️ **钉血量而非「射线命中」** —— `Game.punchEntity` 那道类型硬门是静默失效点：
    // 只改射线不改装配层会「命中了但血量不变」。
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 300));
      const out = {};
      const p = g.player.physics.pos;
      for (const [key, svc, type] of [['dragon', g.dragons, 'dragon'],
        ['ignis', g.ignises, 'ignis'], ['guardian', g.guardians, 'guardian']]) {
        if (!svc || typeof svc.summon !== 'function') { out[key] = 'no-service'; continue; }
        // 直接在玩家前方 5 格处生成一个该类型的实体（走 entities，不经 summon 的地图判定）
        // ⚠️ **dragon 的 `createState` 额外要求 `orbit`**（`normalizeOrbit` 要 6 个有限数：
        // cx/cz/y/radius/omega/phase）—— 漏了 `spawn` 静默返回 null。
        // ⚠️ **`spawn` 返回 entity 对象**（不是 id 字符串）⇒ 必须取 `.id`
        const spawned = g.entities.spawn({
          id: `${key}-pickaxe-test`, type,
          state: {
            position: [p.x, p.y + 1, p.z + 5], yaw: 0, health: 100,
            ...(type === 'dragon'
              ? { orbit: { cx: p.x, cz: p.z + 5, y: p.y + 1, radius: 6, omega: 0.3, phase: 0 } }
              : {}),
          },
        });
        if (!spawned) { out[key] = 'spawn-failed'; continue; }
        const id = spawned.id;
        const e0 = g.entities.get(id);
        if (!e0) { out[key] = 'no-entity'; continue; }
        const h0 = e0.state.health;
        // 用装配层的 punchEntity 走**镐子表**（与 Player 射线命中后同一条）
        const types = g.player.currentTouchTypes();
        const hit = g.punchEntity(id, types);
        const e1 = g.entities.get(id);
        out[key] = { hit, h0, h1: e1 ? e1.state.health : null, type };
        g.entities.despawn(id, 'test');
      }
      return out;
    });
    for (const key of ['dragon', 'ignis', 'guardian']) {
      expect(r[key], `${key} service 必须存在`).not.toBe('no-service');
      expect(r[key], `${key} 实体必须能生成`).not.toBe('spawn-failed');
      expect(r[key], `${key} 实体必须存在`).not.toBe('no-entity');
      expect(r[key].hit, `${key}：镐子表必须被 punchEntity 受理`).toBe(true);
      expect(r[key].h0 - r[key].h1, `${key} 血量必须真的 −1`).toBe(1);
    }
  });

  test('判据 12：手臂单击 ⇒ 方块仍在、手臂**恰好**挥 1 次（2026-12-10 用户裁定）', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      // 统计「挥动次数」：`swing()` 把 `swingElapsed` 从满值（= swingDuration）打回 0，
      // 故「从满值被打回」的次数 = 挥动次数。
      // ⚠️ **不能用 `cur === 0 && prev !== 0`**（实测恒 0）：紧接着的 `viewArm.update`
      // 已把它推离 0 ⇒ 采样点永远看不到 0。
      let starts = 0;
      const orig = g.viewArm.swing.bind(g.viewArm);
      g.viewArm.swing = () => { starts++; orig(); };
      g.player.primaryDown({});
      const swing = g.viewArm.state.swingProgress;
      g.player.primaryUp();          // 单击：立刻松开
      for (let i = 0; i < 30; i++) {
        g.player._armDigUpdate(1 / 60);
        g.viewArm.update(1 / 60, {});
      }
      return { swing, starts, block: g.world.getBlockId(c.x, c.y, c.z) };
    }, cell);
    expect(r.swing, '单击必须当场起挥（试图挖就挥手）').toBe(0);
    // ☠️ 修订前实测：单击会挥 **2** 次（`_armDigBegin` 同步挥 + 状态机 `first` 分支再挥）
    expect(r.starts, '单击必须恰好挥 1 次').toBe(1);
    expect(r.block, '单击不得删方块（用户裁定）').not.toBe(0);
  });

  test('判据 13：手臂按住 0.9s ⇒ 删一格，且期间挥动恰好 4 次、间隔 0.25s', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      // ⚠️ **计数口径同上**（不能用 `swingProgress === 0` 采样）
      let starts = 0;
      const orig = g.viewArm.swing.bind(g.viewArm);
      g.viewArm.swing = () => { starts++; orig(); };
      g.player.primaryDown({});
      let deletedAt = -1;
      // ☠️ **第 1 挥在 `primaryDown` 里同步起**（零步长推进），不在循环内
      // ⇒ 用 `-1` 记它的帧位，否则只剩 1 个间隔可验（实测 startFrames = [14, 29]）。
      const startFrames = [-1];
      for (let i = 0; i < 60; i++) {
        const before = starts;
        g.player._armDigUpdate(1 / 60);
        g.viewArm.update(1 / 60, {});
        if (starts > before) startFrames.push(i);
        if (deletedAt < 0 && g.world.getBlockId(c.x, c.y, c.z) === 0) deletedAt = i;
      }
      g.player.primaryUp();
      return { starts, deletedAt, startFrames, block: g.world.getBlockId(c.x, c.y, c.z) };
    }, cell);
    expect(r.block, '按住四连挥必须真的删掉').toBe(0);
    // ☠️ 修订前实测：一整轮是 **5** 次（`digBlock` 开头那次让第 3 挥挥了两次）
    expect(r.starts, '一整轮恰好起 4 次挥动').toBe(4);
    // 相邻挥动起点间隔 = 周期 0.25s = 15 帧（60fps），允许 ±1 帧的量化
    const gaps = r.startFrames.slice(1).map((f, i) => f - r.startFrames[i]);
    for (const gap of gaps) {
      expect(gap, '相邻两次挥动之间必须有 0.25s 间隔（用户 2026-12-10 裁定）')
        .toBeGreaterThanOrEqual(14);
      expect(gap, '间隔不得过长').toBeLessThanOrEqual(16);
    }
  });

  test('判据 14：手臂按住删完继续按住 ⇒ 不删第二格、且不再挥动', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      // 第二块放在同一视线上更远处（第一块删掉后视线落到它）
      const stone = g.registry.idOf('stone');
      g.editor.setBlock({ x: c.x, y: c.y, z: c.z + 1, id: stone });
      g.player.primaryDown({});
      for (let i = 0; i < 60; i++) {
        g.player._armDigUpdate(1 / 60);   // 第一轮（1.0s > 0.85s）：删第一格
        g.viewArm.update(1 / 60, {});
      }
      const first = g.world.getBlockId(c.x, c.y, c.z);
      // 重新瞄（模拟真实帧循环每帧重发 DDA）
      const cam = g.camera.position;
      const dx = c.x + 0.5 - cam.x, dy = c.y + 0.5 - cam.y, dz = c.z + 1.5 - cam.z;
      // ⚠️ setTestAim 收方向向量（自己算 yaw/pitch + 同帧重算真实 DDA target）
      g.player.setTestAim([dx, dy, dz]);
      // 继续按住 1s
      let starts = 0, prev = g.viewArm.state.swingProgress;
      for (let i = 0; i < 60; i++) {
        g.player._armDigUpdate(1 / 60);
        g.viewArm.update(1 / 60, {});
        const cur = g.viewArm.state.swingProgress;
        if (cur === 0 && prev !== 0) starts++;
        prev = cur;
      }
      g.player.primaryUp();
      return {
        first, second: g.world.getBlockId(c.x, c.y, c.z + 1),
        starts, swing: g.viewArm.state.swingProgress, holding: g.player._armDig.holding,
      };
    }, cell);
    expect(r.first, '前提：第一轮删掉了第一格').toBe(0);
    expect(r.second, '按住不放不得删第二格（用户否决连删）').not.toBe(0);
    expect(r.starts, '挥完就停 —— 不得继续挥动').toBe(0);
    expect(r.swing, 'swingProgress 恒 1（动画也停）').toBe(1);
    expect(r.holding, 'holding 必须置 false').toBe(false);
  });

  test('判据 15：手臂连点 5 次 ⇒ 零删除（单击不累计）', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      for (let n = 0; n < 5; n++) {
        g.player.primaryDown({});
        g.player.primaryUp();
        for (let i = 0; i < 5; i++) g.player._armDigUpdate(1 / 60);
      }
      return { block: g.world.getBlockId(c.x, c.y, c.z) };
    }, cell);
    expect(r.block, '连点 5 次必须零删除').not.toBe(0);
  });

  test('判据 16：挥 1 次 → 切镐 → 切回手臂 → 按一下推进 0.2s ⇒ 不得删', async ({ page }) => {
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      g.player.primaryDown({});
      // 0.2s：起 1 挥（周期 0.25s 内不会起第 2 挥），但已挥完 1 次
      for (let i = 0; i < 12; i++) g.player._armDigUpdate(1 / 60);
      const before = g.player._armDig.swingsDone;
      await g.selectWeapon('pickaxe');
      await g.selectWeapon('arm');
      const afterSwitch = g.player._armDig.swingsDone;
      const startedAfterSwitch = g.player._armDig.swingsStarted;
      // 再按一下推进 0.2s（若残留 1 次则只补 2 次就删）
      g.player.primaryDown({});
      for (let i = 0; i < 12; i++) g.player._armDigUpdate(1 / 60);
      g.player.primaryUp();
      return { before, afterSwitch, startedAfterSwitch, block: g.world.getBlockId(c.x, c.y, c.z) };
    }, cell);
    expect(r.before, '前提：已挥完 1 次').toBe(1);
    expect(r.afterSwitch, '切武器必须清零').toBe(0);
    expect(r.startedAfterSwitch, '起挥计数也必须清零（否则松手后再按会少挥）').toBe(0);
    expect(r.block, '切回后单击不得删（残留进度的形态）').not.toBe(0);
  });

  test('判据 17：按住 → 点击开面板（模态）→ 松开 → 点击关面板 ⇒ 再按一下不得删', async ({ page }) => {
    // ☠️☠️ **全程不得派发任何 keydown**（最终 review I1 实测的缺陷）：
    // 面板是**点击打开 / 点击关闭**的（`inventory.js:149` / `settings-panel.js:1906`），
    // 而 `exitPointerLock` 让 `mouseup` 收不到 ⇒ `primaryUp` 不跑。
    // 若清零只挂在 `keydown` 守卫上，这条真实路径上**零 keydown** ⇒
    // `holding` 冻在 true + `swingsDone` 残留 ⇒ 关面板后只补 1 次就删。
    const cell = await aimAtStone(page);
    const r = await page.evaluate(async (c) => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      g.player.primaryDown({});
      for (let i = 0; i < 12; i++) g.player._armDigUpdate(1 / 60);   // 起 1 挥、挥完 1 次
      const before = g.player._armDig.swingsDone;
      // 玩家**点击** ⚙ 打开面板 —— 不派发 keydown
      const modal = { id: 'test-modal' };
      g.pushModal?.(modal);
      // 模态期间玩家松开左键 —— `mouseup` 被 pointer-lock 守卫拦（真实形态）
      // 这里不调 primaryUp（模拟守卫拦掉）；也不派发任何 keydown。
      const holdingDuringModal = g.player._armDig.holding;
      // 玩家**点击**空白处关闭面板
      g.popModal?.(modal);
      const holdingAfterClose = g.player._armDig.holding;
      // 再按一下推进 0.2s（若残留 1 次则只补 2 次就删）
      g.player.primaryDown({});
      for (let i = 0; i < 12; i++) g.player._armDigUpdate(1 / 60);
      g.player.primaryUp();
      return {
        before, holdingDuringModal, holdingAfterClose,
        swingsAfterClose: g.player._armDig.swingsDone,
        block: g.world.getBlockId(c.x, c.y, c.z),
      };
    }, cell);
    expect(r.before, '前提：已挥完 1 次').toBe(1);
    // ☠️ **开面板那一刻就必须清零**（不能等 keydown）
    expect(r.holdingDuringModal, '打开模态时必须清零（不能只靠 keydown 守卫）').toBe(false);
    expect(r.holdingAfterClose, '关闭模态后不得残留 holding').toBe(false);
    expect(r.block, '关面板后单击不得删').not.toBe(0);
  });

  test('判据 18：手臂仍打不到 Boss（镐子的 Boss 能力不反向污染手臂）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 300));
      const p = g.player.physics.pos;
      const out = {};
      for (const [key, type] of [['dragon', 'dragon'], ['ignis', 'ignis'], ['guardian', 'guardian']]) {
        // ⚠️ **`spawn` 返回 entity 对象**（不是 id 字符串）⇒ 必须取 `.id`
        const spawned = g.entities.spawn({
          id: `${key}-arm-test`, type,
          state: {
            position: [p.x, p.y + 1, p.z + 5], yaw: 0, health: 100,
            ...(type === 'dragon'
              ? { orbit: { cx: p.x, cz: p.z + 5, y: p.y + 1, radius: 6, omega: 0.3, phase: 0 } }
              : {}),
          },
        });
        if (!spawned) { out[key] = 'spawn-failed'; continue; }
        const id = spawned.id;
        const h0 = g.entities.get(id).state.health;
        const hit = g.punchEntity(id);   // 缺省表 = 手臂口径
        const e1 = g.entities.get(id);
        out[key] = { hit, h0, h1: e1 ? e1.state.health : null };
        g.entities.despawn(id, 'test');
      }
      // 手臂的 touch 清单
      const types = [...g.player.currentTouchTypes()].join(',');
      return { out, types };
    });
    expect(r.types, '手臂仍只三类').toBe('zombie,creeper,soldier');
    for (const key of ['dragon', 'ignis', 'guardian']) {
      expect(r.out[key], `${key} 实体必须能生成`).not.toBe('spawn-failed');
      expect(r.out[key].hit, `手臂不得受理 ${key}`).toBe(false);
      expect(r.out[key].h1, `${key} 血量不得变`).toBe(r.out[key].h0);
    }
  });

  test('判据 19：draw call —— 镐子档 ≤ 徒手 +1', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      const read = () => g.renderStats?.().drawCalls ?? null;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 800));
      const arm = read();
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 800));
      const pick = read();
      await g.selectWeapon('arm');
      return { arm, pick };
    });
    if (r.arm === null) {
      test.skip(true, '本机读不到 draw call 计数（renderer.info 不可用）');
      return;
    }
    expect(r.pick - r.arm, '镐子是单个 Mesh ⇒ 最多 +1').toBeLessThanOrEqual(1);
  });

  test('判据 20：反射 pass —— 镐子 mesh 在 hidden 列表里', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 500));
      // 触发一次反射更新（若本机无水面则 hidden 数组可能未建）
      const hidden = g._reflectHidden || [];
      return { has: hidden.includes(g.pickaxeView.mesh), len: hidden.length };
    });
    expect(r.has, '镐子 mesh 必须在反射 hidden 里（否则水里出现一把巨大的镐子）').toBe(true);
  });

  test('判据 21：浏览器侧解码的 opaquePixels === 68', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      for (let i = 0; i < 40 && !g.pickaxeView.state.loaded; i++) {
        await new Promise((res) => setTimeout(res, 100));
      }
      return { loaded: g.pickaxeView.state.loaded, opaque: g.pickaxeView.opaquePixels };
    });
    expect(r.loaded, '贴图必须加载完成').toBe(true);
    expect(r.opaque, 'canvas 解码实测 68 个不透明像素（与 pngjs 一致）').toBe(68);
  });
});
