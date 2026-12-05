import { spawn } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function launchChromeForAttach(options = {}) {
  const chromePath = options.chromePath || process.env.X_CHROME_PATH || defaultChromePath();
  const port = Number(options.port || process.env.X_CHROME_DEBUG_PORT || 9222);
  const userDataDir = resolve(options.userDataDir || process.env.X_ATTACH_USER_DATA_DIR || 'sessions/chrome-attach');
  const profileDirectory = options.profileDirectory || process.env.X_ATTACH_PROFILE_DIRECTORY;

  await access(chromePath);
  await mkdir(userDataDir, { recursive: true });

  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
    'https://x.com/home'
  ];

  if (profileDirectory) {
    args.splice(3, 0, `--profile-directory=${profileDirectory}`);
  }

  const child = spawn(chromePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.unref();

  return {
    port,
    userDataDir,
    profileDirectory,
    browserURL: `http://127.0.0.1:${port}`
  };
}

export async function waitForDebugEndpoint(browserURL, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${browserURL}/json/version`);
      if (response.ok) return response.json();
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Chrome debug endpoint not ready at ${browserURL}`);
}

function defaultChromePath() {
  if (process.platform === 'win32') {
    return join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe');
  }
  if (process.platform === 'darwin') {
    return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  }
  return '/usr/bin/google-chrome';
}
