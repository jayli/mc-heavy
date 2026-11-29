# 沙漠兵营地带（Desert Camp）贴图烘焙输入

**本目录是烘焙输入，不是渲染资源。** 产物落 `assets/textures/`（29 张 16×16），
由 `npm run camptextures` 生成，之后必须 `npm run atlas` + `npm run icons`。

⚠️ **绝不能把这些文件放进 `assets/textures/`**：`build-atlas` 递归扫描那个目录，
`campfire_log_lit.png`（16×64）与 `campfire_fire.png`（16×128）会各变成一个被降到
128×128 的巨型 tile（`LARGE_TILE=128`），且 `tests/atlas.spec.mjs` 断言
「atlas tile 数 ≡ assets/textures 下 PNG 数」会同时红。
同 `assets/stone-bricks/src/`、`assets/grass-textures/src/`、`assets/ruined-citadel/src/` 的处置。

## 1. 来源

**`PrismarineJS/minecraft-assets`**，本地副本 `~/jaylli/mc/minecraft-assets-1`，
取 **`data/1.20.2/blocks/`** 下 29 张 PNG，逐字节复制（不改配色、不重采样）。

这是 **Minecraft 本体资产的提取**（由 `minecraft-jar-extractor` 从客户端 jar 生成），
与建筑蓝图的上游 MineColonies 是**两条独立来源链**：

| 内容 | 上游 | 许可 |
|---|---|---|
| 建筑蓝图（`.blueprint`） | `ldtteam/minecolonies` | GPL-3.0（用户 2026-11-28 裁定可任意使用） |
| **本目录的方块贴图** | `PrismarineJS/minecraft-assets` | MC 本体资产，随 Mojang 条款 |

⚠️ MineColonies 仓库**不含任何原版方块贴图**（实测：它的 177 张 block 贴图里
127 张是作物生长阶段，其余是 mod 独有的邮筒/藏匿箱/稻草人等；`assets/minecraft/`
只有 2 个文件，无方块贴图）。所以贴图必须另找来源，本目录即是。

## 2. 为什么取 1.20.2

MineColonies 蓝图的 `mcversion = 3465` 对应 **MC 1.20.1**，1.20.2 是本地可得的
最接近版本（仓库有 25 个版本，无 1.20.1）。

实测与 `26.1` 版的关键贴图**逐字节不同但均值色距 ≤1**（`stone_bricks` 1.0、
`oak_planks` 1.3、`cobblestone` 4.4）—— 属同一套美术的微调，不是重绘。
与本仓现有贴图对撞：`sand` / `diorite` / `dark_oak_planks` **逐字节相同**（sha256 一致）。

**版本号进指纹**（`CAMP_ASSETS_VERSION`）：换版本而不重烘 = 静默过期，`check:data` 的
`[兵营贴图]` 环节会抓到。

## 3. 两张动画条取第 0 帧

| 文件 | 源尺寸 | 帧数 | 产物 |
|---|---|---:|---|
| `campfire_log_lit.png` | 16×64 | 4 | 取第 0 帧 → 16×16 |
| `campfire_fire.png` | 16×128 | 8 | 取第 0 帧 → 16×16 |

其余 27 张源已是 16×16，原样复制。

⚠️ **冻结均值必须是「第 0 帧」的，不是整条的**：
`campfire_log_lit` 第 0 帧 `108.3477/85.1250/52.4180`（整条是 `110.8594/88.4482/54.4355`）；
`campfire_fire` 第 0 帧 `222.6115/166.1655/65.9640`（整条是 `219.2693/158.0480/58.0440`）。
用整条均值会让门禁恒红。

本仓无动画贴图先例（`water.png` / `Lava.png` 都是 procedural 生成的单帧），
故本次确立「取第 0 帧」口径：**营火是静态点燃态**（设计稿 §4.6 有意偏离表）。

## 4. 关联文档

- 设计稿：`docs/superpowers/specs/2026-11-29-desert-camp-design.md` §2.9（来源核验）/ §2.10（需求规模）/ §4.1（烘焙设计）
- 实施计划：`docs/superpowers/plans/2026-11-29-desert-camp-textures.md`
- 唯一权威：`tools/camp-textures-fingerprint.mjs`（定义表 / 冻结均值 / 指纹）