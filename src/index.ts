import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

import { WebToolsClient } from './api.js';
import { ConfigError, VERSION, helpText, parseCli, type CliResult } from './config.js';
import { registerTools } from './tools.js';

async function main(): Promise<void> {
  let cli: CliResult;
  try {
    cli = parseCli(process.argv.slice(2), process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`Error: ${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  if (cli.mode === 'help') {
    process.stdout.write(helpText());
    return;
  }
  if (cli.mode === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  const client = new WebToolsClient(cli.config);
  const server = new McpServer({ name: 'websearch-fetch-mcp', version: VERSION });
  registerTools(server, client, cli.config);

  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal error: ${message}\n`);
  process.exit(1);
});
