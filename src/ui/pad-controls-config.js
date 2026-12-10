// src/ui/pad-controls-config.js — iPad 触屏操控层的**几何 / 键表 / 视角**单一权威（2026-12-04）
//
// 设计稿：docs/superpowers/specs/2026-12-04-pad-touch-controls-design.md
//
// **three-free / DOM-free**（照 render/light-tuning-config.js 与 ui/minimap-regions.js 的既有口径）：
// 只有数字、数组与纯函数 ⇒ Node 快档可跑单测，也不会把渲染层依赖传染进 UI。
// DOM 与事件绑定在 `ui/pad-controls.js`，它只消费本表，不另写一份尺寸/键码。
//
// ## 用户诉求（2026-12-04 原话）
// 「左下角是上下左右的按钮，右侧是跳的按钮（最大），在右上方是 Ctrl、z、x、c，v 5 个按钮」
// 「这些按钮的样式就可以用设置按钮的样式外观，pad 里的按钮大小可以适当的大一些」
//
// ⇒ 三条载荷性约束：
//   ① 方向键**左下**、跳**右下且最大**、功能键**右上**（2026-12-10 起 4 个：Ctrl 键已删）；
//   ② 外观沿用 `#settings-btn`（半透明黑底 + 2px #555 边 + 4px 圆角 + 白字）；
//   ③ 尺寸比 ⚙（33px）大一档 —— 触屏最小可点边长 44px（Apple HIG），故全部 ≥ 60px。

/**
 * 几何常量（CSS px）。**唯一权威**：DOM 建按钮与单测判据都读它。
 *
 * ⚠️ 数值是在 1280×720（Playwright 默认）与 1024×768 / 1180×820（iPad 横竖屏）
 * 三种视口下算过避让的，不是随手取的：
 *   · 功能键竖排底边 = 112 + 332 = 444 < 跳顶边（720 − 24 − 132 = 564）⇒ 不重叠；
 *   · 方向键右缘 = 16 + 234 = 250 < 快捷栏左缘（居中 10 格 ≈ 460 宽 ⇒ 1280 下 410）；
 *   · 动作键右缘 = w − 168 ≤ 跳左缘 = w − 20 − 132 = w − 152 ⇒ 留 16px 缝。
 * 改任何一个值都要重跑 `test-pad-controls-config.js` 的避让用例（它按三个视口算）。
 */
export const PAD_GEOM = Object.freeze({
  /**
   * z-index = 58。
   *
   * ⚠️ 改这里必须重核 AGENTS.md 的「UI 层级不等式」：
   * hotbar 40 < 迷你地图 45 < 坐标/性能面板 50 = 血心 50 < 屏外箭头 52 < 伤害数字 55
   * < 受伤红闪/回血绿边 56 < **Pad 操控 58** < 设置按钮 60 < 设置面板 70 < 背包 80
   * < 背包 hover 浮层 85 < toast 90 < 启动 loading 95 < 启动错误遮罩 100。
   *
   * 为什么取 58：它是**可交互控件**，必须压过一切半透明反馈色带（56），
   * 否则受伤红闪时按钮被染红盖住；又必须**低于设置按钮 60** —— ⚙ 是关掉 Pad 的唯一入口，
   * 被 Pad 盖住就再也关不掉了。**不得取 100+**（会盖掉 WebGPU 启动失败遮罩）。
   */
  zIndex: 58,
  /** 按钮之间的通用间隙 */
  gap: 8,
  /** 左下方向键：3×3 十字（四角与中心留空），单格边长 74 */
  dpad: Object.freeze({ size: 74, gap: 6, left: 16, bottom: 16 }),
  /** 右下跳：圆形，直径 132 —— **屏上最大**（用户明确要求） */
  jump: Object.freeze({ size: 132, right: 20, bottom: 24 }),
  /** 跳左侧竖排的三个动作键（挖/放/换），边长 66 */
  action: Object.freeze({ size: 66, right: 168, bottom: 24 }),
  /** 右上功能键竖排，边长 60；top 112 在 ⚙（top 66 + 高 33 = 底边 99）之下 */
  keys: Object.freeze({ size: 60, right: 12, top: 112 }),
});

/**
 * 右上四个功能键（**顺序即用户给的顺序**：z、x、c、v）。
 *
 * ## 2026-12-10：Ctrl 键已删除（用户裁定「ctrl 完全无反应」）
 * 原先的 Ctrl 按钮是 `player.js` 的 `digBlock({ctrl})` 修饰键入口（激活矿车 / 开关烟花）。
 * ctrl+单击的两个动作已整体迁到**徒手单击** ⇒ 修饰键不再存在，Pad 上的 Ctrl 按钮**删掉**
 * （右上角 5 键 → 4 键）。键盘的 ControlLeft 仍然能按（浏览器里无害），只是不再有任何效果。
 *
 * `code` 必须与真实键盘绑定的 `e.code` 逐字一致：
 *   · `KeyZ` —— `ui/inventory.js` 的背包 toggle；
 *   · `KeyX` / `KeyC` / `KeyV` —— `player.js` 的丧尸 / 士兵 / 苦力怕生成入口。
 *
 * ⚠️ **四个都是点按型**（`hold: false`）：做成按住会以键盘重复率连刷实体 / 连开背包。
 * ⚠️ **`PAD_KEYS` 现在全是点按型** ⇒ `pad-controls.js` 的 `k.hold` 分支仍保留
 * （它同时服务方向键与跳的 `_bindHold`），但本表里不再有 `hold: true` 的项。
 */
export const PAD_KEYS = Object.freeze([
  Object.freeze({ id: 'z', label: 'Z', code: 'KeyZ', hold: false }),
  Object.freeze({ id: 'x', label: 'X', code: 'KeyX', hold: false }),
  Object.freeze({ id: 'c', label: 'C', code: 'KeyC', hold: false }),
  Object.freeze({ id: 'v', label: 'V', code: 'KeyV', hold: false }),
]);

/**
 * 左下方向键。**映射到 WASD 而不是方向键**：两套在 `_applyInput` 里等价，
 * 选 WASD 是因为它同时被梯子攀爬（`k.has('KeyW')`）消费 ⇒ 贴梯子按「上」能爬。
 *
 * `row`/`col` 是 3×3 网格坐标（1..3），中心 (2,2) 与四角留空。
 */
export const PAD_DPAD = Object.freeze([
  Object.freeze({ id: 'up', label: '▲', code: 'KeyW', row: 1, col: 2 }),
  Object.freeze({ id: 'left', label: '◀', code: 'KeyA', row: 2, col: 1 }),
  Object.freeze({ id: 'right', label: '▶', code: 'KeyD', row: 2, col: 3 }),
  Object.freeze({ id: 'down', label: '▼', code: 'KeyS', row: 3, col: 2 }),
]);

/**
 * 跳左侧的三个动作键 —— **Pad 上没有鼠标左右键与 R 键**，故必须补这三个入口。
 * 这是实现方的判断（用户只点名了方向/跳/五键），不是用户要求，故尺寸明显小于跳。
 *
 *   · dig   = 鼠标左键（徒手挖 / 持枪射击，按住连发）
 *   · place = 鼠标右键（放方块）
 *   · cycle = R 键（循环切武器）
 */
export const PAD_ACTIONS = Object.freeze([
  Object.freeze({ id: 'dig', label: '挖' }),
  Object.freeze({ id: 'place', label: '放' }),
  Object.freeze({ id: 'cycle', label: '换' }),
]);

/** 跳按钮文案（用户口语「跳」） */
export const PAD_JUMP_LABEL = '跳';

/** 设置面板里那一组的标题（用户 2026-12-04 原话「Pad操作」，排版加一个空格） */
export const PAD_ROW_TITLE = 'Pad 操作';
/** 两档文案：与同盒的「TNT 破坏」「枪械破坏」逐字一致 */
export const PAD_LABELS = Object.freeze(['关闭', '开启']);

/** 根节点 id（spec 与单测靠它定位；勿改名） */
export const PAD_ROOT_ID = 'mc-pad';

/**
 * 视角灵敏度（弧度/CSS px）。
 *
 * ⚠️ **必须与 `player.js` 的 `onMouseMove` 同值**（那里是 `e.movementX * 0.002`）。
 * 单测读 player.js 源码钉住这条同源关系 —— 写成两个独立常量就会漂移出
 * 「鼠标转得快、手指转得慢」这种没人会去查的手感差异。
 */
export const PAD_LOOK_SENSITIVITY = 0.002;

/** pitch 上限（与 `player.js` 的 `Math.PI / 2 - 0.01` 逐字一致，防万向锁/射线退化） */
const PITCH_LIMIT = Math.PI / 2 - 0.01;

/**
 * 手指拖动 → 新的 yaw/pitch（纯函数）。
 *
 * 符号与鼠标路径**逐字一致**：`yaw -= dx·S`、`pitch -= dy·S`
 * （手指往右拖 = 视角往右转 = yaw 减小，与鼠标 movementX 同向）。
 *
 * @param {number} dx 本次位移（CSS px，右为正）
 * @param {number} dy 本次位移（CSS px，下为正）
 * @param {number} yaw 当前 yaw @param {number} pitch 当前 pitch
 * @returns {{yaw:number, pitch:number}}
 */
export function padLookDelta(dx, dy, yaw, pitch) {
  const p = pitch - dy * PAD_LOOK_SENSITIVITY;
  return {
    yaw: yaw - dx * PAD_LOOK_SENSITIVITY,
    pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p)),
  };
}

/** 方向键十字的外接边长（3 格 + 2 缝）。DOM 布局与避让判据共用。 */
export function padDpadSpan() {
  return PAD_GEOM.dpad.size * 3 + PAD_GEOM.dpad.gap * 2;
}

/** 右上功能键竖排总高（格数 + 缝）。 */
export function padKeysColumnHeight() {
  return PAD_GEOM.keys.size * PAD_KEYS.length + PAD_GEOM.gap * (PAD_KEYS.length - 1);
}

/**
 * 「跳是不是屏上最大的按钮」—— 用户要求「右侧是跳的按钮（最大）」。
 * 判据写成**关系式**而不是 `size === 132`：改尺寸不该弄红它，退化才该。
 * @returns {boolean}
 */
export function padJumpIsLargest() {
  const j = PAD_GEOM.jump.size;
  return j > PAD_GEOM.dpad.size && j > PAD_GEOM.action.size && j > PAD_GEOM.keys.size;
}