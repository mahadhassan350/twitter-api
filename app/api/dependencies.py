from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request, status

from app.core.security import api_key_store
from app.infrastructure.metering import metering
from app.infrastructure.rate_limit import rate_limiter
from app.models.tenant import Tenant


async def get_tenant(x_api_key: Annotated[str | None, Header()] = None) -> Tenant:
    if not x_api_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing X-API-Key")
    tenant = api_key_store.authenticate(x_api_key)
    if tenant is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")
    return tenant


async def enforce_usage(
    request: Request,
    tenant: Annotated[Tenant, Depends(get_tenant)],
) -> Tenant:
    if not await rate_limiter.allow(tenant, request.url.path):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Rate limit exceeded")

    allowed = await metering.record_request(
        tenant=tenant,
        endpoint=request.url.path,
    )
    if not allowed:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Monthly quota exceeded")
    return tenant
