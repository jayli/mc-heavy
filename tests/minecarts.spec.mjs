// tests/minecarts.spec.mjs — 矿车 Epic 验收（设计文档 §7）
//
// Tier 1 断言落点说明（照 turrets.spec.mjs 头部同手法）：本 spec 的关键回归是
// ① 背包选中路径的放置分流（M7 教训：只测 API 会漏玩家主路径）；
// ② 帧序接线（beginFrame → entities.update → applyDeferred → syncIndex 缺一环车就不动）；
// ③ reload 恢复（持久实体 snapshot 往返）；
// ④ 乘坐跟随的分轴障碍检测（Task 6：车穿低矮隧道时玩家不被埋进实心块）。
import { test, expect } from 'playwright/test';

/**
 * 等世界真正稳定。⚠️ **没有共享 helper 模块** —— 整段照
 * `tests/turrets.spec.mjs` 复制（含其判据与 90s timeout）。
 * 判据 = sections 连续两次采样不变（跨帧比较）+ 队列归零；**不能只判队列归零**
 * （那是瞬时状态，高负载下队列可能短暂归零而 column 还在加载）。
 */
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

/**
 * ⚠️ **必须钉 seed**：地形随 seed 变化，落点可复现性决定断言稳定（与 turrets.spec.mjs 同口径）。
 */
const URL = '/?vd=2&seed=12345';

async function boot(page) {
  // ⚠️ **必须显式抬超时**：`playwright.config` 的全局 timeout 是 **60s**，而本 spec 每个用例
  // 都要 `waitWorldSettled`（内部 waitForFunction 各给 90s）+ 数秒 rAF 循环 → 60s 必超时。
  // 放在共享 helper 里而不是逐个用例写（DRY）—— `test.setTimeout` 在被 await 的 helper 内
  // 调用同样生效（仍在该 test 的执行上下文里）。与 `tests/turrets.spec.mjs` 同口径。
  test.setTimeout(180_000);
  await page.goto(URL);
  await waitWorldSettled(page);
}

/**
 * 在玩家附近找一段可铺轨的地面并铺一条直轨，返回轨道上方格（矿车放置点）。
 * ⚠️ 铺轨走 editor.setBlock（唯一世界写入入口），不用 world.setBlock 绕过 remesh。
 * ⚠️ 放置点取 ox+1（不是 ox）：给激活后「确实移动过」的断言留出 6 格行程，
 * 且车头前方立即有轨（alignToTrack 不会返回 null）。
 */
async function layTrackNearPlayer(page, length = 8) {
  return page.evaluate((len) => {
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
        // ⚠️ 地面必须实心（排除水面：water 非空气但 solid=false，轨道不能铺在水面上）
        if (groundY === null || !g.world.isSolid(ox, groundY, oz)) continue;
        // 轨道层（groundY+1）与其上方一格必须全空，
        // ☠️ **且每一格的 groundY 层都必须实心**（2026-12-04）：轨道现在是
        //   solid:false 薄片，下方无支撑时 place 会拒（no-support）、玩家也会穿过去掉下来。
        //   旧口径只查「轨道层空气」，选到过悬空 spot（实测轨道 y=18 而地面 y=15）。
        let clear = true;
        for (let i = 0; i < len && clear; i++) {
          const x = ox + i;
          if (!g.world.hasColumn(Math.floor(x / 16), Math.floor(oz / 16))) { clear = false; break; }
          if (!g.world.isSolid(x, groundY, oz)) clear = false;
          if (g.world.getBlockId(x, groundY + 1, oz) !== 0) clear = false;
          if (g.world.getBlockId(x, groundY + 2, oz) !== 0) clear = false;
        }
        if (!clear) continue;
        for (let i = 0; i < len; i++) {
          g.editor.setBlock({ x: ox + i, y: groundY + 1, z: oz, id: trackId, meta: 0 });
        }
        // ☠️ 2026-12-04 口径变更：轨道是贴顶面薄片、**车与轨道同格**
        //   ⇒ cell 的 y 就是轨道层 groundY+1（旧口径是 groundY+2）。
        return { cell: [ox + 1, groundY + 1, oz], trackY: groundY + 1 };
      }
    }
    return null;
  }, length);
}

test('放置：背包选中 mine_cart 右键 → 矿车实体出现并被渲染', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(({ cell }) => {
    const g = window.__MC_GAME__;
    // 走背包选中路径（M7 教训：不能只测 selectPlaceable API）
    const slotIdx = g.player.inventory.slots.findIndex((s) => s.item === 'mine_cart');
    g.player.inventory.selectSlot(slotIdx);
    // ☠️ 2026-12-04 口径变更：轨道是贴顶面薄片、车与轨道同格
    //   ⇒ 准心命中的**就是轨道格**（blockPos = cell），不再是一个更低的格。
    g.player.target = {
      hit: true, blockPos: cell,
      prevPos: [cell[0], cell[1] + 1, cell[2]], dist: 2, normal: [0, 1, 0],
    };
    g.player.placeBlock();
    const cars = g.minecarts.cars();
    return {
      slotIdx,
      count: cars.length,
      pos: cars[0]?.state.position ?? null,
    };
  }, spot);
  expect(r.slotIdx).toBeGreaterThanOrEqual(0);   // mine_cart 必须在背包里（否则分流无从谈起）
  expect(r.count).toBe(1);
  expect(r.pos).toEqual(spot.cell);
  // ⚠️ 渲染状态（slotCount/visible）必须**等一帧**再读 —— `minecartRenderer.sync()` 只在
  // 帧循环里跑（game.js 帧序末段），`placeBlock()` 本身不碰渲染器。同步读会拿到陈旧的 0/false。
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  const renderState = await page.evaluate(() => ({
    slotCount: window.__MC_GAME__.minecartRenderer.slotCount(),
    visible: window.__MC_GAME__.minecartRenderer.meshes.body.visible,
  }));
  expect(renderState.slotCount).toBe(1);
  expect(renderState.visible).toBe(true);
});

test('激活与移动：激活后车沿轨移动，尽头停车吸附整数格', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page, 8);
  expect(spot).not.toBeNull();
  const result = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { placed: false };
    g.minecarts.activate(id, false);
    // 推进 ~6 秒（2 格/秒 × 6 格行程 = 3s 理论值；窗口放宽到 6s 防转弯/跨中心检查帧不推进）
    const t0 = performance.now();
    while (performance.now() - t0 < 6000) {
      await new Promise((r) => requestAnimationFrame(r));
      const st = g.entities.get(id)?.state;
      if (st?.movementState === 'idle' && st.position[0] > cell[0]) break;   // 已移动且停稳
    }
    const elapsed = performance.now() - t0;
    const st = g.entities.get(id)?.state;
    return {
      placed: true, id,
      movement: st?.movementState,
      x: st?.position[0],
      startX: cell[0],
      elapsedMs: Math.round(elapsed),
    };
  }, spot);
  expect(result.placed).toBe(true);
  expect(result.movement).toBe('idle');          // 尽头停车
  expect(result.x).toBeGreaterThan(result.startX);   // 确实移动过（车没动则此处 FAIL）
  expect(Number.isInteger(Math.round(result.x))).toBe(true);
  expect(Math.abs(result.x - Math.round(result.x))).toBeLessThan(0.01);  // 吸附整数格
});

test('拾取：拾取后实体消失、slot 归还（`pickUp` API 路径）', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { placed: false };
    g.minecarts.pickUp(id);
    return {
      placed: true,
      count: g.minecarts.cars().length,
      entity: g.entities.get(id) ?? null,
    };
  }, spot);
  expect(r.placed).toBe(true);
  expect(r.count).toBe(0);
  expect(r.entity).toBeNull();
  // slot 归还在下一帧 sync 生效；等一帧
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  const slotCount = await page.evaluate(() => window.__MC_GAME__.minecartRenderer.slotCount());
  expect(slotCount).toBe(0);
});

test('reload 恢复：flush + 重载后矿车位置与朝向不变', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page);
  expect(spot).not.toBeNull();
  const before = await page.evaluate(({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return null;
    return { id, pos: g.entities.get(id).state.position, orient: g.entities.get(id).state.orientation };
  }, spot);
  expect(before).not.toBeNull();
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    return Promise.all([g.persistence.flushNow(g.world), g.persistence.flushEntities()]);
  });
  await page.reload();
  await waitWorldSettled(page);
  // 持久实体在 column ready 回调里恢复 —— 显式等它出现（恢复缺失时在此超时 FAIL，
  // 错误信息比「after 为 null」更直接）
  await page.waitForFunction(() => window.__MC_GAME__.minecarts.cars().length === 1, null,
    { timeout: 30_000, polling: 500 });
  const after = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    const cars = g.minecarts.cars();
    if (cars.length === 0) return null;
    return { pos: cars[0].state.position, orient: cars[0].state.orientation };
  });
  expect(after).not.toBeNull();
  expect(after.pos).toEqual(before.pos);
  expect(after.orient).toBe(before.orient);
});

test('乘坐：玩家站到车顶上自动绑定，空格下车', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { placed: false };
    // 把玩家传送到车顶（mc-lite 绑定判据：|playerY − 车顶| < 0.3）
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    const topY = cell[1] + MINECART.rideHeight;
    g.player.physics.pos.x = cell[0] + 0.5;
    g.player.physics.pos.y = topY;
    g.player.physics.pos.z = cell[2] + 0.5;
    // 跑几帧让 _updateMinecartRiding 绑定
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    const bound = g.player.ridingMinecartId === id;
    // 空格下车
    g.player.keys.add('Space');
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    g.player.keys.delete('Space');
    const unbound = g.player.ridingMinecartId === null;
    return { placed: true, bound, unbound };
  }, spot);
  expect(r.placed).toBe(true);
  expect(r.bound).toBe(true);
  expect(r.unbound).toBe(true);
});

test('乘坐边沿语义：按住空格上车不被弹下；松开再按才下车（Task 6 fix round 1 覆盖）', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { placed: false };
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    const topY = cell[1] + MINECART.rideHeight;
    // ① 按住空格上车（模拟跳上车时还按着空格）
    g.player.keys.add('Space');
    g.player.physics.pos.x = cell[0] + 0.5;
    g.player.physics.pos.y = topY;
    g.player.physics.pos.z = cell[2] + 0.5;
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    const boundWhileHolding = g.player.ridingMinecartId === id;
    const notEjected = g.player.ridingMinecartId === id;   // 按住空格不应被弹下
    // ② 仍按住空格 → 不下车（边沿触发：未松开不算「再按」）
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    const stillRidingWhileHeld = g.player.ridingMinecartId === id;
    // ③ 松开空格（复位边沿）
    g.player.keys.delete('Space');
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    // ④ 再按空格 → 下车
    g.player.keys.add('Space');
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    g.player.keys.delete('Space');
    const dismountedAfterReleasePress = g.player.ridingMinecartId === null;
    return { placed: true, boundWhileHolding, notEjected, stillRidingWhileHeld, dismountedAfterReleasePress };
  }, spot);
  expect(r.placed).toBe(true);
  expect(r.boundWhileHolding).toBe(true);
  expect(r.notEjected).toBe(true);
  expect(r.stillRidingWhileHeld).toBe(true);
  expect(r.dismountedAfterReleasePress).toBe(true);
});

test('爆炸摧毁：TNT 半径内的矿车被移除', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok } = g.minecarts.place({ cell });
    if (!ok) return { placed: false };
    // 在车旁放 TNT 并引爆（爆炸中心 = TNT 格）
    const tntId = g.registry.idOf('tnt');
    g.editor.setBlock({ x: cell[0] + 1, y: cell[1], z: cell[2], id: tntId });
    g.explodeTnt(cell[0] + 1, cell[1], cell[2]);
    return { placed: true, count: g.minecarts.cars().length };
  }, spot);
  expect(r.placed).toBe(true);
  expect(r.count).toBe(0);
});

test('乘坐：玩家从轨道上走进静止矿车 → 自动站上并绑定（不穿模，不 teleport）', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page, 8);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    const RH = MINECART.rideHeight;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { skipped: true, reason: `place-failed:${id ?? ''}` };
    // 把玩家放到车前 3 格的**轨面上**（脚底 y = 车顶格 y），朝 +X 走。
    // ⚠️ 不 teleport 到车顶 —— 那正是既有用例绕过「走上去」这一步而漏掉本缺陷的原因
    // （M7 教训：测试须走玩家主路径）。
    const p = g.player.physics.pos;
    p.x = cell[0] - 3 + 0.5;
    p.y = cell[1];
    p.z = cell[2] + 0.5;
    g.player.physics.vel.y = 0;
    g.player.yaw = -Math.PI / 2;   // `_applyInput` 下 yaw=-π/2 → move(1, 0) = +X
    g.player.keys.add('KeyW');
    // 3 格 / 8 格每秒 ≈ 0.4s；给 4s 余量（含 step-up 与绑定帧）
    const t0 = performance.now();
    let boundAt = null;
    let clippedFrames = 0;
    while (performance.now() - t0 < 4000) {
      await new Promise((rr) => requestAnimationFrame(rr));
      const q = g.player.physics.pos;
      // 穿模判据：脚底格与车格重叠（XZ）且脚底低于车顶
      const car = g.entities.get(id);
      if (car) {
        const [cx, cy, cz] = car.state.position;
        const sameCellXZ = Math.floor(q.x) === Math.floor(cx) && Math.floor(q.z) === Math.floor(cz);
        if (sameCellXZ && q.y < cy + RH - 0.05) clippedFrames++;
      }
      if (boundAt === null && g.player.ridingMinecartId === id) boundAt = performance.now() - t0;
      if (boundAt !== null) break;
    }
    // ⚠️ 绑定帧**不**锁 y：绑定发生在 `_updateMinecartRiding` 的未绑定分支，而
    // 「y 锁车顶」在已绑定分支（下一帧才跑）—— mc-lite 同序同行为。故绑定后多跑几帧
    // 再读 y，否则读到的是 step-up 落点 carY+1（实测 20 vs 车顶 19.9，差 0.1）。
    for (let i = 0; i < 5; i++) await new Promise((rr) => requestAnimationFrame(rr));
    g.player.keys.delete('KeyW');
    const car = g.entities.get(id);
    return {
      skipped: false,
      bound: g.player.ridingMinecartId === id,
      boundAt,
      clippedFrames,
      playerY: g.player.physics.pos.y,
      carTopY: car ? car.state.position[1] + RH : null,
    };
  }, spot);
  if (r.skipped) test.skip(true, `无法建立场景：${r.reason}`);
  console.log('[walk-onto-cart] 实测值:', JSON.stringify(r));
  // 核心断言：走进车后自动绑定乘坐（mc-lite 同行为）
  expect(r.bound).toBe(true);
  // 全程零帧穿模（脚底与车体重叠）
  expect(r.clippedFrames).toBe(0);
  // 绑定后玩家脚底锁在车顶（不是轨面）
  expect(Math.abs(r.playerY - r.carTopY)).toBeLessThan(0.01);
});

test('乘坐：玩家静止站着，矿车开过来撞 → 自动被抬上车并绑定（不穿模）', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page, 10);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    const RH = MINECART.rideHeight;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { skipped: true, reason: `place-failed:${id ?? ''}` };
    g.minecarts.activate(id, false);
    // 玩家静止站在车前方 3 格的轨面上，**不按任何键**（纯「车撞上来」）。
    // ⚠️ 脚底 y = 车占据格 y（轨面），与「走进静止车」用例同口径。
    const p = g.player.physics.pos;
    p.x = cell[0] + 3 + 0.5;
    p.y = cell[1];
    p.z = cell[2] + 0.5;
    g.player.physics.vel.y = 0;
    g.player.keys.clear();
    const playerCellX = Math.floor(p.x);
    const t0 = performance.now();
    let boundAt = null;
    let clippedFrames = 0;
    while (performance.now() - t0 < 6000) {
      await new Promise((rr) => requestAnimationFrame(rr));
      const q = g.player.physics.pos;
      const car = g.entities.get(id);
      if (!car) continue;
      const [cx, cy, cz] = car.state.position;
      // 穿模判据：车与玩家同格（XZ）且玩家脚底低于车顶
      if (Math.floor(q.x) === Math.floor(cx) && Math.floor(q.z) === Math.floor(cz)
          && q.y < cy + RH - 0.05) clippedFrames++;
      if (boundAt === null && g.player.ridingMinecartId === id) boundAt = performance.now() - t0;
      // 车已走过玩家格 → 结束（无论是否绑定）
      if (Math.floor(cx) > playerCellX + 1) break;
    }
    // 绑定帧不锁 y（mc-lite 同序）→ 多跑几帧再读
    for (let i = 0; i < 5; i++) await new Promise((rr) => requestAnimationFrame(rr));
    const car = g.entities.get(id);
    return {
      skipped: false,
      bound: g.player.ridingMinecartId === id,
      boundAt: boundAt === null ? null : Math.round(boundAt),
      clippedFrames,
      playerY: g.player.physics.pos.y,
      carTopY: car ? car.state.position[1] + RH : null,
    };
  }, spot);
  if (r.skipped) test.skip(true, `无法建立场景：${r.reason}`);
  console.log('[cart-hits-idle-player] 实测值:', JSON.stringify(r));
  // 核心断言：车撞上来后玩家被抬上车并绑定
  expect(r.bound).toBe(true);
  // 绑定后玩家脚底锁在车顶
  expect(Math.abs(r.playerY - r.carTopY)).toBeLessThan(0.01);
  // 穿模帧数极少。⚠️ **阈值刻意不贴实测值**：实测 2 帧是帧序结构性决定的
  // （车入格帧 + 绑定帧不锁 y），但贴线断言在高负载下会 flaky（同 CLAUDE.md 记的
  // `weapons-world-edit` 5ms 余量教训）。取 5：与修复前实测 **60 帧** 仍差一个数量级
  // → 注入回退必 FAIL，同时留出负载余量。
  expect(r.clippedFrames).toBeLessThanOrEqual(5);
});

test('乘坐穿低矮隧道：障碍检测阻止玩家被埋进实心块', async ({ page }) => {
  await boot(page);
  // ⚠️ **几何必须这样搭**（controller 实测核实）：车Y = groundY+2，玩家脚底 = 车Y+0.9，
  // 玩家高 1.8 → 身体跨 groundY+2 ~ groundY+4.7（含整数层 groundY+2/+3/+4）。
  // 若把天花板放在玩家绑定位置的正上方，**绑定瞬间就已嵌入** —— 障碍检测只拦移动，
  // 救不了已嵌入的状态。故正确测法：天花板**只盖隧道内部**，玩家在隧道口外绑定
  // （净空足够），车开进去时玩家跟随被挡 → 停在隧道口 → 偏离 > 0.6 自动下车。
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const px = Math.floor(g.player.physics.pos.x);
    const pz = Math.floor(g.player.physics.pos.z);
    const trackId = g.registry.idOf('sand_train_track');
    const stoneId = g.registry.idOf('stone');
    // 找一段可铺 8 格轨的地面（前 2 格做隧道口，后 6 格盖天花板）
    let spot = null;
    for (let ox = px + 2; ox <= px + 20 && !spot; ox++) {
      for (let oz = pz - 10; oz <= pz + 10 && !spot; oz++) {
        if (!g.world.hasColumn(Math.floor(ox / 16), Math.floor(oz / 16))) continue;
        let groundY = null;
        for (let y = 90; y > -32; y--) {
          if (g.world.getBlockId(ox, y, oz) !== 0) { groundY = y; break; }
        }
        // ⚠️ 地面必须实心（排除水面）
        if (groundY === null || !g.world.isSolid(ox, groundY, oz)) continue;
        let clear = true;
        for (let i = 0; i < 8 && clear; i++) {
          const x = ox + i;
          if (!g.world.hasColumn(Math.floor(x / 16), Math.floor(oz / 16))) { clear = false; break; }
          if (!g.world.isSolid(x, groundY, oz)) clear = false;   // 轨道支撑（同上）
          // 轨道层 + 上方 3 格净空（玩家高 1.8 站在车顶上需要）
          for (let dy = 1; dy <= 4; dy++) {
            if (g.world.getBlockId(x, groundY + dy, oz) !== 0) clear = false;
          }
        }
        if (clear) spot = { ox, oz, groundY };
      }
    }
    if (!spot) return { skipped: true };
    const { ox, oz, groundY } = spot;
    // ☠️ 2026-12-04：车与轨道同格 ⇒ cartY = groundY+1（旧口径 +2）
    const cartY = groundY + 1;
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    // 铺 8 格轨
    for (let i = 0; i < 8; i++) {
      g.editor.setBlock({ x: ox + i, y: groundY + 1, z: oz, id: trackId, meta: 0 });
    }
    // 天花板只盖隧道内部（i=2..7），高度 = groundY+2 —— 车在 +1、玩家脚底 +1.9、
    // 身体跨 +1.9~+3.7 ⇒ 必被 +2 的天花板挡（口径随 cartY 下移一格，判别力不变）
    for (let i = 2; i < 8; i++) {
      g.editor.setBlock({ x: ox + i, y: groundY + 2, z: oz, id: stoneId });
    }
    // 车放在隧道口（i=0），玩家站在它顶上绑定（此处无天花板，净空足够）
    const { ok, id } = g.minecarts.place({ cell: [ox, cartY, oz] });
    if (!ok) return { skipped: true, reason: 'place-failed' };
    g.player.physics.pos.x = ox + 0.5;
    g.player.physics.pos.y = cartY + MINECART.rideHeight;
    g.player.physics.pos.z = oz + 0.5;
    g.minecarts.activate(id, false);
    // 跑足够帧让车开进隧道（8 格 / 2 格每秒 = 4s，给 6s 余量）
    const t0 = performance.now();
    let maxPlayerY = -Infinity;
    let embeddedFrames = 0;
    while (performance.now() - t0 < 6000) {
      await new Promise((r) => requestAnimationFrame(r));
      const p = g.player.physics.pos;
      maxPlayerY = Math.max(maxPlayerY, p.y);
      // 嵌入判据：玩家身体（脚底~脚底+1.8）跨到的整数层里有实心块
      // （与 physics.collidesAt 同口径：半宽 0.3、高 1.8−0.001）
      const y0 = Math.floor(p.y), y1 = Math.floor(p.y + 1.8 - 0.001);
      const x0 = Math.floor(p.x - 0.3), x1 = Math.floor(p.x + 0.3);
      const z0 = Math.floor(p.z - 0.3), z1 = Math.floor(p.z + 0.3);
      let embedded = false;
      for (let bx = x0; bx <= x1 && !embedded; bx++) {
        for (let by = y0; by <= y1 && !embedded; by++) {
          for (let bz = z0; bz <= z1 && !embedded; bz++) {
            if (g.world.isSolid(bx, by, bz)) embedded = true;
          }
        }
      }
      if (embedded) embeddedFrames++;
    }
    const carX = g.entities.get(id)?.state.position[0] ?? null;
    return {
      skipped: false,
      embeddedFrames,
      maxPlayerY,
      ceilingY: groundY + 3,
      playerY: g.player.physics.pos.y,
      playerX: g.player.physics.pos.x,
      riding: g.player.ridingMinecartId,
      carX,
      tunnelMouthX: ox + 0.5,
    };
  });
  if (r.skipped) test.skip(true, '找不到可铺轨的地面');
  // 核心断言：全程零帧嵌入（障碍检测生效）
  expect(r.embeddedFrames).toBe(0);
  // 车确实开进了隧道（否则用例是无效盲区 —— 恒真）
  expect(r.carX).toBeGreaterThan(r.tunnelMouthX + 2);
  // 玩家被挡在隧道口附近（没跟着车进去），且已自动下车
  expect(r.playerX).toBeLessThan(r.carX);
  expect(r.riding).toBeNull();
});

test('乘坐跨模态暂停：钳制跟随增量，玩家不瞬移且自动下车（最终评审 MUST-FIX #1）', async ({ page }) => {
  await boot(page);
  const spot = await layTrackNearPlayer(page, 12);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const { ok, id } = g.minecarts.place({ cell });
    if (!ok) return { skipped: true, reason: 'place-failed' };
    // 玩家传送到车顶并绑定
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    g.player.physics.pos.x = cell[0] + 0.5;
    g.player.physics.pos.y = cell[1] + MINECART.rideHeight;
    g.player.physics.pos.z = cell[2] + 0.5;
    g.minecarts.activate(id, false);
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    if (g.player.ridingMinecartId !== id) return { skipped: true, reason: 'not-bound' };
    const boundPos = { ...g.player.physics.pos };

    // ① 开面板：`game.js` 的 `player.update` 被 `!uiModal` 门控 → `_updateMinecartRiding`
    //    不再被调用（`_lastRidePos` 冻结），而 `entities.update` **不受门控** → 车继续移动。
    g.pushModal('settings');
    const modalOn = g.uiModal;
    // ② 等车移动数格（speed=2 格/秒；给 3s → 约 6 格，12 格轨够跑）
    const t0 = performance.now();
    while (performance.now() - t0 < 3000) await new Promise((r) => requestAnimationFrame(r));
    const carPosDuringModal = g.entities.get(id)?.state.position ?? null;
    const playerPosDuringModal = { ...g.player.physics.pos };
    // ③ 关面板 → 下一帧 `_updateMinecartRiding` 会看到「全部累积位移」的增量
    g.popModal('settings');
    await new Promise((r) => requestAnimationFrame(r));
    const after = { ...g.player.physics.pos };
    const riding = g.player.ridingMinecartId;

    // 嵌入判据（与 physics.collidesAt 同口径：半宽 0.3、高 1.8−0.001）
    const y0 = Math.floor(after.y), y1 = Math.floor(after.y + 1.8 - 0.001);
    const x0 = Math.floor(after.x - 0.3), x1 = Math.floor(after.x + 0.3);
    const z0 = Math.floor(after.z - 0.3), z1 = Math.floor(after.z + 0.3);
    let embedded = false;
    for (let bx = x0; bx <= x1 && !embedded; bx++) {
      for (let by = y0; by <= y1 && !embedded; by++) {
        for (let bz = z0; bz <= z1 && !embedded; bz++) {
          if (g.world.isSolid(bx, by, bz)) embedded = true;
        }
      }
    }
    return {
      skipped: false, modalOn,
      // 模态期车确实移动了数格（否则用例是无效盲区 —— 恒真）
      carTravel: carPosDuringModal ? carPosDuringModal[0] - cell[0] : null,
      // 模态期玩家位置冻结（player.update 未被调用）
      playerFrozenDelta: Math.abs(playerPosDuringModal.x - boundPos.x),
      // 关面板后一帧的位移（钳制生效 → 约等于一帧步长；未钳制 → 等于 carTravel）
      jumpDelta: Math.abs(after.x - playerPosDuringModal.x),
      playerX: after.x, carX: carPosDuringModal ? carPosDuringModal[0] : null,
      riding, embedded,
    };
  }, spot);
  if (r.skipped) test.skip(true, `无法建立乘坐状态：${r.reason}`);
  console.log('[modal-ride] 实测值:', JSON.stringify(r));
  // 前置：模态确实生效、车确实移动了数格（防恒真盲区）
  expect(r.modalOn).toBe(true);
  expect(r.carTravel).toBeGreaterThan(2);
  expect(r.playerFrozenDelta).toBe(0);   // 模态期 player.update 未被调用 → 位置冻结
  // ① 玩家没有瞬移：位移被钳到「一帧合理步长」量级（远小于 carTravel 的数格）
  expect(r.jumpDelta).toBeLessThan(0.5);
  // ② 车已走远 → 既有偏离检查触发自动下车
  expect(r.riding).toBeNull();
  // ③ 玩家没被埋进实心块
  expect(r.embedded).toBe(false);
});

test('乘坐中撞上他车：两车各自停住，乘客不被甩下车（2026-12-04 新语义）', async ({ page }) => {
  // ⚠️ **2026-12-04 用户裁定简化**：不再做碰撞反弹 —— 唯一场景是「遇障就停」。
  //   原用例钉的是「相向回弹到 lastTrack 是真·单帧位移 1.9986 格，乘客必须跟随」，
  //   那条行为已随裁定删除 ⇒ 本用例改为钉**新行为**：
  //   ① 两车都停（碰撞确实发生）；② 乘客仍在车上（停车不得甩人）；
  //   ③ 两车不重叠同格（停车位置合法）。
  //
  // ☠️ **保留「不得加位移阈值钳制」的防线**：即使现在没有回弹，停车瞬间仍有
  //   「吸附到格中心」的位移；任何按位移大小钳制跟随的修法都会把乘客削到
  //   偏离阈值 0.6 之外 ⇒ 同帧甩下车。故 ② 仍是有效回归防线。
  await boot(page);
  const spot = await layTrackNearPlayer(page, 14);
  expect(spot).not.toBeNull();
  const r = await page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const [cx, carY, oz] = cell;
    const ax = cx + 1, bx = cx + 7;
    const a = g.minecarts.place({ cell: [ax, carY, oz] });
    const b = g.minecarts.place({ cell: [bx, carY, oz] });
    if (!a.ok || !b.ok) return { skipped: `place-failed:${a.reason ?? ''}/${b.reason ?? ''}` };
    g.player.physics.pos.x = ax + 0.5;
    const { MINECART } = await import('/src/entities/minecarts/minecart-config.js');
    g.player.physics.pos.y = carY + MINECART.rideHeight;
    g.player.physics.pos.z = oz + 0.5;
    let frames = 0;
    while (g.player.ridingMinecartId !== a.id && frames++ < 60) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    if (g.player.ridingMinecartId !== a.id) return { skipped: 'not-bound' };
    // 两车相向（a 向东、b 向西）→ 谁先跨中心谁先停，另一车撞上它也会停
    g.minecarts.activate(a.id, false);
    g.minecarts.activate(b.id, true);
    const t0 = performance.now();
    let ejectedAt = null;
    let maxPlayerJump = 0;
    let prevPX = g.player.physics.pos.x;
    while (performance.now() - t0 < 8000) {
      await new Promise((r) => requestAnimationFrame(r));
      const p = g.player.physics.pos;
      maxPlayerJump = Math.max(maxPlayerJump, Math.abs(p.x - prevPX));
      prevPX = p.x;
      if (g.player.ridingMinecartId === null && ejectedAt === null) {
        ejectedAt = Math.round(performance.now() - t0);
        break;
      }
      const sa = g.entities.get(a.id)?.state, sb = g.entities.get(b.id)?.state;
      if (sa?.movementState === 'idle' && sb?.movementState === 'idle') {
        // 两车都停稳后再跑 30 帧确认乘客仍在车上
        for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
        break;
      }
    }
    const sa = g.entities.get(a.id)?.state;
    const sb = g.entities.get(b.id)?.state;
    const rx = (v) => (v === undefined ? null : Number(v.toFixed(3)));
    return {
      skipped: false, ax,
      ejected: g.player.ridingMinecartId === null,
      ejectedAtMs: ejectedAt,
      maxPlayerJump: Number(maxPlayerJump.toFixed(4)),
      playerX: Number(g.player.physics.pos.x.toFixed(3)),
      aPosX: rx(sa?.position[0]), bPosX: rx(sb?.position[0]),
      aState: sa?.movementState ?? null, bState: sb?.movementState ?? null,
    };
  }, spot);
  console.log('[stop-ride] 实测值:', JSON.stringify(r));
  if (r.skipped) test.skip(true, `无法建立碰撞场景：${r.skipped}`);
  // 前置：两车都停（碰撞确实发生且收敛 —— 否则下面是无效盲区）
  expect(r.aState).toBe('idle');
  expect(r.bState).toBe('idle');
  // ① 乘客没被甩下车（停车不得甩人；也是「位移钳制」的回归防线）
  expect(r.ejected).toBe(false);
  // ② 两车不重叠同格
  expect(Math.abs(r.aPosX - r.bPosX)).toBeGreaterThanOrEqual(1);
});

// ---------------------------------------------------------------------------
// 徒手单击启动（2026-12-04 用户实玩报告的缺陷回归 / 2026-12-10 迁到徒手单击）
//
// ☠️ **必须走 `primaryDown({})` + `primaryUp()` 玩家真实入口**，不能只调
// `minecarts.activate()` API：本轮 13 条 spec 全绿却漏掉这个 bug，就是因为激活用例
// 全部直接调 API，绕过了 `_raycastMinecart` 的遮挡比较
// （memory：接线类测试必须从真实入口进入）。
//
// ## 2026-12-10：ctrl+单击已废弃（用户裁定）
// 激活矿车从 `digBlock({ctrl:true})` 迁到**徒手单击**（松手且未满四挥）；
// **按住四连挥 = 拾取**。ctrl 变成死键。
//
// 根因（实测，2026-12-04）：轨道改成贴顶面零厚度薄片后**车与轨道同格**，且沿途每格都是轨道薄片。
//   DDA 默认判据「非空气且非水即命中」**不看 solid** ⇒ 薄片仍挡交互射线，
//   在车之前 0.98 格就命中（实测 DDA 1.706 vs 实体 2.683）
//   ⇒ `!(hit.dist < target.dist)` 成立 ⇒ _raycastMinecart 返回 null
//   ⇒ activate 从未被调用，且未命中不 return ⇒ 落回 digBlock 挖掉沿途轨道。
// ---------------------------------------------------------------------------

/** 铺轨 + 放车 + 玩家站到车西侧并对准车斗中心（俯视）。 */
async function setupTapActivate(page) {
  const spot = await layTrackNearPlayer(page, 8);
  if (!spot) return null;
  return page.evaluate(async ({ cell }) => {
    const g = window.__MC_GAME__;
    const placed = g.minecarts.place({ cell });
    if (!placed.ok) return { skipped: 'place:' + placed.reason };
    // 玩家在车西侧 3 格、脚底与车同层
    const p = g.player.physics.pos;
    p.x = cell[0] - 3 + 0.5; p.y = cell[1]; p.z = cell[2] + 0.5;
    g.player.physics.vel.y = 0;
    g.player.keys.clear();
    // 确认是徒手档（否则 primaryDown 走镐子/枪，不是被测路径）
    await g.selectWeapon('arm');
    // 对准车斗中心：眼高 1.62，车斗中心约 0.45 ⇒ dy = 0.45 − 1.62
    g.player.setTestAim([3, 0.45 - 1.62, 0]);
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
    const t = g.player.target;
    return {
      skipped: false, id: placed.id, cell,
      targetName: t?.hit ? g.registry.nameOf(g.world.getBlockId(...t.blockPos)) : null,
      targetDist: t?.dist ?? null,
    };
  }, spot);
}

test('徒手单击对准矿车 ⇒ 矿车启动（走 primaryDown/primaryUp 真实入口，不被沿途轨道薄片挡住）', async ({ page }) => {
  await boot(page);
  const s = await setupTapActivate(page);
  expect(s).not.toBeNull();
  if (s.skipped) test.skip(true, s.skipped);
  const r = await page.evaluate(({ id }) => {
    const g = window.__MC_GAME__;
    const before = g.entities.get(id).state.movementState;
    const rayHit = g.player._raycastMinecart();
    // ☠️ 玩家真实入口：徒手单击 = 按下 → 松手（onMouseDown / onMouseUp 就是这么调的）
    g.player.primaryDown({});
    const mid = g.entities.get(id).state.movementState;
    g.player.primaryUp();
    const after = g.entities.get(id).state.movementState;
    return {
      before, mid, after,
      rayHit: rayHit ? rayHit.id : null,
      // 沿途轨道是否被误挖（未命中会落回 digBlock）
      trackStillThere: g.world.getBlockId(...g.player.target.blockPos) !== 0,
    };
  }, s);
  console.log('[tap-activate] 实测值:', JSON.stringify({ ...r, targetName: s.targetName, targetDist: s.targetDist }));
  expect(r.before).toBe('idle');
  // ① 交互射线必须命中车（不被沿途薄片挡住）
  expect(r.rayHit, '徒手单击的实体射线必须命中矿车').toBe(s.id);
  // ② 互动在**松手**那一帧生效（按下不得立即激活，否则按住四挥会既激活又拾取）
  expect(r.mid, '按下那一刻不得激活（互动是延迟判定）').toBe('idle');
  // ③ 车必须真的启动
  expect(r.after, '矿车必须进入 forward').toBe('forward');
});

test('徒手单击启动不得误挖沿途轨道（回归：未命中会落回 digBlock）', async ({ page }) => {
  await boot(page);
  const s = await setupTapActivate(page);
  expect(s).not.toBeNull();
  if (s.skipped) test.skip(true, s.skipped);
  const r = await page.evaluate(({ cell }) => {
    const g = window.__MC_GAME__;
    // 记录车前一格轨道的 id（用户报告「车背后方块被消除」就是它）
    const prevCell = [cell[0] - 1, cell[1], cell[2]];
    const beforeId = g.world.getBlockId(...prevCell);
    g.player.primaryDown({});
    g.player.primaryUp();
    const afterId = g.world.getBlockId(...prevCell);
    return { beforeId, afterId, prevCell };
  }, s);
  console.log('[tap-no-dig] 实测值:', JSON.stringify(r));
  expect(r.beforeId).not.toBe(0);
  expect(r.afterId, '单击命中车时不得挖掉任何方块').toBe(r.beforeId);
});

test('徒手按住四连挥对准矿车 ⇒ 拾取（且不激活）', async ({ page }) => {
  await boot(page);
  const s = await setupTapActivate(page);
  expect(s).not.toBeNull();
  if (s.skipped) test.skip(true, s.skipped);
  const r = await page.evaluate(({ id }) => {
    const g = window.__MC_GAME__;
    g.player.primaryDown({});
    // 1.0s > 0.85s（挥 0.1 + 停 0.15，周期 0.25 × 4）⇒ 按满一整轮
    for (let i = 0; i < 60; i++) g.player._armDigUpdate(1 / 60);
    g.player.primaryUp();
    return { stillThere: g.entities.get(id) !== null, cars: g.minecarts.cars().length };
  }, s);
  expect(r.stillThere, '按满四挥必须拾取矿车').toBe(false);
  expect(r.cars, '拾取后车数归零').toBe(0);
});

test('ctrl 是死键：按着 ctrl 点矿车 ⇒ 既不激活也不拾取', async ({ page }) => {
  await boot(page);
  const s = await setupTapActivate(page);
  expect(s).not.toBeNull();
  if (s.skipped) test.skip(true, s.skipped);
  const r = await page.evaluate(({ id }) => {
    const g = window.__MC_GAME__;
    g.player.primaryDown({ ctrl: true });
    for (let i = 0; i < 60; i++) g.player._armDigUpdate(1 / 60);
    g.player.primaryUp();
    const e = g.entities.get(id);
    return { stillThere: e !== null, state: e?.state.movementState ?? null };
  }, s);
  expect(r.stillThere, 'ctrl 不得拾取矿车').toBe(true);
  expect(r.state, 'ctrl 不得激活矿车').toBe('idle');
});
