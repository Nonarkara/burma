// Directory metadata is untrusted. Count listings only. Never fetch, publish
// or play a URL supplied by an index, even if it reports a successful check.
const radio = 'https://de1.api.radio-browser.info/json/stations/bycountrycodeexact/MM';
const tv = 'https://iptv-org.github.io/iptv/countries/mm.m3u';
const aliases = {
  'MNR (Myanmar National Radio)': ['MNR', 'Myanmar National Radio'],
  'MRTV streams': ['MRTV', 'MRTV Radio', 'MRTV Entertainment', 'MRTV Farmer', 'MRTV News', 'MRTV NRC', 'MRTV Sports', 'Hluttaw S & D'],
};
const normalize = name => name.toLowerCase().replace(/\s+/g, '');

async function listings(index) {
  try {
    const res = await fetch(index, {
      signal: AbortSignal.timeout(2500), redirect: 'manual',
      headers: { 'user-agent': 'Pirchchat/1.0 (+https://burma.nonarkara.org)' },
      cf: { cacheTtl: 1800, cacheEverything: true },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (index === radio) {
      const rows = JSON.parse(text);
      if (!Array.isArray(rows) || !rows.length) return null;
      return rows.filter(r => r.countrycode === 'MM' && typeof r.name === 'string' &&
        /^https:\/\//i.test(r.url_resolved || r.url)).map(r => normalize(r.name));
    }
    if (!text.startsWith('#EXTM3U') || !text.includes('#EXTINF:')) return null;
    return Array.from(text.matchAll(/^#EXTINF:.*?,([^\r\n]+)\r?\nhttps:\/\//gm),
      m => normalize(m[1].split(' [')[0]));
  } catch { return null; }
}

export async function checkListings(origins) {
  const [radioNames, tvNames] = await Promise.all([listings(radio), listings(tv)]);
  return origins.map(({ name }) => {
    const names = (aliases[name] || [name]).map(normalize);
    const count = rows => rows === null ? null : rows.filter(n => names.includes(n)).length;
    return { name, radioListings: count(radioNames), tvListings: count(tvNames) };
  });
}
