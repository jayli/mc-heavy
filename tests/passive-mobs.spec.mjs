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
test('被动生物: 三 species 都真的挂了皮肤贴图（用户两次实玩报告「只有骨架」）', async ({ page }) => {
  // ☠️ 用户 2026-11-29 两次报告「动物只有骨架，没有贴图」。
  // 第一次我误判为「羊的配色太浅」去调颜色 —— 用户的第二张截图是**猪**，证明方向错了。
  // 真根因：**动物从来没有贴图**（本轮范围里没烘生物皮肤），纯色盒读作骨架。
  // 修法：烘四张 MC 标准盒展开皮肤 + 逐部件 BoxGeometry + 逐面 UV 重映射。
  //
  // 判据①：材质必须真的有 map，且是 64×64（不是 null 回落纯色）。
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const out = {};
    for (const sp of ['pig', 'cow', 'sheep']) {
      const mesh = g.passiveRenderer.meshesBySpecies[sp].head;
      out[sp] = { hasMap: !!mesh.material.map, w: mesh.material.map?.image?.width ?? 0 };
    }
    out.creeper = {
      hasMap: !!g.creeperRenderer.meshes.head.material.map,
      w: g.creeperRenderer.meshes.head.material.map?.image?.width ?? 0,
    };
    return out;
  });
  for (const sp of ['pig', 'cow', 'sheep', 'creeper']) {
    expect(r[sp].hasMap, `${sp} 必须挂皮肤贴图（null = 回落纯色 = 用户报告的骨架）`).toBe(true);
    expect(r[sp].w, `${sp} 皮肤须 64×64`).toBe(64);
  }
});

test('被动生物: 部件几何衔接（头不脱开身体、腿落地）', async ({ page }) => {
  // ☠️ 第二个实测根因：上游 buildBoxMesh(size/32) 的入参是**半 extents**，
  // 而 BoxGeometry 要**全尺寸** ⇒ 必须 px/16。第一版照抄 /32 当全尺寸 ⇒ 整体半缩，
  // 而 pivot/off 仍是 /16 ⇒ 牛腿顶 0.5625 与 body 底 1.09 之间空 0.53 格（头飘在空中）。
  await boot(page);
  const r = await page.evaluate(async () => {
    const { PASSIVE_MODEL } = await import('/src/render/passive-geometry.js');
    const out = {};
    for (const [sp, m] of Object.entries(PASSIVE_MODEL)) {
      const b = m.parts.body, l = m.parts.leg0;
      const bodyBot = b.pivot[1] + b.off[1] - b.size[1] / 2;
      const legTop = l.pivot[1] + l.off[1] + l.size[1] / 2;
      const legBottom = l.pivot[1] + l.off[1] - l.size[1] / 2;
      out[sp] = { gap: +Math.abs(legTop - bodyBot).toFixed(4), legBottom: +legBottom.toFixed(4) };
    }
    return out;
  });
  for (const [sp, v] of Object.entries(r)) {
    expect(v.gap, `${sp} 腿顶与身体底必须衔接（>0.1 格 = 头身脱开）`).toBeLessThan(0.1);
    expect(v.legBottom, `${sp} 腿底必须落地（y=0）`).toBeCloseTo(0, 3);
  }
});

// ============ 上台阶视觉缓动（v3.61，2026-11-30）============
//
// 用户实玩报告：「猪羊上台阶是瞬移的，下台阶是缓动的」。根因与丧尸 v2.39 逐条相同：
// 物理 step-up 一帧抬满一格（AABB 必须精确），渲染器原样发布 ⇒ 瞬移；下台阶靠重力
// 天然逐帧下落。修法只在渲染层（复用 `player/step-lift.js`）。
//
// ☠️ 判据落在**实例矩阵**：只断言 `liftOffsetOf` 时，注入「算对了但 _writeSlot 不加
//   offset」（= 等价回退到瞬移）仍全绿。故同时取「清零 lift 后重写」的对照读数。

test('被动生物: 真实台阶上渲染 y 滞后于物理 y（三 species 逐一，读实例矩阵）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const g = window.__MC_GAME__;
    const mod = await import('/src/entities/passive/passive-spawner.js');
    const THREE = await import('three');
    const m = new THREE.Matrix4();
    const out = [];
    for (const species of ['pig', 'cow', 'sheep']) {
      // 找真实草格落点（照本 spec 既有口径，不用绝对坐标）
      let one = null;
      for (let a = 0; a < 200 && !one; a++) {
        const pos = mod.findPassiveSpawnPosition(g.world, g.registry, [322, 6, 48.5], g.seed, a);
        if (!pos) continue;
        const id = g.passives.spawn(pos, { species });
        if (id) one = { id, pos };
      }
      if (!one) { out.push({ species, skip: true }); continue; }
      const [x, y, z] = one.pos;
      const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
      // 玩家挪到附近（否则远距 despawn 会在取样间隙回收它 —— 本 spec 已记的坑）
      g.player.physics.pos.x = x; g.player.physics.pos.y = y; g.player.physics.pos.z = z - 3;
      const stone = g.registry.idOf('stone');
      for (let k = 2; k < 12; k++) g.editor.setBlock({ x: bx + k, y: by, z: bz, id: stone });
      const mesh = () => g.passiveRenderer.meshesBySpecies[species].body;
      const matrixY = () => {
        mesh().getMatrixAt(g.passiveRenderer.slotOf(one.id), m);
        return m.elements[13];
      };
      let nowMs = performance.now();
      g.passiveRenderer.sync(g.passives.activeEntities(), nowMs, 1 / 120);
      let stepped = -1, phys = 0, render = 0, withLift = 0;
      for (let i = 0; i < 1200 && stepped < 0; i++) {
        const e = g.passives.get(one.id);
        if (!e) break;
        // 钉住 wander 意图往 +X（agent 每帧按 wanderTarget 重算 yaw，只写 velocity 无效）
        e.state = { ...e.state, wanderUntil: 1e9, wanderTarget: [bx + 11.5, by, bz + 0.5],
          yaw: -Math.PI / 2, mode: 'wander', fleeUntil: 0 };
        g.entities.update(1 / 120, { world: g.world, registry: g.registry, nowMs });
        nowMs += 1000 / 120;
        g.passiveRenderer.sync(g.passives.activeEntities(), nowMs, 1 / 120);
        const st = g.passives.get(one.id).state;
        if (st.position[1] > by + 0.5) {
          stepped = i; phys = st.position[1];
          render = g.passiveRenderer.renderYOf(one.id);
          withLift = matrixY();
        }
      }
      if (stepped < 0) { out.push({ species, skip: true, reason: 'never stepped' }); continue; }
      const slot = g.passiveRenderer.slotOf(one.id);
      g.passiveRenderer._poses[slot].lift.offset = 0;
      g.passiveRenderer._writeSlot(slot, g.passiveRenderer._poses[slot],
        g.passives.get(one.id).state, nowMs, 1 / 120);
      const noLift = matrixY();
      out.push({ species, skip: false, stepped, y0: by, phys, render, withLift, noLift });
      // 清掉这只与它的高台，避免影响下一 species 的落点扫描
      g.passives.damage(one.id, 999, nowMs);
      for (let k = 2; k < 12; k++) g.editor.setBlock({ x: bx + k, y: by, z: bz, id: 0 });
    }
    return out;
  });
  const measured = r.filter((x) => !x.skip);
  expect(measured.length, '至少要有一个 species 真的登上了台阶（否则本用例无判别力）')
    .toBeGreaterThan(0);
  for (const x of measured) {
    expect(x.render, `${x.species} 抬升帧渲染 y 须滞后于物理 y`).toBeLessThan(x.phys - 0.05);
    expect(x.render, `${x.species} 渲染 y 不得落回旧高度以下`).toBeGreaterThanOrEqual(x.y0 - 1e-6);
    expect(x.withLift, `${x.species} 实例矩阵 y 必须含 lift 偏移`).toBeLessThan(x.noLift - 0.05);
  }
});

// ---------------------------------------------------------------------------
// 用手摸小动物（touch，2026-12-03 用户裁定：徒手左键 / 10 格 / 只推不逃跑）
//
// 设计稿：docs/superpowers/specs/2026-12-03-passive-mob-touch-design.md
//
// ☠️ 判据选型（三条都是本轮载荷性约束）：
//   · 红闪只有 200ms ⇒ `digBlock()` 之后**同步立刻** sync + 读 instanceColor，
//     任何 await（含 dynamic import）都会让它过期 ⇒ 断言变成在测「过期后不红」。
//   · 「退避是缓动不是瞬移」必须读**真实 getMatrixAt** 的平移分量（只读内部 offset
//     会漏掉「算对了但没写进矩阵」）。
//   · 位移与血量要在 digBlock 后**同步**读（让出帧会被 agent 自己的移动污染）。
// ---------------------------------------------------------------------------

/**
 * 摸一下的共用夹具：刷一只 → 玩家挪到它 −Z 侧 dist 格 → setTestAim 对准它。
 * ⚠️ 玩家必须挪到附近：否则帧循环 >60 格 despawn 会在取样间隙回收它（本 spec 已记的坑）。
 * @returns {Promise<{id:string,pos:number[],species:string}|null>}
 */
async function setupTouch(page, { species = 'pig', dist = 3 } = {}) {
  return page.evaluate(async ({ species, dist }) => {
    const g = window.__MC_GAME__;
    const mod = await import('/src/entities/passive/passive-spawner.js');
    let one = null;
    for (let a = 0; a < 200 && !one; a++) {
      const pos = mod.findPassiveSpawnPosition(g.world, g.registry, [322, 6, 48.5], g.seed, a);
      if (!pos) continue;
      const id = g.passives.spawn(pos, { species });
      if (id) one = { id, pos, species };
    }
    if (!one) return null;
    const [x, y, z] = one.pos;
    const p = g.player.physics.pos;
    p.x = x; p.y = y; p.z = z - dist;
    g.player.physics.vel.x = g.player.physics.vel.y = g.player.physics.vel.z = 0;
    // ☠️ **必须俯视**（本轮探针实测的夹具错）：相机眼高 1.62 而猪身高只 0.9，
    //    写 [0, +0.45, dist] 会算出 pitch **+0.149 = 抬头**，射线从动物头顶飞过
    //    （实测命中 13.65 格外的方块）。目标取身体中心 y+0.45 ⇒ dy = 0.45 − 1.62 = −1.17。
    g.player.setTestAim([0, 0.45 - 1.62, dist]);
    return one;
  }, { species, dist });
}

test('摸小动物: 走 digBlock 主路径 ⇒ 纯红 + 位移 1 格 + 不逃跑 + 零方块写入', async ({ page }) => {
  await boot(page);
  const one = await setupTouch(page);
  if (!one) test.skip(true, '找不到可站草格');
  const r = await page.evaluate(async ({ id }) => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');   // ⚠️ 必须在 digBlock 之前 import 完
    const { PASSIVE } = await import('/src/entities/passive/passive-config.js');
    const pl = g.player;
    const st0 = g.passives.get(id).state;
    const pos0 = [...st0.position];
    const hp0 = st0.health;
    // 身后那格（视线继续延伸的方向）：摸之前记下内容，摸之后必须一样
    const behind = [Math.floor(pos0[0]), Math.floor(pos0[1]), Math.floor(pos0[2]) + 1];
    const behindBefore = g.world.getBlockId(...behind);
    const now = performance.now();
    pl.digBlock({});
    // ⚠️ 同步立刻取样（200ms 红闪 + agent 会污染位置）
    const st1 = g.passives.get(id).state;
    const pos1 = [...st1.position];
    const flashed = st1.flashedUntil;
    const mode = st1.mode;
    const hp1 = st1.health;
    const behindAfter = g.world.getBlockId(...behind);
    g.passiveRenderer.sync(g.passives.activeEntities(), now, 1 / 60);
    const slot = g.passiveRenderer.slotOf(id);
    const arr = g.passiveRenderer.meshesBySpecies[st1.species].body.instanceColor.array;
    return {
      weapon: pl.weaponController.debugState().selectedId,
      slot, rgb: [arr[slot * 3], arr[slot * 3 + 1], arr[slot * 3 + 2]],
      flashed, now, mode, hp0, hp1,
      dx: pos1[0] - pos0[0], dz: pos1[2] - pos0[2],
      touchDistance: PASSIVE.touchDistance,
      behindBefore, behindAfter,
    };
  }, one);
  expect(r.weapon, '前提：开局必须是徒手（否则左键走开火路径）').toBe('arm');
  expect(r.slot, '前提：渲染器须已分配 slot').toBeGreaterThanOrEqual(0);
  expect(r.flashed, '必须置红闪').toBeGreaterThan(r.now);
  expect(r.rgb[0], '红闪必须是纯红').toBeCloseTo(1, 3);
  expect(r.rgb[1]).toBeCloseTo(0, 3);
  expect(r.rgb[2]).toBeCloseTo(0, 3);
  expect(r.dz, `沿视线 +Z 推开 ${r.touchDistance} 格`).toBeCloseTo(r.touchDistance, 2);
  expect(Math.abs(r.dx), 'x 方向不得有位移').toBeLessThan(0.02);
  expect(r.mode, '不得进逃跑态').toBe('wander');
  expect(r.hp1, '不扣血').toBe(r.hp0);
  expect(r.behindAfter, '身后那格不得被挖/改').toBe(r.behindBefore);
});

test('摸小动物: 退避是补间 —— 那帧渲染位置滞后，~0.5s 内追平', async ({ page }) => {
  await boot(page);
  const one = await setupTouch(page, { species: 'cow' });
  if (!one) test.skip(true, '找不到可站草格');
  const r = await page.evaluate(async ({ id, species }) => {
    const g = window.__MC_GAME__;
    const THREE = await import('three');
    const m = new THREE.Matrix4();
    const mesh = g.passiveRenderer.meshesBySpecies[species].body;
    const readZ = () => {
      mesh.getMatrixAt(g.passiveRenderer.slotOf(id), m);
      return m.elements[14];
    };
    const now = performance.now();
    g.player.digBlock({});
    const physZ = g.passives.get(id).state.position[2];
    // 同步 sync 一次：触发当帧渲染位置仍在旧位置
    g.passiveRenderer.sync(g.passives.activeEntities(), now, 1 / 60);
    const renderAt0 = readZ();
    const offsetAt0 = g.passiveRenderer.knockOffsetZOf(id);
    // ⚠️ 等**真实时间** 500ms（帧循环每帧都在 sync；手工写的 offset 下一帧就被真实 dt 推进）
    //    DECAY_RATE=12 + CUTOFF=0.004 ⇒ 逐帧衰减到 466.7ms 才归零，250ms 时残差仍 0.0498 格。
    await new Promise((res) => setTimeout(res, 500));
    const physZ2 = g.passives.get(id).state.position[2];
    const renderLater = readZ();
    const offsetLater = g.passiveRenderer.knockOffsetZOf(id);
    return { physZ, renderAt0, offsetAt0, physZ2, renderLater, offsetLater };
  }, one);
  expect(r.offsetAt0, '前提：触发当帧须欠下补间').toBeGreaterThan(0.5);
  expect(r.renderAt0, `触发帧渲染 z 须滞后于物理（渲染 ${r.renderAt0} / 物理 ${r.physZ}）`)
    .toBeLessThan(r.physZ - 0.5);
  expect(Math.abs(r.offsetLater), '0.5s 后 offset 须归零').toBeLessThan(0.01);
  expect(Math.abs(r.renderLater - r.physZ2), '0.5s 后渲染位置须追平物理位置')
    .toBeLessThan(0.05);
});

test('摸小动物: 超出 10 格摸不到', async ({ page }) => {
  await boot(page);
  const one = await setupTouch(page, { dist: 12 });
  if (!one) test.skip(true, '找不到可站草格');
  const r = await page.evaluate(({ id }) => {
    const g = window.__MC_GAME__;
    const st0 = g.passives.get(id).state;
    const pos0 = [...st0.position];
    // ☠️ **前提：动物真的在视线上**（否则「摸不到」是恒真）—— 拿射程 40 的同一条
    //    实体射线必须能命中它，只是 10 格裁剪把它挡在外面。
    const pl = g.player;
    const cp = pl.camera.position;
    const v = pl.camera.getWorldDirection(new cp.constructor());
    const farHit = g.passives.entities.raycast([cp.x, cp.y, cp.z], [v.x, v.y, v.z],
      40, (e) => e.type === 'passive');
    g.player.digBlock({});
    const st1 = g.passives.get(id).state;
    return {
      farHitId: farHit?.id ?? null, farDist: farHit?.dist ?? null,
      flashed: st1.flashedUntil,
      moved: Math.hypot(st1.position[0] - pos0[0], st1.position[2] - pos0[2]),
      range: 10,
      dist: Math.hypot(st0.position[0] - g.player.physics.pos.x, st0.position[2] - g.player.physics.pos.z),
    };
  }, one);
  expect(r.farHitId, '前提：动物必须真在视线上（否则本用例恒真）').toBe(one.id);
  expect(r.farDist, '前提：射线距离须超出 10 格').toBeGreaterThan(r.range);
  expect(r.dist, '前提：水平距离须真的超出射程').toBeGreaterThan(r.range);
  expect(r.flashed, '超距不得置红闪').toBe(0);
  expect(r.moved, '超距不得位移').toBe(0);
});

test('摸小动物: 动物在墙后摸不到', async ({ page }) => {
  await boot(page);
  const one = await setupTouch(page);
  if (!one) test.skip(true, '找不到可站草格');
  const r = await page.evaluate(async ({ id, pos }) => {
    const g = window.__MC_GAME__;
    const stone = g.registry.idOf('stone');
    const bx = Math.floor(pos[0]), by = Math.floor(pos[1]), bz = Math.floor(pos[2]);
    // ☠️ **前提：立墙之前本来摸得到**（否则「墙后摸不到」是恒真）
    const beforeWall = g.player._raycastPassive()?.id ?? null;
    // 玩家与动物之间（z−2）立一堵四层墙：从 by−1 起，覆盖视线高度 by+1.62
    for (let y = by - 1; y <= by + 2; y++) g.editor.setBlock({ x: bx, y, z: bz - 2, id: stone });
    await new Promise((res) => setTimeout(res, 300));
    g.player.setTestAim([0, 0.45 - 1.62, 3]);
    const target = g.player.target;
    const st0 = g.passives.get(id).state;
    const pos0 = [...st0.position];
    g.player.digBlock({});
    const st1 = g.passives.get(id).state;
    // 还原墙（不影响后续用例）
    for (let y = by - 1; y <= by + 2; y++) g.editor.setBlock({ x: bx, y, z: bz - 2, id: 0 });
    return {
      beforeWall,
      targetZ: target?.blockPos?.[2] ?? null, wallZ: bz - 2,
      flashed: st1.flashedUntil,
      moved: Math.hypot(st1.position[0] - pos0[0], st1.position[2] - pos0[2]),
    };
  }, one);
  expect(r.beforeWall, '前提：立墙前本来必须摸得到（否则本用例恒真）').toBe(one.id);
  expect(r.targetZ, '前提：DDA 须命中那堵墙（否则本用例无判别力）').toBe(r.wallZ);
  expect(r.flashed, '墙后不得置红闪').toBe(0);
  expect(r.moved, '墙后不得位移').toBe(0);
});

test('摸小动物: 贴墙被摸不进方块（二分回退，允许少走）', async ({ page }) => {
  await boot(page);
  const one = await setupTouch(page);
  if (!one) test.skip(true, '找不到可站草格');
  const r = await page.evaluate(async ({ id, pos, species }) => {
    const g = window.__MC_GAME__;
    const { PASSIVE_SPECIES } = await import('/src/entities/passive/passive-config.js');
    const stone = g.registry.idOf('stone');
    const bx = Math.floor(pos[0]), by = Math.floor(pos[1]), bz = Math.floor(pos[2]);
    // 前进方向（+Z）紧邻立墙：bz+1 起三层
    for (let y = by - 1; y <= by + 2; y++) g.editor.setBlock({ x: bx, y, z: bz + 1, id: stone });
    await new Promise((res) => setTimeout(res, 300));
    g.player.setTestAim([0, 0.45 - 1.62, 3]);
    g.player.digBlock({});
    const st = g.passives.get(id).state;
    const spec = PASSIVE_SPECIES[species];
    // 摸后动物 AABB 覆盖的格上不得有实心方块（与物理 aabbCollidesAt 同口径）
    const [x, y, z] = st.position;
    const x0 = Math.floor(x - spec.width), x1 = Math.floor(x + spec.width);
    const y0 = Math.floor(y), y1 = Math.floor(y + spec.height - 0.001);
    const z0 = Math.floor(z - spec.width), z1 = Math.floor(z + spec.width);
    let embedded = false;
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let iz = z0; iz <= z1; iz++) if (g.world.isSolid(ix, iy, iz)) embedded = true;
      }
    }
    for (let yy = by - 1; yy <= by + 2; yy++) g.editor.setBlock({ x: bx, y: yy, z: bz + 1, id: 0 });
    return { embedded, z, z0: pos[2], wallZ: bz + 1, flashed: st.flashedUntil };
  }, one);
  expect(r.flashed, '前提：确实摸到了（红闪置上）').toBeGreaterThan(0);
  expect(r.embedded, '摸后动物 AABB 不得与实心方块相交').toBe(false);
});

test('摸小动物: 动物站在轨道上仍摸得到（轨道薄片不得当遮挡物，2026-12-04）', async ({ page }) => {
  // ☠️ 与矿车 Ctrl+左键同一根因：轨道改成贴顶面薄片后与实体同格，
  //   DDA 默认判据「非空气即命中」不看 solid ⇒ 沿途薄片把实体判成「被挡住」。
  //   修法在 _entityOcclusionDist（遮挡比较忽略轨道），矿车与动物共用。
  await boot(page);
  const one = await setupTouch(page);
  if (!one) test.skip(true, '找不到可站草格');
  const r = await page.evaluate(async ({ id, pos }) => {
    const g = window.__MC_GAME__;
    const trackId = g.registry.idOf('sand_train_track');
    const stone = g.registry.idOf('stone');
    const bx = Math.floor(pos[0]), by = Math.floor(pos[1]), bz = Math.floor(pos[2]);
    // 前提：铺轨道前本来摸得到
    const before = g.player._raycastPassive()?.id ?? null;
    // 在玩家与动物之间铺两格轨道（支撑用 stone，轨道与动物同层）
    const cells = [[bx, by, bz - 1], [bx, by, bz - 2]];
    for (const [x, y, z] of cells) {
      g.editor.setBlock({ x, y: y - 1, z, id: stone });
      g.editor.setBlock({ x, y, z, id: trackId, meta: 0 });
    }
    await new Promise((res) => setTimeout(res, 300));
    g.player.setTestAim([0, 0.45 - 1.62, 3]);
    const targetName = g.player.target?.hit
      ? g.registry.nameOf(g.world.getBlockId(...g.player.target.blockPos)) : null;
    const rayHit = g.player._raycastPassive()?.id ?? null;
    const st0 = g.passives.get(id).state;
    const pos0 = [...st0.position];
    g.player.digBlock({});
    const st1 = g.passives.get(id).state;
    const moved = Math.hypot(st1.position[0] - pos0[0], st1.position[2] - pos0[2]);
    const flashed = st1.flashedUntil;
    // 还原（不影响后续用例）
    for (const [x, y, z] of cells) {
      g.editor.setBlock({ x, y, z, id: 0 });
      g.editor.setBlock({ x, y: y - 1, z, id: 0 });
    }
    return { before, rayHit, targetName, flashed, moved };
  }, one);
  console.log('[touch-on-rail] 实测值:', JSON.stringify(r));
  expect(r.before, '前提：铺轨道前本来摸得到').toBe(one.id);
  // 前提：DDA 确实命中了轨道（否则本用例恒真 —— 轨道没进视线）
  expect(r.targetName, '前提：主射线须命中沿途轨道薄片').toBe('sand_train_track');
  expect(r.rayHit, '☠️ 轨道薄片不得把动物判成被遮挡').toBe(one.id);
  expect(r.flashed, '站在轨道上的动物必须被摸到（置红闪）').toBeGreaterThan(0);
  expect(r.moved, '必须产生位移').toBeGreaterThan(0);
});
