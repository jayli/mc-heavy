// src/tests/test-nuke-fx.js — 核爆蘑菇云特效（Tier 1：配置常量关系 + 真实渲染器，无 DOM）
//
// 判据选型（避开「数值全绿而画面是错的」）：
//   · 配置常量关系：容量够柱+帽、总寿命 ≤ totalMs、renderOrder===3、半径派生自 `voxel/nuke.js`；
//   · 冲击环的归一化常量**不是 cinder 的**（`scale=30` 下 cinder 的 front 0.15→0.95 会得到
//     半径 4.5~28.5 格、带宽 2.1 格的环 —— 数值判据全绿而观感全错）；
//   · 帽的 `drag=0.9` / `rise=0`（rise>0 会让粒子永远在爬，没有停高 ⇒ 帽不「摊开」）；
//   · 逐实例属性 ≤7（WebGPU maxVertexBuffers=8，12 个属性会让整池零像素而判据全绿）；
//   · 空闲全部 `visible=false`；`update(8401)` 后全部隐藏；`dispose` 从 scene 移除。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import {
  NUKE_FX, NUKE_SMOKE_ATTR, NUKE_SMOKE_ATTR_SIZE, nukeSmokeParticleCount,
} from '../render/nuke-fx-config.js';
import { NukeFxRenderer } from '../render/nuke-fx.js';
import { createNukeSmokeGeometry } from '../render/nuke-fx-material.js';
import { NUKE } from '../voxel/nuke.js';

/** 确定性随机源（LCG）—— 不用 Math.random，红线 2。 */
function lcg(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function makeRenderer() {
  const added = [];
  const removed = [];
  const scene = { add: (m) => added.push(m), remove: (m) => removed.push(m) };
  const r = new NukeFxRenderer({ scene, rand: lcg(7) });
  return { r, scene, added, removed };
}

// ---------------------------------------------------------------- 配置常量关系

test('NUKE_FX: 半径与破坏时长派生自 voxel/nuke.js（红线 1）', () => {
  assertEqual(NUKE_FX.radius, NUKE.radius, '半径必须派生，不得另写字面量');
  assertEqual(NUKE_FX.blastDurationMs, NUKE.blastDurationMs, '破坏时长必须派生');
  assertTrue(Object.isFrozen(NUKE_FX), '常量表必须冻结');
});

test('NUKE_FX: renderOrder === 3（体素水 0 < 海面 1 < 曳光 2 < 特效 3）', () => {
  assertEqual(NUKE_FX.renderOrder, 3);
});

test('NUKE_FX: 容量足够容纳柱 + 帽', () => {
  const need = nukeSmokeParticleCount();
  const S = NUKE_FX.smoke;
  const stem = Math.ceil(S.stem.ratePerSec * (S.stem.emitEndMs - S.stem.emitStartMs) / 1000);
  assertEqual(stem, 63, 'stem 45 粒/s × 1.4s = 63 粒');
  assertEqual(S.cap.count, 420, 'cap 一次性 420 粒');
  assertEqual(need, 63 + 420);
  assertTrue(NUKE_FX.smoke.capacity >= need,
    `容量 ${NUKE_FX.smoke.capacity} 必须 ≥ 柱+帽 ${need}`);
});

test('NUKE_FX: 总时长 ≥ 帽粒最晚发射 + 最长寿命（否则在飞的粒子被硬切）', () => {
  const C = NUKE_FX.smoke.cap;
  const latest = C.emitEndMs + C.lifeMaxSec * 1000;
  assertTrue(NUKE_FX.totalMs >= latest,
    `totalMs=${NUKE_FX.totalMs} 必须 ≥ ${latest}（帽粒最晚 ${C.emitEndMs}ms + 寿命 ${C.lifeMaxSec}s）`);
  assertEqual(NUKE_FX.totalMs, 8400);
});

test('NUKE_FX: 帽与柱的 drag=0.9、rise=0（停高 = v/k；rise>0 会让粒子永远在爬）', () => {
  const S = NUKE_FX.smoke;
  assertEqual(S.cap.drag, 0.9, 'cap drag');
  assertEqual(S.cap.rise, 0, '☠️ cap rise 必须为 0');
  assertEqual(S.stem.drag, 0.9, 'stem drag');
  assertEqual(S.stem.rise, 0, '☠️ stem rise 必须为 0');
  // 停高关系式：v/k
  const capStopMin = S.cap.speedMin / S.cap.drag;
  const capStopMax = S.cap.speedMax / S.cap.drag;
  assertTrue(capStopMin > 14 && capStopMax < 30,
    `帽停高 ${capStopMin.toFixed(1)}~${capStopMax.toFixed(1)} 格应在 16~30 格量级`);
  const stemStopMin = S.stem.speedMin / S.stem.drag;
  const stemStopMax = S.stem.speedMax / S.stem.drag;
  assertTrue(stemStopMin > 8 && stemStopMax < 17,
    `柱停高 ${stemStopMin.toFixed(1)}~${stemStopMax.toFixed(1)} 格应低于帽顶`);
});

test('NUKE_FX: 冲击环归一化常量对应世界 1.2 → 28 格、带宽 1.2 格（不是 cinder 的）', () => {
  const K = NUKE_FX.shock;
  assertEqual(K.scale, 30, 'PlaneGeometry(2,2) 的缩放');
  const worldStart = K.frontStart * K.scale;
  const worldEnd = K.frontEnd * K.scale;
  const worldBand = K.band * K.scale;
  assertTrue(Math.abs(worldStart - 1.2) < 0.01, `起半径 ${worldStart} 应 ≈ 1.2 格`);
  assertTrue(Math.abs(worldEnd - 28) < 0.05, `终半径 ${worldEnd} 应 ≈ 28 格`);
  assertTrue(Math.abs(worldBand - 1.2) < 0.01, `带宽 ${worldBand} 应 ≈ 1.2 格`);
  // ⚠️ 不得照抄 cinder 的 makeShockPass 归一化常量（front 0.15→0.95 / width 0.07）
  assertTrue(K.frontStart !== 0.15 && K.frontEnd !== 0.95 && K.band !== 0.07,
    'cinder 的归一化常量是给 scale=6 的环用的，照抄会让环半径/带宽全错');
  assertTrue(K.yLift > 0, '☠️ 环必须抬离地面（为 0 时与地面共面 ⇒ depthTest 下零像素）');
});

test('NUKE_FX: 颜色四停靠与 alpha 窗口（设计稿 §4）', () => {
  const S = NUKE_FX.smoke;
  assertEqual(S.colorStops.length, 4);
  assertEqual(S.colorStops[0].rgb.join(','), '1,0.96,0.84', '白热');
  assertEqual(S.colorStops[1].rgb.join(','), '1,0.45,0.18', '橙红');
  assertEqual(S.colorStops[2].rgb.join(','), '0.28,0.24,0.21', '暗褐');
  assertEqual(S.colorStops[3].rgb.join(','), '0.55,0.53,0.52', '灰烟');
  // k 必须严格递增（否则插值区间退化）
  for (let i = 1; i < S.colorStops.length; i++) {
    assertTrue(S.colorStops[i].k > S.colorStops[i - 1].k, `第 ${i} 个停靠点 k 必须递增`);
  }
  assertEqual(S.fadeInEnd, 0.02);
  assertEqual(S.fadeOutStart, 0.6);
});

// ---------------------------------------------------------------- 逐实例属性

test('烟粒池逐实例属性 ≤7（+position = 8，WebGPU maxVertexBuffers）', () => {
  const names = Object.values(NUKE_SMOKE_ATTR);
  assertTrue(names.length <= 7,
    `${names.length} 个属性 + position = ${names.length + 1} > 8 ⇒ 管线创建失败、整池零像素而判据全绿`);
  assertEqual(names.length, 5, '当前打包为 5 个');
  const total = Object.values(NUKE_SMOKE_ATTR_SIZE).reduce((a, b) => a + b, 0);
  assertEqual(total, 14, '3+3+2+2+4 = 14 个 float');
});

test('烟粒池几何初始全部已死（出生时刻远在过去 + 寿命极小）', () => {
  const g = createNukeSmokeGeometry(16);
  const t = g.getAttribute(NUKE_SMOKE_ATTR.time);
  for (let i = 0; i < 16; i++) {
    assertEqual(t.getX(i), -1e3, '初始出生时刻必须是 -1e3');
    // ⚠️ 断言 float32 存回来的值用 `Math.fround`：直接比 `1e-3` 恒假
    assertEqual(t.getY(i), Math.fround(1e-3), '初始寿命必须是 1e-3（float32 精度）');
  }
  assertEqual(g.instanceCount, 16);
});

// ---------------------------------------------------------------- 渲染器生命周期

test('构造后 4 个 mesh 全部 visible=false 且已加入 scene', () => {
  const { r, added } = makeRenderer();
  assertEqual(r.meshes.length, 4, '必须是 4 个 mesh');
  for (const m of r.meshes) {
    assertEqual(m.visible, false, `${m.name} 初始必须不可见（draw call 基线）`);
    assertEqual(m.renderOrder, NUKE_FX.renderOrder, `${m.name} renderOrder`);
  }
  assertEqual(added.length, 4, '4 个 mesh 都要加入 scene');
  assertEqual(r.visible, false);
});

test('detonate → update 生命周期：8399ms 仍可见，8401ms 后全部隐藏', () => {
  const { r } = makeRenderer();
  const T0 = 1000;
  r.detonate([0, 0, 0], T0);
  for (const m of r.meshes) assertEqual(m.visible, true, `${m.name} 引爆后必须可见`);
  assertEqual(r.debugState().active, true);
  assertEqual(r.debugState().explosions, 1);

  r.update(T0, 0);
  assertEqual(r.debugState().ageMs, 0);
  assertEqual(r.uniforms.uTime.value, 0, 'uTime = (nowMs − detonateAt)/1000');

  r.update(T0 + 8399, 0.016);
  assertTrue(r.visible, '8399ms 时特效必须仍可见（帽粒最晚 350ms + 8s 寿命）');
  assertTrue(r.debugState().visibleMeshes > 0);

  r.update(T0 + 8401, 0.016);
  assertEqual(r.debugState().visibleMeshes, 0, '8401ms 后全部 mesh 必须隐藏');
  assertEqual(r.visible, false, 'draw call 回基线');
  assertEqual(r.debugState().active, false);
});

test('detonate: 帽一次性写满 420 粒；柱按发射率补发', () => {
  const { r } = makeRenderer();
  const T0 = 1000;
  r.detonate([0, 0, 0], T0);
  assertEqual(r.debugState().smokeCursor, 420, '引爆帧必须写满 420 粒帽');
  // 柱：45 粒/s ⇒ 推进 1.0s 应约 45 粒
  // ⚠️ `dt` 的单位是**秒**（不是毫秒）—— 传毫秒会让发射率被放大 1000 倍。
  for (let i = 1; i <= 60; i++) r.update(T0 + i * (1000 / 60), 1 / 60);
  const total = r.debugState().smokeCursor;
  assertTrue(total > 420 && total <= 420 + 45 + 2,
    `1s 后总粒子 ${total} 应 = 420 帽 + 约 45 柱`);
});

test('detonate: 帽粒与柱粒的逐实例属性（aVel.y > 0 / spread / radial 标志）', () => {
  const { r } = makeRenderer();
  const T0 = 1000;
  r.detonate([0, 0, 0], T0);
  const vel = r._smokeAttrs[NUKE_SMOKE_ATTR.vel];
  const size = r._smokeAttrs[NUKE_SMOKE_ATTR.size];
  const misc = r._smokeAttrs[NUKE_SMOKE_ATTR.misc];
  for (let i = 0; i < 420; i++) {
    assertTrue(vel.getY(i) >= NUKE_FX.smoke.cap.speedMin && vel.getY(i) <= NUKE_FX.smoke.cap.speedMax,
      `帽粒 ${i} 向上初速 ${vel.getY(i)} 越界`);
    assertTrue(size.getY(i) >= NUKE_FX.smoke.cap.spreadMin && size.getY(i) <= NUKE_FX.smoke.cap.spreadMax,
      `帽粒 ${i} 径向扩张终值 ${size.getY(i)} 越界`);
    assertEqual(misc.getZ(i), 1, `帽粒 ${i} radial 标志必须为 1`);
    // ⚠️ float32 存回来的值用 `Math.fround` 比（直接比 0.9 恒假，实测 0.8999999761581421）
    assertEqual(misc.getX(i), Math.fround(NUKE_FX.smoke.cap.drag), `帽粒 ${i} drag`);
    assertEqual(misc.getY(i), 0, `帽粒 ${i} rise 必须为 0`);
  }
});

test('detonate: 冲击环抬离地面（yLift）且水平朝上', () => {
  const { r } = makeRenderer();
  r.detonate([5, 10, 7], 1000);
  assertTrue(Math.abs(r.shockMesh.position.y - (10 + NUKE_FX.shock.yLift)) < 1e-9,
    `环 y=${r.shockMesh.position.y} 必须是爆心 y + yLift（不得与地面共面）`);
  assertEqual(r.shockMesh.scale.x, NUKE_FX.shock.scale, '环缩放 = scale');
});

test('detonate: 出生时刻必须与 uTime 同源（相对引爆时刻，不是绝对毫秒）', () => {
  // ☠️ **两个时基混用 = 整层烟在真实游戏里完全不可见**（自审 Critical）：
  // shader 算 `age = uTime − spawnSec`，而 `uTime` 是**相对引爆时刻**的秒数
  // （`update` 写 `(nowMs − detonateAt)/1000`）。若 `spawnSec` 写**绝对** `nowMs/1000`
  // （真实游戏里是页面加载后的数万毫秒），`age` 会是巨大负数 ⇒ `alive = 0` ⇒ 烟池零像素。
  // fixture 的 `T0 = 1000` 只偏 1 秒，故 Tier 4 像素测不出这个缺陷 —— 本条用大 T0 钉住。
  const { r } = makeRenderer();
  const T0 = 987_654;   // 模拟真实游戏里「页面加载后很久才引爆」
  r.detonate([0, 0, 0], T0);
  const time = r._smokeAttrs[NUKE_SMOKE_ATTR.time];
  for (let i = 0; i < 16; i++) {
    const spawn = time.getX(i);
    // 帽粒出生延迟 ∈ [0, 0.35s] ⇒ spawnSec 必须在 [0, 0.35]，而不是 ~987
    assertTrue(spawn >= 0 && spawn <= 0.36,
      `帽粒 ${i} 出生时刻 ${spawn} 必须是相对引爆时刻的 [0, 0.35]（绝对毫秒 ⇒ 烟不可见）`);
  }
  // 柱粒同理：推进 1s 后新生的柱粒 spawnSec 必须在 ~1.0 附近
  for (let i = 1; i <= 60; i++) r.update(T0 + i * (1000 / 60), 1 / 60);
  const n = r.debugState().smokeCursor;
  let lateChecked = 0;
  for (let i = 420; i < n; i++) {
    const spawn = time.getX(i);
    assertTrue(spawn > 0 && spawn < 1.1,
      `柱粒 ${i} 出生时刻 ${spawn} 必须是相对引爆时刻的 (0, 1.1)`);
    lateChecked++;
  }
  assertTrue(lateChecked > 0, '必须真的验到了柱粒');
});

test('detonate: 上一发未结束时重启时间线，且**旧烟必须全部清掉**（单槽）', () => {
  // ☠️ **用户实玩报告的缺陷（2026-12-22）**：「第一个已经被引爆的核弹还会爆炸一次」。
  // 根因：烟粒池是跨引爆共享的环形缓冲，而 `detonate()` 把 `uTime` 归零却不清旧粒子。
  // 旧粒子的 `spawnSec` 是上一发的相对秒数（0~0.35s），新时间线 `uTime` 从 0 重新推进
  // ⇒ 旧粒子 `age` 重新变小、`alive` 重新为 1，且它们的 `origin` 仍是**上一发的世界坐标**
  // ⇒ 旧蘑菇云在旧位置**从头重播一遍**。每引爆一发就多一处重播。
  //
  // ⚠️ **本条的旧版本把缺陷钉成了期望**（原写「环形缓冲不重置游标，旧粒子仍在飞」
  //   ⇒ 断言 cursor 840）—— 那是错的：单槽渲染器不得让上一发的云在新时间线里复活。
  //   用户裁定（2026-12-22）：**新爆清除旧云**。
  const { r } = makeRenderer();
  r.detonate([0, 0, 0], 1000);
  r.update(2000, 0.016);
  const firstCursor = r.debugState().smokeCursor;
  assertTrue(firstCursor >= 420, `第一发必须已写入帽粒（实得 ${firstCursor}）`);

  r.detonate([10, 0, 10], 3000);
  assertEqual(r.debugState().explosions, 2);
  assertEqual(r.debugState().ageMs, 0, '时间线必须重启');
  assertEqual(r.uniforms.uTime.value, 0);
  assertEqual(r._center[0], 10, '时间线中心切到新爆心');
  assertEqual(r.debugState().smokeCursor, 420,
    '第二发必须从游标 0 重写（旧粒子已清）—— 实得 ' + r.debugState().smokeCursor);

  // ☠️ **真正的判据：旧粒子不得在新时间线里被判为存活**。
  // 直接复刻 shader 的 alive（material.js：`step(0, age) * step(k, 0.999)`），
  // 而不是只看 cursor —— cursor 归零但旧槽位没置死的话，缺陷照样存在。
  const time = r._smokeAttrs[NUKE_SMOKE_ATTR.time];
  const origin = r._smokeAttrs[NUKE_SMOKE_ATTR.origin];
  const cap = NUKE_FX.smoke.capacity;
  const aliveAt = (uTime) => {
    let n = 0;
    let oldPosAlive = 0;
    for (let i = 0; i < cap; i++) {
      const age = uTime - time.getX(i);
      const life = Math.max(time.getY(i), 1e-3);
      const k = Math.min(1, Math.max(0, age / life));
      if (age >= 0 && k <= 0.999) {
        n++;
        // 旧爆心在 x=0，新爆心在 x=10 ⇒ 存活粒的 x 不得靠近 0
        if (Math.abs(origin.getX(i) - 0) < 2) oldPosAlive++;
      }
    }
    return { n, oldPosAlive };
  };
  for (const t of [0, 0.5, 1, 2]) {
    const { oldPosAlive } = aliveAt(t);
    assertEqual(oldPosAlive, 0,
      `新时间线 uTime=${t}s 时，旧爆心（x≈0）不得有存活粒 —— 实得 ${oldPosAlive} 粒（旧蘑菇云重播）`);
  }
});

test('reset: 清空时间线并把烟池全部置死', () => {
  const { r } = makeRenderer();
  r.detonate([0, 0, 0], 1000);
  r.reset();
  assertEqual(r.visible, false);
  assertEqual(r.debugState().active, false);
  assertEqual(r.debugState().smokeCursor, 0);
  const t = r._smokeAttrs[NUKE_SMOKE_ATTR.time];
  for (let i = 0; i < 16; i++) assertEqual(t.getX(i), -1e3, 'reset 后全部置死');
});

test('dispose: 从 scene 移除全部 mesh 并清空 meshes 数组', () => {
  const { r, removed } = makeRenderer();
  r.dispose();
  assertEqual(removed.length, 4, '4 个 mesh 都要从 scene 移除');
  assertEqual(r.meshes.length, 0);
  assertEqual(r.debugState().active, false);
});

test('detonate: 非法入参不得抛错也不得改状态', () => {
  const { r } = makeRenderer();
  r.detonate([0, 0], 1000);            // 长度不对
  r.detonate([0, NaN, 0], 1000);       // 非有限数
  r.detonate([0, 0, 0], NaN);          // 时间戳非法
  assertEqual(r.debugState().active, false);
  assertEqual(r.visible, false);
});

test('材质不带 map（零新增贴图 / 无 CanvasTexture）', () => {
  const { r } = makeRenderer();
  for (const m of r.meshes) {
    const mat = m.material;
    assertEqual(mat.map ?? null, null, `${m.name} 材质不得带 map（全部 TSL 程序化）`);
    assertEqual(mat.transparent, true, `${m.name} 必须 transparent`);
    assertEqual(mat.depthWrite, false, `${m.name} 不得写深度`);
    assertEqual(mat.depthTest, true, `${m.name} 必须 depthTest`);
  }
});
