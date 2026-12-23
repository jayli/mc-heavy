// tools/game-surface-fingerprint.mjs — Game.prototype 逐方法体指纹（拆分搬移的唯一主判据）
//
// 为什么不用名字集合快照：同名换体后 Object.getOwnPropertyNames 集合完全不变（实测），
// 名字快照对「搬错体 / 搬串位」零判别力。体指纹才能钉住「逐字搬移」。
//
// 用法：
//   node tools/game-surface-fingerprint.mjs > /tmp/surface-before.json   # 拆分前
//   node tools/game-surface-fingerprint.mjs > /tmp/surface-after.json    # 拆分后
//   node tools/game-surface-fingerprint.mjs --diff=/tmp/surface-before.json,/tmp/surface-after.json \
//     [--allow-new=_initXxx,…] [--allow-changed=start]
//
// 口径（三条都必须遵守，否则指纹必然全变或漏判）：
//   ① 用 Function.prototype.toString() 取体源码 —— 它含**体内注释**、不含方法外 JSDoc。
//   ② 规范化 = 逐行 trim + 丢空行 + '\n' 连接。类体缩进 4 空格 vs 混入对象属性缩进 2 空格，
//      不 trim 则 173 个指纹全部不等（假红）。trim 后「只改缩进」的搬移逐位相等。
//   ③ accessor 必须取 descriptor.get / descriptor.set 的 toString —— d.value 是 undefined，
//      直接哈希会把 10 个 getter 全判成同一个空指纹（漏判）。
//
// 输出形状：{ names: [...], methods: { name: {kind, hash, async, length} }, count }
//   kind ∈ 'method' | 'get' | 'set'；async/length 一并钉住（签名变了也要红）。

import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
register('./three-resolver.mjs', pathToFileURL(path.join(ROOT, 'tools') + path.sep));
const { installShim } = await import('./unit-node-shim.mjs');
installShim();

const { Game } = await import(pathToFileURL(path.join(ROOT, 'src/core/game.js')).href);

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const normalize = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

const proto = Game.prototype;
const names = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort();
const methods = {};
for (const name of names) {
  const d = Object.getOwnPropertyDescriptor(proto, name);
  const fn = d.get ?? d.set ?? d.value;
  if (typeof fn !== 'function') {
    throw new Error(`[指纹] ${name} 不是函数/accessor（descriptor.value=${typeof d.value}）—— 口径失效`);
  }
  const kind = d.get ? 'get' : d.set ? 'set' : 'method';
  methods[name] = {
    kind,
    hash: sha(normalize(fn.toString())),
    async: !!fn.constructor && fn.constructor.name === 'AsyncFunction',
    length: fn.length,
    enumerable: d.enumerable,
  };
}

const argv = process.argv.slice(2);
const diffArg = argv.find((a) => a.startsWith('--diff='));
if (diffArg) {
  const [beforePath, afterPath] = diffArg.slice('--diff='.length).split(',');
  const before = JSON.parse(fs.readFileSync(beforePath, 'utf8'));
  const after = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
  const allowedNew = new Set(argv.filter((a) => a.startsWith('--allow-new=')).flatMap((a) => a.slice('--allow-new='.length).split(',')));
  // --allow-changed：只豁免 hash（体变了），kind/async/length/enumerable 仍钉死。
  // 唯一合法用途 = start()（拆段必然改体）。豁免项会逐条打印，便于人工核对。
  const allowedChanged = new Set(argv.filter((a) => a.startsWith('--allow-changed=')).flatMap((a) => a.slice('--allow-changed='.length).split(',')));
  const problems = [];
  const waived = [];
  const missing = before.names.filter((n) => !after.names.includes(n));
  const extra = after.names.filter((n) => !before.names.includes(n) && !allowedNew.has(n));
  // ☠️ 申报的新增必须**全部真的出现**：--allow-new 只豁免 extra，而 missing 只查 before.names，
  // 新增方法不在拆分前基线里 ⇒ 漏混入一个 _initXxx 时两边都查不到（实测静默放过，
  // 只把「新增 8 个」变成「新增 7 个」）。这条补上那个盲区。
  const declaredButAbsent = [...allowedNew].filter((n) => !after.names.includes(n));
  if (missing.length) problems.push(`[漏搬/漏混入] ${missing.length} 个存量方法消失：${missing.join(', ')}`);
  if (declaredButAbsent.length) problems.push(`[申报的新增未出现] ${declaredButAbsent.length} 个：${declaredButAbsent.join(', ')}（漏混入或漏搬）`);
  if (extra.length) problems.push(`[未申报的新增] ${extra.length} 个：${extra.join(', ')}（_initXxx 须用 --allow-new= 申报）`);
  for (const n of before.names) {
    if (!after.methods[n]) continue;
    const b = before.methods[n], a = after.methods[n];
    for (const k of ['kind', 'hash', 'async', 'length', 'enumerable']) {
      if (b[k] === a[k]) continue;
      if (k === 'hash' && allowedChanged.has(n)) { waived.push(`${n}.hash: ${b[k]} → ${a[k]}`); continue; }
      problems.push(`[体/签名变化] ${n}.${k}: ${b[k]} → ${a[k]}`);
    }
  }
  if (problems.length) {
    console.error(`[指纹] ✗ ${problems.length} 处不符：`);
    for (const p of problems) console.error('  ' + p);
    process.exit(1);
  }
  console.log(`[指纹] ✓ ${before.names.length - waived.length} 个存量方法体指纹/签名/描述符逐位一致`
    + (allowedNew.size ? `；新增 ${[...allowedNew].filter((n) => after.names.includes(n)).length} 个已申报` : '')
    + (waived.length ? `；豁免体变化 ${waived.length} 个（须人工核对）：` : ''));
  for (const w of waived) console.log('  [已豁免] ' + w);
  process.exit(0);
}

console.log(JSON.stringify({ names, methods, count: names.length }, null, 1));
