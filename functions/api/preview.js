// Cloudflare Pages Function — link preview (OpenGraph) fetcher.
// Best-effort, 4-second timeout. Returns minimal metadata for chat link cards.

// Hostnames that spell out the address they resolve to. They look like
// ordinary public domains and are not: `127.0.0.1.nip.io` resolves to the
// loopback interface. A literal-IP check cannot see them, because there is
// no literal IP in the name.
const PRIVATE_DNS_NAMES = [
  'nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me', 'vcap.me',
  'traefik.dev', 'local.gd', 'home.arpa', 'localdomain',
];

function isPrivateDnsName(host) {
  return PRIVATE_DNS_NAMES.some((name) => host === name || host.endsWith('.' + name));
}

function publicHttpUrl(value) {
  const u = new URL(value);
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^https?:$/.test(u.protocol) || u.username || u.password ||
      !host.includes('.') || /\.(localhost|local|internal|invalid|test)$/.test(host) ||
      (u.port && u.port !== '80' && u.port !== '443') ||
      host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      isPrivateDnsName(host)) {
    throw new Error('URL must be a public HTTP(S) website');
  }
  return u;
}

// Read a meta tag by its property or name, in whatever order the attributes
// were written. Real pages write both — `<meta content="…" property="og:title">`
// is as common as the reverse, and the old parser demanded property first,
// so those pages previewed with no title at all and no error to show for it.
function metaContent(html, key) {
  const wanted = key.toLowerCase();
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    let name = '';
    let content = null;
    for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const attr = m[1].toLowerCase();
      const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
      if (attr === 'property' || attr === 'name') name = (value || '').toLowerCase();
      else if (attr === 'content') content = value;
    }
    if (name === wanted && content !== null) return content;
  }
  return null;
}

function decodeEntities(value) {
  if (!value) return value || '';
  return value
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code) => {
      if (code[0] !== '#') return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[code.toLowerCase()];
      const number = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)
        ? String.fromCodePoint(number) : '';
    });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const target = url.searchParams.get('url');
  if (!target) {
    return new Response(JSON.stringify({ ok: false, error: 'missing url' }), {
      status: 400,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  }

  let parsed;
  try {
    parsed = publicHttpUrl(target);
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: 'invalid url' }), {
      status: 400,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    return new Response(JSON.stringify({ ok: false, error: 'protocol not allowed' }), {
      status: 400,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  }

  const abort = AbortSignal.timeout(4000);
  try {
    let res;
    for (let redirects = 0; redirects <= 3; redirects++) {
      res = await fetch(parsed.toString(), {
        redirect: 'manual', signal: abort,
        headers: { 'user-agent': 'Pirchchat/0.1 (+link-preview)' },
      });
      if (![301, 302, 303, 307, 308].includes(res.status)) break;
      if (redirects === 3) throw new Error('too_many_redirects');
      const next = res.headers.get('location');
      if (!next) throw new Error('missing_redirect');
      await res.body?.cancel();
      parsed = publicHttpUrl(new URL(next, parsed).href);
    }
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, error: 'fetch_failed', status: res.status }), {
        status: 502,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      });
    }
    const ct = res.headers.get('content-type') || '';
    if (!/text\/html|application\/xhtml/i.test(ct)) {
      return new Response(JSON.stringify({ ok: false, error: 'not_html', contentType: ct }), {
        status: 415,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      });
    }
    const reader = res.body.getReader();
    const chunks = []; let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 512 * 1024) throw new Error('page_too_large');
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const html = new TextDecoder().decode(bytes);
    const pick = (re) => { const m = html.match(re); return m ? m[1] : null; };

    const ogTitle = metaContent(html, 'og:title');
    const ogDesc = metaContent(html, 'og:description');
    const ogImage = metaContent(html, 'og:image');
    const twTitle = metaContent(html, 'twitter:title');
    const twDesc = metaContent(html, 'twitter:description');
    const twImage = metaContent(html, 'twitter:image');
    const htmlTitle = pick(/<title[^>]*>([^<]+)<\/title>/i);

    const title = decodeEntities(ogTitle || twTitle || htmlTitle || parsed.hostname);
    const description = decodeEntities(ogDesc || twDesc || '');
    let image = decodeEntities(ogImage || twImage || '');

    if (image) {
      try { image = publicHttpUrl(new URL(image, parsed).href).href; } catch (e) { image = ''; }
    }

    return new Response(JSON.stringify({
      ok: true,
      url: parsed.toString(),
      host: parsed.hostname,
      title,
      description,
      image,
      fetchedAt: new Date().toISOString(),
    }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=600, s-maxage=600',
      },
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: 'fetch_error' }), {
      status: 504,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  }
}
