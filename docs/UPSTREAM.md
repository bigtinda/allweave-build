# 上游组件更新与发布

目标：优先使用成熟、维护活跃、风险低的开源组件；上游发布新版本后，更新依赖、通过 CI，并构建新的 Windows/Linux/Android 发布。

## 自动跟进

- **Dependabot**（`.github/dependabot.yml`）每天检查根 npm、`apps/mobile` npm、Android Gradle、Browser Use 的 pip 依赖和 GitHub Actions。
  - 固定精确版本；不自动合并。
  - 分组为 `root-npm`、`mobile-npm`、`android-gradle`、`browser-use`、`actions`。
  - 忽略内部 `@allweave/*`。
- **Pi 内核**（`.github/workflows/pi-upstream.yml`）每天检查上游 release 和 `main`，校验 vendor 树与运行时版本，有新 release 时创建/更新 `pi-upstream` issue。
- **可选浏览器**（`.github/workflows/browser-upstream.yml`）每天检查 PyPI 的 `browser-use` 和 Lightpanda GitHub release，并校验 MCP 预设版本与 `tools/browser-use/requirements.txt` 一致；有新版本时创建/更新 `browser-upstream` issue。
- **CI**（`.github/workflows/ci.yml`）在 Windows 上执行 `npm ci`、`build:offline`、`check`、构建前端和测试。
- **依赖漏洞**由现有 `npm-audit.yml` 跟进。

Dependabot 只负责提出升级 PR，不替项目决定发布时间。主版本、Electron、Capacitor、MCP SDK 和原生依赖必须人工阅读 release notes 后合并。

## 发布新版本

1. 合并依赖 PR 或完成功能改动，确保 CI 的 `Check` 通过。
2. 递增桌面版本：
   ```bash
   npm run version:desktop
   ```
   该脚本同步 `desktop/desktop.json` 和 Android Gradle 的本地回退版本号。
3. 运行受影响的检查与测试；安装包相关改动在 Windows 上运行 `desktop/test-installer.ps1`。
4. 提交并推送 `main`。
5. 推送 `v<版本>` 标签，或运行 **Desktop release** 工作流：
   - Windows：`build-installer.ps1` 生成安装包。
   - Linux：Electron 便携 tar.gz。
   - Android：Capacitor debug APK。
   - 三端资产统一上传到 GitHub Release。
   - 发布后主动触发 **Pages**，刷新官网的 `releases.json` 和下载卡片。

## 组件替换原则

- 优先选择有正式 release、持续维护、明确许可证和测试的完整项目；不使用示例项目或半成品。
- 新增或升级外部组件时，同一变更更新 [`EXTERNAL-COMPONENTS.md`](./EXTERNAL-COMPONENTS.md)。
- 保持精确版本和 `package-lock.json`；安装使用 `npm ci --ignore-scripts`。
- 不把外部 agent SDK、工作流引擎或云端中转引入内核；本地单进程、按需加载的边界不变。
- 对扫码、二维码、安装包和更新检查等通用能力，优先复用成熟库，不在仓库重复实现。

## 当前关键组件

| 能力 | 组件 | 跟进方式 |
| --- | --- | --- |
| Agent 内核 | `@earendil-works/pi-agent-core` / `pi-ai` | `pi-upstream` + Dependabot |
| 桌面运行时 | Electron | Dependabot + Windows/Linux 构建 |
| Android 壳 | Capacitor 9 | Dependabot + Gradle/npm 构建 |
| 二维码扫描 | `@capacitor/barcode-scanner` | Dependabot + Android APK |
| 二维码生成 | `qrcode` | Dependabot |
| Browser Use（可选 MCP） | `browser-use`（uvx 启动） | Dependabot + `browser-upstream` |
| Lightpanda（内置抓取） | `lightpanda` 二进制 | `browser-upstream` |
| 远程隧道 | `@opentunnel/client` / OpenTunnel | Dependabot + `browser-upstream` |
| Linux 打包 | nfpm（构建时） | 固定版本与 SHA-256，手动升级 |
| 安装包 | NSIS（Windows）、tar.gz（Linux） | 发布工作流 |
