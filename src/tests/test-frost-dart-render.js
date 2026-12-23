// src/tests/test-frost-dart-render.js — 飞冰渲染器的常量与契约（2026-12-23）
//
// 覆盖「单测能测到」的部分：常量派生、单槽关系式、空闲全隐藏、dispose 清空、
// 飞行 → 到达 → 回调只一次 → 结束后全隐藏、尖刺冠按法线定向。
// **像素级判据在 `tests/frost-dart.spec.mjs`（Tier 4）** —— TSL 在 GPU 求值，
// 材质构造成功不代表画面上有东西（v3.14 的 `vec3(Color)` 纯黑零报错实测）。
//
// ⚠️ 用真实 `THREE.Scene`（只查对象图，不需要 renderer），注入假星芒贴图免 canvas。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { WEAPONS, WEAPON_IDS } from '../player/weapons/weapon-catalog.js';
import { FROST_DART_FX } from '../render/frost-dart-config.js';
import { FrostDartRenderer } from '../render/frost-dart-renderer.js';
import {
  buildDartCrystalGeometry, buildTrailRibbonGeometry, buildSpireCrownGeometry,
  buildIceShardGeometry, buildDustGeometry, buildGroundSealGeometry,
} from '../render/frost-dart-geometry.js';
import { frostDartGroundY } from '../player/weapons/frost-dart.js';

const CFG = () => WEAPONS[WEAPON_IDS.MACE].frostDart;

function assertClose(actual, expected, eps, msg) {
  assertTrue(Math.abs(actual - expected) <= eps,
    `${msg ?? 'assertClose'}: expected ${expected} ±${eps}, got ${actual}`);
}

function fakeTexture() {
  return new THREE.DataTexture(new Uint8Array(4), 1, 1);
}

function makeRenderer(onImpact = null) {
  return new FrostDartRenderer({
    scene: new THREE.Scene(), flashTexture: fakeTexture(), onImpact,
  });
}

// ==================== 常量派生（three-free）====================

test('frost fx: 玩法量派生自 catalog（红线 1，不写第二份）', () => {
  const c = CFG();
  assertEqual(FROST_DART_FX.range, c.range);
  assertEqual(FROST_DART_FX.speed, c.speed);
  assertEqual(FROST_DART_FX.burstLifeSeconds, c.burstLifeSeconds);
});

test('frost fx: 单槽前提 —— 飞行 + 冰爆 < 冷却（与 catalog 同式）', () => {
  const c = CFG();
  const visual = c.range / c.speed + FROST_DART_FX.burstLifeSeconds;
  assertTrue(visual < c.cooldown,
    `视觉 ${visual.toFixed(3)} 必须 < 冷却 ${c.cooldown}，否则两发飞冰重叠`);
});

test('frost fx: 配色是冷青蓝（b > r），与 Cinder 暖橙相反', () => {
  for (const key of ['colorCore', 'colorPrimary', 'colorMid', 'colorDeep']) {
    const c = new THREE.Color(FROST_DART_FX[key]);
    if (key === 'colorCore') continue; // 白热核近白，不强求 b>r
    assertTrue(c.b > c.r, `${key} 必须是冷色（r=${c.r} b=${c.b}）`);
  }
});

// ==================== 几何 ====================

test('frost geometry: 冰晶本体含 主枪 + 伴随 + 尾翼 三类（aMode 取值 0/1/2）', () => {
  const g = buildDartCrystalGeometry();
  const modes = new Set(Array.from(g.getAttribute('aMode').array));
  assertEqual(modes.size, 3, '必须有 mode 0/1/2 三层');
  assertTrue([...modes].every((m) => m === 0 || m === 1 || m === 2), 'aMode 只能是 0/1/2');
  assertTrue(g.getAttribute('position').count > 100, '顶点数应成规模');
  assertTrue(!!(g.getAttribute('aAxial') && g.getAttribute('aRidge') && g.getAttribute('aPart')),
    '三个标量属性必须存在');
});

test('frost geometry: 拖尾 ribbon 是 10 条（5 组 × 2 正交）参数化几何', () => {
  const g = buildTrailRibbonGeometry(8);
  // 每条 = (segs+1)*2 顶点
  const ids = new Set(Array.from(g.getAttribute('aMeta').array).filter((_, i) => i % 4 === 0));
  assertEqual(ids.size, 5, '5 组参数');
  const perGroup = 2 * 2 * 9; // orth 2 × sides2 × (segs+1=9)
  assertEqual(g.getAttribute('position').count, 5 * perGroup);
  const orths = new Set(Array.from(g.getAttribute('aMeta').array).filter((_, i) => i % 4 === 1));
  assertEqual(orths.size, 2, '每组 2 个正交条带');
});

test('frost geometry: 尖刺冠有 18 根、aMeta 带 delay 且根在原点附近', () => {
  const g = buildSpireCrownGeometry(18);
  const meta = g.getAttribute('aMeta');
  assertTrue(!!(meta && meta.itemSize === 4), 'aMeta 必须是 vec4');
  const lens = new Set(Array.from(meta.array).filter((_, i) => i % 4 === 0));
  assertTrue(lens.size >= 10, `应有多种尖刺长度，实测 ${lens.size}`);
  const delays = new Set(Array.from(meta.array).filter((_, i) => i % 4 === 1));
  assertTrue(delays.size >= 3, `delay 应有多种取值，实测 ${delays.size}`);
  let minY = Infinity;
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i));
  assertTrue(minY >= -0.5, `根部应在原点附近（minY=${minY}）`);
});

test('frost geometry: 碎冰实例化几何（拖尾冰屑 + 命中飞溅合一 draw call）', () => {
  const g = buildIceShardGeometry(10, 20, 123);
  assertEqual(g.instanceCount, 30, '总数 = chipCount + shrapnelCount');
  const modes = Array.from(g.getAttribute('aMode').array);
  assertEqual(modes.filter((m) => m === 0).length, 10, '10 个拖尾冰屑 (mode 0)');
  assertEqual(modes.filter((m) => m === 1).length, 20, '20 个命中飞溅 (mode 1)');
  assertTrue(!!g.getAttribute('aSeed') && g.getAttribute('aSeed').itemSize === 4, 'aSeed vec4');
  assertTrue(!!g.getAttribute('aExtra') && g.getAttribute('aExtra').itemSize === 4, 'aExtra vec4');
  assertTrue(!!g.getAttribute('aFacet') && g.getAttribute('aFacet').itemSize === 2, 'aFacet vec2');
  // 属性总数 ≤ 7（WebGPU maxVertexBuffers=8；超了整池零像素）
  const attrCount = Object.keys(g.attributes).length;
  assertTrue(attrCount <= 7, `顶点属性数 ${attrCount} 必须 ≤ 7`);
  // 种子确定性（同 seed 重建 = 逐值相同）
  const g2 = buildIceShardGeometry(10, 20, 123);
  assertEqual(g.getAttribute('aSeed').array[0], g2.getAttribute('aSeed').array[0], '同 seed 必须确定性');
});

test('frost geometry: 尘埃 quad 实例化几何（210 个，aExtra.x 均匀分布 0..1）', () => {
  const g = buildDustGeometry(50, 42);
  assertEqual(g.instanceCount, 50);
  const extra = g.getAttribute('aExtra');
  assertTrue(extra.getX(0) === 0, '第一个比例 = 0');
  assertTrue(Math.abs(extra.getX(49) - 49 / 50) < 1e-6, '最后一个比例 = (n-1)/n');
  const attrCount = Object.keys(g.attributes).length;
  assertTrue(attrCount <= 7, `顶点属性数 ${attrCount} 必须 ≤ 7`);
});

test('frost geometry: 地面星盘是 12 边形圆盘，XZ 平面，uv 中心 0.5', () => {
  const g = buildGroundSealGeometry(5.5, 12);
  const pos = g.getAttribute('position');
  assertEqual(pos.count, 13, '12 边 + 中心 = 13 顶点');
  assertEqual(g.getIndex().count, 36, '12 个三角面');
  const uv = g.getAttribute('uv');
  assertTrue(Math.abs(uv.getX(0) - 0.5) < 1e-6 && Math.abs(uv.getY(0) - 0.5) < 1e-6, '中心 uv=(0.5,0.5)');
  for (let i = 1; i < pos.count; i++) {
    assertEqual(pos.getY(i), 0, '所有顶点在 y=0（贴地 XZ 平面）');
  }
  let maxR = 0;
  for (let i = 1; i < pos.count; i++) {
    maxR = Math.max(maxR, Math.hypot(pos.getX(i), pos.getZ(i)));
  }
  assertTrue(maxR > 5.5 && maxR < 5.8, `外接半径应略大于 halfExtent（实测 ${maxR}）`);
});

// ==================== 地面高度扫描 ====================

test('frost groundY: 跳过空气、水与非实心花草（只踏实心方块）', () => {
  // 2026-12-23 同源修复：花草 solid:false 不算地面（否则星盘会悬在花顶上）
  const solidTable = new Uint8Array(32);
  solidTable[1] = 1;   // 实心
  // 18 flower / 19 short_grass / 9 water 都是 solid 0
  const world = {
    registry: { idOf: (n) => (n === 'water' ? 9 : 1), solidTable },
    getBlockId(x, y, z) {
      void x; void z;
      if (y === 1) return 1;      // 实心在 y=1
      if (y === 2) return 9;      // 水层
      if (y === 3) return 19;     // 花/草层（solid 0）
      return 0;                   // 空气
    },
  };
  assertEqual(frostDartGroundY(world, [0, 5, 0]), 2, '扫过花草与水，落在 y=1 实心 ⇒ 顶面 2');
});

test('frost groundY: 扫描深度内找不到地面 ⇒ null（高空命中不画悬空星盘）', () => {
  const world = {
    registry: { idOf: () => 9 },
    getBlockId: () => 0,
  };
  assertEqual(frostDartGroundY(world, [0, 40, 0], 6), null);
});

// ==================== 渲染器契约 ====================

test('frost renderer: 空闲时七个 mesh 全隐藏，名字带 frost: 前缀', () => {
  const r = makeRenderer();
  assertEqual(r.meshes.length, 7);
  for (const m of r.meshes) {
    assertEqual(m.visible, false, `${m.name} 空闲必须隐藏（否则恒增 draw call）`);
    assertEqual(m.frustumCulled, false);
    assertTrue(m.name.startsWith('frost:'), `名字前缀：${m.name}`);
  }
  assertEqual(r.phase, 'idle');
  assertEqual(r.active, false);
  r.dispose();
});

test('frost renderer: dispose 清空 scene', () => {
  const scene = new THREE.Scene();
  const r = new FrostDartRenderer({ scene, flashTexture: fakeTexture() });
  assertEqual(scene.children.length, 7);
  r.dispose();
  assertEqual(scene.children.length, 0);
});

test('frost renderer: 飞行中冰晶沿直线推进 → 到达落点回调 onImpact 恰好一次', () => {
  const hits = [];
  const r = makeRenderer((info) => hits.push(info));
  r.fire({ origin: [0, 0, 0], target: [0, 0, -12], length: 12, impactKind: 'block', normal: [0, 1, 0], groundY: 0, seed: 3 }, 0);
  assertEqual(r.phase, 'flying');
  assertEqual(r.crystalMesh.visible, true);
  assertEqual(r.trailMesh.visible, true);
  assertEqual(r.spireMesh.visible, false);
  assertEqual(r.flashMesh.visible, false);
  assertEqual(r.shardMesh.visible, true, '碎冰粒子飞行期即显示（拖尾冰屑）');
  assertEqual(r.dustMesh.visible, true, '微光尘埃飞行期即显示');
  assertEqual(r.sealMesh.visible, false, '地面星盘只在命中后出现');

  // 飞行 0.1s：head = 6 格
  r.update(100, 0.1, null);
  assertClose(r.uniforms.uHead.value, 6, 1e-9, '0.1s 应飞 6 格');
  assertClose(r.crystalMesh.position.z, -6, 1e-6, '冰晶位置应沿直线推进');
  assertEqual(hits.length, 0, '未到落点不回调');

  // 0.25s：已到 12 格（12/60=0.2s）⇒ 进入 burst 并回调一次
  r.update(250, 0.15, null);
  assertEqual(r.phase, 'burst');
  assertEqual(hits.length, 1, '到达落点回调恰一次');
  assertEqual(hits[0].kind, 'block');
  assertEqual(r.spireMesh.visible, true);
  assertEqual(r.flashMesh.visible, true);
  assertEqual(r.crystalMesh.visible, false);
  assertEqual(r.sealMesh.visible, true, '命中后地面星盘上屏');
  assertTrue(r.sealMesh.position.y > 0, '星盘贴地并抬离地面（lift）');

  // 再推几帧仍在 burst：回调不得重复
  r.update(300, 0.05, null);
  r.update(350, 0.05, null);
  assertEqual(hits.length, 1, 'onImpact 只回调一次');
  r.dispose();
});

test('frost renderer: 命中实体时尖刺冠朝上（无方块法线），方块命中朝命中面法线', () => {
  const mk = (kind, normal) => {
    const r = makeRenderer();
    r.fire({ origin: [0, 5, 0], target: [0, 5, -10], length: 10, impactKind: kind, normal, seed: 1 }, 0);
    r.update(1000, 1, null);   // 足够时间到达
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(r.spireMesh.quaternion);
    const out = { x: up.x, y: up.y, z: up.z };
    r.dispose();
    return out;
  };
  const ent = mk('entity', null);
  assertTrue(ent.y > 0.9, `实体命中尖刺冠应朝上，实测 y=${ent.y}`);
  const wall = mk('block', [1, 0, 0]);
  assertTrue(wall.x > 0.9, `撞墙尖刺冠应朝墙法线 +X，实测 x=${wall.x}`);
  assertTrue(Math.abs(ent.y - wall.y) > 0.5, '两种朝向必须可区分');
});

test('frost renderer: 冰爆结束后七个 mesh 全隐藏、phase 回 idle', () => {
  const r = makeRenderer();
  r.fire({ origin: [0, 0, 0], target: [0, 0, -6], length: 6, impactKind: 'air', normal: null, seed: 2 }, 0);
  r.update(100, 0.1, null);
  assertEqual(r.phase, 'burst');
  r.update(1900, 1.8, null);
  assertEqual(r.phase, 'idle', '冰爆结束必须回 idle');
  for (const m of r.meshes) {
    assertEqual(m.visible, false, `${m.name} 结束后必须隐藏`);
  }
  r.dispose();
});

test('frost renderer: 无地面（高空命中）时不画地面星盘', () => {
  const r = makeRenderer();
  r.fire({ origin: [0, 30, 0], target: [0, 30, -6], length: 6, impactKind: 'air', normal: null, seed: 2 }, 0);
  r.update(100, 0.1, null);
  assertEqual(r.phase, 'burst');
  assertEqual(r.sealMesh.visible, false, '未扫到地面 ⇒ 不得画悬空星盘');
  assertEqual(r.shardMesh.visible, true, '碎冰仍出现');
  assertTrue(r.uniforms.uGroundY.value < -1e5, '无地面时地面阈值下放到极低（自然下落不反弹）');
  r.dispose();
});

test('frost renderer: fire 对非法入参静默早退（不抛错、不激活）', () => {
  const r = makeRenderer();
  r.fire(null, 0);
  r.fire({ origin: [0, 0, 0], target: [0, 0, -1], length: 0 }, 0);
  r.fire({ origin: [0, 0, 0], target: [0, 0, -1], length: 5 }, NaN);
  assertEqual(r.phase, 'idle');
  assertEqual(r.active, false);
  r.dispose();
});
