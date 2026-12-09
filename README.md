English | [简体中文](README.zh-CN.md)

# websearch-fetch-mcp

## What it is

`websearch-fetch-mcp` is a Model Context Protocol (MCP) server that exposes two tools:

- `web_search` performs a web search and returns ranked results with metadata.
- `web_fetch` retrieves a public web page and returns its main content as Markdown.

The server speaks MCP over stdio and forwards requests to an HTTP gateway that
implements the `/tools/search` and `/tools/fetch` endpoints. It is designed for
Claude Code, Claude Desktop, Cursor, VS Code, and any other MCP client that can
launch a stdio server.

## Features

- Two focused tools with typed inputs, structured output, and readable text output.
- Retries with exponential backoff for transient gateway and network errors.
- A process-wide concurrency limit shared by both tools.
- Actionable error messages for authentication, quota, policy, and not-found failures.
- API keys are never logged, echoed in errors, or returned in tool output.
- Configuration through environment variables or command-line options.
- Offline test suite that uses a local mock HTTP server; no real key or network access required.

## Requirements

- Node.js 20 or newer.
- An API key for a gateway that implements the web tools endpoints described below.

## Install

### 1. Run from source (recommended)

```bash
git clone https://github.com/dncore/websearch-fetch-mcp.git
cd websearch-fetch-mcp
npm install
npm run build
node dist/index.js --help
```

The build writes the executable to `dist/index.js`. Point your MCP client at that
absolute path.

### 2. Install globally from GitHub

This requires npm to allow git dependencies. If npm reports `EALLOWGIT`, run
`npm config set allow-git all` and retry.

```bash
npm install -g github:dncore/websearch-fetch-mcp
websearch-fetch-mcp --version
```

The package has no published npm release, so `npx websearch-fetch-mcp` and
`npx -y github:dncore/websearch-fetch-mcp` are not supported install paths.

## Configure

All configuration can be supplied through environment variables or command-line
options. Command-line options take precedence over environment variables. Run
`websearch-fetch-mcp --help` for the full option list.

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `WEB_TOOLS_BASE_URL` | `https://api.deepseek.com/v1` | Gateway base URL. The server appends `/tools/search` and `/tools/fetch`. |
| `WEB_TOOLS_API_KEY` | none | API key sent to the gateway. The server still starts without it, but tool calls return an actionable error. |
| `WEB_TOOLS_AUTH_STYLE` | `bearer` | `bearer` sends `Authorization: Bearer <key>`; `x-api-key` sends the `x-api-key` header instead. |
| `WEB_TOOLS_TIMEOUT_MS` | `60000` | Timeout for a single HTTP request, in milliseconds. |
| `WEB_TOOLS_MAX_RETRIES` | `3` | Additional attempts for retryable errors. Total attempts are this value plus one. |
| `WEB_TOOLS_MAX_CONCURRENCY` | `8` | Maximum number of in-flight requests in this process. Excess calls wait in a queue. |
| `WEB_TOOLS_DEFAULT_COUNT` | `10` | Number of results used by `web_search` when `count` is omitted. |

Equivalent command-line options are `--base-url`, `--api-key`, `--auth-style`,
`--timeout-ms`, `--max-retries`, `--max-concurrency`, and `--default-count`.

The default base URL is `https://api.deepseek.com/v1`. To use another compatible
gateway, set `WEB_TOOLS_BASE_URL` to a URL such as
`https://your-gateway.example.com/v1`. The base URL should point at the versioned
API root, not at an individual endpoint.

### Claude Code CLI

```bash
claude mcp add websearch-fetch \
  --env WEB_TOOLS_BASE_URL=https://your-gateway.example.com/v1 \
  --env WEB_TOOLS_API_KEY=YOUR_API_KEY \
  -- node <path-to-repo>/dist/index.js
```

If you installed the package globally, replace `node <path-to-repo>/dist/index.js`
with `websearch-fetch-mcp`.

### Claude Desktop

Add the server to `claude_desktop_config.json` (on macOS,
`~/Library/Application Support/Claude/claude_desktop_config.json`; on Windows,
`%APPDATA%\Claude\claude_desktop_config.json`):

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

Restart Claude Desktop after changing the file.

### Cursor

Add the server to `.cursor/mcp.json` in a project or `~/.cursor/mcp.json` for all
projects:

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

Add the server to `.vscode/mcp.json`:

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

### Generic stdio configuration

Any MCP client that accepts a command, arguments, and environment variables can
launch the server with this shape:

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

If you installed globally from source or from GitHub, replace the command with
`"command": "websearch-fetch-mcp"` and drop the `args`.

## Tools

| Tool | What it does |
| --- | --- |
| `web_search` | Searches the public web and returns ranked results with titles, URLs, snippets, summaries, and source metadata. |
| `web_fetch` | Fetches one public HTML page and returns its main content as Markdown, with optional truncation. |

Both tools are declared read-only, open-world, and non-destructive. They return
`content` with a text rendering and `structuredContent` with the same data in a
machine-readable form.

### web_search

Parameters:

| Parameter | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `query` | string | yes | - | Search text, 1-128 characters, must not be blank. |
| `count` | integer | no | `WEB_TOOLS_DEFAULT_COUNT` (10) | Maximum number of results, 1-50. |
| `needContent` | boolean | no | `false` | Request full page content for every result. Significantly increases response size. |
| `minScore` | number | no | none | Client-side filter applied to `rerankScore`. Range 0-3. Results without a score are dropped when this is set. When the filter removes every result, the text output says so instead of reporting that nothing was found. |
| `oriQuestion` | string | no | none | Original user question, 1-128 characters, forwarded as `ori_question`. |

Search syntax supported by the backend:

- `"exact phrase"` matches an exact phrase.
- `site:example.com` limits results to one site.
- `-site:example.com` excludes a site.
- `-term` excludes pages containing the term.
- `lang:en` biases results toward a language.
- `after:2024-01-01` and `before:2024-12-31` limit results by date.

Example call:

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

Each result contains `title`, `url`, `snippet`, `summary`, `content`, `siteName`,
`siteIcon`, `date`, `authority`, and `rerankScore`. Missing values are returned as
empty strings or `null`; keys are never omitted. The structured response also
contains the original `query` and `count`, where `count` is the number of results
returned after the `minScore` filter.

The text rendering is a numbered list. Each entry shows the rerank score and
title, the URL, a metadata line (date, authority, site name), and a summary. The
summary uses `snippet`, or the first part of `content` when `needContent` is true.
Each summary is collapsed to one line and capped at 400 characters.

### web_fetch

Parameters:

| Parameter | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `url` | string | yes | - | Absolute `http://` or `https://` URL, at most 8192 characters, with a hostname and without embedded credentials. |
| `maxChars` | integer | no | `20000` | Maximum number of characters to return, 1000-200000. |

Example call:

```json
{
  "name": "web_fetch",
  "arguments": {
    "url": "https://your-gateway.example.com/article",
    "maxChars": 12000
  }
}
```

The structured response is `{ url, title, content, contentLength, truncated }`.
`contentLength` is the original length reported by the gateway; `content` is the
possibly truncated text. The text rendering starts with `# <title>`, followed by
the content. When the page is longer than `maxChars`, the final line reads
`[truncated: showing 20000 of 54321 characters]` with the actual numbers.

`web_fetch` supports publicly reachable HTML pages only. PDFs, endpoints that
return JSON, login walls, paywalled pages, and private hosts fail. Invalid URLs
(unsupported scheme, missing host, embedded credentials, or excessive length)
are rejected locally without any network request.

## Behavior & limits

- **Retries.** HTTP 408, 429, 500, 502, 503, and 504 responses, plus network
  errors and timeouts, are retried with exponential backoff of roughly 1s, 2s,
  and 4s plus up to 100ms of jitter. When the response carries `Retry-After`,
  that delay is used instead (capped at 30 seconds). Total attempts equal
  `WEB_TOOLS_MAX_RETRIES + 1`.
- **No retries.** HTTP 400, 401, 402, 403, 404, and 413 responses are returned
  immediately as actionable errors.
- **Concurrency.** A single semaphore, shared by both tools, caps in-flight HTTP
  requests at `WEB_TOOLS_MAX_CONCURRENCY`. Additional calls wait in a queue
  rather than failing.
- **Caching.** In practice the gateway serves identical queries from cache for
  about five minutes and identical URLs for about ten minutes. This is observed
  behavior, not a documented guarantee, and it may differ between gateways.
- **Rate limiting.** In practice one key can sustain roughly ten concurrent
  requests. A 429 response does not necessarily include `Retry-After`.
- **`needContent` size.** Full page content is much larger than snippets. In
  testing, requesting 50 results grew the response from roughly 51 KB to roughly
  450 KB. Enable it only when snippets are insufficient, and prefer a smaller
  `count` when you do.
- **Output size.** Search summaries are capped at 400 characters and fetch output
  is capped at `maxChars` (20000 by default). This keeps tool results within
  context budgets.
- **Timeouts.** Each attempt is bounded by `WEB_TOOLS_TIMEOUT_MS`. A timeout is
  retried like a network error.
- **Missing key.** The server starts without `WEB_TOOLS_API_KEY`; tool calls
  return an error explaining how to set it.

These limits describe observed behavior of the gateway, not a contract. Adjust
`WEB_TOOLS_TIMEOUT_MS`, `WEB_TOOLS_MAX_RETRIES`, and `WEB_TOOLS_MAX_CONCURRENCY`
if your gateway behaves differently.

## Troubleshooting

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| `HTTP 401 Unauthorized` | Missing or invalid API key, or the wrong auth style. | Set `WEB_TOOLS_API_KEY` (or `--api-key`) to a valid key. Try `WEB_TOOLS_AUTH_STYLE=x-api-key` if the gateway does not use bearer tokens. |
| `HTTP 402 Payment Required` | The account has insufficient quota. | Check your plan with the gateway operator. |
| `HTTP 403 Forbidden` | The target URL was rejected by policy. | Use another source. |
| `HTTP 404 Not Found` from `web_fetch` | The target is a PDF, a JSON endpoint, a login wall, or a private host. | Use a publicly reachable HTML page. |
| `HTTP 404 Not Found` from `web_search` | The base URL does not point at a compatible gateway. | Verify that `WEB_TOOLS_BASE_URL` ends at the versioned API root and exposes `/tools/search`. |
| `HTTP 429 Too Many Requests` | The gateway or account rate limit was reached. | Wait and retry, or lower `WEB_TOOLS_MAX_CONCURRENCY`. Retries happen automatically up to the configured limit. |
| `Request timed out` | The gateway or page took longer than `WEB_TOOLS_TIMEOUT_MS`. | Raise the timeout, reduce `count`, or disable `needContent`. |
| `Request failed after N attempts` | The gateway is unreachable or the network is down. | Check network connectivity and `WEB_TOOLS_BASE_URL`. |
| `Missing API key: WEB_TOOLS_API_KEY is not set` | The MCP client did not pass the environment variable to the server process. | Add the variable to the client configuration, not only to your interactive shell. |
| `Invalid URL: ...` | The URL failed local validation. | Use an absolute `http://` or `https://` URL with a hostname and no credentials. |

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

`npm test` builds the server and runs the test suite with `node --test
--test-concurrency=1`. The suite starts the built server over stdio and points it
at a local mock HTTP server. It does not contact the internet and does not need a
real API key.

Directory structure:

```text
src/
  index.ts    CLI entry point and stdio server startup
  config.ts   Environment and command-line parsing, validation, help text
  api.ts      HTTP client, retries, concurrency limit, error formatting
  tools.ts    Tool registration, input schemas, handlers
  render.ts   Human-readable text rendering
tests/
  helpers.mjs     Mock HTTP server and stdio client helpers
  cli.test.mjs    CLI flags, help, version, configuration errors
  http.test.mjs   Retries, error parsing, truncation, auth headers
  tools.test.mjs  Tool listing, result mapping, filtering, validation
```

The build uses `tsup` and writes `dist/index.js` with a `#!/usr/bin/env node`
banner. `package.json` points `bin` at that file and publishes only `dist`.

## Security & privacy

- The API key is read from the environment or the command line and is sent only
  to the configured gateway. It is never logged, never included in error text,
  and never returned in tool output.
- Search queries and fetch URLs are sent to the configured gateway. For
  `web_fetch`, the gateway retrieves the page, so the URL is visible to the
  gateway operator.
- The server has no telemetry, analytics, or remote logging.
- Standard output is reserved for MCP messages. Diagnostics go to stderr.
- Do not commit `.env` files or client configuration files that contain real
  keys. See `SECURITY.md` for private vulnerability reporting.

## License

MIT. Copyright (c) 2026 dncore.
