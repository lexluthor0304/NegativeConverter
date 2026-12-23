import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
const root = mkdtempSync(join(tmpdir(), 'nc-mcp-')),
  source = join(root, 'in'),
  target = join(root, 'out');
const client = new Client({ name: 'nc-test', version: '1.0.0' });
const command = process.argv[2] ? resolve(process.argv[2]) : process.execPath;
const prefix = process.argv[2] ? [] : [join(import.meta.dirname, 'server.mjs')];
try {
  mkdirSync(source);
  mkdirSync(target);
  copyFileSync(
    join(import.meta.dirname, '../../negative2positive/test-fixtures/negative-gradient-16.png'),
    join(source, 'test.png')
  );
  await client.connect(new StdioClientTransport({ command, args: [...prefix, source, target] }));
  assert.equal((await client.listTools()).tools.length, 2);
  const call = (name, options = {}) =>
    client.callTool({
      name,
      arguments: { job: 'run', adjustments: { 'test.png': { brightness: 8 } }, ...options }
    });
  assert.ok((await call('plan_scans', { files: ['../out'] })).isError);
  assert.ok((await call('plan_scans', { files: [source] })).isError);
  assert.ok((await call('plan_scans', { adjustments: { 'test.png': { brightness: 101 } } })).isError);
  assert.ok((await call('plan_scans', { profile: '../out/fake.station.json' })).isError);
  const planned = await call('plan_scans');
  assert.equal(planned.structuredContent?.files?.[0].status, 'planned', planned.content[0].text.slice(0, 300));
  assert.ok(!existsSync(join(target, 'run')));
  const first = await call('develop_scans');
  assert.ok(!first.isError, first.content[0].text.slice(0, 460));
  const entry = first.structuredContent.files[0];
  assert.equal(entry.status, 'exported');
  assert.equal(entry.amounts.brightness, 8);
  assert.equal(entry.style, 'natural');
  assert.equal(entry.check.depth, 16);
  assert.equal((await call('develop_scans')).structuredContent.files[0].verified, true);
  assert.equal((await call('plan_scans', { adjustments: {} })).structuredContent.files[0].status, 'failed');
  const job = join(target, 'run', 'batch-1234.json');
  writeFileSync(
    job,
    JSON.stringify({ output: join(target, 'run'), files: [{ input: entry.input, review: ['reviewFrame'] }] })
  );
  const retry = await call('develop_scans', {
    job: 'retry',
    reviewFrom: 'run/batch-1234.json',
    dust: 'fixed',
    proofs: true,
    contact: true
  });
  assert.ok(!retry.isError, retry.content[0].text.slice(0, 600));
  const outputs = retry.structuredContent.files[0].artifacts;
  assert.ok(existsSync(outputs.proof) && existsSync(outputs.mask));
  assert.ok(existsSync(retry.structuredContent.sheets[0]));
  writeFileSync(entry.output, 'corrupt');
  assert.equal((await call('develop_scans')).structuredContent.files[0].status, 'failed');
  console.log('MCP isolation, dry run, 16-bit input, edits, verified restart and changed outputs passed');
} finally {
  await client.close();
  rmSync(root, { recursive: true, force: true });
}
