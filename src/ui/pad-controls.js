// src/ui/pad-controls.js — iPad 触屏操控层（2026-12-04）
//
// 设计稿：docs/superpowers/specs/2026-12-04-pad-touch-controls-design.md
//
// 用户诉求：「左下角是上下左右的按钮，右侧是跳的按钮（最大），在右上方是 Ctrl、z、x、c，v
// 5 个按钮」「这些按钮的样式就可以用设置按钮的样式外观，pad 里的按钮大小可以适当的大一些」。
//
// ## 2026-12-10：右上角 Ctrl 按钮已删（用户裁定「ctrl 完全无反应」）
// ctrl+单击的两个动作（激活矿车 / 开关烟花）已整体迁到**徒手单击** ⇒ 修饰键不再存在，
// Pad 上的 Ctrl 按钮随之删除（5 键 → 4 键），`PAD_KEYS` 现在全是点按型。
//
// ## 三条载荷性口径（改任一条都会静默失效）
//
// ① **移动/跳写 `player.keys`**（与键盘同一个 Set，红线 1）——
//    不引入第二份移动状态，`_applyInput()` 一字未改就自动支持触屏。
// ② **Z/X/C/V 派发真实 `KeyboardEvent`** —— 走 `player.js` / `inventory.js` 的既有监听器，
//    自动继承 `!e.repeat`、模态守卫等门；复制一份业务逻辑必然漂移（M7 巢穴踩过同型）。
// ③ **挖/放走 `player.primaryDown/primaryUp/placeBlock`** —— 与鼠标左右键**同一条路径**。
//    Pad 不申请 pointer lock（iPad Safari 没有），也不拆那道守卫。
//    ⚠️ **「挖」不再透传 ctrl**（2026-12-10）：`primaryDown({})` 不带修饰键，
//    ctrl 在 `primaryDown` 开头就早退（死键）。
//
// ## 触屏事件的四个坑（都写进实现了）
//
// · `touch-action:none`：否则 iPad 把拖动读成页面滚动 / 双击缩放，按钮根本收不到 move。
// · `setPointerCapture`：手指滑出按钮范围仍要收到 up，否则键永远留在 keys 里 ⇒ 玩家一直走。
// · `pointercancel` 与 `pointerup` 同一处理：来电 / 系统手势会发 cancel。
// · `preventDefault`：阻止合成的 mousedown/click 再触发一次（双触发）。
//
// ## 与既有 HUD 的避让（只在开启时让位，关闭逐值还原）
//
// · 迷你地图（left 12 / bottom 12，153²）与左下方向键**完全重叠** ⇒ 搬到性能看板下方；
// · 倒影调参坞（right 12 / bottom 12）与右下跳重叠 ⇒ 折叠并上移。
// 两者都改**既有元素的 style**，不改那两个组件自己的默认值（不新增第二份布局权威）。
import {
  PAD_GEOM, PAD_KEYS, PAD_DPAD, PAD_ACTIONS, PAD_JUMP_LABEL, PAD_ROOT_ID,
  padDpadSpan,
} from './pad-controls-config.js';

const STYLE_ID = 'mc-pad-style';

/**
 * 按钮外观 = `#settings-btn`（设置按钮 ⚙）的同一套语言：
 * 半透明黑底 `rgba(0,0,0,.6)` + `2px solid #555` + `4px` 圆角 + 白字 + hover 提亮。
 * 尺寸放大到 60~132px（⚙ 是 33px），满足触屏最小可点边长。
 *
 * ⚠️ 本文件在 JS 模板字面量内，注释里**不得用反引号**包裹标识符
 * （会提前终止模板字符串 —— settings-panel.js 记过两次这个坑）。
 */
const PAD_CSS = `
#${PAD_ROOT_ID} {
  position: fixed; inset: 0; z-index: ${PAD_GEOM.zIndex};
  /* 根节点自身不吃事件：只有按钮可点，空白处留给「拖动转视角」 */
  pointer-events: none; touch-action: none;
  font-family: 'Segoe UI', sans-serif;
}
#${PAD_ROOT_ID} button {
  position: absolute; box-sizing: border-box;
  display: flex; justify-content: center; align-items: center;
  padding: 0; margin: 0;
  background: rgba(0,0,0,0.6); border: 2px solid #555; border-radius: 4px;
  color: #fff; font-family: inherit; font-weight: bold;
  text-shadow: 1px 1px 0 #000;
  cursor: pointer; user-select: none; -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  /* 这两条是载荷性的：缺了 iPad 会把按住拖动读成页面滚动/长按选中 */
  touch-action: none; pointer-events: auto;
  transition: background 0.12s;
}
#${PAD_ROOT_ID} button.mc-pad-held {
  background: rgba(255,255,255,0.28); border-color: #8b8b8b;
}
/* 左下方向键：3×3 十字（四角与中心留空），用 grid 定位而不是四个绝对坐标 */
#${PAD_ROOT_ID} .mc-pad-dpad {
  position: absolute; display: grid;
  grid-template-columns: repeat(3, ${PAD_GEOM.dpad.size}px);
  grid-template-rows: repeat(3, ${PAD_GEOM.dpad.size}px);
  gap: ${PAD_GEOM.dpad.gap}px;
  left: ${PAD_GEOM.dpad.left}px; bottom: ${PAD_GEOM.dpad.bottom}px;
  width: ${padDpadSpan()}px; height: ${padDpadSpan()}px;
  pointer-events: none;
}
#${PAD_ROOT_ID} .mc-pad-dpad button {
  position: relative; width: ${PAD_GEOM.dpad.size}px; height: ${PAD_GEOM.dpad.size}px;
  font-size: 26px;
}
/* 右下跳：圆形，屏上最大（用户「右侧是跳的按钮（最大）」） */
#${PAD_ROOT_ID} .mc-pad-jump {
  right: ${PAD_GEOM.jump.right}px; bottom: ${PAD_GEOM.jump.bottom}px;
  width: ${PAD_GEOM.jump.size}px; height: ${PAD_GEOM.jump.size}px;
  border-radius: 50%; font-size: 30px;
}
/* 跳左侧竖排三个动作键（挖/放/换）—— 从下往上排，最下面那个与跳底对齐 */
#${PAD_ROOT_ID} .mc-pad-action {
  right: ${PAD_GEOM.action.right}px;
  width: ${PAD_GEOM.action.size}px; height: ${PAD_GEOM.action.size}px;
  font-size: 22px;
}
/* 右上四个功能键竖排（Z / X / C / V）—— 2026-12-10 起 Ctrl 已删 */
#${PAD_ROOT_ID} .mc-pad-key {
  right: ${PAD_GEOM.keys.right}px;
  width: ${PAD_GEOM.keys.size}px; height: ${PAD_GEOM.keys.size}px;
  font-size: 18px;
}
`;

/** 幂等注入样式表（同 settings-panel / toast 手法） */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = PAD_CSS;
  document.head.appendChild(s);
}

/**
 * 被 Pad 让位的两个既有 HUD 元素。**只记原值，不改它们的组件默认值。**
 * 关闭时逐值还原 ⇒ 「开→关」与「从没开过」逐位相同。
 *
 * ⚠️ **调参坞的 bottom 是算出来的，不是拍的**（本轮实测踩坑）：
 * 初版写 `bottom:172`（= 跳顶边 156 + 16 缝），但坞宽 232 比跳宽 132 得多，
 * 它的左半会横向跨到**动作键竖排**上；而动作键最上一个（换）的顶边距底
 * = 24 + 2×(66+8) + 66 = **238**。实测 1180×820 下坞占 y 615~648、「挖」占 582~648
 * ⇒ 真重叠。故下界取**动作键竖排顶边 + 16 缝 = 254**（而不是跳顶边）。
 * 上界校验：折叠态坞高实测 **33px** ⇒ 顶边距底 287；右上功能键底边在
 * 720 高时距底 720−444 = **276** ⇒ 留 11px 缝，三个视口均不撞。
 */
const ACTION_COLUMN_HEIGHT =
  PAD_GEOM.action.bottom + PAD_ACTIONS.length * PAD_GEOM.action.size
  + (PAD_ACTIONS.length - 1) * PAD_GEOM.gap;
const DISPLACED = [
  // 迷你地图：左下 → 性能看板下方（看板 top 8 + 约 150 高）
  { id: 'mc-minimap', on: { left: '12px', top: '168px', bottom: 'auto' } },
  // 倒影调参坞：右下 → **动作键竖排上方**（不是跳上方 —— 坞更宽，会跨到动作键）
  { id: 'mc-reflect-dock', on: { bottom: `${ACTION_COLUMN_HEIGHT + 16}px` } },
];

export class PadControls {
  /**
   * @param {HTMLElement} root HUD 容器（`#hud-root`）—— 挂这里 ⇒ Tier 4 像素用例隐藏 HUD 时一并隐藏
   * @param {import('../core/game.js').Game} game 读 `player` / `uiModal` / `settings`
   * @param {{enabled?: boolean}} [opts] 初值（缺省读 `game.settings.padControls`）
   */
  constructor(root, game, opts = {}) {
    ensureStyle();
    this.game = game;
    this.root = root;
    /** 当前是否显示（唯一状态；DOM 的 display 由它派生） */
    this.enabled = false;
    /**
     * 本层按住着的键（`Set<string>`）。
     * ⚠️ **必须自己记一份**：`player.keys` 里还有键盘按下的键，关闭 Pad 时
     * 不能 `keys.clear()` 把玩家真按着的 W 也清掉。
     */
    this._held = new Set();
    /** 按钮表（id → element），dispose 与释放键都按它遍历 */
    this._buttons = new Map();
    /** 让位元素的原始 style 值（关闭时还原） */
    this._displacedPrev = [];
    /** 拖动转视角的状态（挂在 canvas 上，只在开启时装监听） */
    this._look = null;

    this.el = document.createElement('div');
    this.el.id = PAD_ROOT_ID;
    this.el.style.display = 'none';
    root.appendChild(this.el);

    this._buildDpad();
    this._buildJump();
    this._buildActions();
    this._buildKeys();

    this.setEnabled(opts.enabled ?? game.settings?.padControls ?? false);
  }

  /** 建一个按钮并绑定「按住型」或「点按型」事件 */
  _makeButton(id, label, className, style) {
    const b = document.createElement('button');
    b.id = `${PAD_ROOT_ID}-${id}`;
    b.className = className;
    b.textContent = label;
    if (style) b.style.cssText = style;
    // 长按不弹系统菜单（iOS 的「拷贝/查询」气泡会打断操作）
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    this._buttons.set(id, b);
    return b;
  }

  /**
   * 按住型：pointerdown 写键、pointerup/cancel 删键。
   * ⚠️ `setPointerCapture` 不可省：手指滑出按钮后仍要收到 up，否则键粘滞（玩家一直走）。
   */
  _bindHold(b, code) {
    const down = (e) => {
      e.preventDefault();
      if (this.game.uiModal) return;
      try { b.setPointerCapture(e.pointerId); } catch { /* 无头/旧浏览器无此 API */ }
      this._held.add(code);
      this.game.player?.keys.add(code);
      b.classList.add('mc-pad-held');
    };
    const up = (e) => {
      e.preventDefault();
      this._release(code, b);
    };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  }

  /** 释放一个按住键（只删自己记的那份，不动键盘按下的其它键） */
  _release(code, b) {
    if (!this._held.has(code)) return;
    this._held.delete(code);
    this.game.player?.keys.delete(code);
    b?.classList.remove('mc-pad-held');
  }

  /**
   * 点按型：派发**真实** keydown + keyup（与键盘同路径）。
   * ⚠️ 必须配对派发 keyup：`player.js` 的 onKeyDown 会 `keys.add(e.code)`，
   * 只发 down 会让 KeyX 永久留在 keys 里（虽然 X 的动作靠 !repeat 不重触发，
   * 但残留键会污染后续的 keys 判据与模态清空语义）。
   *
   * ☠️☠️ **合成 click 必须吃掉，否则 Z 键当场自关**（本轮实测定位）：
   * 触屏 tap 会在 pointerup 后补发一个 `click`，它的目标是 **命中的元素**。
   * Z 的 keydown 已经把背包开成 `position:fixed; inset:0` 的全屏遮罩，
   * 于是那个 click 落在**遮罩本体**上 ⇒ `inventory.js:149` 的「点空白处关闭」
   * 当场把它关掉。实测时序：toggle→open（keydown）→ close（遮罩 click），
   * 一次 tap 后 `isOpen` 恒 false。`pointerdown` 里的 preventDefault **拦不住它**
   *（触屏的 click 由 touch 序列合成，不听 pointer 的 cancel）⇒ 必须在 click 上再拦一道。
   * ⚠️ `stopPropagation` 也要：遮罩的监听在祖先上，只 preventDefault 不够。
   */
  _bindTap(b, code) {
    const fire = (e) => {
      e.preventDefault();
      b.classList.add('mc-pad-held');
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
      b.classList.remove('mc-pad-held');
    };
    b.addEventListener('pointerdown', fire);
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    b.addEventListener('click', swallow);
    b.addEventListener('pointerup', swallow);
    b.addEventListener('touchend', swallow);
  }

  _buildDpad() {
    const grid = document.createElement('div');
    grid.className = 'mc-pad-dpad';
    for (const d of PAD_DPAD) {
      const b = this._makeButton(d.id, d.label, '', `grid-row:${d.row};grid-column:${d.col};`);
      this._bindHold(b, d.code);
      grid.appendChild(b);
    }
    this.el.appendChild(grid);
  }

  _buildJump() {
    // 跳 = Space（地面 jump / 飞行升 / 梯子上爬，全由 _applyInput 分流）
    const b = this._makeButton('jump', PAD_JUMP_LABEL, 'mc-pad-jump');
    this._bindHold(b, 'Space');
    this.el.appendChild(b);
  }

  _buildActions() {
    const n = PAD_ACTIONS.length;
    PAD_ACTIONS.forEach((a, i) => {
      // 从下往上排：dig 最下（与跳底对齐），cycle 最上
      const bottom = PAD_GEOM.action.bottom + (n - 1 - i) * (PAD_GEOM.action.size + PAD_GEOM.gap);
      const b = this._makeButton(a.id, a.label, 'mc-pad-action', `bottom:${bottom}px;`);
      if (a.id === 'dig') {
        const down = (e) => {
          e.preventDefault();
          if (this.game.uiModal) return;
          try { b.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
          b.classList.add('mc-pad-held');
          // ☠️ **不得再透传 ctrl**（2026-12-10 用户裁定）：ctrl 已是死键，
          // 且 Pad 上的 Ctrl 按钮已删 ⇒ 直接不带修饰键调（与鼠标无修饰键左键同一条）。
          this.game.player?.primaryDown({});
        };
        const up = (e) => {
          e.preventDefault();
          b.classList.remove('mc-pad-held');
          this.game.player?.primaryUp();
        };
        b.addEventListener('pointerdown', down);
        b.addEventListener('pointerup', up);
        b.addEventListener('pointercancel', up);
      } else if (a.id === 'place') {
        this._bindTapAction(b, () => this.game.player?.placeBlock());
      } else {
        this._bindTapAction(b, () => { void this.game.player?.cycleWeapon(); });
      }
      this.el.appendChild(b);
    });
  }

  /** 一次性动作按钮（放 / 换）：按下即执行一次，抬起只复位观感 */
  _bindTapAction(b, fn) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.game.uiModal) return;
      b.classList.add('mc-pad-held');
      fn();
    });
    const up = (e) => { e.preventDefault(); b.classList.remove('mc-pad-held'); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  }

  _buildKeys() {
    PAD_KEYS.forEach((k, i) => {
      const top = PAD_GEOM.keys.top + i * (PAD_GEOM.keys.size + PAD_GEOM.gap);
      const b = this._makeButton(k.id, k.label, 'mc-pad-key', `top:${top}px;`);
      if (k.hold) this._bindHold(b, k.code);
      else this._bindTap(b, k.code);
      this.el.appendChild(b);
    });
  }

  /**
   * 显示 / 隐藏（面板开关与启动都走这里）。
   * ⚠️ **关闭必须释放自己按住的键**：否则关开关那一瞬玩家还在往前走（粘滞）。
   * @param {boolean} enabled
   */
  setEnabled(enabled) {
    const on = !!enabled;
    if (on === this.enabled) return;
    this.enabled = on;
    this.el.style.display = on ? '' : 'none';
    if (on) {
      this._displaceHud();
      this._bindLook();
    } else {
      this._releaseAll();
      this._restoreHud();
      this._unbindLook();
    }
  }

  /** 释放本层按住的全部键（关闭 / dispose 时调） */
  _releaseAll() {
    for (const code of [...this._held]) {
      this._held.delete(code);
      this.game.player?.keys.delete(code);
    }
    for (const b of this._buttons.values()) b.classList.remove('mc-pad-held');
  }

  /** 让位：把与 Pad 重叠的两个既有 HUD 挪开（记下原值以便还原） */
  _displaceHud() {
    this._displacedPrev = [];
    for (const d of DISPLACED) {
      const el = document.getElementById(d.id);
      if (!el) continue;
      const prev = {};
      for (const [k, v] of Object.entries(d.on)) {
        prev[k] = el.style[k];
        el.style[k] = v;
      }
      this._displacedPrev.push({ el, prev });
    }
    // 调参坞折叠：只留标题条，避免它展开后仍压住跳按钮。
    // ⚠️ **走组件自己的 `setFolded` 而不是直接改 class**：它同时同步 `_folded` 与
    // 折叠图标文案（+/−）。只改 class 会漂出「图标说 − 而面板是折叠的」，
    // 且玩家点一下标题条会因 `_folded` 与实际不符而反向。
    // ⚠️ **它本来就默认折起**（用户 2026-11-18 裁定）⇒ 常态下这里是 no-op，
    // 只在玩家自己展开过它时才真的折起；关闭时按原状态还原（不强关玩家的展开）。
    const dock = this.game._reflectDock;
    if (dock) {
      this._dockFoldedPrev = dock._folded;
      dock.setFolded(true);
    }
  }

  /** 还原：逐值写回原 style（「开→关」与「从没开过」逐位相同） */
  _restoreHud() {
    for (const { el, prev } of this._displacedPrev) {
      for (const [k, v] of Object.entries(prev)) el.style[k] = v;
    }
    this._displacedPrev = [];
    const dock = this.game._reflectDock;
    if (dock && this._dockFoldedPrev !== undefined) dock.setFolded(this._dockFoldedPrev);
    this._dockFoldedPrev = undefined;
  }

  /**
   * 拖动空白画面转视角（iPad 没有 pointer lock 与 movementX/Y）。
   *
   * ⚠️ **只认 `pointerType === 'touch'`**：鼠标路径一字不动（它有 pointer lock 那条）。
   * ⚠️ 监听挂 **canvas**，不挂本层根节点 —— 根节点 `pointer-events:none`，
   * 挂它上面收不到空白处的拖动。
   */
  _bindLook() {
    const canvas = this.game.player?.canvas ?? this.game.canvas;
    if (!canvas || this._look) return;
    const state = { id: null, x: 0, y: 0 };
    const down = (e) => {
      if (e.pointerType !== 'touch' || this.game.uiModal) return;
      state.id = e.pointerId; state.x = e.clientX; state.y = e.clientY;
    };
    const move = (e) => {
      if (state.id !== e.pointerId) return;
      const dx = e.clientX - state.x, dy = e.clientY - state.y;
      state.x = e.clientX; state.y = e.clientY;
      this.game.player?.applyLook(dx, dy);
    };
    const up = (e) => { if (state.id === e.pointerId) state.id = null; };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    // 拖动期间禁掉浏览器的滚动/缩放手势（只在本层开启时改，关闭还原）
    this._canvasTouchActionPrev = canvas.style.touchAction;
    canvas.style.touchAction = 'none';
    this._look = { canvas, down, move, up };
  }

  _unbindLook() {
    if (!this._look) return;
    const { canvas, down, move, up } = this._look;
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
    canvas.style.touchAction = this._canvasTouchActionPrev ?? '';
    this._canvasTouchActionPrev = undefined;
    this._look = null;
  }

  /** 摘 DOM + 释放键 + 摘 canvas 监听 + 还原被让位的 HUD */
  dispose() {
    this._releaseAll();
    this._unbindLook();
    this._restoreHud();
    this.el.remove();
    this._buttons.clear();
  }
}