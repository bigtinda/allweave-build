<p align="center">
  <img src="docs/brand/build-banner.svg" alt="AllWeave Build · 构序" width="100%">
</p>

<h1 align="center">AllWeave Build · 构序</h1>

<p align="center">
  <strong>让智能形成组织，让协作突破边界。</strong><br>
  从理解项目、修改代码到执行工具，把开发过程放进一个本地工作台。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#能力">能力</a> ·
  <a href="#架构">架构</a> ·
  <a href="#开发">开发</a> ·
  <a href="#安全边界">安全</a>
</p>

---

## 从想法到代码

**AllWeave Build** 是面向本地项目的 AI 编程工作台。它提供浏览器界面、Windows 桌面封装和独立的内核运行时。会话、配置和工具执行都留在本机，模型请求由本地服务直接发往配置的供应商。

产品运行时全部位于本仓库，使用 `@allweave/*` 包命名空间：

- `packages/kernel`：基于 `@earendil-works/pi-agent-core` 的会话循环、工具执行、上下文构建、压缩、扩展和 SQLite 事件存储。
- `packages/kernel-adapters`：模型网关、MCP、工具沙箱和浏览器工具。
- `packages/model`：模型协议、供应商目录、认证、流式和用量统计。
- `packages/sandbox`：基于 QuickJS-WASI 的工具沙箱，随服务端进程内嵌运行。
- `packages/protocol` / `packages/telemetry`：纯 DTO 与遥测支持。

当前版本基线为 **1.2.1**。实现说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 快速开始

平台范围：**Windows x64、Linux x64 桌面**；Android 版本是同一局域网的远程控制客户端。需要 Git 和 **Node.js 22.19 或更新版本**（推荐 24）。

```bash
git clone https://github.com/bigtinda/allweave-build.git
cd allweave-build
npm ci --ignore-scripts
npm run hydrate:model-data
cp apps/server/.env.example .env
npm run dev:web
```

Windows PowerShell 将 `cp` 换成 `Copy-Item` 即可。

打开 **<http://127.0.0.1:5173>**，在“模型与设置”中配置供应商，然后选择项目目录并创建会话。请使用 `127.0.0.1`；本地服务校验 Host 与请求来源，`localhost` 不能直接替换。

前端由 Vite 构建；`npm run build:web` 生成 `apps/web/dist`，桌面安装包和移动 Web 共用同一套界面。

Windows 安装包可从 [GitHub Releases](https://github.com/bigtinda/allweave-build/releases) 获取。安装包包含 Node.js、Electron 和工作台运行时；模型凭据仍需自行配置。

![AllWeave Build 构序工作台](docs/brand/workbench.png)

## 能力

| 能力 | 使用方式 |
| --- | --- |
| 项目工作区 | 添加本机文件夹，为不同项目组织会话 |
| 编程会话 | 流式回复、工具执行、会话恢复、撤回与分支 |
| 模型与供应商 | API Key / OAuth / 自定义兼容接口 |
| 工具确认 | plan / ask / auto / full 四种访问模式 |
| 原生工具 | read、write、edit、bash、grep、find、ls、browser |
| 可选扩展 | MCP、工具沙箱、tool search、声明式 app plugins |
| Windows / Linux 桌面 | Electron 封装本地服务，以原生窗口打开工作台 |
| 手机访问 | 局域网配对链接/二维码，手机浏览器或 Android APK 查看会话、发送消息和处理审批 |

## 架构

```text
apps/web/                  前端工作区（重新设计中，当前仅保留 package.json）
apps/server/               Fastify / WebSocket / SQLite
  src/bootstrap/           唯一组合根、访问控制与生命周期
  src/sessions/            原生 runtime、actor、审批、事件投影
  src/workspaces/          本地工作区、文件与 Git
  src/persistence/         会话存储适配与旧 JSONL 迁移读取
apps/shared/               服务端共享类型
packages/protocol/         纯 DTO 与事件 reducer
packages/kernel/           会话、循环、工具、上下文、存储、扩展
packages/kernel-adapters/  模型、MCP、沙箱、浏览器适配
packages/model/            模型 transport / auth / catalog
packages/telemetry/        遥测支持层
packages/sandbox/          QuickJS-WASI 工具沙箱
desktop/                   Electron 桌面封装
```

数据路径：

- `.allweave/console.sqlite`：会话元数据、事件、快照、审批。
- `.allweave/agent/auth.json`、`models.json`：模型凭据与自定义供应商。
- `.allweave/sessions/`：旧版 JSONL 会话，仅用于迁移读取。

## 开发

```powershell
npm run check          # biome、边界门禁、类型检查；前端重建前会因 check:web 失败
npm run test:unit --workspace=@allweave/server
npm run build:web
```

前端重建前，`npm run check:web`、`npm run build:web` 与 `npm run dev:web` 暂不可用。

- 内核边界由 `scripts/check-kernel-boundaries.mjs --enforce` 强制：`packages/kernel` 不得依赖模型、MCP、沙箱、HTTP 或 UI。
- 新增会话行为优先改 `packages/kernel`；服务端只保留 transport、工作区和产品编排。
- 性能与轻量约束：单进程、无 DI/ORM/消息总线、事件批量写入、稳定前缀缓存、按需加载。
- 沙箱随 `packages/sandbox` 进入仓库，不依赖外部代码模式服务。
- 外部组件的接入状态、绘图计划、替换评估与版本更新统一维护在[外部组件台账](docs/EXTERNAL-COMPONENTS.md)。

## 安全边界

API 与 WebSocket 默认只接受本机 Host、Origin 和同源请求。启用手机访问后，远程请求需要 Basic Auth 或一次性配对换取的签名 Cookie；配对链接五分钟有效且只能使用一次。默认仍只监听 `127.0.0.1`，不要把端口直接暴露到公网。文件工具检查授权根目录、真实路径、符号链接和私有配置路径。默认 ask 模式下，命令、写文件和自定义工具逐项确认，等待五分钟自动拒绝。详见 [手机访问说明](docs/REMOTE-ACCESS.md)。

模型请求、获准命令和可信代码以当前 Windows 用户权限执行。工具批准不是 OS 沙箱；本应用面向本机可信项目，不应绑定公网或用于多用户隔离。工具沙箱只用于代码模式脚本，不替代主进程的权限边界。

## 许可证

代码使用 [MIT License](LICENSE)。模型和沙箱支持层包含基于 MIT 许可的衍生代码，原始版权声明保留在许可证文件中；MCP 使用官方 `@modelcontextprotocol/client`。

---

<p align="center">
  <strong>AllWeave Build · 构序</strong><br>
  一念成潮，万象成序。
</p>
