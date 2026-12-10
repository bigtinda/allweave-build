# 外部组件台账与接入维护

维护基线：2026-11-18。**本文件是项目外部接入组件的唯一维护台账**，统一维护已接入组件、绘图接入计划、外围替换评估、许可证与版本更新记录。原绘图、外围评估及前端开源集成文档只保留跳转入口；[插件市场说明](./PLUGIN-MARKETPLACE.md)继续介绍操作方法，不再维护独立的版本与接入计划。

初次汇总只改文档；后续更新已实施 C01/C02，详见下方当前状态与统一更新记录。绘图尚未实施，未创建定时任务。原文档的上游观察值与测试结果按日期保留，本次未重新查询全部上游或重跑这些测试。

- [维护规则与状态](#maintenance)
- [已接入能力与插件生态](#adopted)
- [全部 npm 依赖](#npm-inventory)
- [非 npm 依赖、外部服务与维护工具](#external-runtime)
- [绘图接入计划 D01–D02](#drawing)
- [外围组件评估 C01–C09](#peripheral)
- [候选上游核查基线](#candidate-baseline)
- [统一更新记录与验收](#updates)

<a id="maintenance"></a>
## 维护规则与状态

所有产品内接入、构建/测试依赖、协议 SDK、系统工具、外部数据源及候选替换，都在本文件登记。二进制、字体、图标等若取自外部，也必须登记来源、版本/提交、许可证和分发位置；自有品牌资产不冒充第三方组件。

状态统一使用：**已接入**（有代码接入）、**已声明**（依赖声明可核对，未单独验证产品入口）、**已选定待实施**（用户选定但没有接入）、**评估候选**（采用条件尚待满足）、**暂停/否决**或**已移除**。安装了 SDK 不等于启用了它支持的所有服务；历史验证通过也不等于未来版本自动通过。

责任按代码归属划分：Web 维护界面/资源，Server 与 Adapters 维护本机接口和 MCP，Model 维护供应商与传输，Sandbox 维护 WASM，desktop 维护桌面交付，根维护者负责工具链、锁文件和 CI。具体变更的实施者同时更新本条目和末尾记录，无须建立额外维护服务。

新增/采用/升级/移除时，在同一变更中更新：编号、状态、上游 URL、精确版本或提交、代码/声明位置、用途、运行环境、完整许可证与通知、已知限制、验证结果、更新来源、下次复核条件。[根 AGENTS.md](../AGENTS.md) 已加入统一维护规则，后续组件变更必须同步本台账。声明和锁文件决定实际版本，本台账记录决策；二者不一致时先核实再更新，不能用修改文字代替升级。

默认每月复核已用组件及 P1/P2 候选，下一次建议为 2026-12；P3 按需求触发。安全公告、停止维护、运行时/协议破坏性变更提前复核。这是人工维护建议，尚未配置 Renovate 或定时自动化。各 npm 包行的上游仓库是版本和公告入口；候选、协议和非 npm 工具的入口另列于对应条目。

产品保持本地工作区、单进程内核和按需加载。会话状态机、任务范围、执行循环、审批和持久化协议由本项目负责；不为外围替换加入 Agent SDK、工作流引擎、DI/ORM、通用事件总线、远程工作区、新 CLI 或额外意图分类模型。普通“你好”按[任务范围规则](./TASK-SCOPE.md)直接回复，不因某个组件可用就自动建项目或调工具。

### 本轮成熟度筛选与实施状态（2026-11-18）

按用户新要求，替换必须采用完整、可安装的开源项目，具备源码、明确许可、使用文档、测试与正式发布；排除示例、半成品和低 Star 项目。本轮以至少 1,000 Star 为保守筛选门槛，这是实施判断，不是用户指定的精确数值，也不把 Star 当作质量证明。GitHub 数字为当天页面近似显示值，后续采用前重新核查。通过筛选仍须满足本地功能、运行时与性能条件。

| 项目 | 当日 Star | 完整性证据 / 版本 | 当前决定 |
| --- | --- | --- | --- |
| [jsdiff](https://github.com/kpdecker/jsdiff) | 约 9.2k | 完整 diff/patch 库，含 test、test-d、文档与 BSD-3-Clause；npm 正式版 9.0.0 | C01 已接入 |
| [MUI](https://github.com/mui/material-ui) | 约 99.4k | 完整 React 组件项目、源码、测试、文档与 MIT；复用已固定的 7.3.2 | C02 已接入 |
| [SVG Maker Ink](https://github.com/YouvenZ/svg_maker_ink) | 8 | Inkscape Python 扩展，社区规模未达本轮保守要求 | D01 暂停，不安装；保留原方案供未来复核 |
| [Excalidraw](https://github.com/excalidraw/excalidraw) | 约 135.9k | 完整白板项目、官方 React 组件、文档和 MIT | D02 保留待实施，属于新增绘图能力 |

C03 暂缓：需覆盖模型与 MCP 秘密的凭据迁移、桌面主进程通信和恢复验证，不作为局部替换。C04 暂缓：候选 Node >=22.22 与当前最低 22.19 声明不一致。C05 暂缓：尚无长会话性能基线，虚拟化会影响全文查找和选择复制。C06 暂缓：需要仓库维护环境配置及权限，尚未部署机器人。C07 保留现有 PDF 预览，待统一搜索/分页需求验证后接入。C08/C09 分别涉及新增交互 PTY 和整套自动更新交付，不在本次局部替换中扩展产品行为。未实际采用的条目不得标记已通过版本、Star 或运行验收。

<a id="adopted"></a>
## 已接入能力与插件生态

### 产品内接入

| 能力 | 状态 / 当前组件 | 代码入口与维护重点 |
| --- | --- | --- |
| 审批差异计算 | 已接入 jsdiff / diff 9.0.0 | [diffs.ts](../apps/server/src/sessions/diffs.ts)；有界 Myers 差异、片段审批与显式回退 |
| 弹窗与浮层 | 已接入 MUI 7.3.2 的 Modal、Popover、Tooltip | [ui.tsx](../apps/web/src/components/ui.tsx)；焦点循环、恢复、层级与定位 |
| 搜索与命令发现 | 已接入 Fuse.js 7.5.0 | [fuzzy-search.ts](../apps/web/src/services/fuzzy-search.ts)；会话/命令相关度，文件搜索保持工作区语义 |
| 后台任务日志 | 已接入 Anser 2.3.5 | [terminal-output.ts](../apps/web/src/services/terminal-output.ts)；ANSI 转文本与样式，不提供 PTY |
| 编辑器与差异展示 | 已接入 Monaco 0.52.2、React 适配 4.7.0 | 跟踪 worker、本地资源路径、React/Electron 兼容，保留本项目审批规则 |
| LSP | 已接入官方 vscode-languageserver-protocol 3.18.5 | [lsp.ts](../apps/server/src/lsp.ts)；官方 reader/writer/connection，进程生命周期和权限仍由项目维护 |
| 浏览器驱动 | 已接入 playwright-core 1.64.0 | [browser.ts](../apps/server/src/browser.ts)；本机 Edge/Chrome 兼容与授权，默认不下载浏览器 |
| 本机服务与前端状态 | 已接入 Fastify、TanStack Query、Zustand | 版本见 npm 表，保持 HTTP、服务端数据缓存与前端状态边界 |
| 模型传输 | 已接入 Model 层及各供应商 SDK | 版本见 npm 表；凭据、流式、用量、代理与模型目录统一维护 |
| Pi 内核 | 已接入 `pi-agent-core@1.8.0` + `pi-ai@1.8.0`；vendor 基线 `v1.8.0` | [loop.ts](../packages/kernel/src/engine/loop.ts) 适配 `runAgentLoop`；[vendor/pi-main](../vendor/pi-main)、[基线](../docs/pi/pi-baseline.json)；`pi:check`/`pi:verify`/`pi:vendor` 与每日 `pi-upstream` 工作流，流程见 [Pi 上游跟进](../docs/PI-UPSTREAM.md) |
| 工具沙箱 | 已接入 quickjs-wasi 3.6.2 | [sandbox](../packages/sandbox/README.md)；跟踪 WASM 加载、超时和资源上限，不增加独立服务 |
| 桌面宿主 | 已接入 Electron 45.2.1 | [桌面交付说明](../desktop/README.md)；Chromium/Node、打包和安装数据保留一起验证 |

### P01–P04：插件生态

| 编号 | 外部接入 | 状态与实现 | 上游 / 更新重点 |
| --- | --- | --- | --- |
| P01 | MCP Registry | 已接入；[registry.ts](../apps/server/src/marketplace/registry.ts)，npm/stdio 与 HTTPS streamable-http | [官方 Registry](https://github.com/modelcontextprotocol/registry)；API、分页、schema、包与配置变量 |
| P02 | GitHub Skills | 已接入；[github-skills.ts](../apps/server/src/marketplace/github-skills.ts)，公开仓库技能固定到提交 SHA | [GitHub REST API](https://docs.github.com/en/rest)；SKILL.md 解析、下载边界、API 限流和上游许可证 |
| P03 | MCP Apps | 已接入；[apps.ts](../apps/server/src/marketplace/apps.ts)，官方 ext-apps 2.0.4，独立 mcp-app.html | [ext-apps](https://github.com/modelcontextprotocol/ext-apps)；协议能力、双 iframe 隔离、CSP、工具回调确认 |
| P04 | MCP Bundles | 已接入；[bundles.ts](../apps/server/src/marketplace/bundles.ts)，fflate 0.8.3，manifest 0.1–0.4 | [MCPB manifest](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md)；平台覆盖、变量、ZIP 边界、许可与签名能力 |

共同协议依赖为 Adapters 的官方 @modelcontextprotocol/client 2.4.0。MCP Apps SDK 只放在独立页面，主聊天入口不加载其代码，内核未新增运行时依赖。Web zod 4.6.7 用于前端依赖链，Server zod 4.1.11 单独维护。安装、更新预览、启停、卸载、运行环境和当前能力限制统一见[操作说明](./PLUGIN-MARKETPLACE.md)。

本台账记录产品的接入层。用户通过市场安装的每一个 MCP、Skill 或 Bundle 实例，以本机数据目录 marketplace/installed.json、对应 mcp.json 与安装包内通知为准；记录来源仓库/接口、精确包版本或提交、用户选择的配置和更新结果，不把真实密钥或个人安装目录抄进仓库文档。导入 Skill 不等于自动安装其依赖，导入 Bundle 不等于验证发布者签名；运行前仍受原有授权与信任约束。

### 搜索和日志的保留行为

#### 搜索

原实现仅匹配连续子串，例如拼错 `Authentication` 就找不到会话。Fuse.js 按相关度排列结果，容忍少量拼写错误，支持中文、大小写与重音符号归一化。会话标题权重高于模型名称，命令同时搜索中文标题与英文工具/设置名称。

使用 `fuse.js/basic`，不加载高级查询和 worker 功能。会话索引仅在会话列表更新时重建；命令索引复用。空查询仍显示最近会话和原有命令列表；文件名与内容搜索继续使用工作区接口。模糊匹配仅用于会话和命令，不会修改文件搜索语义。

#### 终端日志

原实现逐行解析少量颜色码，跨行会丢失颜色，单独的颜色/粗体重置也不完整。Anser 解析完整累计缓冲区，支持样式组合、独立重置、256 色和 RGB 真彩色。系统前景色映射到工作台调色板，确保浅色背景下可读。输出变化时才重新解析。

只使用 JSON 解析接口，由 React 创建文本节点与样式，不使用库的 HTML 输出或自动链接。OSC 控制信息隐藏；不完整的颜色序列等待后续输出补齐。这里仍是后台任务日志视图，不模拟可交互终端或光标位置。

<a id="npm-inventory"></a>
## npm 依赖总表

来源：根、8 个工作区及 `apps/mobile` 的 package.json，共 10 份声明；63 个外部包名，包含开发工具和根 override。版本为项目**声明值**，不代表本次升级或重新验证了运行行为。全部直接外部声明目前固定精确版本；内部 `@allweave/*` 属于本项目，不计入外部组件。

本表默认状态为“已声明”，产品入口已核实的组件另列在“已接入能力”中。表中“开发”来自 devDependencies 声明；Electron 实际随桌面产品分发，不能因此从运行时维护中排除。许可栏取本地锁文件/包元数据，只作为索引；完整 LICENSE/NOTICE 的适用条款优先。N 编号用于本次登记，后续保留已有编号，新组件追加，删除的组件标记“已移除”并保留记录。

| 编号 | 包 / 上游 | 声明版本 | 声明位置 | 用途与维护重点 | 许可元数据 |
| --- | --- | --- | --- | --- | --- |
| N01 | [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) | `0.129.0` | [Model](../packages/model/package.json) | Anthropic 模型 transport | MIT |
| N02 | [@aws-sdk/client-bedrock-runtime](https://github.com/aws/aws-sdk-js-v3) | `3.1127.0` | [Model](../packages/model/package.json) | Amazon Bedrock 模型 transport | Apache-2.0 |
| N03 | [@biomejs/biome](https://github.com/biomejs/biome) | `2.3.5` | [根](../package.json)（开发） | 格式与静态检查 | MIT OR Apache-2.0 |
| N04 | [@electron/packager](https://github.com/electron/packager) | `20.3.0` | [根](../package.json)（开发） | 桌面打包工具；不是自动更新器 | BSD-2-Clause |
| N05 | [@emotion/react](https://github.com/emotion-js/emotion/tree/main/packages/react) | `11.14.0` | [Web](../apps/web/package.json) | React 样式与 MUI 基础 | MIT |
| N06 | [@emotion/styled](https://github.com/emotion-js/emotion/tree/main/packages/styled) | `11.14.1` | [Web](../apps/web/package.json) | MUI 样式组件 | MIT |
| N07 | [@fastify/static](https://github.com/fastify/fastify-static) | `10.1.5` | [Server](../apps/server/package.json) | 本机静态文件服务 | MIT |
| N08 | [@fastify/websocket](https://github.com/fastify/fastify-websocket) | `11.2.0` | [Server](../apps/server/package.json) | 会话 WebSocket transport | MIT |
| N09 | [@google/genai](https://github.com/googleapis/js-genai) | `2.21.0` | [Model](../packages/model/package.json) | Google Gemini / Vertex 模型 transport | Apache-2.0 |
| N10 | [@modelcontextprotocol/client](https://github.com/modelcontextprotocol/typescript-sdk) | `2.4.0` | [Adapters](../packages/kernel-adapters/package.json) | 官方 MCP 客户端；完整许可见下文 | Apache-2.0 |
| N11 | [@modelcontextprotocol/ext-apps](https://github.com/modelcontextprotocol/ext-apps) | `2.0.4` | [Web](../apps/web/package.json) | MCP Apps 独立宿主页面；完整许可见下文 | MIT |
| N12 | [@monaco-editor/react](https://github.com/suren-atoyan/monaco-react) | `4.7.0` | [Web](../apps/web/package.json) | Monaco 的 React 适配 | MIT |
| N13 | [@mui/material](https://github.com/mui/material-ui) | `7.3.2` | [Web](../apps/web/package.json) | 现有 UI 组件；C02 已用于弹窗、浮层和提示 | MIT |
| N14 | [@smithy/node-http-handler](https://github.com/smithy-lang/smithy-typescript) | `4.12.1` | [Model](../packages/model/package.json) | AWS HTTP 传输与代理 | Apache-2.0 |
| N15 | [@tanstack/react-query](https://github.com/TanStack/query) | `5.90.2` | [Web](../apps/web/package.json) | 前端服务端数据缓存 | MIT |
| N16 | [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) | `22.19.19` | [根](../package.json)（开发）、[Model](../packages/model/package.json)（开发）、[Telemetry](../packages/telemetry/package.json)（开发） | Node API 类型；不决定实际 Node 版本 | MIT |
| N17 | [@types/react](https://github.com/DefinitelyTyped/DefinitelyTyped) | `19.1.13` | [Web](../apps/web/package.json)（开发） | React 类型 | MIT |
| N18 | [@types/react-dom](https://github.com/DefinitelyTyped/DefinitelyTyped) | `19.1.9` | [Web](../apps/web/package.json)（开发） | React DOM 类型 | MIT |
| N19 | [@types/ws](https://github.com/DefinitelyTyped/DefinitelyTyped) | `8.18.1` | [Server](../apps/server/package.json)（开发） | WebSocket 类型 | MIT |
| N20 | [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) | `5.0.3` | [Web](../apps/web/package.json)（开发） | React 构建适配 | MIT |
| N21 | [anser](https://github.com/IonicaBizau/anser) | `2.3.5` | [Web](../apps/web/package.json) | 终端与后台任务 ANSI 日志解析 | MIT |
| N22 | [canvas](https://github.com/Automattic/node-canvas) | `3.2.3` | [Model](../packages/model/package.json)（开发） | 模型包开发/测试图像工具；原生构建兼容性需复核 | MIT |
| N23 | [electron](https://github.com/electron/electron) | `45.2.1` | [根](../package.json)（开发） | 桌面运行时，虽列 devDependencies 但随产品分发 | MIT |
| N24 | [esbuild](https://github.com/evanw/esbuild) | `0.28.2` | [根](../package.json)（开发） | 源码打包 | MIT |
| N25 | [fastify](https://github.com/fastify/fastify) | `5.12.5` | [Server](../apps/server/package.json) | 本机 HTTP 服务 | MIT |
| N26 | [fflate](https://github.com/101arrowz/fflate) | `0.8.3` | [Server](../apps/server/package.json) | MCP Bundle ZIP 解压 | MIT |
| N27 | [fuse.js](https://github.com/krisk/Fuse) | `7.5.0` | [Web](../apps/web/package.json) | 会话与命令模糊搜索 | Apache-2.0 |
| N28 | [highlight.js](https://github.com/highlightjs/highlight.js) | `11.11.1` | [Web](../apps/web/package.json) | 代码高亮语言与主题 | BSD-3-Clause |
| N29 | [http-proxy-agent](https://github.com/TooTallNate/proxy-agents) | `9.1.0` | [Model](../packages/model/package.json) | HTTP 代理 | MIT |
| N30 | [https-proxy-agent](https://github.com/TooTallNate/proxy-agents) | `9.1.0` | [Model](../packages/model/package.json) | HTTPS 代理 | MIT |
| N31 | [husky](https://github.com/typicode/husky) | `9.1.7` | [根](../package.json)（开发） | Git hooks | MIT |
| N32 | [lucide-react](https://github.com/lucide-icons/lucide) | `0.544.0` | [Web](../apps/web/package.json) | 界面图标；同时保留适用图标通知 | ISC |
| N33 | [monaco-editor](https://github.com/microsoft/monaco-editor) | `0.52.2` | [Web](../apps/web/package.json) | 源码编辑器与差异展示 | MIT |
| N34 | [openai](https://github.com/openai/openai-node) | `7.19.0` | [Model](../packages/model/package.json) | OpenAI 与兼容接口 transport | Apache-2.0 |
| N35 | [partial-json](https://github.com/promplate/partial-json-parser-js) | `0.1.7` | [Model](../packages/model/package.json) | 流式不完整 JSON 解析 | MIT |
| N36 | [playwright-core](https://github.com/microsoft/playwright) | `1.64.0` | [Server](../apps/server/package.json) | 浏览器驱动；保持无默认浏览器下载 | Apache-2.0 |
| N37 | [pnpm](https://github.com/pnpm/pnpm) | `11.15.1` | [根](../package.json)（开发） | 仓库维护工具声明 | MIT |
| N38 | [protobufjs](https://github.com/protobufjs/protobuf.js) | `7.6.6` | [根](../package.json)（override） | 根 overrides 约束间接依赖；不是新增直接运行时接入 | BSD-3-Clause |
| N39 | [quickjs-wasi](https://github.com/vercel-labs/quickjs-wasi) | `3.6.2` | [Sandbox](../packages/sandbox/package.json) | 进程内工具沙箱的 WASM 引擎 | MIT |
| N40 | [react](https://github.com/facebook/react) | `19.1.1` | [Web](../apps/web/package.json) | 界面运行时 | MIT |
| N41 | [react-dom](https://github.com/facebook/react) | `19.1.1` | [Web](../apps/web/package.json) | DOM 渲染 | MIT |
| N42 | [react-markdown](https://github.com/remarkjs/react-markdown) | `10.1.0` | [Web](../apps/web/package.json) | 消息 Markdown 展示 | MIT |
| N43 | [react-router-dom](https://github.com/remix-run/react-router) | `7.18.4` | [Web](../apps/web/package.json) | 工作台路由 | MIT |
| N44 | [rehype-highlight](https://github.com/rehypejs/rehype-highlight) | `7.0.2` | [Web](../apps/web/package.json) | Markdown 代码高亮桥接 | MIT |
| N45 | [remark-gfm](https://github.com/remarkjs/remark-gfm) | `4.0.1` | [Web](../apps/web/package.json) | Markdown 表格等 GFM 语法 | MIT |
| N46 | [shx](https://github.com/shelljs/shx) | `0.3.4` | [Sandbox](../packages/sandbox/package.json)（开发） | 维护脚本跨平台文件操作 | MIT |
| N47 | [typebox](https://github.com/sinclairzx81/typebox) | `1.3.27` | [Server](../apps/server/package.json)、[Adapters](../packages/kernel-adapters/package.json)、[Model](../packages/model/package.json) | 模型、工具与服务端结构 schema | MIT |
| N48 | [typescript](https://github.com/microsoft/TypeScript) | `7.0.2` | [根](../package.json)（开发）、[Web](../apps/web/package.json)（开发） | 类型检查与桌面编译 | Apache-2.0 |
| N49 | [vite](https://github.com/vitejs/vite) | `7.3.7` | [Web](../apps/web/package.json)（开发） | 开发服务与前端构建 | MIT |
| N50 | [vitest](https://github.com/vitest-dev/vitest) | `4.1.11` | [Model](../packages/model/package.json)（开发）、[Sandbox](../packages/sandbox/package.json)（开发）、[Telemetry](../packages/telemetry/package.json)（开发） | 包级定向测试框架 | MIT |
| N51 | [vscode-languageserver-protocol](https://github.com/Microsoft/vscode-languageserver-node) | `3.18.5` | [Server](../apps/server/package.json) | 官方 LSP reader/writer/connection | MIT |
| N52 | [yaml](https://github.com/eemeli/yaml) | `2.9.0` | [根](../package.json)（开发） | 维护脚本 YAML 解析 | ISC |
| N53 | [zod](https://github.com/colinhacks/zod) | `4.6.7` / `4.1.11` | [Web](../apps/web/package.json)、[Server](../apps/server/package.json) | Web / Server schema；两个版本分别维护 | MIT |
| N54 | [zustand](https://github.com/pmndrs/zustand) | `5.0.8` | [Web](../apps/web/package.json) | 工作台前端状态 | MIT |

| N55 | [diff](https://github.com/kpdecker/jsdiff) | `9.0.0` | [Server](../apps/server/package.json) | C01 审批差异计算；无外部运行时依赖 | BSD-3-Clause |
| N56 | [@earendil-works/pi-agent-core](https://github.com/earendil-works/pi) | `1.8.0` | [Kernel](../packages/kernel/package.json) | Pi agent loop、轮次与工具调度；源码基线在 `vendor/pi-main` | MIT |
| N57 | [@earendil-works/pi-ai](https://github.com/earendil-works/pi) | `1.8.0` | [Kernel](../packages/kernel/package.json) | Pi 消息、事件流类型与 `AssistantMessageEventStream`；不使用其供应商 transport | MIT |
| N58 | [qrcode](https://github.com/soldair/node-qrcode) | `1.5.4` | [Web](../apps/web/package.json) | 手机配对链接二维码；只在设置页生成 data URL | MIT |
| N59 | [@types/qrcode](https://github.com/DefinitelyTyped/DefinitelyTyped) | `1.5.6` | [Web](../apps/web/package.json)（开发） | qrcode 类型声明 | MIT |
| N60 | [@capacitor/core](https://github.com/ionic-team/capacitor) | `9.1.1` | [Mobile](../apps/mobile/package.json) | Android WebView 壳的运行时桥接 | MIT |
| N61 | [@capacitor/android](https://github.com/ionic-team/capacitor) | `9.1.1` | [Mobile](../apps/mobile/package.json) | Android 原生工程模板与 WebView 集成 | MIT |
| N62 | [@capacitor/cli](https://github.com/ionic-team/capacitor) | `9.1.1` | [Mobile](../apps/mobile/package.json)（开发） | 生成和同步 Android 工程 | MIT |
| N63 | [@capacitor/barcode-scanner](https://github.com/ionic-team/capacitor-barcode-scanner) | `4.0.1` | [Mobile](../apps/mobile/package.json) | Android 二维码扫描；Capacitor 9 官方插件 | MIT |

间接依赖不另抄一份容易失真的版本表：根 [package-lock.json](../package-lock.json) 是逐路径版本、来源与 integrity 的完整机器清单，本次包含 621 个 node_modules 路径条目，含嵌套/重复版本，并非相同数量的独立项目。更新任何直接组件时须审查其完整依赖树；发现需要单独跟踪的间接依赖时在本台账追加条目。protobufjs 已单列根 override；涉及 undici 时先读目标版本发布说明。不得手工修改锁文件中的版本或 integrity。

packages/kernel 直接依赖内部 protocol、`@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai`；后两者固定为 vendor 基线版本，由 `scripts/check-kernel-boundaries.mjs` 限制为仅内核可导入。packages/protocol 没有外部直接依赖，Telemetry 目前只有外部开发依赖。现有边界继续保留。Web 的 zod 4.6.7 和 Server 的 4.1.11 同时登记，不在文档合并时顺带统一版本。

<a id="external-runtime"></a>
## 非 npm 依赖、外部服务与维护工具

以下对象也属于维护范围；“系统提供”“按配置使用”不代表本次已经在目标机器安装或验证。更新时记录实际版本/提交/来源，不能把开发机版本当作所有发行包版本。

| 编号 | 对象与状态 | 本地证据 / 上游 | 版本、许可与跟进要求 |
| --- | --- | --- | --- |
| X01 | Node.js / npm：已使用的运行环境 | [根声明](../package.json)、[desktop/stage-runtime.ps1](../desktop/stage-runtime.ps1)、[Node Releases](https://nodejs.org/en/about/previous-releases) | 最低声明 Node >=22.19.0；CI 指定 22 主版本。桌面服务复用 Electron 自带 Node/npm，实际版本随打包运行时核验；保留 Node/npm 及内嵌组件许可 |
| X02 | SQLite：Node 内置，不引入 ORM | [存储层](../packages/kernel/src)、[Node sqlite 文档](https://nodejs.org/api/sqlite.html) | API 与 SQLite 版本随实际 Node 运行时跟踪；完整构建通知随 Node 分发保留 |
| X03 | NSIS：构建时外部工具，已使用 | [build-installer.ps1](../desktop/build-installer.ps1)、[NSIS](https://nsis.sourceforge.io/) | 当前要求 NSIS 3，精确编译器版本未在声明中固定；发布时登记实际版本、插件与完整许可，不能仅记录产品 EXE 版本 |
| X04 | Git：按本机环境使用 | [工作区实现](../apps/server/src/workspaces)、[Git for Windows](https://gitforwindows.org/) | 不等于随产品分发 Git；运行时探测实际版本，处理未安装情况。若未来打包，复核 GPL-2.0 及随附组件通知 |
| X05 | Edge / Chrome：浏览器工具的本机环境 | [browser.ts](../apps/server/src/browser.ts)、[Playwright](https://github.com/microsoft/playwright/releases) | 与 playwright-core 的浏览器兼容一起验证；Electron 内嵌 Chromium 另随 Electron 跟踪，不能混为同一浏览器版本 |
| X06 | LSP 语言服务进程：按配置使用 | [lsp.ts](../apps/server/src/lsp.ts) | 协议库不包含所有语言服务。新增预设时逐项登记包/可执行来源、精确版本、运行时、许可证与启动授权 |
| X07 | Office 转 PDF：可选本机软件 | [office-preview.ts](../apps/server/src/workspaces/office-preview.ts) | Windows WPS / Microsoft Office；代码另有 LibreOffice 路径，不表示产品扩展平台承诺。实际安装版本、软件许可和转换质量单独验证；PDF.js 不能取代此路径 |
| X08 | 模型目录 / 定价数据：生成时外部来源 | [generate-models.ts](../packages/model/scripts/generate-models.ts)、[目录 manifest](../packages/model/src/providers/data/.manifest.json)、[models.dev](https://models.dev/)、[OpenRouter models](https://openrouter.ai/docs/api-reference/models/get-models)、[Vercel AI Gateway](https://vercel.com/docs/ai-gateway) | 跟踪各来源 schema、价格与能力字段、缓存/生成来源和数据许可/使用条款；只能改生成器并重新生成，不能手改 models.generated.ts；生成时间字段不能代替上游发行版本 |
| X09 | 模型供应商 / 自定义兼容接口：已接入适配，按用户配置启用 | [providers/all.ts](../packages/model/src/providers/all.ts)、[Model 文档](../packages/model/README.md) | 当前注册 42 个内置 provider 入口，名单见下文；逐个跟踪 API、认证、流式、模型能力和价格。SDK 的开源许可不代替供应商服务条款，不新增重复凭据层 |
| X10 | GitHub Actions：已在活动 workflow 使用 | [.github/workflows](../.github/workflows) | 当前外部 Action 精确提交见下表；更新提交时一起核对权限、运行时、发布说明和对应 LICENSE/NOTICE。archive 工作流仅为历史资料，恢复启用前重新登记 |
| X11 | 外部字体、图标、二进制与衍生代码 | [public/brand](../apps/web/public/brand)、[第三方通知](../apps/web/public/licenses)、[根 LICENSE](../LICENSE) | Lucide 在 npm 表；QuickJS WASM 在 Sandbox 条目。根 MIT 保留原作者通知。后续外部资源逐项追加来源、提交/版本、许可、分发位置；待核清来源的资源不得标记许可已完成 |
| X12 | Browser Use：可选 MCP 预设，未随包分发 | [mcp.routes.ts](../apps/server/src/transport/http/mcp.routes.ts)、[设置页](../apps/web/src/features/settings/SettingsView.tsx)、[浏览器集成说明](./BROWSER-INTEGRATIONS.md)、[上游](https://github.com/browser-use/browser-use) | 固定 `browser-use==1.0.12`（[tools/browser-use/requirements.txt](../tools/browser-use/requirements.txt)），由用户本机 `uvx --from browser-use==1.0.12 browser-use --cli-mcp` 启动；MIT。Python 运行时、`uv`、API Key 与云端浏览器均不在安装包内。服务端只保存固定 command/args，不接受调用方注入命令；Dependabot 跟进 PyPI，browser-upstream 工作流每日检查 |
| X13 | Lightpanda：内置无头抓取（Linux） | [headless.ts](../apps/server/src/headless.ts)、[fetch 脚本](../scripts/fetch-lightpanda.mjs)、[浏览器集成说明](./BROWSER-INTEGRATIONS.md)、[上游](https://github.com/lightpanda-io/browser) | 固定 `1.0.7`；**AGPL-3.0**，随 Linux 包分发未修改二进制，并携带完整许可、NOTICE 与源码 tag/书面提供承诺（`tools/lightpanda/`）。Windows/macOS 改用系统 Edge/Chrome 无头模式。只读工具 `web_fetch` 受浏览器域名策略约束；browser-upstream 每日检查 |
| X14 | OpenTunnel：远程访问中继与客户端 | [tunnel/service.ts](../apps/server/src/tunnel/service.ts)、[tunnel/worker.ts](../apps/server/src/tunnel/worker.ts)、[上游](https://github.com/anomalyco/opentunnel) | `@opentunnel/client` 0.7.0 + `effect` 4.2.1；MIT。盲 TLS 隧道，证书在主机本地终结；默认中继 `opentunnel.xyz`，可用 `ALLWEAVE_TUNNEL_API` 指向自建中继。只在启用互联网访问时由独立 sidecar 进程加载，不进入内核启动路径 |
| X15 | nfpm：构建 deb/rpm 的外部工具 | [build-linux-packages.mjs](../desktop/build-linux-packages.mjs)、[上游](https://github.com/goreleaser/nfpm) | 固定 `v2.49.1` 的 Linux x86_64 tar.gz 及 SHA-256（workflow 内校验），仅构建时使用；MIT |

当前内置 provider 入口（适配存在，不表示全部账户可用）：

`amazon-bedrock`、`ant-ling`、`anthropic`、`azure`、`baseten`、`cerebras`、`cloudflare-ai-gateway`、`cloudflare-workers-ai`、`deepseek`、`fireworks`、`github-copilot`、`google`、`google-vertex`、`groq`、`huggingface`、`kimi-coding`、`meta`、`minimax`、`minimax-cn`、`mistral`、`moonshotai`、`moonshotai-cn`、`nvidia`、`openai`、`openai-codex`、`opencode`、`opencode-go`、`openrouter`、`qwen-token-plan`、`qwen-token-plan-cn`、`qwen-token-plan-individual`、`radius`、`together`、`typesafe`、`vercel-ai-gateway`、`xai`、`xiaomi`、`xiaomi-token-plan-ams`、`xiaomi-token-plan-cn`、`xiaomi-token-plan-sgp`、`zai`、`zai-coding-cn`。

| 活动外部 Action | 固定提交 | 标签注释 / 更新来源 |
| --- | --- | --- |
| actions/checkout | `3d3c42e5aac5ba805825da76410c181273ba90b1` | v7.0.1；[Releases](https://github.com/actions/checkout/releases) |
| actions/setup-node | `820762786026740c76f36085b0efc47a31fe5020` | v7.0.0；[Releases](https://github.com/actions/setup-node/releases) |
| actions/github-script | `3a2844b7e9c422d3c10d287c895573f7108da1b3` | v9.0.0；[Releases](https://github.com/actions/github-script/releases) |

### 许可证与分发记录

Fuse.js、Anser、fflate、Zod 及 MCP 浏览器依赖的完整通知已在 apps/web/public/licenses/ 保留，随静态资源复制；这不等于所有产品依赖已完成完整分发审计。其余组件分发时须同时检查安装包实际携带的 LICENSE/NOTICE 和版权声明；仅写一个 SPDX 名称不能替代原文。

MCP client/ext-apps 本地包的许可证包含 MIT → Apache-2.0 过渡说明，部分原贡献仍适用 MIT；文档还涉及 CC-BY-4.0。npm 元数据中的单一 MIT/Apache 字段不完整，应保留 [client 原文](../apps/web/public/licenses/mcp-client-LICENSE.txt)、[ext-apps 原文](../apps/web/public/licenses/mcp-ext-apps-LICENSE.txt)及适用的传递依赖通知。

<a id="drawing"></a>
## 绘图接入计划 D01–D02

状态：D01 **暂停**（8 Star，未达本轮成熟度要求）；D02 **已选定待实施**。本台账不把方案记录当作已经安装、可运行或通过验收；安装版本/提交仍须在实施前核验。

### 目标与边界

复用当前会话在本项目中选择的模型、供应商配置和凭据，例如 DeepSeek V4.1 Flash，不新增生图模型 API Key，不要求用户在绘图组件中重复配置供应商。模型调用仍按已有供应商的 token 计费。

实现文本描述到图标、矢量插画、示意图和可编辑白板图。当前 DeepSeek 模型的图像能力是图片/文本输入、文本输出，因此采用“模型生成绘图代码或场景数据 → 本地渲染”的路径，不将该功能描述为照片或写实绘画生成。[DeepSeek 官方模型说明](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash)

绘图属于外围能力，保留现有单进程内核、任务范围判断、审批和工作区授权。不加入外部 Agent SDK、新 CLI 或远程工作区服务。

### D01：SVG Maker Ink

当前暂停接入；以下为暂停前的方案记录，不是安装指令。

上游：[YouvenZ/svg_maker_ink](https://github.com/YouvenZ/svg_maker_ink)。用途：文字生成 SVG、多方案预览、选择现有图形继续修改。上游声明 MIT 许可，支持自定义 OpenAI 兼容接口并列出 DeepSeek。[README](https://github.com/YouvenZ/svg_maker_ink/blob/main/README.md)、[许可证](https://github.com/YouvenZ/svg_maker_ink/blob/main/license)

接入要求：

- 复用上游的 SVG 生成、预览和细化流程，模型调用适配到项目已有运行时，避免复制一套凭据和模型选择设置。
- 上游本身是 Inkscape 的 Python 扩展，并非可以直接放入 React 的组件。先做最小接入验证，确认可复用模块和宿主边界；需要运行原版扩展时，将 Inkscape/Python 列为可选本机依赖，不静默安装、不随应用启动常驻。
- 如果原版扩展通过自定义兼容接口使用现有模型，可评估受限的本机模型桥接；它仅服务于已授权的绘图会话，不暴露凭据或通用无认证模型代理。宿主内适配与本机扩展方式中，以实际验证后依赖更少的一种作为默认，并记录最终选择。
- 保留上游代码来源、版本或提交和 MIT 通知。若适配工作已变成独立重写，应明确记录，不能把只参考了思路的实现标记为上游组件已经接入。

输出：可保存和继续修改的 SVG；需要位图时在本地导出 PNG。先提供单次生成、预览和用户指令修改，再评估多变体等附加功能。

验收：中文文字、透明背景、自定义尺寸、取消请求、模型错误、生成内容不合法、继续改图和 SVG/PNG 导出；只有用户明确要求保存时才写入授权目录。没有 Inkscape 的环境需明确展示支持范围，不能自动改走外部生图服务。

### D02：Excalidraw

上游：[excalidraw/excalidraw](https://github.com/excalidraw/excalidraw)。用途：手绘示意图、可编辑白板、图形和箭头布局，支持场景 JSON 及 SVG/PNG 导出。上游声明 MIT 许可。[README](https://github.com/excalidraw/excalidraw/blob/master/README.md)、[许可证](https://github.com/excalidraw/excalidraw/blob/master/LICENSE)

接入要求：

- 使用官方 `@excalidraw/excalidraw` 组件提供画布、交互编辑和导出，不重写画布基础能力。
- 当前会话模型生成受约束的场景数据，由本项目校验并转换为所选版本支持的元素结构；先支持文字、矩形、椭圆、线条、箭头及绑定关系，再扩展其他元素。
- 场景生成和修改仍使用项目现有模型入口；Excalidraw 在这里负责绘图编辑，不单独接入其托管 AI 服务、云端协作或其他模型供应商。
- 保存 `.excalidraw` 场景以便重新打开编辑，同时支持导出 SVG/PNG。修改图形时保留稳定元素 ID 和未被用户要求修改的内容。
- 在独立绘图入口按需加载，字体及静态资源随产品本地提供。实施前核验与 React 19、现有构建工具和桌面环境的兼容性，遵守项目禁止动态 import 的规则。

验收：从文字生成图、拖动编辑、文本修改、撤销重做、场景保存再打开、导出、离线渲染、窗口缩放及会话切换；验证箭头绑定与文字不因模型修改丢失。

### 共同流程

```text
用户明确要求绘图
  → 当前会话模型生成 SVG 或场景数据
  → 结构校验与内容检查
  → SVG Maker Ink 接入层 / Excalidraw 本地渲染
  → 预览及按用户指令修改
  → 保存场景或导出 SVG/PNG 到授权位置
```

普通问候、能力询问和已有任务中的简短确认继续遵守[任务范围规则](./TASK-SCOPE.md)。不因组件可用而自动建项目、生成文件、打开画布或委派子任务。简单绘图先采用一次模型生成和一次本地渲染；不默认并行生成多方案或开启无限自动修正。

模型凭据留在服务端或既有凭据层，不传入画布页面或生成的 SVG。生成内容不能执行脚本、事件处理器或加载未经允许的外部资源；限制画布尺寸、元素数量、文件大小和渲染时间。视觉复核作为后续可选能力，仅在当前模型支持图像输入且确有需求时使用。

### 绘图实施前核对

| 编号 | 状态 | 实施前确定的事项 | 上游更新来源 |
| --- | --- | --- | --- |
| D01 | 暂停，未达成熟度要求 | 固定提交/版本、Inkscape/Python 要求、宿主适配或受限本机桥接、许可保留 | [提交记录](https://github.com/YouvenZ/svg_maker_ink/commits/main/)、[README](https://github.com/YouvenZ/svg_maker_ink/blob/main/README.md) |
| D02 | 已选定，待实施 | 精确 npm 版本、React peer 依赖、元素结构、导出 API、字体与静态资源 | [Releases](https://github.com/excalidraw/excalidraw/releases)、[官方文档](https://docs.excalidraw.com/) |

实施时按 D01/D02 分别记录实际版本、修改位置、最小验证结果、启动和内存影响。测试使用假模型或固定响应，不为测试调用付费模型；代码修改后运行项目规定的类型检查和受影响测试。验证通过后再将状态改为“已接入”，更新本台账对应条目、npm/非 npm 清单和末尾统一记录。本轮未确定安装版本，不将仓库主分支直接作为生产依赖。

<a id="peripheral"></a>
## 外围组件评估 C01–C09

状态：**C01/C02 已接入；C03–C09 仍为评估候选**。范围限于界面、工作区辅助、桌面集成和仓库维护；成本为迁移判断，不是性能或工期承诺。原静态审查与来源按 2026-11-18 基线保留。

### 采用顺序

P1：优先做小范围验证；P2：满足明确触发条件后验证；P3：需要产品能力变化时再考虑。实际实施状态以本节和统一更新记录为准。

| 编号 | 优先级 | 当前外围实现 | 成熟方案 | 结论 / 采用条件 | 成本 |
| --- | --- | --- | --- | --- | --- |
| C01 | P1 | 审批中的自研行差异算法 | [jsdiff / npm `diff`](https://github.com/kpdecker/jsdiff) | 已采用 diff 9.0.0，保留审批与局部应用规则 | 中 |
| C02 | P1 | 自研 Modal、Popover、Tooltip | 已有的 [MUI](https://github.com/mui/material-ui) | 已复用 MUI 7.3.2 的焦点与浮层管理 | 低至中 |
| C03 | P1 | 桌面凭据的 JSON 文件存储 | Electron 内置 [safeStorage](https://github.com/electron/electron/blob/v45.2.1/docs/api/safe-storage.md) | 先验证桌面主进程与服务端之间的安全接入方式 | 中至高 |
| C04 | P2 | `fs.watch` 加自研去抖 | [Chokidar](https://github.com/paulmillr/chokidar) | 有跨平台漏报、原子保存问题时采用；先解决 Node 版本门槛 | 中 |
| C05 | P2 | 消息全部挂载、自研滚动跟随 | [TanStack Virtual](https://github.com/TanStack/virtual) | 长会话性能数据确认有收益后采用 | 中 |
| C06 | P2 | 人工跟踪依赖版本 | [Renovate](https://github.com/renovatebot/renovate) | 仅用于仓库维护，生成可审查升级 PR | 低至中 |
| C07 | P3 | 浏览器 iframe 展示 PDF | [PDF.js / `pdfjs-dist`](https://github.com/mozilla/pdf.js) | 需要统一页码、搜索、缩放等体验时采用 | 中 |
| C08 | P3 | 非交互命令输出面板 | [xterm.js](https://github.com/xtermjs/xterm.js) + [node-pty](https://github.com/microsoft/node-pty) | 只有明确需要交互终端时采用 | 高 |
| C09 | P3 | 手工下载 EXE 升级 | [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater) | 自动升级成为产品需求后，连同安装包元数据一起设计 | 高 |

### C01：审批差异计算

**已接入 diff@9.0.0**。本地位置：[diffs.ts](../apps/server/src/sessions/diffs.ts)。此前完整 LCS 表随两侧行数乘积增长，4000×4000 行时表分配约 61 MiB。现在使用官方 diffArrays 比较规范化的行数组，再转换为本项目 LineHunk；没有复制或自研 Myers 算法。

保留片段编号、选择应用、拒绝语义和预览规则。最多细分 20,000 行，编辑距离预算 2,000、算法 timeout 50 ms；这是库内检查预算，不是全流程的硬实时保证。超过行数或算法中止均回退为明确的整段替换，不会解释成没有改动。新库可能对重复行选择不同但等价的对齐，批准与实际写入仍使用同一份片段。

8 项差异定向测试及原生运行时的片段审批测试通过，包含空文件、重复/空行、CRLF、10,000 行稀疏修改和极端差异回退。单进程、本机 Node 26、4,000 行单处修改、7 次中位数：原 lineHunks 77.59 ms，现实现 0.57 ms；仅为该固定数据的比较，不推断其他场景。取消完整 LCS 表分配，尚未测量进程峰值内存。

来源：[正式包](https://www.npmjs.com/package/diff/v/9.0.0)、[发布说明](https://github.com/kpdecker/jsdiff/blob/master/release-notes.md)。未采用 10.0.0 prerelease。BSD 通知保留在 [diff-LICENSE.txt](../apps/web/public/licenses/diff-LICENSE.txt)。

### C02：弹窗和浮层

**已复用 MUI 7.3.2**。本地位置：[ui.tsx](../apps/web/src/components/ui.tsx)。Modal、Popover、Tooltip 分别使用官方同名组件，保留现有产品样式和调用参数；移除相应自研焦点、坐标、定时器及全局 Escape 管理。仅保留 ResizeObserver 通知官方浮层更新尺寸。

Modal 使用 MUI 的焦点约束、关闭后恢复及栈管理，并关联标题与描述。Popover 由 MUI 计算位置与窗口边界、处理点击外部关闭和 Escape。Tooltip 使用官方触发和定位。没有新增前端包或改变审批/安装确认流程；MUI 通过顶层子路径导入，实际首屏增量尚未做生产构建测量。

Edge 本机临时页面验证：Tab 焦点留在弹窗、嵌套 Escape 只关闭顶层、关闭恢复触发按钮、浮层 Escape、提示可见、点击遮罩关闭，未见页面运行错误。Monaco、MCP iframe 内部快捷键及辅助技术仍需后续专项验收。完整 MIT 通知保留在 [mui-LICENSE.txt](../apps/web/public/licenses/mui-LICENSE.txt)。

### C03：桌面凭据存储

本地位置：[model-runtime.ts](../apps/server/src/model-runtime.ts) 的 `FileCredentialStore`，以及 [desktop/main.ts](../desktop/src/main.ts)、[preload.ts](../desktop/src/preload.ts)。当前模型凭据以 JSON 写入 `auth.json`，采用串行与原子写入；文件权限设置不等于内容加密。

Electron 已是桌面依赖，优先评估其内置 `safeStorage`，无需另加凭据原生模块。当前固定版本 45.2.1 已有异步接口；同步接口已弃用，并计划在 46 移除，应从异步接口开始验证。Windows 使用系统 DPAPI；它不隔离同一登录用户下的所有其他程序。[固定版本 API 与平台边界](https://github.com/electron/electron/blob/v45.2.1/docs/api/safe-storage.md)

关键约束：本项目服务端运行在 Electron 启动的 Node 子进程中，不能在服务端直接调用主进程 API。应保留 `CredentialStore` 合同，在桌面层设计受限、可验证来源的通信；不向网页暴露通用解密接口，也不把 Electron 依赖引入内核。需要分别定义浏览器开发模式、环境变量凭据、备份恢复和机器/账号变化后的行为。

验收：首次迁移、重启、OAuth 刷新并发、系统密钥暂不可用和升级恢复；未验证成功前不删除原凭据。不应只处理模型 Key 而忽略 MCP OAuth、服务 Header 和 Bundle 配置中的秘密。Linux 密钥后端可用性须单独验证，不能默认为所有平台具有相同保护。基线测试：[model-runtime.test.ts](../apps/server/test/model-runtime.test.ts)。

### C04：工作区文件监听

本地位置：[workspace-events.ts](../apps/server/src/workspace-events.ts)。现有实现使用递归 `fs.watch`、300 ms 去抖、目录过滤和订阅计数；错误时关闭监听，没有额外事件归一化层。

Chokidar 可接管新增/修改/删除归一化、编辑器临时文件替换及分块写入稳定检测；继续由本项目决定授权根、忽略路径、订阅和刷新方式。只在订阅工作区时监听，不跟随符号链接进入授权范围以外，不默认启用高频轮询，也不默认扫描所有历史工作区。[上游使用与迁移说明](https://github.com/paulmillr/chokidar/blob/main/README.md)

版本阻挡：本次核查正式版 **6.0.0** 要求 **Node >=22.22**，项目根和桌面文档目前声明 **22.19+**，因此不是直接替换。先核实开发、CI、桌面服务实际使用的 Node；若选择提高最低版本，需要同步声明和安装验证。若评估旧主版本，也要先检查其维护与安全状态，不能只为兼容而无条件锁定旧版。[6.0.0 包声明](https://github.com/paulmillr/chokidar/blob/6.0.0/package.json)

验收：Windows 原子保存、批量改名、目录删除、中文路径、监听错误与重新订阅；保存一次不产生刷新风暴，最后一个订阅释放后无遗留句柄。对大仓库记录初始化耗时、句柄数和内存。基线测试：[workspace-events.test.ts](../apps/server/test/workspace-events.test.ts)。

### C05：长会话渲染

本地位置：[Conversation.tsx](../apps/web/src/features/sessions/Conversation.tsx)。目前对分组后的消息全部 `map` 渲染，并用 `scrollHeight` 跟随底部。长 Markdown、图片、折叠过程和工具结果会产生较多 DOM；这是规模增长风险判断，本轮没有测出具体卡顿阈值。

TanStack Virtual 可只挂载视口附近的项目，并测量动态高度。先对固定测试会话采集 DOM 数、滚动与流式更新耗时；确有收益时替换列表挂载层，保留消息分组、审批卡片和会话状态。上游 React 适配包声明支持 React 19，仍需针对当前流式内容做验证。[包声明](https://github.com/TanStack/virtual/blob/main/packages/react-virtual/package.json)、[动态测量 API](https://tanstack.com/virtual/latest/docs/api/virtualizer)

验收：稳定消息 ID、图片加载后的高度变化、过程展开、顶部历史加载、用户滚离底部后不强制跳回。浏览器全文查找、跨消息选择复制不能因卸载内容而无说明退化；需要完整搜索或导出能力时应明确提供，不把虚拟化当成可以删除历史内容的依据。

### C06：依赖更新跟踪

本地位置：[npm-audit.yml](../.github/workflows/npm-audit.yml)、各包 `package.json` 和根 `package-lock.json`。现有工作流定期检查生产依赖漏洞与签名，但仓库中未发现 Renovate/Dependabot 配置；漏洞检查不等于常规版本迁移跟踪。

Renovate 可将依赖版本发现、变更说明和锁文件更新整理成 PR。仅在仓库维护环境运行，不加入产品、内核或桌面运行时。这里不配置 GitHub App、不授予仓库权限，也不创建实际 PR。[项目说明](https://github.com/renovatebot/renovate)

未来配置应保留精确外部版本，排除内部 `@allweave/*` 的统一版本策略、`.artifacts`、`.claude/worktrees`、分发缓存和参考项目。关闭自动合并；主版本、Electron/Monaco、MCP SDK 和原生依赖单独审查；保持生命周期脚本禁用。Renovate 的 `rangeStrategy: pin` 与 `ignoreScripts` 可支撑这些约束，但需要按实际包和工作区规则配置。[配置选项](https://docs.renovatebot.com/configuration-options/)

验收：先只对一个普通外围依赖试运行，PR 只改目标声明与必要锁文件，不重写工作区内部版本、不执行脚本。按根 AGENTS.md 的检查和锁文件规则处理；涉及 `undici` 时必须先阅读目标版本发布说明。工具自身为 AGPL-3.0-only，维护环境的使用方式与权限要明确记录。

常规 npm、Android Gradle 和 GitHub Actions 使用 Dependabot 跟进，每天/每周生成分组 PR，不自动合并；合并后按 [上游更新与发布](./UPSTREAM.md) 递增桌面版本并打标签构建。主版本、Electron、Capacitor、MCP SDK 和原生依赖单独阅读 release notes。

Pi 内核不等待 Dependabot：它不在 npm workspace 中，而是以 release tag 的源码快照入库。`.github/workflows/pi-upstream.yml` 每日比对上游最新 release 和 `main` HEAD，校验源码树哈希，并创建或更新 `pi-upstream` issue。升级由 `npm run pi:vendor -- --ref <tag>` 完成，保留精确提交和包版本，不用浮动分支替代发布版本。详见 [Pi 上游跟进](./PI-UPSTREAM.md)。

### C07：文档预览

本地位置：[FilesView.tsx](../apps/web/src/features/files/FilesView.tsx) 的 `DocumentPreview`，以及 [office-preview.ts](../apps/server/src/workspaces/office-preview.ts)。当前将 PDF 以 Blob iframe 交给浏览器；Office 文件先通过 Windows WPS/Office 或其他平台 LibreOffice 转为 PDF。

PDF.js 可统一前端分页、文字选择、缩放和搜索体验。它接管 PDF 展示，不能替代 DOCX/XLSX/PPTX 的转换与原版式能力；本轮不建议为引入它移除现有 Office 路径。本次确认发布版 6.5.438。[正式发行](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438)、[集成说明](https://github.com/mozilla/pdf.js/blob/master/README.md)

只在文档预览入口加载 viewer/worker，静态文件、字体和 CMap 随产品本地提供，不依赖 CDN。可沿用项目独立静态入口方式，遵守禁止动态 import 的代码规则。包中有 Node 可选原生依赖，不能将浏览器展示需求误实现为服务端原生渲染依赖。[发布包元数据](https://registry.npmjs.org/pdfjs-dist/latest)

验收：中文字体、复杂表格、旋转、密码 PDF、大页数文件、关闭后的 Blob/worker 回收及离线使用；保留工作区授权、文件大小限制和转换队列。

### C08：交互终端

本地位置：[terminal.ts](../apps/server/src/sessions/terminal.ts)。代码明确采用普通子进程管道而非 PTY，支持批次命令输出，不支持交互式全屏程序。这是当前产品的轻量边界，不是只缺一个终端 UI 库。

需要 REPL、光标控制、终端 resize 等能力时，xterm.js 负责前端终端模拟，node-pty 负责伪终端。两者需配套；仅替换输出渲染不能增加服务端 stdin/PTY 能力。node-pty 带原生构建与运行时 ABI 约束，不能直接加入当前“无此原生模块”的交付链。[xterm.js](https://github.com/xtermjs/xterm.js)、[node-pty 平台和构建说明](https://github.com/microsoft/node-pty/blob/main/README.md)

当前继续使用已接入的 Anser 展示日志。只有交互终端成为明确需求时再验证 Windows ConPTY、中文/编码、输入输出背压、会话隔离、进程树结束及 Electron/Node 打包。node-pty 最近发行列表包含预发布版，不应将其自动当作稳定目标；LICENSE 原文为 MIT 通知，GitHub 元数据的 `NOASSERTION` 不能代替许可证核查。[发行列表](https://github.com/microsoft/node-pty/releases)、[完整许可证](https://github.com/microsoft/node-pty/blob/main/LICENSE)

### C09：桌面自动升级

本地位置：[桌面交付说明](../desktop/README.md)、[main.ts](../desktop/src/main.ts)、[installer.nsi](../desktop/installer.nsi)。当前通过安装包升级，没有联网自动更新实现。electron-updater 支持 Windows NSIS，但它需要配套发行元数据和构建产物，不是给现有手工 NSIS EXE 加两行代码即可使用。[上游支持范围](https://github.com/electron-userland/electron-builder/blob/master/packages/electron-updater/README.md)

Electron 自带 autoUpdater 的 Windows Squirrel 路线与当前 NSIS 交付方式也不能直接混用。[Electron 更新文档](https://github.com/electron/electron/blob/main/docs/tutorial/updates.md)

采用条件：明确更新源、签名与校验、发行渠道、离线行为、运行任务中的延迟升级，以及下载失败恢复。先选定配套打包方案，再比较与现有体积和安装流程的差异。继续遵守 [desktop/AGENTS.md](../desktop/AGENTS.md) 的 EXE 分发、版本递增和数据保留规则；在无既有安装的测试账户运行现有安装/升级测试，不直接用当前工作环境试装。

<a id="candidate-baseline"></a>
## 候选上游核查基线

下表是本次观察值，不是安装指令。“主分支声明”不保证已发布到 npm；实施前必须核验发行标签、npm dist-tag、类型、最低运行时和完整许可证。本轮核查的候选仓库均未被标记为 archived；这仅是维护信号之一，不构成质量或安全保证。

| 项目 | 观察版本 / 类型 | 许可基线 | 下次检查来源 |
| --- | --- | --- | --- |
| jsdiff | 主分支 package.json 为 9.0.0；变更记录已列出 10.0.0 prerelease；GitHub release API 本次返回空列表 | BSD-3-Clause | [package.json](https://github.com/kpdecker/jsdiff/blob/master/package.json)、[变更记录](https://github.com/kpdecker/jsdiff/blob/master/release-notes.md) |
| MUI | 本项目固定 7.3.2，优先复用 | MIT | [已用版本](../apps/web/package.json)、[Releases](https://github.com/mui/material-ui/releases) |
| Floating UI | 仅作 MUI 移除后的备选，未选安装版本 | MIT | [Releases](https://github.com/floating-ui/floating-ui/releases) |
| Electron safeStorage | 本项目 Electron 45.2.1 的内置 API；异步 API 可用 | MIT（Electron 主许可） | [45.2.1 文档](https://github.com/electron/electron/blob/v45.2.1/docs/api/safe-storage.md)、[Releases](https://github.com/electron/electron/releases) |
| Chokidar | 正式发行 6.0.0，2026-10-19；Node >=22.22 | MIT | [6.0.0 Release](https://github.com/paulmillr/chokidar/releases/tag/6.0.0)、[迁移说明](https://github.com/paulmillr/chokidar#upgrading) |
| TanStack React Virtual | 主分支 package.json 为 3.14.26；不把其他框架的 release 当作 React 包版本 | MIT | [React 包声明](https://github.com/TanStack/virtual/blob/main/packages/react-virtual/package.json)、[Releases](https://github.com/TanStack/virtual/releases) |
| Renovate | 尚未选择部署版本；仅跟踪仓库维护方案 | AGPL-3.0-only | [Releases](https://github.com/renovatebot/renovate/releases)、[配置迁移](https://docs.renovatebot.com/configuration-options/) |
| PDF.js | 正式发行 6.5.438，2026-11-01 | Apache-2.0 | [Release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438)、[npm 元数据](https://registry.npmjs.org/pdfjs-dist/latest) |
| xterm.js / node-pty | xterm.js 6.0.0；node-pty 最近列表有 1.2.0 beta，尚未选定稳定目标 | MIT，分发时保留完整上游通知 | [xterm Releases](https://github.com/xtermjs/xterm.js/releases)、[node-pty Releases](https://github.com/microsoft/node-pty/releases) |
| electron-updater | 尚未选择版本，须与打包工具链成套验证 | MIT | [Releases](https://github.com/electron-userland/electron-builder/releases)、[模块说明](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater) |

<a id="updates"></a>
## 统一更新记录与验收

所有条目的评估、接入、升级、暂停和移除都在这里追加。先保留当前版本，再记录候选，验证完成后才更新状态。安全公告、协议变更和原生运行时变更单独记录，不用“更新到最新版”代替迁移判断。

| 日期 | 编号 / 范围 | 当前 → 候选 | 来源与影响 | 验证 | 决定 / 下一步 | 下次复核 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-11-18 | Fuse.js / Anser | 固定 7.5.0 / 2.3.5 | npm 表及下方历史验证 | 当次 19 项定向测试与 Edge 假数据验证通过 | 保持现有搜索和日志边界 | 建议 2026-12，安全更新提前 |
| 2026-11-18 | P01–P04 | 已接入；版本见 npm 表 | Registry / GitHub / MCP Apps / MCPB | 当次 33 项定向测试与本机浏览器验证通过 | 跟踪协议、manifest、资源隔离和安装事务 | 建议 2026-12，协议变化提前 |
| 2026-11-18 | C01–C09 | 评估候选，未变更依赖 | 各条目和上游基线；Node 门槛、safeStorage 异步 API 已记录 | 历史静态审查，未迁移或比较性能 | C01/C02 优先做小范围验证；其余按条件进入 | P1/P2 建议 2026-12，P3 需求触发 |
| 2026-11-18 | D01 / D02 | 已选定；未选安装版本 | SVG Maker Ink / Excalidraw | 仅记录方案，未实施 | 先确定宿主和依赖，再用假模型验证 | 实施前 |
| 2026-11-18 | N01–N54 / X01–X11 | 当前声明 / 环境基线，未升级 | 9 份 manifest、锁文件、运行时及活动 workflows | 本次核对文档中的包名、版本、声明位置与本地链接；未运行产品测试 | 纳入唯一台账；旧文档仅保留索引 | 建议 2026-12，组件变更时同步 |
| 2026-12-09 | Pi 内核 | 新增 `v1.8.0`（`867444aa`）；运行时 `pi-agent-core/pi-ai 1.8.0` | `earendil-works/pi` release tag；MIT；源码快照不含 `apps/` | `pi:vendor` 生成 3,696 文件/42.21 MiB 快照；`pi:verify` 树哈希通过；`pi:check` 运行时版本一致；kernel 49 项、server 定向 23 项测试通过 | 已接入 Pi 执行循环、基线、自动跟进脚本和每日工作流；会话/存储/审批仍由本项目维护 | 每日工作流；新 release 时提前 |
| 2026-12-09 | 手机访问 / N58–N62 | 新增 qrcode 1.5.4、@types/qrcode 1.5.6、Capacitor 9.1.1 | 配对二维码与 Android WebView 壳；MIT | `remote-access` 2 项测试通过；Linux 便携包本地启动并返回 health；Android 由 GitHub Actions 构建 debug APK | Linux 采用便携 tar.gz，Android 采用 Capacitor WebView；本机切换 Pi 内核与三端发布 | 每次远程认证、Android 模板或打包链变更时 |
| 2026-12-10 | 三端互通 / N63 | 新增 `@capacitor/barcode-scanner` 4.0.1；Dependabot | Android 扫码；Capacitor 9 官方插件；MIT | 移动端 esbuild 打包与 `cap sync` 通过；桌面远程窗口、身份码展示和 Dependabot 配置已接入 | 使用官方扫码插件；桌面端以地址 + 一次性身份码连接；上游更新走 Dependabot + 标签发布 | 每次扫码、Capacitor 或发布流程变更时 |
| 2026-12-10 | X12 / X13 浏览器集成 | 新增 Browser Use 预设 `1.0.12`、Lightpanda 基线 `1.0.7` | PyPI / GitHub release；Browser Use MIT，Lightpanda AGPL-3.0 | 本机 `uvx --from browser-use==1.0.12 browser-use --cli-mcp` 启动并通过 `tools/list` 返回 `browser_exec`/`browser_screenshot`/`browser_login`/`browser_feedback`；`lightpanda.test.ts` 覆盖可选探测、Markdown 输出与域名策略拦截；`npm run check` 通过 | Browser Use 走可选 MCP 预设，Lightpanda 走用户自装二进制；均不分发运行时，browser-upstream 工作流每日检查 | 每日工作流；上游 CLI/MCP 参数或许可变化时提前 |

### 2026-11-18：成熟组件替换结果

- C01：新增固定 diff 9.0.0 及必要锁文件条目；C02：复用现有 MUI 7.3.2；内核无新增运行时依赖。
- 定向差异 8 项与原生片段审批 1 项通过；Web/Server/Desktop 与根 TypeScript 通过，3 个代码/测试文件的 Biome 通过。Edge 行为验证通过。
- npm run check 仍在既有 .claude/worktrees/frosty-swirles-2f13cd/biome.json 嵌套根配置处停止，没有更改检查规则。native-runtime 全文件 8 项中 6 项通过、2 项自动审批测试报临时 x.txt 缺失；通过临时 loader 换回原差异实现后，这 2 项仍以相同原因失败，确认非本轮差异替换引入。未运行生产构建或全量测试。
- D01 按新筛选条件暂停；D02 继续记录计划。其余 C 条目的未采用原因见成熟度筛选表，不能将其视作已实施。
- 下次复核：建议 2026-12，或上游安全/破坏性更新时提前。

下一条记录使用以下模板，填写实际结果：

| 日期 | 编号 / 包 | 当前版本 → 候选版本 / commit | 上游 Release / 公告 | 运行时、API、许可变化 | 测试、性能与限制 | 结论 / 后续任务 | 下次复核 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| YYYY-MM-DD | N / P / X / C / D 编号 | 实际版本 → 候选 | 直接来源 URL | 列出有影响的变化 | 命令、结果、数据与未覆盖项 | 采用 / 升级 / 暂停 / 否决 / 移除 | 日期或触发条件 |

### 实施时的检查

1. 先记录现有行为和采用条件，只替换对应外围层；保留工作区授权、审批和任务范围。实现“你好”直接回复等范围规则时不再额外调用模型分类。
2. 固定精确版本/提交。安装使用 npm install --ignore-scripts，干净安装用 npm ci --ignore-scripts；声明变动时用 npm install --package-lock-only --ignore-scripts 刷新锁文件。原生组件或必须执行脚本的组件按项目规则单独处理，不静默执行脚本。
3. 阅读目标发布说明、类型、运行时和完整许可，审核传递依赖与分发通知。MCP SDK、Electron、Monaco、原生依赖和主版本分别评估；undici 必须先阅读目标 changelog。
4. 代码变更后按根 AGENTS.md 运行 npm run check 和受影响定向测试。只使用本地假服务/固定响应，不调用真实付费模型；未获请求不跑生产构建、npm test 或全量 vitest。
5. 涉及性能的替换记录可对比的启动耗时、首屏资源、内存、流式/滚动延迟；C01 记录差异耗时与峰值内存，C04 记录监听句柄，C05 记录 DOM/滚动，D01/D02 记录加载和渲染成本。未测量时明确写“未测量”。
6. 通过后更新本文件状态、实际版本、代码入口和验证记录。暂停/否决保留原因；移除组件先遵守项目关于功能移除的确认规则。发布/安装包验证遵守 desktop/AGENTS.md，不以当前用户环境试装。

### 历史验证证据与边界

以下从原集成文档迁入，日期均为 2026-11-18；用于保留接入时的证据，不代表本次文档合并重新执行过命令。已知全仓门禁失败也为当次观察，后续代码变化后需重新判断。

### 搜索与日志的历史验证

两个依赖的完整许可证位于 `apps/web/public/licenses/`，Vite 会随生产静态资源复制，Windows 桌面运行时也包含这些资源。第三方代码保持 npm 原包，不复制或修改其实现。

针对搜索容错、中文、长标题、结果排序，以及日志跨行样式、颜色重置、分块序列和文本保留的测试：

```powershell
cd apps/web
node --import ../../scripts/source-resolver.ts --test test/fuzzy-search.test.ts test/terminal-output.test.ts
```

2026-11-18 验证结果：19 项定向测试通过；Edge 使用本机假数据验证了真实组件中的搜索、命令打开、空结果恢复、终端颜色与文本转义，浏览器无运行错误。前端、服务端、桌面端及根 TypeScript 检查通过；当次文件的 Biome 检查通过。未运行生产构建或全量测试。

全仓门禁仍有与当次集成无关的现有失败：

- `npm run check` 在 `.claude/worktrees/frosty-swirles-2f13cd/biome.json` 的嵌套根配置处停止。
- 单独运行 `check:pinned-deps` 时，`.artifacts/sidebar-ref/package/package.json` 中的参考项目依赖未固定版本。
- 单独运行 `check:kernel-boundaries` 时，`apps/server/src/code-index.ts:3` 的 `node:sqlite` 导入被边界规则拒绝。

运行时依赖声明、TypeScript 相对导入和入口依赖图检查通过。当次未修改上述检查规则或参考目录。


### 插件生态的历史验证

定向测试均使用临时目录、假服务和本地数据，不调用模型提供商或消耗付费 token：

```powershell
cd apps/server
node --import ../../scripts/source-resolver.ts --test test/marketplace.test.ts test/mcp-apps.test.ts
cd ../../packages/kernel-adapters
node --import ../../scripts/source-resolver.ts --test test/mcp-tools.test.ts test/mcp-config.test.ts test/mcp-manager.test.ts test/mcp-official.test.ts
cd ../kernel
node --import ../../scripts/source-resolver.ts --test test/context.test.ts
```

2026-11-18：上述 33 项测试通过。Edge 使用临时服务验证了 Registry 安装、启停和更新预览，GitHub 技能导入、Bundle 上传，以及真实 MCP Apps SDK 的初始化、工具结果、DOM 隔离和工具回调确认。没有连接真实第三方插件账户，未运行生产构建或全量测试。

根目录及 Web/Server/Desktop 的 TypeScript、28 个相关文件的 Biome、运行时依赖声明、相对导入和入口依赖图检查通过。全仓 `npm run check` 仍因 `.claude/worktrees/frosty-swirles-2f13cd/biome.json` 的嵌套根配置而停止。单独检查另发现两项既有失败：`.artifacts/sidebar-ref/package/package.json` 的参考项目依赖没有固定版本，以及 `apps/server/src/code-index.ts:3` 的 SQLite 导入被边界规则拒绝。当次没有修改这些无关内容。
