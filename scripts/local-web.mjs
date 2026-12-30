import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const host = '127.0.0.1';

export function endpoints(test) {
  const chat = test ? 28797 : 18797;
  const pages = chat + 1;
  return {
    chat, pages, chatInspector: chat + 500, pagesInspector: pages + 500,
    chatOrigin: 'http://' + host + ':' + chat,
    pagesOrigin: 'http://' + host + ':' + pages,
  };
}

// Reconcile only the private temporary copy. Wrangler skips external symlinks.
// Rewrite local settings before writing so a reload never sees the old ports.
export function stageWeb(source, target, ports) {
  function sync(from, to) {
    mkdirSync(to, { recursive: true });
    const stale = new Set(readdirSync(to));
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isFile()) continue;
      const input = join(from, entry.name);
      const output = join(to, entry.name);
      const exists = stale.delete(entry.name);
      if (entry.isDirectory()) {
        sync(input, output);
        continue;
      }
      let data = readFileSync(input);
      if (input === join(source, 'chat-client.js')) {
        data = Buffer.from(data.toString().replace('http://127.0.0.1:8797', ports.chatOrigin));
      } else if (input === join(source, '_headers')) {
        data = Buffer.from(data.toString().replaceAll(':8797', ':' + ports.chat)
          .replace('connect-src ', 'connect-src ' + ports.chatOrigin + ' ')
          .replace('img-src ', 'img-src ' + ports.chatOrigin + ' '));
      }
      if (!exists || !readFileSync(output).equals(data)) writeFileSync(output, data);
    }
    for (const name of stale) rmSync(join(to, name), { recursive: true, force: true });
  }
  sync(source, target);
}
