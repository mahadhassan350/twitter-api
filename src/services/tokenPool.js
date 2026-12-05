const tokens = [];
let cursor = 0;
let refillHandler = null;
let refillPromise = null;

function now() {
  return Date.now();
}

function tokenTtlMs() {
  return Number(process.env.GUEST_TOKEN_TTL_MS || 1000 * 60 * 60 * 6);
}

function maxFailures() {
  return Number(process.env.TOKEN_MAX_FAILURES || 3);
}

function isExpired(tokenObj, at = now()) {
  if (tokenObj.expiresAt) {
    return at >= tokenObj.expiresAt;
  }

  return tokenTtlMs() > 0 && at - tokenObj.createdAt >= tokenTtlMs();
}

function isUsable(tokenObj, at = now()) {
  return tokenObj && tokenObj.failCount < maxFailures() && !isExpired(tokenObj, at);
}

export function pruneTokens(at = now()) {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (!isUsable(tokens[i], at)) {
      tokens.splice(i, 1);
    }
  }
  cursor = tokens.length === 0 ? 0 : cursor % tokens.length;
  return tokens.length;
}

export function addToken(token, metadata = {}) {
  if (!token || tokens.some((item) => item.token === token)) {
    return null;
  }

  const tokenObj = {
    token,
    createdAt: now(),
    expiresAt: metadata.expiresAt || (tokenTtlMs() > 0 ? now() + tokenTtlMs() : null),
    lastUsedAt: null,
    failCount: 0,
    requestCount: 0,
    ...metadata
  };

  tokens.push(tokenObj);
  return tokenObj;
}

export function seedTokensFromEnv() {
  const configured = (process.env.GUEST_TOKENS || '')
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);

  for (const token of configured) {
    addToken(token, { source: 'env' });
  }
}

export function setRefillHandler(handler) {
  refillHandler = handler;
}

export async function refillTokensIfNeeded(minCount = Number(process.env.MIN_GUEST_TOKENS || 2)) {
  pruneTokens();

  if (tokens.length >= minCount || !refillHandler) {
    return tokens.length;
  }

  if (!refillPromise) {
    refillPromise = refillUntil(minCount).finally(() => {
      refillPromise = null;
    });
  }

  return refillPromise;
}

async function refillUntil(minCount) {
  const maxAttempts = Number(process.env.TOKEN_REFILL_MAX_ATTEMPTS || minCount * 2);
  let attempts = 0;

  while (tokens.length < minCount && attempts < maxAttempts) {
    attempts += 1;
    const session = await refillHandler();
    const sessionTokens = Array.isArray(session?.tokens)
      ? session.tokens
      : [session?.token].filter(Boolean);

    for (const token of sessionTokens) {
      addToken(token, {
        source: session.source || 'browser',
        cookies: session.cookies,
        expiresAt: session.expiresAt
      });
    }

    if (sessionTokens.length === 0) {
      break;
    }
  }

  return tokens.length;
}

export function getToken() {
  pruneTokens();

  if (tokens.length === 0) {
    throw new Error('No guest tokens available. Set GUEST_TOKENS or configure an authorized refill handler.');
  }

  let checked = 0;
  let tokenObj;
  while (checked < tokens.length) {
    cursor = cursor % tokens.length;
    tokenObj = tokens[cursor];
    cursor += 1;
    checked += 1;
    if (isUsable(tokenObj)) {
      break;
    }
  }

  if (!isUsable(tokenObj)) {
    pruneTokens();
    throw new Error('No usable guest tokens available.');
  }

  tokenObj.lastUsedAt = Date.now();
  tokenObj.requestCount += 1;
  return tokenObj;
}

export function markSuccess(tokenObj) {
  if (tokenObj) {
    tokenObj.failCount = 0;
  }
}

export function markFailure(tokenObj) {
  if (!tokenObj) return;

  tokenObj.failCount += 1;
  tokenObj.lastFailureAt = now();
  if (tokenObj.failCount >= maxFailures()) {
    const index = tokens.indexOf(tokenObj);
    if (index >= 0) {
      tokens.splice(index, 1);
      cursor = Math.max(0, cursor - 1);
    }
  }
}

export function tokenStats() {
  pruneTokens();
  return tokens.map(({ token, ...safe }) => ({
    ...safe,
    ageMs: now() - safe.createdAt,
    tokenPreview: `${token.slice(0, 4)}...${token.slice(-4)}`
  }));
}

export function resetTokenPoolForTests() {
  tokens.splice(0, tokens.length);
  cursor = 0;
  refillHandler = null;
  refillPromise = null;
}

seedTokensFromEnv();
