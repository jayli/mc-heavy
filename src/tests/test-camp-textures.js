// src/tests/test-camp-textures.js — 沙漠兵营地带贴图烘焙的纯函数（P0）
//
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §4.1
// 计划：docs/superpowers/plans/2026-11-29-desert-camp-textures.md Task 2
//
// 本文件只测**纯函数**（`tools/camp-textures-parse.mjs`），喂**合成小图**，不读真实 PNG：
// 浏览器无 pngjs、Node 无 canvas，两侧都拿不到真实 PNG 的像素。真实素材的判据落在
// node 烘焙器自检与 `check:data` 的 `[兵营贴图]`（Tier 2），与 test-stone-bricks.js 同分工。
//
// ⚠️ **绝不能 import `tools/camp-textures-fingerprint.mjs`** —— 它依赖 node:fs/node:crypto，
// 浏览器解析失败 → 模块不加载 → Worker 起不来 → 白屏，而 check:arch 抓不到这类运行时失败。
//
// 两条判据设计的理由（本仓既有教训）：
//   · 动画条（16×64 / 16×128）若整张当 16×16 用，atlas 会把它降到 128×128 ⇒ 营火变成竖直彩带。
//     故 frameAt 的边界必须逐条钉：非动画条 frame>0、帧号越界、高度非整倍。
//   · 均值若把透明像素算进去，`pumpkin_stem`（35/256 不透明）这类图的数字会偏，
//     且换图后拓不到 ⇒ alpha≥8 的边界（8 计入 / 7 排除）单独一条用例。
import { test } from './runner.js';
import { assertEqual, assertDeepEqual, assertThrows } from './assert.js';
import { frameAt, meanRgb } from '../../tools/camp-textures-parse.mjs';

/** 造一张 w×h 的图（每格给 [r,g,b,a]，a 省略为 255） */
function img(w, h, cells) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const c = cells[i];
    data[i * 4] = c[0]; data[i * 4 + 1] = c[1]; data[i * 4 + 2] = c[2];
    data[i * 4 + 3] = c[3] === undefined ? 255 : c[3];
  }
  return { width: w, height: h, data };
}

test('frameAt: 非动画条 frame=0 原样返回', () => {
  const src = img(16, 16, new Array(256).fill([10, 20, 30, 255]));
  const out = frameAt(src, 0, 16);
  assertEqual(out.width, 16);
  assertEqual(out.height, 16);
  assertEqual(out.data[0], 10);
  assertEqual(out.data[1], 20);
  assertEqual(out.data[2], 30);
});

test('frameAt: 非动画条 frame>0 必须 throw', () => {
  const src = img(16, 16, new Array(256).fill([1, 2, 3, 255]));
  assertThrows(() => frameAt(src, 1, 16));
});

test('frameAt: 4 帧动画条取第 2 帧', () => {
  // 16×64，帧 i 整帧一个颜色：r = i*10
  const cells = [];
  for (let f = 0; f < 4; f++) for (let k = 0; k < 256; k++) cells.push([f * 10, 0, 0, 255]);
  const out = frameAt(img(16, 64, cells), 2, 16);
  assertEqual(out.width, 16);
  assertEqual(out.height, 16);
  assertEqual(out.data[0], 20);
  // 末格也必须是第 2 帧的色（证明整帧拷贝而不是只拷了首行）
  assertEqual(out.data[(256 - 1) * 4], 20);
});

test('frameAt: 8 帧动画条取第 0 帧（campfire_fire 口径）', () => {
  const cells = [];
  for (let f = 0; f < 8; f++) for (let k = 0; k < 256; k++) cells.push([f * 30, 0, 0, 255]);
  const out = frameAt(img(16, 128, cells), 0, 16);
  assertEqual(out.height, 16);
  assertEqual(out.data[0], 0);
});

test('frameAt: 帧号越界必须 throw', () => {
  const cells = new Array(16 * 64).fill([0, 0, 0, 255]);
  assertThrows(() => frameAt(img(16, 64, cells), 4, 16));
});

test('frameAt: 负帧号必须 throw', () => {
  const cells = new Array(16 * 64).fill([0, 0, 0, 255]);
  assertThrows(() => frameAt(img(16, 64, cells), -1, 16));
});

test('frameAt: 高度非 16 整数倍必须 throw', () => {
  const cells = new Array(16 * 20).fill([0, 0, 0, 255]);
  assertThrows(() => frameAt(img(16, 20, cells), 0, 16));
});

test('frameAt: 宽度不等于 size 必须 throw', () => {
  const cells = new Array(32 * 16).fill([0, 0, 0, 255]);
  assertThrows(() => frameAt(img(32, 16, cells), 0, 16));
});

test('meanRgb: 只算 alpha>=8 的像素', () => {
  // 两格不透明 [100,0,0] / [200,0,0]，两格全透明 [255,255,255,0]
  const src = img(2, 2, [[100, 0, 0, 255], [200, 0, 0, 255], [255, 255, 255, 0], [255, 255, 255, 0]]);
  assertDeepEqual(meanRgb(src), [150, 0, 0]);
});

test('meanRgb: alpha=8 计入、alpha=7 排除（边界）', () => {
  const src = img(2, 1, [[100, 0, 0, 8], [200, 0, 0, 7]]);
  assertDeepEqual(meanRgb(src), [100, 0, 0]);
});

test('meanRgb: 三通道独立（不是灰度平均）', () => {
  const src = img(1, 2, [[10, 20, 30, 255], [30, 60, 90, 255]]);
  assertDeepEqual(meanRgb(src), [20, 40, 60]);
});

test('meanRgb: 零不透明像素必须 throw', () => {
  const src = img(2, 2, new Array(4).fill([0, 0, 0, 0]));
  assertThrows(() => meanRgb(src));
});