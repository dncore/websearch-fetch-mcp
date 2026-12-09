import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { WebToolsError, WebToolsClient } from './api.js';
import type { Config } from './config.js';
import { renderFetchResult, renderSearchResults } from './render.js';

const MISSING_KEY_MESSAGE =
  'Missing API key: WEB_TOOLS_API_KEY is not set. Fix: set WEB_TOOLS_API_KEY (or --api-key) to a valid key.';

const TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  openWorldHint: true,
  destructiveHint: false,
} as const;

const searchResultSchema = z.object({
  title: z.string(),
  url: z.string(),
  snippet: z.string(),
  summary: z.string(),
  content: z.string(),
  siteName: z.string(),
  siteIcon: z.string(),
  date: z.string().nullable(),
  authority: z.number().nullable(),
  rerankScore: z.number().nullable(),
});

const searchOutputSchema = z.object({
  query: z.string(),
  count: z.number(),
  results: z.array(searchResultSchema),
});

const fetchOutputSchema = z.object({
  url: z.string(),
  title: z.string(),
  content: z.string(),
  contentLength: z.number(),
  truncated: z.boolean(),
});

interface TextContentBlock {
  type: 'text';
  text: string;
}

function toolError(message: string): {
  content: TextContentBlock[];
  isError: true;
} {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function errorMessage(error: unknown): string {
  if (error instanceof WebToolsError) return error.toUserMessage();
  if (error instanceof Error) return error.message;
  return String(error);
}

function validateFetchUrl(raw: string): string | null {
  if (raw.length > 8192) {
    return `Invalid URL: length is ${raw.length}, but the maximum is 8192 characters. Fix: pass a shorter URL.`;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'Invalid URL: expected an absolute http:// or https:// URL. Fix: include a scheme and a hostname, for example https://your-gateway.example.com/article.';
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `Invalid URL: unsupported protocol "${url.protocol}". Fix: use an http:// or https:// URL.`;
  }
  if (url.hostname === '') {
    return 'Invalid URL: the URL has no hostname. Fix: use an absolute http:// or https:// URL that includes a host.';
  }
  if (url.username !== '' || url.password !== '') {
    return 'Invalid URL: embedded credentials (user:password@host) are not allowed. Fix: remove the username and password and pass a public http(s) URL.';
  }

  return null;
}

export function registerTools(
  server: McpServer,
  client: WebToolsClient,
  config: Config,
): void {
  server.registerTool(
    'web_search',
    {
      title: 'Web Search',
      description: `Search the public web and return ranked results with titles, URLs, snippets, and source metadata.

Use this tool to discover pages, verify current facts, compare sources, or find URLs before calling web_fetch. Prefer several narrow queries over one broad query. Results are ranked by the gateway: rerankScore ranges from 0 to 3 (scores at or above 1.5 are usually strong), and authority ranges from -1 to 4 (3 or higher indicates a highly authoritative source).

Supported query syntax (passed through to the search backend):
- "exact phrase" matches an exact phrase
- site:example.com limits results to one site
- -site:example.com excludes a site
- -term excludes pages containing the term
- lang:en biases results toward a language
- after:2024-01-01 and before:2024-12-31 limit results by date

Arguments:
- query: search text, 1-128 characters, must not be blank.
- count: maximum number of results, 1-50; defaults to the server's configured default (10 unless overridden).
- needContent: when true, requests full page content for every result. This can make the response tens of times larger; leave it false unless snippets are insufficient.
- minScore: optional client-side filter; results with a rerankScore below this value are dropped. Range 0-3. Results without a score are dropped when this is set.
- oriQuestion: optional original user question, 1-128 characters, passed to the gateway to improve reranking.

Returns structured results plus a compact numbered list. Each result includes title, url, snippet, summary, content, siteName, siteIcon, date, authority, and rerankScore; missing fields are empty strings or null.`,
      inputSchema: z.object({
        query: z
          .string()
          .min(1, { message: 'query must be between 1 and 128 characters' })
          .max(128, { message: 'query must be between 1 and 128 characters' })
          .refine((value) => value.trim().length > 0, { message: 'query must not be blank' })
          .describe('Search query, 1-128 characters. Supports site:, -site:, -term, "exact phrase", lang:, after: and before:.'),
        count: z
          .number()
          .int({ message: 'count must be an integer' })
          .min(1, { message: 'count must be between 1 and 50' })
          .max(50, { message: 'count must be between 1 and 50' })
          .optional()
          .describe('Maximum number of results, 1-50. Defaults to the server default count.'),
        needContent: z
          .boolean()
          .default(false)
          .describe('Request full page content for every result. Significantly increases response size.'),
        minScore: z
          .number()
          .min(0, { message: 'minScore must be between 0 and 3' })
          .max(3, { message: 'minScore must be between 0 and 3' })
          .optional()
          .describe('Drop results whose rerankScore is below this value (0-3). Applied after the search.'),
        oriQuestion: z
          .string()
          .min(1, { message: 'oriQuestion must be between 1 and 128 characters' })
          .max(128, { message: 'oriQuestion must be between 1 and 128 characters' })
          .refine((value) => value.trim().length > 0, { message: 'oriQuestion must not be blank' })
          .optional()
          .describe('Original user question, 1-128 characters, forwarded as ori_question to improve reranking.'),
      }),
      outputSchema: searchOutputSchema,
      annotations: TOOL_ANNOTATIONS,
    },
    async (args) => {
      if (!client.hasApiKey()) return toolError(MISSING_KEY_MESSAGE);

      try {
        const needContent = args.needContent ?? false;
        const results = await client.search({
          query: args.query,
          count: args.count ?? config.defaultCount,
          needContent,
          ...(args.oriQuestion === undefined ? {} : { oriQuestion: args.oriQuestion }),
        });

        const minScore = args.minScore;
        const filtered =
          minScore === undefined
            ? results
            : results.filter(
                (result) => result.rerankScore !== null && result.rerankScore >= minScore,
              );

        return {
          content: [
            {
              type: 'text',
              text: renderSearchResults(args.query, filtered, needContent, minScore),
            },
          ],
          structuredContent: { query: args.query, count: filtered.length, results: filtered },
        };
      } catch (error) {
        return toolError(errorMessage(error));
      }
    },
  );

  server.registerTool(
    'web_fetch',
    {
      title: 'Web Fetch',
      description: `Fetch a single public web page and return its main content as Markdown.

Use this tool after web_search when you need the full text of a specific page, or when the user provides a direct URL. Only publicly reachable HTML pages are supported: PDFs, JSON-only endpoints, login walls, paywalled pages, and private or non-public hosts fail. The page is fetched by the configured gateway, so the URL is sent to that gateway.

Arguments:
- url: absolute http:// or https:// URL, at most 8192 characters, with a hostname and without embedded credentials (user:password@host). Invalid URLs are rejected locally without any network request.
- maxChars: maximum number of characters returned, 1000-200000; defaults to 20000. Longer pages are truncated from the end.

Returns structured data ({url, title, content, contentLength, truncated}) plus a text rendering: a Markdown heading with the page title followed by the content. When truncated, the final line reports how many characters are shown.`,
      inputSchema: z.object({
        url: z
          .string()
          .min(1, { message: 'url must not be empty' })
          .max(8192, { message: 'url must be at most 8192 characters' })
          .describe('Absolute http:// or https:// URL of a public HTML page. Must not contain credentials.'),
        maxChars: z
          .number()
          .int({ message: 'maxChars must be an integer' })
          .min(1000, { message: 'maxChars must be between 1000 and 200000' })
          .max(200000, { message: 'maxChars must be between 1000 and 200000' })
          .default(20_000)
          .describe('Maximum number of characters to return, 1000-200000. Defaults to 20000.'),
      }),
      outputSchema: fetchOutputSchema,
      annotations: TOOL_ANNOTATIONS,
    },
    async (args) => {
      const urlProblem = validateFetchUrl(args.url);
      if (urlProblem !== null) return toolError(urlProblem);
      if (!client.hasApiKey()) return toolError(MISSING_KEY_MESSAGE);

      try {
        const page = await client.fetchPage(args.url);
        const contentLength = page.content.length;
        const truncated = contentLength > args.maxChars;
        const content = truncated ? page.content.slice(0, args.maxChars) : page.content;

        return {
          content: [
            {
              type: 'text',
              text: renderFetchResult(page.title, content, contentLength, truncated),
            },
          ],
          structuredContent: {
            url: args.url,
            title: page.title,
            content,
            contentLength,
            truncated,
          },
        };
      } catch (error) {
        return toolError(errorMessage(error));
      }
    },
  );
}
