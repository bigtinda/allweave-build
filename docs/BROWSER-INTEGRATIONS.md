# 浏览器集成

现有 `browser` 工具继续使用 Playwright 驱动本机 Edge/Chrome，负责可视化浏览、页面流和审批。以下两个组件是**可选**增强，不进入内核，也不随安装包分发。

## Browser Use（可选 MCP）

[browser-use](https://github.com/browser-use/browser-use) 是 MIT 许可的 Python 浏览器 agent。它提供 MCP 服务，产品通过现有 MCP 层接入，不把 Python 运行时塞进内核。

- 版本：`browser-use==1.0.12`（`tools/browser-use/requirements.txt`）
- 启动：`uvx --from browser-use==1.0.12 browser-use --cli-mcp`
- 工具：`browser_exec`、`browser_screenshot`、`browser_login`、`browser_feedback`
- 设置页“MCP 与浏览器 → 推荐：Browser Use”可把预设写入全局 agent 的 `mcp.json`；不会覆盖同名配置。
- 前置：本机安装 `uv`/Python；首次使用可运行 `browser-use auth login` 或设置 `BROWSER_USE_API_KEY`。
- 诊断：`uvx --from browser-use==1.0.12 browser-use --doctor` 检查安装、daemon 和浏览器。
- 默认使用本机 Chrome；没有显示环境时由 browser-use 启动临时 Chromium。

Browser Use 有独立的 agent 循环和云端浏览器付费能力。不要把它当作内核替代；需要本地、可审计的会话时继续使用 Build 自己的 agent loop。

## Lightpanda（可选无头抓取）

[Lightpanda](https://github.com/lightpanda-io/browser) 是用 Zig 编写的轻量无头浏览器，许可证为 **AGPL-3.0**（不是 MIT）。因此它不随本产品分发，只能作为用户自行安装的可选二进制使用。

- CLI：`lightpanda fetch <url> --dump markdown --obey-robots`
- 设置：`LIGHTPANDA_BIN` 或 `LIGHTPANDA_EXECUTABLE_PATH` 指向二进制；未设置时尝试 PATH 中的 `lightpanda`。检测结果在启动时缓存，安装后重启生效；设置页“MCP 与浏览器”显示当前状态。
- 启用后，服务端注册只读工具 `lightpanda_fetch`，把公开网页转成 Markdown；不参与可视化浏览器流。设置 `ALLWEAVE_LIGHTPANDA=off` 可强制关闭。
- 访问仍受浏览器域名策略约束：默认拒绝 loopback、私有网络和云元数据地址，除非在浏览器设置中显式放行。
- Windows 没有原生 Lightpanda 二进制；可通过 WSL/Docker 提供，或继续使用默认 Edge/Chrome。Android 没有原生构建。
- 不使用 `dsh-ego-browser` 等 GPL/AGPL 整包作为产品依赖。

为什么不“内置”：AGPL 会改变整个产品的分发义务；Lightpanda 也没有 Windows 原生包。把它做成用户安装的可选工具，风险最低。

## 上游跟进

- `tools/browser-use/requirements.txt` 和 `tools/lightpanda/VERSION` 是版本基线。
- Dependabot 跟进 browser-use 的 PyPI 版本；`browser-upstream.yml` 每天检查 PyPI 和 Lightpanda GitHub release，创建/更新 `browser-upstream` issue。
- 更新后同步服务端 MCP 预设中的 `browser-use==` 版本，运行检查和测试，按 [UPSTREAM.md](./UPSTREAM.md) 发布新版本。
