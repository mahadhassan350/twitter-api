/**
 * The executor — the only place that actually touches the outside world.
 *
 * The planner proposes action *kinds*; this module is the exhaustive list of what
 * those kinds can really do. An action with no handler here cannot happen, however
 * confidently it was planned. That is the point: capability lives in code, not in a
 * prompt.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, OUT_DIR } from './config.js';
import memory from './memory/store.js';
import { generate as generateSdks } from './adapters/sdkgen.js';
import * as github from './adapters/github.js';
import { writeContent } from './brain/planner.js';

/** Reads a directory tree into a { 'relative/path': contents } map. */
function readTree(root, base = root, acc = {}) {
  if (!fs.existsSync(root)) return acc;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', '__pycache__'].includes(entry.name)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) readTree(full, base, acc);
    else acc[path.relative(base, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
  }
  return acc;
}

const SDK_TARGETS = {
  python: { dir: 'python', repo: 'social-data-api-python' },
  typescript: { dir: 'typescript', repo: 'social-data-api-js' },
};

const handlers = {
  /** Regenerates both SDKs from the OpenAPI spec. Local only — nothing published. */
  async 'sdk.generate'() {
    const result = generateSdks({
      specPath: config.product.specPath,
      githubOrg: config.github.org,
      rapidApiHost: config.product.rapidApiHost,
    });
    return {
      operations: result.operationCount,
      namespaces: result.namespaces,
      python: result.python.files.length,
      typescript: result.typescript.files.length,
    };
  },

  /** Creates a public repository. Gated. */
  async 'github.repo.create'(payload) {
    const name = payload.name || payload.repo;
    if (!name) throw new Error('github.repo.create requires a `name`.');

    const { repo, created } = await github.createRepo({
      name,
      description: payload.description || `Client for the Social Data API.`,
      homepage: config.product.listingUrl,
      topics: payload.topics || ['twitter-api', 'x-api', 'social-data', 'rapidapi'],
    });

    if (created) {
      await memory.recordAsset({ kind: 'repo', name: repo.name, url: repo.html_url });
    }
    return { url: repo.html_url, created, name: repo.name };
  },

  /**
   * Pushes generated SDK code into its repository.
   *
   * Regenerates first so the commit always reflects the current spec, and reports
   * "no change" rather than creating an empty commit.
   */
  async 'github.repo.sync'(payload) {
    const target = SDK_TARGETS[payload.source] || SDK_TARGETS[payload.language];
    if (!target) {
      throw new Error(
        `github.repo.sync requires \`source\` to be one of: ${Object.keys(SDK_TARGETS).join(', ')}`,
      );
    }

    generateSdks({
      specPath: config.product.specPath,
      githubOrg: config.github.org,
      rapidApiHost: config.product.rapidApiHost,
    });

    const sourceDir = path.join(OUT_DIR, 'sdk', target.dir);
    const files = readTree(sourceDir);
    if (!Object.keys(files).length) throw new Error(`No generated files at ${sourceDir}`);

    const repo = payload.repo || target.repo;
    const result = await github.commitFiles({
      repo,
      files,
      message: payload.message || 'Regenerate client from OpenAPI specification',
    });

    if (result.changed) {
      await memory.recordAsset({
        kind: 'sdk-sync',
        name: repo,
        url: result.url,
        payload: { files: result.fileCount },
      });
    }
    return result;
  },

  /** Rewrites a README in a repo we own. */
  async 'github.readme.update'(payload) {
    const repo = payload.repo;
    if (!repo) throw new Error('github.readme.update requires a `repo`.');

    let body = payload.content;
    if (!body) {
      const current = await github.readFile({ repo, filePath: 'README.md' });
      body = await writeContent({
        instruction:
          payload.instruction ||
          'Improve this README so a developer searching for an X/Twitter data API can tell within ten seconds what it does and how to call it. Keep all working code examples correct.',
        context: current || '(the repository has no README yet)',
        maxTokens: 4000,
      });
    }

    return github.commitFiles({
      repo,
      files: { 'README.md': body.endsWith('\n') ? body : `${body}\n` },
      message: payload.message || 'Update README',
    });
  },

  /** Reads state. Free, safe, and how the agent notices what it has not done. */
  async 'research.read'() {
    let repos = [];
    try {
      repos = await github.listRepos();
    } catch (error) {
      return { error: error.message, repos: [] };
    }

    const observed = repos.map((r) => ({
      name: r.name,
      url: r.html_url,
      stars: r.stargazers_count,
      pushedAt: r.pushed_at,
      description: r.description,
    }));

    await memory.note({
      kind: 'repo-scan',
      summary: `Scanned ${observed.length} repositories.`,
      payload: { repos: observed },
    });

    return { repoCount: observed.length, repos: observed.slice(0, 20) };
  },
};

/**
 * Action kinds that are planned and gated but whose adapters are not built yet.
 *
 * Listed explicitly so a plan that reaches for one fails loudly with a useful
 * message, instead of silently doing nothing and looking like success.
 */
const NOT_BUILT = {
  'registry.publish': 'npm/PyPI publishing is not wired up yet. Set NPM_TOKEN / PYPI_TOKEN and add the adapter.',
  'blog.publish': 'Dev.to adapter is not built yet. Set DEVTO_API_KEY and add the adapter.',
  'youtube.upload': 'YouTube adapter is not built yet. Run the YouTube setup in SETUP.md first.',
  'email.send': 'Email adapter is not built yet.',
  'social.post': 'Social posting is deliberately deferred — see the strategy note in README.md.',
  'community.post': 'Community posting is deliberately deferred — see the strategy note in README.md.',
  'example.build': 'Example-project builder is not built yet.',
  'spend.money': 'The agent never spends money. Do this yourself.',
};

export async function executeAction(kind, payload = {}) {
  const handler = handlers[kind];
  if (handler) return handler(payload);
  if (NOT_BUILT[kind]) throw new Error(NOT_BUILT[kind]);
  throw new Error(`No executor for action kind: ${kind}`);
}

export const implementedActions = Object.keys(handlers);

export default { executeAction, implementedActions };
