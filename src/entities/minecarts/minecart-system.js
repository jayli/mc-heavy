// src/entities/minecarts/minecart-system.js — 矿车移动/碰撞/连挂同构纯函数 + 玩法入口
// 同构层：**无 DOM、无 three、不新增 Worker**（`npm run check:arch` 静态门守）。
//
// 行为语义逐条移植 mc-lite `MinecartMovementSystem` / `MinecartCollisionSystem` /
// `MinecartLinkDetector`（设计文档 §3）；**架构不搬**（红线 1/6，设计文档 §6 偏离表）。
//
// ⚠️ 与 mc-lite 的结构性差异：mc-lite 是单管理器循环直接改对象；本仓库的
// `EntityManager.update` 逐实体调 `definition.update` 且要求**返回全新 state**（M6 活跃约束）。
//
// ⚠️ **2026-12-04 简化（用户裁定）**：不再做碰撞反弹/激活静止车/连挂列车
//    ⇒ **没有任何跨车写入** ⇒ deferred 队列与 applyDeferred 已整块删除。
//    现在唯一的碰撞语义是「前方有车或实心 ⇒ 自己停」（只写自己的 state）。
import {
  MINECART, MOVEMENT, MINECART_AABB, MINECART_TYPE, directionOf, leftOf, rightOf,
  isTrackBlock, hasTrackAt, hasSolidAt,
} from './minecart-config.js';
import { normalizePosition, raycastAabbSlab } from '../entity-types.js';
import { supportSatisfied } from '../../voxel/block-support.js';

/** 位置索引键（floor 后拼串，mc-lite `getPositionKey` 同口径）。 */
export function cellKey(x, y, z) {
  return `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
}

/**
 * 车所在格的四邻可用轨道方向（mc-lite `getAvailableTrackDirections`）。
 * ⚠️ **轨道与车同格**（`trackY = carY`，2026-12-04 改）：轨道现在是贴在支撑方块
 * 顶面的零厚度薄片（`solid:false`），车站的是支撑方块的顶面 ⇒ 车与薄片共处同一格。
 * 旧口径是「轨道是整格实心方块、车在它上方一格」（`carY - 1`），已作废。
 * @returns {number[]} 可用朝向（0-3），可能为空
 */
export function availableTrackDirections(world, registry, carX, carY, carZ) {
  const trackY = carY;
  const out = [];
  for (let orientation = 0; orientation < 4; orientation++) {
    const d = directionOf(orientation, MOVEMENT.FORWARD);
    if (hasTrackAt(world, registry, carX + d.x, trackY, carZ + d.z)) out.push(orientation);
  }
  return out;
}

/**
 * 按可用轨道调整朝向（mc-lite `alignMinecartToTrack`）。
 * @returns {number|null} 可走 → 朝向；无相邻轨道 → null
 */
export function alignToTrack(world, registry, orientation, carX, carY, carZ) {
  const available = availableTrackDirections(world, registry, carX, carY, carZ);
  if (available.length === 0) return null;
  if (available.includes(orientation)) return orientation;
  // 选与当前朝向差最小的方向（避免 180° 大转弯，mc-lite 同逻辑）
  let best = available[0];
  let minDiff = 4;
  for (const dir of available) {
    const diff = Math.min(Math.abs(dir - orientation), 4 - Math.abs(dir - orientation));
    if (diff < minDiff) { minDiff = diff; best = dir; }
  }
  return best;
}

/**
 * 转弯检测（mc-lite `checkTurn`）。**左优先**：只有左侧不可走才试右侧。
 * ⚠️ 后退时左右互换（mc-lite 同口径）。
 * @param {{x:number,y:number,z:number}} trackPos 车所在格（轨道薄片与车同格）
 * @returns {{turn: 'left'|'right'|null, newOrientation: number|null}}
 */
export function checkTurn(world, registry, orientation, movementState, trackPos) {
  const backward = movementState === MOVEMENT.BACKWARD;
  const left = backward ? rightOf(orientation) : leftOf(orientation);
  const right = backward ? leftOf(orientation) : rightOf(orientation);
  const trackY = trackPos.y;   // 轨道薄片与车同格（2026-12-04）
  if (hasTrackAt(world, registry, trackPos.x + left.x, trackY, trackPos.z + left.z)) {
    return { turn: 'left', newOrientation: (orientation + 1) % 4 };
  }
  if (hasTrackAt(world, registry, trackPos.x + right.x, trackY, trackPos.z + right.z)) {
    return { turn: 'right', newOrientation: (orientation + 3) % 4 };
  }
  return { turn: null, newOrientation: null };
}

/**
 * 轨道格键（**round 基**）：与 `frontX = round(position) + dir` 同源。
 * ⚠️ 与 `cellKey`（floor 基，位置索引用）**不是一个口径**：
 * 车在 5.9667 时 floor 索引为 cell5、round 索引为 cell6。
 * 「前方有车吗」两个都要查（见 planMinecartStep 的④），否则车间距恰好跨在
 * floor/round 分界上时会漏查 ⇒ 互相穿过。
 */
function roundKey(x, y, z) {
  return `${Math.round(x)},${Math.floor(y)},${Math.round(z)}`;
}

/** 深拷贝 state（**position/lastTrack 数组必须是新的** —— M6 活跃约束）。 */
function cloneState(s) {
  return {
    position: [s.position[0], s.position[1], s.position[2]],
    orientation: s.orientation,
    movementState: s.movementState,
    lastTrack: s.lastTrack ? [s.lastTrack[0], s.lastTrack[1], s.lastTrack[2]] : null,
    pendingTargetCell: s.pendingTargetCell ? { ...s.pendingTargetCell } : null,
    linked: Array.isArray(s.linked) ? [...s.linked] : [],
  };
}

/**
 * 玩家阻挡判定（mc-lite `checkPlayerCollision` 逐行语义）。
 * @returns {'none'|'stop'|number} `number` = 应把玩家脚底抬到的 y
 */
function resolvePlayerBlocking(world, registry, state, player, frontX, frontZ) {
  const minecartTopY = state.position[1] + MINECART.rideHeight;
  const [px, py, pz] = player.position;
  const halfW = MINECART.playerHalfWidth;   // 玩家 AABB 半宽（单一权威在 config，红线 1）
  const overlapsX = px - halfW < frontX + 1 && px + halfW > frontX;
  const overlapsZ = pz - halfW < frontZ + 1 && pz + halfW > frontZ;
  if (!overlapsX || !overlapsZ) return 'none';
  if (py >= minecartTopY - 0.1) return 'none';   // 玩家已在车顶之上
  const playerFloorX = Math.floor(px);
  const playerFloorZ = Math.floor(pz);
  for (let dy = 0; dy <= 2; dy++) {              // mc-lite 检查 dy 0..2
    if (hasSolidAt(world, registry, playerFloorX, Math.floor(minecartTopY + dy), playerFloorZ)) {
      return 'stop';
    }
  }
  return minecartTopY;
}

/**
 * 单车一帧的推进计划（mc-lite `MinecartMovementSystem.update` 的纯函数化）。
 *
 * **为什么返回计划而不是直接改 state**：`EntityManager.update` 逐实体调
 * `definition.update`，跨车写入必须排队（见文件头 ⚠️）。本函数只读 world / service，
 * 输出 `{state, liftPlayer, detonateTnt}`。
 *
 * 判定顺序照 mc-lite 逐条搬（**顺序不得调整**）：
 * ① idle 早退 → ② 跨中心时检查前方轨道 → ③ 转弯 → ④ 声明冲突 → ⑤ 前方车
 * → ⑥ 前方玩家 → ⑦ 前方实心 → ⑧ 声明目标格 → ⑨ 帧预占位 → ⑩ 位移。
 *
 * ## ⑦b 撞到 TNT 即引爆（2026-12-06 用户新增）
 *
 * `detonateTnt` 是**意图上报**，不是写世界：同构层不得改世界（红线 8/装配层职责），
 * 由 `MinecartService` 排队、`game.js` 消费后调 `explodeTnt()`（去重权威在那）。
 * ☠️ **只在车处于运动态时上报**（idle 车贴着 TNT 不得引爆 —— 那是「相邻」不是「碰撞」）。
 * ☠️ **所在格也算**：玩家可以在车已经停着的格子里补放 TNT。
 */
export function planMinecartStep({ state, dt, world, registry, service, selfId, player = null }) {
  // ① idle 不动。仍返回全新对象（M6 约束）
  if (state.movementState === MOVEMENT.IDLE) {
    return {
      state: cloneState({ ...state, pendingTargetCell: null }),
      liftPlayer: null,
      detonateTnt: null,
    };
  }

  const dir = directionOf(state.orientation, state.movementState);
  // 轨道判定用「最近轨道中心」（round）；位置索引用 floor（mc-lite 同口径）
  const currentTrackX = Math.round(state.position[0]);
  const currentTrackZ = Math.round(state.position[2]);
  const currentX = Math.floor(state.position[0]);
  const currentY = Math.floor(state.position[1]);
  const currentZ = Math.floor(state.position[2]);
  const trackY = currentY;   // 轨道薄片与车同格（2026-12-04）

  /**
   * ⑦b 撞到 TNT 即引爆（2026-12-06 用户新增）。
   *
   * 判据：车**所在格**或**前方格**（round 基，与 ② 的 frontX 同口径）是 tnt。
   * 所在格也算 —— 玩家可以在车已经占着的格子里补放 TNT。
   *
   * ☠️ **必须在 ②「前方无轨道」之前算**：tnt 声明 `solid:true` 且它**占了轨道那一格**
   *   ⇒ 前方是 TNT 时 ② 会先判「无轨道」→ 转弯或停车 → 后面任何 TNT 检查都**永不执行**
   *   （本轮单测实测抓到的缺陷：车停在 TNT 前一格、detonateTnt 恒 null）。
   * ☠️ **只上报意图，不写世界**（同构层职责，红线 8）：`MinecartService` 排队、
   *   `game.js` 消费后调 `explodeTnt()`（去重权威在装配层）。
   * ⚠️ **不因此 return**：引爆是异步的，车本帧照旧按下面的轨道/碰撞逻辑走。
   */
  const tntId = registry ? registry.idOf('tnt') : undefined;
  let detonateTnt = null;
  if (tntId !== undefined) {
    const aheadX = currentTrackX + dir.x, aheadZ = currentTrackZ + dir.z;
    if (world.getBlockId(currentX, currentY, currentZ) === tntId) {
      detonateTnt = [currentX, currentY, currentZ];
    } else if (world.getBlockId(aheadX, currentY, aheadZ) === tntId) {
      detonateTnt = [aheadX, currentY, aheadZ];
    }
  }

  // 到达已声明目标格 → 清声明（避免长期占位）
  let pendingTargetCell = state.pendingTargetCell;
  if (pendingTargetCell && pendingTargetCell.x === currentX
      && pendingTargetCell.y === currentY && pendingTargetCell.z === currentZ) {
    pendingTargetCell = null;
  }

  const localX = state.position[0] - currentTrackX;
  const localZ = state.position[2] - currentTrackZ;
  const stepLen = MINECART.speed * dt;
  const newX = state.position[0] + dir.x * stepLen;
  const newZ = state.position[2] + dir.z * stepLen;
  const nextCellX = Math.floor(newX);
  const nextCellZ = Math.floor(newZ);
  const newLocalX = newX - currentTrackX;
  const newLocalZ = newZ - currentTrackZ;

  // 是否跨越轨道中心（只在移动方向上跨才算）
  const crossedCenterX = (dir.x > 0 && localX <= 0 && newLocalX > 0)
    || (dir.x < 0 && localX >= 0 && newLocalX < 0);
  const crossedCenterZ = (dir.z > 0 && localZ <= 0 && newLocalZ > 0)
    || (dir.z < 0 && localZ >= 0 && newLocalZ < 0);
  const shouldCheck = (dir.x !== 0 && crossedCenterX) || (dir.z !== 0 && crossedCenterZ);

  /** 停车并吸附到指定轨道格（mc-lite `stopMinecartAtCell`） */
  const stopped = (x, z) => cloneState({
    ...state,
    position: [x, state.position[1], z],
    movementState: MOVEMENT.IDLE,
    lastTrack: [x, currentY, z],
    pendingTargetCell: null,
  });
  /** 本帧不推进（等待/转弯/激活）：位置不变，只更新声明 */
  const held = (patch = {}) => cloneState({ ...state, ...patch, pendingTargetCell });

  if (shouldCheck) {
    const frontX = currentTrackX + dir.x;
    const frontZ = currentTrackZ + dir.z;

    // ②③ 前方无轨道 → 转弯或停
    if (!hasTrackAt(world, registry, frontX, trackY, frontZ)) {
      const turn = checkTurn(world, registry, state.orientation, state.movementState,
        { x: currentTrackX, y: currentY, z: currentTrackZ });
      if (turn.turn) {
        // 可转弯：更新朝向，**本帧不推进**（mc-lite 同口径）
        return {
          state: cloneState({ ...state, orientation: turn.newOrientation, pendingTargetCell: null }),
          liftPlayer: null,
          detonateTnt,
        };
      }
      return {
        state: stopped(currentTrackX, currentTrackZ), liftPlayer: null, detonateTnt,
      };
    }

    // ④ 前方有车 / 即将入格有车 → **停**（2026-12-04 用户裁定的唯一碰撞场景）。
    //
    // ☠️ **不再做相向回弹 / 激活静止车 / 追尾等待 / 连挂列车**（用户：「先不考虑
    //   碰撞反弹的情况，只做一个场景，就是遇到障碍物后就停止，包括碰撞后就停止」）。
    //   随之删除：isHeadOn / canActivateStatic / findLinked / frameView 帧前快照 /
    //   pendingTargetCell 跨帧声明 / reservations 同帧预占位 / deferred 跨车写入队列。
    //
    // ☠️ **必须查三个格，不能只查 frontX**（实测缺陷，2026-12-04）：
    //   A 在 x=5.99、B 在 x=6 时，`round(A)=6` ⇒ `frontX=7` **越过了 B**
    //   ⇒ 只查 frontX 会漏判，A 直接开进 B（实测：movementState 仍 forward）。
    //   故同时查：
    //     · frontX（round 基前方格）—— 远处障碍
    //     · 本格 round（currentTrackX）—— 上例那种「两车 round 格相同」
    //     · 即将进入的 floor 格（nextCellX/Z）—— 位移后的落点
    //   三者任一有他车即停。这是「遇障就停」语义的完整覆盖，不是相向判据。
    if (service) {
      const nextFloorX = Math.floor(newX), nextFloorZ = Math.floor(newZ);
      const candidates = [
        [frontX, frontZ],
        [currentTrackX, currentTrackZ],
        [nextFloorX, nextFloorZ],
      ];
      for (const [cx, cz] of candidates) {
        const ahead = service.carAt(cx, currentY, cz)
          ?? (typeof service.carAtRound === 'function'
            ? service.carAtRound(cx, currentY, cz) : null);
        if (ahead && ahead.id !== selfId) {
          // ☠️ **停车吸附不得与邻车重叠**（实测缺陷，2026-12-04）：
          //   两车相向接近时各自的 round 格可能**相同**（a 在 6.7→round 7、
          //   b 在 7.3→round 7）⇒ 都吸附到 7 ⇒ **重叠同格**
          //   （Node 实测：a.x=7, b.x=7）。旧代码用 lastTrack 回弹解决这个问题，
          //   删回弹时必须把「分开」的保证一并保留下来。
          //   修法：就近吸附 —— round 格 → floor 格（本车实际占据格，更近）
          //   → lastTrack（兜底，两车各自不同）。三级都避开他车。
          //   ⚠️ floor 优先于 lastTrack：实测 lastTrack 优先会让车从 6.7 退到 5
          //   （跳 1.7 格），而 floor=6 就在旁边且空闲 ⇒ 就近停下观感更自然。
          const occupied = (gx, gz) => {
            const c = service.carAt(gx, currentY, gz)
              ?? (typeof service.carAtRound === 'function'
                ? service.carAtRound(gx, currentY, gz) : null);
            return !!c && c.id !== selfId;
          };
          let snapX = currentTrackX, snapZ = currentTrackZ;
          if (occupied(snapX, snapZ)) {
            const lt = state.lastTrack;
            if (!occupied(currentX, currentZ)) {
              snapX = currentX; snapZ = currentZ;
            } else if (lt && !occupied(lt[0], lt[2])) {
              snapX = lt[0]; snapZ = lt[2];
            }
          }
          return { state: stopped(snapX, snapZ), liftPlayer: null, detonateTnt };
        }
      }
    }

    // ⑥ 前方玩家
    let liftPlayer = null;
    if (player) {
      const playerResult = resolvePlayerBlocking(world, registry, state, player, frontX, frontZ);
      if (playerResult === 'stop') {
        return { state: stopped(currentTrackX, currentTrackZ), liftPlayer: null, detonateTnt };
      }
      if (typeof playerResult === 'number') liftPlayer = playerResult;
    }

    // ⑦ 前方实心（即使有轨道也不能穿）
    if (hasSolidAt(world, registry, frontX, currentY, frontZ)) {
      return { state: stopped(currentTrackX, currentTrackZ), liftPlayer, detonateTnt };
    }

    // ⑧ 位移（进新格时更新 lastTrack）。
    // ☠️ 旧⑧「声明下一目标格」与旧⑨「同帧预占位」已删（2026-12-04）：
    //   它们防的是「两车并发入同格穿模」，而现在前方有车就停 ⇒ 天然不会并发入格。
    const enteredNewCell = Math.floor(newX) !== currentX || Math.floor(newZ) !== currentZ;
    return {
      state: cloneState({
        ...state,
        position: [newX, state.position[1], newZ],
        lastTrack: enteredNewCell ? [currentX, currentY, currentZ] : state.lastTrack,
        pendingTargetCell: null,
      }),
      liftPlayer,
      detonateTnt,
    };
  }

  // 未跨中心：直接位移
  const enteredNewCell = Math.floor(newX) !== currentX || Math.floor(newZ) !== currentZ;
  return {
    state: cloneState({
      ...state,
      position: [newX, state.position[1], newZ],
      lastTrack: enteredNewCell ? [currentX, currentY, currentZ] : state.lastTrack,
      pendingTargetCell: null,
    }),
    liftPlayer: null,
    detonateTnt,
  };
}

// ---------------------------------------------------------------- definition + 玩法入口（Task 3）

/**
 * 新建一份合法 state。**每次都返回全新对象 + 全新数组**（M6 活跃约束）。
 * 瞬态字段（pendingTargetCell / linked）保留 —— `activate` 经本函数重建，
 * 不保留会让每次重建都清掉目标格声明（同丧尸 `_physAccum` 的理由）。
 */
function createState({ position, orientation, movementState, lastTrack, pendingTargetCell, linked }) {
  const pos = normalizePosition(position);
  if (!pos) return null;
  const orient = Number.isInteger(orientation) && orientation >= 0 && orientation <= 3
    ? orientation : 0;
  const movement = movementState === MOVEMENT.FORWARD || movementState === MOVEMENT.BACKWARD
    ? movementState : MOVEMENT.IDLE;
  const track = Array.isArray(lastTrack) && lastTrack.length === 3 && lastTrack.every(Number.isFinite)
    ? [lastTrack[0], lastTrack[1], lastTrack[2]] : null;
  return {
    position: pos,
    orientation: orient,
    movementState: movement,
    lastTrack: track,
    pendingTargetCell: pendingTargetCell && Number.isFinite(pendingTargetCell.x)
      ? { x: pendingTargetCell.x, y: pendingTargetCell.y, z: pendingTargetCell.z } : null,
    linked: Array.isArray(linked) ? [...linked] : [],
  };
}

/**
 * 每帧推进（由 `EntityManager.update` 驱动）。
 * ⚠️ **只写自己的 state**：2026-12-04 碰撞简化后没有任何跨车写入
 * （前方有车或实心 ⇒ 自己停），故不再需要待生效队列。
 * 抬玩家仍是「意图上报 + 装配层执行」（service.liftPlayer → game.js 消费）。
 */
function update(entity, dt, context) {
  const service = context?.minecarts;
  if (!service || !context?.world) return entity.state;
  const { state, liftPlayer, detonateTnt } = planMinecartStep({
    state: entity.state, dt, world: context.world,
    registry: context.registry ?? context.world.registry,
    service, selfId: entity.id, player: context.player ?? null,
  });
  if (liftPlayer !== null) service.liftPlayer(liftPlayer);
  if (detonateTnt) service.queueTntDetonation(detonateTnt);
  return state;
}

export const minecartDefinition = Object.freeze({
  create: createState,
  update,
  raycastAabb: (state, origin, dir, maxDist) =>
    raycastAabbSlab(state, origin, dir, maxDist, MINECART_AABB),
  /** 持久 snapshot：只含 4 个字段（瞬态的 pendingTargetCell/linked 不入档） */
  serialize(state) {
    const s = createState(state);
    if (!s) return null;
    return {
      position: s.position,
      orientation: s.orientation,
      movementState: s.movementState,
      lastTrack: s.lastTrack,
    };
  },
  deserialize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return createState({
      position: raw.position,
      orientation: raw.orientation,
      movementState: raw.movementState,
      lastTrack: raw.lastTrack,
    });
  },
});

/**
 * 矿车玩法入口（设计文档 §1.2）。
 *
 * **不持有第二份实体集合**（红线 1）：state 权威在 `EntityManager`，本类只持有
 * ① 派生位置索引 `Map<"x,y,z", id>`（可 `syncIndex()` 全量重建）；
 * ② 每帧瞬态（抬玩家意图）。
 */
export class MinecartService {
  /**
   * @param {{entities: import('../entity-manager.js').EntityManager, world: object,
   *          registry: object,
   *          persistence?: {entitiesCache: Map, flushEntities: Function}|null}} deps
   */
  constructor({ entities, world, registry, persistence = null }) {
    this.entities = entities;
    this.world = world;
    this.registry = registry;
    this.persistence = persistence;
    /** 派生位置索引：`"x,y,z"` → id（floor 基，拾取/乘坐/放置占用判定用） */
    this._index = new Map();
    /**
     * 派生 round 基索引：`"round(x),floor(y),round(z)"` → id。
     * ⚠️ **`planMinecartStep` 的前方车查询走 round 基**（`carInFront` 优先调 `carAtRound`），
     * 因为 `frontX = round(position)+dir` 是 round 基 —— 用 floor 基索引查会漏（fix round 2
     * 实测：两车互相穿过）。两份索引都从 EntityManager 派生，`syncIndex()` 一起重建。
     */
    this._roundIndex = new Map();
    /**
     * 帧前快照（`beginFrame()` 捕获）：`Array<{id, state}>`。
     * ⚠️ **这是「顺序无关」的关键**（fix round 2 实测）：`EntityManager.update` 里
     * `entity.state = next` 立即生效，若跨车读取实时 state，先跑的车停下后，后跑的车同帧
     * 看到它已 idle → `isHeadOn` 早退 false → 走「激活静止车」把刚停的车重新推走
     * （[a,b] ❌ / [b,a] ✅ —— 行为依赖遍历顺序）。`planMinecartStep` 的 `frameView()`
     * **优先读 `carsView()`**；若本方法缺失会回落到 `cars()`（实时 state）→ 顺序依赖悄悄复活。
     * 故 **`carsView()` 必须实现，不得省略**。
     */
    this._frameView = [];
    /** 本帧「把玩家脚底抬到 y」的意图（game.js 消费后清空） */
    this.pendingPlayerLift = null;
    /**
     * 本帧「撞到 TNT」的意图队列（2026-12-06）。
     * 同构层只上报、不写世界；`game.js` 消费后调 `explodeTnt()`（去重权威在装配层）。
     * @type {Array<[number, number, number]>}
     */
    this.pendingTntDetonations = [];
  }

  /**
   * 每帧开始：清瞬态 + **捕获帧前快照**。
   * ⚠️ 快照必须在 `entities.update(...)` **之前**捕获（game.js 的帧序保证），
   * 否则 `carsView()` 读到的是半更新状态 → 顺序无关性失效。
   */
  beginFrame() {
    this.pendingPlayerLift = null;
    this.pendingTntDetonations.length = 0;
    // 帧前快照：只存 id + state 引用（state 在本帧内会被替换成新对象，引用本身不被改写）
    this._frameView = [];
    for (const entity of this.entities.entities()) {
      if (entity.type === MINECART_TYPE) this._frameView.push({ id: entity.id, state: entity.state });
    }
  }

  /**
   * 帧前快照视图（`planMinecartStep` 的 `frameView()` 优先消费）。
   * ⚠️ **不得省略本方法** —— 缺失会让 `frameView()` 回落到 `cars()`（实时 state），
   * 顺序依赖悄悄复活（见 `_frameView` 字段注释）。
   * @returns {Array<{id: string, state: object}>}
   */
  carsView() { return this._frameView; }

  /**
   * round 基前方车查询（`planMinecartStep` 的 `carInFront()` 优先消费）。
   * ⚠️ **不得回落到 floor 基的 `carAt`** —— 两者不同源，混用会让偶数间距的相向车互相穿过
   * （fix round 2 实测的第四机制）。
   * ⚠️ `_frameView` 只在 `beginFrame()` 重建，故若 `place()`/`destroy()` 发生在上次
   * `beginFrame()` 之后，`carAtRound` 可能返回 null 而 `_roundIndex` 仍持有该 id ——
   * 规定的帧序（beginFrame → update → syncIndex）下无害，
   * 但调用方不得把 null 当作「这里没车」。
   * @returns {{id: string, state: object}|null}
   */
  carAtRound(x, y, z) {
    const id = this._roundIndex.get(roundKey(x, y, z));   // roundKey 是同文件模块私有函数
    if (!id) return null;
    // ⚠️ **必须从帧前快照 `_frameView` 返回，不得返回实时 state**（controller 实测裁定）：
    // 若返回 `entities.get(id).state`（实时），先跑的车停下后，后跑的车同帧查到它已 idle
    // → isHeadOn 早退 → 走「激活静止车」把刚停的车重新推走（[a,b] ❌ / [b,a] ✅ ——
    // 顺序依赖复活）。返回快照则两车看到彼此「都还在动」→ 各自判出相向 → 都停。
    // 与 `carsView()` 同源（都是 `_frameView`），保证跨车读取口径一致。
    return this._frameView.find((e) => e.id === id) ?? null;
  }

  /** definition.update 调用：登记抬玩家意图（多车同帧取最高值） */
  liftPlayer(y) {
    if (this.pendingPlayerLift === null || y > this.pendingPlayerLift) this.pendingPlayerLift = y;
  }

  /**
   * definition.update 调用：登记「撞到 TNT」意图。
   * ⚠️ **同格去重**：多辆车同帧撞到同一格 TNT 时只排一次
   * （`explodeTnt` 自带去重，但这里少排一次就少一轮无谓的 `computeExplosion`）。
   * @param {[number, number, number]} cell
   */
  queueTntDetonation(cell) {
    const key = cellKey(cell[0], cell[1], cell[2]);
    for (const c of this.pendingTntDetonations) {
      if (cellKey(c[0], c[1], c[2]) === key) return;
    }
    this.pendingTntDetonations.push([cell[0], cell[1], cell[2]]);
  }

  /**
   * **每帧全量重建位置索引**（game.js 在 `entities.update()` 之后调）。
   * 为什么全量而非增量：50 辆车 × 每帧一次可忽略，且不会漏 —— 增量要在 definition
   * 里回调 service，把同构层与玩法入口耦合成环。不同步会让 `carAt` 读到过期格
   * （前方车判定失效 → 车互相穿过）。
   * @returns {number} 索引条目数
   */
  syncIndex() {
    this._index.clear();
    this._roundIndex.clear();
    for (const entity of this.entities.entities()) {
      if (entity.type !== MINECART_TYPE) continue;
      const [x, y, z] = entity.state.position;
      this._index.set(cellKey(x, y, z), entity.id);
      // round 基索引（前方车查询用）—— 与 floor 基索引同时重建，不得只建一份
      this._roundIndex.set(roundKey(x, y, z), entity.id);
    }
    return this._index.size;
  }

  /** 全局矿车数（**含未加载 column 的**）—— 上限判定唯一来源（M7 活跃约束）。 */
  count() {
    const loaded = new Set();
    for (const entity of this.entities.entities()) {
      if (entity.type === MINECART_TYPE) loaded.add(entity.id);
    }
    let unloaded = 0;
    if (this.persistence?.entitiesCache) {
      for (const [id, snapshot] of this.persistence.entitiesCache) {
        if (snapshot?.type === MINECART_TYPE && !loaded.has(id)) unloaded++;
      }
    }
    return loaded.size + unloaded;
  }

  /** 只读枚举（`planMinecartStep` 的声明冲突分支与渲染层共用）。 */
  cars() {
    const out = [];
    for (const entity of this.entities.entities()) {
      if (entity.type === MINECART_TYPE) out.push({ id: entity.id, state: entity.state });
    }
    return out;
  }

  /** 位置索引查询。@returns {{id:string, state:object}|null} */
  carAt(x, y, z) {
    const id = this._index.get(cellKey(x, y, z));
    if (!id) return null;
    const entity = this.entities.get(id);
    return entity ? { id: entity.id, state: entity.state } : null;
  }

  /**
   * 放置矿车。预检顺序：no-column → not-rail → occupied → limit。
   * ⚠️ 任何失败都在 `spawn` 之前返回 —— 失败路径零副作用。
   *
   * ☠️ **2026-12-04 口径变更：车与轨道同格**。轨道现在是贴在支撑方块顶面的
   *   零厚度薄片（`solid:false`），车站的是支撑方块的顶面 ⇒ 车就在**轨道那一格**。
   *   旧口径是「目标格必须是空气 + 下方一格是铁轨」（轨道是整格实心方块），已作废。
   *   ⇒ **不再查 not-air**：目标格本来就有轨道方块（非空气），查空气会恒拒。
   *   矿车是实体不是方块，与轨道方块共格不冲突（同旧口径下车与空气共格）。
   * @param {{cell: [number,number,number], orientation?: number|null}} req
   *        `orientation` 缺省时取**本格**轨道的 meta 朝向
   */
  place({ cell, orientation = null }) {
    const [x, y, z] = cell;
    if (!this.world.hasColumn(Math.floor(x / 16), Math.floor(z / 16))) {
      return { ok: false, reason: 'no-column' };
    }
    if (!isTrackBlock(this.world.getBlockId(x, y, z), this.registry)) {
      return { ok: false, reason: 'no-track' };
    }
    // ☠️ **轨道下方必须有实心支撑**（2026-12-04，实测缺陷）：
    //   轨道改成 `solid:false` 薄片后，悬空轨道不再托住车与玩家
    //   ⇒ 玩家穿过薄片掉到下方地面、而车仍在轨道格 ⇒ 车悬空、乘客够不到
    //   （实测 playerY=16 而 carTopY=18.9）。旧口径轨道 solid:true 自己就是支撑，
    //   所以从未暴露。判据走 `supportSatisfied` 单一权威（与挖支撑自动掉落同源）。
    if (!supportSatisfied(this.world, this.registry, x, y, z,
      this.world.getBlockId(x, y, z), this.world.getBlockMeta(x, y, z))) {
      return { ok: false, reason: 'no-support' };
    }
    if (this._index.has(cellKey(x, y, z))) return { ok: false, reason: 'occupied' };
    if (this.count() >= MINECART.maxMinecarts) return { ok: false, reason: 'limit' };

    // 朝向：缺省取本格轨道 meta 的低 2 位（orient），再按可用轨道方向修正
    let orient = orientation ?? (this.world.getBlockMeta(x, y, z) & 3);
    const aligned = alignToTrack(this.world, this.registry, orient, x, y, z);
    if (aligned !== null) orient = aligned;

    const id = this._nextId();
    const entity = this.entities.spawn({
      id,
      type: MINECART_TYPE,
      state: createState({
        position: [x, y, z], orientation: orient, movementState: MOVEMENT.IDLE,
        lastTrack: [x, y, z],
      }),
      persistent: true,   // 持久实体：白拿 M5 的写盘/卸载/清档生命周期
    });
    if (!entity) return { ok: false, reason: 'occupied' };   // id 撞车（理论不可达）
    this._index.set(cellKey(x, y, z), id);
    this._roundIndex.set(roundKey(x, y, z), id);   // 两份索引必须同时维护（否则前方车查询漏车）
    // 显式状态变化 → 立即 flush（M5 规格 §3 的 flush 时机；不 await，失败只记诊断）
    if (this.persistence?.flushEntities) {
      Promise.resolve(this.persistence.flushEntities()).catch((err) => {
        console.warn('[minecart] flushEntities failed:', err);
      });
    }
    return { ok: true, id };
  }

  /**
   * 拾取：despawn + 清索引。**不加回背包**（创造模式口径）。
   * ⚠️ 2026-12-04：不再 breakLinks —— 连挂列车已随碰撞简化一并删除。
   */
  pickUp(id) {
    const entity = this.entities.get(id);
    if (!entity || entity.type !== MINECART_TYPE) return false;
    return this.destroy(id);
  }

  /**
   * 激活（徒手单击；2026-12-10 起，原 ctrl+左键）。**可走才激活**（`alignToTrack` 返回 null 即无邻轨 → 拒绝）。
   *
   * ⚠️ 2026-12-04：**只激活这一辆**，不再带出连挂列车（用户裁定简化：
   *   「先不考虑碰撞反弹的情况，只做一个场景，就是遇到障碍物后就停止」）。
   *   多节刚性列车属另一个 Epic，本次不做。
   * @param {string} id @param {boolean} backward shift 键 → 后退
   * @returns {boolean}
   */
  activate(id, backward = false) {
    const entity = this.entities.get(id);
    if (!entity || entity.type !== MINECART_TYPE) return false;
    const [x, y, z] = entity.state.position;
    const movement = backward ? MOVEMENT.BACKWARD : MOVEMENT.FORWARD;
    const aligned = alignToTrack(this.world, this.registry, entity.state.orientation,
      Math.floor(x), Math.floor(y), Math.floor(z));
    if (aligned === null) return false;   // 无可用轨道 → 不激活
    const next = createState({
      ...entity.state, orientation: aligned, movementState: movement,
      lastTrack: entity.state.lastTrack ?? [Math.floor(x), Math.floor(y), Math.floor(z)],
    });
    if (!next) return false;
    entity.state = next;
    return true;
  }

  /** 移除矿车（拾取 / 爆炸共用）。@returns {boolean} */
  destroy(id) {
    const entity = this.entities.get(id);
    if (!entity || entity.type !== MINECART_TYPE) return false;
    const key = cellKey(...entity.state.position);
    if (this.entities.despawn(id, 'minecart-destroyed')) {
      if (this._index.get(key) === id) this._index.delete(key);
      const rKey = roundKey(...entity.state.position);
      if (this._roundIndex.get(rKey) === id) this._roundIndex.delete(rKey);
      // ⚠️ 持久实体销毁必须同步删 store 行（否则 count() 泄漏上限槽位 + reload 复活，
      // 见 Persistence.deleteEntity 注释）。不 await —— 与 place() 的 flush 同口径，
      // 失败只记诊断（内存已一致，store 删除失败最坏是 reload 复活一辆，可接受）。
      if (this.persistence?.deleteEntity) {
        Promise.resolve(this.persistence.deleteEntity(id)).catch((err) => {
          console.warn('[minecart] deleteEntity failed:', err);
        });
      }
      return true;
    }
    return false;
  }

  /**
   * 爆炸半径内摧毁（mc-lite 爆炸段语义）。
   * @param {[number,number,number]} center **方块格坐标**（内部 +0.5 换算块中心）
   * @param {number} [radius] @returns {number} 摧毁数
   */
  destroyInRadius(center, radius = MINECART.explosionRadius) {
    const cx = center[0] + 0.5, cy = center[1] + 0.5, cz = center[2] + 0.5;
    const victims = [];
    for (const c of this.cars()) {
      const [px, py, pz] = c.state.position;
      const dx = px + 0.5 - cx;
      const dy = py + MINECART.explosionOffsetY - cy;
      const dz = pz + 0.5 - cz;
      if (Math.hypot(dx, dy, dz) <= radius) victims.push(c.id);
    }
    for (const victimId of victims) this.destroy(victimId);
    return victims.length;
  }

  /**
   * 乘坐候选（mc-lite `updateMinecartRiding` 的绑定判据 + 一条本仓库必需的 fallback）。
   *
   * **两个分支，顺序不得颠倒**：
   * ① **站在车顶**（mc-lite 原口径）：脚下格 `floor(y − 0.1)` 有车且 `|y − 车顶| < 0.3`。
   * ② **嵌在车体内**（脚底格 == 车格）：车开到玩家所在格时命中。
   *
   * ⚠️ **为什么需要 ②**（实测 2026-10-01，车撞静止玩家场景）：车在**前一格**跨轨道中心时
   * 经 `resolvePlayerBlocking` 把玩家抬到 `carY+0.9`，但玩家脚下那格**当时还没车** →
   * 重力把玩家拉回轨面（`carY`）。等车走到玩家格时：`resolvePlayerBlocking` 只检查**前方格**
   * （玩家已不在前方）→ 不再抬；而 ① 查 `floor(carY − 0.1) = carY−1` ≠ 车格 `carY`
   * → **恒不命中** → 永不绑定 → 车从玩家身上开过去（实测 `clippedFrames=60`）。
   * ② 命中后由既有跟随分支下一帧把 y 锁到 `carY+0.9` → 玩家被抬上车。
   *
   * ⚠️ **① 的容差判定失败必须 fall through 到 ②，不得直接 `return null`** ——
   * 玩家脚底在车体中部（如 `carY+0.5`）时 ① 会查到车但容差外，若直接 return 则 ② 永不执行。
   *
   * ⚠️ **② 不需要头顶净空检查**：车能开到玩家格 = `resolvePlayerBlocking` 已在**前一格**
   * 检查过净空（无净空则车停）；且玩家无法自己走进「车格内 + 头顶无净空」——
   * 车格对玩家实心（`physics._collides`）→ 水平移动触发 `_tryStepUp`，其内部有净空检查。
   *
   * @param {[number,number,number]} playerPos 玩家脚底
   * @returns {{id:string, state:object}|null}
   */
  ridingCarFor(playerPos) {
    const [px, py, pz] = playerPos;
    const cellX = Math.floor(px), cellZ = Math.floor(pz);
    // ① mc-lite：`feetY = floor(position.y - 0.1)` + 车顶容差
    const c = this.carAt(cellX, Math.floor(py - 0.1), cellZ);
    if (c) {
      const topY = c.state.position[1] + MINECART.rideHeight;
      if (Math.abs(py - topY) < MINECART.rideBindTolerance) return c;
    }
    // ② 嵌在车体内：脚底格 == 车格（车撞静止玩家；见上方 ⚠️）
    return this.carAt(cellX, Math.floor(py), cellZ);
  }

  /** 确定性 id（红线 2：不用 Math.random）。取已加载 + cache 的最大后缀 +1。 */
  _nextId() {
    let max = 0;
    const scan = (id) => {
      const n = Number.parseInt(String(id).replace(/^minecart-/, ''), 10);
      if (Number.isFinite(n) && n > max) max = n;
    };
    for (const entity of this.entities.entities()) {
      if (entity.type === MINECART_TYPE) scan(entity.id);
    }
    if (this.persistence?.entitiesCache) {
      for (const [id, snapshot] of this.persistence.entitiesCache) {
        if (snapshot?.type === MINECART_TYPE) scan(id);
      }
    }
    return `minecart-${max + 1}`;
  }

  /** 反向释放（Game.dispose）。 */
  dispose() {
    for (const c of this.cars()) this.entities.despawn(c.id, 'dispose');
    this._index.clear();
    this._roundIndex.clear();   // 两份索引同时清（与 place/destroy/syncIndex 同一口径）
  }
}
