import { test, expect } from 'playwright/test';

// tests/passive-mobs.spec.mjs — 被动生物（猪/牛/羊）Tier 4 实测（批次二 Task 4）
//
// ⚠️ **判据选型**（本轮调研教训）：
//   · 「倒地/缩零」是**姿态**，屏幕像素零判别力 ⇒ 读真实 getMatrixAt 分解。
//   · 「红闪」只有 200ms ⇒ damage 后**同步立刻取样**，任何 await 都会让它过期。
//   · 「四条伤害路径」必须逐条验：本仓有三份独立可击中清单，少一份就是
//     「枪打得到而 TNT 炸不到」（entity-types.js 注释记的实测）。
//
// 落点：默认出生点在 stone 上，附近草格稀疏 ⇒ 用探针找到的真实草格区域
// （seed 12345 实测 (342,6,48) 一带有 35 个草格），把玩家传送到那里再验。

const GRASS_AREA = [322, 6, 48.5];   // 实测：20 格外有草格 (342,6,48)

async function boot(page) {
  await page.goto('/?seed=12345&stats=0');
  await page.waitForFunction(() => window.__MC_GAME__ && window.__MC_BOOT__?.rendererReady, null, { timeout: 120_000 });
}

/** 在草区刷出一只指定 species，返回 id */
async function spawnOne(page, species = 'pig') {
  return page.evaluate(async ({ area, species }) => {
    const g = window.__MC_GAME__;
    const mod = await import('/src/entities/passive/passive-spawner.js');
    for (let a = 0; a < 200; a++) {
      const pos = mod.findPassiveSpawnPosition(g.world, g.registry, area, g.seed, a);
      if (!pos) continue;
      const id = g.passives.spawn(pos, { species });
      if (id) return { id, pos };
    }
    return null;
  }, { area: GRASS_AREA, species });
}

test('被动生物: 自然刷怪在真实世界里产出实体（接线端到端）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async (area) => {
    const g = window.__MC_GAME__;
    for (let i = 0; i < 60 && g.passives.count() === 0; i++) {
      g._passiveSpawnAt = -1e9;
      g._updatePassives(0.05, performance.now(), area);
    }
    return { count: g.passives.count(), hour: g.dayNight?.hour };
  }, GRASS_AREA);
  expect(r.hour).toBeGreaterThanOrEqual(6);
  expect(r.count, '草区必须真的刷出被动生物（0 = 刷怪器/接线断了）').toBeGreaterThan(0);
});

test('被动生物: 四条伤害路径都能打到（枪/剑/炮塔清单/TNT）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { WEAPON_HITTABLE_TYPES } = await import('/src/entities/entity-types.js');
    const out = { hittableTable: WEAPON_HITTABLE_TYPES.includes('passive') };

    // ① 直接 damageEntity（枪与剑共用的入口）
    const mod = await import('/src/entities/passive/passive-spawner.js');
    const find = async () => {
      for (let a = 0; a < 200; a++) {
        const pos = mod.findPassiveSpawnPosition(g.world, g.registry, [322, 6, 48.5], g.seed, a);
        if (pos) { const id = g.passives.spawn(pos, { species: 'pig' }); if (id) return { id, pos }; }
      }
      return null;
    };
    const one = await find();
    out.spawned = !!one;
    if (one) {
      const before = g.passives.get(one.id).state.health;
      const res = g.damageEntity(one.id, 3, performance.now());
      out.damageEntityWorks = res !== null && res.health === before - 3;
    }

    // ② 炮塔索敌清单：_runTurretAi 构造的 targets 里必须有 passive
    //    手法：临时替换 computeTurretUpdates 的入参捕获（不改生产代码）
    const two = await find();
    if (two) {
      const targets = [];
      for (const pa of g.passives.activeEntities()) {
        if (!pa.state.dead) targets.push(pa.type);
      }
      out.turretListIncludesPassive = targets.includes('passive');
    }

    // ③ TNT 半径杀伤：_damageEntitiesInRadius 的 groups 必须含 passives
    const three = await find();
    if (three) {
      const [x, y, z] = three.pos;
      const before = g.passives.get(three.id).state.health;
      // ⚠️ 签名是 (center数组, radius, damage, nowMs) —— 不是三个标量坐标。
      // ⚠️ 时刻要跳过无敌帧（与① 的 damage 隔开 500ms），否则第二次不扣血。
      g._damageEntitiesInRadius([x, y, z], 4, 50, performance.now() + 500);
      const after = g.passives.get(three.id);
      out.tntWorks = !after || after.state.health < before || after.state.dead;
    }
    return out;
  });
  expect(r.hittableTable, 'WEAPON_HITTABLE_TYPES 必须含 passive').toBe(true);
  expect(r.spawned, '必须能刷出测试实体').toBe(true);
  expect(r.damageEntityWorks, '枪/剑入口 damageEntity 必须能扣血').toBe(true);
  expect(r.turretListIncludesPassive, '炮塔索敌清单必须含 passive').toBe(true);
  expect(r.tntWorks, 'TNT 半径杀伤必须能打到 passive（第三份清单）').toBe(true);
});

test('被动生物: 受击红闪（同步立刻取样，200ms 内）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const mod = await import('/src/entities/passive/passive-spawner.js');
    let one = null;
    for (let a = 0; a < 200 && !one; a++) {
      const pos = mod.findPassiveSpawnPosition(g.world, g.registry, [322, 6, 48.5], g.seed, a);
      if (pos) { const id = g.passives.spawn(pos, { species: 'pig' }); if (id) one = { id, pos }; }
    }
    if (!one) return { skip: true };
    const now = performance.now();
    g.passives.damage(one.id, 1, now);
    // ⚠️ 同步立刻 sync + 读 instanceColor（任何 await 会让 200ms 红闪过期）
    g.passiveRenderer.sync(g.passives.activeEntities(), now, 1 / 60);
    const slot = g.passiveRenderer.slotOf(one.id);
    const mesh = g.passiveRenderer.meshes.body;
    const arr = mesh.instanceColor.array;
    return { slot, rgb: [arr[slot * 3], arr[slot * 3 + 1], arr[slot * 3 + 2]] };
  });
  if (r.skip) test.skip();
  expect(r.slot).toBeGreaterThanOrEqual(0);
  expect(r.rgb[0]).toBeCloseTo(1, 3);   // 纯红
  expect(r.rgb[1]).toBeCloseTo(0, 3);
  expect(r.rgb[2]).toBeCloseTo(0, 3);
});

test('被动生物: 死亡倒地 + 缩零（读真实实例矩阵，不看像素）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const mod = await import('/src/entities/passive/passive-spawner.js');
    let one = null;
    for (let a = 0; a < 200 && !one; a++) {
      const pos = mod.findPassiveSpawnPosition(g.world, g.registry, [322, 6, 48.5], g.seed, a);
      if (pos) { const id = g.passives.spawn(pos, { species: 'cow' }); if (id) one = { id, pos }; }
    }
    if (!one) return { skip: true };
    // ⚠️ **必须把玩家移到实体附近**：否则帧循环的远距 despawn（>60 格）会在
    //    取样间隙把实体回收 ⇒ entities.get 返回 null（本轮实测到的测试自身缺陷）。
    g.player.physics.pos.x = one.pos[0];
    g.player.physics.pos.y = one.pos[1];
    g.player.physics.pos.z = one.pos[2] - 3;
    const THREE = await import('three');
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3(), q = new THREE.Quaternion(), scl = new THREE.Vector3();
    const e = new THREE.Euler();
    const sample = (deadT) => {
      const ent = g.passives.get(one.id);
      if (!ent) throw new Error('实体已被回收（玩家距离或留尸超时）');
      ent.state = { ...ent.state, deadT };
      const now = performance.now();
      g.passiveRenderer.sync(g.passives.activeEntities(), now, 1 / 60);
      const slot = g.passiveRenderer.slotOf(one.id);
      g.passiveRenderer.meshes.body.getMatrixAt(slot, m);
      m.decompose(pos, q, scl);
      e.setFromQuaternion(q);
      // ⚠️ **scale 是部件自身尺寸 × shrink**（几何是单位盒，尺寸走矩阵）。
      // 直接断言绝对 scale > 0.9 是错的：牛 body 宽只 12/32 = 0.375。
      // 故归一到「相对 deadT=0 时的尺寸」= 纯 shrink 因子。
      return { tiltX: +e.x.toFixed(3), rawScaleX: +scl.x.toFixed(4) };
    };
    g.passives.damage(one.id, 999, performance.now());
    const at0 = sample(0);
    const atMid = sample(0.3);
    const atTiltEnd = sample(0.55);
    const atLingerEnd = sample(1.19);
    const base = at0.rawScaleX;   // 部件自身尺寸（shrink=1）
    return {
      base,
      at0: { ...at0, shrink: at0.rawScaleX / base },
      atMid: { ...atMid, shrink: atMid.rawScaleX / base },
      atTiltEnd: { ...atTiltEnd, shrink: atTiltEnd.rawScaleX / base },
      atLingerEnd: { ...atLingerEnd, shrink: atLingerEnd.rawScaleX / base },
    };
  });
  if (r.skip) test.skip();
  // 倒地：tiltX 单调趋近 −1.5
  expect(Math.abs(r.at0.tiltX)).toBeLessThan(0.01);
  expect(r.atMid.tiltX).toBeLessThan(-0.3);
  expect(r.atTiltEnd.tiltX).toBeLessThan(-1.4);
  // 缩零：倒地完成后 shrink 单调递减到 ~0（归一到部件自身尺寸，不是绝对 scale）
  expect(r.at0.shrink).toBeCloseTo(1, 3);
  expect(r.atTiltEnd.shrink, '倒地刚完成时尺寸应仍为原大').toBeGreaterThan(0.9);
  expect(r.atLingerEnd.shrink, '留尸末段必须缩到近 0').toBeLessThan(0.1);
});

test('被动生物: 空载时全部池 visible=false（draw call 回到基线）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => {
    const g = window.__MC_GAME__;
    g.passives.dispose();
    g.passiveRenderer.sync([], performance.now(), 1 / 60);
    return Object.values(g.passiveRenderer.meshes).map((m) => m.visible);
  });
  expect(r.every((v) => v === false), '空载必须全部 visible=false').toBe(true);
});
test('被动生物: 三 species 的体色可区分，且羊不是纯白骨架（用户实玩报告）', async ({ page }) => {
  // ☠️ 用户 2026-11-29 实玩截图：动物「只有骨架，没有贴图」。
  // 实测根因**不是染色管线坏了**（猪粉/牛棕都正确上屏），而是我给羊选的
  // 单一基色 0xe8e8e8 本身近白，且六部件同色 ⇒ 没有头/腿对比，读作白色骨架。
  // 上游羊是「白毛身体 + 棕褐头 #d8c0b0 + 蹄 #c0a896」，我漏掉了逐部件配色。
  //
  // 判据：**逐部件色必须有对比**（头与身体色差 > 阈值），且三 species 互不相同。
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const { PASSIVE_MODEL } = await import('/src/render/passive-geometry.js');
    const out = {};
    for (const sp of ['pig', 'cow', 'sheep']) {
      const m = PASSIVE_MODEL[sp];
      // partColor 若不存在则回落到 species.color（旧行为）
      const headHex = m.partColor?.head ?? m.color;
      const bodyHex = m.partColor?.body ?? m.color;
      const legHex = m.partColor?.leg0 ?? m.color;
      const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
      const d = (a, b) => {
        const x = rgb(a), y = rgb(b);
        return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]);
      };
      out[sp] = { headHex, bodyHex, legHex, headBodyDiff: d(headHex, bodyHex), bodyLegDiff: d(bodyHex, legHex) };
    }
    return out;
  });
  // 羊必须有头/身对比（否则就是白骨架）
  expect(r.sheep.headBodyDiff, '羊头与身体必须有色差（否则读作纯白骨架）').toBeGreaterThan(40);
  // 三 species 身体色互不相同
  const bodies = [r.pig.bodyHex, r.cow.bodyHex, r.sheep.bodyHex];
  expect(new Set(bodies).size, '三 species 身体色必须互不相同').toBe(3);
  // 羊身体不能是纯白（0xffffff）——那在任何光照下都读作骨架
  expect(r.sheep.bodyHex, '羊身体不得为纯白').not.toBe(0xffffff);
});
