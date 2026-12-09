// src/player/weapons/arm-dig.js — 手臂三连挥挖掘状态机（2026-12-09 用户裁定，three-free）
//
// 用户裁定三条：
//   ① 删除方块必须**按住左键**让手臂**连挥三次**才删；单击只挥不删。
//   ② 挥满三次删一格后**不连删**（按住不放不开第二轮，必须松开再按）。
//   ③ 只有删方块要三次；打实体 / 摸动物 / ctrl 类保持单击立即生效（门控在 Player 入口，不在本文件）。
//
// ⚠️ **单次时长派生自 `view-arm-data.js` 的 `ARM_SWING_DURATION`**（红线 1）：
// 写第二份 0.1 的形态是「动画时长与判据时长漂移」。
import { ARM_SWING_DURATION } from '../../render/view-arm-data.js';

/** 一轮需要的连续挥动次数（用户裁定 3） */
export const ARM_DIG_SWINGS = 3;

/** 单次挥动时长（秒）—— 派生，不复制字面量 */
export const ARM_DIG_SWING_SECONDS = ARM_SWING_DURATION;

/** @returns {{holding: boolean, swingsDone: number, elapsed: number}} */
export function createArmDig() {
  return { holding: false, swingsDone: 0, elapsed: 0 };
}

/** 左键按下：启动一轮（已满/半途的状态一律重置） */
export function armDigStart(s) {
  s.holding = true;
  s.swingsDone = 0;
  s.elapsed = 0;
}

/**
 * 每帧推进（仅 holding 时有效）。
 * @returns {{swingStarted: boolean, completed: boolean}}
 *   `swingStarted` = 本帧新开始一次挥动；`completed` = 本帧满三次（调用方据此删方块）。
 *
 * 时序（用户裁定「连挥三次 0.3s，第三次挥完的瞬间删除」）：
 *   t=0      起挥 1（swingStarted）        swingsDone=0
 *   t=0.1    挥 1 完 + 起挥 2（swingStarted） swingsDone=1
 *   t=0.2    挥 2 完 + 起挥 3（swingStarted） swingsDone=2
 *   t=0.3    挥 3 完 ⇒ completed            swingsDone=3，**本帧不再起挥动**
 * ☠️ **completed 帧必须 `swingStarted: false`** —— 否则「完成帧再起一次」会让一整轮
 * 出现 4 次挥动（设计稿 §5.3 判据 13 钉的是「3 次归零再起」）。
 */
export function armDigAdvance(s, dt) {
  if (!s.holding) return { swingStarted: false, completed: false };
  // ☠️ **EPS 必需**：60fps 累加 6 次 `1/60` 得 0.09999999999999999 < 0.1，
  // 无 EPS 时 `floor(0.0999…/0.1)` = 0 ⇒ 每个挥动边界都晚一帧跨过（实测第 2 个边界推迟到第 13 帧）。
  const EPS = 1e-9;
  const before = Math.floor((s.elapsed + EPS) / ARM_DIG_SWING_SECONDS);
  // 本轮第一帧：立刻起第一次挥动（不能白等一个 swingSeconds）
  const first = s.elapsed === 0 && s.swingsDone === 0;
  s.elapsed += dt;
  const after = Math.floor((s.elapsed + EPS) / ARM_DIG_SWING_SECONDS);
  const finish = () => {
    // ☠️ holding 置 false：这是「按住只回一次」的实现点。
    // 保留 true 会退化成按住连删（用户 2026-12-09 明确否决）。
    s.holding = false;
    s.swingsDone = ARM_DIG_SWINGS;
    return { swingStarted: false, completed: true };
  };
  // 粗步长（dt ≥ 0.3）一步跨完三次也必须 completed —— 判据 7「帧率无关」钉的就是这一条，
  // 故 first 分支**不能**在推进前无条件 return。
  if (after >= ARM_DIG_SWINGS) return finish();
  if (first) return { swingStarted: true, completed: false };
  if (after <= before) return { swingStarted: false, completed: false };
  // 跨越了一个整挥动边界：上一挥完成 + 起下一挥
  s.swingsDone = after;
  return { swingStarted: true, completed: false };
}

/** 松开 / 切武器 / 模态 / dispose：清零（未满三次则零删除） */
export function armDigReset(s) {
  s.holding = false;
  s.swingsDone = 0;
  s.elapsed = 0;
}
