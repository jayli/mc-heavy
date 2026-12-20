// src/player/weapons/arm-dig.js — 手臂四连挥挖掘状态机（2026-12-09 裁定 3 次 / 2026-12-20 改 4 次，three-free）
//
// 用户裁定：
//   ① 删除方块必须**按住左键**让手臂**连挥四次**才删；单击只挥不删。
//   ② 挥满四次删一格后**不连删**（按住不放不开第二轮，必须松开再按）。
//   ③ 只有删方块要四次；打实体 / 摸动物 / 引爆 TNT 保持单击立即生效（门控在 Player 入口，不在本文件）。
//   ④ 裂痕档位（2026-12-20）：第 1 挥不出、第 2 挥轻、第 3 挥重、第 4 挥删除。
//
// ## 2026-12-10：ctrl+单击迁到徒手单击（用户裁定）
// 原 ctrl+单击的两个动作（激活矿车 / 开关烟花）现在走**徒手单击**：
// 命中这两类对象时 `Player._armTap` 记快照，**松手且未满四挥 = 互动**、
// **按满四挥 = 拾取矿车 / 拆除烟花方块**（见 `Player._armTapInteract` / `_armHoldInteract`）。
// 本状态机**一字未改** —— 两种结局都由 `Player` 侧读取 `completed` 与 `_armTap` 决定。
//
// ## 2026-12-10 节奏修订（用户实玩：「单击左键就挥一次」「两次挥动之间要有间隔」）
// 修订前实测（真实状态机 + 真实接线）：单击（40~80ms）起 **2** 次挥动；一整轮 **5** 次 `swing()`。
// 两条根因：
//   · `_armDigBegin` 同步 `swing()` 一次，而状态机的 `first` 分支在下一帧**又**返回 `swingStarted`
//     ⇒ 一次点击至少挥两次，与按多久无关；
//   · `completed` 帧调 `digBlock()`，其开头无条件 `swing()` ⇒ 第 3 挥被触发两次。
// 修订后：挥动之间**有停顿**（`ARM_DIG_GAP_SECONDS`），且**只有状态机起挥**
// （`_armDigBegin` 不再自己 `swing()`；`completed` 帧由调用方传 `{ swing: false }`）。
//
// ⚠️ **单次时长派生自 `view-arm-data.js` 的 `ARM_SWING_DURATION`**（红线 1）：
// 写第二份 0.1 的形态是「动画时长与判据时长漂移」。
// ⚠️ **周期派生自「挥 + 停」**，不写第二份 0.25（同上理由）。
import { ARM_SWING_DURATION } from '../../render/view-arm-data.js';

/** 一轮需要的连续挥动次数（用户 2026-12-20 裁定：3 → 4） */
export const ARM_DIG_SWINGS = 4;

/** 单次挥动时长（秒）—— 派生，不复制字面量 */
export const ARM_DIG_SWING_SECONDS = ARM_SWING_DURATION;

/** 两次挥动之间的停顿（秒）—— 用户 2026-12-10 裁定 0.15s（唯一权威写在这里） */
export const ARM_DIG_GAP_SECONDS = 0.15;

/** 挥动周期（秒）= 挥 + 停 —— 派生，不写第二份字面量 */
export const ARM_DIG_CYCLE_SECONDS = ARM_DIG_SWING_SECONDS + ARM_DIG_GAP_SECONDS;

/**
 * @returns {{holding: boolean, swingsStarted: number, swingsDone: number, elapsed: number}}
 *   `swingsStarted` = 本轮**已起挥**数（驱动动画）；`swingsDone` = 本轮**已挥完**数（驱动删除）。
 *   两者在「有停顿」的时序下不同步：第 k 挥在 `(k-1)·CYCLE` 起、在 `(k-1)·CYCLE + SWING` 挥完。
 */
export function createArmDig() {
  return { holding: false, swingsStarted: 0, swingsDone: 0, elapsed: 0 };
}

/** 左键按下：启动一轮（已满/半途的状态一律重置） */
export function armDigStart(s) {
  s.holding = true;
  s.swingsStarted = 0;
  s.swingsDone = 0;
  s.elapsed = 0;
}

/**
 * 每帧推进（仅 holding 时有效）。
 * @returns {{swingStarted: boolean, completed: boolean}}
 *   `swingStarted` = 本帧新开始一次挥动；`completed` = 本帧第 4 挥挥完（调用方据此删方块）。
 *
 * 时序（用户 2026-12-20 裁定：四连挥，节奏仍为「挥 0.1s + 停 0.15s」，第 4 挥挥完的瞬间删除）：
 *   t=0                     起挥 1（swingStarted）        swingsStarted=1 swingsDone=0
 *   t=0.1                   挥 1 完                        swingsDone=1
 *   t=0.25  (= 1·CYCLE)     起挥 2（swingStarted）        swingsStarted=2
 *   t=0.35                  挥 2 完                        swingsDone=2
 *   t=0.5   (= 2·CYCLE)     起挥 3（swingStarted）        swingsStarted=3
 *   t=0.6   (= 2·CYCLE+SW)  挥 3 完                        swingsDone=3
 *   t=0.75  (= 3·CYCLE)     起挥 4（swingStarted）        swingsStarted=4
 *   t=0.85  (= 3·CYCLE+SW)  挥 4 完 ⇒ completed            swingsDone=4，**本帧不再起挥动**
 *
 * ☠️ **completed 帧必须 `swingStarted: false`** —— 否则「完成帧再起一次」会让一整轮
 * 出现第 5 次挥动（`test-arm-dig.js` 的「整轮恰好 4 次」钉的就是这一条）。
 * ☠️ **`swingsStarted` 是唯一的起挥判据** —— `_armDigBegin` 不得自己再调 `viewArm.swing()`，
 * 否则按下那一刻就会挥两次（2026-12-10 修订前的实测形态）。
 */
export function armDigAdvance(s, dt) {
  if (!s.holding) return { swingStarted: false, completed: false };
  // ☠️ **EPS 必需**：60fps 累加 6 次 `1/60` 得 0.09999999999999999 < 0.1，
  // 无 EPS 时边界会晚一帧跨过（修订前实测第 2 个边界推迟到第 13 帧）。
  const EPS = 1e-9;
  s.elapsed += dt;
  const e = s.elapsed + EPS;
  // 第 k 挥在 (k-1)·CYCLE 起、在 (k-1)·CYCLE + SWING 挥完；`min(N, …)` 封顶防止越界。
  const started = Math.min(ARM_DIG_SWINGS, Math.floor(e / ARM_DIG_CYCLE_SECONDS) + 1);
  const done = Math.min(ARM_DIG_SWINGS,
    Math.floor((e - ARM_DIG_SWING_SECONDS) / ARM_DIG_CYCLE_SECONDS) + 1);
  if (done >= ARM_DIG_SWINGS) {
    // ☠️ holding 置 false：这是「按住只回一次」的实现点。
    // 保留 true 会退化成按住连删（用户 2026-12-09 明确否决）。
    s.holding = false;
    s.swingsStarted = ARM_DIG_SWINGS;
    s.swingsDone = ARM_DIG_SWINGS;
    return { swingStarted: false, completed: true };
  }
  if (done > s.swingsDone) s.swingsDone = done;
  if (started > s.swingsStarted) {
    s.swingsStarted = started;
    return { swingStarted: true, completed: false };
  }
  return { swingStarted: false, completed: false };
}

/** 松开 / 切武器 / 模态 / dispose：清零（未满四次则零删除） */
export function armDigReset(s) {
  s.holding = false;
  s.swingsStarted = 0;
  s.swingsDone = 0;
  s.elapsed = 0;
}

/**
 * 裂痕档位（用户 2026-12-20 裁定：四连挥 —— 第 1 挥不出裂痕、第 2 挥轻、第 3 挥重、第 4 挥删除）。
 * 由**已挥完次数**派生（不是起挥数）：第 1 挥没挥完不该出现裂痕。
 * 第 4 挥挥完那帧 `completed` 走删除路径并清裂痕，故 2 是显示的最大档。
 * @param {{swingsDone: number}} s
 * @returns {0|1|2} 0 = 无裂痕，1 = 轻（destroy_stage_4），2 = 重（destroy_stage_8）
 */
export function armDigCrackStage(s) {
  if (s.swingsDone >= 3) return 2;
  if (s.swingsDone >= 2) return 1;
  return 0;
}
