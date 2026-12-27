// src/core/power-system.js — 开关引线通电网络的主线程结算服务（2026-12-16）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §5
//
// ## 职责（唯一权威）
//   · 订阅 `editor` 的 `block-changed`：把引线 / 开关 / 末端（TNT、烟花方块）变更、及其
//     六邻与 14 格爬台阶斜邻内有电力相关方块的变更（如石头放/挖会改引线爬升）记入 `_dirty`。
//   · `resolveDirty()`：对 `_dirty` 里的引线做 BFS（`computeNetwork`），按 `poweredWires`
//     逐格写回引线 off/on id（仅当不同，**保留 meta 掩码位**），处理末端：level 型（烟花方块）
//     随电平 turnOn / turnOff；edge 型（TNT）只在**上升沿**入队 `pendingTntDetonations`；
//     arm 型（nuke / 门 / 矿车）只在**上升沿**入队 `pendingArmHits`（模拟一次手臂击打）。
//   · `toggleSwitch()`：换开关方块名（off↔on），把相关格入 dirty 后同步结算。
//   · `scanColumnInputs()`：column ready 时扫 edits 里的引线 / 开关入 dirty 并结算。
//
// ## 为什么是「瞬态记忆」而不是持久状态
//
//   · `_lastPowered` 记每个末端上一次的 powered 电平（判断上升沿）；**不落盘** ——
//     加载 / 传送后按当前方块状态重新启动，无记忆项时**只记状态不触发**
//     （避免加载存档瞬间炸掉旧 TNT）。
//   · `_dirty` 是待结算集合：写世界自身也会发 `block-changed`，故 `_applying` 标志
//     在结算期间忽略自触发事件；且「无变化不写」保证幂等，避免死循环。
//
// ## 为什么写世界走 editor
//
//   红线 1：世界写入唯一入口是 `WorldEditor.setBlock`。
//
// Worker 无关：只在主线程运行（依赖 WorldEditor + FireworkSystem，不得被 Worker import）。
import {
  computeNetwork, isPowerWireBlock, isPowerSwitchBlock, isDrivenTarget,
  POWER_WIRE_NAMES, POWER_SWITCH_NAMES, POWER_WIRE_SHAPE_OFFSETS,
} from '../voxel/power-network.js';
import { isDoorBlock, doorTogglePlan } from '../voxel/door-state.js';
import { decodeBlockIndex } from '../voxel/constants.js';

/**
 * 六邻偏移（含上下）：开关 / 末端按**六邻**判据（设计 §4）
 * ⇒ 变更格与待结算格的邻居扩散、seed 查找都必须含上下，
 * 否则正上方 / 正下方的开关、烟花方块、TNT 永远不会触发结算。
 */
const SIX_DIRS = Object.freeze([
  [0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
]);

/** 格坐标键。 */
function keyOf(x, y, z) { return `${x},${y},${z}`; }

/** 格键字符串 → 坐标。 */
function parseKey(k) {
  const [x, y, z] = k.split(',').map(Number);
  return [x, y, z];
}

export class PowerSystem {
  /**
   * @param {{world: import('../voxel/world-data.js').WorldData,
   *          registry: ReturnType<import('../voxel/block-registry.js').createRegistry>,
   *          editor: import('./world-editor.js').WorldEditor,
   *          fireworks: import('./firework-system.js').FireworkSystem,
   *          getCartIdAt?: (x:number, y:number, z:number) => string | null}} deps
   */
  constructor({ world, registry, editor, fireworks, getCartIdAt = null }) {
    this.world = world;
    this.registry = registry;
    this.editor = editor;
    this.fireworks = fireworks;
    /** 格位 → 矿车实体 id（注入；缺省 null，测试可不传） */
    this.getCartIdAt = getCartIdAt;
    /** @type {Set<string>} 待结算的格键 */
    this._dirty = new Set();
    /** @type {Map<string, boolean>} 末端键 → 上一次 powered 电平（瞬态，不落盘） */
    this._lastPowered = new Map();
    /** @type {Array<[number, number, number]>} 上升沿触发的 TNT，由 Game 帧循环消费 */
    this.pendingTntDetonations = [];
    /** @type {Array<{kind:'nuke'|'door'|'minecart', x?:number, y?:number, z?:number, id?:string}>}
     *  上升沿触发的 arm 末端（nuke / 门 / 矿车），由 Game 帧循环消费 */
    this.pendingArmHits = [];
    /** 结算写世界期间置 true，自订阅的 block-changed 被忽略 */
    this._applying = false;
    this._unsub = editor.subscribe((event) => this._onChanged(event));
  }

  /** @returns {number} dirty 集合大小（诊断 / 测试） */
  get dirtyCount() { return this._dirty.size; }
  /** @returns {number} 已记记忆的末端数（诊断 / 测试） */
  get networkCount() { return this._lastPowered.size; }

  /**
   * 该 id 是否是电力相关方块（引线 / 开关 / 末端）。
   */
  _isRelevant(id) {
    if (!id) return false;
    if (isPowerWireBlock(id, this.registry) || isPowerSwitchBlock(id, this.registry)) return true;
    return isDrivenTarget(id, this.registry) !== null;
  }

  /**
   * 该格变更是否可能影响电网络：自己相关，或其 6 邻里存在相关方块。
   * 引线爬台阶（2026-12-16）：导电块（如石头）的放/挖会改变引线的斜向连通
   * （本格上方导电块挡住爬升）⇒ 非相关方块也得入 dirty。
   */
  _changeMatters(c) {
    if (this._isRelevant(c.oldId) || this._isRelevant(c.newId)) return true;
    for (const [dx, dy, dz] of SIX_DIRS) {
      if (this._isRelevant(this.world.getBlockId(c.x + dx, c.y + dy, c.z + dz))) return true;
    }
    // 垂直爬台阶（2026-12-16）：引线掩码还依赖上下层对角格（如本格上方导电块挡爬升）
    for (const [dx, dy, dz] of POWER_WIRE_SHAPE_OFFSETS) {
      if (isPowerWireBlock(this.world.getBlockId(c.x + dx, c.y + dy, c.z + dz), this.registry)) return true;
    }
    return false;
  }

  /**
   * 订阅回调：只看电力相关方块变更（或其邻域有相关方块），把该格与邻域入 dirty。
   * @param {{type: 'block-changed', changes: Array<{x:number,y:number,z:number,oldId:number,newId:number}>}} event
   */
  _onChanged(event) {
    if (this._applying) return;
    for (const c of event.changes) {
      if (!this._changeMatters(c)) continue;
      this._dirty.add(keyOf(c.x, c.y, c.z));
      for (const [dx, dy, dz] of SIX_DIRS) this._dirty.add(keyOf(c.x + dx, c.y + dy, c.z + dz));
      for (const [dx, dy, dz] of POWER_WIRE_SHAPE_OFFSETS) {
        this._dirty.add(keyOf(c.x + dx, c.y + dy, c.z + dz));
      }
    }
  }

  /**
   * 拨动开关：换方块名（power_switch ↔ power_switch_on），同步结算。
   * ⚠️ 保留原 meta 朝向（与引线写回同口径）：写死 0 会把放置期写下的朝向抹掉，
   *    重放/拨动后把手会回正，违反「把手随方块旋转」（2026-12-19）。
   * @returns {boolean|null} 新状态（true=开）；非开关 → null（零写入）
   */
  toggleSwitch(x, y, z) {
    const id = this.world.getBlockId(x, y, z);
    if (!isPowerSwitchBlock(id, this.registry)) return null;
    const name = this.registry.nameOf(id);
    const nextName = name === POWER_SWITCH_NAMES.on ? POWER_SWITCH_NAMES.off : POWER_SWITCH_NAMES.on;
    const nextId = this.registry.idOf(nextName);
    const meta = this.world.getBlockMeta(x, y, z);
    this.editor.setBlock({ x, y, z, id: nextId, meta });
    this._dirty.add(keyOf(x, y, z));
    for (const [dx, dy, dz] of SIX_DIRS) this._dirty.add(keyOf(x + dx, y + dy, z + dz));
    this.resolveDirty();
    return nextName === POWER_SWITCH_NAMES.on;
  }

  /**
   * column ready 钩子：扫该列 edits 里的引线 / 开关 / **末端**（TNT、烟花方块）入 dirty 并结算。
   * 无记忆项时 edge 型末端只记状态不触发（见 `_lastPowered` 注释）。
   *
   * ☠️ 末端也得入 dirty：跨列加载时引线列先 ready 的网络是 incomplete（跳过、不记记忆），
   *   最后 ready 的那列可能**只含 TNT / 烟花方块编辑**（没引线也没开关）⇒ 不扫末端就永远不会
   *   重新结算，TNT 的记忆项种不下，后续第一次拨开关就被当成「无记忆」而漏触发。
   * @param {import('../voxel/chunk-column.js').ChunkColumn} column
   */
  scanColumnInputs(column) {
    if (!column) return;
    const reg = this.registry;
    for (const [index, entry] of column.edits) {
      const id = entry.id;
      const relevant = isPowerWireBlock(id, reg) || isPowerSwitchBlock(id, reg)
        || isDrivenTarget(id, reg) !== null;
      if (!relevant) continue;
      const { lx, y, lz } = decodeBlockIndex(index);
      const wx = column.cx * 16 + lx, wz = column.cz * 16 + lz;
      this._dirty.add(keyOf(wx, y, wz));
      for (const [dx, dy, dz] of SIX_DIRS) this._dirty.add(keyOf(wx + dx, y + dy, wz + dz));
    }
    this.resolveDirty();
  }

  /**
   * 结算 dirty 集合：BFS 每个未访问网络、写引线 id、处理末端。
   * 循环直到 dirty 清空或达上限（防死循环；正常 1 轮）。
   */
  resolveDirty() {
    if (this._applying) return;   // 防止重入（嵌套调用）
    this._applying = true;
    try {
      let rounds = 0;
      while (this._dirty.size > 0 && rounds < 8) {
        rounds++;
        const pending = [...this._dirty];
        this._dirty.clear();
        const visited = new Set();
        for (const k of pending) {
          const [x, y, z] = parseKey(k);
          // 该格本身是引线 → 以它为 seed；否则看六邻（含上下）+ 斜向邻（垂直爬台阶时
          // 变更格可能是引线的斜邻/下级）有没有引线。
          let seed = null;
          if (isPowerWireBlock(this.world.getBlockId(x, y, z), this.registry)) seed = [x, y, z];
          else {
            for (const [dx, dy, dz] of SIX_DIRS) {
              const nid = this.world.getBlockId(x + dx, y + dy, z + dz);
              if (isPowerWireBlock(nid, this.registry)) { seed = [x + dx, y + dy, z + dz]; break; }
            }
            if (!seed) {
              for (const [dx, dy, dz] of POWER_WIRE_SHAPE_OFFSETS) {
                const nid = this.world.getBlockId(x + dx, y + dy, z + dz);
                if (isPowerWireBlock(nid, this.registry)) { seed = [x + dx, y + dy, z + dz]; break; }
              }
            }
          }
          if (!seed) continue;
          const sk = keyOf(seed[0], seed[1], seed[2]);
          if (visited.has(sk)) continue;
          const net = computeNetwork(this.world, this.registry, seed[0], seed[1], seed[2]);
          for (const w of net.wires) visited.add(keyOf(w[0], w[1], w[2]));
          // ☠️ 网络触及未加载列 ⇒ **跳过结算**（不发假电平、不记末端记忆）：
          //   否则先加载的那半网会被算成「未通电」给 TNT 记 false，邻列加载后变成
          //   假「上升沿」把读档的 TNT 炸掉（2026-12-16 自审复现）。
          //   邻列加载时 `scanColumnInputs` 会把边界的开关/引线重新入 dirty 再结算。
          if (net.incomplete) continue;
          this._applyNetwork(net);
        }
      }
      if (this._dirty.size > 0) {
        console.warn(`[power] resolveDirty 达轮次上限 8，仍有 ${this._dirty.size} 个 dirty（防死循环）`);
      }
    } finally {
      this._applying = false;
    }
  }

  /**
   * 应用一个网络的结算结果。
   * @param {ReturnType<typeof computeNetwork>} net
   */
  _applyNetwork(net) {
    const reg = this.registry;
    const onWireId = reg.idOf(POWER_WIRE_NAMES.on);
    const offWireId = reg.idOf(POWER_WIRE_NAMES.off);
    // 按**每格是否通电**写回 id（垂直爬台阶后网络内不再是单一电平：
    // 非导电阶梯只能向上传，上层线可能未通电）。
    const poweredSet = new Set();
    for (const w of net.poweredWires || []) poweredSet.add(keyOf(w[0], w[1], w[2]));
    // 写引线 id（保留 meta 原样，掩码位不动）：仅当与目标 id 不同
    for (const [wx, wy, wz] of net.wires) {
      const wantWireId = poweredSet.has(keyOf(wx, wy, wz)) ? onWireId : offWireId;
      const curId = this.world.getBlockId(wx, wy, wz);
      if (curId === wantWireId) continue;
      const meta = this.world.getBlockMeta(wx, wy, wz);
      this.editor.setBlock({ x: wx, y: wy, z: wz, id: wantWireId, meta });
    }
    // 处理末端（targets[i].powered = 六邻中至少一条通电线）
    for (const t of net.targets) {
      const tk = keyOf(t.x, t.y, t.z);
      const tp = t.powered ?? net.powered;
      if (t.kind === 'level') {
        // 烟花方块：电平驱动
        if (tp) this.fireworks?.turnOn(t.x, t.y, t.z);
        else this.fireworks?.turnOff(t.x, t.y, t.z);
      } else if (t.kind === 'edge') {
        // TNT：只上升沿入队；无记忆项时只记状态不触发
        if (this._lastPowered.has(tk)) {
          const was = this._lastPowered.get(tk);
          if (tp && !was) this.pendingTntDetonations.push([t.x, t.y, t.z]);
        }
        this._lastPowered.set(tk, tp);
      }
    }
    this._applyArmHits(net, reg, poweredSet);
  }

  /**
   * arm 型末端（nuke / 门 / 矿车）：上升沿触发一次「模拟手臂击打」。
   * 同一记忆键聚合（门两截 → 最底格；矿车多邻格 → 车 id），避免同次结算重复入队。
   * @param {ReturnType<typeof computeNetwork>} net
   * @param {*} reg
   * @param {Set<string>} poweredSet
   */
  _applyArmHits(net, reg, poweredSet) {
    const armTargets = new Map();   // 记忆键 → { hit, powered }
    const addArm = (key, hit, powered) => {
      const cur = armTargets.get(key);
      if (!cur) armTargets.set(key, { hit, powered });
      else if (powered) cur.powered = true;
    };
    for (const t of net.targets) {
      if (t.kind !== 'arm') continue;
      const id = this.world.getBlockId(t.x, t.y, t.z);
      const tp = t.powered ?? net.powered;
      if (isDoorBlock(id, reg)) {
        const plan = doorTogglePlan(this.world, reg, t.x, t.y, t.z);
        const cells = plan ? plan.cells : [{ x: t.x, y: t.y, z: t.z }];
        let base = cells[0];
        for (const c of cells) if (c.y < base.y) base = c;
        addArm(`door:${base.x},${base.y},${base.z}`,
          { kind: 'door', x: base.x, y: base.y, z: base.z }, tp);
      } else {
        addArm(`nuke:${t.x},${t.y},${t.z}`, { kind: 'nuke', x: t.x, y: t.y, z: t.z }, tp);
      }
    }
    // 矿车：实体不是方块 ⇒ 扫**全部 wires**（含未通电）的六邻，断电时也要写回记忆 false
    // （只扫 poweredWires 会让记忆卡 true，开关第二次再也发不动车）。
    if (typeof this.getCartIdAt === 'function') {
      const cartPowered = new Map();
      for (const [wx, wy, wz] of net.wires) {
        const p = poweredSet.has(keyOf(wx, wy, wz));
        for (const [dx, dy, dz] of SIX_DIRS) {
          const cid = this.getCartIdAt(wx + dx, wy + dy, wz + dz);
          if (!cid) continue;
          if (p) cartPowered.set(cid, true);
          else if (!cartPowered.has(cid)) cartPowered.set(cid, false);
        }
      }
      for (const [cid, p] of cartPowered) addArm(`cart:${cid}`, { kind: 'minecart', id: cid }, p);
    }
    for (const [key, { hit, powered }] of armTargets) {
      if (this._lastPowered.has(key)) {
        const was = this._lastPowered.get(key);
        if (powered && !was) this.pendingArmHits.push(hit);
      }
      this._lastPowered.set(key, powered);
    }
  }

  /** 反向释放：退订并清瞬态状态。 */
  dispose() {
    if (this._unsub) { this._unsub(); this._unsub = null; }
    this._dirty.clear();
    this._lastPowered.clear();
    this.pendingTntDetonations.length = 0;
    this.pendingArmHits.length = 0;
  }
}
