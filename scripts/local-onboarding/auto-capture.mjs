// Captures each onboarding window's X session the moment it is signed in and
// on the home feed, without waiting to be asked.
//
// Every account whose window was closed before capture was lost: X logged it out
// as soon as the profile was reopened (11 of 11). Every account captured while
// its window was open kept working. So capture must not depend on anyone
// remembering to ask for it before closing a window.
//
// Only a signed-in /home page counts. Sessions seen part-way through sign-up
// (/i/jf/onboarding/web) were the ones X revoked, so they are never captured.
//
//   node auto-capture.mjs <staging-dir> <minutes-to-run> <port>=<profile> ...
// Writes <staging-dir>/staged-<profile>.json per account and logs to
// <staging-dir>/auto-capture.log. Stops when every window is captured or time is up.
import puppeteer from 'puppeteer';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [, , outDir, minutes, ...specs] = process.argv;
const deadline = Date.now() + Number(minutes || 120) * 60000;
const done = new Set();
const log = (message) => appendFileSync(join(outDir, 'auto-capture.log'), `${new Date().toISOString()} ${message}\n`);
log(`watching ${specs.join(' ')} for ${minutes} min`);

while (Date.now() < deadline && done.size < specs.length) {
  for (const spec of specs) {
    const [port, profile] = spec.split('=');
    if (done.has(profile)) continue;
    let ready = false;
    try {
      const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` });
      for (const page of await browser.pages()) {
        if (!/^https:\/\/(www\.)?x\.com\/home/.test(page.url())) continue;
        const names = new Set((await page.cookies('https://x.com')).map((c) => c.name));
        if (names.has('auth_token') && names.has('ct0') && names.has('twid')) ready = true;
      }
      await browser.disconnect();
    } catch { /* window closed or still starting */ }
    if (!ready) continue;
    const out = join(outDir, `staged-${profile}.json`);
    const result = spawnSync(process.execPath, ['scripts/captureAttachedXSession.js'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        X_CHROME_DEBUG_PORT: port,
        ACCOUNT_STORE_PATH: out,
        EXISTING_ACCOUNT_STORE_PATH: 'sessions/accounts.json',
        X_ATTACH_USER_DATA_DIR: `C:\\Users\\mahad\\AppData\\Local\\x-onboarding\\${profile}`,
        X_ATTACH_PROFILE_DIRECTORY: 'Default'
      }
    });
    if (existsSync(out)) {
      done.add(profile);
      log(`captured ${profile} (port ${port}): ${result.stdout.trim()}`);
    } else {
      log(`capture failed ${profile} (port ${port}): ${(result.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'unknown'}`);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 4000));
}
log(`stopped: captured ${done.size} of ${specs.length}`);
