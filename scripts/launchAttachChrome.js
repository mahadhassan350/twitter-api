import { launchChromeForAttach, waitForDebugEndpoint } from '../src/browser/chromeAttach.js';

const launched = await launchChromeForAttach();
const version = await waitForDebugEndpoint(launched.browserURL);

console.log(JSON.stringify({
  ok: true,
  ...launched,
  browser: version.Browser,
  message: 'Chrome is open with remote debugging. Log in to X there, then run npm run attach:refresh.'
}, null, 2));
