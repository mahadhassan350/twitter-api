// Capture exactly what a real signed-in browser sends for SearchTimeline, so we
// can see which header or parameter our server-side request is missing.
// Secrets are never printed: cookies/auth are reported as presence + length only.
import puppeteer from 'puppeteer';
import { writeFile } from 'node:fs/promises';

const profileDir = process.env.PROFILE_DIR;
const out = process.env.OUT || 'real-search-request.json';
const browser = await puppeteer.launch({
  headless: false,
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  userDataDir: profileDir,
  args: ['--no-first-run', '--no-default-browser-check', '--new-window']
});

const SENSITIVE = new Set(['cookie', 'authorization', 'x-csrf-token', 'x-guest-token']);
const captured = [];
const page = await browser.newPage();
page.on('request', req => {
  const m = /\/i\/api\/graphql\/([^/]+)\/([^/?]+)/.exec(req.url());
  if (!m || m[2] !== 'SearchTimeline') return;
  const headers = req.headers();
  const safe = {};
  for (const [k, v] of Object.entries(headers)) {
    safe[k.toLowerCase()] = SENSITIVE.has(k.toLowerCase()) ? `<present len=${String(v).length}>` : v;
  }
  const url = new URL(req.url());
  captured.push({
    queryId: m[1],
    headerNames: Object.keys(headers).map(h => h.toLowerCase()).sort(),
    headers: safe,
    variables: safeJson(url.searchParams.get('variables')),
    features: safeJson(url.searchParams.get('features')),
    fieldToggles: safeJson(url.searchParams.get('fieldToggles'))
  });
});
page.on('response', async res => {
  const m = /\/i\/api\/graphql\/([^/]+)\/SearchTimeline/.exec(res.url());
  if (!m) return;
  const row = captured.find(c => c.queryId === m[1] && c.status === undefined);
  if (row) row.status = res.status();
});

function safeJson(raw) { try { return JSON.parse(raw); } catch { return raw; } }

await page.goto('https://x.com/search?q=openai&src=typed_query', { waitUntil: 'domcontentloaded', timeout: 60000 });
await new Promise(r => setTimeout(r, 12000));
await page.mouse.wheel({ deltaY: 1500 }).catch(() => {});
await new Promise(r => setTimeout(r, 6000));
await browser.close();

await writeFile(out, JSON.stringify(captured, null, 2));
console.log(JSON.stringify({ captured: captured.length, out }));
for (const c of captured) {
  console.log(JSON.stringify({ queryId: c.queryId, status: c.status, headerNames: c.headerNames }));
  console.log(JSON.stringify({ variables: c.variables }));
}
