/**
 * GitHub adapter — the agent's primary distribution surface.
 *
 * Multi-file commits go through the Git Data API (blobs → tree → commit → ref)
 * rather than the contents API, so a repository update lands as one atomic commit
 * instead of a stream of "Update file" noise that makes the repo look automated.
 */

import { config } from '../config.js';

const API = 'https://api.github.com';

class GitHubError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function gh(pathname, { method = 'GET', body, token = config.github.token } = {}) {
  if (!token) throw new GitHubError('GITHUB_TOKEN is not set.', 0);

  const response = await fetch(`${API}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'social-data-growth-agent',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!response.ok) {
    const detail = parsed && parsed.message ? parsed.message : response.statusText;
    throw new GitHubError(`GitHub ${method} ${pathname} failed: ${detail}`, response.status, parsed);
  }
  return parsed;
}

export async function whoami() {
  return gh('/user');
}

export async function getRepo(name, owner = config.github.org) {
  try {
    return await gh(`/repos/${owner}/${encodeURIComponent(name)}`);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

/**
 * Creates a public repository under the configured org.
 *
 * Gated in ACTIONS: a public repo is visible the moment it exists, and deleting
 * one leaves a dead link behind.
 */
export async function createRepo({ name, description, topics = [], homepage, owner = config.github.org }) {
  const existing = await getRepo(name, owner);
  if (existing) return { repo: existing, created: false };

  // Org repos and personal repos use different endpoints.
  let repo;
  try {
    repo = await gh(`/orgs/${owner}/repos`, {
      method: 'POST',
      body: { name, description, homepage, private: false, has_issues: true, has_wiki: false, auto_init: true },
    });
  } catch (error) {
    if (error.status !== 404) throw error;
    repo = await gh('/user/repos', {
      method: 'POST',
      body: { name, description, homepage, private: false, has_issues: true, has_wiki: false, auto_init: true },
    });
  }

  if (topics.length) {
    await gh(`/repos/${repo.owner.login}/${repo.name}/topics`, {
      method: 'PUT',
      body: { names: topics.slice(0, 20).map((t) => t.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 50)) },
    });
  }

  return { repo, created: true };
}

/** Resolves the default branch head, or null for an empty repository. */
async function headCommit(owner, repo, branch) {
  try {
    const ref = await gh(`/repos/${owner}/${repo}/git/ref/heads/${branch}`);
    const commit = await gh(`/repos/${owner}/${repo}/git/commits/${ref.object.sha}`);
    return { sha: commit.sha, treeSha: commit.tree.sha };
  } catch (error) {
    if (error.status === 404 || error.status === 409) return null;
    throw error;
  }
}

/**
 * Commits a set of files in one commit.
 *
 * `files` is a map of repo-relative path -> string content. Paths not present are
 * left alone, so this is an upsert rather than a replace; pass `deletePaths` for
 * files that should go away.
 */
export async function commitFiles({
  repo,
  owner = config.github.org,
  files,
  message,
  branch,
  deletePaths = [],
}) {
  const repoInfo = await getRepo(repo, owner);
  if (!repoInfo) throw new GitHubError(`Repository ${owner}/${repo} does not exist.`, 404);

  const targetBranch = branch || repoInfo.default_branch || 'main';
  const realOwner = repoInfo.owner.login;
  const head = await headCommit(realOwner, repo, targetBranch);

  const entries = [];
  for (const [filePath, content] of Object.entries(files)) {
    const blob = await gh(`/repos/${realOwner}/${repo}/git/blobs`, {
      method: 'POST',
      body: { content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' },
    });
    entries.push({ path: filePath, mode: '100644', type: 'blob', sha: blob.sha });
  }
  for (const filePath of deletePaths) {
    entries.push({ path: filePath, mode: '100644', type: 'blob', sha: null });
  }

  if (!entries.length) return { changed: false, reason: 'no files supplied' };

  const tree = await gh(`/repos/${realOwner}/${repo}/git/trees`, {
    method: 'POST',
    body: { base_tree: head ? head.treeSha : undefined, tree: entries },
  });

  // Nothing to do when the resulting tree is identical to what is already there.
  if (head && tree.sha === head.treeSha) {
    return { changed: false, reason: 'tree identical to HEAD' };
  }

  const commit = await gh(`/repos/${realOwner}/${repo}/git/commits`, {
    method: 'POST',
    body: { message, tree: tree.sha, parents: head ? [head.sha] : [] },
  });

  if (head) {
    await gh(`/repos/${realOwner}/${repo}/git/refs/heads/${targetBranch}`, {
      method: 'PATCH',
      body: { sha: commit.sha, force: false },
    });
  } else {
    await gh(`/repos/${realOwner}/${repo}/git/refs`, {
      method: 'POST',
      body: { ref: `refs/heads/${targetBranch}`, sha: commit.sha },
    });
  }

  return {
    changed: true,
    commitSha: commit.sha,
    url: `https://github.com/${realOwner}/${repo}/commit/${commit.sha}`,
    fileCount: entries.length,
  };
}

/** Reads a file's current contents, or null when it does not exist. */
export async function readFile({ repo, filePath, owner = config.github.org, ref }) {
  try {
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    const data = await gh(`/repos/${owner}/${repo}/contents/${filePath}${query}`);
    if (Array.isArray(data) || !data.content) return null;
    return Buffer.from(data.content, 'base64').toString('utf8');
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

/** Repos the agent owns, so it can tell what it has already built. */
export async function listRepos(owner = config.github.org) {
  try {
    return await gh(`/orgs/${owner}/repos?per_page=100&sort=updated`);
  } catch (error) {
    if (error.status !== 404) throw error;
    return gh('/user/repos?per_page=100&sort=updated&affiliation=owner');
  }
}

export { GitHubError };
