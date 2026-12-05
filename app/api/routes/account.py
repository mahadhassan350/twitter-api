from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import get_tenant
from app.infrastructure.metering import metering
from app.models.tenant import Tenant


router = APIRouter(prefix="/account", tags=["account"])


@router.get("/usage")
async def usage(tenant: Annotated[Tenant, Depends(get_tenant)]):
    return await metering.usage_snapshot(tenant)
