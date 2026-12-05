// tools/bake-native-blocks.mjs — 20 个 native_ 方块贴图烘焙（批次一 Task 3）
//
// 用法：npm run nativeblocks
// 产物：assets/textures/native_*.png（16×16）+ assets/textures/native_blocks.meta.json
// 之后必须：npm run atlas（入世界图集）+ npm run icons（背包图标）
//
// **烘焙 = 数据格式转换**：把上游 MineJS 的 canvas 程序化绘制语义转成本仓的离线 PNG。
// 不产生新美术资源 —— 画法与配色逐项来自上游 js/textures.js（MIT）。
//
// ⚠️ 随机源 seed 派生（`tileRand(tile)`），与上游 `buildTileBitmap` 同口径。
// 用 Math.random 会让每次烘出不同像素、check:data 的指纹恒不匹配。
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  TILE_SIZE, NATIVE_BLOCKS_META, TEXTURES_DIR, VANILLA_SRC_DIR, NATIVE_BLOCK_TEXTURES, ALL_TILES,
  PAINT_SPECS, tileOutputPath, tileRand, nativeBlocksInputFingerprint, fileSha256, meanRgb,
} from './native-blocks-fingerprint.mjs';

const T = TILE_SIZE;

// ---------------------------------------------------------------------------
// Painter（上游 Painter 的等价实现，只保留本批用到的笔刷）
// ---------------------------------------------------------------------------

function hex(c) {
  if (Array.isArray(c)) return [c[0], c[1], c[2], c[3] === undefined ? 255 : c[3]];
  const s = c.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), 255];
}
function shade(c, f) {
  const q = hex(c);
  return [Math.min(255, q[0] * f) | 0, Math.min(255, q[1] * f) | 0, Math.min(255, q[2] * f) | 0, q[3]];
}
function mixc(a, b, t) {
  const x = hex(a), y = hex(b);
  return [x[0] + (y[0] - x[0]) * t | 0, x[1] + (y[1] - x[1]) * t | 0, x[2] + (y[2] - x[2]) * t | 0, x[3] + (y[3] - x[3]) * t | 0];
}

function makePainter(rand) {
  const img = new Uint8ClampedArray(T * T * 4);
  const p = {
    img, rand,
    px(x, y, c) {
      if (x < 0 || y < 0 || x >= T || y >= T) return;
      const q = hex(c); const i = (y * T + x) * 4;
      img[i] = q[0]; img[i + 1] = q[1]; img[i + 2] = q[2]; img[i + 3] = q[3];
    },
    fill(c) { for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) p.px(x, y, c); },
    rect(x0, y0, w, h, c) { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) p.px(x, y, c); },
    // 平滑噪声：cells×cells 随机格点 + 双线性（上游 noiseFn 逐位复刻）
    noiseFn(cells) {
      const g = [];
      for (let i = 0; i < cells * cells; i++) g.push(rand());
      return (x, y) => {
        const fx = x / T * cells, fy = y / T * cells;
        let x0 = fx | 0, y0 = fy | 0;
        let tx = fx - x0, ty = fy - y0;
        tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
        const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
        x0 %= cells; y0 %= cells;
        const a = g[y0 * cells + x0], b = g[y0 * cells + x1], c = g[y1 * cells + x0], d = g[y1 * cells + x1];
        return a + (b - a) * tx + (c + (d - c) * tx - (a + (b - a) * tx)) * ty;
      };
    },
    noiseTile(pal, cells, jitter) {
      const n = p.noiseFn(cells === undefined ? 4 : cells);
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        let v = n(x, y) + (rand() - 0.5) * (jitter === undefined ? 0.35 : jitter);
        v = Math.max(0, Math.min(0.999, v));
        p.px(x, y, pal[(v * pal.length) | 0]);
      }
    },
  };
  return p;
}

// ---------------------------------------------------------------------------
// 逐 op 画法（参数在 PAINT_SPECS，此处只有算法）
// ---------------------------------------------------------------------------

function paintPlanks(p, base) {
  const r = p.rand;
  for (let board = 0; board < 4; board++) {
    const bc = shade(base, 0.92 + r() * 0.16);
    for (let y = board * 4; y < board * 4 + 4; y++) {
      for (let x = 0; x < T; x++) {
        let c = bc;
        if (y % 4 === 3) c = shade(bc, 0.72);
        else if (r() < 0.1) c = shade(bc, 0.88 + r() * 0.2);
        p.px(x, y, c);
      }
    }
    const seam = (r() * T) | 0;
    for (let yy = board * 4; yy < board * 4 + 3; yy++) p.px(seam, yy, shade(bc, 0.7));
  }
}

function paintStoneBase(p) {
  const s = PAINT_SPECS.native_stone_base;
  p.noiseTile(s.pal, s.cells, s.jitter);
}

function paintOre(p, c1, c2) {
  paintStoneBase(p);
  const r = p.rand;
  for (let i = 0; i < 5; i++) {
    const x = 1 + ((r() * 13) | 0), y = 1 + ((r() * 13) | 0);
    p.px(x, y, c1); p.px(x + 1, y, c1); p.px(x, y + 1, c1); p.px(x + 1, y + 1, c2);
    if (r() < 0.5) p.px(x - 1, y, c2);
    if (r() < 0.4) p.px(x, y - 1, shade(c1, 1.3));
  }
}

function paintFurnaceSide(p) {
  p.noiseTile(['#7e7e7e', '#8b8b8b', '#6f6f6f'], 4, 0.35);
  for (let gy = 0; gy < 4; gy++) for (let gx = 0; gx < 4; gx++) {
    const x0 = gx * 4, y0 = gy * 4;
    for (let i = 0; i < 4; i++) { p.px(x0 + i, y0 + 3, '#5a5a5a'); p.px(x0 + 3, y0 + i, '#5a5a5a'); }
  }
}
function paintFurnaceFront(p) {
  paintFurnaceSide(p);
  p.rect(4, 8, 8, 7, '#2b2b2b'); p.rect(4, 8, 8, 1, '#1d1d1d'); p.rect(3, 7, 10, 1, '#5a5a5a');
}
function paintFurnaceLit(p) {
  paintFurnaceFront(p);
  const r = p.rand;
  for (let y = 10; y < 15; y++) for (let x = 5; x < 11; x++) {
    if (r() < 0.65) p.px(x, y, y > 12 ? '#ffd24a' : '#ff8c1a');
  }
}

function paintPumpkinSide(p) {
  const r = p.rand;
  for (let x = 0; x < T; x++) for (let y = 0; y < T; y++) {
    const rib = (x % 5 === 4);
    let c = rib ? '#b5660f' : (r() < 0.12 ? '#e3922a' : '#d87f1e');
    if (y === 0) c = shade(c, 0.85);
    p.px(x, y, c);
  }
}

function paintLogSide(p, dark, light) {
  const r = p.rand;
  for (let x = 0; x < T; x++) {
    const c = mixc(dark, light, 0.3 + 0.5 * Math.abs(Math.sin(x * 1.8 + r())));
    for (let y = 0; y < T; y++) {
      let cc = c;
      if (r() < 0.15) cc = shade(c, 0.85);
      if (r() < 0.06) cc = shade(c, 1.18);
      p.px(x, y, cc);
    }
  }
}
function paintLogTop(p, bark, wood) {
  p.fill(bark);
  const rings = ['#b8945f', '#a07c48', '#c2a06b', '#8d6b3c'];
  for (let i = 0; i < 6; i++) {
    const rad = 7 - i;
    const c = i === 0 ? wood : rings[i % rings.length];
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      if (d <= rad && d > rad - 1) p.px(x, y, c);
    }
  }
  p.rect(7, 7, 2, 2, shade(wood, 0.8));
}

function paintWheat(p, stage) {
  p.fill([0, 0, 0, 0]);
  const r = p.rand;
  const h = 3 + stage * 1.6;
  const ripe = stage / 7;
  const c1 = mixc('#3fae27', '#cfb637', ripe), c2 = mixc('#2f9420', '#b89b2a', ripe);
  for (let i = 0; i < 6; i++) {
    const x = 1 + i * 2.5 + ((r() * 2) | 0);
    const hh = h + ((r() * 3) | 0) - 1;
    for (let y = 0; y < hh && y < 15; y++) p.px(x | 0, 15 - y, y % 3 ? c1 : c2);
    if (stage >= 5) {
      p.px(x | 0, (15 - hh) | 0, mixc('#cfb637', '#e8d564', ripe));
      p.px((x | 0) + (r() < 0.5 ? 1 : -1), (16 - hh) | 0, '#caa92e');
    }
  }
}

function paintSapling(p, c1, c2) {
  p.fill([0, 0, 0, 0]);
  p.rect(7, 9, 2, 6, '#6b4a2a');
  const r = p.rand;
  for (let y = 2; y < 10; y++) for (let x = 4; x < 12; x++) {
    const dx = x - 7.5, dy = y - 5.5;
    if (dx * dx + dy * dy < 14 && r() < 0.8) p.px(x, y, r() < 0.5 ? c1 : c2);
  }
}

const OPS = {
  // `copy`：直接用 vanilla 原字节（与 grass-textures 的 copy 同口径）。
  // ⚠️ 源图必须存在且为 16×16 —— 尺寸不符要硬失败（静默缩放会让 tile 在 atlas 里错位）。
  copy: (p, s) => {
    const src = path.join(VANILLA_SRC_DIR, s.source);
    if (!fs.existsSync(src)) {
      throw new Error(`native-blocks: vanilla 源图不存在：${s.source}（期望 ${src}）`);
    }
    const png = PNG.sync.read(fs.readFileSync(src));
    if (png.width !== T || png.height !== T) {
      throw new Error(`native-blocks: ${s.source} 尺寸 ${png.width}×${png.height} ≠ ${T}×${T}`);
    }
    p.img.set(png.data);
  },
  noiseTile: (p, s) => p.noiseTile(s.pal, s.cells, s.jitter),
  planks: (p, s) => paintPlanks(p, s.base),
  ore: (p, s) => paintOre(p, s.c1, s.c2),
  furnaceSide: (p) => paintFurnaceSide(p),
  furnaceFront: (p) => paintFurnaceFront(p),
  furnaceLit: (p) => paintFurnaceLit(p),
  tableTop: (p, s) => {
    paintPlanks(p, s.base);
    for (let i = 1; i < 15; i++) { p.px(i, 1, '#6e552e'); p.px(i, 14, '#6e552e'); p.px(1, i, '#6e552e'); p.px(14, i, '#6e552e'); }
    for (let i = 2; i < 14; i++) { p.px(i, 7, '#7d6136'); p.px(7, i, '#7d6136'); }
  },
  tableSide: (p, s) => {
    paintPlanks(p, s.base);
    p.rect(2, 3, 5, 3, '#9b9b9b');
    for (let i = 0; i < 5; i++) p.px(2 + i, 6, i % 2 ? '#8a8a8a' : '#6f6f6f');
    p.rect(1, 4, 1, 1, '#5d4527');
  },
  tableFront: (p, s) => {
    paintPlanks(p, s.base);
    p.rect(9, 3, 4, 2, '#8a8a8a'); p.rect(10, 5, 1, 4, '#6d4d2c');
    p.rect(3, 4, 3, 3, '#6e552e'); p.rect(4, 5, 1, 1, '#caa564');
  },
  farmland: (p) => {
    p.noiseTile(['#56351c', '#4a2d17', '#5f3c20'], 4, 0.5);
    for (let x = 1; x < T; x += 4) for (let y = 0; y < T; y++) p.px(x, y, '#3b2412');
  },
  sandstone: (p) => {
    p.noiseTile(['#d9cf9e', '#d4c995', '#dfd6a8'], 4, 0.3);
    const r = p.rand;
    for (let y = 3; y < T; y += 4) for (let x = 0; x < T; x++) if (r() < 0.8) p.px(x, y, '#b3a878');
    p.rect(0, 0, 16, 1, '#e3dab1'); p.rect(0, 15, 16, 1, '#b3a878');
  },
  pumpkinSide: (p) => paintPumpkinSide(p),
  pumpkinTop: (p) => { paintPumpkinSide(p); p.rect(6, 6, 4, 4, '#7a8a32'); p.rect(7, 7, 2, 2, '#5d4527'); },
  pumpkinFace: (p) => {
    paintPumpkinSide(p);
    p.rect(3, 5, 3, 2, '#3b2003'); p.px(4, 4, '#3b2003');
    p.rect(10, 5, 3, 2, '#3b2003'); p.px(11, 4, '#3b2003');
    p.rect(4, 10, 8, 2, '#3b2003');
    p.px(5, 9, '#3b2003'); p.px(8, 9, '#3b2003'); p.px(11, 9, '#3b2003');
    p.px(6, 12, '#3b2003'); p.px(9, 12, '#3b2003');
  },
  pumpkinLit: (p) => {
    paintPumpkinSide(p);
    p.rect(3, 5, 3, 2, '#ffe45c'); p.px(4, 4, '#ffe45c');
    p.rect(10, 5, 3, 2, '#ffe45c'); p.px(11, 4, '#ffe45c');
    p.rect(4, 10, 8, 2, '#ffd83a');
    p.px(5, 9, '#ffe45c'); p.px(8, 9, '#ffe45c'); p.px(11, 9, '#ffe45c');
    p.px(6, 12, '#ffd83a'); p.px(9, 12, '#ffd83a');
  },
  // ☠️ `torch` 已停用（2026-12-05 迁到 vanilla 原图，见 PAINT_SPECS.native_torch）。
  // 保留这段画法仅作历史记录；**不要**把 PAINT_SPECS 改回 `op:'torch'` ——
  // 它的火焰在 y=3..6，而 mesher 的 TORCH_TOP_REGION 现在按 vanilla 取 y 6..8。
  torch: (p) => {
    p.fill([0, 0, 0, 0]);
    p.rect(7, 6, 2, 10, '#6d4d2c');
    p.px(7, 8, '#7d5a36'); p.px(8, 11, '#5d3f22');
    p.rect(7, 4, 2, 2, '#ffd763');
    p.px(7, 3, '#fff1a8'); p.px(8, 3, '#ffea8c');
    p.px(7, 5, '#f8a13c'); p.px(8, 5, '#ff8c2e');
  },
  ladder: (p) => {
    p.fill([0, 0, 0, 0]);
    p.rect(2, 0, 2, 16, '#9c7f4e'); p.rect(12, 0, 2, 16, '#9c7f4e');
    for (let y = 1; y < 16; y += 4) p.rect(2, y, 12, 2, '#b29055');
    p.rect(3, 0, 1, 16, '#7d6136'); p.rect(13, 0, 1, 16, '#7d6136');
  },
  mushroomBrown: (p) => {
    p.fill([0, 0, 0, 0]);
    p.rect(7, 9, 2, 6, '#cfc5b0');
    p.rect(5, 6, 6, 3, '#8a6644');
    p.rect(6, 5, 4, 1, '#9c7650');
    p.px(6, 6, '#a88058'); p.px(9, 7, '#76553a');
  },
  logSide: (p, s) => paintLogSide(p, s.dark, s.light),
  logTop: (p, s) => paintLogTop(p, s.bark, s.wood),
  wheat: (p, s) => paintWheat(p, s.stage),
  sapling: (p, s) => paintSapling(p, s.c1, s.c2),
};

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function buildTile(tile) {
  const spec = PAINT_SPECS[tile];
  if (!spec) throw new Error(`native-blocks: tile ${tile} 无 PAINT_SPECS 条目`);
  const fn = OPS[spec.op];
  if (!fn) throw new Error(`native-blocks: 未知 op ${spec.op}（tile ${tile}）`);
  const p = makePainter(tileRand(tile));
  fn(p, spec);
  return p.img;
}

fs.mkdirSync(TEXTURES_DIR, { recursive: true });
const fp = nativeBlocksInputFingerprint();
const tiles = [];
for (const tile of ALL_TILES) {
  const data = buildTile(tile);
  const png = new PNG({ width: T, height: T });
  png.data = Buffer.from(data);
  const out = tileOutputPath(tile);
  fs.writeFileSync(out, PNG.sync.write(png));
  tiles.push({ name: tile, size: T, meanRgb: meanRgb(data), sha256: fileSha256(out) });
}

fs.writeFileSync(NATIVE_BLOCKS_META, `${JSON.stringify({
  generator: 'tools/bake-native-blocks.mjs',
  upstream: 'MineJS (RobinVico, MIT) js/textures.js 的程序化绘制语义',
  fingerprints: fp,
  blocks: NATIVE_BLOCK_TEXTURES.map((b) => ({ name: b.name, kind: b.kind, tiles: b.tiles })),
  tiles,
}, null, 2)}\n`);

console.log(`native 方块贴图烘焙：${NATIVE_BLOCK_TEXTURES.length} 方块 / ${tiles.length} 张 ${T}×${T} PNG`);
console.log(`  指纹 ${fp.input.slice(0, 16)}…  meta → ${path.relative(process.cwd(), NATIVE_BLOCKS_META)}`);
console.log('  之后必须：npm run atlas && npm run icons');