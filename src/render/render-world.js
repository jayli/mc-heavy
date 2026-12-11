// src/render/render-world.js — 发布层：3×BatchedMesh 通道级合批（§4.4.2 默认实现，DR-11）
// 每个 section = 1 geometry slot + 1 instance（1:1）；instance 矩阵 = section 世界偏移平移。
import * as THREE from 'three';
import { createVoxelMaterials } from './materials.js';
import { WORLD_MIN_Y, SECTION_SIZE, SECTIONS_PER_COLUMN } from '../voxel/constants.js';
import { DEBUG_FLAGS } from '../core/debug-config.js';

const CHANNELS = ['opaque', 'cutout', 'transparent'];
// 视距 8 容量口径（§4.4.2 v1.6；M3-1 按实测峰值重标定）：
// instance 元数据便宜按全 slot 预留；顶点按预期活跃非空 section × 平均顶点 × 1.25。
// maxVerts = active × avgVerts × 1.25 必须 ≥ 全量场景（城市+空岛+云层+洞穴+水面+撒布结构）
// 稳态 sum(reservedV)，否则加载/奔跑期触发 setGeometrySize 整批扩容（重建+拷贝 = 帧卡顿）。
// 实测（seed 12345，视距 8，奔跑 323 列）：opaque reserved 2.59M，cutout reserved 1.80M
// （撒布补齐后；flowerBed/pavilion/tallWell 的花与树叶走 cutout），transparent reserved 16K。
// 标定值给峰值 ~22% 余量（跨 seed 城市/林地密度浮动 + optimize() 回收前的瞬时高点）。
//
// ⚠️ cutout 扩容是**离散 ×1.5 跳增**（_ensureCapacity）：reserved 峰值只要超过 maxVerts
// 一个顶点就整批跳到 ×1.5。撒布补齐把 cutout 峰值推到 1.80M —— 旧标定 maxVerts=1.80M
// （450×3200×1.25）只比峰值高 0，奔跑 323 列实测峰值 1,802,230 超线 → 跳到 2.70M →
// GPU 顶点缓冲 170MB，撞破 §4.10 的 150MB 冻结预算。故 active 450→550（maxVerts→2.20M），
// 三通道合计 (2.85M+2.20M+0.125M)×30B = 148MB < 150MB。cutoutSlots 实测 498，active 550 覆盖。
// 旧值 opaque 4M 过度分配、cutout 562K 偏小导致运行时 3× 扩容，M3-1 一并修正。
//
// ⚠️ 巨树景观（用户裁决 2026-10-23，接受 opaque ×1.5）：opaque active 1200→1800（maxVerts 2.85M→4.275M）。
// 验收口径是 reserved（= 1.25 × 已用顶点）相对**初始**容量：终版参数实测 reserved 峰值 82.1%（森林冲刺，相对 4.275M，
// 零 opaque 扩容）；折算到 2.85M 为 (-20,10) 视域 105%、冲刺 123% → 必然 ×1.5 扩容，故抬容量而非压树量。
//
// ⚠️ 巨树叶改走 cutout 通道（用户裁决 2026-10-23）：叶子从 opaque 搬到 cutout（拿到 alphaTest 镂空）。
// 当时把 cutout 550→600（2.20M→2.40M），因为 (-20,10) 视域实测 2,220,795 会触发一次扩容。
//
// ⚠️ **cutout 已回退为 550（2.20M）**：同日用户又裁定「普通树叶的 opaqueTable 也设为 1」→
// 全部 14 个树叶族都变成 opaqueTable=1（叶-叶共享面互剔）→ cutout 占用大幅下降：
// 实测 5 个固定视域 cutout 峰值 **35.1% → 回退后 38.3%**（绝对顶点 842,400「 2,200,000），
// 零扩容、留 61% 余量。故无需 2.40M。三通道静态回到 (4.275M+2.20M+0.125M)×30B = 188.83 MiB。
// ⚠️ 该回退的前提是「全部树叶 opaqueTable=1」；若有方块退回 0，须先重测峰值再决定。
  // ⚠️ **v3.89 三通道容量 ×3（纯性能，2026-12-11）**：opaque 1800→5400 / cutout 550→1650 /
  //   transparent 240→720，`avgVerts` 一字未动（保持 ×1.25 预留口径）。
  //   动机：`_ensureCapacity` 的 `optimize()` 是**纯 CPU 侧的 JS 数组搬运**（three.core.js:26833
  //   逐索引加偏移 + copyWithin），实测单次 20~47ms（v3.83 x86 trace：最慢 8 帧里占 6 席）。
  //   它的触发条件是 `unusedVertexCount < reservedV`，而 `_nextVertexStart` **只前进不回缩**
  //   （`deleteGeometry` 只标 inactive，three.core.js:26271）⇒ section 重建 / column 流转的
  //   delete+add 循环累积空洞直至撞墙。抬尾部空间把触发概率压到接近零。
  //   ⚠️ **治的是频率，不是单次成本**：`optimize()` 的成本 ∝ 已上传数据量，与容量无关。
  //   根因（空洞累积速率）由 `reservedV` 倍率决定，另立项，本轮不动。
  //   峰值占比：opaque 82.1% → 27.4% / cutout 38.3% → 12.8% / transparent 10.6% → 3.5%。
  //   ⚠️ **×3 是 `_ensureCapacity` 的 ×1.5 兜底仍跑得动的上限**：opaque position 缓冲 146.8 MiB，
  //   兜底扩容后 220.2 MiB < WebGPU `maxBufferSize` 默认 256 MiB。**×4 起兜底一触发就撞上限，
  //   `createBuffer` 抛错、渲染挂掉**（three 的 `requiredLimits` 默认 `{}`，不会自己抬）。
  //   内存：三通道静态 (12.825M + 6.60M + 0.90M) × 30B = **581.50 MiB** < `m3-fullscene` 的 600 MiB 门。
  //   CPU 侧副本同额（`game.js` memoryStats 注释）⇒ 实占约 1163 MiB，48 GB 机器的 2.4%。
const CAPACITY = {
  opaque:      { active: 5400, avgVerts: 1900 },  // 巨树景观 1200→1800（用户裁决：opaque ×1.5）→ v3.89 ×3 = 5400（12.825M）
  cutout:      { active: 1650, avgVerts: 3200 },  // 全部树叶 opaqueTable=1 后回退 600→550 → v3.89 ×3 = 1650（6.60M）
  // 浅水高台（2026-11-01）：100 → 240（maxVerts 125,000 → 300,000）。
  // 浅水只有一层体素水 → 真实 `buildSectionMesh` 在 9×9 chunk 全湖上实测
  // **每 column 1,024 个透明顶点**（湖底沙面互相剔除，只发湖岸一圈竖面），
  // 视距 8 全湖视域（289 列）峰值 ≈ **29.6 万** —— 旧上限 12.5 万会触发 1 档扩容（→18.75 万）仍不够。
  // ⚠️ **v2.12 把湖半径从 240 收到 130 后这个数不变**：视距 8 的视域是 272 格，
  // 而湖直径 260 格 —— 玩家站在湖心时**整个视域仍然全在湖里**，每 column 的透明顶点不变。
  // ⚠️ **初版按「每格 4 顶点 × 18 万格 = 72.4 万」估过，错了 2.4 倍** ——
  // 那条估算漏了 mesher 的面剔除。改这个数前必须重跑真实 mesher 实测，不要手算。
  // 内存：v3.89 前三通道静态 (4.275M + 2.20M + 300K) × 30B = 193.62 MiB < 200 MiB 门；
  //   v3.89 起 (12.825M + 6.60M + 0.90M) × 30B = **581.50 MiB** < 600 MiB 门。
  transparent: { active: 720, avgVerts: 1000 },   // v2.11 100→240（30 万顶点）→ v3.89 ×3 = 720（90 万顶点）
};

function slotKey(cx, sy, cz, channel) { return `${cx},${sy},${cz},${channel}`; }

/**
 * 把 `BufferAttribute.updateRanges` 里的**相邻/重叠**区间并成连续段（原地修改）。
 *
 * **为什么需要**（issue #4 实测根因，2026-12-05）：`BatchedMesh.optimize()` 重排整堆时，
 * 给每个被移动的几何往 position/uv/packed/index **各推一条** updateRange
 * （three.core.js:26881 / 26902）。vd12 跑动时一次重排 ~2400 个几何 ⇒ ~9600 条 range，
 * 而 three 的 `updateAttribute` 对 updateRanges **逐条**发一次 `queue.writeBuffer`
 * （three.webgpu.js:81198）⇒ 单帧 8798~10521 次调用、36~43MB、render 帧时 65~160ms。
 * 这些 range 绝大多数首尾相接（optimize 按 vertexStart 升序紧凑重排），合并后只剩个位数段。
 *
 * ⚠️ **搬运的字节集合必须逐一不变**：合并只改「分几次传」，不改「传哪些下标」。
 * 判据在 `test-render-world.html`：与**逐下标标记**的参照实现逐段比对（208 组，含
 * 首尾相接 / 完全包含 / 有间隙 / 桥接 / 逆序）。`nxt.start <= cur.start + cur.count`
 * 的 `<=` 是载荷性的：写 `<` 会把首尾相接的段切开（多几次调用，不致错），
 * 而把判据放宽到「有间隙也合并」会**漏传中间那段 ⇒ 画面错**。
 *
 * 复杂度 O(n log n)（排序主导）。稳态 n ≤ 4 时直接早退，零成本。
 * @param {Array<{start:number,count:number}>} ranges three 的 updateRanges 数组（原地改）
 */
function mergeUpdateRanges(ranges) {
  const n = ranges.length;
  if (n < 2) return;
  ranges.sort((a, b) => a.start - b.start);
  let w = 0;
  for (let i = 1; i < n; i++) {
    const cur = ranges[w];
    const nxt = ranges[i];
    const curEnd = cur.start + cur.count;
    if (nxt.start <= curEnd) {
      // 重叠或首尾相接 → 取并集右端（nxt 可能完全被 cur 包含，故用 max）
      const end = Math.max(curEnd, nxt.start + nxt.count);
      cur.count = end - cur.start;
    } else {
      ranges[++w] = nxt;
    }
  }
  ranges.length = w + 1;
}

export class RenderWorld {
  /** 上传区间合并（导出供浏览器内单测直接验算法；运行时由 _installUploadOptimizer 调用） */
  static _mergeUpdateRanges = mergeUpdateRanges;

  /**
   * @param {Object} opts
   * @param {THREE.Scene} opts.scene
   * @param {THREE.Texture} opts.atlasTexture
   * @param {number} [opts.viewDistance]
   * @param {THREE.DirectionalLight} [opts.sunLight] 太阳灯（传入则三通道材质接收阴影；null 保持原路径）
   * @param {Object} [opts.capacity] 测试注入口：按通道覆盖 CAPACITY（{channel: {active, avgVerts}}）
   *
   * ⚠️ **v3.31：不再接受反射句柄**。湿表面改成「按反射方向插值的程序化天空
   * + 弱太阳高光」，**不采样任何 RT** ⇒ 既不需要第二个 reflector，也不存在
   * 两条 pass 互相覆写 BatchedMesh indirect 索引表的问题（v3.17 / v3.30d 那类天空撕裂）。
   * 水面自己的反射 pass 原样保留（它与湿表面无耦合）。
   */
  constructor({ scene, atlasTexture, viewDistance = 8, sunLight = null, capacity, reflectTexture = null }) {
    this.scene = scene;
    const materials = createVoxelMaterials(atlasTexture, sunLight, reflectTexture);
    this.materials = materials;
    /** v3.33：atlas 与 sunLight 句柄（反射替身材质要用它们重建同构着色）。 */
    this.atlasTexture = atlasTexture;
    this._sunLight = sunLight;
    const maxInstances = Math.ceil((2 * viewDistance + 1) ** 2 * SECTIONS_PER_COLUMN * 1.2);
    /** @type {Object<string, THREE.BatchedMesh>} */
    this.meshes = {};
    /** @type {Map<string, {channel: string, geometryId: number, instanceId: number, reservedV: number, reservedI: number}>}
     *  key = `${cx},${sy},${cz},${channel}`（一个 section 可同时有 opaque/cutout/transparent 几何） */
    this.slotMap = new Map();
    /** 当前各通道缓冲预算（扩容后随之增长；无公开 getter，自行跟踪） */
    this._capacity = {};
    /**
     * M4：已通过 Scheduler 版本校验后发布的 section 版本（key=`${cx},${sy},${cz}`）。
     * 只读派生状态——不是体素副本，不参与调度分支，不改 Worker 协议；只让 Playwright
     * 对「队列收敛后发布版本 == 权威 column 版本」作直接断言（weapons-world-edit）。
     */
    this._sectionVersions = new Map();

    for (const channel of CHANNELS) {
      const cap = (capacity && capacity[channel]) || CAPACITY[channel];
      const maxVerts = Math.ceil(cap.active * cap.avgVerts * 1.25);
      const maxIdx = maxVerts * 1.5;
      const bm = new THREE.BatchedMesh(maxInstances, maxVerts, maxIdx, materials[channel]);
      bm.frustumCulled = false; // 整体不剔除，per-instance 剔除由 perObjectFrustumCulled 负责
      // 阴影投射/接收（§4.4.4 DR-2 通道粗粒度）：opaque + cutout 投射，transparent（水/玻璃）
      // **既不投射也不接收**。BatchedMesh extends Mesh → castShadow/receiveShadow 直接可用，
      // perObjectFrustumCulled 默认 true → 阴影 pass 用 shadow camera 逐 instance 剔除。
      // ⚠️ 只在 sunLight 非 null 时打开：无阴影接线时开 castShadow 会白付一次阴影 pass。
      // ⚠️ **transparent 必须 receiveShadow=false（不只 castShadow=false）**：VSM 档位的阴影
      // pass 判据是 `castShadow || (receiveShadow && VSM)`（three.webgpu.js:44682）—— receive
      // 为 true 会把水/玻璃几何**渲进阴影深度图 → 照样投影**（DR-4b 选 VSM 的连带后果）。
      // mc-lite 对 water/glass 也是 cast+receive 双 false（GlobalInstancedMeshManager.js:76-84），
      // 此处对齐：transparent 通道完全不参与阴影。
      if (sunLight) {
        const isTransparent = channel === 'transparent';
        bm.castShadow = !isTransparent;
        bm.receiveShadow = !isTransparent;
        // ⚠️ 投影通道必须装「multi-draw 列表守卫」—— 否则每次阴影刷新会让**远端几何整帧消失**
        // （肉眼是远处一闪一闪透出天空）。根因与实测见 _installShadowListGuard 的 JSDoc。
        if (bm.castShadow) this._installShadowListGuard(bm);
      }
      this._initAttributeLayout(bm);
      this._installUploadOptimizer(bm);
      scene.add(bm);
      this.meshes[channel] = bm;
      this._capacity[channel] = { maxVertexCount: maxVerts, maxIndexCount: maxIdx };
    }
  }

  /**
   * 上传路径优化（issue #4，2026-12-05）—— 两项都是**像素恒等**的纯上传优化，
   * 挂在 `onBeforeRender` / `onAfterRender`（与阴影/反射守卫同一对钩子，不新增拦截层）。
   *
   * **一帧内的真实调用序**（钩子实测，探针 15）：
   *   `onBeforeRender` → `queue.writeBuffer` ×N → `queue.writeTexture` → `onAfterRender`
   * ⇒ 在 onBeforeRender 里改 updateRanges / image.height 都赶得上上传，且不影响剔除结果。
   * 三项钩子互不干扰：本函数只动 updateRanges 与 indirect 的 image.height，
   * 阴影/反射守卫只动 `_multiDraw*` 与 indirect 的 **内容**。
   *
   * ① **range 合并**：见 `mergeUpdateRanges`。对 position/uv/packed/index 四个 attribute 各做一次。
   * ③ **indirect 子行上传**：三通道每帧全图 `writeTexture`（如 78×78 Uint32 = 24KB），
   *    而有效数据只有前 `_multiDrawCount` 项 ⇒ 实测浪费 90.0% / 96.8% / 98.2%
   *    （合计 158.7MB / 16s，有效只 7.95MB）。`writeTexture` 的搬运量 =
   *    `bytesPerRow × extent.height`，而 three 的 extent 取自 `texture.image`
   *    （three.webgpu.js:77283-77305）⇒ 临时把 `image.height` 缩到 ⌈n/W⌉ 行即可。
   *    shader 侧 `getIndirectIndex` 用的是 **GPU 纹理**的 textureSize（不是 image.height），
   *    且 `drawIndex < _multiDrawCount` 只读前 ⌈n/W⌉ 行 ⇒ 解码与可见几何均不变。
   *
   * ☠️ **首帧不得缩**（缺陷注入实测）：`createTexture` 用 `getSize(texture)` 读
   *    `image.width/height` 建 GPU 纹理（three.webgpu.js:34255-34259），而它发生在本钩子
   *    **之后**。首帧就缩 height 会把纹理建成 `16x1`（而非 16x16）⇒ textureSize 错
   *    ⇒ indirect 索引解码全错。故用 `backend.get(tex).initialized` 门控：
   *    只有纹理已按全尺寸建好并完成过一次上传，才允许缩。
   * ⚠️ **height 必须在 onAfterRender 还原**：不还原会让后继消费者（包括将来可能的
   *    纹理重建）读到小尺寸。还原只改回数字，**不**置 needsUpdate（否则白多一次上传）。
   * @param {THREE.BatchedMesh} bm
   */
  _installUploadOptimizer(bm) {
    const origBefore = bm.onBeforeRender;
    const origAfter = bm.onAfterRender;
    /** 被缩过的 image 与其原高；null = 本帧未缩。
     *  ⚠️ **按帧读 `this._indirectTexture`，不在构造期缓存句柄与尺寸**：
     *  three 的 `setMaxInstanceCount` / `clone` / ObjectLoader 会**整个换掉**
     *  该纹理对象（three.core.js:27255 / 27432 / 49508）。缓存旧句柄会让优化
     *  静默失效，缓存旧 fullHeight 更会把 height 还原成**错尺寸**。本仓当前不调
     *  那三条路径，但按帧读只多一次属性访问，代价为零而免疫这类漂移。 */
    let shrunk = null;
    bm.onBeforeRender = function (...args) {
      const r = origBefore.apply(this, args);
      // ① 合并四个 attribute 的上传区间（稳态 n≤1 时 mergeUpdateRanges 直接早退）
      const geo = this.geometry;
      for (const name in geo.attributes) mergeUpdateRanges(geo.attributes[name].updateRanges);
      if (geo.index) mergeUpdateRanges(geo.index.updateRanges);
      // ③ indirect 只传有效行。renderer 由钩子首参传入（与 three 同口径）。
      const renderer = args[0];
      const backend = renderer && renderer.backend;
      const tex = this._indirectTexture;
      if (backend && tex && backend.get(tex)?.initialized === true) {
        const img = tex.image;
        // 全高由 data 长度与 width 派生（= _initIndirectTexture 的 size²），
        // 不依赖「构造期看到的那个 height」⇒ 纹理被换掉也自洽。
        const fullHeight = img.data.length / img.width;
        const rows = Math.max(1, Math.ceil(this._multiDrawCount / img.width));
        if (rows < fullHeight) { shrunk = { img, fullHeight }; img.height = rows; }
      }
      return r;
    };
    bm.onAfterRender = function (...args) {
      if (shrunk) { shrunk.img.height = shrunk.fullHeight; shrunk = null; }
      return origAfter.apply(this, args);
    };
  }

  /**
   * 给投影通道的 BatchedMesh 装「阴影 pass 前后快照/恢复 multi-draw 列表」守卫。
   *
   * **根因（three r185.1 的 BatchedMesh 与阴影 pass 共用一份可变状态）**：
   * 主 pass 与阴影 pass 都调 `BatchedMesh.onBeforeRender()`，而它把剔除结果写进**同一组实例字段**
   * （`_multiDrawStarts` / `_multiDrawCounts` / `_multiDrawCount` / `_indirectTexture`，
   * three.core.js:27504-27634）。一帧内的真实顺序（钩子实测，探针 P19）：
   *   ① 主 `renderObject` → `onBeforeRender(主相机)` → 列表 = 453（主视锥内的 instance）
   *   ② `_nodes.updateBefore` → ShadowNode → 阴影 pass → `onBeforeShadow()`
   *      → `onBeforeRender(null, **阴影相机**)`（three.core.js:27636）→ **覆写同一列表 = 142**
   *      （只剩阴影相机 ±30 视锥内的 instance）
   *   ③ 回到主 `renderObject` → `backend.draw` 读 `_multiDrawCount`（three.webgpu.js:85522）
   *      → 读到 **142** → 主视锥内、但阴影视锥外的几何**整帧不绘制** → 透出天空
   * 只在 `needsRefresh` 为真的帧发生（② 仅在阴影刷新时跑）→ 表现为「每次刷新一帧亮闪」。
   *
   * **实测证据**（探针 P17/P18/P22，平台 + 强制 5Hz 刷新 + 逐帧读像素）：
   *   · 亮闪次数 == 刷新次数（9 次刷新 → 9 帧亮闪），且**只**出现在阴影相机视锥外的采样点
   *     （视锥内 sd=0）；亮闪值 192 == noon 天空亮度 (135+206+235)/3 → 该帧几何确实消失
   *   · 修法生效：远端逐帧亮度恒定（sd=0），且 drawCalls 与基线**逐位相同**（vd=8 实测 630）
   *
   * **为什么不用 `perObjectFrustumCulled = false`**（更短的一行）：那会同时关掉**主 pass** 的
   * 逐 instance 剔除 → drawCalls vd2 48→183、vd8 467→1785（实测 3.8×），撞破 render-terrain
   * 的冻结断言 `drawCalls < 100`。本守卫只隔离两个 pass 的状态，主 pass 剔除与 draw 数不变。
   *
   * **为什么 mc-lite 没有这个问题**：mc-lite 的地形走 `InstancedMesh`
   * （GlobalInstancedMeshManager.js:56 / ChunkGenerator.js:177,228），它**没有**逐 instance 的
   * multi-draw 列表（`onBeforeShadow` 是 Object3D 的空实现，three.core.js:12151）→ 阴影 pass
   * 无从覆写主 pass 的绘制状态。本仓库按红线 5 用 BatchedMesh 通道级合批，才暴露该上游缺陷。
   *
   * 快照缓冲复用（不每次 slice 新分配）：5Hz × 2 通道 × ~450 项，避免热路径 GC 压力。
   * @param {THREE.BatchedMesh} bm 投影通道的 BatchedMesh
   */
  _installShadowListGuard(bm) {
    const origBeforeShadow = bm.onBeforeShadow;
    const origAfterShadow = bm.onAfterShadow;
    // 复用缓冲：容量按当前 _multiDrawStarts 长度（= maxInstanceCount）；扩容后按需重建。
    let saved = null;
    bm.onBeforeShadow = function (...args) {
      const n = this._multiDrawCount;
      const starts = this._multiDrawStarts;
      const counts = this._multiDrawCounts;
      const indirect = this._indirectTexture.image.data;
      if (!saved || saved.starts.length < starts.length) {
        saved = { n: 0, starts: new Int32Array(starts.length), counts: new Int32Array(counts.length), indirect: new Uint32Array(indirect.length) };
      }
      saved.n = n;
      saved.starts.set(starts.subarray(0, n));
      saved.counts.set(counts.subarray(0, n));
      saved.indirect.set(indirect.subarray(0, n));
      return origBeforeShadow.apply(this, args);
    };
    bm.onAfterShadow = function (...args) {
      const r = origAfterShadow.apply(this, args);
      if (saved) {
        // 恢复主 pass ① 建好的列表，使 ③ 的 backend.draw 读到主视锥的剔除结果
        this._multiDrawCount = saved.n;
        this._multiDrawStarts.set(saved.starts.subarray(0, saved.n));
        this._multiDrawCounts.set(saved.counts.subarray(0, saved.n));
        this._indirectTexture.image.data.set(saved.indirect.subarray(0, saved.n));
        // 阴影 pass 末尾已置 needsUpdate（three.core.js:27630）；CPU 侧数据被我们改回，
        // 须再置一次让 GPU 重新上传（否则 shader 读到的 indirect 索引仍是阴影 pass 的）。
        this._indirectTexture.needsUpdate = true;
      }
      return r;
    };
  }

  /**
   * v3.33 方案 A：**反射 pass 期间的材质替身**。
   *
   * 为什么需要：积水真倒影让体素材质采样 ocean 的反射 RT，而反射 pass 正在**写**它
   * ⇒ WebGPU `writable usage and another usage in the same synchronization scope`
   * ⇒ 整帧 CommandBuffer 作废。把采样权重 uniform 置 0 **不够**：texture 节点仍在
   * bind group 里，WebGPU 按**绑定**算 usage，不看是否真的采样。
   *
   * 替身材质 = **同一个 `createVoxelMaterials`，只是不传 reflectTexture**
   * ⇒ 除了不引用 RT，其余着色（atlas / packed / 阴影 / 湿表面）与主材质**完全一致**
   * ⇒ RT 里的建筑/树颜色与主画面一致（自建那轮用常量基色替身导致 RT 内容错，本轮避开）。
   *
   * ⚠️ 惰构造 + 缓存：只在首次反射时建一次（建材质 = 编译着色器，每帧建会卡帧）。
   * @returns {() => void} 恢复函数（必须在 finally 里调）
   */
  beginReflectMaterialSwap() {
    if (!this._reflectMats) {
      this._reflectMats = createVoxelMaterials(this.atlasTexture, this._sunLight || null, null);
      // 日夜/湿表面 uniform 是**模块级单例**（materials.js 顶层）⇒ 替身自动跟随，无需同步。
    }
    const saved = {};
    for (const k of CHANNELS) {
      const bm = this.meshes[k];
      if (!bm) continue;
      saved[k] = bm.material;
      bm.material = this._reflectMats[k];
    }
    return () => {
      for (const [k, m] of Object.entries(saved)) this.meshes[k].material = m;
    };
  }

  /**
   * v3.30d：**反射 pass 的 multi-draw 列表守卫**（与阴影守卫同款手法）。
   *
   * ⚠️⚠️ **为什么反射也需要它**（本轮新增第二条 reflector 后暴露）：
   * 反射 pass 走的是 `renderer.render(scene, virtualCamera)` ⇒ 同样调
   * `BatchedMesh.onBeforeRender()` ⇒ **覆写同一组实例字段**
   * （`_multiDrawStarts/_multiDrawCounts/_multiDrawCount/_indirectTexture`）。
   * 一帧内有**两条**反射 pass（水面 + 地面）时，第二条会把第一条的列表覆盖掉，
   * 而主 pass 的 `backend.draw` 读到最后一次写入 ⇒ 主视锥内、反射视锥外的几何
   * **整帧不绘制**（v3.17 的「天空撕成黑多边形」同一条机制）。
   *
   * 用法：装配层在**每条**反射 pass 前后成对调用 `beginReflectGuard()` /
   * `endReflectGuard()`，把该 pass 的覆写隔离掉。
   * ⚠️ 与阴影守卫**互不干扰**：阴影走 onBeforeShadow/onAfterShadow（另一对钩子）。
   * ⚠️ 缓冲复用（不每次 slice 新分配）：两条 pass × 30Hz × ~450 项。
   */
  beginReflectGuard() {
    const g = this._reflectGuard || (this._reflectGuard = new Map());
    for (const bm of Object.values(this.meshes)) {
      const n = bm._multiDrawCount;
      const starts = bm._multiDrawStarts;
      const counts = bm._multiDrawCounts;
      const indirect = bm._indirectTexture.image.data;
      let saved = g.get(bm);
      if (!saved || saved.starts.length < starts.length) {
        saved = { n: 0, starts: new Int32Array(starts.length), counts: new Int32Array(counts.length), indirect: new Uint32Array(indirect.length) };
        g.set(bm, saved);
      }
      saved.n = n;
      saved.starts.set(starts.subarray(0, n));
      saved.counts.set(counts.subarray(0, n));
      saved.indirect.set(indirect.subarray(0, n));
    }
  }

  /** 恢复 beginReflectGuard 快照的列表（必须在同一条 pass 结束后立刻调） */
  endReflectGuard() {
    const g = this._reflectGuard;
    if (!g) return;
    for (const [bm, saved] of g) {
      bm._multiDrawCount = saved.n;
      bm._multiDrawStarts.set(saved.starts.subarray(0, saved.n));
      bm._multiDrawCounts.set(saved.counts.subarray(0, saved.n));
      bm._indirectTexture.image.data.set(saved.indirect.subarray(0, saved.n));
      // CPU 侧改回后必须再置 needsUpdate，否则 GPU 仍读反射 pass 的索引
      bm._indirectTexture.needsUpdate = true;
    }
  }

  /**
   * 强制初始化 BatchedMesh 合并几何的属性布局（position/uv/packed + index）。
   * BatchedMesh 的属性缓冲在首次 addGeometry 时才由 _initializeGeometry 延迟创建，
   * 而 TSL 材质在首次 render 时编译——若此时属性尚不存在，attribute('packed') 绑定
   * 失败默认为 0 → 亮度=0 → 全黑。先 add 再 delete 一个 dummy 几何，确保属性布局
   * 在首次 render/材质编译前就绪（dummy 删除后不渲染，缓冲按 maxVertexCount 全量分配，
   * 与首次真实 addGeometry 的分配一致，无额外显存）。
   */
  _initAttributeLayout(bm) {
    const dummy = new THREE.BufferGeometry();
    dummy.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 3), 3));
    dummy.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(3 * 2), 2));
    dummy.setAttribute('packed', new THREE.BufferAttribute(new Uint32Array(3), 1));
    dummy.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
    const id = bm.addGeometry(dummy);
    bm.deleteGeometry(id);
  }

  /**
   * 从 SectionGeomData 构造 three BufferGeometry（flat 属性，M0 bench 验证的快路径格式）。
   *
   * ⚠️ **必须顺带算好 boundingBox/boundingSphere**（性能优化，2026-12-02）：
   * 不挂的话 `setGeometryAt` 会把 `geometryInfo.boundingSphere` 置 null
   * （three.core.js:26761），于是**每次视锥剔除**都要 `getBoundingSphereAt` 现场
   * 两遍逐顶点重算（先 expandByPoint 求 AABB，再逐顶点 distanceToSquared）。
   * trace 实测 **402.8ms / 23.85s**（主 pass 229.2 + 反射 pass 173.6），
   * 占主线程 JS 忙时 8.2% —— 而这里上传时算一次就够。
   *
   * ⚠️ **语义必须与 three 逐位一致**，否则剔除结果变化 ⇒ 该画的没画（透天空）
   * 或不该画的画了（drawCalls 破冻结门）。三条照抄 three.core.js:26931-27010：
   *   ① AABB 逐顶点紧致 min/max（**不得**用 section 的 16³ 立方体代替）；
   *   ② 球心 = **AABB 中心** `(min+max)/2`，不是顶点重心；
   *   ③ 半径 = sqrt(到球心的**最大**顶点距)，不是 AABB 半对角线（后者更大）。
   * 判据在 `test-render-world.html`：把 `geometryInfo` 的 bounds 临时置 null 逗 three
   * 自己重算，与本函数的产物逐位（===，无容差）比对。
   *
   * ⚠️ 运算顺序也是载荷性的：`dx*dx + dy*dy + dz*dz` 与 `Math.max` 逐顶点累积
   * 必须与 `Vector3.distanceToSquared` 同形，否则浮点残渣会让逐位判据 FAIL。
   * instance 矩阵只有平移（`_setInstanceMatrix`）⇒ 无缩放，局部球与世界球半径相同。
   */
  _toGeometry(geomData) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(geomData.positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(geomData.uvs, 2));
    g.setAttribute('packed', new THREE.BufferAttribute(geomData.packed, 1));
    g.setIndex(new THREE.BufferAttribute(geomData.indices, 1));
    const pos = geomData.positions;
    const n = geomData.vertexCount;
    if (n > 0) {
      let minX = Infinity; let minY = Infinity; let minZ = Infinity;
      let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        const x = pos[o]; const y = pos[o + 1]; const z = pos[o + 2];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      let maxRadiusSq = 0;
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        const dx = cx - pos[o]; const dy = cy - pos[o + 1]; const dz = cz - pos[o + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > maxRadiusSq) maxRadiusSq = d2;
      }
      g.boundingBox = new THREE.Box3(
        new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), Math.sqrt(maxRadiusSq));
    }
    return g;
  }

  /**
   * 上传/替换 section 几何（版本由调用方校验后传入）。
   * 首次 → addGeometry+addInstance+setMatrixAt；已有 → setGeometryAt（溢出走重建路径）。
   */
  uploadSection(cx, sy, cz, channel, geomData, version) {
    const key = slotKey(cx, sy, cz, channel);
    // M4：记录本次发布的 section 版本（按 section 而非 channel——三个 channel 同一 version）。
    // 在零顶点删除与正常上传前都写入，使 getSectionVersion 反映最近一次发布。
    this._sectionVersions.set(`${cx},${sy},${cz}`, version);
    if (geomData.vertexCount === 0) {
      // 只删本通道的 slot（不影响同 section 其他通道）
      const existing = this.slotMap.get(key);
      if (existing) {
        this.meshes[channel].deleteGeometry(existing.geometryId);
        this.slotMap.delete(key);
      }
      return;
    }
    const bm = this.meshes[channel];
    const geom = this._toGeometry(geomData);
    const reservedV = Math.ceil(geomData.vertexCount * 1.25);
    const reservedI = Math.ceil(geomData.indexCount * 1.25);
    const existing = this.slotMap.get(key);

    if (existing) {
      // 增量替换：未溢出预留 → setGeometryAt 快路径；溢出 → 重建 slot
      if (geomData.vertexCount <= existing.reservedV && geomData.indexCount <= existing.reservedI) {
        bm.setGeometryAt(existing.geometryId, geom);
        if (DEBUG_FLAGS.worldStats) {
          existing.vertexCount = geomData.vertexCount;
          existing.indexCount = geomData.indexCount;
        }
      } else {
        bm.deleteGeometry(existing.geometryId); // 级联删 instance
        const gid = this._addGeometrySafe(bm, channel, geom, reservedV, reservedI);
        const iid = bm.addInstance(gid);
        this._setInstanceMatrix(bm, iid, cx, sy, cz);
        this.slotMap.set(key, this._makeSlot(channel, gid, iid, reservedV, reservedI, geomData));
      }
    } else {
      const gid = this._addGeometrySafe(bm, channel, geom, reservedV, reservedI);
      const iid = bm.addInstance(gid);
      this._setInstanceMatrix(bm, iid, cx, sy, cz);
      this.slotMap.set(key, this._makeSlot(channel, gid, iid, reservedV, reservedI, geomData));
    }
  }

  /** 构造 slot 记录；worldStats 开关开启时才附带顶点/索引计数（通道统计用，§4.9） */
  _makeSlot(channel, geometryId, instanceId, reservedV, reservedI, geomData) {
    const slot = { channel, geometryId, instanceId, reservedV, reservedI };
    if (DEBUG_FLAGS.worldStats) {
      slot.vertexCount = geomData.vertexCount;
      slot.indexCount = geomData.indexCount;
    }
    return slot;
  }

  /**
   * 容量保障后再 addGeometry（设计文档 §4.4.2 兜底）。
   * BatchedMesh.deleteGeometry 只标记 inactive、不回收缓冲空间，delete+add 循环
   * （section 重建 / column 流转）会累积空洞直至 addGeometry 抛
   * "Reserved space request exceeds the maximum buffer size"。
   * 三级兜底：① 空间够直接加；② optimize() 重排回收空洞；③ 仍不足则
   * setGeometrySize() 整批扩容（重建几何并拷贝现有数据）后重试。
   */
  _addGeometrySafe(bm, channel, geom, reservedV, reservedI) {
    this._ensureCapacity(bm, channel, reservedV, reservedI);
    return bm.addGeometry(geom, reservedV, reservedI);
  }

  /** 确保 BatchedMesh 有足够空闲顶点/索引空间；不足时先回收空洞、再整批扩容。 */
  _ensureCapacity(bm, channel, reservedV, reservedI) {
    if (bm.unusedVertexCount >= reservedV && bm.unusedIndexCount >= reservedI) return;
    // ① 回收 deleteGeometry 留下的空洞（_nextVertexStart 不自动回缩）
    bm.optimize();
    if (bm.unusedVertexCount >= reservedV && bm.unusedIndexCount >= reservedI) return;
    // ② 整批扩容：新预算 = max(1.5×当前, 现有占用 + 本次需求)
    const cap = this._capacity[channel];
    const usedV = cap.maxVertexCount - bm.unusedVertexCount;
    const usedI = cap.maxIndexCount - bm.unusedIndexCount;
    const newV = Math.max(Math.ceil(cap.maxVertexCount * 1.5), usedV + reservedV);
    const newI = Math.max(Math.ceil(cap.maxIndexCount * 1.5), usedI + reservedI);
    bm.setGeometrySize(newV, newI);
    cap.maxVertexCount = newV;
    cap.maxIndexCount = newI;
  }

  _setInstanceMatrix(bm, instanceId, cx, sy, cz) {
    const m = new THREE.Matrix4().makeTranslation(
      cx * SECTION_SIZE, WORLD_MIN_Y + sy * SECTION_SIZE, cz * SECTION_SIZE);
    bm.setMatrixAt(instanceId, m);
  }

  removeSection(cx, sy, cz) {
    for (const channel of CHANNELS) {
      const key = slotKey(cx, sy, cz, channel);
      const slot = this.slotMap.get(key);
      if (!slot) continue;
      this.meshes[channel].deleteGeometry(slot.geometryId);
      this.slotMap.delete(key);
    }
    this._sectionVersions.delete(`${cx},${sy},${cz}`); // 删完三个 channel 后清版本记录
  }

  removeColumn(cx, cz) {
    for (let sy = 0; sy < SECTIONS_PER_COLUMN; sy++) this.removeSection(cx, sy, cz);
  }

  /**
   * M4：已发布 section 的版本（无记录时 undefined）。只读诊断，不得被游戏逻辑读取后作写入决定。
   * @returns {number | undefined}
   */
  getSectionVersion(cx, sy, cz) {
    return this._sectionVersions.get(`${cx},${sy},${cz}`);
  }

  stats() {
    return { sections: this.slotMap.size, capacity: this._capacity, channels: this.channelStats() };
  }

  /**
   * 通道级合批统计（HUD 世界数据看板，§4.4.2）：每通道 slot/instance 数、
   * 实际顶点/索引/三角形数。对应 mc-lite 面板「consolidation 后 InstancedMesh 数」
   * 的语义——新架构为 3 个 BatchedMesh（opaque/cutout/transparent 各一），
   * 每通道 1 次 draw call（per-instance 剔除不改变 draw 数）。
   */
  channelStats() {
    const out = {};
    for (const channel of CHANNELS) {
      out[channel] = { slots: 0, vertices: 0, indices: 0, triangles: 0 };
    }
    for (const slot of this.slotMap.values()) {
      const c = out[slot.channel];
      c.slots++;
      c.vertices += slot.vertexCount || 0;
      c.indices += slot.indexCount || 0;
      c.triangles += Math.floor((slot.indexCount || 0) / 3);
    }
    return out;
  }

  /** 释放 GPU 资源（几何 + 三通道 BatchedMesh）；材质/纹理归调用方管理。 */
  dispose() {
    for (const channel of CHANNELS) this.meshes[channel].dispose();
    this.slotMap.clear();
  }
}
