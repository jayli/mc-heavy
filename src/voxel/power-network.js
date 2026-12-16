// src/voxel/power-network.js — 开关引线通电网络：连接掩码 + BFS 网络 + 末端判据（同构纯函数）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §2 / §4
//
// Worker 同构层（红线 8）：**无 DOM、无 three、不走 Worker**（`npm run check:arch` 守）。
// 依赖方向 `voxel ← gen ← mesh ← render` ⇒ 本模块**不 import mesher**。
// `POWER_WIRE_CONN` 的位值必须与 mesher 的 `FENCE_CONN` 逐位相同（meta bit2~5：
// north=−z / east=+x / south=+z / west=−x）；由 `test-power-wire-shape.js` 的断言钉住。
//
// ## 网络定义（红线 1：唯一权威在这里）
//
//   · 引线连通 = **同一 y 层水平四邻**的另一格引线（power_wire / power_wire_on 都算）。
//     不跨 y、不连向下方的实心块 —— 引线不是栅栏，不连墙。
//   · 电源 = 与网络内任一引线格**六邻**的开关（power_switch / power_switch_on）；
//     任一开关为 on ⇒ 整个网络 powered（无衰减、无逻辑门 —— 本仓不做原版完整红石）。
//   · 末端 = 与网络内任一引线格**六邻**的可驱动方块：
//       `firework_block` → 'level'（电平驱动：通电开 / 断电关）
//       `tnt`            → 'edge'（上升沿驱动：断电→通电那一瞬间触发一次）
//   · 其余方块不是末端。

/** 引线连接位（meta bit2~5）。**与 mesher 的 FENCE_CONN 逐位相同**（Task 2 断言钉住）。 */
export const POWER_WIRE_CONN = Object.freeze({
  north: 1 << 2,   // −z
  east: 1 << 3,    // +x
  south: 1 << 4,   // +z
  west: 1 << 5,    // −x
});

/** 引线两个方块名（断电 / 通电）。开 / 关是**两个方块名**（mesher 按名查贴图，不看 meta 位）。 */
export const POWER_WIRE_NAMES = Object.freeze({ off: 'power_wire', on: 'power_wire_on' });

/** 开关两个方块名（关 / 开）。 */
export const POWER_SWITCH_NAMES = Object.freeze({ off: 'power_switch', on: 'power_switch_on' });

/** 四水平方向（与 `POWER_WIRE_CONN` 的位值一一对应）。 */
const HORIZ = Object.freeze([
  Object.freeze({ key: 'north', dx: 0, dz: -1, bit: POWER_WIRE_CONN.north }),
  Object.freeze({ key: 'east', dx: 1, dz: 0, bit: POWER_WIRE_CONN.east }),
  Object.freeze({ key: 'south', dx: 0, dz: 1, bit: POWER_WIRE_CONN.south }),
  Object.freeze({ key: 'west', dx: -1, dz: 0, bit: POWER_WIRE_CONN.west }),
]);

/** 六邻偏移（含上下）：收集开关与末端用。 */
const SIX_DIRS = Object.freeze([
  [0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
]);

/** 该 id 是否是引线（power_wire 或 power_wire_on）。 */
export function isPowerWireBlock(id, registry) {
  if (!registry || !id) return false;
  return id === registry.idOf(POWER_WIRE_NAMES.off) || id === registry.idOf(POWER_WIRE_NAMES.on);
}

/** 该 id 是否是开关（power_switch 或 power_switch_on）。 */
export function isPowerSwitchBlock(id, registry) {
  if (!registry || !id) return false;
  return id === registry.idOf(POWER_SWITCH_NAMES.off) || id === registry.idOf(POWER_SWITCH_NAMES.on);
}

/** 从 meta 读连接掩码（bit2~5）。 */
export function connOfMeta(meta) {
  return ((meta || 0) >> 2) & 0xF;
}

/** 写连接掩码进 meta，**保留低 2 位**（既有 orient 语义；同栅栏的 metaWithShape 防御）。 */
export function metaWithConn(meta, mask) {
  return ((meta || 0) & 3) | ((mask & 0xF) << 2);
}

/**
 * 该格四水平邻中是引线的方向掩码（**nibble 0..15**，与 `connOfMeta` / `metaWithConn` 同一口径，
 * 即 `CONN_QUADS.power_wire` 的数组下标）。
 * @returns {number} 0..15
 */
export function wireNeighborMask(world, x, y, z) {
  const registry = world.registry;
  let mask = 0;
  for (const d of HORIZ) {
    const id = world.getBlockId(x + d.dx, y, z + d.dz);
    if (isPowerWireBlock(id, registry)) mask |= (d.bit >> 2);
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

/**
 * 从一格引线出发求整个通电网络（BFS，不写世界）。
 *
 * @param {import('./world-data.js').WorldData} world
 * @param {*} registry
 * @param {number} seedX @param {number} seedY @param {number} seedZ
 * @returns {{wires: Array<[number,number,number]>,
 *            powered: boolean,
 *            switches: Array<{x:number,y:number,z:number,on:boolean}>,
 *            targets: Array<{x:number,y:number,z:number,kind:'level'|'edge'}>,
 *            incomplete: boolean}}
 */
/** 该格所在 column 是否已加载就绪（跨列网络完整性的判据）。 */
function columnReady(world, x, z) {
  const col = world.getColumn ? world.getColumn(Math.floor(x / 16), Math.floor(z / 16)) : null;
  return !!col && col.state === 'ready';
}

/**
 * 从一格引线出发求整个通电网络（BFS，不写世界）。
 *
 * `incomplete`：网络触及了未加载的 column（水平邻或六邻落在 missing/非 ready 列）
 * ⇒ 这个结果可能是残缺的（开关/TNT 可能在未加载列里）。消费方（PowerSystem）
 * 必须**跳过结算**并等邻列加载后重算 —— 否则先加载的那半网会被当成「未通电」，
 * 邻列加载时再出现一次假的「上升沿」把读档的 TNT 炸掉（2026-12-16 自审发现）。
 *
 * @param {import('./world-data.js').WorldData} world
 * @param {*} registry
 * @param {number} seedX @param {number} seedY @param {number} seedZ
 * @returns {{wires: Array<[number,number,number]>,
 *            powered: boolean,
 *            switches: Array<{x:number,y:number,z:number,on:boolean}>,
 *            targets: Array<{x:number,y:number,z:number,kind:'level'|'edge'}>,
 *            incomplete: boolean}}
 */
export function computeNetwork(world, registry, seedX, seedY, seedZ) {
  const empty = { wires: [], powered: false, switches: [], targets: [], incomplete: false };
  const seedId = world.getBlockId(seedX, seedY, seedZ);
  if (!isPowerWireBlock(seedId, registry)) return empty;

  const wires = [];
  const seen = new Set();
  /** 六邻出现过的格（去重：同一格可被多条引线相邻） */
  const seenSix = new Set();
  const switches = [];
  const targets = [];
  let incomplete = false;
  const onId = registry.idOf(POWER_SWITCH_NAMES.on);
  const offId = registry.idOf(POWER_SWITCH_NAMES.off);

  const keyOf = (x, y, z) => `${x},${y},${z}`;
  /** @type {Array<[number,number,number]>} */
  const queue = [[seedX, seedY, seedZ]];
  seen.add(keyOf(seedX, seedY, seedZ));

  while (queue.length > 0) {
    const [x, y, z] = queue.pop();
    wires.push([x, y, z]);

    // 六邻：开关 + 末端（去重）
    for (const [dx, dy, dz] of SIX_DIRS) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      const k = keyOf(nx, ny, nz);
      if (seenSix.has(k)) continue;
      if (!columnReady(world, nx, nz)) { incomplete = true; seenSix.add(k); continue; }
      const id = world.getBlockId(nx, ny, nz);
      if (id === onId || id === offId) {
        seenSix.add(k);
        switches.push({ x: nx, y: ny, z: nz, on: id === onId });
        continue;
      }
      const kind = isDrivenTarget(registry.nameOf(id));
      if (kind) {
        seenSix.add(k);
        targets.push({ x: nx, y: ny, z: nz, kind });
      }
    }

    // 水平四邻引线：继续 BFS（不跨 y）
    for (const d of HORIZ) {
      const nx = x + d.dx, nz = z + d.dz;
      const k = keyOf(nx, y, nz);
      if (seen.has(k)) continue;
      if (!columnReady(world, nx, nz)) { incomplete = true; continue; }
      if (!isPowerWireBlock(world.getBlockId(nx, y, nz), registry)) continue;
      seen.add(k);
      queue.push([nx, y, nz]);
    }
  }

  return { wires, powered: switches.some((s) => s.on), switches, targets, incomplete };
}
