# Pi 内核上游跟进

维护对象：[earendil-works/pi](https://github.com/earendil-works/pi) 的内核与运行时包。
源码快照位于 [`vendor/pi-main/`](../vendor/pi-main)，机器可读基线位于 [`docs/pi/pi-baseline.json`](./pi/pi-baseline.json)。

## 当前基线

| 项 | 值 |
| --- | --- |
| 上游 release | `v1.8.0` |
| 提交 | `867444aa64f64a5dd69efe74a620530fa5fd37ea` |
| 提交时间 | 2026-12-03 |
| 内核包 | `@earendil-works/pi-agent-core@1.8.0` |
| 运行时依赖 | `@earendil-works/pi-agent-core@1.8.0`、`@earendil-works/pi-ai@1.8.0` |
| Node | `>=22.19.0` |
| 快照 | 3,696 个文件，42.21 MiB |

基线以 release tag 为准，不跟随 `main`。`main` 每天都有提交，直接跟分支会让类型、工具协议和行为持续漂移；release tag 让升级成为一次可审查、可回滚的变更。

## 自动跟进

`.github/workflows/pi-upstream.yml` 每天定时执行：

1. `node scripts/pi-upstream.mjs check --json --markdown pi-update.md`：读取基线、查询 GitHub 最新 release 和 `main` HEAD、校验 vendor 树哈希和运行时固定版本。
2. 有新 release 时，创建或更新带 `pi-upstream` 标签的 issue，正文包含基线、最新版本、release 链接和升级步骤。
3. 同一时间只保留一个未关闭的跟进 issue；后续检查追加评论。
4. PR 和 `main` 推送只做 `verify`，不创建 issue。

工作流只读取上游元数据，不下载源码、不执行上游脚本、不改动产品依赖。

## 本地命令

```bash
# 对比上游并校验 vendor 与运行时版本
npm run pi:check

# 无网络：只校验 vendor 树和运行时固定版本
npm run check:pi

# 只校验 vendor 树和运行时版本（与 check:pi 相同）
npm run pi:verify

# 从上游 tag 或分支重新生成快照并重写基线
npm run pi:vendor -- --ref v1.9.0
```

`pi:check` 发现新版本时退出码仍为 0；需要让脚本失败时加 `-- --fail-on-behind`（退出码 2）。

`pi:vendor` 需要本机安装 Git，并会重新克隆上游。它只复制基线范围，不改写上游文件。

## 升级流程

1. 阅读 release notes，确认 `pi-agent-core`、`pi-ai`、工具协议、流式事件和许可是否有破坏性变化。
2. 执行 `npm run pi:vendor -- --ref <tag>`，检查 `git diff` 只包含 vendor 源码、基线和预期文档。
3. 把 `packages/kernel/package.json` 的 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai` 更新到同一版本，刷新锁文件后重新安装。
4. 运行 `npm run pi:check` 确认基线、vendor 树和运行时版本一致，再运行 `npm run check`、`./test.sh` 和内核定向测试。
5. 补充针对流式增量、工具调用、审批、压缩、中断和会话恢复的回归验证；未覆盖项写入组件台账。
6. 更新 [`docs/EXTERNAL-COMPONENTS.md`](./EXTERNAL-COMPONENTS.md) 的状态、版本和验证记录。

## 校验口径

vendor 树哈希按相对路径排序后，对每个文件计算：

```text
sha256(path + NUL + file bytes + NUL)
```

算法、文件数、总字节数和最终哈希都记录在基线里。`pi:verify` 会重新计算并逐项比较，防止源码快照被误改或遗漏。

`package-lock.json` 另存 SHA-256，用于确认 vendored 依赖锁定没有被替换。

## 与产品内核的关系

`packages/kernel` 的执行循环已经切换到 Pi：

- `packages/kernel/src/engine/loop.ts` 调用 `@earendil-works/pi-agent-core` 的 `runAgentLoop`；Pi 负责轮次推进、工具调用调度和 agent 事件。
- 内核保留自己的模型网关、工具协议、审批、扩展钩子、上下文压缩、SQLite 事件存储和工作区边界。
- 会话状态机、事件投影、分支/回溯和产品 DTO 仍由本仓库负责，Pi 不直接写 SQLite。
- 服务和 Web 不得直接导入 Pi 运行时包；边界由 `scripts/check-kernel-boundaries.mjs` 强制。

运行时依赖是固定版本的 `@earendil-works/pi-agent-core@1.8.0` 和 `@earendil-works/pi-ai@1.8.0`，与 vendor 基线一致。使用 npm 包而不是直接从 `vendor/pi-main/packages/*` 构建，是因为上游把模型目录数据放在 `.gitignore` 中，源码快照无法在离线环境稳定重建 `pi-ai` 的 provider 数据；固定 npm 包避免把生成数据复制进仓库。`pi:check` 会同时核对基线、vendor 树和运行时声明/已安装版本。

升级时必须同时更新 vendor 基线、`packages/kernel/package.json` 的两个 Pi 版本和 `package-lock.json`，再运行内核与服务的定向测试。
