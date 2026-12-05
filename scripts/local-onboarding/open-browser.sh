#!/usr/bin/env bash
# Opens one onboarding browser whose every location signal matches its proxy:
#   exit IP      via a local relay to the proxy (login never inside Chrome)
#   timezone     held by tz-keeper.cjs from before the first page loads
#   language     --lang / --accept-lang
#   WebRTC       refused any route outside the proxy
# It starts on about:blank; the keeper opens X only after the zone is set.
#   open-browser.sh <profile-name> <devtools-port> <relay-port> <lang> <accept-lang> <IANA timezone> [start-url]
# start-url defaults to the sign-up page; pass https://x.com/i/flow/login to sign an existing account in.
set -u
S="$(cd "$(dirname "$0")" && pwd)"  # the tools live here, and logs are written here
NAME="$1"; DEVPORT="$2"; RELAY="$3"; LANGUAGE="$4"; ACCEPT="$5"; ZONE="$6"; START="${7:-https://x.com/i/flow/signup}"
mkdir -p "/c/Users/mahad/AppData/Local/x-onboarding/$NAME/Default"
# WebRTC must never use a route outside the proxy, or a page can read the real
# IP. The --force-webrtc-ip-handling-policy switch is ignored by this Chrome
# (a probe showed the home IP leaking with it set), so the profile preference is
# written before first launch instead; Chrome honours that one.
PREFS="/c/Users/mahad/AppData/Local/x-onboarding/$NAME/Default/Preferences"
[ -f "$PREFS" ] || printf '%s' '{"webrtc":{"ip_handling_policy":"disable_non_proxied_udp","multiple_routes_enabled":false,"nonproxied_udp_enabled":false}}' > "$PREFS"
nohup "/c/Program Files/Google/Chrome/Application/chrome.exe" \
  --remote-debugging-port="$DEVPORT" \
  --user-data-dir="C:\\Users\\mahad\\AppData\\Local\\x-onboarding\\$NAME" \
  --proxy-server="http://127.0.0.1:$RELAY" \
  --force-webrtc-ip-handling-policy=disable_non_proxied_udp \
  --lang="$LANGUAGE" --accept-lang="$ACCEPT" \
  --no-first-run --no-default-browser-check \
  "about:blank" >/dev/null 2>&1 &
for _ in $(seq 1 30); do
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$DEVPORT/json/version" && break
  sleep 1
done
(cd "$S" && nohup node tz-keeper.cjs "$DEVPORT" "$ZONE" "$START" > "$S/tz-$NAME.log" 2>&1 &)
sleep 6
head -2 "$S/tz-$NAME.log"
