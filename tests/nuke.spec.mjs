// tests/nuke.spec.mjs — 核弹方块与核爆的 E2E（2026-12-22）
//
// 权威：docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md §3 / §5 / §7
//
// **为什么必须 E2E**（不能只靠 Node 单测）：
//   · 三条点燃路径的**接线**（徒手单击 / 枪击 / 被爆炸波及）只有真游戏页能验 ——
//     忘了注入 `onIgniteNuke`、装配顺序错、`_scanInteractTarget` 优先级链漏 nuke，
//     Node 壳全绿而真实游戏里核弹点不着（M7 教训：接线测试须从玩家真实入口进入）；
//   · 分帧破坏的**过程感**（0 / 800 / 2000ms 三快照单调递减）要在真世界里量；
//   · 空闲零 draw call 用**同帧 A/B**（不能跨帧比严格相等 —— 坑被炸空后 section 变化
//     本就改 drawCalls）。
import { test, expect } from 'playwright/test';

/**
 * 等世界真正稳定（整段照 `tests/tnt.spec.mjs`，含其 90s timeout）。
 * ⚠️ **没有共享 helper 模块** —— 各 spec 各自定义。
 */
async function waitWorldSettled(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  // ☠️ 每次进入先清掉上一轮的 sections 快照 —— 否则二次调用时首轮就可能
  // 拿旧值相等而提前返回（本函数现在被 boot 与 setupField 各调一次）。
  await page.evaluate(() => { window.__MC_STABLE_PREV__ = undefined; });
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

/** `?vd=2` 加载半径小 → 世界稳定快；**必须钉 seed**（测试场相对玩家位置搭）。 */
const URL = '/?vd=2&seed=12345';

async function boot(page) {
  await page.goto(URL);
  await waitWorldSettled(page);
}

/**
 * 隔离阴影与倒影这两个与本 spec 无关的变量（**仓库既有铁律**，见
 * `render-terrain.spec` / `weapons-performance.spec` / `zombies.spec` / `cinder-fall.spec`）：
 *   · 日夜循环模式下 `DayNight.update()` 每帧触发 `onSunDirection` ⇒ 阴影贴图每 200ms
 *     重渲一次，而 VSM 下 receiveShadow 对象也进阴影 pass ⇒ drawCalls 尖峰（实测 53→273）；
 *   · 倒影 pass 的 draw 也算进同一个计数。
 * 不隔离时 draw call 判据会被这些波动吹爆（实测：强制显示 nukeFx 后读数反而从 96 掉到 86）。
 */
async function isolateRenderPasses(page) {
  await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    g.setShadowsEnabled(false);
    if (g.setReflectEnabled) g.setReflectEnabled(false);
    // 跨过节流窗口，让关阴影前挂起的请求被 tick 消费完
    await new Promise((r) => setTimeout(r, 400));
  });
}

/**
 * 搭测试场：一块 stone 平台 + 一个 water + 一个 bedrock + 一个 nuke。
 *
 * ⚠️ 平台必须铺在 `by−1`（玩家脚格 `by` 须为空气），与 tnt.spec 同口径。
 * ⚠️ water / bedrock 放在**半径内**（距爆心 2 格）作「保留」对照。
 */
async function setupField(page, { nukeOffset = [0, 0, 0] } = {}) {
  const setup = await page.evaluate((offset) => {
    const g = window.__MC_GAME__;
    const p = g.player.physics.pos;
    const bx = Math.floor(p.x) + 3, by = Math.floor(p.y), bz = Math.floor(p.z);
    const stoneId = g.registry.idOf('stone');
    const waterId = g.registry.idOf('water');
    const bedrockId = g.registry.idOf('bedrock');
    const nukeId = g.registry.idOf('nuke');
    // 平台 9×9，铺在 by−1；清掉 by / by+1 两层（天然地形可能占住）
    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        g.editor.setBlock({ x: bx + dx, y: by - 1, z: bz + dz, id: stoneId });
        g.editor.setBlock({ x: bx + dx, y: by, z: bz + dz, id: 0 });
        g.editor.setBlock({ x: bx + dx, y: by + 1, z: bz + dz, id: 0 });
      }
    }
    // 半径内的 water / bedrock 对照（距爆心 2 格，平台之上）
    g.editor.setBlock({ x: bx + 2, y: by, z: bz, id: waterId });
    g.editor.setBlock({ x: bx - 2, y: by, z: bz, id: bedrockId });
    const [ox, oy, oz] = offset;
    g.editor.setBlock({ x: bx + ox, y: by + oy, z: bz + oz, id: nukeId });
    return { bx, by, bz, nukeId, stoneId, waterId, bedrockId };
  }, nukeOffset);
  // ☠️ **写完测试场必须再等一次静默**（2026-12-22 实测教训）。
  //
  // 本函数写 81×3 = 243 格，会把受影响 column 重新送进 mesh/light 队列；
  // 而 `boot()` 的静默等待发生在**写场之前**。不补等的话，引爆时部分 column
  // 仍在 remesh ⇒ `collectBlastCells` 的 `state==='ready'` 门跳过它们 ⇒ 收集到的
  // 格数与空间分布**每轮不同**。
  //
  // 实测（A/B 交替 6 轮，有/无特效两组分布完全重叠）：
  //   s0 = 538 / 1829 / 1874 / …（波动 3.5 倍），s800/s0 从 18% 到 80%；
  //   完全静默后 stone 538 格、r<0.75 内 444 格 ⇒ 理论 s800 ≈ 94（与实测 95/99 吻合）。
  // ⇒ 不补等时，`s800 < s0` 会因「stone 全在外圈、前沿还没推到」而**假红**
  //   （实测过一次 538 → 538）。这是判据对时序的脆弱性，不是产品缺陷。
  await waitWorldSettled(page);
  return setup;
}

/** 统计以 (cx,cy,cz) 为中心、半径 R 椭球内仍是 stone 的格数（与 `collectBlastCells` 同口径）。 */
async function countStoneInBlast(page, c) {
  return page.evaluate((s) => {
    const g = window.__MC_GAME__;
    const R = 24, up = 0.8, down = 0.55;
    const { bx, by, bz, stoneId } = s;
    let n = 0;
    for (let y = by - Math.ceil(R * down); y <= by + Math.ceil(R * up); y++) {
      for (let x = bx - R; x <= bx + R; x++) {
        for (let z = bz - R; z <= bz + R; z++) {
          const dx = x - bx, dy = y - by, dz = z - bz;
          const Ry = dy >= 0 ? R * up : R * down;
          const r = Math.sqrt((dx * dx + dz * dz) / (R * R) + (dy * dy) / (Ry * Ry));
          if (r > 1) continue;
          if (g.world.getBlockId(x, y, z) === stoneId) n++;
        }
      }
    }
    return n;
  }, c);
}

test('徒手单击点燃 → 5s 前世界不变 → 到点分帧破坏 → 2s 后坑清空、水/基岩保留', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const setup = await setupField(page);

  // 前提自检：核弹 / 水 / 基岩必须真的放上了（放不上 = 断言无效盲区）
  const pre = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    return {
      nuke: g.world.getBlockId(s.bx, s.by, s.bz) === s.nukeId,
      water: g.world.getBlockId(s.bx + 2, s.by, s.bz) === s.waterId,
      bedrock: g.world.getBlockId(s.bx - 2, s.by, s.bz) === s.bedrockId,
      fuses: g.nuke.debugState().fuses,
      hasNukeSystem: !!g.nuke,
    };
  }, setup);
  expect(pre.hasNukeSystem, 'game 须装配 NukeSystem（接线断言）').toBe(true);
  expect(pre.nuke, '核弹必须真的放上').toBe(true);
  expect(pre.water, '水必须真的放上').toBe(true);
  expect(pre.bedrock, '基岩必须真的放上').toBe(true);
  expect(pre.fuses, '点燃前不得有引信').toBe(0);

  const stoneBefore = await countStoneInBlast(page, setup);

  // ---- 走玩家真实入口：setTestAim 对准核弹格中心 → primaryDown/primaryUp ----
  const ignited = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    // 把玩家放到核弹正上方 2 格（脚下是核弹），朝下瞄准
    g.player.spawn(s.bx + 0.5, s.by + 2, s.bz + 0.5);
    // ⚠️ **必须在 spawn 之后读 pos**：`spawn()` 会**替换** `physics.pos` 对象
    // （`this.physics.pos = { x, y, z }`）⇒ spawn 前取的引用是旧对象，坐标已失效。
    const p = g.player.physics.pos;
    const eye = [p.x, p.y + 1.62, p.z];
    g.player.setTestAim([s.bx + 0.5 - eye[0], s.by + 0.5 - eye[1], s.bz + 0.5 - eye[2]]);
    const hit = g.player._scanInteractTarget();
    g.player.primaryDown({});
    g.player.primaryUp();
    return {
      hitKind: hit?.kind ?? null,
      fuses: g.nuke.debugState().fuses,
    };
  }, setup);
  expect(ignited.hitKind, '准心必须命中 nuke 分支（优先级链接线）').toBe('nuke');
  expect(ignited.fuses, '徒手单击必须点燃（进引信表）').toBe(1);

  // ---- 5 秒前世界不变 ----
  // ⚠️ **红闪是短命特效（`DAMAGE_FLASH.lifeMs = 350ms`）** —— 必须在引爆那一刻**同步**取样，
  //   任何 `await` / `waitForFunction` 都会让它自然过期（AGENTS.md「短命特效的断言必须
  //   开火后同步立刻取样」）。故在页面内装一个一次性取样器，由 `detonated` 变化时当场读。
  await page.evaluate(() => {
    const g = window.__MC_GAME__;
    window.__NUKE_FLASH__ = null;
    const prev = g._updateNuke.bind(g);
    g._updateNuke = (nowMs) => {
      const before = g.nuke.debugState().detonated;
      prev(nowMs);
      if (window.__NUKE_FLASH__ === null && g.nuke.debugState().detonated > before) {
        // 引爆帧同步取样（红闪刚触发、仍 active）
        window.__NUKE_FLASH__ = {
          flashActive: g._damageFlash?.active ?? false,
          health: g.player.health,
        };
      }
    };
  });
  await page.waitForTimeout(4900);
  const mid = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    return {
      nukeStill: g.world.getBlockId(s.bx, s.by, s.bz) === s.nukeId,
      fuses: g.nuke.debugState().fuses,
      detonated: g.nuke.debugState().detonated,
    };
  }, setup);
  expect(mid.detonated, '4900ms 时不得引爆').toBe(0);
  expect(mid.fuses, '仍在引信表').toBe(1);
  expect(mid.nukeStill, '4900ms 时核弹必须还在').toBe(true);
  const stoneAt4900 = await countStoneInBlast(page, setup);
  expect(stoneAt4900, '4900ms 时世界不得变化').toBe(stoneBefore);

  // ---- 等引爆（引信 5s）----
  await page.waitForFunction(
    () => window.__MC_GAME__.nuke.debugState().detonated >= 1,
    null, { timeout: 5_000, polling: 50 },
  );

  // ---- 分帧破坏：三快照单调递减 ----
  const s0 = await countStoneInBlast(page, setup);
  await page.waitForTimeout(800);
  const s800 = await countStoneInBlast(page, setup);
  await page.waitForTimeout(1400);
  const s2200 = await countStoneInBlast(page, setup);
  console.log('[nuke-e2e] stone 快照：炸前', stoneBefore, '4900ms', stoneAt4900,
    '引爆后0ms', s0, '800ms', s800, '2200ms', s2200);

  // ☠️ **主判据**：分帧真的分帧 —— 注入「游标一次提交完」会让 s0 === s2200（红）。
  expect(s800, `800ms 必须已删掉一部分（${s0} → ${s800}）`).toBeLessThan(s0);
  expect(s2200, `2200ms 必须删完（实得 ${s2200}）`).toBe(0);
  expect(s0, '引爆瞬间不得一次删完').toBeGreaterThan(0);

  // ---- 核弹自身消失 / 水与基岩保留 ----
  const after = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    return {
      nuke: g.world.getBlockId(s.bx, s.by, s.bz),
      water: g.world.getBlockId(s.bx + 2, s.by, s.bz),
      bedrock: g.world.getBlockId(s.bx - 2, s.by, s.bz),
      blasts: g.nuke.activeBlastCount(),
      flash: window.__NUKE_FLASH__,
    };
  }, setup);
  expect(after.nuke, '核弹自身必须消失').toBe(0);
  expect(after.water, '水必须保留（不炸水）').toBe(setup.waterId);
  expect(after.bedrock, '基岩必须保留（不可破坏）').toBe(setup.bedrockId);
  expect(after.blasts, '分帧结束后 blast 必须已移除').toBe(0);
  // 玩家受伤 + 红闪（**引爆帧同步取样**；`g._damageFlash`，不是 `damageFlash`）
  expect(after.flash, '引爆帧取样器必须已触发').not.toBeNull();
  expect(after.flash.health, '爆心旁的玩家必须掉血').toBeLessThan(40);
  expect(after.flash.flashActive, '受伤红闪必须触发（引爆帧同步取样）').toBe(true);
});

test('被 TNT 引爆走 5 秒引信（不直接删）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const setup = await setupField(page);

  const r = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    // ⚠️ **必须先开 TNT 破坏**：`canTntDestroyBlocks` 默认 false，不开则 `destroy` 列表
    // 根本不被消费 ⇒ 「nuke 不被删」这条判据零判别力（负向验证也测不出）。
    g.setTntBlockDamage(true);
    g.editor.setBlock({ x: s.bx + 1, y: s.by, z: s.bz, id: g.registry.idOf('tnt') });
    g.explodeTnt(s.bx + 1, s.by, s.bz);
    return {
      nukeStill: g.world.getBlockId(s.bx, s.by, s.bz) === s.nukeId,
      fuses: g.nuke.debugState().fuses,
      detonated: g.nuke.debugState().detonated,
    };
  }, setup);
  expect(r.nukeStill, '☠️ 核弹不得被 TNT 的破坏事务删掉（否则既不爆炸也不走引信）').toBe(true);
  expect(r.fuses, '必须被点燃（进引信表）').toBe(1);
  expect(r.detonated, '此刻不得已引爆').toBe(0);

  // 5 秒后引爆
  await page.waitForFunction(
    () => window.__MC_GAME__.nuke.debugState().detonated >= 1,
    null, { timeout: 8_000, polling: 100 },
  );
  const after = await page.evaluate((s) => ({
    nuke: window.__MC_GAME__.world.getBlockId(s.bx, s.by, s.bz),
  }), setup);
  expect(after.nuke, '5 秒后核弹自身消失').toBe(0);
});

test('tntDamage 关闭时核弹仍破坏地形（不受该开关门控）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const setup = await setupField(page);

  const before = await countStoneInBlast(page, setup);
  const r = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    g.setTntBlockDamage(false);   // 显式关掉
    g.igniteNuke(s.bx, s.by, s.bz);
    return { fuses: g.nuke.debugState().fuses, canTnt: g.canTntDestroyBlocks };
  }, setup);
  expect(r.fuses, '必须点燃').toBe(1);
  expect(r.canTnt, '前提：TNT 破坏确实关着').toBe(false);

  await page.waitForFunction(
    () => window.__MC_GAME__.nuke.debugState().detonated >= 1,
    null, { timeout: 8_000, polling: 100 },
  );
  await page.waitForFunction(
    () => window.__MC_GAME__.nuke.activeBlastCount() === 0,
    null, { timeout: 8_000, polling: 100 },
  );
  const after = await countStoneInBlast(page, setup);
  expect(after, `tntDamage 关闭时核弹仍必须破坏地形（${before} → ${after}）`).toBe(0);
});

test('引线开关点燃 nuke（核弹是 arm 末端）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const setup = await setupField(page);

  const r = await page.evaluate((s) => {
    const g = window.__MC_GAME__;
    // 摆一个开关 + 引线连到核弹，然后拨开关
    const swId = g.registry.idOf('power_switch');
    const wireId = g.registry.idOf('power_wire');
    g.editor.setBlock({ x: s.bx + 1, y: s.by, z: s.bz, id: wireId });
    g.editor.setBlock({ x: s.bx + 2, y: s.by, z: s.bz, id: swId });
    g.power?.resolveDirty?.();
    g.power?.toggleSwitch(s.bx + 2, s.by, s.bz);
    return { pending: g.power?.pendingArmHits?.length ?? 0 };
  }, setup);
  expect(r.pending, '上升沿必须入队 arm 击打').toBe(1);

  // pendingArmHits 由帧循环 `_updatePower()` 消费 ⇒ 下一帧才点燃（5 秒引信）
  await page.waitForFunction(
    () => window.__MC_GAME__.nuke.debugState().fuses >= 1,
    null, { timeout: 8_000, polling: 100 },
  );
  const after = await page.evaluate((s) => ({
    fuses: window.__MC_GAME__.nuke.debugState().fuses,
    nukeStill: window.__MC_GAME__.world.getBlockId(s.bx, s.by, s.bz) === s.nukeId,
  }), setup);
  expect(after.fuses, '引线开关上升沿必须点燃核弹（核弹是 arm 末端）').toBe(1);
  expect(after.nukeStill, '点燃后核弹方块仍在（引信期不删）').toBe(true);
});

test('空闲 draw call 同帧 A/B（核爆特效不占基线）', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  await isolateRenderPasses(page);

  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    // 等一帧让 _lastRenderInfo 稳定
    await new Promise((res) => { let n = 0; const t = () => { if (++n > 3) return res(); requestAnimationFrame(t); }; requestAnimationFrame(t); });
    const meshes = g.nukeFx.meshes;
    const allHidden = meshes.every((m) => !m.visible);
    const d0 = g.renderStats().drawCalls;
    // 临时全部显示（**同一帧内**再读一次 —— 跨帧比会因 section 变化误报）
    for (const m of meshes) m.visible = true;
    await new Promise((res) => { let n = 0; const t = () => { if (++n > 2) return res(); requestAnimationFrame(t); }; requestAnimationFrame(t); });
    const d1 = g.renderStats().drawCalls;
    for (const m of meshes) m.visible = false;
    await new Promise((res) => { let n = 0; const t = () => { if (++n > 2) return res(); requestAnimationFrame(t); }; requestAnimationFrame(t); });
    const d2 = g.renderStats().drawCalls;
    return {
      meshCount: meshes.length, allHidden, d0, d1, d2,
      hiddenAfter: meshes.every((m) => !m.visible),
    };
  });
  console.log('[nuke-e2e] drawCalls 基线', r.d0, '强制显示', r.d1, '恢复', r.d2);
  // 移植后是 7 个 mesh（五粒子层 + 冲击壳 + 凝结环）—— 2026-12-22 接入用户手写特效。
  // 实测 drawCalls 78 → 87 → 78（旧实现 4 mesh 时是 78 → 86 → 78）。
  expect(r.meshCount, '必须 7 个 mesh（五粒子层 + 壳 + 凝结环）').toBe(7);
  expect(r.allHidden, '空闲时全部 visible=false').toBe(true);
  expect(r.d1, `强制显示后 drawCalls 必须 > 基线（${r.d0} → ${r.d1}）`).toBeGreaterThan(r.d0);
  expect(r.d2, `恢复隐藏后必须 === 基线（${r.d0} vs ${r.d2}）`).toBe(r.d0);
  expect(r.hiddenAfter, '恢复后全部 !visible').toBe(true);
});
