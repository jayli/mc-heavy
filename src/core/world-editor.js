// src/core/world-editor.js — WorldEditor：主线程世界编辑协调器（M4-0，设计文档 §4.5.3 / M4 规格 §4.1）
// 职责仅是协调已有唯一权威数据（WorldData typed array）与派生重建（remesh / light / 事件）。
// 不保存体素副本，不持有 event log、light 值或 world snapshot —— 红线 1。
// 它是玩家挖放、MAG7 批量破坏与未来 TNT/爆炸的共享入口：世界写入没有第二条路径。
// Worker 同构无关：本模块只在主线程运行（依赖 Scheduler），不得被 Worker import。
import { WORLD_MIN_Y, WORLD_MAX_Y, columnKey } from '../voxel/constants.js';
import { unsupportedNeighbors } from '../voxel/block-support.js';
import { isTrackBlock } from '../entities/minecarts/minecart-config.js';
import { RAIL_DIRS, deriveShape, shapeOfMeta, railWriteFor } from '../voxel/rail-shape.js';
import {
  isPowerWireBlock, metaWithConn, wireNeighborMask, POWER_WIRE_SHAPE_OFFSETS,
} from '../voxel/power-network.js';

/**
 * 支撑传播的递归上限。
 *
 * 火把掉落后可能让另一个火把失支撑（竖直堆叠），故需递归。
 * 上限 8 层：实测支撑链最长是「墙 → 火把」（1 层），8 层给足余量；
 * 超出记 warn 并停（防环）。**不得无界** —— 病态地形下会把主线程卡死。
 */
const SUPPORT_MAX_DEPTH = 8;

/**
 * @typedef {{x: number, y: number, z: number, id: number, meta?: number, blockEntity?: Object}} BlockChangeRequest
 * @typedef {{x: number, y: number, z: number, oldId: number, oldMeta: number,
 *            newId: number, newMeta: number, oldBlockEntity?: Object, newBlockEntity?: Object}} BlockChange
 * @typedef {{changes: BlockChange[], affected: Array<{cx: number, cz: number, sy: number}>,
 *            changedColumns: string[], skipped: Array<BlockChangeRequest & {reason: string}>}} EditReport
 */

export class WorldEditor {
  /**
   * @param {{world: import('../voxel/world-data.js').WorldData,
   *          scheduler: import('./scheduler.js').Scheduler,
   *          persistence?: import('../save/persistence.js').Persistence}} deps
   *        persistence 可选：`setBlockEntity`（纯 entity 写，不触发 remesh）需靠它把 anchor
   *        记入 edits 并调度落盘。缺省时 setBlockEntity 仍写内存但不调度 flush（测试 fixture）。
   */
  constructor({ world, scheduler, persistence = null }) {
    this.world = world;
    this.scheduler = scheduler;
    this.persistence = persistence;
    /** @type {Set<(event: {type: 'block-changed', changes: BlockChange[]}) => void>} */
    this._listeners = new Set();
  }

  /**
   * 单块编辑：过滤越界/缺 column/基岩目标/no-change 后写入，
   * 保留 WorldData.setBlock 的同步 skylight 单列重算（M1 挖放当帧视觉），
   * 并按调用方指定走同步快速网格（玩家挖放）或异步 REMESH。
   * `change.blockEntity`（M7）透传给 WorldData.setBlock：不带即清除该格旧 entity（失效语义）。
   * 事件的 change 携带 `oldBlockEntity`/`newBlockEntity` 供巢穴 controller 失效判定 ——
   * 徒手挖关键方块与批量破坏走的是同一条 setBlock/setBlocks，故同义（M7 规格 §1）。
   * @param {BlockChangeRequest} change
   * @param {{fastPath?: boolean}} [opts]
   * @returns {EditReport}
   */
  setBlock(change, { fastPath = true } = {}) {
    const { x, y, z, id } = change;
    const meta = change.meta ?? 0;
    const blockEntity = change.blockEntity ?? undefined;
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) {
      return { changes: [], affected: [], changedColumns: [], skipped: [{ ...change, reason: 'out-of-bounds' }] };
    }
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    // 一次换算读出 id/meta/blockEntity（M7 性能修正，见 WorldData.readCell）：
    // 逐个调 getBlockId/getBlockMeta/getBlockEntity 会把同一 cx/cz/index 换算做三遍。
    const cell = this.world.readCell(x, y, z);
    if (!cell.column) {
      return { changes: [], affected: [], changedColumns: [], skipped: [{ ...change, reason: 'column-missing' }] };
    }
    const oldId = cell.id, oldMeta = cell.meta, oldBlockEntity = cell.blockEntity;
    if (oldId === this.world.registry.idOf('bedrock') && id !== oldId) {
      return { changes: [], affected: [], changedColumns: [], skipped: [{ ...change, reason: 'bedrock' }] };
    }
    // `?? null` 归一化不可省：`readCell` 的 blockEntity 缺省是 **null**，而未传 entity 的 change
    // 是 **undefined**，两者直接 `===` 恒 false → 重复放同一方块不再被判为 no-change（回归）。
    if (oldId === id && oldMeta === meta && (oldBlockEntity ?? null) === (blockEntity ?? null)) {
      return { changes: [], affected: [], changedColumns: [], skipped: [{ ...change, reason: 'no-change' }] };
    }
    const write = this.world.setBlock(x, y, z, id, meta, blockEntity);
    const record = { x, y, z, oldId, oldMeta, newId: id, newMeta: meta };
    if (oldBlockEntity !== null && oldBlockEntity !== undefined) record.oldBlockEntity = oldBlockEntity;
    if (blockEntity !== undefined) record.newBlockEntity = blockEntity;
    const changes = [record];
    const report = { changes, affected: write.affected, changedColumns: [columnKey(cx, cz)], skipped: [] };
    // 支撑传播（批次二）：挖掉支撑后邻居的火把/梯子/植物必须掉落。
    // ⚠️ **必须在 remesh 之前**：否则掉落的格不进本次 affected ⇒ 画面上火把悬空到下一次重网格。
    this._propagateSupport(x, y, z, report, 0);
    // 轨道连接传播（2026-12-04）：铺/挖轨道后邻居自动接上。
    // ⚠️ 同样必须在 remesh 之前（同上一条理由）。
    this._propagateRailShape(x, y, z, id, report);
    // 引线连接掩码传播（2026-12-16）：放/挖引线后邻居掩码重算（同轨道挂点）。
    this._propagatePowerWireShape(x, y, z, id, report);
    this.scheduler.remeshSections(report.affected, { fastPath });
    this._emit(changes);
    return report;
  }

  /**
   * 支撑传播：把失去支撑的邻居清成空气，并递归（有界）。
   *
   * ⚠️ **唯一写入口仍是本类**：掉落走 `world.setBlock` + 并入同一份 report，
   * 不另开一条编辑路径（红线 1）。也不得在 `Player.digBlock` 里另挂一份 ——
   * 那会让「玩家挖墙」与「MAG7 炸墙」两条路径语义撕裂。
   *
   * @param {number} x @param {number} y @param {number} z 刚变更的格
   * @param {EditReport} report 累积进同一份报告
   * @param {number} depth 当前递归层
   */
  _propagateSupport(x, y, z, report, depth) {
    if (depth >= SUPPORT_MAX_DEPTH) {
      console.warn('[world-editor] 支撑传播达递归上限，停止（防病态地形）');
      return;
    }
    const lost = unsupportedNeighbors(this.world, this.world.registry, x, y, z);
    for (const cell of lost) {
      const write = this.world.setBlock(cell.x, cell.y, cell.z, 0, 0, undefined);
      report.changes.push({
        x: cell.x, y: cell.y, z: cell.z,
        oldId: cell.id, oldMeta: cell.meta, newId: 0, newMeta: 0,
      });
      report.affected.push(...write.affected);
      const key = columnKey(Math.floor(cell.x / 16), Math.floor(cell.z / 16));
      if (!report.changedColumns.includes(key)) report.changedColumns.push(key);
      this._propagateSupport(cell.x, cell.y, cell.z, report, depth + 1);
    }
  }

  /**
   * 轨道连接传播（2026-12-04）—— 铺/挖轨道后自动处理邻居连接性。
   *
   * 设计稿：docs/superpowers/specs/2026-12-04-rail-attach-simplified-design.md §3
   *
   * **用户的两条规则**：
   *   ① 在一节轨道旁放另一节，要自动确保能链接上；
   *   ② **已经连接到其他轨道上的，不再改变它的贴图**。
   *
   * ☠️ **规则②的判据是「除本次变更格之外还有没有别的轨道邻居」**，
   *   不是「它的 shape 是不是默认值」—— 孤立的 NS 轨恰好也是默认档，
   *   用后者判会漏掉「NS 孤立轨在南北向被接上」。
   *
   * ☠️ **挖除时规则②不适用**：连接已经断了，必须重算（与放置**不对称**）。
   *   否则挖掉中间一节后两端还指着断口。
   *
   * ☠️ **一层，不递归**：shape 只依赖邻居的**存在性**不依赖邻居的 shape
   *   ⇒ 改 Q 不会引发 Q 的邻居再变。这与 `_propagateSupport`（支撑失效会连锁掉落，
   *   必须递归 + SUPPORT_MAX_DEPTH）**本质不同**，不要照搬它的递归结构。
   *
   * ⚠️ **只写 meta / 必要时换 id**（直轨↔转角是两个方块名），走 world.setBlock
   *   ⇒ 天然进 edits + version bump + affected，不新造持久化路径。
   *
   * @param {number} x @param {number} y @param {number} z 刚变更的格
   * @param {number} newId 变更后的方块 id（0 = 挖除）
   * @param {EditReport} report 累积进同一份报告
   */
  _propagateRailShape(x, y, z, newId, report) {
    const reg = this.world.registry;
    const isRail = (id) => isTrackBlock(id, reg);
    const nowRail = isRail(newId);

    // 本次变更格自身是轨道 ⇒ 先定它自己的 shape（规则①）。
    // ⚠️ 放在邻居循环**之前**：邻居的「是否已连接」判定要把本格算进去。
    if (nowRail) {
      const dirs = this._railNeighborDirs(x, y, z);
      const cur = shapeOfMeta(this.world.getBlockMeta(x, y, z));
      const shape = deriveShape(dirs, cur);
      this._writeRailShape(x, y, z, shape, report);
    }

    // 四邻：逐格处理
    for (const d of RAIL_DIRS) {
      const nx = x + d.dx, nz = z + d.dz;
      const cell = this.world.readCell(nx, y, nz);
      if (!cell.column || !isRail(cell.id)) continue;
      const neighborDirs = this._railNeighborDirs(nx, y, nz);
      let shape;
      if (nowRail) {
        // 放置：规则② —— 除本格之外还有别的轨道邻居 ⇒ 已连接，不动。
        const others = neighborDirs.filter((k) => {
          const dd = RAIL_DIRS.find((v) => v.key === k);
          return !(nx + dd.dx === x && nz + dd.dz === z);
        });
        if (others.length > 0) continue;
        shape = deriveShape(neighborDirs, shapeOfMeta(cell.meta));
      } else {
        // 挖除：连接已断，全量重算（规则②不适用）。
        shape = deriveShape(neighborDirs, shapeOfMeta(cell.meta));
      }
      this._writeRailShape(nx, y, nz, shape, report);
    }
  }

  /** 该格四邻中是轨道的方向键集合。 */
  _railNeighborDirs(x, y, z) {
    const reg = this.world.registry;
    const out = [];
    for (const d of RAIL_DIRS) {
      const cell = this.world.readCell(x + d.dx, y, z + d.dz);
      if (cell.column && isTrackBlock(cell.id, reg)) out.push(d.key);
    }
    return out;
  }

  /**
   * 写一格的 shape（必要时换方块名：直轨↔转角）。
   * no-change 时**零写入**（否则每次铺轨都会把已正确的邻居再写一遍 ⇒ 多余 remesh）。
   */
  _writeRailShape(x, y, z, shape, report) {
    const w = railWriteFor(shape, 0);
    const id = this.world.registry.idOf(w.name);
    const cell = this.world.readCell(x, y, z);
    if (!cell.column) return;
    if (cell.id === id && cell.meta === w.meta) return;   // no-change
    const write = this.world.setBlock(x, y, z, id, w.meta);
    report.changes.push({
      x, y, z, oldId: cell.id, oldMeta: cell.meta, newId: id, newMeta: w.meta,
    });
    report.affected.push(...write.affected);
    const key = columnKey(Math.floor(x / 16), Math.floor(z / 16));
    if (!report.changedColumns.includes(key)) report.changedColumns.push(key);
  }

  /**
   * 引线连接掩码传播（2026-12-16）—— 铺/挖引线后邻居掩码重算。
   *
   * 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §2
   *
   * 与 `_propagateRailShape` 同一条挂法（setBlock / setBlocks 两条路径），但更简单：
   * 引线只有一种几何（`power_wire`），**只改 meta 掩码位、不换方块名**（on/off id 归 PowerSystem）。
   * ☠️ 不过「已连接不动」规则②（那会留下断口）：每次按当前邻居全量重算，幂等无抖动。
   *
   * @param {number} x @param {number} y @param {number} z 刚变更的格
   * @param {number} newId 变更后的方块 id（0 = 挖除）
   * @param {EditReport} report
   */
  _propagatePowerWireShape(x, y, z, newId, report) {
    const reg = this.world.registry;
    // 掩码依赖同层邻格、上下层对角（见 POWER_WIRE_SHAPE_OFFSETS，14 格）。
    // ☠️ 不能只查同层四邻：新放的引线会让**下层邻格**的斜向 UP 位、以及**上层邻格**的
    //   下坡 SIDE 位变化（2026-12-16 垂直爬升补）。
    const cells = POWER_WIRE_SHAPE_OFFSETS.map(([dx, dy, dz]) => [x + dx, y + dy, z + dz]);
    for (const [cx, cy, cz] of cells) {
      const cell = this.world.readCell(cx, cy, cz);
      if (!cell.column || !isPowerWireBlock(cell.id, reg)) continue;
      // ☠️ 必须传 cell.meta 作 prevMeta（2026-12-17 贴墙引线）：否则每次邻居变更重算
      //   都会把玩家写下的 WALL 态冲回 NONE/SIDE。
      const mask = wireNeighborMask(this.world, cx, cy, cz, cell.meta);
      const nextMeta = metaWithConn(cell.meta, mask);
      if (cell.meta === nextMeta) continue;   // no-change
      const write = this.world.setBlock(cx, cy, cz, cell.id, nextMeta);
      report.changes.push({
        x: cx, y: cy, z: cz, oldId: cell.id, oldMeta: cell.meta, newId: cell.id, newMeta: nextMeta,
      });
      report.affected.push(...write.affected);
      const key = columnKey(Math.floor(cx / 16), Math.floor(cz / 16));
      if (!report.changedColumns.includes(key)) report.changedColumns.push(key);
    }
  }

  /**
   * 只写一格的 blockEntity（M7）：巢穴锚点的唯一持久写入路径。
   * 与 `setBlock`/`setBlocks` 的本质区别 —— **不 bump version、不 remesh/light**
   * （纯 entity 写不改变任何渲染输入），但仍记入 `column.edits` 并调度落盘（DR-6）。
   * `value=null` 删除该格 entity（巢穴失效时删锚点）。返回 EditReport（changes 恒空，
   * 因为这不是方块变更，不发 block-changed 事件 —— 失效由破坏方块的 change 触发，不在此处）。
   * @param {{x: number, y: number, z: number, value: Object|null}} req
   * @returns {EditReport}
   */
  setBlockEntity({ x, y, z, value }) {
    if (y < WORLD_MIN_Y || y >= WORLD_MAX_Y) {
      return { changes: [], affected: [], changedColumns: [], skipped: [{ x, y, z, value, reason: 'out-of-bounds' }] };
    }
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const col = this.world.getColumn(cx, cz);
    if (!col) {
      return { changes: [], affected: [], changedColumns: [], skipped: [{ x, y, z, value, reason: 'column-missing' }] };
    }
    col.setBlockEntity(x - cx * 16, y, z - cz * 16, value);
    // 落盘由帧循环 tickIdleFlush 统一驱动（col.setBlockEntity 已标脏 saveDirty）——
    // 不再在此调 scheduleFlush（2026-12-31-idle-save-flush-design）。
    return { changes: [], affected: [], changedColumns: [columnKey(cx, cz)], skipped: [] };
  }

  /**
   * 批量编辑（MAG7 / 未来 TNT）：一次逻辑事务提交全部变更。
   * 每个受影响 column 只递增一次版本、每格仍写 edits；
   * 跳过同步快速网格，统一转 Worker REMESH，并对受影响 column 入异步 light 队列。
   * @param {BlockChangeRequest[]} changes
   * @returns {EditReport}
   */
  setBlocks(changes) {
    const report = this.world.setBlocks(changes);
    if (report.changes.length === 0) return report;
    // 支撑传播（批次二）：批量破坏（MAG7 / TNT）与单块挖放**同口径**。
    // 逐变更格传播；递归有界，且 unsupportedNeighbors 对已清空的格返回空 ⇒ 不会重复删。
    for (const c of report.changes) this._propagateSupport(c.x, c.y, c.z, report, 0);
    // 轨道连接传播：与单块挖放**同口径**（否则 TNT 炸轨不重算 ⇒ 静默不一致）。
    for (const c of report.changes) this._propagateRailShape(c.x, c.y, c.z, c.newId, report);
    // 引线连接掩码传播（2026-12-16）：与单块挖放同口径。
    for (const c of report.changes) this._propagatePowerWireShape(c.x, c.y, c.z, c.newId, report);
    for (const key of new Set(report.affected.map(({ cx, cz }) => columnKey(cx, cz)))) {
      const [cx, cz] = key.split(',').map(Number);
      this.scheduler.enqueueLight(cx, cz);
    }
    this.scheduler.remeshSections(report.affected, { fastPath: false });
    this._emit(report.changes);
    return report;
  }

  /**
   * 订阅世界变更（音频/粒子/未来实体可消费）。
   * 事件只携带与返回值同一份增量，不保存第二份世界状态；事件不进 Worker、不参与版本判定。
   * @param {(event: {type: 'block-changed', changes: BlockChange[]}) => void} listener
   * @returns {() => void} unsubscribe
   */
  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _emit(changes) {
    if (changes.length === 0) return;
    const event = { type: 'block-changed', changes };
    for (const listener of this._listeners) listener(event);
  }
}
