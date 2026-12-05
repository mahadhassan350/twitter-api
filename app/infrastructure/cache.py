import asyncio
import hashlib
from dataclasses import dataclass
from time import time
from typing import Any

import orjson
from redis.asyncio import Redis

from app.core.config import settings


def params_hash(params: dict[str, Any]) -> str:
    encoded = orjson.dumps(params, option=orjson.OPT_SORT_KEYS)
    return hashlib.sha256(encoded).hexdigest()[:24]


def cache_key(domain: str, endpoint: str, params: dict[str, Any], tenant_id: str) -> str:
    return f"{domain}:{endpoint}:{params_hash(params)}:{tenant_id}"


def public_cache_key(domain: str, endpoint: str, params: dict[str, Any]) -> str:
    return f"public:{domain}:{endpoint}:{params_hash(params)}"


@dataclass
class CacheEntry:
    value: dict[str, Any]
    fresh: bool


class CacheClient:
    def __init__(self) -> None:
        self._redis: Redis | None = None
        self._memory: dict[str, tuple[float, bytes]] = {}

    async def _client(self) -> Redis | None:
        if self._redis is not None:
            return self._redis
        try:
            self._redis = Redis.from_url(settings.redis_url, decode_responses=False)
            await self._redis.ping()
            return self._redis
        except Exception:
            self._redis = None
            return None

    async def get(self, key: str, allow_stale: bool = False) -> CacheEntry | None:
        client = await self._client()
        raw: bytes | None = None
        if client is not None:
            raw = await client.get(key)
        else:
            item = self._memory.get(key)
            if item:
                expires_at, raw = item
                if expires_at < time() and not allow_stale:
                    self._memory.pop(key, None)
                    return None

        if raw is None:
            return None

        payload = orjson.loads(raw)
        fresh = payload["expires_at"] >= time()
        if not fresh and not allow_stale:
            return None
        return CacheEntry(value=payload["value"], fresh=fresh)

    async def set(self, key: str, value: dict[str, Any], ttl_seconds: int) -> None:
        expires_at = time() + ttl_seconds
        payload = orjson.dumps({"expires_at": expires_at, "value": value})
        client = await self._client()
        if client is not None:
            await client.set(key, payload, ex=ttl_seconds + settings.stale_if_error_seconds)
        else:
            self._memory[key] = (expires_at + settings.stale_if_error_seconds, payload)


class RequestCoalescer:
    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._inflight: dict[str, asyncio.Task[dict[str, Any]]] = {}

    async def run(self, key: str, factory) -> dict[str, Any]:
        async with self._lock:
            task = self._inflight.get(key)
            if task is None:
                task = asyncio.create_task(factory())
                self._inflight[key] = task
        try:
            return await task
        finally:
            async with self._lock:
                if self._inflight.get(key) is task:
                    self._inflight.pop(key, None)


cache = CacheClient()
coalescer = RequestCoalescer()
