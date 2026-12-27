// src/core/nuke-system.js — NukeSystem：引信表 + 分帧破坏游标 + 引爆数据层（主线程服务）
//
// **主线程专用**：依赖 `WorldEditor`（唯一写入口）与渲染/玩法回调，不是同构层。
//
// ## 权威分工（红线 1）
//
//   · 「哪些格是核弹」→ **世界的 typed array**（`world.getBlockId`），本类不持有第二份集合；
//   · 「哪些格在引信中 / 哪些爆炸在进行」→ 本类的**瞬态 Map / 数组**（不是方块状态）；
//   · 写世界**只走** `editor.setBlock` / `editor.setBlocks`。
//
// ☠️ **引信与爆炸进度是纯运行时瞬态，不落盘**（同 TNT 连锁队列）：重进游戏不会续爆，
//   也不写 blockEntity / meta（那会让每帧都写 edits + 触发落盘）。
//
// ## 数据层 vs 装配层（职责单向，不得两边都做）
//
//   · `detonateNow()` = **数据层**：self-removal + 收集破坏清单 + 登记 blast + 点燃 chained；
//   · `Game._detonateNuke()`（Task 4）= **装配层**：调 `detonateNow()` 之后做
//     特效 / 伤害 / 音效 / 震屏 / 矿车。
//
// ## 为什么 `chained` 走 5 秒引信而不是瞬间连环
//
// 设计稿 §3：链式核弹各自走完整引信 ⇒ 玩家有逃跑窗口，且两发蘑菇云错开 5 秒。
import {
  NUKE, NUKE_BLOCK_NAME, fuseTickSchedule, blastFront, collectBlastCells,
} from '../voxel/nuke.js';

/** @typedef {{x:number,y:number,z:number,dueAt:number,tickIndex:number}} Fuse */
/** @typedef {{center:number[], cells:Array<{x:number,y:number,z:number,r:number}>,
 *             cursor:number, startMs:number}} Blast */

/**
 * 空引信表的共享快照（`fuseList()` 的零分配早退路径）。
 * 冻结 ⇒ 调用方即使误写也不会污染下一次调用。
 */
const EMPTY_FUSE_LIST = Object.freeze([]);

export class NukeSystem {
  /**
   * @param {object} deps
   * @param {import('../voxel/world-data.js').WorldData} deps.world
   * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} deps.registry
   * @param {import('./world-editor.js').WorldEditor} deps.editor
   * @param {(x:number,y:number,z:number,progress:number)=>void} [deps.onTick]
   *        引信滴答（`progress` ∈ [0,1]，供音量插值）
   * @param {(x:number,y:number,z:number,nowMs:number)=>void} [deps.onDetonate]
   *        引信到期（装配层在这里做特效/伤害/音效/震屏）
   * @param {() => number} [deps.now] 时间源（`performance.now()` 基准；测试注入）
   */
  constructor({ world, registry, editor, onTick = null, onDetonate = null, now = () => performance.now() }) {
    this.world = world;
    this.registry = registry;
    this.editor = editor;
    this.onTick = onTick ?? (() => {});
    this.onDetonate = onDetonate ?? (() => {});
    this._now = now;
    this._nukeId = registry.idOf(NUKE_BLOCK_NAME);
    /** @type {Map<string, Fuse>} `"x,y,z"` → 引信 */
    this._fuses = new Map();
    /**
     * 已引爆但**破坏清单还没收集**的爆心（2026-12-27）。
     *
     * 为什么需要：同帧多枚核弹到期时，每枚的 `collectBlastCells` 要扫一遍椭球体积
     * （满石头 R=24 实测 ≈ 2.3ms/枚）—— 32 枚同帧实测 **74~83ms** 的主线程尖峰。
     * 特效 / 伤害 / 音效仍同帧结算（单槽渲染器“最后一朵云胜”不变），只把**收集**
     * 按 `NUKE.collectBudgetMs` 摊到后续帧 ⇒ 玩家只看到“其余几枚晚半拍开始掉方块”。
     * ☠️ 纯瞬态（同引信表）：不落盘；`reset()` 清空。
     * @type {Array<{center:number[]}>}
     */
    this._pendingCollects = [];
    /** `update()` 批量到期期间置 true：`detonateNow` 据此跳过收集（见 `_pendingCollects`） */
    this._deferCollect = false;
    /** @type {Blast[]} 进行中的爆炸（各自独立游标，可并发） */
    this._blasts = [];
    this._detonated = 0;
    /** 滴答时刻表（`fuseMs` 固定 ⇒ 构造时算一次） */
    this._tickSchedule = fuseTickSchedule(NUKE.fuseMs);
  }

  /**
   * 点燃一格核弹。
   * @returns {boolean} 该格是 nuke 且不在引信中 ⇒ true；否则 false。
   *   ⚠️ **重复点燃不重置计时**（否则连点两下就永远炸不了）。
   */
  ignite(x, y, z, nowMs = this._now()) {
    if (this.world.getBlockId(x, y, z) !== this._nukeId) return false;
    const key = `${x},${y},${z}`;
    if (this._fuses.has(key)) return false;
    this._fuses.set(key, { x, y, z, dueAt: nowMs + NUKE.fuseMs, tickIndex: 0 });
    return true;
  }

  /**
   * 每帧推进：① 引信滴答 + 到期引爆；② 每个进行中的爆炸按 `blastFront` 提交一批删除。
   * @param {number} nowMs `performance.now()` 基准
   */
  update(nowMs) {
    // ① 引信
    // ☠️ **必须快照**（`[...this._fuses]`）—— `onDetonate` 回调会经 `detonateNow` →
    // `ignite(chained)` **新增 fuse**，而 `Map` 活迭代器会把迭代期间新增的项也访问到
    // （实测：A 的 chained 核弹 C 会在**同一趟**被处理 ⇒ 它的 `tickIndex` 在刚创建的
    // 同一帧就被推进，与「chained 走 5 秒引信不瞬间连环」的设计意图相悖）。
    // 快照后新增的 fuse 留到下一帧才被扫（那时它已有正确的 elapsed 起点）。
    if (this._fuses.size > 0) {
      // 本帧**已把一枚的收集留在当帧**？后续到期的核弹只登记收集任务（见 `_pendingCollects`）。
      // ⚠️ **不能先把全部到期引信从表里删完再逐个引爆**（实测）：那样第一枚的
      // `collectBlastCells` 会看到其余 31 枚**不在引信表里** ⇒ 当成 chained 重新
      // `ignite` ⇒ `fuses` 残留 31 项（本来它们就是同帧到期的，本应一次清空）。
      // ⇒ 否则行为必须与改前一致：逐枚「删引信 → 立即引爆」。
      let collectedThisFrame = false;
      for (const [key, fuse] of [...this._fuses]) {
        if (!this._fuses.has(key)) continue;   // 快照后被别处移除（防御）
        const elapsed = nowMs - (fuse.dueAt - NUKE.fuseMs);
        // 滴答：按时刻表逐项补发（`tickIndex` 是「已发到第几项」的游标）
        while (fuse.tickIndex < this._tickSchedule.length
          && this._tickSchedule[fuse.tickIndex] <= elapsed) {
          const at = this._tickSchedule[fuse.tickIndex];
          this.onTick(fuse.x, fuse.y, fuse.z, Math.min(1, Math.max(0, at / NUKE.fuseMs)));
          fuse.tickIndex++;
        }
        if (nowMs >= fuse.dueAt) {
          this._fuses.delete(key);
          // ☠️ **到期不重验方块是否仍是 nuke**（与 TNT 同口径）：引信期间该格被别人删掉，
          // 引爆照常发生（中心格已是空气，仍做破坏/伤害/特效）。
          // ⚠️ **不在这里 `_detonated++`**：计数归数据层 `detonateNow()`（装配层经
          //   `onDetonate` → `Game._detonateNuke` → `detonateNow` 走同一条路）。
          //   两处都加会让一次引爆计 2（实测）。
          // ☠️ 多枚同帧到期时只把**第一枚**的收集留在当帧（引爆帧仍立即开始塌陷），
          //   其余登记到 `_pendingCollects` 按预算摊到后续帧（每枚椭球扫描 ≈ 2.3ms
          //   ⇒ 32 枚同帧实测 74~83ms）。`onDetonate` 仍全部同帧调：特效 / 伤害 /
          //   音效 / 链式点燃的时序一字不变（单槽渲染器「最后一朵云胜」也不变）。
          this._deferCollect = collectedThisFrame;
          this.onDetonate(fuse.x, fuse.y, fuse.z, nowMs);
          this._deferCollect = false;
          collectedThisFrame = true;
        }
      }
    }

    // ①b 待收集队列：按 `NUKE.collectBudgetMs` 逐帧摊开（每帧至少收一枚，防不收敛）
    if (this._pendingCollects.length > 0) {
      const tStart = this._now();
      while (this._pendingCollects.length > 0) {
        const job = this._pendingCollects.shift();
        const { cells, chained } = collectBlastCells({
          world: this.world, registry: this.registry, center: job.center,
        });
        // startMs = **收集时刻**（不是引爆帧）：破坏前沿从真正开始删的那一刻算，
        // 否则滞后若干帧后一上来就是「半熟」的前沿。
        this.registerBlast(job.center, cells, nowMs);
        for (const c of chained) this.ignite(c.x, c.y, c.z, nowMs);
        if (this._pendingCollects.length === 0) break;
        if (this._now() - tStart >= NUKE.collectBudgetMs) break;
      }
    }

    // ② 分帧破坏
    // ☠️ **同样必须快照** —— `editor.setBlocks` 会触发支撑/轨道/引线传播，而链式引爆
    // （上一趟 ① 的 `onDetonate`）已 `registerBlast` 新增了 blast；活迭代器会把新增项
    // 在同一帧就推进（`t=0` ⇒ `front=0` ⇒ 不提交，无害但语义不清）。快照后行为确定。
    if (this._blasts.length > 0) {
      const blasts = [...this._blasts];
      for (const blast of blasts) {
        const idx = this._blasts.indexOf(blast);
        if (idx < 0) continue;              // 已被移除（防御）
        const t = (nowMs - blast.startMs) / NUKE.blastDurationMs;
        const done = t >= 1;
        const front = blastFront(t);
        const from = blast.cursor;
        let to = from;
        const cells = blast.cells;
        if (done) {
          to = cells.length;            // 终帧：剩余全部一次性提交（不丢）
        } else {
          while (to < cells.length && cells[to].r <= front) to++;
        }
        if (to > from) {
          const batch = new Array(to - from);
          for (let k = from; k < to; k++) {
            const c = cells[k];
            batch[k - from] = { x: c.x, y: c.y, z: c.z, id: 0 };
          }
          // 每帧每爆炸**只提交一次** setBlocks（已有批量事务 + 异步 REMESH，帧内不再另做 remesh）
          this.editor.setBlocks(batch);
          blast.cursor = to;
        }
        if (done || blast.cursor >= cells.length) {
          const at = this._blasts.indexOf(blast);
          if (at >= 0) this._blasts.splice(at, 1);
        }
      }
    }
  }

  /**
   * 登记一次进行中的爆炸（`detonateNow` 内部调；装配层一般不直接用）。
   * @param {number[]} center @param {Array<{x:number,y:number,z:number,r:number}>} cells
   * @param {number} startMs
   */
  registerBlast(center, cells, startMs) {
    this._blasts.push({ center, cells, cursor: 0, startMs });
  }

  /**
   * **数据层**引爆：self-removal + 收集破坏清单 + 登记 blast + 点燃 chained。
   *
   * 伤害 / 特效 / 音效 / 震屏 **不在本方法**（属装配层 `Game._detonateNuke`）。
   * @returns {{center:number[], cells:Array, chained:Array}}
   */
  detonateNow(x, y, z, nowMs = this._now()) {
    // 中心格若仍是 nuke → 清成空气（写世界只走 editor）
    if (this.world.getBlockId(x, y, z) === this._nukeId) {
      this.editor.setBlock({ x, y, z, id: 0 });
    }
    const center = [x, y, z];
    this._detonated++;
    // 批量到期期间只登记收集任务（见 `_pendingCollects`）——收集由 `update` 按预算摊到
    // 后续帧；其余（self-removal / 特效 / 伤害 / 音效）已在引爆帧同步做完。
    if (this._deferCollect) {
      this._pendingCollects.push({ center });
      return { center, cells: [], chained: [] };
    }
    const { cells, chained } = collectBlastCells({ world: this.world, registry: this.registry, center });
    this.registerBlast(center, cells, nowMs);
    for (const c of chained) this.ignite(c.x, c.y, c.z, nowMs);
    return { center, cells, chained };
  }

  /** @returns {number} 引信中的核弹数 */
  fuseCount() { return this._fuses.size; }

  /**
   * 引信表快照（只读，供装配层同步红闪叠加层）。
   *
   * `litAt` 由 `dueAt − fuseMs` 派生（与 `update` 里算 elapsed 同一口径）——
   * 不另存一份字段，避开两份权威漂移。
   *
   * ⚠️ **非空时返回新数组**（快照）：调用方不得拿着它跨帧遍历 —— `update` 会增删引信。
   * 空表返回**共享冻结快照**（零分配早退），它不可写也不得被跨帧持有。
   * @returns {Array<{x:number,y:number,z:number,litAt:number,dueAt:number}>}
   */
  fuseList() {
    // ☠️ **空表早退**：绝大多数帧没有引信，而本方法在帧循环上。
    // 不早退会每帧新建一个空数组（无意义的 GC 压力）。
    if (this._fuses.size === 0) return EMPTY_FUSE_LIST;
    const out = [];
    for (const f of this._fuses.values()) {
      out.push({ x: f.x, y: f.y, z: f.z, litAt: f.dueAt - NUKE.fuseMs, dueAt: f.dueAt });
    }
    return out;
  }

  /** @returns {number} 进行中的爆炸数 */
  activeBlastCount() { return this._blasts.length; }

  /**
   * 只读诊断状态（E2E 与调试用；同 `tntChainDebugState` 口径）。
   * @returns {{fuses:number, activeBlasts:number, cellsRemaining:number, detonated:number}}
   */
  debugState() {
    let cellsRemaining = 0;
    for (const b of this._blasts) cellsRemaining += b.cells.length - b.cursor;
    return {
      fuses: this._fuses.size,
      pendingCollects: this._pendingCollects.length,
      activeBlasts: this._blasts.length,
      cellsRemaining,
      detonated: this._detonated,
    };
  }

  /** 清空引信表、待收集队列与进行中的爆炸（关卡切换 / 释放用）。 */
  reset() {
    this._fuses.clear();
    this._pendingCollects.length = 0;
    this._blasts.length = 0;
    this._detonated = 0;
  }

  /** 同 `reset()`（本类不持有 GPU 资源，释放即清表）。 */
  dispose() { this.reset(); }
}
