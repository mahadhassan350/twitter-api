import Redis from 'ioredis';
import { EventEmitter } from 'node:events';

const memory = new Map();
const localEvents = new EventEmitter();
const eventListeners = new Map();
const processId = `${process.pid}-${Math.random().toString(36).slice(2)}`;

export const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
  : null;

let redisReady = false;
let redisConnectPromise = null;
let redisSubscriber = null;

async function getRedis() {
  if (!redis) return null;
  if (redisReady) return redis;

  if (!redisConnectPromise) {
    redisConnectPromise = redis.connect().then(() => {
      redisReady = true;
      return redis;
    }).catch(() => null).finally(() => {
      redisConnectPromise = null;
    });
  }
  return redisConnectPromise;
}

export async function getCache(key) {
  const client = await getRedis();
  if (client) {
    const data = await client.get(key);
    return data ? JSON.parse(data) : null;
  }

  const entry = memory.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return entry.value;
}

export async function setCache(key, value, ttlSeconds) {
  const client = await getRedis();
  if (client) {
    await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    return;
  }

  memory.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000
  });
}

export async function incrementCache(key, ttlSeconds) {
  const client = await getRedis();
  if (client) {
    const value = await client.incr(key);
    if (value === 1) {
      await client.expire(key, ttlSeconds);
    }
    return value;
  }

  const now = Date.now();
  const entry = memory.get(key);
  if (!entry || entry.expiresAt <= now) {
    memory.set(key, {
      value: 1,
      expiresAt: now + ttlSeconds * 1000
    });
    return 1;
  }

  entry.value = Number(entry.value || 0) + 1;
  return entry.value;
}

export async function pushCacheList(key, value, ttlSeconds, maxLength = 100) {
  const entry = JSON.stringify({
    value,
    expiresAt: Date.now() + ttlSeconds * 1000
  });
  const client = await getRedis();
  if (client) {
    await client
      .multi()
      .lpush(key, entry)
      .ltrim(key, 0, maxLength - 1)
      .expire(key, ttlSeconds)
      .exec();
    return;
  }

  const list = liveMemoryList(key);
  list.unshift(JSON.parse(entry));
  memory.set(key, {
    value: list.slice(0, maxLength),
    expiresAt: Date.now() + ttlSeconds * 1000
  });
}

export async function popCacheList(key) {
  const client = await getRedis();
  if (client) {
    for (;;) {
      const raw = await client.rpop(key);
      if (!raw) return null;
      const entry = safeJson(raw);
      if (entry?.expiresAt > Date.now()) return entry.value;
    }
  }

  const list = liveMemoryList(key);
  while (list.length > 0) {
    const entry = list.pop();
    if (entry?.expiresAt > Date.now()) {
      memory.set(key, {
        value: list,
        expiresAt: Math.max(...list.map((item) => item.expiresAt), entry.expiresAt)
      });
      return entry.value;
    }
  }
  memory.delete(key);
  return null;
}

export async function cacheListLength(key) {
  const client = await getRedis();
  if (client) {
    return client.llen(key);
  }

  return liveMemoryList(key).length;
}

export async function publishCacheEvent(channel, value) {
  const envelope = { origin: processId, value };
  localEvents.emit(channel, value);

  const client = await getRedis();
  if (client) {
    await client.publish(channel, JSON.stringify(envelope));
  }
}

export async function subscribeCacheEvent(channel, listener) {
  localEvents.on(channel, listener);
  eventListeners.set(channel, (eventListeners.get(channel) || 0) + 1);

  const client = await getRedis();
  if (client) {
    const subscriber = await getRedisSubscriber(client);
    if (subscriber) await subscriber.subscribe(channel);
  }

  return async () => {
    localEvents.off(channel, listener);
    const remaining = Math.max(0, (eventListeners.get(channel) || 1) - 1);
    if (remaining === 0) {
      eventListeners.delete(channel);
      if (redisSubscriber) await redisSubscriber.unsubscribe(channel);
    } else {
      eventListeners.set(channel, remaining);
    }
  };
}

function liveMemoryList(key) {
  const entry = memory.get(key);
  if (!entry || entry.expiresAt <= Date.now() || !Array.isArray(entry.value)) {
    return [];
  }

  const list = entry.value.filter((item) => item?.expiresAt > Date.now());
  if (list.length !== entry.value.length) {
    memory.set(key, {
      value: list,
      expiresAt: Math.max(...list.map((item) => item.expiresAt), Date.now())
    });
  }
  return list;
}

function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function getRedisSubscriber(client) {
  if (redisSubscriber) return redisSubscriber;

  try {
    redisSubscriber = client.duplicate({ lazyConnect: true, maxRetriesPerRequest: 1 });
    redisSubscriber.on('message', (channel, raw) => {
      const envelope = safeJson(raw);
      if (!envelope || envelope.origin === processId) return;
      localEvents.emit(channel, envelope.value);
    });
    await redisSubscriber.connect();
    return redisSubscriber;
  } catch {
    redisSubscriber = null;
    return null;
  }
}
