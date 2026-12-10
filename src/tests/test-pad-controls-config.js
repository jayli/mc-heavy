// src/tests/test-pad-controls-config.js — Pad 触屏操控层的**纯数据/纯函数**契约（2026-12-04）
//
// 设计稿：docs/superpowers/specs/2026-12-04-pad-touch-controls-design.md
//
// 本文件 three-free / DOM-free ⇒ 进 `UNIT_NODE_SAFE`（Node 快档可跑）。
// DOM 与真实触摸接线在 `test-pad-controls.js`（浏览器档）与 `tests/pad-controls.spec.mjs`。
//
// ⚠️ **判据钉的是「关系」不是「字面值」**（testing-policy §3.2）：
//   · 按键顺序钉「≡ 用户给的 Ctrl/Z/X/C/V」——顺序错了是静默的（按钮在、按了没反应）；
//   · 方向映射钉「上→KeyW / 下→KeyS / 左→KeyA / 右→KeyD」——错位的形态是「按上往左走」；
//   · 「跳最大」钉**严格大于其余每一个按钮**，不写 `toBe(132)`（改尺寸不该弄红它）；
//   · 视角灵敏度钉**与 player.js 鼠标路径同源**（读源码），防第二份漂移的常量。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import {
  PAD_GEOM, PAD_KEYS, PAD_DPAD, PAD_ACTIONS, PAD_JUMP_LABEL,
  PAD_ROW_TITLE, PAD_LABELS, PAD_LOOK_SENSITIVITY,
  padLookDelta, padDpadSpan, padKeysColumnHeight, padJumpIsLargest,
} from '../ui/pad-controls-config.js';
import { DEFAULT_SETTINGS, resolveSettings } from '../ui/settings.js';
import { HOTBAR_SIZE } from '../player/hotbar-items.js';

/** 读源码（Node 与浏览器两侧同口径，照 test-enemy-arrow-bearing.js 手法） */
async function readSource(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window === 'undefined') {
    return (await import('node:fs')).readFileSync(url, 'utf8');
  }
  return (await fetch(url)).text();
}

test('Pad 按键表：顺序与键码 ≡ 用户给的 Z / X / C / V（Ctrl 键已删）', () => {
  // 2026-12-10 用户裁定：ctrl+单击整体迁到徒手单击 ⇒ ctrl 是死键，Pad 上的 Ctrl 按钮删除。
  assertDeepEqual(PAD_KEYS.map((k) => k.label), ['Z', 'X', 'C', 'V'],
    '顺序是用户 2026-12-04 指定的（Ctrl 已删，不得重排其余四个）');
  assertDeepEqual(PAD_KEYS.map((k) => k.code),
    ['KeyZ', 'KeyX', 'KeyC', 'KeyV'],
    '键码必须与 player.js / inventory.js 真实绑定的 e.code 一致');
  // ☠️ **不得再有 ControlLeft**：留着它就是「按着 ctrl 点挖」仍透传修饰键，
  // 而 `primaryDown` 已在 ctrl 时早退 ⇒ 那个按钮变成一个什么都不做的死按钮。
  assertTrue(!PAD_KEYS.some((k) => k.code === 'ControlLeft'),
    'Ctrl 按钮必须已删除（ctrl 已是死键）');
  // 四个都是**一次性动作**（点按型）：做成按住会以键盘重复率连刷实体 / 连开背包。
  for (const k of PAD_KEYS) {
    assertEqual(k.hold, false, `${k.label} 必须是点按型（一次性动作）`);
  }
});

test('Pad 方向键：四向映射到 WASD，且落在 3×3 十字的四个正位', () => {
  const byId = Object.fromEntries(PAD_DPAD.map((d) => [d.id, d]));
  assertEqual(byId.up.code, 'KeyW', '上 = 前进');
  assertEqual(byId.down.code, 'KeyS', '下 = 后退');
  assertEqual(byId.left.code, 'KeyA', '左 = 左移');
  assertEqual(byId.right.code, 'KeyD', '右 = 右移');
  // 十字布局：上/下同一列（中列），左/右同一行（中行）
  assertEqual(byId.up.col, byId.down.col, '上下必须同列');
  assertEqual(byId.left.row, byId.right.row, '左右必须同行');
  assertEqual(byId.up.col, 2, '中列');
  assertEqual(byId.left.row, 2, '中行');
  assertTrue(byId.up.row < byId.down.row, '上在下之上');
  assertTrue(byId.left.col < byId.right.col, '左在右之左');
  assertEqual(PAD_DPAD.length, 4, '只有四个方向（中心与四角留空）');
});

test('Pad 几何：跳按钮严格最大（用户「右侧是跳的按钮（最大）」）', () => {
  assertTrue(padJumpIsLargest(), '跳必须比方向键/动作键/功能键都大');
  const others = [PAD_GEOM.dpad.size, PAD_GEOM.action.size, PAD_GEOM.keys.size];
  for (const s of others) {
    assertTrue(PAD_GEOM.jump.size > s, `跳 ${PAD_GEOM.jump.size} 必须 > ${s}`);
  }
  // 触屏最小可点面积（Apple HIG 44pt）：任何一个按钮都不得小于它
  for (const s of [...others, PAD_GEOM.jump.size]) {
    assertTrue(s >= 44, `触屏按钮 ${s}px 不得小于 44px 最小可点边长`);
  }
});

test('Pad 几何：派生尺寸与常量一致（不写第二份算式）', () => {
  assertEqual(padDpadSpan(), PAD_GEOM.dpad.size * 3 + PAD_GEOM.dpad.gap * 2,
    '十字外接边长 = 3 格 + 2 缝');
  assertEqual(padKeysColumnHeight(),
    PAD_GEOM.keys.size * PAD_KEYS.length + PAD_GEOM.gap * (PAD_KEYS.length - 1),
    '功能键竖排总高 = 格数 + 缝（Ctrl 删除后自动变 4 格 + 3 缝）');
});

test('Pad 层级：58 嵌在红闪 56 与设置按钮 60 之间，且绝不 100+', () => {
  assertTrue(PAD_GEOM.zIndex > 56, '必须高于受伤红闪/回血绿边 56（否则被半透明色带盖住）');
  assertTrue(PAD_GEOM.zIndex < 60, '必须低于设置按钮 60（⚙ 永远可点，否则关不掉 Pad）');
  assertTrue(PAD_GEOM.zIndex < 100, '绝不得取 100+（会盖掉 WebGPU 启动失败遮罩）');
});

test('Pad 布局：功能键竖排在 ⚙ 下方，且与右下跳按钮不重叠（1280×720 / 1024×768）', () => {
  // ⚙ 的既有几何（settings-panel.js #settings-btn）：top 66 / height 33 ⇒ 底边 99
  const SETTINGS_BTN_BOTTOM = 66 + 33;
  assertTrue(PAD_GEOM.keys.top > SETTINGS_BTN_BOTTOM,
    '功能键顶边必须在 ⚙ 底边之下（否则压住设置按钮）');
  for (const [w, h] of [[1280, 720], [1024, 768], [1180, 820]]) {
    const keysBottom = PAD_GEOM.keys.top + padKeysColumnHeight();
    const jumpTop = h - PAD_GEOM.jump.bottom - PAD_GEOM.jump.size;
    assertTrue(keysBottom < jumpTop,
      `${w}×${h}：功能键底边 ${keysBottom} 必须在跳顶边 ${jumpTop} 之上`);
    // 方向键右缘不得压到居中的快捷栏（10 格 ≈ 460px，居中）
    const dpadRight = PAD_GEOM.dpad.left + padDpadSpan();
    const hotbarLeft = w / 2 - (HOTBAR_SIZE * 44 + 44 + 8 + 12) / 2;
    assertTrue(dpadRight < hotbarLeft,
      `${w}×${h}：方向键右缘 ${dpadRight} 必须在快捷栏左缘 ${hotbarLeft.toFixed(0)} 之左`);
    // 动作键竖排在跳左侧，两者不得重叠
    const actionRight = w - PAD_GEOM.action.right;
    const jumpLeft = w - PAD_GEOM.jump.right - PAD_GEOM.jump.size;
    assertTrue(actionRight <= jumpLeft,
      `${w}×${h}：动作键右缘 ${actionRight} 不得越过跳左缘 ${jumpLeft}`);
  }
});

test('Pad 视角：与鼠标同源灵敏度，且 pitch 钳制与 player.js 逐字一致', async () => {
  // 鼠标路径：yaw -= movementX * 0.002；pitch -= movementY * 0.002，钳 ±(π/2 − 0.01)
  const src = await readSource('../player/player.js');
  assertTrue(src.includes(`e.movementX * ${PAD_LOOK_SENSITIVITY}`),
    `PAD_LOOK_SENSITIVITY=${PAD_LOOK_SENSITIVITY} 必须与 player.js 鼠标灵敏度同值（防第二份常量漂移）`);
  assertTrue(src.includes(`e.movementY * ${PAD_LOOK_SENSITIVITY}`), '垂直灵敏度同源');

  const r = padLookDelta(100, 50, 1, 0);
  assertTrue(Math.abs(r.yaw - (1 - 100 * PAD_LOOK_SENSITIVITY)) < 1e-12, 'yaw -= dx·S');
  assertTrue(Math.abs(r.pitch - (0 - 50 * PAD_LOOK_SENSITIVITY)) < 1e-12, 'pitch -= dy·S');

  // 钳制：拖到天顶/地底也不得翻过头（与 onMouseMove 同一上限）
  const limit = Math.PI / 2 - 0.01;
  assertTrue(padLookDelta(0, -100000, 0, 0).pitch <= limit, 'pitch 上限');
  assertTrue(padLookDelta(0, 100000, 0, 0).pitch >= -limit, 'pitch 下限');
  // 零位移必须逐位不变（否则静止手指会缓慢漂移）
  const idle = padLookDelta(0, 0, 0.7, -0.3);
  assertEqual(idle.yaw, 0.7, '零位移 yaw 不变');
  assertEqual(idle.pitch, -0.3, '零位移 pitch 不变');
});

test('Pad 动作键：挖 / 放 / 换三项，跳有独立文案', () => {
  assertDeepEqual(PAD_ACTIONS.map((a) => a.id), ['dig', 'place', 'cycle'],
    '三个动作 = 鼠标左键 / 右键 / R 键（Pad 上没有这三个物理输入）');
  for (const a of PAD_ACTIONS) assertTrue(a.label.length > 0, '文案不得为空（空字按钮是静默缺陷）');
  assertTrue(PAD_JUMP_LABEL.length > 0, '跳文案不得为空');
});

test('Pad 面板开关：标题与两档文案（与 TNT/枪械同盒的第三列）', () => {
  assertEqual(PAD_ROW_TITLE, 'Pad 操作', '用户 2026-12-04 指定的标题');
  assertDeepEqual(PAD_LABELS, ['关闭', '开启'], '与同盒另两组同文案');
});

test('settings: padControls 默认关，存储/URL 均可覆盖，旧存档无需迁移', () => {
  assertEqual(DEFAULT_SETTINGS.padControls, false,
    '默认关：桌面玩家不该看到一屏按钮，且既有 Tier 4 像素基线都在无 Pad 下标定');
  assertEqual(resolveSettings(null, new URLSearchParams('')).padControls, false);
  // 旧存档（无版本号、无该字段）→ 自然回落默认，不靠 migrateStored
  assertEqual(resolveSettings({ viewDistance: 4 }, new URLSearchParams('')).padControls, false,
    '旧存档缺字段 → 回落默认');
  assertEqual(resolveSettings({ viewDistance: 4, fogColor: false }, new URLSearchParams('')).padControls,
    false, 'v1 旧存档（会被迁移的那一类）同样回落默认');
  // 存储
  assertEqual(resolveSettings({ padControls: true }, new URLSearchParams('')).padControls, true);
  // URL 优先于存储（与 ?guns / ?tntDamage 同口径：只有 '1' 才开）
  assertEqual(resolveSettings({ padControls: true }, new URLSearchParams('pad=0')).padControls, false);
  assertEqual(resolveSettings({ padControls: false }, new URLSearchParams('pad=1')).padControls, true);
  // 非布尔脏值一律回落默认（不得让 UI 停在非法态）
  for (const bad of ['true', 1, null, 'yes']) {
    assertEqual(resolveSettings({ padControls: bad }, new URLSearchParams('')).padControls, false,
      `非法存储值 ${JSON.stringify(bad)} 回落默认`);
  }
});