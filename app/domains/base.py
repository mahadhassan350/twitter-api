from typing import Any

from app.core.config import settings
from app.infrastructure.cache import cache, cache_key, coalescer, public_cache_key
from app.infrastructure.normalization import normalize_payload
from app.infrastructure.upstream import upstream_provider
from app.models.tenant import Tenant


class DomainService:
    domain = "base"
    ttl_seconds = settings.default_cache_ttl_seconds
    tenant_isolated_cache = False

    async def get(self, tenant: Tenant, endpoint: str, params: dict[str, Any]) -> dict[str, Any]:
        key = self._cache_key(tenant, endpoint, params)
        cached = await cache.get(key)
        if cached is not None:
            return self._envelope(cached.value, cache_status="hit", stale=not cached.fresh)

        async def fetch_and_cache() -> dict[str, Any]:
            try:
                upstream = await upstream_provider.fetch(self.domain, endpoint, params)
                normalized = normalize_payload(self.domain, endpoint, upstream)
                await cache.set(key, normalized, self.ttl_seconds)
                return normalized
            except Exception:
                stale = await cache.get(key, allow_stale=True)
                if stale is not None:
                    return stale.value
                return {
                    "unavailable": True,
                    "message": "Upstream unavailable and no cached response exists.",
                }

        value = await coalescer.run(key, fetch_and_cache)
        return self._envelope(value, cache_status="miss", stale=False)

    def _envelope(self, data: dict[str, Any], cache_status: str, stale: bool) -> dict[str, Any]:
        return {
            "data": data,
            "meta": {
                "domain": self.domain,
                "cache": cache_status,
                "stale": stale,
            },
        }

    def _cache_key(self, tenant: Tenant, endpoint: str, params: dict[str, Any]) -> str:
        if self.tenant_isolated_cache:
            return cache_key(self.domain, endpoint, params, tenant.tenant_id)
        return public_cache_key(self.domain, endpoint, params)
