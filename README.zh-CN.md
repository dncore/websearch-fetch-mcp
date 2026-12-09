[English](README.md) | 简体中文

# websearch-fetch-mcp

## 这是什么

`websearch-fetch-mcp` 是一个 Model Context Protocol（MCP）服务器，提供两个工具：

- `web_search` 执行网页搜索，返回带元数据的排序结果。
- `web_fetch` 抓取一个公开网页，并把正文以 Markdown 返回。

服务器通过 stdio 使用 MCP，把请求转发给实现了 `/tools/search` 与 `/tools/fetch`
两个接口的 HTTP 网关。它适用于 Claude Code、Claude Desktop、Cursor、VS Code，
以及任何能启动 stdio 服务器的 MCP 客户端。

## 功能

- 两个职责明确的工具，输入有类型约束，输出既有结构化数据也有易读文本。
- 对暂时性网关错误和网络错误做指数退避重试。
- 两个工具共享同一个进程内并发上限。
- 鉴权、配额、策略、资源不存在等错误都给出可操作的提示。
- API Key 不会出现在日志、错误信息或工具输出中。
- 支持环境变量与命令行参数两种配置方式。
- 测试完全离线，使用本地 mock HTTP 服务器，不需要真实 Key 或外网。

## 环境要求

- Node.js 20 或更高版本。
- 一个实现了下述 web tools 接口的网关的 API Key。

## 安装

### 1. 从源码运行（推荐）

```bash
git clone https://github.com/dncore/websearch-fetch-mcp.git
cd websearch-fetch-mcp
npm install
npm run build
node dist/index.js --help
```

构建会把可执行文件写到 `dist/index.js`。把你的 MCP 客户端指向这个绝对路径。

### 2. 从 GitHub 全局安装

这需要 npm 允许 git 依赖。如果 npm 报 `EALLOWGIT`，先运行
`npm config set allow-git all` 再重试。

```bash
npm install -g github:dncore/websearch-fetch-mcp
websearch-fetch-mcp --version
```

这个包没有发布到 npm，所以 `npx websearch-fetch-mcp` 和
`npx -y github:dncore/websearch-fetch-mcp` 都不是受支持的安装方式。

## 配置

所有配置都可以通过环境变量或命令行参数提供。命令行参数优先于环境变量。运行
`websearch-fetch-mcp --help` 可以查看完整选项列表。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `WEB_TOOLS_BASE_URL` | `https://api.deepseek.com/v1` | 网关 base URL。服务器会拼接 `/tools/search` 与 `/tools/fetch`。 |
| `WEB_TOOLS_API_KEY` | 无 | 发送给网关的 API Key。缺失时服务器仍能启动，但工具调用会返回可操作的错误。 |
| `WEB_TOOLS_AUTH_STYLE` | `bearer` | `bearer` 发送 `Authorization: Bearer <key>`；`x-api-key` 改为发送 `x-api-key` 请求头。 |
| `WEB_TOOLS_TIMEOUT_MS` | `60000` | 单次 HTTP 请求的超时时间，单位毫秒。 |
| `WEB_TOOLS_MAX_RETRIES` | `3` | 可重试错误的额外重试次数。总尝试次数为该值加一。 |
| `WEB_TOOLS_MAX_CONCURRENCY` | `8` | 本进程内同时进行的最大请求数。超出的调用会排队等待。 |
| `WEB_TOOLS_DEFAULT_COUNT` | `10` | `web_search` 未传 `count` 时使用的默认结果数。 |

对应的命令行选项是 `--base-url`、`--api-key`、`--auth-style`、`--timeout-ms`、
`--max-retries`、`--max-concurrency`、`--default-count`。

默认 base URL 是 `https://api.deepseek.com/v1`。如果使用其他兼容网关，把
`WEB_TOOLS_BASE_URL` 设为类似 `https://your-gateway.example.com/v1` 的地址。base
URL 应指向带版本号的 API 根路径，而不是某个具体接口。

### Claude Code CLI

```bash
claude mcp add websearch-fetch \
  --env WEB_TOOLS_BASE_URL=https://your-gateway.example.com/v1 \
  --env WEB_TOOLS_API_KEY=YOUR_API_KEY \
  -- node <path-to-repo>/dist/index.js
```

如果已全局安装，把 `node <path-to-repo>/dist/index.js` 换成 `websearch-fetch-mcp`。

### Claude Desktop

把服务器加入 `claude_desktop_config.json`（macOS 位于
`~/Library/Application Support/Claude/claude_desktop_config.json`；Windows 位于
`%APPDATA%\Claude\claude_desktop_config.json`）：

```json
{
  "mcpServers": {
    "websearch-fetch": {
      "command": "node",
      "args": ["<path-to-repo>/dist/index.js"],
      "env": {
        "WEB_TOOLS_BASE_URL": "https://your-gateway.example.com/v1",
        "WEB_TOOLS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

修改文件后重启 Claude Desktop。

### Cursor

把服务器加入项目内的 `.cursor/mcp.json`，或加入 `~/.cursor/mcp.json` 以对所有项目生效：

```json
{
  "mcpServers": {
    "websearch-fetch": {
      "command": "node",
      "args": ["<path-to-repo>/dist/index.js"],
      "env": {
        "WEB_TOOLS_BASE_URL": "https://your-gateway.example.com/v1",
        "WEB_TOOLS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

### VS Code

把服务器加入 `.vscode/mcp.json`：

```json
{
  "servers": {
    "websearch-fetch": {
      "type": "stdio",
      "command": "node",
      "args": ["<path-to-repo>/dist/index.js"],
      "env": {
        "WEB_TOOLS_BASE_URL": "https://your-gateway.example.com/v1",
        "WEB_TOOLS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

### 通用 stdio 配置

任何接受命令、参数和环境变量的 MCP 客户端都可以用下面的结构启动服务器：

```json
{
  "mcpServers": {
    "websearch-fetch": {
      "command": "node",
      "args": ["<path-to-repo>/dist/index.js"],
      "env": {
        "WEB_TOOLS_BASE_URL": "https://your-gateway.example.com/v1",
        "WEB_TOOLS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

若已从源码或 GitHub 全局安装，把 command 换成 `"command": "websearch-fetch-mcp"`，
并去掉 `args`。

## 工具

| 工具 | 作用 |
| --- | --- |
| `web_search` | 搜索公开网页，返回带标题、URL、摘要、总结和来源元数据的排序结果。 |
| `web_fetch` | 抓取一个公开 HTML 页面，把正文以 Markdown 返回，可选择截断长度。 |

两个工具都声明为只读、开放世界、非破坏性。它们同时返回 `content`（文本渲染）和
`structuredContent`（同内容的机器可读形式）。

### web_search

参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `query` | string | 是 | - | 搜索词，1-128 个字符，不能全为空白。 |
| `count` | integer | 否 | `WEB_TOOLS_DEFAULT_COUNT`（10） | 最大结果数，1-50。 |
| `needContent` | boolean | 否 | `false` | 为每条结果请求完整正文。会显著增大响应体积。 |
| `minScore` | number | 否 | 无 | 客户端按 `rerankScore` 过滤，范围 0-3。设置后没有分数的结果会被丢弃。过滤后为空时会返回说明这一点的文本提示。 |
| `oriQuestion` | string | 否 | 无 | 原始用户问题，1-128 个字符，透传为 `ori_question`。 |

后端支持的搜索语法：

- `"exact phrase"` 精确匹配短语。
- `site:example.com` 只搜索指定站点。
- `-site:example.com` 排除指定站点。
- `-term` 排除包含该词的页面。
- `lang:en` 让结果偏向某种语言。
- `after:2024-01-01` 与 `before:2024-12-31` 按日期限制结果。

调用示例：

```json
{
  "name": "web_search",
  "arguments": {
    "query": "\"model context protocol\" site:example.com after:2024-01-01",
    "count": 5,
    "minScore": 1.5
  }
}
```

每条结果包含 `title`、`url`、`snippet`、`summary`、`content`、`siteName`、
`siteIcon`、`date`、`authority`、`rerankScore`。缺失值返回空字符串或 `null`，键不会
被省略。结构化响应还包含原始 `query` 和 `count`，其中 `count` 是经过 `minScore`
过滤后实际返回的结果数。

文本输出是编号列表。每条依次显示重排分数与标题、URL、元数据行（日期、权威度、
站点名）和摘要。摘要取自 `snippet`；当 `needContent` 为 true 时取 `content` 的
开头部分。每条摘要会压成一行并截断到 400 个字符以内。

### web_fetch

参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `url` | string | 是 | - | 绝对 `http://` 或 `https://` URL，最多 8192 个字符，必须包含主机名，且不能带账号密码。 |
| `maxChars` | integer | 否 | `20000` | 最多返回的字符数，1000-200000。 |

调用示例：

```json
{
  "name": "web_fetch",
  "arguments": {
    "url": "https://your-gateway.example.com/article",
    "maxChars": 12000
  }
}
```

结构化响应为 `{ url, title, content, contentLength, truncated }`。
`contentLength` 是网关返回的原始长度；`content` 是可能被截断后的文本。文本输出以
`# <title>` 开头，后接正文。页面长度超过 `maxChars` 时，最后一行是
`[truncated: showing 20000 of 54321 characters]`，数字为实际值。

`web_fetch` 只支持公网可访问的 HTML 页面。PDF、只返回 JSON 的接口、登录墙、付费墙
和私网主机会失败。非法 URL（协议不支持、缺少主机、带账号密码、长度超限）会在本地
直接拒绝，不会发出网络请求。

## 行为与限制

- **重试。** HTTP 408、429、500、502、503、504，以及网络错误和超时，都会按约
  1 秒、2 秒、4 秒的指数退避重试，并附加最多 100 毫秒抖动。响应带 `Retry-After`
  时优先使用该值（上限 30 秒）。总尝试次数为 `WEB_TOOLS_MAX_RETRIES + 1`。
- **不重试。** HTTP 400、401、402、403、404、413 会立即作为可操作错误返回。
- **并发。** 两个工具共享一个信号量，进行中的 HTTP 请求数不超过
  `WEB_TOOLS_MAX_CONCURRENCY`。超出的调用排队等待，而不是直接失败。
- **缓存。** 实测网关对相同 query 约缓存 5 分钟，对相同 URL 约缓存 10 分钟。这是
  观察到的行为，不是官方保证，不同网关可能不同。
- **限流。** 实测同一 Key 同时约能承受 10 个请求。429 响应不一定带 `Retry-After`。
- **`needContent` 体积。** 完整正文远大于摘要。实测请求 50 条结果时，响应会从约
  51 KB 涨到约 450 KB。只在摘要不够用时开启，并尽量减小 `count`。
- **输出体积。** 搜索摘要每条最多 400 个字符，抓取正文最多 `maxChars`（默认
  20000）个字符。这样可以把工具结果控制在上下文预算内。
- **超时。** 每次尝试都受 `WEB_TOOLS_TIMEOUT_MS` 限制。超时与网络错误一样会被重试。
- **缺少 Key。** 没有 `WEB_TOOLS_API_KEY` 时服务器仍能启动；工具调用会返回说明如何
  设置 Key 的错误。

这些限制描述的是网关的实测行为，不是契约。如果你的网关表现不同，可调整
`WEB_TOOLS_TIMEOUT_MS`、`WEB_TOOLS_MAX_RETRIES` 和 `WEB_TOOLS_MAX_CONCURRENCY`。

## 故障排查

| 现象 | 可能原因 | 处理方式 |
| --- | --- | --- |
| `HTTP 401 Unauthorized` | API Key 缺失或无效，或鉴权方式不对。 | 把 `WEB_TOOLS_API_KEY`（或 `--api-key`）设为有效 Key。如果网关不用 bearer token，试试 `WEB_TOOLS_AUTH_STYLE=x-api-key`。 |
| `HTTP 402 Payment Required` | 账户配额不足。 | 联系网关运营方检查套餐。 |
| `HTTP 403 Forbidden` | 目标 URL 被策略拒绝。 | 换一个来源。 |
| `web_fetch` 返回 `HTTP 404 Not Found` | 目标是 PDF、JSON 接口、登录墙或私网主机。 | 改用公网可访问的 HTML 页面。 |
| `web_search` 返回 `HTTP 404 Not Found` | base URL 没有指向兼容网关。 | 确认 `WEB_TOOLS_BASE_URL` 指向带版本号的 API 根路径，并且该网关提供 `/tools/search`。 |
| `HTTP 429 Too Many Requests` | 触发了网关或账户限流。 | 等待后重试，或降低 `WEB_TOOLS_MAX_CONCURRENCY`。服务器会按配置自动重试。 |
| `Request timed out` | 网关或页面耗时超过 `WEB_TOOLS_TIMEOUT_MS`。 | 调大超时，减小 `count`，或关闭 `needContent`。 |
| `Request failed after N attempts` | 网关不可达或网络中断。 | 检查网络连通性和 `WEB_TOOLS_BASE_URL`。 |
| `Missing API key: WEB_TOOLS_API_KEY is not set` | MCP 客户端没有把环境变量传给服务器进程。 | 把变量写进客户端配置，而不只是交互式 shell。 |
| `Invalid URL: ...` | URL 没通过本地校验。 | 使用带主机名、不带账号密码的绝对 `http://` 或 `https://` URL。 |

## 开发

```bash
npm install
npm run typecheck
npm run build
npm test
```

`npm test` 会先构建服务器，再用 `node --test --test-concurrency=1` 运行测试。测试
通过 stdio 启动构建产物，并把它指向本地 mock HTTP 服务器。测试不访问外网，也不
需要真实 API Key。

目录结构：

```text
src/
  index.ts    CLI 入口与 stdio 服务器启动
  config.ts   环境变量与命令行解析、校验、帮助文本
  api.ts      HTTP 客户端、重试、并发限制、错误格式化
  tools.ts    工具注册、输入 schema、处理函数
  render.ts   人类可读文本渲染
tests/
  helpers.mjs     mock HTTP 服务器与 stdio 客户端辅助函数
  cli.test.mjs    CLI 参数、帮助、版本、配置错误
  http.test.mjs   重试、错误解析、截断、鉴权头
  tools.test.mjs  工具列表、结果映射、过滤、校验
```

构建使用 `tsup`，产出带 `#!/usr/bin/env node` banner 的 `dist/index.js`。
`package.json` 的 `bin` 指向该文件，并且只发布 `dist`。

## 安全与隐私

- API Key 从环境变量或命令行读取，只发送给配置的网关。它不会出现在日志、错误
  文本或工具输出中。
- 搜索 query 和抓取 URL 会发送给配置的网关。`web_fetch` 由网关抓取页面，因此网关
  运营方能看到该 URL。
- 服务器没有遥测、分析或远程日志。
- 标准输出保留给 MCP 消息，诊断信息写入 stderr。
- 不要提交 `.env` 文件或包含真实 Key 的客户端配置。私下报告漏洞的方式见
  `SECURITY.md`。

## 许可证

MIT。Copyright (c) 2026 dncore。
