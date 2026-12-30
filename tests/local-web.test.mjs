import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endpoints, stageWeb } from '../scripts/local-web.mjs';

test('development and integration use distinct loopback listeners', () => {
  const listeners = new Set();
  for (const testMode of [false, true]) {
    const ports = endpoints(testMode);
    assert.equal(ports.chatOrigin, 'http://127.0.0.1:' + ports.chat);
    assert.equal(ports.pagesOrigin, 'http://127.0.0.1:' + ports.pages);
    for (const key of ['chat', 'pages', 'chatInspector', 'pagesInspector']) listeners.add(ports[key]);
  }
  assert.equal(listeners.size, 8);
});

test('local client, HTTP and WebSocket permissions agree without editing production', t => {
  const target = mkdtempSync(join(tmpdir(), 'pirchchat-stage-'));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  const client = readFileSync('web/chat-client.js');
  const headers = readFileSync('web/_headers');
  for (const testMode of [false, true]) {
    const ports = endpoints(testMode);
    stageWeb('web', target, ports);
    const policy = readFileSync(join(target, '_headers'), 'utf8');
    assert.ok(policy.includes('connect-src ' + ports.chatOrigin));
    assert.ok(policy.includes('img-src ' + ports.chatOrigin));
    assert.ok(policy.includes(ports.chatOrigin.replace('http:', 'ws:')));
    assert.ok(readFileSync(join(target, 'chat-client.js'), 'utf8').includes(ports.chatOrigin));
  }
  assert.deepEqual(readFileSync('web/chat-client.js'), client);
  assert.deepEqual(readFileSync('web/_headers'), headers);
});

test('repeated staging propagates edits and removes stale files and directories', t => {
  const root = mkdtempSync(join(tmpdir(), 'pirchchat-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const target = join(root, 'target');
  const sync = () => stageWeb(source, target, endpoints(false));
  mkdirSync(join(source, 'nested'), { recursive: true });
  writeFileSync(join(source, 'nested/a'), 'old');
  writeFileSync(join(source, 'b'), 'old');
  sync();
  assert.equal(readFileSync(join(target, 'nested/a'), 'utf8'), 'old');
  rmSync(join(source, 'nested/a'));
  writeFileSync(join(source, 'b'), 'new');
  sync();
  assert.equal(existsSync(join(target, 'nested/a')), false);
  assert.equal(readFileSync(join(target, 'b'), 'utf8'), 'new');
  rmSync(join(source, 'nested'), { recursive: true });
  sync();
  assert.equal(existsSync(join(target, 'nested')), false);
});
