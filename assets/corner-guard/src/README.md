# 石砖角楼烘焙输入（原件入库）

## 来源

- **上游仓库**：`~/jaylli/minecolonies`（GitHub `ldtteam/minecolonies`）
- **上游路径**：`src/main/resources/blueprints/minecolonies/fortress/decorations/misc/cornerguard.blueprint`
- **许可**：**GPL-3.0**（仓库根 `LICENSE`）。用户 2026-11-28 裁定可任意使用；
  烘焙产物同样 GPLv3，脚本与伴随指纹注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。

## 文件

| 项 | 值 |
|---|---|
| 文件名 | `cornerguard.blueprint` |
| 字节数 | 2151 |
| sha256 | `de6c7f2be518aa052008d440214cec0857f7583d0b60d3e524e8884df57905b2` |
| 格式 | gzip 压缩的 NBT（Structurize blueprint） |
| `mcversion` | 3465（Minecraft 1.20.1） |
| 容器尺寸 | 16 × 20 × 16 |
| `required_mods` | `[]`（空 —— **无第三方模组依赖**，纯装饰件） |
| `primary_offset` | `{x:8, y:0, z:8}`（16×16 的中心） |

## 为什么原件必须入库

`tools/corner-guard-fingerprint.mjs` 的输入指纹读本目录的文件。
若依赖仓库外路径（`~/jaylli/minecolonies`），别人 clone 后 `npm run check:data` 会因缺输入而红，
且指纹无法复现。**原件入库 = 指纹自洽**（同 `assets/hedge-maze/src/` / `assets/mystical-site/src/`）。

## 取回办法（若本文件损坏或丢失）

```bash
cp ~/jaylli/minecolonies/src/main/resources/blueprints/minecolonies/fortress/decorations/misc/cornerguard.blueprint \
   assets/corner-guard/src/cornerguard.blueprint
shasum -a 256 assets/corner-guard/src/cornerguard.blueprint
# 必须得到 de6c7f2be518aa052008d440214cec0857f7583d0b60d3e524e8884df57905b2
```

## 上游溯源

**纯装饰件**：palette 里**没有** `minecolonies:blockhut*`（殖民地 hut 逻辑锚点）、
没有 `decorationcontroller`、`required_mods` 为空数组
⇒ 它不是殖民地建筑（无 hut 逻辑 / 无工人 AI），可当独立地标迁移。

## 相关文档

- 烘焙：`tools/bake-corner-guard.mjs`（`npm run cornerguard`）
- 贴图：`tools/corner-guard-textures.mjs`（`npm run cornertextures`）
- 唯一权威：`tools/corner-guard-fingerprint.mjs`
- 朝向三方对账：`tools/corner-guard-orient-probe.mjs`
