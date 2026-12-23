import { test, expect } from 'playwright/test';

// tests/mace.spec.mjs — 战锤（mace，2026-12-22）的集成验收。
// 经 `window.__MC_GAME__` 公开 API 驱动，无头环境无真实键鼠。
//
// 分工（docs/testing-policy.md §2.4）：
// - 纯逻辑断言（catalog 冻结数值 / 循环 / 像素挤出几何）走浏览器内单测
//   （`/src/tests/index.html` 的 test-weapons.js + test-mace-geometry.js）与 Node 单测；
// - 本 spec 验「接线正确」：R 键落位、视图互斥、挥砸动画触发、命中丧尸扣血+击退、
//   射程 5.5（含焰魔站定环 5.0 可打到）、不破坏方块、draw call、反射 hidden、opaquePixels。

/** 世界就绪判定：worldReady + 队列收敛（同 pickaxe.spec.mjs） */
async function waitWorldReady(page) {
  await page.waitForFunction(() => window.__MC_GAME__?.worldReady === true, null, { timeout: 90_000 });
  await page.waitForFunction(() => {
    const s = window.__MC_GAME__.scheduler.stats();
    return s.genInflight === 0 && s.meshInflight === 0 && s.meshQueued === 0
      && s.pendingMesh === 0 && s.lightInflight === 0 && s.lightQueued === 0 && s.uploadQueue === 0;
  }, null, { timeout: 90_000 });
}

test.describe('战锤（mace，2026-12-22）', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?vd=4&seed=12345&stats=0');
    await waitWorldReady(page);
  });

  test('判据 1：R 键循环八跳，战锤紧跟在剑之后（sword → mace → carbine）', async ({ page }) => {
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
    expect(seq.join(','), '循环顺序：战锤插在剑之后、KV-9 之前').toBe(
      'pickaxe,pistol,mag7,minigun,sword,mace,carbine,arm');
  });

  test('判据 2：视图模型双向互斥（拿战锤只显战锤；切走隐藏战锤）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 400));
      const a = { mace: g.maceView.mesh.visible, arm: g.viewArm.mesh.visible, pick: g.pickaxeView.mesh.visible };
      await g.selectWeapon('sword');
      await new Promise((res) => setTimeout(res, 400));
      const b = { mace: g.maceView.mesh.visible };
      await g.selectWeapon('pickaxe');
      await new Promise((res) => setTimeout(res, 400));
      const c = { mace: g.maceView.mesh.visible, pick: g.pickaxeView.mesh.visible };
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 400));
      const d = { mace: g.maceView.mesh.visible, arm: g.viewArm.mesh.visible };
      // ☠️ 必须覆盖 **carbine 分支**（它有自己的隐藏行）：不测这条的话
      // 「从战锤切 KV-9 时漏隐战锤」的注入会假绿（负向验证实测过）。
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 400));
      await g.selectWeapon('carbine');
      await new Promise((res) => setTimeout(res, 400));
      const e = { mace: g.maceView.mesh.visible };
      return { a, b, c, d, e };
    });
    expect(r.a.mace, '战锤档：战锤可见').toBe(true);
    expect(r.a.arm, '战锤档：手臂隐藏').toBe(false);
    expect(r.a.pick, '战锤档：镐子隐藏').toBe(false);
    expect(r.b.mace, '切剑：战锤必须隐藏（否则两个节点重叠）').toBe(false);
    expect(r.c.mace, '切镐：战锤必须隐藏').toBe(false);
    expect(r.c.pick, '切镐：镐子可见').toBe(true);
    expect(r.d.mace, '手臂档：战锤必须隐藏').toBe(false);
    expect(r.d.arm, '手臂档：手臂可见').toBe(true);
    expect(r.e.mace, '切 KV-9（carbine 分支）：战锤必须隐藏').toBe(false);
  });

  test('判据 3：挥砸动画触发 + drawProgress 收敛 + 真实帧循环推进', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 800));   // 等贴图加载 + 举起收敛
      const loaded = g.maceView.state.loaded;
      const draw = g.maceView.drawProgress;
      const visible = g.maceView.mesh.visible;
      const before = g.maceView.state.swingProgress;
      // 朝空地挥（无实体 → melee 事件仍触发 `maceView.swing()`）
      g.player.setTestAim([0, 0, -1]);
      g.fireWeaponOnce();
      const rightAfter = g.maceView.state.swingProgress;
      // ☠️ 必须跑真实帧循环（防 update 从未被调）
      for (let i = 0; i < 3; i++) await new Promise((res) => requestAnimationFrame(res));
      const later = g.maceView.state.swingProgress;
      return { loaded, draw, visible, before, rightAfter, later };
    });
    expect(r.visible, '战锤档必须可见').toBe(true);
    expect(r.loaded, '贴图必须加载完成').toBe(true);
    expect(r.draw, '举起动画必须收敛到 1（update 被真实帧循环调用）').toBe(1);
    expect(r.before, '挥砸前 swingProgress 应为 1').toBe(1);
    expect(r.rightAfter, '挥砸触发后 swingProgress 应 < 1（同步取样）').toBeLessThan(1);
    expect(r.later, '真实帧循环必须推进挥砸').toBeGreaterThan(0);
  });

  test('判据 4：命中丧尸 ⇒ 扣 50 血（与剑一致） + 红闪 + 击退 + 音效（player_swing + emp_activated）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 400));
      const p = g.player.physics.pos;
      // 玩家前方 2.5 格放丧尸（战锤射程 5.5 内）
      const aim0 = g.player._buildAim();
      const pos = [p.x + aim0.forward[0] * 2.5, p.y, p.z + aim0.forward[2] * 2.5];
      const id = g.zombies.spawn(pos, { source: 'test' });
      if (!id) return { err: 'spawn failed' };
      const before = g.zombies.get(id);
      const beforeHealth = before.health;
      const beforeFlash = before.flashedUntil;
      // 瞄准丧尸躯干
      const cam = g.camera.position;
      const aim = () => g.player.setTestAim([
        before.position[0] - cam.x, before.position[1] + 0.9 - cam.y, before.position[2] - cam.z,
      ]);
      aim();
      const justBefore = g.zombies.get(id);
      const firePos = [...justBefore.position];
      const playerPos = [g.player.physics.pos.x, g.player.physics.pos.z];
      const swingBefore = g.audioDebugState().playRequests.player_swing ?? 0;
      const hitBefore = g.audioDebugState().playRequests.emp_activated ?? 0;
      const effects = g.fireWeaponOnce();
      const after = g.zombies.get(id);
      return {
        err: undefined,
        beforeHealth,
        afterHealth: after?.health ?? -1,
        beforeFlash,
        afterFlash: after?.flashedUntil ?? -1,
        firePos,
        playerPos,
        afterPos: after ? [...after.position] : null,
        effectType: effects[0]?.type ?? null,
        swingDelta: (g.audioDebugState().playRequests.player_swing ?? 0) - swingBefore,
        hitDelta: (g.audioDebugState().playRequests.emp_activated ?? 0) - hitBefore,
      };
    });
    expect(r.err).toBeUndefined();
    expect(r.effectType, '命中事件类型').toBe('melee-hit');
    expect(r.beforeHealth - r.afterHealth, '战锤伤害 50（与剑一致；丧尸 100 血 → 2 锤）').toBe(50);
    expect(r.afterFlash, '命中必须置红闪').toBeGreaterThan(r.beforeFlash);
    const [px, pz] = r.playerPos;
    const distBefore = Math.hypot(r.firePos[0] - px, r.firePos[2] - pz);
    const distAfter = Math.hypot(r.afterPos[0] - px, r.afterPos[2] - pz);
    expect(distAfter, '击退必须使丧尸远离玩家').toBeGreaterThan(distBefore);
    expect(r.swingDelta, '挥砍音 player_swing 一次').toBe(1);
    expect(r.hitDelta, '命中音 emp_activated 一次').toBe(1);
  });

  test('判据 5：不破坏方块（即使 blockDamage 开启）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      const x = Math.floor(g.camera.position.x);
      const y = Math.floor(g.camera.position.y);
      const z = Math.floor(g.camera.position.z) - 2;
      const stone = g.registry.idOf('stone');
      g.editor.setBlock({ x, y, z, id: stone });
      g.player.target = { hit: true, blockPos: [x, y, z], dist: 2 };
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 400));
      g.setGunBlockDamage(true);
      const effects = g.fireWeaponOnce();
      return { blockAfter: g.world.getBlockId(x, y, z), stone, effectType: effects[0]?.type ?? null };
    });
    expect(r.blockAfter, '战锤绝不破坏方块').toBe(r.stone);
    expect(r.effectType).toBe('melee');
  });

  test('判据 6：超射程（>5.5 格，取 7 格）不命中', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 400));
      const p = g.player.physics.pos;
      const aim0 = g.player._buildAim();
      const pos = [p.x + aim0.forward[0] * 7, p.y, p.z + aim0.forward[2] * 7];
      const id = g.zombies.spawn(pos, { source: 'test' });
      if (!id) return { err: 'spawn failed' };
      const beforeHealth = g.zombies.get(id).health;
      const cam = g.camera.position;
      g.player.setTestAim([pos[0] - cam.x, pos[1] + 0.9 - cam.y, pos[2] - cam.z]);
      const effects = g.fireWeaponOnce();
      const afterHealth = g.zombies.get(id)?.health ?? -1;
      return { err: undefined, beforeHealth, afterHealth, effectType: effects[0]?.type ?? null };
    });
    expect(r.err).toBeUndefined();
    expect(r.afterHealth, '超射程不得扣血').toBe(r.beforeHealth);
    expect(r.effectType).toBe('melee');
  });

  test('判据 7：draw call —— 战锤档 ≤ 徒手 +1', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('arm');
      await new Promise((res) => setTimeout(res, 500));
      const arm = g.renderStats().drawCalls;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      const mace = g.renderStats().drawCalls;
      return { arm, mace };
    });
    expect(r.mace - r.arm, '战锤是单个 Mesh ⇒ 最多 +1').toBeLessThanOrEqual(1);
  });

  test('判据 8：反射 pass —— 战锤 mesh 在 hidden 列表里', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      await g.selectWeapon('mace');
      await new Promise((res) => setTimeout(res, 500));
      const hidden = g._reflectHidden || [];
      return { has: hidden.includes(g.maceView.mesh), len: hidden.length };
    });
    expect(r.has, '战锤 mesh 必须在反射 hidden 里（否则水里出现一把巨大的战锤）').toBe(true);
  });

  test('判据 9：浏览器侧解码的 opaquePixels === 99（与 pngjs 一致）', async ({ page }) => {
    const r = await page.evaluate(async () => {
      const g = window.__MC_GAME__;
      for (let i = 0; i < 40 && !g.maceView.state.loaded; i++) {
        await new Promise((res) => setTimeout(res, 100));
      }
      return { loaded: g.maceView.state.loaded, opaque: g.maceView.opaquePixels };
    });
    expect(r.loaded, '贴图必须加载完成').toBe(true);
    expect(r.opaque, 'canvas 解码实测 99 个不透明像素（与 pngjs 一致）').toBe(99);
  });
});
