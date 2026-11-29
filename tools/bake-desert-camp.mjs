// tools/bake-desert-camp.mjs — 把 8 件 MineColonies `.blueprint` 烘焙成结构 JSON
//
// 用法：npm run camp                烘焙 → assets/structures/camp_*.json（8 个）+ camp.meta.json
//       npm run camp -- --census    只打印源方块普查与映射结果，不写文件
//
// ## 产物是什么（避免「烘焙 = 新美术资源」的误会）
// **不产生任何新贴图、不产生任何新几何定义**：只是把上游 gzip+NBT 蓝图转成紧凑 JSON
// （palette 索引 + 扁平数组，stride 5 带朝向）。映射目标全部是 P1 已声明的 212 项方块。
//
// ## 来源与许可
// MineColonies (ldtteam/minecolonies, GPL-3.0)。素材入库在 assets/desert-camp/src/blueprints/。
//
// ## 关键格式事实（survey §1.2 实测，9515/9515 文件自证）
//   · gzip + 未压缩大端 NBT
//   · `blocks` 是 int[]，**每 int 打包 2 个 15 位调色板下标**（高 16 位在前）
//   · 索引轴序 **(y*sz + z)*sx + x**（y-major）—— 用 tile_entity 落格判据实测 100.0%
//   · 体积校验 ceil(sx·sy·sz / 2) === blocks.length（8/8 通过）
//
// ## 有意偏离上游（设计稿 §4.6）
//   ① 占位块按角色查表（上游是运行期读建筑设置，风格调色板不在仓库里）
//   ② domum_ornamentum 用既有几何近似（本期 58 格 = 0.5%）
//   ③ 转角台阶（shape=inner/outer）→ 直台阶近似（本仓 TEMPLATES 只有 L 形直台阶）
//   ④ 门是单方块整门（无方块状态机）；三色床全映既有红床
//   ⑤ **本期不做旋转变体**：8 件各一个基准朝向，朝向由 P3 的布局决定
//
// ## 不做孤立格剔除（与 bake-medieval-ship 不同）
// 建筑自带独立装饰件（火把 / 雕像 / 路灯），按「26 邻域无邻居」剔会删掉它们。
// `check:data` 的 `[结构 JSON]` 环节另有「孤立列 + 超次高 5 格」判据兜住真数据异常。
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { NbtReader } from './nbt-reader.mjs';
import { classify, isAir } from './camp-classify.mjs';
import { rotateOffset } from '../src/mesh/mesher.js';
import {
  CAMP_BUILDINGS, CAMP_STRIDE, CAMP_META, CAMP_METRICS,
  campSourcePath, campOutputPath, campInputFingerprint, fileSha256,
} from './camp-fingerprint.mjs';
import { BLOCKS } from '../src/voxel/blocks-data.js';

const REGISTERED = new Set(BLOCKS.map((b) => b.name));
const AS_CENSUS = process.argv.includes('--census');

/**
 * `blocks` 是 int 数组，每 int 打包**两个 15 位下标**（高 16 位在前）。
 * 解包后长度 = sx*sy*sz（奇数体积时上游按 ceil(vol/2) 存，末位补 0）。
 */
function unpackIndices(ints) {
  const out = new Array(ints.length * 2);
  for (let i = 0; i < ints.length; i++) {
    out[i * 2] = (ints[i] >>> 16) & 0xffff;
    out[i * 2 + 1] = ints[i] & 0xffff;
  }
  return out;
}

/** 打开一份蓝图，返回带 `at(x,y,z)` 访问器的对象（越界返回 null） */
function openBlueprint(file) {
  const raw = gunzipSync(fs.readFileSync(file));
  const r = new NbtReader(raw);
  r.u1(); r.str();
  const nbt = r.payload(10);
  const sx = nbt.size_x, sy = nbt.size_y, sz = nbt.size_z;
  const vol = sx * sy * sz;
  if (Math.ceil(vol / 2) !== nbt.blocks.length) {
    throw new Error(`${path.basename(file)}: 体积校验失败 ${vol} 格 vs ${nbt.blocks.length} ints`
      + '（格式解析错了，不是素材问题）');
  }
  const pal = nbt.palette || [];
  const idx = unpackIndices(nbt.blocks);
  return {
    sx, sy, sz, name: path.basename(file),
    at: (x, y, z) => {
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return null;
      return pal[idx[(y * sz + z) * sx + x]] ?? null;
    },
  };
}

/**
 * 一件蓝图 → 居中后的格列表 + 尺寸。
 *
 * 原点：x/z 取非空气包围盒中心，y 归一化到 1
 * （`rasterizeStructure` 按 `y + b.y - 1` 落位 ⇒ y=1 是贴地层）。
 */
function bakeOne(key) {
  const bp = openBlueprint(campSourcePath(key));
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
  let sourceNonAir = 0;
  for (let y = 0; y < bp.sy; y++) {
    for (let z = 0; z < bp.sz; z++) {
      for (let x = 0; x < bp.sx; x++) {
        if (isAir(bp.at(x, y, z))) continue;
        sourceNonAir++;
        if (x < mnx) mnx = x; if (x > mxx) mxx = x;
        if (y < mny) mny = y; if (y > mxy) mxy = y;
        if (z < mnz) mnz = z; if (z > mxz) mxz = z;
      }
    }
  }
  if (sourceNonAir === 0) throw new Error(`${key}: 全空气（单格 hut 桩不该进候选池）`);

  const OX = Math.floor((mnx + mxx) / 2);
  const OZ = Math.floor((mnz + mxz) / 2);
  const cells = [];
  let dropped = 0;
  for (let y = mny; y <= mxy; y++) {
    for (let z = mnz; z <= mxz; z++) {
      for (let x = mnx; x <= mxx; x++) {
        if (isAir(bp.at(x, y, z))) continue;
        const res = classify(bp, x, y, z);
        if (res === null) { dropped++; continue; }
        if (!REGISTERED.has(res.block)) {
          throw new Error(`${key}: 映射目标未注册 ${res.block}（补 blocks-data.js 后重跑）`);
        }
        if (!(res.meta >= 0 && res.meta <= 3)) {
          throw new Error(`${key}: meta 越界 ${res.meta}（${res.block}）`);
        }
        cells.push({ x: x - OX, y: y - mny + 1, z: z - OZ, name: res.block, meta: res.meta });
      }
    }
  }
  // ⚠️ **对账断言**：源非空气格数必须等于产出 + 丢弃。
  //    漏一格说明有分支静默吞掉了它（classify 的 throw 之外的路径）。
  if (sourceNonAir !== cells.length + dropped) {
    throw new Error(`${key}: 对账失败 源 ${sourceNonAir} ≠ 产出 ${cells.length} + 丢弃 ${dropped}`);
  }

  // palette 顺序确定性：按格出现顺序（y→z→x 已排序）首次出现即入表
  const palette = [], pi = new Map();
  const blocks = [];
  for (const c of cells) {
    let k = pi.get(c.name);
    if (k === undefined) { k = palette.length; palette.push(c.name); pi.set(c.name, k); }
    blocks.push(c.x, c.y, c.z, k, c.meta);
  }
  const metrics = {
    cells: cells.length, dropped, sourceNonAir,
    width: mxx - mnx + 1, height: mxy - mny + 1, depth: mxz - mnz + 1,
    paletteSize: palette.length,
    loX: mnx - OX, hiX: mxx - OX, loZ: mnz - OZ, hiZ: mxz - OZ,
    minY: 1, maxY: mxy - mny + 1,
  };
  return {
    json: { version: 1, stride: CAMP_STRIDE, floorRow: 1, palette, blocks },
    metrics,
    // 供 variantOf 旋转用（基准朝向的格列表，已居中）
    cells, dropped, sourceNonAir,
  };
}

/**
 * 基准格列表 + 旋转 o → 产物 JSON（照 bake-town.mjs 的 variantOf）。
 *
 * ⚠️ **meta 必须同步 `(meta + o) & 3`**：产物内部的台阶/栏杆自身朝向也要转，
 *    只转坐标不转 meta 会让建筑转了而台阶没转 ⇒ 朝向错乱。
 * ⚠️ **旋转后重新居中**：偶数跳度的 bbox 旋转后中心会偏，不重居中会让落位偏一格。
 */
function variantOf(base, o) {
  const rotated = base.cells.map((c) => {
    const [rx, , rz] = rotateOffset(c.x, 0, c.z, o);
    return { x: rx, y: c.y, z: rz, name: c.name, meta: (c.meta + o) & 3 };
  });
  let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
  let mny = Infinity, mxy = -Infinity;
  for (const c of rotated) {
    if (c.x < mnx) mnx = c.x; if (c.x > mxx) mxx = c.x;
    if (c.z < mnz) mnz = c.z; if (c.z > mxz) mxz = c.z;
    if (c.y < mny) mny = c.y; if (c.y > mxy) mxy = c.y;
  }
  const shiftX = Math.floor((mnx + mxx) / 2), shiftZ = Math.floor((mnz + mxz) / 2);
  const palette = [], pi = new Map();
  const blocks = [];
  for (const c of rotated) {
    let k = pi.get(c.name);
    if (k === undefined) { k = palette.length; palette.push(c.name); pi.set(c.name, k); }
    blocks.push(c.x - shiftX, c.y, c.z - shiftZ, k, c.meta);
  }
  return {
    json: { version: 1, stride: CAMP_STRIDE, floorRow: 1, palette, blocks },
    metrics: {
      cells: rotated.length, dropped: base.dropped, sourceNonAir: base.sourceNonAir,
      width: mxx - mnx + 1, height: mxy - mny + 1, depth: mxz - mnz + 1,
      paletteSize: palette.length,
      loX: mnx - shiftX, hiX: mxx - shiftX, loZ: mnz - shiftZ, hiZ: mxz - shiftZ,
      minY: mny, maxY: mxy,
    },
  };
}

/** 冻结指标断言：产物与 CAMP_METRICS 逐项相等（改算法/素材后必须重标） */
function assertMetrics(key, got) {
  const want = CAMP_METRICS[key];
  if (!want) throw new Error(`${key}: CAMP_METRICS 里没有该件的记录`);
  for (const [field, w] of Object.entries(want)) {
    if (got[field] !== w) {
      throw new Error(`${key}.${field}: ${got[field]} ≠ 冻结 ${w}`
        + '（素材或映射变了？确认后重标 CAMP_METRICS 并重烘）');
    }
  }
}

function bake() {
  const records = {};
  for (const [key, def] of Object.entries(CAMP_BUILDINGS)) {
    // 旋转变体：源同 `rotateFrom` 指的那件，烘焙期转好（运行期零旋转逻辑，红线 3）
    const base = bakeOne(def.rotateFrom ?? key);
    const { json, metrics } = def.rotate
      ? variantOf(base, def.rotate)
      : base;
    if (!AS_CENSUS) assertMetrics(key, metrics);
    records[key] = {
      source: def.source,
      sourceSha256: fileSha256(campSourcePath(def.rotateFrom ?? key)),
      out: def.out,
      role: def.role,
      rotate: def.rotate ?? 0,
      ...metrics,
    };
    if (!AS_CENSUS) {
      fs.writeFileSync(campOutputPath(key), `${JSON.stringify(json)}\n`);
    }
    console.log(`${key.padEnd(20)} ${String(metrics.width).padStart(3)}×${String(metrics.height).padStart(2)}×${String(metrics.depth).padStart(3)}`
      + `  格 ${String(metrics.cells).padStart(5)}  丢弃 ${String(metrics.dropped).padStart(2)}`
      + `  palette ${String(metrics.paletteSize).padStart(2)}  ${def.role}`);
  }

  const total = Object.values(records).reduce((s, r) => s + r.cells, 0);
  const fp = campInputFingerprint();
  if (AS_CENSUS) {
    console.log(`[census] 合计 ${total} 格（不写文件）`);
    console.log(`[census] 指纹 ${fp.input}`);
    return;
  }
  fs.writeFileSync(CAMP_META, `${JSON.stringify({
    version: 1, stride: CAMP_STRIDE, buildings: records, fingerprints: fp,
  }, null, 2)}\n`);
  console.log(`共 ${Object.keys(records).length} 件 / ${total} 格`);
  console.log(`指纹 ${fp.input}`);
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(import.meta.url.replace('file://', ''));
if (invokedDirectly) bake();