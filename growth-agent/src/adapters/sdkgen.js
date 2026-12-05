/**
 * Generates Python and TypeScript SDKs from the RapidAPI OpenAPI spec.
 *
 * The spec is the source of truth: when endpoints change, regenerating produces a
 * new SDK version. The agent runs this on a schedule, diffs the output against the
 * published packages, and opens a release when something actually changed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const RESERVED_PY = new Set([
  'from', 'import', 'class', 'def', 'return', 'global', 'lambda',
  'none', 'pass', 'raise', 'and', 'or', 'not', 'in', 'is', 'if', 'else',
]);

function slug(s) {
  return String(s)
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

const pascal = (s) => slug(s).map((p) => p[0].toUpperCase() + p.slice(1)).join('');

const snake = (s) => {
  let out = slug(s).join('_') || 'call';
  if (RESERVED_PY.has(out) || /^[0-9]/.test(out)) out = `op_${out}`;
  return out;
};

const camel = (s) => {
  const parts = slug(s);
  if (!parts.length) return 'call';
  const out = parts[0] + parts.slice(1).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  return /^[0-9]/.test(out) ? `op${out[0].toUpperCase()}${out.slice(1)}` : out;
};

/** "User Endpoint" -> "user"; "Posts Endpoint" -> "posts" */
function namespaceFor(tag) {
  const parts = slug(tag).filter((p) => p !== 'endpoint');
  return parts.join('_') || 'misc';
}

function resolveRef(spec, ref) {
  return ref
    .replace(/^#\//, '')
    .split('/')
    .reduce((acc, k) => (acc == null ? acc : acc[k]), spec);
}

/** Strips anything that would terminate a Python docstring or break a JS comment. */
const safeDoc = (s) => String(s || '').replace(/"""/g, "'''").replace(/\*\//g, '* /').replace(/\s+/g, ' ').trim();

const singular = (s) => s.replace(/s$/, '');

/**
 * Derives a method name from the URL path rather than the prose operationId.
 *
 * Operation IDs read as sentences ("Get a user's timeline"), which transliterate
 * into unusable identifiers like `get_a_user_s_timeline`. The path is already the
 * canonical name, and the namespace supplies the subject, so `/user/timeline` in
 * the `user` namespace becomes `client.user.timeline(...)`.
 */
function methodNameFor(ns, urlPath, httpMethod) {
  const segments = urlPath.split('/').filter(Boolean);
  // Drop a leading segment that just repeats the namespace.
  if (segments.length > 1 && singular(slug(segments[0]).join('_')) === singular(ns)) {
    segments.shift();
  }
  const base = segments.join(' ') || ns;
  return httpMethod === 'get' ? base : `${httpMethod} ${base}`;
}

/** Flattens the spec into operations grouped by namespace. */
function parseSpec(spec) {
  const namespaces = new Map();
  const seen = new Map();

  for (const [urlPath, item] of Object.entries(spec.paths || {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = item[method];
      if (!op) continue;

      const tag = (op.tags && op.tags[0]) || 'Misc';
      const ns = namespaceFor(tag);

      const params = (op.parameters || [])
        .map((p) => (p && p.$ref ? resolveRef(spec, p.$ref) : p))
        .filter((p) => p && p.in === 'query')
        .map((p) => ({
          name: p.name,
          required: Boolean(p.required),
          description: safeDoc(p.description) || 'Query parameter.',
          example: p.example ?? (p.schema && p.schema.example),
          type: (p.schema && p.schema.type) || 'string',
        }));

      // Stable, unique method name within the namespace.
      const base = methodNameFor(ns, urlPath, method);
      const key = `${ns}:${snake(base)}`;
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      const uniq = n === 1 ? base : `${base} ${n}`;

      if (!namespaces.has(ns)) namespaces.set(ns, { tag, ops: [] });
      namespaces.get(ns).ops.push({
        py: snake(uniq),
        ts: camel(uniq),
        method: method.toUpperCase(),
        path: urlPath,
        summary: safeDoc(op.summary),
        description: safeDoc(op.description),
        params,
      });
    }
  }

  for (const v of namespaces.values()) v.ops.sort((a, b) => a.py.localeCompare(b.py));
  return namespaces;
}

/** Required-first ordering so generated signatures are valid in both languages. */
const orderedParams = (op) =>
  op.params.slice().sort((a, b) => Number(b.required) - Number(a.required));

/** Best real example call we can show in a README. */
function pickShowcase(namespaces) {
  const usable = (o) => o.params.some((p) => p.required && p.example != null);
  for (const ns of ['user', 'search', 'posts']) {
    const entry = namespaces.get(ns);
    const op = entry && entry.ops.find(usable);
    if (op) return { ns, op };
  }
  for (const [ns, entry] of namespaces) {
    const op = entry.ops.find(usable);
    if (op) return { ns, op };
  }
  return null;
}

const pyLit = (v) => (v == null ? 'None' : JSON.stringify(String(v)));

function pyDocstring(op, indent) {
  const pad = ' '.repeat(indent);
  const lines = [`${pad}"""${op.summary || op.py}`];
  if (op.description && op.description !== op.summary) lines.push('', `${pad}${op.description}`);
  if (op.params.length) {
    lines.push('', `${pad}Args:`);
    for (const p of orderedParams(op)) {
      lines.push(`${pad}    ${snake(p.name)}${p.required ? '' : ' (optional)'}: ${p.description}`);
    }
  }
  lines.push('', `${pad}Returns:`, `${pad}    dict: Parsed JSON response.`, `${pad}"""`);
  return lines.join('\n');
}

function pyMethods(ops, isAsync) {
  const kw = isAsync ? 'async def' : 'def';
  const call = isAsync ? 'await self._client._request' : 'self._client._request';
  return ops
    .map((op) => {
      const args = orderedParams(op).map((p) =>
        p.required ? `${snake(p.name)}: str` : `${snake(p.name)}: Optional[str] = None`,
      );
      const sig = ['self', ...args, '**extra: Any'].join(', ');
      const dict = op.params.map((p) => `            ${pyLit(p.name)}: ${snake(p.name)},`).join('\n');
      return `    ${kw} ${op.py}(${sig}) -> Dict[str, Any]:
${pyDocstring(op, 8)}
        params = clean_params({
${dict}${dict ? '\n' : ''}            **extra,
        })
        return ${call}(${pyLit(op.method)}, ${pyLit(op.path)}, params)
`;
    })
    .join('\n');
}

function emitPython(namespaces, cfg) {
  const files = {};
  const pkg = cfg.pyPackage;
  const nsNames = [...namespaces.keys()].sort();
  const clsFor = (ns) => `${pascal(ns)}API`;

  files[`${pkg}/_http.py`] = `"""Shared transport. Not part of the public API."""

from __future__ import annotations

import time
from typing import Any, Dict, Optional

import httpx

DEFAULT_HOST = ${pyLit(cfg.rapidApiHost)}
DEFAULT_BASE_URL = ${pyLit('https://' + cfg.rapidApiHost)}
USER_AGENT = ${pyLit(`${cfg.pyDistName}-python/${cfg.version}`)}


class SocialDataError(Exception):
    """Base error for all SDK failures."""


class AuthError(SocialDataError):
    """Raised on 401/403. Check your RapidAPI key."""


class RateLimitError(SocialDataError):
    """Raised on 429 once retries are exhausted."""

    def __init__(self, message: str, retry_after: Optional[float] = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class APIError(SocialDataError):
    """Raised on any other non-2xx response."""

    def __init__(self, message: str, status_code: int, body: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.body = body


def build_headers(api_key: str, host: str) -> Dict[str, str]:
    return {
        "X-RapidAPI-Key": api_key,
        "X-RapidAPI-Host": host,
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }


def clean_params(params: Dict[str, Any]) -> Dict[str, Any]:
    """Drops None values so optional arguments are genuinely optional."""
    return {k: v for k, v in params.items() if v is not None}


def raise_for_status(response: httpx.Response) -> None:
    status = response.status_code
    if 200 <= status < 300:
        return
    try:
        body = response.json()
    except Exception:
        body = response.text

    if status in (401, 403):
        raise AuthError("Authentication failed (%d). Check your RapidAPI key." % status)
    if status == 429:
        retry_after = response.headers.get("retry-after")
        raise RateLimitError(
            "Rate limit exceeded.",
            retry_after=float(retry_after) if retry_after else None,
        )
    raise APIError("Request failed with status %d." % status, status_code=status, body=body)


def backoff_delay(attempt: int, response: Optional[httpx.Response] = None) -> float:
    """Honours Retry-After when present, otherwise exponential backoff."""
    if response is not None:
        retry_after = response.headers.get("retry-after")
        if retry_after:
            try:
                return min(float(retry_after), 60.0)
            except ValueError:
                pass
    return min(2.0 ** attempt, 30.0)


def sleep(seconds: float) -> None:
    time.sleep(seconds)
`;

  for (const ns of nsNames) {
    const { tag, ops } = namespaces.get(ns);
    files[`${pkg}/${ns}.py`] = `"""${tag} endpoints."""

from __future__ import annotations

from typing import Any, Dict, Optional

from ._http import clean_params


class ${clsFor(ns)}:
    """Synchronous ${tag.toLowerCase()} methods. Access via \`\`client.${ns}\`\`."""

    def __init__(self, client: Any) -> None:
        self._client = client

${pyMethods(ops, false)}

class Async${clsFor(ns)}:
    """Asynchronous ${tag.toLowerCase()} methods. Access via \`\`client.${ns}\`\`."""

    def __init__(self, client: Any) -> None:
        self._client = client

${pyMethods(ops, true)}`;
  }

  const imports = nsNames.map((ns) => `from .${ns} import ${clsFor(ns)}, Async${clsFor(ns)}`).join('\n');
  const assignSync = nsNames.map((ns) => `        self.${ns} = ${clsFor(ns)}(self)`).join('\n');
  const assignAsync = nsNames.map((ns) => `        self.${ns} = Async${clsFor(ns)}(self)`).join('\n');

  const showcase = pickShowcase(namespaces);
  const exampleCall = showcase
    ? `client.${showcase.ns}.${showcase.op.py}(${showcase.op.params
        .filter((p) => p.required && p.example != null)
        .map((p) => `${snake(p.name)}=${JSON.stringify(String(p.example))}`)
        .join(', ')})`
    : 'client.user.get_user_info()';

  files[`${pkg}/client.py`] = `"""Client entry points."""

from __future__ import annotations

import asyncio
import os
from typing import Any, Dict, Optional

import httpx

from ._http import (
    DEFAULT_BASE_URL,
    DEFAULT_HOST,
    APIError,
    AuthError,
    backoff_delay,
    build_headers,
    raise_for_status,
    sleep,
)
${imports}


class Client:
    """Synchronous client.

    Args:
        api_key: Your RapidAPI key. Falls back to the \`\`RAPIDAPI_KEY\`\` environment
            variable when omitted.
        timeout: Per-request timeout in seconds.
        max_retries: Retries for 429 and 5xx responses, using backoff that honours
            the \`\`Retry-After\`\` header.

    Example:
        >>> from ${pkg} import Client
        >>> client = Client()
        >>> ${exampleCall}
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: str = DEFAULT_BASE_URL,
        host: str = DEFAULT_HOST,
        timeout: float = 30.0,
        max_retries: int = 3,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        key = api_key or os.environ.get("RAPIDAPI_KEY")
        if not key:
            raise AuthError(
                "No API key. Pass api_key= or set the RAPIDAPI_KEY environment variable."
            )
        self._max_retries = max_retries
        self._http = httpx.Client(
            base_url=base_url,
            headers=build_headers(key, host),
            timeout=timeout,
            transport=transport,
        )
${assignSync}

    def _request(self, method: str, path: str, params: Dict[str, Any]) -> Dict[str, Any]:
        for attempt in range(self._max_retries + 1):
            response = self._http.request(method, path, params=params)
            if (response.status_code == 429 or response.status_code >= 500) and attempt < self._max_retries:
                sleep(backoff_delay(attempt, response))
                continue
            raise_for_status(response)
            return response.json()
        raise APIError("Request failed after retries.", status_code=0)

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "Client":
        return self

    def __exit__(self, *exc_info: Any) -> None:
        self.close()


class AsyncClient:
    """Asynchronous client. Same surface as :class:\`Client\`, awaitable.

    Example:
        >>> async with AsyncClient() as client:
        ...     await ${exampleCall.replace('client.', 'client.')}
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: str = DEFAULT_BASE_URL,
        host: str = DEFAULT_HOST,
        timeout: float = 30.0,
        max_retries: int = 3,
    ) -> None:
        key = api_key or os.environ.get("RAPIDAPI_KEY")
        if not key:
            raise AuthError(
                "No API key. Pass api_key= or set the RAPIDAPI_KEY environment variable."
            )
        self._max_retries = max_retries
        self._http = httpx.AsyncClient(
            base_url=base_url,
            headers=build_headers(key, host),
            timeout=timeout,
        )
${assignAsync}

    async def _request(self, method: str, path: str, params: Dict[str, Any]) -> Dict[str, Any]:
        for attempt in range(self._max_retries + 1):
            response = await self._http.request(method, path, params=params)
            if (response.status_code == 429 or response.status_code >= 500) and attempt < self._max_retries:
                await asyncio.sleep(backoff_delay(attempt, response))
                continue
            raise_for_status(response)
            return response.json()
        raise APIError("Request failed after retries.", status_code=0)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> "AsyncClient":
        return self

    async def __aexit__(self, *exc_info: Any) -> None:
        await self.aclose()
`;

  files[`${pkg}/__init__.py`] = `"""${cfg.displayName} - Python SDK.

Generated from the OpenAPI specification. Do not edit by hand.
"""

from ._http import APIError, AuthError, RateLimitError, SocialDataError
from .client import AsyncClient, Client

__version__ = ${pyLit(cfg.version)}

__all__ = [
    "Client",
    "AsyncClient",
    "SocialDataError",
    "AuthError",
    "RateLimitError",
    "APIError",
    "__version__",
]
`;

  files[`${pkg}/py.typed`] = '';

  files['pyproject.toml'] = `[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[project]
name = ${JSON.stringify(cfg.pyDistName)}
version = ${JSON.stringify(cfg.version)}
description = "Python client for the ${cfg.displayName} - public X/Twitter data over a normalized REST API."
readme = "README.md"
requires-python = ">=3.8"
license = { text = "MIT" }
authors = [{ name = ${JSON.stringify(cfg.author)} }]
keywords = [
    "twitter", "twitter-api", "x-api", "social-data",
    "sentiment-analysis", "social-listening", "rapidapi",
]
classifiers = [
    "Development Status :: 4 - Beta",
    "Intended Audience :: Developers",
    "License :: OSI Approved :: MIT License",
    "Programming Language :: Python :: 3",
    "Topic :: Internet :: WWW/HTTP",
]
dependencies = ["httpx>=0.24"]

[project.urls]
Homepage = ${JSON.stringify(cfg.repoUrl)}
Documentation = ${JSON.stringify(cfg.docsUrl)}
"API Listing" = ${JSON.stringify(cfg.listingUrl)}

[tool.hatch.build.targets.wheel]
packages = [${JSON.stringify(cfg.pyPackage)}]
`;

  return files;
}

function emitTypeScript(namespaces, cfg) {
  const files = {};
  const nsNames = [...namespaces.keys()].sort();

  const sections = nsNames.map((ns) => {
    const { tag, ops } = namespaces.get(ns);

    const methods = ops
      .map((op) => {
        const ordered = orderedParams(op);
        const fields = ordered
          .map(
            (p) =>
              `    /** ${p.description} */\n    ${camel(p.name)}${p.required ? '' : '?'}: string;`,
          )
          .join('\n');
        const argType = op.params.length
          ? `{\n${fields}\n    [key: string]: string | number | boolean | undefined;\n  }`
          : 'Record<string, string | number | boolean | undefined>';
        const hasRequired = ordered.some((p) => p.required);
        const argDecl = hasRequired ? `params: ${argType}` : `params: ${argType} = {}`;
        // wire name -> argument name, so unknown keys pass through untouched.
        const mapping = op.params
          .map((p) => `      ${JSON.stringify(p.name)}: ${JSON.stringify(camel(p.name))},`)
          .join('\n');

        const doc = ['  /**', `   * ${op.summary || op.ts}`];
        if (op.description && op.description !== op.summary) doc.push('   *', `   * ${op.description}`);
        doc.push('   */');

        return `${doc.join('\n')}
  ${op.ts}: (${argDecl}): Promise<JsonObject> =>
    request(${JSON.stringify(op.method)}, ${JSON.stringify(op.path)}, buildParams(params, {
${mapping}
    })),`;
      })
      .join('\n\n');

    return { ns, tag, methods };
  });

  files['src/index.ts'] = `/**
 * ${cfg.displayName} - TypeScript SDK.
 *
 * Generated from the OpenAPI specification. Do not edit by hand.
 */

export type JsonObject = Record<string, unknown>;
export type QueryValue = string | number | boolean | undefined;

export interface ClientOptions {
  /** RapidAPI key. Falls back to process.env.RAPIDAPI_KEY. */
  apiKey?: string;
  /** Override the base URL. Rarely needed. */
  baseUrl?: string;
  /** Override the RapidAPI host header. Rarely needed. */
  host?: string;
  /** Per-request timeout in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Retries for 429 and 5xx. Default 3. */
  maxRetries?: number;
  /** Injectable fetch, for tests. */
  fetch?: typeof globalThis.fetch;
}

export class SocialDataError extends Error {}

export class AuthError extends SocialDataError {}

export class RateLimitError extends SocialDataError {
  constructor(message: string, public readonly retryAfter?: number) {
    super(message);
  }
}

export class APIError extends SocialDataError {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body?: unknown,
  ) {
    super(message);
  }
}

const DEFAULT_HOST = ${JSON.stringify(cfg.rapidApiHost)};
const VERSION = ${JSON.stringify(cfg.version)};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function backoffDelay(attempt: number, response?: Response): number {
  const header = response?.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 60_000);
  }
  return Math.min(2 ** attempt * 1000, 30_000);
}

/**
 * Maps declared camelCase arguments onto their wire names, and passes any
 * additional keys through unchanged so new API parameters work before the SDK
 * is regenerated.
 */
function buildParams(
  params: Record<string, QueryValue>,
  mapping: Record<string, string>,
): Record<string, QueryValue> {
  const out: Record<string, QueryValue> = {};
  const declared = new Set(Object.values(mapping));
  for (const [wire, arg] of Object.entries(mapping)) {
    const value = params[arg];
    if (value !== undefined && value !== null) out[wire] = value;
  }
  for (const [key, value] of Object.entries(params)) {
    if (!declared.has(key) && value !== undefined && value !== null) out[key] = value;
  }
  return out;
}

/**
 * Reads an environment variable without depending on @types/node, so this package
 * typechecks in browser-only and Deno projects too.
 */
function readEnv(name: string): string | undefined {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return g.process?.env?.[name];
}

export function createClient(options: ClientOptions = {}) {
  const providedKey = options.apiKey ?? readEnv('RAPIDAPI_KEY');
  if (!providedKey) {
    throw new AuthError('No API key. Pass apiKey or set the RAPIDAPI_KEY environment variable.');
  }
  // Re-bound so the narrowed type survives into the nested request closure.
  const apiKey: string = providedKey;

  const host = options.host ?? DEFAULT_HOST;
  const baseUrl = (options.baseUrl ?? \`https://\${host}\`).replace(/\\/$/, '');
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxRetries = options.maxRetries ?? 3;
  const doFetch = options.fetch ?? globalThis.fetch;

  async function request(
    method: string,
    path: string,
    params: Record<string, QueryValue>,
  ): Promise<JsonObject> {
    const url = new URL(baseUrl + path);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await doFetch(url, {
          method,
          headers: {
            'X-RapidAPI-Key': apiKey,
            'X-RapidAPI-Host': host,
            Accept: 'application/json',
            'User-Agent': \`${cfg.npmName}/\${VERSION}\`,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        await sleep(backoffDelay(attempt, response));
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        throw new AuthError(
          \`Authentication failed (\${response.status}). Check your RapidAPI key.\`,
        );
      }
      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        throw new RateLimitError('Rate limit exceeded.', header ? Number(header) : undefined);
      }
      if (!response.ok) {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          body = await response.text().catch(() => undefined);
        }
        throw new APIError(
          \`Request failed with status \${response.status}.\`,
          response.status,
          body,
        );
      }

      return (await response.json()) as JsonObject;
    }

    throw new APIError('Request failed after retries.', 0);
  }

${sections
  .map(
    ({ ns, tag, methods }) => `  /** ${tag} endpoints. */
  const ${ns} = {
${methods}
  };`,
  )
  .join('\n\n')}

  return { ${nsNames.join(', ')} };
}

export type Client = ReturnType<typeof createClient>;
export default createClient;
`;

  files['package.json'] =
    JSON.stringify(
      {
        name: cfg.npmName,
        version: cfg.version,
        description: `TypeScript client for the ${cfg.displayName} - public X/Twitter data over a normalized REST API.`,
        keywords: [
          'twitter', 'twitter-api', 'x-api', 'social-data',
          'sentiment-analysis', 'social-listening', 'rapidapi',
        ],
        license: 'MIT',
        author: cfg.author,
        type: 'module',
        main: './dist/index.js',
        types: './dist/index.d.ts',
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
        files: ['dist', 'README.md'],
        engines: { node: '>=18' },
        repository: { type: 'git', url: `git+${cfg.tsRepoUrl}.git` },
        homepage: cfg.docsUrl,
        scripts: { build: 'tsc -p tsconfig.json', prepublishOnly: 'npm run build' },
        devDependencies: { typescript: '^5.6.0' },
      },
      null,
      2,
    ) + '\n';

  files['tsconfig.json'] =
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          lib: ['ES2022', 'DOM'],
          declaration: true,
          outDir: 'dist',
          strict: true,
          skipLibCheck: true,
        },
        include: ['src'],
      },
      null,
      2,
    ) + '\n';

  return files;
}

function emitReadme(namespaces, cfg, lang) {
  const showcase = pickShowcase(namespaces);
  const total = [...namespaces.values()].reduce((n, v) => n + v.ops.length, 0);

  const table = [...namespaces.entries()]
    .sort((a, b) => b[1].ops.length - a[1].ops.length)
    .map(([ns, v]) => `| \`client.${ns}\` | ${v.ops.length} | ${v.tag.replace(/ Endpoint$/, '')} |`)
    .join('\n');

  let example = '';
  if (showcase) {
    const { ns, op } = showcase;
    const req = op.params.filter((p) => p.required && p.example != null);
    if (lang === 'python') {
      const args = req.map((p) => `${snake(p.name)}=${JSON.stringify(String(p.example))}`).join(', ');
      example = `from ${cfg.pyPackage} import Client

client = Client(api_key="YOUR_RAPIDAPI_KEY")

result = client.${ns}.${op.py}(${args})
print(result)`;
    } else {
      const args = req.map((p) => `${camel(p.name)}: ${JSON.stringify(String(p.example))}`).join(', ');
      example = `import createClient from "${cfg.npmName}";

const client = createClient({ apiKey: "YOUR_RAPIDAPI_KEY" });

const result = await client.${ns}.${op.ts}({ ${args} });
console.log(result);`;
    }
  }

  const install = lang === 'python' ? `pip install ${cfg.pyDistName}` : `npm install ${cfg.npmName}`;
  const langName = lang === 'python' ? 'Python' : 'TypeScript';
  const fence = lang === 'python' ? 'python' : 'typescript';

  const asyncSection =
    lang === 'python' && showcase
      ? `
## Async

Every method exists on \`AsyncClient\` with the same signature.

\`\`\`python
import asyncio
from ${cfg.pyPackage} import AsyncClient

async def main():
    async with AsyncClient() as client:
        result = await client.${showcase.ns}.${showcase.op.py}(${showcase.op.params
          .filter((p) => p.required && p.example != null)
          .map((p) => `${snake(p.name)}=${JSON.stringify(String(p.example))}`)
          .join(', ')})
        print(result)

asyncio.run(main())
\`\`\`
`
      : '';

  return `# ${cfg.displayName} - ${langName} SDK

${langName} client for the [Social Data API](${cfg.listingUrl}): ${total} endpoints for
public X/Twitter data, returned as normalized JSON.

\`\`\`bash
${install}
\`\`\`

## Quick start

Get a key from the [API listing](${cfg.listingUrl}), then:

\`\`\`${fence}
${example}
\`\`\`

The client reads \`RAPIDAPI_KEY\` from the environment when you don't pass a key
explicitly.
${asyncSection}
## Endpoint groups

| Namespace | Endpoints | Covers |
|---|---:|---|
${table}

## Behaviour worth knowing

- **Retries** happen automatically on \`429\` and \`5xx\`, with exponential backoff
  that honours the \`Retry-After\` header. Tune with \`max_retries\` / \`maxRetries\`.
- **Rate-limit headers** (\`x-ratelimit-limit\`, \`x-ratelimit-remaining\`) come back on
  every response, so you can pace bulk jobs instead of discovering limits by hitting
  them.
- **Errors are typed**: \`AuthError\` (401/403), \`RateLimitError\` (429, carries
  \`retry_after\`), \`APIError\` (everything else, carries \`status_code\` and the parsed
  body).
- **Optional parameters are genuinely optional** - omitted values are not sent.
- **Unknown parameters pass through**, so a newly added API parameter works before
  this SDK is regenerated.

## Pagination

Paginating endpoints accept a \`cursor\` parameter and return the next cursor in the
response body. Loop until the cursor stops changing.

## Scope and limits

This client talks to a third-party data API, not to X Corp. It returns public data
only. It is not affiliated with, endorsed by, or connected to X Corp or Twitter.
Availability and response shape depend on the upstream service.

## Generated code

This SDK is generated from the API's OpenAPI specification. Don't send pull requests
against generated files - open an issue describing the problem, and the generator
gets fixed instead.

## License

MIT
`;
}

/** Every file currently under `dir`, as paths relative to it. */
function listFiles(dir, base = dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, base, acc);
    else acc.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return acc;
}

/**
 * Writes the generated tree in place and removes files that are no longer
 * generated.
 *
 * Deliberately never removes directories: on Windows a shell or editor holding a
 * cwd inside the tree makes rmdir fail with EBUSY, and losing a regeneration to
 * that would be a silly way for the agent to stall. Stale *files* are what
 * actually matter, and those delete fine.
 */
function writeTree(root, files, { keep = [] } = {}) {
  const generated = new Set(Object.keys(files));
  const preserved = new Set(keep);

  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }

  for (const rel of listFiles(root)) {
    if (generated.has(rel) || preserved.has(rel)) continue;
    // Build artefacts and VCS metadata are not ours to manage.
    if (/^(\.git|dist|node_modules|__pycache__)\//.test(rel) || rel.endsWith('.pyc')) continue;
    try {
      fs.unlinkSync(path.join(root, rel));
    } catch {
      // A locked stale file is not worth failing the run over.
    }
  }

  return [...generated].sort();
}

function generate(opts = {}) {
  const repoRoot = path.join(HERE, '..', '..', '..');
  const specPath = opts.specPath || path.join(repoRoot, 'openapi.rapidapi.json');
  const outDir = opts.outDir || path.join(repoRoot, 'growth-agent', 'out', 'sdk');
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

  const org = opts.githubOrg || 'socialdata-api';
  const cfg = {
    displayName: 'Social Data API',
    version: opts.version || '0.1.0',
    author: opts.author || 'Social Data API',
    rapidApiHost: opts.rapidApiHost || 'twitter-x-api8.p.rapidapi.com',
    listingUrl: 'https://rapidapi.com/mahadxasan0013/api/twitter-x-api8',
    repoUrl: `https://github.com/${org}/social-data-api-python`,
    tsRepoUrl: `https://github.com/${org}/social-data-api-js`,
    docsUrl: `https://github.com/${org}`,
    pyPackage: 'social_data_api',
    pyDistName: 'social-data-api',
    npmName: opts.npmName || 'social-data-api',
    ...opts.cfg,
  };

  const namespaces = parseSpec(spec);

  const pyFiles = emitPython(namespaces, cfg);
  pyFiles['README.md'] = emitReadme(namespaces, cfg, 'python');
  pyFiles['LICENSE'] = `MIT License\n\nCopyright (c) ${new Date().getFullYear()} ${cfg.author}\n`;

  const tsFiles = emitTypeScript(namespaces, cfg);
  tsFiles['README.md'] = emitReadme(namespaces, cfg, 'typescript');
  tsFiles['LICENSE'] = pyFiles['LICENSE'];

  const pyRoot = path.join(outDir, 'python');
  const tsRoot = path.join(outDir, 'typescript');

  return {
    cfg,
    namespaces: [...namespaces.keys()].sort(),
    operationCount: [...namespaces.values()].reduce((n, v) => n + v.ops.length, 0),
    python: { root: pyRoot, files: writeTree(pyRoot, pyFiles) },
    typescript: { root: tsRoot, files: writeTree(tsRoot, tsFiles) },
  };
}

export { generate, parseSpec, namespaceFor, snake, camel, pascal };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = generate();
  console.log(`Generated ${result.operationCount} operations across ${result.namespaces.length} namespaces`);
  console.log(`  namespaces: ${result.namespaces.join(', ')}`);
  console.log(`  python:     ${result.python.files.length} files -> ${result.python.root}`);
  console.log(`  typescript: ${result.typescript.files.length} files -> ${result.typescript.root}`);
}
