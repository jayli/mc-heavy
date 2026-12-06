// src/tests/test-firework-system.js — 烟花系统：开关切换 / 发射节拍 / 升空与碰撞（Tier 1）
//
// 判据选型（每条都针对「数值全绿而玩法是错的」）：
//   ① 切换必须真的写世界（meta 变）且不污染朝向；
//   ② 节拍：2.5s 内不重复发，到点必须发（单看「不发」会让永不发射全绿）；
//   ③ 上方实心 → 不发射但**保留登记**（挖掉后自动恢复，不是永久停摆）；
//   ④ 火箭到既定高度必须爆；中途撞实心必须在碰撞点爆（两者是不同的失败形态）；
//   ⑤ 方块被消除 → 注销（否则继续对空气发射）；
//   ⑥ column ready 扫 edits 能恢复登记（重启后仍开启）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { WorldEditor } from '../core/world-editor.js';
import { FireworkSystem } from '../core/firework-system.js';
import {
  FIREWORK, FIREWORK_ON_MASK, isFireworkOn, FIREWORK_BLOCK_NAME,
} from '../voxel/firework-state.js';

function makeFixture({ rand = () => 0 } = {}) {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  const editor = new WorldEditor({ world, scheduler: { remeshSections() {}, enqueueLight() {} } });
  const launches = [];
  const trails = [];
  const bursts = [];
  const system = new FireworkSystem({
    world, registry, editor,
    onTrail: (x, y, z, life) => trails.push([x, y, z, life]),
    onBurst: (x, y, z, type) => bursts.push([x, y, z, type]),
    rand,
  });
  const fw = registry.idOf(FIREWORK_BLOCK_NAME);
  return { world, registry, editor, system, column, launches, trails, bursts, fw };
}

/** 放一个默认（关闭态）烟花方块。 */
function place(f, x, y, z) {
  f.world.setBlock(x, y, z, f.fw, 0);
}

test('默认放置 = 关闭态：登记前不发射', () => {
  const f = makeFixture();
  place(f, 5, 4, 5);
  f.system.update(0, 0.016);
  f.system.update(10000, 0.016);
  assertEqual(f.system.launchCount, 0, '未开启的方块不得发射');
  assertEqual(f.bursts.length, 0);
});

test('toggle：开启写 meta 位且不污染朝向；再切回关闭', () => {
  const f = makeFixture();
  place(f, 5, 4, 5);
  assertEqual(f.system.toggle(5, 4, 5), true, '第一次切换 → 开启');
  assertTrue(isFireworkOn(f.world.getBlockMeta(5, 4, 5)), 'meta 必须真的被写');
  assertEqual(f.world.getBlockMeta(5, 4, 5) & 3, 0, '朝向位不得被污染');
  assertEqual(f.system.registeredCount, 1, '开启必须登记');
  assertEqual(f.system.toggle(5, 4, 5), false, '第二次切换 → 关闭');
  assertEqual(isFireworkOn(f.world.getBlockMeta(5, 4, 5)), false);
  assertEqual(f.system.registeredCount, 0, '关闭必须注销');
});

test('toggle：非烟花方块返回 null 且零写入', () => {
  const f = makeFixture();
  f.world.setBlock(5, 4, 5, f.registry.idOf('stone'));
  const before = f.world.getBlockMeta(5, 4, 5);
  assertEqual(f.system.toggle(5, 4, 5), null, '非烟花方块 → null');
  assertEqual(f.world.getBlockMeta(5, 4, 5), before, '不得写世界');
  assertEqual(f.system.registeredCount, 0);
});

test('turnOn（TNT 命中路径）：开启并登记；已开启则零写入', () => {
  const f = makeFixture();
  place(f, 5, 4, 5);
  assertEqual(f.system.turnOn(5, 4, 5), true, '首次开启有写入');
  assertTrue(isFireworkOn(f.world.getBlockMeta(5, 4, 5)));
  const metaAfter = f.world.getBlockMeta(5, 4, 5);
  assertEqual(f.system.turnOn(5, 4, 5), false, '已开启 → 零写入');
  assertEqual(f.world.getBlockMeta(5, 4, 5), metaAfter, 'meta 不得变');
  assertEqual(f.system.registeredCount, 1);
});

test('turnOn：非烟花方块不写世界', () => {
  const f = makeFixture();
  f.world.setBlock(5, 4, 5, f.registry.idOf('stone'));
  assertEqual(f.system.turnOn(5, 4, 5), false);
  assertEqual(f.system.registeredCount, 0);
});

test('发射节拍：到期发射，2.5s 内不重复', () => {
  const f = makeFixture({ rand: () => 0 });   // 高度恒取下界，可预测
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(1000, 0.016);
  assertEqual(f.system.launchCount, 1, '首次 update 即发射（上次发射时刻是 -Infinity）');
  const firstAt = 1000;
  // 2.5s 之内：不得再发
  f.system.update(firstAt + 2400, 0.016);
  assertEqual(f.system.launchCount, 1, '2.5s 内不得重复发射');
  // 满 2.5s：必须发
  f.system.update(firstAt + FIREWORK.intervalSec * 1000, 0.016);
  assertEqual(f.system.launchCount, 2, '满间隔必须再发射');
});

test('火箭升空到既定高度 → 爆炸（高度落在区间内）', () => {
  const f = makeFixture({ rand: () => 0 });   // 高度 = burstHeightMin
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  assertEqual(f.system.rocketCount, 1, '起飞后应有一发在飞');
  assertEqual(f.bursts.length, 0, '还没到高度不得爆');
  // 升到目标高度所需时间 = burstHeightMin / ascentSpeed
  const needMs = FIREWORK.burstHeightMin / FIREWORK.ascentSpeed * 1000;
  f.system.update(needMs + 1, 0.016);
  assertEqual(f.bursts.length, 1, '到既定高度必须爆炸');
  assertEqual(f.system.rocketCount, 0, '爆炸后火箭移除');
  const [bx, by, bz] = f.bursts[0];
  assertEqual(bx, 5.5, 'x = 方块中心');
  assertEqual(bz, 5.5, 'z = 方块中心');
  assertEqual(by, 4 + FIREWORK.burstHeightMin, '爆炸高度 = 方块 y + 既定高度');
});

test('火箭中途撞实心方块 → 在碰撞位置爆炸（不是飞到既定高度）', () => {
  const f = makeFixture({ rand: () => 0 });   // 既定高度 = y+18
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  // 在 y=10 放实心方块（低于既定高度 22）
  f.world.setBlock(5, 10, 5, f.registry.idOf('stone'));
  f.system.update(0, 0.016);
  assertEqual(f.system.rocketCount, 1, '上方 y+1 是空气 → 正常起飞');
  const needMs = 18 / FIREWORK.ascentSpeed * 1000;   // 飞到既定高度的时间
  f.system.update(needMs + 1, 0.016);
  assertEqual(f.bursts.length, 1, '必须爆炸');
  assertEqual(f.bursts[0][1], 10 - 0.5, '必须在碰撞方块那一格的下表面爆（不是既定高度）');
});

test('上方紧邻实心方块 → 不发射，但保留登记（挖掉后自动恢复）', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  f.world.setBlock(5, 5, 5, f.registry.idOf('stone'));   // 紧邻上方
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  assertEqual(f.system.launchCount, 0, '上方实心 → 不得发射');
  assertEqual(f.system.registeredCount, 1, '登记必须保留（否则挖掉上方后永久停摆）');
  // 玩家挖掉上方方块
  f.world.setBlock(5, 5, 5, 0);
  f.system.update(FIREWORK.intervalSec * 1000, 0.016);
  assertEqual(f.system.launchCount, 1, '上方腾空后必须恢复发射');
});

test('方块被消除 → 注销，不再对空气发射', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  assertEqual(f.system.launchCount, 1);
  f.world.setBlock(5, 4, 5, 0);   // 挖掉
  f.system.update(FIREWORK.intervalSec * 1000, 0.016);
  assertEqual(f.system.launchCount, 1, '方块没了不得再发射');
  assertEqual(f.system.registeredCount, 0, '必须注销');
});

test('方块被换成别的方块 → 注销', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.world.setBlock(5, 4, 5, f.registry.idOf('stone'));
  f.system.update(FIREWORK.intervalSec * 1000, 0.016);
  assertEqual(f.system.launchCount, 0, '换成石头不得发射');
  assertEqual(f.system.registeredCount, 0);
});

test('被 Ctrl 关闭后 → 停止发射', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  assertEqual(f.system.launchCount, 1);
  f.system.toggle(5, 4, 5);   // 关
  f.system.update(FIREWORK.intervalSec * 1000, 0.016);
  assertEqual(f.system.launchCount, 1, '关闭后不得再发射');
});

test('已在飞的火箭不受方块被消除影响（飞完这一发）', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  assertEqual(f.system.rocketCount, 1);
  f.world.setBlock(5, 4, 5, 0);   // 发射后立刻挖掉方块
  const needMs = FIREWORK.burstHeightMin / FIREWORK.ascentSpeed * 1000;
  f.system.update(needMs + 1, 0.016);
  assertEqual(f.bursts.length, 1, '已在飞的火箭必须飞完并爆炸');
});

test('scanColumnEdits：重启后从 edits 恢复开启态登记', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  f.system.toggle(5, 4, 5);
  // 模拟重启：新建一个 system，世界数据（含 edits）不变
  const sys2 = new FireworkSystem({
    world: f.world, registry: f.registry, editor: f.editor,
    onTrail: () => {}, onBurst: () => {}, rand: () => 0,
  });
  assertEqual(sys2.registeredCount, 0, '新系统初始无登记');
  const n = sys2.scanColumnEdits(f.column);
  assertEqual(n, 1, '必须扫到那一格');
  assertEqual(sys2.registeredCount, 1);
});

test('scanColumnEdits：关闭态的烟花方块不登记', () => {
  const f = makeFixture();
  place(f, 5, 4, 5);   // 默认关闭
  assertEqual(f.system.scanColumnEdits(f.column), 0, '关闭态不得登记');
});

test('scanColumnEdits：坐标反解正确（多格 + 跨 lx/lz/y）', () => {
  const f = makeFixture({ rand: () => 0 });
  const cells = [[0, 4, 0], [15, 4, 15], [7, 10, 3], [1, 20, 14]];
  for (const [x, y, z] of cells) {
    f.world.setBlock(x, y, z, f.fw, FIREWORK_ON_MASK);   // 开启态
  }
  const n = f.system.scanColumnEdits(f.column);
  assertEqual(n, cells.length, '四格都要扫到');
  // 逐格验证发射发生在**正确的格**上（坐标反解错会让烟花开在别的格）。
  // ⚠️ 尾迹是**火箭飞起来后**才逐格撒的 ⇒ 必须推进时间，不能只调一次 update(0)。
  f.system.update(0, 0.016);
  assertEqual(f.system.launchCount, cells.length);
  f.system.update(100, 0.016);   // 推进 100ms ⇒ 每发已飞 1.4 格 ⇒ 尾迹已撒出
  // 每格尾迹的最低点 = 起飞格（= 方块格 + 1），据此反推方块坐标
  const firstByCell = new Map();
  for (const t of f.trails) {
    const k = `${Math.floor(t[0])},${Math.floor(t[2])}`;
    if (!firstByCell.has(k) || t[1] < firstByCell.get(k)) firstByCell.set(k, t[1]);
  }
  const got = [...firstByCell.entries()].map(([k, y]) => `${k.split(",")[0]},${Math.floor(y) - 1},${k.split(",")[1]}`).sort();
  const want = cells.map((c) => c.join(',')).sort();
  assertEqual(got.join(' / '), want.join(' / '), '每发必须从各自方块的正上方起飞');
});

test('多个方块各自独立计时（互不干扰）', () => {
  const f = makeFixture({ rand: () => 0 });
  place(f, 5, 4, 5);
  place(f, 8, 4, 8);
  f.system.toggle(5, 4, 5);
  f.system.update(0, 0.016);
  assertEqual(f.system.launchCount, 1, '只有第一个开启');
  f.system.toggle(8, 4, 8);
  f.system.update(100, 0.016);
  assertEqual(f.system.launchCount, 2, '第二个开启后立即可发');
});
