// tools/bake-mob-skins.mjs — 烘焙四张生物皮肤（猪/牛/羊/苦力怕，MC 标准盒展开）
//
// 用法：npm run mobskins
// 产物：assets/mobs/{pig,cow,sheep,creeper}.png（64×64）+ assets/mobs/skins.json
//
// **烘焙 = 数据格式转换**：把上游 MineJS 的 canvas 绘制语义转成离线 PNG。
// 不产生新美术资源 —— 配色/五官/斑点逐项来自上游 js/textures2.js（MIT）。
//
// ⚠️ 产物**不放 assets/textures/**（会被 build-atlas 扫进世界 atlas，污染方块图集）。
// ⚠️ 绘制顺序载荷性：先铺六面基色 → 再噪声斑点 → 再五官/白斑/蹄。
//    倒过来会让五官被噪声盖掉，或某些面采样到未写入的透明黑。
import fs from 'node:fs';
import { PNG } from 'pngjs';
import {
  SKIN_SIZE, SKIN_LAYOUT_VERSION, MOB_SKIN_DIR, MOB_SKIN_JSON, MOB_SKINS, MOB_SKIN_NAMES,
  skinPngPath, boxUV, mulberry32, mobSkinInputFingerprint, fileSha256, skinRectsOf, rectMeanRgb,
} from './mob-skin-fingerprint.mjs';

const S = SKIN_SIZE;

function hex(c) {
  const s = c.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), 255];
}

function makeCanvas() {
  const data = new Uint8ClampedArray(S * S * 4);   // 全透明起点
  return {
    data,
    px(x, y, c) {
      if (x < 0 || y < 0 || x >= S || y >= S) return;
      const q = hex(c); const i = (y * S + x) * 4;
      data[i] = q[0]; data[i + 1] = q[1]; data[i + 2] = q[2]; data[i + 3] = q[3];
    },
    rect(x, y, w, h, c) {
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.px(xx, yy, c);
    },
  };
}

/** 六面铺基色 + 噪声斑点（上游 paintBoxAll） */
function paintBoxAll(cv, uvb, base, rand, vary, density = 0.25) {
  for (const face of ['top', 'bottom', 'right', 'front', 'left', 'back']) {
    const r = uvb[face];
    cv.rect(r[0], r[1], r[2], r[3], base);
    if (!vary) continue;
    const n = Math.floor(r[2] * r[3] * density);
    for (let i = 0; i < n; i++) {
      const c = vary[Math.floor(rand() * vary.length)];
      cv.px(r[0] + Math.floor(rand() * r[2]), r[1] + Math.floor(rand() * r[3]), c);
    }
  }
}

/** 撒点（上游 speck，密度可 >1） */
function speck(cv, r, rand, colors, density) {
  const n = Math.floor(r[2] * r[3] * density);
  for (let i = 0; i < n; i++) {
    cv.px(r[0] + Math.floor(rand() * r[2]), r[1] + Math.floor(rand() * r[3]),
      colors[Math.floor(rand() * colors.length)]);
  }
}

function buildSkin(name) {
  const spec = MOB_SKINS[name];
  const cv = makeCanvas();
  const rand = mulberry32(spec.seed);
  const R = spec.regions;
  const headUV = boxUV(...R.head.uv);
  const bodyUV = boxUV(...R.body.uv);
  const legUV = boxUV(...R.leg.uv);

  if (name === 'creeper') {
    // 迷彩：基色 + 高密度五色斑（上游 camoFill，density 1.2）
    for (const uvb of [headUV, bodyUV, legUV]) {
      for (const face of ['top', 'bottom', 'right', 'front', 'left', 'back']) {
        const r = uvb[face];
        cv.rect(r[0], r[1], r[2], r[3], '#4fae4f');
        speck(cv, r, rand, spec.camo, 1.2);
      }
    }
    // 经典苦力怕脸（两只方眼 + T 形嘴）
    const f = headUV.front;
    cv.rect(f[0] + 1, f[1] + 2, 2, 2, '#0a0a0a');
    cv.rect(f[0] + 5, f[1] + 2, 2, 2, '#0a0a0a');
    cv.rect(f[0] + 3, f[1] + 4, 2, 3, '#0a0a0a');
    cv.rect(f[0] + 2, f[1] + 5, 1, 3, '#0a0a0a');
    cv.rect(f[0] + 5, f[1] + 5, 1, 3, '#0a0a0a');
    return cv.data;
  }

  paintBoxAll(cv, headUV, R.head.base, rand, R.head.vary);
  paintBoxAll(cv, bodyUV, R.body.base, rand, R.body.vary);
  paintBoxAll(cv, legUV, R.leg.base, rand, R.leg.vary);

  const f = headUV.front;
  if (name === 'pig') {
    // 眼（白 + 瞳）+ 猪鼻
    cv.px(f[0] + 1, f[1] + 2, '#ffffff'); cv.px(f[0] + 1, f[1] + 3, '#1d1d3a');
    cv.px(f[0] + 6, f[1] + 2, '#ffffff'); cv.px(f[0] + 6, f[1] + 3, '#1d1d3a');
    cv.rect(f[0] + 2, f[1] + 4, 4, 3, '#d98484');
    cv.px(f[0] + 3, f[1] + 5, '#a85e5e'); cv.px(f[0] + 4, f[1] + 5, '#a85e5e');
  } else if (name === 'cow') {
    // 白斑块（顶面 + 两侧）
    speck(cv, bodyUV.top, rand, ['#e8e4dc', '#dcd6ca'], 0.35);
    speck(cv, bodyUV.left, rand, ['#e8e4dc'], 0.25);
    speck(cv, bodyUV.right, rand, ['#e8e4dc'], 0.25);
    // 白脸 + 眼 + 鼻
    cv.rect(f[0] + 2, f[1] + 3, 4, 5, '#e8e4dc');
    cv.px(f[0] + 1, f[1] + 2, '#ffffff'); cv.px(f[0] + 1, f[1] + 3, '#1d1d3a');
    cv.px(f[0] + 6, f[1] + 2, '#ffffff'); cv.px(f[0] + 6, f[1] + 3, '#1d1d3a');
    cv.rect(f[0] + 3, f[1] + 6, 2, 2, '#caa28c');
  } else if (name === 'sheep') {
    // 蹄（腿前端下部）
    cv.rect(legUV.front[0], legUV.front[1] + 9, 4, 3, '#c0a896');
    cv.px(f[0] + 1, f[1] + 2, '#ffffff'); cv.px(f[0] + 1, f[1] + 3, '#1d1d3a');
    cv.px(f[0] + 4, f[1] + 2, '#ffffff'); cv.px(f[0] + 4, f[1] + 3, '#1d1d3a');
    cv.rect(f[0] + 2, f[1] + 4, 2, 1, '#b08878');
  }
  return cv.data;
}

fs.mkdirSync(MOB_SKIN_DIR, { recursive: true });
const fp = mobSkinInputFingerprint();
const skins = [];
for (const name of MOB_SKIN_NAMES) {
  const data = buildSkin(name);
  const png = new PNG({ width: S, height: S });
  png.data = Buffer.from(data);
  const out = skinPngPath(name);
  fs.writeFileSync(out, PNG.sync.write(png));
  // 逐部件脸矩形均值（产物契约：脸必须真的画上了东西）
  const faceRect = skinRectsOf(name, 'head').nz;
  skins.push({
    name, size: S, sha256: fileSha256(out),
    faceMeanRgb: rectMeanRgb(data, S, faceRect),
    regions: Object.fromEntries(['head', 'body', 'leg'].map((k) => [k, skinRectsOf(name, k)])),
  });
}

fs.writeFileSync(MOB_SKIN_JSON, `${JSON.stringify({
  generator: 'tools/bake-mob-skins.mjs',
  upstream: 'MineJS (RobinVico, MIT) js/textures2.js paintRegions',
  layoutVersion: SKIN_LAYOUT_VERSION,
  size: S,
  fingerprints: fp,
  skins,
}, null, 2)}\n`);

console.log(`生物皮肤烘焙：${skins.length} 张 ${S}×${S} → assets/mobs/`);
console.log(`  指纹 ${fp.input.slice(0, 16)}…`);
for (const s of skins) console.log(`  ${s.name.padEnd(8)} 脸均值 rgb(${s.faceMeanRgb.join(',')})`);