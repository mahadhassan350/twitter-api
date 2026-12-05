import { request } from 'undici';

import { appendMaterializedItem, markLiveSourceHeartbeat } from '../services/liveData.js';

const bearerToken = process.env.X_OFFICIAL_STREAM_BEARER_TOKEN;
const streamUrl = process.env.X_OFFICIAL_STREAM_URL || 'https://api.x.com/2/tweets/search/stream';
const reconnectMs = positiveInteger(process.env.X_STREAM_RECONNECT_MS, 5_000);
const bindings = parseBindings(process.env.X_STREAM_BINDINGS_JSON || '[]');

if (!bearerToken) {
  throw new Error('X_OFFICIAL_STREAM_BEARER_TOKEN is required for the official filtered-stream worker.');
}
if (bindings.length === 0) {
  throw new Error('X_STREAM_BINDINGS_JSON must map X rule tags to materialized endpoint views.');
}

let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

while (!stopping) {
  try {
    await consumeStream();
  } catch (error) {
    console.error(`filtered stream disconnected: ${error.message}`);
  }

  if (!stopping) await sleep(reconnectMs);
}

async function consumeStream() {
  const response = await request(streamUrl, {
    method: 'GET',
    headers: { authorization: `Bearer ${bearerToken}` },
    headersTimeout: 30_000,
    bodyTimeout: 0
  });

  if (response.statusCode >= 400) {
    const body = await response.body.text();
    throw new Error(`X filtered stream failed with HTTP ${response.statusCode}: ${body.slice(0, 500)}`);
  }

  await markLiveSourceHeartbeat('official_x');

  let buffer = '';
  for await (const chunk of response.body) {
    if (stopping) break;
    await markLiveSourceHeartbeat('official_x');
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) await handleMessage(JSON.parse(trimmed));
    }
  }
}

async function handleMessage(message) {
  if (!message.data) return;

  for (const rule of message.matching_rules || []) {
    for (const binding of bindings.filter((item) => item.tag === rule.tag)) {
      await appendMaterializedItem({
        domain: binding.domain,
        endpoint: binding.endpoint,
        params: binding.params,
        item: message.data,
        sourceEventAt: message.data.created_at
      });
    }
  }
}

function parseBindings(value) {
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('X_STREAM_BINDINGS_JSON must be valid JSON.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('X_STREAM_BINDINGS_JSON must be an array.');
  }
  return parsed.map((binding) => {
    if (!binding?.tag || !binding?.domain || !binding?.endpoint) {
      throw new Error('Each X stream binding requires tag, domain, and endpoint.');
    }
    return { ...binding, params: binding.params || {} };
  });
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
