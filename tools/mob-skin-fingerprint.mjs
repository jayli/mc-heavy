// tools/mob-skin-fingerprint.mjs — 四张生物皮肤的版式/配色/UV 权威（烘焙与门禁共用）
//
// 上游：~/ttt/mc/Minecraft-by-fable-5（MineJS，MIT）js/textures2.js 的 paintRegions。
// **只提取绘制语义与配色，不搬架构**。
//
// ⚠️ **产物不放 assets/textures/**：那里被 build-atlas.mjs 递归扫描进世界 atlas，
// 生物皮肤不属方块贴图，进去会污染 atlas（同 assets/zombie/skin.png 的既有口径）。
//
// ⚠️ **确定性**（红线 2）：随机源用固定种子 mulberry32，禁 Math.random。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..');
export const MOB_SKIN_DIR = path.join(REPO_ROOT, 'assets/mobs');
export const SKIN_SIZE = 64;          // 统一 64×64（上游 pig/creeper 是 64×32，留白到 64 高）
export const SKIN_LAYOUT_VERSION = 1;
export const MOB_SKIN_JSON = path.join(MOB_SKIN_DIR, 'skins.json');

export function skinPngPath(name) { return path.join(MOB_SKIN_DIR, `${name}.png`); }

/**
 * MC 标准盒展开（上游 boxUV 逐位复刻）。
 * 返回六面矩形 `[x, y, w, h]`（图片像素，左上原点）。
 * ⚠️ `front` 是 **−z** 面（脸朝 −z），与 BoxGeometry 的 faceIndex 映射见 UV_FACES。
 */
export function boxUV(u, v, w, h, d) {
  return {
    top: [u + d, v, w, d],
    bottom: [u + d + w, v, w, d],
    right: [u, v + d, d, h],
    front: [u + d, v + d, w, h],
    left: [u + d + w, v + d, d, h],
    back: [u + d + w + d, v + d, w, h],
  };
}

/**
 * 四张皮肤的版式与配色（唯一权威）。
 * `regions` 的键 = 部件名；legs 共用一个矩形（上游四腿同图）。
 * `seed` = 上游 mulberry32 种子，逐位复刻保证图案一致。
 */
export const MOB_SKINS = Object.freeze({
  pig: Object.freeze({
    seed: 101,
    regions: Object.freeze({
      head: Object.freeze({ uv: Object.freeze([0, 0, 8, 8, 8]), base: '#eea4a4', vary: Object.freeze(['#e29393', '#f5b5b5']) }),
      body: Object.freeze({ uv: Object.freeze([24, 0, 10, 8, 14]), base: '#eea4a4', vary: Object.freeze(['#e29393', '#f5b5b5', '#d98484']) }),
      leg: Object.freeze({ uv: Object.freeze([0, 16, 4, 6, 4]), base: '#e29393', vary: Object.freeze(['#d98484']) }),
    }),
  }),
  cow: Object.freeze({
    seed: 102,
    regions: Object.freeze({
      head: Object.freeze({ uv: Object.freeze([0, 0, 8, 8, 6]), base: '#5d4232', vary: Object.freeze(['#4f3829', '#6e503d']) }),
      body: Object.freeze({ uv: Object.freeze([0, 32, 12, 10, 18]), base: '#5d4232', vary: Object.freeze(['#4f3829', '#6e503d']) }),
      leg: Object.freeze({ uv: Object.freeze([0, 16, 4, 12, 4]), base: '#4a3526', vary: Object.freeze(['#3c2b1e']) }),
    }),
  }),
  sheep: Object.freeze({
    seed: 103,
    regions: Object.freeze({
      head: Object.freeze({ uv: Object.freeze([0, 0, 6, 6, 8]), base: '#d8c0b0', vary: Object.freeze(['#caa898']) }),
      body: Object.freeze({ uv: Object.freeze([0, 32, 10, 8, 16]), base: '#e8e8e8', vary: Object.freeze(['#f6f6f6', '#d8d8d8', '#ffffff']) }),
      leg: Object.freeze({ uv: Object.freeze([0, 16, 4, 12, 4]), base: '#e0e0e0', vary: Object.freeze(['#cfcfcf']) }),
    }),
  }),
  creeper: Object.freeze({
    seed: 104,
    regions: Object.freeze({
      head: Object.freeze({ uv: Object.freeze([0, 0, 8, 8, 8]), base: '#4fae4f', vary: null }),
      body: Object.freeze({ uv: Object.freeze([16, 16, 8, 12, 4]), base: '#4fae4f', vary: null }),
      leg: Object.freeze({ uv: Object.freeze([0, 16, 4, 6, 4]), base: '#4fae4f', vary: null }),
    }),
    camo: Object.freeze(['#4fae4f', '#3a8f3a', '#62c162', '#2e7a2e', '#55b855']),
  }),
});

export const MOB_SKIN_NAMES = Object.freeze(Object.keys(MOB_SKINS));

/**
 * 部件 → 皮肤矩形（源像素 `[u1,v1,u2,v2]`，供渲染侧重映射 UV）。
 *
 * ⚠️ **面序与 BoxGeometry 一致**：px, nx, py, ny, pz, nz。
 * 上游 boxUV 的语义映射：right=−x、left=+x、front=−z、back=+z、top=+y、bottom=−y。
 * ⇒ px←left, nx←right, py←top, ny←bottom, pz←back, nz←front。
 * **脸在 front（−z）⇒ 落到 nz**。这一条错了脸就长在后脑勺。
 */
export function skinRectsOf(skinName, partKey) {
  const r = MOB_SKINS[skinName].regions[partKey];
  const [u, v, w, h, d] = r.uv;
  const b = boxUV(u, v, w, h, d);
  const toRect = ([x, y, ww, hh]) => [x, y, x + ww, y + hh];
  return {
    px: toRect(b.left),
    nx: toRect(b.right),
    py: toRect(b.top),
    ny: toRect(b.bottom),
    pz: toRect(b.back),
    nz: toRect(b.front),   // 脸
  };
}

/** 上游 mulberry32（逐位复刻） */
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function fileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** 烘焙输入指纹 = 版式 + 配色 + 布局版本 */
export function mobSkinInputFingerprint() {
  const payload = JSON.stringify({ MOB_SKINS, SKIN_SIZE, SKIN_LAYOUT_VERSION });
  return { input: crypto.createHash('sha256').update(payload).digest('hex') };
}

/** 某矩形内的均值（产物契约用；只统计不透明像素） */
export function rectMeanRgb(data, size, rect) {
  const [u1, v1, u2, v2] = rect;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.min(v1, v2); y < Math.max(v1, v2); y++) {
    for (let x = Math.min(u1, u2); x < Math.max(u1, u2); x++) {
      const i = (y * size + x) * 4;
      if (data[i + 3] === 0) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  }
  return n ? [r / n, g / n, b / n].map((v) => +v.toFixed(2)) : [0, 0, 0];
}