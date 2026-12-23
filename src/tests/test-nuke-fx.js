// src/tests/test-nuke-fx.js — 核爆蘑菇云特效（Tier 1：标定关系 + 真实渲染器，无 DOM）
//
// 移植来源：用户手写实现 `~/jaylli/hanhan/nuke.html`（2026-12-22）。
//
// 判据选型（避开「数值全绿而画面是错的」）：
//   · **标定关系**：S 派生自 `NUKE.radius`（红线 1）、帽终态半径 = 破坏半径、
//     冲击前沿在破坏窗口结束时**刚好**扫到破坏半径（环与坑对齐）；
//   · **时间压缩**：k = demo 36s / 本仓 totalMs（10s），且「真实 totalMs 秒 → sim 36s」闭合；
//   · **JS 解析式与 TSL 同式**：config 的 JS 版是 fixture 算取样点的唯一依据，
//     不同式会让像素采样落在空气里 ⇒ 判据恒假（ocean.js 的 getTerrainHeight 教训）；
//   · **零属性上传**：种子属性构造后 `needsUpdate` 恒 false，update 不得再置 true
//     （新架构的核心收益；按粒上传的旧写法每帧上传 87.5 KiB）；
//   · **多发不重播**：换爆心后 uCenter 逐位等于新爆心、uTime 归零（结构性保证）；
//   · 逐实例属性数 ≤7（WebGPU maxVertexBuffers=8）；
//   · 层间 renderOrder 严格递增（同档会让 three 按距离排序 ⇒ 层间穿插）；
//   · 空闲全部 visible=false；到期全部隐藏；dispose 从 scene 移除。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  NUKE_FX, nukeParticleCount, nukeLayer, nukeCapRadius, nukeCapCenterY, nukeShockRadius,
  upstreamCapRadius, upstreamCapCenterY,
} from '../render/nuke-fx-config.js';
import { NukeFxRenderer } from '../render/nuke-fx.js';
import { createNukeSeedGeometry } from '../render/nuke-fx-material.js';
import { NUKE } from '../voxel/nuke.js';

function makeRenderer() {
  const added = [];
  const removed = [];
  const scene = { add: (m) => added.push(m), remove: (m) => removed.push(m) };
  const r = new NukeFxRenderer({ scene });
  return { r, scene, added, removed };
}

// ---------------------------------------------------------------- 标定关系

test('NUKE_FX: 半径与破坏时长派生自 voxel/nuke.js（红线 1）', () => {
  assertEqual(NUKE_FX.radius, NUKE.radius, '半径必须派生，不得另写字面量');
  assertEqual(NUKE_FX.blastDurationMs, NUKE.blastDurationMs, '破坏时长必须派生');
  assertTrue(Object.isFrozen(NUKE_FX), '常量表必须冻结');
});

test('NUKE_FX: scale 派生自破坏半径 —— 帽终态半径逐位等于破坏半径', () => {
  // ☠️ S 写死字面量会让「判定用的坑」与「画出来的云」漂移（红线 1）。
  const expected = NUKE.radius / upstreamCapRadius(NUKE_FX.upstreamEndSec);
  assertEqual(NUKE_FX.scale, expected, 'S 必须由 radius / demo 终态帽半径 派生');
  // 闭合：终态（真实 totalMs 秒）的帽半径（格）= 破坏半径
  const finalR = nukeCapRadius(NUKE_FX.totalMs / 1000);
  assertTrue(Math.abs(finalR - NUKE.radius) < 1e-9,
    `帽终态半径 ${finalR} 必须等于破坏半径 ${NUKE.radius}`);
});

test('NUKE_FX: 时间压缩闭合 —— 真实 totalMs 秒恰好演化到 demo 的 36s', () => {
  const k = NUKE_FX.upstreamEndSec / (NUKE_FX.totalMs / 1000);
  assertEqual(NUKE_FX.timeScale, k, 'k 必须由两个时长派生');
  const simEnd = (NUKE_FX.totalMs / 1000) * NUKE_FX.timeScale;
  assertTrue(Math.abs(simEnd - NUKE_FX.upstreamEndSec) < 1e-9,
    `真实 totalMs 秒须演化到 ${NUKE_FX.upstreamEndSec}s，实得 ${simEnd}`);
  assertTrue(NUKE_FX.timeScale > 1, '本仓时长短于 demo ⇒ 必须是压缩（k>1）');
});

test('NUKE_FX: 冲击前沿在破坏窗口结束时刚好扫到破坏半径（环与坑对齐）', () => {
  // ☠️ demo 的 16 单位/s 乘 S 会变成 37.6 格/s ⇒ 1.6s 跑到 60 格（坑的 2.5 倍）。
  // 独立标定：v = radius / (blastDurationMs/1000)。
  const v = NUKE.radius / (NUKE.blastDurationMs / 1000);
  assertEqual(NUKE_FX.shockSpeed, v, '冲击速度必须独立标定，不得跟 S 放大');
  const atEnd = nukeShockRadius(NUKE.blastDurationMs / 1000);
  assertTrue(Math.abs(atEnd - NUKE.radius) < 1e-9,
    `破坏窗口结束时前沿 ${atEnd} 必须等于破坏半径 ${NUKE.radius}`);
  // 负向守卫：若跟着 S 放大，此刻会显著超出半径
  const wrong = 16 * NUKE_FX.scale * (NUKE.blastDurationMs / 1000);
  assertTrue(wrong > NUKE.radius * 2,
    '（对照）跟 S 放大的写法此刻应远超半径 —— 证明本判据有判别力');
});

test('NUKE_FX: 云顶终态高度在世界高度上限内（不会顶穿天空）', () => {
  const t = NUKE_FX.totalMs / 1000;
  const top = nukeCapCenterY(t) + nukeCapRadius(t);
  // 地面约 y=64、WORLD_MAX_Y=192 ⇒ 相对爆心的云顶不得超 128 格
  assertTrue(top < 128, `云顶相对高 ${top} 必须 < 128 格`);
  assertTrue(top > NUKE.radius, `云顶 ${top} 应高于破坏半径（蘑菇云要有柱）`);
});

test('NUKE_FX: renderOrder 基准 === 3，且层间严格递增（否则层间穿插）', () => {
  assertEqual(NUKE_FX.renderOrder, 3);
  const orders = NUKE_FX.layers.map((l) => l.layerOrder);
  for (let i = 1; i < orders.length; i++) {
    assertTrue(orders[i] > orders[i - 1], `层 ${i} 的次序必须大于前一层`);
  }
  assertTrue(NUKE_FX.shell.layerOrder > Math.max(...orders), '壳须在全部粒子层之上');
  assertTrue(NUKE_FX.wilson.layerOrder > NUKE_FX.shell.layerOrder, '凝结环在最上');
});

test('NUKE_FX: 粒子总数 = 7250（用户裁定 demo 29000 的 1/4）', () => {
  assertEqual(nukeParticleCount(), 7250);
  // 逐层是 demo 的 1/4（帽 12000→3000 / 柱 5000→1250 / 裙 7000→1750 / 环 3000→750 / 火花 2000→500）
  assertEqual(nukeLayer('cap').count, 3000);
  assertEqual(nukeLayer('stem').count, 1250);
  assertEqual(nukeLayer('skirt').count, 1750);
  assertEqual(nukeLayer('ring').count, 750);
  assertEqual(nukeLayer('spark').count, 500);
});

test('NUKE_FX: 层 seed 逐字保留 demo 取值（换了就不是同一朵云）', () => {
  assertEqual(nukeLayer('skirt').seed, 37);
  assertEqual(nukeLayer('ring').seed, 51);
  assertEqual(nukeLayer('stem').seed, 23);
  assertEqual(nukeLayer('cap').seed, 11);
  assertEqual(nukeLayer('spark').seed, 77);
});

test('nukeLayer: 未知层名返回 null（不静默回落到某一层）', () => {
  assertEqual(nukeLayer('nope'), null);
});

test('NUKE_FX: ambient 非零（纯黑环境下烟的背光面会完全消失）', () => {
  const sum = NUKE_FX.ambient.reduce((a, b) => a + b, 0);
  assertTrue(sum > 0, '环境光不得为 0');
});

// ---------------------------------------------------------------- JS/TSL 同式

test('解析式: JS 版与 demo 原式逐点一致（fixture 取样点的唯一依据）', () => {
  // ☠️ 这两个 JS 函数是 Tier 4 fixture 算取样点用的。与 shader 里的 TSL 版不同式
  // ⇒ 采样落在空气里、判据恒假。这里钉住 demo 的原式系数。
  for (const t of [0, 0.5, 1, 2, 4, 8, 16, 36]) {
    const R = 6.6 * (1 - Math.exp(-t / 0.7)) + 3.9 * (1 - Math.exp(-t / 14));
    assertTrue(Math.abs(upstreamCapRadius(t) - R) < 1e-12, `t=${t} 帽半径须同式`);
    const rise = 17 * (1 - Math.exp(-Math.pow(t / 8, 1.45)));
    const Y = 0.85 * R + rise;
    assertTrue(Math.abs(upstreamCapCenterY(t) - Y) < 1e-12, `t=${t} 帽中心高须同式`);
  }
});

test('解析式: 帽半径与中心高单调递增（云是往上长的，不会缩回去）', () => {
  let prevR = -1, prevY = -1;
  const endSec = NUKE_FX.totalMs / 1000;
  for (let t = 0; t <= endSec; t += 0.2) {
    const R = nukeCapRadius(t), Y = nukeCapCenterY(t);
    assertTrue(R >= prevR, `t=${t} 帽半径不得减小`);
    assertTrue(Y >= prevY, `t=${t} 帽中心高不得减小`);
    prevR = R; prevY = Y;
  }
});

test('解析式: 格制换算 = demo 值 × S（真实秒先乘 k 得 sim 秒）', () => {
  for (const t of [0.4, 1.6, 3, 6, NUKE_FX.totalMs / 1000]) {
    const sim = t * NUKE_FX.timeScale;
    assertTrue(Math.abs(nukeCapRadius(t) - NUKE_FX.scale * upstreamCapRadius(sim)) < 1e-12);
    assertTrue(Math.abs(nukeCapCenterY(t) - NUKE_FX.scale * upstreamCapCenterY(sim)) < 1e-12);
  }
});

// ---------------------------------------------------------------- 静态种子几何

test('种子几何: 只有两组 vec4 静态种子 + position + uv（属性数 ≤7）', () => {
  const g = createNukeSeedGeometry(16, 11);
  const names = Object.keys(g.attributes);
  assertEqual(names.length, 4, 'position + uv + 两组种子 = 4 个属性');
  assertTrue(names.includes('position'));
  assertTrue(names.includes('uv'));
  assertTrue(names.includes(NUKE_FX.seedAttr.a));
  assertTrue(names.includes(NUKE_FX.seedAttr.b));
  assertEqual(g.getAttribute(NUKE_FX.seedAttr.a).itemSize, 4);
  assertEqual(g.getAttribute(NUKE_FX.seedAttr.b).itemSize, 4);
  assertEqual(g.instanceCount, 16);
  // ☠️ WebGPU maxVertexBuffers=8 ⇒ 属性数超 7 会让管线创建失败、整池零像素
  assertTrue(names.length <= 7, `属性数 ${names.length} 必须 ≤7`);
});

test('种子几何: 同 seed 逐位可复现，异 seed 不同（确定性 = 截图可复现）', () => {
  const a1 = createNukeSeedGeometry(8, 11).getAttribute(NUKE_FX.seedAttr.a);
  const a2 = createNukeSeedGeometry(8, 11).getAttribute(NUKE_FX.seedAttr.a);
  const b = createNukeSeedGeometry(8, 12).getAttribute(NUKE_FX.seedAttr.a);
  let same = true, diff = false;
  for (let i = 0; i < 8; i++) {
    for (let c = 0; c < 4; c++) {
      const k = ['getX', 'getY', 'getZ', 'getW'][c];
      if (a1[k](i) !== a2[k](i)) same = false;
      if (a1[k](i) !== b[k](i)) diff = true;
    }
  }
  assertTrue(same, '同 seed 必须逐位一致');
  assertTrue(diff, '异 seed 必须不同');
});

test('种子几何: 全部落在 [0,1)（shader 的 fract/sqrt 依赖这个值域）', () => {
  const g = createNukeSeedGeometry(64, 23);
  for (const name of [NUKE_FX.seedAttr.a, NUKE_FX.seedAttr.b]) {
    const attr = g.getAttribute(name);
    for (let i = 0; i < 64; i++) {
      for (const k of ['getX', 'getY', 'getZ', 'getW']) {
        const v = attr[k](i);
        assertTrue(v >= 0 && v < 1, `${name}[${i}].${k} = ${v} 须在 [0,1)`);
      }
    }
  }
});

// ---------------------------------------------------------------- 渲染器生命周期

test('渲染器: 七个 mesh，空闲全部 visible=false（draw call 不占基线）', () => {
  const { r, added } = makeRenderer();
  assertEqual(r.meshes.length, 7, '五粒子层 + 壳 + 凝结环');
  assertEqual(added.length, 7);
  assertTrue(r.meshes.every((m) => !m.visible), '空闲必须全部隐藏');
  assertEqual(r.visible, false);
  assertEqual(r.debugState().active, false);
});

test('渲染器: mesh 名字与层序（层间 renderOrder 严格递增）', () => {
  const { r } = makeRenderer();
  const names = r.meshes.map((m) => m.name);
  for (const n of ['nuke:skirt', 'nuke:ring', 'nuke:stem', 'nuke:cap', 'nuke:spark',
    'nuke:shell', 'nuke:wilson']) {
    assertTrue(names.includes(n), `缺少 ${n}`);
  }
  const orders = r.meshes.map((m) => m.renderOrder);
  for (let i = 1; i < orders.length; i++) {
    assertTrue(orders[i] > orders[i - 1], `mesh ${i} 的 renderOrder 必须递增`);
  }
  assertTrue(orders.every((o) => o > 2), '全部必须 > 曳光档 2');
  assertTrue(orders.every((o) => o < 4), '全部必须落在特效档 3 内');
});

test('渲染器: 零新增美术资源 —— 材质不带 map（噪声贴图走 texture() 节点）', () => {
  const { r } = makeRenderer();
  assertTrue(r.meshes.every((m) => (m.material.map ?? null) === null),
    '材质不得带 map（噪声是 TSL texture() 采样，不是 material.map）');
});

test('渲染器: detonate 后可见，uCenter 逐位等于爆心、uTime 归零', () => {
  const { r } = makeRenderer();
  r.detonate([10.5, 64, -20.25], 5000);
  assertEqual(r.debugState().active, true);
  assertEqual(r.uniforms.uTime.value, 0, '引爆瞬间 uTime 必须为 0');
  const c = r.uniforms.uCenter.value;
  assertEqual(c.x, 10.5); assertEqual(c.y, 64); assertEqual(c.z, -20.25);
  // 粒子层 mesh 恒在原点（世界坐标全在 shader 里算，不得叠两次平移）
  for (const layer of NUKE_FX.layers) {
    const p = r.layerMeshes[layer.name].position;
    assertEqual(p.x, 0); assertEqual(p.y, 0); assertEqual(p.z, 0);
  }
  // 壳与环是普通几何 ⇒ 摆到爆心
  assertEqual(r.shellMesh.position.x, 10.5);
  assertEqual(r.wilsonMesh.position.x, 10.5);
});

test('渲染器: ☠️ 每帧零属性上传 —— update 不得递增种子属性的 version', () => {
  // 这是新架构的核心收益：位置全在 shader 解析算出，CPU 不再按粒写属性。
  // 旧写法每帧上传 87.5 KiB（1600 粒 × 14 float）。
  //
  // ☠️ **判据必须读 `version` 而不是 `needsUpdate`**：three 的 `needsUpdate` 是
  // **只写 setter**（`set needsUpdate(v) { if (v) this.version++ }`），读回恒 undefined
  // ⇒ `assertEqual(a.needsUpdate, false)` 会拿 undefined 比 false 而假红。
  // `version` 才是真实的上传计数（每次置 true 递增 1）。
  const { r } = makeRenderer();
  r.detonate([0, 64, 0], 1000);
  const attrs = [];
  for (const layer of NUKE_FX.layers) {
    const g = r.layerMeshes[layer.name].geometry;
    attrs.push(g.getAttribute(NUKE_FX.seedAttr.a), g.getAttribute(NUKE_FX.seedAttr.b));
  }
  const versions = attrs.map((a) => a.version);
  for (let t = 0; t <= 8000; t += 100) r.update(1000 + t, 1 / 60);
  for (let i = 0; i < attrs.length; i++) {
    assertEqual(attrs[i].version, versions[i], 'update 不得递增 version（= 零上传）');
  }
  // 判别力守卫：显式置一次 needsUpdate 必须让 version 真的 +1
  // （证明本判据读的是一个会动的量，不是恒不变的死值）
  const probe = attrs[0];
  const before = probe.version;
  probe.needsUpdate = true;
  assertEqual(probe.version, before + 1, '（对照）置 needsUpdate 须让 version +1');
});

test('渲染器: update 推进 uTime = (nowMs − detonateAt)/1000（相对秒，不是绝对毫秒）', () => {
  // ☠️ 写绝对毫秒会让 simT 巨大 ⇒ 云直接演化到终态并淡出 ⇒ 整层零像素，
  // 而 visible / draw call 判据全绿（上一版实测踩过）。T0 取大值才有判别力。
  const { r } = makeRenderer();
  const T0 = 987654;
  r.detonate([0, 64, 0], T0);
  r.update(T0 + 2000, 1 / 60);
  assertEqual(r.uniforms.uTime.value, 2, 'uTime 必须是相对引爆的秒数');
  assertEqual(r.debugState().ageMs, 2000);
});

test('渲染器: 冲击壳半径 = 前沿（格），且恒 > 0（scale=0 会让法线退化）', () => {
  const { r } = makeRenderer();
  r.detonate([0, 64, 0], 1000);
  r.update(1000, 0);
  assertTrue(r.shellMesh.scale.x > 0, '引爆瞬间 scale 必须 > 0');
  r.update(1000 + 1600, 0);
  assertTrue(Math.abs(r.shellMesh.scale.x - NUKE.radius) < 1e-9,
    '破坏窗口结束时壳半径须等于破坏半径');
});

test('渲染器: 凝结环按 sim 时间窗显隐（3.5~13 sim 秒）', () => {
  const { r } = makeRenderer();
  const k = NUKE_FX.timeScale;
  r.detonate([0, 64, 0], 1000);
  // sim 2s（真实 2/k 秒）⇒ 隐藏
  r.update(1000 + (2 / k) * 1000, 0);
  assertEqual(r.wilsonMesh.visible, false, 'sim 2s 时凝结环还没出现');
  // sim 6s ⇒ 可见
  r.update(1000 + (6 / k) * 1000, 0);
  assertEqual(r.wilsonMesh.visible, true, 'sim 6s 时凝结环应可见');
  // sim 14s ⇒ 隐藏
  r.update(1000 + (14 / k) * 1000, 0);
  assertEqual(r.wilsonMesh.visible, false, 'sim 14s 时凝结环应已消散');
});

test('渲染器: 凝结环跟着帽顶升（高度 = 帽中心 + 0.1R）', () => {
  const { r } = makeRenderer();
  r.detonate([0, 64, 0], 1000);
  const realSec = 6 / NUKE_FX.timeScale;
  r.update(1000 + realSec * 1000, 0);
  const expect = 64 + nukeCapCenterY(realSec) + 0.1 * nukeCapRadius(realSec);
  assertTrue(Math.abs(r.wilsonMesh.position.y - expect) < 1e-9,
    `环高 ${r.wilsonMesh.position.y} 须等于 ${expect}`);
});

test('渲染器: 到期后全部隐藏且 active=false（draw call 回基线）', () => {
  const { r } = makeRenderer();
  r.detonate([0, 64, 0], 1000);
  r.update(1000 + NUKE_FX.totalMs + 1, 0);
  assertEqual(r.meshes.filter((m) => m.visible).length, 0);
  assertEqual(r.debugState().active, false);
  assertEqual(r.visible, false);
});

test('渲染器: ☠️ 多发引爆 —— 换爆心后旧位置不再有云（结构性保证）', () => {
  // 用户 2026-12-22 报障：「第一个已经被引爆的核弹还会爆炸一次」。
  // 新架构下粒子位置 = uCenter + 解析位置 ⇒ 换 uCenter 就等于整朵云搬走，
  // 旧位置**不存在**残留粒子（没有环形缓冲、没有旧槽位）。
  const { r } = makeRenderer();
  const T0 = 987654;
  r.detonate([-18, 64, 0], T0);
  r.update(T0 + 3000, 0);
  assertEqual(r.uniforms.uCenter.value.x, -18);
  // 第二发在另一处引爆（不先 reset —— 要测的正是「上一发未结束时新爆」）
  const T1 = T0 + 3000;
  r.detonate([18, 64, 0], T1);
  assertEqual(r.uniforms.uCenter.value.x, 18, 'uCenter 必须换到新爆心');
  assertEqual(r.uniforms.uTime.value, 0, '时间轴必须归零（新云从头长）');
  r.update(T1 + 1200, 0);
  assertEqual(r.uniforms.uCenter.value.x, 18, '推进后仍在新爆心');
  assertEqual(r.uniforms.uTime.value, 1.2);
  assertEqual(r.debugState().explosions, 2);
  // 壳/环也跟着搬走
  assertEqual(r.shellMesh.position.x, 18);
  assertEqual(r.wilsonMesh.position.x, 18);
});

test('渲染器: reset 后全部隐藏、uGain=0（不留可见残留）', () => {
  const { r } = makeRenderer();
  r.detonate([0, 64, 0], 1000);
  r.update(1500, 0);
  r.reset();
  assertEqual(r.meshes.filter((m) => m.visible).length, 0);
  assertEqual(r.debugState().active, false);
  assertEqual(r.uniforms.uGain.value, 0);
});

test('渲染器: detonate 拒绝非法入参（不静默半更新）', () => {
  const { r } = makeRenderer();
  r.detonate([0, NaN, 0], 1000);
  assertEqual(r.debugState().active, false, 'NaN 爆心须被拒');
  r.detonate([0, 0], 1000);
  assertEqual(r.debugState().active, false, '长度不足须被拒');
  r.detonate(null, 1000);
  assertEqual(r.debugState().active, false, 'null 须被拒');
  r.detonate([0, 64, 0], NaN);
  assertEqual(r.debugState().active, false, 'NaN 时刻须被拒');
});

test('渲染器: dispose 从 scene 移除全部 mesh 并释放几何', () => {
  const { r, removed } = makeRenderer();
  let disposed = 0;
  for (const g of r._geos) {
    const orig = g.dispose.bind(g);
    g.dispose = () => { disposed++; orig(); };
  }
  r.dispose();
  assertEqual(removed.length, 7, '七个 mesh 都须从 scene 移除');
  assertEqual(disposed, 5, '五个粒子层几何都须释放');
  assertEqual(r.meshes.length, 0);
  assertEqual(r.debugState().active, false);
});

test('渲染器: debugState 报解析值（供 fixture 算取样点，不是写死屏幕坐标）', () => {
  const { r } = makeRenderer();
  r.detonate([0, 64, 0], 1000);
  r.update(1000 + 1600, 0);
  const s = r.debugState();
  assertEqual(s.particleCount, 7250);
  assertTrue(Math.abs(s.capRadius - nukeCapRadius(1.6)) < 1e-12);
  assertTrue(Math.abs(s.capCenterY - nukeCapCenterY(1.6)) < 1e-12);
  assertEqual(s.scale, NUKE_FX.scale);
  assertEqual(s.timeScale, NUKE_FX.timeScale);
});