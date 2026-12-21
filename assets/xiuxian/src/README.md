# 修仙山庄素材（上游原件）

- `xiuxian.schem`：用户 2026-12-21 提供（`/Users/bachi/Downloads/修仙山庄.schem` 入库原件）。
- 格式：Sponge Schematic v3（gzip + NBT，MC 1.20.2 DataVersion 3465，`青岫玄门 · 太极凌霄`）。
- 烘焙：`npm run xiuxian`（→ `assets/structures/xiuxian.json` + `.meta.json`）。
  贴图由 PrismarineJS/minecraft-assets 1.21.1（`~/jaylli/mc/minecraft-assets-1`）入库。
- **1:1 原尺寸复刻**：只取源 y≥2（建筑本体，归一化 ny = y−1，153 层 / 183×187 占地），
  y=0~1 是 195×193 矩形模板地台 + 草/土（不是建筑本体，不引入）。
- 不要直接手改原件或产物。
