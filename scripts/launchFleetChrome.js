import { launchChromeForAttach, waitForDebugEndpoint } from '../src/browser/chromeAttach.js';

const root = process.env.X_FLEET_PROFILE_ROOT || 'sessions/x-profiles';
const startPort = Number(process.env.X_FLEET_START_PORT || 9300);
const count = Number(process.env.X_FLEET_PROFILE_COUNT || 50);
const batchSize = Number(process.env.X_FLEET_BATCH_SIZE || 3);
const offset = Number(process.env.X_FLEET_PROFILE_OFFSET || 0);

const launched = [];

for (let index = offset; index < Math.min(count, offset + batchSize); index += 1) {
  const accountNumber = index + 1;
  const port = startPort + index;
  const userDataDir = `${root}/account-${String(accountNumber).padStart(3, '0')}`;
  const chrome = await launchChromeForAttach({ port, userDataDir });
  const version = await waitForDebugEndpoint(chrome.browserURL);
  launched.push({
    account: accountNumber,
    port,
    userDataDir: chrome.userDataDir,
    browserURL: chrome.browserURL,
    browser: version.Browser
  });
}

console.log(JSON.stringify({
  launched,
  nextOffset: offset + launched.length,
  xChromeDebugUrls: launched.map((item) => item.browserURL).join(','),
  message: 'Log in to each opened Chrome profile, then run npm run attach:refresh:fleet for the same port range.'
}, null, 2));
