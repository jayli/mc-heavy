// src/tests/test-enclave-minimap.js — 小地图山地飞地色块（山地飞地 Task 9）
//
// 判据走唯一权威（isEnclaveZone / computeEnclaveZone / ENCLAVE_RADIUS），
// 不在小地图里另写半径或圆心（红线 1）。
import fs from 'node:fs';
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { minimapRegionContext, kindAt, AREA_KINDS, AREA_COLORS } from '../ui/minimap-regions.js';
import { computeEnclaveZone } from '../gen/structures/enclave-zone.js';
import { ENCLAVE_RADIUS, enclaveRadiusAt } from '../gen/structures/enclave-config.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];

test('enclave-minimap: ENCLAVE 是注册档位且有专属色', () => {
  assertTrue(AREA_KINDS.includes('ENCLAVE'), 'AREA_KINDS 必须含 ENCLAVE');
  assertTrue(Array.isArray(AREA_COLORS.ENCLAVE), 'ENCLAVE 必须有颜色');
  assertEqual(AREA_COLORS.ENCLAVE.length, 3, '颜色必须是 RGB 三元');
  // 不与既有档位撞色（撞色会让玩家分不清）
  for (const k of AREA_KINDS) {
    if (k === 'ENCLAVE') continue;
    const c = AREA_COLORS[k];
    if (!c) continue;
    const d = Math.hypot(c[0] - AREA_COLORS.ENCLAVE[0], c[1] - AREA_COLORS.ENCLAVE[1], c[2] - AREA_COLORS.ENCLAVE[2]);
    assertTrue(d >= 55,
      `ENCLAVE 与 ${k} 的 RGB 距离 ${d.toFixed(1)} 必须 >= 55（既有配色口径：小尺寸地图上要分得出）`);
  }
});

test('enclave-minimap: 飞地圆内返回 ENCLAVE', () => {
  for (const seed of SEEDS) {
    const z = computeEnclaveZone(seed);
    const ctx = minimapRegionContext(seed, z.cx, z.cz, null);
    assertEqual(kindAt(z.cx, z.cz, seed, ctx), 'ENCLAVE',
      `seed ${seed} 圆心必须画成 ENCLAVE`);
    // 岸线内侧（局部半径−5）—— ☠️ 岸线不规则后不能用正圆 R−5
    //（实测 seed 20240101 的 +x 方位是内凹段，R−5 已在飞地外）
    const rLocal = enclaveRadiusAt(z, 0);
    assertEqual(kindAt(Math.round(z.cx + rLocal - 5), z.cz, seed, ctx), 'ENCLAVE',
      `seed ${seed} 局部岸线内 5 格仍应是 ENCLAVE`);
  }
});

test('enclave-minimap: 飞地圆外不受影响', () => {
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  // 远处（City 周边）的 kind 必须与「无飞地」一致
  const ctx = minimapRegionContext(seed, 100, 100, null);
  for (const [wx, wz] of [[100, 100], [200, 150], [-150, 220], [400, -300]]) {
    assertTrue(Math.hypot(wx - z.cx, wz - z.cz) > ENCLAVE_RADIUS + 32, '夹具前提：远离飞地');
    const k = kindAt(wx, wz, seed, ctx);
    assertTrue(k !== 'ENCLAVE', `远离飞地的 (${wx},${wz}) 不得画成 ENCLAVE（实测 ${k}）`);
  }
});

test('enclave-minimap: 圆心判据与 computeEnclaveZone 同源（不另写半径）', () => {
  // 若小地图自己写了一份半径/圆心，边界处会与生成侧漂移
  const seed = 12345;
  const z = computeEnclaveZone(seed);
  const ctx = minimapRegionContext(seed, z.cx, z.cz, null);
  // 沿 +x 扫过边界，找 kind 翻转点，必须紧贴**局部岸线半径**（±2 格）
  // ☠️ 不是 ENCLAVE_RADIUS —— 岸线按方位噪声扰动（用户 2026-12-01 要求去正圆）。
  // 本例仍钉住「小地图不得另写一份几何」：它必须与 enclaveRadiusAt 逐格一致。
  const rLocal = enclaveRadiusAt(z, 0);
  let flip = null;
  for (let d = Math.floor(rLocal) - 6; d <= Math.ceil(rLocal) + 6; d++) {
    const k = kindAt(z.cx + d, z.cz, seed, ctx);
    if (k !== 'ENCLAVE') { flip = d; break; }
  }
  assertTrue(flip !== null, '必须找到 ENCLAVE 的边界翻转点');
  assertTrue(Math.abs(flip - rLocal) <= 2,
    `翻转点 ${flip} 必须紧贴局部岸线半径 ${rLocal.toFixed(2)}，否则小地图另写了一份几何`);
});
test('enclave-minimap: HUD 的 biomeAt 在飞地内报 ENCLAVE（源码级判据）', () => {
  // ☠️ 实测截图抓到的真缺陷：飞地圆心 HUD 显示 "biome DESERT"，而那里根本没有沙漠。
  // biomeAt 需要完整 Game 装配（Node 里造不出），故本例用**源码级判据**：
  // 断言 biomeAt 的实现里真的接了 inEnclaveRadius 且返回 'ENCLAVE'。
  // ⚠️ 这不是恒真判据 —— 去掉那两行接线，本例会真 FAIL（已负向验证）。
  const src = fs.readFileSync(new URL('../core/game.js', import.meta.url), 'utf8');
  const m = src.match(/biomeAt\(x, z\) \{[\s\S]*?\n  \}/);
  assertTrue(m !== null, '必须能找到 biomeAt 实现');
  const body = m[0];
  assertTrue(body.includes('inEnclaveRadius'), 'biomeAt 必须调 inEnclaveRadius（唯一权威）');
  assertTrue(body.includes("'ENCLAVE'"), "biomeAt 必须在飞地内返回 'ENCLAVE'");
  // 顺序：飞地判定必须在 nativeBiomeOf 之前（否则先返回既有 biome）
  assertTrue(body.indexOf('inEnclaveRadius') < body.indexOf('nativeBiomeOf'),
    '飞地判定必须先于 nativeBiomeOf');
});
