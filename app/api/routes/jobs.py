from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import enforce_usage
from app.domains.jobs_service import jobs_service
from app.models.tenant import Tenant


router = APIRouter()


@router.get("/search")
async def jobs_search(tenant: Annotated[Tenant, Depends(enforce_usage)], q: str, location: str | None = None):
    return await jobs_service.get(tenant, "search", {"q": q, "location": location})
