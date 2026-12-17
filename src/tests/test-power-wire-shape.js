// src/tests/test-power-wire-shape.js — 开关引线方块声明 / 掩码几何（三态 8 位）/ faces-data / 支撑（Tier 1，Node 可跑）
//
// 设计稿：docs/superpowers/specs/2026-12-16-power-switch-wire-design.md §1 / §2 / §3 / §7
// 垂直爬台阶（2026-12-16）：掩码改为每水平方向 2 位（NONE/SIDE/UP），共 8 位 = meta 全字节。
//
// 判据选型：
//   · 引线四项声明缺一不可（solid:false / opaque:false / cutout / orientationModes:0）；
//   · 4 个新方块追加在 BLOCKS 末尾且顺序固定（id = 注册下标，插中间清旧存档）；
//   · 掩码几何 256 档：SIDE=水平臂、UP=水平臂+格边竖片、y 恒 1/16（竖片底端）、双面。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { POWER_WIRE_SHIFT, WIRE_STATE } from '../voxel/power-network.js';
import { CONN_QUADS, TEMPLATES } from '../mesh/mesher.js';
import { FACES_DATA } from '../voxel/faces-data.js';
import { SUPPORT_RULES } from '../voxel/block-support.js';

const defOf = (name) => BLOCKS.find((b) => b.name === name);

/** 掩码 byte：每方向三态（north=bits0-1 east=2-3 south=4-5 west=6-7） */
const maskOf = ({ north = 0, east = 0, south = 0, west = 0 }) =>
  (north << POWER_WIRE_SHIFT.north) | (east << POWER_WIRE_SHIFT.east)
  | (south << POWER_WIRE_SHIFT.south) | (west << POWER_WIRE_SHIFT.west);

test('新方块声明: 引线四项缺一不可（solid:false / opaque:false / cutout / orientationModes:0）', () => {
  for (const name of ['power_wire', 'power_wire_on']) {
    const d = defOf(name);
    assertTrue(!!d, `${name} 必须已声明`);
    assertEqual(d.solid, false, `${name} solid 必须 false（零厚度薄片）`);
    assertEqual(d.opaque, false, `${name} 必须显式 opaque:false`);
    assertEqual(d.cullMode, 'cutout', `${name} 必须 cutout 通道`);
    assertEqual(d.orientationModes, 0, `${name} orientationModes 必须 0（掩码占 bit2~5）`);
    assertEqual(d.geometry, 'power_wire', `${name} geometry 必须是 power_wire`);
    assertEqual(d.shadowCast, false, `${name} shadowCast 必须 false`);
  }
  for (const [name, geom] of [['power_switch', 'power_switch_off'], ['power_switch_on', 'power_switch_on']]) {
    const d = defOf(name);
    assertTrue(!!d, `${name} 必须已声明`);
    assertEqual(d.solid, true, `${name} 必须实心（可站）`);
    assertEqual(d.cullMode, 'opaque', `${name} 走 opaque 通道`);
    assertEqual(d.orientationModes, 0, `${name} orientationModes 必须 0`);
    // 2026-12-16 用户第二轮：把手 = 立体凸出几何（非 box 模板，见 mesher.powerSwitchQuads）
    assertEqual(d.geometry, geom, `${name} geometry 应为带立体把手的模板 ${geom}`);
    assertEqual(d.opaque, false, `${name} 非 box 几何必须显式 opaque:false`);
  }
});

test('新方块顺序: 追加在 BLOCKS 末尾且顺序固定 [power_wire, power_wire_on, power_switch, power_switch_on, power_wire_wall, power_wire_wall_on]', () => {
  assertDeepEqual(BLOCKS.slice(-6).map((b) => b.name),
    ['power_wire', 'power_wire_on', 'power_switch', 'power_switch_on', 'power_wire_wall', 'power_wire_wall_on']);
  assertEqual(BLOCKS.length, 304, '总方块数 304（302 + 贴墙引线 2；末尾追加）');
});

test('掩码几何: 256 档齐全；mask=0 只有中心片；SIDE 单臂；四邻全 SIDE 四臂齐全', () => {
  assertTrue(Array.isArray(CONN_QUADS.power_wire), 'CONN_QUADS.power_wire 必须存在');
  assertEqual(CONN_QUADS.power_wire.length, 256, '256 档掩码齐全');
  assertEqual(TEMPLATES.power_wire, CONN_QUADS.power_wire[0], 'TEMPLATES.power_wire 是 mask=0 兜底');

  const quads = (index) => CONN_QUADS.power_wire[index];
  const bboxOf = (qs) => {
    const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const q of qs) for (const [x, y, z] of q.v) {
      b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x);
      b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y);
      b.minZ = Math.min(b.minZ, z); b.maxZ = Math.max(b.maxZ, z);
    }
    return b;
  };

  // mask=0：只有中心方片（4/16..12/16），无臂
  const q0 = quads(0);
  assertEqual(q0.length, 1, 'mask=0 只有中心片 1 个 quad');
  const b0 = bboxOf(q0);
  assertEqual(b0.minX, 4 / 16); assertEqual(b0.maxX, 12 / 16);
  assertEqual(b0.minZ, 4 / 16); assertEqual(b0.maxZ, 12 / 16);
  assertEqual(b0.minY, 1 / 16); assertEqual(b0.maxY, 1 / 16);

  // SIDE 单邻各档：中心 + 该侧水平臂（共 2 quad）
  for (const [mask, check, label] of [
    [maskOf({ north: WIRE_STATE.SIDE }), (b) => b.minZ === 0 && b.maxZ === 4 / 16, '北'],
    [maskOf({ south: WIRE_STATE.SIDE }), (b) => b.minZ === 12 / 16 && b.maxZ === 1, '南'],
    [maskOf({ west: WIRE_STATE.SIDE }), (b) => b.minX === 0 && b.maxX === 4 / 16, '西'],
    [maskOf({ east: WIRE_STATE.SIDE }), (b) => b.minX === 12 / 16 && b.maxX === 1, '东'],
  ]) {
    const qs = quads(mask);
    assertEqual(qs.length, 2, `${label}SIDE 单邻 2 个 quad（中心 + 水平臂）`);
    const armQs = qs.slice(1);
    const ab = bboxOf(armQs);
    assertTrue(check(ab), `${label}臂 bbox 落在该侧（${JSON.stringify(ab)}）`);
    assertEqual(ab.minY, 1 / 16, `${label}臂 y 恒 1/16`);
    assertEqual(ab.maxY, 1 / 16, `${label}臂 y 恒 1/16`);
  }

  // UP 单邻各档：中心 + 水平臂 + 格边竖片（共 3 quad）；竖片 y∈[1/16,1]
  for (const [mask, label, edgeCheck] of [
    [maskOf({ north: WIRE_STATE.UP }), '北', (b) => b.minZ < 0.02 && b.maxZ < 0.06],
    [maskOf({ south: WIRE_STATE.UP }), '南', (b) => b.minZ > 0.94 && b.maxZ <= 1],
    [maskOf({ west: WIRE_STATE.UP }), '西', (b) => b.minX < 0.02 && b.maxX < 0.06],
    [maskOf({ east: WIRE_STATE.UP }), '东', (b) => b.minX > 0.94 && b.maxX <= 1],
  ]) {
    const qs = quads(mask);
    assertEqual(qs.length, 3, `${label}UP 单邻 3 个 quad（中心 + 水平臂 + 竖片）`);
    const vq = qs[2];
    const vb = bboxOf([vq]);
    assertEqual(vb.minY, 0, `${label}竖片底端 y=0（原版 redstone_dust_up y∈[0,16]）`);
    assertEqual(vb.maxY, 1, `${label}竖片顶端 y=1`);
    assertTrue(edgeCheck(vb), `${label}竖片贴格边（${JSON.stringify(vb)}）`);
    assertEqual(vq.ds, true, `${label}竖片必须双面`);
  }

  // 四邻全 SIDE：5 quad（中心 + 四臂），每臂在对应侧
  const m4 = maskOf({ north: 1, east: 1, south: 1, west: 1 });
  const q4 = quads(m4);
  assertEqual(q4.length, 5, '四邻全 SIDE 5 个 quad');
  const b4 = bboxOf(q4);
  assertEqual(b4.minX, 0); assertEqual(b4.maxX, 1);
  assertEqual(b4.minZ, 0); assertEqual(b4.maxZ, 1);
  assertEqual(b4.minY, 1 / 16); assertEqual(b4.maxY, 1 / 16);

  // 全部 256 档都双面（ds:true）
  for (let m = 0; m < 256; m++) {
    for (const q of quads(m)) assertEqual(q.ds, true, `mask=${m} quad 必须 ds:true 双面`);
  }
});

test('掩码几何: 每臂带 uv（线列映射到臂中轴）', () => {
  // 北臂（north=SIDE）：uv = (x, 1−z)，x 铺满整格 ⇒ u 实测 0..1
  const arm = CONN_QUADS.power_wire[maskOf({ north: WIRE_STATE.SIDE })].slice(1)[0];
  assertTrue(Array.isArray(arm.uv) && arm.uv.length === 4, '臂 quad 必须显式带 uv（4 顶点）');
  const us = arm.uv.map((p) => p[0]), vs = arm.uv.map((p) => p[1]);
  assertTrue(Math.min(...us) <= 0.26 && Math.max(...us) >= 0.74, `臂 u 覆盖中心线列（实测 ${Math.min(...us)}..${Math.max(...us)}）`);
  assertTrue(Math.min(...vs) >= 0.74 && Math.max(...vs) <= 1.001, `北臂 v 占贴图外带 0.75..1（实测 ${Math.min(...vs)}..${Math.max(...vs)}）`);
});

test('faces-data: 引线单 tile；开关 faces-data = Cobblestone（底座），把手走几何模板的 q.tile', () => {
  for (const name of ['power_wire', 'power_wire_on']) {
    assertTrue(!!FACES_DATA[name], `${name} 必须有 faces-data 条目`);
    assertTrue(typeof FACES_DATA[name] === 'string' && FACES_DATA[name].length > 0,
      `${name} 的 faces-data 应为单字符串 tile 名`);
  }
  assertEqual(FACES_DATA.power_wire, 'power_wire_off');
  assertEqual(FACES_DATA.power_wire_on, 'power_wire_on');
  // 开关（2026-12-16 用户第二轮）：底座六面 = Cobblestone；立体把手靠模板的 q.tile 覆盖
  for (const name of ['power_switch', 'power_switch_on']) {
    assertEqual(FACES_DATA[name], 'Cobblestone', `${name} 的 faces-data 应为 Cobblestone（底座）`);
    assertTrue(!!TEMPLATES[FACES_DATA[name] === 'Cobblestone' ? defOf(name).geometry : '__never__'],
      `${name} 的几何模板必须存在`);
  }
});

test('开关立体把手: 模板含底座 + 凸出方块的把手 quad（q.tile 指定把手贴图）', () => {
  const off = TEMPLATES.power_switch_off;
  const on = TEMPLATES.power_switch_on;
  assertTrue(Array.isArray(off) && off.length > 0, 'power_switch_off 模板必须存在');
  assertTrue(Array.isArray(on) && on.length > 0, 'power_switch_on 模板必须存在');
  // 底座 6 个 quad 无 q.tile（走 faces-data Cobblestone）；把手 quad 必须带 q.tile
  const handleOff = off.filter((q) => q.tile === 'power_switch_off');
  const handleOn = on.filter((q) => q.tile === 'power_switch_on');
  assertTrue(handleOff.length > 0, '关态模板必须有 q.tile=power_switch_off 的把手 quad');
  assertTrue(handleOn.length > 0, '开态模板必须有 q.tile=power_switch_on 的把手 quad');
  // 几何确实凸出方块外：把手顶点 z > 1（+Z 南面伸出格外）
  const maxZ = (qs) => Math.max(...qs.flatMap((q) => q.v.map((v) => v[2])));
  assertTrue(maxZ(handleOff) > 1, `关态把手必须凸出方块（实测 maxZ=${maxZ(handleOff).toFixed(3)}）`);
  assertTrue(maxZ(handleOn) > 1, `开态把手必须凸出方块（实测 maxZ=${maxZ(handleOn).toFixed(3)}）`);
  // 一端埋入方块：把手最小 z < 1（根在方块内）
  const minZ = (qs) => Math.min(...qs.flatMap((q) => q.v.map((v) => v[2])));
  assertTrue(minZ(handleOff) < 1, `把手一端必须埋入方块内（实测 minZ=${minZ(handleOff).toFixed(3)}）`);
  // 关态朝上 / 开态朝下：以把手 tip（z 最大那侧的顶点）的平均 y 判断
  const tipY = (qs) => {
    const all = qs.flatMap((q) => q.v);
    const mz = Math.max(...all.map((v) => v[2]));
    const tips = all.filter((v) => v[2] > mz - 0.2);
    return tips.reduce((s, v) => s + v[1], 0) / tips.length;
  };
  assertTrue(tipY(handleOff) > 0.55, `关态把手朝上（tipY=${tipY(handleOff).toFixed(3)} > 轴心 0.55）`);
  assertTrue(tipY(handleOn) < 0.55, `开态把手朝下（tipY=${tipY(handleOn).toFixed(3)} < 轴心 0.55）`);
});

test('支撑: SUPPORT_RULES 引线两项 = rail；开关不在表中', () => {
  assertEqual(SUPPORT_RULES.power_wire, 'rail');
  assertEqual(SUPPORT_RULES.power_wire_on, 'rail');
  // 贴墙引线（2026-12-17）：竖直贴侧面，墙只要实心（同梯子 wall 语义）
  assertEqual(SUPPORT_RULES.power_wire_wall, 'wall');
  assertEqual(SUPPORT_RULES.power_wire_wall_on, 'wall');
  assertTrue(!Object.prototype.hasOwnProperty.call(SUPPORT_RULES, 'power_switch'));
  assertTrue(!Object.prototype.hasOwnProperty.call(SUPPORT_RULES, 'power_switch_on'));
});

test('贴墙引线几何: 64 档（4 方向 × 16 掩码）；中心片 + 四向臂贴墙 1/16；双面', () => {
  assertTrue(Array.isArray(CONN_QUADS.power_wire_wall), 'CONN_QUADS.power_wire_wall 必须存在');
  assertEqual(CONN_QUADS.power_wire_wall.length, 64, '4 方向 × 16 掩码 = 64 档');
  assertEqual(TEMPLATES.power_wire_wall, CONN_QUADS.power_wire_wall[0], 'TEMPLATES 兜底档 = 档 0');
  const bboxOf = (qs) => {
    const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const q of qs) for (const [x, y, z] of q.v) {
      b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x);
      b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y);
      b.minZ = Math.min(b.minZ, z); b.maxZ = Math.max(b.maxZ, z);
    }
    return b;
  };
  // 档 0 = 墙在 +x（dir=0, mask=0）：中心片贴 x=15/16，无臂
  const q0 = CONN_QUADS.power_wire_wall[0];
  assertEqual(q0.length, 1, 'dir=0 mask=0 只有中心片 1 个 quad');
  const b0 = bboxOf(q0);
  assertEqual(b0.minX, 15 / 16); assertEqual(b0.maxX, 15 / 16);
  assertEqual(b0.minY, 4 / 16); assertEqual(b0.maxY, 12 / 16);
  assertEqual(b0.minZ, 4 / 16); assertEqual(b0.maxZ, 12 / 16);
  // 墙在 −x（dir=1）：中心片贴 x=1/16
  const b1 = bboxOf(CONN_QUADS.power_wire_wall[(1 << 4) | 0]);
  assertEqual(b1.minX, 1 / 16); assertEqual(b1.maxX, 1 / 16);
  // 四掩码齐：up/down/pos/neg 各一个臂（dir=0 时切向 = +z，pos=+z）
  const idx = (dir, mask) => (dir << 4) | mask;
  assertEqual(CONN_QUADS.power_wire_wall[idx(0, 1)].length, 2, 'up 臂 + 中心');
  assertEqual(CONN_QUADS.power_wire_wall[idx(0, 2)].length, 2, 'down 臂 + 中心');
  assertEqual(CONN_QUADS.power_wire_wall[idx(0, 4)].length, 2, 'pos 臂 + 中心');
  assertEqual(CONN_QUADS.power_wire_wall[idx(0, 8)].length, 2, 'neg 臂 + 中心');
  // up 臂 y∈[12/16,1]；down 臂 y∈[0,4/16]
  assertEqual(bboxOf([CONN_QUADS.power_wire_wall[idx(0, 1)][1]]).minY, 12 / 16, 'up 臂底端 12/16');
  assertEqual(bboxOf([CONN_QUADS.power_wire_wall[idx(0, 1)][1]]).maxY, 1, 'up 臂顶端 1');
  assertEqual(bboxOf([CONN_QUADS.power_wire_wall[idx(0, 2)][1]]).minY, 0, 'down 臂底端 0');
  assertEqual(bboxOf([CONN_QUADS.power_wire_wall[idx(0, 2)][1]]).maxY, 4 / 16, 'down 臂顶端 4/16');
  // 全部 64 档双面
  for (let i = 0; i < 64; i++) for (const q of CONN_QUADS.power_wire_wall[i]) {
    assertEqual(q.ds, true, `档 ${i} quad 必须双面`);
  }
});
