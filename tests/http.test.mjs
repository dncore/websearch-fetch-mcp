import assert from 'node:assert/strict';
import test from 'node:test';

import { connectServer, json, resultText, startMock, TEST_KEY } from './helpers.mjs';

test('retries a 429 response and succeeds on the second attempt', async (t) => {
  const mock = await startMock((req, res, record, requests) => {
    if (requests.length === 1) {
      json(
        res,
        429,
        { error: { message: 'rate limited' } },
        { 'retry-after': '0' },
      );
      return;
    }
    json(res, 200, {
      results: [
        {
          title: 'Recovered',
          url: 'https://your-gateway.example.com/recovered',
          snippet: 'Recovered after a retry.',
          summary: '',
          content: '',
          site_name: 'Example',
          site_icon: '',
          date: null,
          authority: 3,
          rerank_score: 2,
        },
      ],
    });
  });
  const server = await connectServer({
    baseUrl: mock.baseUrl,
    env: { WEB_TOOLS_MAX_RETRIES: '3' },
  });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'retry test' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.results[0].title, 'Recovered');
  assert.equal(mock.requests.length, 2);
});

test('formats an exhausted 429 as an actionable HTTP error', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 429, { error: { message: 'too many requests' } }, { 'retry-after': '0' }),
  );
  const server = await connectServer({
    baseUrl: mock.baseUrl,
    env: { WEB_TOOLS_MAX_RETRIES: '0' },
  });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'rate limited' },
  });

  assert.equal(result.isError, true);
  const text = resultText(result);
  assert.match(text, /HTTP 429 Too Many Requests: too many requests\. Fix:/);
  assert.match(text, /WEB_TOOLS_MAX_CONCURRENCY/);
  assert.equal(mock.requests.length, 1);
});

test('reports network failures after the configured attempts', async (t) => {
  const server = await connectServer({ baseUrl: 'http://127.0.0.1:1/v1' });
  t.after(async () => {
    await server.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'unreachable' },
  });

  assert.equal(result.isError, true);
  const text = resultText(result);
  assert.match(text, /Request failed after 1 attempt:/);
  assert.match(text, /Fix: check network connectivity/);
});

test('does not retry a 403 response', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 403, { error: { message: 'forbidden by policy' } }),
  );
  const server = await connectServer({
    baseUrl: mock.baseUrl,
    env: { WEB_TOOLS_MAX_RETRIES: '3' },
  });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'blocked' },
  });

  assert.equal(result.isError, true);
  const text = resultText(result);
  assert.match(text, /HTTP 403 Forbidden/);
  assert.match(text, /forbidden by policy/);
  assert.match(text, /use another source/);
  assert.match(text, /Fix:/);
  assert.equal(mock.requests.length, 1);
});

test('web_fetch 404 suggests using another source', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 404, { error: { message: 'not found' } }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_fetch',
    arguments: { url: 'https://your-gateway.example.com/missing.html' },
  });

  assert.equal(result.isError, true);
  const text = resultText(result);
  assert.match(text, /HTTP 404/);
  assert.match(text, /web_fetch only supports publicly reachable HTML pages/);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].body.url, 'https://your-gateway.example.com/missing.html');
});

test('web_fetch truncates content to maxChars and reports original length', async (t) => {
  const content = 'a'.repeat(5000);
  const mock = await startMock((req, res) =>
    json(res, 200, { title: 'Long Page', content }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_fetch',
    arguments: { url: 'https://your-gateway.example.com/long', maxChars: 1000 },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.truncated, true);
  assert.equal(result.structuredContent.contentLength, 5000);
  assert.equal(result.structuredContent.content.length, 1000);
  assert.equal(result.structuredContent.content, 'a'.repeat(1000));
  assert.equal(result.structuredContent.title, 'Long Page');
  assert.equal(result.structuredContent.url, 'https://your-gateway.example.com/long');

  const text = resultText(result);
  assert.match(text, /^# Long Page\n\n/);
  assert.match(text, /\[truncated: showing 1000 of 5000 characters\]$/);
});

test('web_fetch defaults maxChars to 20000', async (t) => {
  const content = 'b'.repeat(25_000);
  const mock = await startMock((req, res) =>
    json(res, 200, { title: 'Very Long Page', content }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_fetch',
    arguments: { url: 'https://your-gateway.example.com/very-long' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.truncated, true);
  assert.equal(result.structuredContent.contentLength, 25_000);
  assert.equal(result.structuredContent.content.length, 20_000);
});

test('web_fetch returns the full page when content is below maxChars', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 200, { title: 'Short Page', content: 'Hello world.' }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_fetch',
    arguments: { url: 'https://your-gateway.example.com/short' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.truncated, false);
  assert.equal(result.structuredContent.contentLength, 12);
  assert.equal(result.structuredContent.content, 'Hello world.');
  assert.equal(resultText(result), '# Short Page\n\nHello world.');
});

test('401 responses include the API key hint', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 401, { detail: 'Invalid user API key' }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'unauthorized' },
  });

  assert.equal(result.isError, true);
  const text = resultText(result);
  assert.match(text, /HTTP 401 Unauthorized/);
  assert.match(text, /Invalid user API key/);
  assert.match(text, /WEB_TOOLS_API_KEY/);
  assert.equal(mock.requests.length, 1);
});

test('WEB_TOOLS_AUTH_STYLE=x-api-key sends an x-api-key header', async (t) => {
  const mock = await startMock((req, res, record) => {
    assert.equal(record.headers['x-api-key'], TEST_KEY);
    assert.equal(record.headers.authorization, undefined);
    json(res, 200, { results: [] });
  });
  const server = await connectServer({
    baseUrl: mock.baseUrl,
    env: { WEB_TOOLS_AUTH_STYLE: 'x-api-key' },
  });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'header test' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(mock.requests.length, 1);
});

test('WEB_TOOLS_DEFAULT_COUNT controls the default search count', async (t) => {
  const mock = await startMock((req, res, record) => {
    assert.equal(record.body.count, 3);
    json(res, 200, { results: [] });
  });
  const server = await connectServer({
    baseUrl: mock.baseUrl,
    env: { WEB_TOOLS_DEFAULT_COUNT: '3' },
  });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'default count' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(mock.requests.length, 1);
});

test('parses the detail-style authentication error body', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 401, { detail: 'Authorization header required' }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_fetch',
    arguments: { url: 'https://your-gateway.example.com/auth' },
  });

  assert.equal(result.isError, true);
  assert.match(resultText(result), /Authorization header required/);
});
