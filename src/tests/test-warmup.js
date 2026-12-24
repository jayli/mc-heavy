// src/tests/test-warmup.js — 启动期渲染预热（v3.107，Node 可跑）
//
// 判据落在**恢复不变式**与**编排行为**上（GPU 真编译由 tests/warmup.spec.mjs 钉）：
//   ① 武器模板清单 = 三把 GLB + 剑（从 WEAPON_ASSET_URLS / WEAPON_IDS 派生，不写第二份）；
//   ② `loadWarmupWeaponTemplates` 逐个 load，单个失败只丢该条、不整体 reject；
//   ③ `warmRenderPipelines` 无论 compileAsync / render 成功或抛错，都**原样恢复**
//      可见性 / frustumCulled / 临时挂载节点 / shadow.needsUpdate；
//   ④ `?warm=0`（`_warmOption === false`）跳过且写 `_warmupStats = { skipped: true }`。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import * as THREE from 'three';
import {
  WARMUP_WEAPON_IDS, loadWarmupWeaponTemplates, warmRenderPipelines, warmupGameRenderPipelines,
} from '../render/warmup.js';
import { WEAPON_ASSET_URLS } from '../render/weapon-model-loader.js';
import { WEAPON_IDS } from '../player/weapons/weapon-catalog.js';

/** 最小假渲染器：只记录调用次数，可选注入抛错 */
function makeFakeRenderer({ throwOnCompile = false, throwOnRender = false } = {}) {
  const r = {
    compileCalls: 0,
    renderCalls: 0,
    async compileAsync() {
      r.compileCalls++;
      if (throwOnCompile) throw new Error('compile boom');
    },
    render() {
      r.renderCalls++;
      if (throwOnRender) throw new Error('render boom');
    },
  };
  return r;
}

function makeScene() {
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera();
  const visibleMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  visibleMesh.name = 'visible';
  const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  hiddenMesh.name = 'hidden';
  hiddenMesh.visible = false;
  hiddenMesh.frustumCulled = true;
  const hiddenGroup = new THREE.Group();
  hiddenGroup.visible = false;
  const nested = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  nested.name = 'nested';
  nested.visible = false;
  nested.frustumCulled = true;
  hiddenGroup.add(nested);
  scene.add(visibleMesh, hiddenMesh, hiddenGroup);
  return { scene, cam, visibleMesh, hiddenMesh, nested };
}

test('warmup: 武器模板清单 = WEAPON_ASSET_URLS 全部 id + SWORD（派生，无第二份字面量）', () => {
  const expected = [...Object.keys(WEAPON_ASSET_URLS), WEAPON_IDS.SWORD];
  assertEqual(WARMUP_WEAPON_IDS.length, expected.length, '模板数量须等于 GLB 数 + 剑');
  for (const id of expected) {
    assertTrue(WARMUP_WEAPON_IDS.includes(id), `模板清单须含 ${id}`);
  }
  assertTrue(WARMUP_WEAPON_IDS.includes('pistol') && WARMUP_WEAPON_IDS.includes('sword'),
    '至少含 pistol 与 sword（防止清单被清空成恒真）');
});

test('warmup: loadWarmupWeaponTemplates 逐个 load，单个失败只丢该条不整体 reject', async () => {
  const loaded = [];
  const loader = {
    async load(id) {
      loaded.push(id);
      if (id === 'mag7') throw new Error('missing');
      return { id, isObject3D: true };
    },
  };
  const out = await loadWarmupWeaponTemplates(loader);
  assertEqual(loaded.length, WARMUP_WEAPON_IDS.length, '每个 id 都要尝试加载一次');
  assertEqual(out.length, WARMUP_WEAPON_IDS.length - 1, '失败的那条被过滤，其余保留');
  assertTrue(out.every((n) => n.id !== 'mag7'), '失败项不得出现在结果里');
});

test('warmRenderPipelines: 临时解除隐藏 + 关剔除 + 挂 extraNodes，完成后全部恢复', async () => {
  const { scene, cam, visibleMesh, hiddenMesh, nested } = makeScene();
  const renderer = makeFakeRenderer();
  const sunLight = { shadow: { needsUpdate: true } };
  const extra = new THREE.Group();
  const stats = await warmRenderPipelines({ renderer, scene, camera: cam, sunLight, extraNodes: [extra] });

  assertEqual(renderer.compileCalls, 1, 'compileAsync 须调用一次');
  assertEqual(renderer.renderCalls, 1, '必须补一次真实 render（透明双面两趟）');
  assertEqual(stats.hidden, 3, '隐藏对象 = hiddenMesh + hiddenGroup + nested');
  assertEqual(stats.extraNodes, 1, 'extraNodes 须临时挂载');
  assertEqual(stats.error, null, '正常路径不得报错');

  // 恢复不变式（全部回到构造初值）
  assertEqual(visibleMesh.visible, true, '原本可见的仍可见');
  assertEqual(hiddenMesh.visible, false, 'hiddenMesh 必须恢复隐藏');
  assertEqual(hiddenMesh.frustumCulled, true, 'hiddenMesh 的 frustumCulled 必须恢复');
  assertEqual(nested.visible, false, '嵌套隐藏对象必须恢复隐藏');
  assertEqual(nested.frustumCulled, true, '嵌套的 frustumCulled 必须恢复');
  assertEqual(extra.parent, null, 'extraNodes 必须从 camera 摘掉');
  assertEqual(sunLight.shadow.needsUpdate, true, 'shadow.needsUpdate 必须恢复');
});

test('warmRenderPipelines: compileAsync 抛错也要恢复原状并继续补 render', async () => {
  const { scene, cam, hiddenMesh } = makeScene();
  const renderer = makeFakeRenderer({ throwOnCompile: true });
  const sunLight = { shadow: { needsUpdate: false } };
  const stats = await warmRenderPipelines({ renderer, scene, camera: cam, sunLight });
  assertTrue(typeof stats.error === 'string' && stats.error.includes('compile boom'), '错误须被捕获记入 stats');
  assertEqual(renderer.renderCalls, 1, 'compileAsync 失败后仍要补一次 render（同步路径也能编）');
  assertEqual(hiddenMesh.visible, false, '异常路径也必须恢复可见性');
  assertEqual(hiddenMesh.frustumCulled, true, '异常路径也必须恢复剔除标志');
});

test('warmupGameRenderPipelines: ?warm=0 跳过且写 _warmupStats（不阻断启动）', async () => {
  const game = {
    _warmOption: false,
    _warmupStats: null,
    _watchdog: { notifyProgress() { throw new Error('跳过路径不该碰 watchdog'); } },
  };
  const out = await warmupGameRenderPipelines(game);
  assertEqual(out.skipped, true, '关闭时返回 skipped');
  assertEqual(game._warmupStats.skipped, true, '统计字段必须同步为 skipped（测试/诊断读它）');
});

test('warmupGameRenderPipelines: 正常路径预加载模板 + 把 carbine root 纳入 extraNodes', async () => {
  const { scene, cam } = makeScene();
  const renderer = makeFakeRenderer();
  const carbineRoot = new THREE.Group();
  const game = {
    _warmOption: true,
    _warmupStats: null,
    _watchdog: { notified: 0, notifyProgress() { this.notified++; } },
    renderer,
    scene,
    camera: cam,
    sunLight: { shadow: { needsUpdate: true } },
    weaponModelLoader: { async load(id) { const g = new THREE.Group(); g.name = `tpl:${id}`; return g; } },
    carbineView: { mounted: false, root: carbineRoot },
    _pickaxeLoadPromise: Promise.resolve(),
    _maceLoadPromise: Promise.resolve(),
    _playerSkinPromise: Promise.resolve(),
  };
  const out = await warmupGameRenderPipelines(game);
  assertEqual(game._watchdog.notified, 1, '预热前要 notifyProgress（避免超慢机器误报零进展）');
  assertEqual(out.templates, WARMUP_WEAPON_IDS.length, '模板预加载数量');
  assertEqual(out.extraNodes, WARMUP_WEAPON_IDS.length + 1, '武器模板 + 未挂载的 carbine root');
  assertEqual(carbineRoot.parent, null, 'carbine root 预热后必须摘掉');
  assertEqual(renderer.compileCalls, 1);
  assertEqual(renderer.renderCalls, 1);
  assertEqual(game._warmupStats, out, '统计写回 game._warmupStats');
});
