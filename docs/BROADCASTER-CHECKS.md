# Broadcaster checks, 2026-12-30

On a fresh catalogue request, [the stations API](https://burma.nonarkara.org/api/stations) checks the [Myanmar Radio Browser index](https://de1.api.radio-browser.info/json/stations/bycountrycodeexact/MM) and [Myanmar IPTV listings](https://iptv-org.github.io/iptv/countries/mm.m3u) alongside the active catalogue. Results cache for 30 minutes. No visitor needs to contact a directory.

The directory field counts matching HTTPS listings by name. A zero means no match and null means that index did not answer successfully. Directory results never set a live badge or pass third-party addresses to a player. A listed feed can still be unreachable or belong to a different broadcaster.

| Historical lead | Evidence from Studio |
| --- | --- |
| Mizzima FM | The legacy domain failed DNS. [Mizzima describes shortwave broadcasts](https://eng.mizzima.com/2026/08/09/37279). Its existing TV channel remains a separate link. |
| Thazin FM | [Online Radio Box](https://onlineradiobox.com/mm/thazin/) and [Live Radio World](https://liveradio.world/radio/thazin-fm/) list different HTTP addresses. One returned an empty response to HEAD and the other timed out. |
| KBC Radio | The historic domain failed DNS. No matching Burmese stream identity verified. |
| TNL Radio | The historic site timed out. No matching Burmese stream identity verified. |
| MNR | The historic domain failed DNS. No separate national radio service verified under this name. |
| MRTV | Seven public TV playlist addresses and the [radio page](https://mrtv.gov.mm/en/radio-live-stream/mrtv-radio) playlist timed out or reset. Keep the radio page as a link only. |

These checks reflect one network and date. They cannot establish permanent closure or general availability.
