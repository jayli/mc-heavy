// src/tests/test-game-split.js — game.js 拆分的混入契约（Tier 1，Node 可跑）
//
// 拆分把 153 个方法搬到 src/core/game/*.js，用 mixinClassMethods 挂回 Game.prototype。
// 三条契约都是**静默失效**形态 —— 不报错，但行为或描述符已经变了：
//   ① 13 个混入对象的键两两不重叠：defineProperty 重名是**静默后者胜**，
//      先搬的那份体被悄悄覆盖，而「方法存在」「能调用」全部为真。
//   ② Game.prototype 上全部成员的 enumerable 必须是 false（类体方法的默认值）。
//      ☠️ 类体 getter 也是 enumerable:false —— 写成「getter 可枚举」是必红断言（实测）。
//      Object.assign 会把它们翻成 true（实测 Object.keys 0→153），故这条钉住「没退回 assign」。
//   ③ 10 个 getter 仍是原型上的**访问器**（typeof descriptor.get === 'function'），
//      且不出现在任何混入对象里 —— mixinClassMethods 会拒收 getter，这条是双保险。
//      getter 若被当普通方法搬进对象，`get uiModal()` 会在模块加载时求值 this._modals ⇒ TypeError。
//
// ⚠️ 与 test-nuke-wiring.js 同手法：直接 import Game（Node 侧有 tools/unit-node-shim.mjs），
//    不构造 DOM/WebGPU —— 本文件只读原型描述符，不需要实例。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import { Game } from '../core/game.js';
import { debugMethods } from '../core/game/debug.js';
import { togglesMethods } from '../core/game/toggles.js';
import { nukeFxMethods } from '../core/game/nuke-fx.js';
import { frameHudMethods } from '../core/game/frame-hud.js';
import { nestsTurretsMethods } from '../core/game/nests-turrets.js';
import { combatMethods } from '../core/game/combat.js';
import { bossesMethods } from '../core/game/bosses.js';
import { teleportMethods } from '../core/game/teleport.js';
import { stormReflectMethods } from '../core/game/storm-reflect.js';
import { initRenderMethods } from '../core/game/init-render.js';
import { initWorldMethods } from '../core/game/init-world.js';
import { initFxMethods } from '../core/game/init-fx.js';
import { initPlayerMethods } from '../core/game/init-player.js';

/** 13 个混入对象（9 领域 + 4 init），顺序与 game.js 末尾的混入调用一致。 */
const MIXINS = [
  ['debug', debugMethods],
  ['toggles', togglesMethods],
  ['nuke-fx', nukeFxMethods],
  ['frame-hud', frameHudMethods],
  ['nests-turrets', nestsTurretsMethods],
  ['combat', combatMethods],
  ['bosses', bossesMethods],
  ['teleport', teleportMethods],
  ['storm-reflect', stormReflectMethods],
  ['init-render', initRenderMethods],
  ['init-world', initWorldMethods],
  ['init-fx', initFxMethods],
  ['init-player', initPlayerMethods],
];

/** 留在类体的 10 个 getter（spec §3.3）。 */
const CLASS_GETTERS = [
  'pixelRatio', 'ambientFxEnabled', 'uiModal', 'lightTuningValues', 'lightTuningStyleKey',
  'shadowsEnabled', 'fogColorEnabled', 'musicEnabled', 'stormLighting', 'carbineFeel',
];

test('game-split: 13 个混入对象的键两两不重叠（defineProperty 重名静默后者胜）', () => {
  assertEqual(MIXINS.length, 13, '混入对象必须是 13 个（9 领域 + 4 init）');
  const owner = new Map();
  const dup = [];
  for (const [group, obj] of MIXINS) {
    for (const key of Object.getOwnPropertyNames(obj)) {
      if (owner.has(key)) dup.push(`${key}（${owner.get(key)} 与 ${group}）`);
      else owner.set(key, group);
    }
  }
  assertEqual(dup.length, 0, `重名键必须为 0，实测：${dup.join('; ')}`);
  // 前提：每个对象都非空（否则「零重名」恒真）
  for (const [group, obj] of MIXINS) {
    assertTrue(Object.getOwnPropertyNames(obj).length > 0, `${group} 不得为空对象`);
  }
  assertEqual(owner.size, 162, '13 个对象合计 162 个方法（154 领域 + 8 init）—— v3.107 新增 debugMethods.warmupStats');
});

test('game-split: Game.prototype 全部成员 enumerable=false（含 10 个 getter）', () => {
  const names = Object.getOwnPropertyNames(Game.prototype).filter((n) => n !== 'constructor');
  // 拆分后 = 173 个存量（163 方法 + 10 getter）+ 8 个 _initXxx（拆 start 新增）。
  // ☠️ 不得写死 173：那是拆分**前**的数，拆分后必红（实测 181）。
  // v3.107 新增 debugMethods.warmupStats ⇒ 173→174 / 181→182。
  const initNames = names.filter((n) => n.startsWith('_init'));
  assertEqual(initNames.length, 8, '8 个 _initXxx 必须已混入原型');
  assertEqual(names.length, 174 + 8, '原型成员 = 174 存量 + 8 init（实测 182）');
  const bad = names.filter((n) => Object.getOwnPropertyDescriptor(Game.prototype, n).enumerable !== false);
  assertEqual(bad.length, 0, `enumerable 必须全 false，实测反例：${bad.join(', ')}`);
  // ☠️ 显式钉住 getter 也是 false —— 这条曾被误写成「getter 可枚举」
  for (const g of CLASS_GETTERS) {
    assertFalse(Object.getOwnPropertyDescriptor(Game.prototype, g).enumerable,
      `getter ${g} 的 enumerable 必须是 false（类体 getter 默认值）`);
  }
  // 判别力前提：Object.keys 必须为空（assign 会让它变成 161）
  assertEqual(Object.keys(Game.prototype).length, 0,
    'Object.keys(Game.prototype) 必须为空 —— 非空说明退回了 Object.assign');
});

test('game-split: 10 个 getter 仍是原型访问器，且不在任何混入对象里', () => {
  const allMixinKeys = new Set();
  for (const [, obj] of MIXINS) {
    for (const k of Object.getOwnPropertyNames(obj)) allMixinKeys.add(k);
  }
  for (const g of CLASS_GETTERS) {
    const d = Object.getOwnPropertyDescriptor(Game.prototype, g);
    assertTrue(d !== undefined, `getter ${g} 必须在 Game.prototype 上`);
    assertEqual(typeof d.get, 'function', `${g} 必须是访问器（typeof descriptor.get === 'function'）`);
    assertUndefinedValue(d.value, g);
    assertFalse(allMixinKeys.has(g), `${g} 不得出现在任何混入对象里（mixin 会拒收 getter）`);
  }
  // 反向：混入对象里不得有任何访问器
  for (const [group, obj] of MIXINS) {
    for (const k of Object.getOwnPropertyNames(obj)) {
      const d = Object.getOwnPropertyDescriptor(obj, k);
      assertTrue(d.get === undefined && d.set === undefined,
        `${group}.${k} 不得是 getter/setter（一律留类体）`);
    }
  }
});

/** d.value 必须是 undefined（访问器描述符没有 value 字段）。 */
function assertUndefinedValue(v, name) {
  assertEqual(v, undefined, `${name} 是访问器 ⇒ descriptor.value 必须是 undefined`);
}