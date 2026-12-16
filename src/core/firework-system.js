// src/core/firework-system.js — 烟花方块的发射节拍与火箭升空（主线程装配层）
//
// **主线程专用**：依赖 `WorldEditor`（唯一写入口）与渲染器回调，不是同构层。
//
// ## 权威分工（红线 1）
//
//   · 状态位 / 判据 / 高度区间 → `voxel/firework-state.js`（同构纯函数，已单测）
//   · 「哪些格是开启的烟花方块」→ **世界的 typed array**（`world.getBlockId` + `getBlockMeta`）
//     本类**不持有第二份方块集合** —— 每次 tick 现扫已加载 column。
//   · 每格的「上一发的燃爆时刻」→ 本类的瞬态 Map（**不是**方块状态，丢了只是相位重置）。
//     ☠️ **为什么不能存进 blockEntity**：那会让每发燃爆都写 edits + 触发落盘，
//     而计时起点是纯运行时相位，重启后重新随机更自然。
//     ☠️ **计时起点是燃爆时刻，不是发射时刻**（用户 2026-12-06 裁定）—— 见 `update` ①。
//
// ## 为什么「现扫 column」而不是维护索引
//
// 烟花方块是玩家放的（稀疏），且可能**极多**（玩家可以放几百个）。
// 每帧扫全部已加载 column 的 32768 格是 O(列数 × 32768) —— 实测不可接受。
// 故改为：**每 tick 扫「本系统登记过的格」**，而登记由三处写入驱动：
//   ① 徒手单击切换（玩家点的那一格，立刻登记；2026-12-10 起，原 ctrl+左键）；
//   ② TNT 爆炸半径命中（`_applyExplosion` 里登记）；
//   ③ column ready 时扫一遍该 column 的 edits（**只扫 edits，不扫整列** —— 玩家放的
//      烟花方块必然是 edit，天然只在这个稀疏层里）。
// ☠️ **③ 是重启后烟花仍开启的唯一保证**：edits 是持久真相，扫它即可恢复，
//   且不需要新的存档格式（与轨道旧 meta 纠正同一手法）。

import {
  FIREWORK, FIREWORK_BLOCK_NAME, isFireworkOn, setFireworkOn,
  isFireworkBlock, pickBurstHeight, pickTrailLife, isBlockedAbove, findBlockingY,
} from '../voxel/firework-state.js';
import { WORLD_MAX_Y, decodeBlockIndex } from '../voxel/constants.js';

/**
 * 火箭（升空中的一发）。
 * @typedef {{x:number, y:number, z:number, fromY:number, targetY:number,
 *            cell:string, bornMs:number, type:string, pair:readonly [number[], number[]]}} Rocket
 */

export class FireworkSystem {
  /**
   * @param {object} deps
   * @param {import('../voxel/world-data.js').WorldData} deps.world
   * @param {ReturnType<import('../voxel/block-registry.js').createRegistry>} deps.registry
   * @param {import('./world-editor.js').WorldEditor} deps.editor
   * @param {(x:number,y:number,z:number,life:number)=>void} [deps.onTrail]
   *        升空尾迹的一粒火花（每飞 `FIREWORK.trailSpacing` 格调一次 ⇒ 尾迹连续）。
   *        `life` = **整条尾迹共用的寿命**（由本类按火箭随机一次，渲染层不得再随机）。
   * @param {(x:number,y:number,z:number,type:string,pair:readonly [number[],number[]])=>void} deps.onBurst
   *        爆炸（渲染器据此生成花型）
   * @param {(x:number,y:number,z:number)=>void} [deps.onLaunch]
   *        **发射瞬间**的一发（粒子/音效的入口）。
   *        ☠️ 为什么需要它：`onTrail` 要等火箭飞出去 `trailSpacing` 格才会第一次被调，
   *        而发射音必须与「火箭离地」同帧。拿 `onTrail` 代发射事件的形态是
   *        「声音比本体晚约 11ms 到几帧」，而这个延迟随帧率变化（也就会在卡帧时变成听觉上可辨的偏移）。
   * @param {() => number} [deps.rand] 随机源（测试注入；生产用 Math.random）
   */
  constructor({ world, registry, editor, onTrail, onBurst, onLaunch, rand = Math.random }) {
    this.world = world;
    this.registry = registry;
    this.editor = editor;
    this.onTrail = onTrail ?? (() => {});
    this.onBurst = onBurst ?? (() => {});
    this.onLaunch = onLaunch ?? (() => {});
    this._rand = rand;

    /**
     * 登记过的格：`"x,y,z"` → **上一发的燃爆时刻**（ms，performance.now 基准）。
     * ☠️ **存的是燃爆时刻不是发射时刻**：间隔从上一发「炸开」的那一瞬起算
     * （用户 2026-12-06 裁定），升空耗时不计入间隔。三个量度的含义：
     *   · `-Infinity` = 从未燃爆过（刚开启）⇒ 下一帧立即发射；
     *   · `Infinity` = **一发正在升空中** ⇒ 燃爆前不得再发（否则每帧发一发）；
     *   · 有限值 = 上一发的燃爆时刻 ⇒ 满 `intervalSec` 才发。
     */
    this._cells = new Map();
    /** 升空中的火箭。 */
    this._rockets = [];
    /** 累计发射数（**只读测试钩子**，同 `game._tntExploded` 的口径）。 */
    this._launched = 0;
    /** 花型与颜料对的选取（渲染层的表由装配层注入，见 `types` / `pairs`）。 */
    this._types = [['peony', 3], ['chrysanthemum', 3], ['willow', 2], ['ring', 1.5],
      ['palm', 1.5], ['double', 2], ['crackle', 1.5]];
    this._typeSum = this._types.reduce((s, t) => s + t[1], 0);
    this._pairs = [];
    this.setPalette([], []);
  }

  /**
   * 注入花型权重与颜料对（单一权威在渲染层，装配层转交）。
   * @param {Array<[string, number]>} types @param {Array<readonly [number[], number[]]>} pairs
   */
  setPalette(types, pairs) {
    if (types.length > 0) {
      this._types = types;
      this._typeSum = types.reduce((s, t) => s + t[1], 0);
    }
    if (pairs.length > 0) this._pairs = pairs;
  }

  /** @returns {number} 登记过的格数（诊断/测试） */
  get registeredCount() { return this._cells.size; }
  /** @returns {number} 升空中的火箭数（诊断/测试） */
  get rocketCount() { return this._rockets.length; }
  /** @returns {number} 累计发射数（诊断/测试） */
  get launchCount() { return this._launched; }

  /**
   * 登记一格（切换 / TNT 命中 / column ready 三处调用）。
   * **幂等**：已登记不覆盖计时起点（否则 TNT 再次命中已开启的格会重置它的节拍）。
   * @param {number} x @param {number} y @param {number} z
   */
  register(x, y, z) {
    const key = `${x},${y},${z}`;
    if (this._cells.has(key)) return;
    // `-Infinity` = 从未燃爆过 ⇒ `nowMs - (-Infinity) = Infinity` ⇒ 下一帧立即发射
    this._cells.set(key, -Infinity);
  }

  /** 注销一格（方块被消除时）。 */
  unregister(x, y, z) { this._cells.delete(`${x},${y},${z}`); }

  /**
   * 切换一格的开关态（徒手单击；2026-12-10 起，原 ctrl+左键）。**唯一写入口仍是 WorldEditor**（红线 1）。
   * @returns {boolean|null} 新状态；该格不是烟花方块 → null（零写入）
   */
  toggle(x, y, z) {
    const id = this.world.getBlockId(x, y, z);
    if (!isFireworkBlock(id, this.registry)) return null;
    const meta = this.world.getBlockMeta(x, y, z);
    const next = !isFireworkOn(meta);
    this.editor.setBlock({ x, y, z, id, meta: setFireworkOn(meta, next) });
    if (next) this.register(x, y, z);
    else this.unregister(x, y, z);
    return next;
  }

  /**
   * 开启一格（TNT 命中路径）。已是开启态则零写入。
   * @returns {boolean} 是否发生了写入
   */
  turnOn(x, y, z) {
    const id = this.world.getBlockId(x, y, z);
    if (!isFireworkBlock(id, this.registry)) return false;
    const meta = this.world.getBlockMeta(x, y, z);
    if (isFireworkOn(meta)) { this.register(x, y, z); return false; }
    this.editor.setBlock({ x, y, z, id, meta: setFireworkOn(meta, true) });
    this.register(x, y, z);
    return true;
  }

  /**
   * 关闭一格（电网络断电电平路径，2026-12-16）。已是关态则零写入。
   *
   * 只写 meta 关位 + 注销登记；**已升空的火箭不被打断**（它们有自己的燃爆时刻，
   * 不受登记影响），也不会复活下一发（登记已删）。
   * @returns {boolean} 是否发生了写入
   */
  turnOff(x, y, z) {
    const id = this.world.getBlockId(x, y, z);
    if (!isFireworkBlock(id, this.registry)) return false;
    const meta = this.world.getBlockMeta(x, y, z);
    if (!isFireworkOn(meta)) { this.unregister(x, y, z); return false; }
    this.editor.setBlock({ x, y, z, id, meta: setFireworkOn(meta, false) });
    this.unregister(x, y, z);
    return true;
  }

  /**
   * column ready 时扫该 column 的 **edits** 恢复登记（重启后烟花仍开启的唯一保证）。
   * ☠️ **只扫 edits 不扫整列**：玩家放的烟花方块必然是 edit（GEN 不产生它），
   *   而 edits 是稀疏层 ⇒ 成本与「玩家改过多少格」成正比，不是 32768。
   * @param {import('../voxel/chunk-column.js').ChunkColumn} column
   * @returns {number} 恢复登记的格数
   */
  scanColumnEdits(column) {
    const fwId = this.registry.idOf(FIREWORK_BLOCK_NAME);
    let n = 0;
    for (const [index, entry] of column.edits) {
      if (entry.id !== fwId || !isFireworkOn(entry.meta)) continue;
      // 索引 → 坐标用 `decodeBlockIndex`（唯一权威，不得手写 16/256 反解 —— 口径漂移会让烟花「开在别的格」）
      const { lx, y, lz } = decodeBlockIndex(index);
      this.register(column.cx * 16 + lx, y, column.cz * 16 + lz);
      n++;
    }
    return n;
  }

  /**
   * 每帧推进：到期发射 + 火箭升空 + 碰撞/到高爆炸。
   * @param {number} nowMs `performance.now()`（**禁 Date.now()** —— 相差约 17 亿毫秒）
   * @param {number} dt 秒
   */
  update(nowMs, dt) {
    // ① 发射节拍 —— 起点是上一发的**燃爆时刻**（用户 2026-12-06 裁定）。
    // ☠️ 发射时**不得**写计时起点：那样间隔会从「火箭离地」开始算，
    //   而升空耗时 1.9~3.4s（17~31 格 ÷ 9 格每秒）本身就不短 ⇒ 周期会变成「升空 + 2.5s」。
    //   写起点只发生在 ② 的燃爆分支。
    for (const [key, lastBurstMs] of this._cells) {
      // 已在飞（`Infinity`）时也要往下做有效性检查 —— 否则方块中途被挖掉时它
      // 永远不会被注销（`nowMs - Infinity` 恒为负 ⇒ 旧写法会 continue 掉）。
      if (lastBurstMs !== Infinity && nowMs - lastBurstMs < FIREWORK.intervalSec * 1000) continue;
      const [x, y, z] = key.split(',').map(Number);
      const id = this.world.getBlockId(x, y, z);
      // 方块被消除 / 被换成别的 / 列卸载（读成 air）→ 注销，停止发射
      if (!isFireworkBlock(id, this.registry)) { this._cells.delete(key); continue; }
      if (!isFireworkOn(this.world.getBlockMeta(x, y, z))) { this._cells.delete(key); continue; }
      // 上一发还在飞 ⇒ 不得重复发射（它的计时起点要等燃爆才写）
      if (lastBurstMs === Infinity) continue;
      // 上方有实心方块 → 这一次不发射，但**保留登记**（玩家挖掉上方方块后自动恢复发射）
      if (isBlockedAbove(this.world, this.registry, x, y, z)) continue;
      const targetY = y + pickBurstHeight(this._rand);
      this._rockets.push({
        x, y: y + 1, z, fromY: y + 1,
        /** 发射它的那一格（燃爆时用它回写计时起点；方块中途被挖掉则该格已注销，不复活）。 */
        cell: key,
        // 目标高度钳在世界顶之下：越界会被 `getBlockId` 读成 air（火箭穿过世界顶）
        targetY: Math.min(targetY, WORLD_MAX_Y - 1),
        bornMs: nowMs, type: this._pickType(), pair: this._pickPair(),
        /** 已撒到尾迹上的高度（格）—— 逐格撒，保证连续（见 ②b）。 */
        trailed: y + 1,
        /**
         * **整条尾迹共用一个寿命**（用户要「长度随机」⇒ 一发长一发短）。
         * ☠️ **不得逐粒随机**：实测逐粒随机会让存活集合不均匀（最大空隙 1.0 格），
         * 尾迹出现瞬时缺口。详见 `pickTrailLife` 的注释。
         */
        trailLife: pickTrailLife(this._rand),
      });
      this._launched++;
      // 发射瞬间的回调（音效入口）—— 必须在写「升空中」标记之前/之后都可，
      // 但必须在 `_launched++` 之后，与计数口径一致。
      this.onLaunch(x, y + 1, z);
      // ☠️ **发射时写 `Infinity`（升空中），不是写发射时刻**：写时刻就等于把间隔
      //   从「火箭离地」起算（用户 2026-12-06 明确推翻了这个口径）；不写又会让
      //   `-Infinity` 的格每帧都满足间隔 ⇒ 每帧发一发。计时起点只由 ② 的燃爆分支写。
      this._cells.set(key, Infinity);
    }

    // ② 火箭升空 + 碰撞/到高
    for (let i = this._rockets.length - 1; i >= 0; i--) {
      const r = this._rockets[i];
      const flown = (nowMs - r.bornMs) / 1000 * FIREWORK.ascentSpeed;
      const curY = r.fromY + flown;
      // ②b 升空尾迹：按**已飞过的距离**逐格撒火花（与帧率无关）。
      // ☠️ **不能按帧撒**：dt 大时一帧跨过多格 ⇒ 中间漏格 ⇒ 尾迹断开（用户报告的离散点）。
      //    也不能像旧实现那样只在起飞时撒一根静柱 —— 那样尾迹不跟随火箭、且只盖 6.5 格。
      while (r.trailed < Math.min(curY, r.targetY)) {
        r.trailed += FIREWORK.trailSpacing;
        this.onTrail(r.x + 0.5, r.trailed, r.z + 0.5, r.trailLife);
      }
      // 逐格扫 [fromY+1, curY] —— 与帧率无关（判据在 firework-state.js，已单测）
      const hitY = findBlockingY(this.world, this.registry, r.x, r.z,
        Math.floor(r.fromY), Math.floor(curY));
      let burstY;
      if (hitY !== null) burstY = hitY - 0.5;          // 撞到实心方块 → 在碰撞位置爆
      else if (curY >= r.targetY) burstY = r.targetY;  // 到既定高度 → 爆
      else { r.y = curY; continue; }                    // 继续飞
      this._rockets.splice(i, 1);
      this.onBurst(r.x + 0.5, burstY, r.z + 0.5, r.type, r.pair);
      // ☠️ **计时起点在这里写**（燃爆时刻），且必须确认这一格**还没被重新开始**：
      //   方块中途被挖掉 ⇒ ① 的有效性检查已注销该格 ⇒ 不复活；
      //   被挖掉又重新开启 ⇒ 该格已是 `-Infinity`（等首发）⇒ 不得被旧火箭改成「等 2.5s」。
      //   故判据是「值仍是 `Infinity`（这次发射留的在飞标记）」。
      if (this._cells.get(r.cell) === Infinity) this._cells.set(r.cell, nowMs);
    }
  }

  /** @returns {string} 花型名（按权重） */
  _pickType() {
    let r = this._rand() * this._typeSum;
    for (const [name, w] of this._types) { if ((r -= w) <= 0) return name; }
    return this._types[0][0];
  }

  /** @returns {readonly [number[], number[]]} 颜料对 */
  _pickPair() {
    if (this._pairs.length === 0) return [[1, 1, 1], [1, 1, 1]];
    return this._pairs[Math.floor(this._rand() * this._pairs.length) % this._pairs.length];
  }

  /** 反向释放。 */
  dispose() {
    this._cells.clear();
    this._rockets.length = 0;
  }
}
