// src/tests/test-view-bob.js — 跑动视角晃动 + 第一人称手臂（Tier 1）
//
// 覆盖：Bob 的移动/全速判据、静止归零、相位关系、帧率无关性；
// ViewArm（**v3.46 整体照抄 OpusCraft / vanilla**）的几何与 UV 契约、
// 11 步变换链的**相机空间锚点**、挥动编排、步态 bob、显隐规则。
//
// ⚠️ **判据不落在欧拉角上**：变换链是 11 步右乘复合，`mesh.rotation` 是 decompose
// 出来的等价欧拉角（随旋转序变化，同一姿态有多种表示）—— 钉它等于钉一个派生量。
//
// 派生量一律从**冻结常量**算出（`VIEW_ARM` / `BOB` / `VIEW_BOB`）；
// 而**上游字面量（几何尺寸 / UV 矩形 / 时长）反过来必须写死**，不从被测常量派生
//（docs/testing-policy.md §2.7 第 7 类：抄同一个值会让注入缺陷时断言恒真）。
import * as THREE from 'three';
import { test } from './runner.js';
import {
  assertEqual, assertFalse, assertTrue, assertNotEqual, assertNotNull,
  assertUndefined, AssertionError,
} from './assert.js';
import { BOB, ViewBob } from '../player/view-bob.js';
import {
  VIEW_ARM, ViewArm, ARM_POSE, PLAYER_SKIN_UV, armPoseMatrix,
} from '../render/view-arm.js';
import { VIEW_BOB } from '../render/view-bob-config.js';
import { PickaxeView } from '../render/pickaxe-view.js';
import { MaceView } from '../render/mace-view.js';
import { MACE_SWING_SECONDS } from '../player/weapons/weapon-catalog.js';

/**
 * 视图缩放（v3.60）—— **字面量写死，不从 `VIEW_ARM.viewScale` 派生**
 *（policy §2.7 第 7 类：抄被测常量会让「改成 1」的注入恒真）。
 *
 * 用户 2026-11-30 裁定档位：手臂在**世界空间**缩到 0.35 倍，
 * 而**屏幕呈现逐像素不变**（透视投影下 `S(s)·M` 与 `M` 成像恒等）。
 */
const VIEW_SCALE = 0.35;

/** 玩家 AABB 半宽（`player/physics.js` 的 `PLAYER_WIDTH = 0.6`）—— 眼到墙面的最近距离 */
const PLAYER_HALF_WIDTH = 0.3;
/** 主相机近平面（`core/game.js` 的 `PerspectiveCamera(73, 1, 0.1, …)`） */
const CAMERA_NEAR = 0.1;

/**
 * 把 mesh 的实际姿态还原成矩阵，并取**真实几何**全部 48 顶点的相机空间 z 范围。
 * ⚠️ 不用盒 8 角近似：袖子外扩 0.25px 让真实极值比盒角更靠外（实测差 0.023 格）。
 */
function geometryZRange(arm) {
  const m = new THREE.Matrix4().compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
  const pos = arm.mesh.geometry.attributes.position;
  const v = new THREE.Vector3();
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m);
    zMin = Math.min(zMin, v.z);
    zMax = Math.max(zMax, v.z);
  }
  return { zMin, zMax };
}

/**
 * 把 ViewArm 驱到指定 (swing, equip, bob) 状态。
 *
 * ☠️ **不能直写 `arm.swingProgress`**（本轮实测踩到）：`update()` 会从
 * `swingElapsed` **重算** swingProgress，而它初值是时长（=不在挥动）
 * ⇒ 直写后任何 update 都把它刷回 1，于是所有采样点都是静止姿态
 * ⇒ 「屏幕恒等」与「穿模扫描」两条全变成在测同一个姿态（假结论）。
 * 正解：写 `swingElapsed = swing × 时长`（这是 update 真正读的量）。
 */
function driveArm(arm, swing, equip, bobPhase, bobAmp) {
  arm.drawProgress = 1 - Math.sqrt(equip);
  arm.swingElapsed = swing * VIEW_ARM.swingDuration;
  arm.update(0, { bobPhase, bobAmp });
}

/** 贴墙时的穿模深度（格）：玩家贴到墙面时眼睛离墙 0.3，手臂比它更远的部分即穿进墙里 */
function wallPenetration(zMin) {
  return Math.max(0, -zMin - PLAYER_HALF_WIDTH);
}

/** 相机空间点 → 屏幕像素（fov 73 / 1280×720，与真游戏页同口径） */
const PROBE_W = 1280;
const PROBE_H = 720;
const PROBE_TAN = Math.tan((73 / 2) * Math.PI / 180);
const PROBE_ASPECT = PROBE_W / PROBE_H;
function toScreen(v) {
  return [
    ((v.x / (-v.z * PROBE_TAN * PROBE_ASPECT)) + 1) / 2 * PROBE_W,
    (1 - v.y / (-v.z * PROBE_TAN)) / 2 * PROBE_H,
  ];
}

/** 浮点比较（sin/cos 与指数收敛无法精确等于字面量） */
function assertClose(actual, expected, tolerance, message = '') {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new AssertionError(
      `${message ? message + ': ' : ''}Expected ~${expected} (±${tolerance}), got ${actual}`);
  }
}

/**
 * 跑 n 帧。
 * @param {ViewBob} bob
 * @param {number} dt 秒
 * @param {number} n
 * @param {{dx?:number, dz?:number, input?:number}} [motion]
 *        `dx/dz` = 本帧**实际**位移；`input` = 玩家意图水平速度（格/秒）。
 *        缺省时按「全速顺畅移动」构造（实际位移 = 意图速度 × dt）。
 */
function run(bob, dt, n, motion = {}) {
  const speed = motion.input ?? 8;
  const dx = motion.dx ?? speed * dt;
  const dz = motion.dz ?? 0;
  for (let i = 0; i < n; i++) bob.update(dt, { dx, dz, inputSpeed: speed });
}

function makeArm() {
  const camera = new THREE.PerspectiveCamera();
  const arm = new ViewArm({ camera });
  return { camera, arm };
}

// ------------------------------------------------------------------ Bob

test('view-bob: 静止（无位移）时偏移恒 0 且相位归零', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 60, { dx: 0, dz: 0, input: 0 });
  assertEqual(bob.offset.x, 0, '静止时 x 偏移须为 0');
  assertEqual(bob.offset.y, 0, '静止时 y 偏移须为 0');
  assertEqual(bob.timer, 0, '静止时相位须归零（不得冻结在上一个相位）');
  assertEqual(bob.amount, 0, '静止时振幅须收敛到 0');
});

test('view-bob: 刚起步当帧即产生非零振幅（渐入从 0 起，非恒 0）', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 1);
  assertTrue(bob.amount > 0, `首帧振幅须 > 0，got ${bob.amount}`);
  assertTrue(bob.amount < BOB.intensity, '首帧振幅须小于目标值（渐入而非瞬跳）');
});

test('view-bob: 全速移动 1s 后振幅趋近 intensity，且不超过它', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 60);
  assertClose(bob.amount, BOB.intensity, BOB.intensity * 0.15,
    '1s 后振幅须接近 intensity');
  assertTrue(bob.amount <= BOB.intensity + 1e-12,
    `振幅不得超过 intensity，got ${bob.amount}`);
});

test('view-bob: 相位由**走过的距离**驱动（不是时间）—— 对齐原版 walkDist 口径', () => {
  // 原版：`walkDist += 0.6 × 水平位移`，`phase = walkDist × π` → 相位只取决于走了多远。
  // 这正是「晃动节奏自动贴合步伐」的机制：走慢则晃慢，不需要任何速度分支。
  // 断言：同样的**距离**、不同的帧率/步长 → 相位必须一致。
  const dt = 1 / 60;
  const dist = 0.5; // 每帧走 0.5 格
  const a = new ViewBob();
  for (let i = 0; i < 10; i++) a.update(dt, { dx: dist, dz: 0, inputSpeed: 8 });
  const b = new ViewBob();
  for (let i = 0; i < 20; i++) b.update(dt / 2, { dx: dist / 2, dz: 0, inputSpeed: 8 });
  assertClose(a.timer, b.timer, 1e-12, '同距离须同相位（与帧率/步长无关）');
  assertClose(a.timer, 10 * dist * BOB.phasePerBlock, 1e-9, '相位 = 总距离 × phasePerBlock');
});

test('view-bob: 相位推进帧率无关（过零次数与平均偏移在 60Hz/120Hz 下一致）', () => {
  // ⚠️ **不能断言两个帧率下某一时刻的 offset 相等**：`offset` 是一阶指数平滑的输出（
  // mc-lite `PlayerInteraction.js:899` 同式），其离散化误差天然是 O(dt) —— 实测 60Hz 与
  // 120Hz 的瞬时 offset 相差约 3~5%（正确实现下也如此），那不是缺陷。
  // 故钉住两个**严格帧率无关**的派生量：
  //   ① 过零次数 = sin 相位跑过的周期数，只取决于 `speed × 物理时长`（与帧率无关）；
  //   ② 采样序列的 |offset| 平均值。
  // 实测判别力（5s 窗口）：正确实现 crossings 18/18、avgAbs 相对差 0.14%；
  // 注入「相位每帧 +speed」（帧率依赖缺陷形态）后 crossings 18/37、avgAbs 相对差 23.7%。
  const SECONDS = 5;
  const collect = (dt) => {
    const bob = new ViewBob();
    const xs = [];
    const n = Math.round(SECONDS / dt);
    for (let i = 0; i < n; i++) {
      bob.update(dt, { dx: 8 * dt, dz: 0, inputSpeed: 8 });
      xs.push(bob.offset.x);
    }
    let crossings = 0;
    for (let i = 1; i < xs.length; i++) {
      if ((xs[i - 1] < 0) !== (xs[i] < 0)) crossings++;
    }
    const avgAbs = xs.reduce((s, v) => s + Math.abs(v), 0) / xs.length;
    return { crossings, avgAbs };
  };
  const a = collect(1 / 60);
  const b = collect(1 / 120);
  assertEqual(a.crossings, b.crossings, '过零次数（相位周期数）须帧率无关');
  assertClose(a.avgAbs, b.avgAbs, a.avgAbs * 0.02, 'offset 平均幅度须帧率无关');
  // 前提断言：确实在振荡（防「两侧都是 0 次过零」使上面的相等断言恒真）
  assertTrue(a.crossings >= 4, `窗口内须确实振荡，got ${a.crossings} 次过零`);
  assertTrue(a.avgAbs > BOB.intensity * 0.2, `平均幅度须非零，got ${a.avgAbs}`);
});

test('view-bob: 位移公式为原版口径（x=sin φ·bob·0.5、y=−|cos φ|·bob）', () => {
  // φ = distance × phasePerBlock（原版 phase = walkDist×π）。
  // 用一个大步长把 φ 精确推到 π/2：sin=1 → x 达正峰；|cos|=0 → y 回到 0。
  const bob = new ViewBob();
  const dt = 1 / 60;
  const dist = (Math.PI / 2) / BOB.phasePerBlock;
  bob.update(dt, { dx: dist, dz: 0, inputSpeed: 8 });
  assertClose(bob.timer, Math.PI / 2, 1e-9, '相位须落在 π/2');
  assertTrue(bob.amount > 0, '单步大 dt 下振幅须已累积');
  // t=π/2：sin=1、|cos|=0
  assertTrue(bob.offset.x > 0, `t=π/2 时 x 须为正，got ${bob.offset.x}`);
  // ⚠️ 单步后 offset 只是**朝目标值走了一步**（一阶平滑，k = 1−0.7^3.6 ≈ 0.3），
  // 不等于目标值。故断言「方向一致 + 严格小于目标」（不许越过），不用等式。
  const targetX = Math.sin(bob.timer) * bob.amount * BOB.lateralRatio;
  assertTrue(bob.offset.x < targetX, `x 须朝目标收敛（未越过），actual=${bob.offset.x} target=${targetX}`);
  assertTrue(bob.offset.x > targetX * 0.2, `x 须明显朝目标推进，actual=${bob.offset.x}`);
  // t=π/2 处 |cos|=0 → y 的目标值就是 0；单步后 y 从 0 出发仍是 0（数值零，非负值）
  assertTrue(Math.abs(bob.offset.y) < 1e-12,
    `t=π/2 时 y 须为 0（|cos|=0），got ${bob.offset.y}`);
});

test('view-bob: 静止后偏移在 ~0.5s 内收敛到视觉不可见', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 60);
  run(bob, 1 / 60, 30, { dx: 0, dz: 0, input: 0 });
  assertTrue(Math.abs(bob.offset.x) < 1e-3, `x 须收敛，got ${bob.offset.x}`);
  assertTrue(Math.abs(bob.offset.y) < 1e-3, `y 须收敛，got ${bob.offset.y}`);
});

test('view-bob: 实际位移不足意图速度 95%（撞墙/半速）不累积相位', () => {
  // 期望位移 = 8 格/秒 × dt；实际只走了 50% → 判据不成立 → 相位归零
  const bob = new ViewBob();
  run(bob, 1 / 60, 10, { dx: 8 * (1 / 60) * 0.5, input: 8 });
  assertEqual(bob.timer, 0, '受阻/半速时相位须归零');
  assertEqual(bob.amount, 0, '受阻/半速时振幅须收敛到 0');
});

// ---- walking（脚步声判据，v2.54）----
// 背景：脚步声（`_updateFootsteps`）与镜头晃动（相机 offset）在 v2.51 共用 `active`。
// 但本仓物理有**水中阻力**（`physics.js` 的 `WATER_DRAG = 0.6`，mc-lite 没有）：
// 水中实际位移 = 意图速度 × 0.6 × dt，actual/expected 恒为 0.6 < fullSpeedRatio 0.95
// → `active` 恒 false → 水中脚步声永不播（用户报告：「进入水里行走没有声音」）。
// （当时的 id 是 `running_water`，v3.37 已改名 `running_wet`）
// 修法（用户裁定 2026-11-05：**只让声音响、镜头保持不晃**）：新增 `walking` 标志专供脚步声，
// 全速判据按 drag 折算期望位移；`active`（驱动镜头）保持原判据不动。

test('view-bob: walking 陆地全速为 true，与 active 一致', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 5);
  assertTrue(bob.active, '陆地全速 active 须为 true');
  assertTrue(bob.walking, '陆地全速 walking 须为 true（脚步声判据）');
});

test('view-bob: walking 水中（drag=0.6）为 true，而 active 保持 false（镜头不晃）', () => {
  // 水中物理实测：inputSpeed = SPEED×0.6 = 4.8，实际位移 = 4.8 × 0.6 × dt（drag 再乘一次）。
  // 旧实现 active 用「未折算」的期望位移 → 0.6 < 0.95 恒 false → 脚步声永不播。
  const bob = new ViewBob();
  const dt = 1 / 60;
  const inputSpeed = 8 * 0.6;
  for (let i = 0; i < 5; i++) {
    bob.update(dt, { dx: inputSpeed * 0.6 * dt, dz: 0, inputSpeed, drag: 0.6 });
  }
  assertFalse(bob.active, '镜头判据不变：水中 actual/expected=0.6 < 0.95 → 不晃');
  assertTrue(bob.walking, '脚步声判据按 drag 折算后须为 true（否则水中脚步声永不播）');
});

test('view-bob: walking 水中受阻（实际位移远低于 drag 折算期望）为 false', () => {
  // 下界守卫：drag 折算不是「一律放行」—— 水中撞墙/原地不动时 actual 远低于
  // inputSpeed×drag×dt，walking 必须为 false（否则卡在水里脚步声一直响）。
  const bob = new ViewBob();
  const dt = 1 / 60;
  const inputSpeed = 8 * 0.6;
  for (let i = 0; i < 5; i++) {
    bob.update(dt, { dx: inputSpeed * 0.6 * dt * 0.3, dz: 0, inputSpeed, drag: 0.6 });
  }
  assertFalse(bob.walking, '实际位移仅达折算期望的 30% → 判受阻，脚步声不播');
});

test('view-bob: walking 跳跃中为 false（与 active 同判据）', () => {
  const bob = new ViewBob();
  const dt = 1 / 60;
  for (let i = 0; i < 5; i++) {
    bob.update(dt, { dx: 8 * dt, dz: 0, inputSpeed: 8, jumping: true });
  }
  assertFalse(bob.walking, '跳跃中不得播脚步声');
});

test('view-bob: walking 缺省 drag=1（陆地路径零回归）', () => {
  // 不传 drag 时行为与 active 完全一致（既有调用方不受影响）。
  const bob = new ViewBob();
  run(bob, 1 / 60, 5);
  assertEqual(bob.walking, bob.active, '缺省 drag 时 walking 与 active 同步');
});

test('view-bob: 完全无意图（inputSpeed=0）但有位移不产生晃动', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 10, { dx: 0.5, dz: 0, input: 0 });
  assertEqual(bob.amount, 0, '无输入意图不晃');
  assertEqual(bob.timer, 0, '无输入意图相位归零');
});

test('view-bob: 跳跃期间不晃（垂直载荷交给重力）', () => {
  const bob = new ViewBob();
  for (let i = 0; i < 10; i++) {
    bob.update(1 / 60, { dx: 8 / 60, dz: 0, inputSpeed: 8, jumping: true });
  }
  assertEqual(bob.amount, 0, '跳跃时不累积振幅');
  assertEqual(bob.timer, 0, '跳跃时相位归零');
});

test('view-bob: 水中/减速输入按实际位移判据自动不晃（无独立 speed 分支）', () => {
  // 水中 SPEED×0.6 → 实际位移与意图位移仍匹配 → 照常晃（判据看相对比值，不看绝对速度）
  const bob = new ViewBob();
  run(bob, 1 / 60, 10, { dx: 8 * 0.6 * (1 / 60), input: 8 * 0.6 });
  assertTrue(bob.amount > 0, '减速但位移匹配时仍须晃');
});

test('view-bob: BOB 常量冻结；speed 沿 mc-lite，intensity 为实玩标定值', () => {
  assertTrue(Object.isFrozen(BOB), 'BOB 须冻结');
  // v1.52：相位改距离驱动，`speed`（时间角速度）已不存在，改为 `phasePerBlock`（rad/格）
  assertEqual(BOB.speed, undefined, 'v1.52 起不再有时间角速度字段');
  assertTrue(BOB.phasePerBlock > 0, 'phasePerBlock 须为正');
  assertTrue(BOB.phasePerBlock < 12 / 8, '相位/格 须低于旧实现等效值（旧 12rad/s ÷ 8格/秒 = 1.5）');
  // intensity 是**有意偏离** mc-lite 的 0.05，v1.52 对齐原版的 0.1。
  assertNotEqual(BOB.intensity, 0.05, 'intensity 已偏离 mc-lite 原值');});

test('view-bob: 步频 1.35 Hz（一步 370ms）—— 按实玩逐档放慢，仍快于走路', () => {
  // 推导链（每步都要能复现）：
  //   · 原版口径：一个 bob 周期 = 走过 `2 / 0.6 = 3.3333 格`（phase = walkDist×π，walkDist += 0.6×dist）
  //   · 原版疾跑 5.612 格/秒 → 1.6836 Hz（每步 297ms）← v1.52 采用
  //   · v1.54「步频稍微慢一点」→ 1.5 Hz（每步 333ms）
  //   · **v1.55「再慢一档」→ 1.35 Hz（每步 370ms）**（同档位步长约 +11%）
  //   · 本仓 SPEED = 8 格/秒 → phasePerBlock = 2π × 1.35 / 8 = 1.0603 rad/格
  // ⚠️ 不能照抄原版 3.333 格/周期：那会得到 2.4 Hz（更快），方向与实玩反馈相反。
  const TARGET_HZ = 1.35;
  const SPEED = 8;                                   // = physics.js 的 SPEED
  const dt = 1 / 60;
  const bob = new ViewBob();
  for (let i = 0; i < 60; i++) bob.update(dt, { dx: SPEED * dt, dz: 0, inputSpeed: SPEED });
  const hzFromPhase = (bob.timer / (2 * Math.PI)) / 1.0;   // 1 秒内跑了几个 2π
  assertClose(hzFromPhase, TARGET_HZ, 0.01,
    `频率须为 ${TARGET_HZ}Hz，实测 ${hzFromPhase.toFixed(4)}Hz`);
  // 每步时长（半个周期 = 一步）≈ 370ms
  assertClose(1000 / hzFromPhase / 2, 370, 3, '一步时长');
  // **仍须快于原版走路（1.295Hz）** —— 这是「跑」与「走」的分界，也是本档的下界依据。
  // 余量已收窄到 ~4%：再往下降就会落进走路的节奏里（届时需要重新和用户确认设计意图）。
  const MC_WALK_HZ = 4.317 / (2 / 0.6);
  assertTrue(hzFromPhase > MC_WALK_HZ, `须快于原版走路 ${MC_WALK_HZ.toFixed(3)}Hz`);
  // 且必须慢于上一档 1.5Hz
  assertTrue(hzFromPhase < 1.5, '须慢于上一档 1.5Hz');
  // 换算自洽：phasePerBlock 必须对得上目标频率
  assertClose(BOB.phasePerBlock, (2 * Math.PI * TARGET_HZ) / SPEED, 1e-4,
    'phasePerBlock 须与目标频率自洽');
});

test('view-bob: 振幅口径对齐原版（x ±bob·0.5、y 只向下 |cos|·bob）', () => {
  // 原版：`bob = min(0.1, 水平速度)`（带 0.4 缓动），
  //       `position.x = sin(φ)·bob·0.5`、`position.y = −|cos(φ)|·bob`。
  // 关键差异：**y 只向下**（−|cos| 恒非正）→ 一个周期两次下沉，这才像“脚步落地”。
  // 本仓 `intensity` 承担原版 `bob` 的角色（速度上限 0.1）。
  const dt = 1 / 600;
  const bob = new ViewBob();
  const ys = [];
  const xs = [];
  for (let i = 0; i < 600; i++) {
    bob.update(dt, { dx: 8 * dt, dz: 0, inputSpeed: 8 });
    ys.push(bob.offset.y);
    xs.push(bob.offset.x);
  }
  // y 恒非正（下探），x 双侧对称
  assertTrue(ys.every((v) => v <= 1e-9), `y 须只向下，实测最大值 ${Math.max(...ys)}`);
  assertTrue(ys.some((v) => v < -0.01), 'y 须确实下探');
  assertTrue(xs.some((v) => v > 0.005) && xs.some((v) => v < -0.005), 'x 须双侧摆动');
  // 幅度上界 = 原版口径
  assertTrue(Math.max(...ys.map(Math.abs)) <= BOB.intensity + 1e-9,
    `y 幅度不得超过 intensity（原版 bob 上限），实测 ${Math.max(...ys.map(Math.abs))}`);
  assertTrue(Math.max(...xs.map(Math.abs)) <= BOB.intensity * 0.5 + 1e-9,
    `x 幅度须为 intensity×0.5（原版），实测 ${Math.max(...xs.map(Math.abs))}`);
  // **实际可感幅度**（这才是玩家看到的）：一阶平滑在 1.68Hz 处只通过 ≈0.8976，
  // 故 y 实测峰 ≈ intensity×0.8976，x 峰 ≈ intensity×0.5×0.8976。
  // 断言下界，防止「标称调大但平滑把增幅吃掉」这类静默失效。
  const yPeak = Math.max(...ys.map(Math.abs));
  const xPeak = Math.max(...xs.map(Math.abs));
  assertTrue(yPeak > 0.1, `实际 y 峰须明显可感（>0.1 格），实测 ${yPeak}`);
  assertTrue(xPeak > 0.05, `实际 x 峰须明显可感（>0.05 格），实测 ${xPeak}`);
});

test('view-bob: 晃动强度落在「可感但不钜烈」区间', () => {
  // 历史：mc-lite 原值 0.05 → 「小到看不出来在跑」（v1.49 上调到 0.09）→ 「又太钜烈」
  // （v1.50 回调）。现在须落在两者之间：不能回到看不出的 0.05，也不能是 0.09。
  assertTrue(BOB.intensity > 0.05, `不得回到看不出的量级，got ${BOB.intensity}`);
  // v1.53：用户「再稍微大一点，跑步的感觉不明显」→ 0.1 → 0.13（有意偏离原版 bob 上限 0.1）。
  // v1.57：用户「晃动幅度还不够大，可以稍微大一些」→ 0.13 → **0.15**。
  // ⚠️ 判定口径要扣掉一阶平滑的衰减（1.35Hz 处通过率 ≈ 0.916）：
  //    标称 0.15 时**实际** y 峰只有 ≈ 0.1375，用户感知的是后者而非标称值。
  assertEqual(BOB.intensity, 0.15, 'v1.57 上调后的标定值');
  assertTrue(BOB.intensity > 0.13, `须大于上一档 0.13（用户要求更大），got ${BOB.intensity}`);
  // 上限护栏：再往上会从「在跑」变成「晕」（y 峰已接近眼高的 11%）
  assertTrue(BOB.intensity <= 0.2, `不得越过观感上限 0.2，got ${BOB.intensity}`);
  // v1.51：旋转分量全部归零（用户要求「不要歪头」），平移保留
  assertEqual(BOB.rollAmount, 0, 'roll 须为 0（地平线必须水平）');
  assertEqual(BOB.pitchAmount, 0, 'pitch 须为 0（旋转全部去掉）');
});

test('view-bob: 跑动全程零旋转（roll/pitch 恒为 0，地平线始终水平）', () => {
  // v1.51 用户要求：「跑动的时候镜头始终是水平的……所有镜头晃动的时候不要『歪头』」。
  // roll（绕 Z 轴）会让地平线变斜 —— 这是被明确否掉的体验；pitch 一并归零（用户选了
  // 「旋转全部去掉」）。**平移保留**：位置左右微移不改变任何朝向。
  // 这条是**硬不变式**：只要相位在跑、振幅在涨，两个旋转量就必须逐帧严格为 0。
  const bob = new ViewBob();
  const dt = 1 / 60;
  let maxRoll = 0;
  let maxPitch = 0;
  let sawAmount = 0;
  for (let i = 0; i < 300; i++) {
    bob.update(dt, { dx: 8 * dt, dz: 0, inputSpeed: 8 });
    maxRoll = Math.max(maxRoll, Math.abs(bob.roll));
    maxPitch = Math.max(maxPitch, Math.abs(bob.pitch));
    sawAmount = Math.max(sawAmount, bob.amount);
  }
  // 前提：确实在“跑”（振幅涨到目标值附近）—— 否则「旋转为 0」可能只是因为根本没动
  assertTrue(sawAmount > BOB.intensity * 0.9, `前提：须确实跑起来，got amount=${sawAmount}`);
  assertEqual(maxRoll, 0, '跑动全程 roll 须严格为 0');
  assertEqual(maxPitch, 0, '跑动全程 pitch 须严格为 0');
});

test('view-bob: 静止时旋转仍为 0；平移归零但左右平移本身保留', () => {
  const bob = new ViewBob();
  run(bob, 1 / 60, 60);
  // 跑动中：平移确实发生（保留左右平移的证明），旋转为 0（v1.51 的硬要求）
  assertTrue(Math.abs(bob.offset.x) > 0, '跑动中须有左右平移（这是保留的分量）');
  assertEqual(bob.roll, 0, '跑动中 roll 须为 0');
  assertEqual(bob.pitch, 0, '跑动中 pitch 须为 0');
  run(bob, 1 / 60, 60, { dx: 0, dz: 0, input: 0 });
  assertTrue(Math.abs(bob.offset.x) < 1e-3, `静止后平移须归零，got ${bob.offset.x}`);
  assertEqual(bob.roll, 0, '静止后 roll 仍为 0');
  assertEqual(bob.pitch, 0, '静止后 pitch 仍为 0');
});


// ------------------------------------------------------------------ ViewArm
//
// **v3.46 整体重标**：手臂从 mc-lite 的素色小盒换成 OpusCraft / vanilla 口径
//（4×12×4 像素 + 皮肤贴图 + 11 步变换链）。旧的「静止角 −0.8 / 谷底 −1.67 /
// 顶点色六面明暗 / 参考肤色 0xeebb99」整套判据**描述的是已不存在的实现**，
// 留着对后来者是陷阱 ⇒ 按新口径重写（对照表见设计稿 §4.5）。
//
// ⚠️ **判据落在相机空间坐标与 UV 契约上，不落在欧拉角上**：
// 变换链是 11 步右乘复合，`mesh.rotation` 是 decompose 出来的等价欧拉角 ——
// 它随旋转序变化，且同一个姿态可以有多种欧拉表示。钉欧拉角等于钉一个派生量。

test('view-arm: 徒手可见；持枪时隐藏；dispose 无残留', () => {
  const { camera, arm } = makeArm();
  arm.setWeapon('arm');
  assertTrue(arm.mesh.visible, '徒手须显示手臂');
  arm.setWeapon('pistol');
  assertFalse(arm.mesh.visible, '持枪须隐藏手臂');
  // 镐子（2026-12-09 用户裁定「拿镐子时只显镐子」）：ViewArm 的 isArm 判据是 `id === 'arm'`
  // ⇒ 镐子档必须自动隐藏手臂。☠️ 若这里红，说明 ViewArm 多了「工具也显手臂」的分支。
  arm.setWeapon('pickaxe');
  assertFalse(arm.mesh.visible, '拿镐子须隐藏手臂（用户裁定只显镐子）');
  arm.dispose();
  assertEqual(camera.children.length, 0, 'dispose 后相机不得残留节点');
});

// ---------------------------------------------------------------- 镐子视图模型（2026-12-09）

function makePickaxe(pixels) {
  const camera = new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000);
  const view = new PickaxeView({ camera, pixels });
  return { camera, view };
}

test('pickaxe-view: 互斥 —— pickaxe 显示、其余隐藏；dispose 无残留', () => {
  const { camera, view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  assertTrue(view.mesh.visible, '镐子档须显示');
  view.setWeapon('pistol');
  assertFalse(view.mesh.visible, '切枪须隐藏镐子');
  view.setWeapon('arm');
  assertFalse(view.mesh.visible, '手臂档须隐藏镐子');
  const before = camera.children.length;
  view.dispose();
  assertEqual(camera.children.length, before - 1, 'dispose 须摘除节点');
});

test('pickaxe-view: 单个 Mesh（只增 1 个 draw call）', () => {
  const { view } = makePickaxe(null);
  let meshes = 0;
  view.mesh.traverse((n) => { if (n.isMesh) meshes++; });
  assertEqual(meshes, 1, '必须是 1 个 Mesh');
});

test('pickaxe-view: 挥动 —— swing() 从 0 起，update 推进后严格回位', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.swing();
  assertEqual(view.state.swingProgress, 0, '挥动从 0 起');
  view.update(1 / 60, {});
  assertTrue(view.state.swingProgress > 0, '推进后进度增长');
  for (let i = 0; i < 30; i++) view.update(1 / 60, {});
  assertEqual(view.state.swingProgress, 1, '挥完严格回位');
});

test('pickaxe-view: 视图缩放与手臂同源（VIEW_SCALE = 0.35），且几何不被缩放', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});
  assertEqual(view.mesh.scale.x, VIEW_SCALE * view.baseScale,
    'scale 必须是 baseScale × 0.35（缩放只在姿态层，与手臂同源）');
});

test('pickaxe-view: 帧率无关 —— 粗步长与细步长落到同一姿态', () => {
  const a = makePickaxe(null); a.view.setWeapon('pickaxe'); a.view.swing();
  const b = makePickaxe(null); b.view.setWeapon('pickaxe'); b.view.swing();
  for (let i = 0; i < 6; i++) a.view.update(1 / 60, {});
  b.view.update(6 / 60, {});
  assertTrue(Math.abs(a.view.mesh.position.x - b.view.mesh.position.x) < 1e-9, 'x 一致');
  assertTrue(Math.abs(a.view.mesh.position.y - b.view.mesh.position.y) < 1e-9, 'y 一致');
});

// ---------------------------------------------------------------- 镐子朝向（2026-12-10 用户实玩缺陷）
//
// 用户 2026-12-10：「镐子的姿态是瞄向前方的……真正的镐子的初始姿态应该是朝向上方的方向」。
//
// ☠️ **根因（实测，不是推测）**：贴图把镐子画在 **45° 对角线**上（柄末端像素 (2,14) →
// 柄上端像素 (13,3)），而 `armPoseMatrix` 假设「局部 +y = 工具延伸方向」。
// 手臂链把局部 +x 映到相机 (-0.333, -0.683, -0.650)、局部 +y 映到 (0.369, 0.541, -0.756)
// ⇒ 局部对角 (1,1,0) 的 xy 分量**抵消**、只剩 z ⇒ 工具长轴在相机空间是
// **(0.025, -0.100, -0.995)** —— 几乎纯朝前，正是用户看到的「瞄向前方」。
//
// ⚠️ **判据的输入必须是字面量**（policy §2.7 第 7 类）：长轴取贴图像素 (2,14)→(13,3)
// 写死，不从被测代码的任何导出量派生。

/** 工具长轴（局部空间单位向量）：柄末端像素 (2,14) → 柄上端像素 (13,3) */
const PICK_AXIS_LOCAL = new THREE.Vector3(1, 1, 0).normalize();
/** 宽面法线（局部 +z，挤出厚度的正向） */
const PICK_NORMAL_LOCAL = new THREE.Vector3(0, 0, 1);

/** 当前姿态下，工具长轴 / 宽面法线在**相机空间**的方向（mesh 挂在 camera 下 ⇒ matrix 即相机空间） */
function pickAxesInCamera(view) {
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  return {
    axis: PICK_AXIS_LOCAL.clone().transformDirection(m),
    normal: PICK_NORMAL_LOCAL.clone().transformDirection(m),
  };
}
const fmt3 = (v) => `(${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)})`;

test('pickaxe-view: 静止姿态的工具长轴必须朝上（用户 2026-12-10：原来瞄向前方）', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});   // drawProgress → 1（就位）、swingProgress = 1（不在挥动）
  const { axis } = pickAxesInCamera(view);
  // 修复前实测 (0.025, -0.100, -0.995) ⇒ 两条都红。
  // ① 长轴必须基本朝上（|y| 是主导分量）
  assertTrue(axis.y > 0.9,
    `工具长轴必须朝上（y > 0.9），实测 ${fmt3(axis)}`);
  // ② 长轴**不得朝前**（z 是负的才叫朝前；|z| 小 = 垂直于视线竖着）
  assertTrue(Math.abs(axis.z) < 0.3,
    `工具长轴不得朝前（|z| < 0.3），实测 z = ${axis.z.toFixed(3)}`);
  // ③ 长轴不得倒向左/右太多（屏幕倾角 —— 参考图实测右倾 7.5°，容到 20°）
  assertTrue(axis.x > 0 && axis.x < 0.35,
    `工具长轴须略向右倾（0 < x < 0.35），实测 x = ${axis.x.toFixed(3)}`);
});

test('pickaxe-view: 静止姿态的宽面必须朝向玩家（看得见柄的正面纹理与头部厚度）', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});
  const { normal } = pickAxesInCamera(view);
  // 修复前实测 (0.868, -0.491, 0.072) —— 宽面法线几乎垂直于视线 ⇒ 看到的其实是侧面。
  // 正面朝玩家：法线的 z 分量必须显著为正（相机看向 -z，+z 朝玩家）。
  // ⚠️ **2026-12-15 握持自转 15° → 30° 后重标**：z 0.711 → 0.505（仍朝玩家，离视线轴 59.7°）。
  //    阈按新姿态定为 0.45（不沿用旧 0.8 / 0.6，那是 0°~15° 档的口径）；
  //    z 掉到 ≤0.45 或转负说明宽面已侧对/背离玩家。
  assertTrue(normal.z > 0.45,
    `宽面法线必须朝玩家（z > 0.45），实测 ${fmt3(normal)}`);
  // 参考图里头部右侧露出厚度面 ⇒ 法线朝玩家**偏左**（x 为负）
  assertTrue(normal.x < 0,
    `宽面法线须朝玩家偏左（x < 0，露出头部右侧厚度面），实测 x = ${normal.x.toFixed(3)}`);
});

// ---------------------------------------------------------------- 握持姿态绕竖直轴转 30°（2026-12-15 用户裁定）
//
// 用户 2026-12-15：「15 度效果不明显，改成 30 度」。上一档：2026-12-11 首次 5° → 2026-12-15 15°。
//
// ## 口径（全部写死，**不从被测常量派生** —— policy §2.7 第 7 类）
//   · **竖直轴** = 相机 **+Y**（视图模型挂在 camera 下，屏幕的「上」就是相机 +Y）；
//   · **从上向下看** = 俯视：前（−Z）在上、右（+X）在右
//     ⇒ **顺时针** = 方位角 `bearing = atan2(x, −z)` **增大**（前 0° → 右 90° → 后 ±180° → 左 −90°）；
//   · **转轴过握点**（工具在手里原地转 ⇒ 握点相机空间位置逐位不变）。
//
// ## 负向对照（改前实测 / 两种错误实现都会红）
//   · 改前实测（自转 15°）：`bearing(axis) = 105.000000°`、`bearing(normal) = −135.424516°` ⇒ ②③ 真红；
//   · **只把宽面 yaw 从 30° 改成 60°**（长轴不动）：`bearing(axis)` 仍是 **105°** ⇒ ② 仍红。
//     「绕竖直轴转整个握持姿态」与「只转宽面」不是同一件事，本条钉的是前者。

/** 握点（局部）= `cube.y/16 + PICKAXE_LIFT` = −2/16 + 0.7（字面量，不从被测常量派生） */
const PICK_GRIP_LOCAL = new THREE.Vector3(0, 0.575, 0);

/** 俯视顺时针方位角（度）：前 = 0、右 = 90、后 = ±180、左 = −90 */
function pickBearingDeg(v) {
  return (Math.atan2(v.x, -v.z) * 180) / Math.PI;
}

test('pickaxe-view: 握持姿态绕竖直轴俯视顺时针 30°（用户 2026-12-15）', () => {
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});   // 就位 + 不在挥动
  const { axis, normal } = pickAxesInCamera(view);
  // ① 绕竖直轴转 ⇒ 两个向量的 **y 分量逐位不变**（改前实测值）。
  //    若实现成「绕长轴转」或「改了仰角」，这两条会红。
  assertClose(axis.y, 0.99144428577505, 1e-9,
    `长轴 y 分量不得变（绕竖直轴转不改仰角），实测 ${axis.y.toFixed(12)}`);
  assertClose(normal.y, 0.06484514420046, 1e-9,
    `宽面法线 y 分量不得变（绕竖直轴转不改仰角），实测 ${normal.y.toFixed(12)}`);
  // ② 长轴俯视顺时针转 30°：90° → 120°（反向实现 = 60°，只转宽面 = 90° ⇒ 都红）
  assertClose(pickBearingDeg(axis), 120, 1e-9,
    `长轴方位角须为 120°（改前 90° + 顺时针 30°），实测 ${pickBearingDeg(axis).toFixed(6)}°`);
  // ③ 宽面法线同转 30°：−150.424516° → −120.424516°
  assertClose(pickBearingDeg(normal), -120.424515552146, 1e-9,
    `宽面法线方位角须为 −120.424516°（改前 −150.424516° + 顺时针 30°），实测 ${pickBearingDeg(normal).toFixed(6)}°`);
  // ④ 转轴**过握点** ⇒ 握点的相机空间位置不得变（改前实测值）。
  //    若绕相机原点的竖直轴转（整把镐子横移），这三条会红。
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  const grip = PICK_GRIP_LOCAL.clone().applyMatrix4(m);
  assertClose(grip.x, 0.25057798972345, 1e-9, `握点 x 不得变，实测 ${grip.x.toFixed(12)}`);
  assertClose(grip.y, -0.30768078913915, 1e-9, `握点 y 不得变，实测 ${grip.y.toFixed(12)}`);
  assertClose(grip.z, -0.38432281983731, 1e-9, `握点 z 不得变，实测 ${grip.z.toFixed(12)}`);
});

test('pickaxe-view: 挥动全程不得有顶点越过近平面（near = 0.1）', () => {
  // ☠️ **判据输入是字面量**（policy §2.7 第 7 类）：这里用 `pixels = null` 的空几何
  // （Node 档无 PNG），故包围盒写死为真实几何的实测值 —— `PICKAXE_LIFT = 0.7` 下
  // x[-0.03125, 0.78125] / y[0.54375, 1.35625] / z[-0.03125, 0.03125]。
  // 改 `PICKAXE_LIFT` 时必须同步这里（否则这条测的是一个已不存在的盒子）。
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});
  let worst = -Infinity;
  for (let i = 0; i <= 100; i++) {
    view.swingElapsed = (i / 100) * VIEW_ARM.swingDuration;
    view.drawProgress = 1;
    view.update(0, {});
    const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
    for (const x of [-0.03125, 0.78125]) for (const y of [0.54375, 1.35625]) for (const z of [-0.03125, 0.03125]) {
      const v = new THREE.Vector3(x, y, z).applyMatrix4(m);
      worst = Math.max(worst, v.z);
    }
  }
  assertTrue(worst < -CAMERA_NEAR,
    `挥动全程不得越过近平面（z 须 < ${-CAMERA_NEAR}），实测最坏 ${worst.toFixed(4)}`);
});

// ---------------------------------------------------------------- 镐子落地（2026-12-10 用户实玩缺陷）
//
// 用户 2026-12-10：「镐子看上去在屏幕里是悬空的，请让镐子不要悬空，即向屏幕下方移动一些距离，
// 让镐子的柄刚好在屏幕的下边缘。」
//
// ## 实测基线（修复前）
// 柄末端四角的最低点 NDC y = **−0.6933** ⇒ 距屏幕下沿 **110.4 px**（720 高）—— 这就是“悬空”的量。
//
// ## 为什么不能用 `PICKAXE_LIFT`（实测对比）
// 局部 +y 在相机空间是 `(0.369, 0.541, -0.756)` —— 沿它下移会**同时**改 x / y / z：
// 拉到“最低点贴下边缘”需 `LIFT` 0.7 → 0.479，此时 NDC x 从 `[0.263, 0.988]` 变成 `[0.247, 1.134]`
// ⇒ **镐头右尖出屏**（视锥内 795/832）。用户只要“向下移”，不要改水平位置与远近。
//
// ## 选用方案：相机空间**纯竖直**平移
// 水平位置逐位不变（NDC x `[0.263, 0.988]` 保持）。
// ⚠️ **`PICKAXE_LIFT` 保持 0.7 不变**（它是几何层的抬高量，改它会连带上面那条副作用）。
//
// ## 档位（用户 2026-12-10 裁定）
// `PICKAXE_SINK = −0.130` —— 用户：「就要 −0.130，这是我精心调试好的最佳参数了」。
// 该档位下柄末端 NDC y = **−1.1621**（**故意低于屏幕下边缘** 58.3 px）。
// ⚠️ **上一版 `−0.085`（贴边，−0.9998）已被用户裁定取代** —— 下面判据钉的是新档位。
//
// ## ⚠️ 尺度说明（三个数字不能互相混用）
//   · **NDC**（`[−1, 1]`）—— 判据里用的，**与窗口宽高比无关**（`y_ndc = y/(−z·tan(fov/2))`）；
//   · **px**（720 高）—— 只用于描述“看起来差多少”；
//   · **格**（`PICKAXE_SINK` 的单位）—— 相机空间位移。

/** 柄末端四角（局部）：真实几何的实测包围盒下端 —— x∈[−0.03125, 0.03125] / y=0.54375 / z∈[−0.03125, 0.03125] */
const PICK_TIP_Y = 0.54375;
const PICK_TIP_XZ = [-0.03125, 0.03125];

/** 柄末端四角的最低 NDC y（当前姿态） */
function pickTipNdcY(view) {
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  let minY = Infinity;
  for (const x of PICK_TIP_XZ) for (const z of PICK_TIP_XZ) {
    const n = new THREE.Vector3(x, PICK_TIP_Y, z).applyMatrix4(m)
      .applyMatrix4(new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000).projectionMatrix);
    minY = Math.min(minY, n.y);
  }
  return minY;
}

test('pickaxe-view: 柄末端必须低于屏幕下边缘（用户 2026-12-10 裁定 -0.130）', () => {
  // ## 裁定历史（用户 2026-12-10）
  // ① 初版：悬空 110.4 px（NDC y −0.6933）⇒ 用户「让镐子的柄刚好在屏幕的下边缘」⇒ −0.085（−0.9998）。
  // ② **用户 2026-12-10 裁定**：「就要 −0.130，这是我精心调试好的最佳参数了」
  //    ⇒ 柄末端**故意低于屏幕下边缘**（实测 NDC y **−1.1621**，掉出 58.3 px）。
  //
  // ⚠️ 因此「不得掉出屏幕」那条已**不成立**——它是按上一版口径写的，按新事实更新（不是放宽阈值）：
  // 现在的要求是「**不许再悬空**」（柄末端必须在下边缘之外 / 贴边），而不是「不许掉出」。
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});
  const tipY = pickTipNdcY(view);
  // ① **不得悬空**：柄末端不得回到下边缘之上（用户明确否决过 110px 悬空）
  assertTrue(tipY < -0.97,
    `柄末端不得悬空（NDC y < −0.97），实测 ${tipY.toFixed(4)}`);
  // ② 钉用户裁定的档位实测值，两侧留 0.005 容差（**容差不动**）。
  //
  // ⚠️ **基线已按 2026-12-15 的握持自转 30° 重标**（容差不动，仅换中心值）：
  //   自转 0° 实测 **−1.162054** → 5° **−1.159945** → 15° **−1.155150** → 30° 实测 **−1.146833**。
  //   重标而非放宽：新值是当前姿态下的真值，窗口宽度逐字不变，档位被改时仍真红。
  assertClose(tipY, -1.1468329471, 0.005,
    `柄末端须落在用户裁定的 −0.130 档（NDC y ≈ −1.1468），实测 ${tipY.toFixed(4)}`);
});

test('pickaxe-view: 下移必须是纯竖直的（水平位置与远近不得变）', () => {
  // ☠️☠️ **本条曾是一个恒真判据（2026-12-10 负向验证抓到，已重写）**：
  // 初稿比的是「两个顶点的 x 差 / z 差」—— **两点差值只取决于旋转 + 缩放，与平移完全无关**
  // ⇒ 无论用 `PICKAXE_SINK` 还是改 `PICKAXE_LIFT` 实现，它都恒绿。
  // 正解：钉**绝对量**（NDC x 范围 / 相机 z 范围），并把期望值写成字面量
  //（policy §2.7 第 7 类：不从被测代码派生，否则注入时输入跟着变）。
  //
  // 字面量来源：**柄末端四角**（`PICK_TIP_XZ` + `PICK_TIP_Y`）的实测投影
  // （fov 73 / 1280×720）。⚠️ **与 `PICKAXE_SINK` 的档位无关**（纯竖直平移不改 x / z）
  // ⇒ 下面四个期望值在 −0.085 / −0.130 两档下逐位相同。
  //
  // ⚠️ **基线已按 2026-12-15 的握持自转 30° 重标**（容差 1e-5 不动，仅换中心值）：
  //   自转 0° NDC x [0.490188, 0.535224] / 相机 z [−0.393815, −0.367146]
  //   自转 5° NDC x [0.490652, 0.532970] / 相机 z [−0.393486, −0.366521]
  //   自转 15° NDC x [0.485791, 0.536597] / 相机 z [−0.392620, −0.365681]
  //   自转 30° NDC x [0.479192, 0.540390] / 相机 z [−0.390859, −0.365486]
  //   —— 姿态绕握点转了 30°，柄末端四角当然跟着转；**本条要钉的仍是「下移本身不带水平/远近分量」**。
  //   改用 `PICKAXE_LIFT` 实现（0.7 → 0.479）时这些值都会变 ⇒ 真红（负向验证已做）。
  const { view } = makePickaxe(null);
  view.setWeapon('pickaxe');
  view.update(1, {});
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  const cam = new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000);
  let nx0 = Infinity, nx1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const x of PICK_TIP_XZ) for (const z of PICK_TIP_XZ) {
    const v = new THREE.Vector3(x, PICK_TIP_Y, z).applyMatrix4(m);
    z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
    const n = v.clone().applyMatrix4(cam.projectionMatrix);
    nx0 = Math.min(nx0, n.x); nx1 = Math.max(nx1, n.x);
  }
  // ① 相机 z 范围不得变（下移不得把镐子推远/拉近）
  assertClose(z1, -0.3654862828, 1e-5, '相机 z 上界不得变（下移不得改远近）');
  assertClose(z0, -0.3908594637, 1e-5, '相机 z 下界不得变（下移不得改远近）');
  // ② 水平位置不得变（纯竖直下移不得带水平分量）
  assertClose(nx0, 0.4791918093, 1e-5, '柄末端 NDC x 下界不得变（下移不得带水平分量）');
  assertClose(nx1, 0.5403904170, 1e-5, '柄末端 NDC x 上界不得变（下移不得带水平分量）');
});

// ---------------------------------------------------------------- 战锤视图模型（2026-12-22）
//
// 布局与镐子同构（像素挤出 + `armPoseMatrix` 链 + `_hold` 局部修正 + `VIEW_ARM` 步态/缩放）。
// 差异：挥砸时长 = `MACE_SWING_SECONDS`（0.42s，重武器）；姿态常量 `MACE_LIFT/SINK` 与
// 镐子同档但各自独立（离线扫描标定，见 `mace-view.js` 注释）。
//
// ☠️ **本段用 `pixels = null`（空几何）只量姿态**（轴/法线/缩放/挥动）——真实像素的
// 尺寸/像素数判据在 `test-mace-geometry.js`（浏览器档，读真实 PNG）与 `tests/mace.spec.mjs`。
function makeMace(pixels) {
  const camera = new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000);
  const view = new MaceView({ camera, pixels });
  return { camera, view };
}

test('mace-view: 互斥 —— mace 显示、其余隐藏；dispose 无残留', () => {
  const { camera, view } = makeMace(null);
  view.setWeapon('mace');
  assertTrue(view.mesh.visible, '战锤档须显示');
  view.setWeapon('sword');
  assertFalse(view.mesh.visible, '切剑须隐藏战锤');
  view.setWeapon('pistol');
  assertFalse(view.mesh.visible, '切枪须隐藏战锤');
  view.setWeapon('arm');
  assertFalse(view.mesh.visible, '手臂档须隐藏战锤');
  const before = camera.children.length;
  view.dispose();
  assertEqual(camera.children.length, before - 1, 'dispose 须摘除节点');
});

test('mace-view: 单 Mesh（只增 1 个 draw call）', () => {
  const { view } = makeMace(null);
  let meshes = 0;
  view.mesh.traverse((n) => { if (n.isMesh) meshes++; });
  assertEqual(meshes, 1, '必须是 1 个 Mesh');
});

test('mace-view: 挥砸 —— swing() 从 0 起，总时长 = MACE_SWING_SECONDS，严格回位', () => {
  const { view } = makeMace(null);
  view.setWeapon('mace');
  view.swing();
  assertEqual(view.state.swingProgress, 0, '挥砸从 0 起');
  view.update(1 / 60, {});
  assertTrue(view.state.swingProgress > 0, '推进后进度增长');
  // 已推进 1 帧（1/60），再推 24 帧到 25/60 = 0.4167s < 0.42s ⇒ 仍未回位
  for (let i = 0; i < 24; i++) view.update(1 / 60, {});
  assertTrue(view.state.swingProgress < 1, '0.4167s 时仍未回位');
  view.update(1 / 60, {});   // 26/60 = 0.4333s > 0.42s
  assertEqual(view.state.swingProgress, 1, '超过 0.42s 后严格回位');
  // 时长的唯一权威是 catalog 常量（写第二份字面量 = 红线 1）
  assertEqual(MACE_SWING_SECONDS, 0.42, '挥砸时长须为 0.42');
});

test('mace-view: 视图缩放与手臂同源（VIEW_SCALE = 0.35），且几何不被缩放', () => {
  const { view } = makeMace(null);
  view.setWeapon('mace');
  view.update(1, {});
  assertEqual(view.mesh.scale.x, VIEW_SCALE * view.baseScale,
    'scale 必须是 baseScale × 0.35（缩放只在姿态层，与手臂同源）');
});

test('mace-view: 帧率无关 —— 粗步长与细步长落到同一姿态', () => {
  const a = makeMace(null); a.view.setWeapon('mace'); a.view.swing();
  const b = makeMace(null); b.view.setWeapon('mace'); b.view.swing();
  for (let i = 0; i < 6; i++) a.view.update(1 / 60, {});
  b.view.update(6 / 60, {});
  assertTrue(Math.abs(a.view.mesh.position.x - b.view.mesh.position.x) < 1e-9, 'x 一致');
  assertTrue(Math.abs(a.view.mesh.position.y - b.view.mesh.position.y) < 1e-9, 'y 一致');
});

/** 战锤工具长轴（局部空间单位向量）：握点像素 (0,15) → 长轴上端 (14,1) = (1,1,0)/√2 */
const MACE_AXIS_LOCAL = new THREE.Vector3(1, 1, 0).normalize();
/** 宽面法线（局部 +z） */
const MACE_NORMAL_LOCAL = new THREE.Vector3(0, 0, 1);

function maceAxesInCamera(view) {
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  return {
    axis: MACE_AXIS_LOCAL.clone().transformDirection(m),
    normal: MACE_NORMAL_LOCAL.clone().transformDirection(m),
  };
}

test('mace-view: 静止姿态的工具长轴必须朝上（同镐子 2026-12-10 口径）', () => {
  const { view } = makeMace(null);
  view.setWeapon('mace');
  view.update(1, {});
  const { axis } = maceAxesInCamera(view);
  // 实测（mace 与 pickaxe 同 `_hold` 目标基）：axis ≈ (0.113, 0.991, 0.065)
  assertTrue(axis.y > 0.9, `长轴必须朝上（y > 0.9），实测 ${fmt3(axis)}`);
  assertTrue(Math.abs(axis.z) < 0.3, `长轴不得朝前（|z| < 0.3），实测 z = ${axis.z.toFixed(3)}`);
  assertTrue(axis.x > 0 && axis.x < 0.35, `长轴须略向右倾（0 < x < 0.35），实测 x = ${axis.x.toFixed(3)}`);
});

test('mace-view: 静止姿态的宽面必须朝向玩家（同镐子口径）', () => {
  const { view } = makeMace(null);
  view.setWeapon('mace');
  view.update(1, {});
  const { normal } = maceAxesInCamera(view);
  // 同 `_hold` 目标基 ⇒ normal ≈ (−0.860, 0.065, 0.505)
  assertTrue(normal.z > 0.45, `宽面法线必须朝玩家（z > 0.45），实测 ${fmt3(normal)}`);
  assertTrue(normal.x < 0, `宽面法线须朝玩家偏左（x < 0），实测 x = ${normal.x.toFixed(3)}`);
});

test('bob 接线: 战锤静止（amp=0）时姿态逐位回到无 bob', async () => {
  // 单变量 A/B（同剑那条，防 Euler↔Quaternion 往返噪声）
  const withBob = makeMace(null).view;
  const noBob = makeMace(null).view;
  withBob.setWeapon('mace'); noBob.setWeapon('mace');
  for (let i = 0; i < 30; i++) {
    withBob.update(1 / 60, { bobPhase: i * 0.2, bobAmp: 1 });
    noBob.update(1 / 60);
  }
  withBob.update(1 / 60, { bobPhase: 3.7, bobAmp: 0 });
  noBob.update(1 / 60);
  const gap = macePoseGap(withBob.mesh, noBob.mesh);
  assertTrue(gap < 1e-9, `amp=0 须逐位回到无 bob，实测最大元差 ${gap}`);
  withBob.dispose(); noBob.dispose();
});

/** 两个 mesh 的渲染矩阵最大元差（同 test-view-bob-wiring.js 的 `poseGap`，比较矩阵而非欧拉角） */
function macePoseGap(a, b) {
  a.updateMatrix();
  b.updateMatrix();
  let m = 0;
  for (let i = 0; i < 16; i++) m = Math.max(m, Math.abs(a.matrix.elements[i] - b.matrix.elements[i]));
  return m;
}

test('bob 接线: 战锤跑动时确实有位移与滚转', () => {
  const { view } = makeMace(null);
  view.setWeapon('mace');
  view.update(1, {});
  const rest = view.mesh.position.clone();
  let maxD = 0;
  for (let i = 0; i < 120; i++) {
    view.update(1 / 120, { bobPhase: i * 0.1, bobAmp: 1 });
    maxD = Math.max(maxD, view.mesh.position.distanceTo(rest));
  }
  assertTrue(maxD > 0, `战锤跑动时必须有位移，实测 ${maxD}`);
  view.dispose();
});

// ---------------------------------------------------------------- 战锤屏幕实测（§6，2026-12-23）
//
// 计划 §6 的「屏幕实测：可见中轴倾角、可见段宽、视锥内顶点数、贴墙穿模深度」。
// ☠️ **字号全部写死为实测值**（policy §2.7 第 7 类：不从被测常量派生）。
// ⚠️ 本段用**真实 mace.png 像素**（Node 档可读：pngjs 是 devDependency，test 里直接 new PNG）。

/** 真实的战锤几何局部包围盒（实测：MACE_LIFT=0.7 下）= x[-0.03125, 0.96875] / y[0.54375, 1.54375] / z[-0.03125, 0.03125] */
const MACE_BBOX_MIN = Object.freeze([-0.03125, 0.54375, -0.03125]);
const MACE_BBOX_MAX = Object.freeze([0.96875, 1.54375, 0.03125]);

/** 把 MaceView 驱到指定 (swing, equip, bob) —— 同 pickaxe 的 `combat` 口径写 `swingElapsed` */
function driveMace(view, swing, equip, bobPhase, bobAmp) {
  view.drawProgress = 1 - Math.sqrt(equip);
  view.swingElapsed = swing >= 1 ? Infinity : swing * MACE_SWING_SECONDS;
  view._bobPhase = bobPhase;
  view._bobAmp = bobAmp;
  view._apply();
}

/**
 * 真实 mace.png 的**不透明位图**（16×16，实测 99 个 1）—— 内嵌以避开 `node:fs`：
 * ☠️ `test-view-bob.js` 在浏览器单测页的 import 图里（`src/tests/index.html`），
 * `import 'node:fs'` 会让整页白屏（`test-enclave-minimap.js` 已踩过，教训见 test-tiers 注释）。
 * 本位图只用于建几何（`extrudeItemPixels` 只读 alpha）——它不代替 `test-mace-geometry.js`
 * 的真实 PNG 解码（那个在浏览器档读真实 PNG，pin笔像素数/UV）。
 */
const MACE_OPAQUE_BITMAP = Object.freeze([
  '0000000001100000',
  '0000000011110110',
  '0000000111111110',
  '0000001111111100',
  '0000011111111110',
  '0000011111111111',
  '0000001111111111',
  '0000000111111110',
  '0000001111111100',
  '0000011101111000',
  '0000111000110000',
  '0001110000000000',
  '0011100000000000',
  '1111000000000000',
  '1110000000000000',
  '1110000000000000',
]);

/** 把上述位图变成 `extrudeItemPixels` 要的 `{width,height,data}`（alpha 255 = 不透明） */
function maceRgba() {
  const data = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 4;
      if (MACE_OPAQUE_BITMAP[y][x] === '1') {
        data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = 255;
      }
    }
  }
  return { width: 16, height: 16, data };
}

test('mace-view: 全挥砸+举锤+bob 全程不得越过近平面（near = 0.1）', () => {
  // 全状态扫描：挥砸 41 档 × 举锤 11 档 × bob 32 相位（同 pickaxe 手腕扫描口径）。
  // 实测（bbox 8 角点）：近平面最小余量 **0.0507 格**（静止）；真顶点扫描 **0.1614**。
  // 阈取 0.01（与 view-arm 一致）：负向（把 MACE_SINK 改 0）会直接掉到 <0。
  const { view } = makeMace(null);
  view.setWeapon('mace');
  let minMargin = Infinity;
  for (let si = 0; si <= 40; si++) {
    const sw = si === 40 ? 1 : si / 40;
    for (let di = 0; di <= 10; di++) {
      const eq = di / 10;
      for (let bi = 0; bi < 32; bi++) {
        driveMace(view, sw, eq, bi * Math.PI / 16, 1);
        const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
        for (const x of [MACE_BBOX_MIN[0], MACE_BBOX_MAX[0]]) {
          for (const y of [MACE_BBOX_MIN[1], MACE_BBOX_MAX[1]]) {
            for (const z of [MACE_BBOX_MIN[2], MACE_BBOX_MAX[2]]) {
              const v = new THREE.Vector3(x, y, z).applyMatrix4(m);
              minMargin = Math.min(minMargin, -v.z - CAMERA_NEAR);
            }
          }
        }
      }
    }
  }
  assertTrue(minMargin > 0.01,
    `全程须在近平面之外且留 >0.01 格余量，实测最小余量 ${minMargin.toFixed(6)}`);
  view.dispose();
});

test('mace-view: 静止姿态贴墙穿模 < 0.3 格（与剑的 0.266 / 手臂 0.246 同量级）', () => {
  // 真实顶点扫描（不是包围盒角点）—— 实测静止 zMin = −0.4669 ⇒ 穿模 **0.1669 格**。
  // 阈 0.3（= 玩家半个身位）：
  //   负向注入 1：把 `VIEW_ARM.viewScale` 拨到 1（不缩放）⇒ 穿模 > 1 格，必红。
  const { view } = makeMace(null);
  view.setWeapon('mace');
  view.update(1, {});
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  const pos = view.mesh.geometry.attributes.position;
  let zMin = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m);
    zMin = Math.min(zMin, v.z);
  }
  const pen = Math.max(0, -zMin - PLAYER_HALF_WIDTH);
  assertTrue(pen < 0.3, `静止贴墙穿模须 < 0.3 格（缩放前实测 0.909），实测 ${pen.toFixed(6)}`);
  // 全状态扫描（挥砸 41 档 × bob 32 相位 × 举锤 11 档）：实测最坏 **0.1669**（与静止同）
  let worstPen = 0;
  for (let si = 0; si <= 40; si++) {
    const sw = si === 40 ? 1 : si / 40;
    for (let di = 0; di <= 10; di++) {
      for (let bi = 0; bi < 32; bi++) {
        driveMace(view, sw, di / 10, bi * Math.PI / 16, 1);
        const mm = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
        let zMin2 = Infinity;
        for (let i = 0; i < pos.count; i++) {
          const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mm);
          zMin2 = Math.min(zMin2, v.z);
        }
        worstPen = Math.max(worstPen, Math.max(0, -zMin2 - PLAYER_HALF_WIDTH));
      }
    }
  }
  assertTrue(worstPen < 0.5, `全程贴墙穿模须 < 0.5 格，实测 ${worstPen.toFixed(6)}`);
  view.dispose();
});

test('mace-view: 静止姿态在视锥内顶点数（实测 1040/1096 = 94.9%）', () => {
  // 用**真实 mace.png 像素**建几何（而非 `pixels=null` 的空几何）。
  const pixels = maceRgba();
  const { view } = makeMace(pixels);
  view.setWeapon('mace');
  view.update(1, {}); // drawProgress → 1, swingProgress = 1
  view._bobAmp = 0;
  view._apply();
  const cam = new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000);
  cam.updateProjectionMatrix();
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  const pos = view.mesh.geometry.attributes.position;
  let inF = 0;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m);
    const p = v.clone().project(cam);
    if (Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z >= -1 && p.z <= 1) inF++;
  }
  // 实测：视锥内 1040/1096（94.9%）—— 阈值 85%（允许微调 LIFT/SINK 后仍然不级）
  const share = inF / pos.count;
  assertTrue(share > 0.85, `静止姿态视锥内占比须 > 85%（实测 94.9%），实测 ${(share * 100).toFixed(1)}%（${inF}/${pos.count}）`);
  view.dispose();
});

/**
 * 战锤的**屏幕中轴倾角与可见段宽**（计划 §6 剩余项，2026-12-23）。
 *
 * 口径同 `tests/sword.spec.mjs` 的「可见中轴拟合」：把每个不透明像素的投影点做 PCA，
 * 长轴在屏幕上的倾角取相对竖直的角度（正值 = 向右倾）。
 * 实测（fov 73 / 1280×720，静止）：**倾角 13.25° / 宽 24.54%W**，重心 (1021, 420)；
 * 摘掉 `_hold` 的负向对照：**148.14° / 9.77%W**（截断后 ⇒ 两条都红）。
 * ⚠️ 阈值取宽区间（[3,25] / [15,40]）：留调参余量，同时排除「竖直（0°）与横倒（>90°）」。
 */
const MACE_OPAQUE_BITMAP_FOR_TILT = MACE_OPAQUE_BITMAP;

test('mace-view: 可见中轴倾角与可见段宽（像素投影 PCA，实测 13.25° / 24.54%W）', () => {
  const pixels = maceRgba();
  const { view } = makeMace(pixels);
  view.setWeapon('mace');
  view.update(1, {});
  view._bobAmp = 0;
  view._apply();
  const cam = new THREE.PerspectiveCamera(73, 1280 / 720, 0.1, 1000);
  cam.updateProjectionMatrix();
  const m = new THREE.Matrix4().compose(view.mesh.position, view.mesh.quaternion, view.mesh.scale);
  const W = 1280;
  const pts = [];
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (MACE_OPAQUE_BITMAP_FOR_TILT[y][x] !== '1') continue;
      // 像素盒中心（几何口径：x − gripX(0.5) / 16，y 翻 + handY/16 + MACE_LIFT）
      const lx = (x + 0.5 - 0.5) / 16;
      const ly = (-(y + 0.5 - 15.5) - 2) / 16 + 0.7;
      const v = new THREE.Vector3(lx, ly, 0).applyMatrix4(m);
      const s = v.clone().project(cam);
      pts.push([((s.x + 1) / 2) * W, ((1 - s.y) / 2) * 720]);
    }
  }
  let cx = 0; let cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= pts.length; cy /= pts.length;
  let sxx = 0; let sxy = 0; let syy = 0;
  for (const p of pts) {
    const dx = p[0] - cx; const dy = p[1] - cy;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const tiltDeg = Math.atan2(Math.cos(theta), -Math.sin(theta)) * 180 / Math.PI;
  const ux = Math.cos(theta); const uy = Math.sin(theta);
  const nx = -uy; const ny = ux;
  let minP = Infinity; let maxP = -Infinity;
  for (const p of pts) {
    const q = (p[0] - cx) * nx + (p[1] - cy) * ny;
    minP = Math.min(minP, q); maxP = Math.max(maxP, q);
  }
  const widthPctW = 100 * (maxP - minP) / W;
  // 纵轴倾角（正 = 右倾；绝对值后与剑同口径比较）
  const tiltAbs = Math.abs(((tiltDeg % 180) + 180) % 180);
  assertTrue(tiltAbs >= 3 && tiltAbs <= 25,
    `可见中轴倾角须在 [3°,25°]（实测 13.25°；摘 _hold 后 148°），实测 ${tiltDeg.toFixed(2)}°`);
  assertTrue(widthPctW >= 15 && widthPctW <= 40,
    `可见段宽须在 [15,40] %W（实测 24.54%W；摘 _hold 后 9.77%），实测 ${widthPctW.toFixed(2)}%W`);
  view.dispose();
});


test('view-arm: 几何是 vanilla 4×12×4 像素盒 + 袖子（合并成一个 Mesh）', () => {
  // ⚠️ **字面量取自上游 `model.ts:161` 的 cube，不从 VIEW_ARM 派生**（policy §2.7 第 7 类）：
  // 断言输入若抄被测常量，注入「w: 4 → 5」时输入也变 5 → 断言恒真。
  const { arm } = makeArm();
  const pos = arm.mesh.geometry.attributes.position;
  // 手臂 24 顶点 + 袖子 24 顶点 = 48（合并几何，一份材质一个 Mesh）
  assertEqual(pos.count, 48, '手臂 + 袖子共 48 顶点（两个 BoxGeometry 合并）');
  assertNotNull(arm.mesh.geometry.attributes.uv, '须带 UV（皮肤贴图）');
  assertNotNull(arm.mesh.geometry.attributes.color, '须带灰阶顶点色（面间亮度，v3.46b）');

  // 手臂本体（前 24 顶点）的包围盒 = cube/16：x[-3,1]/16, y[-2,10]/16, z[-2,2]/16
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < 24; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  assertClose(x1 - x0, 4 / 16, 1e-6, '手臂宽 = 4px/16 = 0.25 格');
  assertClose(y1 - y0, 12 / 16, 1e-6, '手臂长 = 12px/16 = 0.75 格');
  assertClose(z1 - z0, 4 / 16, 1e-6, '手臂厚 = 4px/16 = 0.25 格');
  assertClose(x0, -3 / 16, 1e-6, '最小角 x = −3px/16');
  assertClose(y0, -2 / 16, 1e-6, '最小角 y = −2px/16');

  // 袖子（后 24 顶点）各向外扩 0.25px ⇒ 每维比手臂大 0.5px/16
  let sx0 = Infinity, sx1 = -Infinity;
  for (let i = 24; i < 48; i++) { sx0 = Math.min(sx0, pos.getX(i)); sx1 = Math.max(sx1, pos.getX(i)); }
  assertClose((sx1 - sx0) - (x1 - x0), 0.5 / 16, 1e-6, '袖子比手臂宽 0.5px/16（inflate 0.25 两侧）');
  assertTrue(sx0 < x0, '袖子须包住手臂（外侧）');
  arm.dispose();
});

test('view-arm: 六面 UV 落在皮肤图内，且手臂/袖子各取自己的段', () => {
  const { arm } = makeArm();
  const uv = arm.mesh.geometry.attributes.uv;
  const S = 64;
  // 全部 UV 必须在 [0,1]（越界会采到别的部件或 wrap 到边缘）
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    assertTrue(u >= 0 && u <= 1 && v >= 0 && v <= 1, `UV[${i}] 越界：(${u},${v})`);
  }
  // 手臂段（前 24）：u ∈ [40,56]/64，v_tex ∈ [1−32/64, 1−16/64] = [0.5, 0.75]
  for (let i = 0; i < 24; i++) {
    const u = uv.getX(i) * S, vPx = (1 - uv.getY(i)) * S;
    assertTrue(u >= 40 - 1e-6 && u <= 56 + 1e-6, `手臂 u 须在 [40,56]，实测 ${u}`);
    assertTrue(vPx >= 16 - 1e-6 && vPx <= 32 + 1e-6, `手臂 v_px 须在 [16,32]，实测 ${vPx}`);
  }
  // 袖子段（后 24）：v_px ∈ [32,48]
  for (let i = 24; i < 48; i++) {
    const vPx = (1 - uv.getY(i)) * S;
    assertTrue(vPx >= 32 - 1e-6 && vPx <= 48 + 1e-6, `袖子 v_px 须在 [32,48]，实测 ${vPx}`);
  }
  arm.dispose();
});

test('view-arm: 侧面几何上端 ↔ 贴图上行（v 轴不翻、前后面不镜像）', () => {
  // ⚠️ 这条抓的是 **v 轴翻转 + 面映射**两个静默失效：
  //   · v 不翻 ⇒ 整条手臂上下颠倒（所有计数判据全绿）；
  //   · front/back 写反 ⇒ 前后两面对调。
  // ⚠️ **v3.46b 后整条都是肤色**（用户裁定），故本条不再靠「袖口在哪一端」判，
  // 而是直接钉 **几何 y ↔ 贴图 v_px 的对应关系**（与配色无关，更稳）。
  const { arm } = makeArm();
  const pos = arm.mesh.geometry.attributes.position;
  const uv = arm.mesh.geometry.attributes.uv;
  const S = 64;
  // 只看手臂本体的四个侧面（|ny| < 0.5），按 y 分成上端/下端两组
  const nor = arm.mesh.geometry.attributes.normal;
  let topMaxV = -Infinity;   // 几何上端顶点的 v_px 最大值
  let bottomMinV = Infinity; // 几何下端顶点的 v_px 最小值
  const yMid = (-2 + 12 / 2) / 16;
  for (let i = 0; i < 24; i++) {
    if (Math.abs(nor.getY(i)) > 0.5) continue;   // 跳过顶/底面
    const vPx = (1 - uv.getY(i)) * S;
    if (pos.getY(i) > yMid) topMaxV = Math.max(topMaxV, vPx);
    else bottomMinV = Math.min(bottomMinV, vPx);
  }
  // 侧面 v_px 跨度 20..32（12 行）；几何上端 ↔ 贴图上行（v_px 小）
  assertClose(topMaxV, 20, 1e-6, '几何上端须对应贴图 v_px=20（侧面起始行）');
  assertClose(bottomMinV, 32, 1e-6, '几何下端须对应贴图 v_px=32（侧面末行）');
  arm.dispose();
});

test('view-arm: 面间亮度是灰阶（只改亮度不改色相）且两可见面拉开', () => {
  /**
   * v3.46b：用户裁定「整条手臂全肤色」后，Tier 4 实测到**78.6% 像素挤在同一
   * 亮度桶、无双峰** —— 即 v1.56「一个颜色、没立体感」的回归。根因：静止姿态下
   * 只有两个面可见（实测屏幕面积 +Z 3.57 / −X 2.09），而两面采同一张贴图
   * ⇒ 面间零明暗差。修法 = 烘焙**灰阶**面间亮度。
   *
   * ⚠️ **灰阶（r=g=b）是载荷性的**：用户要的是「跟手臂一样的色调」，
   * 任何带色偏的系数都会把肤色拉向另一个颜色（旧版 v1.57 那套幂律重映射就改色相）。
   */
  const { arm } = makeArm();
  const colors = arm.mesh.geometry.attributes.color;
  assertNotNull(colors, '几何须带 color 属性（面间亮度）');
  assertEqual(colors.itemSize, 3, '顶点色须为 RGB 三通道');
  // ① **逐顶点严格灰阶**
  for (let i = 0; i < colors.count; i++) {
    const r = colors.getX(i), g = colors.getY(i), b = colors.getZ(i);
    assertTrue(r === g && g === b,
      `顶点 ${i} 须是灰阶（不改色相），实测 (${r},${g},${b})`);
    assertTrue(r > 0.5 && r <= 1.0, `面亮度须在 (0.5,1]（不发黑），实测 ${r}`);
  }
  // ② **静止姿态的两个可见面（+Z 与 −X）须拉开**。
  // 实测屏幕面积 +Z 3.57 / −X 2.09，其余四面被几何自身挡住
  // ⇒ 它俩的差就是玩家能看到的全部立体感。
  const nor = arm.mesh.geometry.attributes.normal;
  const shadeOf = (pred) => {
    for (let i = 0; i < 24; i++) {
      if (pred(nor.getX(i), nor.getY(i), nor.getZ(i))) return colors.getX(i);
    }
    return null;
  };
  const pz = shadeOf((x, y, z) => z > 0.5);
  const nx = shadeOf((x) => x < -0.5);
  assertNotNull(pz, '需找到 +Z 面');
  assertNotNull(nx, '需找到 −X 面');
  const gap = (pz - nx) / pz;
  // 实测：pz=0.94 / nx=0.78 ⇒ gap 17.0%；阈 10% 两侧都不贴线。
  // 注入「六面同值」⇒ gap=0 ⇒ 真红（那正是本轮实测到的变平形态）。
  assertTrue(gap > 0.10,
    `两可见面亮度差须 > 10%（否则读作一个色块），实测 ${(gap * 100).toFixed(1)}%`);
  // ③ 顶面最亮、底面最暗（vanilla 面遮挡的方向不得写反）
  const py = shadeOf((x, y) => y > 0.5);
  const ny = shadeOf((x, y) => y < -0.5);
  assertTrue(py >= pz && py >= nx, '顶面须最亮');
  assertTrue(ny <= pz && ny <= nx, '底面须最暗');
  arm.dispose();
});

test('view-arm: 静止姿态的相机空间锚点（上游变换链在本仓相机下可直接用）', () => {
  // ⚠️ **锚点是实测值，不是从 VIEW_ARM 算出来的**（policy §2.7 第 7 类）。
  // 来源：复刻上游 11 步链投影手臂盒 8 角（fov 70 / near 0.1）的离线探针，
  // 见设计稿 §4.3 的表。这里判**手端中心**（几何 y 最小端的中心）与**肩端中心**。
  const { arm } = makeArm();
  arm.update(1);   // drawProgress → 1，equip = 0
  const m = new THREE.Matrix4().compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
  // 手臂盒局部角：手端 y = −2/16，肩端 y = 10/16；x/z 中心 = (−3+1)/2/16 与 0
  const hand = new THREE.Vector3((-3 + 2) / 16, -2 / 16, 0).applyMatrix4(m);
  const shoulder = new THREE.Vector3((-3 + 2) / 16, 10 / 16, 0).applyMatrix4(m);
  // 实测（swing=0，**v3.60 视图缩放 0.35 后**）：手端 z = −0.184843、肩端 z = −0.383326。
  // 旧带 [−1.6,−0.3] 是未缩放口径（手端 −0.528），缩放后必须同除 s 重标，
  // 否则它描述的是一个已不存在的尺度（policy：不放宽阀值，而是按新口径重标）。
  // 新带取 [−0.56,−0.105] = 旧带 × 0.35；实测值 −0.1848 两侧都不贴线。
  assertTrue(hand.z < -0.1, `手端须在相机前方（z < −0.1），实测 ${hand.z}`);
  assertTrue(shoulder.z < -0.1, `肩端须在相机前方，实测 ${shoulder.z}`);
  assertTrue(hand.z > -0.56 && hand.z < -0.105,
    `手端 z 须落在缩放后的实测带 [−0.56,−0.105]，实测 ${hand.z}`);
  // 手臂在**右侧**（相机空间 x > 0）且偏下（y < 0）—— 原版第一人称右手的方位
  assertTrue(hand.x > 0, `右手须在相机空间右侧，实测 x=${hand.x}`);
  assertTrue(hand.y < 0, `右手须偏下，实测 y=${hand.y}`);
  arm.dispose();
});

test('view-arm: 挥动时长 = 上游 6 tick（0.1s），结束严格回位', () => {
  const { arm } = makeArm();
  arm.update(1);
  // 字面量 6/60（上游 `swingDuration()` 返回 6 tick @20tps）
  assertClose(VIEW_ARM.swingDuration, 0.1, 1e-12, '挥动时长须是 6 tick = 0.1s');
  const rest = arm.mesh.position.clone();
  const restQ = arm.mesh.quaternion.clone();
  arm.swing();
  assertEqual(arm.swingProgress, 0, 'swing() 后进度从 0 起');
  arm.update(0.1);
  assertEqual(arm.swingProgress, 1, '一个时长后进度到 1');
  // ⚠️ **逐位回位**（不是「接近」）：上游 swing=1 时四条曲线全部归零，
  // 变换链逐条与 swing=0 相同 ⇒ 矩阵逐位相同。
  assertClose(arm.mesh.position.distanceTo(rest), 0, 1e-12, '结束位置须逐位回到静止');
  assertClose(Math.abs(arm.mesh.quaternion.dot(restQ)), 1, 1e-12, '结束姿态须逐位回到静止');
  arm.dispose();
});

test('view-arm: 挥动中手端向前下方探出（快出曲线，峰值在前半段）', () => {
  const { arm } = makeArm();
  arm.update(1);
  const m = new THREE.Matrix4();
  const handZ = () => {
    m.compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
    return new THREE.Vector3((-3 + 2) / 16, -2 / 16, 0).applyMatrix4(m).z;
  };
  const restZ = handZ();
  arm.swing();
  const samples = [];
  // 20 等分采样（每步 0.005s = 时长 1/20）
  for (let i = 1; i <= 20; i++) {
    arm.update(0.1 / 20);
    samples.push({ p: arm.swingProgress, z: handZ() });
  }
  const deepest = samples.reduce((a, b) => (b.z < a.z ? b : a), samples[0]);
  // 手端须真的向前探（z 更负）—— 实测 swing=0.5 时整盒 zMin 从 −1.185 到 −1.533
  assertTrue(deepest.z < restZ - 0.05,
    `挥动须让手端向前探（Δz < −0.05），实测 rest=${restZ} deepest=${deepest.z}`);
  // 快出：峰值在前 60%（上游主摆动 `sin(√p·π)` 峰在 p=0.25，复合后实测偏后一点）
  assertTrue(deepest.p <= 0.6, `前探峰值须在前 60%（快出），实测 p=${deepest.p}`);
  arm.dispose();
});

test('view-arm: 挥动有横摆与甩腕（长轴真的转了，不是单轴下压）', () => {
  /**
   * ⚠️ **判据落在「手臂长轴的朝向」而不是「手端 x 位移」**（本轮实测踩到）：
   * 上游 `f2 = −0.3·sin(√p·π)` 的横向平移在**骨骼空间**，经 11 步链后落到相机空间
   * 只剩 **0.0357 格**（实测）—— 拿 0.05 当阈是假红。而真正读作「挥臂」的是
   * **长轴转向**：实测长轴夹角峰 **58.5°**、水平投影角峰 **69.3°**
   *（对应上游 `rotY(f·sin(√p·π)·70)` 的主摆动 70°）。
   */
  const { arm } = makeArm();
  arm.update(1);
  const m = new THREE.Matrix4();
  const at = (ly) => {
    m.compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
    return new THREE.Vector3(-1 / 16, ly, 0).applyMatrix4(m);
  };
  const axis = () => at(10 / 16).sub(at(-2 / 16)).normalize();
  const restAxis = axis();
  const restYaw = Math.atan2(restAxis.x, -restAxis.z);
  arm.swing();
  let maxAngle = 0; let maxYaw = 0; let peakP = 0;
  for (let i = 1; i <= 40; i++) {
    arm.update(0.1 / 40);
    const a = axis();
    const ang = a.angleTo(restAxis);
    if (ang > maxAngle) { maxAngle = ang; peakP = arm.swingProgress; }
    maxYaw = Math.max(maxYaw, Math.abs(Math.atan2(a.x, -a.z) - restYaw));
  }
  // 主摆动：上游 70°，实测长轴夹角峰 58.5° / 水平投影角峰 69.3°
  // 阈取 40°（两侧都不贴线）；注入「去掉 rotY(70°) 那一步」⇒ 长轴只剩 pitch 分量 ⇒ 真红。
  assertTrue(maxAngle > 40 * Math.PI / 180,
    `长轴夹角峰须 > 40°（上游主摆动 70°），实测 ${(maxAngle * 180 / Math.PI).toFixed(1)}°`);
  assertTrue(maxYaw > 40 * Math.PI / 180,
    `长轴水平投影角峰须 > 40°（横摆），实测 ${(maxYaw * 180 / Math.PI).toFixed(1)}°`);
  // 快出：主摆动峰在 p≈0.25（实测 0.27）
  assertTrue(peakP <= 0.45, `横摆峰须在前 45%（sin(√p·π) 峰在 0.25），实测 p=${peakP}`);
  arm.dispose();
});

test('view-arm: drawProgress 从 0 起渐入（equip 下移），完成后就位', () => {
  const { arm } = makeArm();
  arm.setWeapon('arm');
  const y0 = arm.mesh.position.y;
  arm.update(1 / 60);
  const y1 = arm.mesh.position.y;
  assertTrue(y1 > y0, `渐入须让手臂上移（equip 下移量减小），实测 ${y0} → ${y1}`);
  for (let i = 0; i < 60; i++) arm.update(1 / 60);
  const yRest = arm.mesh.position.y;
  arm.update(1 / 60);
  assertClose(arm.mesh.position.y, yRest, 1e-12, '就位后须幂等（不再移动）');
  arm.dispose();
});

test('view-arm: 帧率无关 —— 粗步长与细步长在同一时刻落到同一姿态', () => {
  const coarse = makeArm();
  const fine = makeArm();
  coarse.arm.update(1); fine.arm.update(1);
  coarse.arm.swing(); fine.arm.swing();
  // 粗：2 步 × 0.025s；细：25 步 × 0.002s ⇒ 同为 0.05s（p=0.5）
  for (let i = 0; i < 2; i++) coarse.arm.update(0.025);
  for (let i = 0; i < 25; i++) fine.arm.update(0.002);
  assertClose(coarse.arm.swingProgress, fine.arm.swingProgress, 1e-9, '进度须帧率无关');
  assertClose(coarse.arm.mesh.position.distanceTo(fine.arm.mesh.position), 0, 1e-9,
    '同一时刻位置须帧率无关');
  coarse.arm.dispose(); fine.arm.dispose();
});

test('view-arm: 连续挥动每次都从头开始，不残留上一次的弧', () => {
  const { arm } = makeArm();
  arm.update(1);
  const rest = arm.mesh.position.clone();
  for (let n = 0; n < 3; n++) {
    arm.swing();
    arm.update(VIEW_ARM.swingDuration);
    assertClose(arm.mesh.position.distanceTo(rest), 0, 1e-12,
      `第 ${n + 1} 次挥动后须逐位回到静止（无残留弧）`);
  }
  arm.dispose();
});

test('view-arm: 步态 bob 静止时严格归零，跑动时有位移与滚转', () => {
  const { arm } = makeArm();
  arm.update(1);
  const rest = arm.mesh.position.clone();
  const restQ = arm.mesh.quaternion.clone();
  // amp = 0（静止）⇒ 逐位等于无 bob
  arm.update(1 / 60, { bobPhase: 1.234, bobAmp: 0 });
  assertClose(arm.mesh.position.distanceTo(rest), 0, 1e-12, 'amp=0 时位置须逐位不变');
  assertClose(arm.mesh.quaternion.angleTo(restQ), 0, 1e-12, 'amp=0 时姿态须逐位不变');
  // amp = 1（全速）⇒ 位移与滚转都要发生
  let maxD = 0; let maxAngle = 0;
  for (let i = 0; i < 60; i++) {
    arm.update(1 / 60, { bobPhase: i * 0.2, bobAmp: 1 });
    maxD = Math.max(maxD, arm.mesh.position.distanceTo(rest));
    maxAngle = Math.max(maxAngle, arm.mesh.quaternion.angleTo(restQ));
  }
  // 幅度上界 = 两个平移分量的合成 **+ 滚转绕相机原点的杆臂效应**。
  // ⚠️ **不能只取 hypot(bobX, bobY)**（本轮实测踩到）：bob 的 roll 是绕**相机原点**
  // 转整个手臂，而手臂中心离原点 **1.168 格** ⇒ 额外带来 ≈ 1.168 × 0.018 = 0.021 格
  // 位移。实测总位移峰 **0.0283**，而纯平移上界只有 0.0184 ⇒ 旧阈是假红。
  const restLen = rest.length();
  const bound = Math.hypot(VIEW_ARM.bobX, VIEW_ARM.bobY) + restLen * VIEW_ARM.bobRoll;
  assertTrue(maxD > Math.hypot(VIEW_ARM.bobX, VIEW_ARM.bobY) * 0.5,
    `跑动位移须达平移量级，实测 ${maxD}`);
  assertTrue(maxD <= bound + 1e-9, `跑动位移不得超上界 ${bound}，实测 ${maxD}`);
  assertTrue(maxAngle > VIEW_ARM.bobRoll * 0.5,
    `跑动须有滚转（>${VIEW_ARM.bobRoll * 0.5} rad），实测 ${maxAngle}`);
  assertTrue(maxAngle <= VIEW_ARM.bobRoll + 1e-9,
    `滚转不得超配置上界 ${VIEW_ARM.bobRoll}，实测 ${maxAngle}`);
  arm.dispose();
});

test('view-arm: 步态 y 只向下（脚步落地的观感），x 双侧摆动', () => {
  const { arm } = makeArm();
  arm.update(1);
  const restY = arm.mesh.position.y;
  const restX = arm.mesh.position.x;
  let up = 0; let down = 0; let left = 0; let right = 0;
  for (let i = 0; i < 120; i++) {
    arm.update(1 / 120, { bobPhase: i * 0.1, bobAmp: 1 });
    const dy = arm.mesh.position.y - restY;
    const dx = arm.mesh.position.x - restX;
    if (dy > 1e-9) up++; else if (dy < -1e-9) down++;
    if (dx > 1e-9) right++; else if (dx < -1e-9) left++;
  }
  // 上游 `-|sin(ph)|*bobY*amp` ⇒ y 恒非正
  assertEqual(up, 0, `步态 y 须只向下，实测有 ${up} 帧向上`);
  assertTrue(down > 60, `步态 y 须确实下探，实测 ${down} 帧`);
  // 上游 `cos(ph)*bobX*amp` ⇒ x 双侧
  assertTrue(left > 20 && right > 20, `步态 x 须双侧摆动，实测 左${left}/右${right}`);
  arm.dispose();
});

// ------------------------------------------------------- 视图缩放（v3.60）
//
// 用户 2026-11-30：「玩家的手的建模有点太大了……向前靠近前面的方块，手臂就会埋进去
// ……把手臂的大小做一个缩小，缩小向玩家距离，但让玩家在第一视角的呈现中跟原来是
// 完全一样的」。
//
// **机制**：透视投影对「绕眼睛的均匀缩放」恒等 —— `proj(S(s)·M·v) ≡ proj(M·v)`
//（x/(−z) 与 y/(−z) 里 s 上下相消）。所以整条相机空间变换链左乘 S(s) 后，
// **屏幕逐像素不变**，而世界空间占位按 s 缩小 ⇒ 不再伸进前方方块。
//
// ☠️ **两种半吊子实现都会毁掉观感**（本轮实测，判别力已量化）：
//   · 只缩几何（`mesh.scale=s`，位移不缩）⇒ 屏幕最大偏差 **556.8 px**；
//   · 只缩位移（`mesh.position×s`，几何不缩）⇒ 屏幕最大偏差 **46874 px**。
// 正确实现实测偏差 **8.2e-13 px**。故「屏幕恒等」这条判据阈取 0.01px 即可把两者都抓死。

test('view-arm: 视图缩放常量 = 0.35，且几何仍是上游原始像素盒（缩放只在姿态层）', () => {
  // ⚠️ **几何不许改**：上游 4×12×4 像素是 UV 版式的依据，改几何会让皮肤采样错位。
  // 缩放必须落在**姿态矩阵**（相机空间），几何保持原样。
  assertEqual(VIEW_ARM.viewScale, VIEW_SCALE, '视图缩放须是用户裁定的 0.35');
  assertTrue(Object.isFrozen(VIEW_ARM), 'VIEW_ARM 须冻结');
  const { arm } = makeArm();
  const pos = arm.mesh.geometry.attributes.position;
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (let i = 0; i < 24; i++) {
    x0 = Math.min(x0, pos.getX(i)); x1 = Math.max(x1, pos.getX(i));
    y0 = Math.min(y0, pos.getY(i)); y1 = Math.max(y1, pos.getY(i));
  }
  assertClose(x1 - x0, 4 / 16, 1e-6, '几何宽仍须是 4px/16（缩放不得烘进几何）');
  assertClose(y1 - y0, 12 / 16, 1e-6, '几何长仍须是 12px/16');
  // mesh.scale 承担缩放（decompose 出来的），故它必须是 s 而不是 1
  arm.update(1);
  assertClose(arm.mesh.scale.x, VIEW_SCALE, 1e-12, 'mesh.scale.x 须 = 视图缩放');
  assertClose(arm.mesh.scale.y, VIEW_SCALE, 1e-12, 'mesh.scale.y 须 = 视图缩放');
  assertClose(arm.mesh.scale.z, VIEW_SCALE, 1e-12, 'mesh.scale.z 须 = 视图缩放（均匀，否则观感变形）');
  arm.dispose();
});

test('view-arm: 缩放后屏幕投影与未缩放逐像素相同（全状态扫描）', () => {
  /**
   * 这是本轮的**核心不变式**：用户要「第一视角呈现跟原来完全一样」。
   *
   * 判据 = 单变量 A/B：同一状态下一侧走 `armPoseMatrix`（未缩放的原始链），
   * 另一侧走 mesh 的实际姿态；两侧投影**真实几何全部 48 顶点**到屏幕比最大距离。
   *
   * ⚠️ **对照侧必须含 bob**：bob 也在相机空间，若实现只缩了链内而漏了 bob，
   * 静止用例全绿而跑动时手臂会漂。故扫描覆盖 swing × equip × bobPhase。
   */
  const { arm } = makeArm();
  const pos = arm.mesh.geometry.attributes.position;
  const locals = [];
  for (let i = 0; i < pos.count; i++) {
    locals.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
  }
  const m = new THREE.Matrix4();
  let maxDev = 0;
  let worst = null;
  for (let si = 0; si <= 10; si++) {
    const swing = si / 10;
    for (let ei = 0; ei <= 4; ei++) {
      const equip = ei / 4;
      for (let bi = 0; bi < 12; bi++) {
        const ph = bi * Math.PI / 6;
        // 被测侧：真实 mesh 姿态（含 bob）
        driveArm(arm, swing, equip, ph, 1);
        m.compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
        // 对照侧：原始未缩放链 + 同一 bob（**字面量口径**，不经 VIEW_ARM）
        const ref = armPoseMatrix(swing, equip);
        ref.premultiply(new THREE.Matrix4().makeTranslation(
          Math.cos(ph) * 0.012, -Math.abs(Math.sin(ph)) * 0.014, 0));
        ref.premultiply(new THREE.Matrix4().makeRotationZ(Math.sin(ph) * 0.018));
        for (const l of locals) {
          const a = toScreen(l.clone().applyMatrix4(ref));
          const b = toScreen(l.clone().applyMatrix4(m));
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (d > maxDev) { maxDev = d; worst = { swing, equip, ph }; }
        }
      }
    }
  }
  // 实测正确实现 8.2e-13 px；阈 0.01px 两侧都不贴线，且两种半吊子实现（556.8 / 46874 px）必红。
  assertTrue(maxDev < 0.01,
    `缩放后屏幕投影须与未缩放逐像素相同（<0.01px），实测 ${maxDev.toExponential(3)}px @ ${JSON.stringify(worst)}`);
  // 前提：投影确实落在屏幕上（防「两侧都投到无穷远」使相等断言恒真）
  driveArm(arm, 1, 0, 0, 0);
  m.compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
  const handScreen = toScreen(locals[0].clone().applyMatrix4(m));
  assertTrue(Number.isFinite(handScreen[0]) && Number.isFinite(handScreen[1]),
    '前提：投影须是有限值');
  assertTrue(handScreen[0] > PROBE_W * 0.5, `前提：手臂须在右半屏，实测 x=${handScreen[0]}`);
  arm.dispose();
});

test('view-arm: 缩放后世界占位真的变小（静止贴墙穿模 0.909 → 0.123 格）', () => {
  /**
   * ⚠️ **判据落在世界空间的绝对量，不是「屏幕看起来小了」** —— 屏幕恒等是上一条，
   * 这一条抓的是「屏幕对了但世界没缩」（例如把 s 乘到了投影而不是模型矩阵）。
   *
   * 实测（真实几何 48 顶点，含袖子外扩）：
   *   s=1    静止 zMin = −1.208594 ⇒ 贴墙穿模 **0.908594** 格
   *   s=0.35 静止 zMin = −0.423008 ⇒ 贴墙穿模 **0.123008** 格（−86.5%）
   * 阈取 0.25 格：s=1 必红，s=0.35 留一倍余量；s≥0.6 也会红（0.425）。
   */
  const { arm } = makeArm();
  arm.update(1);
  const { zMin, zMax } = geometryZRange(arm);
  const pen = wallPenetration(zMin);
  assertTrue(pen < 0.25,
    `静止贴墙穿模须 < 0.25 格（缩放前实测 0.909），实测 ${pen.toFixed(6)}`);
  assertTrue(pen > 0, '前提：仍须有可测的前伸（否则可能是手臂根本没画）');
  // 世界前伸总量 = 眼睛到手臂最远端；缩放前 1.209 格，缩放后 0.423 格
  assertTrue(-zMin < 0.6, `手臂最远端离眼睛须 < 0.6 格（缩放前 1.209），实测 ${(-zMin).toFixed(6)}`);
  // 近平面守卫：缩放把整条链拉近眼睛，**不得越过 near**（否则手臂被近平面切掉）
  assertTrue(-zMax > CAMERA_NEAR,
    `静止最近端须在近平面之外（> ${CAMERA_NEAR}），实测 ${(-zMax).toFixed(6)}`);
  arm.dispose();
});

test('view-arm: 挥动 + 跑动全程既不越过近平面、穿模也小于缩放前一半', () => {
  /**
   * 全状态扫描（挥动 41 档 × bob 32 相位 + 收起 21 档）。
   *
   * 实测 s=0.35：
   *   最大穿模 **0.2458** 格（p≈0.53；缩放前 1.2593）
   *   最贴近平面 **0.1316**（p≈0.015）⇒ 余量 **0.0316** 格
   * 阈：穿模 < 0.5（缩放前 1.259 必红）、近平面余量 > 0.01（s≤0.25 时余量为负 ⇒ 必红）。
   */
  const { arm } = makeArm();
  let worstPen = 0;
  let minNearMargin = Infinity;
  const scan = (swing, equip) => {
    for (let bi = 0; bi < 32; bi++) {
      driveArm(arm, swing, equip, bi * Math.PI / 16, 1);
      const { zMin, zMax } = geometryZRange(arm);
      worstPen = Math.max(worstPen, wallPenetration(zMin));
      minNearMargin = Math.min(minNearMargin, -zMax - CAMERA_NEAR);
    }
  };
  for (let i = 0; i <= 40; i++) scan(i / 40, 0);
  for (let i = 0; i <= 20; i++) scan(1, i / 20);
  assertTrue(worstPen < 0.5,
    `挥动+跑动全程穿模须 < 0.5 格（缩放前实测 1.259），实测 ${worstPen.toFixed(6)}`);
  assertTrue(worstPen > 0.05, '前提：挥动确实前探（否则本条零判别力）');
  assertTrue(minNearMargin > 0.01,
    `全程须在近平面之外且留 >0.01 格余量，实测最小余量 ${minNearMargin.toFixed(6)}`);
  arm.dispose();
});

test('view-arm: 缩放不改朝向（长轴逐位不变），只改位置与均匀 scale', () => {
  /**
   * 「动作相对位置保持一样」的硬判据：缩放是**相似变换**，不得掺进任何旋转。
   * 若有人用「绕某点旋转 + 平移」凑位置，长轴朝向会变 ⇒ 本条真红。
   *
   * ☠️ **判据不能落在 `quaternion.angleTo` 上**（本轮实测踩到，同
   * `test-view-bob-wiring.js` 的 minigun 万向锁教训）：`Matrix4.decompose` 的
   * 四元数提取在迹接近零的分支上有浮点敏感度 —— **同一实例重复跑两次
   * `update(0)`、什么都不改，swing=0.25 时也恒差 2.98e-8 rad**（实测）。
   * 拿 1e-9 当阀是假红。改比**真实几何的长轴方向**（两点差归一化，与 scale 无关）：
   * 实测七个相位全部 **0.000e+0**，而任何旋转污染都会给它非零值。
   */
  const { arm } = makeArm();
  const axisOf = (m) => {
    const a = new THREE.Vector3(-1 / 16, -2 / 16, 0).applyMatrix4(m);
    const b = new THREE.Vector3(-1 / 16, 10 / 16, 0).applyMatrix4(m);
    return b.sub(a).normalize();
  };
  const m = new THREE.Matrix4();
  for (const swing of [0, 0.1, 0.25, 0.5, 0.707, 0.9, 1]) {
    driveArm(arm, swing, 0, 0.7, 1);
    const ref = armPoseMatrix(swing, 0);
    ref.premultiply(new THREE.Matrix4().makeTranslation(
      Math.cos(0.7) * 0.012, -Math.abs(Math.sin(0.7)) * 0.014, 0));
    ref.premultiply(new THREE.Matrix4().makeRotationZ(Math.sin(0.7) * 0.018));
    const rp = new THREE.Vector3(); const rq = new THREE.Quaternion(); const rs = new THREE.Vector3();
    ref.decompose(rp, rq, rs);
    m.compose(arm.mesh.position, arm.mesh.quaternion, arm.mesh.scale);
    // 长轴朝向逐位不变（实测 0）—— 这才是「动作一样」的几何含义
    assertClose(axisOf(m).angleTo(axisOf(ref)), 0, 1e-9,
      `swing=${swing} 时长轴朝向须与未缩放链逐位相同`);
    // 位置严格按 s 缩（实测比值 0.350000000000）
    assertClose(arm.mesh.position.distanceTo(rp.clone().multiplyScalar(VIEW_SCALE)), 0, 1e-12,
      `swing=${swing} 时位置须 = 未缩放位置 × ${VIEW_SCALE}`);
    // 均匀 scale（非均匀会让手臂变胖/变短，观感变形）
    assertClose(arm.mesh.scale.x, VIEW_SCALE, 1e-12, 'scale.x');
    assertClose(arm.mesh.scale.y, VIEW_SCALE, 1e-12, 'scale.y');
    assertClose(arm.mesh.scale.z, VIEW_SCALE, 1e-12, 'scale.z');
  }
  arm.dispose();
});

test('view-arm: 常量冻结，且步态幅度与共享配置同源（红线 1）', () => {
  assertTrue(Object.isFrozen(VIEW_ARM), 'VIEW_ARM 须冻结');
  assertTrue(Object.isFrozen(VIEW_ARM.cube), 'cube 须冻结');
  assertTrue(Object.isFrozen(VIEW_ARM.pivot), 'pivot 须冻结');
  assertTrue(Object.isFrozen(ARM_POSE), 'ARM_POSE 须冻结');
  assertTrue(Object.isFrozen(PLAYER_SKIN_UV.arm), 'UV 表须冻结');
  // ⚠️ **同源断言**：三个视图模型（KV-9 / 手臂 / 剑）共用 VIEW_BOB，
  // 任一处写死字面量都会让这条 FAIL（那是「改一处另两处不跟」的静默漂移）。
  assertEqual(VIEW_ARM.bobX, VIEW_BOB.x, 'bobX 须来自 VIEW_BOB');
  assertEqual(VIEW_ARM.bobY, VIEW_BOB.y, 'bobY 须来自 VIEW_BOB');
  assertEqual(VIEW_ARM.bobRoll, VIEW_BOB.roll, 'bobRoll 须来自 VIEW_BOB');
  // 旧实现的常量必须**真的不存在**（留着就是死字段，改它们不会有任何可见变化）
  assertUndefined(VIEW_ARM.faceShade);
  assertUndefined(VIEW_ARM.lightDir);
  assertUndefined(VIEW_ARM.shadeLow);
  assertUndefined(VIEW_ARM.shadeHigh);
  assertUndefined(VIEW_ARM.lengthFade);
  assertUndefined(VIEW_ARM.restPitch);
  assertUndefined(VIEW_ARM.swingArc);
  assertUndefined(VIEW_ARM.color);
});