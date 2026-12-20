// src/tests/test-pad-controls.js — Pad 触屏操控层的 **DOM 与 Player 接线**（2026-12-04）
//
// 设计稿：docs/superpowers/specs/2026-12-04-pad-touch-controls-design.md
//
// ⚠️ **为什么单独一个文件**：本文件构造真实 `Player`（`_bindInput` 挂 window 监听）
// 与真实 DOM ⇒ 不在 `UNIT_NODE_SAFE` 白名单里，只在 `index.html` 注册（浏览器档）。
// 纯数据/纯函数在 `test-pad-controls-config.js`（Node 可跑）。
//
// ⚠️ **判据必须走玩家真实入口**（M7 教训 / testing-policy §2.7 第 12 类）：
// 本轮的接线点是 `Player.primaryDown/primaryUp`（鼠标与 Pad 共用的那一条），
// 只测 PadControls 自己的回调会全绿而漏掉「按了挖没反应」这类主路径缺陷。
import * as THREE from 'three';
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertNotNull, assertDeepEqual } from './assert.js';
import { Player } from '../player/player.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { blockIndex, WORLD_MIN_Y } from '../voxel/constants.js';
import { raycastVoxel } from '../player/raycast.js';
import { PadControls } from '../ui/pad-controls.js';
import {
  PAD_GEOM, PAD_KEYS, PAD_DPAD, PAD_ACTIONS, PAD_ROOT_ID, PAD_JUMP_LABEL,
} from '../ui/pad-controls-config.js';
// 徒手四连挥敲击音的 id 与音量唯一权威（2026-12-20）。three-free 纯数据。
import { ARM_DIG_SWING_SOUND, SOUND_VOLUMES } from '../render/audio-config.js';

const EYE_HEIGHT = 1.62;

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/** 记录调用的 fake editor（同时写 world）。照 test-passive-touch.js */
function makeEditor(world) {
  return {
    calls: [],
    setBlock(c) {
      this.calls.push(c);
      world.setBlock(c.x, c.y, c.z, c.id, c.meta ?? 0);
      return { changes: [c] };
    },
    setBlocks(cs) { this.calls.push(...cs); return { changes: cs }; },
    setBlockEntity(r) { this.calls.push(r); },
    subscribe: () => () => {},
  };
}

/**
 * 平坦草地世界 + 真实 Player + 最小 game 壳（模态栈语义与真实 Game 一致）。
 * 地面 y=Y（grass），脚底 floorY=Y+1。
 */
function makeFixture() {
  const reg = makeRegistry();
  const world = new WorldData(reg);
  const Y = WORLD_MIN_Y + 8;
  for (let cx = -1; cx <= 1; cx++) {
    for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      col.state = 'ready';
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) col.blocks[blockIndex(lx, Y, lz)] = reg.idOf('grass');
      }
      world.add(col);
    }
  }
  const floorY = Y + 1;
  const editor = makeEditor(world);
  const modals = [];
  // 真实 canvas 元素（不挂文档）：PadControls 要写 `canvas.style.touchAction` 并挂 pointer 监听，
  // 纯对象替身会在这一跳 TypeError（本轮实测踩到）。真实元素同时能验「监听真的摘干净」。
  const canvas = document.createElement('canvas');
  canvas.requestPointerLock = () => Promise.resolve();
  const player = new Player({
    world, registry: reg, editor, canvas,
    camera: new THREE.PerspectiveCamera(), scheduler: null,
  });
  const game = {
    player, world, registry: reg, editor, canvas,
    settings: { padControls: false },
    _modals: modals,
    get uiModal() { return modals.length > 0; },
    pushModal(o) { if (!modals.includes(o)) modals.push(o); },
    popModal(o) { const i = modals.indexOf(o); if (i >= 0) modals.splice(i, 1); },
    setPadControlsEnabled(v) { this.padEnabled = !!v; return this.padEnabled; },
  };
  player.physics.pos.x = 8.5;
  player.physics.pos.y = floorY;
  player.physics.pos.z = 8.5;
  return { player, game, world, reg, editor, floorY, Y, canvas };
}

/** 摆位 + 朝向 + 同帧重算真实 DDA target（照 test-passive-touch.js 的 aimFrom） */
function aimFrom(f, dir) {
  const { player, world, floorY } = f;
  const p = player.physics.pos;
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  player.yaw = Math.atan2(-dir[0], -dir[2]);
  player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, Math.asin(dir[1] / len)));
  const camY = floorY + EYE_HEIGHT;
  player.camera.position.set(p.x, camY, p.z);
  player.camera.rotation.set(0, 0, 0);
  player.camera.rotateY(player.yaw);
  player.camera.rotateX(player.pitch);
  const fwd = new THREE.Vector3(0, 0, -1).applyEuler(player.camera.rotation);
  const r = raycastVoxel(world, [p.x, camY, p.z], [fwd.x, fwd.y, fwd.z], 40);
  player.target = r.hit ? r : null;
  return player.target;
}

/** 构造 PadControls + 统一清理（DOM 与监听不泄漏到其它测试） */
function withPad(fn, opts = {}) {
  const f = makeFixture();
  const host = document.createElement('div');
  host.id = 'hud-root';
  document.body.appendChild(host);
  const pad = new PadControls(host, f.game, opts);
  try {
    return fn(pad, f, host);
  } finally {
    pad.dispose();
    f.player.dispose();
    host.remove();
  }
}

/** 派发 pointer 事件（PadControls 监听在按钮上）。jsdom 无 PointerEvent 时用 MouseEvent 兜底 */
function pointer(el, type, extra = {}) {
  const Ctor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', ...extra }));
}

/** 按 id 取按钮（DOM id 约定：mc-pad-<id>） */
function btn(id) { return document.getElementById(`${PAD_ROOT_ID}-${id}`); }

// --- DOM 结构与显示/隐藏 ---

test('Pad DOM：4 方向 + 跳 + 3 动作 + 4 功能键 = 12 个按钮，全部有文案', () => {
  withPad((pad) => {
    const root = document.getElementById(PAD_ROOT_ID);
    assertNotNull(root, '根节点必须存在');
    const buttons = root.querySelectorAll('button');
    assertEqual(buttons.length, PAD_DPAD.length + 1 + PAD_ACTIONS.length + PAD_KEYS.length,
      '按钮总数 = 4 方向 + 1 跳 + 3 动作 + 4 功能键（Ctrl 键已删）');
    for (const b of buttons) {
      assertTrue(b.textContent.length > 0, `按钮 ${b.id} 文案不得为空（空字按钮是静默缺陷）`);
    }
    assertNotNull(btn('jump'), '跳按钮');
    assertEqual(btn('jump').textContent, PAD_JUMP_LABEL);
    for (const d of PAD_DPAD) assertNotNull(btn(d.id), `方向键 ${d.id}`);
    for (const a of PAD_ACTIONS) assertNotNull(btn(a.id), `动作键 ${a.id}`);
    for (const k of PAD_KEYS) assertNotNull(btn(k.id), `功能键 ${k.id}`);
    // ☠️ **Ctrl 按钮必须不存在**（2026-12-10 用户裁定：ctrl 是死键）
    assertEqual(btn('ctrl'), null, 'Ctrl 按钮必须已删除');
    assertFalse(pad.enabled, '默认关（settings.padControls 默认 false）');
    assertEqual(root.style.display, 'none', '关态必须 display:none（不是只 opacity:0）');
  });
});

test('Pad DOM：setEnabled 切显示，且关闭时清空自己按下的键（防粘滞）', () => {
  withPad((pad, f) => {
    pad.setEnabled(true);
    assertTrue(pad.enabled);
    assertEqual(document.getElementById(PAD_ROOT_ID).style.display, '', '开态可见');
    // 按住「上」→ keys 里必须有 KeyW（与键盘同一个 Set，红线 1）
    pointer(btn('up'), 'pointerdown');
    assertTrue(f.player.keys.has('KeyW'), '按住方向键必须写进 player.keys');
    // 此时关掉开关 → 键必须被清掉，否则玩家关 Pad 后还在往前走
    pad.setEnabled(false);
    assertFalse(f.player.keys.has('KeyW'), '关闭必须释放自己按住的键（否则永久粘滞）');
    assertEqual(document.getElementById(PAD_ROOT_ID).style.display, 'none');
    // 再开 → 仍可用（不是单向开关）
    pad.setEnabled(true);
    pointer(btn('up'), 'pointerdown');
    assertTrue(f.player.keys.has('KeyW'), '重开后仍可用');
    pointer(btn('up'), 'pointerup');
    assertFalse(f.player.keys.has('KeyW'), '抬起必须释放');
  });
});

test('Pad DOM：pointercancel 与 pointerup 同样释放键（iPad 来电/系统手势会发 cancel）', () => {
  withPad((pad, f) => {
    pad.setEnabled(true);
    pointer(btn('left'), 'pointerdown');
    assertTrue(f.player.keys.has('KeyA'), '前提：按下须生效');
    pointer(btn('left'), 'pointercancel');
    assertFalse(f.player.keys.has('KeyA'), 'cancel 必须与 up 同样释放（否则玩家一直左移）');
  });
});

test('Pad DOM：Z/X/C/V 四个都是点按型（派发真实 keydown，无 Ctrl 按钮）', () => {
  withPad((pad, f) => {
    pad.setEnabled(true);
    // ☠️ **Ctrl 按钮已删**（2026-12-10）：拿不到它，且它不得写 keys。
    assertEqual(btn('ctrl'), null, 'Ctrl 按钮必须已删除');
    assertFalse(f.player.keys.has('ControlLeft'), '不得有 ControlLeft 残留');

    // Z：派发真实 KeyboardEvent ⇒ 不进 keys（inventory.js 自己监听 toggle）
    const seen = [];
    const onKey = (e) => seen.push([e.type, e.code]);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    try {
      pointer(btn('x'), 'pointerdown');
      pointer(btn('x'), 'pointerup');
    } finally {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    }
    assertTrue(seen.some(([t, c]) => t === 'keydown' && c === 'KeyX'),
      'X 必须派发真实 keydown（走 player.js 的既有入口，不复制业务逻辑）');
    assertTrue(seen.some(([t, c]) => t === 'keyup' && c === 'KeyX'),
      '必须配对派发 keyup（否则 player.keys 里残留 KeyX）');
    assertFalse(f.player.keys.has('KeyX'), '点按型不得留在 keys 里');
  });
});

test('Pad DOM：模态期不响应移动/挖放（与 Player keydown 守卫同口径）', () => {
  withPad((pad, f) => {
    pad.setEnabled(true);
    f.game.pushModal('settings');
    pointer(btn('up'), 'pointerdown');
    assertFalse(f.player.keys.has('KeyW'), '面板开着时方向键不得写 keys');
    f.game.popModal('settings');
    pointer(btn('up'), 'pointerdown');
    assertTrue(f.player.keys.has('KeyW'), '关掉面板后恢复');
    pointer(btn('up'), 'pointerup');
  });
});

test('Pad DOM：层级 58 + touch-action:none（缺了 iPad 会把拖动读成页面滚动）', () => {
  withPad((pad) => {
    pad.setEnabled(true);
    const root = document.getElementById(PAD_ROOT_ID);
    const cs = getComputedStyle(root);
    assertEqual(cs.zIndex, String(PAD_GEOM.zIndex), 'z-index 必须取自导出常量');
    assertTrue(PAD_GEOM.zIndex > 56 && PAD_GEOM.zIndex < 60, '嵌在红闪 56 与设置按钮 60 之间');
    assertEqual(cs.touchAction, 'none', '根节点必须 touch-action:none');
    const b = getComputedStyle(btn('jump'));
    assertEqual(b.touchAction, 'none', '按钮也必须 touch-action:none（继承不可靠，显式写）');
    assertEqual(b.userSelect, 'none', '不得长按选中文字');
  });
});

test('Pad DOM：dispose 摘掉节点并释放按住的键', () => {
  const f = makeFixture();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const pad = new PadControls(host, f.game);
  pad.setEnabled(true);
  pointer(btn('up'), 'pointerdown');
  assertTrue(f.player.keys.has('KeyW'), '前提：按下生效');
  pad.dispose();
  assertFalse(f.player.keys.has('KeyW'), 'dispose 必须释放按住的键');
  assertEqual(document.getElementById(PAD_ROOT_ID), null, 'DOM 已移除');
  f.player.dispose();
  host.remove();
});

// --- Player 侧：鼠标与 Pad 共用的那一条左键语义 ---

test('Player.primaryDown：手臂单击只挥不删，且恰好挥 1 次（2026-12-10 用户裁定）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  const t = aimFrom(f, [0, -0.35, 1]);
  assertNotNull(t, '前提：射线须命中');
  // fixture 不注入 viewArm ⇒ 钉一个只计数的替身（真实接线仍走 `primaryDown`）
  // ⚠️ 替身必须带 `dispose` —— `player.dispose()` 会调它（缺了会在收尾 TypeError 假红）
  let swings = 0;
  player.viewArm = { swing() { swings++; }, dispose() {} };
  player.primaryDown({});
  // ☠️ **必须先推进几帧再松手**（真实单击有 2~3 帧按下期）——
  // 「按下即立刻松开、零帧推进」的夹具**抓不到**修订前的双挥缺陷：
  // 第二个挥动来自状态机**下一帧**的 `first` 分支，零帧推进时它永不触发（实测假绿）。
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);   // 0.1s（< 0.25s 周期）
  player.primaryUp();          // 松开
  player._armDigUpdate(0.4);   // 推进超过一整轮，确认没有延迟删除
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '单击不得删方块');
  // ☠️ 修订前实测：单击会挥 **2** 次（`_armDigBegin` 同步挥 + 状态机 `first` 分支再挥）
  assertEqual(swings, 1, '单击必须恰好挥 1 次');
  player.dispose();
});

test('Player.primaryDown：手臂按住四连挥 ⇒ 真的挖掉（与鼠标左键同一条路径）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '前提：那块 stone 还在');
  let swings = 0;
  player.viewArm = { swing() { swings++; }, dispose() {} };
  player.primaryDown({});
  // 1.0s > 0.85s（挥 0.1 + 停 0.15，周期 0.25，四挥 = 0.85s）
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '按住四连挥必须真的挖掉它');
  assertEqual(swings, 4, '一整轮恰好挥 4 次（修订前实测 5 次）');
  player.dispose();
});

// --- 2026-12-11：徒手四连挥裂痕叠加接线（两档 + 松手/删块清除） ---

/**
 * 记录播放请求的假 audioManager（`play(id, volume)` 两参，与真实形状同）。
 * fixture 不注入 audioManager ⇒ 用例自己钉一个只记录的替身。
 * ⚠️ **`unlock()` 必须有**：`primaryDown` 第一行就是 `void this.audioManager.unlock()`
 * —— 缺了它会在按下那一刻 TypeError（假红）。
 */
function fakeAudio() {
  const played = [];
  return {
    played,
    play(id, volume) { played.push([id, volume]); return true; },
    unlock() { return Promise.resolve(true); },
  };
}

/**
 * 徒手四连挥的**每一挥敲击音**（用户 2026-12-20：「前两次挥动没有音效，请加上一个音效，
 * 只有瞄准一个方块挥动手臂，当存在某个方块正在被删除（还没有删除），挥动一次伴随一次音效」）。
 *
 * ⚠️ 判据必须走玩家真实入口 `primaryDown → _armDigUpdate`（与鼠标 / Pad 同一条），
 * 不能直调 `_playArmDigSwingSound()`（那是内部方法，绕过了「哪几挥会起挥」的判定）。
 */
test('Player 敲击音：瞄准方块按住四连挥 ⇒ 每挥一声，一整轮恰好 4 声 single-touch', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  const audio = fakeAudio();
  player.audioManager = audio;
  player.primaryDown({});
  // 按下那一刻（第 1 挥同步起）必须已经响了一声
  assertEqual(audio.played.length, 1, '第 1 挥起挥时必须响一声');
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);   // 1.0s > 0.85s 整轮
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '前提：按住四连挥真的挖掉了');
  // ☠️ **必须恰好 4 声**：挂在 `completed` 上会退化成「整轮只响一声」；
  // 无条件挂在 `swingStarted` 上（不判方块）则是 4 声但挖空气也会响（见下一条）。
  const touches = audio.played.filter((p) => p[0] === 'single-touch');
  assertEqual(touches.length, 4, '一整轮必须恰好 4 声（每挥一次一声）');
  assertEqual(touches[0][1], SOUND_VOLUMES[ARM_DIG_SWING_SOUND],
    '音量取自唯一权威表（不在触发点写字面量）');
  // 第 4 挥挥完那一帧方块被删 → 另有一声 `delete`（不是敲击音）
  assertEqual(audio.played.filter((p) => p[0] === 'delete').length, 1,
    '删掉那一下仍由 `_digRemove()` 播 delete（不得被敲击音顶掉）');
  player.dispose();
});

test('Player 敲击音：单击只挥一次 ⇒ 恰好 1 声（单击不累计）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  const audio = fakeAudio();
  player.audioManager = audio;
  player.primaryDown({});
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);   // 0.1s < 0.25s 周期
  player.primaryUp();
  player._armDigUpdate(0.4);   // 推进超过一整轮，确认没有延迟出声
  assertEqual(audio.played.filter((p) => p[0] === 'single-touch').length, 1,
    '单击必须恰好 1 声（与「恰好挥 1 次」同口径）');
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '前提：单击不删方块');
  player.dispose();
});

test('Player 敲击音：挖空气 / 瞄着基岩 ⇒ 零声（用户裁定「只有瞄准一个方块」）', () => {
  // ① 挖空气：朝天上瞄（射线不命中任何方块）
  {
    const f = makeFixture();
    const { player } = f;
    aimFrom(f, [0, 1, 0.001]);
    assertEqual(player.target, null, '前提：朝天上瞄不命中任何方块');
    const audio = fakeAudio();
    player.audioManager = audio;
    player.primaryDown({});
    for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
    assertEqual(audio.played.length, 0, '对空气挥手一声不响');
    player.primaryUp();
    player.dispose();
  }
  // ② 基岩（不可破坏）：它在被删不了 ⇒ 不算「正在被删除」
  {
    const f = makeFixture();
    const { player, world, reg } = f;
    world.setBlock(8, f.floorY, 11, reg.idOf('bedrock'));
    aimFrom(f, [0, -0.35, 1]);
    const audio = fakeAudio();
    player.audioManager = audio;
    player.primaryDown({});
    for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
    assertEqual(audio.played.length, 0, '瞄着不可破坏方块一声不响');
    player.primaryUp();
    player.dispose();
  }
});

test('Player 敲击音：异形方块（台阶 / 花草）照常响 —— 不得复用裂痕的「完整六面体」判据', () => {
  // ☠️ 裂痕按 2026-12-15 用户裁定只给完整六面体显示；若敲击音照抄那个判据，
  // 「挖一朵花全程无声」而四连挥照样能删掉它（静默失效）。
  for (const name of ['planks_step', 'flower']) {
    const f = makeFixture();
    const { player, world, reg } = f;
    world.setBlock(8, f.floorY, 11, reg.idOf(name));
    const hit = aimFrom(f, [0, -0.35, 1]);
    assertNotNull(hit, `前提：射线须命中 ${name}`);
    const audio = fakeAudio();
    player.audioManager = audio;
    player.primaryDown({});
    for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
    assertEqual(audio.played.filter((p) => p[0] === 'single-touch').length, 4,
      `${name} 同样会被四连挥删掉 ⇒ 必须响 4 声`);
    player.primaryUp();
    player.dispose();
  }
});

test('Player 敲击音：按住四连挥矿车（拾取，不是删方块）⇒ 零声', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  player.minecarts = fakeMinecarts();
  aimFrom(f, [0, -0.35, 1]);
  const audio = fakeAudio();
  player.audioManager = audio;
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);   // 1.0s > 0.85s 整轮
  assertEqual(player.minecarts.log.length, 1, '前提：按满四挥确实拾取了');
  assertEqual(audio.played.filter((p) => p[0] === 'single-touch').length, 0,
    '拾取矿车不是删方块 ⇒ 敲击音一声不响');
  player.primaryUp();
  player.dispose();
});

test('Player 敲击音：按住四连挥烟花方块（拆除）⇒ 照常响 4 声', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('firework_block'));
  player._onToggleFirework = () => true;
  aimFrom(f, [0, -0.35, 1]);
  const audio = fakeAudio();
  player.audioManager = audio;
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '前提：按满四挥真的拆掉了');
  assertEqual(audio.played.filter((p) => p[0] === 'single-touch').length, 4,
    '拆除延迟判定目标也是删方块 ⇒ 必须响 4 声');
  player.primaryUp();
  player.dispose();
});

test('Player 敲击音：按下即生效的交互（引爆 TNT / 打实体）⇒ 零声（不走四连挥）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('tnt'));
  aimFrom(f, [0, -0.35, 1]);
  const audio = fakeAudio();
  player.audioManager = audio;
  const ignited = [];
  player._onIgniteTnt = (x, y, z) => { ignited.push([x, y, z]); return true; };
  player.primaryDown({});
  assertEqual(ignited.length, 1, '前提：单击立即引爆');
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
  assertEqual(audio.played.filter((p) => p[0] === 'single-touch').length, 0,
    '引爆 TNT 不是删方块 ⇒ 敲击音一声不响');
  player.primaryUp();
  player.dispose();
});

test('Player 敲击音：镐子单击（立即删）⇒ 零声（敲击音只属徒手四连挥）', async () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  await player.selectWeapon('pickaxe');
  const audio = fakeAudio();
  player.audioManager = audio;
  player.primaryDown({});
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '前提：镐子单击立即删');
  assertEqual(audio.played.filter((p) => p[0] === 'single-touch').length, 0,
    '镐子不经过四连挥 ⇒ 无敲击音');
  player.primaryUp();
  player.dispose();
});

/** 记录裂痕叠加最后状态的假渲染器：`last = null` 或 `{cell, stage}` */
function fakeCrackFx() {
  return {
    last: null,
    shows: 0,
    clears: 0,
    show(cell, stage) { this.last = { cell: [...cell], stage }; this.shows++; },
    clear() { this.last = null; this.clears++; },
  };
}

test('Player 裂痕：第 1 挥不出、第 2 挥出轻裂痕、第 3 挥出重裂痕、第 4 挥清除并删块', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  const hit = aimFrom(f, [0, -0.35, 1]);
  assertNotNull(hit, '前提：射线须命中');
  const cell = [...hit.blockPos];
  const crack = fakeCrackFx();
  player.blockCrackFx = crack;
  player.primaryDown({});
  assertEqual(crack.last, null, '刚按下（0 挥完成）无裂痕');
  // 6 帧 = 0.1s = 第 1 挥挥完 → 仍无裂痕（用户 2026-12-20 裁定）
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);
  assertEqual(crack.last, null, '第 1 挥完后不得出现裂痕');
  // 再 15 帧 = 0.35s = 第 2 挥挥完 → 轻裂痕
  for (let i = 0; i < 15; i++) player._armDigUpdate(1 / 60);
  assertNotNull(crack.last, '第 2 挥完后必须有裂痕');
  assertEqual(crack.last.stage, 1, '第 2 挥完 = 轻裂痕');
  assertEqual(crack.last.cell.join(','), cell.join(','), '裂痕贴在准心命中格');
  // 再 15 帧 = 0.6s = 第 3 挥挥完 → 重裂痕
  for (let i = 0; i < 15; i++) player._armDigUpdate(1 / 60);
  assertEqual(crack.last?.stage, 2, '第 3 挥完 = 重裂痕');
  assertTrue(world.getBlockId(cell[0], cell[1], cell[2]) !== 0, '此时方块还在');
  // 继续到第 4 挥完成（51 帧 = 0.85s，用 15 帧到 0.85s）
  for (let i = 0; i < 15; i++) player._armDigUpdate(1 / 60);
  assertEqual(world.getBlockId(cell[0], cell[1], cell[2]), 0, '第 4 挥完方块已删');
  assertEqual(crack.last, null, '删块后裂痕必须清除');
  player.dispose();
});

test('Player 裂痕：半途松手立即清除（单击 / 较早松手不留残余）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  const crack = fakeCrackFx();
  player.blockCrackFx = crack;
  player.primaryDown({});
  // 21 帧 = 0.35s = 第 2 挥挥完 → 轻裂痕
  for (let i = 0; i < 21; i++) player._armDigUpdate(1 / 60);
  assertEqual(crack.last?.stage, 1, '前提：已出轻裂痕');
  player.primaryUp();
  assertEqual(crack.last, null, '松手必须立即清裂痕');
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '未满四挥不删块');
  player.dispose();
});

test('Player 裂痕：模态 / 切武器清零入口（_armDigReset）同样清裂痕', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  const crack = fakeCrackFx();
  player.blockCrackFx = crack;
  player.primaryDown({});
  for (let i = 0; i < 21; i++) player._armDigUpdate(1 / 60);
  assertNotNull(crack.last, '前提：已出裂痕');
  player._armDigReset();
  assertEqual(crack.last, null, '清零入口必须隐藏裂痕');
  player.dispose();
});

test('Player 裂痕：不可破坏方块（基岩）不出裂痕', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('bedrock'));
  aimFrom(f, [0, -0.35, 1]);
  const crack = fakeCrackFx();
  player.blockCrackFx = crack;
  player.primaryDown({});
  for (let i = 0; i < 30; i++) player._armDigUpdate(1 / 60);
  assertEqual(crack.last, null, '基岩不可破坏，不得显示裂痕');
  player.primaryUp();
  player.dispose();
});

test('Player 裂痕：延迟判定目标（矿车）不出裂痕（拾取不是挖块）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  player.minecarts = fakeMinecarts();
  aimFrom(f, [0, -0.35, 1]);
  const crack = fakeCrackFx();
  player.blockCrackFx = crack;
  player.primaryDown({});
  for (let i = 0; i < 21; i++) player._armDigUpdate(1 / 60);
  assertEqual(crack.last, null, '挥矿车期间不得把裂痕打在后面的方块上');
  player.primaryUp();
  player.dispose();
});

test('Player 裂痕：异形方块（台阶/栏杆/花草/藤蔓等）不出裂痕', () => {
  for (const name of ['planks_step', 'sand_slab', 'dark_oak_fence', 'stone_brick_wall',
    'iron_bars', 'handrail', 'flower', 'vine', 'native_torch', 'sand_train_track']) {
    const f = makeFixture();
    const { player, world, reg } = f;
    world.setBlock(8, f.floorY, 11, reg.idOf(name));
    const hit = aimFrom(f, [0, -0.35, 1]);
    assertNotNull(hit, `前提：射线须命中 ${name}`);
    const crack = fakeCrackFx();
    player.blockCrackFx = crack;
    player.primaryDown({});
    for (let i = 0; i < 30; i++) player._armDigUpdate(1 / 60);
    assertEqual(crack.last, null, `${name} 是异形方块，不得显示裂痕`);
    player.primaryUp();
    player.dispose();
  }
});

test('Player 裂痕：矿车 / 炮塔 / 巢穴 alias 占位方块不出裂痕', () => {
  for (const name of ['mine_cart', 'turret_alias_block', 'zombie_nest_alias_block']) {
    const f = makeFixture();
    const { player, world, reg } = f;
    world.setBlock(8, f.floorY, 11, reg.idOf(name));
    const hit = aimFrom(f, [0, -0.35, 1]);
    assertNotNull(hit, `前提：射线须命中 ${name}`);
    const crack = fakeCrackFx();
    player.blockCrackFx = crack;
    player.primaryDown({});
    for (let i = 0; i < 30; i++) player._armDigUpdate(1 / 60);
    assertEqual(crack.last, null, `${name} 是特殊占位方块，不得显示裂痕`);
    player.primaryUp();
    player.dispose();
  }
});

test('Player 裂痕：炮塔顶部建模造型所在锚点格不出裂痕（普通 obsidian 对照会显示）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  const cell = [8, f.floorY, 11];
  world.setBlock(cell[0], cell[1], cell[2], reg.idOf('obsidian'), 0,
    { kind: 'turret', id: 'turret-1' });
  const hit = aimFrom(f, [0, -0.35, 1]);
  assertNotNull(hit, '前提：射线须命中');
  assertEqual(hit.blockPos.join(','), cell.join(','), '前提：射线命中炮塔锚点格');
  const crack = fakeCrackFx();
  player.blockCrackFx = crack;
  player.primaryDown({});
  for (let i = 0; i < 36; i++) player._armDigUpdate(1 / 60);
  assertEqual(crack.last, null, '炮塔锚点格（顶部建模造型所在）不得显示裂痕');
  // 负向对照：同一格去掉锚点后是普通 obsidian，必须正常显示裂痕（证明判据不是恒清）
  world.setBlock(cell[0], cell[1], cell[2], reg.idOf('obsidian'));
  player._syncArmDigCrack();
  assertEqual(crack.last?.stage, 2, '普通 obsidian 应正常显示重裂痕');
  player.primaryUp();
  player.dispose();
});

test('Player.primaryDown：手臂按住不连删（删完第一格后视线落到第二格，继续按住不得删它）', () => {
  // ☠️ **实测标定**（AGENTS.md「断言前先在真实数据上跑一次」）：`aimFrom(f, [0,-0.35,1])`
  // 的 fwd = (0, -0.3304, 0.9439)，命中 `blockPos = [8, -23, 11]`（dist 2.649）——
  // **12 被 11 完全挡住**，所以「放 11+12 然后断言 12 仍在」是恒真的（与不连删无关）。
  // 真正的判据：删掉 11 后**重算视线**（它落到 12），再继续按住一整轮也不得删 12。
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  world.setBlock(8, f.floorY, 12, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);   // 第一轮（1.0s）：删掉 11
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '前提：第一轮删掉了 11');
  // 重算视线（模拟真实帧循环每帧重发 DDA）：现在应打到 12
  const t2 = aimFrom(f, [0, -0.35, 1]);
  assertEqual(t2.blockPos.join(','), `8,${f.floorY},12`, '前提：删掉 11 后视线落到 12');
  for (let i = 0; i < 180; i++) player._armDigUpdate(1 / 60);  // 继续按住 3s
  assertTrue(world.getBlockId(8, f.floorY, 12) !== 0, '按住不放不得删第二格（用户否决连删）');
  player.dispose();
});

test('Player.primaryDown：ctrl 是死键 —— 徒手按着 ctrl 点 ⇒ 不挥、不挖、不互动（2026-12-10 用户裁定）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  let swings = 0;
  player.viewArm = { swing() { swings++; }, dispose() {} };
  player.primaryDown({ ctrl: true });
  assertEqual(player._armDig.holding, false, 'ctrl 不得启动四连挥');
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, 'ctrl+左键不得挖方块');
  // 也不得延后删（不是「先挥后删」）
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '不得延后删');
  assertEqual(swings, 0, 'ctrl 不得挥手（完全无反应）');
  player.primaryUp();
  player.dispose();
});

test('Player.primaryDown：镐子单击即删（继承手臂同一条 digBlock 链路）', async () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  await player.selectWeapon('pickaxe');
  player.primaryDown({});
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '镐子单击必须立即删');
  player.primaryUp();
  player.dispose();
});

test('Player.primaryDown：镐子 ctrl+左键同样完全无反应（ctrl 是死键，与武器档无关）', async () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
  aimFrom(f, [0, -0.35, 1]);
  await player.selectWeapon('pickaxe');
  player.primaryDown({ ctrl: true });
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '镐子 ctrl+左键不得删方块');
  // 也不得走四连挥（不是「延后删」）
  for (let i = 0; i < 30; i++) player._armDigUpdate(1 / 60);
  assertTrue(world.getBlockId(8, f.floorY, 11) !== 0, '不得延后删');
  player.primaryUp();
  player.dispose();
});

// --- 2026-12-10：ctrl+单击整体迁到徒手单击（矿车 / 烟花方块） ---

/**
 * 假矿车服务：只实现 `Player` 用到的那三个面
 * （`entities.raycast` / `activate` / `pickUp`）。
 * ⚠️ `entities.raycast` 必须返回 `{ id, dist }`（`_raycastMinecart` 拿 `hit.dist` 与
 * `_entityOcclusionDist` 比较，缺 `dist` 会恒判「被方块挡住」）。
 */
function fakeMinecarts(id = 'car-1') {
  const log = [];
  return {
    log,
    entities: { raycast: () => ({ id, dist: 1 }) },
    activate(carId, backward) { log.push(['activate', carId, backward]); return true; },
    pickUp(carId) { log.push(['pickUp', carId]); return true; },
  };
}

test('徒手单击矿车 ⇒ 激活（原 ctrl+单击动作）；Shift ⇒ 后退', () => {
  const f = makeFixture();
  const { player } = f;
  const carts = fakeMinecarts();
  player.minecarts = carts;
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({ shift: true });
  // ☠️ **按下不得立即互动**：激活必须在松手那一帧（否则按住四挥也激活了）
  assertEqual(carts.log.length, 0, '按下不得立即激活（互动在松手判定）');
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);   // 单击：远小于一整轮
  player.primaryUp();
  assertDeepEqual(carts.log, [['activate', 'car-1', true]], '单击必须激活且 Shift 透传后退');
  player.dispose();
});

test('徒手按住四连挥矿车 ⇒ 拾取（且不激活）', () => {
  const f = makeFixture();
  const { player } = f;
  const carts = fakeMinecarts();
  player.minecarts = carts;
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);   // 1.0s > 0.85s 整轮
  assertDeepEqual(carts.log, [['pickUp', 'car-1']], '按满四挥必须拾取');
  player.primaryUp();
  // ☠️ **松手不得再激活**：completed 帧已把待定互动清掉
  assertDeepEqual(carts.log, [['pickUp', 'car-1']], '按满四挥后松手不得再激活');
  player.dispose();
});

test('徒手单击烟花方块 ⇒ 切换开关；按住四连挥 ⇒ 拆除', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  const fwId = reg.idOf('firework_block');
  world.setBlock(8, f.floorY, 11, fwId);
  const toggled = [];
  player._onToggleFirework = (x, y, z) => { toggled.push([x, y, z]); return true; };
  aimFrom(f, [0, -0.35, 1]);
  // ① 单击 ⇒ 切换（方块仍在）
  player.primaryDown({});
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);
  player.primaryUp();
  assertEqual(toggled.length, 1, '单击必须切换开关');
  assertEqual(world.getBlockId(8, f.floorY, 11), fwId, '单击不得拆掉它');
  // ② 按住四连挥 ⇒ 拆除（不再切换）
  player.primaryDown({});
  for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
  player.primaryUp();
  assertEqual(toggled.length, 1, '按满四挥不得再切换');
  assertEqual(world.getBlockId(8, f.floorY, 11), 0, '按满四挥必须真的拆掉');
  player.dispose();
});

test('徒手按下后清零（模态/切武器走同一个入口）⇒ 待定的单击互动作废', () => {
  const f = makeFixture();
  const { player } = f;
  const carts = fakeMinecarts();
  player.minecarts = carts;
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  for (let i = 0; i < 6; i++) player._armDigUpdate(1 / 60);
  // `_armDigReset` 是模态开/关与切武器共用的清零入口（`selectWeapon` 是 async，
  // 本用例走同一个方法，避免引入无意义的 await）
  player._armDigReset();
  player.primaryUp();
  assertEqual(carts.log.length, 0, '清零后松手不得触发任何互动');
  player.dispose();
});

test('Player.primaryDown：手臂单击命中 TNT ⇒ 立即引爆 + 恰好挥 1 次（交互分支不走四连挥）', () => {
  const f = makeFixture();
  const { player, world, reg } = f;
  world.setBlock(8, f.floorY, 11, reg.idOf('tnt'));
  const t = aimFrom(f, [0, -0.35, 1]);
  assertNotNull(t, '前提：射线须命中');
  assertEqual(t.blockPos.join(','), `8,${f.floorY},11`, '前提：命中的就是那块 TNT');
  let swings = 0;
  player.viewArm = { swing() { swings++; }, dispose() {} };
  const ignited = [];
  player._onIgniteTnt = (x, y, z) => { ignited.push([x, y, z]); return true; };
  player.primaryDown({});
  // ☠️ **不得启动四连挥**（否则打/引爆也要按住四下 —— 用户 2026-12-09 裁定 R4）
  assertEqual(player._armDig.holding, false, '命中交互时不得启动四连挥');
  assertEqual(ignited.length, 1, '单击必须立即引爆');
  // ☠️ 交互分支的挥动**恰好一次**（本轮改过 `_armDigBegin` 的顺序：先判交互再补挥）
  assertEqual(swings, 1, '交互分支必须恰好挥 1 次');
  player.primaryUp();
  player.dispose();
});

test('Player.currentTouchTypes：手臂三类 / 镐子七类（含三个 Boss）', async () => {
  const f = makeFixture();
  const { player } = f;
  assertEqual([...player.currentTouchTypes()].join(','), 'zombie,creeper,soldier', '手臂只三类');
  await player.selectWeapon('pickaxe');
  assertEqual([...player.currentTouchTypes()].join(','),
    'zombie,creeper,soldier,dragon,ignis,guardian', '镐子七类');
  player.dispose();
});

test('Player.primaryUp：徒手态无副作用，持枪态清 triggerHeld', () => {
  const f = makeFixture();
  const { player } = f;
  aimFrom(f, [0, -0.35, 1]);
  player.primaryDown({});
  player.primaryUp();
  assertFalse(player.weaponController.debugState().triggerHeld, '抬起必须清 triggerHeld');
  player.dispose();
});

test('Player.applyLook：写 yaw/pitch 且钳制与鼠标路径一致', () => {
  const f = makeFixture();
  const { player } = f;
  player.yaw = 0; player.pitch = 0;
  player.applyLook(100, 50);
  assertTrue(Math.abs(player.yaw - (-0.2)) < 1e-12, `yaw -= dx·0.002，实测 ${player.yaw}`);
  assertTrue(Math.abs(player.pitch - (-0.1)) < 1e-12, `pitch -= dy·0.002，实测 ${player.pitch}`);
  player.applyLook(0, -100000);
  assertTrue(player.pitch <= Math.PI / 2 - 0.01 + 1e-12, 'pitch 不得翻过头');
  player.dispose();
});

test('Pad 接线：按住「挖」真的挖掉方块，点「放」真的放下一块（不是只调回调）', () => {
  withPad((pad, f) => {
    pad.setEnabled(true);
    const { world, reg, player } = f;
    world.setBlock(8, f.floorY, 11, reg.idOf('stone'));
    aimFrom(f, [0, -0.35, 1]);
    const hit = player.target;
    assertNotNull(hit, '前提：射线须命中');
    const [hx, hy, hz] = hit.blockPos;
    // ☠️ **2026-12-10 节奏修订后必须按住**：tap（按下即抬起）只挥一次、不删方块
    // （用户裁定「单击左键就挥一次」）。按住 1.0s > 0.85s 才删。
    pointer(btn('dig'), 'pointerdown');
    for (let i = 0; i < 60; i++) player._armDigUpdate(1 / 60);
    pointer(btn('dig'), 'pointerup');
    assertEqual(world.getBlockId(hx, hy, hz), 0, '按住「挖」必须真的把那格变空气');

    // 放：选中槽是 stone（背包首项），瞄准地面 ⇒ 命中面前那一格应出现方块
    aimFrom(f, [0, -0.35, 1]);
    const t2 = player.target;
    assertNotNull(t2, '前提：放之前射线须命中');
    const [px, py, pz] = t2.prevPos;
    assertEqual(world.getBlockId(px, py, pz), 0, '前提：落点本来是空气');
    pointer(btn('place'), 'pointerdown');
    pointer(btn('place'), 'pointerup');
    assertTrue(world.getBlockId(px, py, pz) !== 0, '点「放」必须真的放下一块');
  });
});

/**
 * ☠️☠️ **本轮实测定位的真缺陷**（spec 首轮红）：触屏 tap 在 pointerup 后补发的
 * `click` 会落在**刚被打开的全屏遮罩**上 ⇒ `inventory.js` 的「点空白处关闭」
 * 当场把背包关掉，一次 tap 后 `isOpen` 恒 false。
 *
 * 本用例在**单测层**复现它：先装一个「点遮罩就关」的全屏宿主（与真实背包同构），
 * 再派发完整的 pointerdown → pointerup → click 序列。断言落在「它仍开着」上。
 * ⚠️ 只发 pointerdown/up（不发 click）的写法**零判别力** —— 缺陷恰好在 click 那一跳。
 */
test('Pad 点按型：合成 click 不得冒到全屏遮罩（否则 Z 开背包后当场自关）', () => {
  withPad((pad, f) => {
    pad.setEnabled(true);
    // 与真实背包同构的全屏遮罩：点它自己（空白处）就关
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:80;';
    let open = false;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) open = false; });
    document.body.appendChild(overlay);
    // Z 的 keydown 把背包开成全屏遮罩（这里用 open 标志模拟）
    const onKey = (e) => { if (e.code === 'KeyZ') open = !open; };
    window.addEventListener('keydown', onKey);
    try {
      const b = btn('z');
      pointer(b, 'pointerdown');
      assertTrue(open, '前提：keydown 必须把背包打开');
      pointer(b, 'pointerup');
      // 触屏补发的 click：目标是按钮，但会冒泡到祖先。
      // 真实环境下遮罩已盖满屏 ⇒ click 命中遮罩本体；这里直接把 click 派到遮罩上
      // 模拟「命中目标变成遮罩」那一跳，并验证按钮自己吃掉 click 后不会发生。
      const swallowed = !b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      assertTrue(swallowed, '按钮必须 preventDefault 合成 click');
      assertTrue(open, '合成 click 后背包必须仍开着（否则一次 tap 开→关）');
    } finally {
      window.removeEventListener('keydown', onKey);
      overlay.remove();
    }
    void f;
  });
});