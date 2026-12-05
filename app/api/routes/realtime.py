from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import enforce_usage
from app.domains.realtime_service import realtime_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/user/live")
async def user_live(tenant: Annotated[Tenant, Depends(enforce_usage)], user_id: str):
    return await realtime_service.get(tenant, "user-live", {"user_id": user_id})


@router.get("/spaces/info")
async def spaces_info(tenant: Annotated[Tenant, Depends(enforce_usage)], space_id: str):
    return await realtime_service.get(tenant, "spaces-info", {"space_id": space_id})
