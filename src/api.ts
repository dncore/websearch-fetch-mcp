import { STATUS_CODES } from 'node:http';

import { VERSION, type Config } from './config.js';

export interface SearchOptions {
  query: string;
  count: number;
  needContent: boolean;
  oriQuestion?: string;
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  summary: string;
  content: string;
  siteName: string;
  siteIcon: string;
  date: string | null;
  authority: number | null;
  rerankScore: number | null;
}

export interface FetchedPage {
  title: string;
  content: string;
}

type RequestKind = 'search' | 'fetch';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ERROR_BODY_CHARS = 300;
const MAX_RETRY_AFTER_MS = 30_000;

const NETWORK_FIX = 'check network connectivity and WEB_TOOLS_BASE_URL.';

function fixForStatus(status: number, kind: RequestKind): string {
  switch (status) {
    case 400:
      return 'check the request parameters; the gateway rejected them as invalid.';
    case 401:
      return 'set WEB_TOOLS_API_KEY (or --api-key) to a valid key.';
    case 402:
      return 'the account has insufficient quota; check your plan with the gateway operator.';
    case 403:
      return 'the target URL was rejected by policy; use another source.';
    case 404:
      return kind === 'fetch'
        ? 'web_fetch only supports publicly reachable HTML pages; PDFs, JSON endpoints, login walls and private hosts fail.'
        : 'verify WEB_TOOLS_BASE_URL points at a compatible gateway that exposes /tools/search.';
    case 408:
      return 'retry later; the gateway could not complete the request in time.';
    case 413:
      return 'reduce the size of the request; the gateway rejected it as too large.';
    case 429:
      return 'wait and retry later; lower WEB_TOOLS_MAX_CONCURRENCY if the problem persists.';
    default:
      if (status >= 500) {
        return 'retry later; the gateway is temporarily unavailable.';
      }
      return 'check WEB_TOOLS_BASE_URL and the gateway status, then retry.';
  }
}

export class WebToolsError extends Error {
  readonly status: number | null;
  readonly statusText: string | null;
  readonly fix: string;

  constructor(
    message: string,
    fix: string,
    status: number | null = null,
    statusText: string | null = null,
  ) {
    super(message);
    this.name = 'WebToolsError';
    this.status = status;
    this.statusText = statusText;
    this.fix = fix;
  }

  toUserMessage(): string {
    const base =
      this.status === null
        ? this.message
        : `HTTP ${this.status} ${this.statusText ?? STATUS_CODES[this.status] ?? 'Error'}: ${this.message}`;
    return `${base.replace(/[.\s]+$/, '')}. Fix: ${this.fix}`;
  }
}

class Semaphore {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
    this.active += 1;
  }

  release(): void {
    this.active -= 1;
    const next = this.waiting.shift();
    if (next !== undefined) next();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeResult(value: unknown): SearchResult {
  if (!isRecord(value)) {
    return {
      title: '',
      url: '',
      snippet: '',
      summary: '',
      content: '',
      siteName: '',
      siteIcon: '',
      date: null,
      authority: null,
      rerankScore: null,
    };
  }

  return {
    title: asString(value.title),
    url: asString(value.url),
    snippet: asString(value.snippet),
    summary: asString(value.summary),
    content: asString(value.content),
    siteName: asString(value.site_name),
    siteIcon: asString(value.site_icon),
    date: asNullableString(value.date),
    authority: asNullableNumber(value.authority),
    rerankScore: asNullableNumber(value.rerank_score),
  };
}

function extractErrorMessage(body: string): string {
  const trimmed = body.trim();
  if (trimmed === '') return 'the gateway returned an empty error body';

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isRecord(parsed)) {
      const error = parsed.error;
      if (typeof error === 'string' && error !== '') return error;
      if (isRecord(error) && typeof error.message === 'string' && error.message !== '') {
        return error.message;
      }
      if (typeof parsed.detail === 'string' && parsed.detail !== '') {
        return parsed.detail;
      }
      if (typeof parsed.message === 'string' && parsed.message !== '') {
        return parsed.message;
      }
    }
  } catch {
    // Fall through to the raw body.
  }

  return trimmed.slice(0, MAX_ERROR_BODY_CHARS);
}

function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;

  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) {
    return Math.min(Number(text) * 1000, MAX_RETRY_AFTER_MS);
  }

  const date = Date.parse(text);
  if (!Number.isNaN(date)) {
    return Math.min(Math.max(0, date - Date.now()), MAX_RETRY_AFTER_MS);
  }

  return null;
}

function describeNetworkError(error: unknown, timeoutMs: number): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return `request timed out after ${timeoutMs} ms`;
    }
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message !== '') {
      return `${error.message}: ${cause.message}`;
    }
    return error.message !== '' ? error.message : error.name;
  }
  return String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class WebToolsClient {
  private readonly semaphore: Semaphore;
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly config: Config,
    fetchImpl?: FetchLike,
  ) {
    this.semaphore = new Semaphore(config.maxConcurrency);
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  hasApiKey(): boolean {
    return this.config.apiKey !== null && this.config.apiKey !== '';
  }

  async search(options: SearchOptions): Promise<SearchResult[]> {
    const body: Record<string, unknown> = {
      query: options.query,
      count: options.count,
      need_content: options.needContent,
    };
    if (options.oriQuestion !== undefined) {
      body.ori_question = options.oriQuestion;
    }

    const data = await this.post('/tools/search', body, 'search');
    if (!isRecord(data) || !Array.isArray(data.results)) {
      throw new WebToolsError(
        'Unexpected response from the gateway: the search response has no results array.',
        'check that WEB_TOOLS_BASE_URL points at a compatible web tools gateway.',
      );
    }

    return data.results.map(normalizeResult);
  }

  async fetchPage(url: string): Promise<FetchedPage> {
    const data = await this.post('/tools/fetch', { url }, 'fetch');
    if (!isRecord(data) || typeof data.content !== 'string') {
      throw new WebToolsError(
        'Unexpected response from the gateway: the fetch response has no content string.',
        'check that WEB_TOOLS_BASE_URL points at a compatible web tools gateway.',
      );
    }

    return { title: asString(data.title), content: data.content };
  }

  private async post(
    path: string,
    body: Record<string, unknown>,
    kind: RequestKind,
  ): Promise<unknown> {
    const totalAttempts = this.config.maxRetries + 1;
    const url = `${this.config.baseUrl}${path}`;

    await this.semaphore.acquire();
    try {
      for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
        let response: Response;
        let text: string;

        try {
          response = await this.fetchImpl(url, {
            method: 'POST',
            headers: this.headers(),
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(this.config.timeoutMs),
          });
          text = await response.text();
        } catch (error) {
          const reason = this.sanitize(describeNetworkError(error, this.config.timeoutMs));
          if (attempt < totalAttempts) {
            await sleep(this.backoff(attempt));
            continue;
          }
          const plural = attempt === 1 ? 'attempt' : 'attempts';
          throw new WebToolsError(`Request failed after ${attempt} ${plural}: ${reason}`, NETWORK_FIX);
        }

        if (!response.ok) {
          const upstreamMessage = this.sanitize(extractErrorMessage(text)).slice(
            0,
            MAX_ERROR_BODY_CHARS,
          );
          if (RETRYABLE_STATUS.has(response.status) && attempt < totalAttempts) {
            const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
            await sleep(retryAfter ?? this.backoff(attempt));
            continue;
          }
          throw new WebToolsError(
            upstreamMessage,
            fixForStatus(response.status, kind),
            response.status,
            response.statusText !== '' ? response.statusText : null,
          );
        }

        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new WebToolsError(
            'Unexpected response from the gateway: the response body was not valid JSON.',
            'check that WEB_TOOLS_BASE_URL points at a compatible web tools gateway.',
          );
        }
      }

      throw new WebToolsError(
        `Request failed after ${totalAttempts} attempts: the gateway did not return a response.`,
        NETWORK_FIX,
      );
    } finally {
      this.semaphore.release();
    }
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': `websearch-fetch-mcp/${VERSION}`,
    };

    const apiKey = this.config.apiKey;
    if (apiKey !== null && apiKey !== '') {
      if (this.config.authStyle === 'x-api-key') {
        headers['x-api-key'] = apiKey;
      } else {
        headers.authorization = `Bearer ${apiKey}`;
      }
    }

    return headers;
  }

  private backoff(attempt: number): number {
    return 1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 100);
  }

  private sanitize(text: string): string {
    const apiKey = this.config.apiKey;
    if (apiKey === null || apiKey === '') return text;
    return text.split(apiKey).join('[redacted]');
  }
}
