// src/tests/read-game-source.js — 读「装配层全部源码」的拼接文本（供源码级接线断言用）
//
// **为什么需要它**：`core/game.js` 拆分后，方法体分散在 `core/game/*.js`。既有 5 处
// 源码级断言（biomeAt 实现 / 反射守卫对 / 水汪 setter / setEnclaveCircle+shore /
// EnemyArrows 接线与帧序）原来只读 `game.js` 一个文件，拆分后会找不到锚点而真红。
// 本 helper 把装配层全部文件按**固定顺序**拼起来，断言本身一字不改。
//
// ☠️ **顺序是载荷性的，不得改**：`game.js` 必须排第一。
//   `test-enemy-arrows.js` 的 `src.includes('matrixWorldInverse', ctor)` 是「ctor 之后
//   还要出现该字样」的位置判据。若 init 文件排在前面，帧循环注释里的
//   `camera.matrixWorldInverse`（game.js 尾部）会落在 ctor 之后 ⇒ **即使注入的
//   cameraSpaceFn 根本没用该矩阵，断言也 PASS**（实测复现的假绿）。game.js 在前时，
//   那些注释位于 ctor 之前，判据恢复判别力。
//
// ☠️ **清单必须含 init-*.js**：`setEnclaveCircle`（D2 段）与 `new EnemyArrows`（F2 段）
//   拆段后落在 init 文件里。只列 9 个领域文件会让 3 条断言 FAIL（实测）。
//
// ☠️ **两侧都能跑**：Node 走 `node:fs`、浏览器走 `fetch`。不得写成无条件
//   `await import('node:fs')` —— `node:` 协议在浏览器里必然 reject，会让
//   unit-fast / harness 长期红（`test-enclave-mask.js` 已实测踩到）。
//
// ⚠️ 本文件名不以 `test-` 开头 ⇒ 不进 `check:data` 的测试注册门，也不进分档清单。

/** 装配层文件清单 —— **顺序即拼接顺序，game.js 必须第一**。新增 game/*.js 必须同步加进来。 */
const GAME_SOURCE_FILES = Object.freeze([
  '../core/game.js',
  '../core/game/bootstrap.js',
  '../core/game/bosses.js',
  '../core/game/combat.js',
  '../core/game/teleport.js',
  '../core/game/nests-turrets.js',
  '../core/game/storm-reflect.js',
  '../core/game/frame-hud.js',
  '../core/game/nuke-fx.js',
  '../core/game/toggles.js',
  '../core/game/debug.js',
  '../core/game/init-render.js',
  '../core/game/init-world.js',
  '../core/game/init-fx.js',
  '../core/game/init-player.js',
]);

/** 读单个源码文件（Node 走 fs / 浏览器走 fetch）。缺失文件返回 ''，由下面的完整性门抓。 */
async function readOne(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window === 'undefined') {
    const fs = await import('node:fs');
    // ⚠️ 必须 existsSync 先判：readFileSync 对缺失文件**抛 ENOENT**，不是返回空串
    // （实测：不判会让 allowMissing 阶段直接崩，而不是「跳过尚未创建的文件」）。
    if (!fs.existsSync(url)) return '';
    return fs.readFileSync(url, 'utf8');
  }
  const res = await fetch(url);
  if (!res.ok) return '';
  return res.text();
}

/**
 * 读装配层全部源码并拼接。
 *
 * ⚠️ **完整性门**：拆分完成后每个清单文件都必须读到非空内容 —— 少读一个文件会让
 * 依赖它的断言静默变成「找不到锚点」或更糟的恒真。故这里对空内容硬抛错。
 * **拆分尚未落地时**（清单里的 game/*.js 还不存在）传 `{ allowMissing: true }`，
 * 此时只拼已存在的文件，供「改判据先行」阶段验证断言仍绿。
 *
 * @param {{allowMissing?: boolean}} [opts]
 * @returns {Promise<string>}
 */
export async function readGameSource({ allowMissing = false } = {}) {
  const parts = [];
  const missing = [];
  for (const rel of GAME_SOURCE_FILES) {
    const text = await readOne(rel);
    if (!text) { missing.push(rel); continue; }
    parts.push(text);
  }
  if (missing.length && !allowMissing) {
    throw new Error(`[readGameSource] ${missing.length} 个装配层文件读不到内容：${missing.join(', ')}`
      + ' —— 清单与实际文件不符（新增 game/*.js 未同步进清单，或文件被删）');
  }
  if (!parts.length) throw new Error('[readGameSource] 一个文件都没读到 —— 判据会恒真，硬失败');
  return parts.join('\n');
}

export { GAME_SOURCE_FILES };
