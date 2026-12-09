import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SERVER_PATH = path.join(ROOT, 'dist', 'index.js');
export const TEST_KEY = 'YOUR_API_KEY';

export function json(res, status, payload, extraHeaders = {}) {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
    ...extraHeaders,
  });
  res.end(text);
}

export async function startMock(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);

    const rawBody = Buffer.concat(chunks).toString('utf8');
    let body = null;
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = null;
    }

    const record = { method: req.method, url: req.url, headers: req.headers, body, rawBody };
    requests.push(record);

    try {
      await handler(req, res, record, requests);
    } catch (error) {
      if (!res.headersSent) {
        json(res, 500, { error: { message: String(error) } });
      } else {
        res.destroy(error);
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export async function connectServer({ baseUrl, env = {} }) {
  const childEnv = {
    ...getDefaultEnvironment(),
    WEB_TOOLS_BASE_URL: baseUrl,
    WEB_TOOLS_API_KEY: TEST_KEY,
    WEB_TOOLS_TIMEOUT_MS: '5000',
    WEB_TOOLS_MAX_RETRIES: '0',
    WEB_TOOLS_MAX_CONCURRENCY: '8',
    WEB_TOOLS_DEFAULT_COUNT: '10',
    ...env,
  };
  for (const [key, value] of Object.entries(childEnv)) {
    if (value === undefined) delete childEnv[key];
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_PATH],
    env: childEnv,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'websearch-fetch-mcp-tests', version: '0.1.0' });

  try {
    await client.connect(transport);
  } catch (error) {
    await transport.close().catch(() => {});
    throw error;
  }

  return {
    client,
    transport,
    async close() {
      await client.close();
    },
  };
}

export function resultText(result) {
  return (result.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}
