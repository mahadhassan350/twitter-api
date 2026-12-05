import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export function parseProfileSpec(spec) {
  const [userDataDir, profileDirectory] = spec.split('::');
  return {
    userDataDir,
    profileDirectory: profileDirectory || undefined
  };
}

export async function findChromeProfileByEmail(email, chromeUserDataDir = defaultChromeUserDataDir()) {
  const localStatePath = join(chromeUserDataDir, 'Local State');
  const localState = JSON.parse(await readFile(localStatePath, 'utf8'));
  const profiles = localState.profile?.info_cache || {};

  for (const [profileDirectory, profile] of Object.entries(profiles)) {
    if (profile.user_name === email) {
      return {
        userDataDir: chromeUserDataDir,
        profileDirectory,
        name: profile.name,
        userName: profile.user_name,
        gaiaName: profile.gaia_name
      };
    }
  }

  return null;
}

export function defaultChromeUserDataDir() {
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data');
  }

  if (process.platform === 'darwin') {
    return join(process.env.HOME, 'Library', 'Application Support', 'Google', 'Chrome');
  }

  return join(process.env.HOME, '.config', 'google-chrome');
}
