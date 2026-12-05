/**
 * Verifies every configured credential actually works, before the agent relies on
 * it unattended at 3am. Read-only: nothing here publishes or changes anything.
 */

import { config, validate, halted, haltReason } from './config.js';
import { implementedActions } from './executor.js';
import * as github from './adapters/github.js';
import * as telegram from './adapters/telegram.js';
import memory from './memory/store.js';

const results = [];
const check = async (name, fn, { required = false } = {}) => {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message, required });
  }
};

await check('config', async () => {
  const problems = validate({ requireTelegram: false });
  if (problems.length) throw new Error(problems.join(' | '));
  return 'all required values present';
}, { required: true });

await check('memory', async () => {
  const info = await memory.init();
  return `${info.backend} — ${info.location}`;
}, { required: true });

await check('anthropic', async () => {
  if (!config.anthropicKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': config.anthropicKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 8,
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
    }),
  });
  if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 160)}`);
  return `${config.model} reachable`;
}, { required: true });

await check('github', async () => {
  const me = await github.whoami();
  const repos = await github.listRepos();
  return `authenticated as ${me.login}; ${repos.length} repo(s) under ${config.github.org}`;
}, { required: true });

await check('telegram', async () => {
  if (!telegram.available()) throw new Error('not configured — run: npm run auth:telegram');
  await telegram.notify('Doctor check: approval gate reachable.');
  return 'message delivered';
}, { required: true });

await check('rapidapi key', async () => {
  if (!config.product.rapidApiKey) throw new Error('not set — generated examples will not show real output');
  const response = await fetch(`https://${config.product.rapidApiHost}/user/by-username?username=elonmusk`, {
    headers: {
      'X-RapidAPI-Key': config.product.rapidApiKey,
      'X-RapidAPI-Host': config.product.rapidApiHost,
    },
  });
  if (!response.ok) throw new Error(`live call returned ${response.status}`);
  return 'live API call succeeded';
});

await check('devto', async () => {
  if (!config.devto.apiKey) throw new Error('not set (optional)');
  const response = await fetch('https://dev.to/api/users/me', { headers: { 'api-key': config.devto.apiKey } });
  if (!response.ok) throw new Error(`${response.status}`);
  return `authenticated as ${(await response.json()).username}`;
});

const pad = Math.max(...results.map((r) => r.name.length));
console.log('');
for (const r of results) {
  console.log(`${r.ok ? 'ok  ' : r.required ? 'FAIL' : 'skip'}  ${r.name.padEnd(pad)}  ${r.detail}`);
}

console.log(`\nImplemented actions: ${implementedActions.join(', ')}`);
if (halted()) console.log(`\nHALT file present — ${haltReason()}`);

const failed = results.filter((r) => !r.ok && r.required);
console.log(failed.length ? `\n${failed.length} required check(s) failed.` : '\nAll required checks passed.');

await memory.close();
process.exit(failed.length ? 1 : 0);
