# vendor

本目录收录产品依赖的第三方上游源码快照，用于版本审计、离线核对和上游跟进。

## `pi-main/` — Pi 内核源码

| 项 | 值 |
| --- | --- |
| 上游仓库 | <https://github.com/earendil-works/pi> |
| npm 包 | `@earendil-works/pi-*`、`@earendil-works/chord` |
| 基线版本 | `v1.8.0` |
| 基线提交 | `867444aa64f64a5dd69efe74a620530fa5fd37ea` |
| 内核包 | `@earendil-works/pi-agent-core@1.8.0` |
| 许可证 | MIT（原样保留 `pi-main/LICENSE`） |
| Node 要求 | `>=22.19.0` |

完整基线、包版本、锁文件摘要和源码树哈希见 [`docs/pi/pi-baseline.json`](../docs/pi/pi-baseline.json)。跟进流程见 [`docs/PI-UPSTREAM.md`](../docs/PI-UPSTREAM.md)。

### 收录范围

按上游仓库在基线提交时的文件原样复制，**不做代码修改**：

- 已收录：根配置（`package.json`、`package-lock.json`、`tsconfig*.json`、`biome.json`、测试脚本）、`packages/`、`.github/`、`.pi/`、`scripts/`、`docs/`、许可证与项目文档。
- 未收录：`apps/`（各平台预编译产物与安装器）、`.git/`、`node_modules/`、`dist/`、`.artifacts/`、日志和本机缓存。

`apps/` 不参与 npm workspace 解析，也不影响从 `packages/` 构建内核包。需要完整上游工作区时，按 `docs/PI-UPSTREAM.md` 重新克隆。

### 使用方式

```bash
cd vendor/pi-main
npm install --ignore-scripts
npm run build
```

`vendor/` 不是产品 workspace 的一部分，根目录的 `npm install` 不会安装或构建它。`packages/kernel` 通过固定版本的 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai` 使用 Pi 循环；版本必须与这里的基线一致，`npm run pi:check` 会核对。源码快照用于审计、差分和离线排查，不直接参与 npm workspace 解析。

### 修改约定

- 不直接在 `vendor/pi-main/` 内修功能。上游缺陷应先确认是否已在更新的 release 中修复。
- 需要临时验证时，在独立克隆中进行；确认后通过 `npm run pi:vendor -- --ref <tag>` 重新生成快照。
- 升级必须走 `docs/PI-UPSTREAM.md` 的流程，并更新 `docs/pi/pi-baseline.json` 与外部组件台账。
- MIT 许可证和版权声明必须原样保留。
