// Link preview — the metadata parser must read real pages, and the fetcher
// must not be a doorway to a machine that is not a public website.
//
// What this guards:
//   1. OpenGraph and Twitter tags are matched regardless of attribute order.
//      The old parser demanded `property` before `content`, so a page that
//      wrote `<meta content="…" property="og:title">` produced a preview
//      with no title at all — silently, with no error anywhere.
//   2. Hostnames that are spelled out but resolve to a private address are
//      refused. `127.0.0.1.nip.io` is a public-looking name that resolves
//      to the loopback interface; the old literal-IP check cannot see it.
//   3. A redirect to one of those hosts is refused as well.
//   4. A page that declares no metadata at all still answers with the
//      hostname, never a crash.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sourceUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const { onRequestGet: preview } = await import(sourceUrl(fs.readFileSync('functions/api/preview.js', 'utf8')));

const ask = (url) => preview({ request: new Request('https://site.test/api/preview?url=' + encodeURIComponent(url)) });

function withFetch(html, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(html, { headers: { 'content-type': 'text/html' } });
  try { return fn(); } finally { globalThis.fetch = original; }
}

test('a meta tag written content-first is still read', async () => {
  const html = '<html><head>'
    + '<meta content="Community update in Mae Sot" property="og:title">'
    + '<meta content="A short summary." property="og:description">'
    + '<meta content="https://cdn.example.org/cover.png" property="og:image">'
    + '</head><body></body></html>';
  await withFetch(html, async () => {
    const body = await (await ask('https://publisher.example.org/story')).json();
    assert.equal(body.ok, true);
    assert.equal(body.title, 'Community update in Mae Sot');
    assert.equal(body.description, 'A short summary.');
    assert.equal(body.image, 'https://cdn.example.org/cover.png');
  });
});

test('a meta tag written property-first is still read', async () => {
  const html = '<html><head><meta property="og:title" content="Title first">'
    + '<meta name="twitter:title" content="Twitter title"></head></html>';
  await withFetch(html, async () => {
    const body = await (await ask('https://publisher.example.org/story')).json();
    assert.equal(body.title, 'Title first');
  });
});

test('a twitter-only page still gets its title', async () => {
  const html = '<html><head><meta name="twitter:title" content="Only Twitter"></head></html>';
  await withFetch(html, async () => {
    const body = await (await ask('https://publisher.example.org/story')).json();
    assert.equal(body.title, 'Only Twitter');
  });
});

test('a page with no metadata answers with the hostname rather than failing', async () => {
  await withFetch('<html><body>nothing here</body></html>', async () => {
    const res = await ask('https://publisher.example.org/story');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.title, 'publisher.example.org');
  });
});

test('a hostname that resolves to a private address is refused', async () => {
  for (const url of [
    'http://127.0.0.1.nip.io/',
    'http://10.0.0.1.sslip.io/',
    'http://192.168.1.1.xip.io/',
    'http://169.254.169.254.nip.io/',
    'http://localtest.me/',
    'http://lvh.me/',
    'http://vcap.me/',
    'http://traefik.dev/',
    'http://anything.home.arpa/',
    'http://anything.localdomain/',
  ]) {
    const res = await ask(url);
    assert.equal(res.status, 400, url + ' must be refused');
    assert.equal((await res.json()).error, 'invalid url', url);
  }
});

test('a redirect into a private address is refused', async () => {
  const original = globalThis.fetch;
  let fetches = 0;
  try {
    globalThis.fetch = async () => {
      fetches++;
      return new Response('', { status: 302, headers: { location: 'http://127.0.0.1.nip.io/' } });
    };
    const res = await ask('https://publisher.example.org/story');
    assert.equal(res.status, 504);
    assert.equal(fetches, 1, 'the redirect must not be followed');
  } finally { globalThis.fetch = original; }
});
