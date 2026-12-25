// src/entities/minecarts/minecart-config.js — 矿车冻结玩法数据（设计文档 §2/§3/§5）
// 同构层：**无 DOM、无 three**（`npm run check:arch` 静态门守）。
// 本文件是矿车玩法数值与几何尺寸的**唯一权威** —— system / service / renderer / 测试
// 都从这里派生，不得各自写字面量（红线 1）。数值逐项实测自 mc-lite
// `constants/GameConfig.js` + `actors/minecart/Minecart.js` + `MinecartInstancedRenderer.js`
// （读源，非推断）。

/**
 * ⚠️ **单位换算已核对：不做 ×60**。mc-lite `MinecartMovementSystem.update` 的位移是
 * `direction * MINECART_SPEED * deltaTime` → 已是**格/秒**。与 `ZOMBIE.speed` 那种
 * 「格/帧须 ×60」的情况相反（`Zombie.js` 的 `predictNextPosition` 不乘 dt）。
 * 「照搬前逐项核对是否乘 dt」是 CLAUDE.md 的活跃约束（M8 已沉淀）。
 */
export const MINECART = Object.freeze({
  /** 移动速度 3.0 格/秒（用户 2026-12-06 裁定由 2.0 上调；原值来自 mc-lite `GameConfig.MINECART_SPEED`） */
  speed: 3.0,
  /** 全局上限 30 辆（用户 2026-12-06 裁定由 50 下调；原值来自 mc-lite `MAX_MINECARTS`）。判定来源 = entities store，见 service */
  maxMinecarts: 30,
  /** 连挂列车上限 10 辆（mc-lite `MAX_LINKED_MINECARTS`） */
  maxLinked: 10,
  /**
   * 玩法碰撞盒 1.0×0.9×1.0（mc-lite `MINECART_CONFIG.BOUNDING_BOX`）。
   * ⚠️ 与视觉尺寸解耦：原版视觉车体为 1.25×0.625×1.0，物理仍按占据整格判碰撞
   * （`player/physics.js` 矿车格 `_minecartHit` 口径不动），AABB 只用于实体射线命中。
   */
  width: 1.0,
  height: 0.9,
  /**
   * 车顶高度 = 玩家乘坐时脚底 y（相对车格底面）。
   * 2026-12-25 原版造型对齐：视觉墙顶 = 11/16 = 0.6875，玩家脚底取墙顶上方 1px = 12/16 = 0.75
   * （不悬空、又不深埋进车壁）。与整格 step-up 落点 `carY+1` 差 0.25 < `rideBindTolerance`(0.3)，
   * 「走进车自动 step-up 绑定」与「车撞人抬升绑定」两条既有路径均不受影响。
   */
  rideHeight: 12 / 16,
  /**
   * 玩家 AABB 半宽 0.3（= `player/physics.js` 的 `PLAYER_WIDTH / 2` = 0.6/2，该常量模块私有）。
   * 同构层（src/entities/**）不得 import `player/`，故在此登记为矿车侧消费的唯一权威
   * （红线 1：消费方不得写字面量）。`player/physics.js` 改 PLAYER_WIDTH 时须同步本值。
   */
  playerHalfWidth: 0.3,
  /** 下车后禁止自动重绑的冷却秒数（mc-lite `minecartRemountCooldown = 0.25`） */
  remountCooldown: 0.25,
  /** 水平偏离超过此值自动下车（mc-lite `deviationX > 0.6`） */
  dismountDeviation: 0.6,
  /** 绑定判据：|playerY − 车顶| < 此值（mc-lite `isOnMinecart` 的 0.3） */
  rideBindTolerance: 0.3,
  /**
   * 交互射程 15 格（mc-lite `PlayerInteraction.interact` 的 `hits[0].distance < 15`）。
   * ⚠️ 与体素 DDA 的 `REACH = 40` **不是一个口径** —— 实体交互更近，超出 15 格点不到车。
   * 拾取与激活共用本常量，不得各写字面量（红线 1）。
   */
  interactRange: 15,
  /** 原版矿车贴图（64×32 UV 图集；仓库相对路径，经 `resourceUrl()` 解析） */
  texturePath: 'assets/minecart/minecart.png',
  textureWidth: 64,
  textureHeight: 32,
  /**
   * 原版渲染器模型基座抬升（`AbstractMinecartEntityRenderer`：`translate(0, 0.375, 0)`
   * 后 `scale(-1, -1, 1)`，模型 1px = 1/16 格、y 向下）。
   */
  modelOriginY: 0.375,
  /**
   * 原版矿车模型 5 个方盒（`MinecartEntityModel.getTexturedModelData()` 逐行照搬：
   * 1 底板 + 4 壁，每壁厚 2px = 0.125 格，**无独立车轮** —— 原版 `minecart.png` 本身
   * 也不含车轮像素）。`box = [x, y, z, sizeX, sizeY, sizeZ]`（模型像素），
   * `origin` / `rotation` = `ModelTransform` 的 (x,y,z) 与 (pitch,yaw,roll) 弧度。
   * 局部 X 为车长方向（1.25 格），与 `directionOf` 配合 `rotationAngleOf` 后长轴恒平行行进方向。
   */
  modelParts: Object.freeze([
    Object.freeze({ name: 'bottom', uv: Object.freeze([0, 10]), box: Object.freeze([-10, -8, -1, 20, 16, 2]), origin: Object.freeze([0, 4, 0]), rotation: Object.freeze([Math.PI / 2, 0, 0]) }),
    Object.freeze({ name: 'front', uv: Object.freeze([0, 0]), box: Object.freeze([-8, -9, -1, 16, 8, 2]), origin: Object.freeze([-9, 4, 0]), rotation: Object.freeze([0, Math.PI * 3 / 2, 0]) }),
    Object.freeze({ name: 'back', uv: Object.freeze([0, 0]), box: Object.freeze([-8, -9, -1, 16, 8, 2]), origin: Object.freeze([9, 4, 0]), rotation: Object.freeze([0, Math.PI / 2, 0]) }),
    Object.freeze({ name: 'left', uv: Object.freeze([0, 0]), box: Object.freeze([-8, -9, -1, 16, 8, 2]), origin: Object.freeze([0, 4, -7]), rotation: Object.freeze([0, Math.PI, 0]) }),
    Object.freeze({ name: 'right', uv: Object.freeze([0, 0]), box: Object.freeze([-8, -9, -1, 16, 8, 2]), origin: Object.freeze([0, 4, 7]), rotation: Object.freeze([0, 0, 0]) }),
  ]),
  /**
   * 爆炸摧毁的度量偏移与半径（mc-lite `PlayerInteraction.js` 的爆炸段）：
   * 爆炸中心 = 方块格 + 0.5（块中心），车中心 = 车 position + (0.5, 0.3, 0.5)，半径 4。
   */
  explosionOffsetY: 0.3,
  explosionRadius: 4,
});

/**
 * 铁轨方块类型（mc-lite `GameConfig.TRACK_BLOCK_TYPES`）。
 * **单一权威**：移动系统的 `hasTrackAt` 与放置预检都读它，不得各写字面量（红线 1）。
 */
export const TRACK_BLOCK_TYPES = Object.freeze(['sand_train_track', 'sand_train_track_corner']);

/** 背包物品名（mc-lite 同名；已在 `buildItemNames()` 集合内，走平面图标路径） */
export const MINECART_ITEM = 'mine_cart';

/** EntityManager 的实体 type 名（snapshot / raycast predicate / 渲染过滤都用它） */
export const MINECART_TYPE = 'minecart';

/**
 * 移动状态枚举。⚠️ 用小写串（mc-lite 用 `'MOVING_FORWARD'` 大写，本仓库对齐 M6 的
 * `'idle'`/`'chasing'` 风格）—— 值会进 snapshot，改口径须同时考虑旧存档。
 */
export const MOVEMENT = Object.freeze({
  IDLE: 'idle',
  FORWARD: 'forward',
  BACKWARD: 'backward',
});

/**
 * 矿车 AABB（相对 state.position 的局部偏移）。
 * ⚠️ **position 是占据格坐标（块底角原点），不是块中心** —— 故盒是 [0, width]
 * 而不是 [±width/2]（后者是「脚底中心」语义的盒，如 PROBE_AABB —— 两种 position
 * 语义不得混用）。mc-lite `Minecart.js:70-80` 的 `getBoundingBox()` 在同样的格角
 * position 上给出 `min = pos + (1-width)/2 = pos`、`max = pos + 1`（width=1）→
 * 盒 `[pos, pos+1]`，与本常量逐位等价（渲染层另有 +0.5 的块中心换算，不影响命中盒）。
 */
export const MINECART_AABB = Object.freeze({
  min: Object.freeze([0, 0, 0]),
  max: Object.freeze([MINECART.width, MINECART.height, MINECART.width]),
});

/**
 * 朝向 → 水平方向向量（mc-lite `DIRECTION_VECTORS`：0=EAST, 1=SOUTH, 2=WEST, 3=NORTH）。
 * 与 `src/player/orientation.js` 的 `BlockOrientation` 同枚举（铁轨 meta 朝向直接可用）。
 */
const DIRECTION_VECTORS = Object.freeze([
  Object.freeze({ x: 1, z: 0 }),    // EAST
  Object.freeze({ x: 0, z: 1 }),    // SOUTH
  Object.freeze({ x: -1, z: 0 }),   // WEST
  Object.freeze({ x: 0, z: -1 }),   // NORTH
]);

/**
 * 取运动方向（后退时反向）。mc-lite `getDirectionVector` 同语义：只判 BACKWARD，
 * 其余（含 IDLE）返回基础方向 —— IDLE 的车根本走不到位移分支。
 * 越界朝向回落 EAST（mc-lite `|| DIRECTION_VECTORS[0]`）。
 * @param {number} orientation 0-3
 * @param {string} movementState MOVEMENT.*
 * @returns {{x: number, z: number}}
 */
export function directionOf(orientation, movementState) {
  const base = DIRECTION_VECTORS[orientation] ?? DIRECTION_VECTORS[0];
  if (movementState === MOVEMENT.BACKWARD) return { x: -base.x, z: -base.z };
  return { x: base.x, z: base.z };
}

/**
 * 左向（mc-lite `getLeftDirection` 的公式：`(x,z) → (-z, x)`）。
 * ⚠️ mc-lite 的注释写「顺时针旋转90度」但公式给出的是另一侧 —— **照公式搬，不照注释搬**
 * （「对齐上游须实测其运行时行为，不能读定义推断」，CLAUDE.md 活跃约束）。
 * @param {number} orientation 0-3 @returns {{x: number, z: number}}
 */
export function leftOf(orientation) {
  const f = DIRECTION_VECTORS[orientation] ?? DIRECTION_VECTORS[0];
  return { x: -f.z, z: f.x };
}

/** 右向（mc-lite `getRightDirection` 的公式：`(x,z) → (z, -x)`）。 */
export function rightOf(orientation) {
  const f = DIRECTION_VECTORS[orientation] ?? DIRECTION_VECTORS[0];
  return { x: f.z, z: -f.x };
}

/**
 * 朝向 → Y 轴旋转弧度（mc-lite `OrientationUtils.getRotationAngle`：`orientation * π/2`）。
 * **渲染层与逻辑层共用本函数** —— 各写一份会漂移出「车朝东走但模型朝南」（红线 1）。
 * @param {number} orientation 0-3 @returns {number}
 */
export function rotationAngleOf(orientation) {
  return (orientation || 0) * (Math.PI / 2);
}

/** registry → 铁轨 id 集合的缓存（移动热路径每帧多次查询，不得每次 map 一遍） */
const _trackIdCache = new WeakMap();

/**
 * 方块 id 是否铁轨。
 * @param {number} id
 * @param {ReturnType<import('../../voxel/block-registry.js').createRegistry>} registry
 * @returns {boolean}
 */
export function isTrackBlock(id, registry) {
  if (!registry) return false;
  let set = _trackIdCache.get(registry);
  if (!set) {
    set = new Set();
    for (const name of TRACK_BLOCK_TYPES) {
      const trackId = registry.idOf(name);
      if (trackId !== undefined) set.add(trackId);
    }
    _trackIdCache.set(registry, set);
  }
  return set.has(id);
}

/**
 * 指定格是否轨道。⚠️ **轨道薄片与车同格**（`trackY = carY`，2026-12-04 改）：
 * 轨道现在是贴在支撑方块顶面的零厚度薄片（`solid:false`），车站的是支撑方块顶面
 * ⇒ 车与薄片共处同一格。旧口径「铁轨在车下方一格」（`carY - 1`）已作废。
 * 本函数只判「这一格是不是轨道」，y 的选取仍是调用方责任。
 * `registry` 缺省时从 `world.registry` 取（`WorldData` 构造期持有）。
 */
export function hasTrackAt(world, registry, x, y, z) {
  if (!world) return false;
  return isTrackBlock(world.getBlockId(x, y, z), registry ?? world.registry);
}

/**
 * 指定格是否实心（`registry.solidTable`，对应 mc-lite `getBlockProperties().isSolid`）。
 * 与 `WorldData.isSolid`（`world-data.js:90`）同判据，唯 registry 可覆盖（同构层调用可显式传
 * registry）—— 未来实心语义变更须两处同改。
 */
export function hasSolidAt(world, registry, x, y, z) {
  if (!world) return false;
  const id = world.getBlockId(x, y, z);
  if (id === 0) return false;
  const reg = registry ?? world.registry;
  return reg ? reg.solidTable[id] === 1 : false;
}
