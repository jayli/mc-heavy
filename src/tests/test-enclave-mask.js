// src/tests/test-enclave-mask.js — 飞地水面遮罩与存档兼容（山地飞地 Task 7）
//
// ⚠️ **不改 PROGRESS_VERSION**（Task 7 Ruling）：飞地是 seed 的纯函数，
// 距 City 6100~7400 格（10 seed 实测），既有 edits 与飞地圆零重叠 ⇒ 无数据需迁移。
// bump 版本会让所有旧进度包报 unsupported-version（真实破坏），收益为零。
// ☠️ 若将来飞地改成非 seed 纯函数（如可配置位置），必须回来 bump —— 本文件的
// 「飞地是 seed 纯函数」用例就是那道守卫。
import { readGameSource } from './read-game-source.js';
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { inEnclaveCircle, OCEAN_MASK_NO_ENCLAVE } from '../render/ocean-mask.js';
import { computeEnclaveZone } from '../gen/structures/enclave-zone.js';
import { ENCLAVE_RADIUS } from '../gen/structures/enclave-config.js';
import { PROGRESS_VERSION, PROGRESS_FORMAT, encodeProgress, decodeProgress } from '../save/progress-codec.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { blockIndex, decodeBlockIndex } from '../voxel/constants.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];
const _regPromise = buildDefaultRegistry();

test('enclave-mask: 圆内强制渲', () => {
  const z = computeEnclaveZone(12345);
  const e = { cx: z.cx, cz: z.cz, radius: ENCLAVE_RADIUS };
  assertTrue(inEnclaveCircle(z.cx, z.cz, e), '圆心必须在门控内');
  assertTrue(inEnclaveCircle(z.cx + ENCLAVE_RADIUS - 1, z.cz, e), 'R-1 在内');
});

test('enclave-mask: 圆外不门控', () => {
  const z = computeEnclaveZone(12345);
  const e = { cx: z.cx, cz: z.cz, radius: ENCLAVE_RADIUS };
  assertTrue(!inEnclaveCircle(z.cx + ENCLAVE_RADIUS + 10, z.cz, e), 'R+10 必须在外');
  assertTrue(!inEnclaveCircle(z.cx, z.cz + ENCLAVE_RADIUS + 10, e), '另一方向同理');
});

test('enclave-mask: null 哨兵与空半径不误伤', () => {
  assertTrue(!inEnclaveCircle(0, 0, null), 'null 不得误伤');
  assertTrue(!inEnclaveCircle(0, 0, OCEAN_MASK_NO_ENCLAVE), '空哨兵不得误伤');
  assertTrue(!inEnclaveCircle(0, 0, { cx: 0, cz: 0, radius: 0 }), '半径 0 不得误伤');
});

test('enclave-mask: margin 外延与 inLakeCircle 同口径', () => {
  const e = { cx: 100, cz: 100, radius: 50 };
  assertTrue(!inEnclaveCircle(153, 100, e), 'R+3 无 margin 时在外');
  assertTrue(inEnclaveCircle(153, 100, e, 3.5), 'R+3 加 margin 3.5 后在内');
});

test('enclave-mask: 半径读 ENCLAVE_RADIUS，不写字面量', () => {
  // CPU/GPU 同源：ocean.js 的 uniform 由 game.js 用 zone.radius 喂，
  // 而 zone.radius 来自 computeEnclaveZone ⇒ 必须 === ENCLAVE_RADIUS
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    assertEqual(z.radius, ENCLAVE_RADIUS, `seed ${seed} 的 zone.radius 必须 === ENCLAVE_RADIUS`);
  }
});

test('enclave-mask: 飞地是 seed 的纯函数（旧存档零漂移的前提）', () => {
  // ☠️ 这是「不 bump PROGRESS_VERSION」的守卫：若将来飞地位置变成可配置/非纯函数，
  // 本例会 FAIL，提醒必须回来做存档迁移。
  for (const seed of SEEDS) {
    const a = computeEnclaveZone(seed), b = computeEnclaveZone(seed);
    assertEqual(JSON.stringify(a), JSON.stringify(b), `seed ${seed} 两次调用必须逐位相同`);
  }
  assertEqual(PROGRESS_VERSION, 1, '版本保持 1（飞地纯函数 ⇒ 无数据需迁移，bump 会破坏旧包）');
});

test('enclave-mask: 旧进度包仍可解码，且飞地外 edits 逐格不变', async () => {
  const reg = await _regPromise;
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  // encodeProgress 的入参是 **columns 形式**（columnKey + edits[index,id,meta]），
  // 不是扁平的 {x,y,z}—— 后者会被当成空 column 静默丢弃（实测 0 vs 10）。
  const byCol = new Map();
  const expect = [];
  for (let i = 0; i < 10; i++) {
    const wx = 100 + i * 7, wz = 100 + i * 5, wy = 5;
    assertTrue(Math.hypot(wx - z.cx, wz - z.cz) > ENCLAVE_RADIUS + 32,
      `夹具前提：edit(${wx},${wz}) 必须在飞地外`);
    const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
    const key = `${cx},${cz}`;
    const index = blockIndex(wx - cx * 16, wy, wz - cz * 16);
    if (!byCol.has(key)) byCol.set(key, []);
    byCol.get(key).push({ index, id: reg.idOf('stone'), meta: 0 });
    expect.push(`${wx},${wy},${wz}`);
  }
  const columns = [...byCol].map(([columnKey, edits]) => ({ columnKey, edits }));
  const json = encodeProgress({ seed, spawn: [100, 100], columns, entities: [] }, reg);
  const data = JSON.parse(json);
  assertEqual(data.version, 1, '编码版本必须是 1');
  const back = decodeProgress(json, reg);
  assertTrue(back.ok, `解码必须成功（实测 ${JSON.stringify(back).slice(0, 120)}）`);
  assertEqual(back.seed, seed, 'seed 必须保真');
  // 逐格比对：解码回的 (x,y,z) 集合必须与原始完全一致
  const got = [];
  for (const c of back.edits) {
    const [cx, cz] = c.columnKey.split(',').map(Number);
    for (const e of c.edits) {
      const { lx, y, lz } = decodeBlockIndex(e.index);
      got.push(`${cx * 16 + lx},${y},${cz * 16 + lz}`);
    }
  }
  assertEqual(got.length, expect.length, `edits 格数必须保真`);
  for (const k of expect) assertTrue(got.includes(k), `坐标 ${k} 必须在解码结果里（不漂移）`);
});

test('enclave-mask: version 1 的旧包不被拒（无飞地字段也合法）', async () => {
  const reg = await _regPromise;
  const legacy = JSON.stringify({
    format: PROGRESS_FORMAT, version: 1, seed: 7, spawn: [1, 1],
    columns: [], entities: [],
  });
  const r = decodeProgress(legacy, reg);
  assertTrue(r.ok, `version 1 的旧包必须仍可解码（实测 ${JSON.stringify(r).slice(0, 120)}）`);
  assertEqual(r.seed, 7, '旧包 seed 保真');
});
test('enclave-mask: 水面遮罩与不规则岸线同源（CPU 侧）', async () => {
  const { inEnclaveCircle } = await import('../render/ocean-mask.js');
  const { enclaveRadiusAt, ENCLAVE_SHORE_NOISE_AMP } = await import('../gen/structures/enclave-config.js');
  const z = computeEnclaveZone(12345);
  // ☠️ 岸线不规则后，遮罩若还用正圆 R 会与陆地错开（红线 1）。
  // 沿 24 方位在局部半径内/外 6 格取样（margin=0），判据必须跟局部半径。
  for (let i = 0; i < 24; i++) {
    const th = i / 24 * 2 * Math.PI;
    const rL = enclaveRadiusAt(z, th);
    for (const [dr, want] of [[-6, true], [6, false]]) {
      const x = z.cx + Math.cos(th) * (rL + dr);
      const zz = z.cz + Math.sin(th) * (rL + dr);
      assertEqual(inEnclaveCircle(x, zz, z, 0), want,
        `方位 ${i} 局部半径 ${rL.toFixed(1)} ${dr > 0 ? '外' : '内'} 6 格遮罩应为 ${want}`);
    }
  }
  // 包络外必假（便宜粗门）
  assertTrue(!inEnclaveCircle(z.cx + 300 + ENCLAVE_SHORE_NOISE_AMP + 10, z.cz, z, 0),
    '包络外必须不遮罩');
});

/**
 * 读单个源码文件：Node 走 `fs`，浏览器走 `fetch`。
 * ⚠️ **不得写成无条件的 `await import('node:fs')`** —— `node:` 协议在浏览器里必然
 * `Failed to fetch dynamically imported module`，会让本例在 `unit-fast.spec`（日常门）长期红。
 * @param {string} rel 相对本文件的路径
 * @returns {Promise<string>}
 */
async function readSourceFile(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window === 'undefined') return (await import('node:fs')).readFileSync(url, 'utf8');
  return (await fetch(url)).text();
}

test('enclave-mask: GPU uniform 必须带岸线谐波系数（否则 GPU 与 CPU 判据不同源）', async () => {
  const src = await readSourceFile('../render/ocean.js');
  // 源码级判据：GPU 侧必须有第二组 uniform 承载 6 个谐波系数，且用 atan2 求方位
  assertTrue(/uEnclaveShore/.test(src), 'ocean.js 必须有 uEnclaveShore（岸线谐波）');
  assertTrue(/atan2/.test(src), 'GPU 侧必须用 atan2 求方位（与 CPU 的 enclaveRadiusAt 同构）');
  const g = await readGameSource();
  assertTrue(/shore/.test(g.match(/setEnclaveCircle[\s\S]{0,220}/)?.[0] || ''),
    'game.js 必须把 zone.shore 喂给 setEnclaveCircle');
});
