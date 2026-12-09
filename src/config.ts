export const VERSION = '0.1.0';

export const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_MAX_CONCURRENCY = 8;
export const DEFAULT_COUNT = 10;

export type AuthStyle = 'bearer' | 'x-api-key';

export interface Config {
  baseUrl: string;
  apiKey: string | null;
  authStyle: AuthStyle;
  timeoutMs: number;
  maxRetries: number;
  maxConcurrency: number;
  defaultCount: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

interface SourcedValue {
  value: string;
  label: string;
}

interface RawConfig {
  baseUrl?: SourcedValue;
  apiKey?: SourcedValue;
  authStyle?: SourcedValue;
  timeoutMs?: SourcedValue;
  maxRetries?: SourcedValue;
  maxConcurrency?: SourcedValue;
  defaultCount?: SourcedValue;
}

export type CliResult =
  | { mode: 'help' }
  | { mode: 'version' }
  | { mode: 'run'; config: Config };

function envValue(env: NodeJS.ProcessEnv, name: string): SourcedValue | undefined {
  const value = env[name];
  if (value === undefined || value === '') return undefined;
  return { value, label: name };
}

export function parseCli(argv: string[], env: NodeJS.ProcessEnv): CliResult {
  // Handle informational flags before validating configuration so that
  // `--help` and `--version` always work, even with a broken environment.
  if (argv.includes('--help')) return { mode: 'help' };
  if (argv.includes('--version')) return { mode: 'version' };

  const raw: RawConfig = {
    baseUrl: envValue(env, 'WEB_TOOLS_BASE_URL'),
    apiKey: envValue(env, 'WEB_TOOLS_API_KEY'),
    authStyle: envValue(env, 'WEB_TOOLS_AUTH_STYLE'),
    timeoutMs: envValue(env, 'WEB_TOOLS_TIMEOUT_MS'),
    maxRetries: envValue(env, 'WEB_TOOLS_MAX_RETRIES'),
    maxConcurrency: envValue(env, 'WEB_TOOLS_MAX_CONCURRENCY'),
    defaultCount: envValue(env, 'WEB_TOOLS_DEFAULT_COUNT'),
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === undefined) break;
    if (!token.startsWith('--')) {
      throw new ConfigError(`Unexpected argument "${token}". Run with --help for usage.`);
    }

    const equals = token.indexOf('=');
    const flag = equals === -1 ? token : token.slice(0, equals);
    let value: string | undefined;
    if (equals === -1) {
      i += 1;
      value = argv[i];
    } else {
      value = token.slice(equals + 1);
    }
    if (value === undefined) {
      throw new ConfigError(`Option ${flag} requires a value.`);
    }

    switch (flag) {
      case '--base-url':
        raw.baseUrl = { value, label: flag };
        break;
      case '--api-key':
        if (value === '') throw new ConfigError('Option --api-key must not be empty.');
        raw.apiKey = { value, label: flag };
        break;
      case '--auth-style':
        raw.authStyle = { value, label: flag };
        break;
      case '--timeout-ms':
        raw.timeoutMs = { value, label: flag };
        break;
      case '--max-retries':
        raw.maxRetries = { value, label: flag };
        break;
      case '--max-concurrency':
        raw.maxConcurrency = { value, label: flag };
        break;
      case '--default-count':
        raw.defaultCount = { value, label: flag };
        break;
      default:
        throw new ConfigError(`Unknown option "${flag}". Run with --help for usage.`);
    }
  }

  return { mode: 'run', config: validateConfig(raw) };
}

function validateConfig(raw: RawConfig): Config {
  return {
    baseUrl: parseBaseUrl(raw.baseUrl),
    apiKey: raw.apiKey?.value ?? null,
    authStyle: parseAuthStyle(raw.authStyle),
    timeoutMs: parseInteger(raw.timeoutMs, 'timeout', DEFAULT_TIMEOUT_MS, 1),
    maxRetries: parseInteger(raw.maxRetries, 'max retries', DEFAULT_MAX_RETRIES, 0),
    maxConcurrency: parseInteger(raw.maxConcurrency, 'max concurrency', DEFAULT_MAX_CONCURRENCY, 1),
    defaultCount: parseInteger(raw.defaultCount, 'default count', DEFAULT_COUNT, 1, 50),
  };
}

function parseBaseUrl(source: SourcedValue | undefined): string {
  if (source === undefined) return DEFAULT_BASE_URL;

  let parsed: URL;
  try {
    parsed = new URL(source.value.trim());
  } catch {
    throw new ConfigError(`${source.label} must be a valid absolute URL, got "${source.value}".`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError(`${source.label} must use http or https, got "${parsed.protocol}".`);
  }
  if (parsed.hostname === '') {
    throw new ConfigError(`${source.label} must include a hostname.`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new ConfigError(`${source.label} must not contain embedded credentials.`);
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new ConfigError(`${source.label} must not include a query string or fragment.`);
  }

  return parsed.toString().replace(/\/+$/, '');
}

function parseAuthStyle(source: SourcedValue | undefined): AuthStyle {
  if (source === undefined) return 'bearer';
  if (source.value === 'bearer' || source.value === 'x-api-key') return source.value;
  throw new ConfigError(
    `${source.label} must be "bearer" or "x-api-key", got "${source.value}".`,
  );
}

function parseInteger(
  source: SourcedValue | undefined,
  description: string,
  fallback: number,
  min: number,
  max?: number,
): number {
  if (source === undefined) return fallback;

  const text = source.value.trim();
  if (!/^\d+$/.test(text)) {
    throw new ConfigError(`${source.label} must be an integer, got "${source.value}".`);
  }

  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || (max !== undefined && value > max)) {
    const range = max === undefined ? `at least ${min}` : `between ${min} and ${max}`;
    throw new ConfigError(
      `${source.label} must be ${range} (${description}), got "${source.value}".`,
    );
  }

  return value;
}

export function helpText(): string {
  return `websearch-fetch-mcp ${VERSION}
MCP server exposing web search and web fetch tools over a compatible gateway.

Usage:
  websearch-fetch-mcp [options]

Options:
  --base-url <url>        Gateway base URL (default: ${DEFAULT_BASE_URL})
  --api-key <key>         API key sent to the gateway
  --auth-style <style>    "bearer" or "x-api-key" (default: bearer)
  --timeout-ms <ms>       Per-request timeout in milliseconds (default: ${DEFAULT_TIMEOUT_MS})
  --max-retries <n>       Extra attempts for retryable errors (default: ${DEFAULT_MAX_RETRIES})
  --max-concurrency <n>   Maximum in-flight requests (default: ${DEFAULT_MAX_CONCURRENCY})
  --default-count <n>     Result count when web_search omits count (default: ${DEFAULT_COUNT})
  --help                  Print this help and exit
  --version               Print the version and exit

Environment variables:
  WEB_TOOLS_BASE_URL, WEB_TOOLS_API_KEY, WEB_TOOLS_AUTH_STYLE,
  WEB_TOOLS_TIMEOUT_MS, WEB_TOOLS_MAX_RETRIES, WEB_TOOLS_MAX_CONCURRENCY,
  WEB_TOOLS_DEFAULT_COUNT

Command-line options take precedence over environment variables.
The server speaks MCP over stdio; diagnostics are written to stderr.
`;
}
