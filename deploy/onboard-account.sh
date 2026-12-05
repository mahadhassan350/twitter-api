#!/bin/sh
# Onboard one X account from the server, so it is signed in from the same
# address it will later operate from.
#
#   ./onboard-account.sh start  <name> <locale> [proxy-url]
#   ./onboard-account.sh capture <name>
#   ./onboard-account.sh merge   <name>
#   ./onboard-account.sh stop
#
# The sign-in itself is done by a person through the browser view; nothing here
# types a credential.
#
# WARNING, learned the hard way. This browser runs on Debian, so a session
# captured here reports "X11; Linux x86_64" and sends sec-ch-ua-platform:
# "Linux". The one account onboarded this way was the only Linux account in a
# fleet of twenty-two Windows ones, all on the same egress IP, and X gated it
# out of search within the hour; the Windows accounts on that same IP kept
# working for days. Signing in here removes a weak signal (two addresses for one
# account) and adds a strong one (first login from a datacenter address, on a
# platform almost no consumer uses). admit() in accountAdmission.js now refuses
# such a capture outright. Sign in from an ordinary desktop instead, and use
# this only with a residential proxy and ALLOW_LINUX_SESSION_PLATFORM=1.
set -eu

ACTION="${1:-}"
NAME="${2:-}"
LOCALE="${3:-en-GB}"
PROXY="${4:-}"

ROOT=/opt/twitter-api
PROFILES="$ROOT/production-data/onboarding-profiles"
CONTAINER=onboarding-browser
API=twitter-api-api-1
BROWSER_IP=172.29.0.50

usage() { sed -n '2,12p' "$0"; exit 2; }
[ -n "$ACTION" ] || usage

case "$ACTION" in
  start)
    [ -n "$NAME" ] || usage
    install -d -m 700 "$PROFILES"
    chown -R 1000:1000 "$PROFILES"
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    # A proxy makes the sign-in leave from that account's own address, which is
    # the point: a fleet sharing one IP is the correlation X can see across all
    # of it. Without one it leaves from the shared floating IP.
    PROXY_ARG=""
    [ -n "$PROXY" ] && PROXY_ARG="-e CHROME_PROXY=$PROXY"
    # shellcheck disable=SC2086
    docker run -d --name "$CONTAINER" \
      --network twitter-api_floating-egress --ip "$BROWSER_IP" \
      --security-opt seccomp=unconfined --shm-size=512m --cpus 0.6 --memory 1100m \
      -e CHROME_LANG="$LOCALE" -e PROFILE_DIR="/profiles/$NAME" $PROXY_ARG \
      -v "$PROFILES:/profiles:rw" \
      -p 127.0.0.1:5900:5900 -p 127.0.0.1:6080:6080 \
      onboarding-browser:latest >/dev/null
    sleep 18
    docker exec "$CONTAINER" curl -s --max-time 20 https://www.cloudflare.com/cdn-cgi/trace | grep -E '^(ip|loc)=' || true
    echo
    echo "WARNING: a session captured here reports desktop Linux. That is what"
    echo "cost us the one account onboarded this way. Admission will refuse it"
    echo "unless ALLOW_LINUX_SESSION_PLATFORM=1 is set deliberately."
    [ -z "$PROXY" ] && echo "WARNING: no proxy given, so this leaves from the shared floating IP."
    echo
    echo "Sign in at http://localhost:6080/vnc.html after tunnelling port 6080."
    ;;

  capture)
    [ -n "$NAME" ] || usage
    docker exec \
      -e X_CHROME_DEBUG_URL="http://$BROWSER_IP:9223" \
      -e X_ATTACH_USER_DATA_DIR="/profiles/$NAME" \
      -e ACCOUNT_STORE_PATH="/data/staged-$NAME.json" \
      -e EXISTING_ACCOUNT_STORE_PATH=/data/accounts.json \
      "$API" node scripts/captureAttachedXSession.js
    echo "Captured to /data/staged-$NAME.json"
    ;;

  merge)
    [ -n "$NAME" ] || usage
    echo "--- dry run: admission checks and warnings ---"
    docker exec -e ACCOUNT_STORE_PATH=/data/accounts.json \
      -e STAGED_ACCOUNTS_PATH="/data/staged-$NAME.json" \
      -e DRY_RUN=1 "$API" node scripts/mergeStagedUpstreamAccounts.js
    echo "--- re-run without DRY_RUN to apply, then restart api and worker ---"
    ;;

  stop)
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    echo "Browser stopped; its CPU and memory are back."
    ;;

  *) usage ;;
esac
