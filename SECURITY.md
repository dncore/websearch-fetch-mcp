# Security Policy

## Reporting a vulnerability

Please report security issues privately through the repository's GitHub Security
Advisories page ("Report a vulnerability"). Do not open a public issue for a
suspected vulnerability.

Include the affected version, a description of the impact, and reproduction
steps. You will receive a response as soon as possible.

## API keys

Never commit a real API key to this repository or to a client configuration
file that is tracked by git. Pass keys through environment variables or the
`--api-key` command-line option.

This server never logs API keys, never includes them in error messages, and
never returns them in tool output. If you believe a key has leaked, revoke it
with your gateway operator and replace it immediately.

## Scope

The server runs locally and communicates over stdio. It sends search queries
and fetch URLs to the configured gateway; it does not collect telemetry.
