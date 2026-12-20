// src/tests/test-arm-dig.js — 手臂四连挥挖掘状态机（2026-12-09 用户裁定 / 2026-12-10 节奏修订 / 2026-12-20 四连挥）
// three-free 纯函数，Node 可跑。判据见设计稿 §5.1 与修订 §8。
//
// ## 2026-12-20 四连挥（用户裁定）
//   · `ARM_DIG_SWINGS` 3 → **4**：第 1 挥不出裂痕、第 2 挥轻裂痕、第 3 挥重裂痕、第 4 挥挥完删除；
//   · 节奏不变（挥 0.1s + 停 0.15s，周期 0.25s）⇒ 一整轮 0.85s（原 0.6s）。
//
// ## 2026-12-10 修订（用户实玩：「单击左键就挥一次」「两次挥动之间要有间隔」）
//   · 两次挥动之间**有停顿**（`ARM_DIG_GAP_SECONDS` = 0.15s），周期 = 挥 + 停；
//   · 单击（按住 < 一个周期）**恰好起 1 次挥动** —— 现状实测单击会起 2 次；
//   · `completed` 帧**不得**再起挥动 —— 现状实测整轮是 5 次 `swing()` 而不是 3 次。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import {
  ARM_DIG_SWINGS, ARM_DIG_SWING_SECONDS, ARM_DIG_GAP_SECONDS, ARM_DIG_CYCLE_SECONDS,
  createArmDig, armDigStart, armDigAdvance, armDigReset, armDigCrackStage,
} from '../player/weapons/arm-dig.js';
import { ARM_SWING_DURATION } from '../render/view-arm-data.js';
// 徒手四连挥每一挥的敲击音（用户 2026-12-20）：素材契约在本文件里钉 ——
// audio-config.js 是 three-free 纯数据，Node 可 import（与 test-firework-wiring.js 同手法）。
import {
  ARM_DIG_SWING_SOUND, ARM_HIT_SOUND,
  SOUND_IDS, SOUND_VOLUMES, SOUND_VOICE_LIMITS, DEFAULT_SOUND_VOICES, soundFileName,
} from '../render/audio-config.js';

const DT = 1 / 60;

/**
 * 模拟玩家真实路径：`primaryDown → _armDigBegin`（交互未命中）→ 每帧 `_armDigUpdate(dt)`
 * → 到 `holdSeconds` 时 `primaryUp`（`armDigReset`）。
 *
 * ⚠️ **零步长那一次是接线的一部分**（`_armDigBegin` 同步调 `_armDigUpdate(0)` 起第 1 挥），
 * 故本模拟也必须在 `armDigStart` 之后先推一次 0 —— 漏掉它会让「单击恰好 1 次」变成恒真。
 * @param {number} holdSeconds 按住时长
 * @param {{totalSeconds?: number}} [opts]
 */
function simulateHold(holdSeconds, { totalSeconds = 1.5 } = {}) {
  const s = createArmDig();
  /** @type {number[]} 每次起挥的时刻（秒） */
  const startTimes = [];
  let starts = 0, completed = false, completedAt = null, t = 0, released = false;
  armDigStart(s);
  if (armDigAdvance(s, 0).swingStarted) { starts++; startTimes.push(0); }
  for (let f = 0; f < Math.round(totalSeconds / DT); f++) {
    const r = armDigAdvance(s, DT);
    t += DT;
    if (r.swingStarted) { starts++; startTimes.push(t); }
    if (r.completed && !completed) { completed = true; completedAt = t; }
    if (!released && t >= holdSeconds) { armDigReset(s); released = true; }
  }
  return { starts, completed, completedAt, startTimes, state: s };
}

test('arm-dig: 常量 —— 四次；单次时长派生自 ARM_SWING_DURATION；停顿 0.15s；周期派生（红线 1）', () => {
  assertEqual(ARM_DIG_SWINGS, 4, '用户 2026-12-20 裁定：四连挥');
  assertEqual(ARM_DIG_SWING_SECONDS, ARM_SWING_DURATION, '不得写第二份 0.1');
  assertEqual(ARM_DIG_GAP_SECONDS, 0.15, '用户 2026-12-10 裁定：两次挥动之间停 0.15s');
  assertEqual(ARM_DIG_CYCLE_SECONDS, ARM_DIG_SWING_SECONDS + ARM_DIG_GAP_SECONDS,
    '周期必须派生（不得写第二份 0.25）');
});

test('arm-dig: 按住 ⇒ 起第 2/3/4 挥，第 4 挥**挥完**的瞬间 completed', () => {
  const r = simulateHold(2);   // 按住 2s，跨过整轮
  assertEqual(r.starts, 4, '一整轮恰好起 4 次挥动');
  assertTrue(r.completed, '第 4 挥挥完必须 completed');
  // ☠️ 删除必须落在「第 4 挥挥完」而不是「第 4 挥起点」：`(N-1)·CYCLE + SWING`
  const expected = (ARM_DIG_SWINGS - 1) * ARM_DIG_CYCLE_SECONDS + ARM_DIG_SWING_SECONDS;
  assertTrue(Math.abs(r.completedAt - expected) <= DT + 1e-9,
    `completed 时刻必须 = 第 4 挥挥完（${expected}s），实测 ${r.completedAt}`);
});

test('arm-dig: completed 后 holding=false —— 按住不放不开第二轮（用户否决连删）', () => {
  const s = createArmDig();
  armDigStart(s);
  for (let i = 0; i < 180 && s.holding; i++) armDigAdvance(s, DT);
  assertFalse(s.holding, '一轮结束必须停止');
  const before = s.swingsDone;
  for (let i = 0; i < 120; i++) armDigAdvance(s, DT);
  assertEqual(s.swingsDone, before, '继续按住不得推进');
});

test('arm-dig: 单击（start 后立刻 reset）⇒ 零完成、零累计', () => {
  const s = createArmDig();
  armDigStart(s);
  armDigReset(s);
  const r = armDigAdvance(s, 0.6);
  assertFalse(r.completed, '单击不得 completed');
  assertEqual(s.swingsDone, 0, '单击不得累计');
});

test('arm-dig: 半途松手清零（起挥数与挥完数都要清），再按从 0 起算', () => {
  const s = createArmDig();
  armDigStart(s);
  for (let i = 0; i < 30; i++) armDigAdvance(s, DT);   // 0.5s = 起 3 挥、挥完 2 次
  assertEqual(s.swingsStarted, 3, '前提：已起 3 挥');
  assertEqual(s.swingsDone, 2, '前提：已挥完 2 次');
  armDigReset(s);
  assertEqual(s.swingsDone, 0, '松手清零');
  assertEqual(s.swingsStarted, 0, '起挥计数也必须清零（否则松手后再按会少挥）');
  armDigStart(s);
  let completed = false;
  for (let i = 0; i < 180 && !completed; i++) completed = armDigAdvance(s, DT).completed;
  assertTrue(completed, '重新按满 4 次才 completed');
});

test('arm-dig: 帧率无关 —— dt=0.9 一步到位与细推进结果一致', () => {
  const a = createArmDig(); armDigStart(a);
  const ra = armDigAdvance(a, 0.9);
  const b = createArmDig(); armDigStart(b);
  let rb = null;
  for (let i = 0; i < 180; i++) { const r = armDigAdvance(b, DT); if (r.completed) { rb = r; break; } }
  assertTrue(ra.completed, '粗步长必须 completed（否则卡顿帧会漏删）');
  assertEqual(ra.completed, rb?.completed, '粗细步长 completed 必须一致');
  assertFalse(ra.swingStarted, 'completed 帧不得再起挥动');
});

test('arm-dig: start 后零步长推进就要起第 1 挥（不白等一个周期）', () => {
  const s = createArmDig();
  armDigStart(s);
  assertTrue(armDigAdvance(s, 0).swingStarted, 'start 后立刻起第一次挥动');
  assertFalse(armDigAdvance(s, 0).swingStarted, '零步长再推一次不得重复起挥');
});

test('arm-dig: 单击（按住 30~230ms）恰好起 1 次挥动 —— 用户 2026-12-10 诉求', () => {
  for (const ms of [30, 60, 100, 150, 200, 230]) {
    const r = simulateHold(ms / 1000);
    assertEqual(r.starts, 1, `按住 ${ms}ms（单击）必须恰好挥 1 次`);
    assertFalse(r.completed, `按住 ${ms}ms 不得删除`);
  }
});

test('arm-dig: 相邻两次挥动的起点间隔恒 = 周期（挥 0.1s + 停 0.15s）', () => {
  const r = simulateHold(2);
  assertEqual(r.startTimes.length, 4, '前提：整轮 4 次');
  for (let i = 1; i < r.startTimes.length; i++) {
    const gap = r.startTimes[i] - r.startTimes[i - 1];
    assertTrue(Math.abs(gap - ARM_DIG_CYCLE_SECONDS) <= DT + 1e-9,
      `第 ${i + 1} 次的间隔必须 = ${ARM_DIG_CYCLE_SECONDS}s（实测 ${gap}）`);
  }
});

test('arm-dig: completed 帧必须 swingStarted=false —— 整轮恰好 4 次，不得出现第 5 次', () => {
  const s = createArmDig();
  armDigStart(s);
  let starts = 0, completedFrameStarted = null;
  if (armDigAdvance(s, 0).swingStarted) starts++;
  for (let i = 0; i < 180 && s.holding; i++) {
    const r = armDigAdvance(s, DT);
    if (r.swingStarted) starts++;
    if (r.completed) completedFrameStarted = r.swingStarted;
  }
  assertEqual(starts, 4, '整轮恰好起 4 次挥动');
  assertFalse(completedFrameStarted, 'completed 帧不得再起挥动（否则整轮出现第 5 次）');
  assertEqual(s.swingsStarted, ARM_DIG_SWINGS, '状态里的起挥计数必须封顶在 4');
});

// ---------- 2026-12-20：四连挥的裂痕档位 ----------

test('arm-dig: 裂痕档位按「已挥完次数」派生 —— 第 1 挥不出、第 2 挥轻、第 3 挥重，起挥未挥完不出裂痕', () => {
  const s = createArmDig();
  assertEqual(armDigCrackStage(s), 0, '初始无裂痕');
  armDigStart(s);
  assertEqual(armDigCrackStage(s), 0, 'start 后（第 1 挥刚起、尚未挥完）无裂痕');
  // 第 1 挥挥完（0.1s，60fps 下 6 帧）→ 仍无裂痕（用户 2026-12-20 裁定）
  for (let i = 0; i < 6; i++) armDigAdvance(s, DT);
  assertEqual(s.swingsDone, 1, '前提：第 1 挥已挥完');
  assertEqual(armDigCrackStage(s), 0, '第 1 挥完 → 不出裂痕');
  // 第 2 挥挥完（t=0.35s，再 15 帧）→ 轻裂痕
  for (let i = 0; i < 15; i++) armDigAdvance(s, DT);
  assertEqual(s.swingsDone, 2, '前提：第 2 挥已挥完');
  assertEqual(armDigCrackStage(s), 1, '第 2 挥完 → 轻裂痕');
  // 第 3 挥挥完（t=0.6s，再 15 帧）→ 重裂痕
  for (let i = 0; i < 15; i++) armDigAdvance(s, DT);
  assertEqual(s.swingsDone, 3, '前提：第 3 挥已挥完');
  assertEqual(armDigCrackStage(s), 2, '第 3 挥完 → 重裂痕');
  // 第 4 挥期间仍是重裂痕（2 是显示的最大档），completed 后由调用方清裂痕
  for (let i = 0; i < 10; i++) armDigAdvance(s, DT);
  assertEqual(armDigCrackStage(s), 2, '第 4 挥期间保持重裂痕');
});

// ---------- 2026-12-20：每一挥的敲击音素材契约（用户裁定） ----------

test('arm-dig 音效契约：single-touch 在预载清单里、文件名 / 音量齐全、单声道', () => {
  // 用户 2026-12-20：「挥动一次伴随一次音效：assets/sounds/single-touch.mp3」。
  // ☠️ 四个失效形态全是**静默**的（页面照常能玩、只有一句 console.warn）：
  //   ① 漏进 `SOUND_IDS` ⇒ `preload()` 不加载 ⇒ `play()` 只涨计数、一点声不出；
  //   ② 文件名拼错（这个 id 是**连字符**，与全仓下划线命名不同）⇒ 404 被 catch 吞；
  //   ③ 漏 `SOUND_VOLUMES` ⇒ 触发点只能写字面量（红线 1）；
  //   ④ 误配多声道 —— 本音是**单次挥动反馈**，不应像士兵连射那样开池。
  // ⚠️ 本用例必须落在 **Node 可跑**的档位：`check:data` 只遍历 `SOUND_IDS` 里的 id，
  //   漏进清单它拓不到（烟花那条同类用例的注释已记过这个盲区）。
  assertEqual(ARM_DIG_SWING_SOUND, 'single-touch', '必须是用户指定的 single-touch.mp3');
  assertTrue(SOUND_IDS.includes(ARM_DIG_SWING_SOUND),
    'single-touch 必须在预载清单里（否则静默无声）');
  assertEqual(soundFileName(ARM_DIG_SWING_SOUND), 'single-touch.mp3',
    '必须是 .mp3（漏扩展名覆盖表 / 拼错 = 404 静默）；且不得进 overrides');
  assertTrue(SOUND_VOLUMES[ARM_DIG_SWING_SOUND] > 0,
    `必须有正音量（实测 ${SOUND_VOLUMES[ARM_DIG_SWING_SOUND]}）—— 0/缺失 = 听不见`);
  assertEqual(SOUND_VOICE_LIMITS[ARM_DIG_SWING_SOUND] ?? DEFAULT_SOUND_VOICES, 1,
    '必须单声道（单次挥动反馈）');
});

test('arm-dig 音效：敲击音与「击中实体」音是两个不同的 id（两件事各有权威）', () => {
  // ☠️ 写成同一个 id 的形态是「在挖方块」与「打中丧尸」听不出区别 ——
  // 而所有「响了几个音」的计数判据照样全绿。
  assertTrue(ARM_DIG_SWING_SOUND !== ARM_HIT_SOUND,
    '挖方块的敲击音不得复用击中实体的 touch.mp3');
  assertEqual(ARM_HIT_SOUND, 'touch', '击中实体的音仍是 touch.mp3（不得顺手改）');
});
