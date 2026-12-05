# Local onboarding through per-account proxies

Signs a new X account in on this Windows machine so that everything a page can
read matches the account's proxy: exit IP, timezone, language, number and date
formats, and WebRTC. Nothing here types a credential; a person signs in.

1. `node proxy-relay.cjs <proxies.json> 18091=<proxy-ip> ...`: local-only relays that add the
   proxy login, so Chrome never holds it. `proxies.json` is Webshare's proxy list (it contains
   passwords, so keep it out of this repository).
2. `bash open-browser.sh <profile> <devtools-port> <relay-port> <lang> <accept-lang> <IANA-timezone>`:
   writes the WebRTC preference into a fresh profile, starts Chrome on about:blank, starts
   `tz-keeper.cjs`, and opens X's sign-up page only once the timezone is set.
3. `node probe-location.mjs <port>=<expected-ip>=<expected-zone> ...`: checks every signal from
   inside the browser, run from the project folder so `puppeteer` resolves.

Learned the hard way:
- Chrome on Windows ignores the `TZ` environment variable, so the zone is held with DevTools
  `Emulation.setTimezoneOverride` by `tz-keeper.cjs`. That override lasts only while the keeper
  runs, so keep it running while the window is in use.
- `--force-webrtc-ip-handling-policy` is ignored by current Chrome, and the home IP leaked with
  it set. The profile preference `webrtc.ip_handling_policy = disable_non_proxied_udp`, written
  before the first launch, is what works.
- Pass `--accept-lang` as bare tags (`en-GB,en,fr`). Weighting values (`;q=`) end up inside
  `navigator.languages`, which no real browser shows.
- Check each proxy IP's real location and reputation (e.g. ip-api.com) before using it. Of 25
  Webshare ISP IPs, 13 were flagged as proxies, and the five labelled "Dallas" were in Montreal.
- Match the timezone to where geolocation databases put the IP, not to the provider's label.
