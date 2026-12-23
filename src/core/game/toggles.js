// src/core/game/toggles.js — toggles 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, togglesMethods)。

import { normPixelRatioMode } from '../../render/pixel-ratio.js';

export const togglesMethods = {
  /**
 * 切换渲染分辨率档位（v2.27 设置面板「分辨率」行：清晰 / 性能）。
 *
 * ## 为什么这个开关**不重载页面**（与视距/画质刻意不同）
 *
 * `applyViewDistance` 与 `setBlurQuality` 都必须 `location.assign` 重载：前者要重建
 * `BatchedMesh`（maxInstances 构造期固定）、后者要重建 mip 链（在纹理创建期决定）。
 * 而像素比只是 drawing buffer 的物理尺寸 —— `renderer.setPixelRatio()` 会自己
 * `setSize(w, h, false)` 重建 canvas 后备缓冲（`three.webgpu.js:59017`）。
 * 重载反而是错的：它会把世界、实体、编辑、雨幕全部重建一遍（数秒）。
 *
 * ## 雨滴联动（对齐 mc-lite `refreshRainQualityIfNeeded()`）
 *
 * mc-lite 切分辨率时重建雨效，按档位选雨滴数（性能档 120 / 清晰档 267）。
 * ⚠️ **档位判据用 `mode` 而不是算出来的像素比**：本仓性能档在 Retina 屏（dpr=2）上
 * 像素比是 1.0，拿绝对像素比查表（mc-lite 的 `scale ≤ 0.4` 那种）会落回满雨滴档 →
 * 静默不联动。雨滴数是 `BufferGeometry` 的顶点数，构造期固定，故只能 dispose 重建。
 *
 * @param {'sharp'|'performance'} mode
 * @returns {'sharp'|'performance'} 实际生效的档位（非法值回落默认档）
 */
  setPixelRatioMode(mode) {
  const m = normPixelRatioMode(mode);
  this._applyPixelRatio(m);
  this._rebuildRain(m);
  this._rebuildAmbientFx(m);
  return m;
  },

  /**
 * 环境特效开关（面板与 `?ambient=0` 共用此入口，v3.26）。
 *
 * 生效值 = **玩家意图 AND 代码级隔离开关**（写成 OR 会让 `?ambient=0` 的 spec 隔离失效）。
 * @param {boolean} enabled @returns {boolean} 实际生效值
 */
  setAmbientFxEnabled(enabled) {
  this._ambientWanted = !!enabled;
  const eff = this._ambientWanted && this._ambientOption;
  this.leafFx?.setEnabled(eff);
  this.fireflyFx?.setEnabled(eff);
  return eff;
  },

  /** 切换视觉风格（'morning'/'noon'/'night'，null 恢复日夜循环；M2-6，M3 设置面板接入） */
  setVisualStyle(key) { this.dayNight.setStyle(key); },

  /**
 * v3.51：「光影微调」Tab 的四个薄封装（面板不得直连 dayNight，与 setVisualStyle 同口径）。
 *
 * 业务逻辑全在 `DayNight`（override 分桶 / 钳制 / 自动档冻结）—— 这里只转发。
 * @param {string} key LIGHT_TUNING_PARAMS 里的 key
 * @param {unknown} value
 * @returns {number|null} 实际生效值；非法输入 → null（面板据此把滑块回写）
 */
  setLightTuning(key, value) { return this.dayNight.setTuning(key, value); },

  /** v3.51：当前风格的全部调参清空，回风格表缺省（自动档同时解冻日夜推进）。 */
  resetLightTuning() { this.dayNight.resetTuning(); },

  /**
 * 阴影总开关（代码级开关，DR-7：**不进设置面板**，默认开）。
 * 两个入口：① 构造选项 `shadows`（`?shadows=0` URL 参数，main.js 解析后传入）② 本方法。
 * 消费方是 E2E / 视觉测试的隔离（关阴影消掉 drawCalls 尖峰，量 drawCalls 的 spec 须先关）。
 * 三步缺一不可：① castShadow 门控投射；② uShadowStrength 置 0 —— 只改 castShadow 时
 * shadow() 节点仍在 node graph 里（VSM 下 receiveShadow 对象也进阴影 pass），材质侧须
 * 同步归零；③ needsUpdate 强制下一次阴影 pass 重渲（否则 map 里仍是旧影）。
 * ⚠️ 同时设 `dayNight.shadowEnabled` 标志：DayNight._apply 每次日夜推进都写
 * uShadowStrength，不遵守标志的话「关闭」会在正常日夜循环的下一帧被覆写回 skyDim
 * —— 静默失效（override 风格的测试路径 update() early-return，测不出来）。
 */
  setShadowsEnabled(enabled) {
  this.dayNight.shadowEnabled = enabled;
  this.sunLight.castShadow = enabled;
  this.renderWorld.materials.dayNight.uShadowStrength.value = enabled ? this.dayNight.params.skyDim : 0;
  if (enabled) this.sunLight.shadow.needsUpdate = true;
  },

  /**
 * 雾色模式开关（v1.59：雾色融入天空 vs 固定 0x87ceeb）。
 *
 * 消费方 = 设置面板「雾色」行（默认**开**）与 `?fog=0|1` URL 入口。
 * 开关走材质 uniform 的 `mix()` 插值（不是代码分支）→ 关闭时 **逐位** 回到 v1.58 行为。
 *
 * ⚠️ **开启条件是 `this.sky` 存在**：`setupFog()` 只在传入 sky 时构建天空采样节点。
 * 天空盒未启用（`?skybox=0`）、加载失败、或启动时「雾色」已开但 sky 为 null —— 三者都
 * 无法采样（没有立方图），此时 `uFogColorMix` 恒为 0，不得谎报开启状态。
 * 返回实际生效值（调用方 UI 可能据此提示，与 `setTntBlockDamage` 同口径）。
 *
 * @param {boolean} enabled
 * @returns {boolean} 实际生效值
 */
  setFogColorEnabled(enabled) {
  const u = this.fog?.uFogColorMix;
  if (!u) return false;
  // 没有天空盒就没有天空色可融入 —— 静默保持关闭（不写 1，否则采样未绑定立方图 → 全黑雾）
  const effective = !!enabled && this.sky !== null;
  u.value = effective ? 1 : 0;
  return effective;
  },

  /**
 * v1.63：背景音乐开关（设置面板「背景音乐」行与 `?bgm=0|1` 的落点）。
 *
 * ⚠️ **开关与「真的在出声」是两件事**：开启后还需 buffer 解码完（`preload()` 异步，4MB）
 * 且 AudioContext 已被用户手势恢复（`Player` 的 canvas 点击 → `unlock()`）。两者任意一个
 * 未到，音乐只是「待播」—— 消费者不得把 `musicEnabled === true` 当成「已经响了」。
 * 无法出声时本方法**不抛错也不谎报**：返回实际播放状态（与 `setFogColorEnabled` 同口径）。
 *
 * @param {boolean} enabled @returns {boolean} 当前是否真的在播
 */
  setMusicEnabled(enabled) {
  return this.audioManager?.setMusicEnabled(enabled) ?? false;
  },

  /**
 * 切换视距（M3-4 设置面板）：持久化后带参重载。
 * BatchedMesh 的 maxInstances 在 RenderWorld 构造期固定，运行时无法扩容，
 * 且雾距/相机 far/加载半径全部依赖 viewDistance——重载是最简单且无副作用的路径。
 * @param {number} vd
 */
  applyViewDistance(vd) {
  const url = new URL(location.href);
  url.searchParams.set('vd', String(vd));
  location.assign(url.toString());
  },

  /**
 * 切换画质 blur 档（M3-4 设置面板，§4.4.1）：持久化后带参重载。
 * WebGPU 纹理的 mip level 数在创建期由 generateMipmaps 决定（vendor
 * three.webgpu.js needsMipmaps → options.levels），运行时翻 generateMipmaps
 * 不会重建 mip 链，故走重载（与视距同口径）。
 * @param {boolean} on
 */
  setBlurQuality(on) {
  const url = new URL(location.href);
  if (on) url.searchParams.set('blur', '1');
  else url.searchParams.delete('blur');
  location.assign(url.toString());
  },

  /** 选择武器（arm/pistol/mag7/minigun）。@returns {Promise<string>} 当前选中 id */
  selectWeapon(id) { return this.player.selectWeapon(id); },

  /** 开一枪（走与键鼠相同路径，仍遵守冷却）。@returns {object[]} 效果事件 */
  fireWeaponOnce() { return this.player.fireWeaponOnce(); },

  /** 设置普通枪是否破坏方块（默认 false；MAG7 不受限）。@returns {boolean} */
  setGunBlockDamage(enabled) { return this.player.setGunBlockDamage(enabled); },

  /** 设置 TNT 是否破坏地形（默认 false）。@returns {boolean} */
  setTntBlockDamage(enabled) {
  this.canTntDestroyBlocks = !!enabled;
  return this.canTntDestroyBlocks;
  },

  /**
 * Pad 触屏操控层的显示/隐藏（2026-12-04）—— **唯一生效入口**。
 * 面板「Pad 操作」两按钮与启动应用都调它（与 setTntBlockDamage 同口径）。
 * @param {boolean} enabled @returns {boolean}
 */
  setPadControlsEnabled(enabled) {
  this.padControls?.setEnabled(enabled);
  return this.padControls?.enabled ?? false;
  },

  // ---- M6 调试键（X 键生成丧尸，对齐 mc-lite `Game.js:155-202`）----

  /**
 * 在玩家附近生成一只丧尸（X 键）。**调试入口，不是玩法** —— mc-lite 的 X 键同样是
 * `[Debug]` 用途（随机角度 + 随机距离 + console.log），M6 规格 §1 明确「无昼夜自然刷怪」，
 * 正式的生成入口是 M7 巢穴（经 `ZombieService.spawn()`）。
 *
 * **两处有意偏离 mc-lite**（都是 M6 验收时实测到的坑，详见验收报告 §4）：
 * ① 向下扫判据用 `isSolid`，不是 mc-lite 的「非空气」（`getBlock !== null && !== 'air'`）。
 *    理由：本判据必须与 `ZombieService.spawn` 的「脚下 solid」门控同源（红线 1）。
 *    ⚠️ v1.96 起 cloud 也是 `solid:true` → 云顶现在也满足本判据（扫描从玩家高度向下，
 *    实测出生点 City 中心雨幕半径内 0 个云列 → 地面附近的落点不受影响）。
 * ② 扫描深度 64 格，不是 mc-lite 的 10 格。理由：`findSpawnY`（`gen/terrain.js:98`）从世界顶
 *    向下扫第一个非空气方块，会把空中结构当出生点 → 随机 seed 下玩家可能在云面上（实测
 *    y≈56），与真实地面（y≈17~26）落差约 40 格，10 格扫不到。
 *
 * 另：mc-lite 只试一次落点，失败就静默无输出。这里最多试 8 次不同随机落点，并把结果
 * 返回给调用方（便于测试断言，不靠 console.log）。
 *
 * 随机数用 `Math.random()`（不是 seededRandom）：X 键是玩家手动触发的**调试动作**，
 * 时机本身不可复现，且丧尸是临时实体不入存档 —— 不属红线 2 的「seed 确定性世界生成」范畴
 * （对比 v1.37：`generateCodeHouse` 是生成期代码，必须用 seededRandom）。
 *
 * @returns {{spawned: string|null, position: number[]|null, attempts: number, count: number}}
 */
  /**
 * 受控创造模式选择入口（M7 规格 §2）：转发给 Player，供 Playwright 编程驱动。
 * 不改 Hotbar/背包/HUD —— 只置 Player 的标志位。
 * @param {string} id @returns {boolean}
 */
  selectPlaceable(id) {
  return this.player.selectPlaceable(id);
  },
};
