const browsers = [];
let cursor = 0;

export async function initPool(size = Number(process.env.BROWSER_POOL_SIZE || 0)) {
  if (size <= 0 || browsers.length > 0) {
    return browsers.length;
  }

  const { default: puppeteer } = await import('puppeteer');
  for (let i = 0; i < size; i += 1) {
    const browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    browsers.push(browser);
  }

  return browsers.length;
}

export function getBrowser() {
  if (browsers.length === 0) {
    throw new Error('Browser pool is empty. Set BROWSER_POOL_SIZE and call initPool first.');
  }

  const browser = browsers[cursor % browsers.length];
  cursor += 1;
  return browser;
}

export async function closePool() {
  while (browsers.length) {
    const browser = browsers.pop();
    await browser.close();
  }
}
