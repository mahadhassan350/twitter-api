import { getBrowser, initPool } from './browserPool.js';

export async function generateAuthorizedBrowserSession() {
  const targetUrl = process.env.BROWSER_SESSION_URL;
  const cookieName = process.env.BROWSER_SESSION_COOKIE_NAME;

  if (!targetUrl || !cookieName) {
    throw new Error('BROWSER_SESSION_URL and BROWSER_SESSION_COOKIE_NAME are required for browser session generation.');
  }

  await initPool();
  const browser = getBrowser();
  const page = await browser.newPage();

  try {
    await page.goto(targetUrl, {
      waitUntil: 'networkidle2',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
    });

    const settleMs = Number(process.env.BROWSER_SETTLE_MS || 1000);
    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }

    const cookies = await page.cookies();
    const tokenCookie = cookies.find((cookie) => cookie.name === cookieName);

    return {
      token: tokenCookie?.value,
      cookies,
      source: 'browser'
    };
  } finally {
    await page.close();
  }
}
