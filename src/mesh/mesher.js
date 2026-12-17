// src/mesh/mesher.js — 逐面网格化（§4.3，DR-15）
// Worker/主线程同构：本文件不得 import three。
import { getFaceTile } from '../voxel/faces-data.js';
import { POWER_WIRE_SHIFT, WIRE_STATE, WALL_WIRE_CONN } from '../voxel/power-network.js';
import { SECTION_SIZE, WATER_SURFACE_SINK } from '../voxel/constants.js';
import { DEBUG_FLAGS } from '../core/debug-config.js';

// 面方向：0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
const FACE_DIRS = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

// 每面的 4 个顶点（section 局部坐标，单位 cube）
// 顶点顺序：逆时针（从面外向内看）
// v1.26 导出：背包图标烘焙（tools/bake-icon-atlas.mjs）需要单位立方体的顶点与 UV——
// 97 个实心方块无 TEMPLATES 模板，等轴测图标走 cubeQuads() fallback。**形状与 UV 的
// 唯一权威在这里**（红线 1），iso-icon.js 只 import 不另写第二份定义。
// 加 export 不改任何几何定义，不影响 buildSectionMesh 的消费路径（与 v1.24 给
// TEMPLATES 加 export 同模式）。
export const FACE_VERTICES = [
  // +X
  [[1,0,0],[1,1,0],[1,1,1],[1,0,1]],
  // -X
  [[0,0,1],[0,1,1],[0,1,0],[0,0,0]],
  // +Y
  [[0,1,1],[1,1,1],[1,1,0],[0,1,0]],
  // -Y
  [[0,0,0],[1,0,0],[1,0,1],[0,0,1]],
  // +Z
  [[0,0,1],[1,0,1],[1,1,1],[0,1,1]],
  // -Z
  [[1,0,0],[0,0,0],[0,1,0],[1,1,0]],
];

// 每面的 UV 角点（对应 FACE_VERTICES 的 4 个顶点）。
// 口径 = three.js BoxGeometry buildPlane（vendor/three r185.1 源码核验），与 mc-lite
// InstancedMesh 的 UV 一致：+X: u=1-z, v=y；-X: u=z, v=y；+Y: u=x, v=1-z；
// -Y: u=x, v=z；+Z: u=x, v=y；-Z: u=1-x, v=y。
// （历史 bug：±X 曾用统一 [0,0],[1,0],[1,1],[0,1] → 东西面贴图旋转 90°。）
// v1.26 导出：iso-icon.js 的等轴测图标复用此表（消除 v1.24 的 ISO_FACE_UVS 第二份副本）。
export const FACE_UVS = [
  [[1,0],[1,1],[0,1],[0,0]], // +X
  [[1,0],[1,1],[0,1],[0,0]], // -X
  [[0,0],[1,0],[1,1],[0,1]], // +Y
  [[0,0],[1,0],[1,1],[0,1]], // -Y
  [[0,0],[1,0],[1,1],[0,1]], // +Z
  [[0,0],[1,0],[1,1],[0,1]], // -Z
];

function viewIdx(dx, dy, dz) { return dx + dz * 18 + dy * 324; }

// atlas 完全缺失时的兜底 UV（防 tile 查表落空 crash；正常路径总有 tiles['stone']）
const DEFAULT_TILE = { u0: 0, v0: 0, u1: 0.01, v1: 0.01 };

// ---------------------------------------------------------------------------
// 朝向渲染消费（§4.3）：meta 低 2 位 = orientation 0-3，yaw = orientation × 90°
// （mc-lite OrientationUtils 语义，俯视逆时针）。渲染侧无条件消费——与 mc-lite
// ChunkConsolidation.js:530 逐实例应用 b.orientation 一致。
// 实现口径：按「模型面」迭代——tile/床 UV 变换查模型面（贴图随方块转）；顶点绕
// 块中心旋转；面剔除/光照/AO/packed face 位用世界面（模型面经同一旋转映射，双射）。
// ---------------------------------------------------------------------------

/**
 * 局部偏移（相对块中心）按 90° 步长绕 Y 轴旋转：o=1: (dx,dy,dz)→(dz,dy,-dx)
 *
 * **导出供烘焙脚本复用**（`tools/bake-arena.mjs` 的栏杆臂方向推导）：这是「朝向 → 几何」
 * 的唯一权威。烘焙侧若自己写一份旋转公式，会漂移出「产物写 orient=1、渲染转到另一个
 * 方向」的静默缺陷 —— 方块层面完全看不出，只有栏杆断口能看出（红线 1 精神）。
 */
export function rotateOffset(dx, dy, dz, o) {
  switch (o) {
    case 1: return [dz, dy, -dx];
    case 2: return [-dx, dy, -dz];
    case 3: return [-dz, dy, dx];
    default: return [dx, dy, dz];
  }
}

/** 格内顶点（0..1 局部坐标）绕块中心 (0.5,0.5,0.5) 旋转 */
function rotateVertex(x, y, z, o) {
  const [rx, ry, rz] = rotateOffset(x - 0.5, y - 0.5, z - 0.5, o);
  return [rx + 0.5, ry + 0.5, rz + 0.5];
}

// 模型面 → 世界面映射（面方向向量随 rotateOffset 同转）：
// o=1: +X→-Z, -X→+Z, +Z→+X, -Z→-X, ±Y 不变；o=2/3 类推。
const FACE_ROT = [
  [0, 1, 2, 3, 4, 5],
  [5, 4, 2, 3, 0, 1],
  [1, 0, 2, 3, 5, 4],
  [4, 5, 2, 3, 1, 0],
];

function getAO(side1, side2, corner, front = 0) {
  // 四角 AO。**有意偏离 mc-lite**（§4.3 第 ⑤ 项）：mc-lite AOUtils.getAOValue 有对角
  // 门控 `(side1||side2)?corner:0`（Minecraft 原版语义——对角方块物理上不太遮挡该顶点），
  // 本仓库去掉该门控，让「仅对角遮挡」也计入 AO。
  //
  // **为什么去掉**：门控会让两侧开阔、仅对角遮挡的顶点恒为 AO=3（最亮）。实玩可见的
  // 后果是一个方块的两面（如东+南）都是墙角时，两条阴影各沿凹角向外垂直延伸，而**东南
  // 对角的地面格完全不参与** → 阴影在对角处断开，露出一条阴影断层（实测：对角格顶面
  // 靠墙角块那两角 AO=3，东/南相邻格同位置顶点 AO=2）。去掉门控后对角格该顶点 AO=2，
  // 阴影连成环。
  //
  // 副作用：所有「两侧开阔、仅对角遮挡」的顶点都会暗一档（悬浮方块斜对角、台阶斜接处等），
  // 原版 Minecraft 故意让这些不变暗。实测副作用范围有限（多数对角遮挡都伴随至少一侧遮挡）。
  // 断言见 src/tests/test-mesher.js「AO 仅对角遮挡顶点 AO=2」。
  //
  // `front` = 第 4 样本（法线正对格的亚体素占用）。整格方块恒传 0 → 上式逐位不变；
  // 只有台阶这类「不参与面剔除、却占半格」的方块会让它非零，用于让邻居看见它的实体。
  if (side1 && side2) return 0; // 两侧都遮挡 → 0（最暗，与 mc-lite 同）
  return 3 - (side1 + side2 + (corner ? 1 : 0) + (front ? 1 : 0));
}

/**
 * AO 探针：把该顶点所在面的 4 个遮挡采样值写进 `out` = [s1, s2, corner, front]。
 *
 * 遮挡判据 = 「采样点所在的 1/2 子格是否被占据」（取代整格二值的 `opaqueTable`）。
 * 这样台阶这类「只占半格」的方块既能拿到自己的凹角阴影，也能把阴影投给邻居。
 *
 * 采样点 = 顶点 + 0.25 × (法线 + 切向1 + 切向2)。0.25 是载荷性的：顶点分量在
 * {0, 0.5, 1} 时，采样点每个分量恒落在 ±0.25 / 0.75 / 1.25 —— 恰好是子格中心或
 * 「子格中心的镜像」，永不落在 1/2 边界上，因此不存在「点落在边界该算哪边」的歧义。
 *
 * **零回归的关键**：整格面（顶点 ∈ {0,1}）经上式得到的落格与旧口径（整格 3 邻居采样）
 * **完全一致**（逐项实测），而 opaque 方块的八分区掩码恒为 0xFF（八个子格全占）→
 * 纯实心世界里新旧口径逐位相同。台阶等亚体素方块才有差异。
 *
 * ⚠️ 采样范围仍是「面外 1 格 + 两个切向邻格 + 正对格」，全部落在 section 的 1 格 halo 内，
 * 故 `lighting.js` 的 `lightDirtyMasks` 依赖集合不变（那对耦合约定只跟 light 采样有关）。
 *
 * @param {Uint16Array} data section halo 视图
 * @param {Uint8Array|null} meta
 * @param {number} vx @param {number} vy @param {number} vz 发射格的 halo 视图坐标
 * @param {number} face 世界面 0-5
 * @param {number[]} v 顶点格内坐标（已按 orient 旋转）
 * @param {number[]|null} bmin @param {number[]|null} bmax 该 quad 的 bbox（整格面传 null）
 * @param {Uint8Array} occTable id*4+orient → 八分区掩码（opaque 方块为 0xFF）
 * @param {number[]} out 长度 ≥4 的复用缓冲（热路径不逐顶点分配）
 * @returns {number[]} 同一个 `out`
 */
function aoProbes(data, meta, vx, vy, vz, face, v, bmin, bmax, occTable, out) {
  const n = FACE_DIRS[face];
  // 法线轴 na（±X → 0，±Y → 1，±Z → 2）；切向 = 另外两个轴（升序）
  const na = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const t1 = na === 0 ? 1 : 0;
  const t2 = na === 2 ? 1 : 2;
  // 切向 ± ：整格面按 0.5（= 面中心），亚体素面按该 quad 的 bbox 中点。
  // 两者对整格面给出相同结果，故 bmin/bmax 为 null 时走更快的 0.5。
  const e1 = (bmin ? v[t1] >= (bmin[t1] + bmax[t1]) * 0.5 : v[t1] >= 0.5) ? 1 : -1;
  const e2 = (bmin ? v[t2] >= (bmin[t2] + bmax[t2]) * 0.5 : v[t2] >= 0.5) ? 1 : -1;
  // 三次采样。每个采样点 = v + 0.25*(n + ±e1·ê_t1 + ±e2·ê_t2)。
  // 用「切向轴单位向量的那一分量」把 e1/e2 折进逐轴增量，避免三次数组构造。
  const d1x = t1 === 0 ? e1 : 0, d1y = t1 === 1 ? e1 : 0, d1z = t1 === 2 ? e1 : 0;
  const d2x = t2 === 0 ? e2 : 0, d2y = t2 === 1 ? e2 : 0, d2z = t2 === 2 ? e2 : 0;
  for (let k = 0; k < 3; k++) {
    // k=0 → 只用 +e1（side1）；k=1 → 只用 +e2（side2）；k=2 → 两者都用（corner）
    const u1 = k === 1 ? -1 : 1;
    const u2 = k === 0 ? -1 : 1;
    const px = v[0] + 0.25 * (n[0] + u1 * d1x + u2 * d2x);
    const py = v[1] + 0.25 * (n[1] + u1 * d1y + u2 * d2y);
    const pz = v[2] + 0.25 * (n[2] + u1 * d1z + u2 * d2z);
    const gx = Math.floor(px), gy = Math.floor(py), gz = Math.floor(pz);
    const oct = (px - gx >= 0.5 ? 1 : 0) | (py - gy >= 0.5 ? 2 : 0) | (pz - gz >= 0.5 ? 4 : 0);
    const vi = viewIdx(vx + gx, vy + gy, vz + gz);
    const orient = meta ? (meta[vi] & 3) : 0;
    out[k] = (occTable[data[vi] * 4 + orient] >> oct) & 1;
  }
  // 第 4 样本：**法线正对格**本身的亚体素占用（只在下半格/上半格这类方块上非零）。
  // 为什么需要它：经典 3 样本的前提是「法线正对的邻格是空气」（否则该面会被面剔除）。
  // 台阶 `opaqueTable=0` → 邻居朝它的面**不会被剔除** → 这个前提被打破，而 3 样本
  // 只从邻格再往切向斜偏，永远采不到邻格本体 → 台阶给邻居的「衔接阴影」会漏。
  // 整格方块不受影响：正对格若 opaque 则面早已被剔除，走不到这里；即使走到，
  // 取的是「正对格中心那个子格」，对 0xFF 恒为 1 —— 但为守住零回归，显式跳过非亚体素格。
  {
    const vi = viewIdx(vx + n[0], vy + n[1], vz + n[2]);
    const orient = meta ? (meta[vi] & 3) : 0;
    const m = occTable[data[vi] * 4 + orient];
    if (m === 0 || m === 0xff) out[3] = 0;
    else {
      const oct = (n[0] < 0 ? 1 : 0) | (n[1] < 0 ? 2 : 0) | (n[2] < 0 ? 4 : 0);
      out[3] = (m >> oct) & 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 非立方体顶点模板（§4.3）：坐标逐格复刻 mc-lite ChunkConsolidation.js geomMap
// （几何定义）+ 实例原点块中心（+0.5）。quad = {v: 4 顶点, face, ds, uv?}；
// ds = 双面（mc-lite DoubleSide 材质，用双向绕线实现，保持单材质单通道）。
// ---------------------------------------------------------------------------

/** 轴对齐 cross（mc-lite buildCrossGeo/geoVine：两个正交平面）。
 *  顶点序必须与 FACE_VERTICES[face] 一致（按索引查 FACE_UVS），否则贴图横躺。 */
function crossQuads(width, y0, y1) {
  const w2 = width / 2;
  const a = 0.5 - w2, b = 0.5 + w2;
  return [
    // 朝 Z 平面：(x,y) 序 (0,0),(1,0),(1,1),(0,1) = FACE_VERTICES[4] 口径
    { v: [[a,y0,0.5],[b,y0,0.5],[b,y1,0.5],[a,y1,0.5]], face: 4, ds: true },
    // 朝 X 平面：(y,z) 序 (0,0),(1,0),(1,1),(0,1) = FACE_VERTICES[0] 口径
    { v: [[0.5,y0,a],[0.5,y1,a],[0.5,y1,b],[0.5,y0,b]], face: 0, ds: true },
  ];
}

/** 子格立方体 6 面（绕线/UV 与单位立方体同口径） */
function boxQuads(x0, y0, z0, x1, y1, z1) {
  const quads = [];
  for (let face = 0; face < 6; face++) {
    quads.push({
      v: FACE_VERTICES[face].map(([x, y, z]) => [
        x0 + x * (x1 - x0), y0 + y * (y1 - y0), z0 + z * (z1 - z0),
      ]),
      face,
      ds: false,
    });
  }
  return quads;
}

/** 8 段棱柱 + 上下盖（mc-lite CylinderGeometry(…, 8)：烟囱/吊灯绳） */
function prismQuads(cx, cz, r, y0, y1, segs = 8) {
  const quads = [];
  for (let i = 0; i < segs; i++) {
    const t0 = (i / segs) * Math.PI * 2, t1 = ((i + 1) / segs) * Math.PI * 2;
    const ax = cx + r * Math.sin(t0), az = cz + r * Math.cos(t0);
    const bx = cx + r * Math.sin(t1), bz = cz + r * Math.cos(t1);
    const uv = [[i / segs, 0], [(i + 1) / segs, 0], [(i + 1) / segs, 1], [i / segs, 1]];
    // 侧面（外法线，绕线已按径向叉乘核验）
    quads.push({ v: [[ax,y0,az],[bx,y0,bz],[bx,y1,bz],[ax,y1,az]], face: 4, ds: false, uv });
    // 顶盖（+Y）：中心 → b → a（绕线核验 sin(t0-t1)<0 需反向）
    quads.push({ v: [[cx,y1,cz],[bx,y1,bz],[ax,y1,az],[ax,y1,az]], face: 2, ds: false, uv });
    // 底盖（-Y）
    quads.push({ v: [[cx,y0,cz],[ax,y0,az],[bx,y0,bz],[bx,y0,bz]], face: 3, ds: false, uv });
  }
  return quads;
}

// ---------------------------------------------------------------------------
// 台阶族：盒列表 → quad + 八分区占用掩码（一份声明喂两个消费者，红线 1）
//
// **为什么台阶需要「八分区掩码」**：台阶是 `cullMode:"cutout"` 且未声明 `opaque`
// （`blocks-data.js`）→ `opaqueTable=0`，而 AO 的遮挡判据只读 `opaqueTable`。后果是台阶
// **既拿不到自己的凹角阴影**（旧口径只采整格邻居，台阶的 0.5 高度面不在采样范围
// 内），**也投不出阴影给邻居**。实测 HEAD 下孤立台阶 48 个顶点几乎全是 AO=3。
//
// 修法 = 把「这个采样点被遮挡吗」从「整格是否 opaque」换成「采样点所在的 1/2 子格是否被
// 该方块占据」。掩码 8 位，bit i 表示子格 (i&1, (i>>1)&1, (i>>2)&1) 被占据。
//
// **纳入范围只有台阶族**（下方 STEP_BOXES 的四项几何）。半砖（half_block /
// half_block_updown）与装饰几何（仙人掌/栏杆/花等）**不纳入**，逐位保持原样 ——
// 它们的「暗部」没有明确物理意义。
// ---------------------------------------------------------------------------
const STEP_BOXES = {
  // 下半全幅 + 上半 -X 半幅（mc-lite geoPlanksStep）
  planks_step: [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 0.5, 1, 1]],
  cobblestone_step: [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 0.5, 1, 1]],
  // 上半全幅 + 下半 +X 半幅（mc-lite geoCobblestoneStepUpdown）
  cobblestone_step_updown: [[0, 0.5, 0, 1, 1, 1], [0.5, 0, 0, 1, 0.5, 1]],
  // 上半全幅 + 下半 -X 半幅 —— `planks_step` 的**精确上下颠倒**（中世纪船 Epic）。
  //
  // ⚠️ **与 `cobblestone_step_updown` 刻意不同**：那个是「上下颠倒 + 水平镜像」（下半在 +X），
  // 本几何只做上下颠倒（下半仍在 -X）。这样 `planks_step` 与 `planks_step_updown` 在
  // **同一个 orient 下高侧方向相同**，只是竖直翻转 —— 映射 Minecraft stairs 的
  // `half=bottom/top` 时 facing→orient 表可以完全共用一份（红线 1 精神）。
  // 若复用 `cobblestone_step_updown`，top/bottom 两种台阶的 orient 表会差一个水平镜像，
  // 是「方向搞错」的高发源（用户明确要求「台阶方块有方向，别错了」）。
  planks_step_updown: [[0, 0.5, 0, 1, 1, 1], [0, 0, 0, 0.5, 0.5, 1]],
};

/** 盒列表 → 2×2×2 八分区占用掩码（取每格中心点是否落在任一盒内） */
function octantMaskOf(boxes) {
  let mask = 0;
  for (let i = 0; i < 8; i++) {
    const cx = (i & 1) ? 0.75 : 0.25;
    const cy = (i & 2) ? 0.75 : 0.25;
    const cz = (i & 4) ? 0.75 : 0.25;
    for (const [x0, y0, z0, x1, y1, z1] of boxes) {
      if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1 && cz >= z0 && cz <= z1) { mask |= 1 << i; break; }
    }
  }
  return mask;
}

/** 八分区位按 90° 步长绕 Y 轴旋转（与 rotateOffset 同一变换：o=1: (dx,dy,dz)→(dz,dy,-dx)） */
function rotateOctantBit(i, o) {
  const dx = (i & 1) ? 1 : -1;
  const dy = (i & 2) ? 1 : -1;
  const dz = (i & 4) ? 1 : -1;
  let rx = dx, rz = dz;
  if (o === 1) { rx = dz; rz = -dx; } else if (o === 2) { rx = -dx; rz = -dz; } else if (o === 3) { rx = -dz; rz = dx; }
  return (rx > 0 ? 1 : 0) | (dy > 0 ? 2 : 0) | (rz > 0 ? 4 : 0);
}

// 纳入亚体素 AO 的几何（= STEP_BOXES 的键）。**半砖与装饰几何刻意不在其中**：它们的
// 「暗部」没有明确物理意义（实测纳入仙人掌/栏杆会产生无意义暗块），逐位保持原样。
const SUBVOXEL_AO_GEOMS = new Set(Object.keys(STEP_BOXES));

/** 几何名 → [mask(orient 0..3)]；每格方块按自身 `meta & 3` 取一项 */
const STEP_MASKS = {};
for (const [geom, boxes] of Object.entries(STEP_BOXES)) {
  const m0 = octantMaskOf(boxes);
  STEP_MASKS[geom] = [0, 1, 2, 3].map((o) => {
    let out = 0;
    for (let i = 0; i < 8; i++) if ((m0 >> i) & 1) out |= 1 << rotateOctantBit(i, o);
    return out;
  });
}

const stepQuadsOf = (geom) => STEP_BOXES[geom].flatMap(([x0, y0, z0, x1, y1, z1]) => boxQuads(x0, y0, z0, x1, y1, z1));

/**
 * 八分区占用表：`id * 4 + orient` → 8 位掩码。opaque 方块恒 0xFF（整格，与旧口径等价），
 * 台阶族取 `STEP_MASKS`，其余方块 0（不参与亚体素 AO）。
 * 按 registry 缓存一次（registry 冻结后不变）—— 不进入逐 section 的热路径。
 */
const OCC_TABLE_CACHE = new WeakMap();
function octantOccupancyOf(registry) {
  let table = OCC_TABLE_CACHE.get(registry);
  if (table) return table;
  table = new Uint8Array(512 * 4);
  for (let id = 0; id < registry.count; id++) {
    const opaque = registry.opaqueTable[id] === 1;
    const masks = opaque ? null : STEP_MASKS[registry.geometryNameOf(id)];
    for (let o = 0; o < 4; o++) {
      table[id * 4 + o] = opaque ? 0xff : (masks ? masks[o] : 0);
    }
  }
  OCC_TABLE_CACHE.set(registry, table);
  return table;
}

const STEP_QUADS = stepQuadsOf('planks_step');

// 吊灯 UV 分区常量（§4.3 v1.22，有意偏离 mc-lite）：把绳与灯体的 UV 限制到贴图各自的
// 图案区，令「绳呈单色深灰、灯体发光暖黄、灯体四个面不含绳图案」。
// 区域边界按 **texel 中心**对齐（不是像素边界）：贴图的 fillRect(30,0,4,20) 填 col 30~33 /
// row 0~19，texel 中心在 30.5~33.5 / 0.5~19.5 → NearestFilter 下采样点落在纯色区内，
// 不会采到相邻背景 #aaa49a。灯体图案区同理取 col 18~45 / row 20~47。
// atlas 的 v 轴翻转（build-atlas.mjs:103 `v0 = 1-(shelfY+h)/SIZE`）→ canvas row r
// 对应 tile 局部 v = 1 - r/64。
const LAMP_ROPE_REGION = [30.5 / 64, 1 - 19.5 / 64, 33.5 / 64, 1 - 0.5 / 64];
const LAMP_BODY_REGION = [18.5 / 64, 1 - 47.5 / 64, 45.5 / 64, 1 - 20.5 / 64];

// export：背包图标烘焙（tools/bake-isometric-icons.mjs）复用此模板做等轴测投影——
// 形状的唯一权威在这里，图标不得有第二份几何定义（§4.5.4 v1.24，红线 1 精神）。
// 加 export 不改任何几何定义，不影响 buildSectionMesh 的消费路径。
export const TEMPLATES = {
  // 花/草：0.7×0.7 cross，y∈[-0.1,0.6]（geoFlower：中心偏移 -0.25）
  flower: crossQuads(0.7, -0.1, 0.6),
  // 矮草丛（v3.12）：0.805 宽 × 0.92 高 cross，y∈[-0.05,0.87]。
  //
  // ⚠️ **尺寸是按「实际草的 bbox」等比 +15% 定的，不是按 quad 尺寸**：
  //   · short_grass 贴图（double_plant_grass_carried）不透明 bbox x1..14 y0..15
  //     ⇒ 实际草宽 0.7×14/16 = **0.6125**、草高 0.7×16/16 = **0.700**
  //   · bush_grass 贴图（vanilla short_grass）bbox x0..15 y2..15（满宽、顶部空 2 行）
  //     ⇒ 实际草宽 0.805×16/16 = **0.805**、草高 0.92×14/16 = **0.805**
  //   ⇒ 草高 **+15%**、草宽 +31%（宽度差来自两张贴图的留白不同）。
  // 若按 quad 尺寸等比放大 15%（crossQuads(0.805,-0.115,0.69)），草高只 +0.6% ——
  // 几乎看不出，故那一档对「稍微更大」无效。判据见 test-bush-grass.js。
  // y0=-0.05：草底略入土（比 flower 的 -0.1 浅），防草浮空。
  'bush_grass': crossQuads(0.805, -0.05, 0.87),
  // 藤蔓：0.8 宽 × 1.0 高 cross，y∈[0,1] 落在格内。
  // 有意偏离 mc-lite：geoVine 局部 y[0,1] + 实例原点 +0.5 → 世界 y[0.5,1.5]，向上溢出
  // 半格（其源码注释「向上偏移0.5，使几何体从y=0到y=1」说的是局部坐标，误导）。本仓库改
  // 为贴合方块上下边界。详见 §4.3。
  vine: crossQuads(0.8, 0, 1),
  // 睡莲：0.8×0.8 水平 quad，y=-0.48（叶面落在块底之下半格）。
  // **为什么是 -0.48 而非 mc-lite 的 0.02 语义**：mc-lite 的 lilypad 是装饰实体
  // （EntityManager.js:412），实例原点 = `Math.floor(y)+0.5` = 块**中心**，几何 translate(0,-0.48)
  // → 叶面世界 y = -1.98，沉在整格水面顶面 -1.0 之下 0.98（mc-lite 自身即有此缺陷）。
  // 本仓库 lilypad 是体素方块、实例原点 = 块**底角**（0→1），故同一 -0.48 偏移得到
  // 「块底之下半格」。生成侧配合把 lilypad 放在水面格的上一格（apply.js）→ 叶面
  // (SEA_Y+1)-0.48 = -1.48，恰好高出下沉后的暴露水面顶面 (SEA_Y+1)-0.5 = -1.50 两厘米
  // → 紧贴水面、不沉水。陆地 lilypad（jungle_pyramid 台阶顶面 y=1.50）同口径贴合：叶面 1.52。
  // 详见 §4.3（有意偏离 mc-lite 第 ④ 项）。
  // (x,z) 序 (0,1),(1,1),(1,0),(0,0) = FACE_VERTICES[2] 口径（缺口朝向与 mc-lite 一致）
  lilypad: [{ v: [[0.1,-0.48,0.9],[0.9,-0.48,0.9],[0.9,-0.48,0.1],[0.1,-0.48,0.1]], face: 2, ds: true }],
  // 轨道（原版 rail 语义，2026-12-04）：**零厚度水平片贴在方块顶面之上 1/16 格**。
  //
  // 权威：原版 `blocks_models.json` 的 `rail_flat.elements[0]` = `from [0,1,0] to [16,1,16]`
  // （只有 up/down 两个面）⇒ y 恒 1/16、满格幅、无侧面。
  // 设计稿：docs/superpowers/specs/2026-12-04-rail-attach-simplified-design.md §2.4
  //
  // ⚠️ **顶点序照 `FACE_VERTICES[2]`（+Y 面）**：(x,z) 序 (0,1),(1,1),(1,0),(0,0)，
  //   否则贴图横躺（ladder / lilypad 注释里记的同一条坑）。
  // ⚠️ `ds:true` 双面：从下方（如挖开支撑方块后）也要可见。
  // ⚠️ **满格水平片的几何旋转不变** ⇒ 6 档形态全靠 **UV 随 orient 转**产出，
  //   不是靠几何变形。故 orient 映射**只能用真实 mesher 实测反解**（见 rail-shape.js），
  //   照抄原版 blockstate 的 y 值会把 SW/NE 弄反（实测：本仓 rotateOffset 与原版 y 转向相反）。
  rail: [{ v: [[0,1/16,1],[1,1/16,1],[1,1/16,0],[0,1/16,0]], face: 2, ds: true }],
  // 转角轨道：**几何与直轨逐位相同**（原版 `rail_curved` 与 `rail_flat` 的 elements 实测一致），
  // 只有贴图不同（rail_corner 的连接边是「贴图底 + 贴图右」）。
  rail_corner: [{ v: [[0,1/16,1],[1,1/16,1],[1,1/16,0],[0,1/16,0]], face: 2, ds: true }],
  // 仙人掌：主干 0.65² + 四侧枝（geoCactus 逐盒复刻）
  cactus: [
    ...boxQuads(0.175, 0, 0.175, 0.825, 1, 0.825),
    ...boxQuads(-0.025, 0.475, 0.375, 0.225, 0.725, 0.625),
    ...boxQuads(-0.025, 0.65, 0.375, 0.225, 1.05, 0.625),
    ...boxQuads(0.775, 0.275, 0.375, 1.025, 0.525, 0.625),
    ...boxQuads(0.775, 0.45, 0.375, 1.025, 0.75, 0.625),
  ],
  // 烟囱：r=0.15 高 2 棱柱（geoChimney：块中心 ±1）
  chimney: prismQuads(0.5, 0.5, 0.15, -0.5, 1.5),
  // 栏杆：中柱 0.5² + 东/北把手（geoHandrail）
  handrail: [
    ...boxQuads(0.25, 0, 0.25, 0.75, 1, 0.75),
    ...boxQuads(0.625, 0.775, 0.425, 1.125, 0.925, 0.575),
    ...boxQuads(0.425, 0.775, 0.625, 0.575, 0.925, 1.125),
  ],
  // 栏杆 A：柱 0.3² + 全长 X 横杆（geoHandrailA）
  handrailA: [
    ...boxQuads(0.35, 0, 0.35, 0.65, 1, 0.65),
    ...boxQuads(0, 0.775, 0.425, 1, 0.925, 0.575),
  ],
  // 栏杆 B：柱 0.3² + Z 横杆 0.5 长（geoHandrailB）
  handrailB: [
    ...boxQuads(0.35, 0, 0.35, 0.65, 1, 0.65),
    ...boxQuads(0.425, 0.775, 0.25, 0.575, 0.925, 0.75),
  ],
  vertical_pillar: boxQuads(0.35, 0, 0.35, 0.65, 1, 0.65),
  horizontal_pillar: boxQuads(0, 0.35, 0.35, 1, 0.65, 0.65),
  planks_step: STEP_QUADS,
  cobblestone_step: stepQuadsOf('cobblestone_step'),
  cobblestone_step_updown: stepQuadsOf('cobblestone_step_updown'),
  planks_step_updown: stepQuadsOf('planks_step_updown'),
  // 半高块（床）：1×0.5×1 底贴块底（geoHalfBlock）
  half_block: boxQuads(0, 0, 0, 1, 0.5, 1),
  // 倒置半高块（中世纪船 Epic）：1×0.5×1 **顶贴块顶**。
  // 承载 Minecraft `slab[type=top]` 与 `trapdoor[half=top]`（船体曲线 / 舱口盖）。
  // ⚠️ **刻意不进 `STEP_BOXES`**：半砖的「暗部」没有明确物理意义（与 `half_block` 同口径，
  // 见上方 SUBVOXEL_AO_GEOMS 注释），纳入只会产生无意义暗块。
  half_block_updown: boxQuads(0, 0.5, 0, 1, 1, 1),
  // 吊灯：细绳八段棱柱 + 灯体 0.3³（几何逐格复刻 geoHangingLamp，坐标未变）
  // 绳逐格复刻 CylinderGeometry(0.015, 0.015, 0.4, 8) + translate(0,0.3,0)：局部
  // y[0.1,0.5] → 格内 y[0.6,1.0]，块中心 (0.5,0.5) 为轴。
  //
  // **UV 与自发光按部件分区（§4.3 v1.22，有意偏离 mc-lite）**：mc-lite 两个几何 UV 实测
  // 均为 u/v∈[0,1] 全幅（都采样整张贴图 → 灯面含绳图案、绳含灯体图案），且
  // emissive 加项把绳的深色冲淡到与灯体同亮。本仓库改为分区采样 + 逐部件自发光：
  //   绳   → uvRegion 绳图案区（单色 #333333）+ em:false（不吃 emissive → 保持深灰）
  //   灯体 → uvRegion 灯体图案区（不含绳图案）+ em:true（吃 emissive → 发光暖黄）
  hanging_lamp: [
    ...prismQuads(0.5, 0.5, 0.015, 0.6, 1.0)
      .map((q) => ({ ...q, uvRegion: LAMP_ROPE_REGION, em: false })),
    ...boxQuads(0.35, 0.35, 0.35, 0.65, 0.65, 0.65)
      .map((q) => ({ ...q, uvRegion: LAMP_BODY_REGION, em: true })),
  ],

};

// ---- native_ 两个新几何（批次一，2026-11-29）----
//
// 火把：细柱 x,z ∈ [7/16, 9/16]、y ∈ [0, 10/16]（上游 mesher.js case 'torch'）。
// 6 面 = 24 顶点。贴图本身就是「中间一条竖柄 + 顶部火焰」的 16×16，
// 故侧面取整张图的中窄条（x 7..9）、顶面取火焰那两行（y 6..8，见下）。
// ⚠️ uvRegion 的 v 轴是 **1 - y/16**（atlas 的 flipY 口径，照 LAMP_* 同手法）。
// 写在 TEMPLATES 字面量**之后**：两个 REGION 常量声明靠后，对象字面量里引用会拿 undefined。
//
// ## 贴图已迁到原版（2026-12-05）
//
// 源图 = `assets/native-blocks/src/torch.png`（vanilla `block/torch`，1.21.11，逐字节搬）。
// 实测原版贴图只有 **x ∈ {7,8} 两列**、**y ∈ 6..15 十行**不透明：
//   y=6  #ffd800 / #ff8f00（火焰下沿）
//   y=7  #ffff97 / #ffffff（火焰亮芯）
//   y=8..15 木柄（#9f7f50 / #6d5736 系）
// ⇒ 侧面取 **x 7..9 / y 6..16**（与原版 `template_torch` 的 `uv [7,6,9,16]` 同口径），
//   顶面取火焰那两行 **y 6..8**（原版 `uv [7,6,9,8]`）——旧程序化贴图的火焰在 y 3..6，
//   迁到原版后必须同步改 region，否则顶面采到全透明行 ⇒ 顶面不可见（静默失效）。

// 火把贴图的子区域（tile 内归一化，v = 1 - y/16）。
// 三档逐项对应 vanilla `template_torch` 的 faces uv（1.21.11 实测）：
//   侧面 north/east/south/west = uv [7, 6, 9, 16]  → 整条柄 + 火焰
//   顶面 up                    = uv [7, 6, 9, 8]   → 火焰两行
//   底面 down                  = uv [7, 13, 9, 15] → 柄底两行（木色）
const TORCH_SIDE_REGION = [7 / 16, 1 - 16 / 16, 9 / 16, 1 - 6 / 16];
const TORCH_TOP_REGION = [7 / 16, 1 - 8 / 16, 9 / 16, 1 - 6 / 16];
const TORCH_BOTTOM_REGION = [7 / 16, 1 - 15 / 16, 9 / 16, 1 - 13 / 16];

/**
 * 火把贴图的面 region。
 *
 * ☠️ **底面必须单独一档**（不能走侧面 region）：侧面 region 含火焰行（y 6..7），
 *   而火把底端是木柄。原版 `template_torch` 的 down 面用的是 `uv [7,13,9,15]`。
 *   贴墙档尤其明显 —— 斜插后底面朝外下方，玩家看得见，采错会看到火焰色。
 */
function torchRegions(quads) {
  return quads.map((q) => ({
    ...q,
    uvRegion: q.face === 2 ? TORCH_TOP_REGION : q.face === 3 ? TORCH_BOTTOM_REGION : TORCH_SIDE_REGION,
  }));
}

// 火把（**立地档**，meta=0）：细柱 6 面（侧面取柄部窄条、顶面取火焰）。
// 直接写进 TEMPLATES 而不是在上方对象字面量里算 —— 常量声明顺序靠后。
TEMPLATES.torch = torchRegions(boxQuads(7 / 16, 0, 7 / 16, 9 / 16, 10 / 16, 9 / 16));

// 火把（**贴墙档**，meta=1..4）：**斜插**，倾角 22.5°（2026-12-05 迁自 vanilla）。
//
// 权威：`minecraft-assets-1/data/1.21.11/blocks_models.json` 的 `template_torch_wall`：
//   element `from [-1, 3.5, 7] → to [1, 13.5, 9]`
//   rotation `{ origin: [0, 3.5, 8], axis: 'z', angle: -22.5 }`
// 照原版旋转公式实算（16 分格 → 格内 0..1），**基准档 = 墙在 −x 侧**（与原版
// `facing=east` 的 y=0 档同向）：底部中心 x=0（柄根钉在墙面）、顶部中心 x=+0.2392。
//   bbox: x ∈ [−0.0577, +0.2969]  y ∈ [0.1948, 0.8201]  z ∈ [0.4375, 0.5625]
// ⚠️ **顶部朝远离墙的方向倾斜**（不是钻进墙）。柄根有 1/16（0.0577 格）嵌进墙面那格，
//   火焰那端外伸 0.2969 格 —— 与 cactus(1.05) / handrail(1.125) 同属「几何越出本格」，
//   碰撞侧由 physics 的 `CELL_PAD` 扫描带覆盖（mesher 不做面剔除，无越界剔面问题）。
// ⚠️ **只定义这一档基准**（墙在 −x），其余三面由既有 orient 旋转路径产出
//   （照 ladder 手法，不写第二份旋转公式 —— 红线 1）。orient 映射见 `ATTACH_ORIENT.torch`。
// ⚠️ `ds:false`：细柱是闭合六面体，与立地档同口径。
//
// ☠️ **绕线与 UV 角点序必须由 `boxQuads` 派生，不得手写 quad 下标**：
//   初版手推 8 角下标（bit 编码写错成 bit1=y/bit2=z，实为 bit1=z/bit2=y），
//   **6 个面的绕线全部与 `boxQuads` 口径不符** —— 面的朝向与 `FACE_UVS` 角点对应全乱，
//   而面数/顶点数/bbox 三项数值判据全绿（静默失效）。改为「先用 boxQuads 生成未旋转六面体，
//   再逐顶点绕 z 轴旋转」后，绕线权威仍只有 boxQuads 一份。
TEMPLATES.wall_torch = (() => {
  const [ox, oy] = [0 / 16, 3.5 / 16];
  const ang = (-22.5 * Math.PI) / 180;
  const c = Math.cos(ang), s = Math.sin(ang);
  return torchRegions(
    boxQuads(-1 / 16, 3.5 / 16, 7 / 16, 1 / 16, 13.5 / 16, 9 / 16).map((q) => ({
      ...q,
      v: q.v.map(([x, y, z]) => {
        const dx = x - ox, dy = y - oy;
        return [ox + dx * c - dy * s, oy + dx * s + dy * c, z];
      }),
    })),
  );
})();

// 薄雪层：1/8 高整幅（上游 `sh = 0.125`）。6 面 = 24 顶点。
// 侧面取贴图底部两行（y 14..16），否则薄层侧面会拉伸出整张雪图的纹理。
const SNOW_SIDE_REGION = [0, 1 - 16 / 16, 1, 1 - 14 / 16];
TEMPLATES.snow_layer = boxQuads(0, 0, 0, 1, 0.125, 1)
  .map((q) => ({ ...q, uvRegion: (q.face === 2 || q.face === 3) ? undefined : SNOW_SIDE_REGION }));

// 梯子：**单片贴墙**，距墙 1/16（上游 mesher.js case 'ladder' 的 `off = 1/16`）。
//
// ☠️ **为什么不能用 `vine`**（用户 2026-11-29 实玩报告「实现成类似枯草方块」）：
//   `vine = crossQuads(0.8,0,1)` 是 **2 片交叉、x/z ∈ [0.1,0.9] 居中**，与 flower 同族。
//   实测：quad 数 2、spanX=0.8、spanZ=0.8 ⇒ 根本不贴任何墙面。
//   支撑规则 `native_ladder:'wall'` 本就是对的，**错的是渲染几何没跟着 meta 走**。
//
// 只定义 **meta 0（贴 +x 墙）** 一档基准，其余三档由既有 orientation 旋转路径产出
// （与台阶/栏杆同手法，不写第二份旋转公式 —— 红线 1）。
// ⚠️ 顶点序照 `FACE_VERTICES[0]`（+X 面）：(y,z) 序 (0,0),(1,0),(1,1),(0,1)，
//   否则贴图横躺（crossQuads 注释里记的同一条坑）。x 恒为 15/16。
// ⚠️ `ds:true` 双面：玩家从墙外侧看过来也要可见（上游 emitQuad 末参 true 同口径）。
TEMPLATES.ladder = [
  { v: [[15 / 16, 0, 0], [15 / 16, 1, 0], [15 / 16, 1, 1], [15 / 16, 0, 1]], face: 0, ds: true },
];

// ---- 栅栏（神秘祭坛 Epic，2026-12-02）----
//
// 权威：docs/superpowers/specs/2026-12-02-mystical-site-port-design.md §4.1 / §4.2
//
// ☠️ **为什么不能用四朝向直杆**：上游 56 格栅栏有 **6 种连接形态**
//   （东西直杆 22 / 南北直杆 20 / 单端 5+5 / 转角 2 / 孤柱 2），
//   其中转角 + 孤柱 + 单端 共 **14 格（25%）** 在四朝向方案下形态错（反目标 A4）。
//   ⇒ 形态由 **meta 的四个连接位**表达，而不是 orient。
//
// ☠️ **位布局避开低 2 位**：低 2 位是全仓既有 orient 语义（台阶/梯子/床/栏杆），
//   占它会让那些方块静默旋转。栅栏 `orientationModes:0` ⇒ 放置期不写低位。
//
// 尺寸照 MC 原版 fence_post / fence_side：中柱 4/16 宽（x,z ∈ [6/16,10/16]）全高，
// 横臂 2/16 宽、两道（y ∈ [12/16,15/16] 与 [6/16,9/16]），从柱边伸到格边界。

/** 栅栏连接位（meta 位掩码）。**唯一权威** —— 烘焙侧与单测均从此导入。 */
export const FENCE_CONN = Object.freeze({
  north: 1 << 2,   // −z
  east: 1 << 3,    // +x
  south: 1 << 4,   // +z
  west: 1 << 5,    // −x
});

const FENCE_POST_LO = 6 / 16, FENCE_POST_HI = 10 / 16;
const FENCE_ARM_LO = 7 / 16, FENCE_ARM_HI = 9 / 16;
const FENCE_RAILS = [[12 / 16, 15 / 16], [6 / 16, 9 / 16]];

/**
 * 按连接掩码造栅栏 quad。
 *
 * ☠️ **臂只向有连接的那一侧伸**：单端形态下对侧必须保持中柱边界，
//    否则端柱会长成全长直杆（上游 10 格单端全错）。
 * @param {number} mask meta 的 bit2~5
 * @returns {Array} quad 列表（中柱 6 面 + 每侧每道横臂 6 面）
 */
function fenceQuads(mask) {
  const quads = [...boxQuads(FENCE_POST_LO, 0, FENCE_POST_LO, FENCE_POST_HI, 1, FENCE_POST_HI)];
  for (const [y0, y1] of FENCE_RAILS) {
    if (mask & FENCE_CONN.north) quads.push(...boxQuads(FENCE_ARM_LO, y0, 0, FENCE_ARM_HI, y1, FENCE_POST_LO));
    if (mask & FENCE_CONN.south) quads.push(...boxQuads(FENCE_ARM_LO, y0, FENCE_POST_HI, FENCE_ARM_HI, y1, 1));
    if (mask & FENCE_CONN.west) quads.push(...boxQuads(0, y0, FENCE_ARM_LO, FENCE_POST_LO, y1, FENCE_ARM_HI));
    if (mask & FENCE_CONN.east) quads.push(...boxQuads(FENCE_POST_HI, y0, FENCE_ARM_LO, 1, y1, FENCE_ARM_HI));
  }
  return quads;
}

/** 16 种掩码组合的 quad 缓存（构造一次，不进热路径）。 */
const FENCE_QUADS = Array.from({ length: 16 }, (_, m) => fenceQuads(m << 2));

/**
 * 模板默认档（掩码 0 = 孤柱）。
 *
 * ☠️ **它只是碰撞/图标的兑底档**：真实渲染走 `FENCE_QUADS[mask]`（见 buildSectionMesh）。
 * 碰撞取孤柱是保守方向（玩家不会穿过横臂，但也不会被不存在的臂拦住）。
 */
TEMPLATES.fence = FENCE_QUADS[0];

// ---------------------------------------------------------------------------
// 连接掩码族（墙 / 铁栏杆）—— 与 fence 同构：形态由 meta 的 bit2~5 表达，不走 orient
//
// 来源：MineColonies cornerguard（石砖角楼，2026-12-07）。
// 尺寸权威：原版 `blocks_models.json` 的 `template_wall_post/_side` 与 `iron_bars_*`
// （实测取 `elements`，不凭直觉）：
//   · `template_wall_post`  = [4,0,4]→[12,16,12]   中柱 8/16 见方、全高
//   · `template_wall_side`  = [5,0,0]→[11,14,8]    臂 6/16 宽、**14/16 高**（比柱矮 2/16）
//   · `iron_bars_post`      = 4 个零厚度面，x∈[8] / z∈[8]（十字薄片）
//   · `iron_bars_side`      = [8,0,0]→[8,16,8] 零厚度面 + [7,0,0]→[9,16,7] 端面
//
// ⚠️ **原版 wall 臂是 14/16 高（不是 1）**：照 fence 的全高臂会让墙变成一根等高方梁，
//   垛口的「柱高臂矮」台阶感就没了（camp 分支的 `wall` 几何是 0.3 柱 + 0.5 压顶，
//   与原版 `template_wall_post` 的 8/16 柱不同 —— 本仓取**原版**尺寸）。
//
// ⚠️ **铁栏杆不做原版那套零厚度面**：零厚度 quad 的绕线/UV 角点序极易写反
//   （`wall_torch` 的手写 quad 下标已经踩过一次），且两面法线相反的零厚度面在
//   本仓的 AO/光照路径上与实心盒不等价。改用 2/16 厚（0.125）的 `boxQuads` 竖条，
//   观感与原版一致（铁条本来就是 2px 宽），绕线权威仍只有 `boxQuads` 一份。
// ---------------------------------------------------------------------------

/** 墙：柱 [4,12]² 全高；臂 6/16 宽（[5,11]）× **14/16 高**。 */
const WALL_POST_LO = 4 / 16, WALL_POST_HI = 12 / 16;
const WALL_ARM_LO = 5 / 16, WALL_ARM_HI = 11 / 16;
const WALL_ARM_TOP = 14 / 16;

/** 铁栏杆：中柱 2/16 见方；竖条 2/16 宽、全高，沿连接方向伸到格边界。 */
const BARS_POST_LO = 7 / 16, BARS_POST_HI = 9 / 16;
/** 铁栏杆竖条的间距（格内 0..1）。原版贴图是 4 根竖条（x 2..3 / 6..7 / 10..11 / 14..15）。 */
const BARS_BARS = [[2 / 16, 4 / 16], [6 / 16, 8 / 16], [10 / 16, 12 / 16], [14 / 16, 16 / 16]];

/**
 * 按连接掩码造墙 quad。
 *
 * ☠️ **臂只向有连接的那一侧伸**（同 fenceQuads 的理由）：单端形态下对侧必须保持中柱边界。
 * @param {number} mask meta 的 bit2~5
 */
function wallQuads(mask) {
  const quads = [...boxQuads(WALL_POST_LO, 0, WALL_POST_LO, WALL_POST_HI, 1, WALL_POST_HI)];
  if (mask & FENCE_CONN.north) quads.push(...boxQuads(WALL_ARM_LO, 0, 0, WALL_ARM_HI, WALL_ARM_TOP, WALL_POST_LO));
  if (mask & FENCE_CONN.south) quads.push(...boxQuads(WALL_ARM_LO, 0, WALL_POST_HI, WALL_ARM_HI, WALL_ARM_TOP, 1));
  if (mask & FENCE_CONN.west) quads.push(...boxQuads(0, 0, WALL_ARM_LO, WALL_POST_LO, WALL_ARM_TOP, WALL_ARM_HI));
  if (mask & FENCE_CONN.east) quads.push(...boxQuads(WALL_POST_HI, 0, WALL_ARM_LO, 1, WALL_ARM_TOP, WALL_ARM_HI));
  return quads;
}

/**
 * 按连接掩码造铁栏杆 quad。
 *
 * ⚠️ **竖条数量取「该侧真实跨度」**：只向有连接的那一侧铺条 —— 孤柱档只有中柱，
 *   单端档只在那一侧铺 4 根，与原版 `iron_bars_cap`（单端）语义一致。
 * @param {number} mask meta 的 bit2~5
 */
function barsQuads(mask) {
  const quads = [...boxQuads(BARS_POST_LO, 0, BARS_POST_LO, BARS_POST_HI, 1, BARS_POST_HI)];
  for (const [lo, hi] of BARS_BARS) {
    // 沿 Z 伸（north/south）：条在 x 方向占 [lo,hi]，z 从格边到中柱
    if (mask & FENCE_CONN.north) quads.push(...boxQuads(lo, 0, 0, hi, 1, BARS_POST_LO));
    if (mask & FENCE_CONN.south) quads.push(...boxQuads(lo, 0, BARS_POST_HI, hi, 1, 1));
    // 沿 X 伸（east/west）：条在 z 方向占 [lo,hi]
    if (mask & FENCE_CONN.west) quads.push(...boxQuads(0, 0, lo, BARS_POST_LO, 1, hi));
    if (mask & FENCE_CONN.east) quads.push(...boxQuads(BARS_POST_HI, 0, lo, 1, 1, hi));
  }
  return quads;
}

const WALL_QUADS = Array.from({ length: 16 }, (_, m) => wallQuads(m << 2));
const BARS_QUADS = Array.from({ length: 16 }, (_, m) => barsQuads(m << 2));

// 玻璃板（末地城 2026-12-16）：与 bars 同构的连接掩码族，但每侧是一整片 2/16 厚薄板
// （原版 stained_glass_pane 是片不是格栅）。仍用 `boxQuads` 保持绕线/UV 唯一权威。
const PANE_LO = 7 / 16, PANE_HI = 9 / 16;
function paneQuads(mask) {
  const quads = [...boxQuads(PANE_LO, 0, PANE_LO, PANE_HI, 1, PANE_HI)];
  if (mask & FENCE_CONN.north) quads.push(...boxQuads(PANE_LO, 0, 0, PANE_HI, 1, PANE_LO));
  if (mask & FENCE_CONN.south) quads.push(...boxQuads(PANE_LO, 0, PANE_HI, PANE_HI, 1, 1));
  if (mask & FENCE_CONN.west) quads.push(...boxQuads(0, 0, PANE_LO, PANE_LO, 1, PANE_HI));
  if (mask & FENCE_CONN.east) quads.push(...boxQuads(PANE_HI, 0, PANE_LO, 1, 1, PANE_HI));
  return quads;
}
const PANE_QUADS = Array.from({ length: 16 }, (_, m) => paneQuads(m << 2));

// ---------------------------------------------------------------------------
// 引线（开关引线网络，2026-12-16）—— 连接掩码族的**水平薄片**版 + 上下爬台阶竖片
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §3
//
// ☠️ 掩码格式（2026-12-16 垂直爬升改）：**每水平方向 2 位**（0 NONE / 1 SIDE / 2 UP），
//   共 8 位 = meta 全字节（`POWER_WIRE_SHIFT` 来自 power-network.js，唯一权威）。
//   与 fence/wall/bars 的 4 位掩码（bit2~5）**不同**，原 16 档 4 位方案已废。
// 形状：
//   · 中心方片（x,z∈[4/16,12/16]）贴顶面 y=1/16；
//   · SIDE = 该侧水平臂（从格边到中心片边缘）；
//   · UP   = 该侧**竖片**（从中心片边缘直上到方块顶面）、与另一层线对接。
// ⚠️ 顶点序照 `FACE_VERTICES[2]`（+Y）与前次实现一致。
const POWER_WIRE_Y = 1 / 16;
const POWER_WIRE_CENTER_LO = 4 / 16;
const POWER_WIRE_CENTER_HI = 12 / 16;

/** 双面水平 quad（+Y 面顶点序）—— 给定 (x0,x1,z0,z1) 与逐顶点 uv 回调。 */
function flatPowerQuad(x0, z0, x1, z1, uvOf) {
  // 顶点序：(x0,z1) (x1,z1) (x1,z0) (x0,z0) —— 同 FACE_VERTICES[2]
  const pts = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
  return {
    v: pts.map(([x, z]) => [x, POWER_WIRE_Y, z]),
    face: 2,
    ds: true,
    uv: pts.map(([x, z]) => uvOf(x, z)),
  };
}

/** 竖直爬坡片（face 按方向定；ds 双面）。对齐原版 `redstone_dust_up` y∈[0,1]。 */
function verticalPowerQuad(p0, p1, face) {
  // p0/p1 给出平面的两个底角 (x,z)；顶点序：底0 底1 顶1 顶0
  return {
    v: [
      [p0[0], 0, p0[1]],
      [p1[0], 0, p1[1]],
      [p1[0], 1, p1[1]],
      [p0[0], 1, p0[1]],
    ],
    face,
    ds: true,
    uv: [[0, 1], [1, 1], [1, 0], [0, 0]],
  };
}

/**
 * 按 8 位三态掩码造引线 quad。
 * @param {number} mask 0..255（每方向 2 位，`POWER_WIRE_SHIFT`）
 *
 * 形状对齐原版 `blocks_states.json` 的 `redstone_wire` multipart：
 *   · SIDE = 水平臂（`redstone_dust_side`）＋中心片；
 *   · UP   = 水平臂 **＋** 格边竖片（`redstone_dust_up`，全高贴格边 0.25/16 处）
 *            —— UP 态原版 multipart 同时应用 `side` 与 `up` 两个模型。
 */
function powerWireQuads(mask) {
  const quads = [];
  // 中心方片：采样贴图中心 [0.25,0.75]²（含圆点 + 线交汇）
  quads.push(flatPowerQuad(POWER_WIRE_CENTER_LO, POWER_WIRE_CENTER_LO,
    POWER_WIRE_CENTER_HI, POWER_WIRE_CENTER_HI,
    (x, z) => [x, 1 - z]));
  const stateOf = (shift) => (mask >> shift) & 3;
  // 南北向
  for (const [shift, side, face] of [[POWER_WIRE_SHIFT.north, 'north', 5], [POWER_WIRE_SHIFT.south, 'south', 4]]) {
    const st = stateOf(shift);
    if (st === 0) continue;
    if (side === 'north') quads.push(flatPowerQuad(0, 0, 1, POWER_WIRE_CENTER_LO, (x, z) => [x, 1 - z]));
    else quads.push(flatPowerQuad(0, POWER_WIRE_CENTER_HI, 1, 1, (x, z) => [x, 1 - z]));
    if (st === WIRE_STATE.UP) {
      const z = side === 'north' ? 0.25 / 16 : 1 - 0.25 / 16;
      quads.push(verticalPowerQuad([0, z], [1, z], face));
    }
  }
  // 东西向
  for (const [shift, side, face] of [[POWER_WIRE_SHIFT.west, 'west', 1], [POWER_WIRE_SHIFT.east, 'east', 0]]) {
    const st = stateOf(shift);
    if (st === 0) continue;
    if (side === 'west') quads.push(flatPowerQuad(0, 0, POWER_WIRE_CENTER_LO, 1, (x, z) => [z, x]));
    else quads.push(flatPowerQuad(POWER_WIRE_CENTER_HI, 0, 1, 1, (x, z) => [z, x]));
    if (st === WIRE_STATE.UP) {
      const x = side === 'west' ? 0.25 / 16 : 1 - 0.25 / 16;
      quads.push(verticalPowerQuad([x, 0], [x, 1], face));
    }
  }
  return quads;
}

const POWER_WIRE_QUADS = Array.from({ length: 256 }, (_, m) => powerWireQuads(m));

// ---------------------------------------------------------------------------
// 贴墙引线（2026-12-17，用户「导电线还是不能放置到方块的侧面」）
//
// 竖直贴墙薄片（像梯子一样贴墙，但带中心片 + 墙平面内四向臂）：
//   meta 低 2 位 = 墙方向下标（WALL_DIRS：0=+x 1=−x 2=+z 3=−z，同梯子）；
//   meta bit2~5 = 4 位墙面连接掩码（WALL_WIRE_CONN：up/down/pos/neg）。
// 64 档 = 4 方向 × 16 掩码，索引 = (dir << 4) | mask。
// 贴墙平面距墙 1/16（同梯子 `off = 1/16`）。
// （墙在 +x 时平面 x=15/16；墙在 −x 时 x=1/16；墙在 +z 时 z=15/16；墙在 −z 时 z=1/16）
const WALL_WIRE_T0 = 4 / 16;
const WALL_WIRE_T1 = 12 / 16;

/** 墙方向 + 切向坐标 t（0..1，指向 WALL_WIRE_POS_DIR）+ 高度 y → 格内坐标。 */
function wallWirePoint(dir, t, y) {
  switch (dir) {
    case 0: return [15 / 16, y, t];        // 墙在 +x，切向 +z
    case 1: return [1 / 16, y, 1 - t];     // 墙在 −x，切向 −z
    case 2: return [t, y, 15 / 16];        // 墙在 +z，切向 +x
    default: return [1 - t, y, 1 / 16];    // 墙在 −z，切向 −x
  }
}

/** 贴墙平面内一个矩形 quad（t∈[t0,t1], y∈[y0,y1]）。 */
function wallPowerQuad(dir, t0, t1, y0, y1) {
  const pts = [[t0, y0], [t1, y0], [t1, y1], [t0, y1]];
  return {
    v: pts.map(([t, y]) => wallWirePoint(dir, t, y)),
    face: 0,
    ds: true,
    uv: pts.map(([t, y]) => [t, 1 - y]),
  };
}

function wallPowerWireQuads(dir, mask) {
  const quads = [];
  quads.push(wallPowerQuad(dir, WALL_WIRE_T0, WALL_WIRE_T1, WALL_WIRE_T0, WALL_WIRE_T1));
  if (mask & WALL_WIRE_CONN.up) quads.push(wallPowerQuad(dir, 0, 1, WALL_WIRE_T1, 1));
  if (mask & WALL_WIRE_CONN.down) quads.push(wallPowerQuad(dir, 0, 1, 0, WALL_WIRE_T0));
  if (mask & WALL_WIRE_CONN.pos) quads.push(wallPowerQuad(dir, WALL_WIRE_T1, 1, 0, 1));
  if (mask & WALL_WIRE_CONN.neg) quads.push(wallPowerQuad(dir, 0, WALL_WIRE_T0, 0, 1));
  return quads;
}

const WALL_WIRE_QUADS = Array.from({ length: 64 }, (_, i) => {
  const dir = (i >> 4) & 3;
  const mask = i & 0xF;
  return wallPowerWireQuads(dir, mask);
});

/** 连接掩码族几何 → 掩码缓存（buildSectionMesh 消费；模板默认档只是图标/碰撞兑底）。 */
export const CONN_QUADS = Object.freeze({
  fence: FENCE_QUADS, wall: WALL_QUADS, bars: BARS_QUADS, pane: PANE_QUADS,
  power_wire: POWER_WIRE_QUADS, power_wire_wall: WALL_WIRE_QUADS,
});

TEMPLATES.wall = WALL_QUADS[0];
TEMPLATES.bars = BARS_QUADS[0];
TEMPLATES.pane = PANE_QUADS[0];
TEMPLATES.power_wire = POWER_WIRE_QUADS[0];
TEMPLATES.power_wire_wall = WALL_WIRE_QUADS[0];

// ---------------------------------------------------------------------------
// 开关（2026-12-16 用户第二轮修订）—— **立体凸出的把手**（不是贴在面上的贴图）
//
// 用户：「我要的是把手，凸出来的一个把手，凸出来朝上是关，朝下一扳就扳下来了，
//   就变成朝下了呀，把手一头要伸进方块，一头露出方块。不是贴图的样子」
//
// 形状 = 圆石立方体（boxQuads 6 面，贴图走 faces-data = 'Cobblestone'）
//   + 一根 **斜置立体杆**（从 +Z 南面伸出格对，根插在方块内）：
//     · 杆身：x∈[7/16,9/16]（2/16 宽）、厚 2/16；z 从 0.50（方块内）到 1.16；
//     · 扳手头：横向加宽到 6/16（x∈[5/16,11/16]）+ U 形开口两爪（z 1.30..1.42）；
//     · 轴心 (y=0.5, z=0.72)，绕 X 轴旋转：关态 −35°（斜向上）/ 开态 +35°（斜向下）。
//     · 实测包盒：关态 y∈[0.32,0.95] z≤1.33；开态 y∈[0.05,0.68]。头尾都不出 [0,1] y。
//   · 把手四个盒子的贴图走部件级 `q.tile`（power_switch_off / power_switch_on，后者染红）。
// ☠️ **非 box 几何必须显式 opaque:false**（AGENTS.md 惯例，同 chimney / handrail）：
//   不参与邻居面剔除 / AO / blocklight / 灼塔 LOS。
// ☠️ 顶点必须由 boxQuads 派生再旋转（照 wall_torch 手法）—— 手写下标会让绕线全乱。
const POWER_SWITCH_PIVOT_Y = 0.5;
const POWER_SWITCH_PIVOT_Z = 0.72;

/** 绕组心 (oy, oz) 绕 X 轴旋转（格内 0..1 坐标） */
function rotateAboutX(quads, deg, oy, oz) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return quads.map((q) => ({
    ...q,
    v: q.v.map(([x, y, z]) => {
      const dy = y - oy, dz = z - oz;
      return [x, oy + dy * c - dz * s, oz + dy * s + dz * c];
    }),
  }));
}

/**
 * 开关模板：圆石立方体 + 斜置立体扳手把手。
 * @param {number} handleAngleDeg −40 = 关态朝上；+40 = 开态朝下
 * @param {string} handleTile 把手部件贴图（power_switch_off / power_switch_on）
 */
function powerSwitchQuads(handleAngleDeg, handleTile) {
  const py = POWER_SWITCH_PIVOT_Y, pz = POWER_SWITCH_PIVOT_Z;
  const h = 1 / 16;   // 把手半厚
  // 局部坐标（未旋转）：杆沿 +Z 从 0.50（方块内）到 1.16；头 1.16..1.30；两爪 1.30..1.42
  const handleLocal = [
    // 杆身
    ...boxQuads(7 / 16, py - h, 0.50, 9 / 16, py + h, 1.16),
    // 扳手头座（横向加宽到 6/16）
    ...boxQuads(5 / 16, py - h, 1.16, 11 / 16, py + h, 1.30),
    // 左爪 / 右爪（U 形开口朝 +Z）
    ...boxQuads(5 / 16, py - h, 1.30, 7 / 16, py + h, 1.42),
    ...boxQuads(9 / 16, py - h, 1.30, 11 / 16, py + h, 1.42),
  ].map((q) => ({ ...q, tile: handleTile }));
  return [...boxQuads(0, 0, 0, 1, 1, 1), ...rotateAboutX(handleLocal, handleAngleDeg, py, pz)];
}

TEMPLATES.power_switch_off = powerSwitchQuads(-35, 'power_switch_off');
TEMPLATES.power_switch_on = powerSwitchQuads(35, 'power_switch_on');

/**
 * 门（3/16 厚板）—— 与活板门/按钮同族，单方块整门；**开合态存 meta bit2**（见 voxel/door-state.js）。
 *
 * 权威：原版 `door_bottom_left` = [0,0,0]→[3,16,16]（关态：厚板贴 -X 侧）。
 * ⚠️ **单方块整门**（不分上下两半）是有意偏离：本仓无方块状态机，结构里 2 格高的门
 *   是两格独立门方块（上下同 id 同朝向，`door-state.js` 的 `doorTogglePlan` 联动切换）。
 * ⚠️ 贴图：上下两半各一张（`dark_oak_door_top` / `_bottom`），本几何只占一格高，
 *   故 faces-data 里**只给 -X/+X 两个大面配贴图**，其余四面配母材质 `dark_planks`
 *   （薄边看不出门框图案）。
 */
TEMPLATES.door = boxQuads(0, 0, 0, 0.1875, 1, 1);

/**
 * 开态门：厚板转到 +Z 侧边（base orient 0 下，由关态的 -X 边转 90°）。
 * 四向由 `rotateOffset(orient)` 旋转 ⇒ 关态在边 o、开态在边 o+1（o=0..3 依次 -X/+Z/+X/-Z）。
 * 开态大面变成 ±Z（face 4/5），用 `tileFace` 指向 faces-data 的门面槽位 0/1；薄边用 4（母材质）。
 */
TEMPLATES.door_open = boxQuads(0, 0, 1 - 3 / 16, 1, 1, 1).map((q) => ({
  ...q,
  tileFace: q.face === 4 ? 0 : (q.face === 5 ? 1 : 4),
}));

// 末地烛（末地城 2026-12-16）：底座 4/16×1/16×4/16 + 细杆 2/16×15/16×2/16。
// 尺寸照原版 `blocks_models.json` 的 `end_rod`（[6,0,6]→[10,1,10] + [7,1,7]→[9,16,9]）。
// UV 分区照原版 faces.uv：侧面取左 2 列（u 0..2, 15 行），顶面取发光端（u 2..4, 2 行），
// 底座取 u 2..6 / 1 行。v 轴与 atlas 同口径（v = 1 - y/16）。
const END_ROD_SIDE_REGION = [0, 1 / 16, 2 / 16, 1];
const END_ROD_TOP_REGION = [2 / 16, 1 - 2 / 16, 4 / 16, 1];
const END_ROD_BASE_REGION = [2 / 16, 1 - 7 / 16, 6 / 16, 1 - 6 / 16];
TEMPLATES.end_rod = [
  ...boxQuads(6 / 16, 0, 6 / 16, 10 / 16, 1 / 16, 10 / 16)
    .map((q) => ({ ...q, uvRegion: END_ROD_BASE_REGION })),
  ...boxQuads(7 / 16, 1 / 16, 7 / 16, 9 / 16, 1, 9 / 16)
    .map((q) => ({ ...q, uvRegion: q.face === 2 ? END_ROD_TOP_REGION : END_ROD_SIDE_REGION })),
];

// ---- 宫殿（Palace，2026-12-16，方案 2）：5 样新几何 ----
//
// 尺寸均取自原版 `blocks_models.json`（1.21.1）实测，不凭直觉：
//
// · `carpet`：1×1/16×1 薄毯（`carpet`：[0,0,0]→[16,1,16]）。侧面取贴图底行（uv y 15..16）。
// · `trapdoor`：1×3/16×1 薄板（`template_orientable_trapdoor_bottom/top`：[0,0,0]→[16,3,16] /
//   [0,13,0]→[16,16,16]）。meta 低 2 位 orient = facing 旋转；bit2 = `half=top`（贴块顶）
//   —— 两档各一个模板，由 `rawMeta & 4` 在 buildSectionMesh 分支选（同 torch 的 rawMeta 先例）。
//   `open` 态忽略（本仓无状态机；源里 open=true 的活板门是围水池的侧格与地板开洞盖，贴地/贴顶
//   两档在观感上已足够）。
// · `lantern`：底座 [5,0,5]→[11,7,11] + 中环 [6,7,6]→[10,9,10]；立地档（meta 0）顶环在
//   y 9..11，挂顶档（meta 1，`TEMPLATES.lantern_hanging`）整体上移 1/16 且顶环拉长到 y 15..16
//   （照 `template_hanging_lantern`：底座 y 1..8、中环 8..10、顶环段 11..15/16）。
//   无旋转（中心对称），orientationModes 0。自发光 15。
// · `chain`：2 片对角交叉 3/16 宽薄柱（原版 `chain`：x∈[6.5,9.5]、z∈[8,8] 与 z∈[6.5,9.5]、
//   x∈[8,8]，45° 旋转）。meta 0 = y 轴竖链；meta 1 = x 轴横链（`TEMPLATES.chain_x`，x/y 互换）。
// · `flower_pot`：原版 `flower_pot` 的 4 片壁 + 底盒（[5,0,5]→[11,6,11] 外轮廓、中空）。
//   简化：外壁 4 片 1/16 厚 + 底 4/16 见方（[6,0,6]→[10,4,10]），与原版观感一致。
//   `potted_*`：花盆（`q.tile='flower_pot'`）+ 植物 cross（`q.tile=各自贴图`，y 4..16 ——
//   原版 `flower_pot_cross` 的 cross quad 从 y 4 到 16）。
//
// ⚠️ **逐 quad `q.tile` 覆盖**：`potted_*` 需要在同一方块内采样两张贴图（盆体 + 植物）。
//   buildSectionMesh 的模板分支本来就逐 quad 查 `getFaceTile(blockName, q.face)`，
//   这里加一行 `const tileName = q.tile ?? getFaceTile(blockName, q.face)` ——
//   与 `uvRegion` 同族的模板扩展，不改任何既有方块的输出。

/** 地毯 UV 侧面/顶底分区（原版 `carpet` 侧面 uv y 15..16） */
const CARPET_SIDE_REGION = [0, 0, 1, 1 / 16];
TEMPLATES.carpet = [
  ...boxQuads(0, 0, 0, 1, 1 / 16, 1).map((q) => ({
    ...q,
    uvRegion: q.face === 2 || q.face === 3 ? undefined : CARPET_SIDE_REGION,
  })),
];

// 活板门：贴底档 [0,0,0]→[16,3,16]；贴顶档 [0,13,0]→[16,16,16]；**open 档**是竖板
// （原版 `template_orientable_trapdoor_open`：[0,0,13]→[16,16,16]，满高竖板，竖板在 facing 侧边）。
// 薄板侧面 uv 取贴图底 3 行（y 13..16），顶/底整幅（照 template_orientable_trapdoor_* 的 uv）。
// 基准档（orient 0 = west，FACING_TO_ORIENT.west）：竖板靠在 -X 边（x 0..3/16）；
// 四向由 `rotateOffset(orient)` 旋转得出（south=+Z / east=+X / north=−Z，与 FACING_TO_ORIENT 同源）。
// meta 编码：bit0~1 = orient；bit2（值 4）= open；bit3（值 8）= half top。
const TRAPDOOR_SIDE_REGION = [0, 1 - 3 / 16, 1, 1];
TEMPLATES.trapdoor = boxQuads(0, 0, 0, 1, 3 / 16, 1).map((q) => ({
  ...q,
  uvRegion: q.face === 2 || q.face === 3 ? undefined : TRAPDOOR_SIDE_REGION,
}));
TEMPLATES.trapdoor_top = boxQuads(0, 1 - 3 / 16, 0, 1, 1, 1).map((q) => ({
  ...q,
  uvRegion: q.face === 2 || q.face === 3 ? undefined : TRAPDOOR_SIDE_REGION,
}));
TEMPLATES.trapdoor_open = boxQuads(1 - 3 / 16, 0, 0, 1, 1, 1);

// 灯笼 UV 分区（原版 template_lantern/template_hanging_lantern 的 faces.uv，1.21.1 实测）：
//   底座侧面 uv [0,2,6,9] → u 0..6/16、v 行 2..9（v=1-y/16）
//   底座底/顶 uv [0,9,6,15] → u 0..6/16、v 行 9..15
//   中环侧面 uv [1,0,5,2]  → u 1..5/16、v 行 0..2
//   中环顶 uv   [1,10,5,14] → u 1..5/16、v 行 10..14
const LANTERN_BODY_SIDE = [0, 1 - 9 / 16, 6 / 16, 1 - 2 / 16];
const LANTERN_BODY_CAP = [0, 1 - 15 / 16, 6 / 16, 1 - 9 / 16];
const LANTERN_RING_SIDE = [1 / 16, 1 - 2 / 16, 5 / 16, 1];
const LANTERN_RING_TOP = [1 / 16, 1 - 14 / 16, 5 / 16, 1 - 10 / 16];
/** 立地档（meta 0）：底座 y 0..7/16 + 中环 y 7..9/16（原版 template_lantern） */
TEMPLATES.lantern = [
  ...boxQuads(5 / 16, 0, 5 / 16, 11 / 16, 7 / 16, 11 / 16).map((q) => ({
    ...q,
    uvRegion: q.face === 2 || q.face === 3 ? LANTERN_BODY_CAP : LANTERN_BODY_SIDE,
  })),
  ...boxQuads(6 / 16, 7 / 16, 6 / 16, 10 / 16, 9 / 16, 10 / 16).map((q) => ({
    ...q,
    uvRegion: q.face === 2 ? LANTERN_RING_TOP : LANTERN_RING_SIDE,
  })),
  ...boxQuads(7 / 16, 9 / 16, 7 / 16, 9 / 16, 11 / 16, 9 / 16).map((q) => ({
    ...q,
    uvRegion: LANTERN_RING_SIDE,
  })),
];
/** 挂顶档（meta 1）：底座 y 1..8/16 + 中环 y 8..10/16 + 吊环 y 10..16/16（原版 template_hanging_lantern） */
TEMPLATES.lantern_hanging = [
  ...boxQuads(5 / 16, 1 / 16, 5 / 16, 11 / 16, 8 / 16, 11 / 16).map((q) => ({
    ...q,
    uvRegion: q.face === 2 || q.face === 3 ? LANTERN_BODY_CAP : LANTERN_BODY_SIDE,
  })),
  ...boxQuads(6 / 16, 8 / 16, 6 / 16, 10 / 16, 10 / 16, 10 / 16).map((q) => ({
    ...q,
    uvRegion: q.face === 2 ? LANTERN_RING_TOP : LANTERN_RING_SIDE,
  })),
  ...boxQuads(7 / 16, 10 / 16, 7 / 16, 9 / 16, 1, 9 / 16).map((q) => ({
    ...q,
    uvRegion: LANTERN_RING_SIDE,
  })),
];

// 锁链：两片 45° 对角交叉薄柱（原版 chain 的 elements 实测：x∈[6.5,9.5]/z 8 与 z∈[6.5,9.5]/x 8）。
// 用 boxQuads 造两片 3/16 宽薄板并绕块中心 (0.5,0.5,0.5) y 轴转 45°（与 rotateOffset 同轴，但这里
// 是**模型面**的固定朝向 —— 不写进 meta 旋转）。
function chainQuads() {
  // 两片交叉 3/16 宽薄平面（复用 crossQuads；原版是两片 45° 对角薄片）
  return crossQuads(3 / 16, 0, 1);
}
TEMPLATES.chain = chainQuads();
// 横链（meta 1，axis=x）：x/y 互换（把竖链转 90°，令链沿 x 方向横穿）
function chainXQuads() {
  const base = chainQuads();
  return base.map((q) => ({
    ...q,
    v: q.v.map(([x, y, z]) => [y, x, z]),
  }));
}
TEMPLATES.chain_x = chainXQuads();

// 花盆（原版 flower_pot 的 4 片壁 + 底盒；外轮廓 [5,0,5]→[11,6,11]）
const POT_SIDE_REGION = [5 / 16, 0, 11 / 16, 1 - 5 / 16];
const FLOWER_POT_WALL = boxQuads(5 / 16, 0, 5 / 16, 6 / 16, 6 / 16, 11 / 16)
  .map((q) => ({ ...q, uvRegion: POT_SIDE_REGION }));
const FLOWER_POT_WALL2 = boxQuads(10 / 16, 0, 5 / 16, 11 / 16, 6 / 16, 11 / 16)
  .map((q) => ({ ...q, uvRegion: POT_SIDE_REGION }));
const FLOWER_POT_WALL3 = boxQuads(6 / 16, 0, 5 / 16, 10 / 16, 6 / 16, 6 / 16)
  .map((q) => ({ ...q, uvRegion: POT_SIDE_REGION }));
const FLOWER_POT_WALL4 = boxQuads(6 / 16, 0, 10 / 16, 10 / 16, 6 / 16, 11 / 16)
  .map((q) => ({ ...q, uvRegion: POT_SIDE_REGION }));
const FLOWER_POT_BASE = boxQuads(6 / 16, 0, 6 / 16, 10 / 16, 4 / 16, 10 / 16)
  .map((q) => ({ ...q, uvRegion: POT_SIDE_REGION }));
TEMPLATES.flower_pot = [
  ...FLOWER_POT_WALL, ...FLOWER_POT_WALL2, ...FLOWER_POT_WALL3, ...FLOWER_POT_WALL4, ...FLOWER_POT_BASE,
];
// 盆栽：花盆（q.tile 指向 flower_pot —— 但 faces-data 里 potted_* 的 tile 是植物贴图，
// 所以盆体 quad 必须显式 q.tile='flower_pot'）+ 4..16/16 高的两片 cross 植物（q.tile 取 faces-data）。
TEMPLATES.potted = [
  ...[...FLOWER_POT_WALL, ...FLOWER_POT_WALL2, ...FLOWER_POT_WALL3, ...FLOWER_POT_WALL4, ...FLOWER_POT_BASE]
    .map((q) => ({ ...q, tile: 'flower_pot' })),
  // 植物 cross：原版 flower_pot_cross 从 y 4 到 16、对角 45°（x 2.6..13.4 → rescale 后≈ 0.1..0.9）
  { v: [[0.1, 4 / 16, 0.5], [0.9, 4 / 16, 0.5], [0.9, 1, 0.5], [0.1, 1, 0.5]], face: 4, ds: true },
  { v: [[0.5, 4 / 16, 0.1], [0.5, 1, 0.1], [0.5, 1, 0.9], [0.5, 4 / 16, 0.9]], face: 0, ds: true },
];


/**
 * 附着类几何的 **meta → orient 重映射**（2026-11-29）。
 *
 * ☠️ **为什么必须有这张表**：`block-support.js` 的 `WALL_DIRS` 是
 * `[[1,0],[-1,0],[0,1],[0,-1]]`（+x, −x, +z, −z），而本文件的 `rotateOffset`
 * 把基准 +x 依次转到 **[+x, −z, −x, +z]** —— **两套顺序不同**。
 * 直接用 `meta & 3` 当 orient 会让梯子贴错墙（实测 meta1 的片面跑到 z=8.063 而非 x=8.063）。
 *
 * ⚠️ **火把为什么以前没暴露这个问题**：它的几何是**中心对称细柱**，转到哪一面看起来都一样；
 * 梯子是**单片**，方向错了立刻可见。这就是「朝向映射只能实测定」那条红线的又一例。
 *
 * ## `torch`（2026-12-05，墙火把斜插档）
 *
 * ⚠️ 贴墙档的**基准模板墙在 −x**（`TEMPLATES.wall_torch` 注释），而 ladder 的基准墙在 **+x**，
 * 故两者的映射表**不同**。实测反解（柄根所在端 = 墙侧）：
 *   orient 0→墙 −x / 1→墙 +z / 2→墙 +x / 3→墙 −z
 *   而 `WALL_DIRS[meta-1]` 是 meta1→+x / meta2→−x / meta3→+z / meta4→−z
 *   ⇒ meta1→o2 / meta2→o0 / meta3→o1 / meta4→o3，按 `rawOrient = meta & 3` 索引即 `[3,2,0,1]`。
 *
 * ⚠️ **不得用 `rawOrient` 区分立地/贴墙**：`meta=4`（墙 −z）与 `meta=0`（立地）的
 *   `meta & 3` **同为 0** —— 模板档位必须读**完整 meta**（见 `buildSectionMesh` 的 `rawMeta`）。
 *
 * 值由 `rotateOffset` 实测反解（不是推导）。⚠️ 不改 `rotateOffset` 本体 —— 它是台阶/栏杆/床等
 * **全部**既有朝向的唯一权威，改它会静默旋转世界里所有既有建筑。
 */
const ATTACH_ORIENT = Object.freeze({
  ladder: Object.freeze([0, 2, 3, 1]),
  torch: Object.freeze([3, 2, 0, 1]),
});

// ---------------------------------------------------------------------------
// 亚体素碰撞形状（2026-11-30）—— **玩家碰撞的几何权威，与渲染同一份**
//
// 设计稿：docs/superpowers/specs/2026-11-30-player-subvoxel-collision-design.md
// 用户：「碰撞的发生可以以实际方块内占据实心空间的部分为准」。
//
// ☠️ **为什么从 TEMPLATES 派生而不是在 blocks-data 加 `box` 字段**（上游 MineJS 的做法）：
//   那会立第二份几何权威（红线 1）。改了 TEMPLATES 而 box 没跟上时，「盒 == 声明」类
//   断言仍全绿，而玩家撞到的与看到的已经不一致 —— 方块层面看不出因果。
//   台阶族**直接复用 STEP_BOXES**（它已经喂着 quad 与亚体素 AO 掩码两个消费者）。
//
// ⚠️ **本函数不改任何几何数值**：TEMPLATES / STEP_BOXES / rotateOffset / FACE_* 一个数不动
//   ⇒ 图标与图集指纹不变，不需要重烘任何产物。
// ---------------------------------------------------------------------------

/**
 * 一组 quad 的顶点 bbox → 单个碰撞盒 `[x0,y0,z0,x1,y1,z1]`（与 `STEP_BOXES` 同形）。
 * 零厚度的轴（cross / 单片）会得到 min === max，调用方按需处理。
 */
function bboxOfQuads(quads) {
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (const v of q.v) {
      for (let a = 0; a < 3; a++) {
        if (v[a] < out[a]) out[a] = v[a];
        if (v[a] > out[a + 3]) out[a + 3] = v[a];
      }
    }
  }
  return out;
}

/**
 * 模板 quad 列表 → 子盒列表。
 *
 * `boxQuads()` 每次产出**恰好 6 个 quad、face 序 0..5**（见其实现）——
 * 据此切分子盒，仙人掌 5 盒 / 栏杆 3 盒 / 台阶 2 盒都能逐个还原，
 * **不需要第二份盒声明**。非 `boxQuads` 产的（棱柱 chimney / 吊灯绳、cross 植被、
 * 单片 lilypad）face 序不满足该模式 ⇒ 整体取一个 bbox（保守但正确：
 * 棱柱的外接盒略大于真实圆柱，差 ≤ 0.044 格，远小于玩家半宽 0.3）。
 */
function boxesFromTemplate(quads) {
  const isBoxRun = (i) => {
    if (i + 6 > quads.length) return false;
    for (let f = 0; f < 6; f++) if (quads[i + f].face !== f) return false;
    return true;
  };
  const boxes = [];
  let i = 0;
  while (i < quads.length) {
    if (isBoxRun(i)) {
      boxes.push(bboxOfQuads(quads.slice(i, i + 6)));
      i += 6;
    } else {
      // 非立方体段：整体一个 bbox（棱柱/cross/单片）
      return [bboxOfQuads(quads)];
    }
  }
  return boxes;
}

/** 几何名 → 盒列表（null = 整格）。按几何名缓存，构造一次。 */
const COLLISION_BOX_CACHE = new Map();

/**
 * 该几何的**碰撞子盒**（格内局部坐标 0..1，可越界）。
 *
 * @param {string|undefined} geometry `registry.geometryNameOf(id)` 的返回值
 * @returns {Array<[number,number,number,number,number,number]>|null}
 *   `null` = **整格**（`box` / `cube` / 未声明 / 无模板的几何）⇒ 调用方走既有整格快路径，
 *   逐位零回归。非 null = 该几何真实占据的子盒列表，**未经 orient 旋转**
 *   （旋转由调用方用 `rotateOffset` 施加 —— 朝向权威只有一份）。
 *
 * ⚠️ **返回值是共享缓存，调用方不得改写**（改写会污染所有后续查询）。
 * ⚠️ **越界是真实语义**：cactus 到 1.05、handrail 到 1.125、chimney y ∈ [−0.5, 1.5]
 *   （实测）⇒ 碰撞扫描必须向外多扫一格，否则站在烟囱中段会漏判。
 */
export function collisionBoxesOf(geometry) {
  if (!geometry || geometry === 'box' || geometry === 'cube') return null;
  if (COLLISION_BOX_CACHE.has(geometry)) return COLLISION_BOX_CACHE.get(geometry);
  const template = TEMPLATES[geometry];
  let boxes = null;
  if (template) {
    // 台阶族：直接用既有声明（与 quad / AO 掩码同源）
    boxes = STEP_BOXES[geometry] ? STEP_BOXES[geometry].map((b) => [...b]) : boxesFromTemplate(template);
    for (const box of boxes) Object.freeze(box);
    Object.freeze(boxes);
  }
  COLLISION_BOX_CACHE.set(geometry, boxes);
  return boxes;
}

/**
 * meta 相关的模板档位键（唯一权威：渲染选模板与碰撞选盒共用本函数，不得各写一份档位规则）。
 * 只有带状态档位的几何需要分支；其余几何原样返回自身名。
 * @param {string} geometry @param {number} [rawMeta=0]
 * @returns {string} TEMPLATES 键
 */
export function templateKeyFor(geometry, rawMeta = 0) {
  switch (geometry) {
    case 'torch': return rawMeta !== 0 ? 'wall_torch' : 'torch';
    case 'lantern': return rawMeta === 1 ? 'lantern_hanging' : 'lantern';
    // 活板门：bit2（值 4）= open 优先于 bit3（值 8）= half top
    case 'trapdoor': return (rawMeta & 4) ? 'trapdoor_open' : ((rawMeta & 8) ? 'trapdoor_top' : 'trapdoor');
    // 门：bit2（值 4）= open（关态几何是 `door`、开态是 `door_open`）
    case 'door': return (rawMeta & 4) ? 'door_open' : 'door';
    case 'chain': return rawMeta === 1 ? 'chain_x' : 'chain';
    default: return geometry;
  }
}

/**
 * 该方块实际使用的碰撞子盒（按几何 + meta 选档，复用 `collisionBoxesOf` 缓存）。
 * 目前只有门 / 活板门是状态相关几何；其余直接回落 `collisionBoxesOf(geometry)` 逐位不变。
 * @param {string} geometry @param {number} [rawMeta=0]
 * @returns {Array<[number,number,number,number,number,number]>|null}
 */
export function collisionBoxesFor(geometry, rawMeta = 0) {
  if (geometry === 'door' || geometry === 'trapdoor') {
    return collisionBoxesOf(templateKeyFor(geometry, rawMeta));
  }
  return collisionBoxesOf(geometry);
}

/**
 * 把格内盒按 orient 旋转（**复用 `rotateOffset`**，不写第二份旋转公式）。
 *
 * ⚠️ 旋转后端点会互换（如 x0=0,x1=0.5 转 180° 后成 x0=0.5,x1=1 的**反序**），
 * 故必须逐轴重新取 min/max —— 直接搬端点会得到 min>max 的非法盒（静默不碰撞）。
 *
 * @param {Array} boxes `collisionBoxesOf` 的返回值
 * @param {number} orient 0..3
 * @returns {Array} 新数组（orient=0 时原样返回，不分配）
 */
export function rotateCollisionBoxes(boxes, orient) {
  if (!boxes || !orient) return boxes;
  return boxes.map((b) => {
    const p0 = rotateOffset(b[0] - 0.5, b[1] - 0.5, b[2] - 0.5, orient);
    const p1 = rotateOffset(b[3] - 0.5, b[4] - 0.5, b[5] - 0.5, orient);
    return [
      Math.min(p0[0], p1[0]) + 0.5, b[1], Math.min(p0[2], p1[2]) + 0.5,
      Math.max(p0[0], p1[0]) + 0.5, b[4], Math.max(p0[2], p1[2]) + 0.5,
    ];
  });
}

// mc-lite 材质为 DoubleSide 的立方体方块（MaterialManager 注册 side 字段）：
// 原本唯一成员是 realistic_oak_leaves。
//
// ⚠️ **2026-11-04：该方块已从 `blocks-data.js` 删除**（用户裁定「我不需要了」）→
// 本集合现在**为空**。机制与消费点（`doubleSide` 分支）**保留未动**：它是 mc-lite
// 材质 side 属性的转换口径，将来再加 DoubleSide 方块只需把名字放进来，不必重写绕线逻辑。
// 若确认永不使用，可连同下方消费分支一并删除（届时 `mesher.js` 少一个分支）。
const DOUBLE_SIDE_CUBES = new Set([]);

// 暴露水面下沉（issue #2 遗留）：water/swamp_water 上方无 opaque/同类水覆盖时，
// 顶面与侧面顶边下沉 WATER_SURFACE_SINK，与海面平面（SEA_Y+0.5）共面，消除俯视可见的蓝色顶面模。
// 方块逻辑/物理仍占整格，仅渲染几何下沉。
// ⚠️ v3.30g：下沉量已提级到 `voxel/constants.js`（`render/water-surface.js` 共用同一口径）。
const WATER_LIKE = new Set(['water', 'swamp_water']);
// 不透明通道但同类相邻仍剔除共享面：cloud（M2-7 通道勘误，opaque 材质语义；
// 云簇内部相邻面不发射，避免体素爆发；water/glass 走 cullMode>=2 同规则）
const SAME_TYPE_CULL = new Set(['cloud']);
// 材质自发光方块（§4.3 packed bit13，v1.21）：移植 mc-lite **材质层属性**
// （`MaterialManager.js:1199` hanging_lamp 的 `emissive:'#FFE4B5'` × 0.8）。实测 mc-lite
// **只有 hanging_lamp 一处**有材质自发光，其余材质 emissive 均为默认 0。
// 与 `DOUBLE_SIDE_CUBES`（mc-lite 材质 side 属性）、`SAME_TYPE_CULL`（材质语义）同一性质，
// 故用 hardcoded Set 表达，不入 `blocks-data.js`（后者是 BlockData.js 方块属性的转换产物）。
// **勿与 blocks-data 的 `emissive:15` 混淆**：那是 blocklight 光照源（照亮周围方块，
// `registry.emissiveTable` 消费）；本 Set 是材质自身发亮。四个发光方块都有 blocklight 源，
// 但只有 hanging_lamp 有材质自发光——两个集合不同，不能用 emissiveTable 判断。
const EMISSIVE_MATERIALS = new Set(['hanging_lamp']);

// 太阳阴影不投射标记（§4.4.4 packed bit14）：与 bit13 自发光同一手法（逐方块常量、
// 走 typed 表而非字面量名单）。权威 = `registry.shadowCastTable`（声明侧 `blocks-data.js`
// 的 `shadowCast:false`，对齐 mc-lite `BlockData.isShadowEnabled:false`）。
// 消费方 = `materials.js` 的 `maskShadowNode`（阴影 pass 逐片元 discard，主 pass 不受影响）。
// ⚠️ bit14 是 packed 里第一个超过 bit13 的位；Uint32 容量充足（现用 bit0-14）。
const SHADOW_CAST_BIT = 1 << 14;

// 云专属着色标记（v3.50 packed **bit19**）：消费方 = `render/materials.js` 的三个
// 着色地板（太阳项 / 半球环境 / AO）—— 令云的背光面/底面/凹角不再死暗，
// 而亮面（顶面/迎光面）因 `max(原值, 地板)` 而**逐位不动**。设计稿：
// docs/superpowers/specs/2026-11-27-cloud-soft-translucency-design.md
//
// ⚠️ **为何用方块名而不是新声明字段**：与 `SAME_TYPE_CULL` / `EMISSIVE_MATERIALS` /
// `DOUBLE_SIDE_CUBES` 同一性质 —— 这是**材质语义**（「这块的贴图是匀质白云」），
// 不是 BlockData 的方块属性。`blocks-data.js` 是 mc-lite `BlockData.js` 的转换产物，
// 不给它长一列渲染专用字段（`cloud` 已在 `SAME_TYPE_CULL` 里按名字表达同类语义）。
//
// ⚠️ **bit19 不得挤占 bit0–18**：挤 bit14 会让云**开始投影**（用户明确阴影不动），
// 挤 bit15–18 会翻转湿表面分类（云吃满强度湿分支 ⇒ 高空光晕，v3.31 用户报告过）。
// 由 `test-mesher.js` 的位段隔离用例与全 registry 扫描双向钉住。
const CLOUD_SOFT_BIT = 1 << 19;

// 湿表面材质类（v3.31，packed **bit15–18**，mask 0xF）：权威 = `registry.wetClassTable`
// （声明侧 `voxel/wet-material-data.js` 的 name→类映射，九类）。
// 消费方 = `render/wet-surface.js` 在**顶点阶段** `packed.shiftRight(15).bitAnd(15)`
// 查 `WET_CLASS_PARAMS` 得逐 quad 常量 vec4，经一个 varying 传片元。
//
// ⚠️ **为什么走 packed 位而不是新顶点属性**（实测硬约束）：三通道静态 gpuVertexBytes
// 24B/顶点 = 193.83 MiB（v3.89 容量 ×3 后 **581.50 MiB**），加一个 float 属性
// ⇒ 28B/顶点 = 219.68 MiB（×3 后 **659.04 MiB**），仍超 `tests/m3-fullscene.spec.mjs`
// 的 200 MiB 门（×3 后 **600 MiB** 门）—— 容量 ×3 不改变「加属性就破门」这条结论。
// 塞进空闲位是零字节增量。
// ⚠️ bit15–18 不得挤占 bit0–14（light/AO/face/emissive/noShadowCast）——
// 挤进去会让阴影投射语义翻转（云开始投影），由 test-wet-surface.js 的位段隔离用例钉住。
const WET_CLASS_SHIFT = 15;

// 床 UV 变换（2026-09-03 勘误：原口径照 mc-lite 字段名实现了「取上半 + 顶面旋转」，
// 但实测 mc-lite 的 offset/rotation 是死字段，故此处按**实际行为**而非字段定义实现）。
// 床侧面只取贴图下半：mc-lite 定义 `repeat:[1,0.5]` + `offset:[0,0.5]`，但 `offset` 全仓
// **无任何消费点**（MaterialManager._createMaterial 只消费 repeat；preloadTextures 只调
// _applyTextureSampling），故实际生效的 uvTransform 是 v'=0.5*v → 采样下半（PNG 行 8~15，
// 实测 92 个不透明像素）。上半（行 0~8）实测仅 32 个不透明像素、RGB 均 rgb(40,25,25)，
// 床走 opaque 通道 alpha 不参与混合 → 若采上半会渲成一块深色而非床侧纹理。
// uFlip 对应 mc-lite `repeat:[-1,0.5]`，RepeatWrapping 下与纯镜像 uu=1-uu 等价（边界
// u=0/u=1 采样同一 texel，已实测核对）。
// bed_head 顶面：mc-lite 定义 `rotation:-π/2` 但同样**无消费点**，实际不旋转 → 本仓库不加变换。
const BED_UV = {
  bed_head: { 0: { uFlip: true, vLowerHalf: true }, 1: { vLowerHalf: true }, 4: { vLowerHalf: true } },
  bed_tail: { 0: { uFlip: true, vLowerHalf: true }, 1: { vLowerHalf: true }, 5: { vLowerHalf: true } },
};

function transformUV(blockName, face, u, v) {
  const t = BED_UV[blockName]?.[face];
  if (!t) return [u, v];
  let uu = u, vv = v;
  if (t.uFlip) uu = 1 - uu;
  if (t.vLowerHalf) vv = 0.5 * vv;
  return [uu, vv];
}

/** quad 级 UV 子区域重映射（§4.3 v1.22，吊灯用）：把 tile 内 0~1 的 UV 线性映射到
 *  region = [u0,v0,u1,v1] 指定的子区域。同一方块的不同部件因此可采样贴图的不同区域。 */
function remapRegion(u, v, r) {
  return [r[0] + (r[2] - r[0]) * u, r[1] + (r[3] - r[1]) * v];
}

/** 发射一个 quad（packeds 为 4 个逐顶点 packed；ds=true 追加反向绕线 = 双面可见） */
function pushQuad(ch, positions, uvs, packeds, ds) {
  const vertBase = ch.pos.length / 3;
  for (let vi = 0; vi < 4; vi++) {
    ch.pos.push(positions[vi][0], positions[vi][1], positions[vi][2]);
    ch.uv.push(uvs[vi][0], uvs[vi][1]);
    ch.packed.push(packeds[vi]);
  }
  ch.idx.push(vertBase, vertBase + 1, vertBase + 2, vertBase, vertBase + 2, vertBase + 3);
  if (ds) ch.idx.push(vertBase, vertBase + 2, vertBase + 1, vertBase, vertBase + 3, vertBase + 2);
}

/**
 * 构建单个 section 的三通道网格数据。
 * @param {{data: Uint16Array, light: Uint8Array, missing: boolean}} view
 * @param {*} registry
 * @param {Object} atlasMeta - tiles: { tileName: {u0,v0,u1,v1} }
 * @param {number} _cx @param {number} _sy @param {number} _cz section 世界坐标（M1 未用，保留接口对称）
 * @returns {{opaque: SectionGeomData, cutout: SectionGeomData, transparent: SectionGeomData,
 *            stats: {blocks: number, candidateFaces: number, faces: number, culledFaces: number, vertices: number}}}
 */
export function buildSectionMesh(view, registry, atlasMeta, _cx, _sy, _cz) {
  const { data, light, meta } = view;
  const cullTable = registry.cullTable;
  const opaqueTable = registry.opaqueTable;
  const hollowOccluderTable = registry.hollowOccluderTable;
  const shadowCastTable = registry.shadowCastTable;
  const wetClassTable = registry.wetClassTable;
  const nameOf = registry.nameOf.bind(registry);
  const tiles = atlasMeta.tiles || atlasMeta;
  const occTable = octantOccupancyOf(registry);

  const channels = {
    opaque: { pos: [], uv: [], packed: [], idx: [] },
    cutout: { pos: [], uv: [], packed: [], idx: [] },
    transparent: { pos: [], uv: [], packed: [], idx: [] },
  };
  const channelNames = ['opaque', 'cutout', 'transparent'];

  // 面剔除统计（HUD 世界数据看板用，§4.9 开关 worldStats）：candidateFaces = 立方体 ×6 候选面，
  // culledFaces = 被邻居遮挡剔除面，faces = 实际出块面（含模板 quad）。
  // 开关关闭时热循环跳过计数（collect 恒 false，分支预测稳定，零额外开销）。
  const collect = DEBUG_FLAGS.worldStats;
  let blocks = 0, candidateFaces = 0, faces = 0, culledFaces = 0;
  // aoProbes 的输出缓冲（逐顶点复用，避免每顶点分配一个 4 元数组 —— mesher 热路径）
  const AO_OUT = [0, 0, 0, 0];

  for (let ly = 0; ly < SECTION_SIZE; ly++) {
    for (let lz = 0; lz < SECTION_SIZE; lz++) {
      for (let lx = 0; lx < SECTION_SIZE; lx++) {
        // halo 视图坐标：中心 section 从 (1,1,1) 开始
        const vx = lx + 1, vy = ly + 1, vz = lz + 1;
        const id = data[viewIdx(vx, vy, vz)];
        if (id === 0) continue;
        if (collect) blocks++;

        const cullMode = cullTable[id];
        if (cullMode === 3) continue; // none：不渲染
        const channel = channelNames[cullMode]; // 0→opaque, 1→cutout, 2→transparent
        const ch = channels[channel];
        const blockName = nameOf(id);
        // 材质自发光标记（§4.3 bit13）：逐方块算一次作为**默认值**，模板 quad 可用
        // 可选字段 `em` 逐 quad 覆盖（v1.22：吊灯「绳不发光、灯体发光」）。
        const blockEmissiveBit = EMISSIVE_MATERIALS.has(blockName) ? (1 << 13) : 0;
        // 阴影不投射标记（§4.4.4 bit14）：逐方块算一次，两条发射路径（模板/立方体）共用。
        const noShadowCastBit = shadowCastTable[id] === 1 ? 0 : SHADOW_CAST_BIT;
        // 湿表面材质类（v3.31 bit15–18）：逐方块算一次，两条发射路径共用。
        // 掩 0xF 是防御：表值超出 4 bit 时不得溢到 bit19+（将来扩类要同步改位段布局）。
        const wetClassBits = (wetClassTable[id] & 0xF) << WET_CLASS_SHIFT;
        // 云专属着色标记（v3.50 bit19）：逐方块算一次。只有立方体分支消费它 ——
        // `cloud` 的 `geometry:'box'` 不在 `TEMPLATES` 里（走立方体路径），模板分支里没有云。
        const cloudSoftBit = blockName === 'cloud' ? CLOUD_SOFT_BIT : 0;

        // 非立方体几何（§4.3 顶点模板）：不做面剔除（mc-lite 实例级渲染同口径）；
        // 光照读自身格（模板面在格内，无"邻居格"语义）；AO 按顶点推导。
        const geom = registry.geometryNameOf(id);
        // 朝向：meta 低 2 位（view 未打包 meta 时兜底 0——旧调用方/单测）
        // ⚠️ **附着类几何需 meta→orient 重映射**，见 ATTACH_ORIENT 注释。
        // ⚠️ **完整 meta 也要读**：火把的立地/贴墙两档只在**完整 meta** 上可分
        //   （meta=4 与 meta=0 的 `& 3` 同为 0），而贴墙档要走 ATTACH_ORIENT.torch。
        const rawMeta = meta ? meta[viewIdx(vx, vy, vz)] : 0;
        const rawOrient = rawMeta & 3;
        // ☠️ **栅栏必须跳过 orient 旋转**：它的形态已由连接掩码完全表达，
        //   再转一次会把臂转到错方向（实测：orient=1 时东西直杆变成南北）。
        //   它的 orientationModes 恒 0 ⇒ 生产环境低位本应恒 0，但这里显式钉死，
        //   不依赖「别的模块不会写低位」这个假设。
        const orient = geom === 'fence' ? 0
          : (CONN_QUADS[geom] ? 0 : (ATTACH_ORIENT[geom] ? ATTACH_ORIENT[geom][rawOrient] : rawOrient));
        // 连接掩码族（fence / wall / bars）：形态由 meta 的 bit2~5 表达，**不走 orient**。
        // ☠️ 只读模板常量会拿到孤柱兑底档 ⇒ 全部栅栏/墙/铁栏杆变孤柱（方块层面看不出）。
        // 火把：meta=0 立地（中心细柱）/ meta≠0 贴墙（22.5° 斜插档，见 TEMPLATES.wall_torch）。
        // 门 / 活板门 / 灯笼 / 链的档位选择统一走 `templateKeyFor`（与碰撞盒同一份规则）。
        const template = CONN_QUADS[geom]
          ? CONN_QUADS[geom][
              geom === 'power_wire' ? (rawMeta & 0xFF)
                : geom === 'power_wire_wall' ? (((rawMeta & 3) << 4) | ((rawMeta >> 2) & 0xF))
                  : ((rawMeta >> 2) & 0xF)]
          : TEMPLATES[templateKeyFor(geom, rawMeta)];
        if (template) {
          const selfLight = light[viewIdx(vx, vy, vz)];
          let emitted = 0;
          for (const q of template) {
            const tileName = q.tile ?? getFaceTile(blockName, q.tileFace ?? q.face); // 模型面：贴图随方块转（q.tile 为逐 quad 覆盖；q.tileFace 复用另一面槽位，开态门用）
            // null 面（床连接面）不渲染。
            // TODO(床渲染，2026-09-03 搁置)：床方块有一个侧面**没有贴面**，导致该面出现
            // 镂空透视（可以看到方块内部/背景）。**根因未定位**，已排除的是 UV 采样方向问题
            // （实测 BoxGeometry 每面独立 UV v∈[0,1]，经 mc-lite 的 repeat[1,0.5] 后所有面
            // 都采样贴图下半，两侧一致）。
            //
            // 待验证的假设（未证实，别直接照此修）：`faces-data.js` 里 bed_head 缺 -Y/-Z、
            // bed_tail 缺 -Y/+Z 四面，本仓库是**直接不发射面**（真镂空）；而 mc-lite 那几面是
            // `transparent:true + opacity:0`（面**仍在**、只是全透明）。若 mc-lite 的透明材质
            // 保持默认 depthWrite，那些面仍会**写入深度缓冲**从而遮挡视线——与本仓库「没有面 →
            // 没有深度写入 → 看到内部」不等价。这可能是差异来源，但需要实际验证
            // （读 mc-lite 材质的 depthWrite 实际值 + 截图对比）。
            //
            // **当前规避方式**：bed_head/bed_tail/bed_alias_block 已从背包移除
            // （`player/inventory.js` 的 `HIDDEN_FROM_INVENTORY`）→ 玩家选不到 → 实际不会被
            // 放置，故不会暴露该问题。**这是绕过，不是修复**；床渲染本身归属床/宝箱/门
            // 多方块 Epic。
            if (!tileName) continue;
            const tile = tiles[tileName] || tiles['stone'] || DEFAULT_TILE;
            const worldFace = FACE_ROT[orient][q.face];
            // quad 级自发光覆盖（§4.3 v1.22）：`em` 未声明 → 方块级默认；声明了 → 逐 quad 定值。
            // 吊灯用它令「绳不发光、灯体发光」。逐 quad 算一次，供该 quad 4 顶点复用。
            const emissiveBit = q.em === undefined ? blockEmissiveBit : (q.em ? (1 << 13) : 0);
            // 台阶族走亚体素 AO（八分区占用 + 面中心切向）；其余模板方块保持整格口径。
            const subvoxelAO = SUBVOXEL_AO_GEOMS.has(geom) && !q.ds;
            const positions = [];
            const uvs = [];
            const packeds = [];
            // 台阶族需要该 quad 的 bbox 来定切向 ±（整格面退化成 v>=0.5，与旧口径逐位相同）
            let bmin = null, bmax = null;
            if (subvoxelAO) {
              bmin = [Infinity, Infinity, Infinity];
              bmax = [-Infinity, -Infinity, -Infinity];
              for (let k = 0; k < 4; k++) {
                const [qx, qy, qz] = q.v[k];
                const r = orient === 0 ? [qx, qy, qz] : rotateVertex(qx, qy, qz, orient);
                for (let a = 0; a < 3; a++) {
                  if (r[a] < bmin[a]) bmin[a] = r[a];
                  if (r[a] > bmax[a]) bmax[a] = r[a];
                }
              }
            }
            for (let vi = 0; vi < 4; vi++) {
              const [qx, qy, qz] = q.v[vi];
              const [rx, ry, rz] = orient === 0 ? [qx, qy, qz] : rotateVertex(qx, qy, qz, orient);
              positions.push([lx + rx, ly + ry, lz + rz]);
              const [cu, cv] = q.uv ? q.uv[vi] : FACE_UVS[q.face][vi];
              // quad 级 UV 子区域（§4.3 v1.22）：先按 region 重映射，再走方块级变换（床）
              const [ru, rv] = q.uvRegion ? remapRegion(cu, cv, q.uvRegion) : [cu, cv];
              const [uu, vv] = transformUV(blockName, q.face, ru, rv);
              uvs.push([tile.u0 + (tile.u1 - tile.u0) * uu, tile.v0 + (tile.v1 - tile.v0) * vv]);
              // AO 按世界面 + 旋转后顶点（遮挡是世界空间语义）。
              // 台阶族（subvoxelAO）传 quad 的 bbox，让切向 ± 按面内位置判定；
              // 其余模板方块传 null（退化成 0.5，与旧口径逐位相同）。
              // 植被 cross 是无厚度的双面 quad，保持开阔 AO=3（原口径）。
              let ao;
              if (q.ds) {
                ao = 3;
              } else {
                aoProbes(data, meta, vx, vy, vz, worldFace,
                  [rx, ry, rz], subvoxelAO ? bmin : null, subvoxelAO ? bmax : null, occTable, AO_OUT);
                ao = getAO(AO_OUT[0], AO_OUT[1], AO_OUT[2], AO_OUT[3]);
              }
              packeds.push(selfLight | (ao << 8) | (worldFace << 10) | emissiveBit | noShadowCastBit | wetClassBits);
            }
            pushQuad(ch, positions, uvs, packeds, q.ds);
            emitted++;
          }
          if (collect) faces += emitted;
          continue;
        }

        if (collect) candidateFaces += 6; // 立方体 6 面进入剔除判定
        const doubleSide = DOUBLE_SIDE_CUBES.has(blockName);
        // 暴露水面：上方既无 opaque 覆盖也非同种水（顶面会被发射的表层水）
        let waterSurface = false;
        if (WATER_LIKE.has(blockName)) {
          const aboveId = data[viewIdx(vx, vy + 1, vz)];
          waterSurface = opaqueTable[aboveId] !== 1 && aboveId !== id;
        }
        for (let modelFace = 0; modelFace < 6; modelFace++) {
          const worldFace = FACE_ROT[orient][modelFace];
          const [dx, dy, dz] = FACE_DIRS[worldFace];
          const nx = vx + dx, ny = vy + dy, nz = vz + dz;
          const neighborId = data[viewIdx(nx, ny, nz)];

          // 面剔除：邻居 opaque 则剔除；同类型相邻剔除（世界面判定）。
          //
          // **镂空遮挡体例外（v1.70）**：镂空体（cutout + opaqueTable=1 = 13 个树叶族）的贴图有孔洞
          // （alphaTest 逐片元 discard），它不足以当实心遮挡体 —— 拿它剔除本方块朝向它的那一面，
          // 玩家就会透过叶孔看到背后的空气。故只有「本方块是实心体、邻居是镂空体」这一对
          // **不剔本方块的面**；镂空体自身朝实心方块的面照旧剔（避免 z-fighting，且它本就
          // 不透明到能看见）。叶-叶共享面仍互剔（双方都是镂空体 → 照旧剔），所以“叶团内部
          // 不外发面”的收益完整保留（实测单棵普通树 3068→664 顶点）。
          // 代价 = 每条「实心↔镂空体」接触面 +1 面（实测树冠内 +0.1%、坐在地面的树冠 +9.1%、
          // 粗树干被叶包 +13.2%、叶贴墙面 +22.8%）。
          if (opaqueTable[neighborId] === 1 && !(hollowOccluderTable[neighborId] === 1 && hollowOccluderTable[id] === 0)) { if (collect) culledFaces++; continue; }
          if (neighborId === id && (cullMode >= 2 || SAME_TYPE_CULL.has(blockName))) { if (collect) culledFaces++; continue; } // water/glass 同类相邻、cloud

          const tileName = getFaceTile(blockName, modelFace); // 模型面：贴图随方块转
          if (!tileName) continue; // null 面不渲染
          if (collect) faces++; // 通过剔除，实际出块
          const tile = tiles[tileName] || tiles['stone'] || DEFAULT_TILE;
          // cloud 是匀质白纹理：UV 收缩到 tile 中央 1/4。块面 UV 逐块 wrap 使接缝处
          // 导数尖峰，mip 足迹（aniso 8 下半长 ≤~16 texel）若跨 tile 边缘会采到邻 tile
          // 色 = 方格线；中央 1/4 距 tile 边缘 24 texel，尖峰足迹永远落在纯白区内。
          let tu0 = tile.u0, tu1 = tile.u1, tv0 = tile.v0, tv1 = tile.v1;
          if (blockName === 'cloud') {
            const m = 0.375;
            tu0 = tile.u0 + (tile.u1 - tile.u0) * m; tu1 = tile.u1 - (tile.u1 - tile.u0) * m;
            tv0 = tile.v0 + (tile.v1 - tile.v0) * m; tv1 = tile.v1 - (tile.v1 - tile.v0) * m;
          }

          // 面亮度读"面朝向的邻居（空气）格"光照，不是方块自身格——
          // opaque 方块自身格 skylight=0（top-down 光遇 opaque 停止），读自身会全黑。
          // ⚠️ **这里读哪些格 = light 变化时哪些 section 要重 mesh 的唯一依据**：当前依赖集合 =
          // section 自身 16³ + 六个面外各 1 格厚的 halo（上面模板方块读自身格，也在其中）。
          // `lighting.js` 的 `lightDirtyMasks` 镜像了这条规则（scheduler 写回 light 后据此置脏）；
          // 若改采样范围（例如平滑光照采顶点周围/对角格），必须同步扩大它 ——
          // `test-lighting.js` 的「与 mesher 交叉比对」两条用例会在那时变红。
          const faceLight = light[viewIdx(nx, ny, nz)];
          const positions = [];
          const uvs = [];
          const packeds = [];
          for (let vi = 0; vi < 4; vi++) {
            const [fx, fy, fz] = FACE_VERTICES[modelFace][vi];
            let [rx, ry, rz] = orient === 0 ? [fx, fy, fz] : rotateVertex(fx, fy, fz, orient);
            // 暴露水面下沉：顶边顶点（ry=1）下沉 0.5——顶面整体、侧面顶边；底面顶点 ry=0 不受影响
            if (waterSurface && ry === 1) ry -= WATER_SURFACE_SINK;
            positions.push([lx + rx, ly + ry, lz + rz]);
            const [uu, vv] = FACE_UVS[modelFace][vi]; // 模型面 UV 约定（BoxGeometry 旋转自洽）
            uvs.push([
              tu0 + (tu1 - tu0) * uu,
              tv0 + (tv1 - tv0) * vv,
            ]);
            // AO：世界面 + 旋转后顶点（遮挡是世界空间语义）。
            // 走探针口径（八分区占用）而非整格 opaqueTable —— 整格邻居的掩码恒 0xFF，
            // 落格与旧口径逐项一致，故实心世界零回归；台阶这类亚体素方块才产生差异。
            // ⚠️ 采样范围仍是「面外 1 格 + 两个切向邻格」（与旧口径同一集合），
            // 所以 `lighting.js` 的 `lightDirtyMasks` 依赖集合不变。
            aoProbes(data, meta, vx, vy, vz, worldFace, [rx, ry, rz], null, null, occTable, AO_OUT);
            const ao = getAO(AO_OUT[0], AO_OUT[1], AO_OUT[2], AO_OUT[3]);
            packeds.push(faceLight | (ao << 8) | (worldFace << 10) | blockEmissiveBit | noShadowCastBit | wetClassBits | cloudSoftBit);
          }
          pushQuad(ch, positions, uvs, packeds, doubleSide);
        }
      }
    }
  }

  // 转为 typed array
  const result = {};
  let totalVertices = 0;
  for (const [name, ch] of Object.entries(channels)) {
    const vertexCount = ch.pos.length / 3;
    const indexCount = ch.idx.length;
    totalVertices += vertexCount;
    result[name] = {
      positions: new Float32Array(ch.pos),
      uvs: new Float32Array(ch.uv),
      packed: new Uint32Array(ch.packed),
      indices: new Uint32Array(ch.idx),
      vertexCount,
      indexCount,
    };
  }
  // 面剔除统计（§4.3）：供 HUD 世界数据看板展示剔除效率；开关关闭时返回 null（零采集）
  result.stats = collect
    ? {
      blocks,           // 非空方块数（出块候选）
      candidateFaces,   // 候选面数（立方体 ×6）
      faces,            // 实际出块面数
      culledFaces,      // 被剔除面数
      vertices: totalVertices,
    }
    : null;
  return result;
}
