import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';

import { SERVER_PATH } from './helpers.mjs';

function run(args, env = {}) {
  return spawnSync(process.execPath, [SERVER_PATH, ...args], {
    encoding: 'utf8',
    env: { ...getDefaultEnvironment(), ...env },
    timeout: 10_000,
  });
}

test('--version prints the version and exits 0', () => {
  const result = run(['--version']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '0.1.0\n');
  assert.equal(result.stderr, '');
});

test('--help prints usage and exits 0', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /--base-url/);
  assert.match(result.stdout, /WEB_TOOLS_API_KEY/);
  assert.equal(result.stderr, '');
});

test('invalid numeric option exits 1 with an English error', () => {
  const result = run(['--timeout-ms', 'nope']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--timeout-ms must be an integer/);
  assert.equal(result.stdout, '');
});

test('out-of-range option exits 1', () => {
  const result = run(['--default-count', '51']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--default-count must be between 1 and 50/);
});

test('invalid environment value exits 1', () => {
  const result = run([], { WEB_TOOLS_AUTH_STYLE: 'basic' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /WEB_TOOLS_AUTH_STYLE must be "bearer" or "x-api-key"/);
});
