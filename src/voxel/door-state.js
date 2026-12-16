// src/voxel/door-state.js — 门 / 活板门的开合状态位与切换（同构纯函数）
//
// 同构层：**无 DOM、无 three**（`npm run check:arch` 守）。
//
// ## 状态位为什么统一取 meta bit2（值 4）
//
// 两类门（7 种平开门 `geometry:'door'` + 6 种活板门 `geometry:'trapdoor'`）的低 2 位
// 都是朝向（orient 0..3）。活板门在宫殿烘焙里已经用 **bit2 = open、bit3 = half=top**
// （`tools/palace-fingerprint.mjs` 的 `trapdoorTargetOf`），mesher 也按 `rawMeta & 4`
// 选 `trapdoor_open` —— 本模块沿用同一编码，平开门此前空闲的 bit2 一并拿来存 open
// ⇒ **两类门一个读写规则**，不造第二套状态位。
//
// ⚠️ 活板门的 bit3 是 `half=top`：读写 open **必须保留其余位**（`setDoorOpen` 只动 bit2）。
//
// ## 门为什么是整格单方块（没有上下半）
//
// 本仓无方块状态机：结构里 2 格高的平开门是两格**独立的门方块**（上下同 id 同朝向）。
// `doorTogglePlan` 把竖直相连的同型门一起纳入切换列表 —— 只切一半会出现「上下两截一开
// 一关」，而原版一扇门就是整体开合。

/** open 状态位（bit2，值 4）。 */
export const DOOR_OPEN_BIT = 2;
/** open 状态掩码。 */
export const DOOR_OPEN_MASK = 1 << DOOR_OPEN_BIT;

/**
 * 该几何名是否属于「门族」（平开门 / 活板门）。
 * 判据 = 几何名，不是名字白名单（新增门方块只要按既有口径声明 geometry 就自动纳入，
 * 与 `isFireworkBlock` / `registry.isFullCube` 同一「派生而非声明」手法）。
 * @param {string} geometry
 * @returns {boolean}
 */
export function isDoorGeometry(geometry) {
  return geometry === 'door' || geometry === 'trapdoor';
}

/**
 * 该方块 id 是否是门（平开门或活板门）。
 * 唯一权威是 registry 的 geometry 表（红线 1）。
 * @param {number} id
 * @param {ReturnType<import('./block-registry.js').createRegistry>} registry
 * @returns {boolean}
 */
export function isDoorBlock(id, registry) {
  if (!registry || !id) return false;
  return isDoorGeometry(registry.geometryNameOf(id));
}

/**
 * 读 meta 的开合态。
 * @param {number} meta 方块 meta（`world.getBlockMeta`）
 * @returns {boolean}
 */
export function isDoorOpen(meta) {
  return ((meta || 0) & DOOR_OPEN_MASK) !== 0;
}

/**
 * 写 meta 的开合态，**保留其余全部位**（低 2 位朝向、活板门 bit3 half=top）。
 * @param {number} meta @param {boolean} open @returns {number}
 */
export function setDoorOpen(meta, open) {
  const m = meta || 0;
  return open ? (m | DOOR_OPEN_MASK) : (m & ~DOOR_OPEN_MASK);
}

/**
 * 竖直相连的同型平开门格（只在 `geometry === 'door'` 时向上 / 向下继续找）。
 * 判据 = 同 id + 低 2 位朝向相同（上下两截必须是一扇门）。
 * @returns {Array<{x:number,y:number,z:number,id:number}>}
 */
function collectDoorCells(world, registry, x, y, z, id, orient) {
  const cells = [{ x, y, z, id }];
  if (registry.geometryNameOf(id) !== 'door') return cells;
  for (const dy of [1, -1]) {
    for (let yy = y + dy; ; yy += dy) {
      if (world.getBlockId(x, yy, z) !== id) break;
      if ((world.getBlockMeta(x, yy, z) & 3) !== orient) break;
      cells.push({ x, y: yy, z, id });
      // 防御：世界竖直边界内不可能无限增长（getBlockId 越界返回 0/bedrock，循环必然 break）
    }
  }
  return cells;
}

/**
 * 计算「切换这一格门」要写哪些格（纯查询，不写世界）。
 *
 * - 目标格不是门 ⇒ `null`（零写入）。
 * - 新状态 = 目标格当前 open 的反相。
 * - 平开门：连同竖直相连的同型同朝向格一起设成同一个新状态；
 *   活板门：只切自己。
 *
 * @returns {{next: boolean, cells: Array<{x:number,y:number,z:number,id:number,meta:number}>}|null}
 */
export function doorTogglePlan(world, registry, x, y, z) {
  const id = world.getBlockId(x, y, z);
  if (!isDoorBlock(id, registry)) return null;
  const meta = world.getBlockMeta(x, y, z);
  const next = !isDoorOpen(meta);
  const cells = collectDoorCells(world, registry, x, y, z, id, meta & 3);
  return {
    next,
    cells: cells.map((c) => ({
      ...c,
      meta: setDoorOpen(world.getBlockMeta(c.x, c.y, c.z), next),
    })),
  };
}

/**
 * 切换一格门（徒手单击调）。**唯一写世界路径是调用方注入的 `editor.setBlock`**（红线 1）。
 *
 * ⚠️ `editor` 以鸭子类型注入（`WorldEditor` 接口），本模块不 import core（分层依赖单向）。
 *
 * @param {{getBlockId:Function, getBlockMeta:Function}} world
 * @param {*} registry
 * @param {{setBlock:Function}} editor
 * @param {number} x @param {number} y @param {number} z
 * @returns {boolean|null} 新开合态；该格不是门 ⇒ null（零写入）
 */
export function toggleDoor(world, registry, editor, x, y, z) {
  const plan = doorTogglePlan(world, registry, x, y, z);
  if (!plan) return null;
  for (const c of plan.cells) {
    editor.setBlock({ x: c.x, y: c.y, z: c.z, id: c.id, meta: c.meta });
  }
  return plan.next;
}
