#!/bin/sh
# Starts a visible Chrome on a virtual display, reachable over VNC.
#
# Nothing here signs anything in: a person does that, through the VNC view, with
# their own hands. This only provides the browser, on the right IP, with a user
# agent that does not announce automation.
set -eu

mkdir -p "$PROFILE_DIR"

Xvfb "$DISPLAY" -screen 0 "$SCREEN" -nolisten tcp &
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -e "/tmp/.X11-unix/X${DISPLAY#:}" ] && break
  sleep 1
done

fluxbox >/dev/null 2>&1 &

# Give the display a real keyboard map. Without one, X falls back to a layout
# whose modifier handling makes every keystroke arrive shifted.
setxkbmap -display "$DISPLAY" -layout "${KEYBOARD_LAYOUT:-us}" >/dev/null 2>&1 || true

# Clear a latched Caps Lock before anyone connects. The lock lives in the X
# server, not the viewer, so it survives reconnecting and cannot be turned off
# from the browser tab — which is why typing came out in capitals.
if xset -display "$DISPLAY" -q 2>/dev/null | grep -qi "Caps Lock:[[:space:]]*on"; then
  xdotool key --window root Caps_Lock >/dev/null 2>&1 || true
fi

# VNC is bound to the container only; reach it through an SSH tunnel to the
# host. It is never exposed publicly.
#
#   -xkb            use the XKEYBOARD extension, which maps modifiers correctly
#                   instead of guessing
#   -skip_lockkeys  ignore CapsLock and NumLock sent by the viewer, so a lock
#                   state on your own machine cannot latch this display
x11vnc -display "$DISPLAY" -forever -shared -nopw -rfbport 5900 -quiet \
  -xkb -skip_lockkeys &

# noVNC serves the same screen over HTTP, so signing in needs nothing installed
# locally beyond a browser and an SSH tunnel.
websockify --web=/usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &

# Chrome will only bind DevTools to loopback, so expose it on the container's
# own address for the capture step to reach.
socat TCP-LISTEN:9223,fork,reuseaddr TCP:127.0.0.1:9222 >/dev/null 2>&1 &

# A per-account proxy, when one is supplied, so the sign-in leaves from the same
# address that account will operate from later. A fleet sharing one IP is the
# single correlation X can draw across all of it; this is how that is avoided
# from the first request an account ever makes.
PROXY_FLAG=""
if [ -n "${CHROME_PROXY:-}" ]; then
  PROXY_FLAG="--proxy-server=$CHROME_PROXY"
fi

# --lang sets the interface language; --accept-lang sets the Accept-Language the
# session actually reports. Only the second is what X sees, and omitting it is
# why the first account captured here still came out as en-US like every other
# account in the fleet. Both are set so a profile's locale is genuinely its own.
# No --headless, deliberately.
# shellcheck disable=SC2086
exec google-chrome-stable \
  $PROXY_FLAG \
  --user-data-dir="$PROFILE_DIR" \
  --lang="$CHROME_LANG" \
  --accept-lang="$CHROME_LANG" \
  --window-size=1280,860 \
  --no-first-run \
  --no-default-browser-check \
  --disable-dev-shm-usage \
  --remote-debugging-port=9222 \
  --remote-debugging-address=0.0.0.0 \
  "https://x.com/i/flow/login"
