#!/usr/bin/env node
// tools/run-spec-tier.mjs — 按档位跑 Playwright spec（v3.15）
//
// 清单唯一权威在 `tools/test-tiers.mjs`；本脚本只做「读清单 → 拼文件列表 → 转发」。
//
// ⚠️ **空集合硬失败**：档位名拼错时若静默转发 0 个文件，playwright 会报
// "no tests found" 但退出码可能是 0 ⇒ 看起来像通过。故这里先校验档位名与文件存在性。
//
// 用法：node tools/run-spec-tier.mjs core [额外的 playwright 参数…]
//
// ⚠️ **默认排除 `@slow`**（v3.62）：`@slow` 标记的是「开发时该跑、日常回归可缓」的用例 ——
// 主要是慢网络/卡死启动（实测 138s + 60s）与**负向对照**（注入缺陷验证判据有牙齿，
// 9 条实测共 76s）。它们不删，只是不进日常档。
//   · 日常：npm run test:ui          → 含 --grep-invert @slow
//   · 全量：npm run test:ui:all      → 本脚本的 --all（不传 grep-invert）
//   · npm test 走裸 playwright，**不受本脚本影响** ⇒ 提交前门仍跑全部判据。
// ⚠️ **不得把它做成 `test.skip`**：skip 会让「判据被默默关掉」；grep 掉的用例在
// playwright 汇总里只表现为用例数变少，而 `--all` 一行就能恢复全量。
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { SPEC_TIERS } from './test-tiers.mjs';

/** 日常档的排除表达式（只有一处字面量） */
export const SLOW_TAG = '@slow';

const ROOT = path.resolve(import.meta.dirname, '..');
const argv = process.argv.slice(2);
const all = argv.includes('--all');
const [tier, ...rest] = argv.filter((a) => a !== '--all');
const names = Object.keys(SPEC_TIERS);
if (!tier || !names.includes(tier)) {
  console.error(`[test:${tier || '?'}] ✗ 未知档位名。可用：${names.join(' / ')}`);
  process.exit(1);
}
const files = SPEC_TIERS[tier].map((n) => `tests/${n}.spec.mjs`);
const missing = files.filter((f) => !fs.existsSync(path.join(ROOT, f)));
if (missing.length) {
  console.error(`[test:${tier}] ✗ 清单里的 spec 不存在：${missing.join(', ')}`);
  console.error('            （check:data 的 [测试分档] 门也会抓到，这里提前失败便于定位）');
  process.exit(1);
}
if (!files.length) {
  console.error(`[test:${tier}] ✗ 档位为空 —— 空集合不得当成全绿`);
  process.exit(1);
}
// 默认排除 @slow；显式 --all 时恢复全量
const filter = all ? [] : ['--grep-invert', SLOW_TAG];
console.log(`[test:${tier}] ${files.length} 个 spec${all ? '（含 @slow）' : '（不含 @slow）'}`);
const r = spawnSync('npx', ['playwright', 'test', ...files, ...filter, ...rest], { cwd: ROOT, stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);