import { endpoints, host, stageWeb } from './local-web.mjs';
// Local Cloudflare workflow. No deployment or remote database operations.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, watch } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const mode = process.argv[2];
if (!['dev', 'test', 'build'].includes(mode)) throw Error('Expected dev, test or build');
const root = resolve('.wrangler/local');
mkdirSync(root, { recursive: true });
process.env.WRANGLER_LOG_PATH = resolve(root, 'logs');
process.env.WRANGLER_SEND_METRICS = 'false';
const config = ['--config', 'chat-worker/wrangler.toml'];
const ports = endpoints(mode === 'test');
let interrupted = false;
const children = new Set();
const state = mode === 'test' ? mkdtempSync(resolve(tmpdir(), 'pirchchat-test-')) : root + '/state';

function run(command, ...args) {
  if (interrupted) throw Error('Interrupted');
  const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  children.add(child);
  return new Promise((done, fail) => {
    child.once('error', fail);
    child.once('close', (code, signal) => {
      children.delete(child);
      if (code === 0) done();
      else fail(Error(command + ' exited with ' + (signal || code)));
    });
  });
}

function stop() {
  // Wrangler launches workerd as a grandchild. Stop only groups we created.
  for (const child of children) {
    if (!child.pid) continue;
    try { process.kill(-child.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    interrupted = true;
    stop();
  });
}

async function available(port) {
  await new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(port, host, () => server.close(done));
  });
}

async function ready(port, path) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch('http://' + host + ':' + port + path, {
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok && (await response.json()).ok) return;
    } catch { /* workerd is still starting */ }
    await sleep(200, undefined, { ref: false });
  }
  throw Error('No healthy local response on port ' + port);
}

let localWeb, watcher, refresh;
async function serve() {
  // Refuse to send fixtures to an existing development session.
  await Promise.all([ports.chat, ports.pages, ports.chatInspector, ports.pagesInspector].map(available));
  await run('wrangler', 'd1', 'execute', 'pirchchat', ...config, '--local',
    '--persist-to', state, '--file', 'chat-worker/schema.sql');
  // Keep the Studio's ports and loopback HTTP permissions out of production.
  const web = mkdtempSync(resolve(tmpdir(), 'pirchchat-web-'));
  localWeb = web;
  if (mode === 'dev') {
    watcher = watch('web', { recursive: true }, () => {
      clearTimeout(refresh);
      refresh = setTimeout(() => {
        try { stageWeb('web', web, ports); }
        catch (error) { console.error('Asset sync failed', error); }
      }, 100);
    });
  }
  stageWeb('web', web, ports);
  // Separate workerd metadata databases prevent SQLite recovery locks.
  const flags = (port, inspector, dir) => [
    '--ip', host, '--persist-to', dir, '--port', String(port), '--inspector-port', String(inspector),
  ];
  const servers = Promise.race([
    run('wrangler', 'dev', '--local', ...config, '--var', 'ALLOWED_ORIGINS:' + ports.pagesOrigin,
      ...flags(ports.chat, ports.chatInspector, state)),
    run('wrangler', 'pages', 'dev', web, '--compatibility-date', '2025-09-01',
      ...flags(ports.pages, ports.pagesInspector, state + '/pages')),
  ]).then(() => { throw Error('Local server stopped'); });
  await Promise.race([servers, Promise.all([
    ready(ports.chat, '/api/rooms'), ready(ports.pages, '/api/quest/scenarios'),
  ])]);
  console.log('Pirchchat ready at ' + ports.pagesOrigin + '/dashboard');
  if (mode === 'dev') return servers;
  await Promise.race([servers, run(process.execPath, 'tests/local-integration.mjs')]);
}

try {
  if (mode === 'build') {
    await run('wrangler', 'pages', 'functions', 'build', 'functions', '--outdir', 'build/functions');
    await run('wrangler', 'deploy', ...config, '--dry-run', '--outdir', resolve('build/chat'));
  } else await serve();
} catch (error) {
  if (!interrupted) throw error;
} finally {
  clearTimeout(refresh);
  watcher?.close();
  const closed = [...children].map(child => new Promise(done => child.once('close', done)));
  stop();
  await Promise.all(closed);
  if (localWeb) rmSync(localWeb, { recursive: true, force: true });
  if (mode === 'test') rmSync(state, { recursive: true, force: true });
}
