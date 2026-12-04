// src/gen/structures/hedge-maze-data.js — 树篱迷宫的纯数据 + 可玩性 BFS（零 node 依赖）
//
// ⚠️ **不要 import `tools/hedge-maze-fingerprint.mjs`**：它依赖 `node:fs`，
// 浏览器/Worker 里解析会失败 → 整个模块不加载 → Worker 起不来 → 游戏白屏
// （B1 教训，`check:arch` 抓不到这类运行时解析失败）。
// 映射表与指纹留在 `tools/` 侧，运行期需要的纯数据在这里。
//
// 权威：docs/superpowers/specs/2026-12-03-hedge-maze-design.md §3.2 / §3.4 / §3.5 / §6.3
// 来源：MineColonies (ldtteam/minecolonies, GPL-3.0)

/** placement 类型名（`structure-json.js` 的 STRUCTURE_FILES 从这里派生） */
export const HEDGE_MAZE_VARIANTS = Object.freeze(['hedgeMaze']);

/**
 * 占地半宽（内容 bbox **53×11×53** ⇒ HALF_X = HALF_Z = 26）。
 *
 * ☠️ **53 是奇数 ⇒ 本地坐标对称**：以中心为原点时是 **x/z ∈ [−26, 26]**，
 *    `±HALF` 就是精确窗口。这与神秘祭坛（16 偶数 ⇒ `[−7, 8]` 不对称）**刻意不同** ——
 *    照抄祭坛的写法会错；用 ±25 会漏最外一圈 **208 列**（51²=2601 vs 53²=2809）。
 */
export const HEDGE_MAZE_HALF_X = 26;
export const HEDGE_MAZE_HALF_Z = 26;

/** 产物本地坐标的真实闭区间（**唯一权威**，逐格扫描/落位/单测共用） */
export const HEDGE_MAZE_LOCAL_MIN = -26;
export const HEDGE_MAZE_LOCAL_MAX = 26;

/**
 * 地板层在**归一化坐标**里的 y（= 产物 JSON 的 floorRow）。
 *
 * ☠️ **实测 2809 列 `colMinNy` 恒为 1**（源 y=0 层 2809 格满铺：
 *    grass_block 2207 + spruce_log 501 木芯 + dirt 65 + polished_diorite 25
 *    + stone_bricks 8 + cobblestone 3）⇒ baseY 公式退化为 `max(nat) + 1`。
 *
 * ⚠️ **不能用 `floorRowOf()` 读**：它读主线程模块缓存，而产物只在 GEN Worker 里加载过
 *    ⇒ 主线程恒返兜底值 1。本结构恰好也是 1，但**不得依赖这个巧合** ——
 *    故这里是派生冻结值，由产物契约测试与 check:data 对账钉住。
 */
export const HEDGE_MAZE_FLOOR_ROW = 1;

/** 产物总高（归一化 y ∈ [1,11]）。迷宫顶世界高度 = floorY + (HEIGHT − FLOOR_ROW) = floorY + 10。 */
export const HEDGE_MAZE_HEIGHT = 11;

/**
 * 可走判据认的方块（**与 `physics.js` 的 `PLAYER_HEIGHT = 1.8` 同源**）。
 *
 * 玩家脚在 ny=2 时头在 ny=3.8 ⇒ 占 ny=2 与 ny=3 两格（ny=4 不占）。
 * 台阶（半格）/栅栏（细杆）/火把（无碰撞）/水（可涉）都能过；
 * 叶墙 ny=2/3/4 三层 + ny=1 木芯 = **4 格高**，`MAX_STEP = 1.0` 翻不过。
 */
const WALKABLE = Object.freeze(new Set([
  'air', 'native_torch', 'water', 'stone_brick_step', 'acacia_fence',
]));

/**
 * BFS 起点（本地坐标）：源 (11,1) 的**外侧草地**。
 *
 * ☠️ **不能取台阶格**：64 格 `stone_brick_step` 是**八个小水池的 3×3 围边**，
 *    不是迷宫入口。取它作起点会得出「可达 1 格」的**假阴性**（本轮真实踩过）。
 *    真入口是叶墙圈（x/z ∈ [−24,24]）上的开口，每边 4 段 8~9 格宽 + 西边正中 1 格窄门。
 */
const WALK_START = Object.freeze([-15, -25]);

/**
 * 迷宫可玩性 BFS（**唯一权威**：烘焙侧契约与浏览器/Node 单测共用同一份）。
 *
 * 纯函数、零 node 依赖 ⇒ 可放 `src/`，浏览器单测能直接 import。
 *
 * @param {{blocks:Array<{x:number,y:number,z:number,type:string,direction:number}>}} data 已加载产物
 * @returns {{
 *   total:number,                    // 可走格总数
 *   reached:number,                  // 从 WALK_START 可达的格数
 *   unreachable:Array<[number,number]>,  // 可走但不可达的格（本地 x,z）
 *   reachable:Set<string>,           // "x,z" 可达集合（供中心喷泉外圈判据）
 * }}
 */
export function walkMaze(data) {
  const layers = new Map();
  for (const b of data.blocks) {
    const k = `${b.x},${b.z}`;
    let m = layers.get(k);
    if (!m) { m = new Map(); layers.set(k, m); }
    m.set(b.y, b.type);
  }
  // 可走 = ny=2 与 ny=3 都属 WALKABLE（产物未写的格视为 air）
  const walkable = (x, z) => {
    const m = layers.get(`${x},${z}`);
    for (const ny of [2, 3]) {
      const t = m ? m.get(ny) : undefined;
      if (t !== undefined && !WALKABLE.has(t)) return false;
    }
    return true;
  };
  const inBounds = (x, z) =>
    x >= HEDGE_MAZE_LOCAL_MIN && x <= HEDGE_MAZE_LOCAL_MAX &&
    z >= HEDGE_MAZE_LOCAL_MIN && z <= HEDGE_MAZE_LOCAL_MAX;

  const reachable = new Set();
  const [sx, sz] = WALK_START;
  const queue = [[sx, sz]];
  reachable.add(`${sx},${sz}`);
  for (let head = 0; head < queue.length; head++) {
    const [x, z] = queue[head];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (!inBounds(nx, nz)) continue;
      const k = `${nx},${nz}`;
      if (reachable.has(k) || !walkable(nx, nz)) continue;
      reachable.add(k);
      queue.push([nx, nz]);
    }
  }

  let total = 0;
  const unreachable = [];
  for (let z = HEDGE_MAZE_LOCAL_MIN; z <= HEDGE_MAZE_LOCAL_MAX; z++) {
    for (let x = HEDGE_MAZE_LOCAL_MIN; x <= HEDGE_MAZE_LOCAL_MAX; x++) {
      if (!walkable(x, z)) continue;
      total++;
      if (!reachable.has(`${x},${z}`)) unreachable.push([x, z]);
    }
  }
  return { total, reached: reachable.size, unreachable, reachable };
}