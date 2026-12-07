import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { PerfMonitor } from '../core/perf.js';
import { PerfHUD } from '../core/perf-hud.js';
import { setDebugFlags } from '../core/debug-config.js';

test('PerfMonitor: 100 帧 16.67ms 间隔 → fps ≈ 60', () => {
  const m = new PerfMonitor();
  let t = 0;
  for (let i = 0; i < 100; i++) { t += 16.67; m.tick(t); }
  const s = m.snapshot();
  assertTrue(Math.abs(s.fps - 60) < 2, `fps=${s.fps}`);
});

test('PerfMonitor: 帧时分位数正确', () => {
  const m = new PerfMonitor();
  let t = 0;
  // 90 帧 10ms + 10 帧 30ms
  for (let i = 0; i < 90; i++) { t += 10; m.tick(t); }
  for (let i = 0; i < 10; i++) { t += 30; m.tick(t); }
  const s = m.snapshot();
  assertTrue(s.frameMs.p50 <= 11, `p50=${s.frameMs.p50}`);
  assertTrue(s.frameMs.p95 >= 25, `p95=${s.frameMs.p95}`);
});

test('PerfMonitor: mark 聚合 count/avg', () => {
  const m = new PerfMonitor();
  m.mark('mesh-upload', 2);
  m.mark('mesh-upload', 4);
  const s = m.snapshot();
  assertEqual(s.marks['mesh-upload'].count, 2);
  assertEqual(s.marks['mesh-upload'].avgMs, 3);
});

test('PerfMonitor: 窗口滚动，内存有界', () => {
  const m = new PerfMonitor();
  let t = 0;
  for (let i = 0; i < 5000; i++) { t += 16; m.tick(t); }
  // 内部采样窗口不应无限增长
  assertTrue(m._frameSamples.count <= m.windowSize, 'sample window bounded');
});

function makeFakeStats() {
  return {
    blocks: 100, candidateFaces: 600, faces: 100, culledFaces: 500,
    cullRatio: 500 / 600, vertices: 400,
    channels: { opaque: { slots: 1, vertices: 400, triangles: 200 } },
    sections: 1, sectionCount: 1, columns: 1, drawCalls: 3, triangles: 200,
  };
}

test('PerfHUD: statsLog 开 → 2s 节奏 console.log 世界数据', () => {
  setDebugFlags({ worldStats: true, statsLog: true });
  const container = document.createElement('div');
  const hud = new PerfHUD(new PerfMonitor(), container, () => makeFakeStats());
  const logs = [];
  const origLog = console.log;
  console.log = (...args) => logs.push(args);
  try {
    hud.update(250);  // 首次世界刷新（_lastWorldUpdate=-2000）→ log 1 次
    hud.update(500);  // 距上次世界刷新仅 250ms → 不 log
    hud.update(2300); // 距上次世界刷新 2050ms → log 第 2 次
  } finally {
    console.log = origLog;
  }
  assertEqual(logs.length, 2, 'log on 2s cadence');
  assertTrue(String(logs[0][0]).includes('blocks=100'), 'log line has exact numbers');
});

/**
 * 折叠/展开（用户要求：右上角 `[-]` 收起、`[+]` 展开，收起后只留 fps 那一行）。
 *
 * 钉的不变式：① 首行 fps 与按钮在折叠后仍在（它不能被一起收掉 —— 收起的意义是留视野，
 * 不是隐藏 fps）；② 折叠区的行确实让出去了（max-height 归 0，而不是仅视觉透明）；
 * ③ **启动态恒为收起**（用户 2026-11-21 裁定，推翻 v1.79 的「启动态恒展开」）且
 * 按钮文案/`aria-expanded` 与状态一致（读屏与自测都靠它）。
 * 不断言动画时长/缓动 —— 那是观感，肉眼可判。
 */
test('PerfHUD: 折叠只留首行、展开恢复全部行，启动态恒收起', () => {
  setDebugFlags({ worldStats: true, statsLog: false });
  const container = document.createElement('div');
  const hud = new PerfHUD(new PerfMonitor(), container, () => makeFakeStats());
  hud.update(250); // 首帧刷一次，body 才有多行内容

  assertEqual(hud._collapsed, true, '启动态必须收起（用户 2026-11-21 裁定；收起状态仍不持久化）');
  assertEqual(hud.btn.textContent, '[+]', '启动态按钮显示 [+]');
  assertEqual(hud.btn.getAttribute('aria-expanded'), 'false');
  assertTrue(hud.bodyEl.textContent.includes('frame p50'), '帧时分位行仍要在折叠区内（只是被收起来）');
  // 启动态必须**真的**让出高度：构造期不播动画（animate=false）⇒ 直接落 0px
  assertEqual(hud.bodyEl.style.maxHeight, '0px', '启动收起时折叠区必须真正让出高度（不是仅透明）');
  assertTrue(hud.fpsEl.textContent.startsWith('fps '), `启动态首行就显示 fps=${hud.fpsEl.textContent}`);

  // 展开 → 全部行回来
  hud.setCollapsed(false);
  assertEqual(hud.btn.textContent, '[-]', '展开态按钮显示 [-]');
  assertEqual(hud.btn.getAttribute('aria-expanded'), 'true');
  assertTrue(hud.bodyEl.style.maxHeight.endsWith('px'), '展开从实测像素起步（不能从 none 起过渡）');

  hud.setCollapsed(true);
  assertEqual(hud._collapsed, true);
  assertEqual(hud.btn.textContent, '[+]', '收起态按钮显示 [+]');
  assertEqual(hud.btn.getAttribute('aria-expanded'), 'false');
  assertEqual(hud.bodyEl.style.maxHeight, '0px', '折叠区必须真正让出高度（不是仅透明）');
  // 首行内容与折叠区分属两个节点 —— 收起后 fps 仍在
  assertTrue(hud.fpsEl.textContent.startsWith('fps '), `收起后首行仍显示 fps=${hud.fpsEl.textContent}`);
  assertTrue(!hud.headEl.textContent.includes('frame p50'), '首行不得混入折叠区内容');

  hud.setCollapsed(false);
  assertEqual(hud.btn.textContent, '[-]', '再次展开按钮回到 [-]');
  assertTrue(hud.bodyEl.style.maxHeight.endsWith('px'), '展开从实测像素起步（不能从 none 起过渡）');
  // ⚠️ 折叠区必须挂 `transitionend` 收尾（实测漏过）：只写像素不收尾时它会永久停在像素值
  // → 将来行数变多就被裁掉，而且那个缺陷**在 jsdom 式单测里看不见**（没有真实过渡事件），
  // 只能靠真实浏览器。这里直接派发 transitionend 事件，把「挂了收尾」变成一条可断言的契约。
  hud.bodyEl.dispatchEvent(new Event('transitionend', { bubbles: false })); // propertyName 不是 max-height → 不该被误触发
  assertTrue(hud.bodyEl.style.maxHeight.endsWith('px'), '非 max-height 的 transitionend 不得改状态');
  // 真实过渡结束时 DOM 事件带 propertyName；这里模拟一次
  const ev = new Event('transitionend', { bubbles: false });
  ev.propertyName = 'max-height';
  hud.bodyEl.dispatchEvent(ev);
  assertEqual(hud.bodyEl.style.maxHeight, 'none', '展开收尾：bodyEl 置回 none（漏过就是缺陷）');

  setDebugFlags({ statsLog: true }); // 还原默认（开发调试期全开）
});

/**
 * 面板固定宽度 + 定宽右对齐（用户 v1.80 的「宽度固定」要求）。
 *
 * 钉三件事：① 面板宽度是显式固定值（不靠内容自然宽度）—— 用户报告「宽度随内容长短一直变」；
 * ② 统计区上方那条分隔线存在且与模块里的 `SEP` 口径一致；
 * ③ `n=` 字段右对齐到 3 位 —— 这是行宽**结构上**不再随计数位数跳变的前提（否则
 * 计数从 9 涨到 10 就换一档）。
 * 不在这里断言具体像素宽 —— 那是观感值，定宽常量的注释里有实测依据。
 *
 * 2026-12-07 用户裁定删除面板里的玩法文案（原操作说明区），故本用例不再钉任何文案。
 */
test('PerfHUD: 面板宽度固定 + 分隔线 + n= 定宽右对齐', () => {
  setDebugFlags({ worldStats: true, statsLog: false });
  const container = document.createElement('div');
  const hud = new PerfHUD(new PerfMonitor(), container, () => makeFakeStats());
  hud.update(250);

  assertTrue(hud.el.style.width.endsWith('px'), `面板宽度必须显式固定，实际=${hud.el.style.width}`);
  assertEqual(hud.el.style.boxSizing, 'border-box', 'border-box：宽度含 padding，否则内容区被 padding 挤窄');

  // 统计区上方那条分隔线：必须存在且是一整行横线。
  const statSep = hud.bodyEl.textContent.split('\n').find((l) => l.startsWith('─'));
  assertTrue(/^─+$/.test(statSep ?? ''), `统计区上方必须是横线，实际=${JSON.stringify(statSep)}`);

  // n= 右对齐：1 位数与 3 位数的**行宽必须相同**（只差前导空格）——
  // 不右对齐时计数从 9 涨到 10 整行宽就跳一档，那是「宽度一直变」的直接来源之一。
  const mon = hud.monitor;
  mon.mark('alpha', 1);
  hud._lastUpdate = 0;
  hud.update(1000);
  const line1 = hud.bodyEl.textContent.split('\n').find((l) => l.startsWith('alpha n='));
  assertTrue(/^alpha n=  1 avg /.test(line1), `n 一位数须补到 3 位（两个前导空格）：${line1}`);
  const width1 = line1.length;
  for (let i = 0; i < 100; i++) mon.mark('alpha', 1); // 计数到 101 → 三位数
  hud._lastUpdate = 0;
  hud.update(2000);
  const line3 = hud.bodyEl.textContent.split('\n').find((l) => l.startsWith('alpha n='));
  assertTrue(/^alpha n=101 avg /.test(line3), `n 三位数：${line3}`);
  assertEqual(line3.length, width1, '1 位数与 3 位数的行宽必须相等（定宽右对齐）');

  setDebugFlags({ statsLog: true });
});

test('PerfHUD: statsLog 关 → 不输出控制台日志（HUD 仍渲染）', () => {
  setDebugFlags({ worldStats: true, statsLog: false });
  const container = document.createElement('div');
  const hud = new PerfHUD(new PerfMonitor(), container, () => makeFakeStats());
  const logs = [];
  const origLog = console.log;
  console.log = (...args) => logs.push(args);
  try {
    hud.update(250);
  } finally {
    console.log = origLog;
    setDebugFlags({ statsLog: true }); // 还原默认（开发调试期全开）
  }
  assertEqual(logs.length, 0, 'no console log when statsLog off');
  assertTrue(container.textContent.includes('剔除'), 'HUD world section still rendered');
});
