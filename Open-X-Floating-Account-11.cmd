@echo off
REM Dedicated visible Chrome profile for X upstream account 11 (Maldivesuhpsr).
REM Sign in by hand in this window, leave an x.com tab open, then run the capture step.
REM Only one of these windows at a time: they share debugging port 9222.
REM --lang gives this profile its own locale so the pool does not share one Accept-Language.
start "X floating account 11 - Maldivesuhpsr" /wait "C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="D:\mahad1\twitter api\sessions\floating-upstream-account-11" --lang=en-GB --remote-debugging-port=9222 --new-window --no-first-run --no-default-browser-check "https://x.com/i/flow/login"
echo Login window closed. The capture step can now read this profile.
pause
