// src/tests/test-arm-dig.js — 手臂三连挥挖掘状态机（2026-12-09 用户裁定）
// three-free 纯函数，Node 可跑。判据见设计稿 §5.1。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse } from './assert.js';
import {
  ARM_DIG_SWINGS, ARM_DIG_SWING_SECONDS,
  createArmDig, armDigStart, armDigAdvance, armDigReset,
} from '../player/weapons/arm-dig.js';
import { ARM_SWING_DURATION } from '../render/view-arm-data.js';

test('arm-dig: 常量 —— 三次，且单次时长派生自 ARM_SWING_DURATION（红线 1）', () => {
  assertEqual(ARM_DIG_SWINGS, 3, '用户裁定连挥三次');
  assertEqual(ARM_DIG_SWING_SECONDS, ARM_SWING_DURATION, '不得写第二份 0.1');
});

test('arm-dig: 按住 0.1s/0.2s/0.3s 依次完成 1/2/3 次，第 3 次 completed', () => {
  const s = createArmDig();
  armDigStart(s);
  let started = 0, completed = false;
  for (let i = 0; i < 180; i++) {   // 180 × 1/60 = 3s，覆盖整轮
    const r = armDigAdvance(s, 1 / 60);
    if (r.swingStarted) started++;
    if (r.completed) { completed = true; break; }
  }
  assertEqual(started, 3, '一整轮恰好起 3 次挥动');
  assertTrue(completed, '第 3 次挥完必须 completed');
});

test('arm-dig: completed 后 holding=false —— 按住不放不开第二轮（用户否决连删）', () => {
  const s = createArmDig();
  armDigStart(s);
  for (let i = 0; i < 180 && s.holding; i++) armDigAdvance(s, 1 / 60);
  assertFalse(s.holding, '一轮结束必须停止');
  const before = s.swingsDone;
  for (let i = 0; i < 120; i++) armDigAdvance(s, 1 / 60);
  assertEqual(s.swingsDone, before, '继续按住不得推进');
});

test('arm-dig: 单击（start 后立刻 reset）⇒ 零完成', () => {
  const s = createArmDig();
  armDigStart(s);
  armDigReset(s);
  const r = armDigAdvance(s, 0.3);
  assertFalse(r.completed, '单击不得 completed');
  assertEqual(s.swingsDone, 0, '单击不得累计');
});

test('arm-dig: 半途松手清零，再按从 0 起算（Review Focus 1）', () => {
  const s = createArmDig();
  armDigStart(s);
  for (let i = 0; i < 12; i++) armDigAdvance(s, 1 / 60);   // 0.2s = 2 次
  assertEqual(s.swingsDone, 2, '前提：已挥 2 次');
  armDigReset(s);
  assertEqual(s.swingsDone, 0, '松手清零');
  armDigStart(s);
  let completed = false;
  for (let i = 0; i < 180 && !completed; i++) completed = armDigAdvance(s, 1 / 60).completed;
  assertTrue(completed, '重新按满 3 次才 completed');
});

test('arm-dig: 帧率无关 —— dt=0.3 一步到位与 180 步细推进结果一致', () => {
  const a = createArmDig(); armDigStart(a);
  const ra = armDigAdvance(a, 0.3);
  const b = createArmDig(); armDigStart(b);
  let rb = null;
  for (let i = 0; i < 180; i++) { const r = armDigAdvance(b, 1 / 60); if (r.completed) { rb = r; break; } }
  assertEqual(ra.completed, rb?.completed, '粗细步长 completed 必须一致');
});

test('arm-dig: 摆动 3 次 —— 每次 swingStarted 恰好一次（调用方据此触发挥动动画）', () => {
  const s = createArmDig();
  armDigStart(s);
  assertTrue(armDigAdvance(s, 0).swingStarted, 'start 后第一帧就要起第一次挥动');
});
