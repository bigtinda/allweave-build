# 浏览器集成

可视化浏览器仍由现有 `browser` 工具驱动本机 Edge/Chrome（Playwright）。无头抓取是内置能力，工具名为 `web_fetch`。

## 内置无头抓取

- Linux：安装包内置 Lightpanda 二进制（`<安装目录>/vendor/lightpanda`，版本见 `tools/lightpanda/VERSION` 与 `checksums.json`），由 `web_fetch` 调用，输出 Markdown。
- Windows / macOS：上游没有原生 Lightpanda 构建，改用系统 Edge/Chrome 无头模式，输出页面正文文本。
- 两者都受浏览器域名策略约束：默认拒绝 loopback、私有网络和云元数据地址，除非在“MCP 与浏览器”里显式放行。
- 设置页“内置无头浏览器”显示当前引擎和路径。`ALLWEAVE_HEADLESS=off` 可关闭；`ALLWEAVE_LIGHTPANDA_BIN` 可覆盖二进制。
- 构建时 `scripts/fetch-lightpanda.mjs` 按平台下载并校验 SHA-256，`desktop/stage-runtime.mjs` 把它放进 Linux 负载。

### 许可证

Lightpanda 是 **AGPL-3.0**，不是 MIT。安装包因此同时携带 `vendor/lightpanda/LICENSE-AGPL-3.0.txt` 和 `NOTICE.txt`：二进制未修改，指明上游 tag 与源码地址，并给出书面提供对应源码的承诺。Windows/macOS 使用本机 Edge/Chrome，不涉及 Lightpanda 再分发。

## Browser Use（可选 MCP）

[browser-use](https://github.com/browser-use/browser-use) 是 MIT 许可的 Python 浏览器 agent，通过现有 MCP 层接入。

- 版本：`browser-use==1.0.12`（`tools/browser-use/requirements.txt`）
- 启动：`uvx --from browser-use==1.0.12 browser-use --cli-mcp`
- 设置页“MCP 与浏览器 → 推荐：Browser Use”把预设写入全局 agent 的 `mcp.json`，不覆盖同名配置。
- 前置：本机安装 `uv`；诊断命令 `browser-use --doctor`。

## 上游跟进

- `tools/browser-use/requirements.txt`、`tools/lightpanda/VERSION` 是版本基线。
- `.github/workflows/browser-upstream.yml` 每天检查 PyPI 与 Lightpanda release，并校验 MCP 预设版本与基线一致，有新版本时创建/更新 `browser-upstream` issue。
- 升级 Lightpanda 时同步 `tools/lightpanda/checksums.json`，再按 [UPSTREAM.md](./UPSTREAM.md) 发布。
