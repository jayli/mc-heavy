// src/voxel/power-network.js — 开关引线通电网络：连接掩码 + BFS 网络 + 末端判据（同构纯函数）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §2 / §4
// 垂直爬台阶（2026-12-16 补）：对齐原版 1.21.4 RedStoneWireBlock 的斜向连接与取信号规则
// （从 Mojang 官方映射 server.txt 的 getConnectingSide / RedstoneWireEvaluator 字节码还原）。
//
// Worker 同构层（红线 8）：**无 DOM、无 three、不走 Worker**（`npm run check:arch` 守）。
// 依赖方向 `voxel ← gen ← mesh ← render` ⇒ 本模块**不 import mesher**。
//
// ## 连接掩码（meta 8 位，每水平方向 2 位：0 NONE / 1 SIDE / 2 UP）
//
//   对齐原版 RedstoneSide 三态（`getConnectingSide`）：
//     · UP   = 当前线正上方非导电 + 邻格顶面坚固（`isTopSturdy`）+ 邻格上方是线
//              + 邻格朝向本格的面整面坚固（`isFullSturdy`）—— 爬台阶竖片；
//     · SIDE = 同层水平臂、下坡臂（邻格非导电且其下方是线）、或「顶面坚固但侧面不满」的斜向臂；
//   north=bits0-1, east=bits2-3, south=bits4-5, west=bits6-7（`POWER_WIRE_SHIFT`）。
//   `power_wire` 声明 orientationModes:0 ⇒ 整个 meta 字节都归掩码（低 2 位不保留）。
//
// ## 网络定义（红线 1：唯一权威在这里）
//
//   · 同网（连通分量）= 任一方「能读到」另一方的引线对（对称闭包）：
//       同层水平四邻；斜上/斜下（见 `canRead` 邻域）。
//   · 通电方向（**原版不对称**，`RedstoneWireEvaluator.getIncomingWireSignal`）：
//       引线 R 读引线 S 的三个条件——
//         ① S 与 R 同层水平相邻；
//         ② R 的水平邻格 N 是**导电块**、R 正上方非导电、且 S 在 N 正上方（爬升：导电块可上下传）；
//         ③ R 的水平邻格 N **非导电**、且 S 在 N 正下方（非导电块只能**向上**传，不能向下传）。
//       ⇒ 玻璃（非导电）上的引线只被下层供電，不会被上层反向供电；导电块双向传导；
//         「下层引线正上方压导电块」两侧都断（原版 wiki：conductive block above the lower wire）。
//   · 电源 = 与网络内任一引线格**六邻**的开关（power_switch / power_switch_on）；
//     任一开关为 on ⇒ 它六邻的引线通电，再沿上述有向读边传播（`poweredWires`）。
//   · 末端 = 与网络内任一引线格**六邻**的可驱动方块；`powered` 字段 = 六邻中至少一条通电引线：
//       `firework_block` → 'level'（电平驱动：通电开 / 断电关）
//       `tnt`            → 'edge'（上升沿驱动：断电→通电那一瞬间触发一次）
//   · 其余方块不是末端。

/** 每水平方向的 2 位状态值（对齐原版 RedstoneSide）。 */
export const WIRE_STATE = Object.freeze({ NONE: 0, SIDE: 1, UP: 2 });

/**
 * 引线连接掩码的每方向位偏移（2 位/方向，占 meta 全字节）。
 * **唯一权威**：mesher 的 `powerWireQuads` 与本模块共用（mesher 直接 import）。
 */
export const POWER_WIRE_SHIFT = Object.freeze({
  north: 0,   // −z
  east: 2,    // +x
  south: 4,   // +z
  west: 6,    // −x
});

/** 引线两个方块名（断电 / 通电）。开 / 关是**两个方块名**（mesher 按名查贴图，不看 meta 位）。 */
export const POWER_WIRE_NAMES = Object.freeze({ off: 'power_wire', on: 'power_wire_on' });

/**
 * 贴墙引线两个方块名（断电 / 通电，2026-12-17）。
 *
 * 用户 2026-12-17：「导电线还是不能放置到方块的侧面」+ 选「贴墙竖直贴附（墙面上下左右连 + 接水平线）」。
 * 与水平引线是两个方块族（不共用 meta 布局）：
 *   · meta 低 2 位 = 墙方向下标（同 `WALL_DIRS`：0=+x 1=−x 2=+z 3=−z，同梯子）；
 *   · meta bit2~5 = 墙面四向连接掩码（`WALL_WIRE_SHIFT`：up/down/t+ /t−）。
 */
export const POWER_WIRE_WALL_NAMES = Object.freeze({ off: 'power_wire_wall', on: 'power_wire_wall_on' });

/** 开关两个方块名（关 / 开）。 */
export const POWER_SWITCH_NAMES = Object.freeze({ off: 'power_switch', on: 'power_switch_on' });

/** 四水平方向（与移位一一对应）。 */
export const POWER_WIRE_DIRS = Object.freeze([
  Object.freeze({ key: 'north', dx: 0, dz: -1, shift: POWER_WIRE_SHIFT.north }),
  Object.freeze({ key: 'east', dx: 1, dz: 0, shift: POWER_WIRE_SHIFT.east }),
  Object.freeze({ key: 'south', dx: 0, dz: 1, shift: POWER_WIRE_SHIFT.south }),
  Object.freeze({ key: 'west', dx: -1, dz: 0, shift: POWER_WIRE_SHIFT.west }),
]);

/**
 * 单格变更会影响哪些引线格的掩码（相对偏移，**15 格**）。
 * 推导（水平引线）：引线 w 的掩码依赖 w 的同层邻格 n、w 正上方、以及 n 的上/下方：
 *   e = w（自身）· e = w+d（同层邻）· e = w+up（正上方）
 *   · e = w+d+up（邻格上方）· e = w+d+down（邻格下方）
 * 贴墙引线（2026-12-17）：w 的掩码依赖 w 自身、w±y、w±x、w±z（六邻）⇒ 需要 `[0,1,0]`。
 */
export const POWER_WIRE_SHAPE_OFFSETS = Object.freeze([
  Object.freeze([0, 0, 0]),
  Object.freeze([1, 0, 0]), Object.freeze([-1, 0, 0]),
  Object.freeze([0, 0, 1]), Object.freeze([0, 0, -1]),
  Object.freeze([0, -1, 0]), Object.freeze([0, 1, 0]),
  ...POWER_WIRE_DIRS.flatMap((d) => [
    Object.freeze([-d.dx, -1, -d.dz]),
    Object.freeze([-d.dx, 1, -d.dz]),
  ]),
]);

/** 六邻偏移（含上下）：收集开关与末端用。 */
const SIX_DIRS = Object.freeze([
  [0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
]);

/** 该 id 是否是水平引线（power_wire 或 power_wire_on）。 */
export function isFlatPowerWireBlock(id, registry) {
  if (!registry || !id) return false;
  return id === registry.idOf(POWER_WIRE_NAMES.off) || id === registry.idOf(POWER_WIRE_NAMES.on);
}

/** 该 id 是否是贴墙引线（power_wire_wall 或 power_wire_wall_on）。 */
export function isWallPowerWireBlock(id, registry) {
  if (!registry || !id) return false;
  return id === registry.idOf(POWER_WIRE_WALL_NAMES.off)
    || id === registry.idOf(POWER_WIRE_WALL_NAMES.on);
}

/** 该 id 是否是任意引线（水平或贴墙）。 */
export function isPowerWireBlock(id, registry) {
  return isFlatPowerWireBlock(id, registry) || isWallPowerWireBlock(id, registry);
}

/** 该 id 是否是开关（power_switch 或 power_switch_on）。 */
export function isPowerSwitchBlock(id, registry) {
  if (!registry || !id) return false;
  return id === registry.idOf(POWER_SWITCH_NAMES.off) || id === registry.idOf(POWER_SWITCH_NAMES.on);
}

/** 从 meta 读连接掩码（8 位）。 */
export function connOfMeta(meta) {
  return (meta || 0) & 0xFF;
}

/** 写连接掩码进 meta（8 位全归掩码）。 */
export function metaWithConn(meta, mask) {
  return mask & 0xFF;
}

// ---------- 贴墙引线（2026-12-17）掩码与方向 ----------

/**
 * 贴墙引线的墙面四向连接位（存 meta bit2~5，4 位）。
 * 方向定义（沿墙面平面）：
 *   · up/down = 世界 ±y；
 *   · pos/neg = 墙面切向：墙方向是 ±x（墙在东西侧，平面 YZ）时切向是 ±z（pos=+z）；
 *     墙方向是 ±z（墙在南北侧，平面 XY）时切向是 ±x（pos=+x）。
 */
export const WALL_WIRE_CONN = Object.freeze({
  up: 1 << 0, down: 1 << 1, pos: 1 << 2, neg: 1 << 3,
});

/** 贴墙引线连接掩码在 meta 里的位移（低 2 位留给墙方向）。 */
export const WALL_WIRE_MASK_SHIFT = 2;

/** 贴墙引线 meta → 墙方向下标（`WALL_DIRS`：0=+x 1=−x 2=+z 3=−z）。 */
export function wallWireDirOfMeta(meta) {
  return (meta || 0) & 3;
}

/** 贴墙引线 meta → 4 位连接掩码。 */
export function wallWireMaskOfMeta(meta) {
  return ((meta || 0) >> WALL_WIRE_MASK_SHIFT) & 0xF;
}

/** 写贴墙引线掩码进 meta（保留低 2 位墙方向）。 */
export function metaWithWallConn(meta, mask) {
  return ((meta || 0) & 3) | ((mask & 0xF) << WALL_WIRE_MASK_SHIFT);
}

/** 贴墙引线墙面切向正方向（与 mesher 的 ATTACH_ORIENT.ladder 旋转映射一致）：
 * meta 0=+x 墙 → +z，1=−x → −z，2=+z → +x，3=−z → −x。 */
const WALL_WIRE_POS_DIR = Object.freeze([[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]]);

/**
 * 贴墙引线的 4 位连接掩码：只连**同墙方向**且在墙面平面内相邻（上下/切向两向）的贴墙引线。
 * @returns {number} 0..15（`WALL_WIRE_CONN`）
 */
export function wallWireNeighborMask(world, x, y, z) {
  const reg = world.registry;
  const dir = wallWireDirOfMeta(world.getBlockMeta(x, y, z));
  const [px, , pz] = WALL_WIRE_POS_DIR[dir];
  const same = (nx, ny, nz) => isWallPowerWireBlock(world.getBlockId(nx, ny, nz), reg)
    && wallWireDirOfMeta(world.getBlockMeta(nx, ny, nz)) === dir;
  let mask = 0;
  if (same(x, y + 1, z)) mask |= WALL_WIRE_CONN.up;
  if (same(x, y - 1, z)) mask |= WALL_WIRE_CONN.down;
  if (same(x + px, y, z + pz)) mask |= WALL_WIRE_CONN.pos;
  if (same(x - px, y, z - pz)) mask |= WALL_WIRE_CONN.neg;
  return mask;
}

/**
 * 该格四水平方向的三态连接掩码（**0..255**，每方向 2 位，`WIRE_STATE`）。
 *
 * 逐条对应原版 `RedStoneWireBlock.getConnectingSide(level, pos, dir, canConnectUp)`：
 *   `canConnectUp = !getBlockState(pos.above()).isRedstoneConductor(...)`
 *   ① canConnectUp 且邻格顶面坚固（`isTopSturdy`，对应 `canSurviveOn` / TrapDoor 特例）
 *      且邻格上方是线：
 *        邻格朝向本格的面整面坚固（`isFullSturdy`）→ UP（竖片）；
 *        否则 → SIDE（水平臂）。
 *   ② 否则邻格是线 → SIDE。
 *   ③ 否则邻格非导电且邻格下方是线 → SIDE（下坡臂）。
 *   ④ 其余 → NONE。
 *
 * @returns {number} 0..255
 */
export function wireNeighborMask(world, x, y, z) {
  const reg = world.registry;
  const canUp = !reg.isRedstoneConductor(world.getBlockId(x, y + 1, z));
  let mask = 0;
  for (const d of POWER_WIRE_DIRS) {
    const nx = x + d.dx, nz = z + d.dz;
    const nid = world.getBlockId(nx, y, nz);
    let state = WIRE_STATE.NONE;
    if (canUp && reg.isTopSturdy(nid)
      && isPowerWireBlock(world.getBlockId(nx, y + 1, nz), reg)) {
      state = reg.isFullSturdy(nid) ? WIRE_STATE.UP : WIRE_STATE.SIDE;
    } else if (isPowerWireBlock(nid, reg)
      || (!reg.isRedstoneConductor(nid)
        && isPowerWireBlock(world.getBlockId(nx, y - 1, nz), reg))) {
      state = WIRE_STATE.SIDE;
    }
    mask |= state << d.shift;
  }
  return mask;
}

/**
 * 末端类型判据（按方块**名**；调用方传 `registry.nameOf(id)`）。
 * @returns {'level'|'edge'|null}
 */
export function isDrivenTarget(name) {
  if (name === 'firework_block') return 'level';
  if (name === 'tnt') return 'edge';
  return null;
}

/** 该格所在 column 是否已加载就绪（跨列网络完整性的判据）。 */
function columnReady(world, x, z) {
  const col = world.getColumn ? world.getColumn(Math.floor(x / 16), Math.floor(z / 16)) : null;
  return !!col && col.state === 'ready';
}

/**
 * 从一格引线出发求整个通电网络（BFS，不写世界）。
 *
 * 返回：
 *   · `wires`        — 同网连通分量（对称闭包；用于写回 id 与去重）；
 *   · `poweredWires` — 真正通电的引线格（从开态开关六邻的线出发，沿原版有向读边可达）；
 *   · `powered`      — 等价于 `poweredWires.length > 0`；
 *   · `switches`     — 六邻开关（含 on/off）；
 *   · `targets`      — 六邻末端（kind + `powered` 表示六邻中至少有一条通电引线）；
 *   · `incomplete`   — 访问到了未加载 / 非 ready 的 column ⇒ 结果可能残缺，消费方跳过结算。
 *
 * @param {import('./world-data.js').WorldData} world
 * @param {*} registry
 * @param {number} seedX @param {number} seedY @param {number} seedZ
 * @returns {{wires: Array<[number,number,number]>,
 *            poweredWires: Array<[number,number,number]>,
 *            powered: boolean,
 *            switches: Array<{x:number,y:number,z:number,on:boolean}>,
 *            targets: Array<{x:number,y:number,z:number,kind:'level'|'edge',powered:boolean}>,
 *            incomplete: boolean}}
 */
export function computeNetwork(world, registry, seedX, seedY, seedZ) {
  const empty = { wires: [], poweredWires: [], powered: false, switches: [], targets: [], incomplete: false };
  const seedId = world.getBlockId(seedX, seedY, seedZ);
  if (!isPowerWireBlock(seedId, registry)) return empty;

  let incomplete = false;
  const keyOf = (x, y, z) => `${x},${y},${z}`;
  /** 读方块 id；落在未就绪列 ⇒ 标 incomplete 并返回 0（air，保守走断开方向） */
  const readId = (x, y, z) => {
    if (!columnReady(world, x, z)) { incomplete = true; return 0; }
    return world.getBlockId(x, y, z);
  };
  const isCond = (x, y, z) => registry.isRedstoneConductor(readId(x, y, z));

  // ---- ① 收集同网连通分量（对称闭包）：同层 / 斜上 / 斜下 / 贴墙四邻 / 跨类型六邻 ----
  const wires = [];
  const seen = new Set();
  /** @type {Array<[number,number,number]>} */
  const queue = [[seedX, seedY, seedZ]];
  seen.add(keyOf(seedX, seedY, seedZ));

  const addWire = (nx, ny, nz) => {
    const k = keyOf(nx, ny, nz);
    if (seen.has(k)) return;
    if (!columnReady(world, nx, nz)) { incomplete = true; return; }
    if (!isPowerWireBlock(world.getBlockId(nx, ny, nz), registry)) return;
    seen.add(k);
    queue.push([nx, ny, nz]);
  };

  /** 读该格墙引线方向；非墙引线返回 −1 */
  const wallDirOf = (nx, ny, nz) => (isWallPowerWireBlock(world.getBlockId(nx, ny, nz), registry)
    ? wallWireDirOfMeta(world.getBlockMeta(nx, ny, nz)) : -1);

  while (queue.length > 0) {
    const [x, y, z] = queue.pop();
    wires.push([x, y, z]);
    const isWall = isWallPowerWireBlock(world.getBlockId(x, y, z), registry);
    if (isWall) {
      // 贴墙引线：同墙方向的墙面四向（上下 + 切向）
      const dir = wallWireDirOfMeta(world.getBlockMeta(x, y, z));
      const [px, , pz] = WALL_WIRE_POS_DIR[dir];
      const addSameWall = (nx, ny, nz) => { if (wallDirOf(nx, ny, nz) === dir) addWire(nx, ny, nz); };
      addSameWall(x, y + 1, z);
      addSameWall(x, y - 1, z);
      addSameWall(x + px, y, z + pz);
      addSameWall(x - px, y, z - pz);
      // 跨类型：六邻的水平引线
      for (const [dx, dy, dz] of SIX_DIRS) {
        if (isFlatPowerWireBlock(world.getBlockId(x + dx, y + dy, z + dz), registry)) {
          addWire(x + dx, y + dy, z + dz);
        }
      }
      continue;
    }
    const aboveClear = !isCond(x, y + 1, z);          // 本格（下层）正上方非导电
    for (const d of POWER_WIRE_DIRS) {
      const nx = x + d.dx, nz = z + d.dz;
      addWire(nx, y, nz);                              // 同层
      if (aboveClear) {
        // 斜上：本格正上方非导电 ⇒ 邻格上方（若为线）连通
        addWire(nx, y + 1, nz);
      }
      // 斜下：邻格（本层）非导电 ⇒ 邻格下方（若为线）连通（下层线正上方正是这个邻格）
      if (!isCond(nx, y, nz)) addWire(nx, y - 1, nz);
    }
    // 跨类型：六邻的贴墙引线
    for (const [dx, dy, dz] of SIX_DIRS) {
      if (wallDirOf(x + dx, y + dy, z + dz) >= 0) addWire(x + dx, y + dy, z + dz);
    }
  }

  // ---- ② 每个线格的有向「读」边 + 六邻开关 / 末端 ----
  const wireIndex = new Map();
  for (let i = 0; i < wires.length; i++) wireIndex.set(keyOf(...wires[i]), i);
  /** readers[i] = [j...]：线 i 可把电传给线 j（j 能读到 i） —— 反向邻接表 */
  const readers = wires.map(() => []);
  /** 六邻格缓存（开关 / 末端去重） */
  const sixSeen = new Set();
  const switches = [];
  /** @type {Map<string, {x:number,y:number,z:number,kind:'level'|'edge',powered:boolean,adj:number[]}>} */
  const targetMap = new Map();
  const onId = registry.idOf(POWER_SWITCH_NAMES.on);
  const offId = registry.idOf(POWER_SWITCH_NAMES.off);
  /** 直接接到开态开关的线（电源种子） */
  const sourceWires = new Set();

  for (let i = 0; i < wires.length; i++) {
    const [x, y, z] = wires[i];
    const isWall = isWallPowerWireBlock(world.getBlockId(x, y, z), registry);
    if (isWall) {
      // 贴墙引线：同墙方向四邻 + 六邻水平引线，全部双向
      const dir = wallWireDirOfMeta(world.getBlockMeta(x, y, z));
      const [px, , pz] = WALL_WIRE_POS_DIR[dir];
      const linkBidi = (nx, ny, nz) => {
        const j = wireIndex.get(keyOf(nx, ny, nz));
        if (j === undefined) return;
        const otherIsWall = isWallPowerWireBlock(world.getBlockId(nx, ny, nz), registry);
        if (otherIsWall && wallWireDirOfMeta(world.getBlockMeta(nx, ny, nz)) !== dir) return;
        readers[j].push(i);
        readers[i].push(j);
      };
      linkBidi(x, y + 1, z);
      linkBidi(x, y - 1, z);
      linkBidi(x + px, y, z + pz);
      linkBidi(x - px, y, z - pz);
      for (const [dx, dy, dz] of SIX_DIRS) {
        if (isFlatPowerWireBlock(world.getBlockId(x + dx, y + dy, z + dz), registry)) {
          linkBidi(x + dx, y + dy, z + dz);
        }
      }
    } else {
      // 水平引线：原版有向读边（getIncomingWireSignal）
      const aboveClear = !isCond(x, y + 1, z);
      for (const d of POWER_WIRE_DIRS) {
        const nx = x + d.dx, nz = z + d.dz;
        // ① 同层
        let j = wireIndex.get(keyOf(nx, y, nz));
        if (j !== undefined) readers[j].push(i);
        // ② 斜上：邻格导电 + 本格上方非导电 + 邻格上方是线
        if (aboveClear && isCond(nx, y, nz)) {
          j = wireIndex.get(keyOf(nx, y + 1, nz));
          if (j !== undefined) readers[j].push(i);
        }
        // ③ 斜下：邻格非导电 + 邻格下方是线
        if (!isCond(nx, y, nz)) {
          j = wireIndex.get(keyOf(nx, y - 1, nz));
          if (j !== undefined) readers[j].push(i);
        }
      }
      // 跨类型：六邻贴墙引线已在墙引线那侧 linkBidi 中双向建边，此处不重复建。
    }

    // 六邻：开关 + 末端
    for (const [dx, dy, dz] of SIX_DIRS) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      const k = keyOf(nx, ny, nz);
      if (!columnReady(world, nx, nz)) { incomplete = true; sixSeen.add(k); continue; }
      const id = world.getBlockId(nx, ny, nz);
      if (id === onId || id === offId) {
        // ☠️ 开态开关的电源种子**不受 sixSeen 去重影响**：同一开关可六邻多条互不相邻的线
        //   （例：开关在拐角下方，下方线与西侧线斜对）⇒ 每条邻接线都要直接供电。
        if (id === onId) sourceWires.add(i);
        if (!sixSeen.has(k)) {
          sixSeen.add(k);
          switches.push({ x: nx, y: ny, z: nz, on: id === onId });
        }
        continue;
      }
      const kind = isDrivenTarget(registry.nameOf(id));
      if (kind) {
        if (!targetMap.has(k)) {
          sixSeen.add(k);
          targetMap.set(k, { x: nx, y: ny, z: nz, kind, powered: false, adj: [] });
        }
        targetMap.get(k).adj.push(i);
      }
    }
  }

  // ---- ③ 通电传播：从电源种子沿有向读边 BFS ----
  const powered = new Set();
  const pQueue = [...sourceWires];
  for (const i of sourceWires) powered.add(i);
  while (pQueue.length > 0) {
    const cur = pQueue.pop();
    for (const r of readers[cur]) {
      if (powered.has(r)) continue;
      powered.add(r);
      pQueue.push(r);
    }
  }

  const poweredWires = [];
  for (const i of powered) poweredWires.push(wires[i]);
  for (const t of targetMap.values()) {
    t.powered = t.adj.some((i) => powered.has(i));
    delete t.adj;
  }

  return {
    wires,
    poweredWires,
    powered: poweredWires.length > 0,
    switches,
    targets: [...targetMap.values()],
    incomplete,
  };
}
