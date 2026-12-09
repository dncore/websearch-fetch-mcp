import assert from 'node:assert/strict';
import test from 'node:test';

import { connectServer, json, resultText, startMock, TEST_KEY } from './helpers.mjs';

const SAMPLE_RESULTS = [
  {
    title: 'MCP Overview',
    url: 'https://your-gateway.example.com/mcp',
    snippet: 'A short snippet about MCP.',
    summary: 'A longer summary of the MCP overview page.',
    content: 'Full content of the MCP overview page.',
    site_name: 'Example',
    site_icon: 'https://your-gateway.example.com/favicon.ico',
    date: '2025-01-02T03:04:05Z',
    authority: 4,
    rerank_score: 2.24,
  },
  {
    title: 'Second Result',
    url: 'https://your-gateway.example.com/second',
    snippet: 'Second snippet.',
    summary: '',
    content: '',
    site_name: '',
    site_icon: '',
    date: null,
    authority: -1,
    rerank_score: 1.1,
  },
];

test('tools/list exposes web_search and web_fetch with read-only annotations', async (t) => {
  const mock = await startMock((req, res) => json(res, 200, { results: [] }));
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const { tools } = await server.client.listTools();
  assert.equal(tools.length, 2);
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ['web_fetch', 'web_search'],
  );

  for (const tool of tools) {
    assert.equal(tool.annotations?.readOnlyHint, true);
    assert.equal(tool.annotations?.openWorldHint, true);
    assert.equal(tool.annotations?.destructiveHint, false);
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 100);
    assert.ok(tool.inputSchema);
    assert.ok(tool.outputSchema);
  }

  assert.equal(mock.requests.length, 0);
});

test('web_search maps upstream snake_case fields and renders a list', async (t) => {
  const mock = await startMock((req, res, record) => {
    assert.equal(record.method, 'POST');
    assert.equal(record.url, '/v1/tools/search');
    assert.equal(record.headers.authorization, `Bearer ${TEST_KEY}`);
    assert.equal(record.body.query, 'mcp protocol');
    assert.equal(record.body.count, 10);
    assert.equal(record.body.need_content, false);
    assert.equal('ori_question' in record.body, false);
    json(res, 200, { results: SAMPLE_RESULTS });
  });
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'mcp protocol' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.count, 2);
  assert.equal(result.structuredContent.query, 'mcp protocol');
  assert.equal(result.structuredContent.results.length, 2);

  const [first, second] = result.structuredContent.results;
  assert.equal(first.title, 'MCP Overview');
  assert.equal(first.url, 'https://your-gateway.example.com/mcp');
  assert.equal(first.siteName, 'Example');
  assert.equal(first.siteIcon, 'https://your-gateway.example.com/favicon.ico');
  assert.equal(first.date, '2025-01-02T03:04:05Z');
  assert.equal(first.authority, 4);
  assert.equal(first.rerankScore, 2.24);
  assert.equal(first.content, 'Full content of the MCP overview page.');

  assert.equal(second.date, null);
  assert.equal(second.authority, -1);
  assert.equal(second.rerankScore, 1.1);

  const text = resultText(result);
  assert.match(text, /1\. \[2\.24\] MCP Overview/);
  assert.match(text, /https:\/\/your-gateway\.example\.com\/mcp/);
  assert.match(text, /2\. \[1\.10\] Second Result/);
});

test('web_search forwards needContent as need_content and previews content', async (t) => {
  const longContent = `Full text marker. ${'body '.repeat(400)}`;
  const mock = await startMock((req, res, record) => {
    assert.equal(record.body.need_content, true);
    json(res, 200, {
      results: [
        {
          title: 'Content Result',
          url: 'https://your-gateway.example.com/content',
          snippet: 'Short snippet.',
          summary: '',
          content: longContent,
          site_name: 'Example',
          site_icon: '',
          date: null,
          authority: 3,
          rerank_score: 2.5,
        },
      ],
    });
  });
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'content test', needContent: true },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.results[0].content, longContent);
  assert.match(resultText(result), /Full text marker\./);
});

test('web_search forwards oriQuestion as ori_question', async (t) => {
  const mock = await startMock((req, res, record) => {
    assert.equal(record.body.ori_question, 'who wrote it?');
    json(res, 200, { results: [] });
  });
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'original question', oriQuestion: 'who wrote it?' },
  });

  assert.notEqual(result.isError, true);
  assert.equal(mock.requests.length, 1);
});

test('web_search applies minScore to rerankScore', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 200, {
      results: [
        { ...SAMPLE_RESULTS[0], title: 'Low Score', rerank_score: 0.5 },
        { ...SAMPLE_RESULTS[0], title: 'Mid Score', rerank_score: 1.8 },
        { ...SAMPLE_RESULTS[0], title: 'High Score', rerank_score: 2.9 },
      ],
    }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'score test', minScore: 1.5 },
  });

  assert.notEqual(result.isError, true);
  assert.equal(result.structuredContent.count, 2);
  assert.deepEqual(
    result.structuredContent.results.map((item) => item.title),
    ['Mid Score', 'High Score'],
  );

  const text = resultText(result);
  assert.doesNotMatch(text, /Low Score/);
});

test('web_search reports an empty result set caused by minScore', async (t) => {
  const mock = await startMock((req, res) =>
    json(res, 200, {
      results: [
        { ...SAMPLE_RESULTS[0], title: 'Low Score', rerank_score: 0.5 },
        { ...SAMPLE_RESULTS[0], title: 'Mid Score', rerank_score: 1.1 },
        { ...SAMPLE_RESULTS[0], title: 'High Score', rerank_score: 1.9 },
      ],
    }),
  );
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'score filter test', minScore: 2 },
  });

  assert.notEqual(result.isError, true);
  assert.equal(mock.requests.length, 1);
  assert.equal(result.structuredContent.count, 0);
  assert.deepEqual(result.structuredContent.results, []);

  const text = resultText(result);
  assert.match(text, /scored at or above/);
  assert.match(text, /score filter test/);
});

test('web_search rejects count above 50 without calling upstream', async (t) => {
  const mock = await startMock((req, res) => json(res, 200, { results: [] }));
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'too many', count: 51 },
  });

  assert.equal(result.isError, true);
  assert.match(resultText(result), /count|1-50/i);
  assert.equal(mock.requests.length, 0);
});

test('web_search without an API key returns an actionable error', async (t) => {
  const mock = await startMock((req, res) => json(res, 200, { results: [] }));
  const server = await connectServer({
    baseUrl: mock.baseUrl,
    env: { WEB_TOOLS_API_KEY: undefined },
  });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const { tools } = await server.client.listTools();
  assert.equal(tools.length, 2);

  const result = await server.client.callTool({
    name: 'web_search',
    arguments: { query: 'no key' },
  });

  assert.equal(result.isError, true);
  assert.match(resultText(result), /WEB_TOOLS_API_KEY/);
  assert.match(resultText(result), /Fix:/);
  assert.equal(mock.requests.length, 0);
});

test('web_fetch rejects URLs with embedded credentials without calling upstream', async (t) => {
  const mock = await startMock((req, res) => json(res, 200, { title: 'x', content: 'y' }));
  const server = await connectServer({ baseUrl: mock.baseUrl });
  t.after(async () => {
    await server.close();
    await mock.close();
  });

  const result = await server.client.callTool({
    name: 'web_fetch',
    arguments: { url: 'https://user:pass@your-gateway.example.com/private' },
  });

  assert.equal(result.isError, true);
  assert.match(resultText(result), /credentials/);
  assert.equal(mock.requests.length, 0);
});
