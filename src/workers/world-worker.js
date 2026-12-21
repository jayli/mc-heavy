// src/workers/world-worker.js — GEN/MESH/LIGHT 统一 Worker 入口（DR-5 单池多任务）
// module worker 不继承页面 import map：全部相对路径 import（设计文档 §3）。
// 本文件及其 import 链（gen/、mesh/、voxel/）不得 import three。
import { installRpcHandler } from '../core/worker-pool.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn, scanNonEmptySections } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { fillColumn } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { computeRegionLayout } from '../gen/structures/structure-layout.js';
import { applyStructuresToColumn } from '../gen/structures/apply.js';
import { getCityBoundsForSeed } from '../gen/structures/city-layout.js';
import { computeArenaAnchor } from '../gen/structures/arena.js';
import { computeBurningArenaAnchor } from '../gen/structures/burning-arena.js';
import { computeRuinedCitadelAnchor } from '../gen/structures/ruined-citadel.js';
import { computeJungleFortressAnchor } from '../gen/structures/jungle-fortress.js';
import { computeEndCityAnchor } from '../gen/structures/end-city.js';
import { endCitySkirtField, noteEndCityData } from '../gen/structures/end-city-terrain.js';
import { computePalaceAnchor } from '../gen/structures/palace.js';
import { computeXiuxianAnchor } from '../gen/structures/xiuxian.js';
import { notePalaceData } from '../gen/structures/palace-terrain.js';
import {
  noteJungleFortressData, jungleFortressSurfaceYAt, jungleFortressVegIndex,
} from '../gen/structures/jungle-fortress-terrain.js';
import { preloadStructures, loadStructure } from '../gen/structures/structure-json.js';
import { SCATTER_JSON_TYPES } from '../gen/structures/scatter.js';
import { loadGiantTrees } from '../gen/structures/giant-trees.js';
import { loadAzaleaTrees } from '../gen/structures/azalea-trees.js';
// M6 ai 分支：全部逻辑走 `computeAiUpdates`（同构纯函数，红线 8）。
// 它内部 import `zombie-config.js` 的冻结玩法数据，故本文件不再直接 import ZOMBIE。
import { computeAiUpdates } from '../entities/zombies/zombie-system.js';
import { computeSkylightColumn, computeSkylightRegion, computeBlocklightRegion } from '../mesh/lighting.js';
import { buildSectionMesh } from '../mesh/mesher.js';
import { setDebugFlags } from '../core/debug-config.js';

// Worker 内自建 registry（与主线程数据同源，blocks-data.js 纯数据）
const registry = createRegistry();
for (const def of BLOCKS) registry.register(def.name, def);
registry.freeze();

/**
 * 撒布结构 JSON 预热（worker 加载期发起，**不 await** —— 见下）。
 *
 * 为什么需要预热：实测冷 fetch 并行 **3.1ms**（flowerBed 2.9 / uglyHouse 2.8 / tank 2.8 …）。
 * 若由首个 GEN 任务触发，该任务的耗时就含这笔一次性成本 —— `structure-gen` fixture 的
 * 16 column 并行 p95 正好抓到首批的冷启动离群值（实测 18~20ms vs 稳态 0.8~2.6ms），
 * 撞破 §4.2 的 8ms 冻结预算。
 *
 * ⚠️ **不能写成 `await preloadStructures(...)`（top-level await）**：await 期间
 * `installRpcHandler` 还没执行 → `self.onmessage` 未注册 → 早到的 RPC 消息被**丢弃**
 * （HTML 规范：无 listener 时消息丢弃，不排队）。实测首个 `layout` RPC 4s 无响应 → 死锁。
 *
 * 正确做法 = 「发起但不 await」+ 由**首个被调用的 handler（layout）await 同一个 promise**：
 * ① `installRpcHandler` 立即注册 → 消息不丢；② fixture/主线程总是先发 `layout` RPC，
 * 它 await 本 promise → 返回时预热已完成；③ 后续 GEN 的 `preloadStructures` 全部 cache 命中
 * （`loadStructure` 用 `loading` Map 缓存 in-flight promise，structure-json.js:45-66，
 * 不重复 fetch）→ GEN 计时路径不含这笔成本。这是确定性的（不依赖时间差竞态）。
 *
 * 稳态无影响：cache 命中后 `preloadStructures` ≈ 0ms（bench 实测 fps 110~120，无回退）。
 */
const scatterPreloadPromise = preloadStructures(SCATTER_JSON_TYPES);

/**
 * 巨树变体预热（同手法：发起但不 await；layout 与 gen 入口 await 同一个 promise）。
 * 实测不预热时每个 Worker 首个 GEN 要付 fetch+解析，`structure-gen` fixture 的 genP95 从 ~9ms 涨到 ~12ms。
 */
const giantPreloadPromise = loadGiantTrees();

/**
 * 杜鹃树变体预热（同手法：发起但不 await；layout 与 gen 入口 await 同一个 promise）。
 * ⚠️ 不预热的话每个新 Worker 的首个 GEN 要多付一次冷 fetch+解析 —— 与巨树同一条理由
 * （实测使 structure-gen 的 genP95 从 ~9ms 涨到 ~12ms，撞破 10ms 门）。
 */
const azaleaPreloadPromise = loadAzaleaTrees();

// atlasMeta 由主线程启动时 broadcast（'atlas-meta' handler 赋值）
let _atlasMeta = null;

/** SectionGeomData → 可 transfer 的 buffer 形式 */
function packGeom(g) {
  return {
    positions: g.positions.buffer, uvs: g.uvs.buffer,
    packed: g.packed.buffer, indices: g.indices.buffer,
    vertexCount: g.vertexCount, indexCount: g.indexCount,
  };
}

installRpcHandler({
  /**
   * GEN：生成单 column（地形 + 结构 + 光照 + edits 叠加）。
   * layouts：查询域内 region 布局（主线程 StructureIndex 缓存后下发，DR-13）。
   * @param {{cx: number, cz: number, seed: number, edits: Array<{index:number,id:number,meta:number}>, layouts?: Array<Object>}} p
   */
  async gen(p) {
    // 安全网：多 worker 场景下某个 worker 可能从未收到过 layout 任务却先收到 gen
    // （pool 按轮转分发，layout 覆盖不保证逐 worker）。此处 await 同一个预热 promise ——
    // 已 resolve 时是微任务（≈0 成本），未完成时才等剩余 fetch，确保 rasterize 不静默跳过。
    await scatterPreloadPromise.catch(() => {});
    await giantPreloadPromise.catch(() => {});
    await azaleaPreloadPromise.catch(() => {});
    const column = new ChunkColumn(p.cx, p.cz);
    fillColumn(column, p.seed, registry);
    carveCaves(column, p.seed);
    await applyStructuresToColumn(column, p.seed, registry, p.layouts);
    if (p.edits && p.edits.length) column.applyEdits(p.edits);
    computeSkylightColumn(column, registry);
    // blocklight：GEN 时邻柱多半未就绪，只算本 column（截断）；
    // 邻柱就绪后由主线程 recomputeLight 收敛跨柱光。
    const world = new WorldData(registry);
    world.add(column);
    computeBlocklightRegion(world, p.cx, p.cz, registry);
    // ☠️ `nonEmpty` **必须**先存进局部变量：`scanNonEmptySections(...)` 每次调用都新建一个 buffer，
    // 若在 `result` 和 `transfer` 里各调一次 ⇒ 两者不是同一个 buffer ⇒ **不抛错**，
    // 但 `result.nonEmpty` 静默退化成结构化克隆（设计稿 §5.2c 实测）。
    // （`column.blocks.buffer` 等多次取 `.buffer` 返回同一个对象，不新建。）
    const nonEmpty = scanNonEmptySections(column.blocks).buffer;
    return {
      result: {
        cx: p.cx, cz: p.cz,
        blocks: column.blocks.buffer,
        meta: column.meta.buffer,
        light: column.light.buffer,
        // 非空 section 位图（issue #5 修正版）：8 字节，随其余 buffer 一起 transfer。
        // （旧注释写「走结构化克隆（回包无 transfer 参数）」，该前提已被 installRpcHandler 的 transfer 支持消除。）
        // 主线程 `Scheduler._onGenResult` 消费它跳过零几何 section 的 mesh 派发。
        nonEmpty,
      },
      transfer: [column.blocks.buffer, column.meta.buffer, column.light.buffer, nonEmpty],
    };
  },

  /**
   * MESH：单 section 网格化（Worker 精修路径，§4.3）。
   * atlasMeta 由主线程启动时 broadcast。meta：朝向元数据（朝向渲染消费，§4.3）。
   * @param {{cx:number, sy:number, cz:number, data:ArrayBuffer, light:ArrayBuffer, meta?:ArrayBuffer, version:number}} p
   */
  mesh(p) {
    const view = {
      data: new Uint16Array(p.data),
      light: new Uint8Array(p.light),
      meta: p.meta ? new Uint8Array(p.meta) : undefined,
      missing: false,
    };
    const result = buildSectionMesh(view, registry, _atlasMeta || {}, p.cx, p.sy, p.cz);
    const channels = {
      opaque: packGeom(result.opaque),
      cutout: packGeom(result.cutout),
      transparent: packGeom(result.transparent),
    };
    // ☠️ `transfer` 必须是 12 个元素（3 通道 × 4 buffer）。**漏任一个的表现是静默部分失效** ——
    // 主线程拿到的几何**仍然全对**（那 4 个 buffer 只是改走克隆）⇒ 数值判据零判别力，
    // 只能靠 worker 侧取证（设计稿 §6.1）。
    const transfer = [];
    for (const name of ['opaque', 'cutout', 'transparent']) {
      const g = channels[name];
      transfer.push(g.positions, g.uvs, g.packed, g.indices);
    }
    return {
      result: { cx: p.cx, sy: p.sy, cz: p.cz, version: p.version, channels, stats: result.stats },
      transfer,
    };
  },

  /**
   * LIGHT：区域光照重算（skylight 垂直+水平扩散 + blocklight flood fill，§4.6）。
   * 主线程编辑/邻居到达后异步收敛用——区域重算 ~5ms，不在主线程跑（守帧预算）。
   *
   * 回包形状（2026-10-21 改）：**只回中心列的 light** + 本次参与计算的各输入列 version。
   * 为什么不回 3×3 的 9 份 light：写回协议是「中心权威」（邻列的 3×3 结果是截断的、只能参与
   * 计算不能写回，见 scheduler `_onLightResult`），传它们纯属浪费 —— 入队范围扩到 3×3 后
   * 会把 RPC 出参从 32KB 推到 288KB/次。实测 RPC 往返（交替多轮取中位）：9 列 **7.8ms /
   * 0.59MB 入**，25 列 9.8ms / 1.64MB —— 区域变大**并未增加**总载荷。
   * @param {{cx:number, cz:number, columns: Array<{cx:number, cz:number, version:number, blocks:ArrayBuffer}>}} p
   */
  light(p) {
    const world = new WorldData(registry);
    let center = null;
    const inputs = [];
    for (const c of p.columns) {
      const col = new ChunkColumn(c.cx, c.cz);
      col.blocks = new Uint16Array(c.blocks);
      col.version = c.version;
      world.add(col);
      inputs.push({ cx: col.cx, cz: col.cz, version: c.version });
      if (col.cx === p.cx && col.cz === p.cz) center = col;
    }
    computeSkylightRegion(world, p.cx, p.cz, registry);
    computeBlocklightRegion(world, p.cx, p.cz, registry);
    const lightBuf = center ? center.light.buffer : null;
    return {
      result: {
        cx: p.cx, cz: p.cz,
        // 中心列不在送来的列里（调用方漏送）→ light 为 null，主线程按「无结果」处理
        light: lightBuf,
        version: center ? center.version : undefined,
        inputs,
      },
      // `filter(Boolean)` 在 installRpcHandler 里统一做（worker-pool.js），
      // 这里 lightBuf 为 null 时列表里就是 [null]，被过滤成 [] —— 不抛错
      // （实测：null 进 transfer 列表抛的是 TypeError，不是 DataCloneError，§5.2）。
      transfer: [lightBuf],
    };
  },

  /**
   * layout：region 结构布局（确定性，seed 驱动）。
   * 候选扫描较重（城市放置算法），只在 Worker 算一次，主线程缓存后随 GEN 下发（§4.2 DR-13）。
   * @param {{regionX: number, regionZ: number, seed: number}} p
   */
  async layout(p) {
    // await 撒布 JSON 预热：主线程总是先发 layout RPC（StructureIndex.dispatch 先于 GEN），
    // 本 handler 返回时预热已完成 → 后续 gen 的 preloadStructures 全 cache 命中，
    // GEN 计时路径不含冷 fetch 成本（确定性，不依赖时间差竞态；详见文件头预热注释）。
    // 预热失败不阻断 layout（结构 JSON 缺失会让 rasterize 静默跳过，但布局本身仍可用）。
    await scatterPreloadPromise.catch(() => {});
    await giantPreloadPromise.catch(() => {});
    await azaleaPreloadPromise.catch(() => {});
    // 预热城市 bounds 缓存：`buildCityLayout` 实测 10~12ms，绝不能落进首个 GEN 的计时
    // 路径（`structure-gen` fixture 的 genP95 门是 10ms）。`layout` 入口是唯一保证
    // 「先于 GEN、且本 Worker 一定会走到」的位置（与上面两个预载 promise 同处）。
    // 巨型金字塔的候选层读这个缓存判断「占地是否在城市内」。
    getCityBoundsForSeed(p.seed);
    // 预热竞技场锚点：实测中位 56ms / 最差 98ms（要扫几十个候选 footprint 的地形）。
    // 不预热的话它会在每个 region 的 `computeRegionLayout` 里被算 —— 而 `layout`
    // 本身不是 GEN 计时路径，但 `computeRegionLayout` 会被 9 个邻域 region 各调一次，
    // 不缓存的话同一个 seed 会重复扫几十遍（缓存键是 seed，预热一次即全命中）。
    computeArenaAnchor(p.seed);
    // 预热大竞技场锚点（v2.85）：实测首次 ~100ms（要扫城东 ±1600×±900 窗的沙漠粗筛网格
    // + 逐格精检 85×85 占地）。与上面 `computeArenaAnchor` 同一手法同一理由：
    // 不预热的话它会在首个 `computeRegionLayout` 里被算（缓存键是 seed，预热一次即全命中）。
    // ⚠️ 必须留在 layout 入口：`layout` 不是 GEN 计时路径（`structure-gen` 的 genP95 门是 10ms），
    // 而 GEN 侧只读 `layout.burningArena` 字段、不调本函数 ⇒ 100ms 不会落进 GEN 计时。
    computeBurningArenaAnchor(p.seed);
    // 预热废弃堡垒锚点（v2.89）：实测首次 63~141ms（城西 ±2400×±900 窗的粗筛网格
    // + 逐格精检 106×108 占地 + **干燥判据外扩 4 格**，后者是 spec §2.10 的水约束）。
    // 与上面两个锚点同一手法同一理由（缓存键是 seed，预热一次即全命中）。
    // ⚠️ **必须排在 `computeBurningArenaAnchor` 之后**：本函数内部要读大竞技场锚点做避让
    //    （`fixedBlockerAt` 的第 ④ 项），先算它才能命中 memo 而不是重算一遍。
    // ⚠️ 必须留在 layout 入口：`layout` 不是 GEN 计时路径（`structure-gen` 的 genP95 门是 10ms），
    //    而 GEN 侧只读 `layout.ruinedCitadel` 字段、不调本函数 ⇒ 141ms 不会落进 GEN 计时。
    computeRuinedCitadelAnchor(p.seed);
    // 预热丛林要塞锚点（v3.13）：实测本结构自身 ~20ms（网格 8.4 + 粗筛排序 3.5 + 精检 7.9）。
    // ⚠️ **必须排在 `computeRuinedCitadelAnchor` 之后**：本函数内部要读废弃堡垒锚点
    //    做避让（`fixedBlockerAt` 的第 ⑥ 项），先算它才能命中 memo 而不是重算一遍。
    // ⚠️ 必须留在 layout 入口：GEN 侧只读 `layout.jungleFortress` 字段、不调本函数
    //    ⇒ 20ms 不会落进 GEN 计时（genP95 门 10ms）。
    computeJungleFortressAnchor(p.seed);
    // 预热末地城锚点（2026-12-16）：扫描城北沙漠带 + 逐格精检，实测 ~250~400ms（一次）。
    // `layout` 不是 GEN 计时路径；不预热会落进首个 GEN 而撞破 genP95 门。
    const ecAnchor = computeEndCityAnchor(p.seed);
    // 预热末地城边缘台阶裙边场（首次建场实测 5~15ms；不预热会落进首个 GEN 的 10ms 门）。
    if (ecAnchor) {
      const ecData = await loadStructure('endCity');
      if (ecData && ecData.blocks && ecData.blocks.length) {
        noteEndCityData(ecData);
        endCitySkirtField(ecAnchor, p.seed, ecData);
      }
    }
    // 预热宫殿锚点（2026-12-16）：扫描城北第一沙漠带 + 逐格精检，实测 ~370ms（一次）。
    // `layout` 不是 GEN 计时路径；不预热会落进首个 GEN 而撞破 genP95 门。
    const palaceAnchor = computePalaceAnchor(p.seed);
    if (palaceAnchor) {
      const palaceData = await loadStructure('palace');
      if (palaceData && palaceData.blocks && palaceData.blocks.length) notePalaceData(palaceData);
    }
    // 预热修仙山庄锚点（2026-12-21）：城北逐带顺延 + S=4 积分图扫窗，实测 ~0.4~4.6s（一次）。
    // `layout` 不是 GEN 计时路径；不预热会落进首个 GEN 而撞破 genP95 门（10ms）。
    // ⚠️ 山庄占地 183×187 的产物 18MB —— 只在与山庄相交的 region 才 `loadStructure`（惰性预载），
    //    这里不预载产物（由 GEN 侧 needTypes 惰性拉，照 palace/endCity 口径）。
    computeXiuxianAnchor(p.seed);
    // 预热丛林要塞的**接壤阶梯包络场**（v3.18 DR-10）：实测首次 **130~209ms**
    // （nat 预填 205×199 格 ≈121ms + max-plus Dijkstra ≈20ms + 索引构建）。
    // ⚠️⚠️ **不预热就会落进首个 GEN 的计时**（genP95 门 10ms）—— 实测逐 column
    //    首次 130.2ms / 后续 7~10ms，首列直接撞破预算。
    // 与上面四个锚点同一手法同一理由：`layout` 不是 GEN 计时路径，而包络场按锚点
    // WeakMap 缓存（键是 anchor 对象 + seed 校验）⇒ 预热一次即全命中。
    // ⚠️ 必须先 `noteJungleFortressData`：包络场需要产物，而本函数也是 `surfaceYAt`
    //    纯查询路径的产物登记入口（不登记会退回 nat = 第二份权威）。
    const jfAnchor = computeJungleFortressAnchor(p.seed);
    if (jfAnchor) {
      const jfData = await loadStructure('jungleFortress');
      if (jfData && jfData.blocks.length) {
        noteJungleFortressData(jfData);
        jungleFortressSurfaceYAt(jfAnchor.wx, jfAnchor.wz, p.seed, jfAnchor);
        // 让位索引（含裙边填土格）也要预热：它要遍历 205×199 列建索引，
        // 实测残留 ~21ms 一次性成本。预热后首个 GEN 的一次性成本降到 ~7ms。
        jungleFortressVegIndex(jfData, jfAnchor, p.seed);
      }
    }
    return computeRegionLayout(p.regionX, p.regionZ, p.seed);
  },

  /**
   * atlas-meta：主线程启动时 broadcast 一次（WorkerPool.broadcast 走 __rpc 通道，
   * id=0 的回包会被 pool 忽略）。
   * @param {{tiles: Object}} p
   */
  'atlas-meta'(p) {
    _atlasMeta = p;
    return true;
  },

  /**
   * debug-flags：主线程启动时 broadcast 一次（调试开关，§4.9）。
   * mesher 与主线程快速路径同构生效——关闭 worldStats 时热循环跳过计数。
   * @param {{worldStats?: boolean}} p
   */
  'debug-flags'(p) {
    setDebugFlags(p);
    return true;
  },

  /**
   * AI：丧尸追逐意图（M6 规格 §2）。**在既有 message switch 增加分支，不新建 Worker**
   * （红线 3 + M5 规格 §3：Worker 创建入口唯一 = `core/worker-pool.js`）。
   *
   * 输入/输出仅为可 clone 的 number/object（结构化克隆）—— **不读世界、不传局部体素 view**：
   * 本 handler 只算朝玩家的归一化水平速度。重力/AABB 碰撞/step-up 一律由主线程物理用
   * `world.isSolid()` 做（worker 里没有世界数据，也不该有）。
   *
   * 每 0.05 秒一条批量 RPC，承载全部距玩家 ≤60 格的活尸；主线程回包时逐个验 `{id,generation}`
   * （红线 7 版本协议）。距离 >80（感知范围）输出 idle/零速度 —— 60 格是**预算门**（超出的
   * 丧尸根本不进批次），80 格是**感知门**（进了批次但太远则不追）。
   *
   * @param {{playerPosition: number[], dt: number,
   *          zombies: Array<{id: string, generation: number, position: number[], yaw: number, mode: string}>}} p
   * @returns {{updates: Array<{id: string, generation: number, vx: number, vz: number, mode: string}>}}
   */
  ai(p) {
    // 全部逻辑走同构纯函数 `computeAiUpdates`（红线 8）—— worker 与浏览器内单测共用同一份，
    // 避免「测试与真实接线口径不一致」的盲区（CLAUDE.md 活跃约束：fake pool 曾让纯逻辑测试
    // 全绿而真实接线丢回包）。含追逐（感知门内归一化方向 × speed）+ 实体间排斥力叠加。
    return computeAiUpdates(p);
  },
});
