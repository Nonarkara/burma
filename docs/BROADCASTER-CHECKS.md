# Broadcaster checks, 2026-12-30

The five-minute Cloudflare Worker trigger checks the last run time in R2. Once 30 minutes have passed it reads the [Myanmar Radio Browser index](https://de1.api.radio-browser.info/json/stations/bycountrycodeexact/MM) and [Myanmar IPTV listings](https://iptv-org.github.io/iptv/countries/mm.m3u). No visitor or Studio session is needed. The [saved result](https://pirchchat-chat.drnon.workers.dev/api/broadcast-checks) contains trigger and completion times, listing counts and probe counts. A null listing count means that directory failed. Zero means no matching HTTPS listing.

[The catalogue](https://burma.nonarkara.org/api/stations) reads the saved result, with a one-minute browser cache. It enables at most one feed per lead and removes the gap row on success. The next failed check withdraws that player. Results expire after an hour even if the Worker stops.

Radio requires an exact Myanmar directory match with a successful directory check, a station-specific HTTPS host, no redirect, an audio response to HEAD and no conflicting station name. Only two eligible radio URLs per station are tested per run. TV checks seven fixed public MRTV playlist locations independently of the directory. A live-format HLS playlist and reachable segment headers must support browser cross-origin access. Checks do not play audio or download segments. Unknown hosts and HTTP-only streams remain excluded.

## Initial evidence

| Historical lead | Evidence from Studio |
| --- | --- |
| Mizzima FM | The legacy domain failed DNS. [Mizzima describes shortwave broadcasts](https://eng.mizzima.com/2026/08/09/37279). Its existing TV channel remains a separate link. |
| Thazin FM | [Online Radio Box](https://onlineradiobox.com/mm/thazin/) and [Live Radio World](https://liveradio.world/radio/thazin-fm/) list different HTTP addresses. One returned an empty response to HEAD and the other timed out. |
| KBC Radio | The historic domain failed DNS. No matching Burmese stream identity verified. |
| TNL Radio | The historic site timed out. No matching Burmese stream identity verified. |
| MNR | The historic domain failed DNS. No separate national radio service verified under this name. |
| MRTV | Seven public TV playlist addresses and the [radio page](https://mrtv.gov.mm/en/radio-live-stream/mrtv-radio) playlist timed out or reset. Keep the radio page as a link only. |

These checks reflect one network and date. They cannot establish permanent closure or general availability.
