import puppeteer from 'puppeteer';

const browserURL = process.env.X_CHROME_DEBUG_URL || 'http://127.0.0.1:9222';
const browser = await puppeteer.connect({ browserURL });
const page = await browser.newPage();
const urls = new Set();

page.on('request', (request) => {
  const url = request.url();
  if (url.includes('/i/api/') || url.includes('/graphql/')) {
    urls.add(url);
  }
});

try {
  await visit('https://x.com/explore');
  await typeSearch('openai');
  await visit('https://x.com/CBSSportsGolazo/status/2049244695218340159/quotes');
  await visit('https://x.com/i/communities/2039269294920618048/topics');
  await visit('https://x.com/i/trends');
  await visit('https://x.com/settings/trends');
  await visit('https://x.com/i/lists/search?q=openai');
} finally {
  await page.close().catch(() => {});
  await browser.disconnect().catch(() => {});
}

console.log(Array.from(urls).sort().join('\n'));

async function visit(url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await wait(4000);
  await page.mouse.wheel({ deltaY: 1200 }).catch(() => {});
  await wait(2000);
}

async function typeSearch(text) {
  const selectors = [
    '[data-testid="SearchBox_Search_Input"]',
    'input[aria-label="Search query"]',
    'input[placeholder="Search"]',
    'input'
  ];
  for (const selector of selectors) {
    const input = await page.$(selector).catch(() => null);
    if (!input) continue;
    await input.click({ clickCount: 3 }).catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.type(text, { delay: 100 }).catch(() => {});
    await wait(4000);
    return;
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
