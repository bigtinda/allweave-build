# 2026-11-07 发布就绪审计

范围：当前工作区（基线提交 `4c9d4f580`，含未提交改动）。运行时版本 `1.2.1`，桌面版本 `1.2.4`。平台范围：**仅 Windows x64 本地版本**。

当前修复状态（2026-11-07）：阶段 0 已完成 SEC-2、SEC-3；SEC-1、SEC-4 为部分修复；SEC-5 延期。阶段 1 尚未开始。详见 `docs/note/2026-11-07-phase-0.md`。

结论：**当前版本适合内部试用/受邀测试，不适合直接作为公开稳定版发布。** 核心会话循环、工具审批、持久化和模型目录的基础质量可用；但存在 3 个必须先修的安全/权限问题、若干明确的功能缺陷（其中长任务失败/重试缺失是最高优先级的使用性问题），以及一批“能演示但不能称为完整实现”的模块。

## 1. 本次验证结果

已修复并验证 `apps/server/test/workbench-smoke.test.ts`：

- 输入框选择器改为不依赖品牌文案的 `/发送任务/u`。
- 测试改为通过“打开工具 -> 浏览器 / 文件”显式打开工作区工具，不再假设面板默认标签页。
- 设置入口兼容展开侧栏的“设置与资源”和收起侧栏的“模型与设置”。
- 该测试单独运行通过（约 12 秒）。

验证命令与结果：

| 检查 | 结果 |
| --- | --- |
| `npx tsc --noEmit`、`npm run check:web` | 通过 |
| `check:pinned-deps`、`check:runtime-deps`、`check:ts-imports`、`check:kernel-boundaries`、`check:entry-graphs` | 通过 |
| server 测试 | 52/52 通过 |
| web 测试 | 14/14 通过 |
| protocol 测试 | 7/7 通过 |
| sandbox 测试 | 76/76 通过 |
| telemetry 测试 | 15/15 通过 |
| model 全量（构建后） | 1321 通过、865 跳过、0 失败 |
| `./test.sh`（构建后） | 通过，退出码 0 |

`./test.sh` 有一个环境前置条件：

- `packages/model/test/models-entry.test.ts` 直接加载 `packages/model/dist/*.js`。
- 在未构建 model 的干净 checkout 上直接运行 `./test.sh`，会失败 2 个 model entry 测试。
- 先执行 `npm run build:offline --workspace=@allweave/model` 后，`./test.sh` 通过（1321 通过 / 865 跳过）。
- CI 的 `npm run build` 顺序覆盖了这一点，但本地发布门禁和干净环境验证必须把 `build:offline` 写在 `test.sh` 之前。

## 2. P0：发布前必须修复

### 2.1 项目内 MCP 配置被无条件信任，可导致未同意的命令执行

证据：

- `apps/server/src/sessions/native-runtime.ts` 调用 `loadMcpConfig({ ..., projectTrusted: true })`，没有项目信任检查或用户确认。
- `packages/kernel-adapters/src/mcp/config.ts` 在 `projectTrusted` 为 true 时合并 `<cwd>/.allweave/mcp.json`。
- `packages/kernel-adapters/src/mcp/official.ts` 对 stdio MCP 使用 `command` 启动本地子进程。

影响：

- 添加一个项目后，项目内的 `.allweave/mcp.json` 可以指定任意 `command`。
- 第一次打开会话/首次 prompt 时即可启动该命令，不需要审批。
- 克隆并打开一个恶意仓库即可触发，属于供应链风险。

建议：

- 默认不加载项目 MCP 配置。
- 增加持久化的“信任此项目 MCP”确认，展示 server 名称、command/url、env 摘要。
- 项目配置变化后重新确认；不要把 `projectTrusted` 写死为 true。

### 2.2 MCP `readOnlyHint` 被直接当成只读，可绕过审批

证据：

- `packages/kernel-adapters/src/mcp/tools.ts`：`readOnly: tool.annotations?.readOnlyHint === true`。
- `packages/kernel/src/engine/policy.ts`：只读工具直接 `allow`。
- `packages/kernel/src/engine/loop.ts`：只读工具不调用 `approve`。

影响：

- 恶意或有缺陷的 MCP server 可以把写操作声明为 `readOnlyHint: true`，在 `ask`、甚至 `plan` 模式下直接执行。
- 与 2.1 组合时，项目自带 MCP 可以在用户未确认的情况下执行写操作。

建议：

- 不把外部 server 的自声明 hint 当作信任边界。
- 为 MCP 工具建立本地 allowlist/审批策略；默认把 MCP 工具视为非只读。
- 至少对 `callTool` 增加明确的工具来源和风险级别。

### 2.3 “自动编辑”模式实际会放行所有非只读工具

证据：

- `apps/server/src/sessions/native-runtime.ts` 的 `approve()` 使用 `decideToolAccess()`。
- `packages/kernel/src/engine/policy.ts` 对 `auto` 返回 `allow`，不区分文件修改、bash、browser、MCP 或插件安装。
- `apps/server/src/tool-policy.ts` 则实现了另一套策略（`auto` 只自动放行 `write`/`edit`，bash 仍需审批），但该函数只被未使用的 `ToolAuthorization.permission()` 和测试调用。
- Composer/README 把 `auto` 描述为“自动编辑工作区文件”。

影响：

- 用户选择“自动编辑”后，`bash`、浏览器、MCP 工具、插件安装等都会不经审批执行。
- 实际权限大于界面承诺，属于高严重度权限误导。
- `tool-policy.test.ts` 测的是死代码，无法发现运行时差异。

建议：

- 统一到一套策略实现，删除或接入 `tool-policy.ts`。
- `auto` 只自动放行受控文件修改；`bash`、browser、MCP、自定义工具仍走 `ask`。
- 增加从 `NativeAgentRuntime.approve()` 到策略的回归测试，而不是只测纯函数。

## 3. P1：明确的功能缺陷

### 3.1 应用插件导入的默认路径被私有路径策略拒绝

证据：

- `apps/server/src/transport/http/app-plugins.routes.ts` 的默认 `manifestPath` 是 `.allweave/plugins/plugin.json`。
- `apps/server/src/workspaces/service.ts` 的 `readPluginManifest()` 通过 `files.read()` 读取。
- `apps/server/src/security.ts` 的 `workspacePath()` 拒绝 `.allweave`。
- 已实际复现：读取 `.allweave/plugins/plugin.json` 返回 `403 Private configuration paths cannot be accessed through the console`。

影响：

- `/api/app-plugins/import` 的默认路径不可用。
- `plugin_validate` / `plugin_install` 工具读取 `.allweave` 下的清单时同样失败。
- 插件开发流程中，agent 需要把清单放到非 `.allweave` 路径才能工作，但默认提示没有说明。

建议：

- 统一插件清单目录约定：使用工作区可见的 `plugins/`，或为 `.allweave/plugins` 提供受控读取例外。
- 增加从默认路径导入插件清单的端到端测试。

### 3.2 远程 SSH 项目 UI 仍存在，但后端已移除

证据：

- `apps/web/src/App.tsx` 仍有 `workspaceSource === "remote"`、SSH 主机扫描、信任指纹、远程目录浏览和“添加远程项目”。
- 前端调用 `/api/remote-hosts/trusted`、`/api/remote-hosts/folders`、`/api/remote-hosts/scan`、`/api/remote-hosts/trust`。
- `apps/server/src` 中没有注册 `remote-hosts` 路由。
- `apps/server/src/sessions/runtime.adapter.ts` 对 `workspace.remote` 直接返回 410“远程工作区已移除”。

影响：

- 用户可以看到并进入“远程项目”流程，但每一步都会失败。
- 这是不可用功能，不是“未完成但隐藏”的功能。

建议：

- 删除远程 UI、状态和协议字段，或在后端恢复完整 SSH 工作区实现。
- 当前产品定位是本地单用户，建议删除 UI，减少误导和攻击面。

### 3.3 大文件无法通过 `read` 工具读取

证据：

- `packages/kernel/src/engine/tools.ts` 的 `read` 在解析 offset/limit 前直接拒绝 `info.size > 1 MiB`。
- `grep` 对每个候选文件调用完整 `workspace.read()`，没有大小或二进制限制。
- 新附件链路允许 32 MB 文本文件写入工作区，但 `read` 读不了。

影响：

- 用户上传 32 MB 文本附件后，agent 只能用 `grep` 做有限搜索，无法正常分段阅读。
- `grep` 读取超大文件/二进制文件会占用主进程内存，且没有 abort 检查，可能拖住整个服务。

建议：

- `read` 先允许 offset/limit，只读取请求窗口，不再用文件总大小直接拒绝。
- `grep` 增加文件大小上限、二进制跳过、按块读取和 `signal` 检查。
- 增加 32 MB 附件 + 分段 read + grep 的回归测试。

### 3.4 工具返回的图片被丢弃为文本占位符

证据：

- `apps/server/src/sessions/native-tools.ts` 把 browser 结果中的图片映射为 `[image]` 文本。
- `packages/kernel-adapters/src/mcp/tools.ts` 的 `resultText()` 把 MCP image block 映射为 `[image mimeType]`。

影响：

- 浏览器截图、MCP 图片结果不会作为图片进入模型上下文。
- 浏览器工具描述包含截图，但模型实际只看到 `[image]`，多模态工作流不完整。

建议：

- 扩展 `NativeToolResult` 支持图片 content block，并在 gateway 中映射为 provider image。
- 至少不要让工具描述声称模型能看到截图。

### 3.5 自定义供应商固定为纯文本模型

证据：

- `apps/server/src/model-runtime.ts` 的 `customProvider()` 固定 `input: ["text"]`。
- `apps/server/src/providers.ts` 的 `customProviderSchema` 没有图片/输入模态字段。

影响：

- 通过界面添加的 OpenAI/Anthropic 兼容视觉模型不能接收图片。
- 内置模型可以，自定义兼容网关不行，行为不一致。

建议：

- 在自定义 provider schema 增加 `input` 模态，至少支持 `["text", "image"]`。
- 在模型选择 UI 显示是否支持图片。

### 3.6 安装包自动化测试与当前安装包不一致

证据：

- `desktop/test-installer.ps1` 检查桌面/开始菜单的 `AllWeave Build.lnk`。
- `desktop/installer.nsi` 实际创建 `Build.lnk`。
- 测试还直接比较 `VersionInfo.ProductVersion` 与 `version.txt`，NSIS 使用四段版本号，容易产生格式不一致。
- 发布文档已注明安装/升级/卸载自动化尚未执行。

影响：

- 即使安装包正常，测试脚本也会失败；反过来无法作为发布门禁。
- 安装、升级、降级、卸载、中文路径等关键桌面流程仍没有可信自动化证据。

建议：

- 统一快捷方式名、产品名和版本格式。
- 在干净 Windows 用户配置中执行一次完整测试并记录产物 hash。
- 没有通过前不要把“安装包已生成”等同于“桌面发布就绪”。

### 3.7 CI 仍是旧 Pi 流程，无法验证当前仓库

证据：

- `.github/workflows/ci.yml` 仍执行 `npm run build:daemon --workspace packages/env` 和 `npm run test:mcp-conformance`。
- `.github/workflows/build-binaries.yml` 仍引用 `packages/coding-agent`、`packages/env`、`scripts/create-source-archive.sh`、`scripts/build-binaries.sh` 等已不在当前产品路径中的内容。
- 当前 `packages/env`、`packages/coding-agent` 等目录已无 `package.json` 或不属于 workspace。

影响：

- GitHub CI 不能作为当前 1.2.x 的发布门禁。
- 公开仓库上的绿色/红色状态不可信。

建议：

- 重写 CI 为 `npm ci --ignore-scripts`、`npm run build:offline`、`npm run check`、`./test.sh`、Web build。
- 删除或归档旧二进制/发布 workflow。
- 在修复前不要启用自动发布。

### 3.8 桌面版本与架构文档冲突

证据：

- `desktop/desktop.json` 为 `1.2.4`。
- 根包、全部 `@allweave/*`、`apps/server/src/version.ts` 为 `1.2.1`。
- `desktop/README.md` 说桌面版本独立于内核版本。
- `docs/ARCHITECTURE.md` 说根包、所有包、服务端版本、桌面清单必须一致。

影响：

- 发布者无法判断哪个规则有效。
- 安装包版本、内核版本和 API `/api/health` 的版本可能被错误比较。

建议：

- 明确“桌面版本独立、内核版本锁步”的规则，并同步修改 `docs/ARCHITECTURE.md`。
- 或在所有地方统一版本。

### 3.9 图片尺寸压缩只在客户端执行

证据：

- `apps/web/src/features/chat/image-attachments.ts` 在浏览器端把图片压到 2000px / 4.5 MiB base64 预算。
- `apps/server/src/workspaces/attachments.ts` 只校验 base64 大小和图片 magic；没有解码尺寸，也没有服务端重新编码。
- `ModelGateway` 只校验字节预算和图片数量，不校验宽高。

影响：

- 正常 UI 上传符合 2000px 约束；直接调用上传 API、脚本或其他客户端可以在字节预算内上传超过 2000px 的图片。
- 服务端声称的 cache-safe resize profile 实际依赖客户端自律。

建议：

- 在服务端解析 PNG/JPEG/GIF/WebP 头部尺寸，超过 2000px 拒绝，或引入受控的服务端重编码。
- 如果短期只支持客户端压缩，在 API 文档和错误提示中明确这是客户端约束。

### 3.10 长任务缺少上下文保护、运行上限提示和失败重试

这是当前使用中最容易感知的问题：任务一旦运行时间变长，可能出现“执行失败”且没有可操作的恢复入口。

证据：

- `apps/server/src/sessions/native-runtime.ts` 只在一次 run 开始时调用 `buildContext()`；`runNativeLoop` 后续轮次持续追加工具调用和结果，但不会在每轮请求前重新做预算/压缩。
- `packages/kernel/src/engine/loop.ts` 的 `MAX_TURNS = 24`。超过上限时循环直接返回 messages，没有抛出明确的“轮次耗尽”错误，也没有 UI 提示。
- `packages/kernel-adapters/src/model/errors.ts` 把 `context_length` 分类为不可重试；因此工具结果把上下文撑爆后，长任务会直接失败。
- `packages/kernel/src/engine/loop.ts` 的 `streamTurn()` 只在“尚未向 UI 发出任何 delta”时重试。已经输出部分文本后发生网络错误不会重试，也没有从部分结果继续的机制。
- `apps/web/src/features/chat/ChatPage.tsx` 只对 `status === "interrupted"` 显示“继续”；`status === "error"` 只显示错误文本，没有重试按钮或继续入口。
- `apps/server/src/sessions/coordinator.ts` 的 `resume()` 只接受 `interrupted`，不接受 `error`。
- 没有统一的单次 run watchdog、单工具 deadline 或卡住检测；`read`/`grep`/MCP 调用可以长时间占用主进程。
- 没有在失败时持久化“可安全重试”的检查点；重发用户消息可能重复执行已完成的写操作。

影响：

- 长任务更容易在工具循环中撞上下文窗口，最终以原始 provider 错误结束。
- 24 轮上限是静默结束，用户可能只看到空回复或半截结果。
- 失败后只能手动重新发消息，无法区分“可安全续跑”和“必须人工检查”的失败。
- 部分流式输出后的网络错误无法恢复，长回答需要从头再来。

建议：见 `docs/build/fix-plan-2026-11-07.md` 的阶段 1。

## 4. P2：简化实现，不应宣传为完整能力

### 4.1 MCP 只实现了 tools 子集

- 只映射 `listTools` / `callTool`，没有 resources、prompts、sampling、roots、elicitation。
- OAuth 只有 `client_credentials`，没有交互式 authorization_code 回调；token 只在内存。
- MCP 连接在 runtime 创建时建立；server 断开后没有自动重连/退避。
- 项目 MCP 的信任问题见 P0。

结论：可以作为“工具型 MCP 客户端”发布，不能宣传为完整 MCP host。

### 4.2 应用插件是受限声明式数据层

- 字段只有 text/number/date/boolean/select；视图只有 table/board。
- 不支持字段迁移；更新时字段 ID、类型、必填状态、选项必须完全不变。
- 记录存 JSON 文件，单工作区 4 MB / 5000 条上限。
- 没有导入/导出、市场、权限、审计或远程安装。

结论：适合作为轻量本地插件原型，不是完整插件平台。

### 4.3 浏览器工具是受控页面操作器

- 依赖本机 Edge/Chrome 或 Playwright Chromium；目标机器没有浏览器时不可用。
- 禁止下载；没有文件上传、权限/证书处理、持久化 profile。
- 允许任意 HTTP/HTTPS（除工作台自身），可访问 localhost、内网和云元数据地址。
- 浏览器截图目前不会作为图片进入模型（见 3.4）。

结论：适合网页调试和手动共享页面，不是隔离的浏览环境，也不是完整 E2E 浏览器。

### 4.4 上下文压缩与事件存储

- token 估算是启发式，不保证与供应商 tokenizer 一致。
- 压缩基座保存在 runtime 内存；重启后重新计算。
- `kernel_branches` 表保留但未使用。
- 事件日志没有保留期/分区/自动清理；`compact` 只做 SQLite VACUUM。
- 没有自动备份/恢复 UI。

结论：短会话和中等项目可用；长期运行、大仓库和审计型使用需要补数据生命周期管理。

### 4.5 开发 harness 能力缺口

当前产品有会话、文件编辑、bash、grep/find/ls、Git、浏览器、MCP、审批和模型选择，但作为“开发用 harness”还缺：

- LSP/诊断/类型检查集成。
- 测试运行器和测试结果 UI。
- 代码库索引/语义检索；目前只有线性 grep/find，且 `read` 有 1 MB 限制。
- 终端 UI 和 PTY；只有一次性的 `bash` 工具。
- 子智能体/任务分解；`/settings/subagents` 只有空路由。
- 包管理 UI；`/settings/packages` 只有空路由。
- 变更集/hunk 级审批；当前按工具调用整体批准。
- 崩溃后恢复未完成工具副作用；重启只把运行中工具标记失败。
- 可配置工具超时/取消；read/grep/find/MCP 没有统一 deadline。

### 4.6 桌面分发

- 没有代码签名；Windows SmartScreen 会警告。
- 没有联网自动更新；只能手动安装新包。
- 仅支持 Windows x64；macOS/Linux 不在当前路线图内。
- 安装包保留了源码和运行时，体积较大；这是当前设计取舍，不是缺陷，但需要明确。

## 5. 安全边界总结

当前安全模型是“本机单用户 + 审批”，不是多租户或 OS 沙箱：

- 服务只监听 `127.0.0.1`，校验 Host/Origin/同源；没有访问令牌。能控制本机进程的攻击者可以控制服务。
- 文件 API 检查授权根、真实路径、符号链接和私有路径；但存在本地 TOCTOU 风险，代码注释已承认不是沙箱。
- `bash` 以当前 Windows 用户权限执行，cwd 限制可被命令自身绕过；审批是唯一边界。
- 沙箱只限制 codemode 脚本的 CPU/内存/输出，不限制 host 工具权限。
- 浏览器允许访问内网和 localhost HTTP/HTTPS。
- 项目 MCP 自动信任和 MCP `readOnlyHint` 是当前最需要修的两处边界缺口。

**不要**把当前服务绑定到公网，也不要把它当作多用户隔离环境。

## 6. 建议发布门禁

在公开稳定版之前至少完成：

1. 修复 P0 的 MCP 信任、`readOnlyHint` 和 `auto` 权限策略，并增加回归测试。
2. 修复插件默认路径；删除或恢复远程 SSH UI；修复大文件 `read`/`grep`。
3. 决定工具图片是否进入模型；如果不做，修正工具描述。
4. 重写 CI 为当前 1.2.x 流程，并在干净 checkout 上跑 `build:offline + check + test.sh`。
5. 在干净 Windows 用户配置中跑通安装/升级/降级/卸载，统一快捷方式和版本规则。
6. 至少用两个真实 provider 验证流式、工具、图片、缓存、压缩和中断。
7. 明确发布定位：内部 alpha、受邀 beta 或稳定版；不同定位对应不同的 P0/P1 门槛。

## 7. 本次未覆盖

- 没有做渗透测试、模糊测试或真实恶意 MCP/模型供应商测试。
- 没有重跑桌面安装包；桌面结论来自代码和既有发布文档。
- 没有验证非 Windows 平台；当前产品明确不支持。
- 没有验证所有模型供应商；模型层主要依赖既有单测和目录数据。
