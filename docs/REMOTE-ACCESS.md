# 手机访问与远程控制

目标：在 Windows 主机上继续运行 Build 和模型调用，手机在同一局域网内通过浏览器查看会话、发送消息、处理审批和查看结果。手机不安装额外软件，也不需要 Tailscale 等独立组网工具。

实现方式参考 OpenCode 的配对流程：主机生成一次性链接和二维码，手机打开链接后换取 30 天会话；服务端使用 Basic Auth 或签名 Cookie 保护远程 API 和 WebSocket。

## 默认状态

- 默认只监听 `127.0.0.1`，远程访问关闭。
- 关闭时不创建密码文件，不改变现有 Host/Origin 校验和本地单用户行为。
- 只有显式设置远程环境变量并重启后才开放局域网地址。

## 启用

在启动服务或桌面后端的环境中设置：

```text
ALLWEAVE_REMOTE=1
ALLWEAVE_HOST=0.0.0.0
ALLWEAVE_REMOTE_PASSWORD=<自定义密码>
```

可选项：

| 变量 | 用途 |
| --- | --- |
| `ALLWEAVE_PUBLIC_URL` | 反向代理或隧道后的外部地址，例如 `https://build.example.com`；设置后自动启用远程认证 |
| `ALLWEAVE_REMOTE_HOSTS` | 额外允许的 Host，逗号分隔，用于反向代理或测试 |
| `ALLWEAVE_REMOTE_ORIGINS` | 额外允许的 Origin，逗号分隔 |

未设置 `ALLWEAVE_REMOTE_PASSWORD` 时，服务会在数据目录写入 `remote-access.json`（权限 0600），自动生成密码和 Cookie 签名密钥。不要把该文件提交到仓库或发给他人。

Windows 桌面程序还没有内置“开关远程访问并重启”的按钮；当前需要在启动 Build 前设置上述环境变量。后续可以把开关接到桌面主进程和设置页。

## 配对

1. 在电脑上打开 Build，进入“设置 → 手机访问”。
2. 确认状态为“已启用”，并确认显示的局域网地址与手机在同一网段。
3. 点击“生成配对链接”，用手机扫描二维码或打开链接。
4. 链接 5 分钟内有效且只能使用一次；配对成功后手机会获得 30 天会话 Cookie。
5. 过期或换设备时重新生成即可。密码只在主机本机设置页显示。

## 安全边界

- 远程 API 和 WebSocket 需要 Basic Auth（用户名固定 `allweave`）或配对 Cookie；本机回环请求仍按原方式允许。
- 配对码只在内存中保存，使用后立即删除；Cookie 使用 HMAC 签名并带 30 天过期时间。
- Host 只允许回环地址、局域网地址、`ALLWEAVE_PUBLIC_URL` 和显式额外 Host，降低 DNS 重绑定风险。
- 远程配对页不会把密码写进 URL；链接里只有一次性配对码。
- 不要在路由器上直接把端口映射到公网。需要跨网络时使用可信 VPN 或带认证的隧道，并设置 `ALLWEAVE_PUBLIC_URL`。
- 远程访问仍以当前 Windows 用户权限执行命令和文件操作，不是多租户隔离；只应开放给可信设备。

## 手机端路线

第一阶段（当前）：

- 复用现有 React 工作台的响应式布局和 HTTP/WebSocket API。
- 通过配对链接登录，手机浏览器可直接查看会话、发送消息、处理审批。
- 增加 PWA manifest 和移动端 viewport；局域网 HTTP 下可添加到主屏幕，但完整 Service Worker/PWA 安装需要 HTTPS。

后续阶段：

1. 独立的移动会话列表、对话流和审批卡片布局，减少 Monaco/多栏工作台在手机上的负担。
2. 审批通知、后台运行状态和结果摘要；不引入云端中转。
3. 如需原生体验，用 Capacitor 或 Expo 封装现有移动 Web，不复制服务器协议。
4. 反向代理/隧道场景补齐 HTTPS Cookie、Origin 和公开地址配置。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/remote/status` | 远程状态、局域网地址、账号；本机请求才返回密码 |
| POST | `/api/remote/pair` | 生成一次性配对码和链接，需要本机或已认证请求 |
| GET | `/auth/connect/:code` | 兑换配对码、写入 Cookie 并跳转工作台 |
| GET | `/api/sessions`、`GET /api/sessions/:id` | 会话列表与详情 |
| POST | `/api/sessions/:id/messages` | 发送消息 |
| POST | `/api/sessions/:id/steer`、`/abort` | 引导或停止运行 |
| POST | `/api/sessions/:id/approvals/:approvalId` | 处理审批 |
| WS | `/ws/sessions/:id` | 快照、增量事件和重连 |

## 参考

- OpenCode CLI pairing：<https://opencode.ai/docs/cli/commands/>
- OpenCode Web/配对：<https://opencode.ai/docs/cli/web/>
- OpenCode API：<https://opencode.ai/docs/build/api>
- OpenCode Mobile（社区客户端）：<https://github.com/dzianisv/opencode-mobile>
