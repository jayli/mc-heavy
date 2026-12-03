# 神秘祭坛烘焙输入

`mysticalsite2.blueprint` —— MineColonies 的建筑蓝图原件（gzip + 未压缩 NBT）。

- **来源**：MineColonies (ldtteam/minecolonies, **GPL-3.0**)
- **上游路径**：`src/main/resources/blueprints/minecolonies/fortress/mystic/mysticalsite2.blueprint`
- **上游版本**：MC 1.20.1 Forge（`mcversion:3465`）
- **许可裁定**：用户 2026-11-28 明确「整个仓库含蓝图与资产可任意使用」，
  见 `docs/minecolonies-migration-survey.md` §7.1。

## 为什么原件入库

指纹必须只依赖仓库内文件（照 `assets/wilden-den/src/` 手法）——
否则烘焙脚本在别人机器上跑不起来，`check:data` 也守不住过期。

## 重新烘焙

```bash
npm run mysticalsite -- --census   # 只解析 + 普查 + 契约断言，不写盘
npm run mysticalsite               # 写 assets/structures/mystical_site.{json,meta.json}
```

产物同样以 GPLv3 分发（从 GPL 蓝图派生的数据）。
