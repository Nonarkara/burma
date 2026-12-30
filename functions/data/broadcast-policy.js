// Only accept station-owned hosts and fixed public playlist locations.
// Neither a directory listing nor a saved snapshot can expand this list.
export const radioRules = {
  'Mizzima FM': ['mizzima-fm', 'မဇ္ဈိမ အက်ဖ်အမ်', ['mizzima.com', 'mizzima.fm']],
  'Thazin FM': ['thazin-fm', 'သဇင် အက်ဖ်အမ်', ['thazinfm.com.mm', 'thazinfm.com']],
  'KBC Radio': ['kbc-radio', 'ကေဘီစီ ရေဒီယို', ['kbc.com.mm']],
  'TNL Radio': ['tnl-radio', 'တီအန်အယ်လ် ရေဒီယို', ['tnlnews.com']],
  'MNR (Myanmar National Radio)': ['mnr', 'မြန်မာ့အမျိုးသား ရေဒီယို', ['mnr.gov.mm']],
};

export const television = [
  ['MRTV-HD','MRTV','မြန်မာ့ရုပ်မြင်သံကြား'],
  ['MRTV-NEWS-HD','MRTV News','အမ်အာတီဗီ သတင်း'],
  ['MRTV-Ent-HD','MRTV Entertainment','အမ်အာတီဗီ ဖျော်ဖြေရေး'],
  ['MRTV-HLUTTAW','Hluttaw','လွှတ်တော်'],
  ['MRTV-FARMER','MRTV Farmer','တောင်သူလယ်သမား'],
  ['MRTV-NRC-HD','MRTV NRC','တိုင်းရင်းသား ရုပ်သံ'],
  ['MRTV-SPORT','MRTV Sports','အမ်အာတီဗီ အားကစား'],
].map(([path,name,nameMy]) => ({
  id: path.toLowerCase(), name, nameMy, kind: 'tv', category: 'myanmar',
  url: 'https://mrtvott.com/cache/' + path + '/master.m3u8',
}));

export function radioAllowed(name, value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      !u.search && !u.hash && u.href === value && u.pathname.length < 256 &&
      Boolean(radioRules[name]?.[2]?.some(h => u.hostname === h || u.hostname.endsWith('.' + h)));
  } catch { return false; }
}

export function enabledStations(snapshot, now) {
  const age = now - Date.parse(snapshot?.completedAt);
  if (!(age >= 0 && age < 3600000) || !Array.isArray(snapshot.directory)) return [];
  return snapshot.directory.flatMap(row => {
    if (!row?.verifiedUrl) return [];
    const station = row.name === 'MRTV streams'
      ? television.find(t => t.url === row.verifiedUrl)
      : radioAllowed(row.name, row.verifiedUrl) && {
        id: radioRules[row.name][0], name: row.name, nameMy: radioRules[row.name][1],
        url: row.verifiedUrl, kind: 'radio',
      };
    if (!station) return [];
    return [{ ...station, lead: row.name, status: 'live', playable: true, edgeProbe: 'live',
      source: 'Scheduled check', checked: snapshot.completedAt.slice(0,10),
      place: 'Myanmar', placeMy: 'မြန်မာ', language: 'Burmese', languageMy: 'မြန်မာ' }];
  });
}
