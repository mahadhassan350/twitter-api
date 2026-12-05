/**
 * Configuration, guardrails, and the kill switch.
 *
 * Everything the agent is allowed to do is expressed here rather than scattered
 * through the adapters, so the blast radius of a bad plan is readable in one file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.join(HERE, '..');
export const REPO_ROOT = path.join(ROOT, '..');
export const OUT_DIR = path.join(ROOT, 'out');
export const HALT_FILE = path.join(ROOT, 'HALT');

/** Minimal .env loader — avoids a dependency for six lines of parsing. */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(ROOT, '.env'));

const str = (name, fallback = '') => (process.env[name] || fallback).trim();
const num = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) ? n : fallback;
};
const bool = (name, fallback = false) => {
  const v = str(name).toLowerCase();
  if (!v) return fallback;
  return v === '1' || v === 'true' || v === 'yes';
};

export const config = {
  anthropicKey: str('ANTHROPIC_API_KEY'),
  model: str('GROWTH_MODEL', 'claude-opus-5'),

  github: {
    token: str('GITHUB_TOKEN'),
    org: str('GITHUB_ORG', 'socialdata-api'),
  },

  telegram: {
    token: str('TELEGRAM_BOT_TOKEN'),
    chatId: str('TELEGRAM_CHAT_ID'),
  },

  postgresDsn: str('GROWTH_POSTGRES_DSN'),

  product: {
    listingUrl: str('RAPIDAPI_LISTING_URL', 'https://rapidapi.com/mahadxasan0013/api/twitter-x-api8'),
    rapidApiHost: str('RAPIDAPI_HOST', 'twitter-x-api8.p.rapidapi.com'),
    rapidApiKey: str('RAPIDAPI_KEY'),
    specPath: path.join(REPO_ROOT, 'openapi.rapidapi.json'),
  },

  registries: {
    npmToken: str('NPM_TOKEN'),
    pypiToken: str('PYPI_TOKEN'),
  },

  devto: { apiKey: str('DEVTO_API_KEY') },

  youtube: {
    clientId: str('YOUTUBE_CLIENT_ID'),
    clientSecret: str('YOUTUBE_CLIENT_SECRET'),
    refreshToken: str('YOUTUBE_REFRESH_TOKEN'),
  },

  cycleMinutes: num('CYCLE_MINUTES', 60),
  maxProposalsPerDay: num('MAX_PROPOSALS_PER_DAY', 8),
  dryRun: bool('DRY_RUN', false),
};

/**
 * What the agent may do on its own, and what needs a human tap.
 *
 * `auto` actions are reversible, free, and confined to surfaces we own.
 * Everything else proposes and waits. The daily caps exist because the failure
 * mode of a content agent is not one bad post, it is forty mediocre ones.
 */
export const ACTIONS = {
  // Fully autonomous.
  'sdk.generate': { auto: true, perDay: 4, description: 'Regenerate SDKs from the OpenAPI spec.' },
  'github.repo.sync': { auto: true, perDay: 6, description: 'Push generated SDK/example code to a repo we own.' },
  'github.readme.update': { auto: true, perDay: 4, description: 'Update a README in a repo we own.' },
  'example.build': { auto: true, perDay: 3, description: 'Build a runnable example project.' },
  'research.read': { auto: true, perDay: 50, description: 'Read analytics, search data, and our own repos.' },

  // Published to the world, or costs money, or cannot be taken back.
  'github.repo.create': { auto: false, perDay: 2, description: 'Create a new public repository.' },
  'registry.publish': { auto: false, perDay: 2, description: 'Publish a package version to npm or PyPI.' },
  'blog.publish': { auto: false, perDay: 2, description: 'Publish an article to Dev.to.' },
  'youtube.upload': { auto: false, perDay: 1, description: 'Upload a video to YouTube.' },
  'email.send': { auto: false, perDay: 1, description: 'Send outreach email.' },
  'social.post': { auto: false, perDay: 2, description: 'Post to a social platform.' },
  'community.post': { auto: false, perDay: 1, description: 'Post to Reddit, HN, or a forum.' },
  'spend.money': { auto: false, perDay: 1, description: 'Anything that costs money.' },
};

export function actionPolicy(kind) {
  return ACTIONS[kind] || { auto: false, perDay: 1, description: 'Unrecognised action.' };
}

/** True when the operator has pulled the kill switch. */
export function halted() {
  return fs.existsSync(HALT_FILE);
}

export function haltReason() {
  try {
    return fs.readFileSync(HALT_FILE, 'utf8').trim() || 'No reason recorded.';
  } catch {
    return 'No reason recorded.';
  }
}

/** Reads the brand file that every content prompt is grounded in. */
export function brandGuide() {
  const file = path.join(ROOT, 'config', 'brand.md');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/**
 * Configuration problems that should stop the run rather than surface later as a
 * confusing adapter error.
 */
export function validate({ requireTelegram = true } = {}) {
  const problems = [];
  if (!config.anthropicKey) problems.push('ANTHROPIC_API_KEY is not set — the agent cannot think.');
  if (!config.github.token) problems.push('GITHUB_TOKEN is not set — the primary channel is unavailable.');
  if (requireTelegram && (!config.telegram.token || !config.telegram.chatId)) {
    problems.push(
      'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set — the agent could not ask for approval, ' +
        'so every gated action would block. Run: npm run auth:telegram',
    );
  }
  if (!fs.existsSync(config.product.specPath)) {
    problems.push(`OpenAPI spec not found at ${config.product.specPath}`);
  }
  return problems;
}

fs.mkdirSync(OUT_DIR, { recursive: true });

export default config;
