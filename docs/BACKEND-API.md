# 当前后端 API 清单

整理日期：2026-11-11。依据当前工作树中的实际路由注册代码，包含未提交改动；这是源码清单，未启动服务逐项联调。

共 106 项路由注册：103 项普通 HTTP 接口（含仅桌面模式注册的关闭接口）、1 项 SSE、2 项 WebSocket。已核对文档覆盖所有注册路径。

入口：`apps/server/src/bootstrap/create-app.ts`；路由：`apps/server/src/transport/http/`；实时传输：`apps/server/src/transport/websocket/`；公共类型：`packages/protocol/src/index.ts`。

## 1. 调用约定

- 默认服务地址：`http://127.0.0.1:8787`，端口由 `ALLWEAVE_PORT` 配置。仅监听本机。
- 下列表格使用完整路径。`Q` 表示 URL 查询参数，`B` 表示 JSON 请求体，`?` 表示可选；路径里的会话、工作区、任务等 ID 通常为 UUID。
- 默认请求/响应为 JSON。附件上传使用 `application/octet-stream`；会话图片接口返回图片二进制；工作区事件为 SSE（服务器持续发送事件）。
- 默认成功状态为 200；消息发送、追加指令、继续和重试返回 202，表示已接受，执行结果通过会话 WebSocket 获取。
- 错误响应为 `{ "error": "错误说明" }`。参数校验通常返回 400，访问拒绝 403，资源不存在 404，状态或版本冲突 409，请求过大 413，格式不支持 415；未分类错误为 500。
- 默认请求体上限为 **2 MiB**。附件上传单独放宽到 **32 MiB**；技能导入为 **12 MiB**。字段自身上限不代表整个请求可以超过路由请求体上限。
- 允许的 Host 为 `127.0.0.1:<服务端口>`、`127.0.0.1:5173`；允许的 Origin 为对应的两个 HTTP 地址。非 GET/HEAD 请求以及 WebSocket 必须有允许的 Origin；`/api/`、`/ws/` 请求还必须有允许的 Origin 或 `Sec-Fetch-Site: same-origin`。
- 没有用户账号登录接口。供应商登录用于配置模型凭据。
- 文件路径受工作区授权和文件访问规则约束。文件保存、Git 暂存/提交/分支操作需要 `revision`，用于发现读取后发生的外部修改。

例如，在服务端口为 8787 时读取健康状态：

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/health' -Headers @{ Origin = 'http://127.0.0.1:5173' }
```

## 2. 系统与更新

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/health` | 无 | `{status:"ok",kernel}`，健康检查 |
| GET | `/api/settings` | 无 | 本地模式、授权 roots、内核版本、配置目录、隔离及凭据存储说明；只读 |
| GET | `/api/update` | Q：`force?`，默认 false | 更新检查结果 |
| POST | `/api/desktop/shutdown` | 仅 `ALLWEAVE_DESKTOP=1` 时注册 | `{shuttingDown:true}`，随后关闭服务 |

注意：`force` 使用 `z.coerce.boolean()`，非空字符串 `"false"` 也会变成 true；不强制刷新时省略该参数。关闭接口的请求钩子包含 `x-allweave-shutdown-token` 匹配分支，但路由没有额外的拒绝分支，不能把此 token 描述成当前实现中强制要求的独立鉴权。

## 3. 工作区与本地目录

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/local-folders` | Q：`path?`，最长 4096 | `LocalFolderListing`，本地目录浏览 |
| POST | `/api/local-folders/pick` | 无 | `{path}`，系统文件夹选择 |
| GET | `/api/workspaces` | 无 | `Workspace[]` |
| POST | `/api/workspaces` | B：`{path,name?,authorize?}`；authorize 默认 false | 新增工作区 |
| PATCH | `/api/workspaces/:id` | B：`{name}`，1–100 字符 | 重命名工作区 |
| DELETE | `/api/workspaces/:id` | 无 | 移除工作区，调用会话清理逻辑 |

`Workspace`：`{id,name,path,kind?:"plugin-development"}`。系统插件开发工作区的普通会话创建入口返回 409，应走插件开发入口。

## 4. 文件、预览与搜索

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/workspaces/:id/files` | Q：`path?`，默认 `.` | 文件/目录列表 |
| GET | `/api/workspaces/:id/file` | Q：`path?` 默认 `.`，`preview?:"true"或"false"` | `FileContent`，读取文本/预览 |
| GET | `/api/workspaces/:id/image` | Q：`path?` 默认 `.` | 图片数据，含 MIME 和 base64 |
| GET | `/api/workspaces/:id/document` | Q：`path?` 默认 `.` | 文档预览结果 |
| GET | `/api/workspaces/:id/file/page` | Q：`path,offset?,limit?` | 分页读取；offset 默认 0；limit 默认 65536，范围 1024–262144 |
| PUT | `/api/workspaces/:id/file` | B：`{path,content,revision}` | 保存文本；content 最长 1048576 字符，revision 为 64 字符 |
| GET | `/api/workspaces/:id/files/search` | Q：`q,mode?,limit?` | 搜索；mode 为 name/content，默认 name；limit 默认 50，1–100 |
| POST | `/api/workspaces/:id/file/mkdir` | B：`{path}` | 创建目录 |
| POST | `/api/workspaces/:id/file/rename` | B：`{path,to}` | 重命名/移动 |
| DELETE | `/api/workspaces/:id/file` | Q：`path,recursive?`；recursive 为字符串 true/false，默认 false | `{deleted:true}` |
| POST | `/api/workspaces/:id/file/upload` | B：`{path,contentBase64,overwrite?}`；overwrite 默认 false | 上传文件；受默认 2 MiB 请求体限制 |
| GET | `/api/workspaces/:id/events` | 无 | SSE 文件变更通知，每 25 秒发送心跳 |

`FileContent`：`{path,content,revision,truncated?}`。保存必须使用读取结果里的 revision；冲突后应重新读取。

## 5. Git

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/workspaces/:id/git` | 无 | `GitChanges`，分支、HEAD、indexRevision、文件状态 |
| GET | `/api/workspaces/:id/git/log` | Q：`branch?,limit?,offset?` | 提交历史；limit 默认 50，1–200；offset 默认 0，0–10000 |
| GET | `/api/workspaces/:id/git/show` | Q：`sha`，4–40 字符 | 提交详情 |
| GET | `/api/workspaces/:id/git/tags` | 无 | `{tags}` |
| GET | `/api/workspaces/:id/git/diff` | Q：`path,staged?`；staged 为字符串 true/false，默认 false | `{text,binary}` |
| POST | `/api/workspaces/:id/git/discard` | B：`{path,staged?}`；staged 默认 false | 丢弃指定文件改动 |
| POST | `/api/workspaces/:id/git/index` | B：`{path,staged,revision}` | 暂存/取消暂存 |
| POST | `/api/workspaces/:id/git/commit` | B：`{message,revision}`；message 1–4000 字符 | 提交暂存区 |
| POST | `/api/workspaces/:id/git/branches` | B：`{action,name,revision,base?}` | action 为 create/switch/delete |

Git 写操作的 revision 为 64 字符。切换分支时，同工作区有 running/approval 会话则返回 409。

## 6. 会话生命周期

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/sessions` | 无 | `SessionSummary[]` |
| POST | `/api/sessions` | B：`{workspaceId,title?}`；title 默认“新会话”，1–120 字符 | 新会话；后台预热运行时 |
| GET | `/api/sessions/:id` | 无 | `SessionDetail` |
| PATCH | `/api/sessions/:id` | B：`{title}`，1–120 字符 | 更新后的会话 |
| POST | `/api/sessions/:id/archive` | 无 | 归档结果 |
| POST | `/api/sessions/:id/restore` | 无 | 恢复归档会话 |
| DELETE | `/api/sessions/:id` | 无 | `{deleted:true}` |
| GET | `/api/usage` | 无 | `UsageSummary`，各会话运行/token/费用记录 |
| POST | `/api/sessions/:id/side-threads` | B：`{title?}`，最长 200；可省略 body | 创建侧边对话 |
| GET | `/api/sessions/:id/side-threads` | 无 | `{threads}` |
| POST | `/api/sessions/:id/side-threads/:threadId/promote` | 无 | 将属于该父会话的侧边对话提升；归属不符返回 404 |

## 7. 消息、运行控制与审批

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| POST | `/api/sessions/:id/messages` | 见下方结构 | 202 `{accepted:true,title}` |
| POST | `/api/sessions/:id/steer` | B：`{text}`，1–100000 字符 | 202 `{accepted:true}`，运行中追加指令 |
| POST | `/api/sessions/:id/resume` | 无 | 202 `{accepted:true}`，继续执行 |
| POST | `/api/sessions/:id/retry` | B：`{mode:"same-turn"或"continue"}` | 202 `{accepted:true}`，重试失败运行 |
| POST | `/api/sessions/:id/abort` | 无 | `{stopped:true}` |
| POST | `/api/sessions/:id/recover` | 无 | 修复会话投影 |
| POST | `/api/sessions/:id/recall` | B：`{messageId}`，1–200 字符 | 撤回指定消息对应的会话历史 |
| POST | `/api/sessions/:id/branch` | B：`{messageId}`，1–200 字符 | 从消息创建分支会话 |
| POST | `/api/sessions/:id/compact` | B：`{keepRecentTokens?}`，100–200000；可省略 body | 压缩上下文 |
| PUT | `/api/sessions/:id/model` | B：`{provider,modelId,thinkingLevel?}` | 更新后的会话 |
| PUT | `/api/sessions/:id/access-mode` | B：`{accessMode}` | 更新权限模式 |
| POST | `/api/sessions/:id/approvals/:approvalId` | B：`{approved,hunks?}`；hunks 为最多 1000 个非负整数索引 | `{accepted:true}`，支持按文件差异块审批 |

消息请求体：

```json
{
  "text": "分析这个文件",
  "attachments": [{ "name": "说明.txt", "content": "文本内容" }],
  "references": ["src/main.ts"],
  "images": [{ "name": "示例.png", "mimeType": "image/png", "path": ".attachments/<sessionId>/<file>" }],
  "interrupt": false
}
```

- text 必填，trim 后 1–100000 字符。
- attachments 默认空，最多 6 项；name 1–200 字符，content 最长 100000 字符。文本内容会拼入 prompt。
- references 默认空，最多 20 项，每项最长 4096 字符。
- images 默认空，最多 4 项；格式仅 PNG/JPEG/GIF/WebP；path 必须通过当前会话附件校验，不能直接传图片 base64。
- interrupt 默认 false；true 时走打断执行流程。
- 默认标题“新会话”在首条用户消息时自动更新。
- thinkingLevel：off/minimal/low/medium/high/xhigh/max。accessMode：plan/ask/auto/full。

## 8. 附件与会话图片

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| POST | `/api/sessions/:id/attachments` | Q：`name,kind`；kind 为 text/image；body 为二进制 | `{name,path,size,mimeType}` |
| GET | `/api/sessions/:id/images` | Q：`path` | 原始图片字节，响应 Content-Type 为图片 MIME |

附件单次上传最大 32 MiB。图片限制还包括：base64 编码后不超过 4.5 MiB、最长边不超过 2000px，且内容必须识别为 PNG/JPEG/GIF/WebP。文本附件拒绝含 NUL 字节的内容。

图片流程：上传附件 → 取得 path/mimeType → 在 messages.images 中引用 → 使用 images 接口显示。文本上传返回的 path 没有对应的 messages 附件路径字段；messages.attachments 接收内联文本，不能直接填该 path 替代 content。

## 9. 终端与后台任务

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| POST | `/api/sessions/:id/terminal` | B：`{command}`，1–2000 字符 | 启动命令，返回运行信息及 taskId |
| GET | `/api/sessions/:id/terminal/:runId` | Q：`offset?`，默认 0，非负整数 | 增量命令输出 |
| POST | `/api/sessions/:id/terminal/:runId/kill` | 无 | 停止运行 |
| GET | `/api/sessions/:id/tasks` | 无 | `{tasks:TaskView[]}` |
| GET | `/api/sessions/:id/tasks/:taskId` | Q：`offset?`，默认 0，非负整数 | `TaskOutput` |
| POST | `/api/sessions/:id/tasks/:taskId/kill` | 无 | 更新后的 TaskView |
| DELETE | `/api/sessions/:id/tasks` | 无 | `{cleared:true}`；仅清理已结束任务，保留运行中任务 |

命令工作目录为会话所属工作区。TaskOutput 为 `{data,nextOffset,running,exitCode}`，下一次读取使用 nextOffset。TaskView 包含 id/sessionId/kind/label/cwd/startedAt/status/exitCode；kind 为 terminal/test，status 为 running/succeeded/failed/killed。没有独立的 HTTP 测试启动路由。

## 10. 模型、供应商与登录

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/models` | Q：`sessionId?` | `ModelOption[]`；指定会话时校验工作区 |
| GET | `/api/providers` | 无 | `ProviderOption[]` |
| POST | `/api/provider-logins` | B：`{providerId,type:"api_key"或"oauth"}` | `ProviderLoginView` |
| GET | `/api/provider-logins/:id` | 无 | 查询登录任务 |
| POST | `/api/provider-logins/:id/answer` | B：`{answer}`，最长 4096 | `{accepted:true}` |
| DELETE | `/api/provider-logins/:id` | 无 | `{cancelled:true}` |
| DELETE | `/api/providers/:providerId/credentials` | 无 | `{loggedOut:true}` |
| POST | `/api/providers/custom` | 见下方结构 | 新增的 ProviderOption |

ModelOption：`{id,provider,name,reasoning,image?,available}`。ProviderOption 包含 id/name/category/modelCount/configured/authSource?/apiKey?/oauth?。

ProviderLoginView：`{id,providerId,type,status,prompt?,notifications,error?}`。状态为 running/waiting/succeeded/failed/cancelled；遇到 waiting 时按 prompt 回答。select 类型答案必须为给出的选项 id。该登录流程不同于用户账号登录。

自定义供应商示例：

```json
{
  "id": "my-provider",
  "name": "本地模型",
  "baseUrl": "http://127.0.0.1:11434/v1",
  "api": "openai-completions",
  "models": [{ "id": "my-model", "name": "模型", "reasoning": false, "input": ["text"], "contextWindow": 32768, "maxTokens": 4096 }]
}
```

id 匹配 `^[a-z][a-z0-9-]{1,62}$`；models 为 1–100 项。模型 name/contextWindow/maxTokens 可选，reasoning 默认 false、input 默认 `["text"]`，可含 image。api 支持 anthropic-messages/openai-completions/openai-responses/google-generative-ai/google-vertex/azure-openai-responses/bedrock-converse-stream/openai-codex-responses/allweave-messages。

## 11. 技能与存储维护

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/skills` | Q：`sessionId`，必填 | `{skills,extensions,diagnostics}` |
| POST | `/api/skills/import` | B：`{files:[{path,base64}]}` | `{name,filesImported}` |
| GET | `/api/storage` | 无 | `StorageSummary` |
| POST | `/api/storage/compact` | 无 | 压缩后 StorageSummary |
| GET | `/api/storage/backups` | 无 | `{backups}` |
| POST | `/api/storage/backups` | B：`{name?}`，1–80 字符；可省略 body | 创建备份 |
| DELETE | `/api/storage/backups/:name` | 备份名称 | `{deleted:true}` |
| POST | `/api/storage/restore` | B：`{name}` | `{restartRequired:true}` |

技能导入 files 为 1–300 项；单项 path 最长 2048 字符、base64 最长 10000000 字符；整个请求最大 12 MiB。StorageSummary 包含 categories/totalBytes/disk?/sessions。恢复备份后需要重启。

## 12. App 插件与记录

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/app-plugins` | 无 | 插件注册表 |
| GET | `/api/app-plugins/audit` | Q：`limit?`，默认 200，1–1000 | `{entries}` |
| POST | `/api/app-plugins/development-session` | 无 | 获取或创建系统插件开发会话 |
| POST | `/api/app-plugins/install` | B：`{manifestJson}`，1–96000 字符 | 已安装插件 |
| POST | `/api/app-plugins/import` | B：`{workspaceId,manifestPath?}`；默认 plugins/plugin.json | 从工作区导入插件 |
| GET | `/api/app-plugins/:id/export` | Q：`workspaceId` | 导出插件包 |
| POST | `/api/app-plugins/import-bundle` | B：`{workspaceId,bundle}` | 导入插件包 |
| POST | `/api/app-plugins/:id/enable` | 无 | 启用后的插件 |
| POST | `/api/app-plugins/:id/disable` | 无 | 停用后的插件 |
| DELETE | `/api/app-plugins/:id` | 无 | `{removed:true}` |
| GET | `/api/workspaces/:workspaceId/app-plugins/:pluginId/records` | 无 | 插件记录列表 |
| POST | `/api/workspaces/:workspaceId/app-plugins/:pluginId/records` | B：记录内容，由插件字段定义校验 | 新记录 |
| PATCH | `/api/workspaces/:workspaceId/app-plugins/:pluginId/records/:recordId` | B：记录更新内容 | 更新后的记录 |
| DELETE | `/api/workspaces/:workspaceId/app-plugins/:pluginId/records/:recordId` | 无 | `{deleted:true}` |

插件 id 匹配 `^[a-z][a-z0-9-]{2,48}$`。记录按工作区和插件隔离。安装、导入、启用、停用和移除后会刷新空闲 agent。

## 13. MCP

MCP 是工具服务连接协议。当前 HTTP 能力为项目配置的信任管理和供应商授权流程。

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/mcp/project` | Q：`workspaceId` | 项目 MCP 信任状态 |
| POST | `/api/mcp/project/trust` | B：`{workspaceId}` | 信任项目配置 |
| DELETE | `/api/mcp/project/trust` | Q：`workspaceId` | 撤销信任 |
| GET | `/api/mcp/oauth/:server` | server 为 1–120 字符 | OAuth 状态 |
| POST | `/api/mcp/oauth/:server/authorize` | 无 | 发起 OAuth 授权 |

## 14. 内置浏览器

| 方法 | 路径 | 输入 | 返回/用途 |
| --- | --- | --- | --- |
| GET | `/api/browser-hosts` | 无 | `{allowed}`，允许访问的主机 |
| POST | `/api/browser-hosts` | B：`{host}`，1–253 字符 | 更新后的 `{allowed}` |
| DELETE | `/api/browser-hosts` | Q：`host`，1–253 字符 | 更新后的 `{allowed}` |
| GET | `/api/sessions/:id/browser` | 无 | 浏览器快照或 null |
| POST | `/api/sessions/:id/browser` | B：浏览器命令对象 | 执行命令并返回结果 |
| POST | `/api/sessions/:id/browser/input` | B：pointer/type/press/scroll/resize 命令 | `{accepted:true}`，不直接返回截图 |

命令使用 action 区分：navigate/resize/snapshot/back/forward/reload/close/click/pointer/hover/wait/select/check/drag/newTab/switchTab/closeTab/dialog/copy/fill/type/press/scroll。精确的各 action 字段由 `apps/server/src/browser.ts` 中 browserCommand 校验，不能仅凭 action 名构造请求。

## 15. 实时订阅

| 协议 | 路径 | 行为 |
| --- | --- | --- |
| WebSocket | `/ws/sessions/:id?after=0` | 先发送权威会话快照，再发送后续事件；after 为非负整数 |
| WebSocket | `/ws/browser/:id` | 推送浏览器 frame/state/error |
| SSE | `/api/workspaces/:id/events` | 推送文件变更，见文件接口 |

会话快照：`{type:"session.snapshot",session:SessionDetail}`。SessionDetail 包括会话摘要、messages/tools/approvals/activity/sequence，以及可选 tokens/error/failure/recoveryRequired/lastRunUsage 等。

会话事件共有以下类型：

```text
session.started / session.updated / session.recovered
message.delta / message.completed
conversation.rewound / conversation.branched
tool.started / tool.updated / tool.completed
context.compacted
agent.status / agent.error
approval.requested / approval.expired
```

事件包含 sessionId/eventId/messageId/timestamp/summary/approvals，按类型附带 message/tool/conversation/compaction 等。message.delta 携带的是消息投影，客户端按 message.id 更新，不应假设 text 只是待追加的字符片段。收到 conversation 时替换对应的消息/工具集合。

重连后以快照为准，丢弃 `eventId <= sequence` 的事件。当前实现的 replay 只补发比新快照 sequence 更新的事件，不保证重新逐条发送 after 之后的全部历史。WebSocket 中会剥离旧式图片内联数据，应通过图片路径读取。心跳间隔 30 秒，积压过大时会关闭连接并要求重连。

## 16. 文档范围

这份清单以当前代码为准，并覆盖后续补充的能力：retry、侧边对话、Git 历史、文件分页/搜索/上传、备份恢复、MCP、浏览器主机策略和插件包导入导出。原有的界面设计文档已随前端重设计移除，不再引用。

本次仅整理文档，不修改后端行为；表格中仅写用途的响应以实际服务实现为准，未将未核实的服务返回值编造成固定数据结构。
