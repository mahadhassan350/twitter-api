import { findChromeProfileByEmail } from '../src/browser/chromeProfiles.js';

const email = process.env.CHROME_PROFILE_EMAIL;
if (!email) {
  throw new Error('Set CHROME_PROFILE_EMAIL to find a Chrome profile.');
}

const profile = await findChromeProfileByEmail(email);
console.log(JSON.stringify(profile, null, 2));
