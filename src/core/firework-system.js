// src/core/firework-system.js — 烟花方块的发射节拍与火箭升空（主线程装配层）
//
// **主线程专用**：依赖 `WorldEditor`（唯一写入口）与渲染器回调，不是同构层。
//
// ## 权威分工（红线 1）
//
//   · 状态位 / 判据 / 高度区间 → `voxel/firework-state.js`（同构纯函数，已单测）
//   · 「哪些格是开启的烟花方块」→ **世界的 typed array**（`world.getBlockId` + `getBlockMeta`）
//     本类**不持有第二份方块集合** —— 每次 tick 现扫已加载 column。
//   · 每格的「上次发射时刻」→ 本类的瞬态 Map（**不是**方块状态，丢了只是相位重置）。
//     ☠️ **为什么不能存进 blockEntity**：那会让每次发射都写 edits + 触发落盘，
//     而发射时刻是纯运行时相位，重启后重新随机更自然。
//
// ## 为什么「现扫 column」而不是维护索引
//
// 烟花方块是玩家放的（稀疏），且可能**极多**（玩家可以放几百个）。
// 每帧扫全部已加载 column 的 32768 格是 O(列数 × 32768) —— 实测不可接受。
// 故改为：**每 tick 扫「本系统登记过的格」**，而登记由三处写入驱动：
//   ① Ctrl+左键切换（玩家点的那一格，立刻登记）；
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
 *            bornMs:number, type:string, pair:readonly [number[], number[]]}} Rocket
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
   * @param {() => number} [deps.rand] 随机源（测试注入；生产用 Math.random）
   */
  constructor({ world, registry, editor, onTrail, onBurst, rand = Math.random }) {
    this.world = world;
    this.registry = registry;
    this.editor = editor;
    this.onTrail = onTrail ?? (() => {});
    this.onBurst = onBurst ?? (() => {});
    this._rand = rand;

    /** 登记过的格：`"x,y,z"` → 上次发射时刻（ms，performance.now 基准）。 */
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
   * **幂等**：已登记不覆盖上次发射时刻（否则刚被切换的方块会立刻补发一发）。
   * @param {number} x @param {number} y @param {number} z
   */
  register(x, y, z) {
    const key = `${x},${y},${z}`;
    if (!this._cells.has(key)) this._cells.set(key, -Infinity);
  }

  /** 注销一格（方块被消除时）。 */
  unregister(x, y, z) { this._cells.delete(`${x},${y},${z}`); }

  /**
   * 切换一格的开关态（Ctrl+左键）。**唯一写入口仍是 WorldEditor**（红线 1）。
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
    // ① 发射节拍
    for (const [key, lastMs] of this._cells) {
      if (nowMs - lastMs < FIREWORK.intervalSec * 1000) continue;
      const [x, y, z] = key.split(',').map(Number);
      const id = this.world.getBlockId(x, y, z);
      // 方块被消除 / 被换成别的 / 列卸载（读成 air）→ 注销，停止发射
      if (!isFireworkBlock(id, this.registry)) { this._cells.delete(key); continue; }
      if (!isFireworkOn(this.world.getBlockMeta(x, y, z))) { this._cells.delete(key); continue; }
      // 上方有实心方块 → 这一次不发射，但**保留登记**（玩家挖掉上方方块后自动恢复发射）
      if (isBlockedAbove(this.world, this.registry, x, y, z)) continue;
      this._cells.set(key, nowMs);
      const targetY = y + pickBurstHeight(this._rand);
      this._rockets.push({
        x, y: y + 1, z, fromY: y + 1,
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
