// src/render/warmup.js — 启动期渲染预热：把空闲池 / 武器模型的 GPU 管线先编译好
//
// ## 为什么需要（2026-12-24 用户报告）
//
// 游戏进行中第一次核爆 / 第一次切枪 / 第一次造矿车或炮塔都会卡一下，第二次就好（x86 上更明显）。
// 根因：three 的 WebGPU 后端在**首次真实渲染某条 (材质, 几何, 渲染上下文) 组合**时走同步
// `device.createRenderPipeline()`（`vendor/three/three.webgpu.js`），WGSL 编译耗时就是那一下。
// 而本仓所有空闲特效池 / 实体池按 draw-call 铁律约定 `visible=false` —— 隐藏对象不进 render
// list ⇒ 直到第一次被使用才编译管线。
//
// ## 做法（两步，缺一不可）
//
//   ① `compileAsync(scene, camera)`：three 内部用 `createRenderPipelineAsync` 并逐对象
//      `await yieldToMain()`，不阻塞主线程；但 `visible=false` 的对象会被跳过 ⇒ 先临时解除隐藏
//      （同时关 `frustumCulled`，否则世界坐标特效被视锥剔除也编不到）。
//   ② 一次真实 `render(scene, camera)`：**必须** —— 透明双面材质的真实渲染是两趟 pass
//      （BackSide + FrontSide，各建一条管线），而 `compileAsync` 预排队时材质已复位为
//      DoubleSide ⇒ 两趟任务都按 DoubleSide 编，缓存键对不上。实测只做 ① 时逐对象揭示仍有
//      14 个透明双面池各新建 1~2 条管线；补一次 render 后增长归零（实测 0 / 切枪 8 次 0 / 核爆 0）。
//
// ## 副作用边界
//
//   · 编译期关掉 `sunLight.shadow.needsUpdate` —— ShadowNode.updateBefore 会触发完整 VSM 阴影
//     pass（2560² 全屏模糊），不需要在预热里跑（首帧本来就会跑）。
//   · 预热时帧循环**尚未启动**（`start()` 尾部、`setAnimationLoop` 在 `_initWeatherAndHud` 之后
//     才注册 —— 注意 `worldReady` 置位与 setAnimationLoop 同段，预热必须在注册之前）
//     ⇒ 不会出现 rAF 插进来把隐藏标志提前恢复的竞态（探针 15 实测过：循环在跑时
//     compileAsync 期间的 rAF 会先恢复/渲染，导致补 render 变成无操作）。
//   · 预热那一帧画到画布上，但 loading 遮罩（z-index 95、不透明背景）盖着，玩家看不见。
//   · 失败不阻断启动：整段 try/catch，只 console.warn。
//
// **主线程专用**：构造 Mesh/NodeMaterial 必然依赖 three。归属 `render/`。
import { WEAPON_ASSET_URLS } from './weapon-model-loader.js';
import { WEAPON_IDS } from '../player/weapons/weapon-catalog.js';

/**
 * 要预加载模板的武器 id（GLB 三把 + Blockbench 剑）。
 * 镐子 / 战锤走独立的 `PickaxeView` / `MaceView`（装配层 await 各自 load），不在本表。
 */
export const WARMUP_WEAPON_IDS = Object.freeze([...Object.keys(WEAPON_ASSET_URLS), WEAPON_IDS.SWORD]);

/**
 * 预加载全部武器模型模板（`WeaponModelLoader.load()` 内部缓存，后续真实切枪命中缓存）。
 * 失败只 warn（返回该 id 的 null 占位），不阻断其余模型与启动。
 *
 * @param {{load: (id: string) => Promise<object>}} loader
 * @returns {Promise<object[]>} 归一化后的模板 clone（共享底层 geometry/material）
 */
export async function loadWarmupWeaponTemplates(loader) {
  const results = await Promise.all(WARMUP_WEAPON_IDS.map((id) =>
    loader.load(id).catch((err) => {
      console.warn(`[warmup] 武器模型预加载失败（${id}），首次装备时再试：`, err);
      return null;
    })));
  return results.filter((node) => node !== null);
}

/**
 * 把当前场景（含隐藏池）的渲染管线预热进 three 的缓存。
 *
 * @param {{
 *   renderer: import('three').WebGPURenderer,
 *   scene: import('three').Scene,
 *   camera: import('three').Camera,
 *   sunLight?: import('three').DirectionalLight | null,
 *   extraNodes?: import('three').Object3D[],
 * }} deps `extraNodes` = 暂未挂在场景里的渲染节点（武器模板 clone、未挂载的 carbine root），
 *   预热期间临时挂到 `camera` 下、结束后摘掉。
 * @returns {Promise<{ms: number, hidden: number, culled: number, extraNodes: number, error: string|null}>}
 */
export async function warmRenderPipelines({ renderer, scene, camera, sunLight = null, extraNodes = [] }) {
  const t0 = performance.now();
  const attached = [];
  for (const node of extraNodes) {
    if (!node || node.parent !== null) continue;
    camera.add(node);
    attached.push(node);
  }

  const restoreVisible = [];
  const restoreCull = [];
  scene.traverse((obj) => {
    if (obj.visible === false) {
      restoreVisible.push(obj);
      obj.visible = true;
    }
    // 只对可渲染对象关剔除：Group/Camera/Light 的 frustumCulled 无关且不该动
    if (obj.isMesh || obj.isSprite || obj.isLine || obj.isPoints) {
      if (obj.frustumCulled === true) {
        restoreCull.push(obj);
        obj.frustumCulled = false;
      }
    }
  });

  const shadow = sunLight?.shadow;
  const shadowNeedsUpdate = shadow ? shadow.needsUpdate : undefined;
  if (shadow) shadow.needsUpdate = false;

  let error = null;
  try {
    scene.updateMatrixWorld(true);
    try {
      await renderer.compileAsync(scene, camera);
    } catch (err) {
      error = String(err && err.stack || err);
      console.warn('[warmup] compileAsync 失败（继续用同步渲染补齐）：', err);
    }
    // 补一次真实渲染：透明双面材质的两趟 pass（BackSide/FrontSide）在 compileAsync 里编不到
    // （详见文件头）。这一帧的同步耗时实测在 Metal 上 ~4ms（compileAsync 之后只剩几十条）。
    try {
      renderer.render(scene, camera);
    } catch (err) {
      error = error || String(err && err.stack || err);
      console.warn('[warmup] 预热渲染失败（不影响启动）：', err);
    }
  } finally {
    if (shadow) shadow.needsUpdate = shadowNeedsUpdate;
    for (const obj of restoreCull) obj.frustumCulled = true;
    for (const obj of restoreVisible) obj.visible = false;
    for (const node of attached) camera.remove(node);
  }

  return {
    ms: Math.round(performance.now() - t0),
    hidden: restoreVisible.length,
    culled: restoreCull.length,
    extraNodes: attached.length,
    error,
  };
}

/**
 * 完整启动期预热编排（装配层调用点：`_initWeatherAndHud` 尾部、`worldReady` 之前）。
 *
 *   ① 等已在飞的异步资源（镐/锤视图模型、手臂皮肤）与武器模型模板加载；
 *   ② 把未挂载的渲染节点（武器模板 clone、未挂载的 carbine root）临时挂到 camera；
 *   ③ 调 `warmRenderPipelines`（临时解除隐藏 + compileAsync + 一次真实 render + 原样恢复）。
 *
 * `?warm=0`（`game._warmOption === false`）直接跳过，返回 `{ skipped: true }`。
 * 失败不阻断启动：整段 catch。
 *
 * @param {import('../core/game.js').Game} game
 * @returns {Promise<{skipped?: boolean} & Record<string, any>>}
 */
export async function warmupGameRenderPipelines(game) {
  if (game._warmOption === false) {
    const out = { skipped: true };
    game._warmupStats = out;
    return out;
  }
  // 预热是纯 CPU/GPU 工作，不产生网络/列进展 ⇒ 重置一下 watchdog 的零进展计时，
  // 避免超慢机器上预热期间弹出「网络似乎已断开」的误导面板。
  game._watchdog?.notifyProgress?.();
  game.warmupInProgress = true;
  const t0 = performance.now();
  try {
    const inFlight = [
      game._pickaxeLoadPromise,
      game._maceLoadPromise,
      game._playerSkinPromise,
    ].filter(Boolean);
    const [templates] = await Promise.all([
      loadWarmupWeaponTemplates(game.weaponModelLoader),
      ...inFlight.map((p) => Promise.resolve(p).catch(() => {})),
    ]);
    const loadMs = Math.round(performance.now() - t0);

    // 未挂在场景里的渲染节点：武器模板（PBR 材质吃场景双灯，必须入场景）与未挂载的 KV-9 视图
    const extraNodes = [...templates];
    if (game.carbineView && !game.carbineView.mounted && game.carbineView.root) {
      extraNodes.push(game.carbineView.root);
    }

    const stats = await warmRenderPipelines({
      renderer: game.renderer,
      scene: game.scene,
      camera: game.camera,
      sunLight: game.sunLight,
      extraNodes,
    });
    const out = { ...stats, templates: templates.length, loadMs, totalMs: Math.round(performance.now() - t0) };
    game._warmupStats = out;
    return out;
  } catch (err) {
    const out = { error: String(err && err.stack || err), totalMs: Math.round(performance.now() - t0) };
    game._warmupStats = out;
    console.warn('[warmup] 启动期预热异常（不影响启动）：', err);
    return out;
  } finally {
    game.warmupInProgress = false;
  }
}
